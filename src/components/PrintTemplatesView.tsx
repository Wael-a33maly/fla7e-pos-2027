import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Eye,
  FileText,
  LayoutTemplate,
  Lock,
  Maximize2,
  Printer,
  RotateCcw,
  Save,
  Sliders,
  Type,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  DEFAULT_A4_TYPOGRAPHY,
  DEFAULT_INVOICE_PRINT_TEMPLATES,
  DEFAULT_PRINT_MARGINS,
  DEFAULT_THERMAL_MARGINS,
  DEFAULT_THERMAL_TYPOGRAPHY,
  PRINT_TEMPLATE_LABELS,
  clampMarginMm,
  mergeInvoicePrintTemplates,
  resolveEffectiveMargins,
  resolveEffectiveTypography,
} from '../services/printTemplates';
import {
  Invoice,
  InvoiceFontFamily,
  InvoicePaperSize,
  InvoicePrintTemplateDesign,
  InvoicePrintTemplateKey,
  InvoiceTypographySettings,
  PrintPageMargins,
  TenantSettings,
} from '../types/pos';
import { printDocument } from '../utils/print';
import { resolveEffectivePrintPreferences } from '../utils/invoicePrintA4';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { PrintPreferencesPanel } from './settings/PrintPreferencesPanel';

const ACCENT_PRESETS = [
  { label: 'أخضر زمردي', value: '#0F766E' },
  { label: 'كحلي رسمي', value: '#0F172A' },
  { label: 'أزرق تحصيل', value: '#1D4ED8' },
  { label: 'كهرماني آجل', value: '#B45309' },
  { label: 'عنابي مرتجع', value: '#BE123C' },
  { label: 'بنفسجي مؤسسي', value: '#6D28D9' },
];

const TEMPLATE_KEYS: InvoicePrintTemplateKey[] = [
  'cash_thermal',
  'cash_a4',
  'credit_a4',
  'cash_under_collection_a4',
  'return_a4',
];

