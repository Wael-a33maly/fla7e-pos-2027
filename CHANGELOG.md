# Changelog

All notable changes to this project are documented in this file.

## [P7-3] — 2026-12-31

### Production Release Packaging & Security Hardening
- Explicitly passed `{ override: false }` to `dotenv.config()` in `server.ts` so hPanel/OS environment variables always take precedence over `.env`.
- Added HTTP hidden-file blocker middleware before Vite/static routes returning `404` for `/.env`, `/.git/*`, and `/.htaccess`.
- Added unauthenticated `GET /healthz` returning boolean readiness flags only (never leaking secrets) plus production startup validation exiting non-zero if `APP_ENCRYPTION_KEY`, `VAPID_*`, or required MySQL `DB_*` variables are missing.
- Added `scripts/package-release.mjs` (`npm run package:release`) generating `deploy/hostinger-release-<timestamp>.tar.gz` with strict exclusions (`node_modules`, `tests/`, `*.test.*`, `.git`, `data/*.secret`, `load-tests/`).
- Updated `.gitignore` (`deploy/`, `data/*.secret`, `*.pem`, `*.key`) and added `docs/deploy-checklist.md`.

## [P7] — 2026-12-31

### P7-1 — Print Preferences (`printPreferences`) & Settings UI
- Added `InvoicePrintModeOption`, `SheetPrintModeOption`, and `PrintPreferences` (`cash`, `credit`, `cash_collection`, `marginsMm`) to `src/types/pos.ts` (`TenantSettings` and `StoreSettings`).
- Added `GET /api/v1/settings/print-preferences` and `PUT /api/v1/settings/print-preferences` in `server.ts` with RBAC (`super_admin`, `tenant_admin`, `branch_manager` allowed; `cashier` receives `403`).
- Added `src/components/settings/PrintPreferencesPanel.tsx` and mounted it inside `src/components/PrintTemplatesView.tsx` (table per invoice type, paper format selector disallowing `thermal` for `credit`/`cash_collection`, 4 margin inputs `0..40mm`, preview action).

### P7-2 — POS Quick Print Format Selector
- Added compact dropdown (`[data-testid="pos-print-format-select"]`) beside the reprint button in `src/components/PosTerminalView.tsx` showing `افتراضي (...) | حراري | A4 | Letter | Dot-Matrix` with per-invoice override passed to `InvoicePrintModal`.

### P7-3 — Invoices Reprint Flow
- Updated `src/components/InvoicesShiftsView.tsx` row action label to `"إعادة طباعة"` (`data-testid="invoice-reprint-btn-*"`), opening `InvoicePrintModal` with the invoice category's configured default format, override buttons (including `Dot-Matrix`), and copy count (`1..10`).

### P7-4 — Dynamic `@page` Margins
- Added `DEFAULT_PRINT_PREFERENCES`, `sanitizePrintPreferences`, `formatPageMarginCss`, and `resolvePreferredPrintMode` in `src/utils/invoicePrintA4.ts`.
- Applied dynamic `@page { size: ...; margin: ...; }` across A4, Letter, and Dot-Matrix HTML renderers and `InvoicePrintModal` print/PDF actions without altering template widths (`210mm`, `215.9mm`, `190mm`). Equal 4-side margins collapse cleanly to shorthand (e.g., `10mm`) for P5 compatibility.

### Verification
- Added `tests/p7.ts` covering defaults, sanitization/clamping, credit→A4 / Letter override / thermal fallback, `@page` margins, API persistence, and cashier `403` RBAC (`8/8 PASS`).

## [P6] — 2026-12-31

### P6-1 — PWA, Service Worker, Web Push (VAPID) & Background Sync
- Added `public/manifest.webmanifest`, `public/offline.html`, vanilla JS `public/sw.js` (Cache-First, Network-First, SWR, push/actions/deep-links, `sync-state-patch`), `InstallPrompt`, `ConnectionIndicator`, and `src/services/pwaService.ts`.
- Added `serverP6.ts` VAPID EC P-256 generator (AES-256-GCM encrypted private key at rest), 10-rule Notification Dispatcher, push subscription endpoints, `/api/v1/ping`, `/offline`, and CSP tightening (`worker-src 'self'`, FCM/Apple Push `connect-src`).
- Added Super Admin VAPID rotation UI (with warning) and server rules/logs in `NotificationsPushView.tsx`.
- Added `tests/p6_1.ts` (10/10 PASS).

### P6-2 — Load Tests & Targeted Caching
- Added k6 scenarios (`load-tests/*.js`) and Node.js benchmark runner (`scripts/run-load-test.mjs`) generating `baseline.json`, `after.json`, and `report.html`.
- Added role-scoped 60s TTL read cache for `/api/v1/products` and `/api/v1/bootstrap/public` with automatic invalidation on writes.

### P6-3 — Rate Limiting, HMAC Webhooks, OpenAPI 3.0.3 & Pruning
- Added tiered rate limiters (`read` 300/m, `write` 60/m, `sync` 10/m) emitting `Retry-After` on `429` while preserving `login-session` limit (`20/m`).
- Added HMAC-SHA256 signed Webhooks with SSRF guard, 10s timeout, backoff (`1m/5m/30m/2h/12h`), dead-letter queue, UI in `ApiWebhooksView.tsx`.
- Added `/api/documentation` HTML viewer, updated `/api/v1/openapi.json` (OpenAPI 3.0.3), generated `docs/api/postman_collection.json`, and added 30-day idempotency/dead-letter pruning job + CLI script.
- Added `tests/p6_3.ts` (8/8 PASS).

### P6-4 — Dashboard Live Cards & SSE Stream
- Added branch-scoped `GET /api/v1/dashboard/summary` and `GET /api/v1/dashboard/stream` (SSE).
- Added `src/components/dashboard/LiveOperationsCards.tsx` inside `DashboardView.tsx` (open shifts, branch cards, period summary + CSV export, status cards, SSE with 10s polling fallback).
- Added `tests/p6_4.ts` (4/4 PASS).

### P6-5 — BarTender Export & Architecture Documentation
- Added `src/utils/bartenderExport.ts` (CSV UTF-8 BOM, XML, JSON) and export buttons in `LabelDesignerView.tsx`.
- Added architecture & API docs under `docs/architecture/` and `docs/api/README.md`.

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
