export type RoleKey =
  | 'super_admin'
  | 'tenant_admin'
  | 'branch_manager'
  | 'cashier'
  | 'warehouse'
  | 'sales_rep'
  | 'driver';

export type PermissionKey =
  | 'dashboard.view'
  | 'pos.sell'
  | 'pos.return'
  | 'pos.discount'
  | 'pos.price_override'
  | 'pos.hold'
  | 'pos.scale'
  | 'pos.print_format_switch'
  | 'shift.open'
  | 'shift.close'
  | 'shift.view_all'
  | 'invoice.view'
  | 'invoice.view_all'
  | 'invoice.edit'
  | 'invoice.delete'
  | 'warehouse.view'
  | 'warehouse.stock_card'
  | 'warehouse.opening'
  | 'warehouse.adjustment'
  | 'warehouse.waste'
  | 'warehouse.transfer'
  | 'warehouse.manage'
  | 'warehouse.delete'
  | 'accounting.view'
  | 'accounting.coa_manage'
  | 'accounting.closing_reports'
  | 'accounting.analytical'
  | 'accounting.receipt'
  | 'accounting.payment'
  | 'accounting.journal'
  | 'accounting.delete'
  | 'catalog.manage'
  | 'catalog.commission_edit'
  | 'catalog.delete'
  | 'customers.view'
  | 'customers.manage'
  | 'customers.opening_balance'
  | 'customers.delete'
  | 'suppliers.view'
  | 'suppliers.manage'
  | 'suppliers.opening_balance'
  | 'suppliers.delete'
  | 'purchases.manage'
  | 'purchases.delete'
  | 'expenses.manage'
  | 'expenses.delete'
  | 'reports.view'
  | 'reports.financial'
  | 'reports.sales'
  | 'reports.inventory'
  | 'reports.warehouse'
  | 'reports.export_csv'
  | 'labels.design'
  | 'labels.print'
  | 'notifications.view'
  | 'notifications.manage'
  | 'api.manage'
  | 'users.manage'
  | 'settings.manage'
  | 'settings.company'
  | 'settings.invoicing'
  | 'settings.print_templates'
  | 'settings.payments'
  | 'settings.hosting'
  | 'settings.security'
  | 'sales_reps.view'
  | 'sales_reps.view_own'
  | 'sales_reps.manage'
  | 'sales_reps.commissions'
  | 'sales_reps.commissions_view'
  | 'store.view'
  | 'store.manage'
  | 'store.orders'
  | 'store.offers'
  | 'store.delivery'
  | 'store.reports'
  | 'store.settings'
  | 'pos.online_orders'
  | 'installments.view'
  | 'installments.create'
  | 'installments.collect'
  | 'installments.bulk_collect'
  | 'installments.edit'
  | 'installments.cancel'
  | 'installments.reports'
  | 'installments.manage'
  | 'quotations.view'
  | 'quotations.manage'
  | 'loyalty.view'
  | 'loyalty.manage'
  | 'analytics.view'
  | 'audit_log.view'
  | 'drivers.view'
  | 'drivers.manage'
  | 'drivers.settle'
  | 'drivers.reports'
  | 'driver.portal'
  | 'tenant.super_admin';

export interface RoleTemplate {
  id: string;
  name: string;
  description: string;
  roleKey?: RoleKey;
  permissions: PermissionKey[];
  isSystem?: boolean;
}

export type IsolationMode = 'shared_db' | 'separate_db';

export type InvoiceSystemMode = 'thermal_only' | 'multi_invoice';
export type InvoicePrintFormat = 'thermal' | 'a4';
export type InvoicePaperSize = 'a4' | 'letter';
export type DefaultInvoicePaperOption = 'thermal' | 'a4' | 'letter';
export type InvoicePrintModeOption = 'thermal' | 'a4' | 'letter' | 'dot_matrix';
export type SheetPrintModeOption = 'a4' | 'letter' | 'dot_matrix';

export interface PrintPreferences {
  cash: InvoicePrintModeOption;
  credit: SheetPrintModeOption;
  cash_collection: SheetPrintModeOption;
  marginsMm: PrintPageMargins;
}
export type InvoiceNumberingType =
  | 'cash'
  | 'credit'
  | 'cash_collection'
  | 'return'
  | 'purchase'
  | 'purchase_return';

export interface InvoiceNumberingRule {
  start: string;
  prefix: string;
  suffix: string;
  padding: number;
}

export interface InvoiceNumberSequenceRecord {
  lastNumber: string;
  updatedAt: string;
}

export type PrinterDeviceType = 'thermal' | 'a4' | 'letter' | 'dot_matrix';

export interface PrinterConfigEntry {
  id: string;
  name: string;
  type: PrinterDeviceType;
  paperSize?: InvoicePaperSize;
  portOrIp?: string;
  isDefault?: boolean;
}

export interface PrintPageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export type InvoiceCategory = 'cash' | 'credit' | 'cash_under_collection';
export type InvoiceCollectionStatus = 'collected' | 'pending' | 'partial';
export type InvoicePrintTemplateKey =
  | 'cash_thermal'
  | 'cash_a4'
  | 'credit_a4'
  | 'cash_under_collection_a4'
  | 'return_a4';

export type InvoiceFontFamily = 'cairo' | 'tajawal' | 'tahoma' | 'system';

export interface InvoiceTypographySettings {
  fontFamily?: InvoiceFontFamily;
  headerFontSize?: number;
  titleFontSize?: number;
  metaFontSize?: number;
  tableHeaderFontSize?: number;
  tableBodyFontSize?: number;
  tableCellPaddingY?: number;
  tableBoldItems?: boolean;
  totalsFontSize?: number;
  footerFontSize?: number;
}

