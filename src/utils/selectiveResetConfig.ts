export type SelectiveResetModuleKey =
  | 'invoices_shifts'
  | 'installments'
  | 'quotations'
  | 'purchases'
  | 'purchase_orders'
  | 'warehouse_movements'
  | 'batches_serials'
  | 'expenses'
  | 'accounting_vouchers'
  | 'loyalty_txs'
  | 'storefront_orders'
  | 'storefront_catalog'
  | 'products_catalog'
  | 'customers'
  | 'suppliers'
  | 'notifications_audit'
  | 'fiscal_archives';

export interface SelectiveResetModuleDef {
  key: SelectiveResetModuleKey;
  label: string;
  group: 'operations' | 'accounting' | 'catalog' | 'storefront' | 'system';
  description: string;
  impact: string;
  risk: 'low' | 'medium' | 'high' | 'critical';
  /** Other module keys that MUST also be deleted to avoid broken references */
  cascadesTo: SelectiveResetModuleKey[];
}

export const SELECTIVE_RESET_GROUPS: { key: SelectiveResetModuleDef['group']; label: string }[] = [
  { key: 'operations', label: 'العمليات والفواتير والمخازن' },
  { key: 'accounting', label: 'المحاسبة والمالية' },
  { key: 'catalog', label: 'الأدلة الأساسية (الأصناف / العملاء / الموردون)' },
  { key: 'storefront', label: 'المتجر الإلكتروني والتوصيل' },
  { key: 'system', label: 'السجلات والأرشيفات' },
];

