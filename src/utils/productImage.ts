export const MAX_PRODUCT_IMAGES_PER_PRODUCT = 5;
export const MAX_CATALOG_IMAGE_COUNT = 100;
export const MAX_CATALOG_IMAGE_BYTES = Math.round(7.5 * 1024 * 1024); // 7.5 MB Base64 budget inside 10 MB tenant-state limit
export const CATALOG_IMAGE_WARNING_COUNT = 80; // 80% of 100 images
export const CATALOG_IMAGE_WARNING_BYTES = 6 * 1024 * 1024; // 80% of 7.5 MB
export const SAVER_MODE_IMAGE_THRESHOLD = 25;

export const ADAPTIVE_COMPRESSION_NOTICE = 'تم تحسين جودة الصورة تلقائياً لتوفير مساحة الكتالوج';

const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB raw upload cap
const STANDARD_MAX_OUTPUT_BYTES = 500 * 1024; // 500 KB binary cap in standard mode
const SAVER_MAX_OUTPUT_BYTES = 180 * 1024; // Tighter output cap in saver mode (>25 images)
const EMERGENCY_MAX_OUTPUT_BYTES = 95 * 1024; // Tight output cap in emergency mode (approaching 7.5 MB)

export type ImageCompressionProfile = 'standard' | 'saver' | 'emergency';

export interface CompressedProductImageResult {
  dataUrl: string;
  byteSize: number;
  dataUrlBytes: number;
  width: number;
  height: number;
  originalBytes: number;
  profile: ImageCompressionProfile;
  notice?: string;
}

export interface CatalogImageQuotaStats {
  totalCount: number;
  totalBytes: number;
  maxCount: number;
  maxBytes: number;
  warningCount: number;
  warningBytes: number;
  countPercent: number;
  bytesPercent: number;
  isWarning: boolean;
  isLimitReached: boolean;
  limitReason: 'count' | 'bytes' | null;
}

export function normalizeProductImages(product?: {
  imageUrl?: string;
  imageUrls?: string[];
} | null): string[] {
  if (!product) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  const pushUnique = (raw?: string) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  if (Array.isArray(product.imageUrls)) {
    for (const item of product.imageUrls) {
      pushUnique(item);
      if (out.length >= MAX_PRODUCT_IMAGES_PER_PRODUCT) break;
    }
    // Preserve explicit empty array [] when all images were intentionally cleared;
    // only mirror legacy imageUrl if imageUrls wasn't emptied alongside a stale imageUrl? No:
    // if callers always keep imageUrl mirrored, an empty array means 0 images.
    return out;
  }

  pushUnique(product.imageUrl);
  return out;
}

export function estimateImagePayloadBytes(src?: string): number {
  if (typeof src !== 'string') return 0;
  const trimmed = src.trim();
  if (!trimmed) return 0;
  // Base64 data URLs sit directly inside JSON payload; count actual string bytes
  return trimmed.length;
}

export function getCatalogImageQuotaStats(
  products: Array<{ id?: string; imageUrl?: string; imageUrls?: string[] }>,
  options?: {
    overrideProductId?: string;
    overrideImages?: string[];
  }
): CatalogImageQuotaStats {
  let totalCount = 0;
  let totalBytes = 0;
  let foundOverride = false;

  for (const p of products) {
    const imgs =
      options?.overrideProductId && p.id === options.overrideProductId && Array.isArray(options.overrideImages)
        ? normalizeProductImages({ imageUrls: options.overrideImages })
        : normalizeProductImages(p);
    if (options?.overrideProductId && p.id === options.overrideProductId) {
      foundOverride = true;
    }
    totalCount += imgs.length;
    for (const img of imgs) {
      totalBytes += estimateImagePayloadBytes(img);
    }
  }

  // Handle brand-new unsaved product in modal whose images aren't in products array yet
  if (options?.overrideProductId && !foundOverride && Array.isArray(options.overrideImages)) {
    const extraImgs = normalizeProductImages({ imageUrls: options.overrideImages });
    totalCount += extraImgs.length;
    for (const img of extraImgs) {
      totalBytes += estimateImagePayloadBytes(img);
    }
  }

  const isCountReached = totalCount >= MAX_CATALOG_IMAGE_COUNT;
  const isBytesReached = totalBytes >= MAX_CATALOG_IMAGE_BYTES;
  const isWarning =
    totalCount >= CATALOG_IMAGE_WARNING_COUNT || totalBytes >= CATALOG_IMAGE_WARNING_BYTES;

  return {
    totalCount,
    totalBytes,
    maxCount: MAX_CATALOG_IMAGE_COUNT,
    maxBytes: MAX_CATALOG_IMAGE_BYTES,
    warningCount: CATALOG_IMAGE_WARNING_COUNT,
    warningBytes: CATALOG_IMAGE_WARNING_BYTES,
    countPercent: Math.min(100, Math.round((totalCount / MAX_CATALOG_IMAGE_COUNT) * 100)),
    bytesPercent: Math.min(100, Math.round((totalBytes / MAX_CATALOG_IMAGE_BYTES) * 100)),
    isWarning,
    isLimitReached: isCountReached || isBytesReached,
    limitReason: isBytesReached ? 'bytes' : isCountReached ? 'count' : null,
  };
}

