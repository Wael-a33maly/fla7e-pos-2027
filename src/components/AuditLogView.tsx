import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';

interface AuditRow {
  id: string;
  action: string;
  entityType?: string;
  entityId?: string;
  actorName?: string;
  actorRole?: string;
  branchId?: string;
  details?: string;
  before?: unknown;
  after?: unknown;
  createdAt: string;
  source: 'server' | 'local';
}

export const AuditLogView: React.FC = () => {
  const { auditLogs, getAuthHeaders, branches, notifyToast, can } = usePos();
  const canViewAudit = can('audit_log.view') || can('settings.manage');
  const [serverLogs, setServerLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadServerLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '120' });
      if (query.trim()) params.set('q', query.trim());
      const res = await fetch(`/api/v1/audit-logs?${params.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        const raw = Array.isArray(json?.data) ? json.data : [];
        setServerLogs(
          raw.map((item: Record<string, unknown>, idx: number) => ({
            id: String(item.id || `srv_${idx}`),
            action: String(item.action || item.event || 'activity'),
            entityType: item.entityType ? String(item.entityType) : undefined,
            entityId: item.entityId ? String(item.entityId) : undefined,
            actorName: item.userName ? String(item.userName) : item.actorName ? String(item.actorName) : undefined,
            actorRole: item.role ? String(item.role) : undefined,
            branchId: item.branchId ? String(item.branchId) : undefined,
            details: item.details ? String(item.details) : item.summary ? String(item.summary) : undefined,
            before: item.before,
            after: item.after,
            createdAt: String(item.createdAt || new Date().toISOString()),
            source: 'server' as const,
          }))
        );
      }
    } catch {
      notifyToast('warning', 'تعذر تحديث سجل الخادم — يتم عرض السجل المحلي.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, notifyToast, query]);

  useEffect(() => {
    void loadServerLogs();
  }, [loadServerLogs]);

  const combinedRows = useMemo<AuditRow[]>(() => {
    const localRows: AuditRow[] = (auditLogs || []).map((l) => ({
      id: `loc_${l.id}`,
      action: l.action,
      entityType: l.entity,
      entityId: undefined,
      actorName: l.userName,
      branchId: undefined,
      details: l.details,
      createdAt: l.createdAt,
      source: 'local',
    }));
    const seen = new Set<string>();
    const merged: AuditRow[] = [];
    for (const r of [...serverLogs, ...localRows]) {
      const k = `${r.action}_${r.entityId || ''}_${r.createdAt.slice(0, 19)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(r);
    }
    return merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [auditLogs, serverLogs]);

  const actionOptions = useMemo(
    () => Array.from(new Set(combinedRows.map((r) => r.action))).slice(0, 30),
    [combinedRows]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
    return combinedRows.filter((r) => {
      if (actionFilter !== 'all' && r.action !== actionFilter) return false;
      const ts = new Date(r.createdAt).getTime();
      if (fromTs !== null && ts < fromTs) return false;
      if (toTs !== null && ts > toTs) return false;
      if (!q) return true;
      return (
        r.action.toLowerCase().includes(q) ||
        (r.actorName || '').toLowerCase().includes(q) ||
        (r.details || '').toLowerCase().includes(q) ||
        (r.entityId || '').toLowerCase().includes(q)
      );
    });
  }, [actionFilter, combinedRows, dateFrom, dateTo, query]);

  if (!canViewAudit) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية عرض سجل التدقيق والرقابة.
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>مركز التدقيق وسجل النشاط</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            متابعة كل العمليات الحساسة على النظام مع التصفية الزمنية ومراجعة تفاصيل التعديلات.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadServerLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
          <button
            type="button"
            onClick={() =>
              exportCsv(
                'audit-log.csv',
                ['التاريخ', 'العملية', 'المستخدم', 'الفرع', 'النوع', 'التفاصيل'],
                filtered.map((r) => [
                  r.createdAt,
                  r.action,
                  r.actorName || '—',
                  branches.find((b) => b.id === r.branchId)?.name || r.branchId || '—',
                  r.entityType || '—',
                  r.details || '—',
                ])
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        <div className="relative lg:col-span-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث بالمستخدم، العملية، المرجع، أو التفاصيل..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-3 py-1.5"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
        >
          <option value="all">جميع العمليات</option>
          {actionOptions.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
        />
      </div>

      {/* Log Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 text-right">التاريخ والوقت</th>
                <th className="py-2.5 px-3 text-right">العملية</th>
                <th className="py-2.5 px-3 text-right">المستخدم</th>
                <th className="py-2.5 px-3 text-right">التفاصيل</th>
                <th className="py-2.5 px-3 text-left">مقارنة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    لا توجد سجلات مطابقة.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const hasDiff = row.before !== undefined || row.after !== undefined;
                  const open = expandedId === row.id;
                  return (
                    <React.Fragment key={row.id}>
                      <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDateTimeEn(row.createdAt)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-bold">
                            {row.action}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                          {row.actorName || 'النظام'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {row.details || row.entityId || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-left whitespace-nowrap">
                          {hasDiff ? (
                            <button
                              type="button"
                              onClick={() => setExpandedId(open ? null : row.id)}
                              className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                            >
                              {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              <span>{open ? 'إخفاء' : 'قبل / بعد'}</span>
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400">{row.source === 'server' ? 'خادم' : 'محلي'}</span>
                          )}
                        </td>
                      </tr>
                      {open && hasDiff && (
                        <tr className="bg-slate-50/80 dark:bg-slate-950/60">
                          <td colSpan={5} className="p-3">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px]">
                              <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/20 overflow-x-auto">
                                <div className="font-sans font-bold text-rose-700 dark:text-rose-400 mb-1">قبل التعديل</div>
                                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(row.before ?? null, null, 2)}</pre>
                              </div>
                              <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 overflow-x-auto">
                                <div className="font-sans font-bold text-emerald-700 dark:text-emerald-400 mb-1">بعد التعديل</div>
                                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(row.after ?? null, null, 2)}</pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
