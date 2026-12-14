import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { INITIAL_SEED } from '../data/seedData';
import { cacheTenantBundleOffline, getOrCreateDeviceId, offlineDb } from '../db/dexieDb';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { DEFAULT_ROLE_TEMPLATES, hasPermission } from '../services/permissions';
import { enqueueOfflineOperation, getPendingSyncItems, processSyncQueue } from '../services/syncEngine';
import {
  AccountingVoucher,
  ApiKeyRecord,
  AppNotification,
  AuditLog,
  Branch,
  Category,
  ConflictRecord,
  Customer,
  Expense,
  Invoice,
  LabelTemplate,
  NotificationEventType,
  PaymentMethod,
  PermissionKey,
  PrintJob,
  Product,
  PurchaseInvoice,
  PushRule,
  PushSubscriptionRecord,
  RoleTemplate,
  Shift,
  Supplier,
  SyncQueueItem,
  Tenant,
  Unit,
  User,
  WarehouseInvoice,
  WebhookRecord,
} from '../types/pos';

export type NavTab =
  | 'dashboard'
  | 'pos'
  | 'catalog'
  | 'invoices'
  | 'purchases'
  | 'suppliers'
  | 'warehouse'
  | 'warehouse_report'
  | 'accounting'
  | 'accounting_report'
  | 'expenses'
  | 'reports'
  | 'sales_report'
  | 'inventory_report'
  | 'labels'
  | 'notifications'
  | 'api'
  | 'super_admin'
  | 'users'
  | 'settings'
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
  toggleDarkMode: () => void;
  tenants: Tenant[];
  currentTenant: Tenant;
  switchTenant: (tenantId: string) => void;
  branches: Branch[];
  currentBranch: Branch;
  switchBranch: (branchId: string) => void;
  users: User[];
  currentUser: User;
  switchUser: (userId: string) => void;
  isLoggedIn: boolean;
  login: (userId: string) => void;
  logout: () => void;
  isSuperAdmin: boolean;
  isBranchManager: boolean;
  canAccessShift: (shift: Shift) => boolean;
  canAccessRecord: (record: { userId?: string; branchId?: string }) => boolean;
  roleTemplates: RoleTemplate[];
  addRoleTemplate: (name: string, description: string, permissions: PermissionKey[]) => void;
  updateRoleTemplate: (id: string, name: string, description: string, permissions: PermissionKey[]) => void;
  deleteRoleTemplate: (id: string) => void;
  can: (permission: PermissionKey) => boolean;

  categories: Category[];
  units: Unit[];
  products: Product[];
  paymentMethods: PaymentMethod[];
  customers: Customer[];
  shifts: Shift[];
  invoices: Invoice[];
  suppliers: Supplier[];
  purchases: PurchaseInvoice[];
  warehouseInvoices: WarehouseInvoice[];
  expenses: Expense[];
  accountingVouchers: AccountingVoucher[];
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
  syncNow: () => Promise<void>;
  deviceId: string;
  swUpdateAvailable: boolean;
  applySwUpdate: () => void;
  pushPermission: NotificationPermission | 'unsupported';
  requestPushPermission: () => Promise<void>;

  toasts: ToastMessage[];
  notifyToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;

  formatMoney: (val: number) => string;
  openShift: (openingCash: number) => Promise<Shift | null>;
  closeShift: (shiftId: string, closingCash: number) => Promise<boolean>;
  completeInvoice: (invoice: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt'>) => Promise<Invoice | null>;
  holdInvoice: (invoice: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt' | 'status'>) => void;
  resumeHeldInvoice: (invoiceId: string) => Invoice | null;
  deleteOrVoidInvoice: (invoiceId: string) => void;
  addQuickCustomer: (name: string, phone: string) => Customer;
  upsertCustomer: (customer: Customer) => void;
  deleteCustomer: (customerId: string) => void;
  addExpense: (category: string, description: string, amount: number, shiftId: string) => boolean;
  deleteExpense: (expenseId: string) => void;
  addExpenseCategory: (name: string) => boolean;
  deleteExpenseCategory: (name: string) => void;
  addAccountingVoucher: (
    voucher: Omit<AccountingVoucher, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'>
  ) => AccountingVoucher | null;
  deleteAccountingVoucher: (voucherId: string) => void;
  upsertProduct: (product: Product) => void;
  deleteProduct: (productId: string) => void;
  deleteVariantSafely: (productId: string, variantId: string) => void;
  upsertCategory: (cat: Category) => void;
  deleteCategory: (catId: string) => void;
  upsertUnit: (unit: Unit) => void;
  deleteUnit: (unitId: string) => void;
  upsertBranch: (branch: Branch) => void;
  deleteBranch: (branchId: string) => void;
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
  upsertLabelTemplate: (tpl: LabelTemplate) => void;
  deleteLabelTemplate: (tplId: string) => void;
  logPrintJob: (job: Omit<PrintJob, 'id' | 'tenantId' | 'createdAt'>) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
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
  refreshAllTenants: () => Promise<void>;
}

const PosContext = createContext<PosContextValue | null>(null);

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
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('mizan_dark') === '1');
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const { isOnline } = useOnlineStatus(simulatedOffline);
  const [isSyncing, setIsSyncing] = useState(false);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const [deviceId] = useState(() => getOrCreateDeviceId());

  const [tenants, setTenants] = useState<Tenant[]>(INITIAL_SEED.tenants);
  const [currentTenantId, setCurrentTenantId] = useState<string>(INITIAL_SEED.tenants[0].id);
  const [branches, setBranches] = useState<Branch[]>(INITIAL_SEED.branches);
  const [currentBranchId, setCurrentBranchId] = useState<string>(INITIAL_SEED.branches[0].id);
  const [users, setUsers] = useState<User[]>(INITIAL_SEED.users);
  const [currentUserId, setCurrentUserId] = useState<string>(
    () => localStorage.getItem('mizan_current_user_id') || INITIAL_SEED.users[0].id
  );
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => localStorage.getItem('mizan_logged_in') !== '0');
  const sessionIdRef = useRef<string>(localStorage.getItem('mizan_session_id') || '');
  const sessionRegisteredRef = useRef<boolean>(false);
  const [roleTemplates, setRoleTemplates] = useState<RoleTemplate[]>(DEFAULT_ROLE_TEMPLATES);

  const [categories, setCategories] = useState<Category[]>(INITIAL_SEED.categories);
  const [units, setUnits] = useState<Unit[]>(INITIAL_SEED.units);
  const [products, setProducts] = useState<Product[]>(INITIAL_SEED.products);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(INITIAL_SEED.paymentMethods);
  const [customers, setCustomers] = useState<Customer[]>(INITIAL_SEED.customers);
  const [shifts, setShifts] = useState<Shift[]>(INITIAL_SEED.shifts);
  const [invoices, setInvoices] = useState<Invoice[]>(INITIAL_SEED.invoices);
  const [suppliers, setSuppliers] = useState<Supplier[]>(INITIAL_SEED.suppliers);
  const [purchases, setPurchases] = useState<PurchaseInvoice[]>(INITIAL_SEED.purchases);
  const [warehouseInvoices, setWarehouseInvoices] = useState<WarehouseInvoice[]>(INITIAL_SEED.warehouseInvoices);
  const [expenses, setExpenses] = useState<Expense[]>(INITIAL_SEED.expenses);
  const [accountingVouchers, setAccountingVouchers] = useState<AccountingVoucher[]>(INITIAL_SEED.accountingVouchers);
  const [labelTemplates, setLabelTemplates] = useState<LabelTemplate[]>(INITIAL_SEED.labelTemplates);
  const [printJobs, setPrintJobs] = useState<PrintJob[]>(INITIAL_SEED.printJobs);
  const [pushRules, setPushRules] = useState<PushRule[]>(INITIAL_SEED.pushRules);
  const [pushSubscriptions, setPushSubscriptions] = useState<PushSubscriptionRecord[]>(INITIAL_SEED.pushSubscriptions);
  const [notifications, setNotifications] = useState<AppNotification[]>(INITIAL_SEED.notifications);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>(INITIAL_SEED.apiKeys);
  const [webhooks, setWebhooks] = useState<WebhookRecord[]>(INITIAL_SEED.webhooks);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(INITIAL_SEED.auditLogs);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [syncQueueItems, setSyncQueueItems] = useState<SyncQueueItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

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

  // Listen for Service Worker updates if registered
  useEffect(() => {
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
  }, []);

  const applySwUpdate = useCallback(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        reg?.waiting?.postMessage({ type: 'SKIP_WAITING' });
        window.location.reload();
      });
    }
  }, []);

  const refreshSyncQueue = useCallback(async (tenantId: string) => {
    const list = await getPendingSyncItems(tenantId);
    setSyncQueueItems(list);
  }, []);

  const refreshAllTenants = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/tenants');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.data)) setTenants(json.data);
      }
    } catch {
      // ignore offline
    }
  }, []);

  // Hydrate tenant from server or IndexedDB fallback
  const hydrateTenant = useCallback(async (tenantId: string) => {
    await refreshSyncQueue(tenantId);
    if (!simulatedOffline && navigator.onLine) {
      try {
        const res = await fetch(`/api/v1/bootstrap?tenantId=${encodeURIComponent(tenantId)}`, {
          headers: { 'X-Tenant-ID': tenantId },
        });
        if (res.ok) {
          const json = await res.json();
          const d = json.data;
          if (d.tenant) {
            setTenants((prev) => prev.map((t) => (t.id === d.tenant.id ? d.tenant : t)));
          }
          setBranches(d.branches || []);
          setUsers(d.users || []);
          setCategories(d.categories || []);
          setUnits(d.units || []);
          setProducts(d.products || []);
          setPaymentMethods(d.paymentMethods || []);
          setCustomers(d.customers || []);
          setShifts(d.shifts || []);
          setInvoices(d.invoices || []);
          setSuppliers(d.suppliers || []);
          setPurchases(d.purchases || []);
          setWarehouseInvoices(d.warehouseInvoices || []);
          setExpenses(d.expenses || []);
          setAccountingVouchers(d.accountingVouchers || []);
          setLabelTemplates(d.labelTemplates || []);
          setPrintJobs(d.printJobs || []);
          if (d.pushRules) setPushRules(d.pushRules);
          setPushSubscriptions(d.pushSubscriptions || []);
          setNotifications(d.notifications || []);
          setApiKeys(d.apiKeys || []);
          setWebhooks(d.webhooks || []);
          setAuditLogs(d.auditLogs || []);
          setConflicts(d.conflicts || []);

          if (d.branches?.length) {
            setCurrentBranchId((prev) => (d.branches.some((b: Branch) => b.id === prev) ? prev : d.branches[0].id));
          }
          if (d.users?.length) {
            setCurrentUserId((prev) => {
              const saved = localStorage.getItem('mizan_current_user_id') || prev;
              return d.users.some((u: User) => u.id === saved) ? saved : d.users[0].id;
            });
          }

          await cacheTenantBundleOffline({
            tenantId,
            products: d.products || [],
            categories: d.categories || [],
            units: d.units || [],
            branches: d.branches || [],
            paymentMethods: d.paymentMethods || [],
            customers: d.customers || [],
            shifts: d.shifts || [],
            invoices: d.invoices || [],
            labelTemplates: d.labelTemplates || [],
            notifications: d.notifications || [],
          });
          return;
        }
      } catch {
        // Fallback to Dexie IndexedDB below
      }
    }

    // Offline fallback from IndexedDB
    const [p, c, u, b, pm, cu, sh, inv, tpl, ntf] = await Promise.all([
      offlineDb.products.where('tenantId').equals(tenantId).toArray(),
      offlineDb.categories.where('tenantId').equals(tenantId).toArray(),
      offlineDb.units.where('tenantId').equals(tenantId).toArray(),
      offlineDb.branches.where('tenantId').equals(tenantId).toArray(),
      offlineDb.paymentMethods.where('tenantId').equals(tenantId).toArray(),
      offlineDb.customers.where('tenantId').equals(tenantId).toArray(),
      offlineDb.shifts.where('tenantId').equals(tenantId).toArray(),
      offlineDb.invoices.where('tenantId').equals(tenantId).toArray(),
      offlineDb.labelTemplates.where('tenantId').equals(tenantId).toArray(),
      offlineDb.notifications.where('tenantId').equals(tenantId).toArray(),
    ]);
    if (p.length) setProducts(p);
    if (c.length) setCategories(c);
    if (u.length) setUnits(u);
    if (b.length) {
      setBranches(b);
      setCurrentBranchId(b[0].id);
    }
    if (pm.length) setPaymentMethods(pm);
    if (cu.length) setCustomers(cu);
    if (sh.length) setShifts(sh);
    if (inv.length) setInvoices(inv);
    if (tpl.length) setLabelTemplates(tpl);
    if (ntf.length) setNotifications(ntf);
  }, [refreshSyncQueue, simulatedOffline]);

  useEffect(() => {
    refreshAllTenants();
    hydrateTenant(currentTenantId);
  }, [currentTenantId, hydrateTenant, refreshAllTenants]);

  const currentTenant = useMemo(
    () => tenants.find((t) => t.id === currentTenantId) || tenants[0],
    [tenants, currentTenantId]
  );

  const currentUser = useMemo(
    () => users.find((u) => u.id === currentUserId) || users[0] || INITIAL_SEED.users[0],
    [users, currentUserId]
  );

  const currentBranch = useMemo(() => {
    if (currentUser.branchId !== 'all') {
      const assigned = branches.find((b) => b.id === currentUser.branchId);
      if (assigned) return assigned;
    }
    return branches.find((b) => b.id === currentBranchId) || branches[0] || INITIAL_SEED.branches[0];
  }, [branches, currentBranchId, currentUser.branchId]);

  const isSuperAdmin = currentUser.role === 'super_admin';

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
    () => !isSuperAdmin && (currentUser.role === 'branch_manager' || currentUser.role === 'tenant_admin' || can('shift.view_all')),
    [can, currentUser.role, isSuperAdmin]
  );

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
    (record: { userId?: string; branchId?: string }) => {
      if (isSuperAdmin) return true;
      if (isBranchManager) {
        return !record.branchId || record.branchId === currentBranch.id;
      }
      if (record.branchId && record.branchId !== currentBranch.id) return false;
      return record.userId === currentUser.id;
    },
    [currentBranch.id, currentUser.id, isBranchManager, isSuperAdmin]
  );

  const forceRemoteLogout = useCallback(
    (activeDeviceLabel?: string) => {
      sessionRegisteredRef.current = false;
      sessionIdRef.current = '';
      localStorage.removeItem('mizan_session_id');
      localStorage.setItem('mizan_logged_in', '0');
      setIsLoggedIn(false);
      notifyToast(
        'warning',
        `تم تسجيل الدخول بحسابك من جهاز آخر${activeDeviceLabel ? ` (${activeDeviceLabel})` : ''}، لذا تم تسجيل خروجك تلقائياً.`
      );
    },
    [notifyToast]
  );

  const registerServerSession = useCallback(
    async (userId: string) => {
      const sid = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      sessionIdRef.current = sid;
      sessionRegisteredRef.current = false;
      localStorage.setItem('mizan_session_id', sid);
      localStorage.setItem('mizan_current_user_id', userId);
      localStorage.setItem('mizan_active_user_session', JSON.stringify({ userId, sessionId: sid, ts: Date.now() }));

      if (!isOnline) {
        sessionRegisteredRef.current = true;
        return;
      }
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
        await fetch('/api/v1/auth/login-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            sessionId: sid,
            deviceId,
            deviceLabel: `${browserHint} · ${deviceId}`,
          }),
        });
      } catch {
        // Offline safe
      } finally {
        sessionRegisteredRef.current = true;
      }
    },
    [deviceId, isOnline]
  );

  // Register initial session once when already logged in on browser without a sessionId
  useEffect(() => {
    if (!isLoggedIn || !currentUserId) return;
    if (!sessionIdRef.current) {
      registerServerSession(currentUserId);
      return;
    }
    if (!sessionRegisteredRef.current && isOnline) {
      fetch(`/api/v1/auth/session-status?userId=${encodeURIComponent(currentUserId)}&sessionId=${encodeURIComponent(sessionIdRef.current)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!json) {
            sessionRegisteredRef.current = true;
            return;
          }
          if (!json.valid) {
            if (json.reason === 'replaced_by_other_device') {
              forceRemoteLogout(json.activeDeviceLabel);
            } else {
              // Server restarted or session cleared — re-register this active device cleanly
              registerServerSession(currentUserId);
            }
          } else {
            sessionRegisteredRef.current = true;
          }
        })
        .catch(() => {
          sessionRegisteredRef.current = true;
        });
    }
  }, [currentUserId, forceRemoteLogout, isLoggedIn, isOnline, registerServerSession]);

  // Continuous single-session heartbeat + instant storage/focus check to kick out superseded sessions
  useEffect(() => {
    if (!isLoggedIn || !currentUserId) return;

    const checkSession = async () => {
      if (!isOnline || !sessionIdRef.current || !sessionRegisteredRef.current) return;
      try {
        const res = await fetch(
          `/api/v1/auth/session-status?userId=${encodeURIComponent(currentUserId)}&sessionId=${encodeURIComponent(sessionIdRef.current)}`
        );
        if (!res.ok) return;
        const json = await res.json();
        if (json && json.valid === false) {
          forceRemoteLogout(json.activeDeviceLabel);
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

    const timer = window.setInterval(checkSession, 2500);
    window.addEventListener('focus', checkSession);
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', checkSession);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUserId, forceRemoteLogout, isLoggedIn, isOnline]);

  const login = useCallback(
    (userId: string) => {
      setCurrentUserId(userId);
      const found = users.find((u) => u.id === userId);
      if (found && found.branchId !== 'all') {
        setCurrentBranchId(found.branchId);
      }
      setIsLoggedIn(true);
      localStorage.setItem('mizan_logged_in', '1');
      localStorage.setItem('mizan_current_user_id', userId);
      registerServerSession(userId);
    },
    [registerServerSession, users]
  );

  const logout = useCallback(() => {
    const uid = currentUserId;
    const sid = sessionIdRef.current;
    sessionRegisteredRef.current = false;
    sessionIdRef.current = '';
    localStorage.removeItem('mizan_session_id');
    localStorage.setItem('mizan_logged_in', '0');
    setIsLoggedIn(false);
    if (uid && sid && isOnline) {
      fetch('/api/v1/auth/logout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: uid, sessionId: sid }),
      }).catch(() => {});
    }
  }, [currentUserId, isOnline]);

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

  const persistSnapshotToServer = useCallback(
    async (partial: Record<string, unknown>) => {
      if (!isOnline) return;
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Tenant-ID': currentTenant.id,
        };
        if (sessionRegisteredRef.current && currentUserId && sessionIdRef.current) {
          headers['X-User-ID'] = currentUserId;
          headers['X-Session-ID'] = sessionIdRef.current;
        }
        const res = await fetch('/api/v1/tenant-state', {
          method: 'PUT',
          headers,
          body: JSON.stringify(partial),
        });
        if (res.status === 401) {
          const errJson = await res.json().catch(() => ({}));
          if (errJson?.code === 'SESSION_REPLACED') {
            forceRemoteLogout(errJson.activeDeviceLabel);
          }
        }
      } catch {
        // Offline safe
      }
    },
    [currentTenant.id, currentUserId, forceRemoteLogout, isOnline]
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

  const syncNow = useCallback(async () => {
    if (!isOnline) {
      notifyToast('warning', 'الاتصال غير متاح حالياً — ستتم المزامنة تلقائياً فور عودة الإنترنت.');
      return;
    }
    setIsSyncing(true);
    const res = await processSyncQueue(currentTenant.id);
    await refreshSyncQueue(currentTenant.id);
    if (res.conflicts.length > 0) {
      setConflicts(res.conflicts);
      notifyToast('warning', `تم رصد ${res.conflicts.length} تعارض أثناء المزامنة (الخادم هو المصدر النهائي).`);
    }
    if (res.errorMessage) {
      notifyToast('error', res.errorMessage);
      triggerNotification('sync.failed', 'فشل مزامنة العمليات', res.errorMessage, 'dashboard');
    } else if (res.syncedCount > 0) {
      notifyToast('success', `تمت مزامنة ${res.syncedCount} عملية معلّقة مع الخادم بنجاح.`);
      await hydrateTenant(currentTenant.id);
    }
    setIsSyncing(false);
  }, [currentTenant.id, hydrateTenant, isOnline, notifyToast, refreshSyncQueue, triggerNotification]);

  // Auto-sync when connectivity returns
  useEffect(() => {
    if (isOnline && syncQueueItems.length > 0 && !isSyncing) {
      syncNow();
    }
  }, [isOnline, syncQueueItems.length, isSyncing, syncNow]);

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
    setCurrentTenantId(tenantId);
    notifyToast('info', 'تم تبديل سياق الشركة بنجاح مع عزل البيانات.');
  }, [notifyToast]);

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
        setCurrentUserId(found.id);
        if (found.branchId !== 'all') {
          setCurrentBranchId(found.branchId);
        }
        registerServerSession(found.id);
        notifyToast('info', `تم تسجيل الدخول كـ ${found.name}`);
      }
    },
    [currentBranch.id, isBranchManager, isSuperAdmin, notifyToast, registerServerSession, users]
  );

  const openShift = useCallback(
    async (openingCash: number): Promise<Shift | null> => {
      if (!can('shift.open')) {
        notifyToast('error', 'ليس لديك صلاحية فتح وردية.');
        return null;
      }
      if (openingCash < 0 || Number.isNaN(openingCash)) {
        notifyToast('error', 'رصيد الصندوق الافتتاحي يجب أن يكون صفراً أو أكبر.');
        return null;
      }
      const alreadyOpen = shifts.find(
        (s) => s.branchId === currentBranch.id && s.status === 'open' && s.userId === currentUser.id
      );
      if (alreadyOpen) {
        notifyToast('warning', 'لديك وردية مفتوحة بالفعل في هذا الفرع.');
        return alreadyOpen;
      }

      const newShift: Shift = {
        id: `shf_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        branchId: currentBranch.id,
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
        notifyToast('success', `تم فتح الوردية في ${currentBranch.name} برصيد ${formatMoney(openingCash)}.`);
      }

      triggerNotification(
        'shift.opened',
        'فتح وردية جديدة',
        `فتح ${currentUser.name} وردية في ${currentBranch.name} برصيد ${formatMoney(openingCash)}`,
        'dashboard'
      );
      return newShift;
    },
    [can, currentBranch.id, currentBranch.name, currentTenant.id, currentUser.id, currentUser.name, deviceId, formatMoney, isOnline, notifyToast, persistSnapshotToServer, refreshSyncQueue, shifts, triggerNotification]
  );

  const closeShift = useCallback(
    async (shiftId: string, closingCash: number): Promise<boolean> => {
      if (!can('shift.close')) {
        notifyToast('error', 'ليس لديك صلاحية إغلاق الوردية.');
        return false;
      }
      const target = shifts.find((s) => s.id === shiftId);
      if (!target) return false;
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك بإغلاق وردية مستخدم آخر.');
        return false;
      }
      if (target.status === 'closed') {
        notifyToast('error', 'لا يمكن تعديل وردية مغلقة إطلاقاً.');
        return false;
      }

      const closedShift: Shift = {
        ...target,
        status: 'closed',
        closingCash,
        closedAt: new Date().toISOString(),
        events: [
          ...target.events,
          {
            id: `ev_${Date.now()}`,
            type: 'closed',
            description: `إغلاق الوردية بمبلغ فعلي ${formatMoney(closingCash)} (المتوقع ${formatMoney(target.expectedCash)})`,
            amount: closingCash,
            createdAt: new Date().toISOString(),
          },
        ],
      };

      const nextShifts = shifts.map((s) => (s.id === shiftId ? closedShift : s));
      setShifts(nextShifts);
      await offlineDb.shifts.put(closedShift);
      await persistSnapshotToServer({ shifts: nextShifts });

      const diff = closingCash - target.expectedCash;
      notifyToast('success', `تم إغلاق الوردية نهائياً. الفارق: ${formatMoney(diff)}`);
      triggerNotification(
        'shift.closed',
        'إغلاق وردية',
        `أغلق ${target.userName} الوردية بمبيعات ${formatMoney(target.totalSales)} وفارق ${formatMoney(diff)}`,
        'invoices'
      );
      return true;
    },
    [can, currentBranch.id, currentUser.id, formatMoney, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer, shifts, triggerNotification]
  );

  const completeInvoice = useCallback(
    async (
      draft: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt'>
    ): Promise<Invoice | null> => {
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
      const targetShift = shifts.find((s) => s.id === draft.shiftId);
      if (!targetShift || targetShift.status === 'closed') {
        notifyToast('error', 'لا يمكن إصدار فاتورة بدون وردية مفتوحة صالحة.');
        return null;
      }
      if (!isSuperAdmin && targetShift.userId !== currentUser.id) {
        notifyToast('error', 'لا يمكن إصدار فاتورة على وردية مستخدم آخر.');
        return null;
      }

      const allowNegative = Boolean(currentTenant.settings.allowNegativeStock);
      if (draft.type === 'sale' && !allowNegative) {
        for (const item of draft.items) {
          const prod = products.find((p) => p.id === item.productId);
          const v = prod?.variants.find((vr) => vr.id === item.variantId);
          const available = v?.stockByBranch[draft.branchId] ?? 0;
          const requestedQty = draft.items
            .filter((it) => it.productId === item.productId && it.variantId === item.variantId)
            .reduce((s, it) => s + it.qty, 0);
          if (requestedQty > available + 0.0001) {
            notifyToast(
              'error',
              `الكمية المطلوبة من "${item.productName} (${item.variantName})" تتجاوز المتوفر (${available}). يمكنك تفعيل البيع بالسالب من الإعدادات.`
            );
            return null;
          }
        }
      }

      const uuid = uuidv4();
      const createdAt = new Date().toISOString();
      const fullInvoice: Invoice = {
        ...draft,
        id: `inv_${Date.now().toString(36)}`,
        uuid,
        tenantId: currentTenant.id,
        deviceId,
        createdOffline: !isOnline,
        syncStatus: isOnline ? 'synced' : 'pending',
        createdAt,
      };

      // Update inventory locally & check low/negative stock
      const nextProducts = products.map((prod) => {
        const matchingItems = fullInvoice.items.filter((it) => it.productId === prod.id);
        if (!matchingItems.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const qtyTotal = matchingItems
              .filter((it) => it.variantId === v.id)
              .reduce((s, it) => s + it.qty, 0);
            if (!qtyTotal) return v;
            const currentQty = v.stockByBranch[fullInvoice.branchId] ?? 0;
            const delta = fullInvoice.type === 'return' ? qtyTotal : -qtyTotal;
            const rawNext = Number((currentQty + delta).toFixed(3));
            const nextQty = fullInvoice.type === 'sale' && !allowNegative ? Math.max(0, rawNext) : rawNext;
            if (nextQty <= v.lowStockThreshold) {
              triggerNotification(
                'stock.low',
                nextQty < 0 ? 'تنبيه رصيد سالب (بيع بالسالب)' : 'منتج قارب على النفاد',
                `${prod.name} (${v.name}) أصبح ${nextQty} في ${currentBranch.name}`,
                'inventory_report'
              );
            }
            return {
              ...v,
              stockByBranch: { ...v.stockByBranch, [fullInvoice.branchId]: nextQty },
            };
          }),
        };
      });

      const cashPaid = fullInvoice.payments
        .filter((p) => paymentMethods.find((m) => m.id === p.paymentMethodId)?.type === 'cash')
        .reduce((sum, p) => sum + p.amount, 0);

      const nextShifts = shifts.map((s) => {
        if (s.id !== targetShift.id) return s;
        const isRet = fullInvoice.type === 'return';
        return {
          ...s,
          totalSales: isRet ? s.totalSales : s.totalSales + fullInvoice.netTotal,
          totalReturns: isRet ? s.totalReturns + fullInvoice.netTotal : s.totalReturns,
          expectedCash: isRet ? s.expectedCash - cashPaid : s.expectedCash + cashPaid,
          invoiceCount: s.invoiceCount + 1,
          events: [
            ...s.events,
            {
              id: `ev_${Date.now()}`,
              type: isRet ? ('return' as const) : ('sale' as const),
              description: `${isRet ? 'مرتجع' : 'فاتورة'} ${fullInvoice.invoiceNumber}`,
              amount: isRet ? -fullInvoice.netTotal : fullInvoice.netTotal,
              createdAt,
            },
          ],
        };
      });

      const nextInvoices = [fullInvoice, ...invoices.filter((x) => x.id !== draft.parentInvoiceId || draft.type === 'return')];
      setProducts(nextProducts);
      setShifts(nextShifts);
      setInvoices(nextInvoices);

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
        try {
          await fetch('/api/v1/sales', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Tenant-ID': currentTenant.id,
              'Idempotency-Key': uuid,
            },
            body: JSON.stringify(fullInvoice),
          });
          await persistSnapshotToServer({ products: nextProducts, shifts: nextShifts, invoices: nextInvoices });
          notifyToast('success', `تم إكمال الفاتورة ${fullInvoice.invoiceNumber} بنجاح.`);
        } catch {
          await enqueueOfflineOperation({
            uuid,
            tenantId: currentTenant.id,
            entityType: 'invoice',
            payload: fullInvoice,
            deviceId,
            createdAt,
          });
          await refreshSyncQueue(currentTenant.id);
        }
      }
      return fullInvoice;
    },
    [can, currentBranch.name, currentTenant.id, currentUser.id, currentUser.name, deviceId, formatMoney, invoices, isOnline, isSuperAdmin, notifyToast, paymentMethods, persistSnapshotToServer, products, refreshSyncQueue, shifts, triggerNotification]
  );

  const holdInvoice = useCallback(
    (draft: Omit<Invoice, 'id' | 'uuid' | 'tenantId' | 'deviceId' | 'createdOffline' | 'syncStatus' | 'createdAt' | 'status'>) => {
      if (!can('pos.hold')) {
        notifyToast('error', 'ليس لديك صلاحية تعليق الفواتير.');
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
    [can, currentTenant.id, deviceId, invoices, isOnline, notifyToast, persistSnapshotToServer]
  );

  const resumeHeldInvoice = useCallback(
    (invoiceId: string): Invoice | null => {
      if (!can('pos.hold')) {
        notifyToast('error', 'ليس لديك صلاحية استرجاع الفواتير المعلقة.');
        return null;
      }
      const target = invoices.find((i) => i.id === invoiceId && i.status === 'held');
      if (!target) return null;
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك باسترجاع فاتورة معلقة لمستخدم آخر.');
        return null;
      }
      const next = invoices.filter((i) => i.id !== invoiceId);
      setInvoices(next);
      offlineDb.invoices.delete(invoiceId).catch(() => {});
      persistSnapshotToServer({ invoices: next });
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
      if (!isSuperAdmin && target.userId !== currentUser.id && !(isBranchManager && target.branchId === currentBranch.id)) {
        notifyToast('error', 'غير مصرح لك بإلغاء فاتورة لمستخدم آخر.');
        return;
      }
      const targetShift = shifts.find((s) => s.id === target.shiftId);
      if (targetShift && targetShift.status === 'closed') {
        notifyToast('error', 'لا يمكن حذف فاتورة تابعة لوردية مغلقة.');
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
              const cur = v.stockByBranch[target.branchId] ?? 0;
              const reverseDelta = target.type === 'return' ? -qtyTotal : qtyTotal;
              const rawReversed = Number((cur + reverseDelta).toFixed(3));
              const nextQty = currentTenant.settings.allowNegativeStock ? rawReversed : Math.max(0, rawReversed);
              return {
                ...v,
                stockByBranch: {
                  ...v.stockByBranch,
                  [target.branchId]: nextQty,
                },
              };
            }),
          };
        });

        const cashPaid = target.payments
          .filter((p) => paymentMethods.find((m) => m.id === p.paymentMethodId)?.type === 'cash')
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

        setProducts(nextProducts);
        setShifts(nextShifts);
        offlineDb.products.bulkPut(nextProducts).catch(() => {});
        const updatedShift = nextShifts.find((s) => s.id === target.shiftId);
        if (updatedShift) offlineDb.shifts.put(updatedShift).catch(() => {});
      }

      setInvoices(nextInvoices);
      const voided = nextInvoices.find((i) => i.id === invoiceId);
      if (voided) offlineDb.invoices.put(voided).catch(() => {});
      persistSnapshotToServer({ invoices: nextInvoices, products: nextProducts, shifts: nextShifts });
      notifyToast('info', `تم إلغاء الفاتورة ${target.invoiceNumber} وعكس أثرها المالي والمخزني.`);
    },
    [can, currentBranch.id, currentUser.id, invoices, isBranchManager, isSuperAdmin, notifyToast, paymentMethods, persistSnapshotToServer, products, shifts]
  );

  const addQuickCustomer = useCallback(
    (name: string, phone: string): Customer => {
      const c: Customer = {
        id: `cus_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        name,
        phone,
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
    [currentTenant.id, customers, notifyToast, persistSnapshotToServer]
  );

  const upsertCustomer = useCallback(
    (customer: Customer) => {
      const exists = customers.some((c) => c.id === customer.id);
      const next = exists ? customers.map((c) => (c.id === customer.id ? customer : c)) : [customer, ...customers];
      setCustomers(next);
      offlineDb.customers.put(customer).catch(() => {});
      persistSnapshotToServer({ customers: next });
      notifyToast('success', exists ? 'تم تحديث بيانات العميل.' : 'تمت إضافة العميل بنجاح.');
    },
    [customers, notifyToast, persistSnapshotToServer]
  );

  const deleteCustomer = useCallback(
    (customerId: string) => {
      const next = customers.filter((c) => c.id !== customerId);
      setCustomers(next);
      offlineDb.customers.delete(customerId).catch(() => {});
      persistSnapshotToServer({ customers: next });
      notifyToast('info', 'تم حذف العميل.');
    },
    [customers, notifyToast, persistSnapshotToServer]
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
              totalExpenses: s.totalExpenses + amount,
              expectedCash: s.expectedCash - amount,
              events: [
                ...s.events,
                {
                  id: `ev_${Date.now()}`,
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
      persistSnapshotToServer({ expenses: nextExpenses, shifts: nextShifts });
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
    [can, currentBranch.id, currentTenant.id, currentTenant.settings.expenseAlertThreshold, currentUser.id, currentUser.name, expenses, formatMoney, isBranchManager, isSuperAdmin, notifyToast, persistSnapshotToServer, shifts, triggerNotification]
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
          totalExpenses: Math.max(0, s.totalExpenses - target.amount),
          expectedCash: s.expectedCash + target.amount,
          events: nextEvents,
        };
      });
      setExpenses(nextExpenses);
      setShifts(nextShifts);
      const updatedShift = nextShifts.find((s) => s.id === target.shiftId);
      if (updatedShift) {
        offlineDb.shifts.put(updatedShift).catch(() => {});
      }
      persistSnapshotToServer({ expenses: nextExpenses, shifts: nextShifts });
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
      draft: Omit<AccountingVoucher, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'>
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
      if (draft.amount <= 0 || Number.isNaN(draft.amount)) {
        notifyToast('error', 'يرجى إدخال مبلغ صحيح أكبر من الصفر.');
        return null;
      }

      const full: AccountingVoucher = {
        ...draft,
        id: `acc_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: new Date().toISOString(),
      };
      const next = [full, ...accountingVouchers];
      setAccountingVouchers(next);
      persistSnapshotToServer({ accountingVouchers: next });
      const label = full.type === 'receipt' ? 'سند القبض' : full.type === 'payment' ? 'سند الصرف' : 'سند اليومية';
      notifyToast('success', `تم اعتماد ${label} (${full.voucherNumber}) بقيمة ${formatMoney(full.amount)}.`);
      return full;
    },
    [accountingVouchers, can, currentBranch.id, currentTenant.id, currentUser.id, currentUser.name, formatMoney, isSuperAdmin, notifyToast, persistSnapshotToServer]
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
      const next = accountingVouchers.filter((v) => v.id !== voucherId);
      setAccountingVouchers(next);
      persistSnapshotToServer({ accountingVouchers: next });
      notifyToast('info', `تم إلغاء السند ${target.voucherNumber} وعكس أثره المحاسبي.`);
    },
    [accountingVouchers, can, canAccessRecord, notifyToast, persistSnapshotToServer]
  );

  const upsertProduct = useCallback(
    (product: Product) => {
      const exists = products.some((p) => p.id === product.id);
      const next = exists ? products.map((p) => (p.id === product.id ? product : p)) : [product, ...products];
      setProducts(next);
      offlineDb.products.put(product).catch(() => {});
      persistSnapshotToServer({ products: next });
      notifyToast('success', exists ? 'تم تحديث بيانات المنتج والتباينات.' : 'تمت إضافة المنتج بنجاح.');
    },
    [notifyToast, persistSnapshotToServer, products]
  );

  const deleteProduct = useCallback(
    (productId: string) => {
      const next = products.filter((p) => p.id !== productId);
      setProducts(next);
      offlineDb.products.delete(productId).catch(() => {});
      persistSnapshotToServer({ products: next });
      notifyToast('info', 'تم حذف المنتج.');
    },
    [notifyToast, persistSnapshotToServer, products]
  );

  const deleteVariantSafely = useCallback(
    (productId: string, variantId: string) => {
      const next = products.map((p) => {
        if (p.id !== productId) return p;
        return { ...p, variants: p.variants.filter((v) => v.id !== variantId) };
      });
      setProducts(next);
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
      const next = exists ? branches.map((b) => (b.id === branch.id ? branch : b)) : [...branches, branch];
      setBranches(next);
      persistSnapshotToServer({ branches: next });
      notifyToast('success', 'تم حفظ بيانات الفرع.');
    },
    [branches, notifyToast, persistSnapshotToServer]
  );

  const deleteBranch = useCallback(
    (branchId: string) => {
      if (branches.length <= 1) {
        notifyToast('error', 'لا يمكن حذف آخر فرع في الشركة.');
        return;
      }
      const next = branches.filter((b) => b.id !== branchId);
      setBranches(next);
      if (currentBranchId === branchId && next[0]) {
        setCurrentBranchId(next[0].id);
      }
      persistSnapshotToServer({ branches: next });
      notifyToast('info', 'تم حذف الفرع.');
    },
    [branches, currentBranchId, notifyToast, persistSnapshotToServer]
  );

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
      const full: PurchaseInvoice = {
        ...purchase,
        id: `pur_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: new Date().toISOString(),
      };
      let settledNegativeCount = 0;
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      const nextPurchases = [full, ...purchases];
      const nextProducts = products.map((prod) => {
        const items = full.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const matched = items.filter((i) => i.variantId === v.id);
            if (!matched.length) return v;
            const totalQty = matched.reduce((s, i) => s + i.qty, 0);
            const lastItem = matched[matched.length - 1];
            const cur = v.stockByBranch[full.branchId] ?? 0;
            const delta = full.type === 'purchase' ? totalQty : -totalQty;
            if (full.type === 'purchase' && cur < 0) {
              settledNegativeCount += 1;
            }
            const rawNext = Number((cur + delta).toFixed(3));
            const nextQty = full.type === 'purchase_return' && !allowNeg ? Math.max(0, rawNext) : rawNext;
            return {
              ...v,
              cost: full.type === 'purchase' ? lastItem.unitCost : v.cost,
              stockByBranch: { ...v.stockByBranch, [full.branchId]: nextQty },
            };
          }),
        };
      });
      setPurchases(nextPurchases);
      setProducts(nextProducts);
      persistSnapshotToServer({ purchases: nextPurchases, products: nextProducts });
      if (settledNegativeCount > 0) {
        notifyToast(
          'success',
          `تم حفظ فاتورة المشتريات وتسوية العجز السالب تلقائياً لـ ${settledNegativeCount} صنف.`
        );
      } else {
        notifyToast('success', `تم حفظ ${full.type === 'purchase' ? 'فاتورة المشتريات' : 'مرتجع المشتريات'} وتحديث المخزون.`);
      }
      triggerNotification(
        'purchase.created',
        'فاتورة مشتريات جديدة',
        `${full.supplierName} — ${formatMoney(full.totalAmount)}`,
        'purchases'
      );
      return true;
    },
    [can, currentBranch.id, currentTenant.id, currentTenant.settings.allowNegativeStock, currentUser.id, currentUser.name, formatMoney, isSuperAdmin, notifyToast, persistSnapshotToServer, products, purchases, triggerNotification]
  );

  const updatePurchase = useCallback(
    (updated: PurchaseInvoice): boolean => {
      if (!can('purchases.manage')) {
        notifyToast('error', 'ليس لديك صلاحية تعديل فواتير المشتريات.');
        return false;
      }
      const existing = purchases.find((p) => p.id === updated.id);
      if (!existing) return false;
      if (!canAccessRecord({ userId: existing.userId, branchId: existing.branchId })) {
        notifyToast('error', 'غير مصرح لك بتعديل فاتورة مشتريات لمستخدم أو فرع آخر.');
        return false;
      }

      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      const nextProducts = products.map((prod) => {
        const oldItems = existing.items.filter((i) => i.productId === prod.id);
        const newItems = updated.items.filter((i) => i.productId === prod.id);
        if (!oldItems.length && !newItems.length) return prod;

        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const oldQty = oldItems
              .filter((i) => i.variantId === v.id)
              .reduce((sum, i) => sum + i.qty, 0);
            const newMatch = newItems.filter((i) => i.variantId === v.id);
            const newQty = newMatch.reduce((sum, i) => sum + i.qty, 0);
            if (!oldQty && !newQty) return v;

            const nextStockByBranch = { ...v.stockByBranch };
            if (oldQty) {
              const curOld = nextStockByBranch[existing.branchId] ?? 0;
              const reverseDelta = existing.type === 'purchase' ? -oldQty : oldQty;
              const rawOld = Number((curOld + reverseDelta).toFixed(3));
              nextStockByBranch[existing.branchId] = allowNeg ? rawOld : Math.max(0, rawOld);
            }
            if (newQty) {
              const curNew = nextStockByBranch[updated.branchId] ?? 0;
              const applyDelta = updated.type === 'purchase' ? newQty : -newQty;
              const rawNew = Number((curNew + applyDelta).toFixed(3));
              nextStockByBranch[updated.branchId] =
                updated.type === 'purchase_return' && !allowNeg ? Math.max(0, rawNew) : rawNew;
            }

            const lastNewItem = newMatch[newMatch.length - 1];
            return {
              ...v,
              cost: updated.type === 'purchase' && lastNewItem ? lastNewItem.unitCost : v.cost,
              stockByBranch: nextStockByBranch,
            };
          }),
        };
      });

      const nextPurchases = purchases.map((p) => (p.id === updated.id ? { ...updated, userId: existing.userId || currentUser.id } : p));
      setPurchases(nextPurchases);
      setProducts(nextProducts);
      persistSnapshotToServer({ purchases: nextPurchases, products: nextProducts });
      notifyToast('success', `تم تحديث الفاتورة ${updated.referenceNo} بنجاح.`);
      return true;
    },
    [can, canAccessRecord, currentTenant.settings.allowNegativeStock, currentUser.id, notifyToast, persistSnapshotToServer, products, purchases]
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
        const items = target.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const qty = items
              .filter((i) => i.variantId === v.id)
              .reduce((sum, i) => sum + i.qty, 0);
            if (!qty) return v;
            const cur = v.stockByBranch[target.branchId] ?? 0;
            const reverseDelta = target.type === 'purchase' ? -qty : qty;
            const rawNext = Number((cur + reverseDelta).toFixed(3));
            return {
              ...v,
              stockByBranch: {
                ...v.stockByBranch,
                [target.branchId]: allowNeg ? rawNext : Math.max(0, rawNext),
              },
            };
          }),
        };
      });

      setPurchases(nextPurchases);
      setProducts(nextProducts);
      persistSnapshotToServer({ purchases: nextPurchases, products: nextProducts });
      notifyToast('info', 'تم حذف الفاتورة وعكس أثرها المخزني.');
    },
    [can, canAccessRecord, currentTenant.settings.allowNegativeStock, notifyToast, persistSnapshotToServer, products, purchases]
  );

  const addWarehouseInvoice = useCallback(
    (
      draft: Omit<WarehouseInvoice, 'id' | 'tenantId' | 'createdAt' | 'userId' | 'userName'>
    ): WarehouseInvoice | null => {
      const permMap: Record<WarehouseInvoice['type'], PermissionKey> = {
        opening_balance: 'warehouse.opening',
        stock_adjustment: 'warehouse.adjustment',
        waste: 'warehouse.waste',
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
        notifyToast('error', 'يرجى إضافة صنف واحد على الأقل إلى الفاتورة المخزنية.');
        return null;
      }

      const branchObj = branches.find((b) => b.id === draft.branchId) || currentBranch;
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      let settledNegativeCount = 0;
      const full: WarehouseInvoice = {
        ...draft,
        id: `whi_${Date.now().toString(36)}`,
        tenantId: currentTenant.id,
        userId: currentUser.id,
        userName: currentUser.name,
        createdAt: new Date().toISOString(),
      };

      const nextProducts = products.map((prod) => {
        const items = full.items.filter((i) => i.productId === prod.id);
        if (!items.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const matched = items.filter((i) => i.variantId === v.id);
            if (!matched.length) return v;
            const lastItem = matched[matched.length - 1];
            const cur = v.stockByBranch[full.branchId] ?? 0;
            if ((full.type === 'opening_balance' || full.type === 'stock_adjustment') && cur < 0) {
              settledNegativeCount += 1;
            }
            let nextQty = cur;
            for (const it of matched) {
              if (full.type === 'opening_balance') {
                nextQty = Number((nextQty + it.qty).toFixed(3));
              } else if (full.type === 'stock_adjustment') {
                const targetQty = Number(it.newQty.toFixed(3));
                nextQty = allowNeg ? targetQty : Math.max(0, targetQty);
              } else {
                const afterWaste = Number((nextQty - it.qty).toFixed(3));
                nextQty = allowNeg ? afterWaste : Math.max(0, afterWaste);
              }
            }
            if (full.type !== 'opening_balance' && nextQty <= v.lowStockThreshold) {
              triggerNotification(
                'stock.low',
                'تنبيه انخفاض المخزون بعد حركة مخزنية',
                `${prod.name} (${v.name}) أصبح ${nextQty} في ${branchObj.name}`,
                'warehouse_report'
              );
            }
            return {
              ...v,
              cost: full.type === 'opening_balance' && lastItem.unitCost > 0 ? lastItem.unitCost : v.cost,
              stockByBranch: { ...v.stockByBranch, [full.branchId]: nextQty },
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
          : 'فاتورة التوالف';
      if (settledNegativeCount > 0) {
        notifyToast('success', `تم اعتماد ${label} وتسوية العجز السالب تلقائياً لـ ${settledNegativeCount} صنف في ${branchObj.name}.`);
      } else {
        notifyToast('success', `تم اعتماد ${label} (${full.referenceNo}) وتحديث مخزن ${branchObj.name}.`);
      }
      return full;
    },
    [branches, can, currentBranch, currentTenant.id, currentTenant.settings.allowNegativeStock, currentUser.id, currentUser.name, isSuperAdmin, notifyToast, persistSnapshotToServer, products, triggerNotification, warehouseInvoices]
  );

  const deleteWarehouseInvoice = useCallback(
    (invoiceId: string) => {
      if (!can('warehouse.delete')) {
        notifyToast('error', 'ليس لديك صلاحية إلغاء أو حذف الفواتير المخزنية.');
        return;
      }
      const target = warehouseInvoices.find((w) => w.id === invoiceId);
      if (!target) return;
      if (!canAccessRecord({ userId: target.userId, branchId: target.branchId })) {
        notifyToast('error', 'غير مصرح لك بحذف فاتورة مخزنية لمستخدم أو فرع آخر.');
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
            const cur = v.stockByBranch[target.branchId] ?? 0;
            let reversed = cur;
            for (const it of matched) {
              if (target.type === 'opening_balance' || target.type === 'stock_adjustment') {
                reversed = Number((reversed - it.qty).toFixed(3));
              } else {
                reversed = Number((reversed + it.qty).toFixed(3));
              }
            }
            return {
              ...v,
              stockByBranch: {
                ...v.stockByBranch,
                [target.branchId]: allowNeg ? reversed : Math.max(0, reversed),
              },
            };
          }),
        };
      });

      setWarehouseInvoices(nextWarehouseInvoices);
      setProducts(nextProducts);
      offlineDb.products.bulkPut(nextProducts).catch(() => {});
      persistSnapshotToServer({ warehouseInvoices: nextWarehouseInvoices, products: nextProducts });
      notifyToast('info', `تم حذف الفاتورة المخزنية ${target.referenceNo} وعكس أثرها على المخزون.`);
    },
    [can, canAccessRecord, currentTenant.settings.allowNegativeStock, notifyToast, persistSnapshotToServer, products, warehouseInvoices]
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
      persistSnapshotToServer({ suppliers: next });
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
      const sanitizedUser: User = {
        ...user,
        branchId: user.role === 'super_admin' ? 'all' : user.branchId === 'all' ? currentBranch.id : user.branchId,
      };
      const exists = users.some((u) => u.id === sanitizedUser.id);
      const next = exists ? users.map((u) => (u.id === sanitizedUser.id ? sanitizedUser : u)) : [...users, sanitizedUser];
      setUsers(next);
      persistSnapshotToServer({ users: next });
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
    (tpl: LabelTemplate) => {
      const exists = labelTemplates.some((t) => t.id === tpl.id);
      const next = exists ? labelTemplates.map((t) => (t.id === tpl.id ? tpl : t)) : [tpl, ...labelTemplates];
      setLabelTemplates(next);
      offlineDb.labelTemplates.put(tpl).catch(() => {});
      persistSnapshotToServer({ labelTemplates: next });
      notifyToast('success', `تم حفظ قالب الملصق "${tpl.name}".`);
    },
    [labelTemplates, notifyToast, persistSnapshotToServer]
  );

  const deleteLabelTemplate = useCallback(
    (tplId: string) => {
      const next = labelTemplates.filter((t) => t.id !== tplId);
      setLabelTemplates(next);
      persistSnapshotToServer({ labelTemplates: next });
      notifyToast('info', 'تم حذف القالب.');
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, slug, plan, isolationMode }),
      });
      if (res.ok) {
        const json = await res.json();
        setTenants((prev) => [...prev, json.data]);
        notifyToast('success', `تم إنشاء الشركة "${name}" بنجاح مع عزل كامل.`);
      }
    },
    [notifyToast]
  );

  const resetTenantData = useCallback(
    async (tenantId: string, targets: string[]) => {
      await fetch(`/api/v1/tenants/${tenantId}/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets }),
      });
      if (tenantId === currentTenant.id) {
        await hydrateTenant(tenantId);
      }
      notifyToast('warning', 'تم تنفيذ إعادة الضبط الانتقائية من السوبر أدمن.');
    },
    [currentTenant.id, hydrateTenant, notifyToast]
  );

  const resolveConflict = useCallback((conflictId: string) => {
    setConflicts((prev) => prev.map((c) => (c.id === conflictId ? { ...c, resolved: true } : c)));
    notifyToast('success', 'تم اعتماد قرار الخادم وإغلاق التعارض.');
  }, [notifyToast]);

  const value: PosContextValue = {
    activeTab,
    setActiveTab,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
    darkMode,
    toggleDarkMode,
    tenants,
    currentTenant,
    switchTenant,
    branches,
    currentBranch,
    switchBranch,
    users,
    currentUser,
    switchUser,
    isLoggedIn,
    login,
    logout,
    isSuperAdmin,
    isBranchManager,
    canAccessShift,
    canAccessRecord,
    roleTemplates,
    addRoleTemplate,
    updateRoleTemplate,
    deleteRoleTemplate,
    can,
    categories,
    units,
    products,
    paymentMethods,
    customers,
    shifts,
    invoices,
    suppliers,
    purchases,
    warehouseInvoices,
    expenses,
    accountingVouchers,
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
    syncNow,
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
    deleteOrVoidInvoice,
    addQuickCustomer,
    upsertCustomer,
    deleteCustomer,
    addExpense,
    deleteExpense,
    addExpenseCategory,
    deleteExpenseCategory,
    addAccountingVoucher,
    deleteAccountingVoucher,
    upsertProduct,
    deleteProduct,
    deleteVariantSafely,
    upsertCategory,
    deleteCategory,
    upsertUnit,
    deleteUnit,
    upsertBranch,
    deleteBranch,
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
    deleteLabelTemplate,
    logPrintJob,
    markNotificationRead,
    markAllNotificationsRead,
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
  };

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
};

export function usePos() {
  const ctx = useContext(PosContext);
  if (!ctx) throw new Error('usePos must be used within PosProvider');
  return ctx;
}

export function exportCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv =
    '\uFEFF' +
    [headers.join(','), ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