const A4_MARGIN_PRESETS: Array<{ id: string; label: string; margins: PrintPageMargins }> = [
  { id: 'none', label: '0 مم', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: 'tight', label: 'ضيّقة 5مم', margins: { top: 5, right: 5, bottom: 5, left: 5 } },
  { id: 'normal', label: 'قياسية 10مم', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
  { id: 'comfort', label: 'مريحة 15مم', margins: { top: 15, right: 12, bottom: 15, left: 12 } },
  { id: 'wide', label: 'واسعة 20مم', margins: { top: 20, right: 18, bottom: 20, left: 18 } },
];

const THERMAL_MARGIN_PRESETS: Array<{ id: string; label: string; margins: PrintPageMargins }> = [
  { id: 'zero', label: '0 مم', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: 'tight', label: 'ضيّقة 2مم', margins: { top: 2, right: 2, bottom: 2, left: 2 } },
  { id: 'normal', label: 'قياسية 3مم', margins: { top: 3, right: 3, bottom: 3, left: 3 } },
  { id: 'comfort', label: 'مريحة 5مم', margins: { top: 5, right: 4, bottom: 5, left: 4 } },
];

type StudioEditorTab = 'design' | 'content' | 'typography' | 'margins' | 'texts';

export interface PrintTemplatesStudioPanelProps {
  settingsForm: TenantSettings;
  companyName: string;
  onChangeSettings: (next: TenantSettings) => void;
  onSaveAll: () => void;
}

export const PrintTemplatesStudioPanel: React.FC<PrintTemplatesStudioPanelProps> = ({
  settingsForm,
  companyName,
  onChangeSettings,
  onSaveAll,
}) => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    invoices,
    customers,
    salesReps,
    notifyToast,
  } = usePos();

  const [selectedKey, setSelectedKey] = useState<InvoicePrintTemplateKey>('cash_a4');
  const [editorTab, setEditorTab] = useState<StudioEditorTab>('design');
  const [sampleSource, setSampleSource] = useState<string>('sample');
  const [showMarginGuides, setShowMarginGuides] = useState<boolean>(true);
  const [previewZoom, setPreviewZoom] = useState<number>(80);
  const [previewDotMatrix, setPreviewDotMatrix] = useState<boolean>(
    () =>
      settingsForm.printPreferences?.cash === 'dot_matrix' ||
      settingsForm.printPreferences?.credit === 'dot_matrix'
  );
  const previewPrintRef = useRef<HTMLDivElement>(null);

  const templatesMap = useMemo(
    () => mergeInvoicePrintTemplates(settingsForm.invoicePrintTemplates),
    [settingsForm.invoicePrintTemplates]
  );

  const activeTemplate = templatesMap[selectedKey];
  const meta = PRINT_TEMPLATE_LABELS[selectedKey];
  const currentPaperSize: InvoicePaperSize = settingsForm.paperSize === 'letter' ? 'letter' : 'a4';

  const effectivePrefs = resolveEffectivePrintPreferences(settingsForm);
  const globalMargins: PrintPageMargins = {
    top: clampMarginMm(effectivePrefs.marginsMm.top, DEFAULT_PRINT_MARGINS.top),
    right: clampMarginMm(effectivePrefs.marginsMm.right, DEFAULT_PRINT_MARGINS.right),
    bottom: clampMarginMm(effectivePrefs.marginsMm.bottom, DEFAULT_PRINT_MARGINS.bottom),
    left: clampMarginMm(effectivePrefs.marginsMm.left, DEFAULT_PRINT_MARGINS.left),
  };

  const activeEffMargins = resolveEffectiveMargins(settingsForm, activeTemplate);
  const activeTypo = resolveEffectiveTypography(activeTemplate);

  const updateTemplateField = <K extends keyof InvoicePrintTemplateDesign>(
    field: K,
    val: InvoicePrintTemplateDesign[K]
  ) => {
    onChangeSettings({
      ...settingsForm,
      invoicePrintTemplates: {
        ...templatesMap,
        [selectedKey]: {
          ...activeTemplate,
          [field]: val,
        },
      },
    });
  };

  const updateTypoField = <K extends keyof InvoiceTypographySettings>(
    field: K,
    val: InvoiceTypographySettings[K]
  ) => {
    updateTemplateField('typography', {
      ...activeTypo,
      [field]: val,
    });
  };

  const updateGlobalMargin = (side: keyof PrintPageMargins, raw: string) => {
    const val = clampMarginMm(Number(raw), 0);
    const nextMargins = {
      ...globalMargins,
      [side]: val,
    };
    onChangeSettings({
      ...settingsForm,
      printMargins: nextMargins,
      printPreferences: {
        ...effectivePrefs,
        marginsMm: nextMargins,
      },
    });
  };

  const updateTemplateMargin = (side: keyof PrintPageMargins, raw: string) => {
    const val = clampMarginMm(Number(raw), 0);
    const base = activeTemplate.customMargins ||
      (activeTemplate.paperType === 'thermal' ? DEFAULT_THERMAL_MARGINS : globalMargins);
    updateTemplateField('customMargins', {
      ...base,
      [side]: val,
    });
  };

  const handleResetCurrentTemplate = () => {
    onChangeSettings({
      ...settingsForm,
      invoicePrintTemplates: {
        ...templatesMap,
        [selectedKey]: { ...DEFAULT_INVOICE_PRINT_TEMPLATES[selectedKey] },
      },
    });
    notifyToast('info', 'تمت استعادة الإعدادات الافتراضية لهذا القالب (اضغط حفظ لتثبيتها).');
  };

  const previewTenant = useMemo(
    () => ({
      ...currentTenant,
      name: companyName.trim() || currentTenant.name,
      settings: settingsForm,
    }),
    [companyName, currentTenant, settingsForm]
  );

  const sampleInvoice: Invoice = useMemo(() => {
    if (sampleSource !== 'sample' && sampleSource !== 'sample_online') {
      const found = invoices.find((inv) => inv.id === sampleSource);
      if (found) return found;
    }

    const isReturnTemplate = selectedKey === 'return_a4';
    const isOnlineSample = sampleSource === 'sample_online';
    const cat =
      selectedKey === 'credit_a4'
        ? 'credit'
        : selectedKey === 'cash_under_collection_a4'
        ? 'cash_under_collection'
        : 'cash';

    const subtotal = 48.0;
    const discount = 3.0;
    const deliveryFee = isOnlineSample ? 2.0 : 0;
    const tax = settingsForm.taxEnabled && Number(settingsForm.taxRate || 0) > 0
      ? Number((((subtotal - discount) * Number(settingsForm.taxRate || 0)) / 100).toFixed(settingsForm.decimals ?? 3))
      : 0;
    const netTotal = Number((subtotal - discount + deliveryFee + tax).toFixed(settingsForm.decimals ?? 3));

    const sampleCust = customers[0];
    const sampleRep =
      salesReps.find((r) => r.id === sampleCust?.salesRepId) || salesReps[0];

    return {
      id: 'inv_preview_sample',
      uuid: 'preview-uuid',
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      warehouseName: 'المستودع الرئيسي',
      shiftId: 'shf_preview',
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: cat === 'cash' && !isReturnTemplate && !isOnlineSample ? null : sampleCust?.id || 'cus_sample',
      customerName:
        cat === 'cash' && !isReturnTemplate && !isOnlineSample
          ? 'عميل نقدي'
          : sampleCust?.name || 'شركة الأفق للتجارة العامة',
      salesRepId: sampleRep?.id,
      salesRepName: sampleRep?.name || 'طارق الخالدي',
      invoiceNumber: isReturnTemplate
        ? 'RET-SLM-0084'
        : isOnlineSample
        ? 'INV-WEB-2041'
        : cat === 'credit'
        ? 'INV-CRD-1042'
        : cat === 'cash_under_collection'
        ? 'INV-COL-1043'
        : 'INV-SLM-1041',
      parentInvoiceNumber: isReturnTemplate ? 'INV-SLM-1041' : undefined,
      type: isReturnTemplate ? 'return' : 'sale',
      invoiceCategory: cat,
      printFormat: selectedKey === 'cash_thermal' ? 'thermal' : 'a4',
      collectionStatus: cat === 'cash' ? 'collected' : cat === 'credit' ? 'partial' : 'pending',
      collectedAmount: cat === 'cash' ? netTotal : cat === 'credit' ? 15.0 : 0,
      dueDate: cat === 'credit' || cat === 'cash_under_collection' ? '2026-12-31' : undefined,
      isOnlineOrder: isOnlineSample,
      onlineOrderNumber: isOnlineSample ? 'ORD-90412' : undefined,
      deliveryDriverName: isOnlineSample ? 'خالد المنصور' : undefined,
      deliveryZoneName: isOnlineSample ? 'السالمية · قطاع 3' : undefined,
      deliveryFee,
      invoiceNotes: isReturnTemplate
        ? 'استرجاع جزئي وفق الفاتورة الأصلية وبحالة سليمة'
        : cat === 'cash_under_collection'
        ? 'التسليم عبر المندوب والتحصيل نقداً عند الاستلام'
        : cat === 'credit'
        ? 'سداد خلال 15 يوماً بموجب سند قبض'
        : 'ملاحظات العميل باللغة العربية',
      invoiceNotesEn: isReturnTemplate
        ? 'Partial sales return matched against original invoice'
        : cat === 'cash_under_collection'
        ? 'Delivery via representative - cash collected upon receipt'
        : cat === 'credit'
        ? 'Payment within 15 days via official receipt voucher'
        : 'Customer invoice notes in English',
      status: 'completed',
      subtotal,
      discount,
      tax,
      netTotal,
      items: [
        {
          productId: 'p1',
          variantId: 'v1',
          productName: 'أرز بسمتي فاخر',
          productNameEn: 'Premium Basmati Rice',
          variantName: 'كيس 5 كجم',
          unitName: 'كيس',
          barcode: '6291001001015',
          qty: 2,
          unitPrice: 12.5,
          cost: 9.0,
          lineTotal: 25.0,
        },
        {
          productId: 'p2',
          variantId: 'v2',
          productName: 'زيت زيتون بكر ممتاز',
          productNameEn: 'Extra Virgin Olive Oil',
          variantName: 'عبوة 1 لتر',
          unitName: 'عبوة',
          barcode: '6291002002022',
          qty: 4,
          unitPrice: 5.75,
          cost: 3.8,
          lineTotal: 23.0,
        },
      ],
      payments: [
        {
          paymentMethodId:
            cat === 'credit'
              ? 'pm_credit'
              : cat === 'cash_under_collection'
              ? 'pm_under_collection'
              : 'pm_cash',
          methodName:
            cat === 'credit'
              ? 'آجل (ذمة عميل)'
              : cat === 'cash_under_collection'
              ? 'نقدية تحت التحصيل'
              : 'نقدي',
          amount: netTotal,
        },
      ],
      createdOffline: false,
      syncStatus: 'synced',
      deviceId: 'POS-01',
      createdAt: new Date().toISOString(),
    };
  }, [
    currentBranch.id,
    currentTenant.id,
    currentUser.id,
    currentUser.name,
    customers,
    invoices,
    salesReps,
    sampleSource,
    selectedKey,
    settingsForm.decimals,
    settingsForm.taxEnabled,
    settingsForm.taxRate,
  ]);

  const recentInvoices = useMemo(
    () => invoices.filter((i) => i.status === 'completed').slice(0, 15),
    [invoices]
  );

  const toggleGroups: Array<{
    groupTitle: string;
    items: Array<{ key: keyof InvoicePrintTemplateDesign; label: string; defaultVal?: boolean }>;
  }> = [
    {
      groupTitle: 'بيانات الشركة والفرع والترويسة',
      items: [
        { key: 'showLogo', label: 'شعار الشركة' },
        { key: 'showBranchInfo', label: 'الفرع والعنوان والهاتف والبريد' },
        { key: 'showWarehouseInfo', label: 'اسم المستودع', defaultVal: true },
        { key: 'showTaxNumber', label: 'الرقم الضريبي' },
        { key: 'showCommercialReg', label: 'السجل التجاري' },
        { key: 'showEnglishFields', label: 'النصوص الثنائية (إنجليزي)', defaultVal: true },
      ],
    },
    {
      groupTitle: 'بيانات العميل والطلب والتحصيل',
      items: [
        { key: 'showCustomerCard', label: 'بطاقة بيانات العميل' },
        { key: 'showCustomerPhone', label: 'هاتف العميل', defaultVal: true },
        { key: 'showCustomerBalance', label: 'رصيد العميل الحالي' },
        { key: 'showSalesRep', label: 'اسم المندوب', defaultVal: true },
        { key: 'showCashierName', label: 'اسم الكاشير / المُصدر', defaultVal: true },
        { key: 'showDeliveryInfo', label: 'بيانات التوصيل والطلب الأونلاين', defaultVal: true },
        { key: 'showDueDate', label: 'تاريخ الاستحقاق (للآجل/التحصيل)' },
        { key: 'showCollectionBanner', label: 'شريط حالة التحصيل والمتبقي' },
      ],
    },
    {
      groupTitle: 'أعمدة جدول الأصناف',
      items: [
        { key: 'showLineNumberColumn', label: 'عمود الترقيم (#)', defaultVal: true },
        { key: 'showBarcodeColumn', label: 'عمود الباركود / الرمز' },
        { key: 'showUnitColumn', label: 'عمود الوحدة' },
        { key: 'showUnitPriceColumn', label: 'عمود سعر الوحدة', defaultVal: true },
        { key: 'showEnglishNameColumn', label: 'عمود الاسم الإنجليزي', defaultVal: true },
        { key: 'showDiscountColumn', label: 'عرض بند الخصم' },
      ],
    },
    {
      groupTitle: 'الإجماليات والتوقيعات والتذييل',
      items: [
        { key: 'showTaxBreakdown', label: 'تفصيل الضريبة (عند التفعيل)', defaultVal: true },
        { key: 'showTafqeet', label: 'التفقيط (المبلغ كتابةً)', defaultVal: true },
        { key: 'showPaymentsBreakdown', label: 'تفاصيل طرق الدفع والسداد' },
        { key: 'showInvoiceNotes', label: 'صندوق ملاحظات الفاتورة', defaultVal: true },
        { key: 'showSignatures', label: 'توقيعات الاعتماد والاستلام' },
        { key: 'showRecipientLine', label: 'سطر اسم المستلم (A4)', defaultVal: true },
        { key: 'showBarcodeFooter', label: 'باركود رقم الفاتورة' },
        { key: 'showQrCode', label: 'رمز الاستجابة السريعة (QR)' },
      ],
    },
  ];

  return (
    <div className="space-y-4">
      <PrintPreferencesPanel
        settingsForm={settingsForm}
        onChangeSettings={onChangeSettings}
        onPreviewCategory={(cat) => {
          const prefMode = effectivePrefs[cat];
          if (prefMode === 'thermal') {
            setPreviewDotMatrix(false);
            setSelectedKey('cash_thermal');
          } else {
            setSelectedKey(
              cat === 'credit'
                ? 'credit_a4'
                : cat === 'cash_collection'
                ? 'cash_under_collection_a4'
                : 'cash_a4'
            );
            if (prefMode === 'dot_matrix') {
              onChangeSettings({ ...settingsForm, paperSize: 'letter' });
              setPreviewDotMatrix(true);
            } else if (prefMode === 'letter') {
              onChangeSettings({ ...settingsForm, paperSize: 'letter' });
              setPreviewDotMatrix(false);
            } else {
              onChangeSettings({ ...settingsForm, paperSize: 'a4' });
              setPreviewDotMatrix(false);
            }
          }
        }}
      />
      {/* Unified Print, Paper & System Controls Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Printer className="w-5 h-5 text-teal-700 dark:text-teal-400" />
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
                النظام الموحّد للفواتير وقوالب الطباعة والهوامش
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              تحكم كامل في مقاس الورق، الهوامش بالمليمتر، محتويات وأعمدة كل نوع فاتورة، مع معاينة حية مطابقة للطباعة الفعلية.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetCurrentTemplate}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة افتراضي القالب</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const isThermalPreview = activeTemplate.paperType === 'thermal';
                const marginCss = `${activeEffMargins.top}mm ${activeEffMargins.right}mm ${activeEffMargins.bottom}mm ${activeEffMargins.left}mm`;
                printDocument(`معاينة-${sampleInvoice.invoiceNumber}`, {
                  target: previewPrintRef.current,
                  pageSize: isThermalPreview
                    ? undefined
                    : currentPaperSize === 'letter'
                    ? 'letter portrait'
                    : 'A4 portrait',
                  pageMargin: isThermalPreview ? '0mm' : marginCss,
                });
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة تجريبية</span>
            </button>
            <button
              type="button"
              onClick={onSaveAll}
              className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ الإعدادات والقوالب</span>
            </button>
          </div>
        </div>

        {/* Core Paper & POS Printer Settings */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block mb-1 text-slate-500 font-semibold">مقاس الورق الرسمي</label>
            <select
              value={currentPaperSize}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsForm,
                  paperSize: e.target.value as InvoicePaperSize,
                })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="a4">A4 قياسي (210 × 297 mm)</option>
              <option value="letter">US Letter (215.9 × 279.4 mm)</option>
            </select>
          </div>

          <div>
            <label className="block mb-1 text-slate-500 font-semibold">عرض الفاتورة الحرارية</label>
            <select
              value={settingsForm.receiptWidth}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsForm,
                  receiptWidth: e.target.value as '80mm' | '58mm',
                })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="80mm">80mm (رول قياسي)</option>
              <option value="58mm">58mm (رول مصغر)</option>
            </select>
          </div>

          <div>
            <label className="block mb-1 text-slate-500 font-semibold">وضع نظام الفواتير</label>
            <select
              value={settingsForm.invoiceSystemMode || 'thermal_only'}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsForm,
                  invoiceSystemMode: e.target.value as 'thermal_only' | 'multi_invoice',
                })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="thermal_only">طباعة حرارية فقط</option>
              <option value="multi_invoice">متعدد (نقدي · آجل · تحصيل)</option>
            </select>
          </div>

          <div>
            <label className="block mb-1 text-slate-500 font-semibold">صيغة الفاتورة النقدية</label>
            <select
              value={effectivePrefs.cash === 'thermal' ? 'thermal' : 'a4'}
              onChange={(e) => {
                const nextFmt = e.target.value as 'thermal' | 'a4';
                const nextCashMode =
                  nextFmt === 'thermal'
                    ? 'thermal'
                    : currentPaperSize === 'letter'
                    ? 'letter'
                    : 'a4';
                onChangeSettings({
                  ...settingsForm,
                  defaultPrintFormat: nextFmt,
                  defaultInvoicePaper: nextFmt === 'thermal' ? 'thermal' : currentPaperSize,
                  printPreferences: {
                    ...effectivePrefs,
                    cash: nextCashMode,
                  },
                });
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="thermal">إيصال حراري ({settingsForm.receiptWidth})</option>
              <option value="a4">فاتورة ورقية ({currentPaperSize === 'letter' ? 'Letter' : 'A4'})</option>
            </select>
          </div>

          <div>
            <label className="block mb-1 text-slate-500 font-semibold">منفذ الطباعة</label>
            <select
              value={settingsForm.printerConnection}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsForm,
                  printerConnection: e.target.value as TenantSettings['printerConnection'],
                })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="browser">طباعة المتصفح المباشرة</option>
              <option value="qz_tray">QZ Tray</option>
              <option value="webusb">WebUSB API</option>
              <option value="ip_9100">IP:9100 Raw TCP</option>
            </select>
          </div>
        </div>

        {/* P5-2 Default Invoice Paper, Copies & Logo Settings (Synced with PrintPreferences) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div>
            <label className="block mb-1 text-slate-500 font-semibold">نوع الورق الافتراضي للفواتير</label>
            <select
              data-testid="default-invoice-paper-select"
              value={
                effectivePrefs.cash === 'dot_matrix' ? 'letter' : effectivePrefs.cash
              }
              onChange={(e) => {
                const next = e.target.value as 'thermal' | 'a4' | 'letter';
                onChangeSettings({
                  ...settingsForm,
                  defaultInvoicePaper: next,
                  defaultPrintFormat: next === 'thermal' ? 'thermal' : 'a4',
                  paperSize: next === 'letter' ? 'letter' : next === 'a4' ? 'a4' : settingsForm.paperSize,
                  printPreferences: {
                    ...effectivePrefs,
                    cash: next,
                  },
                });
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="thermal">إيصال حراري (Thermal {settingsForm.receiptWidth})</option>
              <option value="a4">ورق رسمي A4 (210 × 297 mm)</option>
              <option value="letter">ورق أمريكي Letter (8.5 × 11 in)</option>
            </select>
          </div>

          <div>
            <label className="block mb-1 text-slate-500 font-semibold">عدد النسخ الافتراضي للطباعة</label>
            <input
              type="number"
              min={1}
              max={10}
              data-testid="default-invoice-copies-input"
              value={settingsForm.invoicePrintCopies ?? 1}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsForm,
                  invoicePrintCopies: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold tabular-nums"
            />
          </div>

          <div className="flex items-end">
            <label className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-200">
              <span>إظهار شعار الشركة في A4 / Letter</span>
              <input
                type="checkbox"
                data-testid="default-invoice-logo-checkbox"
                checked={settingsForm.invoicePrintLogo ?? true}
                onChange={(e) =>
                  onChangeSettings({
                    ...settingsForm,
                    invoicePrintLogo: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-teal-700"
              />
            </label>
          </div>
        </div>

        {/* P5-3 Printers Registry & Dot-Matrix Selection */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-slate-800 dark:text-slate-200">
                تعريف الطابعات ونوع الطابعة النشطة (حرارية / ليزر A4 / Letter / نقطية Dot-Matrix)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                عند تحديد طابعة نقطية (Dot-Matrix) مع مقاس Letter يتم تفعيل القالب الخطي أحادي اللون بدون ظلال أو خلفيات تلقائياً.
              </p>
            </div>
            <button
              type="button"
              data-testid="add-printer-profile-btn"
              onClick={() => {
                const currentPrinters = settingsForm.printers || {};
                const id = `prt_${Date.now()}`;
                onChangeSettings({
                  ...settingsForm,
                  activePrinterId: id,
                  printers: {
                    ...currentPrinters,
                    [id]: {
                      id,
                      name: `طابعة ${Object.keys(currentPrinters).length + 1}`,
                      type: 'dot_matrix',
                      paperSize: 'letter',
                      isDefault: Object.keys(currentPrinters).length === 0,
                    },
                  },
                });
              }}
              className="px-3 py-1.5 rounded-lg border border-teal-600/40 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 font-bold hover:bg-teal-100/70"
            >
              + إضافة طابعة
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {Object.values(
              settingsForm.printers && Object.keys(settingsForm.printers).length > 0
                ? settingsForm.printers
                : {
                    prt_default: {
                      id: 'prt_default',
                      name: 'الطابعة الرئيسية',
                      type:
                        settingsForm.defaultInvoicePaper === 'letter'
                          ? 'letter'
                          : settingsForm.defaultInvoicePaper === 'a4' ||
                            settingsForm.defaultPrintFormat === 'a4'
                          ? 'a4'
                          : 'thermal',
                      isDefault: true,
                    },
                  }
            ).map((prt) => {
              const isSelectedPrinter =
                (settingsForm.activePrinterId || 'prt_default') === prt.id || Boolean(prt.isDefault);
              return (
                <div
                  key={prt.id}
                  data-testid={`printer-card-${prt.id}`}
                  className={`rounded-xl border p-3 flex flex-wrap items-center gap-2 ${
                    isSelectedPrinter
                      ? 'border-teal-600 bg-teal-50/40 dark:bg-teal-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                  }`}
                >
                  <input
                    type="text"
                    value={prt.name}
                    onChange={(e) => {
                      const prev = settingsForm.printers || { [prt.id]: prt };
                      onChangeSettings({
                        ...settingsForm,
                        printers: {
                          ...prev,
                          [prt.id]: { ...prt, name: e.target.value },
                        },
                      });
                    }}
                    className="flex-1 min-w-[120px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
                    placeholder="اسم الطابعة"
                  />
                  <select
                    data-testid={`printer-type-${prt.id}`}
                    value={prt.type}
                    onChange={(e) => {
                      const nextType = e.target.value as 'thermal' | 'a4' | 'letter' | 'dot_matrix';
                      const prev = settingsForm.printers || { [prt.id]: prt };
                      onChangeSettings({
                        ...settingsForm,
                        activePrinterId: prt.id,
                        printers: {
                          ...prev,
                          [prt.id]: {
                            ...prt,
                            type: nextType,
                            paperSize:
                              nextType === 'dot_matrix' || nextType === 'letter'
                                ? 'letter'
                                : nextType === 'a4'
                                ? 'a4'
                                : prt.paperSize,
                            isDefault: true,
                          },
                        },
                        ...(nextType === 'dot_matrix'
                          ? {
                              defaultInvoicePaper: 'letter',
                              defaultPrintFormat: 'a4',
                              paperSize: 'letter',
                              printPreferences: {
                                ...effectivePrefs,
                                credit: 'dot_matrix',
                                cash_collection: 'dot_matrix',
                              },
                            }
                          : {}),
                      });
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
                  >
                    <option value="thermal">حرارية (Thermal)</option>
                    <option value="a4">ليزر / عادية (A4)</option>
                    <option value="letter">أمريكي (Letter)</option>
                    <option value="dot_matrix">طابعة نقطية (Dot-Matrix)</option>
                  </select>
                  <button
                    type="button"
                    data-testid={`printer-activate-${prt.id}`}
                    onClick={() => {
                      const prev = settingsForm.printers || { [prt.id]: prt };
                      const nextMap = { ...prev };
                      for (const k of Object.keys(nextMap)) {
                        nextMap[k] = { ...nextMap[k], isDefault: k === prt.id };
                      }
                      onChangeSettings({
                        ...settingsForm,
                        activePrinterId: prt.id,
                        printers: nextMap,
                      });
                    }}
                    className={`px-2.5 py-1.5 rounded-lg font-bold ${
                      isSelectedPrinter
                        ? 'bg-teal-700 text-white'
                        : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {isSelectedPrinter ? 'نشطة' : 'تفعيل'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5 Invoice Type Template Selector Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 no-print">
        {TEMPLATE_KEYS.map((key) => {
          const info = PRINT_TEMPLATE_LABELS[key];
          const tpl = templatesMap[key];
          const isSelected = selectedKey === key;
          const isMandatoryA4 = key === 'credit_a4' || key === 'cash_under_collection_a4';
          const eff = resolveEffectiveMargins(settingsForm, tpl);
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelectedKey(key)}
              className={`text-right p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-1.5 ${
                isSelected
                  ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30 ring-1 ring-teal-600'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-bold text-teal-700 dark:text-teal-400">
                  {info.badge}
                </span>
                {isMandatoryA4 && <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
              </div>
              <div className="font-bold text-xs text-slate-900 dark:text-slate-100 leading-snug">
                {info.name}
              </div>
              <div className="text-[10.5px] font-mono-tabular text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                هوامش: {eff.top}/{eff.right}/{eff.bottom}/{eff.left} مم
                {tpl.useCustomMargins ? ' (مخصّصة)' : ' (عامة)'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Studio Workspace: Left Editor Controls + Right Live WYSIWYG Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Editor Controls Column */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs no-print">
          {/* Active Template Title + Internal Control Tabs */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
                  {meta.name}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">{meta.description}</div>
              </div>
            </div>

            <div className="grid grid-cols-5 gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg">
              {(
                [
                  { id: 'design', label: 'التصميم', icon: LayoutTemplate },
                  { id: 'content', label: 'المحتوى', icon: FileText },
                  { id: 'typography', label: 'الخطوط', icon: Type },
                  { id: 'margins', label: 'الهوامش', icon: Maximize2 },
                  { id: 'texts', label: 'النصوص', icon: Sliders },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = editorTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setEditorTab(t.id)}
                    className={`py-1.5 px-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 transition ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-4 max-h-[760px] overflow-y-auto">
            {/* SUB-TAB 1: Design & Header & Colors */}
            {editorTab === 'design' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block mb-1 text-slate-500 font-semibold">عنوان المستند الرئيسي</label>
                    <input
                      type="text"
                      value={activeTemplate.title}
                      onChange={(e) => updateTemplateField('title', e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block mb-1 text-slate-500 font-semibold">
                      العنوان الفرعي / الإنجليزي
                    </label>
                    <input
                      type="text"
                      value={activeTemplate.subtitle}
                      onChange={(e) => updateTemplateField('subtitle', e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-slate-500 font-semibold">نمط الترويسة</label>
                    <select
                      value={activeTemplate.headerLayout}
                      onChange={(e) =>
                        updateTemplateField('headerLayout', e.target.value as 'centered' | 'split')
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      <option value="split">متقابل (يمين عربي · شعار · يسار إنجليزي)</option>
                      <option value="centered">متمركز بالمنتصف</option>
                    </select>
                  </div>

                  <div>
                    <label className="block mb-1 text-slate-500 font-semibold">علامة مائية (A4)</label>
                    <input
                      type="text"
                      value={activeTemplate.watermarkText}
                      onChange={(e) => updateTemplateField('watermarkText', e.target.value)}
                      placeholder="مثال: آجل · تحت التحصيل"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-slate-500 font-semibold">حجم الخط العام</label>
                    <select
                      value={activeTemplate.fontScale || 'normal'}
                      onChange={(e) =>
                        updateTemplateField(
                          'fontScale',
                          e.target.value as InvoicePrintTemplateDesign['fontScale']
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      <option value="compact">مدمج (Compact)</option>
                      <option value="normal">قياسي (Balanced)</option>
                      <option value="large">واضح كبير (Large)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block mb-1 text-slate-500 font-semibold">كثافة جدول الأصناف</label>
                    <select
                      value={activeTemplate.tableDensity || 'comfortable'}
                      onChange={(e) =>
                        updateTemplateField(
                          'tableDensity',
                          e.target.value as InvoicePrintTemplateDesign['tableDensity']
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      <option value="comfortable">مريح للطباعة الرسمية</option>
                      <option value="compact">مكثّف لأكبر عدد أصناف بالصفحة</option>
                    </select>
                  </div>
                </div>

                {/* Accent Color */}
                <div className="space-y-2 pt-1">
                  <label className="block text-slate-500 font-semibold">لون الهوية المعتمد للقالب</label>
                  <div className="flex flex-wrap items-center gap-2">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => updateTemplateField('accentColor', preset.value)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                          activeTemplate.accentColor === preset.value
                            ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-slate-800'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: preset.value }}
                        />
                        <span>{preset.label}</span>
                        {activeTemplate.accentColor === preset.value && <Check className="w-3 h-3" />}
                      </button>
                    ))}
                    <input
                      type="color"
                      value={activeTemplate.accentColor}
                      onChange={(e) => updateTemplateField('accentColor', e.target.value)}
                      title="لون مخصص"
                      className="w-9 h-8 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent p-0.5"
                    />
                  </div>
                </div>

                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">
                    شريط تنبيه أعلى الفاتورة (اختياري)
                  </label>
                  <input
                    type="text"
                    value={activeTemplate.headerNote}
                    onChange={(e) => updateTemplateField('headerNote', e.target.value)}
                    placeholder="مثال: هذه الفاتورة صادرة للتحصيل النقدي..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>
            )}

            {/* SUB-TAB 2: Granular Invoice Content & Columns */}
            {editorTab === 'content' && (
              <div className="space-y-4">
                {toggleGroups.map((group) => (
                  <div key={group.groupTitle} className="space-y-2">
                    <div className="font-bold text-slate-800 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800 pb-1">
                      {group.groupTitle}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {group.items.map((item) => {
                        const raw = activeTemplate[item.key];
                        const checked =
                          typeof raw === 'boolean' ? raw : Boolean(item.defaultVal ?? false);
                        return (
                          <label
                            key={String(item.key)}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 cursor-pointer hover:border-teal-400/60"
                          >
                            <span className="text-[11px] text-slate-700 dark:text-slate-300 font-medium">
                              {item.label}
                            </span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                updateTemplateField(
                                  item.key,
                                  e.target.checked as InvoicePrintTemplateDesign[typeof item.key]
                                )
                              }
                              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Signatures Labels & Count */}
                {activeTemplate.showSignatures && (
                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        إعدادات خانات التوقيع
                      </span>
                      {activeTemplate.paperType === 'a4' && (
                        <select
                          value={activeTemplate.signatureCount === 2 ? 2 : 3}
                          onChange={(e) =>
                            updateTemplateField('signatureCount', Number(e.target.value) as 2 | 3)
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-bold"
                        >
                          <option value={2}>توقيعان (يمين + يسار)</option>
                          <option value={3}>3 توقيعات (يمين + وسط + يسار)</option>
                        </select>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block mb-1 text-slate-500 font-semibold">التوقيع الأيمن</label>
                        <input
                          type="text"
                          value={activeTemplate.signatureRightLabel}
                          onChange={(e) => updateTemplateField('signatureRightLabel', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      {activeTemplate.paperType === 'a4' && activeTemplate.signatureCount !== 2 && (
                        <div>
                          <label className="block mb-1 text-slate-500 font-semibold">التوقيع الأوسط</label>
                          <input
                            type="text"
                            value={activeTemplate.signatureCenterLabel || ''}
                            onChange={(e) => updateTemplateField('signatureCenterLabel', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block mb-1 text-slate-500 font-semibold">التوقيع الأيسر</label>
                        <input
                          type="text"
                          value={activeTemplate.signatureLeftLabel}
                          onChange={(e) => updateTemplateField('signatureLeftLabel', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 3: Per-Section Typography & Product Table Row Height */}
            {editorTab === 'typography' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      التحكم الدقيق في خطوط الفاتورة وجدول المنتجات
                    </div>
                    <div className="text-[11px] text-slate-500">
                      اضبط نوع الخط وأحجام النصوص لكل قسم وارتفاع أسطر الجدول بما يلائم وضوح الطباعة.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateTemplateField(
                        'typography',
                        activeTemplate.paperType === 'thermal'
                          ? { ...DEFAULT_THERMAL_TYPOGRAPHY }
                          : { ...DEFAULT_A4_TYPOGRAPHY }
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>افتراضي الخطوط</span>
                  </button>
                </div>

                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">عائلة الخط المعتمدة للمستند</label>
                  <select
                    value={activeTypo.fontFamily}
                    onChange={(e) => updateTypoField('fontFamily', e.target.value as InvoiceFontFamily)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold"
                  >
                    <option value="cairo">Cairo — خط مؤسسي حديث وواضح (موصى به)</option>
                    <option value="tajawal">Tajawal — خط أنيق متناسق للفواتير</option>
                    <option value="tahoma">Tahoma — خط كلاسيكي حاد للطابعات الحرارية</option>
                    <option value="system">خط النظام الافتراضي (System UI)</option>
                  </select>
                </div>

                {/* Products Table Dedicated Controls */}
                <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/20 p-3.5 space-y-3">
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    خطوط وأبعاد جدول المنتجات
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-300 font-semibold">
                        خط رأس الجدول (px)
                      </label>
                      <input
                        type="number"
                        min={7.5}
                        max={14}
                        step={0.5}
                        value={activeTypo.tableHeaderFontSize}
                        onChange={(e) =>
                          updateTypoField('tableHeaderFontSize', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-300 font-semibold">
                        خط أسطر الأصناف (px)
                      </label>
                      <input
                        type="number"
                        min={7.5}
                        max={14}
                        step={0.5}
                        value={activeTypo.tableBodyFontSize}
                        onChange={(e) =>
                          updateTypoField('tableBodyFontSize', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-300 font-semibold">
                        ارتفاع الحشو بالسطر (px)
                      </label>
                      <input
                        type="number"
                        min={1.5}
                        max={9}
                        step={0.5}
                        value={activeTypo.tableCellPaddingY}
                        onChange={(e) =>
                          updateTypoField('tableCellPaddingY', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                  </div>
                  <label className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      إبراز نصوص وأرقام أسطر جدول المنتجات بخط سميك (Bold)
                    </span>
                    <input
                      type="checkbox"
                      checked={activeTypo.tableBoldItems}
                      onChange={(e) => updateTypoField('tableBoldItems', e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                  </label>
                </div>

                {/* All Other Invoice Sections Font Sizes */}
                <div className="space-y-2">
                  <div className="font-bold text-slate-800 dark:text-slate-200">
                    أحجام الخطوط لأجزاء الفاتورة الأخرى (px)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                        الهيدر (بيانات الشركة عربي/إنجليزي)
                      </label>
                      <input
                        type="number"
                        min={7.5}
                        max={16}
                        step={0.5}
                        value={activeTypo.headerFontSize}
                        onChange={(e) => updateTypoField('headerFontSize', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                        نوع الفاتورة (العنوان الرئيسي)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={22}
                        step={0.5}
                        value={activeTypo.titleFontSize}
                        onChange={(e) => updateTypoField('titleFontSize', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                        بيانات العميل وبيانات الفاتورة
                      </label>
                      <input
                        type="number"
                        min={7.5}
                        max={14}
                        step={0.5}
                        value={activeTypo.metaFontSize}
                        onChange={(e) => updateTypoField('metaFontSize', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                        الإجماليات والتفقيط والسداد
                      </label>
                      <input
                        type="number"
                        min={8}
                        max={16}
                        step={0.5}
                        value={activeTypo.totalsFontSize}
                        onChange={(e) => updateTypoField('totalsFontSize', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                        التذييل والملاحظات والشروط والتوقيعات
                      </label>
                      <input
                        type="number"
                        min={7.5}
                        max={13}
                        step={0.5}
                        value={activeTypo.footerFontSize}
                        onChange={(e) => updateTypoField('footerFontSize', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SUB-TAB 4: Full Margin Controls (Global + Per-Template) */}
            {editorTab === 'margins' && (
              <div className="space-y-4">
                {/* Per-Template Mode Selector */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        نطاق الهوامش لهذا القالب ({meta.badge})
                      </div>
                      <div className="text-[11px] text-slate-500">
                        يمكنك استخدام هوامش الورق العامة أو ضبط هوامش مخصصة مستقلة لهذا القالب.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => updateTemplateField('useCustomMargins', false)}
                      className={`py-2 px-3 rounded-lg border text-[11px] font-bold transition ${
                        !activeTemplate.useCustomMargins
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600'
                      }`}
                    >
                      استخدام الهوامش العامة ({globalMargins.top}/{globalMargins.right}/{globalMargins.bottom}/{globalMargins.left} مم)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const base =
                          activeTemplate.customMargins ||
                          (activeTemplate.paperType === 'thermal'
                            ? DEFAULT_THERMAL_MARGINS
                            : globalMargins);
                        onChangeSettings({
                          ...settingsForm,
                          invoicePrintTemplates: {
                            ...templatesMap,
                            [selectedKey]: {
                              ...activeTemplate,
                              useCustomMargins: true,
                              customMargins: { ...base },
                            },
                          },
                        });
                      }}
                      className={`py-2 px-3 rounded-lg border text-[11px] font-bold transition ${
                        activeTemplate.useCustomMargins
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600'
                      }`}
                    >
                      هوامش مخصصة لهذا القالب
                    </button>
                  </div>
                </div>

                {/* Margin Controls (either custom for this template OR global A4/Letter) */}
                {activeTemplate.useCustomMargins ? (
                  <div className="space-y-3 rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/30 dark:bg-teal-950/20 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        هوامش القالب المخصصة بالمليمتر (mm)
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {(activeTemplate.paperType === 'thermal'
                          ? THERMAL_MARGIN_PRESETS
                          : A4_MARGIN_PRESETS
                        ).map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              updateTemplateField('customMargins', { ...preset.margins })
                            }
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10.5px] font-semibold hover:border-teal-500"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {(
                        [
                          { side: 'top', label: 'أعلى (mm)' },
                          { side: 'bottom', label: 'أسفل (mm)' },
                          { side: 'right', label: 'يمين (mm)' },
                          { side: 'left', label: 'يسار (mm)' },
                        ] as const
                      ).map((item) => (
                        <div key={item.side}>
                          <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                            {item.label}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={45}
                            value={activeEffMargins[item.side]}
                            onChange={(e) => updateTemplateMargin(item.side, e.target.value)}
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-bold tabular-nums"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        الهوامش العامة للطباعة ({currentPaperSize === 'letter' ? 'Letter' : 'A4'})
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {A4_MARGIN_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              onChangeSettings({
                                ...settingsForm,
                                printMargins: { ...preset.margins },
                                printPreferences: {
                                  ...effectivePrefs,
                                  marginsMm: { ...preset.margins },
                                },
                              })
                            }
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10.5px] font-semibold hover:border-teal-500"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {(
                        [
                          { side: 'top', label: 'أعلى (mm)' },
                          { side: 'bottom', label: 'أسفل (mm)' },
                          { side: 'right', label: 'يمين (mm)' },
                          { side: 'left', label: 'يسار (mm)' },
                        ] as const
                      ).map((item) => (
                        <div key={item.side}>
                          <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
                            {item.label}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={45}
                            value={globalMargins[item.side]}
                            onChange={(e) => updateGlobalMargin(item.side, e.target.value)}
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-bold tabular-nums"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Visual Margin Schematic Box */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      مخطط الهوامش الفعلي المطبّق
                    </span>
                    <span className="font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                      {activeTemplate.paperType === 'thermal'
                        ? `رول ${settingsForm.receiptWidth}`
                        : currentPaperSize === 'letter'
                        ? 'Letter'
                        : 'A4'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center tabular-nums text-[11px]">
                    <div className="rounded-lg bg-slate-100 dark:bg-slate-800 py-2">
                      <div className="text-[10px] text-slate-500">أعلى</div>
                      <div className="font-extrabold">{activeEffMargins.top} مم</div>
                    </div>
                    <div className="rounded-lg bg-slate-100 dark:bg-slate-800 py-2">
                      <div className="text-[10px] text-slate-500">يمين</div>
                      <div className="font-extrabold">{activeEffMargins.right} مم</div>
                    </div>
                    <div className="rounded-lg bg-slate-100 dark:bg-slate-800 py-2">
                      <div className="text-[10px] text-slate-500">أسفل</div>
                      <div className="font-extrabold">{activeEffMargins.bottom} مم</div>
                    </div>
                    <div className="rounded-lg bg-slate-100 dark:bg-slate-800 py-2">
                      <div className="text-[10px] text-slate-500">يسار</div>
                      <div className="font-extrabold">{activeEffMargins.left} مم</div>
                    </div>
                  </div>
                  {activeTemplate.paperType === 'a4' &&
                    Math.min(
                      activeEffMargins.top,
                      activeEffMargins.right,
                      activeEffMargins.bottom,
                      activeEffMargins.left
                    ) < 3 && (
                      <p className="text-[10.5px] text-amber-700 dark:text-amber-400 font-medium">
                        ملاحظة: أغلب الطابعات المكتبية تفرض حداً أدنى 3–5 مم على حواف الورق غير القابلة للطباعة.
                      </p>
                    )}
                </div>
              </div>
            )}

            {/* SUB-TAB 4: Texts, Terms, Thermal Header/Footer & Statement Footer */}
            {editorTab === 'texts' && (
              <div className="space-y-3.5">
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">
                    ترويسة الفاتورة الحرارية العامة
                  </label>
                  <input
                    type="text"
                    value={settingsForm.receiptHeader}
                    onChange={(e) =>
                      onChangeSettings({ ...settingsForm, receiptHeader: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">
                    تذييل الفاتورة الحرارية العام
                  </label>
                  <input
                    type="text"
                    value={settingsForm.receiptFooter}
                    onChange={(e) =>
                      onChangeSettings({ ...settingsForm, receiptFooter: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">
                    الشروط والأحكام الخاصة بهذا القالب ({meta.badge})
                  </label>
                  <textarea
                    rows={3}
                    value={activeTemplate.termsText}
                    onChange={(e) => updateTemplateField('termsText', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">
                    تذييل أسفل القالب المحدد
                  </label>
                  <input
                    type="text"
                    value={activeTemplate.footerText}
                    onChange={(e) => updateTemplateField('footerText', e.target.value)}
                    placeholder="عبارة شكر أو رقم خدمة العملاء..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="block mb-1 text-slate-500 font-semibold">
                    تذييل كشف حساب العميل والمورد (المطبوع و PDF)
                  </label>
                  <textarea
                    rows={3}
                    value={settingsForm.customerStatementFooter || ''}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settingsForm,
                        customerStatementFooter: e.target.value,
                      })
                    }
                    placeholder="يُعتبر هذا الكشف صحيحاً ما لم يردنا اعتراض خطي خلال 15 يوماً..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs leading-relaxed"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live Real Preview Column */}
        <div className="xl:col-span-7 space-y-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
            <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
              <Eye className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span>
                معاينة حية (
                {activeTemplate.paperType === 'a4'
                  ? `${currentPaperSize === 'letter' ? (previewDotMatrix ? 'Letter Dot-Matrix' : 'Letter') : 'A4'} · هوامش ${activeEffMargins.top}/${activeEffMargins.right}/${activeEffMargins.bottom}/${activeEffMargins.left} مم`
                  : `حراري ${settingsForm.receiptWidth} · هوامش ${activeEffMargins.top}/${activeEffMargins.right}/${activeEffMargins.bottom}/${activeEffMargins.left} مم`}
                )
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Quick Paper-Family Preview Switcher (A4 / Letter / Dot-Matrix / 80mm / 58mm) */}
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDotMatrix(false);
                    onChangeSettings({ ...settingsForm, paperSize: 'a4' });
                    if (selectedKey === 'cash_thermal') setSelectedKey('cash_a4');
                  }}
                  className={`px-2.5 py-1 font-bold ${
                    activeTemplate.paperType === 'a4' && currentPaperSize === 'a4'
                      ? 'bg-teal-700 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  A4
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDotMatrix(false);
                    onChangeSettings({ ...settingsForm, paperSize: 'letter' });
                    if (selectedKey === 'cash_thermal') setSelectedKey('cash_a4');
                  }}
                  className={`px-2.5 py-1 font-bold border-r border-slate-200 dark:border-slate-700 ${
                    activeTemplate.paperType === 'a4' && currentPaperSize === 'letter' && !previewDotMatrix
                      ? 'bg-teal-700 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Letter
                </button>
                <button
                  type="button"
                  data-testid="studio-preview-dot-matrix"
                  onClick={() => {
                    setPreviewDotMatrix(true);
                    onChangeSettings({ ...settingsForm, paperSize: 'letter' });
                    if (selectedKey === 'cash_thermal') setSelectedKey('cash_a4');
                  }}
                  className={`px-2.5 py-1 font-bold border-r border-slate-200 dark:border-slate-700 ${
                    activeTemplate.paperType === 'a4' && currentPaperSize === 'letter' && previewDotMatrix
                      ? 'bg-teal-700 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Dot-Matrix
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDotMatrix(false);
                    onChangeSettings({ ...settingsForm, receiptWidth: '80mm' });
                    setSelectedKey('cash_thermal');
                  }}
                  className={`px-2.5 py-1 font-bold border-r border-slate-200 dark:border-slate-700 ${
                    activeTemplate.paperType === 'thermal' && settingsForm.receiptWidth === '80mm'
                      ? 'bg-teal-700 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  80mm
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDotMatrix(false);
                    onChangeSettings({ ...settingsForm, receiptWidth: '58mm' });
                    setSelectedKey('cash_thermal');
                  }}
                  className={`px-2.5 py-1 font-bold border-r border-slate-200 dark:border-slate-700 ${
                    activeTemplate.paperType === 'thermal' && settingsForm.receiptWidth === '58mm'
                      ? 'bg-teal-700 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  58mm
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowMarginGuides((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                  showMarginGuides
                    ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Sliders className="w-3 h-3" />
                <span>دليل الهوامش</span>
              </button>

              {activeTemplate.paperType === 'a4' && (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                  {[75, 80, 100].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setPreviewZoom(z)}
                      className={`px-2 py-1 font-mono-tabular font-bold ${
                        previewZoom === z
                          ? 'bg-teal-700 text-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {z}%
                    </button>
                  ))}
                </div>
              )}

              <select
                value={sampleSource}
                onChange={(e) => setSampleSource(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs max-w-[230px]"
              >
                <option value="sample">عينة قياسية مطابقة للقالب</option>
                <option value="sample_online">عينة طلب أونلاين وتوصيل</option>
                {recentInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    بيانات فعلية: {inv.invoiceNumber} ({inv.customerName || 'عميل نقدي'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-slate-100 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 overflow-x-auto print:bg-white print:border-0 print:p-0">
            <div
              className="mx-auto print:transform-none"
              style={
                activeTemplate.paperType === 'a4' && previewZoom < 100
                  ? {
                      zoom: previewZoom / 100,
                    }
                  : undefined
              }
            >
              <div ref={previewPrintRef}>
                <InvoicePrintDocument
                  invoice={sampleInvoice}
                  tenant={previewTenant}
                  branch={currentBranch}
                  customers={customers}
                  salesReps={salesReps}
                  overrideFormat={activeTemplate.paperType}
                  overridePaperSize={currentPaperSize}
                  dotMatrix={activeTemplate.paperType === 'a4' && currentPaperSize === 'letter' && previewDotMatrix}
                  overrideTemplate={activeTemplate}
                  showMarginGuides={showMarginGuides}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const PrintTemplatesView: React.FC = () => {
  const { currentTenant, updateTenantSettings, notifyToast } = usePos();
  const [form, setForm] = useState<TenantSettings>(currentTenant.settings);

  const handleSave = () => {
    updateTenantSettings({
      ...currentTenant,
      settings: form,
    });
    notifyToast('success', 'تم حفظ إعدادات الطباعة والهوامش وقوالب الفواتير بنجاح.');
  };

  return (
    <PrintTemplatesStudioPanel
      settingsForm={form}
      companyName={currentTenant.name}
      onChangeSettings={setForm}
      onSaveAll={handleSave}
    />
  );
};