export function formatCatalogImageMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function estimateDataUrlBinaryBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة من الجهاز.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('ملف الصورة غير مدعوم أو تالف.'));
    img.onload = () => resolve(img);
    img.src = src;
  });
}

function renderScaledJpeg(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDim: number,
  quality: number
): { dataUrl: string; byteSize: number; dataUrlBytes: number; width: number; height: number } {
  const scale = Math.min(1, maxDim / Math.max(1, srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تجهيز مساحة ضغط الصورة في المتصفح.');
  }

  // Fill white canvas before drawing so transparent PNGs convert cleanly to JPEG
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return {
    dataUrl,
    byteSize: estimateDataUrlBinaryBytes(dataUrl),
    dataUrlBytes: dataUrl.length,
    width,
    height,
  };
}

export function resolveCompressionProfile(options?: {
  existingImageCount?: number;
  existingTotalBytes?: number;
}): ImageCompressionProfile {
  const count = options?.existingImageCount ?? 0;
  const bytes = options?.existingTotalBytes ?? 0;
  if (bytes >= CATALOG_IMAGE_WARNING_BYTES) {
    return 'emergency';
  }
  if (count >= SAVER_MODE_IMAGE_THRESHOLD) {
    return 'saver';
  }
  return 'standard';
}

/**
 * Validates, EXIF-normalizes (where supported), adaptively resizes & JPEG-compresses
 * a product image client-side so it fits comfortably inside Dexie and tenant-state sync:
 * - Standard (<=25 images & <6MB): 800px / q=0.75
 * - Saver (>25 images): 600px / q=0.62
 * - Emergency (approaching 7.5MB): 512px / q=0.45 with progressive reduction
 */
export async function compressProductImageFile(
  file: File,
  options?: {
    existingImageCount?: number;
    existingTotalBytes?: number;
  }
): Promise<CompressedProductImageResult> {
  const lowerName = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const looksLikeHeic =
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    lowerName.endsWith('.heic') ||
    lowerName.endsWith('.heif');

  if (!mime.startsWith('image/') && !looksLikeHeic) {
    throw new Error('يرجى اختيار ملف صورة صالح (JPG أو PNG أو WebP).');
  }

  if (file.size > MAX_INPUT_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`حجم الصورة (${sizeMb} ميجابايت) يتجاوز الحد الأقصى المسموح به (5 ميجابايت).`);
  }

  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let srcWidth = 0;
  let srcHeight = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        srcWidth = bitmap.width;
        srcHeight = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!bitmap) {
      const rawUrl = await readFileAsDataUrl(file);
      imgEl = await loadHtmlImage(rawUrl);
      srcWidth = imgEl.naturalWidth || imgEl.width;
      srcHeight = imgEl.naturalHeight || imgEl.height;
    }

    if (!srcWidth || !srcHeight) {
      throw new Error('أبعاد الصورة غير صالحة.');
    }

    const source: CanvasImageSource = (bitmap || imgEl)!;
    const profile = resolveCompressionProfile(options);

    const attempts: Array<{ maxDim: number; quality: number }> =
      profile === 'emergency'
        ? [
            { maxDim: 512, quality: 0.45 },
            { maxDim: 448, quality: 0.4 },
            { maxDim: 384, quality: 0.35 },
          ]
        : profile === 'saver'
        ? [
            { maxDim: 600, quality: 0.62 },
            { maxDim: 560, quality: 0.52 },
            { maxDim: 512, quality: 0.45 },
          ]
        : [
            { maxDim: 800, quality: 0.75 },
            { maxDim: 800, quality: 0.68 },
            { maxDim: 640, quality: 0.58 },
            { maxDim: 512, quality: 0.48 },
          ];

    const maxBinaryCap =
      profile === 'emergency'
        ? EMERGENCY_MAX_OUTPUT_BYTES
        : profile === 'saver'
        ? SAVER_MAX_OUTPUT_BYTES
        : STANDARD_MAX_OUTPUT_BYTES;

    let result = renderScaledJpeg(source, srcWidth, srcHeight, attempts[0].maxDim, attempts[0].quality);
    for (let i = 1; i < attempts.length && result.byteSize > maxBinaryCap; i++) {
      result = renderScaledJpeg(source, srcWidth, srcHeight, attempts[i].maxDim, attempts[i].quality);
    }

    const notice = profile !== 'standard' ? ADAPTIVE_COMPRESSION_NOTICE : undefined;

    console.info(
      `[ProductImage:${profile}] Compressed ${file.name || 'image'}: ${(file.size / 1024).toFixed(1)} KB -> ${(
        result.byteSize / 1024
      ).toFixed(1)} KB (${result.width}x${result.height})`
    );

    return {
      ...result,
      originalBytes: file.size,
      profile,
      notice,
    };
  } catch (err) {
    if (looksLikeHeic) {
      throw new Error('صيغة HEIC غير مدعومة في هذا المتصفح — يرجى استخدام JPG أو PNG.');
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('غير مدعوم') || msg.includes('تالف') || msg.includes('decode')) {
      throw new Error('تعذر معالجة الصورة — يرجى استخدام JPG أو PNG.');
    }
    throw err instanceof Error ? err : new Error('تعذر معالجة الصورة — يرجى استخدام JPG أو PNG.');
  } finally {
    bitmap?.close();
  }
}