export interface InvoicePrintTemplateDesign {
  templateKey: InvoicePrintTemplateKey;
  title: string;
  subtitle: string;
  paperType: InvoicePrintFormat;
  accentColor: string;
  headerLayout: 'centered' | 'split';
  fontScale?: 'compact' | 'normal' | 'large';
  tableDensity?: 'compact' | 'comfortable';
  typography?: InvoiceTypographySettings;
  useCustomMargins?: boolean;
  customMargins?: PrintPageMargins;
  showLogo: boolean;
  showBranchInfo: boolean;
  showWarehouseInfo?: boolean;
  showTaxNumber: boolean;
  showCommercialReg: boolean;
  showEnglishFields?: boolean;
  showCustomerCard: boolean;
  showCustomerPhone?: boolean;
  showCustomerBalance?: boolean;
  showSalesRep?: boolean;
  showCashierName?: boolean;
  showDeliveryInfo?: boolean;
  showDueDate: boolean;
  showCollectionBanner: boolean;
  showLineNumberColumn?: boolean;
  showBarcodeColumn: boolean;
  showUnitColumn: boolean;
  showUnitPriceColumn?: boolean;
  showEnglishNameColumn?: boolean;
  showDiscountColumn: boolean;
  showTaxBreakdown?: boolean;
  showTafqeet?: boolean;
  showPaymentsBreakdown: boolean;
  showInvoiceNotes?: boolean;
  showSignatures: boolean;
  signatureCount?: 2 | 3;
  signatureRightLabel: string;
  signatureCenterLabel?: string;
  signatureLeftLabel: string;
  showRecipientLine?: boolean;
  showQrCode: boolean;
  showBarcodeFooter: boolean;
  watermarkText: string;
  headerNote: string;
  termsText: string;
  footerText: string;
}

export type InvoicePrintTemplatesMap = Record<InvoicePrintTemplateKey, InvoicePrintTemplateDesign>;

export interface TenantSettings {
  currency: string;
  decimals: 2 | 3;
  taxEnabled?: boolean;
  taxRate: number;
  accountingPeriodLockDate?: string;
  fiscalArchives?: FiscalYearArchiveMeta[];
  fiscalYearStartMonth?: number;
  bankStatementClosingBalance?: number;
  bankReconciledLineIds?: string[];
  receiptWidth: '80mm' | '58mm';
  defaultPrintFormat?: InvoicePrintFormat;
  paperSize?: InvoicePaperSize;
  defaultInvoicePaper?: DefaultInvoicePaperOption;
  invoicePrintCopies?: number;
  invoicePrintLogo?: boolean;
  invoiceNumbering?: Partial<Record<InvoiceNumberingType, Partial<InvoiceNumberingRule>>>;
  printers?: Record<string, PrinterConfigEntry>;
  activePrinterId?: string;
  printMargins?: PrintPageMargins;
  printPreferences?: PrintPreferences;
  invoiceSystemMode?: InvoiceSystemMode;
  invoicePrintTemplates?: Partial<Record<InvoicePrintTemplateKey, InvoicePrintTemplateDesign>>;
  receiptHeader: string;
  receiptFooter: string;
  customerStatementFooter?: string;
  printerConnection: 'qz_tray' | 'webusb' | 'ip_9100' | 'browser';
  printerIp: string;
  printerPort: number;
  lowStockDefaultThreshold: number;
  expenseAlertThreshold: number;
  pendingSyncAlertMinutes: number;
  offlineShiftAllowed: boolean;
  allowNegativeStock?: boolean;
  offlineSingleInvoiceNumber?: boolean;
  /** P9-B: Enables variant-level multi-unit definitions across ProductForm, POS, Purchases, Barcode & Reports (default false). */
  enableMultiUnit?: boolean;
  expenseCategories?: string[];
  scaleBarcodePrefixes?: string[];
  logoDataUrl?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyAddress?: string;
  companyNameEn?: string;
  companyAddressEn?: string;
  companyExtraAr?: string;
  companyExtraEn?: string;
  companyTaxNumber?: string;
  companyCommercialReg?: string;
  chartOfAccounts?: ChartAccountNode[];
  salesRepCommissionSchemes?: SalesRepCommissionScheme[];
  minMarginPercent?: number;
  loyaltyEnabled?: boolean;
  loyaltyPointsPerCurrency?: number;
  loyaltyRedeemValuePerPoint?: number;
  installmentsEnabled?: boolean;
  defaultFeaturesAutoEnabledV1?: boolean;
  autoBackupSchedule?: 'off' | 'daily' | 'weekly';
  lastAutoBackupAt?: string;
  deliveryHierarchy?: DeliveryHierarchyConfig;
  uiTheme?: UiThemeConfig;
  posFavoriteVariantIdsByBranch?: Record<string, string[]>;
  posShowQuickShortcuts?: boolean;
  pwaInstallPromptEnabled?: boolean;
}

export type UiThemeStyle = 'ios27_glass' | 'sharp_erp';
export type UiSidebarStyle = 'glass' | 'light' | 'dark' | 'brand';
export type UiDensity = 'compact' | 'balanced' | 'comfortable';
export type UiRadiusScale = 'sharp' | 'balanced' | 'rounded';
export type UiGlassStrength = 'subtle' | 'medium' | 'strong';
export type UiColorMode = 'light' | 'dark' | 'system';
export type UiFontFamily =
  | 'ibm_plex'
  | 'alexandria'
  | 'readex_pro'
  | 'cairo'
  | 'tajawal'
  | 'almarai'
  | 'rubik'
  | 'noto_sans_arabic'
  | 'changa';

