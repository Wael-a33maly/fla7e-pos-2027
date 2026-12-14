import React, { useEffect, useState } from 'react';
import { Plus, Save, Shield } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { ALL_PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS } from '../services/permissions';
import { RoleKey } from '../types/pos';

export const SettingsView: React.FC = () => {
  const { currentTenant, paymentMethods, updateTenantSettings, updatePaymentMethods } = usePos();

  const [form, setForm] = useState(currentTenant.settings);
  const [newPmName, setNewPmName] = useState('');
  const [newPmType, setNewPmType] = useState<'cash' | 'knet' | 'card' | 'credit'>('card');

  useEffect(() => {
    setForm(currentTenant.settings);
  }, [currentTenant.settings]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">الإعدادات والصلاحيات (RBAC)</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          ضبط العملة والأرقام العشرية، طرق الدفع، إعدادات الطباعة الحرارية، ومصفوفة الصلاحيات
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* General & Receipt & Printer Settings */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateTenantSettings({ ...currentTenant, settings: form });
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
        >
          <h3 className="font-bold text-sm">إعدادات الفاتورة والعملة والطباعة</h3>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block mb-1 text-slate-500">رمز العملة</label>
              <input
                type="text"
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500">الأرقام العشرية</label>
              <select
                value={form.decimals}
                onChange={(e) => setForm({ ...form, decimals: Number(e.target.value) as 2 | 3 })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value={2}>2 (0.00)</option>
                <option value={3}>3 (0.000)</option>
              </select>
            </div>
            <div>
              <label className="block mb-1 text-slate-500">نسبة الضريبة %</label>
              <input
                type="number"
                step="any"
                value={form.taxRate}
                onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 text-slate-500">ترويسة الفاتورة الحرارية</label>
            <input
              type="text"
              value={form.receiptHeader}
              onChange={(e) => setForm({ ...form, receiptHeader: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <div>
            <label className="block mb-1 text-slate-500">تذييل الفاتورة الحرارية</label>
            <input
              type="text"
              value={form.receiptFooter}
              onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 text-slate-500">منفذ الطباعة الافتراضي</label>
              <select
                value={form.printerConnection}
                onChange={(e) => setForm({ ...form, printerConnection: e.target.value as typeof form.printerConnection })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="qz_tray">QZ Tray</option>
                <option value="webusb">WebUSB API</option>
                <option value="ip_9100">IP:9100 Raw TCP</option>
                <option value="browser">طباعة المتصفح</option>
              </select>
            </div>
            <div>
              <label className="block mb-1 text-slate-500">حد تنبيه المصروف</label>
              <input
                type="number"
                value={form.expenseAlertThreshold}
                onChange={(e) => setForm({ ...form, expenseAlertThreshold: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 text-slate-500">بادئات باركود الميزان الإلكتروني EAN-13 (مفصولة بفاصلة)</label>
            <input
              type="text"
              dir="ltr"
              value={(form.scaleBarcodePrefixes || ['20', '21', '22', '27', '28', '29']).join(', ')}
              onChange={(e) =>
                setForm({
                  ...form,
                  scaleBarcodePrefixes: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="20, 21, 22, 27, 28, 29"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
            />
            <span className="block text-[11px] text-slate-400 mt-1">
              الصيغة المدعومة: PP (البادئة) + IIIII (كود PLU من 5 أرقام) + WWWWW (الوزن بالجرام 5 أرقام) + C
            </span>
          </div>

          <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.allowNegativeStock)}
              onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                تمكين البيع بالسالب مع التسوية التلقائية للمخزون
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                عند التفعيل يُسمح بالبيع حتى لو كان الرصيد صفراً أو أقل، وعند شراء كميات جديدة أو اعتماد فاتورة أول مدة أو تسوية يتم خصم العجز السالب تلقائياً أولاً.
              </div>
            </div>
          </label>

          <button type="submit" className="w-full py-2.5 rounded-lg bg-teal-700 text-white font-semibold flex items-center justify-center gap-1.5">
            <Save className="w-4 h-4" />
            <span>حفظ الإعدادات</span>
          </button>
        </form>

        {/* Payment Methods Builder */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
          <h3 className="font-bold text-sm">طرق الدفع المفعّلة في نقطة البيع</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newPmName.trim()) return;
              updatePaymentMethods([
                ...paymentMethods,
                {
                  id: `pm_${Date.now().toString(36)}`,
                  tenantId: currentTenant.id,
                  name: newPmName.trim(),
                  type: newPmType,
                  active: true,
                  sortOrder: paymentMethods.length + 1,
                },
              ]);
              setNewPmName('');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              placeholder="اسم طريقة الدفع (مثال: Apple Pay)"
              value={newPmName}
              onChange={(e) => setNewPmName(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
            <select
              value={newPmType}
              onChange={(e) => setNewPmType(e.target.value as typeof newPmType)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2"
            >
              <option value="card">بطاقة</option>
              <option value="knet">كي نت / مدى</option>
              <option value="cash">نقدي</option>
              <option value="credit">آجل</option>
            </select>
            <button type="submit" className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold">
              <Plus className="w-4 h-4" />
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {paymentMethods.map((pm) => (
              <div key={pm.id} className="py-2.5 flex items-center justify-between">
                <span className="font-semibold">{pm.name}</span>
                <label className="flex items-center gap-2 cursor-pointer">
                  <span>{pm.active ? 'مفعّل' : 'معطّل'}</span>
                  <input
                    type="checkbox"
                    checked={pm.active}
                    onChange={() =>
                      updatePaymentMethods(
                        paymentMethods.map((m) => (m.id === pm.id ? { ...m, active: !m.active } : m))
                      )
                    }
                  />
                </label>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* RBAC Matrix */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 font-bold text-sm">
          <Shield className="w-4 h-4 text-teal-700" />
          <span>مصفوفة الصلاحيات (RBAC — Spatie Permission Architecture)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-4">الصلاحية</th>
                {(Object.keys(ROLE_LABELS) as RoleKey[]).map((role) => (
                  <th key={role} className="py-2.5 px-3 text-center">{ROLE_LABELS[role].split(' ')[0]}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ALL_PERMISSIONS.map((perm) => (
                <tr key={perm.key}>
                  <td className="py-2 px-4 font-semibold">{perm.label}</td>
                  {(Object.keys(ROLE_LABELS) as RoleKey[]).map((role) => {
                    const allowed = ROLE_PERMISSIONS[role].includes(perm.key);
                    return (
                      <td key={role} className="py-2 px-3 text-center">
                        <span className={allowed ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-slate-300 dark:text-slate-700'}>
                          {allowed ? '✓' : '—'}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
