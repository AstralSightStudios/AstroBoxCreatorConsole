use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyInit};
use aes::Aes256;
use base64::{engine::general_purpose, Engine as _};
use ecb::{Decryptor, Encryptor};
use sha2::{Digest, Sha256};
mod afdian;
mod afdian_notifications;
mod ai;
mod astrobox;
mod buildinfo;
mod image_compress;
mod logger;
mod logs_archive;
mod logs_share;
mod resource_log;

#[cfg(target_os = "macos")]
mod macos;

use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::Manager;

#[derive(Debug, Deserialize)]
struct GithubProxyRequest {
    method: String,
    url: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
}

pub(crate) struct AppHttpClient(reqwest::Client);

// Simple GitHub proxy to bypass CORS in the frontend.
#[tauri::command]
async fn github_request(
    http_client: tauri::State<'_, AppHttpClient>,
    request: GithubProxyRequest,
) -> Result<Value, String> {
    if !(request.url.starts_with("https://api.github.com/")
        || request.url.starts_with("https://github.com/"))
    {
        return Err("Only GitHub endpoints are allowed".into());
    }

    let method = reqwest::Method::from_bytes(request.method.as_bytes())
        .map_err(|_| format!("Invalid HTTP method: {}", request.method))?;

    let mut builder = http_client.0.request(method, &request.url);

    let mut has_user_agent = false;
    if let Some(headers) = request.headers {
        for (key, value) in headers {
            if key.eq_ignore_ascii_case("user-agent") {
                has_user_agent = true;
            }
            builder = builder.header(&key, value);
        }
    }

    if !has_user_agent {
        builder = builder.header("User-Agent", "AstroBoxCreatorConsole");
    }

    if let Some(body) = request.body {
        builder = builder.body(body);
    }

    let response = builder.send().await.map_err(|err| err.to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|err| err.to_string())?;

    if !status.is_success() {
        return Err(format!("GitHub request failed ({status}): {text}"));
    }

    let body = serde_json::from_str::<Value>(&text).unwrap_or_else(|_| Value::String(text));

    Ok(body)
}

#[tauri::command]
async fn afdian_request(
    http_client: tauri::State<'_, AppHttpClient>,
    body: String,
) -> Result<Value, String> {
    let response = http_client
        .0
        .post("https://ifdian.net/api/open/query-order")
        .header("User-Agent", "AstroBoxCreatorConsole")
        .header("content-type", "application/json")
        .timeout(Duration::from_secs(30))
        .body(body)
        .send()
        .await
        .map_err(|err| format!("爱发电网络请求失败：{err}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|err| format!("读取爱发电响应失败：{err}"))?;
    let payload = serde_json::from_str::<Value>(&text)
        .map_err(|err| format!("爱发电返回了无效 JSON：{err}"))?;

    if !status.is_success() {
        return Err(format!("爱发电请求失败（HTTP {status}）：{text}"));
    }

    Ok(payload)
}
#[derive(Debug, serde::Serialize)]
struct AppBuildInfo {
    version: String,
    git_commit_hash: &'static str,
    build_time: &'static str,
    build_user: &'static str,
}

#[tauri::command]
fn runtime_platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
fn runtime_arch() -> &'static str {
    std::env::consts::ARCH
}

/// 暴露构建期注入的元信息（build.rs 生成 buildinfo.rs），供前端在
/// 提交 request.json 时附带当前客户端版本与构建来源。
#[tauri::command]
fn app_build_info(app: tauri::AppHandle) -> AppBuildInfo {
    AppBuildInfo {
        version: app.package_info().version.to_string(),
        git_commit_hash: buildinfo::BuildInfo::GIT_COMMIT_HASH,
        build_time: buildinfo::BuildInfo::BUILD_TIME,
        build_user: buildinfo::BuildInfo::BUILD_USER,
    }
}

#[tauri::command]
async fn encrypt_aes_256_ecb(data_base64: String, key_base64: String) -> Result<String, String> {
    let data = general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|err| format!("Invalid data base64: {err}"))?;

    let key = general_purpose::STANDARD
        .decode(key_base64)
        .map_err(|err| format!("Invalid key base64: {err}"))?;

    if key.len() != 32 {
        return Err("AES-256 key must be exactly 32 bytes".to_string());
    }

    let cipher = Encryptor::<Aes256>::new_from_slice(&key)
        .map_err(|err| format!("Invalid AES key: {err}"))?;
    let encrypted = cipher.encrypt_padded_vec_mut::<Pkcs7>(&data);

    Ok(general_purpose::STANDARD.encode(encrypted))
}

