import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';
const ROOT = process.cwd();
const STORE_PATH = path.join(ROOT, 'data', 'mizan-store.json');
const SEED_PATH = path.join(ROOT, 'src', 'data', 'seedData.ts');
const SERVER_PATH = path.join(ROOT, 'server.ts');
const DIST_DIR = path.join(ROOT, 'dist');

const seedText = fs.readFileSync(SEED_PATH, 'utf8');
const serverText = fs.readFileSync(SERVER_PATH, 'utf8');

function extractDevPin(userId) {
  const envKey = `TEST_PIN_${userId.toUpperCase()}`;
  if (process.env[envKey]) return process.env[envKey];
  const idx = seedText.indexOf(`"${userId}"`) >= 0 ? seedText.indexOf(`"${userId}"`) : seedText.indexOf(`'${userId}'`);
  if (idx < 0) return '';
  const chunk = seedText.slice(idx, idx + 450);
  const m =
    chunk.match(/pinCode\s*:\s*[^:\n]*\?\s*''\s*:\s*['"](\d+)['"]/) ||
    chunk.match(/pinCode\s*:\s*['"](\d+)['"]/);
  return m ? m[1] : '';
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`);
}

async function req(urlPath, opts = {}) {
  const res = await fetch(BASE + urlPath, { redirect: 'manual', ...opts });
  const ct = res.headers.get('content-type') || '';
  const body = ct.includes('application/json')
    ? await res.json().catch(() => null)
    : await res.arrayBuffer().catch(() => new ArrayBuffer(0));
  return { status: res.status, headers: res.headers, body };
}

function authHeaders(uid, sid, extra = {}) {
  return {
    'Content-Type': 'application/json',
    'x-tenant-id': TENANT_ID,
    'x-user-id': uid,
    'x-session-id': sid,
    ...extra,
  };
}

function getCookie(res, name) {
  const arr = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  for (const c of arr) {
    const m = c.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    if (m) return `${name}=${m[1]}`;
  }
  return '';
}

async function loginAs(uid) {
  const r = await req('/api/v1/auth/login-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: uid,
      pinCode: extractDevPin(uid),
      sessionId: `sec_${uid}_${Date.now()}`,
    }),
  });
  return {
    status: r.status,
    sid: r.body?.data?.sessionId || '',
    cookie: getCookie(r, 'mizan_rt'),
  };
}

async function logoutAs(uid, sid, cookie = '') {
  if (!sid) return;
  await req('/api/v1/auth/logout-session', {
    method: 'POST',
    headers: authHeaders(uid, sid, cookie ? { Cookie: cookie } : {}),
    body: JSON.stringify({ userId: uid, sessionId: sid }),
  });
}

function scanDistForLeakedPins() {
  if (!fs.existsSync(DIST_DIR)) return 0;
  let hits = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs|html|json)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        if (/pinCode.{0,10}(1000|2020|3030|4040|5050)/.test(text) || /pinHash/.test(text)) {
          hits += 1;
        }
      }
    }
  };
  walk(DIST_DIR);
  return hits;
}

const activeSessionsToClean = [];

try {
  // === 1. Static hygiene checks ===
  check('S1_no_math_random_in_server', !/Math\.random/.test(serverText));
  check('S2_no_hardcoded_pins_in_dist', scanDistForLeakedPins() === 0);
  check('S3_trust_proxy_configured', /app\.set\(\s*['"]trust proxy['"]\s*,\s*1\s*\)/.test(serverText));
  check('S4_sales_uses_requireVerifiedSession', /app\.post\(['"]\/api\/v1\/sales['"][\s\S]{0,160}requireVerifiedSession/.test(serverText));
  check('S5_sync_uses_requireVerifiedSession', /app\.post\(['"]\/api\/v1\/sync['"][\s\S]{0,160}requireVerifiedSession/.test(serverText));
  check('S6_getVerifiedCaller_checks_isSessionExpired', /function getVerifiedCaller[\s\S]{0,1400}isSessionExpired\(active\)/.test(serverText));

  // === 2. Auth & session lifecycle (T1-T13) ===
  let r = await req('/api/v1/auth/login-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'usr_super', sessionId: 't1' }),
  });
  check('T1_login_no_pin_401', r.status === 401, `status=${r.status}`);

  r = await req('/api/v1/auth/login-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'usr_super', pinCode: '000000', sessionId: 't2' }),
  });
  check('T2_login_wrong_pin_401', r.status === 401, `status=${r.status}`);

  const sup = await loginAs('usr_super');
  activeSessionsToClean.push(['usr_super', sup.sid, sup.cookie]);
  check('T3_login_valid_pin_200', sup.status === 200 && Boolean(sup.sid));
  check('T4_refresh_cookie_set', Boolean(sup.cookie));

  r = await req(`/api/v1/auth/session-status?userId=usr_super&sessionId=${encodeURIComponent(sup.sid)}`);
  check('T5_session_status_valid', r.status === 200 && r.body?.valid === true);

  r = await req('/api/v1/auth/session-status?userId=usr_super');
  check('T6_session_status_no_sid_no_cookie', r.status === 200 && r.body?.valid === false && r.body?.reason === 'no_session' && r.body?.canRefresh === false);

  r = await req('/api/v1/auth/session-status?userId=usr_super', { headers: { Cookie: sup.cookie } });
  check('T7_session_status_no_sid_with_cookie', r.status === 200 && r.body?.valid === false && r.body?.canRefresh === true);

  r = await req('/api/v1/auth/refresh-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'usr_super' }),
  });
  check('T8_refresh_no_cookie_401', r.status === 401);

  r = await req('/api/v1/auth/refresh-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sup.cookie, Origin: BASE },
    body: JSON.stringify({ userId: 'usr_super' }),
  });
  const supRefreshedSid = r.body?.data?.sessionId || sup.sid;
  const supRefreshedCookie = getCookie(r, 'mizan_rt') || sup.cookie;
  activeSessionsToClean.length = 0;
  activeSessionsToClean.push(['usr_super', supRefreshedSid, supRefreshedCookie]);
  check('T9_refresh_with_cookie_200', r.status === 200 && r.body?.success === true && Boolean(r.body?.data?.sessionId));

  r = await req('/api/v1/role-templates', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-tenant-id': TENANT_ID },
    body: JSON.stringify({ templates: [] }),
  });
  check('T10_role_templates_unauth_401', r.status === 401);

  r = await req('/api/v1/health');
  check('T11_health_200', r.status === 200);

  r = await req('/api/v1/auth/login-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'usr_does_not_exist', pinCode: '1234', sessionId: 't12' }),
  });
  check('T12_login_unknown_user_403', r.status === 403);

  r = await req('/api/v1/auth/session-status?userId=usr_super&sessionId=sess_stale_xyz');
  check('T13_stale_session_status', r.status === 200 && r.body?.valid === false && r.body?.reason === 'replaced_by_other_device' && !r.body?.canRefresh);

  // === 3. Unauthenticated protection (P2, P3) ===
  r = await req('/api/v1/bootstrap', { headers: { 'x-tenant-id': TENANT_ID } });
  check('P2_bootstrap_unauth_401', r.status === 401);
  r = await req('/api/v1/bootstrap/public', { headers: { 'x-tenant-id': TENANT_ID } });
  const pubText = JSON.stringify(r.body || {});
  check('P2_bootstrap_public_200', r.status === 200);
  check('P2_bootstrap_public_no_pin_leak', !pubText.includes(extractDevPin('usr_super')) && !/"pinCode"\s*:/.test(pubText) && !/"pinHash"\s*:/.test(pubText));
  r = await req('/api/v1/bootstrap', { headers: authHeaders('usr_super', supRefreshedSid) });
  check('P2_bootstrap_auth_200', r.status === 200);

  r = await req('/api/v1/tenants');
  check('P3_tenants_unauth_401', r.status === 401);
  r = await req('/api/v1/tenants', { headers: authHeaders('usr_super', supRefreshedSid) });
  check('P3_tenants_auth_200', r.status === 200);
  r = await req('/api/v1/store/orders', { headers: { 'x-tenant-id': TENANT_ID } });
  check('P3_store_orders_unauth_401', r.status === 401);
  r = await req(`/api/v1/events?tenantId=${TENANT_ID}`);
  check('P3_events_unauth_401', r.status === 401);
  r = await req(`/api/v1/products?tenantId=${TENANT_ID}`);
  check('P3_products_unauth_401', r.status === 401);

  // === 4. Condition 1: Bootstrap RBAC filtering matrix ===
  const cash = await loginAs('usr_nakheel_cashier1');
  activeSessionsToClean.push(['usr_nakheel_cashier1', cash.sid, cash.cookie]);
  const cb = await req('/api/v1/bootstrap', { headers: authHeaders('usr_nakheel_cashier1', cash.sid) });
  const cd = cb.body?.data || {};
  check('C1_cashier_bootstrap_no_cost_or_wh', cb.status === 200 && !(cd.products || []).some((p) => (p.variants || []).some((v) => 'cost' in v || 'stockByWarehouse' in v)));
  check('C1_cashier_bootstrap_no_sensitive_keys', !['suppliers', 'purchases', 'purchaseOrders', 'expenses', 'accountingVouchers', 'apiKeys', 'webhooks', 'pushRules', 'auditLogs'].some((k) => k in cd));

  const pr = await req(`/api/v1/products?tenantId=${TENANT_ID}`, { headers: authHeaders('usr_nakheel_cashier1', cash.sid) });
  const prods = Array.isArray(pr.body?.data) ? pr.body.data : [];
  check('P3_products_cashier_cost_stripped', pr.status === 200 && !prods.some((p) => (p.variants || []).some((v) => 'cost' in v)));

  const wh = await loginAs('usr_nakheel_wh');
  activeSessionsToClean.push(['usr_nakheel_wh', wh.sid, wh.cookie]);
  const wb = await req('/api/v1/bootstrap', { headers: authHeaders('usr_nakheel_wh', wh.sid) });
  const wd = wb.body?.data || {};
  check('C1_warehouse_bootstrap_no_cost_keeps_wh', wb.status === 200 && !(wd.products || []).some((p) => (p.variants || []).some((v) => 'cost' in v)) && (wd.products || []).some((p) => (p.variants || []).some((v) => 'stockByWarehouse' in v)) && !('apiKeys' in wd));

  const mgr = await loginAs('usr_nakheel_mgr');
  activeSessionsToClean.push(['usr_nakheel_mgr', mgr.sid, mgr.cookie]);
  const mb = await req('/api/v1/bootstrap', { headers: authHeaders('usr_nakheel_mgr', mgr.sid) });
  const md = mb.body?.data || {};
  check('C1_manager_bootstrap_ops_no_secrets', mb.status === 200 && (md.products || []).some((p) => (p.variants || []).some((v) => 'cost' in v)) && Array.isArray(md.suppliers) && Array.isArray(md.pushRules) && !('apiKeys' in md) && !('webhooks' in md));

  const sb = await req('/api/v1/bootstrap', { headers: authHeaders('usr_super', supRefreshedSid) });
  const sd = sb.body?.data || {};
  check('C1_super_admin_bootstrap_full', sb.status === 200 && Array.isArray(sd.apiKeys) && Array.isArray(sd.webhooks) && Array.isArray(sd.suppliers));

  // === 5. Condition 2: Body limits & auth-before-parse ===
  const big = 'x'.repeat(1_500_000);
  r = await req('/api/v1/admin/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': TENANT_ID }, body: JSON.stringify({ pad: big }) });
  check('C2_backup_restore_1_5mb_unauth_401', r.status === 401);
  r = await req('/api/v1/tenant-state', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-tenant-id': TENANT_ID }, body: JSON.stringify({ pad: big }) });
  check('C2_tenant_state_1_5mb_unauth_401', r.status === 401);
  r = await req('/api/v1/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': TENANT_ID }, body: JSON.stringify({ pad: big, items: [] }) });
  check('C2_sync_1_5mb_unauth_401', r.status === 401);
  r = await req('/api/v1/admin/backup/restore', { method: 'POST', headers: authHeaders('usr_super', supRefreshedSid), body: JSON.stringify({ pad: big }) });
  check('C2_backup_restore_1_5mb_admin_not_413', r.status !== 413 && (r.status === 422 || r.status === 400 || r.status === 200), `status=${r.status}`);
  r = await req('/api/v1/admin/backup/restore', { method: 'POST', headers: authHeaders('usr_nakheel_cashier1', cash.sid), body: JSON.stringify({ pad: big }) });
  check('C2_backup_restore_cashier_403', r.status === 403);
  r = await req('/api/v1/tenant-state', { method: 'PUT', headers: authHeaders('usr_nakheel_mgr', mgr.sid), body: JSON.stringify({ _pad: big }) });
  check('C2_tenant_state_1_5mb_manager_200', r.status === 200);
  r = await req('/api/v1/sync', { method: 'POST', headers: authHeaders('usr_nakheel_cashier1', cash.sid), body: JSON.stringify({ _pad: big, items: [] }) });
  check('C2_sync_1_5mb_cashier_200', r.status === 200);

  // === 6. Condition 3: /sales & /sync session verification ===
  r = await req('/api/v1/sales', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': TENANT_ID }, body: '{}' });
  check('C3_sales_unauth_401', r.status === 401);
  r = await req('/api/v1/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': TENANT_ID }, body: JSON.stringify({ items: [] }) });
  check('C3_sync_unauth_401', r.status === 401);
  r = await req('/api/v1/sales', { method: 'POST', headers: authHeaders('usr_nakheel_cashier1', 'sess_stale_xyz'), body: '{}' });
  check('C3_sales_stale_401', r.status === 401);
  r = await req('/api/v1/sync', { method: 'POST', headers: authHeaders('usr_nakheel_cashier1', 'sess_stale_xyz'), body: JSON.stringify({ items: [] }) });
  check('C3_sync_stale_401', r.status === 401);
  r = await req('/api/v1/sales', { method: 'POST', headers: authHeaders('usr_nakheel_cashier1', cash.sid), body: '{}' });
  check('C3_sales_valid_reaches_handler', r.status !== 401 && r.status !== 403, `status=${r.status}`);

  // === 7. Condition 5: RBAC write matrix (cashier & branch_manager) ===
  const before = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  await req('/api/v1/tenant-state', { method: 'PUT', headers: authHeaders('usr_nakheel_cashier1', cash.sid), body: JSON.stringify({ users: [], branches: [] }) });
  await req('/api/v1/tenant-state', { method: 'PUT', headers: authHeaders('usr_nakheel_mgr', mgr.sid), body: JSON.stringify({ users: [], branches: [], apiKeys: [], webhooks: [], pushRules: [] }) });
  const after = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  check('P4_cashier_rbac_users_branches_intact', after.users.length === before.users.length && after.branches.length === before.branches.length);
  check('C5_mgr_rbac_restricted_intact', after.users.length === before.users.length && after.branches.length === before.branches.length && after.apiKeys.length === before.apiKeys.length && after.webhooks.length === before.webhooks.length && (after.pushRules || []).length === (before.pushRules || []).length);
  r = await req('/api/v1/tenant-state', { method: 'PUT', headers: authHeaders('usr_nakheel_mgr', mgr.sid), body: JSON.stringify({ products: before.products.filter((p) => p.tenantId === TENANT_ID) }) });
  check('C5_mgr_can_write_products', r.status === 200);
  r = await req('/api/v1/tenant-state', { method: 'PUT', headers: authHeaders('usr_super', supRefreshedSid), body: JSON.stringify({ branches: before.branches.filter((b) => b.tenantId === TENANT_ID) }) });
  check('C5_super_admin_can_write_branches', r.status === 200);

  // === 8. Security headers, body limit, hosting endpoints (P6, P7, P9) ===
  r = await req('/');
  const expectReportOnly = process.env.CSP_REPORT_ONLY === 'true';
  const cspHeader = expectReportOnly
    ? r.headers.get('content-security-policy-report-only') || ''
    : r.headers.get('content-security-policy') || '';
  check('P6_security_headers_helmet', (r.headers.get('x-content-type-options') || '').toLowerCase() === 'nosniff');
  check('P6_csp_enforced_no_upgrade', Boolean(cspHeader) && !cspHeader.includes('upgrade-insecure-requests') && !cspHeader.includes("'unsafe-eval'"), `reportOnly=${expectReportOnly} header=${Boolean(cspHeader)}`);
  r = await req('/api/v1/auth/login-session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pad: 'x'.repeat(1_200_000) }) });
  check('P7_body_limit_413', r.status === 413);
  r = await req('/api/v1/hosting/package.zip', { headers: authHeaders('usr_super', supRefreshedSid) });
  check('P9_runtime_build_disabled_503', r.status === 503);
  r = await req('/api/v1/hosting/download-prebuild', { headers: authHeaders('usr_super', supRefreshedSid) });
  check('P9_download_prebuild_200', r.status === 200);

  // === 9. Condition 4: trust proxy independent rate limit buckets ===
  // Use unique test IPs per run so repeated executions stay deterministic
  const oct = Math.floor(Math.random() * 200) + 10;
  const ip1 = `198.51.100.${oct}`;
  const ip2 = `198.51.100.${(oct % 200) + 1}`;
  let blockedAt = 0;
  for (let i = 1; i <= 22; i++) {
    const rl = await req('/api/v1/auth/login-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip1 },
      body: JSON.stringify({ userId: 'usr_rl_probe', pinCode: 'bad' }),
    });
    if (rl.status === 429 && !blockedAt) blockedAt = i;
  }
  const rl2 = await req('/api/v1/auth/login-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip2 },
    body: JSON.stringify({ userId: 'usr_rl_probe', pinCode: 'bad' }),
  });
  check('C4_trust_proxy_independent_rl', blockedAt === 21 && rl2.status === 403, `blockedAt=${blockedAt} ip2=${rl2.status}`);
} finally {
  for (const [uid, sid, cookie] of activeSessionsToClean) {
    await logoutAs(uid, sid, cookie).catch(() => {});
  }
}

const passed = results.filter((x) => x.ok).length;
console.log(`SECURITY_SUITE: ${passed}/${results.length} PASS`);
if (passed !== results.length) process.exit(1);
