import {
  AccountCategoryType,
  AccountingVoucher,
  Branch,
  ChartAccountNode,
  CommissionCollectionItem,
  Customer,
  Expense,
  InstallmentPlan,
  Invoice,
  PaymentMethod,
  Product,
  PurchaseInvoice,
  SalesRep,
  SalesRepCommissionScheme,
  Shift,
  StoreDeliveryZone,
  Supplier,
  SystemAccountKey,
  Warehouse,
  WarehouseInvoice,
} from '../types/pos';
import { calculateSalesRepCommission } from './salesRepCommissions';
import { getVariantWarehouseStock } from './warehouseHelpers';

export function classifyPaymentMethodType(
  paymentMethodId: string,
  methodName: string,
  paymentMethods: PaymentMethod[]
): 'cash' | 'bank' | 'credit' | 'under_collection' {
  const n = (methodName || '').toLowerCase();
  if (
    paymentMethodId === 'pm_under_collection' ||
    n.includes('تحت التحصيل') ||
    n.includes('under_collection') ||
    n.includes('under collection')
  ) {
    return 'under_collection';
  }
  const pm = paymentMethods.find((m) => m.id === paymentMethodId);
  if (pm) {
    if (pm.type === 'cash') return 'cash';
    if (pm.type === 'credit') return 'credit';
    return 'bank';
  }
  if (n.includes('آجل') || n.includes('credit') || n.includes('ذمم')) return 'credit';
  if (
    n.includes('كي نت') ||
    n.includes('knet') ||
    n.includes('بطاقة') ||
    n.includes('شبكة') ||
    n.includes('بنك') ||
    n.includes('فيزا') ||
    n.includes('ماستر') ||
    n.includes('card') ||
    n.includes('bank')
  ) {
    return 'bank';
  }
  return 'cash';
}

