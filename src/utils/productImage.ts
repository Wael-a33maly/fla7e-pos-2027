const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_OUTPUT_BYTES = 500 * 1024; // 500 KB
const DEFAULT_MAX_DIMENSION = 800;
const INITIAL_JPEG_QUALITY = 0.75;

export interface CompressedProductImageResult {
  dataUrl: string;
  byteSize: number;
  width: number;
  height: number;
  originalBytes: number;
}

function estimateDataUrlBytes(dataUrl: string): number {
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
): { dataUrl: string; byteSize: number; width: number; height: number } {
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
    byteSize: estimateDataUrlBytes(dataUrl),
    width,
    height,
  };
}

/**
 * Validates, EXIF-normalizes (where supported), resizes (max 800px), and JPEG-compresses
 * a product image client-side so it fits comfortably inside Dexie and tenant-state sync.
 */
export async function compressProductImageFile(file: File): Promise<CompressedProductImageResult> {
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
    const attempts: Array<{ maxDim: number; quality: number }> = [
      { maxDim: DEFAULT_MAX_DIMENSION, quality: INITIAL_JPEG_QUALITY },
      { maxDim: DEFAULT_MAX_DIMENSION, quality: 0.7 },
      { maxDim: DEFAULT_MAX_DIMENSION, quality: 0.6 },
      { maxDim: DEFAULT_MAX_DIMENSION, quality: 0.5 },
      { maxDim: 640, quality: 0.55 },
      { maxDim: 512, quality: 0.48 },
    ];

    let result = renderScaledJpeg(source, srcWidth, srcHeight, attempts[0].maxDim, attempts[0].quality);
    for (let i = 1; i < attempts.length && result.byteSize > MAX_OUTPUT_BYTES; i++) {
      result = renderScaledJpeg(source, srcWidth, srcHeight, attempts[i].maxDim, attempts[i].quality);
    }

    console.info(
      `[ProductImage] Compressed ${file.name || 'image'}: ${(file.size / 1024).toFixed(1)} KB -> ${(
        result.byteSize / 1024
      ).toFixed(1)} KB (${result.width}x${result.height})`
    );

    return {
      ...result,
      originalBytes: file.size,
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
