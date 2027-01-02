import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Copy, FileDown, Info, Printer, X } from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  getConfiguredTemplateOptions,
  getInvoiceCategoryLabel,
  resolveInvoiceCategory,
  resolvePreferredTemplateKey,
} from '../services/printTemplates';
import type {
  DefaultInvoicePaperOption,
  Invoice,
  InvoicePrintModeOption,
  InvoicePrintTemplateKey,
} from '../types/pos';
import {
  formatPageMarginCss,
  getActivePrinterType,
  resolveEffectivePrintPreferences,
  resolvePreferredPrintMode,
} from '../utils/invoicePrintA4';
import { printDocument } from '../utils/print';
import { buildInvoiceShareText } from '../utils/shareDocument';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { PdfShareMenu } from './ui/PdfShareMenu';

export interface InvoicePrintModalProps {
  invoice: Invoice | null;
  onClose: () => void;
  defaultPaper?: DefaultInvoicePaperOption;
  defaultMode?: InvoicePrintModeOption;
}

export const InvoicePrintModal: React.FC<InvoicePrintModalProps> = ({
  invoice,
  onClose,
  defaultPaper,
  defaultMode,
}) => {
  const {
    currentTenant,
    currentBranch,
    branches,
    customers,
    salesReps,
    formatMoney,
    notifyToast,
  } = usePos();

  const printRef = useRef<HTMLDivElement>(null);
  const activePrinterType = getActivePrinterType(currentTenant.settings);
  const effectivePrefs = resolveEffectivePrintPreferences(currentTenant.settings);

  const computeInitialMode = (): InvoicePrintModeOption =>
    resolvePreferredPrintMode(invoice, currentTenant.settings, defaultMode || defaultPaper || null);

  const initialMode = computeInitialMode();
  const [paperMode, setPaperMode] = useState<DefaultInvoicePaperOption>(() =>
    initialMode === 'dot_matrix' ? 'letter' : initialMode
  );
  const [forceDotMatrix, setForceDotMatrix] = useState<boolean>(
    initialMode === 'dot_matrix' || activePrinterType === 'dot_matrix'
  );
  const [copies, setCopies] = useState<number>(() =>
    Math.max(1, Math.min(10, Number(currentTenant.settings?.invoicePrintCopies ?? 1)))
  );

  const configuredTemplates = useMemo(
    () => getConfiguredTemplateOptions(currentTenant.settings),
    [currentTenant.settings]
  );

  const [selectedTemplateKey, setSelectedTemplateKey] = useState<InvoicePrintTemplateKey>(() =>
    resolvePreferredTemplateKey(
      currentTenant.settings,
      invoice ? resolveInvoiceCategory(invoice) : 'cash',
      invoice?.type
    )
  );

  useEffect(() => {
    if (!invoice) return;
    const cat = resolveInvoiceCategory(invoice);
    const resolved = resolvePreferredPrintMode(
      invoice,
      currentTenant.settings,
      defaultMode || defaultPaper || null
    );
    const nextPaper: DefaultInvoicePaperOption =
      resolved === 'dot_matrix' ? 'letter' : resolved;
    setPaperMode(
      activePrinterType === 'dot_matrix' && nextPaper === 'thermal' ? 'letter' : nextPaper
    );
    setForceDotMatrix(resolved === 'dot_matrix' || activePrinterType === 'dot_matrix');
    setSelectedTemplateKey(
      resolvePreferredTemplateKey(currentTenant.settings, cat, invoice.type)
    );
    setCopies(
      Math.max(1, Math.min(10, Number(currentTenant.settings?.invoicePrintCopies ?? 1)))
    );
  }, [invoice, defaultPaper, defaultMode, currentTenant, activePrinterType]);

  if (!invoice) return null;

  const category = resolveInvoiceCategory(invoice);
  const preferredTplKey = resolvePreferredTemplateKey(
    currentTenant.settings,
    category,
    invoice.type
  );
  const selectedTemplateObj =
    configuredTemplates.find((t) => t.key === selectedTemplateKey)?.template;
  const configuredDefaultMode = resolvePreferredPrintMode(invoice, currentTenant.settings, null);
  const effectivePaper: DefaultInvoicePaperOption = paperMode;

  const isDotMatrixActive =
    effectivePaper === 'letter' && forceDotMatrix;

  const defaultModeLabel: Record<InvoicePrintModeOption, string> = {
    thermal: 'حراري',
    a4: 'A4',
    letter: 'Letter',
    dot_matrix: 'Dot-Matrix',
  };

  // Per-print override only — never persisted into settings or localStorage
  const handleSelectPaper = (next: DefaultInvoicePaperOption) => {
    if (next !== 'letter') {
      setForceDotMatrix(false);
    }
    setPaperMode(next);
  };

  const resolvePageSpec = () =>
    effectivePaper === 'thermal'
      ? undefined
      : effectivePaper === 'letter'
      ? 'letter portrait'
      : 'A4 portrait';

  const dynamicMarginCss = formatPageMarginCss(effectivePrefs.marginsMm);

  const handlePrint = () => {
    printDocument(`فاتورة-${invoice.invoiceNumber}`, {
      target: printRef.current,
      pageSize: resolvePageSpec(),
      pageMargin: effectivePaper === 'thermal' ? '0mm' : dynamicMarginCss,
      copies,
    });
  };

  const handleExportPdf = () => {
    notifyToast(
      'info',
      'اختر "Save as PDF / حفظ كملف PDF" في نافذة الطابعة مع إلغاء خيار التمدد (Fit-to-Page).'
    );
    printDocument(`PDF-فاتورة-${invoice.invoiceNumber}`, {
      target: printRef.current,
      pageSize: effectivePaper === 'thermal' ? 'A4 portrait' : resolvePageSpec(),
      pageMargin: dynamicMarginCss,
      copies,
    });
  };

  const invoiceBranch =
    branches.find((b) => b.id === invoice.branchId) || currentBranch;
  const customerPhone = customers.find((c) => c.id === invoice.customerId)?.phone;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 print-modal-backdrop"
      data-testid="invoice-print-modal"
    >
      <div
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full overflow-hidden flex flex-col max-h-[92dvh] print-modal-card ${
          effectivePaper === 'thermal' ? 'max-w-md' : 'max-w-4xl'
        }`}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {isDotMatrixActive
                ? `معاينة النقطية (Letter Dot-Matrix) ${invoice.invoiceNumber}`
                : effectivePaper === 'letter'
                ? `معاينة الفاتورة (Letter) ${invoice.invoiceNumber}`
                : effectivePaper === 'a4'
                ? `معاينة الفاتورة (A4) ${invoice.invoiceNumber}`
                : `معاينة الفاتورة الحرارية (${currentTenant.settings.receiptWidth}) ${invoice.invoiceNumber}`}
            </h3>

            <span
              className="text-[11px] font-semibold text-slate-500 dark:text-slate-400"
              data-testid="print-modal-default-hint"
            >
              · {getInvoiceCategoryLabel(category)} · الافتراضي: {defaultModeLabel[configuredDefaultMode]}
            </span>

            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
              <button
                type="button"
                data-testid="print-mode-thermal"
                onClick={() => {
                  setForceDotMatrix(false);
                  handleSelectPaper('thermal');
                }}
                className={`px-2.5 py-1 font-bold transition ${
                  effectivePaper === 'thermal'
                    ? 'bg-teal-700 text-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                حراري
              </button>
              <button
                type="button"
                data-testid="print-mode-a4"
                onClick={() => handleSelectPaper('a4')}
                className={`px-2.5 py-1 font-bold transition ${
                  effectivePaper === 'a4'
                    ? 'bg-teal-700 text-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                A4
              </button>
              <button
                type="button"
                data-testid="print-mode-letter"
                onClick={() => {
                  setForceDotMatrix(false);
                  handleSelectPaper('letter');
                }}
                className={`px-2.5 py-1 font-bold transition ${
                  effectivePaper === 'letter' && !isDotMatrixActive
                    ? 'bg-teal-700 text-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                Letter
              </button>
              <button
                type="button"
                data-testid="print-mode-dot-matrix"
                onClick={() => {
                  handleSelectPaper('letter');
                  setForceDotMatrix(true);
                }}
                className={`px-2.5 py-1 font-bold transition ${
                  isDotMatrixActive
                    ? 'bg-teal-700 text-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                Dot-Matrix
              </button>
            </div>

            {effectivePaper === 'letter' && (
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 bg-slate-50 dark:bg-slate-950 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="dotmatrix-mode-toggle"
                  checked={isDotMatrixActive}
                  onChange={(e) => setForceDotMatrix(e.target.checked)}
                  className="accent-teal-700"
                />
                <span>نمط نقطي (Dot-Matrix)</span>
              </label>
            )}

            <select
              data-testid="print-modal-template-select"
              value={selectedTemplateKey}
              onChange={(e) => {
                const nextKey = e.target.value as InvoicePrintTemplateKey;
                setSelectedTemplateKey(nextKey);
                const picked = configuredTemplates.find((t) => t.key === nextKey);
                if (picked) {
                  if (picked.paperType === 'thermal') {
                    setForceDotMatrix(false);
                    handleSelectPaper('thermal');
                  } else if (effectivePaper === 'thermal') {
                    handleSelectPaper('a4');
                  }
                }
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px] font-semibold max-w-[210px]"
            >
              {configuredTemplates.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.key === preferredTplKey ? `★ ${opt.label} (المفضل)` : opt.label}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 bg-slate-50 dark:bg-slate-950">
              <Copy className="w-3 h-3" />
              <span>النسخ:</span>
              <input
                type="number"
                min={1}
                max={10}
                data-testid="print-copies-input"
                value={copies}
                onChange={(e) =>
                  setCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
                }
                className="w-10 bg-transparent text-center font-bold tabular-nums focus:outline-none"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
            aria-label="إغلاق المعاينة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Warnings & Browser Tips */}
        {activePrinterType === 'dot_matrix' && effectivePaper === 'a4' && (
          <div
            data-testid="dotmatrix-a4-warning"
            className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200 no-print"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>
                الطابعة النشطة نقطية (Dot-Matrix): يُنصح باستخدام مقاس Letter لتجنب قص الهوامش أو اختلال الأعمدة.
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                handleSelectPaper('letter');
                setForceDotMatrix(true);
              }}
              className="px-2.5 py-1 rounded-md bg-amber-700 text-white font-bold hover:bg-amber-800"
            >
              التبديل إلى Letter Dot-Matrix
            </button>
          </div>
        )}

        {isDotMatrixActive && (
          <div
            data-testid="dotmatrix-browser-tip"
            className="px-4 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 no-print"
          >
            <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>
              ملاحظة الطباعة النقطية: عطّل خيار Fit-to-Page / الملاءمة مع الصفحة في المتصفح واضبط الهوامش على الافتراضي، أو استخدم زر <strong>تصدير PDF</strong> لطباعة مضمونة من قارئ PDF.
            </span>
          </div>
        )}

        <div className="p-4 sm:p-5 bg-slate-100 dark:bg-slate-950 overflow-x-auto overflow-y-auto print-scroll-area print:bg-white print:p-0">
          <div ref={printRef}>
            <InvoicePrintDocument
              invoice={invoice}
              tenant={currentTenant}
              branch={invoiceBranch}
              customers={customers}
              salesReps={salesReps}
              overrideFormat={effectivePaper === 'thermal' ? 'thermal' : 'a4'}
              overridePaperSize={effectivePaper === 'letter' ? 'letter' : 'a4'}
              dotMatrix={isDotMatrixActive}
              overrideTemplate={
                selectedTemplateObj
                  ? {
                      ...selectedTemplateObj,
                      paperType: effectivePaper === 'thermal' ? 'thermal' : 'a4',
                    }
                  : undefined
              }
            />
          </div>
        </div>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            data-testid="invoice-print-execute-btn"
            onClick={handlePrint}
            className="flex-1 min-w-[140px] py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center justify-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>
              {isDotMatrixActive
                ? 'طباعة (Letter Dot-Matrix)'
                : effectivePaper === 'letter'
                ? 'طباعة الفاتورة (Letter)'
                : effectivePaper === 'a4'
                ? 'طباعة الفاتورة (A4)'
                : 'طباعة الإيصال الحراري'}
              {copies > 1 ? ` (${copies} نسخ)` : ''}
            </span>
          </button>

          <button
            type="button"
            data-testid="invoice-export-pdf-btn"
            onClick={handleExportPdf}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>تصدير PDF</span>
          </button>

          <PdfShareMenu
            targetRef={printRef}
            filename={`invoice-${invoice.invoiceNumber}`}
            title={`${invoice.type === 'return' ? 'مرتجع مبيعات' : 'فاتورة مبيعات'} ${invoice.invoiceNumber}`}
            shareText={buildInvoiceShareText({
              companyName: currentTenant.name,
              invoice,
              formatMoney,
            })}
            phone={customerPhone}
            format={effectivePaper === 'thermal' ? 'thermal' : 'a4'}
            notify={notifyToast}
          />

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
