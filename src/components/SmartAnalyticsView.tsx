import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  PackageX,
  Printer,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import {
  computeAbcAnalysis,
  computeStockoutForecast,
  findLowMarginVariants,
} from '../utils/businessAnalytics';
import { printDocument } from '../utils/print';
import { formatDateEn } from '../utils/formatters';

type AnalyticsTab = 'abc' | 'forecast' | 'margins';

export const SmartAnalyticsView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    products,
    invoices,
    updateTenantSettings,
    formatMoney,
    notifyToast,
    activeSubTab,
    can,
    canAccessRecord,
  } = usePos();

  const canViewAnalytics = can('analytics.view') || can('reports.view');

  const [tab, setTab] = useState<AnalyticsTab>(() =>
    activeSubTab === 'abc' || activeSubTab === 'forecast' || activeSubTab === 'margins'
      ? activeSubTab
      : 'abc'
  );

  useEffect(() => {
    if (activeSubTab === 'abc' || activeSubTab === 'forecast' || activeSubTab === 'margins') {
      setTab(activeSubTab);
    }
  }, [activeSubTab]);
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const [lookbackDays, setLookbackDays] = useState(30);
  const [targetCoverDays, setTargetCoverDays] = useState(30);
  const [minMarginInput, setMinMarginInput] = useState<string>(
    String(currentTenant.settings.minMarginPercent ?? 15)
  );

  const effectiveBranch = isSuperAdmin ? branchFilter : currentBranch.id;
  const minMarginPercent = Number(currentTenant.settings.minMarginPercent ?? 15);

  const scopedInvoices = useMemo(
    () => invoices.filter((inv) => canAccessRecord({ userId: inv.userId, branchId: inv.branchId })),
    [canAccessRecord, invoices]
  );

  const abc = useMemo(
    () =>
      computeAbcAnalysis({
        products,
        invoices: scopedInvoices,
        branchId: effectiveBranch,
        decimals: currentTenant.settings.decimals,
      }),
    [currentTenant.settings.decimals, effectiveBranch, products, scopedInvoices]
  );

  const forecast = useMemo(
    () =>
      computeStockoutForecast({
        products,
        invoices: scopedInvoices,
        branchId: effectiveBranch,
        lookbackDays,
        targetCoverDays,
      }),
    [effectiveBranch, lookbackDays, products, scopedInvoices, targetCoverDays]
  );

  const marginAlerts = useMemo(
    () => findLowMarginVariants(products, minMarginPercent, effectiveBranch),
    [effectiveBranch, minMarginPercent, products]
  );

  const abcBadge: Record<string, string> = {
    A: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
    B: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
    C: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    DEAD: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  };

  const riskMeta: Record<string, { label: string; cls: string }> = {
    out: { label: 'نفد المخزون', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
    critical: { label: 'حرج (≤7 أيام)', cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300' },
    warning: { label: 'متابعة (≤21 يوماً)', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
    healthy: { label: 'آمن', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
    slow: { label: 'راكد / بلا مبيعات', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
  };

  if (!canViewAnalytics) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية عرض التحليلات الذكية.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <TrendingUp className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>
              {tab === 'abc'
                ? 'تحليل ABC للأصناف (قاعدة باريتو)'
                : tab === 'forecast'
                ? 'توقعات نفاد المخزون وإعادة الطلب'
                : 'مراقبة وحماية هامش الربح'}
            </span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            تحليل ABC (قاعدة باريتو 80/15/5)، توقعات نفاد المخزون حسب معدل البيع الفعلي، وحماية هامش الربح.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-semibold"
            >
              <option value="all">جميع الفروع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => printDocument()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-4">
          <div className="text-emerald-800 dark:text-emerald-300 font-semibold">أصناف الفئة A (الأعلى إيراداً)</div>
          <div className="text-2xl font-extrabold tabular-nums text-emerald-900 dark:text-emerald-200 mt-1">
            {abc.summary.countA}
          </div>
        </div>
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-4">
          <div className="text-rose-800 dark:text-rose-300 font-semibold">أصناف راكدة (DEAD)</div>
          <div className="text-2xl font-extrabold tabular-nums text-rose-900 dark:text-rose-200 mt-1">
            {abc.summary.countDead}
          </div>
        </div>
        <div className="rounded-xl border border-orange-200 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/30 p-4">
          <div className="text-orange-800 dark:text-orange-300 font-semibold">أصناف مهددة بالنفاد (≤7 أيام)</div>
          <div className="text-2xl font-extrabold tabular-nums text-orange-900 dark:text-orange-200 mt-1">
            {forecast.filter((r) => r.risk === 'out' || r.risk === 'critical').length}
          </div>
        </div>
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4">
          <div className="text-amber-800 dark:text-amber-300 font-semibold">أسعار أقل من الحد الأدنى للهامش</div>
          <div className="text-2xl font-extrabold tabular-nums text-amber-900 dark:text-amber-200 mt-1">
            {marginAlerts.length}
          </div>
        </div>
      </div>

      {/* Tab Content */}
      {tab === 'abc' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="font-bold">تصنيف المنتجات حسب المساهمة في الإيراد (إجمالي: {formatMoney(abc.summary.totalRevenue)})</span>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  'abc-analysis.csv',
                  ['المنتج', 'SKU', 'الفئة', 'الكمية المباعة', 'الإيراد', 'الربح', 'الهامش %', 'النسبة التراكمية %', 'المخزون الحالي'],
                  abc.rows.map((r) => [r.productName, r.sku, r.abcClass, r.unitsSold, r.revenue, r.profit, r.marginPercent, r.cumulativeSharePercent, r.currentStock])
                )
              }
              className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 text-right">المنتج</th>
                  <th className="py-2.5 px-3 text-center">الفئة</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">المباع</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">الإيراد</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">الربح</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">الهامش %</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">التراكمي %</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">المخزون</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {abc.rows.map((r) => (
                  <tr key={r.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2 px-3">
                      <div className="font-semibold">{r.productName}</div>
                      <div className="text-[10px] font-mono text-slate-400">{r.sku}</div>
                    </td>
                    <td className="py-2 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded font-bold ${abcBadge[r.abcClass]}`}>
                        {r.abcClass === 'DEAD' ? 'راكد' : r.abcClass}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums">{r.unitsSold}</td>
                    <td className="py-2 px-3 text-left tabular-nums font-bold">{formatMoney(r.revenue)}</td>
                    <td className="py-2 px-3 text-left tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(r.profit)}</td>
                    <td className="py-2 px-3 text-left tabular-nums">{r.marginPercent}%</td>
                    <td className="py-2 px-3 text-left tabular-nums text-slate-500">{r.cumulativeSharePercent}%</td>
                    <td className="py-2 px-3 text-left tabular-nums">{r.currentStock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'forecast' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5">
                <span className="text-slate-500">فترة القياس:</span>
                <select
                  value={lookbackDays}
                  onChange={(e) => setLookbackDays(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-semibold"
                >
                  <option value={14}>آخر 14 يوماً</option>
                  <option value={30}>آخر 30 يوماً</option>
                  <option value={60}>آخر 60 يوماً</option>
                  <option value={90}>آخر 90 يوماً</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span className="text-slate-500">تغطية مستهدفة:</span>
                <select
                  value={targetCoverDays}
                  onChange={(e) => setTargetCoverDays(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-semibold"
                >
                  <option value={14}>14 يوماً</option>
                  <option value={30}>30 يوماً</option>
                  <option value={45}>45 يوماً</option>
                  <option value={60}>60 يوماً</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  'stockout-forecast.csv',
                  ['المنتج', 'المتغير', 'المخزون الحالي', 'المباع بالفترة', 'معدل يومي', 'أيام التغطية', 'كمية الطلب المقترحة', 'الحالة', 'تاريخ آخر فاتورة بيع', 'رقم آخر فاتورة'],
                  forecast.map((r) => [
                    r.productName,
                    r.variantName,
                    r.currentStock,
                    r.soldInPeriod,
                    r.dailyVelocity,
                    r.daysOfCover ?? '—',
                    r.suggestedReorderQty,
                    riskMeta[r.risk].label,
                    r.lastSaleDate ? formatDateEn(r.lastSaleDate) : 'لم يُبع مطلقاً',
                    r.lastSaleInvoiceNumber || '—',
                  ])
                )
              }
              className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 text-right">المنتج</th>
                  <th className="py-2.5 px-3 text-center">الحالة</th>
                  <th className="py-2.5 px-3 text-center">آخر فاتورة بيع</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">المخزون</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">المباع ({lookbackDays}ي)</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">معدل يومي</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">أيام الكفاية</th>
                  <th className="py-2.5 px-3 text-left tabular-nums font-bold">اقتراح الطلب</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {forecast.map((r) => (
                  <tr key={`${r.productId}_${r.variantId}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2 px-3">
                      <span className="font-semibold">{r.productName}</span>
                      {r.variantName && <span className="text-slate-400"> — {r.variantName}</span>}
                    </td>
                    <td className="py-2 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded font-bold ${riskMeta[r.risk].cls}`}>
                        {riskMeta[r.risk].label}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-center tabular-nums whitespace-nowrap">
                      {r.lastSaleDate ? (
                        <div className={r.risk === 'slow' ? 'font-bold text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}>
                          <div>{formatDateEn(r.lastSaleDate)}</div>
                          {r.lastSaleInvoiceNumber && (
                            <div className="text-[10px] font-mono-tabular text-slate-400">
                              {r.lastSaleInvoiceNumber}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                          لم يُبع مطلقاً
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums font-bold">{r.currentStock}</td>
                    <td className="py-2 px-3 text-left tabular-nums">{r.soldInPeriod}</td>
                    <td className="py-2 px-3 text-left tabular-nums">{r.dailyVelocity}</td>
                    <td className="py-2 px-3 text-left tabular-nums font-semibold">
                      {r.daysOfCover === null ? '—' : `${r.daysOfCover} يوم`}
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums font-extrabold text-teal-700 dark:text-teal-400">
                      {r.suggestedReorderQty > 0 ? `+${r.suggestedReorderQty}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'margins' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>مراقبة الحد الأدنى لهامش الربح ({marginAlerts.length} تنبيه)</span>
            </div>
            <div className="flex items-center gap-2 no-print">
              <label className="text-slate-500">الحد الأدنى (%):</label>
              <input
                type="number"
                min="0"
                max="99"
                step="0.5"
                value={minMarginInput}
                onChange={(e) => setMinMarginInput(e.target.value)}
                className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
              />
              <button
                type="button"
                onClick={() => {
                  const n = Math.max(0, Math.min(99, Number(minMarginInput) || 0));
                  updateTenantSettings({
                    ...currentTenant,
                    settings: { ...currentTenant.settings, minMarginPercent: n },
                  });
                  notifyToast('success', `تم تحديث الحد الأدنى لهامش الربح إلى ${n}%.`);
                }}
                className="px-3 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
              >
                حفظ
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 text-right">المنتج</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">التكلفة</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">سعر البيع</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">الهامش الحالي</th>
                  <th className="py-2.5 px-3 text-left tabular-nums">العجز عن الحد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {marginAlerts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-emerald-700 dark:text-emerald-400 font-semibold">
                      ✓ جميع المنتجات النشطة تحقق هامش ربح يساوي أو يفوق {minMarginPercent}%.
                    </td>
                  </tr>
                ) : (
                  marginAlerts.map((a) => (
                    <tr key={`${a.productId}_${a.variantId}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2 px-3 font-semibold">
                        {a.productName} {a.variantName ? `— ${a.variantName}` : ''}
                      </td>
                      <td className="py-2 px-3 text-left tabular-nums">{formatMoney(a.cost)}</td>
                      <td className="py-2 px-3 text-left tabular-nums font-bold">{formatMoney(a.price)}</td>
                      <td className="py-2 px-3 text-left tabular-nums font-bold text-rose-600">{a.marginPercent}%</td>
                      <td className="py-2 px-3 text-left tabular-nums text-amber-700 dark:text-amber-400">-{a.shortfallPercent}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
