import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  KeyRound,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { NotificationEventType } from '../types/pos';
import { formatDateTimeEn } from '../utils/formatters';

interface ServerPushRule {
  id: string;
  eventKey: string;
  label: string;
  enabled: boolean;
  targetRoles: string[];
  targetBranches: string[];
  conditions: Record<string, number | string | boolean>;
  createdAt: string;
}

interface ServerPushLog {
  id: string;
  eventKey: string;
  branchId: string | null;
  sentAt: string;
  error: string | null;
  payload: Record<string, unknown>;
}

interface ServerPushAdminState {
  vapid: { configured: boolean; publicKey: string; generatedAt: string | null };
  rules: ServerPushRule[];
  stats: {
    totalSubscriptions: number;
    activeSubscriptions: number;
    revokedSubscriptions: number;
    totalLogs: number;
    enabledRules: number;
  };
  logs: ServerPushLog[];
}

type NotifFilter = 'all' | 'unread' | 'security' | 'sales' | 'warehouse';

function getNotificationCategory(type: NotificationEventType): Exclude<NotifFilter, 'all' | 'unread'> {
  if (type === 'security.alert' || type === 'login.failed') return 'security';
  if (type === 'stock.low' || type === 'warehouse.transfer' || type === 'purchase.created') return 'warehouse';
  return 'sales';
}

