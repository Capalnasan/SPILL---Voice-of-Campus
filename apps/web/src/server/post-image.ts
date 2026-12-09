import sharp from "sharp";
import { MAX_LIVE_IMAGE_BYTES } from "@/lib/media-limits";

export async function processPostImage(value: unknown) {
  if (typeof value !== "string") return null;
  const data = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!data) return null;
  const input = Buffer.from(data[2], "base64");
  if (!input.length || input.length > MAX_LIVE_IMAGE_BYTES) return null;

  try {
    const image = sharp(input, { limitInputPixels: 10_000_000 });
    const metadata = await image.metadata();
    if (metadata.format !== data[1] || (metadata.pages ?? 1) > 1) return null;
    const result = await image.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 }).toBuffer();
    return result.byteLength <= 768 * 1024 ? result : null;
  } catch {
    return null;
  }
}
