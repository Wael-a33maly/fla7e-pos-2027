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
import { ConflictRecord, Expense, Invoice, Shift } from './src/types/pos';
import { classifyPaymentMethodType, mergeChartOfAccounts } from './src/utils/accountingEngine';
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

interface PersistedStore extends AppSeedBundle {
  processedIdempotencyKeys: Record<string, { invoiceId: string; createdAt: string }>;
  conflicts: ConflictRecord[];
  activeSessions: Record<string, ActiveUserSession>;
}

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
    if (u.role !== 'super_admin' && u.branchId === 'all') {
      storeDirty = true;
      return { ...u, branchId: parsed.branches?.[0]?.id || 'br_nakheel_salmiya' };
    }
    return u;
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
  if (Array.isArray(parsed.purchases)) {
    parsed.purchases = parsed.purchases.map((p) => {
      if (!p.userId) {
        storeDirty = true;
        return { ...p, userId: 'usr_nakheel_wh' };
      }
      return p;
    });
  }
  if (Array.isArray(parsed.tenants) && parsed.tenants[0]) {
    if (!parsed.tenants[0].settings.scaleBarcodePrefixes) {
      parsed.tenants[0].settings.scaleBarcodePrefixes = ['20', '21', '22', '27', '28', '29'];
      storeDirty = true;
    }
    if (parsed.tenants[0].settings.allowNegativeStock === undefined) {
      parsed.tenants[0].settings.allowNegativeStock = false;
      storeDirty = true;
    }
    if (parsed.tenants[0].settings.offlineSingleInvoiceNumber === undefined) {
      parsed.tenants[0].settings.offlineSingleInvoiceNumber = false;
      storeDirty = true;
    }
    if (!parsed.tenants[0].settings.defaultPrintFormat) {
      parsed.tenants[0].settings.defaultPrintFormat = 'thermal';
      storeDirty = true;
    }
    if (!parsed.tenants[0].settings.invoiceSystemMode) {
      parsed.tenants[0].settings.invoiceSystemMode = 'thermal_only';
      storeDirty = true;
    }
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
    customers: store.customers || [],
    suppliers: store.suppliers || [],
    shifts: store.shifts || [],
    invoices: store.invoices || [],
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
    const { tenantId, userId, pinCode, sessionId, deviceId, deviceLabel } = req.body as {
      tenantId?: string;
      userId?: string;
      pinCode?: string;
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

    const matchedUsers = candidateUsers.filter(
      (u) => Boolean(u.pinCode) && timingSafeStringEqual(String(u.pinCode).trim(), cleanPin)
    );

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
    if (sessionId) {
      sessionData = {
        sessionId: String(sessionId),
        deviceId: String(deviceId || ''),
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

  // Single Active Session per User (Auto-kick previous devices immediately on new login)
  app.post('/api/v1/auth/login-session', (req, res) => {
    const { userId, sessionId, deviceId, deviceLabel } = req.body as {
      userId?: string;
      sessionId?: string;
      deviceId?: string;
      deviceLabel?: string;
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
    const session: ActiveUserSession = {
      sessionId,
      deviceId: deviceId || '',
      deviceLabel: deviceLabel || 'متصفح / جهاز آخر',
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

  // Tenant-scoped Bootstrap
  app.get('/api/v1/bootstrap', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    res.json({
      success: true,
      data: {
        tenant: db.tenants.find((t) => t.id === tenantId),
        branches: db.branches.filter((b) => b.tenantId === tenantId),
        warehouses: (db.warehouses || []).filter((w) => w.tenantId === tenantId),
        users: db.users.filter((u) => u.tenantId === tenantId),
        categories: db.categories.filter((c) => c.tenantId === tenantId),
        units: db.units.filter((u) => u.tenantId === tenantId),
        products: db.products.filter((p) => p.tenantId === tenantId),
        paymentMethods: db.paymentMethods.filter((pm) => pm.tenantId === tenantId),
        salesReps: (db.salesReps || []).filter((sr) => sr.tenantId === tenantId),
        customers: db.customers.filter((c) => c.tenantId === tenantId),
        shifts: db.shifts.filter((s) => s.tenantId === tenantId),
        invoices: db.invoices.filter((i) => i.tenantId === tenantId),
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

    const isPrivileged =
      !callerUser ||
      callerUser.role === 'super_admin' ||
      callerUser.role === 'tenant_admin' ||
      callerUser.role === 'branch_manager';

    const payload = req.body as Partial<AppSeedBundle>;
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
        db.tenants = db.tenants.map((t) => (t.id === tenantId ? updated : t));
      }
    }
    if (isPrivileged) {
      db.branches = mergeByTenant(db.branches, payload.branches);
      db.warehouses = mergeByTenant(db.warehouses || [], payload.warehouses);
      db.users = mergeByTenant(db.users, payload.users);
      db.paymentMethods = mergeByTenant(db.paymentMethods, payload.paymentMethods);
      db.apiKeys = mergeByTenant(db.apiKeys, payload.apiKeys);
      db.webhooks = mergeByTenant(db.webhooks, payload.webhooks);
      if (Array.isArray(payload.pushRules)) db.pushRules = payload.pushRules;
    }
    db.categories = mergeByTenant(db.categories, payload.categories);
    db.units = mergeByTenant(db.units, payload.units);
    db.products = mergeByTenant(db.products, payload.products);
    db.salesReps = mergeByTenant(db.salesReps || [], payload.salesReps);
    db.customers = mergeByTenant(db.customers, payload.customers);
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

    saveStore();
    res.json({ success: true });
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

  // Raw TCP IP:9100 Thermal Label Printer Dispatch
  app.post('/api/v1/labels/print-raw', rateLimiter, resolveTenant, async (req, res) => {
    const { ip, port = 9100, payload } = req.body as { ip: string; port?: number; payload: string };
    if (!ip || !payload) {
      res.status(422).json({ success: false, message: 'عنوان IP للطابعة ومحتوى الأوامر مطلوبان.' });
      return;
    }

    const sendRawTcp = () =>
      new Promise<{ sent: boolean; message: string }>((resolve) => {
        const socket = new net.Socket();
        let settled = false;
        socket.setTimeout(1800);
        socket.connect(port, ip, () => {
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

  app.get('/api/v1/hosting/package.zip', async (_req, res) => {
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
