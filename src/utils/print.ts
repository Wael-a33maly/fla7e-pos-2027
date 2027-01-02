/**
 * Unified native HTML/CSS print helper.
 *
 * When `target` is provided, it clones ONLY the printable DOM node into a
 * dedicated `#a33maly-print-root` container directly under `document.body`,
 * hides the live app shell via `@media print`, and injects an exact `@page`
 * rule matching the selected format (80mm / 58mm thermal, A4 / Letter sheet,
 * or exact label roll dimensions in mm).
 *
 * This guarantees:
 *  - Zero background capture from the POS / app shell during printing
 *  - Zero shrink-to-fit distortion caused by nested `h-dvh`/`overflow-hidden`
 *  - Identical 80mm/58mm native sizing for first print AND reprints
 *  - Full-width A4/Letter sheets with zero scrollbars or trailing blank gaps
 */
import type { LabelElement } from '../types/pos';

export const CSS_PX_PER_MM = 96 / 25.4;
export const PT_TO_MM = 25.4 / 72;

export interface ComputedLabelElementMetrics {
  xPx: number;
  yPx: number;
  boxWidthPx: number;
  boxHeightPx: number;
  fontSizePx: number;
  captionReserveMm: number;
  barcodeHeightPx: number;
  barcodeModuleWidthPx: number;
  barcodeCaptionFontPx: number;
}

/**
 * Computes scale-invariant pixel dimensions from mm & pt properties so the
 * Label Designer canvas, template preview cards, purchase label modal, and
 * physical CSS print output render with exact WYSIWYG proportions.
 */
export function computeLabelElementMetrics(
  el: Pick<LabelElement, 'xMm' | 'yMm' | 'wMm' | 'hMm' | 'fontSizePt' | 'type'>,
  pxPerMm: number
): ComputedLabelElementMetrics {
  const safeScale = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : CSS_PX_PER_MM;
  const xPx = el.xMm * safeScale;
  const yPx = el.yMm * safeScale;
  const boxWidthPx = el.wMm * safeScale;
  const boxHeightPx = el.hMm * safeScale;
  const fontSizePx = el.fontSizePt * PT_TO_MM * safeScale;
  const captionReserveMm =
    el.type === 'barcode'
      ? Math.min(el.hMm * 0.42, Math.max(2.2, el.fontSizePt * PT_TO_MM * 1.15))
      : 0;
  const barcodeHeightPx = Math.max(8, (el.hMm - captionReserveMm) * safeScale);
  const barcodeModuleWidthPx = Math.max(0.65, (1.2 / 7) * safeScale);
  const barcodeCaptionFontPx = Math.max(4, Math.round(fontSizePx));

  return {
    xPx,
    yPx,
    boxWidthPx,
    boxHeightPx,
    fontSizePx,
    captionReserveMm,
    barcodeHeightPx,
    barcodeModuleWidthPx,
    barcodeCaptionFontPx,
  };
}

export interface PrintDocumentOptions {
  /** Optional specific printable DOM element to isolate cleanly on print. */
  target?: HTMLElement | null;
  /** CSS @page size value, e.g. "80mm 200mm", "A4 portrait", "letter portrait", "50mm 30mm" (for thermal targets, omit to compute exact height automatically). */
  pageSize?: string;
  /** CSS @page margin value, e.g. "0mm" or "10mm 10mm 10mm 10mm". */
  pageMargin?: string;
  /** Optional horizontal gap between grid/multi-column labels in mm. */
  gapXMm?: number;
  /** Optional vertical gap between grid/roll labels in mm. */
  gapYMm?: number;
  /** Optional label columns count. */
  columns?: number;
  /** Optional number of copies to print cleanly separated by page breaks. */
  copies?: number;
  /** Optional callback fired once printing finishes (or fallback elapses). */
  onAfterPrint?: () => void;
}

const PRINT_ROOT_ID = 'a33maly-print-root';
const ISOLATED_PAGE_STYLE_ID = 'a33maly-isolated-page-style';
const ISOLATED_BODY_CLASS = 'a33maly-print-isolated';

let activeCleanup: (() => void) | null = null;

export const computePrintCleanupFallbackMs = (itemCount = 0): number =>
  Math.max(5000, Math.min(30000, 5000 + Math.max(0, itemCount) * 40));

function prepareClonedPrintNode(
  source: HTMLElement,
  options?: PrintDocumentOptions
): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('style').forEach((s) => s.remove());
  clone.style.setProperty('page', 'auto', 'important');
  clone.querySelectorAll<HTMLElement>('[style*="page:"]').forEach((el) => {
    el.style.setProperty('page', 'auto', 'important');
  });
  if (clone.classList.contains('invoice-print-thermal')) {
    clone.classList.add('a33maly-isolated-thermal');
  }
  if (
    clone.classList.contains('invoice-print-a4') ||
    clone.classList.contains('invoice-print-letter') ||
    clone.classList.contains('invoice-print-letter-dotmatrix')
  ) {
    clone.classList.add('a33maly-isolated-sheet');
  }
  clone.querySelectorAll('.invoice-print-thermal').forEach((el) => {
    el.classList.add('a33maly-isolated-thermal');
  });
  clone
    .querySelectorAll('.invoice-print-a4, .invoice-print-letter, .invoice-print-letter-dotmatrix')
    .forEach((el) => {
      el.classList.add('a33maly-isolated-sheet');
    });

  if (typeof options?.gapXMm === 'number' && Number.isFinite(options.gapXMm)) {
    const gx = `${Math.max(0, options.gapXMm)}mm`;
    clone.style.setProperty('--label-gap-x', gx);
    clone.querySelectorAll<HTMLElement>('.label-grid-print-container, .label-roll-multi-row').forEach((el) => {
      el.style.setProperty('--label-gap-x', gx);
    });
  }
  if (typeof options?.gapYMm === 'number' && Number.isFinite(options.gapYMm)) {
    const gy = `${Math.max(0, options.gapYMm)}mm`;
    clone.style.setProperty('--label-gap-y', gy);
    clone.querySelectorAll<HTMLElement>('.label-grid-print-container, .label-roll-multi-row').forEach((el) => {
      el.style.setProperty('--label-gap-y', gy);
    });
  }
  return clone;
}

