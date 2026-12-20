/**
 * Centralized status labels & badge classes shared across ERP and Storefront views.
 */
export type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';

export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  warning: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  danger: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  info: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  brand: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800',
};

export const STOCK_STATUS_META: Record<'negative' | 'out' | 'low' | 'healthy', { label: string; tone: StatusTone }> = {
  negative: { label: 'رصيد سالب', tone: 'danger' },
  out: { label: 'نفد المخزون', tone: 'danger' },
  low: { label: 'منخفض', tone: 'warning' },
  healthy: { label: 'متوفر', tone: 'success' },
};

export const INVOICE_STATUS_META: Record<string, { label: string; tone: StatusTone }> = {
  completed: { label: 'مكتملة', tone: 'success' },
  held: { label: 'معلقة', tone: 'warning' },
  cancelled: { label: 'ملغاة', tone: 'danger' },
  returned: { label: 'مرتجع', tone: 'info' },
};

export const SHIFT_STATUS_META: Record<string, { label: string; tone: StatusTone }> = {
  open: { label: 'مفتوحة', tone: 'success' },
  closed: { label: 'مغلقة', tone: 'neutral' },
};
