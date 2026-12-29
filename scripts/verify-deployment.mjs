const rawTarget = process.argv[2] || process.env.DEPLOY_URL || 'http://localhost:3000';
const baseUrl = rawTarget.replace(/\/+$/, '');

let passed = 0;
let failed = 0;
let warned = 0;

function pass(name, detail = '') {
  passed += 1;
  console.log(`PASS  ${name}${detail ? ` :: ${detail}` : ''}`);
}

function fail(name, detail = '') {
  failed += 1;
  console.error(`FAIL  ${name}${detail ? ` :: ${detail}` : ''}`);
}

function warn(name, detail = '') {
  warned += 1;
  console.warn(`WARN  ${name}${detail ? ` :: ${detail}` : ''}`);
}

async function main() {
  console.log(`Verifying A33maly deployment at: ${baseUrl}\n`);

  const parsed = new URL(baseUrl);
  const isLocalHost = ['localhost', '127.0.0.1'].includes(parsed.hostname);
  if (parsed.protocol === 'https:') {
    pass('https_scheme', parsed.origin);
  } else if (isLocalHost) {
    warn('https_scheme', 'Local HTTP URL — production Hostinger deployment must use HTTPS');
  } else {
    warn('https_scheme', 'Target URL is HTTP; enable SSL in hPanel so Secure refresh cookies work');
  }

  // 1. Public health check
  try {
    const res = await fetch(`${baseUrl}/api/v1/health/public`, { redirect: 'manual' });
    const ct = res.headers.get('content-type') || '';
    const body = ct.includes('application/json') ? await res.json() : null;
    if (res.status === 200 && body?.ok === true) {
      pass('health_public', '200 OK { ok: true }');
    } else {
      fail('health_public', `status=${res.status} ct=${ct}`);
    }
  } catch (err) {
    fail('health_public', err instanceof Error ? err.message : String(err));
  }

  // 2. Root HTML, CSP headers, and production dist asset check
  let html = '';
  try {
    const res = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    html = await res.text();
    const nosniff = (res.headers.get('x-content-type-options') || '').toLowerCase() === 'nosniff';
    const csp = res.headers.get('content-security-policy') || '';
    const cspReportOnly = res.headers.get('content-security-policy-report-only') || '';

    if (res.status === 200) {
      pass('root_html', `status=200 bytes=${html.length}`);
    } else {
      fail('root_html', `status=${res.status}`);
    }

    if (nosniff) {
      pass('x_content_type_options', 'nosniff');
    } else {
      fail('x_content_type_options', 'missing nosniff header');
    }

    if (csp && !cspReportOnly && csp.includes("script-src 'self'") && !csp.includes("'unsafe-eval'")) {
      pass('csp_enforced', "Content-Security-Policy active (script-src 'self')");
    } else {
      fail('csp_enforced', `csp=${Boolean(csp)} reportOnly=${Boolean(cspReportOnly)}`);
    }

    const usesDevEntry = html.includes('/src/main.tsx');
    if (!usesDevEntry) {
      pass('production_dist_html', 'serves built bundle (not dev /src/main.tsx)');
    } else if (isLocalHost) {
      warn('production_dist_html', 'Dev server running with /src/main.tsx (expected in npm run dev)');
    } else {
      fail('production_dist_html', 'Root dev index.html served instead of dist/index.html — check Node.js App in hPanel');
    }

    const assetMatch = html.match(/src=["'](\/assets\/[^"']+\.js)["']/);
    if (assetMatch) {
      const assetUrl = `${baseUrl}${assetMatch[1]}`;
      const assetRes = await fetch(assetUrl);
      const assetCt = assetRes.headers.get('content-type') || '';
      if (assetRes.status === 200 && assetCt.includes('javascript')) {
        pass('bundle_asset_fetch', `${assetMatch[1]} -> 200`);
      } else {
        fail('bundle_asset_fetch', `${assetMatch[1]} -> status=${assetRes.status} ct=${assetCt}`);
      }
    }
  } catch (err) {
    fail('root_html', err instanceof Error ? err.message : String(err));
  }

  // 3. Install / Pre-Flight status
  try {
    const res = await fetch(`${baseUrl}/api/v1/install/status`);
    const st = await res.json();
    if (res.status === 200 && st?.success) {
      pass(
        'install_status',
        `installed=${st.installed} node=${st.nodeVersion} distBuilt=${st.distBuilt} serverJs=${st.serverJsExists}`
      );
      if (st.distBuilt) pass('preflight_dist_built', 'dist/index.html ready');
      else fail('preflight_dist_built', 'dist/index.html missing on server');

      if (st.dataWritable && st.envWritable) {
        pass('preflight_writable', 'data/ and .env writable');
      } else {
        fail('preflight_writable', `dataWritable=${st.dataWritable} envWritable=${st.envWritable}`);
      }

      if (st.isSubfolder) {
        fail('preflight_subdomain_root', 'Detected subfolder mount; deploy on an independent subdomain root');
      } else {
        pass('preflight_subdomain_root', 'Root path OK');
      }

      if (st.cspEnforced && st.runtimeBuildDisabled) {
        pass('preflight_security_flags', 'CSP enforced & runtime build disabled');
      } else {
        warn('preflight_security_flags', `cspEnforced=${st.cspEnforced} runtimeBuildDisabled=${st.runtimeBuildDisabled}`);
      }
    } else {
      fail('install_status', `status=${res.status}`);
    }
  } catch (err) {
    fail('install_status', err instanceof Error ? err.message : String(err));
  }

  // 4. Storefront & PWA manifest
  try {
    const [storeRes, manifestRes] = await Promise.all([
      fetch(`${baseUrl}/store`),
      fetch(`${baseUrl}/api/v1/manifest.webmanifest`),
    ]);
    if (storeRes.status === 200) pass('store_route', '200 OK');
    else fail('store_route', `status=${storeRes.status}`);

    if (manifestRes.status === 200) pass('pwa_manifest', '200 OK');
    else fail('pwa_manifest', `status=${manifestRes.status}`);
  } catch (err) {
    fail('store_and_manifest', err instanceof Error ? err.message : String(err));
  }

  console.log(`\nSUMMARY: ${passed} PASS, ${warned} WARN, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('verify-deployment failed:', err);
  process.exit(1);
});
