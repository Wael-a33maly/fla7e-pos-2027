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

async function run() {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_10_data_'));
  fs.copyFileSync(path.resolve('data', 'mizan-store.json'), path.join(tmpDataDir, 'mizan-store.json'));
  const port = 3190;
  const tsxBin = path.resolve('node_modules', '.bin', 'tsx');
  const child = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), DATA_DIR: tmpDataDir },
    detached: true,
    stdio: 'ignore',
  });

  try {
    await waitForHealth(port);
    const base = `http://127.0.0.1:${port}`;
    let passed = 0;
    const check = async (name: string, fn: () => Promise<void> | void) => {
      await fn();
      passed += 1;
      console.log(`PASS: ${name}`);
    };

    await check('Unauthenticated POST /api/v1/tenants is rejected (401)', async () => {
      const r = await fetch(`${base}/api/v1/tenants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Second Corp', slug: 'second' }),
      });
      assert.equal(r.status, 401);
    });

    const loginRes = await fetch(`${base}/api/v1/auth/login-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
      body: JSON.stringify({ userId: 'usr_super', pinCode: '1000', deviceId: 'p8_10_dev', deviceLabel: 'P8-10' }),
    });
    const loginJson = await loginRes.json();
    assert.equal(loginRes.status, 200);
    const headers = {
      'Content-Type': 'application/json',
      'X-Tenant-ID': TENANT_ID,
      'X-User-ID': 'usr_super',
      'X-Session-ID': loginJson.data.sessionId as string,
    };

    await check('Super admin POST /api/v1/tenants returns 403 SINGLE_COMPANY_MODE', async () => {
      const r = await fetch(`${base}/api/v1/tenants`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Second Corp', slug: 'second' }),
      });
      assert.equal(r.status, 403);
      const j = await r.json();
      assert.equal(j.success, false);
      assert.equal(j.code, 'SINGLE_COMPANY_MODE');
    });

    await check('Single tenant read remains intact (GET /api/v1/tenants === 1)', async () => {
      const r = await fetch(`${base}/api/v1/tenants`, { headers });
      assert.equal(r.status, 200);
      const j = await r.json();
      assert.equal(j.success, true);
      assert.equal(Array.isArray(j.data), true);
      assert.equal(j.data.length, 1);
      assert.equal(j.data[0].id, TENANT_ID);
    });

    await check('SuperAdminTenantView renders single-company mode banner', () => {
      const viewSrc = fs.readFileSync(path.resolve('src', 'components', 'SuperAdminTenantView.tsx'), 'utf8');
      assert.ok(viewSrc.includes('وضع شركة واحدة — قنوات تعدد الشركات معطّلة'));
    });

    console.log(`\nALL P8-10 TESTS PASSED: ${passed}/${passed}`);
  } finally {
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('P8-10 TEST FAILED:', err);
  process.exit(1);
});
