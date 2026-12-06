package moe.astralsight.astroboxcc

import android.Manifest
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.annotation.Keep
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import java.io.File
import java.io.IOException

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    // Tauri 2.11+ no longer wires the plugin lifecycle automatically here;
    // without this call the Android plugins are never initialized ("die").
    getPluginManager().onActivityCreate(this)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.isStatusBarContrastEnforced = false
    window.isNavigationBarContrastEnforced = false

    // Android 9 及以下写公共下载目录仍需要存储权限；Android 10+ 走 MediaStore，
    // 不需要也无法用这个权限。只在旧系统上提前申请，避免首次下载时才失败。
    if (
      Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
      checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
    ) {
      requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), DOWNLOADS_PERMISSION_REQUEST)
    }
  }

  @Keep
  fun saveFileToDownloads(sourcePath: String, fileName: String): String {
    return try {
      val source = File(sourcePath)
      if (!source.isFile) {
        return "ERROR:待保存的下载文件不存在"
      }
      val safeName = sanitizeDownloadFileName(fileName)
      val saved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        saveToMediaStoreDownloads(source, safeName)
      } else {
        saveToLegacyDownloads(source, safeName)
      }
      "OK:$saved"
    } catch (error: Throwable) {
      Log.e("AstroBoxCCDownloads", "failed to save file to downloads", error)
      "ERROR:${error.message ?: error.javaClass.simpleName}"
    }
  }

  private fun saveToMediaStoreDownloads(source: File, fileName: String): String {
    val resolver = contentResolver
    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, fileName)
      put(MediaStore.Downloads.MIME_TYPE, mimeTypeForDownload(fileName))
      put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    val uri = resolver.insert(collection, values)
      ?: throw IOException("无法在系统下载目录创建文件")
    try {
      val output = resolver.openOutputStream(uri)
        ?: throw IOException("无法写入系统下载目录")
      output.use { target ->
        source.inputStream().use { input -> input.copyTo(target) }
      }
      val completed = ContentValues().apply {
        put(MediaStore.Downloads.IS_PENDING, 0)
      }
      resolver.update(uri, completed, null, null)
      return uri.toString()
    } catch (error: Throwable) {
      resolver.delete(uri, null, null)
      throw error
    }
  }

  private fun saveToLegacyDownloads(source: File, fileName: String): String {
    if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("没有存储权限，无法写入系统下载目录")
    }
    val directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    if (!directory.exists() && !directory.mkdirs()) {
      throw IOException("无法创建系统下载目录")
    }
    var target = File(directory, fileName)
    if (target.exists()) {
      val extension = fileName.substringAfterLast('.', "")
      val base = if (extension.isEmpty()) fileName else fileName.removeSuffix(".$extension")
      var index = 1
      while (target.exists()) {
        val candidate = if (extension.isEmpty()) "$base ($index)" else "$base ($index).$extension"
        target = File(directory, candidate)
        index += 1
      }
    }
    source.inputStream().use { input ->
      target.outputStream().use { output -> input.copyTo(output) }
    }
    MediaScannerConnection.scanFile(this, arrayOf(target.absolutePath), null, null)
    return target.absolutePath
  }

  private fun sanitizeDownloadFileName(fileName: String): String {
    val base = fileName.substringAfterLast('/').substringAfterLast('\\').ifBlank { "download" }
    return base.replace(Regex("[\\\\/:*?\"<>|]"), "_")
  }

  private fun mimeTypeForDownload(fileName: String): String {
    val extension = fileName.substringAfterLast('.', "").lowercase()
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
      ?: "application/octet-stream"
  }

  companion object {
    private const val DOWNLOADS_PERMISSION_REQUEST = 0x1001
  }

  @Keep
  fun shareFileFromNative(path: String, fileName: String, mimeType: String): Boolean {
    return try {
      val file = File(path)
      if (!file.isFile) {
        Log.e("AstroBoxCCShare", "share source file does not exist: $path")
        return false
      }

      val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
      val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = mimeType.ifBlank { "application/octet-stream" }
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_TITLE, fileName)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      startActivity(Intent.createChooser(sendIntent, fileName))
      true
    } catch (error: Throwable) {
      Log.e("AstroBoxCCShare", "failed to launch native share sheet", error)
      false
    }
  }
}
