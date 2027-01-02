import { v4 as uuidv4 } from 'uuid';
import { offlineDb } from '../db/dexieDb';
import { ConflictRecord } from '../types/pos';
import { enqueueOfflineOperation, getPendingSyncItems, processSyncQueue } from './syncEngine';

export interface StatePatchOptions {
  deletedIds?: Record<string, string[]>;
  actionLabel?: string;
}

export interface PersistStatePatchParams {
  tenantId: string;
  deviceId: string;
  clientId: string;
  expectedRevision: number;
  archiveId: string | null;
  isOnline: boolean;
  partial: Record<string, unknown>;
  options?: StatePatchOptions;
  getAuthHeaders: (extra?: Record<string, string>) => Record<string, string>;
  onRevisionUpdated?: (nextRevision: number) => void;
  onSessionReplaced?: (activeDeviceLabel?: string) => void;
  onSyncQueueRefreshed?: (tenantId: string) => Promise<void>;
  onConflictWarning?: (warning: string) => void;
  onErrorToast?: (message: string) => void;
  onCachePartial?: (partial: Record<string, unknown>, deletedIds?: Record<string, string[]>) => Promise<void> | void;
}

export interface SyncFlushParams {
  tenantId: string;
  isOnline: boolean;
  isManualTrigger: boolean;
  currentFailureCount: number;
  getAuthHeaders: (extra?: Record<string, string>) => Record<string, string>;
  onRefreshQueue: (tenantId: string) => Promise<void>;
}

export interface SyncFlushOutcome {
  ok: boolean;
  syncedCount: number;
  duplicateCount: number;
  pendingCount: number;
  offline?: boolean;
  sessionReplaced?: boolean;
  activeDeviceLabel?: string;
  conflicts: ConflictRecord[];
  unresolvedConflictCount: number;
  nextFailureCount: number;
  nextAutoSyncAllowedAt: number;
  shouldHydrate: boolean;
  errorMessage?: string;
}

export function computeSyncBackoffMs(failureCount: number): number {
  if (failureCount <= 0) return 0;
  return Math.min(60_000, 5_000 * Math.pow(2, failureCount - 1));
}

export async function enqueueStatePatchOperation(params: {
  tenantId: string;
  deviceId: string;
  expectedRevision: number;
  partial: Record<string, unknown>;
  options?: StatePatchOptions;
  onSyncQueueRefreshed?: (tenantId: string) => Promise<void>;
}): Promise<void> {
  await enqueueOfflineOperation({
    uuid: uuidv4(),
    tenantId: params.tenantId,
    entityType: 'state_patch',
    payload: {
      patch: params.partial,
      expectedRevision: params.expectedRevision,
      deletedIds: params.options?.deletedIds,
      actionLabel: params.options?.actionLabel,
    },
    deviceId: params.deviceId,
    createdAt: new Date().toISOString(),
  });
  if (params.onSyncQueueRefreshed) {
    await params.onSyncQueueRefreshed(params.tenantId);
  }
}

export async function persistTenantStatePatch(params: PersistStatePatchParams): Promise<void> {
  const {
    tenantId,
    deviceId,
    clientId,
    expectedRevision,
    archiveId,
    isOnline,
    partial,
    options,
    getAuthHeaders,
    onRevisionUpdated,
    onSessionReplaced,
    onSyncQueueRefreshed,
    onConflictWarning,
    onErrorToast,
    onCachePartial,
  } = params;

  if (archiveId) {
    if (!isOnline) {
      onErrorToast?.('يلزم الاتصال بالخادم لحفظ التعديلات داخل ملف السنة المالية المغلقة.');
      return;
    }
    try {
      const res = await fetch(
        `/api/v1/admin/fiscal-archives/${encodeURIComponent(archiveId)}/state`,
        {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(partial),
        }
      );
      if (res.status === 401) {
        const errJson = await res.json().catch(() => ({}));
        if (errJson?.code === 'SESSION_REPLACED') {
          onSessionReplaced?.(errJson.activeDeviceLabel);
        }
        return;
      }
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        onErrorToast?.(errJson?.message || 'تعذّر حفظ التعديل داخل ملف السنة المالية المغلقة.');
        return;
      }
      const okJson = await res.json().catch(() => null);
      if (okJson && Number.isFinite(Number(okJson.revision))) {
        onRevisionUpdated?.(Number(okJson.revision));
      }
    } catch {
      onErrorToast?.('فشل الاتصال بالخادم أثناء الحفظ في ملف السنة المالية المغلقة.');
    }
    return;
  }

  if (onCachePartial) {
    void onCachePartial(partial, options?.deletedIds);
  }

  if (!isOnline) {
    await enqueueStatePatchOperation({
      tenantId,
      deviceId,
      expectedRevision,
      partial,
      options,
      onSyncQueueRefreshed,
    });
    return;
  }

  try {
    const headers: Record<string, string> = getAuthHeaders({
      'Content-Type': 'application/json',
      'X-Client-ID': clientId,
    });
    if (expectedRevision > 0) {
      headers['X-Expected-Revision'] = String(expectedRevision);
    }
    const res = await fetch('/api/v1/tenant-state', {
      method: 'PUT',
      headers,
      body: JSON.stringify(partial),
    });
    if (res.status === 401) {
      const errJson = await res.json().catch(() => ({}));
      if (errJson?.code === 'SESSION_REPLACED') {
        onSessionReplaced?.(errJson.activeDeviceLabel);
      }
    } else if (res.ok) {
      const okJson = await res.json().catch(() => null);
      if (okJson && Number.isFinite(Number(okJson.revision))) {
        onRevisionUpdated?.(Number(okJson.revision));
      }
      if (okJson?.conflictWarning) {
        onConflictWarning?.(String(okJson.conflictWarning));
      }
    } else if (res.status >= 500) {
      await enqueueStatePatchOperation({
        tenantId,
        deviceId,
        expectedRevision,
        partial,
        options,
        onSyncQueueRefreshed,
      });
    }
  } catch {
    await enqueueStatePatchOperation({
      tenantId,
      deviceId,
      expectedRevision,
      partial,
      options,
      onSyncQueueRefreshed,
    });
  }
}

