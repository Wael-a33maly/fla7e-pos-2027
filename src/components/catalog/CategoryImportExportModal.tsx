import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { Category } from '../../types/pos';
import { readExcelFileRows } from '../../utils/excelExport';
import {
  buildCategoryImportPlan,
  exportCategoriesTemplateExcel,
  parseRawCategoryRows,
  sortCategoriesParentsFirst,
  type CategoryImportPlan,
} from '../../utils/categoryImportExport';

interface CategoryImportModalProps {
  open: boolean;
  onClose: () => void;
}

export const CategoryImportModal: React.FC<CategoryImportModalProps> = ({ open, onClose }) => {
  const { currentTenant, categories, upsertCategoriesBulk, can, notifyToast } = usePos();
  const canCatalog = can('catalog.manage');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [plan, setPlan] = useState<CategoryImportPlan | null>(null);
  const [importing, setImporting] = useState(false);

  const orderedPreview = useMemo(() => plan?.rows || [], [plan]);

  if (!open) return null;

  const resetState = () => {
    setFileName('');
    setParseError(null);
    setPlan(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canCatalog) {
      notifyToast('error', 'ليست لديك صلاحية استيراد أو إدارة الفئات.');
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParseError(null);
    try {
      const buffer = await file.arrayBuffer();
      const rawObjects = await readExcelFileRows(buffer, file.name);
      const parsed = parseRawCategoryRows(rawObjects);
      if (parsed.length === 0) {
        setPlan(null);
        setParseError('الملف لا يحتوي على أي صفوف فئات صالحة. تأكد من عمود "اسم الفئة".');
        return;
      }
      setPlan(buildCategoryImportPlan(parsed, categories, currentTenant.id));
    } catch (err) {
      setPlan(null);
      setParseError(
        err instanceof Error
          ? err.message
          : 'تعذر قراءة الملف. تأكد من أنه ملف Excel (.xlsx) أو CSV صالح.'
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = () => {
    if (!canCatalog) {
      notifyToast('error', 'ليست لديك صلاحية استيراد أو إدارة الفئات.');
      return;
    }
    if (!plan || plan.validCount === 0) return;
    setImporting(true);
    try {
      const sorted = sortCategoriesParentsFirst(plan.rows);
      const batch: Category[] = sorted.map((row) => ({
        id: row.resolvedId,
        tenantId: currentTenant.id,
        parentId: row.resolvedParentId,
        name: row.name,
        sortOrder: row.sortOrder,
      }));
      upsertCategoriesBulk(batch);
      notifyToast(
        'success',
        `تم استيراد ${sorted.length} فئة بنجاح (${plan.createCount} جديدة · ${plan.updateCount} محدثة${
          plan.errorCount > 0 ? ` · تم تجاهل ${plan.errorCount} صف بها أخطاء` : ''
        }).`
      );
      handleClose();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 no-print">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                استيراد فئات المنتجات من Excel / CSV
              </h3>
              <p className="text-[11px] text-slate-500">
                يدعم الفئات الرئيسية والفرعية مع كشف الفئات الأب المفقودة ومنع الحلقات الدائرية تلقائياً (A←B←A).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="إغلاق"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
          {!canCatalog ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 dark:bg-rose-950/30 dark:border-rose-800 p-4 text-rose-700 dark:text-rose-300 font-semibold">
              ليست لديك صلاحية إدارة واستيراد فئات المنتجات.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 p-4">
                <div className="space-y-1">
                  <div className="font-bold text-slate-800 dark:text-slate-100">
                    {fileName ? `الملف المختار: ${fileName}` : 'اختر ملف Excel (.xlsx) أو CSV للمعاينة قبل الحفظ'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    الأعمدة المدعومة: المعرف، اسم الفئة، معرف الفئة الأب، الفئة الأب، الترتيب
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void exportCategoriesTemplateExcel(currentTenant.slug)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل نموذج .xlsx</span>
                  </button>
                  <label className="px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>اختيار ملف</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.csv"
                      onChange={(e) => void handleFileChange(e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {parseError && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 p-3 text-rose-700 dark:text-rose-300 flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {plan && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">إجمالي الصفوف</div>
                      <div className="text-lg font-bold tabular-nums mt-0.5">{plan.rows.length}</div>
                    </div>
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 p-3 bg-emerald-50/70 dark:bg-emerald-950/30">
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300">فئات جديدة</div>
                      <div className="text-lg font-bold tabular-nums mt-0.5 text-emerald-800 dark:text-emerald-200">
                        {plan.createCount}
                      </div>
                    </div>
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800 p-3 bg-amber-50/70 dark:bg-amber-950/30">
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">تحديث فئات حالية</div>
                      <div className="text-lg font-bold tabular-nums mt-0.5 text-amber-800 dark:text-amber-200">
                        {plan.updateCount}
                      </div>
                    </div>
                    <div className="rounded-xl border border-rose-200 dark:border-rose-800 p-3 bg-rose-50/70 dark:bg-rose-950/30">
                      <div className="text-[11px] text-rose-700 dark:text-rose-300">صفوف مرفوضة</div>
                      <div className="text-lg font-bold tabular-nums mt-0.5 text-rose-800 dark:text-rose-200">
                        {plan.errorCount}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto max-h-[340px]">
                      <table className="w-full text-xs text-right">
                        <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 sticky top-0">
                          <tr>
                            <th className="py-2 px-3">صف</th>
                            <th className="py-2 px-3">اسم الفئة</th>
                            <th className="py-2 px-3">الفئة الأب</th>
                            <th className="py-2 px-3">الترتيب</th>
                            <th className="py-2 px-3">الحالة / الملاحظة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {orderedPreview.map((r) => (
                            <tr
                              key={`${r.rowNumber}_${r.resolvedId}`}
                              className={r.status === 'error' ? 'bg-rose-50/60 dark:bg-rose-950/20' : ''}
                            >
                              <td className="py-2 px-3 tabular-nums text-slate-500">{r.rowNumber}</td>
                              <td className="py-2 px-3 font-semibold">{r.name}</td>
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                                {r.resolvedParentId ? `↳ ${r.parentRefLabel}` : r.parentRefLabel}
                              </td>
                              <td className="py-2 px-3 tabular-nums">{r.sortOrder}</td>
                              <td className="py-2 px-3">
                                {r.status === 'error' ? (
                                  <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-semibold">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    {r.error}
                                  </span>
                                ) : r.status === 'update' ? (
                                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-semibold">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    تحديث موجودة
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    إضافة جديدة
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950/50">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            إلغاء
          </button>
          <button
            type="button"
            disabled={!canCatalog || !plan || plan.validCount === 0 || importing}
            onClick={handleConfirmImport}
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {importing
                ? 'جاري الاستيراد...'
                : `استيراد الصفوف الصالحة (${plan?.validCount ?? 0})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
