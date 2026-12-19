import {
  Invoice,
  InvoiceCategory,
  InvoicePrintFormat,
  InvoicePrintTemplateDesign,
  InvoicePrintTemplateKey,
  InvoicePrintTemplatesMap,
  TenantSettings,
} from '../types/pos';

export const PRINT_TEMPLATE_LABELS: Record<
  InvoicePrintTemplateKey,
  { name: string; description: string; badge: string }
> = {
  cash_thermal: {
    name: 'إيصال نقدي حراري (80mm / 58mm)',
    description: 'قالب الطباعة الحرارية السريعة لفواتير البيع النقدي وإيصالات الكاشير.',
    badge: 'حرارية · نقدي',
  },
  cash_a4: {
    name: 'فاتورة نقدية معتمدة (A4)',
    description: 'النموذج الرسمي A4 لفواتير البيع النقدي والشبكة عند اختيار الطباعة الورقية.',
    badge: 'A4 · نقدي',
  },
  credit_a4: {
    name: 'فاتورة مبيعات آجلة معتمدة (A4)',
    description: 'قالب A4 إلزامي لفواتير البيع الآجل والذمم مع بيانات العميل وتاريخ الاستحقاق والتوقيعات.',
    badge: 'A4 إجباري · آجل',
  },
  cash_under_collection_a4: {
    name: 'فاتورة نقدية تحت التحصيل معتمدة (A4)',
    description: 'قالب A4 إلزامي للفواتير المرسلة للتحصيل النقدي اللاحق مع إقرار الاستلام والتحصيل.',
    badge: 'A4 إجباري · تحت التحصيل',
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
    showLogo: true,
    showBranchInfo: true,
    showTaxNumber: true,
    showCommercialReg: false,
    showCustomerCard: true,
    showDueDate: false,
    showCollectionBanner: false,
    showBarcodeColumn: false,
    showUnitColumn: false,
    showDiscountColumn: true,
    showPaymentsBreakdown: true,
    showSignatures: false,
    signatureRightLabel: 'أمين الصندوق',
    signatureLeftLabel: 'المستلم',
    showQrCode: true,
    showBarcodeFooter: true,
    watermarkText: '',
    headerNote: '',
    termsText: 'البضاعة المباعة ترد أو تستبدل خلال 14 يوماً وفق الشروط المعتمدة.',
    footerText: 'شكراً لتسوقكم معنا',
  },
  cash_a4: {
    templateKey: 'cash_a4',
    title: 'فاتورة نقدية',
    subtitle: '',
    paperType: 'a4',
    accentColor: '#0F766E',
    headerLayout: 'split',
    showLogo: true,
    showBranchInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showCustomerCard: true,
    showDueDate: false,
    showCollectionBanner: false,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showDiscountColumn: true,
    showPaymentsBreakdown: false,
    showSignatures: true,
    signatureRightLabel: 'مدير المبيعات',
    signatureLeftLabel: 'أمين المخازن',
    showQrCode: false,
    showBarcodeFooter: false,
    watermarkText: '',
    headerNote: '',
    termsText: '',
    footerText: '',
  },
  credit_a4: {
    templateKey: 'credit_a4',
    title: 'فاتورة آجلة',
    subtitle: '',
    paperType: 'a4',
    accentColor: '#0F172A',
    headerLayout: 'split',
    showLogo: true,
    showBranchInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showCustomerCard: true,
    showDueDate: true,
    showCollectionBanner: false,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showDiscountColumn: true,
    showPaymentsBreakdown: false,
    showSignatures: true,
    signatureRightLabel: 'مدير المبيعات',
    signatureLeftLabel: 'أمين المخازن',
    showQrCode: false,
    showBarcodeFooter: false,
    watermarkText: '',
    headerNote: '',
    termsText: '',
    footerText: '',
  },
  cash_under_collection_a4: {
    templateKey: 'cash_under_collection_a4',
    title: 'فاتورة نقدية تحت التحصيل',
    subtitle: '',
    paperType: 'a4',
    accentColor: '#1D4ED8',
    headerLayout: 'split',
    showLogo: true,
    showBranchInfo: true,
    showTaxNumber: true,
    showCommercialReg: true,
    showCustomerCard: true,
    showDueDate: true,
    showCollectionBanner: false,
    showBarcodeColumn: true,
    showUnitColumn: true,
    showDiscountColumn: true,
    showPaymentsBreakdown: false,
    showSignatures: true,
    signatureRightLabel: 'مدير المبيعات',
    signatureLeftLabel: 'أمين المخازن',
    showQrCode: false,
    showBarcodeFooter: false,
    watermarkText: '',
    headerNote: '',
    termsText: '',
    footerText: '',
  },
};

export function mergeInvoicePrintTemplates(
  custom?: Partial<Record<InvoicePrintTemplateKey, Partial<InvoicePrintTemplateDesign>>>
): InvoicePrintTemplatesMap {
  return {
    cash_thermal: {
      ...DEFAULT_INVOICE_PRINT_TEMPLATES.cash_thermal,
      ...(custom?.cash_thermal || {}),
      templateKey: 'cash_thermal',
      paperType: 'thermal',
    },
    cash_a4: {
      ...DEFAULT_INVOICE_PRINT_TEMPLATES.cash_a4,
      ...(custom?.cash_a4 || {}),
      templateKey: 'cash_a4',
      paperType: 'a4',
    },
    credit_a4: {
      ...DEFAULT_INVOICE_PRINT_TEMPLATES.credit_a4,
      ...(custom?.credit_a4 || {}),
      templateKey: 'credit_a4',
      paperType: 'a4',
    },
    cash_under_collection_a4: {
      ...DEFAULT_INVOICE_PRINT_TEMPLATES.cash_under_collection_a4,
      ...(custom?.cash_under_collection_a4 || {}),
      templateKey: 'cash_under_collection_a4',
      paperType: 'a4',
    },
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
  if (isMandatoryA4Category(category)) {
    return 'a4';
  }
  if (requestedFormat === 'a4' || requestedFormat === 'thermal') {
    return requestedFormat;
  }
  return settings?.defaultPrintFormat || 'thermal';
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
  printFormat: InvoicePrintFormat
): InvoicePrintTemplateKey {
  if (category === 'credit') return 'credit_a4';
  if (category === 'cash_under_collection') return 'cash_under_collection_a4';
  return printFormat === 'a4' ? 'cash_a4' : 'cash_thermal';
}

export function getInvoiceCategoryLabel(category: InvoiceCategory): string {
  if (category === 'credit') return 'فاتورة آجلة';
  if (category === 'cash_under_collection') return 'نقدية تحت التحصيل';
  return 'فاتورة نقدية';
}
