import assert from 'node:assert/strict';
import {
  computeSyncBackoffMs,
  flushSyncQueueBatch,
  persistTenantStatePatch,
} from '../src/services/syncService';

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await check('computeSyncBackoffMs calculates capped exponential delay', () => {
    assert.equal(computeSyncBackoffMs(0), 0);
    assert.equal(computeSyncBackoffMs(1), 5_000);
    assert.equal(computeSyncBackoffMs(2), 10_000);
    assert.equal(computeSyncBackoffMs(3), 20_000);
    assert.equal(computeSyncBackoffMs(5), 60_000);
    assert.equal(computeSyncBackoffMs(9), 60_000);
  });

  await check('persistTenantStatePatch sends revision & handles 200 and 401 session replaced', async () => {
    const origFetch = globalThis.fetch;
    let updatedRev = 0;
    let warning = '';
    let replacedLabel: string | undefined;

    try {
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        assert.equal(hdrs['X-Expected-Revision'], '4');
        assert.equal(hdrs['X-Client-ID'], 'cli_1');
        return new Response(JSON.stringify({ success: true, revision: 7, conflictWarning: 'merged' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await persistTenantStatePatch({
        tenantId: 't1',
        deviceId: 'POS-1',
        clientId: 'cli_1',
        expectedRevision: 4,
        archiveId: null,
        isOnline: true,
        partial: { products: [] },
        getAuthHeaders: (extra) => ({ 'X-Tenant-ID': 't1', ...(extra || {}) }),
        onRevisionUpdated: (r) => { updatedRev = r; },
        onConflictWarning: (w) => { warning = w; },
      });
      assert.equal(updatedRev, 7);
      assert.equal(warning, 'merged');

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ code: 'SESSION_REPLACED', activeDeviceLabel: 'Tablet-2' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      await persistTenantStatePatch({
        tenantId: 't1',
        deviceId: 'POS-1',
        clientId: 'cli_1',
        expectedRevision: 7,
        archiveId: null,
        isOnline: true,
        partial: { categories: [] },
        getAuthHeaders: (extra) => ({ 'X-Tenant-ID': 't1', ...(extra || {}) }),
        onSessionReplaced: (lbl) => { replacedLabel = lbl; },
      });
      assert.equal(replacedLabel, 'Tablet-2');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await check('flushSyncQueueBatch handles offline guard cleanly', async () => {
    const res = await flushSyncQueueBatch({
      tenantId: '',
      isOnline: false,
      isManualTrigger: true,
      currentFailureCount: 2,
      getAuthHeaders: () => ({}),
      onRefreshQueue: async () => {},
    });
    assert.equal(res.ok, false);
    assert.equal(res.offline, true);
    assert.equal(res.nextFailureCount, 2);
  });

  console.log(`\nALL P8-9A TESTS PASSED: ${passed}/${passed}`);
}

run().catch((err) => {
  console.error('P8-9A TEST FAILED:', err);
  process.exit(1);
});
