import { execSync } from 'child_process';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import JSZip from 'jszip';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { AppSeedBundle, INITIAL_SEED } from './src/data/seedData';
import {
  ConflictRecord,
  Expense,
  InstallmentPlan,
  Invoice,
  SalesRepCommissionScheme,
  Shift,
  StoreDeliveryZone,
  StoreOrder,
  StoreOrderItem,
  StorePaymentMethodKey,
  StorePaymentStatus,
  User,
} from './src/types/pos';
import { classifyPaymentMethodType, mergeChartOfAccounts } from './src/utils/accountingEngine';
import {
  DEFAULT_STORE_SETTINGS,
  STORE_PAYMENT_METHOD_LABELS,
  createDefaultStoreDeliveryZones,
  createDefaultStoreSlides,
  getBestDiscountForProduct,
  isOfferActiveNow,
  isProductVisibleInStoreBranch,
  validateCouponCode,
} from './src/utils/storeHelpers';
import {
  applyWarehouseStockChange,
  buildDefaultWarehouseForBranch,
  normalizeWarehousesForBranches,
  reconcileProductsWithWarehouses,
} from './src/utils/warehouseHelpers';
import {
  MysqlChartAccountRow,
  MysqlStoreSnapshot,
  generateMysqlSchemaSql,
  loadStateFromMysql,
  saveStateToMysql,
  testMysqlConnection,
} from './serverMysql';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'mizan-store.json');
const INSTALL_LOCK_PATH = path.join(DATA_DIR, 'install-lock.json');
const DB_CONFIG_PATH = path.join(DATA_DIR, 'db-config.json');
const ENV_PATH = path.resolve(__dirname, '.env');

interface DbConfigRecord {
  driver: 'file' | 'mysql' | 'postgres' | 'sqlite';
  host: string;
  port: number;
  database: string;
  username: string;
  password?: string;
  prefix?: string;
  socketPath?: string;
}

interface InstallLockRecord {
  installed: boolean;
  appName: string;
  installedAt: string;
  dbDriver: DbConfigRecord['driver'];
}

let mysqlInstalledFlag = false;
const storeExistedAtBoot = fs.existsSync(STORE_PATH);

function isHostingerSharedEnv(): boolean {
  return Boolean(
    process.env.HOSTINGER ||
      process.env.PASSENGER_BASE_URI ||
      process.env.PASSENGER_APP_ENV ||
      (process.env.HOME && /^\/home\/u\d+/.test(process.env.HOME))
  );
}

function isServerInstalled(): boolean {
  if (process.env.A33MALY_FORCE_INSTALL === 'true') return false;
  if (mysqlInstalledFlag) return true;
  if (fs.existsSync(INSTALL_LOCK_PATH)) {
    try {
      const lock = JSON.parse(fs.readFileSync(INSTALL_LOCK_PATH, 'utf-8')) as Partial<InstallLockRecord>;
      return Boolean(lock.installed);
    } catch {
      return false;
    }
  }
  if (process.env.INSTALLED === 'true') return true;
  // Pre-seeded environments (e.g. active preview with existing store) remain accessible,
  // while fresh hosting deployments without data/ launch the Setup Wizard automatically.
  return storeExistedAtBoot;
}

function readInstallLock(): InstallLockRecord | null {
  if (!fs.existsSync(INSTALL_LOCK_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(INSTALL_LOCK_PATH, 'utf-8')) as InstallLockRecord;
  } catch {
    return null;
  }
}

function readFullDbConfig(): DbConfigRecord {
  if (fs.existsSync(DB_CONFIG_PATH)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(DB_CONFIG_PATH, 'utf-8')) as Partial<DbConfigRecord>;
      return {
        driver: cfg.driver || 'file',
        host: cfg.host || 'localhost',
        port: Number(cfg.port) || 3306,
        database: cfg.database || process.env.DB_DATABASE || 'a33maly_pos',
        username: cfg.username || process.env.DB_USERNAME || 'root',
        password: cfg.password ?? process.env.DB_PASSWORD ?? '',
        prefix: cfg.prefix || 'a33_',
        socketPath: cfg.socketPath || process.env.DB_SOCKET || '',
      };
    } catch {
      // ignore
    }
  }
  const envDriver = (process.env.DB_CONNECTION || (isHostingerSharedEnv() ? 'mysql' : 'file')) as DbConfigRecord['driver'];
  return {
    driver: envDriver,
    host: process.env.DB_HOST || process.env.MYSQL_HOST || 'localhost',
    port: Number(process.env.DB_PORT || (envDriver === 'postgres' ? 5432 : 3306)),
    database: process.env.DB_DATABASE || process.env.MYSQL_DATABASE || '',
    username: process.env.DB_USERNAME || process.env.MYSQL_USER || '',
    password: process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD || '',
    prefix: process.env.DB_PREFIX || 'a33_',
    socketPath: process.env.DB_SOCKET || '',
  };
}

function readSafeDbConfig(): Omit<DbConfigRecord, 'password'> {
  const cfg = readFullDbConfig();
  return {
    driver: cfg.driver,
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    username: cfg.username,
    prefix: cfg.prefix,
    socketPath: cfg.socketPath,
  };
}

interface ActiveUserSession {
  sessionId: string;
  deviceId: string;
  deviceLabel: string;
  loginAt: string;
}

type ServerUser = User & { pinHash?: string };

interface PersistedStore extends AppSeedBundle {
  users: ServerUser[];
  installmentPlans?: InstallmentPlan[];
  quotations?: Array<Record<string, unknown>>;
  loyaltyTxs?: Array<Record<string, unknown>>;
  roleTemplates?: Array<Record<string, unknown>>;
  salesRepCommissionSchemes?: SalesRepCommissionScheme[];
  processedIdempotencyKeys: Record<string, { invoiceId: string; createdAt: string }>;
  conflicts: ConflictRecord[];
  activeSessions: Record<string, ActiveUserSession>;
  stateRevisions?: Record<string, number>;
}

function hashUserPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyUserPinHash(pin: string, stored?: string): boolean {
  if (!stored || !stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const derived = crypto.scryptSync(pin, salt, 32);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyUserPin(pin: string, user: ServerUser): boolean {
  const clean = String(pin || '').trim();
  if (!clean) return false;
  if (user.pinHash) {
    return verifyUserPinHash(clean, user.pinHash);
  }
  if (user.pinCode) {
    return timingSafeStringEqual(String(user.pinCode).trim(), clean);
  }
  return false;
}

function sanitizeUserForClient(u: ServerUser): User {
  const { pinHash: _pinHash, ...rest } = u;
  return {
    ...rest,
    pinCode: '',
    hasPin: Boolean(u.pinHash || u.pinCode),
  };
}

function isPrivateLanPrinterIp(rawIp: string): boolean {
  const ip = String(rawIp || '').trim();
  if (net.isIP(ip) !== 4) return false;
  const octets = ip.split('.').map((n) => Number(n));
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = octets;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  return false;
}

const ALLOWED_PRINTER_PORTS = new Set([515, 631, 9100, 9101, 9102, 9103, 9104, 9105, 9106, 9107, 9108, 9109]);

function normalizePersistedStore(parsed: PersistedStore): { store: PersistedStore; dirty: boolean } {
  const primaryTenantId = INITIAL_SEED.tenants[0].id;
  let storeDirty = false;

  if (parsed.tenants && parsed.tenants.length > 1) {
    parsed.tenants = parsed.tenants.filter((t) => t.id === primaryTenantId);
    parsed.branches = (parsed.branches || []).filter((b) => b.tenantId === primaryTenantId);
    parsed.warehouses = (parsed.warehouses || []).filter((w) => w.tenantId === primaryTenantId);
    parsed.users = (parsed.users || []).filter((u) => u.tenantId === primaryTenantId);
    parsed.categories = (parsed.categories || []).filter((c) => c.tenantId === primaryTenantId);
    parsed.units = (parsed.units || []).filter((u) => u.tenantId === primaryTenantId);
    parsed.products = (parsed.products || []).filter((p) => p.tenantId === primaryTenantId);
    parsed.paymentMethods = (parsed.paymentMethods || []).filter((pm) => pm.tenantId === primaryTenantId);
    parsed.salesReps = (parsed.salesReps || []).filter((sr) => sr.tenantId === primaryTenantId);
    parsed.customers = (parsed.customers || []).filter((c) => c.tenantId === primaryTenantId);
    parsed.shifts = (parsed.shifts || []).filter((s) => s.tenantId === primaryTenantId);
    parsed.invoices = (parsed.invoices || []).filter((i) => i.tenantId === primaryTenantId);
    parsed.suppliers = (parsed.suppliers || []).filter((s) => s.tenantId === primaryTenantId);
    parsed.purchases = (parsed.purchases || []).filter((p) => p.tenantId === primaryTenantId);
    parsed.expenses = (parsed.expenses || []).filter((e) => e.tenantId === primaryTenantId);
    parsed.labelTemplates = (parsed.labelTemplates || []).filter((t) => t.tenantId === primaryTenantId);
    parsed.printJobs = (parsed.printJobs || []).filter((p) => p.tenantId === primaryTenantId);
    parsed.pushSubscriptions = (parsed.pushSubscriptions || []).filter((s) => s.tenantId === primaryTenantId);
    parsed.notifications = (parsed.notifications || []).filter((n) => n.tenantId === primaryTenantId);
    parsed.apiKeys = (parsed.apiKeys || []).filter((k) => k.tenantId === primaryTenantId);
    parsed.webhooks = (parsed.webhooks || []).filter((w) => w.tenantId === primaryTenantId);
    parsed.auditLogs = (parsed.auditLogs || []).filter((a) => a.tenantId === primaryTenantId);
    parsed.conflicts = (parsed.conflicts || []).filter((c) => c.tenantId === primaryTenantId);
    storeDirty = true;
  }

  parsed.users = (parsed.users || []).map((u) => {
    let next = u;
    if (next.role !== 'super_admin' && next.branchId === 'all') {
      storeDirty = true;
      next = { ...next, branchId: parsed.branches?.[0]?.id || 'br_nakheel_salmiya' };
    }
    if (!next.pinHash && next.pinCode && /^\d{4,10}$/.test(String(next.pinCode).trim())) {
      storeDirty = true;
      next = { ...next, pinHash: hashUserPin(String(next.pinCode).trim()), pinCode: '' };
    }
    return next;
  });
  if (!Array.isArray(parsed.warehouses)) {
    parsed.warehouses = structuredClone(INITIAL_SEED.warehouses);
    storeDirty = true;
  }
  if (Array.isArray(parsed.branches)) {
    const whNorm = normalizeWarehousesForBranches(parsed.warehouses, parsed.branches);
    parsed.warehouses = whNorm.warehouses;
    if (whNorm.changed) storeDirty = true;
  }
  if (Array.isArray(parsed.products) && Array.isArray(parsed.branches)) {
    const prodRec = reconcileProductsWithWarehouses(parsed.products, parsed.warehouses, parsed.branches);
    parsed.products = prodRec.products;
    if (prodRec.changed) storeDirty = true;
  }
  if (!Array.isArray(parsed.warehouseInvoices)) {
    parsed.warehouseInvoices = structuredClone(INITIAL_SEED.warehouseInvoices);
    storeDirty = true;
  }
  if (!Array.isArray(parsed.accountingVouchers)) {
    parsed.accountingVouchers = structuredClone(INITIAL_SEED.accountingVouchers);
    storeDirty = true;
  }
  if (!Array.isArray(parsed.salesReps)) {
    parsed.salesReps = structuredClone(INITIAL_SEED.salesReps);
    storeDirty = true;
  }
  if (!Array.isArray(parsed.pushRules)) {
    parsed.pushRules = structuredClone(INITIAL_SEED.pushRules);
    storeDirty = true;
  }
  if (!parsed.processedIdempotencyKeys || typeof parsed.processedIdempotencyKeys !== 'object') {
    parsed.processedIdempotencyKeys = {};
    storeDirty = true;
  }
  if (!Array.isArray(parsed.conflicts)) {
    parsed.conflicts = [];
    storeDirty = true;
  }
  if (!parsed.activeSessions || typeof parsed.activeSessions !== 'object') {
    parsed.activeSessions = {};
    storeDirty = true;
  }
  if (!Array.isArray(parsed.installmentPlans)) {
    parsed.installmentPlans = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.quotations)) {
    parsed.quotations = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.loyaltyTxs)) {
    parsed.loyaltyTxs = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.roleTemplates)) {
    parsed.roleTemplates = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.salesRepCommissionSchemes)) {
    parsed.salesRepCommissionSchemes = [];
    storeDirty = true;
  }
  const primaryTenant = parsed.tenants?.[0];
  if (primaryTenant) {
    if (!parsed.storeSettings || typeof parsed.storeSettings !== 'object') {
      parsed.storeSettings = { [primaryTenant.id]: { ...DEFAULT_STORE_SETTINGS } };
      storeDirty = true;
    } else if (!parsed.storeSettings[primaryTenant.id]) {
      parsed.storeSettings[primaryTenant.id] = { ...DEFAULT_STORE_SETTINGS };
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeSlides)) {
      parsed.storeSlides = createDefaultStoreSlides(primaryTenant.id);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeOffers)) {
      parsed.storeOffers = structuredClone(INITIAL_SEED.storeOffers || []);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeCoupons)) {
      parsed.storeCoupons = structuredClone(INITIAL_SEED.storeCoupons || []);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeDeliveryZones)) {
      parsed.storeDeliveryZones = createDefaultStoreDeliveryZones(
        primaryTenant.id,
        (parsed.branches || []).map((b) => b.id)
      );
      storeDirty = true;
    } else {
      const seedDefaults = createDefaultStoreDeliveryZones(
        primaryTenant.id,
        (parsed.branches || []).map((b) => b.id)
      );
      const seedById = new Map(seedDefaults.map((d) => [d.id, d]));
      parsed.storeDeliveryZones = parsed.storeDeliveryZones.map((z) => {
        const def = seedById.get(z.id);
        const needGov = !z.governorate;
        const needDist = !z.district;
        const needVil = !z.village;
        const needAcc = z.accountId !== 'coa_320104_del';
        if (!needGov && !needDist && !needVil && !needAcc) return z;
        storeDirty = true;
        return {
          ...z,
          governorate: z.governorate || def?.governorate || 'حولي',
          district: z.district || def?.district || 'نطاق عام',
          village: z.village || def?.village || z.name,
          accountId: 'coa_320104_del',
          accountCode: '320104',
          accountName:
            z.accountName || def?.accountName || 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
        };
      });
    }
    if (!Array.isArray(parsed.storeDrivers)) {
      parsed.storeDrivers = structuredClone(INITIAL_SEED.storeDrivers || []);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeCustomers)) {
      parsed.storeCustomers = [];
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeOrders)) {
      parsed.storeOrders = [];
      storeDirty = true;
    }
  }
  if (Array.isArray(parsed.purchases)) {
    parsed.purchases = parsed.purchases.map((p) => {
      if (!p.userId) {
        storeDirty = true;
        return { ...p, userId: 'usr_nakheel_wh' };
      }
      return p;
    });
  }
  if (Array.isArray(parsed.tenants)) {
    parsed.tenants.forEach((tenant, idx) => {
      if (!tenant?.settings) return;
      if (!tenant.settings.scaleBarcodePrefixes) {
        tenant.settings.scaleBarcodePrefixes = ['20', '21', '22', '27', '28', '29'];
        storeDirty = true;
      }
      if (!tenant.settings.defaultFeaturesAutoEnabledV1) {
        tenant.settings.allowNegativeStock = true;
        tenant.settings.installmentsEnabled = true;
        tenant.settings.defaultFeaturesAutoEnabledV1 = true;
        storeDirty = true;
      } else {
        if (tenant.settings.allowNegativeStock === undefined) {
          tenant.settings.allowNegativeStock = true;
          storeDirty = true;
        }
        if (tenant.settings.installmentsEnabled === undefined) {
          tenant.settings.installmentsEnabled = true;
          storeDirty = true;
        }
      }
      if (tenant.settings.offlineSingleInvoiceNumber === undefined) {
        tenant.settings.offlineSingleInvoiceNumber = false;
        storeDirty = true;
      }
      if (!tenant.settings.defaultPrintFormat) {
        tenant.settings.defaultPrintFormat = 'thermal';
        storeDirty = true;
      }
      if (!tenant.settings.invoiceSystemMode) {
        tenant.settings.invoiceSystemMode = 'thermal_only';
        storeDirty = true;
      }
      if (
        idx === 0 &&
        !tenant.settings.deliveryHierarchy &&
        INITIAL_SEED.tenants?.[0]?.settings?.deliveryHierarchy
      ) {
        tenant.settings.deliveryHierarchy = structuredClone(
          INITIAL_SEED.tenants[0].settings.deliveryHierarchy
        );
        storeDirty = true;
      }
    });
  }
  if (Array.isArray(parsed.products) && !parsed.products.some((p) => p.variants?.some((v) => v.isWeighable))) {
    const weighables = INITIAL_SEED.products.filter((p) => p.variants.some((v) => v.isWeighable));
    for (const wp of weighables) {
      if (!parsed.products.some((p) => p.id === wp.id)) {
        parsed.products.push(structuredClone(wp));
        storeDirty = true;
      }
    }
  }
  return { store: parsed, dirty: storeDirty };
}

function loadStore(): PersistedStore {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial: PersistedStore = {
      ...structuredClone(INITIAL_SEED),
      processedIdempotencyKeys: {},
      conflicts: [],
      activeSessions: {},
    };
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedStore;
    const { store, dirty } = normalizePersistedStore(parsed);
    if (dirty) {
      fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf-8');
    }
    return store;
  } catch {
    const fallback: PersistedStore = {
      ...structuredClone(INITIAL_SEED),
      processedIdempotencyKeys: {},
      conflicts: [],
      activeSessions: {},
    };
    return fallback;
  }
}

let db = loadStore();

function buildMysqlSnapshot(
  store: PersistedStore,
  extra?: { installLockJson?: string; adminPasswordSha256?: string }
): MysqlStoreSnapshot {
  const chartAccounts: MysqlChartAccountRow[] = [];
  for (const t of store.tenants || []) {
    const merged = mergeChartOfAccounts(t.settings?.chartOfAccounts);
    for (const acc of merged) {
      chartAccounts.push({ ...acc, tenantId: t.id });
    }
  }
  return {
    tenants: store.tenants || [],
    branches: store.branches || [],
    warehouses: store.warehouses || [],
    users: store.users || [],
    categories: store.categories || [],
    units: store.units || [],
    products: store.products || [],
    paymentMethods: store.paymentMethods || [],
    salesReps: store.salesReps || [],
    salesRepCommissionSchemes: store.salesRepCommissionSchemes || [],
    customers: store.customers || [],
    suppliers: store.suppliers || [],
    shifts: store.shifts || [],
    invoices: store.invoices || [],
    installmentPlans: store.installmentPlans || [],
    quotations: store.quotations || [],
    loyaltyTxs: store.loyaltyTxs || [],
    roleTemplates: store.roleTemplates || [],
    purchases: store.purchases || [],
    warehouseInvoices: store.warehouseInvoices || [],
    expenses: store.expenses || [],
    chartAccounts,
    accountingVouchers: store.accountingVouchers || [],
    labelTemplates: store.labelTemplates || [],
    printJobs: store.printJobs || [],
    notifications: store.notifications || [],
    pushSubscriptions: store.pushSubscriptions || [],
    apiKeys: store.apiKeys || [],
    webhooks: store.webhooks || [],
    auditLogs: store.auditLogs || [],
    conflicts: store.conflicts || [],
    pushRules: store.pushRules || [],
    storeSettings: store.storeSettings || {},
    storeSlides: store.storeSlides || [],
    storeOffers: store.storeOffers || [],
    storeCoupons: store.storeCoupons || [],
    storeDeliveryZones: store.storeDeliveryZones || [],
    storeDrivers: store.storeDrivers || [],
    storeCustomers: (store.storeCustomers || []) as unknown as Array<Record<string, unknown>>,
    storeOrders: store.storeOrders || [],
    processedIdempotencyKeys: store.processedIdempotencyKeys || {},
    activeSessions: store.activeSessions || {},
    installLockJson: extra?.installLockJson,
    adminPasswordSha256: extra?.adminPasswordSha256,
  };
}