export async function flushSyncQueueBatch(params: SyncFlushParams): Promise<SyncFlushOutcome> {
  const { tenantId, isOnline, currentFailureCount, getAuthHeaders, onRefreshQueue } = params;

  if (!isOnline) {
    const remaining = tenantId ? await getPendingSyncItems(tenantId) : [];
    return {
      ok: false,
      syncedCount: 0,
      duplicateCount: 0,
      pendingCount: remaining.length,
      offline: true,
      conflicts: [],
      unresolvedConflictCount: 0,
      nextFailureCount: currentFailureCount,
      nextAutoSyncAllowedAt: 0,
      shouldHydrate: false,
      errorMessage: 'الاتصال غير متاح حالياً — يرجى الاتصال بالإنترنت لإتمام المزامنة.',
    };
  }

  if (!tenantId) {
    return {
      ok: false,
      syncedCount: 0,
      duplicateCount: 0,
      pendingCount: 0,
      conflicts: [],
      unresolvedConflictCount: 0,
      nextFailureCount: currentFailureCount,
      nextAutoSyncAllowedAt: 0,
      shouldHydrate: false,
      errorMessage: 'لا توجد شركة نشطة.',
    };
  }

  const res = await processSyncQueue(tenantId, getAuthHeaders());
  await onRefreshQueue(tenantId);
  const remaining = await getPendingSyncItems(tenantId);

  if (res.sessionReplaced) {
    return {
      ok: false,
      syncedCount: 0,
      duplicateCount: 0,
      pendingCount: remaining.length,
      sessionReplaced: true,
      activeDeviceLabel: res.activeDeviceLabel,
      conflicts: [],
      unresolvedConflictCount: 0,
      nextFailureCount: 0,
      nextAutoSyncAllowedAt: 0,
      shouldHydrate: false,
      errorMessage: 'تم استبدال الجلسة من جهاز آخر.',
    };
  }

  let unresolvedConflictCount = 0;
  if (res.conflicts.length > 0) {
    void offlineDb.conflicts
      .where('tenantId')
      .equals(tenantId)
      .delete()
      .then(() => offlineDb.conflicts.bulkPut(res.conflicts))
      .catch(() => {});
    unresolvedConflictCount = res.conflicts.filter((c) => !c.resolved).length;
  }

  if (res.errorMessage) {
    const nextFailureCount = currentFailureCount + 1;
    const backoffMs = computeSyncBackoffMs(nextFailureCount);
    return {
      ok: false,
      syncedCount: res.syncedCount,
      duplicateCount: res.duplicateCount,
      pendingCount: remaining.length,
      conflicts: res.conflicts,
      unresolvedConflictCount,
      nextFailureCount,
      nextAutoSyncAllowedAt: Date.now() + backoffMs,
      shouldHydrate: false,
      errorMessage: res.errorMessage,
    };
  }

  const shouldHydrate = res.syncedCount > 0 || res.duplicateCount > 0 || res.conflicts.length > 0;
  return {
    ok: remaining.length === 0,
    syncedCount: res.syncedCount,
    duplicateCount: res.duplicateCount,
    pendingCount: remaining.length,
    conflicts: res.conflicts,
    unresolvedConflictCount,
    nextFailureCount: 0,
    nextAutoSyncAllowedAt: 0,
    shouldHydrate,
    errorMessage:
      remaining.length > 0
        ? `ما زالت توجد ${remaining.length} عملية لم تكتمل مزامنتها.`
        : undefined,
  };
}
