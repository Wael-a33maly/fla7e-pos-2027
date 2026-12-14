export type RoleKey =
  | 'super_admin'
  | 'tenant_admin'
  | 'branch_manager'
  | 'cashier'
  | 'warehouse';

export type PermissionKey =
  | 'pos.sell'
  | 'pos.return'
  | 'pos.discount'
  | 'pos.hold'
  | 'pos.scale'
  | 'shift.open'
  | 'shift.close'
  | 'shift.view_all'
  | 'invoice.view'
  | 'invoice.edit'
  | 'invoice.delete'
  | 'warehouse.view'
  | 'warehouse.opening'
  | 'warehouse.adjustment'
  | 'warehouse.waste'
  | 'warehouse.delete'
  | 'accounting.view'
  | 'accounting.receipt'
  | 'accounting.payment'
  | 'accounting.journal'
  | 'accounting.delete'
  | 'catalog.manage'
  | 'purchases.manage'
  | 'purchases.delete'
  | 'expenses.manage'
  | 'expenses.delete'
  | 'reports.view'
  | 'labels.design'
  | 'labels.print'
  | 'notifications.manage'
  | 'api.manage'
  | 'users.manage'
  | 'settings.manage'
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

export interface TenantSettings {
  currency: string;
  decimals: 2 | 3;
  taxRate: number;
  receiptWidth: '80mm' | '58mm';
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
  expenseCategories?: string[];
  scaleBarcodePrefixes?: string[];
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
  lowStockThreshold: number;
}

export interface Product {
  id: string;
  tenantId: string;
  categoryId: string;
  name: string;
  imageUrl?: string;
  branchIds: string[]; // Branches where this product appears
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

export interface Customer {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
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
  shiftId: string;
  userId: string;
  userName: string;
  customerId: string | null;
  customerName: string | null;
  invoiceNumber: string;
  type: 'sale' | 'return';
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

export type WarehouseInvoiceType = 'opening_balance' | 'stock_adjustment' | 'waste';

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
  warehouseName?: string;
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

export interface AccountingVoucher {
  id: string;
  tenantId: string;
  branchId: string;
  voucherNumber: string;
  type: AccountingVoucherType;
  channel: AccountingChannel;
  fromAccount: string;
  toAccount: string;
  category: string;
  partyType?: AccountingPartyType;
  partyId?: string;
  partyName?: string;
  amount: number;
  referenceNo?: string;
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
  | 'invoice.return'
  | 'purchase.created'
  | 'expense.threshold'
  | 'security.alert'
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