export interface UiThemeConfig {
  style: UiThemeStyle;
  primaryHex: string;
  sidebarStyle: UiSidebarStyle;
  density: UiDensity;
  radiusScale: UiRadiusScale;
  glassStrength: UiGlassStrength;
  colorMode: UiColorMode;
  fontFamily: UiFontFamily;
}

export interface DeliveryGovernorate {
  id: string;
  name: string;
}

export interface DeliveryDistrict {
  id: string;
  governorateId: string;
  name: string;
}

export interface DeliveryHierarchyConfig {
  governorates: DeliveryGovernorate[];
  districts: DeliveryDistrict[];
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  domain: string;
  plan: 'starter' | 'growth' | 'enterprise';
  status: 'active' | 'suspended';
  isolationMode: IsolationMode;
  subscriptionEndsAt: string;
  vapidPublicKey: string;
  vapidPrivateKeyMasked: string;
  logoSvgColor: string;
  settings: TenantSettings;
  createdAt: string;
}

export interface Branch {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  phone: string;
  address: string;
  printerIp: string;
  defaultLabelTemplateId?: string;
  active: boolean;
  showInStore?: boolean;
}

export type WarehouseType = 'main' | 'pos' | 'sub' | 'transit';

export interface Warehouse {
  id: string;
  tenantId: string;
  branchId: string;
  code: string;
  name: string;
  nameEn?: string;
  type: WarehouseType;
  isDefault: boolean;
  address?: string;
  keeperName?: string;
  phone?: string;
  active: boolean;
  createdAt: string;
}

export type UserAuthMode = 'pin' | 'password' | 'both';

export interface User {
  id: string;
  tenantId: string;
  branchId: string; // 'all' for tenant-wide admins
  name: string;
  email: string;
  role: RoleKey;
  customPermissions?: PermissionKey[];
  salesRepId?: string;
  authMode?: UserAuthMode;
  pinCode: string;
  hasPin?: boolean;
  password?: string;
  hasPassword?: boolean;
  active: boolean;
}

export interface Category {
  id: string;
  tenantId: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
}

export interface Unit {
  id: string;
  tenantId: string;
  name: string;
  shortName: string;
}