#[derive(Debug, Deserialize)]
struct FetchMediaRequest {
    url: String,
    #[serde(default)]
    headers: Option<HashMap<String, String>>,
}

#[derive(Debug, serde::Serialize)]
struct FetchMediaResponse {
    status: u16,
    content_type: Option<String>,
    body_base64: String,
}

// Fetch arbitrary remote bytes (e.g. raw.githubusercontent.com media) and
// return them base64-encoded so the frontend can build a blob: URL without
// hitting CORS. Restricted to https only.
#[tauri::command]
async fn fetch_media(
    http_client: tauri::State<'_, AppHttpClient>,
    request: FetchMediaRequest,
) -> Result<FetchMediaResponse, String> {
    if !request.url.starts_with("https://") {
        return Err("Only https URLs are allowed".into());
    }

    let mut builder = http_client.0.get(&request.url);
    if let Some(headers) = request.headers {
        for (key, value) in headers {
            builder = builder.header(&key, value);
        }
    }

    let response = builder
        .header("User-Agent", "AstroBoxCreatorConsole")
        .send()
        .await
        .map_err(|err| err.to_string())?;
    let status = response.status();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string());
    // 非 2xx 也把状态码交给前端：图片链路需要据此决定是否换读取账号
    // 或降级到 Contents API。错误响应体没有用处，不读取也不编码。
    let bytes = if status.is_success() {
        response.bytes().await.map_err(|err| err.to_string())?
    } else {
        Default::default()
    };

    Ok(FetchMediaResponse {
        status: status.as_u16(),
        content_type,
        body_base64: general_purpose::STANDARD.encode(&bytes),
    })
}

#[tauri::command]
async fn write_text_file(path: String, content: String) -> Result<(), String> {
    let path_buf = PathBuf::from(path);

    if let Some(parent) = path_buf.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }

    fs::write(path_buf, content).map_err(|err| err.to_string())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadFileRequest {
    url: String,
    #[serde(default)]
    headers: Option<HashMap<String, String>>,
    target_path: String,
}

