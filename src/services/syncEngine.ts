import { offlineDb } from '../db/dexieDb';
import { ConflictRecord, Invoice, Shift, SyncQueueItem } from '../types/pos';

export async function enqueueOfflineOperation(item: Omit<SyncQueueItem, 'id' | 'attempts' | 'status'>) {
  const existingCount = await offlineDb.syncQueue.where('uuid').equals(item.uuid).count();
  if (existingCount > 0) {
    return;
  }
  await offlineDb.syncQueue.add({
    ...item,
    status: 'pending',
    attempts: 0,
  });
}

export async function getPendingSyncItems(tenantId: string): Promise<SyncQueueItem[]> {
  return offlineDb.syncQueue
    .where('tenantId')
    .equals(tenantId)
    .filter((item) => item.status === 'pending' || item.status === 'failed')
    .toArray();
}

export async function processSyncQueue(tenantId: string): Promise<{
  syncedCount: number;
  duplicateCount: number;
  failedCount: number;
  conflicts: ConflictRecord[];
  syncedInvoices: Invoice[];
  updatedShifts: Shift[];
  errorMessage?: string;
}> {
  const pending = await getPendingSyncItems(tenantId);
  if (pending.length === 0) {
    return {
      syncedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      conflicts: [],
      syncedInvoices: [],
      updatedShifts: [],
    };
  }

  for (const item of pending) {
    if (item.id) {
      await offlineDb.syncQueue.update(item.id, { status: 'syncing', attempts: item.attempts + 1 });
    }
  }

  try {
    const res = await fetch('/api/v1/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-ID': tenantId,
      },
      body: JSON.stringify({
        items: pending.map((p) => ({
          uuid: p.uuid,
          entityType: p.entityType,
          deviceId: p.deviceId,
          createdAt: p.createdAt,
          payload: p.payload,
        })),
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    let syncedCount = 0;
    let duplicateCount = 0;
    const resultMap = new Map<string, { status: string; message: string }>();
    for (const r of data.results || []) {
      resultMap.set(r.uuid, r);
    }

    for (const item of pending) {
      const outcome = resultMap.get(item.uuid);
      if (item.id) {
        if (outcome?.status === 'conflict') {
          await offlineDb.syncQueue.update(item.id, { status: 'conflict', lastError: outcome.message });
        } else {
          await offlineDb.syncQueue.update(item.id, { status: 'synced', lastError: undefined });
          if (outcome?.status === 'duplicate') {
            duplicateCount += 1;
          } else {
            syncedCount += 1;
          }
        }
      }
    }

    return {
      syncedCount,
      duplicateCount,
      failedCount: 0,
      conflicts: data.conflicts || [],
      syncedInvoices: data.syncedInvoices || [],
      updatedShifts: data.updatedShifts || [],
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'فشل الاتصال بالخادم';
    for (const item of pending) {
      if (item.id) {
        await offlineDb.syncQueue.update(item.id, { status: 'failed', lastError: msg });
      }
    }
    return {
      syncedCount: 0,
      duplicateCount: 0,
      failedCount: pending.length,
      conflicts: [],
      syncedInvoices: [],
      updatedShifts: [],
      errorMessage: 'تعذر إتمام المزامنة مع الخادم. يمكنك إعادة المحاولة فور استقرار الاتصال.',
    };
  }
}
