import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Invoice, Tenant } from '../src/types/pos';
import { INITIAL_SEED } from '../src/data/seedData';
import {
  getActivePrinterType,
  renderInvoiceLetterDotMatrix,
} from '../src/utils/invoicePrintA4';

const baseTenant: Tenant = INITIAL_SEED.tenants[0];
const branch = INITIAL_SEED.branches[0];
const customer = INITIAL_SEED.customers[0];

const dotMatrixTenant: Tenant = {
  ...baseTenant,
  settings: {
    ...baseTenant.settings,
    activePrinterId: 'prt_okidata',
    printers: {
      prt_okidata: {
        id: 'prt_okidata',
        name: 'OKI Microline 320',
        type: 'dot_matrix',
        paperSize: 'letter',
        isDefault: true,
      },
    },
  },
};

assert.equal(getActivePrinterType(dotMatrixTenant.settings), 'dot_matrix');

const cashInvoice: Invoice = {
  id: 'inv_dm_1',
  uuid: 'uuid-dm-1',
  tenantId: dotMatrixTenant.id,
  branchId: branch.id,
  warehouseId: 'wh_1',
  shiftId: 'sh_1',
  userId: 'usr_nakheel_mgr',
  userName: 'فهد الدوسري',
  customerId: customer?.id,
  customerName: customer?.name || 'عميل نقدي',
  invoiceNumber: 'DM-1001',
  type: 'sale',
  invoiceCategory: 'cash',
  status: 'completed',
  subtotal: 30,
  discount: 0,
  tax: 0,
  netTotal: 30,
  collectedAmount: 30,
  items: [
    {
      productId: 'p1',
      variantId: 'v1',
      productName: 'بند اختبار <img src=x onerror=alert(1)>',
      variantName: 'حبة',
      unitName: 'قطعة',
      barcode: '123456',
      qty: 3,
      unitPrice: 10,
      cost: 6,
      lineTotal: 30,
    },
  ],
  payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 30 }],
  createdOffline: false,
  syncStatus: 'synced',
  deviceId: 'POS-01',
  createdAt: '2026-06-01T10:00:00.000Z',
};

const html = renderInvoiceLetterDotMatrix(cashInvoice, {
  tenant: dotMatrixTenant,
  branch,
  customer,
});

// 1. Page size Letter + max width <= 190mm
assert.ok(html.includes('@page { size: letter portrait; margin: 10mm; }'));
assert.ok(html.includes('max-width: 190mm'));
assert.ok(html.includes('invoice-print-letter-dotmatrix'));

// 2. Pure monochrome #000 on #fff & zero shadows / gradients / flex
assert.ok(html.includes('background: #ffffff'));
assert.ok(html.includes('color: #000000'));
assert.ok(html.includes('box-shadow: none !important'));
assert.ok(!html.includes('linear-gradient'));
assert.ok(!html.includes('display: flex') && !html.includes('display: grid'));

// 3. Monospace Courier New / Lucida Console at 10-11pt & table-layout: fixed
assert.ok(html.includes("'Courier New', 'Lucida Console', monospace"));
assert.ok(html.includes('font-size: 10.5pt'));
assert.ok(html.includes('table-layout: fixed'));

// 4. CSP & XSS escaping
assert.ok(!html.includes('<script'));
assert.ok(!html.includes('<img src=x'));
assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));

// 5. CSS rule in src/index.css
const css = fs.readFileSync(path.join(process.cwd(), 'src', 'index.css'), 'utf8');
assert.ok(css.includes('.invoice-print-letter-dotmatrix'));

console.log('ALL_DOTMATRIX_PRINT_TESTS_PASSED');
