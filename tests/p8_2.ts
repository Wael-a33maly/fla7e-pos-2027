import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
    body: JSON.stringify({ userId, pinCode, deviceId: `p8_2_${userId}`, deviceLabel: 'P8-2 Test' }),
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

function makeOfflineInvoice(id: string, num: string, opts?: { branchId?: string; shiftId?: string }) {
  return {
    id,
    uuid: `uuid_${id}`,
    invoiceNumber: num,
    offlineInvoiceNumber: num,
    tenantId: TENANT_ID,
    branchId: opts?.branchId || 'br_nakheel_1',
    shiftId: opts?.shiftId || 'sh_open_test',
    cashierId: 'usr_super',
    cashierName: 'أحمد الصالح',
    type: 'sale',
    invoiceCategory: 'cash',
    status: 'completed',
    items: [],
    subtotal: 10,
    discountTotal: 0,
    taxTotal: 0,
    netTotal: 10,
    payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 10 }],
    changeDue: 0,
    createdAt: new Date().toISOString(),
  };
}

async function run() {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_2_data_'));
  const seeded = JSON.parse(fs.readFileSync(path.resolve('data', 'mizan-store.json'), 'utf-8'));
  // Seed cleanly with only legacy INV-BR-1001 invoice + open shift for deterministic sync testing
  seeded.invoices = [
    {
      ...makeOfflineInvoice('inv_legacy_1001', 'INV-BR-1001'),
      syncStatus: 'synced',
    },
  ];
  seeded.invoiceNumberSequences = {};
  seeded.processedIdempotencyKeys = {};
  seeded.conflicts = [];
  const port = 4100 + Math.floor(Math.random() * 500);
  fs.writeFileSync(path.join(tmpDataDir, 'mizan-store.json'), JSON.stringify(seeded, null, 2));

  const child = spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDataDir,
      NODE_ENV: 'development',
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
    await waitForHealth(port);
    const base = `http://127.0.0.1:${port}`;
    const headers = await login(base, 'usr_super', '1000');

    // Configure 20-digit custom rule for cash sales: start 20260000000000000001
    const ruleRes = await fetch(`${base}/api/v1/settings/invoice-numbering`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        rules: {
          cash: { start: '20260000000000000001', prefix: 'P8S-', suffix: '', padding: 0 },
        },
      }),
    });
    assert.equal(ruleRes.status, 200);

    // 1) Sync 3 offline invoices sequentially via /api/v1/sync with offlineSingleInvoiceNumber = false
    await check('3 offline synced invoices receive sequential 20-digit rule numbers', async () => {
      const items = [1, 2, 3].map((n) => ({
        uuid: `sync_seq_${n}`,
        entityType: 'invoice',
        deviceId: 'dev_1',
        createdAt: new Date().toISOString(),
        payload: makeOfflineInvoice(`inv_seq_${n}`, `OFFLINE-${n}`),
      }));
      const res = await fetch(`${base}/api/v1/sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ items }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.syncedInvoices.length, 3, `Unexpected sync results: ${JSON.stringify(json.results)}`);
      assert.deepEqual(
        json.syncedInvoices.map((i: { invoiceNumber: string }) => i.invoiceNumber),
        [
          'P8S-20260000000000000001',
          'P8S-20260000000000000002',
          'P8S-20260000000000000003',
        ]
      );
      assert.equal(json.syncedInvoices[0].offlineInvoiceNumber, 'OFFLINE-1');
    });

    // 2) Parallel concurrent sync batches receive distinct numbers with zero duplicates
    await check('Concurrent offline sync requests produce zero duplicate invoice numbers', async () => {
      const mkBatch = (tag: string) => ({
        method: 'POST',
        headers,
        body: JSON.stringify({
          items: [1, 2].map((n) => ({
            uuid: `sync_conc_${tag}_${n}`,
            entityType: 'invoice',
            deviceId: `dev_${tag}`,
            createdAt: new Date().toISOString(),
            payload: makeOfflineInvoice(`inv_conc_${tag}_${n}`, `OFF-${tag}-${n}`),
          })),
        }),
      });
      const [rA, rB] = await Promise.all([
        fetch(`${base}/api/v1/sync`, mkBatch('A')),
        fetch(`${base}/api/v1/sync`, mkBatch('B')),
      ]);
      assert.equal(rA.status, 200);
      assert.equal(rB.status, 200);
      const jA = await rA.json();
      const jB = await rB.json();
      const nums = [
        ...jA.syncedInvoices.map((i: { invoiceNumber: string }) => i.invoiceNumber),
        ...jB.syncedInvoices.map((i: { invoiceNumber: string }) => i.invoiceNumber),
      ];
      assert.equal(nums.length, 4);
      assert.equal(new Set(nums).size, 4, `Duplicate invoice numbers detected: ${nums.join(', ')}`);
    });

    // 3) offlineSingleInvoiceNumber = true accepts valid non-colliding number and reassigns collision/mismatch
    await check('offlineSingleInvoiceNumber=true preserves valid non-colliding numbers and reassigns collisions', async () => {
      // Enable offlineSingleInvoiceNumber on tenant via state_patch
      const patchRes = await fetch(`${base}/api/v1/sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          items: [
            {
              uuid: 'enable_single_mode',
              entityType: 'state_patch',
              deviceId: 'dev_admin',
              createdAt: new Date().toISOString(),
              payload: {
                patch: {
                  tenants: [
                    {
                      ...seeded.tenants.find((t: { id: string }) => t.id === TENANT_ID),
                      settings: {
                        ...seeded.tenants.find((t: { id: string }) => t.id === TENANT_ID).settings,
                        offlineSingleInvoiceNumber: true,
                        invoiceNumbering: {
                          cash: { start: '20260000000000000001', prefix: 'P8S-', suffix: '', padding: 0 },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        }),
      });
      assert.equal(patchRes.status, 200);

      // Valid non-colliding matching number -> kept as-is!
      const validNum = 'P8S-20260000000000000050';
      // Colliding number -> reassigned atomically!
      const collidingNum = 'P8S-20260000000000000001';
      // Non-conforming number -> reassigned atomically!
      const badFormatNum = 'BAD-OFFLINE-99';

      const syncRes = await fetch(`${base}/api/v1/sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          items: [
            {
              uuid: 'single_ok_1',
              entityType: 'invoice',
              deviceId: 'dev_single',
              createdAt: new Date().toISOString(),
              payload: makeOfflineInvoice('inv_single_ok', validNum),
            },
            {
              uuid: 'single_col_1',
              entityType: 'invoice',
              deviceId: 'dev_single',
              createdAt: new Date().toISOString(),
              payload: makeOfflineInvoice('inv_single_col', collidingNum),
            },
            {
              uuid: 'single_bad_1',
              entityType: 'invoice',
              deviceId: 'dev_single',
              createdAt: new Date().toISOString(),
              payload: makeOfflineInvoice('inv_single_bad', badFormatNum),
            },
          ],
        }),
      });
      assert.equal(syncRes.status, 200);
      const syncJson = await syncRes.json();
      assert.equal(syncJson.syncedInvoices[0].invoiceNumber, validNum);
      assert.notEqual(syncJson.syncedInvoices[1].invoiceNumber, collidingNum);
      assert.equal(syncJson.syncedInvoices[1].offlineInvoiceNumber, collidingNum);
      assert.ok(syncJson.syncedInvoices[1].invoiceNumber.startsWith('P8S-2026'));
      assert.notEqual(syncJson.syncedInvoices[2].invoiceNumber, badFormatNum);
      assert.equal(syncJson.syncedInvoices[2].offlineInvoiceNumber, badFormatNum);
      assert.ok(syncJson.syncedInvoices[2].invoiceNumber.startsWith('P8S-2026'));
    });

    // 4) Legacy INV-BR-1001 invoices remain readable without breaking bootstrap/store
    await check('Legacy INV-BR-1001 invoices remain readable in server store and /api/v1/bootstrap', async () => {
      const bootRes = await fetch(`${base}/api/v1/bootstrap`, { headers });
      assert.equal(bootRes.status, 200);
      const bootJson = await bootRes.json();
      const legacyInv = (bootJson.data?.invoices || []).find(
        (i: { invoiceNumber: string }) => i.invoiceNumber === 'INV-BR-1001'
      );
      assert.ok(legacyInv, 'Legacy INV-BR-1001 invoice missing from bootstrap');
    });

    console.log(`\nP8-2 PASSED (${passed}/4 checks)`);
  } finally {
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
  console.error('P8-2 FAILED:', err);
  process.exit(1);
});
