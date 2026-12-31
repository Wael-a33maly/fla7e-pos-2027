import type {
  InvoiceNumberingRule,
  InvoiceNumberingType,
  StoreSettings,
  TenantSettings,
} from '../types/pos';

export interface InvoiceNumberingTypeMeta {
  type: InvoiceNumberingType;
  labelAr: string;
  descriptionAr: string;
  defaultRule: InvoiceNumberingRule;
}

export const INVOICE_NUMBERING_TYPES: InvoiceNumberingTypeMeta[] = [
  {
    type: 'cash',
    labelAr: 'مبيعات نقدي',
    descriptionAr: 'فواتير البيع النقدي والبطاقات وكي نت في شاشة الكاشير والمبيعات',
    defaultRule: { start: '1', prefix: '', suffix: '', padding: 0 },
  },
  {
    type: 'credit',
    labelAr: 'مبيعات آجل',
    descriptionAr: 'فواتير البيع الآجل (ذمم العملاء) والأقساط',
    defaultRule: { start: '1', prefix: '', suffix: '', padding: 0 },
  },
  {
    type: 'cash_collection',
    labelAr: 'نقدي تحت التحصيل',
    descriptionAr: 'فواتير نقدي تحت التحصيل المرتبطة بمندوب وموعد تحصيل',
    defaultRule: { start: '1', prefix: '', suffix: '', padding: 0 },
  },
  {
    type: 'return',
    labelAr: 'مرتجع مبيعات',
    descriptionAr: 'إشعارات وفواتير مرتجعات المبيعات',
    defaultRule: { start: '1', prefix: '', suffix: '', padding: 0 },
  },
  {
    type: 'purchase',
    labelAr: 'فواتير المشتريات',
    descriptionAr: 'فواتير الشراء والتوريد من الموردين',
    defaultRule: { start: '1', prefix: '', suffix: '', padding: 0 },
  },
  {
    type: 'purchase_return',
    labelAr: 'مرتجع المشتريات',
    descriptionAr: 'فواتير إرجاع البضاعة للموردين',
    defaultRule: { start: '1', prefix: '', suffix: '', padding: 0 },
  },
];

export const DEFAULT_INVOICE_NUMBERING_RULE: InvoiceNumberingRule = {
  start: '1',
  prefix: '',
  suffix: '',
  padding: 0,
};

/**
 * Normalizes an arbitrary-length unsigned integer string without using JS Number/parseInt
 * so 20+ / 50+ / 100+ digit invoice numbers remain exact.
 */
export function normalizeNumericDigits(raw: unknown, fallback = '1'): string {
  const digitsOnly = String(raw ?? '').replace(/\D+/g, '');
  if (!digitsOnly) return fallback;
  const trimmed = digitsOnly.replace(/^0+/, '');
  return trimmed.length > 0 ? trimmed : '0';
}

/**
 * Strict validation helper for arbitrary-length digit strings used as starting numbers.
 */
export function isValidNumericStartString(raw: unknown): boolean {
  const s = String(raw ?? '').trim();
  return /^\d+$/.test(s);
}

/**
 * Arbitrary-length non-negative integer comparison:
 * Returns -1 if a < b, 0 if a == b, 1 if a > b.
 */
