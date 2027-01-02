import type {
  Branch,
  Customer,
  DefaultInvoicePaperOption,
  Invoice,
  InvoicePrintModeOption,
  PrintPageMargins,
  PrintPreferences,
  SheetPrintModeOption,
  Tenant,
  TenantSettings,
} from '../types/pos';
import { formatDateTimeEn } from './formatters';
import { numberToArabicTafqeet } from './tafqeetAr';

export type SheetPaperKind = 'a4' | 'letter';
export type InvoiceSheetCategory = 'cash' | 'credit' | 'cash_collection';

export const DEFAULT_PRINT_PREFERENCES: PrintPreferences = {
  cash: 'thermal',
  credit: 'a4',
  cash_collection: 'a4',
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
};

function clampMarginValue(val: unknown, fallback = 10): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(40, Number(n.toFixed(1))));
}

export function sanitizePrintPreferences(raw?: Partial<PrintPreferences> | null): PrintPreferences {
  const cashRaw = raw?.cash;
  const creditRaw = raw?.credit;
  const colRaw = raw?.cash_collection;
  const validAll: InvoicePrintModeOption[] = ['thermal', 'a4', 'letter', 'dot_matrix'];
  const validSheet: SheetPrintModeOption[] = ['a4', 'letter', 'dot_matrix'];
  const m = raw?.marginsMm;
  return {
    cash: validAll.includes(cashRaw as InvoicePrintModeOption) ? (cashRaw as InvoicePrintModeOption) : 'thermal',
    credit: validSheet.includes(creditRaw as SheetPrintModeOption) ? (creditRaw as SheetPrintModeOption) : 'a4',
    cash_collection: validSheet.includes(colRaw as SheetPrintModeOption) ? (colRaw as SheetPrintModeOption) : 'a4',
    marginsMm: {
      top: clampMarginValue(m?.top, 10),
      right: clampMarginValue(m?.right, 10),
      bottom: clampMarginValue(m?.bottom, 10),
      left: clampMarginValue(m?.left, 10),
    },
  };
}

export function formatPageMarginCss(margins?: Partial<PrintPageMargins> | null): string {
  const t = clampMarginValue(margins?.top, 10);
  const r = clampMarginValue(margins?.right, 10);
  const b = clampMarginValue(margins?.bottom, 10);
  const l = clampMarginValue(margins?.left, 10);
  if (t === r && r === b && b === l) return `${t}mm`;
  return `${t}mm ${r}mm ${b}mm ${l}mm`;
}

export function resolveEffectivePrintPreferences(
  settings?: Partial<TenantSettings> | null
): PrintPreferences {
  if (settings?.printPreferences && typeof settings.printPreferences === 'object') {
    const mergedRaw: Partial<PrintPreferences> = {
      ...settings.printPreferences,
      marginsMm: settings.printPreferences.marginsMm || settings.printMargins,
    };
    return sanitizePrintPreferences(mergedRaw);
  }
  const legacyCash: InvoicePrintModeOption =
    settings?.defaultInvoicePaper === 'letter'
      ? 'letter'
      : settings?.defaultInvoicePaper === 'a4' || settings?.defaultPrintFormat === 'a4'
      ? settings?.paperSize === 'letter'
        ? 'letter'
        : 'a4'
      : 'thermal';
  const legacySheet: SheetPrintModeOption =
    settings?.paperSize === 'letter' || settings?.defaultInvoicePaper === 'letter'
      ? 'letter'
      : 'a4';
  return sanitizePrintPreferences({
    cash: legacyCash,
    credit: legacySheet,
    cash_collection: legacySheet,
    marginsMm: settings?.printMargins || DEFAULT_PRINT_PREFERENCES.marginsMm,
  });
}

export function resolvePreferredPrintMode(
  invoice: Invoice | null | undefined,
  settings?: Partial<TenantSettings> | null,
  overrideMode?: InvoicePrintModeOption | null
): InvoicePrintModeOption {
  const prefs = resolveEffectivePrintPreferences(settings);
  const cat = invoice ? resolveInvoiceCategoryForSheet(invoice) : 'cash';
  if (overrideMode) {
    return overrideMode;
  }
  if (cat === 'credit') return prefs.credit;
  if (cat === 'cash_collection') return prefs.cash_collection;
  return prefs.cash;
}

export interface InvoicePrintRenderOptions {
  tenant: Tenant;
  branch?: Branch;
  customer?: Customer;
  customerBalance?: number;
  salesRepName?: string;
  includeLogo?: boolean;
  copies?: number;
  termsText?: string;
  footerText?: string;
  accentColor?: string;
  marginsMm?: Partial<PrintPageMargins>;
}

