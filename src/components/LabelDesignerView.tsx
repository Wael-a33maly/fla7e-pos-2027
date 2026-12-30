import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Eye,
  FolderOpen,
  Grid3X3,
  Layers,
  Magnet,
  Maximize2,
  Minus,
  PenTool,
  Plus,
  Printer,
  Redo2,
  Save,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  generateEPL,
  generateEscPos,
  generateTSPL,
  generateZPL,
  LabelDataContext,
  resolveBarcodeValue,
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
import { SavedLabelTemplatesPanel } from './labels/SavedLabelTemplatesPanel';
import { printDocument } from '../utils/print';

const SCALE_PX_PER_MM = 7;
const CARD_PREVIEW_SCALE = 4.2;
const PRINT_SHEET_SCALE = 4.0;
const MAX_HISTORY = 40;

type PrinterLang = 'ZPL' | 'TSPL' | 'EPL' | 'ESC_POS';

const ELEMENT_TYPE_LABELS: Record<LabelElementType, string> = {
  fixed_text: 'نص ثابت',
  dynamic_field: 'حقل ديناميكي',
  barcode: 'باركود',
  qr: 'رمز QR',
  line: 'خط فاصل',
  rect: 'مستطيل',
  logo: 'شعار',
};

const DYNAMIC_FIELD_LABELS: Record<DynamicFieldKey, string> = {
  product_name: 'اسم المنتج',
  variant_name: 'اسم التباين',
  price: 'السعر والعملة',
  barcode: 'رقم الباركود',
  category: 'الفئة',
  sku: 'SKU',
  branch_name: 'اسم الفرع',
  tenant_name: 'اسم الشركة',
};

