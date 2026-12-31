import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function collectFilesRecursive(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function extractRuntimePackages(bundledServerCode, pkgJson) {
  const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
  const allDeps = {
    ...(pkgJson.dependencies || {}),
    ...(pkgJson.devDependencies || {}),
  };
  const found = new Set();

  // Static ESM imports emitted by esbuild with --packages=external
  const importRegex = /^\s*import\s+(?:[^'"]*from\s+)?['"]([^'"]+)['"]/gm;
  let m;
  while ((m = importRegex.exec(bundledServerCode)) !== null) {
    const spec = m[1];
    if (!spec || spec.startsWith('.') || spec.startsWith('/') || builtins.has(spec)) continue;
    const pkgName = spec.startsWith('@')
      ? spec.split('/').slice(0, 2).join('/')
      : spec.split('/')[0];
    if (pkgName !== 'vite') {
      found.add(pkgName);
    }
  }

  // Always ensure core server runtime packages exist if declared
  for (const corePkg of ['express', 'helmet', 'mysql2', 'dotenv', 'jszip']) {
    if (allDeps[corePkg]) found.add(corePkg);
  }

  const runtimeDeps = {};
  for (const name of Array.from(found).sort()) {
    if (allDeps[name]) {
      runtimeDeps[name] = allDeps[name];
    }
  }
  return runtimeDeps;
}

async function generateMysqlSchemaArtifact() {
  const tmpSchemaModule = path.join(ROOT, '.tmp-hostinger-mysql-schema.mjs');
  try {
    await esbuild.build({
      entryPoints: [path.join(ROOT, 'serverMysql.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      outfile: tmpSchemaModule,
      logLevel: 'silent',
    });
    const mod = await import(`${pathToFileURL(tmpSchemaModule).href}?t=${Date.now()}`);
    const sql = typeof mod.generateMysqlSchemaSql === 'function' ? mod.generateMysqlSchemaSql('a33_') : '';
    const tableCount = typeof mod.getMysqlTableCount === 'function' ? mod.getMysqlTableCount('a33_') : 0;
    return { sql, tableCount };
  } finally {
    if (fs.existsSync(tmpSchemaModule)) {
      fs.unlinkSync(tmpSchemaModule);
    }
  }
}

async function main() {
  console.log('1) Building frontend (vite build -> dist/)...');
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

  const distDir = path.join(ROOT, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  if (!fs.existsSync(distIndex)) {
    console.error('WARNING: dist/index.html is missing after vite build! Aborting package creation.');
    process.exit(1);
  }

  console.log('2) Bundling server (esbuild -> server.js)...');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    outfile: path.join(ROOT, 'server.js'),
    banner: {
      js: "if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';",
    },
    logLevel: 'info',
  });

  const bundledServerCode = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf-8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));

  console.log('3) Generating MySQL schema SQL & production package.json...');
  const { sql: mysqlSchemaSql, tableCount } = await generateMysqlSchemaArtifact();

  const runtimeDeps = extractRuntimePackages(bundledServerCode, pkg);
  const blockedBuildPackages = [
    'vite',
    '@tailwindcss/vite',
    '@vitejs/plugin-react',
    'vite-plugin-pwa',
    'typescript',
    'tsx',
    'esbuild',
  ];
  for (const b of blockedBuildPackages) {
    delete runtimeDeps[b];
  }
  for (const key of Object.keys(runtimeDeps)) {
    if (key.startsWith('@types/')) {
      delete runtimeDeps[key];
    }
  }

  const hostingPkg = {
    name: 'a33maly-pos',
    version: pkg.version || '1.0.0',
    private: true,
    type: 'module',
    main: 'server.js',
    engines: {
      node: '>=22.0.0',
    },
    scripts: {
      start: 'NODE_ENV=production node server.js',
    },
    dependencies: runtimeDeps,
  };

  const envExample = [
    'NODE_ENV=production',
    'APP_NAME="A33maly"',
    'PORT=3000',
    'APP_URL="https://subdomain.example.com"',
    '',
    '# Hostinger Shared Hosting MySQL Settings (hPanel -> Databases -> MySQL Databases)',
    'DB_CONNECTION=mysql',
    'DB_HOST=localhost',
    'DB_PORT=3306',
    'DB_DATABASE=u123456789_a33maly',
    'DB_USERNAME=u123456789_admin',
    'DB_PASSWORD=',
    'DB_PREFIX=a33_',
    '',
    '# Security hardening flags (enabled by default in production)',
    'SECURITY_HARDENING="true"',
    'SECURITY_LEGACY_MODE="false"',
    'SECURITY_STRICT_AUTH="true"',
    'SESSION_TTL_MINUTES="60"',
    'CSP_REPORT_ONLY="false"',
    'ALLOW_RUNTIME_BUILD="false"',
    '',
  ].join('\n');

  const deployGuide = `# دليل رفع وتشغيل تطبيق A33maly على استضافة هوستنجر المشتركة (Hostinger Shared Hosting)

## 1. تحضير النطاق وقاعدة البيانات من hPanel
1. أنشئ **Subdomain مستقل** (مثل \`pos.yourdomain.com\`) وتأكد من تفعيل **SSL (HTTPS)** مجاناً.
2. من **hPanel ← Databases ← MySQL Databases** أنشئ قاعدة بيانات ومستخدم وكلمة مرور.

## 2. رفع الحزمة وتشغيل Node.js Web App
1. ارفع ملف \`a33maly-hostinger-YYYY-MM-DD.zip\` إلى مجلد النطاق الفرعي وفك الضغط.
   - لا ترفع \`node_modules\` ولا \`src/\` ولا \`index.html\` التطويري (الحزمة جاهزة وتحتوي \`dist/\` و\`server.js\` و\`app.js\`).
2. من **hPanel ← Advanced ← Node.js** (أو Websites ← Node.js App):
   - اختر **Node.js 22**.
   - **Application Startup File:** \`server.js\` (أو \`app.js\`).
   - **Application Mode:** \`Production\`.
   - اضغط **Run NPM Install** ثم **Start / Restart**.

## 3. معالج التنصيب التلقائي
افتح \`https://pos.yourdomain.com\` — سيظهر معالج التنصيب تلقائياً:
- يفحص الجاهزية (\`dist/\`, \`server.js\`, \`HTTPS\`, الصلاحيات).
- يختبر MySQL (جرّب \`localhost\` أولاً وسيحوّل تلقائياً إلى \`127.0.0.1\` عند الحاجة) وينشئ الجداول (${tableCount} جدولاً) تلقائياً.
- يحفظ بيانات الشركة، حساب السوبر أدمن، وملف \`.env\` كاملاً بمتغيرات الأمان الستة تلقائياً.
`;

  const zip = new JSZip();

  // Include compiled frontend dist/ ONLY
  for (const filePath of collectFilesRecursive(distDir)) {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    zip.file(rel, fs.readFileSync(filePath));
  }

  // Hostinger production entry points & configs
  zip.file('server.js', bundledServerCode);
  zip.file(
    'app.js',
    "if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';\nimport app from './server.js';\nexport default app;\n"
  );
  zip.file('package.json', JSON.stringify(hostingPkg, null, 2) + '\n');
  zip.file('.env.example', envExample);
  if (mysqlSchemaSql) {
    zip.file('database/a33maly_mysql_schema.sql', mysqlSchemaSql);
  }
  zip.file('HOSTINGER_SHARED_GUIDE_AR.md', deployGuide);

  // Strict verification of archive manifest before writing
  const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
  const warnings = [];
  if (!entries.includes('dist/index.html')) {
    warnings.push('dist/index.html is MISSING inside ZIP!');
  }
  if (entries.includes('index.html')) {
    warnings.push('CRITICAL: root index.html (dev template) leaked into ZIP!');
  }
  const forbiddenPrefixes = ['node_modules/', 'data/', 'backups/', '.git/', 'tests/', '.env', 'vite.config.', 'tsconfig.'];
  for (const entry of entries) {
    if (entry === '.env.example') continue;
    if (entry.endsWith('.zip')) {
      warnings.push(`Nested zip leaked into ZIP: ${entry}`);
    }
    if (forbiddenPrefixes.some((p) => entry === p || entry.startsWith(p))) {
      warnings.push(`Forbidden dev/secret entry in ZIP: ${entry}`);
    }
    if (entry.startsWith('src/') && !entry.startsWith('dist/')) {
      warnings.push(`Dev source entry leaked in ZIP: ${entry}`);
    }
  }

  if (warnings.length > 0) {
    for (const w of warnings) console.error(`ERROR: ${w}`);
    process.exit(1);
  }

  const dateTag = new Date().toISOString().slice(0, 10);
  const outName = `a33maly-hostinger-${dateTag}.zip`;
  const outPath = path.join(ROOT, outName);

  console.log(`4) Compressing ${entries.length} files -> ${outName}...`);
  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  fs.writeFileSync(outPath, zipBuffer);

  const sizeMb = (zipBuffer.length / (1024 * 1024)).toFixed(2);
  console.log('');
  console.log('=== Hostinger Upload Package Ready ===');
  console.log(`File       : ${outName}`);
  console.log(`Size       : ${sizeMb} MB (${zipBuffer.length} bytes)`);
  console.log(`Files      : ${entries.length}`);
  console.log(`RuntimeDeps: ${Object.keys(runtimeDeps).join(', ')}`);
  console.log(`dist/index : OK`);
  console.log(`root index : excluded (OK)`);
}

main().catch((err) => {
  console.error('build-hostinger failed:', err);
  process.exit(1);
});