export interface VariantUnit {
  id: string;
  variantId: string;
  unitId: string;
  conversionFactor: number; // How many of this unit equal 1 base unit (base = 1)
  priceOverride?: number | null; // Optional explicit price overriding variant.price / conversionFactor
  barcode?: string | null; // Unique within variant
  isBase: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface ProductVariant {
  id: string; // Immutable independent UID so deleting a variant never affects sibling barcodes
  sku: string;
  barcode: string;
  pluCode?: string; // 5-digit PLU for electronic scale barcodes (e.g., 00101)
  isWeighable?: boolean;
  name: string; // e.g., "1 لتر" or "عبوة 500 جم"
  unitId: string;
  cost: number;
  price: number;
  stockByBranch: Record<string, number>;
  stockByWarehouse?: Record<string, number>;
  lowStockThreshold: number;
  salesRepCommission?: number; // Fixed commission amount paid to sales rep per unit sold (installments)
  showInStore?: boolean;
  isFeatured?: boolean;
  /** P9-B: Optional variant-level units (only read/written when settings.enableMultiUnit=true). */
  variantUnits?: VariantUnit[];
}

export interface Product {
  id: string;
  tenantId: string;
  categoryId: string;
  name: string;
  nameEn?: string;
  imageUrl?: string; // Primary image (mirrors imageUrls[0] when present): compressed data URL, static asset, https URL, or empty
  imageUrls?: string[]; // Up to 5 product images (data URLs / paths); imageUrls[0] is primary
  description?: string;
  branchIds: string[]; // Branches where this product appears
  warehouseIds?: string[]; // Warehouses where this product is stocked/available
  showInStore?: boolean; // Appears in /store storefront
  storeBranchIds?: string[]; // Specific branches where it appears in /store (defaults to branchIds)
  isFeatured?: boolean;
  /** P9-B: Product-level stock tracking flag (default true). Inherited by all variants. */
  isStockable?: boolean;
  active: boolean;
  createdAt?: string;
  variants: ProductVariant[];
}

export interface PaymentMethod {
  id: string;
  tenantId: string;
  name: string;
  type: 'cash' | 'card' | 'knet' | 'credit';
  active: boolean;
  sortOrder: number;
}

export type CommissionCollectionBasis = 'all_collected' | 'vouchers_only' | 'custom';

export type CommissionCollectionItem =
  | 'cash_invoices'
  | 'credit_collections'
  | 'under_collection_receipts'
  | 'other_receipt_vouchers';

export interface SalesRepCommissionTier {
  id: string;
  label?: string;
  salesFrom: number;
  salesTo: number | null;
  salesCommissionRate?: number;
  collectionCommissionRate?: number;
  fixedAmount?: number;
}

export interface SalesRepCommissionScheme {
  id: string;
  tenantId: string;
  name: string;
  nameEn?: string;
  description?: string;
  collectionBasis?: CommissionCollectionBasis;
  collectionItems?: CommissionCollectionItem[];
  /** Whether cash invoices are included in sales commission calculation (defaults to true for backward compatibility). */
  includeCashInSalesCommission?: boolean;
  tiers: SalesRepCommissionTier[];
  active: boolean;
  createdAt: string;
}

export interface SalesRep {
  id: string;
  tenantId: string;
  branchId: string;
  code: string;
  name: string;
  nameEn?: string;
  phone: string;
  commissionRate?: number;
  installmentCollectionCommissionRate?: number; // % earned on monthly collected installments
  commissionSchemeId?: string;
  governorate?: string;
  district?: string;
  village?: string;
  deliveryZoneId?: string;
  active: boolean;
  createdAt: string;
}

export type OpeningBalanceMode = 'fixed' | 'installments';

export interface OpeningBalanceInstallmentRow {
  number: number;
  amount: number;
  dueDate: string;
  notes?: string;
}

export interface Customer {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
  accountNumber?: string;
  governorate?: string;
  district?: string;
  village?: string;
  deliveryZoneId?: string;
  address?: string;
  salesRepId?: string;
  salesRepName?: string;
  loyaltyPoints: number;
  totalSpent: number;
  openingBalance?: number;
  openingBalanceMode?: OpeningBalanceMode;
  openingBalanceDate?: string;
  openingBalanceInstallments?: OpeningBalanceInstallmentRow[];
  isSystemCash?: boolean;
  createdAt: string;
}

export interface ShiftEvent {
  id: string;
  type: 'opened' | 'sale' | 'return' | 'expense' | 'closed';
  description: string;
  amount: number;
  createdAt: string;
}

export interface Shift {
  id: string;
  tenantId: string;
  branchId: string;
  userId: string;
  userName: string;
  status: 'open' | 'closed';
  openingCash: number;
  closingCash: number | null;
  expectedCash: number;
  totalSales: number;
  totalReturns: number;
  totalExpenses: number;
  invoiceCount: number;
  openedAt: string;
  closedAt: string | null;
  createdOffline?: boolean;
  events: ShiftEvent[];
}

export interface InvoiceItem {
  productId: string;
  variantId: string;
  productName: string;
  productNameEn?: string;
  variantName: string;
  unitId?: string;
  variantUnitId?: string;
  unitName: string;
  conversionFactor?: number;
  qtyBase?: number; // Entered qty converted to base unit (qty / conversionFactor)
  barcode: string;
  qty: number;
  unitPrice: number;
  cost: number;
  isStockable?: boolean; // Snapshot of product.isStockable at sale time (default true)
  salesRepCommission?: number; // Snapshot of fixed per-unit sales rep commission at sale time
  lineTotal: number;
  batchId?: string;
  batchNumber?: string;
  serialIds?: string[];
  serialNumbers?: string[];
}

export interface InvoicePayment {
  paymentMethodId: string;
  methodName: string;
  amount: number;
}

export interface Invoice {
  id: string;
  uuid: string;
  tenantId: string;
  branchId: string;
  warehouseId?: string;
  warehouseName?: string;
  shiftId: string;
  userId: string;
  userName: string;
  customerId: string | null;
  customerName: string | null;
  salesRepId?: string | null;
  salesRepName?: string | null;
  invoiceNumber: string;
  offlineInvoiceNumber?: string;
  type: 'sale' | 'return';
  invoiceCategory?: InvoiceCategory;
  printFormat?: InvoicePrintFormat;
  collectionStatus?: InvoiceCollectionStatus;
  collectedAmount?: number;
  collectedAt?: string;
  collectionVoucherId?: string;
  dueDate?: string;
  invoiceNotes?: string;
  invoiceNotesEn?: string;
  parentInvoiceId?: string;
  parentInvoiceNumber?: string;
  invoiceDate?: string;
  status: 'completed' | 'held' | 'voided';
  subtotal: number;
  discount: number;
  tax: number;
  netTotal: number;
  items: InvoiceItem[];
  payments: InvoicePayment[];
  isOnlineOrder?: boolean;
  isInstallment?: boolean;
  installmentPlanId?: string;
  onlineOrderId?: string;
  onlineOrderNumber?: string;
  onlinePaymentStatus?: StorePaymentStatus;
  onlinePaymentMethod?: string;
  driverCustodyPending?: boolean;
  deliveryFee?: number;
  deliveryDriverName?: string;
  deliveryZoneId?: string;
  deliveryZoneName?: string;
  deliveryAccountId?: string;
  couponCode?: string;
  createdOffline: boolean;
  syncStatus: 'synced' | 'pending' | 'failed' | 'conflict';
  deviceId: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
  taxNumber: string;
  openingBalance: number;
  openingBalanceMode?: OpeningBalanceMode;
  openingBalanceDate?: string;
  openingBalanceInstallments?: OpeningBalanceInstallmentRow[];
}

export interface PurchaseInvoice {
  id: string;
  tenantId: string;
  branchId: string;
  warehouseId?: string;
  warehouseName?: string;
  supplierId: string;
  supplierName: string;
  referenceNo: string;
  supplierInvoiceNo?: string;
  type: 'purchase' | 'purchase_return';
  invoiceDate?: string;
  paymentMethodName?: string;
  notes?: string;
  totalAmount: number;
  paidAmount: number;
  items: {
    productId: string;
    variantId: string;
    productName: string;
    variantName: string;
    unitId?: string;
    variantUnitId?: string;
    unitName?: string;
    conversionFactor?: number;
    qtyBase?: number;
    qty: number;
    unitCost: number;
    lineTotal: number;
  }[];
  createdAt: string;
  userId?: string;
  userName: string;
}

export type WarehouseInvoiceType = 'opening_balance' | 'stock_adjustment' | 'waste' | 'transfer';

export interface WarehouseInvoiceItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  unitName?: string;
  barcode?: string;
  sku?: string;
  previousQty: number;
  qty: number;
  newQty: number;
  unitCost: number;
  lineTotal: number;
  reason?: string;
}

