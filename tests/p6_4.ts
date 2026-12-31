import assert from 'node:assert/strict';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';

async function login(userId: string, pinCode: string) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, sessionId: `p6_4_${userId}_${Date.now()}` }),
  });
  const json = await res.json();
  assert.equal(res.status, 200);
  return {
    uid: userId,
    sid: (json.data?.sessionId || '') as string,
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-ID': TENANT_ID,
      'X-User-ID': userId,
      'X-Session-ID': (json.data?.sessionId || '') as string,
    },
  };
}

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await check('Dashboard summary requires auth (401)', async () => {
    const r = await fetch(`${BASE}/api/v1/dashboard/summary`, { headers: { 'X-Tenant-ID': TENANT_ID } });
    assert.equal(r.status, 401);
  });

  const admin = await login('usr_super', '1000');
  const cashier = await login('usr_nakheel_cashier1', '3030');

  await check('Super admin sees all_branches dashboard summary structure', async () => {
    const r = await fetch(`${BASE}/api/v1/dashboard/summary`, { headers: admin.headers });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.success, true);
    assert.equal(j.data.scope, 'all_branches');
    assert.ok(Array.isArray(j.data.branchCards));
    assert.ok(j.data.shiftSummary.day && j.data.shiftSummary.week && j.data.shiftSummary.month);
    assert.ok(typeof j.data.status.unreadNotifications === 'number');
  });

  await check('Branch-scoped cashier ONLY sees their assigned branch', async () => {
    const r = await fetch(`${BASE}/api/v1/dashboard/summary`, { headers: cashier.headers });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.notEqual(j.data.scope, 'all_branches');
    assert.ok(j.data.branchCards.length <= 1, `Cashier saw ${j.data.branchCards.length} branches`);
  });

  await check('SSE /api/v1/dashboard/stream emits initial summary event', async () => {
    const ctrl = new AbortController();
    const res = await fetch(
      `${BASE}/api/v1/dashboard/stream?tenantId=${encodeURIComponent(TENANT_ID)}&userId=${encodeURIComponent(
        admin.uid
      )}&sessionId=${encodeURIComponent(admin.sid)}`,
      { signal: ctrl.signal }
    );
    assert.equal(res.status, 200);
    assert.ok((res.headers.get('content-type') || '').includes('text/event-stream'));
    const reader = res.body!.getReader();
    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value || new Uint8Array());
    ctrl.abort();
    assert.ok(text.includes('event: summary'), `Expected SSE summary event, got: ${text.slice(0, 120)}`);
  });

  console.log(`\nALL P6-4 TESTS PASSED: ${passed}/${passed}`);
}

run().catch((err) => {
  console.error('P6-4 TEST FAILED:', err);
  process.exit(1);
});
