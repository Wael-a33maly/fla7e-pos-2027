import {
  Invoice,
  InvoiceCategory,
  InvoiceFontFamily,
  InvoicePrintFormat,
  InvoicePrintTemplateDesign,
  InvoicePrintTemplateKey,
  InvoicePrintTemplatesMap,
  InvoiceTypographySettings,
  PrintPageMargins,
  TenantSettings,
} from '../types/pos';
import { resolveEffectivePrintPreferences } from '../utils/invoicePrintA4';

export const DEFAULT_PRINT_MARGINS: PrintPageMargins = {
  top: 10,
  right: 10,
  bottom: 10,
  left: 10,
};

export const DEFAULT_THERMAL_MARGINS: PrintPageMargins = {
  top: 3,
  right: 3,
  bottom: 3,
  left: 3,
};

export const DEFAULT_A4_TYPOGRAPHY: Required<InvoiceTypographySettings> = {
  fontFamily: 'cairo',
  headerFontSize: 10.5,
  titleFontSize: 14.5,
  metaFontSize: 10,
  tableHeaderFontSize: 10,
  tableBodyFontSize: 10,
  tableCellPaddingY: 4,
  tableBoldItems: false,
  totalsFontSize: 10.5,
  footerFontSize: 9.5,
};

export const DEFAULT_THERMAL_TYPOGRAPHY: Required<InvoiceTypographySettings> = {
  fontFamily: 'cairo',
  headerFontSize: 13,
  titleFontSize: 16,
  metaFontSize: 12,
  tableHeaderFontSize: 12,
  tableBodyFontSize: 12.5,
  tableCellPaddingY: 4,
  tableBoldItems: true,
  totalsFontSize: 14,
  footerFontSize: 11.5,
};

export const PRINT_TEMPLATE_LABELS: Record<
  InvoicePrintTemplateKey,
  { name: string; description: string; badge: string }
> = {
  cash_thermal: {
    name: 'إيصال نقدي حراري (80mm / 58mm)',
    description: 'قالب الطباعة الحرارية السريعة لفواتير البيع النقدي وإيصالات الكاشير والتوصيل.',
    badge: 'حرارية · نقدي',
  },
  cash_a4: {
    name: 'فاتورة مبيعات نقدية معتمدة (A4)',
    description: 'النموذج الرسمي الورقي لفواتير البيع النقدي والشبكة والطلبات المسددة.',
    badge: 'A4 · نقدي',
  },
  credit_a4: {
    name: 'فاتورة مبيعات آجلة معتمدة (A4)',
    description: 'قالب A4 إلزامي لفواتير البيع الآجل والذمم مع رصيد العميل وتاريخ الاستحقاق والتوقيعات.',
    badge: 'A4 إجباري · آجل',
  },
  cash_under_collection_a4: {
    name: 'فاتورة نقدية تحت التحصيل معتمدة (A4)',
    description: 'قالب A4 إلزامي للفواتير المرسلة للتحصيل النقدي اللاحق مع إقرار الاستلام وحالة التحصيل.',
    badge: 'A4 إجباري · تحت التحصيل',
  },
  return_a4: {
    name: 'إشعار مرتجع مبيعات / دائن (A4)',
    description: 'نموذج A4 المعتمد لمرتجعات المبيعات مع مرجع الفاتورة الأصلية وتفاصيل الاسترداد والمخزن.',
    badge: 'A4 · مرتجع',
  },
};