export interface WarehouseInvoice {
  id: string;
  tenantId: string;
  branchId: string;
  warehouseId?: string;
  warehouseName?: string;
  targetBranchId?: string;
  targetWarehouseId?: string;
  targetWarehouseName?: string;
  referenceNo: string;
  type: WarehouseInvoiceType;
  voucherDate?: string;
  notes: string;
  totalCostImpact: number;
  items: WarehouseInvoiceItem[];
  userId: string;
  userName: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  tenantId: string;
  branchId: string;
  shiftId: string;
  userId: string;
  userName: string;
  category: string;
  description: string;
  amount: number;
  createdAt: string;
}

export type AccountingVoucherType = 'receipt' | 'payment' | 'journal' | 'opening';

export interface FiscalYearArchiveMeta {
  id: string;
  tenantId: string;
  fiscalYearLabel: string;
  closedUpToDate: string;
  newYearStartDate: string;
  createdAt: string;
  createdByName: string;
  openingVoucherNumber: string;
  fileName: string;
  lastEditedAt?: string;
  lastEditedByName?: string;
  counts: {
    invoices: number;
    shifts: number;
    purchases: number;
    expenses: number;
    warehouseInvoices: number;
    vouchers: number;
    quotations?: number;
    loyaltyTxs?: number;
    driverSettlements?: number;
    installmentPlansArchived?: number;
    installmentPlansCarried?: number;
    purchaseOrdersArchived?: number;
    purchaseOrdersCarried?: number;
    storeOrdersArchived?: number;
    storeOrdersCarried?: number;
    batchesArchived?: number;
    batchesCarried?: number;
    serialsArchived?: number;
    serialsCarried?: number;
    productsCount?: number;
    warehousesCount?: number;
    customersCount?: number;
    suppliersCount?: number;
  };
  totals: {
    netSales: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    netProfit: number;
    totalAssets: number;
    totalLiabilities: number;
    totalEquity: number;
  };
}
export type AccountingChannel = 'cash' | 'bank';
export type AccountingPartyType = 'customer' | 'supplier' | 'employee' | 'owner' | 'other';

export type AccountCategoryType = 'asset' | 'liability' | 'equity' | 'revenue' | 'cost' | 'expense';
export type AccountNormalBalance = 'debit' | 'credit';

export type SystemAccountKey =
  | 'fixed_equipment'
  | 'fixed_furniture'
  | 'cash_main'
  | 'cash_under_collection'
  | 'petty_cash'
  | 'bank_main'
  | 'customers_ar'
  | 'inventory'
  | 'long_term_loans'
  | 'long_term_provisions'
  | 'suppliers_ap'
  | 'vat_payable'
  | 'capital'
  | 'shift_float'
  | 'owner_drawings'
  | 'retained_earnings'
  | 'sales_revenue'
  | 'sales_returns'
  | 'sales_discounts'
  | 'other_revenue'
  | 'delivery_revenue'
  | 'inventory_surplus'
  | 'cash_variance_gain'
  | 'gross_purchases'
  | 'purchase_expenses'
  | 'purchase_returns'
  | 'earned_discount'
  | 'cogs'
  | 'shift_expenses'
  | 'payroll_expenses'
  | 'sales_rep_commissions'
  | 'sales_rep_commissions_payable'
  | 'vat_input'
  | 'rent_utilities'
  | 'operating_expenses'
  | 'waste_loss'
  | 'inventory_deficit'
  | 'cash_variance_loss';

export interface ChartAccountNode {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  level: 1 | 2 | 3 | 4;
  type: AccountCategoryType;
  normalBalance: AccountNormalBalance;
  subGroup?: 'fixed_asset' | 'current_asset' | 'fixed_liability' | 'current_liability' | 'equity';
  isGroup: boolean;
  systemKey?: SystemAccountKey;
  closingSection?: 'trading' | 'profit_loss' | 'balance_sheet';
  isSystem?: boolean;
  active: boolean;
  nameEn?: string;
  notes?: string;
  branchId?: string;
  accountKind?: 'normal' | 'closing' | 'group' | 'aggregate';
  aggregateAccountIds?: string[];
  securityLevel?: 'low' | 'medium' | 'high';
  defaultCurrency?: string;
  maxLimit?: number;
  maxLimitSide?: 'none' | 'debit' | 'credit';
  requireCostCenter?: boolean;
  accountSide?: 'both' | 'debit' | 'credit';
}

export interface AccountingVoucherLine {
  accountId: string;
  accountCode?: string;
  accountName: string;
  debit: number;
  credit: number;
  memo?: string;
}

export type AccountingVoucherStatus = 'draft' | 'posted' | 'voided';

export interface AccountingVoucher {
  id: string;
  tenantId: string;
  branchId: string;
  voucherNumber: string;
  type: AccountingVoucherType;
  channel: AccountingChannel;
  status?: AccountingVoucherStatus;
  fromAccountId?: string;
  toAccountId?: string;
  fromAccount: string;
  toAccount: string;
  category: string;
  partyType?: AccountingPartyType;
  partyId?: string;
  partyName?: string;
  salesRepId?: string;
  salesRepName?: string;
  amount: number;
  lines?: AccountingVoucherLine[];
  reversedVoucherId?: string;
  voidReason?: string;
  voidedAt?: string;
  voidedBy?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  referenceNo?: string;
  linkedInvoiceId?: string;
  notes: string;
  userId: string;
  userName: string;
  createdAt: string;
}

