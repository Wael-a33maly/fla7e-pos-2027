import React from 'react';
import {
  mergeInvoicePrintTemplates,
  resolveEffectivePrintFormat,
  resolveInvoiceCategory,
  resolveInvoiceTemplateKey,
} from '../services/printTemplates';
import {
  Branch,
  Customer,
  Invoice,
  InvoicePrintFormat,
  InvoicePrintTemplateDesign,
  SalesRep,
  Tenant,
} from '../types/pos';
import { isTaxEnabled } from '../utils/accountingCore';
import { formatDateTimeEn } from '../utils/formatters';
import { numberToArabicTafqeet } from '../utils/tafqeetAr';
import { BarcodeSvg } from './BarcodeSvg';

interface InvoicePrintDocumentProps {
  invoice: Invoice;
  tenant: Tenant;
  branch?: Branch;
  customers?: Customer[];
  salesReps?: SalesRep[];
  overrideFormat?: InvoicePrintFormat;
  overrideTemplate?: InvoicePrintTemplateDesign;
}

export const InvoicePrintDocument: React.FC<InvoicePrintDocumentProps> = ({
  invoice,
  tenant,
  branch,
  customers,
  salesReps,
  overrideFormat,
  overrideTemplate,
}) => {
  const decimals = tenant.settings.decimals ?? 3;
  const currency = tenant.settings.currency || 'د.ك';
  const fmtMoney = (val: number) => `${Number(val || 0).toFixed(decimals)} ${currency}`;

  const category = resolveInvoiceCategory(invoice);
  const effectiveFormat = resolveEffectivePrintFormat(
    tenant.settings,
    category,
    overrideFormat ?? invoice.printFormat
  );
  const templateKey = resolveInvoiceTemplateKey(category, effectiveFormat);
  const templates = mergeInvoicePrintTemplates(tenant.settings.invoicePrintTemplates);
  const tpl = overrideTemplate || templates[templateKey];

  const isThermal = tpl.paperType === 'thermal' || effectiveFormat === 'thermal';
  const accent = tpl.accentColor || '#0F766E';

  const customerRecord = invoice.customerId
    ? customers?.find((c) => c.id === invoice.customerId)
    : undefined;
  const resolvedRepId = invoice.salesRepId || customerRecord?.salesRepId;
  const resolvedRepRecord = resolvedRepId
    ? salesReps?.find((r) => r.id === resolvedRepId)
    : undefined;
  const salesRepDisplay =
    invoice.salesRepName ||
    resolvedRepRecord?.name ||
    customerRecord?.salesRepName ||
    '—';

  const customerAccountNo = customerRecord?.accountNumber || '—';
  const customerAddress = customerRecord?.address || '—';

  const paymentMethodDisplay =
    invoice.payments && invoice.payments.length > 0
      ? invoice.payments.map((p) => p.methodName).join(' + ')
      : category === 'credit'
      ? 'آجل'
      : category === 'cash_under_collection'
      ? 'نقدية تحت التحصيل'
      : 'نقدي';

  const qrPayload = JSON.stringify({
    company: tenant.name,
    taxNo: tenant.settings.companyTaxNumber || undefined,
    invoiceNo: invoice.invoiceNumber,
    type: category,
    date: invoice.createdAt,
    total: Number(invoice.netTotal.toFixed(decimals)),
    currency,
  });

  if (isThermal) {
    const widthClass = tenant.settings.receiptWidth === '58mm' ? 'max-w-[260px]' : 'max-w-[340px]';
    return (
      <div
        dir="rtl"
        className={`mx-auto w-full ${widthClass} bg-white text-slate-900 p-3.5 text-xs space-y-2.5 border border-slate-200 rounded-lg print:border-0 print:rounded-none print:p-0`}
      >
        <div className="text-center space-y-1 border-b border-dashed border-slate-300 pb-2.5">
          {tpl.showLogo && tenant.settings.logoDataUrl && (
            <div className="flex justify-center pb-1">
              <img src={tenant.settings.logoDataUrl} alt={tenant.name} className="h-12 w-12 object-contain" />
            </div>
          )}
          <div className="text-sm font-bold text-slate-900">{tenant.name}</div>
          {tenant.settings.receiptHeader && (
            <div className="text-[11px] text-slate-600">{tenant.settings.receiptHeader}</div>
          )}
          {tpl.showBranchInfo && branch && (
            <div className="text-[11px] text-slate-600">
              {branch.name}
              {branch.phone ? ` · ${branch.phone}` : ''}
            </div>
          )}
          {tpl.showBranchInfo && tenant.settings.companyAddress && (
            <div className="text-[10px] text-slate-500">{tenant.settings.companyAddress}</div>
          )}
          {(tpl.showTaxNumber && tenant.settings.companyTaxNumber) ||
          (tpl.showCommercialReg && tenant.settings.companyCommercialReg) ? (
            <div className="text-[10px] text-slate-500 font-mono-tabular space-x-reverse space-x-2">
              {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
                <span>ضريبي: {tenant.settings.companyTaxNumber}</span>
              )}
              {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
                <span>سجل: {tenant.settings.companyCommercialReg}</span>
              )}
            </div>
          ) : null}
          <div
            className="text-xs font-bold pt-1 border-t border-dotted border-slate-300 mt-1"
            style={{ color: accent }}
          >
            {invoice.type === 'return' ? `مرتجع — ${tpl.title}` : tpl.title}
          </div>
          {tpl.subtitle && <div className="text-[10px] text-slate-500">{tpl.subtitle}</div>}
        </div>

        <div className="grid grid-cols-2 gap-1 text-[11px]">
          <div>
            رقم الفاتورة: <strong className="font-mono-tabular">{invoice.invoiceNumber}</strong>
          </div>
          <div className="text-left">
            الحالة:{' '}
            <strong>
              {invoice.createdOffline
                ? invoice.syncStatus === 'synced'
                  ? 'أوفلاين (تمت المزامنة)'
                  : 'أوفلاين (معلّق)'
                : 'أونلاين'}
            </strong>
          </div>
          {invoice.offlineInvoiceNumber && invoice.offlineInvoiceNumber !== invoice.invoiceNumber && (
            <div className="col-span-2 text-amber-700 font-semibold">
              رقم الأوفلاين: <strong className="font-mono-tabular">{invoice.offlineInvoiceNumber}</strong>
            </div>
          )}
          <div>الكاشير: {invoice.userName}</div>
          <div className="text-left tabular-nums">
            {invoice.invoiceDate || formatDateTimeEn(invoice.createdAt)}
          </div>
          {invoice.parentInvoiceNumber && (
            <div className="col-span-2 text-rose-700 font-semibold">
              مرجع الفاتورة الأصلية: <strong className="font-mono-tabular">{invoice.parentInvoiceNumber}</strong>
            </div>
          )}
          {tpl.showCustomerCard && (
            <div className="col-span-2">العميل: {invoice.customerName || 'عميل نقدي'}</div>
          )}
        </div>

        <table className="w-full border-y border-dashed border-slate-300 text-[11px]">
          <thead>
            <tr className="border-b border-slate-200">
              <th className="py-1.5 text-right">الصنف</th>
              <th className="py-1.5 text-center">الكمية</th>
              <th className="py-1.5 text-left">الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((it, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="py-1.5">
                  <div>
                    {it.productName}
                    {it.variantName ? <span className="font-semibold"> ({it.variantName})</span> : null}
                  </div>
                  {tpl.showBarcodeColumn && it.barcode && (
                    <div className="text-[9px] text-slate-400 font-mono-tabular">{it.barcode}</div>
                  )}
                </td>
                <td className="py-1.5 text-center tabular-nums">
                  {it.qty}
                  {tpl.showUnitColumn && it.unitName ? ` ${it.unitName}` : ''}
                </td>
                <td className="py-1.5 text-left tabular-nums">{fmtMoney(it.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="space-y-1 text-[11px]">
          <div className="flex justify-between text-slate-600">
            <span>المجموع الفرعي:</span>
            <span className="tabular-nums">{fmtMoney(invoice.subtotal)}</span>
          </div>
          {tpl.showDiscountColumn && invoice.discount > 0 && (
            <div className="flex justify-between text-amber-700 font-semibold">
              <span>الخصم:</span>
              <span className="tabular-nums">-{fmtMoney(invoice.discount)}</span>
            </div>
          )}
          {isTaxEnabled(tenant.settings) && Math.abs(invoice.tax) > 0.0001 && (
            <div className="flex justify-between text-slate-600">
              <span>الضريبة:</span>
              <span className="tabular-nums">{fmtMoney(invoice.tax)}</span>
            </div>
          )}
          <div className="flex justify-between font-bold text-sm pt-1 border-t border-dashed border-slate-300">
            <span>الصافي:</span>
            <span className="tabular-nums">{fmtMoney(invoice.netTotal)}</span>
          </div>
          {tpl.showPaymentsBreakdown &&
            invoice.payments.map((p, idx) => (
              <div key={idx} className="flex justify-between text-slate-600">
                <span>دفع ({p.methodName}):</span>
                <span className="tabular-nums">{fmtMoney(p.amount)}</span>
              </div>
            ))}
        </div>

        {(tpl.showBarcodeFooter || tpl.showQrCode || tpl.termsText || tpl.footerText) && (
          <div className="flex flex-col items-center pt-2 border-t border-dashed border-slate-300 space-y-1.5">
            {tpl.showBarcodeFooter && (
              <BarcodeSvg value={invoice.invoiceNumber} height={34} width={1.35} fontSize={10} />
            )}
            {tpl.showQrCode && <BarcodeSvg value={qrPayload} format="QR" height={48} />}
            {tpl.termsText && (
              <p className="text-[10px] text-slate-500 text-center whitespace-pre-line">{tpl.termsText}</p>
            )}
            {(tpl.footerText || tenant.settings.receiptFooter) && (
              <p className="text-[11px] text-slate-700 font-medium text-center">
                {tpl.footerText || tenant.settings.receiptFooter}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // OFFICIAL BILINGUAL A4 INVOICE DESIGN
  // (No instructional/explanatory copy in print output)
  // =========================================================================
  const invoiceTitleAr =
    category === 'credit'
      ? 'فاتورة آجلة'
      : category === 'cash_under_collection'
      ? 'فاتورة نقدية تحت التحصيل'
      : 'فاتورة نقدية';
  const invoiceTitleEn =
    category === 'credit'
      ? 'Credit Invoice'
      : category === 'cash_under_collection'
      ? 'Cash Under Collection Invoice'
      : 'Cash Invoice';

  const fullInvoiceTitle =
    invoice.type === 'return'
      ? `مرتجع ${invoiceTitleAr} | Return ${invoiceTitleEn}`
      : `${invoiceTitleAr} | ${invoiceTitleEn}`;

  const arabicTafqeet = numberToArabicTafqeet(invoice.netTotal, currency, decimals);
  const isLetter = tenant.settings.paperSize === 'letter';
  const pageMargins = tenant.settings.printMargins;

  return (
    <div
      dir="rtl"
      className={`relative mx-auto w-full ${
        isLetter ? 'max-w-[816px]' : 'max-w-[794px]'
      } bg-white text-slate-900 border border-slate-300 rounded-xl space-y-4 overflow-hidden print:border-0 print:rounded-none print:p-0 print:max-w-none`}
      style={{
        paddingTop: pageMargins ? `${Math.max(12, pageMargins.top * 2)}px` : '24px',
        paddingRight: pageMargins ? `${Math.max(12, pageMargins.right * 2)}px` : '24px',
        paddingBottom: pageMargins ? `${Math.max(12, pageMargins.bottom * 2)}px` : '24px',
        paddingLeft: pageMargins ? `${Math.max(12, pageMargins.left * 2)}px` : '24px',
      }}
    >
      {/* Top Accent Bar */}
      <div className="absolute inset-x-0 top-0 h-1.5" style={{ backgroundColor: accent }} />

      {/* Subtle Watermark (if explicitly entered in template) */}
      {tpl.watermarkText?.trim() && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center opacity-[0.04]"
        >
          <span
            className="text-5xl sm:text-6xl font-black tracking-wide -rotate-12 whitespace-nowrap"
            style={{ color: accent }}
          >
            {tpl.watermarkText}
          </span>
        </div>
      )}

      {/* 1. Three-Column Bilingual Company Header: Arabic Right | Logo Center | English Left */}
      <div className="relative grid grid-cols-3 gap-4 items-center border-b-2 border-slate-300 pb-4 pt-1">
        {/* Right Column: Arabic Company Details */}
        <div className="text-right space-y-1 text-[11px] text-slate-700">
          <div className="text-sm sm:text-base font-extrabold text-slate-900">{tenant.name}</div>
          {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
            <div>
              <span className="text-slate-500">السجل التجاري: </span>
              <span className="font-mono-tabular font-semibold">{tenant.settings.companyCommercialReg}</span>
            </div>
          )}
          {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
            <div>
              <span className="text-slate-500">الرقم الضريبي: </span>
              <span className="font-mono-tabular font-semibold">{tenant.settings.companyTaxNumber}</span>
            </div>
          )}
          {tpl.showBranchInfo && (branch?.phone || tenant.settings.companyPhone) && (
            <div>
              <span className="text-slate-500">الهاتف: </span>
              <span dir="ltr" className="font-mono-tabular">
                {branch?.phone || tenant.settings.companyPhone}
              </span>
            </div>
          )}
          {tpl.showBranchInfo && (branch?.address || tenant.settings.companyAddress) && (
            <div>
              <span className="text-slate-500">العنوان: </span>
              <span>{branch?.address || tenant.settings.companyAddress}</span>
            </div>
          )}
          {tenant.settings.companyExtraAr && (
            <div className="whitespace-pre-line text-slate-600">{tenant.settings.companyExtraAr}</div>
          )}
        </div>

        {/* Center Column: Company Logo */}
        <div className="flex justify-center items-center">
          {tpl.showLogo && (
            <div className="w-20 h-20 rounded-xl border border-slate-200 bg-white flex items-center justify-center p-1.5 overflow-hidden">
              <img
                src={tenant.settings.logoDataUrl || '/icon.svg'}
                alt={tenant.name}
                className="w-full h-full object-contain"
              />
            </div>
          )}
        </div>

        {/* Left Column: English Company Details */}
        <div dir="ltr" className="text-left space-y-1 text-[11px] text-slate-700">
          <div className="text-sm sm:text-base font-extrabold text-slate-900">
            {tenant.settings.companyNameEn || tenant.name}
          </div>
          {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
            <div>
              <span className="text-slate-500">CR No: </span>
              <span className="font-mono-tabular font-semibold">{tenant.settings.companyCommercialReg}</span>
            </div>
          )}
          {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
            <div>
              <span className="text-slate-500">Tax No: </span>
              <span className="font-mono-tabular font-semibold">{tenant.settings.companyTaxNumber}</span>
            </div>
          )}
          {tpl.showBranchInfo && (branch?.phone || tenant.settings.companyPhone) && (
            <div>
              <span className="text-slate-500">Tel: </span>
              <span className="font-mono-tabular">{branch?.phone || tenant.settings.companyPhone}</span>
            </div>
          )}
          {tpl.showBranchInfo && (tenant.settings.companyAddressEn || tenant.settings.companyAddress) && (
            <div>
              <span className="text-slate-500">Address: </span>
              <span>{tenant.settings.companyAddressEn || tenant.settings.companyAddress}</span>
            </div>
          )}
          {tenant.settings.companyExtraEn && (
            <div className="whitespace-pre-line text-slate-600">{tenant.settings.companyExtraEn}</div>
          )}
        </div>
      </div>

      {/* 2. Centered Invoice Type Title */}
      <div className="relative text-center py-1">
        <div
          className="inline-block px-6 py-1.5 rounded-lg border text-sm sm:text-base font-extrabold tracking-tight"
          style={{
            color: accent,
            borderColor: `${accent}55`,
            backgroundColor: `${accent}0D`,
          }}
        >
          {fullInvoiceTitle}
        </div>
      </div>

      {/* 3. Same-Row Customer (Right) & Invoice Metadata (Left) */}
      <div className="relative grid grid-cols-2 gap-4 text-xs border-y border-slate-200 py-3">
        {/* Right Side: Customer Name, Account Number, Address, Sales Rep */}
        <div className="space-y-1.5 border-l border-slate-200 pl-4">
          <div className="grid grid-cols-[95px_1fr] gap-1.5 items-baseline">
            <span className="text-slate-500 font-semibold">اسم العميل:</span>
            <span className="font-bold text-slate-900">{invoice.customerName || 'عميل نقدي'}</span>

            <span className="text-slate-500 font-semibold">رقم الحساب:</span>
            <span className="font-mono-tabular font-semibold text-slate-800">{customerAccountNo}</span>

            <span className="text-slate-500 font-semibold">العنوان:</span>
            <span className="text-slate-800">{customerAddress}</span>

            <span className="text-slate-500 font-semibold">المندوب:</span>
            <span className="font-semibold text-slate-900">{salesRepDisplay}</span>
          </div>
        </div>

        {/* Left Side: Invoice Number, Invoice Date, Payment Method */}
        <div className="space-y-1.5 pr-1">
          <div className="grid grid-cols-[105px_1fr] gap-1.5 items-baseline">
            <span className="text-slate-500 font-semibold">رقم الفاتورة:</span>
            <span className="font-mono-tabular font-bold text-slate-900">{invoice.invoiceNumber}</span>

            <span className="text-slate-500 font-semibold">تاريخ الفاتورة:</span>
            <span className="tabular-nums text-slate-800">
              {invoice.invoiceDate && invoice.invoiceDate !== invoice.createdAt.slice(0, 10)
                ? invoice.invoiceDate
                : `${invoice.invoiceDate || invoice.createdAt.slice(0, 10)} · ${formatDateTimeEn(invoice.createdAt).split(' ').slice(1).join(' ')}`}
            </span>

            {invoice.parentInvoiceNumber && (
              <>
                <span className="text-slate-500 font-semibold">الفاتورة الأصلية:</span>
                <span className="font-mono-tabular font-semibold text-rose-700">{invoice.parentInvoiceNumber}</span>
              </>
            )}

            <span className="text-slate-500 font-semibold">طريقة الدفع:</span>
            <span className="font-bold" style={{ color: accent }}>
              {paymentMethodDisplay}
            </span>

            {tpl.showDueDate && invoice.dueDate && (
              <>
                <span className="text-slate-500 font-semibold">تاريخ الاستحقاق:</span>
                <span className="tabular-nums font-semibold text-slate-800">{invoice.dueDate}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 4. Seven-Column Products Table */}
      <div className="relative overflow-x-auto border border-slate-300 rounded-lg">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-slate-100 text-slate-800 border-b border-slate-300 font-bold">
              <th className="py-2.5 px-2.5 text-right border-l border-slate-200">المادة</th>
              <th className="py-2.5 px-2.5 text-center border-l border-slate-200">الرمز للمادة</th>
              <th className="py-2.5 px-2.5 text-center border-l border-slate-200">الكمية</th>
              <th className="py-2.5 px-2.5 text-center border-l border-slate-200">الوحدة</th>
              <th className="py-2.5 px-2.5 text-center border-l border-slate-200">سعر الوحدة</th>
              <th className="py-2.5 px-2.5 text-center border-l border-slate-200">الإجمالي</th>
              <th className="py-2.5 px-2.5 text-left" dir="ltr">
                الاسم الانجليزي
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {invoice.items.map((it, idx) => (
              <tr key={idx}>
                <td className="py-2 px-2.5 font-semibold text-slate-900 border-l border-slate-200">
                  {it.productName}
                  {it.variantName ? <span className="text-slate-500 font-normal"> ({it.variantName})</span> : null}
                </td>
                <td className="py-2 px-2.5 text-center font-mono-tabular text-slate-700 border-l border-slate-200">
                  {it.barcode || '—'}
                </td>
                <td className="py-2 px-2.5 text-center tabular-nums font-semibold border-l border-slate-200">
                  {it.qty}
                </td>
                <td className="py-2 px-2.5 text-center text-slate-700 border-l border-slate-200">
                  {it.unitName || 'حبة'}
                </td>
                <td className="py-2 px-2.5 text-center tabular-nums border-l border-slate-200">
                  {fmtMoney(it.unitPrice)}
                </td>
                <td className="py-2 px-2.5 text-center tabular-nums font-bold text-slate-900 border-l border-slate-200">
                  {fmtMoney(it.lineTotal)}
                </td>
                <td className="py-2 px-2.5 text-left text-slate-700" dir="ltr">
                  {it.productNameEn || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 5. Totals Footer + Arabic Tafqeet */}
      <div className="relative border border-slate-300 rounded-lg overflow-hidden text-xs">
        {(() => {
          const showA4Tax = isTaxEnabled(tenant.settings) && Math.abs(invoice.tax) > 0.0001;
          return (
            <div className={`grid grid-cols-2 ${showA4Tax ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} divide-x divide-x-reverse divide-slate-200 bg-slate-50`}>
              <div className="p-2.5 flex items-center justify-between">
                <span className="text-slate-500">المجموع الفرعي:</span>
                <span className="tabular-nums font-semibold">{fmtMoney(invoice.subtotal)}</span>
              </div>
              <div className="p-2.5 flex items-center justify-between">
                <span className="text-slate-500">الخصم:</span>
                <span className="tabular-nums font-semibold">{fmtMoney(invoice.discount)}</span>
              </div>
              {showA4Tax && (
                <div className="p-2.5 flex items-center justify-between">
                  <span className="text-slate-500">الضريبة:</span>
                  <span className="tabular-nums font-semibold">{fmtMoney(invoice.tax)}</span>
                </div>
              )}
              <div className="p-2.5 flex items-center justify-between font-extrabold" style={{ color: accent }}>
                <span>الإجمالي:</span>
                <span className="tabular-nums text-sm">{fmtMoney(invoice.netTotal)}</span>
              </div>
            </div>
          );
        })()}
        <div className="border-t border-slate-200 px-3 py-2.5 bg-white flex flex-wrap items-center gap-2">
          <span className="font-bold text-slate-700">التفقيط (المبلغ كتابةً):</span>
          <span className="font-extrabold text-slate-900">{arabicTafqeet}</span>
        </div>
      </div>

      {/* 6. Bilingual Invoice Notes (User-Entered Arabic & English) */}
      <div className="relative border border-slate-300 rounded-lg p-3 text-xs space-y-1.5">
        <div className="flex items-center justify-between font-bold text-slate-800 border-b border-slate-200 pb-1">
          <span>ملاحظات الفاتورة</span>
          <span dir="ltr">Invoice Notes</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5 text-[11px]">
          <div className="text-right text-slate-700 whitespace-pre-line min-h-[18px]">
            {invoice.invoiceNotes?.trim() || '—'}
          </div>
          <div dir="ltr" className="text-left text-slate-700 whitespace-pre-line min-h-[18px]">
            {invoice.invoiceNotesEn?.trim() || '—'}
          </div>
        </div>
      </div>

      {/* 7. Recipient & 3-Role Bilingual Signature Footer */}
      <div className="relative border-t-2 border-slate-300 pt-4 space-y-5 text-xs">
        {/* Recipient Name */}
        <div className="flex items-end gap-3">
          <div className="shrink-0">
            <div className="font-bold text-slate-900">اسم المستلم :</div>
            <div className="text-[10px] text-slate-500 font-semibold" dir="ltr">
              Recipient Name
            </div>
          </div>
          <div className="flex-1 border-b border-dashed border-slate-400 mb-1" />
        </div>

        {/* 3 Signatures on Same Line */}
        <div className="grid grid-cols-3 gap-6 text-center pt-1">
          <div className="space-y-7">
            <div>
              <div className="font-bold text-slate-900">مدير المبيعات</div>
              <div className="text-[10px] text-slate-500 font-semibold">Sales Manager</div>
            </div>
            <div className="border-b border-dashed border-slate-400 mx-4" />
          </div>

          <div className="space-y-7">
            <div>
              <div className="font-bold text-slate-900">المندوب</div>
              <div className="text-[10px] text-slate-500 font-semibold">Sales Representative</div>
            </div>
            <div className="border-b border-dashed border-slate-400 mx-4" />
          </div>

          <div className="space-y-7">
            <div>
              <div className="font-bold text-slate-900">أمين المخازن</div>
              <div className="text-[10px] text-slate-500 font-semibold">Storekeeper</div>
            </div>
            <div className="border-b border-dashed border-slate-400 mx-4" />
          </div>
        </div>
      </div>

      {/* Optional Footer Barcode / QR (without explanatory text) */}
      {(tpl.showBarcodeFooter || tpl.showQrCode) && (
        <div className="relative flex items-center justify-between pt-2 border-t border-slate-200">
          <div>
            {tpl.showBarcodeFooter && (
              <BarcodeSvg value={invoice.invoiceNumber} height={32} width={1.35} fontSize={10} />
            )}
          </div>
          <div>{tpl.showQrCode && <BarcodeSvg value={qrPayload} format="QR" height={48} />}</div>
        </div>
      )}
    </div>
  );
};
