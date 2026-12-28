import React, { useState } from 'react';
import { Code2, Key, Play, Plus, ShieldOff, Webhook } from 'lucide-react';
import { usePos } from '../context/PosContext';

export const ApiWebhooksView: React.FC = () => {
  const { currentTenant, currentUser, apiKeys, webhooks, createApiKey, revokeApiKey, addWebhook, can } = usePos();

  const [keyName, setKeyName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [testEndpoint, setTestEndpoint] = useState('/api/v1/products?per_page=5');
  const [testResponse, setTestResponse] = useState<string>('');
  const [isTesting, setIsTesting] = useState(false);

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
      const sid = localStorage.getItem('mizan_session_id') || '';
      const res = await fetch(testEndpoint, {
        headers: {
          'X-Tenant-ID': currentTenant.id,
          'Accept-Language': 'ar',
          ...(currentUser?.id && sid ? { 'X-User-ID': currentUser.id, 'X-Session-ID': sid } : {}),
        },
      });
      const json = await res.json();
      setTestResponse(JSON.stringify(json, null, 2));
    } catch (e) {
      setTestResponse(String(e));
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">واجهة API الخارجي و Webhooks</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          نقاط اتصال RESTful /api/v1 محمية بـ Rate Limiting و Idempotency-Key وتوثيق OpenAPI 3.0 لتطبيقات الجوال
        </p>
      </div>

      {/* Live API Tester + OpenAPI Spec */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Code2 className="w-4 h-4 text-teal-700" />
            <span>مختبر استدعاءات API v1 الفعلي</span>
          </div>
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
          >
            فتح مواصفات OpenAPI 3.0 (JSON)
          </a>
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
            <option value={`/api/v1/bootstrap?tenantId=${currentTenant.id}`}>GET /api/v1/bootstrap</option>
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
            <span>مفاتيح API لتطبيقات الجوال (Sanctum)</span>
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
          <div className="flex items-center gap-2 font-bold text-sm">
            <Webhook className="w-4 h-4 text-teal-700" />
            <span>Webhooks للمزامنة الخارجية</span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!whUrl.trim()) return;
              addWebhook(whUrl.trim(), ['invoice.created', 'shift.closed', 'stock.low']);
              setWhUrl('');
            }}
            className="flex gap-2"
          >
            <input
              type="url"
              dir="ltr"
              placeholder="https://erp.company.com/webhook"
              value={whUrl}
              onChange={(e) => setWhUrl(e.target.value)}
              required
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
            />
            <button type="submit" className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold">
              إضافة
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {webhooks.map((w) => (
              <div key={w.id} className="py-2.5 space-y-1">
                <div dir="ltr" className="font-mono-tabular font-semibold truncate">{w.url}</div>
                <div className="text-[11px] text-slate-500 flex items-center justify-between">
                  <span>الأحداث: {w.events.join(' · ')}</span>
                  <span>آخر حالة: HTTP {w.lastStatus || 200}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