export function printDocument(title?: string, options?: PrintDocumentOptions): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // Cancel any stale print session before starting a new one
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }

  const originalTitle = document.title;
  if (title && title.trim()) {
    document.title = title.trim();
  }

  let printRoot: HTMLDivElement | null = null;
  let pageStyleEl: HTMLStyleElement | null = null;
  let cleaned = false;
  let estimatedItemCount = 0;

  if (options?.target) {
    printRoot = document.createElement('div');
    printRoot.id = PRINT_ROOT_ID;
    printRoot.setAttribute('aria-hidden', 'true');

    const copyCount = Math.max(1, Math.min(10, Math.round(options.copies ?? 1)));
    for (let copyIdx = 0; copyIdx < copyCount; copyIdx += 1) {
      const clone = prepareClonedPrintNode(options.target, options);
      estimatedItemCount += clone.querySelectorAll(
        '.label-roll-print-item, .label-grid-print-item, .installment-receipt-card'
      ).length;
      printRoot.appendChild(clone);
      if (copyIdx < copyCount - 1) {
        const br = document.createElement('div');
        br.className = 'a33maly-print-copy-break';
        printRoot.appendChild(br);
      }
    }

    document.body.appendChild(printRoot);
    document.body.classList.add(ISOLATED_BODY_CLASS);

    let resolvedPageSize = options.pageSize;
    let resolvedPageMargin = options.pageMargin;

    const paperEl = options.target.matches('[data-invoice-paper]')
      ? options.target
      : options.target.querySelector<HTMLElement>('[data-invoice-paper]');
    const paperAttr = paperEl?.getAttribute('data-invoice-paper') || '';
    const paperLower = paperAttr.toLowerCase();

    const thermalWidthMatch = resolvedPageSize?.trim().match(/^(58mm|80mm)\s+auto$/i);
    const isThermalTarget =
      Boolean(thermalWidthMatch) ||
      (!resolvedPageSize && paperLower.startsWith('thermal-'));

    if (isThermalTarget) {
      const w = thermalWidthMatch?.[1]?.toLowerCase() || paperLower.replace('thermal-', '') || '80mm';
      const thermalNode =
        (options.target.matches('.invoice-print-thermal')
          ? options.target
          : options.target.querySelector<HTMLElement>('.invoice-print-thermal')) ||
        paperEl ||
        options.target;
      const measuredPx = Math.max(
        thermalNode?.scrollHeight || 0,
        thermalNode?.getBoundingClientRect().height || 0,
        420
      );
      const heightMm = Math.max(120, Math.min(2400, Math.ceil(measuredPx / CSS_PX_PER_MM) + 16));
      resolvedPageSize = `${w} ${heightMm}mm`;
      resolvedPageMargin = '0mm';
    } else if (!resolvedPageSize) {
      if (paperLower === 'letter') {
        resolvedPageSize = 'letter portrait';
      } else if (paperLower === 'a4') {
        resolvedPageSize = 'A4 portrait';
      }
    }

    if (resolvedPageMargin === undefined && paperEl && !isThermalTarget) {
      const mRaw = paperEl.getAttribute('data-eff-margins');
      if (mRaw) {
        try {
          const m = JSON.parse(mRaw) as { top?: number; right?: number; bottom?: number; left?: number };
          resolvedPageMargin = `${m.top ?? 10}mm ${m.right ?? 10}mm ${m.bottom ?? 10}mm ${m.left ?? 10}mm`;
        } catch {
          // ignore malformed margins attribute
        }
      }
    }

    if (resolvedPageSize || resolvedPageMargin !== undefined) {
      pageStyleEl = document.createElement('style');
      pageStyleEl.id = ISOLATED_PAGE_STYLE_ID;
      const sizeDecl = resolvedPageSize ? `size: ${resolvedPageSize};` : '';
      const marginDecl =
        resolvedPageMargin !== undefined ? `margin: ${resolvedPageMargin};` : '';
      pageStyleEl.textContent = `@media print { @page { ${sizeDecl} ${marginDecl} } }`;
      document.head.appendChild(pageStyleEl);
    }
  }

  let fallbackTimer: number | null = null;
  const restore = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    document.title = originalTitle;
    document.body.classList.remove(ISOLATED_BODY_CLASS);
    if (printRoot && printRoot.parentNode) {
      printRoot.parentNode.removeChild(printRoot);
    }
    if (pageStyleEl && pageStyleEl.parentNode) {
      pageStyleEl.parentNode.removeChild(pageStyleEl);
    }
    window.removeEventListener('afterprint', restore);
    activeCleanup = null;
    options?.onAfterPrint?.();
  };

  activeCleanup = restore;
  window.addEventListener('afterprint', restore);
  window.print();
  // Fallback restore in browsers that do not reliably fire afterprint (scales with batch size)
  fallbackTimer = window.setTimeout(restore, computePrintCleanupFallbackMs(estimatedItemCount));
}
