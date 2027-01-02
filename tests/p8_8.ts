import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PRINT_PREFERENCES,
  buildInvoicePrintHtml,
  renderInvoiceLetterDotMatrix,
  resolveEffectivePrintPreferences,
  resolvePreferredPrintMode,
} from '../src/utils/invoicePrintA4';
import {
  resolveEffectiveMargins,
  resolveEffectivePrintFormat,
  resolvePreferredTemplateKey,
} from '../src/services/printTemplates';
import type { Invoice, TenantSettings } from '../src/types/pos';

function run() {
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  check('resolveEffectivePrintPreferences prefers printPreferences over legacy fields', () => {
    const settings: Partial<TenantSettings> = {
      defaultPrintFormat: 'thermal',
      defaultInvoicePaper: 'thermal',
      printMargins: { top: 10, right: 10, bottom: 10, left: 10 },
      printPreferences: {
        cash: 'a4',
        credit: 'letter',
        cash_collection: 'dot_matrix',
        marginsMm: { top: 14, right: 7, bottom: 18, left: 9 },
      },
    };
    const resolved = resolveEffectivePrintPreferences(settings);
    assert.equal(resolved.cash, 'a4');
    assert.equal(resolved.credit, 'letter');
    assert.equal(resolved.cash_collection, 'dot_matrix');
    assert.deepEqual(resolved.marginsMm, { top: 14, right: 7, bottom: 18, left: 9 });

    assert.equal(resolveEffectivePrintFormat(settings as TenantSettings, 'cash'), 'a4');
    assert.equal(resolvePreferredTemplateKey(settings as TenantSettings, 'cash'), 'cash_a4');
    assert.deepEqual(resolveEffectiveMargins(settings as TenantSettings), {
      top: 14,
      right: 7,
      bottom: 18,
      left: 9,
    });
  });

  check('resolveEffectivePrintPreferences cleanly migrates legacy-only settings without printPreferences', () => {
    const legacySettings: Partial<TenantSettings> = {
      defaultPrintFormat: 'a4',
      defaultInvoicePaper: 'letter',
      paperSize: 'letter',
      printMargins: { top: 5, right: 6, bottom: 7, left: 8 },
    };
    const resolved = resolveEffectivePrintPreferences(legacySettings);
    assert.equal(resolved.cash, 'letter');
    assert.equal(resolved.credit, 'letter');
    assert.equal(resolved.cash_collection, 'letter');
    assert.deepEqual(resolved.marginsMm, { top: 5, right: 6, bottom: 7, left: 8 });
    assert.equal(resolveEffectivePrintFormat(legacySettings as TenantSettings, 'cash'), 'a4');
  });

  check('resolveEffectivePrintPreferences returns DEFAULT_PRINT_PREFERENCES when empty', () => {
    assert.deepEqual(resolveEffectivePrintPreferences({}), DEFAULT_PRINT_PREFERENCES);
  });

  check('App.tsx uses resolveEffectivePrintPreferences as margin source of truth', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    assert.ok(appSrc.includes('resolveEffectivePrintPreferences(currentTenant.settings)'));
    assert.ok(appSrc.includes('currentTenant.settings.printPreferences'));
    const inv = { id: 'i1', invoiceNumber: 'T-1', invoiceCategory: 'cash', payments: [], items: [], netTotal: 10 } as unknown as Invoice;
    const mode = resolvePreferredPrintMode(inv, {
      defaultPrintFormat: 'thermal',
      printPreferences: { cash: 'letter', credit: 'a4', cash_collection: 'a4', marginsMm: { top: 11, right: 12, bottom: 13, left: 14 } },
    });
    assert.equal(mode, 'letter');
    const html = buildInvoicePrintHtml(inv, 'letter', {
      tenant: {
        id: 't1',
        name: 'Test',
        settings: {
          currency: 'د.ك',
          decimals: 3,
          printPreferences: { cash: 'letter', credit: 'a4', cash_collection: 'a4', marginsMm: { top: 11, right: 12, bottom: 13, left: 14 } },
        },
      } as any,
    });
    assert.ok(html.includes('@page { size: letter portrait; margin: 11mm 12mm 13mm 14mm; }'));
  });

  check('Thermal printing never emits invalid CSS "80mm auto" / "58mm auto" @page rules', () => {
    const printTs = fs.readFileSync(path.join(process.cwd(), 'src', 'utils', 'print.ts'), 'utf8');
    const modalTsx = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'InvoicePrintModal.tsx'), 'utf8');
    const docTsx = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'InvoicePrintDocument.tsx'), 'utf8');
    assert.ok(!/size:\s*(?:80|58)mm\s+auto/.test(docTsx), 'InvoicePrintDocument must not emit invalid "size: 80mm auto"');
    assert.ok(!/['"](?:80|58)mm\s+auto['"]/.test(modalTsx), 'InvoicePrintModal must delegate thermal height calculation to printDocument');
    assert.ok(printTs.includes('Math.ceil(measuredPx / CSS_PX_PER_MM'), 'print.ts must compute explicit mm height for thermal rolls');
  });

  check('Letter Dot-Matrix builds full monochrome template details (logo, bilingual header, barcode)', () => {
    const inv = {
      id: 'inv_dm_1',
      invoiceNumber: 'DM-1001',
      invoiceCategory: 'credit',
      date: '2027-01-02T10:00:00.000Z',
      customerName: 'شركة الاختبار',
      payments: [],
      items: [
        {
          id: 'it1',
          productId: 'p1',
          productName: 'صنف اختبار',
          barcode: '6291041500213',
          qty: 2,
          price: 15,
          discount: 0,
          tax: 0,
          total: 30,
        },
      ],
      subtotal: 30,
      discountTotal: 0,
      taxTotal: 0,
      netTotal: 30,
    } as unknown as Invoice;

    const dmHtml = renderInvoiceLetterDotMatrix(inv, {
      tenant: {
        id: 't_dm',
        name: 'مؤسسة الاختبار',
        settings: {
          currency: 'د.ك',
          decimals: 3,
          logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          companyNameEn: 'Test Establishment',
          companyEmail: 'billing@test.kw',
          printPreferences: { cash: 'thermal', credit: 'dot_matrix', cash_collection: 'a4', marginsMm: { top: 8, right: 9, bottom: 10, left: 11 } },
        },
      } as any,
    });
    assert.ok(dmHtml.includes('size: letter portrait; margin: 8mm 9mm 10mm 11mm;'));
    assert.ok(dmHtml.includes('data:image/png;base64,iVBORw0KGgo='), 'Dot-Matrix HTML must include monochrome logo when configured');
    assert.ok(dmHtml.includes('Test Establishment'), 'Dot-Matrix HTML must include bilingual English header');
    assert.ok(dmHtml.includes('<svg'), 'Dot-Matrix HTML must include footer barcode SVG');
  });

  check('App.tsx and PosContext.tsx block Dashboard flash prior to login/session check', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'context', 'PosContext.tsx'), 'utf8');
    assert.ok(appSrc.includes("import { LoginModal } from './components/LoginModal'"), 'LoginModal must be eagerly imported (no Suspense flash)');
    assert.ok(appSrc.includes('sessionBootChecking'), 'App.tsx must gate shell behind sessionBootChecking');
    assert.ok(ctxSrc.includes('sessionBootChecking'), 'PosContext.tsx must expose sessionBootChecking');
    const loginGateIdx = appSrc.indexOf('if (!isLoggedIn)');
    const asideIdx = appSrc.indexOf('<SidebarNav');
    assert.ok(loginGateIdx > 0 && asideIdx > loginGateIdx, 'Login gate must execute before SidebarNav/DashboardView');
  });

  console.log(`\nALL P8-8 TESTS PASSED: ${passed}/${passed}`);
}

run();
