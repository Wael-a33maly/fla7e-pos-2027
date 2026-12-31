import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Clock,
  Download,
  RefreshCw,
  ShoppingCart,
  Store,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { exportCsv, usePos } from '../../context/PosContext';

interface DashboardSummaryData {
  generatedAt: string;
  scope: string;
  openShifts: Array<{
    id: string;
    branchId: string;
    branchName: string;
    userName: string;
    openedAt: string;
    openingCash: number;
    cashBalance: number;
    totalSales: number;
    invoiceCount: number;
  }>;
  branchCards: Array<{
    branchId: string;
    branchName: string;
    hasOpenShift: boolean;
    daySales: number;
    dayExpenses: number;
    net: number;
  }>;
  shiftSummary: {
    day: { invoiceCount: number; sales: number; expenses: number; net: number };
    week: { invoiceCount: number; sales: number; expenses: number; net: number };
    month: { invoiceCount: number; sales: number; expenses: number; net: number };
  };
  status: {
    unreadNotifications: number;
    activePushSubscriptions: number;
    pendingConflicts: number;
  };
}

export const LiveOperationsCards: React.FC = () => {
  const {
    currentTenant,
    currentUser,
    isOnline,
    syncQueueItems,
    pushPermission,
    formatMoney,
    navigateTo,
  } = usePos();

  const [summary, setSummary] = useState<DashboardSummaryData | null>(null);
  const [streamMode, setStreamMode] = useState<'sse' | 'poll'>('poll');
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(Date.now());
  const [secondsAgo, setSecondsAgo] = useState<number>(0);

  const fetchSummary = useCallback(async () => {
    const sid = localStorage.getItem('mizan_session_id') || '';
    if (!currentUser?.id || !sid) return;
    try {
      const res = await fetch('/api/v1/dashboard/summary', {
        headers: {
          'X-Tenant-ID': currentTenant.id,
          'X-User-ID': currentUser.id,
          'X-Session-ID': sid,
        },
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.success && json.data) {
        setSummary(json.data);
        setLastUpdatedAt(Date.now());
        setSecondsAgo(0);
      }
    } catch {
      // keep previous summary while offline
    }
  }, [currentTenant.id, currentUser?.id]);

  useEffect(() => {
    void fetchSummary();
    const sid = localStorage.getItem('mizan_session_id') || '';
    let es: EventSource | null = null;
    let pollTimer: number | null = null;

    const startPolling = () => {
      setStreamMode('poll');
      if (pollTimer === null) {
        pollTimer = window.setInterval(() => void fetchSummary(), 10_000);
      }
    };

    if (typeof EventSource !== 'undefined' && currentUser?.id && sid) {
      const url = `/api/v1/dashboard/stream?tenantId=${encodeURIComponent(currentTenant.id)}&userId=${encodeURIComponent(
        currentUser.id
      )}&sessionId=${encodeURIComponent(sid)}`;
      es = new EventSource(url);
      es.addEventListener('summary', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as DashboardSummaryData;
          setSummary(parsed);
          setStreamMode('sse');
          setLastUpdatedAt(Date.now());
          setSecondsAgo(0);
        } catch {
          // ignore parse error
        }
      });
      es.onerror = () => {
        es?.close();
        es = null;
        startPolling();
      };
    } else {
      startPolling();
    }

    return () => {
      es?.close();
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
  }, [currentTenant.id, currentUser?.id, fetchSummary]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [lastUpdatedAt]);

  const pendingSyncCount = syncQueueItems.filter((i) => i.status === 'pending' || i.status === 'failed').length;
  const activeSummary = summary?.shiftSummary[period];

  const handleExportPeriodCsv = () => {
    if (!summary) return;
    exportCsv(
      `dashboard-live-summary-${period}.csv`,
      ['الفترة', 'عدد الفواتير', 'المبيعات', 'المصروفات', 'الصافي'],
      [[period, activeSummary?.invoiceCount || 0, activeSummary?.sales || 0, activeSummary?.expenses || 0, activeSummary?.net || 0]]
    );
  };

  return (
    <section className="space-y-3 no-print" aria-label="البطاقات الحية للتشغيل">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
          <Activity className="w-4 h-4 text-teal-700" />
          <span>مؤشرات التشغيل الحية ({streamMode === 'sse' ? 'بث مباشر SSE' : 'تحديث تلقائي 10ث'})</span>
        </div>
        <div className="flex items-center gap-2 text-slate-500">
          <Clock className="w-3.5 h-3.5" />
          <span className="tabular-nums">آخر تحديث: قبل {secondsAgo} ث</span>
          <button
            type="button"
            onClick={() => void fetchSummary()}
            className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="تحديث الآن"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Status Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex items-center justify-between">
          <div>
            <div className="text-slate-500">حالة الاتصال</div>
            <div className="font-bold mt-0.5">{isOnline ? 'متصل' : 'غير متصل'}</div>
          </div>
          {isOnline ? <Wifi className="w-4 h-4 text-emerald-600" /> : <WifiOff className="w-4 h-4 text-rose-600" />}
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="text-slate-500">عمليات معلّقة بالمزامنة</div>
          <div className="font-bold text-base tabular-nums mt-0.5">{pendingSyncCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex items-center justify-between">
          <div>
            <div className="text-slate-500">إشعارات غير مقروءة</div>
            <div className="font-bold text-base tabular-nums mt-0.5">{summary?.status.unreadNotifications ?? 0}</div>
          </div>
          <Bell className="w-4 h-4 text-amber-600" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="text-slate-500">إشعارات Push</div>
          <div className="font-bold mt-0.5">
            {pushPermission === 'granted' ? 'مفعّلة' : pushPermission === 'denied' ? 'محظورة' : 'غير مفعّلة'}
          </div>
        </div>
      </div>

      {/* Live Branches & Shift Summary */}
      {summary && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-sm">
              <Store className="w-4 h-4 text-teal-700" />
              <span>الفروع ({summary.branchCards.length}) والورديات المفتوحة ({summary.openShifts.length})</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {summary.branchCards.map((br) => (
                <div key={br.branchId} className="rounded-lg border border-slate-100 dark:border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{br.branchName}</span>
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${br.hasOpenShift ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}
                      title={br.hasOpenShift ? 'وردية مفتوحة' : 'لا توجد وردية مفتوحة'}
                    />
                  </div>
                  <div className="flex justify-between text-slate-500 tabular-nums">
                    <span>مبيعات اليوم: {formatMoney(br.daySales)}</span>
                    <span>مصروفات: {formatMoney(br.dayExpenses)}</span>
                  </div>
                  <div className="font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                    الصافي: {formatMoney(br.net)}
                  </div>
                </div>
              ))}
            </div>
            {summary.openShifts.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                {summary.openShifts.map((sh) => (
                  <button
                    key={sh.id}
                    type="button"
                    onClick={() => navigateTo('pos')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 font-semibold"
                  >
                    <ShoppingCart className="w-3.5 h-3.5" />
                    <span>{sh.branchName} · {sh.userName} ({sh.invoiceCount} فاتورة · {formatMoney(sh.cashBalance)})</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-sm">ملخص الورديات</span>
              <button
                type="button"
                onClick={handleExportPeriodCsv}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
            <div className="flex gap-1">
              {([['day', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر']] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPeriod(k)}
                  className={`flex-1 py-1 rounded-lg text-[11px] font-bold ${
                    period === k ? 'bg-teal-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="space-y-1.5 tabular-nums">
              <div className="flex justify-between"><span className="text-slate-500">الفواتير</span><span className="font-bold">{activeSummary?.invoiceCount ?? 0}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">المبيعات</span><span className="font-bold">{formatMoney(activeSummary?.sales ?? 0)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">المصروفات</span><span className="font-bold">{formatMoney(activeSummary?.expenses ?? 0)}</span></div>
              <div className="flex justify-between border-t border-slate-100 dark:border-slate-800 pt-1.5">
                <span className="font-bold">الصافي</span>
                <span className="font-bold text-teal-700 dark:text-teal-400">{formatMoney(activeSummary?.net ?? 0)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
