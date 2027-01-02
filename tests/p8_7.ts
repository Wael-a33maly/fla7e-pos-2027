import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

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
    body: JSON.stringify({ userId, pinCode, deviceId: `p8_7_${userId}`, deviceLabel: 'P8-7 Test' }),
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
  // Ensure fresh dist/ and server.js exist before validating package generators
  execFileSync('npm', ['run', 'build'], { cwd: process.cwd(), stdio: 'pipe' });
  execFileSync('npm', ['run', 'build:server'], { cwd: process.cwd(), stdio: 'pipe' });

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_7_data_'));
  fs.copyFileSync(path.resolve('data', 'mizan-store.json'), path.join(tmpDataDir, 'mizan-store.json'));

  const serverPort = 4100 + Math.floor(Math.random() * 500);
  const child = spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(serverPort),
      DATA_DIR: tmpDataDir,
      NODE_ENV: 'development',
      ALLOW_RUNTIME_BUILD: 'true',
    },
    stdio: 'ignore',
  });

  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  try {
    await waitForHealth(serverPort);
    const base = `http://127.0.0.1:${serverPort}`;
    const superHeaders = await login(base, 'usr_super', '1000');

    await check('download-prebuild returns X-Package-Type: prebuilt-only + PREBUILD_README.txt + dist/index.html', async () => {
      const res = await fetch(`${base}/api/v1/hosting/download-prebuild`, { headers: superHeaders });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-package-type'), 'prebuilt-only');
      const buf = Buffer.from(await res.arrayBuffer());
      const zip = await JSZip.loadAsync(buf);
      assert.ok(zip.file('dist/index.html'));
      assert.ok(zip.file('PREBUILD_README.txt'));
    });

    await check('package.zip produces unified app.js (export default app), public/, web-push dep, and zero secrets', async () => {
      const res = await fetch(`${base}/api/v1/hosting/package.zip`, { headers: superHeaders });
      assert.equal(res.status, 200);
      const buf = Buffer.from(await res.arrayBuffer());
      const zip = await JSZip.loadAsync(buf);
      const names = Object.keys(zip.files);

      assert.ok(zip.file('dist/index.html'));
      assert.ok(zip.file('server.js'));
      assert.ok(zip.file('app.js'));
      assert.ok(zip.file('public/sw.js'));
      assert.ok(zip.file('public/manifest.webmanifest'));
      assert.ok(zip.file('database/a33maly_mysql_schema.sql'));
      assert.ok(zip.file('.env.example'));

      const appJs = await zip.file('app.js')!.async('string');
      assert.ok(appJs.includes('import app from'), 'app.js must import app from server.js');
      assert.ok(appJs.includes('export default app'), 'app.js must export default app');

      const envEx = await zip.file('.env.example')!.async('string');
      assert.ok(envEx.includes('DATA_DIR='), '.env.example must include DATA_DIR');

      const pkg = JSON.parse(await zip.file('package.json')!.async('string')) as {
        dependencies: Record<string, string>;
      };
      assert.ok(pkg.dependencies['web-push'], 'hosting package.json must include web-push');
      assert.ok(pkg.dependencies.mysql2);
      assert.ok(pkg.dependencies.express);

      assert.equal(names.some((n) => n === '.env' || n.startsWith('data/') || n.startsWith('backups/')), false);
    });

    await check('npm run package:release builds tar.gz containing app.js, server.js, dist, public with zero .env leak', () => {
      const out = execFileSync('npm', ['run', 'package:release'], {
        cwd: process.cwd(),
        encoding: 'utf-8',
      });
      const match = out.match(/RELEASE_ARCHIVE=(deploy\/hostinger-release-[^\s]+\.tar\.gz)/);
      assert.ok(match && match[1], `Missing RELEASE_ARCHIVE in output:\n${out}`);
      const tarPath = path.resolve(match[1]);
      assert.equal(fs.existsSync(tarPath), true);
      const list = execFileSync('tar', ['-tzf', tarPath], { encoding: 'utf-8' })
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      assert.ok(list.includes('./app.js') || list.includes('app.js'));
      assert.ok(list.includes('./server.js') || list.includes('server.js'));
      assert.ok(list.some((f) => f.endsWith('dist/index.html')));
      assert.ok(list.some((f) => f.endsWith('public/sw.js')));
      assert.equal(list.some((f) => f === '.env' || f === './.env' || f.includes('/data/') || f.includes('/backups/')), false);
    });

    console.log(`\nP8-7 PASSED (${passed}/${passed} checks)`);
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
  console.error('P8-7 FAILED:', err);
  process.exit(1);
});