export const DEFAULT_INVOICE_PRINT_TEMPLATES: InvoicePrintTemplatesMap = {
  cash_thermal: {
    templateKey: 'cash_thermal',
    title: 'فاتورة مبيعات نقدية',
    subtitle: 'إيصال بيع فوري مدفوع',
    paperType: 'thermal',
    accentColor: '#0F172A',
    headerLayout: 'centered',
    fontScale: 'normal',
    tableDensity: 'compact',
    typography: { ...DEFAULT_THERMAL_TYPOGRAPHY },
    useCustomMargins: true,
    customMargins: { ...DEFAULT_THERMAL_MARGINS },
    showLogo: true,
    showBranchInfo: true,
    showWarehouseInfo: false,
    showTaxNumber: true,
    showCommercialReg: false,
    showEnglishFields: false,
    showCustomerCard: true,
    showCustomerPhone: true,
    showCustomerBalance: false,
    showSalesRep: false,
    showCashierName: true,
    showDeliveryInfo: true,
    showDueDate: false,
    showCollectionBanner: false,
    showLineNumberColumn: false,
    showBarcodeColumn: false,
    showUnitColumn: true,
    showUnitPriceColumn: true,
    showEnglishNameColumn: false,
    showDiscountColumn: true,
    showTaxBreakdown: true,
    showTafqeet: false,
    showPaymentsBreakdown: true,
    showInvoiceNotes: true,
    showSignatures: false,
    signatureCount: 2,
    signatureRightLabel: 'أمين الصندوق',
    signatureCenterLabel: 'المراجع',
    signatureLeftLabel: 'المستلم',
    showRecipientLine: false,
    showQrCode: true,
    showBarcodeFooter: true,
    watermarkText: '',
    headerNote: '',
    termsText: 'البضاعة المباعة ترد أو تستبدل خلال 14 يوماً وفق الشروط المعتمدة مع إحضار الإيصال الأصلي.',
    footerText: 'شكراً لتسوقكم معنا',
  },
  cash_a4: {
    templateKey: 'cash_a4',
    title: 'فاتورة مبيعات نقدية',
    subtitle: 'Cash Sales Invoice',
    paperType: 'a4',
    accentColor: '#0F766E',
    headerLayout: 'split',
    fontScale: 'normal',
    tableDensity: 'compact',
    typography: { ...DEFAULT_A4_TYPOGRAPHY },
    useCustomMargins: false,
    customMargins: { ...DEFAULT_PRINT_MARGINS },
    showLogo: true,
    showBranchInfo: true,
    showWarehouseInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showEnglishFields: true,
    showCustomerCard: true,
    showCustomerPhone: true,
    showCustomerBalance: false,
    showSalesRep: true,
    showCashierName: true,
    showDeliveryInfo: true,
    showDueDate: false,
    showCollectionBanner: false,
    showLineNumberColumn: true,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showUnitPriceColumn: true,
    showEnglishNameColumn: true,
    showDiscountColumn: true,
    showTaxBreakdown: true,
    showTafqeet: true,
    showPaymentsBreakdown: true,
    showInvoiceNotes: true,
    showSignatures: true,
    signatureCount: 2,
    signatureRightLabel: 'البائع / أمين الصندوق',
    signatureCenterLabel: 'المندوب',
    signatureLeftLabel: 'المستلم',
    showRecipientLine: true,
    showQrCode: true,
    showBarcodeFooter: false,
    watermarkText: '',
    headerNote: '',
    termsText: 'البضاعة المباعة تُسلّم مطابقة للمواصفات والكميات المذكورة أعلاه.',
    footerText: '',
  },
  credit_a4: {
    templateKey: 'credit_a4',
    title: 'فاتورة مبيعات آجلة',
    subtitle: 'Credit Sales Invoice',
    paperType: 'a4',
    accentColor: '#B45309',
    headerLayout: 'split',
    fontScale: 'normal',
    tableDensity: 'compact',
    typography: { ...DEFAULT_A4_TYPOGRAPHY },
    useCustomMargins: false,
    customMargins: { ...DEFAULT_PRINT_MARGINS },
    showLogo: true,
    showBranchInfo: true,
    showWarehouseInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showEnglishFields: true,
    showCustomerCard: true,
    showCustomerPhone: true,
    showCustomerBalance: true,
    showSalesRep: true,
    showCashierName: true,
    showDeliveryInfo: true,
    showDueDate: true,
    showCollectionBanner: true,
    showLineNumberColumn: true,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showUnitPriceColumn: true,
    showEnglishNameColumn: true,
    showDiscountColumn: true,
    showTaxBreakdown: true,
    showTafqeet: true,
    showPaymentsBreakdown: true,
    showInvoiceNotes: true,
    showSignatures: true,
    signatureCount: 3,
    signatureRightLabel: 'مدير المبيعات',
    signatureCenterLabel: 'المندوب',
    signatureLeftLabel: 'أمين المخازن',
    showRecipientLine: true,
    showQrCode: true,
    showBarcodeFooter: false,
    watermarkText: 'آجل',
    headerNote: 'فاتورة بيع آجل تُقيّد على حساب العميل وتُسدد قبل تاريخ الاستحقاق الموضح أدناه.',
    termsText: 'يلتزم العميل بسداد كامل قيمة الفاتورة في موعد الاستحقاق المحدد بموجب سند قبض رسمي.',
    footerText: '',
  },
  cash_under_collection_a4: {
    templateKey: 'cash_under_collection_a4',
    title: 'فاتورة نقدية تحت التحصيل',
    subtitle: 'Cash Under Collection Invoice',
    paperType: 'a4',
    accentColor: '#1D4ED8',
    headerLayout: 'split',
    fontScale: 'normal',
    tableDensity: 'compact',
    typography: { ...DEFAULT_A4_TYPOGRAPHY },
    useCustomMargins: false,
    customMargins: { ...DEFAULT_PRINT_MARGINS },
    showLogo: true,
    showBranchInfo: true,
    showWarehouseInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showEnglishFields: true,
    showCustomerCard: true,
    showCustomerPhone: true,
    showCustomerBalance: true,
    showSalesRep: true,
    showCashierName: true,
    showDeliveryInfo: true,
    showDueDate: true,
    showCollectionBanner: true,
    showLineNumberColumn: true,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showUnitPriceColumn: true,
    showEnglishNameColumn: true,
    showDiscountColumn: true,
    showTaxBreakdown: true,
    showTafqeet: true,
    showPaymentsBreakdown: true,
    showInvoiceNotes: true,
    showSignatures: true,
    signatureCount: 3,
    signatureRightLabel: 'مدير المبيعات',
    signatureCenterLabel: 'مندوب التحصيل',
    signatureLeftLabel: 'أمين المخازن',
    showRecipientLine: true,
    showQrCode: true,
    showBarcodeFooter: false,
    watermarkText: 'تحت التحصيل',
    headerNote: 'فاتورة صادرة للتحصيل النقدي — لا تُعد مسددة إلا بعد تأكيد التحصيل وإصدار سند قبض معتمد.',
    termsText: 'يرجى تسليم المبلغ المستحق لمندوب التحصيل أو السائق المعتمد مع مطابقة الأصناف عند الاستلام.',
    footerText: '',
  },
  return_a4: {
    templateKey: 'return_a4',
    title: 'إشعار مرتجع مبيعات',
    subtitle: 'Sales Return / Credit Note',
    paperType: 'a4',
    accentColor: '#BE123C',
    headerLayout: 'split',
    fontScale: 'normal',
    tableDensity: 'compact',
    typography: { ...DEFAULT_A4_TYPOGRAPHY },
    useCustomMargins: false,
    customMargins: { ...DEFAULT_PRINT_MARGINS },
    showLogo: true,
    showBranchInfo: true,
    showWarehouseInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showEnglishFields: true,
    showCustomerCard: true,
    showCustomerPhone: true,
    showCustomerBalance: true,
    showSalesRep: true,
    showCashierName: true,
    showDeliveryInfo: false,
    showDueDate: false,
    showCollectionBanner: true,
    showLineNumberColumn: true,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showUnitPriceColumn: true,
    showEnglishNameColumn: true,
    showDiscountColumn: true,
    showTaxBreakdown: true,
    showTafqeet: true,
    showPaymentsBreakdown: true,
    showInvoiceNotes: true,
    showSignatures: true,
    signatureCount: 3,
    signatureRightLabel: 'مدير المبيعات',
    signatureCenterLabel: 'أمين الصندوق / المحاسب',
    signatureLeftLabel: 'أمين المخازن',
    showRecipientLine: true,
    showQrCode: true,
    showBarcodeFooter: false,
    watermarkText: 'مرتجع',
    headerNote: 'إشعار مرتجع مبيعات معتمد ومرتبط بالفاتورة الأصلية الموضحة في بيانات المستند.',
    termsText: 'تم فحص الأصناف المرتجعة وإعادتها للمخزون وفق سياسة الاسترجاع المعتمدة.',
    footerText: '',
  },
};

