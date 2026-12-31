import React, { useCallback, useEffect, useState } from 'react';
import { Code2, ExternalLink, Key, Play, Plus, RefreshCw, ShieldOff, Trash2, Webhook } from 'lucide-react';
import { usePos } from '../context/PosContext';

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
  'shift.closed',
  'stock.low',
  'purchase.created',
  'return.created',
];

export const ApiWebhooksView: React.FC = () => {
  const { currentTenant, currentUser, apiKeys, createApiKey, revokeApiKey, can } = usePos();

  const [keyName, setKeyName] = useState('');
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
    void loadWebhookData();
  }, [loadWebhookData]);

  if (!can('api.manage')) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">ليست لديك صلاحية الوصول إلى واجهة API و Webhooks</p>
        <p className="text-xs text-slate-500">تتطلب هذه الشاشة صلاحية إدارة التكامل البرمجي ومفاتيح API.</p>
      </div>
    );
  }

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
          <div className="flex items-center gap-2 font-bold text-sm">
            <Key className="w-4 h-4 text-teal-700" />
            <span>مفاتيح API لتطبيقات الجوال</span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!keyName.trim()) return;
              createApiKey(keyName.trim(), ['products:read', 'invoices:write', 'sync:write', 'reports:read']);
              setKeyName('');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              placeholder="اسم التطبيق أو الجهاز..."
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              required
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
            <button type="submit" className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" />
              <span>إصدار</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {apiKeys.map((k) => (
              <div key={k.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold">{k.name}</div>
                  <div dir="ltr" className="text-[11px] text-slate-400 font-mono-tabular">{k.tokenPreview}</div>
                </div>
                {k.revoked ? (
                  <span className="text-rose-600 font-semibold">ملغى</span>
                ) : (
                  <button onClick={() => revokeApiKey(k.id)} className="text-rose-600 hover:underline inline-flex items-center gap-1">
                    <ShieldOff className="w-3.5 h-3.5" />
                    <span>إلغاء فوري</span>
                  </button>
                )}
              </div>
            ))}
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
