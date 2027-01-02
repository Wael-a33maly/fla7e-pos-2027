import {
  CommissionCollectionBasis,
  CommissionCollectionItem,
  SalesRep,
  SalesRepCommissionScheme,
  SalesRepCommissionTier,
} from '../types/pos';

export const ALL_COLLECTION_ITEMS: CommissionCollectionItem[] = [
  'cash_invoices',
  'credit_collections',
  'under_collection_receipts',
  'other_receipt_vouchers',
];

export const ALL_RECEIPT_VOUCHER_ITEMS: CommissionCollectionItem[] = [
  'credit_collections',
  'under_collection_receipts',
  'other_receipt_vouchers',
];

export const COLLECTION_ITEM_META: Record<
  CommissionCollectionItem,
  { label: string; shortLabel: string; description: string }
> = {
  cash_invoices: {
    label: 'الفواتير النقدية (المبيعات النقدية والشبكة)',
    shortLabel: 'الفواتير النقدية',
    description: 'صافي الفواتير النقدية وبطاقات الشبكة/كي نت المحصّلة فورياً عند البيع',
  },
  credit_collections: {
    label: 'متحصلات العملاء الآجلة',
    shortLabel: 'متحصلات الآجل',
    description: 'سندات القبض المحصّلة لسداد الفواتير الآجلة وحسابات العملاء (120301)',
  },
  under_collection_receipts: {
    label: 'متحصلات فواتير نقدية تحت التحصيل',
    shortLabel: 'تحصيل تحت التحصيل',
    description: 'سندات القبض المعتمدة لتسوية فواتير «نقدية تحت التحصيل» (120103)',
  },
  other_receipt_vouchers: {
    label: 'سندات القبض الأخرى المرتبطة بالمندوب',
    shortLabel: 'سندات قبض أخرى',
    description: 'أي سندات قبض إضافية مسجلة باسم المندوب بخلاف الفواتير الآجلة وتحت التحصيل',
  },
};

export function resolveSchemeIncludeCashInSales(
  scheme?: Pick<SalesRepCommissionScheme, 'includeCashInSalesCommission'> | null
): boolean {
  return scheme?.includeCashInSalesCommission !== false;
}

export function resolveSchemeCollectionItems(
  scheme?: Pick<SalesRepCommissionScheme, 'collectionBasis' | 'collectionItems'> | null
): CommissionCollectionItem[] {
  if (scheme && Array.isArray(scheme.collectionItems)) {
    const validSet = new Set(ALL_COLLECTION_ITEMS);
    return Array.from(new Set(scheme.collectionItems.filter((item) => validSet.has(item))));
  }
  if (scheme?.collectionBasis === 'vouchers_only') {
    return [...ALL_RECEIPT_VOUCHER_ITEMS];
  }
  return [...ALL_COLLECTION_ITEMS];
}

export function formatCashInvoicePolicySummary(
  scheme?: Pick<SalesRepCommissionScheme, 'includeCashInSalesCommission' | 'collectionBasis' | 'collectionItems'> | null
): string {
  const includeSales = resolveSchemeIncludeCashInSales(scheme);
  const includeCollection = resolveSchemeCollectionItems(scheme).includes('cash_invoices');
  if (includeSales && includeCollection) {
    return 'الفواتير النقدية: عمولة بيع + عمولة تحصيل';
  }
  if (includeSales) {
    return 'الفواتير النقدية: عمولة بيع فقط';
  }
  if (includeCollection) {
    return 'الفواتير النقدية: عمولة تحصيل فقط';
  }
  return 'الفواتير النقدية: مستبعدة من العمولة';
}

export function deriveCollectionBasis(items: CommissionCollectionItem[]): CommissionCollectionBasis {
  const set = new Set(items);
  if (ALL_COLLECTION_ITEMS.every((k) => set.has(k))) return 'all_collected';
  if (!set.has('cash_invoices') && ALL_RECEIPT_VOUCHER_ITEMS.every((k) => set.has(k))) {
    return 'vouchers_only';
  }
  return 'custom';
}

