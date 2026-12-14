import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { AppSeedBundle, INITIAL_SEED } from './src/data/seedData';
import { ConflictRecord, Invoice, Shift } from './src/types/pos';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'mizan-store.json');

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
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedStore;
    const primaryTenantId = INITIAL_SEED.tenants[0].id;
    // Enforce single-company mode on existing persisted stores
    if (parsed.tenants && parsed.tenants.length > 1) {
      parsed.tenants = parsed.tenants.filter((t) => t.id === primaryTenantId);
      parsed.branches = (parsed.branches || []).filter((b) => b.tenantId === primaryTenantId);
      parsed.users = (parsed.users || []).filter((u) => u.tenantId === primaryTenantId);
      parsed.categories = (parsed.categories || []).filter((c) => c.tenantId === primaryTenantId);
      parsed.units = (parsed.units || []).filter((u) => u.tenantId === primaryTenantId);
      parsed.products = (parsed.products || []).filter((p) => p.tenantId === primaryTenantId);
      parsed.paymentMethods = (parsed.paymentMethods || []).filter((pm) => pm.tenantId === primaryTenantId);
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
      fs.writeFileSync(STORE_PATH, JSON.stringify(parsed, null, 2), 'utf-8');
    }
    // Ensure non-super_admin users are never assigned branchId === 'all', and backfill new fields cleanly
    let storeDirty = false;
    parsed.users = (parsed.users || []).map((u) => {
      if (u.role !== 'super_admin' && u.branchId === 'all') {
        storeDirty = true;
        return { ...u, branchId: parsed.branches?.[0]?.id || 'br_nakheel_salmiya' };
      }
      return u;
    });
    if (!Array.isArray(parsed.warehouseInvoices)) {
      parsed.warehouseInvoices = structuredClone(INITIAL_SEED.warehouseInvoices);
      storeDirty = true;
    }
    if (!Array.isArray(parsed.accountingVouchers)) {
      parsed.accountingVouchers = structuredClone(INITIAL_SEED.accountingVouchers);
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
    if (storeDirty) {
      fs.writeFileSync(STORE_PATH, JSON.stringify(parsed, null, 2), 'utf-8');
    }
    return parsed;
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

function saveStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(STORE_PATH, JSON.stringify(db, null, 2), 'utf-8');
}

