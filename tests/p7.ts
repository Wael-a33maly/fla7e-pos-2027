import assert from 'node:assert/strict';
import {
  DEFAULT_PRINT_PREFERENCES,
  buildInvoicePrintHtml,
  formatPageMarginCss,
  renderInvoiceLetterDotMatrix,
  resolvePreferredPrintMode,
  sanitizePrintPreferences,
} from '../src/utils/invoicePrintA4';
import { resolveEffectivePrintFormat } from '../src/services/printTemplates';
import type { Invoice, Tenant } from '../src/types/pos';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';

function makeSampleInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'inv_p7_sample',
    invoiceNumber: 'INV-P7-0001',
    tenantId: TENANT_ID,
    branchId: 'branch_nakheel_1',
    shiftId: 'shift_p7',
    cashierId: 'usr_super',
    cashierName: 'مدير النظام',
    type: 'sale',
    invoiceCategory: 'credit',
    status: 'completed',
    items: [
      {
        productId: 'prod_1',
        variantId: 'var_1',
        name: 'منتج تجريبي',
        sku: 'SKU-1',
        unitName: 'حبة',
        qty: 2,
        unitPrice: 10,
        discount: 0,
        taxRate: 0,
        taxAmount: 0,
        lineTotal: 20,
      },
    ],
    subtotal: 20,
    discountTotal: 0,
    taxTotal: 0,
    netTotal: 20,
    payments: [{ paymentMethodId: 'pm_credit', methodName: 'آجل', amount: 20 }],
    changeDue: 0,
    createdAt: new Date().toISOString(),
    ...overrides,
  } as Invoice;
}

function makeSampleTenant(printPreferences = DEFAULT_PRINT_PREFERENCES): Tenant {
  return {
    id: TENANT_ID,
    name: 'شركة النخيل',
    plan: 'pro',
    isActive: true,
    createdAt: new Date().toISOString(),
    settings: {
      currency: 'د.ك',
      decimals: 3,
      taxRate: 0,
      receiptWidth: '80mm',
      defaultPrintFormat: 'a4',
      printPreferences,
    },
  } as unknown as Tenant;
}

