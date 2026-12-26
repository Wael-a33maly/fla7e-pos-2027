import { exportCsv } from '../context/PosContext';
import type { AccountingVoucher, Invoice, PurchaseInvoice } from '../types/pos';
import { formatDateTimeEn } from './formatters';

export function buildWhatsAppShareUrl(phone: string | undefined, text: string): string {
  const digits = (phone || '').replace(/[^\d]/g, '');
  const base = digits.length >= 7 ? `https://wa.me/${digits}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(text)}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export async function shareOrCopyText(params: {
  title: string;
  text: string;
  notify: (type: 'success' | 'info' | 'warning' | 'error', msg: string) => void;
}): Promise<void> {
  const { title, text, notify } = params;
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return;
    } catch (err) {
      // User canceled native share dialog — do not treat as an error
      if (err instanceof Error && err.name === 'AbortError') return;
    }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      notify('success', 'تم نسخ ملخص المستند للحافظة — يمكنك لصقه ومشاركته الآن.');
      return;
    }
  } catch {
    // Fallback below
  }
  notify('info', 'تعذر المشاركة التلقائية من هذا المتصفح. يمكنك استخدام زر واتساب أو تصدير CSV.');
}

export function buildInvoiceShareText(params: {
  companyName: string;
  invoice: Pick<
    Invoice,
    | 'invoiceNumber'
    | 'type'
    | 'invoiceDate'
    | 'createdAt'
    | 'customerName'
    | 'parentInvoiceNumber'
    | 'subtotal'
    | 'discount'
    | 'tax'
    | 'netTotal'
    | 'items'
    | 'payments'
    | 'invoiceNotes'
  >;
  formatMoney: (n: number) => string;
}): string {
  const { companyName, invoice, formatMoney } = params;
  const label = invoice.type === 'return' ? 'فاتورة مرتجع مبيعات' : 'فاتورة مبيعات';
  const dateStr = invoice.invoiceDate || invoice.createdAt.slice(0, 10);
  const lines: string[] = [
    `${companyName}`,
    `${label}: ${invoice.invoiceNumber}`,
    `التاريخ: ${dateStr}`,
    `العميل: ${invoice.customerName || 'عميل نقدي'}`,
  ];
  if (invoice.parentInvoiceNumber) {
    lines.push(`مرجع الفاتورة الأصلية: ${invoice.parentInvoiceNumber}`);
  }
  lines.push('--- البنود ---');
  invoice.items.forEach((it) => {
    lines.push(`• ${it.productName} (${it.variantName}) × ${it.qty} = ${formatMoney(it.lineTotal)}`);
  });
  lines.push('--------------');
  lines.push(`المجموع الفرعي: ${formatMoney(invoice.subtotal)}`);
  if (invoice.discount > 0) lines.push(`الخصم: -${formatMoney(invoice.discount)}`);
  if (invoice.tax > 0) lines.push(`الضريبة: ${formatMoney(invoice.tax)}`);
  lines.push(`الصافي النهائي: ${formatMoney(invoice.netTotal)}`);
  if (invoice.payments?.length) {
    lines.push(`طريقة التسوية: ${invoice.payments.map((p) => `${p.methodName} (${formatMoney(p.amount)})`).join(' + ')}`);
  }
  if (invoice.invoiceNotes?.trim()) {
    lines.push(`ملاحظات: ${invoice.invoiceNotes.trim()}`);
  }
  return lines.join('\n');
}

export function exportSingleSalesInvoiceCsv(params: {
  invoice: Pick<
    Invoice,
    | 'invoiceNumber'
    | 'type'
    | 'invoiceDate'
    | 'createdAt'
    | 'customerName'
    | 'parentInvoiceNumber'
    | 'subtotal'
    | 'discount'
    | 'tax'
    | 'netTotal'
    | 'items'
    | 'payments'
    | 'invoiceNotes'
  >;
  branchName?: string;
  warehouseName?: string;
  customerAccountNo?: string;
  customerPhone?: string;
}): void {
  const { invoice, branchName = '', warehouseName = '', customerAccountNo = '', customerPhone = '' } = params;
  const typeLabel = invoice.type === 'return' ? 'مرتجع مبيعات' : 'فاتورة مبيعات';
  const dateStr = invoice.invoiceDate || invoice.createdAt.slice(0, 10);
  const payText = invoice.payments?.map((p) => p.methodName).join(' + ') || '';
  exportCsv(
    `${invoice.type === 'return' ? 'sales-return' : 'invoice'}-${invoice.invoiceNumber}.csv`,
    [
      'نوع المستند',
      'رقم المستند',
      'تاريخ الفاتورة',
      'مرجع الفاتورة الأصلية',
      'العميل',
      'رقم حساب العميل',
      'هاتف العميل',
      'الفرع',
      'المخزن',
      'الصنف',
      'المتغير',
      'الباركود',
      'الوحدة',
      'الكمية',
      'سعر الوحدة',
      'الإجمالي الفرعي للبند',
      'الخصم الكلي',
      'الضريبة الكلية',
      'الصافي النهائي',
      'طريقة التسوية',
      'ملاحظات',
    ],
    invoice.items.map((it) => [
      typeLabel,
      invoice.invoiceNumber,
      dateStr,
      invoice.parentInvoiceNumber || '',
      invoice.customerName || 'عميل نقدي',
      customerAccountNo,
      customerPhone,
      branchName,
      warehouseName,
      it.productName,
      it.variantName,
      it.barcode || '',
      it.unitName || '',
      it.qty,
      it.unitPrice,
      it.lineTotal,
      invoice.discount,
      invoice.tax,
      invoice.netTotal,
      payText,
      invoice.invoiceNotes || '',
    ])
  );
}

export function buildPurchaseShareText(params: {
  companyName: string;
  purchase: PurchaseInvoice;
  formatMoney: (n: number) => string;
}): string {
  const { companyName, purchase, formatMoney } = params;
  const label = purchase.type === 'purchase_return' ? 'مرتجع مشتريات' : 'فاتورة مشتريات';
  const dateStr = purchase.invoiceDate || purchase.createdAt.slice(0, 10);
  const remaining = purchase.totalAmount - purchase.paidAmount;
  const lines: string[] = [
    `${companyName}`,
    `${label}: ${purchase.referenceNo}`,
    `التاريخ: ${dateStr}`,
    `المورد: ${purchase.supplierName}`,
    '--- البنود ---',
    ...purchase.items.map(
      (it) => `• ${it.productName} (${it.variantName}) × ${it.qty} = ${formatMoney(it.lineTotal)}`
    ),
    '--------------',
    `الإجمالي: ${formatMoney(purchase.totalAmount)}`,
    `المدفوع/المسترد: ${formatMoney(purchase.paidAmount)}`,
    `المتبقي: ${formatMoney(remaining)}`,
  ];
  if (purchase.notes?.trim()) lines.push(`ملاحظات: ${purchase.notes.trim()}`);
  return lines.join('\n');
}

export function exportSinglePurchaseDocCsv(params: {
  purchase: PurchaseInvoice;
  supplierTax?: string;
  branchName?: string;
}): void {
  const { purchase, supplierTax = '', branchName = '' } = params;
  const typeLabel = purchase.type === 'purchase_return' ? 'مرتجع مشتريات' : 'فاتورة مشتريات';
  const dateStr = purchase.invoiceDate || purchase.createdAt.slice(0, 10);
  exportCsv(
    `${purchase.type === 'purchase_return' ? 'purchase-return' : 'purchase'}-${purchase.referenceNo}.csv`,
    [
      'نوع المستند',
      'رقم المرجع',
      'التاريخ',
      'المورد',
      'الرقم الضريبي للمورد',
      'الفرع',
      'المخزن',
      'الصنف',
      'المتغير',
      'الكمية',
      'تكلفة الوحدة',
      'إجمالي البند',
      'إجمالي الفاتورة',
      'المدفوع',
      'المتبقي',
      'ملاحظات',
    ],
    purchase.items.map((it) => [
      typeLabel,
      purchase.referenceNo,
      dateStr,
      purchase.supplierName,
      supplierTax,
      branchName,
      purchase.warehouseName || '',
      it.productName,
      it.variantName,
      it.qty,
      it.unitCost,
      it.lineTotal,
      purchase.totalAmount,
      purchase.paidAmount,
      purchase.totalAmount - purchase.paidAmount,
      purchase.notes || '',
    ])
  );
}

export function buildVoucherShareText(params: {
  companyName: string;
  voucher: AccountingVoucher;
  formatMoney: (n: number) => string;
}): string {
  const { companyName, voucher, formatMoney } = params;
  const label =
    voucher.type === 'receipt' ? 'سند قبض' : voucher.type === 'payment' ? 'سند صرف' : 'قيد يومية';
  const lines = [
    `${companyName}`,
    `${label}: ${voucher.voucherNumber}`,
    `التاريخ: ${formatDateTimeEn(voucher.createdAt)}`,
    `البند: ${voucher.category}`,
    voucher.partyName ? `الطرف: ${voucher.partyName}` : '',
    `من حساب: ${voucher.fromAccount}`,
    `إلى حساب: ${voucher.toAccount}`,
    `المبلغ: ${formatMoney(voucher.amount)}`,
    voucher.notes ? `البيان: ${voucher.notes}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

export function exportSingleVoucherCsv(params: {
  voucher: AccountingVoucher;
  branchName?: string;
}): void {
  const { voucher, branchName = '' } = params;
  const label =
    voucher.type === 'receipt' ? 'سند قبض' : voucher.type === 'payment' ? 'سند صرف' : 'قيد يومية';
  if (voucher.lines && voucher.lines.length >= 2) {
    exportCsv(
      `voucher-${voucher.voucherNumber}.csv`,
      ['نوع السند', 'رقم السند', 'التاريخ', 'الفرع', 'الطرف', 'رمز الحساب', 'اسم الحساب', 'مدين', 'دائن', 'ملاحظات السطر', 'البيان العام'],
      voucher.lines.map((l) => [
        label,
        voucher.voucherNumber,
        formatDateTimeEn(voucher.createdAt),
        branchName,
        voucher.partyName || '',
        l.accountCode || '',
        l.accountName,
        l.debit,
        l.credit,
        l.memo || '',
        voucher.notes || '',
      ])
    );
    return;
  }
  exportCsv(
    `voucher-${voucher.voucherNumber}.csv`,
    ['نوع السند', 'رقم السند', 'التاريخ', 'الفرع', 'البند', 'الطرف', 'من حساب', 'إلى حساب', 'المبلغ', 'المرجع', 'البيان'],
    [
      [
        label,
        voucher.voucherNumber,
        formatDateTimeEn(voucher.createdAt),
        branchName,
        voucher.category,
        voucher.partyName || '',
        voucher.fromAccount,
        voucher.toAccount,
        voucher.amount,
        voucher.referenceNo || '',
        voucher.notes || '',
      ],
    ]
  );
}
