use base64::{engine::general_purpose, Engine as _};
use image::{
    imageops::FilterType, metadata::Orientation, DynamicImage, ImageDecoder, ImageReader, RgbImage,
    RgbaImage,
};
use serde::{Deserialize, Serialize};
use std::io::Cursor;

const WEBP_MAX_DIMENSION: u32 = 16_383;
const INITIAL_QUALITY: f32 = 90.0;
const MIN_FULL_RES_QUALITY: f32 = 25.0;
const MIN_FALLBACK_QUALITY: f32 = 10.0;
const DOWNSCALE_INITIAL_QUALITY: f32 = 80.0;
const DOWNSCALE_MIN_QUALITY: f32 = 40.0;
const BINARY_SEARCH_STEPS: usize = 6;
const DOWNSCALE_FACTORS: &[f32] = &[0.85, 0.72, 0.60, 0.50, 0.40, 0.30, 0.22];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressImageRequest {
    pub data_base64: String,
    pub target_bytes: usize,
    #[serde(default)]
    pub max_dimension: Option<u32>,
    #[serde(default)]
    pub allow_downscale: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressImageResponse {
    pub data_base64: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
}

enum PreparedPixels {
    Rgb(RgbImage),
    Rgba(RgbaImage),
}

impl PreparedPixels {
    fn from_image(img: &DynamicImage) -> Self {
        if img.color().has_alpha() {
            let rgba = img.to_rgba8();
            if rgba.pixels().any(|p| p[3] < 255) {
                return Self::Rgba(rgba);
            }
        }
        Self::Rgb(img.to_rgb8())
    }

    fn dimensions(&self) -> (u32, u32) {
        match self {
            Self::Rgb(buf) => buf.dimensions(),
            Self::Rgba(buf) => buf.dimensions(),
        }
    }

    fn encode_webp(&self, quality: f32) -> Vec<u8> {
        match self {
            Self::Rgb(buf) => {
                let (w, h) = buf.dimensions();
                webp::Encoder::from_rgb(buf.as_raw(), w, h)
                    .encode(quality)
                    .to_vec()
            }
            Self::Rgba(buf) => {
                let (w, h) = buf.dimensions();
                webp::Encoder::from_rgba(buf.as_raw(), w, h)
                    .encode(quality)
                    .to_vec()
            }
        }
    }
}

/// Binary-search the highest WebP quality in `[min_quality, max_quality]` that
/// fits within `target_bytes`. Returns `Ok(bytes)` when a fitting encoding is
/// found, or `Err(smallest_bytes)` with the `min_quality` encoding otherwise.
fn encode_within_target(
    pixels: &PreparedPixels,
    target_bytes: usize,
    min_quality: f32,
    max_quality: f32,
) -> Result<Vec<u8>, Vec<u8>> {
    let high = pixels.encode_webp(max_quality);
    if high.len() <= target_bytes {
        return Ok(high);
    }

    let low = pixels.encode_webp(min_quality);
    if low.len() > target_bytes {
        return Err(low);
    }

    let mut best = low;
    let mut lo = min_quality;
    let mut hi = max_quality;

    for _ in 0..BINARY_SEARCH_STEPS {
        let mid = (lo + hi) * 0.5;
        let candidate = pixels.encode_webp(mid);
        if candidate.len() <= target_bytes {
            best = candidate;
            lo = mid;
        } else {
            hi = mid;
        }
    }

    Ok(best)
}

fn clamp_dimensions(img: DynamicImage, max_dim: u32) -> DynamicImage {
    let (w, h) = (img.width(), img.height());
    if w <= max_dim && h <= max_dim {
        return img;
    }
    img.resize(max_dim, max_dim, FilterType::Lanczos3)
}

fn decode_oriented_image(input: &[u8]) -> Result<DynamicImage, String> {
    let reader = ImageReader::new(Cursor::new(input))
        .with_guessed_format()
        .map_err(|err| format!("Failed to detect image format: {err}"))?;
    let mut decoder = reader
        .into_decoder()
        .map_err(|err| format!("Failed to create image decoder: {err}"))?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|err| format!("Failed to decode image: {err}"))?;
    img.apply_orientation(orientation);
    if img.width() == 0 || img.height() == 0 {
        return Err("Image has zero width or height".to_string());
    }
    Ok(img)
}

