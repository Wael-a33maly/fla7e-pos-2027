import crypto from 'node:crypto';

// === Types ===
export interface PushSubscriptionEntity {
  id: string;
  tenantId: string;
  userId: string;
  userName: string;
  branchId: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
}

export interface P6PushRuleEntity {
  id: string;
  eventKey: string;
  label: string;
  enabled: boolean;
  targetRoles: string[];
  targetBranches: string[];
  conditions: Record<string, number | string | boolean>;
  createdAt: string;
}

export interface NotificationLogEntity {
  id: string;
  tenantId: string;
  userId: string;
  branchId: string | null;
  eventKey: string;
  payload: Record<string, unknown>;
  sentAt: string;
  error: string | null;
}

export interface WebhookConfigEntity {
  id: string;
  tenantId: string;
  url: string;
  events: string[];
  secretEncrypted: string;
  secretPreview: string;
  active: boolean;
  createdAt: string;
  lastStatus: number | null;
  lastDeliveredAt: string | null;
}

export interface WebhookDeliveryEntity {
  id: string;
  webhookId: string;
  tenantId: string;
  eventKey: string;
  payload: Record<string, unknown>;
  signature: string;
  attempt: number;
  maxAttempts: number;
  status: 'pending' | 'delivered' | 'retrying' | 'dead';
  nextRetryAt: string | null;
  httpStatus: number | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDeadLetterEntity {
  id: string;
  deliveryId: string;
  webhookId: string;
  tenantId: string;
  eventKey: string;
  payload: Record<string, unknown>;
  lastError: string;
  attempts: number;
  movedAt: string;
}

export interface VapidSettingsEntity {
  publicKey: string;
  privateKeyEncrypted: string;
  generatedAt: string;
}

// === Constants ===
export const WEBHOOK_BACKOFF_MS = [
  60_000, // 1m
  300_000, // 5m
  1_800_000, // 30m
  7_200_000, // 2h
  43_200_000, // 12h
];

export const WEBHOOK_SUPPORTED_EVENTS = [
  'invoice.created',
  'invoice.cancelled',
  'invoice.return.created',
  'shift.closed',
  'stock.low',
  'purchase.created',
  'return.created',
] as const;

export const DEFAULT_P6_PUSH_RULES: P6PushRuleEntity[] = [
  {
    id: 'pr_shift_opened',
    eventKey: 'shift.opened',
    label: 'فتح وردية جديدة',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_shift_closed',
    eventKey: 'shift.closed',
    label: 'إغلاق الوردية (Z-Report)',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_sync_failed',
    eventKey: 'sync.failed',
    label: 'فشل مزامنة العمليات',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_sync_pending_timeout',
    eventKey: 'sync.pending_timeout',
    label: 'تأخر مزامنة عمليات معلّقة (30 دقيقة)',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager'],
    targetBranches: ['all'],
    conditions: { minutes: 30 },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_stock_low',
    eventKey: 'stock.low',
    label: 'انخفاض المخزون تحت الحد الأدنى',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager', 'warehouse'],
    targetBranches: ['all'],
    conditions: { minQty: 5 },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_invoice_return_created',
    eventKey: 'invoice.return.created',
    label: 'إصدار فاتورة مرتجع بيع',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_purchase_created',
    eventKey: 'purchase.created',
    label: 'تسجيل فاتورة مشتريات',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager', 'warehouse'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_expense_threshold',
    eventKey: 'expense.threshold',
    label: 'مصروف يتجاوز الحد المحدد (1000)',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager'],
    targetBranches: ['all'],
    conditions: { threshold: 1000 },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_security_suspicious_login',
    eventKey: 'security.suspicious_login',
    label: 'محاولة دخول مشبوهة',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr_app_update_available',
    eventKey: 'app.update_available',
    label: 'توفر تحديث جديد للتطبيق',
    enabled: true,
    targetRoles: ['super_admin', 'tenant_admin', 'branch_manager', 'cashier', 'warehouse'],
    targetBranches: ['all'],
    conditions: {},
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

// === Crypto helpers (AES-256-GCM + VAPID EC P-256 + HMAC-SHA256) ===
const EPHEMERAL_SECRET = crypto.randomBytes(32);

function deriveEncryptionKey(secretOverride?: string): Buffer {
  const raw = secretOverride || process.env.APP_ENCRYPTION_KEY || process.env.VAPID_ENCRYPTION_KEY || '';
  if (raw) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  return EPHEMERAL_SECRET;
}

export function encryptSecret(plain: string, secretOverride?: string): string {
  const key = deriveEncryptionKey(secretOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(cipherText: string, secretOverride?: string): string {
  const parts = String(cipherText || '').split('.');
  if (parts.length !== 3) throw new Error('Invalid encrypted secret format');
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveEncryptionKey(secretOverride);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const out = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]);
  return out.toString('utf8');
}

export function encryptPushSubscriptionKey(plain: string, secretOverride?: string): string {
  const raw = String(plain || '').trim();
  if (!raw) return '';
  if (raw.startsWith('enc:v1:')) return raw;
  return `enc:v1:${encryptSecret(raw, secretOverride)}`;
}

export function decryptPushSubscriptionKey(stored: string, secretOverride?: string): string {
  const raw = String(stored || '').trim();
  if (!raw) return '';
  if (raw.startsWith('enc:v1:')) {
    return decryptSecret(raw.slice('enc:v1:'.length), secretOverride);
  }
  if (raw.split('.').length === 3) {
    try {
      return decryptSecret(raw, secretOverride);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function generateVapidKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const privJwk = privateKey.export({ format: 'jwk' }) as { d: string };
  const x = Buffer.from(pubJwk.x, 'base64url');
  const y = Buffer.from(pubJwk.y, 'base64url');
  const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y]);
  return {
    publicKey: uncompressed.toString('base64url'),
    privateKey: privJwk.d,
  };
}

export function signWebhookPayload(secret: string, timestampSec: number, rawBody: string): string {
  const base = `${timestampSec}.${rawBody}`;
  const digest = crypto.createHmac('sha256', secret).update(base, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

export function verifyWebhookSignature(secret: string, signatureHeader: string, rawBody: string): boolean {
  const m = String(signatureHeader || '').match(/^t=(\d+),v1=([a-f0-9]{64})$/i);
  if (!m) return false;
  const ts = Number(m[1]);
  const expected = signWebhookPayload(secret, ts, rawBody);
  const a = Buffer.from(signatureHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// === SSRF Guard for Outbound Webhooks ===
export function isSafeWebhookUrl(rawUrl: string, allowHttp = false): { ok: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'رابط Webhook غير صالح.' };
  }
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'يجب استخدام بروتوكول HTTPS لروابط Webhook.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return { ok: false, reason: 'تم حظر عنوان داخلي أو خاص لحماية الخادم.' };
  }
  return { ok: true };
}

// === Push Rule Matching Engine ===
export function evaluatePushRuleMatch(
  rule: P6PushRuleEntity,
  payload: Record<string, unknown>,
  userRole: string,
  userBranchId: string | null
): boolean {
  if (!rule.enabled) return false;
  if (rule.targetRoles.length > 0 && !rule.targetRoles.includes(userRole)) return false;
  const eventBranchId = typeof payload.branchId === 'string' ? payload.branchId : null;
  if (
    !rule.targetBranches.includes('all') &&
    eventBranchId &&
    !rule.targetBranches.includes(eventBranchId)
  ) {
    return false;
  }
  if (userRole !== 'super_admin' && userRole !== 'tenant_admin' && userBranchId && eventBranchId && userBranchId !== eventBranchId) {
    return false;
  }
  if (typeof rule.conditions.threshold === 'number') {
    const amount = Number(payload.amount ?? 0);
    if (!Number.isFinite(amount) || amount < rule.conditions.threshold) return false;
  }
  if (typeof rule.conditions.minQty === 'number') {
    const qty = Number(payload.qty ?? 0);
    if (!Number.isFinite(qty) || qty > rule.conditions.minQty) return false;
  }
  return true;
}

// === TTL Cache (60s read cache for P6-2 perf) ===
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}
const readCache = new Map<string, CacheEntry<unknown>>();

export function ttlCacheGet<T>(key: string): T | null {
  const entry = readCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    readCache.delete(key);
    return null;
  }
  return entry.value as T;
}

export function ttlCacheSet<T>(key: string, value: T, ttlMs = 60_000): void {
  readCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function ttlCacheInvalidatePrefix(prefix: string): void {
  for (const key of readCache.keys()) {
    if (key.startsWith(prefix)) readCache.delete(key);
  }
}

// === Webhook Retry / Dead-Letter Scheduler ===
export function scheduleWebhookRetry(delivery: WebhookDeliveryEntity, errMsg: string): {
  delivery: WebhookDeliveryEntity;
  deadLetter: WebhookDeadLetterEntity | null;
} {
  const now = Date.now();
  const nextAttempt = delivery.attempt + 1;
  if (nextAttempt > delivery.maxAttempts) {
    const deadDelivery: WebhookDeliveryEntity = {
      ...delivery,
      attempt: nextAttempt - 1,
      status: 'dead',
      nextRetryAt: null,
      lastError: errMsg,
      updatedAt: new Date(now).toISOString(),
    };
    const deadLetter: WebhookDeadLetterEntity = {
      id: `dl_${crypto.randomBytes(6).toString('hex')}`,
      deliveryId: delivery.id,
      webhookId: delivery.webhookId,
      tenantId: delivery.tenantId,
      eventKey: delivery.eventKey,
      payload: delivery.payload,
      lastError: errMsg,
      attempts: delivery.maxAttempts,
      movedAt: new Date(now).toISOString(),
    };
    return { delivery: deadDelivery, deadLetter };
  }
  const overrideDelay = Number(process.env.WEBHOOK_RETRY_DELAY_MS || 0);
  const delayMs =
    Number.isFinite(overrideDelay) && overrideDelay > 0
      ? overrideDelay
      : WEBHOOK_BACKOFF_MS[Math.min(WEBHOOK_BACKOFF_MS.length - 1, Math.max(0, nextAttempt - 2))];
  return {
    delivery: {
      ...delivery,
      attempt: nextAttempt,
      status: 'retrying',
      nextRetryAt: new Date(now + delayMs).toISOString(),
      lastError: errMsg,
      updatedAt: new Date(now).toISOString(),
    },
    deadLetter: null,
  };
}

// === Pruning Jobs (30d retention) ===
export function pruneOldIdempotencyKeys(
  map: Record<string, { invoiceId: string; createdAt: string }>,
  olderThanDays = 30
): { removedCount: number; remainingCount: number } {
  const cutoffMs = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
  let removedCount = 0;
  for (const key of Object.keys(map || {})) {
    const entry = map[key];
    const ts = Date.parse(entry?.createdAt || '');
    if (Number.isFinite(ts) && ts < cutoffMs) {
      delete map[key];
      removedCount += 1;
    }
  }
  return { removedCount, remainingCount: Object.keys(map || {}).length };
}

export function pruneOldDeadLetters(
  items: WebhookDeadLetterEntity[],
  olderThanDays = 30
): { kept: WebhookDeadLetterEntity[]; removedCount: number } {
  const cutoffMs = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
  const kept: WebhookDeadLetterEntity[] = [];
  let removedCount = 0;
  for (const item of items) {
    const ts = Date.parse(item.movedAt || '');
    if (Number.isFinite(ts) && ts < cutoffMs) {
      removedCount += 1;
    } else {
      kept.push(item);
    }
  }
  return { kept, removedCount };
}

// === OpenAPI 3.0 Spec Builder ===
export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'A33maly Multi-Branch POS API',
      version: '1.6.0',
      description:
        'Single-Company Multi-Branch POS RESTful API v1 with Idempotency-Key, tiered rate limiting, Web Push (VAPID), HMAC-signed Webhooks, live Dashboard SSE stream, and offline Background Sync.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: {
        SessionHeaders: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Session-ID',
        },
        TenantHeader: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Tenant-ID',
        },
      },
    },
    paths: {
      '/health': { get: { summary: 'Health check', responses: { '200': { description: 'OK' } } } },
      '/ping': {
        get: { summary: 'Lightweight connectivity ping', responses: { '204': { description: 'Reachable' } } },
        head: { summary: 'HEAD connectivity probe', responses: { '204': { description: 'Reachable' } } },
      },
      '/bootstrap': { get: { summary: 'Load workspace state (RBAC filtered)', responses: { '200': { description: 'Bundle' }, '401': { description: 'Unauthorized' } } } },
      '/products': { get: { summary: 'List & search products (60s TTL cached)', responses: { '200': { description: 'Products list' } } } },
      '/sales': { post: { summary: 'Create invoice (Idempotency-Key + atomic sequence)', responses: { '201': { description: 'Created' }, '429': { description: 'Rate Limited' } } } },
      '/sync': { post: { summary: 'Batch offline sync queue (10/min rate limit)', responses: { '200': { description: 'Synced' }, '429': { description: 'Rate Limited' } } } },
      '/settings/invoice-numbering': {
        get: { summary: 'Read invoice numbering settings', responses: { '200': { description: 'Settings' } } },
        put: { summary: 'Update invoice numbering settings (admin)', responses: { '200': { description: 'Updated' }, '403': { description: 'Forbidden' } } },
      },
      '/invoice-numbers/next': { post: { summary: 'Allocate next unlimited invoice number', responses: { '200': { description: 'Allocated' } } } },
      '/push/vapid-public-key': { get: { summary: 'Read public VAPID key', responses: { '200': { description: 'VAPID public key' } } } },
      '/push/vapid/generate': { post: { summary: 'Rotate VAPID key pair (Super Admin)', responses: { '200': { description: 'Generated' }, '403': { description: 'Forbidden' } } } },
      '/push/subscribe': { post: { summary: 'Register Web Push subscription (idempotent)', responses: { '201': { description: 'Subscribed' } } } },
      '/push/unsubscribe': { delete: { summary: 'Revoke Web Push subscription', responses: { '200': { description: 'Revoked' } } } },
      '/push/test': { post: { summary: 'Send test push notification to caller', responses: { '200': { description: 'Sent' } } } },
      '/admin/push': { get: { summary: 'List subscriptions, rules, stats & logs', responses: { '200': { description: 'Push Admin Bundle' } } } },
      '/admin/push/rules': { put: { summary: 'Update push notification rule engine', responses: { '200': { description: 'Updated' } } } },
      '/notifications': { get: { summary: 'Branch-scoped notification center', responses: { '200': { description: 'Notifications' } } } },
      '/notifications/read-all': { post: { summary: 'Mark all notifications as read', responses: { '200': { description: 'Updated' } } } },
      '/webhooks': {
        get: { summary: 'List configured webhooks (admin)', responses: { '200': { description: 'Webhooks' } } },
        post: { summary: 'Create HTTPS webhook with HMAC-SHA256 secret', responses: { '201': { description: 'Created' } } },
      },
      '/webhooks/{id}': { delete: { summary: 'Delete webhook', responses: { '200': { description: 'Deleted' } } } },
      '/webhooks/deliveries': { get: { summary: 'Webhook deliveries & dead letters', responses: { '200': { description: 'Deliveries' } } } },
      '/webhooks/test': { post: { summary: 'Dispatch signed test webhook event', responses: { '200': { description: 'Dispatched' } } } },
      '/admin/idempotency/prune': { post: { summary: 'Prune processedIdempotencyKeys older than 30d', responses: { '200': { description: 'Pruned' } } } },
      '/dashboard/summary': { get: { summary: 'Live branch/shift dashboard summary (RBAC scoped)', responses: { '200': { description: 'Summary' } } } },
      '/dashboard/stream': { get: { summary: 'SSE stream for live dashboard updates', responses: { '200': { description: 'text/event-stream' } } } },
      '/labels/print-raw': { post: { summary: 'Send raw ZPL/TSPL/EPL to thermal label printer', responses: { '200': { description: 'Dispatched' } } } },
    },
  };
}

