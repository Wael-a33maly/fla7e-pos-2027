import React, { useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Hash,
  Layers,
  Plus,
  ScanLine,
  Trash2,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import {
  ProductBatch,
  SerialNumberRecord,
  SerialStatus,
  StocktakeLine,
} from '../../types/pos';
import { getNextSequentialDocNumber } from '../../utils/businessAnalytics';
import { getVariantWarehouseStock } from '../../utils/warehouseHelpers';
import { CameraBarcodeModal } from '../CameraBarcodeModal';

export type InventoryProMode = 'stocktake' | 'batches' | 'serials';

export const InventoryProPanel: React.FC<{ mode: InventoryProMode }> = ({ mode }) => {
  const {
    currentTenant,
    currentBranch,
    warehouses,
    products,
    productBatches: batches,
    serialRecords: serials,
    saveProductBatches: saveBatches,
    saveSerialRecords: saveSerials,
    addWarehouseInvoice,
    formatMoney,
    notifyToast,
  } = usePos();

  const branchWhs = warehouses.filter((w) => w.branchId === currentBranch.id && w.active);
  const defaultWh = branchWhs.find((w) => w.isDefault) || branchWhs[0];
  const [selectedWhId, setSelectedWhId] = useState<string>(defaultWh?.id || '');
  const activeWh = branchWhs.find((w) => w.id === selectedWhId) || defaultWh;

  const branchScopedProducts = useMemo(
    () =>
      products.filter(
        (p) => p.active && (p.branchIds.length === 0 || p.branchIds.includes(currentBranch.id))
      ),
    [currentBranch.id, products]
  );

  // ==========================================
  // 1. STOCKTAKE STATE (الجرد الفعلي)
  // ==========================================
  const [scanInput, setScanInput] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [stocktakeLines, setStocktakeLines] = useState<StocktakeLine[]>([]);

  const handleScanCode = (code: string) => {
    const q = code.trim().toLowerCase();
    if (!q) return;
    let foundProduct: (typeof products)[number] | undefined;
    let foundVariant: (typeof products)[number]['variants'][number] | undefined;

    for (const p of branchScopedProducts) {
      if (
        activeWh &&
        Array.isArray(p.warehouseIds) &&
        p.warehouseIds.length > 0 &&
        !p.warehouseIds.includes(activeWh.id) &&
        !p.variants.some((vr) => Math.abs(Number(vr.stockByWarehouse?.[activeWh.id] ?? 0)) > 0.0005)
      ) {
        continue;
      }
      for (const v of p.variants || []) {
        if (
          (v.barcode || '').toLowerCase() === q ||
          (v.sku || '').toLowerCase() === q
        ) {
          foundProduct = p;
          foundVariant = v;
          break;
        }
      }
      if (foundVariant) break;
    }

    if (!foundProduct || !foundVariant) {
      notifyToast('warning', `لم يتم العثور على صنف بالباركود "${code}" في ${activeWh?.name || currentBranch.name}`);
      return;
    }

    const expected = getVariantWarehouseStock(
      foundVariant,
      activeWh?.id,
      currentBranch.id,
      warehouses
    );
    setStocktakeLines((prev) => {
      const idx = prev.findIndex((l) => l.variantId === foundVariant!.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], countedQty: next[idx].countedQty + 1 };
        return next;
      }
      return [
        {
          productId: foundProduct!.id,
          variantId: foundVariant!.id,
          productName: foundProduct!.name,
          variantName: foundVariant!.name || '',
          barcode: foundVariant!.barcode,
          sku: foundVariant!.sku,
          expectedQty: expected,
          countedQty: 1,
          unitCost: Number(foundVariant!.cost || 0),
        },
        ...prev,
      ];
    });
    setScanInput('');
  };

  const handlePostStocktakeVariance = () => {
    const diffs = stocktakeLines.filter((l) => l.countedQty !== l.expectedQty);
    if (diffs.length === 0) {
      notifyToast('info', 'لا توجد فروقات جرد لترحيلها.');
      return;
    }
    const items = diffs.map((l) => {
      const delta = l.countedQty - l.expectedQty;
      return {
        productId: l.productId,
        variantId: l.variantId,
        productName: l.productName,
        variantName: l.variantName,
        barcode: l.barcode,
        sku: l.sku,
        previousQty: l.expectedQty,
        qty: delta,
        newQty: l.countedQty,
        unitCost: l.unitCost,
        lineTotal: Number((delta * l.unitCost).toFixed(currentTenant.settings.decimals)),
        reason: 'فرق جرد فعلي',
      };
    });
    const totalImpact = Number(
      items.reduce((s, i) => s + i.lineTotal, 0).toFixed(currentTenant.settings.decimals)
    );
    const created = addWarehouseInvoice({
      branchId: currentBranch.id,
      warehouseId: activeWh?.id,
      warehouseName: activeWh?.name,
      referenceNo: getNextSequentialDocNumber('STK', []),
      type: 'stock_adjustment',
      notes: `تسوية جرد فعلي — ${activeWh?.name || currentBranch.name} (${diffs.length} صنف)`,
      totalCostImpact: totalImpact,
      items,
    });
    if (created) {
      setStocktakeLines([]);
      notifyToast('success', `تم ترحيل فروقات الجرد الفعلي (${created.referenceNo}) في ${activeWh?.name || currentBranch.name}.`);
    }
  };

  // ==========================================
  // 2. BATCHES & EXPIRY STATE
  // ==========================================
  const [bProductId, setBProductId] = useState(branchScopedProducts[0]?.id || products[0]?.id || '');
  const [bNumber, setBNumber] = useState('');
  const [bExpiry, setBExpiry] = useState('');
  const [bQty, setBQty] = useState('10');

  const handleAddBatch = (e: React.FormEvent) => {
    e.preventDefault();
    const p = branchScopedProducts.find((x) => x.id === bProductId) || products.find((x) => x.id === bProductId);
    const v = p?.variants[0];
    if (!p || !v || !bNumber.trim() || !bExpiry) return;
    const rec: ProductBatch = {
      id: `bat_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      warehouseId: activeWh?.id,
      productId: p.id,
      variantId: v.id,
      productName: p.name,
      variantName: v.name || '',
      batchNumber: bNumber.trim(),
      expiryDate: bExpiry,
      qty: Math.max(0, Number(bQty) || 0),
      createdAt: new Date().toISOString(),
    };
    saveBatches([rec, ...batches]);
    setBNumber('');
    notifyToast('success', `تم تسجيل التشغيلة ${rec.batchNumber} (${activeWh?.name || currentBranch.name}).`);
  };

  // ==========================================
  // 3. SERIAL / IMEI STATE
  // ==========================================
  const [sProductId, setSProductId] = useState(branchScopedProducts[0]?.id || products[0]?.id || '');
  const [sValue, setSValue] = useState('');
  const [sWarranty, setSWarranty] = useState('');
  const [sSearch, setSSearch] = useState('');

  const handleAddSerial = (e: React.FormEvent) => {
    e.preventDefault();
    const p = branchScopedProducts.find((x) => x.id === sProductId) || products.find((x) => x.id === sProductId);
    const v = p?.variants[0];
    if (!p || !v || !sValue.trim()) return;
    if (serials.some((s) => s.serialNumber.toLowerCase() === sValue.trim().toLowerCase())) {
      notifyToast('warning', 'الرقم التسلسلي مسجّل مسبقاً.');
      return;
    }
    const rec: SerialNumberRecord = {
      id: `ser_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      productId: p.id,
      variantId: v.id,
      productName: p.name,
      variantName: v.name || '',
      serialNumber: sValue.trim(),
      status: 'in_stock',
      warrantyUntil: sWarranty || undefined,
      createdAt: new Date().toISOString(),
    };
    saveSerials([rec, ...serials]);
    setSValue('');
    notifyToast('success', `تم تسجيل الرقم التسلسلي ${rec.serialNumber}.`);
  };

  if (mode === 'stocktake') {
    return (
      <div className="space-y-4 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <ScanLine className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span>جلسة الجرد الفعلي بالباركود أو الكاميرا ({currentBranch.name})</span>
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {branchWhs.length > 0 && (
                <select
                  value={activeWh?.id || ''}
                  onChange={(e) => {
                    setSelectedWhId(e.target.value);
                    setStocktakeLines([]);
                  }}
                  aria-label="المخزن المستهدف للجرد"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
                >
                  {branchWhs.map((w) => (
                    <option key={w.id} value={w.id}>
                      المخزن: {w.name}
                    </option>
                  ))}
                </select>
              )}
              {stocktakeLines.length > 0 && (
                <button
                  type="button"
                  onClick={handlePostStocktakeVariance}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>ترحيل فروقات الجرد</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleScanCode(scanInput);
                }
              }}
              placeholder="امسح الباركود أو أدخل رمز SKU واضغط Enter..."
              className="flex-1 min-w-[220px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
            <button
              type="button"
              onClick={() => handleScanCode(scanInput)}
              className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
            >
              إضافة للجرد
            </button>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-semibold"
            >
              <Camera className="w-4 h-4" />
              <span>مسح بالكاميرا</span>
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 text-right">الصنف</th>
                <th className="py-2.5 px-3 text-center tabular-nums">المسجّل بالنظام</th>
                <th className="py-2.5 px-3 text-center tabular-nums">الفعلي الممسوح</th>
                <th className="py-2.5 px-3 text-center tabular-nums">الفرق</th>
                <th className="py-2.5 px-3 text-left tabular-nums">الأثر المالي</th>
                <th className="py-2.5 px-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {stocktakeLines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    ابدأ بمسح أول صنف بالباركود أو الكاميرا لمقارنة الكمية الفعلية بالنظام.
                  </td>
                </tr>
              ) : (
                stocktakeLines.map((l) => {
                  const diff = l.countedQty - l.expectedQty;
                  return (
                    <tr key={l.variantId}>
                      <td className="py-2 px-3 font-semibold">
                        {l.productName} {l.variantName ? `— ${l.variantName}` : ''}
                      </td>
                      <td className="py-2 px-3 text-center tabular-nums">{l.expectedQty}</td>
                      <td className="py-2 px-3 text-center">
                        <input
                          type="number"
                          min="0"
                          value={l.countedQty}
                          onChange={(e) =>
                            setStocktakeLines((prev) =>
                              prev.map((x) =>
                                x.variantId === l.variantId
                                  ? { ...x, countedQty: Math.max(0, Number(e.target.value) || 0) }
                                  : x
                              )
                            )
                          }
                          className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center font-bold tabular-nums"
                        />
                      </td>
                      <td className={`py-2 px-3 text-center tabular-nums font-bold ${diff === 0 ? 'text-emerald-600' : diff > 0 ? 'text-sky-600' : 'text-rose-600'}`}>
                        {diff > 0 ? `+${diff}` : diff}
                      </td>
                      <td className="py-2 px-3 text-left tabular-nums font-semibold">
                        {formatMoney(diff * l.unitCost)}
                      </td>
                      <td className="py-2 px-3 text-left">
                        <button
                          type="button"
                          onClick={() => setStocktakeLines((prev) => prev.filter((x) => x.variantId !== l.variantId))}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {cameraOpen && (
          <CameraBarcodeModal
            onClose={() => setCameraOpen(false)}
            onScan={(code) => {
              handleScanCode(code);
              setCameraOpen(false);
              return true;
            }}
          />
        )}
      </div>
    );
  }

  if (mode === 'batches') {
    const todayMs = Date.now();
    return (
      <div className="space-y-4 text-xs">
        <form
          onSubmit={handleAddBatch}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block mb-1 text-slate-500">الصنف</label>
            <select
              value={bProductId}
              onChange={(e) => setBProductId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
            >
              {branchScopedProducts.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block mb-1 text-slate-500">رقم التشغيلة / الباتش *</label>
            <input
              type="text"
              required
              value={bNumber}
              onChange={(e) => setBNumber(e.target.value)}
              placeholder="LOT-2026-01"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
            />
          </div>
          <div>
            <label className="block mb-1 text-slate-500">تاريخ الانتهاء *</label>
            <input
              type="date"
              required
              value={bExpiry}
              onChange={(e) => setBExpiry(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 tabular-nums"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="number"
              min="0"
              value={bQty}
              onChange={(e) => setBQty(e.target.value)}
              className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 tabular-nums"
              placeholder="الكمية"
            />
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>حفظ</span>
            </button>
          </div>
        </form>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 text-right">
                  <span className="inline-flex items-center gap-1"><Layers className="w-3.5 h-3.5" /> الصنف</span>
                </th>
                <th className="py-2.5 px-3 text-right">رقم التشغيلة</th>
                <th className="py-2.5 px-3 text-right">تاريخ الانتهاء</th>
                <th className="py-2.5 px-3 text-center">الحالة</th>
                <th className="py-2.5 px-3 text-left tabular-nums">الكمية</th>
                <th className="py-2.5 px-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    لا توجد تشغيلات أو تواريخ صلاحية مسجّلة.
                  </td>
                </tr>
              ) : (
                batches
                  .slice()
                  .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))
                  .map((b) => {
                    const daysLeft = Math.ceil((new Date(`${b.expiryDate}T23:59:59`).getTime() - todayMs) / 86_400_000);
                    const badge =
                      daysLeft < 0
                        ? { label: 'منتهي الصلاحية', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' }
                        : daysLeft <= 30
                        ? { label: `ينتهي خلال ${daysLeft}ي`, cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300' }
                        : daysLeft <= 90
                        ? { label: `متبقي ${daysLeft}ي`, cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' }
                        : { label: `سليم (${daysLeft}ي)`, cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' };
                    return (
                      <tr key={b.id}>
                        <td className="py-2 px-3 font-semibold">{b.productName}</td>
                        <td className="py-2 px-3 font-mono">{b.batchNumber}</td>
                        <td className="py-2 px-3 tabular-nums">{b.expiryDate}</td>
                        <td className="py-2 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded font-bold ${badge.cls}`}>{badge.label}</span>
                        </td>
                        <td className="py-2 px-3 text-left tabular-nums font-bold">{b.qty}</td>
                        <td className="py-2 px-3 text-left">
                          <button type="button" onClick={() => saveBatches(batches.filter((x) => x.id !== b.id))} className="text-slate-400 hover:text-rose-600">
                            <Trash2 className="w-3.5 h-3.5" />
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
    );
  }

  // mode === 'serials'
  const statusOptions: Array<{ value: SerialStatus; label: string }> = [
    { value: 'in_stock', label: 'متاح بالمخزون' },
    { value: 'sold', label: 'مباع' },
    { value: 'returned', label: 'مرتجع' },
    { value: 'warranty', label: 'بالضمان / الصيانة' },
  ];
  const filteredSerials = serials.filter(
    (s) =>
      !sSearch.trim() ||
      s.serialNumber.toLowerCase().includes(sSearch.trim().toLowerCase()) ||
      s.productName.toLowerCase().includes(sSearch.trim().toLowerCase())
  );

  return (
    <div className="space-y-4 text-xs">
      <form
        onSubmit={handleAddSerial}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
      >
        <div>
          <label className="block mb-1 text-slate-500">الصنف</label>
          <select
            value={sProductId}
            onChange={(e) => setSProductId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
          >
            {branchScopedProducts.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block mb-1 text-slate-500">الرقم التسلسلي / IMEI *</label>
          <input
            type="text"
            required
            value={sValue}
            onChange={(e) => setSValue(e.target.value)}
            placeholder="SN-000123456"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
          />
        </div>
        <div>
          <label className="block mb-1 text-slate-500">الضمان حتى (اختياري)</label>
          <input
            type="date"
            value={sWarranty}
            onChange={(e) => setSWarranty(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 tabular-nums"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
        >
          <Hash className="w-3.5 h-3.5" />
          <span>تسجيل الرقم</span>
        </button>
      </form>

      <input
        type="text"
        value={sSearch}
        onChange={(e) => setSSearch(e.target.value)}
        placeholder="ابحث بالرقم التسلسلي / IMEI أو اسم المنتج..."
        className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
      />

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
            <tr>
              <th className="py-2.5 px-3 text-right">الرقم التسلسلي</th>
              <th className="py-2.5 px-3 text-right">الصنف</th>
              <th className="py-2.5 px-3 text-right">الضمان حتى</th>
              <th className="py-2.5 px-3 text-center">الحالة</th>
              <th className="py-2.5 px-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredSerials.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">
                  لا توجد أرقام تسلسلية مسجّلة.
                </td>
              </tr>
            ) : (
              filteredSerials.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 px-3 font-mono font-bold">{s.serialNumber}</td>
                  <td className="py-2 px-3 font-semibold">{s.productName}</td>
                  <td className="py-2 px-3 tabular-nums">{s.warrantyUntil || '—'}</td>
                  <td className="py-2 px-3 text-center">
                    <select
                      value={s.status}
                      onChange={(e) =>
                        saveSerials(
                          serials.map((x) =>
                            x.id === s.id ? { ...x, status: e.target.value as SerialStatus } : x
                          )
                        )
                      }
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-semibold"
                    >
                      {statusOptions.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3 text-left">
                    <button type="button" onClick={() => saveSerials(serials.filter((x) => x.id !== s.id))} className="text-slate-400 hover:text-rose-600">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
