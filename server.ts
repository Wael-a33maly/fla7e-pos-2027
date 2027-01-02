import { execSync } from 'child_process';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import helmet from 'helmet';
import http from 'http';
import JSZip from 'jszip';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import * as webPush from 'web-push';
import { AppSeedBundle, INITIAL_SEED } from './src/data/seedData';
import { buildSystemCashCustomer, ensureSystemCashCustomer } from './src/utils/cashCustomer';
import {
  BASE_UNIT_CHANGE_WITH_ADDITIONAL_ERROR,
  findBarcodeConflict,
  findBaseUnitConflicts,
  findNonStockablePurchaseItem,
  NON_STOCKABLE_PURCHASE_ERROR,
  normalizeProductStockable,
} from './src/utils/variantUnits';
import {
  ApiKeyRecord,
  ConflictRecord,
  DriverSettlement,
  Expense,
  InstallmentPlan,
  Invoice,
  InvoiceNumberingRule,
  InvoiceNumberingType,
  ProductBatch,
  PurchaseOrder,
  SalesRepCommissionScheme,
  SerialNumberRecord,
  Shift,
  StoreCoupon,
  StoreDeliveryZone,
  StoreOrder,
  StoreOrderItem,
  StorePaymentMethodKey,
  StorePaymentStatus,
  User,
  UserAuthMode,
} from './src/types/pos';
import {
  compareNumericStrings,
  computeLastUsedNumericForType,
  computeNextCandidateNumber,
  extractDigitsMatchingRule,
  formatInvoiceNumberWithRule,
  getInvoiceNumberingRuleFromSettings,
  INVOICE_NUMBERING_TYPES,
  incrementNumericString,
  normalizeNumericDigits,
  resolveInvoiceTypeForNumbering,
  sanitizeInvoiceNumberingRule,
} from './src/utils/invoiceNumbering';
import { classifyPaymentMethodType, mergeChartOfAccounts } from './src/utils/accountingEngine';
import {
  DEFAULT_PRINT_PREFERENCES,
  sanitizePrintPreferences,
} from './src/utils/invoicePrintA4';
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
import { normalizeProductImages } from './src/utils/productImage';
import {
  applyWarehouseStockChange,
  buildDefaultWarehouseForBranch,
  normalizeWarehousesForBranches,
  reconcileProductsWithWarehouses,
} from './src/utils/warehouseHelpers';
import {
  MysqlChartAccountRow,
  MysqlStoreSnapshot,
  allocateNextInvoiceNumberMysql,
  generateMysqlSchemaSql,
  getMysqlTableCount,
  loadStateFromMysql,
  saveStateToMysql,
  testMysqlConnection,
} from './serverMysql';
import {
  DEFAULT_P6_PUSH_RULES,
  NotificationLogEntity,
  P6PushRuleEntity,
  PushSubscriptionEntity,
  VapidSettingsEntity,
  WebhookConfigEntity,
  WebhookDeadLetterEntity,
  WebhookDeliveryEntity,
  WEBHOOK_SUPPORTED_EVENTS,
  buildOpenApiHtmlPage,
  buildOpenApiSpec,
  decryptPushSubscriptionKey,
  decryptSecret,
  encryptPushSubscriptionKey,
  encryptSecret,
  evaluatePushRuleMatch,
  generateVapidKeyPair,
  isSafeWebhookUrl,
  pruneOldDeadLetters,
  pruneOldIdempotencyKeys,
  scheduleWebhookRetry,
  signWebhookPayload,
  ttlCacheGet,
  ttlCacheInvalidatePrefix,
  ttlCacheSet,
} from './serverP6';

import {
  getDataFilePaths,
  inspectDataDir,
  migrateLegacyDataDirIfNeeded,
  resolveDataDir,
  resolveReadableDataFile,
} from './serverDataDir';

// hPanel / OS Environment Variables always take precedence over local .env (override: false is explicit)
dotenv.config({ override: false });

const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dataDirState = resolveDataDir({ appRoot: __dirname });
const LEGACY_DATA_DIR = dataDirState.legacyDataDir;
let effectiveDataDirState = dataDirState;
if (!dataDirState.writable) {
  const legacyProbe = resolveDataDir({ appRoot: __dirname, envDataDir: '' });
  if (legacyProbe.writable) {
    effectiveDataDirState = legacyProbe;
  } else {
    const tmpFallback = resolveDataDir({
      appRoot: __dirname,
      envDataDir: path.join(os.tmpdir(), 'a33maly-data'),
    });
    if (tmpFallback.writable) {
      effectiveDataDirState = tmpFallback;
    }
  }
}
const DATA_DIR = effectiveDataDirState.dataDir;
const effectiveDataDirWritable = effectiveDataDirState.writable;
const dataFilePaths = getDataFilePaths(DATA_DIR);
const STORE_PATH = dataFilePaths.storePath;
const INSTALL_LOCK_PATH = dataFilePaths.installLockPath;
const DB_CONFIG_PATH = dataFilePaths.dbConfigPath;
const ENV_PATH = path.resolve(__dirname, '.env');
const dataMigrationReport = migrateLegacyDataDirIfNeeded(DATA_DIR, LEGACY_DATA_DIR, effectiveDataDirWritable);

console.log(
  `[storage] DATA_DIR=${DATA_DIR} (configured=${dataDirState.dataDir}, source=${effectiveDataDirState.resolvedFrom}, insideBuildDir=${effectiveDataDirState.insideBuildDir}, writable=${effectiveDataDirWritable})`
);
if (!dataDirState.writable && dataDirState.error) {
  console.warn(
    `[storage] WARNING: Configured DATA_DIR (${dataDirState.dataDir}) is not writable (${dataDirState.error}); using writable fallback ${DATA_DIR}.`
  );
}
if (dataMigrationReport.migratedFiles.length > 0) {
  console.log(`[storage] Migrated legacy data files to DATA_DIR: ${dataMigrationReport.migratedFiles.join(', ')}`);
}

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

function hasMeaningfulStoreData(candidate?: Partial<PersistedStore> | null): boolean {
  if (!candidate) return false;
  const usersCount = Array.isArray(candidate.users) ? candidate.users.length : 0;
  const invoicesCount = Array.isArray(candidate.invoices) ? candidate.invoices.length : 0;
  const productsCount = Array.isArray(candidate.products) ? candidate.products.length : 0;
  const customersCount = Array.isArray(candidate.customers) ? candidate.customers.length : 0;
  return usersCount > 0 || invoicesCount > 0 || productsCount > 0 || customersCount > 0;
}

function isServerInstalled(): boolean {
  if (process.env.A33MALY_FORCE_INSTALL === 'true') return false;
  if (mysqlInstalledFlag) return true;
  const readableLockPath = resolveReadableDataFile(INSTALL_LOCK_PATH, LEGACY_DATA_DIR, 'install-lock.json');
  if (readableLockPath) {
    try {
      const lock = JSON.parse(fs.readFileSync(readableLockPath, 'utf-8')) as Partial<InstallLockRecord>;
      return Boolean(lock.installed);
    } catch {
      return false;
    }
  }
  if (process.env.INSTALLED === 'true') return true;
  // Never force the setup wizard if live store records are already present in memory or on disk
  if (typeof db !== 'undefined' && hasMeaningfulStoreData(db)) return true;
  // Pre-seeded environments (e.g. active preview with existing store) remain accessible,
  // while fresh hosting deployments without data/ launch the Setup Wizard automatically.
  return storeExistedAtBoot;
}

function readInstallLock(): InstallLockRecord | null {
  const readableLockPath = resolveReadableDataFile(INSTALL_LOCK_PATH, LEGACY_DATA_DIR, 'install-lock.json');
  if (!readableLockPath) return null;
  try {
    return JSON.parse(fs.readFileSync(readableLockPath, 'utf-8')) as InstallLockRecord;
  } catch {
    return null;
  }
}

function readFullDbConfig(): DbConfigRecord {
  const readableDbConfigPath = resolveReadableDataFile(DB_CONFIG_PATH, LEGACY_DATA_DIR, 'db-config.json');
  if (readableDbConfigPath) {
    try {
      const cfg = JSON.parse(fs.readFileSync(readableDbConfigPath, 'utf-8')) as Partial<DbConfigRecord>;
      return {
        driver: cfg.driver || 'file',
        host: cfg.host || 'localhost',
        port: Number(cfg.port) || 3306,
        database: cfg.database || process.env.DB_DATABASE || 'a33maly_pos',
        username: cfg.username || process.env.DB_USERNAME || 'root',
        password: cfg.password ?? process.env.DB_PASSWORD ?? '',
        prefix:
          cfg.prefix !== undefined
            ? cfg.prefix
            : process.env.DB_PREFIX !== undefined
              ? process.env.DB_PREFIX
              : 'a33_',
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
    prefix: process.env.DB_PREFIX !== undefined ? process.env.DB_PREFIX : 'a33_',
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
  fiscalArchiveId?: string | null;
  expiresAt?: string;
  refreshTokenHash?: string;
  refreshExpiresAt?: string;
}

type ServerUser = User & { pinHash?: string; passwordHash?: string };

interface PersistedStore extends AppSeedBundle {
  users: ServerUser[];
  installmentPlans?: InstallmentPlan[];
  quotations?: Array<Record<string, unknown>>;
  loyaltyTxs?: Array<Record<string, unknown>>;
  roleTemplates?: Array<Record<string, unknown>>;
  salesRepCommissionSchemes?: SalesRepCommissionScheme[];
  driverSettlements?: DriverSettlement[];
  purchaseOrders?: PurchaseOrder[];
  productBatches?: ProductBatch[];
  serialRecords?: SerialNumberRecord[];
  processedIdempotencyKeys: Record<string, { invoiceId: string; createdAt: string }>;
  conflicts: ConflictRecord[];
  activeSessions: Record<string, ActiveUserSession>;
  stateRevisions?: Record<string, number>;
  invoiceNumberSequences?: Record<string, Record<string, { lastNumber: string; updatedAt: string }>>;
  p6PushSubscriptions?: PushSubscriptionEntity[];
  p6PushRules?: P6PushRuleEntity[];
  p6NotificationsLog?: NotificationLogEntity[];
  p6VapidSettings?: Record<string, VapidSettingsEntity>;
  p6Webhooks?: WebhookConfigEntity[];
  p6WebhookDeliveries?: WebhookDeliveryEntity[];
  p6WebhookDeadLetters?: WebhookDeadLetterEntity[];
}

function resolveUserAuthMode(u: ServerUser): UserAuthMode {
  if (u.authMode === 'pin' || u.authMode === 'password' || u.authMode === 'both') {
    return u.authMode;
  }
  const hasPinCred = Boolean(u.pinHash || (u.pinCode && String(u.pinCode).trim()));
  const hasPassCred = Boolean(u.passwordHash || (typeof u.password === 'string' && u.password.length > 0));
  if (hasPinCred && hasPassCred) return 'both';
  if (hasPassCred && !hasPinCred) return 'password';
  return 'pin';
}

function hashUserPin(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyUserPinHash(secret: string, stored?: string): boolean {
  if (!stored || !stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const derived = crypto.scryptSync(secret, salt, 32);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyUserPin(secret: string, user: ServerUser): boolean {
  const raw = typeof secret === 'string' ? secret : String(secret || '');
  if (raw.length === 0 || raw.length > 512) return false;
  const mode = resolveUserAuthMode(user);

  if (mode === 'pin' || mode === 'both') {
    const cleanPin = raw.trim();
    if (cleanPin) {
      if (user.pinHash && verifyUserPinHash(cleanPin, user.pinHash)) return true;
      if (user.pinCode && timingSafeStringEqual(String(user.pinCode).trim(), cleanPin)) return true;
    }
  }

  if (mode === 'password' || mode === 'both') {
    if (user.passwordHash && verifyUserPinHash(raw, user.passwordHash)) return true;
    if (typeof user.password === 'string' && user.password.length > 0 && timingSafeStringEqual(user.password, raw)) {
      return true;
    }
  }

  return false;
}

function mergeServerUserCredentials(incoming: ServerUser, prev: ServerUser | undefined, tenantId: string): ServerUser {
  const cleanPin = String(incoming.pinCode || '').trim();
  const incomingPassword = typeof incoming.password === 'string' ? incoming.password : '';
  const requestedMode = resolveUserAuthMode(
    incoming.authMode
      ? incoming
      : {
          ...incoming,
          pinHash: incoming.pinHash ?? prev?.pinHash,
          passwordHash: incoming.passwordHash ?? prev?.passwordHash,
        }
  );

  let pinHash: string | undefined;
  if (requestedMode !== 'password') {
    if (cleanPin && /^\d{4,10}$/.test(cleanPin)) {
      pinHash = hashUserPin(cleanPin);
    } else {
      pinHash = incoming.pinHash ?? prev?.pinHash;
    }
  }

  let passwordHash: string | undefined;
  if (requestedMode !== 'pin') {
    if (incomingPassword.length > 0 && incomingPassword.length <= 512) {
      passwordHash = hashUserPin(incomingPassword);
    } else {
      passwordHash = incoming.passwordHash ?? prev?.passwordHash;
    }
  }

  const { password: _pwd, hasPin: _hp, hasPassword: _hpw, ...cleanRest } = incoming;
  return {
    ...cleanRest,
    tenantId,
    authMode: requestedMode,
    pinCode: '',
    pinHash,
    passwordHash,
  };
}

function sanitizeUserForClient(u: ServerUser): User {
  const { pinHash: _pinHash, passwordHash: _passwordHash, password: _password, ...rest } = u;
  const authMode = resolveUserAuthMode(u);
  return {
    ...rest,
    authMode,
    pinCode: '',
    hasPin: Boolean(u.pinHash || (u.pinCode && String(u.pinCode).trim())),
    hasPassword: Boolean(u.passwordHash || (typeof u.password === 'string' && u.password.length > 0)),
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

function createCleanProductionStore(companyName = 'A33maly'): PersistedStore {
  const nowIso = new Date().toISOString();
  const tenantId = 'tenant_main';
  const branchId = 'br_main';
  const mainBranch = {
    id: branchId,
    tenantId,
    name: 'الفرع الرئيسي',
    code: 'MAIN-01',
    phone: '',
    address: '',
    printerIp: '',
    active: true,
  };
  return {
    tenants: [
      {
        id: tenantId,
        name: companyName,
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
          receiptHeader: companyName,
          receiptFooter: 'شكراً لتسوقكم معنا',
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
        createdAt: nowIso,
      },
    ],
    branches: [mainBranch],
    warehouses: [buildDefaultWarehouseForBranch(mainBranch)],
    users: [],
    categories: [],
    units: [],
    products: [],
    paymentMethods: [
      { id: 'pm_cash', tenantId, name: 'نقدي', type: 'cash', active: true, sortOrder: 1 },
      { id: 'pm_knet', tenantId, name: 'كي نت', type: 'knet', active: true, sortOrder: 2 },
      { id: 'pm_visa', tenantId, name: 'فيزا / ماستركارد', type: 'card', active: true, sortOrder: 3 },
      { id: 'pm_credit', tenantId, name: 'آجل عملاء', type: 'credit', active: true, sortOrder: 4 },
    ],
    salesReps: [],
    customers: [buildSystemCashCustomer(tenantId, nowIso)],
    shifts: [],
    invoices: [],
    suppliers: [],
    purchases: [],
    purchaseOrders: [],
    warehouseInvoices: [],
    productBatches: [],
    serialRecords: [],
    expenses: [],
    accountingVouchers: [],
    installmentPlans: [],
    quotations: [],
    loyaltyTxs: [],
    roleTemplates: [],
    salesRepCommissionSchemes: [],
    labelTemplates: [],
    printJobs: [],
    pushRules: structuredClone(INITIAL_SEED.pushRules),
    pushSubscriptions: [],
    notifications: [],
    apiKeys: [],
    webhooks: [],
    auditLogs: [],
    conflicts: [],
    storeSettings: {
      [tenantId]: {
        ...DEFAULT_STORE_SETTINGS,
        storeTitle: companyName,
        contactPhone: '',
        whatsappNumber: '',
        contactEmail: '',
      },
    },
    storeSlides: [],
    storeOffers: [],
    storeCoupons: [],
    storeDeliveryZones: [],
    storeDrivers: [],
    driverSettlements: [],
    storeCustomers: [],
    storeOrders: [],
    processedIdempotencyKeys: {},
    activeSessions: {},
    invoiceNumberSequences: {},
  };
}

// SINGLE-COMPANY MODE: Official Single-Company, Multi-Branch architecture.
// Multi-tenant creation is disabled; any secondary tenant records in legacy backups/stores are pruned to primaryTenantId.
function normalizePersistedStore(parsed: PersistedStore): { store: PersistedStore; dirty: boolean } {
  const isProd = process.env.NODE_ENV === 'production';
  const primaryTenantId = parsed.tenants?.[0]?.id || (isProd ? 'tenant_main' : INITIAL_SEED.tenants[0].id);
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
    if (!next.passwordHash && typeof next.password === 'string' && next.password.length > 0) {
      storeDirty = true;
      const { password: rawPwd, ...restUser } = next;
      next = { ...restUser, passwordHash: hashUserPin(rawPwd) };
    }
    const inferredMode = resolveUserAuthMode(next);
    if (next.authMode !== inferredMode) {
      storeDirty = true;
      next = { ...next, authMode: inferredMode };
    }
    return next;
  });
  if (!Array.isArray(parsed.warehouses)) {
    parsed.warehouses = isProd ? [] : structuredClone(INITIAL_SEED.warehouses);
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
    parsed.warehouseInvoices = isProd ? [] : structuredClone(INITIAL_SEED.warehouseInvoices);
    storeDirty = true;
  }
  if (!Array.isArray(parsed.accountingVouchers)) {
    parsed.accountingVouchers = isProd ? [] : structuredClone(INITIAL_SEED.accountingVouchers);
    storeDirty = true;
  }
  if (!Array.isArray(parsed.salesReps)) {
    parsed.salesReps = isProd ? [] : structuredClone(INITIAL_SEED.salesReps);
    storeDirty = true;
  }
  {
    const cashEnsured = ensureSystemCashCustomer(parsed.customers, primaryTenantId);
    if (cashEnsured.changed) {
      parsed.customers = cashEnsured.customers;
      storeDirty = true;
    }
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
  if (!Array.isArray(parsed.purchaseOrders)) {
    parsed.purchaseOrders = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.productBatches)) {
    parsed.productBatches = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.serialRecords)) {
    parsed.serialRecords = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.p6PushSubscriptions)) {
    parsed.p6PushSubscriptions = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.p6PushRules) || parsed.p6PushRules.length === 0) {
    parsed.p6PushRules = structuredClone(DEFAULT_P6_PUSH_RULES);
    storeDirty = true;
  }
  if (!Array.isArray(parsed.p6NotificationsLog)) {
    parsed.p6NotificationsLog = [];
    storeDirty = true;
  }
  if (!parsed.p6VapidSettings || typeof parsed.p6VapidSettings !== 'object' || Array.isArray(parsed.p6VapidSettings)) {
    parsed.p6VapidSettings = {};
    storeDirty = true;
  }
  if (!Array.isArray(parsed.p6Webhooks)) {
    parsed.p6Webhooks = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.p6WebhookDeliveries)) {
    parsed.p6WebhookDeliveries = [];
    storeDirty = true;
  }
  if (!Array.isArray(parsed.p6WebhookDeadLetters)) {
    parsed.p6WebhookDeadLetters = [];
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
      parsed.storeSlides = isProd ? [] : createDefaultStoreSlides(primaryTenant.id);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeOffers)) {
      parsed.storeOffers = isProd ? [] : structuredClone(INITIAL_SEED.storeOffers || []);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeCoupons)) {
      parsed.storeCoupons = isProd ? [] : structuredClone(INITIAL_SEED.storeCoupons || []);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.storeDeliveryZones)) {
      parsed.storeDeliveryZones = isProd
        ? []
        : createDefaultStoreDeliveryZones(
            primaryTenant.id,
            (parsed.branches || []).map((b) => b.id)
          );
      storeDirty = true;
    } else if (!isProd) {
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
      parsed.storeDrivers = isProd ? [] : structuredClone(INITIAL_SEED.storeDrivers || []);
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
    if (!Array.isArray(parsed.driverSettlements)) {
      parsed.driverSettlements = [];
      storeDirty = true;
    }
    if (!parsed.invoiceNumberSequences || typeof parsed.invoiceNumberSequences !== 'object' || Array.isArray(parsed.invoiceNumberSequences)) {
      parsed.invoiceNumberSequences = {};
      storeDirty = true;
    }
  }
  if (Array.isArray(parsed.products)) {
    parsed.products = parsed.products.map((p) => {
      if (p.isStockable === undefined) {
        storeDirty = true;
        return normalizeProductStockable(p);
      }
      return p;
    });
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
        !isProd &&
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
  if (
    !isProd &&
    Array.isArray(parsed.products) &&
    !parsed.products.some((p) => p.variants?.some((v) => v.isWeighable))
  ) {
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
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn(`[storage] Cannot create DATA_DIR=${DATA_DIR}:`, err instanceof Error ? err.message : err);
  }
  const readableStorePath = resolveReadableDataFile(STORE_PATH, LEGACY_DATA_DIR, 'mizan-store.json');
  if (!readableStorePath) {
    if (process.env.NODE_ENV === 'production') {
      return createCleanProductionStore();
    }
    const initial: PersistedStore = {
      ...structuredClone(INITIAL_SEED),
      processedIdempotencyKeys: {},
      conflicts: [],
      activeSessions: {},
    };
    return initial;
  }
  try {
    const raw = fs.readFileSync(readableStorePath, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedStore;
    const { store, dirty } = normalizePersistedStore(parsed);
    if (dirty && effectiveDataDirWritable) {
      try {
        fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf-8');
      } catch (writeErr) {
        console.warn(`[storage] Could not write normalized store to ${STORE_PATH}:`, writeErr instanceof Error ? writeErr.message : writeErr);
      }
    }
    return store;
  } catch (err) {
    // Preserve unreadable store file before falling back so existing data is never silently lost
    try {
      if (fs.existsSync(readableStorePath)) {
        const backupPath = path.join(DATA_DIR, `mizan-store.corrupt.${Date.now()}.json`);
        fs.copyFileSync(readableStorePath, backupPath);
        console.error(`[store] Failed to parse ${readableStorePath}; preserved backup at ${backupPath}:`, err);
      }
    } catch {
      // ignore backup copy failure
    }
    if (process.env.NODE_ENV === 'production') {
      return createCleanProductionStore();
    }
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
    driverSettlements: store.driverSettlements || [],
    storeCustomers: (store.storeCustomers || []) as unknown as Array<Record<string, unknown>>,
    storeOrders: store.storeOrders || [],
    purchaseOrders: store.purchaseOrders || [],
    productBatches: store.productBatches || [],
    serialRecords: store.serialRecords || [],
    processedIdempotencyKeys: store.processedIdempotencyKeys || {},
    activeSessions: store.activeSessions || {},
    invoiceNumberSequences: store.invoiceNumberSequences || {},
    installLockJson: extra?.installLockJson,
    adminPasswordSha256: extra?.adminPasswordSha256,
  };
}

let mysqlSyncInFlight = false;
let mysqlSyncRetryTimer: ReturnType<typeof setTimeout> | null = null;
let mysqlSyncPending: {
  dbCfg: DbConfigRecord;
  payloadJson: string;
  snapshot: MysqlStoreSnapshot;
} | null = null;
const mysqlSyncState: {
  status: 'disabled' | 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncedAt: string | null;
  lastError: string | null;
  retryCount: number;
  consecutiveFailures: number;
  nextRetryAt: string | null;
} = {
  status: 'disabled',
  lastSyncedAt: null,
  lastError: null,
  retryCount: 0,
  consecutiveFailures: 0,
  nextRetryAt: null,
};

function flushMysqlSyncQueue() {
  if (mysqlSyncInFlight || !mysqlSyncPending) return;
  if (mysqlSyncRetryTimer) {
    clearTimeout(mysqlSyncRetryTimer);
    mysqlSyncRetryTimer = null;
  }
  const nextJob = mysqlSyncPending;
  mysqlSyncPending = null;
  mysqlSyncInFlight = true;
  mysqlSyncState.status = 'syncing';
  mysqlSyncState.nextRetryAt = null;
  saveStateToMysql(nextJob.dbCfg, nextJob.payloadJson, nextJob.snapshot)
    .then(() => {
      mysqlSyncState.status = 'ok';
      mysqlSyncState.lastSyncedAt = new Date().toISOString();
      mysqlSyncState.lastError = null;
      mysqlSyncState.consecutiveFailures = 0;
      mysqlSyncState.retryCount = 0;
      mysqlSyncState.nextRetryAt = null;
    })
    .catch((err) => {
      console.error('Failed to sync store to Hostinger MySQL:', err);
      mysqlSyncState.status = 'error';
      mysqlSyncState.lastError = err instanceof Error ? err.message : String(err);
      mysqlSyncState.consecutiveFailures += 1;
      if (mysqlSyncState.consecutiveFailures <= 5) {
        mysqlSyncState.retryCount += 1;
        // Exponential backoff: 5s, 10s, 20s, 40s, 60s
        const delayMs = Math.min(60_000, 5_000 * Math.pow(2, mysqlSyncState.consecutiveFailures - 1));
        mysqlSyncState.nextRetryAt = new Date(Date.now() + delayMs).toISOString();
        // Re-queue latest job if nothing newer replaced it
        if (!mysqlSyncPending) {
          mysqlSyncPending = {
            dbCfg: nextJob.dbCfg,
            payloadJson: JSON.stringify(db, null, 2),
            snapshot: buildMysqlSnapshot(db),
          };
        }
        mysqlSyncRetryTimer = setTimeout(() => {
          mysqlSyncRetryTimer = null;
          flushMysqlSyncQueue();
        }, delayMs);
      }
    })
    .finally(() => {
      mysqlSyncInFlight = false;
      if (mysqlSyncPending && mysqlSyncState.status !== 'error') {
        flushMysqlSyncQueue();
      }
    });
}

function saveStore(extra?: { installLockJson?: string; adminPasswordSha256?: string }) {
  ttlCacheInvalidatePrefix('products:');
  ttlCacheInvalidatePrefix('bootstrap_public:');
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
    mysqlSyncState.consecutiveFailures = 0;
    mysqlSyncPending = {
      dbCfg,
      payloadJson,
      snapshot: buildMysqlSnapshot(db, extra),
    };
    flushMysqlSyncQueue();
  } else {
    mysqlSyncState.status = 'disabled';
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

const REFRESH_COOKIE_NAME = 'mizan_rt';

function isSecurityHardeningEnabled(): boolean {
  return process.env.SECURITY_HARDENING !== 'false';
}

function isSecurityLegacyMode(): boolean {
  return process.env.SECURITY_LEGACY_MODE === 'true';
}

function isStrictAuthEnabled(): boolean {
  return process.env.SECURITY_STRICT_AUTH !== 'false';
}

function getSessionTtlMs(): number {
  const raw = Number(process.env.SESSION_TTL_MINUTES || 60);
  const minutes = Number.isFinite(raw) ? Math.min(Math.max(raw, 5), 10080) : 60;
  return minutes * 60_000;
}

function getRefreshTtlMs(): number {
  return 7 * 24 * 60 * 60_000;
}

function logSecurityEvent(event: string, meta: Record<string, unknown> = {}): void {
  try {
    console.warn(
      JSON.stringify({
        ts: new Date().toISOString(),
        type: 'security_event',
        event,
        ...meta,
      })
    );
  } catch {
    // ignore logging failure
  }
}

function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf-8').digest('hex');
}

function generateServerSessionId(): string {
  return `sess_${crypto.randomBytes(24).toString('base64url')}`;
}

function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function toPublicSession(session: ActiveUserSession): Omit<ActiveUserSession, 'refreshTokenHash'> {
  const { refreshTokenHash: _omitted, ...publicPart } = session;
  return publicPart;
}

function isSessionExpired(session: ActiveUserSession): boolean {
  if (!session.expiresAt) return false;
  const ts = Date.parse(session.expiresAt);
  return Number.isFinite(ts) && ts <= Date.now();
}

function isRefreshExpired(session: ActiveUserSession): boolean {
  if (!session.refreshExpiresAt) return true;
  const ts = Date.parse(session.refreshExpiresAt);
  return !Number.isFinite(ts) || ts <= Date.now();
}

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function setRefreshTokenCookie(res: Response, token: string, maxAgeSec: number): void {
  const cookie = `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`;
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookie);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookie]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookie]);
  }
}

function clearRefreshTokenCookie(res: Response): void {
  setRefreshTokenCookie(res, '', 0);
}

function isCookieRequestAllowed(req: Request): boolean {
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (requestedWith.length > 0) return true;
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    const hostHeader = String(req.headers.host || '').trim().toLowerCase();
    return Boolean(
      (forwardedHost && originHost === forwardedHost) ||
      (hostHeader && originHost === hostHeader)
    );
  } catch {
    return false;
  }
}

function toSafeUserSummary(user: ServerUser) {
  return {
    id: user.id,
    tenantId: user.tenantId,
    branchId: user.branchId,
    name: user.name,
    email: user.email,
    role: user.role,
    authMode: resolveUserAuthMode(user),
    hasPin: Boolean(user.pinHash || (user.pinCode && String(user.pinCode).trim())),
    hasPassword: Boolean(user.passwordHash || (typeof user.password === 'string' && user.password.length > 0)),
    active: user.active,
  };
}

function makeTieredRateLimiter(tier: string, limit: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const caller = getVerifiedCaller(req);
    const key = caller.ok ? `${tier}:user:${caller.user.id}` : `${tier}:ip:${req.ip || 'anon'}`;
    const now = Date.now();
    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      bucket = { count: 0, resetAt: now + 60_000 };
    }
    bucket.count += 1;
    rateBuckets.set(key, bucket);

    res.setHeader('X-RateLimit-Tier', tier);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - bucket.count)));
    if (bucket.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        success: false,
        message: 'تم تجاوز الحد المسموح للطلبات في الدقيقة، يرجى الانتظار.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }
    next();
  };
}

const rateLimiter = makeTieredRateLimiter('read', 300);
const writeRateLimiter = makeTieredRateLimiter('write', 60);
const syncRateLimiter = makeTieredRateLimiter('sync', 10);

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

const VALID_API_SCOPES = new Set([
  'invoices:read',
  'invoices:write',
  'products:read',
  'products:write',
  'reports:read',
  'sync:write',
  'webhooks:manage',
]);

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function sanitizeApiKeyForClient(k: ApiKeyRecord): Omit<ApiKeyRecord, 'keyHash'> {
  const active = k.active !== undefined ? Boolean(k.active) : !k.revoked;
  return {
    id: k.id,
    tenantId: k.tenantId,
    name: k.name,
    prefix: k.prefix,
    tokenPreview: k.tokenPreview,
    scopes: Array.isArray(k.scopes) ? k.scopes : [],
    rateLimitPerMin: Number(k.rateLimitPerMin || 60),
    lastUsedAt: k.lastUsedAt ?? null,
    active,
    revoked: Boolean(k.revoked || !active),
    revokedAt: k.revokedAt ?? null,
    createdAt: k.createdAt,
  };
}

function extractApiKeyToken(req: Request): string | null {
  const xApiKey = String(req.headers['x-api-key'] || '').trim();
  if (xApiKey) return xApiKey;
  if (req.path.startsWith('/api/v1/public/store')) return null;
  const authHeader = String(req.headers.authorization || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token.startsWith('a33_') || !token.includes('.')) {
      return token;
    }
  }
  return null;
}

function findApiKeyByToken(rawToken: string): ApiKeyRecord | null {
  const incomingHash = hashApiKey(rawToken);
  const incomingBuf = Buffer.from(incomingHash, 'hex');
  for (const key of db.apiKeys || []) {
    if (!key.keyHash || key.keyHash.length !== incomingHash.length) continue;
    try {
      const storedBuf = Buffer.from(key.keyHash, 'hex');
      if (storedBuf.length === incomingBuf.length && crypto.timingSafeEqual(incomingBuf, storedBuf)) {
        return key;
      }
    } catch {
      // skip invalid hex
    }
  }
  return null;
}

function resolveTenant(req: Request, res: Response, next: NextFunction) {
  let tenantId = (req.headers['x-tenant-id'] as string) || (req.query.tenantId as string);
  if (!tenantId) {
    const apiToken = extractApiKeyToken(req);
    if (apiToken) {
      const matchedKey = findApiKeyByToken(apiToken);
      if (matchedKey) {
        tenantId = matchedKey.tenantId;
      }
    }
  }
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

type ApiKeyCallerReq = Request & {
  apiKeyRecord?: ApiKeyRecord;
  _apiKeyQuotaDecision?: { ok: true } | { ok: false; status: number; code: string; message: string };
};

function authenticateApiKey(
  req: Request,
  tenantId?: string
): { ok: true; user: User; apiKey: ApiKeyRecord } | { ok: false; status: number; code: string; message: string } | null {
  const rawToken = extractApiKeyToken(req);
  if (!rawToken) return null;

  const matched = findApiKeyByToken(rawToken);
  if (!matched) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_API_KEY',
      message: 'مفتاح API غير صالح.',
    };
  }
  if (tenantId && matched.tenantId !== tenantId) {
    return {
      ok: false,
      status: 403,
      code: 'TENANT_FORBIDDEN',
      message: 'مفتاح API لا ينتمي إلى هذه الشركة.',
    };
  }
  if (matched.revoked || matched.active === false) {
    return {
      ok: false,
      status: 401,
      code: 'API_KEY_REVOKED',
      message: 'مفتاح API ملغى أو معطّل.',
    };
  }

  const taggedReq = req as ApiKeyCallerReq;
  if (!taggedReq._apiKeyQuotaDecision) {
    const limit = Math.max(1, Number(matched.rateLimitPerMin || 60));
    const bucketKey = `apikey:${matched.id}`;
    const now = Date.now();
    let bucket = rateBuckets.get(bucketKey);
    if (!bucket || bucket.resetAt < now) {
      bucket = { count: 0, resetAt: now + 60_000 };
    }
    bucket.count += 1;
    rateBuckets.set(bucketKey, bucket);
    if (bucket.count > limit) {
      taggedReq._apiKeyQuotaDecision = {
        ok: false,
        status: 429,
        code: 'API_KEY_RATE_LIMITED',
        message: 'تم تجاوز حد الطلبات في الدقيقة لمفتاح API.',
      };
    } else {
      taggedReq._apiKeyQuotaDecision = { ok: true };
    }
  }

  if (!taggedReq._apiKeyQuotaDecision.ok) {
    return taggedReq._apiKeyQuotaDecision;
  }

  const nowIso = new Date().toISOString();
  const prevUsedMs = matched.lastUsedAt ? Date.parse(matched.lastUsedAt) : 0;
  matched.lastUsedAt = nowIso;
  if (!prevUsedMs || Date.now() - prevUsedMs > 15_000) {
    saveStore();
  }
  taggedReq.apiKeyRecord = matched;

  return {
    ok: true,
    apiKey: matched,
    user: {
      id: `apikey:${matched.id}`,
      tenantId: matched.tenantId,
      branchId: 'all',
      name: `API: ${matched.name}`,
      email: 'api@system.local',
      pinCode: '',
      role: 'tenant_admin',
      customPermissions: [],
      active: true,
    },
  };
}

function getVerifiedCaller(
  req: Request,
  tenantId?: string,
  options?: { sessionOnly?: boolean }
): { ok: true; user: User } | { ok: false; status: number; code: string; message: string } {
  const userId = String(req.headers['x-user-id'] || '').trim();
  const sessionId = String(req.headers['x-session-id'] || '').trim();
  if (!userId || !sessionId) {
    if (!options?.sessionOnly) {
      const apiAuth = authenticateApiKey(req, tenantId);
      if (apiAuth) {
        return apiAuth.ok
          ? { ok: true, user: apiAuth.user }
          : apiAuth;
      }
    }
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
  if (isSecurityHardeningEnabled() && isSessionExpired(active)) {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_EXPIRED',
      message: 'انتهت صلاحية الجلسة، يرجى تجديد الجلسة أو إعادة تسجيل الدخول.',
    };
  }
  return { ok: true, user };
}

