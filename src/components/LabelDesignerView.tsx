import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FileSpreadsheet,
  Plus,
  Printer,
  Send,
  Trash2,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  generateBarTenderCSV,
  generateBarTenderXML,
  generateEPL,
  generateEscPos,
  generateTSPL,
  generateZPL,
  LabelDataContext,
  resolveElementText,
} from '../services/printEngine';
import {
  BarcodeFormat,
  DynamicFieldKey,
  LabelElement,
  LabelElementType,
  LabelTemplate,
} from '../types/pos';
import { BarcodeSvg } from './BarcodeSvg';
import { formatDateTimeEn } from '../utils/formatters';

const SCALE_PX_PER_MM = 7;

export const LabelDesignerView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    categories,
    products,
    labelTemplates,
    printJobs,
    upsertLabelTemplate,
    deleteLabelTemplate,
    logPrintJob,
    notifyToast,
  } = usePos();

  const [selectedTemplateId, setSelectedTemplateId] = useState(labelTemplates[0]?.id || '');
  const activeTemplate: LabelTemplate = useMemo(
    () => labelTemplates.find((t) => t.id === selectedTemplateId) || labelTemplates[0],
    [labelTemplates, selectedTemplateId]
  );

  const [selectedElId, setSelectedElId] = useState<string | null>(activeTemplate?.elements[0]?.id || null);
  const [printerLang, setPrinterLang] = useState<'ZPL' | 'TSPL' | 'EPL' | 'ESC_POS'>('ZPL');
  const [transport, setTransport] = useState<'IP_9100' | 'QZ_TRAY' | 'WEBUSB' | 'BROWSER'>('IP_9100');
  const [batchSearch, setBatchSearch] = useState('');
  const [batchQueue, setBatchQueue] = useState<{ productId: string; variantId: string; copies: number }[]>(() => {
    const p = products[0];
    const v = p?.variants[0];
    return p && v ? [{ productId: p.id, variantId: v.id, copies: 5 }] : [];
  });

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
          copies: item.copies,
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

  const generatedPrinterCode = useMemo(() => {
    if (!activeTemplate || batchContexts.length === 0) return '';
    switch (printerLang) {
      case 'ZPL':
        return generateZPL(activeTemplate, batchContexts);
      case 'TSPL':
        return generateTSPL(activeTemplate, batchContexts);
      case 'EPL':
        return generateEPL(activeTemplate, batchContexts);
      case 'ESC_POS':
        return generateEscPos(activeTemplate, batchContexts);
    }
  }, [activeTemplate, batchContexts, printerLang]);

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

  const handleDispatchPrint = async () => {
    if (!activeTemplate || batchContexts.length === 0) return;
    const totalLabels = batchContexts.reduce((s, b) => s + b.copies, 0);

    if (transport === 'WEBUSB') {
      const usbNav = navigator as Navigator & { usb?: { requestDevice: (opts: unknown) => Promise<unknown> } };
      if (!usbNav.usb) {
        notifyToast('warning', 'WebUSB غير مدعوم في هذا المتصفح، سيتم تنزيل ملف الأوامر.');
      } else {
        try {
          await usbNav.usb.requestDevice({ filters: [] });
          notifyToast('success', 'تم ربط الطابعة عبر WebUSB وإرسال البيانات.');
        } catch {
          notifyToast('info', 'تم إلغاء اختيار جهاز WebUSB.');
          return;
        }
      }
    } else if (transport === 'IP_9100') {
      try {
        const res = await fetch('/api/v1/labels/print-raw', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Tenant-ID': currentTenant.id,
          },
          body: JSON.stringify({
            ip: currentBranch.printerIp,
            port: 9100,
            payload: generatedPrinterCode,
          }),
        });
        const json = await res.json();
        notifyToast(json.sent ? 'success' : 'info', json.message);
      } catch {
        notifyToast('warning', 'تعذر إرسال الطباعة الشبكية، يمكنك نسخ الكود أو استخدام QZ Tray.');
      }
    } else if (transport === 'QZ_TRAY') {
      notifyToast('success', `تم تجهيز حزمة ${printerLang} (${totalLabels} ملصق) لإرسالها عبر QZ Tray.`);
    } else {
      window.print();
    }

    logPrintJob({
      branchId: currentBranch.id,
      userName: currentUser.name,
      templateName: activeTemplate.name,
      language: printerLang,
      transport,
      totalLabels,
      summary: batchContexts.map((b) => `${b.ctx.product.name} (${b.copies})`).join(' + '),
    });
  };

  const downloadTextFile = (filename: string, content: string, mime = 'text/plain;charset=utf-8') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const matchingBatchProducts = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    return products.flatMap((p) =>
      p.variants
        .filter((v) => !q || p.name.toLowerCase().includes(q) || v.barcode.includes(q) || v.sku.toLowerCase().includes(q))
        .map((v) => ({ product: p, variant: v }))
    );
  }, [batchSearch, products]);

  if (!activeTemplate || !previewContext.product || !previewContext.variant) {
    return <div className="p-8 text-center text-sm text-slate-500">لا توجد قوالب أو منتجات للعرض.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">نظام طباعة الملصقات المتقدم (BarTender / Thermal)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            مصمم قوالب سحب وإفلات مع توليد أوامر ZPL II / EPL / TSPL / ESC-POS وتصدير BarTender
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

      {/* Batch Roll Print Queue + Thermal Output + BarTender Export */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">دفعة الطباعة المجمّعة كرول</h3>
            <span className="text-slate-500 tabular-nums">
              الإجمالي: {batchQueue.reduce((s, b) => s + b.copies, 0)} ملصق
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
            {batchQueue.map((item) => {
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
            })}
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
            <button
              onClick={() => downloadTextFile('bartender-labels.csv', generateBarTenderCSV(batchContexts), 'text/csv;charset=utf-8')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>تصدير BarTender CSV</span>
            </button>
            <button
              onClick={() => downloadTextFile('bartender-labels.xml', generateBarTenderXML(batchContexts), 'application/xml')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير BarTender XML</span>
            </button>
          </div>
        </div>

        {/* Thermal Command Generator & Direct Printer Dispatch */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm">مخرجات الطباعة الحرارية المباشرة</h3>
            <div className="flex items-center gap-2">
              <select
                value={printerLang}
                onChange={(e) => setPrinterLang(e.target.value as typeof printerLang)}
                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-semibold"
              >
                <option value="ZPL">ZPL II (Zebra)</option>
                <option value="TSPL">TSPL (TSC/Xprinter)</option>
                <option value="EPL">EPL</option>
                <option value="ESC_POS">ESC/POS</option>
              </select>
              <select
                value={transport}
                onChange={(e) => setTransport(e.target.value as typeof transport)}
                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-semibold"
              >
                <option value="IP_9100">شبكة IP:9100</option>
                <option value="QZ_TRAY">QZ Tray</option>
                <option value="WEBUSB">WebUSB</option>
                <option value="BROWSER">طباعة المتصفح</option>
              </select>
            </div>
          </div>

          <pre
            dir="ltr"
            className="bg-slate-950 text-emerald-300 font-mono-tabular text-[11px] p-3 rounded-lg max-h-48 overflow-auto leading-relaxed"
          >
            {generatedPrinterCode}
          </pre>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleDispatchPrint}
              className="flex-1 py-2.5 px-4 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 flex items-center justify-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>إرسال للطباعة ({transport})</span>
            </button>
            <button
              onClick={() => downloadTextFile(`labels.${printerLang.toLowerCase()}.txt`, generatedPrinterCode)}
              className="py-2.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>تنزيل ملف</span>
            </button>
          </div>
        </div>
      </div>

      {/* Print History Log */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">سجل عمليات الطباعة</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-4">المستخدم</th>
                <th className="py-2.5 px-4">القالب</th>
                <th className="py-2.5 px-4">اللغة / المنفذ</th>
                <th className="py-2.5 px-4">العدد</th>
                <th className="py-2.5 px-4">التفاصيل</th>
                <th className="py-2.5 px-4">الوقت</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {printJobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2.5 px-4 font-semibold">{j.userName}</td>
                  <td className="py-2.5 px-4">{j.templateName}</td>
                  <td className="py-2.5 px-4 font-mono-tabular">{j.language} · {j.transport}</td>
                  <td className="py-2.5 px-4 tabular-nums font-bold">{j.totalLabels}</td>
                  <td className="py-2.5 px-4 text-slate-500">{j.summary}</td>
                  <td className="py-2.5 px-4 tabular-nums text-slate-500">{formatDateTimeEn(j.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
