import React, { useCallback, useEffect, useState } from 'react';
import { Check, Code2, Copy, ExternalLink, Key, Play, Plus, RefreshCw, ShieldOff, Trash2, Webhook, X } from 'lucide-react';
import { usePos } from '../context/PosContext';
import type { ApiKeyRecord } from '../types/pos';

const AVAILABLE_API_SCOPES = [
  'invoices:read',
  'invoices:write',
  'products:read',
  'products:write',
  'reports:read',
  'sync:write',
  'webhooks:manage',
];

interface ServerWebhookItem {
  id: string;
  url: string;
  events: string[];
  secretPreview: string;
  active: boolean;
  createdAt: string;
  lastStatus: number | null;
  lastDeliveredAt: string | null;
}

interface ServerWebhookDelivery {
  id: string;
  webhookId: string;
  eventKey: string;
  status: string;
  attempt: number;
  httpStatus: number | null;
  lastError: string | null;
  createdAt: string;
}

interface ServerDeadLetter {
  id: string;
  webhookId: string;
  eventKey: string;
  attempts: number;
  lastError: string;
  movedAt: string;
}

const DEFAULT_EVENTS = [
  'invoice.created',
  'invoice.cancelled',
  'invoice.return.created',
  'shift.closed',
  'stock.low',
  'purchase.created',
  'return.created',
];