export const LabelDesignerView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    branches,
    categories,
    products,
    labelTemplates,
    upsertLabelTemplate,
    setDefaultLabelTemplate,
    deleteLabelTemplate,
    notifyToast,
    can,
  } = usePos();

  const canDesignLabels = can('labels.design');
  const canPrintLabels = can('labels.print') || canDesignLabels;

  const [subTab, setSubTab] = useState<'designer' | 'templates'>('designer');
  const defaultTemplate = useMemo(
    () => labelTemplates.find((t) => t.isDefault) || labelTemplates[0],
    [labelTemplates]
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState(defaultTemplate?.id || '');
  const activeTemplate: LabelTemplate = useMemo(
    () => labelTemplates.find((t) => t.id === selectedTemplateId) || defaultTemplate,
    [defaultTemplate, labelTemplates, selectedTemplateId]
  );

  const [selectedElId, setSelectedElId] = useState<string | null>(activeTemplate?.elements[0]?.id || null);
  const [batchSearch, setBatchSearch] = useState('');
  const [batchQueue, setBatchQueue] = useState<{ productId: string; variantId: string; copies: number }[]>(() => {
    const p = products[0];
    const v = p?.variants[0];
    return p && v ? [{ productId: p.id, variantId: v.id, copies: 5 }] : [];
  });
  const [showPrintPreviewModal, setShowPrintPreviewModal] = useState(false);
  const [labelPrintLayoutMode, setLabelPrintLayoutMode] = useState<'roll' | 'a4_grid'>('roll');
  const labelsPrintRef = useRef<HTMLDivElement | null>(null);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [codeLang, setCodeLang] = useState<PrinterLang>('ZPL');
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const [pendingHeaderDelete, setPendingHeaderDelete] = useState(false);

  // Canvas UX controls
  const [zoom, setZoom] = useState(1);
  const [showGrid, setShowGrid] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [guideLines, setGuideLines] = useState<{ xMm: number | null; yMm: number | null }>({
    xMm: null,
    yMm: null,
  });

  // Local undo/redo history stacks (cleared on explicit save or template change)
  const [pastHistory, setPastHistory] = useState<LabelElement[][]>([]);
  const [futureHistory, setFutureHistory] = useState<LabelElement[][]>([]);
  const clipboardElRef = useRef<LabelElement | null>(null);

  // Drag / resize state (quiet visual feedback instead of toast notifications)
  const interactionRef = useRef<{
    mode: 'move' | 'resize';
    elId: string;
    startX: number;
    startY: number;
    origXMm: number;
    origYMm: number;
    origWMm: number;
    origHMm: number;
    lastXMm: number;
    lastYMm: number;
    lastWMm: number;
    lastHMm: number;
    moved: boolean;
    startSnapshot: LabelElement[];
  } | null>(null);
  const [activeIndicator, setActiveIndicator] = useState<{
    elId: string;
    mode: 'move' | 'resize';
    xMm: number;
    yMm: number;
    wMm: number;
    hMm: number;
  } | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const lastAddedToastRef = useRef<string | null>(null);
  const canvasOuterRef = useRef<HTMLDivElement | null>(null);

  // Reset history when switching templates
  const switchTemplate = useCallback(
    (tplId: string) => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      const target = labelTemplates.find((t) => t.id === tplId);
      setSelectedTemplateId(tplId);
      setSelectedElId(target?.elements[0]?.id || null);
      setPastHistory([]);
      setFutureHistory([]);
      setGuideLines({ xMm: null, yMm: null });
    },
    [labelTemplates]
  );

  // Cleanup pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
    };
  }, []);

  const pushHistory = useCallback((snapshot: LabelElement[]) => {
    setPastHistory((prev) => [...prev.slice(-(MAX_HISTORY - 1)), structuredClone(snapshot)]);
    setFutureHistory([]);
  }, []);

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

  const generatedPrinterCode = useMemo(() => {
    if (!showCodeModal || !activeTemplate) return '';
    const items =
      batchContexts.length > 0
        ? batchContexts
        : previewContext.product && previewContext.variant
        ? [{ ctx: previewContext, copies: 1 }]
        : [];
    if (items.length === 0) return '';
    if (codeLang === 'ZPL') return generateZPL(activeTemplate, items);
    if (codeLang === 'TSPL') return generateTSPL(activeTemplate, items);
    if (codeLang === 'EPL') return generateEPL(activeTemplate, items);
    return generateEscPos(activeTemplate, items);
  }, [activeTemplate, batchContexts, codeLang, previewContext, showCodeModal]);

  const scheduleSilentPersist = useCallback(
    (tpl: LabelTemplate) => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        upsertLabelTemplate(tpl, { silent: true, persist: true });
      }, 350);
    },
    [upsertLabelTemplate]
  );

  const handleExplicitSave = useCallback(() => {
    if (!activeTemplate || !canDesignLabels) return;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    upsertLabelTemplate({ ...activeTemplate, updatedAt: new Date().toISOString() });
    setPastHistory([]);
    setFutureHistory([]);
  }, [activeTemplate, canDesignLabels, upsertLabelTemplate]);

  const handleDuplicateTemplate = useCallback(() => {
    if (!activeTemplate || !canDesignLabels) return;
    const copy: LabelTemplate = {
      ...structuredClone(activeTemplate),
      id: `tpl_${Date.now().toString(36)}`,
      name: `${activeTemplate.name} (نسخة)`,
      isDefault: false,
      updatedAt: new Date().toISOString(),
    };
    upsertLabelTemplate(copy);
    setSelectedTemplateId(copy.id);
    setSelectedElId(copy.elements[0]?.id || null);
    setPastHistory([]);
    setFutureHistory([]);
  }, [activeTemplate, canDesignLabels, upsertLabelTemplate]);

  const updateTemplate = useCallback(
    (patch: Partial<LabelTemplate>) => {
      if (!activeTemplate || !canDesignLabels) return;
      const nextTpl = { ...activeTemplate, ...patch };
      upsertLabelTemplate(nextTpl, { silent: true, persist: false });
      scheduleSilentPersist(nextTpl);
    },
    [activeTemplate, canDesignLabels, scheduleSilentPersist, upsertLabelTemplate]
  );

  const updateElement = useCallback(
    (
      elId: string,
      patch: Partial<LabelElement>,
      options?: { liveOnly?: boolean; recordHistory?: boolean }
    ) => {
      if (!activeTemplate || !canDesignLabels) return;
      if (options?.recordHistory) {
        pushHistory(activeTemplate.elements);
      }
      const nextEls = activeTemplate.elements.map((e) => (e.id === elId ? { ...e, ...patch } : e));
      const nextTpl = { ...activeTemplate, elements: nextEls };
      upsertLabelTemplate(nextTpl, { silent: true, persist: false });
      if (!options?.liveOnly) {
        scheduleSilentPersist(nextTpl);
      }
    },
    [activeTemplate, canDesignLabels, pushHistory, scheduleSilentPersist, upsertLabelTemplate]
  );

  const commitInteraction = useCallback(() => {
    const inter = interactionRef.current;
    interactionRef.current = null;
    setActiveIndicator(null);
    setGuideLines({ xMm: null, yMm: null });
    if (!inter || !inter.moved || !activeTemplate) return;
    pushHistory(inter.startSnapshot);
    const nextEls = activeTemplate.elements.map((el) =>
      el.id === inter.elId
        ? {
            ...el,
            xMm: inter.lastXMm,
            yMm: inter.lastYMm,
            wMm: inter.lastWMm,
            hMm: inter.lastHMm,
          }
        : el
    );
    upsertLabelTemplate({ ...activeTemplate, elements: nextEls }, { silent: true, persist: true });
  }, [activeTemplate, pushHistory, upsertLabelTemplate]);

  const addElement = (type: LabelElementType, dynamicField?: DynamicFieldKey) => {
    if (!activeTemplate || !canDesignLabels) return;
    pushHistory(activeTemplate.elements);
    const labelText =
      type === 'fixed_text'
        ? 'نص ثابت'
        : type === 'barcode'
        ? dynamicField === 'sku'
          ? 'باركود SKU'
          : 'باركود'
        : type === 'qr'
        ? 'رمز QR'
        : type === 'line'
        ? 'خط فاصل'
        : type === 'rect'
        ? 'مستطيل'
        : (dynamicField && DYNAMIC_FIELD_LABELS[dynamicField]) || 'حقل متغير';
    const newEl: LabelElement = {
      id: `el_${Date.now().toString(36)}`,
      type,
      label: labelText,
      text: type === 'fixed_text' ? 'عروض خاصة' : undefined,
      dynamicField: dynamicField || (type === 'barcode' ? 'barcode' : undefined),
      barcodeFormat: type === 'barcode' ? 'CODE128' : type === 'qr' ? 'QR' : undefined,
      xMm: 3,
      yMm: 3,
      wMm: type === 'qr' ? 14 : type === 'rect' ? Math.max(16, activeTemplate.widthMm - 6) : Math.min(34, activeTemplate.widthMm - 6),
      hMm: type === 'line' ? 1 : type === 'qr' ? 14 : type === 'barcode' ? 11 : 6,
      fontFamily: 'Cairo',
      fontSizePt: 9,
      fontWeight: 'bold',
      color: '#0F172A',
      align: type === 'barcode' || type === 'qr' ? 'center' : 'right',
      rotation: 0,
    };
    upsertLabelTemplate(
      { ...activeTemplate, elements: [...activeTemplate.elements, newEl] },
      { silent: true, persist: true }
    );
    setSelectedElId(newEl.id);
    if (lastAddedToastRef.current !== newEl.id) {
      lastAddedToastRef.current = newEl.id;
      notifyToast('info', `تم إضافة "${newEl.label}" إلى الملصق.`);
    }
  };

  const duplicateSelectedElement = useCallback(
    (source?: LabelElement | null) => {
      if (!activeTemplate || !canDesignLabels) return;
      const target = source ?? activeTemplate.elements.find((e) => e.id === selectedElId);
      if (!target) return;
      pushHistory(activeTemplate.elements);
      const clone: LabelElement = {
        ...structuredClone(target),
        id: `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        xMm: Math.min(Math.max(0, activeTemplate.widthMm - target.wMm), target.xMm + 2),
        yMm: Math.min(Math.max(0, activeTemplate.heightMm - target.hMm), target.yMm + 2),
      };
      upsertLabelTemplate(
        { ...activeTemplate, elements: [...activeTemplate.elements, clone] },
        { silent: true, persist: true }
      );
      setSelectedElId(clone.id);
    },
    [activeTemplate, canDesignLabels, pushHistory, selectedElId, upsertLabelTemplate]
  );

  const deleteSelectedElement = useCallback(() => {
    if (!activeTemplate || !selectedElId || !canDesignLabels) return;
    pushHistory(activeTemplate.elements);
    const nextEls = activeTemplate.elements.filter((e) => e.id !== selectedElId);
    upsertLabelTemplate({ ...activeTemplate, elements: nextEls }, { silent: true, persist: true });
    setSelectedElId(nextEls[0]?.id || null);
  }, [activeTemplate, canDesignLabels, pushHistory, selectedElId, upsertLabelTemplate]);

  const handleUndo = useCallback(() => {
    if (!activeTemplate || pastHistory.length === 0 || !canDesignLabels) return;
    const previous = pastHistory[pastHistory.length - 1];
    setPastHistory((prev) => prev.slice(0, -1));
    setFutureHistory((prev) => [structuredClone(activeTemplate.elements), ...prev.slice(0, MAX_HISTORY - 1)]);
    upsertLabelTemplate({ ...activeTemplate, elements: previous }, { silent: true, persist: true });
  }, [activeTemplate, canDesignLabels, pastHistory, upsertLabelTemplate]);

  const handleRedo = useCallback(() => {
    if (!activeTemplate || futureHistory.length === 0 || !canDesignLabels) return;
    const next = futureHistory[0];
    setFutureHistory((prev) => prev.slice(1));
    setPastHistory((prev) => [...prev.slice(-(MAX_HISTORY - 1)), structuredClone(activeTemplate.elements)]);
    upsertLabelTemplate({ ...activeTemplate, elements: next }, { silent: true, persist: true });
  }, [activeTemplate, canDesignLabels, futureHistory, upsertLabelTemplate]);

  const alignSelectedElement = useCallback(
    (axis: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom') => {
      if (!activeTemplate || !selectedElId || !canDesignLabels) return;
      const el = activeTemplate.elements.find((x) => x.id === selectedElId);
      if (!el) return;
      let patch: Partial<LabelElement> = {};
      if (axis === 'left') patch = { xMm: 1 };
      else if (axis === 'centerX') patch = { xMm: Math.max(0, Math.round((activeTemplate.widthMm - el.wMm) / 2)) };
      else if (axis === 'right') patch = { xMm: Math.max(0, activeTemplate.widthMm - el.wMm - 1) };
      else if (axis === 'top') patch = { yMm: 1 };
      else if (axis === 'centerY') patch = { yMm: Math.max(0, Math.round((activeTemplate.heightMm - el.hMm) / 2)) };
      else if (axis === 'bottom') patch = { yMm: Math.max(0, activeTemplate.heightMm - el.hMm - 1) };
      updateElement(el.id, patch, { recordHistory: true });
    },
    [activeTemplate, canDesignLabels, selectedElId, updateElement]
  );

  const handleFitZoom = useCallback(() => {
    if (!activeTemplate) return;
    const containerW = canvasOuterRef.current?.clientWidth || 460;
    const naturalW = activeTemplate.widthMm * SCALE_PX_PER_MM;
    const target = Math.max(0.75, Math.min(1.8, (containerW - 48) / naturalW));
    setZoom(Math.round(target * 20) / 20);
  }, [activeTemplate]);

  // Keyboard shortcuts inside designer (ignored while typing inside form inputs)
  useEffect(() => {
    if (subTab !== 'designer' || showPrintPreviewModal || showCodeModal || pendingHeaderDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'y') || (mod && e.shiftKey && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (!selectedElId || !activeTemplate || !canDesignLabels) return;
      const el = activeTemplate.elements.find((x) => x.id === selectedElId);
      if (!el) return;

      if (mod && e.key.toLowerCase() === 'c') {
        clipboardElRef.current = structuredClone(el);
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        if (clipboardElRef.current) {
          e.preventDefault();
          duplicateSelectedElement(clipboardElRef.current);
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelectedElement(el);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedElement();
        return;
      }
      const step = e.shiftKey ? 5 : 1;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        updateElement(el.id, { xMm: Math.max(0, el.xMm - step) }, { recordHistory: true });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        updateElement(el.id, { xMm: Math.max(0, el.xMm + step) }, { recordHistory: true });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateElement(el.id, { yMm: Math.max(0, el.yMm - step) }, { recordHistory: true });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateElement(el.id, { yMm: Math.max(0, el.yMm + step) }, { recordHistory: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTemplate,
    canDesignLabels,
    deleteSelectedElement,
    duplicateSelectedElement,
    handleRedo,
    handleUndo,
    pendingHeaderDelete,
    selectedElId,
    showCodeModal,
    showPrintPreviewModal,
    subTab,
    updateElement,
  ]);

  const selectedElement = activeTemplate?.elements.find((e) => e.id === selectedElId) || null;
  const effectiveScale = SCALE_PX_PER_MM * zoom;

  const matchingBatchProducts = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    return products.flatMap((p) =>
      p.variants
        .filter(
          (v) =>
            !q ||
            p.name.toLowerCase().includes(q) ||
            (v.barcode || '').toLowerCase().includes(q) ||
            (v.sku || '').toLowerCase().includes(q)
        )
        .map((v) => ({ product: p, variant: v }))
    );
  }, [batchSearch, products]);

  const renderLabelCardSurface = (ctx: LabelDataContext, scale: number, physicalMm = false) => {
    const pxScale = physicalMm ? 96 / 25.4 : scale;
    const ratio = pxScale / SCALE_PX_PER_MM;
    return (
      <div
        dir="rtl"
        className="relative bg-white text-slate-900 border border-slate-300 print:border-0 overflow-hidden shrink-0"
        style={{
          width: physicalMm ? `${activeTemplate.widthMm}mm` : `${activeTemplate.widthMm * scale}px`,
          height: physicalMm ? `${activeTemplate.heightMm}mm` : `${activeTemplate.heightMm * scale}px`,
        }}
      >
        {activeTemplate.elements.map((el) => {
          const textVal = resolveElementText(el, ctx);
          return (
            <div
              key={el.id}
              style={{
                position: 'absolute',
                left: physicalMm ? `${el.xMm}mm` : `${el.xMm * scale}px`,
                top: physicalMm ? `${el.yMm}mm` : `${el.yMm * scale}px`,
                width: physicalMm ? `${el.wMm}mm` : `${el.wMm * scale}px`,
                height: physicalMm ? `${el.hMm}mm` : `${el.hMm * scale}px`,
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
                    height={Math.max(14, el.hMm * pxScale - 10)}
                    width={Math.max(0.8, 1.2 * ratio)}
                    fontSize={Math.max(6, Math.round(el.fontSizePt * ratio))}
                    fontFamily={el.fontFamily}
                    fontWeight={el.fontWeight}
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
  };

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
    <div className="space-y-5">
      {/* Main Workspace (hidden during print preview modal printing) */}
      <div className={showPrintPreviewModal ? 'space-y-5 no-print' : 'space-y-5'}>
        {/* Header */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                نظام طباعة الملصقات المتقدم
              </h1>
              <span className="px-2.5 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-900 dark:text-teal-200 text-xs font-bold">
                {activeTemplate.name}
              </span>
              {activeTemplate.isDefault && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300 text-[10px] font-bold">
                  <Star className="w-3 h-3 fill-current" />
                  الافتراضي
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-mono-tabular font-bold">
                {activeTemplate.widthMm}×{activeTemplate.heightMm} مم · {activeTemplate.dpi} DPI
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              تصميم قوالب الملصقات الحرارية وA4 مع معاينة دفعة الطباعة المجمّعة كرول والطباعة المباشرة
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeTemplate.id}
              onChange={(e) => switchTemplate(e.target.value)}
              aria-label="اختيار القالب"
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold"
            >
              {labelTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.isDefault ? '★' : ''}
                </option>
              ))}
            </select>

            {canDesignLabels && (
              <>
                <button
                  type="button"
                  onClick={handleExplicitSave}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ</span>
                </button>
                <button
                  type="button"
                  onClick={handleDuplicateTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>حفظ كجديد</span>
                </button>
                {!activeTemplate.isDefault && (
                  <button
                    type="button"
                    onClick={() => setDefaultLabelTemplate(activeTemplate.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-semibold"
                  >
                    <Star className="w-3.5 h-3.5" />
                    <span>تعيين كافتراضي</span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setShowCodeModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>كود الطابعة</span>
            </button>

            {canDesignLabels && (
              <button
                type="button"
                onClick={() => setPendingHeaderDelete(true)}
                disabled={labelTemplates.length <= 1}
                title={labelTemplates.length <= 1 ? 'لا يمكن حذف القالب الوحيد المتبقي' : 'حذف القالب الحالي'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>حذف</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-tabs: Designer vs Saved Templates */}
        <div className="flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('designer')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors ${
              subTab === 'designer'
                ? 'border-teal-700 text-teal-800 dark:text-teal-300 dark:border-teal-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>المصمم</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('templates')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors ${
              subTab === 'templates'
                ? 'border-teal-700 text-teal-800 dark:text-teal-300 dark:border-teal-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>القوالب المحفوظة</span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] tabular-nums">
              {labelTemplates.length}
            </span>
          </button>
        </div>

        {subTab === 'templates' ? (
          <SavedLabelTemplatesPanel
            templates={labelTemplates}
            tenantId={currentTenant.id}
            activeTemplateId={activeTemplate.id}
            canDesign={canDesignLabels}
            previewContext={previewContext}
            onEditTemplate={(tplId) => {
              switchTemplate(tplId);
              setSubTab('designer');
            }}
            onSetDefault={(tplId) => setDefaultLabelTemplate(tplId)}
            onDeleteTemplate={(tplId) => {
              deleteLabelTemplate(tplId);
              if (selectedTemplateId === tplId) {
                const remaining = labelTemplates.filter((t) => t.id !== tplId);
                const next = remaining.find((t) => t.isDefault) || remaining[0];
                if (next) {
                  setSelectedTemplateId(next.id);
                  setSelectedElId(next.elements[0]?.id || null);
                  setPastHistory([]);
                  setFutureHistory([]);
                }
              }
            }}
            onCreateTemplate={(tpl) => {
              upsertLabelTemplate(tpl);
              setSelectedTemplateId(tpl.id);
              setSelectedElId(tpl.elements[0]?.id || null);
              setPastHistory([]);
              setFutureHistory([]);
              setSubTab('designer');
            }}
          />
        ) : (
        <>
          {/* Designer Workspace */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Left Toolbox & Palette */}
            <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
              {/* Template Name & Dimensions */}
              <div className="space-y-2.5">
                <div className="font-bold text-slate-800 dark:text-slate-100">إعدادات القالب</div>
                <input
                  type="text"
                  value={activeTemplate.name}
                  disabled={!canDesignLabels}
                  onChange={(e) => updateTemplate({ name: e.target.value })}
                  aria-label="اسم القالب"
                  placeholder="اسم القالب"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-semibold disabled:opacity-60"
                />

                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { label: '38×25 مم', w: 38, h: 25, cols: 2, rows: 1 },
                    { label: '50×30 مم', w: 50, h: 30, cols: 1, rows: 1 },
                    { label: '75×50 مم', w: 75, h: 50, cols: 1, rows: 1 },
                    { label: 'A4 (3×8)', w: 70, h: 35, cols: 3, rows: 8 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={!canDesignLabels}
                      onClick={() =>
                        updateTemplate({
                          widthMm: preset.w,
                          heightMm: preset.h,
                          columns: preset.cols,
                          rows: preset.rows,
                        })
                      }
                      className="py-1.5 px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold disabled:opacity-50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <span className="text-[11px] text-slate-500">عرض (مم)</span>
                    <input
                      type="number"
                      min={20}
                      disabled={!canDesignLabels}
                      value={activeTemplate.widthMm}
                      onChange={(e) => updateTemplate({ widthMm: Math.max(20, Number(e.target.value)) })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500">ارتفاع (مم)</span>
                    <input
                      type="number"
                      min={15}
                      disabled={!canDesignLabels}
                      value={activeTemplate.heightMm}
                      onChange={(e) => updateTemplate({ heightMm: Math.max(15, Number(e.target.value)) })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500">DPI</span>
                    <select
                      disabled={!canDesignLabels}
                      value={activeTemplate.dpi}
                      onChange={(e) => updateTemplate({ dpi: Number(e.target.value) as 203 | 300 })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1"
                    >
                      <option value={203}>203</option>
                      <option value={300}>300</option>
                    </select>
                  </div>
                </div>

                {/* Collapsible Advanced Template Settings */}
                <button
                  type="button"
                  onClick={() => setShowAdvancedSettings((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 pt-1"
                >
                  <span>إعدادات الشبكة والهوامش (متقدم)</span>
                  {showAdvancedSettings ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showAdvancedSettings && (
                  <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <div className="grid grid-cols-4 gap-1.5">
                      <div>
                        <span className="text-[10px] text-slate-500">أعمدة</span>
                        <input
                          type="number"
                          min={1}
                          disabled={!canDesignLabels}
                          value={activeTemplate.columns}
                          onChange={(e) => updateTemplate({ columns: Math.max(1, Number(e.target.value)) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500">صفوف</span>
                        <input
                          type="number"
                          min={1}
                          disabled={!canDesignLabels}
                          value={activeTemplate.rows}
                          onChange={(e) => updateTemplate({ rows: Math.max(1, Number(e.target.value)) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500">فراغ X</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!canDesignLabels}
                          value={activeTemplate.gapXMm}
                          onChange={(e) => updateTemplate({ gapXMm: Math.max(0, Number(e.target.value)) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500">فراغ Y</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!canDesignLabels}
                          value={activeTemplate.gapYMm}
                          onChange={(e) => updateTemplate({ gapYMm: Math.max(0, Number(e.target.value)) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <span className="text-[10px] text-slate-500">الفرع</span>
                        <select
                          disabled={!canDesignLabels}
                          value={activeTemplate.branchId}
                          onChange={(e) => updateTemplate({ branchId: e.target.value })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1"
                        >
                          <option value="all">كل الفروع</option>
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>{b.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500">الفئة</span>
                        <select
                          disabled={!canDesignLabels}
                          value={activeTemplate.categoryId}
                          onChange={(e) => updateTemplate({ categoryId: e.target.value })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1"
                        >
                          <option value="all">كل الفئات</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Organized Element Palette: Text & Dynamic Fields */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-bold text-slate-800 dark:text-slate-100">النصوص والحقول الديناميكية</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('dynamic_field', 'product_name')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> اسم المنتج
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('dynamic_field', 'variant_name')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> التباين
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('dynamic_field', 'price')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> السعر
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('dynamic_field', 'category')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> الفئة
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('dynamic_field', 'branch_name')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> الفرع
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('dynamic_field', 'tenant_name')} className="py-1.5 px-2 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 flex items-center gap-1 font-semibold disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> اسم الشركة
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('fixed_text')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 col-span-2 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> نص ثابت
                  </button>
                </div>
              </div>

              {/* Organized Element Palette: Barcode, QR & Shapes */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-bold text-slate-800 dark:text-slate-100">الباركود والأشكال</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('barcode', 'barcode')} className="py-1.5 px-2 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 flex items-center gap-1 font-semibold disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> باركود
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('barcode', 'sku')} className="py-1.5 px-2 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 flex items-center gap-1 font-semibold disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> باركود SKU
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('qr')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> رمز QR
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('line')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> خط فاصل
                  </button>
                  <button type="button" disabled={!canDesignLabels} onClick={() => addElement('rect')} className="py-1.5 px-2 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 col-span-2 disabled:opacity-50">
                    <Plus className="w-3 h-3 shrink-0" /> إطار مستطيل
                  </button>
                </div>
              </div>
            </div>

            {/* Center Interactive Drag & Drop Canvas */}
            <div
              ref={canvasOuterRef}
              className="xl:col-span-5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
            >
              {/* Canvas Quick Toolbar */}
              <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={pastHistory.length === 0 || !canDesignLabels}
                    title="تراجع (Ctrl+Z)"
                    aria-label="تراجع"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={futureHistory.length === 0 || !canDesignLabels}
                    title="إعادة (Ctrl+Y)"
                    aria-label="إعادة"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                  <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
                  <button
                    type="button"
                    onClick={() => setShowGrid((v) => !v)}
                    title="إظهار / إخفاء الشبكة"
                    aria-label="إظهار أو إخفاء الشبكة"
                    className={`p-1.5 rounded border ${
                      showGrid
                        ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Grid3X3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSnapEnabled((v) => !v)}
                    title="محاذاة تلقائية للشبكة والمركز"
                    aria-label="محاذاة تلقائية"
                    className={`p-1.5 rounded border ${
                      snapEnabled
                        ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Magnet className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Zoom controls */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))}
                    title="تصغير"
                    aria-label="تصغير"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="px-1.5 font-mono-tabular text-[11px] font-semibold min-w-[42px] text-center">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
                    title="تكبير"
                    aria-label="تكبير"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFitZoom}
                    title="ملاءمة الشاشة"
                    aria-label="ملاءمة الشاشة"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Maximize2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Clear Active Template Name & Size Banner */}
              <div className="px-3.5 py-2 bg-teal-50/80 dark:bg-teal-950/35 border-b border-teal-200/80 dark:border-teal-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-400">جاري تعديل:</span>
                  <strong className="text-slate-900 dark:text-slate-100 truncate">{activeTemplate.name}</strong>
                  {activeTemplate.isDefault && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 text-[9px] font-bold">
                      <Star className="w-2.5 h-2.5 fill-current" />
                      افتراضي
                    </span>
                  )}
                </div>
                <div className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/80 border border-teal-200 dark:border-teal-800 font-mono-tabular text-[11px] font-bold text-teal-900 dark:text-teal-200 shrink-0">
                  المقاس: {activeTemplate.widthMm} × {activeTemplate.heightMm} مم · {activeTemplate.dpi} DPI
                  {activeTemplate.columns > 1 || activeTemplate.rows > 1
                    ? ` (${activeTemplate.columns}×${activeTemplate.rows})`
                    : ''}
                </div>
              </div>

              {/* Canvas Area */}
              <div className="p-5 flex flex-col items-center justify-center min-h-[340px] overflow-auto">
                <div className="text-[11px] text-slate-500 mb-3 flex items-center gap-2 flex-wrap justify-center">
                  <span>
                    معاينة حية لـ: <strong>{previewContext.product.name}</strong>
                  </span>
                  {activeIndicator && (
                    <span className="px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-mono-tabular">
                      {activeIndicator.mode === 'move'
                        ? `X: ${activeIndicator.xMm} مم · Y: ${activeIndicator.yMm} مم`
                        : `W: ${activeIndicator.wMm} مم · H: ${activeIndicator.hMm} مم`}
                    </span>
                  )}
                </div>

                <div
                  dir="rtl"
                  className="relative bg-white text-slate-900 shadow-md border border-slate-300 select-none overflow-hidden shrink-0"
                  style={{
                    width: `${activeTemplate.widthMm * effectiveScale}px`,
                    height: `${activeTemplate.heightMm * effectiveScale}px`,
                    backgroundImage: showGrid ? 'radial-gradient(#cbd5e1 0.9px, transparent 0.9px)' : 'none',
                    backgroundSize: `${2 * effectiveScale}px ${2 * effectiveScale}px`,
                  }}
                  onPointerMove={(e) => {
                    const inter = interactionRef.current;
                    if (!inter) return;
                    const dxMm = (e.clientX - inter.startX) / effectiveScale;
                    const dyMm = (e.clientY - inter.startY) / effectiveScale;

                    if (inter.mode === 'move') {
                      let nextX = Math.max(0, inter.origXMm + dxMm);
                      let nextY = Math.max(0, inter.origYMm + dyMm);
                      let guideX: number | null = null;
                      let guideY: number | null = null;

                      if (snapEnabled) {
                        nextX = Math.round(nextX);
                        nextY = Math.round(nextY);
                        const elCenterX = nextX + inter.origWMm / 2;
                        const canvasCenterX = activeTemplate.widthMm / 2;
                        if (Math.abs(elCenterX - canvasCenterX) <= 1) {
                          nextX = Math.round(canvasCenterX - inter.origWMm / 2);
                          guideX = canvasCenterX;
                        }
                        const elCenterY = nextY + inter.origHMm / 2;
                        const canvasCenterY = activeTemplate.heightMm / 2;
                        if (Math.abs(elCenterY - canvasCenterY) <= 1) {
                          nextY = Math.round(canvasCenterY - inter.origHMm / 2);
                          guideY = canvasCenterY;
                        }
                      } else {
                        nextX = Math.round(nextX * 2) / 2;
                        nextY = Math.round(nextY * 2) / 2;
                      }

                      if (nextX === inter.lastXMm && nextY === inter.lastYMm) return;
                      inter.lastXMm = nextX;
                      inter.lastYMm = nextY;
                      inter.moved = true;
                      setGuideLines({ xMm: guideX, yMm: guideY });
                      setActiveIndicator({
                        elId: inter.elId,
                        mode: 'move',
                        xMm: nextX,
                        yMm: nextY,
                        wMm: inter.lastWMm,
                        hMm: inter.lastHMm,
                      });
                      updateElement(inter.elId, { xMm: nextX, yMm: nextY }, { liveOnly: true });
                    } else {
                      const nextW = Math.max(
                        4,
                        snapEnabled ? Math.round(inter.origWMm + dxMm) : Math.round((inter.origWMm + dxMm) * 2) / 2
                      );
                      const nextH = Math.max(
                        1,
                        snapEnabled ? Math.round(inter.origHMm + dyMm) : Math.round((inter.origHMm + dyMm) * 2) / 2
                      );
                      if (nextW === inter.lastWMm && nextH === inter.lastHMm) return;
                      inter.lastWMm = nextW;
                      inter.lastHMm = nextH;
                      inter.moved = true;
                      setActiveIndicator({
                        elId: inter.elId,
                        mode: 'resize',
                        xMm: inter.lastXMm,
                        yMm: inter.lastYMm,
                        wMm: nextW,
                        hMm: nextH,
                      });
                      updateElement(inter.elId, { wMm: nextW, hMm: nextH }, { liveOnly: true });
                    }
                  }}
                  onPointerUp={commitInteraction}
                  onPointerLeave={commitInteraction}
                  onPointerCancel={commitInteraction}
                >
                  {/* Snap center alignment guide lines */}
                  {guideLines.xMm !== null && (
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 w-px bg-teal-500/80 z-20"
                      style={{ left: `${guideLines.xMm * effectiveScale}px` }}
                    />
                  )}
                  {guideLines.yMm !== null && (
                    <div
                      className="pointer-events-none absolute left-0 right-0 h-px bg-teal-500/80 z-20"
                      style={{ top: `${guideLines.yMm * effectiveScale}px` }}
                    />
                  )}

                  {activeTemplate.elements.map((el) => {
                    const isSelected = el.id === selectedElId;
                    const isInteracting = activeIndicator?.elId === el.id;
                    const textVal = resolveElementText(el, previewContext);
                    return (
                      <div
                        key={el.id}
                        data-testid={`label-el-${el.id}`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedElId(el.id);
                          if (!canDesignLabels) return;
                          interactionRef.current = {
                            mode: 'move',
                            elId: el.id,
                            startX: e.clientX,
                            startY: e.clientY,
                            origXMm: el.xMm,
                            origYMm: el.yMm,
                            origWMm: el.wMm,
                            origHMm: el.hMm,
                            lastXMm: el.xMm,
                            lastYMm: el.yMm,
                            lastWMm: el.wMm,
                            lastHMm: el.hMm,
                            moved: false,
                            startSnapshot: structuredClone(activeTemplate.elements),
                          };
                          setActiveIndicator({
                            elId: el.id,
                            mode: 'move',
                            xMm: el.xMm,
                            yMm: el.yMm,
                            wMm: el.wMm,
                            hMm: el.hMm,
                          });
                        }}
                        style={{
                          position: 'absolute',
                          left: `${el.xMm * effectiveScale}px`,
                          top: `${el.yMm * effectiveScale}px`,
                          width: `${el.wMm * effectiveScale}px`,
                          height: `${el.hMm * effectiveScale}px`,
                          fontFamily: el.fontFamily,
                          fontSize: `${el.fontSizePt * 1.45 * zoom}px`,
                          fontWeight: el.fontWeight,
                          color: el.color,
                          textAlign: el.align,
                          transform: `rotate(${el.rotation}deg)`,
                          cursor: canDesignLabels ? 'move' : 'default',
                        }}
                        className={`flex items-center overflow-hidden ${
                          isInteracting
                            ? 'ring-2 ring-teal-500 bg-teal-50/50 shadow-md z-10'
                            : isSelected
                            ? 'ring-2 ring-teal-600 bg-teal-50/25'
                            : 'hover:ring-1 hover:ring-slate-400'
                        }`}
                      >
                        {(el.type === 'fixed_text' || el.type === 'dynamic_field') && (
                          <span className="w-full truncate leading-tight">{textVal}</span>
                        )}
                        {(el.type === 'barcode' || el.type === 'qr') && (
                          <div className="w-full h-full flex items-center justify-center">
                            <BarcodeSvg
                              value={resolveBarcodeValue(el, previewContext)}
                              format={el.type === 'qr' ? 'QR' : el.barcodeFormat || 'CODE128'}
                              height={Math.max(16, el.hMm * effectiveScale - 16 * zoom)}
                              width={Math.max(0.8, 1.2 * zoom)}
                              fontSize={Math.max(6, Math.round(el.fontSizePt * zoom))}
                              fontFamily={el.fontFamily}
                              fontWeight={el.fontWeight}
                            />
                          </div>
                        )}
                        {el.type === 'line' && <div className="w-full h-[2px]" style={{ backgroundColor: el.color }} />}
                        {el.type === 'rect' && <div className="w-full h-full border-2" style={{ borderColor: el.color }} />}

                        {/* Subtle resize handle for selected element */}
                        {isSelected && canDesignLabels && (
                          <div
                            title="سحب لتغيير الحجم"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              interactionRef.current = {
                                mode: 'resize',
                                elId: el.id,
                                startX: e.clientX,
                                startY: e.clientY,
                                origXMm: el.xMm,
                                origYMm: el.yMm,
                                origWMm: el.wMm,
                                origHMm: el.hMm,
                                lastXMm: el.xMm,
                                lastYMm: el.yMm,
                                lastWMm: el.wMm,
                                lastHMm: el.hMm,
                                moved: false,
                                startSnapshot: structuredClone(activeTemplate.elements),
                              };
                              setActiveIndicator({
                                elId: el.id,
                                mode: 'resize',
                                xMm: el.xMm,
                                yMm: el.yMm,
                                wMm: el.wMm,
                                hMm: el.hMm,
                              });
                            }}
                            className="absolute right-0 bottom-0 w-3 h-3 bg-teal-600 border border-white cursor-nwse-resize z-20"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 text-[10px] text-slate-400 text-center">
                  اختصارات: الأسهم للتحريك (Shift × 5) · Ctrl+D تكرار · Ctrl+Z/Y تراجع/إعادة · Delete حذف
                </div>
              </div>
            </div>

            {/* Right Organized Properties Inspector */}
            <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-sm truncate">خصائص العنصر</span>
                  {selectedElement && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold">
                      {ELEMENT_TYPE_LABELS[selectedElement.type]}
                    </span>
                  )}
                </div>
                {selectedElement && canDesignLabels && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => duplicateSelectedElement(selectedElement)}
                      title="تكرار العنصر (Ctrl+D)"
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelectedElement}
                      className="text-rose-600 dark:text-rose-400 font-semibold px-1.5 py-0.5 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      حذف العنصر
                    </button>
                  </div>
                )}
              </div>

              {!selectedElement ? (
                <div className="py-8 text-center text-slate-500">اضغط على أي عنصر في الملصق لتعديل خصائصه.</div>
              ) : (
                <div className="space-y-3">
                  {/* Group 1: Content / Data Source */}
                  {selectedElement.type === 'fixed_text' && (
                    <div>
                      <label className="block mb-1 font-semibold text-slate-500">النص</label>
                      <input
                        type="text"
                        disabled={!canDesignLabels}
                        value={selectedElement.text || ''}
                        onChange={(e) => updateElement(selectedElement.id, { text: e.target.value })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                  )}

                  {(selectedElement.type === 'dynamic_field' || selectedElement.type === 'barcode') && (
                    <div>
                      <label className="block mb-1 font-semibold text-slate-500">الحقل المرتبط</label>
                      <select
                        disabled={!canDesignLabels}
                        value={selectedElement.dynamicField || (selectedElement.type === 'barcode' ? 'barcode' : 'product_name')}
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
                    <div className="space-y-1.5">
                      <label className="block font-semibold text-slate-500">نوع الباركود</label>
                      <select
                        disabled={!canDesignLabels}
                        value={selectedElement.barcodeFormat || 'CODE128'}
                        onChange={(e) => updateElement(selectedElement.id, { barcodeFormat: e.target.value as BarcodeFormat })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      >
                        {['CODE128', 'CODE39', 'EAN13', 'EAN8', 'UPC', 'GS1_128', 'QR', 'DATAMATRIX'].map((f) => (
                          <option key={f} value={f}>{f}</option>
                        ))}
                      </select>
                      <div className="text-[11px] text-slate-500 flex items-center justify-between bg-slate-50 dark:bg-slate-950 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-800">
                        <span>القيمة المطبوعة:</span>
                        <span className="font-mono-tabular font-bold text-slate-700 dark:text-slate-200">
                          {resolveBarcodeValue(selectedElement, previewContext) || '—'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Group 2: Position, Size & Quick Align */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="font-semibold text-slate-500">الموضع والأبعاد (مم)</div>
                    <div className="grid grid-cols-4 gap-2">
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">X</label>
                        <input
                          type="number"
                          disabled={!canDesignLabels}
                          value={selectedElement.xMm}
                          onChange={(e) => updateElement(selectedElement.id, { xMm: Number(e.target.value) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">Y</label>
                        <input
                          type="number"
                          disabled={!canDesignLabels}
                          value={selectedElement.yMm}
                          onChange={(e) => updateElement(selectedElement.id, { yMm: Number(e.target.value) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">العرض</label>
                        <input
                          type="number"
                          min={2}
                          disabled={!canDesignLabels}
                          value={selectedElement.wMm}
                          onChange={(e) => updateElement(selectedElement.id, { wMm: Math.max(2, Number(e.target.value)) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">الارتفاع</label>
                        <input
                          type="number"
                          min={1}
                          disabled={!canDesignLabels}
                          value={selectedElement.hMm}
                          onChange={(e) => updateElement(selectedElement.id, { hMm: Math.max(1, Number(e.target.value)) })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                    </div>

                    {/* Quick Align Controls relative to label */}
                    {canDesignLabels && (
                      <div className="grid grid-cols-6 gap-1">
                        <button type="button" onClick={() => alignSelectedElement('left')} title="محاذاة لليسار" className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-center">
                          <AlignStartHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => alignSelectedElement('centerX')} title="توسيط أفقي" className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-center">
                          <AlignCenterHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => alignSelectedElement('right')} title="محاذاة لليمين" className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-center">
                          <AlignEndHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => alignSelectedElement('top')} title="محاذاة للأعلى" className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-center">
                          <AlignStartVertical className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => alignSelectedElement('centerY')} title="توسيط عمودي" className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-center">
                          <AlignCenterVertical className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => alignSelectedElement('bottom')} title="محاذاة للأسفل" className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-center">
                          <AlignEndVertical className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Group 3: Typography / Style (organized by element type) */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {(selectedElement.type === 'fixed_text' || selectedElement.type === 'dynamic_field') && (
                      <>
                        <div className="font-semibold text-slate-500">الخط والحجم والسماكة</div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block mb-1 text-[10px] text-slate-500">نوع الخط</label>
                            <select
                              disabled={!canDesignLabels}
                              aria-label="نوع الخط"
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
                            <label className="block mb-1 text-[10px] text-slate-500">الحجم (pt)</label>
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={!canDesignLabels || selectedElement.fontSizePt <= 5}
                                onClick={() => updateElement(selectedElement.id, { fontSizePt: Math.max(5, selectedElement.fontSizePt - 1) })}
                                className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                                aria-label="تصغير حجم الخط"
                              >
                                -
                              </button>
                              <input
                                type="number"
                                min={5}
                                max={72}
                                step={1}
                                disabled={!canDesignLabels}
                                aria-label="حجم الخط"
                                value={selectedElement.fontSizePt}
                                onChange={(e) => updateElement(selectedElement.id, { fontSizePt: Math.max(5, Math.min(72, Number(e.target.value) || 5)) })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1 py-1 text-center tabular-nums"
                              />
                              <button
                                type="button"
                                disabled={!canDesignLabels || selectedElement.fontSizePt >= 72}
                                onClick={() => updateElement(selectedElement.id, { fontSizePt: Math.min(72, selectedElement.fontSizePt + 1) })}
                                className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                                aria-label="تكبير حجم الخط"
                              >
                                +
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block mb-1 text-[10px] text-slate-500">السماكة</label>
                            <select
                              disabled={!canDesignLabels}
                              aria-label="سماكة الخط"
                              value={selectedElement.fontWeight}
                              onChange={(e) => updateElement(selectedElement.id, { fontWeight: e.target.value as 'normal' | 'bold' })}
                              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                            >
                              <option value="normal">عادي</option>
                              <option value="bold">عريض</option>
                            </select>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block mb-1 text-[10px] text-slate-500">المحاذاة</label>
                            <select
                              disabled={!canDesignLabels}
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
                            <label className="block mb-1 text-[10px] text-slate-500">الدوران</label>
                            <select
                              disabled={!canDesignLabels}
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
                          <div>
                            <label className="block mb-1 text-[10px] text-slate-500">اللون</label>
                            <input
                              type="color"
                              disabled={!canDesignLabels}
                              value={selectedElement.color}
                              onChange={(e) => updateElement(selectedElement.id, { color: e.target.value })}
                              className="w-full h-7 rounded border border-slate-300 dark:border-slate-700"
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {(selectedElement.type === 'barcode' || selectedElement.type === 'qr') && (
                      <div className="space-y-2">
                        {selectedElement.type === 'barcode' && (
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="block mb-1 text-[10px] text-slate-500">نوع الخط</label>
                              <select
                                disabled={!canDesignLabels}
                                aria-label="نوع خط الباركود"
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
                              <label className="block mb-1 text-[10px] text-slate-500">الحجم (pt)</label>
                              <input
                                type="number"
                                min={5}
                                max={24}
                                disabled={!canDesignLabels}
                                aria-label="حجم خط الباركود"
                                value={selectedElement.fontSizePt}
                                onChange={(e) => updateElement(selectedElement.id, { fontSizePt: Math.max(5, Math.min(24, Number(e.target.value) || 8)) })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block mb-1 text-[10px] text-slate-500">السماكة</label>
                              <select
                                disabled={!canDesignLabels}
                                aria-label="سماكة خط الباركود"
                                value={selectedElement.fontWeight}
                                onChange={(e) => updateElement(selectedElement.id, { fontWeight: e.target.value as 'normal' | 'bold' })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                              >
                                <option value="normal">عادي</option>
                                <option value="bold">عريض</option>
                              </select>
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block mb-1 text-[10px] text-slate-500">الدوران</label>
                            <select
                              disabled={!canDesignLabels}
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
                          <div>
                            <label className="block mb-1 text-[10px] text-slate-500">اللون</label>
                            <input
                              type="color"
                              disabled={!canDesignLabels}
                              value={selectedElement.color}
                              onChange={(e) => updateElement(selectedElement.id, { color: e.target.value })}
                              className="w-full h-7 rounded border border-slate-300 dark:border-slate-700"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {(selectedElement.type === 'line' || selectedElement.type === 'rect') && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block mb-1 text-[10px] text-slate-500">الدوران</label>
                          <select
                            disabled={!canDesignLabels}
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
                        <div>
                          <label className="block mb-1 text-[10px] text-slate-500">اللون</label>
                          <input
                            type="color"
                            disabled={!canDesignLabels}
                            value={selectedElement.color}
                            onChange={(e) => updateElement(selectedElement.id, { color: e.target.value })}
                            className="w-full h-7 rounded border border-slate-300 dark:border-slate-700"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Compact Layers List */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowLayers((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-300"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    عناصر القالب ({activeTemplate.elements.length})
                  </span>
                  {showLayers ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showLayers && (
                  <div className="mt-2 max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {activeTemplate.elements.map((el) => (
                      <button
                        key={el.id}
                        type="button"
                        onClick={() => setSelectedElId(el.id)}
                        className={`w-full text-right px-2.5 py-1.5 flex items-center justify-between text-[11px] ${
                          el.id === selectedElId
                            ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 font-bold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <span className="truncate">{el.label || ELEMENT_TYPE_LABELS[el.type]}</span>
                        <span className="font-mono-tabular text-[10px] text-slate-400">
                          {el.xMm},{el.yMm}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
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
                      <span className="font-mono-tabular text-slate-400">{variant.barcode || variant.sku || '—'}</span>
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
                          <div className="text-slate-400 font-mono-tabular">{vr.barcode || vr.sku || '—'}</div>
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
                          {ctx.variant.barcode || ctx.variant.sku || '—'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
        )}
      </div>

      {/* Header Delete Confirmation Modal */}
      {pendingHeaderDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                تأكيد حذف قالب الملصق
              </h3>
              <button
                type="button"
                onClick={() => setPendingHeaderDelete(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
              <p>
                هل أنت متأكد من حذف القالب <strong>"{activeTemplate.name}"</strong>؟
              </p>
              {activeTemplate.isDefault && (
                <p className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold">
                  هذا هو القالب الافتراضي؛ سيتم تعيين قالب آخر كافتراضي تلقائياً.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingHeaderDelete(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = activeTemplate.id;
                  setPendingHeaderDelete(false);
                  deleteLabelTemplate(id);
                  const remaining = labelTemplates.filter((t) => t.id !== id);
                  const next = remaining.find((t) => t.isDefault) || remaining[0];
                  if (next) {
                    setSelectedTemplateId(next.id);
                    setSelectedElId(next.elements[0]?.id || null);
                    setPastHistory([]);
                    setFutureHistory([]);
                  }
                }}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Read-only Printer Code Preview Modal (uses existing printEngine generators untouched) */}
      {showCodeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h3 className="font-bold text-sm">معاينة كود الطابعة — {activeTemplate.name}</h3>
              </div>
              <div className="flex items-center gap-1.5">
                {(['ZPL', 'TSPL', 'EPL', 'ESC_POS'] as PrinterLang[]).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setCodeLang(lang)}
                    className={`px-2.5 py-1 rounded text-xs font-bold ${
                      codeLang === lang
                        ? 'bg-teal-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {lang === 'ESC_POS' ? 'ESC/POS' : lang}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowCodeModal(false)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 mr-1"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex-1 bg-slate-950 text-slate-100">
              <pre dir="ltr" className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-all">
                {generatedPrinterCode || 'لا توجد بيانات لعرض كود الطابعة.'}
              </pre>
            </div>
          </div>
        </div>
      )}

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
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setLabelPrintLayoutMode('roll')}
                    className={`px-2.5 py-1.5 ${
                      labelPrintLayoutMode === 'roll'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    رول عمودي
                  </button>
                  <button
                    type="button"
                    onClick={() => setLabelPrintLayoutMode('a4_grid')}
                    className={`px-2.5 py-1.5 ${
                      labelPrintLayoutMode === 'a4_grid'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    شبكة A4
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const isRoll = labelPrintLayoutMode === 'roll';
                    printDocument(`ملصقات-${activeTemplate.name}`, {
                      target: labelsPrintRef.current,
                      pageSize: isRoll ? `${activeTemplate.widthMm}mm ${activeTemplate.heightMm}mm` : 'A4 portrait',
                      pageMargin: isRoll ? '0mm' : '8mm',
                    });
                  }}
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
              <div
                ref={labelsPrintRef}
                data-label-layout={labelPrintLayoutMode}
                className={
                  labelPrintLayoutMode === 'roll'
                    ? 'label-roll-print-container flex flex-col items-center gap-3 print:block print:gap-0'
                    : 'label-grid-print-container flex flex-wrap gap-3 justify-center print:justify-start print:gap-1.5'
                }
              >
                {expandedPrintableLabels.map((lbl) => (
                  <div
                    key={lbl.key}
                    className={`bg-white shadow-xs print:shadow-none break-inside-avoid ${
                      labelPrintLayoutMode === 'roll' ? 'label-roll-print-item mx-auto' : 'label-grid-print-item'
                    }`}
                  >
                    {renderLabelCardSurface(lbl.ctx, PRINT_SHEET_SCALE, true)}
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