let mysqlSyncInFlight = false;
let mysqlSyncPending: {
  dbCfg: DbConfigRecord;
  payloadJson: string;
  snapshot: MysqlStoreSnapshot;
} | null = null;

function flushMysqlSyncQueue() {
  if (mysqlSyncInFlight || !mysqlSyncPending) return;
  const nextJob = mysqlSyncPending;
  mysqlSyncPending = null;
  mysqlSyncInFlight = true;
  saveStateToMysql(nextJob.dbCfg, nextJob.payloadJson, nextJob.snapshot)
    .catch((err) => {
      console.error('Failed to sync store to Hostinger MySQL:', err);
    })
    .finally(() => {
      mysqlSyncInFlight = false;
      if (mysqlSyncPending) {
        flushMysqlSyncQueue();
      }
    });
}

function saveStore(extra?: { installLockJson?: string; adminPasswordSha256?: string }) {
  const payloadJson = JSON.stringify(db, null, 2);
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, payloadJson, 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.warn('Warning: could not write local store file:', err);
  }

  const dbCfg = readFullDbConfig();
  if (dbCfg.driver === 'mysql' && dbCfg.database && dbCfg.username) {
    mysqlSyncPending = {
      dbCfg,
      payloadJson,
      snapshot: buildMysqlSnapshot(db, extra),
    };
    flushMysqlSyncQueue();
  }
}

async function hydrateStoreFromConfiguredDb() {
  const dbCfg = readFullDbConfig();
  if (dbCfg.driver === 'mysql' && dbCfg.database && dbCfg.username) {
    try {
      const remote = await loadStateFromMysql(dbCfg);
      if (remote.storePayload) {
        const parsedRemote = JSON.parse(remote.storePayload) as PersistedStore;
        db = normalizePersistedStore(parsedRemote).store;
      }
      if (remote.installLockPayload) {
        const lock = JSON.parse(remote.installLockPayload) as Partial<InstallLockRecord>;
        if (lock.installed) {
          mysqlInstalledFlag = true;
          try {
            if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
            if (!fs.existsSync(INSTALL_LOCK_PATH)) {
              fs.writeFileSync(INSTALL_LOCK_PATH, remote.installLockPayload, 'utf-8');
            }
          } catch {
            // ignore local lock write failure when MySQL holds state
          }
        }
      }
    } catch (err) {
      console.warn('Could not load initial state from MySQL (falling back to local store/wizard):', err);
    }
  }
}

// Simple sliding-window Rate Limiter per Tenant/IP with automatic memory cleanup
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const pinFailureBuckets = new Map<string, { count: number; lockedUntil: number; resetAt: number }>();

const bucketCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (v.resetAt < now) rateBuckets.delete(k);
  }
  for (const [k, v] of pinFailureBuckets.entries()) {
    if (v.resetAt < now && v.lockedUntil < now) pinFailureBuckets.delete(k);
  }
}, 120_000);
if (typeof bucketCleanupTimer.unref === 'function') bucketCleanupTimer.unref();

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeIncomingPayload(value: unknown, depth = 0): unknown {
  if (depth > 16 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeIncomingPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
      clean[k] = sanitizeIncomingPayload(v, depth + 1);
    }
    return clean;
  }
  return value;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf-8');
  const bufB = Buffer.from(String(b), 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function rateLimiter(req: Request, res: Response, next: NextFunction) {
  const key = (req.headers['x-tenant-id'] as string) || req.ip || 'anon';
  const now = Date.now();
  const limit = 300;
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    bucket = { count: 0, resetAt: now + 60_000 };
  }
  bucket.count += 1;
  rateBuckets.set(key, bucket);

  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - bucket.count)));
  if (bucket.count > limit) {
    res.status(429).json({
      success: false,
      message: 'تم تجاوز الحد المسموح للطلبات في الدقيقة، يرجى الانتظار.',
      code: 'RATE_LIMITED',
    });
    return;
  }
  next();
}

function pinRateLimiter(req: Request, res: Response, next: NextFunction) {
  const key = `pin:${req.ip || 'anon'}`;
  const now = Date.now();
  const limit = 20;
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    bucket = { count: 0, resetAt: now + 60_000 };
  }
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (bucket.count > limit) {
    res.status(429).json({
      success: false,
      code: 'PIN_RATE_LIMITED',
      message: 'محاولات كثيرة جداً في وقت قصير، يرجى الانتظار دقيقة قبل المحاولة مجدداً.',
    });
    return;
  }
  next();
}

function resolveTenant(req: Request, res: Response, next: NextFunction) {
  const tenantId = (req.headers['x-tenant-id'] as string) || (req.query.tenantId as string);
  if (!tenantId) {
    res.status(400).json({
      success: false,
      message: 'معرّف الشركة (X-Tenant-ID) مطلوب.',
      code: 'TENANT_REQUIRED',
    });
    return;
  }
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) {
    res.status(403).json({
      success: false,
      message: 'الوصول مرفوض: الشركة غير موجودة أو غير مصرح بها.',
      code: 'TENANT_FORBIDDEN',
    });
    return;
  }
  if (tenant.status === 'suspended') {
    res.status(403).json({
      success: false,
      message: 'تم إيقاف حساب هذه الشركة مؤقتاً.',
      code: 'TENANT_SUSPENDED',
    });
    return;
  }
  (req as Request & { tenantId?: string }).tenantId = tenant.id;
  next();
}

function getVerifiedCaller(
  req: Request,
  tenantId?: string
): { ok: true; user: User } | { ok: false; status: number; code: string; message: string } {
  const userId = String(req.headers['x-user-id'] || '').trim();
  const sessionId = String(req.headers['x-session-id'] || '').trim();
  if (!userId || !sessionId) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      message: 'يجب تسجيل الدخول بجلسة فعّالة لتنفيذ هذا الإجراء.',
    };
  }
  const user = db.users.find((u) => u.id === userId && (!tenantId || u.tenantId === tenantId));
  if (!user || user.active === false) {
    return {
      ok: false,
      status: 403,
      code: 'USER_FORBIDDEN',
      message: 'الحساب غير مصرح له بالوصول إلى هذه البيانات.',
    };
  }
  const active = db.activeSessions[userId];
  if (!active || active.sessionId !== sessionId) {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_REPLACED',
      message: 'انتهت الجلسة أو تم تسجيل الدخول من جهاز آخر.',
    };
  }
  return { ok: true, user };
}

function requireVerifiedSession(
  req: Request,
  res: Response,
  tenantId?: string,
  allowedRoles?: User['role'][]
): User | null {
  const check = getVerifiedCaller(req, tenantId);
  if (!check.ok) {
    res.status(check.status).json({
      success: false,
      code: check.code,
      message: check.message,
    });
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(check.user.role)) {
    res.status(403).json({
      success: false,
      code: 'ROLE_FORBIDDEN',
      message: 'ليست لديك صلاحية لتنفيذ هذا الإجراء.',
    });
    return null;
  }
  return check.user;
}