export function buildOpenApiHtmlPage(): string {
  const spec = buildOpenApiSpec();
  const rows = Object.entries(spec.paths)
    .flatMap(([p, methods]) =>
      Object.entries(methods).map(([m, meta]) => {
        const desc = (meta as { summary?: string }).summary || '';
        const esc = (s: string) =>
          s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        return `<tr><td><span class="m ${esc(m)}">${esc(m.toUpperCase())}</span></td><td><code>/api/v1${esc(p)}</code></td><td>${esc(desc)}</td></tr>`;
      })
    )
    .join('');
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>A33maly API Documentation (OpenAPI 3.0.3)</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:2rem}
    .wrap{max-width:960px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:1.5rem}
    h1{margin:0 0 .25rem;font-size:1.35rem}
    p{color:#475569;font-size:.9rem;margin:0 0 1.25rem}
    table{width:100%;border-collapse:collapse;font-size:.875rem}
    th,td{padding:.6rem .75rem;border-bottom:1px solid #e2e8f0;text-align:right}
    th{background:#f1f5f9;font-weight:700}
    code{direction:ltr;display:inline-block;font-family:ui-monospace,monospace;font-size:.82rem}
    .m{display:inline-block;padding:.15rem .45rem;border-radius:6px;font-weight:700;font-size:.72rem;color:#fff;background:#0f766e}
    .m.post{background:#0369a1}.m.put{background:#b45309}.m.delete{background:#be123c}.m.head{background:#475569}
    .spec{display:inline-block;margin-bottom:1rem;padding:.45rem .8rem;border-radius:8px;background:#0f766e;color:#fff;text-decoration:none;font-weight:700;font-size:.82rem}
  </style>
</head>
<body>
  <main class="wrap">
    <h1>A33maly API v1 Documentation</h1>
    <p>OpenAPI 3.0.3 · v${spec.info.version} — محمي بمصادقة الجلسة، Rate Limiting، HMAC-SHA256 Webhooks، و Idempotency-Key.</p>
    <a class="spec" href="/api/v1/openapi.json">تحميل مواصفات JSON</a>
    <table>
      <thead><tr><th>Method</th><th>Endpoint</th><th>الوصف</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </main>
</body>
</html>`;
}
