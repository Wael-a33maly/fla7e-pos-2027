import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  getConfiguredTemplateOptions,
  resolveInvoiceCategory,
  resolvePreferredTemplateKey,
} from '../services/printTemplates';
import type {
  AccountingVoucher,
  Invoice,
  InvoicePrintFormat,
  InvoicePrintTemplateKey,
  PurchaseInvoice,
} from '../types/pos';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import { printDocument } from '../utils/print';
import {
  buildInvoiceShareText,
  buildPurchaseShareText,
  buildVoucherShareText,
  buildWhatsAppShareUrl,
  exportSinglePurchaseDocCsv,
  exportSingleSalesInvoiceCsv,
  exportSingleVoucherCsv,
  shareOrCopyText,
} from '../utils/shareDocument';
import { BarcodeSvg } from './BarcodeSvg';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import {
  formatPageMarginCss,
  getRememberedInvoicePaper,
  resolveEffectivePrintPreferences,
  setRememberedInvoicePaper,
} from '../utils/invoicePrintA4';
import type { DefaultInvoicePaperOption } from '../types/pos';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { PdfShareMenu } from './ui/PdfShareMenu';

export type PreviewableStatementDoc =
  | { kind: 'invoice'; doc: Invoice }
  | { kind: 'purchase'; doc: PurchaseInvoice }
  | { kind: 'voucher'; doc: AccountingVoucher };

interface StatementDocPreviewModalProps {
  target: PreviewableStatementDoc | null;
  defaultTemplateKey?: InvoicePrintTemplateKey;
  defaultDotMatrix?: boolean;
  onClose: () => void;
}