// Simple sliding-window Rate Limiter per Tenant/IP
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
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
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      success: true,
      status: 'ok',
      timestamp: new Date().toISOString(),
      tenantsCount: db.tenants.length,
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
        title: 'Mizan POS External & Sync API',
        version: '1.0.0',
        description: 'Multi-Tenant Hypermarket POS RESTful API v1 (Laravel Sanctum / Idempotent Sync / ZPL Labels)',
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
    db.branches.push({
      id: `br_${body.slug}_main`,
      tenantId: id,
      name: 'الفرع الرئيسي',
      code: `${body.slug.toUpperCase().slice(0, 3)}-01`,
      phone: '+965 2000 0000',
      address: 'الفرع الرئيسي',
      printerIp: '192.168.1.200',
      active: true,
    });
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
        users: db.users.filter((u) => u.tenantId === tenantId),
        categories: db.categories.filter((c) => c.tenantId === tenantId),
        units: db.units.filter((u) => u.tenantId === tenantId),
        products: db.products.filter((p) => p.tenantId === tenantId),
        paymentMethods: db.paymentMethods.filter((pm) => pm.tenantId === tenantId),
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

  // Save full tenant state snapshot (used for smooth CRUD persistence across modules)
  app.put('/api/v1/tenant-state', rateLimiter, resolveTenant, (req, res) => {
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

    const payload = req.body as Partial<AppSeedBundle>;
    const mergeByTenant = <T extends { tenantId: string }>(existing: T[], incoming?: T[]) => {
      if (!incoming) return existing;
      return [...existing.filter((x) => x.tenantId !== tenantId), ...incoming.map((x) => ({ ...x, tenantId }))];
    };

    if (payload.tenants) {
      const updated = payload.tenants.find((t) => t.id === tenantId);
      if (updated) {
        db.tenants = db.tenants.map((t) => (t.id === tenantId ? updated : t));
      }
    }
    db.branches = mergeByTenant(db.branches, payload.branches);
    db.users = mergeByTenant(db.users, payload.users);
    db.categories = mergeByTenant(db.categories, payload.categories);
    db.units = mergeByTenant(db.units, payload.units);
    db.products = mergeByTenant(db.products, payload.products);
    db.paymentMethods = mergeByTenant(db.paymentMethods, payload.paymentMethods);
    db.customers = mergeByTenant(db.customers, payload.customers);
    db.shifts = mergeByTenant(db.shifts, payload.shifts);
    db.invoices = mergeByTenant(db.invoices, payload.invoices);
    db.suppliers = mergeByTenant(db.suppliers, payload.suppliers);
    db.purchases = mergeByTenant(db.purchases, payload.purchases);
    db.warehouseInvoices = mergeByTenant(db.warehouseInvoices, payload.warehouseInvoices);
    db.expenses = mergeByTenant(db.expenses, payload.expenses);
    db.accountingVouchers = mergeByTenant(db.accountingVouchers, payload.accountingVouchers);
    db.labelTemplates = mergeByTenant(db.labelTemplates, payload.labelTemplates);
    db.printJobs = mergeByTenant(db.printJobs, payload.printJobs);
    db.pushSubscriptions = mergeByTenant(db.pushSubscriptions, payload.pushSubscriptions);
    db.notifications = mergeByTenant(db.notifications, payload.notifications);
    db.apiKeys = mergeByTenant(db.apiKeys, payload.apiKeys);
    db.webhooks = mergeByTenant(db.webhooks, payload.webhooks);
    db.auditLogs = mergeByTenant(db.auditLogs, payload.auditLogs);
    if (payload.pushRules) db.pushRules = payload.pushRules;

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

  // External RESTful API v1: Sales with Idempotency-Key & Strict Business Rules
  app.post('/api/v1/sales', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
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
    const shift = db.shifts.find((s) => s.id === invoice.shiftId && s.tenantId === tenantId);
    if (!shift) {
      res.status(422).json({ success: false, message: 'لا يمكن البيع بدون وردية مفتوحة صالحة.' });
      return;
    }
    if (shift.status === 'closed') {
      res.status(422).json({ success: false, message: 'مرفوض: لا يمكن البيع أو التعديل على وردية مغلقة.' });
      return;
    }

    db.invoices.unshift({ ...invoice, tenantId, syncStatus: 'synced' });
    if (idemKey) {
      db.processedIdempotencyKeys[idemKey] = { invoiceId: invoice.id, createdAt: new Date().toISOString() };
    }
    saveStore();
    res.status(201).json({ success: true, data: invoice });
  });

  // Offline Sync Queue Endpoint with Conflict Detection ("Server is Final Source of Truth")
  app.post('/api/v1/sync', rateLimiter, resolveTenant, (req, res) => {
    const tenantId = (req as Request & { tenantId: string }).tenantId;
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

    const results: Array<{ uuid: string; status: 'synced' | 'duplicate' | 'conflict'; message: string }> = [];

    for (const item of items) {
      if (db.processedIdempotencyKeys[item.uuid]) {
        results.push({ uuid: item.uuid, status: 'duplicate', message: 'تمت معالجة العملية مسبقاً (Idempotent)' });
        continue;
      }

      if (item.entityType === 'shift') {
        const shift = item.payload as Shift;
        const exists = db.shifts.find((s) => s.id === shift.id);
        if (!exists) {
          db.shifts.unshift({ ...shift, tenantId });
        }
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: shift.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تم ترحيل الوردية المحلية بنجاح' });
      } else if (item.entityType === 'invoice') {
        const inv = item.payload as Invoice;
        const serverShift = db.shifts.find((s) => s.id === inv.shiftId && s.tenantId === tenantId);
        if (serverShift && serverShift.status === 'closed') {
          const conflict: ConflictRecord = {
            id: `cnf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            tenantId,
            uuid: item.uuid,
            entityType: 'invoice',
            reason: `الوردية ${serverShift.id} أُغلقت على الخادم قبل مزامنة الفاتورة ${inv.invoiceNumber}`,
            localSummary: `فاتورة أوفلاين بقيمة ${inv.netTotal} من جهاز ${item.deviceId}`,
            serverResolution: 'تم حفظ الفاتورة كمعلّقة للمراجعة دون تعديل أرصدة الوردية المغلقة (الخادم هو المصدر النهائي).',
            resolved: false,
            createdAt: new Date().toISOString(),
          };
          db.conflicts.unshift(conflict);
          db.invoices.unshift({ ...inv, tenantId, syncStatus: 'conflict' });
          db.processedIdempotencyKeys[item.uuid] = { invoiceId: inv.id, createdAt: new Date().toISOString() };
          results.push({ uuid: item.uuid, status: 'conflict', message: conflict.reason });
          continue;
        }

        const existingIdx = db.invoices.findIndex((x) => x.uuid === inv.uuid);
        if (existingIdx === -1) {
          db.invoices.unshift({ ...inv, tenantId, syncStatus: 'synced' });
        } else {
          db.invoices[existingIdx] = { ...inv, tenantId, syncStatus: 'synced' };
        }
        db.processedIdempotencyKeys[item.uuid] = { invoiceId: inv.id, createdAt: new Date().toISOString() };
        results.push({ uuid: item.uuid, status: 'synced', message: 'تمت مزامنة الفاتورة بنجاح' });
      }
    }

    saveStore();
    res.json({ success: true, results, conflicts: db.conflicts.filter((c) => c.tenantId === tenantId) });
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

  const httpServer = http.createServer(app);

  // Mount Vite middleware in development, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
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

  const PORT = 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Mizan POS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