function mergeSingleTemplate(
  key: InvoicePrintTemplateKey,
  custom?: Partial<InvoicePrintTemplateDesign>
): InvoicePrintTemplateDesign {
  const def = DEFAULT_INVOICE_PRINT_TEMPLATES[key];
  const mergedMargins: PrintPageMargins = {
    top: custom?.customMargins?.top ?? def.customMargins?.top ?? DEFAULT_PRINT_MARGINS.top,
    right: custom?.customMargins?.right ?? def.customMargins?.right ?? DEFAULT_PRINT_MARGINS.right,
    bottom: custom?.customMargins?.bottom ?? def.customMargins?.bottom ?? DEFAULT_PRINT_MARGINS.bottom,
    left: custom?.customMargins?.left ?? def.customMargins?.left ?? DEFAULT_PRINT_MARGINS.left,
  };
  const defaultTypo =
    key === 'cash_thermal' ? DEFAULT_THERMAL_TYPOGRAPHY : DEFAULT_A4_TYPOGRAPHY;
  const mergedTypography: Required<InvoiceTypographySettings> = {
    ...defaultTypo,
    ...(def.typography || {}),
    ...(custom?.typography || {}),
  };
  return {
    ...def,
    ...(custom || {}),
    customMargins: mergedMargins,
    typography: mergedTypography,
    templateKey: key,
    paperType: key === 'cash_thermal' ? 'thermal' : 'a4',
  };
}

