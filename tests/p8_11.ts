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
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_11_data_'));
  fs.copyFileSync(path.resolve('data', 'mizan-store.json'), path.join(tmpDataDir, 'mizan-store.json'));
  const port = 3191;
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

    await check('Unauthenticated GET /api/v1/admin/stats is rejected (401)', async () => {
      const r = await fetch(`${base}/api/v1/admin/stats`, {
        headers: { 'X-Tenant-ID': TENANT_ID },
      });
      assert.equal(r.status, 401);
    });

    const loginRes = await fetch(`${base}/api/v1/auth/login-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
      body: JSON.stringify({ userId: 'usr_super', pinCode: '1000', deviceId: 'p8_11_dev', deviceLabel: 'P8-11' }),
    });
    const loginJson = await loginRes.json();
    assert.equal(loginRes.status, 200);
    const headers = {
      'Content-Type': 'application/json',
      'X-Tenant-ID': TENANT_ID,
      'X-User-ID': 'usr_super',
      'X-Session-ID': loginJson.data.sessionId as string,
    };

    await check('GET /api/v1/admin/stats returns dynamic tableCount and entity counts', async () => {
      const r = await fetch(`${base}/api/v1/admin/stats`, { headers });
      assert.equal(r.status, 200);
      const j = await r.json();
      assert.equal(j.success, true);
      assert.equal(typeof j.tableCount, 'number');
      assert.ok(j.tableCount >= 35, `Expected tableCount >= 35, got ${j.tableCount}`);
      assert.equal(typeof j.counts.products, 'number');
      assert.equal(typeof j.counts.branches, 'number');
    });

    await check('UI polish rules satisfied (SettingsView dynamic stats, Dashboard >= 11px, PosTerminal aria-label, sw.js fonts cache)', () => {
      const settingsSrc = fs.readFileSync(path.resolve('src', 'components', 'SettingsView.tsx'), 'utf8');
      assert.ok(!settingsSrc.includes('tableCount || 38'));
      assert.ok(settingsSrc.includes('adminStats?.tableCount'));

      const dashSrc = fs.readFileSync(path.resolve('src', 'components', 'DashboardView.tsx'), 'utf8');
      assert.equal(/text-\[(?:[0-9]|10)(?:\.\d+)?px\]/.test(dashSrc), false);

      const posSrc = fs.readFileSync(path.resolve('src', 'components', 'PosTerminalView.tsx'), 'utf8');
      assert.ok(posSrc.includes('aria-label="مسح أو بحث بالباركود"'));

      const swSrc = fs.readFileSync(path.resolve('public', 'sw.js'), 'utf8');
      assert.ok(swSrc.includes('fonts.googleapis.com'));
      assert.ok(swSrc.includes('FONT_CACHE'));

      const themeSrc = fs.readFileSync(path.resolve('src', 'utils', 'themeEngine.ts'), 'utf8');
      assert.ok(themeSrc.includes("dataset.fontFallback = 'system'"));
    });

    console.log(`\nALL P8-11 TESTS PASSED: ${passed}/${passed}`);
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
  console.error('P8-11 TEST FAILED:', err);
  process.exit(1);
});
