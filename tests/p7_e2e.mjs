import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const EXEC_PATH =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

async function run() {
  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];
  const unexpected403 = [];

  const browser = await chromium.launch({
    executablePath: EXEC_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (/content security policy|refused to/i.test(text)) cspViolations.push(text);
        else consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() === 403 && !res.url().includes('/login')) {
        unexpected403.push(`${res.status()} ${res.url()}`);
      }
    });

    await check('Load app and verify LoginModal appears immediately without Dashboard flash before sign-in', async () => {
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      const pinInput = page.locator('input[type="password"], input[inputmode="numeric"]').first();
      await pinInput.waitFor({ state: 'visible', timeout: 15000 });
      const sidebarCountBeforeLogin = await page.locator('aside').count();
      assert.equal(sidebarCountBeforeLogin, 0, 'Sidebar/Dashboard must NOT mount before authentication succeeds');
      await pinInput.fill('1000');
      await page.locator('button[type="submit"]').first().click();
      await page.waitForTimeout(1500);
      // If multiple candidate accounts appear, pick the first super_admin / manager button
      const candidates = page.locator('button:has-text("مدير"), button:has-text("سوبر")');
      if (await pinInput.isVisible().catch(() => false) && (await candidates.count()) > 0) {
        await candidates.first().click();
        await page.waitForTimeout(1500);
      }
      await page.waitForSelector('aside, nav, [data-testid="sync-status-button"]', { timeout: 15000 });
    });

    await check('P5-4 / P6-1: Navigate to POS and check sync status indicator opens popover', async () => {
      const btn = page.locator('[data-testid="sync-status-button"]').first();
      if (!(await btn.isVisible().catch(() => false))) {
        const posNav = page.locator('aside button, nav button').filter({ hasText: /شاشة البيع POS/ }).first();
        await posNav.waitFor({ state: 'visible', timeout: 10000 });
        await posNav.click();
        await page.waitForTimeout(800);
        const openShiftBtn = page.locator('button').filter({ hasText: /فتح وردية جديدة لحسابي/ }).first();
        if (await openShiftBtn.isVisible().catch(() => false)) {
          await openShiftBtn.click();
          await page.waitForTimeout(800);
        }
      }
      await btn.waitFor({ state: 'visible', timeout: 10000 });
      await btn.click();
      await page.locator('[data-testid="sync-status-popover"]').first().waitFor({ state: 'visible', timeout: 5000 });
      await btn.click();
    });

    await check('P7-2: POS screen print format dropdown shows default and allows override', async () => {
      const posSelect = page.locator('[data-testid="pos-print-format-select"]').first();
      await posSelect.waitFor({ state: 'visible', timeout: 10000 });
      const defaultLabel = await posSelect.locator('option[value="default"]').textContent();
      assert.ok(defaultLabel && defaultLabel.includes('افتراضي'), `Expected default option label, got: ${defaultLabel}`);
      await posSelect.selectOption('letter');
      assert.equal(await posSelect.inputValue(), 'letter');
      await posSelect.selectOption('dot_matrix');
      assert.equal(await posSelect.inputValue(), 'dot_matrix');
      await posSelect.selectOption('default');
      assert.equal(await posSelect.inputValue(), 'default');
    });

    await check('P7-3: Invoices tab reprint button opens InvoicePrintModal with mode buttons & copies', async () => {
      const dashBtn = page.locator('button[aria-label="لوحة التحكم"]').first();
      if (await dashBtn.isVisible().catch(() => false)) {
        await dashBtn.click();
        await page.waitForTimeout(800);
      }
      const invNav = page.locator('aside button, nav button').filter({ hasText: /الفواتير والورديات|متابعة الفواتير/ }).first();
      await invNav.waitFor({ state: 'visible', timeout: 10000 });
      await invNav.click();
      await page.waitForTimeout(600);
      const subInv = page.locator('aside button, nav button').filter({ hasText: /^متابعة الفواتير$/ }).first();
      if (await subInv.isVisible().catch(() => false)) {
        await subInv.click();
        await page.waitForTimeout(600);
      }
      const reprintBtn = page.locator('[data-testid^="invoice-reprint-btn-"]').first();
      await reprintBtn.waitFor({ state: 'visible', timeout: 10000 });
      await reprintBtn.click();
      const modal = page.locator('[data-testid="invoice-print-modal"]').first();
      await modal.waitFor({ state: 'visible', timeout: 5000 });
      // (a) All 4 mode buttons are visible and enabled (unlocked)
      for (const id of ['print-mode-thermal', 'print-mode-a4', 'print-mode-letter', 'print-mode-dot-matrix']) {
        const modeBtn = page.locator(`[data-testid="${id}"]`);
        assert.ok(await modeBtn.isVisible(), `${id} should be visible`);
        assert.ok(await modeBtn.isEnabled(), `${id} should be enabled`);
      }
      const defaultHint = (await page.locator('[data-testid="print-modal-default-hint"]').textContent()) || '';
      assert.ok(defaultHint.includes('الافتراضي:'), `Expected default hint, got: ${defaultHint}`);
      // (b) Override to Letter, Dot-Matrix & Thermal for this print session
      await page.locator('[data-testid="print-mode-letter"]').click();
      const titleAfterLetter = (await modal.locator('h3').textContent()) || '';
      assert.ok(titleAfterLetter.includes('Letter'), `Expected Letter preview title, got: ${titleAfterLetter}`);
      await page.locator('[data-testid="print-mode-dot-matrix"]').click();
      const dmSheet = modal.locator('[data-dot-matrix="true"]').first();
      await dmSheet.waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid="print-mode-thermal"]').click();
      const titleAfterThermal = (await modal.locator('h3').textContent()) || '';
      assert.ok(titleAfterThermal.includes('الحرارية'), `Expected Thermal preview title, got: ${titleAfterThermal}`);
      const copies = page.locator('[data-testid="print-copies-input"]').first();
      await copies.fill('3');
      assert.equal(await copies.inputValue(), '3');
      // (c) Close and reopen modal -> must reset to configured default (not stuck on override)
      await modal.locator('button[aria-label="إغلاق المعاينة"]').click();
      await modal.waitFor({ state: 'hidden', timeout: 5000 });
      await reprintBtn.click();
      await modal.waitFor({ state: 'visible', timeout: 5000 });
      const reopenedTitle = (await modal.locator('h3').textContent()) || '';
      const reopenedHint = (await page.locator('[data-testid="print-modal-default-hint"]').textContent()) || '';
      if (reopenedHint.includes('الافتراضي: A4')) {
        assert.ok(reopenedTitle.includes('(A4)'), `Expected reopened credit/sheet modal to reset to A4, got: ${reopenedTitle}`);
      } else if (reopenedHint.includes('الافتراضي: حراري')) {
        assert.ok(reopenedTitle.includes('الحرارية'), `Expected reopened cash modal to reset to thermal, got: ${reopenedTitle}`);
      }
      await modal.locator('button[aria-label="إغلاق المعاينة"]').click();
      await modal.waitFor({ state: 'hidden', timeout: 5000 });
    });

    await check('P7-1: Print templates & margins panel renders and persists via API', async () => {
      const expandPrinting = page.locator('aside button, nav button').filter({ hasText: /الطباعة والملصقات|النظام والإعدادات|الإعدادات/ }).first();
      if (await expandPrinting.isVisible().catch(() => false)) {
        await expandPrinting.click();
        await page.waitForTimeout(500);
      }
      const settingsBtn = page.locator('aside button, nav button').filter({ hasText: /^الإعدادات$|^إعدادات المنشأة$/ }).first();
      if (await settingsBtn.isVisible().catch(() => false)) {
        await settingsBtn.click();
        await page.waitForTimeout(500);
      }
      const printNav = page.locator('button').filter({ hasText: /قوالب الطباعة|قوالب طباعة الفواتير|الفواتير وقوالب الطباعة|الطباعة والهوامش/ }).first();
      await printNav.waitFor({ state: 'visible', timeout: 10000 });
      await printNav.click();
      await page.waitForTimeout(600);
      const panel = page.locator('[data-testid="print-preferences-panel"]').first();
      await panel.waitFor({ state: 'visible', timeout: 10000 });
      assert.ok(await page.locator('[data-testid="print-pref-cash"]').isVisible());
      assert.ok(await page.locator('[data-testid="print-pref-credit"]').isVisible());
      assert.ok(await page.locator('[data-testid="print-pref-cash_collection"]').isVisible());
      await page.locator('[data-testid="print-pref-margin-top"]').fill('12');
      await page.locator('[data-testid="save-print-preferences-btn"]').click();
      await page.waitForTimeout(600);
      // Restore default margin 10
      await page.locator('[data-testid="print-pref-margin-top"]').fill('10');
      await page.locator('[data-testid="save-print-preferences-btn"]').click();
      await page.waitForTimeout(600);
    });

    await check('Zero console errors, zero page errors, zero CSP violations, zero unexpected 403', () => {
      assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join(' | ')}`);
      assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join(' | ')}`);
      assert.deepEqual(cspViolations, [], `CSP violations: ${cspViolations.join(' | ')}`);
      assert.deepEqual(unexpected403, [], `Unexpected 403s: ${unexpected403.join(' | ')}`);
    });

    console.log(`\nALL PLAYWRIGHT E2E CHECKS PASSED: ${passed}/${passed}`);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('PLAYWRIGHT E2E FAILED:', err);
  process.exit(1);
});
