import React, { useEffect, useMemo, useState } from 'react';
import {
  MessageCircle,
  Minus,
  Plus,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { classifyPaymentMethodType } from '../utils/accountingEngine';
import { LoyaltyTransaction } from '../types/pos';
import {
  buildOverdueWhatsAppUrl,
  calculateEarnedPoints,
  getLoyaltyTier,
} from '../utils/loyaltyHelpers';
import {
  buildScopedStorageKey,
  readStorageJson,
  writeStorageJson,
} from '../utils/storage';

export const LoyaltyCrmView: React.FC = () => {
  const {
    currentTenant,
    customers,
    invoices,
    paymentMethods,
    updateTenantSettings,
    formatMoney,
    notifyToast,
    can,
    getAuthHeaders,
    isOnline,
  } = usePos();

  const canViewLoyalty = can('loyalty.view') || can('loyalty.manage') || can('customers.manage');

  const txKey = useMemo(
    () => buildScopedStorageKey('loyalty_txs_v1', currentTenant.id),
    [currentTenant.id]
  );

  const [transactions, setTransactions] = useState<LoyaltyTransaction[]>(() =>
    readStorageJson<LoyaltyTransaction[]>(txKey, [])
  );

  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    fetch('/api/v1/loyalty-txs', { headers: getAuthHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled || !json?.success || !Array.isArray(json.data)) return;
        const serverTxs = json.data as LoyaltyTransaction[];
        if (serverTxs.length > 0) {
          setTransactions(serverTxs);
          writeStorageJson(txKey, serverTxs);
        } else {
          const localTxs = readStorageJson<LoyaltyTransaction[]>(txKey, []);
          if (Array.isArray(localTxs) && localTxs.length > 0) {
            fetch('/api/v1/loyalty-txs', {
              method: 'PUT',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ loyaltyTxs: localTxs }),
            }).catch(() => {});
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [getAuthHeaders, isOnline, txKey]);
  const [search, setSearch] = useState('');
  const [adjustingCustomerId, setAdjustingCustomerId] = useState<string | null>(null);
  const [adjustPoints, setAdjustPoints] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  const enabled = currentTenant.settings.loyaltyEnabled ?? true;
  const ptsPerCurrency = Number(currentTenant.settings.loyaltyPointsPerCurrency ?? 1);
  const valuePerPt = Number(currentTenant.settings.loyaltyRedeemValuePerPoint ?? 0.05);

  const customerSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.phone || '').includes(q))
      .map((c) => {
        const custInvoices = invoices.filter(
          (i) => i.status === 'completed' && i.customerId === c.id
        );
        let totalSpent = 0;
        let outstanding = 0;
        for (const inv of custInvoices) {
          if (inv.type === 'return') {
            totalSpent -= Number(inv.netTotal || 0);
            continue;
          }
          totalSpent += Number(inv.netTotal || 0);
          let paidAtSale = 0;
          for (const pm of inv.payments || []) {
            const k = classifyPaymentMethodType(pm.paymentMethodId, pm.methodName, paymentMethods);
            if (k === 'cash' || k === 'bank') paidAtSale += Number(pm.amount || 0);
          }
          const due = Math.max(0, Number(inv.netTotal || 0) - paidAtSale - Number(inv.collectedAmount || 0));
          outstanding += due;
        }
        const earnedFromSales = calculateEarnedPoints(Math.max(0, totalSpent), ptsPerCurrency);
        const manualDelta = transactions
          .filter((t) => t.customerId === c.id)
          .reduce((s, t) => s + t.points, 0);
        const pointsBalance = Math.max(0, earnedFromSales + manualDelta);
        const tier = getLoyaltyTier(pointsBalance);
        return {
          customer: c,
          invoiceCount: custInvoices.filter((i) => i.type === 'sale').length,
          totalSpent: Math.max(0, Number(totalSpent.toFixed(currentTenant.settings.decimals))),
          outstanding: Number(outstanding.toFixed(currentTenant.settings.decimals)),
          pointsBalance,
          redeemWorth: Number((pointsBalance * valuePerPt).toFixed(currentTenant.settings.decimals)),
          tier,
        };
      })
      .sort((a, b) => b.totalSpent - a.totalSpent);
  }, [currentTenant.settings.decimals, customers, invoices, paymentMethods, ptsPerCurrency, search, transactions, valuePerPt]);

  const handleAdjust = (sign: 1 | -1) => {
    const target = customers.find((c) => c.id === adjustingCustomerId);
    const pts = Math.floor(Math.abs(Number(adjustPoints) || 0));
    if (!target || pts <= 0) return;
    const tx: LoyaltyTransaction = {
      id: `loy_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      customerId: target.id,
      customerName: target.name,
      type: sign === 1 ? 'adjust' : 'redeem',
      points: pts * sign,
      reason: adjustReason.trim() || (sign === 1 ? 'منح نقاط إضافية' : 'استبدال نقاط بخصم'),
      createdAt: new Date().toISOString(),
    };
    const next = [tx, ...transactions];
    setTransactions(next);
    writeStorageJson(txKey, next);
    if (isOnline) {
      fetch('/api/v1/loyalty-txs', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ loyaltyTxs: next }),
      }).catch(() => {});
    }
    setAdjustingCustomerId(null);
    setAdjustPoints('');
    setAdjustReason('');
    notifyToast('success', `${sign === 1 ? 'تمت إضافة' : 'تم خصم'} ${pts} نقطة لـ ${target.name}.`);
  };

  if (!canViewLoyalty) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية الوصول إلى برنامج الولاء والعملاء.
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>برنامج الولاء وعلاقات العملاء (CRM)</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            شرائح العملاء، رصيد النقاط القابلة للاستبدال، وتذكير سريع عبر واتساب للذمم المستحقة.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) =>
                updateTenantSettings({
                  ...currentTenant,
                  settings: { ...currentTenant.settings, loyaltyEnabled: e.target.checked },
                })
              }
              className="accent-teal-700 w-4 h-4"
            />
            <span>تفعيل النقاط</span>
          </label>
        </div>
      </div>

      {/* Loyalty Rules Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center gap-4">
        <Settings className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
        <label className="inline-flex items-center gap-2">
          <span className="text-slate-500">نقطة لكل {currentTenant.settings.currency}:</span>
          <input
            type="number"
            min="0"
            step="0.1"
            value={ptsPerCurrency}
            onChange={(e) =>
              updateTenantSettings({
                ...currentTenant,
                settings: {
                  ...currentTenant.settings,
                  loyaltyPointsPerCurrency: Math.max(0, Number(e.target.value) || 0),
                },
              })
            }
            className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
          />
        </label>
        <label className="inline-flex items-center gap-2">
          <span className="text-slate-500">قيمة استبدال النقطة ({currentTenant.settings.currency}):</span>
          <input
            type="number"
            min="0"
            step="0.005"
            value={valuePerPt}
            onChange={(e) =>
              updateTenantSettings({
                ...currentTenant,
                settings: {
                  ...currentTenant.settings,
                  loyaltyRedeemValuePerPoint: Math.max(0, Number(e.target.value) || 0),
                },
              })
            }
            className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
          />
        </label>
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث باسم العميل أو رقم الهاتف..."
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-9 pl-3 py-2"
        />
      </div>

      {/* Customers Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 text-right">العميل</th>
                <th className="py-2.5 px-3 text-center">الشريحة</th>
                <th className="py-2.5 px-3 text-left tabular-nums">إجمالي المشتريات</th>
                <th className="py-2.5 px-3 text-left tabular-nums">الذمة المستحقة</th>
                <th className="py-2.5 px-3 text-left tabular-nums">رصيد النقاط</th>
                <th className="py-2.5 px-3 text-left tabular-nums">قيمة الاستبدال</th>
                <th className="py-2.5 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {customerSummaries.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    لا يوجد عملاء مطابقون للبحث.
                  </td>
                </tr>
              ) : (
                customerSummaries.map((row) => {
                  const waUrl =
                    row.outstanding > 0 && row.customer.phone
                      ? buildOverdueWhatsAppUrl({
                          phone: row.customer.phone,
                          customerName: row.customer.name,
                          companyName: currentTenant.name,
                          balanceFormatted: formatMoney(row.outstanding),
                        })
                      : '';
                  return (
                    <tr key={row.customer.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3">
                        <div className="font-bold">{row.customer.name}</div>
                        <div className="text-[11px] text-slate-500">{row.customer.phone || '—'} · {row.invoiceCount} فاتورة</div>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded font-bold ${row.tier.badgeClass}`}>
                          {row.tier.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-left tabular-nums font-semibold">
                        {formatMoney(row.totalSpent)}
                      </td>
                      <td className={`py-2.5 px-3 text-left tabular-nums font-bold ${row.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {row.outstanding > 0 ? formatMoney(row.outstanding) : 'مسدد'}
                      </td>
                      <td className="py-2.5 px-3 text-left tabular-nums font-extrabold text-teal-700 dark:text-teal-400">
                        {row.pointsBalance}
                      </td>
                      <td className="py-2.5 px-3 text-left tabular-nums">
                        {formatMoney(row.redeemWorth)}
                      </td>
                      <td className="py-2.5 px-3 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAdjustingCustomerId(row.customer.id)}
                            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                          >
                            تعديل نقاط
                          </button>
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>تذكير واتساب</span>
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adjust Points Inline Modal */}
      {adjustingCustomerId && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAdjustingCustomerId(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-sm p-4 space-y-3 shadow-2xl">
            <h3 className="font-bold text-sm">
              تعديل نقاط العميل: {customers.find((c) => c.id === adjustingCustomerId)?.name}
            </h3>
            <input
              type="number"
              min="1"
              value={adjustPoints}
              onChange={(e) => setAdjustPoints(e.target.value)}
              placeholder="عدد النقاط"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
            />
            <input
              type="text"
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder="السبب (مثال: استبدال خصم أو مكافأة)"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleAdjust(1)}
                className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة</span>
              </button>
              <button
                type="button"
                onClick={() => handleAdjust(-1)}
                className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>استبدال / خصم</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
