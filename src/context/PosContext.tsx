import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { INITIAL_SEED } from '../data/seedData';
import { cacheAllTenantsOffline, cacheTenantBundleOffline, getOrCreateDeviceId, offlineDb } from '../db/dexieDb';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  resolveEffectiveUserAuthMode,
  syncOfflineUserCredentialConfig,
} from '../services/offlineAuth';
import { DEFAULT_ROLE_TEMPLATES, ROLE_PERMISSIONS, hasPermission } from '../services/permissions';
import { enqueueOfflineOperation, getPendingSyncItems } from '../services/syncEngine';
import {
  enqueueStatePatchOperation,
  flushSyncQueueBatch,
  persistTenantStatePatch,
} from '../services/syncService';
import { mergeInvoicePrintTemplates, resolveEffectivePrintFormat, resolveInvoiceCategory } from '../services/printTemplates';
import { evaluateShiftCloseSyncGuard, SYNC_MANUAL_DEBOUNCE_MS } from '../utils/syncUiHelpers';
import {
  SW_BG_SYNC_FLUSH_EVENT,
  SW_NOTIFICATION_CLICK_EVENT,
  SW_UPDATE_EVENT,
} from '../services/pwaService';
import { classifyPaymentMethodType, mergeChartOfAccounts } from '../utils/accountingEngine';
import {
  canUserAccessAccountSecurity,
  getNextSequentialVoucherNumber,
  isDateInLockedPeriod,
  validateCompoundJournalLines,
} from '../utils/accountingCore';
import {
  applyInstallmentPayment,
  applyManualScheduleEdit,
  buildInstallmentSchedule,
  computeItemsFixedCommission,
  getInstallmentVoucherNumber,
  recalcInstallmentPlanTotals,
  roundMoney,
} from '../utils/installmentsEngine';
import { buildScopedStorageKey, readStorageJson, writeStorageJson } from '../utils/storage';
import { buildConfiguredOrSequentialInvoiceNumber, getNextSequentialInvoiceNumber } from '../utils/safeMath';
import { getInvoiceNumberingRuleFromSettings, resolveInvoiceTypeForNumbering } from '../utils/invoiceNumbering';
import { exportStyledExcelFromLegacyCsv, setExcelExportContext } from '../utils/excelExport';
import {
  DEFAULT_STORE_SETTINGS,
  installOrderAlertAutoUnlock,
  isOnlineInvoicePaid,
  startContinuousOrderAlert,
  stopContinuousOrderAlert,
} from '../utils/storeHelpers';
import {
  applyWarehouseStockChange,
  buildDefaultWarehouseForBranch,
  getVariantWarehouseStock,
  normalizeWarehousesForBranches,
  reconcileProductsWithWarehouses,
  resolveDefaultWarehouseForBranch,
} from '../utils/warehouseHelpers';
import {
  applyUiThemeToDocument,
  cacheUiTheme,
  normalizeUiTheme,
  readCachedUiTheme,
} from '../utils/themeEngine';
import { getShiftCloseBlockers, isCashStoreOrder, isOrderInDriverCustody } from '../utils/driverHelpers';
import { normalizeProductImages } from '../utils/productImage';
import { ensureSystemCashCustomer, isSystemCashCustomer } from '../utils/cashCustomer';
import {
  convertQtyToBase,
  findNonStockablePurchaseItem,
  isProductStockable,
  NON_STOCKABLE_PURCHASE_ERROR,
  NON_STOCKABLE_WAREHOUSE_MSG,
  roundStockQty,
} from '../utils/variantUnits';
import {
  AccountingVoucher,
  ApiKeyRecord,
  AppNotification,
  AuditLog,
  Branch,
  Category,
  ConflictRecord,
  Customer,
  DriverSettlement,
  Expense,
  FiscalYearArchiveMeta,
  InstallmentItem,
  InstallmentPlan,
  Invoice,
  InvoiceItem,
  InvoicePayment,
  LabelTemplate,
  NotificationEventType,
  PaymentMethod,
  PermissionKey,
  PrintJob,
  Product,
  ProductBatch,
  PurchaseInvoice,
  PurchaseOrder,
  PushRule,
  PushSubscriptionRecord,
  RoleTemplate,
  SalesRep,
  SalesRepCommissionScheme,
  SerialNumberRecord,
  Shift,
  StoreCoupon,
  StoreCustomerAccount,
  StoreDeliveryZone,
  StoreDriver,
  StoreOffer,
  StoreOrder,
  StoreOrderStatus,
  StorePaymentStatus,
  StoreSettings,
  StoreSlide,
  Supplier,
  SyncQueueItem,
  Tenant,
  Unit,
  User,
  Warehouse,
  WarehouseInvoice,
  WebhookRecord,
} from '../types/pos';

export type NavTab =
  | 'dashboard'
  | 'pos'
  | 'sales'
  | 'catalog'
  | 'invoices'
  | 'sales_returns'
  | 'purchases'
  | 'suppliers'
  | 'warehouse'
  | 'warehouse_report'
  | 'accounting'
  | 'accounting_report'
  | 'sales_reps'
  | 'expenses'
  | 'reports'
  | 'sales_report'
  | 'driver_orders_report'
  | 'inventory_report'
  | 'labels'
  | 'notifications'
  | 'api'
  | 'super_admin'
  | 'users'
  | 'settings'
  | 'print_templates'
  | 'store_admin'
  | 'drivers'
  | 'driver_portal'
  | 'quotations'
  | 'loyalty'
  | 'installments'
  | 'smart_analytics'
  | 'audit_log'
  | 'blueprint';

interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  text: string;
}

interface PosContextValue {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  activeSubTab: string | null;
  setActiveSubTab: (subTab: string | null) => void;
  navigateTo: (tab: NavTab, subTab?: string | null) => void;
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  toggleDarkMode: () => void;
  tenants: Tenant[];
  currentTenant: Tenant;
  switchTenant: (tenantId: string) => void;
  branches: Branch[];
  currentBranch: Branch;
  switchBranch: (branchId: string) => void;
  warehouses: Warehouse[];
  users: User[];
  currentUser: User;
  switchUser: (userId: string) => void;
  isLoggedIn: boolean;
  sessionBootChecking: boolean;
  sessionBootState: 'checking' | 'ok' | 'error';
  sessionBootError: string | null;
  forceManualLogin: () => void;
  login: (userId: string, serverSessionId?: string, fiscalArchiveId?: string | null, refreshToken?: string) => void;
  logout: () => void;
  isSuperAdmin: boolean;
  activeFiscalArchiveId: string | null;
  activeFiscalArchiveMeta: FiscalYearArchiveMeta | null;
  switchFiscalArchive: (archiveId: string | null) => Promise<void>;
  isBranchManager: boolean;
  isSalesRep: boolean;
  linkedSalesRepId: string | null;
  canAccessShift: (shift: Shift) => boolean;
  canAccessRecord: (record: { userId?: string | null; branchId?: string | null; salesRepId?: string | null; customerId?: string | null }) => boolean;
  roleTemplates: RoleTemplate[];
  addRoleTemplate: (name: string, description: string, permissions: PermissionKey[]) => void;
  updateRoleTemplate: (id: string, name: string, description: string, permissions: PermissionKey[]) => void;
  deleteRoleTemplate: (id: string) => void;
  resetRoleTemplatesAndUsers: (syncExistingUsers?: boolean) => void;
  can: (permission: PermissionKey) => boolean;

  categories: Category[];
  units: Unit[];
  products: Product[];
  paymentMethods: PaymentMethod[];
  salesReps: SalesRep[];
  salesRepCommissionSchemes: SalesRepCommissionScheme[];
  customers: Customer[];
  shifts: Shift[];
  invoices: Invoice[];
  suppliers: Supplier[];
  purchases: PurchaseInvoice[];
  purchaseOrders: PurchaseOrder[];
  warehouseInvoices: WarehouseInvoice[];
  productBatches: ProductBatch[];
  serialRecords: SerialNumberRecord[];
  expenses: Expense[];
  accountingVouchers: AccountingVoucher[];
  installmentPlans: InstallmentPlan[];
  savePurchaseOrders: (next: PurchaseOrder[]) => void;
  saveProductBatches: (next: ProductBatch[]) => void;
  saveSerialRecords: (next: SerialNumberRecord[]) => void;
  restoreTenantBackup: (payload: unknown, force?: boolean) => Promise<{ ok: boolean; message: string; checksumMismatch?: boolean }>;
  expenseCategories: string[];
  labelTemplates: LabelTemplate[];
  printJobs: PrintJob[];
  pushRules: PushRule[];
  pushSubscriptions: PushSubscriptionRecord[];
  notifications: AppNotification[];
  apiKeys: ApiKeyRecord[];
  webhooks: WebhookRecord[];
  auditLogs: AuditLog[];
  conflicts: ConflictRecord[];
  syncQueueItems: SyncQueueItem[];

  isOnline: boolean;
  simulatedOffline: boolean;
  setSimulatedOffline: (v: boolean) => void;
  isSyncing: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  refreshSyncQueueState: () => Promise<void>;
  syncNow: () => Promise<void>;
  triggerManualSync: (options?: { bypassDebounce?: boolean }) => Promise<{
    ok: boolean;
    syncedCount: number;
    pendingCount: number;
    debounced?: boolean;
    offline?: boolean;
    errorMessage?: string;
  }>;
  deviceId: string;
  swUpdateAvailable: boolean;
  applySwUpdate: () => void;
  pushPermission: NotificationPermission | 'unsupported';
  requestPushPermission: () => Promise<void>;

  toasts: ToastMessage[];
  notifyToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;

  formatMoney: (val: number) => string;
  openShift: (openingCash: number, branchIdOverride?: string) => Promise<Shift | null>;
  closeShift: (shiftId: string, closingCash: number) => Promise<boolean>;
  completeInvoice: (invoice: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt'> & { createdAt?: string; autoAssignNumber?: boolean }) => Promise<Invoice | null>;
  holdInvoice: (invoice: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt' | 'status'>) => void;
  resumeHeldInvoice: (invoiceId: string) => Invoice | null;
  updateInvoice: (
    invoiceId: string,
    patch: {
      items: Invoice['items'];
      subtotal: number;
      discount: number;
      tax: number;
      netTotal: number;
      payments: Invoice['payments'];
      changeAmount: number;
      invoiceCategory?: Invoice['invoiceCategory'];
      customerId?: string;
      customerName?: string;
      salesRepId?: string;
      salesRepName?: string;
      invoiceNotes?: string;
    }
  ) => { ok: boolean; error?: string };
  deleteOrVoidInvoice: (invoiceId: string) => void;
  addQuickCustomer: (
    name: string,
    phone: string,
    extra?: {
      accountNumber?: string;
      address?: string;
      governorate?: string;
      district?: string;
      village?: string;
      deliveryZoneId?: string;
      salesRepId?: string;
    }
  ) => Customer;
  upsertCustomer: (customer: Customer) => void;
  deleteCustomer: (customerId: string) => void;
  upsertSalesRep: (rep: SalesRep) => void;
  deleteSalesRep: (repId: string) => void;
  upsertCommissionScheme: (scheme: SalesRepCommissionScheme) => void;
  deleteCommissionScheme: (schemeId: string) => void;
  addExpense: (category: string, description: string, amount: number, shiftId: string) => boolean;
  deleteExpense: (expenseId: string) => void;
  addExpenseCategory: (name: string) => boolean;
  deleteExpenseCategory: (name: string) => void;
  addAccountingVoucher: (
    voucher: Omit<AccountingVoucher, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'> & {
      createdAt?: string;
    }
  ) => AccountingVoucher | null;
  reverseAccountingVoucher: (voucherId: string, reason: string) => AccountingVoucher | null;
  deleteAccountingVoucher: (voucherId: string) => void;
  collectInvoice: (
    invoiceId: string,
    params: { channel: 'cash' | 'bank'; amount: number; notes?: string; createdAt?: string }
  ) => AccountingVoucher | null;
  createInstallmentPlan: (params: {
    invoiceId: string;
    invoiceOverride?: Invoice;
    downPayment: number;
    downPaymentMethodId?: string;
    downPaymentMethodName?: string;
    installmentCount: number;
    installmentAmount: number;
    firstDueDate: string;
    salesRepId?: string;
    notes?: string;
    collectAdditionalDownPaymentChannel?: 'cash' | 'bank';
    alreadyPaidDownPayment?: boolean;
  }) => InstallmentPlan | null;
  createStandaloneInstallmentInvoice: (params: {
    branchId: string;
    warehouseId?: string;
    invoiceDate: string;
    customerId: string;
    salesRepId?: string;
    items: InvoiceItem[];
    subtotal: number;
    discount: number;
    tax: number;
    netTotal: number;
    downPayment: number;
    downPaymentMethodId?: string;
    downPaymentMethodName?: string;
    installmentCount: number;
    installmentAmount: number;
    firstDueDate: string;
    notes?: string;
  }) => { invoice: Invoice; plan: InstallmentPlan } | null;
  collectInstallmentPayment: (
    planId: string,
    installmentNumber: number,
    params: {
      channel: 'cash' | 'bank';
      amount: number;
      salesRepId?: string;
      notes?: string;
      paidAt?: string;
    }
  ) => { plan: InstallmentPlan; voucher: AccountingVoucher; isPartial: boolean; remaining: number } | null;
  collectBulkInstallmentPayments: (
    entries: Array<{
      planId: string;
      installmentNumber: number;
      amount: number;
      salesRepId?: string;
      notes?: string;
    }>,
    sharedParams: {
      channel: 'cash' | 'bank';
      salesRepId?: string;
      notes?: string;
      paidAt?: string;
    }
  ) => {
    results: Array<{
      plan: InstallmentPlan;
      installmentNumber: number;
      voucher: AccountingVoucher;
      amount: number;
      isPartial: boolean;
      remaining: number;
      reusedVoucher: boolean;
    }>;
    skipped: string[];
  } | null;
  updateInstallmentSchedule: (
    planId: string,
    params: {
      installments: InstallmentItem[];
      salesRepId?: string;
      notes?: string;
    }
  ) => InstallmentPlan | null;
  updateInstallmentInvoice: (
    planId: string,
    params: {
      invoiceDate?: string;
      warehouseId?: string;
      customerId?: string;
      salesRepId?: string;
      items?: InvoiceItem[];
      subtotal?: number;
      discount?: number;
      tax?: number;
      netTotal?: number;
      downPayment?: number;
      downPaymentMethodId?: string;
      notes?: string;
      installments: InstallmentItem[];
    }
  ) => { invoice: Invoice; plan: InstallmentPlan } | null;
  cancelInstallmentPlan: (planId: string, reason?: string) => boolean;
  upsertProduct: (product: Product) => void;
  importProductsBulk: (payload: {
    nextProducts: Product[];
    newCategories?: Category[];
    newUnits?: Unit[];
    addedCount: number;
    updatedCount: number;
  }) => void;
  deleteProduct: (productId: string) => void;
  deleteVariantSafely: (productId: string, variantId: string) => void;
  upsertCategory: (cat: Category) => void;
  upsertCategoriesBulk: (cats: Category[]) => void;
  deleteCategory: (catId: string) => void;
  upsertUnit: (unit: Unit) => void;
  deleteUnit: (unitId: string) => void;
  upsertBranch: (branch: Branch) => void;
  deleteBranch: (branchId: string) => void;
  upsertWarehouse: (warehouse: Warehouse) => void;
  deleteWarehouse: (warehouseId: string) => void;
  addPurchase: (purchase: Omit<PurchaseInvoice, 'id' | 'tenantId' | 'createdAt' | 'userId'>) => boolean;
  updatePurchase: (purchase: PurchaseInvoice) => boolean;
  deletePurchase: (purchaseId: string) => void;
  addWarehouseInvoice: (
    invoice: Omit<WarehouseInvoice, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'>
  ) => WarehouseInvoice | null;
  deleteWarehouseInvoice: (invoiceId: string) => void;
  upsertSupplier: (supplier: Supplier) => void;
  deleteSupplier: (supplierId: string) => void;
  upsertUser: (user: User) => void;
  deleteUser: (userId: string) => void;
  upsertLabelTemplate: (tpl: LabelTemplate, options?: { silent?: boolean; persist?: boolean }) => void;
  setDefaultLabelTemplate: (tplId: string) => void;
  deleteLabelTemplate: (tplId: string) => void;
  logPrintJob: (job: Omit<PrintJob, 'id' | 'tenantId' | 'createdAt'>) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  deleteNotification: (id: string) => void;
  clearReadNotifications: () => void;
  togglePushRule: (event: NotificationEventType) => void;
  triggerNotification: (type: NotificationEventType, title: string, body: string, deepLinkView?: string) => void;
  revokePushSubscription: (subId: string) => void;
  createApiKey: (name: string, scopes: string[]) => void;
  revokeApiKey: (id: string) => void;
  addWebhook: (url: string, events: string[]) => void;
  updateTenantSettings: (updated: Tenant) => void;
  updatePaymentMethods: (methods: PaymentMethod[]) => void;
  createNewTenant: (name: string, slug: string, plan: Tenant['plan'], isolationMode: Tenant['isolationMode']) => Promise<void>;
  resetTenantData: (tenantId: string, targets: string[]) => Promise<void>;
  resolveConflict: (conflictId: string) => void;
  refreshAllTenants: () => Promise<string>;

  // E-Commerce Store State & Actions
  storeSettings: StoreSettings;
  storeSlides: StoreSlide[];
  storeOffers: StoreOffer[];
  storeCoupons: StoreCoupon[];
  storeDeliveryZones: StoreDeliveryZone[];
  storeDrivers: StoreDriver[];
  driverSettlements: DriverSettlement[];
  storeCustomers: StoreCustomerAccount[];
  storeOrders: StoreOrder[];
  updateStoreSettings: (next: StoreSettings) => void;
  upsertStoreSlide: (slide: StoreSlide) => void;
  deleteStoreSlide: (id: string) => void;
  upsertStoreOffer: (offer: StoreOffer) => void;
  deleteStoreOffer: (id: string) => void;
  upsertStoreCoupon: (coupon: StoreCoupon) => void;
  deleteStoreCoupon: (id: string) => void;
  upsertStoreDeliveryZone: (zone: StoreDeliveryZone) => void;
  importStoreDeliveryZonesBulk: (zones: StoreDeliveryZone[], stats?: { added: number; updated: number }) => void;
  deleteStoreDeliveryZone: (id: string) => void;
  upsertStoreDriver: (driver: StoreDriver) => void;
  deleteStoreDriver: (id: string) => void;
  updateStoreOrderStatus: (
    orderId: string,
    status: StoreOrderStatus,
    driverId?: string,
    opts?: { source?: 'admin' | 'driver_portal' }
  ) => boolean;
  acceptAndCompleteOnlineOrder: (
    orderId: string,
    shiftId: string,
    opts?: { paymentStatus?: StorePaymentStatus; driverId?: string; source?: 'admin' | 'driver_portal' }
  ) => Invoice | null;
  markOnlineOrderPaid: (
    orderId: string,
    opts?: { source?: 'admin' | 'driver_portal' }
  ) => void;
  settleDriverCustody: (
    driverId: string,
    shiftId: string,
    orderIds: string[],
    opts?: { notes?: string }
  ) => DriverSettlement | null;
  unacceptedNewStoreOrdersCount: number;
  getAuthHeaders: (extra?: Record<string, string>) => Record<string, string>;
}

const PosContext = createContext<PosContextValue | null>(null);

const IS_PROD_BUILD = Boolean(import.meta.env?.PROD);

const CURRENT_TENANT_STORAGE_KEY = 'mizan_current_tenant_id';

interface PublicTenantSummary {
  id: string;
  name?: string;
  slug?: string;
  status?: Tenant['status'];
  logoSvgColor?: string;
}

function resolvePreferredTenantId(list: PublicTenantSummary[]): string {
  if (!Array.isArray(list) || list.length === 0) return '';
  const active = list.filter((t) => t && t.id && t.status !== 'suspended');
  const candidates = active.length > 0 ? active : list.filter((t) => t && t.id);
  if (candidates.length === 0) return '';

  // 1) Subdomain / slug match for multi-tenant deployments
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname.toLowerCase().trim();
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
    if (!isIp && host !== 'localhost') {
      const parts = host.split('.').filter(Boolean);
      const sub = parts.length >= 3 ? parts[0] : '';
      if (sub && sub !== 'www') {
        const bySlug = candidates.find((t) => (t.slug || '').toLowerCase() === sub);
        if (bySlug) return bySlug.id;
      }
    }
  }

  // 2) Validated saved tenantId in localStorage
  try {
    const saved = localStorage.getItem(CURRENT_TENANT_STORAGE_KEY);
    if (saved && candidates.some((t) => t.id === saved)) {
      return saved;
    }
  } catch {
    // ignore storage access errors
  }

  // 3) First active tenant
  return candidates[0].id;
}

const CLEAN_PLACEHOLDER_TENANT: Tenant = {
  id: '',
  name: 'A33maly',
  slug: 'main',
  domain: '',
  plan: 'enterprise',
  status: 'active',
  isolationMode: 'shared_db',
  subscriptionEndsAt: '2099-12-31',
  vapidPublicKey: '',
  vapidPrivateKeyMasked: '',
  logoSvgColor: '#0F766E',
  settings: {
    currency: 'د.ك',
    decimals: 3,
    taxRate: 0,
    receiptWidth: '80mm',
    defaultPrintFormat: 'thermal',
    invoiceSystemMode: 'thermal_only',
    receiptHeader: 'A33maly',
    receiptFooter: '',
    printerConnection: 'qz_tray',
    printerIp: '',
    printerPort: 9100,
    lowStockDefaultThreshold: 10,
    expenseAlertThreshold: 100,
    pendingSyncAlertMinutes: 15,
    offlineShiftAllowed: true,
    allowNegativeStock: true,
    installmentsEnabled: true,
    defaultFeaturesAutoEnabledV1: true,
    offlineSingleInvoiceNumber: false,
    scaleBarcodePrefixes: ['20', '21', '22', '27', '28', '29'],
    logoDataUrl: '',
    companyPhone: '',
    companyEmail: '',
    companyAddress: '',
    companyNameEn: '',
    companyAddressEn: '',
    companyTaxNumber: '',
    companyCommercialReg: '',
    salesRepCommissionSchemes: [],
  },
  createdAt: new Date(0).toISOString(),
};

const CLEAN_PLACEHOLDER_BRANCH: Branch = {
  id: 'br_main',
  tenantId: '',
  name: 'الفرع الرئيسي',
  code: 'MAIN-01',
  phone: '',
  address: '',
  printerIp: '',
  active: true,
};

const CLEAN_PLACEHOLDER_USER: User = {
  id: '',
  tenantId: '',
  branchId: 'br_main',
  name: '',
  email: '',
  role: 'cashier',
  pinCode: '',
  active: true,
};

const CLEAN_STORE_SETTINGS: StoreSettings = {
  ...DEFAULT_STORE_SETTINGS,
  storeTitle: '',
  contactPhone: '',
  whatsappNumber: '',
  contactEmail: '',
};

export const PosProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTabState] = useState<NavTab>('dashboard');
  const [activeSubTab, setActiveSubTab] = useState<string | null>(null);

  const setActiveTab = useCallback((tab: NavTab) => {
    setActiveTabState(tab);
    setActiveSubTab(null);
  }, []);

  const navigateTo = useCallback((tab: NavTab, subTab?: string | null) => {
    setActiveTabState(tab);
    setActiveSubTab(subTab ?? null);
  }, []);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const stored = localStorage.getItem('mizan_dark');
    if (stored === '1') return true;
    if (stored === '0') return false;
    const cachedTheme = readCachedUiTheme();
    if (cachedTheme.colorMode === 'dark') return true;
    if (cachedTheme.colorMode === 'system' && typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const { isOnline } = useOnlineStatus(simulatedOffline);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const [deviceId] = useState(() => getOrCreateDeviceId());

  const [tenants, setTenants] = useState<Tenant[]>(() =>
    IS_PROD_BUILD ? [CLEAN_PLACEHOLDER_TENANT] : INITIAL_SEED.tenants
  );
  const [currentTenantId, setCurrentTenantId] = useState<string>(() =>
    IS_PROD_BUILD ? '' : INITIAL_SEED.tenants[0].id
  );
  const [branches, setBranches] = useState<Branch[]>(() =>
    IS_PROD_BUILD ? [CLEAN_PLACEHOLDER_BRANCH] : INITIAL_SEED.branches
  );
  const [warehouses, setWarehouses] = useState<Warehouse[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.warehouses
  );
  const [currentBranchId, setCurrentBranchId] = useState<string>(() =>
    IS_PROD_BUILD ? CLEAN_PLACEHOLDER_BRANCH.id : INITIAL_SEED.branches[0].id
  );
  const [users, setUsers] = useState<User[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.users));
  const [currentUserId, setCurrentUserId] = useState<string>(
    () => localStorage.getItem('mizan_current_user_id') || (IS_PROD_BUILD ? '' : INITIAL_SEED.users[0].id)
  );
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(
    () => localStorage.getItem('mizan_logged_in') === '1' && Boolean(localStorage.getItem('mizan_session_id'))
  );
  const [sessionBootChecking, setSessionBootChecking] = useState<boolean>(
    () =>
      localStorage.getItem('mizan_logged_in') === '1' &&
      Boolean(localStorage.getItem('mizan_session_id')) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
  );
  const [sessionBootState, setSessionBootState] = useState<'checking' | 'ok' | 'error'>(() =>
    localStorage.getItem('mizan_logged_in') === '1' &&
    Boolean(localStorage.getItem('mizan_session_id')) &&
    (typeof navigator === 'undefined' || navigator.onLine !== false)
      ? 'checking'
      : 'ok'
  );
  const [sessionBootError, setSessionBootError] = useState<string | null>(null);
  const sessionIdRef = useRef<string>(localStorage.getItem('mizan_session_id') || '');
  const refreshTokenRef = useRef<string>('');
  const sessionRegisteredRef = useRef<boolean>(false);
  const [sessionVerified, setSessionVerified] = useState<boolean>(false);
  const markSessionVerified = useCallback((v: boolean) => {
    sessionRegisteredRef.current = v;
    setSessionVerified(v);
  }, []);
  const [activeFiscalArchiveId, setActiveFiscalArchiveId] = useState<string | null>(
    () => localStorage.getItem('mizan_active_fiscal_archive_id') || null
  );
  const activeFiscalArchiveIdRef = useRef<string | null>(
    localStorage.getItem('mizan_active_fiscal_archive_id') || null
  );
  const syncInFlightRef = useRef<boolean>(false);
  const syncFailureCountRef = useRef<number>(0);
  const nextAutoSyncAllowedAtRef = useRef<number>(0);
  const lastManualSyncAtRef = useRef<number>(0);
  const prevOnlineForSyncRef = useRef<boolean>(isOnline);
  const [roleTemplates, setRoleTemplates] = useState<RoleTemplate[]>(() => {
    try {
      const raw = localStorage.getItem('mizan_role_templates_v2');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore invalid storage
    }
    return DEFAULT_ROLE_TEMPLATES;
  });

  const [categories, setCategories] = useState<Category[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.categories));
  const [units, setUnits] = useState<Unit[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.units));
  const [products, setProducts] = useState<Product[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.products));
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.paymentMethods
  );
  const [salesReps, setSalesReps] = useState<SalesRep[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.salesReps));
  const [customers, setCustomers] = useState<Customer[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.customers));
  const [shifts, setShifts] = useState<Shift[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.shifts));
  const [invoices, setInvoices] = useState<Invoice[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.invoices));
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.suppliers));
  const [purchases, setPurchases] = useState<PurchaseInvoice[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.purchases));
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [warehouseInvoices, setWarehouseInvoices] = useState<WarehouseInvoice[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.warehouseInvoices
  );
  const [productBatches, setProductBatches] = useState<ProductBatch[]>([]);
  const [serialRecords, setSerialRecords] = useState<SerialNumberRecord[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.expenses));
  const [accountingVouchers, setAccountingVouchers] = useState<AccountingVoucher[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.accountingVouchers
  );
  const [installmentPlans, setInstallmentPlans] = useState<InstallmentPlan[]>([]);
  const [labelTemplates, setLabelTemplates] = useState<LabelTemplate[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.labelTemplates
  );
  const [printJobs, setPrintJobs] = useState<PrintJob[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.printJobs));
  const [pushRules, setPushRules] = useState<PushRule[]>(() => INITIAL_SEED.pushRules);
  const [pushSubscriptions, setPushSubscriptions] = useState<PushSubscriptionRecord[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.pushSubscriptions
  );
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.notifications
  );
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.apiKeys));
  const [webhooks, setWebhooks] = useState<WebhookRecord[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.webhooks));
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => (IS_PROD_BUILD ? [] : INITIAL_SEED.auditLogs));
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [syncQueueItems, setSyncQueueItems] = useState<SyncQueueItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // E-Commerce Store state
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(() =>
    IS_PROD_BUILD
      ? { ...CLEAN_STORE_SETTINGS }
      : INITIAL_SEED.storeSettings?.[INITIAL_SEED.tenants[0].id] || { ...DEFAULT_STORE_SETTINGS }
  );
  const [storeSlides, setStoreSlides] = useState<StoreSlide[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeSlides || []
  );
  const [storeOffers, setStoreOffers] = useState<StoreOffer[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeOffers || []
  );
  const [storeCoupons, setStoreCoupons] = useState<StoreCoupon[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeCoupons || []
  );
  const [storeDeliveryZones, setStoreDeliveryZones] = useState<StoreDeliveryZone[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeDeliveryZones || []
  );
  const [storeDrivers, setStoreDrivers] = useState<StoreDriver[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeDrivers || []
  );
  const [driverSettlements, setDriverSettlements] = useState<DriverSettlement[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.driverSettlements || []
  );
  const [storeCustomers, setStoreCustomers] = useState<StoreCustomerAccount[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeCustomers || []
  );
  const [storeOrders, setStoreOrders] = useState<StoreOrder[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SEED.storeOrders || []
  );
  const storeOrdersRef = useRef<StoreOrder[]>(storeOrders);
  storeOrdersRef.current = storeOrders;
  const knownNewOrderIdsRef = useRef<Set<string>>(new Set());
  const storeOrdersInitializedRef = useRef<boolean>(false);
  const stateRevisionRef = useRef<number>(0);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const clientIdRef = useRef<string>(`cli_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`);

  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const notifyToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `tst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('mizan_dark', darkMode ? '1' : '0');
  }, [darkMode]);

  const toggleDarkMode = useCallback(() => setDarkMode((d) => !d), []);

  // Listen for Service Worker updates & messaging events
  useEffect(() => {
    const onUpdate = () => setSwUpdateAvailable(true);
    const onNotifClick = (e: Event) => {
      const link = String((e as CustomEvent<{ deepLink?: string }>).detail?.deepLink || '');
      if (link.includes('notifications')) setActiveTab('notifications');
      else if (link.includes('shifts') || link.includes('sales/invoice')) setActiveTab('invoices');
      else if (link.includes('reports/stock')) setActiveTab('inventory_report');
      else if (link.includes('purchases')) setActiveTab('purchases');
      else if (link.includes('tab=pos')) setActiveTab('pos');
    };
    window.addEventListener(SW_UPDATE_EVENT, onUpdate);
    window.addEventListener(SW_NOTIFICATION_CLICK_EVENT, onNotifClick);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (!reg) return;
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              setSwUpdateAvailable(true);
            }
          });
        });
      }).catch(() => {});
    }
    return () => {
      window.removeEventListener(SW_UPDATE_EVENT, onUpdate);
      window.removeEventListener(SW_NOTIFICATION_CLICK_EVENT, onNotifClick);
    };
  }, [setActiveTab]);

  const applySwUpdate = useCallback(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        reg?.waiting?.postMessage({ type: 'SKIP_WAITING' });
        window.location.reload();
      });
    }
  }, []);

  const refreshSyncQueue = useCallback(async (tenantId: string) => {
    if (!tenantId) {
      setSyncQueueItems([]);
      return;
    }
    const list = await getPendingSyncItems(tenantId);
    setSyncQueueItems(list);
  }, []);

  const applyPublicTenantList = useCallback((pubList: PublicTenantSummary[]): string => {
    setTenants((prev) => {
      const matched = prev.some((existing) => pubList.some((p) => p.id === existing.id));
      if (matched) {
        return prev.map((existing) => {
          const found = pubList.find((p) => p.id === existing.id);
          return found
            ? {
                ...existing,
                name: found.name || existing.name,
                slug: found.slug || existing.slug,
                status: found.status || existing.status,
                logoSvgColor: found.logoSvgColor || existing.logoSvgColor,
              }
            : existing;
        });
      }
      const base = prev[0] || CLEAN_PLACEHOLDER_TENANT;
      return pubList.map((p) => ({
        ...base,
        id: p.id,
        name: p.name || base.name,
        slug: p.slug || base.slug,
        status: p.status || base.status,
        logoSvgColor: p.logoSvgColor || base.logoSvgColor,
      }));
    });
    const resolved = resolvePreferredTenantId(pubList);
    if (resolved) {
      setCurrentTenantId(resolved);
      try {
        localStorage.setItem(CURRENT_TENANT_STORAGE_KEY, resolved);
      } catch {
        // ignore storage errors
      }
    }
    return resolved;
  }, []);

  const fetchPublicTenantsAndResolve = useCallback(async (): Promise<string> => {
    try {
      const pubRes = await fetch('/api/v1/tenants/public');
      if (pubRes.ok) {
        const pubJson = await pubRes.json();
        if (Array.isArray(pubJson.data) && pubJson.data.length > 0) {
          return applyPublicTenantList(pubJson.data as PublicTenantSummary[]);
        }
      }
    } catch {
      // ignore network error
    }
    return '';
  }, [applyPublicTenantList]);

  const refreshAllTenants = useCallback(async (): Promise<string> => {
    if (!simulatedOffline && navigator.onLine) {
      try {
        const uid = currentUserId;
        const sid = sessionIdRef.current;
        if (sessionRegisteredRef.current && uid && sid) {
          const res = await fetch('/api/v1/tenants', {
            headers: {
              'X-User-ID': uid,
              'X-Session-ID': sid,
            },
          });
          if (res.ok) {
            const json = await res.json();
            if (Array.isArray(json.data) && json.data.length > 0) {
              const list = json.data as Tenant[];
              setTenants(list);
              void cacheAllTenantsOffline(list).catch(() => {});
              const resolved = resolvePreferredTenantId(list);
              if (resolved) {
                setCurrentTenantId((prev) =>
                  prev && list.some((t) => t.id === prev) ? prev : resolved
                );
                try {
                  const chosen = list.find((t) => t.id === resolved) ? resolved : list[0].id;
                  localStorage.setItem(CURRENT_TENANT_STORAGE_KEY, chosen);
                } catch {
                  // ignore storage errors
                }
              }
              return resolved;
            }
          }
        } else {
          const resolved = await fetchPublicTenantsAndResolve();
          if (resolved) return resolved;
        }
      } catch {
        // Fallback to IndexedDB below
      }
    }
    try {
      const cachedTenants = await offlineDb.tenants.toArray();
      if (cachedTenants.length > 0) {
        setTenants(cachedTenants);
        const resolved = resolvePreferredTenantId(cachedTenants);
        if (resolved) {
          setCurrentTenantId(resolved);
        }
        return resolved;
      }
    } catch {
      // ignore IndexedDB errors
    }
    return '';
  }, [currentUserId, fetchPublicTenantsAndResolve, simulatedOffline]);

  // Hydrate tenant from server, standalone closed fiscal archive (Super Admin only), or IndexedDB fallback
  const hydrateTenant = useCallback(async (
    tenantId: string,
    archiveOverride?: string | null,
    authOverride?: { userId: string; sessionId: string },
    isTenantRetry = false
  ) => {
    if (!tenantId) return;
    const requestedArchiveId =
      archiveOverride !== undefined ? archiveOverride : activeFiscalArchiveIdRef.current;

    if (requestedArchiveId && !simulatedOffline && navigator.onLine) {
      const uid = currentUserId || localStorage.getItem('mizan_current_user_id') || '';
      const sid = sessionIdRef.current || localStorage.getItem('mizan_session_id') || '';
      if (uid && sid) {
        try {
          const arcRes = await fetch(
            `/api/v1/admin/fiscal-archives/${encodeURIComponent(requestedArchiveId)}/state?tenantId=${encodeURIComponent(tenantId)}`,
            {
              headers: {
                'X-Tenant-ID': tenantId,
                'X-User-ID': uid,
                'X-Session-ID': sid,
              },
            }
          );
          if (arcRes.ok) {
            const json = await arcRes.json();
            if (Number.isFinite(Number(json?.revision))) {
              stateRevisionRef.current = Number(json.revision);
            }
            const d = json.data;
            if (d?.tenant) {
              setTenants((prev) => prev.map((t) => (t.id === d.tenant.id ? d.tenant : t)));
            }
            const loadedBranches: Branch[] = d?.branches || [];
            const whNorm = normalizeWarehousesForBranches(d?.warehouses, loadedBranches);
            const loadedWarehouses = whNorm.warehouses;
            const prodRec = reconcileProductsWithWarehouses(d?.products || [], loadedWarehouses, loadedBranches);

            setBranches(loadedBranches);
            setWarehouses(loadedWarehouses);
            setUsers(d?.users || []);
            setCategories(d?.categories || []);
            setUnits(d?.units || []);
            setProducts(prodRec.products);
            setPaymentMethods(d?.paymentMethods || []);
            setSalesReps(d?.salesReps || []);
            setCustomers(ensureSystemCashCustomer(d?.customers || [], d?.tenant?.id || currentTenantId).customers);
            setShifts(d?.shifts || []);
            setInvoices(d?.invoices || []);
            setSuppliers(d?.suppliers || []);
            setPurchases(d?.purchases || []);
            setWarehouseInvoices(d?.warehouseInvoices || []);
            setExpenses(d?.expenses || []);
            setAccountingVouchers(d?.accountingVouchers || []);
            setLabelTemplates(d?.labelTemplates || []);
            setPrintJobs(d?.printJobs || []);
            if (Array.isArray(d?.pushRules)) setPushRules(d.pushRules);
            setPushSubscriptions([]);
            setNotifications(d?.notifications || []);
            setApiKeys([]);
            setWebhooks([]);
            setAuditLogs(d?.auditLogs || []);
            setConflicts([]);
            if (d?.storeSettings) setStoreSettings({ ...DEFAULT_STORE_SETTINGS, ...d.storeSettings });
            setStoreSlides(Array.isArray(d?.storeSlides) ? d.storeSlides : []);
            setStoreOffers(Array.isArray(d?.storeOffers) ? d.storeOffers : []);
            setStoreCoupons(Array.isArray(d?.storeCoupons) ? d.storeCoupons : []);
            setStoreDeliveryZones(Array.isArray(d?.storeDeliveryZones) ? d.storeDeliveryZones : []);
            setStoreDrivers(Array.isArray(d?.storeDrivers) ? d.storeDrivers : []);
            setDriverSettlements(Array.isArray(d?.driverSettlements) ? d.driverSettlements : []);
            setStoreCustomers(Array.isArray(d?.storeCustomers) ? d.storeCustomers : []);
            setStoreOrders(Array.isArray(d?.storeOrders) ? d.storeOrders : []);
            setInstallmentPlans(Array.isArray(d?.installmentPlans) ? d.installmentPlans : []);
            setPurchaseOrders(Array.isArray(d?.purchaseOrders) ? d.purchaseOrders : []);
            setProductBatches(Array.isArray(d?.productBatches) ? d.productBatches : []);
            setSerialRecords(Array.isArray(d?.serialRecords) ? d.serialRecords : []);
            if (Array.isArray(d?.roleTemplates) && d.roleTemplates.length > 0) {
              setRoleTemplates(d.roleTemplates as RoleTemplate[]);
            }
            if (loadedBranches.length) {
              setCurrentBranchId((prev) =>
                loadedBranches.some((b: Branch) => b.id === prev) ? prev : loadedBranches[0].id
              );
            }
            // Do NOT touch IndexedDB offline cache when viewing a closed fiscal year file
            return;
          }
          // Non-authorized or missing archive: cleanly revert to live current year
          if (arcRes.status === 401 || arcRes.status === 403 || arcRes.status === 404) {
            activeFiscalArchiveIdRef.current = null;
            setActiveFiscalArchiveId(null);
            localStorage.removeItem('mizan_active_fiscal_archive_id');
          }
        } catch {
          // On network error, revert to normal flow safely
          activeFiscalArchiveIdRef.current = null;
          setActiveFiscalArchiveId(null);
          localStorage.removeItem('mizan_active_fiscal_archive_id');
        }
      }
    }

    await refreshSyncQueue(tenantId);
    if (!simulatedOffline && navigator.onLine) {
      const authUid = authOverride?.userId || currentUserId;
      const authSid = authOverride?.sessionId || sessionIdRef.current;
      const hasVerifiedSession = Boolean(
        authOverride?.userId && authOverride?.sessionId
          ? true
          : sessionRegisteredRef.current && authUid && authSid
      );
      if (!hasVerifiedSession) {
        try {
          const pubRes = await fetch(`/api/v1/bootstrap/public?tenantId=${encodeURIComponent(tenantId)}`, {
            headers: { 'X-Tenant-ID': tenantId },
          });
          if (pubRes.status === 403 || pubRes.status === 404) {
            if (!isTenantRetry) {
              const recoveredId = await fetchPublicTenantsAndResolve();
              if (recoveredId && recoveredId !== tenantId) {
                await hydrateTenant(recoveredId, archiveOverride, authOverride, true);
              }
            }
            return;
          }
          if (pubRes.ok) {
            const pubJson = await pubRes.json();
            const pd = pubJson?.data;
            if (pd?.tenantId) {
              setTenants((prev) => {
                const exists = prev.some((t) => t.id === pd.tenantId);
                if (!exists) {
                  const base = prev[0] || CLEAN_PLACEHOLDER_TENANT;
                  return [
                    {
                      ...base,
                      id: pd.tenantId,
                      name: pd.tenantName || base.name,
                      settings: {
                        ...base.settings,
                        currency: pd.currency || base.settings.currency,
                        ...(pd.logoUrl ? { logoDataUrl: pd.logoUrl } : {}),
                      },
                    },
                  ];
                }
                return prev.map((t) =>
                  t.id === pd.tenantId
                    ? {
                        ...t,
                        name: pd.tenantName || t.name,
                        settings: {
                          ...t.settings,
                          currency: pd.currency || t.settings.currency,
                          ...(pd.logoUrl ? { logoDataUrl: pd.logoUrl } : {}),
                        },
                      }
                    : t
                );
              });
            }
          }
        } catch {
          // ignore offline public bootstrap failure
        }
        return;
      }
      try {
        const res = await fetch(`/api/v1/bootstrap?tenantId=${encodeURIComponent(tenantId)}`, {
          headers: {
            'X-Tenant-ID': tenantId,
            'X-User-ID': authUid,
            'X-Session-ID': authSid,
          },
        });
        if (res.status === 401) {
          markSessionVerified(false);
          sessionIdRef.current = '';
          refreshTokenRef.current = '';
          localStorage.removeItem('mizan_session_id');
          localStorage.setItem('mizan_logged_in', '0');
          setIsLoggedIn(false);
          return;
        }
        if (res.ok) {
          const json = await res.json();
          if (Number.isFinite(Number(json?.revision))) {
            stateRevisionRef.current = Number(json.revision);
          }
          const d = json.data;
          if (d.tenant) {
            setTenants((prev) => prev.map((t) => (t.id === d.tenant.id ? d.tenant : t)));
          }
          const loadedBranches: Branch[] = d.branches || [];
          const whNorm = normalizeWarehousesForBranches(d.warehouses, loadedBranches);
          const loadedWarehouses = whNorm.warehouses;
          const prodRec = reconcileProductsWithWarehouses(d.products || [], loadedWarehouses, loadedBranches);

          setBranches(loadedBranches);
          setWarehouses(loadedWarehouses);
          setUsers(d.users || []);
          setCategories(d.categories || []);
          setUnits(d.units || []);
          setProducts(prodRec.products);
          setPaymentMethods(d.paymentMethods || []);
          setSalesReps(d.salesReps || []);
          setCustomers(ensureSystemCashCustomer(d.customers || [], d?.tenant?.id || currentTenantId).customers);
          setShifts(d.shifts || []);
          setInvoices(d.invoices || []);
          setSuppliers(d.suppliers || []);
          setPurchases(d.purchases || []);
          setWarehouseInvoices(d.warehouseInvoices || []);
          setExpenses(d.expenses || []);
          setAccountingVouchers(d.accountingVouchers || []);
          setLabelTemplates(d.labelTemplates || []);
          setPrintJobs(d.printJobs || []);
          if (d.pushRules && Array.isArray(d.pushRules)) {
            const existingEvents = new Set(d.pushRules.map((r: PushRule) => r.event));
            const missingDefaults = INITIAL_SEED.pushRules.filter((r) => !existingEvents.has(r.event));
            setPushRules([...d.pushRules, ...missingDefaults]);
          }
          setPushSubscriptions(d.pushSubscriptions || []);
          setNotifications(d.notifications || []);
          setApiKeys(d.apiKeys || []);
          setWebhooks(d.webhooks || []);
          setAuditLogs(d.auditLogs || []);
          setConflicts(d.conflicts || []);
          setLastSyncAt((prev) => prev ?? new Date().toISOString());
          if (d.storeSettings) setStoreSettings({ ...DEFAULT_STORE_SETTINGS, ...d.storeSettings });
          if (Array.isArray(d.storeSlides)) setStoreSlides(d.storeSlides);
          if (Array.isArray(d.storeOffers)) setStoreOffers(d.storeOffers);
          if (Array.isArray(d.storeCoupons)) setStoreCoupons(d.storeCoupons);
          if (Array.isArray(d.storeDeliveryZones)) setStoreDeliveryZones(d.storeDeliveryZones);
          if (Array.isArray(d.storeDrivers)) setStoreDrivers(d.storeDrivers);
          if (Array.isArray(d.driverSettlements)) setDriverSettlements(d.driverSettlements);
          if (Array.isArray(d.storeCustomers)) setStoreCustomers(d.storeCustomers);
          if (Array.isArray(d.storeOrders)) {
            const incomingOrders = d.storeOrders as StoreOrder[];
            setStoreOrders(incomingOrders);
            knownNewOrderIdsRef.current = new Set(incomingOrders.map((o) => o.id));
            storeOrdersInitializedRef.current = true;
          }
          let hydratedInstallmentPlans: InstallmentPlan[] = [];
          if (Array.isArray(d.installmentPlans)) {
            const serverPlans = d.installmentPlans as InstallmentPlan[];
            const instKey = buildScopedStorageKey('installment_plans_v1', tenantId);
            const localPlans = readStorageJson<InstallmentPlan[]>(instKey, []);
            if (serverPlans.length > 0) {
              hydratedInstallmentPlans = serverPlans;
              setInstallmentPlans(serverPlans);
              writeStorageJson(instKey, serverPlans);
            } else if (Array.isArray(localPlans) && localPlans.length > 0) {
              hydratedInstallmentPlans = localPlans;
              setInstallmentPlans(localPlans);
              if (currentUserId && sessionIdRef.current && sessionRegisteredRef.current) {
                fetch('/api/v1/installments', {
                  method: 'PUT',
                  headers: {
                    'Content-Type': 'application/json',
                    'X-Tenant-ID': tenantId,
                    'X-User-ID': currentUserId,
                    'X-Session-ID': sessionIdRef.current,
                  },
                  body: JSON.stringify({ plans: localPlans }),
                }).catch(() => {});
              }
            }
          }
          if (Array.isArray(d.roleTemplates) && d.roleTemplates.length > 0) {
            setRoleTemplates(d.roleTemplates as RoleTemplate[]);
          }

          // Hydrate & perform one-time localStorage -> server migration for Purchase Orders, Batches, and Serials
          const poKey = buildScopedStorageKey('purchase_orders_v1', tenantId);
          const serverPOs = Array.isArray(d.purchaseOrders) ? (d.purchaseOrders as PurchaseOrder[]) : [];
          const localPOs = readStorageJson<PurchaseOrder[]>(poKey, []);
          const effectivePOs = serverPOs.length > 0 ? serverPOs : localPOs.map((x) => ({ ...x, tenantId }));
          setPurchaseOrders(effectivePOs);
          if (serverPOs.length > 0) {
            writeStorageJson(poKey, serverPOs);
          } else if (localPOs.length > 0 && currentUserId && sessionIdRef.current && sessionRegisteredRef.current) {
            fetch('/api/v1/purchase-orders', {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                'X-Tenant-ID': tenantId,
                'X-User-ID': currentUserId,
                'X-Session-ID': sessionIdRef.current,
              },
              body: JSON.stringify({ purchaseOrders: effectivePOs }),
            }).catch(() => {});
          }

          const batchKey = buildScopedStorageKey('product_batches_v1', tenantId);
          const serialKey = buildScopedStorageKey('serial_records_v1', tenantId);
          const serverBatches = Array.isArray(d.productBatches) ? (d.productBatches as ProductBatch[]) : [];
          const serverSerials = Array.isArray(d.serialRecords) ? (d.serialRecords as SerialNumberRecord[]) : [];
          const localBatches = readStorageJson<ProductBatch[]>(batchKey, []);
          const localSerials = readStorageJson<SerialNumberRecord[]>(serialKey, []);
          const effectiveBatches = serverBatches.length > 0 ? serverBatches : localBatches.map((x) => ({ ...x, tenantId }));
          const effectiveSerials = serverSerials.length > 0 ? serverSerials : localSerials.map((x) => ({ ...x, tenantId }));
          setProductBatches(effectiveBatches);
          setSerialRecords(effectiveSerials);
          if (serverBatches.length > 0) writeStorageJson(batchKey, serverBatches);
          if (serverSerials.length > 0) writeStorageJson(serialKey, serverSerials);
          if ((serverBatches.length === 0 && localBatches.length > 0) || (serverSerials.length === 0 && localSerials.length > 0)) {
            if (currentUserId && sessionIdRef.current && sessionRegisteredRef.current) {
              fetch('/api/v1/inventory-pro', {
                method: 'PUT',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Tenant-ID': tenantId,
                  'X-User-ID': currentUserId,
                  'X-Session-ID': sessionIdRef.current,
                },
                body: JSON.stringify({ productBatches: effectiveBatches, serialRecords: effectiveSerials }),
              }).catch(() => {});
            }
          }

          // Preserve any un-synced local offline queue records overlaid on top of server bootstrap before sync finishes
          const pendingQueue = await getPendingSyncItems(tenantId);
          let finalShifts: Shift[] = d.shifts || [];
          let finalInvoices: Invoice[] = d.invoices || [];
          let finalExpenses: Expense[] = d.expenses || [];
          if (pendingQueue.length > 0) {
            const shiftIds = new Set(finalShifts.map((s) => s.id));
            const invKeys = new Set(finalInvoices.flatMap((i) => [i.id, i.uuid].filter(Boolean)));
            const expIds = new Set(finalExpenses.map((e) => e.id));
            for (const qItem of pendingQueue) {
              if (qItem.entityType === 'shift') {
                const qs = qItem.payload as Shift;
                if (qs?.id) {
                  if (!shiftIds.has(qs.id)) {
                    finalShifts = [qs, ...finalShifts];
                    shiftIds.add(qs.id);
                  } else if (qs.status === 'closed') {
                    finalShifts = finalShifts.map((s) => (s.id === qs.id ? qs : s));
                  }
                }
              } else if (qItem.entityType === 'invoice') {
                const qi = qItem.payload as Invoice;
                if (qi?.id && !invKeys.has(qi.id) && !(qi.uuid && invKeys.has(qi.uuid))) {
                  finalInvoices = [qi, ...finalInvoices];
                  invKeys.add(qi.id);
                  if (qi.uuid) invKeys.add(qi.uuid);
                }
              } else if (qItem.entityType === 'expense') {
                const qe = qItem.payload as Expense;
                if (qe?.id && !expIds.has(qe.id)) {
                  finalExpenses = [qe, ...finalExpenses];
                  expIds.add(qe.id);
                }
              }
            }
            setShifts(finalShifts);
            setInvoices(finalInvoices);
            setExpenses(finalExpenses);
          }

          if (loadedBranches.length) {
            setCurrentBranchId((prev) => (loadedBranches.some((b: Branch) => b.id === prev) ? prev : loadedBranches[0].id));
          }
          if (d.users?.length) {
            setCurrentUserId((prev) => {
              const saved = localStorage.getItem('mizan_current_user_id') || prev;
              return d.users.some((u: User) => u.id === saved) ? saved : d.users[0].id;
            });
          }

          await cacheTenantBundleOffline({
            tenantId,
            tenant: d.tenant,
            users: d.users || [],
            products: prodRec.products,
            categories: d.categories || [],
            units: d.units || [],
            branches: loadedBranches,
            warehouses: loadedWarehouses,
            paymentMethods: d.paymentMethods || [],
            salesReps: d.salesReps || [],
            customers: d.customers || [],
            suppliers: d.suppliers || [],
            shifts: finalShifts,
            invoices: finalInvoices,
            purchases: d.purchases || [],
            warehouseInvoices: d.warehouseInvoices || [],
            expenses: finalExpenses,
            accountingVouchers: d.accountingVouchers || [],
            installmentPlans: hydratedInstallmentPlans,
            labelTemplates: d.labelTemplates || [],
            notifications: d.notifications || [],
            storeOrders: d.storeOrders || [],
            storeDrivers: d.storeDrivers || [],
            driverSettlements: d.driverSettlements || [],
            storeDeliveryZones: d.storeDeliveryZones || [],
            purchaseOrders: effectivePOs,
            productBatches: effectiveBatches,
            serialRecords: effectiveSerials,
            conflicts: d.conflicts || [],
          });
          return;
        }
      } catch {
        // Fallback to Dexie IndexedDB below
      }
    }

    // Complete 100% Offline Cold-Boot Fallback from IndexedDB
    const [
      tList,
      uList,
      p,
      c,
      u,
      b,
      wh,
      pm,
      sr,
      cu,
      sup,
      sh,
      inv,
      pur,
      whInv,
      exp,
      accV,
      instList,
      tpl,
      ntf,
      stOrd,
      stDrv,
      drvSet,
      stZones,
      poList,
      batList,
      serList,
      cnfList,
    ] = await Promise.all([
      offlineDb.tenants.toArray(),
      offlineDb.users.where('tenantId').equals(tenantId).toArray(),
      offlineDb.products.where('tenantId').equals(tenantId).toArray(),
      offlineDb.categories.where('tenantId').equals(tenantId).toArray(),
      offlineDb.units.where('tenantId').equals(tenantId).toArray(),
      offlineDb.branches.where('tenantId').equals(tenantId).toArray(),
      offlineDb.warehouses.where('tenantId').equals(tenantId).toArray(),
      offlineDb.paymentMethods.where('tenantId').equals(tenantId).toArray(),
      offlineDb.salesReps.where('tenantId').equals(tenantId).toArray(),
      offlineDb.customers.where('tenantId').equals(tenantId).toArray(),
      offlineDb.suppliers.where('tenantId').equals(tenantId).toArray(),
      offlineDb.shifts.where('tenantId').equals(tenantId).toArray(),
      offlineDb.invoices.where('tenantId').equals(tenantId).toArray(),
      offlineDb.purchases.where('tenantId').equals(tenantId).toArray(),
      offlineDb.warehouseInvoices.where('tenantId').equals(tenantId).toArray(),
      offlineDb.expenses.where('tenantId').equals(tenantId).toArray(),
      offlineDb.accountingVouchers.where('tenantId').equals(tenantId).toArray(),
      offlineDb.installmentPlans.where('tenantId').equals(tenantId).toArray(),
      offlineDb.labelTemplates.where('tenantId').equals(tenantId).toArray(),
      offlineDb.notifications.where('tenantId').equals(tenantId).toArray(),
      offlineDb.storeOrders.where('tenantId').equals(tenantId).toArray(),
      offlineDb.storeDrivers.where('tenantId').equals(tenantId).toArray(),
      offlineDb.driverSettlements.where('tenantId').equals(tenantId).toArray(),
      offlineDb.storeDeliveryZones.where('tenantId').equals(tenantId).toArray(),
      offlineDb.purchaseOrders.where('tenantId').equals(tenantId).toArray(),
      offlineDb.productBatches.where('tenantId').equals(tenantId).toArray(),
      offlineDb.serialRecords.where('tenantId').equals(tenantId).toArray(),
      offlineDb.conflicts.where('tenantId').equals(tenantId).toArray(),
    ]);
    if (tList.length) setTenants(tList);
    if (uList.length) {
      setUsers(uList);
      setCurrentUserId((prev) => {
        const saved = localStorage.getItem('mizan_current_user_id') || prev;
        return uList.some((usr) => usr.id === saved) ? saved : uList[0].id;
      });
    }
    if (b.length) {
      setBranches(b);
      setCurrentBranchId(b[0].id);
    }
    const effectiveBranches = b.length ? b : IS_PROD_BUILD ? [CLEAN_PLACEHOLDER_BRANCH] : INITIAL_SEED.branches;
    const whNorm = normalizeWarehousesForBranches(wh.length ? wh : undefined, effectiveBranches);
    if (wh.length) setWarehouses(whNorm.warehouses);
    if (p.length) {
      setProducts(reconcileProductsWithWarehouses(p, whNorm.warehouses, effectiveBranches).products);
    }
    if (c.length) setCategories(c);
    if (u.length) setUnits(u);
    if (pm.length) setPaymentMethods(pm);
    if (sr.length) setSalesReps(sr);
    if (cu.length) {
      const cashTid = cu[0]?.tenantId || currentTenant?.id || 'tenant_main';
      setCustomers(ensureSystemCashCustomer(cu, cashTid).customers);
    }
    if (sup.length) setSuppliers(sup);
    if (sh.length) setShifts(sh);
    if (inv.length) setInvoices(inv);
    if (pur.length) setPurchases(pur);
    if (whInv.length) setWarehouseInvoices(whInv);
    if (exp.length) setExpenses(exp);
    if (accV.length) setAccountingVouchers(accV);
    if (instList.length) setInstallmentPlans(instList);
    if (tpl.length) setLabelTemplates(tpl);
    if (ntf.length) setNotifications(ntf);
    if (stOrd.length) setStoreOrders(stOrd);
    if (stDrv.length) setStoreDrivers(stDrv);
    if (drvSet.length) setDriverSettlements(drvSet);
    if (stZones.length) setStoreDeliveryZones(stZones);
    if (poList.length) setPurchaseOrders(poList);
    if (batList.length) setProductBatches(batList);
    if (serList.length) setSerialRecords(serList);
    if (cnfList.length) setConflicts(cnfList);
  }, [currentUserId, fetchPublicTenantsAndResolve, refreshSyncQueue, simulatedOffline]);

  const tenantBootstrapCompletedRef = useRef<boolean>(false);
  const refreshAllTenantsRef = useRef(refreshAllTenants);
  refreshAllTenantsRef.current = refreshAllTenants;
  const hydrateTenantRef = useRef(hydrateTenant);
  hydrateTenantRef.current = hydrateTenant;
  const simulatedOfflineRef = useRef(simulatedOffline);
  simulatedOfflineRef.current = simulatedOffline;

  // Sequential startup: install/status -> tenants/public -> resolve valid tenant -> hydrateTenant
  useEffect(() => {
    if (tenantBootstrapCompletedRef.current) return;
    let cancelled = false;

    const runInitialTenantBootstrap = async () => {
      if (simulatedOfflineRef.current || !navigator.onLine) {
        let offlineTenantId = '';
        try {
          const cachedTenants = await offlineDb.tenants.toArray();
          if (cachedTenants.length > 0) {
            if (!cancelled) setTenants(cachedTenants);
            offlineTenantId = resolvePreferredTenantId(cachedTenants);
          }
        } catch {
          // ignore IndexedDB errors
        }
        if (!offlineTenantId) {
          try {
            offlineTenantId = localStorage.getItem(CURRENT_TENANT_STORAGE_KEY) || '';
          } catch {
            // ignore
          }
        }
        if (!offlineTenantId && !IS_PROD_BUILD) {
          offlineTenantId = INITIAL_SEED.tenants[0].id;
        }
        if (!cancelled && offlineTenantId) {
          tenantBootstrapCompletedRef.current = true;
          setCurrentTenantId(offlineTenantId);
          await hydrateTenantRef.current(offlineTenantId);
        }
        return;
      }

      // 1) Check installation status first so fresh installs never call tenants/public or bootstrap/public
      try {
        const statusRes = await fetch('/api/v1/install/status');
        if (statusRes.ok) {
          const statusJson = await statusRes.json().catch(() => null);
          if (statusJson && statusJson.installed === false) {
            if (!cancelled) tenantBootstrapCompletedRef.current = true;
            return;
          }
        }
      } catch {
        // Offline or unreachable — fall back to cached tenants below
      }

      if (cancelled) return;

      // 2) Resolve active tenant from public list before calling bootstrap/public
      const resolvedTenantId = await refreshAllTenantsRef.current();
      if (cancelled || !resolvedTenantId) return;

      tenantBootstrapCompletedRef.current = true;

      // 3) Hydrate only after a valid tenantId is resolved
      await hydrateTenantRef.current(resolvedTenantId);
    };

    void runInitialTenantBootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const currentTenant = useMemo(() => {
    const raw = tenants.find((t) => t.id === currentTenantId) || tenants[0];
    if (!raw) return raw;
    return {
      ...raw,
      settings: {
        ...raw.settings,
        allowNegativeStock: raw.settings.allowNegativeStock ?? true,
        installmentsEnabled: raw.settings.installmentsEnabled ?? true,
        posShowQuickShortcuts: raw.settings.posShowQuickShortcuts ?? true,
        invoiceSystemMode: raw.settings.invoiceSystemMode || 'thermal_only',
        defaultPrintFormat: raw.settings.defaultPrintFormat || 'thermal',
        invoicePrintTemplates: mergeInvoicePrintTemplates(raw.settings.invoicePrintTemplates),
        salesRepCommissionSchemes: raw.settings.salesRepCommissionSchemes || [],
        uiTheme: normalizeUiTheme(raw.settings.uiTheme),
      },
    };
  }, [tenants, currentTenantId]);

  // Apply persisted tenant UI theme tokens immediately whenever theme or darkMode changes
  useEffect(() => {
    const applied = applyUiThemeToDocument(currentTenant?.settings?.uiTheme, darkMode);
    cacheUiTheme(applied);
  }, [currentTenant?.settings?.uiTheme, darkMode]);

  const salesRepCommissionSchemes = useMemo(
    () => currentTenant?.settings?.salesRepCommissionSchemes || [],
    [currentTenant]
  );

  const currentUser = useMemo(
    () => users.find((u) => u.id === currentUserId) || users[0] || (IS_PROD_BUILD ? CLEAN_PLACEHOLDER_USER : INITIAL_SEED.users[0]),
    [users, currentUserId]
  );

  const currentBranch = useMemo(() => {
    if (currentUser.branchId !== 'all') {
      const assigned = branches.find((b) => b.id === currentUser.branchId);
      if (assigned) return assigned;
    }
    return branches.find((b) => b.id === currentBranchId) || branches[0] || (IS_PROD_BUILD ? CLEAN_PLACEHOLDER_BRANCH : INITIAL_SEED.branches[0]);
  }, [branches, currentBranchId, currentUser.branchId]);

  const isSuperAdmin = currentUser.role === 'super_admin';

  // Ensure non-Super-Admin users can never stay inside a closed fiscal year file
  useEffect(() => {
    if (isLoggedIn && !isSuperAdmin && activeFiscalArchiveId && currentTenantId) {
      activeFiscalArchiveIdRef.current = null;
      setActiveFiscalArchiveId(null);
      localStorage.removeItem('mizan_active_fiscal_archive_id');
      void hydrateTenant(currentTenantId, null);
    }
  }, [activeFiscalArchiveId, currentTenantId, hydrateTenant, isLoggedIn, isSuperAdmin]);

  const activeFiscalArchiveMeta = useMemo<FiscalYearArchiveMeta | null>(() => {
    if (!activeFiscalArchiveId || !isSuperAdmin) return null;
    const list = currentTenant?.settings?.fiscalArchives || [];
    return list.find((a) => a.id === activeFiscalArchiveId) || null;
  }, [activeFiscalArchiveId, currentTenant?.settings?.fiscalArchives, isSuperAdmin]);

  const switchFiscalArchive = useCallback(
    async (_archiveId: string | null) => {
      notifyToast(
        'warning',
        'لا يمكن التنقل بين السنة الحالية والسنوات المالية المغلقة من داخل التطبيق. يرجى تسجيل الخروج والدخول للسنة المطلوبة عبر شاشة الدخول بكلمة المرور أو رمز PIN.'
      );
    },
    [notifyToast]
  );

  useEffect(() => {
    setExcelExportContext({
      companyName: currentTenant?.name || '',
      branchName: currentBranch?.name || '',
      userName: currentUser?.name || '',
      currency: currentTenant?.settings?.currency || 'د.ك',
      decimals: currentTenant?.settings?.decimals ?? 3,
    });
  }, [
    currentTenant?.name,
    currentTenant?.settings?.currency,
    currentTenant?.settings?.decimals,
    currentBranch?.name,
    currentUser?.name,
  ]);

  const can = useCallback(
    (permission: PermissionKey) => {
      if (currentUser.role === 'super_admin') return true;
      if (Array.isArray(currentUser.customPermissions)) {
        return currentUser.customPermissions.includes(permission);
      }
      const customTpl = roleTemplates.find((t) => t.roleKey === currentUser.role);
      if (customTpl) {
        return customTpl.permissions.includes(permission);
      }
      return hasPermission(currentUser.role, permission, currentUser.customPermissions);
    },
    [currentUser.customPermissions, currentUser.role, roleTemplates]
  );

  const isBranchManager = useMemo(
    () =>
      !isSuperAdmin &&
      currentUser.role !== 'sales_rep' &&
      (currentUser.role === 'branch_manager' || currentUser.role === 'tenant_admin' || can('shift.view_all')),
    [can, currentUser.role, isSuperAdmin]
  );

  const isSalesRep = useMemo(
    () =>
      !isSuperAdmin &&
      currentUser.role !== 'tenant_admin' &&
      currentUser.role !== 'branch_manager' &&
      (currentUser.role === 'sales_rep' || can('sales_reps.view_own')),
    [can, currentUser.role, isSuperAdmin]
  );

  const linkedSalesRepId = useMemo(() => {
    if (currentUser.salesRepId) {
      const exists = salesReps.some((r) => r.id === currentUser.salesRepId && r.tenantId === currentTenant.id);
      if (exists) return currentUser.salesRepId;
    }
    const normalizedName = currentUser.name.trim().toLowerCase();
    if (!normalizedName) return null;
    const byName = salesReps.find(
      (r) => r.tenantId === currentTenant.id && r.name.trim().toLowerCase() === normalizedName
    );
    return byName?.id || null;
  }, [currentTenant.id, currentUser.name, currentUser.salesRepId, salesReps]);

  const canAccessShift = useCallback(
    (shift: Shift) => {
      if (isSuperAdmin) return true;
      if (isBranchManager) {
        return shift.branchId === currentBranch.id;
      }
      return shift.userId === currentUser.id && shift.branchId === currentBranch.id;
    },
    [currentBranch.id, currentUser.id, isBranchManager, isSuperAdmin]
  );

  const canAccessRecord = useCallback(
    (record: { userId?: string | null; branchId?: string | null; salesRepId?: string | null; customerId?: string | null }) => {
      if (isSuperAdmin || currentUser.role === 'tenant_admin') return true;
      if (!isSalesRep && (currentUser.role === 'branch_manager' || can('invoice.view_all'))) {
        return !record.branchId || record.branchId === currentBranch.id;
      }
      if (record.branchId && record.branchId !== currentBranch.id) return false;
      if (isSalesRep) {
        if (linkedSalesRepId && record.salesRepId && record.salesRepId === linkedSalesRepId) {
          return true;
        }
        if (linkedSalesRepId && record.customerId) {
          const cust = customers.find((c) => c.id === record.customerId);
          if (cust?.salesRepId === linkedSalesRepId) return true;
        }
        if (record.userId && record.userId === currentUser.id) return true;
        return false;
      }
      return Boolean(record.userId && record.userId === currentUser.id);
    },
    [can, currentBranch.id, currentUser.id, currentUser.role, customers, isSalesRep, isSuperAdmin, linkedSalesRepId]
  );

  const forceRemoteLogout = useCallback(
    (activeDeviceLabel?: string, customMessage?: string) => {
      markSessionVerified(false);
      setSessionBootChecking(false);
      setSessionBootState('error');
      const msg =
        customMessage ||
        `تم تسجيل الدخول بحسابك من جهاز آخر${activeDeviceLabel ? ` (${activeDeviceLabel})` : ''}، لذا تم تسجيل خروجك تلقائياً.`;
      setSessionBootError(msg);
      sessionIdRef.current = '';
      refreshTokenRef.current = '';
      localStorage.removeItem('mizan_session_id');
      localStorage.setItem('mizan_logged_in', '0');
      setIsLoggedIn(false);
      notifyToast('warning', msg);
    },
    [markSessionVerified, notifyToast]
  );

  const forceManualLogin = useCallback(() => {
    forceRemoteLogout(undefined, 'يرجى تسجيل الدخول يدوياً.');
    setSessionBootState('ok');
    setSessionBootError(null);
  }, [forceRemoteLogout]);

  const refreshServerSession = useCallback(
    async (userId?: string): Promise<boolean> => {
      if (!isOnline) return true;
      if (!currentTenant.id) return false;
      try {
        const res = await fetch('/api/v1/auth/refresh-session', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'fetch',
            'X-Tenant-ID': currentTenant.id,
          },
          body: JSON.stringify({
            userId: userId || currentUserId || undefined,
            ...(refreshTokenRef.current ? { refreshToken: refreshTokenRef.current } : {}),
          }),
        });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            forceRemoteLogout(undefined, 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول.');
          }
          return false;
        }
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          refreshToken?: string;
          data?: { sessionId?: string };
          user?: { id?: string };
        } | null;
        if (!json?.success || !json.data?.sessionId) {
          return false;
        }
        const resolvedUid = json.user?.id || userId || currentUserId;
        const resolvedSid = json.data.sessionId;
        sessionIdRef.current = resolvedSid;
        if (typeof json.refreshToken === 'string' && json.refreshToken) {
          refreshTokenRef.current = json.refreshToken;
        }
        markSessionVerified(true);
        localStorage.setItem('mizan_session_id', resolvedSid);
        if (resolvedUid) {
          localStorage.setItem('mizan_current_user_id', resolvedUid);
          localStorage.setItem(
            'mizan_active_user_session',
            JSON.stringify({ userId: resolvedUid, sessionId: resolvedSid, ts: Date.now() })
          );
          void hydrateTenant(currentTenant.id, undefined, { userId: resolvedUid, sessionId: resolvedSid });
        }
        return true;
      } catch {
        // Offline / transient network fallback
        return true;
      }
    },
    [currentTenant.id, currentUserId, forceRemoteLogout, hydrateTenant, isOnline, markSessionVerified]
  );

  const registerServerSession = useCallback(
    async (userId: string, options?: { isAdminSwitch?: boolean }): Promise<boolean> => {
      const prevUserId = currentUserId;
      const prevSessionId = sessionIdRef.current;
      const sid = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

      if (!isOnline) {
        sessionIdRef.current = sid;
        sessionRegisteredRef.current = true;
        localStorage.setItem('mizan_session_id', sid);
        localStorage.setItem('mizan_current_user_id', userId);
        localStorage.setItem('mizan_active_user_session', JSON.stringify({ userId, sessionId: sid, ts: Date.now() }));
        return true;
      }

      if (!currentTenant.id) return false;
      sessionRegisteredRef.current = false;
      try {
        const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
        const browserHint = ua.includes('Edg')
          ? 'Edge'
          : ua.includes('Chrome')
          ? 'Chrome'
          : ua.includes('Firefox')
          ? 'Firefox'
          : ua.includes('Safari')
          ? 'Safari'
          : 'متصفح';
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
          'X-Tenant-ID': currentTenant.id,
        };
        if (prevUserId && prevSessionId) {
          headers['X-User-ID'] = prevUserId;
          headers['X-Session-ID'] = prevSessionId;
        }
        const res = await fetch('/api/v1/auth/login-session', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            userId,
            sessionId: sid,
            deviceId,
            deviceLabel: `${browserHint} · ${deviceId}`,
          }),
        });
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
          if (res.status === 401 && !options?.isAdminSwitch) {
            forceRemoteLogout(undefined, errJson.message || 'يلزم إعادة تسجيل الدخول للمتابعة.');
          } else if (options?.isAdminSwitch) {
            notifyToast('error', errJson.message || 'تعذر تسجيل جلسة المستخدم الجديد على الخادم.');
          }
          return false;
        }
        const okJson = (await res.json().catch(() => null)) as {
          data?: { sessionId?: string };
          refreshToken?: string;
        } | null;
        const resolvedSid = okJson?.data?.sessionId || sid;
        sessionIdRef.current = resolvedSid;
        if (typeof okJson?.refreshToken === 'string' && okJson.refreshToken) {
          refreshTokenRef.current = okJson.refreshToken;
        }
        markSessionVerified(true);
        localStorage.setItem('mizan_session_id', resolvedSid);
        localStorage.setItem('mizan_current_user_id', userId);
        localStorage.setItem('mizan_active_user_session', JSON.stringify({ userId, sessionId: resolvedSid, ts: Date.now() }));
        return true;
      } catch {
        // Offline / transient network fallback
        sessionIdRef.current = sid;
        markSessionVerified(true);
        localStorage.setItem('mizan_session_id', sid);
        localStorage.setItem('mizan_current_user_id', userId);
        localStorage.setItem('mizan_active_user_session', JSON.stringify({ userId, sessionId: sid, ts: Date.now() }));
        return true;
      }
    },
    [currentTenant.id, currentUserId, deviceId, forceRemoteLogout, isOnline, markSessionVerified, notifyToast]
  );

  // Clear boot check when offline/logged out or after safety timeout so offline mode never hangs
  useEffect(() => {
    if (!sessionBootChecking) return;
    if (!isLoggedIn || !isOnline) {
      setSessionBootChecking(false);
      setSessionBootState('ok');
      return;
    }
    const timer = window.setTimeout(() => {
      if (sessionBootChecking) {
        setSessionBootChecking(false);
        setSessionBootState('error');
        setSessionBootError('تعذر الاتصال بالخادم — انتهت مهلة التحقق من الجلسة (10 ثوانٍ).');
      }
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, isOnline, sessionBootChecking]);

  // Restore/validate active session on mount using refresh cookie (never unauthenticated login-session or blind 401 refresh)
  useEffect(() => {
    if (!isLoggedIn) {
      setSessionBootChecking(false);
      setSessionBootState('ok');
      return;
    }
    if (!currentUserId || !currentTenantId) return;
    if (!sessionIdRef.current) {
      if (!isOnline) {
        setSessionBootChecking(false);
        setSessionBootState('ok');
        return;
      }
      fetch(`/api/v1/auth/session-status?userId=${encodeURIComponent(currentUserId)}`, {
        credentials: 'include',
      })
        .then((r) => (r.ok ? r.json() : null))
        .then(async (json) => {
          if (json?.canRefresh || refreshTokenRef.current) {
            await refreshServerSession(currentUserId);
            setSessionBootState('ok');
            setSessionBootError(null);
          } else {
            markSessionVerified(false);
            localStorage.setItem('mizan_logged_in', '0');
            setIsLoggedIn(false);
            setSessionBootState('error');
            setSessionBootError('انتهت الجلسة — سجّل الدخول مجدداً.');
          }
        })
        .catch(() => {
          setSessionBootState('error');
          setSessionBootError('تعذر الاتصال بالخادم — تحقق من الشبكة أو الاتصال.');
        })
        .finally(() => {
          setSessionBootChecking(false);
        });
      return;
    }
    if (!sessionRegisteredRef.current && isOnline) {
      fetch(
        `/api/v1/auth/session-status?userId=${encodeURIComponent(currentUserId)}&sessionId=${encodeURIComponent(sessionIdRef.current)}`,
        { credentials: 'include' }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then(async (json) => {
          if (!json) {
            sessionRegisteredRef.current = true;
            setSessionBootState('ok');
            setSessionBootError(null);
            return;
          }
          if (!json.valid) {
            if (json.reason === 'replaced_by_other_device') {
              forceRemoteLogout(json.activeDeviceLabel, 'تم تسجيل الدخول من جهاز آخر — سجّل الدخول مجدداً.');
            } else if (json.canRefresh || refreshTokenRef.current) {
              await refreshServerSession(currentUserId);
              setSessionBootState('ok');
              setSessionBootError(null);
            } else {
              forceRemoteLogout(undefined, 'انتهت الجلسة — سجّل الدخول مجدداً.');
            }
          } else {
            markSessionVerified(true);
            setSessionBootState('ok');
            setSessionBootError(null);
            void hydrateTenant(currentTenantId, undefined, { userId: currentUserId, sessionId: sessionIdRef.current });
          }
        })
        .catch(() => {
          markSessionVerified(true);
          setSessionBootState('ok');
          setSessionBootError(null);
        })
        .finally(() => {
          setSessionBootChecking(false);
        });
    } else {
      setSessionBootChecking(false);
      setSessionBootState('ok');
    }
  }, [currentTenantId, currentUserId, forceRemoteLogout, hydrateTenant, isLoggedIn, isOnline, markSessionVerified, refreshServerSession]);

  // Continuous single-session heartbeat + instant storage/focus check to kick out superseded sessions
  useEffect(() => {
    if (!isLoggedIn || !currentUserId) return;

    const checkSession = async () => {
      if (!isOnline || !sessionIdRef.current || !sessionRegisteredRef.current) return;
      try {
        const res = await fetch(
          `/api/v1/auth/session-status?userId=${encodeURIComponent(currentUserId)}&sessionId=${encodeURIComponent(sessionIdRef.current)}`,
          { credentials: 'include' }
        );
        if (!res.ok) return;
        const json = await res.json();
        if (json && json.valid === false) {
          if (json.reason === 'session_expired' && (json.canRefresh || refreshTokenRef.current)) {
            await refreshServerSession(currentUserId);
          } else if (json.reason === 'session_expired') {
            forceRemoteLogout(undefined, 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول.');
          } else {
            forceRemoteLogout(json.activeDeviceLabel);
          }
        }
      } catch {
        // ignore transient network errors
      }
    };

    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === 'mizan_active_user_session' && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as { userId?: string; sessionId?: string };
          if (parsed.userId === currentUserId && parsed.sessionId && parsed.sessionId !== sessionIdRef.current) {
            forceRemoteLogout('نافذة أخرى');
          }
        } catch {
          // ignore
        }
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkSession();
      }
    };

    const timer = window.setInterval(checkSession, 15000);
    window.addEventListener('focus', checkSession);
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', checkSession);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUserId, forceRemoteLogout, isLoggedIn, isOnline, refreshServerSession]);

  const login = useCallback(
    (userId: string, serverSessionId?: string, fiscalArchiveId?: string | null, refreshToken?: string) => {
      const targetArchive = fiscalArchiveId || null;
      setCurrentUserId(userId);
      const found = users.find((u) => u.id === userId);
      if (found && found.branchId !== 'all') {
        setCurrentBranchId(found.branchId);
      }
      activeFiscalArchiveIdRef.current = targetArchive;
      setActiveFiscalArchiveId(targetArchive);
      if (targetArchive) {
        localStorage.setItem('mizan_active_fiscal_archive_id', targetArchive);
      } else {
        localStorage.removeItem('mizan_active_fiscal_archive_id');
      }
      if (typeof refreshToken === 'string' && refreshToken) {
        refreshTokenRef.current = refreshToken;
      }
      if (serverSessionId) {
        sessionIdRef.current = serverSessionId;
        markSessionVerified(true);
        localStorage.setItem('mizan_session_id', serverSessionId);
        localStorage.setItem('mizan_active_user_session', JSON.stringify({ userId, sessionId: serverSessionId, ts: Date.now() }));
      }
      localStorage.setItem('mizan_logged_in', '1');
      localStorage.setItem('mizan_current_user_id', userId);
      setSessionBootChecking(false);
      setIsLoggedIn(true);
      if (found?.role === 'driver') {
        setActiveTab('driver_portal');
        setActiveSubTab(null);
      } else {
        setActiveTab('dashboard');
        setActiveSubTab(null);
      }
      if (isOnline && serverSessionId) {
        void hydrateTenant(currentTenantId, targetArchive, { userId, sessionId: serverSessionId });
      } else if (isOnline) {
        void hydrateTenant(currentTenantId, targetArchive);
      }
      if (!serverSessionId) {
        if (isOnline) {
          void refreshServerSession(userId);
        } else {
          void registerServerSession(userId);
        }
      }
    },
    [currentTenantId, hydrateTenant, isOnline, markSessionVerified, refreshServerSession, registerServerSession, users]
  );

  const logout = useCallback(() => {
    const uid = currentUserId;
    const sid = sessionIdRef.current;
    markSessionVerified(false);
    setSessionBootChecking(false);
    sessionIdRef.current = '';
    refreshTokenRef.current = '';
    activeFiscalArchiveIdRef.current = null;
    setActiveFiscalArchiveId(null);
    localStorage.removeItem('mizan_active_fiscal_archive_id');
    localStorage.removeItem('mizan_session_id');
    localStorage.setItem('mizan_logged_in', '0');
    setActiveTab('dashboard');
    setActiveSubTab(null);
    setIsLoggedIn(false);
    if (isOnline) {
      fetch('/api/v1/auth/logout-session', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        body: JSON.stringify({ userId: uid || undefined, sessionId: sid || undefined }),
      }).catch(() => {});
    }
  }, [currentUserId, isOnline]);

  useEffect(() => {
    try {
      localStorage.setItem('mizan_role_templates_v2', JSON.stringify(roleTemplates));
    } catch {
      // ignore storage quota
    }
    if (isOnline && isLoggedIn && isSuperAdmin && currentTenant.id && currentUserId && sessionIdRef.current && sessionRegisteredRef.current) {
      fetch('/api/v1/role-templates', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant-ID': currentTenant.id,
          'X-User-ID': currentUserId,
          'X-Session-ID': sessionIdRef.current,
        },
        body: JSON.stringify({ roleTemplates }),
      }).catch(() => {});
    }
  }, [currentTenant.id, currentUserId, isLoggedIn, isOnline, isSuperAdmin, roleTemplates]);

  const addRoleTemplate = useCallback((name: string, description: string, permissions: PermissionKey[]) => {
    if (!isSuperAdmin) {
      notifyToast('error', 'فقط السوبر أدمن يمكنه إنشاء قوالب الصلاحيات.');
      return;
    }
    const tpl: RoleTemplate = {
      id: `tpl_${Date.now().toString(36)}`,
      name,
      description,
      permissions,
      isSystem: false,
    };
    setRoleTemplates((prev) => [...prev, tpl]);
    notifyToast('success', `تم إنشاء قالب الصلاحيات "${name}" بنجاح.`);
  }, [isSuperAdmin, notifyToast]);

  const updateRoleTemplate = useCallback((id: string, name: string, description: string, permissions: PermissionKey[]) => {
    if (!isSuperAdmin) {
      notifyToast('error', 'فقط السوبر أدمن يمكنه تعديل قوالب الصلاحيات.');
      return;
    }
    setRoleTemplates((prev) =>
      prev.map((t) => (t.id === id ? { ...t, name, description, permissions } : t))
    );
    notifyToast('success', `تم تحديث قالب الصلاحيات "${name}".`);
  }, [isSuperAdmin, notifyToast]);

  const deleteRoleTemplate = useCallback((id: string) => {
    if (!isSuperAdmin) {
      notifyToast('error', 'فقط السوبر أدمن يمكنه حذف قوالب الصلاحيات.');
      return;
    }
    setRoleTemplates((prev) => prev.filter((t) => t.id !== id));
    notifyToast('info', 'تم حذف قالب الصلاحيات.');
  }, [isSuperAdmin, notifyToast]);

  const formatMoney = useCallback(
    (val: number) => {
      const dec = currentTenant.settings.decimals;
      return `${val.toFixed(dec)} ${currentTenant.settings.currency}`;
    },
    [currentTenant]
  );

  const getAuthHeaders = useCallback(
    (extra?: Record<string, string>): Record<string, string> => {
      const headers: Record<string, string> = {
        'X-Tenant-ID': currentTenant.id,
        ...(extra || {}),
      };
      if (currentUserId && sessionIdRef.current) {
        headers['X-User-ID'] = currentUserId;
        headers['X-Session-ID'] = sessionIdRef.current;
      }
      if (activeFiscalArchiveIdRef.current) {
        headers['X-Fiscal-Archive-Id'] = activeFiscalArchiveIdRef.current;
      }
      return headers;
    },
    [currentTenant.id, currentUserId]
  );

  const syncPartialToOfflineCache = useCallback(
    async (partial: Record<string, unknown>, deletedIds?: Record<string, string[]>) => {
      if (activeFiscalArchiveIdRef.current) return;
      try {
        const tenantId = currentTenant.id;
        const syncTable = async <T extends { id: string }>(
          table: { where: (idx: string) => { equals: (val: string) => { delete: () => Promise<unknown> } }; bulkPut: (rows: T[]) => Promise<unknown> },
          rows?: unknown
        ) => {
          if (!Array.isArray(rows)) return;
          await table.where('tenantId').equals(tenantId).delete();
          if (rows.length > 0) await table.bulkPut(rows as T[]);
        };
        if (Array.isArray(partial.tenants)) {
          await offlineDb.tenants.bulkPut(partial.tenants as Tenant[]);
        }
        const sanitizedOfflineUsers = Array.isArray(partial.users)
          ? (partial.users as User[]).map((u) => {
              const { password: _pwd, ...rest } = u;
              const mode = resolveEffectiveUserAuthMode(u);
              return {
                ...rest,
                authMode: mode,
                pinCode: '',
                hasPin: mode === 'password' ? false : Boolean(u.hasPin || (u.pinCode && u.pinCode.trim())),
                hasPassword: mode === 'pin' ? false : Boolean(u.hasPassword || (typeof u.password === 'string' && u.password.length > 0)),
              };
            })
          : undefined;
        await Promise.all([
          syncTable<User>(offlineDb.users, sanitizedOfflineUsers),
          syncTable<Product>(offlineDb.products, partial.products),
          syncTable<Category>(offlineDb.categories, partial.categories),
          syncTable<Unit>(offlineDb.units, partial.units),
          syncTable<Branch>(offlineDb.branches, partial.branches),
          syncTable<Warehouse>(offlineDb.warehouses, partial.warehouses),
          syncTable<PaymentMethod>(offlineDb.paymentMethods, partial.paymentMethods),
          syncTable<SalesRep>(offlineDb.salesReps, partial.salesReps),
          syncTable<Customer>(offlineDb.customers, partial.customers),
          syncTable<Supplier>(offlineDb.suppliers, partial.suppliers),
          syncTable<Shift>(offlineDb.shifts, partial.shifts),
          syncTable<Invoice>(offlineDb.invoices, partial.invoices),
          syncTable<PurchaseInvoice>(offlineDb.purchases, partial.purchases),
          syncTable<PurchaseOrder>(offlineDb.purchaseOrders, partial.purchaseOrders),
          syncTable<WarehouseInvoice>(offlineDb.warehouseInvoices, partial.warehouseInvoices),
          syncTable<ProductBatch>(offlineDb.productBatches, partial.productBatches),
          syncTable<SerialNumberRecord>(offlineDb.serialRecords, partial.serialRecords),
          syncTable<Expense>(offlineDb.expenses, partial.expenses),
          syncTable<AccountingVoucher>(offlineDb.accountingVouchers, partial.accountingVouchers),
          syncTable<InstallmentPlan>(offlineDb.installmentPlans, partial.installmentPlans),
          syncTable<LabelTemplate>(offlineDb.labelTemplates, partial.labelTemplates),
          syncTable<AppNotification>(offlineDb.notifications, partial.notifications),
          syncTable<StoreOrder>(offlineDb.storeOrders, partial.storeOrders),
          syncTable<StoreDriver>(offlineDb.storeDrivers, partial.storeDrivers),
          syncTable<DriverSettlement>(offlineDb.driverSettlements, partial.driverSettlements),
          syncTable<StoreDeliveryZone>(offlineDb.storeDeliveryZones, partial.storeDeliveryZones),
          syncTable<ConflictRecord>(offlineDb.conflicts, partial.conflicts),
        ]);
        if (deletedIds) {
          if (deletedIds.invoices?.length) await offlineDb.invoices.bulkDelete(deletedIds.invoices);
          if (deletedIds.customers?.length) await offlineDb.customers.bulkDelete(deletedIds.customers);
        }
      } catch {
        // ignore IndexedDB cache write errors
      }
    },
    [currentTenant.id]
  );

  const enqueueStatePatchOffline = useCallback(
    async (
      partial: Record<string, unknown>,
      options?: { deletedIds?: Record<string, string[]>; actionLabel?: string }
    ) => {
      await enqueueStatePatchOperation({
        tenantId: currentTenant.id,
        deviceId,
        expectedRevision: stateRevisionRef.current,
        partial,
        options,
        onSyncQueueRefreshed: refreshSyncQueue,
      });
    },
    [currentTenant.id, deviceId, refreshSyncQueue]
  );

  const persistSnapshotToServer = useCallback(
    async (
      partial: Record<string, unknown>,
      options?: { deletedIds?: Record<string, string[]>; actionLabel?: string }
    ) => {
      const archiveId = activeFiscalArchiveIdRef.current;
      const exec = () =>
        persistTenantStatePatch({
          tenantId: currentTenant.id,
          deviceId,
          clientId: clientIdRef.current,
          expectedRevision: stateRevisionRef.current,
          archiveId,
          isOnline,
          partial,
          options,
          getAuthHeaders,
          onRevisionUpdated: (nextRev) => {
            stateRevisionRef.current = archiveId
              ? nextRev
              : Math.max(stateRevisionRef.current, nextRev);
          },
          onSessionReplaced: forceRemoteLogout,
          onSyncQueueRefreshed: refreshSyncQueue,
          onConflictWarning: (msg) => notifyToast('info', msg),
          onErrorToast: (msg) => notifyToast('error', msg),
          onCachePartial: syncPartialToOfflineCache,
        });
      if (archiveId || !isOnline) {
        await exec();
        return;
      }
      const queued = persistQueueRef.current.then(exec, exec);
      persistQueueRef.current = queued.catch(() => {});
      await queued;
    },
    [currentTenant.id, deviceId, forceRemoteLogout, getAuthHeaders, isOnline, notifyToast, refreshSyncQueue, syncPartialToOfflineCache]
  );

  const savePurchaseOrders = useCallback(
    (next: PurchaseOrder[]) => {
      const normalized = next.map((po) => ({ ...po, tenantId: currentTenant.id }));
      setPurchaseOrders(normalized);
      if (activeFiscalArchiveIdRef.current) {
        void persistSnapshotToServer({ purchaseOrders: normalized }, { actionLabel: 'أوامر الشراء' });
        return;
      }
      writeStorageJson(buildScopedStorageKey('purchase_orders_v1', currentTenant.id), normalized);
      offlineDb.purchaseOrders
        .where('tenantId')
        .equals(currentTenant.id)
        .delete()
        .then(() => {
          if (normalized.length) return offlineDb.purchaseOrders.bulkPut(normalized);
        })
        .catch(() => {});
      if (isOnline) {
        fetch('/api/v1/purchase-orders', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ purchaseOrders: normalized }),
        })
          .then(async (res) => {
            if (res.status === 401) {
              const errJson = await res.json().catch(() => ({}));
              if (errJson?.code === 'SESSION_REPLACED') forceRemoteLogout(errJson.activeDeviceLabel);
              return;
            }
            if (!res.ok && res.status >= 500) {
              return enqueueStatePatchOffline({ purchaseOrders: normalized }, { actionLabel: 'أوامر الشراء' });
            }
          })
          .catch(() => enqueueStatePatchOffline({ purchaseOrders: normalized }, { actionLabel: 'أوامر الشراء' }));
      } else {
        void enqueueStatePatchOffline({ purchaseOrders: normalized }, { actionLabel: 'أوامر الشراء' });
      }
    },
    [currentTenant.id, enqueueStatePatchOffline, forceRemoteLogout, getAuthHeaders, isOnline, persistSnapshotToServer]
  );

  const saveProductBatches = useCallback(
    (next: ProductBatch[]) => {
      const normalized = next.map((b) => ({ ...b, tenantId: currentTenant.id }));
      setProductBatches(normalized);
      if (activeFiscalArchiveIdRef.current) {
        void persistSnapshotToServer({ productBatches: normalized }, { actionLabel: 'التشغيلات' });
        return;
      }
      writeStorageJson(buildScopedStorageKey('product_batches_v1', currentTenant.id), normalized);
      offlineDb.productBatches
        .where('tenantId')
        .equals(currentTenant.id)
        .delete()
        .then(() => {
          if (normalized.length) return offlineDb.productBatches.bulkPut(normalized);
        })
        .catch(() => {});
      if (isOnline) {
        fetch('/api/v1/inventory-pro', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ productBatches: normalized }),
        })
          .then(async (res) => {
            if (res.status === 401) {
              const errJson = await res.json().catch(() => ({}));
              if (errJson?.code === 'SESSION_REPLACED') forceRemoteLogout(errJson.activeDeviceLabel);
              return;
            }
            if (!res.ok && res.status >= 500) {
              return enqueueStatePatchOffline({ productBatches: normalized }, { actionLabel: 'التشغيلات' });
            }
          })
          .catch(() => enqueueStatePatchOffline({ productBatches: normalized }, { actionLabel: 'التشغيلات' }));
      } else {
        void enqueueStatePatchOffline({ productBatches: normalized }, { actionLabel: 'التشغيلات' });
      }
    },
    [currentTenant.id, enqueueStatePatchOffline, forceRemoteLogout, getAuthHeaders, isOnline, persistSnapshotToServer]
  );

  const saveSerialRecords = useCallback(
    (next: SerialNumberRecord[]) => {
      const normalized = next.map((sr) => ({ ...sr, tenantId: currentTenant.id }));
      setSerialRecords(normalized);
      if (activeFiscalArchiveIdRef.current) {
        void persistSnapshotToServer({ serialRecords: normalized }, { actionLabel: 'الأرقام التسلسلية' });
        return;
      }
      writeStorageJson(buildScopedStorageKey('serial_records_v1', currentTenant.id), normalized);
      offlineDb.serialRecords
        .where('tenantId')
        .equals(currentTenant.id)
        .delete()
        .then(() => {
          if (normalized.length) return offlineDb.serialRecords.bulkPut(normalized);
        })
        .catch(() => {});
      if (isOnline) {
        fetch('/api/v1/inventory-pro', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ serialRecords: normalized }),
        })
          .then(async (res) => {
            if (res.status === 401) {
              const errJson = await res.json().catch(() => ({}));
              if (errJson?.code === 'SESSION_REPLACED') forceRemoteLogout(errJson.activeDeviceLabel);
              return;
            }
            if (!res.ok && res.status >= 500) {
              return enqueueStatePatchOffline({ serialRecords: normalized }, { actionLabel: 'الأرقام التسلسلية' });
            }
          })
          .catch(() => enqueueStatePatchOffline({ serialRecords: normalized }, { actionLabel: 'الأرقام التسلسلية' }));
      } else {
        void enqueueStatePatchOffline({ serialRecords: normalized }, { actionLabel: 'الأرقام التسلسلية' });
      }
    },
    [currentTenant.id, enqueueStatePatchOffline, forceRemoteLogout, getAuthHeaders, isOnline, persistSnapshotToServer]
  );

  const restoreTenantBackup = useCallback(
    async (payload: unknown, force = false): Promise<{ ok: boolean; message: string; checksumMismatch?: boolean }> => {
      if (!isOnline) {
        return { ok: false, message: 'يلزم الاتصال بالخادم لاستعادة النسخة الاحتياطية.' };
      }
      try {
        const res = await fetch('/api/v1/admin/backup/restore', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ ...(payload as Record<string, unknown>), force }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            ok: false,
            checksumMismatch: Boolean(json?.checksumMismatch),
            message: String(json?.message || 'تعذر استعادة النسخة الاحتياطية.'),
          };
        }
        await hydrateTenant(currentTenant.id);
        notifyToast('success', String(json?.message || 'تمت استعادة النسخة الاحتياطية بنجاح.'));
        return { ok: true, message: String(json?.message || 'تمت استعادة النسخة الاحتياطية بنجاح.') };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء الاستعادة.',
        };
      }
    },
    [currentTenant.id, getAuthHeaders, hydrateTenant, isOnline, notifyToast]
  );

  const resetRoleTemplatesAndUsers = useCallback(
    (syncExistingUsers = false) => {
      if (!isSuperAdmin) {
        notifyToast('error', 'فقط السوبر أدمن يمكنه إعادة ضبط نظام الصلاحيات.');
        return;
      }
      setRoleTemplates((prev) => {
        const customOnly = prev.filter((t) => !t.isSystem);
        return [...DEFAULT_ROLE_TEMPLATES, ...customOnly];
      });
      if (syncExistingUsers) {
        const syncedUsers = users.map((u) => ({
          ...u,
          customPermissions: [...ROLE_PERMISSIONS[u.role]],
        }));
        setUsers(syncedUsers);
        persistSnapshotToServer({ users: syncedUsers });
      }
      notifyToast(
        'success',
        syncExistingUsers
          ? 'تم إعادة ضبط جميع قوالب الأدوار ومزامنة صلاحيات كافة المستخدمين بنجاح.'
          : 'تمت استعادة الصلاحيات الافتراضية المحدثة لجميع قوالب النظام.'
      );
    },
    [isSuperAdmin, notifyToast, persistSnapshotToServer, users]
  );

  const triggerNotification = useCallback(
    (type: NotificationEventType, title: string, body: string, deepLinkView = 'dashboard') => {
      const rule = pushRules.find((r) => r.event === type);
      if (rule && !rule.enabled) return;

      const newNotif: AppNotification = {
        id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        tenantId: currentTenant.id,
        branchId: currentBranch.id,
        type,
        title,
        body,
        deepLinkView,
        read: false,
        createdAt: new Date().toISOString(),
      };
      setNotifications((prev) => {
        const next = [newNotif, ...prev];
        persistSnapshotToServer({ notifications: next });
        return next;
      });
      offlineDb.notifications.put(newNotif).catch(() => {});

      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(title, {
            body,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            dir: 'rtl',
            lang: 'ar',
          });
        } catch {
          // ignore if blocked by iframe sandbox
        }
      }
    },
    [currentBranch.id, currentTenant.id, persistSnapshotToServer, pushRules]
  );

  const executeSyncQueue = useCallback(
    async (
      isManualTrigger: boolean
    ): Promise<{
      ok: boolean;
      syncedCount: number;
      pendingCount: number;
      offline?: boolean;
      errorMessage?: string;
    }> => {
      if (!isOnline) {
        if (isManualTrigger) {
          notifyToast('warning', 'الاتصال غير متاح حالياً — ستتم المزامنة تلقائياً فور عودة الإنترنت.');
        }
        const remaining = currentTenant.id ? await getPendingSyncItems(currentTenant.id) : [];
        return {
          ok: false,
          syncedCount: 0,
          pendingCount: remaining.length,
          offline: true,
          errorMessage: 'الاتصال غير متاح حالياً — يرجى الاتصال بالإنترنت لإتمام المزامنة.',
        };
      }
      if (!currentTenant.id) {
        return { ok: false, syncedCount: 0, pendingCount: 0, errorMessage: 'لا توجد شركة نشطة.' };
      }
      if (syncInFlightRef.current) {
        const remaining = await getPendingSyncItems(currentTenant.id);
        return {
          ok: false,
          syncedCount: 0,
          pendingCount: remaining.length,
          errorMessage: 'المزامنة قيد التنفيذ بالفعل.',
        };
      }
      syncInFlightRef.current = true;
      setIsSyncing(true);
      try {
        const outcome = await flushSyncQueueBatch({
          tenantId: currentTenant.id,
          isOnline,
          isManualTrigger,
          currentFailureCount: syncFailureCountRef.current,
          getAuthHeaders,
          onRefreshQueue: refreshSyncQueue,
        });
        if (outcome.sessionReplaced) {
          syncFailureCountRef.current = 0;
          forceRemoteLogout(outcome.activeDeviceLabel);
          return {
            ok: false,
            syncedCount: 0,
            pendingCount: outcome.pendingCount,
            errorMessage: outcome.errorMessage,
          };
        }
        if (outcome.conflicts.length > 0) {
          setConflicts(outcome.conflicts);
          if (outcome.unresolvedConflictCount > 0) {
            notifyToast(
              'warning',
              `تم رصد ${outcome.unresolvedConflictCount} تعارض أثناء المزامنة (الخادم هو المصدر النهائي).`
            );
          }
        }
        if (outcome.errorMessage && !outcome.ok && outcome.syncedCount === 0 && outcome.nextFailureCount > 0 && !outcome.shouldHydrate && !outcome.offline) {
          // Server/network sync error path (non-empty errorMessage without partial success hydration)
          syncFailureCountRef.current = outcome.nextFailureCount;
          setLastSyncError(outcome.errorMessage);
          nextAutoSyncAllowedAtRef.current = outcome.nextAutoSyncAllowedAt;
          if (isManualTrigger || outcome.nextFailureCount === 1) {
            notifyToast('error', outcome.errorMessage);
            triggerNotification('sync.failed', 'فشل مزامنة العمليات', outcome.errorMessage, 'dashboard');
          }
          return {
            ok: false,
            syncedCount: outcome.syncedCount,
            pendingCount: outcome.pendingCount,
            errorMessage: outcome.errorMessage,
          };
        }
        syncFailureCountRef.current = 0;
        nextAutoSyncAllowedAtRef.current = 0;
        setLastSyncError(null);
        setLastSyncAt(new Date().toISOString());
        if (outcome.shouldHydrate) {
          if (outcome.syncedCount > 0) {
            notifyToast('success', `تمت مزامنة ${outcome.syncedCount} عملية معلّقة مع الخادم بنجاح.`);
          }
          await hydrateTenant(currentTenant.id);
        } else if (isManualTrigger && outcome.ok) {
          notifyToast('success', 'تمت المزامنة — السجل محدث بالكامل.');
        }
        return {
          ok: outcome.ok,
          syncedCount: outcome.syncedCount,
          pendingCount: outcome.pendingCount,
          errorMessage: outcome.errorMessage,
        };
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [
      currentTenant.id,
      forceRemoteLogout,
      getAuthHeaders,
      hydrateTenant,
      isOnline,
      notifyToast,
      refreshSyncQueue,
      triggerNotification,
    ]
  );

  const triggerManualSync = useCallback(
    async (options?: { bypassDebounce?: boolean }) => {
      const bypass = Boolean(options?.bypassDebounce);
      const remainingBefore = currentTenant.id ? await getPendingSyncItems(currentTenant.id) : [];
      if (syncInFlightRef.current) {
        return {
          ok: false,
          syncedCount: 0,
          pendingCount: remainingBefore.length,
          debounced: true,
        };
      }
      const elapsed = Date.now() - lastManualSyncAtRef.current;
      if (!bypass && elapsed < SYNC_MANUAL_DEBOUNCE_MS) {
        notifyToast('info', 'تمت محاولة المزامنة للتو — يرجى الانتظار 3 ثوانٍ قبل إعادة الطلب.');
        return {
          ok: false,
          syncedCount: 0,
          pendingCount: remainingBefore.length,
          debounced: true,
        };
      }
      lastManualSyncAtRef.current = Date.now();
      syncFailureCountRef.current = 0;
      nextAutoSyncAllowedAtRef.current = 0;
      return executeSyncQueue(true);
    },
    [currentTenant.id, executeSyncQueue, notifyToast]
  );

  const syncNow = useCallback(async () => {
    await triggerManualSync();
  }, [triggerManualSync]);

  const refreshSyncQueueState = useCallback(async () => {
    await refreshSyncQueue(currentTenant.id);
  }, [currentTenant.id, refreshSyncQueue]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onQueueChanged = () => {
      void refreshSyncQueue(currentTenant.id);
    };
    const onBgSyncFlush = () => {
      void triggerManualSync({ bypassDebounce: true });
    };
    window.addEventListener('mizan:sync-queue-changed', onQueueChanged);
    window.addEventListener('focus', onQueueChanged);
    window.addEventListener(SW_BG_SYNC_FLUSH_EVENT, onBgSyncFlush);
    return () => {
      window.removeEventListener('mizan:sync-queue-changed', onQueueChanged);
      window.removeEventListener('focus', onQueueChanged);
      window.removeEventListener(SW_BG_SYNC_FLUSH_EVENT, onBgSyncFlush);
    };
  }, [currentTenant.id, refreshSyncQueue, triggerManualSync]);

  // Reset backoff immediately when connectivity transitions from offline -> online
  useEffect(() => {
    if (!prevOnlineForSyncRef.current && isOnline) {
      syncFailureCountRef.current = 0;
      nextAutoSyncAllowedAtRef.current = 0;
    }
    prevOnlineForSyncRef.current = isOnline;
  }, [isOnline]);

  // Auto-sync when connectivity returns (with exponential backoff guard to avoid infinite loops on server errors)
  useEffect(() => {
    if (!isOnline || syncQueueItems.length === 0 || isSyncing || syncInFlightRef.current) return;
    if (syncFailureCountRef.current >= 5) return;
    const delayMs = Math.max(0, nextAutoSyncAllowedAtRef.current - Date.now());
    if (delayMs === 0) {
      void executeSyncQueue(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void executeSyncQueue(false);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [executeSyncQueue, isOnline, isSyncing, syncQueueItems.length]);

  const requestPushPermission = useCallback(async () => {
    if (!('Notification' in window)) {
      notifyToast('warning', 'المتصفح الحالي لا يدعم إشعارات Push.');
      return;
    }
    const perm = await Notification.requestPermission();
    setPushPermission(perm);
    if (perm === 'granted') {
      const sub: PushSubscriptionRecord = {
        id: `sub_${Date.now()}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        branchId: currentBranch.id,
        deviceName: `${navigator.platform || 'Web'} · ${deviceId}`,
        endpointMasked: `https://fcm.googleapis.com/fcm/send/${deviceId.toLowerCase()}`,
        active: true,
        createdAt: new Date().toISOString(),
      };
      setPushSubscriptions((prev) => {
        const next = [sub, ...prev.filter((x) => x.userId !== currentUser.id)];
        persistSnapshotToServer({ pushSubscriptions: next });
        return next;
      });
      notifyToast('success', 'تم تفعيل الإشعارات الفورية لهذا الجهاز وربطها بمفتاح VAPID للشركة.');
    }
  }, [currentBranch.id, currentTenant.id, currentUser.id, currentUser.name, deviceId, notifyToast, persistSnapshotToServer]);

  const switchTenant = useCallback((tenantId: string) => {
    if (!tenantId) return;
    setCurrentTenantId(tenantId);
    try {
      localStorage.setItem(CURRENT_TENANT_STORAGE_KEY, tenantId);
    } catch {
      // ignore storage errors
    }
    void hydrateTenant(tenantId);
    notifyToast('info', 'تم تبديل سياق الشركة بنجاح مع عزل البيانات.');
  }, [hydrateTenant, notifyToast]);

  const switchBranch = useCallback(
    (branchId: string) => {
      if (!isSuperAdmin && currentUser.branchId !== branchId) {
        notifyToast('error', 'غير مصرح لك بالدخول إلا إلى الفرع المحدد لحسابك.');
        return;
      }
      setCurrentBranchId(branchId);
    },
    [currentUser.branchId, isSuperAdmin, notifyToast]
  );

  const switchUser = useCallback(
    (userId: string) => {
      const found = users.find((u) => u.id === userId);
      if (found) {
        if (!isSuperAdmin && !(isBranchManager && found.branchId === currentBranch.id && found.role !== 'super_admin')) {
          notifyToast('error', 'لا تملك صلاحية التبديل إلى حساب مستخدم آخر.');
          return;
        }
        if (!found.active) {
          notifyToast('error', 'هذا المستخدم معطّل حالياً.');
          return;
        }
        void registerServerSession(found.id, { isAdminSwitch: true }).then((ok) => {
          if (!ok) return;
          setCurrentUserId(found.id);
          if (found.branchId !== 'all') {
            setCurrentBranchId(found.branchId);
          }
          if (found.role === 'driver') {
            setActiveTab('driver_portal');
            setActiveSubTab(null);
          } else {
            setActiveTab('dashboard');
            setActiveSubTab(null);
          }
          notifyToast('info', `تم تسجيل الدخول كـ ${found.name}`);
        });
      }
    },
    [currentBranch.id, isBranchManager, isSuperAdmin, notifyToast, registerServerSession, users]
  );

  const openShift = useCallback(
    async (openingCash: number, branchIdOverride?: string): Promise<Shift | null> => {
      if (!can('shift.open')) {
        notifyToast('error', 'ليس لديك صلاحية فتح وردية.');
        return null;
      }
      const targetBranchId =
        branchIdOverride && (isSuperAdmin || currentUser.branchId === 'all' || branchIdOverride === currentUser.branchId)
          ? branchIdOverride
          : currentBranch.id;
      const targetBranchName =
        branches.find((b) => b.id === targetBranchId)?.name || currentBranch.name;
      if (!isSuperAdmin && currentUser.branchId !== 'all' && targetBranchId !== currentUser.branchId) {
        notifyToast('error', 'غير مصرح لك بفتح وردية خارج فرعك المعتمد.');
        return null;
      }
      if (openingCash < 0 || Number.isNaN(openingCash)) {
        notifyToast('error', 'رصيد الصندوق الافتتاحي يجب أن يكون صفراً أو أكبر.');
        return null;
      }
      const alreadyOpen = shifts.find(
        (s) => s.branchId === targetBranchId && s.status === 'open' && s.userId === currentUser.id
      );
      if (alreadyOpen) {
        notifyToast('warning', 'لديك وردية مفتوحة بالفعل في هذا الفرع.');
        return alreadyOpen;
      }

      const newShift: Shift = {
        id: `shf_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        branchId: targetBranchId,
        userId: currentUser.id,
        userName: currentUser.name,
        status: 'open',
        openingCash,
        closingCash: null,
        expectedCash: openingCash,
        totalSales: 0,
        totalReturns: 0,
        totalExpenses: 0,
        invoiceCount: 0,
        openedAt: new Date().toISOString(),
        closedAt: null,
        createdOffline: !isOnline,
        events: [
          {
            id: `ev_${Date.now()}`,
            type: 'opened',
            description: !isOnline ? 'فتح وردية محلية (أوفلاين)' : 'فتح وردية جديدة',
            amount: openingCash,
            createdAt: new Date().toISOString(),
          },
        ],
      };

      const nextShifts = [newShift, ...shifts];
      setShifts(nextShifts);
      await offlineDb.shifts.put(newShift);

      if (!isOnline) {
        await enqueueOfflineOperation({
          uuid: uuidv4(),
          tenantId: currentTenant.id,
          entityType: 'shift',
          payload: newShift,
          deviceId,
          createdAt: new Date().toISOString(),
        });
        await refreshSyncQueue(currentTenant.id);
        notifyToast('info', 'تم فتح الوردية محلياً (أوفلاين) وستُرفع تلقائياً عند عودة الاتصال.');
      } else {
        await persistSnapshotToServer({ shifts: nextShifts });
        notifyToast('success', `تم فتح الوردية في ${targetBranchName} برصيد ${formatMoney(openingCash)}.`);
      }

      triggerNotification(
        'shift.opened',
        'فتح وردية جديدة',
        `فتح ${currentUser.name} وردية في ${targetBranchName} برصيد ${formatMoney(openingCash)}`,
        'dashboard'
      );
      return newShift;
    },
    [branches, can, currentBranch.id, currentBranch.name, currentTenant.id, currentUser.branchId, currentUser.id, currentUser.name, deviceId, formatMoney, isOnline, isSuperAdmin, notifyToast, persistSnapshotToServer, refreshSyncQueue, shifts, triggerNotification]
  );

  const closeShift = useCallback(
    async (shiftId: string, closingCash: number): Promise<boolean> => {
      if (!can('shift.close')) {
        notifyToast('error', 'ليس لديك صلاحية إغلاق الوردية.');
        return false;
      }
      const target = shifts.find((s) => s.id === shiftId);
      if (!target) return false;
      if (!isSuperAdmin && target.branchId !== currentBranch.id) {
        notifyToast('error', 'غير مصرح لك بإغلاق وردية تابعة لفرع آخر.');
        return false;
      }
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك بإغلاق وردية مستخدم آخر.');
        return false;
      }
      if (target.status === 'closed') {
        notifyToast('error', 'لا يمكن تعديل وردية مغلقة إطلاقاً.');
        return false;
      }
      if (closingCash < 0 || Number.isNaN(closingCash)) {
        notifyToast('error', 'يرجى إدخال رصيد صندوق فعلي صحيح (صفر أو أكبر).');
        return false;
      }

      const pendingSync = await getPendingSyncItems(currentTenant.id);
      const syncGuard = evaluateShiftCloseSyncGuard(pendingSync);
      if (!syncGuard.canClose && syncGuard.blockingMessage) {
        await refreshSyncQueue(currentTenant.id);
        notifyToast('error', syncGuard.blockingMessage);
        return false;
      }

      // Enforce shift close blockers: unpaid online orders & unsettled driver custody
      const blockers = getShiftCloseBlockers(
        target.branchId,
        shiftId,
        storeOrders,
        invoices,
        currentTenant.settings.decimals
      );
      if (!blockers.canClose) {
        const parts: string[] = [];
        if (blockers.unpaidOnlineOrders.length > 0) {
          parts.push(
            `${blockers.unpaidOnlineOrders.length} طلب أونلاين غير مدفوع (${formatMoney(blockers.unpaidOnlineTotal)})`
          );
        }
        if (blockers.unsettledDriverOrders.length > 0) {
          parts.push(
            `${blockers.unsettledDriverOrders.length} طلب في ذمة السائقين (${formatMoney(blockers.unsettledDriverTotal)})`
          );
        }
        notifyToast(
          'error',
          `لا يمكن إغلاق الوردية لوجود: ${parts.join('، ')}. يرجى تحصيل/تسوية الطلبات والعهد أولاً.`
        );
        return false;
      }

      // Reconcile shift totals from all linked branch invoices (including offline-created ones) and expenses
      const linkedInvoices = invoices.filter(
        (i) => i.shiftId === shiftId && i.branchId === target.branchId && i.status === 'completed'
      );
      const linkedExpenses = expenses.filter(
        (e) => e.shiftId === shiftId && e.branchId === target.branchId
      );
      const hasVoidedInvoices = invoices.some(
        (i) => i.shiftId === shiftId && i.branchId === target.branchId && i.status === 'voided'
      );
      const hasLiveEvents = target.events.some(
        (ev) => ev.type === 'sale' || ev.type === 'return' || ev.type === 'expense'
      );

      const financialInvoices = linkedInvoices.filter(
        (inv) => !inv.driverCustodyPending && isOnlineInvoicePaid(inv)
      );
      let calcSales = 0;
      let calcReturns = 0;
      let calcCashNet = 0;
      for (const inv of financialInvoices) {
        const cashAmt = inv.payments
          .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash')
          .reduce((s, p) => s + p.amount, 0);
        if (inv.type === 'return') {
          calcReturns += inv.netTotal;
          calcCashNet -= cashAmt;
        } else {
          calcSales += inv.netTotal;
          calcCashNet += cashAmt;
        }
      }
      const calcExpenses = linkedExpenses.reduce((s, e) => s + e.amount, 0);
      const useSeedTotalsFallback = financialInvoices.length === 0 && linkedInvoices.length === 0 && !hasVoidedInvoices && !hasLiveEvents;
      const useSeedExpensesFallback = linkedExpenses.length === 0 && !hasLiveEvents;

      const reconciledSales = Number((useSeedTotalsFallback ? target.totalSales : calcSales).toFixed(3));
      const reconciledReturns = Number((useSeedTotalsFallback ? target.totalReturns : calcReturns).toFixed(3));
      const reconciledExpenses = Number((useSeedExpensesFallback ? target.totalExpenses : calcExpenses).toFixed(3));
      const reconciledCount = useSeedTotalsFallback ? target.invoiceCount : financialInvoices.length;
      const reconciledExpectedCash = Number(
        (useSeedTotalsFallback && useSeedExpensesFallback
          ? target.expectedCash
          : target.openingCash + calcCashNet - reconciledExpenses
        ).toFixed(3)
      );

      const closedShift: Shift = {
        ...target,
        totalSales: reconciledSales,
        totalReturns: reconciledReturns,
        totalExpenses: reconciledExpenses,
        invoiceCount: reconciledCount,
        expectedCash: reconciledExpectedCash,
        status: 'closed',
        closingCash,
        closedAt: new Date().toISOString(),
        events: [
          ...target.events,
          {
            id: `ev_close_${shiftId}`,
            type: 'closed',
            description: `إغلاق الوردية بمبلغ فعلي ${formatMoney(closingCash)} (المتوقع ${formatMoney(reconciledExpectedCash)})`,
            amount: closingCash,
            createdAt: new Date().toISOString(),
          },
        ],
      };

      const nextShifts = shifts.map((s) => (s.id === shiftId ? closedShift : s));
      setShifts(nextShifts);
      await offlineDb.shifts.put(closedShift);
      if (!isOnline) {
        await enqueueOfflineOperation({
          uuid: uuidv4(),
          tenantId: currentTenant.id,
          entityType: 'shift',
          payload: closedShift,
          deviceId,
          createdAt: new Date().toISOString(),
        });
        await refreshSyncQueue(currentTenant.id);
      } else {
        await persistSnapshotToServer({ shifts: nextShifts });
      }

      const diff = closingCash - reconciledExpectedCash;
      notifyToast('success', `تم إغلاق الوردية نهائياً. الفارق: ${formatMoney(diff)}`);
      triggerNotification(
        'shift.closed',
        'إغلاق وردية',
        `أغلق ${target.userName} الوردية بمبيعات ${formatMoney(reconciledSales)} وفارق ${formatMoney(diff)}`,
        'invoices'
      );
      return true;
    },
    [can, currentBranch.id, currentTenant.id, currentTenant.settings.decimals, currentUser.id, deviceId, expenses, formatMoney, invoices, isBranchManager, isOnline, isSuperAdmin, notifyToast, paymentMethods, persistSnapshotToServer, refreshSyncQueue, shifts, storeOrders, triggerNotification]
  );

  const completeInvoice = useCallback(
    async (
      draftWithMeta: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt'> & { createdAt?: string; autoAssignNumber?: boolean }
    ): Promise<Invoice | null> => {
      const { autoAssignNumber: requestedAutoAssign, ...draft } = draftWithMeta;
      if (draft.type === 'return' && !can('pos.return')) {
        notifyToast('error', 'ليس لديك صلاحية إصدار فواتير مرتجع.');
        return null;
      }
      if (draft.type === 'sale' && !can('pos.sell')) {
        notifyToast('error', 'ليس لديك صلاحية البيع وإصدار الفواتير.');
        return null;
      }
      if (draft.discount > 0 && !can('pos.discount')) {
        notifyToast('error', 'ليس لديك صلاحية منح خصم على الفاتورة.');
        return null;
      }
      if (!isSuperAdmin && draft.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك إصدار فاتورة خارج فرعك المعتمد.');
        return null;
      }
      const targetShift = shifts.find((s) => s.id === draft.shiftId);
      if (!targetShift || targetShift.status === 'closed') {
        notifyToast('error', 'لا يمكن إصدار فاتورة بدون وردية مفتوحة صالحة.');
        return null;
      }
      if (targetShift.branchId !== draft.branchId) {
        notifyToast('error', 'الوردية المختارة لا تنتمي إلى نفس الفرع.');
        return null;
      }
      if (!isSuperAdmin && targetShift.userId !== currentUser.id) {
        notifyToast('error', 'لا يمكن إصدار فاتورة على وردية مستخدم آخر.');
        return null;
      }
      if (draft.type === 'return' && draft.parentInvoiceId) {
        const origInv = invoices.find((x) => x.id === draft.parentInvoiceId);
        if (origInv && origInv.branchId !== draft.branchId) {
          notifyToast('error', 'لا يمكن عمل مرتجع لفاتورة تابعة لفرع آخر.');
          return null;
        }
      }

      const resolvedSaleWh =
        (draft.warehouseId ? warehouses.find((w) => w.id === draft.warehouseId) : undefined) ||
        resolveDefaultWarehouseForBranch(warehouses, draft.branchId, 'pos') ||
        resolveDefaultWarehouseForBranch(warehouses, draft.branchId);
      const saleWhId = resolvedSaleWh?.id || draft.warehouseId;
      const saleWhName = resolvedSaleWh?.name || draft.warehouseName;

      const allowNegative = Boolean(currentTenant.settings.allowNegativeStock);
      if (draft.type === 'sale' && !allowNegative) {
        for (const item of draft.items) {
          const prod = products.find((p) => p.id === item.productId);
          if (!isProductStockable(prod)) continue;
          const v = prod?.variants.find((vr) => vr.id === item.variantId);
          const available = v ? getVariantWarehouseStock(v, saleWhId, draft.branchId, warehouses) : 0;
          const requestedQty = draft.items
            .filter((it) => it.productId === item.productId && it.variantId === item.variantId)
            .reduce((s, it) => s + (it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor)), 0);
          if (requestedQty > available + 0.0001) {
            notifyToast(
              'error',
              `الكمية المطلوبة من "${item.productName} (${item.variantName})" تتجاوز المتوفر (${available}) في ${saleWhName || currentBranch.name}. يمكنك تفعيل البيع بالسالب من الإعدادات.`
            );
            return null;
          }
        }
      }

      const uuid = uuidv4();
      const now = new Date();
      const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const cleanDate = (draft.invoiceDate || '').trim();
      let createdAt = draft.createdAt || now.toISOString();
      let effectiveInvoiceDate = cleanDate || createdAt.slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        createdAt = cleanDate === todayLocal ? (draft.createdAt || now.toISOString()) : `${cleanDate}T12:00:00.000Z`;
        effectiveInvoiceDate = cleanDate;
      }
      const lockedUntil = currentTenant.settings.accountingPeriodLockDate || '';
      if (lockedUntil && effectiveInvoiceDate <= lockedUntil) {
        notifyToast(
          'error',
          `التاريخ ${effectiveInvoiceDate} يقع ضمن فترة محاسبية مقفلة (حتى ${lockedUntil}). لا يمكن إصدار الفاتورة في هذه الفترة.`
        );
        return null;
      }

      const singleInvoiceMode = Boolean(currentTenant.settings.offlineSingleInvoiceNumber);
      const offlineNumberTag = !isOnline && !singleInvoiceMode
        ? (draft.offlineInvoiceNumber || draft.invoiceNumber)
        : undefined;

      const cashEnsuredForInv = ensureSystemCashCustomer(customers, currentTenant.id);
      const effectiveCategoryForInv = draft.invoiceCategory || 'cash';
      const shouldLinkCashCustomer =
        !draft.customerId && effectiveCategoryForInv === 'cash';
      const resolvedCustomerId = shouldLinkCashCustomer
        ? cashEnsuredForInv.cashCustomer.id
        : draft.customerId;
      const resolvedCustomerName = shouldLinkCashCustomer
        ? cashEnsuredForInv.cashCustomer.name
        : draft.customerName;
      const resolvedRepObj = draft.salesRepId
        ? salesReps.find((r) => r.id === draft.salesRepId)
        : undefined;

      const fullInvoice: Invoice = {
        ...draft,
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        salesRepId: resolvedRepObj?.id || draft.salesRepId,
        salesRepName: resolvedRepObj?.name || draft.salesRepName,
        invoiceDate: effectiveInvoiceDate,
        warehouseId: saleWhId,
        warehouseName: saleWhName,
        id: `inv_${Date.now().toString(36)}_${uuid.slice(0, 4)}`,
        uuid,
        tenantId: currentTenant.id,
        offlineInvoiceNumber: offlineNumberTag,
        deviceId,
        createdOffline: !isOnline,
        syncStatus: isOnline ? 'synced' : 'pending',
        createdAt,
      };

      const prevProducts = products;
      const prevShifts = shifts;
      const prevInvoices = invoices;
      const prevCustomers = customers;
      const prevProductBatches = productBatches;
      const prevSerialRecords = serialRecords;
      const updatedCustomerPrev = fullInvoice.customerId
        ? prevCustomers.find((c) => c.id === fullInvoice.customerId)
        : undefined;

      // Update inventory locally (warehouse-scoped + synced branch total) & check low/negative stock
      // Non-stockable products bypass stock deduction/restoration & low-stock alerts completely.
      const nextProducts = products.map((prod) => {
        if (!isProductStockable(prod)) return prod;
        const matchingItems = fullInvoice.items.filter((it) => it.productId === prod.id);
        if (!matchingItems.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const qtyTotal = roundStockQty(
              matchingItems
                .filter((it) => it.variantId === v.id)
                .reduce((s, it) => s + (it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor)), 0)
            );
            if (!qtyTotal) return v;
            const delta = fullInvoice.type === 'return' ? qtyTotal : -qtyTotal;
            const applied = applyWarehouseStockChange(
              v,
              warehouses,
              fullInvoice.branchId,
              fullInvoice.warehouseId,
              delta,
              { allowNegative: fullInvoice.type === 'return' || allowNegative }
            );
            if (applied.newQty <= v.lowStockThreshold) {
              triggerNotification(
                'stock.low',
                applied.newQty < 0 ? 'تنبيه رصيد سالب (بيع بالسالب)' : 'منتج قارب على النفاد',
                `${prod.name} (${v.name}) أصبح ${applied.newQty} في ${saleWhName || currentBranch.name}`,
                'warehouse_report'
              );
            }
            return applied.variant;
          }),
        };
      });

      const cashPaid =
        fullInvoice.invoiceCategory === 'credit' || fullInvoice.invoiceCategory === 'cash_under_collection'
          ? 0
          : fullInvoice.payments
              .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash')
              .reduce((sum, p) => sum + p.amount, 0);

      const nextShifts = shifts.map((s) => {
        if (s.id !== targetShift.id) return s;
        const isRet = fullInvoice.type === 'return';
        return {
          ...s,
          totalSales: isRet ? s.totalSales : Number((s.totalSales + fullInvoice.netTotal).toFixed(3)),
          totalReturns: isRet ? Number((s.totalReturns + fullInvoice.netTotal).toFixed(3)) : s.totalReturns,
          expectedCash: isRet
            ? Number((s.expectedCash - cashPaid).toFixed(3))
            : Number((s.expectedCash + cashPaid).toFixed(3)),
          invoiceCount: s.invoiceCount + 1,
          events: [
            ...s.events,
            {
              id: `ev_${uuid}`,
              type: isRet ? ('return' as const) : ('sale' as const),
              description: `${isRet ? 'مرتجع' : 'فاتورة'} ${fullInvoice.invoiceNumber}`,
              amount: isRet ? -fullInvoice.netTotal : fullInvoice.netTotal,
              createdAt,
            },
          ],
        };
      });

      const nextInvoices = [
        fullInvoice,
        ...invoices.filter((x) => x.uuid !== uuid && x.id !== fullInvoice.id && (x.id !== draft.parentInvoiceId || draft.type === 'return')),
      ];

      let nextCustomers = cashEnsuredForInv.customers;
      if (fullInvoice.customerId) {
        const deltaSpent = fullInvoice.type === 'return' ? -fullInvoice.netTotal : fullInvoice.netTotal;
        nextCustomers = nextCustomers.map((c) => {
          if (c.id !== fullInvoice.customerId) return c;
          // Do not accumulate shared loyalty points on the fixed system cash customer
          const deltaPts = isSystemCashCustomer(c) ? 0 : Math.round(deltaSpent * 10);
          const updatedCustomer: Customer = {
            ...c,
            totalSpent: Math.max(0, Number((c.totalSpent + deltaSpent).toFixed(3))),
            loyaltyPoints: Math.max(0, c.loyaltyPoints + deltaPts),
          };
          offlineDb.customers.put(updatedCustomer).catch(() => {});
          return updatedCustomer;
        });
        setCustomers(nextCustomers);
      }

      setProducts(nextProducts);
      setShifts(nextShifts);
      setInvoices(nextInvoices);

      // Apply local FEFO batch deductions & Serial/IMEI status transitions immediately
      const batchDeltas = new Map<string, number>();
      const serialUpdates = new Map<string, 'sold' | 'in_stock'>();
      for (const it of fullInvoice.items) {
        const prod = products.find((p) => p.id === it.productId);
        if (!isProductStockable(prod)) continue;
        if (it.batchId) {
          const prev = batchDeltas.get(it.batchId) || 0;
          const baseQty = it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor);
          batchDeltas.set(it.batchId, prev + (fullInvoice.type === 'return' ? baseQty : -baseQty));
        }
        if (Array.isArray(it.serialIds) && it.serialIds.length > 0) {
          for (const sid of it.serialIds) {
            serialUpdates.set(sid, fullInvoice.type === 'return' ? 'in_stock' : 'sold');
          }
        }
      }
      if (batchDeltas.size > 0) {
        const nextBatches = productBatches.map((b) => {
          const delta = batchDeltas.get(b.id);
          return delta ? { ...b, qty: Math.max(0, Number((b.qty + delta).toFixed(3))) } : b;
        });
        setProductBatches(nextBatches);
        writeStorageJson(buildScopedStorageKey('product_batches_v1', currentTenant.id), nextBatches);
        offlineDb.productBatches.bulkPut(nextBatches).catch(() => {});
      }
      if (serialUpdates.size > 0) {
        const nextSerials = serialRecords.map((sr) => {
          const nextSt = serialUpdates.get(sr.id);
          return nextSt
            ? {
                ...sr,
                status: nextSt,
                invoiceRef: fullInvoice.invoiceNumber,
                customerName: fullInvoice.customerName || sr.customerName,
              }
            : sr;
        });
        setSerialRecords(nextSerials);
        writeStorageJson(buildScopedStorageKey('serial_records_v1', currentTenant.id), nextSerials);
        offlineDb.serialRecords.bulkPut(nextSerials).catch(() => {});
      }

      if (activeFiscalArchiveIdRef.current) {
        await persistSnapshotToServer(
          {
            invoices: [fullInvoice, ...invoices],
            products: nextProducts,
            shifts: nextShifts,
          },
          { actionLabel: 'فاتورة داخل سنة مغلقة' }
        );
        notifyToast('success', `تم حفظ الفاتورة ${fullInvoice.invoiceNumber} داخل ملف السنة المالية المغلقة.`);
        return fullInvoice;
      }

      await offlineDb.invoices.put(fullInvoice);
      await offlineDb.products.bulkPut(nextProducts);
      const updatedShift = nextShifts.find((s) => s.id === targetShift.id);
      if (updatedShift) await offlineDb.shifts.put(updatedShift);

      if (fullInvoice.type === 'return') {
        triggerNotification(
          'invoice.return',
          'فاتورة مرتجع جديدة',
          `أصدر ${currentUser.name} مرتجعاً بقيمة ${formatMoney(fullInvoice.netTotal)}`,
          'invoices'
        );
      }

      if (!isOnline) {
        await enqueueOfflineOperation({
          uuid,
          tenantId: currentTenant.id,
          entityType: 'invoice',
          payload: fullInvoice,
          deviceId,
          createdAt,
        });
        await refreshSyncQueue(currentTenant.id);
        notifyToast('warning', `تم إصدار الفاتورة ${fullInvoice.invoiceNumber} دون اتصال وأُضيفت لطابور المزامنة.`);
      } else {
        const rollbackOptimisticSale = async () => {
          setProducts(prevProducts);
          setShifts(prevShifts);
          setInvoices(prevInvoices);
          if (fullInvoice.customerId) {
            setCustomers(prevCustomers);
            if (updatedCustomerPrev) {
              await offlineDb.customers.put(updatedCustomerPrev).catch(() => {});
            }
          }
          if (batchDeltas.size > 0) {
            setProductBatches(prevProductBatches);
            writeStorageJson(buildScopedStorageKey('product_batches_v1', currentTenant.id), prevProductBatches);
            await offlineDb.productBatches.bulkPut(prevProductBatches).catch(() => {});
          }
          if (serialUpdates.size > 0) {
            setSerialRecords(prevSerialRecords);
            writeStorageJson(buildScopedStorageKey('serial_records_v1', currentTenant.id), prevSerialRecords);
            await offlineDb.serialRecords.bulkPut(prevSerialRecords).catch(() => {});
          }
          await offlineDb.invoices.delete(fullInvoice.id).catch(() => {});
          const touchedIds = new Set(fullInvoice.items.map((it) => it.productId));
          const touchedPrevProducts = prevProducts.filter((p) => touchedIds.has(p.id));
          if (touchedPrevProducts.length > 0) {
            await offlineDb.products.bulkPut(touchedPrevProducts).catch(() => {});
          }
          await offlineDb.shifts.put(targetShift).catch(() => {});
        };

        try {
          const numType = resolveInvoiceTypeForNumbering({
            type: fullInvoice.type,
            invoiceCategory: fullInvoice.invoiceCategory,
          });
          const { isExplicitlyConfigured } = getInvoiceNumberingRuleFromSettings(
            numType,
            currentTenant.settings,
            storeSettings
          );
          const autoAssignFlag =
            typeof requestedAutoAssign === 'boolean' ? requestedAutoAssign : isExplicitlyConfigured;
          const saleHeaders = getAuthHeaders({
            'Content-Type': 'application/json',
            'Idempotency-Key': uuid,
          });
          const saleRes = await fetch('/api/v1/sales', {
            method: 'POST',
            headers: saleHeaders,
            body: JSON.stringify({ ...fullInvoice, autoAssignNumber: autoAssignFlag }),
          });
          if (saleRes.status === 401) {
            const errJson = await saleRes.json().catch(() => ({}));
            if (errJson?.code === 'SESSION_REPLACED') {
              forceRemoteLogout(errJson.activeDeviceLabel);
              return fullInvoice;
            }
            await rollbackOptimisticSale();
            notifyToast('error', errJson?.message || 'انتهت الجلسة، يرجى تسجيل الدخول.');
            return null;
          }
          if (!saleRes.ok) {
            if (saleRes.status >= 400 && saleRes.status < 500) {
              const errJson = await saleRes.json().catch(() => ({}));
              await rollbackOptimisticSale();
              notifyToast('error', errJson?.message || `تعذر اعتماد الفاتورة (${saleRes.status}).`);
              return null;
            }
            throw new Error(`HTTP ${saleRes.status}`);
          }
          const saleJson = await saleRes.json().catch(() => null);
          const serverInvoice = (saleJson?.data || null) as Invoice | null;
          if (serverInvoice && serverInvoice.invoiceNumber && serverInvoice.invoiceNumber !== fullInvoice.invoiceNumber) {
            const reconciled: Invoice = { ...fullInvoice, ...serverInvoice, syncStatus: 'synced' };
            setInvoices((prev) => prev.map((x) => (x.id === fullInvoice.id ? reconciled : x)));
            setShifts((prev) =>
              prev.map((s) =>
                s.id === targetShift.id
                  ? {
                      ...s,
                      events: s.events.map((ev) =>
                        ev.id === `ev_${uuid}`
                          ? { ...ev, description: `${reconciled.type === 'return' ? 'مرتجع' : 'فاتورة'} ${reconciled.invoiceNumber}` }
                          : ev
                      ),
                    }
                  : s
              )
            );
            await offlineDb.invoices.put(reconciled).catch(() => {});
            notifyToast('success', `تم إكمال الفاتورة ${reconciled.invoiceNumber} بنجاح.`);
            return reconciled;
          }
          notifyToast('success', `تم إكمال الفاتورة ${fullInvoice.invoiceNumber} بنجاح.`);
        } catch {
          const fallbackInv: Invoice = {
            ...fullInvoice,
            createdOffline: true,
            syncStatus: 'pending',
            offlineInvoiceNumber: !singleInvoiceMode ? (fullInvoice.offlineInvoiceNumber || fullInvoice.invoiceNumber) : undefined,
          };
          setInvoices((prev) => prev.map((x) => (x.uuid === uuid ? fallbackInv : x)));
          await offlineDb.invoices.put(fallbackInv);
          await enqueueOfflineOperation({
            uuid,
            tenantId: currentTenant.id,
            entityType: 'invoice',
            payload: fallbackInv,
            deviceId,
            createdAt,
          });
          await refreshSyncQueue(currentTenant.id);
          notifyToast('warning', `تعذر الوصول للخادم — تم حفظ الفاتورة ${fallbackInv.invoiceNumber} للمزامنة التلقائية.`);
        }
      }
      return fullInvoice;
    },
    [can, currentBranch.id, currentBranch.name, currentTenant.id, currentTenant.settings, currentUser.id, currentUser.name, customers, deviceId, forceRemoteLogout, formatMoney, getAuthHeaders, invoices, isOnline, isSuperAdmin, notifyToast, paymentMethods, productBatches, products, refreshSyncQueue, salesReps, serialRecords, shifts, storeSettings, triggerNotification, warehouses]
  );

  const holdInvoice = useCallback(
    (draft: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt' | 'status'>) => {
      if (!can('pos.hold')) {
        notifyToast('error', 'ليس لديك صلاحية تعليق الفواتير.');
        return;
      }
      if (!isSuperAdmin && draft.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك تعليق فاتورة لفرع آخر.');
        return;
      }
      const held: Invoice = {
        ...draft,
        id: `hold_${Date.now().toString(36)}`,
        uuid: uuidv4(),
        tenantId: currentTenant.id,
        status: 'held',
        deviceId,
        createdOffline: !isOnline,
        syncStatus: 'synced',
        createdAt: new Date().toISOString(),
      };
      const next = [held, ...invoices];
      setInvoices(next);
      offlineDb.invoices.put(held).catch(() => {});
      persistSnapshotToServer({ invoices: next });
      notifyToast('info', `تم تعليق الفاتورة ${held.invoiceNumber} مؤقتاً.`);
    },
    [can, currentBranch.id, currentTenant.id, deviceId, invoices, isOnline, isSuperAdmin, notifyToast, persistSnapshotToServer]
  );

  const resumeHeldInvoice = useCallback(
    (invoiceId: string): Invoice | null => {
      if (!can('pos.hold')) {
        notifyToast('error', 'ليس لديك صلاحية استرجاع الفواتير المعلقة.');
        return null;
      }
      const target = invoices.find((i) => i.id === invoiceId && i.status === 'held');
      if (!target) return null;
      if (!isSuperAdmin && target.branchId !== currentBranch.id) {
        notifyToast('error', 'غير مصرح لك باسترجاع فاتورة معلقة تابعة لفرع آخر.');
        return null;
      }
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك باسترجاع فاتورة معلقة لمستخدم آخر.');
        return null;
      }
      const next = invoices.filter((i) => i.id !== invoiceId);
      setInvoices(next);
      offlineDb.invoices.delete(invoiceId).catch(() => {});
      persistSnapshotToServer(
        { invoices: next },
        { deletedIds: { invoices: [invoiceId] }, actionLabel: 'استرجاع فاتورة معلّقة' }
      );
      return target;
    },
    [can, currentBranch.id, currentUser.id, invoices, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer]
  );

  const deleteOrVoidInvoice = useCallback(
    (invoiceId: string) => {
      if (!can('invoice.delete')) {
        notifyToast('error', 'ليس لديك صلاحية حذف أو إلغاء الفواتير.');
        return;
      }
      const target = invoices.find((i) => i.id === invoiceId);
      if (!target || target.status === 'voided') return;
      if (!isSuperAdmin && target.branchId !== currentBranch.id) {
        notifyToast('error', 'غير مصرح لك بإلغاء فاتورة تابعة لفرع آخر.');
        return;
      }
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك بإلغاء فاتورة لمستخدم آخر.');
        return;
      }
      const targetShift = shifts.find((s) => s.id === target.shiftId);
      if (targetShift && targetShift.status === 'closed') {
        notifyToast('error', 'لا يمكن حذف فاتورة تابعة لوردية مغلقة.');
        return;
      }

      const linkedPlan = installmentPlans.find(
        (p) => p.invoiceId === target.id && p.status !== 'cancelled'
      );
      if (linkedPlan && linkedPlan.totalPaidInstallments > 0.001) {
        notifyToast(
          'error',
          `لا يمكن إلغاء الفاتورة ${target.invoiceNumber} لوجود أقساط محصّلة في الخطة ${linkedPlan.planNumber}. يرجى إلغاء سندات القبض المرتبطة أولاً.`
        );
        return;
      }

      const wasCompleted = target.status === 'completed';
      const nextInvoices = invoices.map((i) => (i.id === invoiceId ? { ...i, status: 'voided' as const } : i));

      let nextProducts = products;
      let nextShifts = shifts;

      if (wasCompleted) {
        nextProducts = products.map((prod) => {
          const matchingItems = target.items.filter((it) => it.productId === prod.id);
          if (!matchingItems.length) return prod;
          return {
            ...prod,
            variants: prod.variants.map((v) => {
              const qtyTotal = matchingItems
                .filter((it) => it.variantId === v.id)
                .reduce((sum, it) => sum + it.qty, 0);
              if (!qtyTotal) return v;
              const reverseDelta = target.type === 'return' ? -qtyTotal : qtyTotal;
              return applyWarehouseStockChange(
                v,
                warehouses,
                target.branchId,
                target.warehouseId,
                reverseDelta,
                { allowNegative: Boolean(currentTenant.settings.allowNegativeStock) }
              ).variant;
            }),
          };
        });

        const cashPaid =
          target.invoiceCategory === 'credit' || target.invoiceCategory === 'cash_under_collection'
            ? 0
            : target.payments
                .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash')
                .reduce((sum, p) => sum + p.amount, 0);

        nextShifts = shifts.map((s) => {
          if (s.id !== target.shiftId) return s;
          const isRet = target.type === 'return';
          return {
            ...s,
            totalSales: isRet ? s.totalSales : Math.max(0, Number((s.totalSales - target.netTotal).toFixed(3))),
            totalReturns: isRet ? Math.max(0, Number((s.totalReturns - target.netTotal).toFixed(3))) : s.totalReturns,
            expectedCash: isRet
              ? Number((s.expectedCash + cashPaid).toFixed(3))
              : Number((s.expectedCash - cashPaid).toFixed(3)),
            invoiceCount: Math.max(0, s.invoiceCount - 1),
            events: [
              ...s.events,
              {
                id: `ev_${Date.now()}`,
                type: 'expense' as const,
                description: `إلغاء فاتورة ${target.invoiceNumber}`,
                amount: isRet ? target.netTotal : -target.netTotal,
                createdAt: new Date().toISOString(),
              },
            ],
          };
        });

        let nextCustomers = customers;
        if (target.customerId) {
          const reverseSpent = target.type === 'return' ? target.netTotal : -target.netTotal;
          const reversePts = Math.round(reverseSpent * 10);
          nextCustomers = customers.map((c) => {
            if (c.id !== target.customerId) return c;
            const updatedCustomer: Customer = {
              ...c,
              totalSpent: Math.max(0, Number((c.totalSpent + reverseSpent).toFixed(3))),
              loyaltyPoints: Math.max(0, c.loyaltyPoints + reversePts),
            };
            offlineDb.customers.put(updatedCustomer).catch(() => {});
            return updatedCustomer;
          });
          setCustomers(nextCustomers);
        }

        setProducts(nextProducts);
        setShifts(nextShifts);
        offlineDb.products.bulkPut(nextProducts).catch(() => {});
        const updatedShift = nextShifts.find((s) => s.id === target.shiftId);
        if (updatedShift) offlineDb.shifts.put(updatedShift).catch(() => {});

        setInvoices(nextInvoices);
        const voided = nextInvoices.find((i) => i.id === invoiceId);
        if (voided) offlineDb.invoices.put(voided).catch(() => {});
        persistSnapshotToServer({
          invoices: nextInvoices,
          products: nextProducts,
          shifts: nextShifts,
          customers: nextCustomers,
        });
      } else {
        setInvoices(nextInvoices);
        const voided = nextInvoices.find((i) => i.id === invoiceId);
        if (voided) offlineDb.invoices.put(voided).catch(() => {});
        persistSnapshotToServer({ invoices: nextInvoices, products: nextProducts, shifts: nextShifts });
      }
      if (linkedPlan) {
        const nextPlans = installmentPlans.map((p) =>
          p.id === linkedPlan.id
            ? {
                ...p,
                status: 'cancelled' as const,
                notes: `${p.notes ? p.notes + ' | ' : ''}تم الإلغاء تلقائياً لإلغاء الفاتورة ${target.invoiceNumber}`,
                updatedAt: new Date().toISOString(),
              }
            : p
        );
        setInstallmentPlans(nextPlans);
        writeStorageJson(buildScopedStorageKey('installment_plans_v1', currentTenant.id), nextPlans);
        offlineDb.installmentPlans
          .where('tenantId')
          .equals(currentTenant.id)
          .delete()
          .then(() => {
            if (nextPlans.length) return offlineDb.installmentPlans.bulkPut(nextPlans);
          })
          .catch(() => {});
        if (isOnline) {
          fetch('/api/v1/installments', {
            method: 'PUT',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ plans: nextPlans }),
          })
            .then((res) => {
              if (!res.ok && res.status >= 500) {
                return enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'إلغاء خطة تقسيط' });
              }
            })
            .catch(() => enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'إلغاء خطة تقسيط' }));
        } else {
          void enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'إلغاء خطة تقسيط' });
        }
      }

      notifyToast('info', `تم إلغاء الفاتورة ${target.invoiceNumber} وعكس أثرها المالي والمخزني.`);
    },
    [can, currentBranch.id, currentTenant.id, currentTenant.settings.allowNegativeStock, currentUser.id, customers, enqueueStatePatchOffline, getAuthHeaders, installmentPlans, invoices, isBranchManager, isOnline, isSuperAdmin, notifyToast, paymentMethods, persistSnapshotToServer, products, shifts, warehouses]
  );

  const updateInvoice = useCallback(
    (
      invoiceId: string,
      patch: {
        items: Invoice['items'];
        subtotal: number;
        discount: number;
        tax: number;
        netTotal: number;
        payments: Invoice['payments'];
        changeAmount: number;
        invoiceCategory?: Invoice['invoiceCategory'];
        customerId?: string;
        customerName?: string;
        salesRepId?: string;
        salesRepName?: string;
        invoiceNotes?: string;
      }
    ): { ok: boolean; error?: string } => {
      if (!can('invoice.edit')) {
        const msg = 'ليس لديك صلاحية تعديل الفواتير أو المرتجعات.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }
      const target = invoices.find((i) => i.id === invoiceId);
      if (!target) {
        const msg = 'لم يتم العثور على الفاتورة المطلوبة.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }
      if (target.status !== 'completed') {
        const msg = 'لا يمكن تعديل فاتورة ملغاة أو غير مكتملة.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }
      if (!isSuperAdmin && target.branchId !== currentBranch.id) {
        const msg = 'غير مصرح لك بتعديل فاتورة تابعة لفرع آخر.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }
      if (
        !isSuperAdmin &&
        target.userId !== currentUser.id &&
        !(isBranchManager && target.branchId === currentBranch.id)
      ) {
        const msg = 'غير مصرح لك بتعديل فاتورة لمستخدم آخر.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }

      const targetShift = shifts.find((s) => s.id === target.shiftId);
      if (!targetShift || targetShift.status !== 'open') {
        const msg = 'لا يمكن تعديل فاتورة أو مرتجع تابع لوردية مغلقة.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }

      const linkedPlan = installmentPlans.find(
        (p) => p.invoiceId === target.id && p.status !== 'cancelled'
      );
      if (linkedPlan && linkedPlan.totalPaidInstallments > 0.001) {
        const msg = `لا يمكن تعديل الفاتورة ${target.invoiceNumber} من هنا لوجود خطة تقسيط نشطة (${linkedPlan.planNumber}) بأقساط محصّلة.`;
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }

      if (!patch.items || patch.items.length === 0) {
        const msg = 'يجب أن تحتوي الفاتورة على صنف واحد على الأقل.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }
      if (patch.items.some((it) => !Number.isFinite(it.qty) || it.qty <= 0)) {
        const msg = 'كميات جميع الأصناف يجب أن تكون أكبر من صفر.';
        notifyToast('error', msg);
        return { ok: false, error: msg };
      }

      const isRet = target.type === 'return';
      const decimals = currentTenant.settings.decimals ?? 3;
      const round = (n: number) => Number(n.toFixed(decimals));
      const newNet = round(Math.max(0, patch.netTotal));
      const oldNet = round(target.netTotal);

      // Step 1: Reverse old stock impact, then Step 2: apply new stock impact
      const stockDeltaByVariant = new Map<string, number>();
      for (const it of target.items) {
        const key = `${it.productId}::${it.variantId}`;
        // Sale originally deducted qty -> reverse adds qty. Return originally added qty -> reverse subtracts qty.
        stockDeltaByVariant.set(key, (stockDeltaByVariant.get(key) || 0) + (isRet ? -it.qty : it.qty));
      }
      for (const it of patch.items) {
        const key = `${it.productId}::${it.variantId}`;
        stockDeltaByVariant.set(key, (stockDeltaByVariant.get(key) || 0) + (isRet ? it.qty : -it.qty));
      }

      let nextProducts = products;
      let stockError: string | null = null;
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);

      nextProducts = products.map((prod) => {
        const hasChange = prod.variants.some((v) => {
          const d = stockDeltaByVariant.get(`${prod.id}::${v.id}`) || 0;
          return Math.abs(d) > 0.0001;
        });
        if (!hasChange) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const delta = stockDeltaByVariant.get(`${prod.id}::${v.id}`) || 0;
            if (Math.abs(delta) <= 0.0001) return v;
            const res = applyWarehouseStockChange(
              v,
              warehouses,
              target.branchId,
              target.warehouseId,
              delta,
              { allowNegative: allowNeg }
            );
            if (!allowNeg && res.previousQty + delta < -0.0001) {
              stockError = `الرصيد غير كافٍ للصنف ${prod.name} (${v.name}).`;
            }
            return res.variant;
          }),
        };
      });

      if (stockError) {
        notifyToast('error', stockError);
        return { ok: false, error: stockError };
      }

      const oldCat = target.invoiceCategory || 'cash';
      const newCat = patch.invoiceCategory || oldCat;
      const oldCashPaid =
        oldCat === 'credit' || oldCat === 'cash_under_collection'
          ? 0
          : target.payments
              .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash')
              .reduce((sum, p) => sum + p.amount, 0);
      const newCashPaid =
        newCat === 'credit' || newCat === 'cash_under_collection'
          ? 0
          : patch.payments
              .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash')
              .reduce((sum, p) => sum + p.amount, 0);

      const netDelta = round(newNet - oldNet);
      const cashDelta = round(newCashPaid - oldCashPaid);

      const updatedInvoice: Invoice = {
        ...target,
        items: patch.items,
        subtotal: round(patch.subtotal),
        discount: round(patch.discount),
        tax: round(patch.tax),
        netTotal: newNet,
        payments: patch.payments,
        invoiceCategory: newCat,
        customerId: patch.customerId ?? null,
        customerName: patch.customerName ?? null,
        salesRepId: patch.salesRepId,
        salesRepName: patch.salesRepName,
        invoiceNotes: patch.invoiceNotes,
        collectedAmount:
          newCat === 'cash'
            ? newNet
            : Math.min(newNet, round(Number(target.collectedAmount || 0))),
        syncStatus: 'pending',
      };

      const nextInvoices = invoices.map((i) => (i.id === invoiceId ? updatedInvoice : i));

      const nextShifts = shifts.map((s) => {
        if (s.id !== target.shiftId) return s;
        return {
          ...s,
          totalSales: isRet ? s.totalSales : Math.max(0, round(s.totalSales + netDelta)),
          totalReturns: isRet ? Math.max(0, round(s.totalReturns + netDelta)) : s.totalReturns,
          expectedCash: isRet
            ? round(s.expectedCash - cashDelta)
            : round(s.expectedCash + cashDelta),
          events: [
            ...s.events,
            {
              id: `ev_${Date.now()}`,
              type: 'expense' as const,
              description: `تعديل ${isRet ? 'مرتجع' : 'فاتورة'} ${target.invoiceNumber} بواسطة ${currentUser.name}`,
              amount: isRet ? -netDelta : netDelta,
              createdAt: new Date().toISOString(),
            },
          ],
        };
      });

      // Adjust customer totalSpent & loyaltyPoints
      let nextCustomers = customers;
      const oldCustId = target.customerId;
      const newCustId = patch.customerId;
      if (oldCustId || newCustId) {
        const oldSpent = isRet ? -oldNet : oldNet;
        const newSpent = isRet ? -newNet : newNet;
        nextCustomers = customers.map((c) => {
          let deltaSpent = 0;
          if (oldCustId && c.id === oldCustId) deltaSpent -= oldSpent;
          if (newCustId && c.id === newCustId) deltaSpent += newSpent;
          if (Math.abs(deltaSpent) < 0.0001) return c;
          const deltaPts = Math.round(deltaSpent * 10);
          const updatedCustomer: Customer = {
            ...c,
            totalSpent: Math.max(0, round(c.totalSpent + deltaSpent)),
            loyaltyPoints: Math.max(0, c.loyaltyPoints + deltaPts),
          };
          offlineDb.customers.put(updatedCustomer).catch(() => {});
          return updatedCustomer;
        });
        setCustomers(nextCustomers);
      }

      setProducts(nextProducts);
      setShifts(nextShifts);
      setInvoices(nextInvoices);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      offlineDb.invoices.put(updatedInvoice).catch(() => {});
      const updatedShift = nextShifts.find((s) => s.id === target.shiftId);
      if (updatedShift) offlineDb.shifts.put(updatedShift).catch(() => {});

      persistSnapshotToServer({
        invoices: nextInvoices,
        products: nextProducts,
        shifts: nextShifts,
        customers: nextCustomers,
      });

      notifyToast(
        'success',
        `تم حفظ تعديلات ${isRet ? 'المرتجع' : 'الفاتورة'} ${target.invoiceNumber} وتحديث المخزون والوردية.`
      );
      return { ok: true };
    },
    [
      can,
      currentBranch.id,
      currentTenant.settings.allowNegativeStock,
      currentTenant.settings.decimals,
      currentUser.id,
      currentUser.name,
      customers,
      installmentPlans,
      invoices,
      isBranchManager,
      isSuperAdmin,
      notifyToast,
      paymentMethods,
      persistSnapshotToServer,
      products,
      shifts,
      warehouses,
    ]
  );

  const addQuickCustomer = useCallback(
    (
      name: string,
      phone: string,
      extra?: {
        accountNumber?: string;
        address?: string;
        governorate?: string;
        district?: string;
        village?: string;
        deliveryZoneId?: string;
        salesRepId?: string;
      }
    ): Customer => {
      const assignedRep = extra?.salesRepId ? salesReps.find((r) => r.id === extra.salesRepId) : undefined;
      const matchedZone = extra?.deliveryZoneId
        ? storeDeliveryZones.find((z) => z.id === extra.deliveryZoneId)
        : undefined;
      const c: Customer = {
        id: `cus_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        name,
        phone,
        accountNumber: extra?.accountNumber?.trim() || `120301-${String(customers.length + 1).padStart(3, '0')}`,
        governorate: extra?.governorate?.trim() || matchedZone?.governorate || undefined,
        district: extra?.district?.trim() || matchedZone?.district || undefined,
        village: extra?.village?.trim() || matchedZone?.village || matchedZone?.name || undefined,
        deliveryZoneId: matchedZone?.id || extra?.deliveryZoneId?.trim() || undefined,
        address: extra?.address?.trim() || undefined,
        salesRepId: assignedRep?.id,
        salesRepName: assignedRep?.name,
        loyaltyPoints: 0,
        totalSpent: 0,
        createdAt: new Date().toISOString(),
      };
      const next = [c, ...customers];
      setCustomers(next);
      offlineDb.customers.put(c).catch(() => {});
      persistSnapshotToServer({ customers: next });
      notifyToast('success', `تمت إضافة العميل ${name}`);
      return c;
    },
    [currentTenant.id, customers, notifyToast, persistSnapshotToServer, salesReps, storeDeliveryZones]
  );

  const upsertCustomer = useCallback(
    (customer: Customer) => {
      if (!can('customers.manage')) {
        notifyToast('error', 'ليس لديك صلاحية إدارة العملاء.');
        return;
      }
      const rep = customer.salesRepId ? salesReps.find((r) => r.id === customer.salesRepId) : undefined;
      const matchedZone = customer.deliveryZoneId
        ? storeDeliveryZones.find((z) => z.id === customer.deliveryZoneId)
        : undefined;
      const normalized: Customer = {
        ...customer,
        governorate: customer.governorate?.trim() || matchedZone?.governorate || undefined,
        district: customer.district?.trim() || matchedZone?.district || undefined,
        village: customer.village?.trim() || matchedZone?.village || matchedZone?.name || undefined,
        deliveryZoneId: matchedZone?.id || customer.deliveryZoneId || undefined,
        salesRepName: rep?.name || customer.salesRepName,
      };
      const existingCustomer = customers.find((c) => c.id === normalized.id);
      const protectedNormalized: Customer = isSystemCashCustomer(existingCustomer)
        ? { ...normalized, isSystemCash: true }
        : normalized;
      const exists = Boolean(existingCustomer);
      const next = exists
        ? customers.map((c) => (c.id === protectedNormalized.id ? protectedNormalized : c))
        : [protectedNormalized, ...customers];
      setCustomers(next);
      offlineDb.customers.put(protectedNormalized).catch(() => {});

      const affectedPlans = installmentPlans.filter((p) => p.customerId === normalized.id);
      if (affectedPlans.length > 0) {
        const nextPlans = installmentPlans.map((p) =>
          p.customerId === normalized.id
            ? {
                ...p,
                customerName: normalized.name,
                customerPhone: normalized.phone,
                customerAccountNumber: normalized.accountNumber,
                customerGovernorate: normalized.governorate,
                customerDistrict: normalized.district,
                customerVillage: normalized.village,
                customerDeliveryZoneId: normalized.deliveryZoneId,
                customerAddress: normalized.address,
              }
            : p
        );
        setInstallmentPlans(nextPlans);
        persistSnapshotToServer({ customers: next, installmentPlans: nextPlans });
      } else {
        persistSnapshotToServer({ customers: next });
      }
      notifyToast('success', exists ? 'تم تحديث بيانات العميل.' : 'تمت إضافة العميل بنجاح.');
    },
    [can, customers, installmentPlans, notifyToast, persistSnapshotToServer, salesReps, storeDeliveryZones]
  );

  const deleteCustomer = useCallback(
    (customerId: string) => {
      if (!can('customers.manage')) {
        notifyToast('error', 'ليس لديك صلاحية حذف العملاء.');
        return;
      }
      const target = customers.find((c) => c.id === customerId);
      if (isSystemCashCustomer(target)) {
        notifyToast('warning', 'لا يمكن حذف العميل النقدي الثابت للنظام.');
        return;
      }
      const next = customers.filter((c) => c.id !== customerId);
      setCustomers(next);
      offlineDb.customers.delete(customerId).catch(() => {});
      persistSnapshotToServer(
        { customers: next },
        { deletedIds: { customers: [customerId] }, actionLabel: 'حذف عميل' }
      );
      notifyToast('info', 'تم حذف العميل.');
    },
    [can, customers, notifyToast, persistSnapshotToServer]
  );

  const upsertSalesRep = useCallback(
    (rep: SalesRep) => {
      if (!can('sales_reps.manage')) {
        notifyToast('error', 'ليس لديك صلاحية إدارة المناديب.');
        return;
      }
      const exists = salesReps.some((r) => r.id === rep.id);
      const next = exists ? salesReps.map((r) => (r.id === rep.id ? rep : r)) : [rep, ...salesReps];
      setSalesReps(next);
      offlineDb.salesReps.put(rep).catch(() => {});

      const affectedCustomers = customers.filter(
        (c) => c.salesRepId === rep.id && c.salesRepName !== rep.name
      );
      const nextCustomers =
        affectedCustomers.length > 0
          ? customers.map((c) => (c.salesRepId === rep.id ? { ...c, salesRepName: rep.name } : c))
          : customers;
      if (affectedCustomers.length > 0) {
        setCustomers(nextCustomers);
        affectedCustomers.forEach((c) => {
          offlineDb.customers.put({ ...c, salesRepName: rep.name }).catch(() => {});
        });
      }

      persistSnapshotToServer({
        salesReps: next,
        ...(affectedCustomers.length > 0 ? { customers: nextCustomers } : {}),
      });
      notifyToast('success', exists ? `تم تحديث بيانات المندوب ${rep.name}.` : `تمت إضافة المندوب ${rep.name} بنجاح.`);
    },
    [can, customers, notifyToast, persistSnapshotToServer, salesReps]
  );

  const deleteSalesRep = useCallback(
    (repId: string) => {
      if (!can('sales_reps.manage')) {
        notifyToast('error', 'ليس لديك صلاحية حذف المناديب.');
        return;
      }
      const next = salesReps.filter((r) => r.id !== repId);
      setSalesReps(next);
      offlineDb.salesReps.delete(repId).catch(() => {});

      const affectedCustomers = customers.filter((c) => c.salesRepId === repId);
      const nextCustomers =
        affectedCustomers.length > 0
          ? customers.map((c) =>
              c.salesRepId === repId ? { ...c, salesRepId: undefined, salesRepName: undefined } : c
            )
          : customers;
      if (affectedCustomers.length > 0) {
        setCustomers(nextCustomers);
        affectedCustomers.forEach((c) => {
          offlineDb.customers.put({ ...c, salesRepId: undefined, salesRepName: undefined }).catch(() => {});
        });
      }

      persistSnapshotToServer({
        salesReps: next,
        ...(affectedCustomers.length > 0 ? { customers: nextCustomers } : {}),
      });
      notifyToast('info', 'تم حذف المندوب وفك ارتباطه بالعملاء.');
    },
    [can, customers, notifyToast, persistSnapshotToServer, salesReps]
  );

  const upsertCommissionScheme = useCallback(
    (scheme: SalesRepCommissionScheme) => {
      if (!can('sales_reps.manage')) {
        notifyToast('error', 'ليس لديك صلاحية إدارة شرائح عمولة المناديب.');
        return;
      }
      const existingList = currentTenant.settings.salesRepCommissionSchemes || [];
      const exists = existingList.some((s) => s.id === scheme.id);
      const nextSchemes = exists
        ? existingList.map((s) => (s.id === scheme.id ? scheme : s))
        : [scheme, ...existingList];
      const updatedTenant: Tenant = {
        ...currentTenant,
        settings: {
          ...currentTenant.settings,
          salesRepCommissionSchemes: nextSchemes,
        },
      };
      const nextTenants = tenants.map((t) => (t.id === updatedTenant.id ? updatedTenant : t));
      setTenants(nextTenants);
      persistSnapshotToServer({ tenants: nextTenants });
      notifyToast(
        'success',
        exists
          ? `تم تحديث شريحة العمولة "${scheme.name}".`
          : `تم إنشاء شريحة العمولة "${scheme.name}" بنجاح.`
      );
    },
    [can, currentTenant, notifyToast, persistSnapshotToServer, tenants]
  );

  const deleteCommissionScheme = useCallback(
    (schemeId: string) => {
      if (!can('sales_reps.manage')) {
        notifyToast('error', 'ليس لديك صلاحية حذف شرائح عمولة المناديب.');
        return;
      }
      const existingList = currentTenant.settings.salesRepCommissionSchemes || [];
      const nextSchemes = existingList.filter((s) => s.id !== schemeId);
      const updatedTenant: Tenant = {
        ...currentTenant,
        settings: {
          ...currentTenant.settings,
          salesRepCommissionSchemes: nextSchemes,
        },
      };
      const nextTenants = tenants.map((t) => (t.id === updatedTenant.id ? updatedTenant : t));
      setTenants(nextTenants);

      const affectedReps = salesReps.filter((r) => r.commissionSchemeId === schemeId);
      const nextReps = salesReps.map((r) =>
        r.commissionSchemeId === schemeId ? { ...r, commissionSchemeId: undefined } : r
      );
      if (affectedReps.length > 0) {
        setSalesReps(nextReps);
        affectedReps.forEach((r) => {
          offlineDb.salesReps.put({ ...r, commissionSchemeId: undefined }).catch(() => {});
        });
      }
      persistSnapshotToServer({
        tenants: nextTenants,
        ...(affectedReps.length > 0 ? { salesReps: nextReps } : {}),
      });
      notifyToast('info', 'تم حذف شريحة العمولة وفك ارتباطها بالمناديب.');
    },
    [can, currentTenant, notifyToast, persistSnapshotToServer, salesReps, tenants]
  );

  const addExpense = useCallback(
    (category: string, description: string, amount: number, shiftId: string): boolean => {
      if (!can('expenses.manage')) {
        notifyToast('error', 'ليس لديك صلاحية تسجيل المصروفات.');
        return false;
      }
      const targetShift = shifts.find((s) => s.id === shiftId);
      if (!targetShift || targetShift.status === 'closed') {
        notifyToast('error', 'لا يمكن تسجيل مصروف على وردية مغلقة.');
        return false;
      }
      if (!isSuperAdmin && targetShift.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك تسجيل مصروف على وردية فرع آخر.');
        return false;
      }
      if (!isSuperAdmin && targetShift.userId !== currentUser.id && !(isBranchManager && targetShift.branchId === currentBranch.id)) {
        notifyToast('error', 'لا يمكنك تسجيل مصروف على وردية مستخدم آخر.');
        return false;
      }
      const exp: Expense = {
        id: `exp_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        branchId: targetShift.branchId,
        shiftId,
        userId: currentUser.id,
        userName: currentUser.name,
        category,
        description,
        amount,
        createdAt: new Date().toISOString(),
      };
      const nextExpenses = [exp, ...expenses];
      const nextShifts = shifts.map((s) =>
        s.id === shiftId
          ? {
              ...s,
              totalExpenses: Number((s.totalExpenses + amount).toFixed(3)),
              expectedCash: Number((s.expectedCash - amount).toFixed(3)),
              events: [
                ...s.events,
                {
                  id: `ev_exp_${exp.id}`,
                  type: 'expense' as const,
                  description: `مصروف: ${category} (${description})`,
                  amount: -amount,
                  createdAt: exp.createdAt,
                },
              ],
            }
          : s
      );
      setExpenses(nextExpenses);
      setShifts(nextShifts);
      const updatedShift = nextShifts.find((s) => s.id === shiftId);
      if (updatedShift) {
        offlineDb.shifts.put(updatedShift).catch(() => {});
      }
      if (!isOnline) {
        enqueueOfflineOperation({
          uuid: uuidv4(),
          tenantId: currentTenant.id,
          entityType: 'expense',
          payload: exp,
          deviceId,
          createdAt: exp.createdAt,
        }).then(() => refreshSyncQueue(currentTenant.id)).catch(() => {});
      } else {
        persistSnapshotToServer({ expenses: nextExpenses, shifts: nextShifts });
      }
      notifyToast('success', `تم تسجيل المصروف (${formatMoney(amount)}) في الوردية.`);

      if (amount >= currentTenant.settings.expenseAlertThreshold) {
        triggerNotification(
          'expense.threshold',
          'مصروف تجاوز الحد المسموح',
          `سجل ${currentUser.name} مصروفاً بقيمة ${formatMoney(amount)} (${category})`,
          'expenses'
        );
      }
      return true;
    },
    [can, currentBranch.id, currentTenant.id, currentTenant.settings.expenseAlertThreshold, currentUser.id, currentUser.name, deviceId, expenses, formatMoney, isBranchManager, isOnline, isSuperAdmin, notifyToast, persistSnapshotToServer, refreshSyncQueue, shifts, triggerNotification]
  );

  const deleteExpense = useCallback(
    (expenseId: string) => {
      if (!can('expenses.delete')) {
        notifyToast('error', 'ليس لديك صلاحية حذف المصروفات.');
        return;
      }
      const target = expenses.find((e) => e.id === expenseId);
      if (!target) return;
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك بحذف مصروف مستخدم آخر.');
        return;
      }
      const targetShift = shifts.find((s) => s.id === target.shiftId);
      if (targetShift && targetShift.status === 'closed') {
        notifyToast('error', 'لا يمكن حذف مصروف مرتبط بوردية مغلقة.');
        return;
      }
      const nextExpenses = expenses.filter((e) => e.id !== expenseId);
      const nextShifts = shifts.map((s) => {
        if (s.id !== target.shiftId) return s;
        const eventDesc = `مصروف: ${target.category} (${target.description})`;
        let removedEvent = false;
        const nextEvents = s.events.filter((ev) => {
          if (!removedEvent && ev.type === 'expense' && ev.description === eventDesc && Math.abs(ev.amount + target.amount) < 0.001) {
            removedEvent = true;
            return false;
          }
          return true;
        });
        return {
          ...s,
          totalExpenses: Math.max(0, Number((s.totalExpenses - target.amount).toFixed(3))),
          expectedCash: Number((s.expectedCash + target.amount).toFixed(3)),
          events: nextEvents,
        };
      });
      setExpenses(nextExpenses);
      setShifts(nextShifts);
      const updatedShift = nextShifts.find((s) => s.id === target.shiftId);
      if (updatedShift) {
        offlineDb.shifts.put(updatedShift).catch(() => {});
      }
      persistSnapshotToServer(
        { expenses: nextExpenses, shifts: nextShifts },
        { deletedIds: { expenses: [expenseId] }, actionLabel: 'حذف مصروف' }
      );
      notifyToast('info', 'تم حذف المصروف وإعادة المبلغ لصندوق الوردية.');
    },
    [can, currentBranch.id, currentUser.id, expenses, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer, shifts]
  );

  const DEFAULT_EXPENSE_CATEGORIES = useMemo(
    () => ['مستلزمات تشغيل', 'نقل وشحن', 'صيانة ومعدات', 'ضيافة ونظافة', 'مرافق وخدمات', 'أخرى'],
    []
  );

  const expenseCategories = useMemo(() => {
    const custom = currentTenant.settings.expenseCategories;
    return Array.isArray(custom) && custom.length > 0 ? custom : DEFAULT_EXPENSE_CATEGORIES;
  }, [DEFAULT_EXPENSE_CATEGORIES, currentTenant.settings.expenseCategories]);

  const addExpenseCategory = useCallback(
    (rawName: string): boolean => {
      const name = rawName.trim();
      if (!name) return false;
      const existingList =
        Array.isArray(currentTenant.settings.expenseCategories) && currentTenant.settings.expenseCategories.length > 0
          ? currentTenant.settings.expenseCategories
          : DEFAULT_EXPENSE_CATEGORIES;
      if (existingList.some((c) => c.toLowerCase() === name.toLowerCase())) {
        notifyToast('warning', `فئة المصروف "${name}" موجودة بالفعل.`);
        return false;
      }
      const nextList = [...existingList, name];
      const nextTenants = tenants.map((t) =>
        t.id === currentTenant.id
          ? { ...t, settings: { ...t.settings, expenseCategories: nextList } }
          : t
      );
      setTenants(nextTenants);
      persistSnapshotToServer({ tenants: nextTenants });
      notifyToast('success', `تم إنشاء فئة المصروف "${name}".`);
      return true;
    },
    [DEFAULT_EXPENSE_CATEGORIES, currentTenant.id, currentTenant.settings.expenseCategories, notifyToast, persistSnapshotToServer, tenants]
  );

  const deleteExpenseCategory = useCallback(
    (name: string) => {
      const existingList =
        Array.isArray(currentTenant.settings.expenseCategories) && currentTenant.settings.expenseCategories.length > 0
          ? currentTenant.settings.expenseCategories
          : DEFAULT_EXPENSE_CATEGORIES;
      const nextList = existingList.filter((c) => c !== name);
      if (nextList.length === 0) {
        notifyToast('warning', 'يجب الإبقاء على فئة مصروفات واحدة على الأقل.');
        return;
      }
      const nextTenants = tenants.map((t) =>
        t.id === currentTenant.id
          ? { ...t, settings: { ...t.settings, expenseCategories: nextList } }
          : t
      );
      setTenants(nextTenants);
      persistSnapshotToServer({ tenants: nextTenants });
      notifyToast('info', `تم حذف فئة "${name}".`);
    },
    [DEFAULT_EXPENSE_CATEGORIES, currentTenant.id, currentTenant.settings.expenseCategories, notifyToast, persistSnapshotToServer, tenants]
  );

  const addAccountingVoucher = useCallback(
    (
      draft: Omit<AccountingVoucher, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'> & {
        createdAt?: string;
      }
    ): AccountingVoucher | null => {
      const permRequired: PermissionKey =
        draft.type === 'receipt'
          ? 'accounting.receipt'
          : draft.type === 'payment'
          ? 'accounting.payment'
          : 'accounting.journal';
      if (!can(permRequired)) {
        notifyToast('error', 'ليس لديك صلاحية إصدار هذا النوع من السندات المحاسبية.');
        return null;
      }
      if (!isSuperAdmin && draft.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك إصدار سند محاسبي لفرع آخر.');
        return null;
      }
      const effectiveCreatedAt = draft.createdAt || new Date().toISOString();
      if (isDateInLockedPeriod(effectiveCreatedAt, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `الفترة المحاسبية مغلقة حتى تاريخ ${currentTenant.settings.accountingPeriodLockDate}. لا يمكن تسجيل سندات بتاريخ سابق.`
        );
        return null;
      }

      let resolvedAmount = draft.amount;
      if (draft.lines && draft.lines.length > 0) {
        const check = validateCompoundJournalLines(draft.lines, currentTenant.settings.decimals);
        if (!check.valid) {
          notifyToast('error', check.error || 'القيد المركّب غير متزن.');
          return null;
        }
        resolvedAmount = check.totalDebit;
      } else if (resolvedAmount <= 0 || Number.isNaN(resolvedAmount)) {
        notifyToast('error', 'يرجى إدخال مبلغ صحيح أكبر من الصفر.');
        return null;
      }

      // Enforce Chart of Accounts rules (inactive, aggregate, securityLevel, accountSide)
      const mergedCoa = mergeChartOfAccounts(currentTenant.settings.chartOfAccounts);
      const coaById = new Map(mergedCoa.map((a) => [a.id, a]));
      const sideChecks: Array<{ id?: string; side: 'debit' | 'credit'; amount: number }> =
        draft.lines && draft.lines.length > 0
          ? draft.lines
              .filter((ln) => Number(ln.debit || 0) > 0 || Number(ln.credit || 0) > 0)
              .map((ln) => ({
                id: ln.accountId,
                side: Number(ln.debit || 0) > 0 ? 'debit' : 'credit',
                amount: Number(ln.debit || 0) > 0 ? Number(ln.debit) : Number(ln.credit),
              }))
          : [
              ...(draft.toAccountId ? [{ id: draft.toAccountId, side: 'debit' as const, amount: resolvedAmount }] : []),
              ...(draft.fromAccountId ? [{ id: draft.fromAccountId, side: 'credit' as const, amount: resolvedAmount }] : []),
            ];

      const limitWarnings: string[] = [];
      for (const sc of sideChecks) {
        if (!sc.id) continue;
        const acc = coaById.get(sc.id);
        if (!acc) continue;
        if (acc.active === false) {
          notifyToast('error', `لا يمكن الترحيل إلى الحساب غير الفعّال: (${acc.code} - ${acc.name}).`);
          return null;
        }
        if (acc.accountKind === 'aggregate') {
          notifyToast('error', `الحساب (${acc.code} - ${acc.name}) تجميعي للعرض فقط ولا يقبل الترحيل المباشر.`);
          return null;
        }
        if (
          !canUserAccessAccountSecurity(acc.securityLevel, {
            role: currentUser.role,
            isSuperAdmin,
            isBranchManager,
          })
        ) {
          notifyToast('error', `درجة سرية الحساب (${acc.code} - ${acc.name}) أعلى من صلاحيات حسابك.`);
          return null;
        }
        if (acc.accountSide === 'debit' && sc.side === 'credit') {
          notifyToast('error', `الحساب (${acc.code} - ${acc.name}) مضبوط كـ «مدين فقط» ولا يقبل قيداً دائناً.`);
          return null;
        }
        if (acc.accountSide === 'credit' && sc.side === 'debit') {
          notifyToast('error', `الحساب (${acc.code} - ${acc.name}) مضبوط كـ «دائن فقط» ولا يقبل قيداً مديناً.`);
          return null;
        }
        if (
          acc.maxLimit &&
          acc.maxLimit > 0 &&
          acc.maxLimitSide === sc.side &&
          sc.amount > acc.maxLimit
        ) {
          limitWarnings.push(`${acc.code} (${acc.name})`);
        }
      }

      const full: AccountingVoucher = {
        ...draft,
        amount: resolvedAmount,
        status: draft.status || 'posted',
        id: `acc_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: effectiveCreatedAt,
      };
      const next = [full, ...accountingVouchers];
      setAccountingVouchers(next);
      persistSnapshotToServer({ accountingVouchers: next });
      const label =
        full.type === 'receipt'
          ? 'سند القبض'
          : full.type === 'payment'
          ? 'سند الصرف'
          : full.type === 'opening'
          ? 'سند القيد الافتتاحي'
          : 'سند اليومية';
      notifyToast('success', `تم اعتماد ${label} (${full.voucherNumber}) بقيمة ${formatMoney(full.amount)}.`);
      if (limitWarnings.length > 0) {
        notifyToast('error', `تحذير الحد الأعلى: تجاوز القيد الحد المحدد للحساب: ${limitWarnings.join('، ')}.`);
      }
      return full;
    },
    [accountingVouchers, can, currentBranch.id, currentTenant.id, currentTenant.settings.accountingPeriodLockDate, currentTenant.settings.chartOfAccounts, currentTenant.settings.decimals, currentUser.id, currentUser.name, currentUser.role, formatMoney, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer]
  );

  const reverseAccountingVoucher = useCallback(
    (voucherId: string, reason: string): AccountingVoucher | null => {
      if (!can('accounting.delete') && !can('accounting.journal')) {
        notifyToast('error', 'ليس لديك صلاحية إلغاء أو عكس السندات المحاسبية.');
        return null;
      }
      const target = accountingVouchers.find((v) => v.id === voucherId);
      if (!target) return null;
      if (target.status === 'voided') {
        notifyToast('warning', 'هذا السند ملغى بقيد عكسي مسبقاً.');
        return null;
      }
      if (target.status === 'draft') {
        notifyToast('info', 'المسودة غير مرحّلة — يمكنك حذفها مباشرةً دون قيد عكسي.');
        return null;
      }
      if (target.reversedVoucherId) {
        notifyToast('warning', 'لا يمكن عكس قيد عكسي.');
        return null;
      }
      const nowIso = new Date().toISOString();
      if (
        isDateInLockedPeriod(target.createdAt, currentTenant.settings.accountingPeriodLockDate) ||
        isDateInLockedPeriod(nowIso, currentTenant.settings.accountingPeriodLockDate)
      ) {
        notifyToast(
          'error',
          `الفترة المحاسبية مغلقة حتى تاريخ ${currentTenant.settings.accountingPeriodLockDate}. لا يمكن عكس السند.`
        );
        return null;
      }
      const cleanReason = reason.trim() || 'إلغاء بقيد عكسي';
      const revNumber = getNextSequentialVoucherNumber(
        'reversal',
        accountingVouchers.map((v) => v.voucherNumber),
        nowIso
      );
      const revVoucher: AccountingVoucher = {
        id: `acc_rev_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        branchId: target.branchId,
        voucherNumber: revNumber,
        type: 'journal',
        channel: target.channel,
        status: 'posted',
        fromAccountId: target.toAccountId,
        toAccountId: target.fromAccountId,
        fromAccount: target.toAccount,
        toAccount: target.fromAccount,
        category: `قيد عكسي لإلغاء ${target.voucherNumber}`,
        partyType: target.partyType,
        partyId: target.partyId,
        partyName: target.partyName,
        salesRepId: target.salesRepId,
        salesRepName: target.salesRepName,
        amount: target.amount,
        lines: target.lines?.map((ln) => ({
          ...ln,
          debit: ln.credit,
          credit: ln.debit,
          memo: `عكس: ${ln.memo || target.voucherNumber}`,
        })),
        reversedVoucherId: target.id,
        referenceNo: target.voucherNumber,
        notes: `سبب الإلغاء: ${cleanReason}`,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: nowIso,
      };
      const updatedOriginal: AccountingVoucher = {
        ...target,
        status: 'voided',
        voidReason: cleanReason,
        voidedAt: nowIso,
        voidedBy: currentUser.name,
      };
      const nextVouchers = [
        revVoucher,
        ...accountingVouchers.map((v) => (v.id === target.id ? updatedOriginal : v)),
      ];
      setAccountingVouchers(nextVouchers);

      let nextInvoices = invoices;
      if (target.linkedInvoiceId) {
        nextInvoices = invoices.map((inv) => {
          if (inv.id !== target.linkedInvoiceId) return inv;
          const prevCollected = inv.collectedAmount || 0;
          const newCollected = Math.max(0, Number((prevCollected - target.amount).toFixed(3)));
          const newStatus =
            newCollected <= 0.001
              ? 'pending'
              : newCollected >= inv.netTotal - 0.001
              ? 'collected'
              : 'partial';
          const updatedInv: Invoice = {
            ...inv,
            collectedAmount: newCollected,
            collectionStatus: newStatus,
            collectedAt: newStatus === 'pending' ? undefined : inv.collectedAt,
            collectionVoucherId: inv.collectionVoucherId === target.id ? undefined : inv.collectionVoucherId,
          };
          offlineDb.invoices.put(updatedInv).catch(() => {});
          return updatedInv;
        });
        setInvoices(nextInvoices);
      }

      let nextPlans = installmentPlans;
      let plansChanged = false;
      nextPlans = installmentPlans.map((plan) => {
        const hasVoucher = plan.installments.some((it) =>
          (it.payments || []).some((p) => p.voucherId === target.id)
        );
        if (!hasVoucher) return plan;
        plansChanged = true;
        const nextItems = plan.installments.map((it) => {
          const remainingPays = (it.payments || []).filter((p) => p.voucherId !== target.id);
          if (remainingPays.length === (it.payments || []).length) return it;
          const nextPaid = roundMoney(
            remainingPays.reduce((s, p) => s + Number(p.amount || 0), 0),
            currentTenant.settings.decimals
          );
          return {
            ...it,
            paidAmount: nextPaid,
            status:
              nextPaid >= it.amount - 0.0009
                ? ('paid' as const)
                : nextPaid > 0.0009
                ? ('partial' as const)
                : ('unpaid' as const),
            paidAt: nextPaid >= it.amount - 0.0009 ? it.paidAt : undefined,
            payments: remainingPays,
          };
        });
        return recalcInstallmentPlanTotals(
          {
            ...plan,
            installments: nextItems,
            updatedAt: nowIso,
          },
          currentTenant.settings.decimals
        );
      });
      if (plansChanged) {
        setInstallmentPlans(nextPlans);
        writeStorageJson(buildScopedStorageKey('installment_plans_v1', currentTenant.id), nextPlans);
        offlineDb.installmentPlans
          .where('tenantId')
          .equals(currentTenant.id)
          .delete()
          .then(() => {
            if (nextPlans.length) return offlineDb.installmentPlans.bulkPut(nextPlans);
          })
          .catch(() => {});
        if (isOnline) {
          fetch('/api/v1/installments', {
            method: 'PUT',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ plans: nextPlans }),
          })
            .then(async (res) => {
              if (res.status === 401) {
                const errJson = await res.json().catch(() => ({}));
                if (errJson?.code === 'SESSION_REPLACED') forceRemoteLogout(errJson.activeDeviceLabel);
                return;
              }
              if (!res.ok && res.status >= 500) {
                return enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'عكس تحصيل أقساط' });
              }
            })
            .catch(() => enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'عكس تحصيل أقساط' }));
        } else {
          void enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'عكس تحصيل أقساط' });
        }
      }

      persistSnapshotToServer({ accountingVouchers: nextVouchers, invoices: nextInvoices });
      notifyToast('success', `تم إلغاء السند ${target.voucherNumber} وإنشاء القيد العكسي ${revNumber}.`);
      return revVoucher;
    },
    [accountingVouchers, can, currentTenant.id, currentTenant.settings.accountingPeriodLockDate, currentTenant.settings.decimals, currentUser.id, currentUser.name, enqueueStatePatchOffline, forceRemoteLogout, getAuthHeaders, installmentPlans, invoices, isOnline, notifyToast, persistSnapshotToServer]
  );

  const deleteAccountingVoucher = useCallback(
    (voucherId: string) => {
      if (!can('accounting.delete')) {
        notifyToast('error', 'ليس لديك صلاحية حذف السندات المحاسبية.');
        return;
      }
      const target = accountingVouchers.find((v) => v.id === voucherId);
      if (!target) return;
      if (!canAccessRecord({ userId: target.userId, branchId: target.branchId })) {
        notifyToast('error', 'غير مصرح لك بحذف سند محاسبي لمستخدم أو فرع آخر.');
        return;
      }
      if (isDateInLockedPeriod(target.createdAt, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `الفترة المحاسبية مغلقة حتى تاريخ ${currentTenant.settings.accountingPeriodLockDate}. لا يمكن حذف السند.`
        );
        return;
      }
      const next = accountingVouchers.filter((v) => v.id !== voucherId);
      setAccountingVouchers(next);

      let nextInvoices = invoices;
      if (target.linkedInvoiceId) {
        nextInvoices = invoices.map((inv) => {
          if (inv.id !== target.linkedInvoiceId) return inv;
          const prevCollected = inv.collectedAmount || 0;
          const newCollected = Math.max(0, Number((prevCollected - target.amount).toFixed(3)));
          const newStatus =
            newCollected <= 0.001
              ? 'pending'
              : newCollected >= inv.netTotal - 0.001
              ? 'collected'
              : 'partial';
          const updatedInv: Invoice = {
            ...inv,
            collectedAmount: newCollected,
            collectionStatus: newStatus,
            collectedAt: newStatus === 'pending' ? undefined : inv.collectedAt,
            collectionVoucherId: inv.collectionVoucherId === target.id ? undefined : inv.collectionVoucherId,
          };
          offlineDb.invoices.put(updatedInv).catch(() => {});
          return updatedInv;
        });
        setInvoices(nextInvoices);
      }

      let nextPlans = installmentPlans;
      let plansChanged = false;
      nextPlans = installmentPlans.map((plan) => {
        const hasVoucher = plan.installments.some((it) =>
          (it.payments || []).some((p) => p.voucherId === target.id)
        );
        if (!hasVoucher) return plan;
        plansChanged = true;
        const nextItems = plan.installments.map((it) => {
          const remainingPays = (it.payments || []).filter((p) => p.voucherId !== target.id);
          if (remainingPays.length === (it.payments || []).length) return it;
          const nextPaid = roundMoney(
            remainingPays.reduce((s, p) => s + Number(p.amount || 0), 0),
            currentTenant.settings.decimals
          );
          return {
            ...it,
            paidAmount: nextPaid,
            status:
              nextPaid >= it.amount - 0.0009
                ? ('paid' as const)
                : nextPaid > 0.0009
                ? ('partial' as const)
                : ('unpaid' as const),
            paidAt: nextPaid >= it.amount - 0.0009 ? it.paidAt : undefined,
            payments: remainingPays,
          };
        });
        return recalcInstallmentPlanTotals(
          {
            ...plan,
            installments: nextItems,
            updatedAt: new Date().toISOString(),
          },
          currentTenant.settings.decimals
        );
      });
      if (plansChanged) {
        setInstallmentPlans(nextPlans);
        writeStorageJson(buildScopedStorageKey('installment_plans_v1', currentTenant.id), nextPlans);
        offlineDb.installmentPlans
          .where('tenantId')
          .equals(currentTenant.id)
          .delete()
          .then(() => {
            if (nextPlans.length) return offlineDb.installmentPlans.bulkPut(nextPlans);
          })
          .catch(() => {});
        if (isOnline) {
          fetch('/api/v1/installments', {
            method: 'PUT',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ plans: nextPlans }),
          })
            .then(async (res) => {
              if (res.status === 401) {
                const errJson = await res.json().catch(() => ({}));
                if (errJson?.code === 'SESSION_REPLACED') forceRemoteLogout(errJson.activeDeviceLabel);
                return;
              }
              if (!res.ok && res.status >= 500) {
                return enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'تحديث خطط التقسيط' });
              }
            })
            .catch(() => enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'تحديث خطط التقسيط' }));
        } else {
          void enqueueStatePatchOffline({ installmentPlans: nextPlans }, { actionLabel: 'تحديث خطط التقسيط' });
        }
      }

      persistSnapshotToServer(
        {
          accountingVouchers: next,
          ...(target.linkedInvoiceId ? { invoices: nextInvoices } : {}),
        },
        { deletedIds: { accountingVouchers: [voucherId] }, actionLabel: 'حذف سند محاسبي' }
      );
      notifyToast('info', `تم إلغاء السند ${target.voucherNumber} وعكس أثره المحاسبي.`);
    },
    [accountingVouchers, can, canAccessRecord, currentTenant.id, currentTenant.settings.decimals, enqueueStatePatchOffline, getAuthHeaders, installmentPlans, invoices, isOnline, notifyToast, persistSnapshotToServer]
  );

  const collectInvoice = useCallback(
    (
      invoiceId: string,
      params: { channel: 'cash' | 'bank'; amount: number; notes?: string; createdAt?: string }
    ): AccountingVoucher | null => {
      if (!can('accounting.receipt')) {
        notifyToast('error', 'ليس لديك صلاحية إصدار سند قبض لتحصيل الفاتورة.');
        return null;
      }
      const target = invoices.find((i) => i.id === invoiceId);
      if (!target || target.status !== 'completed' || target.type !== 'sale') {
        notifyToast('error', 'الفاتورة غير صالحة للتحصيل.');
        return null;
      }
      if (!isSuperAdmin && target.branchId !== currentBranch.id) {
        notifyToast('error', 'غير مصرح لك بتحصيل فاتورة تابعة لفرع آخر.');
        return null;
      }

      const category = resolveInvoiceCategory(target);
      if (category === 'cash') {
        notifyToast('info', 'هذه الفاتورة نقدية ومحصّلة بالكامل عند الإصدار.');
        return null;
      }

      const alreadyCollected = Number(target.collectedAmount || 0);
      const remaining = Math.max(0, Number((target.netTotal - alreadyCollected).toFixed(3)));
      const collectAmount = Number((params.amount || 0).toFixed(3));
      if (collectAmount <= 0 || Number.isNaN(collectAmount)) {
        notifyToast('error', 'يرجى إدخال مبلغ تحصيل صحيح أكبر من الصفر.');
        return null;
      }
      if (collectAmount > remaining + 0.001) {
        notifyToast('error', `المبلغ المدخل يتجاوز الرصيد المتبقي (${formatMoney(remaining)}).`);
        return null;
      }

      const linkedCust = target.customerId ? customers.find((c) => c.id === target.customerId) : undefined;
      const resolvedRepId = target.salesRepId || linkedCust?.salesRepId || undefined;
      const resolvedRepName =
        target.salesRepName ||
        (resolvedRepId ? salesReps.find((r) => r.id === resolvedRepId)?.name : undefined) ||
        linkedCust?.salesRepName ||
        undefined;

      const isUnderCollection = category === 'cash_under_collection';
      const createdAt = params.createdAt || new Date().toISOString();
      const voucherNumber = `RV-INV-${Date.now().toString().slice(-6)}`;
      const voucher: AccountingVoucher = {
        id: `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        tenantId: currentTenant.id,
        branchId: target.branchId,
        voucherNumber,
        type: 'receipt',
        channel: params.channel,
        fromAccountId: isUnderCollection ? 'coa_110103' : 'coa_110301',
        toAccountId: params.channel === 'bank' ? 'coa_110201' : 'coa_110101',
        fromAccount: isUnderCollection
          ? '120103 · نقدية تحت التحصيل (فواتير قيد التحصيل)'
          : '120301 · حسابات العملاء (مبيعات آجلة)',
        toAccount:
          params.channel === 'bank'
            ? '120201 · الحساب البنكي ومبيعات الشبكة (كي نت/بطاقات)'
            : '120101 · الصندوق النقدي الرئيسي (خزينة الورديات)',
        category: isUnderCollection ? 'تحصيل فاتورة نقدية تحت التحصيل' : 'سداد فاتورة آجلة من عميل',
        partyType: target.customerId ? 'customer' : 'other',
        partyId: target.customerId || undefined,
        partyName: target.customerName || undefined,
        salesRepId: resolvedRepId,
        salesRepName: resolvedRepName,
        amount: collectAmount,
        referenceNo: target.invoiceNumber,
        linkedInvoiceId: target.id,
        notes:
          params.notes?.trim() ||
          `${isUnderCollection ? 'تحصيل نقدية تحت التحصيل' : 'تحصيل ذمة آجلة'} للفاتورة ${target.invoiceNumber}`,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt,
      };

      const nextCollected = Math.min(target.netTotal, Number((alreadyCollected + collectAmount).toFixed(3)));
      const nextStatus: Invoice['collectionStatus'] =
        nextCollected >= target.netTotal - 0.001 ? 'collected' : 'partial';

      const nextInvoices = invoices.map((inv) => {
        if (inv.id !== target.id) return inv;
        const updatedInv: Invoice = {
          ...inv,
          collectedAmount: nextCollected,
          collectionStatus: nextStatus,
          collectedAt: createdAt,
          collectionVoucherId: voucher.id,
        };
        offlineDb.invoices.put(updatedInv).catch(() => {});
        return updatedInv;
      });
      const nextVouchers = [voucher, ...accountingVouchers];

      setInvoices(nextInvoices);
      setAccountingVouchers(nextVouchers);
      persistSnapshotToServer({
        invoices: nextInvoices,
        accountingVouchers: nextVouchers,
      });

      notifyToast(
        'success',
        `تم تحصيل ${formatMoney(collectAmount)} من الفاتورة ${target.invoiceNumber} وإصدار سند القبض ${voucherNumber}.`
      );
      return voucher;
    },
    [accountingVouchers, can, currentBranch.id, currentTenant.id, currentUser.id, currentUser.name, customers, formatMoney, invoices, isSuperAdmin, notifyToast, persistSnapshotToServer, salesReps]
  );

  // Scoped localStorage hydration for installment plans per tenant
  const installmentsStorageKey = useMemo(
    () => buildScopedStorageKey('installment_plans_v1', currentTenant.id),
    [currentTenant.id]
  );

  useEffect(() => {
    const saved = readStorageJson<InstallmentPlan[]>(installmentsStorageKey, []);
    setInstallmentPlans(Array.isArray(saved) ? saved : []);
  }, [installmentsStorageKey]);

  const persistInstallmentPlans = useCallback(
    (next: InstallmentPlan[]) => {
      setInstallmentPlans(next);
      writeStorageJson(installmentsStorageKey, next);
      offlineDb.installmentPlans
        .where('tenantId')
        .equals(currentTenant.id)
        .delete()
        .then(() => {
          if (next.length) return offlineDb.installmentPlans.bulkPut(next);
        })
        .catch(() => {});
      if (isOnline) {
        fetch('/api/v1/installments', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ plans: next }),
        })
          .then((res) => {
            if (!res.ok && res.status >= 500) {
              return enqueueStatePatchOffline({ installmentPlans: next }, { actionLabel: 'خطط التقسيط' });
            }
          })
          .catch(() => enqueueStatePatchOffline({ installmentPlans: next }, { actionLabel: 'خطط التقسيط' }));
      } else {
        void enqueueStatePatchOffline({ installmentPlans: next }, { actionLabel: 'خطط التقسيط' });
      }
    },
    [currentTenant.id, enqueueStatePatchOffline, getAuthHeaders, installmentsStorageKey, isOnline]
  );

  const createInstallmentPlan = useCallback(
    (params: {
      invoiceId: string;
      invoiceOverride?: Invoice;
      downPayment: number;
      downPaymentMethodId?: string;
      downPaymentMethodName?: string;
      installmentCount: number;
      installmentAmount: number;
      firstDueDate: string;
      salesRepId?: string;
      notes?: string;
      collectAdditionalDownPaymentChannel?: 'cash' | 'bank';
      alreadyPaidDownPayment?: boolean;
    }): InstallmentPlan | null => {
      if (!can('installments.manage') && !can('installments.create') && !can('pos.sell')) {
        notifyToast('error', 'ليس لديك صلاحية إنشاء خطة تقسيط.');
        return null;
      }
      const inv = params.invoiceOverride || invoices.find((i) => i.id === params.invoiceId);
      if (!inv || inv.type !== 'sale' || inv.status !== 'completed') {
        notifyToast('error', 'الفاتورة غير صالحة لإنشاء خطة تقسيط.');
        return null;
      }
      const existingActive = installmentPlans.find(
        (p) => p.invoiceId === inv.id && p.status !== 'cancelled'
      );
      if (existingActive) {
        notifyToast('warning', `توجد بالفعل خطة تقسيط نشطة للفاتورة ${inv.invoiceNumber}.`);
        return existingActive;
      }
      if (!inv.customerId) {
        notifyToast('error', 'يجب ربط الفاتورة بعميل مسجل لإنشاء خطة تقسيط.');
        return null;
      }

      const decimals = currentTenant.settings.decimals;
      const schedule = buildInstallmentSchedule({
        totalAmount: inv.netTotal,
        downPayment: params.downPayment,
        count: params.installmentCount,
        installmentAmount: params.installmentAmount,
        firstDueDate: params.firstDueDate,
        decimals,
      });

      if (!schedule.valid) {
        notifyToast('error', schedule.error || 'بيانات جدول الأقساط غير صالحة.');
        return null;
      }

      const cust = customers.find((c) => c.id === inv.customerId);
      const repId = params.salesRepId || inv.salesRepId || cust?.salesRepId || undefined;
      const repName =
        (repId ? salesReps.find((r) => r.id === repId)?.name : undefined) ||
        inv.salesRepName ||
        cust?.salesRepName ||
        undefined;

      const nowIso = new Date().toISOString();
      const seqNum = installmentPlans.filter((p) => p.tenantId === currentTenant.id).length + 1;
      const planNumber = `INS-${String(seqNum).padStart(4, '0')}`;
      const planId = `inst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

      const repObj = repId ? salesReps.find((r) => r.id === repId) : undefined;
      const productFixedCommissionTotal = computeItemsFixedCommission(inv.items, products, decimals);
      const collectionCommissionRateSnapshot = Math.max(
        0,
        Number(repObj?.installmentCollectionCommissionRate) || 0
      );

      const plan: InstallmentPlan = {
        id: planId,
        planNumber,
        tenantId: currentTenant.id,
        branchId: inv.branchId,
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerId: inv.customerId,
        customerName: inv.customerName || cust?.name || 'عميل',
        customerPhone: cust?.phone,
        customerAccountNumber: cust?.accountNumber,
        customerGovernorate: cust?.governorate,
        customerDistrict: cust?.district,
        customerVillage: cust?.village,
        customerDeliveryZoneId: cust?.deliveryZoneId,
        customerAddress: cust?.address,
        salesRepId: repId,
        salesRepName: repName,
        salesRepPhone: repObj?.phone,
        productFixedCommissionTotal,
        collectionCommissionRateSnapshot,
        totalAmount: roundMoney(inv.netTotal, decimals),
        downPayment: roundMoney(params.downPayment, decimals),
        downPaymentMethodId: params.downPaymentMethodId,
        downPaymentMethodName: params.downPaymentMethodName,
        financedAmount: schedule.financedAmount,
        installmentCount: schedule.installments.length,
        baseInstallmentAmount: schedule.baseInstallmentAmount,
        lastInstallmentAmount: schedule.lastInstallmentAmount,
        firstDueDate: params.firstDueDate,
        installments: schedule.installments,
        totalPaidInstallments: 0,
        remainingBalance: schedule.financedAmount,
        status: 'active',
        notes: params.notes?.trim() || undefined,
        createdByUserId: currentUser.id,
        createdByUserName: currentUser.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // If converting an existing credit invoice and collecting a fresh down payment now,
      // issue a real receipt voucher for the new down payment difference to keep GL exact.
      let nextVouchers = accountingVouchers;
      const alreadyCollected = Number(inv.collectedAmount || 0);
      const extraDownPayment =
        !params.alreadyPaidDownPayment && params.downPayment > alreadyCollected + 0.001
          ? roundMoney(params.downPayment - alreadyCollected, decimals)
          : 0;

      if (extraDownPayment > 0 && params.collectAdditionalDownPaymentChannel) {
        const ch = params.collectAdditionalDownPaymentChannel;
        const voucherNumber = getNextSequentialVoucherNumber(
          'receipt',
          accountingVouchers
            .filter((v) => v.tenantId === currentTenant.id)
            .map((v) => v.voucherNumber)
        );
        const dpVoucher: AccountingVoucher = {
          id: `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          tenantId: currentTenant.id,
          branchId: inv.branchId,
          voucherNumber,
          type: 'receipt',
          channel: ch,
          fromAccountId: 'coa_110301',
          toAccountId: ch === 'bank' ? 'coa_110201' : 'coa_110101',
          fromAccount: '120301 · حسابات العملاء (مبيعات آجلة)',
          toAccount:
            ch === 'bank'
              ? '120201 · الحساب البنكي ومبيعات الشبكة (كي نت/بطاقات)'
              : '120101 · الصندوق النقدي الرئيسي (خزينة الورديات)',
          category: 'مقدم خطة تقسيط فاتورة',
          partyType: 'customer',
          partyId: inv.customerId,
          partyName: inv.customerName || cust?.name || undefined,
          salesRepId: repId,
          salesRepName: repName,
          amount: extraDownPayment,
          referenceNo: planNumber,
          linkedInvoiceId: inv.id,
          notes: `مقدم خطة التقسيط ${planNumber} للفاتورة ${inv.invoiceNumber}`,
          userId: currentUser.id,
          userName: currentUser.name,
          createdAt: nowIso,
        };
        nextVouchers = [dpVoucher, ...accountingVouchers];
        setAccountingVouchers(nextVouchers);
      }

      const nextPlans = [plan, ...installmentPlans];
      persistInstallmentPlans(nextPlans);

      const nextCollected = Math.max(alreadyCollected, roundMoney(params.downPayment, decimals));
      let nextInvoicesSnapshot: Invoice[] = [];
      setInvoices((prev) => {
        const exists = prev.some((row) => row.id === inv.id);
        const source = exists ? prev : [inv, ...prev];
        nextInvoicesSnapshot = source.map((row) => {
          if (row.id !== inv.id) return row;
          const updatedInv: Invoice = {
            ...row,
            isInstallment: true,
            installmentPlanId: planId,
            collectedAmount: nextCollected,
            collectionStatus:
              nextCollected >= row.netTotal - 0.001
                ? 'collected'
                : nextCollected > 0.001
                ? 'partial'
                : 'pending',
            dueDate: schedule.installments[schedule.installments.length - 1]?.dueDate || row.dueDate,
          };
          offlineDb.invoices.put(updatedInv).catch(() => {});
          return updatedInv;
        });
        return nextInvoicesSnapshot;
      });
      persistSnapshotToServer({
        invoices: nextInvoicesSnapshot.length > 0 ? nextInvoicesSnapshot : invoices,
        ...(nextVouchers !== accountingVouchers ? { accountingVouchers: nextVouchers } : {}),
      });

      notifyToast(
        'success',
        `تم إنشاء خطة التقسيط ${planNumber} للفاتورة ${inv.invoiceNumber} بعدد ${plan.installmentCount} قسط.`
      );
      return plan;
    },
    [
      accountingVouchers,
      can,
      currentTenant.id,
      currentTenant.settings.decimals,
      currentUser.id,
      currentUser.name,
      customers,
      installmentPlans,
      invoices,
      notifyToast,
      persistInstallmentPlans,
      persistSnapshotToServer,
      salesReps,
    ]
  );

  const createStandaloneInstallmentInvoice = useCallback(
    (params: {
      branchId: string;
      warehouseId?: string;
      invoiceDate: string;
      customerId: string;
      salesRepId?: string;
      items: InvoiceItem[];
      subtotal: number;
      discount: number;
      tax: number;
      netTotal: number;
      downPayment: number;
      downPaymentMethodId?: string;
      downPaymentMethodName?: string;
      installmentCount: number;
      installmentAmount: number;
      firstDueDate: string;
      notes?: string;
    }): { invoice: Invoice; plan: InstallmentPlan } | null => {
      if (!can('installments.manage') && !can('installments.create') && !can('pos.sell')) {
        notifyToast('error', 'ليس لديك صلاحية إنشاء فاتورة تقسيط.');
        return null;
      }
      if (!currentTenant.settings.installmentsEnabled) {
        notifyToast('error', 'موديول التقسيط غير مفعّل في الإعدادات.');
        return null;
      }
      if (!isSuperAdmin && params.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك إصدار فاتورة تقسيط خارج فرعك المعتمد.');
        return null;
      }
      if (!params.customerId) {
        notifyToast('error', 'يرجى اختيار العميل لإصدار فاتورة التقسيط.');
        return null;
      }
      if (!params.items || params.items.length === 0) {
        notifyToast('error', 'يرجى إضافة صنف واحد على الأقل إلى الفاتورة.');
        return null;
      }
      const hasInvalidLine = params.items.some(
        (it) => !Number.isFinite(it.qty) || it.qty <= 0 || !Number.isFinite(it.unitPrice) || it.unitPrice < 0
      );
      if (hasInvalidLine) {
        notifyToast('error', 'تأكد من صحة الكميات والأسعار لجميع الأصناف.');
        return null;
      }
      if (params.discount > 0 && !can('pos.discount')) {
        notifyToast('error', 'ليس لديك صلاحية منح خصم على الفاتورة.');
        return null;
      }

      const branchObj = branches.find((b) => b.id === params.branchId) || currentBranch;
      const cust = customers.find((c) => c.id === params.customerId);
      if (!cust) {
        notifyToast('error', 'العميل المختار غير موجود.');
        return null;
      }

      const cleanDate = (params.invoiceDate || '').trim();
      const now = new Date();
      const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const effectiveInvoiceDate = /^\d{4}-\d{2}-\d{2}$/.test(cleanDate) ? cleanDate : todayLocal;
      if (isDateInLockedPeriod(effectiveInvoiceDate, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `التاريخ ${effectiveInvoiceDate} يقع ضمن فترة محاسبية مقفلة (حتى ${currentTenant.settings.accountingPeriodLockDate}).`
        );
        return null;
      }

      const decimals = currentTenant.settings.decimals;
      const netTotal = roundMoney(params.netTotal, decimals);
      const downPayment = roundMoney(Math.max(0, params.downPayment), decimals);
      if (netTotal <= 0) {
        notifyToast('error', 'صافي الفاتورة يجب أن يكون أكبر من صفر.');
        return null;
      }

      const schedule = buildInstallmentSchedule({
        totalAmount: netTotal,
        downPayment,
        count: params.installmentCount,
        installmentAmount: params.installmentAmount,
        firstDueDate: params.firstDueDate,
        decimals,
      });
      if (!schedule.valid) {
        notifyToast('error', schedule.error || 'بيانات جدول الأقساط غير صالحة.');
        return null;
      }

      const resolvedWh =
        (params.warehouseId ? warehouses.find((w) => w.id === params.warehouseId) : undefined) ||
        resolveDefaultWarehouseForBranch(warehouses, branchObj.id, 'pos') ||
        resolveDefaultWarehouseForBranch(warehouses, branchObj.id);
      const saleWhId = resolvedWh?.id;
      const saleWhName = resolvedWh?.name;

      const allowNegative = Boolean(currentTenant.settings.allowNegativeStock);
      if (!allowNegative) {
        for (const item of params.items) {
          const prod = products.find((p) => p.id === item.productId);
          const v = prod?.variants.find((vr) => vr.id === item.variantId);
          const available = v ? getVariantWarehouseStock(v, saleWhId, branchObj.id, warehouses) : 0;
          const requestedQty = params.items
            .filter((it) => it.productId === item.productId && it.variantId === item.variantId)
            .reduce((s, it) => s + it.qty, 0);
          if (requestedQty > available + 0.0001) {
            notifyToast(
              'error',
              `الكمية المطلوبة من "${item.productName} (${item.variantName})" تتجاوز المتوفر (${available}) في ${saleWhName || branchObj.name}.`
            );
            return null;
          }
        }
      }

      const repId = params.salesRepId || cust.salesRepId || undefined;
      const repName =
        (repId ? salesReps.find((r) => r.id === repId)?.name : undefined) ||
        cust.salesRepName ||
        undefined;

      const nowIso = now.toISOString();
      const createdAt =
        effectiveInvoiceDate === todayLocal ? nowIso : `${effectiveInvoiceDate}T12:00:00.000Z`;
      const branchPrefix = branchObj.code.split('-')[0] || 'MAIN';
      const existingBranchNums = invoices
        .filter((i) => i.branchId === branchObj.id)
        .flatMap((i) => [i.invoiceNumber, i.offlineInvoiceNumber || ''])
        .filter(Boolean);
      const { invoiceNumber } = buildConfiguredOrSequentialInvoiceNumber({
        tenantSettings: currentTenant.settings,
        storeSettings,
        type: 'sale',
        invoiceCategory: 'credit',
        branchPrefix,
        existingBranchNums,
        existingAllNums: invoices.map((i) => i.invoiceNumber),
        isOfflineDual: false,
      });

      const creditMethod = paymentMethods.find((m) => m.type === 'credit');
      const nonCreditMethods = paymentMethods.filter((m) => m.active && m.type !== 'credit');
      const dpPm =
        (params.downPaymentMethodId
          ? nonCreditMethods.find((m) => m.id === params.downPaymentMethodId)
          : undefined) || nonCreditMethods[0];
      const financedRemaining = schedule.financedAmount;

      const payments: InvoicePayment[] = [
        ...(downPayment > 0 && dpPm
          ? [
              {
                paymentMethodId: dpPm.id,
                methodName: `${dpPm.name} (مقدم تقسيط)`,
                amount: downPayment,
              },
            ]
          : []),
        ...(financedRemaining > 0
          ? [
              {
                paymentMethodId: creditMethod?.id || 'pm_credit',
                methodName: `${creditMethod?.name || 'آجل'} (تقسيط)`,
                amount: financedRemaining,
              },
            ]
          : []),
      ];

      const invoiceId = uuidv4();
      const seqNum = installmentPlans.filter((p) => p.tenantId === currentTenant.id).length + 1;
      const planNumber = `INS-${String(seqNum).padStart(4, '0')}`;
      const planId = `inst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

      const invoice: Invoice = {
        id: invoiceId,
        uuid: invoiceId,
        tenantId: currentTenant.id,
        branchId: branchObj.id,
        warehouseId: saleWhId,
        warehouseName: saleWhName,
        shiftId: '',
        userId: currentUser.id,
        userName: currentUser.name,
        customerId: cust.id,
        customerName: cust.name,
        salesRepId: repId,
        salesRepName: repName,
        invoiceNumber,
        invoiceDate: effectiveInvoiceDate,
        type: 'sale',
        invoiceCategory: 'cash',
        isInstallment: true,
        installmentPlanId: planId,
        printFormat: 'a4',
        collectionStatus:
          downPayment >= netTotal - 0.001
            ? 'collected'
            : downPayment > 0
            ? 'partial'
            : 'pending',
        collectedAmount: downPayment,
        collectedAt: downPayment > 0 ? createdAt : undefined,
        dueDate: schedule.installments[schedule.installments.length - 1]?.dueDate,
        invoiceNotes: params.notes?.trim() || undefined,
        status: 'completed',
        subtotal: roundMoney(params.subtotal, decimals),
        discount: roundMoney(params.discount, decimals),
        tax: roundMoney(params.tax, decimals),
        netTotal,
        items: params.items,
        payments,
        createdAt,
        createdOffline: !isOnline,
        deviceId: getOrCreateDeviceId(),
        syncStatus: isOnline ? 'synced' : 'pending',
      };

      const repObj = repId ? salesReps.find((r) => r.id === repId) : undefined;
      const productFixedCommissionTotal = computeItemsFixedCommission(params.items, products, decimals);
      const collectionCommissionRateSnapshot = Math.max(
        0,
        Number(repObj?.installmentCollectionCommissionRate) || 0
      );

      const plan: InstallmentPlan = {
        id: planId,
        planNumber,
        tenantId: currentTenant.id,
        branchId: branchObj.id,
        invoiceId,
        invoiceNumber,
        customerId: cust.id,
        customerName: cust.name,
        customerPhone: cust.phone,
        customerAccountNumber: cust.accountNumber,
        customerGovernorate: cust.governorate,
        customerDistrict: cust.district,
        customerVillage: cust.village,
        customerDeliveryZoneId: cust.deliveryZoneId,
        customerAddress: cust.address,
        salesRepId: repId,
        salesRepName: repName,
        salesRepPhone: repObj?.phone,
        productFixedCommissionTotal,
        collectionCommissionRateSnapshot,
        totalAmount: netTotal,
        downPayment,
        downPaymentMethodId: dpPm?.id || params.downPaymentMethodId,
        downPaymentMethodName: dpPm?.name || params.downPaymentMethodName,
        financedAmount: schedule.financedAmount,
        installmentCount: schedule.installments.length,
        baseInstallmentAmount: schedule.baseInstallmentAmount,
        lastInstallmentAmount: schedule.lastInstallmentAmount,
        firstDueDate: params.firstDueDate,
        installments: schedule.installments,
        totalPaidInstallments: 0,
        remainingBalance: schedule.financedAmount,
        status: 'active',
        notes: params.notes?.trim() || undefined,
        createdByUserId: currentUser.id,
        createdByUserName: currentUser.name,
        createdAt,
        updatedAt: nowIso,
      };

      // Deduct stock from chosen warehouse
      const nextProducts = products.map((prod) => {
        const matchingItems = params.items.filter((it) => it.productId === prod.id);
        if (!matchingItems.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const qtyTotal = matchingItems
              .filter((it) => it.variantId === v.id)
              .reduce((sum, it) => sum + it.qty, 0);
            if (!qtyTotal) return v;
            return applyWarehouseStockChange(
              v,
              warehouses,
              branchObj.id,
              saleWhId,
              -qtyTotal,
              { allowNegative }
            ).variant;
          }),
        };
      });

      // Update customer stats
      const earnedPts = Math.round(netTotal * 10);
      const nextCustomers = customers.map((c) => {
        if (c.id !== cust.id) return c;
        const updatedCustomer: Customer = {
          ...c,
          totalSpent: roundMoney(c.totalSpent + netTotal, decimals),
          loyaltyPoints: c.loyaltyPoints + earnedPts,
        };
        offlineDb.customers.put(updatedCustomer).catch(() => {});
        return updatedCustomer;
      });

      const nextInvoices = [invoice, ...invoices];
      const nextPlans = [plan, ...installmentPlans];

      setProducts(nextProducts);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      setCustomers(nextCustomers);
      setInvoices(nextInvoices);
      offlineDb.invoices.put(invoice).catch(() => {});
      persistInstallmentPlans(nextPlans);

      persistSnapshotToServer({
        invoices: nextInvoices,
        products: nextProducts,
        customers: nextCustomers,
      });

      notifyToast(
        'success',
        `تم إصدار فاتورة التقسيط ${invoiceNumber} وخطة الأقساط ${planNumber} (${plan.installmentCount} قسط) وترحيلها محاسبياً.`
      );
      return { invoice, plan };
    },
    [
      branches,
      can,
      currentBranch,
      currentTenant.id,
      currentTenant.settings.accountingPeriodLockDate,
      currentTenant.settings.allowNegativeStock,
      currentTenant.settings.decimals,
      currentTenant.settings.installmentsEnabled,
      currentUser.id,
      currentUser.name,
      customers,
      installmentPlans,
      invoices,
      isOnline,
      isSuperAdmin,
      notifyToast,
      paymentMethods,
      persistInstallmentPlans,
      persistSnapshotToServer,
      products,
      salesReps,
      warehouses,
    ]
  );

  const collectInstallmentPayment = useCallback(
    (
      planId: string,
      installmentNumber: number,
      params: {
        channel: 'cash' | 'bank';
        amount: number;
        salesRepId?: string;
        notes?: string;
        paidAt?: string;
      }
    ): { plan: InstallmentPlan; voucher: AccountingVoucher; isPartial: boolean; remaining: number } | null => {
      if (!can('installments.manage') && !can('installments.collect') && !can('accounting.receipt')) {
        notifyToast('error', 'ليس لديك صلاحية تحصيل الأقساط وإصدار سندات القبض.');
        return null;
      }
      const plan = installmentPlans.find((p) => p.id === planId);
      if (!plan) {
        notifyToast('error', 'خطة التقسيط غير موجودة.');
        return null;
      }
      if (!isSuperAdmin && plan.branchId !== currentBranch.id) {
        notifyToast('error', 'غير مصرح لك بتحصيل قسط تابع لفرع آخر.');
        return null;
      }
      const paidAt = params.paidAt || new Date().toISOString();
      if (isDateInLockedPeriod(paidAt, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `الفترة المحاسبية مغلقة حتى تاريخ ${currentTenant.settings.accountingPeriodLockDate}.`
        );
        return null;
      }

      const targetItem = plan.installments.find((it) => it.number === installmentNumber);
      if (!targetItem) {
        notifyToast('error', `القسط رقم ${installmentNumber} غير موجود في الخطة.`);
        return null;
      }

      const decimals = currentTenant.settings.decimals;
      const repId = params.salesRepId || plan.salesRepId || undefined;
      const repName =
        (repId ? salesReps.find((r) => r.id === repId)?.name : undefined) ||
        plan.salesRepName ||
        undefined;

      // Reuse the same voucher number when completing or adding to a partially paid installment
      const existingVoucherNo = getInstallmentVoucherNumber(targetItem);
      const reusedVoucher = Boolean(existingVoucherNo);
      const voucherNumber =
        existingVoucherNo ||
        getNextSequentialVoucherNumber(
          'receipt',
          accountingVouchers
            .filter((v) => v.tenantId === currentTenant.id)
            .map((v) => v.voucherNumber)
        );
      const voucherId = `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

      const applyRes = applyInstallmentPayment(plan, installmentNumber, params.amount, {
        channel: params.channel,
        voucherId,
        voucherNumber,
        salesRepId: repId,
        salesRepName: repName,
        notes: params.notes,
        collectedByUserId: currentUser.id,
        collectedByUserName: currentUser.name,
        paidAt,
        decimals,
      });

      if (!applyRes.ok || !applyRes.plan || !applyRes.paymentRecord || !applyRes.updatedItem) {
        notifyToast('error', applyRes.error || 'تعذر تحصيل القسط.');
        return null;
      }

      const itemRemaining = Math.max(
        0,
        roundMoney(applyRes.updatedItem.amount - applyRes.updatedItem.paidAmount, decimals)
      );
      const isPartial = itemRemaining > 0.0009;
      const partialNoteSuffix = isPartial
        ? ` (دفعة جزئية — مدفوع ${formatMoney(applyRes.updatedItem.paidAmount)} من ${formatMoney(applyRes.updatedItem.amount)}، متبقي ${formatMoney(itemRemaining)} بنفس السند)`
        : reusedVoucher
        ? ` (استكمال سداد بنفس السند ${voucherNumber})`
        : '';

      const voucher: AccountingVoucher = {
        id: voucherId,
        tenantId: currentTenant.id,
        branchId: plan.branchId,
        voucherNumber,
        type: 'receipt',
        channel: params.channel,
        fromAccountId: 'coa_110301',
        toAccountId: params.channel === 'bank' ? 'coa_110201' : 'coa_110101',
        fromAccount: '120301 · حسابات العملاء (مبيعات آجلة)',
        toAccount:
          params.channel === 'bank'
            ? '120201 · الحساب البنكي ومبيعات الشبكة (كي نت/بطاقات)'
            : '120101 · الصندوق النقدي الرئيسي (خزينة الورديات)',
        category: 'تحصيل قسط فاتورة',
        partyType: 'customer',
        partyId: plan.customerId,
        partyName: plan.customerName,
        salesRepId: repId,
        salesRepName: repName,
        amount: applyRes.paymentRecord.amount,
        referenceNo: `${plan.invoiceNumber} · قسط ${installmentNumber}/${plan.installmentCount}`,
        linkedInvoiceId: plan.invoiceId,
        notes:
          (params.notes?.trim()
            ? `${params.notes.trim()}${partialNoteSuffix}`
            : `تحصيل قسط ${installmentNumber} من ${plan.installmentCount} - خطة ${plan.planNumber} - فاتورة ${plan.invoiceNumber}${partialNoteSuffix}`),
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: paidAt,
      };

      const nextPlans = installmentPlans.map((p) => (p.id === plan.id ? applyRes.plan! : p));
      persistInstallmentPlans(nextPlans);

      const nextVouchers = [voucher, ...accountingVouchers];
      setAccountingVouchers(nextVouchers);

      const nextInvoices = invoices.map((inv) => {
        if (inv.id !== plan.invoiceId) return inv;
        const newCollected = Math.min(
          inv.netTotal,
          roundMoney(plan.downPayment + applyRes.plan!.totalPaidInstallments, decimals)
        );
        const newStatus: Invoice['collectionStatus'] =
          newCollected >= inv.netTotal - 0.001 ? 'collected' : 'partial';
        const updatedInv: Invoice = {
          ...inv,
          collectedAmount: newCollected,
          collectionStatus: newStatus,
          collectedAt: paidAt,
          collectionVoucherId: voucher.id,
        };
        offlineDb.invoices.put(updatedInv).catch(() => {});
        return updatedInv;
      });
      setInvoices(nextInvoices);

      persistSnapshotToServer({
        invoices: nextInvoices,
        accountingVouchers: nextVouchers,
      });

      notifyToast(
        'success',
        isPartial
          ? `تم سداد جزء (${formatMoney(applyRes.paymentRecord.amount)}) من قسط ${installmentNumber}/${plan.installmentCount} بنفس السند ${voucherNumber} · المتبقي ${formatMoney(itemRemaining)}.`
          : reusedVoucher
          ? `تم استكمال سداد قسط ${installmentNumber}/${plan.installmentCount} بمبلغ ${formatMoney(applyRes.paymentRecord.amount)} وإغلاق السند ${voucherNumber}.`
          : `تم تحصيل قسط ${installmentNumber} من ${plan.installmentCount} بمبلغ ${formatMoney(
              applyRes.paymentRecord.amount
            )} وإصدار سند قبض ${voucherNumber}.`
      );
      return { plan: applyRes.plan, voucher, isPartial, remaining: itemRemaining };
    },
    [
      accountingVouchers,
      can,
      currentBranch.id,
      currentTenant.id,
      currentTenant.settings.accountingPeriodLockDate,
      currentTenant.settings.decimals,
      currentUser.id,
      currentUser.name,
      formatMoney,
      installmentPlans,
      invoices,
      isSuperAdmin,
      notifyToast,
      persistInstallmentPlans,
      persistSnapshotToServer,
      salesReps,
    ]
  );

  const collectBulkInstallmentPayments = useCallback(
    (
      entries: Array<{
        planId: string;
        installmentNumber: number;
        amount: number;
        salesRepId?: string;
        notes?: string;
      }>,
      sharedParams: {
        channel: 'cash' | 'bank';
        salesRepId?: string;
        notes?: string;
        paidAt?: string;
      }
    ) => {
      if (
        !can('installments.manage') &&
        !can('installments.bulk_collect') &&
        !can('installments.collect') &&
        !can('accounting.receipt')
      ) {
        notifyToast('error', 'ليس لديك صلاحية التحصيل المجمع للأقساط وإصدار سندات القبض.');
        return null;
      }
      if (!entries || entries.length === 0) {
        notifyToast('warning', 'يرجى تحديد قسط واحد على الأقل للتحصيل المجمع.');
        return null;
      }
      const paidAt = sharedParams.paidAt || new Date().toISOString();
      if (isDateInLockedPeriod(paidAt, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `الفترة المحاسبية مغلقة حتى تاريخ ${currentTenant.settings.accountingPeriodLockDate}.`
        );
        return null;
      }

      const decimals = currentTenant.settings.decimals;
      let workingPlans = [...installmentPlans];
      const newVouchers: AccountingVoucher[] = [];
      const existingVoucherNums = accountingVouchers
        .filter((v) => v.tenantId === currentTenant.id)
        .map((v) => v.voucherNumber);
      const updatedInvoiceMap = new Map<string, { plan: InstallmentPlan; lastVoucherId: string }>();
      const results: Array<{
        plan: InstallmentPlan;
        installmentNumber: number;
        voucher: AccountingVoucher;
        amount: number;
        isPartial: boolean;
        remaining: number;
        reusedVoucher: boolean;
      }> = [];
      const skipped: string[] = [];

      entries.forEach((entry, idx) => {
        const planIdx = workingPlans.findIndex((p) => p.id === entry.planId);
        if (planIdx === -1) {
          skipped.push(`خطة غير موجودة (${entry.planId})`);
          return;
        }
        const plan = workingPlans[planIdx];
        if (!isSuperAdmin && plan.branchId !== currentBranch.id) {
          skipped.push(`${plan.planNumber} #${entry.installmentNumber} (فرع آخر)`);
          return;
        }
        const targetItem = plan.installments.find((it) => it.number === entry.installmentNumber);
        if (!targetItem) {
          skipped.push(`${plan.planNumber} #${entry.installmentNumber} (غير موجود)`);
          return;
        }

        const repId = entry.salesRepId || sharedParams.salesRepId || plan.salesRepId || undefined;
        const repName =
          (repId ? salesReps.find((r) => r.id === repId)?.name : undefined) ||
          plan.salesRepName ||
          undefined;

        const existingVoucherNo = getInstallmentVoucherNumber(targetItem);
        const reusedVoucher = Boolean(existingVoucherNo);
        const voucherNumber =
          existingVoucherNo || getNextSequentialVoucherNumber('receipt', existingVoucherNums);
        if (!existingVoucherNo) {
          existingVoucherNums.push(voucherNumber);
        }
        const voucherId = `acc_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

        const applyRes = applyInstallmentPayment(plan, entry.installmentNumber, entry.amount, {
          channel: sharedParams.channel,
          voucherId,
          voucherNumber,
          salesRepId: repId,
          salesRepName: repName,
          notes: entry.notes || sharedParams.notes,
          collectedByUserId: currentUser.id,
          collectedByUserName: currentUser.name,
          paidAt,
          decimals,
        });

        if (!applyRes.ok || !applyRes.plan || !applyRes.paymentRecord || !applyRes.updatedItem) {
          skipped.push(`${plan.planNumber} #${entry.installmentNumber} (${applyRes.error || 'تعذر التحصيل'})`);
          return;
        }

        workingPlans[planIdx] = applyRes.plan;

        const itemRemaining = Math.max(
          0,
          roundMoney(applyRes.updatedItem.amount - applyRes.updatedItem.paidAmount, decimals)
        );
        const isPartial = itemRemaining > 0.0009;
        const partialNoteSuffix = isPartial
          ? ` (دفعة جزئية — مدفوع ${formatMoney(applyRes.updatedItem.paidAmount)} من ${formatMoney(applyRes.updatedItem.amount)}، متبقي ${formatMoney(itemRemaining)} بنفس السند)`
          : reusedVoucher
          ? ` (استكمال سداد بنفس السند ${voucherNumber})`
          : '';
        const customNote = (entry.notes || sharedParams.notes || '').trim();

        const voucher: AccountingVoucher = {
          id: voucherId,
          tenantId: currentTenant.id,
          branchId: plan.branchId,
          voucherNumber,
          type: 'receipt',
          channel: sharedParams.channel,
          fromAccountId: 'coa_110301',
          toAccountId: sharedParams.channel === 'bank' ? 'coa_110201' : 'coa_110101',
          fromAccount: '120301 · حسابات العملاء (مبيعات آجلة)',
          toAccount:
            sharedParams.channel === 'bank'
              ? '120201 · الحساب البنكي ومبيعات الشبكة (كي نت/بطاقات)'
              : '120101 · الصندوق النقدي الرئيسي (خزينة الورديات)',
          category: 'تحصيل قسط فاتورة',
          partyType: 'customer',
          partyId: plan.customerId,
          partyName: plan.customerName,
          salesRepId: repId,
          salesRepName: repName,
          amount: applyRes.paymentRecord.amount,
          referenceNo: `${plan.invoiceNumber} · قسط ${entry.installmentNumber}/${plan.installmentCount}`,
          linkedInvoiceId: plan.invoiceId,
          notes: customNote
            ? `${customNote}${partialNoteSuffix}`
            : `تحصيل مجمع — قسط ${entry.installmentNumber} من ${plan.installmentCount} - خطة ${plan.planNumber} - فاتورة ${plan.invoiceNumber}${partialNoteSuffix}`,
          userId: currentUser.id,
          userName: currentUser.name,
          createdAt: paidAt,
        };

        newVouchers.push(voucher);
        updatedInvoiceMap.set(plan.invoiceId, { plan: applyRes.plan, lastVoucherId: voucher.id });
        results.push({
          plan: applyRes.plan,
          installmentNumber: entry.installmentNumber,
          voucher,
          amount: applyRes.paymentRecord.amount,
          isPartial,
          remaining: itemRemaining,
          reusedVoucher,
        });
      });

      if (results.length === 0) {
        notifyToast('error', skipped[0] || 'لم يتم تحصيل أي قسط.');
        return null;
      }

      persistInstallmentPlans(workingPlans);
      const nextVouchers = [...newVouchers.reverse(), ...accountingVouchers];
      setAccountingVouchers(nextVouchers);

      const nextInvoices = invoices.map((inv) => {
        const hit = updatedInvoiceMap.get(inv.id);
        if (!hit) return inv;
        const newCollected = Math.min(
          inv.netTotal,
          roundMoney(hit.plan.downPayment + hit.plan.totalPaidInstallments, decimals)
        );
        const newStatus: Invoice['collectionStatus'] =
          newCollected >= inv.netTotal - 0.001 ? 'collected' : 'partial';
        const updatedInv: Invoice = {
          ...inv,
          collectedAmount: newCollected,
          collectionStatus: newStatus,
          collectedAt: paidAt,
          collectionVoucherId: hit.lastVoucherId,
        };
        offlineDb.invoices.put(updatedInv).catch(() => {});
        return updatedInv;
      });
      setInvoices(nextInvoices);

      persistSnapshotToServer({
        invoices: nextInvoices,
        accountingVouchers: nextVouchers,
      });

      const totalPaid = roundMoney(
        results.reduce((s, r) => s + r.amount, 0),
        decimals
      );
      notifyToast(
        'success',
        `تم التحصيل المجمع لـ ${results.length} قسط بإجمالي ${formatMoney(totalPaid)} وإصدار إيصال مستقل لكل قسط.${
          skipped.length > 0 ? ` (تم تخطي ${skipped.length})` : ''
        }`
      );
      return { results, skipped };
    },
    [
      accountingVouchers,
      can,
      currentBranch.id,
      currentTenant.id,
      currentTenant.settings.accountingPeriodLockDate,
      currentTenant.settings.decimals,
      currentUser.id,
      currentUser.name,
      formatMoney,
      installmentPlans,
      invoices,
      isSuperAdmin,
      notifyToast,
      persistInstallmentPlans,
      persistSnapshotToServer,
      salesReps,
    ]
  );

  const updateInstallmentSchedule = useCallback(
    (
      planId: string,
      params: {
        installments: InstallmentItem[];
        salesRepId?: string;
        notes?: string;
      }
    ): InstallmentPlan | null => {
      if (
        (currentUser.role === 'sales_rep' && !can('installments.edit')) ||
        (!can('installments.manage') && !can('installments.edit') && !can('invoice.edit'))
      ) {
        notifyToast('error', 'ليس لديك صلاحية تعديل جدول الأقساط.');
        return null;
      }
      const plan = installmentPlans.find((p) => p.id === planId);
      if (!plan) {
        notifyToast('error', 'خطة التقسيط غير موجودة.');
        return null;
      }
      if (!isSuperAdmin && plan.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك تعديل خطة تقسيط تابعة لفرع آخر.');
        return null;
      }
      if (plan.status === 'cancelled') {
        notifyToast('error', 'خطة التقسيط ملغاة ولا يمكن تعديلها.');
        return null;
      }

      const nextRepId = params.salesRepId !== undefined ? (params.salesRepId || undefined) : plan.salesRepId;
      const repObj = nextRepId ? salesReps.find((r) => r.id === nextRepId) : undefined;
      const nextRepName = nextRepId ? (repObj?.name || plan.salesRepName) : undefined;
      const nextRepPhone = nextRepId ? (repObj?.phone || undefined) : undefined;

      const res = applyManualScheduleEdit(plan, params.installments, {
        salesRepId: nextRepId,
        salesRepName: nextRepName,
        salesRepPhone: nextRepPhone,
        notes: params.notes !== undefined ? (params.notes.trim() || undefined) : plan.notes,
        decimals: currentTenant.settings.decimals,
      });

      if (!res.ok || !res.plan) {
        notifyToast('error', res.error || 'تعذر حفظ تعديلات جدول الأقساط.');
        return null;
      }

      const updatedPlan = res.plan;
      const nextPlans = installmentPlans.map((p) => (p.id === planId ? updatedPlan : p));
      persistInstallmentPlans(nextPlans);

      const newDueDate = updatedPlan.installments[updatedPlan.installments.length - 1]?.dueDate;
      const linkedInv = invoices.find((i) => i.id === plan.invoiceId);
      if (linkedInv) {
        const updatedInvoice: Invoice = {
          ...linkedInv,
          salesRepId: nextRepId,
          salesRepName: nextRepName,
          dueDate: newDueDate,
          invoiceNotes: params.notes !== undefined ? (params.notes.trim() || undefined) : linkedInv.invoiceNotes,
        };
        const nextInvoices = invoices.map((i) => (i.id === linkedInv.id ? updatedInvoice : i));
        setInvoices(nextInvoices);
        offlineDb.invoices.put(updatedInvoice).catch(() => {});
        persistSnapshotToServer({ invoices: nextInvoices });
      }

      notifyToast(
        'success',
        `تم تحديث جدول الأقساط (${updatedPlan.installmentCount} قسط) بنجاح مع حماية جميع الأقساط المدفوعة.`
      );
      return updatedPlan;
    },
    [
      can,
      currentBranch.id,
      currentTenant.settings.decimals,
      currentUser.role,
      installmentPlans,
      invoices,
      isSuperAdmin,
      notifyToast,
      persistInstallmentPlans,
      persistSnapshotToServer,
      salesReps,
    ]
  );

  const updateInstallmentInvoice = useCallback(
    (
      planId: string,
      params: {
        invoiceDate?: string;
        warehouseId?: string;
        customerId?: string;
        salesRepId?: string;
        items?: InvoiceItem[];
        subtotal?: number;
        discount?: number;
        tax?: number;
        netTotal?: number;
        downPayment?: number;
        downPaymentMethodId?: string;
        notes?: string;
        installments: InstallmentItem[];
      }
    ): { invoice: Invoice; plan: InstallmentPlan } | null => {
      if (
        (currentUser.role === 'sales_rep' && !can('installments.edit')) ||
        (!can('installments.manage') && !can('installments.edit') && !can('invoice.edit'))
      ) {
        notifyToast('error', 'ليس لديك صلاحية تعديل فاتورة التقسيط.');
        return null;
      }
      const plan = installmentPlans.find((p) => p.id === planId);
      if (!plan) {
        notifyToast('error', 'خطة التقسيط غير موجودة.');
        return null;
      }
      if (!isSuperAdmin && plan.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك تعديل فاتورة تقسيط تابعة لفرع آخر.');
        return null;
      }
      if (plan.status === 'cancelled') {
        notifyToast('error', 'خطة التقسيط ملغاة ولا يمكن تعديلها.');
        return null;
      }
      const inv = invoices.find((i) => i.id === plan.invoiceId);
      if (!inv) {
        notifyToast('error', 'الفاتورة المرتبطة غير موجودة.');
        return null;
      }

      const decimals = currentTenant.settings.decimals;
      const isStandalone = !inv.shiftId;
      const lockDate = currentTenant.settings.accountingPeriodLockDate;

      const oldDate = (inv.invoiceDate || inv.createdAt || '').slice(0, 10);
      const nextDate = params.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(params.invoiceDate)
        ? params.invoiceDate
        : oldDate;

      const nextItems = params.items && params.items.length > 0 ? params.items : inv.items;
      const nextSubtotal = roundMoney(params.subtotal ?? inv.subtotal, decimals);
      const nextDiscount = roundMoney(params.discount ?? inv.discount, decimals);
      const nextTax = roundMoney(params.tax ?? inv.tax, decimals);
      const nextNetTotal = roundMoney(params.netTotal ?? inv.netTotal, decimals);
      const nextDownPayment = roundMoney(Math.max(0, params.downPayment ?? plan.downPayment), decimals);

      const totalsChanged =
        Math.abs(nextNetTotal - inv.netTotal) > 0.001 ||
        Math.abs(nextDownPayment - plan.downPayment) > 0.001 ||
        nextDate !== oldDate ||
        Boolean(params.items);

      if (!isStandalone && totalsChanged) {
        notifyToast(
          'error',
          'لا يمكن تعديل أصناف أو إجمالي فاتورة صادرة من نقطة البيع (مرتبطة بوردية). يمكنك تعديل جدول الأقساط المتبقية والمندوب فقط.'
        );
        return null;
      }

      if (isStandalone && totalsChanged) {
        if (isDateInLockedPeriod(oldDate, lockDate) || isDateInLockedPeriod(nextDate, lockDate)) {
          notifyToast('error', `لا يمكن تعديل فاتورة تقع ضمن فترة محاسبية مقفلة (حتى ${lockDate}).`);
          return null;
        }
        if (nextDiscount > inv.discount + 0.001 && !can('pos.discount')) {
          notifyToast('error', 'ليس لديك صلاحية زيادة الخصم على الفاتورة.');
          return null;
        }
        if (!nextItems || nextItems.length === 0) {
          notifyToast('error', 'يجب أن تحتوي الفاتورة على صنف واحد على الأقل.');
          return null;
        }
        if (nextItems.some((it) => !Number.isFinite(it.qty) || it.qty <= 0 || !Number.isFinite(it.unitPrice) || it.unitPrice < 0)) {
          notifyToast('error', 'تحقق من صحة الكميات والأسعار لجميع الأصناف.');
          return null;
        }
      }

      const nextFinanced = roundMoney(nextNetTotal - nextDownPayment, decimals);
      if (nextNetTotal <= 0) {
        notifyToast('error', 'صافي الفاتورة يجب أن يكون أكبر من صفر.');
        return null;
      }
      if (nextDownPayment >= nextNetTotal - 0.0001 && plan.totalPaidInstallments > 0.0009) {
        notifyToast('error', 'قيمة المقدم لا يمكن أن تتجاوز المتبقي بعد الأقساط المدفوعة بالفعل.');
        return null;
      }
      if (nextFinanced < plan.totalPaidInstallments - 0.001) {
        notifyToast(
          'error',
          `المبلغ المقسّط (${nextFinanced}) أقل من الأقساط المدفوعة بالفعل (${plan.totalPaidInstallments}).`
        );
        return null;
      }

      // Customer validation
      const nextCustId =
        params.customerId && params.customerId !== plan.customerId
          ? (plan.totalPaidInstallments > 0.001 ? plan.customerId : params.customerId)
          : plan.customerId;
      if (params.customerId && params.customerId !== plan.customerId && plan.totalPaidInstallments > 0.001) {
        notifyToast('error', 'لا يمكن تغيير العميل بعد تحصيل دفعات من الأقساط.');
        return null;
      }
      const nextCust = customers.find((c) => c.id === nextCustId);
      if (!nextCust) {
        notifyToast('error', 'العميل المختار غير موجود.');
        return null;
      }

      const nextRepId = params.salesRepId !== undefined ? (params.salesRepId || undefined) : plan.salesRepId;
      const repObj = nextRepId ? salesReps.find((r) => r.id === nextRepId) : undefined;
      const nextRepName = nextRepId ? (repObj?.name || plan.salesRepName) : undefined;
      const nextRepPhone = nextRepId ? (repObj?.phone || undefined) : undefined;

      // Validate & apply schedule edit against new financed amount
      const schedRes = applyManualScheduleEdit(plan, params.installments, {
        targetTotalAmount: nextNetTotal,
        targetDownPayment: nextDownPayment,
        targetFinancedAmount: nextFinanced,
        salesRepId: nextRepId,
        salesRepName: nextRepName,
        salesRepPhone: nextRepPhone,
        notes: params.notes !== undefined ? (params.notes.trim() || undefined) : plan.notes,
        decimals,
      });
      if (!schedRes.ok || !schedRes.plan) {
        notifyToast('error', schedRes.error || 'بيانات جدول الأقساط غير مطابقة لصافي الفاتورة.');
        return null;
      }

      const oldWhId = inv.warehouseId;
      const newWhObj =
        (params.warehouseId ? warehouses.find((w) => w.id === params.warehouseId) : undefined) ||
        (oldWhId ? warehouses.find((w) => w.id === oldWhId) : undefined) ||
        resolveDefaultWarehouseForBranch(warehouses, inv.branchId, 'pos') ||
        resolveDefaultWarehouseForBranch(warehouses, inv.branchId);
      const newWhId = newWhObj?.id;
      const newWhName = newWhObj?.name;

      // Stock reconciliation for standalone invoices
      let nextProducts = products;
      if (isStandalone && (params.items || newWhId !== oldWhId)) {
        const allowNegative = Boolean(currentTenant.settings.allowNegativeStock);
        // Step 1: restore old items into old warehouse
        const restored = products.map((prod) => {
          const oldMatches = inv.items.filter((it) => it.productId === prod.id);
          if (!oldMatches.length) return prod;
          return {
            ...prod,
            variants: prod.variants.map((v) => {
              const qtyAdd = oldMatches
                .filter((it) => it.variantId === v.id)
                .reduce((s, it) => s + it.qty, 0);
              if (!qtyAdd) return v;
              return applyWarehouseStockChange(v, warehouses, inv.branchId, oldWhId, qtyAdd, {
                allowNegative: true,
              }).variant;
            }),
          };
        });

        // Step 2: check availability in new warehouse before deducting
        if (!allowNegative) {
          for (const item of nextItems) {
            const prod = restored.find((p) => p.id === item.productId);
            const v = prod?.variants.find((vr) => vr.id === item.variantId);
            const avail = v ? getVariantWarehouseStock(v, newWhId, inv.branchId, warehouses) : 0;
            const reqQty = nextItems
              .filter((it) => it.productId === item.productId && it.variantId === item.variantId)
              .reduce((s, it) => s + it.qty, 0);
            if (reqQty > avail + 0.0001) {
              notifyToast(
                'error',
                `الكمية المطلوبة من "${item.productName} (${item.variantName})" تتجاوز المتوفر (${avail}) في ${newWhName || 'المستودع'}.`
              );
              return null;
            }
          }
        }

        // Step 3: deduct new items from new warehouse
        nextProducts = restored.map((prod) => {
          const newMatches = nextItems.filter((it) => it.productId === prod.id);
          if (!newMatches.length) return prod;
          return {
            ...prod,
            variants: prod.variants.map((v) => {
              const qtySub = newMatches
                .filter((it) => it.variantId === v.id)
                .reduce((s, it) => s + it.qty, 0);
              if (!qtySub) return v;
              return applyWarehouseStockChange(v, warehouses, inv.branchId, newWhId, -qtySub, {
                allowNegative,
              }).variant;
            }),
          };
        });
      }

      // Build updated payments array for standalone invoices
      const creditMethod = paymentMethods.find((m) => m.type === 'credit');
      const nonCreditMethods = paymentMethods.filter((m) => m.active && m.type !== 'credit');
      const dpPm =
        (params.downPaymentMethodId
          ? nonCreditMethods.find((m) => m.id === params.downPaymentMethodId)
          : undefined) ||
        (plan.downPaymentMethodId
          ? nonCreditMethods.find((m) => m.id === plan.downPaymentMethodId)
          : undefined) ||
        nonCreditMethods[0];

      const nextPayments: InvoicePayment[] = isStandalone
        ? [
            ...(nextDownPayment > 0 && dpPm
              ? [{ paymentMethodId: dpPm.id, methodName: `${dpPm.name} (مقدم تقسيط)`, amount: nextDownPayment }]
              : []),
            ...(nextFinanced > 0
              ? [{ paymentMethodId: creditMethod?.id || 'pm_credit', methodName: `${creditMethod?.name || 'آجل'} (تقسيط)`, amount: nextFinanced }]
              : []),
          ]
        : inv.payments;

      const updatedPlan: InstallmentPlan = {
        ...schedRes.plan,
        customerId: nextCust.id,
        customerName: nextCust.name,
        customerPhone: nextCust.phone,
        customerAccountNumber: nextCust.accountNumber,
        customerGovernorate: nextCust.governorate,
        customerDistrict: nextCust.district,
        customerVillage: nextCust.village,
        customerDeliveryZoneId: nextCust.deliveryZoneId,
        customerAddress: nextCust.address,
        productFixedCommissionTotal: computeItemsFixedCommission(
          isStandalone ? nextItems : inv.items,
          nextProducts,
          decimals
        ),
        collectionCommissionRateSnapshot: repObj
          ? Math.max(0, Number(repObj.installmentCollectionCommissionRate) || 0)
          : plan.collectionCommissionRateSnapshot ?? 0,
        downPaymentMethodId: isStandalone ? (dpPm?.id || plan.downPaymentMethodId) : plan.downPaymentMethodId,
        downPaymentMethodName: isStandalone ? (dpPm?.name || plan.downPaymentMethodName) : plan.downPaymentMethodName,
      };

      const totalCollectedNow = roundMoney(nextDownPayment + updatedPlan.totalPaidInstallments, decimals);
      const updatedInvoice: Invoice = {
        ...inv,
        invoiceDate: isStandalone ? nextDate : inv.invoiceDate,
        createdAt:
          isStandalone && nextDate !== oldDate ? `${nextDate}T12:00:00.000Z` : inv.createdAt,
        warehouseId: isStandalone ? newWhId : inv.warehouseId,
        warehouseName: isStandalone ? newWhName : inv.warehouseName,
        customerId: nextCust.id,
        customerName: nextCust.name,
        salesRepId: nextRepId,
        salesRepName: nextRepName,
        items: isStandalone ? nextItems : inv.items,
        subtotal: isStandalone ? nextSubtotal : inv.subtotal,
        discount: isStandalone ? nextDiscount : inv.discount,
        tax: isStandalone ? nextTax : inv.tax,
        netTotal: isStandalone ? nextNetTotal : inv.netTotal,
        payments: nextPayments,
        collectedAmount: totalCollectedNow,
        collectionStatus:
          totalCollectedNow >= nextNetTotal - 0.001
            ? 'collected'
            : totalCollectedNow > 0
            ? 'partial'
            : 'pending',
        dueDate: updatedPlan.installments[updatedPlan.installments.length - 1]?.dueDate,
        invoiceNotes: params.notes !== undefined ? (params.notes.trim() || undefined) : inv.invoiceNotes,
      };

      // Update customer spent delta
      let nextCustomers = customers;
      const spentDelta = roundMoney(updatedInvoice.netTotal - inv.netTotal, decimals);
      if (Math.abs(spentDelta) > 0.0009 || nextCust.id !== inv.customerId) {
        nextCustomers = customers.map((c) => {
          if (nextCust.id !== inv.customerId) {
            if (c.id === inv.customerId) {
              const uc = { ...c, totalSpent: Math.max(0, roundMoney(c.totalSpent - inv.netTotal, decimals)) };
              offlineDb.customers.put(uc).catch(() => {});
              return uc;
            }
            if (c.id === nextCust.id) {
              const uc = { ...c, totalSpent: roundMoney(c.totalSpent + updatedInvoice.netTotal, decimals) };
              offlineDb.customers.put(uc).catch(() => {});
              return uc;
            }
            return c;
          }
          if (c.id === nextCust.id) {
            const uc = { ...c, totalSpent: Math.max(0, roundMoney(c.totalSpent + spentDelta, decimals)) };
            offlineDb.customers.put(uc).catch(() => {});
            return uc;
          }
          return c;
        });
        setCustomers(nextCustomers);
      }

      const nextInvoices = invoices.map((i) => (i.id === inv.id ? updatedInvoice : i));
      const nextPlans = installmentPlans.map((p) => (p.id === planId ? updatedPlan : p));

      if (nextProducts !== products) {
        setProducts(nextProducts);
        offlineDb.products.bulkPut(nextProducts).catch(() => {});
      }
      setInvoices(nextInvoices);
      offlineDb.invoices.put(updatedInvoice).catch(() => {});
      persistInstallmentPlans(nextPlans);

      persistSnapshotToServer({
        invoices: nextInvoices,
        products: nextProducts,
        customers: nextCustomers,
      });

      notifyToast(
        'success',
        `تم تحديث فاتورة التقسيط ${updatedInvoice.invoiceNumber} وجدول الأقساط (${updatedPlan.installmentCount} قسط) بنجاح.`
      );
      return { invoice: updatedInvoice, plan: updatedPlan };
    },
    [
      can,
      currentBranch.id,
      currentTenant.settings.accountingPeriodLockDate,
      currentTenant.settings.allowNegativeStock,
      currentTenant.settings.decimals,
      currentUser.role,
      customers,
      installmentPlans,
      invoices,
      isSuperAdmin,
      notifyToast,
      paymentMethods,
      persistInstallmentPlans,
      persistSnapshotToServer,
      products,
      salesReps,
      warehouses,
    ]
  );

  const cancelInstallmentPlan = useCallback(
    (planId: string, reason?: string): boolean => {
      if (
        (currentUser.role === 'sales_rep' && !can('installments.cancel')) ||
        (!can('installments.manage') && !can('installments.cancel'))
      ) {
        notifyToast('error', 'ليس لديك صلاحية إلغاء خطة التقسيط.');
        return false;
      }
      const plan = installmentPlans.find((p) => p.id === planId);
      if (!plan) return false;
      if (plan.totalPaidInstallments > 0.001) {
        notifyToast(
          'error',
          'لا يمكن إلغاء خطة تم تحصيل أقساط منها. يرجى إلغاء سندات القبض المرتبطة أولاً.'
        );
        return false;
      }
      const nextPlans = installmentPlans.map((p) =>
        p.id === planId
          ? {
              ...p,
              status: 'cancelled' as const,
              notes: reason ? `${p.notes ? p.notes + ' | ' : ''}سبب الإلغاء: ${reason}` : p.notes,
              updatedAt: new Date().toISOString(),
            }
          : p
      );
      persistInstallmentPlans(nextPlans);
      notifyToast('info', `تم إلغاء خطة التقسيط ${plan.planNumber}.`);
      return true;
    },
    [can, currentUser.role, installmentPlans, notifyToast, persistInstallmentPlans]
  );

  const upsertProduct = useCallback(
    (product: Product) => {
      const normalizedImages = normalizeProductImages(product);
      const normalizedInput: Product = {
        ...product,
        imageUrls: normalizedImages,
        imageUrl: normalizedImages[0] || '',
      };
      const reconciled = reconcileProductsWithWarehouses([normalizedInput], warehouses, branches).products[0];
      const exists = products.some((p) => p.id === reconciled.id);
      const next = exists ? products.map((p) => (p.id === reconciled.id ? reconciled : p)) : [reconciled, ...products];
      setProducts(next);
      offlineDb.products.put(reconciled).catch(() => {});
      persistSnapshotToServer({ products: next });
      notifyToast('success', exists ? 'تم تحديث بيانات المنتج والتباينات والمخازن.' : 'تمت إضافة المنتج بنجاح.');
    },
    [branches, notifyToast, persistSnapshotToServer, products, warehouses]
  );

  const importProductsBulk = useCallback(
    ({
      nextProducts,
      newCategories = [],
      newUnits = [],
      addedCount,
      updatedCount,
    }: {
      nextProducts: Product[];
      newCategories?: Category[];
      newUnits?: Unit[];
      addedCount: number;
      updatedCount: number;
    }) => {
      const reconciledProducts = reconcileProductsWithWarehouses(nextProducts, warehouses, branches).products;
      setProducts(reconciledProducts);
      offlineDb.products.bulkPut(reconciledProducts).catch(() => {});

      const snapshotPatch: Record<string, unknown> = {
        products: reconciledProducts,
      };

      if (newCategories.length > 0) {
        const mergedCats = [...categories, ...newCategories];
        setCategories(mergedCats);
        snapshotPatch.categories = mergedCats;
      }

      if (newUnits.length > 0) {
        const mergedUnits = [...units, ...newUnits];
        setUnits(mergedUnits);
        snapshotPatch.units = mergedUnits;
      }

      persistSnapshotToServer(snapshotPatch);
      notifyToast(
        'success',
        `تم الاستيراد من إكسيل بنجاح (جديد: ${addedCount}، محدّث: ${updatedCount}).`
      );
    },
    [branches, categories, notifyToast, persistSnapshotToServer, units, warehouses]
  );

  const variantHasNonZeroStock = (v: Product['variants'][number]): boolean => {
    const branchHas = Object.values(v.stockByBranch || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005);
    const whHas = Object.values(v.stockByWarehouse || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005);
    return branchHas || whHas;
  };

  const deleteProduct = useCallback(
    (productId: string) => {
      const target = products.find((p) => p.id === productId);
      if (!target) return;
      if (target.variants.some((v) => variantHasNonZeroStock(v))) {
        notifyToast(
          'error',
          `لا يمكن حذف المنتج "${target.name}" نهائياً لوجود رصيد مخزني مسجل له. قم بتصفير أو تسوية أرصدته أولاً.`
        );
        return;
      }
      const next = products.filter((p) => p.id !== productId);
      setProducts(next);
      offlineDb.products.delete(productId).catch(() => {});
      persistSnapshotToServer(
        { products: next },
        { deletedIds: { products: [productId] }, actionLabel: 'حذف منتج' }
      );
      notifyToast('info', 'تم حذف المنتج.');
    },
    [notifyToast, persistSnapshotToServer, products]
  );

  const deleteVariantSafely = useCallback(
    (productId: string, variantId: string) => {
      const targetProd = products.find((p) => p.id === productId);
      const targetVar = targetProd?.variants.find((v) => v.id === variantId);
      if (!targetProd || !targetVar) return;
      if (targetProd.variants.length <= 1) {
        notifyToast('error', 'لا يمكن حذف التباين الوحيد للمنتج.');
        return;
      }
      if (variantHasNonZeroStock(targetVar)) {
        notifyToast(
          'error',
          `لا يمكن حذف التباين "${targetVar.name}" نهائياً لوجود رصيد مخزني مسجل له. قم بتصفير أو تسوية رصيده أولاً.`
        );
        return;
      }
      const next = products.map((p) => {
        if (p.id !== productId) return p;
        return { ...p, variants: p.variants.filter((v) => v.id !== variantId) };
      });
      setProducts(next);
      offlineDb.products.bulkPut(next).catch(() => {});
      persistSnapshotToServer({ products: next });
      notifyToast('info', 'تم حذف التباين مع الحفاظ على ثبات باركودات باقي التباينات.');
    },
    [notifyToast, persistSnapshotToServer, products]
  );

  const upsertCategory = useCallback(
    (cat: Category) => {
      const exists = categories.some((c) => c.id === cat.id);
      const next = exists ? categories.map((c) => (c.id === cat.id ? cat : c)) : [...categories, cat];
      setCategories(next);
      offlineDb.categories.put(cat).catch(() => {});
      persistSnapshotToServer({ categories: next });
      notifyToast('success', 'تم حفظ الفئة.');
    },
    [categories, notifyToast, persistSnapshotToServer]
  );

  const upsertCategoriesBulk = useCallback(
    (cats: Category[]) => {
      if (!cats.length) return;
      const byId = new Map<string, Category>();
      categories.forEach((c) => byId.set(c.id, c));
      cats.forEach((c) => byId.set(c.id, c));
      const next = Array.from(byId.values());
      setCategories(next);
      offlineDb.categories.bulkPut(cats).catch(() => {});
      void persistSnapshotToServer({ categories: next }, { actionLabel: 'استيراد الفئات' });
    },
    [categories, persistSnapshotToServer]
  );

  const deleteCategory = useCallback(
    (catId: string) => {
      const next = categories.filter((c) => c.id !== catId && c.parentId !== catId);
      setCategories(next);
      persistSnapshotToServer({ categories: next });
      notifyToast('info', 'تم حذف الفئة.');
    },
    [categories, notifyToast, persistSnapshotToServer]
  );

  const upsertUnit = useCallback(
    (unit: Unit) => {
      const exists = units.some((u) => u.id === unit.id);
      const next = exists ? units.map((u) => (u.id === unit.id ? unit : u)) : [...units, unit];
      setUnits(next);
      persistSnapshotToServer({ units: next });
      notifyToast('success', 'تم حفظ الوحدة.');
    },
    [notifyToast, persistSnapshotToServer, units]
  );

  const deleteUnit = useCallback(
    (unitId: string) => {
      if (units.length <= 1) {
        notifyToast('error', 'يجب الإبقاء على وحدة قياس واحدة على الأقل.');
        return;
      }
      const next = units.filter((u) => u.id !== unitId);
      setUnits(next);
      persistSnapshotToServer({ units: next });
      notifyToast('info', 'تم حذف الوحدة.');
    },
    [notifyToast, persistSnapshotToServer, units]
  );

  const upsertBranch = useCallback(
    (branch: Branch) => {
      const exists = branches.some((b) => b.id === branch.id);
      const nextBranches = exists ? branches.map((b) => (b.id === branch.id ? branch : b)) : [...branches, branch];
      setBranches(nextBranches);

      let nextWarehouses = warehouses;
      const hasBranchWh = warehouses.some((w) => w.branchId === branch.id);
      if (!exists && !hasBranchWh) {
        const autoWh = buildDefaultWarehouseForBranch(branch);
        nextWarehouses = [...warehouses, autoWh];
        setWarehouses(nextWarehouses);
        offlineDb.warehouses.put(autoWh).catch(() => {});
        persistSnapshotToServer({ branches: nextBranches, warehouses: nextWarehouses });
        notifyToast('success', `تم إنشاء الفرع "${branch.name}" وتجهيز مخزنه الرئيسي تلقائياً.`);
      } else {
        persistSnapshotToServer({ branches: nextBranches });
        notifyToast('success', 'تم حفظ بيانات الفرع.');
      }
      offlineDb.branches.put(branch).catch(() => {});
    },
    [branches, notifyToast, persistSnapshotToServer, warehouses]
  );

  const deleteBranch = useCallback(
    (branchId: string) => {
      if (branches.length <= 1) {
        notifyToast('error', 'لا يمكن حذف آخر فرع في الشركة.');
        return;
      }
      const targetBranch = branches.find((b) => b.id === branchId);
      const removedWhIds = new Set(warehouses.filter((w) => w.branchId === branchId).map((w) => w.id));
      const branchHasStock = products.some((p) =>
        p.variants.some(
          (v) =>
            Math.abs(Number(v.stockByBranch?.[branchId] || 0)) > 0.0005 ||
            Array.from(removedWhIds).some((wId) => Math.abs(Number(v.stockByWarehouse?.[wId] || 0)) > 0.0005)
        )
      );
      if (branchHasStock) {
        notifyToast(
          'error',
          `لا يمكن حذف فرع "${targetBranch?.name || ''}" نهائياً لوجود أرصدة أصناف مسجلة به أو بمخازنه. قم بتحويل أو تصفير الأرصدة أولاً.`
        );
        return;
      }
      const nextBranches = branches.filter((b) => b.id !== branchId);
      const nextWarehouses = warehouses.filter((w) => w.branchId !== branchId);
      const nextProducts = products.map((p) => {
        const hasBranch = p.branchIds.includes(branchId);
        const hasWh = Boolean(p.warehouseIds?.some((id) => removedWhIds.has(id)));
        const hasStoreBr = Boolean(p.storeBranchIds?.includes(branchId));
        if (!hasBranch && !hasWh && !hasStoreBr) return p;
        return {
          ...p,
          branchIds: p.branchIds.filter((id) => id !== branchId),
          warehouseIds: p.warehouseIds ? p.warehouseIds.filter((id) => !removedWhIds.has(id)) : p.warehouseIds,
          storeBranchIds: p.storeBranchIds ? p.storeBranchIds.filter((id) => id !== branchId) : p.storeBranchIds,
        };
      });
      setBranches(nextBranches);
      setWarehouses(nextWarehouses);
      setProducts(nextProducts);
      if (currentBranchId === branchId && nextBranches[0]) {
        setCurrentBranchId(nextBranches[0].id);
      }
      offlineDb.branches.delete(branchId).catch(() => {});
      removedWhIds.forEach((id) => offlineDb.warehouses.delete(id).catch(() => {}));
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer({ branches: nextBranches, warehouses: nextWarehouses, products: nextProducts });
      notifyToast('info', 'تم حذف الفرع والمخازن التابعة له وتحديث ارتباط المنتجات.');
    },
    [branches, currentBranchId, notifyToast, persistSnapshotToServer, products, warehouses]
  );

  const upsertWarehouse = useCallback(
    (warehouse: Warehouse) => {
      if (!can('warehouse.manage') && !can('catalog.manage') && !isSuperAdmin) {
        notifyToast('error', 'ليس لديك صلاحية إدارة المخازن.');
        return;
      }
      const exists = warehouses.some((w) => w.id === warehouse.id);
      const branchWhs = warehouses.filter((w) => w.branchId === warehouse.branchId && w.id !== warehouse.id);
      const normalized: Warehouse = {
        ...warehouse,
        tenantId: currentTenant.id,
        isDefault: branchWhs.length === 0 ? true : warehouse.isDefault,
      };

      const nextWarehouses = (
        exists
          ? warehouses.map((w) => (w.id === normalized.id ? normalized : w))
          : [...warehouses, normalized]
      ).map((w) => {
        if (w.branchId === normalized.branchId && w.id !== normalized.id && normalized.isDefault) {
          return { ...w, isDefault: false };
        }
        return w;
      });

      setWarehouses(nextWarehouses);
      offlineDb.warehouses.bulkPut(nextWarehouses).catch(() => {});
      persistSnapshotToServer({ warehouses: nextWarehouses });
      notifyToast('success', exists ? `تم تحديث بيانات المخزن "${normalized.name}".` : `تم إنشاء المخزن "${normalized.name}" بنجاح.`);
    },
    [can, currentTenant.id, isSuperAdmin, notifyToast, persistSnapshotToServer, warehouses]
  );

  const deleteWarehouse = useCallback(
    (warehouseId: string) => {
      if (!can('warehouse.manage') && !can('catalog.manage') && !isSuperAdmin) {
        notifyToast('error', 'ليس لديك صلاحية حذف المخازن.');
        return;
      }
      const target = warehouses.find((w) => w.id === warehouseId);
      if (!target) return;
      const sameBranch = warehouses.filter((w) => w.branchId === target.branchId);
      if (sameBranch.length <= 1) {
        notifyToast('error', 'لا يمكن حذف آخر مخزن مرتبط بهذا الفرع.');
        return;
      }
      const hasStock = products.some((p) =>
        p.variants.some(
          (v) =>
            Math.abs(Number(v.stockByWarehouse?.[warehouseId] || 0)) > 0.0005 ||
            Math.abs(getVariantWarehouseStock(v, warehouseId, target.branchId, warehouses)) > 0.0005
        )
      );
      if (hasStock) {
        notifyToast('error', 'لا يمكن حذف مخزن يحتوي على أرصدة أصناف نهائياً. يرجى تحويل الرصيد لمخزن آخر أولاً.');
        return;
      }
      const usedInDocs =
        warehouseInvoices.some((w) => w.warehouseId === warehouseId || w.targetWarehouseId === warehouseId) ||
        purchases.some((p) => p.warehouseId === warehouseId) ||
        invoices.some((i) => i.warehouseId === warehouseId);
      if (usedInDocs) {
        notifyToast('error', 'لا يمكن حذف هذا المخزن لارتباطه بفواتير أو حركات مسجلة. يمكنك إيقاف تفعيله بدلاً من الحذف.');
        return;
      }

      const nextWarehouses = warehouses
        .filter((w) => w.id !== warehouseId)
        .map((w, _, arr) => {
          if (target.isDefault && w.branchId === target.branchId) {
            const firstOfBranch = arr.find((x) => x.branchId === target.branchId);
            if (firstOfBranch && firstOfBranch.id === w.id) {
              return { ...w, isDefault: true };
            }
          }
          return w;
        });

      const nextProducts = products.map((p) => {
        if (!p.warehouseIds?.includes(warehouseId)) return p;
        return { ...p, warehouseIds: p.warehouseIds.filter((id) => id !== warehouseId) };
      });

      setWarehouses(nextWarehouses);
      setProducts(nextProducts);
      offlineDb.warehouses.delete(warehouseId).catch(() => {});
      persistSnapshotToServer({ warehouses: nextWarehouses, products: nextProducts });
      notifyToast('info', `تم حذف المخزن "${target.name}".`);
    },
    [can, invoices, isSuperAdmin, notifyToast, persistSnapshotToServer, products, purchases, warehouseInvoices, warehouses]
  );

  const resolvePurchaseTimestamp = (invoiceDate?: string, fallbackIso?: string): string => {
    const clean = (invoiceDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const now = new Date();
      const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if (clean === todayLocal) {
        return fallbackIso && fallbackIso.slice(0, 10) === clean ? fallbackIso : now.toISOString();
      }
      if (fallbackIso && fallbackIso.slice(0, 10) === clean) {
        return fallbackIso;
      }
      return `${clean}T12:00:00.000Z`;
    }
    return fallbackIso || new Date().toISOString();
  };

  const addPurchase = useCallback(
    (purchase: Omit<PurchaseInvoice, 'id' | 'tenantId' | 'createdAt' | 'userId'>): boolean => {
      if (!can('purchases.manage')) {
        notifyToast('error', 'ليس لديك صلاحية تسجيل فواتير المشتريات.');
        return false;
      }
      if (!isSuperAdmin && purchase.branchId !== currentBranch.id) {
        notifyToast('error', 'لا يمكنك تسجيل فاتورة مشتريات لفرع آخر.');
        return false;
      }
      const nonStockableHit = findNonStockablePurchaseItem(purchase.items, products);
      if (nonStockableHit) {
        notifyToast('error', NON_STOCKABLE_PURCHASE_ERROR);
        return false;
      }
      const resolvedWh =
        (purchase.warehouseId ? warehouses.find((w) => w.id === purchase.warehouseId) : undefined) ||
        resolveDefaultWarehouseForBranch(warehouses, purchase.branchId);
      const effectiveCreatedAt = resolvePurchaseTimestamp(purchase.invoiceDate);
      const effectiveInvoiceDate =
        purchase.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(purchase.invoiceDate.trim())
          ? purchase.invoiceDate.trim()
          : effectiveCreatedAt.slice(0, 10);
      if (isDateInLockedPeriod(effectiveInvoiceDate, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `التاريخ ${effectiveInvoiceDate} يقع ضمن فترة محاسبية مقفلة حتى ${currentTenant.settings.accountingPeriodLockDate}.`
        );
        return false;
      }
      const full: PurchaseInvoice = {
        ...purchase,
        invoiceDate: effectiveInvoiceDate,
        supplierInvoiceNo: purchase.supplierInvoiceNo?.trim() || undefined,
        paymentMethodName: purchase.paymentMethodName?.trim() || undefined,
        notes: purchase.notes?.trim() || undefined,
        warehouseId: resolvedWh?.id || purchase.warehouseId,
        warehouseName: resolvedWh?.name || purchase.warehouseName,
        id: `pur_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: effectiveCreatedAt,
      };
      const mergeProductWarehouseScope = (
        prod: Product,
        branchId?: string,
        warehouseId?: string
      ): { branchIds: string[]; warehouseIds: string[] | undefined } => {
        const nextBranchIds =
          branchId && !prod.branchIds.includes(branchId)
            ? [...prod.branchIds, branchId]
            : prod.branchIds;
        if (!warehouseId) {
          return { branchIds: nextBranchIds, warehouseIds: prod.warehouseIds };
        }
        const baseWhIds =
          prod.warehouseIds && prod.warehouseIds.length > 0
            ? [...prod.warehouseIds]
            : prod.branchIds
                .map((bId) => resolveDefaultWarehouseForBranch(warehouses, bId)?.id)
                .filter((id): id is string => Boolean(id));
        if (!baseWhIds.includes(warehouseId)) {
          baseWhIds.push(warehouseId);
        }
        return { branchIds: nextBranchIds, warehouseIds: baseWhIds };
      };

      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      if (full.type === 'purchase_return' && !allowNeg) {
        const reqMap = new Map<string, { qty: number; name: string }>();
        for (const it of full.items) {
          const key = `${it.productId}::${it.variantId}`;
          const prev = reqMap.get(key);
          const itemBaseQty = Math.abs(it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor));
          reqMap.set(key, {
            qty: roundStockQty((prev?.qty || 0) + itemBaseQty),
            name: `${it.productName}${it.variantName ? ` (${it.variantName})` : ''}`,
          });
        }
        for (const [key, req] of reqMap.entries()) {
          const [pId, vId] = key.split('::');
          const prod = products.find((p) => p.id === pId);
          const v = prod?.variants.find((vr) => vr.id === vId);
          const avail = v ? getVariantWarehouseStock(v, full.warehouseId, full.branchId, warehouses) : 0;
          if (req.qty > avail + 0.0001) {
            notifyToast(
              'error',
              `لا يمكن حفظ مرتجع المشتريات: كمية "${req.name}" المطلوبة (${req.qty}) تتجاوز المتاح في ${resolvedWh?.name || 'المخزن'} (${avail}).`
            );
            return false;
          }
        }
      }

      let settledNegativeCount = 0;
      const nextPurchases = [full, ...purchases];
      const nextProducts = products.map((prod) => {
        if (!isProductStockable(prod)) return prod;
        const items = full.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;
        const scoped = mergeProductWarehouseScope(prod, full.branchId, full.warehouseId);
        return {
          ...prod,
          branchIds: scoped.branchIds,
          warehouseIds: scoped.warehouseIds,
          variants: prod.variants.map((v) => {
            const matched = items.filter((i) => i.variantId === v.id);
            if (!matched.length) return v;
            const totalQty = roundStockQty(
              matched.reduce((s, i) => s + (i.qtyBase ?? convertQtyToBase(i.qty, i.conversionFactor)), 0)
            );
            const lastItem = matched[matched.length - 1];
            const lastCf = Number(lastItem.conversionFactor || 1);
            const baseUnitCost = lastCf > 0 && lastCf !== 1 ? Number((lastItem.unitCost * lastCf).toFixed(4)) : lastItem.unitCost;
            const delta = full.type === 'purchase' ? totalQty : -totalQty;
            const applied = applyWarehouseStockChange(
              v,
              warehouses,
              full.branchId,
              full.warehouseId,
              delta,
              { allowNegative: full.type === 'purchase' || allowNeg }
            );
            if (full.type === 'purchase' && applied.previousQty < 0) {
              settledNegativeCount += 1;
            }
            return {
              ...applied.variant,
              cost: full.type === 'purchase' ? baseUnitCost : v.cost,
            };
          }),
        };
      });
      setPurchases(nextPurchases);
      setProducts(nextProducts);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer({ purchases: nextPurchases, products: nextProducts });
      if (settledNegativeCount > 0) {
        notifyToast(
          'success',
          `تم حفظ فاتورة المشتريات وتسوية العجز السالب تلقائياً لـ ${settledNegativeCount} صنف.`
        );
      } else {
        notifyToast('success', `تم حفظ ${full.type === 'purchase' ? 'فاتورة المشتريات' : 'مرتجع المشتريات'} وتحديث المخزون (${full.warehouseName || ''}).`);
      }
      triggerNotification(
        'purchase.created',
        full.type === 'purchase' ? 'فاتورة مشتريات جديدة' : 'مرتجع مشتريات جديد',
        `${full.supplierName} — ${formatMoney(full.totalAmount)}`,
        'purchases'
      );
      return true;
    },
    [can, currentBranch.id, currentTenant.id, currentTenant.settings.allowNegativeStock, currentUser.id, currentUser.name, formatMoney, isSuperAdmin, notifyToast, persistSnapshotToServer, products, purchases, triggerNotification, warehouses]
  );

  const updatePurchase = useCallback(
    (updated: PurchaseInvoice): boolean => {
      if (!can('purchases.manage')) {
        notifyToast('error', 'ليس لديك صلاحية تعديل فواتير المشتريات.');
        return false;
      }
      const existing = purchases.find((p) => p.id === updated.id);
      if (!existing) return false;
      if (!isSuperAdmin && (existing.branchId !== currentBranch.id || updated.branchId !== currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك بتعديل أو نقل فاتورة مشتريات لفرع آخر.');
        return false;
      }
      if (!canAccessRecord({ userId: existing.userId, branchId: existing.branchId })) {
        notifyToast('error', 'غير مصرح لك بتعديل فاتورة مشتريات لمستخدم أو فرع آخر.');
        return false;
      }
      const nonStockableHit = findNonStockablePurchaseItem(updated.items, products);
      if (nonStockableHit) {
        notifyToast('error', NON_STOCKABLE_PURCHASE_ERROR);
        return false;
      }

      const resolvedNewWh =
        (updated.warehouseId ? warehouses.find((w) => w.id === updated.warehouseId) : undefined) ||
        resolveDefaultWarehouseForBranch(warehouses, updated.branchId);
      const effectiveCreatedAt = resolvePurchaseTimestamp(
        updated.invoiceDate || existing.invoiceDate,
        existing.createdAt
      );
      const effectiveInvoiceDate =
        updated.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(updated.invoiceDate.trim())
          ? updated.invoiceDate.trim()
          : effectiveCreatedAt.slice(0, 10);
      const oldDate = existing.invoiceDate || existing.createdAt.slice(0, 10);
      if (
        isDateInLockedPeriod(oldDate, currentTenant.settings.accountingPeriodLockDate) ||
        isDateInLockedPeriod(effectiveInvoiceDate, currentTenant.settings.accountingPeriodLockDate)
      ) {
        notifyToast(
          'error',
          `لا يمكن تعديل فاتورة بتاريخ ضمن فترة محاسبية مقفلة حتى ${currentTenant.settings.accountingPeriodLockDate}.`
        );
        return false;
      }
      const patchedUpdated: PurchaseInvoice = {
        ...updated,
        invoiceDate: effectiveInvoiceDate,
        supplierInvoiceNo: updated.supplierInvoiceNo?.trim() || undefined,
        paymentMethodName: updated.paymentMethodName?.trim() || undefined,
        notes: updated.notes?.trim() || undefined,
        createdAt: effectiveCreatedAt,
        warehouseId: resolvedNewWh?.id || updated.warehouseId,
        warehouseName: resolvedNewWh?.name || updated.warehouseName,
        userId: existing.userId || currentUser.id,
      };

      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      if (patchedUpdated.type === 'purchase_return' && !allowNeg) {
        const reqMap = new Map<string, { qty: number; name: string }>();
        for (const it of patchedUpdated.items) {
          const key = `${it.productId}::${it.variantId}`;
          const prev = reqMap.get(key);
          const itemBaseQty = Math.abs(it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor));
          reqMap.set(key, {
            qty: roundStockQty((prev?.qty || 0) + itemBaseQty),
            name: `${it.productName}${it.variantName ? ` (${it.variantName})` : ''}`,
          });
        }
        for (const [key, req] of reqMap.entries()) {
          const [pId, vId] = key.split('::');
          const prod = products.find((p) => p.id === pId);
          const v = prod?.variants.find((vr) => vr.id === vId);
          if (!v) continue;
          const oldQty = roundStockQty(
            existing.items
              .filter((i) => i.productId === pId && i.variantId === vId)
              .reduce((sum, i) => sum + (i.qtyBase ?? convertQtyToBase(i.qty, i.conversionFactor)), 0)
          );
          let simulatedVar = v;
          if (oldQty > 0) {
            const reverseDelta = existing.type === 'purchase' ? -oldQty : oldQty;
            simulatedVar = applyWarehouseStockChange(
              v,
              warehouses,
              existing.branchId,
              existing.warehouseId,
              reverseDelta,
              { allowNegative: allowNeg }
            ).variant;
          }
          const avail = getVariantWarehouseStock(
            simulatedVar,
            patchedUpdated.warehouseId,
            patchedUpdated.branchId,
            warehouses
          );
          if (req.qty > avail + 0.0001) {
            notifyToast(
              'error',
              `لا يمكن تعديل مرتجع المشتريات: كمية "${req.name}" المطلوبة (${req.qty}) تتجاوز المتاح في ${resolvedNewWh?.name || 'المخزن'} (${avail}).`
            );
            return false;
          }
        }
      }

      const nextProducts = products.map((prod) => {
        if (!isProductStockable(prod)) return prod;
        const oldItems = existing.items.filter((i) => i.productId === prod.id);
        const newItems = patchedUpdated.items.filter((i) => i.productId === prod.id);
        if (!oldItems.length && !newItems.length) return prod;

        let nextBranchIds = prod.branchIds;
        let nextWarehouseIds = prod.warehouseIds;
        if (newItems.length > 0) {
          if (patchedUpdated.branchId && !nextBranchIds.includes(patchedUpdated.branchId)) {
            nextBranchIds = [...nextBranchIds, patchedUpdated.branchId];
          }
          if (patchedUpdated.warehouseId) {
            const baseWhIds =
              nextWarehouseIds && nextWarehouseIds.length > 0
                ? [...nextWarehouseIds]
                : prod.branchIds
                    .map((bId) => resolveDefaultWarehouseForBranch(warehouses, bId)?.id)
                    .filter((id): id is string => Boolean(id));
            if (!baseWhIds.includes(patchedUpdated.warehouseId)) {
              baseWhIds.push(patchedUpdated.warehouseId);
            }
            nextWarehouseIds = baseWhIds;
          }
        }

        return {
          ...prod,
          branchIds: nextBranchIds,
          warehouseIds: nextWarehouseIds,
          variants: prod.variants.map((v) => {
            const oldQty = roundStockQty(
              oldItems
                .filter((i) => i.variantId === v.id)
                .reduce((sum, i) => sum + (i.qtyBase ?? convertQtyToBase(i.qty, i.conversionFactor)), 0)
            );
            const newMatch = newItems.filter((i) => i.variantId === v.id);
            const newQty = roundStockQty(
              newMatch.reduce((sum, i) => sum + (i.qtyBase ?? convertQtyToBase(i.qty, i.conversionFactor)), 0)
            );
            if (!oldQty && !newQty) return v;

            let nextVar = v;
            if (oldQty) {
              const reverseDelta = existing.type === 'purchase' ? -oldQty : oldQty;
              nextVar = applyWarehouseStockChange(
                nextVar,
                warehouses,
                existing.branchId,
                existing.warehouseId,
                reverseDelta,
                { allowNegative: allowNeg }
              ).variant;
            }
            if (newQty) {
              const applyDelta = patchedUpdated.type === 'purchase' ? newQty : -newQty;
              nextVar = applyWarehouseStockChange(
                nextVar,
                warehouses,
                patchedUpdated.branchId,
                patchedUpdated.warehouseId,
                applyDelta,
                { allowNegative: patchedUpdated.type === 'purchase' || allowNeg }
              ).variant;
            }

            const lastNewItem = newMatch[newMatch.length - 1];
            const lastCf = Number(lastNewItem?.conversionFactor || 1);
            const baseUnitCost = lastNewItem
              ? lastCf > 0 && lastCf !== 1
                ? Number((lastNewItem.unitCost * lastCf).toFixed(4))
                : lastNewItem.unitCost
              : v.cost;
            return {
              ...nextVar,
              cost: patchedUpdated.type === 'purchase' && lastNewItem ? baseUnitCost : v.cost,
            };
          }),
        };
      });

      const nextPurchases = purchases.map((p) => (p.id === updated.id ? patchedUpdated : p));
      setPurchases(nextPurchases);
      setProducts(nextProducts);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer({ purchases: nextPurchases, products: nextProducts });
      notifyToast('success', `تم تحديث الفاتورة ${patchedUpdated.referenceNo} بنجاح.`);
      return true;
    },
    [can, canAccessRecord, currentBranch.id, currentTenant.settings.allowNegativeStock, currentUser.id, isSuperAdmin, notifyToast, persistSnapshotToServer, products, purchases, warehouses]
  );

  const deletePurchase = useCallback(
    (purchaseId: string) => {
      if (!can('purchases.delete')) {
        notifyToast('error', 'ليس لديك صلاحية حذف فواتير المشتريات.');
        return;
      }
      const target = purchases.find((p) => p.id === purchaseId);
      if (!target) return;
      if (!canAccessRecord({ userId: target.userId, branchId: target.branchId })) {
        notifyToast('error', 'غير مصرح لك بحذف فاتورة مشتريات لمستخدم أو فرع آخر.');
        return;
      }
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      const nextPurchases = purchases.filter((p) => p.id !== purchaseId);
      const nextProducts = products.map((prod) => {
        if (!isProductStockable(prod)) return prod;
        const items = target.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const qty = roundStockQty(
              items
                .filter((i) => i.variantId === v.id)
                .reduce((sum, i) => sum + (i.qtyBase ?? convertQtyToBase(i.qty, i.conversionFactor)), 0)
            );
            if (!qty) return v;
            const reverseDelta = target.type === 'purchase' ? -qty : qty;
            return applyWarehouseStockChange(
              v,
              warehouses,
              target.branchId,
              target.warehouseId,
              reverseDelta,
              { allowNegative: allowNeg }
            ).variant;
          }),
        };
      });

      setPurchases(nextPurchases);
      setProducts(nextProducts);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer(
        { purchases: nextPurchases, products: nextProducts },
        { deletedIds: { purchases: [purchaseId] }, actionLabel: 'حذف فاتورة مشتريات' }
      );
      notifyToast('info', 'تم حذف الفاتورة وعكس أثرها المخزني.');
    },
    [can, canAccessRecord, currentTenant.settings.allowNegativeStock, notifyToast, persistSnapshotToServer, products, purchases, warehouses]
  );

  const addWarehouseInvoice = useCallback(
    (
      draft: Omit<WarehouseInvoice, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'>
    ): WarehouseInvoice | null => {
      const permMap: Record<WarehouseInvoice['type'], PermissionKey> = {
        opening_balance: 'warehouse.opening',
        stock_adjustment: 'warehouse.adjustment',
        waste: 'warehouse.waste',
        transfer: 'warehouse.transfer',
      };
      if (!can(permMap[draft.type])) {
        notifyToast('error', 'ليس لديك صلاحية تنفيذ هذه الحركة المخزنية.');
        return null;
      }
      if (!isSuperAdmin && draft.branchId !== currentBranch.id) {
        notifyToast('error', 'غير مصرح لك بإجراء حركات مخزنية على فرع آخر.');
        return null;
      }
      if (!draft.items.length) {
        notifyToast('error', 'يرجى إضافة صنف واحد على الأقل إلى السند المخزني.');
        return null;
      }
      const nonStockableWhHit = findNonStockablePurchaseItem(draft.items, products);
      if (nonStockableWhHit) {
        notifyToast('error', `${nonStockableWhHit.productName}: ${NON_STOCKABLE_WAREHOUSE_MSG}`);
        return null;
      }

      const branchObj = branches.find((b) => b.id === draft.branchId) || currentBranch;
      const sourceWh =
        (draft.warehouseId ? warehouses.find((w) => w.id === draft.warehouseId) : undefined) ||
        resolveDefaultWarehouseForBranch(warehouses, draft.branchId);
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);

      let targetBranchObj = branchObj;
      let targetWh: Warehouse | undefined;
      if (draft.type === 'transfer') {
        targetBranchObj = branches.find((b) => b.id === (draft.targetBranchId || draft.branchId)) || branchObj;
        targetWh =
          (draft.targetWarehouseId ? warehouses.find((w) => w.id === draft.targetWarehouseId) : undefined) ||
          resolveDefaultWarehouseForBranch(warehouses, targetBranchObj.id);
        if (!sourceWh || !targetWh) {
          notifyToast('error', 'يرجى اختيار مخزن المصدر ومخزن الوجهة.');
          return null;
        }
        if (sourceWh.id === targetWh.id) {
          notifyToast('error', 'لا يمكن التحويل من نفس المخزن إلى نفسه.');
          return null;
        }
        if (!allowNeg) {
          for (const item of draft.items) {
            const prod = products.find((p) => p.id === item.productId);
            const v = prod?.variants.find((vr) => vr.id === item.variantId);
            const avail = v ? getVariantWarehouseStock(v, sourceWh.id, draft.branchId, warehouses) : 0;
            const reqQty = draft.items
              .filter((x) => x.productId === item.productId && x.variantId === item.variantId)
              .reduce((s, x) => s + Math.abs(x.qty), 0);
            if (reqQty > avail + 0.0001) {
              notifyToast(
                'error',
                `الكمية المطلوبة لتحويل "${item.productName} (${item.variantName})" تتجاوز المتوفر في ${sourceWh.name} (${avail}).`
              );
              return null;
            }
          }
        }
      }

      if (draft.type === 'waste' && !allowNeg && sourceWh) {
        const reqMap = new Map<string, { qty: number; name: string }>();
        for (const item of draft.items) {
          const key = `${item.productId}::${item.variantId}`;
          const prev = reqMap.get(key);
          reqMap.set(key, {
            qty: (prev?.qty || 0) + Math.abs(item.qty),
            name: `${item.productName}${item.variantName ? ` (${item.variantName})` : ''}`,
          });
        }
        for (const [key, req] of reqMap.entries()) {
          const [pId, vId] = key.split('::');
          const prod = products.find((p) => p.id === pId);
          const v = prod?.variants.find((vr) => vr.id === vId);
          const avail = v ? getVariantWarehouseStock(v, sourceWh.id, draft.branchId, warehouses) : 0;
          if (req.qty > avail + 0.0001) {
            notifyToast(
              'error',
              `كمية الهالك لصنف "${req.name}" (${req.qty}) تتجاوز المتاح في ${sourceWh.name} (${avail}).`
            );
            return null;
          }
        }
      }

      const effectiveCreatedAt = resolvePurchaseTimestamp(draft.voucherDate);
      const effectiveVoucherDate =
        draft.voucherDate && /^\d{4}-\d{2}-\d{2}$/.test(draft.voucherDate.trim())
          ? draft.voucherDate.trim()
          : effectiveCreatedAt.slice(0, 10);
      if (isDateInLockedPeriod(effectiveVoucherDate, currentTenant.settings.accountingPeriodLockDate)) {
        notifyToast(
          'error',
          `التاريخ ${effectiveVoucherDate} يقع ضمن فترة محاسبية مقفلة حتى ${currentTenant.settings.accountingPeriodLockDate}.`
        );
        return null;
      }

      let settledNegativeCount = 0;
      const full: WarehouseInvoice = {
        ...draft,
        voucherDate: effectiveVoucherDate,
        warehouseId: sourceWh?.id || draft.warehouseId,
        warehouseName: sourceWh?.name || draft.warehouseName,
        ...(draft.type === 'transfer' && targetWh
          ? {
              targetBranchId: targetBranchObj.id,
              targetWarehouseId: targetWh.id,
              targetWarehouseName: targetWh.name,
            }
          : {}),
        id: `whi_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: effectiveCreatedAt,
      };

      const nextProducts = products.map((prod) => {
        if (!isProductStockable(prod)) return prod;
        const items = full.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;

        let nextBranchIds =
          full.branchId && !prod.branchIds.includes(full.branchId)
            ? [...prod.branchIds, full.branchId]
            : prod.branchIds;
        const nextWarehouseIds =
          prod.warehouseIds && prod.warehouseIds.length > 0
            ? [...prod.warehouseIds]
            : prod.branchIds
                .map((bId) => resolveDefaultWarehouseForBranch(warehouses, bId)?.id)
                .filter((id): id is string => Boolean(id));
        if (full.warehouseId && !nextWarehouseIds.includes(full.warehouseId)) {
          nextWarehouseIds.push(full.warehouseId);
        }
        if (full.type === 'transfer' && full.targetBranchId && full.targetWarehouseId) {
          if (!nextBranchIds.includes(full.targetBranchId)) {
            nextBranchIds = [...nextBranchIds, full.targetBranchId];
          }
          if (!nextWarehouseIds.includes(full.targetWarehouseId)) {
            nextWarehouseIds.push(full.targetWarehouseId);
          }
        }

        return {
          ...prod,
          branchIds: nextBranchIds,
          warehouseIds: nextWarehouseIds,
          variants: prod.variants.map((v) => {
            const matched = items.filter((i) => i.variantId === v.id);
            if (!matched.length) return v;
            const lastItem = matched[matched.length - 1];
            let nextVar = v;
            const curSource = getVariantWarehouseStock(v, full.warehouseId, full.branchId, warehouses);
            if ((full.type === 'opening_balance' || full.type === 'stock_adjustment') && curSource < 0) {
              settledNegativeCount += 1;
            }

            if (full.type === 'transfer' && full.targetBranchId && full.targetWarehouseId) {
              const transferQty = matched.reduce((s, it) => s + Math.abs(it.qty), 0);
              const outRes = applyWarehouseStockChange(
                nextVar,
                warehouses,
                full.branchId,
                full.warehouseId,
                -transferQty,
                { allowNegative: allowNeg }
              );
              nextVar = outRes.variant;
              const inRes = applyWarehouseStockChange(
                nextVar,
                warehouses,
                full.targetBranchId,
                full.targetWarehouseId,
                transferQty,
                { allowNegative: true }
              );
              nextVar = inRes.variant;
              if (outRes.newQty <= v.lowStockThreshold) {
                triggerNotification(
                  'stock.low',
                  'تنبيه انخفاض المخزون بعد تحويل',
                  `${prod.name} (${v.name}) أصبح ${outRes.newQty} في ${full.warehouseName || branchObj.name}`,
                  'warehouse_report'
                );
              }
              return nextVar;
            }

            for (const it of matched) {
              if (full.type === 'opening_balance') {
                nextVar = applyWarehouseStockChange(
                  nextVar,
                  warehouses,
                  full.branchId,
                  full.warehouseId,
                  it.qty,
                  { allowNegative: true }
                ).variant;
              } else if (full.type === 'stock_adjustment') {
                nextVar = applyWarehouseStockChange(
                  nextVar,
                  warehouses,
                  full.branchId,
                  full.warehouseId,
                  0,
                  { allowNegative: allowNeg, absoluteQty: it.newQty }
                ).variant;
              } else {
                nextVar = applyWarehouseStockChange(
                  nextVar,
                  warehouses,
                  full.branchId,
                  full.warehouseId,
                  -Math.abs(it.qty),
                  { allowNegative: allowNeg }
                ).variant;
              }
            }

            const finalQty = getVariantWarehouseStock(nextVar, full.warehouseId, full.branchId, warehouses);
            if (full.type !== 'opening_balance' && finalQty <= v.lowStockThreshold) {
              triggerNotification(
                'stock.low',
                'تنبيه انخفاض المخزون بعد حركة مخزنية',
                `${prod.name} (${v.name}) أصبح ${finalQty} في ${full.warehouseName || branchObj.name}`,
                'warehouse_report'
              );
            }
            return {
              ...nextVar,
              cost: full.type === 'opening_balance' && lastItem.unitCost > 0 ? lastItem.unitCost : v.cost,
            };
          }),
        };
      });

      const nextWarehouseInvoices = [full, ...warehouseInvoices];
      setProducts(nextProducts);
      setWarehouseInvoices(nextWarehouseInvoices);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer({ products: nextProducts, warehouseInvoices: nextWarehouseInvoices });

      const label =
        full.type === 'opening_balance'
          ? 'فاتورة أول المدة'
          : full.type === 'stock_adjustment'
          ? 'فاتورة التسوية المخزنية'
          : full.type === 'transfer'
          ? 'سند التحويل المخزني'
          : 'فاتورة التوالف';
      if (full.type === 'transfer') {
        notifyToast('success', `تم اعتماد ${label} (${full.referenceNo}): من ${full.warehouseName} إلى ${full.targetWarehouseName}.`);
        triggerNotification(
          'warehouse.transfer',
          `تحويل مخزني جديد (${full.referenceNo})`,
          `تم تحويل ${full.items.length} صنف من ${full.warehouseName || branchObj.name} إلى ${full.targetWarehouseName || 'المخزن الوجهة'}.`,
          'warehouse_report'
        );
      } else if (settledNegativeCount > 0) {
        notifyToast('success', `تم اعتماد ${label} وتسوية العجز السالب تلقائياً لـ ${settledNegativeCount} صنف في ${full.warehouseName || branchObj.name}.`);
      } else {
        notifyToast('success', `تم اعتماد ${label} (${full.referenceNo}) وتحديث ${full.warehouseName || branchObj.name}.`);
      }
      return full;
    },
    [branches, can, currentBranch, currentTenant.id, currentTenant.settings.accountingPeriodLockDate, currentTenant.settings.allowNegativeStock, currentUser.id, currentUser.name, isSuperAdmin, notifyToast, persistSnapshotToServer, products, triggerNotification, warehouseInvoices, warehouses]
  );

  const deleteWarehouseInvoice = useCallback(
    (invoiceId: string) => {
      if (!can('warehouse.delete')) {
        notifyToast('error', 'ليس لديك صلاحية إلغاء أو حذف السندات المخزنية.');
        return;
      }
      const target = warehouseInvoices.find((w) => w.id === invoiceId);
      if (!target) return;
      if (!canAccessRecord({ userId: target.userId, branchId: target.branchId })) {
        notifyToast('error', 'غير مصرح لك بحذف سند مخزني لمستخدم أو فرع آخر.');
        return;
      }

      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      const nextWarehouseInvoices = warehouseInvoices.filter((w) => w.id !== invoiceId);
      const nextProducts = products.map((prod) => {
        const items = target.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const matched = items.filter((i) => i.variantId === v.id);
            if (!matched.length) return v;
            let nextVar = v;
            if (target.type === 'transfer' && target.targetBranchId && target.targetWarehouseId) {
              const transferQty = matched.reduce((s, it) => s + Math.abs(it.qty), 0);
              nextVar = applyWarehouseStockChange(
                nextVar,
                warehouses,
                target.branchId,
                target.warehouseId,
                transferQty,
                { allowNegative: true }
              ).variant;
              nextVar = applyWarehouseStockChange(
                nextVar,
                warehouses,
                target.targetBranchId,
                target.targetWarehouseId,
                -transferQty,
                { allowNegative: allowNeg }
              ).variant;
              return nextVar;
            }
            for (const it of matched) {
              const reverseDelta =
                target.type === 'opening_balance' || target.type === 'stock_adjustment' ? -it.qty : Math.abs(it.qty);
              nextVar = applyWarehouseStockChange(
                nextVar,
                warehouses,
                target.branchId,
                target.warehouseId,
                reverseDelta,
                { allowNegative: allowNeg }
              ).variant;
            }
            return nextVar;
          }),
        };
      });

      setWarehouseInvoices(nextWarehouseInvoices);
      setProducts(nextProducts);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer(
        { warehouseInvoices: nextWarehouseInvoices, products: nextProducts },
        { deletedIds: { warehouseInvoices: [invoiceId] }, actionLabel: 'حذف سند مخزني' }
      );
      notifyToast('info', `تم حذف السند المخزني ${target.referenceNo} وعكس أثره على المخازن.`);
    },
    [can, canAccessRecord, currentTenant.settings.allowNegativeStock, notifyToast, persistSnapshotToServer, products, warehouseInvoices, warehouses]
  );

  const upsertSupplier = useCallback(
    (supplier: Supplier) => {
      const exists = suppliers.some((s) => s.id === supplier.id);
      const next = exists ? suppliers.map((s) => (s.id === supplier.id ? supplier : s)) : [supplier, ...suppliers];
      setSuppliers(next);
      persistSnapshotToServer({ suppliers: next });
      notifyToast('success', 'تم حفظ بيانات المورد.');
    },
    [notifyToast, persistSnapshotToServer, suppliers]
  );

  const deleteSupplier = useCallback(
    (supplierId: string) => {
      const next = suppliers.filter((s) => s.id !== supplierId);
      setSuppliers(next);
      offlineDb.suppliers.delete(supplierId).catch(() => {});
      persistSnapshotToServer(
        { suppliers: next },
        { deletedIds: { suppliers: [supplierId] }, actionLabel: 'حذف مورد' }
      );
      notifyToast('info', 'تم حذف المورد.');
    },
    [notifyToast, persistSnapshotToServer, suppliers]
  );

  const upsertUser = useCallback(
    (user: User) => {
      if (!isSuperAdmin && !isBranchManager) {
        notifyToast('error', 'غير مصرح لك بإدارة حسابات المستخدمين.');
        return;
      }
      if (!isSuperAdmin) {
        if (user.role === 'super_admin' || user.role === 'tenant_admin') {
          notifyToast('error', 'فقط السوبر أدمن يمكنه إنشاء أو تعديل حسابات الإدارة العليا.');
          return;
        }
        if (user.branchId !== currentBranch.id) {
          notifyToast('error', 'يمكن لمدير الفرع إدارة مستخدمي فرعه فقط.');
          return;
        }
      }
      const resolvedAuthMode = resolveEffectiveUserAuthMode(user);
      const cleanPin = String(user.pinCode || '').trim();
      const rawPassword = typeof user.password === 'string' ? user.password : '';
      const nextHasPin =
        resolvedAuthMode === 'password'
          ? false
          : Boolean((cleanPin && /^\d{4,10}$/.test(cleanPin)) || user.hasPin);
      const nextHasPassword =
        resolvedAuthMode === 'pin'
          ? false
          : Boolean(rawPassword.length > 0 || user.hasPassword);

      const userForServer: User = {
        ...user,
        branchId: user.role === 'super_admin' ? 'all' : user.branchId === 'all' ? currentBranch.id : user.branchId,
        salesRepId: user.salesRepId?.trim() || undefined,
        authMode: resolvedAuthMode,
        pinCode: resolvedAuthMode === 'password' ? '' : cleanPin,
        hasPin: nextHasPin,
        password: resolvedAuthMode === 'pin' ? undefined : rawPassword || undefined,
        hasPassword: nextHasPassword,
      };
      void syncOfflineUserCredentialConfig(userForServer);

      const sanitizedForState: User = {
        ...userForServer,
        pinCode: '',
        password: undefined,
      };
      const exists = users.some((u) => u.id === userForServer.id);
      const nextForServer = exists
        ? users.map((u) => (u.id === userForServer.id ? userForServer : u))
        : [...users, userForServer];
      const nextForState = exists
        ? users.map((u) => (u.id === sanitizedForState.id ? sanitizedForState : u))
        : [...users, sanitizedForState];
      setUsers(nextForState);
      persistSnapshotToServer({ users: nextForServer });
      notifyToast('success', exists ? 'تم تحديث بيانات وصلاحيات المستخدم.' : 'تم إنشاء المستخدم بنجاح.');
    },
    [currentBranch.id, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer, users]
  );

  const deleteUser = useCallback(
    (userId: string) => {
      if (userId === currentUser.id) {
        notifyToast('error', 'لا يمكنك حذف المستخدم المسجل الدخول حالياً.');
        return;
      }
      const target = users.find((u) => u.id === userId);
      if (!target) return;
      if (!isSuperAdmin) {
        if (!isBranchManager || target.role === 'super_admin' || target.role === 'tenant_admin' || target.branchId !== currentBranch.id) {
          notifyToast('error', 'غير مصرح لك بحذف هذا المستخدم.');
          return;
        }
      }
      if (users.length <= 1) {
        notifyToast('error', 'يجب الإبقاء على مستخدم واحد على الأقل.');
        return;
      }
      const next = users.filter((u) => u.id !== userId);
      setUsers(next);
      persistSnapshotToServer({ users: next });
      notifyToast('info', 'تم حذف المستخدم.');
    },
    [currentBranch.id, currentUser.id, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer, users]
  );

  const upsertLabelTemplate = useCallback(
    (tpl: LabelTemplate, options?: { silent?: boolean; persist?: boolean }) => {
      const stamp = options?.persist !== false ? new Date().toISOString() : tpl.updatedAt;
      const normalized: LabelTemplate = stamp ? { ...tpl, updatedAt: stamp } : tpl;
      const exists = labelTemplates.some((t) => t.id === normalized.id);
      let next = exists
        ? labelTemplates.map((t) => (t.id === normalized.id ? normalized : t))
        : [normalized, ...labelTemplates];
      if (normalized.isDefault) {
        next = next.map((t) =>
          t.id === normalized.id ? { ...t, isDefault: true } : t.isDefault ? { ...t, isDefault: false } : t
        );
      }
      setLabelTemplates(next);
      if (options?.persist !== false) {
        if (normalized.isDefault) {
          offlineDb.labelTemplates.bulkPut(next).catch(() => {});
        } else {
          offlineDb.labelTemplates.put(normalized).catch(() => {});
        }
        persistSnapshotToServer({ labelTemplates: next });
      }
      if (!options?.silent) {
        notifyToast('success', `تم حفظ قالب الملصق "${normalized.name}".`);
      }
    },
    [labelTemplates, notifyToast, persistSnapshotToServer]
  );

  const setDefaultLabelTemplate = useCallback(
    (tplId: string) => {
      const target = labelTemplates.find((t) => t.id === tplId);
      if (!target) return;
      if (target.isDefault && labelTemplates.filter((t) => t.isDefault).length === 1) return;
      const now = new Date().toISOString();
      const next = labelTemplates.map((t) => ({
        ...t,
        isDefault: t.id === tplId,
        ...(t.id === tplId ? { updatedAt: now } : {}),
      }));
      setLabelTemplates(next);
      offlineDb.labelTemplates.bulkPut(next).catch(() => {});
      persistSnapshotToServer({ labelTemplates: next }, { actionLabel: 'تعيين قالب ملصقات افتراضي' });
      notifyToast('success', `تم تعيين "${target.name}" كقالب افتراضي.`);
    },
    [labelTemplates, notifyToast, persistSnapshotToServer]
  );

  const deleteLabelTemplate = useCallback(
    (tplId: string) => {
      const target = labelTemplates.find((t) => t.id === tplId);
      if (!target) return;
      if (labelTemplates.length <= 1) {
        notifyToast('warning', 'لا يمكن حذف القالب الوحيد. يجب الإبقاء على قالب واحد على الأقل.');
        return;
      }
      let next = labelTemplates.filter((t) => t.id !== tplId);
      let reassignedName = '';
      if (target.isDefault && next.length > 0 && !next.some((t) => t.isDefault)) {
        const sorted = [...next].sort((a, b) =>
          (b.updatedAt || '').localeCompare(a.updatedAt || '')
        );
        const newDefaultId = sorted[0].id;
        reassignedName = sorted[0].name;
        next = next.map((t) => (t.id === newDefaultId ? { ...t, isDefault: true } : t));
      }
      setLabelTemplates(next);
      offlineDb.labelTemplates.delete(tplId).catch(() => {});
      if (reassignedName) {
        offlineDb.labelTemplates.bulkPut(next).catch(() => {});
      }
      persistSnapshotToServer(
        { labelTemplates: next },
        { deletedIds: { labelTemplates: [tplId] }, actionLabel: 'حذف قالب ملصق' }
      );
      notifyToast(
        'info',
        reassignedName
          ? `تم حذف "${target.name}" وتعيين "${reassignedName}" كقالب افتراضي تلقائياً.`
          : `تم حذف القالب "${target.name}".`
      );
    },
    [labelTemplates, notifyToast, persistSnapshotToServer]
  );

  const logPrintJob = useCallback(
    (job: Omit<PrintJob, 'id' | 'tenantId' | 'createdAt'>) => {
      const full: PrintJob = {
        ...job,
        id: `pj_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        createdAt: new Date().toISOString(),
      };
      const next = [full, ...printJobs];
      setPrintJobs(next);
      persistSnapshotToServer({ printJobs: next });
    },
    [currentTenant.id, persistSnapshotToServer, printJobs]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      const next = notifications.map((n) => (n.id === id ? { ...n, read: true } : n));
      setNotifications(next);
      persistSnapshotToServer({ notifications: next });
    },
    [notifications, persistSnapshotToServer]
  );

  const markAllNotificationsRead = useCallback(() => {
    const next = notifications.map((n) => ({ ...n, read: true }));
    setNotifications(next);
    persistSnapshotToServer({ notifications: next });
  }, [notifications, persistSnapshotToServer]);

  const deleteNotification = useCallback(
    (id: string) => {
      const next = notifications.filter((n) => n.id !== id);
      setNotifications(next);
      persistSnapshotToServer({ notifications: next });
    },
    [notifications, persistSnapshotToServer]
  );

  const clearReadNotifications = useCallback(() => {
    const next = notifications.filter((n) => !n.read);
    setNotifications(next);
    persistSnapshotToServer({ notifications: next });
    notifyToast('info', 'تم حذف جميع الإشعارات المقروءة.');
  }, [notifications, notifyToast, persistSnapshotToServer]);

  const togglePushRule = useCallback(
    (event: NotificationEventType) => {
      const next = pushRules.map((r) => (r.event === event ? { ...r, enabled: !r.enabled } : r));
      setPushRules(next);
      persistSnapshotToServer({ pushRules: next });
    },
    [persistSnapshotToServer, pushRules]
  );

  const revokePushSubscription = useCallback(
    (subId: string) => {
      const next = pushSubscriptions.filter((s) => s.id !== subId);
      setPushSubscriptions(next);
      persistSnapshotToServer({ pushSubscriptions: next });
      notifyToast('info', 'تم إلغاء اشتراك الجهاز.');
    },
    [notifyToast, persistSnapshotToServer, pushSubscriptions]
  );

  const createApiKey = useCallback(
    (name: string, scopes: string[]) => {
      const token = `mz_live_${currentTenant.slug}_${Math.random().toString(36).slice(2, 14)}`;
      const rec: ApiKeyRecord = {
        id: `key_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        name,
        prefix: token.slice(0, 12),
        tokenPreview: `${token.slice(0, 12)}••••••••${token.slice(-4)}`,
        scopes,
        lastUsedAt: null,
        revoked: false,
        createdAt: new Date().toISOString(),
      };
      const next = [rec, ...apiKeys];
      setApiKeys(next);
      persistSnapshotToServer({ apiKeys: next });
      notifyToast('success', `تم إنشاء مفتاح API: ${token}`);
    },
    [apiKeys, currentTenant.id, currentTenant.slug, notifyToast, persistSnapshotToServer]
  );

  const revokeApiKey = useCallback(
    (id: string) => {
      const next = apiKeys.map((k) => (k.id === id ? { ...k, revoked: true } : k));
      setApiKeys(next);
      persistSnapshotToServer({ apiKeys: next });
      notifyToast('warning', 'تم إبطال مفتاح API فوراً.');
    },
    [apiKeys, notifyToast, persistSnapshotToServer]
  );

  const addWebhook = useCallback(
    (url: string, events: string[]) => {
      const rec: WebhookRecord = {
        id: `wh_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        url,
        events,
        secretMasked: `whsec_••••${Math.random().toString(36).slice(2, 6)}`,
        active: true,
        lastStatus: 200,
      };
      const next = [rec, ...webhooks];
      setWebhooks(next);
      persistSnapshotToServer({ webhooks: next });
      notifyToast('success', 'تم تسجيل Webhook مع توقيع HMAC.');
    },
    [currentTenant.id, notifyToast, persistSnapshotToServer, webhooks]
  );

  const updateTenantSettings = useCallback(
    (updated: Tenant) => {
      const next = tenants.map((t) => (t.id === updated.id ? updated : t));
      setTenants(next);
      persistSnapshotToServer({ tenants: next });
      notifyToast('success', 'تم حفظ إعدادات الشركة.');
    },
    [notifyToast, persistSnapshotToServer, tenants]
  );

  const updatePaymentMethods = useCallback(
    (methods: PaymentMethod[]) => {
      setPaymentMethods(methods);
      persistSnapshotToServer({ paymentMethods: methods });
      notifyToast('success', 'تم تحديث طرق الدفع.');
    },
    [notifyToast, persistSnapshotToServer]
  );

  const createNewTenant = useCallback(
    async (name: string, slug: string, plan: Tenant['plan'], isolationMode: Tenant['isolationMode']) => {
      const res = await fetch('/api/v1/tenants', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ name, slug, plan, isolationMode }),
      });
      if (res.ok) {
        const json = await res.json();
        setTenants((prev) => [...prev, json.data]);
        notifyToast('success', `تم إنشاء الشركة "${name}" بنجاح مع عزل كامل.`);
      }
    },
    [getAuthHeaders, notifyToast]
  );

  const resetTenantData = useCallback(
    async (tenantId: string, targets: string[]) => {
      await fetch(`/api/v1/tenants/${tenantId}/reset`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ targets }),
      });
      if (tenantId === currentTenant.id) {
        await hydrateTenant(tenantId);
      }
      notifyToast('warning', 'تم تنفيذ إعادة الضبط الانتقائية من السوبر أدمن.');
    },
    [currentTenant.id, hydrateTenant, notifyToast]
  );

  const resolveConflict = useCallback(
    (conflictId: string) => {
      const next = conflicts.map((c) => (c.id === conflictId ? { ...c, resolved: true } : c));
      setConflicts(next);
      const resolvedItem = next.find((c) => c.id === conflictId);
      if (resolvedItem) {
        offlineDb.conflicts.put(resolvedItem).catch(() => {});
      }
      if (isOnline) {
        fetch(`/api/v1/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        })
          .then((res) => {
            if (!res.ok) {
              return enqueueStatePatchOffline({ conflicts: next }, { actionLabel: 'حل تعارض مزامنة' });
            }
          })
          .catch(() => enqueueStatePatchOffline({ conflicts: next }, { actionLabel: 'حل تعارض مزامنة' }));
      } else {
        void enqueueStatePatchOffline({ conflicts: next }, { actionLabel: 'حل تعارض مزامنة' });
      }
      notifyToast('success', 'تم اعتماد قرار الخادم وإغلاق التعارض.');
    },
    [conflicts, enqueueStatePatchOffline, getAuthHeaders, isOnline, notifyToast]
  );

  // =========================================================================
  // E-COMMERCE STORE ACTIONS & REAL-TIME NEW ORDER SOUND NOTIFICATION
  // =========================================================================
  useEffect(() => {
    if (!isOnline || !isLoggedIn || !sessionVerified || !currentTenant.id || !currentUserId || !sessionIdRef.current) return;
    let active = true;

    let activeController: AbortController | null = null;
    const pollStoreOrders = async () => {
      try {
        activeController?.abort();
        const controller = new AbortController();
        activeController = controller;
        const res = await fetch('/api/v1/store/orders', {
          headers: {
            'X-Tenant-ID': currentTenant.id,
            'X-User-ID': currentUserId,
            'X-Session-ID': sessionIdRef.current,
          },
          signal: controller.signal,
        });
        if (!res.ok || !active) return;
        const json = await res.json();
        if (Number.isFinite(Number(json?.revision))) {
          stateRevisionRef.current = Math.max(stateRevisionRef.current, Number(json.revision));
        }
        const incoming = (json?.storeOrders || []) as StoreOrder[];
        if (!Array.isArray(incoming)) return;

        if (storeOrdersInitializedRef.current) {
          const freshNew = incoming.filter(
            (o) => o.status === 'new' && !knownNewOrderIdsRef.current.has(o.id)
          );
          if (freshNew.length > 0) {
            const first = freshNew[0];
            notifyToast(
              'info',
              `طلب جديد من المتجر الإلكتروني (${first.orderNumber}) — ${first.customerName}`
            );
            triggerNotification(
              'store.new_order',
              `طلب متجر جديد (${first.orderNumber})`,
              `العميل: ${first.customerName} · فرع ${first.branchName} · ${formatMoney(first.netTotal)}`,
              'store_admin'
            );
          }
        }
        knownNewOrderIdsRef.current = new Set(incoming.map((o) => o.id));
        storeOrdersInitializedRef.current = true;
        if (JSON.stringify(incoming) !== JSON.stringify(storeOrdersRef.current)) {
          setStoreOrders(incoming);
        }
      } catch {
        // ignore transient errors
      }
    };

    void pollStoreOrders();
    const timer = window.setInterval(pollStoreOrders, 30_000);

    let eventSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource(
          `/api/v1/events?tenantId=${encodeURIComponent(currentTenant.id)}&userId=${encodeURIComponent(currentUserId)}&sessionId=${encodeURIComponent(sessionIdRef.current)}`
        );
        eventSource.addEventListener('connected', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data || '{}');
            if (Number.isFinite(Number(payload?.revision))) {
              stateRevisionRef.current = Math.max(stateRevisionRef.current, Number(payload.revision));
            }
          } catch {
            // ignore parse errors
          }
        });
        eventSource.addEventListener('store_order.created', () => {
          void pollStoreOrders();
        });
        eventSource.addEventListener('state.updated', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data || '{}');
            const incomingRev = Number(payload?.revision);
            if (Number.isFinite(incomingRev) && incomingRev > stateRevisionRef.current) {
              stateRevisionRef.current = incomingRev;
            }
            if (payload?.clientId && payload.clientId === clientIdRef.current) return;
            if (Number.isFinite(incomingRev)) {
              if (!Array.isArray(payload?.keys) || payload.keys.includes('storeOrders')) {
                void pollStoreOrders();
              }
            }
          } catch {
            // ignore parse errors
          }
        });
      } catch {
        // Fallback polling stays active if SSE is unavailable
      }
    }

    return () => {
      active = false;
      activeController?.abort();
      window.clearInterval(timer);
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [currentTenant.id, currentUserId, formatMoney, isLoggedIn, isOnline, notifyToast, sessionVerified, triggerNotification]);

  // Pre-unlock both persistent HTMLAudioElement and AudioContext on the very first gesture anywhere
  useEffect(() => {
    installOrderAlertAutoUnlock(storeSettings.customAlertSoundDataUrl);
  }, [storeSettings.customAlertSoundDataUrl]);

  // Continuous distinctive sound alert while any `status === 'new'` online order awaits acceptance
  const currentDriverRecord = useMemo(
    () =>
      storeDrivers.find((d) => d.userId === currentUser.id) ||
      storeDrivers.find((d) => d.name === currentUser.name),
    [currentUser.id, currentUser.name, storeDrivers]
  );
  const canReceiveOrderAlerts =
    isSuperAdmin ||
    currentUser.role === 'tenant_admin' ||
    currentUser.role === 'driver' ||
    can('store.orders') ||
    can('store.view') ||
    can('pos.online_orders') ||
    can('driver.portal');

  const unacceptedNewStoreOrdersCount = useMemo(() => {
    if (!isLoggedIn || !canReceiveOrderAlerts) return 0;
    const isDriverActor =
      currentUser.role === 'driver' ||
      (!isSuperAdmin &&
        !can('store.orders') &&
        !can('store.view') &&
        !can('pos.online_orders') &&
        can('driver.portal'));
    const driverBranchId = currentDriverRecord?.branchId || currentBranch.id;
    return storeOrders.filter((o) => {
      if (o.status !== 'new') return false;
      if (isDriverActor) {
        return o.fulfillmentType === 'delivery' && !o.driverId && o.branchId === driverBranchId;
      }
      if (isSuperAdmin || currentUser.role === 'tenant_admin') return true;
      return o.branchId === currentBranch.id;
    }).length;
  }, [
    can,
    canReceiveOrderAlerts,
    currentBranch.id,
    currentDriverRecord?.branchId,
    currentUser.role,
    isLoggedIn,
    isSuperAdmin,
    storeOrders,
  ]);

  const hasUnacceptedNewOrder =
    isLoggedIn && Boolean(storeSettings.soundAlertEnabled) && unacceptedNewStoreOrdersCount > 0;

  useEffect(() => {
    if (hasUnacceptedNewOrder) {
      startContinuousOrderAlert(storeSettings.customAlertSoundDataUrl);
    } else {
      stopContinuousOrderAlert();
    }
  }, [hasUnacceptedNewOrder, storeSettings.customAlertSoundDataUrl]);

  useEffect(() => {
    return () => {
      stopContinuousOrderAlert();
    };
  }, []);

  const updateStoreSettings = useCallback(
    (next: StoreSettings) => {
      setStoreSettings(next);
      persistSnapshotToServer({
        storeSettings: { [currentTenant.id]: next },
      });
      notifyToast('success', 'تم حفظ إعدادات المتجر الإلكتروني بنجاح.');
    },
    [currentTenant.id, notifyToast, persistSnapshotToServer]
  );

  const upsertStoreSlide = useCallback(
    (slide: StoreSlide) => {
      const exists = storeSlides.some((s) => s.id === slide.id);
      const next = exists
        ? storeSlides.map((s) => (s.id === slide.id ? slide : s))
        : [...storeSlides, slide];
      setStoreSlides(next);
      persistSnapshotToServer({ storeSlides: next });
      notifyToast('success', exists ? 'تم تحديث الشريحة.' : 'تمت إضافة شريحة جديدة.');
    },
    [notifyToast, persistSnapshotToServer, storeSlides]
  );

  const deleteStoreSlide = useCallback(
    (id: string) => {
      const next = storeSlides.filter((s) => s.id !== id);
      setStoreSlides(next);
      persistSnapshotToServer({ storeSlides: next });
      notifyToast('info', 'تم حذف الشريحة.');
    },
    [notifyToast, persistSnapshotToServer, storeSlides]
  );

  const upsertStoreOffer = useCallback(
    (offer: StoreOffer) => {
      const exists = storeOffers.some((o) => o.id === offer.id);
      const next = exists
        ? storeOffers.map((o) => (o.id === offer.id ? offer : o))
        : [offer, ...storeOffers];
      setStoreOffers(next);
      persistSnapshotToServer({ storeOffers: next });
      notifyToast('success', exists ? 'تم تحديث العرض / الكومبو.' : 'تم إضافة العرض / الكومبو وتفعيله.');
    },
    [notifyToast, persistSnapshotToServer, storeOffers]
  );

  const deleteStoreOffer = useCallback(
    (id: string) => {
      const next = storeOffers.filter((o) => o.id !== id);
      setStoreOffers(next);
      persistSnapshotToServer({ storeOffers: next });
      notifyToast('info', 'تم حذف العرض.');
    },
    [notifyToast, persistSnapshotToServer, storeOffers]
  );

  const upsertStoreCoupon = useCallback(
    (coupon: StoreCoupon) => {
      const exists = storeCoupons.some((c) => c.id === coupon.id);
      const next = exists
        ? storeCoupons.map((c) => (c.id === coupon.id ? coupon : c))
        : [coupon, ...storeCoupons];
      setStoreCoupons(next);
      persistSnapshotToServer({ storeCoupons: next });
      notifyToast('success', exists ? 'تم تحديث كوبون الخصم.' : 'تم إنشاء كوبون الخصم.');
    },
    [notifyToast, persistSnapshotToServer, storeCoupons]
  );

  const deleteStoreCoupon = useCallback(
    (id: string) => {
      const next = storeCoupons.filter((c) => c.id !== id);
      setStoreCoupons(next);
      persistSnapshotToServer({ storeCoupons: next });
      notifyToast('info', 'تم حذف الكوبون.');
    },
    [notifyToast, persistSnapshotToServer, storeCoupons]
  );

  const upsertStoreDeliveryZone = useCallback(
    (zone: StoreDeliveryZone) => {
      if (!isSuperAdmin && !can('catalog.manage') && !can('store.delivery')) {
        notifyToast('error', 'ليست لديك صلاحية إدارة مناطق التوصيل.');
        return;
      }
      if (!isSuperAdmin && currentUser.branchId !== 'all' && zone.branchId !== currentUser.branchId) {
        notifyToast('error', 'لا يمكنك إنشاء أو تعديل منطقة توصيل لفرع آخر.');
        return;
      }
      const cleanVillage = (zone.village || zone.name || '').trim();
      const enriched: StoreDeliveryZone = {
        ...zone,
        village: cleanVillage,
        name: cleanVillage || zone.name,
        governorate: zone.governorate?.trim() || undefined,
        district: zone.district?.trim() || undefined,
        accountId: 'coa_320104_del',
        accountCode: '320104',
        accountName:
          zone.accountName || 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
        updatedAt: new Date().toISOString(),
      };
      const exists = storeDeliveryZones.some((z) => z.id === enriched.id);
      const next = exists
        ? storeDeliveryZones.map((z) => (z.id === enriched.id ? enriched : z))
        : [...storeDeliveryZones, enriched];
      setStoreDeliveryZones(next);
      persistSnapshotToServer({ storeDeliveryZones: next });
      if (isOnline && currentUserId && sessionIdRef.current) {
        const scopedZones =
          !isSuperAdmin && currentUser.branchId !== 'all'
            ? next.filter((z) => z.branchId === currentUser.branchId)
            : next;
        fetch('/api/v1/delivery-zones', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            zones: scopedZones,
            branchId: !isSuperAdmin && currentUser.branchId !== 'all' ? currentUser.branchId : undefined,
          }),
        }).catch(() => {});
      }
      notifyToast('success', exists ? 'تم تحديث منطقة التوصيل.' : 'تمت إضافة منطقة التوصيل.');
    },
    [
      can,
      currentUser.branchId,
      currentUserId,
      getAuthHeaders,
      isOnline,
      isSuperAdmin,
      notifyToast,
      persistSnapshotToServer,
      storeDeliveryZones,
    ]
  );

  const importStoreDeliveryZonesBulk = useCallback(
    (nextZones: StoreDeliveryZone[], stats?: { added: number; updated: number }) => {
      if (!isSuperAdmin && !can('catalog.manage') && !can('store.delivery')) {
        notifyToast('error', 'ليست لديك صلاحية استيراد مناطق التوصيل.');
        return;
      }
      const stamped = nextZones.map((z) => ({
        ...z,
        tenantId: currentTenant.id,
        accountId: 'coa_320104_del',
        accountCode: '320104',
        accountName: z.accountName || 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
        updatedAt: z.updatedAt || new Date().toISOString(),
      }));
      const finalZones =
        !isSuperAdmin && currentUser.branchId !== 'all'
          ? [
              ...storeDeliveryZones.filter((z) => z.branchId !== currentUser.branchId),
              ...stamped.filter((z) => z.branchId === currentUser.branchId),
            ]
          : stamped;
      setStoreDeliveryZones(finalZones);
      persistSnapshotToServer({ storeDeliveryZones: finalZones });
      if (isOnline && currentUserId && sessionIdRef.current) {
        const scopedZones =
          !isSuperAdmin && currentUser.branchId !== 'all'
            ? finalZones.filter((z) => z.branchId === currentUser.branchId)
            : finalZones;
        fetch('/api/v1/delivery-zones', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            zones: scopedZones,
            branchId: !isSuperAdmin && currentUser.branchId !== 'all' ? currentUser.branchId : undefined,
          }),
        }).catch(() => {});
      }
      const added = stats?.added ?? 0;
      const updated = stats?.updated ?? 0;
      notifyToast('success', `تم استيراد مناطق التوصيل بنجاح (جديد: ${added} · محدّث: ${updated}).`);
    },
    [
      can,
      currentTenant.id,
      currentUser.branchId,
      currentUserId,
      getAuthHeaders,
      isOnline,
      isSuperAdmin,
      notifyToast,
      persistSnapshotToServer,
      storeDeliveryZones,
    ]
  );

  const deleteStoreDeliveryZone = useCallback(
    (id: string) => {
      if (!isSuperAdmin && !can('catalog.manage') && !can('store.delivery')) {
        notifyToast('error', 'ليست لديك صلاحية حذف مناطق التوصيل.');
        return;
      }
      const target = storeDeliveryZones.find((z) => z.id === id);
      if (target && !isSuperAdmin && currentUser.branchId !== 'all' && target.branchId !== currentUser.branchId) {
        notifyToast('error', 'لا يمكنك حذف منطقة توصيل تتبع فرعاً آخر.');
        return;
      }
      const next = storeDeliveryZones.filter((z) => z.id !== id);
      setStoreDeliveryZones(next);
      persistSnapshotToServer({ storeDeliveryZones: next });
      if (isOnline && currentUserId && sessionIdRef.current) {
        fetch(`/api/v1/delivery-zones/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: getAuthHeaders(),
        }).catch(() => {});
      }
      notifyToast('info', 'تم حذف منطقة التوصيل.');
    },
    [
      can,
      currentUser.branchId,
      currentUserId,
      getAuthHeaders,
      isOnline,
      isSuperAdmin,
      notifyToast,
      persistSnapshotToServer,
      storeDeliveryZones,
    ]
  );

  const upsertStoreDriver = useCallback(
    (driver: StoreDriver) => {
      const exists = storeDrivers.some((d) => d.id === driver.id);
      const next = exists
        ? storeDrivers.map((d) => (d.id === driver.id ? driver : d))
        : [...storeDrivers, driver];
      setStoreDrivers(next);
      persistSnapshotToServer({ storeDrivers: next });
      notifyToast('success', exists ? 'تم تحديث بيانات السائق.' : 'تمت إضافة السائق.');
    },
    [notifyToast, persistSnapshotToServer, storeDrivers]
  );

  const deleteStoreDriver = useCallback(
    (id: string) => {
      const next = storeDrivers.filter((d) => d.id !== id);
      setStoreDrivers(next);
      persistSnapshotToServer({ storeDrivers: next });
      notifyToast('info', 'تم حذف السائق.');
    },
    [notifyToast, persistSnapshotToServer, storeDrivers]
  );

  const updateStoreOrderStatus = useCallback(
    (
      orderId: string,
      status: StoreOrderStatus,
      driverId?: string,
      opts?: { source?: 'admin' | 'driver_portal' }
    ): boolean => {
      const targetOrder = storeOrders.find((o) => o.id === orderId);
      if (!targetOrder) return false;
      const nowIso = new Date().toISOString();
      const source = opts?.source || 'admin';
      const isDriverPortal = source === 'driver_portal';

      // Open shift owned by the currently logged-in branch user in the order's branch
      const myOpenShift = shifts.find(
        (s) =>
          s.status === 'open' &&
          s.branchId === targetOrder.branchId &&
          s.userId === currentUser.id
      );

      // Open shift of the branch user who originally accepted/linked this order
      const acceptedOrderShift = targetOrder.linkedShiftId
        ? shifts.find(
            (s) =>
              s.id === targetOrder.linkedShiftId &&
              s.status === 'open' &&
              s.branchId === targetOrder.branchId
          )
        : targetOrder.acceptedByUserId
        ? shifts.find(
            (s) =>
              s.status === 'open' &&
              s.branchId === targetOrder.branchId &&
              s.userId === targetOrder.acceptedByUserId
          )
        : undefined;

      const branchAnyOpenShift = shifts.find(
        (s) => s.status === 'open' && s.branchId === targetOrder.branchId
      );

      const isAcceptingNew =
        targetOrder.status === 'new' && status !== 'new' && status !== 'cancelled';
      const actorDriver =
        storeDrivers.find((d) => d.userId === currentUser.id) ||
        storeDrivers.find((d) => d.name === currentUser.name);
      const isDriverSelfClaiming =
        isDriverPortal && !targetOrder.driverId && status !== 'cancelled';

      // Shift to validate against for Driver Portal (must be the accepting user's open shift, or any branch user's open shift if still 'new')
      const driverTargetShift =
        acceptedOrderShift ||
        (!targetOrder.acceptedByUserId ? branchAnyOpenShift : undefined);

      // 1) Strict Open-Shift Gate
      if (!isDriverPortal && isAcceptingNew && !myOpenShift) {
        notifyToast(
          'warning',
          'لا يمكن استلام الطلب الجديد إلا بوجود وردية مفتوحة لحسابك — يرجى فتح وردية جديدة أولاً.'
        );
        return false;
      }

      if (isDriverPortal && (isAcceptingNew || isDriverSelfClaiming) && !driverTargetShift) {
        notifyToast(
          'warning',
          'لا توجد وردية مفتوحة لمستخدم الفرع — يرجى الاتصال بمستخدم الفرع لفتح وردية جديدة أولاً.'
        );
        return false;
      }

      // 2) Strict Driver Assignment Gate
      const requestedDriverId =
        driverId !== undefined ? driverId || undefined : targetOrder.driverId;
      const isDriverAssignmentChange =
        driverId !== undefined && requestedDriverId !== targetOrder.driverId;

      if (!isDriverPortal) {
        if (isDriverAssignmentChange && targetOrder.status !== 'preparing') {
          notifyToast(
            'warning',
            'في لوحة الإدارة يُسمح بتعيين السائق في مرحلة التجهيز فقط، أو يقبل السائق الطلب تلقائياً من بوابة السائق.'
          );
          return false;
        }
        if (
          status === 'out_for_delivery' &&
          targetOrder.fulfillmentType === 'delivery' &&
          !requestedDriverId
        ) {
          notifyToast(
            'warning',
            'يرجى تعيين سائق في مرحلة التجهيز (أو قبول الطلب من بوابة السائق) قبل إرساله للتوصيل.'
          );
          return false;
        }
      } else {
        if (!actorDriver || !actorDriver.active) {
          notifyToast('error', 'حسابك غير مرتبط ببطاقة سائق نشطة.');
          return false;
        }
        if (targetOrder.driverId && targetOrder.driverId !== actorDriver.id) {
          notifyToast('warning', 'تم إسناد هذا الطلب إلى سائق آخر بالفعل.');
          return false;
        }
        if (!targetOrder.driverId) {
          if (targetOrder.fulfillmentType !== 'delivery') {
            notifyToast('warning', 'هذا الطلب استلام من الفرع ولا يتطلب توصيلاً.');
            return false;
          }
          if (actorDriver.branchId && targetOrder.branchId !== actorDriver.branchId) {
            notifyToast('warning', 'هذا الطلب تابع لفرع آخر.');
            return false;
          }
        }
      }

      const effectiveDriverId = isDriverPortal
        ? targetOrder.driverId || actorDriver!.id
        : requestedDriverId;
      const driver = effectiveDriverId
        ? storeDrivers.find((d) => d.id === effectiveDriverId)
        : undefined;

      // Resolve shift to bind/complete this order into (prioritizes the accepting user's open shift!)
      const effectiveShift = isDriverPortal
        ? driverTargetShift
        : acceptedOrderShift || myOpenShift;

      // 3) Completing an order automatically marks it paid, creates invoice in the accepting user's open shift, and transfers into driver custody if driver assigned
      if (status === 'completed' && targetOrder.status !== 'completed') {
        if (!effectiveShift && !targetOrder.linkedInvoiceId) {
          notifyToast(
            'warning',
            isDriverPortal
              ? 'لا توجد وردية مفتوحة لمستخدم الفرع لإقفال الطلب — يرجى الاتصال بمستخدم الفرع لفتح وردية.'
              : 'لا توجد وردية مفتوحة لحسابك لإصدار الفاتورة وخصم المخزون — افتح وردية جديدة أولاً.'
          );
          return false;
        }
        if (effectiveShift && !targetOrder.linkedInvoiceId) {
          const inv = acceptAndCompleteOnlineOrderRef.current?.(orderId, effectiveShift.id, {
            paymentStatus: 'paid',
            driverId: effectiveDriverId,
            source,
          });
          return Boolean(inv);
        }
      }

      // 4) Single atomic update (also reconciles linkedInvoice & linkedShift if completing a pre-linked unpaid order)
      const markPaidOnComplete =
        status === 'completed' && targetOrder.paymentStatus !== 'paid';
      let nextDrivers = storeDrivers;
      const acceptingShiftOnTransition = isDriverPortal ? driverTargetShift : myOpenShift;
      const nextOrders = storeOrders.map((o) => {
        if (o.id !== orderId) return o;
        if (status === 'completed' && o.status !== 'completed' && effectiveDriverId) {
          nextDrivers = storeDrivers.map((d) =>
            d.id === effectiveDriverId
              ? { ...d, totalDelivered: (d.totalDelivered || 0) + 1 }
              : d
          );
        }
        return {
          ...o,
          status,
          paymentStatus: status === 'completed' ? ('paid' as const) : o.paymentStatus,
          paidAt: status === 'completed' ? o.paidAt || nowIso : o.paidAt,
          completedAt: status === 'completed' ? o.completedAt || nowIso : o.completedAt,
          assignedToDriverAt:
            driver && driver.id !== o.driverId ? nowIso : o.assignedToDriverAt,
          pickedUpAt: status === 'out_for_delivery' ? o.pickedUpAt || nowIso : o.pickedUpAt,
          driverId: driver ? driver.id : driverId === '' && !isDriverPortal ? undefined : o.driverId,
          driverName: driver ? driver.name : driverId === '' && !isDriverPortal ? undefined : o.driverName,
          linkedShiftId:
            isAcceptingNew || (isDriverSelfClaiming && !o.linkedShiftId)
              ? o.linkedShiftId || acceptingShiftOnTransition?.id
              : o.linkedShiftId,
          acceptedByUserId:
            isAcceptingNew || (isDriverSelfClaiming && !o.acceptedByUserId)
              ? o.acceptedByUserId || acceptingShiftOnTransition?.userId || currentUser.id
              : o.acceptedByUserId,
          acceptedByUserName:
            isAcceptingNew || (isDriverSelfClaiming && !o.acceptedByUserName)
              ? o.acceptedByUserName || acceptingShiftOnTransition?.userName || currentUser.name
              : o.acceptedByUserName,
          updatedAt: nowIso,
        };
      });

      let nextInvoices = invoices;
      let nextShifts = shifts;
      if (markPaidOnComplete && targetOrder.linkedInvoiceId) {
        const inDriverCustody = Boolean(effectiveDriverId && !targetOrder.driverSettledAt);
        const pmMatch =
          (targetOrder.paymentMethodId
            ? paymentMethods.find((pm) => pm.id === targetOrder.paymentMethodId)
            : undefined) ||
          paymentMethods.find((pm) =>
            targetOrder.paymentMethod === 'cod'
              ? pm.type === 'cash'
              : targetOrder.paymentMethod === 'knet'
              ? pm.type === 'knet'
              : pm.type === 'card'
          ) ||
          paymentMethods[0];
        const isCashMethod = pmMatch
          ? pmMatch.type === 'cash'
          : targetOrder.paymentMethod === 'cod';
        let linkedInv: Invoice | undefined;
        nextInvoices = invoices.map((inv) => {
          if (inv.id === targetOrder.linkedInvoiceId || inv.onlineOrderId === targetOrder.id) {
            linkedInv = inv;
            const cleanedNotes = (inv.invoiceNotes || '').replace(
              ' — غير محتسب مالياً حتى الدفع الفعلي',
              ''
            );
            return {
              ...inv,
              invoiceCategory: inDriverCustody ? ('cash_under_collection' as const) : ('cash' as const),
              collectionStatus: inDriverCustody ? ('pending' as const) : ('collected' as const),
              collectedAmount: inDriverCustody ? 0 : inv.netTotal,
              onlinePaymentStatus: 'paid' as const,
              driverCustodyPending: inDriverCustody,
              deliveryDriverName: driver?.name || targetOrder.driverName || inv.deliveryDriverName,
              payments: inDriverCustody
                ? []
                : [
                    {
                      paymentMethodId: pmMatch?.id || `pm_${targetOrder.paymentMethod}`,
                      methodName: targetOrder.paymentMethodLabel,
                      amount: inv.netTotal,
                    },
                  ],
              invoiceNotes: inDriverCustody
                ? cleanedNotes.includes('عهدة السائق')
                  ? cleanedNotes
                  : `${cleanedNotes} — مكتمل في عهدة السائق (تحت التسوية)`
                : cleanedNotes,
            };
          }
          return inv;
        });
        const targetShiftId = linkedInv?.shiftId || targetOrder.linkedShiftId;
        if (targetShiftId && !inDriverCustody) {
          nextShifts = shifts.map((s) => {
            if (s.id !== targetShiftId) return s;
            return {
              ...s,
              totalSales: Number(
                (s.totalSales + targetOrder.netTotal).toFixed(currentTenant.settings.decimals)
              ),
              expectedCash: isCashMethod
                ? Number(
                    (s.expectedCash + targetOrder.netTotal).toFixed(
                      currentTenant.settings.decimals
                    )
                  )
                : s.expectedCash,
              invoiceCount: s.invoiceCount + 1,
              events: [
                ...s.events,
                {
                  id: `ev_pay_${Date.now().toString(36)}`,
                  type: 'sale' as const,
                  description: `تأكيد دفع وإكمال طلب أونلاين ${targetOrder.orderNumber} (${targetOrder.paymentMethodLabel})`,
                  amount: targetOrder.netTotal,
                  createdAt: nowIso,
                },
              ],
            };
          });
        }
      }

      setStoreOrders(nextOrders);
      if (nextDrivers !== storeDrivers) setStoreDrivers(nextDrivers);
      if (nextInvoices !== invoices) setInvoices(nextInvoices);
      if (nextShifts !== shifts) setShifts(nextShifts);

      persistSnapshotToServer({
        storeOrders: nextOrders,
        ...(nextDrivers !== storeDrivers ? { storeDrivers: nextDrivers } : {}),
        ...(nextInvoices !== invoices ? { invoices: nextInvoices } : {}),
        ...(nextShifts !== shifts ? { shifts: nextShifts } : {}),
      });

      notifyToast(
        'success',
        status === 'completed'
          ? driver
            ? `تم إكمال وتحصيل الطلب ${targetOrder.orderNumber} وترحيله تلقائياً إلى عهدة السائق ${driver.name}.`
            : `تم إكمال الطلب ${targetOrder.orderNumber} وتحويله إلى مدفوع.`
          : isDriverSelfClaiming && driver
          ? `تم قبول الطلب ${targetOrder.orderNumber} وتعيينك (${driver.name}) تلقائياً.`
          : `تم تحديث حالة الطلب ${targetOrder.orderNumber}.`
      );
      return true;
    },
    [
      currentTenant.settings.decimals,
      currentUser.id,
      currentUser.name,
      invoices,
      notifyToast,
      paymentMethods,
      persistSnapshotToServer,
      shifts,
      storeDrivers,
      storeOrders,
    ]
  );

  const acceptAndCompleteOnlineOrderRef = useRef<
    | ((
        orderId: string,
        shiftId: string,
        opts?: { paymentStatus?: StorePaymentStatus; driverId?: string; source?: 'admin' | 'driver_portal' }
      ) => Invoice | null)
    | null
  >(null);
  const markOnlineOrderPaidRef = useRef<
    ((orderId: string, opts?: { source?: 'admin' | 'driver_portal' }) => void) | null
  >(null);

  const acceptAndCompleteOnlineOrder = useCallback(
    (
      orderId: string,
      shiftId: string,
      opts?: { paymentStatus?: StorePaymentStatus; driverId?: string; source?: 'admin' | 'driver_portal' }
    ): Invoice | null => {
      const order = storeOrders.find((o) => o.id === orderId);
      if (!order) {
        notifyToast('error', 'الطلب غير موجود.');
        return null;
      }
      const actorDriver =
        storeDrivers.find((d) => d.userId === currentUser.id) ||
        storeDrivers.find((d) => d.name === currentUser.name);
      const isDriverActor =
        can('driver.portal') &&
        Boolean(
          actorDriver &&
            (order.driverId === actorDriver.id ||
              (opts?.source === 'driver_portal' && opts?.driverId === actorDriver.id))
        );
      if (!isSuperAdmin && !can('pos.online_orders') && !can('store.orders') && !isDriverActor) {
        notifyToast('error', 'ليست لديك صلاحية قبول واستلام طلبات المتجر الإلكتروني.');
        return null;
      }
      if (order.linkedInvoiceId) {
        notifyToast('warning', 'تم تحويل هذا الطلب إلى فاتورة في الوردية مسبقاً.');
        return null;
      }
      const shift = shifts.find(
        (s) => s.id === shiftId && s.status === 'open' && s.branchId === order.branchId
      );
      if (!shift) {
        notifyToast(
          'error',
          isDriverActor
            ? 'لا توجد وردية مفتوحة لمستخدم الفرع — يرجى الاتصال بمستخدم الفرع لفتح وردية أولاً.'
            : 'يجب وجود وردية مفتوحة للفرع لإدخال طلبات المتجر الإلكتروني إليها.'
        );
        return null;
      }
      if (!isDriverActor && order.status === 'new' && shift.userId !== currentUser.id) {
        notifyToast(
          'warning',
          'لا يمكن استلام الطلب الجديد إلا بوجود وردية مفتوحة لحسابك — يرجى فتح وردية جديدة أولاً.'
        );
        return null;
      }

      const defaultWh = resolveDefaultWarehouseForBranch(warehouses, order.branchId);
      const effectivePayStatus: StorePaymentStatus = opts?.paymentStatus || order.paymentStatus;
      const driver = opts?.driverId ? storeDrivers.find((d) => d.id === opts.driverId) : undefined;

      // Expand items into real InvoiceItem lines (including combo components for accurate stock & cost)
      const invoiceItems = order.items.flatMap((it) => {
        if (it.kind === 'combo' && it.comboItems?.length) {
          const origTotal = it.comboItems.reduce((s, ci) => s + ci.unitPrice * ci.qty, 0) || 1;
          const ratio = it.unitPrice / origTotal;
          return it.comboItems.map((ci) => {
            const prod = products.find((p) => p.id === ci.productId);
            const variant = prod?.variants.find((v) => v.id === ci.variantId);
            const totalQty = ci.qty * it.qty;
            const unitPrice = Number((ci.unitPrice * ratio).toFixed(currentTenant.settings.decimals));
            return {
              productId: ci.productId,
              variantId: ci.variantId,
              productName: `${ci.productName} (ضمن ${it.name})`,
              productNameEn: prod?.nameEn,
              variantName: ci.variantName,
              unitName: units.find((u) => u.id === variant?.unitId)?.shortName || '',
              barcode: variant?.barcode || '',
              qty: totalQty,
              unitPrice,
              cost: variant?.cost || 0,
              lineTotal: Number((unitPrice * totalQty).toFixed(currentTenant.settings.decimals)),
            };
          });
        }
        const prod = products.find((p) => p.id === it.productId);
        const variant = prod?.variants.find((v) => v.id === it.variantId);
        return [
          {
            productId: it.productId || 'online_item',
            variantId: it.variantId || 'online_var',
            productName: it.name,
            productNameEn: prod?.nameEn,
            variantName: it.variantName || '',
            unitName: it.unitName || '',
            barcode: variant?.barcode || '',
            qty: it.qty,
            unitPrice: it.unitPrice,
            cost: variant?.cost || 0,
            lineTotal: it.lineTotal,
          },
        ];
      });

      // Deduct stock from product warehouse/branch (skip non-stockable products)
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      const nextProducts = products.map((p) => {
        if (!isProductStockable(p)) return p;
        return {
          ...p,
          variants: p.variants.map((v) => {
            const soldQty = roundStockQty(
              invoiceItems
                .filter((it) => it.productId === p.id && it.variantId === v.id)
                .reduce((s, it) => s + it.qty, 0)
            );
            if (soldQty <= 0) return v;
            if (defaultWh) {
              return applyWarehouseStockChange(v, warehouses, order.branchId, defaultWh.id, -soldQty, {
                allowNegative: allowNeg,
              }).variant;
            }
            return {
              ...v,
              stockByBranch: {
                ...v.stockByBranch,
                [order.branchId]: roundStockQty((v.stockByBranch?.[order.branchId] || 0) - soldQty),
              },
            };
          }),
        };
      });

      const pmMatch =
        (order.paymentMethodId ? paymentMethods.find((pm) => pm.id === order.paymentMethodId) : undefined) ||
        paymentMethods.find((pm) =>
          order.paymentMethod === 'cod'
            ? pm.type === 'cash'
            : order.paymentMethod === 'knet'
            ? pm.type === 'knet'
            : pm.type === 'card'
        ) ||
        paymentMethods[0];

      const totalDiscount = Number(
        (order.offerDiscount + order.cartDiscount + order.couponDiscount).toFixed(
          currentTenant.settings.decimals
        )
      );
      const invoiceId = `inv_onl_${Date.now().toString(36)}`;
      const isActuallyPaid = effectivePayStatus === 'paid';
      const effectiveAssignedDriverId = driver?.id || order.driverId;
      const effectiveAssignedDriverName = driver?.name || order.driverName;
      const inDriverCustody = Boolean(effectiveAssignedDriverId && !order.driverSettledAt);
      const countFinanciallyNow = isActuallyPaid && !inDriverCustody;
      const matchedDeliveryZone = storeDeliveryZones.find(
        (z) =>
          (order.zoneId && z.id === order.zoneId) ||
          (z.branchId === order.branchId && order.zoneName && z.name === order.zoneName)
      );
      const newInvoice: Invoice = {
        id: invoiceId,
        uuid: uuidv4(),
        tenantId: currentTenant.id,
        branchId: order.branchId,
        warehouseId: defaultWh?.id,
        warehouseName: defaultWh?.name,
        shiftId: shift.id,
        userId: shift.userId,
        userName: shift.userName,
        customerId: order.customerId || null,
        customerName: order.customerName,
        invoiceNumber: order.orderNumber,
        type: 'sale',
        invoiceCategory: countFinanciallyNow ? 'cash' : 'cash_under_collection',
        printFormat: resolveEffectivePrintFormat(
          currentTenant.settings,
          countFinanciallyNow ? 'cash' : 'cash_under_collection'
        ),
        collectionStatus: countFinanciallyNow ? 'collected' : 'pending',
        collectedAmount: countFinanciallyNow ? order.netTotal : 0,
        status: 'completed',
        subtotal: order.subtotal,
        discount: totalDiscount,
        tax: order.tax,
        netTotal: order.netTotal,
        items: invoiceItems,
        payments: countFinanciallyNow
          ? [
              {
                paymentMethodId: pmMatch?.id || `pm_${order.paymentMethod}`,
                methodName: order.paymentMethodLabel,
                amount: order.netTotal,
              },
            ]
          : [],
        isOnlineOrder: true,
        onlineOrderId: order.id,
        onlineOrderNumber: order.orderNumber,
        onlinePaymentStatus: effectivePayStatus,
        onlinePaymentMethod: order.paymentMethodLabel,
        driverCustodyPending: inDriverCustody,
        deliveryFee: order.deliveryFee,
        deliveryDriverName: effectiveAssignedDriverName,
        deliveryZoneId: order.zoneId || matchedDeliveryZone?.id,
        deliveryZoneName: order.zoneName || matchedDeliveryZone?.name,
        deliveryAccountId: 'coa_320104_del',
        couponCode: order.couponCode,
        invoiceNotes: `طلب متجر إلكتروني ${order.orderNumber} (${order.fulfillmentType === 'delivery' ? 'توصيل' : 'استلام من الفرع'})${
          inDriverCustody
            ? ' — مكتمل في عهدة السائق (تحت التسوية)'
            : isActuallyPaid
            ? ''
            : ' — غير محتسب مالياً حتى الدفع الفعلي'
        }`,
        createdOffline: false,
        syncStatus: 'synced',
        deviceId,
        createdAt: new Date().toISOString(),
      };

      const isCashReceived = (pmMatch ? pmMatch.type === 'cash' : order.paymentMethod === 'cod') && countFinanciallyNow;
      let nextShifts = shifts;
      if (!inDriverCustody) {
        nextShifts = shifts.map((s) => {
          if (s.id !== shift.id) return s;
          return {
            ...s,
            totalSales: isActuallyPaid
              ? Number((s.totalSales + order.netTotal).toFixed(currentTenant.settings.decimals))
              : s.totalSales,
            expectedCash: isCashReceived
              ? Number((s.expectedCash + order.netTotal).toFixed(currentTenant.settings.decimals))
              : s.expectedCash,
            invoiceCount: isActuallyPaid ? s.invoiceCount + 1 : s.invoiceCount,
            events: [
              ...s.events,
              {
                id: `ev_${Date.now().toString(36)}`,
                type: 'sale' as const,
                description: isActuallyPaid
                  ? `طلب أونلاين مدفوع ${order.orderNumber} (${order.paymentMethodLabel})`
                  : `طلب أونلاين قيد الانتظار ${order.orderNumber} (${order.paymentMethodLabel}) — غير محتسب مالياً`,
                amount: isActuallyPaid ? order.netTotal : 0,
                createdAt: new Date().toISOString(),
              },
            ],
          };
        });
      }

      const nowCompletionIso = new Date().toISOString();
      const nextOrders = storeOrders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: 'completed' as const,
              paymentStatus: effectivePayStatus,
              paidAt: isActuallyPaid ? o.paidAt || nowCompletionIso : o.paidAt,
              completedAt: o.completedAt || nowCompletionIso,
              assignedToDriverAt: driver && driver.id !== o.driverId ? nowCompletionIso : o.assignedToDriverAt,
              driverId: effectiveAssignedDriverId,
              driverName: effectiveAssignedDriverName,
              linkedInvoiceId: invoiceId,
              linkedShiftId: shift.id,
              acceptedByUserId: o.acceptedByUserId || shift.userId,
              acceptedByUserName: o.acceptedByUserName || shift.userName,
              updatedAt: nowCompletionIso,
            }
          : o
      );

      let nextDrivers = storeDrivers;
      if (effectiveAssignedDriverId) {
        nextDrivers = storeDrivers.map((d) =>
          d.id === effectiveAssignedDriverId ? { ...d, totalDelivered: (d.totalDelivered || 0) + 1 } : d
        );
      }

      const nextInvoices = [newInvoice, ...invoices];
      setProducts(nextProducts);
      if (nextShifts !== shifts) setShifts(nextShifts);
      setInvoices(nextInvoices);
      setStoreOrders(nextOrders);
      if (nextDrivers !== storeDrivers) setStoreDrivers(nextDrivers);

      persistSnapshotToServer({
        products: nextProducts,
        ...(nextShifts !== shifts ? { shifts: nextShifts } : {}),
        invoices: nextInvoices,
        storeOrders: nextOrders,
        storeDrivers: nextDrivers,
      });

      notifyToast(
        'success',
        isActuallyPaid
          ? inDriverCustody
            ? `تم إكمال الطلب ${order.orderNumber} (${formatMoney(order.netTotal)}) وترحيله إلى عهدة السائق ${effectiveAssignedDriverName || ''} تحت التسوية — سيُحتسب في الوردية والتقرير بعد التسوية.`
            : `تم قبول وإكمال الطلب ${order.orderNumber} واحتسابه مالياً في الوردية (${formatMoney(order.netTotal)}).`
          : `تم تسجيل الطلب ${order.orderNumber} ضمن الطلبات الأونلاين للوردية — لن يُحتسب مالياً إلا عند تأكيد الدفع الفعلي.`
      );
      return newInvoice;
    },
    [
      can,
      currentTenant.id,
      currentTenant.settings.allowNegativeStock,
      currentTenant.settings.decimals,
      currentTenant.settings,
      currentUser.id,
      currentUser.name,
      deviceId,
      formatMoney,
      invoices,
      isSuperAdmin,
      notifyToast,
      paymentMethods,
      persistSnapshotToServer,
      products,
      shifts,
      storeDeliveryZones,
      storeDrivers,
      storeOrders,
      units,
      warehouses,
    ]
  );

  const markOnlineOrderPaid = useCallback(
    (orderId: string, opts?: { source?: 'admin' | 'driver_portal' }) => {
      const order = storeOrders.find((o) => o.id === orderId);
      if (!order) {
        notifyToast('error', 'الطلب غير موجود.');
        return;
      }
      const actorDriver =
        storeDrivers.find((d) => d.userId === currentUser.id) ||
        storeDrivers.find((d) => d.name === currentUser.name);
      const isDriverActor =
        can('driver.portal') &&
        Boolean(actorDriver && order.driverId === actorDriver.id && opts?.source === 'driver_portal');
      if (
        !isSuperAdmin &&
        !can('pos.online_orders') &&
        !can('store.orders') &&
        !can('accounting.receipt') &&
        !isDriverActor
      ) {
        notifyToast('error', 'ليست لديك صلاحية تأكيد الدفع للطلبات الأونلاين.');
        return;
      }
      if (order.paymentStatus === 'paid') {
        notifyToast('info', 'هذا الطلب مؤكد كمدفوع بالفعل.');
        return;
      }

      const pmMatch =
        (order.paymentMethodId ? paymentMethods.find((pm) => pm.id === order.paymentMethodId) : undefined) ||
        paymentMethods.find((pm) =>
          order.paymentMethod === 'cod'
            ? pm.type === 'cash'
            : order.paymentMethod === 'knet'
            ? pm.type === 'knet'
            : pm.type === 'card'
        ) ||
        paymentMethods[0];
      const isCashMethod = pmMatch ? pmMatch.type === 'cash' : order.paymentMethod === 'cod';
      const nowIso = new Date().toISOString();

      const nextOrders = storeOrders.map((o) =>
        o.id === orderId
          ? { ...o, paymentStatus: 'paid' as const, paidAt: o.paidAt || nowIso, updatedAt: nowIso }
          : o
      );

      const inDriverCustody = Boolean(order.driverId && !order.driverSettledAt);
      let linkedInv: Invoice | undefined;
      const nextInvoices = invoices.map((inv) => {
        if (inv.id === order.linkedInvoiceId || inv.onlineOrderId === order.id) {
          linkedInv = inv;
          const cleanedNotes = (inv.invoiceNotes || '').replace(
            ' — غير محتسب مالياً حتى الدفع الفعلي',
            ''
          );
          return {
            ...inv,
            invoiceCategory: inDriverCustody ? ('cash_under_collection' as const) : ('cash' as const),
            collectionStatus: inDriverCustody ? ('pending' as const) : ('collected' as const),
            collectedAmount: inDriverCustody ? 0 : inv.netTotal,
            onlinePaymentStatus: 'paid' as const,
            driverCustodyPending: inDriverCustody,
            payments: inDriverCustody
              ? []
              : [
                  {
                    paymentMethodId: pmMatch?.id || `pm_${order.paymentMethod}`,
                    methodName: order.paymentMethodLabel,
                    amount: inv.netTotal,
                  },
                ],
            invoiceNotes: inDriverCustody
              ? cleanedNotes.includes('عهدة السائق')
                ? cleanedNotes
                : `${cleanedNotes} — مكتمل في عهدة السائق (تحت التسوية)`
              : cleanedNotes,
          };
        }
        return inv;
      });

      const targetShiftId = linkedInv?.shiftId || order.linkedShiftId;
      let nextShifts = shifts;
      if (targetShiftId && !inDriverCustody) {
        nextShifts = shifts.map((s) => {
          if (s.id !== targetShiftId) return s;
          return {
            ...s,
            totalSales: Number((s.totalSales + order.netTotal).toFixed(currentTenant.settings.decimals)),
            expectedCash: isCashMethod
              ? Number((s.expectedCash + order.netTotal).toFixed(currentTenant.settings.decimals))
              : s.expectedCash,
            invoiceCount: s.invoiceCount + 1,
            events: [
              ...s.events,
              {
                id: `ev_pay_${Date.now().toString(36)}`,
                type: 'sale' as const,
                description: `تأكيد دفع طلب أونلاين ${order.orderNumber} (${order.paymentMethodLabel})`,
                amount: order.netTotal,
                createdAt: nowIso,
              },
            ],
          };
        });
      }

      setStoreOrders(nextOrders);
      if (linkedInv) setInvoices(nextInvoices);
      if (nextShifts !== shifts) setShifts(nextShifts);

      persistSnapshotToServer({
        storeOrders: nextOrders,
        ...(linkedInv ? { invoices: nextInvoices } : {}),
        ...(nextShifts !== shifts ? { shifts: nextShifts } : {}),
      });

      notifyToast(
        'success',
        linkedInv
          ? `تم تأكيد الدفع للطلب ${order.orderNumber} واحتسابه مالياً في الوردية (${formatMoney(order.netTotal)}).`
          : `تم تحديث حالة الدفع للطلب ${order.orderNumber} إلى مدفوع.`
      );
    },
    [
      can,
      currentTenant.settings.decimals,
      currentUser.id,
      currentUser.name,
      formatMoney,
      invoices,
      isSuperAdmin,
      notifyToast,
      paymentMethods,
      persistSnapshotToServer,
      shifts,
      storeDrivers,
      storeOrders,
    ]
  );

  acceptAndCompleteOnlineOrderRef.current = acceptAndCompleteOnlineOrder;
  markOnlineOrderPaidRef.current = markOnlineOrderPaid;

  const settleDriverCustody = useCallback(
    (
      driverId: string,
      shiftId: string,
      orderIds: string[],
      opts?: { notes?: string }
    ): DriverSettlement | null => {
      if (!isSuperAdmin && !can('drivers.settle') && !can('shift.close') && !can('pos.online_orders')) {
        notifyToast('error', 'ليست لديك صلاحية تسوية عهدة السائقين.');
        return null;
      }
      const driver = storeDrivers.find((d) => d.id === driverId);
      if (!driver) {
        notifyToast('error', 'السائق غير موجود.');
        return null;
      }
      const fallbackShift = shifts.find((s) => s.id === shiftId && s.status === 'open');
      if (!fallbackShift) {
        notifyToast('error', 'يجب وجود وردية مفتوحة لتسوية عهدة السائق معها.');
        return null;
      }
      const targetOrders = storeOrders.filter(
        (o) => orderIds.includes(o.id) && o.driverId === driverId && isOrderInDriverCustody(o)
      );
      if (targetOrders.length === 0) {
        notifyToast('warning', 'لا توجد طلبات غير مسواة محددة لهذا السائق.');
        return null;
      }

      const nowIso = new Date().toISOString();
      const settlementId = `dset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const decimals = currentTenant.settings.decimals;

      // Resolve the open shift of the user who accepted each order (fallback to selected shift)
      const resolveOrderShift = (o: StoreOrder): Shift => {
        if (o.linkedShiftId) {
          const byLinked = shifts.find(
            (s) => s.id === o.linkedShiftId && s.status === 'open' && s.branchId === o.branchId
          );
          if (byLinked) return byLinked;
        }
        if (o.acceptedByUserId) {
          const byAcceptor = shifts.find(
            (s) =>
              s.status === 'open' &&
              s.branchId === o.branchId &&
              s.userId === o.acceptedByUserId
          );
          if (byAcceptor) return byAcceptor;
        }
        return fallbackShift;
      };

      const orderShiftMap = new Map<string, Shift>();
      for (const o of targetOrders) {
        orderShiftMap.set(o.id, resolveOrderShift(o));
      }
      const primaryShift = orderShiftMap.get(targetOrders[0].id) || fallbackShift;

      let cashCollected = 0;
      let electronicCollected = 0;
      let totalOrderValue = 0;
      for (const o of targetOrders) {
        totalOrderValue += o.netTotal || 0;
        if (isCashStoreOrder(o)) cashCollected += o.netTotal || 0;
        else electronicCollected += o.netTotal || 0;
      }
      totalOrderValue = roundMoney(totalOrderValue, decimals);
      cashCollected = roundMoney(cashCollected, decimals);
      electronicCollected = roundMoney(electronicCollected, decimals);

      const targetIdSet = new Set(targetOrders.map((o) => o.id));

      // Per-shift financial adjustments and detailed invoice events
      type ShiftDelta = {
        salesDelta: number;
        cashDelta: number;
        countDelta: number;
        events: Shift['events'];
      };
      const shiftDeltas = new Map<string, ShiftDelta>();
      const getShiftDelta = (id: string): ShiftDelta => {
        let cur = shiftDeltas.get(id);
        if (!cur) {
          cur = { salesDelta: 0, cashDelta: 0, countDelta: 0, events: [] };
          shiftDeltas.set(id, cur);
        }
        return cur;
      };

      let nextProducts = products;
      let nextInvoices = [...invoices];
      const orderInvoiceMap = new Map<string, Invoice>();

      const resolvePmMatch = (o: StoreOrder) =>
        (o.paymentMethodId
          ? paymentMethods.find((pm) => pm.id === o.paymentMethodId)
          : undefined) ||
        paymentMethods.find((pm) =>
          o.paymentMethod === 'cod'
            ? pm.type === 'cash'
            : o.paymentMethod === 'knet'
            ? pm.type === 'knet'
            : pm.type === 'card'
        ) ||
        paymentMethods[0];

      for (const o of targetOrders) {
        const targetShift = orderShiftMap.get(o.id) || fallbackShift;
        const pmMatch = resolvePmMatch(o);
        const isCash = isCashStoreOrder(o);
        const existingInvIdx = nextInvoices.findIndex(
          (inv) =>
            (o.linkedInvoiceId && inv.id === o.linkedInvoiceId) || inv.onlineOrderId === o.id
        );

        let finalInv: Invoice;
        if (existingInvIdx >= 0) {
          const prevInv = nextInvoices[existingInvIdx];
          const wasPaidInv = isOnlineInvoicePaid(prevInv);
          const prevShiftId = prevInv.shiftId;
          finalInv = {
            ...prevInv,
            shiftId: targetShift.id,
            userId: targetShift.userId,
            userName: targetShift.userName,
            invoiceCategory: 'cash' as const,
            collectionStatus: 'collected' as const,
            collectedAmount: prevInv.netTotal,
            onlinePaymentStatus: 'paid' as const,
            driverCustodyPending: false,
            deliveryDriverName: driver.name,
            payments:
              prevInv.payments && prevInv.payments.length > 0 && wasPaidInv
                ? prevInv.payments
                : [
                    {
                      paymentMethodId: pmMatch?.id || `pm_${o.paymentMethod}`,
                      methodName: o.paymentMethodLabel || 'نقداً عند التسوية',
                      amount: prevInv.netTotal,
                    },
                  ],
            invoiceNotes: (prevInv.invoiceNotes || '')
              .replace(' — غير محتسب مالياً حتى الدفع الفعلي', '')
              .replace(' — مكتمل في عهدة السائق (تحت التسوية)', ''),
          };
          nextInvoices[existingInvIdx] = finalInv;

          if (!wasPaidInv) {
            const d = getShiftDelta(targetShift.id);
            d.salesDelta += o.netTotal || 0;
            if (isCash) d.cashDelta += o.netTotal || 0;
            d.countDelta += 1;
          } else if (prevShiftId && prevShiftId !== targetShift.id) {
            const oldD = getShiftDelta(prevShiftId);
            oldD.salesDelta -= o.netTotal || 0;
            if (isCash) oldD.cashDelta -= o.netTotal || 0;
            oldD.countDelta -= 1;

            const newD = getShiftDelta(targetShift.id);
            newD.salesDelta += o.netTotal || 0;
            if (isCash) newD.cashDelta += o.netTotal || 0;
            newD.countDelta += 1;
          }
        } else {
          // Order did not yet have an invoice — generate full invoice & deduct stock directly inside accepting user's shift
          const defaultWh = resolveDefaultWarehouseForBranch(warehouses, o.branchId);
          const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
          const invoiceItems = o.items.flatMap((it) => {
            if (it.kind === 'combo' && it.comboItems?.length) {
              const origTotal = it.comboItems.reduce((s, ci) => s + ci.unitPrice * ci.qty, 0) || 1;
              const ratio = it.unitPrice / origTotal;
              return it.comboItems.map((ci) => {
                const prod = nextProducts.find((p) => p.id === ci.productId);
                const variant = prod?.variants.find((v) => v.id === ci.variantId);
                const totalQty = ci.qty * it.qty;
                const unitPrice = Number((ci.unitPrice * ratio).toFixed(decimals));
                return {
                  productId: ci.productId,
                  variantId: ci.variantId,
                  productName: `${ci.productName} (ضمن ${it.name})`,
                  productNameEn: prod?.nameEn,
                  variantName: ci.variantName,
                  unitName: units.find((u) => u.id === variant?.unitId)?.shortName || '',
                  barcode: variant?.barcode || '',
                  qty: totalQty,
                  unitPrice,
                  cost: variant?.cost || 0,
                  lineTotal: Number((unitPrice * totalQty).toFixed(decimals)),
                };
              });
            }
            const prod = nextProducts.find((p) => p.id === it.productId);
            const variant = prod?.variants.find((v) => v.id === it.variantId);
            return [
              {
                productId: it.productId || 'online_item',
                variantId: it.variantId || 'online_var',
                productName: it.name,
                productNameEn: prod?.nameEn,
                variantName: it.variantName || '',
                unitName: it.unitName || '',
                barcode: variant?.barcode || '',
                qty: it.qty,
                unitPrice: it.unitPrice,
                cost: variant?.cost || 0,
                lineTotal: it.lineTotal,
              },
            ];
          });

          nextProducts = nextProducts.map((p) => {
            if (!isProductStockable(p)) return p;
            return {
              ...p,
              variants: p.variants.map((v) => {
                const soldQty = roundStockQty(
                  invoiceItems
                    .filter((it) => it.productId === p.id && it.variantId === v.id)
                    .reduce((s, it) => s + it.qty, 0)
                );
                if (soldQty <= 0) return v;
                if (defaultWh) {
                  return applyWarehouseStockChange(v, warehouses, o.branchId, defaultWh.id, -soldQty, {
                    allowNegative: allowNeg,
                  }).variant;
                }
                return {
                  ...v,
                  stockByBranch: {
                    ...v.stockByBranch,
                    [o.branchId]: roundStockQty((v.stockByBranch?.[o.branchId] || 0) - soldQty),
                  },
                };
              }),
            };
          });

          const totalDiscount = Number(
            (o.offerDiscount + o.cartDiscount + o.couponDiscount).toFixed(decimals)
          );
          const matchedDeliveryZone = storeDeliveryZones.find(
            (z) =>
              (o.zoneId && z.id === o.zoneId) ||
              (z.branchId === o.branchId && o.zoneName && z.name === o.zoneName)
          );
          finalInv = {
            id: `inv_onl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            uuid: uuidv4(),
            tenantId: currentTenant.id,
            branchId: o.branchId,
            warehouseId: defaultWh?.id,
            warehouseName: defaultWh?.name,
            shiftId: targetShift.id,
            userId: targetShift.userId,
            userName: targetShift.userName,
            customerId: o.customerId || null,
            customerName: o.customerName,
            invoiceNumber: o.orderNumber,
            type: 'sale',
            invoiceCategory: 'cash',
            printFormat: resolveEffectivePrintFormat(currentTenant.settings, 'cash'),
            collectionStatus: 'collected',
            collectedAmount: o.netTotal,
            status: 'completed',
            subtotal: o.subtotal,
            discount: totalDiscount,
            tax: o.tax,
            netTotal: o.netTotal,
            items: invoiceItems,
            payments: [
              {
                paymentMethodId: pmMatch?.id || `pm_${o.paymentMethod}`,
                methodName: o.paymentMethodLabel || 'نقداً عند التسوية',
                amount: o.netTotal,
              },
            ],
            isOnlineOrder: true,
            onlineOrderId: o.id,
            onlineOrderNumber: o.orderNumber,
            onlinePaymentStatus: 'paid',
            onlinePaymentMethod: o.paymentMethodLabel,
            deliveryFee: o.deliveryFee,
            deliveryDriverName: driver.name,
            deliveryZoneId: o.zoneId || matchedDeliveryZone?.id,
            deliveryZoneName: o.zoneName || matchedDeliveryZone?.name,
            deliveryAccountId: 'coa_320104_del',
            couponCode: o.couponCode,
            invoiceNotes: `تسوية عهدة السائق ${driver.name} — طلب متجر إلكتروني ${o.orderNumber}`,
            createdOffline: false,
            syncStatus: 'synced',
            deviceId,
            createdAt: nowIso,
          };
          nextInvoices = [finalInv, ...nextInvoices];

          const d = getShiftDelta(targetShift.id);
          d.salesDelta += o.netTotal || 0;
          if (isCash) d.cashDelta += o.netTotal || 0;
          d.countDelta += 1;
        }

        orderInvoiceMap.set(o.id, finalInv);

        // Always append the detailed invoice settlement record into the accepting user's shift events
        const itemsBrief = finalInv.items
          .slice(0, 3)
          .map((it) => `${it.productName} ×${it.qty}`)
          .join('، ');
        const moreItems =
          finalInv.items.length > 3 ? ` (+${finalInv.items.length - 3} صنف)` : '';
        getShiftDelta(targetShift.id).events.push({
          id: `ev_dset_inv_${o.id}_${Date.now().toString(36)}`,
          type: 'sale' as const,
          description: `تسوية عهدة ${driver.name} — فاتورة ${finalInv.invoiceNumber} · العميل: ${o.customerName} · ${o.paymentMethodLabel}${itemsBrief ? ` (${itemsBrief}${moreItems})` : ''}`,
          amount: o.netTotal,
          createdAt: nowIso,
        });
      }

      const nextOrders = storeOrders.map((o) => {
        if (!targetIdSet.has(o.id)) return o;
        const settledShift = orderShiftMap.get(o.id) || fallbackShift;
        const linkedInv = orderInvoiceMap.get(o.id);
        return {
          ...o,
          status: 'completed' as const,
          paymentStatus: 'paid' as const,
          paidAt: o.paidAt || nowIso,
          completedAt: o.completedAt || nowIso,
          linkedInvoiceId: linkedInv?.id || o.linkedInvoiceId,
          linkedShiftId: settledShift.id,
          acceptedByUserId: o.acceptedByUserId || settledShift.userId,
          acceptedByUserName: o.acceptedByUserName || settledShift.userName,
          driverSettledAt: nowIso,
          driverSettledShiftId: settledShift.id,
          driverSettledByUserId: currentUser.id,
          driverSettledByUserName: currentUser.name,
          driverSettlementId: settlementId,
          updatedAt: nowIso,
        };
      });

      const nextShifts = shifts.map((s) => {
        const d = shiftDeltas.get(s.id);
        if (!d) return s;
        return {
          ...s,
          totalSales: roundMoney(s.totalSales + d.salesDelta, decimals),
          expectedCash: roundMoney(s.expectedCash + d.cashDelta, decimals),
          invoiceCount: Math.max(0, s.invoiceCount + d.countDelta),
          events: [...s.events, ...d.events],
        };
      });

      const settlement: DriverSettlement = {
        id: settlementId,
        tenantId: currentTenant.id,
        branchId: primaryShift.branchId,
        driverId: driver.id,
        driverName: driver.name,
        shiftId: primaryShift.id,
        cashierUserId: primaryShift.userId,
        cashierUserName: primaryShift.userName,
        orderIds: Array.from(targetIdSet),
        orderCount: targetOrders.length,
        totalOrderValue,
        cashCollected,
        electronicCollected,
        settledAmount: cashCollected,
        notes: opts?.notes?.trim() || undefined,
        settledAt: nowIso,
      };

      const nextSettlements = [settlement, ...driverSettlements];
      if (nextProducts !== products) setProducts(nextProducts);
      setStoreOrders(nextOrders);
      setInvoices(nextInvoices);
      setShifts(nextShifts);
      setDriverSettlements(nextSettlements);

      persistSnapshotToServer({
        ...(nextProducts !== products ? { products: nextProducts } : {}),
        storeOrders: nextOrders,
        invoices: nextInvoices,
        shifts: nextShifts,
        driverSettlements: nextSettlements,
      });

      notifyToast(
        'success',
        `تمت تسوية عهدة السائق ${driver.name} (${targetOrders.length} فاتورة · إجمالي ${formatMoney(totalOrderValue)}) وإدراج تفاصيل الفواتير في وردية ${primaryShift.userName}.`
      );
      return settlement;
    },
    [
      can,
      currentTenant.id,
      currentTenant.settings.allowNegativeStock,
      currentTenant.settings.decimals,
      currentTenant.settings,
      currentUser.id,
      currentUser.name,
      deviceId,
      driverSettlements,
      formatMoney,
      invoices,
      isSuperAdmin,
      notifyToast,
      paymentMethods,
      persistSnapshotToServer,
      products,
      shifts,
      storeDeliveryZones,
      storeDrivers,
      storeOrders,
      units,
      warehouses,
    ]
  );

  const value = useMemo<PosContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      activeSubTab,
      setActiveSubTab,
      navigateTo,
      darkMode,
      setDarkMode,
      toggleDarkMode,
      tenants,
      currentTenant,
      switchTenant,
      branches,
      currentBranch,
      switchBranch,
      warehouses,
      users,
      currentUser,
      switchUser,
      isLoggedIn,
      sessionBootChecking,
      sessionBootState,
      sessionBootError,
      forceManualLogin,
      login,
      logout,
      isSuperAdmin,
      activeFiscalArchiveId,
      activeFiscalArchiveMeta,
      switchFiscalArchive,
      isBranchManager,
      isSalesRep,
      linkedSalesRepId,
      canAccessShift,
      canAccessRecord,
      roleTemplates,
      addRoleTemplate,
      updateRoleTemplate,
      deleteRoleTemplate,
      resetRoleTemplatesAndUsers,
      can,
      categories,
      units,
      products,
      paymentMethods,
      salesReps,
      salesRepCommissionSchemes,
      customers,
      shifts,
      invoices,
      suppliers,
      purchases,
      purchaseOrders,
      warehouseInvoices,
      productBatches,
      serialRecords,
      expenses,
      accountingVouchers,
      installmentPlans,
      savePurchaseOrders,
      saveProductBatches,
      saveSerialRecords,
      restoreTenantBackup,
      expenseCategories,
      labelTemplates,
      printJobs,
      pushRules,
      pushSubscriptions,
      notifications,
      apiKeys,
      webhooks,
      auditLogs,
      conflicts,
      syncQueueItems,
      isOnline,
      simulatedOffline,
      setSimulatedOffline,
      isSyncing,
      lastSyncAt,
      lastSyncError,
      refreshSyncQueueState,
      syncNow,
      triggerManualSync,
      deviceId,
      swUpdateAvailable,
      applySwUpdate,
      pushPermission,
      requestPushPermission,
      toasts,
      notifyToast,
      dismissToast,
      formatMoney,
      openShift,
      closeShift,
      completeInvoice,
      holdInvoice,
      resumeHeldInvoice,
      updateInvoice,
      deleteOrVoidInvoice,
      addQuickCustomer,
      upsertCustomer,
      deleteCustomer,
      upsertSalesRep,
      deleteSalesRep,
      upsertCommissionScheme,
      deleteCommissionScheme,
      addExpense,
      deleteExpense,
      addExpenseCategory,
      deleteExpenseCategory,
      addAccountingVoucher,
      reverseAccountingVoucher,
      deleteAccountingVoucher,
      collectInvoice,
      createInstallmentPlan,
      createStandaloneInstallmentInvoice,
      collectInstallmentPayment,
      collectBulkInstallmentPayments,
      updateInstallmentSchedule,
      updateInstallmentInvoice,
      cancelInstallmentPlan,
      upsertProduct,
      importProductsBulk,
      deleteProduct,
      deleteVariantSafely,
      upsertCategory,
      upsertCategoriesBulk,
      deleteCategory,
      upsertUnit,
      deleteUnit,
      upsertBranch,
      deleteBranch,
      upsertWarehouse,
      deleteWarehouse,
      addPurchase,
      updatePurchase,
      deletePurchase,
      addWarehouseInvoice,
      deleteWarehouseInvoice,
      upsertSupplier,
      deleteSupplier,
      upsertUser,
      deleteUser,
      upsertLabelTemplate,
      setDefaultLabelTemplate,
      deleteLabelTemplate,
      logPrintJob,
      markNotificationRead,
      markAllNotificationsRead,
      deleteNotification,
      clearReadNotifications,
      togglePushRule,
      triggerNotification,
      revokePushSubscription,
      createApiKey,
      revokeApiKey,
      addWebhook,
      updateTenantSettings,
      updatePaymentMethods,
      createNewTenant,
      resetTenantData,
      resolveConflict,
      refreshAllTenants,
      storeSettings,
      storeSlides,
      storeOffers,
      storeCoupons,
      storeDeliveryZones,
      storeDrivers,
      driverSettlements,
      storeCustomers,
      storeOrders,
      updateStoreSettings,
      upsertStoreSlide,
      deleteStoreSlide,
      upsertStoreOffer,
      deleteStoreOffer,
      upsertStoreCoupon,
      deleteStoreCoupon,
      upsertStoreDeliveryZone,
      importStoreDeliveryZonesBulk,
      deleteStoreDeliveryZone,
      upsertStoreDriver,
      deleteStoreDriver,
      updateStoreOrderStatus,
      acceptAndCompleteOnlineOrder,
      markOnlineOrderPaid,
      settleDriverCustody,
      unacceptedNewStoreOrdersCount,
      getAuthHeaders,
    }),
    [
      activeTab,
      setActiveTab,
      activeSubTab,
      navigateTo,
      darkMode,
      toggleDarkMode,
      tenants,
      currentTenant,
      switchTenant,
      branches,
      currentBranch,
      switchBranch,
      warehouses,
      users,
      currentUser,
      switchUser,
      isLoggedIn,
      sessionBootChecking,
      login,
      logout,
      isSuperAdmin,
      activeFiscalArchiveId,
      activeFiscalArchiveMeta,
      switchFiscalArchive,
      isBranchManager,
      isSalesRep,
      linkedSalesRepId,
      canAccessShift,
      canAccessRecord,
      roleTemplates,
      addRoleTemplate,
      updateRoleTemplate,
      deleteRoleTemplate,
      resetRoleTemplatesAndUsers,
      can,
      categories,
      units,
      products,
      paymentMethods,
      salesReps,
      salesRepCommissionSchemes,
      customers,
      shifts,
      invoices,
      suppliers,
      purchases,
      purchaseOrders,
      warehouseInvoices,
      productBatches,
      serialRecords,
      expenses,
      accountingVouchers,
      installmentPlans,
      savePurchaseOrders,
      saveProductBatches,
      saveSerialRecords,
      restoreTenantBackup,
      expenseCategories,
      labelTemplates,
      printJobs,
      pushRules,
      pushSubscriptions,
      notifications,
      apiKeys,
      webhooks,
      auditLogs,
      conflicts,
      syncQueueItems,
      isOnline,
      simulatedOffline,
      isSyncing,
      lastSyncAt,
      lastSyncError,
      refreshSyncQueueState,
      syncNow,
      triggerManualSync,
      deviceId,
      swUpdateAvailable,
      applySwUpdate,
      pushPermission,
      requestPushPermission,
      toasts,
      notifyToast,
      dismissToast,
      formatMoney,
      openShift,
      closeShift,
      completeInvoice,
      holdInvoice,
      resumeHeldInvoice,
      updateInvoice,
      deleteOrVoidInvoice,
      addQuickCustomer,
      upsertCustomer,
      deleteCustomer,
      upsertSalesRep,
      deleteSalesRep,
      upsertCommissionScheme,
      deleteCommissionScheme,
      addExpense,
      deleteExpense,
      addExpenseCategory,
      deleteExpenseCategory,
      addAccountingVoucher,
      reverseAccountingVoucher,
      deleteAccountingVoucher,
      collectInvoice,
      createInstallmentPlan,
      createStandaloneInstallmentInvoice,
      collectInstallmentPayment,
      collectBulkInstallmentPayments,
      updateInstallmentSchedule,
      updateInstallmentInvoice,
      cancelInstallmentPlan,
      upsertProduct,
      importProductsBulk,
      deleteProduct,
      deleteVariantSafely,
      upsertCategory,
      upsertCategoriesBulk,
      deleteCategory,
      upsertUnit,
      deleteUnit,
      upsertBranch,
      deleteBranch,
      upsertWarehouse,
      deleteWarehouse,
      addPurchase,
      updatePurchase,
      deletePurchase,
      addWarehouseInvoice,
      deleteWarehouseInvoice,
      upsertSupplier,
      deleteSupplier,
      upsertUser,
      deleteUser,
      upsertLabelTemplate,
      setDefaultLabelTemplate,
      deleteLabelTemplate,
      logPrintJob,
      markNotificationRead,
      markAllNotificationsRead,
      deleteNotification,
      clearReadNotifications,
      togglePushRule,
      triggerNotification,
      revokePushSubscription,
      createApiKey,
      revokeApiKey,
      addWebhook,
      updateTenantSettings,
      updatePaymentMethods,
      createNewTenant,
      resetTenantData,
      resolveConflict,
      refreshAllTenants,
      storeSettings,
      storeSlides,
      storeOffers,
      storeCoupons,
      storeDeliveryZones,
      storeDrivers,
      driverSettlements,
      storeCustomers,
      storeOrders,
      updateStoreSettings,
      upsertStoreSlide,
      deleteStoreSlide,
      upsertStoreOffer,
      deleteStoreOffer,
      upsertStoreCoupon,
      deleteStoreCoupon,
      upsertStoreDeliveryZone,
      importStoreDeliveryZonesBulk,
      deleteStoreDeliveryZone,
      upsertStoreDriver,
      deleteStoreDriver,
      updateStoreOrderStatus,
      acceptAndCompleteOnlineOrder,
      markOnlineOrderPaid,
      settleDriverCustody,
      unacceptedNewStoreOrdersCount,
      getAuthHeaders,
    ]
  );

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
};

export function usePos() {
  const ctx = useContext(PosContext);
  if (!ctx) throw new Error('usePos must be used within PosProvider');
  return ctx;
}

export function exportCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  void exportStyledExcelFromLegacyCsv(filename, headers, rows);
}
