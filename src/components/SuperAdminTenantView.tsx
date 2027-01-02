import React, { useState } from 'react';
import { Building2, Download, Plus, RotateCcw } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { IsolationMode, Tenant } from '../types/pos';

export const SuperAdminTenantView: React.FC = () => {
  const { tenants, currentTenant, currentUser, switchTenant, createNewTenant, resetTenantData, updateTenantSettings } = usePos();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [plan, setPlan] = useState<Tenant['plan']>('growth');
  const [isolation, setIsolation] = useState<IsolationMode>('shared_db');

  const [resetTargetTenantId, setResetTargetTenantId] = useState(currentTenant.id);
  const [resetTargets, setResetTargets] = useState<string[]>(['invoices', 'shifts']);

  const handleBackupDownload = async (tenantId: string, tenantSlug: string) => {
    const sid = localStorage.getItem('mizan_session_id') || '';
    const res = await fetch(`/api/v1/bootstrap?tenantId=${encodeURIComponent(tenantId)}`, {
      headers: {
        'X-Tenant-ID': tenantId,
        ...(currentUser?.id && sid ? { 'X-User-ID': currentUser.id, 'X-Session-ID': sid } : {}),
      },
    });
    if (!res.ok) return;
    const json = await res.json();
    const blob = new Blob([JSON.stringify(json.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-${tenantSlug}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">لوحة السوبر أدمن — إدارة الشركة والفروع</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          النسخ الاحتياطي، إدارة المنشأة الرئيسية، وإعادة الضبط الانتقائية
        </p>
      </div>

      <div
        data-testid="single-company-mode-banner"
        className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="font-bold">وضع شركة واحدة — قنوات تعدد الشركات معطّلة</div>
        <div className="text-amber-800 dark:text-amber-300">
          يعمل النظام حالياً بمعمارية شركة واحدة متعددة الفروع؛ إنشاء شركات إضافية معطّل لحماية استقرار البيانات.
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs h-fit opacity-60"
        >
          <h3 className="font-bold text-sm">إنشاء شركة جديدة (معطّل)</h3>
          <input
            type="text"
            placeholder="اسم الشركة"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 cursor-not-allowed"
          />
          <input
            type="text"
            dir="ltr"
            placeholder="slug (e.g. alraya)"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            disabled
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular cursor-not-allowed"
          />
          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value as Tenant['plan'])}
            disabled
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 cursor-not-allowed"
          >
            <option value="starter">Starter</option>
            <option value="growth">Growth</option>
            <option value="enterprise">Enterprise</option>
          </select>
          <select
            value={isolation}
            onChange={(e) => setIsolation(e.target.value as IsolationMode)}
            disabled
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 cursor-not-allowed"
          >
            <option value="shared_db">Shared DB + tenant_id (الافتراضي لهوستنجر)</option>
            <option value="separate_db">Separate DB لكل شركة (stancl/tenancy)</option>
          </select>
          <button
            type="submit"
            disabled
            className="w-full py-2.5 rounded-lg bg-slate-400 text-white font-semibold flex items-center justify-center gap-1.5 cursor-not-allowed"
          >
            <Plus className="w-4 h-4" />
            <span>وضع شركة واحدة — الإنشاء معطّل</span>
          </button>
        </form>

        <div className="lg:col-span-2 space-y-3">
          {tenants.map((t) => (
            <div key={t.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg text-white flex items-center justify-center" style={{ backgroundColor: t.logoSvgColor }}>
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-sm">{t.name}</div>
                  <div className="text-slate-500 mt-0.5">
                    {t.domain} · الخطة: {t.plan} · العزل: {t.isolationMode === 'separate_db' ? 'قاعدة منفصلة' : 'قاعدة مشتركة'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => switchTenant(t.id)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  فتح السياق
                </button>
                <button
                  onClick={() =>
                    updateTenantSettings({
                      ...t,
                      isolationMode: t.isolationMode === 'shared_db' ? 'separate_db' : 'shared_db',
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  تبديل نمط DB
                </button>
                <button
                  onClick={() => handleBackupDownload(t.id, t.slug)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>نسخة احتياطية</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Selective Super Admin Reset */}
      <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/50 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2 font-bold text-sm text-rose-700 dark:text-rose-400">
          <RotateCcw className="w-4 h-4" />
          <span>نظام إعادة الضبط الانتقائي (للسوبر أدمن فقط)</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
          <select
            value={resetTargetTenantId}
            onChange={(e) => setResetTargetTenantId(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>

          <div className="flex flex-wrap gap-4">
            {[
              ['invoices', 'الفواتير'],
              ['shifts', 'الورديات'],
              ['products', 'المنتجات'],
              ['notifications', 'الإشعارات'],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetTargets.includes(key)}
                  onChange={() =>
                    setResetTargets((prev) =>
                      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]
                    )
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        <button
          onClick={() => resetTenantData(resetTargetTenantId, resetTargets)}
          disabled={resetTargets.length === 0}
          className="px-4 py-2 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-40"
        >
          تصفير البيانات المحددة
        </button>
      </div>
    </div>
  );
};
