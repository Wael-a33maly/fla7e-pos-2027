import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Eye,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { LabelDataContext, resolveElementText } from '../services/printEngine';
import {
  BarcodeFormat,
  DynamicFieldKey,
  LabelElement,
  LabelElementType,
  LabelTemplate,
} from '../types/pos';
import { BarcodeSvg } from './BarcodeSvg';
import { printDocument } from '../utils/print';

const SCALE_PX_PER_MM = 7;
const CARD_PREVIEW_SCALE = 4.2;
const PRINT_SHEET_SCALE = 4.0;

export const LabelDesignerView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    categories,
    products,
    labelTemplates,
    upsertLabelTemplate,
    deleteLabelTemplate,
    can,
  } = usePos();

  const canDesignLabels = can('labels.design');
  const canPrintLabels = can('labels.print') || canDesignLabels;

  const [selectedTemplateId, setSelectedTemplateId] = useState(labelTemplates[0]?.id || '');
  const activeTemplate: LabelTemplate = useMemo(
    () => labelTemplates.find((t) => t.id === selectedTemplateId) || labelTemplates[0],
    [labelTemplates, selectedTemplateId]
  );

  const [selectedElId, setSelectedElId] = useState<string | null>(activeTemplate?.elements[0]?.id || null);
  const [batchSearch, setBatchSearch] = useState('');
  const [batchQueue, setBatchQueue] = useState<{ productId: string; variantId: string; copies: number }[]>(() => {
    const p = products[0];
    const v = p?.variants[0];
    return p && v ? [{ productId: p.id, variantId: v.id, copies: 5 }] : [];
  });
  const [showPrintPreviewModal, setShowPrintPreviewModal] = useState(false);

  // Drag state
  const dragRef = useRef<{ elId: string; startX: number; startY: number; origXMm: number; origYMm: number } | null>(null);

  const previewContext: LabelDataContext = useMemo(() => {
    const firstBatch = batchQueue[0];
    const prod = products.find((p) => p.id === firstBatch?.productId) || products[0];
    const variant = prod?.variants.find((v) => v.id === firstBatch?.variantId) || prod?.variants[0];
    const catName = categories.find((c) => c.id === prod?.categoryId)?.name || 'عام';
    return {
      tenant: currentTenant,
      branchName: currentBranch.name,
      categoryName: catName,
      product: prod,
      variant,
    };
  }, [batchQueue, categories, currentBranch.name, currentTenant, products]);

  const batchContexts = useMemo(() => {
    return batchQueue
      .map((item) => {
        const prod = products.find((p) => p.id === item.productId);
        const variant = prod?.variants.find((v) => v.id === item.variantId);
        if (!prod || !variant) return null;
        return {
          copies: Math.max(1, item.copies),
          ctx: {
            tenant: currentTenant,
            branchName: currentBranch.name,
            categoryName: categories.find((c) => c.id === prod.categoryId)?.name || 'عام',
            product: prod,
            variant,
          },
        };
      })
      .filter((x): x is { copies: number; ctx: LabelDataContext } => x !== null);
  }, [batchQueue, categories, currentBranch.name, currentTenant, products]);

  const totalBatchLabels = useMemo(
    () => batchContexts.reduce((sum, item) => sum + item.copies, 0),
    [batchContexts]
  );

  const expandedPrintableLabels = useMemo(() => {
    const list: { key: string; ctx: LabelDataContext }[] = [];
    batchContexts.forEach(({ copies, ctx }) => {
      for (let i = 0; i < copies; i += 1) {
        list.push({
          key: `${ctx.variant.id}_${i}`,
          ctx,
        });
      }
    });
    return list;
  }, [batchContexts]);

  const updateTemplate = (patch: Partial<LabelTemplate>) => {
    if (!activeTemplate) return;
    upsertLabelTemplate({ ...activeTemplate, ...patch });
  };

  const updateElement = (elId: string, patch: Partial<LabelElement>) => {
    if (!activeTemplate) return;
    const nextEls = activeTemplate.elements.map((e) => (e.id === elId ? { ...e, ...patch } : e));
    upsertLabelTemplate({ ...activeTemplate, elements: nextEls });
  };

  const addElement = (type: LabelElementType, dynamicField?: DynamicFieldKey) => {
    if (!activeTemplate) return;
    const newEl: LabelElement = {
      id: `el_${Date.now().toString(36)}`,
      type,
      label:
        type === 'fixed_text'
          ? 'نص ثابت'
          : type === 'barcode'
          ? 'باركود'
          : type === 'qr'
          ? 'رمز QR'
          : type === 'line'
          ? 'خط فاصل'
          : type === 'rect'
          ? 'مستطيل'
          : dynamicField || 'حقل متغير',
      text: type === 'fixed_text' ? 'عروض الهايبرماركت' : undefined,
      dynamicField: dynamicField || (type === 'barcode' ? 'barcode' : undefined),
      barcodeFormat: type === 'barcode' ? 'CODE128' : type === 'qr' ? 'QR' : undefined,
      xMm: 4,
      yMm: 4,
      wMm: type === 'qr' ? 14 : 32,
      hMm: type === 'line' ? 1 : type === 'qr' ? 14 : 8,
      fontFamily: 'Cairo',
      fontSizePt: 9,
      fontWeight: 'bold',
      color: '#0F172A',
      align: 'right',
      rotation: 0,
    };
    upsertLabelTemplate({ ...activeTemplate, elements: [...activeTemplate.elements, newEl] });
    setSelectedElId(newEl.id);
  };

  const selectedElement = activeTemplate?.elements.find((e) => e.id === selectedElId) || null;

  const matchingBatchProducts = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    return products.flatMap((p) =>
      p.variants
        .filter((v) => !q || p.name.toLowerCase().includes(q) || v.barcode.includes(q) || v.sku.toLowerCase().includes(q))
        .map((v) => ({ product: p, variant: v }))
    );
  }, [batchSearch, products]);

  const renderLabelCardSurface = (ctx: LabelDataContext, scale: number) => (
    <div
      dir="rtl"
      className="relative bg-white text-slate-900 border border-slate-300 overflow-hidden shrink-0"
      style={{
        width: `${activeTemplate.widthMm * scale}px`,
        height: `${activeTemplate.heightMm * scale}px`,
      }}
    >
      {activeTemplate.elements.map((el) => {
        const textVal = resolveElementText(el, ctx);
        const ratio = scale / SCALE_PX_PER_MM;
        return (
          <div
            key={el.id}
            style={{
              position: 'absolute',
              left: `${el.xMm * scale}px`,
              top: `${el.yMm * scale}px`,
              width: `${el.wMm * scale}px`,
              height: `${el.hMm * scale}px`,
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
                  value={ctx.variant.barcode}
                  format={el.type === 'qr' ? 'QR' : el.barcodeFormat || 'CODE128'}
                  height={Math.max(14, el.hMm * scale - 10)}
                  width={Math.max(0.8, 1.2 * ratio)}
                  fontSize={Math.max(6, Math.round(8 * ratio))}
                />
              </div>
            )}
            {el.type === 'line' && <div className="w-full h-[1.5px]" style={{ backgroundColor: el.color }} />}
            {el.type === 'rect' && <div className="w-full h-full border" style={{ borderColor: el.color }} />}
          </div>
        );
      })}
    </div>
  );

  if (!canPrintLabels) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">ليست لديك صلاحية الوصول إلى طباعة أو تصميم الملصقات</p>
        <p className="text-xs text-slate-500">تتطلب هذه الشاشة صلاحية طباعة أو تصميم ملصقات الباركود.</p>
      </div>
    );
  }

  if (!activeTemplate || !previewContext.product || !previewContext.variant) {
    return <div className="p-8 text-center text-sm text-slate-500">لا توجد قوالب أو منتجات للعرض.</div>;
  }

  return (
    <div className="space-y-6">
      {/* Main Workspace (hidden during print preview modal printing) */}
      <div className={showPrintPreviewModal ? 'space-y-6 no-print' : 'space-y-6'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">نظام طباعة الملصقات المتقدم</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              مصمم قوالب سحب وإفلات مع معاينة دفعة الطباعة المجمّعة كرول والطباعة المباشرة عبر الطابعة
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeTemplate.id}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              {labelTemplates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            {canDesignLabels && (
              <>
                <button
                  onClick={() => {
                    const copy: LabelTemplate = {
                      ...structuredClone(activeTemplate),
                      id: `tpl_${Date.now().toString(36)}`,
                      name: `${activeTemplate.name} (نسخة)`,
                      isDefault: false,
                    };
                    upsertLabelTemplate(copy);
                    setSelectedTemplateId(copy.id);
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ القالب</span>
                </button>
                <button
                  onClick={() => deleteLabelTemplate(activeTemplate.id)}
                  disabled={labelTemplates.length <= 1}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 text-rose-600 text-xs font-semibold disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Designer Workspace */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Toolbox & Presets */}
          <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
            <div>
              <div className="font-bold mb-2">مقاس الملصق (مم)</div>
              <div className="grid grid-cols-2 gap-1.5 mb-2">
                {[
                  { label: '38×25 مم', w: 38, h: 25, cols: 2 },
                  { label: '50×30 مم', w: 50, h: 30, cols: 1 },
                  { label: '75×50 مم', w: 75, h: 50, cols: 1 },
                  { label: 'A4 (3×8)', w: 70, h: 35, cols: 3 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    onClick={() => updateTemplate({ widthMm: preset.w, heightMm: preset.h, columns: preset.cols })}
                    className="py-1.5 px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <span className="text-[11px] text-slate-500">عرض</span>
                  <input
                    type="number"
                    value={activeTemplate.widthMm}
                    onChange={(e) => updateTemplate({ widthMm: Math.max(20, Number(e.target.value)) })}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                  />
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">ارتفاع</span>
                  <input
                    type="number"
                    value={activeTemplate.heightMm}
                    onChange={(e) => updateTemplate({ heightMm: Math.max(15, Number(e.target.value)) })}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                  />
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">DPI</span>
                  <select
                    value={activeTemplate.dpi}
                    onChange={(e) => updateTemplate({ dpi: Number(e.target.value) as 203 | 300 })}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1"
                  >
                    <option value={203}>203</option>
                    <option value={300}>300</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-bold">إضافة عناصر للملصق</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={() => addElement('dynamic_field', 'product_name')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1">
                  <Plus className="w-3 h-3" /> اسم المنتج
                </button>
                <button onClick={() => addElement('dynamic_field', 'price')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1">
                  <Plus className="w-3 h-3" /> السعر
                </button>
                <button onClick={() => addElement('fixed_text')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1">
                  <Plus className="w-3 h-3" /> نص ثابت
                </button>
                <button onClick={() => addElement('barcode')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1">
                  <Plus className="w-3 h-3" /> باركود
                </button>
                <button onClick={() => addElement('qr')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1">
                  <Plus className="w-3 h-3" /> QR / DataMatrix
                </button>
                <button onClick={() => addElement('line')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1">
                  <Plus className="w-3 h-3" /> خط فاصل
                </button>
                <button onClick={() => addElement('rect')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 flex items-center gap-1 col-span-2">
                  <Plus className="w-3 h-3" /> إطار مستطيل
                </button>
              </div>
            </div>
          </div>

          {/* Center Interactive Drag & Drop Canvas */}
          <div className="xl:col-span-5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col items-center justify-center min-h-[340px]">
            <div className="text-xs text-slate-500 mb-3">
              اسحب العناصر لتغيير موضعها — معاينة حية لـ: <strong>{previewContext.product.name}</strong>
            </div>

            <div
              dir="rtl"
              className="relative bg-white text-slate-900 shadow-md border border-slate-300 select-none overflow-hidden"
              style={{
                width: `${activeTemplate.widthMm * SCALE_PX_PER_MM}px`,
                height: `${activeTemplate.heightMm * SCALE_PX_PER_MM}px`,
                backgroundImage: 'radial-gradient(#cbd5e1 0.8px, transparent 0.8px)',
                backgroundSize: `${2 * SCALE_PX_PER_MM}px ${2 * SCALE_PX_PER_MM}px`,
              }}
              onPointerMove={(e) => {
                if (!dragRef.current) return;
                const dxMm = (e.clientX - dragRef.current.startX) / SCALE_PX_PER_MM;
                const dyMm = (e.clientY - dragRef.current.startY) / SCALE_PX_PER_MM;
                const nextX = Math.max(0, Math.round(dragRef.current.origXMm + dxMm));
                const nextY = Math.max(0, Math.round(dragRef.current.origYMm + dyMm));
                updateElement(dragRef.current.elId, { xMm: nextX, yMm: nextY });
              }}
              onPointerUp={() => {
                dragRef.current = null;
              }}
              onPointerLeave={() => {
                dragRef.current = null;
              }}
            >
              {activeTemplate.elements.map((el) => {
                const isSelected = el.id === selectedElId;
                const textVal = resolveElementText(el, previewContext);
                return (
                  <div
                    key={el.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedElId(el.id);
                      dragRef.current = {
                        elId: el.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origXMm: el.xMm,
                        origYMm: el.yMm,
                      };
                    }}
                    style={{
                      position: 'absolute',
                      left: `${el.xMm * SCALE_PX_PER_MM}px`,
                      top: `${el.yMm * SCALE_PX_PER_MM}px`,
                      width: `${el.wMm * SCALE_PX_PER_MM}px`,
                      height: `${el.hMm * SCALE_PX_PER_MM}px`,
                      fontFamily: el.fontFamily,
                      fontSize: `${el.fontSizePt * 1.45}px`,
                      fontWeight: el.fontWeight,
                      color: el.color,
                      textAlign: el.align,
                      transform: `rotate(${el.rotation}deg)`,
                      cursor: 'move',
                    }}
                    className={`flex items-center overflow-hidden ${
                      isSelected ? 'ring-2 ring-teal-600 bg-teal-50/30' : 'hover:ring-1 hover:ring-slate-400'
                    }`}
                  >
                    {(el.type === 'fixed_text' || el.type === 'dynamic_field') && (
                      <span className="w-full truncate leading-tight">{textVal}</span>
                    )}
                    {(el.type === 'barcode' || el.type === 'qr') && (
                      <div className="w-full h-full flex items-center justify-center">
                        <BarcodeSvg
                          value={previewContext.variant.barcode}
                          format={el.type === 'qr' ? 'QR' : el.barcodeFormat || 'CODE128'}
                          height={Math.max(20, el.hMm * SCALE_PX_PER_MM - 18)}
                          width={1.2}
                          fontSize={8}
                        />
                      </div>
                    )}
                    {el.type === 'line' && <div className="w-full h-[2px]" style={{ backgroundColor: el.color }} />}
                    {el.type === 'rect' && <div className="w-full h-full border-2" style={{ borderColor: el.color }} />}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Element Properties Inspector */}
          <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm">خصائص العنصر المحدد</span>
              {selectedElement && (
                <button
                  onClick={() => {
                    updateTemplate({ elements: activeTemplate.elements.filter((e) => e.id !== selectedElement.id) });
                    setSelectedElId(null);
                  }}
                  className="text-rose-600 font-semibold"
                >
                  حذف العنصر
                </button>
              )}
            </div>

            {!selectedElement ? (
              <div className="py-8 text-center text-slate-500">اضغط على أي عنصر في الملصق لتعديل خصائصه.</div>
            ) : (
              <div className="space-y-3">
                {selectedElement.type === 'fixed_text' && (
                  <div>
                    <label className="block mb-1 text-slate-500">النص</label>
                    <input
                      type="text"
                      value={selectedElement.text || ''}
                      onChange={(e) => updateElement(selectedElement.id, { text: e.target.value })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                  </div>
                )}

                {(selectedElement.type === 'dynamic_field' || selectedElement.type === 'barcode') && (
                  <div>
                    <label className="block mb-1 text-slate-500">الحقل المرتبط</label>
                    <select
                      value={selectedElement.dynamicField || 'product_name'}
                      onChange={(e) => updateElement(selectedElement.id, { dynamicField: e.target.value as DynamicFieldKey })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    >
                      <option value="product_name">اسم المنتج</option>
                      <option value="variant_name">اسم التباين</option>
                      <option value="price">السعر والعملة</option>
                      <option value="barcode">رقم الباركود</option>
                      <option value="category">الفئة</option>
                      <option value="sku">SKU</option>
                      <option value="branch_name">اسم الفرع</option>
                      <option value="tenant_name">اسم الشركة</option>
                    </select>
                  </div>
                )}

                {selectedElement.type === 'barcode' && (
                  <div>
                    <label className="block mb-1 text-slate-500">نوع الباركود</label>
                    <select
                      value={selectedElement.barcodeFormat || 'CODE128'}
                      onChange={(e) => updateElement(selectedElement.id, { barcodeFormat: e.target.value as BarcodeFormat })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    >
                      {['CODE128', 'CODE39', 'EAN13', 'EAN8', 'UPC', 'GS1_128', 'QR', 'DATAMATRIX'].map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-4 gap-2">
                  <div>
                    <label className="block mb-1 text-slate-500">X (مم)</label>
                    <input type="number" value={selectedElement.xMm} onChange={(e) => updateElement(selectedElement.id, { xMm: Number(e.target.value) })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">Y (مم)</label>
                    <input type="number" value={selectedElement.yMm} onChange={(e) => updateElement(selectedElement.id, { yMm: Number(e.target.value) })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">العرض</label>
                    <input type="number" value={selectedElement.wMm} onChange={(e) => updateElement(selectedElement.id, { wMm: Number(e.target.value) })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums" />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">الارتفاع</label>
                    <input type="number" value={selectedElement.hMm} onChange={(e) => updateElement(selectedElement.id, { hMm: Number(e.target.value) })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums" />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block mb-1 text-slate-500">الخط</label>
                    <select
                      value={selectedElement.fontFamily}
                      onChange={(e) => updateElement(selectedElement.id, { fontFamily: e.target.value as LabelElement['fontFamily'] })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                    >
                      <option value="Cairo">Cairo</option>
                      <option value="Tajawal">Tajawal</option>
                      <option value="IBM Plex Mono">Mono</option>
                      <option value="Arial">Arial</option>
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">الحجم (pt)</label>
                    <input
                      type="number"
                      value={selectedElement.fontSizePt}
                      onChange={(e) => updateElement(selectedElement.id, { fontSizePt: Number(e.target.value) })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">الدوران</label>
                    <select
                      value={selectedElement.rotation}
                      onChange={(e) => updateElement(selectedElement.id, { rotation: Number(e.target.value) as 0 | 90 | 180 | 270 })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                    >
                      <option value={0}>0°</option>
                      <option value={90}>90°</option>
                      <option value={180}>180°</option>
                      <option value={270}>270°</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block mb-1 text-slate-500">المحاذاة</label>
                    <select
                      value={selectedElement.align}
                      onChange={(e) => updateElement(selectedElement.id, { align: e.target.value as LabelElement['align'] })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                    >
                      <option value="right">يمين (RTL)</option>
                      <option value="center">وسط</option>
                      <option value="left">يسار</option>
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">الوزن</label>
                    <select
                      value={selectedElement.fontWeight}
                      onChange={(e) => updateElement(selectedElement.id, { fontWeight: e.target.value as 'normal' | 'bold' })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                    >
                      <option value="normal">عادي</option>
                      <option value="bold">عريض</option>
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">اللون</label>
                    <input
                      type="color"
                      value={selectedElement.color}
                      onChange={(e) => updateElement(selectedElement.id, { color: e.target.value })}
                      className="w-full h-7 rounded border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Batch Roll Queue & Single-Card Roll Preview with Red Quantity Circle */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Batch Queue Selection */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">دفعة الطباعة المجمّعة كرول</h3>
              <span className="text-slate-500 tabular-nums">
                الإجمالي: {totalBatchLabels} ملصق
              </span>
            </div>

            <input
              type="text"
              value={batchSearch}
              onChange={(e) => setBatchSearch(e.target.value)}
              placeholder="ابحث لإضافة منتج أو تباين لدفعة الطباعة..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />

            {batchSearch.trim() && (
              <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                {matchingBatchProducts.slice(0, 8).map(({ product, variant }) => (
                  <button
                    key={variant.id}
                    onClick={() => {
                      setBatchQueue((prev) => {
                        const exists = prev.find((x) => x.variantId === variant.id);
                        if (exists) return prev.map((x) => (x.variantId === variant.id ? { ...x, copies: x.copies + 1 } : x));
                        return [...prev, { productId: product.id, variantId: variant.id, copies: 5 }];
                      });
                      setBatchSearch('');
                    }}
                    className="w-full text-right px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between"
                  >
                    <span>{product.name} ({variant.name})</span>
                    <span className="font-mono-tabular text-slate-400">{variant.barcode}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {batchQueue.length === 0 ? (
                <div className="py-6 text-center text-slate-400">
                  ابحث عن منتج أعلاه لإضافته إلى دفعة الطباعة.
                </div>
              ) : (
                batchQueue.map((item) => {
                  const prod = products.find((p) => p.id === item.productId);
                  const vr = prod?.variants.find((v) => v.id === item.variantId);
                  if (!prod || !vr) return null;
                  return (
                    <div key={item.variantId} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{prod.name} ({vr.name})</div>
                        <div className="text-slate-400 font-mono-tabular">{vr.barcode}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="1"
                          value={item.copies}
                          onChange={(e) =>
                            setBatchQueue((prev) =>
                              prev.map((x) => (x.variantId === item.variantId ? { ...x, copies: Math.max(1, Number(e.target.value)) } : x))
                            )
                          }
                          className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center tabular-nums"
                        />
                        <button
                          onClick={() => setBatchQueue((prev) => prev.filter((x) => x.variantId !== item.variantId))}
                          className="text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={expandedPrintableLabels.length === 0}
                onClick={() => setShowPrintPreviewModal(true)}
                className="w-full py-2.5 px-4 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-40 flex items-center justify-center gap-2"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة ومعاينة الكل ({totalBatchLabels} ملصق)</span>
              </button>
            </div>
          </div>

          {/* Roll Card Preview: One Card Per Barcode with Red Circle Showing Quantity */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm">معاينة دفعة الطباعة المجمّعة كرول</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  يظهر كل باركود ككارت واحد مع دائرة حمراء توضح عدد النسخ المراد طباعتها
                </p>
              </div>
              <button
                type="button"
                disabled={expandedPrintableLabels.length === 0}
                onClick={() => setShowPrintPreviewModal(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold hover:bg-slate-800 disabled:opacity-40"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>معاينة الطباعة الكاملة ({totalBatchLabels})</span>
              </button>
            </div>

            {batchContexts.length === 0 ? (
              <div className="py-10 text-center text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                لا توجد ملصقات في دفعة الطباعة حالياً.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-2">
                {batchContexts.map(({ copies, ctx }) => (
                  <div
                    key={ctx.variant.id}
                    className="relative rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 p-3 flex flex-col items-center gap-2 shadow-sm hover:shadow-md transition-shadow"
                  >
                    {/* Red Circle with Quantity to Print */}
                    <div
                      title={`العدد المراد طباعته: ${copies}`}
                      className="absolute -top-2.5 -left-2.5 z-10 min-w-[28px] h-7 px-1.5 rounded-full bg-rose-600 text-white text-xs font-bold flex items-center justify-center shadow-md ring-2 ring-white dark:ring-slate-900 tabular-nums"
                    >
                      {copies}
                    </div>

                    <div className="overflow-hidden max-w-full flex items-center justify-center rounded shadow-xs">
                      {renderLabelCardSurface(ctx, CARD_PREVIEW_SCALE)}
                    </div>

                    <div className="w-full text-center pt-1 border-t border-slate-200/70 dark:border-slate-800">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {ctx.product.name} ({ctx.variant.name})
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono-tabular">
                        {ctx.variant.barcode}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Full Print Preview Modal (Expanded Labels Ready for Printer Selection & Print) */}
      {showPrintPreviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 print:static print:bg-white print:p-0 print:block">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl print:border-0 print:shadow-none print:max-h-none print:rounded-none">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/50 no-print">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  معاينة الطباعة الكاملة — إجمالي الملصقات: {expandedPrintableLabels.length} ملصق
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  مقاس الملصق: {activeTemplate.widthMm}×{activeTemplate.heightMm} مم · القالب: {activeTemplate.name}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printDocument()}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
                >
                  <Printer className="w-4 h-4" />
                  <span>اختيار الطابعة والطباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintPreviewModal(false)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto bg-slate-100 dark:bg-slate-950 print:bg-white print:p-0 print:overflow-visible">
              <div className="flex flex-wrap gap-3 justify-center print:justify-start print:gap-1.5">
                {expandedPrintableLabels.map((lbl) => (
                  <div key={lbl.key} className="bg-white shadow-xs print:shadow-none break-inside-avoid">
                    {renderLabelCardSurface(lbl.ctx, PRINT_SHEET_SCALE)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
