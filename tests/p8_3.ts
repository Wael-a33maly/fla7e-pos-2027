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
    body: JSON.stringify({ userId, pinCode, deviceId: `p8_3_${userId}`, deviceLabel: 'P8-3 Test' }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Login failed for ${userId}: ${JSON.stringify(json)}`);
  return {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': userId,
    'X-Session-ID': (json.data?.sessionId || '') as string,
  };
}

async function run() {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_3_data_'));
  const seeded = JSON.parse(fs.readFileSync(path.resolve('data', 'mizan-store.json'), 'utf-8'));
  seeded.apiKeys = [];
  const port = 4600 + Math.floor(Math.random() * 400);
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
    const superHeaders = await login(base, 'usr_super', '1000');
    const cashierHeaders = await login(base, 'usr_nakheel_cashier1', '3030');

    let keyId = '';
    let rawKey = '';

    // 1) Create API key, ensure hash/rawKey not exposed on list, call GET /api/v1/invoices -> 200
    await check('Valid hashed API key authenticates X-API-Key and Bearer without exposing hash', async () => {
      const deniedCreate = await fetch(`${base}/api/v1/admin/api-keys`, {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({ name: 'Cashier Attempt', scopes: ['invoices:read'] }),
      });
      assert.equal(deniedCreate.status, 403);

      const createRes = await fetch(`${base}/api/v1/admin/api-keys`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ name: 'ERP Sync Key', scopes: ['invoices:read'], rateLimitPerMin: 20 }),
      });
      assert.equal(createRes.status, 201);
      const createJson = await createRes.json();
      assert.equal(createJson.success, true);
      assert.ok(createJson.rawKey && createJson.rawKey.startsWith('a33_'));
      assert.equal('keyHash' in createJson.apiKey, false);
      keyId = createJson.apiKey.id;
      rawKey = createJson.rawKey;

      const listRes = await fetch(`${base}/api/v1/admin/api-keys`, { headers: superHeaders });
      assert.equal(listRes.status, 200);
      const listJson = await listRes.json();
      const listed = listJson.data.find((k: { id: string }) => k.id === keyId);
      assert.ok(listed);
      assert.equal('keyHash' in listed, false);
      assert.equal('rawKey' in listed, false);

      const invRes1 = await fetch(`${base}/api/v1/invoices`, {
        headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': rawKey },
      });
      assert.equal(invRes1.status, 200);

      // Also test Bearer token without explicit X-Tenant-ID
      const invRes2 = await fetch(`${base}/api/v1/invoices`, {
        headers: { Authorization: `Bearer ${rawKey}` },
      });
      assert.equal(invRes2.status, 200);

      const listAfter = await fetch(`${base}/api/v1/admin/api-keys`, { headers: superHeaders }).then((r) => r.json());
      const updated = listAfter.data.find((k: { id: string }) => k.id === keyId);
      assert.ok(updated.lastUsedAt, 'lastUsedAt should be recorded after use');
    });

    // 2) Revoked API key returns 401
    await check('Revoked API key is immediately rejected with 401', async () => {
      const revRes = await fetch(`${base}/api/v1/admin/api-keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers: superHeaders,
      });
      assert.equal(revRes.status, 200);

      const afterRev = await fetch(`${base}/api/v1/invoices`, {
        headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': rawKey },
      });
      assert.equal(afterRev.status, 401);
    });

    // 3) Insufficient scope returns 403
    await check('API key without invoices:read scope returns 403 INSUFFICIENT_SCOPE', async () => {
      const prodKeyRes = await fetch(`${base}/api/v1/admin/api-keys`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ name: 'Products Only', scopes: ['products:read'], rateLimitPerMin: 30 }),
      }).then((r) => r.json());

      const okProd = await fetch(`${base}/api/v1/products`, {
        headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': prodKeyRes.rawKey },
      });
      assert.equal(okProd.status, 200);

      const forbiddenInv = await fetch(`${base}/api/v1/invoices`, {
        headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': prodKeyRes.rawKey },
      });
      assert.equal(forbiddenInv.status, 403);
      const errJson = await forbiddenInv.json();
      assert.equal(errJson.code, 'INSUFFICIENT_SCOPE');
    });

    // 4) Per-key rateLimitPerMin enforces 429
    await check('Per-key rateLimitPerMin=5 rejects 6th request with 429', async () => {
      const rlKeyRes = await fetch(`${base}/api/v1/admin/api-keys`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ name: 'Tight Rate Key', scopes: ['invoices:read'], rateLimitPerMin: 5 }),
      }).then((r) => r.json());

      for (let i = 1; i <= 5; i += 1) {
        const r = await fetch(`${base}/api/v1/invoices`, {
          headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': rlKeyRes.rawKey },
        });
        assert.equal(r.status, 200, `Request #${i} should pass before limit 5`);
      }
      const r6 = await fetch(`${base}/api/v1/invoices`, {
        headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': rlKeyRes.rawKey },
      });
      assert.equal(r6.status, 429);
    });

    // 5) Missing API key and missing session returns 401
    await check('Unauthenticated request without API key or session returns 401', async () => {
      const unauth = await fetch(`${base}/api/v1/invoices`, {
        headers: { 'X-Tenant-ID': TENANT_ID },
      });
      assert.equal(unauth.status, 401);

      const bogus = await fetch(`${base}/api/v1/invoices`, {
        headers: { 'X-Tenant-ID': TENANT_ID, 'X-API-Key': 'a33_invalid_token_123' },
      });
      assert.equal(bogus.status, 401);
    });

    console.log(`\nP8-3 PASSED (${passed}/5 checks)`);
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
  console.error('P8-3 FAILED:', err);
  process.exit(1);
});
