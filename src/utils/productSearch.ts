export const DEFAULT_PRODUCT_SEARCH_LIMIT = 12;

export const DEFAULT_SCALE_BARCODE_PREFIXES = ['20', '21', '22', '27', '28', '29'];

export function normalizeSearchToken(value?: string): string {
  return (value || '').trim().toLowerCase();
}

export interface ScanMatchTarget {
  barcode?: string;
  sku?: string;
  pluCode?: string;
  productName?: string;
  variantName?: string;
  disabled?: boolean;
}

export interface ParsedScaleBarcode {
  pluRaw: string;
  pluTrim: string;
  weightKg: number;
}

/**
 * Parses an EAN-13 variable-weight scale barcode (PP IIIII WWWWW C).
 * Returns null if the code does not match a configured scale prefix or weight is <= 0.
 */
export function parseEan13ScaleBarcode(
  rawCode: string,
  prefixes: string[] = DEFAULT_SCALE_BARCODE_PREFIXES
): ParsedScaleBarcode | null {
  const code = (rawCode || '').trim();
  if (!/^\d{13}$/.test(code)) return null;
  const activePrefixes = prefixes.length > 0 ? prefixes : DEFAULT_SCALE_BARCODE_PREFIXES;
  const prefix = code.slice(0, 2);
  if (!activePrefixes.includes(prefix)) return null;

  const pluRaw = code.slice(2, 7);
  const pluTrim = String(parseInt(pluRaw, 10));
  const weightGrams = parseInt(code.slice(7, 12), 10);
  const weightKg = Number((weightGrams / 1000).toFixed(3));
  if (!Number.isFinite(weightKg) || weightKg <= 0) return null;

  return { pluRaw, pluTrim, weightKg };
}

/**
 * Exact code matcher following POS priority:
 * variant.barcode -> variant.sku -> variant.pluCode (exact or numeric-trimmed).
 */
export function matchesVariantCode(
  target: Pick<ScanMatchTarget, 'barcode' | 'sku' | 'pluCode'>,
  rawCode: string
): boolean {
  const code = (rawCode || '').trim();
  if (!code) return false;
  const q = code.toLowerCase();
  const numericPlu = /^\d+$/.test(code) ? String(parseInt(code, 10)) : '';

  const barcode = normalizeSearchToken(target.barcode);
  if (barcode && barcode === q) return true;

  const sku = normalizeSearchToken(target.sku);
  if (sku && sku === q) return true;

  const plu = normalizeSearchToken(target.pluCode);
  if (plu && (plu === q || (numericPlu && String(parseInt(plu, 10)) === numericPlu && /^\d+$/.test(plu)))) {
    return true;
  }

  return false;
}

/**
 * Resolves an exact hardware-scanner match using the same priority as POS:
 * 1) EAN-13 scale barcode (PP IIIII WWWWW C)
 * 2) Exact variant.barcode
 * 3) Exact variant.sku
 * 4) Exact variant.pluCode (including numeric-trimmed form)
 */