// Download a remote file (with optional auth headers) and write it straight to
// disk. Used for GitHub Actions artifacts, which require a token even on public
// repositories and are too large to shuttle through the IPC as base64.
#[tauri::command]
async fn download_file(
    http_client: tauri::State<'_, AppHttpClient>,
    request: DownloadFileRequest,
) -> Result<u64, String> {
    if !request.url.starts_with("https://") {
        return Err("Only https URLs are allowed".into());
    }

    let mut builder = http_client.0.get(&request.url);
    if let Some(headers) = request.headers {
        for (key, value) in headers {
            builder = builder.header(&key, value);
        }
    }

    let response = builder
        .header("User-Agent", "AstroBoxCreatorConsole")
        .send()
        .await
        .map_err(|err| err.to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("download failed ({status})"));
    }

    let bytes = response.bytes().await.map_err(|err| err.to_string())?;
    let path_buf = PathBuf::from(&request.target_path);
    if let Some(parent) = path_buf.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    fs::write(&path_buf, &bytes).map_err(|err| err.to_string())?;
    Ok(bytes.len() as u64)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrepareReviewPackageRequest {
    url: String,
    #[serde(default)]
    headers: Option<HashMap<String, String>>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PreparedReviewPackage {
    cache_path: String,
    sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitReviewPackageRequest {
    cache_path: String,
    file_name: String,
    #[cfg_attr(target_os = "android", allow(dead_code))]
    #[serde(default)]
    target_path: Option<String>,
    #[serde(default)]
    key: Option<String>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CommittedReviewPackage {
    path: String,
    decrypted: bool,
}

fn review_download_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|err| err.to_string())?
        .join("review-downloads");
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    Ok(dir)
}

fn review_download_cache_path(dir: &std::path::Path) -> PathBuf {
    dir.join(format!(
        "package-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or_default()
    ))
}

/// 两阶段下载之间可能取密钥失败而留下缓存包。只清理超过一小时的旧文件，
/// 避免把用户同时触发的另一个下载缓存误删。
fn cleanup_review_download_cache(dir: &std::path::Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let now = std::time::SystemTime::now();
    let max_age = Duration::from_secs(60 * 60);
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !name
            .to_str()
            .is_some_and(|name| name.starts_with("package-"))
        {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > max_age);
        if stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn validate_cached_review_package(
    app: &tauri::AppHandle,
    raw_path: &str,
) -> Result<PathBuf, String> {
    let cache_dir = fs::canonicalize(review_download_cache_dir(app)?)
        .map_err(|err| err.to_string())?;
    let path = fs::canonicalize(PathBuf::from(raw_path))
        .map_err(|_| "下载缓存文件不存在或已被清理".to_string())?;
    if !path.starts_with(&cache_dir) {
        return Err("下载缓存路径不在允许范围内".to_string());
    }
    if !path.is_file() {
        return Err("下载缓存不是文件".to_string());
    }
    Ok(path)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// 与前端 `decodeResourceKey` 一致：64 位十六进制 → base64 → 32 字节原文。
fn decode_resource_key(key: &str) -> Result<Vec<u8>, String> {
    let trimmed = key.trim();
    if trimmed.len() == 64 && trimmed.chars().all(|ch| ch.is_ascii_hexdigit()) {
        let mut bytes = Vec::with_capacity(32);
        for index in (0..trimmed.len()).step_by(2) {
            bytes.push(
                u8::from_str_radix(&trimmed[index..index + 2], 16).map_err(|_| {
                    "密钥格式无效（需要 32 字节的 AES-256 密钥）".to_string()
                })?,
            );
        }
        return Ok(bytes);
    }
    if let Ok(decoded) = general_purpose::STANDARD.decode(trimmed) {
        if decoded.len() == 32 {
            return Ok(decoded);
        }
    }
    let raw = trimmed.as_bytes();
    if raw.len() == 32 {
        return Ok(raw.to_vec());
    }
    Err("密钥格式无效（需要 32 字节的 AES-256 密钥）".to_string())
}

fn decrypt_aes_256_ecb(ciphertext: &[u8], key: &str) -> Result<Vec<u8>, String> {
    if ciphertext.is_empty() || ciphertext.len() % 16 != 0 {
        return Err("密文长度不是 16 字节的整数倍，不是加密包体".to_string());
    }
    let key = decode_resource_key(key)?;
    let cipher = Decryptor::<Aes256>::new_from_slice(&key)
        .map_err(|err| format!("Invalid AES key: {err}"))?;
    let mut buffer = ciphertext.to_vec();
    let plain = cipher
        .decrypt_padded_mut::<Pkcs7>(&mut buffer)
        .map_err(|_| "密钥与包体不匹配".to_string())?;
    Ok(plain.to_vec())
}

/// 第一阶段：鉴权下载到应用缓存并计算密文哈希，供前端按哈希调用审核取密钥接口。
#[tauri::command]
async fn prepare_review_package(
    app: tauri::AppHandle,
    http_client: tauri::State<'_, AppHttpClient>,
    request: PrepareReviewPackageRequest,
) -> Result<PreparedReviewPackage, String> {
    if !request.url.starts_with("https://") {
        return Err("Only https URLs are allowed".into());
    }

    let mut builder = http_client.0.get(&request.url);
    if let Some(headers) = request.headers {
        for (key, value) in headers {
            builder = builder.header(&key, value);
        }
    }

    let response = builder
        .header("User-Agent", "AstroBoxCreatorConsole")
        .send()
        .await
        .map_err(|err| err.to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("download failed ({status})"));
    }

    let bytes = response.bytes().await.map_err(|err| err.to_string())?;
    let cache_dir = review_download_cache_dir(&app)?;
    cleanup_review_download_cache(&cache_dir);
    let cache_path = review_download_cache_path(&cache_dir);
    fs::write(&cache_path, &bytes).map_err(|err| err.to_string())?;

    Ok(PreparedReviewPackage {
        cache_path: cache_path.to_string_lossy().to_string(),
        sha256: sha256_hex(&bytes),
    })
}

/// 第二阶段：拿到密钥后解密，并写入最终位置（Android 为系统下载目录）。
/// 没有密钥说明服务端没有登记这份密文，按普通明文包原样保存。
#[tauri::command]
async fn commit_review_package(
    app: tauri::AppHandle,
    request: CommitReviewPackageRequest,
) -> Result<CommittedReviewPackage, String> {
    let cache_path = validate_cached_review_package(&app, &request.cache_path)?;
    let mut bytes = fs::read(&cache_path).map_err(|err| err.to_string())?;
    #[cfg(target_os = "android")]
    let file_name = {
        let trimmed = request.file_name.trim();
        if trimmed.is_empty() {
            "download"
        } else {
            trimmed
        }
    };
    #[cfg(not(target_os = "android"))]
    let _ = &request.file_name;
    let mut decrypted = false;
    if let Some(key) = request
        .key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty())
    {
        bytes = decrypt_aes_256_ecb(&bytes, key)?;
        decrypted = true;
    }

    #[cfg(target_os = "android")]
    let saved: Result<String, String> = {
        if decrypted {
            fs::write(&cache_path, &bytes).map_err(|err| err.to_string())?;
        }
        save_file_to_downloads_native(&app, &cache_path, file_name).await
    };
    #[cfg(not(target_os = "android"))]
    let saved: Result<String, String> = {
        let target = request
            .target_path
            .ok_or_else(|| "缺少保存路径".to_string())?;
        let target_path = PathBuf::from(target);
        if let Some(parent) = target_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|err| err.to_string())?;
            }
        }
        fs::write(&target_path, &bytes).map_err(|err| err.to_string())?;
        Ok(target_path.to_string_lossy().to_string())
    };

    let saved = saved?;
    let _ = fs::remove_file(&cache_path);
    Ok(CommittedReviewPackage {
        path: saved,
        decrypted,
    })
}