export const SELECTIVE_RESET_MODULES: SelectiveResetModuleDef[] = [
  {
    key: 'invoices_shifts',
    label: 'فواتير المبيعات والمرتجعات والورديات',
    group: 'operations',
    description: 'حذف كافة فواتير نقطة البيع ومرتجعات المبيعات وسجل الورديات.',
    impact: 'سيُحذف معها تلقائياً جداول الأقساط وسجل نقاط الولاء لعدم بقاء مراجع يتيمة.',
    risk: 'high',
    cascadesTo: ['installments', 'loyalty_txs'],
  },
  {
    key: 'installments',
    label: 'خطط وجداول الأقساط',
    group: 'operations',
    description: 'حذف عقود التقسيط ومواعيد السداد والتحصيلات المرتبطة بها.',
    impact: 'لا يؤثر على فواتير البيع النقدية أو دليل العملاء.',
    risk: 'high',
    cascadesTo: [],
  },
  {
    key: 'quotations',
    label: 'عروض الأسعار والفواتير المبدئية',
    group: 'operations',
    description: 'حذف كافة عروض الأسعار المحفوظة.',
    impact: 'آمن ولا يؤثر على الحسابات أو المخزون.',
    risk: 'low',
    cascadesTo: [],
  },
  {
    key: 'purchases',
    label: 'فواتير المشتريات ومرتجعات المشتريات',
    group: 'operations',
    description: 'حذف فواتير الشراء ومرتجعات الموردين المسجلة.',
    impact: 'يُفضّل تفعيل خيار تصفير المخزون إذا كنت تعيد تأسيس كميات البضاعة.',
    risk: 'high',
    cascadesTo: [],
  },
  {
    key: 'purchase_orders',
    label: 'أوامر الشراء (PO)',
    group: 'operations',
    description: 'حذف جميع أوامر الشراء المفتوحة والمغلقة.',
    impact: 'لا يؤثر على فواتير المشتريات المرحّلة أو المخزون الحالي.',
    risk: 'low',
    cascadesTo: [],
  },
  {
    key: 'warehouse_movements',
    label: 'فواتير وحركات المخازن',
    group: 'operations',
    description: 'حذف فواتير أول المدة والتسوية والتوالف والتحويلات بين المخازن.',
    impact: 'يزيل سجل الحركات المخزنية فقط؛ يمكنك اختيار تصفير أرصدة الأصناف بشكل منفصل.',
    risk: 'medium',
    cascadesTo: [],
  },
  {
    key: 'batches_serials',
    label: 'الدفعات وتواريخ الصلاحية والأرقام التسلسلية',
    group: 'operations',
    description: 'حذف سجل التشغيلات (Batches) والأرقام التسلسلية (Serial Numbers).',
    impact: 'لا يحذف الأصناف نفسها، فقط سجل التتبع والتشغيلات.',
    risk: 'medium',
    cascadesTo: [],
  },
  {
    key: 'expenses',
    label: 'سندات المصروفات التشغيلية',
    group: 'accounting',
    description: 'حذف جميع المصروفات المسجلة وتقاريرها.',
    impact: 'تتغير تقارير الأرباح والخسائر وفقاً لعدم وجود مصروفات.',
    risk: 'medium',
    cascadesTo: [],
  },
  {
    key: 'accounting_vouchers',
    label: 'القيود اليومية وسندات القبض والصرف',
    group: 'accounting',
    description: 'حذف القيود اليدوية والافتتاحية وسندات القبض والصرف المحاسبية.',
    impact: 'يبقى دليل الحسابات (الشجرة المحاسبية) سليماً بالكامل دون حذف.',
    risk: 'high',
    cascadesTo: [],
  },
  {
    key: 'loyalty_txs',
    label: 'سجل نقاط الولاء وتصفير أرصدة النقاط',
    group: 'accounting',
    description: 'حذف حركات اكتساب واستبدال النقاط وإرجاع رصيد نقاط العملاء إلى صفر.',
    impact: 'لا يحذف العملاء أنفسهم.',
    risk: 'low',
    cascadesTo: [],
  },
  {
    key: 'storefront_orders',
    label: 'طلبات المتجر الإلكتروني وحسابات العملاء وتسويات السائقين',
    group: 'storefront',
    description: 'حذف جميع طلبات الأونلاين وحسابات متسوقي المتجر وتسويات عهد السائقين.',
    impact: 'تبقى إعدادات المتجر والفروع والمستخدمون سليمين.',
    risk: 'medium',
    cascadesTo: [],
  },
  {
    key: 'storefront_catalog',
    label: 'عروض وكوبونات وسلايدر المتجر الإلكتروني',
    group: 'storefront',
    description: 'حذف العروض الترويجية والكوبونات وشرائح العرض الرئيسية.',
    impact: 'لا يؤثر على الأصناف أو الطلبات السابقة.',
    risk: 'low',
    cascadesTo: [],
  },
  {
    key: 'products_catalog',
    label: 'الأصناف والمنتجات والفئات والوحدات',
    group: 'catalog',
    description: 'حذف دليل الأصناف بالكامل مع الفئات ووحدات القياس.',
    impact: 'يرتبط بجميع الفواتير والمخازن وعروض المتجر، لذا تُحذف كل العمليات المرتبطة به تلقائياً لمنع تلف البيانات.',
    risk: 'critical',
    cascadesTo: [
      'warehouse_movements',
      'batches_serials',
      'invoices_shifts',
      'installments',
      'quotations',
      'purchases',
      'purchase_orders',
      'storefront_orders',
      'storefront_catalog',
      'loyalty_txs',
    ],
  },
  {
    key: 'customers',
    label: 'دليل العملاء بالكامل',
    group: 'catalog',
    description: 'حذف كافة حسابات العملاء وأرصدتهم الافتتاحية.',
    impact: 'تُحذف تلقائياً الفواتير والورديات والأقساط وعروض الأسعار ونقاط الولاء المرتبطة بالعملاء.',
    risk: 'critical',
    cascadesTo: ['invoices_shifts', 'installments', 'quotations', 'loyalty_txs'],
  },
  {
    key: 'suppliers',
    label: 'دليل الموردين بالكامل',
    group: 'catalog',
    description: 'حذف كافة حسابات الموردين وأرصدتهم الافتتاحية.',
    impact: 'تُحذف تلقائياً فواتير المشتريات ومرتجعاتها وأوامر الشراء المرتبطة بالموردين.',
    risk: 'critical',
    cascadesTo: ['purchases', 'purchase_orders'],
  },
  {
    key: 'notifications_audit',
    label: 'سجل الإشعارات وسجل الرقابة والتدقيق',
    group: 'system',
    description: 'حذف التنبيهات السابقة وسجل التدقيق (يُحتفظ بقيد تنفيذ هذه العملية فقط).',
    impact: 'آمن على العمليات والمحاسبة.',
    risk: 'medium',
    cascadesTo: [],
  },
  {
    key: 'fiscal_archives',
    label: 'ملفات أرشيف السنوات المالية المغلقة',
    group: 'system',
    description: 'حذف جميع النسخ المستقلة للسنوات المالية المغلقة نهائياً من الخادم.',
    impact: 'خطير: لن تتمكن من الرجوع لأي سنة مالية مقفولة سابقاً بعد الحذف!',
    risk: 'critical',
    cascadesTo: [],
  },
];

const MODULE_MAP = new Map<SelectiveResetModuleKey, SelectiveResetModuleDef>(
  SELECTIVE_RESET_MODULES.map((m) => [m.key, m])
);

/**
 * Expands a list of directly selected module keys into:
 * - `direct`: the validated direct selections
 * - `cascaded`: additional dependent modules added automatically
 * - `all`: full closure (union of direct + cascaded)
 */
export function resolveSelectiveResetClosure(selected: SelectiveResetModuleKey[]): {
  direct: SelectiveResetModuleKey[];
  cascaded: SelectiveResetModuleKey[];
  all: SelectiveResetModuleKey[];
} {
  const directSet = new Set<SelectiveResetModuleKey>();
  const allSet = new Set<SelectiveResetModuleKey>();
  const queue: SelectiveResetModuleKey[] = [];

  for (const key of selected) {
    if (MODULE_MAP.has(key) && !directSet.has(key)) {
      directSet.add(key);
      allSet.add(key);
      queue.push(key);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const def = MODULE_MAP.get(curr);
    if (!def) continue;
    for (const dep of def.cascadesTo) {
      if (!allSet.has(dep)) {
        allSet.add(dep);
        queue.push(dep);
      }
    }
  }

  const cascaded = Array.from(allSet).filter((k) => !directSet.has(k));
  return {
    direct: Array.from(directSet),
    cascaded,
    all: Array.from(allSet),
  };
}
