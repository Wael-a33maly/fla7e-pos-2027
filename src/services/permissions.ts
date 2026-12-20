import { PermissionKey, RoleKey, RoleTemplate } from '../types/pos';

export const ROLE_LABELS: Record<RoleKey, string> = {
  super_admin: 'سوبر أدمن (المالك العام)',
  tenant_admin: 'مدير الشركة',
  branch_manager: 'مدير فرع',
  cashier: 'كاشير نقطة البيع',
  warehouse: 'أمين مخزن ومشتريات',
};

export const ALL_PERMISSIONS: { key: PermissionKey; label: string; group: string; description?: string }[] = [
  // لوحة التحكم
  { key: 'dashboard.view', label: 'عرض لوحة التحكم الرئيسية والمؤشرات', group: 'لوحة التحكم' },

  // نقطة البيع
  { key: 'pos.sell', label: 'البيع في نقطة البيع', group: 'نقطة البيع' },
  { key: 'pos.return', label: 'إصدار مرتجعات المبيعات', group: 'نقطة البيع' },
  { key: 'pos.discount', label: 'منح خصم على إجمالي الفاتورة', group: 'نقطة البيع' },
  { key: 'pos.price_override', label: 'تعديل سعر البيع يدوياً داخل السلة', group: 'نقطة البيع' },
  { key: 'pos.hold', label: 'تعليق واسترجاع الفواتير', group: 'نقطة البيع' },
  { key: 'pos.scale', label: 'استخدام الميزان الإلكتروني', group: 'نقطة البيع' },
  { key: 'pos.print_format_switch', label: 'تبديل مقاس الطباعة (حراري / A4 / Letter)', group: 'نقطة البيع' },
  { key: 'pos.online_orders', label: 'استلام وقبول طلبات المتجر الإلكتروني داخل الوردية', group: 'نقطة البيع' },

  // الورديات
  { key: 'shift.open', label: 'فتح وردية', group: 'الورديات' },
  { key: 'shift.close', label: 'إغلاق وردية', group: 'الورديات' },
  { key: 'shift.view_all', label: 'عرض ورديات موظفي الفرع', group: 'الورديات' },

  // الفواتير
  { key: 'invoice.view', label: 'استعراض فواتير المستخدم وتقارير Z', group: 'الفواتير' },
  { key: 'invoice.view_all', label: 'استعراض فواتير جميع موظفي الفرع', group: 'الفواتير' },
  { key: 'invoice.edit', label: 'تعديل الفواتير المفتوحة', group: 'الفواتير' },
  { key: 'invoice.delete', label: 'حذف / إلغاء فاتورة بيع', group: 'الفواتير' },

  // المخازن والجرد
  { key: 'warehouse.view', label: 'استعراض المخازن والأرصدة والحركات', group: 'المخازن والجرد' },
  { key: 'warehouse.stock_card', label: 'استعراض كارت الصنف وحركة الصنف', group: 'المخازن والجرد' },
  { key: 'warehouse.opening', label: 'إصدار فاتورة أول المدة', group: 'المخازن والجرد' },
  { key: 'warehouse.adjustment', label: 'إصدار فاتورة تسوية رصيد مخزني', group: 'المخازن والجرد' },
  { key: 'warehouse.waste', label: 'إصدار فاتورة توالف (خصم تالف)', group: 'المخازن والجرد' },
  { key: 'warehouse.transfer', label: 'إصدار تحويل بين المخازن والأفرع', group: 'المخازن والجرد' },
  { key: 'warehouse.manage', label: 'تعريف وإدارة المخازن والأفرع', group: 'المخازن والجرد' },
  { key: 'warehouse.delete', label: 'حذف / عكس فواتير وسندات المخازن', group: 'المخازن والجرد' },

  // المحاسبة والسندات
  { key: 'accounting.view', label: 'عرض لوحة الخزينة ودفتر الأستاذ واليومية الموحدة', group: 'المحاسبة والسندات' },
  { key: 'accounting.coa_manage', label: 'تعديل وإضافة وحذف حسابات شجرة الحسابات', group: 'المحاسبة والسندات' },
  { key: 'accounting.closing_reports', label: 'الحسابات الختامية وميزان المراجعة', group: 'المحاسبة والسندات' },
  { key: 'accounting.analytical', label: 'الحسابات التحليلية ومراكز التكلفة والفروع', group: 'المحاسبة والسندات' },
  { key: 'accounting.receipt', label: 'إصدار سند قبض (استلام نقدي / بنكي)', group: 'المحاسبة والسندات' },
  { key: 'accounting.payment', label: 'إصدار سند صرف (مدفوعات وموردين)', group: 'المحاسبة والسندات' },
  { key: 'accounting.journal', label: 'إصدار سند يومية (تحويل خزينة / بنك وتسويات)', group: 'المحاسبة والسندات' },
  { key: 'accounting.delete', label: 'حذف / إلغاء السندات المحاسبية', group: 'المحاسبة والسندات' },

  // التعريفات والكتالوج والعملاء والموردين
  { key: 'catalog.manage', label: 'إضافة وتعديل المنتجات والفئات والوحدات', group: 'التعريفات والعملاء' },
  { key: 'catalog.delete', label: 'حذف المنتجات والفئات والوحدات', group: 'التعريفات والعملاء' },
  { key: 'customers.manage', label: 'إضافة وتعديل دليل العملاء ونقاط الولاء', group: 'التعريفات والعملاء' },
  { key: 'customers.delete', label: 'حذف العملاء من الدليل', group: 'التعريفات والعملاء' },
  { key: 'suppliers.manage', label: 'إضافة وتعديل دليل الموردين', group: 'التعريفات والعملاء' },
  { key: 'suppliers.delete', label: 'حذف الموردين من الدليل', group: 'التعريفات والعملاء' },

  // المناديب والتحصيل
  { key: 'sales_reps.view', label: 'عرض لوحة وتقارير المناديب وحركة التحصيل', group: 'المناديب والتحصيل' },
  { key: 'sales_reps.manage', label: 'إضافة وتعديل وحذف المناديب وتعيينهم للعملاء', group: 'المناديب والتحصيل' },
  { key: 'sales_reps.commissions', label: 'إدارة شرائح وحسابات عمولات المناديب', group: 'المناديب والتحصيل' },

  // المتجر الإلكتروني
  { key: 'store.view', label: 'الدخول إلى لوحة المتجر الإلكتروني', group: 'المتجر الإلكتروني' },
  { key: 'store.manage', label: 'الإدارة الكاملة للمتجر الإلكتروني', group: 'المتجر الإلكتروني' },
  { key: 'store.orders', label: 'متابعة وتجهيز وتحديث حالات طلبات المتجر', group: 'المتجر الإلكتروني' },
  { key: 'store.offers', label: 'إنشاء وتعديل العروض والخصومات والكومبو والسلايدر', group: 'المتجر الإلكتروني' },
  { key: 'store.delivery', label: 'إدارة مناطق التوصيل والرسوم والسائقين والكوبونات', group: 'المتجر الإلكتروني' },
  { key: 'store.reports', label: 'عرض وتصدير تقارير المتجر الإلكتروني', group: 'المتجر الإلكتروني' },
  { key: 'store.settings', label: 'ضبط إعدادات المتجر وإظهاره أو إخفائه للمستخدمين', group: 'المتجر الإلكتروني' },

  // المشتريات
  { key: 'purchases.manage', label: 'إدارة فواتير المشتريات', group: 'المشتريات' },
  { key: 'purchases.delete', label: 'حذف فواتير المشتريات', group: 'المشتريات' },

  // المالية
  { key: 'expenses.manage', label: 'تسجيل ومراجعة المصروفات', group: 'المالية' },
  { key: 'expenses.delete', label: 'حذف سندات المصروفات', group: 'المالية' },

  // التقارير
  { key: 'reports.view', label: 'الدخول العام إلى شاشة التقارير', group: 'التقارير' },
  { key: 'reports.financial', label: 'عرض التقارير المالية والأرباح والخسائر', group: 'التقارير' },
  { key: 'reports.sales', label: 'عرض تقارير المبيعات والأصناف الأكثر مبيعاً', group: 'التقارير' },
  { key: 'reports.inventory', label: 'عرض تقارير الجرد وتقييم المخزون', group: 'التقارير' },
  { key: 'reports.warehouse', label: 'عرض تقارير حركات وأرصدة المخازن المتعددة', group: 'التقارير' },
  { key: 'reports.export_csv', label: 'تصدير التقارير والجداول إلى Excel / CSV', group: 'التقارير' },

  // الملصقات
  { key: 'labels.design', label: 'تصميم قوالب الملصقات', group: 'الملصقات' },
  { key: 'labels.print', label: 'طباعة الملصقات الحرارية', group: 'الملصقات' },

  // الإشعارات والتكامل
  { key: 'notifications.view', label: 'عرض سجل الإشعارات والتنبيهات', group: 'الإشعارات' },
  { key: 'notifications.manage', label: 'إدارة قواعد واشتراكات وحذف الإشعارات', group: 'الإشعارات' },
  { key: 'api.manage', label: 'إدارة مفاتيح API و Webhooks', group: 'التكامل' },

  // الإدارة وإعدادات التطبيق
  { key: 'users.manage', label: 'إدارة المستخدمين وتفاصيل الصلاحيات', group: 'الإدارة' },
  { key: 'settings.manage', label: 'الوصول العام لإعدادات التطبيق', group: 'الإعدادات' },
  { key: 'settings.company', label: 'تعديل بيانات الشركة والشعار والترويسة', group: 'الإعدادات' },
  { key: 'settings.invoicing', label: 'تعديل إعدادات الفواتير والعملة والضريبة والورق والهوامش', group: 'الإعدادات' },
  { key: 'settings.print_templates', label: 'تصميم وتعديل قوالب طباعة الفواتير', group: 'الإعدادات' },
  { key: 'settings.payments', label: 'إدارة طرق الدفع ونقطة البيع والميزان', group: 'الإعدادات' },
  { key: 'settings.hosting', label: 'تحميل حزمة الاستضافة وإدارة التهيئة وقاعدة البيانات', group: 'الإعدادات' },
  { key: 'settings.security', label: 'مراجعة إعدادات الأمان والرمز السريع والجلسات', group: 'الإعدادات' },

  // المنصة
  { key: 'tenant.super_admin', label: 'صلاحيات السوبر أدمن وإدارة المنصة والفروع والقوالب', group: 'المنصة' },
];