#[tauri::command]
fn discard_review_package(
    app: tauri::AppHandle,
    cache_path: String,
) -> Result<(), String> {
    let path = validate_cached_review_package(&app, &cache_path)?;
    fs::remove_file(path).map_err(|err| err.to_string())
}

#[cfg(target_os = "android")]
async fn save_file_to_downloads_native(
    app_handle: &tauri::AppHandle,
    source: &std::path::Path,
    file_name: &str,
) -> Result<String, String> {
    let main_window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "找不到主窗口，无法保存到系统下载目录".to_string())?;
    let source_path = source.to_string_lossy().to_string();
    let file_name = file_name.to_string();
    let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();

    main_window
        .with_webview(move |webview| {
            webview.jni_handle().exec(move |env, activity, _webview| {
                let result = (|| -> Result<String, String> {
                    let source = env
                        .new_string(source_path.as_str())
                        .map_err(|err| format!("无法创建下载文件路径: {err}"))?;
                    let source_obj = jni::objects::JObject::from(source);

                    let name = env
                        .new_string(file_name.as_str())
                        .map_err(|err| format!("无法创建下载文件名: {err}"))?;
                    let name_obj = jni::objects::JObject::from(name);

                    let saved_value = env
                        .call_method(
                            activity,
                            "saveFileToDownloads",
                            "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;",
                            &[
                                jni::objects::JValue::Object(&source_obj),
                                jni::objects::JValue::Object(&name_obj),
                            ],
                        )
                        .map_err(|err| format!("无法调用 Android 原生下载保存: {err}"))?
                        .l()
                        .map_err(|err| format!("无法读取 Android 原生下载保存结果: {err}"))?;
                    let saved_value = jni::objects::JString::from(saved_value);
                    let saved: String = env
                        .get_string(&saved_value)
                        .map_err(|err| format!("无法解析 Android 原生下载保存结果: {err}"))?
                        .into();

                    if let Some(message) = saved.strip_prefix("ERROR:") {
                        return Err(message.to_string());
                    }

                    Ok(saved.strip_prefix("OK:").unwrap_or(saved.as_str()).to_string())
                })();

                let _ = tx.send(result);
            });
        })
        .map_err(|err| format!("无法访问主 WebView 上下文: {err}"))?;

    match rx.recv_timeout(Duration::from_secs(30)) {
        Ok(result) => result,
        Err(_) => Err("保存到系统下载目录超时".to_string()),
    }
}

