import { sanitizeWhatsAppDigits } from './storeHelpers';

export type LoyaltyTier = 'bronze' | 'silver' | 'gold' | 'vip';

export function getLoyaltyTier(totalPoints: number): {
  tier: LoyaltyTier;
  label: string;
  badgeClass: string;
} {
  const pts = Math.max(0, Number(totalPoints || 0));
  if (pts >= 1000) {
    return {
      tier: 'vip',
      label: 'VIP',
      badgeClass: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300',
    };
  }
  if (pts >= 500) {
    return {
      tier: 'gold',
      label: 'ذهبي',
      badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    };
  }
  if (pts >= 200) {
    return {
      tier: 'silver',
      label: 'فضي',
      badgeClass: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
    };
  }
  return {
    tier: 'bronze',
    label: 'برونزي',
    badgeClass: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
  };
}

export function calculateEarnedPoints(invoiceNetTotal: number, pointsPerCurrency = 1): number {
  const amount = Math.max(0, Number(invoiceNetTotal || 0));
  const rate = Math.max(0, Number(pointsPerCurrency || 0));
  return Math.floor(amount * rate);
}

export function calculateRedeemValue(
  pointsToRedeem: number,
  availablePoints: number,
  valuePerPoint = 0.05,
  maxInvoiceAmount = Infinity,
  decimals = 3
): { pointsUsed: number; discountAmount: number } {
  const safeAvailable = Math.max(0, Math.floor(Number(availablePoints || 0)));
  const requested = Math.max(0, Math.floor(Number(pointsToRedeem || 0)));
  const unitVal = Math.max(0, Number(valuePerPoint || 0));
  if (unitVal <= 0 || requested <= 0 || safeAvailable <= 0) {
    return { pointsUsed: 0, discountAmount: 0 };
  }
  const cappedPoints = Math.min(requested, safeAvailable);
  const rawValue = cappedPoints * unitVal;
  if (rawValue > maxInvoiceAmount && Number.isFinite(maxInvoiceAmount)) {
    const neededPoints = Math.floor(maxInvoiceAmount / unitVal);
    return {
      pointsUsed: Math.max(0, neededPoints),
      discountAmount: Number((Math.max(0, neededPoints) * unitVal).toFixed(decimals)),
    };
  }
  return {
    pointsUsed: cappedPoints,
    discountAmount: Number(rawValue.toFixed(decimals)),
  };
}

export function buildOverdueWhatsAppUrl(params: {
  phone: string;
  customerName: string;
  companyName: string;
  balanceFormatted: string;
}): string {
  const digits = sanitizeWhatsAppDigits(params.phone);
  if (!digits) return '';
  const msg = `مرحباً ${params.customerName}،\nنود تذكيركم بلطف بوجود رصيد مستحق على حسابكم لدى ${params.companyName} بقيمة ${params.balanceFormatted}.\nنشكر تعاملكم معنا.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}
