/**
 * An in-memory image store. Images come from the page (upload, paste, drop)
 * and are returned as they are: the development host does not resize or
 * re-encode, so `ImageDataOptions` is ignored. The macOS host does both.
 */

import { randomUUID } from "node:crypto";
import { TooleryError, type ImageData, type ImageDataOptions, type ImageRef, type ImageStore } from "@toolery/protocol";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** Width and height read from a PNG, GIF or JPEG header; null for other formats or damaged data. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG: signature, then the IHDR chunk with width and height.
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // GIF: "GIF8", then little-endian logical screen size.
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  // JPEG: walk the segments to the first start-of-frame marker.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1]!;
      const length = view.getUint16(offset + 2);
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      offset += 2 + length;
    }
  }
  return null;
}

interface Stored {
  ref: ImageRef;
  bytes: Uint8Array;
}

export class MemoryImageStore implements ImageStore {
  private readonly images = new Map<string, Stored>();

  constructor(private readonly capacity = 50) {}

  /**
   * Stores an image. `size` is what the page measured; the header is used
   * when it is missing. Throws TooleryError "bad_request" for unknown types,
   * empty or oversized data.
   */
  put(bytes: Uint8Array, mime: string, size?: { width: number; height: number }): ImageRef {
    const type = mime.split(";")[0]!.trim().toLowerCase();
    if (!ACCEPTED.includes(type)) throw new TooleryError({ code: "bad_request", message: `Unsupported image type "${mime}" (use PNG, JPEG, GIF or WebP)` });
    if (bytes.length === 0) throw new TooleryError({ code: "bad_request", message: "The image is empty" });
    if (bytes.length > MAX_IMAGE_BYTES) throw new TooleryError({ code: "bad_request", message: `The image is larger than ${MAX_IMAGE_BYTES} bytes` });
    const measured = size && size.width > 0 && size.height > 0 ? size : imageSize(bytes);
    const ref: ImageRef = { id: `img-${randomUUID()}`, mime: type, width: measured?.width ?? 0, height: measured?.height ?? 0 };
    this.images.set(ref.id, { ref, bytes: bytes.slice() });
    while (this.images.size > this.capacity) {
      const oldest = this.images.keys().next().value;
      if (oldest === undefined) break;
      this.images.delete(oldest);
    }
    return { ...ref };
  }

  ref(id: string): ImageRef | undefined {
    const stored = this.images.get(id);
    return stored ? { ...stored.ref } : undefined;
  }

  async getData(image: ImageRef, _options?: ImageDataOptions): Promise<ImageData> {
    const stored = image && typeof image.id === "string" ? this.images.get(image.id) : undefined;
    if (!stored) throw new TooleryError({ code: "bad_request", message: `Unknown image "${String(image?.id)}" (images are kept in memory and lost on restart)` });
    return {
      base64: Buffer.from(stored.bytes).toString("base64"),
      mime: stored.ref.mime,
      width: stored.ref.width,
      height: stored.ref.height,
    };
  }
}