export type BarcodeFormat =
  | 'CODE128'
  | 'CODE39'
  | 'EAN13'
  | 'EAN8'
  | 'UPC'
  | 'QR'
  | 'DATAMATRIX'
  | 'GS1_128';

export type LabelElementType =
  | 'fixed_text'
  | 'dynamic_field'
  | 'barcode'
  | 'qr'
  | 'line'
  | 'rect'
  | 'logo';

export type DynamicFieldKey =
  | 'product_name'
  | 'variant_name'
  | 'price'
  | 'barcode'
  | 'category'
  | 'sku'
  | 'branch_name'
  | 'tenant_name'
  | 'unit_name'
  | 'unit_price'
  | 'unit_barcode';

export interface LabelElement {
  id: string;
  type: LabelElementType;
  label: string;
  text?: string;
  dynamicField?: DynamicFieldKey;
  barcodeFormat?: BarcodeFormat;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  fontFamily: 'Cairo' | 'Tajawal' | 'IBM Plex Mono' | 'Arial';
  fontSizePt: number;
  fontWeight: 'normal' | 'bold';
  color: string;
  align: 'right' | 'center' | 'left';
  rotation: 0 | 90 | 180 | 270;
}

export interface LabelTemplate {
  id: string;
  tenantId: string;
  name: string;
  widthMm: number;
  heightMm: number;
  columns: number;
  rows: number;
  gapXMm: number;
  gapYMm: number;
  dpi: 203 | 300;
  isDefault: boolean;
  branchId: string | 'all';
  categoryId: string | 'all';
  elements: LabelElement[];
  updatedAt?: string;
}

export interface PrintJob {
  id: string;
  tenantId: string;
  branchId: string;
  userName: string;
  templateName: string;
  language: 'ZPL' | 'EPL' | 'TSPL' | 'ESC_POS' | 'BARTENDER_CSV';
  transport: 'QZ_TRAY' | 'WEBUSB' | 'IP_9100' | 'BROWSER';
  totalLabels: number;
  unitId?: string;
  unitIds?: string[];
  summary: string;
  createdAt: string;
}

export type NotificationEventType =
  | 'shift.opened'
  | 'shift.closed'
  | 'sync.failed'
  | 'sync.pending_overdue'
  | 'stock.low'
  | 'warehouse.transfer'
  | 'invoice.return'
  | 'invoice.credit'
  | 'voucher.created'
  | 'purchase.created'
  | 'expense.threshold'
  | 'security.alert'
  | 'login.failed'
  | 'store.new_order'
  | 'app.update';

export interface PushRule {
  event: NotificationEventType;
  label: string;
  enabled: boolean;
  roles: RoleKey[];
}

export interface PushSubscriptionRecord {
  id: string;
  tenantId: string;
  userId: string;
  userName: string;
  branchId: string;
  deviceName: string;
  endpointMasked: string;
  active: boolean;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  tenantId: string;
  branchId: string | 'all';
  type: NotificationEventType;
  title: string;
  body: string;
  deepLinkView: string;
  read: boolean;
  createdAt: string;
}

export interface ApiKeyRecord {
  id: string;
  tenantId: string;
  name: string;
  prefix: string;
  tokenPreview: string;
  keyHash?: string;
  scopes: string[];
  rateLimitPerMin?: number;
  lastUsedAt: string | null;
  active?: boolean;
  revoked: boolean;
  revokedAt?: string | null;
  createdAt: string;
}

export interface WebhookRecord {
  id: string;
  tenantId: string;
  url: string;
  events: string[];
  secretMasked: string;
  active: boolean;
  lastStatus: number | null;
}

export interface SyncQueueItem {
  id?: number;
  uuid: string;
  tenantId: string;
  entityType: 'invoice' | 'shift' | 'expense' | 'state_patch';
  payload: unknown;
  deviceId: string;
  createdAt: string;
  status: 'pending' | 'syncing' | 'failed' | 'conflict' | 'synced';
  attempts: number;
  lastError?: string;
}

export interface ConflictRecord {
  id: string;
  tenantId: string;
  uuid: string;
  entityType: 'invoice' | 'shift' | 'state_patch' | 'stock';
  reason: string;
  localSummary: string;
  serverResolution: string;
  resolved: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  userId: string;
  userName: string;
  action: string;
  entity: string;
  details: string;
  createdAt: string;
}

// =============================================================================
// E-COMMERCE ONLINE STORE (/store) TYPES
// =============================================================================

export type StoreOrderStatus =
  | 'new'
  | 'accepted'
  | 'preparing'
  | 'out_for_delivery'
  | 'completed'
  | 'cancelled';

export type StorePaymentStatus = 'pending' | 'paid' | 'cod';
export type StorePaymentMethodKey = 'cod' | 'card_on_delivery' | 'knet' | 'bank_transfer';

export interface StoreSocialLink {
  enabled: boolean;
  url: string;
}

export interface StoreSocialLinks {
  facebook: StoreSocialLink;
  tiktok: StoreSocialLink;
  snapchat: StoreSocialLink;
  instagram: StoreSocialLink;
  x?: StoreSocialLink;
  youtube?: StoreSocialLink;
  website?: StoreSocialLink;
}

