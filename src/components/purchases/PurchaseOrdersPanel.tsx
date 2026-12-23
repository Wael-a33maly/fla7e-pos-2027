import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  PackageCheck,
  Plus,
  Trash2,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { PurchaseOrder, PurchaseOrderItem, PurchaseOrderStatus } from '../../types/pos';
import { getNextSequentialDocNumber } from '../../utils/businessAnalytics';
import {
  buildScopedStorageKey,
  readStorageJson,
  writeStorageJson,
} from '../../utils/storage';

const PO_STATUS_META: Record<PurchaseOrderStatus, { label: string; cls: string }> = {
  ordered: { label: 'مُرسل للمورد', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' },
  partially_received: { label: 'استلام جزئي', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  received: { label: 'مستلم بالكامل', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
  cancelled: { label: 'ملغى', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
};

export const PurchaseOrdersPanel: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    warehouses,
    suppliers,
    products,
    addPurchase,
    formatMoney,
    notifyToast,
  } = usePos();

  const storageKey = useMemo(
    () => buildScopedStorageKey('purchase_orders_v1', currentTenant.id),
    [currentTenant.id]
  );
  const [orders, setOrders] = useState<PurchaseOrder[]>(() =>
    readStorageJson<PurchaseOrder[]>(storageKey, [])
  );
  const [creating, setCreating] = useState(false);
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [receiveDraft, setReceiveDraft] = useState<Record<string, number>>({});

  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<Array<{ key: string; productId: string; variantId: string; qty: number; unitCost: number }>>([]);

  const decimals = currentTenant.settings.decimals ?? 3;
  const branchWhs = warehouses.filter((w) => w.branchId === currentBranch.id && w.active);
  const defaultWh = branchWhs.find((w) => w.isDefault) || branchWhs[0];

  const saveOrders = (next: PurchaseOrder[]) => {
    setOrders(next);
    writeStorageJson(storageKey, next);
  };

  const addRow = () => {
    const firstP = products.find((p) => p.active && p.variants.length > 0);
    if (!firstP) return;
    const v = firstP.variants[0];
    setRows((prev) => [
      ...prev,
      { key: `po_${Date.now()}_${prev.length}`, productId: firstP.id, variantId: v.id, qty: 10, unitCost: Number(v.cost || 0) },
    ]);
  };

  const handleCreatePo = (e: React.FormEvent) => {
    e.preventDefault();
    const sup = suppliers.find((s) => s.id === supplierId);
    if (!sup) {
      notifyToast('error', 'يرجى اختيار المورد.');
      return;
    }
    if (rows.length === 0) {
      notifyToast('error', 'أضف صنفاً واحداً على الأقل.');
      return;
    }
    const items: PurchaseOrderItem[] = rows.map((r) => {
      const p = products.find((x) => x.id === r.productId);
      const v = p?.variants.find((x) => x.id === r.variantId);
      return {
        productId: r.productId,
        variantId: r.variantId,
        productName: p?.name || 'صنف',
        variantName: v?.name || '',
        orderedQty: Math.max(1, Number(r.qty) || 1),
        receivedQty: 0,
        unitCost: Math.max(0, Number(r.unitCost) || 0),
      };
    });
    const totalAmount = Number(
      items.reduce((s, i) => s + i.orderedQty * i.unitCost, 0).toFixed(decimals)
    );
    const poNumber = getNextSequentialDocNumber('PO', orders.map((o) => o.poNumber));
    const nowIso = new Date().toISOString();
    const po: PurchaseOrder = {
      id: `po_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      warehouseId: defaultWh?.id,
      warehouseName: defaultWh?.name,
      poNumber,
      supplierId: sup.id,
      supplierName: sup.name,
      expectedDate: expectedDate || undefined,
      status: 'ordered',
      items,
      totalAmount,
      notes: notes.trim() || undefined,
      createdByUserName: currentUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    saveOrders([po, ...orders]);
    setCreating(false);
    setRows([]);
    setNotes('');
    notifyToast('success', `تم إنشاء أمر الشراء ${poNumber}.`);
  };

  const openReceive = (po: PurchaseOrder) => {
    const initial: Record<string, number> = {};
    po.items.forEach((it) => {
      const rem = Math.max(0, it.orderedQty - it.receivedQty);
      initial[`${it.productId}_${it.variantId}`] = rem;
    });
    setReceiveDraft(initial);
    setReceivingPoId(po.id);
  };

  const handleConfirmReceive = (po: PurchaseOrder) => {
    const grnItems = po.items
      .map((it) => {
        const key = `${it.productId}_${it.variantId}`;
        const rem = Math.max(0, it.orderedQty - it.receivedQty);
        const qtyNow = Math.min(rem, Math.max(0, Number(receiveDraft[key] || 0)));
        return { it, qtyNow };
      })
      .filter((x) => x.qtyNow > 0);

    if (grnItems.length === 0) {
      notifyToast('warning', 'أدخل كمية استلام أكبر من الصفر.');
      return;
    }

    const grnTotal = Number(
      grnItems.reduce((s, x) => s + x.qtyNow * x.it.unitCost, 0).toFixed(decimals)
    );
    const ok = addPurchase({
      branchId: po.branchId,
      warehouseId: po.warehouseId || defaultWh?.id,
      warehouseName: po.warehouseName || defaultWh?.name,
      supplierId: po.supplierId,
      supplierName: po.supplierName,
      referenceNo: `${po.poNumber}-GRN-${Date.now().toString().slice(-3)}`,
      type: 'purchase',
      totalAmount: grnTotal,
      paidAmount: 0,
      userName: currentUser.name,
      items: grnItems.map(({ it, qtyNow }) => ({
        productId: it.productId,
        variantId: it.variantId,
        productName: it.productName,
        variantName: it.variantName,
        qty: qtyNow,
        unitCost: it.unitCost,
        lineTotal: Number((qtyNow * it.unitCost).toFixed(decimals)),
      })),
    });

    if (!ok) return;

    const updatedItems = po.items.map((it) => {
      const match = grnItems.find((g) => g.it.productId === it.productId && g.it.variantId === it.variantId);
      return match ? { ...it, receivedQty: it.receivedQty + match.qtyNow } : it;
    });
    const allReceived = updatedItems.every((it) => it.receivedQty >= it.orderedQty);
    const nextOrders = orders.map((o) =>
      o.id === po.id
        ? {
            ...o,
            items: updatedItems,
            status: (allReceived ? 'received' : 'partially_received') as PurchaseOrderStatus,
            updatedAt: new Date().toISOString(),
          }
        : o
    );
    saveOrders(nextOrders);
    setReceivingPoId(null);
    notifyToast(
      'success',
      allReceived
        ? `تم الاستلام الكامل وتحويل ${po.poNumber} إلى فاتورة مشتريات.`
        : `تم تسجيل استلام جزئي (GRN) لأمر الشراء ${po.poNumber}.`
    );
  };

  const activeReceivingPo = orders.find((o) => o.id === receivingPoId) || null;

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
        <div>
          <h3 className="font-bold text-sm flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>دورة أوامر الشراء والاستلام المخزني (PO → GRN)</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            أصدر أمر شراء للمورد، ثم استلم الكميات جزئياً أو بالكامل مع توليد فاتورة المشتريات وتحديث المخزون تلقائياً.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v);
            if (!creating && rows.length === 0) addRow();
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{creating ? 'إغلاق' : 'أمر شراء جديد'}</span>
        </button>
      </div>

      {creating && (
        <form
          onSubmit={handleCreatePo}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block mb-1 text-slate-500">المورد *</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 text-slate-500">تاريخ الوصول المتوقع</label>
              <input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500">ملاحظات</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold">الأصناف المطلوبة</span>
              <button
                type="button"
                onClick={addRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة صنف</span>
              </button>
            </div>
            {rows.map((r) => {
              const p = products.find((x) => x.id === r.productId);
              return (
                <div key={r.key} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <select
                    value={r.productId}
                    onChange={(e) => {
                      const nextP = products.find((x) => x.id === e.target.value);
                      const nextV = nextP?.variants[0];
                      setRows((prev) =>
                        prev.map((x) =>
                          x.key === r.key
                            ? { ...x, productId: e.target.value, variantId: nextV?.id || '', unitCost: Number(nextV?.cost || 0) }
                            : x
                        )
                      );
                    }}
                    className="md:col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                  >
                    {products.filter((x) => x.active).map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </select>
                  <select
                    value={r.variantId}
                    onChange={(e) => {
                      const nextV = p?.variants.find((x) => x.id === e.target.value);
                      setRows((prev) =>
                        prev.map((x) =>
                          x.key === r.key ? { ...x, variantId: e.target.value, unitCost: Number(nextV?.cost || 0) } : x
                        )
                      );
                    }}
                    className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2"
                  >
                    {(p?.variants || []).map((v) => (
                      <option key={v.id} value={v.id}>{v.name || 'أساسي'}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={r.qty}
                    onChange={(e) => setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x)))}
                    className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 tabular-nums"
                    placeholder="الكمية"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={r.unitCost}
                    onChange={(e) => setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, unitCost: Math.max(0, Number(e.target.value) || 0) } : x)))}
                    className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 tabular-nums"
                    placeholder="التكلفة"
                  />
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                    className="md:col-span-1 p-2 text-slate-400 hover:text-rose-600 flex justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold">
              اعتماد أمر الشراء
            </button>
          </div>
        </form>
      )}

      {/* POs List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 text-right">رقم الأمر</th>
                <th className="py-2.5 px-3 text-right">المورد</th>
                <th className="py-2.5 px-3 text-center">التقدم</th>
                <th className="py-2.5 px-3 text-center">الحالة</th>
                <th className="py-2.5 px-3 text-left tabular-nums">القيمة</th>
                <th className="py-2.5 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    لا توجد أوامر شراء مسجّلة.
                  </td>
                </tr>
              ) : (
                orders.map((po) => {
                  const totalOrd = po.items.reduce((s, i) => s + i.orderedQty, 0);
                  const totalRec = po.items.reduce((s, i) => s + i.receivedQty, 0);
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">{po.poNumber}</td>
                      <td className="py-2.5 px-3 font-semibold">{po.supplierName}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums">
                        {totalRec} / {totalOrd}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded font-bold ${PO_STATUS_META[po.status].cls}`}>
                          {PO_STATUS_META[po.status].label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-left tabular-nums font-bold">{formatMoney(po.totalAmount)}</td>
                      <td className="py-2.5 px-3 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {po.status !== 'received' && po.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => openReceive(po)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              <PackageCheck className="w-3.5 h-3.5" />
                              <span>استلام (GRN)</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => saveOrders(orders.filter((x) => x.id !== po.id))}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

      {/* Receive (GRN) Modal */}
      {activeReceivingPo && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReceivingPoId(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-4 space-y-3 shadow-2xl">
            <h3 className="font-bold text-sm">استلام بضاعة (GRN) — {activeReceivingPo.poNumber}</h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
              {activeReceivingPo.items.map((it) => {
                const key = `${it.productId}_${it.variantId}`;
                const rem = Math.max(0, it.orderedQty - it.receivedQty);
                return (
                  <div key={key} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold">{it.productName} {it.variantName ? `— ${it.variantName}` : ''}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        مطلوب: {it.orderedQty} · مستلم سابقاً: {it.receivedQty} · متبقي: {rem}
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={rem}
                      value={receiveDraft[key] ?? 0}
                      onChange={(e) =>
                        setReceiveDraft((prev) => ({
                          ...prev,
                          [key]: Math.min(rem, Math.max(0, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReceivingPoId(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => handleConfirmReceive(activeReceivingPo)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>تأكيد الاستلام وتحديث المخزون</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
