import React from 'react';
import {
  mergeInvoicePrintTemplates,
  resolveEffectiveMargins,
  resolveEffectivePrintFormat,
  resolveEffectiveTypography,
  resolveFontFamilyCss,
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
  customerBalance?: number;
  overrideFormat?: InvoicePrintFormat;
  overridePaperSize?: 'a4' | 'letter';
  dotMatrix?: boolean;
  overrideTemplate?: InvoicePrintTemplateDesign;
  showMarginGuides?: boolean;
}

export const InvoicePrintDocument: React.FC<InvoicePrintDocumentProps> = ({
  invoice,
  tenant,
  branch,
  customers,
  salesReps,
  customerBalance: customerBalanceProp,
  overrideFormat,
  overridePaperSize,
  dotMatrix = false,
  overrideTemplate,
  showMarginGuides = false,
}) => {
  const decimals = tenant.settings.decimals ?? 3;
  const currency = tenant.settings.currency || 'د.ك';
  const fmtMoney = (val: number) => `${Number(val || 0).toFixed(decimals)} ${currency}`;
  const fmtNum = (val: number) => Number(val || 0).toFixed(decimals);

  const category = resolveInvoiceCategory(invoice);
  const effectiveFormat = resolveEffectivePrintFormat(
    tenant.settings,
    category,
    overrideFormat ?? invoice.printFormat
  );
  const templateKey = resolveInvoiceTemplateKey(category, effectiveFormat, invoice.type);
  const templates = mergeInvoicePrintTemplates(tenant.settings.invoicePrintTemplates);
  const tpl = overrideTemplate || templates[templateKey];

  const isThermal = tpl.paperType === 'thermal' || effectiveFormat === 'thermal';
  const receiptWidth = tenant.settings.receiptWidth === '58mm' ? '58mm' : '80mm';
  const is58mm = isThermal && receiptWidth === '58mm';
  const paperSize =
    overridePaperSize === 'letter'
      ? 'letter'
      : overridePaperSize === 'a4'
      ? 'A4'
      : tenant.settings.paperSize === 'letter'
      ? 'letter'
      : 'A4';
  const isLetter = paperSize === 'letter';

  const accent = tpl.accentColor || '#0f2942';
  const effMargins = resolveEffectiveMargins(tenant.settings, tpl);
  const typo = resolveEffectiveTypography(tpl);
  const fontFamilyCss = resolveFontFamilyCss(typo.fontFamily);
  const showEnglish = tpl.showEnglishFields ?? !isThermal;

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
  const customerPhone = customerRecord?.phone || '—';
  const customerBalance =
    typeof customerBalanceProp === 'number'
      ? customerBalanceProp
      : customerRecord
      ? customerRecord.openingBalanceMode === 'installments' &&
        customerRecord.openingBalanceInstallments?.length
        ? customerRecord.openingBalanceInstallments.reduce(
            (sum, row) => sum + Number(row.amount || 0),
            0
          )
        : Number(customerRecord.openingBalance ?? 0)
      : undefined;

  const paymentMethodDisplay =
    invoice.payments && invoice.payments.length > 0
      ? invoice.payments.map((p) => p.methodName).join(' + ')
      : category === 'credit'
      ? 'آجل'
      : category === 'cash_under_collection'
      ? 'نقدية تحت التحصيل'
      : 'نقدي';

  const collectedAmount = Number(
    invoice.collectedAmount ?? (category === 'cash' ? invoice.netTotal : 0)
  );
  const remainingAmount = Math.max(0, Number((invoice.netTotal - collectedAmount).toFixed(decimals)));

  const collectionStatusLabel =
    invoice.driverCustodyPending
      ? 'مكتملة — عهدة سائق قيد التسوية'
      : invoice.collectionStatus === 'collected' || remainingAmount <= 0.0001
      ? 'محصّلة بالكامل'
      : invoice.collectionStatus === 'partial' || collectedAmount > 0.0001
      ? 'محصّلة جزئياً'
      : category === 'credit'
      ? 'آجل — مستحق السداد'
      : 'قيد التحصيل النقدي';

  const isReturn = invoice.type === 'return';
  const hasDeliveryInfo = Boolean(
    invoice.isOnlineOrder ||
      invoice.onlineOrderNumber ||
      invoice.deliveryDriverName ||
      invoice.deliveryZoneName ||
      (invoice.deliveryFee ?? 0) > 0
  );

  const defaultArTitle = isReturn
    ? 'إشعار مرتجع مبيعات'
    : category === 'credit'
    ? 'فاتورة مبيعات آجلة'
    : category === 'cash_under_collection'
    ? 'فاتورة نقدية تحت التحصيل'
    : 'فاتورة مبيعات نقدية';

  const defaultEnTitle = isReturn
    ? 'SALES RETURN / CREDIT NOTE'
    : category === 'credit'
    ? 'CREDIT SALES INVOICE'
    : category === 'cash_under_collection'
    ? 'CASH UNDER COLLECTION INVOICE'
    : 'CASH SALES INVOICE';

  const resolvedArTitle = (() => {
    const raw = (tpl.title || defaultArTitle).trim();
    if (isReturn && !raw.includes('مرتجع')) {
      return `مرتجع — ${raw}`;
    }
    return raw;
  })();

  const resolvedEnTitle = (tpl.subtitle || defaultEnTitle).trim();

  const showTaxRow =
    (tpl.showTaxBreakdown ?? true) &&
    isTaxEnabled(tenant.settings) &&
    Math.abs(invoice.tax) > 0.0001;
  const showDeliveryFeeRow = Math.abs(Number(invoice.deliveryFee || 0)) > 0.0001;
  const showDiscountRow = (tpl.showDiscountColumn ?? true) && Math.abs(invoice.discount) > 0.0001;

  const qrPayload = JSON.stringify({
    company: tenant.name,
    taxNo: tenant.settings.companyTaxNumber || undefined,
    invoiceNo: invoice.invoiceNumber,
    kind: invoice.type,
    category,
    date: invoice.createdAt,
    total: Number(invoice.netTotal.toFixed(decimals)),
    currency,
  });

  const arabicTafqeet = numberToArabicTafqeet(invoice.netTotal, currency, decimals);

  // Scoped print CSS matching selected paper size (A4 / Letter / 80mm / 58mm) and margins
  const printStyleCss = isThermal
    ? `@media print {
        @page invoice-thermal-page {
          size: ${receiptWidth} auto;
          margin: 0mm;
        }
        .invoice-print-thermal {
          page: invoice-thermal-page;
          width: ${receiptWidth} !important;
          max-width: ${receiptWidth} !important;
          min-height: 0 !important;
          height: auto !important;
          overflow: visible !important;
          padding: ${effMargins.top}mm ${effMargins.right}mm ${effMargins.bottom}mm ${effMargins.left}mm !important;
          margin: 0 auto !important;
          border: none !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
      }`
    : `@media print {
        @page invoice-sheet-page {
          size: ${paperSize} portrait;
          margin: ${effMargins.top}mm ${effMargins.right}mm ${effMargins.bottom}mm ${effMargins.left}mm;
        }
        .invoice-print-a4,
        .invoice-print-letter {
          page: invoice-sheet-page;
          width: 100% !important;
          max-width: none !important;
          min-width: 0 !important;
          min-height: 0 !important;
          height: auto !important;
          overflow: visible !important;
          padding: 0 !important;
          margin: 0 !important;
          border: none !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
      }`;

  // =========================================================================
  // 1. THERMAL RECEIPT RENDERER (Calibrated cleanly for 80mm & 58mm)
  // =========================================================================
  if (isThermal) {
    const rowPadY = is58mm ? Math.max(1.5, typo.tableCellPaddingY - 0.5) : typo.tableCellPaddingY;
    const tHeaderFs = is58mm ? Math.max(7.5, typo.tableHeaderFontSize - 1) : typo.tableHeaderFontSize;
    const tBodyFs = is58mm ? Math.max(7.5, typo.tableBodyFontSize - 1) : typo.tableBodyFontSize;
    const tMetaFs = is58mm ? Math.max(7.5, typo.metaFontSize - 1) : typo.metaFontSize;
    const tHeaderBoxFs = is58mm ? Math.max(8, typo.headerFontSize - 1) : typo.headerFontSize;

    return (
      <div
        dir="rtl"
        data-invoice-paper={`thermal-${receiptWidth}`}
        data-eff-margins={JSON.stringify(effMargins)}
        className="invoice-print-thermal relative mx-auto w-full bg-white text-[#0f172a] border border-[#cbd5e1] shadow-[0_4px_20px_-6px_rgba(15,23,42,0.22)] print:border-0 print:shadow-none"
        style={{
          fontFamily: fontFamilyCss,
          width: receiptWidth,
          maxWidth: receiptWidth,
          paddingTop: `${effMargins.top}mm`,
          paddingRight: `${effMargins.right}mm`,
          paddingBottom: `${effMargins.bottom}mm`,
          paddingLeft: `${effMargins.left}mm`,
          boxSizing: 'border-box',
        }}
      >
        <style>{printStyleCss}</style>

        {/* Top Accent Line */}
        <div className="absolute inset-x-0 top-0 h-[3px]" style={{ backgroundColor: accent }} />

        {showMarginGuides && (
          <div
            aria-hidden="true"
            className="no-print pointer-events-none absolute border border-dashed border-teal-500/75"
            style={{
              top: `${effMargins.top}mm`,
              right: `${effMargins.right}mm`,
              bottom: `${effMargins.bottom}mm`,
              left: `${effMargins.left}mm`,
            }}
          />
        )}

        <div className="space-y-1.5">
          {/* A. Header: Logo Right + Arabic-Only Company Details Right-Aligned (No Duplication) */}
          {(() => {
            const thermalBranchName = tpl.showBranchInfo ? branch?.name?.trim() || '' : '';
            const thermalAddress = tpl.showBranchInfo
              ? (branch?.address || tenant.settings.companyAddress || '').trim()
              : '';
            const thermalBranchLine = [
              thermalBranchName && !thermalAddress.includes(thermalBranchName)
                ? `الفرع: ${thermalBranchName}`
                : '',
              thermalAddress,
            ]
              .filter(Boolean)
              .join(' — ');
            const thermalPhone = tpl.showBranchInfo
              ? (branch?.phone || tenant.settings.companyPhone || '').trim()
              : '';
            const thermalEmail = tpl.showBranchInfo
              ? (tenant.settings.companyEmail || '').trim()
              : '';

            const seenLines = new Set<string>(
              [tenant.name, thermalBranchName, thermalAddress, thermalPhone, thermalEmail]
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean)
            );
            const extraArLines: string[] = [];
            for (const candidate of [tenant.settings.companyExtraAr, tenant.settings.receiptHeader]) {
              const trimmed = (candidate || '').trim();
              if (trimmed && !seenLines.has(trimmed.toLowerCase())) {
                seenLines.add(trimmed.toLowerCase());
                extraArLines.push(trimmed);
              }
            }

            return (
              <div
                className="flex items-stretch gap-2 border-b-2 pb-1.5"
                style={{ borderColor: accent, fontSize: `${tHeaderBoxFs}px` }}
              >
                {tpl.showLogo && (
                  <div className="shrink-0 self-stretch flex items-center justify-center">
                    <div
                      className={`relative border border-[#cbd5e1] bg-white overflow-hidden h-full ${
                        is58mm ? 'w-11 min-h-[44px]' : 'w-14 min-h-[54px]'
                      }`}
                    >
                      <img
                        src={tenant.settings.logoDataUrl || '/icon.svg'}
                        alt={tenant.name}
                        className="absolute inset-0.5 w-[calc(100%-4px)] h-[calc(100%-4px)] object-contain"
                      />
                    </div>
                  </div>
                )}

                <div className="flex-1 min-w-0 text-right flex flex-col justify-center space-y-0.5 leading-tight">
                  <div
                    className="font-extrabold leading-tight break-words"
                    style={{ fontSize: `${tHeaderBoxFs + 2}px`, color: accent }}
                  >
                    {tenant.name}
                  </div>

                  {thermalBranchLine && (
                    <div
                      className="text-[#334155] font-medium break-words"
                      style={{ fontSize: `${Math.max(7.5, tHeaderBoxFs - 0.8)}px` }}
                    >
                      {thermalBranchLine}
                    </div>
                  )}

                  {(thermalPhone || thermalEmail) && (
                    <div
                      className="text-[#475569] flex flex-wrap items-center justify-start gap-x-2 gap-y-0.5"
                      style={{ fontSize: `${Math.max(7.5, tHeaderBoxFs - 1)}px` }}
                    >
                      {thermalPhone && (
                        <span>
                          هاتف:{' '}
                          <span dir="ltr" className="font-mono-tabular font-semibold text-[#0f172a]">
                            {thermalPhone}
                          </span>
                        </span>
                      )}
                      {thermalEmail && (
                        <span dir="ltr" className="text-[#1e293b] break-all">
                          {thermalEmail}
                        </span>
                      )}
                    </div>
                  )}

                  {((tpl.showTaxNumber && tenant.settings.companyTaxNumber) ||
                    (tpl.showCommercialReg && tenant.settings.companyCommercialReg)) && (
                    <div
                      className="text-[#475569] font-mono-tabular flex flex-wrap items-center justify-start gap-x-2"
                      style={{ fontSize: `${Math.max(7, tHeaderBoxFs - 1.2)}px` }}
                    >
                      {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
                        <span>ضريبي: {tenant.settings.companyTaxNumber}</span>
                      )}
                      {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
                        <span>س.ت: {tenant.settings.companyCommercialReg}</span>
                      )}
                    </div>
                  )}

                  {extraArLines.map((line, idx) => (
                    <div
                      key={idx}
                      className="text-[#334155] whitespace-pre-line break-words"
                      style={{ fontSize: `${Math.max(7.5, tHeaderBoxFs - 1)}px` }}
                    >
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* B. Document Type Strip */}
          <div
            className="border border-[#94a3b8] px-1.5 py-1 text-center"
            style={{ backgroundColor: `${accent}0D` }}
          >
            <div
              className="font-extrabold leading-tight"
              style={{ color: accent, fontSize: `${is58mm ? Math.max(9.5, typo.titleFontSize - 1.5) : typo.titleFontSize}px` }}
            >
              {resolvedArTitle}
            </div>
            {resolvedEnTitle && (
              <div
                dir="ltr"
                className="font-bold tracking-wider uppercase text-[#475569] leading-tight"
                style={{ fontSize: `${Math.max(7, typo.titleFontSize - 4)}px` }}
              >
                {resolvedEnTitle}
              </div>
            )}
          </div>

          {tpl.headerNote?.trim() && (
            <div
              className="border px-1.5 py-0.5 text-center font-semibold leading-snug"
              style={{
                borderColor: `${accent}50`,
                backgroundColor: `${accent}08`,
                color: accent,
                fontSize: `${tMetaFs}px`,
              }}
            >
              {tpl.headerNote}
            </div>
          )}

          {/* C. Structured Customer & Invoice Metadata Grid */}
          <table
            className="w-full border-collapse border border-[#94a3b8] leading-tight"
            style={{ fontSize: `${tMetaFs}px` }}
          >
            <tbody>
              <tr className="border-b border-[#cbd5e1]">
                <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                  رقم الفاتورة
                </td>
                <td className="px-1.5 py-0.5 font-mono-tabular font-bold text-[#0f172a]" dir="ltr">
                  {invoice.invoiceNumber}
                </td>
              </tr>
              <tr className="border-b border-[#cbd5e1]">
                <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                  التاريخ
                </td>
                <td className="px-1.5 py-0.5 tabular-nums text-[#0f172a]" dir="ltr">
                  {invoice.invoiceDate || formatDateTimeEn(invoice.createdAt)}
                </td>
              </tr>
              {tpl.showCustomerCard && (
                <tr className="border-b border-[#cbd5e1]">
                  <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                    العميل
                  </td>
                  <td className="px-1.5 py-0.5 font-bold text-[#0f172a]">
                    {invoice.customerName || 'عميل نقدي'}
                    {(tpl.showCustomerPhone ?? true) && customerPhone !== '—' && (
                      <span dir="ltr" className="block font-normal font-mono-tabular text-[#475569]">
                        {customerPhone}
                      </span>
                    )}
                  </td>
                </tr>
              )}
              {(tpl.showCashierName ?? true) && (
                <tr className="border-b border-[#cbd5e1]">
                  <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                    الكاشير / الدفع
                  </td>
                  <td className="px-1.5 py-0.5 text-[#0f172a]">
                    {invoice.userName} · <strong style={{ color: accent }}>{paymentMethodDisplay}</strong>
                  </td>
                </tr>
              )}
              {isReturn && invoice.parentInvoiceNumber && (
                <tr className="border-b border-[#cbd5e1] bg-rose-50">
                  <td className="px-1.5 py-0.5 font-bold text-rose-800 border-l border-[#cbd5e1] whitespace-nowrap">
                    أصل الفاتورة
                  </td>
                  <td className="px-1.5 py-0.5 font-mono-tabular font-bold text-rose-800">
                    {invoice.parentInvoiceNumber}
                  </td>
                </tr>
              )}
              {(tpl.showDeliveryInfo ?? true) && hasDeliveryInfo && (
                <tr>
                  <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                    التوصيل
                  </td>
                  <td className="px-1.5 py-0.5 text-[#0f172a]">
                    {[
                      invoice.onlineOrderNumber ? `#${invoice.onlineOrderNumber}` : '',
                      invoice.deliveryDriverName || '',
                      invoice.deliveryZoneName || '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {/* D. Compact Thermal Products Table */}
          <table className="invoice-print-table w-full border-collapse border border-[#94a3b8]">
            <thead>
              <tr
                className="text-white"
                style={{ backgroundColor: accent, fontSize: `${tHeaderFs}px` }}
              >
                {!is58mm && tpl.showLineNumberColumn && (
                  <th className="py-1 px-1 text-center border-l border-white/20 whitespace-nowrap w-5">#</th>
                )}
                <th className="py-1 px-1 text-right border-l border-white/20">الصنف</th>
                <th className="py-1 px-1 text-center border-l border-white/20 whitespace-nowrap">
                  {is58mm ? 'ك' : 'الكمية'}
                </th>
                {(tpl.showUnitPriceColumn ?? true) && !is58mm && (
                  <th className="py-1 px-1 text-left border-l border-white/20 whitespace-nowrap">السعر</th>
                )}
                <th className="py-1 px-1 text-left whitespace-nowrap">الإجمالي</th>
              </tr>
            </thead>
            <tbody style={{ fontSize: `${tBodyFs}px` }}>
              {invoice.items.map((it, i) => (
                <tr
                  key={i}
                  className={`border-b border-[#cbd5e1] ${i % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'}`}
                >
                  {!is58mm && tpl.showLineNumberColumn && (
                    <td
                      className="px-1 text-center tabular-nums text-[#64748b] border-l border-[#e2e8f0] whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {i + 1}
                    </td>
                  )}
                  <td
                    className={`px-1 border-l border-[#e2e8f0] leading-tight ${
                      typo.tableBoldItems ? 'font-bold' : 'font-semibold'
                    }`}
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    <div className="text-[#0f172a]">
                      {it.productName}
                      {it.variantName ? <span className="font-normal text-[#475569]"> ({it.variantName})</span> : null}
                    </div>
                    {is58mm && (tpl.showUnitPriceColumn ?? true) && (
                      <div className="text-[#64748b] font-normal tabular-nums" style={{ fontSize: `${Math.max(7, tBodyFs - 1)}px` }}>
                        سعر: {fmtNum(it.unitPrice)}
                      </div>
                    )}
                    {tpl.showBarcodeColumn && it.barcode && (
                      <div className="font-mono-tabular font-normal text-[#64748b]" style={{ fontSize: `${Math.max(7, tBodyFs - 1.5)}px` }}>
                        {it.barcode}
                      </div>
                    )}
                  </td>
                  <td
                    className="px-1 text-center tabular-nums border-l border-[#e2e8f0] whitespace-nowrap"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    {it.qty}
                    {tpl.showUnitColumn && it.unitName ? (
                      <span className="text-[#475569] mr-0.5">{it.unitName}</span>
                    ) : null}
                  </td>
                  {(tpl.showUnitPriceColumn ?? true) && !is58mm && (
                    <td
                      className="px-1 text-left tabular-nums border-l border-[#e2e8f0] whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {fmtNum(it.unitPrice)}
                    </td>
                  )}
                  <td
                    className="px-1 text-left tabular-nums font-bold text-[#0f172a] whitespace-nowrap"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    {fmtNum(it.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* E. Totals & Payments Box */}
          <div
            className="border border-[#94a3b8] bg-[#f8fafc] px-1.5 py-1 space-y-0.5 invoice-keep-together"
            style={{ fontSize: `${is58mm ? Math.max(8, typo.totalsFontSize - 1) : typo.totalsFontSize}px` }}
          >
            <div className="flex justify-between text-[#475569]">
              <span>المجموع الفرعي:</span>
              <span className="tabular-nums font-semibold text-[#0f172a]">{fmtMoney(invoice.subtotal)}</span>
            </div>
            {showDiscountRow && (
              <div className="flex justify-between text-[#92400e] font-semibold">
                <span>الخصم:</span>
                <span className="tabular-nums">-{fmtMoney(invoice.discount)}</span>
              </div>
            )}
            {showDeliveryFeeRow && (
              <div className="flex justify-between text-[#334155]">
                <span>رسوم التوصيل:</span>
                <span className="tabular-nums font-semibold">{fmtMoney(invoice.deliveryFee || 0)}</span>
              </div>
            )}
            {showTaxRow && (
              <div className="flex justify-between text-[#475569]">
                <span>الضريبة:</span>
                <span className="tabular-nums font-semibold">{fmtMoney(invoice.tax)}</span>
              </div>
            )}
            <div
              className="flex justify-between font-black pt-1 border-t border-[#94a3b8]"
              style={{
                color: accent,
                fontSize: `${(is58mm ? typo.totalsFontSize : typo.totalsFontSize + 1.5)}px`,
              }}
            >
              <span>الصافي:</span>
              <span className="tabular-nums">{fmtMoney(invoice.netTotal)}</span>
            </div>

            {tpl.showPaymentsBreakdown &&
              invoice.payments.map((p, idx) => (
                <div
                  key={idx}
                  className="flex justify-between text-[#475569] border-t border-dotted border-[#cbd5e1] pt-0.5"
                  style={{ fontSize: `${Math.max(7.5, typo.totalsFontSize - 1)}px` }}
                >
                  <span>{isReturn ? `استرداد (${p.methodName}):` : `دفع (${p.methodName}):`}</span>
                  <span className="tabular-nums font-semibold">{fmtMoney(p.amount)}</span>
                </div>
              ))}

            {tpl.showTafqeet && (
              <div
                className="border-t border-[#cbd5e1] pt-0.5 text-[#0f172a] font-bold leading-snug"
                style={{ fontSize: `${Math.max(7.5, typo.totalsFontSize - 1.5)}px` }}
              >
                {arabicTafqeet}
              </div>
            )}
          </div>

          {/* F. Thermal Footer */}
          {(tpl.showBarcodeFooter ||
            tpl.showQrCode ||
            tpl.termsText ||
            tpl.footerText ||
            tenant.settings.receiptFooter ||
            tpl.showSignatures) && (
            <div
              className="flex flex-col items-center pt-1.5 border-t border-[#94a3b8] space-y-1 invoice-keep-together text-center"
              style={{ fontSize: `${is58mm ? Math.max(7.5, typo.footerFontSize - 0.5) : typo.footerFontSize}px` }}
            >
              {tpl.showSignatures && (
                <div className="grid grid-cols-2 gap-2 w-full pb-1">
                  <div>
                    <div className="font-bold text-[#334155]">{tpl.signatureRightLabel || 'أمين الصندوق'}</div>
                    <div className="border-b border-dashed border-[#94a3b8] mt-4" />
                  </div>
                  <div>
                    <div className="font-bold text-[#334155]">{tpl.signatureLeftLabel || 'المستلم'}</div>
                    <div className="border-b border-dashed border-[#94a3b8] mt-4" />
                  </div>
                </div>
              )}
              {tpl.showBarcodeFooter && (
                <BarcodeSvg value={invoice.invoiceNumber} height={is58mm ? 26 : 32} width={is58mm ? 1.0 : 1.25} fontSize={9} />
              )}
              {tpl.showQrCode && <BarcodeSvg value={qrPayload} format="QR" height={is58mm ? 40 : 48} />}
              {tpl.termsText && (
                <p className="text-[#475569] whitespace-pre-line leading-snug">{tpl.termsText}</p>
              )}
              {(tpl.footerText || tenant.settings.receiptFooter) && (
                <p className="font-bold text-[#0f172a]">{tpl.footerText || tenant.settings.receiptFooter}</p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 1B. DOT-MATRIX LETTER PRINTER RENDERER (Monochrome #000/#fff, Fixed Tables, <= 190mm)
  // =========================================================================
  if (!isThermal && isLetter && dotMatrix) {
    const docStatusLabel = isReturn
      ? 'مرتجع مبيعات'
      : category === 'credit'
      ? 'فاتورة مبيعات آجلة (ذمة عميل)'
      : category === 'cash_under_collection'
      ? 'فاتورة نقدية تحت التحصيل'
      : 'فاتورة مبيعات نقدية (مدفوع)';

    return (
      <div
        dir="rtl"
        data-invoice-paper="letter"
        data-dot-matrix="true"
        data-eff-margins={JSON.stringify(effMargins)}
        className="invoice-print-letter-dotmatrix mx-auto bg-white text-black p-2"
        style={{
          fontFamily: '"Courier New", "Lucida Console", monospace',
          fontSize: '10.5pt',
          lineHeight: 1.35,
          maxWidth: '190mm',
          width: '188mm',
          backgroundColor: '#ffffff',
          color: '#000000',
          boxSizing: 'border-box',
        }}
      >
        <style>{`@media print { @page dotmatrix-letter { size: letter portrait; margin: 10mm; } .invoice-print-letter-dotmatrix { page: dotmatrix-letter; max-width: 190mm !important; width: 100% !important; margin: 0 auto !important; } }`}</style>
        <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed' }}>
          <tbody>
            <tr>
              <td className="border border-black px-1.5 py-1 text-right font-bold" style={{ width: '65%' }}>
                {tenant.name}
                {branch?.name ? ` - فرع: ${branch.name}` : ''}
              </td>
              <td className="border border-black px-1.5 py-1 text-left" dir="ltr" style={{ width: '35%' }}>
                {branch?.phone || tenant.settings.companyPhone || ''}
                {tenant.settings.companyTaxNumber ? ` | VAT: ${tenant.settings.companyTaxNumber}` : ''}
              </td>
            </tr>
            <tr>
              <td className="border border-black px-1.5 py-1 text-right font-bold">{docStatusLabel}</td>
              <td className="border border-black px-1.5 py-1 text-left font-bold" dir="ltr">
                # {invoice.invoiceNumber} · {invoice.invoiceDate || formatDateTimeEn(invoice.createdAt)}
              </td>
            </tr>
          </tbody>
        </table>

        <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed' }}>
          <tbody>
            <tr>
              <td className="border border-black px-1.5 py-1" style={{ width: '45%' }}>
                <strong>العميل:</strong> {invoice.customerName || 'عميل نقدي'}
              </td>
              <td className="border border-black px-1.5 py-1" style={{ width: '30%' }}>
                <strong>هاتف:</strong> <span dir="ltr">{customerPhone}</span>
              </td>
              <td className="border border-black px-1.5 py-1" style={{ width: '25%' }}>
                <strong>الكاشير:</strong> {invoice.userName}
              </td>
            </tr>
            {category === 'credit' ? (
              <tr>
                <td className="border border-black px-1.5 py-1"><strong>الحالة:</strong> آجل مستحق</td>
                <td className="border border-black px-1.5 py-1"><strong>الاستحقاق:</strong> {invoice.dueDate || '—'}</td>
                <td className="border border-black px-1.5 py-1"><strong>المتبقي:</strong> {fmtMoney(remainingAmount)}</td>
              </tr>
            ) : category === 'cash_under_collection' ? (
              <tr>
                <td className="border border-black px-1.5 py-1"><strong>المحصّل:</strong> {fmtMoney(collectedAmount)} / {fmtMoney(remainingAmount)}</td>
                <td className="border border-black px-1.5 py-1"><strong>المحصّل/المندوب:</strong> {salesRepDisplay}</td>
                <td className="border border-black px-1.5 py-1"><strong>توقيع المستلم:</strong> ________</td>
              </tr>
            ) : (
              <tr>
                <td colSpan={3} className="border border-black px-1.5 py-1">
                  <strong>السداد:</strong> مدفوع ({paymentMethodDisplay})
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <table className="w-full border-collapse mb-1.5 invoice-print-table" style={{ tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th className="border border-black px-1.5 py-1 text-center" style={{ width: '7%' }}>#</th>
              <th className="border border-black px-1.5 py-1 text-right" style={{ width: '45%' }}>الصنف</th>
              <th className="border border-black px-1.5 py-1 text-center" style={{ width: '12%' }}>الوحدة</th>
              <th className="border border-black px-1.5 py-1 text-center" style={{ width: '10%' }}>الكمية</th>
              <th className="border border-black px-1.5 py-1 text-left" style={{ width: '13%' }}>السعر</th>
              <th className="border border-black px-1.5 py-1 text-left" style={{ width: '13%' }}>الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((it, idx) => (
              <tr key={idx}>
                <td className="border border-black px-1.5 py-1 text-center">{idx + 1}</td>
                <td className="border border-black px-1.5 py-1 text-right">
                  {it.productName}
                  {it.variantName ? ` (${it.variantName})` : ''}
                </td>
                <td className="border border-black px-1.5 py-1 text-center">{it.unitName || 'قطعة'}</td>
                <td className="border border-black px-1.5 py-1 text-center">{it.qty}</td>
                <td className="border border-black px-1.5 py-1 text-left">{fmtNum(it.unitPrice)}</td>
                <td className="border border-black px-1.5 py-1 text-left font-bold">{fmtNum(it.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <table className="w-full border-collapse mb-1.5 invoice-keep-together" style={{ tableLayout: 'fixed' }}>
          <tbody>
            <tr>
              <td className="border border-black px-1.5 py-1" style={{ width: '25%' }}>المجموع: {fmtNum(invoice.subtotal)}</td>
              <td className="border border-black px-1.5 py-1" style={{ width: '25%' }}>الخصم: {fmtNum(invoice.discount)}</td>
              <td className="border border-black px-1.5 py-1" style={{ width: '25%' }}>الضريبة: {fmtNum(invoice.tax)}</td>
              <td className="border border-black px-1.5 py-1 text-left font-bold" style={{ width: '25%' }}>
                الصافي: {fmtMoney(invoice.netTotal)}
              </td>
            </tr>
          </tbody>
        </table>

        <table className="w-full border-collapse invoice-keep-together" style={{ tableLayout: 'fixed' }}>
          <tbody>
            <tr>
              <td className="border border-black px-1.5 py-1 text-right" style={{ width: '65%' }}>
                {tpl.footerText || tenant.settings.receiptFooter || 'شكراً لتعاملكم معنا'}
              </td>
              <td className="border border-black px-1.5 py-1 text-left" style={{ width: '35%' }}>
                التوقيع: _________________
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  // =========================================================================
  // 2. EXECUTIVE A4 / LETTER CORPORATE INVOICE
  //    (Modeled strictly after FormalAccountStatement.tsx architecture)
  // =========================================================================
  const showNotesSection = tpl.showInvoiceNotes ?? true;
  const showBarcodeCol = tpl.showBarcodeColumn;
  const showUnitCol = tpl.showUnitColumn;
  const showUnitPriceCol = tpl.showUnitPriceColumn ?? true;
  const showEnglishCol = (tpl.showEnglishNameColumn ?? true) && showEnglish;
  const showLineNumCol = tpl.showLineNumberColumn ?? true;
  const sigCount = tpl.signatureCount === 2 ? 2 : 3;
  const rowPadY = typo.tableCellPaddingY;

  const hasVisibleNotes = Boolean(invoice.invoiceNotes?.trim() || invoice.invoiceNotesEn?.trim());

  return (
    <div
      dir="rtl"
      data-invoice-paper={paperSize}
      data-eff-margins={JSON.stringify(effMargins)}
      className={`${isLetter ? 'invoice-print-letter' : 'invoice-print-a4'} relative mx-auto w-full ${
        isLetter
          ? 'max-w-[215.9mm] min-h-[279.4mm]'
          : 'max-w-[210mm] min-h-[297mm]'
      } min-w-[660px] flex flex-col bg-white text-[#0f172a] border border-[#cbd5e1] shadow-[0_6px_28px_-8px_rgba(15,23,42,0.28)] print:shadow-none print:border-0 print:max-w-none print:min-w-0 print:min-h-0 print:h-auto print:overflow-visible print:p-0`}
      style={{
        fontFamily: fontFamilyCss,
        paddingTop: `${effMargins.top}mm`,
        paddingRight: `${effMargins.right}mm`,
        paddingBottom: `${effMargins.bottom}mm`,
        paddingLeft: `${effMargins.left}mm`,
        boxSizing: 'border-box',
      }}
    >
      <style>{printStyleCss}</style>

      {/* Top Corporate Accent Bar */}
      <div className="h-[4px] shrink-0" style={{ backgroundColor: accent }} />

      {/* On-Screen Margin Guide Overlay inside Studio Preview */}
      {showMarginGuides && (
        <div
          aria-hidden="true"
          className="no-print pointer-events-none absolute border border-dashed border-teal-500/80 z-20"
          style={{
            top: `${effMargins.top}mm`,
            right: `${effMargins.right}mm`,
            bottom: `${effMargins.bottom}mm`,
            left: `${effMargins.left}mm`,
          }}
        >
          <span className="absolute -top-4 right-1 bg-teal-700 text-white text-[9px] font-mono-tabular px-1.5 py-0.5 rounded-xs">
            منطقة الطباعة ({effMargins.top}/{effMargins.right}/{effMargins.bottom}/{effMargins.left} مم · {isLetter ? 'Letter' : 'A4'})
          </span>
        </div>
      )}

      {/* Subtle Background Watermark */}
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

      <div className="relative flex-1 flex flex-col gap-2.5 pt-2">
        {/* =================================================================
            1. HEADER: Arabic Right | Full-Height Center Logo | English Left
           ================================================================= */}
        {(() => {
          const arAddress = (branch?.address || tenant.settings.companyAddress || '').trim();
          const arBranchLabel = branch?.name?.trim() || '';
          const arBranchAddressLine = [
            arBranchLabel && !arAddress.includes(arBranchLabel) ? `الفرع: ${arBranchLabel}` : '',
            arAddress,
          ]
            .filter(Boolean)
            .join(' — ');

          const enAddress = (
            tenant.settings.companyAddressEn ||
            branch?.address ||
            tenant.settings.companyAddress ||
            ''
          ).trim();
          const enBranchAddressLine = [
            arBranchLabel && !enAddress.includes(arBranchLabel) ? `Branch: ${arBranchLabel}` : '',
            enAddress,
          ]
            .filter(Boolean)
            .join(' — ');

          const phoneValue = (branch?.phone || tenant.settings.companyPhone || '').trim();
          const emailValue = (tenant.settings.companyEmail || '').trim();
          const extraArText = (tenant.settings.companyExtraAr || '').trim();
          const extraEnText = (tenant.settings.companyExtraEn || '').trim();

          if (tpl.headerLayout === 'centered') {
            return (
              <div
                className="border-b-2 pb-2.5 text-center space-y-1"
                style={{ borderColor: accent, fontSize: `${typo.headerFontSize}px` }}
              >
                {tpl.showLogo && (
                  <div className="flex justify-center">
                    <div className="w-16 h-16 border border-[#cbd5e1] bg-white p-1 flex items-center justify-center">
                      <img
                        src={tenant.settings.logoDataUrl || '/icon.svg'}
                        alt={tenant.name}
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                  </div>
                )}
                <div className="font-extrabold text-[#0f172a]" style={{ fontSize: `${typo.headerFontSize + 5.5}px`, color: accent }}>
                  {tenant.name}
                </div>
                {tenant.settings.companyNameEn && (
                  <div dir="ltr" className="font-bold text-[#334155]" style={{ fontSize: `${typo.headerFontSize + 1.5}px` }}>
                    {tenant.settings.companyNameEn}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[#475569]">
                  {tpl.showBranchInfo && arBranchAddressLine && <span>{arBranchAddressLine}</span>}
                  {tpl.showBranchInfo && phoneValue && (
                    <span dir="ltr" className="font-mono-tabular font-semibold text-[#1e293b]">
                      {phoneValue}
                    </span>
                  )}
                  {tpl.showBranchInfo && emailValue && (
                    <span dir="ltr" className="font-medium text-[#1e293b]">{emailValue}</span>
                  )}
                  {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
                    <span className="font-mono-tabular">ضريبي: {tenant.settings.companyTaxNumber}</span>
                  )}
                  {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
                    <span className="font-mono-tabular">س.ت: {tenant.settings.companyCommercialReg}</span>
                  )}
                </div>
                {extraArText && (
                  <div className="text-[#475569] whitespace-pre-line" style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.8)}px` }}>
                    {extraArText}
                  </div>
                )}
                {extraEnText && (
                  <div dir="ltr" className="text-[#475569] whitespace-pre-line" style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.8)}px` }}>
                    {extraEnText}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div
              className={`grid ${
                tpl.showLogo
                  ? 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]'
                  : 'grid-cols-2'
              } gap-3 items-stretch border-b-2 pb-2.5`}
              style={{ borderColor: accent, fontSize: `${typo.headerFontSize}px` }}
            >
              {/* Right: Arabic Company Details */}
              <div className="text-right flex flex-col justify-center gap-0.5 leading-snug text-[#334155] min-w-0">
                <div
                  className="font-extrabold tracking-tight leading-tight"
                  style={{ fontSize: `${typo.headerFontSize + 5.5}px`, color: accent }}
                >
                  {tenant.name}
                </div>
                {tpl.showBranchInfo && arBranchAddressLine && (
                  <div className="font-semibold text-[#1e293b] break-words">
                    {arBranchAddressLine}
                  </div>
                )}
                {tpl.showBranchInfo && (phoneValue || emailValue) && (
                  <div
                    className="text-[#475569] flex flex-wrap items-center gap-x-3 gap-y-0.5"
                    style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.6)}px` }}
                  >
                    {phoneValue && (
                      <span>
                        هاتف:{' '}
                        <span dir="ltr" className="tabular-nums font-semibold text-[#0f172a]">
                          {phoneValue}
                        </span>
                      </span>
                    )}
                    {emailValue && (
                      <span>
                        البريد:{' '}
                        <span dir="ltr" className="font-medium text-[#0f172a]">
                          {emailValue}
                        </span>
                      </span>
                    )}
                  </div>
                )}
                {((tpl.showCommercialReg && tenant.settings.companyCommercialReg) ||
                  (tpl.showTaxNumber && tenant.settings.companyTaxNumber)) && (
                  <div
                    className="text-[#475569] flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-tabular"
                    style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.8)}px` }}
                  >
                    {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
                      <span>س.ت: {tenant.settings.companyCommercialReg}</span>
                    )}
                    {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
                      <span>ضريبي: {tenant.settings.companyTaxNumber}</span>
                    )}
                  </div>
                )}
                {extraArText && (
                  <div
                    className="text-[#334155] whitespace-pre-line break-words"
                    style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.8)}px` }}
                  >
                    {extraArText}
                  </div>
                )}
              </div>

              {/* Center: Full-Height Company Logo */}
              {tpl.showLogo && (
                <div className="self-stretch flex items-stretch justify-center px-1">
                  <div className="relative w-24 sm:w-28 min-h-[78px] h-full border border-[#cbd5e1] bg-white p-1 shrink-0 overflow-hidden">
                    <img
                      src={tenant.settings.logoDataUrl || '/icon.svg'}
                      alt={tenant.name}
                      className="absolute inset-1 w-[calc(100%-8px)] h-[calc(100%-8px)] object-contain"
                    />
                  </div>
                </div>
              )}

              {/* Left: English Company Details */}
              <div dir="ltr" className="text-left flex flex-col justify-center gap-0.5 leading-snug text-[#334155] min-w-0">
                <div
                  className="font-extrabold tracking-tight leading-tight"
                  style={{ fontSize: `${typo.headerFontSize + 4.5}px`, color: accent }}
                >
                  {tenant.settings.companyNameEn || tenant.name}
                </div>
                {tpl.showBranchInfo && enBranchAddressLine && (
                  <div className="font-semibold text-[#1e293b] break-words">
                    {enBranchAddressLine}
                  </div>
                )}
                {tpl.showBranchInfo && (phoneValue || emailValue) && (
                  <div
                    className="text-[#475569] flex flex-wrap items-center gap-x-3 gap-y-0.5"
                    style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.6)}px` }}
                  >
                    {phoneValue && (
                      <span>
                        Tel:{' '}
                        <span className="tabular-nums font-semibold text-[#0f172a]">
                          {phoneValue}
                        </span>
                      </span>
                    )}
                    {emailValue && (
                      <span>
                        Email:{' '}
                        <span className="font-medium text-[#0f172a]">
                          {emailValue}
                        </span>
                      </span>
                    )}
                  </div>
                )}
                {((tpl.showCommercialReg && tenant.settings.companyCommercialReg) ||
                  (tpl.showTaxNumber && tenant.settings.companyTaxNumber)) && (
                  <div
                    className="text-[#475569] flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-tabular"
                    style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.8)}px` }}
                  >
                    {tpl.showCommercialReg && tenant.settings.companyCommercialReg && (
                      <span>CR: {tenant.settings.companyCommercialReg}</span>
                    )}
                    {tpl.showTaxNumber && tenant.settings.companyTaxNumber && (
                      <span>VAT: {tenant.settings.companyTaxNumber}</span>
                    )}
                  </div>
                )}
                {extraEnText && (
                  <div
                    className="text-[#334155] whitespace-pre-line break-words"
                    style={{ fontSize: `${Math.max(8, typo.headerFontSize - 0.8)}px` }}
                  >
                    {extraEnText}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* =================================================================
            2. INVOICE TYPE STRIP (نوع الفاتورة)
           ================================================================= */}
        <div className="border border-[#94a3b8]">
          <div
            className="px-3 py-1.5 flex items-baseline justify-between gap-3"
            style={{ backgroundColor: `${accent}0E` }}
          >
            <div
              className="font-black leading-tight"
              style={{ color: accent, fontSize: `${typo.titleFontSize}px` }}
            >
              {resolvedArTitle}
            </div>
            {resolvedEnTitle && (
              <div
                dir="ltr"
                className="font-bold tracking-[0.08em] uppercase text-[#475569] whitespace-nowrap"
                style={{ fontSize: `${Math.max(8.5, typo.titleFontSize - 4)}px` }}
              >
                {resolvedEnTitle}
              </div>
            )}
          </div>
          {tpl.headerNote?.trim() && (
            <div
              className="border-t border-[#cbd5e1] bg-[#f8fafc] px-3 py-1 font-semibold text-[#334155]"
              style={{ fontSize: `${Math.max(8.5, typo.metaFontSize - 0.5)}px` }}
            >
              {tpl.headerNote}
            </div>
          )}
        </div>

        {/* =================================================================
            3. CUSTOMER DETAILS & INVOICE METADATA (بيانات العميل وبيانات الفاتورة)
           ================================================================= */}
        <div className="border border-[#94a3b8]">
          <div
            className={`grid ${
              tpl.showCustomerCard ? 'grid-cols-12 divide-x divide-x-reverse divide-[#94a3b8]' : 'grid-cols-1'
            }`}
            style={{ fontSize: `${typo.metaFontSize}px` }}
          >
            {/* Right Half: Customer Card */}
            {tpl.showCustomerCard && (
              <div className="col-span-6 flex flex-col">
                <div className="bg-[#f1f5f9] border-b border-[#cbd5e1] px-2.5 py-1 flex items-center justify-between font-extrabold text-[#0f2942]">
                  <span>بيانات العميل</span>
                  {showEnglish && (
                    <span dir="ltr" className="text-[8.5px] uppercase tracking-wider text-[#64748b]">
                      CUSTOMER
                    </span>
                  )}
                </div>
                <table className="w-full border-collapse flex-1">
                  <tbody>
                    <tr className="border-b border-[#e2e8f0]">
                      <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] w-[78px] whitespace-nowrap">
                        الاسم
                      </td>
                      <td className="px-2 py-0.5 font-extrabold text-[#0f172a]" colSpan={3}>
                        {invoice.customerName || 'عميل نقدي'}
                      </td>
                    </tr>
                    <tr className="border-b border-[#e2e8f0]">
                      <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                        رقم الحساب
                      </td>
                      <td className="px-2 py-0.5 font-mono-tabular font-semibold text-[#0f172a] border-l border-[#e2e8f0] whitespace-nowrap">
                        {customerAccountNo}
                      </td>
                      {(tpl.showCustomerPhone ?? true) ? (
                        <>
                          <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap w-[52px]">
                            الهاتف
                          </td>
                          <td dir="ltr" className="px-2 py-0.5 font-mono-tabular text-right text-[#0f172a] whitespace-nowrap">
                            {customerPhone}
                          </td>
                        </>
                      ) : (
                        <td colSpan={2} />
                      )}
                    </tr>
                    <tr>
                      <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                        العنوان
                      </td>
                      <td className="px-2 py-0.5 text-[#334155] border-l border-[#e2e8f0]">
                        {customerAddress}
                      </td>
                      {tpl.showCustomerBalance && typeof customerBalance === 'number' ? (
                        <>
                          <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                            الرصيد
                          </td>
                          <td className="px-2 py-0.5 font-bold tabular-nums text-[#0f2942] whitespace-nowrap">
                            {fmtMoney(customerBalance)}
                          </td>
                        </>
                      ) : (tpl.showSalesRep ?? true) ? (
                        <>
                          <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                            المندوب
                          </td>
                          <td className="px-2 py-0.5 font-semibold text-[#0f172a] whitespace-nowrap">
                            {salesRepDisplay}
                          </td>
                        </>
                      ) : (
                        <td colSpan={2} />
                      )}
                    </tr>
                    {tpl.showCustomerBalance &&
                      typeof customerBalance === 'number' &&
                      (tpl.showSalesRep ?? true) && (
                        <tr className="border-t border-[#e2e8f0]">
                          <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                            المندوب
                          </td>
                          <td className="px-2 py-0.5 font-semibold text-[#0f172a]" colSpan={3}>
                            {salesRepDisplay}
                          </td>
                        </tr>
                      )}
                  </tbody>
                </table>
              </div>
            )}

            {/* Left Half: Invoice Metadata */}
            <div className={`${tpl.showCustomerCard ? 'col-span-6' : 'col-span-12'} flex flex-col`}>
              <div className="bg-[#f1f5f9] border-b border-[#cbd5e1] px-2.5 py-1 flex items-center justify-between font-extrabold text-[#0f2942]">
                <span>بيانات الفاتورة</span>
                {showEnglish && (
                  <span dir="ltr" className="text-[8.5px] uppercase tracking-wider text-[#64748b]">
                    INVOICE INFO
                  </span>
                )}
              </div>
              <table className="w-full border-collapse flex-1">
                <tbody>
                  <tr className="border-b border-[#e2e8f0]">
                    <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap w-[78px]">
                      رقم الفاتورة
                    </td>
                    <td
                      className="px-2 py-0.5 font-mono-tabular font-extrabold text-[#0f2942] border-l border-[#e2e8f0] whitespace-nowrap"
                      dir="ltr"
                    >
                      {invoice.invoiceNumber}
                    </td>
                    <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap w-[56px]">
                      العملة
                    </td>
                    <td className="px-2 py-0.5 font-bold text-[#0f172a] whitespace-nowrap">
                      {currency}
                    </td>
                  </tr>
                  <tr className="border-b border-[#e2e8f0]">
                    <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                      التاريخ
                    </td>
                    <td
                      className="px-2 py-0.5 tabular-nums text-[#0f172a] border-l border-[#e2e8f0] whitespace-nowrap"
                      dir="ltr"
                    >
                      {invoice.invoiceDate && invoice.invoiceDate !== invoice.createdAt.slice(0, 10)
                        ? invoice.invoiceDate
                        : formatDateTimeEn(invoice.createdAt)}
                    </td>
                    <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                      الدفع
                    </td>
                    <td className="px-2 py-0.5 font-bold whitespace-nowrap" style={{ color: accent }}>
                      {paymentMethodDisplay}
                    </td>
                  </tr>
                  <tr>
                    <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                      {(tpl.showWarehouseInfo ?? true) ? 'الفرع/المخزن' : 'المرجع'}
                    </td>
                    <td className="px-2 py-0.5 text-[#334155] border-l border-[#e2e8f0]">
                      {(tpl.showWarehouseInfo ?? true)
                        ? invoice.warehouseName || branch?.name || '—'
                        : invoice.offlineInvoiceNumber || '—'}
                    </td>
                    {(tpl.showCashierName ?? true) ? (
                      <>
                        <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap">
                          أصدرها
                        </td>
                        <td className="px-2 py-0.5 font-semibold text-[#0f172a] whitespace-nowrap">
                          {invoice.userName}
                        </td>
                      </>
                    ) : (
                      <td colSpan={2} />
                    )}
                  </tr>
                  {((tpl.showDueDate && invoice.dueDate) ||
                    invoice.parentInvoiceNumber ||
                    (invoice.offlineInvoiceNumber && invoice.offlineInvoiceNumber !== invoice.invoiceNumber)) && (
                    <tr className="border-t border-[#e2e8f0]">
                      {invoice.parentInvoiceNumber ? (
                        <>
                          <td className="bg-rose-50 px-2 py-0.5 font-bold text-rose-800 border-l border-[#e2e8f0] whitespace-nowrap">
                            أصل الفاتورة
                          </td>
                          <td
                            className="px-2 py-0.5 font-mono-tabular font-bold text-rose-700 border-l border-[#e2e8f0] whitespace-nowrap"
                            dir="ltr"
                          >
                            {invoice.parentInvoiceNumber}
                          </td>
                        </>
                      ) : invoice.offlineInvoiceNumber && invoice.offlineInvoiceNumber !== invoice.invoiceNumber ? (
                        <>
                          <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-amber-800 border-l border-[#e2e8f0] whitespace-nowrap">
                            أوفلاين
                          </td>
                          <td className="px-2 py-0.5 font-mono-tabular font-semibold text-amber-800 border-l border-[#e2e8f0]">
                            {invoice.offlineInvoiceNumber}
                          </td>
                        </>
                      ) : (
                        <td colSpan={2} className="border-l border-[#e2e8f0]" />
                      )}

                      {tpl.showDueDate && invoice.dueDate ? (
                        <>
                          <td className="bg-[#f8fafc] px-2 py-0.5 font-bold text-[#92400e] border-l border-[#e2e8f0] whitespace-nowrap">
                            الاستحقاق
                          </td>
                          <td className="px-2 py-0.5 tabular-nums font-bold text-[#92400e] whitespace-nowrap">
                            {invoice.dueDate}
                          </td>
                        </>
                      ) : (
                        <td colSpan={2} />
                      )}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Flush Delivery / Online Order Strip */}
          {(tpl.showDeliveryInfo ?? true) && hasDeliveryInfo && (
            <div
              className="border-t border-[#94a3b8] bg-[#f8fafc] px-2.5 py-1 grid grid-cols-4 gap-2"
              style={{ fontSize: `${Math.max(8, typo.metaFontSize - 0.5)}px` }}
            >
              <div>
                <span className="text-[#64748b] font-semibold">رقم الطلب: </span>
                <strong className="font-mono-tabular text-[#0f172a]">
                  {invoice.onlineOrderNumber || 'طلب متجر'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748b] font-semibold">السائق: </span>
                <strong className="text-[#0f172a]">{invoice.deliveryDriverName || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748b] font-semibold">المنطقة: </span>
                <strong className="text-[#0f172a]">{invoice.deliveryZoneName || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748b] font-semibold">التسليم: </span>
                <strong className="text-[#0f172a]">
                  {invoice.driverCustodyPending ? 'عهدة قيد التسوية' : 'مُسلّم ومسوّى'}
                </strong>
              </div>
            </div>
          )}

          {/* Flush Collection & Due Strip */}
          {tpl.showCollectionBanner && (
            <div
              className="border-t border-[#94a3b8] grid grid-cols-4 divide-x divide-x-reverse divide-[#cbd5e1]"
              style={{ backgroundColor: `${accent}08`, fontSize: `${Math.max(8.5, typo.metaFontSize - 0.5)}px` }}
            >
              <div className="px-2.5 py-1">
                <span className="text-[#64748b] ml-1">حالة التحصيل:</span>
                <strong style={{ color: accent }}>{collectionStatusLabel}</strong>
              </div>
              <div className="px-2.5 py-1 tabular-nums">
                <span className="text-[#64748b] ml-1">القيمة:</span>
                <strong className="text-[#0f172a]">{fmtMoney(invoice.netTotal)}</strong>
              </div>
              <div className="px-2.5 py-1 tabular-nums">
                <span className="text-[#64748b] ml-1">المحصّل:</span>
                <strong className="text-[#14532d]">{fmtMoney(collectedAmount)}</strong>
              </div>
              <div className="px-2.5 py-1 tabular-nums">
                <span className="text-[#64748b] ml-1">المتبقي:</span>
                <strong className="text-[#7f1d1d]">{fmtMoney(remainingAmount)}</strong>
              </div>
            </div>
          )}
        </div>

        {/* =================================================================
            4. COMPACT CORPORATE PRODUCTS TABLE + JOINED TOTALS
               (No row expansion, tight vertical rhythm, crisp legibility)
           ================================================================= */}
        <div>
          <table className="invoice-print-table w-full border-collapse border border-[#94a3b8]">
            <thead>
              <tr
                className="text-white font-bold"
                style={{ backgroundColor: accent, fontSize: `${typo.tableHeaderFontSize}px` }}
              >
                {showLineNumCol && (
                  <th className="py-1.5 px-1.5 text-center border-l border-white/20 whitespace-nowrap w-8">
                    #
                  </th>
                )}
                <th className="py-1.5 px-2 text-right border-l border-white/20">المادة / الصنف</th>
                {showBarcodeCol && (
                  <th className="py-1.5 px-2 text-center border-l border-white/20 whitespace-nowrap">
                    الباركود
                  </th>
                )}
                <th className="py-1.5 px-2 text-center border-l border-white/20 whitespace-nowrap">
                  الكمية
                </th>
                {showUnitCol && (
                  <th className="py-1.5 px-2 text-center border-l border-white/20 whitespace-nowrap">
                    الوحدة
                  </th>
                )}
                {showUnitPriceCol && (
                  <th className="py-1.5 px-2 text-left border-l border-white/20 whitespace-nowrap">
                    سعر الوحدة
                  </th>
                )}
                <th className="py-1.5 px-2 text-left border-l border-white/20 whitespace-nowrap">
                  الإجمالي
                </th>
                {showEnglishCol && (
                  <th className="py-1.5 px-2 text-left whitespace-nowrap" dir="ltr">
                    Item Name
                  </th>
                )}
              </tr>
            </thead>
            <tbody style={{ fontSize: `${typo.tableBodyFontSize}px` }}>
              {invoice.items.map((it, idx) => (
                <tr
                  key={idx}
                  className={`border-b border-[#cbd5e1] leading-snug ${
                    idx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'
                  } ${typo.tableBoldItems ? 'font-bold' : 'font-medium'}`}
                >
                  {showLineNumCol && (
                    <td
                      className="px-1.5 text-center tabular-nums text-[#475569] border-l border-[#e2e8f0] whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {idx + 1}
                    </td>
                  )}
                  <td
                    className="px-2 text-[#0f172a] font-bold border-l border-[#e2e8f0]"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    <span>{it.productName}</span>
                    {it.variantName ? (
                      <span className="text-[#475569] font-normal"> ({it.variantName})</span>
                    ) : null}
                    {(it.batchNumber || (it.serialNumbers && it.serialNumbers.length > 0)) && (
                      <span
                        className="mr-2 font-mono-tabular font-normal text-[#64748b]"
                        style={{ fontSize: `${Math.max(7.5, typo.tableBodyFontSize - 1.5)}px` }}
                      >
                        {[
                          it.batchNumber ? `دفعة: ${it.batchNumber}` : '',
                          it.serialNumbers?.length ? `سيريال: ${it.serialNumbers.join(',')}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </td>
                  {showBarcodeCol && (
                    <td
                      className="px-2 text-center font-mono-tabular text-[#334155] border-l border-[#e2e8f0] whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {it.barcode || '—'}
                    </td>
                  )}
                  <td
                    className="px-2 text-center tabular-nums font-bold text-[#0f172a] border-l border-[#e2e8f0] whitespace-nowrap"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    {it.qty}
                  </td>
                  {showUnitCol && (
                    <td
                      className="px-2 text-center text-[#334155] border-l border-[#e2e8f0] whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {it.unitName || 'حبة'}
                    </td>
                  )}
                  {showUnitPriceCol && (
                    <td
                      className="px-2 text-left tabular-nums text-[#0f172a] border-l border-[#e2e8f0] whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {fmtNum(it.unitPrice)}
                    </td>
                  )}
                  <td
                    className="px-2 text-left tabular-nums font-extrabold text-[#0f172a] border-l border-[#e2e8f0] whitespace-nowrap"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    {fmtNum(it.lineTotal)}
                  </td>
                  {showEnglishCol && (
                    <td
                      className="px-2 text-left text-[#334155]"
                      dir="ltr"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {it.productNameEn || '—'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Flush Totals Strip + Tafqeet + Payments (Directly joined to table bottom border) */}
          <div
            className="border border-t-0 border-[#94a3b8] invoice-keep-together"
            style={{ fontSize: `${typo.totalsFontSize}px` }}
          >
            <div className="flex items-stretch divide-x divide-x-reverse divide-[#cbd5e1] bg-white">
              <div className="flex-1 flex flex-wrap items-stretch divide-x divide-x-reverse divide-[#e2e8f0]">
                <div className="flex-1 min-w-[96px] px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[#475569] font-semibold">المجموع الفرعي:</span>
                  <span className="tabular-nums font-bold text-[#0f172a]">{fmtMoney(invoice.subtotal)}</span>
                </div>
                {(tpl.showDiscountColumn ?? true) && (
                  <div className="flex-1 min-w-[84px] px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-[#475569] font-semibold">الخصم:</span>
                    <span className="tabular-nums font-bold text-[#92400e]">{fmtMoney(invoice.discount)}</span>
                  </div>
                )}
                {showDeliveryFeeRow && (
                  <div className="flex-1 min-w-[90px] px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-[#475569] font-semibold">التوصيل:</span>
                    <span className="tabular-nums font-bold text-[#0f172a]">{fmtMoney(invoice.deliveryFee || 0)}</span>
                  </div>
                )}
                {showTaxRow && (
                  <div className="flex-1 min-w-[84px] px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-[#475569] font-semibold">الضريبة:</span>
                    <span className="tabular-nums font-bold text-[#0f172a]">{fmtMoney(invoice.tax)}</span>
                  </div>
                )}
              </div>

              <div
                className="px-3.5 py-1.5 flex items-center gap-3 shrink-0 border-r-2"
                style={{ backgroundColor: `${accent}10`, borderRightColor: accent }}
              >
                <span className="font-extrabold" style={{ color: accent }}>
                  {isReturn ? 'صافي المرتجع:' : 'الإجمالي الصافي:'}
                </span>
                <span
                  className="font-black tabular-nums whitespace-nowrap"
                  style={{ color: accent, fontSize: `${typo.totalsFontSize + 2.5}px` }}
                >
                  {fmtMoney(invoice.netTotal)}
                </span>
              </div>
            </div>

            {(tpl.showTafqeet ?? true) && (
              <div className="border-t border-[#cbd5e1] bg-[#f8fafc] px-3 py-1.5 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <span className="font-bold text-[#475569] ml-1.5">المبلغ كتابةً:</span>
                  <span className="font-extrabold text-[#0f172a]">{arabicTafqeet}</span>
                </div>
                <span className="text-[#64748b] font-semibold" style={{ fontSize: `${Math.max(8, typo.totalsFontSize - 1)}px` }}>
                  {invoice.items.length} صنف
                </span>
              </div>
            )}

            {tpl.showPaymentsBreakdown && invoice.payments.length > 0 && (
              <div
                className="border-t border-[#cbd5e1] bg-white px-3 py-1 flex flex-wrap items-center justify-between gap-2"
                style={{ fontSize: `${Math.max(8.5, typo.totalsFontSize - 0.5)}px` }}
              >
                <span className="font-bold text-[#475569]">
                  {isReturn ? 'تفاصيل رد المبلغ:' : 'تفاصيل السداد:'}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  {invoice.payments.map((p, idx) => (
                    <span key={idx} className="inline-flex items-center gap-1 text-[#0f172a]">
                      <span className="text-[#64748b]">{p.methodName}:</span>
                      <strong className="tabular-nums">{fmtMoney(p.amount)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* =================================================================
            5. BOTTOM-PINNED CLOSING FOOTER (Notes, Terms, Signatures & QR)
               Matches FormalAccountStatement mt-auto placement
           ================================================================= */}
        <div
          className="mt-auto pt-2 space-y-2 break-inside-avoid"
          style={{ fontSize: `${typo.footerFontSize}px` }}
        >
          {/* Bilingual Invoice Notes */}
          {showNotesSection && hasVisibleNotes && (
            <div className="border border-[#94a3b8] px-2.5 py-1.5">
              <div className="flex items-center justify-between font-bold text-[#0f2942] border-b border-[#e2e8f0] pb-0.5 mb-1">
                <span>ملاحظات الفاتورة</span>
                {showEnglish && <span dir="ltr">Invoice Notes</span>}
              </div>
              <div className={`grid grid-cols-1 ${showEnglish ? 'sm:grid-cols-2' : ''} gap-3 leading-snug text-[#334155]`}>
                <div className="text-right whitespace-pre-line">
                  {invoice.invoiceNotes?.trim() || '—'}
                </div>
                {showEnglish && (
                  <div dir="ltr" className="text-left whitespace-pre-line">
                    {invoice.invoiceNotesEn?.trim() || '—'}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Terms & Conditions */}
          {tpl.termsText?.trim() && (
            <div className="border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1.5 text-[#334155] whitespace-pre-line leading-snug">
              <strong className="text-[#0f172a] ml-1">الشروط والأحكام:</strong>
              {tpl.termsText}
            </div>
          )}

          {/* Recipient & Signatures Grid */}
          {tpl.showSignatures && (
            <div className="border border-[#94a3b8] px-3 py-2 space-y-2">
              {(tpl.showRecipientLine ?? true) && (
                <div className="flex items-end gap-3 border-b border-[#e2e8f0] pb-1.5">
                  <div className="shrink-0 font-bold text-[#0f2942]">
                    اسم المستلم{showEnglish ? ' (Recipient)' : ''}:
                  </div>
                  <div className="flex-1 border-b border-dashed border-[#94a3b8] mb-0.5" />
                </div>
              )}

              <div
                className={`grid ${sigCount === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-5 text-center pt-0.5`}
              >
                <div className="space-y-5">
                  <div className="font-bold text-[#0f2942]">
                    {tpl.signatureRightLabel || 'مدير المبيعات'}
                  </div>
                  <div className="border-t border-[#94a3b8] pt-0.5 text-[#64748b]" style={{ fontSize: `${Math.max(7.5, typo.footerFontSize - 1)}px` }}>
                    الاسم والتوقيع
                  </div>
                </div>

                {sigCount === 3 && (
                  <div className="space-y-5">
                    <div className="font-bold text-[#0f2942]">
                      {tpl.signatureCenterLabel || 'المندوب'}
                    </div>
                    <div className="border-t border-[#94a3b8] pt-0.5 text-[#64748b]" style={{ fontSize: `${Math.max(7.5, typo.footerFontSize - 1)}px` }}>
                      الاسم والتوقيع
                    </div>
                  </div>
                )}

                <div className="space-y-5">
                  <div className="font-bold text-[#0f2942]">
                    {tpl.signatureLeftLabel || 'أمين المخازن'}
                  </div>
                  <div className="border-t border-[#94a3b8] pt-0.5 text-[#64748b]" style={{ fontSize: `${Math.max(7.5, typo.footerFontSize - 1)}px` }}>
                    التوقيع والختم
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Bottom Strip: Barcode, Footer Text, QR */}
          {(tpl.showBarcodeFooter || tpl.showQrCode || tpl.footerText?.trim()) && (
            <div className="border-t-2 pt-1.5 flex items-center justify-between gap-3" style={{ borderColor: accent }}>
              <div>
                {tpl.showBarcodeFooter && (
                  <BarcodeSvg value={invoice.invoiceNumber} height={28} width={1.25} fontSize={9} />
                )}
              </div>
              {tpl.footerText?.trim() && (
                <div className="text-center font-semibold text-[#1e293b] flex-1">
                  {tpl.footerText}
                </div>
              )}
              <div>{tpl.showQrCode && <BarcodeSvg value={qrPayload} format="QR" height={42} />}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
