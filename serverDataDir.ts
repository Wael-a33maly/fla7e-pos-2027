import fs from 'node:fs';
import path from 'node:path';

export interface DataDirResolution {
  dataDir: string;
  legacyDataDir: string;
  appRoot: string;
  resolvedFrom: 'env' | 'default';
  insideBuildDir: boolean;
  writable: boolean;
  error: string | null;
}

export interface DataFilePaths {
  storePath: string;
  installLockPath: string;
  dbConfigPath: string;
  storeSessionSecretPath: string;
  backupsDir: string;
  fiscalArchivesDir: string;
}

export interface DataDirMigrationReport {
  migratedFiles: string[];
  skippedFiles: string[];
  errors: string[];
}

export interface DataDirInspection {
  dataDir: string;
  legacyDataDir: string;
  resolvedFrom: 'env' | 'default';
  insideBuildDir: boolean;
  writable: boolean;
  error: string | null;
  files: {
    storeJson: boolean;
    dbConfig: boolean;
    installLock: boolean;
    sessionSecret: boolean;
    backupsCount: number;
  };
  migrationHint: string;
}

export function resolveDataDir(options?: { appRoot?: string; envDataDir?: string }): DataDirResolution {
  const appRoot = path.resolve(options?.appRoot || process.cwd());
  const legacyDataDir = path.resolve(appRoot, 'data');
  const rawEnv =
    options?.envDataDir !== undefined ? String(options.envDataDir).trim() : String(process.env.DATA_DIR || '').trim();

  const resolvedFrom: 'env' | 'default' = rawEnv ? 'env' : 'default';
  const dataDir = rawEnv ? path.resolve(rawEnv) : legacyDataDir;

  const insideBuildDir = dataDir === appRoot || dataDir.startsWith(appRoot + path.sep);

  let writable = false;
  let error: string | null = null;
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const probe = path.join(dataDir, `.data_dir_probe_${process.pid}_${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf-8');
    fs.unlinkSync(probe);
    writable = true;
  } catch (err) {
    writable = false;
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    dataDir,
    legacyDataDir,
    appRoot,
    resolvedFrom,
    insideBuildDir,
    writable,
    error,
  };
}

export function getDataFilePaths(dataDir: string): DataFilePaths {
  const root = path.resolve(dataDir);
  return {
    storePath: path.join(root, 'mizan-store.json'),
    installLockPath: path.join(root, 'install-lock.json'),
    dbConfigPath: path.join(root, 'db-config.json'),
    storeSessionSecretPath: path.join(root, 'store-session.secret'),
    backupsDir: path.join(root, 'backups'),
    fiscalArchivesDir: path.join(root, 'fiscal-archives'),
  };
}

export function resolveReadableDataFile(primaryPath: string, legacyDir: string, fileName: string): string | null {
  try {
    if (fs.existsSync(primaryPath)) return primaryPath;
  } catch {
    // ignore stat errors
  }
  const legacyPath = path.join(path.resolve(legacyDir), fileName);
  if (path.resolve(legacyPath) !== path.resolve(primaryPath)) {
    try {
      if (fs.existsSync(legacyPath)) return legacyPath;
    } catch {
      // ignore stat errors
    }
  }
  return null;
}

function copyDirectoryMissingFiles(srcDir: string, destDir: string, prefixLabel: string, report: DataDirMigrationReport) {
  if (!fs.existsSync(srcDir)) return;
  try {
    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const srcFile = path.join(srcDir, entry.name);
      const destFile = path.join(destDir, entry.name);
      if (fs.existsSync(destFile)) {
        report.skippedFiles.push(`${prefixLabel}/${entry.name}`);
        continue;
      }
      fs.copyFileSync(srcFile, destFile);
      report.migratedFiles.push(`${prefixLabel}/${entry.name}`);
    }
  } catch (err) {
    report.errors.push(`${prefixLabel}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function migrateLegacyDataDirIfNeeded(
  dataDir: string,
  legacyDataDir: string,
  writable: boolean
): DataDirMigrationReport {
  const report: DataDirMigrationReport = {
    migratedFiles: [],
    skippedFiles: [],
    errors: [],
  };

  if (!writable) return report;
  if (path.resolve(dataDir) === path.resolve(legacyDataDir)) return report;
  if (!fs.existsSync(legacyDataDir)) return report;

  const filesToMigrate: Array<{ name: string; mode?: number }> = [
    { name: 'mizan-store.json' },
    { name: 'db-config.json' },
    { name: 'install-lock.json' },
    { name: 'store-session.secret', mode: 0o600 },
  ];

  for (const item of filesToMigrate) {
    const src = path.join(legacyDataDir, item.name);
    const dest = path.join(dataDir, item.name);
    try {
      if (!fs.existsSync(src)) continue;
      if (fs.existsSync(dest)) {
        report.skippedFiles.push(item.name);
        continue;
      }
      fs.copyFileSync(src, dest);
      if (item.mode) {
        try {
          fs.chmodSync(dest, item.mode);
        } catch {
          // chmod may not apply on all filesystems
        }
      }
      report.migratedFiles.push(item.name);
    } catch (err) {
      report.errors.push(`${item.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  copyDirectoryMissingFiles(path.join(legacyDataDir, 'backups'), path.join(dataDir, 'backups'), 'backups', report);
  copyDirectoryMissingFiles(
    path.join(legacyDataDir, 'fiscal-archives'),
    path.join(dataDir, 'fiscal-archives'),
    'fiscal-archives',
    report
  );

  return report;
}

export function inspectDataDir(resolution: DataDirResolution): DataDirInspection {
  const paths = getDataFilePaths(resolution.dataDir);
  let backupsCount = 0;
  try {
    if (fs.existsSync(paths.backupsDir)) {
      backupsCount = fs.readdirSync(paths.backupsDir).filter((f) => f.endsWith('.json')).length;
    }
  } catch {
    backupsCount = 0;
  }

  const safeCheck = (p: string) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  };

  let migrationHint = 'البيانات محفوظة في مسار مستقل خارج مجلد النشر.';
  if (!resolution.writable) {
    migrationHint = `المسار ${resolution.dataDir} غير قابل للكتابة (${resolution.error || 'تحقق من الصلاحيات'}).`;
  } else if (resolution.insideBuildDir) {
    migrationHint =
      'يُنصح بتعيين متغير البيئة DATA_DIR إلى مسار خارج مجلد النشر (مثل /home/USER/a33maly-data) لضمان عدم تأثر البيانات عند التحديثات.';
  }

  return {
    dataDir: resolution.dataDir,
    legacyDataDir: resolution.legacyDataDir,
    resolvedFrom: resolution.resolvedFrom,
    insideBuildDir: resolution.insideBuildDir,
    writable: resolution.writable,
    error: resolution.error,
    files: {
      storeJson: safeCheck(paths.storePath),
      dbConfig: safeCheck(paths.dbConfigPath),
      installLock: safeCheck(paths.installLockPath),
      sessionSecret: safeCheck(paths.storeSessionSecretPath),
      backupsCount,
    },
    migrationHint,
  };
}
