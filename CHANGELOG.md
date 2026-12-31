# Changelog

All notable changes to this project are documented in this file.

## [P5] — 2026-12-31

### P5-1 — Unlimited Per-Tenant Per-Type Invoice Numbering
- **`a31f611`** `feat(invoice-numbering): add per-tenant per-type invoice numbering settings`
  - Added optional per-tenant, per-type numbering rules (`cash`, `credit`, `cash_collection`, `return`, `purchase`, `purchase_return`) with `start`, `prefix`, `suffix`, and `padding`.
  - Added `src/components/settings/InvoiceNumberingSettingsPanel.tsx` under Settings → ترقيم الفواتير.
- **`b4b33ac`** `feat(db): widen invoice number columns to string + backward-compatible migration`
  - Widened invoice number storage columns in `serverMysql.ts` to string types (`VARCHAR(128)`) without altering legacy invoice numbers (`#15`, `INV-SLM-1001`).
- **`2169d9a`** `feat(invoice-numbering): atomic next-number generator with row lock`
  - Implemented string-based arbitrary-length incrementer (`src/utils/invoiceNumbering.ts` & `src/utils/safeMath.ts`) and atomic `invoice_number_sequences` allocator (`FOR UPDATE`) in `server.ts` / `serverMysql.ts`.
- **`ffda693`** `test(invoice-numbering): unit + API tests for unlimited numbering and settings`
  - Added `tests/invoiceNumbering.ts` covering 20/30-digit rollover, RBAC enforcement, 10-way concurrency uniqueness, and legacy compatibility.

### P5-2 — A4 & Letter Invoice Print Templates
- **`8395857`** `feat(print): add A4 and Letter invoice templates (cash / credit / cash_collection)`
  - Added CSP-safe HTML renderers (`src/utils/invoicePrintA4.ts`) with strict HTML escaping and paper preference persistence helpers.
- **`2082c5e`** `feat(print-css): A4 and Letter page rules with print-safe layout`
  - Added named `@page a4`, `@page letter`, `.invoice-print-letter`, and multi-copy print isolation in `src/index.css` and `src/utils/print.ts`.
- **`e8d92e2`** `feat(print-ui): invoice print mode selector in sales and invoices tabs`
  - Added unified `src/components/InvoicePrintModal.tsx` (`حراري` / `A4` / `Letter`, copies `1..10`, live preview, remembered choice) wired into `PosTerminalView`, `InvoicesShiftsView`, and `StatementDocPreviewModal`.
- **`9faf68e`** `test(print-a4): snapshot + Playwright tests for A4/Letter templates`
  - Added `tests/printA4.ts` verifying templates, XSS escaping, `@page` CSS rules, and zero regression on ESC/POS thermal generation.

### P5-3 — Dot-Matrix Letter Printing & PDF Export
- **`678c844`** `feat(print-dotmatrix): add dot-matrix-safe letter template`
  - Added monochrome fixed-table renderer (`<= 190mm`, Courier New / Lucida Console, `#000` on `#fff`, zero shadows/gradients/flexbox) and printer registry (`thermal | a4 | letter | dot_matrix`) in `PrintTemplatesView`.
- **`70d8b48`** `feat(print-dotmatrix): PDF export option for reliable dot-matrix printing`
  - Added Dot-Matrix toggle in Letter mode, `"تصدير PDF"` button, browser Fit-to-Page guidance banner, and A4 warning when a `dot_matrix` printer is active.
- **`ac13f23`** `test(print-dotmatrix): verify dot-matrix template constraints`
  - Added `tests/printDotMatrix.ts` verifying width (`<= 190mm`), monochrome colors, and monospace layout constraints.

### P5-4 — Sync Status Indicator & Shift Close Sync Guard
- **`6ed41dd`** `feat(sync-ui): add sync status indicator to sales screen top bar`
  - Added `src/components/SyncStatusButton.tsx` (5 visual states: `synced`, `pending`, `syncing`, `offline`, `error`) and `src/utils/syncUiHelpers.ts`, mounted in `PosTerminalView` desktop & mobile toolbars.
- **`525dc24`** `feat(sync-ui): manual sync trigger with debounce and feedback`
  - Added `triggerManualSync` with 3-second debounce guard (`SYNC_MANUAL_DEBOUNCE_MS = 3000`), button cooldown state, spinner, and completion/error toast feedback in `PosContext`, `SyncStatusButton`, and `TopStatusBar`.
- **`8bb02ac`** `feat(sync-guard): block shift close while pending sync exists`
  - Added `src/components/ShiftCloseSyncGuardModal.tsx` and enforced `evaluateShiftCloseSyncGuard` in `PosContext.closeShift`, `ZReportModal`, and `InvoicesShiftsView` so closing stays blocked until pending operations finish syncing cleanly.
- **`f9d86ef`** `test(sync-ui): unit + Playwright tests for sync indicator and shift guard`
  - Added `tests/syncGuard.ts` verifying all 5 sync indicator states, priority ordering, debounce constant, and shift-close blocking rules.
