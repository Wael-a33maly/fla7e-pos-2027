import { buildWhatsAppShareUrl, copyTextToClipboard } from './shareDocument';

export const ELECTRONIC_REVIEW_NOTICE_AR = 'نسخة إلكترونية للمراجعة فقط — لا تُعد مستنداً مالياً معتمداً بدون توقيع أو ختم';
export const ELECTRONIC_REVIEW_NOTICE_EN = 'Electronic Copy for Review Only';

export type PdfShareOptions = {
  /** Base filename without .pdf extension */
  filename: string;
  /** Document title shown in native share sheet & email subject */
  title: string;
  /** Layout preset */
  format?: 'a4' | 'a4-landscape' | 'thermal';
  /** Optional physical paper size override ('a4' | 'letter') */
  paperSize?: 'a4' | 'letter';
  /** Optional 4-side page margins in mm */
  margins?: { top: number; right: number; bottom: number; left: number };
  /** Optional thermal roll width in mm (58 or 80) */
  receiptWidthMm?: number;
  /** Include the electronic review banner at top & footer watermark on PDF pages */
  includeReviewNotice?: boolean;
  /** Optional custom notice text */
  reviewNotice?: string;
};

export type GeneratedPdfResult = {
  blob: Blob;
  file: File;
  filename: string;
  pageCount: number;
};

/**
 * Sanitizes a filename for cross-platform PDF downloads while preserving Arabic letters.
 */
export function sanitizePdfFilename(raw: string): string {
  const cleaned = (raw || 'document')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 90);
  return `${cleaned || 'document'}.pdf`;
}

/**
 * Prepends the mandatory electronic review notice to a share text summary.
 */
export function withElectronicReviewNotice(text: string): string {
  const notice = `⚠️ ${ELECTRONIC_REVIEW_NOTICE_AR} (${ELECTRONIC_REVIEW_NOTICE_EN})`;
  if (text.includes('نسخة إلكترونية للمراجعة فقط')) return text;
  return `${text}\n\n${notice}`;
}

/**
 * Clones a printable DOM element off-screen, enforces light crisp paper styling,
 * injects the electronic review notice header/footer banner, captures it via
 * html-to-image (native browser SVG foreignObject — safe for Tailwind v4 oklch()
 * and perfect Arabic RTL ligatures/fonts), then slices it cleanly into a PDF.
 */
