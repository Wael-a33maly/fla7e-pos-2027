import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  AlertTriangle,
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
import { downloadBarTenderFile } from '../utils/bartenderExport';
import {
  generateEPL,
  generateEscPos,
  generateTSPL,
  generateZPL,
  LabelDataContext,
  resolveBarcodeValue,
  resolveEffectiveLabelBarcode,
  resolveElementText,
} from '../services/printEngine';
import {
  BarcodeFormat,
  DynamicFieldKey,
  LabelElement,
  LabelElementType,
  LabelTemplate,
  Product,
  ProductVariant,
} from '../types/pos';
import {
  getEffectiveVariantUnits,
  isMultiUnitEnabled,
  resolveVariantUnitPrice,
} from '../utils/variantUnits';
import { BarcodeSvg } from './BarcodeSvg';
import { SavedLabelTemplatesPanel } from './labels/SavedLabelTemplatesPanel';
import { computeLabelElementMetrics, CSS_PX_PER_MM, printDocument } from '../utils/print';

const SCALE_PX_PER_MM = 7;
const CARD_PREVIEW_SCALE = 4.2;
const PRINT_SHEET_SCALE = 4.0;
const MAX_HISTORY = 40;

const roundMm = (val: number) => Math.round(val * 100) / 100;

function clampElementPatch(
  el: LabelElement,
  patch: Partial<LabelElement>,
  tplWidthMm: number,
  tplHeightMm: number
): Partial<LabelElement> {
  const out: Partial<LabelElement> = { ...patch };
  const safeFinite = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  let nextW = safeFinite(out.wMm, el.wMm);
  let nextH = safeFinite(out.hMm, el.hMm);
  const nextX = safeFinite(out.xMm, el.xMm);
  const nextY = safeFinite(out.yMm, el.yMm);

  if (out.wMm !== undefined) {
    const maxW = Math.max(2, tplWidthMm - nextX);
    nextW = roundMm(Math.min(maxW, Math.max(2, nextW)));
    out.wMm = nextW;
  }
  if (out.hMm !== undefined) {
    const maxH = Math.max(1, tplHeightMm - nextY);
    nextH = roundMm(Math.min(maxH, Math.max(1, nextH)));
    out.hMm = nextH;
  }
  if (out.xMm !== undefined) {
    const maxX = Math.max(0, tplWidthMm - nextW);
    out.xMm = roundMm(Math.min(maxX, Math.max(0, nextX)));
  }
  if (out.yMm !== undefined) {
    const maxY = Math.max(0, tplHeightMm - nextH);
    out.yMm = roundMm(Math.min(maxY, Math.max(0, nextY)));
  }
  return out;
}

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
  unit_name: 'اسم الوحدة',
  unit_price: 'سعر الوحدة',
  unit_barcode: 'باركود الوحدة',
};