#[tauri::command]
fn set_ui_scale_active(app: tauri::AppHandle, active: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        return macos::custom_window::set_ui_scale_active(&app, active);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, active);
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let ai_http_client = ai::AiHttpClient::new().expect("无法初始化 AI 网络客户端");
    let astrobox_http_client = astrobox::AstroboxHttpClient::new().expect("无法初始化 AstroBox 网络客户端");
    let builder = tauri::Builder::default();
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_haptics::init());
    builder
        .manage(AppHttpClient(reqwest::Client::new()))
        .manage(ai_http_client)
        .manage(astrobox_http_client)
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // The log plugin is only used for its fern plumbing; the actual logger
        // is attached manually in `logger::init_logger` so that logging works
        // in release builds too.
        .plugin(tauri_plugin_log::Builder::default().skip_logger().build())
        .setup(|app| {
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            afdian::initialize_session_store(app.handle()).map_err(std::io::Error::other)?;
            logger::init_logger(app.handle())?;
            afdian_notifications::initialize(app);

            #[cfg(target_os = "macos")]
            macos::custom_window::adopt_tahoe_round_corners_style(app.handle());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            github_request,
            afdian_request,
            afdian::afdian_session_status,
            afdian::afdian_probe_session,
            afdian::afdian_password_login,
            afdian::afdian_send_quick_login_code,
            afdian::afdian_refresh_captcha,
            afdian::afdian_quick_login,
            afdian::afdian_logout,
            afdian::afdian_income_overview,
            afdian::afdian_management_overview,
            afdian::afdian_income_stats,
            afdian::afdian_received_orders,
            afdian::afdian_sponsors,
            afdian::afdian_message_dialogs,
            afdian::afdian_message_user_details,
            afdian::afdian_message_messages,
            afdian::afdian_message_send,
            afdian_notifications::afdian_message_notifications_set_enabled,
            afdian_notifications::afdian_message_notifications_set_context,
            afdian_notifications::afdian_message_auto_reply_set_enabled,
            ai::ai_api_key_status,
            ai::ai_api_key_save,
            ai::ai_api_key_delete,
            ai::ai_http_request,
            ai::ai_docs_search,
            astrobox::astrobox_review_request,
            encrypt_aes_256_ecb,
            app_build_info,
            write_text_file,
            download_file,
            prepare_review_package,
            commit_review_package,
            discard_review_package,
            set_ui_scale_active,
            fetch_media,
            image_compress::compress_image_to_webp,
            logger::frontend_log,
            resource_log::resource_log_start,
            resource_log::resource_log_write,
            resource_log::resource_log_discard,
            logs_archive::export_logs_archive,
            logs_share::prepare_logs_archive,
            logs_share::share_logs_archive,
            runtime_platform,
            runtime_arch
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