export async function generateElementPdf(
  sourceEl: HTMLElement,
  options: PdfShareOptions
): Promise<GeneratedPdfResult> {
  const [{ toCanvas }, { jsPDF }] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
  ]);
  const format = options.format || 'a4';
  const includeNotice = options.includeReviewNotice !== false;

  const ds = typeof document !== 'undefined' ? document.documentElement.dataset : undefined;
  const resolvedPaperSize: 'a4' | 'letter' =
    options.paperSize || (ds?.paperSize === 'letter' ? 'letter' : 'a4');
  const resolvedReceiptMm =
    options.receiptWidthMm || (ds?.receiptWidth === '58' ? 58 : 80);

  const parseDsMargin = (val: string | undefined, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(45, Math.max(0, n)) : fallback;
  };
  const resolvedMargins = options.margins || {
    top: parseDsMargin(ds?.marginTop, 10),
    right: parseDsMargin(ds?.marginRight, 10),
    bottom: parseDsMargin(ds?.marginBottom, 10),
    left: parseDsMargin(ds?.marginLeft, 10),
  };

  // Deep clone the printable element
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  // Remove elements marked no-print / print:hidden inside the clone
  clone.querySelectorAll('.no-print, .print\\:hidden').forEach((el) => el.remove());

  const invoiceA4Sheet = clone.classList.contains('invoice-print-a4')
    ? clone
    : (clone.querySelector('.invoice-print-a4') as HTMLElement | null);
  const invoiceThermalSheet = clone.classList.contains('invoice-print-thermal')
    ? clone
    : (clone.querySelector('.invoice-print-thermal') as HTMLElement | null);

  const effectivePaperSize: 'a4' | 'letter' =
    invoiceA4Sheet?.dataset.invoicePaper === 'letter'
      ? 'letter'
      : invoiceA4Sheet?.dataset.invoicePaper === 'A4'
      ? 'a4'
      : resolvedPaperSize;
  const effectiveReceiptMm =
    invoiceThermalSheet?.dataset.invoicePaper === 'thermal-58mm'
      ? 58
      : invoiceThermalSheet?.dataset.invoicePaper === 'thermal-80mm'
      ? 80
      : resolvedReceiptMm;

  const effectiveTargetWidthPx =
    format === 'thermal'
      ? Math.round((effectiveReceiptMm / 80) * 320)
      : format === 'a4-landscape'
      ? 1122
      : effectivePaperSize === 'letter'
      ? 816
      : 794;

  // Build off-screen wrapper with crisp white paper background
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.width = `${effectiveTargetWidthPx}px`;
  host.style.backgroundColor = '#ffffff';
  host.style.color = '#0f172a';
  host.style.zIndex = '-1';
  host.style.pointerEvents = 'none';
  host.style.direction = 'rtl';
  host.style.fontFamily =
    getComputedStyle(document.body).fontFamily || 'Cairo, Tajawal, sans-serif';

  const paper = document.createElement('div');
  paper.style.width = '100%';
  paper.style.backgroundColor = '#ffffff';
  paper.style.color = '#0f172a';
  paper.style.boxSizing = 'border-box';
  paper.style.padding =
    invoiceA4Sheet || invoiceThermalSheet
      ? '0px'
      : format === 'thermal'
      ? '12px'
      : '24px';
  paper.style.position = 'relative';

  // Normalize clone container so overflow/scroll/dark borders never clip in PDF
  clone.style.maxHeight = 'none';
  clone.style.height = 'auto';
  clone.style.overflow = 'visible';
  clone.style.width = '100%';
  clone.style.maxWidth = '100%';
  clone.style.margin = '0 auto';
  clone.style.boxShadow = 'none';
  clone.style.backgroundColor = '#ffffff';
  clone.style.color = '#0f172a';

  if (invoiceA4Sheet) {
    // Let jsPDF apply exact configured mm margins cleanly without forcing blank trailing pages
    invoiceA4Sheet.style.padding = '0px';
    invoiceA4Sheet.style.border = 'none';
    invoiceA4Sheet.style.borderRadius = '0px';
    invoiceA4Sheet.style.boxShadow = 'none';
    invoiceA4Sheet.style.maxWidth = 'none';
    invoiceA4Sheet.style.minWidth = '0px';
    invoiceA4Sheet.style.minHeight = 'auto';
    invoiceA4Sheet.style.width = '100%';
  }
  if (invoiceThermalSheet) {
    invoiceThermalSheet.style.border = 'none';
    invoiceThermalSheet.style.borderRadius = '0px';
    invoiceThermalSheet.style.boxShadow = 'none';
    invoiceThermalSheet.style.maxWidth = 'none';
    invoiceThermalSheet.style.width = '100%';
  }

  // Force scrollable tables inside clone to expand fully so columns aren't cut off
  clone.querySelectorAll('.overflow-x-auto, .overflow-y-auto, .print-scroll-area').forEach((node) => {
    const el = node as HTMLElement;
    el.style.overflow = 'visible';
    el.style.maxHeight = 'none';
    el.style.height = 'auto';
  });
  // Neutralize dark mode classes inside the clone so PDF always prints on white paper
  clone.classList.remove('dark');
  clone.querySelectorAll('.dark').forEach((el) => el.classList.remove('dark'));
  // Ensure text colors intended for light surfaces stay legible even if modal was in dark mode
  clone.querySelectorAll('[class*="dark:text-"]').forEach((node) => {
    const el = node as HTMLElement;
    if (getComputedStyle(node).backgroundColor === 'rgb(15, 23, 42)') {
      el.style.backgroundColor = '#ffffff';
    }
  });

  paper.appendChild(clone);

  // Add subtle electronic watermark footer
  if (includeNotice) {
    const footer = document.createElement('div');
    footer.style.cssText =
      'margin-top:16px;padding-top:8px;border-top:1px dashed #cbd5e1;' +
      'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;' +
      `font-size:${format === 'thermal' ? '9px' : '10px'};color:#64748b;font-weight:600;`;
    const left = document.createElement('span');
    left.textContent = `⚠️ ${ELECTRONIC_REVIEW_NOTICE_AR}`;
    const right = document.createElement('span');
    right.dir = 'ltr';
    right.textContent = `${ELECTRONIC_REVIEW_NOTICE_EN} · ${new Date().toLocaleDateString('en-GB')}`;
    footer.appendChild(left);
    footer.appendChild(right);
    paper.appendChild(footer);
  }

  host.appendChild(paper);
  document.body.appendChild(host);

  try {
    // Allow fonts & layout inside off-screen clone to settle briefly
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    const captureScale = format === 'thermal' ? 2.5 : 2;
    const canvas = await toCanvas(paper, {
      backgroundColor: '#ffffff',
      pixelRatio: captureScale,
      cacheBust: true,
      skipAutoScale: false,
      filter: (node) => {
        if (node instanceof HTMLElement) {
          if (node.classList.contains('no-print') || node.classList.contains('print:hidden')) {
            return false;
          }
        }
        return true;
      },
    });

    const filename = sanitizePdfFilename(options.filename);

    if (format === 'thermal') {
      // Single continuous receipt page sized to exact thermal width (58mm or 80mm)
      const mmWidth = effectiveReceiptMm;
      const mmHeight = Math.max(60, (canvas.height * mmWidth) / canvas.width);
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [mmWidth, mmHeight],
        compress: true,
      });
      const imgData = canvas.toDataURL('image/jpeg', 0.94);
      pdf.addImage(imgData, 'JPEG', 0, 0, mmWidth, mmHeight, undefined, 'FAST');
      const blob = pdf.output('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });
      return { blob, file, filename, pageCount: 1 };
    }

    // Standard A4 / Letter (portrait or landscape) multi-page clean slicing with user margins
    const orientation = format === 'a4-landscape' ? 'landscape' : 'portrait';
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: effectivePaperSize === 'letter' ? 'letter' : 'a4',
      compress: true,
    });

    let effPdfMargins = resolvedMargins;
    if (invoiceA4Sheet?.dataset.effMargins) {
      try {
        const parsed = JSON.parse(invoiceA4Sheet.dataset.effMargins) as Partial<typeof resolvedMargins>;
        effPdfMargins = {
          top: Number.isFinite(Number(parsed.top)) ? Math.min(45, Math.max(0, Number(parsed.top))) : resolvedMargins.top,
          right: Number.isFinite(Number(parsed.right)) ? Math.min(45, Math.max(0, Number(parsed.right))) : resolvedMargins.right,
          bottom: Number.isFinite(Number(parsed.bottom)) ? Math.min(45, Math.max(0, Number(parsed.bottom))) : resolvedMargins.bottom,
          left: Number.isFinite(Number(parsed.left)) ? Math.min(45, Math.max(0, Number(parsed.left))) : resolvedMargins.left,
        };
      } catch {
        // Keep resolvedMargins fallback
      }
    }

    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginLeft = invoiceA4Sheet ? effPdfMargins.left : 6;
    const marginRight = invoiceA4Sheet ? effPdfMargins.right : 6;
    const marginTop = invoiceA4Sheet ? effPdfMargins.top : 6;
    const baseBottom = invoiceA4Sheet ? effPdfMargins.bottom : 6;
    const marginBottom = includeNotice ? Math.max(baseBottom, 11) : baseBottom;
    const usableW = Math.max(40, pageW - marginLeft - marginRight);
    const usableH = Math.max(40, pageH - marginTop - marginBottom);

    // Height of one PDF page in canvas pixels
    const pxPerMm = canvas.width / usableW;
    const sliceHeightPx = Math.floor(usableH * pxPerMm);
    const totalPages = Math.max(1, Math.ceil(canvas.height / sliceHeightPx));

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      if (pageIdx > 0) pdf.addPage();
      const srcY = pageIdx * sliceHeightPx;
      const srcH = Math.min(sliceHeightPx, canvas.height - srcY);
      if (srcH <= 0) break;

      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = canvas.width;
      pageCanvas.height = srcH;
      const ctx = pageCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(canvas, 0, srcY, canvas.width, srcH, 0, 0, canvas.width, srcH);
      }

      const sliceMmH = srcH / pxPerMm;
      const imgData = pageCanvas.toDataURL('image/jpeg', 0.92);
      pdf.addImage(imgData, 'JPEG', marginLeft, marginTop, usableW, sliceMmH, undefined, 'FAST');

      if (includeNotice) {
        pdf.setFontSize(7.5);
        pdf.setTextColor(120, 113, 108);
        pdf.text(
          `${ELECTRONIC_REVIEW_NOTICE_EN}  |  Page ${pageIdx + 1} / ${totalPages}`,
          pageW / 2,
          pageH - 4,
          { align: 'center' }
        );
      }
    }

    const blob = pdf.output('blob');
    const file = new File([blob], filename, { type: 'application/pdf' });
    return { blob, file, filename, pageCount: totalPages };
  } finally {
    host.remove();
  }
}

