import assert from 'node:assert/strict';
import {
  isSafeWebhookUrl,
  pruneOldDeadLetters,
  pruneOldIdempotencyKeys,
  scheduleWebhookRetry,
  signWebhookPayload,
  verifyWebhookSignature,
  type WebhookDeliveryEntity,
} from '../serverP6';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';

async function login(userId: string, pinCode: string) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, sessionId: `p6_3_${userId}_${Date.now()}` }),
  });
  const json = await res.json();
  assert.equal(res.status, 200);
  return {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': userId,
    'X-Session-ID': (json.data?.sessionId || '') as string,
  };
}

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await check('HMAC-SHA256 webhook signature sign & verify', () => {
    const raw = JSON.stringify({ event: 'invoice.created', total: 100 });
    const sig = signWebhookPayload('whsec_test_123', 1700000000, raw);
    assert.equal(verifyWebhookSignature('whsec_test_123', sig, raw), true);
    assert.equal(verifyWebhookSignature('wrong_secret', sig, raw), false);
    assert.equal(verifyWebhookSignature('whsec_test_123', sig, `${raw}!`), false);
  });

  await check('SSRF guard blocks internal/private/non-HTTPS webhook URLs', () => {
    assert.equal(isSafeWebhookUrl('https://erp.example.com/hook').ok, true);
    assert.equal(isSafeWebhookUrl('http://erp.example.com/hook').ok, false);
    assert.equal(isSafeWebhookUrl('https://127.0.0.1/hook').ok, false);
    assert.equal(isSafeWebhookUrl('https://localhost/hook').ok, false);
    assert.equal(isSafeWebhookUrl('https://169.254.169.254/latest').ok, false);
    assert.equal(isSafeWebhookUrl('https://10.0.0.5/hook').ok, false);
    assert.equal(isSafeWebhookUrl('https://192.168.1.1/hook').ok, false);
  });

  await check('Webhook retry backoff transitions to dead letter after 5 attempts', () => {
    let delivery: WebhookDeliveryEntity = {
      id: 'd1',
      webhookId: 'w1',
      tenantId: TENANT_ID,
      eventKey: 'invoice.created',
      payload: {},
      signature: 'sig',
      attempt: 1,
      maxAttempts: 5,
      status: 'pending',
      nextRetryAt: null,
      httpStatus: 500,
      lastError: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    let dl = null;
    for (let i = 0; i < 5; i += 1) {
      const res = scheduleWebhookRetry(delivery, `HTTP 500 #${i + 1}`);
      delivery = res.delivery;
      dl = res.deadLetter;
    }
    assert.equal(delivery.status, 'dead');
    assert.ok(dl && dl.attempts === 5);
  });

  await check('Idempotency and dead-letter 30-day pruning works', () => {
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const freshDate = new Date().toISOString();
    const map = {
      old1: { invoiceId: 'i1', createdAt: oldDate },
      fresh1: { invoiceId: 'i2', createdAt: freshDate },
    };
    const r = pruneOldIdempotencyKeys(map, 30);
    assert.equal(r.removedCount, 1);
    assert.equal(r.remainingCount, 1);
    assert.ok('fresh1' in map && !('old1' in map));

    const dlRes = pruneOldDeadLetters(
      [
        { id: '1', deliveryId: 'd1', webhookId: 'w1', tenantId: TENANT_ID, eventKey: 'x', payload: {}, lastError: 'e', attempts: 5, movedAt: oldDate },
        { id: '2', deliveryId: 'd2', webhookId: 'w1', tenantId: TENANT_ID, eventKey: 'x', payload: {}, lastError: 'e', attempts: 5, movedAt: freshDate },
      ],
      30
    );
    assert.equal(dlRes.removedCount, 1);
    assert.equal(dlRes.kept.length, 1);
  });

  await check('OpenAPI 3.0.3 JSON and HTML /api/documentation endpoints work', async () => {
    const specRes = await fetch(`${BASE}/api/v1/openapi.json`);
    assert.equal(specRes.status, 200);
    const spec = await specRes.json();
    assert.equal(spec.openapi, '3.0.3');
    assert.ok(spec.paths['/webhooks']);
    assert.ok(spec.paths['/dashboard/summary']);
    const docRes = await fetch(`${BASE}/api/documentation`);
    assert.equal(docRes.status, 200);
    const html = await docRes.text();
    assert.ok(html.includes('A33maly API v1 Documentation'));
  });

  const adminHeaders = await login('usr_super', '1000');

  await check('Webhook CRUD rejects SSRF URL, accepts HTTPS, tests dry-run, lists deliveries, deletes', async () => {
    const bad = await fetch(`${BASE}/api/v1/webhooks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: 'https://127.0.0.1/evil', events: ['invoice.created'] }),
    });
    assert.equal(bad.status, 422);

    const createRes = await fetch(`${BASE}/api/v1/webhooks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: 'https://example.com/pos-webhook', events: ['invoice.created'] }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const whId = created.data.id as string;
    assert.ok(created.signingSecret.startsWith('whsec_'));

    const testRes = await fetch(`${BASE}/api/v1/webhooks/test`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ webhookId: whId, eventKey: 'invoice.created', simulateDryRun: true }),
    });
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.count, 1);
    assert.equal(testJson.deliveries[0].status, 'delivered');

    const delivRes = await fetch(`${BASE}/api/v1/webhooks/deliveries`, { headers: adminHeaders });
    assert.equal(delivRes.status, 200);

    const delRes = await fetch(`${BASE}/api/v1/webhooks/${whId}`, { method: 'DELETE', headers: adminHeaders });
    assert.equal(delRes.status, 200);
  });

  await check('Sync endpoint enforces 10/min rate limit with Retry-After header', async () => {
    const syncHeaders = await login('usr_nakheel_mgr', '2020');
    let hit429 = false;
    let hasRetryAfter = false;
    for (let i = 0; i < 12; i += 1) {
      const r = await fetch(`${BASE}/api/v1/sync`, {
        method: 'POST',
        headers: syncHeaders,
        body: JSON.stringify({ items: [] }),
      });
      if (r.status === 429) {
        hit429 = true;
        hasRetryAfter = Boolean(r.headers.get('retry-after'));
        break;
      }
    }
    assert.equal(hit429, true, 'Expected 429 after 10 sync calls/min');
    assert.equal(hasRetryAfter, true, 'Expected Retry-After header on 429');
  });

  await check('Admin idempotency prune endpoint responds 200', async () => {
    const r = await fetch(`${BASE}/api/v1/admin/idempotency/prune`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ olderThanDays: 30 }),
    });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.success, true);
  });

  console.log(`\nALL P6-3 TESTS PASSED: ${passed}/${passed}`);
}

run().catch((err) => {
  console.error('P6-3 TEST FAILED:', err);
  process.exit(1);
});