export function compareNumericStrings(aRaw: unknown, bRaw: unknown): -1 | 0 | 1 {
  const a = normalizeNumericDigits(aRaw, '0');
  const b = normalizeNumericDigits(bRaw, '0');
  if (a.length !== b.length) {
    return a.length < b.length ? -1 : 1;
  }
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Arbitrary-length string addition of +1 (zero overflow even beyond MAX_SAFE_INTEGER).
 * Example: "99999999999999999999" -> "100000000000000000000".
 */
export function incrementNumericString(raw: unknown): string {
  const normalized = normalizeNumericDigits(raw, '0');
  const digits = normalized.split('').map((ch) => ch.charCodeAt(0) - 48);
  let carry = 1;
  for (let i = digits.length - 1; i >= 0 && carry > 0; i -= 1) {
    const sum = digits[i] + carry;
    if (sum >= 10) {
      digits[i] = sum - 10;
      carry = 1;
    } else {
      digits[i] = sum;
      carry = 0;
    }
  }
  if (carry > 0) {
    digits.unshift(carry);
  }
  return digits.join('');
}

export function sanitizeInvoiceNumberingRule(
  raw?: Partial<InvoiceNumberingRule> | null
): InvoiceNumberingRule {
  const startRaw = raw?.start;
  const start =
    startRaw !== undefined && String(startRaw).trim() !== ''
      ? normalizeNumericDigits(startRaw, '1')
      : '1';
  const paddingNum = Number(raw?.padding ?? 0);
  const padding = Number.isFinite(paddingNum)
    ? Math.max(0, Math.min(64, Math.trunc(paddingNum)))
    : 0;
  const prefix = typeof raw?.prefix === 'string' ? raw.prefix.slice(0, 32) : '';
  const suffix = typeof raw?.suffix === 'string' ? raw.suffix.slice(0, 32) : '';
  return { start, prefix, suffix, padding };
}

export function getInvoiceNumberingRuleFromSettings(
  type: InvoiceNumberingType,
  tenantSettings?: Partial<TenantSettings> | null,
  storeSettings?: Partial<StoreSettings> | null
): { rule: InvoiceNumberingRule; isExplicitlyConfigured: boolean } {
  const tenantRaw = tenantSettings?.invoiceNumbering?.[type];
  const storeRaw = storeSettings?.invoiceNumbering?.[type];
  const mergedRaw = tenantRaw ?? storeRaw;
  const isExplicitlyConfigured = Boolean(
    mergedRaw &&
      (mergedRaw.start !== undefined ||
        mergedRaw.prefix !== undefined ||
        mergedRaw.suffix !== undefined ||
        mergedRaw.padding !== undefined)
  );
  return {
    rule: sanitizeInvoiceNumberingRule(mergedRaw),
    isExplicitlyConfigured,
  };
}

export function formatInvoiceNumberWithRule(
  digitsRaw: string,
  rule: InvoiceNumberingRule
): string {
  const digits = normalizeNumericDigits(digitsRaw, '1');
  const padded = rule.padding > 0 ? digits.padStart(rule.padding, '0') : digits;
  return `${rule.prefix || ''}${padded}${rule.suffix || ''}`;
}

export function extractDigitsMatchingRule(
  invoiceNumber: string,
  rule: InvoiceNumberingRule
): string | null {
  const text = String(invoiceNumber || '').trim();
  if (!text) return null;
  const prefix = rule.prefix || '';
  const suffix = rule.suffix || '';
  if (prefix && !text.startsWith(prefix)) return null;
  if (suffix && !text.endsWith(suffix)) return null;
  const startIdx = prefix.length;
  const endIdx = suffix ? text.length - suffix.length : text.length;
  if (endIdx <= startIdx) return null;
  const core = text.slice(startIdx, endIdx);
  if (!/^\d+$/.test(core)) return null;
  return normalizeNumericDigits(core, '0');
}

export function resolveInvoiceTypeForNumbering(input: {
  type?: string | null;
  invoiceCategory?: string | null;
}): InvoiceNumberingType {
  const t = String(input.type || '').toLowerCase();
  if (t === 'purchase_return') return 'purchase_return';
  if (t === 'purchase') return 'purchase';
  if (t === 'return') return 'return';
  const cat = String(input.invoiceCategory || '').toLowerCase();
  if (cat === 'credit') return 'credit';
  if (cat === 'cash_under_collection' || cat === 'cash_collection') return 'cash_collection';
  return 'cash';
}

export function computeNextCandidateNumber(params: {
  rule: InvoiceNumberingRule;
  lastNumber?: string | null;
  existingNumbers?: Iterable<string>;
}): { digits: string; formatted: string } {
  const rule = sanitizeInvoiceNumberingRule(params.rule);
  const startDigits = normalizeNumericDigits(rule.start, '1');
  const lastNormalized =
    params.lastNumber !== undefined && params.lastNumber !== null && String(params.lastNumber).trim() !== ''
      ? normalizeNumericDigits(params.lastNumber, '0')
      : null;

  const existingSet = new Set<string>();
  if (params.existingNumbers) {
    for (const n of params.existingNumbers) {
      if (n) existingSet.add(String(n));
    }
  }

  let candidateDigits: string;
  if (!lastNormalized) {
    candidateDigits = startDigits;
  } else if (compareNumericStrings(startDigits, lastNormalized) > 0) {
    candidateDigits = startDigits;
  } else {
    candidateDigits = incrementNumericString(lastNormalized);
  }

  let formatted = formatInvoiceNumberWithRule(candidateDigits, rule);
  let safetyCounter = 0;
  while (existingSet.has(formatted) && safetyCounter < 10000) {
    candidateDigits = incrementNumericString(candidateDigits);
    formatted = formatInvoiceNumberWithRule(candidateDigits, rule);
    safetyCounter += 1;
  }

  return { digits: candidateDigits, formatted };
}

export function computeLastUsedNumericForType(params: {
  type: InvoiceNumberingType;
  rule: InvoiceNumberingRule;
  sequenceLastNumber?: string | null;
  invoices?: Array<{ invoiceNumber: string; type?: string; invoiceCategory?: string }>;
  purchases?: Array<{ referenceNo: string; type?: string }>;
}): string | null {
  const rule = sanitizeInvoiceNumberingRule(params.rule);
  let maxDigits: string | null =
    params.sequenceLastNumber !== undefined &&
    params.sequenceLastNumber !== null &&
    String(params.sequenceLastNumber).trim() !== ''
      ? normalizeNumericDigits(params.sequenceLastNumber, '0')
      : null;

  const consider = (rawNum: string) => {
    const extracted = extractDigitsMatchingRule(rawNum, rule);
    if (!extracted) return;
    if (!maxDigits || compareNumericStrings(extracted, maxDigits) > 0) {
      maxDigits = extracted;
    }
  };

  if (params.type === 'purchase' || params.type === 'purchase_return') {
    for (const pur of params.purchases || []) {
      const pType = pur.type === 'purchase_return' ? 'purchase_return' : 'purchase';
      if (pType === params.type) {
        consider(pur.referenceNo);
      }
    }
  } else {
    for (const inv of params.invoices || []) {
      if (resolveInvoiceTypeForNumbering(inv) === params.type) {
        consider(inv.invoiceNumber);
      }
    }
  }

  return maxDigits;
}