export function resolveFontFamilyCss(family?: InvoiceFontFamily): string {
  switch (family) {
    case 'tajawal':
      return '"Tajawal", "Cairo", sans-serif';
    case 'tahoma':
      return 'Tahoma, "Cairo", Arial, sans-serif';
    case 'system':
      return 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
    case 'cairo':
    default:
      return '"Cairo", "Tajawal", sans-serif';
  }
}

export function resolveEffectiveTypography(
  template?: Partial<InvoicePrintTemplateDesign>
): Required<InvoiceTypographySettings> {
  const base =
    template?.paperType === 'thermal' ? DEFAULT_THERMAL_TYPOGRAPHY : DEFAULT_A4_TYPOGRAPHY;
  const scaleDelta =
    template?.fontScale === 'compact' ? -0.5 : template?.fontScale === 'large' ? 1 : 0;
  const t = template?.typography;
  const clamp = (val: number | undefined, fallback: number, min: number, max: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Number(n.toFixed(1))));
  };
  return {
    fontFamily: t?.fontFamily || base.fontFamily,
    headerFontSize: clamp(t?.headerFontSize, base.headerFontSize + scaleDelta, 8, 18),
    titleFontSize: clamp(t?.titleFontSize, base.titleFontSize + scaleDelta, 11, 24),
    metaFontSize: clamp(t?.metaFontSize, base.metaFontSize + scaleDelta, 8, 16),
    tableHeaderFontSize: clamp(t?.tableHeaderFontSize, base.tableHeaderFontSize + scaleDelta, 8, 16),
    tableBodyFontSize: clamp(t?.tableBodyFontSize, base.tableBodyFontSize + scaleDelta, 8, 16),
    tableCellPaddingY: clamp(t?.tableCellPaddingY, base.tableCellPaddingY, 1.5, 9),
    tableBoldItems: t?.tableBoldItems ?? base.tableBoldItems,
    totalsFontSize: clamp(t?.totalsFontSize, base.totalsFontSize + scaleDelta, 9, 18),
    footerFontSize: clamp(t?.footerFontSize, base.footerFontSize + scaleDelta, 8, 15),
  };
}

export function mergeInvoicePrintTemplates(
  custom?: Partial<Record<InvoicePrintTemplateKey, Partial<InvoicePrintTemplateDesign>>>
): InvoicePrintTemplatesMap {
  return {
    cash_thermal: mergeSingleTemplate('cash_thermal', custom?.cash_thermal),
    cash_a4: mergeSingleTemplate('cash_a4', custom?.cash_a4),
    credit_a4: mergeSingleTemplate('credit_a4', custom?.credit_a4),
    cash_under_collection_a4: mergeSingleTemplate(
      'cash_under_collection_a4',
      custom?.cash_under_collection_a4
    ),
    return_a4: mergeSingleTemplate('return_a4', custom?.return_a4),
  };
}

export function clampMarginMm(val: number | undefined, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(45, Math.max(0, Math.round(n)));
}

export function resolveEffectiveMargins(
  settings: TenantSettings | undefined,
  template?: Partial<InvoicePrintTemplateDesign>
): PrintPageMargins {
  const prefs = resolveEffectivePrintPreferences(settings);
  const fallback =
    template?.paperType === 'thermal' ? DEFAULT_THERMAL_MARGINS : DEFAULT_PRINT_MARGINS;
  const source =
    template?.useCustomMargins && template.customMargins
      ? template.customMargins
      : template?.paperType === 'thermal'
      ? template.customMargins || DEFAULT_THERMAL_MARGINS
      : prefs.marginsMm;

  return {
    top: clampMarginMm(source?.top, fallback.top),
    right: clampMarginMm(source?.right, fallback.right),
    bottom: clampMarginMm(source?.bottom, fallback.bottom),
    left: clampMarginMm(source?.left, fallback.left),
  };
}