export const DEFAULT_CHART_OF_ACCOUNTS: ChartAccountNode[] = [
  // =========================================================================
  // LEVEL 1 ROOTS (5 Roots: الأصول | الخصوم [ثابتة+متداولة+حقوق ملكية] | الإيرادات | التكاليف [صافي المشتريات] | المصروفات)
  // =========================================================================
  { id: 'coa_1', code: '1', name: 'الأصول', parentId: null, level: 1, type: 'asset', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_2', code: '2', name: 'الخصوم (الثابتة والمتداولة وحقوق الملكية)', parentId: null, level: 1, type: 'liability', normalBalance: 'credit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_3', code: '3', name: 'الإيرادات', parentId: null, level: 1, type: 'revenue', normalBalance: 'credit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_4', code: '4', name: 'التكاليف (صافي المشتريات وتكلفة المبيعات)', parentId: null, level: 1, type: 'cost', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_5', code: '5', name: 'المصروفات', parentId: null, level: 1, type: 'expense', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },

  // =========================================================================
  // 1. ASSETS (11 الأصول الثابتة | 12 الأصول المتداولة)
  // =========================================================================
  { id: 'coa_11_fixed', code: '11', name: 'الأصول الثابتة', parentId: 'coa_1', level: 2, type: 'asset', normalBalance: 'debit', subGroup: 'fixed_asset', isGroup: true, isSystem: true, active: true },
  { id: 'coa_1101_fixed', code: '1101', name: 'الأصول والممتلكات الثابتة', parentId: 'coa_11_fixed', level: 3, type: 'asset', normalBalance: 'debit', subGroup: 'fixed_asset', isGroup: true, isSystem: true, active: true },
  { id: 'coa_fixed_equip', code: '110101', name: 'أجهزة نقاط البيع والمعدات', parentId: 'coa_1101_fixed', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'fixed_asset', isGroup: false, systemKey: 'fixed_equipment', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_fixed_furn', code: '110102', name: 'الأثاث والتجهيزات والمركبات', parentId: 'coa_1101_fixed', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'fixed_asset', isGroup: false, systemKey: 'fixed_furniture', closingSection: 'balance_sheet', isSystem: true, active: true },

  { id: 'coa_12_curr', code: '12', name: 'الأصول المتداولة', parentId: 'coa_1', level: 2, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: true, isSystem: true, active: true },
  { id: 'coa_1201', code: '1201', name: 'النقدية والصناديق', parentId: 'coa_12_curr', level: 3, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: true, isSystem: true, active: true },
  { id: 'coa_1202', code: '1202', name: 'البنوك والشبكات المصرفية', parentId: 'coa_12_curr', level: 3, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: true, isSystem: true, active: true },
  { id: 'coa_1203', code: '1203', name: 'الذمم المدينة (العملاء)', parentId: 'coa_12_curr', level: 3, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: true, isSystem: true, active: true },
  { id: 'coa_1204', code: '1204', name: 'المخزون السلعي', parentId: 'coa_12_curr', level: 3, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: true, isSystem: true, active: true },

  { id: 'coa_110101', code: '120101', name: 'الصندوق النقدي الرئيسي (خزينة الورديات)', parentId: 'coa_1201', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'cash_main', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_110102', code: '120102', name: 'عهد الموظفين والسلف', parentId: 'coa_1201', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'petty_cash', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_110103', code: '120103', name: 'نقدية تحت التحصيل (فواتير قيد التحصيل)', parentId: 'coa_1201', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'cash_under_collection', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_110201', code: '120201', name: 'الحساب البنكي ومبيعات الشبكة (كي نت/بطاقات)', parentId: 'coa_1202', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'bank_main', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_110301', code: '120301', name: 'حسابات العملاء (مبيعات آجلة)', parentId: 'coa_1203', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'customers_ar', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_110401', code: '120401', name: 'مخزون البضاعة بالمستودعات', parentId: 'coa_1204', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'inventory', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_110402', code: '120402', name: 'ضريبة القيمة المضافة للمدخلات (VAT Input)', parentId: 'coa_1204', level: 4, type: 'asset', normalBalance: 'debit', subGroup: 'current_asset', isGroup: false, systemKey: 'vat_input', closingSection: 'balance_sheet', isSystem: true, active: true },

  // =========================================================================
  // 2. LIABILITIES & EQUITY (21 الخصوم الثابتة | 22 الخصوم المتداولة | 23 حقوق الملكية)
  // =========================================================================
  { id: 'coa_21_fixed', code: '21', name: 'الخصوم الثابتة (طويلة الأجل)', parentId: 'coa_2', level: 2, type: 'liability', normalBalance: 'credit', subGroup: 'fixed_liability', isGroup: true, isSystem: true, active: true },
  { id: 'coa_2101_fixed', code: '2101', name: 'القروض والالتزامات التمويلية طويلة الأجل', parentId: 'coa_21_fixed', level: 3, type: 'liability', normalBalance: 'credit', subGroup: 'fixed_liability', isGroup: true, isSystem: true, active: true },
  { id: 'coa_liab_loans', code: '210101', name: 'قروض وتسهيلات تمويلية طويلة الأجل', parentId: 'coa_2101_fixed', level: 4, type: 'liability', normalBalance: 'credit', subGroup: 'fixed_liability', isGroup: false, systemKey: 'long_term_loans', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_liab_provisions', code: '210102', name: 'مخصصات والتزامات ثابتة أخرى', parentId: 'coa_2101_fixed', level: 4, type: 'liability', normalBalance: 'credit', subGroup: 'fixed_liability', isGroup: false, systemKey: 'long_term_provisions', closingSection: 'balance_sheet', isSystem: true, active: true },

  { id: 'coa_22_curr', code: '22', name: 'الخصوم المتداولة (قصيرة الأجل)', parentId: 'coa_2', level: 2, type: 'liability', normalBalance: 'credit', subGroup: 'current_liability', isGroup: true, isSystem: true, active: true },
  { id: 'coa_2201', code: '2201', name: 'الذمم الدائنة (الموردون)', parentId: 'coa_22_curr', level: 3, type: 'liability', normalBalance: 'credit', subGroup: 'current_liability', isGroup: true, isSystem: true, active: true },
  { id: 'coa_2202', code: '2202', name: 'الضرائب والمستحقات الجارية', parentId: 'coa_22_curr', level: 3, type: 'liability', normalBalance: 'credit', subGroup: 'current_liability', isGroup: true, isSystem: true, active: true },
  { id: 'coa_210101', code: '220101', name: 'حسابات الموردين الدائنة', parentId: 'coa_2201', level: 4, type: 'liability', normalBalance: 'credit', subGroup: 'current_liability', isGroup: false, systemKey: 'suppliers_ap', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_210201', code: '220201', name: 'ضريبة القيمة المضافة المحصلة (VAT)', parentId: 'coa_2202', level: 4, type: 'liability', normalBalance: 'credit', subGroup: 'current_liability', isGroup: false, systemKey: 'vat_payable', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_220202_comm', code: '220202', name: 'عمولات المناديب المستحقة للدفع', parentId: 'coa_2202', level: 4, type: 'liability', normalBalance: 'credit', subGroup: 'current_liability', isGroup: false, systemKey: 'sales_rep_commissions_payable', closingSection: 'balance_sheet', isSystem: true, active: true },

  { id: 'coa_23_eq', code: '23', name: 'حقوق الملكية (ضمن الخصوم)', parentId: 'coa_2', level: 2, type: 'equity', normalBalance: 'credit', subGroup: 'equity', isGroup: true, isSystem: true, active: true },
  { id: 'coa_2301', code: '2301', name: 'رأس المال والأرباح والحساب الجاري', parentId: 'coa_23_eq', level: 3, type: 'equity', normalBalance: 'credit', subGroup: 'equity', isGroup: true, isSystem: true, active: true },
  { id: 'coa_310101', code: '230101', name: 'رأس المال والأرصدة الافتتاحية', parentId: 'coa_2301', level: 4, type: 'equity', normalBalance: 'credit', subGroup: 'equity', isGroup: false, systemKey: 'capital', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_310102', code: '230102', name: 'عهد أوائل الورديات الافتتاحية', parentId: 'coa_2301', level: 4, type: 'equity', normalBalance: 'credit', subGroup: 'equity', isGroup: false, systemKey: 'shift_float', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_310103', code: '230103', name: 'مسحوبات المالك والشركاء', parentId: 'coa_2301', level: 4, type: 'equity', normalBalance: 'debit', subGroup: 'equity', isGroup: false, systemKey: 'owner_drawings', closingSection: 'balance_sheet', isSystem: true, active: true },
  { id: 'coa_310104', code: '230104', name: 'أرباح وخسائر الفترة (ترحيل الختامي)', parentId: 'coa_2301', level: 4, type: 'equity', normalBalance: 'credit', subGroup: 'equity', isGroup: false, systemKey: 'retained_earnings', closingSection: 'balance_sheet', isSystem: true, active: true },

  // =========================================================================
  // 3. REVENUES (الإيرادات)
  // =========================================================================
  { id: 'coa_31', code: '31', name: 'إيرادات النشاط التجاري', parentId: 'coa_3', level: 2, type: 'revenue', normalBalance: 'credit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_3101', code: '3101', name: 'مبيعات نقاط البيع ومرتجعاتها', parentId: 'coa_31', level: 3, type: 'revenue', normalBalance: 'credit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_410101', code: '310101', name: 'إجمالي مبيعات نقاط البيع (POS)', parentId: 'coa_3101', level: 4, type: 'revenue', normalBalance: 'credit', isGroup: false, systemKey: 'sales_revenue', closingSection: 'trading', isSystem: true, active: true },
  { id: 'coa_410102', code: '310102', name: 'مرتجعات المبيعات (عكس إيراد)', parentId: 'coa_3101', level: 4, type: 'revenue', normalBalance: 'debit', isGroup: false, systemKey: 'sales_returns', closingSection: 'trading', isSystem: true, active: true },
  { id: 'coa_410103', code: '310103', name: 'الخصومات المسموحة للعملاء', parentId: 'coa_3101', level: 4, type: 'revenue', normalBalance: 'debit', isGroup: false, systemKey: 'sales_discounts', closingSection: 'trading', isSystem: true, active: true },

  { id: 'coa_32', code: '32', name: 'إيرادات أخرى وفروقات الجرد', parentId: 'coa_3', level: 2, type: 'revenue', normalBalance: 'credit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_3201', code: '3201', name: 'إيرادات متنوعة وأرباح الجرد', parentId: 'coa_32', level: 3, type: 'revenue', normalBalance: 'credit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_420101', code: '320101', name: 'إيرادات إضافية ومتنوعة (سندات قبض)', parentId: 'coa_3201', level: 4, type: 'revenue', normalBalance: 'credit', isGroup: false, systemKey: 'other_revenue', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_420102', code: '320102', name: 'فائض تسويات الجرد المخزني', parentId: 'coa_3201', level: 4, type: 'revenue', normalBalance: 'credit', isGroup: false, systemKey: 'inventory_surplus', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_320103', code: '320103', name: 'زيادة الصندوق النقدي في الورديات', parentId: 'coa_3201', level: 4, type: 'revenue', normalBalance: 'credit', isGroup: false, systemKey: 'cash_variance_gain', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_320104_del', code: '320104', name: 'إيرادات التوصيل والشحن (المتجر الإلكتروني)', parentId: 'coa_3201', level: 4, type: 'revenue', normalBalance: 'credit', isGroup: false, systemKey: 'delivery_revenue', closingSection: 'profit_loss', isSystem: true, active: true },

  // =========================================================================
  // 4. COSTS — صافي المشتريات (منفصلة عن المصروفات!)
  // =========================================================================
  { id: 'coa_41_cost', code: '41', name: 'صافي المشتريات', parentId: 'coa_4', level: 2, type: 'cost', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_4101_cost', code: '4101', name: 'مكونات صافي المشتريات', parentId: 'coa_41_cost', level: 3, type: 'cost', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_410101_pur', code: '410101', name: 'إجمالي المشتريات', parentId: 'coa_4101_cost', level: 4, type: 'cost', normalBalance: 'debit', isGroup: false, systemKey: 'gross_purchases', closingSection: 'trading', isSystem: true, active: true },
  { id: 'coa_410102_purexp', code: '410102', name: 'إجمالي المصروفات (مصروفات المشتريات والنقل)', parentId: 'coa_4101_cost', level: 4, type: 'cost', normalBalance: 'debit', isGroup: false, systemKey: 'purchase_expenses', closingSection: 'trading', isSystem: true, active: true },
  { id: 'coa_410103_purret', code: '410103', name: 'مردودات المشتريات', parentId: 'coa_4101_cost', level: 4, type: 'cost', normalBalance: 'credit', isGroup: false, systemKey: 'purchase_returns', closingSection: 'trading', isSystem: true, active: true },
  { id: 'coa_410104_disc', code: '410104', name: 'الخصم المكتسب', parentId: 'coa_4101_cost', level: 4, type: 'cost', normalBalance: 'credit', isGroup: false, systemKey: 'earned_discount', closingSection: 'trading', isSystem: true, active: true },

  { id: 'coa_42_cost', code: '42', name: 'تسوية تغير المخزون وتكلفة المبيعات', parentId: 'coa_4', level: 2, type: 'cost', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_4201_cost', code: '4201', name: 'تغير المخزون مقابل المباع والمشترى', parentId: 'coa_42_cost', level: 3, type: 'cost', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_510101', code: '420101', name: 'تغير المخزون وتكلفة المبيعات المحققة', parentId: 'coa_4201_cost', level: 4, type: 'cost', normalBalance: 'debit', isGroup: false, systemKey: 'cogs', closingSection: 'trading', isSystem: true, active: true },

  // =========================================================================
  // 5. EXPENSES — المصروفات التشغيلية والإدارية وخسائر المخزون (منفصلة عن التكاليف!)
  // =========================================================================
  { id: 'coa_51', code: '51', name: 'المصروفات التشغيلية والإدارية', parentId: 'coa_5', level: 2, type: 'expense', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_5101', code: '5101', name: 'مصاريف الورديات والتشغيل', parentId: 'coa_51', level: 3, type: 'expense', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_520101', code: '510101', name: 'مصروفات الورديات المباشرة', parentId: 'coa_5101', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'shift_expenses', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_520102', code: '510102', name: 'رواتب وأجور الموظفين', parentId: 'coa_5101', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'payroll_expenses', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_520103', code: '510103', name: 'إيجار ومرافق وكهرباء', parentId: 'coa_5101', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'rent_utilities', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_520104', code: '510104', name: 'مصروفات تشغيلية وعمومية أخرى', parentId: 'coa_5101', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'operating_expenses', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_510105_comm', code: '510105', name: 'عمولات مناديب المبيعات والتحصيل', parentId: 'coa_5101', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'sales_rep_commissions', closingSection: 'profit_loss', isSystem: true, active: true },

  { id: 'coa_52', code: '52', name: 'خسائر المخزون والتوالف', parentId: 'coa_5', level: 2, type: 'expense', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_5201', code: '5201', name: 'خسائر التالف وعجز الجرد', parentId: 'coa_52', level: 3, type: 'expense', normalBalance: 'debit', isGroup: true, isSystem: true, active: true },
  { id: 'coa_530101', code: '520101', name: 'خسائر التوالف المخزنية المعتمدة', parentId: 'coa_5201', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'waste_loss', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_530102', code: '520102', name: 'عجز تسويات الجرد المخزني', parentId: 'coa_5201', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'inventory_deficit', closingSection: 'profit_loss', isSystem: true, active: true },
  { id: 'coa_520103', code: '520103', name: 'عجز الصندوق النقدي في الورديات', parentId: 'coa_5201', level: 4, type: 'expense', normalBalance: 'debit', isGroup: false, systemKey: 'cash_variance_loss', closingSection: 'profit_loss', isSystem: true, active: true },
];

const LEGACY_PARENT_ID_MAP: Record<string, string> = {
  coa_11: 'coa_12_curr',
  coa_1101: 'coa_1201',
  coa_1102: 'coa_1202',
  coa_1103: 'coa_1203',
  coa_1104: 'coa_1204',
  coa_21: 'coa_22_curr',
  coa_2101: 'coa_2201',
  coa_2102: 'coa_2202',
  coa_31_legacy: 'coa_23_eq',
  coa_3101: 'coa_2301',
  coa_41: 'coa_31',
  coa_4101: 'coa_3101',
  coa_42: 'coa_32',
  coa_4201: 'coa_3201',
  coa_51_legacy: 'coa_41_cost',
  coa_52_legacy: 'coa_51',
  coa_5201_legacy: 'coa_5101',
  coa_53: 'coa_52',
  coa_5301: 'coa_5201',
};

export function mergeChartOfAccounts(customAccounts?: ChartAccountNode[]): ChartAccountNode[] {
  const map = new Map<string, ChartAccountNode>();
  for (const acc of DEFAULT_CHART_OF_ACCOUNTS) {
    map.set(acc.id, acc);
  }
  if (Array.isArray(customAccounts)) {
    for (const acc of customAccounts) {
      const existingDefault = map.get(acc.id);
      if (existingDefault) {
        map.set(acc.id, {
          ...existingDefault,
          name: acc.name?.trim() ? acc.name.trim() : existingDefault.name,
          active: existingDefault.isSystem ? true : (acc.active ?? existingDefault.active),
          nameEn: acc.nameEn ?? existingDefault.nameEn,
          notes: acc.notes ?? existingDefault.notes,
          branchId: acc.branchId ?? existingDefault.branchId,
          accountKind: acc.accountKind ?? existingDefault.accountKind,
          aggregateAccountIds: acc.aggregateAccountIds ?? existingDefault.aggregateAccountIds,
          securityLevel: acc.securityLevel ?? existingDefault.securityLevel,
          defaultCurrency: acc.defaultCurrency ?? existingDefault.defaultCurrency,
          maxLimit: acc.maxLimit ?? existingDefault.maxLimit,
          maxLimitSide: acc.maxLimitSide ?? existingDefault.maxLimitSide,
          requireCostCenter: acc.requireCostCenter ?? existingDefault.requireCostCenter,
          accountSide: acc.accountSide ?? existingDefault.accountSide,
          closingSection: acc.closingSection ?? existingDefault.closingSection,
        });
        continue;
      }
      if (acc.isSystem) continue;
      const mappedParentId = acc.parentId ? LEGACY_PARENT_ID_MAP[acc.parentId] || acc.parentId : null;
      map.set(acc.id, {
        ...acc,
        parentId: mappedParentId,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code, 'en-US'));
}

export type ShiftClosingMode = 'closed_only' | 'include_open';

export interface UnifiedLedgerEntry {
  id: string;
  createdAt: string;
  branchId: string;
  sourceModule: 'pos' | 'purchases' | 'expenses' | 'warehouse' | 'accounting';
  sourceLabel: string;
  referenceNo: string;
  description: string;
  fromAccount: string;
  toAccount: string;
  channel: 'cash' | 'bank' | 'credit' | 'inventory';
  channelLabel: string;
  inflow: number;
  outflow: number;
  pnlImpact: number;
  isShiftTotal?: boolean;
  shiftStatus?: 'open' | 'closed';
  isPostedInLedger: boolean;
  pendingAmount?: number;
  userId?: string;
  userName: string;
}

export interface GeneralLedgerLine {
  id: string;
  entryId: string;
  createdAt: string;
  branchId: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  sourceModule: 'pos_shift' | 'purchases' | 'warehouse' | 'accounting' | 'opening';
  sourceLabel: string;
  referenceNo: string;
  description: string;
  debit: number;
  credit: number;
  isClosedPosted: boolean;
  pendingAmount?: number;
  userName: string;
}

export interface AccountComputedNode extends ChartAccountNode {
  debitTotal: number;
  creditTotal: number;
  /** Positive balance along normalBalance; negative means contra-balance */
  balance: number;
  debitBalance: number;
  creditBalance: number;
  children: AccountComputedNode[];
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountCategoryType;
  normalBalance: 'debit' | 'credit';
  debitTotal: number;
  creditTotal: number;
  debitBalance: number;
  creditBalance: number;
}

export interface ClosingStatements {
  trading: {
    salesRevenue: number;
    salesReturns: number;
    salesDiscounts: number;
    netSales: number;
    grossPurchases: number;
    purchaseExpenses: number;
    purchaseReturns: number;
    earnedDiscount: number;
    netPurchases: number;
    inventoryCostChange: number;
    customCosts: { accountId: string; code: string; name: string; amount: number }[];
    cogs: number;
    grossProfit: number;
  };
  profitAndLoss: {
    grossProfit: number;
    otherRevenue: number;
    deliveryRevenue: number;
    inventorySurplus: number;
    cashVarianceGain: number;
    totalCredits: number;
    shiftExpenses: number;
    payrollExpenses: number;
    salesRepCommissions: number;
    rentUtilities: number;
    operatingExpenses: number;
    wasteLoss: number;
    inventoryDeficit: number;
    cashVarianceLoss: number;
    customExpenses: { accountId: string; code: string; name: string; amount: number }[];
    totalDebits: number;
    netProfit: number;
  };
  balanceSheet: {
    assets: {
      fixedAssets: {
        fixedEquipment: number;
        fixedFurniture: number;
        customFixedAssets: { accountId: string; code: string; name: string; amount: number }[];
        totalFixedAssets: number;
      };
      currentAssets: {
        cashMain: number;
        cashUnderCollection: number;
        pettyCash: number;
        bankMain: number;
        customersReceivable: number;
        inventory: number;
        vatInput: number;
        supplierAdvances: number;
        customCurrentAssets: { accountId: string; code: string; name: string; amount: number }[];
        totalCurrentAssets: number;
      };
      totalAssets: number;
    };
    liabilities: {
      fixedLiabilities: {
        longTermLoans: number;
        longTermProvisions: number;
        customFixedLiabilities: { accountId: string; code: string; name: string; amount: number }[];
        totalFixedLiabilities: number;
      };
      currentLiabilities: {
        suppliersPayable: number;
        vatPayable: number;
        salesRepCommissionsPayable: number;
        customerAdvances: number;
        customCurrentLiabilities: { accountId: string; code: string; name: string; amount: number }[];
        totalCurrentLiabilities: number;
      };
      equity: {
        capitalAndOpening: number;
        shiftOpeningFloats: number;
        retainedEarnings: number;
        netProfit: number;
        ownerDrawings: number;
        customEquity: { accountId: string; code: string; name: string; amount: number }[];
        totalEquity: number;
      };
      totalLiabilities: number;
      totalLiabilitiesAndEquity: number;
    };
    isBalanced: boolean;
    difference: number;
  };
}

export interface AnalyticalAccounts {
  customers: {
    customerId: string;
    customerName: string;
    phone: string;
    creditSales: number;
    receipts: number;
    netReceivable: number;
  }[];
  suppliers: {
    supplierId: string;
    supplierName: string;
    phone: string;
    openingBalance: number;
    netPurchases: number;
    paidOnPurchases: number;
    voucherPayments: number;
    voucherRefunds: number;
    netPayable: number;
  }[];
  branches: {
    branchId: string;
    branchName: string;
    branchCode: string;
    closedShiftCount: number;
    openShiftCount: number;
    netSales: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    wasteAndAdj: number;
    netProfit: number;
    inventoryCostValue: number;
  }[];
  warehouses: {
    warehouseId: string;
    warehouseName: string;
    warehouseCode: string;
    branchId: string;
    branchName: string;
    type: Warehouse['type'];
    isDefault: boolean;
    active: boolean;
    totalUnits: number;
    inventoryCostValue: number;
    inventoryRetailValue: number;
    openingCost: number;
    netPurchases: number;
    salesCogs: number;
    adjustmentCost: number;
    wasteCost: number;
    transfersInCost: number;
    transfersOutCost: number;
    lowStockCount: number;
  }[];
  shifts: {
    shiftId: string;
    branchId: string;
    branchName: string;
    userName: string;
    status: 'open' | 'closed';
    openedAt: string;
    closedAt: string | null;
    openingCash: number;
    salesNet: number;
    returnsTotal: number;
    cashSales: number;
    bankSales: number;
    creditSales: number;
    underCollectionSales: number;
    expensesTotal: number;
    expectedCash: number;
    closingCash: number | null;
    variance: number;
    isPostedInLedger: boolean;
  }[];
  categoriesBreakdown: {
    category: string;
    kind: 'expense' | 'revenue';
    amount: number;
    count: number;
  }[];
  salesReps: {
    salesRepId: string;
    code: string;
    name: string;
    nameEn?: string;
    phone: string;
    branchId: string;
    commissionRate: number;
    commissionSchemeId?: string;
    commissionSchemeName?: string;
    matchedTierLabel?: string;
    collectionBase: number;
    collectionItems: CommissionCollectionItem[];
    includeCashInSalesCommission?: boolean;
    salesCommissionBase?: number;
    creditCollections: number;
    underCollectionReceipts: number;
    otherReceipts: number;
    salesCommissionRate: number;
    collectionCommissionRate: number;
    fixedBonusAmount: number;
    salesCommissionEstimate: number;
    collectionCommissionEstimate: number;
    installmentProductFixedCommission: number;
    installmentCollectionsAmount: number;
    installmentCollectionCommissionRate: number;
    installmentCollectionCommissionEstimate: number;
    active: boolean;
    customerCount: number;
    invoiceCount: number;
    returnCount: number;
    cashSales: number;
    creditSales: number;
    underCollectionSales: number;
    grossSales: number;
    returnsTotal: number;
    netSales: number;
    receiptsCollected: number;
    creditOutstanding: number;
    commissionEstimate: number;
  }[];
  repCustomerMatrix: {
    salesRepId: string;
    salesRepName: string;
    customerId: string;
    customerName: string;
    customerAccountNumber?: string;
    customerPhone: string;
    invoiceCount: number;
    cashSales: number;
    creditSales: number;
    underCollectionSales: number;
    returnsTotal: number;
    netSales: number;
    receiptsCollected: number;
    outstandingBalance: number;
  }[];
}

export interface AccountingSnapshot {
  shiftClosingMode: ShiftClosingMode;
  pendingOpenShifts: {
    count: number;
    totalSalesNet: number;
    totalExpenses: number;
    cashIn: number;
    bankIn: number;
    creditIn: number;
    underCollectionIn: number;
  };

  // Liquidity & Balances
  cashBalance: number;
  cashUnderCollection: number;
  bankBalance: number;
  totalLiquidity: number;
  customerReceivables: number;
  supplierPayables: number;
  inventoryCostValue: number;

  // Sales Breakdown
  grossSales: number;
  salesDiscounts: number;
  salesReturns: number;
  netSales: number;
  salesTax: number;
  cogs: number;
  grossProfit: number;

  // Cash & Bank & Voucher Flows
  posCashIn: number;
  posBankIn: number;
  posCreditSales: number;
  posUnderCollectionSales: number;
  purchaseCashOut: number;
  shiftExpensesOut: number;

  receiptTotal: number;
  receiptCashIn: number;
  receiptBankIn: number;
  otherRevenueReceipts: number;

  paymentTotal: number;
  paymentCashOut: number;
  paymentBankOut: number;
  paymentOperatingExpenses: number;
  supplierPaymentsViaVouchers: number;
  ownerDrawings: number;

  journalTotal: number;
  journalCount: number;

  // Warehouse
  openingInventoryCost: number;
  warehouseAdjustmentNet: number;
  warehouseWasteLoss: number;

  // Bottom Line
  netProfit: number;
  totalAssetsEstimate: number;
  netEquityEstimate: number;

  // Unified Chronological Ledger (with POS grouped ONLY by Shift Totals!)
  ledger: UnifiedLedgerEntry[];

  // Double-Entry General Ledger, Chart Tree, Trial Balance, Closing Statements, Analytical Accounts
  chartAccounts: ChartAccountNode[];
  chartTree: AccountComputedNode[];
  accountList: AccountComputedNode[];
  generalLedgerLines: GeneralLedgerLine[];
  trialBalance: {
    rows: TrialBalanceRow[];
    totalDebit: number;
    totalCredit: number;
    totalDebitBalance: number;
    totalCreditBalance: number;
    isBalanced: boolean;
  };
  closingStatements: ClosingStatements;
  analytical: AnalyticalAccounts;
}

export function computeAccountingSnapshot(params: {
  branchFilter: string;
  dateFrom?: string;
  dateTo?: string;
  shiftClosingMode?: ShiftClosingMode;
  chartOfAccounts?: ChartAccountNode[];
  branches?: Branch[];
  warehouses?: Warehouse[];
  customers?: Customer[];
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
  expenses: Expense[];
  warehouseInvoices: WarehouseInvoice[];
  accountingVouchers: AccountingVoucher[];
  paymentMethods: PaymentMethod[];
  suppliers: Supplier[];
  products: Product[];
  shifts: Shift[];
  salesReps?: SalesRep[];
  salesRepCommissionSchemes?: SalesRepCommissionScheme[];
  installmentPlans?: InstallmentPlan[];
  storeDeliveryZones?: StoreDeliveryZone[];
  decimals?: number;
}): AccountingSnapshot {
  const {
    branchFilter,
    dateFrom,
    dateTo,
    shiftClosingMode = 'closed_only',
    chartOfAccounts: customChart,
    branches = [],
    warehouses = [],
    customers = [],
    invoices,
    purchases,
    expenses,
    warehouseInvoices,
    accountingVouchers,
    paymentMethods,
    suppliers,
    products,
    shifts,
    salesReps = [],
    salesRepCommissionSchemes = [],
    installmentPlans = [],
    storeDeliveryZones = [],
    decimals = 3,
  } = params;

  const round = (v: number) => Number(v.toFixed(decimals));
  const chartAccounts = mergeChartOfAccounts(customChart);
  const accountById = new Map(chartAccounts.map((a) => [a.id, a]));
  const accountBySysKey = new Map<SystemAccountKey, ChartAccountNode>();
  chartAccounts.forEach((a) => {
    if (a.systemKey) accountBySysKey.set(a.systemKey, a);
  });

  const getSysAcc = (key: SystemAccountKey): ChartAccountNode =>
    accountBySysKey.get(key) || accountById.get('coa_520104')!;

  const inferSubGroup = (acc: ChartAccountNode): ChartAccountNode['subGroup'] => {
    if (acc.subGroup) return acc.subGroup;
    let cur: ChartAccountNode | undefined = acc;
    while (cur) {
      if (cur.subGroup) return cur.subGroup;
      cur = cur.parentId ? accountById.get(cur.parentId) : undefined;
    }
    if (acc.type === 'asset') return acc.code.startsWith('11') ? 'fixed_asset' : 'current_asset';
    if (acc.type === 'liability') return acc.code.startsWith('21') ? 'fixed_liability' : 'current_liability';
    if (acc.type === 'equity') return 'equity';
    return undefined;
  };

  const resolveAccountByLabelOrId = (
    explicitId: string | undefined,
    fallbackLabel: string,
    voucher?: AccountingVoucher,
    side?: 'from' | 'to'
  ): ChartAccountNode => {
    if (explicitId && accountById.has(explicitId)) {
      return accountById.get(explicitId)!;
    }
    const lbl = (fallbackLabel || '').trim();
    if (lbl.includes('أصل ثابت') || lbl.includes('أجهزة') || lbl.includes('معدات')) return getSysAcc('fixed_equipment');
    if (lbl.includes('أثاث') || lbl.includes('تجهيزات') || lbl.includes('مركبات')) return getSysAcc('fixed_furniture');
    if (lbl.includes('قرض') || lbl.includes('قروض') || lbl.includes('تمويل')) return getSysAcc('long_term_loans');
    if (lbl.includes('مخصص')) return getSysAcc('long_term_provisions');
    if (lbl.includes('الخصم المكتسب') || lbl.includes('خصم مكتسب')) return getSysAcc('earned_discount');
    if (lbl.includes('مصروفات المشتريات') || lbl.includes('شحن')) return getSysAcc('purchase_expenses');
    if (lbl.includes('مردودات المشتريات')) return getSysAcc('purchase_returns');
    if (lbl.includes('تحت التحصيل')) return getSysAcc('cash_under_collection');
    if (lbl.includes('الصندوق') || lbl.includes('الخزينة')) return getSysAcc('cash_main');
    if (lbl.includes('عهدة')) return getSysAcc('petty_cash');
    if (lbl.includes('البنك') || lbl.includes('بنكي')) return getSysAcc('bank_main');
    if (lbl.includes('عميل') || lbl.includes('العملاء')) return getSysAcc('customers_ar');
    if (lbl.includes('مورد') || lbl.includes('الموردين')) return getSysAcc('suppliers_ap');
    if (lbl.includes('عمولات المناديب المستحقة') || (lbl.includes('عمول') && lbl.includes('مستحق'))) {
      return getSysAcc('sales_rep_commissions_payable');
    }
    if (lbl.includes('عمولة') || lbl.includes('عمولات')) return getSysAcc('sales_rep_commissions');
    if (lbl.includes('رواتب')) return getSysAcc('payroll_expenses');
    if (lbl.includes('إيجار') || lbl.includes('مرافق')) return getSysAcc('rent_utilities');
    if (lbl.includes('مسحوبات')) return getSysAcc('owner_drawings');
    if (lbl.includes('رأس مال') || lbl.includes('رأس المال')) return getSysAcc('capital');
    if (lbl.includes('إيراد')) return getSysAcc('other_revenue');

    if (voucher) {
      if (voucher.partyType === 'customer') return getSysAcc('customers_ar');
      if (voucher.partyType === 'supplier') return getSysAcc('suppliers_ap');
      if (voucher.partyType === 'owner') {
        return voucher.type === 'receipt' ? getSysAcc('capital') : getSysAcc('owner_drawings');
      }
      if (voucher.partyType === 'employee' && voucher.type === 'payment') {
        return getSysAcc('payroll_expenses');
      }
      if (voucher.type === 'receipt' && side === 'to') {
        return voucher.channel === 'bank' ? getSysAcc('bank_main') : getSysAcc('cash_main');
      }
      if (voucher.type === 'payment' && side === 'from') {
        return voucher.channel === 'bank' ? getSysAcc('bank_main') : getSysAcc('cash_main');
      }
      if (voucher.type === 'receipt') return getSysAcc('other_revenue');
      if (voucher.type === 'payment') return getSysAcc('operating_expenses');
    }
    return getSysAcc('operating_expenses');
  };

  const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

  const inFilter = (branchId: string, createdAt: string) => {
    if (branchFilter !== 'all' && branchId !== branchFilter) return false;
    const ts = new Date(createdAt).getTime();
    if (fromTs !== null && ts < fromTs) return false;
    if (toTs !== null && ts > toTs) return false;
    return true;
  };

  // P9-D-2 (N-05): Exclude non-stockable products from COGS/Inventory double-entry postings.
  const productStockableMap = new Map<string, boolean>(
    products.map((p) => [p.id, p.isStockable !== false])
  );
  const isInvoiceItemStockable = (it: { productId?: string; isStockable?: boolean }): boolean => {
    if (it.isStockable === false) return false;
    if (it.productId && productStockableMap.has(it.productId)) {
      return productStockableMap.get(it.productId) !== false;
    }
    return true;
  };
  const computeStockableInvoiceCogs = (
    items: Array<{ productId?: string; isStockable?: boolean; cost: number; qty: number }>
  ): number =>
    items.reduce(
      (sum, it) => (isInvoiceItemStockable(it) ? sum + Number(it.cost || 0) * Number(it.qty || 0) : sum),
      0
    );

  // Ledger accumulators
  const ledger: UnifiedLedgerEntry[] = [];
  const generalLedgerLines: GeneralLedgerLine[] = [];
  const accStats = new Map<string, { debit: number; credit: number }>();
  for (const a of chartAccounts) {
    accStats.set(a.id, { debit: 0, credit: 0 });
  }

  const postLine = (paramsLine: {
    id: string;
    entryId: string;
    createdAt: string;
    branchId: string;
    account: ChartAccountNode;
    sourceModule: GeneralLedgerLine['sourceModule'];
    sourceLabel: string;
    referenceNo: string;
    description: string;
    debit: number;
    credit: number;
    isClosedPosted: boolean;
    pendingAmount?: number;
    userName: string;
  }) => {
    const d = round(paramsLine.debit);
    const c = round(paramsLine.credit);
    if (paramsLine.isClosedPosted && (d > 0 || c > 0)) {
      const cur = accStats.get(paramsLine.account.id) || { debit: 0, credit: 0 };
      cur.debit += d;
      cur.credit += c;
      accStats.set(paramsLine.account.id, cur);
    }
    generalLedgerLines.push({
      id: paramsLine.id,
      entryId: paramsLine.entryId,
      createdAt: paramsLine.createdAt,
      branchId: paramsLine.branchId,
      accountId: paramsLine.account.id,
      accountCode: paramsLine.account.code,
      accountName: paramsLine.account.name,
      sourceModule: paramsLine.sourceModule,
      sourceLabel: paramsLine.sourceLabel,
      referenceNo: paramsLine.referenceNo,
      description: paramsLine.description,
      debit: paramsLine.isClosedPosted ? d : 0,
      credit: paramsLine.isClosedPosted ? c : 0,
      isClosedPosted: paramsLine.isClosedPosted,
      pendingAmount: paramsLine.pendingAmount,
      userName: paramsLine.userName,
    });
  };

  // Totals trackers
  let grossSales = 0;
  let salesDiscounts = 0;
  let salesReturns = 0;
  let salesTax = 0;
  let cogs = 0;
  let posCashIn = 0;
  let posBankIn = 0;
  let posCreditSales = 0;
  let posUnderCollectionSales = 0;
  let shiftExpensesOut = 0;
  let openShiftUnpostedCogs = 0;

  const pendingOpenShifts = {
    count: 0,
    totalSalesNet: 0,
    totalExpenses: 0,
    cashIn: 0,
    bankIn: 0,
    creditIn: 0,
    underCollectionIn: 0,
  };

  const categoryBreakdownMap = new Map<string, { category: string; kind: 'expense' | 'revenue'; amount: number; count: number }>();
  const addCatBreakdown = (category: string, kind: 'expense' | 'revenue', amount: number) => {
    if (amount <= 0) return;
    const key = `${kind}::${category}`;
    const prev = categoryBreakdownMap.get(key) || { category, kind, amount: 0, count: 0 };
    prev.amount += amount;
    prev.count += 1;
    categoryBreakdownMap.set(key, prev);
  };

  const customerCreditSalesMap = new Map<string, number>();
  const customerReceiptsMap = new Map<string, number>();
  const analyticalShifts: AnalyticalAccounts['shifts'] = [];

  const branchStatsMap = new Map<
    string,
    {
      closedShiftCount: number;
      openShiftCount: number;
      netSales: number;
      cogs: number;
      expenses: number;
      wasteAndAdj: number;
    }
  >();
  const ensureBranchStat = (bId: string) => {
    if (!branchStatsMap.has(bId)) {
      branchStatsMap.set(bId, {
        closedShiftCount: 0,
        openShiftCount: 0,
        netSales: 0,
        cogs: 0,
        expenses: 0,
        wasteAndAdj: 0,
      });
    }
    return branchStatsMap.get(bId)!;
  };

  // =========================================================================
  // 1. SHIFTS (STRICTLY GROUPED BY SHIFT TOTALS — NEVER PER-INVOICE IN LEDGER!)
  // =========================================================================
  const filteredShifts = shifts.filter((s) => inFilter(s.branchId, s.closedAt || s.openedAt));

  for (const s of filteredShifts) {
    const isPosted = s.status === 'closed' || shiftClosingMode === 'include_open';

    const shiftInvoices = invoices.filter(
      (i) => i.shiftId === s.id && i.branchId === s.branchId && i.status === 'completed'
    );
    const shiftExpenses = expenses.filter((e) => e.shiftId === s.id && e.branchId === s.branchId);

    let saleSubtotal = 0;
    let saleDiscount = 0;
    let saleTax = 0;
    let saleDeliveryFee = 0;
    const saleDeliveryByAcc = new Map<string, number>();
    let saleNet = 0;
    let saleCash = 0;
    let saleBank = 0;
    let saleCredit = 0;
    let saleUnderCollection = 0;

    let retNetSubtotal = 0;
    let retTax = 0;
    let retNet = 0;
    let retCash = 0;
    let retBank = 0;
    let retCredit = 0;
    let retUnderCollection = 0;

    let shiftCogs = 0;
    const shiftCustomerCredits = new Map<string, number>();

    if (shiftInvoices.length > 0) {
      for (const inv of shiftInvoices) {
        // Unpaid online orders are recorded operationally but NOT recognized financially until payment is confirmed
        if (inv.isOnlineOrder && inv.onlinePaymentStatus !== 'paid' && (!inv.payments || inv.payments.length === 0)) {
          continue;
        }
        const isSale = inv.type === 'sale';
        const sign = isSale ? 1 : -1;
        const invCogs = computeStockableInvoiceCogs(inv.items);
        shiftCogs += sign * invCogs;

        let cashP = 0;
        let bankP = 0;
        let creditP = 0;
        let underColP = 0;
        for (const p of inv.payments) {
          const pmType =
            inv.invoiceCategory === 'cash_under_collection'
              ? 'under_collection'
              : inv.invoiceCategory === 'credit'
              ? 'credit'
              : classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods);
          if (pmType === 'cash') cashP += p.amount;
          else if (pmType === 'credit') creditP += p.amount;
          else if (pmType === 'under_collection') underColP += p.amount;
          else bankP += p.amount;
        }

        if (isSale) {
          saleSubtotal += inv.subtotal;
          saleDiscount += inv.discount;
          saleTax += inv.tax;
          const invDelFee = Number(inv.deliveryFee || 0);
          saleDeliveryFee += invDelFee;
          if (invDelFee > 0) {
            const targetAcc = getSysAcc('delivery_revenue');
            saleDeliveryByAcc.set(targetAcc.id, (saleDeliveryByAcc.get(targetAcc.id) || 0) + invDelFee);
          }
          saleNet += inv.netTotal;
          saleCash += cashP;
          saleBank += bankP;
          saleCredit += creditP;
          saleUnderCollection += underColP;
        } else {
          retNetSubtotal += Math.max(0, inv.subtotal - inv.discount);
          retTax += inv.tax;
          retNet += inv.netTotal;
          retCash += cashP;
          retBank += bankP;
          retCredit += creditP;
          retUnderCollection += underColP;
        }

        if (inv.customerId && creditP > 0) {
          shiftCustomerCredits.set(
            inv.customerId,
            (shiftCustomerCredits.get(inv.customerId) || 0) + sign * creditP
          );
        }
      }
    } else if (s.totalSales > 0 || s.totalReturns > 0) {
      saleSubtotal = s.totalSales;
      saleNet = s.totalSales;
      retNetSubtotal = s.totalReturns;
      retNet = s.totalReturns;
      const inferredCashNet = Math.max(0, s.expectedCash - s.openingCash + s.totalExpenses);
      const netTotal = Math.max(0, saleNet - retNet);
      saleCash = Math.min(netTotal, inferredCashNet);
      saleBank = Math.max(0, netTotal - saleCash);
    }

    const shiftExpTotal =
      shiftExpenses.length > 0
        ? shiftExpenses.reduce((sum, e) => sum + e.amount, 0)
        : s.totalExpenses;

    const netCashSales = saleCash - retCash;
    const netBankSales = saleBank - retBank;
    const netCreditSales = saleCredit - retCredit;
    const netUnderCollectionSales = saleUnderCollection - retUnderCollection;
    const netShiftSales = saleNet - retNet;

    if (!isPosted) {
      // Internally preserve unposted COGS so inventory asset value and Balance Sheet remain balanced
      // until the shift is closed, without exposing any open-shift rows, balances, or counters.
      openShiftUnpostedCogs += shiftCogs;
      continue;
    }

    const bStat = ensureBranchStat(s.branchId);
    if (s.status === 'closed') bStat.closedShiftCount += 1;
    else bStat.openShiftCount += 1;

    const branchName = branches.find((b) => b.id === s.branchId)?.name || s.branchId;
    const shiftRef = `SHF-${s.id.slice(-6).toUpperCase()}`;
    const shiftDate = s.closedAt || s.openedAt;

    analyticalShifts.push({
      shiftId: s.id,
      branchId: s.branchId,
      branchName,
      userName: s.userName,
      status: s.status,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      openingCash: round(s.openingCash),
      salesNet: round(netShiftSales),
      returnsTotal: round(retNet),
      cashSales: round(netCashSales),
      bankSales: round(netBankSales),
      creditSales: round(netCreditSales),
      underCollectionSales: round(netUnderCollectionSales),
      expensesTotal: round(shiftExpTotal),
      expectedCash: round(s.expectedCash),
      closingCash: s.closingCash !== null ? round(s.closingCash) : null,
      variance: s.closingCash !== null ? round(s.closingCash - s.expectedCash) : 0,
      isPostedInLedger: isPosted,
    });

    // Posted Shift Totals
    grossSales += saleNet;
    salesDiscounts += saleDiscount;
    salesReturns += retNet;
    salesTax += saleTax - retTax;
    cogs += shiftCogs;
    posCashIn += netCashSales;
    posBankIn += netBankSales;
    posCreditSales += netCreditSales;
    posUnderCollectionSales += netUnderCollectionSales;
    shiftExpensesOut += shiftExpTotal;

    bStat.netSales += netShiftSales;
    bStat.cogs += shiftCogs;
    bStat.expenses += shiftExpTotal;

    shiftCustomerCredits.forEach((amt, cId) => {
      customerCreditSalesMap.set(cId, (customerCreditSalesMap.get(cId) || 0) + amt);
    });

    if (shiftExpenses.length > 0) {
      shiftExpenses.forEach((e) => addCatBreakdown(e.category, 'expense', e.amount));
    } else if (shiftExpTotal > 0) {
      addCatBreakdown('مصروفات الوردية', 'expense', shiftExpTotal);
    }

    const cashVariance = s.status === 'closed' && s.closingCash !== null ? round(s.closingCash - s.expectedCash) : 0;
    if (Math.abs(cashVariance) >= 0.0001) {
      bStat.wasteAndAdj += cashVariance;
    }

    const entryId = `led_shf_${s.id}`;
    const channelParts: string[] = [];
    if (Math.abs(netCashSales) > 0.0001) channelParts.push(`نقدي ${round(netCashSales).toFixed(decimals)}`);
    if (Math.abs(netBankSales) > 0.0001) channelParts.push(`شبكة/بنك ${round(netBankSales).toFixed(decimals)}`);
    if (Math.abs(netCreditSales) > 0.0001) channelParts.push(`آجل ${round(netCreditSales).toFixed(decimals)}`);
    if (Math.abs(netUnderCollectionSales) > 0.0001) channelParts.push(`تحت التحصيل ${round(netUnderCollectionSales).toFixed(decimals)}`);
    const varianceNote =
      Math.abs(cashVariance) >= 0.001
        ? ` · ${cashVariance > 0 ? 'زيادة صندوق' : 'عجز صندوق'}: ${Math.abs(cashVariance).toFixed(decimals)}`
        : '';

    ledger.push({
      id: entryId,
      createdAt: shiftDate,
      branchId: s.branchId,
      sourceModule: 'pos',
      sourceLabel: s.status === 'closed' ? 'إقفال وردية POS (معتمدة)' : 'إجمالي وردية POS (مفتوحة)',
      referenceNo: shiftRef,
      description: `إجمالي وردية ${s.userName} (${branchName}) — ${s.invoiceCount} فاتورة${
        channelParts.length ? ` · ${channelParts.join(' | ')}` : ''
      }${shiftExpTotal > 0 ? ` · مصاريف: ${round(shiftExpTotal).toFixed(decimals)}` : ''}${varianceNote}`,
      fromAccount: 'حساب مبيعات نقاط البيع (310101)',
      toAccount: netBankSales > netCashSales ? 'الحساب البنكي والصندوق' : 'الصندوق النقدي والشبكة والذمم',
      channel: netCashSales >= netBankSales && netCashSales >= netCreditSales ? 'cash' : netBankSales >= netCreditSales ? 'bank' : 'credit',
      channelLabel: channelParts.join(' + ') || 'نقدي',
      inflow: round(Math.max(0, netShiftSales) + (cashVariance > 0 ? cashVariance : 0)),
      outflow: round(shiftExpTotal + (netShiftSales < 0 ? Math.abs(netShiftSales) : 0) + (cashVariance < 0 ? Math.abs(cashVariance) : 0)),
      pnlImpact: round(netShiftSales - shiftCogs - shiftExpTotal + cashVariance),
      isShiftTotal: true,
      shiftStatus: s.status,
      isPostedInLedger: true,
      userId: s.userId,
      userName: s.userName,
    });

    if (s.openingCash > 0) {
      postLine({
        id: `gl_shf_flt_d_${s.id}`,
        entryId: `${entryId}_flt`,
        createdAt: s.openedAt,
        branchId: s.branchId,
        account: getSysAcc('cash_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'عهدة افتتاحية للوردية',
        referenceNo: shiftRef,
        description: `رصيد صندوق افتتاحي — وردية ${s.userName}`,
        debit: s.openingCash,
        credit: 0,
        isClosedPosted: true,
        userName: s.userName,
      });
      postLine({
        id: `gl_shf_flt_c_${s.id}`,
        entryId: `${entryId}_flt`,
        createdAt: s.openedAt,
        branchId: s.branchId,
        account: getSysAcc('shift_float'),
        sourceModule: 'pos_shift',
        sourceLabel: 'عهدة افتتاحية للوردية',
        referenceNo: shiftRef,
        description: `إثبات عهدة بداية وردية — ${s.userName}`,
        debit: 0,
        credit: s.openingCash,
        isClosedPosted: true,
        userName: s.userName,
      });
    }

    if (saleSubtotal > 0 || saleNet > 0) {
      if (saleCash > 0) {
        postLine({
          id: `gl_shf_scash_${s.id}`,
          entryId,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('cash_main'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مبيعات الوردية',
          referenceNo: shiftRef,
          description: `تحصيل مبيعات نقدية — وردية ${s.userName}`,
          debit: saleCash,
          credit: 0,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (saleBank > 0) {
        postLine({
          id: `gl_shf_sbank_${s.id}`,
          entryId,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('bank_main'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مبيعات الوردية',
          referenceNo: shiftRef,
          description: `تحصيل شبكة وبنك — وردية ${s.userName}`,
          debit: saleBank,
          credit: 0,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (saleCredit > 0) {
        postLine({
          id: `gl_shf_scred_${s.id}`,
          entryId,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('customers_ar'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مبيعات الوردية',
          referenceNo: shiftRef,
          description: `مبيعات آجلة على العملاء — وردية ${s.userName}`,
          debit: saleCredit,
          credit: 0,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (saleUnderCollection > 0) {
        postLine({
          id: `gl_shf_sucol_${s.id}`,
          entryId,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('cash_under_collection'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مبيعات الوردية',
          referenceNo: shiftRef,
          description: `فواتير نقدية تحت التحصيل — وردية ${s.userName}`,
          debit: saleUnderCollection,
          credit: 0,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (saleDiscount > 0) {
        postLine({
          id: `gl_shf_sdisc_${s.id}`,
          entryId,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('sales_discounts'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مبيعات الوردية',
          referenceNo: shiftRef,
          description: `الخصومات المسموحة — وردية ${s.userName}`,
          debit: saleDiscount,
          credit: 0,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      postLine({
        id: `gl_shf_srev_${s.id}`,
        entryId,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('sales_revenue'),
        sourceModule: 'pos_shift',
        sourceLabel: 'إجمالي مبيعات الوردية',
        referenceNo: shiftRef,
        description: `إجمالي مبيعات POS — وردية ${s.userName}`,
        debit: 0,
        credit: saleSubtotal,
        isClosedPosted: true,
        userName: s.userName,
      });
      if (saleTax > 0) {
        postLine({
          id: `gl_shf_stax_${s.id}`,
          entryId,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('vat_payable'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مبيعات الوردية',
          referenceNo: shiftRef,
          description: `ضريبة القيمة المضافة — وردية ${s.userName}`,
          debit: 0,
          credit: saleTax,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (saleDeliveryFee > 0) {
        if (saleDeliveryByAcc.size > 0) {
          saleDeliveryByAcc.forEach((amt, accId) => {
            if (amt <= 0) return;
            const targetAcc = accountById.get(accId) || getSysAcc('delivery_revenue');
            postLine({
              id: `gl_shf_sdel_${s.id}_${targetAcc.id}`,
              entryId,
              createdAt: shiftDate,
              branchId: s.branchId,
              account: targetAcc,
              sourceModule: 'pos_shift',
              sourceLabel: 'إيرادات توصيل المتجر',
              referenceNo: shiftRef,
              description: `رسوم توصيل طلبات المتجر — وردية ${s.userName}`,
              debit: 0,
              credit: amt,
              isClosedPosted: true,
              userName: s.userName,
            });
          });
        } else {
          postLine({
            id: `gl_shf_sdel_${s.id}`,
            entryId,
            createdAt: shiftDate,
            branchId: s.branchId,
            account: getSysAcc('delivery_revenue'),
            sourceModule: 'pos_shift',
            sourceLabel: 'إيرادات توصيل المتجر',
            referenceNo: shiftRef,
            description: `رسوم توصيل طلبات المتجر — وردية ${s.userName}`,
            debit: 0,
            credit: saleDeliveryFee,
            isClosedPosted: true,
            userName: s.userName,
          });
        }
      }
    }

    if (retNet > 0) {
      postLine({
        id: `gl_shf_rret_${s.id}`,
        entryId: `${entryId}_ret`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('sales_returns'),
        sourceModule: 'pos_shift',
        sourceLabel: 'إجمالي مرتجعات الوردية',
        referenceNo: shiftRef,
        description: `مرتجعات مبيعات — وردية ${s.userName}`,
        debit: retNetSubtotal,
        credit: 0,
        isClosedPosted: true,
        userName: s.userName,
      });
      if (retTax > 0) {
        postLine({
          id: `gl_shf_rtax_${s.id}`,
          entryId: `${entryId}_ret`,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('vat_payable'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مرتجعات الوردية',
          referenceNo: shiftRef,
          description: `عكس ضريبة المرتجع — وردية ${s.userName}`,
          debit: retTax,
          credit: 0,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (retCash > 0) {
        postLine({
          id: `gl_shf_rcash_${s.id}`,
          entryId: `${entryId}_ret`,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('cash_main'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مرتجعات الوردية',
          referenceNo: shiftRef,
          description: `صرف مرتجع نقدي — وردية ${s.userName}`,
          debit: 0,
          credit: retCash,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (retBank > 0) {
        postLine({
          id: `gl_shf_rbank_${s.id}`,
          entryId: `${entryId}_ret`,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('bank_main'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مرتجعات الوردية',
          referenceNo: shiftRef,
          description: `رد مرتجع بنكي/شبكة — وردية ${s.userName}`,
          debit: 0,
          credit: retBank,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (retCredit > 0) {
        postLine({
          id: `gl_shf_rcred_${s.id}`,
          entryId: `${entryId}_ret`,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('customers_ar'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مرتجعات الوردية',
          referenceNo: shiftRef,
          description: `تخفيض ذمة عميل بالمرتجع — وردية ${s.userName}`,
          debit: 0,
          credit: retCredit,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
      if (retUnderCollection > 0) {
        postLine({
          id: `gl_shf_rucol_${s.id}`,
          entryId: `${entryId}_ret`,
          createdAt: shiftDate,
          branchId: s.branchId,
          account: getSysAcc('cash_under_collection'),
          sourceModule: 'pos_shift',
          sourceLabel: 'إجمالي مرتجعات الوردية',
          referenceNo: shiftRef,
          description: `تخفيض نقدية تحت التحصيل بالمرتجع — وردية ${s.userName}`,
          debit: 0,
          credit: retUnderCollection,
          isClosedPosted: true,
          userName: s.userName,
        });
      }
    }

    if (Math.abs(shiftCogs) > 0.0001) {
      const absCogs = Math.abs(shiftCogs);
      postLine({
        id: `gl_shf_cogs_d_${s.id}`,
        entryId: `${entryId}_cogs`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: shiftCogs > 0 ? getSysAcc('cogs') : getSysAcc('inventory'),
        sourceModule: 'pos_shift',
        sourceLabel: 'تكلفة مبيعات الوردية',
        referenceNo: shiftRef,
        description: `إثبات تكلفة البضاعة المباعة — وردية ${s.userName}`,
        debit: absCogs,
        credit: 0,
        isClosedPosted: true,
        userName: s.userName,
      });
      postLine({
        id: `gl_shf_cogs_c_${s.id}`,
        entryId: `${entryId}_cogs`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: shiftCogs > 0 ? getSysAcc('inventory') : getSysAcc('cogs'),
        sourceModule: 'pos_shift',
        sourceLabel: 'تكلفة مبيعات الوردية',
        referenceNo: shiftRef,
        description: `خصم تكلفة البضاعة المباعة من المخزون — وردية ${s.userName}`,
        debit: 0,
        credit: absCogs,
        isClosedPosted: true,
        userName: s.userName,
      });
    }

    if (shiftExpTotal > 0) {
      postLine({
        id: `gl_shf_exp_d_${s.id}`,
        entryId: `${entryId}_exp`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('shift_expenses'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مصروفات الوردية',
        referenceNo: shiftRef,
        description: `إجمالي مصروفات وردية ${s.userName}`,
        debit: shiftExpTotal,
        credit: 0,
        isClosedPosted: true,
        userName: s.userName,
      });
      postLine({
        id: `gl_shf_exp_c_${s.id}`,
        entryId: `${entryId}_exp`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('cash_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مصروفات الوردية',
        referenceNo: shiftRef,
        description: `صرف مصاريف الوردية من الصندوق — ${s.userName}`,
        debit: 0,
        credit: shiftExpTotal,
        isClosedPosted: true,
        userName: s.userName,
      });
    }

    if (cashVariance > 0.0001) {
      postLine({
        id: `gl_shf_varg_d_${s.id}`,
        entryId: `${entryId}_var`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('cash_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فارق جرد الصندوق عند الإقفال',
        referenceNo: shiftRef,
        description: `زيادة نقدية عند إقفال وردية ${s.userName}`,
        debit: cashVariance,
        credit: 0,
        isClosedPosted: true,
        userName: s.userName,
      });
      postLine({
        id: `gl_shf_varg_c_${s.id}`,
        entryId: `${entryId}_var`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('cash_variance_gain'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فارق جرد الصندوق عند الإقفال',
        referenceNo: shiftRef,
        description: `إثبات زيادة الصندوق النقدي — وردية ${s.userName}`,
        debit: 0,
        credit: cashVariance,
        isClosedPosted: true,
        userName: s.userName,
      });
    } else if (cashVariance < -0.0001) {
      const shortage = round(Math.abs(cashVariance));
      postLine({
        id: `gl_shf_varl_d_${s.id}`,
        entryId: `${entryId}_var`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('cash_variance_loss'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فارق جرد الصندوق عند الإقفال',
        referenceNo: shiftRef,
        description: `عجز نقدي عند إقفال وردية ${s.userName}`,
        debit: shortage,
        credit: 0,
        isClosedPosted: true,
        userName: s.userName,
      });
      postLine({
        id: `gl_shf_varl_c_${s.id}`,
        entryId: `${entryId}_var`,
        createdAt: shiftDate,
        branchId: s.branchId,
        account: getSysAcc('cash_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فارق جرد الصندوق عند الإقفال',
        referenceNo: shiftRef,
        description: `تسوية عجز الصندوق النقدي — وردية ${s.userName}`,
        debit: 0,
        credit: shortage,
        isClosedPosted: true,
        userName: s.userName,
      });
    }
  }

  // =========================================================================
  // 1b. STANDALONE INSTALLMENT INVOICES (issued outside POS shifts)
  // =========================================================================
  const standaloneInstallmentInvoices = invoices.filter(
    (inv) =>
      inv.status === 'completed' &&
      inv.type === 'sale' &&
      Boolean(inv.isInstallment) &&
      !inv.shiftId &&
      inFilter(inv.branchId, inv.invoiceDate || inv.createdAt)
  );

  for (const inv of standaloneInstallmentInvoices) {
    const invDate = inv.invoiceDate || inv.createdAt;
    const invRef = inv.invoiceNumber;
    const entryId = `led_inst_inv_${inv.id}`;
    const invCogs = computeStockableInvoiceCogs(inv.items);

    let cashP = 0;
    let bankP = 0;
    let creditP = 0;
    let underColP = 0;
    for (const p of inv.payments || []) {
      const pmType = classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods);
      if (pmType === 'cash') cashP += p.amount;
      else if (pmType === 'credit') creditP += p.amount;
      else if (pmType === 'under_collection') underColP += p.amount;
      else bankP += p.amount;
    }

    const bStat = ensureBranchStat(inv.branchId);
    bStat.netSales += inv.netTotal;
    bStat.cogs += invCogs;

    grossSales += inv.netTotal;
    salesDiscounts += inv.discount;
    salesTax += inv.tax;
    cogs += invCogs;
    posCashIn += cashP;
    posBankIn += bankP;
    posCreditSales += creditP;
    posUnderCollectionSales += underColP;

    if (inv.customerId && creditP > 0) {
      customerCreditSalesMap.set(
        inv.customerId,
        (customerCreditSalesMap.get(inv.customerId) || 0) + creditP
      );
    }

    const branchName = branches.find((b) => b.id === inv.branchId)?.name || inv.branchId;
    const chParts: string[] = [];
    if (cashP > 0) chParts.push(`مقدم نقدي ${round(cashP).toFixed(decimals)}`);
    if (bankP > 0) chParts.push(`مقدم بنكي ${round(bankP).toFixed(decimals)}`);
    if (creditP > 0) chParts.push(`أقساط آجلة ${round(creditP).toFixed(decimals)}`);

    ledger.push({
      id: entryId,
      createdAt: invDate,
      branchId: inv.branchId,
      sourceModule: 'pos',
      sourceLabel: 'فاتورة تقسيط مستقلة',
      referenceNo: invRef,
      description: `فاتورة تقسيط للعميل ${inv.customerName || 'عميل'} (${branchName})${
        chParts.length ? ` · ${chParts.join(' | ')}` : ''
      }`,
      fromAccount: 'حساب مبيعات نقاط البيع (310101)',
      toAccount: creditP > 0 ? 'ذمم العملاء (120301) والمقدم' : 'الصندوق / البنك',
      channel: creditP >= cashP && creditP >= bankP ? 'credit' : bankP > cashP ? 'bank' : 'cash',
      channelLabel: chParts.join(' + ') || 'تقسيط',
      inflow: round(inv.netTotal),
      outflow: 0,
      pnlImpact: round(inv.netTotal - invCogs),
      isPostedInLedger: true,
      userId: inv.userId,
      userName: inv.userName,
    });

    if (cashP > 0) {
      postLine({
        id: `gl_inst_cash_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('cash_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فاتورة تقسيط مستقلة',
        referenceNo: invRef,
        description: `مقدم نقدي — فاتورة تقسيط ${invRef}`,
        debit: cashP,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (bankP > 0) {
      postLine({
        id: `gl_inst_bank_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('bank_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فاتورة تقسيط مستقلة',
        referenceNo: invRef,
        description: `مقدم بنكي — فاتورة تقسيط ${invRef}`,
        debit: bankP,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (creditP > 0) {
      postLine({
        id: `gl_inst_ar_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('customers_ar'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فاتورة تقسيط مستقلة',
        referenceNo: invRef,
        description: `ذمة عميل بالأقساط — ${inv.customerName || ''} (${invRef})`,
        debit: creditP,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (underColP > 0) {
      postLine({
        id: `gl_inst_ucol_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('cash_under_collection'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فاتورة تقسيط مستقلة',
        referenceNo: invRef,
        description: `تحت التحصيل — فاتورة تقسيط ${invRef}`,
        debit: underColP,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (inv.discount > 0) {
      postLine({
        id: `gl_inst_disc_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('sales_discounts'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فاتورة تقسيط مستقلة',
        referenceNo: invRef,
        description: `خصم مسموح — فاتورة تقسيط ${invRef}`,
        debit: inv.discount,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    postLine({
      id: `gl_inst_rev_${inv.id}`,
      entryId,
      createdAt: invDate,
      branchId: inv.branchId,
      account: getSysAcc('sales_revenue'),
      sourceModule: 'pos_shift',
      sourceLabel: 'فاتورة تقسيط مستقلة',
      referenceNo: invRef,
      description: `إيراد مبيعات تقسيط — ${invRef}`,
      debit: 0,
      credit: inv.subtotal,
      isClosedPosted: true,
      userName: inv.userName,
    });
    if (inv.tax > 0) {
      postLine({
        id: `gl_inst_tax_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('vat_payable'),
        sourceModule: 'pos_shift',
        sourceLabel: 'فاتورة تقسيط مستقلة',
        referenceNo: invRef,
        description: `ضريبة القيمة المضافة — فاتورة تقسيط ${invRef}`,
        debit: 0,
        credit: inv.tax,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (invCogs > 0) {
      postLine({
        id: `gl_inst_cogs_d_${inv.id}`,
        entryId: `${entryId}_cogs`,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('cogs'),
        sourceModule: 'pos_shift',
        sourceLabel: 'تكلفة مبيعات تقسيط',
        referenceNo: invRef,
        description: `تكلفة البضاعة المباعة — فاتورة تقسيط ${invRef}`,
        debit: invCogs,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
      postLine({
        id: `gl_inst_cogs_c_${inv.id}`,
        entryId: `${entryId}_cogs`,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('inventory'),
        sourceModule: 'pos_shift',
        sourceLabel: 'تكلفة مبيعات تقسيط',
        referenceNo: invRef,
        description: `خصم المخزون — فاتورة تقسيط ${invRef}`,
        debit: 0,
        credit: invCogs,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
  }

  // =========================================================================
  // 1c. STANDALONE INSTALLMENT RETURNS (issued outside POS shifts)
  // =========================================================================
  const standaloneInstallmentReturns = invoices.filter(
    (inv) =>
      inv.status === 'completed' &&
      inv.type === 'return' &&
      Boolean(inv.isInstallment || inv.installmentPlanId) &&
      !inv.shiftId &&
      inFilter(inv.branchId, inv.invoiceDate || inv.createdAt)
  );

  for (const inv of standaloneInstallmentReturns) {
    const invDate = inv.invoiceDate || inv.createdAt;
    const invRef = inv.invoiceNumber;
    const entryId = `led_inst_ret_${inv.id}`;
    const invCogs = computeStockableInvoiceCogs(inv.items);
    const retNetSubtotal = Math.max(0, round(inv.subtotal - inv.discount));

    let cashP = 0;
    let bankP = 0;
    let creditP = 0;
    let underColP = 0;
    for (const p of inv.payments || []) {
      const pmType = classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods);
      if (pmType === 'cash') cashP += p.amount;
      else if (pmType === 'credit') creditP += p.amount;
      else if (pmType === 'under_collection') underColP += p.amount;
      else bankP += p.amount;
    }
    if ((inv.payments || []).length === 0 && inv.netTotal > 0) {
      creditP = inv.netTotal;
    }

    const bStat = ensureBranchStat(inv.branchId);
    bStat.netSales -= inv.netTotal;
    bStat.cogs -= invCogs;

    salesReturns += inv.netTotal;
    salesTax -= inv.tax;
    cogs -= invCogs;
    posCashIn -= cashP;
    posBankIn -= bankP;
    posCreditSales -= creditP;
    posUnderCollectionSales -= underColP;

    if (inv.customerId && creditP > 0) {
      customerCreditSalesMap.set(
        inv.customerId,
        (customerCreditSalesMap.get(inv.customerId) || 0) - creditP
      );
    }

    ledger.push({
      id: entryId,
      createdAt: invDate,
      branchId: inv.branchId,
      sourceModule: 'pos',
      sourceLabel: 'مرتجع فاتورة تقسيط مستقلة',
      referenceNo: invRef,
      description: `مرتجع تقسيط للعميل ${inv.customerName || 'عميل'} — ${invRef}`,
      fromAccount: 'ذمم العملاء (120301) / الصندوق',
      toAccount: 'مرتجعات المبيعات (310102)',
      channel: creditP >= cashP && creditP >= bankP ? 'credit' : bankP > cashP ? 'bank' : 'cash',
      channelLabel: 'مرتجع تقسيط',
      inflow: 0,
      outflow: round(inv.netTotal),
      pnlImpact: round(-inv.netTotal + invCogs),
      isPostedInLedger: true,
      userId: inv.userId,
      userName: inv.userName,
    });

    if (retNetSubtotal > 0) {
      postLine({
        id: `gl_inst_rrev_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('sales_returns'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مرتجع فاتورة تقسيط',
        referenceNo: invRef,
        description: `عكس إيراد مبيعات تقسيط — ${invRef}`,
        debit: retNetSubtotal,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (inv.tax > 0) {
      postLine({
        id: `gl_inst_rtax_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('vat_payable'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مرتجع فاتورة تقسيط',
        referenceNo: invRef,
        description: `عكس ضريبة القيمة المضافة — ${invRef}`,
        debit: inv.tax,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (cashP > 0) {
      postLine({
        id: `gl_inst_rcash_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('cash_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مرتجع فاتورة تقسيط',
        referenceNo: invRef,
        description: `صرف مرتجع تقسيط نقدي — ${invRef}`,
        debit: 0,
        credit: cashP,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (bankP > 0) {
      postLine({
        id: `gl_inst_rbank_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('bank_main'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مرتجع فاتورة تقسيط',
        referenceNo: invRef,
        description: `صرف مرتجع تقسيط بنكي — ${invRef}`,
        debit: 0,
        credit: bankP,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (creditP > 0) {
      postLine({
        id: `gl_inst_rar_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('customers_ar'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مرتجع فاتورة تقسيط',
        referenceNo: invRef,
        description: `تخفيض ذمة العميل بالأقساط — ${inv.customerName || ''} (${invRef})`,
        debit: 0,
        credit: creditP,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (underColP > 0) {
      postLine({
        id: `gl_inst_rucol_${inv.id}`,
        entryId,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('cash_under_collection'),
        sourceModule: 'pos_shift',
        sourceLabel: 'مرتجع فاتورة تقسيط',
        referenceNo: invRef,
        description: `عكس تحت التحصيل — ${invRef}`,
        debit: 0,
        credit: underColP,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
    if (invCogs > 0) {
      postLine({
        id: `gl_inst_rcogs_d_${inv.id}`,
        entryId: `${entryId}_cogs`,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('inventory'),
        sourceModule: 'pos_shift',
        sourceLabel: 'إعادة مخزون مرتجع تقسيط',
        referenceNo: invRef,
        description: `إرجاع بضاعة للمخزون — مرتجع تقسيط ${invRef}`,
        debit: invCogs,
        credit: 0,
        isClosedPosted: true,
        userName: inv.userName,
      });
      postLine({
        id: `gl_inst_rcogs_c_${inv.id}`,
        entryId: `${entryId}_cogs`,
        createdAt: invDate,
        branchId: inv.branchId,
        account: getSysAcc('cogs'),
        sourceModule: 'pos_shift',
        sourceLabel: 'عكس تكلفة مرتجع تقسيط',
        referenceNo: invRef,
        description: `عكس تكلفة البضاعة المباعة — مرتجع تقسيط ${invRef}`,
        debit: 0,
        credit: invCogs,
        isClosedPosted: true,
        userName: inv.userName,
      });
    }
  }

  // =========================================================================
  // 2. PURCHASES & PURCHASE RETURNS (LINKED TO صافي المشتريات & المخزون)
  // =========================================================================
  let purchaseCashOut = 0;
  const supplierNetPurchasesMap = new Map<string, number>();
  const supplierPaidOnPurMap = new Map<string, number>();

  purchases
    .filter((p) => inFilter(p.branchId, p.createdAt))
    .forEach((p) => {
      const isPurchase = p.type === 'purchase';
      const unpaid = p.totalAmount - p.paidAmount;
      if (isPurchase) {
        purchaseCashOut += p.paidAmount;
        supplierNetPurchasesMap.set(p.supplierId, (supplierNetPurchasesMap.get(p.supplierId) || 0) + p.totalAmount);
        supplierPaidOnPurMap.set(p.supplierId, (supplierPaidOnPurMap.get(p.supplierId) || 0) + p.paidAmount);
      } else {
        purchaseCashOut -= p.paidAmount;
        supplierNetPurchasesMap.set(p.supplierId, (supplierNetPurchasesMap.get(p.supplierId) || 0) - p.totalAmount);
        supplierPaidOnPurMap.set(p.supplierId, (supplierPaidOnPurMap.get(p.supplierId) || 0) - p.paidAmount);
      }

      const entryId = `led_pur_${p.id}`;
      ledger.push({
        id: entryId,
        createdAt: p.createdAt,
        branchId: p.branchId,
        sourceModule: 'purchases',
        sourceLabel: isPurchase ? 'فاتورة مشتريات' : 'مرتجع مشتريات',
        referenceNo: p.referenceNo,
        description: `${p.supplierName} — إجمالي ${p.totalAmount.toFixed(decimals)} (مدفوع ${p.paidAmount.toFixed(decimals)})`,
        fromAccount: isPurchase ? 'الصندوق / الموردون الدائنون (220101)' : `مورد: ${p.supplierName}`,
        toAccount: isPurchase ? 'إجمالي المشتريات (410101) ← المخزون' : 'مردودات المشتريات (410103)',
        channel: p.paidAmount > 0 ? 'cash' : 'credit',
        channelLabel: p.paidAmount > 0 ? (unpaid > 0 ? 'نقدي + آجل' : 'نقدي') : 'آجل للمورد',
        inflow: !isPurchase ? p.paidAmount : 0,
        outflow: isPurchase ? p.paidAmount : 0,
        pnlImpact: 0,
        isPostedInLedger: true,
        userId: p.userId,
        userName: p.userName,
      });

      if (isPurchase) {
        // 1) Record Gross Purchases vs Cash/AP
        postLine({
          id: `gl_pur_gross_${p.id}`,
          entryId,
          createdAt: p.createdAt,
          branchId: p.branchId,
          account: getSysAcc('gross_purchases'),
          sourceModule: 'purchases',
          sourceLabel: 'فاتورة مشتريات',
          referenceNo: p.referenceNo,
          description: `إجمالي المشتريات — ${p.supplierName}`,
          debit: p.totalAmount,
          credit: 0,
          isClosedPosted: true,
          userName: p.userName,
        });
        if (p.paidAmount > 0) {
          postLine({
            id: `gl_pur_cash_${p.id}`,
            entryId,
            createdAt: p.createdAt,
            branchId: p.branchId,
            account: getSysAcc('cash_main'),
            sourceModule: 'purchases',
            sourceLabel: 'فاتورة مشتريات',
            referenceNo: p.referenceNo,
            description: `سداد نقدي للمورد — ${p.supplierName}`,
            debit: 0,
            credit: p.paidAmount,
            isClosedPosted: true,
            userName: p.userName,
          });
        }
        if (Math.abs(unpaid) > 0.0001) {
          postLine({
            id: `gl_pur_ap_${p.id}`,
            entryId,
            createdAt: p.createdAt,
            branchId: p.branchId,
            account: getSysAcc('suppliers_ap'),
            sourceModule: 'purchases',
            sourceLabel: 'فاتورة مشتريات',
            referenceNo: p.referenceNo,
            description: `رصيد آجل مستحق للمورد — ${p.supplierName}`,
            debit: unpaid < 0 ? Math.abs(unpaid) : 0,
            credit: unpaid > 0 ? unpaid : 0,
            isClosedPosted: true,
            userName: p.userName,
          });
        }
        // 2) Update Perpetual Inventory Asset against Cost Transfer
        postLine({
          id: `gl_pur_inv_d_${p.id}`,
          entryId: `${entryId}_inv`,
          createdAt: p.createdAt,
          branchId: p.branchId,
          account: getSysAcc('inventory'),
          sourceModule: 'purchases',
          sourceLabel: 'توريد مخزني للمشتريات',
          referenceNo: p.referenceNo,
          description: `إضافة بضاعة مشتراة للمخزون — ${p.supplierName}`,
          debit: p.totalAmount,
          credit: 0,
          isClosedPosted: true,
          userName: p.userName,
        });
        postLine({
          id: `gl_pur_inv_c_${p.id}`,
          entryId: `${entryId}_inv`,
          createdAt: p.createdAt,
          branchId: p.branchId,
          account: getSysAcc('cogs'),
          sourceModule: 'purchases',
          sourceLabel: 'توريد مخزني للمشتريات',
          referenceNo: p.referenceNo,
          description: `مقابلة المخزون المورد بتكلفة المشتريات — ${p.supplierName}`,
          debit: 0,
          credit: p.totalAmount,
          isClosedPosted: true,
          userName: p.userName,
        });
      } else {
        // Purchase Return
        if (p.paidAmount > 0) {
          postLine({
            id: `gl_pret_cash_${p.id}`,
            entryId,
            createdAt: p.createdAt,
            branchId: p.branchId,
            account: getSysAcc('cash_main'),
            sourceModule: 'purchases',
            sourceLabel: 'مرتجع مشتريات',
            referenceNo: p.referenceNo,
            description: `استرداد نقدي من المورد — ${p.supplierName}`,
            debit: p.paidAmount,
            credit: 0,
            isClosedPosted: true,
            userName: p.userName,
          });
        }
        if (Math.abs(unpaid) > 0.0001) {
          postLine({
            id: `gl_pret_ap_${p.id}`,
            entryId,
            createdAt: p.createdAt,
            branchId: p.branchId,
            account: getSysAcc('suppliers_ap'),
            sourceModule: 'purchases',
            sourceLabel: 'مرتجع مشتريات',
            referenceNo: p.referenceNo,
            description: `تخفيض ذمة المورد بالمرتجع — ${p.supplierName}`,
            debit: unpaid > 0 ? unpaid : 0,
            credit: unpaid < 0 ? Math.abs(unpaid) : 0,
            isClosedPosted: true,
            userName: p.userName,
          });
        }
        postLine({
          id: `gl_pret_ret_${p.id}`,
          entryId,
          createdAt: p.createdAt,
          branchId: p.branchId,
          account: getSysAcc('purchase_returns'),
          sourceModule: 'purchases',
          sourceLabel: 'مرتجع مشتريات',
          referenceNo: p.referenceNo,
          description: `مردودات المشتريات — ${p.supplierName}`,
          debit: 0,
          credit: p.totalAmount,
          isClosedPosted: true,
          userName: p.userName,
        });
        // Reduce Inventory against Cost Transfer
        postLine({
          id: `gl_pret_inv_d_${p.id}`,
          entryId: `${entryId}_inv`,
          createdAt: p.createdAt,
          branchId: p.branchId,
          account: getSysAcc('cogs'),
          sourceModule: 'purchases',
          sourceLabel: 'تخفيض مخزون بمرتجع مشتريات',
          referenceNo: p.referenceNo,
          description: `تسوية تكلفة مرتجع المشتريات — ${p.supplierName}`,
          debit: p.totalAmount,
          credit: 0,
          isClosedPosted: true,
          userName: p.userName,
        });
        postLine({
          id: `gl_pret_inv_c_${p.id}`,
          entryId: `${entryId}_inv`,
          createdAt: p.createdAt,
          branchId: p.branchId,
          account: getSysAcc('inventory'),
          sourceModule: 'purchases',
          sourceLabel: 'تخفيض مخزون بمرتجع مشتريات',
          referenceNo: p.referenceNo,
          description: `إخراج بضاعة مرتجعة من المخزون — ${p.supplierName}`,
          debit: 0,
          credit: p.totalAmount,
          isClosedPosted: true,
          userName: p.userName,
        });
      }
    });

  // =========================================================================
  // 3. WAREHOUSE INVOICES (Opening Balance, Stock Adjustment, Waste)
  // =========================================================================
  let openingInventoryCost = 0;
  let warehouseAdjustmentNet = 0;
  let warehouseWasteLoss = 0;

  warehouseInvoices
    .filter((w) => inFilter(w.branchId, w.createdAt) || (w.type === 'transfer' && Boolean(w.targetBranchId) && inFilter(w.targetBranchId!, w.createdAt)))
    .forEach((w) => {
      if (w.type === 'transfer') {
        const isCrossBranch = Boolean(w.targetBranchId && w.targetBranchId !== w.branchId);
        const absTransfer = Math.abs(w.totalCostImpact);
        // Transfers never change consolidated P&L or consolidated Inventory Asset (120401)
        if (isCrossBranch || branchFilter === 'all' || w.branchId === branchFilter || w.targetBranchId === branchFilter) {
          ledger.push({
            id: `led_wh_${w.id}`,
            createdAt: w.createdAt,
            branchId: w.branchId,
            sourceModule: 'warehouse',
            sourceLabel: isCrossBranch ? 'تحويل مخزني بين الأفرع' : 'تحويل بين المخازن',
            referenceNo: w.referenceNo,
            description: `${w.warehouseName || 'مخزن المصدر'} ← ${w.targetWarehouseName || 'مخزن الوجهة'} (${w.items.length} صنف)${w.notes ? ` · ${w.notes}` : ''}`,
            fromAccount: `مخزن: ${w.warehouseName || w.branchId}`,
            toAccount: `مخزن: ${w.targetWarehouseName || w.targetBranchId || w.branchId}`,
            channel: 'inventory',
            channelLabel: 'تحويل داخلي (أثر صافي صفر)',
            inflow: 0,
            outflow: 0,
            pnlImpact: 0,
            isPostedInLedger: true,
            userId: w.userId,
            userName: w.userName,
          });
        }
        void absTransfer;
        return;
      }

      const bStat = ensureBranchStat(w.branchId);
      let pnlImpact = 0;
      let label = 'فاتورة أول المدة';
      if (w.type === 'opening_balance') {
        openingInventoryCost += w.totalCostImpact;
        label = 'فاتورة أول المدة (مخازن)';
      } else if (w.type === 'stock_adjustment') {
        warehouseAdjustmentNet += w.totalCostImpact;
        pnlImpact = w.totalCostImpact;
        bStat.wasteAndAdj += w.totalCostImpact;
        label = 'فاتورة تسوية مخزنية';
      } else {
        warehouseWasteLoss += Math.abs(w.totalCostImpact);
        pnlImpact = -Math.abs(w.totalCostImpact);
        bStat.wasteAndAdj -= Math.abs(w.totalCostImpact);
        label = 'فاتورة توالف (خصم تالف)';
      }

      const entryId = `led_wh_${w.id}`;
      ledger.push({
        id: entryId,
        createdAt: w.createdAt,
        branchId: w.branchId,
        sourceModule: 'warehouse',
        sourceLabel: label,
        referenceNo: w.referenceNo,
        description: `${w.notes || label} (${w.items.length} صنف)${w.warehouseName ? ` — ${w.warehouseName}` : ''}`,
        fromAccount: w.type === 'opening_balance' ? 'رأس المال والأرصدة الافتتاحية (230101)' : 'مخزون البضاعة (120401)',
        toAccount:
          w.type === 'opening_balance'
            ? 'مخزون البضاعة (120401)'
            : w.type === 'waste'
            ? 'خسائر التوالف المخزنية (520101)'
            : w.totalCostImpact >= 0
            ? 'فائض الجرد المخزني (320102)'
            : 'عجز الجرد المخزني (520102)',
        channel: 'inventory',
        channelLabel: 'أثر مخزني / تكلفة',
        inflow: w.totalCostImpact > 0 ? w.totalCostImpact : 0,
        outflow: w.totalCostImpact < 0 ? Math.abs(w.totalCostImpact) : 0,
        pnlImpact,
        isPostedInLedger: true,
        userId: w.userId,
        userName: w.userName,
      });

      const absImpact = Math.abs(w.totalCostImpact);
      if (absImpact > 0) {
        if (w.type === 'opening_balance') {
          postLine({
            id: `gl_wh_d_${w.id}`,
            entryId,
            createdAt: w.createdAt,
            branchId: w.branchId,
            account: getSysAcc('inventory'),
            sourceModule: 'warehouse',
            sourceLabel: label,
            referenceNo: w.referenceNo,
            description: w.notes || label,
            debit: absImpact,
            credit: 0,
            isClosedPosted: true,
            userName: w.userName,
          });
          postLine({
            id: `gl_wh_c_${w.id}`,
            entryId,
            createdAt: w.createdAt,
            branchId: w.branchId,
            account: getSysAcc('capital'),
            sourceModule: 'warehouse',
            sourceLabel: label,
            referenceNo: w.referenceNo,
            description: w.notes || label,
            debit: 0,
            credit: absImpact,
            isClosedPosted: true,
            userName: w.userName,
          });
        } else if (w.type === 'stock_adjustment' && w.totalCostImpact > 0) {
          postLine({
            id: `gl_wh_d_${w.id}`,
            entryId,
            createdAt: w.createdAt,
            branchId: w.branchId,
            account: getSysAcc('inventory'),
            sourceModule: 'warehouse',
            sourceLabel: label,
            referenceNo: w.referenceNo,
            description: w.notes || label,
            debit: absImpact,
            credit: 0,
            isClosedPosted: true,
            userName: w.userName,
          });
          postLine({
            id: `gl_wh_c_${w.id}`,
            entryId,
            createdAt: w.createdAt,
            branchId: w.branchId,
            account: getSysAcc('inventory_surplus'),
            sourceModule: 'warehouse',
            sourceLabel: label,
            referenceNo: w.referenceNo,
            description: w.notes || label,
            debit: 0,
            credit: absImpact,
            isClosedPosted: true,
            userName: w.userName,
          });
        } else {
          const lossAcc = w.type === 'waste' ? getSysAcc('waste_loss') : getSysAcc('inventory_deficit');
          postLine({
            id: `gl_wh_d_${w.id}`,
            entryId,
            createdAt: w.createdAt,
            branchId: w.branchId,
            account: lossAcc,
            sourceModule: 'warehouse',
            sourceLabel: label,
            referenceNo: w.referenceNo,
            description: w.notes || label,
            debit: absImpact,
            credit: 0,
            isClosedPosted: true,
            userName: w.userName,
          });
          postLine({
            id: `gl_wh_c_${w.id}`,
            entryId,
            createdAt: w.createdAt,
            branchId: w.branchId,
            account: getSysAcc('inventory'),
            sourceModule: 'warehouse',
            sourceLabel: label,
            referenceNo: w.referenceNo,
            description: w.notes || label,
            debit: 0,
            credit: absImpact,
            isClosedPosted: true,
            userName: w.userName,
          });
        }
      }
    });

  // =========================================================================
  // 4. ACCOUNTING VOUCHERS (Receipt, Payment, Journal) LINKED TO COA
  // =========================================================================
  let receiptTotal = 0;
  let receiptCashIn = 0;
  let receiptBankIn = 0;
  let otherRevenueReceipts = 0;

  let paymentTotal = 0;
  let paymentCashOut = 0;
  let paymentBankOut = 0;
  let paymentOperatingExpenses = 0;
  let supplierPaymentsViaVouchers = 0;
  let ownerDrawings = 0;

  let journalTotal = 0;
  let journalCount = 0;

  const supplierVoucherPaymentsMap = new Map<string, number>();
  const supplierVoucherRefundsMap = new Map<string, number>();

  const isCashAccount = (acc: ChartAccountNode) =>
    acc.systemKey === 'cash_main' ||
    (acc.parentId === 'coa_1201' && acc.systemKey !== 'petty_cash' && acc.systemKey !== 'cash_under_collection') ||
    acc.code.startsWith('120101');
  const isBankAccount = (acc: ChartAccountNode) =>
    acc.systemKey === 'bank_main' || acc.parentId === 'coa_1202' || acc.code.startsWith('1202');

  accountingVouchers
    .filter((v) => v.status !== 'draft' && inFilter(v.branchId, v.createdAt))
    .forEach((v) => {
      const entryId = `led_acc_${v.id}`;

      // Compound Multi-Line Journal Entry support (posts exact debit/credit per line)
      if (v.lines && v.lines.length >= 2) {
        let compoundInflow = 0;
        let compoundOutflow = 0;
        let compoundPnl = 0;
        const totalLineDebit = v.lines.reduce((s, ln) => s + Number(ln.debit || 0), 0);
        const label =
          v.type === 'opening'
            ? 'سند قيد افتتاحي'
            : v.reversedVoucherId
            ? 'قيد عكسي مركّب'
            : 'قيد يومية مركّب';
        const glSourceModule = v.type === 'opening' ? 'opening' : 'accounting';
        const debitNames: string[] = [];
        const creditNames: string[] = [];

        v.lines.forEach((ln, idx) => {
          const lineAcc = resolveAccountByLabelOrId(ln.accountId, ln.accountName, v, ln.debit > 0 ? 'to' : 'from');
          const d = Number(ln.debit || 0);
          const c = Number(ln.credit || 0);
          if (d <= 0 && c <= 0) return;

          if (d > 0) debitNames.push(lineAcc.name);
          if (c > 0) creditNames.push(lineAcc.name);

          if (isCashAccount(lineAcc) || isBankAccount(lineAcc)) {
            compoundInflow += d;
            compoundOutflow += c;
          }
          if (lineAcc.type === 'revenue') compoundPnl += c - d;
          if (lineAcc.type === 'cost' || lineAcc.type === 'expense') compoundPnl += c - d;

          if (v.partyId) {
            if (lineAcc.systemKey === 'customers_ar') {
              if (d > 0) {
                customerCreditSalesMap.set(v.partyId, (customerCreditSalesMap.get(v.partyId) || 0) + d);
              }
              if (c > 0) {
                customerReceiptsMap.set(v.partyId, (customerReceiptsMap.get(v.partyId) || 0) + c);
              }
            } else if (lineAcc.systemKey === 'suppliers_ap') {
              if (d > 0) {
                supplierVoucherPaymentsMap.set(v.partyId, (supplierVoucherPaymentsMap.get(v.partyId) || 0) + d);
              }
              if (c > 0) {
                supplierVoucherRefundsMap.set(v.partyId, (supplierVoucherRefundsMap.get(v.partyId) || 0) + c);
              }
            }
          }

          postLine({
            id: `gl_acc_ln_${v.id}_${idx}`,
            entryId,
            createdAt: v.createdAt,
            branchId: v.branchId,
            account: lineAcc,
            sourceModule: glSourceModule,
            sourceLabel: label,
            referenceNo: v.voucherNumber,
            description: `${ln.memo || v.category || v.notes || label}`,
            debit: d,
            credit: c,
            isClosedPosted: true,
            userName: v.userName,
          });
        });

        journalTotal += totalLineDebit;
        journalCount += 1;
        ledger.push({
          id: entryId,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: label,
          referenceNo: v.voucherNumber,
          description: `${v.category || label}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: creditNames.slice(0, 2).join(' + ') || 'متعدد دائن',
          toAccount: debitNames.slice(0, 2).join(' + ') || 'متعدد مدين',
          channel: v.channel,
          channelLabel: label,
          inflow: compoundInflow,
          outflow: compoundOutflow,
          pnlImpact: compoundPnl,
          isPostedInLedger: true,
          userId: v.userId,
          userName: v.userName,
        });
        return;
      }

      const fromAcc = resolveAccountByLabelOrId(v.fromAccountId, v.fromAccount, v, 'from');
      const toAcc = resolveAccountByLabelOrId(v.toAccountId, v.toAccount, v, 'to');
      const bStat = ensureBranchStat(v.branchId);

      if (v.type === 'receipt') {
        receiptTotal += v.amount;
        if (isBankAccount(toAcc) || (!isCashAccount(toAcc) && v.channel === 'bank')) {
          receiptBankIn += v.amount;
        } else if (isCashAccount(toAcc) || v.channel === 'cash') {
          receiptCashIn += v.amount;
        }

        if (v.partyType === 'customer' || fromAcc.systemKey === 'customers_ar') {
          if (v.partyId) {
            customerReceiptsMap.set(v.partyId, (customerReceiptsMap.get(v.partyId) || 0) + v.amount);
          }
        } else if (v.partyType === 'supplier' || fromAcc.systemKey === 'suppliers_ap') {
          if (v.partyId) {
            supplierVoucherRefundsMap.set(v.partyId, (supplierVoucherRefundsMap.get(v.partyId) || 0) + v.amount);
          }
        } else if (fromAcc.type === 'revenue' || v.category === 'إيراد إضافي' || v.category === 'إيرادات أخرى') {
          otherRevenueReceipts += v.amount;
          addCatBreakdown(v.category || fromAcc.name, 'revenue', v.amount);
        }

        ledger.push({
          id: entryId,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: 'سند قبض',
          referenceNo: v.voucherNumber,
          description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: `${fromAcc.code} · ${fromAcc.name}`,
          toAccount: `${toAcc.code} · ${toAcc.name}`,
          channel: v.channel,
          channelLabel: v.channel === 'cash' ? 'نقدي (الخزينة)' : 'تحويل بنكي',
          inflow: v.amount,
          outflow: 0,
          pnlImpact: fromAcc.type === 'revenue' || fromAcc.systemKey === 'earned_discount' ? v.amount : 0,
          isPostedInLedger: true,
          userId: v.userId,
          userName: v.userName,
        });
      } else if (v.type === 'payment') {
        paymentTotal += v.amount;
        if (isBankAccount(fromAcc) || (!isCashAccount(fromAcc) && v.channel === 'bank')) {
          paymentBankOut += v.amount;
        } else if (isCashAccount(fromAcc) || v.channel === 'cash') {
          paymentCashOut += v.amount;
        }

        let pnlImpact = 0;
        if (v.partyType === 'supplier' || toAcc.systemKey === 'suppliers_ap') {
          supplierPaymentsViaVouchers += v.amount;
          if (v.partyId) {
            supplierVoucherPaymentsMap.set(v.partyId, (supplierVoucherPaymentsMap.get(v.partyId) || 0) + v.amount);
          }
        } else if (v.partyType === 'customer' || toAcc.systemKey === 'customers_ar') {
          if (v.partyId) {
            customerCreditSalesMap.set(v.partyId, (customerCreditSalesMap.get(v.partyId) || 0) + v.amount);
          }
        } else if (v.partyType === 'owner' || toAcc.systemKey === 'owner_drawings') {
          ownerDrawings += v.amount;
        } else if (toAcc.type === 'cost') {
          bStat.cogs += v.amount;
          pnlImpact = -v.amount;
          addCatBreakdown(v.category || toAcc.name, 'expense', v.amount);
        } else if (toAcc.type === 'expense') {
          paymentOperatingExpenses += v.amount;
          bStat.expenses += v.amount;
          pnlImpact = -v.amount;
          addCatBreakdown(v.category || toAcc.name, 'expense', v.amount);
        }

        ledger.push({
          id: entryId,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: 'سند صرف',
          referenceNo: v.voucherNumber,
          description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: `${fromAcc.code} · ${fromAcc.name}`,
          toAccount: `${toAcc.code} · ${toAcc.name}`,
          channel: v.channel,
          channelLabel: v.channel === 'cash' ? 'نقدي (الخزينة)' : 'تحويل بنكي',
          inflow: 0,
          outflow: v.amount,
          pnlImpact,
          isPostedInLedger: true,
          userId: v.userId,
          userName: v.userName,
        });
      } else {
        journalTotal += v.amount;
        journalCount += 1;
        const toCashOrBank = isCashAccount(toAcc) || isBankAccount(toAcc);
        const fromCashOrBank = isCashAccount(fromAcc) || isBankAccount(fromAcc);

        if (v.partyId) {
          if (fromAcc.systemKey === 'customers_ar') {
            customerReceiptsMap.set(v.partyId, (customerReceiptsMap.get(v.partyId) || 0) + v.amount);
          } else if (toAcc.systemKey === 'customers_ar') {
            customerCreditSalesMap.set(v.partyId, (customerCreditSalesMap.get(v.partyId) || 0) + v.amount);
          }
          if (toAcc.systemKey === 'suppliers_ap') {
            supplierVoucherPaymentsMap.set(v.partyId, (supplierVoucherPaymentsMap.get(v.partyId) || 0) + v.amount);
          } else if (fromAcc.systemKey === 'suppliers_ap') {
            supplierVoucherRefundsMap.set(v.partyId, (supplierVoucherRefundsMap.get(v.partyId) || 0) + v.amount);
          }
        }

        let pnlImpact = 0;
        if (toAcc.type === 'cost') {
          pnlImpact -= v.amount;
          bStat.cogs += v.amount;
        } else if (toAcc.type === 'expense') {
          pnlImpact -= v.amount;
          bStat.expenses += v.amount;
          addCatBreakdown(v.category || toAcc.name, 'expense', v.amount);
        }
        if (fromAcc.type === 'revenue' || fromAcc.systemKey === 'earned_discount') {
          pnlImpact += v.amount;
          addCatBreakdown(v.category || fromAcc.name, 'revenue', v.amount);
        }

        ledger.push({
          id: entryId,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: 'سند يومية',
          referenceNo: v.voucherNumber,
          description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: `${fromAcc.code} · ${fromAcc.name}`,
          toAccount: `${toAcc.code} · ${toAcc.name}`,
          channel: v.channel,
          channelLabel: 'قيد يومية / تحويل',
          inflow: toCashOrBank ? v.amount : 0,
          outflow: fromCashOrBank ? v.amount : 0,
          pnlImpact,
          isPostedInLedger: true,
          userId: v.userId,
          userName: v.userName,
        });
      }

      // Double-entry for Voucher: Debit toAcc, Credit fromAcc
      postLine({
        id: `gl_acc_d_${v.id}`,
        entryId,
        createdAt: v.createdAt,
        branchId: v.branchId,
        account: toAcc,
        sourceModule: v.type === 'opening' ? 'opening' : 'accounting',
        sourceLabel:
          v.type === 'receipt'
            ? 'سند قبض'
            : v.type === 'payment'
            ? 'سند صرف'
            : v.type === 'opening'
            ? 'سند قيد افتتاحي'
            : 'سند يومية',
        referenceNo: v.voucherNumber,
        description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}`,
        debit: v.amount,
        credit: 0,
        isClosedPosted: true,
        userName: v.userName,
      });
      postLine({
        id: `gl_acc_c_${v.id}`,
        entryId,
        createdAt: v.createdAt,
        branchId: v.branchId,
        account: fromAcc,
        sourceModule: v.type === 'opening' ? 'opening' : 'accounting',
        sourceLabel:
          v.type === 'receipt'
            ? 'سند قبض'
            : v.type === 'payment'
            ? 'سند صرف'
            : v.type === 'opening'
            ? 'سند قيد افتتاحي'
            : 'سند يومية',
        referenceNo: v.voucherNumber,
        description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}`,
        debit: 0,
        credit: v.amount,
        isClosedPosted: true,
        userName: v.userName,
      });
    });

  // =========================================================================
  // 5. OPENING RECONCILIATIONS (SUPPLIER BALANCES & CATALOG BASELINE INVENTORY)
  // =========================================================================
  const getPartyOpeningAmount = (party: {
    openingBalance?: number;
    openingBalanceMode?: 'fixed' | 'installments';
    openingBalanceInstallments?: Array<{ amount: number }>;
  }): number => {
    if (
      party.openingBalanceMode === 'installments' &&
      Array.isArray(party.openingBalanceInstallments) &&
      party.openingBalanceInstallments.length > 0
    ) {
      return round(party.openingBalanceInstallments.reduce((s, r) => s + Number(r.amount || 0), 0));
    }
    return round(Number(party.openingBalance || 0));
  };

  const arSysAccId = getSysAcc('customers_ar').id;
  const apSysAccId = getSysAcc('suppliers_ap').id;
  const openingVouchersPosted = accountingVouchers.filter(
    (v) => v.type === 'opening' && v.status !== 'draft' && v.status !== 'voided'
  );
  const openingVoucherCoversAr = openingVouchersPosted.some((v) =>
    Array.isArray(v.lines)
      ? v.lines.some((ln) => ln.accountId === arSysAccId || ln.accountCode === '120301')
      : v.toAccountId === arSysAccId || v.fromAccountId === arSysAccId
  );
  const openingVoucherCoversAp = openingVouchersPosted.some((v) =>
    Array.isArray(v.lines)
      ? v.lines.some((ln) => ln.accountId === apSysAccId || ln.accountCode === '220101')
      : v.toAccountId === apSysAccId || v.fromAccountId === apSysAccId
  );

  const customerOpeningTotal =
    branchFilter === 'all' && !dateFrom && !dateTo && !openingVoucherCoversAr
      ? customers.reduce((sum, c) => sum + Math.max(0, getPartyOpeningAmount(c)), 0)
      : 0;

  if (customerOpeningTotal > 0) {
    postLine({
      id: 'gl_open_cus_d',
      entryId: 'open_cus',
      createdAt: new Date(0).toISOString(),
      branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
      account: getSysAcc('customers_ar'),
      sourceModule: 'opening',
      sourceLabel: 'أرصدة افتتاحية',
      referenceNo: 'OPEN-AR',
      description: 'الأرصدة الافتتاحية المستحقة على العملاء',
      debit: customerOpeningTotal,
      credit: 0,
      isClosedPosted: true,
      userName: 'النظام المحاسبي',
    });
    postLine({
      id: 'gl_open_cus_c',
      entryId: 'open_cus',
      createdAt: new Date(0).toISOString(),
      branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
      account: getSysAcc('capital'),
      sourceModule: 'opening',
      sourceLabel: 'أرصدة افتتاحية',
      referenceNo: 'OPEN-AR',
      description: 'مقابل الأرصدة الافتتاحية للعملاء',
      debit: 0,
      credit: customerOpeningTotal,
      isClosedPosted: true,
      userName: 'النظام المحاسبي',
    });
  }

  const supplierOpeningTotal =
    branchFilter === 'all' && !dateFrom && !dateTo && !openingVoucherCoversAp
      ? suppliers.reduce((sum, s) => sum + Math.max(0, getPartyOpeningAmount(s)), 0)
      : 0;

  if (supplierOpeningTotal > 0) {
    postLine({
      id: 'gl_open_sup_d',
      entryId: 'open_sup',
      createdAt: new Date(0).toISOString(),
      branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
      account: getSysAcc('capital'),
      sourceModule: 'opening',
      sourceLabel: 'أرصدة افتتاحية',
      referenceNo: 'OPEN-AP',
      description: 'مقابل الأرصدة الافتتاحية للموردين',
      debit: supplierOpeningTotal,
      credit: 0,
      isClosedPosted: true,
      userName: 'النظام المحاسبي',
    });
    postLine({
      id: 'gl_open_sup_c',
      entryId: 'open_sup',
      createdAt: new Date(0).toISOString(),
      branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
      account: getSysAcc('suppliers_ap'),
      sourceModule: 'opening',
      sourceLabel: 'أرصدة افتتاحية',
      referenceNo: 'OPEN-AP',
      description: 'الأرصدة الافتتاحية المستحقة للموردين',
      debit: 0,
      credit: supplierOpeningTotal,
      isClosedPosted: true,
      userName: 'النظام المحاسبي',
    });
  }

  let inventoryCostValue = 0;
  for (const prod of products) {
    if (prod.isStockable === false) continue;
    for (const v of prod.variants) {
      const qty =
        branchFilter === 'all'
          ? Object.values(v.stockByBranch).reduce((a, b) => a + b, 0)
          : v.stockByBranch[branchFilter] ?? 0;
      inventoryCostValue += qty * v.cost;
    }
  }
  inventoryCostValue = round(inventoryCostValue);

  const invSysAcc = getSysAcc('inventory');
  const invLedgerStats = accStats.get(invSysAcc.id) || { debit: 0, credit: 0 };
  const ledgerInventoryNet = invLedgerStats.debit - invLedgerStats.credit;
  const targetInventoryForMode =
    shiftClosingMode === 'closed_only' ? round(inventoryCostValue + openShiftUnpostedCogs) : inventoryCostValue;
  const baselineGap = !dateFrom && !dateTo ? round(targetInventoryForMode - ledgerInventoryNet) : 0;

  if (Math.abs(baselineGap) > 0.0001) {
    const absGap = Math.abs(baselineGap);
    if (baselineGap > 0) {
      postLine({
        id: 'gl_open_inv_d',
        entryId: 'open_inv',
        createdAt: new Date(0).toISOString(),
        branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
        account: invSysAcc,
        sourceModule: 'opening',
        sourceLabel: 'رصيد تأسيسي للمخزون',
        referenceNo: 'OPEN-INV',
        description: 'إثبات رصيد المخزون التأسيسي الأولي من دليل المنتجات',
        debit: absGap,
        credit: 0,
        isClosedPosted: true,
        userName: 'النظام المحاسبي',
      });
      postLine({
        id: 'gl_open_inv_c',
        entryId: 'open_inv',
        createdAt: new Date(0).toISOString(),
        branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
        account: getSysAcc('capital'),
        sourceModule: 'opening',
        sourceLabel: 'رصيد تأسيسي للمخزون',
        referenceNo: 'OPEN-INV',
        description: 'رأس مال المخزون التأسيسي الأولي',
        debit: 0,
        credit: absGap,
        isClosedPosted: true,
        userName: 'النظام المحاسبي',
      });
    } else {
      postLine({
        id: 'gl_open_inv_d',
        entryId: 'open_inv',
        createdAt: new Date(0).toISOString(),
        branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
        account: getSysAcc('capital'),
        sourceModule: 'opening',
        sourceLabel: 'تسوية مخزون تأسيسي',
        referenceNo: 'OPEN-INV',
        description: 'تسوية فارق المخزون التأسيسي الأولي',
        debit: absGap,
        credit: 0,
        isClosedPosted: true,
        userName: 'النظام المحاسبي',
      });
      postLine({
        id: 'gl_open_inv_c',
        entryId: 'open_inv',
        createdAt: new Date(0).toISOString(),
        branchId: branchFilter === 'all' ? branches[0]?.id || 'all' : branchFilter,
        account: invSysAcc,
        sourceModule: 'opening',
        sourceLabel: 'تسوية مخزون تأسيسي',
        referenceNo: 'OPEN-INV',
        description: 'تسوية فارق المخزون التأسيسي الأولي',
        debit: 0,
        credit: absGap,
        isClosedPosted: true,
        userName: 'النظام المحاسبي',
      });
    }
  }

  // =========================================================================
  // 6. COMPUTE HIERARCHICAL TREE, TRIAL BALANCE & CLOSING STATEMENTS
  // =========================================================================
  const buildNode = (acc: ChartAccountNode): AccountComputedNode => {
    const childAccounts = chartAccounts.filter((c) => c.parentId === acc.id);
    if (acc.accountKind === 'aggregate') {
      // Reporting-only consolidated ledger account: stays at 0 during hierarchical rollup to avoid double-counting.
      return {
        ...acc,
        debitTotal: 0,
        creditTotal: 0,
        balance: 0,
        debitBalance: 0,
        creditBalance: 0,
        children: [],
      };
    }
    if (!acc.isGroup && childAccounts.length === 0) {
      const st = accStats.get(acc.id) || { debit: 0, credit: 0 };
      const debitTotal = round(st.debit);
      const creditTotal = round(st.credit);
      const rawNet = round(debitTotal - creditTotal);
      const balance = acc.normalBalance === 'debit' ? rawNet : round(-rawNet);
      return {
        ...acc,
        debitTotal,
        creditTotal,
        balance,
        debitBalance: rawNet > 0 ? rawNet : 0,
        creditBalance: rawNet < 0 ? round(-rawNet) : 0,
        children: [],
      };
    }

    const children = childAccounts.map(buildNode);
    const own = accStats.get(acc.id) || { debit: 0, credit: 0 };
    const debitTotal = round(own.debit + children.reduce((s, c) => s + c.debitTotal, 0));
    const creditTotal = round(own.credit + children.reduce((s, c) => s + c.creditTotal, 0));
    const rawNet = round(debitTotal - creditTotal);
    const balance = acc.normalBalance === 'debit' ? rawNet : round(-rawNet);

    return {
      ...acc,
      debitTotal,
      creditTotal,
      balance,
      debitBalance: rawNet > 0 ? rawNet : 0,
      creditBalance: rawNet < 0 ? round(-rawNet) : 0,
      children,
    };
  };

  const chartTree = chartAccounts.filter((a) => !a.parentId).map(buildNode);

  const flattenTree = (nodes: AccountComputedNode[]): AccountComputedNode[] => {
    const out: AccountComputedNode[] = [];
    for (const n of nodes) {
      out.push(n);
      if (n.children.length > 0) {
        out.push(...flattenTree(n.children));
      }
    }
    return out;
  };
  const accountList = flattenTree(chartTree);
  const computedById = new Map(accountList.map((n) => [n.id, n]));

  // Populate read-only consolidated balances for aggregate accounts after tree rollups finish.
  for (const agg of accountList) {
    if (agg.accountKind !== 'aggregate') continue;
    const leafIds = new Set<string>();
    const collectLeaves = (node: AccountComputedNode) => {
      if (node.accountKind === 'aggregate') return;
      if (!node.isGroup && node.children.length === 0) {
        leafIds.add(node.id);
        return;
      }
      node.children.forEach(collectLeaves);
    };
    for (const targetId of agg.aggregateAccountIds || []) {
      const targetNode = computedById.get(targetId);
      if (targetNode) collectLeaves(targetNode);
    }
    let aggDebit = 0;
    let aggCredit = 0;
    for (const lid of leafIds) {
      const leaf = computedById.get(lid);
      if (!leaf) continue;
      aggDebit += leaf.debitTotal;
      aggCredit += leaf.creditTotal;
    }
    agg.debitTotal = round(aggDebit);
    agg.creditTotal = round(aggCredit);
    const rawNet = round(agg.debitTotal - agg.creditTotal);
    agg.balance = agg.normalBalance === 'debit' ? rawNet : round(-rawNet);
    agg.debitBalance = rawNet > 0 ? rawNet : 0;
    agg.creditBalance = rawNet < 0 ? round(-rawNet) : 0;
  }

  const getComputedSys = (key: SystemAccountKey): AccountComputedNode => {
    const base = getSysAcc(key);
    return computedById.get(base.id)!;
  };

  const trialBalanceRows: TrialBalanceRow[] = accountList
    .filter((a) => !a.isGroup && a.accountKind !== 'aggregate')
    .map((a) => ({
      accountId: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
      normalBalance: a.normalBalance,
      debitTotal: a.debitTotal,
      creditTotal: a.creditTotal,
      debitBalance: a.debitBalance,
      creditBalance: a.creditBalance,
    }));

  const tbTotalDebit = round(trialBalanceRows.reduce((s, r) => s + r.debitTotal, 0));
  const tbTotalCredit = round(trialBalanceRows.reduce((s, r) => s + r.creditTotal, 0));
  const tbTotalDebitBalance = round(trialBalanceRows.reduce((s, r) => s + r.debitBalance, 0));
  const tbTotalCreditBalance = round(trialBalanceRows.reduce((s, r) => s + r.creditBalance, 0));

  // Trading Account (حساب المتاجرة — صافي المشتريات مفصل بالكامل)
  const tbSalesRevenue = getComputedSys('sales_revenue').balance;
  const tbSalesReturns = getComputedSys('sales_returns').balance;
  const tbSalesDiscounts = getComputedSys('sales_discounts').balance;
  const tbNetSales = round(tbSalesRevenue - tbSalesReturns - tbSalesDiscounts);

  const tbGrossPurchases = getComputedSys('gross_purchases').balance;
  const tbPurchaseExpenses = getComputedSys('purchase_expenses').balance;
  const tbPurchaseReturns = getComputedSys('purchase_returns').balance;
  const tbEarnedDiscount = getComputedSys('earned_discount').balance;
  const tbNetPurchases = round(tbGrossPurchases + tbPurchaseExpenses - tbPurchaseReturns - tbEarnedDiscount);
  const tbInventoryCostChange = getComputedSys('cogs').balance;

  const customCosts = accountList
    .filter((a) => !a.isGroup && a.accountKind !== 'aggregate' && !a.systemKey && a.type === 'cost' && Math.abs(a.balance) > 0.0001)
    .map((a) => ({
      accountId: a.id,
      code: a.code,
      name: a.name,
      amount: a.normalBalance === 'debit' ? a.balance : -a.balance,
    }));
  const tbTotalCogs = round(
    tbNetPurchases + tbInventoryCostChange + customCosts.reduce((s, c) => s + c.amount, 0)
  );
  const tbGrossProfit = round(tbNetSales - tbTotalCogs);

  // Profit & Loss Account (حساب الأرباح والخسائر — المصروفات مفصولة عن التكاليف)
  const otherRevAcc = getComputedSys('other_revenue');
  const deliveryRevAcc = getComputedSys('delivery_revenue');
  const invSurplusAcc = getComputedSys('inventory_surplus');
  const cashVarGainAcc = getComputedSys('cash_variance_gain');
  const shiftExpAcc = getComputedSys('shift_expenses');
  const payrollAcc = getComputedSys('payroll_expenses');
  const salesRepCommAcc = getComputedSys('sales_rep_commissions');
  const rentAcc = getComputedSys('rent_utilities');
  const opExpAcc = getComputedSys('operating_expenses');
  const wasteAcc = getComputedSys('waste_loss');
  const invDeficitAcc = getComputedSys('inventory_deficit');
  const cashVarLossAcc = getComputedSys('cash_variance_loss');

  const customExpenses = accountList
    .filter((a) => !a.isGroup && a.accountKind !== 'aggregate' && !a.systemKey && a.type === 'expense' && Math.abs(a.balance) > 0.0001)
    .map((a) => ({ accountId: a.id, code: a.code, name: a.name, amount: a.balance }));
  const customRevenues = accountList
    .filter((a) => !a.isGroup && a.accountKind !== 'aggregate' && !a.systemKey && a.type === 'revenue' && Math.abs(a.balance) > 0.0001)
    .reduce((s, a) => s + a.balance, 0);

  const plOtherRev = round(otherRevAcc.balance + customRevenues);
  const plDeliveryRev = round(deliveryRevAcc.balance);
  const plInvSurplus = invSurplusAcc.balance;
  const plCashVarGain = cashVarGainAcc.balance;
  const plTotalCredits = round(tbGrossProfit + plOtherRev + plDeliveryRev + plInvSurplus + plCashVarGain);

  const plShiftExp = shiftExpAcc.balance;
  const plPayroll = payrollAcc.balance;
  const plSalesRepCommissions = salesRepCommAcc.balance;
  const plRent = rentAcc.balance;
  const plOpExp = opExpAcc.balance;
  const plWaste = wasteAcc.balance;
  const plInvDeficit = invDeficitAcc.balance;
  const plCashVarLoss = cashVarLossAcc.balance;
  const plCustomExpSum = customExpenses.reduce((s, e) => s + e.amount, 0);
  const plTotalDebits = round(
    plShiftExp + plPayroll + plSalesRepCommissions + plRent + plOpExp + plWaste + plInvDeficit + plCashVarLoss + plCustomExpSum
  );
  const plNetProfit = round(plTotalCredits - plTotalDebits);

  // Balance Sheet (أصول ثابتة + أصول متداولة | خصوم ثابتة + خصوم متداولة + حقوق ملكية)
  const fixedEquipBal = getComputedSys('fixed_equipment').balance;
  const fixedFurnBal = getComputedSys('fixed_furniture').balance;

  const cashMainBal = getComputedSys('cash_main').balance;
  const cashUnderCollectionBal = getComputedSys('cash_under_collection').balance;
  const pettyCashBal = getComputedSys('petty_cash').balance;
  const bankMainBal = getComputedSys('bank_main').balance;
  const arRaw = getComputedSys('customers_ar').balance;
  const inventoryBal = getComputedSys('inventory').balance;
  const vatInputBal = getComputedSys('vat_input').balance;

  const longTermLoansBal = getComputedSys('long_term_loans').balance;
  const longTermProvBal = getComputedSys('long_term_provisions').balance;
  const apRaw = getComputedSys('suppliers_ap').balance;
  const vatBal = getComputedSys('vat_payable').balance;
  const commissionsPayableBal = getComputedSys('sales_rep_commissions_payable').balance;

  const capitalBal = getComputedSys('capital').balance;
  const shiftFloatBal = getComputedSys('shift_float').balance;
  const drawingsBal = getComputedSys('owner_drawings').balance;
  const retainedBal = getComputedSys('retained_earnings').balance;

  const customFixedAssets = accountList
    .filter(
      (a) =>
        !a.isGroup &&
        a.accountKind !== 'aggregate' &&
        !a.systemKey &&
        a.type === 'asset' &&
        inferSubGroup(a) === 'fixed_asset' &&
        Math.abs(a.balance) > 0.0001
    )
    .map((a) => ({ accountId: a.id, code: a.code, name: a.name, amount: a.balance }));

  const customCurrentAssets = accountList
    .filter(
      (a) =>
        !a.isGroup &&
        a.accountKind !== 'aggregate' &&
        !a.systemKey &&
        a.type === 'asset' &&
        inferSubGroup(a) !== 'fixed_asset' &&
        Math.abs(a.balance) > 0.0001
    )
    .map((a) => ({ accountId: a.id, code: a.code, name: a.name, amount: a.balance }));

  const customFixedLiabilities = accountList
    .filter(
      (a) =>
        !a.isGroup &&
        a.accountKind !== 'aggregate' &&
        !a.systemKey &&
        a.type === 'liability' &&
        inferSubGroup(a) === 'fixed_liability' &&
        Math.abs(a.balance) > 0.0001
    )
    .map((a) => ({ accountId: a.id, code: a.code, name: a.name, amount: a.balance }));

  const customCurrentLiabilities = accountList
    .filter(
      (a) =>
        !a.isGroup &&
        a.accountKind !== 'aggregate' &&
        !a.systemKey &&
        a.type === 'liability' &&
        inferSubGroup(a) !== 'fixed_liability' &&
        Math.abs(a.balance) > 0.0001
    )
    .map((a) => ({ accountId: a.id, code: a.code, name: a.name, amount: a.balance }));

  const customEquity = accountList
    .filter((a) => !a.isGroup && a.accountKind !== 'aggregate' && !a.systemKey && a.type === 'equity' && Math.abs(a.balance) > 0.0001)
    .map((a) => ({
      accountId: a.id,
      code: a.code,
      name: a.name,
      amount: a.normalBalance === 'credit' ? a.balance : -a.balance,
    }));

  const customersReceivable = arRaw >= 0 ? arRaw : 0;
  const customerAdvances = arRaw < 0 ? round(-arRaw) : 0;
  const suppliersPayable = apRaw >= 0 ? apRaw : 0;
  const supplierAdvances = apRaw < 0 ? round(-apRaw) : 0;

  const totalFixedAssets = round(
    fixedEquipBal + fixedFurnBal + customFixedAssets.reduce((s, a) => s + a.amount, 0)
  );
  const totalCurrentAssets = round(
    cashMainBal +
      cashUnderCollectionBal +
      pettyCashBal +
      bankMainBal +
      customersReceivable +
      inventoryBal +
      vatInputBal +
      supplierAdvances +
      customCurrentAssets.reduce((s, a) => s + a.amount, 0)
  );
  const totalAssets = round(totalFixedAssets + totalCurrentAssets);

  const totalFixedLiabilities = round(
    longTermLoansBal + longTermProvBal + customFixedLiabilities.reduce((s, l) => s + l.amount, 0)
  );
  const totalCurrentLiabilities = round(
    suppliersPayable + vatBal + commissionsPayableBal + customerAdvances + customCurrentLiabilities.reduce((s, l) => s + l.amount, 0)
  );
  const totalLiabilities = round(totalFixedLiabilities + totalCurrentLiabilities);

  const totalEquity = round(
    capitalBal +
      shiftFloatBal +
      retainedBal +
      plNetProfit -
      drawingsBal +
      customEquity.reduce((s, e) => s + e.amount, 0)
  );
  const totalLiabilitiesAndEquity = round(totalLiabilities + totalEquity);
  const bsDifference = round(totalAssets - totalLiabilitiesAndEquity);

  // Analytical Sub-Ledgers
  const analyticalCustomers: AnalyticalAccounts['customers'] = customers.map((c) => {
    const op = branchFilter === 'all' ? getPartyOpeningAmount(c) : 0;
    const cs = round(customerCreditSalesMap.get(c.id) || 0);
    const rec = round(customerReceiptsMap.get(c.id) || 0);
    return {
      customerId: c.id,
      customerName: c.name,
      phone: c.phone,
      creditSales: round(op + cs),
      receipts: rec,
      netReceivable: round(op + cs - rec),
    };
  });

  const analyticalSuppliers: AnalyticalAccounts['suppliers'] = suppliers.map((sup) => {
    const op = branchFilter === 'all' ? getPartyOpeningAmount(sup) : 0;
    const netPur = round(supplierNetPurchasesMap.get(sup.id) || 0);
    const paidPur = round(supplierPaidOnPurMap.get(sup.id) || 0);
    const vPay = round(supplierVoucherPaymentsMap.get(sup.id) || 0);
    const vRef = round(supplierVoucherRefundsMap.get(sup.id) || 0);
    return {
      supplierId: sup.id,
      supplierName: sup.name,
      phone: sup.phone,
      openingBalance: round(op),
      netPurchases: netPur,
      paidOnPurchases: paidPur,
      voucherPayments: vPay,
      voucherRefunds: vRef,
      netPayable: round(op + (netPur - paidPur) - vPay + vRef),
    };
  });

  const scopedBranchesForAnalytical =
    branchFilter === 'all' ? branches : branches.filter((b) => b.id === branchFilter);
  const analyticalBranches: AnalyticalAccounts['branches'] = scopedBranchesForAnalytical.map((b) => {
    const st = branchStatsMap.get(b.id) || {
      closedShiftCount: 0,
      openShiftCount: 0,
      netSales: 0,
      cogs: 0,
      expenses: 0,
      wasteAndAdj: 0,
    };
    const invVal = products.reduce(
      (sum, p) =>
        p.isStockable !== false && p.branchIds.includes(b.id)
          ? sum + p.variants.reduce((vs, vr) => vs + (vr.stockByBranch[b.id] ?? 0) * vr.cost, 0)
          : sum,
      0
    );
    const gp = round(st.netSales - st.cogs);
    return {
      branchId: b.id,
      branchName: b.name,
      branchCode: b.code,
      closedShiftCount: st.closedShiftCount,
      openShiftCount: st.openShiftCount,
      netSales: round(st.netSales),
      cogs: round(st.cogs),
      grossProfit: gp,
      expenses: round(st.expenses),
      wasteAndAdj: round(st.wasteAndAdj),
      netProfit: round(gp - st.expenses + st.wasteAndAdj),
      inventoryCostValue: round(invVal),
    };
  });

  // Per-warehouse analytical valuation & movement summary
  const scopedWarehousesForAnalytical =
    branchFilter === 'all' ? warehouses : warehouses.filter((w) => w.branchId === branchFilter);
  const analyticalWarehouses: AnalyticalAccounts['warehouses'] = scopedWarehousesForAnalytical.map((wh) => {
    const branchObj = branches.find((b) => b.id === wh.branchId);
    const matchesWh = (rowBranchId: string, rowWhId?: string) => {
      if (rowWhId) return rowWhId === wh.id;
      if (rowBranchId !== wh.branchId) return false;
      return wh.isDefault;
    };
    let totalUnits = 0;
    let invCostVal = 0;
    let invRetailVal = 0;
    let lowStockCount = 0;
    products.forEach((p) => {
      p.variants.forEach((vr) => {
        const qty = getVariantWarehouseStock(vr, wh.id, wh.branchId, warehouses);
        totalUnits += qty;
        invCostVal += qty * vr.cost;
        invRetailVal += qty * vr.price;
        const assignedToWh =
          (Array.isArray(p.warehouseIds) && p.warehouseIds.includes(wh.id)) ||
          (!p.warehouseIds?.length && p.branchIds.includes(wh.branchId) && wh.isDefault);
        if (assignedToWh && qty <= vr.lowStockThreshold) {
          lowStockCount += 1;
        }
      });
    });

    let openingCost = 0;
    let adjustmentCost = 0;
    let wasteCost = 0;
    let transfersInCost = 0;
    let transfersOutCost = 0;

    warehouseInvoices.forEach((w) => {
      if (dateFrom && w.createdAt.slice(0, 10) < dateFrom) return;
      if (dateTo && w.createdAt.slice(0, 10) > dateTo) return;
      const absImpact = Math.abs(w.totalCostImpact);
      if (w.type === 'transfer') {
        if (matchesWh(w.branchId, w.warehouseId)) transfersOutCost += absImpact;
        if (w.targetBranchId && matchesWh(w.targetBranchId, w.targetWarehouseId)) transfersInCost += absImpact;
      } else if (matchesWh(w.branchId, w.warehouseId)) {
        if (w.type === 'opening_balance') openingCost += w.totalCostImpact;
        else if (w.type === 'stock_adjustment') adjustmentCost += w.totalCostImpact;
        else if (w.type === 'waste') wasteCost += absImpact;
      }
    });

    let netPurchasesWh = 0;
    purchases.forEach((p) => {
      if (dateFrom && p.createdAt.slice(0, 10) < dateFrom) return;
      if (dateTo && p.createdAt.slice(0, 10) > dateTo) return;
      if (!matchesWh(p.branchId, p.warehouseId)) return;
      netPurchasesWh += p.type === 'purchase' ? p.totalAmount : -p.totalAmount;
    });

    let salesCogsWh = 0;
    invoices.forEach((inv) => {
      if (inv.status !== 'completed') return;
      if (dateFrom && inv.createdAt.slice(0, 10) < dateFrom) return;
      if (dateTo && inv.createdAt.slice(0, 10) > dateTo) return;
      if (!matchesWh(inv.branchId, inv.warehouseId)) return;
      const invCost = inv.items.reduce((s, it) => s + it.qty * it.cost, 0);
      salesCogsWh += inv.type === 'sale' ? invCost : -invCost;
    });

    return {
      warehouseId: wh.id,
      warehouseName: wh.name,
      warehouseCode: wh.code,
      branchId: wh.branchId,
      branchName: branchObj?.name || '',
      type: wh.type,
      isDefault: wh.isDefault,
      active: wh.active,
      totalUnits: round(totalUnits),
      inventoryCostValue: round(invCostVal),
      inventoryRetailValue: round(invRetailVal),
      openingCost: round(openingCost),
      netPurchases: round(netPurchasesWh),
      salesCogs: round(salesCogsWh),
      adjustmentCost: round(adjustmentCost),
      wasteCost: round(wasteCost),
      transfersInCost: round(transfersInCost),
      transfersOutCost: round(transfersOutCost),
      lowStockCount,
    };
  });

  // =========================================================================
  // 7. SALES REPS ANALYTICAL LEDGER & INVOICE × REP CROSS-MATRIX
  // =========================================================================
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const repById = new Map(salesReps.map((r) => [r.id, r]));
  const invoiceByNumber = new Map(invoices.map((i) => [i.invoiceNumber, i]));
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const installmentInvoiceIds = new Set(
    installmentPlans.filter((p) => p.status !== 'cancelled').map((p) => p.invoiceId)
  );
  const installmentPlanByInvoiceId = new Map(
    installmentPlans.filter((p) => p.status !== 'cancelled').map((p) => [p.invoiceId, p])
  );
  const variantFixedCommMap = new Map<string, number>();
  products.forEach((p) => {
    p.variants.forEach((v) => {
      variantFixedCommMap.set(`${p.id}::${v.id}`, Math.max(0, Number(v.salesRepCommission) || 0));
    });
  });

  const isInstallmentInvoice = (inv: Invoice): boolean =>
    Boolean(inv.isInstallment || inv.installmentPlanId || installmentInvoiceIds.has(inv.id));

  const calcInvoiceFixedCommission = (inv: Invoice): number => {
    let sum = 0;
    for (const it of inv.items || []) {
      const unitComm =
        it.salesRepCommission !== undefined
          ? Math.max(0, Number(it.salesRepCommission) || 0)
          : variantFixedCommMap.get(`${it.productId}::${it.variantId}`) ?? 0;
      sum += unitComm * Math.max(0, Number(it.qty) || 0);
    }
    if (sum === 0) {
      const plan = installmentPlanByInvoiceId.get(inv.id);
      if (plan?.productFixedCommissionTotal) {
        return Math.max(0, Number(plan.productFixedCommissionTotal) || 0);
      }
    }
    return round(sum);
  };

  interface RepAcc {
    salesRepId: string;
    fallbackName?: string;
    invoiceCount: number;
    returnCount: number;
    cashSales: number;
    creditSales: number;
    underCollectionSales: number;
    grossSales: number;
    returnsTotal: number;
    receiptsCollected: number;
    creditCollections: number;
    underCollectionReceipts: number;
    otherReceipts: number;
    installmentGrossSales: number;
    installmentReturnsTotal: number;
    installmentCashSales: number;
    installmentProductFixedCommission: number;
    installmentCollectionsAmount: number;
  }
  const repMap = new Map<string, RepAcc>();
  const ensureRepAcc = (repId: string, fallbackName?: string): RepAcc => {
    const existing = repMap.get(repId);
    if (existing) {
      if (!existing.fallbackName && fallbackName) existing.fallbackName = fallbackName;
      return existing;
    }
    const init: RepAcc = {
      salesRepId: repId,
      fallbackName,
      invoiceCount: 0,
      returnCount: 0,
      cashSales: 0,
      creditSales: 0,
      underCollectionSales: 0,
      grossSales: 0,
      returnsTotal: 0,
      receiptsCollected: 0,
      creditCollections: 0,
      underCollectionReceipts: 0,
      otherReceipts: 0,
      installmentGrossSales: 0,
      installmentReturnsTotal: 0,
      installmentCashSales: 0,
      installmentProductFixedCommission: 0,
      installmentCollectionsAmount: 0,
    };
    repMap.set(repId, init);
    return init;
  };

  salesReps.forEach((r) => {
    if (branchFilter === 'all' || r.branchId === branchFilter) {
      ensureRepAcc(r.id, r.name);
    }
  });

  interface MatrixAcc {
    salesRepId: string;
    salesRepName: string;
    customerId: string;
    customerName: string;
    customerAccountNumber?: string;
    customerPhone: string;
    invoiceCount: number;
    cashSales: number;
    creditSales: number;
    underCollectionSales: number;
    returnsTotal: number;
    netSales: number;
    receiptsCollected: number;
  }
  const matrixMap = new Map<string, MatrixAcc>();
  const ensureMatrix = (repId: string, custId: string, fallbackRepName?: string): MatrixAcc => {
    const key = `${repId}::${custId}`;
    const existing = matrixMap.get(key);
    if (existing) return existing;
    const cust = customerById.get(custId);
    const rep = repById.get(repId);
    const created: MatrixAcc = {
      salesRepId: repId,
      salesRepName: rep?.name || fallbackRepName || (repId === 'unassigned' ? 'مبيعات مباشرة بدون مندوب' : repId),
      customerId: custId,
      customerName: cust?.name || (custId === 'walkin' ? 'عميل نقدي عابر' : custId),
      customerAccountNumber: cust?.accountNumber,
      customerPhone: cust?.phone || '',
      invoiceCount: 0,
      cashSales: 0,
      creditSales: 0,
      underCollectionSales: 0,
      returnsTotal: 0,
      netSales: 0,
      receiptsCollected: 0,
    };
    matrixMap.set(key, created);
    return created;
  };

  const detectInvoiceCat = (inv: Invoice): 'cash' | 'credit' | 'cash_under_collection' => {
    if (inv.invoiceCategory) return inv.invoiceCategory;
    if (inv.payments.some((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'under_collection')) {
      return 'cash_under_collection';
    }
    if (inv.payments.some((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'credit')) {
      return 'credit';
    }
    return 'cash';
  };

  invoices
    .filter((inv) => inv.status === 'completed' && inFilter(inv.branchId, inv.createdAt))
    .forEach((inv) => {
      const cust = inv.customerId ? customerById.get(inv.customerId) : undefined;
      const repId = inv.salesRepId || cust?.salesRepId || 'unassigned';
      const fallbackRepName = inv.salesRepName || cust?.salesRepName;
      const custId = inv.customerId || 'walkin';
      const cat = detectInvoiceCat(inv);
      const isSale = inv.type === 'sale';
      const sign = isSale ? 1 : -1;

      const repAcc = ensureRepAcc(repId, fallbackRepName);
      const mAcc = ensureMatrix(repId, custId, fallbackRepName);

      const isInstInv = isInstallmentInvoice(inv);
      const fixedComm = isInstInv ? calcInvoiceFixedCommission(inv) : 0;

      if (isSale) {
        repAcc.invoiceCount += 1;
        repAcc.grossSales += inv.netTotal;
        mAcc.invoiceCount += 1;
        mAcc.netSales += inv.netTotal;
        if (isInstInv) {
          repAcc.installmentGrossSales += inv.netTotal;
          repAcc.installmentProductFixedCommission += fixedComm;
        }
      } else {
        repAcc.returnCount += 1;
        repAcc.returnsTotal += inv.netTotal;
        mAcc.returnsTotal += inv.netTotal;
        mAcc.netSales -= inv.netTotal;
        if (isInstInv) {
          repAcc.installmentReturnsTotal += inv.netTotal;
          repAcc.installmentProductFixedCommission -= fixedComm;
        }
      }

      if (cat === 'credit') {
        repAcc.creditSales += sign * inv.netTotal;
        mAcc.creditSales += sign * inv.netTotal;
      } else if (cat === 'cash_under_collection') {
        repAcc.underCollectionSales += sign * inv.netTotal;
        mAcc.underCollectionSales += sign * inv.netTotal;
      } else {
        repAcc.cashSales += sign * inv.netTotal;
        mAcc.cashSales += sign * inv.netTotal;
        if (isInstInv) {
          repAcc.installmentCashSales += sign * inv.netTotal;
        }
      }
    });

  accountingVouchers
    .filter((v) => v.type === 'receipt' && v.status !== 'draft' && v.status !== 'voided' && inFilter(v.branchId, v.createdAt))
    .forEach((v) => {
      const linkedInv =
        (v.linkedInvoiceId ? invoiceById.get(v.linkedInvoiceId) : undefined) ||
        (v.referenceNo ? invoiceByNumber.get(v.referenceNo) : undefined);
      const cust = v.partyType === 'customer' && v.partyId ? customerById.get(v.partyId) : undefined;
      const repId = v.salesRepId || linkedInv?.salesRepId || cust?.salesRepId || 'unassigned';
      const fallbackRepName = v.salesRepName || linkedInv?.salesRepName || cust?.salesRepName;
      const repAcc = ensureRepAcc(repId, fallbackRepName);
      repAcc.receiptsCollected += v.amount;

      const linkedCat = linkedInv ? detectInvoiceCat(linkedInv) : null;
      const fromLbl = `${v.fromAccount || ''} ${v.category || ''}`;
      const isInstallmentReceipt =
        v.category === 'تحصيل قسط فاتورة' ||
        (Boolean(linkedInv && isInstallmentInvoice(linkedInv)) && fromLbl.includes('قسط'));

      if (isInstallmentReceipt) {
        repAcc.installmentCollectionsAmount += v.amount;
      }

      if (
        linkedCat === 'cash_under_collection' ||
        v.fromAccountId === 'coa_110103' ||
        fromLbl.includes('120103') ||
        fromLbl.includes('تحت التحصيل')
      ) {
        repAcc.underCollectionReceipts += v.amount;
      } else if (
        linkedCat === 'credit' ||
        v.partyType === 'customer' ||
        v.fromAccountId === 'coa_110301' ||
        fromLbl.includes('120301') ||
        fromLbl.includes('العملاء') ||
        fromLbl.includes('آجل')
      ) {
        repAcc.creditCollections += v.amount;
      } else {
        repAcc.otherReceipts += v.amount;
      }

      if (v.partyType === 'customer' || linkedInv?.customerId) {
        const custId = v.partyId || linkedInv?.customerId || 'walkin';
        const mAcc = ensureMatrix(repId, custId, fallbackRepName);
        mAcc.receiptsCollected += v.amount;
      }
    });

  const schemeById = new Map(salesRepCommissionSchemes.map((s) => [s.id, s]));

  const analyticalSalesReps: AnalyticalAccounts['salesReps'] = Array.from(repMap.values())
    .filter(
      (r) =>
        r.salesRepId !== 'unassigned' ||
        r.invoiceCount > 0 ||
        r.returnCount > 0 ||
        r.receiptsCollected > 0
    )
    .map((acc) => {
      const rep = repById.get(acc.salesRepId);
      const netSales = round(acc.grossSales - acc.returnsTotal);
      const creditOut = Math.max(
        0,
        round(acc.creditSales + acc.underCollectionSales - (acc.creditCollections + acc.underCollectionReceipts))
      );
      const commRate = rep?.commissionRate ?? 0;
      const scheme = rep?.commissionSchemeId ? schemeById.get(rep.commissionSchemeId) : undefined;
      const instFixedComm = Math.max(0, round(acc.installmentProductFixedCommission));
      const instCollections = Math.max(0, round(acc.installmentCollectionsAmount));
      const instCollRate = Math.max(0, Number(rep?.installmentCollectionCommissionRate) || 0);
      const instCollComm = round((instCollections * instCollRate) / 100);
      // Prevent double counting: whenever installment commissions apply for this rep,
      // exclude installment invoices and installment receipt vouchers from the regular scheme/fallback base.
      const excludeInstallmentsFromRegular = instFixedComm > 0 || instCollRate > 0;
      const regularNetSales = excludeInstallmentsFromRegular
        ? Math.max(0, round(netSales - (acc.installmentGrossSales - acc.installmentReturnsTotal)))
        : netSales;
      const regularCashSales = excludeInstallmentsFromRegular
        ? Math.max(0, round(acc.cashSales - acc.installmentCashSales))
        : acc.cashSales;
      const regularCreditCollections = excludeInstallmentsFromRegular
        ? Math.max(0, round(acc.creditCollections - instCollections))
        : acc.creditCollections;
      const regularReceiptsCollected = excludeInstallmentsFromRegular
        ? Math.max(0, round(acc.receiptsCollected - instCollections))
        : acc.receiptsCollected;
      const breakdown = calculateSalesRepCommission({
        rep,
        scheme,
        netSales: regularNetSales,
        cashSales: regularCashSales,
        creditCollections: regularCreditCollections,
        underCollectionReceipts: acc.underCollectionReceipts,
        otherReceipts: acc.otherReceipts,
        receiptsCollected: regularReceiptsCollected,
        decimals,
      });
      const totalCommissionEstimate = round(
        breakdown.totalCommission + instFixedComm + instCollComm
      );
      const customerCount = customers.filter((c) => c.salesRepId === acc.salesRepId).length;
      return {
        salesRepId: acc.salesRepId,
        code: rep?.code || 'DIRECT',
        name: rep?.name || acc.fallbackName || (acc.salesRepId === 'unassigned' ? 'مبيعات مباشرة بدون مندوب' : acc.salesRepId),
        nameEn: rep?.nameEn || (rep ? undefined : 'Direct Sales'),
        phone: rep?.phone || '',
        branchId: rep?.branchId || (branchFilter === 'all' ? branches[0]?.id || '' : branchFilter),
        commissionRate: commRate,
        commissionSchemeId: rep?.commissionSchemeId,
        commissionSchemeName: breakdown.schemeName,
        matchedTierLabel: breakdown.matchedTierLabel,
        collectionBase: breakdown.collectionBase,
        collectionItems: breakdown.collectionItems,
        includeCashInSalesCommission: breakdown.includeCashInSalesCommission,
        salesCommissionBase: breakdown.salesCommissionBase,
        creditCollections: round(acc.creditCollections),
        underCollectionReceipts: round(acc.underCollectionReceipts),
        otherReceipts: round(acc.otherReceipts),
        salesCommissionRate: breakdown.salesRate,
        collectionCommissionRate: breakdown.collectionRate,
        fixedBonusAmount: breakdown.fixedBonus,
        salesCommissionEstimate: breakdown.salesCommission,
        collectionCommissionEstimate: breakdown.collectionCommission,
        installmentProductFixedCommission: instFixedComm,
        installmentCollectionsAmount: instCollections,
        installmentCollectionCommissionRate: instCollRate,
        installmentCollectionCommissionEstimate: instCollComm,
        active: rep ? rep.active : true,
        customerCount,
        invoiceCount: acc.invoiceCount,
        returnCount: acc.returnCount,
        cashSales: round(acc.cashSales),
        creditSales: round(acc.creditSales),
        underCollectionSales: round(acc.underCollectionSales),
        grossSales: round(acc.grossSales),
        returnsTotal: round(acc.returnsTotal),
        netSales,
        receiptsCollected: round(acc.receiptsCollected),
        creditOutstanding: creditOut,
        commissionEstimate: totalCommissionEstimate,
      };
    })
    .sort((a, b) => b.netSales - a.netSales);

  const repCustomerMatrix: AnalyticalAccounts['repCustomerMatrix'] = Array.from(matrixMap.values())
    .map((m) => ({
      salesRepId: m.salesRepId,
      salesRepName: m.salesRepName,
      customerId: m.customerId,
      customerName: m.customerName,
      customerAccountNumber: m.customerAccountNumber,
      customerPhone: m.customerPhone,
      invoiceCount: m.invoiceCount,
      cashSales: round(m.cashSales),
      creditSales: round(m.creditSales),
      underCollectionSales: round(m.underCollectionSales),
      returnsTotal: round(m.returnsTotal),
      netSales: round(m.netSales),
      receiptsCollected: round(m.receiptsCollected),
      outstandingBalance: round(m.creditSales + m.underCollectionSales - m.receiptsCollected),
    }))
    .sort((a, b) => b.netSales - a.netSales);

  ledger.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  generalLedgerLines.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const totalLiquidity = round(cashMainBal + bankMainBal);

  return {
    shiftClosingMode,
    pendingOpenShifts: {
      count: pendingOpenShifts.count,
      totalSalesNet: round(pendingOpenShifts.totalSalesNet),
      totalExpenses: round(pendingOpenShifts.totalExpenses),
      cashIn: round(pendingOpenShifts.cashIn),
      bankIn: round(pendingOpenShifts.bankIn),
      creditIn: round(pendingOpenShifts.creditIn),
      underCollectionIn: round(pendingOpenShifts.underCollectionIn),
    },
    cashBalance: cashMainBal,
    cashUnderCollection: cashUnderCollectionBal,
    bankBalance: bankMainBal,
    totalLiquidity,
    customerReceivables: customersReceivable,
    supplierPayables: suppliersPayable,
    inventoryCostValue: inventoryBal,
    grossSales: round(grossSales),
    salesDiscounts: round(salesDiscounts),
    salesReturns: round(salesReturns),
    netSales: tbNetSales,
    salesTax: round(salesTax),
    cogs: tbTotalCogs,
    grossProfit: tbGrossProfit,
    posCashIn: round(posCashIn),
    posBankIn: round(posBankIn),
    posCreditSales: round(posCreditSales),
    posUnderCollectionSales: round(posUnderCollectionSales),
    purchaseCashOut: round(purchaseCashOut),
    shiftExpensesOut: round(shiftExpensesOut),
    receiptTotal: round(receiptTotal),
    receiptCashIn: round(receiptCashIn),
    receiptBankIn: round(receiptBankIn),
    otherRevenueReceipts: round(otherRevenueReceipts),
    paymentTotal: round(paymentTotal),
    paymentCashOut: round(paymentCashOut),
    paymentBankOut: round(paymentBankOut),
    paymentOperatingExpenses: round(paymentOperatingExpenses),
    supplierPaymentsViaVouchers: round(supplierPaymentsViaVouchers),
    ownerDrawings: round(ownerDrawings),
    journalTotal: round(journalTotal),
    journalCount,
    openingInventoryCost: round(openingInventoryCost),
    warehouseAdjustmentNet: round(warehouseAdjustmentNet),
    warehouseWasteLoss: round(warehouseWasteLoss),
    netProfit: plNetProfit,
    totalAssetsEstimate: totalAssets,
    netEquityEstimate: totalEquity,
    ledger,
    chartAccounts,
    chartTree,
    accountList,
    generalLedgerLines,
    trialBalance: {
      rows: trialBalanceRows,
      totalDebit: tbTotalDebit,
      totalCredit: tbTotalCredit,
      totalDebitBalance: tbTotalDebitBalance,
      totalCreditBalance: tbTotalCreditBalance,
      isBalanced: Math.abs(tbTotalDebit - tbTotalCredit) < 0.05,
    },
    closingStatements: {
      trading: {
        salesRevenue: tbSalesRevenue,
        salesReturns: tbSalesReturns,
        salesDiscounts: tbSalesDiscounts,
        netSales: tbNetSales,
        grossPurchases: tbGrossPurchases,
        purchaseExpenses: tbPurchaseExpenses,
        purchaseReturns: tbPurchaseReturns,
        earnedDiscount: tbEarnedDiscount,
        netPurchases: tbNetPurchases,
        inventoryCostChange: tbInventoryCostChange,
        customCosts,
        cogs: tbTotalCogs,
        grossProfit: tbGrossProfit,
      },
      profitAndLoss: {
        grossProfit: tbGrossProfit,
        otherRevenue: plOtherRev,
        deliveryRevenue: plDeliveryRev,
        inventorySurplus: plInvSurplus,
        cashVarianceGain: plCashVarGain,
        totalCredits: plTotalCredits,
        shiftExpenses: plShiftExp,
        payrollExpenses: plPayroll,
        salesRepCommissions: plSalesRepCommissions,
        rentUtilities: plRent,
        operatingExpenses: plOpExp,
        wasteLoss: plWaste,
        inventoryDeficit: plInvDeficit,
        cashVarianceLoss: plCashVarLoss,
        customExpenses,
        totalDebits: plTotalDebits,
        netProfit: plNetProfit,
      },
      balanceSheet: {
        assets: {
          fixedAssets: {
            fixedEquipment: fixedEquipBal,
            fixedFurniture: fixedFurnBal,
            customFixedAssets,
            totalFixedAssets,
          },
          currentAssets: {
            cashMain: cashMainBal,
            cashUnderCollection: cashUnderCollectionBal,
            pettyCash: pettyCashBal,
            bankMain: bankMainBal,
            customersReceivable,
            inventory: inventoryBal,
            vatInput: vatInputBal,
            supplierAdvances,
            customCurrentAssets,
            totalCurrentAssets,
          },
          totalAssets,
        },
        liabilities: {
          fixedLiabilities: {
            longTermLoans: longTermLoansBal,
            longTermProvisions: longTermProvBal,
            customFixedLiabilities,
            totalFixedLiabilities,
          },
          currentLiabilities: {
            suppliersPayable,
            vatPayable: vatBal,
            salesRepCommissionsPayable: commissionsPayableBal,
            customerAdvances,
            customCurrentLiabilities,
            totalCurrentLiabilities,
          },
          equity: {
            capitalAndOpening: capitalBal,
            shiftOpeningFloats: shiftFloatBal,
            retainedEarnings: retainedBal,
            netProfit: plNetProfit,
            ownerDrawings: drawingsBal,
            customEquity,
            totalEquity,
          },
          totalLiabilities,
          totalLiabilitiesAndEquity,
        },
        isBalanced: Math.abs(bsDifference) < 0.05,
        difference: bsDifference,
      },
    },
    analytical: {
      customers: analyticalCustomers,
      suppliers: analyticalSuppliers,
      branches: analyticalBranches,
      warehouses: analyticalWarehouses,
      shifts: analyticalShifts,
      categoriesBreakdown: Array.from(categoryBreakdownMap.values()).map((c) => ({
        ...c,
        amount: round(c.amount),
      })),
      salesReps: analyticalSalesReps,
      repCustomerMatrix,
    },
  };
}
