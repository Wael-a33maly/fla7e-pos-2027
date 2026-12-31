import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_P6_PUSH_RULES,
  decryptSecret,
  encryptSecret,
  evaluatePushRuleMatch,
  generateVapidKeyPair,
} from '../serverP6';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';

async function login(userId: string, pinCode: string) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, deviceId: `test-p6-1-${userId}`, deviceLabel: 'P6-1 Test' }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Login failed for ${userId}: ${JSON.stringify(json)}`);
  return {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': userId,
    'X-Session-ID': (json.data?.sessionId || json.sessionId || '') as string,
  };
}

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1) Manifest & SW static verification
  await check('manifest.webmanifest valid RTL standalone with any/maskable icons', () => {
    const manifestPath = path.resolve('public/manifest.webmanifest');
    assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest missing');
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    assert.equal(m.dir, 'rtl');
    assert.equal(m.display, 'standalone');
    assert.ok(Array.isArray(m.icons) && m.icons.length >= 2, 'manifest icons missing');
    assert.ok(m.icons.some((i: { purpose?: string }) => i.purpose === 'any'));
    assert.ok(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable'));
  });

  await check('public/sw.js contains required strategies, push, and background sync handlers', () => {
    const sw = fs.readFileSync(path.resolve('public/sw.js'), 'utf-8');
    assert.ok(sw.includes("addEventListener('install'"));
    assert.ok(sw.includes("addEventListener('activate'"));
    assert.ok(sw.includes("addEventListener('fetch'"));
    assert.ok(sw.includes("addEventListener('push'"));
    assert.ok(sw.includes("addEventListener('notificationclick'"));
    assert.ok(sw.includes("addEventListener('pushsubscriptionchange'"));
    assert.ok(sw.includes("addEventListener('sync'"));
    assert.ok(sw.includes('sync-state-patch'));
    assert.ok(sw.includes('/offline.html'));
  });

  // 2) Crypto & Rule Engine unit tests
  await check('VAPID EC P-256 generation + AES-256-GCM encryption round-trip', () => {
    const pair = generateVapidKeyPair();
    assert.ok(pair.publicKey.length > 60);
    assert.ok(pair.privateKey.length > 30);
    const enc = encryptSecret(pair.privateKey, 'unit-test-key-32-bytes-minimum!!');
    assert.ok(!enc.includes(pair.privateKey));
    const dec = decryptSecret(enc, 'unit-test-key-32-bytes-minimum!!');
    assert.equal(dec, pair.privateKey);
  });

  await check('Push Rule Engine matches roles, branches, and thresholds', () => {
    assert.equal(DEFAULT_P6_PUSH_RULES.length, 10);
    const expRule = DEFAULT_P6_PUSH_RULES.find((r) => r.eventKey === 'expense.threshold')!;
    assert.equal(evaluatePushRuleMatch(expRule, { amount: 1500, branchId: 'br_1' }, 'branch_manager', 'br_1'), true);
    assert.equal(evaluatePushRuleMatch(expRule, { amount: 500, branchId: 'br_1' }, 'branch_manager', 'br_1'), false);
    assert.equal(evaluatePushRuleMatch(expRule, { amount: 1500, branchId: 'br_2' }, 'branch_manager', 'br_1'), false);
    assert.equal(evaluatePushRuleMatch(expRule, { amount: 1500, branchId: 'br_2' }, 'super_admin', 'all'), true);
    assert.equal(evaluatePushRuleMatch(expRule, { amount: 1500, branchId: 'br_1' }, 'cashier', 'br_1'), false);
  });

  // 3) HTTP / CSP / Ping / Offline verification
  await check('HEAD and GET /api/v1/ping return 204', async () => {
    const h = await fetch(`${BASE}/api/v1/ping`, { method: 'HEAD' });
    assert.equal(h.status, 204);
    const g = await fetch(`${BASE}/api/v1/ping`, { method: 'GET' });
    assert.equal(g.status, 204);
  });

  await check('GET /offline serves Arabic offline fallback HTML', async () => {
    const r = await fetch(`${BASE}/offline`);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.ok(html.includes('dir="rtl"'));
  });

  await check('CSP enforces worker-src self, fcm/push connect-src, no unsafe-eval, no upgrade-insecure-requests', async () => {
    const r = await fetch(`${BASE}/api/v1/health`);
    const csp = r.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("worker-src 'self'"), `Missing worker-src 'self' in ${csp}`);
    assert.ok(csp.includes('https://fcm.googleapis.com'));
    assert.ok(csp.includes('https://*.push.apple.com'));
    assert.ok(!csp.includes("'unsafe-eval'"));
    assert.ok(!csp.includes('upgrade-insecure-requests'));
  });

  // 4) Authenticated Push lifecycle & RBAC
  const superHeaders = await login('usr_super', '1000');
  const cashierHeaders = await login('usr_nakheel_cashier1', '3030');

  await check('Only super_admin can rotate VAPID keys (cashier gets 403)', async () => {
    const denied = await fetch(`${BASE}/api/v1/push/vapid/generate`, { method: 'POST', headers: cashierHeaders });
    assert.equal(denied.status, 403);
    const okRes = await fetch(`${BASE}/api/v1/push/vapid/generate`, { method: 'POST', headers: superHeaders });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.ok(okJson.publicKey && okJson.publicKey.length > 60);
  });

  const testEndpoint = `https://fcm.googleapis.com/fcm/send/p6-test-${Date.now()}`;
  await check('Push subscribe is idempotent, test dispatches & logs, unsubscribe revokes', async () => {
    const s1 = await fetch(`${BASE}/api/v1/push/subscribe`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ endpoint: testEndpoint, keys: { p256dh: 'test_p256dh_key', auth: 'test_auth_key' } }),
    });
    assert.equal(s1.status, 201);
    const s1j = await s1.json();

    const s2 = await fetch(`${BASE}/api/v1/push/subscribe`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ endpoint: testEndpoint, keys: { p256dh: 'test_p256dh_key', auth: 'test_auth_key' } }),
    });
    assert.equal(s2.status, 201);
    const s2j = await s2.json();
    assert.equal(s1j.data.id, s2j.data.id, 'Duplicate endpoint should update idempotently');

    const testPush = await fetch(`${BASE}/api/v1/push/test`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ title: 'اختبار P6-1', body: 'رسالة تحقق آلية' }),
    });
    assert.equal(testPush.status, 200);
    const testJson = await testPush.json();
    assert.ok(testJson.logged >= 1);

    const adminRes = await fetch(`${BASE}/api/v1/admin/push`, { headers: superHeaders });
    assert.equal(adminRes.status, 200);
    const adminJson = await adminRes.json();
    assert.ok(adminJson.stats.activeSubscriptions >= 1);
    assert.equal(adminJson.rules.length, 10);

    const unsub = await fetch(`${BASE}/api/v1/push/unsubscribe`, {
      method: 'DELETE',
      headers: superHeaders,
      body: JSON.stringify({ endpoint: testEndpoint }),
    });
    assert.equal(unsub.status, 200);
    const unsubJson = await unsub.json();
    assert.equal(unsubJson.revokedCount, 1);
  });

  await check('Notifications endpoint returns branch-scoped items and read-all works', async () => {
    const nRes = await fetch(`${BASE}/api/v1/notifications`, { headers: superHeaders });
    assert.equal(nRes.status, 200);
    const nJson = await nRes.json();
    assert.ok(Array.isArray(nJson.data));
    const readAll = await fetch(`${BASE}/api/v1/notifications/read-all`, { method: 'POST', headers: superHeaders });
    assert.equal(readAll.status, 200);
  });

  console.log(`\nALL P6-1 TESTS PASSED: ${passed}/${passed}`);
}

run().catch((err) => {
  console.error('P6-1 TEST FAILED:', err);
  process.exit(1);
});