export const ROLE_PERMISSIONS: Record<RoleKey, PermissionKey[]> = {
  super_admin: ALL_PERMISSIONS.map((p) => p.key),
  tenant_admin: ALL_PERMISSIONS.filter((p) => p.key !== 'tenant.super_admin').map((p) => p.key),
  branch_manager: [
    'dashboard.view',
    'pos.sell',
    'pos.return',
    'pos.discount',
    'pos.price_override',
    'pos.hold',
    'pos.scale',
    'pos.print_format_switch',
    'pos.online_orders',
    'shift.open',
    'shift.close',
    'shift.view_all',
    'invoice.view',
    'invoice.view_all',
    'invoice.edit',
    'invoice.delete',
    'warehouse.view',
    'warehouse.stock_card',
    'warehouse.opening',
    'warehouse.adjustment',
    'warehouse.waste',
    'warehouse.transfer',
    'warehouse.manage',
    'warehouse.delete',
    'accounting.view',
    'accounting.coa_manage',
    'accounting.closing_reports',
    'accounting.analytical',
    'accounting.receipt',
    'accounting.payment',
    'accounting.journal',
    'accounting.delete',
    'catalog.manage',
    'catalog.delete',
    'customers.manage',
    'customers.delete',
    'suppliers.manage',
    'suppliers.delete',
    'sales_reps.view',
    'sales_reps.manage',
    'sales_reps.commissions',
    'store.view',
    'store.manage',
    'store.orders',
    'store.offers',
    'store.delivery',
    'store.reports',
    'store.settings',
    'purchases.manage',
    'purchases.delete',
    'expenses.manage',
    'expenses.delete',
    'reports.view',
    'reports.financial',
    'reports.sales',
    'reports.inventory',
    'reports.warehouse',
    'reports.export_csv',
    'labels.design',
    'labels.print',
    'notifications.view',
    'notifications.manage',
    'users.manage',
    'settings.manage',
    'settings.company',
    'settings.invoicing',
    'settings.print_templates',
    'settings.payments',
  ],
  cashier: [
    'dashboard.view',
    'pos.sell',
    'pos.return',
    'pos.hold',
    'pos.scale',
    'pos.online_orders',
    'shift.open',
    'shift.close',
    'invoice.view',
    'expenses.manage',
    'labels.print',
    'notifications.view',
  ],
  warehouse: [
    'dashboard.view',
    'warehouse.view',
    'warehouse.stock_card',
    'warehouse.opening',
    'warehouse.adjustment',
    'warehouse.waste',
    'warehouse.transfer',
    'warehouse.manage',
    'catalog.manage',
    'suppliers.manage',
    'purchases.manage',
    'reports.view',
    'reports.inventory',
    'reports.warehouse',
    'labels.design',
    'labels.print',
    'notifications.view',
  ],
};