export function formatSchemeCollectionSummary(
  scheme?: Pick<SalesRepCommissionScheme, 'collectionBasis' | 'collectionItems'> | null
): string {
  const items = resolveSchemeCollectionItems(scheme);
  if (items.length === 0) return 'غير محدد (بدون عمولة على التحصيل)';
  const set = new Set(items);
  if (ALL_COLLECTION_ITEMS.every((k) => set.has(k))) {
    return 'إجمالي التحصيل خلال الشهر (الفواتير النقدية + كافة سندات القبض)';
  }
  if (!set.has('cash_invoices') && ALL_RECEIPT_VOUCHER_ITEMS.every((k) => set.has(k))) {
    return 'إجمالي المحصل من سندات القبض خلال الشهر';
  }
  return items.map((k) => COLLECTION_ITEM_META[k].shortLabel).join(' + ');
}

export function formatTierFormula(
  tier: Pick<SalesRepCommissionTier, 'salesCommissionRate' | 'collectionCommissionRate' | 'fixedAmount'>,
  formatMoneyFn: (n: number) => string
): string {
  const parts: string[] = [];
  const sRate = Math.max(0, Number(tier.salesCommissionRate) || 0);
  const cRate = Math.max(0, Number(tier.collectionCommissionRate) || 0);
  const fixed = Math.max(0, Number(tier.fixedAmount) || 0);
  if (sRate > 0) parts.push(`(${sRate}% × المبيعات)`);
  if (cRate > 0) parts.push(`(${cRate}% × التحصيل)`);
  if (fixed > 0) parts.push(formatMoneyFn(fixed));
  return parts.length > 0 ? parts.join(' + ') : 'لا تحتسب عمولة (0)';
}

export interface SalesRepCommissionBreakdown {
  schemeId?: string;
  schemeName?: string;
  collectionBasis: CommissionCollectionBasis;
  collectionItems: CommissionCollectionItem[];
  includeCashInSalesCommission: boolean;
  matchedTier: SalesRepCommissionTier | null;
  matchedTierLabel: string;
  salesVolume: number;
  salesCommissionBase: number;
  collectionBase: number;
  salesRate: number;
  collectionRate: number;
  fixedBonus: number;
  salesCommission: number;
  collectionCommission: number;
  totalCommission: number;
  usedFallbackRate: boolean;
}

export function sortCommissionTiers(tiers: SalesRepCommissionTier[]): SalesRepCommissionTier[] {
  return [...tiers].sort((a, b) => {
    if (a.salesFrom !== b.salesFrom) return a.salesFrom - b.salesFrom;
    const aTo = a.salesTo ?? Number.POSITIVE_INFINITY;
    const bTo = b.salesTo ?? Number.POSITIVE_INFINITY;
    return aTo - bTo;
  });
}

export function resolveCommissionTier(
  salesVolume: number,
  tiers: SalesRepCommissionTier[]
): SalesRepCommissionTier | null {
  if (!tiers || tiers.length === 0) return null;
  const vol = Math.max(0, salesVolume);
  const sorted = sortCommissionTiers(tiers);

  for (let i = sorted.length - 1; i >= 0; i--) {
    const t = sorted[i];
    if (vol >= t.salesFrom && (t.salesTo === null || t.salesTo === undefined || vol <= t.salesTo)) {
      return t;
    }
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const cur = sorted[i];
    const next = sorted[i + 1];
    if (
      cur.salesTo !== null &&
      cur.salesTo !== undefined &&
      vol > cur.salesTo &&
      vol < next.salesFrom &&
      next.salesFrom - cur.salesTo <= 1.001
    ) {
      return cur;
    }
  }

  return null;
}

