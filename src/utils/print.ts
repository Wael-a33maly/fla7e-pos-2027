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
export interface PrintDocumentOptions {
  /** Optional specific printable DOM element to isolate cleanly on print. */
  target?: HTMLElement | null;
  /** CSS @page size value, e.g. "80mm auto", "58mm auto", "A4 portrait", "letter portrait", "50mm 30mm". */
  pageSize?: string;
  /** CSS @page margin value, e.g. "0mm" or "10mm 10mm 10mm 10mm". */
  pageMargin?: string;
  /** Optional callback fired once printing finishes (or fallback elapses). */
  onAfterPrint?: () => void;
}

const PRINT_ROOT_ID = 'a33maly-print-root';
const ISOLATED_PAGE_STYLE_ID = 'a33maly-isolated-page-style';
const ISOLATED_BODY_CLASS = 'a33maly-print-isolated';

let activeCleanup: (() => void) | null = null;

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

  if (options?.target) {
    printRoot = document.createElement('div');
    printRoot.id = PRINT_ROOT_ID;
    printRoot.setAttribute('aria-hidden', 'true');

    const clone = options.target.cloneNode(true) as HTMLElement;
    // Remove scoped inline `<style>` tags inside cloned invoice components so they
    // don't fight with the authoritative isolated `@page` rule below.
    clone.querySelectorAll('style').forEach((s) => s.remove());
    // Strip named `page:` declarations so Chromium respects our exact `@page` box
    clone.style.setProperty('page', 'auto', 'important');
    clone.querySelectorAll<HTMLElement>('[style*="page:"]').forEach((el) => {
      el.style.setProperty('page', 'auto', 'important');
    });
    // Ensure thermal/sheet/label classes don't cling to a stale named page
    if (clone.classList.contains('invoice-print-thermal')) {
      clone.classList.add('a33maly-isolated-thermal');
    }
    if (clone.classList.contains('invoice-print-a4')) {
      clone.classList.add('a33maly-isolated-sheet');
    }
    clone.querySelectorAll('.invoice-print-thermal').forEach((el) => {
      el.classList.add('a33maly-isolated-thermal');
    });
    clone.querySelectorAll('.invoice-print-a4').forEach((el) => {
      el.classList.add('a33maly-isolated-sheet');
    });

    printRoot.appendChild(clone);
    document.body.appendChild(printRoot);
    document.body.classList.add(ISOLATED_BODY_CLASS);

    let resolvedPageSize = options.pageSize;
    let resolvedPageMargin = options.pageMargin;

    if (!resolvedPageSize) {
      const paperEl = options.target.matches('[data-invoice-paper]')
        ? options.target
        : options.target.querySelector<HTMLElement>('[data-invoice-paper]');
      const paperAttr = paperEl?.getAttribute('data-invoice-paper') || '';
      const paperLower = paperAttr.toLowerCase();
      if (paperLower.startsWith('thermal-')) {
        const w = paperLower.replace('thermal-', '') || '80mm';
        resolvedPageSize = `${w} auto`;
        resolvedPageMargin = resolvedPageMargin ?? '0mm';
      } else if (paperLower === 'letter') {
        resolvedPageSize = 'letter portrait';
      } else if (paperLower === 'a4') {
        resolvedPageSize = 'A4 portrait';
      }
      if (resolvedPageMargin === undefined && paperEl) {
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
  // Fallback restore in browsers that do not reliably fire afterprint
  fallbackTimer = window.setTimeout(restore, 1500);
}
