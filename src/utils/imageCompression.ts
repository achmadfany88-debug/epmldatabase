/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Client-side adaptive image compression utility for EPML Connectivity.
 * Compresses raster images (JPEG, PNG, WebP, BMP) before uploading to Supabase Storage
 * or saving into database JSON fields so file sizes stay lightweight (~100-450 KB)
 * while maintaining normal, sharp visual clarity.
 */

export interface ImageCompressionOptions {
  /** Maximum width or height in pixels (aspect ratio always preserved; never upscales). Default: 1920 */
  maxDimension?: number;
  /** Target maximum file size in bytes before applying a gentle quality step-down. Default: 450 KB */
  maxTargetBytes?: number;
  /** Initial output quality (0.7 - 0.92). Default: 0.85 */
  initialQuality?: number;
  /** Minimum acceptable quality floor to keep visual appearance crisp & normal. Default: 0.72 */
  minQuality?: number;
  /** Prefer WebP when supported by browser canvas (smaller at equal visual sharpness). Default: true */
  preferWebp?: boolean;
}

export interface CompressedImageResult {
  file: File;
  blob: Blob;
  dataUrl: string;
  mimeType: string;
  ext: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  wasCompressed: boolean;
}

const DEFAULT_OPTIONS: Required<ImageCompressionOptions> = {
  maxDimension: 1920,
  maxTargetBytes: 450 * 1024, // 450 KB
  initialQuality: 0.85,
  minQuality: 0.72,
  preferWebp: true
};

function getExtForMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('png')) return 'png';
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('pdf')) return 'pdf';
  return 'jpg';
}

