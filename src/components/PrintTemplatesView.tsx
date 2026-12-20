import React, { useMemo, useState } from 'react';
import { Check, Eye, FileText, Lock, Printer, RotateCcw, Save, Sliders } from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  DEFAULT_INVOICE_PRINT_TEMPLATES,
  PRINT_TEMPLATE_LABELS,
  mergeInvoicePrintTemplates,
} from '../services/printTemplates';
import {
  Invoice,
  InvoicePrintTemplateDesign,
  InvoicePrintTemplateKey,
} from '../types/pos';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { printDocument } from '../utils/print';

const ACCENT_PRESETS = [
  { label: 'أخضر زمردي', value: '#0F766E' },
  { label: 'كحلي رسمي', value: '#0F172A' },
  { label: 'أزرق تحصيل', value: '#1D4ED8' },
  { label: 'كهرماني آجل', value: '#B45309' },
  { label: 'بنفسجي مؤسسي', value: '#6D28D9' },
  { label: 'عنابي كلاسيكي', value: '#9F1239' },
];

const TEMPLATE_KEYS: InvoicePrintTemplateKey[] = [
  'cash_thermal',
  'cash_a4',
  'credit_a4',
  'cash_under_collection_a4',
];

export const PrintTemplatesView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    invoices,
    customers,
    salesReps,
    updateTenantSettings,
    navigateTo,
    notifyToast,
  } = usePos();

  const [selectedKey, setSelectedKey] = useState<InvoicePrintTemplateKey>('credit_a4');
  const [templatesMap, setTemplatesMap] = useState(() =>
    mergeInvoicePrintTemplates(currentTenant.settings.invoicePrintTemplates)
  );
  const [sampleSource, setSampleSource] = useState<string>('sample');

  const activeTemplate = templatesMap[selectedKey];
  const meta = PRINT_TEMPLATE_LABELS[selectedKey];

  const updateField = <K extends keyof InvoicePrintTemplateDesign>(
    field: K,
    val: InvoicePrintTemplateDesign[K]
  ) => {
    setTemplatesMap((prev) => ({
      ...prev,
      [selectedKey]: {
        ...prev[selectedKey],
        [field]: val,
      },
    }));
  };

  const sampleInvoice: Invoice = useMemo(() => {
    if (sampleSource !== 'sample') {
      const found = invoices.find((inv) => inv.id === sampleSource);
      if (found) return found;
    }

    const cat =
      selectedKey === 'credit_a4'
        ? 'credit'
        : selectedKey === 'cash_under_collection_a4'
        ? 'cash_under_collection'
        : 'cash';

    const subtotal = 42.5;
    const discount = 2.5;
    const netTotal = 40.0;

    const sampleCust = customers[0];
    const sampleRep =
      salesReps.find((r) => r.id === sampleCust?.salesRepId) || salesReps[0];

    return {
      id: 'inv_preview_sample',
      uuid: 'preview-uuid',
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      shiftId: 'shf_preview',
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: cat === 'cash' ? null : sampleCust?.id || 'cus_sample',
      customerName:
        cat === 'cash' ? 'عميل نقدي' : sampleCust?.name || 'شركة الأفق للتجارة العامة',
      salesRepId: sampleRep?.id,
      salesRepName: sampleRep?.name || 'طارق الخالدي',
      invoiceNumber:
        cat === 'credit'
          ? 'INV-CRD-1042'
          : cat === 'cash_under_collection'
          ? 'INV-COL-1043'
          : 'INV-SLM-1041',
      type: 'sale',
      invoiceCategory: cat,
      printFormat: selectedKey === 'cash_thermal' ? 'thermal' : 'a4',
      collectionStatus: cat === 'cash' ? 'collected' : 'pending',
      collectedAmount: cat === 'cash' ? netTotal : 0,
      dueDate: cat === 'credit' ? '2026-12-31' : undefined,
      invoiceNotes:
        cat === 'cash_under_collection'
          ? 'التسليم عبر المندوب والتحصيل نقداً عند الاستلام'
          : cat === 'credit'
          ? 'سداد خلال 15 يوماً بموجب سند قبض'
          : 'ملاحظات العميل باللغة العربية',
      invoiceNotesEn:
        cat === 'cash_under_collection'
          ? 'Delivery via representative - cash collected upon receipt'
          : cat === 'credit'
          ? 'Payment within 15 days via official receipt voucher'
          : 'Customer invoice notes in English',
      status: 'completed',
      subtotal,
      discount,
      tax: 0,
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
          qty: 5,
          unitPrice: 3.5,
          cost: 2.2,
          lineTotal: 17.5,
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
  ]);

  const handleSave = () => {
    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        invoicePrintTemplates: templatesMap,
      },
    });
    notifyToast('success', 'تم حفظ تصميم قوالب الطباعة وتطبيقها على نقطة البيع والفواتير.');
  };

  const handleResetCurrent = () => {
    setTemplatesMap((prev) => ({
      ...prev,
      [selectedKey]: { ...DEFAULT_INVOICE_PRINT_TEMPLATES[selectedKey] },
    }));
    notifyToast('info', 'تمت استعادة الإعدادات الافتراضية لهذا القالب (اضغط حفظ لتثبيتها).');
  };

  const toggleFlags: Array<{ key: keyof InvoicePrintTemplateDesign; label: string }> = [
    { key: 'showLogo', label: 'إظهار شعار الشركة' },
    { key: 'showBranchInfo', label: 'بيانات الفرع والعنوان والهاتف' },
    { key: 'showTaxNumber', label: 'الرقم الضريبي' },
    { key: 'showCommercialReg', label: 'السجل التجاري' },
    { key: 'showCustomerCard', label: 'بطاقة بيانات العميل' },
    { key: 'showDueDate', label: 'تاريخ الاستحقاق (للآجل)' },
    { key: 'showCollectionBanner', label: 'شريط حالة التحصيل والمتبقي' },
    { key: 'showBarcodeColumn', label: 'عمود الباركود في الجدول' },
    { key: 'showUnitColumn', label: 'عمود الوحدة في الجدول' },
    { key: 'showDiscountColumn', label: 'عرض بند الخصم' },
    { key: 'showPaymentsBreakdown', label: 'تفاصيل الدفع والسداد' },
    { key: 'showSignatures', label: 'توقيعات البائع والمستلم' },
    { key: 'showBarcodeFooter', label: 'باركود رقم الفاتورة أسفل المستند' },
    { key: 'showQrCode', label: 'رمز الاستجابة السريعة (QR)' },
  ];

  const recentInvoices = useMemo(
    () => invoices.filter((i) => i.status === 'completed').slice(0, 12),
    [invoices]
  );

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-teal-700 dark:text-teal-400" />
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
              استوديو قوالب الطباعة المعتمدة
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            تصميم وتخصيص قوالب الفواتير الحرارية ونماذج A4 المعتمدة للفواتير النقدية والآجلة والنقدية تحت التحصيل.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigateTo('settings')}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>
              النظام الحالي:{' '}
              {currentTenant.settings.invoiceSystemMode === 'multi_invoice'
                ? 'فواتير متعدد (نقدي/آجل/تحت التحصيل)'
                : 'حرارية فقط'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('settings', 'printing')}
            className="px-3 py-2 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/30 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>
              الورق: {currentTenant.settings.paperSize === 'letter' ? 'Letter' : 'A4'} · هوامش{' '}
              {currentTenant.settings.printMargins?.top ?? 10}/{currentTenant.settings.printMargins?.right ?? 10}/
              {currentTenant.settings.printMargins?.bottom ?? 10}/{currentTenant.settings.printMargins?.left ?? 10} مم
            </span>
          </button>
          <button
            type="button"
            onClick={handleResetCurrent}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
          <button
            type="button"
            onClick={() => printDocument()}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>تجربة طباعة</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>حفظ قوالب الطباعة</span>
          </button>
        </div>
      </div>

      {/* Template Selector Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 no-print">
        {TEMPLATE_KEYS.map((key) => {
          const info = PRINT_TEMPLATE_LABELS[key];
          const isSelected = selectedKey === key;
          const isMandatoryA4 = key === 'credit_a4' || key === 'cash_under_collection_a4';
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelectedKey(key)}
              className={`text-right p-4 rounded-xl border transition-all ${
                isSelected
                  ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30 ring-1 ring-teal-600'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] font-bold text-teal-700 dark:text-teal-400">
                  {info.badge}
                </span>
                {isMandatoryA4 && (
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                )}
              </div>
              <div className="font-bold text-xs text-slate-900 dark:text-slate-100">{info.name}</div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">{info.description}</div>
            </button>
          );
        })}
      </div>

      {/* Designer Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left / Editor Controls */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 text-xs no-print">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{meta.name}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{meta.description}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block mb-1 text-slate-500 font-semibold">عنوان المستند الرئيسي</label>
              <input
                type="text"
                value={activeTemplate.title}
                onChange={(e) => updateField('title', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block mb-1 text-slate-500 font-semibold">العنوان الفرعي / الوصف</label>
              <input
                type="text"
                value={activeTemplate.subtitle}
                onChange={(e) => updateField('subtitle', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block mb-1 text-slate-500 font-semibold">نمط الترويسة</label>
              <select
                value={activeTemplate.headerLayout}
                onChange={(e) => updateField('headerLayout', e.target.value as 'centered' | 'split')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="split">متقابل (شعار وبيانات يمين + رقم المستند يسار)</option>
                <option value="centered">متمركز بالمنتصف</option>
              </select>
            </div>

            <div>
              <label className="block mb-1 text-slate-500 font-semibold">علامة مائية بالخلفية (A4)</label>
              <input
                type="text"
                value={activeTemplate.watermarkText}
                onChange={(e) => updateField('watermarkText', e.target.value)}
                placeholder="مثال: آجل · تحت التحصيل"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
          </div>

          {/* Accent Color */}
          <div className="space-y-2">
            <label className="block text-slate-500 font-semibold">لون الهوية المعتمد للقالب</label>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => updateField('accentColor', preset.value)}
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
                onChange={(e) => updateField('accentColor', e.target.value)}
                title="لون مخصص"
                className="w-9 h-8 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent p-0.5"
              />
            </div>
          </div>

          {/* Elements & Columns Toggles */}
          <div className="space-y-2">
            <div className="font-semibold text-slate-700 dark:text-slate-300">عناصر وحقول القالب</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {toggleFlags.map((flag) => {
                const checked = Boolean(activeTemplate[flag.key]);
                return (
                  <label
                    key={String(flag.key)}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 cursor-pointer"
                  >
                    <span className="text-[11px] text-slate-700 dark:text-slate-300">{flag.label}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        updateField(
                          flag.key,
                          e.target.checked as InvoicePrintTemplateDesign[typeof flag.key]
                        )
                      }
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Signatures Labels */}
          {activeTemplate.showSignatures && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">تسمية التوقيع الأيمن</label>
                <input
                  type="text"
                  value={activeTemplate.signatureRightLabel}
                  onChange={(e) => updateField('signatureRightLabel', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">تسمية التوقيع الأيسر</label>
                <input
                  type="text"
                  value={activeTemplate.signatureLeftLabel}
                  onChange={(e) => updateField('signatureLeftLabel', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}

          {/* Notes, Terms & Footer */}
          <div className="space-y-3">
            <div>
              <label className="block mb-1 text-slate-500 font-semibold">ملاحظة أعلى الفاتورة (اختياري)</label>
              <input
                type="text"
                value={activeTemplate.headerNote}
                onChange={(e) => updateField('headerNote', e.target.value)}
                placeholder="مثال: هذه الفاتورة قيد التحصيل النقدي..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500 font-semibold">الشروط والأحكام</label>
              <textarea
                rows={3}
                value={activeTemplate.termsText}
                onChange={(e) => updateField('termsText', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500 font-semibold">تذييل الفاتورة</label>
              <input
                type="text"
                value={activeTemplate.footerText}
                onChange={(e) => updateField('footerText', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Right / Live Preview */}
        <div className="xl:col-span-7 space-y-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
            <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
              <Eye className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span>معاينة حية ({activeTemplate.paperType === 'a4' ? 'حجم A4 المعتمد' : `ورق حراري ${currentTenant.settings.receiptWidth}`})</span>
            </div>
            <select
              value={sampleSource}
              onChange={(e) => setSampleSource(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="sample">فاتورة تجريبية مطابقة لنوع القالب</option>
              {recentInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  بيانات فعلية: {inv.invoiceNumber} ({inv.customerName || 'عميل نقدي'})
                </option>
              ))}
            </select>
          </div>

          <div className="bg-slate-100 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 overflow-x-auto print:bg-white print:border-0 print:p-0">
            <InvoicePrintDocument
              invoice={sampleInvoice}
              tenant={currentTenant}
              branch={currentBranch}
              customers={customers}
              salesReps={salesReps}
              overrideFormat={activeTemplate.paperType}
              overrideTemplate={activeTemplate}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