export function calculateSalesRepCommission(params: {
  rep?: SalesRep | null;
  scheme?: SalesRepCommissionScheme | null;
  netSales: number;
  cashSales?: number;
  creditCollections?: number;
  underCollectionReceipts?: number;
  otherReceipts?: number;
  receiptsCollected?: number;
  decimals?: number;
}): SalesRepCommissionBreakdown {
  const {
    rep,
    scheme,
    netSales,
    cashSales = 0,
    creditCollections,
    underCollectionReceipts,
    otherReceipts,
    receiptsCollected = 0,
    decimals = 3,
  } = params;
  const round = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(decimals));

  const salesVolume = Math.max(0, round(netSales));
  const includeCashInSalesCommission = resolveSchemeIncludeCashInSales(scheme);
  const resolvedCashSales = Math.max(0, cashSales || 0);
  const salesCommissionBase = includeCashInSalesCommission
    ? salesVolume
    : Math.max(0, round(salesVolume - resolvedCashSales));
  const collectionItems = resolveSchemeCollectionItems(scheme);
  const collectionBasis: CommissionCollectionBasis = scheme
    ? deriveCollectionBasis(collectionItems)
    : 'all_collected';

  const hasGranularVouchers =
    creditCollections !== undefined ||
    underCollectionReceipts !== undefined ||
    otherReceipts !== undefined;

  const resolvedCreditCollections = hasGranularVouchers
    ? Math.max(0, creditCollections || 0)
    : Math.max(0, receiptsCollected || 0);
  const resolvedUnderCollection = hasGranularVouchers
    ? Math.max(0, underCollectionReceipts || 0)
    : 0;
  const resolvedOtherReceipts = hasGranularVouchers ? Math.max(0, otherReceipts || 0) : 0;

  let rawCollected = 0;
  const itemSet = new Set(collectionItems);
  if (itemSet.has('cash_invoices')) {
    rawCollected += resolvedCashSales;
  }
  if (itemSet.has('credit_collections')) {
    rawCollected += resolvedCreditCollections;
  }
  if (itemSet.has('under_collection_receipts')) {
    rawCollected += resolvedUnderCollection;
  }
  if (itemSet.has('other_receipt_vouchers')) {
    rawCollected += resolvedOtherReceipts;
  }
  const collectionBase = round(rawCollected);

  if (scheme && scheme.active && scheme.tiers.length > 0) {
    const matchedTier = resolveCommissionTier(salesVolume, scheme.tiers);
    if (!matchedTier) {
      return {
        schemeId: scheme.id,
        schemeName: scheme.name,
        collectionBasis,
        collectionItems,
        includeCashInSalesCommission,
        matchedTier: null,
        matchedTierLabel: 'خارج نطاق الشرائح',
        salesVolume,
        salesCommissionBase,
        collectionBase,
        salesRate: 0,
        collectionRate: 0,
        fixedBonus: 0,
        salesCommission: 0,
        collectionCommission: 0,
        totalCommission: 0,
        usedFallbackRate: false,
      };
    }

    const salesRate = Math.max(0, Number(matchedTier.salesCommissionRate) || 0);
    const collectionRate = Math.max(0, Number(matchedTier.collectionCommissionRate) || 0);
    const fixedBonus = round(Math.max(0, Number(matchedTier.fixedAmount) || 0));

    const salesCommission =
      salesRate > 0 && salesCommissionBase > 0 ? round((salesCommissionBase * salesRate) / 100) : 0;
    const collectionCommission =
      collectionRate > 0 && collectionBase > 0 ? round((collectionBase * collectionRate) / 100) : 0;
    const totalCommission = round(salesCommission + collectionCommission + fixedBonus);

    const rangeLabel =
      matchedTier.salesTo === null || matchedTier.salesTo === undefined
        ? `${matchedTier.salesFrom}+`
        : `${matchedTier.salesFrom} - ${matchedTier.salesTo}`;

    return {
      schemeId: scheme.id,
      schemeName: scheme.name,
      collectionBasis,
      collectionItems,
      includeCashInSalesCommission,
      matchedTier,
      matchedTierLabel: matchedTier.label?.trim() || rangeLabel,
      salesVolume,
      salesCommissionBase,
      collectionBase,
      salesRate,
      collectionRate,
      fixedBonus,
      salesCommission,
      collectionCommission,
      totalCommission,
      usedFallbackRate: false,
    };
  }

  // Fallback fixed percentage on net sales if no scheme assigned (0 => no commission)
  const fallbackRate = Math.max(0, rep?.commissionRate ?? 0);
  const salesCommission = fallbackRate > 0 ? round((salesVolume * fallbackRate) / 100) : 0;
  return {
    schemeId: undefined,
    schemeName: undefined,
    collectionBasis: 'all_collected',
    collectionItems,
    includeCashInSalesCommission: true,
    matchedTier: null,
    matchedTierLabel: fallbackRate > 0 ? `نسبة ثابتة (${fallbackRate}%)` : 'بدون شريحة (0%)',
    salesVolume,
    salesCommissionBase: salesVolume,
    collectionBase,
    salesRate: fallbackRate,
    collectionRate: 0,
    fixedBonus: 0,
    salesCommission,
    collectionCommission: 0,
    totalCommission: salesCommission,
    usedFallbackRate: true,
  };
}
