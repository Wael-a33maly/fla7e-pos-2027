import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';
const MODE = process.argv[2] || 'all'; // all | sales | sync
const LABEL = process.argv[3] || 'baseline'; // baseline | after
const REPORTS_DIR = path.resolve('load-tests/reports');

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function login(userId, pinCode) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, sessionId: `load_${userId}_${Date.now()}` }),
  });
  const json = await res.json();
  return {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': userId,
    'X-Session-ID': json?.data?.sessionId || '',
  };
}

async function bench(name, totalRequests, concurrency, fn) {
  const durations = [];
  let errors = 0;
  let rateLimited = 0;
  const startAll = performance.now();

  let cursor = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const i = cursor;
      cursor += 1;
      if (i >= totalRequests) break;
      const t0 = performance.now();
      try {
        const status = await fn(i);
        const dt = performance.now() - t0;
        durations.push(dt);
        if (status === 429) rateLimited += 1;
        else if (status >= 400) errors += 1;
      } catch {
        durations.push(performance.now() - t0);
        errors += 1;
      }
    }
  });
  await Promise.all(workers);

  const elapsedSec = Math.max(0.001, (performance.now() - startAll) / 1000);
  durations.sort((a, b) => a - b);
  const avg = durations.reduce((s, x) => s + x, 0) / Math.max(1, durations.length);
  const p50 = percentile(durations, 50);
  const p95 = percentile(durations, 95);
  const p99 = percentile(durations, 99);
  const rps = Number((totalRequests / elapsedSec).toFixed(1));
  const errorRate = Number(((errors / Math.max(1, totalRequests)) * 100).toFixed(2));
  return { name, totalRequests, concurrency, avgMs: Number(avg.toFixed(2)), p50Ms: p50, p95Ms: p95, p99Ms: p99, rps, errors, rateLimited, errorRate };
}

function renderHtml(baseline, after) {
  const rows = (after || baseline).scenarios.map((s) => {
    const b = baseline?.scenarios?.find((x) => x.name === s.name);
    const delta = b && after ? `${(s.p95Ms - b.p95Ms).toFixed(2)} ms` : '—';
    return `<tr><td>${s.name}</td><td>${b ? b.p95Ms : '—'} ms</td><td>${after ? s.p95Ms : '—'} ms</td><td>${delta}</td><td>${s.rps}</td><td>${s.errorRate}%</td></tr>`;
  }).join('');
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير اختبارات الحمل P6-2</title>
<style>body{font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a;padding:2rem}table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden}th,td{padding:.75rem;border-bottom:1px solid #e2e8f0;text-align:right}th{background:#f1f5f9}</style>
</head><body><h1>تقرير اختبارات الحمل (Node Benchmark — بديل k6)</h1>
<p>الهدف: p95 &lt; 500ms · معدل الخطأ &lt; 1%</p>
<table><thead><tr><th>السيناريو</th><th>Baseline p95</th><th>After p95</th><th>الفرق</th><th>RPS</th><th>الخطأ</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}

async function main() {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const cashierHeaders = await login('usr_nakheel_cashier1', '3030');
  const mgrHeaders = await login('usr_nakheel_mgr', '2020');
  const scenarios = [];

  if (MODE === 'all' || MODE === 'sales') {
    scenarios.push(
      await bench('products-list-cached', 80, 10, async () => {
        const r = await fetch(`${BASE}/api/v1/products?per_page=20`, { headers: cashierHeaders });
        await r.arrayBuffer();
        return r.status;
      })
    );
    scenarios.push(
      await bench('products-search', 60, 8, async (i) => {
        const q = encodeURIComponent(['قهوة', 'عصير', 'مياه', ''][i % 4]);
        const r = await fetch(`${BASE}/api/v1/products?q=${q}&per_page=20`, { headers: mgrHeaders });
        await r.arrayBuffer();
        return r.status;
      })
    );
    scenarios.push(
      await bench('bootstrap-public', 80, 10, async () => {
        const r = await fetch(`${BASE}/api/v1/bootstrap/public`, { headers: { 'X-Tenant-ID': TENANT_ID } });
        await r.arrayBuffer();
        return r.status;
      })
    );
  }

  if (MODE === 'all' || MODE === 'sync') {
    scenarios.push(
      await bench('sync-empty-batch', 10, 4, async () => {
        const r = await fetch(`${BASE}/api/v1/sync`, {
          method: 'POST',
          headers: mgrHeaders,
          body: JSON.stringify({ items: [] }),
        });
        await r.arrayBuffer();
        return r.status;
      })
    );
    scenarios.push(
      await bench('ping-probe', 100, 12, async () => {
        const r = await fetch(`${BASE}/api/v1/ping`, { method: 'HEAD' });
        return r.status;
      })
    );
  }

  const report = {
    label: LABEL,
    mode: MODE,
    runner: 'node-fetch-benchmark (k6 binary not installed in container)',
    generatedAt: new Date().toISOString(),
    scenarios,
  };

  const outFile = path.join(REPORTS_DIR, `${LABEL}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  const baselinePath = path.join(REPORTS_DIR, 'baseline.json');
  const afterPath = path.join(REPORTS_DIR, 'after.json');
  const baseline = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf-8')) : null;
  const after = fs.existsSync(afterPath) ? JSON.parse(fs.readFileSync(afterPath, 'utf-8')) : null;
  fs.writeFileSync(path.join(REPORTS_DIR, 'report.html'), renderHtml(baseline, after));

  console.log(`\n=== LOAD REPORT (${LABEL}) ===`);
  for (const s of scenarios) {
    console.log(`${s.name}: p50=${s.p50Ms}ms p95=${s.p95Ms}ms avg=${s.avgMs}ms rps=${s.rps} err=${s.errorRate}% rl=${s.rateLimited}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
