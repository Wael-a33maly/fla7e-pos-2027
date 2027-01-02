import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { decryptPushSubscriptionKey, encryptPushSubscriptionKey } from '../serverP6';

const TENANT_ID = 'tenant_nakheel';

function createRealClientSubscriptionKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const p256dh = ecdh.getPublicKey(undefined, 'uncompressed').toString('base64url');
  const auth = crypto.randomBytes(16).toString('base64url');
  return { p256dh, auth };
}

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
    body: JSON.stringify({ userId, pinCode, deviceId: `p8_5_${userId}`, deviceLabel: 'P8-5 Test' }),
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

async function waitForCondition<T>(fn: () => Promise<T | null>, timeoutMs = 4500, stepMs = 100): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val !== null) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for async push condition');
}

async function run() {
  const pushHits: Array<{
    url: string;
    authorization: string;
    contentEncoding: string;
    ttl: string;
    byteLength: number;
  }> = [];

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p8_5_data_'));
  const keyPath = path.join(tmpDataDir, 'push-test.key');
  const certPath = path.join(tmpDataDir, 'push-test.crt');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-days', '1',
    '-subj', '/CN=127.0.0.1',
  ], { stdio: 'ignore' });

  const mockPushServer = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const bodyBuf = Buffer.concat(chunks);
        const reqUrl = req.url || '/';
        pushHits.push({
          url: reqUrl,
          authorization: String(req.headers.authorization || ''),
          contentEncoding: String(req.headers['content-encoding'] || ''),
          ttl: String(req.headers.ttl || ''),
          byteLength: bodyBuf.length,
        });
        if (reqUrl.startsWith('/push/gone')) {
          res.statusCode = 410;
          res.end('Gone');
          return;
        }
        res.statusCode = 201;
        res.end('');
      });
    }
  );

  await new Promise<void>((resolve) => mockPushServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockPushServer.address();
  assert.ok(addr && typeof addr === 'object');
  const mockPort = addr.port;

  const seeded = JSON.parse(fs.readFileSync(path.resolve('data', 'mizan-store.json'), 'utf-8'));
  seeded.p6PushSubscriptions = [];
  seeded.p6NotificationsLog = [];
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
      APP_ENCRYPTION_KEY: 'test-app-encryption-key-for-p8-5-suite',
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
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
    await check('Push subscription key encryption roundtrip & legacy plaintext fallback work', () => {
      const secret = 'test-secret-32-bytes-key-material';
      const plainP256dh = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8';
      const enc = encryptPushSubscriptionKey(plainP256dh, secret);
      assert.ok(enc.startsWith('enc:v1:'));
      assert.equal(enc.includes(plainP256dh), false);
      assert.equal(decryptPushSubscriptionKey(enc, secret), plainP256dh);
      assert.equal(decryptPushSubscriptionKey(plainP256dh, secret), plainP256dh);
    });

    await waitForHealth(serverPort);
    const base = `http://127.0.0.1:${serverPort}`;
    const superHeaders = await login(base, 'usr_super', '1000');

    // Rotate/generate VAPID keys cleanly for tenant
    const vapidRes = await fetch(`${base}/api/v1/push/vapid/generate`, { method: 'POST', headers: superHeaders });
    assert.equal(vapidRes.status, 200);

    await check('Subscribing encrypts p256dh/auth at rest and sends real VAPID aes128gcm push payload', async () => {
      const keys = createRealClientSubscriptionKeys();
      const subRes = await fetch(`${base}/api/v1/push/subscribe`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          endpoint: `https://127.0.0.1:${mockPort}/push/ok`,
          keys,
        }),
      });
      assert.equal(subRes.status, 201);

      // Inspect persisted JSON file on disk — keys must be encrypted!
      const diskStore = JSON.parse(fs.readFileSync(path.join(tmpDataDir, 'mizan-store.json'), 'utf-8'));
      const savedSub = diskStore.p6PushSubscriptions[0];
      assert.ok(savedSub.p256dh.startsWith('enc:v1:'));
      assert.ok(savedSub.auth.startsWith('enc:v1:'));
      assert.equal(savedSub.p256dh.includes(keys.p256dh), false);
      assert.equal(savedSub.auth.includes(keys.auth), false);

      // Dispatch push test notification -> verify real web-push POST arrives
      const beforeHits = pushHits.length;
      const testRes = await fetch(`${base}/api/v1/push/test`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ title: 'تنبيه حقيقي', body: 'تجربة Web Push الفعلية', url: '/notifications' }),
      });
      assert.equal(testRes.status, 200);

      const hit = await waitForCondition(async () => pushHits.slice(beforeHits).find((h) => h.url === '/push/ok') || null);
      assert.ok(hit.authorization.toLowerCase().includes('vapid '), `Missing VAPID auth header: ${hit.authorization}`);
      assert.equal(hit.contentEncoding, 'aes128gcm');
      assert.ok(hit.byteLength > 20);
    });

    await check('410 Gone push endpoint auto-revokes subscription, logs failure, and skips future sends', async () => {
      const goneKeys = createRealClientSubscriptionKeys();
      const subGoneRes = await fetch(`${base}/api/v1/push/subscribe`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          endpoint: `https://127.0.0.1:${mockPort}/push/gone`,
          keys: goneKeys,
        }),
      });
      assert.equal(subGoneRes.status, 201);
      const goneSubId = (await subGoneRes.json()).data.id as string;

      const hitsBefore = pushHits.filter((h) => h.url === '/push/gone').length;
      const trigRes = await fetch(`${base}/api/v1/push/test`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ title: 'اختبار 410', body: 'تحقق من الإلغاء التلقائي' }),
      });
      assert.equal(trigRes.status, 200);

      const adminData = await waitForCondition(async () => {
        const res = await fetch(`${base}/api/v1/admin/push`, { headers: superHeaders });
        const json = await res.json();
        const sub = (json.subscriptions || []).find((s: { id: string }) => s.id === goneSubId);
        const errLog = (json.logs || []).find((l: { error?: string | null }) => l.error && l.error.includes('410'));
        if (sub?.revokedAt && errLog) return { sub, errLog };
        return null;
      });
      assert.ok(adminData.sub.revokedAt, 'Expected 410 subscription to have revokedAt timestamp');
      assert.ok(adminData.errLog.error.includes('410'));

      const hitsAfterFirst = pushHits.filter((h) => h.url === '/push/gone').length;
      assert.equal(hitsAfterFirst, hitsBefore + 1);

      // Fire another test push — revoked subscription must NOT be hit again
      await fetch(`${base}/api/v1/push/test`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ title: 'اختبار بعد الإلغاء', body: 'يجب عدم الإرسال للملغى' }),
      });
      await new Promise((r) => setTimeout(r, 400));
      const hitsAfterSecond = pushHits.filter((h) => h.url === '/push/gone').length;
      assert.equal(hitsAfterSecond, hitsAfterFirst, 'Revoked subscription must be skipped');
    });

    console.log(`\nP8-5 PASSED (${passed}/${passed} checks)`);
  } finally {
    mockPushServer.close();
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
  console.error('P8-5 FAILED:', err);
  process.exit(1);
});
