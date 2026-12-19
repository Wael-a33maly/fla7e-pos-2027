export type RoleKey =
  | 'super_admin'
  | 'tenant_admin'
  | 'branch_manager'
  | 'cashier'
  | 'warehouse';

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
  | 'catalog.delete'
  | 'customers.manage'
  | 'customers.delete'
  | 'suppliers.manage'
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
  | 'sales_reps.manage'
  | 'sales_reps.commissions'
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
  | 'cash_under_collection_a4';

export interface InvoicePrintTemplateDesign {
  templateKey: InvoicePrintTemplateKey;
  title: string;
  subtitle: string;
  paperType: InvoicePrintFormat;
  accentColor: string;
  headerLayout: 'centered' | 'split';
  showLogo: boolean;
  showBranchInfo: boolean;
  showTaxNumber: boolean;
  showCommercialReg: boolean;
  showCustomerCard: boolean;
  showDueDate: boolean;
  showCollectionBanner: boolean;
  showBarcodeColumn: boolean;
  showUnitColumn: boolean;
  showDiscountColumn: boolean;
  showPaymentsBreakdown: boolean;
  showSignatures: boolean;
  signatureRightLabel: string;
  signatureLeftLabel: string;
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
  taxRate: number;
  receiptWidth: '80mm' | '58mm';
  defaultPrintFormat?: InvoicePrintFormat;
  paperSize?: InvoicePaperSize;
  printMargins?: PrintPageMargins;
  invoiceSystemMode?: InvoiceSystemMode;
  invoicePrintTemplates?: Partial<Record<InvoicePrintTemplateKey, InvoicePrintTemplateDesign>>;
  receiptHeader: string;
  receiptFooter: string;
  printerConnection: 'qz_tray' | 'webusb' | 'ip_9100' | 'browser';
  printerIp: string;
  printerPort: number;
  lowStockDefaultThreshold: number;
  expenseAlertThreshold: number;
  pendingSyncAlertMinutes: number;
  offlineShiftAllowed: boolean;
  allowNegativeStock?: boolean;
  offlineSingleInvoiceNumber?: boolean;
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

export interface User {
  id: string;
  tenantId: string;
  branchId: string; // 'all' for tenant-wide admins
  name: string;
  email: string;
  role: RoleKey;
  customPermissions?: PermissionKey[];
  pinCode: string;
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
}

export interface Product {
  id: string;
  tenantId: string;
  categoryId: string;
  name: string;
  nameEn?: string;
  imageUrl?: string;
  branchIds: string[]; // Branches where this product appears
  warehouseIds?: string[]; // Warehouses where this product is stocked/available
  active: boolean;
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
  commissionSchemeId?: string;
  active: boolean;
  createdAt: string;
}

export interface Customer {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
  accountNumber?: string;
  address?: string;
  salesRepId?: string;
  salesRepName?: string;
  loyaltyPoints: number;
  totalSpent: number;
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
  unitName: string;
  barcode: string;
  qty: number;
  unitPrice: number;
  cost: number;
  lineTotal: number;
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
  status: 'completed' | 'held' | 'voided';
  subtotal: number;
  discount: number;
  tax: number;
  netTotal: number;
  items: InvoiceItem[];
  payments: InvoicePayment[];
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
  type: 'purchase' | 'purchase_return';
  totalAmount: number;
  paidAmount: number;
  items: {
    productId: string;
    variantId: string;
    productName: string;
    variantName: string;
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

export type AccountingVoucherType = 'receipt' | 'payment' | 'journal';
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
}

export interface AccountingVoucher {
  id: string;
  tenantId: string;
  branchId: string;
  voucherNumber: string;
  type: AccountingVoucherType;
  channel: AccountingChannel;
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
  | 'tenant_name';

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
  scopes: string[];
  lastUsedAt: string | null;
  revoked: boolean;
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
  entityType: 'invoice' | 'shift' | 'expense';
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
  entityType: 'invoice' | 'shift';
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
