import { SyncQueueItem } from '../types/pos';

export type SyncIndicatorVisualState = 'syncing' | 'offline' | 'error' | 'pending' | 'synced';

export const SYNC_MANUAL_DEBOUNCE_MS = 3000;

export interface DerivedSyncIndicator {
  state: SyncIndicatorVisualState;
  pendingCount: number;
  failedCount: number;
  label: string;
  shortLabel: string;
  description: string;
}

export function deriveSyncIndicatorState(params: {
  isOnline: boolean;
  isSyncing: boolean;
  syncQueueItems: Pick<SyncQueueItem, 'status' | 'lastError'>[];
  lastSyncError: string | null;
}): DerivedSyncIndicator {
  const { isOnline, isSyncing, syncQueueItems, lastSyncError } = params;
  const pendingCount = syncQueueItems.length;
  const failedItems = syncQueueItems.filter((item) => item.status === 'failed');
  const failedCount = failedItems.length;
  const effectiveError =
    (lastSyncError && lastSyncError.trim()) ||
    failedItems.find((item) => item.lastError && item.lastError.trim())?.lastError?.trim() ||
    '';

  if (isSyncing) {
    return {
      state: 'syncing',
      pendingCount,
      failedCount,
      label: 'جاري المزامنة...',
      shortLabel: 'مزامنة...',
      description:
        pendingCount > 0
          ? `جاري مزامنة ${pendingCount} عملية معلّقة مع الخادم...`
          : 'جاري التحقق من المزامنة مع الخادم...',
    };
  }

  if (!isOnline) {
    return {
      state: 'offline',
      pendingCount,
      failedCount,
      label: 'غير متصل',
      shortLabel: 'غير متصل',
      description:
        pendingCount > 0
          ? `يعمل التطبيق في الوضع المحلي ولديك ${pendingCount} عملية محفوظة بانتظار عودة الاتصال.`
          : 'الاتصال غير متاح — يتم حفظ العمليات محلياً تلقائياً حتى عودة الإنترنت.',
    };
  }

  if (Boolean(effectiveError) || failedCount > 0) {
    return {
      state: 'error',
      pendingCount,
      failedCount,
      label: 'تعذر المزامنة',
      shortLabel: 'تعذر المزامنة',
      description: effectiveError || `تعذر إتمام مزامنة ${failedCount || pendingCount} عملية.`,
    };
  }

  if (pendingCount > 0) {
    return {
      state: 'pending',
      pendingCount,
      failedCount: 0,
      label: `${pendingCount} معلّقة`,
      shortLabel: `${pendingCount} معلّقة`,
      description: `توجد ${pendingCount} عملية محفوظة محلياً بانتظار الإرسال للخادم.`,
    };
  }

  return {
    state: 'synced',
    pendingCount: 0,
    failedCount: 0,
    label: 'متصل ومُزامَن',
    shortLabel: 'متصل ومُزامَن',
    description: 'جميع العمليات متزامنة بالكامل مع الخادم.',
  };
}

export interface ShiftCloseSyncEvaluation {
  canClose: boolean;
  pendingCount: number;
  blockingMessage: string | null;
}

export function evaluateShiftCloseSyncGuard(
  pendingItems: Pick<SyncQueueItem, 'status'>[]
): ShiftCloseSyncEvaluation {
  const count = pendingItems.filter(
    (item) => item.status === 'pending' || item.status === 'failed' || item.status === 'syncing'
  ).length;
  if (count > 0) {
    return {
      canClose: false,
      pendingCount: count,
      blockingMessage: `لا يمكن إغلاق الوردية لوجود ${count} عملية غير مُزامنة. يرجى المزامنة أولاً لضمان تطابق التقارير.`,
    };
  }
  return {
    canClose: true,
    pendingCount: 0,
    blockingMessage: null,
  };
}

