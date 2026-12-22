import imageCompression from "browser-image-compression";
import { pickFiles } from "./file-picker";
import { sendApiRequest } from "~/api/astrobox/request";
import { ccT } from "~/i18n/core";

type Media = { id: string; url: string };
const base64 = (file: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1]!);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

export async function pickArticleMedia(video: boolean, progress: (percent: number) => void, allowGif = false) {
  const [file] = await pickFiles({ accept: video ? "mp4" : allowGif ? "jpg,jpeg,webp,png,gif" : "jpg,jpeg,webp,png" });
  if (!file) return;
  const gif = !video && /^GIF8[79]a$/.test(await file.slice(0, 6).text());
  if (gif && !allowGif) throw new Error(ccT("请使用静态图片作为封面"));
  if (gif && file.size > 6 * 1024 * 1024) throw new Error(ccT("正文 GIF 不超过 6 MiB"));
  if (!video && !gif) {
    if (file.size > 20 * 1024 * 1024) throw new Error(ccT("图片大小不能超过 20 MiB"));
    const optimized = await imageCompression(file, { maxSizeMB: 0.95, maxWidthOrHeight: 1600, useWebWorker: false });
    return sendApiRequest<Media>("/ugc/image", "POST", undefined, { base64: await base64(optimized) });
  }
  if (!file.size || file.size > 12 * 1024 * 1024) throw new Error(ccT("视频大小不能超过 12 MiB"));
  const path = gif ? "/ugc/article-gif" : "/ugc/article-video";
  const { id, chunkSize } = await sendApiRequest<{ id: string; chunkSize: number }>(
    path + "/start", "POST", undefined, { size: file.size },
  );
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) throw new Error("invalid_chunk_size");
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const chunk = file.slice(offset, offset + chunkSize);
    const part = await sendApiRequest<Partial<Media> & { next: number }>(
      path + "/part", "POST", undefined, { id, offset, base64: await base64(chunk) },
    );
    if (part.next !== offset + chunk.size) throw new Error("invalid_media_offset");
    progress(Math.round(100 * part.next / file.size));
    if (part.next === file.size && part.id && part.url) return { id: part.id, url: part.url };
  }
  throw new Error("incomplete_media");
}
