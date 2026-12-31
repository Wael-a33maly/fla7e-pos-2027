# Architecture: Offline Sync Indicator & Shift Close Guard (P5-4)

## Overview
Phase P5-4 layers visibility, manual control with debounce, and a strict shift-close safety gate **on top of** the existing Dexie (`offlineDb.syncQueue`) and `/api/v1/sync` (`state_patch`) engine without changing backend sync payloads or financial reconciliation math.

## Visual Sync Indicator (`SyncStatusButton`)
Mounted in `src/components/PosTerminalView.tsx` (both desktop toolbar and compact mobile bar), powered by `deriveSyncIndicatorState()` in `src/utils/syncUiHelpers.ts`.

| Priority | State | Color | Arabic Label | Trigger |
|---|---|---|---|---|
| 1 | `syncing` | Blue (`sky`) | `جاري المزامنة...` | `isSyncing === true` |
| 2 | `offline` | Gray (`slate`) | `غير متصل` | `!isOnline` |
| 3 | `error` | Red (`rose`) | `تعذر المزامنة` | `lastSyncError` or any item with `status === 'failed'` |
| 4 | `pending` | Amber (`amber`) | `{N} معلّقة` | `syncQueueItems.length > 0` |
| 5 | `synced` | Green (`emerald`) | `متصل ومُزامَن` | Online & zero pending/error items |

Clicking the indicator opens a popover showing connectivity status, last successful sync timestamp (`lastSyncAt`), pending operation count, unresolved conflict count, last error banner (if any), `"مزامنة الآن"`, and a quick link to the sync/conflict log.

## Manual Sync & 3-Second Debounce
- `PosContext.triggerManualSync()` enforces a 3-second cooldown (`SYNC_MANUAL_DEBOUNCE_MS = 3000`) and prevents overlapping in-flight requests (`syncInFlightRef`).
- `SyncStatusButton` disables the manual trigger during active sync, offline mode, or cooldown, displaying clear toast feedback on completion, empty queue, debounce, or error.
- `src/services/syncEngine.ts` dispatches a `mizan:sync-queue-changed` event whenever records are enqueued so the indicator updates immediately across components.

## Shift Close Sync Guard Workflow
```text
Cashier clicks "إغلاق الوردية نهائياً"
        │
        ▼
Check getPendingSyncItems(tenantId)
  (status in: pending | syncing | failed)
        │
   ┌────┴──────────────────────┐
   │ count === 0               │ count > 0
   ▼                           ▼
Proceed with normal      Open ShiftCloseSyncGuardModal
closeShift() &           ("لا يمكن إغلاق الوردية لوجود N
Z-Report print preview    عملية غير مُزامنة...")
                               │
                 ┌─────────────┴─────────────┐
                 │ "إلغاء"                   │ "مزامنة الآن"
                 ▼                           ▼
           Keep shift open          triggerManualSync({ bypassDebounce: true })
                                             │
                                ┌────────────┴────────────┐
                                │ failed / remaining > 0  │ ok && remaining === 0
                                ▼                         ▼
                        Stay blocked with         Close guard modal &
                        error message shown       execute closeShift() ->
                                                  Z-Report print preview
```

Defense in depth: enforced in **all three** paths:
1. `src/context/PosContext.tsx` (`closeShift`)
2. `src/components/ZReportModal.tsx`
3. `src/components/InvoicesShiftsView.tsx`

## Rollback Notes
- All P5-4 changes are purely client-side UI/guard enhancements. No backend database tables or API contracts were modified.
- Reverting commits `6ed41dd..f9d86ef` cleanly removes the indicator and guard while leaving `syncEngine.ts` queue persistence and `/api/v1/sync` untouched.