async function startServer() {
  await hydrateStoreFromConfiguredDb();
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object') {
      req.body = sanitizeIncomingPayload(req.body);
    }
    next();
  });

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      success: true,
      status: 'ok',
      timestamp: new Date().toISOString(),
      tenantsCount: db.tenants.length,
    });
  });

  // Strict PIN-only login verification (timing-safe comparison + lockout + security notification)
  app.post('/api/v1/auth/verify-pin', pinRateLimiter, (req, res) => {
    const { tenantId, userId, pinCode, issueSession, sessionId, deviceId, deviceLabel } = req.body as {
      tenantId?: string;
      userId?: string;
      pinCode?: string;
      issueSession?: boolean;
      sessionId?: string;
      deviceId?: string;
      deviceLabel?: string;
    };
    const cleanPin = String(pinCode || '').trim();
    if (!/^\d{4,10}$/.test(cleanPin)) {
      res.status(422).json({
        success: false,
        code: 'INVALID_PIN_FORMAT',
        message: 'الرمز السريع يجب أن يتكون من 4 إلى 10 أرقام فقط.',
      });
      return;
    }

    const lockKey = `${req.ip || 'anon'}:${tenantId || 'any'}`;
    const now = Date.now();
    const failBucket = pinFailureBuckets.get(lockKey);
    if (failBucket && failBucket.lockedUntil > now) {
      const waitSeconds = Math.ceil((failBucket.lockedUntil - now) / 1000);
      res.status(429).json({
        success: false,
        code: 'PIN_LOCKED',
        retryAfterSeconds: waitSeconds,
        message: `تم قفل الدخول مؤقتاً بسبب تكرار المحاولات الخاطئة. يرجى الانتظار ${waitSeconds} ثانية.`,
      });
      return;
    }

    const scopedUsers = tenantId
      ? db.users.filter((u) => u.tenantId === tenantId)
      : db.users;

    const candidateUsers = userId
      ? scopedUsers.filter((u) => u.id === userId)
      : scopedUsers;

    const matchedUsers = candidateUsers.filter((u) => verifyUserPin(cleanPin, u));

    if (matchedUsers.length === 0) {
      const nextCount = (failBucket && failBucket.resetAt > now ? failBucket.count : 0) + 1;
      const shouldLock = nextCount >= 5;
      pinFailureBuckets.set(lockKey, {
        count: nextCount,
        lockedUntil: shouldLock ? now + 120_000 : 0,
        resetAt: now + 300_000,
      });

      if (shouldLock && tenantId) {
        db.notifications.unshift({
          id: `ntf_sec_${Date.now().toString(36)}`,
          tenantId,
          branchId: 'all',
          type: 'login.failed',
          title: 'تنبيه أمني: محاولات دخول خاطئة متكررة',
          body: `تم تسجيل ${nextCount} محاولات دخول غير صحيحة بالرمز السريع وتم قفل المحاولة مؤقتاً لمدة دقيقتين.`,
          deepLinkView: 'notifications',
          read: false,
          createdAt: new Date().toISOString(),
        });
        saveStore();
      }

      res.status(401).json({
        success: false,
        code: shouldLock ? 'PIN_LOCKED' : 'INVALID_PIN',
        retryAfterSeconds: shouldLock ? 120 : 0,
        remainingAttempts: Math.max(0, 5 - nextCount),
        message: shouldLock
          ? 'تم قفل الدخول مؤقتاً لمدة دقيقتين بعد 5 محاولات خاطئة.'
          : 'الرمز السريع غير صحيح. يرجى التأكد وإعادة المحاولة.',
      });
      return;
    }

    const activeMatches = matchedUsers.filter((u) => u.active !== false);
    if (activeMatches.length === 0) {
      res.status(403).json({
        success: false,
        code: 'USER_SUSPENDED',
        message: 'هذا الحساب موقوف حالياً. يرجى مراجعة مدير النظام.',
      });
      return;
    }

    // Clear failure bucket on valid PIN
    pinFailureBuckets.delete(lockKey);

    if (activeMatches.length > 1 && !userId) {
      res.json({
        success: true,
        needsUserChoice: true,
        candidates: activeMatches.map((u) => ({
          id: u.id,
          name: u.name,
          role: u.role,
          branchId: u.branchId,
        })),
      });
      return;
    }

    const verified = activeMatches[0];
    let sessionData: ActiveUserSession | null = null;
    if (issueSession || sessionId) {
      const resolvedSessionId = issueSession
        ? `sess_${crypto.randomBytes(24).toString('base64url')}`
        : String(sessionId).trim();
      sessionData = {
        sessionId: resolvedSessionId,
        deviceId: String(deviceId || '').slice(0, 120),
        deviceLabel: String(deviceLabel || 'متصفح / جهاز آخر').slice(0, 120),
        loginAt: new Date().toISOString(),
      };
      db.activeSessions[verified.id] = sessionData;
      saveStore();
    }

    res.json({
      success: true,
      user: {
        id: verified.id,
        tenantId: verified.tenantId,
        branchId: verified.branchId,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        active: verified.active,
      },
      session: sessionData,
    });
  });

  // Single Active Session per User (Auto-kick previous devices only with valid credential or matching session)
  app.post('/api/v1/auth/login-session', pinRateLimiter, (req, res) => {
    const { userId, sessionId, deviceId, deviceLabel, pinCode } = req.body as {
      userId?: string;
      sessionId?: string;
      deviceId?: string;
      deviceLabel?: string;
      pinCode?: string;
    };
    if (!userId || !sessionId) {
      res.status(422).json({ success: false, message: 'معرف المستخدم ومعرف الجلسة مطلوبان.' });
      return;
    }
    const existingUser = db.users.find((u) => u.id === userId);
    if (!existingUser || existingUser.active === false) {
      res.status(403).json({ success: false, message: 'الحساب غير موجود أو موقوف.' });
      return;
    }
    const previous = db.activeSessions[userId];
    const replacedOther = Boolean(previous && previous.sessionId !== sessionId);
    if (replacedOther) {
      const providedPin = String(pinCode || '').trim();
      const hasValidPin = Boolean(providedPin && verifyUserPin(providedPin, existingUser));
      let hasAdminSwitchAuth = false;
      if (!hasValidPin) {
        const caller = getVerifiedCaller(req, existingUser.tenantId);
        if (caller.ok) {
          if (caller.user.role === 'super_admin') {
            hasAdminSwitchAuth = true;
          } else if (
            caller.user.role === 'branch_manager' &&
            existingUser.branchId === caller.user.branchId &&
            existingUser.role !== 'super_admin'
          ) {
            hasAdminSwitchAuth = true;
          }
        }
      }
      if (!hasValidPin && !hasAdminSwitchAuth) {
        res.status(401).json({
          success: false,
          code: 'PIN_REQUIRED_FOR_SESSION_REPLACE',
          message: 'يلزم التحقق من رمز الدخول لاستبدال جلسة نشطة على جهاز آخر.',
        });
        return;
      }
    }
    const session: ActiveUserSession = {
      sessionId,
      deviceId: deviceId || '',
      deviceLabel: String(deviceLabel || 'متصفح / جهاز آخر').slice(0, 120),
      loginAt: new Date().toISOString(),
    };
    db.activeSessions[userId] = session;
    saveStore();
    res.json({
      success: true,
      replacedOther,
      data: session,
    });
  });

  app.get('/api/v1/auth/session-status', (req, res) => {
    const userId = String(req.query.userId || '');
    const sessionId = String(req.query.sessionId || '');
    if (!userId || !sessionId) {
      res.status(422).json({ success: false, valid: false });
      return;
    }
    const active = db.activeSessions[userId];
    if (!active) {
      res.json({ success: true, valid: false, reason: 'logged_out' });
      return;
    }
    if (active.sessionId !== sessionId) {
      res.json({
        success: true,
        valid: false,
        reason: 'replaced_by_other_device',
        activeDeviceLabel: active.deviceLabel,
        loginAt: active.loginAt,
      });
      return;
    }
    res.json({ success: true, valid: true, data: active });
  });

  app.post('/api/v1/auth/logout-session', (req, res) => {
    const { userId, sessionId } = req.body as { userId?: string; sessionId?: string };
    if (userId && sessionId && db.activeSessions[userId]?.sessionId === sessionId) {
      delete db.activeSessions[userId];
      saveStore();
    }
    res.json({ success: true });
  });

  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.0.3',
      info: {
        title: 'A33maly External & Sync API',
        version: '1.0.0',
        description: 'A33maly Multi-Branch POS RESTful API v1 (Idempotent Sync / ZPL Labels / Hosting Installer)',
      },
      servers: [{ url: '/api/v1' }],
      paths: {
        '/health': { get: { summary: 'فحص اتصال الخادم', responses: { '200': { description: 'OK' } } } },
        '/bootstrap': { get: { summary: 'جلب بيانات الشركة المعزولة لبدء التشغيل والمزامنة', responses: { '200': { description: 'Tenant Bundle' } } } },
        '/products': { get: { summary: 'استعراض وبحث المنتجات والتباينات', responses: { '200': { description: 'Products List' } } } },
        '/shifts/open': { post: { summary: 'فتح وردية كاشير جديدة', responses: { '201': { description: 'Shift Opened' } } } },
        '/shifts/{id}/close': { post: { summary: 'إغلاق الوردية (لا تعديل بعدها)', responses: { '200': { description: 'Shift Closed' } } } },
        '/sales': { post: { summary: 'إنشاء فاتورة بيع مع Idempotency-Key', responses: { '201': { description: 'Invoice Created' } } } },
        '/sync': { post: { summary: 'مزامنة طابور العمليات من وضع عدم الاتصال', responses: { '200': { description: 'Batch Sync Result' } } } },
        '/labels/print-raw': { post: { summary: 'إرسال أوامر ZPL/EPL/TSPL مباشرة إلى طابعة الشبكة IP:9100', responses: { '200': { description: 'Dispatch Result' } } } },
      },
    });
  });

  // Landlord endpoints
  app.get('/api/v1/tenants', rateLimiter, (_req, res) => {
    res.json({ success: true, data: db.tenants });
  });

  app.post('/api/v1/tenants', rateLimiter, (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin']);
    if (!caller) return;
    const body = req.body;
    if (!body?.name || !body?.slug) {
      res.status(422).json({ success: false, message: 'اسم الشركة والرمز مطلوبان.' });
      return;
    }
    const id = `tenant_${body.slug}_${Date.now().toString(36)}`;
    const newTenant = {
      id,
      name: body.name,
      slug: body.slug,
      domain: `${body.slug}.mizan-pos.local`,
      plan: body.plan || 'starter',
      status: 'active' as const,
      isolationMode: body.isolationMode || 'shared_db',
      subscriptionEndsAt: body.subscriptionEndsAt || '2027-12-31',
      vapidPublicKey: `B${Math.random().toString(36).slice(2, 18).toUpperCase()}VAPID${Date.now()}`,
      vapidPrivateKeyMasked: '••••••••••••••NewKey',
      logoSvgColor: body.logoSvgColor || '#0F766E',
      settings: structuredClone(INITIAL_SEED.tenants[0].settings),
      createdAt: new Date().toISOString(),
    };
    db.tenants.push(newTenant);
    const mainBranch = {
      id: `br_${body.slug}_main`,
      tenantId: id,
      name: 'الفرع الرئيسي',
      code: `${body.slug.toUpperCase().slice(0, 3)}-01`,
      phone: '+965 2000 0000',
      address: 'الفرع الرئيسي',
      printerIp: '192.168.1.200',
      active: true,
    };
    db.branches.push(mainBranch);
    if (!Array.isArray(db.warehouses)) db.warehouses = [];
    db.warehouses.push(buildDefaultWarehouseForBranch(mainBranch));
    db.paymentMethods.push({
      id: `pm_${body.slug}_cash`,
      tenantId: id,
      name: 'نقدي',
      type: 'cash',
      active: true,
      sortOrder: 1,
    });
    saveStore();
    res.status(201).json({ success: true, data: newTenant });
  });

  app.post('/api/v1/tenants/:id/reset', rateLimiter, (req, res) => {
    const { id } = req.params;
    const caller = requireVerifiedSession(req, res, id, ['super_admin']);
    if (!caller) return;
    const { targets } = req.body as { targets: string[] };
    if (!Array.isArray(targets)) {
      res.status(422).json({ success: false, message: 'يرجى تحديد العناصر المطلوب تصفيرها.' });
      return;
    }
    if (targets.includes('invoices')) {
      db.invoices = db.invoices.filter((i) => i.tenantId !== id);
    }
    if (targets.includes('shifts')) {
      db.shifts = db.shifts.filter((s) => s.tenantId !== id);
    }
    if (targets.includes('products')) {
      db.products = db.products.filter((p) => p.tenantId !== id);
    }
    if (targets.includes('notifications')) {
      db.notifications = db.notifications.filter((n) => n.tenantId !== id);
    }
    if (targets.includes('warehouseInvoices')) {
      db.warehouseInvoices = db.warehouseInvoices.filter((w) => w.tenantId !== id);
    }
    if (targets.includes('accountingVouchers')) {
      db.accountingVouchers = db.accountingVouchers.filter((a) => a.tenantId !== id);
    }
    saveStore();
    res.json({ success: true, message: 'تم تنفيذ إعادة الضبط الانتقائية بنجاح.' });
  });

  // =========================================================================
  // REAL-TIME SSE EVENTS & SERVER AUDIT HELPERS
  // =========================================================================
  const sseClientsByTenant = new Map<string, Set<express.Response>>();

  const getTenantRevision = (tenantId: string): number => {
    if (!db.stateRevisions) db.stateRevisions = {};
    return Number(db.stateRevisions[tenantId] || 1);
  };

  const bumpTenantRevision = (tenantId: string): number => {
    if (!db.stateRevisions) db.stateRevisions = {};
    const next = getTenantRevision(tenantId) + 1;
    db.stateRevisions[tenantId] = next;
    return next;
  };

  const broadcastTenantEvent = (
    tenantId: string,
    event: string,
    payload: Record<string, unknown>
  ): void => {
    const clients = sseClientsByTenant.get(tenantId);
    if (!clients || clients.size === 0) return;
    const msg = `event: ${event}\ndata: ${JSON.stringify({ ...payload, ts: new Date().toISOString() })}\n\n`;
    for (const clientRes of clients) {
      try {
        clientRes.write(msg);
      } catch {
        clients.delete(clientRes);
      }
    }
  };

  const appendServerAuditLog = (
    tenantId: string,
    action: string,
    entity: string,
    entityId: string,
    userId = 'system',
    userName = 'النظام',
    beforeSummary?: string,
    afterSummary?: string
  ): void => {
    if (!Array.isArray(db.auditLogs)) db.auditLogs = [];
    const detailsParts = [
      entityId ? `[${entityId}]` : '',
      afterSummary || beforeSummary || entity,
    ].filter(Boolean);
    db.auditLogs.unshift({
      id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tenantId,
      userId,
      userName,
      action,
      entity,
      details: detailsParts.join(' '),
      createdAt: new Date().toISOString(),
    });
    if (db.auditLogs.length > 1000) {
      db.auditLogs = db.auditLogs.slice(0, 1000);
    }
  };

  app.get('/api/v1/events', resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let set = sseClientsByTenant.get(tenantId);
    if (!set) {
      set = new Set();
      sseClientsByTenant.set(tenantId, set);
    }
    set.add(res);

    res.write(
      `event: connected\ndata: ${JSON.stringify({ tenantId, revision: getTenantRevision(tenantId), ts: new Date().toISOString() })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      set?.delete(res);
      if (set && set.size === 0) {
        sseClientsByTenant.delete(tenantId);
      }
    });
  });

  app.get('/api/v1/audit-logs', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, [
      'super_admin',
      'tenant_admin',
      'branch_manager',
    ]);
    if (!caller) return;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 80)));
    const q = String(req.query.q || '').trim().toLowerCase();
    const list = (db.auditLogs || [])
      .filter((a) => a.tenantId === tenantId)
      .filter((a) => {
        if (!q) return true;
        return (
          (a.action || '').toLowerCase().includes(q) ||
          (a.entity || '').toLowerCase().includes(q) ||
          (a.userName || '').toLowerCase().includes(q) ||
          (a.details || '').toLowerCase().includes(q)
        );
      })
      .slice(0, limit);
    res.json({ success: true, data: list, total: list.length });
  });

  app.post('/api/v1/audit-logs', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const body = req.body || {};
    const action = String(body.action || '').trim().slice(0, 80);
    const entity = String(body.entity || '').trim().slice(0, 80);
    if (!action || !entity) {
      res.status(422).json({ success: false, message: 'بيانات سجل التدقيق غير مكتملة.' });
      return;
    }
    appendServerAuditLog(
      tenantId,
      action,
      entity,
      String(body.entityId || '').slice(0, 120),
      caller.id,
      caller.name,
      body.beforeSummary ? String(body.beforeSummary).slice(0, 300) : undefined,
      body.afterSummary ? String(body.afterSummary).slice(0, 300) : undefined
    );
    saveStore();
    res.status(201).json({ success: true });
  });

  app.get('/api/v1/admin/backup', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;

    const data = {
      tenant: db.tenants.find((t) => t.id === tenantId),
      branches: db.branches.filter((b) => b.tenantId === tenantId),
      warehouses: (db.warehouses || []).filter((w) => w.tenantId === tenantId),
      users: db.users.filter((u) => u.tenantId === tenantId).map(sanitizeUserForClient),
      categories: db.categories.filter((c) => c.tenantId === tenantId),
      units: db.units.filter((u) => u.tenantId === tenantId),
      products: db.products.filter((p) => p.tenantId === tenantId),
      paymentMethods: db.paymentMethods.filter((pm) => pm.tenantId === tenantId),
      salesReps: (db.salesReps || []).filter((sr) => sr.tenantId === tenantId),
      salesRepCommissionSchemes: (db.salesRepCommissionSchemes || []).filter((sc) => sc.tenantId === tenantId),
      customers: db.customers.filter((c) => c.tenantId === tenantId),
      shifts: db.shifts.filter((s) => s.tenantId === tenantId),
      invoices: db.invoices.filter((i) => i.tenantId === tenantId),
      installmentPlans: (db.installmentPlans || []).filter((p) => p.tenantId === tenantId),
      quotations: (db.quotations || []).filter((q) => String(q.tenantId || '') === tenantId),
      loyaltyTxs: (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') === tenantId),
      roleTemplates: (db.roleTemplates || []).filter((rt) => !rt.tenantId || String(rt.tenantId) === tenantId || String(rt.tenantId) === 'global'),
      suppliers: db.suppliers.filter((s) => s.tenantId === tenantId),
      purchases: db.purchases.filter((p) => p.tenantId === tenantId),
      warehouseInvoices: db.warehouseInvoices.filter((w) => w.tenantId === tenantId),
      expenses: db.expenses.filter((e) => e.tenantId === tenantId),
      accountingVouchers: db.accountingVouchers.filter((a) => a.tenantId === tenantId),
      storeSettings: db.storeSettings?.[tenantId] || { ...DEFAULT_STORE_SETTINGS },
      storeSlides: (db.storeSlides || []).filter((s) => s.tenantId === tenantId),
      storeOffers: (db.storeOffers || []).filter((o) => o.tenantId === tenantId),
      storeCoupons: (db.storeCoupons || []).filter((c) => c.tenantId === tenantId),
      storeDeliveryZones: (db.storeDeliveryZones || []).filter((z) => z.tenantId === tenantId),
      storeDrivers: (db.storeDrivers || []).filter((d) => d.tenantId === tenantId),
      storeOrders: (db.storeOrders || []).filter((o) => o.tenantId === tenantId),
    };
    const serialized = JSON.stringify(data);
    const checksum = crypto.createHash('sha256').update(serialized).digest('hex');

    appendServerAuditLog(
      tenantId,
      'backup.export',
      'backup',
      tenantId,
      caller?.id || 'system',
      caller?.name || 'النظام',
      undefined,
      `تصدير نسخة احتياطية (${data.products.length} منتج، ${data.invoices.length} فاتورة، ${data.storeOrders.length} طلب متجر)`
    );
    saveStore();

    res.json({
      success: true,
      meta: {
        tenantId,
        version: '1.0.0',
        revision: getTenantRevision(tenantId),
        createdAt: new Date().toISOString(),
        checksum,
        counts: {
          branches: data.branches.length,
          products: data.products.length,
          customers: data.customers.length,
          invoices: data.invoices.length,
          shifts: data.shifts.length,
          storeOrders: data.storeOrders.length,
        },
      },
      data,
    });
  });

  app.post('/api/v1/admin/backup/verify', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const body = req.body as { meta?: { checksum?: string; version?: string; createdAt?: string }; data?: Record<string, unknown> };
    if (!body || !body.data || typeof body.data !== 'object') {
      res.status(422).json({ success: false, valid: false, message: 'ملف النسخة الاحتياطية غير صالح.' });
      return;
    }
    const serialized = JSON.stringify(body.data);
    const computedChecksum = crypto.createHash('sha256').update(serialized).digest('hex');
    const checksumMatch = !body.meta?.checksum || body.meta.checksum === computedChecksum;
    const d = body.data as Record<string, unknown[]>;
    const counts = {
      branches: Array.isArray(d.branches) ? d.branches.length : 0,
      products: Array.isArray(d.products) ? d.products.length : 0,
      customers: Array.isArray(d.customers) ? d.customers.length : 0,
      invoices: Array.isArray(d.invoices) ? d.invoices.length : 0,
      shifts: Array.isArray(d.shifts) ? d.shifts.length : 0,
      storeOrders: Array.isArray(d.storeOrders) ? d.storeOrders.length : 0,
    };
    res.json({
      success: true,
      valid: checksumMatch && counts.branches >= 0,
      checksumMatch,
      computedChecksum,
      createdAt: body.meta?.createdAt || null,
      counts,
      message: checksumMatch
        ? 'تم التحقق من سلامة النسخة الاحتياطية وبصمة SHA-256 مطابقة.'
        : 'تحذير: بنية الملف مقروءة لكن بصمة التحقق غير مطابقة (قد يكون الملف عُدّل يدوياً).',
    });
  });

  // Tenant-scoped Bootstrap
  app.get('/api/v1/bootstrap', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    res.json({
      success: true,
      revision: getTenantRevision(tenantId),
      data: {
        tenant: db.tenants.find((t) => t.id === tenantId),
        branches: db.branches.filter((b) => b.tenantId === tenantId),
        warehouses: (db.warehouses || []).filter((w) => w.tenantId === tenantId),
        users: db.users.filter((u) => u.tenantId === tenantId).map(sanitizeUserForClient),
        categories: db.categories.filter((c) => c.tenantId === tenantId),
        units: db.units.filter((u) => u.tenantId === tenantId),
        products: db.products.filter((p) => p.tenantId === tenantId),
        paymentMethods: db.paymentMethods.filter((pm) => pm.tenantId === tenantId),
        salesReps: (db.salesReps || []).filter((sr) => sr.tenantId === tenantId),
        salesRepCommissionSchemes: (db.salesRepCommissionSchemes || []).filter((sc) => sc.tenantId === tenantId),
        customers: db.customers.filter((c) => c.tenantId === tenantId),
        shifts: db.shifts.filter((s) => s.tenantId === tenantId),
        invoices: db.invoices.filter((i) => i.tenantId === tenantId),
        installmentPlans: (db.installmentPlans || []).filter((p) => p.tenantId === tenantId),
        quotations: (db.quotations || []).filter((q) => String(q.tenantId || '') === tenantId),
        loyaltyTxs: (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') === tenantId),
        roleTemplates: (db.roleTemplates || []).filter((rt) => !rt.tenantId || String(rt.tenantId) === tenantId || String(rt.tenantId) === 'global'),
        suppliers: db.suppliers.filter((s) => s.tenantId === tenantId),
        purchases: db.purchases.filter((p) => p.tenantId === tenantId),
        warehouseInvoices: db.warehouseInvoices.filter((w) => w.tenantId === tenantId),
        expenses: db.expenses.filter((e) => e.tenantId === tenantId),
        accountingVouchers: db.accountingVouchers.filter((a) => a.tenantId === tenantId),
        labelTemplates: db.labelTemplates.filter((t) => t.tenantId === tenantId),
        printJobs: db.printJobs.filter((p) => p.tenantId === tenantId),
        pushRules: db.pushRules,
        pushSubscriptions: db.pushSubscriptions.filter((s) => s.tenantId === tenantId),
        notifications: db.notifications.filter((n) => n.tenantId === tenantId),
        apiKeys: db.apiKeys.filter((k) => k.tenantId === tenantId),
        webhooks: db.webhooks.filter((w) => w.tenantId === tenantId),
        auditLogs: db.auditLogs.filter((a) => a.tenantId === tenantId),
        conflicts: db.conflicts.filter((c) => c.tenantId === tenantId),
        storeSettings: db.storeSettings?.[tenantId] || { ...DEFAULT_STORE_SETTINGS },
        storeSlides: (db.storeSlides || []).filter((s) => s.tenantId === tenantId),
        storeOffers: (db.storeOffers || []).filter((o) => o.tenantId === tenantId),
        storeCoupons: (db.storeCoupons || []).filter((c) => c.tenantId === tenantId),
        storeDeliveryZones: (db.storeDeliveryZones || []).filter((z) => z.tenantId === tenantId),
        storeDrivers: (db.storeDrivers || []).filter((d) => d.tenantId === tenantId),
        storeCustomers: (db.storeCustomers || []).filter((c) => c.tenantId === tenantId).map((c) => ({
          id: c.id,
          tenantId: c.tenantId,
          name: c.name,
          phone: c.phone,
          email: c.email,
          address: c.address,
          zoneId: c.zoneId,
          savedAddresses: Array.isArray(c.savedAddresses) ? c.savedAddresses : [],
          createdAt: c.createdAt,
        })),
        storeOrders: (db.storeOrders || []).filter((o) => o.tenantId === tenantId),
      },
    });
  });

  // Save full tenant state snapshot (strictly enforces tenant & user isolation)
  app.put('/api/v1/tenant-state', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const reqUserId = req.headers['x-user-id'] as string | undefined;
    const reqSessionId = req.headers['x-session-id'] as string | undefined;
    const callerUser = reqUserId
      ? db.users.find((u) => u.id === reqUserId && u.tenantId === tenantId)
      : undefined;

    if (reqUserId) {
      if (!callerUser || callerUser.active === false) {
        res.status(403).json({
          success: false,
          code: 'USER_FORBIDDEN',
          message: 'الحساب غير مصرح له بالوصول إلى بيانات هذه الشركة.',
        });
        return;
      }
      if (reqSessionId) {
        const active = db.activeSessions[reqUserId];
        if (!active || active.sessionId !== reqSessionId) {
          res.status(401).json({
            success: false,
            code: 'SESSION_REPLACED',
            message: 'تم تسجيل الدخول بحسابك من جهاز آخر، تم إنهاء هذه الجلسة تلقائياً.',
            activeDeviceLabel: active?.deviceLabel,
          });
          return;
        }
      }
    }

    const tenantHasUsers = db.users.some((u) => u.tenantId === tenantId);
    if (tenantHasUsers && !callerUser) {
      res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'يلزم تسجيل الدخول لحفظ التعديلات على النظام.',
      });
      return;
    }

    const isPrivileged =
      Boolean(callerUser) &&
      (callerUser!.role === 'super_admin' ||
        callerUser!.role === 'tenant_admin' ||
        callerUser!.role === 'branch_manager');

    const payload = req.body as Partial<AppSeedBundle> & {
      installmentPlans?: InstallmentPlan[];
      quotations?: Array<Record<string, unknown>>;
      loyaltyTxs?: Array<Record<string, unknown>>;
      roleTemplates?: Array<Record<string, unknown>>;
      salesRepCommissionSchemes?: SalesRepCommissionScheme[];
    };
    const mergeByTenant = <T extends { tenantId: string }>(existing: T[], incoming?: T[]) => {
      if (!Array.isArray(incoming)) return existing;
      return [...existing.filter((x) => x.tenantId !== tenantId), ...incoming.map((x) => ({ ...x, tenantId }))];
    };

    // For non-privileged users (e.g., cashier), protect other users' records from accidental/malicious overwrite
    const mergeUserIsolated = <T extends { tenantId: string; id: string; userId?: string }>(
      existing: T[],
      incoming?: T[]
    ) => {
      if (!Array.isArray(incoming)) return existing;
      if (isPrivileged || !callerUser) return mergeByTenant(existing, incoming);
      const otherTenants = existing.filter((x) => x.tenantId !== tenantId);
      const otherUsersInTenant = existing.filter(
        (x) => x.tenantId === tenantId && x.userId && x.userId !== callerUser.id
      );
      const callerRecords = incoming
        .filter((x) => !x.userId || x.userId === callerUser.id)
        .map((x) => ({ ...x, tenantId, userId: x.userId || callerUser.id }));
      return [...otherTenants, ...otherUsersInTenant, ...callerRecords];
    };

    if (isPrivileged && Array.isArray(payload.tenants)) {
      const updated = payload.tenants.find((t) => t.id === tenantId);
      if (updated) {
        const protectedCoa = Array.isArray(updated.settings?.chartOfAccounts)
          ? updated.settings.chartOfAccounts.map((acc) =>
              acc.id === 'coa_320104_del' || acc.systemKey === 'delivery_revenue'
                ? {
                    ...acc,
                    id: 'coa_320104_del',
                    code: '320104',
                    parentId: 'coa_3201',
                    type: 'revenue' as const,
                    normalBalance: 'credit' as const,
                    isGroup: false,
                    systemKey: 'delivery_revenue' as const,
                    closingSection: 'profit_loss' as const,
                    isSystem: true,
                    active: true,
                  }
                : acc
            )
          : updated.settings?.chartOfAccounts;
        const safeUpdated = {
          ...updated,
          settings: {
            ...updated.settings,
            ...(protectedCoa ? { chartOfAccounts: protectedCoa } : {}),
          },
        };
        db.tenants = db.tenants.map((t) => (t.id === tenantId ? safeUpdated : t));
      }
    }
    if (isPrivileged) {
      db.branches = mergeByTenant(db.branches, payload.branches);
      db.warehouses = mergeByTenant(db.warehouses || [], payload.warehouses);
      if (Array.isArray(payload.users)) {
        const existingUsersMap = new Map(
          db.users.filter((u) => u.tenantId === tenantId).map((u) => [u.id, u])
        );
        const mergedUsers: ServerUser[] = payload.users.map((u) => {
          const prev = existingUsersMap.get(u.id);
          const cleanPin = String(u.pinCode || '').trim();
          const pinHash =
            cleanPin && /^\d{4,10}$/.test(cleanPin) ? hashUserPin(cleanPin) : prev?.pinHash;
          return {
            ...u,
            tenantId,
            pinCode: '',
            pinHash,
          };
        });
        db.users = [...db.users.filter((u) => u.tenantId !== tenantId), ...mergedUsers];
      }
      db.paymentMethods = mergeByTenant(db.paymentMethods, payload.paymentMethods);
      db.apiKeys = mergeByTenant(db.apiKeys, payload.apiKeys);
      db.webhooks = mergeByTenant(db.webhooks, payload.webhooks);
      if (Array.isArray(payload.pushRules)) db.pushRules = payload.pushRules;
      if (Array.isArray(payload.roleTemplates)) {
        db.roleTemplates = payload.roleTemplates.map((rt) => ({
          ...rt,
          tenantId: rt.tenantId || tenantId,
        }));
      }
    }
    db.categories = mergeByTenant(db.categories, payload.categories);
    db.units = mergeByTenant(db.units, payload.units);
    db.products = mergeByTenant(db.products, payload.products);
    db.salesReps = mergeByTenant(db.salesReps || [], payload.salesReps);
    if (Array.isArray(payload.salesRepCommissionSchemes)) {
      db.salesRepCommissionSchemes = mergeByTenant(
        db.salesRepCommissionSchemes || [],
        payload.salesRepCommissionSchemes
      );
    }
    db.customers = mergeByTenant(db.customers, payload.customers);
    if (Array.isArray(payload.installmentPlans)) {
      db.installmentPlans = mergeByTenant(db.installmentPlans || [], payload.installmentPlans);
    }
    if (Array.isArray(payload.quotations)) {
      db.quotations = [
        ...(db.quotations || []).filter((q) => String(q.tenantId || '') !== tenantId),
        ...payload.quotations.map((q) => ({ ...q, tenantId })),
      ];
    }
    if (Array.isArray(payload.loyaltyTxs)) {
      db.loyaltyTxs = [
        ...(db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') !== tenantId),
        ...payload.loyaltyTxs.map((tx) => ({ ...tx, tenantId })),
      ];
    }
    db.shifts = mergeUserIsolated(db.shifts, payload.shifts);
    if (Array.isArray(payload.invoices)) {
      const seenUuids = new Set<string>();
      const dedupedInvoices = payload.invoices.filter((inv) => {
        const key = inv.uuid || inv.id;
        if (seenUuids.has(key)) return false;
        seenUuids.add(key);
        return true;
      });
      db.invoices = mergeUserIsolated(db.invoices, dedupedInvoices);
    }
    db.suppliers = mergeByTenant(db.suppliers, payload.suppliers);
    db.purchases = mergeByTenant(db.purchases, payload.purchases);
    db.warehouseInvoices = mergeByTenant(db.warehouseInvoices, payload.warehouseInvoices);
    db.expenses = mergeUserIsolated(db.expenses, payload.expenses);
    db.accountingVouchers = mergeUserIsolated(db.accountingVouchers, payload.accountingVouchers);
    db.labelTemplates = mergeByTenant(db.labelTemplates, payload.labelTemplates);
    db.printJobs = mergeByTenant(db.printJobs, payload.printJobs);
    db.pushSubscriptions = mergeByTenant(db.pushSubscriptions, payload.pushSubscriptions);
    db.notifications = mergeByTenant(db.notifications, payload.notifications);
    db.auditLogs = mergeByTenant(db.auditLogs, payload.auditLogs);
    if (isPrivileged) {
      if (payload.storeSettings && typeof payload.storeSettings === 'object') {
        const incomingSettings = (payload.storeSettings as Record<string, unknown>)[tenantId];
        if (incomingSettings && typeof incomingSettings === 'object') {
          const rawSettings = incomingSettings as typeof DEFAULT_STORE_SETTINGS & {
            customAlertSoundDataUrl?: unknown;
            customAlertSoundName?: unknown;
          };
          const rawAudio =
            typeof rawSettings.customAlertSoundDataUrl === 'string'
              ? rawSettings.customAlertSoundDataUrl.trim()
              : '';
          const safeAudio =
            rawAudio &&
            rawAudio.length <= 3_500_000 &&
            /^data:audio\/[a-z0-9.+-]+;base64,/i.test(rawAudio)
              ? rawAudio
              : undefined;
          const safeAudioName =
            safeAudio && typeof rawSettings.customAlertSoundName === 'string'
              ? rawSettings.customAlertSoundName.trim().slice(0, 120)
              : undefined;
          db.storeSettings = {
            ...(db.storeSettings || {}),
            [tenantId]: {
              ...DEFAULT_STORE_SETTINGS,
              ...rawSettings,
              customAlertSoundDataUrl: safeAudio,
              customAlertSoundName: safeAudioName,
            },
          };
        }
      }
      db.storeSlides = mergeByTenant(db.storeSlides || [], payload.storeSlides);
      db.storeOffers = mergeByTenant(db.storeOffers || [], payload.storeOffers);
      db.storeCoupons = mergeByTenant(db.storeCoupons || [], payload.storeCoupons);
      if (Array.isArray(payload.storeDeliveryZones)) {
        const enforceProtectedAccount = (z: StoreDeliveryZone): StoreDeliveryZone => ({
          ...z,
          tenantId,
          accountId: 'coa_320104_del',
          accountCode: '320104',
          accountName: z.accountName || 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
        });
        const callerBranchScope =
          callerUser && callerUser.role !== 'super_admin' && callerUser.branchId && callerUser.branchId !== 'all'
            ? callerUser.branchId
            : null;
        if (callerBranchScope) {
          const otherTenants = (db.storeDeliveryZones || []).filter((z) => z.tenantId !== tenantId);
          const otherBranches = (db.storeDeliveryZones || []).filter(
            (z) => z.tenantId === tenantId && z.branchId !== callerBranchScope
          );
          const incomingBranchZones = payload.storeDeliveryZones
            .filter((z) => z.branchId === callerBranchScope)
            .map(enforceProtectedAccount);
          db.storeDeliveryZones = [...otherTenants, ...otherBranches, ...incomingBranchZones];
        } else {
          db.storeDeliveryZones = mergeByTenant(
            db.storeDeliveryZones || [],
            payload.storeDeliveryZones.map(enforceProtectedAccount)
          );
        }
      }
      db.storeDrivers = mergeByTenant(db.storeDrivers || [], payload.storeDrivers);
    }
    if (Array.isArray(payload.storeOrders)) {
      db.storeOrders = mergeByTenant(db.storeOrders || [], payload.storeOrders);
    }

    const expectedRevRaw = req.headers['x-expected-revision'];
    const clientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const currentRev = getTenantRevision(tenantId);
    let conflictWarning: string | undefined;
    if (expectedRevRaw !== undefined && expectedRevRaw !== '') {
      const expectedRev = Number(expectedRevRaw);
      if (Number.isFinite(expectedRev) && expectedRev > 0 && expectedRev < currentRev) {
        conflictWarning = 'تم تحديث البيانات من جهاز آخر قبل حفظك؛ تم دمج التغييرات مع تسجيل رقم نسخة محدث.';
      }
    }

    const nextRev = bumpTenantRevision(tenantId);
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId,
      keys: Object.keys(payload || {}),
      actorId: callerUser?.id || 'system',
    });
    res.json({
      success: true,
      revision: nextRev,
      ...(conflictWarning ? { conflictWarning } : {}),
    });
  });

  // =========================================================================
  // FAST TARGETED DELTA SYNC ENDPOINTS (Installments, Quotations, Loyalty, Roles)
  // Avoids full tenant-state snapshot rewrites for speed & conflict safety
  // =========================================================================
  app.get('/api/v1/installments', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const plans = (db.installmentPlans || []).filter((p) => p.tenantId === tenantId);
    const scoped =
      caller.role === 'sales_rep' && caller.salesRepId
        ? plans.filter((p) => p.salesRepId === caller.salesRepId)
        : plans;
    res.json({ success: true, data: scoped });
  });

  app.put('/api/v1/installments', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    if (caller.role === 'sales_rep') {
      res.status(403).json({ success: false, message: 'حساب المندوب للقراءة فقط في خطط التقسيط.' });
      return;
    }
    const incoming = req.body?.plans;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة خطط التقسيط مطلوبة.' });
      return;
    }
    const others = (db.installmentPlans || []).filter((p) => p.tenantId !== tenantId);
    db.installmentPlans = [...others, ...incoming.map((p: InstallmentPlan) => ({ ...p, tenantId }))];
    const nextRev = bumpTenantRevision(tenantId);
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', { revision: nextRev, keys: ['installmentPlans'], actorId: caller.id });
    res.json({ success: true, revision: nextRev, count: incoming.length });
  });

  app.get('/api/v1/quotations', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const list = (db.quotations || []).filter((q) => String(q.tenantId || '') === tenantId);
    res.json({ success: true, data: list });
  });

  app.put('/api/v1/quotations', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const incoming = req.body?.quotations;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة عروض الأسعار مطلوبة.' });
      return;
    }
    const others = (db.quotations || []).filter((q) => String(q.tenantId || '') !== tenantId);
    db.quotations = [...others, ...incoming.map((q: Record<string, unknown>) => ({ ...q, tenantId }))];
    saveStore();
    res.json({ success: true, count: incoming.length });
  });

  app.get('/api/v1/loyalty-txs', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const list = (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') === tenantId);
    res.json({ success: true, data: list });
  });

  app.put('/api/v1/loyalty-txs', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const incoming = req.body?.loyaltyTxs;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة حركات الولاء مطلوبة.' });
      return;
    }
    const others = (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') !== tenantId);
    db.loyaltyTxs = [...others, ...incoming.map((tx: Record<string, unknown>) => ({ ...tx, tenantId }))];
    saveStore();
    res.json({ success: true, count: incoming.length });
  });

  app.put('/api/v1/role-templates', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const incoming = req.body?.roleTemplates;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قوالب الصلاحيات مطلوبة.' });
      return;
    }
    db.roleTemplates = incoming.map((rt: Record<string, unknown>) => ({
      ...rt,
      tenantId: rt.tenantId || tenantId,
    }));
    saveStore();
    res.json({ success: true, count: incoming.length });
  });

  // =========================================================================
  // DELIVERY ZONES API (Branch-scoped + Accounting Account Linked)
  // =========================================================================
  const canManageDeliveryZones = (caller: User): boolean => {
    if (caller.role === 'super_admin' || caller.role === 'tenant_admin' || caller.role === 'branch_manager') {
      return true;
    }
    const perms = Array.isArray(caller.customPermissions) ? caller.customPermissions : [];
    return perms.includes('catalog.manage') || perms.includes('store.delivery');
  };

  const sanitizeDeliveryZoneInput = (
    raw: Partial<StoreDeliveryZone>,
    tenantId: string,
    forcedBranchId?: string
  ): StoreDeliveryZone | null => {
    const village = String(raw.village || raw.name || '').trim().slice(0, 120);
    const name = String(raw.name || village).trim().slice(0, 120);
    const governorate = raw.governorate ? String(raw.governorate).trim().slice(0, 120) : undefined;
    const district = raw.district ? String(raw.district).trim().slice(0, 120) : undefined;
    const branchId = forcedBranchId || String(raw.branchId || '').trim();
    if (!name || !branchId) return null;
    const branchExists = db.branches.some((b) => b.tenantId === tenantId && b.id === branchId);
    if (!branchExists) return null;
    const fee = Math.max(0, Number(raw.fee || 0));
    const estimatedMinutes = Math.max(5, Math.min(1440, Math.round(Number(raw.estimatedMinutes || 45))));
    const minOrderAmount = Math.max(0, Number(raw.minOrderAmount || 0));
    const freeDeliveryThreshold = Math.max(0, Number(raw.freeDeliveryThreshold || 0));
    const tenantObj = db.tenants.find((t) => t.id === tenantId);
    const customDelAcc = tenantObj?.settings?.chartOfAccounts?.find(
      (a) => a.id === 'coa_320104_del' || a.systemKey === 'delivery_revenue'
    );
    return {
      id: raw.id ? String(raw.id).trim() : `zone_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tenantId,
      branchId,
      code: raw.code ? String(raw.code).trim().slice(0, 40) : undefined,
      governorateId: raw.governorateId ? String(raw.governorateId).trim().slice(0, 80) : undefined,
      governorate,
      districtId: raw.districtId ? String(raw.districtId).trim().slice(0, 80) : undefined,
      district,
      village: village || name,
      name,
      fee: Number.isFinite(fee) ? fee : 0,
      estimatedMinutes: Number.isFinite(estimatedMinutes) ? estimatedMinutes : 45,
      minOrderAmount: Number.isFinite(minOrderAmount) ? minOrderAmount : 0,
      freeDeliveryThreshold: Number.isFinite(freeDeliveryThreshold) ? freeDeliveryThreshold : 0,
      accountId: 'coa_320104_del',
      accountCode: '320104',
      accountName: customDelAcc?.name?.trim() || 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
      active: raw.active !== false,
      updatedAt: new Date().toISOString(),
    };
  };

  app.get('/api/v1/delivery-zones', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const requestedBranchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const isAllBranchRole =
      caller.role === 'super_admin' || caller.role === 'tenant_admin' || caller.branchId === 'all';
    const list = (db.storeDeliveryZones || []).filter((z) => {
      if (z.tenantId !== tenantId) return false;
      if (!isAllBranchRole && z.branchId !== caller.branchId) return false;
      if (requestedBranchId && requestedBranchId !== 'all' && z.branchId !== requestedBranchId) return false;
      return true;
    });
    res.json({ success: true, data: list });
  });

  app.put('/api/v1/delivery-zones', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    if (!canManageDeliveryZones(caller)) {
      res.status(403).json({ success: false, message: 'ليست لديك صلاحية إدارة مناطق ورسوم التوصيل.' });
      return;
    }
    const incoming = req.body?.zones;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة مناطق التوصيل مطلوبة.' });
      return;
    }
    const isAllBranchRole =
      caller.role === 'super_admin' || caller.role === 'tenant_admin' || caller.branchId === 'all';
    const scopedBranchId = isAllBranchRole
      ? typeof req.body?.branchId === 'string' && req.body.branchId !== 'all'
        ? req.body.branchId.trim()
        : undefined
      : caller.branchId;

    const sanitized = incoming
      .map((item) => sanitizeDeliveryZoneInput(item as Partial<StoreDeliveryZone>, tenantId, scopedBranchId))
      .filter((z): z is StoreDeliveryZone => Boolean(z));

    const existingOtherTenants = (db.storeDeliveryZones || []).filter((z) => z.tenantId !== tenantId);
    if (scopedBranchId) {
      const otherBranchesInTenant = (db.storeDeliveryZones || []).filter(
        (z) => z.tenantId === tenantId && z.branchId !== scopedBranchId
      );
      db.storeDeliveryZones = [...existingOtherTenants, ...otherBranchesInTenant, ...sanitized];
    } else {
      db.storeDeliveryZones = [...existingOtherTenants, ...sanitized];
    }

    const nextRev = bumpTenantRevision(tenantId);
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      keys: ['storeDeliveryZones'],
      actorId: caller.id,
    });
    res.json({ success: true, revision: nextRev, count: sanitized.length, data: sanitized });
  });

  app.delete('/api/v1/delivery-zones/:id', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    if (!canManageDeliveryZones(caller)) {
      res.status(403).json({ success: false, message: 'ليست لديك صلاحية حذف مناطق التوصيل.' });
      return;
    }
    const zoneId = String(req.params.id || '').trim();
    const target = (db.storeDeliveryZones || []).find((z) => z.tenantId === tenantId && z.id === zoneId);
    if (!target) {
      res.status(404).json({ success: false, message: 'منطقة التوصيل غير موجودة.' });
      return;
    }
    const isAllBranchRole =
      caller.role === 'super_admin' || caller.role === 'tenant_admin' || caller.branchId === 'all';
    if (!isAllBranchRole && target.branchId !== caller.branchId) {
      res.status(403).json({ success: false, message: 'لا يمكنك حذف منطقة توصيل تتبع فرعاً آخر.' });
      return;
    }
    db.storeDeliveryZones = (db.storeDeliveryZones || []).filter(
      (z) => !(z.tenantId === tenantId && z.id === zoneId)
    );
    const nextRev = bumpTenantRevision(tenantId);
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      keys: ['storeDeliveryZones'],
      actorId: caller.id,
    });
    res.json({ success: true, revision: nextRev });
  });

  // =========================================================================
  // PUBLIC E-COMMERCE STOREFRONT API (/api/v1/public/store/*)
  // Exposes strictly sanitized public catalog data — ZERO costs, PINs, or secrets
  // =========================================================================
  const hashCustomerPassword = (password: string): string => {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 32).toString('hex');
    return `${salt}:${derived}`;
  };

  const verifyCustomerPassword = (password: string, storedHash?: string): boolean => {
    if (!storedHash || !storedHash.includes(':')) return false;
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const derived = crypto.scryptSync(password, salt, 32);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  };

  const STORE_SESSION_SECRET_PATH = path.join(path.dirname(INSTALL_LOCK_PATH), 'store-session.secret');
  let cachedStoreSessionSecret: string | null = null;
  const getStoreSessionSecret = (): string => {
    if (process.env.STORE_SESSION_SECRET && process.env.STORE_SESSION_SECRET.length >= 16) {
      return process.env.STORE_SESSION_SECRET;
    }
    if (cachedStoreSessionSecret) return cachedStoreSessionSecret;
    try {
      if (fs.existsSync(STORE_SESSION_SECRET_PATH)) {
        const raw = fs.readFileSync(STORE_SESSION_SECRET_PATH, 'utf-8').trim();
        if (raw.length >= 32) {
          cachedStoreSessionSecret = raw;
          return raw;
        }
      }
      const dir = path.dirname(STORE_SESSION_SECRET_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const fresh = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(STORE_SESSION_SECRET_PATH, fresh, { mode: 0o600 });
      cachedStoreSessionSecret = fresh;
      return fresh;
    } catch {
      cachedStoreSessionSecret = crypto.randomBytes(32).toString('hex');
      return cachedStoreSessionSecret;
    }
  };

  const getPasswordVersion = (passwordHash?: string): string =>
    crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);

  const issueStoreCustomerToken = (customer: { id: string; tenantId: string; passwordHash?: string }): string => {
    const payloadObj = {
      cid: customer.id,
      tid: customer.tenantId,
      pv: getPasswordVersion(customer.passwordHash),
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', getStoreSessionSecret()).update(payloadB64).digest('base64url');
    return `${payloadB64}.${sig}`;
  };

  const sanitizeCustomerPublic = (customer: NonNullable<typeof db.storeCustomers>[number]) => ({
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    email: customer.email || '',
    governorate: customer.governorate || '',
    district: customer.district || '',
    village: customer.village || '',
    address: customer.address || '',
    zoneId: customer.zoneId || '',
    savedAddresses: Array.isArray(customer.savedAddresses)
      ? customer.savedAddresses
      : customer.address
      ? [
          {
            id: 'addr_default',
            label: 'العنوان الافتراضي',
            governorate: customer.governorate || '',
            district: customer.district || '',
            village: customer.village || '',
            address: customer.address,
            zoneId: customer.zoneId || '',
            isDefault: true,
          },
        ]
      : [],
    createdAt: customer.createdAt,
  });

  const authenticateStoreCustomer = (req: Request) => {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearer || String(req.headers['x-store-customer-token'] || '').trim();
    if (!token || !token.includes('.')) return null;
    const [payloadB64, sigB64] = token.split('.');
    if (!payloadB64 || !sigB64) return null;
    const expected = crypto.createHmac('sha256', getStoreSessionSecret()).update(payloadB64).digest();
    let provided: Buffer;
    try {
      provided = Buffer.from(sigB64, 'base64url');
    } catch {
      return null;
    }
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        cid?: string;
        tid?: string;
        pv?: string;
        exp?: number;
      };
      if (!parsed.cid || !parsed.tid || !parsed.exp || Date.now() > parsed.exp) return null;
      const customer = (db.storeCustomers || []).find(
        (c) => c.id === parsed.cid && c.tenantId === parsed.tid
      );
      if (!customer) return null;
      if (parsed.pv !== getPasswordVersion(customer.passwordHash)) return null;
      return customer;
    } catch {
      return null;
    }
  };

  const resolvePublicStoreTenant = (slugOrId?: string) => {
    if (slugOrId) {
      const found = db.tenants.find((t) => t.id === slugOrId || t.slug === slugOrId);
      if (found) return found;
    }
    return db.tenants[0];
  };

  app.get('/api/v1/public/store/bootstrap', rateLimiter, (req, res) => {
    const tenant = resolvePublicStoreTenant(String(req.query.tenant || '').trim() || undefined);
    if (!tenant || tenant.status === 'suspended') {
      res.status(404).json({ success: false, message: 'المتجر غير متاح حالياً.' });
      return;
    }
    const settings = db.storeSettings?.[tenant.id] || { ...DEFAULT_STORE_SETTINGS };
    const activeBranches = db.branches
      .filter((b) => b.tenantId === tenant.id && b.active && b.showInStore !== false)
      .map((b) => ({
        id: b.id,
        name: b.name,
        code: b.code,
        phone: b.phone,
        address: b.address,
      }));

    if (!settings.enabled) {
      res.json({
        success: true,
        storeDisabled: true,
        company: {
          id: tenant.id,
          name: tenant.name,
          nameEn: tenant.settings.companyNameEn || '',
          logoDataUrl: tenant.settings.logoDataUrl || '',
          phone: settings.contactPhone || tenant.settings.companyPhone || '',
          whatsappNumber: settings.whatsappNumber || '',
        },
      });
      return;
    }

    const categories = db.categories
      .filter((c) => c.tenantId === tenant.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const units = db.units.filter((u) => u.tenantId === tenant.id);
    const publicOffers = (db.storeOffers || []).filter(
      (o) => o.tenantId === tenant.id && o.showInStore && isOfferActiveNow(o)
    );
    const publicSlides = (db.storeSlides || [])
      .filter((s) => s.tenantId === tenant.id && s.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const publicZones = (db.storeDeliveryZones || []).filter(
      (z) => z.tenantId === tenant.id && z.active
    );

    // Strip internal cost & warehouse internals from public products
    const publicProducts = db.products
      .filter((p) => p.tenantId === tenant.id && p.active && p.showInStore !== false)
      .map((p) => {
        const visibleVariants = p.variants.filter((v) => v.showInStore !== false);
        if (visibleVariants.length === 0) return null;
        return {
          id: p.id,
          categoryId: p.categoryId,
          name: p.name,
          nameEn: p.nameEn || '',
          description: p.description || '',
          imageUrl: p.imageUrl || '',
          branchIds:
            Array.isArray(p.storeBranchIds) && p.storeBranchIds.length > 0
              ? p.storeBranchIds
              : p.branchIds || [],
          isFeatured: Boolean(p.isFeatured || visibleVariants.some((v) => v.isFeatured)),
          createdAt: p.createdAt || '',
          variants: visibleVariants.map((v) => ({
            id: v.id,
            sku: v.sku,
            name: v.name,
            unitId: v.unitId,
            price: v.price,
            stockByBranch: v.stockByBranch || {},
            isFeatured: Boolean(v.isFeatured),
          })),
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);

    // Compute real best-seller counts per productId from completed POS & online invoices (safe aggregate only)
    const soldCounts: Record<string, number> = {};
    for (const inv of db.invoices) {
      if (inv.tenantId !== tenant.id || inv.status !== 'completed' || inv.type !== 'sale') continue;
      for (const it of inv.items || []) {
        soldCounts[it.productId] = (soldCounts[it.productId] || 0) + Number(it.qty || 0);
      }
    }

    // Resolve payment methods from the tenant's actual App Settings, filtered by store visibility toggle
    const tenantPaymentMethods = (db.paymentMethods || []).filter(
      (pm) => pm.tenantId === tenant.id && pm.active
    );
    const hasCustomPmSelection = Array.isArray(settings.enabledPaymentMethodIds);
    const enabledIdSet = hasCustomPmSelection ? new Set(settings.enabledPaymentMethodIds) : null;
    const publicPaymentMethods = tenantPaymentMethods
      .filter((pm) => (!enabledIdSet ? true : enabledIdSet.has(pm.id)))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((pm, idx) => ({
        id: pm.id,
        name: pm.name,
        type: pm.type,
        isDefault: idx === 0,
      }));

    res.json({
      success: true,
      storeDisabled: false,
      company: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        nameEn: tenant.settings.companyNameEn || '',
        logoDataUrl: tenant.settings.logoDataUrl || '',
        currency: tenant.settings.currency,
        decimals: tenant.settings.decimals,
        taxRate: tenant.settings.taxEnabled === false ? 0 : tenant.settings.taxRate,
        phone: settings.contactPhone || tenant.settings.companyPhone || '',
        whatsappNumber: settings.whatsappNumber || tenant.settings.companyPhone || '',
        email: settings.contactEmail || tenant.settings.companyEmail || '',
        address: tenant.settings.companyAddress || '',
        addressEn: tenant.settings.companyAddressEn || '',
        taxNumber: tenant.settings.companyTaxNumber || '',
        commercialReg: tenant.settings.companyCommercialReg || '',
      },
      settings: {
        ...settings,
        customAlertSoundDataUrl: undefined,
        customAlertSoundName: undefined,
      },
      paymentMethods: publicPaymentMethods,
      branches: activeBranches,
      categories,
      units,
      slides: publicSlides,
      offers: publicOffers,
      deliveryZones: publicZones,
      deliveryHierarchy: tenant.settings.deliveryHierarchy || undefined,
      products: publicProducts,
      soldCounts,
    });
  });

  app.post('/api/v1/public/store/register', pinRateLimiter, (req, res) => {
    const { tenantId, name, phone, email, governorate, district, village, address, zoneId, password } = req.body as {
      tenantId?: string;
      name?: string;
      phone?: string;
      email?: string;
      governorate?: string;
      district?: string;
      village?: string;
      address?: string;
      zoneId?: string;
      password?: string;
    };
    const tenant = resolvePublicStoreTenant(tenantId);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'المتجر غير متاح.' });
      return;
    }
    const cleanName = String(name || '').trim().slice(0, 120);
    const cleanPhone = String(phone || '').replace(/[^\d+]/g, '').slice(0, 24);
    const cleanPassword = String(password || '');
    if (cleanName.length < 2 || cleanPhone.length < 6 || cleanPassword.length < 4) {
      res.status(422).json({
        success: false,
        message: 'يرجى إدخال الاسم الكامل، رقم هاتف صحيح، وكلمة مرور (4 أحرف على الأقل).',
      });
      return;
    }
    db.storeCustomers = db.storeCustomers || [];
    const exists = db.storeCustomers.some(
      (c) => c.tenantId === tenant.id && c.phone === cleanPhone
    );
    if (exists) {
      res.status(409).json({ success: false, message: 'رقم الهاتف مسجل بالفعل، يمكنك تسجيل الدخول.' });
      return;
    }
    const cleanAddr = String(address || '').trim().slice(0, 300);
    const cleanZone = String(zoneId || '').trim();
    const matchedZone = cleanZone
      ? (db.storeDeliveryZones || []).find((z) => z.tenantId === tenant.id && z.id === cleanZone)
      : undefined;
    const cleanGov = String(governorate || matchedZone?.governorate || '').trim().slice(0, 120);
    const cleanDist = String(district || matchedZone?.district || '').trim().slice(0, 120);
    const cleanVil = String(village || matchedZone?.village || matchedZone?.name || '').trim().slice(0, 120);
    const newAccount = {
      id: `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tenantId: tenant.id,
      name: cleanName,
      phone: cleanPhone,
      email: String(email || '').trim().slice(0, 160),
      governorate: cleanGov,
      district: cleanDist,
      village: cleanVil,
      address: cleanAddr,
      zoneId: cleanZone,
      savedAddresses: cleanAddr
        ? [
            {
              id: `addr_${Date.now().toString(36)}`,
              label: 'المنزل',
              governorate: cleanGov,
              district: cleanDist,
              village: cleanVil,
              address: cleanAddr,
              zoneId: cleanZone,
              isDefault: true,
            },
          ]
        : [],
      passwordHash: hashCustomerPassword(cleanPassword),
      createdAt: new Date().toISOString(),
    };
    db.storeCustomers.push(newAccount);
    saveStore();
    res.json({
      success: true,
      token: issueStoreCustomerToken(newAccount),
      customer: sanitizeCustomerPublic(newAccount),
    });
  });

  app.post('/api/v1/public/store/login', pinRateLimiter, (req, res) => {
    const { tenantId, phone, password } = req.body as {
      tenantId?: string;
      phone?: string;
      password?: string;
    };
    const tenant = resolvePublicStoreTenant(tenantId);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'المتجر غير متاح.' });
      return;
    }
    const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
    const customer = (db.storeCustomers || []).find(
      (c) => c.tenantId === tenant.id && c.phone === cleanPhone
    );
    if (!customer || !verifyCustomerPassword(String(password || ''), customer.passwordHash)) {
      res.status(401).json({ success: false, message: 'رقم الهاتف أو كلمة المرور غير صحيحة.' });
      return;
    }
    res.json({
      success: true,
      token: issueStoreCustomerToken(customer),
      customer: sanitizeCustomerPublic(customer),
    });
  });

  // Authenticated Store Customer Dashboard Endpoints
  app.get('/api/v1/public/store/account/me', rateLimiter, (req, res) => {
    const customer = authenticateStoreCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.' });
      return;
    }
    const normPhone = customer.phone.replace(/[^\d+]/g, '');
    const tail = normPhone.slice(-8);
    const orders = (db.storeOrders || [])
      .filter((o) => {
        if (o.tenantId !== customer.tenantId) return false;
        if (o.customerId && o.customerId === customer.id) return true;
        const oPhone = String(o.customerPhone || '').replace(/[^\d+]/g, '');
        return Boolean(tail.length >= 6 && oPhone && (oPhone === normPhone || oPhone.endsWith(tail)));
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({
      success: true,
      customer: sanitizeCustomerPublic(customer),
      orders,
    });
  });

  app.put('/api/v1/public/store/account/profile', rateLimiter, (req, res) => {
    const customer = authenticateStoreCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.' });
      return;
    }
    const { name, email } = req.body as { name?: string; email?: string };
    const cleanName = String(name || '').trim().slice(0, 120);
    if (cleanName.length < 2) {
      res.status(422).json({ success: false, message: 'يرجى إدخال اسم صحيح (حرفين على الأقل).' });
      return;
    }
    customer.name = cleanName;
    if (email !== undefined) {
      customer.email = String(email || '').trim().slice(0, 160);
    }
    saveStore();
    res.json({ success: true, customer: sanitizeCustomerPublic(customer) });
  });

  app.put('/api/v1/public/store/account/addresses', rateLimiter, (req, res) => {
    const customer = authenticateStoreCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.' });
      return;
    }
    const { addresses } = req.body as {
      addresses?: Array<{
        id?: string;
        label?: string;
        governorate?: string;
        district?: string;
        village?: string;
        address?: string;
        zoneId?: string;
        notes?: string;
        isDefault?: boolean;
      }>;
    };
    if (!Array.isArray(addresses)) {
      res.status(422).json({ success: false, message: 'صيغة العناوين غير صالحة.' });
      return;
    }
    const tenantZones = (db.storeDeliveryZones || []).filter((z) => z.tenantId === customer.tenantId);
    const cleaned = addresses
      .slice(0, 10)
      .map((a, idx) => {
        const zId = String(a.zoneId || '').slice(0, 80);
        const zMatch = zId ? tenantZones.find((z) => z.id === zId) : undefined;
        return {
          id: String(a.id || `addr_${Date.now().toString(36)}_${idx}`).slice(0, 64),
          label: String(a.label || 'عنوان').trim().slice(0, 60) || 'عنوان',
          governorate: String(a.governorate || zMatch?.governorate || '').trim().slice(0, 120),
          district: String(a.district || zMatch?.district || '').trim().slice(0, 120),
          village: String(a.village || zMatch?.village || zMatch?.name || '').trim().slice(0, 120),
          address: String(a.address || '').trim().slice(0, 300),
          zoneId: zId,
          notes: String(a.notes || '').trim().slice(0, 200),
          isDefault: Boolean(a.isDefault),
        };
      })
      .filter((a) => a.address.length >= 3);

    if (cleaned.length > 0 && !cleaned.some((a) => a.isDefault)) {
      cleaned[0].isDefault = true;
    }
    const def = cleaned.find((a) => a.isDefault);
    customer.savedAddresses = cleaned;
    customer.address = def ? def.address : '';
    customer.zoneId = def ? def.zoneId || '' : '';
    customer.governorate = def ? def.governorate || '' : '';
    customer.district = def ? def.district || '' : '';
    customer.village = def ? def.village || '' : '';
    saveStore();
    res.json({ success: true, customer: sanitizeCustomerPublic(customer) });
  });

  app.post('/api/v1/public/store/account/change-password', pinRateLimiter, (req, res) => {
    const customer = authenticateStoreCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.' });
      return;
    }
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!verifyCustomerPassword(String(currentPassword || ''), customer.passwordHash)) {
      res.status(401).json({ success: false, message: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }
    const cleanNew = String(newPassword || '');
    if (cleanNew.length < 4) {
      res.status(422).json({ success: false, message: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل.' });
      return;
    }
    if (cleanNew === String(currentPassword || '')) {
      res.status(422).json({ success: false, message: 'يرجى اختيار كلمة مرور جديدة مختلفة عن الحالية.' });
      return;
    }
    customer.passwordHash = hashCustomerPassword(cleanNew);
    saveStore();
    res.json({
      success: true,
      token: issueStoreCustomerToken(customer),
      message: 'تم تغيير كلمة المرور بنجاح.',
    });
  });

  app.post('/api/v1/public/store/validate-coupon', rateLimiter, (req, res) => {
    const { tenantId, code, subtotal } = req.body as {
      tenantId?: string;
      code?: string;
      subtotal?: number;
    };
    const tenant = resolvePublicStoreTenant(tenantId);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'المتجر غير متاح.' });
      return;
    }
    const cleanCode = String(code || '').trim().toUpperCase();
    const coupon = (db.storeCoupons || []).find(
      (c) => c.tenantId === tenant.id && c.code.toUpperCase() === cleanCode
    );
    const check = validateCouponCode(coupon, Math.max(0, Number(subtotal || 0)));
    if (!check.valid) {
      res.status(400).json({ success: false, message: check.message });
      return;
    }
    res.json({
      success: true,
      code: coupon!.code,
      title: coupon!.title,
      discount: check.discount,
      message: check.message,
    });
  });

  app.post('/api/v1/public/store/orders', rateLimiter, (req, res) => {
    const body = req.body as {
      tenantId?: string;
      branchId?: string;
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      customerEmail?: string;
      isGuest?: boolean;
      fulfillmentType?: 'delivery' | 'pickup';
      zoneId?: string;
      address?: string;
      paymentMethodId?: string;
      paymentMethod?: StorePaymentMethodKey;
      couponCode?: string;
      notes?: string;
      items?: Array<{
        kind: 'product' | 'combo';
        productId?: string;
        variantId?: string;
        offerId?: string;
        qty: number;
      }>;
    };

    const tenant = resolvePublicStoreTenant(body.tenantId);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'المتجر غير متاح.' });
      return;
    }
    const settings = db.storeSettings?.[tenant.id] || { ...DEFAULT_STORE_SETTINGS };
    if (!settings.enabled) {
      res.status(403).json({ success: false, message: 'المتجر الإلكتروني متوقف مؤقتاً.' });
      return;
    }

    const branch = db.branches.find(
      (b) => b.tenantId === tenant.id && b.id === body.branchId && b.active && b.showInStore !== false
    );
    if (!branch) {
      res.status(422).json({ success: false, message: 'يرجى اختيار فرع صالح.' });
      return;
    }

    const cleanName = String(body.customerName || '').trim().slice(0, 120);
    const cleanPhone = String(body.customerPhone || '').replace(/[^\d+]/g, '').slice(0, 24);
    if (cleanName.length < 2 || cleanPhone.length < 6) {
      res.status(422).json({ success: false, message: 'يرجى إدخال اسم العميل ورقم الهاتف بشكل صحيح.' });
      return;
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(422).json({ success: false, message: 'سلة التسوق فارغة.' });
      return;
    }

    const offers = (db.storeOffers || []).filter((o) => o.tenantId === tenant.id && o.showInStore);
    const decimals = tenant.settings.decimals ?? 3;
    const roundMoney = (v: number) => Number(v.toFixed(decimals));

    // Recompute all prices & discounts strictly on the server (prevents client price tampering)
    const verifiedItems: StoreOrderItem[] = [];
    let subtotal = 0;
    let offerDiscount = 0;

    for (const rawItem of body.items) {
      const qty = Math.min(999, Math.max(1, Math.floor(Number(rawItem.qty) || 1)));
      if (rawItem.kind === 'combo' && rawItem.offerId) {
        const combo = offers.find(
          (o) => o.id === rawItem.offerId && o.type === 'combo' && isOfferActiveNow(o, branch.id)
        );
        if (!combo || !combo.comboItems?.length) continue;
        const unitPrice = Math.max(0, Number(combo.comboPrice || 0));
        const originalUnit = combo.comboItems.reduce(
          (s, ci) => s + Number(ci.unitPrice || 0) * Math.max(1, ci.qty || 1),
          0
        );
        const lineTotal = roundMoney(unitPrice * qty);
        subtotal += roundMoney(originalUnit * qty);
        offerDiscount += roundMoney(Math.max(0, originalUnit - unitPrice) * qty);
        verifiedItems.push({
          kind: 'combo',
          offerId: combo.id,
          name: combo.title,
          variantName: 'عرض كومبو',
          qty,
          unitPrice: roundMoney(unitPrice),
          originalUnitPrice: roundMoney(originalUnit),
          discountAmount: roundMoney(Math.max(0, originalUnit - unitPrice) * qty),
          lineTotal,
          comboItems: combo.comboItems,
        });
      } else if (rawItem.productId && rawItem.variantId) {
        const prod = db.products.find(
          (p) => p.tenantId === tenant.id && p.id === rawItem.productId && isProductVisibleInStoreBranch(p, branch.id)
        );
        const variant = prod?.variants.find((v) => v.id === rawItem.variantId && v.showInStore !== false);
        if (!prod || !variant) continue;
        const unit = db.units.find((u) => u.id === variant.unitId);
        const basePrice = Math.max(0, Number(variant.price || 0));
        const disc = getBestDiscountForProduct(prod, basePrice, offers, branch.id);
        const finalUnitPrice = disc ? disc.discountedPrice : basePrice;
        const lineDisc = disc ? roundMoney(disc.discountAmount * qty) : 0;
        subtotal += roundMoney(basePrice * qty);
        offerDiscount += lineDisc;
        verifiedItems.push({
          kind: 'product',
          productId: prod.id,
          variantId: variant.id,
          name: prod.name,
          variantName: variant.name,
          unitName: unit?.shortName || '',
          qty,
          unitPrice: roundMoney(finalUnitPrice),
          originalUnitPrice: roundMoney(basePrice),
          discountAmount: lineDisc,
          lineTotal: roundMoney(finalUnitPrice * qty),
        });
      }
    }

    if (verifiedItems.length === 0) {
      res.status(422).json({ success: false, message: 'لم يتم العثور على منتجات صالحة في الطلب.' });
      return;
    }

    const afterOfferSubtotal = roundMoney(Math.max(0, subtotal - offerDiscount));

    // Delivery fee & zone lookup (strictly scoped to selected branch!)
    const fulfillmentType: 'delivery' | 'pickup' = body.fulfillmentType === 'pickup' ? 'pickup' : 'delivery';
    let zoneId: string | undefined;
    let zoneName: string | undefined;
    let zoneGovernorate: string | undefined;
    let zoneDistrict: string | undefined;
    let zoneVillage: string | undefined;
    let deliveryFee = 0;
    const matchedZone =
      fulfillmentType === 'delivery' && body.zoneId
        ? (db.storeDeliveryZones || []).find(
            (z) => z.tenantId === tenant.id && z.branchId === branch.id && z.id === body.zoneId && z.active
          )
        : undefined;

    const effectiveMinOrder = Math.max(
      Number(settings.minOrderAmount || 0),
      fulfillmentType === 'delivery' ? Number(matchedZone?.minOrderAmount || 0) : 0
    );
    if (effectiveMinOrder > 0 && afterOfferSubtotal < effectiveMinOrder) {
      res.status(422).json({
        success: false,
        message: matchedZone && Number(matchedZone.minOrderAmount || 0) > Number(settings.minOrderAmount || 0)
          ? `الحد الأدنى للطلب في منطقة (${matchedZone.village || matchedZone.name}) هو ${effectiveMinOrder} ${tenant.settings.currency}.`
          : `الحد الأدنى للطلب هو ${effectiveMinOrder} ${tenant.settings.currency}.`,
      });
      return;
    }

    // Cart automatic discount
    const cartDiscount =
      settings.cartDiscountPercent > 0 && afterOfferSubtotal >= settings.cartDiscountMinSubtotal
        ? roundMoney((afterOfferSubtotal * settings.cartDiscountPercent) / 100)
        : 0;

    // Coupon discount
    let couponCode: string | undefined;
    let couponDiscount = 0;
    if (body.couponCode) {
      const cleanCode = String(body.couponCode).trim().toUpperCase();
      const coupon = (db.storeCoupons || []).find(
        (c) => c.tenantId === tenant.id && c.code.toUpperCase() === cleanCode
      );
      const check = validateCouponCode(coupon, roundMoney(afterOfferSubtotal - cartDiscount));
      if (check.valid && coupon) {
        couponCode = coupon.code;
        couponDiscount = roundMoney(check.discount);
        coupon.usedCount = Number(coupon.usedCount || 0) + 1;
      }
    }

    if (fulfillmentType === 'delivery') {
      if (matchedZone) {
        zoneId = matchedZone.id;
        zoneGovernorate = matchedZone.governorate || undefined;
        zoneDistrict = matchedZone.district || undefined;
        zoneVillage = matchedZone.village || matchedZone.name;
        zoneName = [zoneGovernorate, zoneDistrict, zoneVillage].filter(Boolean).join(' - ') || matchedZone.name;
        deliveryFee = Number(matchedZone.fee || 0);
      }
      const zoneFreeThreshold = Number(matchedZone?.freeDeliveryThreshold || 0);
      const effectiveFreeThreshold =
        zoneFreeThreshold > 0 ? zoneFreeThreshold : Number(settings.freeDeliveryThreshold || 0);
      if (effectiveFreeThreshold > 0 && afterOfferSubtotal >= effectiveFreeThreshold) {
        deliveryFee = 0;
      }
    }

    const netBeforeTax = roundMoney(Math.max(0, afterOfferSubtotal - cartDiscount - couponDiscount));
    const taxRate = tenant.settings.taxEnabled === false ? 0 : Math.max(0, Number(tenant.settings.taxRate || 0));
    const tax = taxRate > 0 ? roundMoney((netBeforeTax * taxRate) / 100) : 0;
    const netTotal = roundMoney(netBeforeTax + tax + deliveryFee);

    const tenantActivePms = (db.paymentMethods || []).filter((pm) => pm.tenantId === tenant.id && pm.active);
    const hasCustomPmSel = Array.isArray(settings.enabledPaymentMethodIds);
    const allowedPms = hasCustomPmSel
      ? tenantActivePms.filter((pm) => settings.enabledPaymentMethodIds!.includes(pm.id))
      : tenantActivePms;
    const matchedAppPm = body.paymentMethodId
      ? allowedPms.find((pm) => pm.id === body.paymentMethodId)
      : undefined;

    let paymentMethodId: string | undefined;
    let paymentMethod: StorePaymentMethodKey;
    let paymentMethodLabel: string;
    let paymentStatus: StorePaymentStatus;

    if (matchedAppPm) {
      paymentMethodId = matchedAppPm.id;
      paymentMethodLabel = matchedAppPm.name;
      if (matchedAppPm.type === 'cash') {
        paymentMethod = 'cod';
        paymentStatus = 'cod';
      } else if (matchedAppPm.type === 'knet') {
        paymentMethod = 'knet';
        paymentStatus = 'paid';
      } else if (matchedAppPm.type === 'card') {
        paymentMethod = 'card_on_delivery';
        paymentStatus = 'cod';
      } else if (matchedAppPm.type === 'credit') {
        paymentMethod = 'bank_transfer';
        paymentStatus = 'pending';
      } else {
        paymentMethod = 'cod';
        paymentStatus = 'pending';
      }
    } else if (allowedPms.length > 0 && body.paymentMethodId) {
      res.status(422).json({ success: false, message: 'طريقة الدفع المختارة غير متاحة حالياً في المتجر.' });
      return;
    } else {
      paymentMethod =
        body.paymentMethod === 'knet' ||
        body.paymentMethod === 'card_on_delivery' ||
        body.paymentMethod === 'bank_transfer'
          ? body.paymentMethod
          : 'cod';
      paymentMethodLabel = STORE_PAYMENT_METHOD_LABELS[paymentMethod];
      paymentStatus =
        paymentMethod === 'knet' ? 'paid' : paymentMethod === 'bank_transfer' ? 'pending' : 'cod';
    }

    db.storeOrders = db.storeOrders || [];
    const seq = db.storeOrders.filter((o) => o.tenantId === tenant.id).length + 1001;
    const nowIso = new Date().toISOString();
    const order: StoreOrder = {
      id: `ord_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      orderNumber: `ONL-${seq}`,
      tenantId: tenant.id,
      branchId: branch.id,
      branchName: branch.name,
      customerId: body.customerId ? String(body.customerId) : undefined,
      customerName: cleanName,
      customerPhone: cleanPhone,
      customerEmail: body.customerEmail ? String(body.customerEmail).trim().slice(0, 160) : undefined,
      isGuest: Boolean(body.isGuest ?? !body.customerId),
      fulfillmentType,
      zoneId,
      zoneName,
      zoneGovernorate,
      zoneDistrict,
      zoneVillage,
      address: body.address ? String(body.address).trim().slice(0, 300) : undefined,
      paymentMethodId,
      paymentMethod,
      paymentMethodLabel,
      paymentStatus,
      subtotal: roundMoney(subtotal),
      offerDiscount: roundMoney(offerDiscount),
      couponCode,
      couponDiscount,
      cartDiscount,
      deliveryFee: roundMoney(deliveryFee),
      tax,
      netTotal,
      items: verifiedItems,
      notes: body.notes ? String(body.notes).trim().slice(0, 400) : undefined,
      status: 'new',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.storeOrders.unshift(order);
    db.notifications.unshift({
      id: `ntf_onl_${Date.now().toString(36)}`,
      tenantId: tenant.id,
      branchId: branch.id,
      type: 'store.new_order',
      title: `طلب جديد من المتجر (${order.orderNumber})`,
      body: `العميل: ${order.customerName} · فرع ${branch.name} · الإجمالي ${netTotal.toFixed(decimals)} ${tenant.settings.currency}`,
      deepLinkView: 'store_admin',
      read: false,
      createdAt: nowIso,
    });

    appendServerAuditLog(
      tenant.id,
      'store_order.created',
      'store_order',
      order.id,
      'storefront',
      order.customerName,
      undefined,
      `طلب أونلاين جديد (${order.orderNumber}) بقيمة ${netTotal.toFixed(decimals)} ${tenant.settings.currency}`
    );
    bumpTenantRevision(tenant.id);
    saveStore();
    broadcastTenantEvent(tenant.id, 'store_order.created', {
      orderId: order.id,
      orderNumber: order.orderNumber,
      branchId: order.branchId,
      branchName: order.branchName,
      customerName: order.customerName,
      netTotal: order.netTotal,
      revision: getTenantRevision(tenant.id),
    });
    res.json({ success: true, order });
  });

  app.get('/api/v1/public/store/orders/track', rateLimiter, (req, res) => {
    const orderNumber = String(req.query.orderNumber || '').trim().toUpperCase();
    const phone = String(req.query.phone || '').replace(/[^\d+]/g, '');
    if (!orderNumber || phone.length < 4) {
      res.status(422).json({ success: false, message: 'يرجى إدخال رقم الطلب ورقم الهاتف.' });
      return;
    }
    const order = (db.storeOrders || []).find(
      (o) =>
        o.orderNumber.toUpperCase() === orderNumber &&
        o.customerPhone.replace(/[^\d+]/g, '').endsWith(phone.slice(-6))
    );
    if (!order) {
      res.status(404).json({ success: false, message: 'لم يتم العثور على طلب مطابق لهذه البيانات.' });
      return;
    }
    res.json({ success: true, order });
  });

  // External RESTful API v1: Products with pagination & filtering
  app.get('/api/v1/products', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const search = String(req.query.q || '').trim().toLowerCase();
    const categoryId = String(req.query.category_id || '');
    const page = Math.max(1, Number(req.query.page || 1));
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page || 20)));

    let list = db.products.filter((p) => p.tenantId === tenantId);
    if (categoryId) list = list.filter((p) => p.categoryId === categoryId);
    if (search) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(search) ||
          p.variants.some((v) => v.barcode.includes(search) || v.sku.toLowerCase().includes(search))
      );
    }

    const total = list.length;
    const items = list.slice((page - 1) * perPage, page * perPage);
    res.json({
      success: true,
      data: items,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    });
  });

  // External RESTful API v1: Sales with Idempotency-Key & Atomic Shift/Stock/Customer Updates
  app.post('/api/v1/sales', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const reqUserId = req.headers['x-user-id'] as string | undefined;
    const reqSessionId = req.headers['x-session-id'] as string | undefined;
    if (reqUserId && reqSessionId) {
      const active = db.activeSessions[reqUserId];
      if (!active || active.sessionId !== reqSessionId) {
        res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          message: 'تم تسجيل الدخول بحسابك من جهاز آخر، تم إنهاء هذه الجلسة تلقائياً.',
          activeDeviceLabel: active?.deviceLabel,
        });
        return;
      }
    }

    const idemKey = (req.headers['idempotency-key'] as string) || req.body?.uuid;
    if (idemKey && db.processedIdempotencyKeys[idemKey]) {
      const existing = db.invoices.find((i) => i.id === db.processedIdempotencyKeys[idemKey].invoiceId);
      res.status(200).json({
        success: true,
        idempotentReplay: true,
        data: existing,
        message: 'تم استرجاع الفاتورة المسجلة مسبقاً (منع التكرار).',
      });
      return;
    }

    const invoice = req.body as Invoice;
    if (!invoice || !invoice.shiftId || !Array.isArray(invoice.items) || invoice.items.length === 0) {
      res.status(422).json({ success: false, message: 'بيانات الفاتورة أو الأصناف غير مكتملة.' });
      return;
    }

    const existingByUuid = db.invoices.find(
      (i) => i.tenantId === tenantId && ((invoice.uuid && i.uuid === invoice.uuid) || i.id === invoice.id)
    );
    if (existingByUuid) {
      if (idemKey) {
        db.processedIdempotencyKeys[idemKey] = { invoiceId: existingByUuid.id, createdAt: new Date().toISOString() };
      }
      res.status(200).json({
        success: true,
        idempotentReplay: true,
        data: existingByUuid,
        message: 'تم استرجاع الفاتورة المسجلة مسبقاً (منع التكرار).',
      });
      return;
    }

    const shift = db.shifts.find((s) => s.id === invoice.shiftId && s.tenantId === tenantId);
    if (!shift) {
      res.status(422).json({ success: false, message: 'لا يمكن البيع بدون وردية مفتوحة صالحة.' });
      return;
    }
    if (shift.status === 'closed') {
      res.status(422).json({ success: false, message: 'مرفوض: لا يمكن البيع أو التعديل على وردية مغلقة.' });
      return;
    }
    if (shift.branchId !== invoice.branchId) {
      res.status(422).json({ success: false, message: 'مرفوض: الفاتورة لا تنتمي إلى فرع الوردية النشطة.' });
      return;
    }

    const tenant = db.tenants.find((t) => t.id === tenantId);
    const allowNegativeStock = Boolean(tenant?.settings?.allowNegativeStock);

    const savedInvoice: Invoice = { ...invoice, tenantId, syncStatus: 'synced' };
    if (savedInvoice.parentInvoiceId && savedInvoice.type === 'sale') {
      db.invoices = db.invoices.filter((x) => x.id !== savedInvoice.parentInvoiceId);
    }
    db.invoices.unshift(savedInvoice);

    if (savedInvoice.status === 'completed') {
      // 1) Update stock atomically on server (warehouse-scoped + synced branch total)
      const tenantWarehouses = (db.warehouses || []).filter((w) => w.tenantId === tenantId);
      db.products = db.products.map((prod) => {
        if (prod.tenantId !== tenantId) return prod;
        const matching = savedInvoice.items.filter((it) => it.productId === prod.id);
        if (!matching.length) return prod;
        return {
          ...prod,
          variants: prod.variants.map((v) => {
            const qtyTotal = matching.filter((it) => it.variantId === v.id).reduce((s, it) => s + it.qty, 0);
            if (!qtyTotal) return v;
            const delta = savedInvoice.type === 'return' ? qtyTotal : -qtyTotal;
            return applyWarehouseStockChange(
              v,
              tenantWarehouses,
              savedInvoice.branchId,
              savedInvoice.warehouseId,
              delta,
              { allowNegative: savedInvoice.type === 'return' || allowNegativeStock }
            ).variant;
          }),
        };
      });

      // 2) Update shift totals & expected cash idempotently
      const tenantPms = db.paymentMethods.filter((m) => m.tenantId === tenantId);
      const cashPaid = savedInvoice.payments
        .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, tenantPms) === 'cash')
        .reduce((sum, p) => sum + p.amount, 0);
      const eventId = `ev_${savedInvoice.uuid || savedInvoice.id}`;
      if (!shift.events.some((ev) => ev.id === eventId)) {
        const isRet = savedInvoice.type === 'return';
        if (isRet) {
          shift.totalReturns = Number((shift.totalReturns + savedInvoice.netTotal).toFixed(3));
          shift.expectedCash = Number((shift.expectedCash - cashPaid).toFixed(3));
        } else {
          shift.totalSales = Number((shift.totalSales + savedInvoice.netTotal).toFixed(3));
          shift.expectedCash = Number((shift.expectedCash + cashPaid).toFixed(3));
        }
        shift.invoiceCount += 1;
        shift.events.push({
          id: eventId,
          type: isRet ? 'return' : 'sale',
          description: `${isRet ? 'مرتجع' : 'فاتورة'} ${savedInvoice.invoiceNumber}`,
          amount: isRet ? -savedInvoice.netTotal : savedInvoice.netTotal,
          createdAt: savedInvoice.createdAt,
        });
      }

      // 3) Update customer spending & loyalty points
      if (savedInvoice.customerId) {
        const deltaSpent = savedInvoice.type === 'return' ? -savedInvoice.netTotal : savedInvoice.netTotal;
        const deltaPts = Math.round(deltaSpent * 10);
        db.customers = db.customers.map((c) =>
          c.id === savedInvoice.customerId && c.tenantId === tenantId
            ? {
                ...c,
                totalSpent: Math.max(0, Number((c.totalSpent + deltaSpent).toFixed(3))),
                loyaltyPoints: Math.max(0, c.loyaltyPoints + deltaPts),
              }
            : c
        );
      }
    }

    if (idemKey) {
      db.processedIdempotencyKeys[idemKey] = { invoiceId: savedInvoice.id, createdAt: new Date().toISOString() };
    }
    saveStore();
    res.status(201).json({ success: true, data: savedInvoice });
  });

  // Offline Sync Queue Endpoint with Conflict Detection ("Server is Final Source of Truth")
  app.post('/api/v1/sync', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const singleInvoiceNumberMode = Boolean(tenant?.settings?.offlineSingleInvoiceNumber);
    const allowNegativeStock = Boolean(tenant?.settings?.allowNegativeStock);

    const { items } = req.body as {
      items: Array<{
        uuid: string;
        entityType: 'invoice' | 'shift' | 'expense';
        deviceId: string;
        createdAt: string;
        payload: unknown;
      }>;
    };

    if (!Array.isArray(items)) {
      res.status(422).json({ success: false, message: 'تنسيق طابور المزامنة غير صالح.' });
      return;
    }

    const generateUniqueOnlineInvoiceNumber = (inv: Invoice): string => {
      const branch = db.branches.find((b) => b.id === inv.branchId && b.tenantId === tenantId);
      const branchPrefix = (branch?.code || 'BR').split('-')[0];
      const prefix = inv.type === 'return' ? `RET-INV-${branchPrefix}-` : `INV-${branchPrefix}-`;
      const existingNums = new Set(db.invoices.filter((i) => i.tenantId === tenantId).map((i) => i.invoiceNumber));
      // Pick next sequential 4+ digit number above existing ones for this prefix
      let maxNum = 1000;
      for (const numStr of existingNums) {
        if (numStr.startsWith(prefix)) {
          const tail = parseInt(numStr.slice(prefix.length).replace(/\D/g, ''), 10);
          if (!Number.isNaN(tail) && tail >= maxNum) {
            maxNum = tail;
          }
        }
      }
      let candidate = `${prefix}${maxNum + 1}`;
      while (existingNums.has(candidate)) {
        maxNum += 1;
        candidate = `${prefix}${maxNum + 1}`;
      }
      return candidate;
    };

    const results: Array<{ uuid: string; status: 'synced' | 'duplicate' | 'conflict'; message: string }> = [];
    const syncedInvoices: Invoice[] = [];
    const updatedShiftsMap = new Map<string, Shift>();

    for (const item of items) {
      if (db.processedIdempotencyKeys[item.uuid]) {
        results.push({ uuid: item.uuid, status: 'duplicate', message: 'تمت معالجة العملية مسبقاً (منع التكرار).' });
        continue;
      }

      if (item.entityType === 'shift') {
        const shift = item.payload as Shift;
        const existingShift = db.shifts.find((s) => s.id === shift.id && s.tenantId === tenantId);
        if (!existingShift) {
          const newServerShift: Shift = {
            ...shift,
            tenantId,
            // If opened offline with initial 0 totals, keep clean base so queued invoices/expenses add accurately
            createdOffline: true,
          };
          db.shifts.unshift(newServerShift);
          updatedShiftsMap.set(newServerShift.id, newServerShift);
        } else {
          // Preserve accumulated totals/events on server, only close if offline closed a previously open shift
          if (shift.status === 'closed' && existingShift.status === 'open') {
            existingShift.status = 'closed';
            existingShift.closingCash = shift.closingCash;
            existingShift.closedAt = shift.closedAt || new Date().toISOString();
            const closeEv = shift.events?.find((e) => e.type === 'closed');
            if (closeEv && !existingShift.events.some((e) => e.id === closeEv.id || e.type === 'closed')) {
              existingShift.events.push(closeEv);
            }
          }
          updatedShiftsMap.set(existingShift.id, existingShift);
        }
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: shift.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تم ترحيل الوردية المحلية بنجاح' });
      } else if (item.entityType === 'expense') {
        const exp = item.payload as Expense;
        const alreadyExp = db.expenses.find((e) => e.id === exp.id && e.tenantId === tenantId);
        if (alreadyExp) {
          db.processedIdempotencyKeys[item.uuid] = { invoiceId: exp.id, createdAt: new Date().toISOString() };
          results.push({ uuid: item.uuid, status: 'duplicate', message: 'تم تسجيل المصروف مسبقاً (منع التكرار).' });
          continue;
        }
        const savedExp: Expense = { ...exp, tenantId };
        db.expenses.unshift(savedExp);
        const serverShift = db.shifts.find((s) => s.id === savedExp.shiftId && s.tenantId === tenantId);
        if (serverShift && serverShift.branchId === savedExp.branchId) {
          const evId = `ev_exp_${savedExp.id}`;
          if (!serverShift.events.some((ev) => ev.id === evId)) {
            serverShift.totalExpenses = Number((serverShift.totalExpenses + savedExp.amount).toFixed(3));
            serverShift.expectedCash = Number((serverShift.expectedCash - savedExp.amount).toFixed(3));
            serverShift.events.push({
              id: evId,
              type: 'expense',
              description: `مصروف: ${savedExp.category} (${savedExp.description})`,
              amount: -savedExp.amount,
              createdAt: savedExp.createdAt,
            });
          }
          updatedShiftsMap.set(serverShift.id, serverShift);
        }
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: savedExp.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تمت مزامنة المصروف وربطه بالوردية بنجاح' });
      } else if (item.entityType === 'invoice') {
        const inv = item.payload as Invoice;
        const alreadyExistingInv = db.invoices.find(
          (x) => x.tenantId === tenantId && (x.uuid === inv.uuid || x.uuid === item.uuid || x.id === inv.id)
        );
        if (alreadyExistingInv) {
          db.processedIdempotencyKeys[item.uuid] = { invoiceId: alreadyExistingInv.id, createdAt: new Date().toISOString() };
          results.push({ uuid: item.uuid, status: 'duplicate', message: 'تمت مزامنة الفاتورة مسبقاً (منع التكرار).' });
          continue;
        }

        const serverShift = db.shifts.find((s) => s.id === inv.shiftId && s.tenantId === tenantId);
        if (serverShift && serverShift.status === 'closed') {
          const offlineNum = inv.offlineInvoiceNumber || inv.invoiceNumber;
          const conflict: ConflictRecord = {
            id: `cnf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            tenantId,
            uuid: item.uuid,
            entityType: 'invoice',
            reason: `الوردية ${serverShift.id} أُغلقت على الخادم قبل مزامنة الفاتورة ${offlineNum}`,
            localSummary: `فاتورة أوفلاين بقيمة ${inv.netTotal} من جهاز ${item.deviceId}`,
            serverResolution: 'تم حفظ الفاتورة كمعلّقة للمراجعة دون تعديل أرصدة الوردية المغلقة (الخادم هو المصدر النهائي).',
            resolved: false,
            createdAt: new Date().toISOString(),
          };
          db.conflicts.unshift(conflict);
          db.invoices.unshift({
            ...inv,
            tenantId,
            offlineInvoiceNumber: singleInvoiceNumberMode ? undefined : offlineNum,
            syncStatus: 'conflict',
          });
          db.processedIdempotencyKeys[item.uuid] = { invoiceId: inv.id, createdAt: new Date().toISOString() };
          results.push({ uuid: item.uuid, status: 'conflict', message: conflict.reason });
          continue;
        }

        const offlineNum = inv.offlineInvoiceNumber || inv.invoiceNumber;
        let finalInvoiceNumber = inv.invoiceNumber;
        let finalOfflineNumber: string | undefined = undefined;

        if (!singleInvoiceNumberMode) {
          // Linked numbering: assign a dedicated online INV-... number while preserving offlineInvoiceNumber
          finalOfflineNumber = offlineNum;
          finalInvoiceNumber = generateUniqueOnlineInvoiceNumber(inv);
        }

        const syncedInv: Invoice = {
          ...inv,
          tenantId,
          invoiceNumber: finalInvoiceNumber,
          offlineInvoiceNumber: finalOfflineNumber,
          createdOffline: true,
          syncStatus: 'synced',
        };

        db.invoices.unshift(syncedInv);
        syncedInvoices.push(syncedInv);

        // Reconcile server stock for this offline invoice (warehouse-scoped + synced branch total)
        if (syncedInv.status === 'completed') {
          const tenantWarehouses = (db.warehouses || []).filter((w) => w.tenantId === tenantId);
          db.products = db.products.map((prod) => {
            if (prod.tenantId !== tenantId) return prod;
            const matching = syncedInv.items.filter((it) => it.productId === prod.id);
            if (!matching.length) return prod;
            return {
              ...prod,
              variants: prod.variants.map((v) => {
                const qtyTotal = matching.filter((it) => it.variantId === v.id).reduce((s, it) => s + it.qty, 0);
                if (!qtyTotal) return v;
                const delta = syncedInv.type === 'return' ? qtyTotal : -qtyTotal;
                return applyWarehouseStockChange(
                  v,
                  tenantWarehouses,
                  syncedInv.branchId,
                  syncedInv.warehouseId,
                  delta,
                  { allowNegative: syncedInv.type === 'return' || allowNegativeStock }
                ).variant;
              }),
            };
          });
        }

        // Reconcile Shift details (totals, expectedCash, invoiceCount, events) idempotently
        if (serverShift && serverShift.branchId === syncedInv.branchId && syncedInv.status === 'completed') {
          const eventId = `ev_${syncedInv.uuid}`;
          const alreadyCounted = serverShift.events.some((ev) => ev.id === eventId);
          if (!alreadyCounted) {
            const isRet = syncedInv.type === 'return';
            const tenantPms = db.paymentMethods.filter((m) => m.tenantId === tenantId);
            const cashPaid = syncedInv.payments
              .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, tenantPms) === 'cash')
              .reduce((sum, p) => sum + p.amount, 0);

            if (isRet) {
              serverShift.totalReturns = Number((serverShift.totalReturns + syncedInv.netTotal).toFixed(3));
              serverShift.expectedCash = Number((serverShift.expectedCash - cashPaid).toFixed(3));
            } else {
              serverShift.totalSales = Number((serverShift.totalSales + syncedInv.netTotal).toFixed(3));
              serverShift.expectedCash = Number((serverShift.expectedCash + cashPaid).toFixed(3));
            }
            serverShift.invoiceCount += 1;
            const descNumber =
              finalOfflineNumber && finalOfflineNumber !== finalInvoiceNumber
                ? `${finalInvoiceNumber} (أوفلاين: ${finalOfflineNumber})`
                : finalInvoiceNumber;
            serverShift.events.push({
              id: eventId,
              type: isRet ? 'return' : 'sale',
              description: `${isRet ? 'مرتجع' : 'فاتورة'} ${descNumber}`,
              amount: isRet ? -syncedInv.netTotal : syncedInv.netTotal,
              createdAt: syncedInv.createdAt,
            });
            if (syncedInv.customerId) {
              const deltaSpent = isRet ? -syncedInv.netTotal : syncedInv.netTotal;
              const deltaPts = Math.round(deltaSpent * 10);
              db.customers = db.customers.map((c) =>
                c.id === syncedInv.customerId && c.tenantId === tenantId
                  ? {
                      ...c,
                      totalSpent: Math.max(0, Number((c.totalSpent + deltaSpent).toFixed(3))),
                      loyaltyPoints: Math.max(0, c.loyaltyPoints + deltaPts),
                    }
                  : c
              );
            }
          }
          updatedShiftsMap.set(serverShift.id, serverShift);
        }

        db.processedIdempotencyKeys[item.uuid] = { invoiceId: syncedInv.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تمت مزامنة الفاتورة وربطها بالوردية بنجاح' });
      }
    }

    saveStore();
    res.json({
      success: true,
      results,
      syncedInvoices,
      updatedShifts: Array.from(updatedShiftsMap.values()),
      conflicts: db.conflicts.filter((c) => c.tenantId === tenantId),
    });
  });

  // Raw TCP IP:9100 Thermal Label Printer Dispatch (strictly private LAN IPv4 + allowed printer ports)
  app.post('/api/v1/labels/print-raw', rateLimiter, resolveTenant, async (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const { ip, port = 9100, payload } = req.body as { ip: string; port?: number; payload: string };
    const cleanIp = String(ip || '').trim();
    const numericPort = Number(port);
    if (!cleanIp || !payload) {
      res.status(422).json({ success: false, message: 'عنوان IP للطابعة ومحتوى الأوامر مطلوبان.' });
      return;
    }
    if (!isPrivateLanPrinterIp(cleanIp)) {
      res.status(400).json({
        success: false,
        code: 'INVALID_PRINTER_IP',
        message: 'يُسمح فقط بعناوين الطابعات الشبكية الخاصة ضمن الشبكة المحلية (LAN).',
      });
      return;
    }
    if (!Number.isInteger(numericPort) || !ALLOWED_PRINTER_PORTS.has(numericPort)) {
      res.status(400).json({
        success: false,
        code: 'INVALID_PRINTER_PORT',
        message: 'منفذ الطابعة غير معتمد (المنفذ الافتراضي 9100).',
      });
      return;
    }
    if (typeof payload !== 'string' || payload.length > 262_144) {
      res.status(413).json({
        success: false,
        message: 'حجم حزمة الطباعة يتجاوز الحد الأقصى المسموح (256 كيلوبايت).',
      });
      return;
    }

    const sendRawTcp = () =>
      new Promise<{ sent: boolean; message: string }>((resolve) => {
        const socket = new net.Socket();
        let settled = false;
        socket.setTimeout(1800);
        socket.connect(numericPort, cleanIp, () => {
          socket.write(payload, 'utf8', () => {
            if (!settled) {
              settled = true;
              socket.destroy();
              resolve({ sent: true, message: `تم إرسال حزمة الطباعة إلى ${ip}:${port} بنجاح.` });
            }
          });
        });
        socket.on('timeout', () => {
          if (!settled) {
            settled = true;
            socket.destroy();
            resolve({
              sent: false,
              message: `تعذر الوصول إلى الطابعة الشبكية ${ip}:${port} ضمن الشبكة السحابية (استخدم QZ Tray أو WebUSB محلياً).`,
            });
          }
        });
        socket.on('error', () => {
          if (!settled) {
            settled = true;
            socket.destroy();
            resolve({
              sent: false,
              message: `الطابعة ${ip}:${port} غير متاحة على الشبكة الحالية — تم تجهيز ملف الأوامر للتنزيل أو QZ Tray.`,
            });
          }
        });
      });

    const outcome = await sendRawTcp();
    res.json({ success: true, ...outcome });
  });

  // Dynamic PWA Icon & Manifest using Company Logo & Name
  app.get('/api/v1/pwa-icon/:iconFile', (req, res) => {
    const tenantId = String(req.query.tenantId || '').trim();
    const tenant = (tenantId && db.tenants.find((t) => t.id === tenantId)) || db.tenants[0];
    const logoDataUrl = tenant?.settings?.logoDataUrl || '';
    const match = logoDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (match) {
      const mimeType = match[1];
      const buffer = Buffer.from(match[2], 'base64');
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.send(buffer);
      return;
    }

    const reqFile = String(req.params.iconFile || '512.png');
    const fallbackName =
      reqFile.includes('192')
        ? 'pwa-192x192.png'
        : reqFile.includes('maskable')
        ? 'pwa-maskable-512x512.png'
        : reqFile.includes('apple')
        ? 'apple-touch-icon.png'
        : 'pwa-512x512.png';

    const publicFile = path.resolve(__dirname, 'public', fallbackName);
    const distFile = path.resolve(__dirname, 'dist', fallbackName);
    const targetFile = fs.existsSync(publicFile) ? publicFile : distFile;
    if (fs.existsSync(targetFile)) {
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.sendFile(targetFile);
      return;
    }
    res.status(404).end();
  });

  const serveDynamicManifest = (req: Request, res: Response) => {
    const tenantId = String(req.query.tenantId || '').trim();
    const tenant = (tenantId && db.tenants.find((t) => t.id === tenantId)) || db.tenants[0];
    const companyName = tenant?.name || 'A33maly | نظام نقاط البيع';
    const description = tenant?.settings?.receiptHeader || 'نظام نقاط بيع احترافي متعدد الفروع والشركات يعمل دون اتصال PWA';
    const logoDataUrl = tenant?.settings?.logoDataUrl || '';
    const logoVersion = logoDataUrl ? `${logoDataUrl.length}_${logoDataUrl.slice(-16).replace(/[^a-zA-Z0-9]/g, '')}` : 'default';
    const tenantQuery = `tenantId=${encodeURIComponent(tenant?.id || '')}&v=${encodeURIComponent(logoVersion)}`;

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.json({
      id: '/',
      name: companyName,
      short_name: companyName,
      description,
      theme_color: '#0F766E',
      background_color: '#F8FAFC',
      display: 'standalone',
      dir: 'rtl',
      lang: 'ar',
      start_url: '/',
      scope: '/',
      icons: logoDataUrl
        ? [
            {
              src: `/api/v1/pwa-icon/192.png?${tenantQuery}`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `/api/v1/pwa-icon/512.png?${tenantQuery}`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `/api/v1/pwa-icon/maskable-512.png?${tenantQuery}`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ]
        : [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
    });
  };

  app.get('/api/v1/manifest.webmanifest', serveDynamicManifest);
  app.get('/manifest.webmanifest', serveDynamicManifest);

  // =========================================================================
  // Server Installation Wizard Endpoints (A33maly + Hostinger Shared Hosting)
  // =========================================================================
  app.get('/api/v1/install/status', (_req, res) => {
    const lock = readInstallLock();
    const installed = isServerInstalled();
    const hostingerEnv = isHostingerSharedEnv();
    let dataWritable = false;
    let envWritable = false;
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const probe = path.join(DATA_DIR, `.probe_${Date.now()}`);
      fs.writeFileSync(probe, 'ok', 'utf-8');
      fs.unlinkSync(probe);
      dataWritable = true;
    } catch {
      dataWritable = false;
    }
    try {
      if (fs.existsSync(ENV_PATH)) {
        fs.accessSync(ENV_PATH, fs.constants.W_OK);
      } else {
        fs.accessSync(__dirname, fs.constants.W_OK);
      }
      envWritable = true;
    } catch {
      envWritable = false;
    }

    res.json({
      success: true,
      installed,
      installedAt: lock?.installedAt || null,
      appName: 'A33maly',
      nodeVersion: process.version,
      dataWritable,
      envWritable,
      distBuilt: fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')),
      port: Number(process.env.PORT || 3000),
      hostingEnvironment: hostingerEnv ? 'hostinger_shared' : 'standard',
      recommendedDriver: hostingerEnv ? 'mysql' : 'file',
      dbConfig: readSafeDbConfig(),
    });
  });

  app.post('/api/v1/install/test-db', async (req, res) => {
    if (isServerInstalled()) {
      const caller = requireVerifiedSession(req, res, undefined, ['super_admin']);
      if (!caller) return;
    }
    const {
      driver = 'file',
      host = 'localhost',
      port = 3306,
      database = '',
      username = '',
      password = '',
      prefix = 'a33_',
      socketPath = '',
    } = req.body as Partial<DbConfigRecord>;

    if (driver === 'file' || driver === 'sqlite') {
      try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        const testFile = path.join(DATA_DIR, `.db_test_${Date.now()}.tmp`);
        fs.writeFileSync(testFile, 'a33maly-ok', 'utf-8');
        fs.unlinkSync(testFile);
        res.json({
          success: true,
          reachable: true,
          message:
            driver === 'sqlite'
              ? 'تم التحقق من جاهزية مسار قاعدة بيانات SQLite المحلية وصلاحيات الكتابة بنجاح.'
              : 'تم التحقق من جاهزية مخزن البيانات المحلي وصلاحيات الكتابة بنجاح.',
        });
      } catch (err) {
        res.status(500).json({
          success: false,
          reachable: false,
          message: `تعذر الكتابة في مجلد البيانات: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
        });
      }
      return;
    }

    if (!host.trim() || !database.trim() || !username.trim()) {
      res.status(422).json({
        success: false,
        reachable: false,
        message: 'يرجى إدخال عنوان الخادم واسم قاعدة البيانات واسم المستخدم (من لوحة هوستنجر hPanel -> Databases).',
      });
      return;
    }

    if (driver === 'mysql') {
      const mysqlTest = await testMysqlConnection({
        host: host.trim(),
        port: Number(port) || 3306,
        database: database.trim(),
        username: username.trim(),
        password: String(password || ''),
        prefix: prefix || 'a33_',
        socketPath: socketPath?.trim() || '',
      });
      res.status(mysqlTest.ok ? 200 : 400).json({
        success: mysqlTest.ok,
        reachable: mysqlTest.ok,
        version: mysqlTest.version,
        resolvedSocketOrHost: mysqlTest.resolvedSocketOrHost,
        message: mysqlTest.message,
      });
      return;
    }

    const targetPort = Number(port) || 5432;
    const probeTcp = () =>
      new Promise<{ ok: boolean; detail: string }>((resolve) => {
        const socket = new net.Socket();
        let done = false;
        socket.setTimeout(2500);
        socket.connect(targetPort, host.trim(), () => {
          if (!done) {
            done = true;
            socket.destroy();
            resolve({ ok: true, detail: `تم الاتصال بخادم ${driver.toUpperCase()} على ${host}:${targetPort} بنجاح.` });
          }
        });
        socket.on('timeout', () => {
          if (!done) {
            done = true;
            socket.destroy();
            resolve({
              ok: false,
              detail: `انتهت مهلة الاتصال بخادم ${host}:${targetPort}. تأكد من تشغيل خدمة قاعدة البيانات والسماح بالمنفذ.`,
            });
          }
        });
        socket.on('error', (err) => {
          if (!done) {
            done = true;
            socket.destroy();
            resolve({
              ok: false,
              detail: `تعذر الوصول إلى ${host}:${targetPort} (${err.message}).`,
            });
          }
        });
      });

    const probe = await probeTcp();
    res.status(probe.ok ? 200 : 400).json({
      success: probe.ok,
      reachable: probe.ok,
      message: probe.detail,
    });
  });

  app.post('/api/v1/install/complete', async (req, res) => {
    if (isServerInstalled()) {
      const caller = requireVerifiedSession(req, res, undefined, ['super_admin']);
      if (!caller) return;
    }
    const body = req.body as {
      db?: Partial<DbConfigRecord>;
      company?: {
        name?: string;
        currency?: string;
        decimals?: 2 | 3;
        taxRate?: number;
        phone?: string;
        email?: string;
        address?: string;
        taxNumber?: string;
        commercialReg?: string;
        logoDataUrl?: string;
      };
      branch?: {
        name?: string;
        code?: string;
        phone?: string;
        address?: string;
      };
      admin?: {
        name?: string;
        email?: string;
        pin?: string;
        password?: string;
      };
    };

    const companyName = String(body.company?.name || '').trim();
    const adminName = String(body.admin?.name || '').trim();
    const adminEmail = String(body.admin?.email || '').trim();
    const adminPin = String(body.admin?.pin || '').trim();
    const adminPassword = String(body.admin?.password || '');

    if (!companyName) {
      res.status(422).json({ success: false, message: 'اسم الشركة مطلوب لإكمال التنصيب.' });
      return;
    }
    if (!adminName || !adminEmail || !/^\d{4,6}$/.test(adminPin)) {
      res.status(422).json({
        success: false,
        message: 'بيانات حساب السوبر أدمن مطلوبة (الاسم، البريد الإلكتروني، ورمز PIN من 4 إلى 6 أرقام).',
      });
      return;
    }

    const dbConfig: DbConfigRecord = {
      driver: body.db?.driver || 'file',
      host: String(body.db?.host || 'localhost').trim(),
      port: Number(body.db?.port) || (body.db?.driver === 'postgres' ? 5432 : 3306),
      database: String(body.db?.database || 'a33maly_pos').trim(),
      username: String(body.db?.username || 'root').trim(),
      password: String(body.db?.password || ''),
      prefix: String(body.db?.prefix || 'a33_').trim(),
      socketPath: String(body.db?.socketPath || '').trim(),
    };

    if (dbConfig.driver === 'mysql') {
      if (!dbConfig.database || !dbConfig.username) {
        res.status(422).json({
          success: false,
          message: 'يرجى إدخال اسم قاعدة البيانات واسم المستخدم الخاصين باستضافة هوستنجر.',
        });
        return;
      }
      const mysqlCheck = await testMysqlConnection(dbConfig);
      if (!mysqlCheck.ok) {
        res.status(400).json({
          success: false,
          message: mysqlCheck.message,
        });
        return;
      }
    }

    // Update primary Tenant with company profile & logo
    const primaryTenant = db.tenants[0] || structuredClone(INITIAL_SEED.tenants[0]);
    const updatedTenant = {
      ...primaryTenant,
      name: companyName,
      settings: {
        ...primaryTenant.settings,
        currency: String(body.company?.currency || primaryTenant.settings.currency || 'د.ك').trim(),
        decimals: (body.company?.decimals === 2 ? 2 : 3) as 2 | 3,
        taxRate: Number(body.company?.taxRate ?? primaryTenant.settings.taxRate ?? 0),
        receiptHeader: `${companyName}`,
        companyPhone: String(body.company?.phone || '').trim(),
        companyEmail: String(body.company?.email || '').trim(),
        companyAddress: String(body.company?.address || '').trim(),
        companyTaxNumber: String(body.company?.taxNumber || '').trim(),
        companyCommercialReg: String(body.company?.commercialReg || '').trim(),
        logoDataUrl: body.company?.logoDataUrl !== undefined ? body.company.logoDataUrl : primaryTenant.settings.logoDataUrl || '',
      },
    };
    db.tenants = [updatedTenant];

    // Update main branch if provided
    if (body.branch?.name?.trim()) {
      const firstBranch = db.branches[0] || {
        id: 'br_main',
        tenantId: updatedTenant.id,
        name: body.branch.name.trim(),
        code: 'MAIN-01',
        address: '',
        phone: '',
        printerIp: '192.168.1.210',
        active: true,
      };
      const updatedBranch = {
        ...firstBranch,
        tenantId: updatedTenant.id,
        name: body.branch.name.trim(),
        code: String(body.branch.code || firstBranch.code || 'MAIN-01').trim(),
        phone: String(body.branch.phone || body.company?.phone || firstBranch.phone || '').trim(),
        address: String(body.branch.address || body.company?.address || firstBranch.address || '').trim(),
      };
      db.branches = [updatedBranch, ...db.branches.slice(1)];
    }

    // Create or update Super Admin user
    const existingSuperIdx = db.users.findIndex((u) => u.role === 'super_admin' && u.tenantId === updatedTenant.id);
    const superAdminId = existingSuperIdx >= 0 ? db.users[existingSuperIdx].id : `usr_super_${Date.now().toString(36)}`;
    const baseCustomPerms =
      existingSuperIdx >= 0
        ? db.users[existingSuperIdx].customPermissions
        : INITIAL_SEED.users.find((u) => u.role === 'super_admin')?.customPermissions;
    const superAdminUser = {
      ...(existingSuperIdx >= 0 ? db.users[existingSuperIdx] : {}),
      id: superAdminId,
      tenantId: updatedTenant.id,
      branchId: 'all',
      name: adminName,
      email: adminEmail,
      pinCode: adminPin,
      role: 'super_admin' as const,
      ...(baseCustomPerms ? { customPermissions: baseCustomPerms } : {}),
      active: true,
    };
    if (existingSuperIdx >= 0) {
      db.users[existingSuperIdx] = superAdminUser;
    } else {
      db.users = [superAdminUser, ...db.users];
    }

    const adminPassHash = adminPassword
      ? crypto.createHash('sha256').update(adminPassword).digest('hex')
      : '';

    const lock: InstallLockRecord = {
      installed: true,
      appName: 'A33maly',
      installedAt: new Date().toISOString(),
      dbDriver: dbConfig.driver,
    };
    const lockJson = JSON.stringify(lock, null, 2);

    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(DB_CONFIG_PATH, JSON.stringify(dbConfig, null, 2), 'utf-8');
      fs.writeFileSync(INSTALL_LOCK_PATH, lockJson, 'utf-8');
    } catch (err) {
      console.warn('Warning writing local config files:', err);
    }

    const envLines = [
      `NODE_ENV=production`,
      `APP_NAME="A33maly"`,
      `APP_PORT=${Number(process.env.PORT || 3000)}`,
      `INSTALLED=true`,
      `DB_CONNECTION=${dbConfig.driver}`,
      `DB_HOST=${dbConfig.host}`,
      `DB_PORT=${dbConfig.port}`,
      `DB_DATABASE=${dbConfig.database}`,
      `DB_USERNAME=${dbConfig.username}`,
      `DB_PASSWORD="${(dbConfig.password || '').replace(/"/g, '\\"')}"`,
      `DB_PREFIX=${dbConfig.prefix || 'a33_'}`,
      dbConfig.socketPath ? `DB_SOCKET=${dbConfig.socketPath}` : '',
      adminPassHash ? `ADMIN_PASS_SHA256=${adminPassHash}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      fs.writeFileSync(ENV_PATH, `${envLines}\n`, 'utf-8');
    } catch (err) {
      console.warn('Warning writing .env:', err);
    }

    // Persist synchronously to MySQL first when Hostinger MySQL is selected
    if (dbConfig.driver === 'mysql') {
      try {
        await saveStateToMysql(
          dbConfig,
          JSON.stringify(db, null, 2),
          buildMysqlSnapshot(db, {
            installLockJson: lockJson,
            adminPasswordSha256: adminPassHash || undefined,
          })
        );
        mysqlInstalledFlag = true;
      } catch (err) {
        res.status(500).json({
          success: false,
          message: `فشل إنشاء جداول وحفظ البيانات في قاعدة بيانات MySQL: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
        });
        return;
      }
    }

    saveStore({ installLockJson: lockJson, adminPasswordSha256: adminPassHash || undefined });

    res.json({
      success: true,
      message: 'تم إكمال تنصيب نظام A33maly وتجهيز قاعدة البيانات بنجاح.',
      data: {
        installed: true,
        installedAt: lock.installedAt,
        tenant: updatedTenant,
        adminUser: superAdminUser,
        branch: db.branches[0],
        dbConfig: readSafeDbConfig(),
      },
    });
  });

  // =========================================================================
  // Live Deployable Hosting Package Generator (Always Up-To-Date)
  // =========================================================================
  const collectFilesRecursive = (dirPath: string): string[] => {
    if (!fs.existsSync(dirPath)) return [];
    const out: string[] = [];
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        out.push(...collectFilesRecursive(full));
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
    return out;
  };

  const getLatestSourceMtimeMs = (): number => {
    const candidates = [
      ...collectFilesRecursive(path.resolve(__dirname, 'src')),
      ...collectFilesRecursive(path.resolve(__dirname, 'public')),
      path.resolve(__dirname, 'index.html'),
      path.resolve(__dirname, 'vite.config.ts'),
      path.resolve(__dirname, 'server.ts'),
      path.resolve(__dirname, 'serverMysql.ts'),
      path.resolve(__dirname, 'package.json'),
    ].filter((p) => fs.existsSync(p));
    let latest = 0;
    for (const file of candidates) {
      const mtime = fs.statSync(file).mtimeMs;
      if (mtime > latest) latest = mtime;
    }
    return latest;
  };

  app.get('/api/v1/hosting/package-info', (_req, res) => {
    const distIndex = path.resolve(__dirname, 'dist', 'index.html');
    const distExists = fs.existsSync(distIndex);
    const distMtime = distExists ? fs.statSync(distIndex).mtimeMs : 0;
    const latestSourceMtime = getLatestSourceMtimeMs();
    const pkgRaw = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as {
      version?: string;
    };
    res.json({
      success: true,
      appName: 'A33maly',
      version: pkgRaw.version || '1.0.0',
      distReady: distExists && distMtime >= latestSourceMtime,
      lastUpdatedAt: new Date(Math.max(latestSourceMtime, distMtime)).toISOString(),
      packageFileName: 'a33maly-hostinger-package.zip',
    });
  });

  let hostingBundlePromise: Promise<Buffer> | null = null;

  app.get('/api/v1/hosting/package.zip', rateLimiter, async (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    try {
      const buildBundle = async (): Promise<Buffer> => {
        const distIndex = path.resolve(__dirname, 'dist', 'index.html');
        const distMtime = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;
        const latestSrcMtime = getLatestSourceMtimeMs();

        // Ensure dist/ inside the downloaded hosting ZIP is ALWAYS up-to-date with the latest source edits
        if (!fs.existsSync(distIndex) || distMtime < latestSrcMtime) {
          execSync('npm run build', { cwd: __dirname, stdio: 'pipe' });
        }

        // Bundle production server.js with esbuild so Hostinger Shared Hosting runs pure `node server.js` without tsx or Vite RAM overhead
        const tmpServerJs = path.resolve(__dirname, 'dist', '_hostinger_server.mjs');
        execSync(
          `npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile="${tmpServerJs}" --banner:js="if(!process.env.NODE_ENV)process.env.NODE_ENV='production';"`,
          { cwd: __dirname, stdio: 'pipe' }
        );
        const bundledServerCode = fs.readFileSync(tmpServerJs);
        if (fs.existsSync(tmpServerJs)) fs.unlinkSync(tmpServerJs);

        const zip = new JSZip();
      const addFolderToZip = (folderName: string) => {
        const base = path.resolve(__dirname, folderName);
        if (!fs.existsSync(base)) return;
        for (const filePath of collectFilesRecursive(base)) {
          const rel = path.relative(__dirname, filePath).replace(/\\/g, '/');
          zip.file(rel, fs.readFileSync(filePath));
        }
      };

      // Include latest compiled production frontend & full source files
      addFolderToZip('dist');
      addFolderToZip('src');
      addFolderToZip('public');

      const rootFiles = ['server.ts', 'serverMysql.ts', 'tsconfig.json', 'vite.config.ts', 'index.html'];
      for (const rf of rootFiles) {
        const full = path.resolve(__dirname, rf);
        if (fs.existsSync(full)) {
          zip.file(rf, fs.readFileSync(full));
        }
      }

      // Add Hostinger Shared Hosting pure Node.js entry points (`server.js` + `app.js` for Phusion Passenger / hPanel)
      zip.file('server.js', bundledServerCode);
      zip.file('app.js', "if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';\nimport './server.js';\n");

      // Include complete 27-table MySQL DDL SQL file for Hostinger phpMyAdmin reference or manual import
      zip.file('database/a33maly_mysql_schema.sql', generateMysqlSchemaSql('a33_'));

      // Hostinger-friendly .env.example
      zip.file(
        '.env.example',
        [
          'NODE_ENV=production',
          'APP_NAME="A33maly"',
          'PORT=3000',
          '# Hostinger Shared Hosting MySQL Settings (hPanel -> Databases -> MySQL Databases)',
          'DB_CONNECTION=mysql',
          'DB_HOST=localhost',
          'DB_PORT=3306',
          'DB_DATABASE=u123456789_a33maly',
          'DB_USERNAME=u123456789_admin',
          'DB_PASSWORD=',
          'DB_PREFIX=a33_',
          '',
        ].join('\n')
      );

      // Prepare Hostinger-optimized package.json (`node server.js`, light runtime dependencies)
      const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as {
        name?: string;
        version?: string;
        private?: boolean;
        type?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const hostingPkg = {
        name: 'a33maly-pos',
        version: pkg.version || '1.0.0',
        private: true,
        type: 'module',
        main: 'server.js',
        engines: { node: '>=18.0.0' },
        scripts: {
          start: 'NODE_ENV=production node server.js',
          dev: 'tsx server.ts',
          build: 'vite build',
        },
        dependencies: pkg.dependencies || {},
      };
      zip.file('package.json', JSON.stringify(hostingPkg, null, 2));

      // Add Arabic Hostinger Shared Hosting Deployment Guide
      const deployGuide = `# دليل رفع وتشغيل تطبيق A33maly تلقائياً على استضافة هوستنجر المشتركة (Hostinger Shared Hosting)

## 1. إنشاء قاعدة بيانات MySQL من لوحة هوستنجر (hPanel)
1. افتح لوحة تحكم **hPanel** ← **Databases** ← **MySQL Databases**.
2. أنشئ قاعدة بيانات جديدة ومستخدم وكلمة مرور (مثال: \`u123456789_a33maly\`).
3. احتفظ بالبيانات التالية لاستخدامها في معالج التنصيب التلقائي:
   - **Host:** \`localhost\` (أو \`127.0.0.1\`)
   - **Port:** \`3306\`
   - **Database / Username / Password**
   - ملاحظة: مرفق أيضاً ملف \`database/a33maly_mysql_schema.sql\` في الحزمة للاستعراض أو الاستيراد اليدوي عبر phpMyAdmin إذا رغبت، علماً بأن معالج التنصيب ينشئ جميع الجداول (27 جدولاً) تلقائياً.

## 2. رفع الحزمة وتشغيل Node.js في هوستنجر
1. من **hPanel** ← **Websites** ← **Node.js Web App** (أو **File Manager**):
   - ارفع ملف \`a33maly-hostinger-YYYY-MM-DD.zip\` وفك الضغط في مجلد التطبيق.
   - حدد **Application Startup File** ليكون \`server.js\` (أو \`app.js\`) وبيئة التشغيل **Production**.
   - شغّل التثبيت التلقائي للحزم (\`npm install --omit=dev\`) ثم أعد تشغيل التطبيق (**Restart / Start**).
2. أو عبر SSH:
   \`\`\`bash
   npm install --omit=dev
   npm start
   \`\`\`

## 3. معالج التنصيب التلقائي
عند فتح رابط موقعك لأول مرة، سيظهر **معالج تنصيب A33maly** تلقائياً:
1. يفحص صلاحيات السيرفر وبيئة التشغيل على هوستنجر.
2. يختبر الاتصال بقاعدة بيانات MySQL على هوستنجر وينشئ جميع الجداول الـ 27 الكاملة تلقائياً لكل أقسام النظام (الفروع، المخازن، المستخدمين، الأصناف والمنتجات، الورديات، الفواتير، المشتريات، فواتير المخزون، المصروفات، شجرة الحسابات، السندات المحاسبية، العملاء، الموردين، الملصقات، الإشعارات، مفاتيح API وسجل التدقيق).
3. يحفظ بيانات الشركة والشعار وحساب السوبر أدمن وملف \`.env\` مباشرة.
`;
      zip.file('HOSTINGER_SHARED_GUIDE_AR.md', deployGuide);

        return zip.generateAsync({
          type: 'nodebuffer',
          compression: 'DEFLATE',
          compressionOptions: { level: 6 },
        });
      };

      if (!hostingBundlePromise) {
        hostingBundlePromise = buildBundle().finally(() => {
          hostingBundlePromise = null;
        });
      }
      const zipBuffer = await hostingBundlePromise;

      const dateTag = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="a33maly-hostinger-${dateTag}.zip"`);
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.send(zipBuffer);
    } catch (err) {
      hostingBundlePromise = null;
      res.status(500).json({
        success: false,
        message: `تعذر تجهيز حزمة الاستضافة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
    }
  });

  const httpServer = http.createServer(app);

  // Mount Vite middleware in development, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global Express error handler so malformed JSON or unexpected route errors never crash the server
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Express route error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'حدث خطأ غير متوقع في الخادم، يرجى المحاولة مجدداً.',
      });
    }
  });

  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`A33maly server listening on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

startServer();
