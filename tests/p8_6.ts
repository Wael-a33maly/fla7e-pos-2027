import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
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
    body: JSON.stringify({ userId, pinCode, deviceId: `p8_6_${userId}`, deviceLabel: 'P8-6 Test' }),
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

async function run() {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_6_data_'));
  const seeded = JSON.parse(fs.readFileSync(path.resolve('data', 'mizan-store.json'), 'utf-8'));
  const superSeed = seeded.users.find((u: { id: string }) => u.id === 'usr_super');
  assert.ok(superSeed);
  seeded.users.push({
    ...superSeed,
    id: 'usr_tenant_admin_bk',
    name: 'Tenant Admin Backup Test',
    username: 'tenant_admin_bk',
    role: 'tenant_admin',
  });
  fs.writeFileSync(path.join(tmpDataDir, 'mizan-store.json'), JSON.stringify(seeded, null, 2));

  const backupsDir = path.join(tmpDataDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });

  // Pre-seed 32 daily + 10 weekly dummy backups to verify pruning caps (keep 30 daily + 8 weekly)
  for (let i = 1; i <= 32; i += 1) {
    const fName = `scheduled-2026-01-${String(i).padStart(2, '0')}-0100.json`;
    const p = path.join(backupsDir, fName);
    const body = JSON.stringify({ meta: { tenantId: TENANT_ID, scheduleMode: 'daily', createdAt: `2026-01-${String(i).padStart(2, '0')}T01:00:00.000Z` }, data: {} });
    fs.writeFileSync(p, body);
    fs.writeFileSync(`${p}.sha256`, `${crypto.createHash('sha256').update(body).digest('hex')}  ${fName}\n`);
    const t = new Date(Date.UTC(2026, 0, i));
    fs.utimesSync(p, t, t);
  }
  for (let i = 1; i <= 10; i += 1) {
    const fName = `scheduled-2026-02-${String(i).padStart(2, '0')}-0200.json`;
    const p = path.join(backupsDir, fName);
    const body = JSON.stringify({ meta: { tenantId: TENANT_ID, scheduleMode: 'weekly', createdAt: `2026-02-${String(i).padStart(2, '0')}T02:00:00.000Z` }, data: {} });
    fs.writeFileSync(p, body);
    fs.writeFileSync(`${p}.sha256`, `${crypto.createHash('sha256').update(body).digest('hex')}  ${fName}\n`);
    const t = new Date(Date.UTC(2026, 1, i));
    fs.utimesSync(p, t, t);
  }

  const serverPort = 4100 + Math.floor(Math.random() * 500);
  const child = spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(serverPort),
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
    await waitForHealth(serverPort);
    const base = `http://127.0.0.1:${serverPort}`;
    const superHeaders = await login(base, 'usr_super', '1000');
    const tenantAdminHeaders = await login(base, 'usr_tenant_admin_bk', '1000');
    const cashierHeaders = await login(base, 'usr_nakheel_cashier1', '3030');

    await check('RBAC rejects cashier on backup run/list endpoints with 403', async () => {
      const r1 = await fetch(`${base}/api/v1/admin/backups`, { headers: cashierHeaders });
      assert.equal(r1.status, 403);
      const r2 = await fetch(`${base}/api/v1/admin/backup/run-now`, { method: 'POST', headers: cashierHeaders });
      assert.equal(r2.status, 403);
    });

    let createdBackupName = '';
    await check('POST /api/v1/admin/backup/run-now writes .json + .sha256 sidecar and prunes 30 daily / 8 weekly', async () => {
      const res = await fetch(`${base}/api/v1/admin/backup/run-now`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ mode: 'daily' }),
      });
      assert.equal(res.status, 201);
      const json = await res.json();
      createdBackupName = json.backup.name as string;
      assert.ok(createdBackupName.startsWith('scheduled-') && createdBackupName.endsWith('.json'));

      const fullJsonPath = path.join(backupsDir, createdBackupName);
      const fullShaPath = `${fullJsonPath}.sha256`;
      assert.equal(fs.existsSync(fullJsonPath), true);
      assert.equal(fs.existsSync(fullShaPath), true);
      const expectedSha = crypto.createHash('sha256').update(fs.readFileSync(fullJsonPath, 'utf-8'), 'utf-8').digest('hex');
      assert.equal(fs.readFileSync(fullShaPath, 'utf-8').trim().split(/\s+/)[0], expectedSha);

      // Verify retention counts in backupsDir
      const remainingJson = fs.readdirSync(backupsDir).filter((f) => f.endsWith('.json'));
      const modes = remainingJson.map((f) => {
        const parsed = JSON.parse(fs.readFileSync(path.join(backupsDir, f), 'utf-8'));
        return parsed.meta?.scheduleMode;
      });
      assert.equal(modes.filter((m) => m === 'daily').length, 30, 'Expected max 30 daily backups retained');
      assert.equal(modes.filter((m) => m === 'weekly').length, 8, 'Expected max 8 weekly backups retained');
    });

    await check('GET /api/v1/admin/backups lists verified snapshots & download works cleanly', async () => {
      const listRes = await fetch(`${base}/api/v1/admin/backups`, { headers: superHeaders });
      assert.equal(listRes.status, 200);
      const listJson = await listRes.json();
      const found = listJson.data.find((b: { name: string }) => b.name === createdBackupName);
      assert.ok(found && found.integrityOk === true && found.hasSha256File === true);

      const dlRes = await fetch(`${base}/api/v1/admin/backups/${encodeURIComponent(createdBackupName)}/download`, {
        headers: tenantAdminHeaders,
      });
      assert.equal(dlRes.status, 200);
      const dlObj = await dlRes.json();
      assert.equal(dlObj.meta.tenantId, TENANT_ID);
    });

    await check('Path traversal on backup download/restore returns 400 and corrupted backup fails SHA-256 restore', async () => {
      const badDl = await fetch(`${base}/api/v1/admin/backups/${encodeURIComponent('../mizan-store.json')}/download`, {
        headers: superHeaders,
      });
      assert.equal(badDl.status, 400);

      const badRes = await fetch(`${base}/api/v1/admin/backups/${encodeURIComponent('..%2Fmizan-store.json')}/restore`, {
        method: 'POST',
        headers: superHeaders,
      });
      assert.equal(badRes.status, 400);

      // Corrupt an old file on disk and verify restore rejects with 422
      const corruptName = 'scheduled-2026-01-32-0100.json';
      const corruptPath = path.join(backupsDir, corruptName);
      fs.appendFileSync(corruptPath, ' /* tampered */ ');
      const corruptRestore = await fetch(`${base}/api/v1/admin/backups/${encodeURIComponent(corruptName)}/restore`, {
        method: 'POST',
        headers: superHeaders,
      });
      assert.equal(corruptRestore.status, 422);
      const corruptJson = await corruptRestore.json();
      assert.equal(corruptJson.checksumMismatch, true);
    });

    await check('POST /api/v1/admin/backups/:name/restore restores state accurately after mutation', async () => {
      // Mutate categories via PUT /api/v1/tenant-state
      const bootRes = await fetch(`${base}/api/v1/bootstrap`, { headers: superHeaders });
      const bootData = (await bootRes.json()).data;
      const origCatCount = bootData.categories.length;

      const mutRes = await fetch(`${base}/api/v1/tenant-state`, {
        method: 'PUT',
        headers: superHeaders,
        body: JSON.stringify({
          categories: [
            ...bootData.categories,
            { id: 'cat_tmp_p8_6', tenantId: TENANT_ID, name: 'فئة مؤقتة', color: '#000' },
          ],
        }),
      });
      assert.equal(mutRes.status, 200);

      const restoreRes = await fetch(`${base}/api/v1/admin/backups/${encodeURIComponent(createdBackupName)}/restore`, {
        method: 'POST',
        headers: superHeaders,
      });
      assert.equal(restoreRes.status, 200);

      const afterBoot = await fetch(`${base}/api/v1/bootstrap`, { headers: superHeaders });
      const afterCats = (await afterBoot.json()).data.categories;
      assert.equal(afterCats.length, origCatCount);
      assert.equal(afterCats.some((c: { id: string }) => c.id === 'cat_tmp_p8_6'), false);
    });

    await check('P8-14: backup/restore rejects tenant_admin (403), allows super_admin (200), and records audit log (who/when/file)', async () => {
      // tenant_admin must be rejected on both restore endpoints
      const taUploadRes = await fetch(`${base}/api/v1/admin/backup/restore`, {
        method: 'POST',
        headers: tenantAdminHeaders,
        body: JSON.stringify({ meta: { fileName: 'ta-attempt.json' }, data: {} }),
      });
      assert.equal(taUploadRes.status, 403, 'tenant_admin must get 403 on POST /api/v1/admin/backup/restore');

      const taNamedRes = await fetch(`${base}/api/v1/admin/backups/${encodeURIComponent(createdBackupName)}/restore`, {
        method: 'POST',
        headers: tenantAdminHeaders,
      });
      assert.equal(taNamedRes.status, 403, 'tenant_admin must get 403 on POST /api/v1/admin/backups/:name/restore');

      // Export/download still works for tenant_admin
      const taExportRes = await fetch(`${base}/api/v1/admin/backup`, { headers: tenantAdminHeaders });
      assert.equal(taExportRes.status, 200, 'tenant_admin must still be able to download backup export');
      const exportPayload = await taExportRes.json();

      // super_admin restore via upload succeeds with 200 and logs actor + time + file
      const saUploadRes = await fetch(`${base}/api/v1/admin/backup/restore`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          meta: { ...(exportPayload.meta || {}), fileName: 'p8-14-upload.json' },
          data: exportPayload.data,
        }),
      });
      assert.equal(saUploadRes.status, 200, 'super_admin must get 200 on POST /api/v1/admin/backup/restore');

      const logsRes = await fetch(`${base}/api/v1/audit-logs`, { headers: superHeaders });
      assert.equal(logsRes.status, 200);
      const logsJson = await logsRes.json();
      const logs = Array.isArray(logsJson.data) ? logsJson.data : [];

      const serverRestoreLog = logs.find(
        (l: { action?: string; userId?: string; createdAt?: string; details?: string }) =>
          l.action === 'backup.server_restore' && l.details?.includes(`[${createdBackupName}]`)
      );
      assert.ok(serverRestoreLog, 'Audit log must record backup.server_restore');
      assert.equal(serverRestoreLog.userId, 'usr_super');
      assert.ok(serverRestoreLog.createdAt && serverRestoreLog.details?.includes(createdBackupName));

      const uploadRestoreLog = logs.find(
        (l: { action?: string; userId?: string; createdAt?: string; details?: string }) =>
          l.action === 'backup.restore' && l.details?.includes('[p8-14-upload.json]')
      );
      assert.ok(uploadRestoreLog, 'Audit log must record backup.restore with file name');
      assert.equal(uploadRestoreLog.userId, 'usr_super');
      assert.ok(uploadRestoreLog.createdAt && uploadRestoreLog.details?.includes('p8-14-upload.json'));
    });

    console.log(`\nP8-6 PASSED (${passed}/${passed} checks)`);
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
  console.error('P8-6 FAILED:', err);
  process.exit(1);
});
