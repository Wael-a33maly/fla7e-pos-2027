import assert from 'node:assert/strict';
import {
  deriveSyncIndicatorState,
  evaluateShiftCloseSyncGuard,
  SYNC_MANUAL_DEBOUNCE_MS,
} from '../src/utils/syncUiHelpers';

function runUnitTests() {
  // 1. Debounce constant
  assert.equal(SYNC_MANUAL_DEBOUNCE_MS, 3000, 'Manual sync debounce must be 3000ms');

  // 2. Synced (green)
  const synced = deriveSyncIndicatorState({
    isOnline: true,
    isSyncing: false,
    syncQueueItems: [],
    lastSyncError: null,
  });
  assert.equal(synced.state, 'synced');
  assert.equal(synced.pendingCount, 0);
  assert.equal(synced.label, 'متصل ومُزامَن');

  // 3. Pending (yellow / amber) with 3 items
  const pending = deriveSyncIndicatorState({
    isOnline: true,
    isSyncing: false,
    syncQueueItems: [{ status: 'pending' }, { status: 'pending' }, { status: 'pending' }],
    lastSyncError: null,
  });
  assert.equal(pending.state, 'pending');
  assert.equal(pending.pendingCount, 3);
  assert.equal(pending.label, '3 معلّقة');

  // 4. Syncing (blue) takes precedence over pending & offline
  const syncing = deriveSyncIndicatorState({
    isOnline: true,
    isSyncing: true,
    syncQueueItems: [{ status: 'syncing' }, { status: 'pending' }],
    lastSyncError: 'خطأ قديم',
  });
  assert.equal(syncing.state, 'syncing');
  assert.equal(syncing.label, 'جاري المزامنة...');

  // 5. Offline (gray) takes precedence over pending/error when not syncing
  const offline = deriveSyncIndicatorState({
    isOnline: false,
    isSyncing: false,
    syncQueueItems: [{ status: 'pending' }, { status: 'failed', lastError: 'network' }],
    lastSyncError: 'تعذر الاتصال',
  });
  assert.equal(offline.state, 'offline');
  assert.equal(offline.pendingCount, 2);
  assert.equal(offline.label, 'غير متصل');

  // 6. Error (red) when online and failed items or lastSyncError present
  const errorFromItem = deriveSyncIndicatorState({
    isOnline: true,
    isSyncing: false,
    syncQueueItems: [{ status: 'failed', lastError: 'HTTP 500' }],
    lastSyncError: null,
  });
  assert.equal(errorFromItem.state, 'error');
  assert.equal(errorFromItem.failedCount, 1);
  assert.equal(errorFromItem.description, 'HTTP 500');

  const errorFromLastErr = deriveSyncIndicatorState({
    isOnline: true,
    isSyncing: false,
    syncQueueItems: [],
    lastSyncError: 'تعذر إتمام المزامنة مع الخادم.',
  });
  assert.equal(errorFromLastErr.state, 'error');
  assert.equal(errorFromLastErr.description, 'تعذر إتمام المزامنة مع الخادم.');

  // 7. Shift close guard allows empty / synced / conflict-resolved queue
  const allowedEmpty = evaluateShiftCloseSyncGuard([]);
  assert.equal(allowedEmpty.canClose, true);
  assert.equal(allowedEmpty.pendingCount, 0);
  assert.equal(allowedEmpty.blockingMessage, null);

  const allowedNonBlocking = evaluateShiftCloseSyncGuard([
    { status: 'synced' },
    { status: 'conflict' },
  ]);
  assert.equal(allowedNonBlocking.canClose, true);
  assert.equal(allowedNonBlocking.pendingCount, 0);

  // 8. Shift close guard blocks pending, failed, syncing items
  const blocked = evaluateShiftCloseSyncGuard([
    { status: 'pending' },
    { status: 'failed' },
    { status: 'syncing' },
    { status: 'synced' },
  ]);
  assert.equal(blocked.canClose, false);
  assert.equal(blocked.pendingCount, 3);
  assert.ok(
    blocked.blockingMessage?.includes('لا يمكن إغلاق الوردية لوجود 3 عملية غير مُزامنة'),
    `Unexpected blocking message: ${blocked.blockingMessage}`
  );
  assert.ok(
    blocked.blockingMessage?.includes('يرجى المزامنة أولاً لضمان تطابق التقارير.'),
    `Missing guidance text: ${blocked.blockingMessage}`
  );

  console.log('ALL_SYNC_GUARD_UNIT_TESTS_PASSED');
}

runUnitTests();
