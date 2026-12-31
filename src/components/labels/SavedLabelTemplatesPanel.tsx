import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  Eye,
  LayoutGrid,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { LabelTemplate } from '../../types/pos';
import { LabelDataContext, resolveBarcodeValue, resolveElementText } from '../../services/printEngine';
import { BarcodeSvg } from '../BarcodeSvg';
import { computeLabelElementMetrics } from '../../utils/print';

type TemplateSortKey = 'default_first' | 'name_asc' | 'updated_desc';

interface SavedLabelTemplatesPanelProps {
  templates: LabelTemplate[];
  tenantId: string;
  activeTemplateId: string;
  canDesign: boolean;
  previewContext?: LabelDataContext;
  onEditTemplate: (templateId: string) => void;
  onSetDefault: (templateId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
  onCreateTemplate: (tpl: LabelTemplate) => void;
}

const PRESETS = [
  { label: '50×30 مم (حراري)', w: 50, h: 30, cols: 1, rows: 1, dpi: 203 as const },
  { label: '38×25 مم (عمودين)', w: 38, h: 25, cols: 2, rows: 1, dpi: 203 as const },
  { label: '75×50 مم (كبير)', w: 75, h: 50, cols: 1, rows: 1, dpi: 203 as const },
  { label: 'A4 (3×8 شبكي)', w: 70, h: 35, cols: 3, rows: 8, dpi: 300 as const },
];

function formatUpdatedAt(iso?: string): string {
  if (!iso) return 'قالب محفوظ';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'قالب محفوظ';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toLocaleDateString();
  }
}

function getTemplateTypeLabel(tpl: LabelTemplate): string {
  if (tpl.rows > 1 || tpl.columns >= 3) return 'A4 / شبكي';
  if (tpl.columns === 2) return 'رول عمودين';
  return 'حراري قياسي';
}

