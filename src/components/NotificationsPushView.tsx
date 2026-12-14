import React, { useState } from 'react';
import { Bell, CheckCheck, KeyRound, Send, Trash2 } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';

export const NotificationsPushView: React.FC = () => {
  const {
    currentTenant,
    pushPermission,
    requestPushPermission,
    pushRules,
    togglePushRule,
    pushSubscriptions,
    revokePushSubscription,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    triggerNotification,
  } = usePos();

  const [testTitle, setTestTitle] = useState('تنبيه تجريبي من نظام ميزان POS');
  const [testBody, setTestBody] = useState('تم التحقق من وصول إشعارات Web Push الفورية بنجاح.');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">إدارة الإشعارات الفورية (PWA Push & VAPID)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            مفاتيح VAPID الخاصة بالشركة، إدارة اشتراكات الأجهزة، وقواعد التنبيه التلقائي
          </p>
        </div>

        <button
          onClick={requestPushPermission}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
        >
          <Bell className="w-4 h-4" />
          <span>{pushPermission === 'granted' ? 'تحديث اشتراك هذا الجهاز' : 'تفعيل إشعارات المتصفح'}</span>
        </button>
      </div>

      {/* Tenant Isolated VAPID Keys & Test Push */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm">
            <KeyRound className="w-4 h-4 text-teal-700" />
            <span>مفاتيح VAPID الخاصة بـ: {currentTenant.name}</span>
          </div>
          <div>
            <label className="block text-slate-500 mb-1">VAPID Public Key</label>
            <div dir="ltr" className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono-tabular text-[11px] break-all border border-slate-200 dark:border-slate-800">
              {currentTenant.vapidPublicKey}
            </div>
          </div>
          <div>
            <label className="block text-slate-500 mb-1">VAPID Private Key (محفوظ مشفراً)</label>
            <div dir="ltr" className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono-tabular text-[11px] border border-slate-200 dark:border-slate-800">
              {currentTenant.vapidPrivateKeyMasked}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="font-bold text-sm">إرسال إشعار فوري تجريبي (Notification API)</div>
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
            onClick={() => triggerNotification('app.update', testTitle, testBody, 'notifications')}
            className="w-full py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold flex items-center justify-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>إطلاق الإشعار الآن</span>
          </button>
        </div>
      </div>

      {/* Rules & Subscribed Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            قواعد التنبيهات التلقائية (10 أحداث مدعومة)
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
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

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            الأجهزة المشتركة في Push ({pushSubscriptions.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {pushSubscriptions.map((sub) => (
              <div key={sub.id} className="px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold">{sub.userName} · {sub.deviceName}</div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular truncate">{sub.endpointMasked}</div>
                </div>
                <button
                  onClick={() => revokePushSubscription(sub.id)}
                  className="text-rose-600 hover:underline shrink-0 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* In-App Notification History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="font-bold text-sm">سجل الإشعارات الداخلي</span>
          <button onClick={markAllNotificationsRead} className="text-xs font-semibold text-teal-700 dark:text-teal-400 flex items-center gap-1">
            <CheckCheck className="w-3.5 h-3.5" />
            <span>تحديد الكل كمقروء</span>
          </button>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {notifications.map((n) => (
            <div key={n.id} className={`px-4 py-3 flex items-center justify-between gap-4 ${!n.read ? 'bg-teal-50/30 dark:bg-teal-950/20' : ''}`}>
              <div>
                <div className="font-bold">{n.title}</div>
                <div className="text-slate-600 dark:text-slate-400 mt-0.5">{n.body}</div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-[11px] text-slate-400 tabular-nums">{formatDateTimeEn(n.createdAt)}</span>
                {!n.read && (
                  <button onClick={() => markNotificationRead(n.id)} className="text-teal-700 dark:text-teal-400 font-semibold">
                    قراءة
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
