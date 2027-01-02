import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Invoice, Tenant } from '../src/types/pos';
import { INITIAL_SEED } from '../src/data/seedData';
import {
  renderInvoiceLetterDotMatrix,
  resolveEffectivePrintPreferences,
  resolvePreferredPrintMode,
} from '../src/utils/invoicePrintA4';

const baseTenant: Tenant = INITIAL_SEED.tenants[0];
const branch = INITIAL_SEED.branches[0];
const customer = {
  ...INITIAL_SEED.customers[0],
  address: 'حولي - شارع تونس - قطعة 4',
  phone: '99887766',
};

function run() {
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const tenantWithLogo: Tenant = {
    ...baseTenant,
    settings: {
      ...baseTenant.settings,
      logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      invoicePrintLogo: true,
    },
  };

  const cashInvoiceWithExtras: Invoice = {
    id: 'inv_p9a_1',
    uuid: 'uuid-p9a-1',
    tenantId: tenantWithLogo.id,
    branchId: branch.id,
    warehouseId: 'wh_1',
    shiftId: 'sh_1',
    userId: 'usr_1',
    userName: 'أحمد العتيبي',
    customerId: customer.id,
    customerName: customer.name,
    invoiceNumber: 'P9A-2001',
    type: 'sale',
    invoiceCategory: 'cash',
    status: 'completed',
    subtotal: 40,
    discount: 5,
    tax: 1.5,
    deliveryFee: 2.5,
    netTotal: 39,
    collectedAmount: 39,
    onlineOrderNumber: 'ORD-77',
    deliveryDriverName: 'سالم المطيري',
    deliveryZoneName: 'السالمية',
    items: [
      {
        productId: 'p1',
        variantId: 'v1',
        productName: 'منتج اختبار طويل بالعربي جداً للتأكد من التفاف النص',
        variantName: 'حبة',
        unitName: 'قطعة',
        barcode: '6291001001999',
        qty: 2,
        unitPrice: 20,
        cost: 10,
        lineTotal: 40,
      },
    ],
    payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 50 }],
    createdOffline: false,
    syncStatus: 'synced',
    deviceId: 'POS-01',
    createdAt: '2026-07-01T12:00:00.000Z',
  };

  check('Dot-Matrix HTML includes address, delivery strip, deliveryFee, cash change, and pure #000000 barcode', () => {
    const html = renderInvoiceLetterDotMatrix(cashInvoiceWithExtras, {
      tenant: tenantWithLogo,
      branch,
      customer,
    });
    assert.ok(html.includes('حولي - شارع تونس - قطعة 4'), 'Must include customer address');
    assert.ok(html.includes('ORD-77') && html.includes('سالم المطيري') && html.includes('السالمية'), 'Must include delivery strip');
    assert.ok(html.includes('التوصيل:') && html.includes('2.500'), 'Must include delivery fee row');
    assert.ok(html.includes('الباقي للعميل:') && html.includes('11.000'), 'Must include cash change amount');
    assert.ok(html.includes('fill="#000000"'), 'Dot-Matrix barcode SVG must be pure #000000');
    assert.ok(!html.includes('fill="#0f172a"'), 'Dot-Matrix HTML must not contain #0f172a slate tint in barcode');
    assert.ok(html.includes('data:image/png;base64,iVBORw0KGgo='), 'Dot-Matrix HTML must render safe logo when enabled');
  });

  check('Dot-Matrix HTML respects includeLogo: false and blocks unsafe logo schemes', () => {
    const noLogoHtml = renderInvoiceLetterDotMatrix(cashInvoiceWithExtras, {
      tenant: tenantWithLogo,
      branch,
      customer,
      includeLogo: false,
    });
    assert.ok(!noLogoHtml.includes('data:image/png;base64,iVBORw0KGgo='), 'includeLogo: false must omit logo');

    const unsafeTenant: Tenant = {
      ...tenantWithLogo,
      settings: {
        ...tenantWithLogo.settings,
        logoDataUrl: 'javascript:alert(1)',
      },
    };
    const safeHtml = renderInvoiceLetterDotMatrix(cashInvoiceWithExtras, {
      tenant: unsafeTenant,
      branch,
      customer,
    });
    assert.ok(!safeHtml.includes('javascript:alert(1)'), 'Unsafe logo URL must be rejected');
  });

  check('Dot-Matrix React renderer and src/index.css use true monospace-first font stack', () => {
    const docSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'InvoicePrintDocument.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'index.css'), 'utf8');

    assert.ok(
      docSrc.includes('const dmFont = \'"Courier New", "Lucida Console", monospace\';'),
      'InvoicePrintDocument dmFont must be true monospace-first'
    );
    assert.ok(
      !docSrc.includes('IBM Plex Sans Arabic", "Cairo", "Tahoma", "Courier New", monospace'),
      'InvoicePrintDocument must not prepend proportional sans fonts to Dot-Matrix'
    );
    assert.ok(
      cssSrc.includes("font-family: 'Courier New', 'Lucida Console', monospace !important;"),
      'src/index.css Dot-Matrix rule must use Courier New / Lucida Console / monospace'
    );
    assert.ok(
      !cssSrc.includes("'IBM Plex Sans Arabic', 'Cairo', 'Tahoma', 'Courier New', monospace"),
      'src/index.css must not prepend proportional sans fonts to Dot-Matrix'
    );
    assert.ok(cssSrc.includes('.invoice-print-letter-dotmatrix table'), 'src/index.css must enforce table-layout: fixed for Dot-Matrix tables');
  });

  check('PrintPreferencesPanel syncs saved prefs into PosContext and InvoicePrintModal migrates legacy printMargins', () => {
    const panelSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'settings', 'PrintPreferencesPanel.tsx'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'InvoicePrintModal.tsx'), 'utf8');

    assert.ok(panelSrc.includes('updateTenantSettings'), 'PrintPreferencesPanel must call updateTenantSettings on API save');
    assert.ok(modalSrc.includes('resolveEffectivePrintPreferences(currentTenant.settings)'), 'InvoicePrintModal must resolve effective preferences including legacy margins');

    const legacyPrefs = resolveEffectivePrintPreferences({
      printMargins: { top: 15, right: 15, bottom: 15, left: 15 },
      defaultPrintFormat: 'a4',
    });
    assert.equal(legacyPrefs.cash, 'a4');
    assert.deepEqual(legacyPrefs.marginsMm, { top: 15, right: 15, bottom: 15, left: 15 });

    const cashMode = resolvePreferredPrintMode(cashInvoiceWithExtras, {
      printPreferences: {
        cash: 'a4',
        credit: 'letter',
        cash_collection: 'dot_matrix',
        marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
      },
    });
    assert.equal(cashMode, 'a4');
  });

  console.log(`\nALL P9-A UNIT TESTS PASSED: ${passed}/${passed}`);
}

run();
