import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Invoice, Tenant } from '../src/types/pos';
import { INITIAL_SEED } from '../src/data/seedData';
import { renderInvoiceA4, renderInvoiceLetter } from '../src/utils/invoicePrintA4';
import { generateEscPos } from '../src/services/printEngine';

const tenant: Tenant = INITIAL_SEED.tenants[0];
const branch = INITIAL_SEED.branches[0];
const customer = INITIAL_SEED.customers[0];

const cashInvoice: Invoice = {
  id: 'inv_t_cash',
  uuid: 'uuid-test-cash-1',
  tenantId: tenant.id,
  branchId: branch.id,
  warehouseId: 'wh_1',
  shiftId: 'sh_1',
  userId: 'usr_nakheel_mgr',
  userName: 'فهد الدوسري',
  customerId: customer?.id,
  customerName: customer?.name || 'عميل نقدي',
  invoiceNumber: 'CASH-10000000000000000001',
  type: 'sale',
  invoiceCategory: 'cash',
  status: 'completed',
  subtotal: 50,
  discount: 0,
  tax: 0,
  netTotal: 50,
  collectedAmount: 50,
  items: [
    {
      productId: 'p1',
      variantId: 'v1',
      productName: 'منتج اختبار <script>alert(1)</script>',
      variantName: 'حبة',
      unitName: 'قطعة',
      barcode: '6291001001015',
      qty: 2,
      unitPrice: 25,
      cost: 15,
      lineTotal: 50,
    },
  ],
  payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 55 }],
  createdOffline: false,
  syncStatus: 'synced',
  deviceId: 'POS-01',
  createdAt: '2026-06-01T10:00:00.000Z',
};

const creditInvoice: Invoice = {
  ...cashInvoice,
  id: 'inv_t_credit',
  uuid: 'uuid-test-credit-1',
  invoiceNumber: 'CRD-2005',
  invoiceCategory: 'credit',
  dueDate: '2026-06-30',
  collectedAmount: 10,
  payments: [{ paymentMethodId: 'pm_credit', methodName: 'آجل (ذمة عميل)', amount: 50 }],
};

const collectionInvoice: Invoice = {
  ...cashInvoice,
  id: 'inv_t_collection',
  uuid: 'uuid-test-collection-1',
  invoiceNumber: 'COL-3009',
  invoiceCategory: 'cash_under_collection',
  dueDate: '2026-06-15',
  collectedAmount: 20,
  salesRepName: 'خالد المنصور',
  payments: [{ paymentMethodId: 'pm_collection', methodName: 'نقدي تحت التحصيل', amount: 50 }],
};

// 1. A4 Cash Invoice
const htmlA4 = renderInvoiceA4(cashInvoice, { tenant, branch, customer, copies: 2 });
assert.ok(htmlA4.includes('@page { size: A4 portrait; margin: 10mm; }'));
assert.ok(htmlA4.includes('invoice-print-a4'));
assert.ok(htmlA4.includes('فاتورة مبيعات نقدية'));
assert.ok(htmlA4.includes('مدفوع بالكامل'));
assert.ok(htmlA4.includes('الباقي للعميل'));
assert.ok(htmlA4.includes('CASH-10000000000000000001'));
// XSS / CSP check: no unescaped <script> tag and no inline onclick=
assert.ok(!htmlA4.includes('<script>'));
assert.ok(htmlA4.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
assert.ok(!/\bonclick\s*=/i.test(htmlA4));
// Multi-copy check
assert.equal((htmlA4.match(/class="copy-break"/g) || []).length, 1);

// 2. Letter Credit Invoice
const htmlCreditLetter = renderInvoiceLetter(creditInvoice, {
  tenant,
  branch,
  customer,
  customerBalance: 145.5,
});
assert.ok(htmlCreditLetter.includes('@page { size: letter portrait; margin: 10mm; }'));
assert.ok(htmlCreditLetter.includes('invoice-print-letter'));
assert.ok(htmlCreditLetter.includes('فاتورة مبيعات آجلة'));
assert.ok(htmlCreditLetter.includes('آجل — مستحق السداد'));
assert.ok(htmlCreditLetter.includes('2026-06-30'));
assert.ok(htmlCreditLetter.includes('145.500'));

// 3. Letter Cash Under Collection Invoice
const htmlColLetter = renderInvoiceLetter(collectionInvoice, {
  tenant,
  branch,
  customer,
  salesRepName: 'خالد المنصور',
});
assert.ok(htmlColLetter.includes('فاتورة نقدية تحت التحصيل'));
assert.ok(htmlColLetter.includes('نقدي تحت التحصيل'));
assert.ok(htmlColLetter.includes('خالد المنصور'));
assert.ok(htmlColLetter.includes('توقيع المستلم'));

// 4. Differences between invoice types guaranteed
assert.notEqual(htmlA4, htmlCreditLetter);
assert.notEqual(htmlCreditLetter, htmlColLetter);

// 5. CSS rules presence
const cssText = fs.readFileSync(path.join(process.cwd(), 'src', 'index.css'), 'utf8');
assert.ok(cssText.includes('@page a4'), 'src/index.css must define @page a4');
assert.ok(cssText.includes('@page letter'), 'src/index.css must define @page letter');
assert.ok(cssText.includes('.invoice-print-letter'), 'src/index.css must define .invoice-print-letter');
assert.ok(cssText.includes('.a33maly-isolated-thermal'), 'thermal print isolation CSS must remain intact');

// 6. Existing Thermal / ESC-POS engine untouched
const escPos = generateEscPos(INITIAL_SEED.labelTemplates[0], [
  {
    ctx: {
      tenant,
      branchName: branch.name,
      categoryName: 'عام',
      product: INITIAL_SEED.products[0],
      variant: INITIAL_SEED.products[0].variants[0],
    },
    copies: 1,
  },
]);
assert.ok(escPos.includes('[ESC @] Initialize Printer'), 'ESC/POS generator must remain intact');

console.log('ALL_PRINT_A4_LETTER_TESTS_PASSED');