async function login(userId: string, pinCode: string) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': TENANT_ID },
    body: JSON.stringify({ userId, pinCode, sessionId: `p7_${userId}_${Date.now()}` }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Login failed for ${userId}: ${JSON.stringify(json)}`);
  return {
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-ID': TENANT_ID,
      'X-User-ID': userId,
      'X-Session-ID': (json.data?.sessionId || '') as string,
    },
  };
}

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await check('DEFAULT_PRINT_PREFERENCES matches P7-1 spec', () => {
    assert.deepEqual(DEFAULT_PRINT_PREFERENCES, {
      cash: 'thermal',
      credit: 'a4',
      cash_collection: 'a4',
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
    });
  });

  await check('sanitizePrintPreferences enforces sheet modes for credit/collection and clamps margins 0..40', () => {
    const cleaned = sanitizePrintPreferences({
      cash: 'dot_matrix',
      credit: 'thermal' as unknown as 'a4',
      cash_collection: 'thermal' as unknown as 'a4',
      marginsMm: { top: -5, right: 12.34, bottom: 99, left: 0 },
    });
    assert.equal(cleaned.cash, 'dot_matrix');
    assert.equal(cleaned.credit, 'a4');
    assert.equal(cleaned.cash_collection, 'a4');
    assert.deepEqual(cleaned.marginsMm, { top: 0, right: 12.3, bottom: 40, left: 0 });
    assert.equal(formatPageMarginCss(cleaned.marginsMm), '0mm 12.3mm 40mm 0mm');
  });

  await check('P7-4: resolvePreferredPrintMode defaults credit/collection from settings, allows any per-print override without mutating settings, and leaves cash unaffected', () => {
    const creditInv = makeSampleInvoice({ invoiceCategory: 'credit' });
    const colInv = makeSampleInvoice({ invoiceCategory: 'cash_under_collection' });
    const cashInv = makeSampleInvoice({
      invoiceCategory: 'cash',
      payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 20 }],
    });
    const settings = { printPreferences: DEFAULT_PRINT_PREFERENCES };
    // (a) Defaults come from printPreferences
    assert.equal(resolvePreferredPrintMode(creditInv, settings), 'a4');
    assert.equal(resolvePreferredPrintMode(colInv, settings), 'a4');
    // (b) Per-print overrides apply for ALL formats including thermal
    assert.equal(resolvePreferredPrintMode(creditInv, settings, 'letter'), 'letter');
    assert.equal(resolvePreferredPrintMode(creditInv, settings, 'dot_matrix'), 'dot_matrix');
    assert.equal(resolvePreferredPrintMode(creditInv, settings, 'thermal'), 'thermal');
    assert.equal(resolvePreferredPrintMode(colInv, settings, 'thermal'), 'thermal');
    // (c) Re-opening without override returns the settings default unchanged
    assert.equal(resolvePreferredPrintMode(creditInv, settings), 'a4');
    assert.equal(resolvePreferredPrintMode(colInv, settings), 'a4');
    // (d) Cash invoice remains unaffected
    assert.equal(resolvePreferredPrintMode(cashInv, settings), 'thermal');
    // SalesInvoiceView / PosTerminalView helper honors explicit override too
    assert.equal(resolveEffectivePrintFormat(settings as any, 'credit'), 'a4');
    assert.equal(resolveEffectivePrintFormat(settings as any, 'credit', 'thermal'), 'thermal');
    assert.equal(resolveEffectivePrintFormat(settings as any, 'cash_under_collection', 'thermal'), 'thermal');
    assert.equal(resolveEffectivePrintFormat(settings as any, 'cash'), 'thermal');
  });

  await check('A4/Letter/Dot-Matrix HTML emits dynamic @page margins without altering template widths', () => {
    const marginsMm = { top: 12, right: 8, bottom: 15, left: 6 };
    const tenant = makeSampleTenant({
      cash: 'thermal',
      credit: 'a4',
      cash_collection: 'a4',
      marginsMm,
    });
    const inv = makeSampleInvoice();
    const a4Html = buildInvoicePrintHtml(inv, 'a4', { tenant, marginsMm });
    assert.ok(a4Html.includes('@page { size: A4 portrait; margin: 12mm 8mm 15mm 6mm; }'), 'A4 @page margin missing');
    assert.ok(a4Html.includes('210mm'), 'A4 width 210mm altered');

    const letterHtml = buildInvoicePrintHtml(inv, 'letter', { tenant, marginsMm });
    assert.ok(letterHtml.includes('@page { size: letter portrait; margin: 12mm 8mm 15mm 6mm; }'), 'Letter @page margin missing');
    assert.ok(letterHtml.includes('215.9mm'), 'Letter width 215.9mm altered');

    const dmHtml = renderInvoiceLetterDotMatrix(inv, { tenant, marginsMm });
    assert.ok(dmHtml.includes('@page { size: letter portrait; margin: 12mm 8mm 15mm 6mm; }'), 'Dot-Matrix @page margin missing');
    assert.ok(dmHtml.includes('190mm'), 'Dot-Matrix width 190mm altered');
  });

  await check('GET /api/v1/settings/print-preferences requires auth (401)', async () => {
    const r = await fetch(`${BASE}/api/v1/settings/print-preferences`, {
      headers: { 'X-Tenant-ID': TENANT_ID },
    });
    assert.equal(r.status, 401);
  });

  const cashier = await login('usr_nakheel_cashier1', '3030');
  const manager = await login('usr_nakheel_mgr', '2020');
  const admin = await login('usr_super', '1000');

  await check('Cashier can read print preferences (200) but gets 403 on PUT', async () => {
    const getRes = await fetch(`${BASE}/api/v1/settings/print-preferences`, { headers: cashier.headers });
    assert.equal(getRes.status, 200);
    const putRes = await fetch(`${BASE}/api/v1/settings/print-preferences`, {
      method: 'PUT',
      headers: cashier.headers,
      body: JSON.stringify({ printPreferences: { cash: 'a4' } }),
    });
    assert.equal(putRes.status, 403);
  });

  await check('Branch manager can save print preferences (200), persisted and sanitized', async () => {
    const putRes = await fetch(`${BASE}/api/v1/settings/print-preferences`, {
      method: 'PUT',
      headers: manager.headers,
      body: JSON.stringify({
        printPreferences: {
          cash: 'a4',
          credit: 'thermal',
          cash_collection: 'letter',
          marginsMm: { top: 12, right: 8, bottom: 15, left: 6 },
        },
      }),
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.success, true);
    assert.equal(putJson.printPreferences.cash, 'a4');
    assert.equal(putJson.printPreferences.credit, 'a4');
    assert.equal(putJson.printPreferences.cash_collection, 'letter');
    assert.deepEqual(putJson.printPreferences.marginsMm, { top: 12, right: 8, bottom: 15, left: 6 });

    const verifyRes = await fetch(`${BASE}/api/v1/settings/print-preferences`, { headers: admin.headers });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.deepEqual(verifyJson.printPreferences, putJson.printPreferences);
  });

  await check('Super admin restores default print preferences (200)', async () => {
    const restoreRes = await fetch(`${BASE}/api/v1/settings/print-preferences`, {
      method: 'PUT',
      headers: admin.headers,
      body: JSON.stringify({ printPreferences: DEFAULT_PRINT_PREFERENCES }),
    });
    assert.equal(restoreRes.status, 200);
    const j = await restoreRes.json();
    assert.deepEqual(j.printPreferences, DEFAULT_PRINT_PREFERENCES);
  });

  console.log(`\nALL P7 TESTS PASSED: ${passed}/${passed}`);
}

run().catch((err) => {
  console.error('P7 TEST FAILED:', err);
  process.exit(1);
});
