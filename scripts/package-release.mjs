import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function copyFilteredDir(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const name = entry.name;
    if (
      name === 'node_modules' ||
      name === '.git' ||
      name === 'tests' ||
      name === 'load-tests' ||
      /\.test\./i.test(name) ||
      /\.secret$/i.test(name)
    ) {
      continue;
    }
    const srcPath = path.join(srcDir, name);
    const destPath = path.join(destDir, name);
    if (entry.isDirectory()) {
      copyFilteredDir(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function listFilesRecursive(dirPath, baseDir = dirPath) {
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, baseDir));
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return out.sort();
}

function verifyEnvKeysPresent(envPath) {
  if (!fs.existsSync(envPath)) {
    throw new Error('Missing local .env file — cannot build production release package.');
  }
  const content = fs.readFileSync(envPath, 'utf8');
  const required = [
    'APP_ENCRYPTION_KEY',
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'ALLOW_RUNTIME_BUILD',
    'NODE_ENV',
  ];
  const missing = required.filter((k) => {
    const m = content.match(new RegExp(`^${k}=(.+)$`, 'm'));
    return !m || !m[1].replace(/^["']|["']$/g, '').trim();
  });
  if (missing.length > 0) {
    throw new Error(`Local .env missing required keys: ${missing.join(', ')}`);
  }
}

function main() {
  const distDir = path.join(ROOT, 'dist');
  const serverJs = path.join(ROOT, 'server.js');
  const appJs = path.join(ROOT, 'app.js');
  const publicDir = path.join(ROOT, 'public');
  const envPath = path.join(ROOT, '.env');
  const envExamplePath = path.join(ROOT, '.env.example');
  const checklistPath = path.join(ROOT, 'docs', 'deploy-checklist.md');
  const pkgPath = path.join(ROOT, 'package.json');
  const lockPath = path.join(ROOT, 'package-lock.json');

  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.log('dist/index.html missing — running npm run build...');
    execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
  }
  if (!fs.existsSync(serverJs)) {
    console.log('server.js missing — running npm run build:server...');
    execSync('npm run build:server', { cwd: ROOT, stdio: 'inherit' });
  }
  verifyEnvKeysPresent(envPath);

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostinger-release-'));
  try {
    copyFilteredDir(distDir, path.join(stageDir, 'dist'));
    copyFilteredDir(publicDir, path.join(stageDir, 'public'));
    fs.copyFileSync(serverJs, path.join(stageDir, 'server.js'));
    fs.copyFileSync(appJs, path.join(stageDir, 'app.js'));
    fs.copyFileSync(pkgPath, path.join(stageDir, 'package.json'));
    if (fs.existsSync(lockPath)) {
      fs.copyFileSync(lockPath, path.join(stageDir, 'package-lock.json'));
    }
    fs.copyFileSync(envPath, path.join(stageDir, '.env'));
    fs.copyFileSync(envExamplePath, path.join(stageDir, '.env.example'));
    fs.mkdirSync(path.join(stageDir, 'docs'), { recursive: true });
    fs.copyFileSync(checklistPath, path.join(stageDir, 'docs', 'deploy-checklist.md'));

    // Guardrail: verify forbidden paths did not slip in
    const allFiles = listFilesRecursive(stageDir);
    const forbidden = allFiles.filter(
      (f) =>
        f.startsWith('node_modules/') ||
        f.startsWith('tests/') ||
        f.startsWith('load-tests/') ||
        f.startsWith('.git/') ||
        /\.test\./i.test(f) ||
        /^data\/.*\.secret$/i.test(f)
    );
    if (forbidden.length > 0) {
      throw new Error(`Forbidden files leaked into release stage: ${forbidden.join(', ')}`);
    }

    const deployDir = path.join(ROOT, 'deploy');
    fs.mkdirSync(deployDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outFile = path.join(deployDir, `hostinger-release-${stamp}.tar.gz`);

    execFileSync('tar', ['-czf', outFile, '-C', stageDir, '.']);
    const stat = fs.statSync(outFile);
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
    console.log(`RELEASE_ARCHIVE=${path.relative(ROOT, outFile)}`);
    console.log(`RELEASE_SIZE_BYTES=${stat.size} (${sizeMb} MB)`);
    console.log(`RELEASE_FILE_COUNT=${allFiles.length}`);
    console.log('RELEASE_FILES:');
    for (const f of allFiles) console.log(`  - ${f}`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

main();