function replaceFileExtension(fileName: string, nextExt: string): string {
  const clean = (fileName || 'image').trim();
  if (clean.includes('.')) {
    return clean.replace(/\.[^/.]+$/, `.${nextExt}`);
  }
  return `${clean}.${nextExt}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca hasil kompresi gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('FileReader error saat mengonversi blob gambar.'));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar untuk kompresi.'));
    img.src = src;
  });
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise(resolve => {
    try {
      canvas.toBlob(blob => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

function canCompressRasterMime(mimeType: string): boolean {
  const lower = (mimeType || '').toLowerCase();
  if (!lower.startsWith('image/')) return false;
  // Never rasterize SVG or animated GIF
  if (lower.includes('svg') || lower.includes('gif')) return false;
  return true;
}

export function formatFileSizeKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Compresses an uploaded `File` client-side while preserving normal image quality.
 * Automatically falls back safely on non-image files (e.g., PDF, SVG) or non-DOM runtimes.
 */
export async function compressImageFile(
  file: File,
  options?: ImageCompressionOptions
): Promise<CompressedImageResult> {
  const opts = { ...DEFAULT_OPTIONS, ...(options || {}) };
  const origMime = file.type || 'application/octet-stream';
  const origExt = getExtForMime(origMime);

  // Skip compression in SSR/Node test environments or for non-raster files
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !canCompressRasterMime(origMime)
  ) {
    const dataUrl =
      typeof FileReader !== 'undefined' ? await blobToDataUrl(file).catch(() => '') : '';
    return {
      file,
      blob: file,
      dataUrl,
      mimeType: origMime,
      ext: origExt,
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      wasCompressed: false
    };
  }

  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await loadHtmlImage(objectUrl);

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      const fallbackUrl = await blobToDataUrl(file);
      return {
        file,
        blob: file,
        dataUrl: fallbackUrl,
        mimeType: origMime,
        ext: origExt,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false
      };
    }

    // Proportional downscale only if exceeding maxDimension (never upscale)
    let targetW = srcW;
    let targetH = srcH;
    if (srcW > opts.maxDimension || srcH > opts.maxDimension) {
      if (srcW >= srcH) {
        targetW = opts.maxDimension;
        targetH = Math.max(1, Math.round((srcH * opts.maxDimension) / srcW));
      } else {
        targetH = opts.maxDimension;
        targetW = Math.max(1, Math.round((srcW * opts.maxDimension) / srcH));
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const fallbackUrl = await blobToDataUrl(file);
      return {
        file,
        blob: file,
        dataUrl: fallbackUrl,
        mimeType: origMime,
        ext: origExt,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const hasPotentialAlpha = origMime.includes('png') || origMime.includes('webp');
    let targetMime = opts.preferWebp ? 'image/webp' : 'image/jpeg';

    // Test WebP encoding support cleanly on first pass
    if (!hasPotentialAlpha && targetMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let bestBlob = await canvasToBlobAsync(canvas, targetMime, opts.initialQuality);

    // Fallback to JPEG if browser cannot encode WebP (returns png or null)
    if (!bestBlob || (targetMime === 'image/webp' && bestBlob.type !== 'image/webp')) {
      targetMime = 'image/jpeg';
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      bestBlob = await canvasToBlobAsync(canvas, targetMime, opts.initialQuality);
    }

    // Gentle adaptive step-down ONLY if still larger than maxTargetBytes, stopping at minQuality
    if (bestBlob && bestBlob.size > opts.maxTargetBytes) {
      const qualitySteps = [0.78, opts.minQuality];
      for (const q of qualitySteps) {
        if (q >= opts.initialQuality) continue;
        const candidate = await canvasToBlobAsync(canvas, targetMime, q);
        if (candidate && candidate.size < bestBlob.size) {
          bestBlob = candidate;
        }
        if (bestBlob.size <= opts.maxTargetBytes) break;
      }
    }

    // If original is already smaller and didn't need resizing, keep original untouched
    const wasResized = targetW < srcW || targetH < srcH;
    if (!bestBlob || (!wasResized && bestBlob.size >= file.size)) {
      const origDataUrl = await blobToDataUrl(file);
      return {
        file,
        blob: file,
        dataUrl: origDataUrl,
        mimeType: origMime,
        ext: origExt,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false
      };
    }

    const finalMime = bestBlob.type || targetMime;
    const finalExt = getExtForMime(finalMime);
    const finalName = replaceFileExtension(file.name, finalExt);
    const compressedFile = new File([bestBlob], finalName, {
      type: finalMime,
      lastModified: Date.now()
    });
    const compressedDataUrl = await blobToDataUrl(bestBlob);

    return {
      file: compressedFile,
      blob: bestBlob,
      dataUrl: compressedDataUrl,
      mimeType: finalMime,
      ext: finalExt,
      originalSizeBytes: file.size,
      compressedSizeBytes: bestBlob.size,
      wasCompressed: true
    };
  } catch (err) {
    console.warn('[imageCompression] Fallback ke file asli karena error kompresi:', err);
    const fallbackUrl = await blobToDataUrl(file).catch(() => '');
    return {
      file,
      blob: file,
      dataUrl: fallbackUrl,
      mimeType: origMime,
      ext: origExt,
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      wasCompressed: false
    };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

/**
 * Compresses a Base64 Data URL (`data:image/...;base64,...`) into an optimized Blob & Data URL
 * before uploading to Supabase Storage or storing in JSON payloads.
 */
export async function compressDataUrl(
  dataUrl: string,
  fileName: string = 'evidence_photo.jpg',
  options?: ImageCompressionOptions
): Promise<CompressedImageResult | null> {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;

  try {
    const mimeType = match[1] || 'image/jpeg';
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const rawBlob = new Blob([bytes], { type: mimeType });
    const ext = getExtForMime(mimeType);
    const safeFileName = replaceFileExtension(fileName, ext);

    // Non-DOM (Node test runner) fallback without File constructor issues
    if (typeof window === 'undefined' || typeof File === 'undefined') {
      return {
        file: rawBlob as unknown as File,
        blob: rawBlob,
        dataUrl,
        mimeType,
        ext,
        originalSizeBytes: rawBlob.size,
        compressedSizeBytes: rawBlob.size,
        wasCompressed: false
      };
    }

    const rawFile = new File([rawBlob], safeFileName, { type: mimeType });
    return await compressImageFile(rawFile, options);
  } catch {
    return null;
  }
}
