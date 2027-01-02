import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getDataFilePaths,
  inspectDataDir,
  migrateLegacyDataDirIfNeeded,
  resolveDataDir,
  resolveReadableDataFile,
} from '../serverDataDir';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';

async function login(userId: string, pinCode: string) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, deviceId: `test-p8-1-${userId}`, deviceLabel: 'P8-1 Test' }),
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

async function waitForHealth(port: number, timeoutMs = 8000): Promise<void> {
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
  throw new Error(`Isolated server on port ${port} did not become healthy within ${timeoutMs}ms`);
}

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1) Custom DATA_DIR resolution & isolation outside appRoot
  const tmpCustomDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_1_custom_'));
  const tmpAppRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_1_approot_'));
  const roDir = path.join(os.tmpdir(), `p8_1_ro_${Date.now()}`);

  try {
    await check('resolveDataDir uses env DATA_DIR outside appRoot with insideBuildDir=false', () => {
      const res = resolveDataDir({ appRoot: tmpAppRoot, envDataDir: tmpCustomDir });
      assert.equal(res.dataDir, path.resolve(tmpCustomDir));
      assert.equal(res.resolvedFrom, 'env');
      assert.equal(res.insideBuildDir, false);
      assert.equal(res.writable, true);

      const defaultRes = resolveDataDir({ appRoot: tmpAppRoot, envDataDir: '' });
      assert.equal(defaultRes.dataDir, path.join(tmpAppRoot, 'data'));
      assert.equal(defaultRes.resolvedFrom, 'default');
      assert.equal(defaultRes.insideBuildDir, true);
    });

    // 2) Auto-migration from legacy data/ to external DATA_DIR
    await check('Auto-migration copies legacy files and backups to DATA_DIR without overwriting or deleting source', () => {
      const legacyDir = path.join(tmpAppRoot, 'data');
      const legacyBackups = path.join(legacyDir, 'backups');
      fs.mkdirSync(legacyBackups, { recursive: true });
      fs.writeFileSync(path.join(legacyDir, 'mizan-store.json'), JSON.stringify({ ok: true, tenants: [{ id: 't1' }] }));
      fs.writeFileSync(path.join(legacyDir, 'db-config.json'), JSON.stringify({ driver: 'file' }));
      fs.writeFileSync(path.join(legacyDir, 'install-lock.json'), JSON.stringify({ installed: true }));
      fs.writeFileSync(path.join(legacyDir, 'store-session.secret'), 'a'.repeat(64));
      fs.writeFileSync(path.join(legacyBackups, 'snap.json'), '{"snap":1}');

      const migrateDest = path.join(tmpCustomDir, 'migrated');
      const resolution = resolveDataDir({ appRoot: tmpAppRoot, envDataDir: migrateDest });
      assert.equal(resolution.writable, true);

      const report = migrateLegacyDataDirIfNeeded(resolution.dataDir, resolution.legacyDataDir, resolution.writable);
      assert.ok(report.migratedFiles.includes('mizan-store.json'));
      assert.ok(report.migratedFiles.includes('db-config.json'));
      assert.ok(report.migratedFiles.includes('install-lock.json'));
      assert.ok(report.migratedFiles.includes('store-session.secret'));
      assert.ok(report.migratedFiles.includes('backups/snap.json'));

      const inspection = inspectDataDir(resolution);
      assert.equal(inspection.files.storeJson, true);
      assert.equal(inspection.files.dbConfig, true);
      assert.equal(inspection.files.installLock, true);
      assert.equal(inspection.files.sessionSecret, true);
      assert.equal(inspection.files.backupsCount, 1);

      // Build folder / dist deletion does not touch external DATA_DIR
      fs.mkdirSync(path.join(tmpAppRoot, 'dist'), { recursive: true });
      fs.rmSync(path.join(tmpAppRoot, 'dist'), { recursive: true, force: true });
      assert.equal(fs.existsSync(getDataFilePaths(migrateDest).storePath), true);
      assert.equal(fs.existsSync(getDataFilePaths(migrateDest).installLockPath), true);
    });

    // 3) Read-only / unwritable DATA_DIR handles cleanly without crashing + fallback read works
    await check('Unwritable DATA_DIR reports writable=false without throwing and fallback read resolves legacy file', () => {
      fs.mkdirSync(roDir, { recursive: true });
      fs.chmodSync(roDir, 0o555);
      const res = resolveDataDir({ appRoot: tmpAppRoot, envDataDir: roDir });
      // Note: root user in containers can bypass 0555 unless verified via non-existent /dev/null child
      const impossiblePath = '/dev/null/a33maly_cannot_create';
      const errRes = resolveDataDir({ appRoot: tmpAppRoot, envDataDir: impossiblePath });
      assert.equal(errRes.writable, false);
      assert.ok(errRes.error && errRes.error.length > 0);
      assert.equal(errRes.resolvedFrom, 'env');

      const fallback = resolveReadableDataFile(
        path.join(impossiblePath, 'install-lock.json'),
        path.join(tmpAppRoot, 'data'),
        'install-lock.json'
      );
      assert.equal(fallback, path.join(tmpAppRoot, 'data', 'install-lock.json'));
      assert.equal(res.resolvedFrom, 'env');
    });

    // 4) Spawned server process with custom external DATA_DIR stays operational & writes install/status
    await check('Server boots cleanly with custom external DATA_DIR and exposes install/status path', async () => {
      const isolatedPort = 3981 + Math.floor(Math.random() * 200);
      const isolatedDataDir = path.join(tmpCustomDir, 'live-server');
      fs.mkdirSync(isolatedDataDir, { recursive: true });
      fs.copyFileSync(
        path.resolve('data', 'mizan-store.json'),
        path.join(isolatedDataDir, 'mizan-store.json')
      );
      const child = spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
        cwd: process.cwd(),
        detached: true,
        env: {
          ...process.env,
          PORT: String(isolatedPort),
          DATA_DIR: isolatedDataDir,
          NODE_ENV: 'development',
        },
        stdio: 'ignore',
      });
      try {
        await waitForHealth(isolatedPort, 8500);
        const stRes = await fetch(`http://127.0.0.1:${isolatedPort}/api/v1/install/status`);
        assert.equal(stRes.status, 200);
        const stJson = await stRes.json();
        assert.equal(stJson.dataDir, path.resolve(isolatedDataDir));
        assert.equal(stJson.resolvedFrom, 'env');
        assert.equal(stJson.insideBuildDir, false);
        assert.equal(stJson.dataWritable, true);
      } finally {
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }
      }
    });

    // 5) GET /api/v1/admin/data-path RBAC (401 unauth, 403 cashier, 200 super_admin)
    await check('GET /api/v1/admin/data-path enforces super_admin RBAC', async () => {
      const unauth = await fetch(`${BASE}/api/v1/admin/data-path`);
      assert.equal(unauth.status, 401);

      const cashierHeaders = await login('usr_nakheel_cashier1', '3030');
      const denied = await fetch(`${BASE}/api/v1/admin/data-path`, { headers: cashierHeaders });
      assert.equal(denied.status, 403);

      const superHeaders = await login('usr_super', '1000');
      const ok = await fetch(`${BASE}/api/v1/admin/data-path`, { headers: superHeaders });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.success, true);
      assert.ok(typeof body.dataDir === 'string' && body.dataDir.length > 0);
      assert.ok(body.files && typeof body.files.storeJson === 'boolean');
      assert.ok(typeof body.insideBuildDir === 'boolean');
      assert.ok(typeof body.writable === 'boolean');
      assert.ok(typeof body.migrationHint === 'string');
    });

    // 6) Unwritable DATA_DIR falls back to writable storage without store-write EACCES warnings
    await check('Unwritable DATA_DIR falls back to writable storage and avoids EACCES store write warnings', async () => {
      const isolatedPort = 3981 + Math.floor(Math.random() * 200);
      const unwritableDataDir = '/dev/null/a33maly_unwritable_dir';
      let stderrOutput = '';
      let stdoutOutput = '';
      const child = spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
        cwd: process.cwd(),
        detached: true,
        env: {
          ...process.env,
          PORT: String(isolatedPort),
          DATA_DIR: unwritableDataDir,
          NODE_ENV: 'development',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout?.on('data', (chunk) => {
        stdoutOutput += chunk.toString();
      });
      child.stderr?.on('data', (chunk) => {
        stderrOutput += chunk.toString();
      });
      try {
        await waitForHealth(isolatedPort, 8500);
        const stRes = await fetch(`http://127.0.0.1:${isolatedPort}/api/v1/install/status`);
        assert.equal(stRes.status, 200);
        const stJson = await stRes.json();
        assert.equal(stJson.dataWritable, true);
        assert.equal(stJson.fallbackActive, true);
        assert.notEqual(stJson.dataDir, unwritableDataDir);

        // Trigger a session login which calls saveStore() — must not log EACCES write warning
        const loginRes = await fetch(`http://127.0.0.1:${isolatedPort}/api/v1/auth/login-session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
          body: JSON.stringify({
            userId: 'usr_super',
            pinCode: '1000',
            deviceId: 'test-p8-1-fallback',
            deviceLabel: 'P8-1 Fallback',
          }),
        });
        assert.equal(loginRes.status, 200);
        assert.equal(
          stderrOutput.includes('could not write local store file') || stdoutOutput.includes('could not write local store file'),
          false,
          `Unexpected store write warning: ${stderrOutput}`
        );
      } finally {
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }
      }
    });
  } finally {
    try {
      if (fs.existsSync(roDir)) {
        fs.chmodSync(roDir, 0o755);
        fs.rmSync(roDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup
    }
    fs.rmSync(tmpCustomDir, { recursive: true, force: true });
    fs.rmSync(tmpAppRoot, { recursive: true, force: true });
  }

  console.log(`\nP8-1 PASSED (${passed}/6 checks)`);
}

run().catch((err) => {
  console.error('P8-1 FAILED:', err);
  process.exit(1);
});