export function resolveExactScanOption<T extends ScanMatchTarget>(
  options: T[],
  rawQuery: string,
  scalePrefixes: string[] = DEFAULT_SCALE_BARCODE_PREFIXES
): { option: T; weightKg?: number } | null {
  const code = (rawQuery || '').trim();
  if (!code) return null;
  const q = code.toLowerCase();
  const numericPlu = /^\d+$/.test(code) ? String(parseInt(code, 10)) : '';

  // 1) EAN-13 scale barcode
  const scale = parseEan13ScaleBarcode(code, scalePrefixes);
  if (scale) {
    const pluLower = scale.pluRaw.toLowerCase();
    const byPlu = options.find((opt) => {
      if (opt.disabled) return false;
      const plu = normalizeSearchToken(opt.pluCode);
      if (!plu) return false;
      return plu === pluLower || (/^\d+$/.test(plu) && String(parseInt(plu, 10)) === scale.pluTrim);
    });
    if (byPlu) return { option: byPlu, weightKg: scale.weightKg };

    const byBarcodeSlice = options.find((opt) => {
      if (opt.disabled) return false;
      const bc = normalizeSearchToken(opt.barcode);
      return bc.length >= 7 && bc.slice(2, 7) === pluLower;
    });
    if (byBarcodeSlice) return { option: byBarcodeSlice, weightKg: scale.weightKg };

    const bySkuSub = options.find(
      (opt) => !opt.disabled && normalizeSearchToken(opt.sku).includes(pluLower)
    );
    if (bySkuSub) return { option: bySkuSub, weightKg: scale.weightKg };
  }

  // 2) Exact variant.barcode
  const byBarcode = options.find(
    (opt) => !opt.disabled && normalizeSearchToken(opt.barcode) === q
  );
  if (byBarcode) return { option: byBarcode };

  // 3) Exact variant.sku
  const bySku = options.find(
    (opt) => !opt.disabled && normalizeSearchToken(opt.sku) === q
  );
  if (bySku) return { option: bySku };

  // 4) Exact variant.pluCode (exact or numeric-trimmed)
  const byPlu = options.find((opt) => {
    if (opt.disabled) return false;
    const plu = normalizeSearchToken(opt.pluCode);
    if (!plu) return false;
    return (
      plu === q ||
      (Boolean(numericPlu) && /^\d+$/.test(plu) && String(parseInt(plu, 10)) === numericPlu)
    );
  });
  if (byPlu) return { option: byPlu };

  return null;
}

export interface RankedSearchResult<T> {
  items: T[];
  totalMatches: number;
  hasMore: boolean;
}

/**
 * Relevance-ranked text/code search with a strict result cap so invoice screens never render huge lists.
 * Returns empty results when query is blank.
 */
export function searchRankedOptions<T extends ScanMatchTarget>(
  options: T[],
  rawQuery: string,
  limit = DEFAULT_PRODUCT_SEARCH_LIMIT
): RankedSearchResult<T> {
  const q = normalizeSearchToken(rawQuery);
  if (!q) {
    return { items: [], totalMatches: 0, hasMore: false };
  }

  const numericPlu = /^\d+$/.test(q) ? String(parseInt(q, 10)) : '';
  const scored: Array<{ opt: T; score: number; name: string }> = [];

  for (const opt of options) {
    const barcode = normalizeSearchToken(opt.barcode);
    const sku = normalizeSearchToken(opt.sku);
    const plu = normalizeSearchToken(opt.pluCode);
    const pName = normalizeSearchToken(opt.productName);
    const vName = normalizeSearchToken(opt.variantName);

    let score = 0;
    if (
      (barcode && barcode === q) ||
      (sku && sku === q) ||
      (plu && (plu === q || (Boolean(numericPlu) && /^\d+$/.test(plu) && String(parseInt(plu, 10)) === numericPlu)))
    ) {
      score = 100;
    } else if (
      (barcode && barcode.startsWith(q)) ||
      (sku && sku.startsWith(q)) ||
      (plu && plu.startsWith(q))
    ) {
      score = 90;
    } else if (pName && pName.startsWith(q)) {
      score = 80;
    } else if (
      (pName && pName.split(/\s+/).some((word) => word.startsWith(q))) ||
      (vName && vName.split(/\s+/).some((word) => word.startsWith(q)))
    ) {
      score = 70;
    } else if (pName && pName.includes(q)) {
      score = 60;
    } else if (
      (vName && vName.includes(q)) ||
      (barcode && barcode.includes(q)) ||
      (sku && sku.includes(q)) ||
      (plu && plu.includes(q))
    ) {
      score = 50;
    }

    if (score > 0) {
      scored.push({ opt, score, name: opt.productName || '' });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name, 'ar');
  });

  const cap = Math.max(1, limit);
  const items = scored.slice(0, cap).map((s) => s.opt);
  return {
    items,
    totalMatches: scored.length,
    hasMore: scored.length > cap,
  };
}