export interface StoreSettings {
  enabled: boolean;
  storeTitle?: string;
  contactPhone: string;
  whatsappNumber: string;
  contactEmail?: string;
  welcomeTitle?: string;
  welcomeSubtitle?: string;
  allowGuestCheckout: boolean;
  allowDelivery: boolean;
  allowPickup: boolean;
  hideOutOfStockProducts?: boolean;
  minOrderAmount: number;
  freeDeliveryThreshold: number;
  cartDiscountPercent: number;
  cartDiscountMinSubtotal: number;
  soundAlertEnabled: boolean;
  customAlertSoundDataUrl?: string;
  customAlertSoundName?: string;
  footerNote?: string;
  instagramUrl?: string;
  twitterUrl?: string;
  socialLinks?: StoreSocialLinks;
  enabledPaymentMethodIds?: string[];
  invoiceNumbering?: Partial<Record<InvoiceNumberingType, Partial<InvoiceNumberingRule>>>;
  defaultInvoicePaper?: DefaultInvoicePaperOption;
  invoicePrintCopies?: number;
  invoicePrintLogo?: boolean;
  printPreferences?: PrintPreferences;
  printers?: Record<string, PrinterConfigEntry>;
  activePrinterId?: string;
  paymentMethods: {
    cod: boolean;
    cardOnDelivery: boolean;
    knet: boolean;
    bankTransfer: boolean;
  };
}

export interface StoreSlide {
  id: string;
  tenantId: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaTarget: 'offers' | 'bestsellers' | 'recent' | 'catalog';
  imageUrl: string;
  active: boolean;
  sortOrder: number;
}

export interface StoreComboItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  qty: number;
  unitPrice: number;
}

export interface StoreOffer {
  id: string;
  tenantId: string;
  type: 'discount' | 'combo';
  title: string;
  description: string;
  imageUrl?: string;
  discountType?: 'percent' | 'fixed';
  discountValue?: number;
  productIds?: string[];
  categoryId?: string;
  comboItems?: StoreComboItem[];
  comboPrice?: number;
  branchIds: string[]; // empty or ['all'] means all branches
  startsAt?: string;
  endsAt?: string;
  showInStore: boolean;
  showInPos: boolean;
  active: boolean;
  createdAt: string;
}

export interface StoreCoupon {
  id: string;
  tenantId: string;
  code: string;
  title: string;
  discountType: 'percent' | 'fixed';
  value: number;
  minOrderAmount: number;
  maxDiscountAmount?: number;
  maxUses?: number;
  usedCount: number;
  startsAt?: string;
  endsAt?: string;
  active: boolean;
  createdAt: string;
}

export interface StoreDeliveryZone {
  id: string;
  tenantId: string;
  branchId: string;
  code?: string;
  governorateId?: string;
  governorate?: string;
  districtId?: string;
  district?: string;
  village?: string;
  name: string;
  fee: number;
  estimatedMinutes: number;
  minOrderAmount?: number;
  freeDeliveryThreshold?: number;
  accountId?: string;
  accountCode?: string;
  accountName?: string;
  active: boolean;
  updatedAt?: string;
}

export interface StoreDriver {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  phone: string;
  vehicleInfo?: string;
  /** Independent login user account (role: 'driver') linked to this driver card */
  userId?: string;
  /** Base commission earned per completed order */
  commissionPerOrder?: number;
  /** Daily completed order count threshold required to earn dailyBonusAmount */
  dailyTargetOrders?: number;
  /** Bonus paid for each day where completed orders >= dailyTargetOrders */
  dailyBonusAmount?: number;
  /** Monthly completed order count threshold required to earn monthlyBonusAmount */
  monthlyTargetOrders?: number;
  /** Bonus paid for each month where completed orders >= monthlyTargetOrders */
  monthlyBonusAmount?: number;
  notes?: string;
  active: boolean;
  totalDelivered: number;
  createdAt: string;
}

export interface DriverSettlement {
  id: string;
  tenantId: string;
  branchId: string;
  driverId: string;
  driverName: string;
  shiftId: string;
  cashierUserId: string;
  cashierUserName: string;
  orderIds: string[];
  orderCount: number;
  totalOrderValue: number;
  cashCollected: number;
  electronicCollected: number;
  settledAmount: number;
  notes?: string;
  settledAt: string;
}

export interface StoreCustomerAddress {
  id: string;
  label: string;
  governorate?: string;
  district?: string;
  village?: string;
  address: string;
  zoneId?: string;
  notes?: string;
  isDefault?: boolean;
}

export interface StoreCustomerAccount {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
  email?: string;
  governorate?: string;
  district?: string;
  village?: string;
  address?: string;
  zoneId?: string;
  savedAddresses?: StoreCustomerAddress[];
  passwordHash?: string;
  createdAt: string;
}

export interface StoreOrderItem {
  kind: 'product' | 'combo';
  productId?: string;
  variantId?: string;
  offerId?: string;
  name: string;
  variantName?: string;
  unitName?: string;
  qty: number;
  unitPrice: number;
  originalUnitPrice?: number;
  discountAmount?: number;
  lineTotal: number;
  comboItems?: StoreComboItem[];
}

export interface StoreOrder {
  id: string;
  orderNumber: string;
  tenantId: string;
  branchId: string;
  branchName: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  isGuest: boolean;
  fulfillmentType: 'delivery' | 'pickup';
  zoneId?: string;
  zoneName?: string;
  zoneGovernorate?: string;
  zoneDistrict?: string;
  zoneVillage?: string;
  address?: string;
  driverId?: string;
  driverName?: string;
  paymentMethodId?: string;
  paymentMethod: StorePaymentMethodKey;
  paymentMethodLabel: string;
  paymentStatus: StorePaymentStatus;
  subtotal: number;
  offerDiscount: number;
  couponCode?: string;
  couponDiscount: number;
  cartDiscount: number;
  deliveryFee: number;
  tax: number;
  netTotal: number;
  items: StoreOrderItem[];
  notes?: string;
  status: StoreOrderStatus;
  linkedInvoiceId?: string;
  linkedShiftId?: string;
  acceptedByUserId?: string;
  acceptedByUserName?: string;
  assignedToDriverAt?: string;
  pickedUpAt?: string;
  completedAt?: string;
  paidAt?: string;
  driverSettledAt?: string;
  driverSettledShiftId?: string;
  driverSettledByUserId?: string;
  driverSettledByUserName?: string;
  driverSettlementId?: string;
  createdAt: string;
  updatedAt: string;
}