const LAST_PAPER_STORAGE_PREFIX = 'a33maly_last_invoice_paper_';

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveInvoiceCategoryForSheet(invoice: Invoice): InvoiceSheetCategory {
  if (invoice.invoiceCategory === 'credit') return 'credit';
  if (invoice.invoiceCategory === 'cash_under_collection') return 'cash_collection';
  const hasCreditPayment = (invoice.payments || []).some((p) => {
    const id = (p.paymentMethodId || '').toLowerCase();
    const name = (p.methodName || '').toLowerCase();
    return id.includes('credit') || name.includes('آجل') || name.includes('ذمة');
  });
  if (hasCreditPayment) return 'credit';
  const hasCollection = (invoice.payments || []).some((p) => {
    const id = (p.paymentMethodId || '').toLowerCase();
    const name = (p.methodName || '').toLowerCase();
    return id.includes('collection') || name.includes('تحصيل');
  });
  if (hasCollection) return 'cash_collection';
  return 'cash';
}

export function getRememberedInvoicePaper(
  tenantId: string | undefined,
  fallback: DefaultInvoicePaperOption = 'thermal'
): DefaultInvoicePaperOption {
  if (typeof window === 'undefined' || !window.localStorage || !tenantId) {
    return fallback;
  }
  try {
    const v = window.localStorage.getItem(`${LAST_PAPER_STORAGE_PREFIX}${tenantId}`);
    if (v === 'thermal' || v === 'a4' || v === 'letter') return v;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function setRememberedInvoicePaper(
  tenantId: string | undefined,
  paper: DefaultInvoicePaperOption
): void {
  if (typeof window === 'undefined' || !window.localStorage || !tenantId) return;
  try {
    window.localStorage.setItem(`${LAST_PAPER_STORAGE_PREFIX}${tenantId}`, paper);
  } catch {
    // ignore storage errors
  }
}

export function resolveInitialInvoicePaper(params: {
  invoice?: Invoice | null;
  tenant: Tenant;
}): DefaultInvoicePaperOption {
  const { invoice, tenant } = params;
  const prefs = resolveEffectivePrintPreferences(tenant.settings);
  const settingsDefault: DefaultInvoicePaperOption =
    prefs.cash === 'dot_matrix' ? 'letter' : prefs.cash;

  if (invoice) {
    const cat = resolveInvoiceCategoryForSheet(invoice);
    if (cat === 'credit' || cat === 'cash_collection') {
      const mode = prefs[cat];
      return mode === 'dot_matrix' ? 'letter' : mode;
    }
    if (tenant.settings?.printPreferences?.cash) {
      return prefs.cash === 'dot_matrix' ? 'letter' : prefs.cash;
    }
    if (invoice.printFormat === 'a4') {
      return tenant.settings?.paperSize === 'letter' ? 'letter' : 'a4';
    }
    return settingsDefault;
  }
  return getRememberedInvoicePaper(tenant.id, settingsDefault);
}

function buildDeterministicBarcodeSvg(code: string, color = '#0f172a'): string {
  const safeText = escapeHtml(code);
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#0f172a';
  const clean = String(code || '000000');
  const bars: string[] = [];
  let x = 4;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean.charCodeAt(i);
    for (let b = 0; b < 4; b += 1) {
      const w = ((ch >> b) & 1) === 1 ? 2.4 : 1.2;
      if (b % 2 === 0) {
        bars.push(`<rect x="${x.toFixed(1)}" y="2" width="${w.toFixed(1)}" height="28" fill="${safeColor}" />`);
      }
      x += w + 1.1;
    }
  }
  const width = Math.max(120, Math.ceil(x + 6));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 44" width="${Math.min(220, width)}" height="44" role="img" aria-label="${safeText}">
    ${bars.join('')}
    <text x="${(width / 2).toFixed(1)}" y="41" text-anchor="middle" font-family="monospace" font-size="9" fill="${safeColor}">${safeText}</text>
  </svg>`;
}

function renderSheetBodyHtml(
  invoice: Invoice,
  paper: SheetPaperKind,
  options: InvoicePrintRenderOptions
): string {
  const { tenant, branch, customer } = options;
  const decimals = tenant.settings?.decimals ?? 3;
  const currency = tenant.settings?.currency || 'د.ك';
  const fmtMoney = (n: number) => `${Number(n || 0).toFixed(decimals)} ${escapeHtml(currency)}`;
  const fmtNum = (n: number) => Number(n || 0).toFixed(decimals);
  const category = resolveInvoiceCategoryForSheet(invoice);
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(options.accentColor || '')
    ? String(options.accentColor)
    : category === 'credit'
    ? '#b45309'
    : category === 'cash_collection'
    ? '#1d4ed8'
    : '#0f766e';

  const includeLogo =
    typeof options.includeLogo === 'boolean'
      ? options.includeLogo
      : tenant.settings?.invoicePrintLogo ?? true;

  const titleAr =
    invoice.type === 'return'
      ? 'إشعار مرتجع مبيعات'
      : category === 'credit'
      ? 'فاتورة مبيعات آجلة'
      : category === 'cash_collection'
      ? 'فاتورة نقدية تحت التحصيل'
      : 'فاتورة مبيعات نقدية';

  const titleEn =
    invoice.type === 'return'
      ? 'SALES RETURN'
      : category === 'credit'
      ? 'CREDIT SALES INVOICE'
      : category === 'cash_collection'
      ? 'CASH UNDER COLLECTION INVOICE'
      : 'CASH SALES INVOICE';

  const collectedAmount = Number(
    invoice.collectedAmount ?? (category === 'cash' ? invoice.netTotal : 0)
  );
  const remainingAmount = Math.max(0, Number((invoice.netTotal - collectedAmount).toFixed(decimals)));
  const totalPaid = (invoice.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  const changeAmount =
    category === 'cash' && totalPaid > invoice.netTotal
      ? Number((totalPaid - invoice.netTotal).toFixed(decimals))
      : 0;

  const statusBadge =
    category === 'cash'
      ? { label: 'مدفوع بالكامل', cls: 'badge-paid' }
      : category === 'credit'
      ? { label: 'آجل — مستحق السداد', cls: 'badge-credit' }
      : { label: 'نقدي تحت التحصيل', cls: 'badge-collection' };

  const repDisplay =
    options.salesRepName ||
    invoice.salesRepName ||
    customer?.salesRepName ||
    invoice.deliveryDriverName ||
    '—';

  const customerBalance =
    typeof options.customerBalance === 'number'
      ? options.customerBalance
      : typeof customer?.openingBalance === 'number'
      ? customer.openingBalance
      : undefined;

  const logoSrc = tenant.settings?.logoDataUrl || '';
  const safeLogoUrl =
    logoSrc.startsWith('data:image/') || logoSrc.startsWith('/') ? escapeHtml(logoSrc) : '';

  const addressLine = escapeHtml(branch?.address || tenant.settings?.companyAddress || '');
  const phoneLine = escapeHtml(branch?.phone || tenant.settings?.companyPhone || '');
  const taxNo = escapeHtml(tenant.settings?.companyTaxNumber || '');
  const crNo = escapeHtml(tenant.settings?.companyCommercialReg || '');

  const rowsHtml = (invoice.items || [])
    .map(
      (item, idx) => `
      <tr>
        <td class="col-center">${idx + 1}</td>
        <td>
          <div class="item-title">${escapeHtml(item.productName)}${
        item.variantName ? ` <span class="muted">(${escapeHtml(item.variantName)})</span>` : ''
      }</div>
          ${item.barcode ? `<div class="mono muted">${escapeHtml(item.barcode)}</div>` : ''}
        </td>
        <td class="col-center">${escapeHtml(item.unitName || 'قطعة')}</td>
        <td class="col-center tabular">${Number(item.qty || 0)}</td>
        <td class="col-num tabular">${fmtNum(item.unitPrice)}</td>
        <td class="col-num tabular strong">${fmtNum(item.lineTotal)}</td>
      </tr>`
    )
    .join('');

  const paymentRowsHtml = (invoice.payments || [])
    .map(
      (p) => `
      <div class="pay-row">
        <span>${escapeHtml(p.methodName)}</span>
        <strong class="tabular">${fmtMoney(p.amount)}</strong>
      </div>`
    )
    .join('');

  const categorySectionHtml =
    category === 'cash'
      ? `<div class="category-box cash-box keep-together">
          <div class="box-title">تفاصيل السداد النقدي</div>
          ${paymentRowsHtml || `<div class="pay-row"><span>نقدي</span><strong>${fmtMoney(invoice.netTotal)}</strong></div>`}
          ${
            changeAmount > 0
              ? `<div class="pay-row"><span>الباقي للعميل</span><strong>${fmtMoney(changeAmount)}</strong></div>`
              : ''
          }
        </div>`
      : category === 'credit'
      ? `<div class="category-box credit-box keep-together">
          <div class="box-title">تفاصيل البيع الآجل والذمة المالية</div>
          <div class="meta-grid">
            <div><span>تاريخ الاستحقاق:</span> <strong>${escapeHtml(invoice.dueDate || 'غير محدد')}</strong></div>
            <div><span>المسدّد مقدماً:</span> <strong class="tabular">${fmtMoney(collectedAmount)}</strong></div>
            <div><span>المتبقي المستحق:</span> <strong class="tabular">${fmtMoney(remainingAmount)}</strong></div>
            ${
              typeof customerBalance === 'number'
                ? `<div><span>رصيد العميل الحالي:</span> <strong class="tabular">${fmtMoney(customerBalance)}</strong></div>`
                : ''
            }
          </div>
          <div class="terms-note">يلتزم العميل بسداد كامل الرصيد المستحق في الموعد المحدد أعلاه.</div>
        </div>`
      : `<div class="category-box collection-box keep-together">
          <div class="box-title">بيانات التحصيل النقدي والاستلام</div>
          <div class="meta-grid">
            <div><span>المحصّل حتى الآن:</span> <strong class="tabular">${fmtMoney(collectedAmount)}</strong></div>
            <div><span>المبلغ المتبقي للتحصيل:</span> <strong class="tabular">${fmtMoney(remainingAmount)}</strong></div>
            <div><span>اسم المحصّل / المندوب:</span> <strong>${escapeHtml(repDisplay)}</strong></div>
            <div><span>تاريخ التحصيل المتوقع:</span> <strong>${escapeHtml(invoice.dueDate || invoice.invoiceDate || formatDateTimeEn(invoice.createdAt))}</strong></div>
          </div>
          <div class="recipient-line">توقيع المستلم / أمين التحصيل: ___________________________________</div>
        </div>`;

  const termsText =
    options.termsText ?? tenant.settings?.invoicePrintTemplates?.cash_a4?.termsText ?? '';
  const footerText =
    options.footerText ?? tenant.settings?.receiptFooter ?? 'شكراً لتعاملكم معنا';
  const tafqeet = numberToArabicTafqeet(invoice.netTotal, currency, decimals);

  return `
    <section class="invoice-sheet ${paper === 'letter' ? 'invoice-print-letter' : 'invoice-print-a4'}" data-invoice-paper="${paper}">
      <div class="accent-bar" style="background:${accent}"></div>

      <header class="sheet-header keep-together">
        <div class="company-col">
          <h1 class="company-name" style="color:${accent}">${escapeHtml(tenant.name)}</h1>
          ${tenant.settings?.companyNameEn ? `<div class="company-en" dir="ltr">${escapeHtml(tenant.settings.companyNameEn)}</div>` : ''}
          ${branch?.name ? `<div>الفرع: ${escapeHtml(branch.name)}</div>` : ''}
          ${addressLine ? `<div>${addressLine}</div>` : ''}
          <div class="company-ids">
            ${phoneLine ? `<span>هاتف: <span dir="ltr">${phoneLine}</span></span>` : ''}
            ${taxNo ? `<span>الرقم الضريبي: ${taxNo}</span>` : ''}
            ${crNo ? `<span>س.ت: ${crNo}</span>` : ''}
          </div>
        </div>
        ${
          includeLogo && safeLogoUrl
            ? `<div class="logo-col"><img src="${safeLogoUrl}" alt="${escapeHtml(tenant.name)}" /></div>`
            : ''
        }
      </header>

      <div class="doc-strip keep-together">
        <div>
          <div class="doc-title" style="color:${accent}">${escapeHtml(titleAr)}</div>
          <div class="doc-subtitle" dir="ltr">${escapeHtml(titleEn)}</div>
        </div>
        <span class="status-badge ${statusBadge.cls}">${escapeHtml(statusBadge.label)}</span>
      </div>

      <div class="info-cards keep-together">
        <div class="info-card">
          <div class="card-head">بيانات الفاتورة</div>
          <div><span>رقم الفاتورة:</span> <strong dir="ltr" class="mono">${escapeHtml(invoice.invoiceNumber)}</strong></div>
          <div><span>التاريخ:</span> <strong dir="ltr">${escapeHtml(invoice.invoiceDate || formatDateTimeEn(invoice.createdAt))}</strong></div>
          <div><span>الكاشير:</span> <strong>${escapeHtml(invoice.userName)}</strong></div>
        </div>
        <div class="info-card">
          <div class="card-head">بيانات العميل</div>
          <div><span>العميل:</span> <strong>${escapeHtml(invoice.customerName || customer?.name || 'عميل نقدي')}</strong></div>
          <div><span>الهاتف:</span> <strong dir="ltr">${escapeHtml(customer?.phone || '—')}</strong></div>
          <div><span>العنوان:</span> <strong>${escapeHtml(customer?.address || '—')}</strong></div>
        </div>
      </div>

      <table class="items-table">
        <thead>
          <tr>
            <th>#</th>
            <th>الصنف / الوصف</th>
            <th>الوحدة</th>
            <th>الكمية</th>
            <th>سعر الوحدة</th>
            <th>الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="bottom-grid keep-together">
        <div class="category-wrap">
          ${categorySectionHtml}
          <div class="tafqeet-box">المبلغ كتابةً: <strong>${escapeHtml(tafqeet)}</strong></div>
        </div>
        <div class="totals-box">
          <div class="tot-row"><span>المجموع الفرعي</span><strong class="tabular">${fmtMoney(invoice.subtotal)}</strong></div>
          ${invoice.discount > 0 ? `<div class="tot-row"><span>الخصم</span><strong class="tabular">-${fmtMoney(invoice.discount)}</strong></div>` : ''}
          ${Number(invoice.deliveryFee || 0) > 0 ? `<div class="tot-row"><span>رسوم التوصيل</span><strong class="tabular">${fmtMoney(Number(invoice.deliveryFee || 0))}</strong></div>` : ''}
          ${invoice.tax > 0 ? `<div class="tot-row"><span>الضريبة</span><strong class="tabular">${fmtMoney(invoice.tax)}</strong></div>` : ''}
          <div class="tot-row tot-net" style="color:${accent}"><span>الصافي المستحق</span><strong class="tabular">${fmtMoney(invoice.netTotal)}</strong></div>
        </div>
      </div>

      <footer class="sheet-footer keep-together">
        <div class="barcode-wrap">${buildDeterministicBarcodeSvg(invoice.invoiceNumber)}</div>
        <div class="footer-text">
          ${termsText ? `<div class="terms">${escapeHtml(termsText)}</div>` : ''}
          <div class="foot-msg">${escapeHtml(footerText)}</div>
        </div>
      </footer>
    </section>
  `;
}

export function buildInvoicePrintHtml(
  invoice: Invoice,
  paper: SheetPaperKind,
  options: InvoicePrintRenderOptions
): string {
  const copies = Math.max(1, Math.min(10, Math.round(options.copies ?? options.tenant.settings?.invoicePrintCopies ?? 1)));
  const marginCss = formatPageMarginCss(
    options.marginsMm || resolveEffectivePrintPreferences(options.tenant.settings).marginsMm
  );
  const pageRule = paper === 'letter'
    ? `@page { size: letter portrait; margin: ${marginCss}; }`
    : `@page { size: A4 portrait; margin: ${marginCss}; }`;
  const sheetWidth = paper === 'letter' ? '215.9mm' : '210mm';
  const pages = Array.from({ length: copies }, () => renderSheetBodyHtml(invoice, paper, options)).join(
    '<div class="copy-break"></div>'
  );

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(invoice.invoiceNumber)} — ${paper.toUpperCase()}</title>
  <style>
    ${pageRule}
    * { box-sizing: border-box; }
    body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-family: 'IBM Plex Sans Arabic', 'Cairo', 'Tajawal', Arial, sans-serif; font-size: 10pt; direction: rtl; }
    .invoice-sheet { width: 100%; max-width: ${sheetWidth}; margin: 0 auto; padding: 8mm 10mm; background: #ffffff; }
    .accent-bar { height: 4px; width: 100%; margin-bottom: 10px; }
    .sheet-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; }
    .company-name { margin: 0 0 4px 0; font-size: 15pt; font-weight: 800; }
    .company-en { font-size: 9.5pt; color: #475569; margin-bottom: 4px; }
    .company-ids { display: flex; flex-wrap: wrap; gap: 10px; font-size: 8.5pt; color: #334155; margin-top: 3px; }
    .logo-col img { width: 64px; height: 64px; object-fit: contain; border: 1px solid #cbd5e1; padding: 3px; background: #ffffff; }
    .doc-strip { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border: 1px solid #94a3b8; background: #f8fafc; margin-bottom: 10px; }
    .doc-title { font-size: 13pt; font-weight: 800; }
    .doc-subtitle { font-size: 8.5pt; color: #475569; }
    .status-badge { padding: 4px 10px; border-radius: 6px; font-size: 9pt; font-weight: 700; border: 1px solid currentColor; }
    .badge-paid { color: #065f46; background: #ecfdf5; }
    .badge-credit { color: #92400e; background: #fffbeb; }
    .badge-collection { color: #1e40af; background: #eff6ff; }
    .info-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; }
    .info-card { border: 1px solid #cbd5e1; padding: 8px 10px; font-size: 9pt; line-height: 1.55; }
    .card-head { font-weight: 800; border-bottom: 1px solid #e2e8f0; margin-bottom: 4px; padding-bottom: 3px; color: #1e293b; }
    .items-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 9pt; }
    .items-table thead { display: table-header-group; }
    .items-table th { background: #0f172a; color: #ffffff; padding: 6px 8px; text-align: right; border: 1px solid #0f172a; }
    .items-table td { padding: 6px 8px; border: 1px solid #cbd5e1; vertical-align: top; }
    .items-table tr { break-inside: avoid; page-break-inside: avoid; }
    .col-center { text-align: center !important; }
    .col-num { text-align: left !important; }
    .tabular { font-variant-numeric: tabular-nums; }
    .mono { font-family: monospace; font-size: 8.5pt; }
    .muted { color: #64748b; font-size: 8pt; }
    .strong { font-weight: 700; }
    .bottom-grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 10px; margin-bottom: 12px; }
    .category-box { border: 1px solid #cbd5e1; padding: 8px 10px; font-size: 8.8pt; line-height: 1.55; margin-bottom: 8px; }
    .box-title { font-weight: 800; border-bottom: 1px solid #e2e8f0; margin-bottom: 5px; padding-bottom: 3px; }
    .pay-row { display: flex; justify-content: space-between; padding: 2px 0; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; }
    .terms-note, .recipient-line { margin-top: 6px; padding-top: 5px; border-top: 1px dashed #cbd5e1; font-size: 8.5pt; }
    .tafqeet-box { border: 1px solid #e2e8f0; background: #f8fafc; padding: 6px 10px; font-size: 8.8pt; }
    .totals-box { border: 1px solid #94a3b8; background: #f8fafc; padding: 8px 10px; }
    .tot-row { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid #e2e8f0; font-size: 9.2pt; }
    .tot-net { border-bottom: none; padding-top: 6px; font-size: 11.5pt; font-weight: 800; }
    .sheet-footer { display: flex; justify-content: space-between; align-items: center; border-top: 1px solid #94a3b8; padding-top: 8px; font-size: 8.5pt; }
    .foot-msg { font-weight: 700; margin-top: 4px; }
    .keep-together { break-inside: avoid; page-break-inside: avoid; }
    .copy-break { break-after: page; page-break-after: always; }
    @media print { .invoice-sheet { max-width: none; padding: 0; } }
  </style>
</head>
<body>
  ${pages}
</body>
</html>`;
}

export function renderInvoiceA4(
  invoice: Invoice,
  options: InvoicePrintRenderOptions
): string {
  return buildInvoicePrintHtml(invoice, 'a4', options);
}

export function renderInvoiceLetter(
  invoice: Invoice,
  options: InvoicePrintRenderOptions
): string {
  return buildInvoicePrintHtml(invoice, 'letter', options);
}

export function getActivePrinterType(
  settings?: Tenant['settings'] | null
): 'thermal' | 'a4' | 'letter' | 'dot_matrix' {
  if (!settings) return 'thermal';
  const printers = settings.printers;
  if (printers && typeof printers === 'object') {
    const activeId = settings.activePrinterId;
    if (activeId && printers[activeId]?.type) {
      return printers[activeId].type;
    }
    const defaultEntry = Object.values(printers).find((p) => p?.isDefault) || Object.values(printers)[0];
    if (defaultEntry?.type) return defaultEntry.type;
  }
  if (settings.defaultInvoicePaper === 'letter') return 'letter';
  if (settings.defaultInvoicePaper === 'a4' || settings.defaultPrintFormat === 'a4') return 'a4';
  return 'thermal';
}

function renderDotMatrixBodyHtml(
  invoice: Invoice,
  options: InvoicePrintRenderOptions
): string {
  const { tenant, branch, customer } = options;
  const decimals = tenant.settings?.decimals ?? 3;
  const currency = tenant.settings?.currency || 'د.ك';
  const fmtMoney = (n: number) => `${Number(n || 0).toFixed(decimals)} ${escapeHtml(currency)}`;
  const fmtNum = (n: number) => Number(n || 0).toFixed(decimals);
  const category = resolveInvoiceCategoryForSheet(invoice);

  const docTypeLabel =
    invoice.type === 'return'
      ? 'مرتجع مبيعات'
      : category === 'credit'
      ? 'فاتورة مبيعات آجلة (ذمة عميل)'
      : category === 'cash_collection'
      ? 'فاتورة نقدية تحت التحصيل'
      : 'فاتورة مبيعات نقدية (مدفوع)';

  const totalPaid = (invoice.payments || []).reduce((acc, p) => acc + Number(p.amount || 0), 0);
  const changeAmount =
    category === 'cash' && totalPaid > invoice.netTotal
      ? Number((totalPaid - invoice.netTotal).toFixed(decimals))
      : 0;
  const collectedAmount = Number(
    invoice.collectedAmount ?? (category === 'cash' ? invoice.netTotal : 0)
  );
  const remainingAmount = Math.max(0, Number((invoice.netTotal - collectedAmount).toFixed(decimals)));
  const deliveryFee = Number(invoice.deliveryFee || 0);
  const repDisplay =
    options.salesRepName ||
    invoice.salesRepName ||
    customer?.salesRepName ||
    invoice.deliveryDriverName ||
    '—';

  const includeLogo =
    typeof options.includeLogo === 'boolean'
      ? options.includeLogo
      : tenant.settings?.invoicePrintLogo ?? true;
  const rawLogoSrc = tenant.settings?.logoDataUrl || '';
  const logoSrc =
    includeLogo && (rawLogoSrc.startsWith('data:image/') || rawLogoSrc.startsWith('/'))
      ? escapeHtml(rawLogoSrc)
      : '';

  const branchLine = branch?.name ? ` - فرع: ${escapeHtml(branch.name)}` : '';
  const addressLine = escapeHtml(branch?.address || tenant.settings?.companyAddress || '');
  const phoneLine = escapeHtml(branch?.phone || tenant.settings?.companyPhone || '');
  const taxNo = escapeHtml(tenant.settings?.companyTaxNumber || '');
  const crNo = escapeHtml(tenant.settings?.companyCommercialReg || '');
  const warehouseLine = escapeHtml(invoice.warehouseName || '');
  const termsText = escapeHtml(options.termsText ?? '');
  const footerText = escapeHtml(
    options.footerText ?? tenant.settings?.receiptFooter ?? 'شكراً لتعاملكم معنا'
  );
  const companyEn = escapeHtml(tenant.settings?.companyNameEn || '');
  const companyEmail = escapeHtml(tenant.settings?.companyEmail || '');
  const arabicTafqeet = escapeHtml(
    numberToArabicTafqeet(invoice.netTotal, tenant.settings?.currency || 'د.ك', decimals)
  );
  const paymentsLine = escapeHtml(
    (invoice.payments || [])
      .map((p) => `${p.methodName}: ${fmtNum(p.amount)}`)
      .join(' + ') || (category === 'credit' ? 'آجل' : 'نقدي')
  );

  const itemRows = (invoice.items || [])
    .map(
      (item, idx) => `
      <tr>
        <td style="width:7%;text-align:center;"><strong>${idx + 1}</strong></td>
        <td style="width:45%;text-align:right;"><strong>${escapeHtml(item.productName)}</strong>${
          item.variantName ? ` (${escapeHtml(item.variantName)})` : ''
        }${item.barcode ? `<br/><span style="font-size:9.5pt;">${escapeHtml(item.barcode)}</span>` : ''}</td>
        <td style="width:12%;text-align:center;">${escapeHtml(item.unitName || 'قطعة')}</td>
        <td style="width:10%;text-align:center;"><strong>${Number(item.qty || 0)}</strong></td>
        <td style="width:13%;text-align:left;">${fmtNum(item.unitPrice)}</td>
        <td style="width:13%;text-align:left;"><strong>${fmtNum(item.lineTotal)}</strong></td>
      </tr>`
    )
    .join('');

  const categoryDetailRows =
    category === 'credit'
      ? `<tr>
          <td><strong>حالة الدفع:</strong> آجل (مستحق السداد)</td>
          <td><strong>تاريخ الاستحقاق:</strong> ${escapeHtml(invoice.dueDate || 'غير محدد')}</td>
          <td><strong>المتبقي:</strong> ${fmtMoney(remainingAmount)}</td>
        </tr>`
      : category === 'cash_collection'
      ? `<tr>
          <td><strong>المحصّل الآن:</strong> ${fmtMoney(collectedAmount)} | <strong>المتبقي:</strong> ${fmtMoney(remainingAmount)}</td>
          <td><strong>المحصّل/المندوب:</strong> ${escapeHtml(repDisplay)}</td>
          <td><strong>توقيع المستلم:</strong> _____________</td>
        </tr>`
      : `<tr>
          <td colspan="3"><strong>حالة الدفع:</strong> مدفوع بالكامل (${paymentsLine})${
            changeAmount > 0 ? ` | <strong>الباقي للعميل:</strong> ${fmtMoney(changeAmount)}` : ''
          }</td>
        </tr>`;

  const hasDeliveryStrip = Boolean(
    invoice.onlineOrderNumber || invoice.deliveryDriverName || invoice.deliveryZoneName
  );
  const deliveryStripRow = hasDeliveryStrip
    ? `<tr>
        <td><strong>طلب التوصيل:</strong> ${escapeHtml(invoice.onlineOrderNumber || '—')}</td>
        <td><strong>السائق:</strong> ${escapeHtml(invoice.deliveryDriverName || '—')}</td>
        <td><strong>المنطقة:</strong> ${escapeHtml(invoice.deliveryZoneName || '—')}</td>
      </tr>`
    : '';

  const customerBalanceCell =
    typeof options.customerBalance === 'number'
      ? ` | <strong>الرصيد:</strong> ${fmtMoney(options.customerBalance)}`
      : '';

  const notesRow =
    invoice.invoiceNotes?.trim()
      ? `<tr><td colspan="3"><strong>ملاحظات:</strong> ${escapeHtml(invoice.invoiceNotes)}</td></tr>`
      : '';

  const termsRow = termsText
    ? `<tr><td colspan="3" style="font-size:9.5pt;"><strong>الشروط والأحكام:</strong> ${termsText}</td></tr>`
    : '';

  const logoCellHtml = logoSrc
    ? `<td style="width:18%;text-align:center;vertical-align:middle;"><img src="${logoSrc}" alt="${escapeHtml(
        tenant.name
      )}" style="width:58px;height:58px;object-fit:contain;border:1.5px solid #000000;padding:2px;background:#ffffff;filter:grayscale(100%) contrast(170%);" /></td>`
    : '';

  return `
    <section class="invoice-print-letter-dotmatrix" data-invoice-paper="letter" data-dot-matrix="true">
      <table class="dm-table dm-header">
        <tbody>
          <tr>
            <td style="width:${logoSrc ? '47%' : '65%'};text-align:right;font-size:12pt;"><strong>${escapeHtml(tenant.name)}</strong>${branchLine}${
              companyEn ? `<br/><span dir="ltr" style="font-size:9.5pt;">${companyEn}</span>` : ''
            }${
              addressLine ? `<br/><span style="font-size:9.5pt;">${addressLine}</span>` : ''
            }</td>
            ${logoCellHtml}
            <td style="width:35%;text-align:left;font-size:9.5pt;" dir="ltr">${phoneLine ? `Tel: ${phoneLine}` : ''}${
              companyEmail ? `<br/>${companyEmail}` : ''
            }${
              taxNo ? `<br/>VAT: ${taxNo}` : ''
            }${crNo ? `<br/>CR: ${crNo}` : ''}</td>
          </tr>
          <tr>
            <td colspan="${logoSrc ? 2 : 1}" style="text-align:right;border-top:2px solid #000000;font-size:12pt;"><strong>${escapeHtml(docTypeLabel)}</strong></td>
            <td style="text-align:left;border-top:2px solid #000000;"><strong># ${escapeHtml(invoice.invoiceNumber)}</strong><br/>${escapeHtml(
              invoice.invoiceDate || formatDateTimeEn(invoice.createdAt)
            )}${warehouseLine ? `<br/>المخزن: ${warehouseLine}` : ''}</td>
          </tr>
        </tbody>
      </table>

      <table class="dm-table dm-meta">
        <tbody>
          <tr>
            <td style="width:45%;"><strong>العميل:</strong> ${escapeHtml(invoice.customerName || customer?.name || 'عميل نقدي')}${customerBalanceCell}</td>
            <td style="width:30%;"><strong>هاتف:</strong> <span dir="ltr">${escapeHtml(customer?.phone || '—')}</span></td>
            <td style="width:25%;"><strong>الكاشير:</strong> ${escapeHtml(invoice.userName)}</td>
          </tr>
          ${customer?.address ? `<tr><td colspan="3"><strong>العنوان:</strong> ${escapeHtml(customer.address)}</td></tr>` : ''}
          ${deliveryStripRow}
          ${categoryDetailRows}
          ${notesRow}
        </tbody>
      </table>

      <table class="dm-table dm-items">
        <thead>
          <tr>
            <th style="width:7%;text-align:center;border-bottom:2px solid #000000;">#</th>
            <th style="width:45%;text-align:right;border-bottom:2px solid #000000;">الصنف</th>
            <th style="width:12%;text-align:center;border-bottom:2px solid #000000;">الوحدة</th>
            <th style="width:10%;text-align:center;border-bottom:2px solid #000000;">الكمية</th>
            <th style="width:13%;text-align:left;border-bottom:2px solid #000000;">السعر</th>
            <th style="width:13%;text-align:left;border-bottom:2px solid #000000;">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${itemRows}
        </tbody>
      </table>

      <table class="dm-table dm-totals">
        <tbody>
          <tr>
            <td style="width:${deliveryFee > 0 ? '20%' : '25%'};"><strong>المجموع:</strong> ${fmtNum(invoice.subtotal)}</td>
            <td style="width:${deliveryFee > 0 ? '18%' : '25%'};"><strong>الخصم:</strong> ${fmtNum(invoice.discount)}</td>
            ${deliveryFee > 0 ? `<td style="width:19%;"><strong>التوصيل:</strong> ${fmtNum(deliveryFee)}</td>` : ''}
            <td style="width:${deliveryFee > 0 ? '18%' : '25%'};"><strong>الضريبة:</strong> ${fmtNum(invoice.tax)}</td>
            <td style="width:25%;text-align:left;font-size:12pt;border:2px solid #000000;"><strong>الصافي: ${fmtMoney(invoice.netTotal)}</strong></td>
          </tr>
          <tr>
            <td colspan="${deliveryFee > 0 ? 5 : 4}" style="text-align:right;"><strong>المبلغ كتابةً:</strong> ${arabicTafqeet}</td>
          </tr>
        </tbody>
      </table>

      <table class="dm-table dm-footer">
        <tbody>
          ${termsRow}
          <tr>
            <td style="width:33%;text-align:center;padding-top:10px;"><strong>البائع / أمين الصندوق</strong><br/>_______________</td>
            <td style="width:34%;text-align:center;padding-top:10px;"><strong>المندوب / المراجع</strong><br/>_______________</td>
            <td style="width:33%;text-align:center;padding-top:10px;"><strong>المستلم / الختم</strong><br/>_______________</td>
          </tr>
          <tr>
            <td style="text-align:right;">${buildDeterministicBarcodeSvg(invoice.invoiceNumber, '#000000')}</td>
            <td colspan="2" style="text-align:center;"><strong>${footerText}</strong></td>
          </tr>
        </tbody>
      </table>
    </section>
  `;
}

export function renderInvoiceLetterDotMatrix(
  invoice: Invoice,
  options: InvoicePrintRenderOptions
): string {
  const copies = Math.max(
    1,
    Math.min(10, Math.round(options.copies ?? options.tenant.settings?.invoicePrintCopies ?? 1))
  );
  const pages = Array.from({ length: copies }, () =>
    renderDotMatrixBodyHtml(invoice, options)
  ).join('<div class="copy-break"></div>');

  const marginCss = formatPageMarginCss(
    options.marginsMm || resolveEffectivePrintPreferences(options.tenant.settings).marginsMm
  );
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(invoice.invoiceNumber)} — Dot-Matrix Letter</title>
  <style>
    @page { size: letter portrait; margin: ${marginCss}; }
    * { box-sizing: border-box; box-shadow: none !important; text-shadow: none !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'Courier New', 'Lucida Console', monospace;
      font-size: 10.5pt;
      font-weight: 700;
      line-height: 1.4;
      direction: rtl;
    }
    .invoice-print-letter-dotmatrix {
      width: 188mm;
      max-width: 190mm;
      margin: 0 auto;
      padding: 4mm 0;
      background: #ffffff;
      color: #000000;
      font-family: 'Courier New', 'Lucida Console', monospace;
      font-size: 10.5pt;
      font-weight: 700;
    }
    .dm-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      margin-bottom: 5px;
      background: #ffffff;
      color: #000000;
      border: 1.5px solid #000000;
    }
    .dm-table th,
    .dm-table td {
      border: 1.5px solid #000000;
      padding: 4px 6px;
      background: #ffffff;
      color: #000000;
      font-family: 'Courier New', 'Lucida Console', monospace;
      font-size: 10.5pt;
      font-weight: 700;
      word-wrap: break-word;
    }
    .dm-table thead { display: table-header-group; }
    .dm-table tr { break-inside: avoid; page-break-inside: avoid; }
    .copy-break { break-after: page; page-break-after: always; }
    @media print {
      .invoice-print-letter-dotmatrix { max-width: 190mm; width: 100%; padding: 0; }
    }
  </style>
</head>
<body>
  ${pages}
</body>
</html>`;
}
