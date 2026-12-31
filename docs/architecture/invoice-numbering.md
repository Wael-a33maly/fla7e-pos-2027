# Architecture: Unlimited Invoice Numbering (P5-1)

## Goals
1. Support arbitrarily long invoice numbers (20–30+ digits) without `Number.MAX_SAFE_INTEGER` precision loss.
2. Allow each tenant to configure independent numbering settings per invoice type (`cash`, `credit`, `cash_collection`, `return`, `purchase`, `purchase_return`).
3. Maintain full backward compatibility with legacy invoice numbers (e.g. `#15`, `INV-SLM-1001`).
4. Prevent duplicate invoice numbers under concurrent multi-device writes.

## Configuration Schema
Stored inside `tenant.settings.invoiceNumbering`:
- `invoiceNumbering.{type}.start`: string numeric seed (default `"1"`)
- `invoiceNumbering.{type}.prefix`: optional string prefix (default `""`)
- `invoiceNumbering.{type}.suffix`: optional string suffix (default `""`)
- `invoiceNumbering.{type}.padding`: integer zero-padding width (default `0`, no padding)

UI management panel: `src/components/settings/InvoiceNumberingSettingsPanel.tsx` (Settings → ترقيم الفواتير).

## String-Based Arithmetic
- `src/utils/invoiceNumbering.ts` and `src/utils/safeMath.ts` perform digit-by-digit BigInt/string addition and padding without floating-point coercion.
- This guarantees exact increments for 20-digit, 30-digit, or longer invoice identifiers.

## Atomic Allocation & Database Storage
- MySQL columns holding invoice numbers in `serverMysql.ts` were widened to `VARCHAR(128)` so string-length numbers never truncate or overflow.
- Table `invoice_number_sequences` tracks the next numeric string per `(tenant_id, invoice_type)`.
- Allocations execute inside a transaction with row-level locking (`SELECT ... FOR UPDATE`), ensuring concurrent requests receive strictly unique sequential numbers.
- Existing invoices are never renumbered or mutated during migrations.

## Rollback Notes
- Schema widening (`VARCHAR(128)`) is backward-compatible with older application builds; no existing values are modified or truncated.
- Removing the `invoiceNumbering` key from tenant settings safely reverts to default sequential numbering without data loss.
- If reverting `serverMysql.ts` code, do **not** narrow `VARCHAR(128)` back to `INT`/`BIGINT` if any invoice numbers exceed 64-bit integer range or carry prefixes/suffixes.

## Verification
- Automated tests: `npx tsx tests/invoiceNumbering.ts` (rollover, RBAC 403 for cashiers on settings PUT, 10-way concurrent allocation uniqueness, legacy format preservation).