/**
 * Triggers a browser download of a generated PDF Blob.
 */
export function downloadPdfBlob(blob: Blob, filename: string): void {
  const safeName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * Shares the generated PDF via native Web Share API (with actual PDF File attachment)
 * when supported; otherwise downloads the PDF and copies the summary text.
 */
export async function sharePdfDocument(params: {
  sourceEl: HTMLElement;
  options: PdfShareOptions;
  shareText: string;
  notify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const textWithNotice = withElectronicReviewNotice(params.shareText);
  const result = await generateElementPdf(params.sourceEl, params.options);

  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
    share?: (data?: ShareData) => Promise<void>;
  };

  const canShareFile =
    typeof nav.share === 'function' &&
    typeof nav.canShare === 'function' &&
    (() => {
      try {
        return nav.canShare({ files: [result.file] });
      } catch {
        return false;
      }
    })();

  if (canShareFile) {
    try {
      await nav.share({
        title: params.options.title,
        text: textWithNotice,
        files: [result.file],
      });
      params.notify?.('success', 'تمت مشاركة ملف PDF بنجاح (نسخة إلكترونية للمراجعة فقط).');
      return 'shared';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to download fallback
    }
  }

  downloadPdfBlob(result.blob, result.filename);
  const copied = await copyTextToClipboard(textWithNotice);
  params.notify?.(
    'success',
    copied
      ? `تم تنزيل ملف PDF (${result.filename}) ونسخ ملخص المستند لمشاركته فوراً.`
      : `تم تنزيل ملف PDF (${result.filename}) بنجاح (نسخة إلكترونية للمراجعة فقط).`
  );
  return 'downloaded';
}

/**
 * Generates and downloads the PDF, then opens WhatsApp with prefilled summary text
 * so the user can immediately attach the downloaded PDF file.
 */
export async function sharePdfViaWhatsApp(params: {
  sourceEl: HTMLElement;
  options: PdfShareOptions;
  shareText: string;
  phone?: string;
  notify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}): Promise<void> {
  const textWithNotice = withElectronicReviewNotice(params.shareText);
  const result = await generateElementPdf(params.sourceEl, params.options);
  downloadPdfBlob(result.blob, result.filename);

  const waUrl = buildWhatsAppShareUrl(params.phone, textWithNotice);
  // Open via anchor click (safe with iframe/popup guidelines — avoids window.open)
  const a = document.createElement('a');
  a.href = waUrl;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();

  params.notify?.(
    'info',
    `تم تنزيل ${result.filename} — يرجى إرفاقه في رسالة واتساب المفتوحة (نسخة إلكترونية للمراجعة فقط).`
  );
}

/**
 * Generates and downloads the PDF, then opens the user's email client with summary text.
 */
export async function sharePdfViaEmail(params: {
  sourceEl: HTMLElement;
  options: PdfShareOptions;
  shareText: string;
  email?: string;
  notify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}): Promise<void> {
  const textWithNotice = withElectronicReviewNotice(params.shareText);
  const result = await generateElementPdf(params.sourceEl, params.options);
  downloadPdfBlob(result.blob, result.filename);

  const mailto = `mailto:${encodeURIComponent(params.email || '')}?subject=${encodeURIComponent(
    `${params.options.title} — نسخة إلكترونية للمراجعة فقط`
  )}&body=${encodeURIComponent(textWithNotice)}`;
  const a = document.createElement('a');
  a.href = mailto;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();

  params.notify?.(
    'info',
    `تم تنزيل ${result.filename} — يرجى إرفاقه بالبريد الإلكتروني (نسخة إلكترونية للمراجعة فقط).`
  );
}
