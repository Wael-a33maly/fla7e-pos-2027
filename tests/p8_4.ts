import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { verifyWebhookSignature } from '../serverP6';

const TENANT_ID = 'tenant_nakheel';

async function waitForHealth(port: number, timeoutMs = 8500): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/health/public`);
      if (res.status === 200) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Isolated server on port ${port} failed to start`);
}

async function login(base: string, userId: string, pinCode: string) {
  const res = await fetch(`${base}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, deviceId: `p8_4_${userId}`, deviceLabel: 'P8-4 Test' }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Login failed: ${JSON.stringify(json)}`);
  return {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': userId,
    'X-Session-ID': (json.data?.sessionId || '') as string,
  };
}

async function waitForCondition<T>(fn: () => Promise<T | null>, timeoutMs = 4000, stepMs = 100): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val !== null) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for async webhook condition');
}

async function run() {
  const receivedHooks: Array<{
    path: string;
    eventHeader: string;
    signatureHeader: string;
    rawBody: string;
    parsed: { event: string; tenantId: string; timestamp: string; data: Record<string, unknown> };
  }> = [];

  const mockServer = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const reqPath = req.url || '/';
      if (reqPath.startsWith('/fail')) {
        res.statusCode = 500;
        res.end('simulated-500');
        return;
      }
      receivedHooks.push({
        path: reqPath,
        eventHeader: String(req.headers['x-webhook-event'] || ''),
        signatureHeader: String(req.headers['x-webhook-signature'] || ''),
        rawBody: raw,
        parsed: JSON.parse(raw),
      });
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const mockAddr = mockServer.address();
  assert.ok(mockAddr && typeof mockAddr === 'object');
  const mockPort = mockAddr.port;

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_4_data_'));
  const seeded = JSON.parse(fs.readFileSync(path.resolve('data', 'mizan-store.json'), 'utf-8'));
  seeded.p6Webhooks = [];
  seeded.p6WebhookDeliveries = [];
  seeded.p6WebhookDeadLetters = [];
  if (!seeded.shifts.some((s: { id: string }) => s.id === 'sh_open_test')) {
    seeded.shifts.unshift({
      id: 'sh_open_test',
      tenantId: TENANT_ID,
      branchId: 'br_nakheel_1',
      userId: 'usr_super',
      userName: 'أحمد الصالح',
      status: 'open',
      openingCash: 100,
      expectedCash: 100,
      totalSales: 0,
      totalReturns: 0,
      totalExpenses: 0,
      invoiceCount: 0,
      openedAt: new Date().toISOString(),
      events: [],
    });
  }
  // Add a low-stock trigger item
  const firstProd = seeded.products.find((p: { tenantId: string }) => p.tenantId === TENANT_ID);
  assert.ok(firstProd && firstProd.variants?.[0]);
  firstProd.variants[0].stockByBranch = { ...(firstProd.variants[0].stockByBranch || {}), br_nakheel_1: 6 };
  if (firstProd.variants[0].stockByWarehouse) {
    const wh = (seeded.warehouses || []).find((w: { tenantId: string; branchId: string }) => w.tenantId === TENANT_ID && w.branchId === 'br_nakheel_1');
    firstProd.variants[0].stockByWarehouse = wh ? { [wh.id]: 6 } : {};
  }
  const superSeed = seeded.users.find((u: { id: string }) => u.id === 'usr_super');
  assert.ok(superSeed);
  seeded.users.push({
    ...superSeed,
    id: 'usr_tenant_admin_test',
    name: 'Tenant Admin Test',
    username: 'tenant_admin_test',
    role: 'tenant_admin',
  });
  fs.writeFileSync(path.join(tmpDataDir, 'mizan-store.json'), JSON.stringify(seeded, null, 2));

  const serverPort = 4100 + Math.floor(Math.random() * 500);
  const child = spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(serverPort),
      DATA_DIR: tmpDataDir,
      NODE_ENV: 'development',
      WEBHOOK_ALLOW_TEST_LOCALHOST: 'true',
      WEBHOOK_ALLOW_TEST_PORT: String(mockPort),
      WEBHOOK_RETRY_DELAY_MS: '25',
      WEBHOOK_RETRY_POLL_MS: '60',
    },
    stdio: 'ignore',
  });

  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  try {
    await waitForHealth(serverPort);
    const base = `http://127.0.0.1:${serverPort}`;
    const superHeaders = await login(base, 'usr_super', '1000');
    const tenantAdminHeaders = await login(base, 'usr_tenant_admin_test', '1000');

    // Create a failing webhook FIRST (before creating others? Let's test SSRF first)
    await check('SSRF guard blocks internal, metadata, private IPs, and plain http external URLs', async () => {
      const blockedUrls = [
        'https://127.0.0.1/evil',
        'https://localhost/evil',
        'https://169.254.169.254/latest/meta-data',
        'https://10.0.0.1/hook',
        'https://192.168.1.50/hook',
        'http://erp.example.com/hook',
      ];
      for (const badUrl of blockedUrls) {
        const res = await fetch(`${base}/api/v1/webhooks`, {
          method: 'POST',
          headers: superHeaders,
          body: JSON.stringify({ url: badUrl, events: ['invoice.created'] }),
        });
        assert.equal(res.status, 422, `Expected 422 for blocked URL ${badUrl}, got ${res.status}`);
      }
    });

    // Register real listening webhook for all supported events
    const whCreateRes = await fetch(`${base}/api/v1/webhooks`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        url: `http://127.0.0.1:${mockPort}/ok`,
        events: [
          'invoice.created',
          'invoice.cancelled',
          'invoice.return.created',
          'shift.closed',
          'purchase.created',
          'stock.low',
        ],
      }),
    });
    assert.equal(whCreateRes.status, 201);
    const whCreatedJson = await whCreateRes.json();
    const okWebhookId = whCreatedJson.data.id as string;
    const signingSecret = whCreatedJson.signingSecret as string;
    assert.ok(signingSecret.startsWith('whsec_'));

    // 1) Async signed invoice.created delivery + signature verification
    await check('Creating invoice triggers real async signed webhook delivery with valid HMAC signature', async () => {
      const beforeCount = receivedHooks.length;
      const saleRes = await fetch(`${base}/api/v1/sales`, {
        method: 'POST',
        headers: { ...superHeaders, 'Idempotency-Key': `p8_4_sale_${Date.now()}` },
        body: JSON.stringify({
          id: `inv_p8_4_${Date.now()}`,
          uuid: `uuid_p8_4_${Date.now()}`,
          invoiceNumber: `P84-${Date.now()}`,
          branchId: 'br_nakheel_1',
          shiftId: 'sh_open_test',
          cashierId: 'usr_super',
          cashierName: 'أحمد الصالح',
          type: 'sale',
          invoiceCategory: 'cash',
          status: 'completed',
          items: [
            {
              productId: firstProd.id,
              variantId: firstProd.variants[0].id,
              name: firstProd.name,
              variantName: firstProd.variants[0].name,
              qty: 2,
              unitPrice: 10,
              discount: 0,
              taxAmount: 0,
              total: 20,
            },
          ],
          subtotal: 20,
          discountTotal: 0,
          taxTotal: 0,
          netTotal: 20,
          payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 20 }],
          changeDue: 0,
          createdAt: new Date().toISOString(),
        }),
      });
      assert.equal(saleRes.status, 201);

      const hook = await waitForCondition(async () => {
        const hit = receivedHooks.slice(beforeCount).find((h) => h.eventHeader === 'invoice.created');
        return hit || null;
      });
      assert.equal(hook.parsed.event, 'invoice.created');
      assert.equal(
        verifyWebhookSignature(signingSecret, hook.signatureHeader, hook.rawBody),
        true,
        'Webhook HMAC-SHA256 signature failed verification'
      );

      // Should ALSO have dispatched stock.low since remaining branch qty <= 5
      const stockHook = await waitForCondition(async () => {
        const hit = receivedHooks.slice(beforeCount).find((h) => h.eventHeader === 'stock.low');
        return hit || null;
      });
      assert.equal(typeof stockHook.parsed.data.qty, 'number');
      assert.ok(Number(stockHook.parsed.data.qty) <= 5);
    });

    // 2) Failing URL transitions to retrying and moves to dead-letter after 5 attempts
    await check('Failing webhook delivery retries and moves to dead-letter after 5 attempts', async () => {
      const failWhRes = await fetch(`${base}/api/v1/webhooks`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          url: `http://127.0.0.1:${mockPort}/fail`,
          events: ['invoice.created'],
        }),
      });
      assert.equal(failWhRes.status, 201);
      const failWhId = (await failWhRes.json()).data.id as string;

      const trigRes = await fetch(`${base}/api/v1/webhooks/test`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ webhookId: failWhId, eventKey: 'invoice.created' }),
      });
      assert.equal(trigRes.status, 200);
      const trigJson = await trigRes.json();
      assert.equal(trigJson.deliveries[0].status, 'retrying');
      assert.equal(trigJson.deliveries[0].httpStatus, 500);

      // Wait for background retry poller to advance through attempts -> dead-letter
      const deadResult = await waitForCondition(async () => {
        const dRes = await fetch(`${base}/api/v1/webhooks/deliveries`, { headers: superHeaders });
        const dJson = await dRes.json();
        const dl = (dJson.deadLetters || []).find((x: { webhookId: string }) => x.webhookId === failWhId);
        const deliv = (dJson.deliveries || []).find((x: { webhookId: string }) => x.webhookId === failWhId);
        if (dl && deliv?.status === 'dead') return { dl, deliv };
        return null;
      }, 4500, 80);

      assert.equal(deadResult.deliv.status, 'dead');
      assert.equal(deadResult.dl.attempts, 5);

      // Clean up failing hook
      await fetch(`${base}/api/v1/webhooks/${failWhId}`, { method: 'DELETE', headers: superHeaders });
    });

    // 3) Dispatch invoice.return.created & shift.closed via sync + invoice.cancelled & purchase.created via tenant-state + sanitize check
    await check('All core business events dispatch signed webhooks without leaking sensitive secrets', async () => {
      const bootRes = await fetch(`${base}/api/v1/bootstrap`, { headers: superHeaders });
      const bootData = (await bootRes.json()).data;

      // Sync a return invoice + closed shift
      const syncRes = await fetch(`${base}/api/v1/sync`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          items: [
            {
              uuid: `sync_ret_${Date.now()}`,
              entityType: 'invoice',
              deviceId: 'dev_p84',
              createdAt: new Date().toISOString(),
              payload: {
                id: `inv_ret_p84_${Date.now()}`,
                uuid: `uuid_ret_p84_${Date.now()}`,
                invoiceNumber: `RET-P84-${Date.now()}`,
                tenantId: TENANT_ID,
                branchId: 'br_nakheel_1',
                shiftId: 'sh_open_test',
                cashierId: 'usr_super',
                cashierName: 'أحمد الصالح',
                type: 'return',
                invoiceCategory: 'cash',
                status: 'completed',
                items: [],
                subtotal: 12,
                discountTotal: 0,
                taxTotal: 0,
                netTotal: 12,
                payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 12 }],
                changeDue: 0,
                createdAt: new Date().toISOString(),
              },
            },
            {
              uuid: `sync_sh_close_${Date.now()}`,
              entityType: 'shift',
              deviceId: 'dev_p84',
              createdAt: new Date().toISOString(),
              payload: {
                id: `sh_p84_closed_${Date.now()}`,
                tenantId: TENANT_ID,
                branchId: 'br_nakheel_1',
                userId: 'usr_super',
                userName: 'أحمد الصالح',
                status: 'closed',
                openingCash: 50,
                expectedCash: 50,
                closingCash: 50,
                totalSales: 0,
                totalReturns: 0,
                totalExpenses: 0,
                invoiceCount: 0,
                openedAt: new Date().toISOString(),
                closedAt: new Date().toISOString(),
                events: [],
              },
            },
          ],
        }),
      });
      assert.equal(syncRes.status, 200);

      // Update tenant-state with a voided invoice and a new purchase
      const targetInv = bootData.invoices[0];
      assert.ok(targetInv);
      const putRes = await fetch(`${base}/api/v1/tenant-state`, {
        method: 'PUT',
        headers: superHeaders,
        body: JSON.stringify({
          invoices: [{ ...targetInv, status: 'voided' }, ...bootData.invoices.slice(1)],
          purchases: [
            ...(bootData.purchases || []),
            {
              id: `pur_p84_${Date.now()}`,
              tenantId: TENANT_ID,
              branchId: 'br_nakheel_1',
              supplierId: bootData.suppliers?.[0]?.id || 'sup_1',
              supplierName: 'مورد تجريبي',
              referenceNo: `PUR-P84-${Date.now()}`,
              status: 'completed',
              items: [],
              totalAmount: 95,
              paidAmount: 95,
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      });
      assert.equal(putRes.status, 200);

      const expectedEvents = ['invoice.return.created', 'shift.closed', 'invoice.cancelled', 'purchase.created'];
      await waitForCondition(async () => {
        const seen = new Set(receivedHooks.map((h) => h.eventHeader));
        return expectedEvents.every((ev) => seen.has(ev)) ? true : null;
      }, 4500, 80);

      for (const h of receivedHooks) {
        assert.equal(verifyWebhookSignature(signingSecret, h.signatureHeader, h.rawBody), true);
        assert.equal(/passwordHash|pinHash|secretEncrypted|keyHash/.test(h.rawBody), false);
      }
    });

    // 4) Backup secret redaction for tenant_admin vs full retention for super_admin
    await check('GET /api/v1/admin/backup redacts secrets for tenant_admin while preserving for super_admin', async () => {
      // Create an API key first so backup contains apiKeys
      const keyRes = await fetch(`${base}/api/v1/admin/api-keys`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ name: 'Backup Test Key', scopes: ['products:read'] }),
      });
      assert.equal(keyRes.status, 201);

      const tenantBackupRes = await fetch(`${base}/api/v1/admin/backup`, { headers: tenantAdminHeaders });
      assert.equal(tenantBackupRes.status, 200);
      const tenantBackup = await tenantBackupRes.json();
      assert.ok((tenantBackup.data.apiKeys || []).length >= 1);
      assert.ok((tenantBackup.data.p6Webhooks || []).length >= 1);
      assert.equal('keyHash' in tenantBackup.data.apiKeys[0], false, 'tenant_admin backup must strip keyHash');
      assert.equal('secretEncrypted' in tenantBackup.data.p6Webhooks[0], false, 'tenant_admin backup must strip secretEncrypted');

      const superBackupRes = await fetch(`${base}/api/v1/admin/backup`, { headers: superHeaders });
      assert.equal(superBackupRes.status, 200);
      const superBackup = await superBackupRes.json();
      assert.equal(typeof superBackup.data.apiKeys[0].keyHash, 'string');
      assert.equal(typeof superBackup.data.p6Webhooks[0].secretEncrypted, 'string');
      assert.ok(okWebhookId);
    });

    console.log(`\nP8-4 PASSED (${passed}/${passed} checks)`);
  } finally {
    mockServer.close();
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('P8-4 FAILED:', err);
  process.exit(1);
});