pub(crate) fn compress_to_webp_bytes(
    input: &[u8],
    target_bytes: usize,
    max_dimension: Option<u32>,
    allow_downscale: bool,
) -> Result<(Vec<u8>, u32, u32), String> {
    if target_bytes == 0 {
        return Err("target_bytes must be greater than zero".to_string());
    }

    let mut img = decode_oriented_image(input)?;
    let hard_max = max_dimension
        .map(|limit| limit.clamp(1, WEBP_MAX_DIMENSION))
        .unwrap_or(WEBP_MAX_DIMENSION);
    img = clamp_dimensions(img, hard_max);

    let full_pixels = PreparedPixels::from_image(&img);
    let (full_w, full_h) = full_pixels.dimensions();

    match encode_within_target(&full_pixels, target_bytes, MIN_FULL_RES_QUALITY, INITIAL_QUALITY) {
        Ok(bytes) => return Ok((bytes, full_w, full_h)),
        Err(mut best_attempt) => {
            let mut best_dims = (full_w, full_h);

            if allow_downscale {
                for &factor in DOWNSCALE_FACTORS {
                    let next_w = ((full_w as f32) * factor).round().max(1.0) as u32;
                    let next_h = ((full_h as f32) * factor).round().max(1.0) as u32;
                    if next_w == full_w && next_h == full_h {
                        continue;
                    }
                    let resized = img.resize_exact(next_w, next_h, FilterType::Lanczos3);
                    let scaled_pixels = PreparedPixels::from_image(&resized);
                    match encode_within_target(
                        &scaled_pixels,
                        target_bytes,
                        DOWNSCALE_MIN_QUALITY,
                        DOWNSCALE_INITIAL_QUALITY,
                    ) {
                        Ok(bytes) => return Ok((bytes, next_w, next_h)),
                        Err(candidate) => {
                            if candidate.len() < best_attempt.len() {
                                best_attempt = candidate;
                                best_dims = (next_w, next_h);
                            }
                        }
                    }
                }
            }

            // Final quality pass down to MIN_FALLBACK_QUALITY if still over budget.
            let final_img = if best_dims != (full_w, full_h) {
                img.resize_exact(best_dims.0, best_dims.1, FilterType::Lanczos3)
            } else {
                img
            };
            let final_pixels = PreparedPixels::from_image(&final_img);
            let final_max = if allow_downscale {
                DOWNSCALE_MIN_QUALITY
            } else {
                MIN_FULL_RES_QUALITY
            };
            match encode_within_target(&final_pixels, target_bytes, MIN_FALLBACK_QUALITY, final_max) {
                Ok(bytes) => Ok((bytes, best_dims.0, best_dims.1)),
                Err(candidate) => {
                    if candidate.len() < best_attempt.len() {
                        Ok((candidate, best_dims.0, best_dims.1))
                    } else {
                        Ok((best_attempt, best_dims.0, best_dims.1))
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub async fn compress_image_to_webp(
    request: CompressImageRequest,
) -> Result<CompressImageResponse, String> {
    tokio::task::spawn_blocking(move || {
        let input = general_purpose::STANDARD
            .decode(&request.data_base64)
            .map_err(|err| format!("Invalid image base64: {err}"))?;
        let (output, width, height) = compress_to_webp_bytes(
            &input,
            request.target_bytes,
            request.max_dimension,
            request.allow_downscale,
        )?;
        Ok(CompressImageResponse {
            data_base64: general_purpose::STANDARD.encode(output),
            mime_type: "image/webp".to_string(),
            width,
            height,
        })
    })
    .await
    .map_err(|err| format!("Image compression task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgba};

    fn make_noisy_png(width: u32, height: u32, transparent: bool) -> Vec<u8> {
        let mut img = RgbaImage::new(width, height);
        let mut seed: u32 = 0x1234_5678;
        for y in 0..height {
            for x in 0..width {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let r = ((seed >> 24) ^ (x as u32)) as u8;
                let g = ((seed >> 16) ^ (y as u32)) as u8;
                let b = ((seed >> 8) ^ ((x + y) as u32)) as u8;
                let a = if transparent && (x + y) % 5 == 0 { 128 } else { 255 };
                img.put_pixel(x, y, Rgba([r, g, b, a]));
            }
        }
        let mut buf = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, ImageFormat::Png)
            .expect("encode test png");
        buf.into_inner()
    }

    fn is_webp(bytes: &[u8]) -> bool {
        bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP"
    }

    #[test]
    fn compresses_large_png_under_500kb_webp() {
        let png = make_noisy_png(900, 900, false);
        assert!(png.len() > 500 * 1024, "test PNG should exceed 500KB");

        let (webp, w, h) = compress_to_webp_bytes(&png, 500 * 1024, None, true)
            .expect("compress large png");
        assert!(is_webp(&webp));
        assert!(webp.len() <= 500 * 1024, "got {} bytes", webp.len());
        assert!(w > 0 && h > 0);
    }

    #[test]
    fn preserves_transparency_in_webp() {
        let png = make_noisy_png(400, 400, true);
        let (webp, w, h) = compress_to_webp_bytes(&png, 200 * 1024, None, false)
            .expect("compress transparent png");
        assert!(is_webp(&webp));
        assert_eq!((w, h), (400, 400));

        let decoded = image::load_from_memory(&webp).expect("decode output webp");
        let rgba = decoded.to_rgba8();
        assert!(rgba.pixels().any(|p| p[3] < 255), "alpha channel should be preserved");
    }

    #[test]
    fn resizes_oversized_icon_to_max_dimension() {
        let png = make_noisy_png(1024, 1024, true);
        let (webp, w, h) = compress_to_webp_bytes(&png, 100 * 1024, Some(512), false)
            .expect("compress icon");
        assert!(is_webp(&webp));
        assert_eq!((w, h), (512, 512));
        assert!(webp.len() <= 100 * 1024, "got {} bytes", webp.len());
    }

    #[test]
    fn downscales_when_needed_to_meet_tight_budget() {
        let png = make_noisy_png(1200, 1200, false);
        let (webp, w, h) = compress_to_webp_bytes(&png, 80 * 1024, None, true)
            .expect("downscale to fit tight budget");
        assert!(is_webp(&webp));
        assert!(webp.len() <= 80 * 1024, "got {} bytes", webp.len());
        assert!(w < 1200 && h < 1200);
    }
}