function requireVerifiedSession(
  req: Request,
  res: Response,
  tenantId?: string,
  allowedRoles?: User['role'][],
  options?: { sessionOnly?: boolean }
): User | null {
  const check = getVerifiedCaller(req, tenantId, options);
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

function requireApiScope(req: Request, res: Response, requiredScope: string): boolean {
  const apiKey = (req as ApiKeyCallerReq).apiKeyRecord;
  if (!apiKey) return true;
  const scopes = Array.isArray(apiKey.scopes) ? apiKey.scopes : [];
  if (scopes.includes('*') || scopes.includes(requiredScope)) return true;
  res.status(403).json({
    success: false,
    code: 'INSUFFICIENT_SCOPE',
    requiredScope,
    message: `مفتاح API لا يملك الصلاحية المطلوبة (${requiredScope}).`,
  });
  return false;
}

async function startServer() {
  await hydrateStoreFromConfiguredDb();
  if (process.env.NODE_ENV === 'production' && isServerInstalled() && db.users.length === 0) {
    const initialPass = crypto.randomBytes(16).toString('base64url');
    const tenantId = db.tenants[0]?.id || 'tenant_main';
    db.users.push({
      id: 'usr_super',
      tenantId,
      branchId: 'all',
      name: 'Administrator',
      email: 'admin@mizan-pos.local',
      role: 'super_admin',
      authMode: 'password',
      pinCode: '',
      passwordHash: hashUserPin(initialPass),
      active: true,
    });
    saveStore();
    const initialPassFile = '/tmp/initial-admin-password.txt';
    fs.writeFileSync(initialPassFile, `${initialPass}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(initialPassFile, 0o600);
    console.warn(
      'Initial admin password written to /tmp/initial-admin-password.txt (read it, then delete the file). Do NOT log the password.'
    );
  }
  // Express app instance is created at module scope for Passenger default export compatibility
  // Trust the first reverse proxy hop (e.g. Cloud Run / Nginx LB) so req.ip reflects real client IP for rate limiting
  app.set('trust proxy', 1);
  // Block hidden dotfiles (.env, .git, .htaccess, etc.) from ever being served via HTTP
  app.use((req, res, next) => {
    if (/\/\.(env|git|htaccess)(\b|\/|$)/i.test(req.path)) {
      res.status(404).end();
      return;
    }
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        reportOnly: process.env.CSP_REPORT_ONLY === 'true',
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          mediaSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          connectSrc: ["'self'", 'https://fcm.googleapis.com', 'https://*.push.apple.com', 'https:', 'ws:', 'wss:'],
          workerSrc: ["'self'"],
          frameSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'self'", 'https:'],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: false,
      frameguard: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );

  // Unauthenticated deployment health check (never leaks secret values)
  app.get('/healthz', (_req, res) => {
    const distSw = path.resolve(__dirname, 'dist', 'sw.js');
    const pubSw = path.resolve(__dirname, 'public', 'sw.js');
    const distManifest = path.resolve(__dirname, 'dist', 'manifest.webmanifest');
    const pubManifest = path.resolve(__dirname, 'public', 'manifest.webmanifest');
    let pkgVersion = '0.0.0';
    try {
      const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version?: string };
      if (pkg?.version) pkgVersion = String(pkg.version);
    } catch {
      // ignore missing package.json
    }
    const cfg = readFullDbConfig();
    const dbConnected =
      cfg.driver === 'mysql' ? Boolean(mysqlInstalledFlag) : fs.existsSync(STORE_PATH);
    const encryptionKeySet = Boolean(process.env.APP_ENCRYPTION_KEY?.trim());
    const vapidSet = Boolean(
      process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
    );
    const swPresent = fs.existsSync(distSw) || fs.existsSync(pubSw);
    const manifestPresent = fs.existsSync(distManifest) || fs.existsSync(pubManifest);
    const ok = Boolean(encryptionKeySet && vapidSet && dbConnected && swPresent && manifestPresent);
    res.status(ok ? 200 : 503).json({
      ok,
      encryptionKeySet,
      vapidSet,
      dbConnected,
      swPresent,
      manifestPresent,
      version: pkgVersion,
      nodeEnv: process.env.NODE_ENV || 'development',
    });
  });

  // Startup validation in production (prints booleans only — never secret values)
  if (process.env.NODE_ENV === 'production') {
    const cfg = readFullDbConfig();
    const encryptionKeySet = Boolean(process.env.APP_ENCRYPTION_KEY?.trim());
    const vapidSet = Boolean(
      process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
    );
    const dbConfigured =
      cfg.driver === 'mysql'
        ? Boolean(cfg.host?.trim() && cfg.database?.trim() && cfg.username?.trim())
        : true;
    console.log('[startup] Production env check:', {
      encryptionKeySet,
      vapidSet,
      dbDriver: cfg.driver,
      dbConfigured,
    });
    const missing: string[] = [];
    if (!encryptionKeySet) missing.push('APP_ENCRYPTION_KEY');
    if (!process.env.VAPID_PUBLIC_KEY?.trim()) missing.push('VAPID_PUBLIC_KEY');
    if (!process.env.VAPID_PRIVATE_KEY?.trim()) missing.push('VAPID_PRIVATE_KEY');
    if (cfg.driver === 'mysql') {
      if (!cfg.host?.trim()) missing.push('DB_HOST');
      if (!cfg.database?.trim()) missing.push('DB_DATABASE');
      if (!cfg.username?.trim()) missing.push('DB_USERNAME');
    }
    if (missing.length > 0) {
      console.error(
        `[startup] Missing required production environment variables: ${missing.join(', ')}`
      );
      process.exit(1);
    }
  }

  // Route-scoped higher limit for authenticated snapshot/sync/backup routes containing base64 logos, audio alerts, or attachments
  // Verify caller session BEFORE parsing >1MB bodies so unauthenticated callers never trigger 10MB JSON parsing
  const largePayloadParser = express.json({ limit: '10mb' });
  const requireAuthBeforeLargePayload =
    (allowedRoles?: User['role'][]) => (req: Request, res: Response, next: NextFunction) => {
      if (!['POST', 'PUT', 'PATCH'].includes(req.method.toUpperCase())) {
        next();
        return;
      }
      const tenantHeader = String(req.headers['x-tenant-id'] || req.query.tenantId || '').trim();
      const tenantId = tenantHeader && db.tenants.some((t) => t.id === tenantHeader) ? tenantHeader : undefined;
      const caller = requireVerifiedSession(req, res, tenantId, allowedRoles);
      if (!caller) return;
      largePayloadParser(req, res, next);
    };
  app.use('/api/v1/tenant-state', requireAuthBeforeLargePayload());
  app.use('/api/v1/sync', requireAuthBeforeLargePayload());
  app.use('/api/v1/admin/backup/restore', requireAuthBeforeLargePayload(['super_admin']));
  app.use(express.json({ limit: '1mb' }));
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

  app.get('/api/v1/health/public', (_req, res) => {
    res.json({ ok: true });
  });

  app.all('/api/v1/ping', (req, res) => {
    if (req.method === 'HEAD' || req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
      return;
    }
    res.status(405).json({ success: false, message: 'Method Not Allowed' });
  });

  app.get('/offline', (_req, res) => {
    const offlineHtml = path.resolve(__dirname, 'public', 'offline.html');
    const distOfflineHtml = path.resolve(__dirname, 'dist', 'offline.html');
    const target = fs.existsSync(offlineHtml) ? offlineHtml : distOfflineHtml;
    if (fs.existsSync(target)) {
      res.sendFile(target);
      return;
    }
    res.status(503).type('html').send('<!doctype html><html lang="ar" dir="rtl"><body><h1>غير متصل بالإنترنت</h1></body></html>');
  });

  // =========================================================================
  // P6-1: NOTIFICATION DISPATCHER, VAPID KEYS, WEB PUSH SUBSCRIPTIONS & LOGS
  // =========================================================================
  const sendWebPushBackground = async (
    tenantId: string,
    eventKey: string,
    recipients: ServerUser[],
    payloadJson: string,
    logIdByUser: Map<string, string>
  ) => {
    if (!recipients.length || !Array.isArray(db.p6PushSubscriptions)) return;
    const recipientIds = new Set(recipients.map((u) => u.id));
    const activeSubs = db.p6PushSubscriptions.filter(
      (s) =>
        s.tenantId === tenantId &&
        !s.revokedAt &&
        recipientIds.has(s.userId) &&
        s.endpoint &&
        !s.endpoint.startsWith('local://')
    );
    if (!activeSubs.length) return;

    const vapidEntry = db.p6VapidSettings?.[tenantId];
    const publicKey = vapidEntry?.publicKey || process.env.VAPID_PUBLIC_KEY || '';
    let privateKey = process.env.VAPID_PRIVATE_KEY || '';
    if (vapidEntry?.privateKeyEncrypted) {
      try {
        privateKey = decryptSecret(vapidEntry.privateKeyEncrypted);
      } catch {
        // fallback to env key if present
      }
    }
    if (!publicKey || !privateKey) return;

    const subject = process.env.VAPID_SUBJECT || 'mailto:support@orbitkw.com';
    let storeDirty = false;
    for (const sub of activeSubs) {
      let p256dh = '';
      let auth = '';
      try {
        p256dh = decryptPushSubscriptionKey(sub.p256dh);
        auth = decryptPushSubscriptionKey(sub.auth);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Push key decrypt failed';
        const logId = logIdByUser.get(sub.userId);
        const logRow = (db.p6NotificationsLog || []).find((l) => l.id === logId);
        if (logRow) {
          logRow.error = msg;
          storeDirty = true;
        }
        continue;
      }
      if (!p256dh || !auth) continue;

      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh, auth },
          },
          payloadJson,
          {
            vapidDetails: {
              subject,
              publicKey,
              privateKey,
            },
          }
        );
        sub.lastSeenAt = new Date().toISOString();
        storeDirty = true;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        const msg = err instanceof Error ? err.message : `WebPush error (${statusCode || 'unknown'})`;
        if (statusCode === 410 || statusCode === 404) {
          sub.revokedAt = new Date().toISOString();
        }
        const logId = logIdByUser.get(sub.userId);
        const logRow = (db.p6NotificationsLog || []).find((l) => l.id === logId);
        if (logRow) {
          logRow.error = statusCode ? `HTTP ${statusCode}: ${msg}` : msg;
        }
        storeDirty = true;
      }
    }
    if (storeDirty) {
      saveStore();
    }
  };

  const dispatchP6Notification = (
    tenantId: string,
    eventKey: string,
    payload: Record<string, unknown>,
    options?: { targetUserId?: string; branchId?: string | null; force?: boolean }
  ): { matchedUsers: number; logged: number } => {
    if (!Array.isArray(db.p6PushRules) || db.p6PushRules.length === 0) {
      db.p6PushRules = structuredClone(DEFAULT_P6_PUSH_RULES);
    }
    if (!Array.isArray(db.p6NotificationsLog)) db.p6NotificationsLog = [];
    if (!Array.isArray(db.notifications)) db.notifications = [];

    const eventBranchId =
      options?.branchId !== undefined
        ? options.branchId
        : typeof payload.branchId === 'string'
        ? payload.branchId
        : null;

    const matchingRules = options?.force
      ? []
      : db.p6PushRules.filter((r) => r.eventKey === eventKey && r.enabled);

    const tenantUsers = db.users.filter((u) => u.tenantId === tenantId && u.active !== false);
    const recipients = options?.targetUserId
      ? tenantUsers.filter((u) => u.id === options.targetUserId)
      : tenantUsers.filter((u) =>
          matchingRules.some((r) => evaluatePushRuleMatch(r, { ...payload, branchId: eventBranchId }, u.role, u.branchId || null))
        );

    const nowIso = new Date().toISOString();
    const title = String(payload.title || eventKey);
    const body = String(payload.body || '');
    const deepLink = String(payload.url || '/notifications');
    const logIdByUser = new Map<string, string>();

    let logged = 0;
    for (const user of recipients) {
      const logEntry: NotificationLogEntity = {
        id: `nlog_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        tenantId,
        userId: user.id,
        branchId: eventBranchId,
        eventKey,
        payload: { ...payload, title, body, url: deepLink },
        sentAt: nowIso,
        error: null,
      };
      db.p6NotificationsLog.unshift(logEntry);
      logIdByUser.set(user.id, logEntry.id);
      logged += 1;

      db.notifications.unshift({
        id: `ntf_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        tenantId,
        branchId: eventBranchId || 'all',
        type: (eventKey === 'security.suspicious_login'
          ? 'security.alert'
          : eventKey === 'stock.low'
          ? 'stock.low'
          : eventKey === 'purchase.created'
          ? 'purchase.created'
          : eventKey === 'app.update_available'
          ? 'app.update'
          : 'invoice.created') as typeof db.notifications[number]['type'],
        title,
        body,
        deepLinkView: deepLink.startsWith('/sales')
          ? 'invoices'
          : deepLink.startsWith('/shifts')
          ? 'invoices'
          : deepLink.startsWith('/reports')
          ? 'reports'
          : deepLink.startsWith('/purchases')
          ? 'purchases'
          : 'notifications',
        read: false,
        createdAt: nowIso,
      });
    }

    if (db.p6NotificationsLog.length > 500) {
      db.p6NotificationsLog = db.p6NotificationsLog.slice(0, 500);
    }
    if (db.notifications.length > 500) {
      db.notifications = db.notifications.slice(0, 500);
    }
    if (logged > 0) {
      broadcastTenantEvent(tenantId, 'notification.created', {
        eventKey,
        branchId: eventBranchId,
        count: logged,
        ts: nowIso,
      });
      const pushPayloadJson = JSON.stringify({
        title,
        body,
        deepLink,
        eventKey,
        tag: eventKey,
        ts: nowIso,
        data: { deepLink, eventKey },
      });
      setImmediate(() => {
        void sendWebPushBackground(tenantId, eventKey, recipients, pushPayloadJson, logIdByUser).catch((err) => {
          console.warn('[push] background delivery error:', err instanceof Error ? err.message : err);
        });
      });
    }
    return { matchedUsers: recipients.length, logged };
  };

  app.get('/api/v1/push/vapid-public-key', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const entry = db.p6VapidSettings?.[tenantId];
    const publicKey = entry?.publicKey || process.env.VAPID_PUBLIC_KEY || '';
    res.json({
      success: true,
      configured: Boolean(publicKey),
      publicKey,
      generatedAt: entry?.generatedAt || null,
    });
  });

  app.post('/api/v1/push/vapid/generate', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin']);
    if (!caller) return;
    const pair = generateVapidKeyPair();
    const nowIso = new Date().toISOString();
    if (!db.p6VapidSettings) db.p6VapidSettings = {};
    db.p6VapidSettings[tenantId] = {
      publicKey: pair.publicKey,
      privateKeyEncrypted: encryptSecret(pair.privateKey),
      generatedAt: nowIso,
    };
    const tenant = db.tenants.find((t) => t.id === tenantId);
    if (tenant) {
      tenant.vapidPublicKey = pair.publicKey;
      tenant.vapidPrivateKeyMasked = `encrypted:aes-256-gcm:${pair.privateKey.slice(0, 6)}••••`;
    }
    // Rotating VAPID keys invalidates old subscriptions
    let revokedCount = 0;
    db.p6PushSubscriptions = (db.p6PushSubscriptions || []).map((s) => {
      if (s.tenantId === tenantId && !s.revokedAt) {
        revokedCount += 1;
        return { ...s, revokedAt: nowIso };
      }
      return s;
    });
    appendServerAuditLog(
      tenantId,
      'push.vapid_rotated',
      'vapid_settings',
      tenantId,
      caller.id,
      caller.name,
      undefined,
      `تم توليد مفاتيح VAPID جديدة وإلغاء ${revokedCount} اشتراك سابق`
    );
    saveStore();
    res.json({
      success: true,
      publicKey: pair.publicKey,
      generatedAt: nowIso,
      revokedSubscriptionsCount: revokedCount,
    });
  });

  app.post('/api/v1/push/subscribe', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const body = (req.body || {}) as {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      p256dh?: string;
      auth?: string;
      branchId?: string | null;
      userAgent?: string;
    };
    const endpoint = String(body.endpoint || '').trim();
    const p256dh = String(body.keys?.p256dh || body.p256dh || '').trim();
    const auth = String(body.keys?.auth || body.auth || '').trim();
    if (!endpoint || (!/^https:\/\//i.test(endpoint) && !endpoint.startsWith('local://'))) {
      res.status(422).json({ success: false, message: 'عنوان endpoint لاشتراك الإشعارات غير صالح.' });
      return;
    }
    if (!p256dh || !auth) {
      res.status(422).json({ success: false, message: 'مفاتيح التشفير p256dh و auth مطلوبة.' });
      return;
    }
    const encryptedP256dh = encryptPushSubscriptionKey(p256dh);
    const encryptedAuth = encryptPushSubscriptionKey(auth);
    if (!Array.isArray(db.p6PushSubscriptions)) db.p6PushSubscriptions = [];
    const nowIso = new Date().toISOString();
    const requestedBranchId =
      caller.role === 'super_admin' || caller.role === 'tenant_admin'
        ? (body.branchId || caller.branchId || null)
        : (caller.branchId || null);

    const existingIdx = db.p6PushSubscriptions.findIndex(
      (s) => s.tenantId === tenantId && s.endpoint === endpoint
    );
    let record: PushSubscriptionEntity;
    if (existingIdx >= 0) {
      record = {
        ...db.p6PushSubscriptions[existingIdx],
        userId: caller.id,
        userName: caller.name,
        branchId: requestedBranchId,
        p256dh: encryptedP256dh,
        auth: encryptedAuth,
        userAgent: String(body.userAgent || req.headers['user-agent'] || '').slice(0, 200),
        lastSeenAt: nowIso,
        revokedAt: null,
      };
      db.p6PushSubscriptions[existingIdx] = record;
    } else {
      record = {
        id: `psub_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        tenantId,
        userId: caller.id,
        userName: caller.name,
        branchId: requestedBranchId,
        endpoint,
        p256dh: encryptedP256dh,
        auth: encryptedAuth,
        userAgent: String(body.userAgent || req.headers['user-agent'] || '').slice(0, 200),
        createdAt: nowIso,
        lastSeenAt: nowIso,
        revokedAt: null,
      };
      db.p6PushSubscriptions.unshift(record);
    }
    saveStore();
    res.status(201).json({
      success: true,
      data: {
        id: record.id,
        userId: record.userId,
        branchId: record.branchId,
        endpointMasked: `${record.endpoint.slice(0, 32)}...${record.endpoint.slice(-10)}`,
        createdAt: record.createdAt,
        lastSeenAt: record.lastSeenAt,
      },
    });
  });

  app.delete('/api/v1/push/unsubscribe', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const endpoint = String((req.body as { endpoint?: string })?.endpoint || req.query.endpoint || '').trim();
    const subId = String((req.body as { id?: string })?.id || req.query.id || '').trim();
    if (!endpoint && !subId) {
      res.status(422).json({ success: false, message: 'يرجى تحديد endpoint أو معرّف الاشتراك.' });
      return;
    }
    const isAdmin = caller.role === 'super_admin' || caller.role === 'tenant_admin';
    const nowIso = new Date().toISOString();
    let revoked = 0;
    db.p6PushSubscriptions = (db.p6PushSubscriptions || []).map((s) => {
      if (s.tenantId !== tenantId || s.revokedAt) return s;
      const matches = (endpoint && s.endpoint === endpoint) || (subId && s.id === subId);
      if (!matches) return s;
      if (!isAdmin && s.userId !== caller.id) return s;
      revoked += 1;
      return { ...s, revokedAt: nowIso };
    });
    if (revoked > 0) saveStore();
    res.json({ success: true, revokedCount: revoked });
  });

  app.post('/api/v1/push/test', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const body = (req.body || {}) as { title?: string; body?: string; url?: string };
    const title = String(body.title || 'تنبيه تجريبي من النظام').slice(0, 140);
    const msgBody = String(body.body || 'تم التحقق من قناة الإشعارات الفورية بنجاح.').slice(0, 300);
    const url = String(body.url || '/notifications').slice(0, 200);
    const activeSubs = (db.p6PushSubscriptions || []).filter(
      (s) => s.tenantId === tenantId && s.userId === caller.id && !s.revokedAt
    );
    const dispatched = dispatchP6Notification(
      tenantId,
      'app.update_available',
      { title, body: msgBody, url, isTest: true },
      { targetUserId: caller.id, branchId: caller.branchId || null, force: true }
    );
    saveStore();
    res.json({
      success: true,
      activeSubscriptions: activeSubs.length,
      logged: dispatched.logged,
      message: 'تم إرسال الإشعار التجريبي وتسجيله في السجل.',
    });
  });

  app.post('/api/v1/admin/push/announce-update', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const body = (req.body || {}) as { version?: string; title?: string; body?: string };
    const title = String(body.title || `تحديث جديد متاح ${body.version ? `(${body.version})` : ''}`).trim().slice(0, 140);
    const msgBody = String(body.body || 'يرجى تحديث الصفحة لتطبيق أحدث التحسينات.').trim().slice(0, 300);
    const dispatched = dispatchP6Notification(tenantId, 'app.update_available', {
      title,
      body: msgBody,
      url: '/notifications',
    });
    saveStore();
    res.json({ success: true, ...dispatched });
  });

  app.get('/api/v1/admin/push', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, [
      'super_admin',
      'tenant_admin',
      'branch_manager',
    ]);
    if (!caller) return;
    const isGlobalAdmin = caller.role === 'super_admin' || caller.role === 'tenant_admin';
    const subs = (db.p6PushSubscriptions || [])
      .filter((s) => s.tenantId === tenantId && (isGlobalAdmin || s.branchId === caller.branchId))
      .map((s) => ({
        id: s.id,
        userId: s.userId,
        userName: s.userName,
        branchId: s.branchId,
        endpointMasked: `${s.endpoint.slice(0, 36)}...${s.endpoint.slice(-8)}`,
        userAgent: s.userAgent,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        revokedAt: s.revokedAt,
      }));
    const logs = (db.p6NotificationsLog || [])
      .filter((l) => l.tenantId === tenantId && (isGlobalAdmin || !l.branchId || l.branchId === caller.branchId))
      .slice(0, 50);
    const vapid = db.p6VapidSettings?.[tenantId];
    res.json({
      success: true,
      vapid: {
        configured: Boolean(vapid?.publicKey),
        publicKey: vapid?.publicKey || '',
        generatedAt: vapid?.generatedAt || null,
      },
      rules: db.p6PushRules || DEFAULT_P6_PUSH_RULES,
      subscriptions: subs,
      stats: {
        totalSubscriptions: subs.length,
        activeSubscriptions: subs.filter((s) => !s.revokedAt).length,
        revokedSubscriptions: subs.filter((s) => Boolean(s.revokedAt)).length,
        totalLogs: logs.length,
        enabledRules: (db.p6PushRules || []).filter((r) => r.enabled).length,
      },
      logs,
    });
  });

  app.put('/api/v1/admin/push/rules', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const incoming = (req.body as { rules?: P6PushRuleEntity[] })?.rules;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة قواعد الإشعارات غير صالحة.' });
      return;
    }
    const sanitized: P6PushRuleEntity[] = incoming
      .filter((r) => r && typeof r.eventKey === 'string' && r.eventKey.trim().length > 0)
      .map((r) => ({
        id: String(r.id || `pr_${r.eventKey.replace(/[^a-z0-9_]/gi, '_')}`),
        eventKey: String(r.eventKey).trim().slice(0, 64),
        label: String(r.label || r.eventKey).trim().slice(0, 140),
        enabled: Boolean(r.enabled),
        targetRoles: Array.isArray(r.targetRoles) ? r.targetRoles.map(String) : ['super_admin', 'tenant_admin'],
        targetBranches: Array.isArray(r.targetBranches) && r.targetBranches.length > 0 ? r.targetBranches.map(String) : ['all'],
        conditions: r.conditions && typeof r.conditions === 'object' ? r.conditions : {},
        createdAt: String(r.createdAt || new Date().toISOString()),
      }));
    db.p6PushRules = sanitized;
    saveStore();
    res.json({ success: true, rules: db.p6PushRules });
  });

  app.get('/api/v1/notifications', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const isGlobalAdmin = caller.role === 'super_admin' || caller.role === 'tenant_admin';
    const onlyUnread = String(req.query.unread || '') === '1' || String(req.query.unread || '') === 'true';
    const items = (db.notifications || [])
      .filter((n) => n.tenantId === tenantId)
      .filter((n) => isGlobalAdmin || !n.branchId || n.branchId === 'all' || n.branchId === caller.branchId)
      .filter((n) => !onlyUnread || !n.read)
      .slice(0, 100);
    const unreadCount = (db.notifications || []).filter(
      (n) =>
        n.tenantId === tenantId &&
        !n.read &&
        (isGlobalAdmin || !n.branchId || n.branchId === 'all' || n.branchId === caller.branchId)
    ).length;
    res.json({ success: true, data: items, unreadCount });
  });

  app.post('/api/v1/notifications/read-all', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const isGlobalAdmin = caller.role === 'super_admin' || caller.role === 'tenant_admin';
    let updatedCount = 0;
    db.notifications = (db.notifications || []).map((n) => {
      if (n.tenantId !== tenantId || n.read) return n;
      if (!isGlobalAdmin && n.branchId && n.branchId !== 'all' && n.branchId !== caller.branchId) return n;
      updatedCount += 1;
      return { ...n, read: true };
    });
    if (updatedCount > 0) saveStore();
    res.json({ success: true, updatedCount });
  });

  app.get('/api/v1/db/health', rateLimiter, async (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const dbCfg = readFullDbConfig();
    const safeCfg = readSafeDbConfig();
    let storeFileExists = false;
    let storeFileSizeBytes = 0;
    try {
      if (fs.existsSync(STORE_PATH)) {
        storeFileExists = true;
        storeFileSizeBytes = fs.statSync(STORE_PATH).size;
      }
    } catch {
      // ignore stat errors
    }

    let liveMysqlProbe: { ok: boolean; version?: string; message?: string } | null = null;
    if (req.query.probe === '1' && dbCfg.driver === 'mysql' && dbCfg.database && dbCfg.username) {
      liveMysqlProbe = await testMysqlConnection(dbCfg).catch((err) => ({
        ok: false,
        message: err instanceof Error ? err.message : 'فشل الاتصال بـ MySQL',
      }));
    }

    const activeMysqlStatus =
      dbCfg.driver === 'mysql'
        ? mysqlSyncState.status === 'disabled'
          ? 'idle'
          : mysqlSyncState.status
        : 'disabled';

    res.json({
      success: true,
      driver: dbCfg.driver,
      engineImplemented: dbCfg.driver === 'mysql' || dbCfg.driver === 'file',
      tableCount: getMysqlTableCount(safeCfg.prefix || 'a33_'),
      storeFileExists,
      storeFileSizeBytes,
      mysqlSync: {
        ...mysqlSyncState,
        status: activeMysqlStatus,
        pendingInQueue: Boolean(mysqlSyncPending),
        inFlight: mysqlSyncInFlight,
      },
      ...(liveMysqlProbe ? { liveMysqlProbe } : {}),
      counts: {
        tenants: db.tenants.length,
        branches: db.branches.length,
        products: db.products.length,
        customers: db.customers.length,
        invoices: db.invoices.length,
        shifts: db.shifts.length,
        purchaseOrders: (db.purchaseOrders || []).length,
        productBatches: (db.productBatches || []).length,
        serialRecords: (db.serialRecords || []).length,
      },
    });
  });

  app.get('/api/v1/admin/data-path', rateLimiter, (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin']);
    if (!caller) return;
    const liveResolution = resolveDataDir({ appRoot: __dirname });
    const activeResolution = liveResolution.writable
      ? liveResolution
      : resolveDataDir({ appRoot: __dirname, envDataDir: DATA_DIR === LEGACY_DATA_DIR ? '' : DATA_DIR });
    const inspection = inspectDataDir(activeResolution);
    res.json({
      success: true,
      ...inspection,
      fallbackActive: !liveResolution.writable && activeResolution.writable,
      configuredDataDir: liveResolution.writable ? undefined : liveResolution.dataDir,
      configuredError: liveResolution.writable ? undefined : liveResolution.error,
      migratedFiles: dataMigrationReport.migratedFiles,
    });
  });

  app.get('/api/v1/admin/deployment-readiness', rateLimiter, (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const liveResolution = resolveDataDir({ appRoot: __dirname });
    const encryptionKeySet = Boolean(process.env.APP_ENCRYPTION_KEY?.trim());
    const vapidSet = Boolean(
      process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
    );
    const dataDirOutsideBuild = !liveResolution.dataDir.startsWith(__dirname);
    const dbConfig = readFullDbConfig();
    const dbConnected =
      dbConfig.driver === 'mysql' ? Boolean(mysqlInstalledFlag) : fs.existsSync(STORE_PATH);
    const runtimeBuildDisabled = process.env.ALLOW_RUNTIME_BUILD === 'false';
    const httpsScheme = req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.json({
      success: true,
      checks: {
        encryptionKeySet: {
          passed: encryptionKeySet,
          message: encryptionKeySet ? 'APP_ENCRYPTION_KEY مضبوط' : 'APP_ENCRYPTION_KEY غير مضبوط',
        },
        vapidSet: {
          passed: vapidSet,
          message: vapidSet ? 'مفاتيح VAPID للويب منبهة' : 'مفاتيح VAPID غير مضبوطة',
        },
        dataDirOutsideBuild: {
          passed: dataDirOutsideBuild,
          message: dataDirOutsideBuild
            ? `DATA_DIR خارج مجلد النشر (${liveResolution.dataDir})`
            : 'تحذير: DATA_DIR داخل مجلد النشر',
        },
        dbConnected: {
          passed: dbConnected,
          message: dbConnected ? `قاعدة البيانات متصلة (${dbConfig.driver})` : 'غير متصل بقاعدة البيانات',
        },
        runtimeBuildDisabled: {
          passed: runtimeBuildDisabled,
          message: runtimeBuildDisabled
            ? 'ALLOW_RUNTIME_BUILD=false (آمن للإنتاج)'
            : 'ALLOW_RUNTIME_BUILD قيد التشغيل',
        },
        httpsEnabled: {
          passed: httpsScheme,
          message: httpsScheme ? 'بروتوكول HTTPS مفعل' : 'بروتوكول HTTP (يُشترط HTTPS لـ PWA و Push)',
        },
      },
      ready: Boolean(encryptionKeySet && vapidSet && dataDirOutsideBuild && dbConnected),
    });
  });

  app.get('/api/v1/admin/stats', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, [
      'super_admin',
      'tenant_admin',
      'branch_manager',
    ]);
    if (!caller) return;
    const dbCfg = readFullDbConfig();
    const safeCfg = readSafeDbConfig();
    const prefix = safeCfg.prefix || 'a33_';
    let storeFileExists = false;
    let storeFileSizeBytes = 0;
    try {
      if (fs.existsSync(STORE_PATH)) {
        const st = fs.statSync(STORE_PATH);
        storeFileExists = st.isFile();
        storeFileSizeBytes = st.size;
      }
    } catch {
      // ignore stat errors
    }
    res.json({
      success: true,
      driver: dbCfg.driver,
      tableCount: getMysqlTableCount(prefix),
      storeFileExists,
      storeFileSizeBytes,
      counts: {
        branches: (db.branches || []).filter((b) => b.tenantId === tenantId).length,
        warehouses: (db.warehouses || []).filter((w) => w.tenantId === tenantId).length,
        products: (db.products || []).filter((p) => p.tenantId === tenantId).length,
        customers: (db.customers || []).filter((c) => c.tenantId === tenantId).length,
        invoices: (db.invoices || []).filter((i) => i.tenantId === tenantId).length,
        shifts: (db.shifts || []).filter((s) => s.tenantId === tenantId).length,
      },
    });
  });

  // Credential verification (PIN, Password of any length/language/symbols, or Both)
  app.post('/api/v1/auth/verify-pin', pinRateLimiter, (req, res) => {
    const { tenantId, userId, pinCode, password, credential, issueSession, sessionId, deviceId, deviceLabel, fiscalArchiveId } = req.body as {
      tenantId?: string;
      userId?: string;
      pinCode?: string;
      password?: string;
      credential?: string;
      issueSession?: boolean;
      sessionId?: string;
      deviceId?: string;
      deviceLabel?: string;
      fiscalArchiveId?: string | null;
    };
    const rawCredential =
      typeof password === 'string' && password.length > 0
        ? password
        : typeof credential === 'string' && credential.length > 0
        ? credential
        : typeof pinCode === 'string'
        ? pinCode
        : '';
    if (rawCredential.length === 0 || rawCredential.length > 512) {
      res.status(422).json({
        success: false,
        code: 'INVALID_CREDENTIAL_FORMAT',
        message: 'يرجى إدخال رمز الدخول أو كلمة المرور بشكل صحيح.',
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

    const matchedUsers = candidateUsers.filter((u) => verifyUserPin(rawCredential, u));

    if (matchedUsers.length === 0) {
      const nextCount = (failBucket && failBucket.resetAt > now ? failBucket.count : 0) + 1;
      const shouldLock = nextCount >= 5;
      pinFailureBuckets.set(lockKey, {
        count: nextCount,
        lockedUntil: shouldLock ? now + 120_000 : 0,
        resetAt: now + 300_000,
      });

      if (shouldLock && tenantId) {
        dispatchP6Notification(tenantId, 'security.suspicious_login', {
          title: 'تنبيه أمني: محاولات دخول خاطئة متكررة',
          body: `تم تسجيل ${nextCount} محاولات دخول غير صحيحة بالرمز السريع وتم قفل المحاولة مؤقتاً لمدة دقيقتين.`,
          url: '/notifications',
          branchId: null,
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
    const requestedArchiveId =
      typeof fiscalArchiveId === 'string' && fiscalArchiveId.trim().length > 0
        ? fiscalArchiveId.trim()
        : null;

    if (requestedArchiveId) {
      if (verified.role !== 'super_admin') {
        res.status(403).json({
          success: false,
          code: 'ARCHIVE_SUPER_ADMIN_ONLY',
          message: 'الدخول إلى ملفات السنوات المالية المغلقة متاح للسوبر أدمن فقط.',
        });
        return;
      }
      reconcileFiscalArchivesForTenant(verified.tenantId);
      const ownerTenant = db.tenants.find((t) => t.id === verified.tenantId);
      const archiveList = Array.isArray(ownerTenant?.settings?.fiscalArchives)
        ? ownerTenant!.settings.fiscalArchives!
        : [];
      const foundArchive = archiveList.find(
        (a) => a.id === requestedArchiveId && a.tenantId === verified.tenantId
      );
      if (!foundArchive) {
        res.status(404).json({
          success: false,
          code: 'ARCHIVE_NOT_FOUND',
          message: 'ملف السنة المالية المغلقة المطلوب غير موجود.',
        });
        return;
      }
    }

    let sessionData: ActiveUserSession | null = null;
    let refreshToken: string | undefined;
    if (issueSession || sessionId) {
      const resolvedSessionId = issueSession
        ? generateServerSessionId()
        : String(sessionId).trim();
      const nowMs = Date.now();
      const refreshTtlMs = getRefreshTtlMs();
      refreshToken = generateRefreshToken();
      sessionData = {
        sessionId: resolvedSessionId,
        deviceId: String(deviceId || '').slice(0, 120),
        deviceLabel: String(deviceLabel || 'متصفح / جهاز آخر').slice(0, 120),
        loginAt: new Date(nowMs).toISOString(),
        fiscalArchiveId: requestedArchiveId,
        expiresAt: new Date(nowMs + getSessionTtlMs()).toISOString(),
        refreshTokenHash: hashOpaqueToken(refreshToken),
        refreshExpiresAt: new Date(nowMs + refreshTtlMs).toISOString(),
      };
      db.activeSessions[verified.id] = sessionData;
      saveStore();
      setRefreshTokenCookie(res, refreshToken, Math.floor(refreshTtlMs / 1000));
    }

    res.json({
      success: true,
      user: toSafeUserSummary(verified),
      session: sessionData ? toPublicSession(sessionData) : null,
      ...(refreshToken ? { refreshToken } : {}),
    });
  });

  // Single Active Session per User (ALWAYS requires valid credential or verified admin session)
  app.post('/api/v1/auth/login-session', pinRateLimiter, (req, res) => {
    const { userId, sessionId, deviceId, deviceLabel, pinCode, password, credential } = req.body as {
      userId?: string;
      sessionId?: string;
      deviceId?: string;
      deviceLabel?: string;
      pinCode?: string;
      password?: string;
      credential?: string;
    };
    if (!userId) {
      res.status(422).json({ success: false, message: 'معرف المستخدم مطلوب.' });
      return;
    }
    const existingUser = db.users.find((u) => u.id === userId);
    if (!existingUser || existingUser.active === false) {
      logSecurityEvent('login_session_user_forbidden', { userId: String(userId).slice(0, 80), ip: req.ip });
      res.status(403).json({ success: false, message: 'الحساب غير موجود أو موقوف.' });
      return;
    }
    const previous = db.activeSessions[userId];
    const replacedOther = Boolean(previous && (!sessionId || previous.sessionId !== sessionId));

    const providedCredential =
      typeof password === 'string' && password.length > 0
        ? password
        : typeof credential === 'string' && credential.length > 0
        ? credential
        : typeof pinCode === 'string'
        ? pinCode
        : '';
    const hasValidPin = Boolean(providedCredential && verifyUserPin(providedCredential, existingUser));
    let hasAdminSwitchAuth = false;
    let switchedByUserId: string | undefined;
    if (!hasValidPin) {
      const caller = getVerifiedCaller(req, existingUser.tenantId);
      if (caller.ok) {
        if (caller.user.role === 'super_admin') {
          hasAdminSwitchAuth = true;
          switchedByUserId = caller.user.id;
        } else if (
          caller.user.role === 'branch_manager' &&
          existingUser.branchId === caller.user.branchId &&
          existingUser.role !== 'super_admin'
        ) {
          hasAdminSwitchAuth = true;
          switchedByUserId = caller.user.id;
        }
      }
    }

    if (!hasValidPin && !hasAdminSwitchAuth) {
      const allowLegacyFallback = !isSecurityHardeningEnabled() && !isStrictAuthEnabled() && isSecurityLegacyMode();
      if (!allowLegacyFallback) {
        logSecurityEvent('login_session_unauthorized', {
          userId: existingUser.id,
          replacedOther,
          ip: req.ip,
        });
        res.status(401).json({
          success: false,
          code: replacedOther ? 'PIN_REQUIRED_FOR_SESSION_REPLACE' : 'AUTH_CREDENTIAL_REQUIRED',
          message: replacedOther
            ? 'يلزم التحقق من رمز الدخول لاستبدال جلسة نشطة على جهاز آخر.'
            : 'يلزم التحقق من رمز الدخول أو كلمة المرور لإنشاء جلسة جديدة.',
        });
        return;
      }
      logSecurityEvent('login_session_legacy_bypass', {
        userId: existingUser.id,
        replacedOther,
        ip: req.ip,
      });
    }

    const nowMs = Date.now();
    const refreshTtlMs = getRefreshTtlMs();
    const issuedSessionId = generateServerSessionId();
    const issuedRefreshToken = generateRefreshToken();
    const session: ActiveUserSession = {
      sessionId: issuedSessionId,
      deviceId: String(deviceId || '').slice(0, 120),
      deviceLabel: String(deviceLabel || 'متصفح / جهاز آخر').slice(0, 120),
      loginAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + getSessionTtlMs()).toISOString(),
      refreshTokenHash: hashOpaqueToken(issuedRefreshToken),
      refreshExpiresAt: new Date(nowMs + refreshTtlMs).toISOString(),
    };
    db.activeSessions[userId] = session;
    saveStore();
    setRefreshTokenCookie(res, issuedRefreshToken, Math.floor(refreshTtlMs / 1000));
    if (switchedByUserId) {
      logSecurityEvent('login_session_admin_switch', {
        byUserId: switchedByUserId,
        targetUserId: existingUser.id,
      });
    }
    res.json({
      success: true,
      replacedOther,
      data: toPublicSession(session),
      refreshToken: issuedRefreshToken,
    });
  });

  app.post('/api/v1/auth/refresh-session', pinRateLimiter, (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const bodyToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
    const cookieToken = typeof cookies[REFRESH_COOKIE_NAME] === 'string' ? cookies[REFRESH_COOKIE_NAME].trim() : '';
    const rawToken = bodyToken || cookieToken;
    const viaCookie = !bodyToken && Boolean(cookieToken);

    if (viaCookie && !isCookieRequestAllowed(req)) {
      logSecurityEvent('refresh_session_csrf_blocked', { ip: req.ip });
      res.status(403).json({
        success: false,
        code: 'CSRF_CHECK_FAILED',
        message: 'تم رفض طلب تجديد الجلسة لعدم تطابق المصدر.',
      });
      return;
    }

    if (!rawToken) {
      res.status(401).json({
        success: false,
        code: 'REFRESH_TOKEN_REQUIRED',
        message: 'انتهت الجلسة، يرجى إعادة تسجيل الدخول.',
      });
      return;
    }

    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const incomingHash = hashOpaqueToken(rawToken);
    let matchedUserId: string | null = null;
    let matchedSession: ActiveUserSession | null = null;

    const candidates = targetUserId
      ? (db.activeSessions[targetUserId] ? [[targetUserId, db.activeSessions[targetUserId]] as const] : [])
      : Object.entries(db.activeSessions);

    for (const [uid, sess] of candidates) {
      if (sess?.refreshTokenHash && timingSafeStringEqual(incomingHash, sess.refreshTokenHash)) {
        matchedUserId = uid;
        matchedSession = sess;
        break;
      }
    }

    if (!matchedUserId || !matchedSession || isRefreshExpired(matchedSession)) {
      if (viaCookie) clearRefreshTokenCookie(res);
      logSecurityEvent('refresh_session_invalid', {
        userId: targetUserId || undefined,
        expired: Boolean(matchedSession && isRefreshExpired(matchedSession)),
        ip: req.ip,
      });
      res.status(401).json({
        success: false,
        code: 'REFRESH_TOKEN_INVALID',
        message: 'انتهت صلاحية الجلسة أو الرمز غير صالح، يرجى تسجيل الدخول مجدداً.',
      });
      return;
    }

    const user = db.users.find((u) => u.id === matchedUserId);
    if (!user || user.active === false) {
      delete db.activeSessions[matchedUserId];
      saveStore();
      if (viaCookie) clearRefreshTokenCookie(res);
      res.status(403).json({
        success: false,
        code: 'USER_FORBIDDEN',
        message: 'الحساب غير موجود أو موقوف.',
      });
      return;
    }

    const nowMs = Date.now();
    const refreshTtlMs = getRefreshTtlMs();
    const nextRefreshToken = generateRefreshToken();
    const updatedSession: ActiveUserSession = {
      ...matchedSession,
      expiresAt: new Date(nowMs + getSessionTtlMs()).toISOString(),
      refreshTokenHash: hashOpaqueToken(nextRefreshToken),
      refreshExpiresAt: new Date(nowMs + refreshTtlMs).toISOString(),
    };
    db.activeSessions[matchedUserId] = updatedSession;
    saveStore();
    setRefreshTokenCookie(res, nextRefreshToken, Math.floor(refreshTtlMs / 1000));

    res.json({
      success: true,
      user: toSafeUserSummary(user),
      data: toPublicSession(updatedSession),
      refreshToken: nextRefreshToken,
    });
  });

  app.get('/api/v1/auth/session-status', (req, res) => {
    const userId = String(req.query.userId || '');
    const sessionId = String(req.query.sessionId || '');
    const hasRefreshCookie = Boolean(parseCookieHeader(req.headers.cookie)[REFRESH_COOKIE_NAME]);
    if (!userId) {
      res.status(422).json({ success: false, valid: false, canRefresh: hasRefreshCookie });
      return;
    }
    if (!sessionId) {
      res.json({ success: true, valid: false, reason: 'no_session', canRefresh: hasRefreshCookie });
      return;
    }
    const active = db.activeSessions[userId];
    if (!active) {
      res.json({ success: true, valid: false, reason: 'logged_out', canRefresh: hasRefreshCookie });
      return;
    }
    if (active.sessionId !== sessionId) {
      res.json({
        success: true,
        valid: false,
        reason: 'replaced_by_other_device',
      });
      return;
    }
    if (isSecurityHardeningEnabled() && isSessionExpired(active)) {
      res.json({
        success: true,
        valid: false,
        reason: 'session_expired',
        canRefresh: hasRefreshCookie,
      });
      return;
    }
    res.json({ success: true, valid: true, data: toPublicSession(active) });
  });

  app.post('/api/v1/auth/logout-session', (req, res) => {
    const { userId, sessionId } = (req.body || {}) as { userId?: string; sessionId?: string };
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieToken = typeof cookies[REFRESH_COOKIE_NAME] === 'string' ? cookies[REFRESH_COOKIE_NAME].trim() : '';
    let changed = false;

    if (userId && sessionId && db.activeSessions[userId]?.sessionId === sessionId) {
      delete db.activeSessions[userId];
      changed = true;
    } else if (cookieToken && isCookieRequestAllowed(req)) {
      const incomingHash = hashOpaqueToken(cookieToken);
      for (const [uid, sess] of Object.entries(db.activeSessions)) {
        if (sess?.refreshTokenHash && timingSafeStringEqual(incomingHash, sess.refreshTokenHash)) {
          delete db.activeSessions[uid];
          changed = true;
          break;
        }
      }
    }
    if (changed) {
      saveStore();
    }
    clearRefreshTokenCookie(res);
    res.json({ success: true });
  });

  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json(buildOpenApiSpec());
  });

  app.get('/api/documentation', (_req, res) => {
    res.type('html').send(buildOpenApiHtmlPage());
  });

  // =========================================================================
  // P6-3: HMAC-SIGNED WEBHOOKS, DELIVERIES, DEAD-LETTER QUEUE & PRUNING
  // =========================================================================
  const SENSITIVE_WEBHOOK_KEYS = new Set([
    'password',
    'passwordHash',
    'pinCode',
    'pinHash',
    'secret',
    'secretEncrypted',
    'signingSecret',
    'keyHash',
    'tokenHash',
    'rawKey',
    'privateKey',
    'privateKeyEncrypted',
  ]);

  const sanitizeWebhookPayload = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(sanitizeWebhookPayload);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (SENSITIVE_WEBHOOK_KEYS.has(k)) continue;
        out[k] = sanitizeWebhookPayload(v);
      }
      return out;
    }
    return val;
  };

  const isWebhookUrlAllowedForDelivery = (rawUrl: string): { ok: boolean; reason?: string } => {
    if (process.env.WEBHOOK_ALLOW_TEST_LOCALHOST === 'true') {
      try {
        const parsed = new URL(String(rawUrl || '').trim());
        const allowedPort = String(process.env.WEBHOOK_ALLOW_TEST_PORT || '').trim();
        const portOk = !allowedPort || parsed.port === allowedPort;
        if (
          portOk &&
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
        ) {
          return { ok: true };
        }
      } catch {
        // fall through to standard check
      }
    }
    return isSafeWebhookUrl(rawUrl);
  };

  const webhookMatchesEvent = (subscribedEvents: string[], eventKey: string): boolean => {
    if (subscribedEvents.includes(eventKey)) return true;
    if (eventKey === 'invoice.return.created' && subscribedEvents.includes('return.created')) return true;
    if (eventKey === 'return.created' && subscribedEvents.includes('invoice.return.created')) return true;
    return false;
  };

  const deliverSingleWebhookHttp = async (
    wh: WebhookConfigEntity,
    delivery: WebhookDeliveryEntity,
    rawBody: string
  ): Promise<WebhookDeliveryEntity> => {
    const safeCheck = isWebhookUrlAllowedForDelivery(wh.url);
    if (!safeCheck.ok) {
      const retried = scheduleWebhookRetry(delivery, safeCheck.reason || 'Blocked URL');
      if (retried.deadLetter) {
        if (!Array.isArray(db.p6WebhookDeadLetters)) db.p6WebhookDeadLetters = [];
        db.p6WebhookDeadLetters.unshift(retried.deadLetter);
      }
      return retried.delivery;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const resp = await fetch(wh.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Signature': delivery.signature,
          'X-Webhook-Event': delivery.eventKey,
        },
        body: rawBody,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      delivery.httpStatus = resp.status;
      wh.lastStatus = resp.status;
      if (resp.ok) {
        delivery.status = 'delivered';
        delivery.nextRetryAt = null;
        wh.lastDeliveredAt = new Date().toISOString();
        return delivery;
      }
      const retried = scheduleWebhookRetry(delivery, `HTTP ${resp.status}`);
      if (retried.deadLetter) {
        if (!Array.isArray(db.p6WebhookDeadLetters)) db.p6WebhookDeadLetters = [];
        db.p6WebhookDeadLetters.unshift(retried.deadLetter);
      }
      return retried.delivery;
    } catch (err) {
      clearTimeout(timer);
      const retried = scheduleWebhookRetry(delivery, err instanceof Error ? err.message : 'Network error');
      if (retried.deadLetter) {
        if (!Array.isArray(db.p6WebhookDeadLetters)) db.p6WebhookDeadLetters = [];
        db.p6WebhookDeadLetters.unshift(retried.deadLetter);
      }
      return retried.delivery;
    }
  };

  const dispatchP6WebhookEvent = async (
    tenantId: string,
    eventKey: string,
    eventPayload: Record<string, unknown>,
    options?: { targetWebhookId?: string; skipNetwork?: boolean }
  ): Promise<WebhookDeliveryEntity[]> => {
    if (!Array.isArray(db.p6Webhooks)) db.p6Webhooks = [];
    if (!Array.isArray(db.p6WebhookDeliveries)) db.p6WebhookDeliveries = [];
    if (!Array.isArray(db.p6WebhookDeadLetters)) db.p6WebhookDeadLetters = [];

    const targets = db.p6Webhooks.filter(
      (w) =>
        w.tenantId === tenantId &&
        w.active &&
        (options?.targetWebhookId ? w.id === options.targetWebhookId : webhookMatchesEvent(w.events || [], eventKey))
    );
    const created: WebhookDeliveryEntity[] = [];
    const safeData = sanitizeWebhookPayload(eventPayload) as Record<string, unknown>;
    for (const wh of targets) {
      const nowIso = new Date().toISOString();
      const bodyObj = { event: eventKey, tenantId, timestamp: nowIso, data: safeData };
      const rawBody = JSON.stringify(bodyObj);
      let secret = '';
      try {
        secret = decryptSecret(wh.secretEncrypted);
      } catch {
        secret = '';
      }
      const signature = secret ? signWebhookPayload(secret, Math.floor(Date.now() / 1000), rawBody) : '';
      let delivery: WebhookDeliveryEntity = {
        id: `whd_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        webhookId: wh.id,
        tenantId,
        eventKey,
        payload: bodyObj,
        signature,
        attempt: 1,
        maxAttempts: 5,
        status: 'pending',
        nextRetryAt: null,
        httpStatus: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (options?.skipNetwork) {
        delivery = { ...delivery, status: 'delivered', httpStatus: 200, updatedAt: nowIso };
        wh.lastStatus = 200;
        wh.lastDeliveredAt = nowIso;
      } else {
        delivery = await deliverSingleWebhookHttp(wh, delivery, rawBody);
      }
      db.p6WebhookDeliveries.unshift(delivery);
      created.push(delivery);
    }
    if (db.p6WebhookDeliveries.length > 500) {
      db.p6WebhookDeliveries = db.p6WebhookDeliveries.slice(0, 500);
    }
    if (db.p6WebhookDeadLetters.length > 500) {
      db.p6WebhookDeadLetters = db.p6WebhookDeadLetters.slice(0, 500);
    }
    if (created.length > 0 && !options?.skipNetwork) {
      saveStore();
    }
    return created;
  };

  const triggerWebhookAsync = (
    tenantId: string,
    eventKey: string,
    eventPayload: Record<string, unknown>
  ) => {
    setImmediate(() => {
      void dispatchP6WebhookEvent(tenantId, eventKey, eventPayload).catch((err) => {
        console.warn(`[webhook] async dispatch error (${eventKey}):`, err instanceof Error ? err.message : err);
      });
    });
  };

  let webhookRetryBusy = false;
  const processDueWebhookRetries = async () => {
    if (webhookRetryBusy) return;
    webhookRetryBusy = true;
    try {
      if (!Array.isArray(db.p6WebhookDeliveries) || !Array.isArray(db.p6Webhooks)) return;
      const nowMs = Date.now();
      let changed = false;
      for (let idx = 0; idx < db.p6WebhookDeliveries.length; idx += 1) {
        const d = db.p6WebhookDeliveries[idx];
        if (d.status !== 'retrying' || !d.nextRetryAt) continue;
        if (Date.parse(d.nextRetryAt) > nowMs) continue;
        const wh = db.p6Webhooks.find((w) => w.id === d.webhookId && w.tenantId === d.tenantId && w.active);
        if (!wh) continue;
        const rawBody = JSON.stringify(d.payload || {});
        const updated = await deliverSingleWebhookHttp(wh, { ...d }, rawBody);
        db.p6WebhookDeliveries[idx] = updated;
        changed = true;
      }
      if (changed) saveStore();
    } finally {
      webhookRetryBusy = false;
    }
  };
  const webhookPollMsRaw = Number(process.env.WEBHOOK_RETRY_POLL_MS || 15_000);
  const webhookPollMs = Number.isFinite(webhookPollMsRaw) && webhookPollMsRaw >= 50 ? webhookPollMsRaw : 15_000;
  const webhookRetryInterval = setInterval(() => {
    void processDueWebhookRetries();
  }, webhookPollMs);
  webhookRetryInterval.unref?.();

  // Server-Side API Keys Management (P8-3)
  app.get('/api/v1/admin/api-keys', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, undefined, { sessionOnly: true });
    if (!caller) return;
    const canManage =
      caller.role === 'super_admin' ||
      caller.role === 'tenant_admin' ||
      (Array.isArray(caller.customPermissions) && caller.customPermissions.includes('api.manage'));
    if (!canManage) {
      res.status(403).json({ success: false, code: 'ROLE_FORBIDDEN', message: 'ليست لديك صلاحية عرض مفاتيح API.' });
      return;
    }
    const keys = (db.apiKeys || [])
      .filter((k) => k.tenantId === tenantId)
      .map(sanitizeApiKeyForClient);
    res.json({ success: true, data: keys });
  });

  app.post('/api/v1/admin/api-keys', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, undefined, { sessionOnly: true });
    if (!caller) return;
    const canManage =
      caller.role === 'super_admin' ||
      caller.role === 'tenant_admin' ||
      (Array.isArray(caller.customPermissions) && caller.customPermissions.includes('api.manage'));
    if (!canManage) {
      res.status(403).json({ success: false, code: 'ROLE_FORBIDDEN', message: 'ليست لديك صلاحية إنشاء مفاتيح API.' });
      return;
    }
    const body = (req.body || {}) as { name?: string; scopes?: string[]; rateLimitPerMin?: number };
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) {
      res.status(422).json({ success: false, message: 'اسم مفتاح API مطلوب.' });
      return;
    }
    const rawScopes = Array.isArray(body.scopes)
      ? body.scopes.map((s) => String(s).trim()).filter((s) => VALID_API_SCOPES.has(s))
      : ['products:read', 'invoices:read'];
    const scopes = rawScopes.length > 0 ? Array.from(new Set(rawScopes)) : ['products:read'];
    const parsedLimit = Number(body.rateLimitPerMin ?? 60);
    const rateLimitPerMin = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(6000, Math.trunc(parsedLimit)))
      : 60;

    const rawKey = `a33_${crypto.randomBytes(24).toString('base64url')}`;
    const prefix = rawKey.slice(0, 12);
    const rec: ApiKeyRecord = {
      id: `key_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      tenantId,
      name,
      prefix,
      tokenPreview: `${prefix}••••••••${rawKey.slice(-4)}`,
      keyHash: hashApiKey(rawKey),
      scopes,
      rateLimitPerMin,
      lastUsedAt: null,
      active: true,
      revoked: false,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (!Array.isArray(db.apiKeys)) db.apiKeys = [];
    db.apiKeys.unshift(rec);
    appendServerAuditLog(tenantId, 'api_key.created', 'api_key', rec.id, caller.id, caller.name, undefined, `${name} (${scopes.join(', ')})`);
    saveStore();
    res.status(201).json({
      success: true,
      apiKey: sanitizeApiKeyForClient(rec),
      rawKey,
    });
  });

  app.delete('/api/v1/admin/api-keys/:id', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, undefined, { sessionOnly: true });
    if (!caller) return;
    const canManage =
      caller.role === 'super_admin' ||
      caller.role === 'tenant_admin' ||
      (Array.isArray(caller.customPermissions) && caller.customPermissions.includes('api.manage'));
    if (!canManage) {
      res.status(403).json({ success: false, code: 'ROLE_FORBIDDEN', message: 'ليست لديك صلاحية إلغاء مفاتيح API.' });
      return;
    }
    const target = (db.apiKeys || []).find((k) => k.tenantId === tenantId && k.id === req.params.id);
    if (!target) {
      res.status(404).json({ success: false, message: 'مفتاح API غير موجود.' });
      return;
    }
    target.revoked = true;
    target.active = false;
    target.revokedAt = new Date().toISOString();
    appendServerAuditLog(tenantId, 'api_key.revoked', 'api_key', target.id, caller.id, caller.name, undefined, target.name);
    saveStore();
    res.json({ success: true, apiKey: sanitizeApiKeyForClient(target) });
  });

  app.get('/api/v1/webhooks', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller || !requireApiScope(req, res, 'webhooks:manage')) return;
    const list = (db.p6Webhooks || [])
      .filter((w) => w.tenantId === tenantId)
      .map(({ secretEncrypted: _enc, ...safe }) => safe);
    res.json({ success: true, data: list, supportedEvents: WEBHOOK_SUPPORTED_EVENTS });
  });

  app.post('/api/v1/webhooks', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller || !requireApiScope(req, res, 'webhooks:manage')) return;
    const body = (req.body || {}) as { url?: string; events?: string[] };
    const url = String(body.url || '').trim();
    const safeCheck = isWebhookUrlAllowedForDelivery(url);
    if (!safeCheck.ok) {
      res.status(422).json({ success: false, message: safeCheck.reason || 'رابط Webhook غير صالح.' });
      return;
    }
    const events = Array.isArray(body.events) && body.events.length > 0
      ? body.events.map(String).filter((e) => (WEBHOOK_SUPPORTED_EVENTS as readonly string[]).includes(e))
      : ['invoice.created', 'shift.closed'];
    const rawSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const webhook: WebhookConfigEntity = {
      id: `wh_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      tenantId,
      url,
      events,
      secretEncrypted: encryptSecret(rawSecret),
      secretPreview: `${rawSecret.slice(0, 10)}••••${rawSecret.slice(-4)}`,
      active: true,
      createdAt: new Date().toISOString(),
      lastStatus: null,
      lastDeliveredAt: null,
    };
    if (!Array.isArray(db.p6Webhooks)) db.p6Webhooks = [];
    db.p6Webhooks.unshift(webhook);
    saveStore();
    const { secretEncrypted: _enc, ...safe } = webhook;
    res.status(201).json({ success: true, data: safe, signingSecret: rawSecret });
  });

  app.delete('/api/v1/webhooks/:id', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller || !requireApiScope(req, res, 'webhooks:manage')) return;
    const before = (db.p6Webhooks || []).length;
    db.p6Webhooks = (db.p6Webhooks || []).filter((w) => !(w.tenantId === tenantId && w.id === req.params.id));
    if (db.p6Webhooks.length === before) {
      res.status(404).json({ success: false, message: 'الـ Webhook غير موجود.' });
      return;
    }
    saveStore();
    res.json({ success: true });
  });

  app.get('/api/v1/webhooks/deliveries', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const deliveries = (db.p6WebhookDeliveries || []).filter((d) => d.tenantId === tenantId).slice(0, 100);
    const deadLetters = (db.p6WebhookDeadLetters || []).filter((d) => d.tenantId === tenantId).slice(0, 100);
    res.json({ success: true, deliveries, deadLetters });
  });

  app.post('/api/v1/webhooks/test', writeRateLimiter, resolveTenant, async (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const body = (req.body || {}) as { webhookId?: string; eventKey?: string; simulateDryRun?: boolean };
    const eventKey = String(body.eventKey || 'invoice.created');
    const deliveries = await dispatchP6WebhookEvent(
      tenantId,
      eventKey,
      { test: true, actorId: caller.id, ts: new Date().toISOString() },
      { targetWebhookId: body.webhookId, skipNetwork: Boolean(body.simulateDryRun) }
    );
    saveStore();
    res.json({ success: true, count: deliveries.length, deliveries });
  });

  app.post('/api/v1/admin/idempotency/prune', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const olderThanDays = Math.max(1, Math.min(365, Number((req.body as { olderThanDays?: number })?.olderThanDays || 30)));
    const idemResult = pruneOldIdempotencyKeys(db.processedIdempotencyKeys, olderThanDays);
    const dlResult = pruneOldDeadLetters(db.p6WebhookDeadLetters || [], olderThanDays);
    db.p6WebhookDeadLetters = dlResult.kept;
    if (idemResult.removedCount > 0 || dlResult.removedCount > 0) saveStore();
    res.json({
      success: true,
      olderThanDays,
      idempotency: idemResult,
      deadLettersRemoved: dlResult.removedCount,
    });
  });

  // Scheduled daily pruning job (runs every 24h, unref so it never blocks graceful shutdown)
  setInterval(() => {
    const r1 = pruneOldIdempotencyKeys(db.processedIdempotencyKeys, 30);
    const r2 = pruneOldDeadLetters(db.p6WebhookDeadLetters || [], 30);
    db.p6WebhookDeadLetters = r2.kept;
    if (r1.removedCount > 0 || r2.removedCount > 0) {
      saveStore();
    }
  }, 24 * 60 * 60 * 1000).unref();

  // Landlord endpoints
  app.get('/api/v1/tenants/public', rateLimiter, (_req, res) => {
    const publicTenants = db.tenants.map((t) => ({
      id: t.id,
      name: t.name,
      slug: t.slug,
      status: t.status,
      logoSvgColor: t.logoSvgColor,
    }));
    res.json({ success: true, data: publicTenants });
  });

  app.get('/api/v1/tenants', rateLimiter, (req, res) => {
    const caller = requireVerifiedSession(req, res);
    if (!caller) return;
    const data =
      caller.role === 'super_admin'
        ? db.tenants
        : db.tenants.filter((t) => t.id === caller.tenantId);
    res.json({ success: true, data });
  });

  app.post('/api/v1/tenants', rateLimiter, (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin']);
    if (!caller) return;
    res.status(403).json({
      success: false,
      code: 'SINGLE_COMPANY_MODE',
      message: 'Multi-tenant disabled in this build',
    });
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

  const lastRevisionMetaByTenant = new Map<
    string,
    { revision: number; actorId?: string; clientId?: string }
  >();

  const getTenantRevision = (tenantId: string): number => {
    if (!db.stateRevisions) db.stateRevisions = {};
    return Number(db.stateRevisions[tenantId] || 1);
  };

  const bumpTenantRevision = (
    tenantId: string,
    meta?: { actorId?: string; clientId?: string }
  ): number => {
    if (!db.stateRevisions) db.stateRevisions = {};
    const next = getTenantRevision(tenantId) + 1;
    db.stateRevisions[tenantId] = next;
    lastRevisionMetaByTenant.set(tenantId, {
      revision: next,
      actorId: meta?.actorId ? String(meta.actorId) : undefined,
      clientId: meta?.clientId ? String(meta.clientId).slice(0, 80) : undefined,
    });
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
      id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`,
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

  const buildDashboardSummary = (tenantId: string, callerRole: string, callerBranchId: string | null) => {
    const isGlobalAdmin = callerRole === 'super_admin' || callerRole === 'tenant_admin';
    const allowedBranches = db.branches.filter(
      (b) => b.tenantId === tenantId && (isGlobalAdmin || b.id === callerBranchId)
    );
    const allowedBranchIds = new Set(allowedBranches.map((b) => b.id));
    const scopedShifts = db.shifts.filter(
      (s) => s.tenantId === tenantId && allowedBranchIds.has(s.branchId)
    );
    const scopedInvoices = db.invoices.filter(
      (i) => i.tenantId === tenantId && allowedBranchIds.has(i.branchId) && i.status === 'completed'
    );
    const scopedExpenses = db.expenses.filter(
      (e) => e.tenantId === tenantId && allowedBranchIds.has(e.branchId)
    );

    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfWeek = startOfDay - 6 * 86_400_000;
    const startOfMonth = startOfDay - 29 * 86_400_000;

    const sumInvoices = (invs: Invoice[]) =>
      invs.reduce((acc, inv) => acc + (inv.type === 'return' ? -Number(inv.netTotal || 0) : Number(inv.netTotal || 0)), 0);
    const sumExpenses = (exps: Expense[]) =>
      exps.reduce((acc, exp) => acc + Number(exp.amount || 0), 0);

    const openShifts = scopedShifts
      .filter((s) => s.status === 'open')
      .map((s) => {
        const br = allowedBranches.find((b) => b.id === s.branchId);
        return {
          id: s.id,
          branchId: s.branchId,
          branchName: br?.name || s.branchId,
          userName: s.userName || s.userId,
          openedAt: s.openedAt,
          openingCash: Number(s.openingCash || 0),
          cashBalance: Number((Number(s.openingCash || 0) + Number(s.totalSales || 0) - Number(s.totalReturns || 0) - Number(s.totalExpenses || 0)).toFixed(3)),
          totalSales: Number(s.totalSales || 0),
          invoiceCount: Number(s.invoiceCount || 0),
        };
      });

    const branchCards = allowedBranches.map((br) => {
      const brDayInvs = scopedInvoices.filter((i) => i.branchId === br.id && Date.parse(i.createdAt) >= startOfDay);
      const brDayExps = scopedExpenses.filter((e) => e.branchId === br.id && Date.parse(e.createdAt) >= startOfDay);
      const daySales = Number(sumInvoices(brDayInvs).toFixed(3));
      const dayExpenses = Number(sumExpenses(brDayExps).toFixed(3));
      return {
        branchId: br.id,
        branchName: br.name,
        hasOpenShift: openShifts.some((os) => os.branchId === br.id),
        daySales,
        dayExpenses,
        net: Number((daySales - dayExpenses).toFixed(3)),
      };
    });

    const summarizePeriod = (sinceMs: number) => {
      const invs = scopedInvoices.filter((i) => Date.parse(i.createdAt) >= sinceMs);
      const exps = scopedExpenses.filter((e) => Date.parse(e.createdAt) >= sinceMs);
      const sales = Number(sumInvoices(invs).toFixed(3));
      const expenses = Number(sumExpenses(exps).toFixed(3));
      return {
        invoiceCount: invs.length,
        sales,
        expenses,
        net: Number((sales - expenses).toFixed(3)),
      };
    };

    const unreadNotifications = (db.notifications || []).filter(
      (n) =>
        n.tenantId === tenantId &&
        !n.read &&
        (isGlobalAdmin || !n.branchId || n.branchId === 'all' || n.branchId === callerBranchId)
    ).length;

    const activePushSubs = (db.p6PushSubscriptions || []).filter(
      (s) => s.tenantId === tenantId && !s.revokedAt && (isGlobalAdmin || s.branchId === callerBranchId)
    ).length;

    return {
      generatedAt: new Date().toISOString(),
      scope: isGlobalAdmin ? 'all_branches' : callerBranchId || 'branch',
      openShifts,
      branchCards,
      shiftSummary: {
        day: summarizePeriod(startOfDay),
        week: summarizePeriod(startOfWeek),
        month: summarizePeriod(startOfMonth),
      },
      status: {
        unreadNotifications,
        activePushSubscriptions: activePushSubs,
        pendingConflicts: (db.conflicts || []).filter((c) => c.tenantId === tenantId && !c.resolved).length,
      },
    };
  };

  app.get('/api/v1/dashboard/summary', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller || !requireApiScope(req, res, 'reports:read')) return;
    res.json({
      success: true,
      data: buildDashboardSummary(tenantId, caller.role, caller.branchId || null),
    });
  });

  app.get('/api/v1/dashboard/stream', resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const uid = String(req.headers['x-user-id'] || req.query.userId || '').trim();
    const sid = String(req.headers['x-session-id'] || req.query.sessionId || '').trim();
    const active = uid ? db.activeSessions[uid] : undefined;
    const user = uid ? db.users.find((u) => u.id === uid && u.tenantId === tenantId) : undefined;
    if (
      !uid ||
      !sid ||
      !user ||
      user.active === false ||
      !active ||
      !timingSafeStringEqual(active.sessionId, sid) ||
      (isSecurityHardeningEnabled() && isSessionExpired(active))
    ) {
      res.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'يجب تسجيل الدخول للاشتراك في البث الحي.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const pushSnapshot = () => {
      try {
        const snap = buildDashboardSummary(tenantId, user.role, user.branchId || null);
        res.write(`event: summary\ndata: ${JSON.stringify(snap)}\n\n`);
      } catch {
        // ignore closed socket
      }
    };

    pushSnapshot();
    const timer = setInterval(pushSnapshot, 10_000);
    req.on('close', () => {
      clearInterval(timer);
    });
  });

  app.get('/api/v1/events', resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const headerUid = String(req.headers['x-user-id'] || '').trim();
    const headerSid = String(req.headers['x-session-id'] || '').trim();
    const queryUid = String(req.query.userId || '').trim();
    const querySid = String(req.query.sessionId || req.query.token || '').trim();
    const uid = headerUid || queryUid;
    const sid = headerSid || querySid;
    const active = uid ? db.activeSessions[uid] : undefined;
    const user = uid ? db.users.find((u) => u.id === uid && u.tenantId === tenantId) : undefined;
    if (
      !uid ||
      !sid ||
      !user ||
      user.active === false ||
      !active ||
      !timingSafeStringEqual(active.sessionId, sid) ||
      (isSecurityHardeningEnabled() && isSessionExpired(active))
    ) {
      logSecurityEvent('sse_events_unauthorized', { tenantId, userId: uid || undefined, ip: req.ip });
      res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'يجب تسجيل الدخول بجلسة فعّالة للاشتراك في التحديثات اللحظية.',
      });
      return;
    }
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
    if (!caller || !requireApiScope(req, res, 'reports:read')) return;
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

  const buildTenantBackupSnapshot = (
    tenantId: string,
    includeSecrets: boolean,
    mode: 'daily' | 'weekly' | 'manual' = 'manual'
  ) => {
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
      purchaseOrders: (db.purchaseOrders || []).filter((po) => po.tenantId === tenantId),
      warehouseInvoices: db.warehouseInvoices.filter((w) => w.tenantId === tenantId),
      productBatches: (db.productBatches || []).filter((b) => b.tenantId === tenantId),
      serialRecords: (db.serialRecords || []).filter((sr) => sr.tenantId === tenantId),
      expenses: db.expenses.filter((e) => e.tenantId === tenantId),
      accountingVouchers: db.accountingVouchers.filter((a) => a.tenantId === tenantId),
      labelTemplates: (db.labelTemplates || []).filter((t) => t.tenantId === tenantId),
      printJobs: (db.printJobs || []).filter((pj) => pj.tenantId === tenantId),
      pushRules: db.pushRules || [],
      notifications: (db.notifications || []).filter((n) => n.tenantId === tenantId),
      apiKeys: includeSecrets
        ? (db.apiKeys || []).filter((k) => k.tenantId === tenantId)
        : (db.apiKeys || []).filter((k) => k.tenantId === tenantId).map(sanitizeApiKeyForClient),
      webhooks: includeSecrets
        ? (db.webhooks || []).filter((w) => w.tenantId === tenantId)
        : (db.webhooks || [])
            .filter((w) => w.tenantId === tenantId)
            .map(({ ...w }) => {
              const { secretEncrypted: _s1, signingSecret: _s2, ...safeW } = w as typeof w & {
                secretEncrypted?: unknown;
                signingSecret?: unknown;
              };
              return safeW;
            }),
      p6Webhooks: includeSecrets
        ? (db.p6Webhooks || []).filter((w) => w.tenantId === tenantId)
        : (db.p6Webhooks || [])
            .filter((w) => w.tenantId === tenantId)
            .map(({ secretEncrypted: _enc, ...safe }) => safe),
      auditLogs: (db.auditLogs || []).filter((a) => a.tenantId === tenantId),
      storeSettings: db.storeSettings?.[tenantId] || { ...DEFAULT_STORE_SETTINGS },
      storeSlides: (db.storeSlides || []).filter((s) => s.tenantId === tenantId),
      storeOffers: (db.storeOffers || []).filter((o) => o.tenantId === tenantId),
      storeCoupons: (db.storeCoupons || []).filter((c) => c.tenantId === tenantId),
      storeDeliveryZones: (db.storeDeliveryZones || []).filter((z) => z.tenantId === tenantId),
      storeDrivers: (db.storeDrivers || []).filter((d) => d.tenantId === tenantId),
      driverSettlements: (db.driverSettlements || []).filter((st) => st.tenantId === tenantId),
      storeCustomers: (db.storeCustomers || [])
        .filter((c) => c.tenantId === tenantId)
        .map((c) => ({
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
      invoiceNumberSequences: db.invoiceNumberSequences?.[tenantId] || {},
    };
    const serialized = JSON.stringify(data);
    const checksum = crypto.createHash('sha256').update(serialized).digest('hex');
    const meta = {
      tenantId,
      version: '2.0.0',
      scheduleMode: mode,
      revision: getTenantRevision(tenantId),
      createdAt: new Date().toISOString(),
      checksum,
      counts: {
        branches: data.branches.length,
        products: data.products.length,
        customers: data.customers.length,
        invoices: data.invoices.length,
        shifts: data.shifts.length,
        purchaseOrders: data.purchaseOrders.length,
        storeOrders: data.storeOrders.length,
      },
    };
    return { meta, data };
  };

  app.get('/api/v1/admin/backup', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;

    const { meta, data } = buildTenantBackupSnapshot(tenantId, caller.role === 'super_admin', 'manual');

    appendServerAuditLog(
      tenantId,
      'backup.export',
      'backup',
      tenantId,
      caller?.id || 'system',
      caller?.name || 'النظام',
      undefined,
      `تصدير نسخة احتياطية كاملة (${data.products.length} منتج، ${data.invoices.length} فاتورة، ${data.purchaseOrders.length} طلب شراء، ${data.storeOrders.length} طلب متجر)`
    );
    saveStore();

    res.json({
      success: true,
      meta,
      data,
    });
  });

  // Fiscal Year-End Closing & Rollover Archives
  const FISCAL_ARCHIVES_DIR = path.resolve(DATA_DIR, 'fiscal-archives');
  const safeArchiveName = (raw: string) => raw.replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolveSafeArchivePath = (fileName: string): string | null => {
    const safeFile = safeArchiveName(fileName || '');
    if (!safeFile || safeFile === '.' || safeFile === '..') return null;
    const resolved = path.resolve(FISCAL_ARCHIVES_DIR, safeFile);
    if (!resolved.startsWith(FISCAL_ARCHIVES_DIR + path.sep)) return null;
    return resolved;
  };
  const writeArchiveAtomic = (fullPath: string, payload: unknown) => {
    fs.mkdirSync(FISCAL_ARCHIVES_DIR, { recursive: true });
    const tmpPath = `${fullPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmpPath, fullPath);
  };
  const readArchiveJson = (fullPath: string): { meta?: Record<string, unknown>; data?: Record<string, unknown> } | null => {
    try {
      if (!fs.existsSync(fullPath)) return null;
      const raw = fs.readFileSync(fullPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  };

  const reconcileFiscalArchivesForTenant = (targetTenantId?: string) => {
    try {
      if (!fs.existsSync(FISCAL_ARCHIVES_DIR)) return;
      const entries = fs.readdirSync(FISCAL_ARCHIVES_DIR);
      let changed = false;

      for (const fileName of entries) {
        if (!fileName.endsWith('.json') || fileName.includes('.tmp.')) continue;
        const fullPath = resolveSafeArchivePath(fileName);
        if (!fullPath) continue;
        const parsed = readArchiveJson(fullPath);
        if (!parsed || !parsed.meta || typeof parsed.meta !== 'object') continue;

        const m = parsed.meta as Record<string, unknown>;
        const d = (parsed.data && typeof parsed.data === 'object' ? parsed.data : {}) as Record<string, unknown>;
        const archiveId = String(m.id || m.archiveId || '').trim();
        const archiveTenantId = String(
          m.tenantId || (d.tenant && typeof d.tenant === 'object' ? (d.tenant as Record<string, unknown>).id : '') || ''
        ).trim();
        if (!archiveId || !archiveTenantId) continue;
        if (targetTenantId && archiveTenantId !== targetTenantId) continue;

        const tenantIdx = db.tenants.findIndex((t) => t.id === archiveTenantId);
        if (tenantIdx < 0) continue;

        const tenant = db.tenants[tenantIdx];
        const prevList = Array.isArray(tenant.settings?.fiscalArchives)
          ? [...tenant.settings!.fiscalArchives!]
          : [];
        const existingIdx = prevList.findIndex((a) => a.id === archiveId);

        if (existingIdx >= 0) {
          if (!prevList[existingIdx].fileName || prevList[existingIdx].fileName !== fileName) {
            prevList[existingIdx] = { ...prevList[existingIdx], fileName };
            db.tenants[tenantIdx] = {
              ...tenant,
              settings: { ...tenant.settings, fiscalArchives: prevList },
            };
            changed = true;
          }
          continue;
        }

        const arrLen = (key: string) => (Array.isArray(d[key]) ? (d[key] as unknown[]).length : 0);
        const existingCounts = (m.counts && typeof m.counts === 'object' ? m.counts : {}) as Record<string, unknown>;
        const existingTotals = (m.totals && typeof m.totals === 'object' ? m.totals : {}) as Record<string, unknown>;
        const closedUpToDate = String(m.closedUpToDate || '').trim();
        const newYearStartDate = String(m.newYearStartDate || '').trim();
        const fiscalYearLabel = String(
          m.fiscalYearLabel || (closedUpToDate ? closedUpToDate.slice(0, 4) : archiveId)
        ).trim();

        const recovered = {
          id: archiveId,
          tenantId: archiveTenantId,
          fiscalYearLabel,
          closedUpToDate,
          newYearStartDate,
          createdAt: String(m.createdAt || m.archivedAt || new Date().toISOString()),
          createdByName: String(m.createdByName || m.archivedBy || 'النظام'),
          openingVoucherNumber: String(m.openingVoucherNumber || ''),
          fileName,
          ...(m.lastEditedAt ? { lastEditedAt: String(m.lastEditedAt) } : {}),
          ...(m.lastEditedByName || m.lastEditedBy
            ? { lastEditedByName: String(m.lastEditedByName || m.lastEditedBy) }
            : {}),
          counts: {
            invoices: Number(existingCounts.invoices ?? arrLen('invoices')),
            shifts: Number(existingCounts.shifts ?? arrLen('shifts')),
            purchases: Number(existingCounts.purchases ?? arrLen('purchases')),
            expenses: Number(existingCounts.expenses ?? arrLen('expenses')),
            warehouseInvoices: Number(existingCounts.warehouseInvoices ?? arrLen('warehouseInvoices')),
            vouchers: Number(existingCounts.vouchers ?? arrLen('accountingVouchers')),
            quotations: Number(existingCounts.quotations ?? arrLen('quotations')),
            loyaltyTxs: Number(existingCounts.loyaltyTxs ?? arrLen('loyaltyTxs')),
            driverSettlements: Number(existingCounts.driverSettlements ?? arrLen('driverSettlements')),
            productsCount: Number(existingCounts.productsCount ?? arrLen('products')),
            warehousesCount: Number(existingCounts.warehousesCount ?? arrLen('warehouses')),
            customersCount: Number(existingCounts.customersCount ?? arrLen('customers')),
            suppliersCount: Number(existingCounts.suppliersCount ?? arrLen('suppliers')),
          },
          totals: {
            netSales: Number(existingTotals.netSales || 0),
            cogs: Number(existingTotals.cogs || 0),
            grossProfit: Number(existingTotals.grossProfit || 0),
            expenses: Number(existingTotals.expenses || 0),
            netProfit: Number(existingTotals.netProfit || 0),
            totalAssets: Number(existingTotals.totalAssets || 0),
            totalLiabilities: Number(existingTotals.totalLiabilities || 0),
            totalEquity: Number(existingTotals.totalEquity || 0),
          },
        };

        const merged = [recovered, ...prevList].sort((a, b) =>
          String(b.closedUpToDate || b.createdAt || '').localeCompare(String(a.closedUpToDate || a.createdAt || ''))
        );
        db.tenants[tenantIdx] = {
          ...tenant,
          settings: {
            ...tenant.settings,
            fiscalArchives: merged,
          },
        };
        changed = true;
      }

      if (changed) {
        saveStore();
      }
    } catch (err) {
      console.error('Failed to reconcile fiscal archives:', err);
    }
  };

  // Reconcile existing archive files on server startup
  reconcileFiscalArchivesForTenant();

  // Public lightweight fiscal-year selector list for LoginModal (no financial totals or sensitive data)
  app.get('/api/v1/auth/fiscal-years', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    reconcileFiscalArchivesForTenant(tenantId);
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const list = Array.isArray(tenant?.settings?.fiscalArchives) ? tenant!.settings.fiscalArchives! : [];
    const safeList = list
      .filter((meta) => {
        const fullPath = resolveSafeArchivePath(meta.fileName || '');
        return Boolean(fullPath && fs.existsSync(fullPath));
      })
      .map((meta) => ({
        id: meta.id,
        fiscalYearLabel: meta.fiscalYearLabel,
        closedUpToDate: meta.closedUpToDate,
        newYearStartDate: meta.newYearStartDate,
      }));
    res.json({ success: true, archives: safeList });
  });

  app.get('/api/v1/admin/fiscal-archives', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin', 'branch_manager']);
    if (!caller) return;
    reconcileFiscalArchivesForTenant(tenantId);
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const list = Array.isArray(tenant?.settings?.fiscalArchives) ? tenant!.settings.fiscalArchives! : [];
    const enriched = list.map((meta) => {
      const fullPath = resolveSafeArchivePath(meta.fileName || '');
      const fileExists = fullPath ? fs.existsSync(fullPath) : false;
      const fileSizeBytes = fileExists && fullPath ? fs.statSync(fullPath).size : 0;
      return { ...meta, fileExists, fileSizeBytes };
    });
    res.json({ success: true, data: enriched });
  });

  app.get('/api/v1/admin/fiscal-archives/:archiveId/download', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const list = Array.isArray(tenant?.settings?.fiscalArchives) ? tenant!.settings.fiscalArchives! : [];
    const meta = list.find((a) => a.id === req.params.archiveId && a.tenantId === tenantId);
    if (!meta) {
      res.status(404).json({ success: false, message: 'لم يتم العثور على أرشيف السنة المالية المطلوب.' });
      return;
    }
    const safeFile = safeArchiveName(meta.fileName);
    const fullPath = resolveSafeArchivePath(safeFile);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ success: false, message: 'ملف الأرشيف غير موجود على الخادم.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    res.sendFile(fullPath);
  });

  // Standalone Closed Fiscal Year State — Super Admin ONLY (reads independently from archive JSON)
  app.get('/api/v1/admin/fiscal-archives/:archiveId/state', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin']);
    if (!caller) return;
    const activeSess = db.activeSessions[caller.id];
    if (!activeSess || activeSess.fiscalArchiveId !== req.params.archiveId) {
      res.status(403).json({
        success: false,
        code: 'FISCAL_SESSION_MISMATCH',
        message: 'لا يمكن فتح ملف سنة مالية مغلقة إلا بتسجيل الخروج والدخول إليها مباشرة من شاشة الدخول بكلمة المرور.',
      });
      return;
    }
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const list = Array.isArray(tenant?.settings?.fiscalArchives) ? tenant!.settings.fiscalArchives! : [];
    const meta = list.find((a) => a.id === req.params.archiveId && a.tenantId === tenantId);
    if (!meta) {
      res.status(404).json({ success: false, message: 'لم يتم العثور على ملف السنة المالية المغلقة.' });
      return;
    }
    const fullPath = resolveSafeArchivePath(meta.fileName);
    if (!fullPath) {
      res.status(400).json({ success: false, message: 'مسار ملف الأرشيف غير صالح.' });
      return;
    }
    const parsed = readArchiveJson(fullPath);
    if (!parsed || !parsed.data || typeof parsed.data !== 'object') {
      res.status(404).json({ success: false, message: 'تعذّر قراءة محتوى ملف السنة المالية المغلقة.' });
      return;
    }
    const d = parsed.data as Record<string, unknown>;
    const liveUsers = db.users.filter((u) => u.tenantId === tenantId).map(sanitizeUserForClient);
    const archiveTenantRaw = (d.tenant || tenant) as typeof tenant;
    const archiveTenant = archiveTenantRaw
      ? {
          ...archiveTenantRaw,
          settings: {
            ...archiveTenantRaw.settings,
            // Always keep live archive index visible so Super Admin can switch between years smoothly
            fiscalArchives: list,
          },
        }
      : tenant;
    const archiveUsers = Array.isArray(d.users) && d.users.length > 0
      ? (d.users as ServerUser[]).map(sanitizeUserForClient)
      : liveUsers;
    // Ensure active super_admin user always exists inside archive view for session continuity
    const hasCaller = archiveUsers.some((u) => u.id === caller.id);
    const mergedUsers = hasCaller ? archiveUsers : [sanitizeUserForClient(caller), ...archiveUsers];

    res.json({
      success: true,
      archive: meta,
      revision: Number((parsed.meta as { revision?: number } | undefined)?.revision || 1),
      data: {
        tenant: archiveTenant,
        branches: Array.isArray(d.branches) ? d.branches : db.branches.filter((b) => b.tenantId === tenantId),
        warehouses: Array.isArray(d.warehouses) ? d.warehouses : (db.warehouses || []).filter((w) => w.tenantId === tenantId),
        users: mergedUsers,
        categories: Array.isArray(d.categories) ? d.categories : [],
        units: Array.isArray(d.units) ? d.units : [],
        products: Array.isArray(d.products) ? d.products : [],
        paymentMethods: Array.isArray(d.paymentMethods) ? d.paymentMethods : [],
        salesReps: Array.isArray(d.salesReps) ? d.salesReps : [],
        salesRepCommissionSchemes: Array.isArray(d.salesRepCommissionSchemes) ? d.salesRepCommissionSchemes : [],
        customers: Array.isArray(d.customers) ? d.customers : [],
        shifts: Array.isArray(d.shifts) ? d.shifts : [],
        invoices: Array.isArray(d.invoices) ? d.invoices : [],
        installmentPlans: Array.isArray(d.installmentPlans) ? d.installmentPlans : [],
        quotations: Array.isArray(d.quotations) ? d.quotations : [],
        loyaltyTxs: Array.isArray(d.loyaltyTxs) ? d.loyaltyTxs : [],
        roleTemplates: Array.isArray(d.roleTemplates)
          ? d.roleTemplates
          : (db.roleTemplates || []).filter((rt) => !rt.tenantId || String(rt.tenantId) === tenantId || String(rt.tenantId) === 'global'),
        suppliers: Array.isArray(d.suppliers) ? d.suppliers : [],
        purchases: Array.isArray(d.purchases) ? d.purchases : [],
        purchaseOrders: Array.isArray(d.purchaseOrders) ? d.purchaseOrders : [],
        warehouseInvoices: Array.isArray(d.warehouseInvoices) ? d.warehouseInvoices : [],
        productBatches: Array.isArray(d.productBatches) ? d.productBatches : [],
        serialRecords: Array.isArray(d.serialRecords) ? d.serialRecords : [],
        expenses: Array.isArray(d.expenses) ? d.expenses : [],
        accountingVouchers: Array.isArray(d.accountingVouchers) ? d.accountingVouchers : [],
        labelTemplates: Array.isArray(d.labelTemplates) ? d.labelTemplates : [],
        printJobs: Array.isArray(d.printJobs) ? d.printJobs : [],
        pushRules: Array.isArray(d.pushRules) ? d.pushRules : db.pushRules,
        pushSubscriptions: [],
        notifications: Array.isArray(d.notifications) ? d.notifications : [],
        apiKeys: [],
        webhooks: [],
        auditLogs: Array.isArray(d.auditLogs) ? d.auditLogs : [],
        conflicts: [],
        storeSettings: d.storeSettings && typeof d.storeSettings === 'object' ? d.storeSettings : { ...DEFAULT_STORE_SETTINGS },
        storeSlides: Array.isArray(d.storeSlides) ? d.storeSlides : [],
        storeOffers: Array.isArray(d.storeOffers) ? d.storeOffers : [],
        storeCoupons: Array.isArray(d.storeCoupons) ? d.storeCoupons : [],
        storeDeliveryZones: Array.isArray(d.storeDeliveryZones) ? d.storeDeliveryZones : [],
        storeDrivers: Array.isArray(d.storeDrivers) ? d.storeDrivers : [],
        storeCustomers: Array.isArray(d.storeCustomers) ? d.storeCustomers : [],
        storeOrders: Array.isArray(d.storeOrders) ? d.storeOrders : [],
        driverSettlements: Array.isArray(d.driverSettlements) ? d.driverSettlements : [],
      },
    });
  });

  // Persist edits INSIDE a standalone closed fiscal year JSON file ONLY (never touches live mizan-store.json records)
  app.put('/api/v1/admin/fiscal-archives/:archiveId/state', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin']);
    if (!caller) return;
    const activeSess = db.activeSessions[caller.id];
    if (!activeSess || activeSess.fiscalArchiveId !== req.params.archiveId) {
      res.status(403).json({
        success: false,
        code: 'FISCAL_SESSION_MISMATCH',
        message: 'لا يمكن تعديل ملف سنة مالية مغلقة من جلسة سنة أخرى. يرجى تسجيل الخروج والدخول إليها من شاشة الدخول.',
      });
      return;
    }
    const tenantIdx = db.tenants.findIndex((t) => t.id === tenantId);
    const tenant = tenantIdx >= 0 ? db.tenants[tenantIdx] : undefined;
    const list = Array.isArray(tenant?.settings?.fiscalArchives) ? tenant!.settings.fiscalArchives! : [];
    const metaIdx = list.findIndex((a) => a.id === req.params.archiveId && a.tenantId === tenantId);
    if (!tenant || metaIdx < 0) {
      res.status(404).json({ success: false, message: 'لم يتم العثور على ملف السنة المالية المغلقة.' });
      return;
    }
    const meta = list[metaIdx];
    const fullPath = resolveSafeArchivePath(meta.fileName);
    if (!fullPath) {
      res.status(400).json({ success: false, message: 'مسار ملف الأرشيف غير صالح.' });
      return;
    }
    const parsed = readArchiveJson(fullPath);
    if (!parsed || !parsed.data || typeof parsed.data !== 'object') {
      res.status(404).json({ success: false, message: 'ملف الأرشيف غير موجود أو تالف على الخادم.' });
      return;
    }

    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const existingData = { ...(parsed.data as Record<string, unknown>) };
    const allowedArrayKeys = [
      'branches',
      'warehouses',
      'categories',
      'units',
      'products',
      'paymentMethods',
      'salesReps',
      'salesRepCommissionSchemes',
      'customers',
      'shifts',
      'invoices',
      'installmentPlans',
      'quotations',
      'loyaltyTxs',
      'roleTemplates',
      'suppliers',
      'purchases',
      'purchaseOrders',
      'warehouseInvoices',
      'productBatches',
      'serialRecords',
      'expenses',
      'accountingVouchers',
      'labelTemplates',
      'printJobs',
      'notifications',
      'auditLogs',
      'storeSlides',
      'storeOffers',
      'storeCoupons',
      'storeDeliveryZones',
      'storeDrivers',
      'storeOrders',
      'driverSettlements',
    ];
    const editedKeys: string[] = [];
    for (const key of allowedArrayKeys) {
      if (Array.isArray(payload[key])) {
        existingData[key] = (payload[key] as Array<Record<string, unknown>>).map((row) => ({
          ...row,
          tenantId,
        }));
        editedKeys.push(key);
      }
    }
    if (Array.isArray(payload.tenants)) {
      const updatedTenant = (payload.tenants as Array<Record<string, unknown>>).find((t) => t.id === tenantId);
      if (updatedTenant && typeof updatedTenant === 'object') {
        existingData.tenant = updatedTenant;
        editedKeys.push('tenant');
      }
    }
    if (Array.isArray(payload.users)) {
      existingData.users = (payload.users as ServerUser[]).map((u) => sanitizeUserForClient({ ...u, tenantId }));
      editedKeys.push('users');
    }
    if (payload.storeSettings && typeof payload.storeSettings === 'object') {
      const incoming = (payload.storeSettings as Record<string, unknown>)[tenantId];
      if (incoming && typeof incoming === 'object') {
        existingData.storeSettings = incoming;
        editedKeys.push('storeSettings');
      }
    }

    const nowIso = new Date().toISOString();
    const prevMeta = (parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {}) as Record<string, unknown>;
    const nextRev = Number(prevMeta.revision || 1) + 1;

    // Record audit entry inside archive file itself
    const archiveLogs = Array.isArray(existingData.auditLogs)
      ? (existingData.auditLogs as Array<Record<string, unknown>>)
      : [];
    existingData.auditLogs = [
      {
        id: `aud_arc_${Date.now().toString(36)}`,
        tenantId,
        action: 'accounting.fiscal_archive_edited',
        module: 'accounting',
        targetId: meta.id,
        userId: caller.id,
        userName: caller.name,
        details: `تعديل داخل ملف السنة المغلقة (${meta.fiscalYearLabel}) — الحقول: ${editedKeys.join(', ') || 'تحديث'}`,
        createdAt: nowIso,
      },
      ...archiveLogs,
    ].slice(0, 500);

    try {
      writeArchiveAtomic(fullPath, {
        meta: {
          ...prevMeta,
          revision: nextRev,
          lastEditedAt: nowIso,
          lastEditedBy: caller.name || 'Super Admin',
        },
        data: existingData,
      });
    } catch {
      res.status(500).json({ success: false, message: 'تعذّر حفظ التعديل داخل ملف السنة المالية المغلقة.' });
      return;
    }

    // Update lightweight edit metadata on live archive index + audit trail only (does NOT touch live financial data!)
    const updatedArchives = list.map((a, i) =>
      i === metaIdx ? { ...a, lastEditedAt: nowIso, lastEditedByName: caller.name || 'Super Admin' } : a
    );
    db.tenants[tenantIdx] = {
      ...tenant,
      settings: {
        ...tenant.settings,
        fiscalArchives: updatedArchives,
      },
    };
    appendServerAuditLog(
      tenantId,
      'accounting.fiscal_archive_edited',
      'accounting',
      meta.id,
      caller.id,
      caller.name,
      undefined,
      `تعديل داخل ملف السنة المالية المغلقة (${meta.fiscalYearLabel}) [${editedKeys.join(', ') || 'تحديث'}] — لا يغيّر القيد الافتتاحي للسنة الحالية تلقائياً.`
    );
    saveStore();

    res.json({
      success: true,
      revision: nextRev,
      lastEditedAt: nowIso,
      warning: 'تم الحفظ داخل ملف السنة المغلقة فقط — لن يتعدل القيد الافتتاحي للسنة الحالية تلقائياً.',
    });
  });

  app.post('/api/v1/admin/fiscal-rollover', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;

    const body = req.body as {
      fiscalYearLabel?: string;
      closedUpToDate?: string;
      newYearStartDate?: string;
      openingVoucherNumber?: string;
      openingLines?: Array<{
        accountId: string;
        accountCode?: string;
        accountName: string;
        debit: number;
        credit: number;
        memo?: string;
      }>;
      customerEndingBalances?: Array<{ customerId: string; balance: number }>;
      supplierEndingBalances?: Array<{ supplierId: string; balance: number }>;
      totals?: {
        netSales: number;
        cogs: number;
        grossProfit: number;
        expenses: number;
        netProfit: number;
        totalAssets: number;
        totalLiabilities: number;
        totalEquity: number;
      };
    };

    const closedUpToDate = String(body?.closedUpToDate || '').trim().slice(0, 10);
    const newYearStartDate = String(body?.newYearStartDate || '').trim().slice(0, 10);
    const fiscalYearLabel = String(body?.fiscalYearLabel || '').trim() || closedUpToDate.slice(0, 4);
    const openingLines = Array.isArray(body?.openingLines) ? body.openingLines : [];

    if (!/^\d{4}-\d{2}-\d{2}$/.test(closedUpToDate) || !/^\d{4}-\d{2}-\d{2}$/.test(newYearStartDate)) {
      res.status(422).json({ success: false, message: 'يرجى تحديد تاريخ إغلاق وتاريخ بداية سنة جديدة صحيحين.' });
      return;
    }
    if (newYearStartDate <= closedUpToDate) {
      res.status(422).json({ success: false, message: 'تاريخ بداية السنة الجديدة يجب أن يكون بعد تاريخ الإغلاق.' });
      return;
    }

    const totalDebit = openingLines.reduce((s, l) => s + Number(l.debit || 0), 0);
    const totalCredit = openingLines.reduce((s, l) => s + Number(l.credit || 0), 0);
    if (openingLines.length >= 2 && Math.abs(totalDebit - totalCredit) > 0.05) {
      res.status(422).json({
        success: false,
        message: `قيد الافتتاح المرحّل غير متزن (فرق: ${Math.abs(totalDebit - totalCredit).toFixed(3)}).`,
      });
      return;
    }

    const tenantIdx = db.tenants.findIndex((t) => t.id === tenantId);
    if (tenantIdx < 0) {
      res.status(404).json({ success: false, message: 'المنشأة غير موجودة.' });
      return;
    }
    const tenant = db.tenants[tenantIdx];
    const archiveId = `fy_${Date.now().toString(36)}`;
    const fileName = safeArchiveName(`fiscal-archive-${tenant.slug || tenantId}-${fiscalYearLabel}-${archiveId}.json`);
    const fullArchivePath = resolveSafeArchivePath(fileName);
    if (!fullArchivePath) {
      res.status(500).json({ success: false, message: 'تعذّر إنشاء مسار ملف الأرشيف.' });
      return;
    }

    // 1. Persist COMPLETE standalone pre-rollover snapshot covering ALL tenant collections
    const tenantInstallmentPlans = (db.installmentPlans || []).filter((p) => p.tenantId === tenantId);
    const tenantPurchaseOrders = (db.purchaseOrders || []).filter((po) => po.tenantId === tenantId);
    const tenantStoreOrders = (db.storeOrders || []).filter((o) => o.tenantId === tenantId);
    const tenantBatches = (db.productBatches || []).filter((b) => b.tenantId === tenantId);
    const tenantSerials = (db.serialRecords || []).filter((sr) => sr.tenantId === tenantId);
    const tenantQuotations = (db.quotations || []).filter((q) => String(q.tenantId || '') === tenantId);
    const tenantLoyaltyTxs = (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') === tenantId);
    const tenantDriverSettlements = (db.driverSettlements || []).filter((ds) => ds.tenantId === tenantId);

    const preRolloverSnapshot = {
      meta: {
        archiveId,
        tenantId,
        fiscalYearLabel,
        closedUpToDate,
        newYearStartDate,
        archivedAt: new Date().toISOString(),
        archivedBy: caller?.name || 'النظام',
        revision: 1,
      },
      data: {
        tenant,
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
        suppliers: db.suppliers.filter((s) => s.tenantId === tenantId),
        roleTemplates: (db.roleTemplates || []).filter((rt) => !rt.tenantId || String(rt.tenantId) === tenantId || String(rt.tenantId) === 'global'),
        labelTemplates: (db.labelTemplates || []).filter((lt) => lt.tenantId === tenantId),
        shifts: db.shifts.filter((s) => s.tenantId === tenantId),
        invoices: db.invoices.filter((i) => i.tenantId === tenantId),
        installmentPlans: tenantInstallmentPlans,
        quotations: tenantQuotations,
        loyaltyTxs: tenantLoyaltyTxs,
        purchases: db.purchases.filter((p) => p.tenantId === tenantId),
        purchaseOrders: tenantPurchaseOrders,
        warehouseInvoices: db.warehouseInvoices.filter((w) => w.tenantId === tenantId),
        productBatches: tenantBatches,
        serialRecords: tenantSerials,
        expenses: db.expenses.filter((e) => e.tenantId === tenantId),
        accountingVouchers: db.accountingVouchers.filter((a) => a.tenantId === tenantId),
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
        storeOrders: tenantStoreOrders,
        driverSettlements: tenantDriverSettlements,
        printJobs: (db.printJobs || []).filter((pj) => pj.tenantId === tenantId),
        notifications: (db.notifications || []).filter((n) => n.tenantId === tenantId),
        auditLogs: (db.auditLogs || []).filter((al) => al.tenantId === tenantId),
      },
    };

    try {
      writeArchiveAtomic(fullArchivePath, preRolloverSnapshot);
    } catch {
      res.status(500).json({
        success: false,
        message: 'تعذّر حفظ ملف الأرشيف قبل التدوير على الخادم. تم إلغاء العملية حفاظاً على البيانات.',
      });
      return;
    }

    // 2. Determine open commitments carried forward vs closed records archived & cleared
    const keptInstallmentPlans = tenantInstallmentPlans.filter((p) => p.status === 'active');
    const keptPurchaseOrders = tenantPurchaseOrders.filter(
      (po) => po.status === 'ordered' || po.status === 'partially_received'
    );
    const keptStoreOrders = tenantStoreOrders.filter(
      (o) => o.status !== 'completed' && o.status !== 'cancelled'
    );
    const keptBatches = tenantBatches.filter((b) => Number(b.qty || 0) > 0);
    const keptSerials = tenantSerials.filter((sr) => sr.status === 'in_stock' || sr.status === 'warranty');

    // 3. Build comprehensive archive metadata
    const counts = {
      invoices: preRolloverSnapshot.data.invoices.length,
      shifts: preRolloverSnapshot.data.shifts.length,
      purchases: preRolloverSnapshot.data.purchases.length,
      expenses: preRolloverSnapshot.data.expenses.length,
      warehouseInvoices: preRolloverSnapshot.data.warehouseInvoices.length,
      vouchers: preRolloverSnapshot.data.accountingVouchers.length,
      quotations: tenantQuotations.length,
      loyaltyTxs: tenantLoyaltyTxs.length,
      driverSettlements: tenantDriverSettlements.length,
      installmentPlansArchived: tenantInstallmentPlans.length - keptInstallmentPlans.length,
      installmentPlansCarried: keptInstallmentPlans.length,
      purchaseOrdersArchived: tenantPurchaseOrders.length - keptPurchaseOrders.length,
      purchaseOrdersCarried: keptPurchaseOrders.length,
      storeOrdersArchived: tenantStoreOrders.length - keptStoreOrders.length,
      storeOrdersCarried: keptStoreOrders.length,
      batchesArchived: tenantBatches.length - keptBatches.length,
      batchesCarried: keptBatches.length,
      serialsArchived: tenantSerials.length - keptSerials.length,
      serialsCarried: keptSerials.length,
      productsCount: preRolloverSnapshot.data.products.length,
      warehousesCount: preRolloverSnapshot.data.warehouses.length,
      customersCount: preRolloverSnapshot.data.customers.length,
      suppliersCount: preRolloverSnapshot.data.suppliers.length,
    };

    const openingVoucherNumber =
      String(body?.openingVoucherNumber || '').trim() || `OPN-${newYearStartDate.slice(2, 4)}${newYearStartDate.slice(5, 7)}-0001`;
    const mainBranchId = db.branches.find((b) => b.tenantId === tenantId)?.id || '';

    const archiveMeta = {
      id: archiveId,
      tenantId,
      fiscalYearLabel,
      closedUpToDate,
      newYearStartDate,
      createdAt: new Date().toISOString(),
      createdByName: caller?.name || 'النظام',
      openingVoucherNumber,
      fileName,
      counts,
      totals: body?.totals || {
        netSales: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
        totalAssets: 0,
        totalLiabilities: 0,
        totalEquity: 0,
      },
    };

    // 4. Roll forward customer & supplier ending balances into their openingBalance field (fixed mode avoids double-counting old installments)
    const dec = tenant.settings.decimals || 3;
    if (Array.isArray(body?.customerEndingBalances)) {
      const cusBalMap = new Map(body.customerEndingBalances.map((r) => [r.customerId, Number(r.balance || 0)]));
      db.customers = db.customers.map((c) => {
        if (c.tenantId !== tenantId || !cusBalMap.has(c.id)) return c;
        const nextBal = Math.max(0, Number(cusBalMap.get(c.id)!.toFixed(dec)));
        return {
          ...c,
          openingBalance: nextBal,
          openingBalanceMode: 'fixed' as const,
          openingBalanceInstallments: [],
        };
      });
    }
    if (Array.isArray(body?.supplierEndingBalances)) {
      const supBalMap = new Map(body.supplierEndingBalances.map((r) => [r.supplierId, Number(r.balance || 0)]));
      db.suppliers = db.suppliers.map((s) => {
        if (s.tenantId !== tenantId || !supBalMap.has(s.id)) return s;
        const nextBal = Math.max(0, Number(supBalMap.get(s.id)!.toFixed(dec)));
        return {
          ...s,
          openingBalance: nextBal,
          openingBalanceMode: 'fixed' as const,
          openingBalanceInstallments: [],
        };
      });
    }

    // 5. Clear closed-year operational history while preserving open commitments & master data + ending warehouse stock
    db.invoices = db.invoices.filter((i) => i.tenantId !== tenantId);
    db.shifts = db.shifts.filter((s) => s.tenantId !== tenantId);
    db.expenses = db.expenses.filter((e) => e.tenantId !== tenantId);
    db.purchases = db.purchases.filter((p) => p.tenantId !== tenantId);
    db.warehouseInvoices = db.warehouseInvoices.filter((w) => w.tenantId !== tenantId);
    db.accountingVouchers = db.accountingVouchers.filter((a) => a.tenantId !== tenantId);
    db.quotations = (db.quotations || []).filter((q) => String(q.tenantId || '') !== tenantId);
    db.loyaltyTxs = (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') !== tenantId);
    db.driverSettlements = (db.driverSettlements || []).filter((ds) => ds.tenantId !== tenantId);
    db.installmentPlans = [
      ...(db.installmentPlans || []).filter((p) => p.tenantId !== tenantId),
      ...keptInstallmentPlans,
    ];
    db.purchaseOrders = [
      ...(db.purchaseOrders || []).filter((po) => po.tenantId !== tenantId),
      ...keptPurchaseOrders,
    ];
    db.storeOrders = [
      ...(db.storeOrders || []).filter((o) => o.tenantId !== tenantId),
      ...keptStoreOrders,
    ];
    db.productBatches = [
      ...(db.productBatches || []).filter((b) => b.tenantId !== tenantId),
      ...keptBatches,
    ];
    db.serialRecords = [
      ...(db.serialRecords || []).filter((sr) => sr.tenantId !== tenantId),
      ...keptSerials,
    ];

    // 6. Insert balanced Opening Balance Voucher for new fiscal year
    if (openingLines.length >= 2 && totalDebit > 0) {
      const firstDebit = openingLines.find((l) => Number(l.debit || 0) > 0);
      const firstCredit = openingLines.find((l) => Number(l.credit || 0) > 0);
      const openingVoucher = {
        id: `acc_open_${Date.now().toString(36)}`,
        tenantId,
        branchId: mainBranchId,
        voucherNumber: openingVoucherNumber,
        type: 'opening' as const,
        channel: 'bank' as const,
        fromAccountId: firstCredit?.accountId,
        toAccountId: firstDebit?.accountId,
        fromAccount: firstCredit ? `${firstCredit.accountCode || ''} · ${firstCredit.accountName}` : 'أرصدة دائنة افتتاحية',
        toAccount: firstDebit ? `${firstDebit.accountCode || ''} · ${firstDebit.accountName}` : 'أرصدة مدينة افتتاحية',
        category: `سند قيد افتتاحي — تدوير السنة المالية ${fiscalYearLabel}`,
        partyType: 'other' as const,
        amount: Number(totalDebit.toFixed(dec)),
        notes: `ترحيل الأرصدة الختامية بعد إغلاق الفترة حتى ${closedUpToDate} (مرجع الأرشيف: ${fileName})`,
        createdAt: `${newYearStartDate}T00:05:00.000Z`,
        status: 'posted' as const,
        lines: openingLines.map((l) => ({
          accountId: l.accountId,
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: Number(l.debit || 0),
          credit: Number(l.credit || 0),
          memo: l.memo,
        })),
        userId: caller?.id || 'system',
        userName: caller?.name || 'النظام المحاسبي',
      };
      db.accountingVouchers.push(openingVoucher as never);
    }

    // 7. Lock closed year & record archive metadata on tenant settings
    const prevArchives = Array.isArray(tenant.settings?.fiscalArchives) ? tenant.settings.fiscalArchives! : [];
    const updatedTenant = {
      ...tenant,
      settings: {
        ...tenant.settings,
        accountingPeriodLockDate: closedUpToDate,
        fiscalArchives: [archiveMeta, ...prevArchives],
      },
    };
    db.tenants[tenantIdx] = updatedTenant;
    bumpTenantRevision(tenantId);

    appendServerAuditLog(
      tenantId,
      'accounting.fiscal_rollover',
      'accounting',
      archiveId,
      caller?.id || 'system',
      caller?.name || 'النظام',
      undefined,
      `إقفال وتدوير السنة المالية (${fiscalYearLabel}) حتى ${closedUpToDate} وحفظ الأرشيف الشامل (${fileName}) — ترحيل ${keptInstallmentPlans.length} خطة تقسيط نشطة و${keptPurchaseOrders.length} أمر شراء مفتوح و${keptStoreOrders.length} طلب متجر مفتوح و${keptBatches.length} تشغيلة و${keptSerials.length} رقم تسلسلي.`
    );
    saveStore();

    res.json({
      success: true,
      archive: archiveMeta,
      snapshot: preRolloverSnapshot,
      openingVoucherNumber,
      message: `تم إقفال السنة المالية (${fiscalYearLabel}) وحفظ الأرشيف الشامل وإنشاء سند القيد الافتتاحي للسنة الجديدة بنجاح.`,
    });
  });

  // Selective Data Reset — Super Admin ONLY (with server-verified credential, automatic backup, and dependency closure)
  app.post('/api/v1/admin/selective-reset', pinRateLimiter, rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin']);
    if (!caller) return;

    const activeSess = db.activeSessions[caller.id];
    if (activeSess?.fiscalArchiveId) {
      res.status(409).json({
        success: false,
        code: 'CLOSED_ARCHIVE_ISOLATION',
        message: 'لا يمكن تشغيل الحذف المحدد من داخل سنة مالية مغلقة.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      modules?: unknown;
      zeroProductStock?: boolean;
      zeroPartyOpeningBalances?: boolean;
      confirmPhrase?: string;
      credential?: string;
    };

    const normalizedPhrase = String(body.confirmPhrase || '')
      .trim()
      .replace(/\s+/g, ' ');
    if (normalizedPhrase !== 'حذف محدد') {
      res.status(422).json({
        success: false,
        code: 'CONFIRM_REQUIRED',
        message: 'يرجى كتابة عبارة التأكيد (حذف محدد) بشكل صحيح.',
      });
      return;
    }

    const rawCredential = typeof body.credential === 'string' ? body.credential : '';
    const fullCaller = db.users.find((u) => u.id === caller.id && u.tenantId === tenantId);
    if (!rawCredential || !fullCaller || !verifyUserPin(rawCredential, fullCaller)) {
      res.status(401).json({
        success: false,
        code: 'INVALID_CREDENTIAL',
        message: 'كلمة المرور أو رمز PIN للسوبر أدمن غير صحيح.',
      });
      return;
    }

    const CASCADE_MAP: Record<string, string[]> = {
      invoices_shifts: ['installments', 'loyalty_txs'],
      installments: [],
      quotations: [],
      purchases: [],
      purchase_orders: [],
      warehouse_movements: [],
      batches_serials: [],
      expenses: [],
      accounting_vouchers: [],
      loyalty_txs: [],
      storefront_orders: [],
      storefront_catalog: [],
      products_catalog: [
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
      customers: ['invoices_shifts', 'installments', 'quotations', 'loyalty_txs'],
      suppliers: ['purchases', 'purchase_orders'],
      notifications_audit: [],
      fiscal_archives: [],
    };

    const requested = Array.isArray(body.modules)
      ? body.modules.filter((m): m is string => typeof m === 'string' && Object.prototype.hasOwnProperty.call(CASCADE_MAP, m))
      : [];

    const resolvedSet = new Set<string>();
    const queue = [...requested];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (resolvedSet.has(curr)) continue;
      resolvedSet.add(curr);
      for (const dep of CASCADE_MAP[curr] || []) {
        if (!resolvedSet.has(dep)) queue.push(dep);
      }
    }

    const doZeroStock = Boolean(body.zeroProductStock) && !resolvedSet.has('products_catalog');
    const doZeroBalances = Boolean(body.zeroPartyOpeningBalances);

    if (resolvedSet.size === 0 && !doZeroStock && !doZeroBalances) {
      res.status(422).json({
        success: false,
        message: 'يرجى تحديد قسم واحد على الأقل أو خيار تصفير الأرصدة.',
      });
      return;
    }

    const tenantIdx = db.tenants.findIndex((t) => t.id === tenantId);
    const tenant = tenantIdx >= 0 ? db.tenants[tenantIdx] : undefined;
    if (!tenant) {
      res.status(404).json({ success: false, message: 'لم يتم العثور على بيانات الشركة.' });
      return;
    }

    // 1. Always create a full safety backup BEFORE deleting anything
    const backupsDir = path.resolve(DATA_DIR, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeTid = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const backupFileName = `pre-selective-reset_${safeTid}_${stamp}.json`;
    const backupPath = path.resolve(backupsDir, backupFileName);
    if (!backupPath.startsWith(backupsDir + path.sep)) {
      res.status(500).json({ success: false, message: 'تعذر إنشاء مسار النسخة الاحتياطية.' });
      return;
    }

    const backupPayload = {
      meta: {
        type: 'pre_selective_reset',
        tenantId,
        createdAt: new Date().toISOString(),
        createdBy: caller.name,
        modules: Array.from(resolvedSet),
        zeroProductStock: doZeroStock,
        zeroPartyOpeningBalances: doZeroBalances,
      },
      data: {
        tenant,
        branches: db.branches.filter((b) => b.tenantId === tenantId),
        warehouses: (db.warehouses || []).filter((w) => w.tenantId === tenantId),
        categories: db.categories.filter((c) => c.tenantId === tenantId),
        units: db.units.filter((u) => u.tenantId === tenantId),
        products: db.products.filter((p) => p.tenantId === tenantId),
        customers: db.customers.filter((c) => c.tenantId === tenantId),
        suppliers: db.suppliers.filter((s) => s.tenantId === tenantId),
        invoices: db.invoices.filter((i) => i.tenantId === tenantId),
        shifts: db.shifts.filter((s) => s.tenantId === tenantId),
        purchases: db.purchases.filter((p) => p.tenantId === tenantId),
        purchaseOrders: (db.purchaseOrders || []).filter((po) => po.tenantId === tenantId),
        warehouseInvoices: db.warehouseInvoices.filter((w) => w.tenantId === tenantId),
        productBatches: (db.productBatches || []).filter((b) => b.tenantId === tenantId),
        serialRecords: (db.serialRecords || []).filter((s) => s.tenantId === tenantId),
        expenses: db.expenses.filter((e) => e.tenantId === tenantId),
        accountingVouchers: db.accountingVouchers.filter((v) => v.tenantId === tenantId),
        installmentPlans: (db.installmentPlans || []).filter((p) => p.tenantId === tenantId),
        quotations: (db.quotations || []).filter((q) => q.tenantId === tenantId),
        loyaltyTxs: (db.loyaltyTxs || []).filter((l) => l.tenantId === tenantId),
        storeOrders: (db.storeOrders || []).filter((o) => o.tenantId === tenantId),
        storeCustomers: (db.storeCustomers || []).filter((c) => c.tenantId === tenantId),
        driverSettlements: (db.driverSettlements || []).filter((d) => d.tenantId === tenantId),
        storeOffers: (db.storeOffers || []).filter((o) => o.tenantId === tenantId),
        storeCoupons: (db.storeCoupons || []).filter((c) => c.tenantId === tenantId),
        storeSlides: (db.storeSlides || []).filter((s) => s.tenantId === tenantId),
        notifications: db.notifications.filter((n) => n.tenantId === tenantId),
        auditLogs: db.auditLogs.filter((a) => a.tenantId === tenantId),
      },
    };
    const tmpBackup = `${backupPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpBackup, JSON.stringify(backupPayload, null, 2), 'utf-8');
    fs.renameSync(tmpBackup, backupPath);

    // 2. Execute selective tenant-scoped deletions
    if (resolvedSet.has('invoices_shifts')) {
      const removedInvIds = new Set(db.invoices.filter((i) => i.tenantId === tenantId).map((i) => i.id));
      db.invoices = db.invoices.filter((i) => i.tenantId !== tenantId);
      db.shifts = db.shifts.filter((s) => s.tenantId !== tenantId);
      for (const key of Object.keys(db.processedIdempotencyKeys || {})) {
        const entry = db.processedIdempotencyKeys[key];
        if (entry && removedInvIds.has(entry.invoiceId)) {
          delete db.processedIdempotencyKeys[key];
        }
      }
    }
    if (resolvedSet.has('installments')) {
      db.installmentPlans = (db.installmentPlans || []).filter((p) => p.tenantId !== tenantId);
    }
    if (resolvedSet.has('quotations')) {
      db.quotations = (db.quotations || []).filter((q) => q.tenantId !== tenantId);
    }
    if (resolvedSet.has('purchases')) {
      db.purchases = db.purchases.filter((p) => p.tenantId !== tenantId);
    }
    if (resolvedSet.has('purchase_orders')) {
      db.purchaseOrders = (db.purchaseOrders || []).filter((po) => po.tenantId !== tenantId);
    }
    if (resolvedSet.has('warehouse_movements')) {
      db.warehouseInvoices = db.warehouseInvoices.filter((w) => w.tenantId !== tenantId);
    }
    if (resolvedSet.has('batches_serials')) {
      db.productBatches = (db.productBatches || []).filter((b) => b.tenantId !== tenantId);
      db.serialRecords = (db.serialRecords || []).filter((s) => s.tenantId !== tenantId);
    }
    if (resolvedSet.has('expenses')) {
      db.expenses = db.expenses.filter((e) => e.tenantId !== tenantId);
    }
    if (resolvedSet.has('accounting_vouchers')) {
      db.accountingVouchers = db.accountingVouchers.filter((v) => v.tenantId !== tenantId);
    }
    if (resolvedSet.has('loyalty_txs')) {
      db.loyaltyTxs = (db.loyaltyTxs || []).filter((l) => l.tenantId !== tenantId);
      if (!resolvedSet.has('customers')) {
        db.customers = db.customers.map((c) =>
          c.tenantId === tenantId ? { ...c, loyaltyPoints: 0 } : c
        );
      }
    }
    if (resolvedSet.has('storefront_orders')) {
      db.storeOrders = (db.storeOrders || []).filter((o) => o.tenantId !== tenantId);
      db.storeCustomers = (db.storeCustomers || []).filter((c) => c.tenantId !== tenantId);
      db.driverSettlements = (db.driverSettlements || []).filter((d) => d.tenantId !== tenantId);
    }
    if (resolvedSet.has('storefront_catalog')) {
      db.storeOffers = (db.storeOffers || []).filter((o) => o.tenantId !== tenantId);
      db.storeCoupons = (db.storeCoupons || []).filter((c) => c.tenantId !== tenantId);
      db.storeSlides = (db.storeSlides || []).filter((s) => s.tenantId !== tenantId);
    }
    if (resolvedSet.has('products_catalog')) {
      db.products = db.products.filter((p) => p.tenantId !== tenantId);
      db.categories = db.categories.filter((c) => c.tenantId !== tenantId);
      db.units = db.units.filter((u) => u.tenantId !== tenantId);
      // Clear favorite variant shortcuts on tenant settings
      if (db.tenants[tenantIdx].settings?.posFavoriteVariantIdsByBranch) {
        db.tenants[tenantIdx] = {
          ...db.tenants[tenantIdx],
          settings: {
            ...db.tenants[tenantIdx].settings,
            posFavoriteVariantIdsByBranch: {},
          },
        };
      }
    } else if (doZeroStock) {
      db.products = db.products.map((p) => {
        if (p.tenantId !== tenantId) return p;
        return {
          ...p,
          variants: (p.variants || []).map((v) => ({
            ...v,
            stockByBranch: Object.fromEntries(Object.keys(v.stockByBranch || {}).map((k) => [k, 0])),
            stockByWarehouse: Object.fromEntries(Object.keys(v.stockByWarehouse || {}).map((k) => [k, 0])),
          })),
        };
      });
    }

    if (resolvedSet.has('customers')) {
      db.customers = db.customers.filter((c) => c.tenantId !== tenantId);
    } else if (doZeroBalances) {
      db.customers = db.customers.map((c) =>
        c.tenantId === tenantId
          ? {
              ...c,
              openingBalance: 0,
              openingBalanceMode: 'fixed',
              openingBalanceInstallments: [],
            }
          : c
      );
    }

    if (resolvedSet.has('suppliers')) {
      db.suppliers = db.suppliers.filter((s) => s.tenantId !== tenantId);
    } else if (doZeroBalances) {
      db.suppliers = db.suppliers.map((s) =>
        s.tenantId === tenantId
          ? {
              ...s,
              openingBalance: 0,
              openingBalanceMode: 'fixed',
              openingBalanceInstallments: [],
            }
          : s
      );
    }

    // Repair dangling party references in retained accounting vouchers
    if (resolvedSet.has('customers') || resolvedSet.has('suppliers')) {
      db.accountingVouchers = db.accountingVouchers.map((v) => {
        if (v.tenantId !== tenantId) return v;
        if (resolvedSet.has('customers') && v.partyType === 'customer') {
          return { ...v, partyId: undefined };
        }
        if (resolvedSet.has('suppliers') && v.partyType === 'supplier') {
          return { ...v, partyId: undefined };
        }
        return v;
      });
    }

    if (resolvedSet.has('fiscal_archives')) {
      const archiveList = Array.isArray(db.tenants[tenantIdx].settings?.fiscalArchives)
        ? db.tenants[tenantIdx].settings.fiscalArchives!
        : [];
      for (const arc of archiveList) {
        const arcPath = resolveSafeArchivePath(arc.fileName);
        if (arcPath && fs.existsSync(arcPath)) {
          try {
            fs.unlinkSync(arcPath);
          } catch {
            // ignore unlink errors
          }
        }
      }
      db.tenants[tenantIdx] = {
        ...db.tenants[tenantIdx],
        settings: {
          ...db.tenants[tenantIdx].settings,
          fiscalArchives: [],
          accountingPeriodLockDate: undefined,
        },
      };
    }

    if (resolvedSet.has('notifications_audit')) {
      db.notifications = db.notifications.filter((n) => n.tenantId !== tenantId);
      db.auditLogs = db.auditLogs.filter((a) => a.tenantId !== tenantId);
    }

    bumpTenantRevision(tenantId);
    appendServerAuditLog(
      tenantId,
      'admin.selective_reset',
      'settings',
      tenantId,
      caller.id,
      caller.name,
      undefined,
      `تنفيذ حذف محدد للأقسام (${Array.from(resolvedSet).join(', ') || 'تصفير أرصدة فقط'})${doZeroStock ? ' + تصفير المخزون' : ''}${doZeroBalances ? ' + تصفير الأرصدة الافتتاحية' : ''} — نسخة الأمان: ${backupFileName}`
    );
    saveStore();

    res.json({
      success: true,
      backupFileName,
      clearedModules: Array.from(resolvedSet),
      zeroProductStock: doZeroStock,
      zeroPartyOpeningBalances: doZeroBalances,
      message: 'تم تنفيذ الحذف المحدد وحفظ نسخة احتياطية آمنة على الخادم بنجاح.',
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
      purchaseOrders: Array.isArray(d.purchaseOrders) ? d.purchaseOrders.length : 0,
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

  app.post('/api/v1/admin/backup/restore', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin']);
    if (!caller) return;

    const body = req.body as {
      meta?: { checksum?: string; tenantId?: string; fileName?: string };
      data?: Record<string, unknown>;
      force?: boolean;
    };
    if (!body || !body.data || typeof body.data !== 'object') {
      res.status(422).json({ success: false, message: 'صيغة ملف الاستعادة غير صالحة.' });
      return;
    }

    if (body.meta?.checksum && !body.force) {
      const computed = crypto.createHash('sha256').update(JSON.stringify(body.data)).digest('hex');
      if (computed !== body.meta.checksum) {
        res.status(422).json({
          success: false,
          checksumMismatch: true,
          message: 'بصمة التحقق SHA-256 للنسخة غير مطابقة. تأكد من سلامة الملف قبل الاستعادة.',
        });
        return;
      }
    }

    const d = body.data as Record<string, unknown>;
    const mergeByTenant = <T extends { tenantId: string }>(existing: T[], incoming?: unknown): T[] => {
      if (!Array.isArray(incoming)) return existing;
      return [
        ...existing.filter((x) => x.tenantId !== tenantId),
        ...(incoming as T[]).map((x) => ({ ...x, tenantId })),
      ];
    };

    if (d.tenant && typeof d.tenant === 'object') {
      const incomingTenant = d.tenant as PersistedStore['tenants'][number];
      if (incomingTenant.settings) {
        db.tenants = db.tenants.map((t) =>
          t.id === tenantId
            ? {
                ...incomingTenant,
                id: tenantId,
                settings: {
                  ...t.settings,
                  ...incomingTenant.settings,
                },
              }
            : t
        );
      }
    }

    if (Array.isArray(d.branches)) db.branches = mergeByTenant(db.branches, d.branches);
    if (Array.isArray(d.warehouses)) db.warehouses = mergeByTenant(db.warehouses || [], d.warehouses);
    if (Array.isArray(d.categories)) db.categories = mergeByTenant(db.categories, d.categories);
    if (Array.isArray(d.units)) db.units = mergeByTenant(db.units, d.units);
    if (Array.isArray(d.products)) db.products = mergeByTenant(db.products, d.products);
    if (Array.isArray(d.paymentMethods)) db.paymentMethods = mergeByTenant(db.paymentMethods, d.paymentMethods);
    if (Array.isArray(d.salesReps)) db.salesReps = mergeByTenant(db.salesReps || [], d.salesReps);
    if (Array.isArray(d.salesRepCommissionSchemes)) {
      db.salesRepCommissionSchemes = mergeByTenant(db.salesRepCommissionSchemes || [], d.salesRepCommissionSchemes);
    }
    if (Array.isArray(d.customers)) db.customers = mergeByTenant(db.customers, d.customers);
    if (Array.isArray(d.shifts)) db.shifts = mergeByTenant(db.shifts, d.shifts);
    if (Array.isArray(d.invoices)) db.invoices = mergeByTenant(db.invoices, d.invoices);
    if (Array.isArray(d.installmentPlans)) {
      db.installmentPlans = mergeByTenant(db.installmentPlans || [], d.installmentPlans);
    }
    if (Array.isArray(d.quotations)) {
      db.quotations = [
        ...(db.quotations || []).filter((q) => String(q.tenantId || '') !== tenantId),
        ...(d.quotations as Array<Record<string, unknown>>).map((q) => ({ ...q, tenantId })),
      ];
    }
    if (Array.isArray(d.loyaltyTxs)) {
      db.loyaltyTxs = [
        ...(db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') !== tenantId),
        ...(d.loyaltyTxs as Array<Record<string, unknown>>).map((tx) => ({ ...tx, tenantId })),
      ];
    }
    if (Array.isArray(d.roleTemplates)) {
      db.roleTemplates = (d.roleTemplates as Array<Record<string, unknown>>).map((rt) => ({
        ...rt,
        tenantId: rt.tenantId || tenantId,
      }));
    }
    if (Array.isArray(d.suppliers)) db.suppliers = mergeByTenant(db.suppliers, d.suppliers);
    if (Array.isArray(d.purchases)) db.purchases = mergeByTenant(db.purchases, d.purchases);
    if (Array.isArray(d.purchaseOrders)) {
      db.purchaseOrders = mergeByTenant(db.purchaseOrders || [], d.purchaseOrders);
    }
    if (Array.isArray(d.warehouseInvoices)) {
      db.warehouseInvoices = mergeByTenant(db.warehouseInvoices, d.warehouseInvoices);
    }
    if (Array.isArray(d.productBatches)) {
      db.productBatches = mergeByTenant(db.productBatches || [], d.productBatches);
    }
    if (Array.isArray(d.serialRecords)) {
      db.serialRecords = mergeByTenant(db.serialRecords || [], d.serialRecords);
    }
    if (Array.isArray(d.expenses)) db.expenses = mergeByTenant(db.expenses, d.expenses);
    if (Array.isArray(d.accountingVouchers)) {
      db.accountingVouchers = mergeByTenant(db.accountingVouchers, d.accountingVouchers);
    }
    if (Array.isArray(d.labelTemplates)) db.labelTemplates = mergeByTenant(db.labelTemplates, d.labelTemplates);
    if (Array.isArray(d.printJobs)) db.printJobs = mergeByTenant(db.printJobs, d.printJobs);
    if (Array.isArray(d.pushRules)) {
      type RuleRow = NonNullable<typeof db.pushRules>[number];
      const otherTenantRules = (db.pushRules || []).filter((r) => {
        const rTid = (r as { tenantId?: string }).tenantId;
        return Boolean(rTid && String(rTid) !== tenantId);
      });
      const incomingRules = (d.pushRules as RuleRow[]).filter((r) => {
        if (!r || typeof r !== 'object' || typeof r.event !== 'string' || !r.event) return false;
        const rTid = (r as { tenantId?: string }).tenantId;
        return !rTid || String(rTid) === tenantId;
      });
      db.pushRules = [...otherTenantRules, ...incomingRules];
    }
    if (Array.isArray(d.notifications)) db.notifications = mergeByTenant(db.notifications, d.notifications);
    if (Array.isArray(d.apiKeys)) {
      const existingKeyMap = new Map(
        (db.apiKeys || []).filter((k) => k.tenantId === tenantId).map((k) => [k.id, k])
      );
      const mergedKeys = (d.apiKeys as ApiKeyRecord[]).map((k) => {
        const existing = existingKeyMap.get(k.id);
        return {
          ...k,
          tenantId,
          keyHash: k.keyHash || existing?.keyHash,
        };
      });
      db.apiKeys = [...(db.apiKeys || []).filter((k) => k.tenantId !== tenantId), ...mergedKeys];
    }
    if (Array.isArray(d.webhooks)) db.webhooks = mergeByTenant(db.webhooks, d.webhooks);
    if (Array.isArray(d.p6Webhooks)) {
      const existingWhMap = new Map(
        (db.p6Webhooks || []).filter((w) => w.tenantId === tenantId).map((w) => [w.id, w])
      );
      const mergedWh = (d.p6Webhooks as WebhookConfigEntity[]).map((w) => {
        const existing = existingWhMap.get(w.id);
        return {
          ...w,
          tenantId,
          secretEncrypted: w.secretEncrypted || existing?.secretEncrypted || '',
        };
      });
      db.p6Webhooks = [...(db.p6Webhooks || []).filter((w) => w.tenantId !== tenantId), ...mergedWh];
    }
    if (Array.isArray(d.auditLogs)) db.auditLogs = mergeByTenant(db.auditLogs || [], d.auditLogs);
    if (Array.isArray(d.conflicts)) db.conflicts = mergeByTenant(db.conflicts || [], d.conflicts);
    if (Array.isArray(d.storeSlides)) db.storeSlides = mergeByTenant(db.storeSlides || [], d.storeSlides);
    if (Array.isArray(d.storeOffers)) db.storeOffers = mergeByTenant(db.storeOffers || [], d.storeOffers);
    if (Array.isArray(d.storeCoupons)) db.storeCoupons = mergeByTenant(db.storeCoupons || [], d.storeCoupons);
    if (Array.isArray(d.storeDeliveryZones)) {
      db.storeDeliveryZones = mergeByTenant(db.storeDeliveryZones || [], d.storeDeliveryZones);
    }
    if (Array.isArray(d.storeDrivers)) db.storeDrivers = mergeByTenant(db.storeDrivers || [], d.storeDrivers);
    if (Array.isArray(d.driverSettlements)) {
      db.driverSettlements = mergeByTenant(db.driverSettlements || [], d.driverSettlements);
    }
    if (Array.isArray(d.storeCustomers)) {
      type CustomerRow = NonNullable<typeof db.storeCustomers>[number];
      const existingCustomersMap = new Map(
        (db.storeCustomers || []).filter((c) => c.tenantId === tenantId).map((c) => [c.id, c])
      );
      const restoredCustomers: CustomerRow[] = (d.storeCustomers as CustomerRow[])
        .filter((c) => c && typeof c === 'object' && typeof c.id === 'string' && c.id.length > 0)
        .map((c) => {
          const existing = existingCustomersMap.get(c.id);
          const incomingHash =
            typeof (c as { passwordHash?: unknown }).passwordHash === 'string' &&
            String((c as { passwordHash?: unknown }).passwordHash).trim()
              ? String((c as { passwordHash?: unknown }).passwordHash)
              : undefined;
          return {
            ...(existing || {}),
            ...c,
            tenantId,
            savedAddresses: Array.isArray(c.savedAddresses)
              ? c.savedAddresses
              : existing?.savedAddresses || [],
            passwordHash: incomingHash ?? existing?.passwordHash ?? '',
          };
        });
      db.storeCustomers = [
        ...(db.storeCustomers || []).filter((c) => c.tenantId !== tenantId),
        ...restoredCustomers,
      ];
    }
    if (Array.isArray(d.storeOrders)) db.storeOrders = mergeByTenant(db.storeOrders || [], d.storeOrders);
    if (
      d.processedIdempotencyKeys &&
      typeof d.processedIdempotencyKeys === 'object' &&
      !Array.isArray(d.processedIdempotencyKeys)
    ) {
      db.processedIdempotencyKeys = db.processedIdempotencyKeys || {};
      for (const [k, v] of Object.entries(d.processedIdempotencyKeys as Record<string, unknown>)) {
        if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const entry = v as { invoiceId?: unknown; createdAt?: unknown };
          if (typeof entry.invoiceId === 'string' && entry.invoiceId.trim()) {
            db.processedIdempotencyKeys[k] = {
              invoiceId: entry.invoiceId,
              createdAt:
                typeof entry.createdAt === 'string' && entry.createdAt
                  ? entry.createdAt
                  : new Date().toISOString(),
            };
          }
        }
      }
    }
    if (d.storeSettings && typeof d.storeSettings === 'object' && !Array.isArray(d.storeSettings)) {
      db.storeSettings = {
        ...(db.storeSettings || {}),
        [tenantId]: {
          ...DEFAULT_STORE_SETTINGS,
          ...(d.storeSettings as Record<string, unknown>),
        },
      };
    }
    if (d.invoiceNumberSequences && typeof d.invoiceNumberSequences === 'object' && !Array.isArray(d.invoiceNumberSequences)) {
      db.invoiceNumberSequences = db.invoiceNumberSequences || {};
      const cleanMap: Record<string, { lastNumber: string; updatedAt: string }> = {};
      for (const [k, v] of Object.entries(d.invoiceNumberSequences as Record<string, unknown>)) {
        if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const rec = v as { lastNumber?: unknown; updatedAt?: unknown };
          if (typeof rec.lastNumber === 'string' && /^\d+$/.test(rec.lastNumber)) {
            cleanMap[k] = {
              lastNumber: rec.lastNumber,
              updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
            };
          }
        }
      }
      db.invoiceNumberSequences[tenantId] = cleanMap;
    }

    // Safely preserve existing PIN & password hashes & ensure active admin caller never locks themselves out
    if (Array.isArray(d.users)) {
      const existingUsersMap = new Map(db.users.filter((u) => u.tenantId === tenantId).map((u) => [u.id, u]));
      const restoredUsers: ServerUser[] = (d.users as ServerUser[]).map((u) =>
        mergeServerUserCredentials(u, existingUsersMap.get(u.id), tenantId)
      );
      if (!restoredUsers.some((u) => u.id === caller.id)) {
        const callerFull = existingUsersMap.get(caller.id);
        if (callerFull) restoredUsers.unshift(callerFull);
      }
      db.users = [...db.users.filter((u) => u.tenantId !== tenantId), ...restoredUsers];
    }

    const nextRev = bumpTenantRevision(tenantId);
    const restoredFileName = String(body.meta?.fileName || 'uploaded-backup.json').replace(/[/\\]/g, '_').slice(0, 120);
    const restoredAtIso = new Date().toISOString();
    appendServerAuditLog(
      tenantId,
      'backup.restore',
      'backup',
      restoredFileName,
      caller.id,
      caller.name,
      undefined,
      `استعادة نسخة احتياطية كاملة — الملف: ${restoredFileName} | بواسطة: ${caller.name} (${caller.id}) | الوقت: ${restoredAtIso} (${db.products.filter((p) => p.tenantId === tenantId).length} منتج، ${db.invoices.filter((i) => i.tenantId === tenantId).length} فاتورة)`
    );
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      keys: ['backup.restore'],
      actorId: caller.id,
    });

    res.json({
      success: true,
      revision: nextRev,
      message: 'تمت استعادة النسخة الاحتياطية على الخادم وقاعدة البيانات بنجاح.',
      counts: {
        products: db.products.filter((p) => p.tenantId === tenantId).length,
        customers: db.customers.filter((c) => c.tenantId === tenantId).length,
        invoices: db.invoices.filter((i) => i.tenantId === tenantId).length,
        shifts: db.shifts.filter((s) => s.tenantId === tenantId).length,
        purchaseOrders: (db.purchaseOrders || []).filter((po) => po.tenantId === tenantId).length,
      },
    });
  });

  // =========================================================================
  // P8-6: SERVER-SIDE SCHEDULED BACKUPS + SHA-256 SIDECAR + PRUNING
  // =========================================================================
  const getSafeBackupDir = () => {
    const dir = path.resolve(DATA_DIR, 'backups');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  };

  const resolveSafeBackupFilePath = (rawName: string): { ok: true; backupsDir: string; fileName: string; fullPath: string } | { ok: false } => {
    const fileName = String(rawName || '').trim();
    if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..') || !fileName.endsWith('.json')) {
      return { ok: false };
    }
    const backupsDir = path.resolve(DATA_DIR, 'backups');
    const fullPath = path.resolve(backupsDir, fileName);
    if (!fullPath.startsWith(backupsDir + path.sep)) {
      return { ok: false };
    }
    return { ok: true, backupsDir, fileName, fullPath };
  };

  const pruneScheduledBackups = (backupsDir: string) => {
    if (!fs.existsSync(backupsDir)) return { deleted: 0 };
    const entries = fs
      .readdirSync(backupsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.startsWith('scheduled-') && e.name.endsWith('.json'));

    const buckets: Record<'daily' | 'weekly' | 'manual', Array<{ name: string; mtimeMs: number }>> = {
      daily: [],
      weekly: [],
      manual: [],
    };
    for (const e of entries) {
      const fullPath = path.join(backupsDir, e.name);
      try {
        const stat = fs.statSync(fullPath);
        let mode: 'daily' | 'weekly' | 'manual' = 'daily';
        try {
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as { meta?: { scheduleMode?: string } };
          const sm = parsed.meta?.scheduleMode;
          if (sm === 'weekly' || sm === 'manual' || sm === 'daily') mode = sm;
        } catch {
          // keep default bucket
        }
        buckets[mode].push({ name: e.name, mtimeMs: stat.mtimeMs });
      } catch {
        // skip unreadable file
      }
    }

    const limits: Record<'daily' | 'weekly' | 'manual', number> = {
      daily: 30,
      weekly: 8,
      manual: 30,
    };
    let deleted = 0;
    (Object.keys(buckets) as Array<'daily' | 'weekly' | 'manual'>).forEach((mode) => {
      const sorted = buckets[mode].sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const stale of sorted.slice(limits[mode])) {
        const p = path.join(backupsDir, stale.name);
        try {
          fs.unlinkSync(p);
          deleted += 1;
        } catch {
          // ignore
        }
        const shaPath = `${p}.sha256`;
        if (fs.existsSync(shaPath)) {
          try {
            fs.unlinkSync(shaPath);
          } catch {
            // ignore
          }
        }
      }
    });
    return { deleted };
  };

  const runScheduledBackup = (
    tenantId: string,
    mode: 'daily' | 'weekly' | 'manual',
    actor?: { id: string; name: string }
  ) => {
    const backupsDir = getSafeBackupDir();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
    let fileName = `scheduled-${stamp}.json`;
    let fullPath = path.join(backupsDir, fileName);
    let seq = 1;
    while (fs.existsSync(fullPath)) {
      fileName = `scheduled-${stamp}-${pad(now.getUTCSeconds())}-${seq}.json`;
      fullPath = path.join(backupsDir, fileName);
      seq += 1;
    }

    const { meta, data } = buildTenantBackupSnapshot(tenantId, true, mode);
    const jsonString = JSON.stringify({ success: true, meta, data }, null, 2);
    const fileSha256 = crypto.createHash('sha256').update(jsonString, 'utf-8').digest('hex');

    fs.writeFileSync(fullPath, jsonString, 'utf-8');
    fs.writeFileSync(`${fullPath}.sha256`, `${fileSha256}  ${fileName}\n`, 'utf-8');

    const tenant = db.tenants.find((t) => t.id === tenantId);
    if (tenant) {
      tenant.settings = {
        ...tenant.settings,
        lastAutoBackupAt: meta.createdAt,
      };
    }
    const pruneRes = pruneScheduledBackups(backupsDir);
    appendServerAuditLog(
      tenantId,
      'backup.scheduled',
      'backup',
      fileName,
      actor?.id || 'system',
      actor?.name || 'جدولة النسخ الاحتياطي',
      undefined,
      `حفظ نسخة احتياطية (${mode}): ${fileName} (SHA-256: ${fileSha256.slice(0, 12)}...)`
    );
    saveStore();
    const stat = fs.statSync(fullPath);
    return {
      name: fileName,
      mode,
      createdAt: meta.createdAt,
      sizeBytes: stat.size,
      sha256: fileSha256,
      counts: meta.counts,
      prunedCount: pruneRes.deleted,
    };
  };

  app.get('/api/v1/admin/backups', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;

    const backupsDir = path.resolve(DATA_DIR, 'backups');
    if (!fs.existsSync(backupsDir)) {
      res.json({ success: true, dataDir: backupsDir, data: [] });
      return;
    }

    const files = fs
      .readdirSync(backupsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.json'));

    const list = files
      .map((entry) => {
        const fullPath = path.join(backupsDir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          const rawBytes = fs.readFileSync(fullPath, 'utf-8');
          const actualSha = crypto.createHash('sha256').update(rawBytes, 'utf-8').digest('hex');
          const shaPath = `${fullPath}.sha256`;
          const hasSha256File = fs.existsSync(shaPath);
          let integrityOk = true;
          if (hasSha256File) {
            const expectedSha = fs.readFileSync(shaPath, 'utf-8').trim().split(/\s+/)[0] || '';
            integrityOk = Boolean(expectedSha) && expectedSha === actualSha;
          }
          let mode = 'manual';
          let createdAt = stat.mtime.toISOString();
          let fileTenantId = tenantId;
          let counts: Record<string, number> | undefined;
          try {
            const parsed = JSON.parse(rawBytes) as {
              tenantId?: string;
              meta?: { tenantId?: string; scheduleMode?: string; createdAt?: string; counts?: Record<string, number> };
              createdAt?: string;
            };
            fileTenantId = String(parsed.meta?.tenantId || parsed.tenantId || tenantId);
            if (parsed.meta?.scheduleMode) mode = parsed.meta.scheduleMode;
            if (parsed.meta?.createdAt) createdAt = parsed.meta.createdAt;
            else if (parsed.createdAt) createdAt = parsed.createdAt;
            if (parsed.meta?.counts) counts = parsed.meta.counts;
          } catch {
            integrityOk = false;
          }
          if (fileTenantId !== tenantId) return null;
          return {
            name: entry.name,
            mode,
            createdAt,
            sizeBytes: stat.size,
            sha256: actualSha,
            hasSha256File,
            integrityOk,
            counts,
          };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    res.json({ success: true, backupsDir, data: list });
  });

  app.post('/api/v1/admin/backup/run-now', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;

    const rawMode = String((req.body as { mode?: string })?.mode || 'manual');
    const mode: 'daily' | 'weekly' | 'manual' =
      rawMode === 'daily' || rawMode === 'weekly' ? rawMode : 'manual';

    try {
      const created = runScheduledBackup(tenantId, mode, { id: caller.id, name: caller.name });
      res.status(201).json({ success: true, backup: created });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'تعذر حفظ النسخة الاحتياطية على الخادم.',
      });
    }
  });

  app.get('/api/v1/admin/backups/:name/download', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin']);
    if (!caller) return;

    const safe = resolveSafeBackupFilePath(req.params.name);
    if (!safe.ok) {
      res.status(400).json({ success: false, message: 'اسم ملف النسخة الاحتياطية غير صالح.' });
      return;
    }
    if (!fs.existsSync(safe.fullPath)) {
      res.status(404).json({ success: false, message: 'ملف النسخة الاحتياطية غير موجود.' });
      return;
    }

    const rawBytes = fs.readFileSync(safe.fullPath, 'utf-8');
    const shaPath = `${safe.fullPath}.sha256`;
    if (fs.existsSync(shaPath)) {
      const actualSha = crypto.createHash('sha256').update(rawBytes, 'utf-8').digest('hex');
      const expectedSha = fs.readFileSync(shaPath, 'utf-8').trim().split(/\s+/)[0] || '';
      if (!expectedSha || expectedSha !== actualSha) {
        res.status(422).json({ success: false, message: 'فشل التحقق من سلامة SHA-256 لملف النسخة الاحتياطية.' });
        return;
      }
    }

    if (caller.role !== 'super_admin') {
      try {
        const parsed = JSON.parse(rawBytes) as {
          meta?: Record<string, unknown>;
          data?: Record<string, unknown>;
        };
        if (parsed.data && typeof parsed.data === 'object') {
          if (Array.isArray(parsed.data.apiKeys)) {
            parsed.data.apiKeys = (parsed.data.apiKeys as ApiKeyRecord[]).map(sanitizeApiKeyForClient);
          }
          if (Array.isArray(parsed.data.p6Webhooks)) {
            parsed.data.p6Webhooks = (parsed.data.p6Webhooks as WebhookConfigEntity[]).map(
              ({ secretEncrypted: _enc, ...safeWh }) => safeWh
            );
          }
          if (Array.isArray(parsed.data.webhooks)) {
            parsed.data.webhooks = (parsed.data.webhooks as Array<Record<string, unknown>>).map((w) => {
              const { secretEncrypted: _s1, signingSecret: _s2, ...safeW } = w;
              return safeW;
            });
          }
          if (parsed.meta) {
            parsed.meta.checksum = crypto
              .createHash('sha256')
              .update(JSON.stringify(parsed.data))
              .digest('hex');
          }
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safe.fileName}"`);
        res.send(JSON.stringify(parsed, null, 2));
        return;
      } catch {
        // fall through to 422 if unparseable
      }
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safe.fileName}"`);
    res.send(rawBytes);
  });

  app.post('/api/v1/admin/backups/:name/restore', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin']);
    if (!caller) return;

    const safe = resolveSafeBackupFilePath(req.params.name);
    if (!safe.ok) {
      res.status(400).json({ success: false, message: 'اسم ملف النسخة الاحتياطية غير صالح.' });
      return;
    }
    if (!fs.existsSync(safe.fullPath)) {
      res.status(404).json({ success: false, message: 'ملف النسخة الاحتياطية غير موجود.' });
      return;
    }

    const rawBytes = fs.readFileSync(safe.fullPath, 'utf-8');
    const shaPath = `${safe.fullPath}.sha256`;
    if (fs.existsSync(shaPath)) {
      const actualSha = crypto.createHash('sha256').update(rawBytes, 'utf-8').digest('hex');
      const expectedSha = fs.readFileSync(shaPath, 'utf-8').trim().split(/\s+/)[0] || '';
      if (!expectedSha || expectedSha !== actualSha) {
        res.status(422).json({
          success: false,
          checksumMismatch: true,
          message: 'تم تعديل أو تلف ملف النسخة الاحتياطية (فشل مطابقة SHA-256).',
        });
        return;
      }
    }

    let parsed: { meta?: { checksum?: string; tenantId?: string }; data?: Record<string, unknown> };
    try {
      parsed = JSON.parse(rawBytes);
    } catch {
      res.status(422).json({ success: false, message: 'ملف النسخة الاحتياطية تالف (JSON غير صالح).' });
      return;
    }
    if (!parsed?.data || typeof parsed.data !== 'object') {
      res.status(422).json({ success: false, message: 'بنية النسخة الاحتياطية غير مكتملة.' });
      return;
    }
    if (parsed.meta?.checksum) {
      const dataChecksum = crypto.createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
      if (dataChecksum !== parsed.meta.checksum) {
        res.status(422).json({
          success: false,
          checksumMismatch: true,
          message: 'بصمة checksum لبيانات النسخة الاحتياطية غير مطابقة.',
        });
        return;
      }
    }

    // Delegate actual restoration cleanly using same rules as /api/v1/admin/backup/restore
    const d = parsed.data as Record<string, unknown>;
    const mergeByTenant = <T extends { tenantId: string }>(existing: T[], incoming?: unknown): T[] => {
      if (!Array.isArray(incoming)) return existing;
      return [
        ...existing.filter((x) => x.tenantId !== tenantId),
        ...(incoming as T[]).map((x) => ({ ...x, tenantId })),
      ];
    };
    if (d.tenant && typeof d.tenant === 'object') {
      const incomingTenant = d.tenant as PersistedStore['tenants'][number];
      if (incomingTenant.settings) {
        db.tenants = db.tenants.map((t) =>
          t.id === tenantId
            ? { ...incomingTenant, id: tenantId, settings: { ...t.settings, ...incomingTenant.settings } }
            : t
        );
      }
    }
    if (Array.isArray(d.branches)) db.branches = mergeByTenant(db.branches, d.branches);
    if (Array.isArray(d.warehouses)) db.warehouses = mergeByTenant(db.warehouses || [], d.warehouses);
    if (Array.isArray(d.categories)) db.categories = mergeByTenant(db.categories, d.categories);
    if (Array.isArray(d.units)) db.units = mergeByTenant(db.units, d.units);
    if (Array.isArray(d.products)) db.products = mergeByTenant(db.products, d.products);
    if (Array.isArray(d.paymentMethods)) db.paymentMethods = mergeByTenant(db.paymentMethods, d.paymentMethods);
    if (Array.isArray(d.salesReps)) db.salesReps = mergeByTenant(db.salesReps || [], d.salesReps);
    if (Array.isArray(d.salesRepCommissionSchemes)) {
      db.salesRepCommissionSchemes = mergeByTenant(db.salesRepCommissionSchemes || [], d.salesRepCommissionSchemes);
    }
    if (Array.isArray(d.customers)) db.customers = mergeByTenant(db.customers, d.customers);
    if (Array.isArray(d.shifts)) db.shifts = mergeByTenant(db.shifts, d.shifts);
    if (Array.isArray(d.invoices)) db.invoices = mergeByTenant(db.invoices, d.invoices);
    if (Array.isArray(d.installmentPlans)) db.installmentPlans = mergeByTenant(db.installmentPlans || [], d.installmentPlans);
    if (Array.isArray(d.suppliers)) db.suppliers = mergeByTenant(db.suppliers, d.suppliers);
    if (Array.isArray(d.purchases)) db.purchases = mergeByTenant(db.purchases, d.purchases);
    if (Array.isArray(d.purchaseOrders)) db.purchaseOrders = mergeByTenant(db.purchaseOrders || [], d.purchaseOrders);
    if (Array.isArray(d.warehouseInvoices)) db.warehouseInvoices = mergeByTenant(db.warehouseInvoices, d.warehouseInvoices);
    if (Array.isArray(d.productBatches)) db.productBatches = mergeByTenant(db.productBatches || [], d.productBatches);
    if (Array.isArray(d.serialRecords)) db.serialRecords = mergeByTenant(db.serialRecords || [], d.serialRecords);
    if (Array.isArray(d.expenses)) db.expenses = mergeByTenant(db.expenses, d.expenses);
    if (Array.isArray(d.accountingVouchers)) db.accountingVouchers = mergeByTenant(db.accountingVouchers, d.accountingVouchers);
    if (Array.isArray(d.storeOrders)) db.storeOrders = mergeByTenant(db.storeOrders || [], d.storeOrders);
    if (Array.isArray(d.users)) {
      const existingUsersMap = new Map(db.users.filter((u) => u.tenantId === tenantId).map((u) => [u.id, u]));
      const restoredUsers: ServerUser[] = (d.users as ServerUser[]).map((u) =>
        mergeServerUserCredentials(u, existingUsersMap.get(u.id), tenantId)
      );
      if (!restoredUsers.some((u) => u.id === caller.id)) {
        const callerFull = existingUsersMap.get(caller.id);
        if (callerFull) restoredUsers.unshift(callerFull);
      }
      db.users = [...db.users.filter((u) => u.tenantId !== tenantId), ...restoredUsers];
    }

    const nextRev = bumpTenantRevision(tenantId);
    const restoredAtIso = new Date().toISOString();
    appendServerAuditLog(
      tenantId,
      'backup.server_restore',
      'backup',
      safe.fileName,
      caller.id,
      caller.name,
      undefined,
      `استعادة نسخة الخادم — الملف: ${safe.fileName} | بواسطة: ${caller.name} (${caller.id}) | الوقت: ${restoredAtIso}`
    );
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      keys: ['backup.restore'],
      actorId: caller.id,
    });
    res.json({
      success: true,
      restoredFile: safe.fileName,
      revision: nextRev,
      counts: {
        products: db.products.filter((p) => p.tenantId === tenantId).length,
        customers: db.customers.filter((c) => c.tenantId === tenantId).length,
        invoices: db.invoices.filter((i) => i.tenantId === tenantId).length,
      },
    });
  });

  // Hourly scheduler for daily / weekly automatic server backups (DATA_DIR/backups)
  const checkScheduledBackupsTick = () => {
    const nowMs = Date.now();
    for (const tenant of db.tenants) {
      const sched = tenant.settings?.autoBackupSchedule || 'off';
      if (sched !== 'daily' && sched !== 'weekly') continue;
      const lastIso = tenant.settings?.lastAutoBackupAt;
      const lastMs = lastIso ? Date.parse(lastIso) : 0;
      const minElapsedMs = sched === 'daily' ? 23.5 * 60 * 60 * 1000 : 167.5 * 60 * 60 * 1000;
      if (!Number.isFinite(lastMs) || nowMs - lastMs >= minElapsedMs) {
        try {
          runScheduledBackup(tenant.id, sched);
        } catch (err) {
          console.warn(`[backup-scheduler] Failed for ${tenant.id}:`, err instanceof Error ? err.message : err);
        }
      }
    }
  };
  setInterval(checkScheduledBackupsTick, 60 * 60 * 1000).unref();

  // Public minimal branding-only bootstrap (safe before login)
  app.get('/api/v1/bootstrap/public', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const cacheKey = `bootstrap_public:${tenantId}`;
    const cached = ttlCacheGet<{ success: boolean; data: Record<string, unknown> }>(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      res.json(cached);
      return;
    }
    const tenant = db.tenants.find((t) => t.id === tenantId);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'الشركة غير موجودة.' });
      return;
    }
    const payload = {
      success: true,
      data: {
        tenantId: tenant.id,
        tenantName: tenant.name,
        logoUrl: tenant.settings?.logoDataUrl || '',
        currency: tenant.settings?.currency || 'SAR',
        locale: 'ar-SA',
      },
    };
    ttlCacheSet(cacheKey, payload, 60_000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  });

  // Tenant-scoped Bootstrap (requires verified session + role-based field filtering)
  app.get('/api/v1/bootstrap', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    reconcileFiscalArchivesForTenant(tenantId);

    const READ_PERMISSIONS: Record<string, string[]> = {
      super_admin: ['*'],
      tenant_admin: ['*'],
      branch_manager: [
        'products',
        'customers',
        'suppliers',
        'purchases',
        'purchaseOrders',
        'warehouseInvoices',
        'productBatches',
        'serialRecords',
        'storeOrders',
        'quotations',
        'loyaltyTxs',
        'installmentPlans',
        'expenses',
        'accountingVouchers',
        'pushRules',
        'auditLogs',
        'conflicts',
      ],
      warehouse: [
        'products_warehouse',
        'suppliers',
        'purchases',
        'purchaseOrders',
        'warehouseInvoices',
        'productBatches',
        'serialRecords',
      ],
      sales_rep: [
        'products_public',
        'customers',
        'storeOrders',
        'quotations',
        'loyaltyTxs',
        'installmentPlans',
      ],
      cashier: [
        'products_public',
        'customers',
        'storeOrders',
        'quotations',
        'loyaltyTxs',
        'installmentPlans',
      ],
      driver: ['storeOrders'],
    };

    const allowedFields = new Set(READ_PERMISSIONS[caller.role] || []);
    const canRead = (field: string) => allowedFields.has('*') || allowedFields.has(field);

    const stripCostAndWarehouse = (list: typeof db.products) =>
      list.map((p) => ({
        ...p,
        variants: (p.variants || []).map((v) => {
          const { cost: _c, stockByWarehouse: _w, ...safeVariant } = v;
          return safeVariant;
        }),
      }));

    const stripCostOnly = (list: typeof db.products) =>
      list.map((p) => ({
        ...p,
        variants: (p.variants || []).map((v) => {
          const { cost: _c, ...safeVariant } = v;
          return safeVariant;
        }),
      }));

    const tenantProducts = db.products.filter((p) => p.tenantId === tenantId);
    const data: Record<string, unknown> = {
      tenant: db.tenants.find((t) => t.id === tenantId),
      branches: db.branches.filter((b) => b.tenantId === tenantId),
      warehouses: (db.warehouses || []).filter((w) => w.tenantId === tenantId),
      users: db.users.filter((u) => u.tenantId === tenantId).map(sanitizeUserForClient),
      categories: db.categories.filter((c) => c.tenantId === tenantId),
      units: db.units.filter((u) => u.tenantId === tenantId),
      paymentMethods: db.paymentMethods.filter((pm) => pm.tenantId === tenantId),
      salesReps: (db.salesReps || []).filter((sr) => sr.tenantId === tenantId),
      salesRepCommissionSchemes: (db.salesRepCommissionSchemes || []).filter((sc) => sc.tenantId === tenantId),
      shifts: db.shifts.filter((s) => s.tenantId === tenantId),
      invoices: db.invoices.filter((i) => i.tenantId === tenantId),
      roleTemplates: (db.roleTemplates || []).filter(
        (rt) => !rt.tenantId || String(rt.tenantId) === tenantId || String(rt.tenantId) === 'global'
      ),
      labelTemplates: db.labelTemplates.filter((t) => t.tenantId === tenantId),
      printJobs: db.printJobs.filter((p) => p.tenantId === tenantId),
      pushSubscriptions: db.pushSubscriptions.filter((s) => s.tenantId === tenantId),
      notifications: db.notifications.filter((n) => n.tenantId === tenantId),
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
      driverSettlements: (db.driverSettlements || []).filter((st) => st.tenantId === tenantId),
    };

    if (canRead('products')) {
      data.products = tenantProducts;
    } else if (canRead('products_warehouse')) {
      data.products = stripCostOnly(tenantProducts);
    } else if (canRead('products_public')) {
      data.products = stripCostAndWarehouse(tenantProducts);
    }

    if (canRead('customers')) data.customers = db.customers.filter((c) => c.tenantId === tenantId);
    if (canRead('installmentPlans')) {
      data.installmentPlans = (db.installmentPlans || []).filter((p) => p.tenantId === tenantId);
    }
    if (canRead('quotations')) {
      data.quotations = (db.quotations || []).filter((q) => String(q.tenantId || '') === tenantId);
    }
    if (canRead('loyaltyTxs')) {
      data.loyaltyTxs = (db.loyaltyTxs || []).filter((tx) => String(tx.tenantId || '') === tenantId);
    }
    if (canRead('suppliers')) data.suppliers = db.suppliers.filter((s) => s.tenantId === tenantId);
    if (canRead('purchases')) data.purchases = db.purchases.filter((p) => p.tenantId === tenantId);
    if (canRead('purchaseOrders')) {
      data.purchaseOrders = (db.purchaseOrders || []).filter((po) => po.tenantId === tenantId);
    }
    if (canRead('warehouseInvoices')) {
      data.warehouseInvoices = db.warehouseInvoices.filter((w) => w.tenantId === tenantId);
    }
    if (canRead('productBatches')) {
      data.productBatches = (db.productBatches || []).filter((b) => b.tenantId === tenantId);
    }
    if (canRead('serialRecords')) {
      data.serialRecords = (db.serialRecords || []).filter((sr) => sr.tenantId === tenantId);
    }
    if (canRead('expenses')) data.expenses = db.expenses.filter((e) => e.tenantId === tenantId);
    if (canRead('accountingVouchers')) {
      data.accountingVouchers = db.accountingVouchers.filter((a) => a.tenantId === tenantId);
    }
    if (canRead('storeOrders')) {
      data.storeOrders = (db.storeOrders || []).filter((o) => o.tenantId === tenantId);
    }
    if (canRead('pushRules')) {
      data.pushRules = (db.pushRules || []).filter((r) => {
        const ruleTenantId = (r as { tenantId?: string }).tenantId;
        return !ruleTenantId || String(ruleTenantId) === tenantId;
      });
    }
    if (canRead('auditLogs')) data.auditLogs = db.auditLogs.filter((a) => a.tenantId === tenantId);
    if (canRead('conflicts')) data.conflicts = db.conflicts.filter((c) => c.tenantId === tenantId);

    // Secrets hygiene: never leak keyHash to client; full metadata only for super_admin/tenant_admin
    if (caller.role === 'super_admin' || caller.role === 'tenant_admin') {
      data.apiKeys = db.apiKeys.filter((k) => k.tenantId === tenantId).map(sanitizeApiKeyForClient);
      if (caller.role === 'super_admin') {
        data.webhooks = db.webhooks.filter((w) => w.tenantId === tenantId);
      }
    }

    res.json({
      success: true,
      revision: getTenantRevision(tenantId),
      data,
    });
  });

  // Lightweight tenant-scoped Store Orders polling endpoint (requires verified session)
  app.get('/api/v1/store/orders', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    res.json({
      success: true,
      revision: getTenantRevision(tenantId),
      storeOrders: (db.storeOrders || []).filter((o) => o.tenantId === tenantId),
    });
  });

  // Defense-in-depth: never let a closed fiscal year archive session accidentally write to live tenant collections
  app.use('/api/v1', (req, res, next) => {
    const archiveHeader = String(req.headers['x-fiscal-archive-id'] || '').trim();
    const reqUid = String(req.headers['x-user-id'] || '').trim();
    const reqSid = String(req.headers['x-session-id'] || '').trim();
    const activeSess = reqUid ? db.activeSessions[reqUid] : undefined;
    const sessionArchiveId =
      activeSess && reqSid && activeSess.sessionId === reqSid
        ? activeSess.fiscalArchiveId || ''
        : '';
    if (!archiveHeader && !sessionArchiveId) {
      next();
      return;
    }
    const method = req.method.toUpperCase();
    const p = req.path;
    const isLiveMutation =
      (method === 'PUT' &&
        (p === '/tenant-state' ||
          p === '/installments' ||
          p === '/quotations' ||
          p === '/loyalty-txs' ||
          p === '/role-templates' ||
          p === '/purchase-orders' ||
          p === '/inventory-pro' ||
          p === '/delivery-zones')) ||
      (method === 'DELETE' && p.startsWith('/delivery-zones/')) ||
      (method === 'POST' && (p === '/sales' || p === '/sync' || p === '/admin/fiscal-rollover' || p === '/admin/selective-reset'));
    if (isLiveMutation) {
      res.status(409).json({
        success: false,
        code: 'CLOSED_ARCHIVE_ISOLATION',
        message: 'أنت داخل ملف سنة مالية مغلقة؛ تم منع الكتابة في قاعدة السنة الحالية لحماية البيانات.',
      });
      return;
    }
    next();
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
      const active = db.activeSessions[reqUserId];
      if (
        !reqSessionId ||
        !active ||
        active.sessionId !== reqSessionId ||
        (isSecurityHardeningEnabled() && isSessionExpired(active))
      ) {
        res.status(401).json({
          success: false,
          code: active && isSessionExpired(active) ? 'SESSION_EXPIRED' : 'SESSION_REPLACED',
          message: 'تم تسجيل الدخول بحسابك من جهاز آخر أو انتهت الجلسة، تم إنهاء هذه الجلسة تلقائياً.',
          activeDeviceLabel: active?.deviceLabel,
        });
        return;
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
      (callerUser!.role === 'super_admin' || callerUser!.role === 'tenant_admin');

    const payload = req.body as Partial<AppSeedBundle> & {
      installmentPlans?: InstallmentPlan[];
      quotations?: Array<Record<string, unknown>>;
      loyaltyTxs?: Array<Record<string, unknown>>;
      roleTemplates?: Array<Record<string, unknown>>;
      salesRepCommissionSchemes?: SalesRepCommissionScheme[];
      driverSettlements?: DriverSettlement[];
    };

    const WRITE_PERMISSIONS: Record<string, string[]> = {
      super_admin: ['*'],
      tenant_admin: ['*'],
      branch_manager: [
        'products',
        'categories',
        'units',
        'customers',
        'suppliers',
        'purchases',
        'purchaseOrders',
        'warehouseInvoices',
        'productBatches',
        'serialRecords',
        'invoices',
        'shifts',
        'expenses',
        'accountingVouchers',
        'installmentPlans',
        'quotations',
        'loyaltyTxs',
        'storeOrders',
        'driverSettlements',
        'labelTemplates',
        'printJobs',
        'notifications',
        'auditLogs',
        'pushSubscriptions',
      ],
      warehouse: [
        'products',
        'categories',
        'units',
        'suppliers',
        'purchases',
        'purchaseOrders',
        'warehouseInvoices',
        'productBatches',
        'serialRecords',
        'labelTemplates',
        'printJobs',
        'notifications',
        'auditLogs',
      ],
      sales_rep: [
        'customers',
        'quotations',
        'loyaltyTxs',
        'invoices',
        'shifts',
        'installmentPlans',
        'storeOrders',
        'notifications',
        'auditLogs',
      ],
      cashier: [
        'customers',
        'shifts',
        'invoices',
        'expenses',
        'accountingVouchers',
        'installmentPlans',
        'quotations',
        'loyaltyTxs',
        'storeOrders',
        'driverSettlements',
        'notifications',
        'auditLogs',
        'printJobs',
        'pushSubscriptions',
      ],
      driver: [
        'storeOrders',
        'storeDrivers',
        'driverSettlements',
        'invoices',
        'shifts',
        'notifications',
        'auditLogs',
        'printJobs',
      ],
    };

    if (callerUser && !isPrivileged) {
      const allowed = new Set(WRITE_PERMISSIONS[callerUser.role] || []);
      const isSaleOrOrderStockSync =
        (callerUser.role === 'cashier' || callerUser.role === 'sales_rep') &&
        Array.isArray(payload.products) &&
        (Array.isArray(payload.invoices) || Array.isArray(payload.storeOrders));

      if (isSaleOrOrderStockSync && Array.isArray(payload.products)) {
        // Allow stockByBranch / stockByWarehouse adjustments on existing variants ONLY; preserve all catalog/price/cost fields
        const existingMap = new Map(
          db.products.filter((p) => p.tenantId === tenantId).map((p) => [p.id, p])
        );
        let tamperedCatalog = false;
        const safeProducts = db.products
          .filter((p) => p.tenantId === tenantId)
          .map((existingProd) => {
            const incomingProd = payload.products!.find((p) => p.id === existingProd.id);
            if (!incomingProd) return existingProd;
            if (incomingProd.name !== existingProd.name || incomingProd.categoryId !== existingProd.categoryId) {
              tamperedCatalog = true;
            }
            const safeVariants = (existingProd.variants || []).map((ev) => {
              const iv = (incomingProd.variants || []).find((v) => v.id === ev.id);
              if (!iv) return ev;
              if (iv.price !== ev.price || iv.cost !== ev.cost || iv.barcode !== ev.barcode) {
                tamperedCatalog = true;
              }
              return {
                ...ev,
                ...(iv.stockByBranch && typeof iv.stockByBranch === 'object'
                  ? { stockByBranch: iv.stockByBranch }
                  : {}),
                ...(iv.stockByWarehouse && typeof iv.stockByWarehouse === 'object'
                  ? { stockByWarehouse: iv.stockByWarehouse }
                  : {}),
              };
            });
            return { ...existingProd, variants: safeVariants };
          });
        if (payload.products.some((p) => !existingMap.has(p.id))) {
          tamperedCatalog = true;
        }
        if (tamperedCatalog) {
          logSecurityEvent('unauthorized_write_attempt', {
            role: callerUser.role,
            field: 'products.catalog_or_price',
            userId: callerUser.id,
          });
        }
        payload.products = safeProducts;
      }

      for (const field of Object.keys(payload) as Array<keyof typeof payload>) {
        if (field === 'products' && isSaleOrOrderStockSync) continue;
        if (allowed.has('*') || allowed.has(field)) continue;
        delete payload[field];
        logSecurityEvent('unauthorized_write_attempt', {
          role: callerUser.role,
          field,
          userId: callerUser.id,
        });
      }
    }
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
      if (isPrivileged || callerUser?.role === 'branch_manager' || !callerUser) return mergeByTenant(existing, incoming);
      const otherTenants = existing.filter((x) => x.tenantId !== tenantId);
      const otherUsersInTenant = existing.filter(
        (x) => x.tenantId === tenantId && x.userId && x.userId !== callerUser.id
      );
      const callerRecords = incoming
        .filter((x) => !x.userId || x.userId === callerUser.id)
        .map((x) => ({ ...x, tenantId, userId: x.userId || callerUser.id }));
      return [...otherTenants, ...otherUsersInTenant, ...callerRecords];
    };

    const beforeInvoicesMap = new Map(
      db.invoices.filter((i) => i.tenantId === tenantId).map((i) => [i.id, i])
    );
    const beforeShiftsMap = new Map(
      db.shifts.filter((s) => s.tenantId === tenantId).map((s) => [s.id, s])
    );
    const beforePurchaseIds = new Set(
      db.purchases.filter((p) => p.tenantId === tenantId).map((p) => p.id)
    );
    // P9-D-1 (N-02) & P9-D-3 (N-04): Validate base unit changes and barcode uniqueness BEFORE any db.* mutation
    if (Array.isArray(payload.products)) {
      const existingTenantProducts = db.products.filter((p) => p.tenantId === tenantId);
      const baseUnitConflicts = findBaseUnitConflicts(existingTenantProducts, payload.products);
      if (baseUnitConflicts.length > 0) {
        const forceDeleteUnits =
          req.body?.forceDeleteUnits === true ||
          String(req.query?.forceDeleteUnits || '').toLowerCase() === 'true';
        const unresolved = baseUnitConflicts.filter(
          (c) => !c.incomingExplicitlyCleared
        );
        if (unresolved.length > 0 && !forceDeleteUnits) {
          res.status(400).json({
            success: false,
            error: 'BASE_UNIT_HAS_ADDITIONAL_UNITS',
            message: BASE_UNIT_CHANGE_WITH_ADDITIONAL_ERROR,
            conflicts: unresolved,
          });
          return;
        }
        if (forceDeleteUnits) {
          const conflictVariantKeys = new Set(
            baseUnitConflicts.map((c) => `${c.productId}::${c.variantId}`)
          );
          payload.products = payload.products.map((prod) => ({
            ...prod,
            variants: (prod.variants || []).map((v) =>
              conflictVariantKeys.has(`${prod.id}::${v.id}`)
                ? { ...v, variantUnits: [] }
                : v
            ),
          }));
        }
      }

      const tenantUnits = Array.isArray(payload.units)
        ? payload.units
        : db.units.filter((u) => u.tenantId === tenantId);
      const barcodeConflict = findBarcodeConflict(
        payload.products,
        existingTenantProducts,
        tenantUnits
      );
      if (barcodeConflict) {
        res.status(400).json({
          success: false,
          error: 'DUPLICATE_BARCODE',
          message: `الباركود مستخدم مسبقًا في: ${barcodeConflict.conflictLabel}`,
          barcode: barcodeConflict.barcode,
          conflictLabel: barcodeConflict.conflictLabel,
        });
        return;
      }
    }

    if (Array.isArray(payload.purchases)) {
      const effectiveTenantProducts = Array.isArray(payload.products)
        ? payload.products.map((p) => normalizeProductStockable(p))
        : db.products.filter((p) => p.tenantId === tenantId);
      for (const pur of payload.purchases) {
        if (beforePurchaseIds.has(pur.id)) continue;
        const bad = findNonStockablePurchaseItem(pur.items || [], effectiveTenantProducts);
        if (bad) {
          res.status(400).json({
            success: false,
            error: 'NON_STOCKABLE_PRODUCT',
            message: NON_STOCKABLE_PURCHASE_ERROR,
            productId: bad.productId,
            productName: bad.productName,
          });
          return;
        }
      }
    }
    const beforeExpenseIds = new Set(
      db.expenses.filter((e) => e.tenantId === tenantId).map((e) => e.id)
    );
    const beforeLowStockKeys = new Set<string>();
    for (const p of db.products) {
      if (p.tenantId !== tenantId) continue;
      if (p.isStockable === false) continue;
      for (const v of p.variants || []) {
        const qty = Object.values(v.stockByBranch || {}).reduce((sum, n) => sum + Number(n || 0), 0);
        if (qty <= 5) beforeLowStockKeys.add(`${p.id}:${v.id}`);
      }
    }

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
        const existingTenant = db.tenants.find((t) => t.id === tenantId);
        const serverArchives = Array.isArray(existingTenant?.settings?.fiscalArchives)
          ? existingTenant!.settings.fiscalArchives!
          : undefined;
        const serverLockDate = existingTenant?.settings?.accountingPeriodLockDate;
        const safeUpdated = {
          ...updated,
          settings: {
            ...updated.settings,
            ...(protectedCoa ? { chartOfAccounts: protectedCoa } : {}),
            // Never let a client state snapshot accidentally erase server-managed fiscal archive references
            ...(serverArchives && serverArchives.length > 0 ? { fiscalArchives: serverArchives } : {}),
            ...(serverLockDate && !updated.settings?.accountingPeriodLockDate
              ? { accountingPeriodLockDate: serverLockDate }
              : {}),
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
        const mergedUsers: ServerUser[] = payload.users.map((u) =>
          mergeServerUserCredentials(u as ServerUser, existingUsersMap.get(u.id), tenantId)
        );
        db.users = [...db.users.filter((u) => u.tenantId !== tenantId), ...mergedUsers];
      }
      db.paymentMethods = mergeByTenant(db.paymentMethods, payload.paymentMethods);
      if (Array.isArray(payload.apiKeys)) {
        const existingHashes = new Map(
          (db.apiKeys || [])
            .filter((k) => k.tenantId === tenantId && k.keyHash)
            .map((k) => [k.id, k.keyHash])
        );
        const restoredKeys = payload.apiKeys.map((k) => ({
          ...k,
          tenantId,
          ...(k.keyHash || existingHashes.get(k.id) ? { keyHash: k.keyHash || existingHashes.get(k.id) } : {}),
        }));
        db.apiKeys = mergeByTenant(db.apiKeys, restoredKeys);
      }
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
    db.products = mergeByTenant(
      db.products,
      Array.isArray(payload.products)
        ? payload.products.map((p) => normalizeProductStockable(p))
        : payload.products
    );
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
    const isDriverCaller = Boolean(callerUser && callerUser.role === 'driver');
    const driverAllowedOrderIds = new Set<string>(
      isDriverCaller && Array.isArray(payload.storeOrders)
        ? payload.storeOrders.map((o) => o.id)
        : []
    );

    if (Array.isArray(payload.shifts)) {
      if (isDriverCaller && callerUser) {
        const branchScope =
          callerUser.branchId && callerUser.branchId !== 'all' ? callerUser.branchId : null;
        const incomingById = new Map(
          payload.shifts
            .filter(
              (s) =>
                s.status === 'open' &&
                (!branchScope || s.branchId === branchScope)
            )
            .map((s) => [s.id, { ...s, tenantId }])
        );
        const existingMap = new Map(db.shifts.map((s) => [s.id, s]));
        for (const [id, inc] of incomingById.entries()) {
          const prev = existingMap.get(id);
          if (prev && prev.tenantId === tenantId && prev.status === 'open') {
            existingMap.set(id, { ...prev, ...inc, tenantId });
          }
        }
        db.shifts = Array.from(existingMap.values());
      } else {
        db.shifts = mergeUserIsolated(db.shifts, payload.shifts);
      }
    }
    if (Array.isArray(payload.invoices)) {
      const seenUuids = new Set<string>();
      const dedupedInvoices = payload.invoices.filter((inv) => {
        const key = inv.uuid || inv.id;
        if (seenUuids.has(key)) return false;
        seenUuids.add(key);
        return true;
      });
      if (isDriverCaller && callerUser) {
        const existingInvMap = new Map(db.invoices.map((inv) => [inv.id, inv]));
        for (const inv of dedupedInvoices) {
          const isDriverLinked =
            inv.userId === callerUser.id ||
            (inv.onlineOrderId && driverAllowedOrderIds.has(inv.onlineOrderId));
          if (!isDriverLinked) continue;
          const prev = existingInvMap.get(inv.id);
          if (!prev || prev.tenantId === tenantId) {
            existingInvMap.set(inv.id, { ...inv, tenantId });
          }
        }
        db.invoices = Array.from(existingInvMap.values());
      } else {
        db.invoices = mergeUserIsolated(db.invoices, dedupedInvoices);
      }
    }
    db.suppliers = mergeByTenant(db.suppliers, payload.suppliers);
    db.purchases = mergeByTenant(db.purchases, payload.purchases);
    if (Array.isArray(payload.purchaseOrders)) {
      db.purchaseOrders = mergeByTenant(db.purchaseOrders || [], payload.purchaseOrders);
    }
    db.warehouseInvoices = mergeByTenant(db.warehouseInvoices, payload.warehouseInvoices);
    if (Array.isArray(payload.productBatches)) {
      db.productBatches = mergeByTenant(db.productBatches || [], payload.productBatches);
    }
    if (Array.isArray(payload.serialRecords)) {
      db.serialRecords = mergeByTenant(db.serialRecords || [], payload.serialRecords);
    }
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
              hideOutOfStockProducts: Boolean(rawSettings.hideOutOfStockProducts),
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
    } else if (isDriverCaller && callerUser && Array.isArray(payload.storeDrivers)) {
      const existingDrivers = db.storeDrivers || [];
      db.storeDrivers = existingDrivers.map((d) => {
        if (d.tenantId !== tenantId) return d;
        const isOwnDriver = d.userId === callerUser.id || d.name === callerUser.name;
        if (!isOwnDriver) return d;
        const inc = payload.storeDrivers?.find((x) => x.id === d.id);
        return inc ? { ...d, totalDelivered: inc.totalDelivered ?? d.totalDelivered } : d;
      });
    }
    if (Array.isArray(payload.storeOrders)) {
      db.storeOrders = mergeByTenant(db.storeOrders || [], payload.storeOrders);
    }
    if (Array.isArray(payload.driverSettlements)) {
      db.driverSettlements = mergeByTenant(db.driverSettlements || [], payload.driverSettlements);
    }

    const expectedRevRaw = req.headers['x-expected-revision'];
    const clientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const currentRev = getTenantRevision(tenantId);
    const lastMeta = lastRevisionMetaByTenant.get(tenantId);
    let conflictWarning: string | undefined;
    if (expectedRevRaw !== undefined && expectedRevRaw !== '') {
      const expectedRev = Number(expectedRevRaw);
      if (Number.isFinite(expectedRev) && expectedRev > 0 && expectedRev < currentRev) {
        const sameClient = Boolean(clientId && lastMeta?.clientId && lastMeta.clientId === clientId);
        const sameActor = Boolean(
          callerUser?.id && lastMeta?.actorId && lastMeta.actorId === callerUser.id
        );
        // Only warn when a genuinely different device/user modified state before this save
        const isDifferentClient = Boolean(
          clientId && lastMeta?.clientId && lastMeta.clientId !== clientId
        );
        const isDifferentActor = Boolean(
          callerUser?.id && lastMeta?.actorId && lastMeta.actorId !== callerUser.id
        );
        if (!sameClient && !sameActor && (isDifferentClient || isDifferentActor || !lastMeta)) {
          conflictWarning = 'تم تحديث البيانات من جهاز آخر قبل حفظك؛ تم دمج التغييرات مع تسجيل رقم نسخة محدث.';
        }
      }
    }

    const nextRev = bumpTenantRevision(tenantId, {
      actorId: callerUser?.id || undefined,
      clientId: clientId || undefined,
    });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId,
      keys: Object.keys(payload || {}),
      actorId: callerUser?.id || 'system',
    });

    // Real event dispatches for Webhooks & Push Notifications (async non-blocking)
    if (Array.isArray(payload.invoices)) {
      for (const inv of db.invoices) {
        if (inv.tenantId !== tenantId) continue;
        const prev = beforeInvoicesMap.get(inv.id);
        if (!prev) {
          const evKey = inv.type === 'return' ? 'invoice.return.created' : 'invoice.created';
          triggerWebhookAsync(tenantId, evKey, {
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            type: inv.type,
            netTotal: inv.netTotal,
            branchId: inv.branchId,
            createdAt: inv.createdAt,
          });
          if (inv.type === 'return') {
            dispatchP6Notification(tenantId, 'invoice.return.created', {
              title: `مرتجع مبيعات: ${inv.invoiceNumber}`,
              body: `تم إصدار فاتورة مرتجع بقيمة ${inv.netTotal}`,
              url: `/sales/invoice/${inv.id}`,
              branchId: inv.branchId || null,
              amount: inv.netTotal,
            });
          }
        } else if (
          prev.status !== 'voided' &&
          String(prev.status) !== 'cancelled' &&
          (inv.status === 'voided' || String(inv.status) === 'cancelled')
        ) {
          triggerWebhookAsync(tenantId, 'invoice.cancelled', {
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            netTotal: inv.netTotal,
            branchId: inv.branchId,
          });
        }
      }
    }
    if (Array.isArray(payload.shifts)) {
      for (const sh of db.shifts) {
        if (sh.tenantId !== tenantId) continue;
        const prev = beforeShiftsMap.get(sh.id);
        if (!prev && sh.status === 'open') {
          dispatchP6Notification(tenantId, 'shift.opened', {
            title: 'فتح وردية جديدة',
            body: `قام ${sh.userName || 'المستخدم'} بفتح وردية جديدة.`,
            url: '/shifts',
            branchId: sh.branchId || null,
          });
        } else if (prev && prev.status === 'open' && sh.status === 'closed') {
          triggerWebhookAsync(tenantId, 'shift.closed', {
            id: sh.id,
            branchId: sh.branchId,
            userName: sh.userName,
            totalSales: sh.totalSales,
            closingCash: sh.closingCash,
            closedAt: sh.closedAt,
          });
          dispatchP6Notification(tenantId, 'shift.closed', {
            title: 'إغلاق الوردية',
            body: `تم إغلاق وردية ${sh.userName || ''} بإجمالي مبيعات ${sh.totalSales}`,
            url: '/shifts',
            branchId: sh.branchId || null,
          });
        }
      }
    }
    if (Array.isArray(payload.purchases)) {
      for (const pur of db.purchases) {
        if (pur.tenantId !== tenantId || beforePurchaseIds.has(pur.id)) continue;
        triggerWebhookAsync(tenantId, 'purchase.created', {
          id: pur.id,
          referenceNo: pur.referenceNo,
          supplierId: pur.supplierId,
          totalAmount: pur.totalAmount,
          branchId: pur.branchId,
        });
        dispatchP6Notification(tenantId, 'purchase.created', {
          title: `فاتورة مشتريات: ${pur.referenceNo}`,
          body: `تم تسجيل فاتورة مشتريات بقيمة ${pur.totalAmount}`,
          url: '/purchases',
          branchId: pur.branchId || null,
        });
      }
    }
    if (Array.isArray(payload.expenses)) {
      for (const exp of db.expenses) {
        if (exp.tenantId !== tenantId || beforeExpenseIds.has(exp.id)) continue;
        dispatchP6Notification(tenantId, 'expense.threshold', {
          title: `مصروف مرتفع: ${exp.category}`,
          body: `تم تسجيل مصروف بقيمة ${exp.amount}`,
          url: '/expenses',
          branchId: exp.branchId || null,
          amount: exp.amount,
        });
      }
    }
    if (Array.isArray(payload.products)) {
      for (const p of db.products) {
        if (p.tenantId !== tenantId) continue;
        if (p.isStockable === false) continue;
        for (const v of p.variants || []) {
          const qty = Object.values(v.stockByBranch || {}).reduce((sum, n) => sum + Number(n || 0), 0);
          if (qty <= 5 && !beforeLowStockKeys.has(`${p.id}:${v.id}`)) {
            triggerWebhookAsync(tenantId, 'stock.low', {
              productId: p.id,
              productName: p.name,
              variantId: v.id,
              variantName: v.name,
              qty,
            });
            dispatchP6Notification(tenantId, 'stock.low', {
              title: `انخفاض مخزون: ${p.name}`,
              body: `الكمية المتبقية من ${p.name} (${v.name}) هي ${qty}`,
              url: '/inventory',
              qty,
            });
          }
        }
      }
    }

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
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', { revision: nextRev, clientId: reqClientId, keys: ['installmentPlans'], actorId: caller.id });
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
    if (
      (caller.role === 'sales_rep' || caller.role === 'driver') &&
      !(caller.customPermissions || []).includes('quotations.manage')
    ) {
      res.status(403).json({ success: false, message: 'ليست لديك صلاحية تعديل عروض الأسعار.' });
      return;
    }
    const incoming = req.body?.quotations;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة عروض الأسعار مطلوبة.' });
      return;
    }
    const others = (db.quotations || []).filter((q) => String(q.tenantId || '') !== tenantId);
    db.quotations = [...others, ...incoming.map((q: Record<string, unknown>) => ({ ...q, tenantId }))];
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', { revision: nextRev, clientId: reqClientId, keys: ['quotations'], actorId: caller.id });
    res.json({ success: true, revision: nextRev, count: incoming.length });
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
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', { revision: nextRev, clientId: reqClientId, keys: ['loyaltyTxs'], actorId: caller.id });
    res.json({ success: true, revision: nextRev, count: incoming.length });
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
    const otherTenants = (db.roleTemplates || []).filter(
      (rt) => rt.tenantId && String(rt.tenantId) !== tenantId && String(rt.tenantId) !== 'global'
    );
    db.roleTemplates = [
      ...otherTenants,
      ...incoming.map((rt: Record<string, unknown>) => ({
        ...rt,
        tenantId: rt.tenantId || tenantId,
      })),
    ];
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    res.json({ success: true, revision: nextRev, count: incoming.length });
  });

  app.get('/api/v1/purchase-orders', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const list = (db.purchaseOrders || []).filter((po) => po.tenantId === tenantId);
    res.json({ success: true, data: list });
  });

  app.put('/api/v1/purchase-orders', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const allowedPoRoles = new Set(['super_admin', 'tenant_admin', 'branch_manager', 'warehouse']);
    if (!allowedPoRoles.has(caller.role) && !(caller.customPermissions || []).includes('purchases.manage')) {
      res.status(403).json({ success: false, message: 'ليست لديك صلاحية إدارة أوامر الشراء.' });
      return;
    }
    const incoming = req.body?.purchaseOrders;
    if (!Array.isArray(incoming)) {
      res.status(422).json({ success: false, message: 'قائمة أوامر الشراء مطلوبة.' });
      return;
    }
    const others = (db.purchaseOrders || []).filter((po) => po.tenantId !== tenantId);
    db.purchaseOrders = [...others, ...(incoming as PurchaseOrder[]).map((po) => ({ ...po, tenantId }))];
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId: reqClientId,
      keys: ['purchaseOrders'],
      actorId: caller.id,
    });
    res.json({ success: true, revision: nextRev, count: incoming.length });
  });

  app.get('/api/v1/inventory-pro', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    res.json({
      success: true,
      productBatches: (db.productBatches || []).filter((b) => b.tenantId === tenantId),
      serialRecords: (db.serialRecords || []).filter((sr) => sr.tenantId === tenantId),
    });
  });

  app.put('/api/v1/inventory-pro', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const { productBatches, serialRecords } = req.body as {
      productBatches?: ProductBatch[];
      serialRecords?: SerialNumberRecord[];
    };
    const updatedKeys: string[] = [];
    if (Array.isArray(productBatches)) {
      const others = (db.productBatches || []).filter((b) => b.tenantId !== tenantId);
      db.productBatches = [...others, ...productBatches.map((b) => ({ ...b, tenantId }))];
      updatedKeys.push('productBatches');
    }
    if (Array.isArray(serialRecords)) {
      const others = (db.serialRecords || []).filter((sr) => sr.tenantId !== tenantId);
      db.serialRecords = [...others, ...serialRecords.map((sr) => ({ ...sr, tenantId }))];
      updatedKeys.push('serialRecords');
    }
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId: reqClientId,
      keys: updatedKeys,
      actorId: caller.id,
    });
    res.json({ success: true, revision: nextRev });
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
      id: raw.id ? String(raw.id).trim() : `zone_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`,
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

    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId: reqClientId,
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
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId: reqClientId,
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

  const STORE_SESSION_SECRET_PATH = dataFilePaths.storeSessionSecretPath;
  let cachedStoreSessionSecret: string | null = null;
  const getStoreSessionSecret = (): string => {
    if (process.env.STORE_SESSION_SECRET && process.env.STORE_SESSION_SECRET.length >= 16) {
      return process.env.STORE_SESSION_SECRET;
    }
    if (cachedStoreSessionSecret) return cachedStoreSessionSecret;
    try {
      const readableSecretPath = resolveReadableDataFile(
        STORE_SESSION_SECRET_PATH,
        LEGACY_DATA_DIR,
        'store-session.secret'
      );
      if (readableSecretPath) {
        const raw = fs.readFileSync(readableSecretPath, 'utf-8').trim();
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

    const hideOutOfStockProducts = Boolean(settings.hideOutOfStockProducts);
    const activeBranchIds = activeBranches.map((b) => b.id);

    // Strip internal cost & warehouse internals from public products
    const publicProducts = db.products
      .filter((p) => p.tenantId === tenant.id && p.active && p.showInStore !== false)
      .map((p) => {
        const visibleVariants = p.variants.filter((v) => v.showInStore !== false);
        if (visibleVariants.length === 0) return null;
        const pBranchIds =
          Array.isArray(p.storeBranchIds) && p.storeBranchIds.length > 0
            ? p.storeBranchIds
            : p.branchIds || [];
        if (hideOutOfStockProducts) {
          const effectiveBranchIds = pBranchIds.includes('all')
            ? activeBranchIds
            : activeBranchIds.filter((id) => pBranchIds.includes(id));
          const hasInStockVariant = visibleVariants.some((v) =>
            effectiveBranchIds.some((bId) => Number(v.stockByBranch?.[bId] ?? 0) > 0)
          );
          if (!hasInStockVariant) return null;
        }
        const normalizedImgs = normalizeProductImages(p);
        return {
          id: p.id,
          categoryId: p.categoryId,
          name: p.name,
          nameEn: p.nameEn || '',
          description: p.description || '',
          imageUrl: normalizedImgs[0] || '',
          imageUrls: normalizedImgs,
          branchIds: pBranchIds,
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

    // Compute real best-seller counts per productId from completed & financially paid POS/online invoices
    const soldCounts: Record<string, number> = {};
    for (const inv of db.invoices) {
      if (inv.tenantId !== tenant.id || inv.status !== 'completed' || inv.type !== 'sale') continue;
      if (inv.isOnlineOrder && inv.onlinePaymentStatus !== 'paid') continue;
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
        hideOutOfStockProducts: Boolean(settings.hideOutOfStockProducts),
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
      id: `sc_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`,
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

    // Coupon discount (validated here; usage increment happens ONLY after payment validation passes)
    let couponCode: string | undefined;
    let couponDiscount = 0;
    let appliedCouponObj: StoreCoupon | undefined;
    if (body.couponCode) {
      const cleanCode = String(body.couponCode).trim().toUpperCase();
      const coupon = (db.storeCoupons || []).find(
        (c) => c.tenantId === tenant.id && c.code.toUpperCase() === cleanCode
      );
      const check = validateCouponCode(coupon, roundMoney(afterOfferSubtotal - cartDiscount));
      if (check.valid && coupon) {
        couponCode = coupon.code;
        couponDiscount = roundMoney(check.discount);
        appliedCouponObj = coupon;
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

    if (appliedCouponObj) {
      appliedCouponObj.usedCount = Number(appliedCouponObj.usedCount || 0) + 1;
    }

    db.storeOrders = db.storeOrders || [];
    const seq = db.storeOrders.filter((o) => o.tenantId === tenant.id).length + 1001;
    const nowIso = new Date().toISOString();
    const order: StoreOrder = {
      id: `ord_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`,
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

  // External RESTful API v1: Invoices list with filtering & pagination (invoices:read scope)
  app.get('/api/v1/invoices', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller || !requireApiScope(req, res, 'invoices:read')) return;

    const branchScope =
      caller.role !== 'super_admin' && caller.role !== 'tenant_admin' && caller.branchId && caller.branchId !== 'all'
        ? caller.branchId
        : String(req.query.branch_id || req.query.branchId || '').trim() || null;
    const typeFilter = String(req.query.type || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    const fromDate = String(req.query.from || '').trim();
    const toDate = String(req.query.to || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page || 25)));

    let list = db.invoices.filter((i) => i.tenantId === tenantId);
    if (branchScope) list = list.filter((i) => i.branchId === branchScope);
    if (typeFilter) list = list.filter((i) => i.type === typeFilter);
    if (statusFilter) list = list.filter((i) => i.status === statusFilter);
    if (fromDate) list = list.filter((i) => String(i.createdAt || '') >= fromDate);
    if (toDate) list = list.filter((i) => String(i.createdAt || '') <= toDate);

    const total = list.length;
    const items = list.slice((page - 1) * perPage, page * perPage);
    res.json({
      success: true,
      data: items,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    });
  });

  // External RESTful API v1: Products with pagination & filtering (protected; strips cost/warehouseQty for non-managers)
  app.get('/api/v1/products', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller || !requireApiScope(req, res, 'products:read')) return;
    const canSeeCost = ['super_admin', 'tenant_admin', 'branch_manager'].includes(caller.role);
    const search = String(req.query.q || '').trim().toLowerCase();
    const categoryId = String(req.query.category_id || '');
    const page = Math.max(1, Number(req.query.page || 1));
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page || 20)));
    const cacheKey = `products:${tenantId}:${canSeeCost ? 'full' : 'safe'}:${categoryId}:${search}:${page}:${perPage}`;
    const cached = ttlCacheGet<{ success: boolean; data: unknown[]; meta: Record<string, number> }>(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      res.json(cached);
      return;
    }

    let list = db.products.filter((p) => p.tenantId === tenantId);
    if (categoryId) list = list.filter((p) => p.categoryId === categoryId);
    if (search) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(search) ||
          p.variants.some(
            (v) =>
              (v.barcode || '').toLowerCase().includes(search) ||
              (v.sku || '').toLowerCase().includes(search) ||
              (Array.isArray(v.variantUnits) &&
                v.variantUnits.some((vu) => vu.barcode && vu.barcode.toLowerCase().includes(search)))
          )
      );
    }

    const total = list.length;
    const rawItems = list.slice((page - 1) * perPage, page * perPage);
    const items = rawItems.map((p) => {
      const safeProd = canSeeCost
        ? p
        : {
            ...p,
            variants: (p.variants || []).map((v) => {
              const { cost: _c, stockByWarehouse: _w, ...safeVariant } = v;
              return safeVariant;
            }),
          };
      if (!search) return safeProd;
      const barcodeMatches: Array<{
        variantId: string;
        unitId?: string;
        barcode: string;
        isBase: boolean;
      }> = [];
      // Prioritize non-base variantUnits barcodes before variant base barcode
      for (const v of p.variants || []) {
        if (Array.isArray(v.variantUnits)) {
          for (const vu of v.variantUnits) {
            if (!vu || vu.isBase || !vu.barcode || vu.unitId === v.unitId) continue;
            if (vu.barcode.toLowerCase().includes(search)) {
              barcodeMatches.push({
                variantId: v.id,
                unitId: vu.unitId,
                barcode: vu.barcode,
                isBase: false,
              });
            }
          }
        }
      }
      for (const v of p.variants || []) {
        if (v.barcode && v.barcode.toLowerCase().includes(search)) {
          barcodeMatches.push({
            variantId: v.id,
            unitId: v.unitId,
            barcode: v.barcode,
            isBase: true,
          });
        }
      }
      if (barcodeMatches.length === 0) return safeProd;
      return {
        ...safeProd,
        matchedUnitId: barcodeMatches[0].unitId,
        barcodeMatches,
      };
    });
    const payload = {
      success: true,
      data: items,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    };
    ttlCacheSet(cacheKey, payload, 60_000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  });

  // P9-B: Dedicated purchase validation endpoint (rejects non-stockable products with 400 Bad Request)
  app.post('/api/v1/purchases', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, ['super_admin', 'tenant_admin', 'branch_manager', 'warehouse']);
    if (!caller) return;
    const body = (req.body || {}) as { items?: Array<{ productId: string; productName?: string }> };
    const items = Array.isArray(body.items) ? body.items : [];
    const tenantProducts = db.products.filter((p) => p.tenantId === tenantId);
    const bad = findNonStockablePurchaseItem(items, tenantProducts);
    if (bad) {
      res.status(400).json({
        success: false,
        error: 'NON_STOCKABLE_PRODUCT',
        message: NON_STOCKABLE_PURCHASE_ERROR,
        productId: bad.productId,
        productName: bad.productName,
      });
      return;
    }
    res.json({ success: true, valid: true });
  });

  // =========================================================================
  // INVOICE NUMBERING SETTINGS & ATOMIC SEQUENCE GENERATOR (P5-1)
  // =========================================================================
  const invoiceNumberLocks = new Map<string, Promise<unknown>>();
  const ALLOWED_NUMBERING_TYPES = new Set<InvoiceNumberingType>(
    INVOICE_NUMBERING_TYPES.map((m) => m.type)
  );

  async function runWithInvoiceNumberLock<T>(
    tenantId: string,
    numberingType: InvoiceNumberingType,
    fn: () => Promise<T>
  ): Promise<T> {
    const lockKey = `${tenantId}:${numberingType}`;
    const prev = invoiceNumberLocks.get(lockKey) || Promise.resolve();
    const nextPromise = prev.then(
      () => fn(),
      () => fn()
    );
    invoiceNumberLocks.set(lockKey, nextPromise);
    try {
      return await nextPromise;
    } finally {
      if (invoiceNumberLocks.get(lockKey) === nextPromise) {
        invoiceNumberLocks.delete(lockKey);
      }
    }
  }

  function buildTenantNumberingRulesSnapshot(tenantId: string) {
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const storeCfg = db.storeSettings?.[tenantId];
    const rules = {} as Record<InvoiceNumberingType, InvoiceNumberingRule>;
    const sequences: Record<string, string> = {};
    const tenantSeqs = db.invoiceNumberSequences?.[tenantId] || {};
    const tenantInvoices = db.invoices.filter((i) => i.tenantId === tenantId);
    const tenantPurchases = db.purchases.filter((p) => p.tenantId === tenantId);

    for (const meta of INVOICE_NUMBERING_TYPES) {
      const { rule } = getInvoiceNumberingRuleFromSettings(meta.type, tenant?.settings, storeCfg);
      rules[meta.type] = rule;
      const lastUsed = computeLastUsedNumericForType({
        type: meta.type,
        rule,
        sequenceLastNumber: tenantSeqs[meta.type]?.lastNumber,
        invoices: tenantInvoices,
        purchases: tenantPurchases,
      });
      if (lastUsed !== null) {
        sequences[meta.type] = lastUsed;
      }
    }
    return { rules, sequences };
  }

  async function allocateNextInvoiceNumberAtomic(
    tenantId: string,
    numberingType: InvoiceNumberingType,
    options?: { dryRun?: boolean }
  ): Promise<{ digits: string; invoiceNumber: string; rule: InvoiceNumberingRule }> {
    return runWithInvoiceNumberLock(tenantId, numberingType, async () => {
      const tenant = db.tenants.find((t) => t.id === tenantId);
      const storeCfg = db.storeSettings?.[tenantId];
      const { rule } = getInvoiceNumberingRuleFromSettings(numberingType, tenant?.settings, storeCfg);
      const isPurchase = numberingType === 'purchase' || numberingType === 'purchase_return';

      const existingNumbers = new Set<string>(
        isPurchase
          ? db.purchases.filter((p) => p.tenantId === tenantId).map((p) => p.referenceNo)
          : db.invoices.filter((i) => i.tenantId === tenantId).map((i) => i.invoiceNumber)
      );

      db.invoiceNumberSequences = db.invoiceNumberSequences || {};
      db.invoiceNumberSequences[tenantId] = db.invoiceNumberSequences[tenantId] || {};
      const storedLast = db.invoiceNumberSequences[tenantId][numberingType]?.lastNumber;

      const lastUsed = computeLastUsedNumericForType({
        type: numberingType,
        rule,
        sequenceLastNumber: storedLast,
        invoices: isPurchase ? [] : db.invoices.filter((i) => i.tenantId === tenantId),
        purchases: isPurchase ? db.purchases.filter((p) => p.tenantId === tenantId) : [],
      });

      const dbCfg = readFullDbConfig();
      if (!options?.dryRun && dbCfg.driver === 'mysql' && dbCfg.database && dbCfg.username) {
        try {
          const startDigits = normalizeNumericDigits(rule.start, '1');
          const resMysql = await allocateNextInvoiceNumberMysql(dbCfg, {
            tenantId,
            invoiceType: numberingType,
            startDigits,
            prefix: rule.prefix,
            suffix: rule.suffix,
            padding: rule.padding,
            compareDigits: compareNumericStrings,
            incrementDigits: incrementNumericString,
            formatNumber: (digits) => formatInvoiceNumberWithRule(digits, rule),
          });
          // Also guard against in-memory records created between MySQL flush ticks
          let digits = resMysql.digits;
          let formatted = resMysql.formatted;
          while (existingNumbers.has(formatted)) {
            digits = incrementNumericString(digits);
            formatted = formatInvoiceNumberWithRule(digits, rule);
          }
          db.invoiceNumberSequences[tenantId][numberingType] = {
            lastNumber: digits,
            updatedAt: resMysql.updatedAt,
          };
          return { digits, invoiceNumber: formatted, rule };
        } catch {
          // Fall back gracefully to serialized in-memory + file persistence
        }
      }

      const candidate = computeNextCandidateNumber({
        rule,
        lastNumber: lastUsed,
        existingNumbers,
      });

      if (!options?.dryRun) {
        db.invoiceNumberSequences[tenantId][numberingType] = {
          lastNumber: candidate.digits,
          updatedAt: new Date().toISOString(),
        };
      }

      return { digits: candidate.digits, invoiceNumber: candidate.formatted, rule };
    });
  }

  app.get('/api/v1/settings/print-preferences', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const tenant = db.tenants.find((t) => t.id === tenantId);
    const storePrefs = (db.storeSettings?.[tenantId] as { printPreferences?: typeof DEFAULT_PRINT_PREFERENCES } | undefined)?.printPreferences;
    const tenantPrefs = tenant?.settings?.printPreferences;
    const prefs = sanitizePrintPreferences(storePrefs || tenantPrefs || DEFAULT_PRINT_PREFERENCES);
    res.json({ success: true, printPreferences: prefs });
  });

  app.put('/api/v1/settings/print-preferences', writeRateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, [
      'super_admin',
      'tenant_admin',
      'branch_manager',
    ]);
    if (!caller) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      printPreferences?: Record<string, unknown>;
    };
    const rawPrefs = (body.printPreferences || body) as Partial<typeof DEFAULT_PRINT_PREFERENCES>;
    const sanitized = sanitizePrintPreferences(rawPrefs);
    const tenantIdx = db.tenants.findIndex((t) => t.id === tenantId);
    if (tenantIdx === -1) {
      res.status(404).json({ success: false, message: 'المنشأة غير موجودة.' });
      return;
    }
    const syncedLegacyFormat = sanitized.cash === 'thermal' ? 'thermal' : 'a4';
    const syncedLegacyPaper = sanitized.cash === 'dot_matrix' ? 'letter' : sanitized.cash;
    db.tenants[tenantIdx].settings = {
      ...db.tenants[tenantIdx].settings,
      printPreferences: sanitized,
      printMargins: { ...sanitized.marginsMm },
      defaultPrintFormat: syncedLegacyFormat,
      defaultInvoicePaper: syncedLegacyPaper,
    };
    if (!db.storeSettings) db.storeSettings = {};
    const prevStore = db.storeSettings[tenantId] || { ...DEFAULT_STORE_SETTINGS };
    db.storeSettings[tenantId] = {
      ...prevStore,
      printPreferences: sanitized,
      defaultInvoicePaper: syncedLegacyPaper,
    };
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const rev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: rev,
      clientId: reqClientId,
      keys: ['tenants', 'storeSettings'],
      actorId: caller.id,
    });
    res.json({ success: true, printPreferences: sanitized, revision: rev });
  });

  app.get('/api/v1/settings/invoice-numbering', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const snap = buildTenantNumberingRulesSnapshot(tenantId);
    res.json({ success: true, ...snap });
  });

  app.put('/api/v1/settings/invoice-numbering', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId, [
      'super_admin',
      'tenant_admin',
      'branch_manager',
    ]);
    if (!caller) return;
    if (
      caller.role !== 'super_admin' &&
      caller.role !== 'tenant_admin' &&
      Array.isArray(caller.customPermissions) &&
      !caller.customPermissions.includes('settings.invoicing') &&
      !caller.customPermissions.includes('settings.manage')
    ) {
      res.status(403).json({
        success: false,
        message: 'ليس لديك صلاحية تعديل إعدادات ترقيم الفواتير.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      rules?: Record<string, Partial<InvoiceNumberingRule>>;
      invoiceNumbering?: Record<string, Partial<InvoiceNumberingRule>>;
    };
    const rawRules = body.rules || body.invoiceNumbering || body;
    if (!rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) {
      res.status(422).json({ success: false, message: 'صيغة قواعد الترقيم غير صالحة.' });
      return;
    }

    const tenantIdx = db.tenants.findIndex((t) => t.id === tenantId);
    if (tenantIdx === -1) {
      res.status(404).json({ success: false, message: 'المنشأة غير موجودة.' });
      return;
    }

    const prevMap = db.tenants[tenantIdx].settings?.invoiceNumbering || {};
    const nextMap = {} as Record<InvoiceNumberingType, InvoiceNumberingRule>;

    for (const meta of INVOICE_NUMBERING_TYPES) {
      const incoming = (rawRules as Record<string, Partial<InvoiceNumberingRule> | undefined>)[meta.type];
      if (incoming && typeof incoming === 'object') {
        if (incoming.start !== undefined && !/^\d+$/.test(String(incoming.start).trim())) {
          res.status(422).json({
            success: false,
            message: `رقم البداية لنوع (${meta.labelAr}) يجب أن يتكون من أرقام فقط بدون أحرف أو مسافات.`,
          });
          return;
        }
        nextMap[meta.type] = sanitizeInvoiceNumberingRule(incoming);
      } else {
        nextMap[meta.type] = sanitizeInvoiceNumberingRule(prevMap[meta.type]);
      }
    }

    db.tenants[tenantIdx] = {
      ...db.tenants[tenantIdx],
      settings: {
        ...db.tenants[tenantIdx].settings,
        invoiceNumbering: nextMap,
      },
    };

    const existingStoreSettings = db.storeSettings?.[tenantId] || { ...DEFAULT_STORE_SETTINGS };
    db.storeSettings = {
      ...(db.storeSettings || {}),
      [tenantId]: {
        ...existingStoreSettings,
        invoiceNumbering: nextMap,
      },
    };

    appendServerAuditLog(
      tenantId,
      'settings.invoice_numbering.updated',
      'settings',
      tenantId,
      caller.id,
      caller.name,
      undefined,
      'تحديث قواعد ترقيم الفواتير (يسري على الفواتير الجديدة فقط).'
    );
    const reqClientId = String(req.headers['x-client-id'] || '').slice(0, 80);
    const nextRev = bumpTenantRevision(tenantId, { actorId: caller.id, clientId: reqClientId || undefined });
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      clientId: reqClientId,
      keys: ['tenants', 'storeSettings'],
      actorId: caller.id,
    });

    const snap = buildTenantNumberingRulesSnapshot(tenantId);
    res.json({ success: true, revision: nextRev, ...snap });
  });

  app.post('/api/v1/invoice-numbers/next', rateLimiter, resolveTenant, async (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      type?: string;
      invoiceCategory?: string;
      dryRun?: boolean;
    };
    const requestedTypeRaw = String(body.type || '').trim();
    const numberingType: InvoiceNumberingType = ALLOWED_NUMBERING_TYPES.has(
      requestedTypeRaw as InvoiceNumberingType
    )
      ? (requestedTypeRaw as InvoiceNumberingType)
      : resolveInvoiceTypeForNumbering({
          type: body.type,
          invoiceCategory: body.invoiceCategory,
        });

    const allocated = await allocateNextInvoiceNumberAtomic(tenantId, numberingType, {
      dryRun: Boolean(body.dryRun),
    });
    if (!body.dryRun) {
      saveStore();
    }
    res.json({
      success: true,
      type: numberingType,
      digits: allocated.digits,
      invoiceNumber: allocated.invoiceNumber,
      rule: allocated.rule,
    });
  });

  // External RESTful API v1: Sales with Idempotency-Key & Atomic Shift/Stock/Customer Updates
  app.post('/api/v1/sales', rateLimiter, resolveTenant, async (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const callerUser = requireVerifiedSession(req, res, tenantId);
    if (!callerUser || !requireApiScope(req, res, 'invoices:write')) return;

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

    const bodyPayload = req.body as Invoice & { autoAssignNumber?: boolean };
    const invoice = bodyPayload as Invoice;
    if (!invoice || !invoice.shiftId || !Array.isArray(invoice.items) || invoice.items.length === 0) {
      res.status(422).json({ success: false, message: 'بيانات الفاتورة أو الأصناف غير مكتملة.' });
      return;
    }

    // Server-side enforcement of invoice discount permission (pos.discount)
    if (Number(invoice.discount || 0) > 0 && callerUser && callerUser.role !== 'super_admin') {
      const hasCustom = Array.isArray(callerUser.customPermissions);
      const allowedDiscount = hasCustom
        ? callerUser.customPermissions!.includes('pos.discount')
        : callerUser.role === 'tenant_admin' || callerUser.role === 'branch_manager';
      if (!allowedDiscount) {
        res.status(403).json({
          success: false,
          code: 'DISCOUNT_FORBIDDEN',
          message: 'ليس لديك صلاحية منح خصم على الفاتورة (pos.discount).',
        });
        return;
      }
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

    // Server-side enforcement: new credit / cash_under_collection sale invoices require both customer and sales rep
    const invCategory = invoice.invoiceCategory;
    if (
      invoice.type !== 'return' &&
      (invCategory === 'credit' || invCategory === 'cash_under_collection')
    ) {
      const hasCustomerId = Boolean(invoice.customerId && String(invoice.customerId).trim());
      const hasSalesRepId = Boolean(invoice.salesRepId && String(invoice.salesRepId).trim());
      if (!hasCustomerId || !hasSalesRepId) {
        res.status(400).json({
          success: false,
          error: 'CUSTOMER_AND_REP_REQUIRED',
          message:
            invCategory === 'credit'
              ? 'مرفوض: الفاتورة الآجلة تتطلب تحديد العميل والمندوب المسؤول.'
              : 'مرفوض: فاتورة نقدية تحت التحصيل تتطلب تحديد العميل والمندوب المسؤول.',
        });
        return;
      }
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

    // P5-1: Atomic sequential invoice numbering assignment when requested or needed
    const numberingType = resolveInvoiceTypeForNumbering({
      type: invoice.type,
      invoiceCategory: invoice.invoiceCategory,
    });
    const { rule: activeRule, isExplicitlyConfigured } = getInvoiceNumberingRuleFromSettings(
      numberingType,
      tenant?.settings,
      db.storeSettings?.[tenantId]
    );
    const rawIncomingNum = String(invoice.invoiceNumber || '').trim();
    const hasCollision =
      rawIncomingNum.length > 0 &&
      db.invoices.some((i) => i.tenantId === tenantId && i.invoiceNumber === rawIncomingNum);
    const shouldAutoAssign =
      Boolean(bodyPayload.autoAssignNumber) ||
      !rawIncomingNum ||
      rawIncomingNum.toUpperCase() === 'AUTO' ||
      hasCollision;

    let finalInvoiceNumber = rawIncomingNum;
    if (shouldAutoAssign) {
      const allocated = await allocateNextInvoiceNumberAtomic(tenantId, numberingType);
      finalInvoiceNumber = allocated.invoiceNumber;
    } else if (isExplicitlyConfigured) {
      const extracted = extractDigitsMatchingRule(rawIncomingNum, activeRule);
      if (extracted) {
        await runWithInvoiceNumberLock(tenantId, numberingType, async () => {
          db.invoiceNumberSequences = db.invoiceNumberSequences || {};
          db.invoiceNumberSequences[tenantId] = db.invoiceNumberSequences[tenantId] || {};
          const prevLast = db.invoiceNumberSequences[tenantId][numberingType]?.lastNumber;
          if (!prevLast || compareNumericStrings(extracted, prevLast) > 0) {
            db.invoiceNumberSequences[tenantId][numberingType] = {
              lastNumber: extracted,
              updatedAt: new Date().toISOString(),
            };
          }
        });
      }
    }

    const { autoAssignNumber: _dropAuto, ...cleanInvoiceBody } = bodyPayload;
    const savedInvoice: Invoice = {
      ...cleanInvoiceBody,
      id: cleanInvoiceBody.id || `inv_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      uuid: cleanInvoiceBody.uuid || crypto.randomUUID(),
      invoiceNumber: finalInvoiceNumber,
      tenantId,
      syncStatus: 'synced',
    };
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
      const cashPaid =
        savedInvoice.invoiceCategory === 'credit' || savedInvoice.invoiceCategory === 'cash_under_collection'
          ? 0
          : savedInvoice.payments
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

      // 4) Atomically deduct/restore FEFO batch quantities & mark Serial/IMEI status
      const batchDeltas = new Map<string, number>();
      const serialUpdates = new Map<string, 'sold' | 'returned'>();
      for (const it of savedInvoice.items) {
        if (it.batchId) {
          const prev = batchDeltas.get(it.batchId) || 0;
          batchDeltas.set(it.batchId, prev + (savedInvoice.type === 'return' ? it.qty : -it.qty));
        }
        if (Array.isArray(it.serialIds) && it.serialIds.length > 0) {
          for (const sid of it.serialIds) {
            serialUpdates.set(sid, savedInvoice.type === 'return' ? 'returned' : 'sold');
          }
        }
      }
      if (batchDeltas.size > 0 && Array.isArray(db.productBatches)) {
        db.productBatches = db.productBatches.map((b) => {
          if (b.tenantId !== tenantId) return b;
          const delta = batchDeltas.get(b.id);
          if (!delta) return b;
          return { ...b, qty: Math.max(0, Number((b.qty + delta).toFixed(3))) };
        });
      }
      if (serialUpdates.size > 0 && Array.isArray(db.serialRecords)) {
        db.serialRecords = db.serialRecords.map((sr) => {
          if (sr.tenantId !== tenantId) return sr;
          const nextStatus = serialUpdates.get(sr.id);
          if (!nextStatus) return sr;
          return {
            ...sr,
            status: nextStatus === 'returned' ? 'in_stock' : 'sold',
            invoiceRef: savedInvoice.invoiceNumber,
            customerName: savedInvoice.customerName || sr.customerName,
          };
        });
      }
    }

    if (idemKey) {
      db.processedIdempotencyKeys[idemKey] = { invoiceId: savedInvoice.id, createdAt: new Date().toISOString() };
    }
    if (savedInvoice.type === 'return') {
      dispatchP6Notification(tenantId, 'invoice.return.created', {
        title: `مرتجع مبيعات: ${savedInvoice.invoiceNumber}`,
        body: `تم إصدار فاتورة مرتجع بقيمة ${savedInvoice.netTotal}`,
        url: `/sales/invoice/${savedInvoice.id}`,
        branchId: savedInvoice.branchId || null,
        amount: savedInvoice.netTotal,
      });
      triggerWebhookAsync(tenantId, 'invoice.return.created', {
        id: savedInvoice.id,
        invoiceNumber: savedInvoice.invoiceNumber,
        type: savedInvoice.type,
        netTotal: savedInvoice.netTotal,
        branchId: savedInvoice.branchId,
        createdAt: savedInvoice.createdAt,
      });
    } else if (savedInvoice.status !== 'voided' && String(savedInvoice.status) !== 'cancelled') {
      triggerWebhookAsync(tenantId, 'invoice.created', {
        id: savedInvoice.id,
        invoiceNumber: savedInvoice.invoiceNumber,
        type: savedInvoice.type,
        netTotal: savedInvoice.netTotal,
        branchId: savedInvoice.branchId,
        createdAt: savedInvoice.createdAt,
      });
    }
    if (savedInvoice.status === 'completed') {
      for (const it of savedInvoice.items) {
        const prod = db.products.find((p) => p.id === it.productId && p.tenantId === tenantId);
        const variant = prod?.variants?.find((v) => v.id === it.variantId);
        const qty = variant ? Number(variant.stockByBranch?.[savedInvoice.branchId] ?? 0) : null;
        if (qty !== null && qty <= 5) {
          triggerWebhookAsync(tenantId, 'stock.low', {
            productId: prod!.id,
            productName: prod!.name,
            variantId: variant!.id,
            branchId: savedInvoice.branchId,
            qty,
          });
          dispatchP6Notification(tenantId, 'stock.low', {
            title: `انخفاض مخزون: ${prod!.name}`,
            body: `الرصيد المتاح في الفرع أصبح ${qty}`,
            url: '/inventory',
            branchId: savedInvoice.branchId || null,
            qty,
          });
        }
      }
    }
    saveStore();
    res.status(201).json({ success: true, data: savedInvoice });
  });

  // Offline Sync Queue Endpoint with Conflict Detection ("Server is Final Source of Truth")
  app.post('/api/v1/sync', syncRateLimiter, resolveTenant, async (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const callerUser = requireVerifiedSession(req, res, tenantId);
    if (!callerUser || !requireApiScope(req, res, 'sync:write')) return;
    const isPrivileged =
      Boolean(callerUser) &&
      (callerUser!.role === 'super_admin' ||
        callerUser!.role === 'tenant_admin' ||
        callerUser!.role === 'branch_manager');

    const tenant = db.tenants.find((t) => t.id === tenantId);
    const singleInvoiceNumberMode = Boolean(tenant?.settings?.offlineSingleInvoiceNumber);
    const allowNegativeStock = Boolean(tenant?.settings?.allowNegativeStock);

    const { items } = req.body as {
      items: Array<{
        uuid: string;
        entityType: 'invoice' | 'shift' | 'expense' | 'state_patch';
        deviceId: string;
        createdAt: string;
        payload: unknown;
      }>;
    };

    if (!Array.isArray(items)) {
      res.status(422).json({ success: false, message: 'تنسيق طابور المزامنة غير صالح.' });
      return;
    }

    const mergeByIdForTenant = <T extends { id: string; tenantId: string }>(
      existing: T[],
      incoming?: T[],
      deletedIds?: string[]
    ): T[] => {
      if (!Array.isArray(incoming)) return existing;
      const otherTenants = existing.filter((x) => x.tenantId !== tenantId);
      const delSet = new Set(deletedIds || []);
      const map = new Map<string, T>();
      for (const row of existing) {
        if (row.tenantId === tenantId && !delSet.has(row.id)) {
          map.set(row.id, row);
        }
      }
      for (const row of incoming) {
        if (!delSet.has(row.id)) {
          map.set(row.id, { ...row, tenantId });
        }
      }
      return [...otherTenants, ...Array.from(map.values())];
    };

    const results: Array<{ uuid: string; status: 'synced' | 'duplicate' | 'conflict'; message: string }> = [];
    const syncedInvoices: Invoice[] = [];
    const updatedShiftsMap = new Map<string, Shift>();
    let touchedState = false;

    for (const item of items) {
      if (db.processedIdempotencyKeys[item.uuid]) {
        results.push({ uuid: item.uuid, status: 'duplicate', message: 'تمت معالجة العملية مسبقاً (منع التكرار).' });
        continue;
      }

      if (item.entityType === 'shift') {
        const shift = item.payload as Shift;
        const existingShift = db.shifts.find((s) => s.id === shift.id && s.tenantId === tenantId);
        let transitionedToClosed = false;
        let syncedShiftRef: Shift;
        if (!existingShift) {
          const newServerShift: Shift = {
            ...shift,
            tenantId,
            createdOffline: true,
          };
          db.shifts.unshift(newServerShift);
          updatedShiftsMap.set(newServerShift.id, newServerShift);
          syncedShiftRef = newServerShift;
          if (newServerShift.status === 'closed') {
            transitionedToClosed = true;
          } else {
            dispatchP6Notification(tenantId, 'shift.opened', {
              title: 'فتح وردية جديدة (مزامنة)',
              body: `تمت مزامنة فتح وردية ${newServerShift.userName || ''}.`,
              url: '/shifts',
              branchId: newServerShift.branchId || null,
            });
          }
        } else {
          if (shift.status === 'closed' && existingShift.status === 'open') {
            existingShift.status = 'closed';
            existingShift.closingCash = shift.closingCash;
            existingShift.closedAt = shift.closedAt || new Date().toISOString();
            const closeEv = shift.events?.find((e) => e.type === 'closed');
            if (closeEv && !existingShift.events.some((e) => e.id === closeEv.id || e.type === 'closed')) {
              existingShift.events.push(closeEv);
            }
            transitionedToClosed = true;
          }
          updatedShiftsMap.set(existingShift.id, existingShift);
          syncedShiftRef = existingShift;
        }
        if (transitionedToClosed) {
          triggerWebhookAsync(tenantId, 'shift.closed', {
            id: syncedShiftRef.id,
            branchId: syncedShiftRef.branchId,
            userName: syncedShiftRef.userName,
            totalSales: syncedShiftRef.totalSales,
            closingCash: syncedShiftRef.closingCash,
            closedAt: syncedShiftRef.closedAt,
          });
          dispatchP6Notification(tenantId, 'shift.closed', {
            title: 'إغلاق الوردية (مزامنة)',
            body: `تم إغلاق وردية ${syncedShiftRef.userName || ''} بإجمالي مبيعات ${syncedShiftRef.totalSales}`,
            url: '/shifts',
            branchId: syncedShiftRef.branchId || null,
          });
        }
        touchedState = true;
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
        touchedState = true;
        dispatchP6Notification(tenantId, 'expense.threshold', {
          title: `مصروف (مزامنة): ${savedExp.category}`,
          body: `تمت مزامنة مصروف بقيمة ${savedExp.amount}`,
          url: '/expenses',
          branchId: savedExp.branchId || null,
          amount: savedExp.amount,
        });
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: savedExp.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تمت مزامنة المصروف وربطه بالوردية بنجاح' });
      } else if (item.entityType === 'state_patch') {
        const wrapper = (item.payload || {}) as {
          patch?: Record<string, unknown>;
          expectedRevision?: number;
          deletedIds?: Record<string, string[]>;
          actionLabel?: string;
        };
        const patch = (wrapper.patch || {}) as Partial<AppSeedBundle> & {
          installmentPlans?: InstallmentPlan[];
          quotations?: Array<Record<string, unknown>>;
          loyaltyTxs?: Array<Record<string, unknown>>;
          roleTemplates?: Array<Record<string, unknown>>;
          salesRepCommissionSchemes?: SalesRepCommissionScheme[];
          driverSettlements?: DriverSettlement[];
          storeSettings?: Record<string, unknown>;
          conflicts?: ConflictRecord[];
        };
        const delMap = wrapper.deletedIds || {};
        const currentRev = getTenantRevision(tenantId);
        const expectedRev = Number(wrapper.expectedRevision || 0);
        const hasConcurrentDrift = expectedRev > 0 && expectedRev < currentRev;

        if (isPrivileged && Array.isArray(patch.tenants)) {
          const updated = patch.tenants.find((t) => t.id === tenantId);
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
          if (Array.isArray(patch.branches)) db.branches = mergeByIdForTenant(db.branches, patch.branches, delMap.branches);
          if (Array.isArray(patch.warehouses)) db.warehouses = mergeByIdForTenant(db.warehouses || [], patch.warehouses, delMap.warehouses);
          if (Array.isArray(patch.paymentMethods)) db.paymentMethods = mergeByIdForTenant(db.paymentMethods, patch.paymentMethods, delMap.paymentMethods);
          if (Array.isArray(patch.storeSlides)) db.storeSlides = mergeByIdForTenant(db.storeSlides || [], patch.storeSlides, delMap.storeSlides);
          if (Array.isArray(patch.storeOffers)) db.storeOffers = mergeByIdForTenant(db.storeOffers || [], patch.storeOffers, delMap.storeOffers);
          if (Array.isArray(patch.storeCoupons)) db.storeCoupons = mergeByIdForTenant(db.storeCoupons || [], patch.storeCoupons, delMap.storeCoupons);
          if (Array.isArray(patch.storeDrivers)) db.storeDrivers = mergeByIdForTenant(db.storeDrivers || [], patch.storeDrivers, delMap.storeDrivers);
          if (Array.isArray(patch.storeDeliveryZones)) {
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
            const filteredIncoming = callerBranchScope
              ? patch.storeDeliveryZones.filter((z) => z.branchId === callerBranchScope)
              : patch.storeDeliveryZones;
            db.storeDeliveryZones = mergeByIdForTenant(
              db.storeDeliveryZones || [],
              filteredIncoming.map(enforceProtectedAccount),
              delMap.storeDeliveryZones
            );
          }
          if (Array.isArray(patch.users)) {
            const existingUsersMap = new Map(db.users.filter((u) => u.tenantId === tenantId).map((u) => [u.id, u]));
            const delUserSet = new Set(delMap.users || []);
            const otherTenants = db.users.filter((u) => u.tenantId !== tenantId);
            const userMap = new Map<string, ServerUser>();
            for (const u of db.users) {
              if (u.tenantId === tenantId && !delUserSet.has(u.id)) userMap.set(u.id, u);
            }
            for (const u of patch.users) {
              if (delUserSet.has(u.id)) continue;
              userMap.set(u.id, mergeServerUserCredentials(u as ServerUser, existingUsersMap.get(u.id), tenantId));
            }
            db.users = [...otherTenants, ...Array.from(userMap.values())];
          }
          if (Array.isArray(patch.roleTemplates)) {
            const delRtSet = new Set(delMap.roleTemplates || []);
            const otherTenants = (db.roleTemplates || []).filter(
              (rt) => rt.tenantId && String(rt.tenantId) !== tenantId && String(rt.tenantId) !== 'global'
            );
            const rtMap = new Map<string, Record<string, unknown>>();
            for (const rt of db.roleTemplates || []) {
              const rtTid = String(rt.tenantId || '');
              const id = String(rt.id || '');
              if ((!rtTid || rtTid === tenantId || rtTid === 'global') && id && !delRtSet.has(id)) {
                rtMap.set(id, rt);
              }
            }
            for (const rt of patch.roleTemplates) {
              const id = String(rt.id || '');
              if (id && !delRtSet.has(id)) {
                rtMap.set(id, { ...rt, tenantId: rt.tenantId || tenantId });
              }
            }
            db.roleTemplates = [...otherTenants, ...Array.from(rtMap.values())];
          }
          if (patch.storeSettings && typeof patch.storeSettings === 'object' && !Array.isArray(patch.storeSettings)) {
            const record = patch.storeSettings as Record<string, unknown>;
            const incomingRaw =
              record[tenantId] && typeof record[tenantId] === 'object' && !Array.isArray(record[tenantId])
                ? (record[tenantId] as Record<string, unknown>)
                : record;
            if (
              record[tenantId] ||
              'storeEnabled' in incomingRaw ||
              'hideOutOfStockProducts' in incomingRaw ||
              'storeTitle' in incomingRaw ||
              'primaryColor' in incomingRaw
            ) {
              const rawAudio =
                typeof incomingRaw.customAlertSoundDataUrl === 'string'
                  ? incomingRaw.customAlertSoundDataUrl.trim()
                  : '';
              const safeAudio =
                rawAudio &&
                rawAudio.length <= 3_500_000 &&
                /^data:audio\/[a-z0-9.+-]+;base64,/i.test(rawAudio)
                  ? rawAudio
                  : undefined;
              const safeAudioName =
                safeAudio && typeof incomingRaw.customAlertSoundName === 'string'
                  ? incomingRaw.customAlertSoundName.trim().slice(0, 120)
                  : undefined;
              const currentTenantSettings = (db.storeSettings || {})[tenantId] || { ...DEFAULT_STORE_SETTINGS };
              db.storeSettings = {
                ...(db.storeSettings || {}),
                [tenantId]: {
                  ...DEFAULT_STORE_SETTINGS,
                  ...currentTenantSettings,
                  ...incomingRaw,
                  hideOutOfStockProducts:
                    'hideOutOfStockProducts' in incomingRaw
                      ? Boolean(incomingRaw.hideOutOfStockProducts)
                      : Boolean(currentTenantSettings.hideOutOfStockProducts),
                  ...('customAlertSoundDataUrl' in incomingRaw
                    ? { customAlertSoundDataUrl: safeAudio, customAlertSoundName: safeAudioName }
                    : {}),
                },
              };
            }
          }
        }

        if (Array.isArray(patch.categories)) db.categories = mergeByIdForTenant(db.categories, patch.categories, delMap.categories);
        if (Array.isArray(patch.units)) db.units = mergeByIdForTenant(db.units, patch.units, delMap.units);
        if (Array.isArray(patch.products)) {
          const existingTenantProducts = db.products.filter((p) => p.tenantId === tenantId);
          const candidateProducts = mergeByIdForTenant(existingTenantProducts, patch.products, delMap.products);
          const tenantUnits = db.units.filter((u) => u.tenantId === tenantId);
          const bcConflict = findBarcodeConflict(candidateProducts, existingTenantProducts, tenantUnits);
          if (bcConflict) {
            results.push({
              uuid: item.uuid,
              status: 'conflict',
              message: `الباركود مستخدم مسبقًا في: ${bcConflict.conflictLabel}`,
            });
            continue;
          }
          db.products = mergeByIdForTenant(db.products, patch.products, delMap.products);
        }
        if (Array.isArray(patch.salesReps)) db.salesReps = mergeByIdForTenant(db.salesReps || [], patch.salesReps, delMap.salesReps);
        if (Array.isArray(patch.salesRepCommissionSchemes)) {
          db.salesRepCommissionSchemes = mergeByIdForTenant(
            db.salesRepCommissionSchemes || [],
            patch.salesRepCommissionSchemes,
            delMap.salesRepCommissionSchemes
          );
        }
        if (Array.isArray(patch.customers)) db.customers = mergeByIdForTenant(db.customers, patch.customers, delMap.customers);
        if (Array.isArray(patch.quotations)) {
          db.quotations = mergeByIdForTenant(
            (db.quotations || []) as Array<{ id: string; tenantId: string } & Record<string, unknown>>,
            patch.quotations as Array<{ id: string; tenantId: string } & Record<string, unknown>>,
            delMap.quotations
          );
        }
        if (Array.isArray(patch.loyaltyTxs)) {
          db.loyaltyTxs = mergeByIdForTenant(
            (db.loyaltyTxs || []) as Array<{ id: string; tenantId: string } & Record<string, unknown>>,
            patch.loyaltyTxs as Array<{ id: string; tenantId: string } & Record<string, unknown>>,
            delMap.loyaltyTxs
          );
        }
        if (Array.isArray(patch.suppliers)) db.suppliers = mergeByIdForTenant(db.suppliers, patch.suppliers, delMap.suppliers);
        if (Array.isArray(patch.purchases)) db.purchases = mergeByIdForTenant(db.purchases, patch.purchases, delMap.purchases);
        if (Array.isArray(patch.purchaseOrders)) db.purchaseOrders = mergeByIdForTenant(db.purchaseOrders || [], patch.purchaseOrders, delMap.purchaseOrders);
        if (Array.isArray(patch.warehouseInvoices)) db.warehouseInvoices = mergeByIdForTenant(db.warehouseInvoices, patch.warehouseInvoices, delMap.warehouseInvoices);
        if (Array.isArray(patch.productBatches)) db.productBatches = mergeByIdForTenant(db.productBatches || [], patch.productBatches, delMap.productBatches);
        if (Array.isArray(patch.serialRecords)) db.serialRecords = mergeByIdForTenant(db.serialRecords || [], patch.serialRecords, delMap.serialRecords);
        if (Array.isArray(patch.expenses)) db.expenses = mergeByIdForTenant(db.expenses, patch.expenses, delMap.expenses);
        if (Array.isArray(patch.accountingVouchers)) db.accountingVouchers = mergeByIdForTenant(db.accountingVouchers, patch.accountingVouchers, delMap.accountingVouchers);
        if (Array.isArray(patch.installmentPlans)) db.installmentPlans = mergeByIdForTenant(db.installmentPlans || [], patch.installmentPlans, delMap.installmentPlans);
        if (Array.isArray(patch.shifts)) db.shifts = mergeByIdForTenant(db.shifts, patch.shifts, delMap.shifts);
        if (Array.isArray(patch.invoices)) db.invoices = mergeByIdForTenant(db.invoices, patch.invoices, delMap.invoices);
        if (Array.isArray(patch.storeOrders)) db.storeOrders = mergeByIdForTenant(db.storeOrders || [], patch.storeOrders, delMap.storeOrders);
        if (Array.isArray(patch.driverSettlements)) db.driverSettlements = mergeByIdForTenant(db.driverSettlements || [], patch.driverSettlements, delMap.driverSettlements);
        if (Array.isArray(patch.labelTemplates)) db.labelTemplates = mergeByIdForTenant(db.labelTemplates, patch.labelTemplates, delMap.labelTemplates);
        if (Array.isArray(patch.notifications)) db.notifications = mergeByIdForTenant(db.notifications, patch.notifications, delMap.notifications);
        if (Array.isArray(patch.conflicts)) db.conflicts = mergeByIdForTenant(db.conflicts, patch.conflicts, delMap.conflicts);

        const sensitiveKeys = ['products', 'tenants', 'shifts', 'invoices', 'purchases', 'warehouseInvoices'];
        const touchedSensitive = Object.keys(patch).some((k) => sensitiveKeys.includes(k));
        if (hasConcurrentDrift && touchedSensitive) {
          const conflict: ConflictRecord = {
            id: `cnf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
            tenantId,
            uuid: item.uuid,
            entityType: 'state_patch',
            reason: `تعديل متزامن من جهاز آخر قبل وصول التحديث المحلي (${wrapper.actionLabel || Object.keys(patch).join('، ')})`,
            localSummary: `عملية أوفلاين من جهاز ${item.deviceId} (النسخة المتوقعة ${expectedRev} مقابل ${currentRev})`,
            serverResolution: 'تم دمج السجلات الجديدة بالمعرّف دون حذف بيانات الأجهزة الأخرى مع اعتماد الخادم كمرجع نهائي.',
            resolved: false,
            createdAt: new Date().toISOString(),
          };
          db.conflicts.unshift(conflict);
          db.processedIdempotencyKeys[item.uuid] = { invoiceId: item.uuid, createdAt: new Date().toISOString() };
          touchedState = true;
          results.push({ uuid: item.uuid, status: 'conflict', message: conflict.reason });
          continue;
        }

        touchedState = true;
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: item.uuid, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تمت مزامنة التعديلات المحلية بنجاح.' });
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
            id: `cnf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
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
          touchedState = true;
          db.processedIdempotencyKeys[item.uuid] = { invoiceId: inv.id, createdAt: new Date().toISOString() };
          results.push({ uuid: item.uuid, status: 'conflict', message: conflict.reason });
          continue;
        }

        const numberingType = resolveInvoiceTypeForNumbering({
          type: inv.type,
          invoiceCategory: inv.invoiceCategory,
        });
        const { rule: activeRule, isExplicitlyConfigured } = getInvoiceNumberingRuleFromSettings(
          numberingType,
          tenant?.settings,
          db.storeSettings?.[tenantId]
        );
        const rawClientNum = String(inv.invoiceNumber || '').trim();
        const offlineNum = String(inv.offlineInvoiceNumber || rawClientNum).trim();
        const hasCollision =
          rawClientNum.length > 0 &&
          db.invoices.some((i) => i.tenantId === tenantId && i.invoiceNumber === rawClientNum);
        const matchedDigits = rawClientNum ? extractDigitsMatchingRule(rawClientNum, activeRule) : null;
        const conformsToRule = isExplicitlyConfigured ? matchedDigits !== null : rawClientNum.length > 0;

        let finalInvoiceNumber = rawClientNum;
        let finalOfflineNumber: string | undefined = undefined;

        if (singleInvoiceNumberMode) {
          if (!hasCollision && conformsToRule && rawClientNum) {
            finalInvoiceNumber = rawClientNum;
            if (matchedDigits) {
              await runWithInvoiceNumberLock(tenantId, numberingType, async () => {
                db.invoiceNumberSequences = db.invoiceNumberSequences || {};
                db.invoiceNumberSequences[tenantId] = db.invoiceNumberSequences[tenantId] || {};
                const prevLast = db.invoiceNumberSequences[tenantId][numberingType]?.lastNumber;
                if (!prevLast || compareNumericStrings(matchedDigits, prevLast) > 0) {
                  db.invoiceNumberSequences[tenantId][numberingType] = {
                    lastNumber: matchedDigits,
                    updatedAt: new Date().toISOString(),
                  };
                }
              });
            }
          } else {
            const allocated = await allocateNextInvoiceNumberAtomic(tenantId, numberingType);
            finalInvoiceNumber = allocated.invoiceNumber;
            finalOfflineNumber = offlineNum || undefined;
            console.warn(
              `[sync] Reassigned offline invoice ${offlineNum || inv.id} -> ${finalInvoiceNumber} (collision=${hasCollision}, conformsToRule=${conformsToRule})`
            );
          }
        } else {
          finalOfflineNumber = offlineNum || undefined;
          const allocated = await allocateNextInvoiceNumberAtomic(tenantId, numberingType);
          finalInvoiceNumber = allocated.invoiceNumber;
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

        // Reconcile server stock + batches + serials for this offline invoice
        if (syncedInv.status === 'completed') {
          const tenantWarehouses = (db.warehouses || []).filter((w) => w.tenantId === tenantId);
          const stockShortages: string[] = [];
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
                const resStock = applyWarehouseStockChange(
                  v,
                  tenantWarehouses,
                  syncedInv.branchId,
                  syncedInv.warehouseId,
                  delta,
                  { allowNegative: true }
                );
                if (syncedInv.type === 'sale' && !allowNegativeStock && resStock.newQty < -0.0001) {
                  stockShortages.push(`${prod.name} (${v.name}): المتاح كان ${resStock.previousQty} والمباع ${qtyTotal}`);
                }
                return resStock.variant;
              }),
            };
          });

          if (stockShortages.length > 0) {
            db.conflicts.unshift({
              id: `cnf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
              tenantId,
              uuid: `${item.uuid}_stock`,
              entityType: 'stock',
              reason: `تعارض رصيد مخزون عند مزامنة فاتورة أوفلاين ${finalInvoiceNumber}`,
              localSummary: stockShortages.join(' | '),
              serverResolution: 'تم اعتماد الفاتورة لحفظ العملية المالية، وتسجيل العجز بالسالب للمراجعة والتسوية المخزنية.',
              resolved: false,
              createdAt: new Date().toISOString(),
            });
          }

          // Reconcile FEFO batches & serial numbers
          const batchDeltas = new Map<string, number>();
          const serialUpdates = new Map<string, 'sold' | 'returned'>();
          for (const it of syncedInv.items) {
            if (it.batchId) {
              const prev = batchDeltas.get(it.batchId) || 0;
              batchDeltas.set(it.batchId, prev + (syncedInv.type === 'return' ? it.qty : -it.qty));
            }
            if (Array.isArray(it.serialIds) && it.serialIds.length > 0) {
              for (const sid of it.serialIds) {
                serialUpdates.set(sid, syncedInv.type === 'return' ? 'returned' : 'sold');
              }
            }
          }
          if (batchDeltas.size > 0 && Array.isArray(db.productBatches)) {
            db.productBatches = db.productBatches.map((b) => {
              if (b.tenantId !== tenantId) return b;
              const delta = batchDeltas.get(b.id);
              if (!delta) return b;
              return { ...b, qty: Math.max(0, Number((b.qty + delta).toFixed(3))) };
            });
          }
          if (serialUpdates.size > 0 && Array.isArray(db.serialRecords)) {
            const serialConflicts: string[] = [];
            db.serialRecords = db.serialRecords.map((sr) => {
              if (sr.tenantId !== tenantId) return sr;
              const nextStatus = serialUpdates.get(sr.id);
              if (!nextStatus) return sr;
              if (nextStatus === 'sold' && sr.status === 'sold' && sr.invoiceRef && sr.invoiceRef !== finalInvoiceNumber) {
                serialConflicts.push(`${sr.serialNumber} (مسجل مسبقاً على ${sr.invoiceRef})`);
              }
              return {
                ...sr,
                status: nextStatus === 'returned' ? 'in_stock' : 'sold',
                invoiceRef: finalInvoiceNumber,
                customerName: syncedInv.customerName || sr.customerName,
              };
            });
            if (serialConflicts.length > 0) {
              db.conflicts.unshift({
                id: `cnf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
                tenantId,
                uuid: `${item.uuid}_serial`,
                entityType: 'stock',
                reason: `ازدواج بيع أرقام تسلسلية أوفلاين في الفاتورة ${finalInvoiceNumber}`,
                localSummary: serialConflicts.join(' | '),
                serverResolution: 'تم ربط السيريال بآخر فاتورة وصلت للخادم وتوثيق التنبيه للمراجعة.',
                resolved: false,
                createdAt: new Date().toISOString(),
              });
            }
          }
        }

        // Reconcile Shift details (totals, expectedCash, invoiceCount, events) idempotently
        if (serverShift && serverShift.branchId === syncedInv.branchId && syncedInv.status === 'completed') {
          const eventId = `ev_${syncedInv.uuid}`;
          const alreadyCounted = serverShift.events.some((ev) => ev.id === eventId);
          if (!alreadyCounted) {
            const isRet = syncedInv.type === 'return';
            const tenantPms = db.paymentMethods.filter((m) => m.tenantId === tenantId);
            const cashPaid =
              syncedInv.invoiceCategory === 'credit' || syncedInv.invoiceCategory === 'cash_under_collection'
                ? 0
                : syncedInv.payments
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

        touchedState = true;
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: syncedInv.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تمت مزامنة الفاتورة وربطها بالوردية بنجاح' });
      }
    }

    const delayedItemsCount = items.filter((it) => {
      const ts = Date.parse(it.createdAt || '');
      return Number.isFinite(ts) && Date.now() - ts > 30 * 60_000;
    }).length;
    if (delayedItemsCount > 0) {
      dispatchP6Notification(tenantId, 'sync.pending_timeout', {
        title: `تأخر مزامنة عمليات معلّقة (${delayedItemsCount})`,
        body: `تم استلام ${delayedItemsCount} عملية كانت معلّقة لأكثر من 30 دقيقة.`,
        url: '/notifications',
        branchId: callerUser?.branchId || null,
      });
    }
    const conflictCount = results.filter((r) => r.status === 'conflict').length;
    if (conflictCount > 0) {
      dispatchP6Notification(tenantId, 'sync.failed', {
        title: `تعارض أثناء المزامنة (${conflictCount})`,
        body: `تم تسجيل ${conflictCount} تعارض أثناء مزامنة عمليات الأوفلاين.`,
        url: '/notifications',
        branchId: callerUser?.branchId || null,
      });
    }
    const nextRev = touchedState ? bumpTenantRevision(tenantId) : getTenantRevision(tenantId);
    saveStore();
    for (const sInv of syncedInvoices) {
      const evKey = sInv.type === 'return' ? 'invoice.return.created' : 'invoice.created';
      triggerWebhookAsync(tenantId, evKey, {
        id: sInv.id,
        invoiceNumber: sInv.invoiceNumber,
        offlineInvoiceNumber: sInv.offlineInvoiceNumber,
        type: sInv.type,
        netTotal: sInv.netTotal,
        branchId: sInv.branchId,
        createdAt: sInv.createdAt,
      });
      if (sInv.type === 'return') {
        dispatchP6Notification(tenantId, 'invoice.return.created', {
          title: `مرتجع مبيعات (مزامنة): ${sInv.invoiceNumber}`,
          body: `تمت مزامنة فاتورة مرتجع بقيمة ${sInv.netTotal}`,
          url: `/sales/invoice/${sInv.id}`,
          branchId: sInv.branchId || null,
          amount: sInv.netTotal,
        });
      }
      if (sInv.status === 'completed') {
        for (const it of sInv.items) {
          const prod = db.products.find((p) => p.id === it.productId && p.tenantId === tenantId);
          const variant = prod?.variants?.find((v) => v.id === it.variantId);
          const qty = variant ? Number(variant.stockByBranch?.[sInv.branchId] ?? 0) : null;
          if (qty !== null && qty <= 5) {
            triggerWebhookAsync(tenantId, 'stock.low', {
              productId: prod!.id,
              productName: prod!.name,
              variantId: variant!.id,
              branchId: sInv.branchId,
              qty,
            });
            dispatchP6Notification(tenantId, 'stock.low', {
              title: `انخفاض مخزون: ${prod!.name}`,
              body: `الرصيد المتاح في الفرع أصبح ${qty}`,
              url: '/inventory',
              branchId: sInv.branchId || null,
              qty,
            });
          }
        }
      }
    }
    if (touchedState) {
      broadcastTenantEvent(tenantId, 'state.updated', {
        revision: nextRev,
        keys: ['sync'],
        actorId: callerUser?.id || 'sync',
      });
    }
    res.json({
      success: true,
      revision: nextRev,
      results,
      syncedInvoices,
      updatedShifts: Array.from(updatedShiftsMap.values()),
      conflicts: db.conflicts.filter((c) => c.tenantId === tenantId),
    });
  });

  app.post('/api/v1/conflicts/:conflictId/resolve', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
    const caller = requireVerifiedSession(req, res, tenantId);
    if (!caller) return;
    const { conflictId } = req.params;
    const idx = db.conflicts.findIndex((c) => c.id === conflictId && c.tenantId === tenantId);
    if (idx === -1) {
      res.status(404).json({ success: false, message: 'سجل التعارض غير موجود.' });
      return;
    }
    db.conflicts[idx] = { ...db.conflicts[idx], resolved: true };
    const nextRev = bumpTenantRevision(tenantId);
    saveStore();
    broadcastTenantEvent(tenantId, 'state.updated', {
      revision: nextRev,
      keys: ['conflicts'],
      actorId: caller.id,
    });
    res.json({
      success: true,
      revision: nextRev,
      data: db.conflicts[idx],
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
  app.get('/api/v1/install/status', (req, res) => {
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

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const httpsActive = Boolean(req.secure || forwardedProto === 'https');
    const cspEnforced = process.env.CSP_REPORT_ONLY !== 'true';
    const runtimeBuildDisabled = process.env.ALLOW_RUNTIME_BUILD !== 'true';
    const passengerBaseUri = String(process.env.PASSENGER_BASE_URI || '').trim();
    const forwardedPrefix = String(req.headers['x-forwarded-prefix'] || '').trim();
    const isSubfolder = Boolean(
      (passengerBaseUri && passengerBaseUri !== '/') ||
        (forwardedPrefix && forwardedPrefix !== '/')
    );

    res.json({
      success: true,
      installed,
      installedAt: lock?.installedAt || null,
      appName: 'A33maly',
      nodeVersion: process.version,
      dataDir: DATA_DIR,
      resolvedFrom: effectiveDataDirState.resolvedFrom,
      insideBuildDir: effectiveDataDirState.insideBuildDir,
      dataWritable,
      fallbackActive: !dataDirState.writable && effectiveDataDirWritable,
      envWritable,
      distBuilt: fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')),
      serverJsExists: fs.existsSync(path.resolve(__dirname, 'server.js')),
      port: Number(process.env.PORT || 3000),
      httpsActive,
      trustProxy: app.get('trust proxy'),
      hasForwardedFor: Boolean(req.headers['x-forwarded-for']),
      cspEnforced,
      runtimeBuildDisabled,
      securityFlags: {
        hardening: isSecurityHardeningEnabled(),
        legacy: isSecurityLegacyMode(),
        strictAuth: isStrictAuthEnabled(),
        ttl: getSessionTtlMs() > 0,
        csp: cspEnforced,
        runtimeBuild: runtimeBuildDisabled,
      },
      isSubfolder,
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
        resolvedHost: mysqlTest.resolvedHost,
        fallbackUsed: Boolean(mysqlTest.fallbackUsed),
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
    const wasInstalled = isServerInstalled();
    if (wasInstalled) {
      const caller = requireVerifiedSession(req, res, undefined, ['super_admin']);
      if (!caller) return;
    }
    const body = req.body as {
      reconnectExisting?: boolean;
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

    const reconnectExisting = Boolean(body.reconnectExisting);
    const companyName = String(body.company?.name || '').trim();
    const adminName = String(body.admin?.name || '').trim();
    const adminEmail = String(body.admin?.email || '').trim();
    const adminPin = String(body.admin?.pin || '').trim();
    const adminPassword = String(body.admin?.password || '');

    if (!reconnectExisting) {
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
    }

    const dbConfig: DbConfigRecord = {
      driver: body.db?.driver || 'file',
      host: String(body.db?.host || 'localhost').trim(),
      port: Number(body.db?.port) || (body.db?.driver === 'postgres' ? 5432 : 3306),
      database: String(body.db?.database || 'a33maly_pos').trim(),
      username: String(body.db?.username || 'root').trim(),
      password: String(body.db?.password || ''),
      prefix:
        body.db?.prefix !== undefined ? String(body.db.prefix).trim() : 'a33_',
      socketPath: String(body.db?.socketPath || '').trim(),
    };

    let existingRemoteStore: PersistedStore | null = null;
    let existingRemoteLock: Partial<InstallLockRecord> | null = null;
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
      if (dbConfig.host.toLowerCase() === 'localhost' && mysqlCheck.resolvedHost === '127.0.0.1') {
        dbConfig.host = '127.0.0.1';
      }
      // Always inspect target MySQL before wiping — never destroy an existing installation!
      try {
        const remote = await loadStateFromMysql(dbConfig);
        if (remote.storePayload) {
          const parsedRemote = JSON.parse(remote.storePayload) as PersistedStore;
          const normalized = normalizePersistedStore(parsedRemote).store;
          if (hasMeaningfulStoreData(normalized)) {
            existingRemoteStore = normalized;
          }
        }
        if (remote.installLockPayload) {
          const parsedLock = JSON.parse(remote.installLockPayload) as Partial<InstallLockRecord>;
          if (parsedLock.installed) {
            existingRemoteLock = parsedLock;
          }
        }
      } catch {
        // Fresh database without tables yet — safe to proceed
      }
    }

    const existingLocalData = hasMeaningfulStoreData(db);
    const hasExistingData = Boolean(existingRemoteStore || existingRemoteLock?.installed || existingLocalData);

    // Safe recovery path: reconnect to existing database/store WITHOUT overwriting a single row
    if (reconnectExisting && hasExistingData) {
      if (existingRemoteStore) {
        db = existingRemoteStore;
      }
      const lock: InstallLockRecord = {
        installed: true,
        appName: existingRemoteLock?.appName || 'A33maly',
        installedAt: existingRemoteLock?.installedAt || new Date().toISOString(),
        dbDriver: dbConfig.driver,
      };
      const lockJson = JSON.stringify(lock, null, 2);
      try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(DB_CONFIG_PATH, JSON.stringify(dbConfig, null, 2), 'utf-8');
        fs.writeFileSync(INSTALL_LOCK_PATH, lockJson, 'utf-8');
      } catch (err) {
        console.warn('Warning writing local recovery config files:', err);
      }

      let existingEnv: Record<string, string> = {};
      try {
        if (fs.existsSync(ENV_PATH)) {
          existingEnv = dotenv.parse(fs.readFileSync(ENV_PATH, 'utf-8'));
        }
      } catch {
        existingEnv = {};
      }
      const mergedEnv: Record<string, string> = {
        ...existingEnv,
        NODE_ENV: 'production',
        APP_NAME: 'A33maly',
        INSTALLED: 'true',
        DB_CONNECTION: dbConfig.driver,
        DB_HOST: dbConfig.host,
        DB_PORT: String(dbConfig.port),
        DB_DATABASE: dbConfig.database,
        DB_USERNAME: dbConfig.username,
        DB_PASSWORD: dbConfig.password || '',
        DB_PREFIX: dbConfig.prefix !== undefined ? dbConfig.prefix : 'a33_',
        ALLOW_RUNTIME_BUILD: 'false',
      };
      if (dbConfig.socketPath) mergedEnv.DB_SOCKET = dbConfig.socketPath;
      const formatRecoveryEnv = (k: string, v: string) => {
        const s = String(v ?? '');
        return s === '' || /[\s#"']/.test(s) ? `${k}="${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : `${k}=${s}`;
      };
      try {
        fs.writeFileSync(
          ENV_PATH,
          `${Object.entries(mergedEnv).map(([k, v]) => formatRecoveryEnv(k, v)).join('\n')}\n`,
          'utf-8'
        );
      } catch (err) {
        console.warn('Warning writing recovered .env:', err);
      }
      for (const [k, v] of Object.entries(mergedEnv)) {
        if (k === 'NODE_ENV') continue;
        process.env[k] = v;
      }
      if (dbConfig.driver === 'mysql') {
        mysqlInstalledFlag = true;
      }
      // Refresh local snapshot from existing DB without mutating MySQL rows
      try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(STORE_PATH, JSON.stringify(db, null, 2), 'utf-8');
      } catch {
        // ignore
      }
      res.json({
        success: true,
        reconnected: true,
        message: 'تمت إعادة الربط بالبيانات الموجودة بنجاح مع الاحتفاظ بجميع السجلات دون حذف أي شيء.',
        data: {
          installed: true,
          installedAt: lock.installedAt,
          reconnected: true,
          tenantsCount: db.tenants.length,
          invoicesCount: db.invoices.length,
          productsCount: db.products.length,
        },
      });
      return;
    }

    // Refuse destructive clean-store overwrite if existing data was found during an uninstalled boot!
    if (!wasInstalled && hasExistingData) {
      res.status(409).json({
        success: false,
        code: 'EXISTING_DATA_DETECTED',
        message:
          'تم اكتشاف بيانات قائمة بالفعل في قاعدة البيانات أو الخادم! لمنع حذف بياناتك، تم إيقاف إنشاء قاعدة فارغة. اضغط «إعادة الربط الآمن» لاستعادة النظام بجميع بياناته دون فقدان أي سجل.',
      });
      return;
    }

    // On truly fresh installation only (zero existing data locally or in MySQL), initialize a clean store
    if (!wasInstalled) {
      db = createCleanProductionStore(companyName);
    }

    // Update primary Tenant with company profile & logo
    const primaryTenant = db.tenants[0] || createCleanProductionStore(companyName).tenants[0];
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
        printerIp: '',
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
      if (!wasInstalled) {
        db.warehouses = [buildDefaultWarehouseForBranch(updatedBranch)];
      }
    }

    // Create or update Super Admin user (never store plaintext PIN on disk/DB)
    const existingSuperIdx = db.users.findIndex((u) => u.role === 'super_admin' && u.tenantId === updatedTenant.id);
    const superAdminId = existingSuperIdx >= 0 ? db.users[existingSuperIdx].id : `usr_super_${Date.now().toString(36)}`;
    const baseCustomPerms =
      existingSuperIdx >= 0
        ? db.users[existingSuperIdx].customPermissions
        : undefined;
    const superAdminUser = {
      ...(existingSuperIdx >= 0 ? db.users[existingSuperIdx] : {}),
      id: superAdminId,
      tenantId: updatedTenant.id,
      branchId: 'all',
      name: adminName,
      email: adminEmail,
      pinCode: '',
      pinHash: hashUserPin(adminPin),
      ...(adminPassword ? { passwordHash: hashUserPin(adminPassword), authMode: 'both' as const } : { authMode: 'pin' as const }),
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

    const formatEnvLine = (key: string, val: string): string => {
      const str = String(val ?? '');
      if (str === '' || /[\s#"']/.test(str)) {
        return `${key}="${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      }
      return `${key}=${str}`;
    };

    let existingEnv: Record<string, string> = {};
    try {
      if (fs.existsSync(ENV_PATH)) {
        existingEnv = dotenv.parse(fs.readFileSync(ENV_PATH, 'utf-8'));
      }
    } catch {
      existingEnv = {};
    }

    const reqProto =
      String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim() ||
      req.protocol ||
      'https';
    const reqHost =
      String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim() ||
      String(req.get('host') || '').trim();
    const inferredAppUrl = reqHost ? `${reqProto}://${reqHost}` : '';
    const existingAppUrl =
      existingEnv.APP_URL && existingEnv.APP_URL !== 'MY_APP_URL'
        ? existingEnv.APP_URL
        : process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
          ? process.env.APP_URL
          : '';

    const mergedEnv: Record<string, string> = {
      ...existingEnv,
      NODE_ENV: 'production',
      APP_NAME: 'A33maly',
      APP_PORT: String(Number(process.env.PORT || 3000)),
      INSTALLED: 'true',
      DB_CONNECTION: dbConfig.driver,
      DB_HOST: dbConfig.host,
      DB_PORT: String(dbConfig.port),
      DB_DATABASE: dbConfig.database,
      DB_USERNAME: dbConfig.username,
      DB_PASSWORD: dbConfig.password || '',
      DB_PREFIX: dbConfig.prefix !== undefined ? dbConfig.prefix : 'a33_',
      SECURITY_HARDENING: 'true',
      SECURITY_LEGACY_MODE: 'false',
      SECURITY_STRICT_AUTH: 'true',
      SESSION_TTL_MINUTES: existingEnv.SESSION_TTL_MINUTES || process.env.SESSION_TTL_MINUTES || '60',
      CSP_REPORT_ONLY: 'false',
      ALLOW_RUNTIME_BUILD: 'false',
    };

    if (existingAppUrl || inferredAppUrl) {
      mergedEnv.APP_URL = existingAppUrl || inferredAppUrl;
    }
    if (dbConfig.socketPath) {
      mergedEnv.DB_SOCKET = dbConfig.socketPath;
    } else {
      delete mergedEnv.DB_SOCKET;
    }
    if (adminPassHash) {
      mergedEnv.ADMIN_PASS_SHA256 = adminPassHash;
    }

    const envContent = Object.entries(mergedEnv)
      .map(([k, v]) => formatEnvLine(k, v))
      .join('\n');
    try {
      fs.writeFileSync(ENV_PATH, `${envContent}\n`, 'utf-8');
    } catch (err) {
      console.warn('Warning writing .env:', err);
    }

    // Update process.env in memory immediately so no restart is required to apply installed config
    for (const [k, v] of Object.entries(mergedEnv)) {
      if (k === 'NODE_ENV') continue; // keep running middleware mode consistent until process reload
      process.env[k] = v;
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

    if (isHostingerSharedEnv()) {
      res.on('finish', () => {
        try {
          const tmpDir = path.resolve(__dirname, 'tmp');
          if (!fs.existsSync(tmpDir)) {
            fs.mkdirSync(tmpDir, { recursive: true });
          }
          const restartFile = path.join(tmpDir, 'restart.txt');
          fs.writeFileSync(restartFile, `${new Date().toISOString()}\n`, 'utf-8');
        } catch (restartErr) {
          console.warn('Warning touching tmp/restart.txt for Passenger:', restartErr);
        }
      });
    }

    const { pinHash: _omitPinHash, passwordHash: _omitPasswordHash, ...safeAdminUser } = superAdminUser;
    res.json({
      success: true,
      message: 'تم إكمال تنصيب نظام A33maly وتجهيز قاعدة البيانات بنجاح.',
      data: {
        installed: true,
        installedAt: lock.installedAt,
        tenant: updatedTenant,
        adminUser: safeAdminUser,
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

  app.get('/api/v1/hosting/download-prebuild', rateLimiter, async (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    try {
      const distDir = path.resolve(__dirname, 'dist');
      const distIndex = path.join(distDir, 'index.html');
      if (!fs.existsSync(distIndex)) {
        res.status(404).json({
          success: false,
          code: 'PREBUILD_NOT_FOUND',
          message: 'لا يوجد بناء مسبق (dist/) متاح حالياً للتحميل.',
        });
        return;
      }
      const zip = new JSZip();
      for (const filePath of collectFilesRecursive(distDir)) {
        const rel = path.relative(__dirname, filePath).replace(/\\/g, '/');
        zip.file(rel, fs.readFileSync(filePath));
      }
      zip.file(
        'PREBUILD_README.txt',
        [
          'A33maly Prebuilt Frontend Bundle (prebuilt-only)',
          '-----------------------------------------------',
          'This archive contains ONLY the compiled frontend static assets (dist/).',
          'To generate a complete Hostinger Node.js release package (dist + server.js + app.js + public + package.json),',
          'run `npm run package:release` in CI/local dev or download `/api/v1/hosting/package.zip` with ALLOW_RUNTIME_BUILD=true.',
          '',
        ].join('\n')
      );
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('X-Package-Type', 'prebuilt-only');
      res.setHeader('Content-Disposition', 'attachment; filename="a33maly-prebuild-dist.zip"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'تعذر تجهيز حزمة البناء المسبق.',
      });
    }
  });

  app.get('/api/v1/hosting/package.zip', rateLimiter, async (req, res) => {
    const caller = requireVerifiedSession(req, res, undefined, ['super_admin', 'tenant_admin']);
    if (!caller) return;
    if (process.env.ALLOW_RUNTIME_BUILD !== 'true') {
      logSecurityEvent('runtime_build_blocked', { userId: caller.id, ip: req.ip });
      res.status(503).json({
        success: false,
        code: 'RUNTIME_BUILD_DISABLED',
        message: 'تم تعطيل البناء المباشر على الخادم لأسباب أمنية. استخدم /api/v1/hosting/download-prebuild أو فعّل ALLOW_RUNTIME_BUILD=true في بيئة موثوقة.',
      });
      return;
    }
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

        // Include compiled frontend dist/ and static PWA public/ assets
        addFolderToZip('dist');
        addFolderToZip('public');

        // Add Hostinger Shared Hosting pure Node.js entry points (`server.js` + `app.js` matching repo `export default app`)
        zip.file('server.js', bundledServerCode);
        const repoAppJsPath = path.resolve(__dirname, 'app.js');
        const appJsContent = fs.existsSync(repoAppJsPath)
          ? fs.readFileSync(repoAppJsPath, 'utf-8')
          : "if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';\nimport app from './server.js';\n\nexport default app;\n";
        zip.file('app.js', appJsContent);

        // Include complete MySQL DDL SQL file for Hostinger phpMyAdmin reference or manual import
        const mysqlTableCount = getMysqlTableCount('a33_');
        zip.file('database/a33maly_mysql_schema.sql', generateMysqlSchemaSql('a33_'));

        // Hostinger-friendly .env.example including the 6 security flags + external DATA_DIR
        zip.file(
          '.env.example',
          [
            'NODE_ENV=production',
            'APP_NAME="A33maly"',
            'PORT=3000',
            'APP_URL="https://subdomain.example.com"',
            'DATA_DIR=""',
            '',
            '# Hostinger Shared Hosting MySQL Settings (hPanel -> Databases -> MySQL Databases)',
            'DB_CONNECTION=mysql',
            'DB_HOST=localhost',
            'DB_PORT=3306',
            'DB_DATABASE=u123456789_a33maly',
            'DB_USERNAME=u123456789_admin',
            'DB_PASSWORD=',
            'DB_PREFIX=a33_',
            '',
            '# Security hardening flags (enabled by default in production)',
            'SECURITY_HARDENING="true"',
            'SECURITY_LEGACY_MODE="false"',
            'SECURITY_STRICT_AUTH="true"',
            'SESSION_TTL_MINUTES="60"',
            'CSP_REPORT_ONLY="false"',
            'ALLOW_RUNTIME_BUILD="false"',
            '',
          ].join('\n')
        );

        // Prepare Hostinger-optimized package.json (lightweight runtime dependencies only — no Vite/Rust/TypeScript)
        const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as {
          name?: string;
          version?: string;
          dependencies?: Record<string, string>;
        };
        const serverRuntimeNames = ['dotenv', 'express', 'helmet', 'jszip', 'mysql2', 'web-push'];
        const runtimeDeps: Record<string, string> = {};
        for (const depName of serverRuntimeNames) {
          if (pkg.dependencies?.[depName]) {
            runtimeDeps[depName] = pkg.dependencies[depName];
          }
        }
        const hostingPkg = {
          name: 'a33maly-pos',
          version: pkg.version || '1.0.0',
          private: true,
          type: 'module',
          main: 'server.js',
          engines: { node: '>=22.0.0' },
          scripts: {
            start: 'NODE_ENV=production node server.js',
          },
          dependencies: runtimeDeps,
        };
        zip.file('package.json', JSON.stringify(hostingPkg, null, 2) + '\n');

        // Add Arabic Hostinger Shared Hosting Deployment Guide
        const deployGuide = `# دليل رفع وتشغيل تطبيق A33maly على استضافة هوستنجر المشتركة (Hostinger Shared Hosting)

## 1. تحضير النطاق وقاعدة البيانات من hPanel
1. أنشئ **Subdomain مستقل** (أو دومين جذر) وفعّل **SSL (HTTPS)**.
2. من **hPanel ← Databases ← MySQL Databases** أنشئ قاعدة بيانات ومستخدم وكلمة مرور.

## 2. رفع الحزمة وتشغيل Node.js Web App
1. ارفع ملف \`a33maly-hostinger-YYYY-MM-DD.zip\` وفك الضغط في مجلد الموقع.
2. من **hPanel ← Advanced ← Node.js**: اختر **Node 22**، **Startup File:** \`server.js\`، واضغط **Run NPM Install** ثم **Start**.

## 3. معالج التنصيب التلقائي
افتح رابط الموقع في المتصفح: يفحص المعالج الجاهزية (\`dist/\`, \`server.js\`, \`HTTPS\`)، يجرّب \`localhost\` مع تحوّل تلقائي إلى \`127.0.0.1\` لـ MySQL عند الحاجة، وينشئ الجداول (${mysqlTableCount} جدولاً) وملف \`.env\` كاملاً بمتغيرات الأمان الستة تلقائياً.
`;
        zip.file('HOSTINGER_SHARED_GUIDE_AR.md', deployGuide);

        // Strict manifest check: guarantee zero runtime data, backups, secrets, or dev files enter the ZIP
        const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
        if (!entries.includes('dist/index.html')) {
          throw new Error('dist/index.html is missing from the generated package.');
        }
        const forbiddenPrefixes = [
          'node_modules/',
          'data/',
          'backups/',
          '.git/',
          'tests/',
          '.env',
          'vite.config.',
          'tsconfig.',
        ];
        for (const entry of entries) {
          if (entry === '.env.example') continue;
          if (
            entry === 'index.html' ||
            entry.endsWith('.zip') ||
            (entry.startsWith('src/') && !entry.startsWith('dist/')) ||
            forbiddenPrefixes.some((p) => entry === p || entry.startsWith(p))
          ) {
            throw new Error(`Forbidden entry blocked from package: ${entry}`);
          }
        }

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

  // Global Express error handler so malformed JSON or oversized bodies return accurate 4xx statuses
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const httpErr = err as { status?: number; statusCode?: number; type?: string } | null;
    const status = httpErr?.status || httpErr?.statusCode;
    if (httpErr?.type === 'entity.too.large' || status === 413) {
      if (!res.headersSent) {
        res.status(413).json({
          success: false,
          code: 'PAYLOAD_TOO_LARGE',
          message: 'حجم الطلب أكبر من الحد المسموح به.',
        });
      }
      return;
    }
    if (httpErr?.type === 'entity.parse.failed' || status === 400) {
      if (!res.headersSent) {
        res.status(400).json({
          success: false,
          code: 'INVALID_JSON',
          message: 'صيغة البيانات المرسلة غير صالحة.',
        });
      }
      return;
    }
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

export { app };
export default app;
