import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareNumericStrings,
  computeNextCandidateNumber,
  formatInvoiceNumberWithRule,
  incrementNumericString,
  normalizeNumericDigits,
  resolveInvoiceTypeForNumbering,
} from '../src/utils/invoiceNumbering';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const TENANT_ID = process.env.TEST_TENANT_ID || 'tenant_nakheel';

function extractDevPin(userId: string): string {
  const seedText = fs.readFileSync(path.join(process.cwd(), 'src', 'data', 'seedData.ts'), 'utf8');
  const idx = seedText.indexOf(`"${userId}"`) >= 0 ? seedText.indexOf(`"${userId}"`) : seedText.indexOf(`'${userId}'`);
  if (idx < 0) return '';
  const chunk = seedText.slice(idx, idx + 450);
  const m =
    chunk.match(/pinCode\s*:\s*[^:\n]*\?\s*''\s*:\s*['"](\d+)['"]/) ||
    chunk.match(/pinCode\s*:\s*['"](\d+)['"]/);
  return m ? m[1] : '';
}

async function loginAs(uid: string) {
  const res = await fetch(`${BASE}/api/v1/auth/login-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: uid,
      pinCode: extractDevPin(uid),
      sessionId: `numtest_${uid}_${Date.now()}`,
    }),
  });
  const json = await res.json();
  return {
    status: res.status,
    sid: String(json?.data?.sessionId || ''),
  };
}

function authHeaders(uid: string, sid: string) {
  return {
    'Content-Type': 'application/json',
    'x-tenant-id': TENANT_ID,
    'x-user-id': uid,
    'x-session-id': sid,
  };
}

async function runUnitTests() {
  // 1. 20+ and 30+ digit arbitrary precision string arithmetic
  assert.equal(incrementNumericString('99999999999999999999'), '100000000000000000000');
  assert.equal(
    incrementNumericString('999999999999999999999999999999'),
    '1000000000000000000000000000000'
  );
  assert.equal(
    compareNumericStrings('99999999999999999999', '100000000000000000000'),
    -1
  );
  assert.equal(normalizeNumericDigits('000012345678901234567890'), '12345678901234567890');

  // 2. Prefix / suffix / zero-padding
  assert.equal(
    formatInvoiceNumberWithRule('42', { start: '1', prefix: 'INV-', suffix: '-26', padding: 6 }),
    'INV-000042-26'
  );

  // 3. Monotonic next candidate skipping existing numbers without mutating previous
  const nextBig = computeNextCandidateNumber({
    rule: { start: '99999999999999999999', prefix: '', suffix: '', padding: 0 },
    lastNumber: '99999999999999999999',
    existingNumbers: ['15', '99999999999999999999'],
  });
  assert.equal(nextBig.formatted, '100000000000000000000');

  // 4. Lower start than lastUsed stays safe and monotonic
  const nextLowerStart = computeNextCandidateNumber({
    rule: { start: '5', prefix: '', suffix: '', padding: 0 },
    lastNumber: '150',
    existingNumbers: ['15', '150'],
  });
  assert.equal(nextLowerStart.formatted, '151');

  // 5. Type resolution
  assert.equal(resolveInvoiceTypeForNumbering({ type: 'sale', invoiceCategory: 'cash' }), 'cash');
  assert.equal(resolveInvoiceTypeForNumbering({ type: 'sale', invoiceCategory: 'credit' }), 'credit');
  assert.equal(
    resolveInvoiceTypeForNumbering({ type: 'sale', invoiceCategory: 'cash_under_collection' }),
    'cash_collection'
  );
  assert.equal(resolveInvoiceTypeForNumbering({ type: 'return' }), 'return');
  assert.equal(resolveInvoiceTypeForNumbering({ type: 'purchase' }), 'purchase');
  assert.equal(resolveInvoiceTypeForNumbering({ type: 'purchase_return' }), 'purchase_return');

  console.log('PASS unit_tests_arbitrary_length_numbering');
}

async function runApiTests() {
  const admin = await loginAs('usr_nakheel_mgr');
  assert.equal(admin.status, 200, 'manager login must succeed');
  const cashier = await loginAs('usr_nakheel_cashier1');
  assert.equal(cashier.status, 200, 'cashier login must succeed');

  // Save initial snapshot for clean restore
  const getRes = await fetch(`${BASE}/api/v1/settings/invoice-numbering`, {
    headers: authHeaders('usr_nakheel_mgr', admin.sid),
  });
  assert.equal(getRes.status, 200);
  const initialJson = await getRes.json();
  const originalRules = initialJson.rules;

  try {
    // 1. RBAC: Cashier must get 403 on PUT
    const cashierPut = await fetch(`${BASE}/api/v1/settings/invoice-numbering`, {
      method: 'PUT',
      headers: authHeaders('usr_nakheel_cashier1', cashier.sid),
      body: JSON.stringify({ rules: originalRules }),
    });
    assert.equal(cashierPut.status, 403, 'cashier must be blocked with 403');
    console.log('PASS api_rbac_cashier_403');

    // 2. Configure 20-digit start for cash & prefix/padding for credit
    const testRules = {
      ...originalRules,
      cash: { start: '99999999999999999999', prefix: '', suffix: '', padding: 0 },
      credit: { start: '5000', prefix: 'CRD-', suffix: '-26', padding: 6 },
    };
    const putRes = await fetch(`${BASE}/api/v1/settings/invoice-numbering`, {
      method: 'PUT',
      headers: authHeaders('usr_nakheel_mgr', admin.sid),
      body: JSON.stringify({ rules: testRules }),
    });
    assert.equal(putRes.status, 200);

    // 3. Roll over 99999999999999999999 -> 100000000000000000000 atomically
    const r1 = await fetch(`${BASE}/api/v1/invoice-numbers/next`, {
      method: 'POST',
      headers: authHeaders('usr_nakheel_mgr', admin.sid),
      body: JSON.stringify({ type: 'cash' }),
    }).then((r) => r.json());
    const r2 = await fetch(`${BASE}/api/v1/invoice-numbers/next`, {
      method: 'POST',
      headers: authHeaders('usr_nakheel_mgr', admin.sid),
      body: JSON.stringify({ type: 'cash' }),
    }).then((r) => r.json());
    assert.equal(r1.invoiceNumber, '99999999999999999999');
    assert.equal(r2.invoiceNumber, '100000000000000000000');
    console.log('PASS api_20_digit_rollover_no_overflow');

    // 4. Concurrent 10 parallel requests via Promise.all -> zero duplicates!
    const concurrentCalls = await Promise.all(
      Array.from({ length: 10 }, () =>
        fetch(`${BASE}/api/v1/invoice-numbers/next`, {
          method: 'POST',
          headers: authHeaders('usr_nakheel_cashier1', cashier.sid),
          body: JSON.stringify({ type: 'credit' }),
        }).then((r) => r.json())
      )
    );
    const nums = concurrentCalls.map((c) => c.invoiceNumber);
    const uniqueNums = new Set(nums);
    assert.equal(uniqueNums.size, 10, `expected 10 unique concurrent numbers, got ${nums.join(', ')}`);
    assert.ok(nums.includes('CRD-005000-26') && nums.includes('CRD-005009-26'));
    console.log('PASS api_concurrent_10_requests_unique');

    // 5. Legacy invoice compatibility: seeded invoice INV-SLM-1001 untouched
    const bootRes = await fetch(`${BASE}/api/v1/bootstrap`, {
      headers: authHeaders('usr_nakheel_mgr', admin.sid),
    });
    const bootJson = await bootRes.json();
    const inv1001 = (bootJson?.data?.invoices || []).find((i: { invoiceNumber: string }) => i.invoiceNumber === 'INV-SLM-1001');
    assert.ok(inv1001, 'legacy invoice INV-SLM-1001 must remain untouched and readable');
    console.log('PASS api_legacy_invoice_untouched');
  } finally {
    await fetch(`${BASE}/api/v1/settings/invoice-numbering`, {
      method: 'PUT',
      headers: authHeaders('usr_nakheel_mgr', admin.sid),
      body: JSON.stringify({ rules: originalRules }),
    }).catch(() => {});
    await fetch(`${BASE}/api/v1/auth/logout-session`, {
      method: 'POST',
      headers: authHeaders('usr_nakheel_mgr', admin.sid),
      body: JSON.stringify({ userId: 'usr_nakheel_mgr', sessionId: admin.sid }),
    }).catch(() => {});
    await fetch(`${BASE}/api/v1/auth/logout-session`, {
      method: 'POST',
      headers: authHeaders('usr_nakheel_cashier1', cashier.sid),
      body: JSON.stringify({ userId: 'usr_nakheel_cashier1', sessionId: cashier.sid }),
    }).catch(() => {});
  }
}

await runUnitTests();
await runApiTests();
console.log('ALL_INVOICE_NUMBERING_TESTS_PASSED');