export const LabelDesignerView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    branches,
    categories,
    units,
    products,
    labelTemplates,
    upsertLabelTemplate,
    setDefaultLabelTemplate,
    deleteLabelTemplate,
    logPrintJob,
    notifyToast,
    can,
  } = usePos();

  const multiUnitOn = isMultiUnitEnabled(currentTenant.settings);
  const unitNameMap = useMemo(
    () => new Map(units.map((u) => [u.id, u.name || u.shortName || 'وحدة'])),
    [units]
  );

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
  const [batchQueue, setBatchQueue] = useState<
    { productId: string; variantId: string; unitId?: string; copies: number }[]
  >(() => {
    const p = products[0];
    const v = p?.variants[0];
    return p && v ? [{ productId: p.id, variantId: v.id, unitId: v.unitId, copies: 5 }] : [];
  });
  const [showPrintPreviewModal, setShowPrintPreviewModal] = useState(false);
  const [labelPrintLayoutMode, setLabelPrintLayoutMode] = useState<'roll' | 'roll_multi' | 'a4_grid'>('roll');
  const labelsPrintRef = useRef<HTMLDivElement | null>(null);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [codeLang, setCodeLang] = useState<PrinterLang>('ZPL');
  const [multiColCode, setMultiColCode] = useState(false);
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
    pointerId?: number;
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
  const canvasSurfaceRef = useRef<HTMLDivElement | null>(null);
  const textSpanRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const [clippedElIds, setClippedElIds] = useState<string[]>([]);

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

  const hasRealProducts = useMemo(
    () => products.some((p) => Array.isArray(p.variants) && p.variants.length > 0),
    [products]
  );

  const buildLabelContextForItem = useCallback(
    (prod: Product, variant: ProductVariant, selectedUnitId?: string): LabelDataContext => {
      const catName = categories.find((c) => c.id === prod.categoryId)?.name || 'عام';
      if (!multiUnitOn) {
        const baseUnitObj = units.find((u) => u.id === variant.unitId) || null;
        return {
          tenant: currentTenant,
          branchName: currentBranch.name,
          categoryName: catName,
          product: prod,
          variant,
          unit: baseUnitObj,
          unitName: baseUnitObj?.name || baseUnitObj?.shortName || variant.name,
        };
      }
      const effUnits = getEffectiveVariantUnits(variant, currentTenant.settings);
      const targetUnitId = selectedUnitId || variant.unitId;
      const selectedVu = effUnits.find((vu) => vu.unitId === targetUnitId) || effUnits[0] || null;
      const resolvedUnitId = selectedVu?.unitId || variant.unitId;
      const unitObj = units.find((u) => u.id === resolvedUnitId) || null;
      const resolvedUnitName =
        unitObj?.name || unitObj?.shortName || unitNameMap.get(resolvedUnitId) || variant.name;
      const resolvedUnitPrice = resolveVariantUnitPrice(
        variant,
        selectedVu,
        currentTenant.settings.decimals
      );
      const resolvedUnitBarcode =
        (selectedVu && !selectedVu.isBase ? (selectedVu.barcode || '').trim() : '') ||
        (variant.barcode || '').trim();
      return {
        tenant: currentTenant,
        branchName: currentBranch.name,
        categoryName: catName,
        product: prod,
        variant,
        unit: unitObj,
        variantUnit: selectedVu,
        unitName: resolvedUnitName,
        unitPrice: resolvedUnitPrice,
        unitBarcode: resolvedUnitBarcode,
      };
    },
    [categories, currentBranch.name, currentTenant, multiUnitOn, unitNameMap, units]
  );

  const previewContext: LabelDataContext = useMemo(() => {
    const firstBatch = batchQueue[0];
    const prod =
      products.find((p) => p.id === firstBatch?.productId && p.variants?.length) ||
      products.find((p) => Array.isArray(p.variants) && p.variants.length > 0);
    const variant =
      prod?.variants.find((v) => v.id === firstBatch?.variantId) || prod?.variants[0];
    if (prod && variant) {
      return buildLabelContextForItem(prod, variant, firstBatch?.unitId);
    }
    return {
      tenant: currentTenant,
      branchName: currentBranch.name,
      categoryName: categories[0]?.name || 'عام',
      product: {
        id: 'sample_preview_prd',
        tenantId: currentTenant.id,
        categoryId: categories[0]?.id || 'cat_sample',
        name: 'منتج تجريبي للمعاينة',
        nameEn: 'Sample Preview Product',
        branchIds: [currentBranch.id],
        active: true,
        variants: [],
      },
      variant: {
        id: 'sample_preview_var',
        sku: 'SAMPLE-001',
        barcode: '6291000000012',
        name: 'حبة قياسية',
        unitId: 'unit_pcs',
        cost: 5,
        price: 12.5,
        stockByBranch: { [currentBranch.id]: 10 },
        lowStockThreshold: 2,
      },
      unitName: 'حبة',
    };
  }, [batchQueue, buildLabelContextForItem, categories, currentBranch.id, currentBranch.name, currentTenant, products]);

  const batchContexts = useMemo(() => {
    return batchQueue
      .map((item) => {
        const prod = products.find((p) => p.id === item.productId);
        const variant = prod?.variants.find((v) => v.id === item.variantId);
        if (!prod || !variant) return null;
        const effectiveUnitId = multiUnitOn ? item.unitId || variant.unitId : variant.unitId;
        const ctx = buildLabelContextForItem(prod, variant, effectiveUnitId);
        return {
          key: `${variant.id}__${effectiveUnitId}`,
          unitId: effectiveUnitId,
          isAdditionalUnit: Boolean(ctx.variantUnit && !ctx.variantUnit.isBase),
          copies: Math.max(1, item.copies),
          ctx,
        };
      })
      .filter(
        (
          x
        ): x is {
          key: string;
          unitId: string;
          isAdditionalUnit: boolean;
          copies: number;
          ctx: LabelDataContext;
        } => x !== null
      );
  }, [batchQueue, buildLabelContextForItem, multiUnitOn, products]);

  const totalBatchLabels = useMemo(
    () => batchContexts.reduce((sum, item) => sum + item.copies, 0),
    [batchContexts]
  );

  const expandedPrintableLabels = useMemo(() => {
    const list: { key: string; ctx: LabelDataContext }[] = [];
    batchContexts.forEach(({ key, copies, ctx }) => {
      for (let i = 0; i < copies; i += 1) {
        list.push({
          key: `${key}_${i}`,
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
    const useMultiCol = multiColCode && activeTemplate.columns > 1;
    if (codeLang === 'ZPL') return generateZPL(activeTemplate, items, { multiColumn: useMultiCol });
    if (codeLang === 'TSPL') return generateTSPL(activeTemplate, items, { multiColumn: useMultiCol });
    if (codeLang === 'EPL') return generateEPL(activeTemplate, items);
    return generateEscPos(activeTemplate, items);
  }, [activeTemplate, batchContexts, codeLang, multiColCode, previewContext, showCodeModal]);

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
      const nextEls = activeTemplate.elements.map((e) =>
        e.id === elId
          ? { ...e, ...clampElementPatch(e, patch, activeTemplate.widthMm, activeTemplate.heightMm) }
          : e
      );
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
    if (inter?.pointerId !== undefined && canvasSurfaceRef.current?.hasPointerCapture?.(inter.pointerId)) {
      try {
        canvasSurfaceRef.current.releasePointerCapture(inter.pointerId);
      } catch {
        // ignore if pointer capture was already released
      }
    }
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
    const isSmall = activeTemplate.widthMm < 20 || activeTemplate.heightMm < 15;
    const marginX = isSmall ? 1 : 3;
    const marginY = isSmall ? 1 : 3;
    const maxAvailW = Math.max(4, activeTemplate.widthMm - marginX * 2);
    const maxAvailH = Math.max(2, activeTemplate.heightMm - marginY * 2);
    const newEl: LabelElement = {
      id: `el_${Date.now().toString(36)}`,
      type,
      label: labelText,
      text: type === 'fixed_text' ? 'عروض خاصة' : undefined,
      dynamicField: dynamicField || (type === 'barcode' ? 'barcode' : undefined),
      barcodeFormat: type === 'barcode' ? 'CODE128' : type === 'qr' ? 'QR' : undefined,
      xMm: marginX,
      yMm: marginY,
      wMm:
        type === 'qr'
          ? Math.min(14, Math.min(maxAvailW, maxAvailH))
          : type === 'rect'
          ? maxAvailW
          : Math.min(34, maxAvailW),
      hMm:
        type === 'line'
          ? 1
          : type === 'qr'
          ? Math.min(14, Math.min(maxAvailW, maxAvailH))
          : type === 'barcode'
          ? Math.min(11, maxAvailH)
          : Math.min(6, maxAvailH),
      fontFamily: 'Cairo',
      fontSizePt: isSmall ? 6 : 9,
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
      if (axis === 'left') patch = { xMm: 0 };
      else if (axis === 'centerX') patch = { xMm: Math.max(0, roundMm((activeTemplate.widthMm - el.wMm) / 2)) };
      else if (axis === 'right') patch = { xMm: Math.max(0, roundMm(activeTemplate.widthMm - el.wMm)) };
      else if (axis === 'top') patch = { yMm: 0 };
      else if (axis === 'centerY') patch = { yMm: Math.max(0, roundMm((activeTemplate.heightMm - el.hMm) / 2)) };
      else if (axis === 'bottom') patch = { yMm: Math.max(0, roundMm(activeTemplate.heightMm - el.hMm)) };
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
      const maxX = Math.max(0, activeTemplate.widthMm - el.wMm);
      const maxY = Math.max(0, activeTemplate.heightMm - el.hMm);
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        updateElement(el.id, { xMm: Math.max(0, el.xMm - step) }, { recordHistory: true });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        updateElement(el.id, { xMm: Math.min(maxX, Math.max(0, el.xMm + step)) }, { recordHistory: true });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateElement(el.id, { yMm: Math.max(0, el.yMm - step) }, { recordHistory: true });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateElement(el.id, { yMm: Math.min(maxY, Math.max(0, el.yMm + step)) }, { recordHistory: true });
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

  useEffect(() => {
    if (!activeTemplate || subTab !== 'designer') {
      setClippedElIds([]);
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      const clipped: string[] = [];
      for (const el of activeTemplate.elements) {
        const edgeOverflow =
          el.xMm + el.wMm > activeTemplate.widthMm + 0.05 ||
          el.yMm + el.hMm > activeTemplate.heightMm + 0.05;
        let textTruncated = false;
        if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
          const span = textSpanRefs.current[el.id];
          if (span && span.clientWidth > 0 && span.scrollWidth > span.clientWidth + 2) {
            textTruncated = true;
          }
          const metrics = computeLabelElementMetrics(el, effectiveScale);
          if (metrics.fontSizePx > metrics.boxHeightPx + 1.5) {
            textTruncated = true;
          }
        }
        if (edgeOverflow || textTruncated) {
          clipped.push(el.id);
        }
      }
      setClippedElIds((prev) =>
        prev.length === clipped.length && prev.every((id, i) => id === clipped[i]) ? prev : clipped
      );
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeTemplate, effectiveScale, previewContext, subTab]);

  const matchingBatchProducts = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    return products.flatMap((p) =>
      p.variants
        .filter(
          (v) =>
            !q ||
            p.name.toLowerCase().includes(q) ||
            (v.barcode || '').toLowerCase().includes(q) ||
            (v.sku || '').toLowerCase().includes(q) ||
            (multiUnitOn &&
              Array.isArray(v.variantUnits) &&
              v.variantUnits.some((vu) => !vu.isBase && (vu.barcode || '').toLowerCase().includes(q)))
        )
        .map((v) => ({ product: p, variant: v }))
    );
  }, [batchSearch, multiUnitOn, products]);

  const renderLabelCardSurface = (ctx: LabelDataContext, scale: number, physicalMm = false) => {
    const pxScale = physicalMm ? CSS_PX_PER_MM : scale;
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
          const metrics = computeLabelElementMetrics(el, pxScale);
          return (
            <div
              key={el.id}
              style={{
                position: 'absolute',
                left: physicalMm ? `${el.xMm}mm` : `${metrics.xPx}px`,
                top: physicalMm ? `${el.yMm}mm` : `${metrics.yPx}px`,
                width: physicalMm ? `${el.wMm}mm` : `${metrics.boxWidthPx}px`,
                height: physicalMm ? `${el.hMm}mm` : `${metrics.boxHeightPx}px`,
                fontFamily: el.fontFamily,
                fontSize: physicalMm ? `${el.fontSizePt}pt` : `${metrics.fontSizePx}px`,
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
                    height={metrics.barcodeHeightPx}
                    width={metrics.barcodeModuleWidthPx}
                    boxWidthPx={metrics.boxWidthPx}
                    boxHeightPx={metrics.boxHeightPx}
                    dpi={activeTemplate.dpi}
                    fontSize={metrics.barcodeCaptionFontPx}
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

  const handleCreateDefaultLabelTemplates = () => {
    const now = new Date().toISOString();
    const tpl50: LabelTemplate = {
      id: `tpl_50x30_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      name: 'ملصق قياسي 50×30 مم',
      widthMm: 50,
      heightMm: 30,
      columns: 1,
      rows: 1,
      gapXMm: 2,
      gapYMm: 2,
      dpi: 203,
      isDefault: true,
      branchId: 'all',
      categoryId: 'all',
      updatedAt: now,
      elements: [
        { id: 'el_t1', label: 'اسم الشركة', type: 'dynamic_field', dynamicField: 'tenant_name', xMm: 2, yMm: 1.5, wMm: 46, hMm: 4, fontFamily: 'Cairo', fontSizePt: 7, fontWeight: 'normal', color: '#334155', align: 'center', rotation: 0 },
        { id: 'el_t2', label: 'اسم المنتج', type: 'dynamic_field', dynamicField: 'product_name', xMm: 2, yMm: 5.5, wMm: 46, hMm: 6, fontFamily: 'Cairo', fontSizePt: 9, fontWeight: 'bold', color: '#0f172a', align: 'center', rotation: 0 },
        { id: 'el_t3', label: 'الباركود', type: 'barcode', dynamicField: 'barcode', barcodeFormat: 'CODE128', xMm: 3, yMm: 12, wMm: 44, hMm: 12, fontFamily: 'IBM Plex Mono', fontSizePt: 7.5, fontWeight: 'normal', color: '#0f172a', align: 'center', rotation: 0 },
        { id: 'el_t4', label: 'السعر', type: 'dynamic_field', dynamicField: 'price', xMm: 2, yMm: 24, wMm: 46, hMm: 5, fontFamily: 'Cairo', fontSizePt: 10, fontWeight: 'bold', color: '#0f172a', align: 'center', rotation: 0 },
      ],
    };
    const tpl38: LabelTemplate = {
      id: `tpl_38x25_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      name: 'ملصق مزدوج 38×25 مم',
      widthMm: 38,
      heightMm: 25,
      columns: 2,
      rows: 1,
      gapXMm: 2,
      gapYMm: 2,
      dpi: 203,
      isDefault: false,
      branchId: 'all',
      categoryId: 'all',
      updatedAt: now,
      elements: [
        { id: 'el_s1', label: 'اسم المنتج', type: 'dynamic_field', dynamicField: 'product_name', xMm: 1.5, yMm: 1.5, wMm: 35, hMm: 5.5, fontFamily: 'Cairo', fontSizePt: 8, fontWeight: 'bold', color: '#0f172a', align: 'center', rotation: 0 },
        { id: 'el_s2', label: 'الباركود', type: 'barcode', dynamicField: 'barcode', barcodeFormat: 'CODE128', xMm: 2, yMm: 7.5, wMm: 34, hMm: 11.5, fontFamily: 'IBM Plex Mono', fontSizePt: 7, fontWeight: 'normal', color: '#0f172a', align: 'center', rotation: 0 },
        { id: 'el_s3', label: 'السعر', type: 'dynamic_field', dynamicField: 'price', xMm: 1.5, yMm: 19, wMm: 35, hMm: 4.5, fontFamily: 'Cairo', fontSizePt: 9, fontWeight: 'bold', color: '#0f172a', align: 'center', rotation: 0 },
      ],
    };
    upsertLabelTemplate(tpl50);
    upsertLabelTemplate(tpl38, { silent: true });
    setSelectedTemplateId(tpl50.id);
    setSelectedElId(tpl50.elements[0].id);
    setSubTab('designer');
    notifyToast('success', 'تم إنشاء قوالب الباركود الافتراضية (50×30 مم و 38×25 مم).');
  };

  if (!activeTemplate) {
    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center space-y-3">
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            نظام طباعة الملصقات والباركود
          </h1>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            لا توجد قوالب ملصقات محفوظة لهذه الشركة بعد. يمكنك إنشاء القوالب الافتراضية الجاهزة (50×30 مم و 38×25 مم) أو إنشاء قالب بمقاس مخصص مباشرة.
          </p>
          {canDesignLabels && (
            <button
              type="button"
              data-testid="create-default-label-templates-btn"
              onClick={handleCreateDefaultLabelTemplates}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء القوالب الافتراضية</span>
            </button>
          )}
        </div>
        <SavedLabelTemplatesPanel
          templates={labelTemplates}
          tenantId={currentTenant.id}
          activeTemplateId=""
          canDesign={canDesignLabels}
          previewContext={previewContext}
          onEditTemplate={(tplId) => {
            switchTemplate(tplId);
            setSubTab('designer');
          }}
          onSetDefault={(tplId) => setDefaultLabelTemplate(tplId)}
          onDeleteTemplate={(tplId) => deleteLabelTemplate(tplId)}
          onCreateTemplate={(tpl) => {
            upsertLabelTemplate(tpl);
            setSelectedTemplateId(tpl.id);
            setSelectedElId(tpl.elements[0]?.id || null);
            setSubTab('designer');
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!hasRealProducts && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2 no-print">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>لا توجد منتجات ذات تباينات حالياً — تعرض المعاينة بيانات تجريبية حتى تتم إضافة منتجات في الكتالوج.</span>
        </div>
      )}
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
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px] font-bold">
              <span className="px-2 py-2 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-l border-slate-200 dark:border-slate-700">
                تصدير لـ BarTender
              </span>
              {(['csv', 'xml', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    const count = downloadBarTenderFile(fmt, products, categories, currentBranch.id);
                    notifyToast('success', `تم تصدير ${count} ملصق بصيغة ${fmt.toUpperCase()} لبرنامج BarTender`);
                  }}
                  className="px-2.5 py-2 uppercase hover:bg-teal-50 dark:hover:bg-teal-950/40 text-teal-700 dark:text-teal-300 border-l last:border-l-0 border-slate-200 dark:border-slate-700"
                >
                  {fmt}
                </button>
              ))}
            </div>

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
                      aria-label="عرض الملصق (مم)"
                      min={10}
                      max={210}
                      disabled={!canDesignLabels}
                      value={activeTemplate.widthMm}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updateTemplate({ widthMm: Math.max(10, Math.min(210, v)) });
                      }}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500">ارتفاع (مم)</span>
                    <input
                      type="number"
                      aria-label="ارتفاع الملصق (مم)"
                      min={10}
                      max={297}
                      disabled={!canDesignLabels}
                      value={activeTemplate.heightMm}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        updateTemplate({ heightMm: Math.max(10, Math.min(297, v)) });
                      }}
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
                  {multiUnitOn && (
                    <>
                      <button
                        type="button"
                        data-testid="add-field-unit-name"
                        disabled={!canDesignLabels}
                        onClick={() => addElement('dynamic_field', 'unit_name')}
                        className="py-1.5 px-2 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 flex items-center gap-1 font-semibold disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3 shrink-0" /> اسم الوحدة
                      </button>
                      <button
                        type="button"
                        data-testid="add-field-unit-price"
                        disabled={!canDesignLabels}
                        onClick={() => addElement('dynamic_field', 'unit_price')}
                        className="py-1.5 px-2 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 flex items-center gap-1 font-semibold disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3 shrink-0" /> سعر الوحدة
                      </button>
                      <button
                        type="button"
                        data-testid="add-field-unit-barcode"
                        disabled={!canDesignLabels}
                        onClick={() => addElement('dynamic_field', 'unit_barcode')}
                        className="py-1.5 px-2 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 flex items-center gap-1 font-semibold col-span-2 disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3 shrink-0" /> باركود الوحدة
                      </button>
                    </>
                  )}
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

              {(activeTemplate.widthMm < 20 || activeTemplate.heightMm < 15) &&
                activeTemplate.elements.some((el) => el.type === 'barcode' || el.type === 'qr') && (
                  <div
                    data-testid="small-barcode-warning"
                    className="px-3.5 py-2 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/80 flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      تنبيه: مقاس الملصق أصغر من 20×15 مم ويحتوي على باركود/QR — الباركود الصغير جداً قد لا يُمسح جيداً بقارئ الباركود.
                    </span>
                  </div>
                )}

              {clippedElIds.length > 0 && (
                <div
                  data-testid="label-clip-warning"
                  className="px-3.5 py-2 bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    تنبيه قص بصري: {clippedElIds.length} عنصر قد يُقتطع نصه أو يتجاوز حدود الملصق — وسّع الصندوق أو صغّر حجم الخط.
                  </span>
                </div>
              )}

              {/* Canvas Area */}
              <div className="p-5 flex flex-col items-center justify-center min-h-[340px] overflow-auto">
                <div className="text-[11px] text-slate-500 mb-3 flex items-center gap-2 flex-wrap justify-center">
                  <span>
                    معاينة حية لـ: <strong>{previewContext.product.name}</strong>
                  </span>
                  {multiUnitOn && hasRealProducts && batchQueue[0] && (
                    <label className="inline-flex items-center gap-1 text-[10px]">
                      <span className="font-semibold text-slate-600 dark:text-slate-300">اختر الوحدة:</span>
                      <select
                        data-testid="preview-unit-select"
                        aria-label="اختر الوحدة"
                        value={batchQueue[0].unitId || previewContext.variant.unitId}
                        onChange={(e) => {
                          const nextUid = e.target.value;
                          setBatchQueue((prev) =>
                            prev.map((row, idx) => (idx === 0 ? { ...row, unitId: nextUid } : row))
                          );
                        }}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {getEffectiveVariantUnits(previewContext.variant, currentTenant.settings).map((vu) => {
                          const uLabel = unitNameMap.get(vu.unitId) || vu.unitId;
                          return (
                            <option key={vu.unitId} value={vu.unitId}>
                              {uLabel} {vu.isBase ? '(أساسية)' : `(×${vu.conversionFactor})`}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                  )}
                  {activeIndicator && (
                    <span className="px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-mono-tabular">
                      {activeIndicator.mode === 'move'
                        ? `X: ${activeIndicator.xMm} مم · Y: ${activeIndicator.yMm} مم`
                        : `W: ${activeIndicator.wMm} مم · H: ${activeIndicator.hMm} مم`}
                    </span>
                  )}
                </div>

                <div
                  ref={canvasSurfaceRef}
                  data-testid="label-canvas"
                  dir="rtl"
                  className="relative bg-white text-slate-900 shadow-md border border-slate-300 select-none touch-none overflow-hidden shrink-0"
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
                      const maxX = Math.max(0, activeTemplate.widthMm - inter.origWMm);
                      const maxY = Math.max(0, activeTemplate.heightMm - inter.origHMm);
                      const rawX = Math.min(maxX, Math.max(0, inter.origXMm + dxMm));
                      const rawY = Math.min(maxY, Math.max(0, inter.origYMm + dyMm));
                      let nextX = rawX;
                      let nextY = rawY;
                      let guideX: number | null = null;
                      let guideY: number | null = null;

                      if (snapEnabled) {
                        const canvasCenterX = activeTemplate.widthMm / 2;
                        const canvasCenterY = activeTemplate.heightMm / 2;
                        const edgeThreshold = 0.8;

                        if (Math.abs(rawX) <= edgeThreshold) {
                          nextX = 0;
                          guideX = 0;
                        } else if (Math.abs(rawX - maxX) <= edgeThreshold) {
                          nextX = roundMm(maxX);
                          guideX = activeTemplate.widthMm;
                        } else if (Math.abs(rawX + inter.origWMm / 2 - canvasCenterX) <= 1) {
                          nextX = Math.round((canvasCenterX - inter.origWMm / 2) * 4) / 4;
                          guideX = canvasCenterX;
                        } else {
                          nextX = Math.round(rawX);
                        }

                        if (Math.abs(rawY) <= edgeThreshold) {
                          nextY = 0;
                          guideY = 0;
                        } else if (Math.abs(rawY - maxY) <= edgeThreshold) {
                          nextY = roundMm(maxY);
                          guideY = activeTemplate.heightMm;
                        } else if (Math.abs(rawY + inter.origHMm / 2 - canvasCenterY) <= 1) {
                          nextY = Math.round((canvasCenterY - inter.origHMm / 2) * 4) / 4;
                          guideY = canvasCenterY;
                        } else {
                          nextY = Math.round(rawY);
                        }
                      } else {
                        nextX = Math.round(rawX * 4) / 4;
                        nextY = Math.round(rawY * 4) / 4;
                      }

                      nextX = roundMm(Math.min(maxX, Math.max(0, nextX)));
                      nextY = roundMm(Math.min(maxY, Math.max(0, nextY)));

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
                      const maxW = Math.max(2, activeTemplate.widthMm - inter.origXMm);
                      const maxH = Math.max(1, activeTemplate.heightMm - inter.origYMm);
                      const rawWInput = Math.min(maxW, Math.max(2, inter.origWMm + dxMm));
                      const rawHInput = Math.min(maxH, Math.max(1, inter.origHMm + dyMm));
                      let guideX: number | null = null;
                      let guideY: number | null = null;
                      let nextW: number;
                      let nextH: number;

                      if (snapEnabled) {
                        if (Math.abs(rawWInput - maxW) <= 0.8) {
                          nextW = roundMm(maxW);
                          guideX = activeTemplate.widthMm;
                        } else {
                          nextW = Math.round(rawWInput);
                        }
                        if (Math.abs(rawHInput - maxH) <= 0.8) {
                          nextH = roundMm(maxH);
                          guideY = activeTemplate.heightMm;
                        } else {
                          nextH = Math.round(rawHInput);
                        }
                      } else {
                        nextW = Math.round(rawWInput * 4) / 4;
                        nextH = Math.round(rawHInput * 4) / 4;
                      }

                      nextW = roundMm(Math.min(maxW, Math.max(2, nextW)));
                      nextH = roundMm(Math.min(maxH, Math.max(1, nextH)));
                      if (nextW === inter.lastWMm && nextH === inter.lastHMm) return;
                      inter.lastWMm = nextW;
                      inter.lastHMm = nextH;
                      inter.moved = true;
                      setGuideLines({ xMm: guideX, yMm: guideY });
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
                  onPointerCancel={commitInteraction}
                >
                  {/* Snap edge & center alignment guide lines */}
                  {guideLines.xMm !== null && (
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 w-px bg-teal-500/80 z-20"
                      style={{
                        left: `${Math.min(activeTemplate.widthMm * effectiveScale - 1, Math.max(0, guideLines.xMm * effectiveScale))}px`,
                      }}
                    />
                  )}
                  {guideLines.yMm !== null && (
                    <div
                      className="pointer-events-none absolute left-0 right-0 h-px bg-teal-500/80 z-20"
                      style={{
                        top: `${Math.min(activeTemplate.heightMm * effectiveScale - 1, Math.max(0, guideLines.yMm * effectiveScale))}px`,
                      }}
                    />
                  )}

                  {activeTemplate.elements.map((el) => {
                    const isSelected = el.id === selectedElId;
                    const isInteracting = activeIndicator?.elId === el.id;
                    const textVal = resolveElementText(el, previewContext);
                    const metrics = computeLabelElementMetrics(el, effectiveScale);
                    return (
                      <div
                        key={el.id}
                        data-testid={`label-el-${el.id}`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedElId(el.id);
                          if (!canDesignLabels) return;
                          try {
                            canvasSurfaceRef.current?.setPointerCapture(e.pointerId);
                          } catch {
                            // ignore synthetic pointer events without active pointerId
                          }
                          interactionRef.current = {
                            mode: 'move',
                            elId: el.id,
                            pointerId: e.pointerId,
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
                          cursor: canDesignLabels ? 'move' : 'default',
                        }}
                        className={`flex items-center overflow-hidden ${
                          isInteracting
                            ? 'ring-2 ring-teal-500 bg-teal-50/50 shadow-md z-10'
                            : isSelected
                            ? 'ring-2 ring-teal-600 bg-teal-50/25'
                            : clippedElIds.includes(el.id)
                            ? 'ring-2 ring-amber-500/85 bg-amber-50/30'
                            : 'hover:ring-1 hover:ring-slate-400'
                        }`}
                      >
                        {(el.type === 'fixed_text' || el.type === 'dynamic_field') && (
                          <span
                            ref={(node) => {
                              textSpanRefs.current[el.id] = node;
                            }}
                            className="w-full truncate leading-tight"
                          >
                            {textVal}
                          </span>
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
                              dpi={activeTemplate.dpi}
                              fontSize={metrics.barcodeCaptionFontPx}
                              fontFamily={el.fontFamily}
                              fontWeight={el.fontWeight}
                            />
                          </div>
                        )}
                        {el.type === 'line' && <div className="w-full h-[2px]" style={{ backgroundColor: el.color }} />}
                        {el.type === 'rect' && <div className="w-full h-full border-2" style={{ borderColor: el.color }} />}

                        {/* RTL-safe bottom-right resize handle for selected element */}
                        {isSelected && canDesignLabels && (
                          <div
                            data-testid={`label-resize-${el.id}`}
                            role="button"
                            tabIndex={0}
                            aria-label="تغيير حجم العنصر"
                            title="سحب لتغيير الحجم"
                            style={{ right: 0, bottom: 0 }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              try {
                                canvasSurfaceRef.current?.setPointerCapture(e.pointerId);
                              } catch {
                                // ignore synthetic pointer events without active pointerId
                              }
                              interactionRef.current = {
                                mode: 'resize',
                                elId: el.id,
                                pointerId: e.pointerId,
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
                            className="absolute w-3.5 h-3.5 rounded-tl bg-teal-700 hover:bg-teal-800 border border-white cursor-nwse-resize z-20 flex items-center justify-center shadow-sm"
                          >
                            <span className="block w-1.5 h-1.5 border-r-2 border-b-2 border-white/90" />
                          </div>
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
                        {(multiUnitOn ||
                          selectedElement.dynamicField === 'unit_name' ||
                          selectedElement.dynamicField === 'unit_price' ||
                          selectedElement.dynamicField === 'unit_barcode') && (
                          <>
                            <option value="unit_name">اسم الوحدة</option>
                            <option value="unit_price">سعر الوحدة</option>
                            <option value="unit_barcode">باركود الوحدة</option>
                          </>
                        )}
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
                          aria-label="الموضع X (مم)"
                          min={0}
                          max={Math.max(0, roundMm(activeTemplate.widthMm - selectedElement.wMm))}
                          step={0.25}
                          disabled={!canDesignLabels}
                          value={selectedElement.xMm}
                          onChange={(e) => {
                            if (e.target.value.trim() === '') return;
                            const v = Number(e.target.value);
                            if (!Number.isFinite(v)) return;
                            updateElement(selectedElement.id, {
                              xMm: Math.min(Math.max(0, activeTemplate.widthMm - selectedElement.wMm), Math.max(0, v)),
                            });
                          }}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">Y</label>
                        <input
                          type="number"
                          aria-label="الموضع Y (مم)"
                          min={0}
                          max={Math.max(0, roundMm(activeTemplate.heightMm - selectedElement.hMm))}
                          step={0.25}
                          disabled={!canDesignLabels}
                          value={selectedElement.yMm}
                          onChange={(e) => {
                            if (e.target.value.trim() === '') return;
                            const v = Number(e.target.value);
                            if (!Number.isFinite(v)) return;
                            updateElement(selectedElement.id, {
                              yMm: Math.min(Math.max(0, activeTemplate.heightMm - selectedElement.hMm), Math.max(0, v)),
                            });
                          }}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">العرض</label>
                        <input
                          type="number"
                          aria-label="عرض العنصر (مم)"
                          min={2}
                          max={Math.max(2, roundMm(activeTemplate.widthMm - selectedElement.xMm))}
                          step={0.25}
                          disabled={!canDesignLabels}
                          value={selectedElement.wMm}
                          onChange={(e) => {
                            if (e.target.value.trim() === '') return;
                            const v = Number(e.target.value);
                            if (!Number.isFinite(v)) return;
                            updateElement(selectedElement.id, {
                              wMm: Math.min(Math.max(2, activeTemplate.widthMm - selectedElement.xMm), Math.max(2, v)),
                            });
                          }}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-[10px] text-slate-500">الارتفاع</label>
                        <input
                          type="number"
                          aria-label="ارتفاع العنصر (مم)"
                          min={1}
                          max={Math.max(1, roundMm(activeTemplate.heightMm - selectedElement.yMm))}
                          step={0.25}
                          disabled={!canDesignLabels}
                          value={selectedElement.hMm}
                          onChange={(e) => {
                            if (e.target.value.trim() === '') return;
                            const v = Number(e.target.value);
                            if (!Number.isFinite(v)) return;
                            updateElement(selectedElement.id, {
                              hMm: Math.min(Math.max(1, activeTemplate.heightMm - selectedElement.yMm), Math.max(1, v)),
                            });
                          }}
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
                          const targetUid = variant.unitId;
                          const exists = prev.find(
                            (x) => x.variantId === variant.id && (x.unitId || variant.unitId) === targetUid
                          );
                          if (exists) {
                            return prev.map((x) =>
                              x.variantId === variant.id && (x.unitId || variant.unitId) === targetUid
                                ? { ...x, copies: x.copies + 1 }
                                : x
                            );
                          }
                          return [...prev, { productId: product.id, variantId: variant.id, unitId: targetUid, copies: 5 }];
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
                  batchQueue.map((item, rowIdx) => {
                    const prod = products.find((p) => p.id === item.productId);
                    const vr = prod?.variants.find((v) => v.id === item.variantId);
                    if (!prod || !vr) return null;
                    const rowUnitId = multiUnitOn ? item.unitId || vr.unitId : vr.unitId;
                    const rowEffUnits = multiUnitOn
                      ? getEffectiveVariantUnits(vr, currentTenant.settings)
                      : [];
                    const selectedVu = rowEffUnits.find((vu) => vu.unitId === rowUnitId) || rowEffUnits[0];
                    const rowBarcode =
                      (multiUnitOn && selectedVu && !selectedVu.isBase ? selectedVu.barcode : '') ||
                      vr.barcode ||
                      vr.sku ||
                      '—';
                    return (
                      <div key={`${item.variantId}__${rowUnitId}__${rowIdx}`} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold truncate">{prod.name} ({vr.name})</div>
                          <div className="text-slate-400 font-mono-tabular text-[11px]">{rowBarcode}</div>
                          {multiUnitOn && (
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="text-[10px] text-slate-500">اختر الوحدة:</span>
                              <select
                                data-testid={`batch-unit-select-${item.variantId}`}
                                aria-label="اختر الوحدة"
                                value={rowUnitId}
                                onChange={(e) => {
                                  const nextUid = e.target.value;
                                  setBatchQueue((prev) =>
                                    prev.map((x, idx) => (idx === rowIdx ? { ...x, unitId: nextUid } : x))
                                  );
                                }}
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-[11px] font-semibold"
                              >
                                {rowEffUnits.map((vu) => {
                                  const uLabel = unitNameMap.get(vu.unitId) || vu.unitId;
                                  return (
                                    <option key={vu.unitId} value={vu.unitId}>
                                      {uLabel} {vu.isBase ? '(أساسية)' : `(×${vu.conversionFactor})`}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="number"
                            min="1"
                            value={item.copies}
                            onChange={(e) =>
                              setBatchQueue((prev) =>
                                prev.map((x, idx) => (idx === rowIdx ? { ...x, copies: Math.max(1, Number(e.target.value)) } : x))
                              )
                            }
                            className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center tabular-nums"
                          />
                          <button
                            onClick={() => setBatchQueue((prev) => prev.filter((_, idx) => idx !== rowIdx))}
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
                  {batchContexts.map(({ key, copies, ctx, isAdditionalUnit }) => (
                    <div
                      key={key}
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
                          {isAdditionalUnit && ctx.unitName ? ` — ${ctx.unitName}` : ''}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono-tabular">
                          {resolveEffectiveLabelBarcode(ctx) || ctx.variant.sku || '—'}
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
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeTemplate.columns > 1 && (codeLang === 'ZPL' || codeLang === 'TSPL') && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={multiColCode}
                      onChange={(e) => setMultiColCode(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>متعدد الأعمدة ({activeTemplate.columns})</span>
                  </label>
                )}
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
                  {activeTemplate.columns > 1 && (
                    <button
                      type="button"
                      onClick={() => setLabelPrintLayoutMode('roll_multi')}
                      className={`px-2.5 py-1.5 ${
                        labelPrintLayoutMode === 'roll_multi'
                          ? 'bg-teal-700 text-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      رول {activeTemplate.columns} أعمدة
                    </button>
                  )}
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
                    const cols = Math.max(1, Number(activeTemplate.columns || 1));
                    const gapX = Math.max(0, Number(activeTemplate.gapXMm ?? 2));
                    const gapY = Math.max(0, Number(activeTemplate.gapYMm ?? 2));
                    const isSingleRoll = labelPrintLayoutMode === 'roll';
                    const isMultiRoll = labelPrintLayoutMode === 'roll_multi' && cols > 1;
                    const pageSize = isSingleRoll
                      ? `${activeTemplate.widthMm}mm ${activeTemplate.heightMm}mm`
                      : isMultiRoll
                      ? `${cols * activeTemplate.widthMm + (cols - 1) * gapX}mm ${activeTemplate.heightMm}mm`
                      : 'A4 portrait';
                    const additionalUnitIds = Array.from(
                      new Set(batchContexts.filter((b) => b.isAdditionalUnit).map((b) => b.unitId))
                    );
                    logPrintJob({
                      branchId: currentBranch.id,
                      userName: currentUser.name,
                      templateName: activeTemplate.name,
                      language: 'ZPL',
                      transport: 'BROWSER',
                      totalLabels: expandedPrintableLabels.length,
                      ...(additionalUnitIds.length > 0
                        ? { unitId: additionalUnitIds[0], unitIds: additionalUnitIds }
                        : {}),
                      summary: `طباعة ${expandedPrintableLabels.length} ملصق (${labelPrintLayoutMode})`,
                    });
                    printDocument(`ملصقات-${activeTemplate.name}`, {
                      target: labelsPrintRef.current,
                      pageSize,
                      pageMargin: isSingleRoll || isMultiRoll ? '0mm' : '8mm',
                      gapXMm: gapX,
                      gapYMm: gapY,
                      columns: isMultiRoll ? cols : undefined,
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
                style={
                  labelPrintLayoutMode === 'a4_grid' || (labelPrintLayoutMode === 'roll_multi' && activeTemplate.columns > 1)
                    ? ({
                        '--label-gap-x': `${Math.max(0, Number(activeTemplate.gapXMm ?? 2))}mm`,
                        '--label-gap-y': `${Math.max(0, Number(activeTemplate.gapYMm ?? 2))}mm`,
                        ...(labelPrintLayoutMode === 'a4_grid'
                          ? {
                              columnGap: `${Math.max(0, Number(activeTemplate.gapXMm ?? 2))}mm`,
                              rowGap: `${Math.max(0, Number(activeTemplate.gapYMm ?? 2))}mm`,
                            }
                          : {
                              rowGap: '12px',
                            }),
                      } as unknown as React.CSSProperties)
                    : undefined
                }
                className={
                  labelPrintLayoutMode === 'roll' || labelPrintLayoutMode === 'roll_multi'
                    ? 'label-roll-print-container flex flex-col items-center gap-3 print:block print:gap-0'
                    : 'label-grid-print-container flex flex-wrap justify-center print:justify-start'
                }
              >
                {labelPrintLayoutMode === 'roll_multi' && activeTemplate.columns > 1
                  ? (() => {
                      const cols = Math.max(2, activeTemplate.columns);
                      const gapX = Math.max(0, Number(activeTemplate.gapXMm ?? 2));
                      const rows: typeof expandedPrintableLabels[] = [];
                      for (let i = 0; i < expandedPrintableLabels.length; i += cols) {
                        rows.push(expandedPrintableLabels.slice(i, i + cols));
                      }
                      return rows.map((row, rowIdx) => (
                        <div
                          key={`row_${rowIdx}`}
                          className="label-roll-multi-row flex items-start justify-start print:shadow-none"
                          style={{ columnGap: `${gapX}mm` }}
                        >
                          {row.map((lbl) => (
                            <div key={lbl.key} className="bg-white shadow-xs print:shadow-none shrink-0">
                              {renderLabelCardSurface(lbl.ctx, PRINT_SHEET_SCALE, true)}
                            </div>
                          ))}
                        </div>
                      ));
                    })()
                  : expandedPrintableLabels.map((lbl) => (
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
