import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  PackageCheck,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { PurchaseOrder, PurchaseOrderItem, PurchaseOrderStatus } from '../../types/pos';
import { getNextSequentialDocNumber } from '../../utils/businessAnalytics';
import { getVariantWarehouseStock, resolveDefaultWarehouseForBranch } from '../../utils/warehouseHelpers';
import { CameraBarcodeModal } from '../CameraBarcodeModal';
import { ProductScanInput, ProductScanOption } from '../ui/ProductScanInput';
import { SearchableOption, SearchablePicker } from '../ui/SearchablePicker';

const getTodayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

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
    purchaseOrders: orders,
    savePurchaseOrders: saveOrders,
    addPurchase,
    formatMoney,
    notifyToast,
  } = usePos();

  const [creating, setCreating] = useState(false);
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [receiveDraft, setReceiveDraft] = useState<Record<string, number>>({});
  const [cameraOpen, setCameraOpen] = useState(false);

  const branchWhs = warehouses.filter((w) => w.branchId === currentBranch.id && w.active);
  const defaultWh = resolveDefaultWarehouseForBranch(warehouses, currentBranch.id) || branchWhs[0];

  const [poNumberInput, setPoNumberInput] = useState('');
  const [orderDate, setOrderDate] = useState(() => getTodayIso());
  const [warehouseId, setWarehouseId] = useState(defaultWh?.id || '');
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<Array<{ key: string; productId: string; variantId: string; qty: number; unitCost: number }>>([]);

  const decimals = currentTenant.settings.decimals ?? 3;
  const effectiveWhId = branchWhs.some((w) => w.id === warehouseId) ? warehouseId : defaultWh?.id || '';

  const supplierOptions = useMemo<SearchableOption[]>(
    () =>
      suppliers.map((s) => ({
        value: s.id,
        label: s.name,
        sublabel: [s.phone ? `هاتف: ${s.phone}` : '', s.taxNumber ? `ضريبي: ${s.taxNumber}` : '']
          .filter(Boolean)
          .join(' · ') || undefined,
        keywords: `${s.name} ${s.phone || ''} ${s.taxNumber || ''}`,
      })),
    [suppliers]
  );

  const branchCatalog = useMemo(() => {
    const out: Array<{
      productId: string;
      variantId: string;
      productName: string;
      variantName: string;
      barcode: string;
      sku: string;
      pluCode: string;
      unitCost: number;
      stock: number;
    }> = [];
    for (const p of products) {
      if (!p.active) continue;
      if (p.branchIds?.length && !p.branchIds.includes(currentBranch.id)) continue;
      for (const v of p.variants) {
        out.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          barcode: v.barcode || '',
          sku: v.sku || '',
          pluCode: v.pluCode || '',
          unitCost: Number(v.cost || 0),
          stock: getVariantWarehouseStock(v, effectiveWhId, currentBranch.id, warehouses),
        });
      }
    }
    return out;
  }, [currentBranch.id, effectiveWhId, products, warehouses]);

  const scanOptions = useMemo<ProductScanOption[]>(
    () =>
      branchCatalog.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        productName: it.productName,
        variantName: it.variantName,
        barcode: it.barcode,
        sku: it.sku,
        pluCode: it.pluCode,
        priceLabel: formatMoney(it.unitCost),
        stockLabel: `رصيد: ${it.stock}`,
      })),
    [branchCatalog, formatMoney]
  );

  const addOrIncrementVariant = (productId: string, variantId: string, unitCost: number) => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.productId === productId && r.variantId === variantId);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, qty: r.qty + 1 } : r));
      }
      return [
        ...prev,
        {
          key: `po_${Date.now()}_${prev.length}`,
          productId,
          variantId,
          qty: 1,
          unitCost,
        },
      ];
    });
  };

  const handleCameraScan = (code: string): boolean => {
    const clean = code.trim().toLowerCase();
    const matched = branchCatalog.find(
      (it) =>
        it.barcode.toLowerCase() === clean ||
        it.sku.toLowerCase() === clean ||
        it.pluCode.toLowerCase() === clean
    );
    if (!matched) {
      notifyToast('warning', `لم يتم العثور على صنف بالباركود "${code}".`);
      return false;
    }
    addOrIncrementVariant(matched.productId, matched.variantId, matched.unitCost);
    notifyToast('success', `تمت إضافة: ${matched.productName}`);
    return true;
  };

  const poDraftTotal = useMemo(
    () => Number(rows.reduce((s, r) => s + r.qty * r.unitCost, 0).toFixed(decimals)),
    [decimals, rows]
  );

  const handleGenerateLowStockDraft = () => {
    const lowRows: Array<{ key: string; productId: string; variantId: string; qty: number; unitCost: number }> = [];
    for (const p of products) {
      if (!p.active) continue;
      if (p.branchIds && p.branchIds.length > 0 && !p.branchIds.includes(currentBranch.id)) continue;
      for (const v of p.variants) {
        const stock = getVariantWarehouseStock(v, effectiveWhId, currentBranch.id, warehouses);
        const threshold = Math.max(1, Number(v.lowStockThreshold || currentTenant.settings.lowStockDefaultThreshold || 5));
        if (stock <= threshold) {
          const targetStock = Math.max(threshold * 2, threshold + 5);
          const suggestedQty = Math.max(1, Math.ceil(targetStock - Math.max(0, stock)));
          lowRows.push({
            key: `po_low_${p.id}_${v.id}_${Date.now()}`,
            productId: p.id,
            variantId: v.id,
            qty: suggestedQty,
            unitCost: Number(v.cost || 0),
          });
        }
      }
    }
    if (lowRows.length === 0) {
      notifyToast('info', 'جميع أصناف الفرع فوق حد التنبيه حالياً — لا توجد نواقص لطلبها.');
      return;
    }
    setRows(lowRows.slice(0, 40));
    setNotes(`طلب تعويض نواقص المخزون تلقائياً — ${currentBranch.name}`);
    if (!poNumberInput) {
      setPoNumberInput(getNextSequentialDocNumber('PO', orders.map((o) => o.poNumber)));
    }
    setCreating(true);
    notifyToast('success', `تم توليد مسودة طلب شراء تضم ${Math.min(40, lowRows.length)} صنفاً من النواقص.`);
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
    const resolvedWh = warehouses.find((w) => w.id === effectiveWhId) || defaultWh;
    const poNumber = poNumberInput.trim() || getNextSequentialDocNumber('PO', orders.map((o) => o.poNumber));
    const nowIso = new Date().toISOString();
    const po: PurchaseOrder = {
      id: `po_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      warehouseId: resolvedWh?.id,
      warehouseName: resolvedWh?.name,
      poNumber,
      orderDate: orderDate || getTodayIso(),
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
    setPoNumberInput('');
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
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleGenerateLowStockDraft}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 font-bold"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>توليد مسودة للنواقص</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !creating;
              setCreating(next);
              if (next && !poNumberInput) {
                setPoNumberInput(getNextSequentialDocNumber('PO', orders.map((o) => o.poNumber)));
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{creating ? 'إغلاق' : 'أمر شراء جديد'}</span>
          </button>
        </div>
      </div>

      {creating && (
        <form
          onSubmit={handleCreatePo}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-2">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم الأمر *</label>
              <input
                type="text"
                value={poNumberInput}
                onChange={(e) => setPoNumberInput(e.target.value)}
                placeholder="تلقائي"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular font-semibold"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">تاريخ الأمر *</label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الوصول المتوقع</label>
              <input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">المخزن المستهدف للاستلام *</label>
              <select
                value={effectiveWhId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {branchWhs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {currentBranch.name} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-3">
              <SearchablePicker
                label="المورد *"
                options={supplierOptions}
                value={supplierId}
                onChange={setSupplierId}
                placeholder="اختر المورد..."
                searchPlaceholder="الاسم / الهاتف / الضريبي..."
                clearable={false}
              />
            </div>
            <div className="lg:col-span-12">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">ملاحظات أمر الشراء</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="شروط الشحن أو التوريد (اختياري)..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm">الأصناف المطلوبة ({rows.length})</span>
                {rows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRows([])}
                    className="text-xs text-rose-600 hover:underline"
                  >
                    تفريغ
                  </button>
                )}
              </div>
              <div className="flex-1 min-w-[260px] max-w-xl">
                <ProductScanInput
                  options={scanOptions}
                  onSelect={(opt) => {
                    const found = branchCatalog.find(
                      (x) => x.productId === opt.productId && x.variantId === opt.variantId
                    );
                    if (found) addOrIncrementVariant(found.productId, found.variantId, found.unitCost);
                  }}
                  onNotFound={(q) =>
                    notifyToast('warning', `لم يتم العثور على صنف مطابق لـ "${q}".`)
                  }
                  onOpenCamera={() => setCameraOpen(true)}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">الصنف والتباين</th>
                    <th className="py-2.5 px-3 text-center">الرصيد الحالي</th>
                    <th className="py-2.5 px-3 w-28">الكمية المطلوبة</th>
                    <th className="py-2.5 px-3 w-32">تكلفة الوحدة</th>
                    <th className="py-2.5 px-3">الإجمالي</th>
                    <th className="py-2.5 px-3 text-left">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        امسح الباركود أو ابحث من الحقل أعلاه لإضافة الأصناف إلى أمر الشراء.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => {
                      const cat = branchCatalog.find(
                        (x) => x.productId === r.productId && x.variantId === r.variantId
                      );
                      const lineTotal = Number((r.qty * r.unitCost).toFixed(decimals));
                      return (
                        <tr key={r.key}>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {cat?.productName || 'صنف'}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              {cat?.variantName}
                              {cat?.barcode ? ` · ${cat.barcode}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums font-semibold text-slate-600 dark:text-slate-300">
                            {cat ? cat.stock : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={r.qty}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((x) =>
                                    x.key === r.key
                                      ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) }
                                      : x
                                  )
                                )
                              }
                              className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={r.unitCost}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((x) =>
                                    x.key === r.key
                                      ? { ...x, unitCost: Math.max(0, Number(e.target.value) || 0) }
                                      : x
                                  )
                                )
                              }
                              className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                            />
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                            {formatMoney(lineTotal)}
                          </td>
                          <td className="py-2.5 px-3 text-left">
                            <button
                              type="button"
                              onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                              className="text-slate-400 hover:text-rose-600 p-1"
                              title="حذف"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-slate-600 dark:text-slate-300">
              إجمالي قيمة أمر الشراء:{' '}
              <strong className="text-base font-extrabold tabular-nums text-teal-700 dark:text-teal-400">
                {formatMoney(poDraftTotal)}
              </strong>
            </div>
            <button
              type="submit"
              className="px-6 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold"
            >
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
      {cameraOpen && (
        <CameraBarcodeModal
          onClose={() => setCameraOpen(false)}
          onScan={handleCameraScan}
        />
      )}
    </div>
  );
};