export const StatementDocPreviewModal: React.FC<StatementDocPreviewModalProps> = ({
  target,
  defaultTemplateKey,
  defaultDotMatrix = false,
  onClose,
}) => {
  const {
    currentTenant,
    branches,
    customers,
    suppliers,
    salesReps,
    warehouses,
    formatMoney,
    notifyToast,
  } = usePos();

  const configuredTemplates = useMemo(
    () => getConfiguredTemplateOptions(currentTenant.settings),
    [currentTenant.settings]
  );

  const [paperChoice, setPaperChoice] = useState<DefaultInvoicePaperOption>(() =>
    getRememberedInvoicePaper(currentTenant.id, 'a4')
  );
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<InvoicePrintTemplateKey>('cash_a4');
  const [dotMatrixMode, setDotMatrixMode] = useState(false);
  const docPrintRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!target || target.kind !== 'invoice') return;
    const cat = resolveInvoiceCategory(target.doc);
    const prefKey =
      defaultTemplateKey ||
      resolvePreferredTemplateKey(currentTenant.settings, cat, target.doc.type);
    setSelectedTemplateKey(prefKey);
    if (defaultDotMatrix) {
      setPaperChoice('letter');
      setDotMatrixMode(true);
      return;
    }
    const tplOpt = configuredTemplates.find((t) => t.key === prefKey);
    if (tplOpt?.paperType === 'thermal') {
      setPaperChoice('thermal');
    } else {
      setPaperChoice(currentTenant.settings?.paperSize === 'letter' ? 'letter' : 'a4');
    }
    setDotMatrixMode(false);
  }, [target, defaultTemplateKey, defaultDotMatrix, currentTenant.settings, configuredTemplates]);

  if (!target) return null;

  const printFormatOverride: InvoicePrintFormat =
    paperChoice === 'thermal' ? 'thermal' : 'a4';

  const branchNameFor = (branchId?: string) =>
    branches.find((b) => b.id === branchId)?.name || '';

  const handlePrint = () => {
    const title =
      target.kind === 'invoice'
        ? target.doc.invoiceNumber
        : target.kind === 'purchase'
        ? target.doc.referenceNo
        : target.doc.voucherNumber;
    const isThermalDoc = target.kind === 'invoice' && paperChoice === 'thermal';
    const isLetterDoc = target.kind === 'invoice' && paperChoice === 'letter';
    const marginCss = formatPageMarginCss(
      resolveEffectivePrintPreferences(currentTenant.settings).marginsMm
    );
    printDocument(title, {
      target: docPrintRef.current,
      pageSize: isThermalDoc ? undefined : isLetterDoc ? 'letter portrait' : 'A4 portrait',
      pageMargin: isThermalDoc ? '0mm' : marginCss,
    });
  };

  const handleExportCsv = () => {
    if (target.kind === 'invoice') {
      const cust = customers.find((c) => c.id === target.doc.customerId);
      exportSingleSalesInvoiceCsv({
        invoice: target.doc,
        branchName: branchNameFor(target.doc.branchId),
        warehouseName:
          target.doc.warehouseName ||
          warehouses.find((w) => w.id === target.doc.warehouseId)?.name ||
          '',
        customerAccountNo: cust?.accountNumber || '',
        customerPhone: cust?.phone || '',
      });
      return;
    }
    if (target.kind === 'purchase') {
      const sup = suppliers.find((s) => s.id === target.doc.supplierId);
      exportSinglePurchaseDocCsv({
        purchase: target.doc,
        supplierTax: sup?.taxNumber || '',
        branchName: branchNameFor(target.doc.branchId),
      });
      return;
    }
    exportSingleVoucherCsv({
      voucher: target.doc,
      branchName: branchNameFor(target.doc.branchId),
    });
  };

  const shareText =
    target.kind === 'invoice'
      ? buildInvoiceShareText({
          companyName: currentTenant.name,
          invoice: target.doc,
          formatMoney,
        })
      : target.kind === 'purchase'
      ? buildPurchaseShareText({
          companyName: currentTenant.name,
          purchase: target.doc,
          formatMoney,
        })
      : buildVoucherShareText({
          companyName: currentTenant.name,
          voucher: target.doc,
          formatMoney,
        });

  const sharePhone =
    target.kind === 'invoice'
      ? customers.find((c) => c.id === target.doc.customerId)?.phone
      : target.kind === 'purchase'
      ? suppliers.find((s) => s.id === target.doc.supplierId)?.phone
      : target.doc.partyType === 'customer'
      ? customers.find((c) => c.id === target.doc.partyId)?.phone
      : target.doc.partyType === 'supplier'
      ? suppliers.find((s) => s.id === target.doc.partyId)?.phone
      : undefined;

  const modalTitle =
    target.kind === 'invoice'
      ? `${target.doc.type === 'return' ? 'مراجعة فاتورة مرتجع مبيعات' : 'مراجعة فاتورة مبيعات'} — ${target.doc.invoiceNumber}`
      : target.kind === 'purchase'
      ? `${target.doc.type === 'purchase_return' ? 'مراجعة مرتجع مشتريات' : 'مراجعة فاتورة مشتريات'} — ${target.doc.referenceNo}`
      : `${target.doc.type === 'receipt' ? 'مراجعة سند قبض' : target.doc.type === 'payment' ? 'مراجعة سند صرف' : 'مراجعة قيد يومية'} — ${target.doc.voucherNumber}`;

  const whatsappUrl = buildWhatsAppShareUrl(sharePhone, shareText);
  const decimals = currentTenant.settings.decimals ?? 3;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-2.5 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Actions */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print bg-slate-50/70 dark:bg-slate-950/60">
          <div className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
            {modalTitle}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {target.kind === 'invoice' && (
              <>
                <select
                  data-testid="statement-preview-template-select"
                  value={selectedTemplateKey}
                  onChange={(e) => {
                    const nextKey = e.target.value as InvoicePrintTemplateKey;
                    setSelectedTemplateKey(nextKey);
                    const picked = configuredTemplates.find((t) => t.key === nextKey);
                    if (picked) {
                      if (picked.paperType === 'thermal') {
                        setPaperChoice('thermal');
                        setDotMatrixMode(false);
                      } else if (paperChoice === 'thermal') {
                        setPaperChoice('a4');
                      }
                    }
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-semibold max-w-[210px]"
                >
                  {configuredTemplates.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setDotMatrixMode(false);
                      setPaperChoice('a4');
                      setRememberedInvoicePaper(currentTenant.id, 'a4');
                    }}
                    className={`px-2.5 py-1.5 font-semibold ${
                      paperChoice === 'a4'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    A4
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDotMatrixMode(false);
                      setPaperChoice('letter');
                      setRememberedInvoicePaper(currentTenant.id, 'letter');
                    }}
                    className={`px-2.5 py-1.5 font-semibold ${
                      paperChoice === 'letter' && !dotMatrixMode
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Letter
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPaperChoice('letter');
                      setDotMatrixMode(true);
                    }}
                    className={`px-2.5 py-1.5 font-semibold ${
                      dotMatrixMode
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Dot-Matrix
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDotMatrixMode(false);
                      setPaperChoice('thermal');
                      setRememberedInvoicePaper(currentTenant.id, 'thermal');
                    }}
                    className={`px-2.5 py-1.5 font-semibold ${
                      paperChoice === 'thermal'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    حراري
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() =>
                shareOrCopyText({
                  title: modalTitle,
                  text: shareText,
                  notify: notifyToast,
                })
              }
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>مشاركة</span>
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>واتساب</span>
            </a>
            <PdfShareMenu
              targetRef={docPrintRef}
              filename={
                target.kind === 'invoice'
                  ? `invoice-${target.doc.invoiceNumber}`
                  : target.kind === 'purchase'
                  ? `purchase-${target.doc.referenceNo}`
                  : `voucher-${target.doc.voucherNumber}`
              }
              title={modalTitle}
              shareText={shareText}
              phone={sharePhone}
              format={
                target.kind === 'invoice' && printFormatOverride === 'thermal'
                  ? 'thermal'
                  : 'a4'
              }
              compact
              notify={notifyToast}
            />
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-teal-700 text-white font-semibold inline-flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Body */}
        <div className="p-4 sm:p-6 overflow-x-auto overflow-y-auto bg-slate-100/70 dark:bg-slate-950/60 print:bg-white print:p-0">
          <div ref={docPrintRef}>
          {target.kind === 'invoice' && (() => {
            const pickedTpl = configuredTemplates.find((t) => t.key === selectedTemplateKey)?.template;
            return (
              <InvoicePrintDocument
                invoice={target.doc}
                tenant={currentTenant}
                branch={branches.find((b) => b.id === target.doc.branchId)}
                customers={customers}
                salesReps={salesReps}
                overrideFormat={printFormatOverride}
                overridePaperSize={paperChoice === 'letter' ? 'letter' : 'a4'}
                dotMatrix={paperChoice === 'letter' && dotMatrixMode}
                overrideTemplate={
                  pickedTpl
                    ? {
                        ...pickedTpl,
                        paperType: printFormatOverride === 'thermal' ? 'thermal' : 'a4',
                      }
                    : undefined
                }
              />
            );
          })()}

          {target.kind === 'purchase' && (() => {
            const p = target.doc;
            const sup = suppliers.find((s) => s.id === p.supplierId);
            const remaining = Number((p.totalAmount - p.paidAmount).toFixed(decimals));
            return (
              <div
                dir="rtl"
                className="mx-auto max-w-[794px] bg-white text-slate-900 border border-slate-300 rounded-xl p-6 space-y-4 print:border-0 print:rounded-none print:p-0"
              >
                <CompanyDocumentHeader
                  tenant={currentTenant}
                  branchLine={branchNameFor(p.branchId)}
                  subtitle={
                    p.type === 'purchase_return'
                      ? 'سند مرتجع مشتريات | Purchase Return'
                      : 'فاتورة مشتريات | Purchase Invoice'
                  }
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <span className="text-slate-500 block">رقم المرجع</span>
                    <strong className="font-mono-tabular">{p.referenceNo}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">تاريخ المستند</span>
                    <strong className="tabular-nums">{p.invoiceDate || formatDateEn(p.createdAt)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">المورد</span>
                    <strong>{p.supplierName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">الرقم الضريبي للمورد</span>
                    <strong className="font-mono-tabular">{sup?.taxNumber || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">الفرع</span>
                    <strong>{branchNameFor(p.branchId) || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">المخزن</span>
                    <strong>{p.warehouseName || warehouses.find((w) => w.id === p.warehouseId)?.name || '—'}</strong>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500 block">سُجّل بواسطة</span>
                    <strong>{p.userName} · {formatDateTimeEn(p.createdAt)}</strong>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-300 rounded-lg">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                      <tr>
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">الصنف</th>
                        <th className="py-2 px-3">المتغير</th>
                        <th className="py-2 px-3">الكمية</th>
                        <th className="py-2 px-3">تكلفة الوحدة</th>
                        <th className="py-2 px-3">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {p.items.map((it, idx) => (
                        <tr key={`${it.productId}_${it.variantId}_${idx}`}>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{idx + 1}</td>
                          <td className="py-2 px-3 font-semibold">{it.productName}</td>
                          <td className="py-2 px-3 text-slate-600">{it.variantName}</td>
                          <td className="py-2 px-3 tabular-nums font-semibold">{it.qty}</td>
                          <td className="py-2 px-3 tabular-nums">{formatMoney(it.unitCost)}</td>
                          <td className="py-2 px-3 tabular-nums font-bold">{formatMoney(it.lineTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <span className="text-slate-500 block">إجمالي المستند</span>
                    <strong className="text-base tabular-nums">{formatMoney(p.totalAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">
                      {p.type === 'purchase_return' ? 'المسترد نقداً/بنكياً' : 'المدفوع'}
                    </span>
                    <strong className="text-base tabular-nums text-emerald-700">{formatMoney(p.paidAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">المتبقي على الحساب</span>
                    <strong className={`text-base tabular-nums ${remaining > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
                      {formatMoney(remaining)}
                    </strong>
                  </div>
                </div>

                {p.notes && (
                  <div className="text-xs border border-slate-200 rounded-lg p-3 bg-white">
                    <span className="text-slate-500 font-semibold">ملاحظات: </span>
                    <span>{p.notes}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                  <BarcodeSvg value={p.referenceNo} height={36} width={1.35} displayValue />
                  <div className="text-[11px] text-slate-500">
                    تمت المراجعة بتاريخ {formatDateTimeEn(new Date())}
                  </div>
                </div>
              </div>
            );
          })()}

          {target.kind === 'voucher' && (() => {
            const v = target.doc;
            return (
              <div
                dir="rtl"
                className="mx-auto max-w-[794px] bg-white text-slate-900 border border-slate-300 rounded-xl p-6 space-y-4 print:border-0 print:rounded-none print:p-0"
              >
                <CompanyDocumentHeader
                  tenant={currentTenant}
                  branchLine={branchNameFor(v.branchId)}
                  subtitle={
                    v.type === 'receipt'
                      ? 'سند قبض مالي | Receipt Voucher'
                      : v.type === 'payment'
                      ? 'سند صرف مالي | Payment Voucher'
                      : 'قيد يومية محاسبي | Journal Voucher'
                  }
                />

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <span className="text-slate-500 block">رقم السند</span>
                    <strong className="font-mono-tabular">{v.voucherNumber}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">تاريخ السند</span>
                    <strong className="tabular-nums">{formatDateTimeEn(v.createdAt)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">القناة المالية</span>
                    <strong>{v.channel === 'cash' ? 'نقدي (الصندوق)' : 'تحويل بنكي'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">التصنيف / البند</span>
                    <strong>{v.category}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">الطرف</span>
                    <strong>{v.partyName || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">المرجع</span>
                    <strong className="font-mono-tabular">{v.referenceNo || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">من حساب</span>
                    <strong>{v.fromAccount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">إلى حساب</span>
                    <strong>{v.toAccount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">المبلغ الإجمالي</span>
                    <strong className="text-base tabular-nums text-teal-700">{formatMoney(v.amount)}</strong>
                  </div>
                </div>

                {v.lines && v.lines.length >= 2 && (
                  <div className="overflow-x-auto border border-slate-300 rounded-lg">
                    <table className="w-full text-xs text-right">
                      <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                        <tr>
                          <th className="py-2 px-3">رمز الحساب</th>
                          <th className="py-2 px-3">اسم الحساب</th>
                          <th className="py-2 px-3">مدين</th>
                          <th className="py-2 px-3">دائن</th>
                          <th className="py-2 px-3">البيان</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {v.lines.map((l, idx) => (
                          <tr key={idx}>
                            <td className="py-2 px-3 font-mono-tabular">{l.accountCode}</td>
                            <td className="py-2 px-3 font-semibold">{l.accountName}</td>
                            <td className="py-2 px-3 tabular-nums">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                            <td className="py-2 px-3 tabular-nums">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                            <td className="py-2 px-3 text-slate-600">{l.memo || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {v.status === 'voided' && (
                  <div className="text-xs rounded-lg border border-rose-300 bg-rose-50 text-rose-800 px-3 py-2 font-semibold">
                    هذا السند ملغى بقيد عكسي{v.voidReason ? ` — السبب: ${v.voidReason}` : ''}
                  </div>
                )}

                {v.notes && (
                  <div className="text-xs border border-slate-200 rounded-lg p-3 bg-white">
                    <span className="text-slate-500 font-semibold">البيان: </span>
                    <span>{v.notes}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                  <BarcodeSvg value={v.voucherNumber} height={36} width={1.35} displayValue />
                  <div className="text-[11px] text-slate-500">أعده: {v.userName}</div>
                </div>
              </div>
            );
          })()}
          </div>
        </div>
      </div>
    </div>
  );
};