export const ApiWebhooksView: React.FC = () => {
  const { currentTenant, currentUser, can, notifyToast } = usePos();

  const [keyName, setKeyName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'products:read',
    'invoices:read',
    'invoices:write',
    'sync:write',
    'reports:read',
  ]);
  const [rateLimitPerMin, setRateLimitPerMin] = useState<number>(60);
  const [serverApiKeys, setServerApiKeys] = useState<ApiKeyRecord[]>([]);
  const [createdRawKey, setCreatedRawKey] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState(false);
  const [creatingKey, setCreatingKey] = useState(false);

  const [whUrl, setWhUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<string[]>(['invoice.created', 'shift.closed', 'stock.low']);
  const [serverWebhooks, setServerWebhooks] = useState<ServerWebhookItem[]>([]);
  const [deliveries, setDeliveries] = useState<ServerWebhookDelivery[]>([]);
  const [deadLetters, setDeadLetters] = useState<ServerDeadLetter[]>([]);
  const [activeLogTab, setActiveLogTab] = useState<'deliveries' | 'dead'>('deliveries');
  const [whNotice, setWhNotice] = useState('');
  const [createdSecret, setCreatedSecret] = useState('');
  const [testEndpoint, setTestEndpoint] = useState('/api/v1/products?per_page=5');
  const [testResponse, setTestResponse] = useState<string>('');
  const [isTesting, setIsTesting] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const sid = localStorage.getItem('mizan_session_id') || '';
    return {
      'Content-Type': 'application/json',
      'X-Tenant-ID': currentTenant.id,
      'Accept-Language': 'ar',
      ...(currentUser?.id && sid ? { 'X-User-ID': currentUser.id, 'X-Session-ID': sid } : {}),
    };
  }, [currentTenant.id, currentUser?.id]);

  const loadApiKeys = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/admin/api-keys', { headers: authHeaders() });
      if (res.ok) {
        const json = await res.json();
        setServerApiKeys(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // ignore offline
    }
  }, [authHeaders]);

  const loadWebhookData = useCallback(async () => {
    try {
      const [whRes, delRes] = await Promise.all([
        fetch('/api/v1/webhooks', { headers: authHeaders() }),
        fetch('/api/v1/webhooks/deliveries', { headers: authHeaders() }),
      ]);
      if (whRes.ok) {
        const whJson = await whRes.json();
        setServerWebhooks(whJson.data || []);
      }
      if (delRes.ok) {
        const delJson = await delRes.json();
        setDeliveries(delJson.deliveries || []);
        setDeadLetters(delJson.deadLetters || []);
      }
    } catch {
      // ignore offline
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadApiKeys();
    void loadWebhookData();
  }, [loadApiKeys, loadWebhookData]);

  if (!can('api.manage')) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">ليست لديك صلاحية الوصول إلى واجهة API و Webhooks</p>
        <p className="text-xs text-slate-500">تتطلب هذه الشاشة صلاحية إدارة التكامل البرمجي ومفاتيح API.</p>
      </div>
    );
  }

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim() || creatingKey) return;
    setCreatingKey(true);
    try {
      const res = await fetch('/api/v1/admin/api-keys', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          name: keyName.trim(),
          scopes: selectedScopes,
          rateLimitPerMin: Math.max(1, Number(rateLimitPerMin || 60)),
        }),
      });
      const json = await res.json();
      if (res.ok && json.success && json.rawKey) {
        setCreatedRawKey(json.rawKey);
        setCopiedKey(false);
        setKeyName('');
        await loadApiKeys();
        notifyToast('success', 'تم إصدار مفتاح API على الخادم بنجاح.');
      } else {
        notifyToast('error', json.message || 'تعذر إصدار مفتاح API.');
      }
    } catch {
      notifyToast('error', 'تعذر الاتصال بالخادم.');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async (id: string) => {
    try {
      const res = await fetch(`/api/v1/admin/api-keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.ok) {
        await loadApiKeys();
        notifyToast('warning', 'تم إبطال مفتاح API فوراً.');
      }
    } catch {
      notifyToast('error', 'تعذر إبطال مفتاح API.');
    }
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  };

  const runApiTest = async () => {
    setIsTesting(true);
    try {
      const res = await fetch(testEndpoint, { headers: authHeaders() });
      const json = await res.json();
      setTestResponse(JSON.stringify(json, null, 2));
    } catch (e) {
      setTestResponse(String(e));
    } finally {
      setIsTesting(false);
    }
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setWhNotice('');
    setCreatedSecret('');
    try {
      const res = await fetch('/api/v1/webhooks', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ url: whUrl.trim(), events: selectedEvents }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setWhUrl('');
        setCreatedSecret(json.signingSecret || '');
        setWhNotice('تم إنشاء الـ Webhook وحفظ سر التوقيع HMAC-SHA256 مشفراً.');
        await loadWebhookData();
      } else {
        setWhNotice(json.message || 'تعذر إضافة Webhook.');
      }
    } catch {
      setWhNotice('تعذر الاتصال بالخادم.');
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    await fetch(`/api/v1/webhooks/${id}`, { method: 'DELETE', headers: authHeaders() });
    await loadWebhookData();
  };

  const handleTestWebhook = async (webhookId: string) => {
    const res = await fetch('/api/v1/webhooks/test', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ webhookId, eventKey: 'invoice.created', simulateDryRun: true }),
    });
    if (res.ok) {
      setWhNotice('تم إرسال حدث اختباري موقّع بـ HMAC-SHA256.');
      await loadWebhookData();
    }
  };

  const toggleEvent = (ev: string) => {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">واجهة API الخارجي و Webhooks</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          نقاط اتصال RESTful /api/v1 محمية بـ Rate Limiting متدرج و Idempotency-Key وتوقيع HMAC-SHA256 وتوثيق OpenAPI 3.0.3
        </p>
      </div>

      {/* Live API Tester + OpenAPI Spec */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Code2 className="w-4 h-4 text-teal-700" />
            <span>مختبر استدعاءات API v1 الفعلي</span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="/api/documentation"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>دليل API التفاعلي</span>
            </a>
            <a
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline"
            >
              OpenAPI JSON
            </a>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            value={testEndpoint}
            onChange={(e) => setTestEndpoint(e.target.value)}
            dir="ltr"
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
          >
            <option value="/api/v1/health">GET /api/v1/health</option>
            <option value="/api/v1/products?per_page=5">GET /api/v1/products?per_page=5</option>
            <option value="/api/v1/dashboard/summary">GET /api/v1/dashboard/summary</option>
            <option value="/api/v1/openapi.json">GET /api/v1/openapi.json</option>
          </select>
          <button
            onClick={runApiTest}
            disabled={isTesting}
            className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isTesting ? 'جاري التنفيذ...' : 'تنفيذ الطلب'}</span>
          </button>
        </div>

        {testResponse && (
          <pre
            dir="ltr"
            className="bg-slate-950 text-emerald-300 font-mono-tabular text-[11px] p-3 rounded-lg max-h-64 overflow-auto"
          >
            {testResponse}
          </pre>
        )}
      </div>

      {/* API Keys & Webhooks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Key className="w-4 h-4 text-teal-700" />
              <span>مفاتيح API الفعلية (SHA-256)</span>
            </div>
            <button
              type="button"
              onClick={() => void loadApiKeys()}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="تحديث"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <form onSubmit={handleCreateApiKey} className="space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="اسم التطبيق أو الجهاز..."
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                required
                className="flex-1 min-w-[160px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <input
                type="number"
                min={1}
                max={6000}
                value={rateLimitPerMin}
                onChange={(e) => setRateLimitPerMin(Number(e.target.value || 60))}
                title="الحد الأقصى للطلبات في الدقيقة"
                className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono-tabular"
              />
              <button
                type="submit"
                disabled={creatingKey}
                className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold flex items-center gap-1 disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إصدار</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {AVAILABLE_API_SCOPES.map((sc) => (
                <label
                  key={sc}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedScopes.includes(sc)}
                    onChange={() => toggleScope(sc)}
                    className="accent-teal-700"
                  />
                  <span dir="ltr" className="font-mono-tabular text-[10px]">
                    {sc}
                  </span>
                </label>
              ))}
            </div>
          </form>

          {createdRawKey && (
            <div
              data-testid="api-key-once-modal"
              className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-900 dark:text-amber-200">
                  احفظ المفتاح الآن — لن يظهر مرة أخرى
                </span>
                <button
                  type="button"
                  onClick={() => setCreatedRawKey('')}
                  className="p-1 rounded hover:bg-amber-200/50"
                  aria-label="إغلاق"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <code
                  dir="ltr"
                  className="flex-1 bg-slate-950 text-emerald-300 font-mono-tabular text-[11px] px-2.5 py-2 rounded-lg break-all select-all"
                >
                  {createdRawKey}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(createdRawKey);
                    setCopiedKey(true);
                  }}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1 shrink-0"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2 pl-2">الاسم والبادئة</th>
                  <th className="py-2 px-2">الصلاحيات</th>
                  <th className="py-2 px-2">آخر استخدام</th>
                  <th className="py-2 pr-2 text-left">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {serverApiKeys.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-slate-400">
                      لا توجد مفاتيح API مسجلة على الخادم بعد.
                    </td>
                  </tr>
                ) : (
                  serverApiKeys.map((k) => {
                    const isRevoked = Boolean(k.revoked || k.active === false);
                    return (
                      <tr key={k.id}>
                        <td className="py-2.5 pl-2">
                          <div className="font-bold">{k.name}</div>
                          <div dir="ltr" className="text-[11px] text-slate-400 font-mono-tabular">
                            {k.prefix || k.tokenPreview} · {k.rateLimitPerMin || 60}/min
                          </div>
                        </td>
                        <td className="py-2.5 px-2">
                          <div dir="ltr" className="text-[10px] text-slate-500 font-mono-tabular max-w-[160px] truncate" title={(k.scopes || []).join(', ')}>
                            {(k.scopes || []).join(', ')}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-[10px] text-slate-500 font-mono-tabular" dir="ltr">
                          {k.lastUsedAt ? k.lastUsedAt.slice(0, 16).replace('T', ' ') : '—'}
                        </td>
                        <td className="py-2.5 pr-2 text-left">
                          {isRevoked ? (
                            <span className="text-rose-600 font-semibold">ملغى</span>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <span className="text-emerald-600 font-semibold">نشط</span>
                              <button
                                type="button"
                                onClick={() => void handleRevokeApiKey(k.id)}
                                className="text-rose-600 hover:underline inline-flex items-center gap-1"
                              >
                                <ShieldOff className="w-3.5 h-3.5" />
                                <span>إلغاء فوري</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Webhook className="w-4 h-4 text-teal-700" />
              <span>Webhooks الموقّعة (HMAC-SHA256)</span>
            </div>
            <button
              type="button"
              onClick={() => void loadWebhookData()}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="تحديث"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <form onSubmit={handleAddWebhook} className="space-y-2.5">
            <div className="flex gap-2">
              <input
                type="url"
                dir="ltr"
                placeholder="https://erp.company.com/webhook"
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                required
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
              <button type="submit" className="px-3 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800">
                إضافة
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {DEFAULT_EVENTS.map((ev) => (
                <label key={ev} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedEvents.includes(ev)}
                    onChange={() => toggleEvent(ev)}
                    className="accent-teal-700"
                  />
                  <span dir="ltr" className="font-mono-tabular text-[10px]">{ev}</span>
                </label>
              ))}
            </div>
          </form>

          {whNotice && (
            <div className="rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 px-3 py-2 text-teal-800 dark:text-teal-200">
              {whNotice}
            </div>
          )}
          {createdSecret && (
            <div dir="ltr" className="rounded-lg bg-slate-950 text-amber-300 font-mono-tabular text-[10px] p-2.5 break-all">
              Signing Secret (copy once): {createdSecret}
            </div>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {serverWebhooks.length === 0 ? (
              <div className="py-4 text-center text-slate-400">لا توجد روابط Webhook مسجلة على الخادم بعد.</div>
            ) : (
              serverWebhooks.map((w) => (
                <div key={w.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div dir="ltr" className="font-mono-tabular font-semibold truncate">{w.url}</div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTestWebhook(w.id)}
                        className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                      >
                        اختبار
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteWebhook(w.id)}
                        className="text-rose-600 hover:underline inline-flex items-center gap-0.5"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>حذف</span>
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                    <span dir="ltr" className="font-mono-tabular">{w.events.join(' · ')}</span>
                    <span>آخر حالة: {w.lastStatus ? `HTTP ${w.lastStatus}` : 'لم يُرسل بعد'}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Deliveries & Dead Letters Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveLogTab('deliveries')}
            className={`px-3 py-1.5 rounded-lg font-bold ${
              activeLogTab === 'deliveries' ? 'bg-teal-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            سجل الإرسال ({deliveries.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveLogTab('dead')}
            className={`px-3 py-1.5 rounded-lg font-bold ${
              activeLogTab === 'dead' ? 'bg-rose-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            الرسائل الفاشلة Dead Letters ({deadLetters.length})
          </button>
        </div>
        <div className="overflow-x-auto max-h-64">
          {activeLogTab === 'deliveries' ? (
            <table className="w-full text-right">
              <thead className="bg-slate-50 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2">الحدث</th>
                  <th className="px-3 py-2">الحالة</th>
                  <th className="px-3 py-2">المحاولات</th>
                  <th className="px-3 py-2">HTTP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {deliveries.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-slate-400">لا توجد عمليات إرسال بعد.</td></tr>
                ) : (
                  deliveries.map((d) => (
                    <tr key={d.id}>
                      <td dir="ltr" className="px-3 py-2 font-mono-tabular">{d.eventKey}</td>
                      <td className="px-3 py-2">{d.status}</td>
                      <td className="px-3 py-2 tabular-nums">{d.attempt}</td>
                      <td className="px-3 py-2 tabular-nums">{d.httpStatus || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-right">
              <thead className="bg-slate-50 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2">الحدث</th>
                  <th className="px-3 py-2">المحاولات</th>
                  <th className="px-3 py-2">آخر خطأ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {deadLetters.length === 0 ? (
                  <tr><td colSpan={3} className="p-4 text-center text-slate-400">لا توجد رسائل فاشلة حالياً.</td></tr>
                ) : (
                  deadLetters.map((d) => (
                    <tr key={d.id}>
                      <td dir="ltr" className="px-3 py-2 font-mono-tabular">{d.eventKey}</td>
                      <td className="px-3 py-2 tabular-nums">{d.attempts}</td>
                      <td className="px-3 py-2">{d.lastError}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
