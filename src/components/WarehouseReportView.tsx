import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Calendar,
  Download,
  Printer,
  RotateCcw,
  Search,
  User,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';
import {
  WAREHOUSE_TYPE_META,
  getVariantWarehouseStock,
  roundQty,
} from '../utils/warehouseHelpers';
import { convertQtyToBase, isProductStockable } from '../utils/variantUnits';
import { printDocument } from '../utils/print';

type ReportSubTab = 'summary' | 'items' | 'transfers' | 'alerts';

export const WarehouseReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    warehouses,
    isSuperAdmin,
    canAccessRecord,
    categories,
    units,
    products,
    invoices,
    purchases,
    warehouseInvoices,
    users,
    formatMoney,
    setActiveTab,
    activeSubTab,
    setActiveSubTab,
  } = usePos();

  const [reportTab, setReportTab] = useState<ReportSubTab>(() =>
    activeSubTab === 'summary' || activeSubTab === 'items' || activeSubTab === 'transfers' || activeSubTab === 'alerts'
      ? activeSubTab
      : 'summary'
  );

  useEffect(() => {
    if (
      activeSubTab === 'summary' ||
      activeSubTab === 'items' ||
      activeSubTab === 'transfers' ||
      activeSubTab === 'alerts'
    ) {
      setReportTab(activeSubTab);
    }
  }, [activeSubTab]);
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [warehouseFilter, setWarehouseFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [alertFilter, setAlertFilter] = useState<'all' | 'negative' | 'out' | 'low'>('all');
  const [userFilter, setUserFilter] = useState<string>('all');
  const [movementFilter, setMovementFilter] = useState<
    'all' | 'has_movement' | 'opening' | 'purchase' | 'sale' | 'transfer' | 'adjustment' | 'waste'
  >('all');
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'negative' | 'out' | 'low' | 'healthy'>('all');
  const [itemSortBy, setItemSortBy] = useState<'name_asc' | 'value_desc' | 'qty_desc' | 'qty_asc' | 'sold_desc' | 'waste_desc'>('name_asc');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | '7d' | '30d' | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const userOptions = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => map.set(u.id, u.name));
    invoices.forEach((i) => {
      if (i.userId && !map.has(i.userId)) map.set(i.userId, i.userName || i.userId);
    });
    purchases.forEach((p) => {
      if (p.userId && !map.has(p.userId)) map.set(p.userId, p.userName || p.userId);
    });
    warehouseInvoices.forEach((w) => {
      if (w.userId && !map.has(w.userId)) map.set(w.userId, w.userName || w.userId);
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [invoices, purchases, users, warehouseInvoices]);

  const applyDatePreset = (preset: 'all' | 'today' | '7d' | '30d') => {
    setDatePreset(preset);
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    const today = new Date();
    const toStr = today.toISOString().slice(0, 10);
    if (preset === 'today') {
      setDateFrom(toStr);
      setDateTo(toStr);
      return;
    }
    const days = preset === '7d' ? 7 : 30;
    const fromD = new Date(today.getTime() - (days - 1) * 86400000);
    setDateFrom(fromD.toISOString().slice(0, 10));
    setDateTo(toStr);
  };

  const hasActiveFilters =
    (isSuperAdmin && branchFilter !== 'all') ||
    warehouseFilter !== 'all' ||
    categoryFilter !== 'all' ||
    userFilter !== 'all' ||
    movementFilter !== 'all' ||
    stockStatusFilter !== 'all' ||
    alertFilter !== 'all' ||
    Boolean(search.trim()) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const resetFilters = () => {
    if (isSuperAdmin) setBranchFilter('all');
    setWarehouseFilter('all');
    setCategoryFilter('all');
    setUserFilter('all');
    setMovementFilter('all');
    setStockStatusFilter('all');
    setAlertFilter('all');
    setSearch('');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
  };

  const scopedBranches = useMemo(
    () => (isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)),
    [branches, currentBranch.id, isSuperAdmin]
  );

  const scopedWarehouses = useMemo(() => {
    return warehouses.filter(
      (w) =>
        scopedBranches.some((b) => b.id === w.branchId) &&
        (effectiveBranchFilter === 'all' || w.branchId === effectiveBranchFilter)
    );
  }, [effectiveBranchFilter, scopedBranches, warehouses]);

  const effectiveWarehouseFilter =
    warehouseFilter !== 'all' && scopedWarehouses.some((w) => w.id === warehouseFilter)
      ? warehouseFilter
      : 'all';

  const activeWarehouses = useMemo(
    () =>
      effectiveWarehouseFilter === 'all'
        ? scopedWarehouses
        : scopedWarehouses.filter((w) => w.id === effectiveWarehouseFilter),
    [effectiveWarehouseFilter, scopedWarehouses]
  );

  const inDateRange = useMemo(() => {
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
    return (iso: string) => {
      const ts = new Date(iso).getTime();
      if (fromTs !== null && ts < fromTs) return false;
      if (toTs !== null && ts > toTs) return false;
      return true;
    };
  }, [dateFrom, dateTo]);

  // Per-Warehouse Summary
  const warehouseSummaries = useMemo(() => {
    return activeWarehouses.map((wh) => {
      const branch = branches.find((b) => b.id === wh.branchId);
      let totalUnits = 0;
      let currentCostValue = 0;
      let currentRetailValue = 0;
      let lowStockCount = 0;
      let negativeCount = 0;

      products.forEach((p) => {
        if (!isProductStockable(p)) return;
        const assigned = Array.isArray(p.warehouseIds)
          ? p.warehouseIds.includes(wh.id)
          : p.branchIds.includes(wh.branchId);
        p.variants.forEach((v) => {
          const qty = getVariantWarehouseStock(v, wh.id, wh.branchId, warehouses);
          if (!assigned && Math.abs(qty) < 0.0001) return;
          totalUnits += qty;
          currentCostValue += qty * v.cost;
          currentRetailValue += qty * v.price;
          if (qty < 0) negativeCount += 1;
          else if (qty <= v.lowStockThreshold) lowStockCount += 1;
        });
      });

      const matchesWhOut = (w: (typeof warehouseInvoices)[number]) =>
        (w.warehouseId ? w.warehouseId === wh.id : w.branchId === wh.branchId && wh.isDefault);
      const matchesWhIn = (w: (typeof warehouseInvoices)[number]) =>
        w.type === 'transfer' &&
        (w.targetWarehouseId ? w.targetWarehouseId === wh.id : w.targetBranchId === wh.branchId && wh.isDefault);

      const matchesUser = (uid?: string) => userFilter === 'all' || uid === userFilter;

      const whOut = warehouseInvoices.filter(
        (w) =>
          matchesWhOut(w) &&
          matchesUser(w.userId) &&
          inDateRange(w.createdAt) &&
          canAccessRecord({ userId: w.userId, branchId: w.branchId })
      );
      const whInTransfers = warehouseInvoices.filter(
        (w) =>
          matchesWhIn(w) &&
          matchesUser(w.userId) &&
          inDateRange(w.createdAt) &&
          canAccessRecord({ userId: w.userId, branchId: w.targetBranchId || w.branchId })
      );

      const openingCost = whOut
        .filter((w) => w.type === 'opening_balance')
        .reduce((s, w) => s + w.totalCostImpact, 0);
      const adjustmentCost = whOut
        .filter((w) => w.type === 'stock_adjustment')
        .reduce((s, w) => s + w.totalCostImpact, 0);
      const wasteCost = whOut
        .filter((w) => w.type === 'waste')
        .reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);
      const transfersOutCost = whOut
        .filter((w) => w.type === 'transfer')
        .reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);
      const transfersInCost = whInTransfers.reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);

      const netPurchases = purchases
        .filter(
          (p) =>
            (p.warehouseId ? p.warehouseId === wh.id : p.branchId === wh.branchId && wh.isDefault) &&
            matchesUser(p.userId) &&
            inDateRange(p.createdAt) &&
            canAccessRecord({ userId: p.userId, branchId: p.branchId })
        )
        .reduce((s, p) => s + (p.type === 'purchase' ? p.totalAmount : -p.totalAmount), 0);

      const salesCogs = invoices
        .filter(
          (i) =>
            i.status === 'completed' &&
            matchesUser(i.userId) &&
            (i.warehouseId ? i.warehouseId === wh.id : i.branchId === wh.branchId && wh.isDefault) &&
            inDateRange(i.createdAt) &&
            canAccessRecord(i)
        )
        .reduce(
          (s, i) => s + (i.type === 'sale' ? 1 : -1) * i.items.reduce((is, it) => is + it.cost * it.qty, 0),
          0
        );

      return {
        warehouse: wh,
        branchName: branch?.name || wh.branchId,
        totalUnits: roundQty(totalUnits),
        currentCostValue,
        currentRetailValue,
        lowStockCount,
        negativeCount,
        openingCost,
        netPurchases,
        salesCogs,
        adjustmentCost,
        wasteCost,
        transfersInCost,
        transfersOutCost,
        voucherCount: whOut.length + whInTransfers.length,
      };
    });
  }, [activeWarehouses, branches, canAccessRecord, inDateRange, invoices, products, purchases, userFilter, warehouseInvoices, warehouses]);

  // Per-Branch Rollup Summary
  const branchSummaries = useMemo(() => {
    const grouped = scopedBranches
      .filter((b) => effectiveBranchFilter === 'all' || b.id === effectiveBranchFilter)
      .map((branch) => {
        const rows = warehouseSummaries.filter((w) => w.warehouse.branchId === branch.id);
        return {
          branch,
          whCount: rows.length,
          totalUnits: roundQty(rows.reduce((s, r) => s + r.totalUnits, 0)),
          openingCost: rows.reduce((s, r) => s + r.openingCost, 0),
          netPurchases: rows.reduce((s, r) => s + r.netPurchases, 0),
          salesCogs: rows.reduce((s, r) => s + r.salesCogs, 0),
          adjustmentCost: rows.reduce((s, r) => s + r.adjustmentCost, 0),
          wasteCost: rows.reduce((s, r) => s + r.wasteCost, 0),
          transfersInCost: rows.reduce((s, r) => s + r.transfersInCost, 0),
          transfersOutCost: rows.reduce((s, r) => s + r.transfersOutCost, 0),
          currentCostValue: rows.reduce((s, r) => s + r.currentCostValue, 0),
          currentRetailValue: rows.reduce((s, r) => s + r.currentRetailValue, 0),
        };
      });
    return grouped;
  }, [effectiveBranchFilter, scopedBranches, warehouseSummaries]);

  // Detailed Product-Level Warehouse Movement Rows
  const itemRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: {
      key: string;
      branchName: string;
      warehouseName: string;
      warehouseCode: string;
      categoryId: string;
      categoryName: string;
      productName: string;
      variantName: string;
      unitName: string;
      barcode: string;
      openingQty: number;
      purchasedQty: number;
      soldQty: number;
      adjustedQty: number;
      wasteQty: number;
      transferInQty: number;
      transferOutQty: number;
      endingQty: number;
      lowThreshold: number;
      unitCost: number;
      endingCostValue: number;
      wasteCostValue: number;
      status: 'negative' | 'out' | 'low' | 'healthy';
    }[] = [];

    activeWarehouses.forEach((wh) => {
      const branchName = branches.find((b) => b.id === wh.branchId)?.name || wh.branchId;

      const matchesUser = (uid?: string) => userFilter === 'all' || uid === userFilter;

      const whOutVouchers = warehouseInvoices.filter(
        (w) =>
          (w.warehouseId ? w.warehouseId === wh.id : w.branchId === wh.branchId && wh.isDefault) &&
          matchesUser(w.userId) &&
          inDateRange(w.createdAt) &&
          canAccessRecord({ userId: w.userId, branchId: w.branchId })
      );
      const whInTransfers = warehouseInvoices.filter(
        (w) =>
          w.type === 'transfer' &&
          (w.targetWarehouseId ? w.targetWarehouseId === wh.id : w.targetBranchId === wh.branchId && wh.isDefault) &&
          matchesUser(w.userId) &&
          inDateRange(w.createdAt) &&
          canAccessRecord({ userId: w.userId, branchId: w.targetBranchId || w.branchId })
      );
      const whPur = purchases.filter(
        (p) =>
          (p.warehouseId ? p.warehouseId === wh.id : p.branchId === wh.branchId && wh.isDefault) &&
          matchesUser(p.userId) &&
          inDateRange(p.createdAt) &&
          canAccessRecord({ userId: p.userId, branchId: p.branchId })
      );
      const whInv = invoices.filter(
        (i) =>
          i.status === 'completed' &&
          matchesUser(i.userId) &&
          (i.warehouseId ? i.warehouseId === wh.id : i.branchId === wh.branchId && wh.isDefault) &&
          inDateRange(i.createdAt) &&
          canAccessRecord(i)
      );

      products.forEach((p) => {
        if (!isProductStockable(p)) return;
        const assigned = Array.isArray(p.warehouseIds)
          ? p.warehouseIds.includes(wh.id)
          : p.branchIds.includes(wh.branchId);
        const categoryName = categories.find((c) => c.id === p.categoryId)?.name || 'أخرى';

        p.variants.forEach((v) => {
          const endingQty = getVariantWarehouseStock(v, wh.id, wh.branchId, warehouses);
          if (!assigned && Math.abs(endingQty) < 0.0001) return;

          const unitName = units.find((u) => u.id === v.unitId)?.shortName || 'حبة';
          let openingQty = 0;
          let adjustedQty = 0;
          let wasteQty = 0;
          let wasteCostValue = 0;
          let transferOutQty = 0;
          let transferInQty = 0;

          whOutVouchers.forEach((w) => {
            w.items.forEach((it) => {
              if (it.variantId !== v.id) return;
              if (w.type === 'opening_balance') openingQty += it.qty;
              else if (w.type === 'stock_adjustment') adjustedQty += it.qty;
              else if (w.type === 'waste') {
                wasteQty += Math.abs(it.qty);
                wasteCostValue += Math.abs(it.lineTotal);
              } else if (w.type === 'transfer') {
                transferOutQty += Math.abs(it.qty);
              }
            });
          });

          whInTransfers.forEach((w) => {
            w.items.forEach((it) => {
              if (it.variantId === v.id) transferInQty += Math.abs(it.qty);
            });
          });

          let purchasedQty = 0;
          whPur.forEach((pur) => {
            const sign = pur.type === 'purchase' ? 1 : -1;
            pur.items.forEach((it) => {
              if (it.variantId === v.id) {
                purchasedQty += sign * (it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor));
              }
            });
          });

          let soldQty = 0;
          whInv.forEach((inv) => {
            const sign = inv.type === 'sale' ? 1 : -1;
            inv.items.forEach((it) => {
              if (it.variantId === v.id) {
                soldQty += sign * (it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor));
              }
            });
          });

          const status: 'negative' | 'out' | 'low' | 'healthy' =
            endingQty < 0 ? 'negative' : endingQty === 0 ? 'out' : endingQty <= v.lowStockThreshold ? 'low' : 'healthy';

          list.push({
            key: `${wh.id}_${v.id}`,
            branchName,
            warehouseName: wh.name,
            warehouseCode: wh.code,
            categoryId: p.categoryId,
            categoryName,
            productName: p.name,
            variantName: v.name,
            unitName,
            barcode: v.barcode,
            openingQty: roundQty(openingQty),
            purchasedQty: roundQty(purchasedQty),
            soldQty: roundQty(soldQty),
            adjustedQty: roundQty(adjustedQty),
            wasteQty: roundQty(wasteQty),
            transferInQty: roundQty(transferInQty),
            transferOutQty: roundQty(transferOutQty),
            endingQty: roundQty(endingQty),
            lowThreshold: v.lowStockThreshold,
            unitCost: v.cost,
            endingCostValue: endingQty * v.cost,
            wasteCostValue,
            status,
          });
        });
      });
    });

    const filtered = list.filter((r) => {
      if (categoryFilter !== 'all' && r.categoryId !== categoryFilter) return false;
      if (stockStatusFilter !== 'all' && r.status !== stockStatusFilter) return false;
      if (movementFilter === 'has_movement') {
        const moved =
          Math.abs(r.openingQty) +
          Math.abs(r.purchasedQty) +
          Math.abs(r.soldQty) +
          Math.abs(r.transferInQty) +
          Math.abs(r.transferOutQty) +
          Math.abs(r.adjustedQty) +
          Math.abs(r.wasteQty);
        if (moved <= 0.0001) return false;
      } else if (movementFilter === 'opening' && Math.abs(r.openingQty) <= 0.0001) {
        return false;
      } else if (movementFilter === 'purchase' && Math.abs(r.purchasedQty) <= 0.0001) {
        return false;
      } else if (movementFilter === 'sale' && Math.abs(r.soldQty) <= 0.0001) {
        return false;
      } else if (movementFilter === 'transfer' && Math.abs(r.transferInQty) + Math.abs(r.transferOutQty) <= 0.0001) {
        return false;
      } else if (movementFilter === 'adjustment' && Math.abs(r.adjustedQty) <= 0.0001) {
        return false;
      } else if (movementFilter === 'waste' && Math.abs(r.wasteQty) <= 0.0001) {
        return false;
      }
      if (!q) return true;
      return (
        r.productName.toLowerCase().includes(q) ||
        r.variantName.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.warehouseName.toLowerCase().includes(q) ||
        r.branchName.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      switch (itemSortBy) {
        case 'value_desc':
          return b.endingCostValue - a.endingCostValue;
        case 'qty_desc':
          return b.endingQty - a.endingQty;
        case 'qty_asc':
          return a.endingQty - b.endingQty;
        case 'sold_desc':
          return b.soldQty - a.soldQty;
        case 'waste_desc':
          return b.wasteQty - a.wasteQty;
        case 'name_asc':
        default:
          return a.productName.localeCompare(b.productName, 'ar');
      }
    });
  }, [
    activeWarehouses,
    branches,
    canAccessRecord,
    categories,
    categoryFilter,
    inDateRange,
    invoices,
    itemSortBy,
    movementFilter,
    products,
    purchases,
    search,
    stockStatusFilter,
    units,
    userFilter,
    warehouseInvoices,
    warehouses,
  ]);

  // Transfers Report Rows
  const transferRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return warehouseInvoices
      .filter((w) => w.type === 'transfer' && inDateRange(w.createdAt))
      .filter((w) => userFilter === 'all' || w.userId === userFilter)
      .filter((w) => {
        const srcOk =
          canAccessRecord({ userId: w.userId, branchId: w.branchId }) ||
          (w.targetBranchId ? canAccessRecord({ userId: w.userId, branchId: w.targetBranchId }) : false);
        if (!srcOk) return false;
        if (effectiveBranchFilter !== 'all') {
          if (w.branchId !== effectiveBranchFilter && w.targetBranchId !== effectiveBranchFilter) return false;
        }
        if (effectiveWarehouseFilter !== 'all') {
          if (w.warehouseId !== effectiveWarehouseFilter && w.targetWarehouseId !== effectiveWarehouseFilter) return false;
        }
        if (!q) return true;
        return (
          w.referenceNo.toLowerCase().includes(q) ||
          (w.warehouseName || '').toLowerCase().includes(q) ||
          (w.targetWarehouseName || '').toLowerCase().includes(q) ||
          w.notes.toLowerCase().includes(q) ||
          w.items.some((it) => it.productName.toLowerCase().includes(q) || it.variantName.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [canAccessRecord, effectiveBranchFilter, effectiveWarehouseFilter, inDateRange, search, userFilter, warehouseInvoices]);

  const transferTotals = useMemo(() => {
    const count = transferRows.length;
    const totalQty = roundQty(
      transferRows.reduce((s, w) => s + w.items.reduce((is, it) => is + Math.abs(it.qty), 0), 0)
    );
    const totalValue = transferRows.reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);
    return { count, totalQty, totalValue };
  }, [transferRows]);

  // Low Stock / Negative Alerts
  const alertRows = useMemo(() => {
    return itemRows
      .filter((r) => r.status !== 'healthy')
      .filter((r) => {
        if (alertFilter === 'negative') return r.status === 'negative';
        if (alertFilter === 'out') return r.status === 'out' || r.status === 'negative';
        if (alertFilter === 'low') return r.status === 'low';
        return true;
      })
      .sort((a, b) => a.endingQty - b.endingQty);
  }, [alertFilter, itemRows]);

  const totals = useMemo(() => {
    return {
      currentCostValue: warehouseSummaries.reduce((s, b) => s + b.currentCostValue, 0),
      openingCost: warehouseSummaries.reduce((s, b) => s + b.openingCost, 0),
      adjustmentCost: warehouseSummaries.reduce((s, b) => s + b.adjustmentCost, 0),
      wasteCost: warehouseSummaries.reduce((s, b) => s + b.wasteCost, 0),
      netPurchases: warehouseSummaries.reduce((s, b) => s + b.netPurchases, 0),
      transfersOutCost: warehouseSummaries.reduce((s, b) => s + b.transfersOutCost, 0),
      alertCount: itemRows.filter((r) => r.status !== 'healthy').length,
    };
  }, [itemRows, warehouseSummaries]);

  const handleExportCsv = () => {
    if (reportTab === 'summary') {
      exportCsv(
        `warehouses-summary-${currentTenant.slug}.csv`,
        ['الفرع', 'المخزن', 'الرمز', 'النوع', 'الوحدات', 'أول المدة', 'المشتريات', 'تكلفة المبيعات', 'التسويات', 'التوالف', 'تحويلات واردة', 'تحويلات صادرة', 'الرصيد بالتكلفة', 'الرصيد بالبيع'],
        warehouseSummaries.map((r) => [
          r.branchName,
          r.warehouse.name,
          r.warehouse.code,
          WAREHOUSE_TYPE_META[r.warehouse.type]?.shortLabel || r.warehouse.type,
          r.totalUnits,
          r.openingCost,
          r.netPurchases,
          r.salesCogs,
          r.adjustmentCost,
          r.wasteCost,
          r.transfersInCost,
          r.transfersOutCost,
          r.currentCostValue,
          r.currentRetailValue,
        ])
      );
      return;
    }
    if (reportTab === 'items') {
      exportCsv(
        `warehouse-items-movement-${currentTenant.slug}.csv`,
        ['الفرع', 'المخزن', 'الفئة', 'المنتج', 'التباين', 'الباركود', 'أول المدة', 'المشتريات', 'المبيعات', 'تحويل وارد', 'تحويل صادر', 'التسويات', 'التوالف', 'الرصيد الحالي', 'قيمة الرصيد بالتكلفة'],
        itemRows.map((r) => [
          r.branchName,
          r.warehouseName,
          r.categoryName,
          r.productName,
          r.variantName,
          r.barcode,
          r.openingQty,
          r.purchasedQty,
          r.soldQty,
          r.transferInQty,
          r.transferOutQty,
          r.adjustedQty,
          r.wasteQty,
          r.endingQty,
          r.endingCostValue,
        ])
      );
      return;
    }
    if (reportTab === 'transfers') {
      exportCsv(
        `warehouse-transfers-${currentTenant.slug}.csv`,
        ['المرجع', 'التاريخ', 'من فرع', 'من مخزن', 'إلى فرع', 'إلى مخزن', 'الأصناف', 'إجمالي التكلفة', 'المسؤول', 'ملاحظات'],
        transferRows.map((w) => [
          w.referenceNo,
          formatDateTimeEn(w.createdAt),
          branches.find((b) => b.id === w.branchId)?.name || w.branchId,
          w.warehouseName || '—',
          branches.find((b) => b.id === w.targetBranchId)?.name || w.targetBranchId || '—',
          w.targetWarehouseName || '—',
          w.items.map((it) => `${it.productName} (${it.variantName}): ${Math.abs(it.qty)}`).join(' | '),
          Math.abs(w.totalCostImpact),
          w.userName,
          w.notes,
        ])
      );
      return;
    }
    exportCsv(
      `warehouse-alerts-${currentTenant.slug}.csv`,
      ['الفرع', 'المخزن', 'المنتج', 'التباين', 'الباركود', 'الرصيد الحالي', 'حد التنبيه', 'العجز المقترح', 'تكلفة إعادة التزويد'],
      alertRows.map((r) => {
        const shortage = Math.max(0, roundQty(r.lowThreshold - r.endingQty));
        return [
          r.branchName,
          r.warehouseName,
          r.productName,
          r.variantName,
          r.barcode,
          r.endingQty,
          r.lowThreshold,
          shortage,
          shortage * r.unitCost,
        ];
      })
    );
  };

  const tabMeta: { id: ReportSubTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { id: 'summary', label: 'ملخص وتقييم المخازن', icon: WarehouseIcon },
    { id: 'items', label: 'حركة الأصناف التفصيلية', icon: Boxes },
    { id: 'transfers', label: 'تقرير التحويلات بين المخازن', icon: ArrowLeftRight, badge: transferRows.length },
    { id: 'alerts', label: 'تنبيهات النفاد والسالب', icon: AlertTriangle, badge: totals.alertCount },
  ];

  return (
    <div className="space-y-5">
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">
          {currentTenant.name} — {tabMeta.find((t) => t.id === reportTab)?.label}
        </div>
        <div className="text-slate-600 mt-1">
          تاريخ الطباعة: {formatDateTimeEn(new Date())} · الفرع:{' '}
          {effectiveBranchFilter === 'all'
            ? 'جميع الأفرع'
            : branches.find((b) => b.id === effectiveBranchFilter)?.name}
          {effectiveWarehouseFilter !== 'all'
            ? ` · المخزن: ${warehouses.find((w) => w.id === effectiveWarehouseFilter)?.name || ''}`
            : ''}
        </div>
      </div>

      {/* Header & Top Report Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <WarehouseIcon className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>{tabMeta.find((t) => t.id === reportTab)?.label || 'تقارير المخازن الشاملة'}</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            التقييم المالي لكل مخزن وفرع، حركة الأصناف التفصيلية، التحويلات بين المخازن، وتنبيهات النفاد والأرصدة السالبة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setActiveTab('warehouse');
              setActiveSubTab('stock');
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            إدارة المخازن ←
          </button>
          <button
            type="button"
            onClick={() => printDocument()}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1 hover:bg-teal-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {/* Shared Rich Filters Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="relative lg:col-span-3">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالصنف أو الباركود أو المرجع..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
            />
          </div>

          <div className="relative lg:col-span-3">
            <User className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              aria-label="تصفية حسب المستخدم"
              className="w-full rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/30 pr-8 pl-2.5 py-2 font-semibold text-teal-900 dark:text-teal-200"
            >
              <option value="all">كل المستخدمين / المسؤولين</option>
              {userOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  المستخدم: {u.name}
                </option>
              ))}
            </select>
          </div>

          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setWarehouseFilter('all');
              }}
              className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 font-semibold"
            >
              <option value="all">جميع الأفرع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={effectiveWarehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 font-semibold"
          >
            <option value="all">جميع المخازن</option>
            {scopedWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.code})
              </option>
            ))}
          </select>
          {reportTab !== 'transfers' && (
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
            >
              <option value="all">كل الفئات</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {reportTab === 'items' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={movementFilter}
              onChange={(e) => setMovementFilter(e.target.value as typeof movementFilter)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
            >
              <option value="all">كل الأصناف (بحركة أو بدون)</option>
              <option value="has_movement">أصناف بها حركة فقط</option>
              <option value="opening">لها رصيد أول المدة فقط</option>
              <option value="purchase">لها مشتريات فقط</option>
              <option value="sale">لها مبيعات فقط</option>
              <option value="transfer">لها تحويلات مخزنية فقط</option>
              <option value="adjustment">لها تسويات جرد فقط</option>
              <option value="waste">لها توالف فقط</option>
            </select>
            <select
              value={stockStatusFilter}
              onChange={(e) => setStockStatusFilter(e.target.value as typeof stockStatusFilter)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
            >
              <option value="all">كل حالات الرصيد</option>
              <option value="healthy">رصيد سليم (أعلى من الحد)</option>
              <option value="low">منخفض (تحت حد التنبيه)</option>
              <option value="out">نافد (0)</option>
              <option value="negative">سالب (عجز)</option>
            </select>
            <select
              value={itemSortBy}
              onChange={(e) => setItemSortBy(e.target.value as typeof itemSortBy)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
            >
              <option value="name_asc">ترتيب: الاسم (أ - ي)</option>
              <option value="value_desc">ترتيب: الأعلى قيمة تكلفة</option>
              <option value="qty_desc">ترتيب: الأعلى رصيداً</option>
              <option value="qty_asc">ترتيب: الأقل رصيداً</option>
              <option value="sold_desc">ترتيب: الأعلى مبيعاً</option>
              <option value="waste_desc">ترتيب: الأعلى توالفاً</option>
            </select>
          </div>
        )}

        {reportTab === 'alerts' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={alertFilter}
              onChange={(e) => setAlertFilter(e.target.value as typeof alertFilter)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
            >
              <option value="all">كل التنبيهات</option>
              <option value="negative">أرصدة سالبة فقط</option>
              <option value="out">نافد أو سالب (≤ 0)</option>
              <option value="low">منخفض تحت الحد</option>
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-950">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: '7d', label: '7 أيام' },
                  { id: '30d', label: '30 يوماً' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyDatePreset(p.id)}
                  className={`px-2.5 py-1.5 font-semibold whitespace-nowrap ${
                    datePreset === p.id
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-slate-500">من:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDatePreset('custom');
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">إلى:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setDatePreset('custom');
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
              />
            </div>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">القيمة الحالية للمخزون</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(totals.currentCostValue)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">فواتير أول المدة</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {formatMoney(totals.openingCost)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي المشتريات</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(totals.netPurchases)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي التسويات</div>
          <div
            className={`text-lg font-bold tabular-nums mt-1 ${
              totals.adjustmentCost < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'
            }`}
          >
            {formatMoney(totals.adjustmentCost)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">خسائر التوالف</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-rose-600">
            {formatMoney(totals.wasteCost)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">حجم التحويلات الصادرة</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-indigo-700 dark:text-indigo-400">
            {formatMoney(totals.transfersOutCost)}
          </div>
        </div>
      </div>

      {/* TAB 1: SUMMARY & VALUATION */}
      {reportTab === 'summary' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
              ملخص وتقييم كل مخزن ({warehouseSummaries.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3">المخزن والنوع</th>
                    <th className="py-2.5 px-3">الفرع</th>
                    <th className="py-2.5 px-3">الوحدات</th>
                    <th className="py-2.5 px-3">أول المدة</th>
                    <th className="py-2.5 px-3">المشتريات</th>
                    <th className="py-2.5 px-3">تكلفة المبيعات</th>
                    <th className="py-2.5 px-3">تحويل وارد</th>
                    <th className="py-2.5 px-3">تحويل صادر</th>
                    <th className="py-2.5 px-3">التسويات</th>
                    <th className="py-2.5 px-3">التوالف</th>
                    <th className="py-2.5 px-3">الرصيد (تكلفة)</th>
                    <th className="py-2.5 px-3">الرصيد (بيع)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {warehouseSummaries.map((r) => {
                    const meta = WAREHOUSE_TYPE_META[r.warehouse.type] || WAREHOUSE_TYPE_META.sub;
                    return (
                      <tr key={r.warehouse.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{r.warehouse.name}</div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono-tabular text-[11px] text-slate-400">{r.warehouse.code}</span>
                            <span className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold ${meta.badgeClass}`}>
                              {meta.shortLabel}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-slate-500">{r.branchName}</td>
                        <td className="py-2.5 px-3 tabular-nums font-bold">{r.totalUnits}</td>
                        <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(r.openingCost)}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.netPurchases)}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.salesCogs)}</td>
                        <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(r.transfersInCost)}</td>
                        <td className="py-2.5 px-3 tabular-nums text-indigo-700 dark:text-indigo-400">{formatMoney(r.transfersOutCost)}</td>
                        <td
                          className={`py-2.5 px-3 tabular-nums font-semibold ${
                            r.adjustmentCost < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'
                          }`}
                        >
                          {formatMoney(r.adjustmentCost)}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(r.wasteCost)}</td>
                        <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(r.currentCostValue)}</td>
                        <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(r.currentRetailValue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
              التجميع المالي على مستوى الأفرع ({branchSummaries.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3">الفرع</th>
                    <th className="py-2.5 px-3">عدد المخازن</th>
                    <th className="py-2.5 px-3">إجمالي الوحدات</th>
                    <th className="py-2.5 px-3">أول المدة</th>
                    <th className="py-2.5 px-3">المشتريات</th>
                    <th className="py-2.5 px-3">تكلفة المبيعات</th>
                    <th className="py-2.5 px-3">تحويل وارد</th>
                    <th className="py-2.5 px-3">تحويل صادر</th>
                    <th className="py-2.5 px-3">التوالف</th>
                    <th className="py-2.5 px-3">الرصيد (تكلفة)</th>
                    <th className="py-2.5 px-3">الرصيد (بيع)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {branchSummaries.map((b) => (
                    <tr key={b.branch.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 font-bold">
                        {b.branch.name} <span className="text-slate-400 font-normal">({b.branch.code})</span>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">{b.whCount}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{b.totalUnits}</td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(b.openingCost)}</td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(b.netPurchases)}</td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(b.salesCogs)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(b.transfersInCost)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-indigo-700 dark:text-indigo-400">{formatMoney(b.transfersOutCost)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(b.wasteCost)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(b.currentCostValue)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(b.currentRetailValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ITEM-LEVEL MOVEMENT */}
      {reportTab === 'items' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            حركة الأصناف التفصيلية لكل مخزن ({itemRows.length} سجل)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">المخزن والفرع</th>
                  <th className="py-2.5 px-3">المنتج والتباين</th>
                  <th className="py-2.5 px-3">أول المدة</th>
                  <th className="py-2.5 px-3">مشتريات</th>
                  <th className="py-2.5 px-3">مبيعات</th>
                  <th className="py-2.5 px-3">وارد تحويل</th>
                  <th className="py-2.5 px-3">صادر تحويل</th>
                  <th className="py-2.5 px-3">تسويات</th>
                  <th className="py-2.5 px-3">توالف</th>
                  <th className="py-2.5 px-3">الرصيد الحالي</th>
                  <th className="py-2.5 px-3">القيمة بالتكلفة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {itemRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-8 text-center text-slate-400">
                      لا توجد أصناف مطابقة للمحددات الحالية.
                    </td>
                  </tr>
                ) : (
                  itemRows.map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">{r.warehouseName}</div>
                        <div className="text-[11px] text-slate-400">{r.branchName}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{r.productName}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.variantName} · {r.unitName} · <span className="font-mono-tabular">{r.barcode}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400">{r.openingQty}</td>
                      <td className="py-2.5 px-3 tabular-nums">{r.purchasedQty}</td>
                      <td className="py-2.5 px-3 tabular-nums">{r.soldQty}</td>
                      <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                        {r.transferInQty > 0 ? `+${r.transferInQty}` : 0}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-indigo-700 dark:text-indigo-400">
                        {r.transferOutQty > 0 ? `-${r.transferOutQty}` : 0}
                      </td>
                      <td
                        className={`py-2.5 px-3 tabular-nums font-semibold ${
                          r.adjustedQty < 0 ? 'text-rose-600' : r.adjustedQty > 0 ? 'text-sky-700 dark:text-sky-400' : 'text-slate-400'
                        }`}
                      >
                        {r.adjustedQty > 0 ? `+${r.adjustedQty}` : r.adjustedQty}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-rose-600 font-semibold">{r.wasteQty}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{r.endingQty}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(r.endingCostValue)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: TRANSFERS REPORT */}
      {reportTab === 'transfers' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">عدد سندات التحويل</div>
              <div className="text-xl font-bold tabular-nums mt-1">{transferTotals.count}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي الكميات المحوّلة</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-indigo-700 dark:text-indigo-400">
                {transferTotals.totalQty}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي التكلفة المحوّلة</div>
              <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(transferTotals.totalValue)}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
              سجل التحويلات بين المخازن والأفرع ({transferRows.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">رقم المرجع</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">من مخزن / فرع</th>
                    <th className="py-2.5 px-3">إلى مخزن / فرع</th>
                    <th className="py-2.5 px-3">الأصناف المحوّلة</th>
                    <th className="py-2.5 px-3">التكلفة</th>
                    <th className="py-2.5 px-3">المسؤول</th>
                    <th className="py-2.5 px-3">ملاحظات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {transferRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        لا توجد تحويلات مسجلة ضمن الفترة أو المخزن المختار.
                      </td>
                    </tr>
                  ) : (
                    transferRows.map((w) => {
                      const srcBr = branches.find((b) => b.id === w.branchId)?.name || w.branchId;
                      const tgtBr = branches.find((b) => b.id === w.targetBranchId)?.name || w.targetBranchId || '—';
                      return (
                        <tr key={w.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 font-mono-tabular font-bold">{w.referenceNo}</td>
                          <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-500">
                            {formatDateTimeEn(w.createdAt)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold">{w.warehouseName || 'المخزن الافتراضي'}</div>
                            <div className="text-[11px] text-slate-400">{srcBr}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-indigo-700 dark:text-indigo-400">
                              {w.targetWarehouseName || 'المخزن الافتراضي'}
                            </div>
                            <div className="text-[11px] text-slate-400">{tgtBr}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] max-w-[260px]">
                            {w.items
                              .map((it) => `${it.productName} (${it.variantName}): ${Math.abs(it.qty)}`)
                              .join('، ')}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold">
                            {formatMoney(Math.abs(w.totalCostImpact))}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500">{w.userName}</td>
                          <td className="py-2.5 px-3 text-slate-500 max-w-[160px] truncate">{w.notes || '—'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: LOW STOCK & NEGATIVE ALERTS */}
      {reportTab === 'alerts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            تنبيهات النفاد والأرصدة السالبة حسب المخزن ({alertRows.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">المخزن والفرع</th>
                  <th className="py-2.5 px-3">المنتج والتباين</th>
                  <th className="py-2.5 px-3">الباركود</th>
                  <th className="py-2.5 px-3">الرصيد الحالي</th>
                  <th className="py-2.5 px-3">حد التنبيه</th>
                  <th className="py-2.5 px-3">العجز المقترح</th>
                  <th className="py-2.5 px-3">التكلفة المقدرة</th>
                  <th className="py-2.5 px-3">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {alertRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-emerald-700 dark:text-emerald-400 font-semibold">
                      لا توجد تنبيهات نفاد أو أرصدة سالبة في المخازن المحددة.
                    </td>
                  </tr>
                ) : (
                  alertRows.map((r) => {
                    const shortage = Math.max(0, roundQty(r.lowThreshold - r.endingQty));
                    return (
                      <tr key={r.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold">{r.warehouseName}</div>
                          <div className="text-[11px] text-slate-400">{r.branchName}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{r.productName}</div>
                          <div className="text-[11px] text-slate-500">{r.variantName} · {r.unitName}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular">{r.barcode}</td>
                        <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">{r.endingQty}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-500">{r.lowThreshold}</td>
                        <td className="py-2.5 px-3 tabular-nums font-bold">{shortage}</td>
                        <td className="py-2.5 px-3 tabular-nums font-semibold">{formatMoney(shortage * r.unitCost)}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-bold ${
                              r.status === 'negative'
                                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                                : r.status === 'out'
                                ? 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800'
                                : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                            }`}
                          >
                            {r.status === 'negative' ? 'سالب (عجز)' : r.status === 'out' ? 'نافد (0)' : 'منخفض'}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
