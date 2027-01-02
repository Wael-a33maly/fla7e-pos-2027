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

  const thermalPadTop = Math.min(effMargins.top, is58mm ? 3 : 4);
  const thermalPadRight = Math.min(effMargins.right, is58mm ? 2.5 : 3.5);
  const thermalPadBottom = Math.min(effMargins.bottom, is58mm ? 4 : 5);
  const thermalPadLeft = Math.min(effMargins.left, is58mm ? 2.5 : 3.5);

  // Scoped print CSS matching selected paper size (A4 / Letter / 80mm / 58mm) and margins
  const printStyleCss = isThermal
    ? `@media print {
        @page invoice-thermal-page {
          size: ${receiptWidth} 297mm;
          margin: 0mm;
        }
        .invoice-print-thermal {
          page: invoice-thermal-page;
          width: 100% !important;
          max-width: ${receiptWidth} !important;
          min-height: 0 !important;
          height: auto !important;
          overflow: visible !important;
          padding: ${thermalPadTop}mm ${thermalPadRight}mm ${thermalPadBottom}mm ${thermalPadLeft}mm !important;
          margin: 0 auto !important;
          border: none !important;
          border-radius: 0 !important;
          box-shadow: none !important;
          color: #000000 !important;
          background: #ffffff !important;
          font-weight: 700 !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .invoice-print-thermal * {
          color: #000000 !important;
          border-color: #000000 !important;
          background-image: none !important;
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
  // 1. THERMAL RECEIPT RENDERER (Crisp 1-bit monochrome, readable 80mm / 58mm)
  // =========================================================================
  if (isThermal) {
    const rowPadY = is58mm ? Math.max(3.5, typo.tableCellPaddingY) : Math.max(4.5, typo.tableCellPaddingY);
    const tHeaderFs = Math.max(is58mm ? 11 : 12, typo.tableHeaderFontSize);
    const tBodyFs = Math.max(is58mm ? 11 : 12.5, typo.tableBodyFontSize);
    const tMetaFs = Math.max(is58mm ? 10.5 : 12, typo.metaFontSize);
    const tHeaderBoxFs = Math.max(is58mm ? 11.5 : 13, typo.headerFontSize);
    const tTitleFs = Math.max(is58mm ? 13.5 : 16, typo.titleFontSize);
    const tTotalsFs = Math.max(is58mm ? 12.5 : 14, typo.totalsFontSize);
    const tFooterFs = Math.max(is58mm ? 10.5 : 11.5, typo.footerFontSize);
    const tSubFs = Math.max(is58mm ? 9.5 : 10.5, tBodyFs - 1.5);

    const showThermalLineNo = !is58mm && (tpl.showLineNumberColumn ?? false);
    const showThermalUnitPrice = (tpl.showUnitPriceColumn ?? true) && !is58mm;

    return (
      <div
        dir="rtl"
        data-invoice-paper={`thermal-${receiptWidth}`}
        data-eff-margins={JSON.stringify(effMargins)}
        className="invoice-print-thermal relative mx-auto w-full bg-white text-black border border-black shadow-[0_4px_20px_-6px_rgba(15,23,42,0.22)] print:border-0 print:shadow-none"
        style={{
          fontFamily: fontFamilyCss,
          width: receiptWidth,
          maxWidth: receiptWidth,
          paddingTop: `${thermalPadTop}mm`,
          paddingRight: `${thermalPadRight}mm`,
          paddingBottom: `${thermalPadBottom}mm`,
          paddingLeft: `${thermalPadLeft}mm`,
          boxSizing: 'border-box',
          color: '#000000',
          backgroundColor: '#ffffff',
          fontWeight: 700,
        }}
      >
        <style>{printStyleCss}</style>

        {/* Top Crisp Monochrome Bar */}
        <div className="h-[3px] w-full bg-black mb-1.5" />

        {showMarginGuides && (
          <div
            aria-hidden="true"
            className="no-print pointer-events-none absolute border border-dashed border-teal-500/75"
            style={{
              top: `${thermalPadTop}mm`,
              right: `${thermalPadRight}mm`,
              bottom: `${thermalPadBottom}mm`,
              left: `${thermalPadLeft}mm`,
            }}
          />
        )}

        <div className="space-y-2">
          {/* A. Header: Logo Right + Crisp Company Details */}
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
                className="flex items-stretch gap-2 border-b-2 border-black pb-2"
                style={{ fontSize: `${tHeaderBoxFs}px` }}
              >
                {tpl.showLogo && (
                  <div className="shrink-0 self-stretch flex items-center justify-center">
                    <div
                      className={`relative border-[1.5px] border-black bg-white overflow-hidden h-full ${
                        is58mm ? 'w-11 min-h-[44px]' : 'w-14 min-h-[54px]'
                      }`}
                    >
                      <img
                        src={tenant.settings.logoDataUrl || '/icon.svg'}
                        alt={tenant.name}
                        className="absolute inset-0.5 w-[calc(100%-4px)] h-[calc(100%-4px)] object-contain"
                        style={{ filter: 'grayscale(100%) contrast(155%)' }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex-1 min-w-0 text-right flex flex-col justify-center space-y-0.5 leading-snug">
                  <div
                    className="font-black leading-tight break-words text-black"
                    style={{ fontSize: `${tHeaderBoxFs + 2.5}px` }}
                  >
                    {tenant.name}
                  </div>

                  {thermalBranchLine && (
                    <div
                      className="text-black font-bold break-words"
                      style={{ fontSize: `${Math.max(10.5, tHeaderBoxFs - 0.5)}px` }}
                    >
                      {thermalBranchLine}
                    </div>
                  )}

                  {(thermalPhone || thermalEmail) && (
                    <div
                      className="text-black font-bold flex flex-wrap items-center justify-start gap-x-2 gap-y-0.5"
                      style={{ fontSize: `${Math.max(10.5, tHeaderBoxFs - 0.5)}px` }}
                    >
                      {thermalPhone && (
                        <span>
                          هاتف:{' '}
                          <span dir="ltr" className="font-mono-tabular font-extrabold text-black">
                            {thermalPhone}
                          </span>
                        </span>
                      )}
                      {thermalEmail && (
                        <span dir="ltr" className="text-black break-all font-bold">
                          {thermalEmail}
                        </span>
                      )}
                    </div>
                  )}

                  {((tpl.showTaxNumber && tenant.settings.companyTaxNumber) ||
                    (tpl.showCommercialReg && tenant.settings.companyCommercialReg)) && (
                    <div
                      className="text-black font-bold font-mono-tabular flex flex-wrap items-center justify-start gap-x-2"
                      style={{ fontSize: `${Math.max(10, tHeaderBoxFs - 1)}px` }}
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
                      className="text-black font-bold whitespace-pre-line break-words"
                      style={{ fontSize: `${Math.max(10, tHeaderBoxFs - 1)}px` }}
                    >
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* B. Document Type Strip */}
          <div className="border-2 border-black bg-white px-2 py-1.5 text-center">
            <div
              className="font-black leading-tight text-black"
              style={{ fontSize: `${tTitleFs}px` }}
            >
              {resolvedArTitle}
            </div>
            {resolvedEnTitle && (
              <div
                dir="ltr"
                className="font-extrabold tracking-wider uppercase text-black leading-tight mt-0.5"
                style={{ fontSize: `${Math.max(10, tTitleFs - 4)}px` }}
              >
                {resolvedEnTitle}
              </div>
            )}
          </div>

          {tpl.headerNote?.trim() && (
            <div
              className="border-[1.5px] border-black bg-white px-2 py-1 text-center font-bold leading-snug text-black break-words"
              style={{ fontSize: `${tMetaFs}px` }}
            >
              {tpl.headerNote}
            </div>
          )}

          {/* C. High-Contrast Customer & Invoice Metadata Grid */}
          <table
            className="w-full border-collapse border-[1.5px] border-black leading-snug"
            style={{ fontSize: `${tMetaFs}px`, tableLayout: 'fixed' }}
          >
            <tbody>
              <tr className="border-b border-black">
                <td
                  className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap"
                  style={{ width: is58mm ? '36%' : '32%' }}
                >
                  رقم الفاتورة
                </td>
                <td className="px-1.5 py-1 font-mono-tabular font-black text-black break-words" dir="ltr">
                  {invoice.invoiceNumber}
                </td>
              </tr>
              <tr className="border-b border-black">
                <td className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                  التاريخ
                </td>
                <td className="px-1.5 py-1 tabular-nums font-bold text-black break-words" dir="ltr">
                  {invoice.invoiceDate || formatDateTimeEn(invoice.createdAt)}
                </td>
              </tr>
              {tpl.showCustomerCard && (
                <tr className="border-b border-black">
                  <td className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                    العميل
                  </td>
                  <td className="px-1.5 py-1 font-black text-black break-words">
                    {invoice.customerName || 'عميل نقدي'}
                    {(tpl.showCustomerPhone ?? true) && customerPhone !== '—' && (
                      <span dir="ltr" className="block font-bold font-mono-tabular text-black">
                        {customerPhone}
                      </span>
                    )}
                  </td>
                </tr>
              )}
              {(tpl.showSalesRep ?? true) && salesRepDisplay !== '—' && (
                <tr className="border-b border-black">
                  <td className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                    المندوب
                  </td>
                  <td className="px-1.5 py-1 font-bold text-black break-words">
                    {salesRepDisplay}
                  </td>
                </tr>
              )}
              {(tpl.showCashierName ?? true) && (
                <tr className="border-b border-black">
                  <td className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                    الكاشير / الدفع
                  </td>
                  <td className="px-1.5 py-1 font-bold text-black break-words">
                    {invoice.userName} · <strong className="font-black">{paymentMethodDisplay}</strong>
                  </td>
                </tr>
              )}
              {tpl.showDueDate && invoice.dueDate && (
                <tr className="border-b border-black">
                  <td className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                    الاستحقاق
                  </td>
                  <td className="px-1.5 py-1 font-mono-tabular font-bold text-black" dir="ltr">
                    {invoice.dueDate}
                  </td>
                </tr>
              )}
              {isReturn && invoice.parentInvoiceNumber && (
                <tr className="border-b border-black bg-white">
                  <td className="px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                    أصل الفاتورة
                  </td>
                  <td className="px-1.5 py-1 font-mono-tabular font-black text-black break-words">
                    {invoice.parentInvoiceNumber}
                  </td>
                </tr>
              )}
              {(tpl.showDeliveryInfo ?? true) && hasDeliveryInfo && (
                <tr>
                  <td className="bg-white px-1.5 py-1 font-extrabold text-black border-l border-black whitespace-nowrap">
                    التوصيل
                  </td>
                  <td className="px-1.5 py-1 font-bold text-black break-words">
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

          {/* D. Monochrome Thermal Products Table (Fixed Layout — Zero Overflow) */}
          <table
            className="invoice-print-table w-full border-collapse border-[1.5px] border-black"
            style={{ tableLayout: 'fixed' }}
          >
            <thead>
              <tr
                className="bg-white text-black border-b-2 border-black font-black"
                style={{ fontSize: `${tHeaderFs}px` }}
              >
                {showThermalLineNo && (
                  <th
                    className="py-1.5 px-1 text-center border-l border-black whitespace-nowrap"
                    style={{ width: '8%' }}
                  >
                    #
                  </th>
                )}
                <th
                  className="py-1.5 px-1 text-right border-l border-black"
                  style={{
                    width: is58mm
                      ? '50%'
                      : showThermalLineNo
                      ? showThermalUnitPrice
                        ? '42%'
                        : '58%'
                      : showThermalUnitPrice
                      ? '48%'
                      : '64%',
                  }}
                >
                  الصنف
                </th>
                <th
                  className="py-1.5 px-1 text-center border-l border-black whitespace-nowrap"
                  style={{ width: is58mm ? '20%' : '14%' }}
                >
                  {is58mm ? 'ك' : 'الكمية'}
                </th>
                {showThermalUnitPrice && (
                  <th
                    className="py-1.5 px-1 text-left border-l border-black whitespace-nowrap"
                    style={{ width: '17%' }}
                  >
                    السعر
                  </th>
                )}
                <th
                  className="py-1.5 px-1 text-left whitespace-nowrap"
                  style={{ width: is58mm ? '30%' : '19%' }}
                >
                  الإجمالي
                </th>
              </tr>
            </thead>
            <tbody style={{ fontSize: `${tBodyFs}px` }}>
              {invoice.items.map((it, i) => (
                <tr key={i} className="border-b border-black bg-white">
                  {showThermalLineNo && (
                    <td
                      className="px-1 text-center tabular-nums font-bold text-black border-l border-black whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {i + 1}
                    </td>
                  )}
                  <td
                    className="px-1 border-l border-black leading-snug font-extrabold text-black break-words"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    <div className="text-black break-words">
                      {it.productName}
                      {it.variantName ? <span className="font-bold"> ({it.variantName})</span> : null}
                    </div>
                    {is58mm && (tpl.showUnitPriceColumn ?? true) && (
                      <div className="text-black font-bold tabular-nums" style={{ fontSize: `${tSubFs}px` }}>
                        سعر: {fmtNum(it.unitPrice)}
                      </div>
                    )}
                    {tpl.showBarcodeColumn && it.barcode && (
                      <div className="font-mono-tabular font-bold text-black break-all" style={{ fontSize: `${tSubFs}px` }}>
                        {it.barcode}
                      </div>
                    )}
                    {(it.batchNumber || (it.serialNumbers && it.serialNumbers.length > 0)) && (
                      <div className="font-mono-tabular font-bold text-black break-words" style={{ fontSize: `${tSubFs}px` }}>
                        {[
                          it.batchNumber ? `دفعة: ${it.batchNumber}` : '',
                          it.serialNumbers?.length ? `S/N: ${it.serialNumbers.join(',')}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </td>
                  <td
                    className="px-1 text-center tabular-nums font-extrabold text-black border-l border-black break-words"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    {it.qty}
                    {tpl.showUnitColumn && it.unitName ? (
                      <span className="block font-bold text-black" style={{ fontSize: `${tSubFs}px` }}>
                        {it.unitName}
                      </span>
                    ) : null}
                  </td>
                  {showThermalUnitPrice && (
                    <td
                      className="px-1 text-left tabular-nums font-bold text-black border-l border-black whitespace-nowrap"
                      style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                    >
                      {fmtNum(it.unitPrice)}
                    </td>
                  )}
                  <td
                    className="px-1 text-left tabular-nums font-black text-black whitespace-nowrap"
                    style={{ paddingTop: `${rowPadY}px`, paddingBottom: `${rowPadY}px` }}
                  >
                    {fmtNum(it.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* E. High-Contrast Totals & Payments Box */}
          <div
            className="border-2 border-black bg-white px-2 py-2 space-y-1 invoice-keep-together text-black font-bold"
            style={{ fontSize: `${tTotalsFs}px` }}
          >
            <div className="flex justify-between">
              <span>المجموع الفرعي:</span>
              <span className="tabular-nums font-extrabold">{fmtMoney(invoice.subtotal)}</span>
            </div>
            {showDiscountRow && (
              <div className="flex justify-between">
                <span>الخصم:</span>
                <span className="tabular-nums font-extrabold">-{fmtMoney(invoice.discount)}</span>
              </div>
            )}
            {showDeliveryFeeRow && (
              <div className="flex justify-between">
                <span>رسوم التوصيل:</span>
                <span className="tabular-nums font-extrabold">{fmtMoney(invoice.deliveryFee || 0)}</span>
              </div>
            )}
            {showTaxRow && (
              <div className="flex justify-between">
                <span>الضريبة:</span>
                <span className="tabular-nums font-extrabold">{fmtMoney(invoice.tax)}</span>
              </div>
            )}
            <div
              className="flex justify-between font-black pt-1.5 border-t-2 border-black text-black"
              style={{ fontSize: `${tTotalsFs + 2.5}px` }}
            >
              <span>الصافي:</span>
              <span className="tabular-nums">{fmtMoney(invoice.netTotal)}</span>
            </div>

            {tpl.showPaymentsBreakdown &&
              invoice.payments.map((p, idx) => (
                <div
                  key={idx}
                  className="flex justify-between text-black border-t border-dashed border-black pt-1 font-bold"
                  style={{ fontSize: `${Math.max(11, tTotalsFs - 1)}px` }}
                >
                  <span>{isReturn ? `استرداد (${p.methodName}):` : `دفع (${p.methodName}):`}</span>
                  <span className="tabular-nums font-extrabold">{fmtMoney(p.amount)}</span>
                </div>
              ))}

            {tpl.showTafqeet && (
              <div
                className="border-t border-black pt-1 text-black font-extrabold leading-snug break-words"
                style={{ fontSize: `${Math.max(10.5, tTotalsFs - 1.5)}px` }}
              >
                {arabicTafqeet}
              </div>
            )}
          </div>

          {(tpl.showInvoiceNotes ?? true) && invoice.invoiceNotes?.trim() && (
            <div
              className="border border-black bg-white px-2 py-1 text-black font-bold leading-snug break-words"
              style={{ fontSize: `${tFooterFs}px` }}
            >
              <strong>ملاحظات:</strong> {invoice.invoiceNotes}
            </div>
          )}

          {/* F. Thermal Footer */}
          {(tpl.showBarcodeFooter ||
            tpl.showQrCode ||
            tpl.termsText ||
            tpl.footerText ||
            tenant.settings.receiptFooter ||
            tpl.showSignatures) && (
            <div
              className="flex flex-col items-center pt-2 border-t-2 border-black space-y-2 invoice-keep-together text-center text-black font-bold"
              style={{ fontSize: `${tFooterFs}px` }}
            >
              {tpl.showSignatures && (
                <div className="grid grid-cols-2 gap-2 w-full pb-1">
                  <div>
                    <div className="font-extrabold text-black">{tpl.signatureRightLabel || 'أمين الصندوق'}</div>
                    <div className="border-b border-dashed border-black mt-4" />
                  </div>
                  <div>
                    <div className="font-extrabold text-black">{tpl.signatureLeftLabel || 'المستلم'}</div>
                    <div className="border-b border-dashed border-black mt-4" />
                  </div>
                </div>
              )}
              {tpl.showBarcodeFooter && (
                <BarcodeSvg value={invoice.invoiceNumber} height={is58mm ? 34 : 40} width={is58mm ? 1.25 : 1.45} fontSize={11.5} fontWeight="bold" />
              )}
              {tpl.showQrCode && <BarcodeSvg value={qrPayload} format="QR" height={is58mm ? 50 : 60} />}
              {tpl.termsText && (
                <p className="text-black font-bold whitespace-pre-line leading-snug break-words">{tpl.termsText}</p>
              )}
              {(tpl.footerText || tenant.settings.receiptFooter) && (
                <p className="font-black text-black break-words">{tpl.footerText || tenant.settings.receiptFooter}</p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 1B. DOT-MATRIX LETTER PRINTER RENDERER
  //     Full Template Parity (Logo, Bilingual Header, Metadata, Delivery,
  //     Collection, Items Columns, Totals, Tafqeet, Notes, Signatures,
  //     Barcode & QR) with Crisp #000/#fff Dot-Matrix Precision (<= 190mm)
  // =========================================================================
  if (!isThermal && isLetter && dotMatrix) {
    const dmBorder = '1.5px solid #000000';
    const dmHeavyBorder = '2px solid #000000';
    const dmFont = '"Courier New", "Lucida Console", monospace';
    const dmSigCount = tpl.signatureCount === 2 ? 2 : 3;

    const dmArAddress = (branch?.address || tenant.settings.companyAddress || '').trim();
    const dmBranchName = branch?.name?.trim() || '';
    const dmArBranchAddressLine = [
      dmBranchName && !dmArAddress.includes(dmBranchName) ? `الفرع: ${dmBranchName}` : '',
      dmArAddress,
    ]
      .filter(Boolean)
      .join(' — ');

    const dmEnAddress = (
      tenant.settings.companyAddressEn ||
      branch?.address ||
      tenant.settings.companyAddress ||
      ''
    ).trim();
    const dmEnBranchAddressLine = [
      dmBranchName && !dmEnAddress.includes(dmBranchName) ? `Branch: ${dmBranchName}` : '',
      dmEnAddress,
    ]
      .filter(Boolean)
      .join(' — ');

    const dmPhone = (branch?.phone || tenant.settings.companyPhone || '').trim();
    const dmEmail = (tenant.settings.companyEmail || '').trim();
    const dmExtraAr = (tenant.settings.companyExtraAr || '').trim();
    const dmExtraEn = (tenant.settings.companyExtraEn || '').trim();

    const dmShowLineNo = tpl.showLineNumberColumn ?? true;
    const dmShowBarcode = tpl.showBarcodeColumn ?? false;
    const dmShowUnit = tpl.showUnitColumn ?? true;
    const dmShowUnitPrice = tpl.showUnitPriceColumn ?? true;
    const dmShowEnglishName = (tpl.showEnglishNameColumn ?? true) && showEnglish;
    const dmShowNotes = (tpl.showInvoiceNotes ?? true) && Boolean(invoice.invoiceNotes?.trim() || invoice.invoiceNotesEn?.trim());

    const dmColsCount =
      2 +
      (dmShowLineNo ? 1 : 0) +
      (dmShowBarcode ? 1 : 0) +
      (dmShowUnit ? 1 : 0) +
      (dmShowUnitPrice ? 1 : 0) +
      (dmShowEnglishName ? 1 : 0);

    const dmSummaryCellsCount =
      2 +
      ((tpl.showDiscountColumn ?? true) ? 1 : 0) +
      (showDeliveryFeeRow ? 1 : 0) +
      (showTaxRow ? 1 : 0);

    return (
      <div
        dir="rtl"
        data-invoice-paper="letter"
        data-dot-matrix="true"
        data-eff-margins={JSON.stringify(effMargins)}
        className="invoice-print-letter-dotmatrix relative mx-auto bg-white text-black p-2 border border-black print:border-0"
        style={{
          fontFamily: dmFont,
          fontSize: `${Math.max(10, typo.tableBodyFontSize)}pt`,
          fontWeight: 700,
          lineHeight: 1.4,
          maxWidth: '190mm',
          width: '188mm',
          backgroundColor: '#ffffff',
          color: '#000000',
          boxSizing: 'border-box',
        }}
      >
        <style>{`@media print { @page dotmatrix-letter { size: letter portrait; margin: ${effMargins.top}mm ${effMargins.right}mm ${effMargins.bottom}mm ${effMargins.left}mm; } .invoice-print-letter-dotmatrix { page: dotmatrix-letter; max-width: 190mm !important; width: 100% !important; margin: 0 auto !important; padding: 0 !important; font-family: "Courier New", "Lucida Console", monospace !important; font-weight: 700 !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } .invoice-print-letter-dotmatrix * { font-family: "Courier New", "Lucida Console", monospace !important; color: #000000 !important; background: #ffffff !important; background-image: none !important; border-color: #000000 !important; font-weight: 700 !important; box-shadow: none !important; } }`}</style>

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
              منطقة الطباعة ({effMargins.top}/{effMargins.right}/{effMargins.bottom}/{effMargins.left} مم · Letter Dot-Matrix)
            </span>
          </div>
        )}

        {/* 1. Full Monochrome Header (Supports Split & Centered Layouts + High-Contrast Logo + Bilingual Info) */}
        <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed', border: dmHeavyBorder }}>
          <tbody>
            {tpl.headerLayout === 'centered' ? (
              <tr>
                <td className="px-2.5 py-2 text-center" style={{ border: dmBorder }}>
                  {tpl.showLogo && (
                    <div className="mb-1.5">
                      <img
                        src={tenant.settings.logoDataUrl || '/icon.svg'}
                        alt={tenant.name}
                        className="inline-block border border-black p-0.5 bg-white object-contain"
                        style={{
                          width: '62px',
                          height: '62px',
                          filter: 'grayscale(100%) contrast(175%)',
                        }}
                      />
                    </div>
                  )}
                  <div style={{ fontSize: `${Math.max(13, typo.headerFontSize + 3)}pt`, fontWeight: 900 }}>
                    {tenant.name}
                  </div>
                  {tenant.settings.companyNameEn && (
                    <div dir="ltr" style={{ fontSize: '10.5pt', fontWeight: 800 }}>
                      {tenant.settings.companyNameEn}
                    </div>
                  )}
                  <div style={{ fontSize: '9.5pt' }}>
                    {[
                      tpl.showBranchInfo ? dmArBranchAddressLine : '',
                      tpl.showBranchInfo && dmPhone ? `هاتف: ${dmPhone}` : '',
                      tpl.showBranchInfo && dmEmail ? dmEmail : '',
                      tpl.showTaxNumber && tenant.settings.companyTaxNumber
                        ? `ضريبي: ${tenant.settings.companyTaxNumber}`
                        : '',
                      tpl.showCommercialReg && tenant.settings.companyCommercialReg
                        ? `س.ت: ${tenant.settings.companyCommercialReg}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {dmExtraAr && (
                    <div className="whitespace-pre-line" style={{ fontSize: '9pt' }}>
                      {dmExtraAr}
                    </div>
                  )}
                  {dmExtraEn && (
                    <div dir="ltr" className="whitespace-pre-line" style={{ fontSize: '9pt' }}>
                      {dmExtraEn}
                    </div>
                  )}
                </td>
              </tr>
            ) : (
              <tr>
                {/* Arabic Details (Right) */}
                <td
                  className="px-2 py-1.5 text-right align-top"
                  style={{ width: tpl.showLogo ? '41%' : '50%', border: dmBorder }}
                >
                  <div style={{ fontSize: `${Math.max(12, typo.headerFontSize + 2)}pt`, fontWeight: 900 }}>
                    {tenant.name}
                  </div>
                  {tpl.showBranchInfo && dmArBranchAddressLine && (
                    <div style={{ fontSize: '9.5pt' }}>{dmArBranchAddressLine}</div>
                  )}
                  {tpl.showBranchInfo && (dmPhone || dmEmail) && (
                    <div style={{ fontSize: '9pt' }}>
                      {dmPhone ? (
                        <span>
                          هاتف: <span dir="ltr">{dmPhone}</span>
                        </span>
                      ) : null}
                      {dmPhone && dmEmail ? ' · ' : ''}
                      {dmEmail ? <span dir="ltr">{dmEmail}</span> : null}
                    </div>
                  )}
                  {((tpl.showCommercialReg && tenant.settings.companyCommercialReg) ||
                    (tpl.showTaxNumber && tenant.settings.companyTaxNumber)) && (
                    <div style={{ fontSize: '9pt' }}>
                      {tpl.showCommercialReg && tenant.settings.companyCommercialReg
                        ? `س.ت: ${tenant.settings.companyCommercialReg}`
                        : ''}
                      {tpl.showCommercialReg &&
                      tenant.settings.companyCommercialReg &&
                      tpl.showTaxNumber &&
                      tenant.settings.companyTaxNumber
                        ? ' · '
                        : ''}
                      {tpl.showTaxNumber && tenant.settings.companyTaxNumber
                        ? `ضريبي: ${tenant.settings.companyTaxNumber}`
                        : ''}
                    </div>
                  )}
                  {dmExtraAr && (
                    <div className="whitespace-pre-line" style={{ fontSize: '8.5pt' }}>
                      {dmExtraAr}
                    </div>
                  )}
                </td>

                {/* Monochrome High-Contrast Logo (Center) */}
                {tpl.showLogo && (
                  <td
                    className="px-1.5 py-1.5 text-center align-middle"
                    style={{ width: '18%', border: dmBorder }}
                  >
                    <img
                      src={tenant.settings.logoDataUrl || '/icon.svg'}
                      alt={tenant.name}
                      className="mx-auto border border-black p-0.5 bg-white object-contain"
                      style={{
                        width: '66px',
                        height: '66px',
                        filter: 'grayscale(100%) contrast(175%)',
                      }}
                    />
                  </td>
                )}

                {/* English Details (Left) */}
                <td
                  className="px-2 py-1.5 text-left align-top"
                  dir="ltr"
                  style={{ width: tpl.showLogo ? '41%' : '50%', border: dmBorder }}
                >
                  <div style={{ fontSize: `${Math.max(11.5, typo.headerFontSize + 1.5)}pt`, fontWeight: 900 }}>
                    {tenant.settings.companyNameEn || tenant.name}
                  </div>
                  {tpl.showBranchInfo && dmEnBranchAddressLine && (
                    <div style={{ fontSize: '9.5pt' }}>{dmEnBranchAddressLine}</div>
                  )}
                  {tpl.showBranchInfo && (dmPhone || dmEmail) && (
                    <div style={{ fontSize: '9pt' }}>
                      {dmPhone ? `Tel: ${dmPhone}` : ''}
                      {dmPhone && dmEmail ? ' · ' : ''}
                      {dmEmail ? `Email: ${dmEmail}` : ''}
                    </div>
                  )}
                  {((tpl.showCommercialReg && tenant.settings.companyCommercialReg) ||
                    (tpl.showTaxNumber && tenant.settings.companyTaxNumber)) && (
                    <div style={{ fontSize: '9pt' }}>
                      {tpl.showCommercialReg && tenant.settings.companyCommercialReg
                        ? `CR: ${tenant.settings.companyCommercialReg}`
                        : ''}
                      {tpl.showCommercialReg &&
                      tenant.settings.companyCommercialReg &&
                      tpl.showTaxNumber &&
                      tenant.settings.companyTaxNumber
                        ? ' · '
                        : ''}
                      {tpl.showTaxNumber && tenant.settings.companyTaxNumber
                        ? `VAT: ${tenant.settings.companyTaxNumber}`
                        : ''}
                    </div>
                  )}
                  {dmExtraEn && (
                    <div className="whitespace-pre-line" style={{ fontSize: '8.5pt' }}>
                      {dmExtraEn}
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* 2. Document Type Strip & Header Note */}
        <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed', border: dmHeavyBorder }}>
          <tbody>
            <tr>
              <td className="px-2.5 py-1 text-right" style={{ width: '56%', border: dmBorder }}>
                <div style={{ fontSize: `${Math.max(12.5, typo.titleFontSize - 2)}pt`, fontWeight: 900 }}>
                  {resolvedArTitle}
                </div>
                {resolvedEnTitle && (
                  <div dir="ltr" className="text-right" style={{ fontSize: '9pt', fontWeight: 800 }}>
                    {resolvedEnTitle}
                  </div>
                )}
              </td>
              <td className="px-2.5 py-1 text-left" style={{ width: '44%', border: dmBorder }}>
                <span className="inline-block border-2 border-black px-2 py-0.5" style={{ fontSize: '9.5pt', fontWeight: 900 }}>
                  {collectionStatusLabel}
                </span>
                {tpl.watermarkText?.trim() && (
                  <span className="mr-2 inline-block border border-black px-1.5 py-0.5" style={{ fontSize: '8.5pt' }}>
                    {tpl.watermarkText}
                  </span>
                )}
              </td>
            </tr>
            {tpl.headerNote?.trim() && (
              <tr>
                <td colSpan={2} className="px-2.5 py-1 text-center" style={{ border: dmBorder, fontSize: '9.5pt' }}>
                  {tpl.headerNote}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* 3. Full Customer Details + Invoice Metadata + Delivery & Collection Strips */}
        <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed', border: dmBorder, fontSize: '9.5pt' }}>
          <tbody>
            <tr>
              {tpl.showCustomerCard && (
                <td className="p-0 align-top" style={{ width: '50%', border: dmBorder }}>
                  <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
                    <tbody>
                      <tr>
                        <td
                          colSpan={2}
                          className="px-2 py-0.5 text-right"
                          style={{ borderBottom: dmHeavyBorder, fontWeight: 900 }}
                        >
                          بيانات العميل{showEnglish ? ' (CUSTOMER)' : ''}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-2 py-0.5" style={{ borderBottom: dmBorder }} colSpan={2}>
                          <strong>الاسم:</strong> {invoice.customerName || 'عميل نقدي'}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-2 py-0.5" style={{ width: '50%', borderBottom: dmBorder, borderLeft: dmBorder }}>
                          <strong>رقم الحساب:</strong> {customerAccountNo}
                        </td>
                        <td className="px-2 py-0.5" style={{ width: '50%', borderBottom: dmBorder }}>
                          {(tpl.showCustomerPhone ?? true) ? (
                            <>
                              <strong>الهاتف:</strong> <span dir="ltr">{customerPhone}</span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-2 py-0.5" style={{ borderBottom: dmBorder, borderLeft: dmBorder }}>
                          <strong>العنوان:</strong> {customerAddress}
                        </td>
                        <td className="px-2 py-0.5" style={{ borderBottom: dmBorder }}>
                          {tpl.showCustomerBalance && typeof customerBalance === 'number' ? (
                            <>
                              <strong>الرصيد:</strong> {fmtMoney(customerBalance)}
                            </>
                          ) : (tpl.showSalesRep ?? true) ? (
                            <>
                              <strong>المندوب:</strong> {salesRepDisplay}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                      {tpl.showCustomerBalance &&
                        typeof customerBalance === 'number' &&
                        (tpl.showSalesRep ?? true) && (
                          <tr>
                            <td colSpan={2} className="px-2 py-0.5">
                              <strong>المندوب:</strong> {salesRepDisplay}
                            </td>
                          </tr>
                        )}
                    </tbody>
                  </table>
                </td>
              )}

              <td
                className="p-0 align-top"
                style={{ width: tpl.showCustomerCard ? '50%' : '100%', border: dmBorder }}
              >
                <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
                  <tbody>
                    <tr>
                      <td
                        colSpan={2}
                        className="px-2 py-0.5 text-right"
                        style={{ borderBottom: dmHeavyBorder, fontWeight: 900 }}
                      >
                        بيانات الفاتورة{showEnglish ? ' (INVOICE INFO)' : ''}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-2 py-0.5" style={{ width: '55%', borderBottom: dmBorder, borderLeft: dmBorder }}>
                        <strong>رقم الفاتورة:</strong> <span dir="ltr">{invoice.invoiceNumber}</span>
                      </td>
                      <td className="px-2 py-0.5" style={{ width: '45%', borderBottom: dmBorder }}>
                        <strong>العملة:</strong> {currency}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-2 py-0.5" style={{ borderBottom: dmBorder, borderLeft: dmBorder }}>
                        <strong>التاريخ:</strong>{' '}
                        <span dir="ltr">
                          {invoice.invoiceDate && invoice.invoiceDate !== invoice.createdAt.slice(0, 10)
                            ? invoice.invoiceDate
                            : formatDateTimeEn(invoice.createdAt)}
                        </span>
                      </td>
                      <td className="px-2 py-0.5" style={{ borderBottom: dmBorder }}>
                        <strong>الدفع:</strong> {paymentMethodDisplay}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-2 py-0.5" style={{ borderBottom: dmBorder, borderLeft: dmBorder }}>
                        {(tpl.showWarehouseInfo ?? true) ? (
                          <>
                            <strong>الفرع/المخزن:</strong> {invoice.warehouseName || branch?.name || '—'}
                          </>
                        ) : (
                          <>
                            <strong>المرجع:</strong> {invoice.offlineInvoiceNumber || '—'}
                          </>
                        )}
                      </td>
                      <td className="px-2 py-0.5" style={{ borderBottom: dmBorder }}>
                        {(tpl.showCashierName ?? true) ? (
                          <>
                            <strong>أصدرها:</strong> {invoice.userName}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                    {((tpl.showDueDate && invoice.dueDate) ||
                      invoice.parentInvoiceNumber ||
                      (invoice.offlineInvoiceNumber && invoice.offlineInvoiceNumber !== invoice.invoiceNumber)) && (
                      <tr>
                        <td className="px-2 py-0.5" style={{ borderLeft: dmBorder }}>
                          {invoice.parentInvoiceNumber ? (
                            <>
                              <strong>أصل الفاتورة:</strong> <span dir="ltr">{invoice.parentInvoiceNumber}</span>
                            </>
                          ) : invoice.offlineInvoiceNumber && invoice.offlineInvoiceNumber !== invoice.invoiceNumber ? (
                            <>
                              <strong>أوفلاين:</strong> <span dir="ltr">{invoice.offlineInvoiceNumber}</span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-2 py-0.5">
                          {tpl.showDueDate && invoice.dueDate ? (
                            <>
                              <strong>الاستحقاق:</strong> <span dir="ltr">{invoice.dueDate}</span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>

        {/* Flush Delivery / Online Order Strip */}
        {(tpl.showDeliveryInfo ?? true) && hasDeliveryInfo && (
          <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed', border: dmBorder, fontSize: '9pt' }}>
            <tbody>
              <tr>
                <td className="px-2 py-1" style={{ width: '25%', border: dmBorder }}>
                  <strong>رقم الطلب:</strong> {invoice.onlineOrderNumber || 'طلب متجر'}
                </td>
                <td className="px-2 py-1" style={{ width: '25%', border: dmBorder }}>
                  <strong>السائق:</strong> {invoice.deliveryDriverName || '—'}
                </td>
                <td className="px-2 py-1" style={{ width: '25%', border: dmBorder }}>
                  <strong>المنطقة:</strong> {invoice.deliveryZoneName || '—'}
                </td>
                <td className="px-2 py-1" style={{ width: '25%', border: dmBorder }}>
                  <strong>التسليم:</strong> {invoice.driverCustodyPending ? 'عهدة قيد التسوية' : 'مُسلّم ومسوّى'}
                </td>
              </tr>
            </tbody>
          </table>
        )}

        {/* Flush Collection Banner */}
        {tpl.showCollectionBanner && (
          <table className="w-full border-collapse mb-1.5" style={{ tableLayout: 'fixed', border: dmBorder, fontSize: '9pt' }}>
            <tbody>
              <tr>
                <td className="px-2 py-1" style={{ width: '28%', border: dmBorder }}>
                  <strong>حالة التحصيل:</strong> {collectionStatusLabel}
                </td>
                <td className="px-2 py-1" style={{ width: '24%', border: dmBorder }}>
                  <strong>القيمة:</strong> {fmtMoney(invoice.netTotal)}
                </td>
                <td className="px-2 py-1" style={{ width: '24%', border: dmBorder }}>
                  <strong>المحصّل:</strong> {fmtMoney(collectedAmount)}
                </td>
                <td className="px-2 py-1" style={{ width: '24%', border: dmBorder }}>
                  <strong>المتبقي:</strong> {fmtMoney(remainingAmount)}
                </td>
              </tr>
            </tbody>
          </table>
        )}

        {/* 4. Line Items Table (Full Template Columns & Batches/Serials) */}
        <table className="w-full border-collapse mb-1.5 invoice-print-table" style={{ tableLayout: 'fixed', border: dmBorder }}>
          <thead>
            <tr style={{ fontSize: `${Math.max(9.5, typo.tableHeaderFontSize)}pt` }}>
              {dmShowLineNo && (
                <th className="px-1 py-1.5 text-center" style={{ width: '6%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                  #
                </th>
              )}
              <th className="px-2 py-1.5 text-right" style={{ border: dmBorder, borderBottom: dmHeavyBorder }}>
                المادة / الصنف
              </th>
              {dmShowBarcode && (
                <th className="px-1.5 py-1.5 text-center" style={{ width: '14%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                  الباركود
                </th>
              )}
              <th className="px-1 py-1.5 text-center" style={{ width: '9%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                الكمية
              </th>
              {dmShowUnit && (
                <th className="px-1 py-1.5 text-center" style={{ width: '10%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                  الوحدة
                </th>
              )}
              {dmShowUnitPrice && (
                <th className="px-1.5 py-1.5 text-left" style={{ width: '12%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                  السعر
                </th>
              )}
              <th className="px-1.5 py-1.5 text-left" style={{ width: '13%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                الإجمالي
              </th>
              {dmShowEnglishName && (
                <th className="px-1.5 py-1.5 text-left" dir="ltr" style={{ width: '16%', border: dmBorder, borderBottom: dmHeavyBorder }}>
                  Item Name
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((it, idx) => (
              <tr key={idx}>
                {dmShowLineNo && (
                  <td className="px-1 py-1 text-center" style={{ border: dmBorder }}>
                    {idx + 1}
                  </td>
                )}
                <td className="px-2 py-1 text-right break-words" style={{ border: dmBorder }}>
                  <strong>{it.productName}</strong>
                  {it.variantName ? ` (${it.variantName})` : ''}
                  {(it.batchNumber || (it.serialNumbers && it.serialNumbers.length > 0)) && (
                    <div dir="ltr" style={{ fontSize: '8.5pt' }}>
                      {[
                        it.batchNumber ? `Batch: ${it.batchNumber}` : '',
                        it.serialNumbers?.length ? `S/N: ${it.serialNumbers.join(', ')}` : '',
                      ]
                        .filter(Boolean)
                        .join(' | ')}
                    </div>
                  )}
                </td>
                {dmShowBarcode && (
                  <td className="px-1.5 py-1 text-center break-all" dir="ltr" style={{ border: dmBorder, fontSize: '9pt' }}>
                    {it.barcode || '—'}
                  </td>
                )}
                <td className="px-1 py-1 text-center" style={{ border: dmBorder }}>
                  {it.qty}
                </td>
                {dmShowUnit && (
                  <td className="px-1 py-1 text-center" style={{ border: dmBorder }}>
                    {it.unitName || 'قطعة'}
                  </td>
                )}
                {dmShowUnitPrice && (
                  <td className="px-1.5 py-1 text-left" style={{ border: dmBorder }}>
                    {fmtNum(it.unitPrice)}
                  </td>
                )}
                <td className="px-1.5 py-1 text-left" style={{ border: dmBorder, fontWeight: 900 }}>
                  {fmtNum(it.lineTotal)}
                </td>
                {dmShowEnglishName && (
                  <td className="px-1.5 py-1 text-left break-words" dir="ltr" style={{ border: dmBorder, fontSize: '9pt' }}>
                    {it.productNameEn || '—'}
                  </td>
                )}
              </tr>
            ))}
            {invoice.items.length === 0 && (
              <tr>
                <td colSpan={dmColsCount} className="px-2 py-2 text-center" style={{ border: dmBorder }}>
                  لا توجد أصناف
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* 5. Totals, Tafqeet & Payments Breakdown */}
        <table className="w-full border-collapse mb-1.5 invoice-keep-together" style={{ tableLayout: 'fixed', border: dmBorder }}>
          <tbody>
            <tr>
              <td className="px-2 py-1" style={{ border: dmBorder }}>
                <strong>المجموع:</strong> {fmtMoney(invoice.subtotal)}
              </td>
              {(tpl.showDiscountColumn ?? true) && (
                <td className="px-2 py-1" style={{ border: dmBorder }}>
                  <strong>الخصم:</strong> {fmtMoney(invoice.discount)}
                </td>
              )}
              {showDeliveryFeeRow && (
                <td className="px-2 py-1" style={{ border: dmBorder }}>
                  <strong>التوصيل:</strong> {fmtMoney(invoice.deliveryFee || 0)}
                </td>
              )}
              {showTaxRow && (
                <td className="px-2 py-1" style={{ border: dmBorder }}>
                  <strong>الضريبة:</strong> {fmtMoney(invoice.tax)}
                </td>
              )}
              <td
                className="px-2 py-1.5 text-left"
                style={{ border: dmHeavyBorder, fontSize: '11.5pt', fontWeight: 900 }}
              >
                {isReturn ? 'صافي المرتجع:' : 'الصافي:'} {fmtMoney(invoice.netTotal)}
              </td>
            </tr>
            {(tpl.showTafqeet ?? true) && (
              <tr>
                <td colSpan={dmSummaryCellsCount} className="px-2 py-1 text-right" style={{ border: dmBorder }}>
                  <strong>المبلغ كتابةً:</strong> {arabicTafqeet} ({invoice.items.length} صنف)
                </td>
              </tr>
            )}
            {tpl.showPaymentsBreakdown && invoice.payments?.length > 0 && (
              <tr>
                <td colSpan={dmSummaryCellsCount} className="px-2 py-1 text-right" style={{ border: dmBorder, fontSize: '9.5pt' }}>
                  <strong>{isReturn ? 'تفاصيل رد المبلغ:' : 'تفاصيل السداد:'}</strong>{' '}
                  {invoice.payments.map((p) => `${p.methodName}: ${fmtMoney(p.amount)}`).join(' · ')}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* 6. Notes, Terms, Recipient Line, Signatures, Footer Barcode & QR */}
        {dmShowNotes && (
          <table className="w-full border-collapse mb-1.5 invoice-keep-together" style={{ tableLayout: 'fixed', border: dmBorder, fontSize: '9.5pt' }}>
            <tbody>
              <tr>
                <td className="px-2 py-1 text-right whitespace-pre-line" style={{ border: dmBorder }}>
                  <strong>ملاحظات الفاتورة:</strong> {invoice.invoiceNotes?.trim() || '—'}
                </td>
                {showEnglish && (
                  <td dir="ltr" className="px-2 py-1 text-left whitespace-pre-line" style={{ border: dmBorder }}>
                    <strong>Notes:</strong> {invoice.invoiceNotesEn?.trim() || '—'}
                  </td>
                )}
              </tr>
            </tbody>
          </table>
        )}

        <table className="w-full border-collapse invoice-keep-together" style={{ tableLayout: 'fixed', border: dmBorder }}>
          <tbody>
            {tpl.termsText?.trim() && (
              <tr>
                <td colSpan={dmSigCount} className="px-2 py-1 text-right whitespace-pre-line" style={{ border: dmBorder, fontSize: '9pt' }}>
                  <strong>الشروط والأحكام:</strong> {tpl.termsText}
                </td>
              </tr>
            )}
            {tpl.showSignatures && (tpl.showRecipientLine ?? true) && (
              <tr>
                <td colSpan={dmSigCount} className="px-2 py-1.5 text-right" style={{ border: dmBorder, fontSize: '9.5pt' }}>
                  <strong>اسم المستلم{showEnglish ? ' (Recipient)' : ''}:</strong> __________________________________________
                </td>
              </tr>
            )}
            {tpl.showSignatures && (
              <tr>
                <td className="px-2 pt-2 pb-1 text-center" style={{ border: dmBorder }}>
                  <div>{tpl.signatureRightLabel || 'مدير المبيعات'}</div>
                  <div style={{ marginTop: '14px' }}>_______________</div>
                  <div style={{ fontSize: '8.5pt' }}>الاسم والتوقيع</div>
                </td>
                {dmSigCount === 3 && (
                  <td className="px-2 pt-2 pb-1 text-center" style={{ border: dmBorder }}>
                    <div>{tpl.signatureCenterLabel || 'المندوب'}</div>
                    <div style={{ marginTop: '14px' }}>_______________</div>
                    <div style={{ fontSize: '8.5pt' }}>الاسم والتوقيع</div>
                  </td>
                )}
                <td className="px-2 pt-2 pb-1 text-center" style={{ border: dmBorder }}>
                  <div>{tpl.signatureLeftLabel || 'أمين المخازن'}</div>
                  <div style={{ marginTop: '14px' }}>_______________</div>
                  <div style={{ fontSize: '8.5pt' }}>التوقيع والختم</div>
                </td>
              </tr>
            )}
            {(tpl.showBarcodeFooter || tpl.showQrCode || tpl.footerText?.trim() || tenant.settings.receiptFooter?.trim()) && (
              <tr>
                <td className="px-2 py-1.5 text-right align-middle" style={{ border: dmBorder }}>
                  {tpl.showBarcodeFooter && (
                    <BarcodeSvg value={invoice.invoiceNumber} height={28} width={1.25} fontSize={9} fontWeight="bold" />
                  )}
                </td>
                {dmSigCount === 3 && (
                  <td className="px-2 py-1.5 text-center align-middle" style={{ border: dmBorder }}>
                    {tpl.footerText?.trim() || tenant.settings.receiptFooter?.trim() || 'شكراً لتعاملكم معنا'}
                  </td>
                )}
                <td className="px-2 py-1.5 text-left align-middle" style={{ border: dmBorder }}>
                  {dmSigCount === 2 && (tpl.footerText?.trim() || tenant.settings.receiptFooter?.trim()) && (
                    <div className="mb-1 text-center">
                      {tpl.footerText?.trim() || tenant.settings.receiptFooter?.trim()}
                    </div>
                  )}
                  {tpl.showQrCode && (
                    <div className="inline-block">
                      <BarcodeSvg value={qrPayload} format="QR" height={44} />
                    </div>
                  )}
                </td>
              </tr>
            )}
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
