export interface BackupSnapshotSummary {
  version: string;
  createdAt: string;
  tenantName?: string;
  counts: {
    products: number;
    customers: number;
    suppliers: number;
    invoices: number;
    purchases: number;
    expenses: number;
    accountingVouchers: number;
    shifts: number;
  };
  byteSize: number;
}

export interface StoredAutoBackup {
  id: string;
  createdAt: string;
  schedule: 'daily' | 'weekly' | 'manual';
  summary: BackupSnapshotSummary;
  jsonPayload: string;
}

export function inspectBackupPayload(rawJson: string): {
  valid: boolean;
  error?: string;
  summary?: BackupSnapshotSummary;
  data?: Record<string, unknown>;
} {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'صيغة ملف النسخة الاحتياطية غير صالحة.' };
    }
    const obj = parsed as Record<string, unknown>;
    const payload =
      obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : obj;

    const len = (k: string) => (Array.isArray(payload[k]) ? (payload[k] as unknown[]).length : 0);
    const counts = {
      products: len('products'),
      customers: len('customers'),
      suppliers: len('suppliers'),
      invoices: len('invoices'),
      purchases: len('purchases'),
      expenses: len('expenses'),
      accountingVouchers: len('accountingVouchers'),
      shifts: len('shifts'),
    };
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (total === 0) {
      return { valid: false, error: 'الملف لا يحتوي على أي سجلات قابلة للاستعادة.' };
    }
    return {
      valid: true,
      data: payload,
      summary: {
        version: String(obj.version || '1.0'),
        createdAt: String(obj.createdAt || obj.exportedAt || new Date().toISOString()),
        tenantName: typeof obj.tenantName === 'string' ? obj.tenantName : undefined,
        counts,
        byteSize: rawJson.length,
      },
    };
  } catch {
    return { valid: false, error: 'تعذر قراءة ملف JSON — تأكد من سلامة الملف.' };
  }
}

export function shouldRunAutoBackup(
  schedule: 'off' | 'daily' | 'weekly' | undefined,
  lastRunIso: string | undefined,
  nowMs = Date.now()
): boolean {
  if (!schedule || schedule === 'off') return false;
  if (!lastRunIso) return true;
  const lastMs = new Date(lastRunIso).getTime();
  if (!Number.isFinite(lastMs)) return true;
  const minIntervalMs = schedule === 'weekly' ? 7 * 86_400_000 : 86_400_000;
  return nowMs - lastMs >= minIntervalMs;
}
