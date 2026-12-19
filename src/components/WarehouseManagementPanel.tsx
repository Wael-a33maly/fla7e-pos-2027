import React, { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Edit3,
  MapPin,
  Phone,
  Plus,
  Printer,
  Search,
  Star,
  Store,
  Trash2,
  UserCheck,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { Branch, Warehouse, WarehouseType } from '../types/pos';
import {
  WAREHOUSE_TYPE_META,
  getVariantWarehouseStock,
  roundQty,
} from '../utils/warehouseHelpers';

interface WarehouseManagementPanelProps {
  mode: 'warehouses' | 'branches';
  onOpenWarehouseStock?: (branchId: string, warehouseId?: string) => void;
}

const WAREHOUSE_TYPES: WarehouseType[] = ['main', 'pos', 'sub', 'transit'];

export const WarehouseManagementPanel: React.FC<WarehouseManagementPanelProps> = ({
  mode,
  onOpenWarehouseStock,
}) => {
  const {
    currentTenant,
    branches,
    currentBranch,
    warehouses,
    products,
    shifts,
    warehouseInvoices,
    isSuperAdmin,
    can,
    formatMoney,
    upsertWarehouse,
    deleteWarehouse,
    upsertBranch,
    deleteBranch,
    notifyToast,
  } = usePos();

  const canManageWarehouse = can('warehouse.manage') || can('settings.manage');

  // Common UI state
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>(isSuperAdmin ? 'all' : currentBranch.id);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Warehouse form modal
  const [whModalOpen, setWhModalOpen] = useState(false);
  const [editingWh, setEditingWh] = useState<Warehouse | null>(null);
  const [whBranchId, setWhBranchId] = useState(currentBranch.id);
  const [whCode, setWhCode] = useState('');
  const [whName, setWhName] = useState('');
  const [whNameEn, setWhNameEn] = useState('');
  const [whType, setWhType] = useState<WarehouseType>('sub');
  const [whIsDefault, setWhIsDefault] = useState(false);
  const [whKeeper, setWhKeeper] = useState('');
  const [whPhone, setWhPhone] = useState('');
  const [whAddress, setWhAddress] = useState('');
  const [whActive, setWhActive] = useState(true);

  // Branch form modal
  const [brModalOpen, setBrModalOpen] = useState(false);
  const [editingBr, setEditingBr] = useState<Branch | null>(null);
  const [brName, setBrName] = useState('');
  const [brCode, setBrCode] = useState('');
  const [brPhone, setBrPhone] = useState('');
  const [brAddress, setBrAddress] = useState('');
  const [brPrinterIp, setBrPrinterIp] = useState('');
  const [brActive, setBrActive] = useState(true);

  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;

  const warehouseMetrics = useMemo(() => {
    const map: Record<
      string,
      {
        units: number;
        costValue: number;
        retailValue: number;
        productCount: number;
        lowStockCount: number;
        voucherCount: number;
      }
    > = {};

    warehouses.forEach((wh) => {
      let units = 0;
      let costValue = 0;
      let retailValue = 0;
      let productCount = 0;
      let lowStockCount = 0;

      products.forEach((p) => {
        const assigned = Array.isArray(p.warehouseIds)
          ? p.warehouseIds.includes(wh.id)
          : p.branchIds.includes(wh.branchId);
        let hasVariantInWh = false;
        p.variants.forEach((v) => {
          const qty = getVariantWarehouseStock(v, wh.id, wh.branchId, warehouses);
          if (assigned || Math.abs(qty) > 0.0001) {
            hasVariantInWh = true;
            units += qty;
            costValue += qty * v.cost;
            retailValue += qty * v.price;
            if (qty <= v.lowStockThreshold) lowStockCount += 1;
          }
        });
        if (hasVariantInWh) productCount += 1;
      });

      const voucherCount = warehouseInvoices.filter(
        (vi) => vi.warehouseId === wh.id || vi.targetWarehouseId === wh.id
      ).length;

      map[wh.id] = {
        units: roundQty(units),
        costValue,
        retailValue,
        productCount,
        lowStockCount,
        voucherCount,
      };
    });

    return map;
  }, [products, warehouseInvoices, warehouses]);

  const filteredWarehouses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return warehouses
      .filter((w) => effectiveBranchFilter === 'all' || w.branchId === effectiveBranchFilter)
      .filter((w) => {
        if (!q) return true;
        const br = branches.find((b) => b.id === w.branchId);
        return (
          w.name.toLowerCase().includes(q) ||
          (w.nameEn || '').toLowerCase().includes(q) ||
          w.code.toLowerCase().includes(q) ||
          (w.keeperName || '').toLowerCase().includes(q) ||
          (br?.name || '').toLowerCase().includes(q)
        );
      });
  }, [branches, effectiveBranchFilter, search, warehouses]);

  const warehouseSummary = useMemo(() => {
    const scoped = filteredWarehouses;
    return {
      total: scoped.length,
      active: scoped.filter((w) => w.active).length,
      units: roundQty(scoped.reduce((s, w) => s + (warehouseMetrics[w.id]?.units || 0), 0)),
      costValue: scoped.reduce((s, w) => s + (warehouseMetrics[w.id]?.costValue || 0), 0),
      retailValue: scoped.reduce((s, w) => s + (warehouseMetrics[w.id]?.retailValue || 0), 0),
    };
  }, [filteredWarehouses, warehouseMetrics]);

  const filteredBranches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branches
      .filter((b) => (isSuperAdmin ? true : b.id === currentBranch.id))
      .filter((b) => {
        if (!q) return true;
        return (
          b.name.toLowerCase().includes(q) ||
          b.code.toLowerCase().includes(q) ||
          (b.phone || '').toLowerCase().includes(q) ||
          (b.address || '').toLowerCase().includes(q)
        );
      });
  }, [branches, currentBranch.id, isSuperAdmin, search]);

  const branchSummary = useMemo(() => {
    const totalWarehouses = filteredBranches.reduce(
      (s, b) => s + warehouses.filter((w) => w.branchId === b.id).length,
      0
    );
    const openShifts = shifts.filter(
      (sh) => sh.status === 'open' && filteredBranches.some((b) => b.id === sh.branchId)
    ).length;
    return {
      total: filteredBranches.length,
      active: filteredBranches.filter((b) => b.active).length,
      totalWarehouses,
      totalProducts: products.length,
      openShifts,
    };
  }, [filteredBranches, products.length, shifts, warehouses]);

  // Open Warehouse Modal
  const openCreateWarehouse = () => {
    const defaultBrId = effectiveBranchFilter !== 'all' ? effectiveBranchFilter : currentBranch.id;
    const br = branches.find((b) => b.id === defaultBrId) || currentBranch;
    const countInBr = warehouses.filter((w) => w.branchId === br.id).length;
    setEditingWh(null);
    setWhBranchId(br.id);
    setWhCode(`WH-${(br.code || 'BR').toUpperCase()}-${String(countInBr + 1).padStart(2, '0')}`);
    setWhName('');
    setWhNameEn('');
    setWhType(countInBr === 0 ? 'main' : 'sub');
    setWhIsDefault(countInBr === 0);
    setWhKeeper('');
    setWhPhone(br.phone || '');
    setWhAddress(br.address || '');
    setWhActive(true);
    setWhModalOpen(true);
  };

  const openEditWarehouse = (w: Warehouse) => {
    setEditingWh(w);
    setWhBranchId(w.branchId);
    setWhCode(w.code);
    setWhName(w.name);
    setWhNameEn(w.nameEn || '');
    setWhType(w.type);
    setWhIsDefault(w.isDefault);
    setWhKeeper(w.keeperName || '');
    setWhPhone(w.phone || '');
    setWhAddress(w.address || '');
    setWhActive(w.active);
    setWhModalOpen(true);
  };

  const handleSaveWarehouse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageWarehouse) {
      notifyToast('error', 'ليس لديك صلاحية لإدارة المخازن.');
      return;
    }
    const cleanName = whName.trim();
    const cleanCode = whCode.trim().toUpperCase();
    if (!cleanName || !cleanCode) {
      notifyToast('warning', 'يرجى إدخال اسم المخزن ورمزه.');
      return;
    }
    const targetBranch = branches.find((b) => b.id === whBranchId);
    if (!targetBranch) {
      notifyToast('error', 'الفرع المختار غير موجود.');
      return;
    }
    const duplicateCode = warehouses.some(
      (w) => w.code.toUpperCase() === cleanCode && w.id !== editingWh?.id
    );
    if (duplicateCode) {
      notifyToast('warning', `رمز المخزن "${cleanCode}" مستخدم بالفعل لمخزن آخر.`);
      return;
    }

    const payload: Warehouse = {
      id: editingWh ? editingWh.id : `wh_${Date.now()}`,
      tenantId: currentTenant.id,
      branchId: whBranchId,
      code: cleanCode,
      name: cleanName,
      nameEn: whNameEn.trim(),
      type: whType,
      isDefault: whIsDefault,
      keeperName: whKeeper.trim(),
      phone: whPhone.trim(),
      address: whAddress.trim(),
      active: whActive,
      createdAt: editingWh?.createdAt || new Date().toISOString(),
    };

    upsertWarehouse(payload);
    setWhModalOpen(false);
  };

  // Open Branch Modal
  const openCreateBranch = () => {
    setEditingBr(null);
    setBrName('');
    setBrCode(`BR${String(branches.length + 1).padStart(2, '0')}`);
    setBrPhone('');
    setBrAddress('');
    setBrPrinterIp('192.168.1.100');
    setBrActive(true);
    setBrModalOpen(true);
  };

  const openEditBranch = (b: Branch) => {
    setEditingBr(b);
    setBrName(b.name);
    setBrCode(b.code);
    setBrPhone(b.phone || '');
    setBrAddress(b.address || '');
    setBrPrinterIp(b.printerIp || '');
    setBrActive(b.active);
    setBrModalOpen(true);
  };

  const handleSaveBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageWarehouse) {
      notifyToast('error', 'ليس لديك صلاحية لإنشاء أو تعديل الأفرع.');
      return;
    }
    const cleanName = brName.trim();
    const cleanCode = brCode.trim().toUpperCase();
    if (!cleanName || !cleanCode) {
      notifyToast('warning', 'يرجى إدخال اسم الفرع ورمزه.');
      return;
    }
    const duplicate = branches.some(
      (b) => b.code.toUpperCase() === cleanCode && b.id !== editingBr?.id
    );
    if (duplicate) {
      notifyToast('warning', `رمز الفرع "${cleanCode}" مستخدم بالفعل لفرع آخر.`);
      return;
    }

    const payload: Branch = {
      id: editingBr ? editingBr.id : `br_${Date.now()}`,
      tenantId: currentTenant.id,
      name: cleanName,
      code: cleanCode,
      phone: brPhone.trim(),
      address: brAddress.trim(),
      printerIp: brPrinterIp.trim(),
      defaultLabelTemplateId: editingBr?.defaultLabelTemplateId,
      active: brActive,
    };

    upsertBranch(payload);
    setBrModalOpen(false);
  };

  // =========================================================================
  // RENDER: WAREHOUSES MANAGEMENT
  // =========================================================================
  if (mode === 'warehouses') {
    return (
      <div className="space-y-4">
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">إجمالي المخازن</div>
            <div className="text-xl font-bold tabular-nums mt-1">{warehouseSummary.total}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">المخازن النشطة</div>
            <div className="text-xl font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
              {warehouseSummary.active}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">إجمالي الوحدات</div>
            <div className="text-xl font-bold tabular-nums mt-1">{warehouseSummary.units}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">القيمة بالتكلفة</div>
            <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(warehouseSummary.costValue)}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">القيمة البيعية</div>
            <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
              {formatMoney(warehouseSummary.retailValue)}
            </div>
          </div>
        </div>

        {/* Toolbar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم المخزن أو رمزه أو أمين المخزن..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
              />
            </div>
            {isSuperAdmin && (
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
              >
                <option value="all">جميع الأفرع</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            )}
          </div>
          {canManageWarehouse && (
            <button
              type="button"
              onClick={openCreateWarehouse}
              className="px-3.5 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة مخزن جديد</span>
            </button>
          )}
        </div>

        {/* Warehouses Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredWarehouses.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-400">
              لا توجد مخازن مطابقة للبحث الحالي.
            </div>
          ) : (
            filteredWarehouses.map((w) => {
              const br = branches.find((b) => b.id === w.branchId);
              const meta = WAREHOUSE_TYPE_META[w.type] || WAREHOUSE_TYPE_META.sub;
              const stats = warehouseMetrics[w.id] || {
                units: 0,
                costValue: 0,
                retailValue: 0,
                productCount: 0,
                lowStockCount: 0,
                voucherCount: 0,
              };
              const isOnlyWhInBranch = warehouses.filter((x) => x.branchId === w.branchId).length <= 1;

              return (
                <div
                  key={w.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-tabular text-[11px] font-bold text-slate-500">{w.code}</span>
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${meta.badgeClass}`}>
                            {meta.shortLabel}
                          </span>
                          {w.isDefault && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 text-[10px] font-bold">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              <span>افتراضي</span>
                            </span>
                          )}
                          {!w.active && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 text-[10px] font-bold">
                              موقوف
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1 truncate">
                          {w.name}
                        </h3>
                        {w.nameEn && <div className="text-[11px] text-slate-400 truncate">{w.nameEn}</div>}
                      </div>
                      <WarehouseIcon className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
                    </div>

                    <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <Store className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>
                          الفرع: <strong>{br?.name || w.branchId}</strong>
                        </span>
                      </div>
                      {(w.keeperName || w.phone) && (
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                          {w.keeperName && (
                            <span className="inline-flex items-center gap-1">
                              <UserCheck className="w-3 h-3" />
                              {w.keeperName}
                            </span>
                          )}
                          {w.phone && (
                            <span className="inline-flex items-center gap-1 font-mono-tabular">
                              <Phone className="w-3 h-3" />
                              {w.phone}
                            </span>
                          )}
                        </div>
                      )}
                      {w.address && (
                        <div className="flex items-center gap-1 text-[11px] text-slate-500 truncate">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">{w.address}</span>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                      <div>
                        <div className="text-slate-400">الوحدات</div>
                        <div className="font-bold tabular-nums">{stats.units}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">الأصناف</div>
                        <div className="font-bold tabular-nums">{stats.productCount}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">السندات</div>
                        <div className="font-bold tabular-nums">{stats.voucherCount}</div>
                      </div>
                      <div className="col-span-2">
                        <div className="text-slate-400">قيمة التكلفة</div>
                        <div className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMoney(stats.costValue)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">منخفض</div>
                        <div
                          className={`font-bold tabular-nums ${
                            stats.lowStockCount > 0 ? 'text-amber-600' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {stats.lowStockCount}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                    {onOpenWarehouseStock ? (
                      <button
                        type="button"
                        onClick={() => onOpenWarehouseStock(w.branchId, w.id)}
                        className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                      >
                        عرض أرصدة المخزن ←
                      </button>
                    ) : (
                      <span />
                    )}
                    {canManageWarehouse && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditWarehouse(w)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        {confirmDeleteId === w.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                deleteWarehouse(w.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                            >
                              إلغاء
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isOnlyWhInBranch}
                            title={
                              isOnlyWhInBranch
                                ? 'لا يمكن حذف المخزن الوحيد للفرع'
                                : 'حذف المخزن'
                            }
                            onClick={() => setConfirmDeleteId(w.id)}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-35 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Add/Edit Warehouse Modal */}
        {whModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
            <form
              onSubmit={handleSaveWarehouse}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="font-bold text-sm">
                  {editingWh ? 'تعديل بيانات المخزن' : 'إضافة مخزن جديد'}
                </h3>
                <button type="button" onClick={() => setWhModalOpen(false)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs overflow-y-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      الفرع التابع له *
                    </label>
                    <select
                      value={whBranchId}
                      onChange={(e) => setWhBranchId(e.target.value)}
                      disabled={!isSuperAdmin}
                      required
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      نوع المخزن *
                    </label>
                    <select
                      value={whType}
                      onChange={(e) => setWhType(e.target.value as WarehouseType)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {WAREHOUSE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {WAREHOUSE_TYPE_META[t].label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      رمز المخزن (Code) *
                    </label>
                    <input
                      type="text"
                      value={whCode}
                      onChange={(e) => setWhCode(e.target.value)}
                      required
                      placeholder="WH-SLM-02"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      اسم المخزن (عربي) *
                    </label>
                    <input
                      type="text"
                      value={whName}
                      onChange={(e) => setWhName(e.target.value)}
                      required
                      placeholder="مثال: مخزن التبريد / مخزن الصالة"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      الاسم بالإنجليزية
                    </label>
                    <input
                      type="text"
                      value={whNameEn}
                      onChange={(e) => setWhNameEn(e.target.value)}
                      placeholder="Cold Storage Warehouse"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      أمين المخزن
                    </label>
                    <input
                      type="text"
                      value={whKeeper}
                      onChange={(e) => setWhKeeper(e.target.value)}
                      placeholder="اسم المسؤول"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      رقم الهاتف
                    </label>
                    <input
                      type="text"
                      value={whPhone}
                      onChange={(e) => setWhPhone(e.target.value)}
                      placeholder="+965 ..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                      الموقع / العنوان
                    </label>
                    <input
                      type="text"
                      value={whAddress}
                      onChange={(e) => setWhAddress(e.target.value)}
                      placeholder="المنطقة / رقم المبنى"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-5 pt-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={whIsDefault}
                      onChange={(e) => setWhIsDefault(e.target.checked)}
                      className="rounded accent-teal-700"
                    />
                    <span>تعيين كمخزن افتراضي للفرع</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={whActive}
                      onChange={(e) => setWhActive(e.target.checked)}
                      className="rounded accent-teal-700"
                    />
                    <span>المخزن نشط</span>
                  </label>
                </div>
                <div className="text-[11px] text-slate-500 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                  {WAREHOUSE_TYPE_META[whType].description}
                </div>
              </div>
              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setWhModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{editingWh ? 'حفظ التعديلات' : 'إنشاء المخزن'}</span>
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER: BRANCHES MANAGEMENT (inside نظام المخازن)
  // =========================================================================
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الأفرع</div>
          <div className="text-xl font-bold tabular-nums mt-1">{branchSummary.total}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">الأفرع النشطة</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
            {branchSummary.active}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">المخازن المرتبطة</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {branchSummary.totalWarehouses}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">الأصناف بالكتالوج</div>
          <div className="text-xl font-bold tabular-nums mt-1">{branchSummary.totalProducts}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">ورديات مفتوحة الآن</div>
          <div className="text-xl font-bold tabular-nums mt-1">{branchSummary.openShifts}</div>
        </div>
      </div>

      <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 px-4 py-2.5 text-xs text-teal-800 dark:text-teal-300">
        عند إنشاء أي فرع جديد، يُنشأ له تلقائياً مخزن رئيسي افتراضي مرتبط بالنظام المخزني ونقطة البيع والحسابات التحليلية، ويمكنك لاحقاً إضافة مخازن فرعية أو مخازن صالة متعددة لنفس الفرع.
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الفرع أو الرمز أو العنوان..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
            />
          </div>
          {canManageWarehouse && isSuperAdmin && (
            <button
              type="button"
              onClick={openCreateBranch}
              className="px-3.5 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء فرع جديد</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3">الفرع والرمز</th>
                <th className="py-2.5 px-3">الهاتف والعنوان</th>
                <th className="py-2.5 px-3">IP الطابعة</th>
                <th className="py-2.5 px-3">المخازن المرتبطة</th>
                <th className="py-2.5 px-3">المنتجات</th>
                <th className="py-2.5 px-3">ورديات مفتوحة</th>
                <th className="py-2.5 px-3">الحالة</th>
                <th className="py-2.5 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredBranches.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    لا توجد أفرع مطابقة.
                  </td>
                </tr>
              ) : (
                filteredBranches.map((b) => {
                  const brWhs = warehouses.filter((w) => w.branchId === b.id);
                  const brProducts = products.filter((p) => p.branchIds.includes(b.id)).length;
                  const openCount = shifts.filter((sh) => sh.branchId === b.id && sh.status === 'open').length;
                  const isOnlyBranch = branches.length <= 1;

                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                          <span>{b.name}</span>
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-500">{b.code}</div>
                      </td>
                      <td className="py-3 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                        <div className="font-mono-tabular">{b.phone || '—'}</div>
                        <div className="text-slate-400">{b.address || '—'}</div>
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Printer className="w-3 h-3" />
                          {b.printerIp || '—'}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold tabular-nums text-teal-700 dark:text-teal-400">
                          {brWhs.length} مخزن
                        </div>
                        <div className="text-[11px] text-slate-500 max-w-[220px] truncate">
                          {brWhs.map((w) => w.name).join('، ') || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3 tabular-nums font-semibold">{brProducts}</td>
                      <td className="py-3 px-3 tabular-nums font-semibold">{openCount}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                            b.active
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                          }`}
                        >
                          {b.active ? 'نشط' : 'موقوف'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {onOpenWarehouseStock && (
                            <button
                              type="button"
                              onClick={() => onOpenWarehouseStock(b.id)}
                              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                            >
                              الأرصدة
                            </button>
                          )}
                          {canManageWarehouse && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditBranch(b)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>تعديل</span>
                              </button>
                              {isSuperAdmin &&
                                (confirmDeleteId === b.id ? (
                                  <span className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        deleteBranch(b.id);
                                        setConfirmDeleteId(null);
                                      }}
                                      className="px-2 py-1 rounded bg-rose-600 text-white text-[11px]"
                                    >
                                      تأكيد
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                                    >
                                      إلغاء
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isOnlyBranch}
                                    onClick={() => setConfirmDeleteId(b.id)}
                                    title={isOnlyBranch ? 'لا يمكن حذف الفرع الوحيد' : 'حذف الفرع'}
                                    className="text-rose-600 hover:underline disabled:opacity-35 disabled:cursor-not-allowed"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ))}
                            </>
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

      {/* Add/Edit Branch Modal */}
      {brModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <form
            onSubmit={handleSaveBranch}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-bold text-sm">
                {editingBr ? 'تعديل بيانات الفرع' : 'إنشاء فرع جديد'}
              </h3>
              <button type="button" onClick={() => setBrModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                    اسم الفرع *
                  </label>
                  <input
                    type="text"
                    value={brName}
                    onChange={(e) => setBrName(e.target.value)}
                    required
                    placeholder="مثال: فرع الجهراء"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                    رمز الفرع (Code) *
                  </label>
                  <input
                    type="text"
                    value={brCode}
                    onChange={(e) => setBrCode(e.target.value)}
                    required
                    placeholder="JHR"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                    رقم الهاتف
                  </label>
                  <input
                    type="text"
                    value={brPhone}
                    onChange={(e) => setBrPhone(e.target.value)}
                    placeholder="+965 ..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                    IP الطابعة الافتراضية
                  </label>
                  <input
                    type="text"
                    value={brPrinterIp}
                    onChange={(e) => setBrPrinterIp(e.target.value)}
                    placeholder="192.168.1.100"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                  العنوان
                </label>
                <input
                  type="text"
                  value={brAddress}
                  onChange={(e) => setBrAddress(e.target.value)}
                  placeholder="المدينة، الشارع، المبنى..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer font-semibold pt-1">
                <input
                  type="checkbox"
                  checked={brActive}
                  onChange={(e) => setBrActive(e.target.checked)}
                  className="rounded accent-teal-700"
                />
                <span>الفرع نشط</span>
              </label>
              {!editingBr && (
                <div className="text-[11px] text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 rounded-lg p-2.5">
                  سيتم تلقائياً إنشاء <strong>مخزن رئيسي افتراضي</strong> لهذا الفرع فور الحفظ.
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBrModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{editingBr ? 'حفظ التعديلات' : 'إنشاء الفرع'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