export const DEFAULT_ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: 'tpl_super_admin',
    name: 'سوبر أدمن (المالك العام)',
    description: 'صلاحيات كاملة وغير مقيدة على جميع الفروع والمخازن والشجرة المحاسبية وقوالب الصلاحيات وحزمة الاستضافة',
    roleKey: 'super_admin',
    permissions: ALL_PERMISSIONS.map((p) => p.key),
    isSystem: true,
  },
  {
    id: 'tpl_tenant_admin',
    name: 'مدير الشركة العام',
    description: 'إدارة عمليات الشركة بالكامل وفروعها ومخازنها وحساباتها وتقاريرها وإعداداتها باستثناء إدارة المنصة المركزية',
    roleKey: 'tenant_admin',
    permissions: ALL_PERMISSIONS.filter((p) => p.key !== 'tenant.super_admin').map((p) => p.key),
    isSystem: true,
  },
  {
    id: 'tpl_branch_manager',
    name: 'مدير فرع تشغيلي',
    description: 'إدارة ورديات ومبيعات ومخزن وكارت صنف ومصروفات وحسابات وفواتير وعملاء ومناديب ومستخدمي الفرع المخصص له',
    roleKey: 'branch_manager',
    permissions: [...ROLE_PERMISSIONS.branch_manager],
    isSystem: true,
  },
  {
    id: 'tpl_cashier',
    name: 'كاشير نقطة البيع',
    description: 'البيع واستخدام الميزان وإصدار الفواتير والمرتجعات ومصروفات الوردية وإغلاق الوردية (معزول عن فواتير الموظفين الآخرين)',
    roleKey: 'cashier',
    permissions: [...ROLE_PERMISSIONS.cashier],
    isSystem: true,
  },
  {
    id: 'tpl_warehouse',
    name: 'أمين مخزن ومشتريات',
    description: 'إدارة مخزن الفرع وكارت الصنف والتحويلات وفواتير أول المدة والتسوية والتوالف والمشتريات وتقارير المخازن',
    roleKey: 'warehouse',
    permissions: [...ROLE_PERMISSIONS.warehouse],
    isSystem: true,
  },
  {
    id: 'tpl_accountant',
    name: 'محاسب ومراقب مالي',
    description: 'إدارة شجرة الحسابات والحسابات الختامية والتحليلية ودفتر الأستاذ واليومية وسندات القبض والصرف والعملاء والموردين وعمولات المناديب',
    permissions: [
      'dashboard.view',
      'accounting.view',
      'accounting.coa_manage',
      'accounting.closing_reports',
      'accounting.analytical',
      'accounting.receipt',
      'accounting.payment',
      'accounting.journal',
      'accounting.delete',
      'invoice.view',
      'invoice.view_all',
      'shift.view_all',
      'expenses.manage',
      'purchases.manage',
      'customers.manage',
      'suppliers.manage',
      'sales_reps.view',
      'sales_reps.commissions',
      'warehouse.view',
      'warehouse.stock_card',
      'reports.view',
      'reports.financial',
      'reports.sales',
      'reports.inventory',
      'reports.warehouse',
      'reports.export_csv',
      'notifications.view',
    ],
    isSystem: true,
  },
];

export function hasPermission(
  role: RoleKey,
  permission: PermissionKey,
  customPermissions?: PermissionKey[]
): boolean {
  if (role === 'super_admin') return true;
  if (Array.isArray(customPermissions)) {
    return customPermissions.includes(permission);
  }
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}
