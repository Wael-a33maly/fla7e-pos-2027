import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Printer, Tag, X } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { LabelDataContext, resolveBarcodeValue, resolveElementText } from '../../services/printEngine';
import { LabelTemplate, PurchaseInvoice } from '../../types/pos';
import { BarcodeSvg } from '../BarcodeSvg';
import { printDocument } from '../../utils/print';

interface PurchaseLabelsPrintModalProps {
  purchase: PurchaseInvoice;
  onClose: () => void;
}

const SCALE_PX_PER_MM = 7;

/**
 * Automatically expands and prepares thermal barcode labels strictly for the
 * items present on a single purchase invoice using each line's exact quantity.
 */
export const PurchaseLabelsPrintModal: React.FC<PurchaseLabelsPrintModalProps> = ({
  purchase,
  onClose,
}) => {
  const {
    currentTenant,
    branches,
    categories,
    products,
    labelTemplates,
    notifyToast,
  } = usePos();

  const defaultTemplate = useMemo(
    () => labelTemplates.find((t) => t.isDefault) || labelTemplates[0],
    [labelTemplates]
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState(defaultTemplate?.id || '');
  const [printLayoutMode, setPrintLayoutMode] = useState<'roll' | 'a4_grid'>('roll');
  const labelsPrintRef = useRef<HTMLDivElement | null>(null);
  const autoPrintedRef = useRef(false);

  const activeTemplate: LabelTemplate | undefined = useMemo(
    () => labelTemplates.find((t) => t.id === selectedTemplateId) || defaultTemplate,
    [defaultTemplate, labelTemplates, selectedTemplateId]
  );

  const branchName = useMemo(
    () => branches.find((b) => b.id === purchase.branchId)?.name || '',
    [branches, purchase.branchId]
  );

  const expandedLabels = useMemo(() => {
    const rows: { key: string; ctx: LabelDataContext }[] = [];
    purchase.items.forEach((item, lineIdx) => {
      const qty = Math.max(0, Math.round(Number(item.qty || 0)));
      if (qty <= 0) return;

      const product = products.find((p) => p.id === item.productId);
      const variant = product?.variants.find((v) => v.id === item.variantId);
      if (!product || !variant) return;

      const categoryName = categories.find((c) => c.id === product.categoryId)?.name || 'عام';
      const ctx: LabelDataContext = {
        tenant: currentTenant,
        branchName,
        categoryName,
        product,
        variant,
      };
      for (let i = 0; i < qty; i += 1) {
        rows.push({
          key: `${lineIdx}_${variant.id}_${i}`,
          ctx,
        });
      }
    });
    return rows;
  }, [branchName, categories, currentTenant, products, purchase.items]);

  const itemSummary = useMemo(
    () =>
      purchase.items
        .map((it) => ({
          name: `${it.productName} (${it.variantName})`,
          qty: Math.max(0, Math.round(Number(it.qty || 0))),
          found: Boolean(
            products
              .find((p) => p.id === it.productId)
              ?.variants.find((v) => v.id === it.variantId)
          ),
        }))
        .filter((r) => r.qty > 0),
    [products, purchase.items]
  );

  const triggerLabelsPrint = () => {
    if (!activeTemplate || expandedLabels.length === 0) return;
    const isRoll = printLayoutMode === 'roll';
    printDocument(`ملصقات فاتورة المشتريات ${purchase.referenceNo}`, {
      target: labelsPrintRef.current,
      pageSize: isRoll ? `${activeTemplate.widthMm}mm ${activeTemplate.heightMm}mm` : 'A4 portrait',
      pageMargin: isRoll ? '0mm' : '8mm',
    });
  };

  // Automatically trigger browser print dialog once labels are mounted for this purchase invoice
  useEffect(() => {
    if (autoPrintedRef.current) return;
    if (!activeTemplate || expandedLabels.length === 0) return;
    autoPrintedRef.current = true;
    const timer = window.setTimeout(() => {
      printDocument(`ملصقات فاتورة المشتريات ${purchase.referenceNo}`, {
        target: labelsPrintRef.current,
        pageSize: `${activeTemplate.widthMm}mm ${activeTemplate.heightMm}mm`,
        pageMargin: '0mm',
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeTemplate, expandedLabels.length, purchase.referenceNo]);

  const handleReprint = () => {
    if (expandedLabels.length === 0) {
      notifyToast('warning', 'لا توجد أصناف مطابقة لطباعة ملصقاتها في هذه الفاتورة.');
      return;
    }
    triggerLabelsPrint();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-2.5 sm:p-4 print:static print:bg-transparent print:p-0">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden print:border-0 print:max-w-none print:max-h-none">
        {/* Header (hidden on print) */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <Tag className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-bold text-sm truncate">
                طباعة ملصقات فاتورة المشتريات — {purchase.referenceNo}
              </div>
              <div className="text-[11px] text-slate-500">
                تتم طباعة الأصناف الموجودة في الفاتورة فقط وبنفس أعدادها تلقائياً ({expandedLabels.length} ملصق)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setPrintLayoutMode('roll')}
                className={`px-2.5 py-1.5 ${
                  printLayoutMode === 'roll'
                    ? 'bg-teal-700 text-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                }`}
              >
                رول عمودي
              </button>
              <button
                type="button"
                onClick={() => setPrintLayoutMode('a4_grid')}
                className={`px-2.5 py-1.5 ${
                  printLayoutMode === 'a4_grid'
                    ? 'bg-teal-700 text-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                }`}
              >
                شبكة A4
              </button>
            </div>
            {labelTemplates.length > 1 && (
              <select
                value={activeTemplate?.id || ''}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-semibold"
              >
                {labelTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.widthMm}×{tpl.heightMm}mm)
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={handleReprint}
              disabled={!activeTemplate || expandedLabels.length === 0}
              className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة الآن</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary strip (hidden on print) */}
        <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 text-[11px] no-print">
          {itemSummary.map((row, idx) => (
            <span
              key={idx}
              className={`px-2 py-1 rounded border font-semibold ${
                row.found
                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
              }`}
            >
              {row.name} — <strong className="tabular-nums">{row.qty}</strong> ملصق
              {!row.found ? ' (صنف محذوف)' : ''}
            </span>
          ))}
        </div>

        {/* Printable Label Roll Surface */}
        <div className="p-4 sm:p-6 bg-slate-100 dark:bg-slate-950 overflow-y-auto flex-1 print:bg-white print:p-0 print:overflow-visible">
          {!activeTemplate ? (
            <div className="text-center py-10 text-xs text-slate-500">
              لا يوجد قالب ملصقات معرّف. يرجى إنشاء قالب من شاشة مصمم الملصقات أولاً.
            </div>
          ) : expandedLabels.length === 0 ? (
            <div className="text-center py-10 text-xs text-slate-500">
              لا توجد أصناف صالحة لطباعة الملصقات في هذه الفاتورة.
            </div>
          ) : (
            <div
              ref={labelsPrintRef}
              data-label-layout={printLayoutMode}
              className={
                printLayoutMode === 'roll'
                  ? 'label-roll-print-container flex flex-col items-center gap-3 print:block print:gap-0'
                  : 'label-grid-print-container flex flex-wrap gap-3 justify-center print:justify-start print:gap-1.5'
              }
            >
              {expandedLabels.map(({ key, ctx }) => {
                const pxPerMm = 96 / 25.4;
                const ratio = pxPerMm / SCALE_PX_PER_MM;
                return (
                  <div
                    key={key}
                    dir="rtl"
                    className={`relative bg-white text-slate-900 border border-slate-300 overflow-hidden shrink-0 print:border-0 ${
                      printLayoutMode === 'roll' ? 'label-roll-print-item mx-auto' : 'label-grid-print-item'
                    }`}
                    style={{
                      width: `${activeTemplate.widthMm}mm`,
                      height: `${activeTemplate.heightMm}mm`,
                    }}
                  >
                    {activeTemplate.elements.map((el) => {
                      const textVal = resolveElementText(el, ctx);
                      return (
                        <div
                          key={el.id}
                          style={{
                            position: 'absolute',
                            left: `${el.xMm}mm`,
                            top: `${el.yMm}mm`,
                            width: `${el.wMm}mm`,
                            height: `${el.hMm}mm`,
                            fontFamily: el.fontFamily,
                            fontSize: `${Math.max(7, el.fontSizePt * 1.45 * ratio)}px`,
                            fontWeight: el.fontWeight,
                            color: el.color,
                            textAlign: el.align,
                            transform: `rotate(${el.rotation}deg)`,
                          }}
                          className="flex items-center overflow-hidden"
                        >
                          {(el.type === 'fixed_text' || el.type === 'dynamic_field') && (
                            <span className="w-full truncate leading-tight">{textVal}</span>
                          )}
                          {(el.type === 'barcode' || el.type === 'qr') && (
                            <div className="w-full h-full flex items-center justify-center">
                              <BarcodeSvg
                                value={resolveBarcodeValue(el, ctx)}
                                format={el.type === 'qr' ? 'QR' : el.barcodeFormat || 'CODE128'}
                                height={Math.max(14, el.hMm * pxPerMm - 10)}
                                width={Math.max(0.8, 1.2 * ratio)}
                                fontSize={Math.max(6, Math.round(el.fontSizePt * ratio))}
                                fontFamily={el.fontFamily}
                                fontWeight={el.fontWeight}
                              />
                            </div>
                          )}
                          {el.type === 'line' && (
                            <div className="w-full h-[1.5px]" style={{ backgroundColor: el.color }} />
                          )}
                          {el.type === 'rect' && (
                            <div className="w-full h-full border" style={{ borderColor: el.color }} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