export const NotificationsPushView: React.FC = () => {
  const {
    currentTenant,
    currentUser,
    currentBranch,
    isSuperAdmin,
    pushPermission,
    requestPushPermission,
    pushRules,
    togglePushRule,
    pushSubscriptions,
    revokePushSubscription,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    clearReadNotifications,
    triggerNotification,
    navigateTo,
    can,
  } = usePos();

  const canView = isSuperAdmin || can('notifications.view') || can('notifications.manage');
  const canManage = isSuperAdmin || can('notifications.manage');

  const [filter, setFilter] = useState<NotifFilter>('all');
  const [search, setSearch] = useState('');
  const [testTitle, setTestTitle] = useState('تنبيه تجريبي من النظام');
  const [testBody, setTestBody] = useState('تم التحقق من وصول الإشعارات الفورية بنجاح.');
  const [adminPush, setAdminPush] = useState<ServerPushAdminState | null>(null);
  const [vapidBusy, setVapidBusy] = useState(false);
  const [vapidNotice, setVapidNotice] = useState<string>('');
  const [showVapidConfirm, setShowVapidConfirm] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const sid = localStorage.getItem('mizan_session_id') || '';
    return {
      'Content-Type': 'application/json',
      'X-Tenant-ID': currentTenant.id,
      ...(currentUser?.id && sid ? { 'X-User-ID': currentUser.id, 'X-Session-ID': sid } : {}),
    };
  }, [currentTenant.id, currentUser?.id]);

  const loadAdminPush = useCallback(async () => {
    if (!canManage) return;
    try {
      const res = await fetch('/api/v1/admin/push', { headers: authHeaders() });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.success) {
        setAdminPush({
          vapid: json.vapid,
          rules: json.rules || [],
          stats: json.stats,
          logs: json.logs || [],
        });
      }
    } catch {
      // ignore offline
    }
  }, [authHeaders, canManage]);

  useEffect(() => {
    void loadAdminPush();
  }, [loadAdminPush]);

  const handleGenerateVapid = async () => {
    setVapidBusy(true);
    setVapidNotice('');
    try {
      const res = await fetch('/api/v1/push/vapid/generate', {
        method: 'POST',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setVapidNotice(
          `تم توليد مفاتيح VAPID جديدة بنجاح (تم إلغاء ${json.revokedSubscriptionsCount || 0} اشتراك سابق).`
        );
        setShowVapidConfirm(false);
        await loadAdminPush();
      } else {
        setVapidNotice(json.message || 'تعذر توليد مفاتيح VAPID.');
      }
    } catch {
      setVapidNotice('تعذر الاتصال بالخادم.');
    } finally {
      setVapidBusy(false);
    }
  };

  const handleToggleServerRule = async (eventKey: string) => {
    if (!adminPush) return;
    const nextRules = adminPush.rules.map((r) =>
      r.eventKey === eventKey ? { ...r, enabled: !r.enabled } : r
    );
    setAdminPush({ ...adminPush, rules: nextRules });
    try {
      await fetch('/api/v1/admin/push/rules', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ rules: nextRules }),
      });
    } catch {
      // keep optimistic state
    }
  };

  const handleSendServerTestPush = async () => {
    triggerNotification('app.update', testTitle, testBody, 'notifications');
    try {
      await fetch('/api/v1/push/test', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ title: testTitle, body: testBody, url: '/notifications' }),
      });
      await loadAdminPush();
    } catch {
      // offline fallback already triggered locally
    }
  };

  const scopedNotifications = useMemo(
    () =>
      notifications.filter(
        (n) => isSuperAdmin || !n.branchId || n.branchId === 'all' || n.branchId === currentBranch.id
      ),
    [currentBranch.id, isSuperAdmin, notifications]
  );

  const filteredNotifications = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedNotifications.filter((n) => {
      if (filter === 'unread' && n.read) return false;
      if (filter !== 'all' && filter !== 'unread' && getNotificationCategory(n.type) !== filter) return false;
      if (q && !n.title.toLowerCase().includes(q) && !n.body.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [filter, scopedNotifications, search]);

  const unreadCount = useMemo(() => scopedNotifications.filter((n) => !n.read).length, [scopedNotifications]);
  const readCount = scopedNotifications.length - unreadCount;

  const scopedSubscriptions = pushSubscriptions.filter(
    (sub) => isSuperAdmin || sub.branchId === currentBranch.id
  );

  if (!canView) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">ليست لديك صلاحية عرض الإشعارات</p>
        <p className="text-xs text-slate-500">تتطلب هذه الشاشة صلاحية عرض أو إدارة الإشعارات.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            مركز الإشعارات والتنبيهات الفورية
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            متابعة تنبيهات المبيعات والمخازن والأمان، مع تحكم كامل في قواعد الإشعارات والأجهزة المشتركة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-3 py-2 rounded-xl text-[11px] font-bold border ${
              pushPermission === 'granted'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                : pushPermission === 'denied'
                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900'
                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
            }`}
          >
            {pushPermission === 'granted'
              ? 'إشعارات المتصفح مفعّلة'
              : pushPermission === 'denied'
              ? 'إشعارات المتصفح محظورة'
              : 'إشعارات المتصفح غير مفعّلة'}
          </span>
          <button
            onClick={requestPushPermission}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800"
          >
            <Bell className="w-4 h-4" />
            <span>{pushPermission === 'granted' ? 'تحديث الاشتراك' : 'تفعيل الإشعارات'}</span>
          </button>
        </div>
      </div>

      {/* Notification History Card with Filter & Search */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm">سجل الإشعارات</span>
              <span className="px-2 py-0.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 text-[11px] font-bold tabular-nums">
                {unreadCount} غير مقروء
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {unreadCount > 0 && (
                <button
                  onClick={markAllNotificationsRead}
                  className="px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center gap-1"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>تحديد الكل كمقروء</span>
                </button>
              )}
              {canManage && readCount > 0 && (
                <button
                  onClick={clearReadNotifications}
                  className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف المقروءة ({readCount})</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث في الإشعارات..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pr-9 pl-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'unread', label: 'غير مقروءة' },
                  { id: 'security', label: 'أمنية' },
                  { id: 'warehouse', label: 'مخازن' },
                  { id: 'sales', label: 'مبيعات ومالية' },
                ] as { id: NotifFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                    filter === tab.id
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
          {filteredNotifications.length === 0 ? (
            <div className="p-8 text-center text-slate-400">لا توجد إشعارات مطابقة للعرض حالياً.</div>
          ) : (
            filteredNotifications.map((n) => {
              const cat = getNotificationCategory(n.type);
              return (
                <div
                  key={n.id}
                  className={`px-4 py-3 flex items-start justify-between gap-3 ${
                    !n.read ? 'bg-teal-50/40 dark:bg-teal-950/20' : ''
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        cat === 'security'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          : cat === 'warehouse'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300'
                      }`}
                    >
                      {cat === 'security' ? (
                        <ShieldAlert className="w-3.5 h-3.5" />
                      ) : cat === 'warehouse' ? (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      ) : (
                        <Bell className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{n.title}</div>
                      <div className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">{n.body}</div>
                      <div className="text-[11px] text-slate-400 mt-1 tabular-nums flex items-center gap-2">
                        <span>{formatDateTimeEn(n.createdAt)}</span>
                        {n.deepLinkView && n.deepLinkView !== 'notifications' && (
                          <button
                            type="button"
                            onClick={() => navigateTo(n.deepLinkView as Parameters<typeof navigateTo>[0])}
                            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                          >
                            عرض الشاشة المرتبطة
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => markNotificationRead(n.id)}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40"
                      >
                        قراءة
                      </button>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => deleteNotification(n.id)}
                        title="حذف الإشعار"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Management Sections */}
      {canManage && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm flex items-center justify-between">
                <span>قواعد التنبيهات التلقائية</span>
                <span className="text-[11px] font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                  {pushRules.length} حدث مدعوم
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
                {pushRules.map((rule) => (
                  <div key={rule.event} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold">{rule.label}</div>
                      <div className="text-[11px] text-slate-400 font-mono-tabular">{rule.event}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={() => togglePushRule(rule.event)}
                      className="w-4 h-4 accent-teal-700 cursor-pointer"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
                الأجهزة المشتركة ({scopedSubscriptions.length})
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
                {scopedSubscriptions.length === 0 ? (
                  <div className="p-6 text-center text-slate-400">لا توجد أجهزة مشتركة حالياً.</div>
                ) : (
                  scopedSubscriptions.map((sub) => (
                    <div key={sub.id} className="px-4 py-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold">
                          {sub.userName} · {sub.deviceName}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
                          {sub.endpointMasked}
                        </div>
                      </div>
                      <button
                        onClick={() => revokePushSubscription(sub.id)}
                        className="text-rose-600 hover:underline shrink-0 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <KeyRound className="w-4 h-4 text-teal-700" />
                  <span>مفاتيح VAPID الخاصة بـ: {currentTenant.name}</span>
                </div>
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowVapidConfirm((v) => !v)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-[11px] font-bold hover:opacity-90"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>توليد VAPID</span>
                  </button>
                )}
              </div>
              {showVapidConfirm && isSuperAdmin && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2 text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">
                    تحذير: توليد مفاتيح جديدة سيُبطل جميع اشتراكات الإشعارات الحالية ويتطلب إعادة الاشتراك من الأجهزة.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={vapidBusy}
                      onClick={() => void handleGenerateVapid()}
                      className="px-3 py-1.5 rounded-lg bg-amber-700 text-white font-bold text-[11px] hover:bg-amber-800 disabled:opacity-50"
                    >
                      {vapidBusy ? 'جاري التوليد...' : 'تأكيد توليد المفاتيح'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowVapidConfirm(false)}
                      className="px-3 py-1.5 rounded-lg border border-amber-400 text-[11px] font-semibold"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}
              {vapidNotice && (
                <div className="rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 px-3 py-2 text-teal-800 dark:text-teal-200">
                  {vapidNotice}
                </div>
              )}
              <div>
                <label className="block text-slate-500 mb-1">VAPID Public Key</label>
                <div
                  dir="ltr"
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono-tabular text-[11px] break-all border border-slate-200 dark:border-slate-800"
                >
                  {adminPush?.vapid.publicKey || currentTenant.vapidPublicKey || 'لم يتم التوليد بعد'}
                </div>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">VAPID Private Key (محفوظ مشفراً AES-256-GCM)</label>
                <div
                  dir="ltr"
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono-tabular text-[11px] border border-slate-200 dark:border-slate-800"
                >
                  {adminPush?.vapid.configured ? 'encrypted:aes-256-gcm:••••••••••••' : currentTenant.vapidPrivateKeyMasked}
                </div>
              </div>
              {adminPush?.stats && (
                <div className="grid grid-cols-3 gap-2 pt-1 text-center tabular-nums">
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                    <div className="text-[11px] text-slate-500">اشتراكات نشطة</div>
                    <div className="text-sm font-bold">{adminPush.stats.activeSubscriptions}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                    <div className="text-[11px] text-slate-500">قواعد مفعّلة</div>
                    <div className="text-sm font-bold">{adminPush.stats.enabledRules}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                    <div className="text-[11px] text-slate-500">سجل الإرسال</div>
                    <div className="text-sm font-bold">{adminPush.stats.totalLogs}</div>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 text-xs">
              <div className="font-bold text-sm">إرسال إشعار تجريبي</div>
              <input
                type="text"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <input
                type="text"
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <button
                onClick={() => void handleSendServerTestPush()}
                className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>إطلاق الإشعار الآن</span>
              </button>
              {adminPush?.rules && adminPush.rules.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 max-h-40 overflow-y-auto">
                  <div className="font-bold text-[11px] text-slate-500">محرك قواعد الإشعارات على الخادم ({adminPush.rules.length})</div>
                  {adminPush.rules.map((r) => (
                    <label key={r.eventKey} className="flex items-center justify-between gap-2 py-1 cursor-pointer">
                      <span className="truncate">{r.label}</span>
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={() => void handleToggleServerRule(r.eventKey)}
                        className="w-3.5 h-3.5 accent-teal-700"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {adminPush && adminPush.logs.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
                سجل إرسال الإشعارات الفورية (الخادم)
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                {adminPush.logs.slice(0, 15).map((l) => (
                  <div key={l.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{String(l.payload?.title || l.eventKey)}</div>
                      <div className="text-[11px] text-slate-400 font-mono-tabular">{l.eventKey}</div>
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums shrink-0">{formatDateTimeEn(l.sentAt)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