export function isMandatoryA4Category(category?: InvoiceCategory): boolean {
  return category === 'credit' || category === 'cash_under_collection';
}

export function resolveEffectivePrintFormat(
  settings: TenantSettings | undefined,
  category: InvoiceCategory = 'cash',
  requestedFormat?: InvoicePrintFormat
): InvoicePrintFormat {
  if (requestedFormat === 'a4' || requestedFormat === 'thermal') {
    return requestedFormat;
  }
  if (category === 'credit' || category === 'cash_under_collection') {
    return 'a4';
  }
  const prefs = resolveEffectivePrintPreferences(settings);
  return prefs.cash === 'thermal' ? 'thermal' : 'a4';
}

export function resolveInvoiceCategory(invoice: Pick<Invoice, 'invoiceCategory' | 'payments'>): InvoiceCategory {
  if (
    invoice.invoiceCategory === 'cash' ||
    invoice.invoiceCategory === 'credit' ||
    invoice.invoiceCategory === 'cash_under_collection'
  ) {
    return invoice.invoiceCategory;
  }
  const hasUnderCollection = invoice.payments?.some(
    (p) =>
      p.paymentMethodId === 'pm_under_collection' ||
      p.methodName.includes('تحت التحصيل') ||
      p.methodName.toLowerCase().includes('under_collection')
  );
  if (hasUnderCollection) return 'cash_under_collection';
  const hasCredit = invoice.payments?.some(
    (p) =>
      p.paymentMethodId === 'pm_credit' ||
      p.methodName.includes('آجل') ||
      p.methodName.toLowerCase().includes('credit')
  );
  if (hasCredit) return 'credit';
  return 'cash';
}

export function resolveInvoiceTemplateKey(
  category: InvoiceCategory,
  printFormat: InvoicePrintFormat,
  invoiceType?: Invoice['type']
): InvoicePrintTemplateKey {
  if (printFormat === 'thermal') return 'cash_thermal';
  if (invoiceType === 'return') return 'return_a4';
  if (category === 'credit') return 'credit_a4';
  if (category === 'cash_under_collection') return 'cash_under_collection_a4';
  return 'cash_a4';
}

export function getInvoiceCategoryLabel(category: InvoiceCategory): string {
  if (category === 'credit') return 'فاتورة آجلة';
  if (category === 'cash_under_collection') return 'نقدية تحت التحصيل';
  return 'فاتورة نقدية';
}

export interface ConfiguredPrintTemplateOption {
  key: InvoicePrintTemplateKey;
  label: string;
  badge: string;
  paperType: InvoicePrintFormat;
  template: InvoicePrintTemplateDesign;
}

const ORDERED_TEMPLATE_KEYS: InvoicePrintTemplateKey[] = [
  'cash_thermal',
  'cash_a4',
  'credit_a4',
  'cash_under_collection_a4',
  'return_a4',
];

export function resolvePreferredTemplateKey(
  settings: TenantSettings | undefined,
  category: InvoiceCategory = 'cash',
  invoiceType?: Invoice['type']
): InvoicePrintTemplateKey {
  if (invoiceType === 'return') return 'return_a4';
  if (category === 'credit') return 'credit_a4';
  if (category === 'cash_under_collection') return 'cash_under_collection_a4';
  const prefs = resolveEffectivePrintPreferences(settings);
  return prefs.cash === 'thermal' ? 'cash_thermal' : 'cash_a4';
}

export function getConfiguredTemplateOptions(
  settings: TenantSettings | undefined
): ConfiguredPrintTemplateOption[] {
  const merged = mergeInvoicePrintTemplates(settings?.invoicePrintTemplates);
  return ORDERED_TEMPLATE_KEYS.map((key) => {
    const tpl = merged[key];
    const meta = PRINT_TEMPLATE_LABELS[key];
    const customTitle = (tpl.title || '').trim();
    const label = customTitle ? `${customTitle} (${meta.badge})` : meta.name;
    return {
      key,
      label,
      badge: meta.badge,
      paperType: tpl.paperType,
      template: tpl,
    };
  });
}