export const SavedLabelTemplatesPanel: React.FC<SavedLabelTemplatesPanelProps> = ({
  templates,
  tenantId,
  activeTemplateId,
  canDesign,
  previewContext,
  onEditTemplate,
  onSetDefault,
  onDeleteTemplate,
  onCreateTemplate,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<TemplateSortKey>('default_first');
  const [pendingDelete, setPendingDelete] = useState<LabelTemplate | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<LabelTemplate | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Create modal form state
  const [newName, setNewName] = useState('');
  const [newWidth, setNewWidth] = useState(50);
  const [newHeight, setNewHeight] = useState(30);
  const [newCols, setNewCols] = useState(1);
  const [newRows, setNewRows] = useState(1);
  const [newGapX, setNewGapX] = useState(2);
  const [newGapY, setNewGapY] = useState(2);
  const [newDpi, setNewDpi] = useState<203 | 300>(203);
  const [newIsDefault, setNewIsDefault] = useState(false);
  const [createError, setCreateError] = useState('');

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = templates.filter((tpl) => {
      if (!q) return true;
      const sizeToken = `${tpl.widthMm}x${tpl.heightMm}`;
      const sizeTokenAr = `${tpl.widthMm}×${tpl.heightMm}`;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.id.toLowerCase().includes(q) ||
        sizeToken.includes(q) ||
        sizeTokenAr.includes(q) ||
        getTemplateTypeLabel(tpl).toLowerCase().includes(q)
      );
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'default_first') {
        if (Boolean(a.isDefault) !== Boolean(b.isDefault)) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name, 'ar');
      }
      if (sortBy === 'name_asc') {
        return a.name.localeCompare(b.name, 'ar');
      }
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [searchQuery, sortBy, templates]);

  const openCreateModal = () => {
    setNewName('');
    setNewWidth(50);
    setNewHeight(30);
    setNewCols(1);
    setNewRows(1);
    setNewGapX(2);
    setNewGapY(2);
    setNewDpi(203);
    setNewIsDefault(templates.length === 0);
    setCreateError('');
    setShowCreateModal(true);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setCreateError('يرجى إدخال اسم القالب.');
      return;
    }
    const w = Math.max(10, Math.min(210, Number(newWidth) || 50));
    const h = Math.max(10, Math.min(297, Number(newHeight) || 30));
    const cols = Math.max(1, Math.min(10, Number(newCols) || 1));
    const rows = Math.max(1, Math.min(20, Number(newRows) || 1));
    const parsedGapX = Number(newGapX);
    const parsedGapY = Number(newGapY);
    const gapXMm = Number.isFinite(parsedGapX) ? Math.max(0, Math.min(20, parsedGapX)) : 2;
    const gapYMm = Number.isFinite(parsedGapY) ? Math.max(0, Math.min(20, parsedGapY)) : 2;
    const now = new Date().toISOString();
    const tplId = `tpl_${Date.now().toString(36)}`;
    const isSmall = w < 20 || h < 15;
    const padX = isSmall ? 1 : 2;
    const boxW = Math.max(6, w - padX * 2);

    const tpl: LabelTemplate = {
      id: tplId,
      tenantId,
      name: trimmed,
      widthMm: w,
      heightMm: h,
      columns: cols,
      rows,
      gapXMm,
      gapYMm,
      dpi: newDpi,
      isDefault: newIsDefault || templates.length === 0,
      branchId: 'all',
      categoryId: 'all',
      updatedAt: now,
      elements: isSmall
        ? [
            {
              id: `el_${Date.now().toString(36)}_1`,
              type: 'dynamic_field',
              label: 'اسم المنتج',
              dynamicField: 'product_name',
              xMm: padX,
              yMm: 1,
              wMm: boxW,
              hMm: Math.max(2.5, Math.round(h * 0.3 * 10) / 10),
              fontFamily: 'Cairo',
              fontSizePt: 5,
              fontWeight: 'bold',
              color: '#0F172A',
              align: 'center',
              rotation: 0,
            },
            {
              id: `el_${Date.now().toString(36)}_3`,
              type: 'barcode',
              label: 'باركود',
              dynamicField: 'barcode',
              barcodeFormat: 'CODE128',
              xMm: padX,
              yMm: Math.max(4, Math.round(h * 0.35 * 10) / 10),
              wMm: boxW,
              hMm: Math.max(4, h - Math.max(4, Math.round(h * 0.35 * 10) / 10) - 1),
              fontFamily: 'IBM Plex Mono',
              fontSizePt: 5,
              fontWeight: 'normal',
              color: '#0F172A',
              align: 'center',
              rotation: 0,
            },
          ]
        : [
            {
              id: `el_${Date.now().toString(36)}_1`,
              type: 'dynamic_field',
              label: 'اسم المنتج',
              dynamicField: 'product_name',
              xMm: 2,
              yMm: 2,
              wMm: Math.max(14, w - 4),
              hMm: 6,
              fontFamily: 'Cairo',
              fontSizePt: 9,
              fontWeight: 'bold',
              color: '#0F172A',
              align: 'right',
              rotation: 0,
            },
            {
              id: `el_${Date.now().toString(36)}_2`,
              type: 'dynamic_field',
              label: 'السعر',
              dynamicField: 'price',
              xMm: 2,
              yMm: Math.max(8, Math.round(h * 0.28)),
              wMm: Math.max(14, w - 4),
              hMm: 6,
              fontFamily: 'IBM Plex Mono',
              fontSizePt: 10,
              fontWeight: 'bold',
              color: '#0F766E',
              align: 'center',
              rotation: 0,
            },
            {
              id: `el_${Date.now().toString(36)}_3`,
              type: 'barcode',
              label: 'باركود',
              dynamicField: 'barcode',
              barcodeFormat: 'CODE128',
              xMm: 3,
              yMm: Math.max(13, Math.round(h * 0.5)),
              wMm: Math.max(14, w - 6),
              hMm: Math.max(8, Math.round(h * 0.42)),
              fontFamily: 'IBM Plex Mono',
              fontSizePt: 8,
              fontWeight: 'normal',
              color: '#0F172A',
              align: 'center',
              rotation: 0,
            },
          ],
    };

    onCreateTemplate(tpl);
    setShowCreateModal(false);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بالاسم أو المقاس (مثال: 50×30)..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pr-9 pl-3 py-2 text-xs"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as TemplateSortKey)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold"
            aria-label="ترتيب القوالب"
          >
            <option value="default_first">الترتيب: الافتراضي أولاً</option>
            <option value="name_asc">الترتيب: الاسم (أ-ي)</option>
            <option value="updated_desc">الترتيب: الأحدث تعديلاً</option>
          </select>
        </div>

        {canDesign && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>إنشاء قالب جديد</span>
          </button>
        )}
      </div>

      {/* Templates Table / List */}
      {filteredTemplates.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-10 text-center space-y-2">
          <LayoutGrid className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
            لا توجد قوالب مطابقة للبحث
          </p>
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs text-teal-700 dark:text-teal-400 font-semibold hover:underline"
            >
              مسح البحث
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-bold">اسم القالب</th>
                  <th className="px-4 py-3 font-bold">النوع</th>
                  <th className="px-4 py-3 font-bold">الحجم / الدقة</th>
                  <th className="px-4 py-3 font-bold">العناصر</th>
                  <th className="px-4 py-3 font-bold">آخر تعديل</th>
                  <th className="px-4 py-3 font-bold">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTemplates.map((tpl) => {
                  const isActive = tpl.id === activeTemplateId;
                  const isOnlyOne = templates.length <= 1;
                  return (
                    <tr
                      key={tpl.id}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                        tpl.isDefault ? 'bg-teal-50/30 dark:bg-teal-950/15' : ''
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {tpl.name}
                          </span>
                          {tpl.isDefault && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300 text-[10px] font-bold">
                              <Star className="w-3 h-3 fill-current" />
                              الافتراضي
                            </span>
                          )}
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold">
                              مفتوح في المصمم
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-medium">
                        {getTemplateTypeLabel(tpl)}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-slate-700 dark:text-slate-300">
                        {tpl.widthMm}×{tpl.heightMm} مم · {tpl.dpi} DPI
                        {tpl.columns > 1 || tpl.rows > 1 ? ` (${tpl.columns}×${tpl.rows})` : ''}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-slate-600 dark:text-slate-400">
                        {tpl.elements.length} عنصر
                      </td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                        {formatUpdatedAt(tpl.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewTemplate(tpl)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-200"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>معاينة</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditTemplate(tpl.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-200"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                          {canDesign && !tpl.isDefault && (
                            <button
                              type="button"
                              onClick={() => onSetDefault(tpl.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-teal-800 dark:text-teal-300 font-semibold"
                            >
                              <Star className="w-3.5 h-3.5" />
                              <span>تعيين كافتراضي</span>
                            </button>
                          )}
                          {canDesign && (
                            <button
                              type="button"
                              disabled={isOnlyOne}
                              title={isOnlyOne ? 'لا يمكن حذف القالب الوحيد المتبقي' : 'حذف القالب'}
                              onClick={() => setPendingDelete(tpl)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>حذف</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                تأكيد حذف قالب الملصق
              </h3>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
              <p>
                هل أنت متأكد من حذف القالب <strong>"{pendingDelete.name}"</strong>؟ لن تتأثر أي منتجات أو فواتير مرتبطة.
              </p>
              {pendingDelete.isDefault && (
                <p className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold">
                  هذا هو القالب الافتراضي حالياً؛ عند الحذف سيتم تعيين قالب آخر كافتراضي تلقائياً.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingDelete.id;
                  setPendingDelete(null);
                  onDeleteTemplate(id);
                }}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Template Preview Modal */}
      {previewTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                    معاينة القالب: {previewTemplate.name}
                  </h3>
                  {previewTemplate.isDefault && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300 text-[10px] font-bold">
                      <Star className="w-3 h-3 fill-current" />
                      الافتراضي
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  المقاس: {previewTemplate.widthMm} × {previewTemplate.heightMm} مم · {previewTemplate.dpi} DPI
                  {previewTemplate.columns > 1 || previewTemplate.rows > 1
                    ? ` · شبكة ${previewTemplate.columns}×${previewTemplate.rows}`
                    : ''}{' '}
                  · {previewTemplate.elements.length} عنصر
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTemplate(null)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="إغلاق المعاينة"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 bg-slate-100 dark:bg-slate-950 flex flex-col items-center justify-center gap-3 min-h-[260px] overflow-auto">
              {previewContext ? (() => {
                const scale = Math.min(7.5, Math.max(4.5, 380 / Math.max(previewTemplate.widthMm, previewTemplate.heightMm * 1.4)));
                return (
                  <>
                    <div
                      dir="rtl"
                      className="relative bg-white text-slate-900 border border-slate-300 shadow-lg overflow-hidden shrink-0"
                      style={{
                        width: `${previewTemplate.widthMm * scale}px`,
                        height: `${previewTemplate.heightMm * scale}px`,
                      }}
                    >
                      {previewTemplate.elements.map((el) => {
                        const textVal = resolveElementText(el, previewContext);
                        const metrics = computeLabelElementMetrics(el, scale);
                        return (
                          <div
                            key={el.id}
                            style={{
                              position: 'absolute',
                              left: `${metrics.xPx}px`,
                              top: `${metrics.yPx}px`,
                              width: `${metrics.boxWidthPx}px`,
                              height: `${metrics.boxHeightPx}px`,
                              fontFamily: el.fontFamily,
                              fontSize: `${metrics.fontSizePx}px`,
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
                                  value={resolveBarcodeValue(el, previewContext)}
                                  format={el.type === 'qr' ? 'QR' : el.barcodeFormat || 'CODE128'}
                                  height={metrics.barcodeHeightPx}
                                  width={metrics.barcodeModuleWidthPx}
                                  boxWidthPx={metrics.boxWidthPx}
                                  boxHeightPx={metrics.boxHeightPx}
                                  dpi={previewTemplate.dpi}
                                  fontSize={metrics.barcodeCaptionFontPx}
                                  fontFamily={el.fontFamily}
                                  fontWeight={el.fontWeight}
                                />
                              </div>
                            )}
                            {el.type === 'line' && <div className="w-full h-[2px]" style={{ backgroundColor: el.color }} />}
                            {el.type === 'rect' && <div className="w-full h-full border-2" style={{ borderColor: el.color }} />}
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      معاينة تقريبية باستخدام بيانات: <strong>{previewContext.product.name}</strong> · الشركة: <strong>{previewContext.tenant.name}</strong>
                    </p>
                  </>
                );
              })() : (
                <div className="text-xs text-slate-500">لا توجد بيانات منتج لعرض المعاينة حالياً.</div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-500">
                آخر تعديل: <strong className="text-slate-700 dark:text-slate-300">{formatUpdatedAt(previewTemplate.updatedAt)}</strong>
              </div>
              <div className="flex items-center gap-2">
                {canDesign && !previewTemplate.isDefault && (
                  <button
                    type="button"
                    onClick={() => {
                      onSetDefault(previewTemplate.id);
                      setPreviewTemplate({ ...previewTemplate, isDefault: true });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold hover:bg-teal-50 dark:hover:bg-teal-950/40"
                  >
                    <Star className="w-3.5 h-3.5" />
                    <span>تعيين كافتراضي</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const id = previewTemplate.id;
                    setPreviewTemplate(null);
                    onEditTemplate(id);
                  }}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>فتح للتعديل</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTemplate(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create New Template Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                إنشاء قالب ملصق جديد
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Identity & Dimensions Summary Banner */}
            <div className="rounded-xl border border-teal-200 dark:border-teal-800/80 bg-teal-50/70 dark:bg-teal-950/35 p-3 flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                  بطاقة القالب الجديد
                </div>
                <div className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                  {newName.trim() || 'اسم القالب غير محدد بعد'}
                </div>
                <div className="text-[11px] font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                  المقاس: {Math.max(10, Math.min(210, Number(newWidth) || 50))} × {Math.max(10, Math.min(297, Number(newHeight) || 30))} مم · {newDpi} DPI
                  {newCols > 1 || newRows > 1 ? ` · (${newCols}×${newRows})` : ''}
                </div>
              </div>
              <div
                className="shrink-0 bg-white dark:bg-slate-900 border-2 border-dashed border-teal-600/70 rounded flex items-center justify-center text-[9px] font-mono-tabular font-bold text-teal-800 dark:text-teal-300"
                style={{
                  width: `${Math.max(36, Math.min(72, (Number(newWidth) || 50) * 0.95))}px`,
                  height: `${Math.max(24, Math.min(54, (Number(newHeight) || 30) * 0.95))}px`,
                }}
              >
                {Number(newWidth) || 50}×{Number(newHeight) || 30}
              </div>
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                اسم القالب
              </label>
              <input
                type="text"
                autoFocus
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (createError) setCreateError('');
                }}
                placeholder="مثال: ملصق عرض خاص 50×30"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              {createError && <p className="text-rose-600 mt-1 font-semibold">{createError}</p>}
            </div>

            <div>
              <label className="block mb-1.5 font-semibold text-slate-600 dark:text-slate-300">
                مقاسات جاهزة
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setNewWidth(p.w);
                      setNewHeight(p.h);
                      setNewCols(p.cols);
                      setNewRows(p.rows);
                      setNewDpi(p.dpi);
                    }}
                    className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-right"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block mb-1 text-slate-500">عرض (مم)</label>
                <input
                  type="number"
                  min={10}
                  max={210}
                  value={newWidth}
                  onChange={(e) => setNewWidth(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">ارتفاع (مم)</label>
                <input
                  type="number"
                  min={10}
                  max={297}
                  value={newHeight}
                  onChange={(e) => setNewHeight(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">أعمدة</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={newCols}
                  onChange={(e) => setNewCols(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">DPI</label>
                <select
                  value={newDpi}
                  onChange={(e) => setNewDpi(Number(e.target.value) as 203 | 300)}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1.5"
                >
                  <option value={203}>203</option>
                  <option value={300}>300</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block mb-1 text-slate-500">صفوف</label>
                <input
                  type="number"
                  aria-label="صفوف"
                  min={1}
                  max={20}
                  value={newRows}
                  onChange={(e) => setNewRows(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">فراغ X (مم)</label>
                <input
                  type="number"
                  aria-label="فراغ X (مم)"
                  min={0}
                  max={20}
                  step={0.5}
                  value={newGapX}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setNewGapX(Number.isFinite(v) ? Math.max(0, Math.min(20, v)) : 0);
                  }}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">فراغ Y (مم)</label>
                <input
                  type="number"
                  aria-label="فراغ Y (مم)"
                  min={0}
                  max={20}
                  step={0.5}
                  value={newGapY}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setNewGapY(Number.isFinite(v) ? Math.max(0, Math.min(20, v)) : 0);
                  }}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
              </div>
            </div>

            {((Number(newWidth) || 50) < 20 || (Number(newHeight) || 30) < 15) && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>تنبيه: المقاس أصغر من 20×15 مم — الباركود الصغير جداً قد لا يُمسح جيداً بقارئ الباركود.</span>
              </div>
            )}

            <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={newIsDefault}
                onChange={(e) => setNewIsDefault(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                تعيين كقالب افتراضي عند الطباعة
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
              >
                إنشاء وفتح في المصمم
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