// =============================================================================
// QUOTATIONS, PURCHASE ORDERS, INVENTORY PRO (BATCH / SERIAL / STOCKTAKE), LOYALTY
// =============================================================================

export type QuotationStatus = 'draft' | 'sent' | 'accepted' | 'expired' | 'converted';

export interface QuotationItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  sku?: string;
  qty: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
}

export interface Quotation {
  id: string;
  tenantId: string;
  branchId: string;
  warehouseId?: string;
  warehouseName?: string;
  quoteNumber: string;
  quoteDate?: string;
  customerId: string | null;
  customerName: string;
  customerPhone?: string;
  salesRepId?: string | null;
  salesRepName?: string | null;
  validUntil: string;
  status: QuotationStatus;
  items: QuotationItem[];
  subtotal: number;
  discount: number;
  tax: number;
  netTotal: number;
  notes?: string;
  convertedInvoiceId?: string;
  convertedInvoiceNumber?: string;
  createdByUserName: string;
  createdAt: string;
  updatedAt: string;
}

export type PurchaseOrderStatus = 'ordered' | 'partially_received' | 'received' | 'cancelled';

export interface PurchaseOrderItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  orderedQty: number;
  receivedQty: number;
  unitCost: number;
}

export interface PurchaseOrder {
  id: string;
  tenantId: string;
  branchId: string;
  warehouseId?: string;
  warehouseName?: string;
  poNumber: string;
  orderDate?: string;
  supplierId: string;
  supplierName: string;
  expectedDate?: string;
  status: PurchaseOrderStatus;
  items: PurchaseOrderItem[];
  totalAmount: number;
  notes?: string;
  linkedPurchaseInvoiceId?: string;
  createdByUserName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductBatch {
  id: string;
  tenantId: string;
  branchId: string;
  warehouseId?: string;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD
  qty: number;
  notes?: string;
  createdAt: string;
}

export type SerialStatus = 'in_stock' | 'sold' | 'returned' | 'warranty';

export interface SerialNumberRecord {
  id: string;
  tenantId: string;
  branchId: string;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  serialNumber: string;
  status: SerialStatus;
  warrantyUntil?: string;
  customerName?: string;
  invoiceRef?: string;
  notes?: string;
  createdAt: string;
}

export interface LoyaltyTransaction {
  id: string;
  tenantId: string;
  customerId: string;
  customerName: string;
  type: 'earn' | 'redeem' | 'adjust';
  points: number;
  reference?: string;
  reason?: string;
  createdAt: string;
}

export interface StocktakeLine {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  barcode?: string;
  sku?: string;
  expectedQty: number;
  countedQty: number;
  unitCost: number;
}

export type InstallmentItemStatus = 'unpaid' | 'partial' | 'paid';
export type InstallmentPlanStatus = 'active' | 'completed' | 'cancelled';

export interface InstallmentPaymentRecord {
  id: string;
  installmentNumber: number;
  amount: number;
  channel: 'cash' | 'bank';
  voucherId?: string;
  voucherNumber?: string;
  salesRepId?: string;
  salesRepName?: string;
  notes?: string;
  collectedByUserId?: string;
  collectedByUserName?: string;
  paidAt: string;
}

export interface InstallmentItem {
  number: number; // 1 .. count (sequential per invoice)
  dueDate: string; // YYYY-MM-DD
  amount: number;
  paidAmount: number;
  status: InstallmentItemStatus;
  paidAt?: string;
  isLastAdjusted?: boolean;
  payments: InstallmentPaymentRecord[];
}

export interface InstallmentPlan {
  id: string;
  planNumber: string;
  tenantId: string;
  branchId: string;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  customerAccountNumber?: string;
  customerGovernorate?: string;
  customerDistrict?: string;
  customerVillage?: string;
  customerDeliveryZoneId?: string;
  customerAddress?: string;
  salesRepId?: string;
  salesRepName?: string;
  salesRepPhone?: string;
  productFixedCommissionTotal?: number; // Snapshot sum of fixed per-unit product commissions on this plan
  collectionCommissionRateSnapshot?: number; // Snapshot of rep's installment collection commission %
  totalAmount: number;
  downPayment: number;
  downPaymentMethodId?: string;
  downPaymentMethodName?: string;
  financedAmount: number; // totalAmount - downPayment
  installmentCount: number;
  baseInstallmentAmount: number; // amount entered for the first N-1 installments
  lastInstallmentAmount: number; // computed remainder (absorbs deficit or excess)
  firstDueDate: string; // YYYY-MM-DD
  installments: InstallmentItem[];
  totalPaidInstallments: number; // sum of paidAmount across installments (excludes downPayment)
  remainingBalance: number; // financedAmount - totalPaidInstallments
  status: InstallmentPlanStatus;
  notes?: string;
  createdByUserId?: string;
  createdByUserName?: string;
  createdAt: string;
  updatedAt: string;
}
