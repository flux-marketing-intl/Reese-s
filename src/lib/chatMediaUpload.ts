import { supabase } from './supabase';
import type { ChatAttachmentMeta } from '../types/database';

export const MAX_OUTBOUND_MMS_IMAGES = 10;
const MAX_DIMENSION = 1280;
const TARGET_COMPRESSED_BYTES = 240 * 1024;
const MAX_UPLOAD_BYTES = 512 * 1024;
const MAX_RAW_FILE_BYTES = 25 * 1024 * 1024;

const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

interface PreparedImage {
  blob: Blob;
  name: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  width?: number;
  height?: number;
}

export function isSupportedImageFile(file: File): boolean {
  const mime = file.type.toLowerCase();
  if (ALLOWED_MIME_TYPES.has(mime)) return true;
  if (!mime || mime === 'application/octet-stream') {
    return ALLOWED_EXTENSIONS.test(file.name);
  }
  return false;
}

function fitWithin(w: number, h: number, maxSide: number): { width: number; height: number } {
  if (w <= 0 || h <= 0) return { width: 1, height: 1 };
  if (w <= maxSide && h <= maxSide) return { width: w, height: h };
  if (w >= h) {
    return { width: maxSide, height: Math.max(1, Math.round((h * maxSide) / w)) };
  }
  return { width: Math.max(1, Math.round((w * maxSide) / h)), height: maxSide };
}

async function loadImageSource(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to <img> element below if createImageBitmap rejects format/options
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode ${file.name || 'image'}`));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image encoding failed'));
          return;
        }
        resolve(blob);
      },
      mime,
      quality,
    );
  });
}

function toJpgFileName(rawName: string): string {
  return rawName.includes('.') ? rawName.replace(/\.[^.]+$/, '.jpg') : `${rawName}.jpg`;
}

async function prepareImageForMms(file: File, index: number): Promise<PreparedImage> {
  if (file.size === 0) {
    throw new Error(`${file.name || 'Image'} is empty`);
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`${file.name || 'Image'} exceeds 25 MB limit`);
  }
  if (!isSupportedImageFile(file)) {
    throw new Error(`Unsupported file "${file.name}". Please choose a JPG, PNG, WebP, or GIF image.`);
  }

  const mimeLower = file.type.toLowerCase();
  const baseName = file.name?.trim() || `photo-${index + 1}.jpg`;

  // Preserve animated/compact GIF or small WebP directly under the budget.
  if (mimeLower === 'image/gif' && file.size <= MAX_UPLOAD_BYTES) {
    const src = await loadImageSource(file).catch(() => null);
    const dims = src ? { width: src.width, height: src.height } : {};
    src?.cleanup();
    return { blob: file, name: baseName, mime: 'image/gif', ext: 'gif', ...dims };
  }
  if (mimeLower === 'image/webp' && file.size <= MAX_UPLOAD_BYTES) {
    const src = await loadImageSource(file);
    try {
      return {
        blob: file,
        name: baseName,
        mime: 'image/webp',
        ext: 'webp',
        width: src.width,
        height: src.height,
      };
    } finally {
      src.cleanup();
    }
  }

  const src = await loadImageSource(file);
  try {
    if (
      mimeLower === 'image/jpeg' &&
      file.size <= 160 * 1024 &&
      Math.max(src.width, src.height) <= MAX_DIMENSION
    ) {
      return {
        blob: file,
        name: baseName,
        mime: 'image/jpeg',
        ext: 'jpg',
        width: src.width,
        height: src.height,
      };
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    let best: { blob: Blob; width: number; height: number } | null = null;
    const dimSteps = [MAX_DIMENSION, 960, 720];
    const qualitySteps = [0.85, 0.74, 0.62, 0.5];

    for (const dimCap of dimSteps) {
      const { width, height } = fitWithin(src.width, src.height, dimCap);
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      src.draw(ctx, width, height);

      for (const q of qualitySteps) {
        const blob = await canvasToBlob(canvas, 'image/jpeg', q);
        if (!best || blob.size < best.blob.size) {
          best = { blob, width, height };
        }
        if (blob.size <= TARGET_COMPRESSED_BYTES) {
          return {
            blob,
            name: toJpgFileName(baseName),
            mime: 'image/jpeg',
            ext: 'jpg',
            width,
            height,
          };
        }
      }
    }

    if (!best || best.blob.size > MAX_UPLOAD_BYTES) {
      throw new Error(`Could not compress "${baseName}" below 512 KB`);
    }
    return {
      blob: best.blob,
      name: toJpgFileName(baseName),
      mime: 'image/jpeg',
      ext: 'jpg',
      width: best.width,
      height: best.height,
    };
  } finally {
    src.cleanup();
  }
}

export async function compressAndUploadChatImages(
  files: File[],
  userId: string,
): Promise<ChatAttachmentMeta[]> {
  if (!userId) throw new Error('Not signed in');
  if (files.length === 0) return [];
  if (files.length > MAX_OUTBOUND_MMS_IMAGES) {
    throw new Error(`You can attach up to ${MAX_OUTBOUND_MMS_IMAGES} photos per message`);
  }

  // Compress and validate every file before uploading so partial failures leave no orphan files.
  const prepared = await Promise.all(files.map((file, idx) => prepareImageForMms(file, idx)));

  const uploaded: ChatAttachmentMeta[] = [];
  for (const item of prepared) {
    const id =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const storagePath = `outbound/${userId}/${id}.${item.ext}`;
    const { error } = await supabase.storage
      .from('chat-attachments')
      .upload(storagePath, item.blob, {
        contentType: item.mime,
        upsert: false,
        cacheControl: '31536000',
      });
    if (error) {
      throw new Error(`Failed to upload "${item.name}": ${error.message}`);
    }
    uploaded.push({
      name: item.name,
      mime: item.mime,
      size: item.blob.size,
      storage_path: storagePath,
      width: item.width,
      height: item.height,
    });
  }
  return uploaded;
}
