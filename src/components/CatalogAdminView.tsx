import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FolderTree,
  Image as ImageIcon,
  Layers,
  Lock,
  MapPin,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  Search,
  Star,
  Store,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Branch, Category, Customer, DeliveryHierarchyConfig, Product, ProductVariant, StoreDeliveryZone, Unit } from '../types/pos';
import { isSystemCashCustomer } from '../utils/cashCustomer';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import {
  WAREHOUSE_TYPE_META,
  resolveDefaultWarehouseForBranch,
  roundQty,
} from '../utils/warehouseHelpers';
import { BarcodeSvg } from './BarcodeSvg';
import { VariantUnitsEditor } from './catalog/VariantUnitsEditor';
import {
  countAdditionalVariantUnits,
  hasAdditionalVariantUnits,
  isMultiUnitEnabled,
  isProductStockable,
  parseVariantUnitsFromCsv,
  serializeVariantUnitsForCsv,
  validateVariantUnits,
} from '../utils/variantUnits';
import { printDocument } from '../utils/print';
import { OpeningBalanceEditor, getOpeningBalanceTotal } from './ui/OpeningBalanceEditor';
import { CascadingGeoPicker } from './ui/CascadingGeoPicker';
import type { OpeningBalanceInstallmentRow, OpeningBalanceMode } from '../types/pos';
import { getTodayIsoDate } from '../utils/installmentsEngine';
import { exportPlainCsv, exportStyledExcelWorkbook, readExcelFileRows } from '../utils/excelExport';
import { exportCategoriesCsv, exportCategoriesExcel, exportCategoriesTemplateExcel } from '../utils/categoryImportExport';
import { CategoryImportModal } from './catalog/CategoryImportExportModal';
import { mergeChartOfAccounts } from '../utils/accountingEngine';
import {
  buildDeliveryLocationTree,
  formatGeoPath,
  getZoneVillageName,
  matchesGeoFilter,
  mergeHierarchyWithNames,
  normalizeGeoLabel,
  resolveEntityGeo,
} from '../utils/deliveryHelpers';
import {
  CATALOG_IMAGE_WARNING_BYTES,
  MAX_CATALOG_IMAGE_BYTES,
  MAX_CATALOG_IMAGE_COUNT,
  MAX_PRODUCT_IMAGES_PER_PRODUCT,
  compressProductImageFile,
  formatCatalogImageMb,
  getCatalogImageQuotaStats,
  normalizeProductImages,
} from '../utils/productImage';

type CatalogSubTab =
  | 'products'
  | 'categories'
  | 'units'
  | 'branches'
  | 'delivery_zones'
  | 'customers'
  | 'customers_new';

export const CatalogAdminView: React.FC = () => {
  const {
    currentTenant,
    branches,
    warehouses,
    currentBranch,
    isSuperAdmin,
    isSalesRep,
    linkedSalesRepId,
    can,
    canAccessShift,
    categories,
    units,
    products,
    customers,
    salesReps,
    shifts,
    invoices,
    storeDeliveryZones,
    formatMoney,
    upsertProduct,
    importProductsBulk,
    deleteProduct,
    deleteVariantSafely,
    upsertCategory,
    deleteCategory,
    upsertUnit,
    deleteUnit,
    upsertBranch,
    deleteBranch,
    upsertStoreDeliveryZone,
    importStoreDeliveryZonesBulk,
    deleteStoreDeliveryZone,
    upsertCustomer,
    deleteCustomer,
    updateTenantSettings,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
  } = usePos();

  const canCatalog = can('catalog.manage');
  const canDeliveryZones = canCatalog || can('store.delivery');
  const canEditCommission = can('catalog.commission_edit') || can('catalog.manage');
  const canManageCustomers = can('customers.manage');
  const canCustomers = can('customers.view') || canManageCustomers;

  const scopedBranches = useMemo(
    () => (isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)),
    [branches, currentBranch.id, isSuperAdmin]
  );

  const [subTab, setSubTab] = useState<CatalogSubTab>(() =>
    !canCatalog && canDeliveryZones
      ? 'delivery_zones'
      : !canCatalog && canCustomers
      ? 'customers'
      : 'products'
  );

  useEffect(() => {
    if (
      activeSubTab === 'products' ||
      activeSubTab === 'categories' ||
      activeSubTab === 'units' ||
      activeSubTab === 'branches' ||
      activeSubTab === 'delivery_zones' ||
      activeSubTab === 'customers' ||
      activeSubTab === 'customers_new'
    ) {
      if (activeSubTab === 'delivery_zones') {
        if (!canDeliveryZones) {
          setSubTab(canCustomers ? 'customers' : 'products');
          return;
        }
        setSubTab('delivery_zones');
        return;
      }
      const isCustTab = activeSubTab === 'customers' || activeSubTab === 'customers_new';
      if (activeSubTab === 'customers_new' && !canManageCustomers) {
        setSubTab(canCustomers ? 'customers' : canDeliveryZones ? 'delivery_zones' : 'products');
        return;
      }
      if (isCustTab && !canCustomers && canCatalog) {
        setSubTab('products');
        return;
      }
      if (!isCustTab && !canCatalog && canDeliveryZones) {
        setSubTab('delivery_zones');
        return;
      }
      if (!isCustTab && !canCatalog && canCustomers) {
        setSubTab('customers');
        return;
      }
      setSubTab(activeSubTab);
    }
  }, [activeSubTab, canCatalog, canCustomers, canDeliveryZones, canManageCustomers]);

  const switchSubTab = (next: CatalogSubTab) => {
    setSubTab(next);
    setActiveSubTab(next);
    setConfirmDeleteKey(null);
  };

  // Search & filters
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [catSearch, setCatSearch] = useState('');
  const [unitSearch, setUnitSearch] = useState('');
  const [branchSearch, setBranchSearch] = useState('');
  const [zoneSearch, setZoneSearch] = useState('');
  const [zoneBranchFilter, setZoneBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveZoneBranchFilter = isSuperAdmin ? zoneBranchFilter : currentBranch.id;
  const [zoneStatusFilter, setZoneStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [zoneGeoFilter, setZoneGeoFilter] = useState({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [custSearch, setCustSearch] = useState('');
  const [custGeoFilter, setCustGeoFilter] = useState({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [custSort, setCustSort] = useState<'spent_desc' | 'points_desc' | 'newest' | 'name_asc'>('spent_desc');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Product modal & preview state
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [productModalTab, setProductModalTab] = useState<'basic' | 'variants' | 'store'>('basic');
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(null);
  const [pendingBaseUnitChange, setPendingBaseUnitChange] = useState<{
    variantIdx: number;
    variantName: string;
    nextUnitId: string;
    extraCount: number;
  } | null>(null);
  const [previewProductId, setPreviewProductId] = useState<string | null>(null);
  const [previewVarSearch, setPreviewVarSearch] = useState('');
  const [previewShowBarcodes, setPreviewShowBarcodes] = useState(false);
  const [imageUploading, setImageUploading] = useState(false);
  const [imageUploadError, setImageUploadError] = useState('');
  const [imageUploadNotice, setImageUploadNotice] = useState('');
  const [previewGalleryIdx, setPreviewGalleryIdx] = useState(0);
  const productImageInputRef = useRef<HTMLInputElement | null>(null);

  const openProductPreview = (product: Product) => {
    setPreviewProductId(product.id);
    setPreviewGalleryIdx(0);
    setPreviewVarSearch('');
    setPreviewShowBarcodes(product.variants.length <= 8);
  };

  const [showCategoryImportModal, setShowCategoryImportModal] = useState(false);

  // Excel import modal state
  interface ParsedExcelRow {
    rowIndex: number;
    productName: string;
    productNameEn: string;
    categoryName: string;
    variantName: string;
    unitName: string;
    barcode: string;
    sku: string;
    cost: number;
    price: number;
    stock: number;
    lowStockThreshold: number;
    isWeighted: boolean;
    active: boolean;
    variantUnitsJson?: string;
    actionLabel: 'منتج جديد' | 'إضافة تباين' | 'تحديث تباين';
  }
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importRows, setImportRows] = useState<ParsedExcelRow[]>([]);
  const [importError, setImportError] = useState('');
  const [importBranchIds, setImportBranchIds] = useState<string[]>(() =>
    isSuperAdmin ? branches.map((b) => b.id) : [currentBranch.id]
  );
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const activePreviewProduct = useMemo(
    () => (previewProductId ? products.find((p) => p.id === previewProductId) || null : null),
    [previewProductId, products]
  );

  const catalogImageQuota = useMemo(() => getCatalogImageQuotaStats(products), [products]);

  const modalCatalogImageQuota = useMemo(() => {
    if (!editingProduct) return catalogImageQuota;
    return getCatalogImageQuotaStats(products, {
      overrideProductId: editingProduct.id,
      overrideImages: normalizeProductImages(editingProduct),
    });
  }, [catalogImageQuota, editingProduct, products]);

  const getWarehouseStockInProduct = (product: Product, warehouseId: string): number => {
    const wh = warehouses.find((w) => w.id === warehouseId);
    return product.variants.reduce((sum, v) => {
      const val =
        v.stockByWarehouse?.[warehouseId] !== undefined
          ? Number(v.stockByWarehouse[warehouseId] || 0)
          : wh?.isDefault && (!v.stockByWarehouse || Object.keys(v.stockByWarehouse).length === 0)
          ? Number(v.stockByBranch?.[wh.branchId] || 0)
          : 0;
      return sum + Math.abs(val);
    }, 0);
  };

  const getProductBranchWarehouses = (product: Product, branchId: string) => {
    const brWhs = warehouses.filter((w) => w.branchId === branchId);
    const selectedIds = Array.isArray(product.warehouseIds) ? product.warehouseIds : [];
    if (selectedIds.length > 0) {
      const selected = brWhs.filter((w) => selectedIds.includes(w.id));
      const historicalExtra = brWhs.filter(
        (w) =>
          !selectedIds.includes(w.id) &&
          product.variants.some((v) => Math.abs(Number(v.stockByWarehouse?.[w.id] ?? 0)) > 0.0005)
      );
      return {
        selected,
        historicalExtra,
        visible: [...selected, ...historicalExtra],
      };
    }
    if (!product.branchIds.includes(branchId)) {
      return { selected: [] as typeof brWhs, historicalExtra: [] as typeof brWhs, visible: [] as typeof brWhs };
    }
    const def = resolveDefaultWarehouseForBranch(warehouses, branchId);
    const fallback = def ? [def] : brWhs.slice(0, 1);
    return {
      selected: fallback,
      historicalExtra: [] as typeof brWhs,
      visible: fallback,
    };
  };

  // Category form (create or edit)
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catName, setCatName] = useState('');
  const [catParentId, setCatParentId] = useState<string>('');

  // Unit form (create or edit)
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [unitName, setUnitName] = useState('');
  const [unitShort, setUnitShort] = useState('');

  // Branch form (create or edit)
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [branchName, setBranchName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [branchPhone, setBranchPhone] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchIp, setBranchIp] = useState('192.168.1.210');
  const [branchShowInStore, setBranchShowInStore] = useState(true);

  // Delivery Zones form & Excel import state (auto-linked to protected system account 320104)
  const protectedDeliveryAccount = useMemo(() => {
    const merged = mergeChartOfAccounts(currentTenant.settings.chartOfAccounts);
    const sysAcc =
      merged.find(
        (a) => a.id === 'coa_320104_del' || a.systemKey === 'delivery_revenue' || a.code === '320104'
      ) || merged.find((a) => !a.isGroup && a.type === 'revenue');
    return {
      id: sysAcc?.id || 'coa_320104_del',
      code: sysAcc?.code || '320104',
      name: sysAcc?.name || 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
    };
  }, [currentTenant.settings.chartOfAccounts]);

  // 3-Level Delivery Hierarchy (Governorates -> Districts -> Villages/Zones)
  const effectiveHierarchy = useMemo<DeliveryHierarchyConfig>(() => {
    return mergeHierarchyWithNames(
      currentTenant.settings.deliveryHierarchy,
      storeDeliveryZones.map((z) => ({ governorate: z.governorate, district: z.district }))
    );
  }, [currentTenant.settings.deliveryHierarchy, storeDeliveryZones]);

  const [newGovName, setNewGovName] = useState('');
  const [selectedMgmtGovId, setSelectedMgmtGovId] = useState('');
  const [newDistName, setNewDistName] = useState('');
  const [editingParentItem, setEditingParentItem] = useState<{
    kind: 'gov' | 'dist';
    id: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    const govs = effectiveHierarchy.governorates;
    if (govs.length > 0 && !govs.some((g) => g.id === selectedMgmtGovId)) {
      setSelectedMgmtGovId(govs[0].id);
    }
  }, [effectiveHierarchy.governorates, selectedMgmtGovId]);

  const saveDeliveryHierarchy = (nextHierarchy: DeliveryHierarchyConfig) => {
    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        deliveryHierarchy: nextHierarchy,
      },
    });
  };

  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [zonePanelView, setZonePanelView] = useState<'zones' | 'form' | 'hierarchy'>('zones');
  const [zoneBranchId, setZoneBranchId] = useState(currentBranch.id);
  const [zoneGov, setZoneGov] = useState('');
  const [zoneDist, setZoneDist] = useState('');
  const [zoneCode, setZoneCode] = useState('');
  const [zoneName, setZoneName] = useState('');
  const [zoneFee, setZoneFee] = useState('1');
  const [zoneMins, setZoneMins] = useState('45');
  const [zoneMinOrder, setZoneMinOrder] = useState('0');
  const [zoneFreeThreshold, setZoneFreeThreshold] = useState('0');
  const [zoneActive, setZoneActive] = useState(true);

  useEffect(() => {
    if (!isSuperAdmin) {
      setZoneBranchId(currentBranch.id);
    } else if (!zoneBranchId && branches[0]?.id) {
      setZoneBranchId(branches[0].id);
    }
  }, [branches, currentBranch.id, isSuperAdmin, zoneBranchId]);

  interface ParsedZoneExcelRow {
    rowIndex: number;
    branchId: string;
    branchName: string;
    governorate: string;
    district: string;
    code: string;
    name: string;
    fee: number;
    estimatedMinutes: number;
    minOrderAmount: number;
    freeDeliveryThreshold: number;
    accountId: string;
    accountCode: string;
    accountName: string;
    active: boolean;
    actionLabel: 'منطقة جديدة' | 'تحديث منطقة';
  }
  const [showZoneImportModal, setShowZoneImportModal] = useState(false);
  const [zoneImportFileName, setZoneImportFileName] = useState('');
  const [zoneImportRows, setZoneImportRows] = useState<ParsedZoneExcelRow[]>([]);
  const [zoneImportError, setZoneImportError] = useState('');
  const zoneExcelInputRef = useRef<HTMLInputElement | null>(null);

  // Customer form (create or edit)
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAccountNumber, setCustAccountNumber] = useState('');
  const [custGeo, setCustGeo] = useState({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [custAddress, setCustAddress] = useState('');
  const [custSalesRepId, setCustSalesRepId] = useState('');
  const [custPoints, setCustPoints] = useState('0');
  const [custOpenMode, setCustOpenMode] = useState<OpeningBalanceMode>('fixed');
  const [custOpenFixed, setCustOpenFixed] = useState('0');
  const [custOpenDate, setCustOpenDate] = useState(() => getTodayIsoDate());
  const [custOpenInstallments, setCustOpenInstallments] = useState<OpeningBalanceInstallmentRow[]>([]);

  // Products Metrics & Filtering
  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (effectiveBranchFilter !== 'all' && !p.branchIds.includes(effectiveBranchFilter)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameEn || '').toLowerCase().includes(q) ||
        p.variants.some(
          (v) =>
            v.barcode.toLowerCase().includes(q) ||
            v.sku.toLowerCase().includes(q) ||
            v.name.toLowerCase().includes(q)
        )
      );
    });
  }, [catFilter, effectiveBranchFilter, products, search]);

  const productStats = useMemo(() => {
    let variantsCount = 0;
    let lowStockCount = 0;
    let costValue = 0;
    filteredProducts.forEach((p) => {
      const stockable = isProductStockable(p);
      p.variants.forEach((v) => {
        variantsCount += 1;
        const branchIdsToCheck = effectiveBranchFilter !== 'all' ? [effectiveBranchFilter] : p.branchIds;
        let varTotalQty = 0;
        let varIsLow = false;
        branchIdsToCheck.forEach((bId) => {
          const qty = v.stockByBranch[bId] ?? 0;
          varTotalQty += qty;
          if (stockable && qty <= v.lowStockThreshold) varIsLow = true;
        });
        if (varIsLow) lowStockCount += 1;
        if (stockable) costValue += varTotalQty * v.cost;
      });
    });
    return {
      productsCount: filteredProducts.length,
      variantsCount,
      lowStockCount,
      costValue,
    };
  }, [effectiveBranchFilter, filteredProducts]);

  // Categories Tree & Stats
  const orderedCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    const parents = categories.filter((c) => !c.parentId);
    const childrenMap = new Map<string, Category[]>();
    categories.forEach((c) => {
      if (c.parentId) {
        const list = childrenMap.get(c.parentId) || [];
        list.push(c);
        childrenMap.set(c.parentId, list);
      }
    });

    const flat: { cat: Category; isChild: boolean; parentName?: string }[] = [];
    parents.forEach((p) => {
      const subs = childrenMap.get(p.id) || [];
      const pMatch = !q || p.name.toLowerCase().includes(q);
      const matchingSubs = subs.filter((s) => !q || s.name.toLowerCase().includes(q));
      if (pMatch || matchingSubs.length > 0) {
        flat.push({ cat: p, isChild: false });
        (pMatch && !q ? subs : matchingSubs).forEach((s) => {
          flat.push({ cat: s, isChild: true, parentName: p.name });
        });
      }
    });

    // Any orphan categories whose parent was deleted
    categories
      .filter((c) => c.parentId && !parents.some((p) => p.id === c.parentId))
      .forEach((orphan) => {
        if (!q || orphan.name.toLowerCase().includes(q)) {
          flat.push({ cat: orphan, isChild: true, parentName: '—' });
        }
      });

    return flat;
  }, [catSearch, categories]);

  const filteredUnits = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    return units.filter(
      (u) => !q || u.name.toLowerCase().includes(q) || u.shortName.toLowerCase().includes(q)
    );
  }, [unitSearch, units]);

  const filteredBranches = useMemo(() => {
    const q = branchSearch.trim().toLowerCase();
    return scopedBranches.filter(
      (b) =>
        !q ||
        b.name.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.address.toLowerCase().includes(q) ||
        b.phone.toLowerCase().includes(q)
    );
  }, [branchSearch, scopedBranches]);

  // Delivery Zones Scoping, Filtering & Realized Revenue Stats
  const scopedDeliveryZones = useMemo(
    () =>
      isSuperAdmin
        ? storeDeliveryZones
        : storeDeliveryZones.filter((z) => z.branchId === currentBranch.id),
    [currentBranch.id, isSuperAdmin, storeDeliveryZones]
  );

  const zoneRealizedStats = useMemo(() => {
    const byZoneId = new Map<string, { ordersCount: number; revenue: number }>();
    const byBranchAndName = new Map<string, { ordersCount: number; revenue: number }>();
    for (const inv of invoices) {
      if (inv.type === 'return' || inv.status === 'voided') continue;
      if (!inv.isOnlineOrder && !inv.deliveryZoneId && !(inv.deliveryFee && inv.deliveryFee > 0)) {
        continue;
      }
      if (inv.isOnlineOrder && inv.onlinePaymentStatus === 'pending') continue;
      if (!isSuperAdmin && inv.branchId !== currentBranch.id) continue;
      const fee = Math.max(0, Number(inv.deliveryFee || 0));
      if (inv.deliveryZoneId) {
        const prev = byZoneId.get(inv.deliveryZoneId) || { ordersCount: 0, revenue: 0 };
        byZoneId.set(inv.deliveryZoneId, {
          ordersCount: prev.ordersCount + 1,
          revenue: prev.revenue + fee,
        });
      }
      if (inv.deliveryZoneName) {
        const k = `${inv.branchId}::${inv.deliveryZoneName.trim().toLowerCase()}`;
        const prev = byBranchAndName.get(k) || { ordersCount: 0, revenue: 0 };
        byBranchAndName.set(k, {
          ordersCount: prev.ordersCount + 1,
          revenue: prev.revenue + fee,
        });
      }
    }
    return { byZoneId, byBranchAndName };
  }, [currentBranch.id, invoices, isSuperAdmin]);

  const getZoneMetrics = (z: StoreDeliveryZone) => {
    const direct = zoneRealizedStats.byZoneId.get(z.id);
    if (direct && direct.ordersCount > 0) return direct;
    const byName = zoneRealizedStats.byBranchAndName.get(`${z.branchId}::${z.name.trim().toLowerCase()}`);
    return byName || direct || { ordersCount: 0, revenue: 0 };
  };

  const filteredDeliveryZones = useMemo(() => {
    const q = zoneSearch.trim().toLowerCase();
    return scopedDeliveryZones
      .filter((z) => effectiveZoneBranchFilter === 'all' || z.branchId === effectiveZoneBranchFilter)
      .filter((z) => {
        if (zoneStatusFilter === 'active') return z.active !== false;
        if (zoneStatusFilter === 'inactive') return z.active === false;
        return true;
      })
      .filter((z) =>
        matchesGeoFilter(
          {
            governorate: z.governorate,
            district: z.district,
            village: z.village || z.name,
            deliveryZoneId: z.id,
          },
          zoneGeoFilter,
          scopedDeliveryZones
        )
      )
      .filter((z) => {
        if (!q) return true;
        const brName = branches.find((b) => b.id === z.branchId)?.name || '';
        return (
          z.name.toLowerCase().includes(q) ||
          (z.village || '').toLowerCase().includes(q) ||
          (z.governorate || '').toLowerCase().includes(q) ||
          (z.district || '').toLowerCase().includes(q) ||
          (z.code || '').toLowerCase().includes(q) ||
          brName.toLowerCase().includes(q) ||
          (z.accountCode || '').toLowerCase().includes(q) ||
          (z.accountName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const brCmp = String(a.branchId).localeCompare(String(b.branchId));
        if (brCmp !== 0) return brCmp;
        const govCmp = String(a.governorate || '').localeCompare(String(b.governorate || ''), 'ar');
        if (govCmp !== 0) return govCmp;
        const distCmp = String(a.district || '').localeCompare(String(b.district || ''), 'ar');
        if (distCmp !== 0) return distCmp;
        return (a.village || a.name).localeCompare(b.village || b.name, 'ar');
      });
  }, [branches, effectiveZoneBranchFilter, scopedDeliveryZones, zoneGeoFilter, zoneSearch, zoneStatusFilter]);

  const zoneKpis = useMemo(() => {
    const activeCount = scopedDeliveryZones.filter((z) => z.active !== false).length;
    const avgFee =
      scopedDeliveryZones.length > 0
        ? scopedDeliveryZones.reduce((s, z) => s + Number(z.fee || 0), 0) / scopedDeliveryZones.length
        : 0;
    const totalDeliveryRevenue = scopedDeliveryZones.reduce(
      (s, z) => s + getZoneMetrics(z).revenue,
      0
    );
    return {
      total: scopedDeliveryZones.length,
      activeCount,
      avgFee,
      totalDeliveryRevenue,
    };
  }, [scopedDeliveryZones, zoneRealizedStats]);

  const visibleCustomers = useMemo(() => {
    if (!isSalesRep) return customers;
    if (!linkedSalesRepId) return [];
    return customers.filter((c) => c.salesRepId === linkedSalesRepId);
  }, [customers, isSalesRep, linkedSalesRepId]);

  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    const list = visibleCustomers
      .filter((c) => matchesGeoFilter(c, custGeoFilter, storeDeliveryZones))
      .filter((c) => {
        if (!q) return true;
        const resolved = resolveEntityGeo(c, storeDeliveryZones);
        const geoStr = formatGeoPath(resolved).toLowerCase();
        return (
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.accountNumber || '').toLowerCase().includes(q) ||
          (c.address || '').toLowerCase().includes(q) ||
          geoStr.includes(q) ||
          (c.salesRepName || '').toLowerCase().includes(q)
        );
      });
    return [...list].sort((a, b) => {
      switch (custSort) {
        case 'points_desc':
          return b.loyaltyPoints - a.loyaltyPoints;
        case 'newest':
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'name_asc':
          return a.name.localeCompare(b.name, 'ar');
        case 'spent_desc':
        default:
          return b.totalSpent - a.totalSpent;
      }
    });
  }, [custGeoFilter, custSearch, custSort, storeDeliveryZones, visibleCustomers]);

  const customerStats = useMemo(() => {
    const count = visibleCustomers.length;
    const totalPoints = visibleCustomers.reduce((s, c) => s + c.loyaltyPoints, 0);
    const totalSpent = visibleCustomers.reduce((s, c) => s + c.totalSpent, 0);
    const avgSpent = count > 0 ? totalSpent / count : 0;
    return { count, totalPoints, totalSpent, avgSpent };
  }, [visibleCustomers]);

  const openNewProductModal = () => {
    const uniqueBarcode = `629${Math.floor(1000000000 + Math.random() * 8999999999)}`;
    const defaultBranchIds = scopedBranches.map((b) => b.id);
    const defaultWhIds = defaultBranchIds
      .map((bId) => resolveDefaultWarehouseForBranch(warehouses, bId)?.id)
      .filter((id): id is string => Boolean(id));
    const initStockByWh: Record<string, number> = {};
    warehouses.forEach((w) => {
      if (defaultBranchIds.includes(w.branchId)) {
        initStockByWh[w.id] = 0;
      }
    });
    const initStockByBranch = defaultBranchIds.reduce((acc, bId) => {
      return { ...acc, [bId]: 0 };
    }, {} as Record<string, number>);

    const initialVarId = `var_${Date.now().toString(36)}`;
    setEditingProduct({
      id: `prd_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      categoryId: categories[0]?.id || '',
      name: '',
      nameEn: '',
      imageUrl: '',
      imageUrls: [],
      branchIds: defaultBranchIds,
      warehouseIds: defaultWhIds,
      isStockable: true,
      active: true,
      variants: [
        {
          id: initialVarId,
          sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
          barcode: uniqueBarcode,
          name: 'حبة قياسية',
          unitId: units[0]?.id || '',
          cost: 0,
          price: 0,
          stockByBranch: initStockByBranch,
          stockByWarehouse: initStockByWh,
          lowStockThreshold: currentTenant.settings.lowStockDefaultThreshold,
          salesRepCommission: 0,
          showInStore: true,
          isFeatured: false,
        },
      ],
    });
    setProductModalTab('basic');
    setExpandedVariantId(initialVarId);
    setImageUploadError('');
    setImageUploadNotice('');
    setShowProductModal(true);
  };

  const handleProductImageFilesChange = async (fileList: FileList | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0 || !canCatalog || !editingProduct) return;

    setImageUploadError('');
    setImageUploadNotice('');
    setImageUploading(true);

    try {
      let workingImages = normalizeProductImages(editingProduct);
      let adaptiveNoticeShown = '';

      for (const file of files) {
        if (workingImages.length >= MAX_PRODUCT_IMAGES_PER_PRODUCT) {
          const capMsg = `الحد الأقصى ${MAX_PRODUCT_IMAGES_PER_PRODUCT} صور لكل منتج — يمكنك إزالة صورة أو تعيين صورة أخرى كرئيسية.`;
          setImageUploadError(capMsg);
          notifyToast('warning', capMsg);
          break;
        }

        const currentStats = getCatalogImageQuotaStats(products, {
          overrideProductId: editingProduct.id,
          overrideImages: workingImages,
        });

        if (currentStats.isLimitReached) {
          const quotaMsg =
            currentStats.limitReason === 'bytes'
              ? `تم بلوغ سقف مساحة صور الكتالوج (7.5 MB). أزل صوراً غير مستخدمة لتحرير مساحة — يمكنك حفظ المنتج بدون صورة جديدة.`
              : `تم بلوغ الحد الأقصى لصور الكتالوج (${MAX_CATALOG_IMAGE_COUNT} صورة). أزل صوراً غير مستخدمة لإضافة صور جديدة — يمكنك حفظ المنتج بدون صورة.`;
          setImageUploadError(quotaMsg);
          notifyToast('warning', quotaMsg);
          break;
        }

        try {
          let compressed = await compressProductImageFile(file, {
            existingImageCount: currentStats.totalCount,
            existingTotalBytes: currentStats.totalBytes,
          });

          // If this image would push tenant over 7.5 MB in non-emergency profile, retry in emergency profile first
          if (
            currentStats.totalBytes + compressed.dataUrlBytes > MAX_CATALOG_IMAGE_BYTES &&
            compressed.profile !== 'emergency'
          ) {
            compressed = await compressProductImageFile(file, {
              existingImageCount: currentStats.totalCount,
              existingTotalBytes: CATALOG_IMAGE_WARNING_BYTES,
            });
          }

          if (currentStats.totalBytes + compressed.dataUrlBytes > MAX_CATALOG_IMAGE_BYTES) {
            const overflowMsg =
              'حجم هذه الصورة يتجاوز المساحة المتبقية من سقف الكتالوج (7.5 MB). أزل صوراً حالية أولاً أو احفظ المنتج بدونها.';
            setImageUploadError(overflowMsg);
            notifyToast('warning', overflowMsg);
            break;
          }

          if (workingImages.includes(compressed.dataUrl)) {
            continue;
          }

          workingImages = [...workingImages, compressed.dataUrl].slice(0, MAX_PRODUCT_IMAGES_PER_PRODUCT);
          setEditingProduct((prev) =>
            prev
              ? {
                  ...prev,
                  imageUrls: workingImages,
                  imageUrl: workingImages[0] || '',
                }
              : prev
          );

          if (compressed.notice) {
            adaptiveNoticeShown = compressed.notice;
            setImageUploadNotice(compressed.notice);
          }

          notifyToast(
            'success',
            `تم تجهيز الصورة (${Math.round(compressed.byteSize / 1024)} KB)${
              compressed.notice ? ` — ${compressed.notice}` : ''
            }.`
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'يرجى استخدام JPG أو PNG';
          setImageUploadError(msg);
          notifyToast('warning', `${msg} — يمكنك حفظ المنتج بدون صورة.`);
        }
      }

      if (adaptiveNoticeShown) {
        setImageUploadNotice(adaptiveNoticeShown);
      }
    } finally {
      setImageUploading(false);
      if (productImageInputRef.current) {
        productImageInputRef.current.value = '';
      }
    }
  };

  const setPrimaryProductImage = (index: number) => {
    if (!editingProduct) return;
    const imgs = normalizeProductImages(editingProduct);
    if (index <= 0 || index >= imgs.length) return;
    const next = [imgs[index], ...imgs.filter((_, i) => i !== index)];
    setEditingProduct({
      ...editingProduct,
      imageUrls: next,
      imageUrl: next[0] || '',
    });
  };

  const removeProductImageAt = (index: number) => {
    if (!editingProduct) return;
    const imgs = normalizeProductImages(editingProduct);
    const next = imgs.filter((_, i) => i !== index);
    setImageUploadError('');
    setEditingProduct({
      ...editingProduct,
      imageUrls: next,
      imageUrl: next[0] || '',
    });
  };

  const clearAllProductImages = () => {
    if (!editingProduct) return;
    setImageUploadError('');
    setImageUploadNotice('');
    setEditingProduct({
      ...editingProduct,
      imageUrls: [],
      imageUrl: '',
    });
  };

  const addVariantToEditing = () => {
    if (!editingProduct) return;
    const uniqueBarcode = `629${Math.floor(1000000000 + Math.random() * 8999999999)}`;
    const initStockByWh: Record<string, number> = {};
    warehouses.forEach((w) => {
      if (editingProduct.branchIds.includes(w.branchId)) {
        initStockByWh[w.id] = 0;
      }
    });
    const initStockByBranch = editingProduct.branchIds.reduce((acc, bId) => {
      return { ...acc, [bId]: 0 };
    }, {} as Record<string, number>);
    const newVar: ProductVariant = {
      id: `var_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: uniqueBarcode,
      name: 'تباين جديد',
      unitId: units[0]?.id || '',
      cost: 0,
      price: 0,
      stockByBranch: initStockByBranch,
      stockByWarehouse: initStockByWh,
      lowStockThreshold: currentTenant.settings.lowStockDefaultThreshold,
      salesRepCommission: 0,
      showInStore: true,
      isFeatured: false,
    };
    setEditingProduct({ ...editingProduct, variants: [...editingProduct.variants, newVar] });
    setExpandedVariantId(newVar.id);
    setProductModalTab('variants');
  };

  const renderDeleteButton = (key: string, onConfirm: () => void, label = 'حذف') => {
    if (confirmDeleteKey === key) {
      return (
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onConfirm();
              setConfirmDeleteKey(null);
            }}
            className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-700"
          >
            تأكيد الحذف
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteKey(null)}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
          >
            إلغاء
          </button>
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setConfirmDeleteKey(key)}
        className="text-rose-600 hover:underline inline-flex items-center gap-1 font-semibold"
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>{label}</span>
      </button>
    );
  };

  const handleDownloadExcelTemplate = async () => {
    const sampleCat1 = categories[0]?.name || 'مشروبات وعصائر';
    const sampleCat2 = categories[1]?.name || sampleCat1;
    const sampleUnit1 = units[0]?.name || 'حبة';
    const sampleUnit2 = units.find((u) => u.name.includes('كيلو'))?.name || sampleUnit1;

    const templateRows = [
      {
        'اسم المنتج': 'عصير تفاح طبيعي',
        'الاسم الانجليزي': 'Natural Apple Juice',
        'الفئة': sampleCat1,
        'اسم التباين': 'عبوة 250 مل',
        'الوحدة': sampleUnit1,
        'الباركود': '6291002003001',
        'SKU': 'APL-250',
        'التكلفة': 0.25,
        'سعر البيع': 0.45,
        'الرصيد الافتتاحي': 40,
        'حد التنبيه': 10,
        'منتج ميزان (نعم/لا)': 'لا',
        'الحالة (نشط/متوقف)': 'نشط',
      },
      {
        'اسم المنتج': 'عصير تفاح طبيعي',
        'الاسم الانجليزي': 'Natural Apple Juice',
        'الفئة': sampleCat1,
        'اسم التباين': 'عبوة 1 لتر',
        'الوحدة': sampleUnit1,
        'الباركود': '6291002003002',
        'SKU': 'APL-1000',
        'التكلفة': 0.75,
        'سعر البيع': 1.25,
        'الرصيد الافتتاحي': 24,
        'حد التنبيه': 6,
        'منتج ميزان (نعم/لا)': 'لا',
        'الحالة (نشط/متوقف)': 'نشط',
      },
      {
        'اسم المنتج': 'طماطم طازجة محلية',
        'الاسم الانجليزي': 'Fresh Local Tomatoes',
        'الفئة': sampleCat2,
        'اسم التباين': 'بالكيلو',
        'الوحدة': sampleUnit2,
        'الباركود': '200105',
        'SKU': 'TOM-KG',
        'التكلفة': 0.35,
        'سعر البيع': 0.65,
        'الرصيد الافتتاحي': 30,
        'حد التنبيه': 5,
        'منتج ميزان (نعم/لا)': 'نعم',
        'الحالة (نشط/متوقف)': 'نشط',
      },
    ];

    const refRows = [
      ...categories.map((c) => ({ 'النوع': 'فئة', 'الاسم المعتمد': c.name })),
      ...units.map((u) => ({ 'النوع': 'وحدة قياس', 'الاسم المعتمد': u.name, 'الاختصار': u.shortName })),
    ];

    const templateHeaders = [
      'اسم المنتج',
      'الاسم الانجليزي',
      'الفئة',
      'اسم التباين',
      'الوحدة',
      'الباركود',
      'SKU',
      'التكلفة',
      'سعر البيع',
      'الرصيد الافتتاحي',
      'حد التنبيه',
      'منتج ميزان (نعم/لا)',
      'الحالة (نشط/متوقف)',
    ];
    const templateMatrix = templateRows.map((row) =>
      templateHeaders.map((h) => (row as Record<string, string | number>)[h] ?? '')
    );

    const refHeaders = ['النوع', 'الاسم المعتمد', 'الاختصار'];
    const refMatrix = refRows.map((row) => [
      row['النوع'] ?? '',
      row['الاسم المعتمد'] ?? '',
      (row as { 'الاختصار'?: string })['الاختصار'] ?? '',
    ]);

    await exportStyledExcelWorkbook({
      filename: `products-template-${currentTenant.slug}.xlsx`,
      title: 'نموذج استيراد المنتجات والتباينات',
      context: {
        companyName: currentTenant.name,
        branchName: currentBranch.name,
        currency: currentTenant.settings.currency,
        decimals: currentTenant.settings.decimals,
      },
      sheets: [
        {
          name: 'المنتجات_والتباينات',
          title: 'نموذج استيراد المنتجات والتباينات',
          subtitle: 'أضف صفاً لكل منتج أو تباين — احتفظ برؤوس الأعمدة كما هي ثم ارفع الملف للاستيراد المباشر',
          headers: templateHeaders,
          rows: templateMatrix,
          includeTotalsRow: false,
          footerNote: 'يمكنك حذف الصفوف التوضيحية أعلاه وإدخال أصنافك الفعلية، ثم حفظ الملف ورفعه في شاشة الاستيراد.',
        },
        {
          name: 'مرجع_الفئات_والوحدات',
          title: 'مرجع الفئات ووحدات القياس المعتمدة',
          subtitle: 'استخدم نفس الأسماء المعتمدة أدناه في ورقة المنتجات والتباينات لضمان الربط الدقيق',
          headers: refHeaders,
          rows: refMatrix,
          includeTotalsRow: false,
          footerNote: `عدد الفئات: ${categories.length}  |  عدد وحدات القياس: ${units.length}`,
        },
      ],
    });
    notifyToast('success', 'تم تنزيل نموذج الإكسيل المنسق بنجاح.');
  };

  const getCellValue = (row: Record<string, unknown>, keys: string[]): string => {
    const entries = Object.entries(row);
    for (const key of keys) {
      const normalizedTarget = key.trim().toLowerCase();
      const hit = entries.find(([k]) => k.trim().toLowerCase() === normalizedTarget);
      if (hit && hit[1] !== undefined && hit[1] !== null && String(hit[1]).trim() !== '') {
        return String(hit[1]).trim();
      }
    }
    return '';
  };

  const handleExcelFileChange = async (file: File | null) => {
    if (!file) return;
    setImportError('');
    setImportFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const rawRows = await readExcelFileRows(buffer, file.name);
      if (rawRows.length === 0) {
        setImportError('الملف فارغ أو لا يحتوي على صفوف بيانات صالحة.');
        setImportRows([]);
        return;
      }

      const parsed: ParsedExcelRow[] = [];
      rawRows.forEach((raw, idx) => {
        const productName = getCellValue(raw, ['اسم المنتج', 'المنتج', 'product', 'product name', 'name']);
        if (!productName) return;

        const productNameEn = getCellValue(raw, ['الاسم الانجليزي', 'الاسم بالإنجليزية', 'name en', 'english name', 'nameen']);
        const categoryName = getCellValue(raw, ['الفئة', 'التصنيف', 'category']) || categories[0]?.name || 'عام';
        const variantName = getCellValue(raw, ['اسم التباين', 'التباين', 'variant', 'variant name']) || 'حبة قياسية';
        const unitName = getCellValue(raw, ['الوحدة', 'وحدة القياس', 'unit']) || units[0]?.name || 'حبة';
        const normalizeDigits = (val: string) =>
          val
            .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
        const parseNum = (val: string) => {
          const cleaned = normalizeDigits(val).replace(/٬/g, '').replace(/,/g, '.').trim();
          const n = parseFloat(cleaned);
          return Number.isFinite(n) ? n : 0;
        };
        const normalizeBarcode = (val: string) => {
          const trimmed = normalizeDigits(val).trim();
          if (!trimmed) return '';
          if (/^\d+(\.\d+)?e\+\d+$/i.test(trimmed)) {
            const num = Number(trimmed);
            if (Number.isFinite(num)) return num.toFixed(0);
          }
          return trimmed.replace(/\.0+$/, '');
        };

        const barcodeRaw = normalizeBarcode(getCellValue(raw, ['الباركود', 'barcode']));
        const skuRaw = getCellValue(raw, ['sku', 'رمز الصنف', 'الكود']);
        const costRaw = parseNum(getCellValue(raw, ['التكلفة', 'سعر التكلفة', 'cost']));
        const priceRaw = parseNum(getCellValue(raw, ['سعر البيع', 'السعر', 'price']));
        const stockRaw = parseNum(getCellValue(raw, ['الرصيد الافتتاحي', 'الرصيد', 'الكمية', 'stock', 'qty']));
        const thresholdRaw =
          parseNum(getCellValue(raw, ['حد التنبيه', 'الحد الأدنى', 'threshold'])) ||
          currentTenant.settings.lowStockDefaultThreshold;
        const weightedVal = getCellValue(raw, ['منتج ميزان (نعم/لا)', 'منتج ميزان', 'ميزان', 'weighted']).toLowerCase();
        const isWeighted = ['نعم', 'yes', 'true', '1'].includes(weightedVal);
        const statusVal = getCellValue(raw, ['الحالة (نشط/متوقف)', 'الحالة', 'active', 'status']).toLowerCase();
        const active = !['متوقف', 'inactive', 'no', 'false', '0', 'لا'].includes(statusVal);

        const barcode = barcodeRaw || `629${Math.floor(1000000000 + Math.random() * 8999999999)}`;
        const sku = skuRaw || `SKU-${Math.floor(1000 + Math.random() * 9000)}`;

        const existingByProd = products.find(
          (p) => p.name.trim().toLowerCase() === productName.toLowerCase()
        );
        const existingVar = products.some((p) =>
          p.variants.some(
            (v) =>
              (barcodeRaw && v.barcode.toLowerCase() === barcodeRaw.toLowerCase()) ||
              (skuRaw && v.sku.toLowerCase() === skuRaw.toLowerCase())
          )
        );

        const actionLabel: ParsedExcelRow['actionLabel'] = existingVar
          ? 'تحديث تباين'
          : existingByProd
          ? 'إضافة تباين'
          : 'منتج جديد';

        parsed.push({
          rowIndex: idx + 2,
          productName,
          productNameEn,
          categoryName,
          variantName,
          unitName,
          barcode,
          sku,
          cost: Math.max(0, Number(costRaw.toFixed(currentTenant.settings.decimals))),
          price: Math.max(0, Number(priceRaw.toFixed(currentTenant.settings.decimals))),
          stock: Math.max(0, Number(stockRaw.toFixed(3))),
          lowStockThreshold: Math.max(0, thresholdRaw),
          isWeighted,
          active,
          variantUnitsJson: isMultiUnitEnabled(currentTenant.settings)
            ? getCellValue(raw, ['variant_units_json', 'وحدات التباين'])
            : undefined,
          actionLabel,
        });
      });

      if (parsed.length === 0) {
        setImportError('لم يتم العثور على أعمدة صالحة تحتوي على "اسم المنتج". يرجى استخدام النموذج المعتمد.');
      }
      setImportRows(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error && err.message.includes('.xls')
          ? err.message
          : 'تعذر قراءة الملف. تأكد من أنه ملف Excel (.xlsx) أو CSV صالح.'
      );
      setImportRows([]);
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleConfirmExcelImport = () => {
    if (importRows.length === 0) return;
    const targetBranches = isSuperAdmin
      ? importBranchIds.length > 0
        ? importBranchIds
        : [currentBranch.id]
      : [currentBranch.id];

    const workingProducts: Product[] = structuredClone(products);
    const createdCats: Category[] = [];
    const createdUnits: Unit[] = [];

    const resolveCategoryId = (name: string): string => {
      const normalized = name.trim().toLowerCase();
      const found =
        categories.find((c) => c.name.trim().toLowerCase() === normalized) ||
        createdCats.find((c) => c.name.trim().toLowerCase() === normalized);
      if (found) return found.id;
      const newCat: Category = {
        id: `cat_${Date.now().toString(36)}_${createdCats.length + 1}`,
        tenantId: currentTenant.id,
        parentId: null,
        name: name.trim(),
        sortOrder: categories.length + createdCats.length + 1,
      };
      createdCats.push(newCat);
      return newCat.id;
    };

    const resolveUnitId = (name: string): string => {
      const normalized = name.trim().toLowerCase();
      const found =
        units.find(
          (u) => u.name.trim().toLowerCase() === normalized || u.shortName.trim().toLowerCase() === normalized
        ) ||
        createdUnits.find((u) => u.name.trim().toLowerCase() === normalized);
      if (found) return found.id;
      const newUnit: Unit = {
        id: `unit_${Date.now().toString(36)}_${createdUnits.length + 1}`,
        tenantId: currentTenant.id,
        name: name.trim(),
        shortName: name.trim().slice(0, 8),
      };
      createdUnits.push(newUnit);
      return newUnit.id;
    };

    let addedCount = 0;
    let updatedCount = 0;

    for (const row of importRows) {
      const categoryId = resolveCategoryId(row.categoryName);
      const unitId = resolveUnitId(row.unitName);

      // 1) Try finding existing variant by barcode or sku
      let matchedProd = workingProducts.find((p) =>
        p.variants.some(
          (v) =>
            v.barcode.toLowerCase() === row.barcode.toLowerCase() ||
            v.sku.toLowerCase() === row.sku.toLowerCase()
        )
      );

      if (matchedProd) {
        const targetWhIds = targetBranches
          .map((bId) => resolveDefaultWarehouseForBranch(warehouses, bId)?.id)
          .filter((id): id is string => Boolean(id));
        matchedProd.branchIds = Array.from(new Set([...matchedProd.branchIds, ...targetBranches]));
        matchedProd.warehouseIds = Array.from(new Set([...(matchedProd.warehouseIds || []), ...targetWhIds]));
        matchedProd.categoryId = categoryId;
        if (row.productNameEn) matchedProd.nameEn = row.productNameEn;
        matchedProd.active = row.active;
        matchedProd.variants = matchedProd.variants.map((v) => {
          const isMatch =
            v.barcode.toLowerCase() === row.barcode.toLowerCase() ||
            v.sku.toLowerCase() === row.sku.toLowerCase();
          if (!isMatch) return v;
          const nextStockByWh = { ...(v.stockByWarehouse || {}) };
          const nextStock = { ...v.stockByBranch };
          targetBranches.forEach((bId) => {
            const defWh = resolveDefaultWarehouseForBranch(warehouses, bId);
            if (defWh) {
              nextStockByWh[defWh.id] = row.stock;
              const sum = warehouses
                .filter((w) => w.branchId === bId)
                .reduce((s, w) => s + Number(nextStockByWh[w.id] || 0), 0);
              nextStock[bId] = roundQty(sum);
            } else {
              nextStock[bId] = row.stock;
            }
          });
          const importedUnits = isMultiUnitEnabled(currentTenant.settings)
            ? parseVariantUnitsFromCsv(
                row.variantUnitsJson,
                { id: v.id, unitId, barcode: row.barcode || v.barcode },
                new Set([...units.map((u) => u.id), ...createdUnits.map((u) => u.id)])
              )
            : undefined;
          return {
            ...v,
            name: row.variantName,
            unitId,
            cost: row.cost,
            price: row.price,
            lowStockThreshold: row.lowStockThreshold,
            isWeighable: row.isWeighted,
            stockByBranch: nextStock,
            stockByWarehouse: nextStockByWh,
            ...(importedUnits ? { variantUnits: importedUnits } : {}),
          };
        });
        updatedCount += 1;
        continue;
      }

      // 2) Try matching product by exact product name (to group multiple variants under one product)
      matchedProd = workingProducts.find(
        (p) => p.name.trim().toLowerCase() === row.productName.trim().toLowerCase()
      );

      const newStockMap: Record<string, number> = {};
      const newStockWhMap: Record<string, number> = {};
      const targetWhIds: string[] = [];
      targetBranches.forEach((bId) => {
        newStockMap[bId] = row.stock;
        const defWh = resolveDefaultWarehouseForBranch(warehouses, bId);
        if (defWh) {
          newStockWhMap[defWh.id] = row.stock;
          targetWhIds.push(defWh.id);
        }
      });

      const newVarId = `var_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const parsedNewUnits = isMultiUnitEnabled(currentTenant.settings)
        ? parseVariantUnitsFromCsv(
            row.variantUnitsJson,
            { id: newVarId, unitId, barcode: row.barcode },
            new Set([...units.map((u) => u.id), ...createdUnits.map((u) => u.id)])
          )
        : undefined;
      const newVariant: ProductVariant = {
        id: newVarId,
        sku: row.sku,
        barcode: row.barcode,
        name: row.variantName,
        unitId,
        cost: row.cost,
        price: row.price,
        stockByBranch: newStockMap,
        stockByWarehouse: newStockWhMap,
        lowStockThreshold: row.lowStockThreshold,
        isWeighable: row.isWeighted,
        ...(parsedNewUnits ? { variantUnits: parsedNewUnits } : {}),
      };

      if (matchedProd) {
        matchedProd.branchIds = Array.from(new Set([...matchedProd.branchIds, ...targetBranches]));
        matchedProd.warehouseIds = Array.from(new Set([...(matchedProd.warehouseIds || []), ...targetWhIds]));
        if (row.productNameEn && !matchedProd.nameEn) matchedProd.nameEn = row.productNameEn;
        matchedProd.variants.push(newVariant);
        addedCount += 1;
      } else {
        const newProduct: Product = {
          id: `prd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          tenantId: currentTenant.id,
          categoryId,
          name: row.productName,
          nameEn: row.productNameEn || undefined,
          branchIds: [...targetBranches],
          warehouseIds: Array.from(new Set(targetWhIds)),
          isStockable: true,
          active: row.active,
          variants: [newVariant],
        };
        workingProducts.unshift(newProduct);
        addedCount += 1;
      }
    }

    importProductsBulk({
      nextProducts: workingProducts,
      newCategories: createdCats,
      newUnits: createdUnits,
      addedCount,
      updatedCount,
    });
    setShowImportModal(false);
    setImportRows([]);
    setImportFileName('');
  };

  // ==================== DELIVERY ZONES CRUD & EXCEL ====================
  const handleAddGovernorate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeGeoLabel(newGovName);
    if (!clean) return;
    const exists = effectiveHierarchy.governorates.some(
      (g) => g.name.toLowerCase() === clean.toLowerCase()
    );
    if (exists) {
      notifyToast('warning', 'المحافظة مسجلة بالفعل.');
      return;
    }
    const newGov = {
      id: `gov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: clean,
    };
    saveDeliveryHierarchy({
      ...effectiveHierarchy,
      governorates: [...effectiveHierarchy.governorates, newGov],
    });
    setSelectedMgmtGovId(newGov.id);
    if (!zoneGov) setZoneGov(clean);
    setNewGovName('');
    notifyToast('success', `تمت إضافة محافظة "${clean}".`);
  };

  const handleAddDistrict = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeGeoLabel(newDistName);
    const parentGov = effectiveHierarchy.governorates.find((g) => g.id === selectedMgmtGovId);
    if (!clean || !parentGov) {
      notifyToast('warning', 'اختر المحافظة أولاً ثم أدخل اسم المركز أو المدينة.');
      return;
    }
    const exists = effectiveHierarchy.districts.some(
      (d) => d.governorateId === parentGov.id && d.name.toLowerCase() === clean.toLowerCase()
    );
    if (exists) {
      notifyToast('warning', 'المركز / المدينة مسجل بالفعل تحت هذه المحافظة.');
      return;
    }
    const newDist = {
      id: `dist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      governorateId: parentGov.id,
      name: clean,
    };
    saveDeliveryHierarchy({
      ...effectiveHierarchy,
      districts: [...effectiveHierarchy.districts, newDist],
    });
    if (!zoneGov) setZoneGov(parentGov.name);
    if (!zoneDist) setZoneDist(clean);
    setNewDistName('');
    notifyToast('success', `تمت إضافة "${clean}" تحت محافظة "${parentGov.name}".`);
  };

  const handleDeleteGovernorate = (govId: string) => {
    const targetGov = effectiveHierarchy.governorates.find((g) => g.id === govId);
    if (!targetGov) return;
    const hasZones = storeDeliveryZones.some(
      (z) => normalizeGeoLabel(z.governorate).toLowerCase() === targetGov.name.toLowerCase()
    );
    if (hasZones) {
      notifyToast('warning', 'لا يمكن حذف المحافظة لوجود قرى/مناطق مرتبطة بها حالياً.');
      return;
    }
    saveDeliveryHierarchy({
      governorates: effectiveHierarchy.governorates.filter((g) => g.id !== govId),
      districts: effectiveHierarchy.districts.filter((d) => d.governorateId !== govId),
    });
    notifyToast('info', `تم حذف محافظة "${targetGov.name}".`);
  };

  const handleDeleteDistrict = (distId: string) => {
    const targetDist = effectiveHierarchy.districts.find((d) => d.id === distId);
    if (!targetDist) return;
    const parentGov = effectiveHierarchy.governorates.find((g) => g.id === targetDist.governorateId);
    const hasZones = storeDeliveryZones.some(
      (z) =>
        normalizeGeoLabel(z.district).toLowerCase() === targetDist.name.toLowerCase() &&
        (!parentGov || normalizeGeoLabel(z.governorate).toLowerCase() === parentGov.name.toLowerCase())
    );
    if (hasZones) {
      notifyToast('warning', 'لا يمكن حذف المركز/المدينة لوجود قرى/مناطق مرتبطة به.');
      return;
    }
    saveDeliveryHierarchy({
      ...effectiveHierarchy,
      districts: effectiveHierarchy.districts.filter((d) => d.id !== distId),
    });
    notifyToast('info', `تم حذف "${targetDist.name}".`);
  };

  const handleSaveParentRename = () => {
    if (!editingParentItem) return;
    const clean = normalizeGeoLabel(editingParentItem.name);
    if (!clean) return;
    if (editingParentItem.kind === 'gov') {
      const oldGov = effectiveHierarchy.governorates.find((g) => g.id === editingParentItem.id);
      if (!oldGov) return;
      saveDeliveryHierarchy({
        ...effectiveHierarchy,
        governorates: effectiveHierarchy.governorates.map((g) =>
          g.id === oldGov.id ? { ...g, name: clean } : g
        ),
      });
      const updatedZones = storeDeliveryZones.map((z) =>
        normalizeGeoLabel(z.governorate).toLowerCase() === oldGov.name.toLowerCase()
          ? { ...z, governorate: clean, updatedAt: new Date().toISOString() }
          : z
      );
      if (updatedZones.some((z, idx) => z !== storeDeliveryZones[idx])) {
        importStoreDeliveryZonesBulk(updatedZones);
      }
      if (normalizeGeoLabel(zoneGov).toLowerCase() === oldGov.name.toLowerCase()) setZoneGov(clean);
    } else {
      const oldDist = effectiveHierarchy.districts.find((d) => d.id === editingParentItem.id);
      if (!oldDist) return;
      const parentGov = effectiveHierarchy.governorates.find((g) => g.id === oldDist.governorateId);
      saveDeliveryHierarchy({
        ...effectiveHierarchy,
        districts: effectiveHierarchy.districts.map((d) =>
          d.id === oldDist.id ? { ...d, name: clean } : d
        ),
      });
      const updatedZones = storeDeliveryZones.map((z) =>
        normalizeGeoLabel(z.district).toLowerCase() === oldDist.name.toLowerCase() &&
        (!parentGov || normalizeGeoLabel(z.governorate).toLowerCase() === parentGov.name.toLowerCase())
          ? { ...z, district: clean, updatedAt: new Date().toISOString() }
          : z
      );
      if (updatedZones.some((z, idx) => z !== storeDeliveryZones[idx])) {
        importStoreDeliveryZonesBulk(updatedZones);
      }
      if (normalizeGeoLabel(zoneDist).toLowerCase() === oldDist.name.toLowerCase()) setZoneDist(clean);
    }
    setEditingParentItem(null);
    notifyToast('success', 'تم تحديث الاسم وتعميمه على المناطق المرتبطة.');
  };

  const resetZoneForm = () => {
    setEditingZoneId(null);
    setZoneBranchId(isSuperAdmin ? effectiveZoneBranchFilter !== 'all' ? effectiveZoneBranchFilter : currentBranch.id : currentBranch.id);
    setZoneCode('');
    setZoneName('');
    setZoneFee('1');
    setZoneMins('45');
    setZoneMinOrder('0');
    setZoneFreeThreshold('0');
    setZoneActive(true);
    setZonePanelView('zones');
  };

  const handleSaveZone = (e: React.FormEvent) => {
    e.preventDefault();
    const targetBranchId = isSuperAdmin ? zoneBranchId || currentBranch.id : currentBranch.id;
    const cleanGov = normalizeGeoLabel(zoneGov);
    const cleanDist = normalizeGeoLabel(zoneDist);
    const cleanVillage = normalizeGeoLabel(zoneName);
    if (!cleanGov || !cleanDist) {
      notifyToast('warning', 'يرجى تحديد المحافظة والمركز / المدينة قبل حفظ القرية أو المنطقة.');
      return;
    }
    if (!cleanVillage) {
      notifyToast('warning', 'يرجى إدخال اسم القرية أو المنطقة (المستوى الثالث).');
      return;
    }
    const feeNum = Math.max(0, Number(zoneFee || 0));
    const minsNum = Math.max(5, Math.round(Number(zoneMins || 45)));
    const minOrderNum = Math.max(0, Number(zoneMinOrder || 0));
    const freeThresholdNum = Math.max(0, Number(zoneFreeThreshold || 0));

    const nextHierarchy = mergeHierarchyWithNames(effectiveHierarchy, [
      { governorate: cleanGov, district: cleanDist },
    ]);
    saveDeliveryHierarchy(nextHierarchy);
    const govObj = nextHierarchy.governorates.find((g) => g.name.toLowerCase() === cleanGov.toLowerCase());
    const distObj = nextHierarchy.districts.find(
      (d) => d.governorateId === govObj?.id && d.name.toLowerCase() === cleanDist.toLowerCase()
    );

    const payload: StoreDeliveryZone = {
      id: editingZoneId || `zone_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      tenantId: currentTenant.id,
      branchId: targetBranchId,
      code: zoneCode.trim() || undefined,
      governorateId: govObj?.id,
      governorate: cleanGov,
      districtId: distObj?.id,
      district: cleanDist,
      village: cleanVillage,
      name: cleanVillage,
      fee: Number(feeNum.toFixed(currentTenant.settings.decimals)),
      estimatedMinutes: minsNum,
      minOrderAmount: minOrderNum > 0 ? Number(minOrderNum.toFixed(currentTenant.settings.decimals)) : undefined,
      freeDeliveryThreshold:
        freeThresholdNum > 0 ? Number(freeThresholdNum.toFixed(currentTenant.settings.decimals)) : undefined,
      accountId: protectedDeliveryAccount.id,
      accountCode: protectedDeliveryAccount.code,
      accountName: protectedDeliveryAccount.name,
      active: zoneActive,
      updatedAt: new Date().toISOString(),
    };
    upsertStoreDeliveryZone(payload);
    notifyToast(
      'success',
      editingZoneId
        ? 'تم تحديث القرية/المنطقة مع حفظ الربط المحاسبي الآلي.'
        : 'تمت إضافة القرية/المنطقة وربطها آلياً بحساب إيراد التوصيل.'
    );
    resetZoneForm();
  };

  const handleExportZonesExcel = async () => {
    const headers = [
      'الفرع',
      'المحافظة',
      'المركز / المدينة',
      'كود المنطقة',
      'القرية / المنطقة',
      'رسوم التوصيل',
      'مدة التوصيل (دقيقة)',
      'الحد الأدنى للطلب',
      'حد التوصيل المجاني',
      'كود الحساب المحاسبي',
      'الحساب المحاسبي',
      'الطلبات المحققة',
      'إيرادات التوصيل المحققة',
      'الحالة',
    ];
    const rows = filteredDeliveryZones.map((z) => {
      const br = branches.find((b) => b.id === z.branchId);
      const metrics = getZoneMetrics(z);
      return [
        br?.name || z.branchId,
        z.governorate || '—',
        z.district || '—',
        z.code || '—',
        getZoneVillageName(z),
        Number(z.fee || 0),
        Number(z.estimatedMinutes || 45),
        Number(z.minOrderAmount || 0),
        Number(z.freeDeliveryThreshold || 0),
        protectedDeliveryAccount.code,
        protectedDeliveryAccount.name,
        metrics.ordersCount,
        Number(metrics.revenue.toFixed(currentTenant.settings.decimals)),
        z.active !== false ? 'نشط' : 'متوقف',
      ];
    });

    await exportStyledExcelWorkbook({
      filename: `delivery-zones-${currentTenant.slug}.xlsx`,
      title: 'تقرير المحافظات والمراكز والقرى ورسوم التوصيل والربط المحاسبي',
      context: {
        companyName: currentTenant.name,
        branchName:
          effectiveZoneBranchFilter === 'all'
            ? 'جميع الفروع'
            : branches.find((b) => b.id === effectiveZoneBranchFilter)?.name || currentBranch.name,
        currency: currentTenant.settings.currency,
        decimals: currentTenant.settings.decimals,
      },
      sheets: [
        {
          name: 'مناطق_التوصيل',
          title: 'مناطق ورسوم التوصيل على مستوى الفروع (3 مستويات)',
          headers,
          rows,
          includeTotalsRow: true,
          skipSumColumns: [5, 6, 7, 8],
          forceSumColumns: [11, 12],
        },
      ],
    });
    notifyToast('success', 'تم تصدير جدول مناطق التوصيل بصيغة Excel بنجاح.');
  };

  const handleDownloadZonesTemplate = async () => {
    const sampleBranch = scopedBranches[0] || currentBranch;

    const headers = [
      'الفرع',
      'المحافظة',
      'المركز / المدينة',
      'كود المنطقة',
      'القرية / المنطقة',
      'رسوم التوصيل',
      'مدة التوصيل (دقيقة)',
      'الحد الأدنى للطلب',
      'حد التوصيل المجاني',
      'الحالة (نشط/متوقف)',
    ];

    const sampleRows = [
      [sampleBranch.name, 'حولي', 'السالمية', 'ZN-01', 'السالمية الوسطى', 1.0, 35, 0, 20, 'نشط'],
      [sampleBranch.name, 'حولي', 'حولي', 'ZN-02', 'حولي المركز', 1.5, 40, 3, 25, 'نشط'],
      [sampleBranch.name, 'العاصمة', 'مدينة الكويت', 'ZN-03', 'شرق والمرقاب', 2.0, 50, 5, 30, 'نشط'],
    ];

    const refHeaders = ['رمز الفرع', 'اسم الفرع المعتمد', 'الربط المحاسبي التلقائي'];
    const refRows: (string | number)[][] = scopedBranches.map((b) => [
      b.code || b.id,
      b.name,
      `${protectedDeliveryAccount.code} — ${protectedDeliveryAccount.name} (محمي وتلقائي)`,
    ]);

    await exportStyledExcelWorkbook({
      filename: `delivery-zones-template-${currentTenant.slug}.xlsx`,
      title: 'نموذج استيراد المحافظات والمراكز والقرى ورسوم التوصيل',
      context: {
        companyName: currentTenant.name,
        branchName: isSuperAdmin ? 'متعدد الفروع' : currentBranch.name,
        currency: currentTenant.settings.currency,
        decimals: currentTenant.settings.decimals,
      },
      sheets: [
        {
          name: 'مناطق_التوصيل',
          title: 'نموذج استيراد مناطق التوصيل (المحافظة ← المركز/المدينة ← القرية/المنطقة)',
          subtitle: `أدخل القرية/المنطقة وتصنيفها الجغرافي في كل صف — يتم الربط المحاسبي آلياً بحساب ${protectedDeliveryAccount.code} (${protectedDeliveryAccount.name})`,
          headers,
          rows: sampleRows,
          includeTotalsRow: false,
          footerNote: 'يمكنك تعديل الصفوف التوضيحية أعلاه ثم حفظ الملف وإعادة استيراده من شاشة مناطق التوصيل.',
        },
        {
          name: 'مرجع_الفروع',
          title: 'مرجع الفروع المعتمدة',
          subtitle: 'استخدم نفس أسماء أو رموز الفروع أدناه لضمان توزيع المناطق على الفروع بدقة',
          headers: refHeaders,
          rows: refRows,
          includeTotalsRow: false,
        },
      ],
    });
    notifyToast('success', 'تم تنزيل نموذج مناطق التوصيل المنسق بنجاح.');
  };

  const handleZoneExcelFileChange = async (file: File | null) => {
    if (!file) return;
    setZoneImportError('');
    setZoneImportFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const rawRows = await readExcelFileRows(buffer, file.name);
      if (rawRows.length === 0) {
        setZoneImportError('الملف فارغ أو لا يحتوي على صفوف بيانات صالحة.');
        setZoneImportRows([]);
        return;
      }

      const parsed: ParsedZoneExcelRow[] = [];
      rawRows.forEach((raw, idx) => {
        const name = getCellValue(raw, ['القرية / المنطقة', 'القرية', 'اسم المنطقة', 'المنطقة', 'village', 'zone', 'zone name', 'name']);
        if (!name) return;

        const governorate = getCellValue(raw, ['المحافظة', 'governorate', 'gov']) || 'حولي';
        const district = getCellValue(raw, ['المركز / المدينة', 'المركز', 'المدينة', 'district', 'city']) || 'المركز';

        const branchRaw = getCellValue(raw, ['الفرع', 'branch', 'رمز الفرع', 'branch code', 'branch name']);
        let resolvedBranch = currentBranch;
        if (isSuperAdmin && branchRaw) {
          const normBr = branchRaw.trim().toLowerCase();
          resolvedBranch =
            branches.find(
              (b) =>
                b.id.toLowerCase() === normBr ||
                b.code.trim().toLowerCase() === normBr ||
                b.name.trim().toLowerCase() === normBr
            ) || currentBranch;
        }

        const code = getCellValue(raw, ['كود المنطقة', 'الرمز', 'الكود', 'code', 'zone code']);
        const feeVal = parseFloat(getCellValue(raw, ['رسوم التوصيل', 'الرسوم', 'سعر التوصيل', 'fee'])) || 0;
        const minsVal =
          parseInt(getCellValue(raw, ['مدة التوصيل (دقيقة)', 'مدة التوصيل', 'الدقائق', 'minutes', 'estimated minutes']), 10) ||
          45;
        const minOrderVal =
          parseFloat(getCellValue(raw, ['الحد الأدنى للطلب', 'الحد الادنى', 'min order', 'minorder'])) || 0;
        const freeThresholdVal =
          parseFloat(
            getCellValue(raw, ['حد التوصيل المجاني', 'التوصيل المجاني', 'free delivery', 'freedelivery'])
          ) || 0;

        const statusVal = getCellValue(raw, ['الحالة (نشط/متوقف)', 'الحالة', 'status', 'active']).toLowerCase();
        const active = !['متوقف', 'inactive', 'no', 'false', '0', 'لا'].includes(statusVal);

        const existingMatch = scopedDeliveryZones.some(
          (z) =>
            z.branchId === resolvedBranch.id &&
            ((code && z.code && z.code.trim().toLowerCase() === code.trim().toLowerCase()) ||
              getZoneVillageName(z).toLowerCase() === name.trim().toLowerCase())
        );

        parsed.push({
          rowIndex: idx + 1,
          branchId: resolvedBranch.id,
          branchName: resolvedBranch.name,
          governorate: normalizeGeoLabel(governorate),
          district: normalizeGeoLabel(district),
          code,
          name: name.trim(),
          fee: Math.max(0, Number(feeVal.toFixed(currentTenant.settings.decimals))),
          estimatedMinutes: Math.max(5, minsVal),
          minOrderAmount: Math.max(0, Number(minOrderVal.toFixed(currentTenant.settings.decimals))),
          freeDeliveryThreshold: Math.max(0, Number(freeThresholdVal.toFixed(currentTenant.settings.decimals))),
          accountId: protectedDeliveryAccount.id,
          accountCode: protectedDeliveryAccount.code,
          accountName: protectedDeliveryAccount.name,
          active,
          actionLabel: existingMatch ? 'تحديث منطقة' : 'منطقة جديدة',
        });
      });

      if (parsed.length === 0) {
        setZoneImportError('لم يتم العثور على أعمدة صالحة تحتوي على "القرية / المنطقة" أو "اسم المنطقة". يرجى استخدام النموذج المعتمد.');
      }
      setZoneImportRows(parsed);
    } catch (err) {
      setZoneImportError(
        err instanceof Error && err.message.includes('.xls')
          ? err.message
          : 'تعذر قراءة الملف. تأكد من أنه ملف Excel (.xlsx) أو CSV صالح.'
      );
      setZoneImportRows([]);
    }
  };

  const handleConfirmZoneExcelImport = () => {
    if (zoneImportRows.length === 0) return;
    const nextHierarchy = mergeHierarchyWithNames(
      effectiveHierarchy,
      zoneImportRows.map((r) => ({ governorate: r.governorate, district: r.district }))
    );
    saveDeliveryHierarchy(nextHierarchy);

    const workingZones = [...storeDeliveryZones];
    let addedCount = 0;
    let updatedCount = 0;

    zoneImportRows.forEach((r, i) => {
      const targetBranchId = isSuperAdmin ? r.branchId : currentBranch.id;
      const existingIdx = workingZones.findIndex(
        (z) =>
          z.branchId === targetBranchId &&
          ((r.code && z.code && z.code.trim().toLowerCase() === r.code.trim().toLowerCase()) ||
            getZoneVillageName(z).toLowerCase() === r.name.trim().toLowerCase())
      );
      const existing = existingIdx >= 0 ? workingZones[existingIdx] : undefined;
      const govObj = nextHierarchy.governorates.find(
        (g) => g.name.toLowerCase() === r.governorate.toLowerCase()
      );
      const distObj = nextHierarchy.districts.find(
        (d) => d.governorateId === govObj?.id && d.name.toLowerCase() === r.district.toLowerCase()
      );
      const nextZone: StoreDeliveryZone = {
        id:
          existing?.id ||
          `zone_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        tenantId: currentTenant.id,
        branchId: targetBranchId,
        code: r.code || existing?.code || undefined,
        governorateId: govObj?.id,
        governorate: r.governorate,
        districtId: distObj?.id,
        district: r.district,
        village: r.name,
        name: r.name,
        fee: r.fee,
        estimatedMinutes: r.estimatedMinutes,
        minOrderAmount: r.minOrderAmount > 0 ? r.minOrderAmount : undefined,
        freeDeliveryThreshold: r.freeDeliveryThreshold > 0 ? r.freeDeliveryThreshold : undefined,
        accountId: protectedDeliveryAccount.id,
        accountCode: protectedDeliveryAccount.code,
        accountName: protectedDeliveryAccount.name,
        active: r.active,
        updatedAt: new Date().toISOString(),
      };
      if (existingIdx >= 0) {
        workingZones[existingIdx] = nextZone;
        updatedCount += 1;
      } else {
        workingZones.push(nextZone);
        addedCount += 1;
      }
    });

    importStoreDeliveryZonesBulk(workingZones, { added: addedCount, updated: updatedCount });
    setShowZoneImportModal(false);
    setZoneImportRows([]);
    setZoneImportFileName('');
  };

  const subTabDetails: Record<CatalogSubTab, { title: string; subtitle: string }> = {
    products: {
      title: 'المنتجات والتباينات',
      subtitle: 'إدارة المنتجات وتحديد التباينات والباركودات والتسعير والمخزون لكل فرع',
    },
    categories: {
      title: 'الفئات والتصنيفات',
      subtitle: 'تنظيم شجرة الفئات وتصنيف المنتجات لسهولة الوصول في نقطة البيع',
    },
    units: {
      title: 'وحدات القياس',
      subtitle: 'إدارة وحدات القياس (حبة، كرتون، كيلو، لتر) ورموزها',
    },
    branches: {
      title: 'الفروع والمستودعات',
      subtitle: 'إدارة الفروع وبيانات الاتصال وعناوين طابعات الفواتير والملصقات',
    },
    delivery_zones: {
      title: 'مناطق ورسوم التوصيل',
      subtitle:
        'تعريف مناطق التوصيل ورسومها لكل فرع وربطها بحسابات الإيرادات في شجرة الحسابات والمتجر الإلكتروني مع الاستيراد والتصدير',
    },
    customers: {
      title: 'قائمة العملاء ونقاط الولاء',
      subtitle: 'قاعدة بيانات العملاء المسجلين وأرصدة نقاط الولاء وإجمالي المشتريات وأرصدة أول المدة',
    },
    customers_new: {
      title: 'إضافة عميل جديد',
      subtitle: 'تسجيل بطاقة عميل جديدة أو تعديل بيانات عميل مع ضبط رصيد أول المدة (مبلغ ثابت أو جدول أقساط)',
    },
  };

  if (!canCatalog && !canCustomers && !canDeliveryZones) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية إدارة الكتالوج أو مناطق التوصيل أو العملاء.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Print Header */}
      {!showProductModal && !activePreviewProduct && !showImportModal && !showZoneImportModal && (
        <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
          <div className="text-lg font-bold">
            {currentTenant.name} — {subTabDetails[subTab].title}
          </div>
          <div className="text-slate-600 mt-1">تاريخ الطباعة: {formatDateTimeEn(new Date())}</div>
        </div>
      )}

      {/* Independent Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {subTabDetails[subTab].title}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {subTabDetails[subTab].subtitle}
          </p>
        </div>
      </div>

      {/* =========================================================
          TAB 1: المنتجات والتباينات
         ========================================================= */}
      {subTab === 'products' && (
        <div className={showProductModal || activePreviewProduct ? 'space-y-4 no-print' : 'space-y-4'}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-4">
              <div className="text-xs text-slate-500">عدد المنتجات</div>
              <div className="text-lg sm:text-xl font-bold tabular-nums mt-1">{productStats.productsCount}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-4">
              <div className="text-xs text-slate-500">إجمالي التباينات (SKU)</div>
              <div className="text-lg sm:text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {productStats.variantsCount}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-4">
              <div className="text-xs text-slate-500">تباينات قاربت النفاد</div>
              <div className="text-lg sm:text-xl font-bold tabular-nums mt-1 text-amber-600">{productStats.lowStockCount}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-4">
              <div className="text-xs text-slate-500">قيمة المخزون بالتكلفة</div>
              <div className="text-lg sm:text-xl font-bold tabular-nums mt-1">{formatMoney(productStats.costValue)}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 no-print">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
              <div className="relative flex-1 min-w-[160px] w-full sm:w-auto sm:max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث باسم المنتج أو التباين أو الباركود أو SKU..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-9 pl-3 py-2 text-xs"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="w-full sm:w-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="all">كل الفئات</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {isSuperAdmin && (
                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="w-full sm:w-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="all">كل الفروع</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={handleDownloadExcelTemplate}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100/80 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>نموذج إكسيل</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportRows([]);
                  setImportFileName('');
                  setImportError('');
                  setImportBranchIds(isSuperAdmin ? branches.map((b) => b.id) : [currentBranch.id]);
                  setShowImportModal(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-teal-200 dark:border-teal-800/60 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 text-xs font-semibold hover:bg-teal-100/80 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>استيراد إكسيل</span>
              </button>
              <button
                type="button"
                onClick={() => printDocument()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                data-testid="export-products-excel-btn"
                onClick={() =>
                  exportCsv(
                    `products-${currentTenant.slug}.xlsx`,
                    ['اسم المنتج', 'الاسم الانجليزي', 'الفئة', 'اسم التباين', 'الوحدة', 'الباركود', 'SKU', 'التكلفة', 'سعر البيع', 'الرصيد الافتتاحي', 'حد التنبيه', 'منتج ميزان (نعم/لا)', 'الحالة (نشط/متوقف)'],
                    filteredProducts.flatMap((p) => {
                      const catName = categories.find((c) => c.id === p.categoryId)?.name || '';
                      return p.variants.map((v) => {
                        const unitName = units.find((u) => u.id === v.unitId)?.name || 'حبة';
                        const branchStock = Number(v.stockByBranch?.[currentBranch.id] ?? 0);
                        return [
                          p.name,
                          p.nameEn || '',
                          catName,
                          v.name,
                          unitName,
                          v.barcode,
                          v.sku,
                          v.cost,
                          v.price,
                          branchStock,
                          v.lowStockThreshold,
                          v.isWeighable ? 'نعم' : 'لا',
                          p.active ? 'نشط' : 'متوقف',
                        ];
                      });
                    })
                  )
                }
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-teal-200 dark:border-teal-800/60 text-teal-800 dark:text-teal-300 text-xs font-semibold hover:bg-teal-50 dark:hover:bg-teal-950/30 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                data-testid="export-products-csv-btn"
                onClick={() => {
                  const multiOn = isMultiUnitEnabled(currentTenant.settings);
                  const headers = [
                    'اسم المنتج', 'الاسم الانجليزي', 'الفئة', 'اسم التباين', 'الوحدة',
                    'الباركود', 'SKU', 'التكلفة', 'سعر البيع', 'الرصيد الافتتاحي',
                    'حد التنبيه', 'منتج ميزان (نعم/لا)', 'الحالة (نشط/متوقف)',
                    ...(multiOn ? ['variant_units_json'] : []),
                  ];
                  exportPlainCsv(
                    `products-${currentTenant.slug}.csv`,
                    headers,
                    filteredProducts.flatMap((p) => {
                      const catName = categories.find((c) => c.id === p.categoryId)?.name || '';
                      return p.variants.map((v) => {
                        const unitName = units.find((u) => u.id === v.unitId)?.name || 'حبة';
                        const branchStock = Number(v.stockByBranch?.[currentBranch.id] ?? 0);
                        return [
                          p.name,
                          p.nameEn || '',
                          catName,
                          v.name,
                          unitName,
                          v.barcode,
                          v.sku,
                          v.cost,
                          v.price,
                          branchStock,
                          v.lowStockThreshold,
                          v.isWeighable ? 'نعم' : 'لا',
                          p.active ? 'نشط' : 'متوقف',
                          ...(multiOn ? [serializeVariantUnitsForCsv(v, currentTenant.settings)] : []),
                        ];
                      });
                    })
                  );
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير CSV</span>
              </button>
              <span
                data-testid="catalog-image-quota-badge"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold tabular-nums whitespace-nowrap ${
                  catalogImageQuota.isLimitReached
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                    : catalogImageQuota.isWarning
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span>
                  صور الكتالوج: {catalogImageQuota.totalCount} / {catalogImageQuota.maxCount} ·{' '}
                  {formatCatalogImageMb(catalogImageQuota.totalBytes)} / 7.5 MB
                </span>
              </span>
              <button
                type="button"
                onClick={openNewProductModal}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة منتج</span>
              </button>
            </div>
          </div>

          {catalogImageQuota.isWarning && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 ${
                catalogImageQuota.isLimitReached
                  ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {catalogImageQuota.isLimitReached
                    ? 'تم بلوغ الحد الأقصى لصور الكتالوج (100 صورة أو 7.5 MB). يُمنع رفع صور جديدة حفاظاً على استقرار المزامنة، ويمكنك إزالة صور غير مستخدمة لتحرير مساحة.'
                    : `تنبيه مبكر: استُهلك أكثر من 80% من مساحة صور الكتالوج (${catalogImageQuota.totalCount} / ${catalogImageQuota.maxCount} صورة · ${formatCatalogImageMb(catalogImageQuota.totalBytes)} / 7.5 MB).`}
                </span>
              </div>
            </div>
          )}

          {/* Compact Products Table (Product & Actions Only — Details in Preview Modal) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">المنتج</th>
                    <th className="py-3 px-4">الفئة</th>
                    <th className="py-3 px-4">التباينات</th>
                    <th className="py-3 px-4">الفروع والمخازن</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4 text-left no-print">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        لا توجد منتجات مطابقة لمعايير البحث.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((product) => {
                      const catName = categories.find((c) => c.id === product.categoryId)?.name || '—';
                      return (
                        <tr key={product.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                          <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">
                            <div className="flex items-center gap-2.5">
                              {(() => {
                                const rowImgs = normalizeProductImages(product);
                                const primaryRowImg = rowImgs[0] || '';
                                return (
                                  <div className="relative w-9 h-9 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center">
                                    {primaryRowImg ? (
                                      <img
                                        src={primaryRowImg}
                                        alt={product.name}
                                        loading="lazy"
                                        decoding="async"
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <Package className="w-4 h-4 text-slate-400" />
                                    )}
                                    {rowImgs.length > 1 && (
                                      <span className="absolute bottom-0 left-0 px-1 bg-slate-900/80 text-white text-[9px] font-bold leading-tight rounded-tr">
                                        +{rowImgs.length - 1}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openProductPreview(product)}
                                  className="text-right hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
                                >
                                  {product.name}
                                </button>
                                {product.nameEn && (
                                  <div dir="ltr" className="text-[11px] font-normal text-slate-400">
                                    {product.nameEn}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {catName}
                          </td>
                          <td className="py-3 px-4 tabular-nums font-semibold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                            {product.variants.length}
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-500 whitespace-nowrap">
                            <div>
                              {isSuperAdmin ? `${product.branchIds.length} فروع` : currentBranch.name}
                            </div>
                            <div className="text-[11px] text-teal-700 dark:text-teal-400">
                              {(product.warehouseIds?.length ?? product.branchIds.length)} مخزن
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                product.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'
                              }`}
                            >
                              {product.active ? 'نشط' : 'متوقف'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-left whitespace-nowrap no-print">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openProductPreview(product)}
                                title="معاينة التباينات والمخزون"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold hover:bg-teal-100 dark:hover:bg-teal-900/50"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const clone = structuredClone(product);
                                  const imgs = normalizeProductImages(clone);
                                  clone.imageUrls = imgs;
                                  clone.imageUrl = imgs[0] || '';
                                  setEditingProduct(clone);
                                  setProductModalTab('basic');
                                  setExpandedVariantId(clone.variants[0]?.id || null);
                                  setImageUploadError('');
                                  setImageUploadNotice('');
                                  setShowProductModal(true);
                                }}
                                title="تعديل المنتج والتباينات"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>تعديل</span>
                              </button>
                              <div className="px-2 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60">
                                {renderDeleteButton(`prd_${product.id}`, () => deleteProduct(product.id), 'حذف')}
                              </div>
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
        </div>
      )}

      {/* =========================================================
          TAB 2: الفئات
         ========================================================= */}
      {subTab === 'categories' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي الفئات</div>
              <div className="text-xl font-bold tabular-nums mt-1">{categories.length}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">الفئات الرئيسية</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {categories.filter((c) => !c.parentId).length}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">الفئات الفرعية</div>
              <div className="text-xl font-bold tabular-nums mt-1">
                {categories.filter((c) => Boolean(c.parentId)).length}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">المنتجات المصنفة</div>
              <div className="text-xl font-bold tabular-nums mt-1">{products.length}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit no-print">
              <h3 className="font-bold text-sm">{editingCatId ? 'تعديل الفئة' : 'إضافة فئة جديدة'}</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!catName.trim()) return;
                  const existing = categories.find((c) => c.id === editingCatId);
                  const cat: Category = {
                    id: existing ? existing.id : `cat_${Date.now().toString(36)}`,
                    tenantId: currentTenant.id,
                    parentId: catParentId || null,
                    name: catName.trim(),
                    sortOrder: existing ? existing.sortOrder : categories.length + 1,
                  };
                  upsertCategory(cat);
                  setEditingCatId(null);
                  setCatName('');
                  setCatParentId('');
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block mb-1 text-slate-500">اسم الفئة</label>
                  <input
                    type="text"
                    placeholder="مثال: المشروبات والعصائر"
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 text-slate-500">تبعية الفئة</label>
                  <select
                    value={catParentId}
                    onChange={(e) => setCatParentId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="">فئة رئيسية</option>
                    {categories
                      .filter((c) => !c.parentId && c.id !== editingCatId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          تابعة لـ: {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="flex-1 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800"
                  >
                    {editingCatId ? 'تحديث الفئة' : 'حفظ الفئة'}
                  </button>
                  {editingCatId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCatId(null);
                        setCatName('');
                        setCatParentId('');
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
                    >
                      إلغاء
                    </button>
                  )}
                </div>
              </form>
            </div>

            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
                <span className="font-bold text-sm">شجرة الفئات ({orderedCategories.length})</span>
                <div className="flex items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={catSearch}
                      onChange={(e) => setCatSearch(e.target.value)}
                      placeholder="بحث في الفئات..."
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                    />
                  </div>
                  {canCatalog && (
                    <button
                      type="button"
                      onClick={() => setShowCategoryImportModal(true)}
                      className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1 hover:bg-teal-800"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>استيراد Excel/CSV</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const countMap = new Map<string, number>();
                      products.forEach((p) => countMap.set(p.categoryId, (countMap.get(p.categoryId) || 0) + 1));
                      void exportCategoriesExcel(categories, countMap, currentTenant.slug);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-teal-700 text-teal-800 dark:text-teal-300 font-semibold inline-flex items-center gap-1 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>تصدير Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void exportCategoriesTemplateExcel(currentTenant.slug)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="تحميل نموذج استيراد الفئات"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>نموذج</span>
                  </button>
                  <button
                    type="button"
                    data-testid="export-categories-csv-btn"
                    onClick={() => {
                      const countMap = new Map<string, number>();
                      products.forEach((p) => countMap.set(p.categoryId, (countMap.get(p.categoryId) || 0) + 1));
                      exportCategoriesCsv(categories, countMap, currentTenant.slug);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
              <CategoryImportModal
                open={showCategoryImportModal}
                onClose={() => setShowCategoryImportModal(false)}
              />
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">الاسم (التسلسل الشجري)</th>
                      <th className="py-2.5 px-4">النوع</th>
                      <th className="py-2.5 px-4">عدد المنتجات</th>
                      <th className="py-2.5 px-4 text-left no-print">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {orderedCategories.map(({ cat: c, isChild, parentName }) => {
                      const prodCount = products.filter((p) => p.categoryId === c.id).length;
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-4 font-semibold">
                            <span className={isChild ? 'pr-5 text-slate-700 dark:text-slate-300' : 'text-slate-900 dark:text-slate-100'}>
                              {isChild ? `↳ ${c.name}` : c.name}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-500">
                            {isChild ? `فرعية (${parentName})` : 'رئيسية'}
                          </td>
                          <td className="py-2.5 px-4 tabular-nums font-semibold">{prodCount}</td>
                          <td className="py-2.5 px-4 text-left space-x-3 space-x-reverse whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatId(c.id);
                                setCatName(c.name);
                                setCatParentId(c.parentId || '');
                              }}
                              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>تعديل</span>
                            </button>
                            {renderDeleteButton(`cat_${c.id}`, () => deleteCategory(c.id))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3: الوحدات
         ========================================================= */}
      {subTab === 'units' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!unitName.trim()) return;
                const u: Unit = {
                  id: editingUnitId || `unit_${Date.now().toString(36)}`,
                  tenantId: currentTenant.id,
                  name: unitName.trim(),
                  shortName: unitShort.trim() || unitName.trim(),
                };
                upsertUnit(u);
                setEditingUnitId(null);
                setUnitName('');
                setUnitShort('');
              }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit text-xs no-print"
            >
              <h3 className="font-bold text-sm">{editingUnitId ? 'تعديل وحدة قياس' : 'إضافة وحدة قياس جديدة'}</h3>
              <div>
                <label className="block mb-1 text-slate-500">الاسم الكامل</label>
                <input
                  type="text"
                  placeholder="مثال: كرتون / كيلوجرام / حبة"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">الاختصار في الفواتير والملصقات</label>
                <input
                  type="text"
                  placeholder="مثال: كرتون / كغ"
                  value={unitShort}
                  onChange={(e) => setUnitShort(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="flex-1 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800">
                  {editingUnitId ? 'تحديث الوحدة' : 'إضافة وحدة'}
                </button>
                {editingUnitId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingUnitId(null);
                      setUnitName('');
                      setUnitShort('');
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    إلغاء
                  </button>
                )}
              </div>
            </form>

            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
                <span className="font-bold text-sm">وحدات القياس المعتمدة ({filteredUnits.length})</span>
                <div className="flex items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={unitSearch}
                      onChange={(e) => setUnitSearch(e.target.value)}
                      placeholder="بحث في الوحدات..."
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `units-${currentTenant.slug}.csv`,
                        ['الاسم', 'الاختصار', 'عدد التباينات المرتبطة'],
                        units.map((u) => [
                          u.name,
                          u.shortName,
                          products.reduce(
                            (sum, p) => sum + p.variants.filter((v) => v.unitId === u.id).length,
                            0
                          ),
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1 hover:bg-teal-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredUnits.map((u) => {
                  const usedCount = products.reduce(
                    (sum, p) => sum + p.variants.filter((v) => v.unitId === u.id).length,
                    0
                  );
                  return (
                    <div
                      key={u.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex flex-col justify-between gap-2.5 bg-slate-50/40 dark:bg-slate-950/30"
                    >
                      <div>
                        <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{u.name}</div>
                        <div className="text-slate-500 mt-1 flex items-center justify-between">
                          <span>الاختصار: {u.shortName}</span>
                          <span className="tabular-nums text-teal-700 dark:text-teal-400 font-semibold">
                            {usedCount} تباين
                          </span>
                        </div>
                      </div>
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3 no-print">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUnitId(u.id);
                            setUnitName(u.name);
                            setUnitShort(u.shortName);
                          }}
                          className="text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>تعديل</span>
                        </button>
                        {renderDeleteButton(`unit_${u.id}`, () => deleteUnit(u.id))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4: الفروع
         ========================================================= */}
      {subTab === 'branches' && (
        <div className="space-y-4">
          <div className={`grid grid-cols-1 ${isSuperAdmin || editingBranchId ? 'lg:grid-cols-3' : ''} gap-5 items-start`}>
            {(isSuperAdmin || editingBranchId === currentBranch.id) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!branchName.trim()) return;
                  if (!isSuperAdmin && editingBranchId !== currentBranch.id) return;
                  const existing = branches.find((b) => b.id === editingBranchId);
                  const b: Branch = {
                    id: existing ? existing.id : `br_${Date.now().toString(36)}`,
                    tenantId: currentTenant.id,
                    name: branchName.trim(),
                    code: branchCode.trim() || `BR-${branches.length + 1}`,
                    phone: branchPhone.trim(),
                    address: branchAddress.trim() || 'عنوان الفرع',
                    printerIp: branchIp.trim() || '192.168.1.210',
                    active: existing ? existing.active : true,
                    showInStore: branchShowInStore,
                  };
                  upsertBranch(b);
                  setEditingBranchId(null);
                  setBranchName('');
                  setBranchCode('');
                  setBranchPhone('');
                  setBranchAddress('');
                  setBranchShowInStore(true);
                }}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit text-xs no-print"
              >
                <h3 className="font-bold text-sm">{editingBranchId ? 'تعديل بيانات الفرع' : 'إضافة فرع جديد'}</h3>
                <input
                  type="text"
                  placeholder="اسم الفرع"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <input
                  type="text"
                  placeholder="رمز الفرع (مثال: JHR-04)"
                  value={branchCode}
                  onChange={(e) => setBranchCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                />
                <input
                  type="text"
                  placeholder="الهاتف"
                  value={branchPhone}
                  onChange={(e) => setBranchPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
                <input
                  type="text"
                  placeholder="العنوان"
                  value={branchAddress}
                  onChange={(e) => setBranchAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <div>
                  <label className="block mb-1 text-slate-500">IP طابعة الشبكة الحرارية (9100)</label>
                  <input
                    type="text"
                    placeholder="192.168.1.210"
                    value={branchIp}
                    onChange={(e) => setBranchIp(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 rounded-lg px-3 py-2">
                  <input
                    type="checkbox"
                    checked={branchShowInStore}
                    onChange={(e) => setBranchShowInStore(e.target.checked)}
                    className="accent-teal-700"
                  />
                  <span>إظهار الفرع في المتجر الإلكتروني (/store)</span>
                </label>
                {!editingBranchId && (
                  <div className="text-[11px] text-teal-800 dark:text-teal-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                    سيتم تلقائياً إنشاء <strong>مخزن رئيسي افتراضي</strong> لهذا الفرع فور الحفظ.
                  </div>
                )}
                <div className="flex gap-2">
                  <button type="submit" className="flex-1 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800">
                    {editingBranchId ? 'تحديث الفرع' : 'حفظ الفرع'}
                  </button>
                  {editingBranchId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBranchId(null);
                        setBranchName('');
                        setBranchCode('');
                        setBranchPhone('');
                        setBranchAddress('');
                        setBranchShowInStore(true);
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
                    >
                      إلغاء
                    </button>
                  )}
                </div>
              </form>
            )}

            <div className={`${isSuperAdmin || editingBranchId ? 'lg:col-span-2' : ''} space-y-3`}>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 no-print">
                <span className="font-bold text-sm">قائمة الفروع ({filteredBranches.length})</span>
                <div className="flex items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={branchSearch}
                      onChange={(e) => setBranchSearch(e.target.value)}
                      placeholder="بحث باسم أو رمز الفرع..."
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `branches-${currentTenant.slug}.csv`,
                        ['الاسم', 'الرمز', 'الهاتف', 'العنوان', 'IP الطابعة', 'الحالة', 'الظهور بالمتجر'],
                        scopedBranches.map((b) => [
                          b.name,
                          b.code,
                          b.phone,
                          b.address,
                          b.printerIp,
                          b.active ? 'نشط' : 'متوقف',
                          b.showInStore !== false ? 'ظاهر بالمتجر' : 'مخفي عن المتجر',
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1 hover:bg-teal-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredBranches.map((b) => {
                  const linkedProducts = products.filter((p) => p.branchIds.includes(b.id)).length;
                  const openShiftsCount = shifts.filter((s) => s.branchId === b.id && s.status === 'open' && canAccessShift(s)).length;
                  return (
                    <div
                      key={b.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{b.name}</div>
                          <div className="text-slate-500 mt-0.5">
                            الرمز: <strong className="font-mono-tabular">{b.code}</strong> · الهاتف: {b.phone || '—'}
                          </div>
                          <div className="text-slate-500">العنوان: {b.address || '—'}</div>
                          <div className="text-slate-500 font-mono-tabular">IP الطابعة: {b.printerIp}:9100</div>
                        </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            {isSuperAdmin ? (
                              <button
                                type="button"
                                onClick={() => upsertBranch({ ...b, active: !b.active })}
                                className={`text-[11px] font-bold hover:underline shrink-0 ${
                                  b.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                                }`}
                              >
                                {b.active ? 'نشط' : 'متوقف'}
                              </button>
                            ) : (
                              <span
                                className={`text-[11px] font-bold shrink-0 ${
                                  b.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                                }`}
                              >
                                {b.active ? 'نشط' : 'متوقف'}
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                                b.showInStore !== false
                                  ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800'
                                  : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                              }`}
                            >
                              {b.showInStore !== false ? 'ظاهر بالمتجر' : 'مخفي عن المتجر'}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 text-[11px]">
                          <div>
                            <span className="text-slate-500">المخازن: </span>
                            <strong className="tabular-nums text-teal-700 dark:text-teal-400">
                              {warehouses.filter((w) => w.branchId === b.id).length}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500">الأصناف: </span>
                            <strong className="tabular-nums">{linkedProducts}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500">ورديات مفتوحة: </span>
                            <strong className="tabular-nums text-teal-700 dark:text-teal-400">{openShiftsCount}</strong>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 no-print">
                          {can('warehouse.view') ? (
                            <button
                              type="button"
                              onClick={() => navigateTo('warehouse', 'stock')}
                              className="text-slate-600 dark:text-slate-300 font-semibold hover:text-teal-700 dark:hover:text-teal-400 hover:underline"
                            >
                              أرصدة المخازن ←
                            </button>
                          ) : (
                            <span />
                          )}
                          <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBranchId(b.id);
                              setBranchName(b.name);
                              setBranchCode(b.code);
                              setBranchPhone(b.phone);
                              setBranchAddress(b.address);
                              setBranchIp(b.printerIp);
                              setBranchShowInStore(b.showInStore !== false);
                            }}
                          className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        {isSuperAdmin && renderDeleteButton(`br_${b.id}`, () => deleteBranch(b.id))}
                          </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4B: مناطق ورسوم التوصيل (على مستوى الفرع + الربط المحاسبي)
         ========================================================= */}
      {subTab === 'delivery_zones' && (
        <div className={showZoneImportModal ? 'space-y-5 no-print' : 'space-y-5'}>
          {/* Clean Top Summary Strip */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-100 dark:divide-slate-800">
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">المحافظات / المراكز</div>
              <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {effectiveHierarchy.governorates.length} / {effectiveHierarchy.districts.length}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">المناطق النشطة</div>
              <div className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                {zoneKpis.activeCount}{' '}
                <span className="text-xs font-normal text-slate-400">/ {zoneKpis.total}</span>
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">متوسط رسوم التوصيل</div>
              <div className="text-xl font-bold tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                {formatMoney(zoneKpis.avgFee)}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">إيرادات التوصيل المحققة</div>
              <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {formatMoney(zoneKpis.totalDeliveryRevenue)}
              </div>
            </div>
          </div>

          {/* Segmented View Bar & Primary Action */}
          <div className="flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 text-xs">
              <button
                type="button"
                onClick={() => setZonePanelView('zones')}
                className={`px-3.5 py-2 rounded-lg font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  zonePanelView === 'zones'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>جدول المناطق ({filteredDeliveryZones.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setZonePanelView('hierarchy')}
                className={`px-3.5 py-2 rounded-lg font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  zonePanelView === 'hierarchy'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span>المحافظات والمراكز</span>
              </button>
              <button
                type="button"
                onClick={() => setZonePanelView('form')}
                className={`px-3.5 py-2 rounded-lg font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  zonePanelView === 'form'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editingZoneId ? 'تعديل المنطقة المحددة' : 'إضافة منطقة توصيل'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handleDownloadZonesTemplate}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                <span>نموذج إكسيل</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoneImportError('');
                  setZoneImportRows([]);
                  setZoneImportFileName('');
                  setShowZoneImportModal(true);
                }}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-indigo-600" />
                <span>استيراد</span>
              </button>
              <button
                type="button"
                onClick={handleExportZonesExcel}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" />
                <span>تصدير</span>
              </button>
              <button
                type="button"
                onClick={() => printDocument()}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              {zonePanelView !== 'form' && (
                <button
                  type="button"
                  onClick={() => {
                    resetZoneForm();
                    setZonePanelView('form');
                  }}
                  className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>منطقة جديدة</span>
                </button>
              )}
            </div>
          </div>

          {/* VIEW 1: SPACIOUS HIERARCHY MANAGER */}
          {zonePanelView === 'hierarchy' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs no-print">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <FolderTree className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>إدارة المحافظات والمراكز</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    اختر محافظة من العمود الأول لعرض وإدارة المراكز والمدن التابعة لها، ثم أضف القرى ورسوم التوصيل من تبويب إضافة منطقة.
                  </p>
                </div>
                {editingParentItem && (
                  <div className="flex items-center gap-2 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-1.5">
                    <input
                      type="text"
                      value={editingParentItem.name}
                      onChange={(e) => setEditingParentItem({ ...editingParentItem, name: e.target.value })}
                      className="rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-bold"
                    />
                    <button
                      type="button"
                      onClick={handleSaveParentRename}
                      className="px-3 py-1 rounded bg-teal-700 text-white font-bold"
                    >
                      حفظ
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingParentItem(null)}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                    >
                      إلغاء
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Level 1: Governorates */}
                <div className="space-y-3">
                  <div className="font-bold text-sm text-slate-800 dark:text-slate-200">
                    1. المحافظات ({effectiveHierarchy.governorates.length})
                  </div>
                  <form onSubmit={handleAddGovernorate} className="flex gap-2">
                    <input
                      type="text"
                      value={newGovName}
                      onChange={(e) => setNewGovName(e.target.value)}
                      placeholder="اسم المحافظة الجديدة..."
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 shrink-0"
                    >
                      + إضافة
                    </button>
                  </form>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-b border-slate-100 dark:border-slate-800 max-h-72 overflow-y-auto">
                    {effectiveHierarchy.governorates.map((g) => {
                      const isSelected = g.id === selectedMgmtGovId;
                      const distCount = effectiveHierarchy.districts.filter((d) => d.governorateId === g.id).length;
                      return (
                        <div
                          key={g.id}
                          onClick={() => {
                            setSelectedMgmtGovId(g.id);
                            setZoneGov(g.name);
                            const firstDist = effectiveHierarchy.districts.find((d) => d.governorateId === g.id);
                            if (firstDist) setZoneDist(firstDist.name);
                          }}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="font-bold">{g.name}</span>
                            <span className="text-[11px] text-slate-400 mr-2 tabular-nums">
                              {distCount} مركز
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setEditingParentItem({ kind: 'gov', id: g.id, name: g.name });
                              }}
                              className="p-1.5 rounded text-slate-500 hover:bg-white dark:hover:bg-slate-800"
                              title="تعديل"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleDeleteGovernorate(g.id);
                              }}
                              className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {effectiveHierarchy.governorates.length === 0 && (
                      <div className="py-8 text-center text-slate-400">لا توجد محافظات مضافة بعد.</div>
                    )}
                  </div>
                </div>

                {/* Level 2: Districts / Cities */}
                <div className="space-y-3">
                  <div className="font-bold text-sm text-slate-800 dark:text-slate-200">
                    2. مراكز ومدن:{' '}
                    <span className="text-teal-700 dark:text-teal-400">
                      {effectiveHierarchy.governorates.find((g) => g.id === selectedMgmtGovId)?.name || 'اختر محافظة'}
                    </span>
                  </div>
                  <form onSubmit={handleAddDistrict} className="flex gap-2">
                    <input
                      type="text"
                      value={newDistName}
                      onChange={(e) => setNewDistName(e.target.value)}
                      disabled={!selectedMgmtGovId}
                      placeholder="اسم المركز أو المدينة..."
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      disabled={!selectedMgmtGovId}
                      className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-700 text-white font-semibold hover:bg-slate-800 shrink-0 disabled:opacity-40"
                    >
                      + إضافة
                    </button>
                  </form>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-b border-slate-100 dark:border-slate-800 max-h-72 overflow-y-auto">
                    {effectiveHierarchy.districts
                      .filter((d) => d.governorateId === selectedMgmtGovId)
                      .map((d) => {
                        const parentGovName =
                          effectiveHierarchy.governorates.find((g) => g.id === selectedMgmtGovId)?.name || '';
                        const zoneCount = scopedDeliveryZones.filter(
                          (z) =>
                            normalizeGeoLabel(z.governorate || '').toLowerCase() === parentGovName.toLowerCase() &&
                            normalizeGeoLabel(z.district || '').toLowerCase() === d.name.toLowerCase()
                        ).length;
                        return (
                          <div
                            key={d.id}
                            className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <div>
                              <span className="font-bold text-slate-800 dark:text-slate-200">{d.name}</span>
                              <span className="text-[11px] text-slate-400 mr-2 tabular-nums">
                                {zoneCount} منطقة
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  if (parentGovName) setZoneGov(parentGovName);
                                  setZoneDist(d.name);
                                  setEditingZoneId(null);
                                  setZonePanelView('form');
                                }}
                                className="px-2 py-1 rounded text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                              >
                                + منطقة
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingParentItem({ kind: 'dist', id: d.id, name: d.name })}
                                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="تعديل"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDistrict(d.id)}
                                className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="حذف"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    {selectedMgmtGovId &&
                      effectiveHierarchy.districts.filter((d) => d.governorateId === selectedMgmtGovId).length === 0 && (
                        <div className="py-8 text-center text-slate-400">
                          لا توجد مراكز مضافة تحت هذه المحافظة بعد.
                        </div>
                      )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: FOCUSED ADD / EDIT DELIVERY ZONE FORM */}
          {zonePanelView === 'form' && (
            <form
              onSubmit={handleSaveZone}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 max-w-3xl space-y-5 text-xs no-print"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>{editingZoneId ? 'تعديل منطقة توصيل' : 'إضافة قرية / منطقة توصيل جديدة'}</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    حدد الفرع والموقع الجغرافي ثم أدخل رسوم التوصيل والحدود الخاصة بالمنطقة.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetZoneForm}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  العودة للجدول
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    الفرع المختص بالتوصيل *
                  </label>
                  <select
                    value={isSuperAdmin ? zoneBranchId : currentBranch.id}
                    disabled={!isSuperAdmin}
                    onChange={(e) => setZoneBranchId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 disabled:opacity-70"
                  >
                    {scopedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    المحافظة *
                  </label>
                  <select
                    required
                    value={zoneGov}
                    onChange={(e) => {
                      const nextG = e.target.value;
                      setZoneGov(nextG);
                      const govObj = effectiveHierarchy.governorates.find((g) => g.name === nextG);
                      const firstD = govObj
                        ? effectiveHierarchy.districts.find((d) => d.governorateId === govObj.id)
                        : undefined;
                      setZoneDist(firstD?.name || '');
                    }}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="">-- اختر المحافظة --</option>
                    {effectiveHierarchy.governorates.map((g) => (
                      <option key={g.id} value={g.name}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    المركز / المدينة *
                  </label>
                  <select
                    required
                    value={zoneDist}
                    onChange={(e) => setZoneDist(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="">-- اختر المركز / المدينة --</option>
                    {(() => {
                      const govObj = effectiveHierarchy.governorates.find(
                        (g) => g.name.toLowerCase() === normalizeGeoLabel(zoneGov).toLowerCase()
                      );
                      const distList = govObj
                        ? effectiveHierarchy.districts.filter((d) => d.governorateId === govObj.id)
                        : [];
                      return distList.map((d) => (
                        <option key={d.id} value={d.name}>
                          {d.name}
                        </option>
                      ));
                    })()}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    اسم القرية / المنطقة *
                  </label>
                  <input
                    type="text"
                    required
                    value={zoneName}
                    onChange={(e) => setZoneName(e.target.value)}
                    placeholder="مثال: حي الروضة / قرية كذا"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    كود المنطقة (اختياري)
                  </label>
                  <input
                    type="text"
                    value={zoneCode}
                    onChange={(e) => setZoneCode(e.target.value)}
                    placeholder="مثال: ZN-01"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    رسوم التوصيل ({currentTenant.settings.currency}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={zoneFee}
                    onChange={(e) => setZoneFee(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 tabular-nums font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    المدة التقديرية (دقيقة)
                  </label>
                  <input
                    type="number"
                    min="5"
                    step="5"
                    value={zoneMins}
                    onChange={(e) => setZoneMins(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    الحد الأدنى للطلب
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={zoneMinOrder}
                    onChange={(e) => setZoneMinOrder(e.target.value)}
                    placeholder="0 = الإعداد العام"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
                    حد التوصيل المجاني
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={zoneFreeThreshold}
                    onChange={(e) => setZoneFreeThreshold(e.target.value)}
                    placeholder="0 = الإعداد العام"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>

                <div className="sm:col-span-2 flex items-center gap-2 text-slate-500 pt-4">
                  <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>
                    مرتبط آلياً بحساب <strong className="font-mono-tabular text-slate-700 dark:text-slate-300">{protectedDeliveryAccount.code}</strong> ({protectedDeliveryAccount.name})
                  </span>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={zoneActive}
                  onChange={(e) => setZoneActive(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  المنطقة نشطة ومتاحة للعملاء في المتجر الإلكتروني
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={resetZoneForm}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-6 py-2 rounded-lg bg-teal-700 text-white font-bold hover:bg-teal-800 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{editingZoneId ? 'حفظ التعديلات' : 'حفظ المنطقة'}</span>
                </button>
              </div>
            </form>
          )}

          {/* VIEW 3 (DEFAULT): FULL-WIDTH SPACIOUS DELIVERY ZONES TABLE */}
          {zonePanelView === 'zones' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {/* Filter Bar inside Table Surface */}
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3 no-print">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={zoneSearch}
                      onChange={(e) => setZoneSearch(e.target.value)}
                      placeholder="بحث بالمحافظة أو المركز أو القرية أو الكود..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-9 pl-3 py-2"
                    />
                  </div>
                  {isSuperAdmin && (
                    <select
                      value={zoneBranchFilter}
                      onChange={(e) => setZoneBranchFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="all">كل الفروع</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    value={zoneStatusFilter}
                    onChange={(e) => setZoneStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="all">كل الحالات</option>
                    <option value="active">نشطة فقط</option>
                    <option value="inactive">متوقفة فقط</option>
                  </select>
                </div>

                <CascadingGeoPicker
                  zones={scopedDeliveryZones}
                  hierarchy={effectiveHierarchy}
                  branchId={effectiveZoneBranchFilter}
                  mode="filter"
                  showLabels={false}
                  compact
                  value={zoneGeoFilter}
                  onChange={setZoneGeoFilter}
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">القرية / المنطقة</th>
                      <th className="py-3 px-4">المحافظة / المركز</th>
                      <th className="py-3 px-4">الفرع</th>
                      <th className="py-3 px-4">رسوم التوصيل</th>
                      <th className="py-3 px-4">المدة والحدود</th>
                      <th className="py-3 px-4">الأداء المحقق</th>
                      <th className="py-3 px-4">الحالة</th>
                      <th className="py-3 px-4 no-print">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredDeliveryZones.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-400">
                          لا توجد مناطق توصيل مطابقة للبحث أو الفلتر المحدد.
                        </td>
                      </tr>
                    ) : (
                      filteredDeliveryZones.map((z) => {
                        const br = branches.find((b) => b.id === z.branchId);
                        const metrics = getZoneMetrics(z);
                        return (
                          <tr key={z.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {getZoneVillageName(z)}
                              </div>
                              {z.code && (
                                <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">{z.code}</div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                              <div className="font-semibold">{z.governorate || '—'}</div>
                              <div className="text-[11px] text-slate-400">{z.district || '—'}</div>
                            </td>
                            <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {br?.name || z.branchId}
                            </td>
                            <td className="py-3 px-4 font-extrabold tabular-nums text-teal-700 dark:text-teal-400 whitespace-nowrap">
                              {formatMoney(z.fee)}
                            </td>
                            <td className="py-3 px-4 text-[11px] text-slate-500">
                              <div>~{z.estimatedMinutes} دقيقة</div>
                              {(Number(z.minOrderAmount || 0) > 0 ||
                                Number(z.freeDeliveryThreshold || 0) > 0) && (
                                <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-x-2">
                                  {Number(z.minOrderAmount || 0) > 0 && (
                                    <span>أدنى: {formatMoney(Number(z.minOrderAmount))}</span>
                                  )}
                                  {Number(z.freeDeliveryThreshold || 0) > 0 && (
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      مجاني ≥ {formatMoney(Number(z.freeDeliveryThreshold))}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-bold tabular-nums">{formatMoney(metrics.revenue)}</div>
                              <div className="text-[11px] text-slate-400">{metrics.ordersCount} طلب</div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  upsertStoreDeliveryZone({
                                    ...z,
                                    active: z.active === false,
                                    updatedAt: new Date().toISOString(),
                                  })
                                }
                                className={`text-[11px] font-bold hover:underline ${
                                  z.active !== false
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-600'
                                }`}
                              >
                                {z.active !== false ? 'نشط' : 'متوقف'}
                              </button>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap no-print">
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingZoneId(z.id);
                                    setZoneBranchId(z.branchId);
                                    setZoneGov(z.governorate || '');
                                    setZoneDist(z.district || '');
                                    setZoneCode(z.code || '');
                                    setZoneName(getZoneVillageName(z));
                                    setZoneFee(String(z.fee));
                                    setZoneMins(String(z.estimatedMinutes));
                                    setZoneMinOrder(String(z.minOrderAmount || 0));
                                    setZoneFreeThreshold(String(z.freeDeliveryThreshold || 0));
                                    setZoneActive(z.active !== false);
                                    setZonePanelView('form');
                                  }}
                                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>تعديل</span>
                                </button>
                                {renderDeleteButton(`dz_${z.id}`, () => {
                                  deleteStoreDeliveryZone(z.id);
                                  if (editingZoneId === z.id) resetZoneForm();
                                })}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  إجمالي المعروض: <strong className="tabular-nums text-slate-700 dark:text-slate-200">{filteredDeliveryZones.length}</strong> منطقة توصيل
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                  <span>
                    مربوط آلياً بالحساب المحاسبي <strong className="font-mono-tabular">{protectedDeliveryAccount.code}</strong> ({protectedDeliveryAccount.name})
                  </span>
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================================================
          TAB 5: العملاء
         ========================================================= */}
      {subTab === 'customers' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي العملاء</div>
              <div className="text-xl font-bold tabular-nums mt-1">{customerStats.count}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">مجموع نقاط الولاء</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-amber-600">{customerStats.totalPoints}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي مشتريات العملاء</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(customerStats.totalSpent)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">متوسط إنفاق العميل</div>
              <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(customerStats.avgSpent)}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm flex items-center gap-2">
                  <Users className="w-4 h-4 text-teal-700" />
                  <span>قائمة العملاء ({filteredCustomers.length})</span>
                </span>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={custSearch}
                      onChange={(e) => setCustSearch(e.target.value)}
                      placeholder="بحث بالاسم أو الهاتف أو المنطقة أو المندوب..."
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                    />
                  </div>
                  <select
                    value={custSort}
                    onChange={(e) => setCustSort(e.target.value as typeof custSort)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="spent_desc">الأعلى إنفاقاً</option>
                    <option value="points_desc">الأعلى نقاطاً</option>
                    <option value="newest">الأحدث تسجيلاً</option>
                    <option value="name_asc">الاسم (أ - ي)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `customers-${currentTenant.slug}.csv`,
                        [
                          'الاسم',
                          'رقم الحساب',
                          'الهاتف',
                          'المحافظة',
                          'المركز / المدينة',
                          'القرية / المنطقة',
                          'العنوان التفصيلي',
                          'المندوب',
                          'نقاط الولاء',
                          'إجمالي المشتريات',
                          'تاريخ التسجيل',
                        ],
                        filteredCustomers.map((c) => {
                          const resolved = resolveEntityGeo(c, storeDeliveryZones);
                          return [
                            c.name,
                            c.accountNumber || '',
                            c.phone,
                            resolved.governorate,
                            resolved.district,
                            resolved.village,
                            c.address || '',
                            c.salesRepName || salesReps.find((r) => r.id === c.salesRepId)?.name || '',
                            c.loyaltyPoints,
                            c.totalSpent,
                            formatDateEn(c.createdAt),
                          ];
                        })
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCustomerId(null);
                      setCustName('');
                      setCustPhone('');
                      setCustAccountNumber('');
                      setCustGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
                      setCustAddress('');
                      setCustSalesRepId('');
                      setCustPoints('0');
                      setCustOpenMode('fixed');
                      setCustOpenFixed('0');
                      setCustOpenDate(getTodayIsoDate());
                      setCustOpenInstallments([]);
                      switchSubTab('customers_new');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-teal-700 text-white font-bold inline-flex items-center gap-1.5 hover:bg-teal-800"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>إضافة عميل جديد</span>
                  </button>
                </div>
              </div>
              <CascadingGeoPicker
                zones={storeDeliveryZones}
                hierarchy={effectiveHierarchy}
                mode="filter"
                showLabels={false}
                compact
                value={custGeoFilter}
                onChange={setCustGeoFilter}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">الاسم والمنطقة</th>
                    <th className="py-2.5 px-4">رقم الحساب</th>
                    <th className="py-2.5 px-4">الهاتف</th>
                    <th className="py-2.5 px-4">المندوب</th>
                    <th className="py-2.5 px-4">رصيد أول المدة</th>
                    <th className="py-2.5 px-4">نقاط الولاء</th>
                    <th className="py-2.5 px-4">إجمالي المشتريات</th>
                    <th className="py-2.5 px-4 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        لا يوجد عملاء مطابقون لمعايير البحث.
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => {
                      const repName = c.salesRepName || salesReps.find((r) => r.id === c.salesRepId)?.name;
                      const resolvedGeo = resolveEntityGeo(c, storeDeliveryZones);
                      const geoPath = formatGeoPath(resolvedGeo);
                      const openAmt =
                        c.openingBalanceMode === 'installments' && c.openingBalanceInstallments?.length
                          ? c.openingBalanceInstallments.reduce((s, r) => s + Number(r.amount || 0), 0)
                          : Number(c.openingBalance || 0);
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-4">
                            <div className="font-bold inline-flex items-center gap-1.5">
                              <span>{c.name}</span>
                              {isSystemCashCustomer(c) && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300">
                                  ثابت
                                </span>
                              )}
                            </div>
                            {geoPath && (
                              <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                                {geoPath}
                              </div>
                            )}
                            {c.address && <div className="text-[11px] text-slate-400">{c.address}</div>}
                          </td>
                          <td className="py-2.5 px-4 font-mono-tabular text-slate-600 dark:text-slate-300">
                            {c.accountNumber || '—'}
                          </td>
                          <td className="py-2.5 px-4 font-mono-tabular">{c.phone}</td>
                          <td className="py-2.5 px-4 font-semibold text-teal-700 dark:text-teal-400">
                            {repName || '—'}
                          </td>
                          <td className="py-2.5 px-4 tabular-nums">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {formatMoney(openAmt)}
                            </div>
                            {c.openingBalanceMode === 'installments' && c.openingBalanceInstallments?.length ? (
                              <div className="text-[10px] text-teal-700 dark:text-teal-400">
                                جدول ({c.openingBalanceInstallments.length} قسط)
                              </div>
                            ) : null}
                          </td>
                          <td className="py-2.5 px-4 tabular-nums font-semibold text-amber-600">{c.loyaltyPoints}</td>
                          <td className="py-2.5 px-4 tabular-nums font-semibold text-teal-700 dark:text-teal-400">
                            {formatMoney(c.totalSpent)}
                          </td>
                          <td className="py-2.5 px-4 text-left space-x-3 space-x-reverse no-print whitespace-nowrap">
                            {canManageCustomers && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rGeo = resolveEntityGeo(c, storeDeliveryZones);
                                    setEditingCustomerId(c.id);
                                    setCustName(c.name);
                                    setCustPhone(c.phone);
                                    setCustAccountNumber(c.accountNumber || '');
                                    setCustGeo({
                                      governorate: rGeo.governorate,
                                      district: rGeo.district,
                                      village: rGeo.village,
                                      deliveryZoneId: rGeo.deliveryZoneId,
                                    });
                                    setCustAddress(c.address || '');
                                    setCustSalesRepId(c.salesRepId || '');
                                    setCustPoints(String(c.loyaltyPoints));
                                    setCustOpenMode(c.openingBalanceMode || 'fixed');
                                    setCustOpenFixed(String(c.openingBalance || 0));
                                    setCustOpenDate(c.openingBalanceDate || getTodayIsoDate());
                                    setCustOpenInstallments(c.openingBalanceInstallments || []);
                                    switchSubTab('customers_new');
                                  }}
                                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>تعديل</span>
                                </button>
                                {can('customers.delete') && !isSystemCashCustomer(c) && renderDeleteButton(`cus_${c.id}`, () => deleteCustomer(c.id))}
                              </>
                            )}
                          </td>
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

      {/* =========================================================
          TAB 6: إضافة عميل جديد / تعديل عميل (مستقلة)
         ========================================================= */}
      {subTab === 'customers_new' && canManageCustomers && (
        <div className="max-w-4xl mx-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 no-print">
            <button
              type="button"
              onClick={() => switchSubTab('customers')}
              className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة إلى قائمة العملاء</span>
            </button>
            {editingCustomerId && (
              <button
                type="button"
                onClick={() => {
                  setEditingCustomerId(null);
                  setCustName('');
                  setCustPhone('');
                  setCustAccountNumber('');
                  setCustGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
                  setCustAddress('');
                  setCustSalesRepId('');
                  setCustPoints('0');
                  setCustOpenMode('fixed');
                  setCustOpenFixed('0');
                  setCustOpenDate(getTodayIsoDate());
                  setCustOpenInstallments([]);
                }}
                className="px-3.5 py-2 rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                <span>تفريغ النموذج لعميل جديد</span>
              </button>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!custName.trim()) return;
              const existing = customers.find((c) => c.id === editingCustomerId);
              const selectedRep = salesReps.find((r) => r.id === custSalesRepId);
              const cleanedInsts =
                custOpenMode === 'installments'
                  ? custOpenInstallments
                      .filter((r) => Number(r.amount) > 0 && r.dueDate)
                      .map((r, idx) => ({ ...r, number: idx + 1 }))
                  : undefined;
              const openTotal = getOpeningBalanceTotal(
                custOpenMode,
                custOpenFixed,
                cleanedInsts || [],
                currentTenant.settings.decimals
              );
              const c: Customer = {
                id: existing ? existing.id : `cus_${Date.now().toString(36)}`,
                tenantId: currentTenant.id,
                name: custName.trim(),
                phone: custPhone.trim(),
                accountNumber: custAccountNumber.trim() || undefined,
                governorate: custGeo.governorate || undefined,
                district: custGeo.district || undefined,
                village: custGeo.village || undefined,
                deliveryZoneId: custGeo.deliveryZoneId || undefined,
                address: custAddress.trim() || undefined,
                salesRepId: custSalesRepId || undefined,
                salesRepName: selectedRep?.name || undefined,
                loyaltyPoints: parseInt(custPoints, 10) || 0,
                totalSpent: existing ? existing.totalSpent : 0,
                openingBalance: openTotal,
                openingBalanceMode: custOpenMode,
                openingBalanceDate: custOpenDate || undefined,
                openingBalanceInstallments: cleanedInsts,
                createdAt: existing ? existing.createdAt : new Date().toISOString(),
              };
              upsertCustomer(c);
              setEditingCustomerId(null);
              setCustName('');
              setCustPhone('');
              setCustAccountNumber('');
              setCustGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
              setCustAddress('');
              setCustSalesRepId('');
              setCustPoints('0');
              setCustOpenMode('fixed');
              setCustOpenFixed('0');
              setCustOpenDate(getTodayIsoDate());
              setCustOpenInstallments([]);
              switchSubTab('customers');
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 text-xs shadow-sm"
          >
            <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="w-9 h-9 rounded-xl bg-teal-700/10 text-teal-700 dark:text-teal-400 flex items-center justify-center">
                <UserPlus className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                  {editingCustomerId ? 'تعديل بطاقة العميل' : 'بطاقة إضافة عميل جديد'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  أدخل بيانات العميل الأساسية وحدد المحافظة والمركز والقرية والعنوان والمندوب
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1.5 text-slate-600 dark:text-slate-300 font-bold">اسم العميل *</label>
                <input
                  type="text"
                  placeholder="الاسم الكامل للعميل"
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block mb-1.5 text-slate-600 dark:text-slate-300 font-bold">رقم الهاتف *</label>
                <input
                  type="text"
                  placeholder="مثال: 99001122"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1.5 text-slate-600 dark:text-slate-300 font-bold">رقم الحساب المحاسبي</label>
                <input
                  type="text"
                  dir="ltr"
                  placeholder="120301-001"
                  value={custAccountNumber}
                  onChange={(e) => setCustAccountNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block mb-1.5 text-slate-600 dark:text-slate-300 font-bold">المندوب المسؤول</label>
                <select
                  value={custSalesRepId}
                  onChange={(e) => setCustSalesRepId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs"
                >
                  <option value="">بدون مندوب محدد</option>
                  {salesReps
                    .filter((r) => r.active)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.code})
                      </option>
                    ))}
                </select>
              </div>
              <div className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  النطاق الجغرافي للعميل (المحافظة ← المركز / المدينة ← القرية / المنطقة)
                </div>
                <CascadingGeoPicker
                  zones={storeDeliveryZones}
                  hierarchy={effectiveHierarchy}
                  value={custGeo}
                  onChange={setCustGeo}
                />
              </div>
              <div>
                <label className="block mb-1.5 text-slate-600 dark:text-slate-300 font-bold">العنوان التفصيلي (الشارع / القطعة / المنزل)</label>
                <input
                  type="text"
                  placeholder="الشارع - رقم المنزل / العمارة - علامة مميزة"
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block mb-1.5 text-slate-600 dark:text-slate-300 font-bold">نقاط الولاء الابتدائية</label>
                <input
                  type="number"
                  min="0"
                  value={custPoints}
                  onChange={(e) => setCustPoints(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs tabular-nums"
                />
              </div>
            </div>

            <OpeningBalanceEditor
              partyLabel="العميل"
              mode={custOpenMode}
              onModeChange={setCustOpenMode}
              fixedAmount={custOpenFixed}
              onFixedAmountChange={setCustOpenFixed}
              date={custOpenDate}
              onDateChange={setCustOpenDate}
              installments={custOpenInstallments}
              onInstallmentsChange={setCustOpenInstallments}
              decimals={currentTenant.settings.decimals}
              formatMoney={formatMoney}
            />

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setEditingCustomerId(null);
                  setCustName('');
                  setCustPhone('');
                  setCustAccountNumber('');
                  setCustAddress('');
                  setCustSalesRepId('');
                  setCustPoints('0');
                  setCustOpenMode('fixed');
                  setCustOpenFixed('0');
                  setCustOpenDate(getTodayIsoDate());
                  setCustOpenInstallments([]);
                  switchSubTab('customers');
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                إلغاء والعودة للقائمة
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-teal-700 text-white font-extrabold hover:bg-teal-800 inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{editingCustomerId ? 'حفظ التعديلات' : 'حفظ العميل'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Product Preview & Print Sheet (Compact High-Density Table for 50+ Variants & Clean Printing) */}
      {activePreviewProduct && (() => {
        const previewCatName = categories.find((c) => c.id === activePreviewProduct.categoryId)?.name || '—';
        const previewBranches = scopedBranches.filter((b) =>
          activePreviewProduct.branchIds.includes(b.id)
        );
        const previewAuthorizedWhs = previewBranches.flatMap(
          (b) => getProductBranchWarehouses(activePreviewProduct, b.id).selected
        );
        const previewTotalStock = roundQty(
          activePreviewProduct.variants.reduce(
            (sum, v) =>
              sum +
              previewBranches.reduce((bSum, b) => bSum + Number(v.stockByBranch[b.id] ?? 0), 0),
            0
          )
        );
        const previewLowVariantsCount = activePreviewProduct.variants.filter((v) =>
          previewBranches.some((b) => Number(v.stockByBranch[b.id] ?? 0) <= v.lowStockThreshold)
        ).length;

        const qPreview = previewVarSearch.trim().toLowerCase();
        const filteredPreviewVariants = activePreviewProduct.variants.filter((v) => {
          if (!qPreview) return true;
          const unitShort = units.find((u) => u.id === v.unitId)?.shortName || '';
          return (
            (v.name || '').toLowerCase().includes(qPreview) ||
            (v.barcode || '').toLowerCase().includes(qPreview) ||
            (v.sku || '').toLowerCase().includes(qPreview) ||
            (v.pluCode || '').toLowerCase().includes(qPreview) ||
            unitShort.toLowerCase().includes(qPreview)
          );
        });

        const filteredStockTotal = roundQty(
          filteredPreviewVariants.reduce(
            (sum, v) =>
              sum +
              previewBranches.reduce((bSum, b) => bSum + Number(v.stockByBranch[b.id] ?? 0), 0),
            0
          )
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2 sm:p-4 print-modal-backdrop">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-6xl max-h-[94dvh] flex flex-col overflow-hidden shadow-xl print-modal-card print:text-black">
              {/* Screen Top Bar */}
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-950/60 no-print shrink-0">
                <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                    {activePreviewProduct.name}
                  </h3>
                  {activePreviewProduct.nameEn && (
                    <span dir="ltr" className="text-xs text-slate-400 truncate">
                      ({activePreviewProduct.nameEn})
                    </span>
                  )}
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{previewCatName}</span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span
                    className={`text-xs font-bold ${
                      activePreviewProduct.active
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {activePreviewProduct.active ? 'نشط' : 'متوقف'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewProductId(null)}
                  aria-label="إغلاق المعاينة"
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable & Printable Body */}
              <div className="p-3 sm:p-4 overflow-y-auto space-y-2.5 text-xs flex-1 print-scroll-area print:space-y-2">
                {/* Formal Compact Print Header (Print-Only) */}
                <div className="hidden print:flex items-end justify-between border-b-2 border-slate-900 pb-1.5 mb-1.5 text-[11px]">
                  <div>
                    <div className="text-sm font-bold text-black">
                      {currentTenant.name} — بطاقة بيانات وتباينات الصنف
                    </div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {activePreviewProduct.name}
                      {activePreviewProduct.nameEn ? ` (${activePreviewProduct.nameEn})` : ''}
                      {' · '}
                      {previewCatName}
                      {' · '}
                      {activePreviewProduct.active ? 'نشط' : 'متوقف'}
                    </div>
                  </div>
                  <div className="text-left text-[10px] text-slate-700 tabular-nums">
                    <div>الفرع الحالي: {currentBranch.name}</div>
                    <div>تاريخ الطباعة: {formatDateTimeEn(new Date())}</div>
                  </div>
                </div>

                {/* Tight Single-Band 4-Cell Summary Strip (Zero Empty Gaps) */}
                <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg divide-x divide-y lg:divide-y-0 divide-slate-200 dark:divide-slate-800 rtl:divide-x-reverse bg-slate-50/70 dark:bg-slate-950/40 print:grid-cols-4 print:divide-y-0 print:bg-white print:border-slate-400">
                  <div className="px-3 py-1.5 print:px-2 print:py-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700">الفئة والتباينات</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums truncate">
                      {previewCatName} · {activePreviewProduct.variants.length} تباين
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700">النطاق المخزني</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums truncate">
                      {previewBranches.length} فرع · {previewAuthorizedWhs.length} مخزن
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700">إجمالي المخزون</div>
                    <div className="font-bold text-teal-700 dark:text-teal-400 print:text-black tabular-nums">
                      {previewTotalStock}{' '}
                      <span className="font-normal text-[10px] text-slate-500 print:text-slate-700">
                        ({previewLowVariantsCount > 0 ? `${previewLowVariantsCount} قرب النفاد` : 'مستقر'})
                      </span>
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700">المتجر الإلكتروني</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                      {activePreviewProduct.showInStore !== false ? 'ظاهر بالمتجر' : 'مخفي'}
                      {activePreviewProduct.isFeatured ? ' · مميز' : ''}
                    </div>
                  </div>
                </div>

                {/* Product Image Gallery Strip (Preview Modal) */}
                {(() => {
                  const previewImgs = normalizeProductImages(activePreviewProduct);
                  if (previewImgs.length === 0) return null;
                  const activeImg = previewImgs[Math.min(previewGalleryIdx, previewImgs.length - 1)] || previewImgs[0];
                  return (
                    <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 no-print">
                      <div className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0">
                        <img src={activeImg} alt={activePreviewProduct.name} className="w-full h-full object-cover" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          معرض صور المنتج ({previewImgs.length} / {MAX_PRODUCT_IMAGES_PER_PRODUCT})
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {previewImgs.map((imgSrc, idx) => (
                            <button
                              key={`${imgSrc.slice(0, 24)}-${idx}`}
                              type="button"
                              onClick={() => setPreviewGalleryIdx(idx)}
                              className={`relative w-10 h-10 rounded-md overflow-hidden border-2 transition-all ${
                                idx === Math.min(previewGalleryIdx, previewImgs.length - 1)
                                  ? 'border-teal-600 ring-1 ring-teal-600/30'
                                  : 'border-slate-200 dark:border-slate-700 opacity-75 hover:opacity-100'
                              }`}
                            >
                              <img src={imgSrc} alt={`${activePreviewProduct.name} ${idx + 1}`} className="w-full h-full object-cover" />
                              {idx === 0 && (
                                <span className="absolute bottom-0 inset-x-0 bg-teal-700/90 text-white text-[8px] font-bold text-center">
                                  رئيسية
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Inline Compact Warehouses & Description Line */}
                {(previewAuthorizedWhs.length > 0 || activePreviewProduct.description) && (
                  <div className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 print:border-slate-300 text-[11px] leading-snug text-slate-700 dark:text-slate-300 print:text-slate-900 flex flex-wrap gap-x-4 gap-y-0.5">
                    {previewAuthorizedWhs.length > 0 && (
                      <span>
                        <strong className="text-slate-900 dark:text-slate-100 print:text-black">المخازن المخولة:</strong>{' '}
                        {previewAuthorizedWhs.map((w) => w.name).join('، ')}
                      </span>
                    )}
                    {activePreviewProduct.description && (
                      <span className="text-slate-500 dark:text-slate-400 print:text-slate-700">
                        <strong className="text-slate-700 dark:text-slate-200 print:text-black">الوصف:</strong>{' '}
                        {activePreviewProduct.description}
                      </span>
                    )}
                  </div>
                )}

                {/* Screen Filter & Barcode Density Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                  <div className="flex items-center gap-2 flex-1 min-w-[200px] max-w-md">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={previewVarSearch}
                        onChange={(e) => setPreviewVarSearch(e.target.value)}
                        placeholder="تصفية التباينات بالاسم أو الباركود أو SKU..."
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {filteredPreviewVariants.length} / {activePreviewProduct.variants.length} تباين
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewShowBarcodes((prev) => !prev)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      previewShowBarcodes
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {previewShowBarcodes ? 'إخفاء رسم الباركود (جدول مضغوط)' : 'إظهار رسم الباركود للطباعة'}
                  </button>
                </div>

                {/* High-Density Structured Variants Table (Zero Clutter, Print Multi-Page Ready) */}
                <div className="border border-slate-200 dark:border-slate-800 print:border-slate-400 rounded-lg overflow-x-auto">
                  <table className="w-full text-right border-collapse text-[11px] print:text-[10px]">
                    <thead className="bg-slate-100 dark:bg-slate-950 print:bg-slate-200 text-slate-700 dark:text-slate-300 print:text-black border-b border-slate-200 dark:border-slate-800 print:border-slate-400 sticky top-0 print:static print:table-header-group">
                      <tr>
                        <th className="py-1.5 px-2 font-bold text-center w-8">#</th>
                        <th className="py-1.5 px-2 font-bold min-w-[140px]">التباين والوحدة</th>
                        <th className="py-1.5 px-2 font-bold min-w-[130px]">الباركود / SKU</th>
                        <th className="py-1.5 px-2 font-bold text-left whitespace-nowrap">التكلفة</th>
                        <th className="py-1.5 px-2 font-bold text-left whitespace-nowrap">السعر</th>
                        <th className="py-1.5 px-2 font-bold text-left whitespace-nowrap">الهامش</th>
                        <th className="py-1.5 px-2 font-bold min-w-[190px]">الأرصدة بالفروع والمخازن</th>
                        <th className="py-1.5 px-2 font-bold text-center whitespace-nowrap">الإجمالي</th>
                        <th className="py-1.5 px-2 font-bold text-center w-12 no-print">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 print:divide-slate-300">
                      {filteredPreviewVariants.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-6 text-center text-slate-400">
                            لا توجد تباينات مطابقة لعبارة البحث "{previewVarSearch}".
                          </td>
                        </tr>
                      ) : (
                        filteredPreviewVariants.map((v, idx) => {
                          const unitName = units.find((u) => u.id === v.unitId)?.shortName || '—';
                          const margin = v.price - v.cost;
                          const marginPct = v.price > 0 ? (margin / v.price) * 100 : 0;
                          const variantTotalQty = roundQty(
                            previewBranches.reduce((sum, b) => sum + Number(v.stockByBranch[b.id] ?? 0), 0)
                          );
                          const isAnyLow = previewBranches.some(
                            (b) => Number(v.stockByBranch[b.id] ?? 0) <= v.lowStockThreshold
                          );
                          const hasAnyStock =
                            Object.values(v.stockByBranch || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005) ||
                            Object.values(v.stockByWarehouse || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005);

                          return (
                            <tr
                              key={v.id}
                              className="even:bg-slate-50/70 dark:even:bg-slate-950/35 hover:bg-teal-50/40 dark:hover:bg-teal-950/20 print:even:bg-slate-50 break-inside-avoid"
                            >
                              <td className="py-1.5 px-2 text-center font-mono-tabular text-slate-400 print:text-slate-700 align-top">
                                {idx + 1}
                              </td>
                              <td className="py-1.5 px-2 align-top">
                                <div className="font-bold text-slate-900 dark:text-slate-100 print:text-black leading-tight">
                                  {v.name || `تباين ${idx + 1}`}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700 mt-0.5">
                                  {unitName}
                                  {v.isWeighable ? ` · ميزان PLU ${v.pluCode || '—'}` : ''}
                                  {(v.salesRepCommission || 0) > 0
                                    ? ` · عمولة ${formatMoney(v.salesRepCommission || 0)}`
                                    : ''}
                                </div>
                              </td>
                              <td className="py-1.5 px-2 font-mono-tabular align-top">
                                <div className="text-slate-800 dark:text-slate-200 print:text-black font-semibold leading-tight">
                                  {v.barcode || '—'}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700">
                                  SKU: {v.sku || '—'}
                                </div>
                                {previewShowBarcodes && v.barcode && (
                                  <div className="mt-1 inline-block bg-white px-1 py-0.5 rounded border border-slate-200">
                                    <BarcodeSvg value={v.barcode} height={18} width={0.95} fontSize={8} />
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-left tabular-nums text-slate-700 dark:text-slate-300 print:text-black whitespace-nowrap align-top">
                                {formatMoney(v.cost)}
                              </td>
                              <td className="py-1.5 px-2 text-left tabular-nums font-bold text-teal-700 dark:text-teal-400 print:text-black whitespace-nowrap align-top">
                                {formatMoney(v.price)}
                              </td>
                              <td className="py-1.5 px-2 text-left tabular-nums whitespace-nowrap align-top">
                                <div
                                  className={`font-semibold ${
                                    margin >= 0
                                      ? 'text-emerald-700 dark:text-emerald-400 print:text-black'
                                      : 'text-rose-600 dark:text-rose-400 print:text-black'
                                  }`}
                                >
                                  {formatMoney(margin)}
                                </div>
                                <div className="text-[10px] text-slate-500 print:text-slate-700">
                                  {marginPct.toFixed(1)}%
                                </div>
                              </td>
                              <td className="py-1.5 px-2 tabular-nums align-top">
                                {previewBranches.length === 0 ? (
                                  <span className="text-slate-400">غير محدد</span>
                                ) : (
                                  <div className="space-y-0.5 leading-tight">
                                    {previewBranches.map((b) => {
                                      const qty = v.stockByBranch[b.id] ?? 0;
                                      const { visible: brVisibleWhs, historicalExtra } = getProductBranchWarehouses(
                                        activePreviewProduct,
                                        b.id
                                      );
                                      const historicalIds = new Set(historicalExtra.map((w) => w.id));
                                      return (
                                        <div key={b.id} className="text-slate-700 dark:text-slate-300 print:text-black">
                                          <span className="font-semibold">{b.name}:</span>{' '}
                                          <span className="font-bold">{qty}</span>
                                          {brVisibleWhs.length > 0 && (
                                            <span className="text-[10px] text-slate-500 dark:text-slate-400 print:text-slate-700">
                                              {' '}
                                              (
                                              {brVisibleWhs
                                                .map((w) => {
                                                  const wQty = v.stockByWarehouse?.[w.id] ?? (w.isDefault ? qty : 0);
                                                  const isHist = historicalIds.has(w.id);
                                                  return `${w.name}: ${wQty}${isHist ? ' غير مفعل' : ''}`;
                                                })
                                                .join(' · ')}
                                              )
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-center tabular-nums whitespace-nowrap align-top">
                                <span
                                  className={`font-bold ${
                                    isAnyLow
                                      ? 'text-amber-700 dark:text-amber-400 print:text-black'
                                      : 'text-slate-900 dark:text-slate-100 print:text-black'
                                  }`}
                                >
                                  {variantTotalQty}
                                </span>
                                {isAnyLow && (
                                  <div className="text-[9px] text-amber-700 dark:text-amber-400 print:text-slate-700">
                                    منخفض
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-center no-print align-top">
                                <button
                                  type="button"
                                  onClick={() => deleteVariantSafely(activePreviewProduct.id, v.id)}
                                  disabled={activePreviewProduct.variants.length <= 1 || hasAnyStock}
                                  title={
                                    activePreviewProduct.variants.length <= 1
                                      ? 'لا يمكن حذف التباين الوحيد'
                                      : hasAnyStock
                                      ? 'لا يمكن حذف تباين له رصيد مخزني'
                                      : 'حذف هذا التباين دون المساس بباركود الباقي'
                                  }
                                  className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-25 disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    {filteredPreviewVariants.length > 0 && (
                      <tfoot className="bg-slate-100/80 dark:bg-slate-950/70 print:bg-slate-100 border-t border-slate-300 dark:border-slate-700 print:border-slate-500 font-bold tabular-nums">
                        <tr>
                          <td colSpan={7} className="py-1.5 px-2 text-slate-700 dark:text-slate-200 print:text-black">
                            إجمالي التباينات المعروضة: {filteredPreviewVariants.length}
                          </td>
                          <td className="py-1.5 px-2 text-center text-teal-800 dark:text-teal-300 print:text-black">
                            {filteredStockTotal}
                          </td>
                          <td className="no-print" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print bg-slate-50/70 dark:bg-slate-950/50 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printDocument(`بطاقة-${activePreviewProduct.name}`)}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة التقرير</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const clone = structuredClone(activePreviewProduct);
                      const imgs = normalizeProductImages(clone);
                      clone.imageUrls = imgs;
                      clone.imageUrl = imgs[0] || '';
                      setPreviewProductId(null);
                      setEditingProduct(clone);
                      setProductModalTab('basic');
                      setExpandedVariantId(clone.variants[0]?.id || null);
                      setImageUploadError('');
                      setImageUploadNotice('');
                      setShowProductModal(true);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-teal-800"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل المنتج والتباينات</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewProductId(null)}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Product & Variants Editor Modal (Clean 3-Tab Layout) */}
      {showProductModal && editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
            {/* Header */}
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
              <div className="flex items-center gap-2 min-w-0">
                <Package className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <h3 className="font-bold text-sm truncate">بيانات المنتج والتباينات والباركود المستقل</h3>
                {editingProduct.name.trim() && (
                  <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 truncate">
                    · {editingProduct.name}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                aria-label="إغلاق"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Clean Internal Tab Bar (Scrollable on Mobile) */}
            <div className="px-3 sm:px-5 pt-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-white dark:bg-slate-900 text-xs shrink-0">
              {(
                [
                  {
                    key: 'basic' as const,
                    label: 'البيانات الأساسية والفروع',
                    badge: `${editingProduct.branchIds.length}`,
                    icon: FolderTree,
                  },
                  {
                    key: 'variants' as const,
                    label: 'التباينات والباركود والمخزون',
                    badge: `${editingProduct.variants.length}`,
                    icon: Layers,
                  },
                  {
                    key: 'store' as const,
                    label: 'المتجر الإلكتروني والوصف',
                    badge: editingProduct.showInStore !== false ? 'ظاهر' : 'مخفي',
                    icon: Store,
                  },
                ]
              ).map((tab) => {
                const Icon = tab.icon;
                const active = productModalTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setProductModalTab(tab.key)}
                    className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-t-lg border-b-2 font-bold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'border-teal-700 text-teal-800 dark:text-teal-300 bg-teal-50/50 dark:bg-teal-950/30'
                        : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Tab Content */}
            <div className="p-3.5 sm:p-5 overflow-y-auto space-y-4 text-xs flex-1">
              {/* TAB 1: Basic Info + Branches & Warehouses */}
              {productModalTab === 'basic' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        اسم المنتج (عربي) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={editingProduct.name}
                        onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                        placeholder="أدخل اسم المنتج..."
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        الاسم بالإنجليزية (Product EN)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={editingProduct.nameEn || ''}
                        onChange={(e) => setEditingProduct({ ...editingProduct, nameEn: e.target.value })}
                        placeholder="Product English Name"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">الفئة</label>
                      <select
                        value={editingProduct.categoryId}
                        onChange={(e) => setEditingProduct({ ...editingProduct, categoryId: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={editingProduct.active}
                          onChange={(e) => setEditingProduct({ ...editingProduct, active: e.target.checked })}
                          className="w-4 h-4 accent-teal-700"
                        />
                        <span>المنتج نشط في شاشة البيع</span>
                      </label>
                    </div>
                  </div>

                  {/* P9-B: Product-level stock tracking flag (ALWAYS visible regardless of enableMultiUnit) */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                    <label className="flex items-start gap-2.5 cursor-pointer" data-testid="product-is-stockable-label">
                      <input
                        type="checkbox"
                        data-testid="product-is-stockable-checkbox"
                        checked={editingProduct.isStockable !== false}
                        onChange={(e) =>
                          setEditingProduct({ ...editingProduct, isStockable: e.target.checked })
                        }
                        className="mt-0.5 w-4 h-4 accent-teal-700"
                      />
                      <div>
                        <span className="font-bold text-slate-900 dark:text-slate-100 block">منتج مخزني</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          إن كان غير مخزني: يُباع ولا يؤثر على المخزون، ويُتتبع فقط عدد الوحدات المُباعة
                        </span>
                      </div>
                    </label>
                  </div>

                  {/* Multi-Image Product Upload (1-5 images, primary + gallery) & Quota Meter */}
                  {(() => {
                    const editingImages = normalizeProductImages(editingProduct);
                    const primaryImage = editingImages[0] || '';
                    const atProductMax = editingImages.length >= MAX_PRODUCT_IMAGES_PER_PRODUCT;
                    const uploadDisabled = imageUploading || modalCatalogImageQuota.isLimitReached || atProductMax;

                    return (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
                          <div className="w-24 h-24 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center relative">
                            {primaryImage ? (
                              <>
                                <img
                                  src={primaryImage}
                                  alt={editingProduct.name || 'صورة المنتج'}
                                  className="w-full h-full object-cover"
                                />
                                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-teal-700/90 text-white text-[9px] font-bold">
                                  رئيسية
                                </span>
                              </>
                            ) : (
                              <div className="flex flex-col items-center justify-center text-slate-400 gap-1 p-2 text-center">
                                <ImageIcon className="w-6 h-6" />
                                <span className="text-[10px] font-semibold">بدون صورة</span>
                              </div>
                            )}
                          </div>
                          <div className="flex-1 space-y-2 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-bold text-slate-800 dark:text-slate-200">
                                صور المنتج (اختيارية · {editingImages.length} / {MAX_PRODUCT_IMAGES_PER_PRODUCT})
                              </div>
                              <span
                                data-testid="modal-image-quota-badge"
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${
                                  modalCatalogImageQuota.isLimitReached
                                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                                    : modalCatalogImageQuota.isWarning
                                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                صور الكتالوج: {modalCatalogImageQuota.totalCount} / {modalCatalogImageQuota.maxCount} ·{' '}
                                {formatCatalogImageMb(modalCatalogImageQuota.totalBytes)} / 7.5 MB
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                              يمكنك رفع حتى {MAX_PRODUCT_IMAGES_PER_PRODUCT} صور للمنتج (بحد أقصى 5 ميجابايت قبل الضغط). الصورة الأولى هي الرئيسية في POS والمتجر الإلكتروني، والباقي في معرض المنتج.
                            </p>
                            {canCatalog && (
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  ref={productImageInputRef}
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  aria-label="رفع صورة المنتج"
                                  onChange={(e) => {
                                    void handleProductImageFilesChange(e.target.files);
                                  }}
                                  className="hidden"
                                />
                                <button
                                  type="button"
                                  disabled={uploadDisabled}
                                  onClick={() => productImageInputRef.current?.click()}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  <span>
                                    {imageUploading
                                      ? 'جارٍ ضغط الصور...'
                                      : modalCatalogImageQuota.isLimitReached
                                      ? 'تم بلوغ سقف صور الكتالوج'
                                      : atProductMax
                                      ? 'الحد الأقصى 5 صور للمنتج'
                                      : editingImages.length > 0
                                      ? 'إضافة صور أخرى'
                                      : 'اختيار صور من الجهاز'}
                                  </span>
                                </button>
                                {editingImages.length === 1 && (
                                  <button
                                    type="button"
                                    onClick={clearAllProductImages}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 font-semibold transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>إزالة الصورة</span>
                                  </button>
                                )}
                                {editingImages.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={clearAllProductImages}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 font-semibold transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>إزالة جميع الصور</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {modalCatalogImageQuota.isLimitReached && (
                          <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              تم بلوغ الحد الأقصى لصور الكتالوج ({modalCatalogImageQuota.maxCount} صورة أو 7.5 MB). يمكنك حفظ المنتج بدون صور جديدة أو إزالة صور حالية لتحرير مساحة.
                            </span>
                          </div>
                        )}

                        {!modalCatalogImageQuota.isLimitReached && modalCatalogImageQuota.isWarning && (
                          <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              تنبيه مبكر: اقتربت من الحد الأقصى لصور الكتالوج ({modalCatalogImageQuota.totalCount} / {modalCatalogImageQuota.maxCount} صورة · {formatCatalogImageMb(modalCatalogImageQuota.totalBytes)} / 7.5 MB).
                            </span>
                          </div>
                        )}

                        {imageUploadNotice && (
                          <div className="text-[11px] font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 rounded-lg px-2.5 py-1.5">
                            {imageUploadNotice}
                          </div>
                        )}

                        {imageUploadError && (
                          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                            {imageUploadError}
                          </div>
                        )}

                        {editingImages.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                            {editingImages.map((imgSrc, idx) => (
                              <div
                                key={`${imgSrc.slice(0, 24)}-${idx}`}
                                className={`rounded-lg border p-1.5 bg-white dark:bg-slate-900 space-y-1.5 ${
                                  idx === 0
                                    ? 'border-teal-500 ring-1 ring-teal-500/20'
                                    : 'border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                <div className="relative aspect-square rounded-md overflow-hidden bg-slate-100 dark:bg-slate-800">
                                  <img
                                    src={imgSrc}
                                    alt={`${editingProduct.name || 'صورة المنتج'} ${idx + 1}`}
                                    className="w-full h-full object-cover"
                                  />
                                  {idx === 0 && (
                                    <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-teal-700/90 text-white text-[9px] font-bold">
                                      الرئيسية
                                    </span>
                                  )}
                                  {canCatalog && (
                                    <button
                                      type="button"
                                      onClick={() => removeProductImageAt(idx)}
                                      aria-label={`حذف الصورة ${idx + 1}`}
                                      title="حذف الصورة"
                                      className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600/90 hover:bg-rose-700 text-white flex items-center justify-center shadow-sm"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                                {canCatalog && idx > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setPrimaryProductImage(idx)}
                                    className="w-full inline-flex items-center justify-center gap-1 py-1 px-1.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-slate-700 dark:text-slate-200 hover:text-teal-700 text-[10px] font-semibold transition-colors"
                                  >
                                    <Star className="w-3 h-3" />
                                    <span>تعيين كرئيسية</span>
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="space-y-3 bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                    <div>
                      <label className="block font-bold text-slate-800 dark:text-slate-200 mb-1">
                        {isSuperAdmin ? 'الأفرع والمخازن المرتبطة بالمنتج' : 'الفرع والمخازن المخوّلة'}
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        اختر الفروع والمخازن التي يظهر ويتوفر فيها هذا المنتج (إلغاء التحديد يخفي ظهور المنتج من المخزن فقط ولا يحذف المخزن)، ثم اضبط الكميات من تبويب «التباينات والباركود والمخزون».
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {(() => {
                        const savedExistingProduct = products.find((p) => p.id === editingProduct.id) || null;
                        const isNewEditingProduct = !savedExistingProduct;
                        return scopedBranches.map((b) => {
                          const branchChecked = editingProduct.branchIds.includes(b.id);
                          const branchWhs = warehouses.filter((w) => w.branchId === b.id);
                          const currentWhIds = editingProduct.warehouseIds || [];
                          return (
                            <div
                              key={b.id}
                              className={`rounded-lg border p-2.5 transition-colors ${
                                branchChecked
                                  ? 'border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900'
                                  : 'border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/40 opacity-75'
                              }`}
                            >
                              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900 dark:text-slate-100">
                                <input
                                  type="checkbox"
                                  checked={branchChecked}
                                  className="accent-teal-700"
                                  onChange={() => {
                                    if (branchChecked && !isNewEditingProduct) {
                                      const branchHasActualStock =
                                        branchWhs.some((w) => getWarehouseStockInProduct(editingProduct, w.id) > 0.0005) ||
                                        editingProduct.variants.some((vr) => Math.abs(Number(vr.stockByBranch?.[b.id] || 0)) > 0.0005) ||
                                        Boolean(
                                          savedExistingProduct &&
                                            (branchWhs.some((w) => getWarehouseStockInProduct(savedExistingProduct, w.id) > 0.0005) ||
                                              savedExistingProduct.variants.some(
                                                (vr) => Math.abs(Number(vr.stockByBranch?.[b.id] || 0)) > 0.0005
                                              ))
                                        );
                                      if (branchHasActualStock) {
                                        notifyToast(
                                          'warning',
                                          `لا يمكن إلغاء تحديد فرع "${b.name}" لوجود أرصدة فعلية في مخازنه — قم بتصفيرها أو تحويلها أولاً.`
                                        );
                                        return;
                                      }
                                    }
                                    const nextBranchIds = branchChecked
                                      ? editingProduct.branchIds.filter((x) => x !== b.id)
                                      : [...editingProduct.branchIds, b.id];
                                    const brWhIds = branchWhs.map((w) => w.id);
                                    const defWh = resolveDefaultWarehouseForBranch(warehouses, b.id);
                                    const nextWhIds = branchChecked
                                      ? currentWhIds.filter((id) => !brWhIds.includes(id))
                                      : Array.from(new Set([...currentWhIds, ...(defWh ? [defWh.id] : brWhIds)]));
                                    const nextStoreBranchIds = Array.isArray(editingProduct.storeBranchIds)
                                      ? branchChecked
                                        ? editingProduct.storeBranchIds.filter((x) => x !== b.id)
                                        : editingProduct.storeBranchIds
                                      : editingProduct.storeBranchIds;
                                    const nextVariants = branchChecked
                                      ? editingProduct.variants.map((vr) => {
                                          const nextStockWh = { ...(vr.stockByWarehouse || {}) };
                                          brWhIds.forEach((wId) => {
                                            nextStockWh[wId] = 0;
                                          });
                                          const nextStockBr = { ...vr.stockByBranch, [b.id]: 0 };
                                          return {
                                            ...vr,
                                            stockByWarehouse: nextStockWh,
                                            stockByBranch: nextStockBr,
                                          };
                                        })
                                      : editingProduct.variants;
                                    setEditingProduct({
                                      ...editingProduct,
                                      branchIds: nextBranchIds,
                                      warehouseIds: nextWhIds,
                                      storeBranchIds: nextStoreBranchIds,
                                      variants: nextVariants,
                                    });
                                  }}
                                />
                                <span>{b.name}</span>
                                <span className="text-[11px] font-mono-tabular text-slate-400">({b.code})</span>
                              </label>
                              {branchWhs.length > 0 && (
                                <div className="mt-2 pr-5 space-y-1.5">
                                  {branchWhs.map((w) => {
                                    const whChecked = currentWhIds.includes(w.id);
                                    const whStockSum = Math.max(
                                      getWarehouseStockInProduct(editingProduct, w.id),
                                      savedExistingProduct ? getWarehouseStockInProduct(savedExistingProduct, w.id) : 0
                                    );
                                    const whLockedByStock = !isNewEditingProduct && whChecked && whStockSum > 0.0005;
                                    return (
                                      <label
                                        key={w.id}
                                        className="flex items-center justify-between gap-2 text-[11px] cursor-pointer text-slate-700 dark:text-slate-300"
                                      >
                                        <span className="flex items-center gap-1.5">
                                          <input
                                            type="checkbox"
                                            checked={whChecked}
                                            className="accent-teal-700"
                                            onChange={() => {
                                              if (!isNewEditingProduct && whChecked && whStockSum > 0.0005) {
                                                notifyToast(
                                                  'warning',
                                                  `لا يمكن إلغاء ربط "${w.name}" لوجود رصيد فعلي مسجل به — قم بتصفير الرصيد أو تحويله أولاً.`
                                                );
                                                return;
                                              }
                                              const nextWhIds = whChecked
                                                ? currentWhIds.filter((id) => id !== w.id)
                                                : [...currentWhIds, w.id];
                                              const branchHasAnySelectedWh = branchWhs.some((bw) =>
                                                nextWhIds.includes(bw.id)
                                              );
                                              let nextBranchIds = editingProduct.branchIds;
                                              let nextStoreBranchIds = editingProduct.storeBranchIds;
                                              if (!whChecked && !nextBranchIds.includes(b.id)) {
                                                nextBranchIds = [...nextBranchIds, b.id];
                                              } else if (whChecked && !branchHasAnySelectedWh) {
                                                nextBranchIds = nextBranchIds.filter((x) => x !== b.id);
                                                if (Array.isArray(nextStoreBranchIds)) {
                                                  nextStoreBranchIds = nextStoreBranchIds.filter((x) => x !== b.id);
                                                }
                                              }
                                              const nextVariants = whChecked
                                                ? editingProduct.variants.map((vr) => {
                                                    const nextStockWh = { ...(vr.stockByWarehouse || {}), [w.id]: 0 };
                                                    const branchSum = roundQty(
                                                      branchWhs.reduce((s, bw) => s + Number(nextStockWh[bw.id] || 0), 0)
                                                    );
                                                    return {
                                                      ...vr,
                                                      stockByWarehouse: nextStockWh,
                                                      stockByBranch: {
                                                        ...vr.stockByBranch,
                                                        [b.id]: branchSum,
                                                      },
                                                    };
                                                  })
                                                : editingProduct.variants;
                                              setEditingProduct({
                                                ...editingProduct,
                                                branchIds: nextBranchIds,
                                                warehouseIds: nextWhIds,
                                                storeBranchIds: nextStoreBranchIds,
                                                variants: nextVariants,
                                              });
                                            }}
                                          />
                                          <span>{w.name}</span>
                                          {whLockedByStock && (
                                            <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                              · به رصيد
                                            </span>
                                          )}
                                        </span>
                                        <span className="text-[11px] text-slate-400">
                                          {WAREHOUSE_TYPE_META[w.type].shortLabel}
                                          {w.isDefault ? ' · افتراضي' : ''}
                                        </span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: Variants, Independent Barcodes & Warehouse Stock (Collapsible Accordion) */}
              {productModalTab === 'variants' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                        التباينات (باركود مستقل لكل تباين)
                      </span>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        انقر على أي تباين لتعديل حقوله وباركوده المستقل ومخزونه دون ازدحام الشاشة.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addVariantToEditing}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold flex items-center gap-1 hover:bg-slate-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة تباين</span>
                    </button>
                  </div>

                  {editingProduct.variants.map((v, idx) => {
                    const isExpanded =
                      editingProduct.variants.length === 1 || expandedVariantId === v.id;
                    const unitShortName = units.find((u) => u.id === v.unitId)?.shortName || '';
                    const marginAmt = v.price - v.cost;
                    const marginPct = v.price > 0 ? (marginAmt / v.price) * 100 : 0;
                    const activeBranches = scopedBranches.filter((b) =>
                      editingProduct.branchIds.includes(b.id)
                    );
                    const totalStock = activeBranches.reduce(
                      (sum, b) => sum + Number(v.stockByBranch[b.id] ?? 0),
                      0
                    );

                    return (
                      <div
                        key={v.id}
                        className={`rounded-xl border transition-colors ${
                          isExpanded
                            ? 'border-teal-500/70 dark:border-teal-600/70 bg-white dark:bg-slate-900 shadow-sm'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                        }`}
                      >
                        {/* Accordion Summary Bar */}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            setExpandedVariantId((prev) => (prev === v.id ? null : v.id))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setExpandedVariantId((prev) => (prev === v.id ? null : v.id));
                            }
                          }}
                          className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                              {v.name || `تباين ${idx + 1}`}
                            </span>
                            {unitShortName && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                ({unitShortName})
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono-tabular text-[11px] text-slate-700 dark:text-slate-300">
                              {v.barcode || 'بدون باركود'}
                            </span>
                            {v.isWeighable && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                <Scale className="w-3 h-3" />
                                PLU: {v.pluCode || '—'}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 text-[11px]">
                            <span className="tabular-nums text-slate-500 dark:text-slate-400">
                              التكلفة: <strong className="text-slate-700 dark:text-slate-200">{formatMoney(v.cost)}</strong>
                              {' ← '}
                              السعر: <strong className="text-teal-700 dark:text-teal-400">{formatMoney(v.price)}</strong>
                            </span>
                            <span className="tabular-nums text-slate-500 dark:text-slate-400">
                              المخزون: <strong className="text-slate-900 dark:text-slate-100">{totalStock}</strong>
                            </span>
                            <button
                              type="button"
                              disabled={editingProduct.variants.length <= 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                const savedProd = products.find((p) => p.id === editingProduct.id);
                                const savedVar = savedProd?.variants.find((sv) => sv.id === v.id);
                                const varHasStock =
                                  Boolean(savedProd) &&
                                  (Object.values(v.stockByBranch || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005) ||
                                    Object.values(v.stockByWarehouse || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005) ||
                                    Boolean(
                                      savedVar &&
                                        (Object.values(savedVar.stockByBranch || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005) ||
                                          Object.values(savedVar.stockByWarehouse || {}).some((q) => Math.abs(Number(q || 0)) > 0.0005))
                                    ));
                                if (varHasStock) {
                                  notifyToast(
                                    'warning',
                                    `لا يمكن حذف التباين "${v.name || ''}" لوجود رصيد مخزني مسجل له — قم بتصفيره أو تسويته أولاً.`
                                  );
                                  return;
                                }
                                const remaining = editingProduct.variants.filter((item) => item.id !== v.id);
                                setEditingProduct({ ...editingProduct, variants: remaining });
                                if (expandedVariantId === v.id) {
                                  setExpandedVariantId(remaining[0]?.id || null);
                                }
                              }}
                              title="حذف هذا التباين"
                              className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-25"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            {editingProduct.variants.length > 1 &&
                              (isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-slate-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400" />
                              ))}
                          </div>
                        </div>

                        {/* Expanded Variant Editor Body */}
                        {isExpanded && (
                          <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                            {/* Labeled Core Fields + Auto Margin */}
                            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                              <div className="col-span-2 sm:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  اسم التباين
                                </label>
                                <input
                                  type="text"
                                  value={v.name}
                                  onChange={(e) => {
                                    const next = [...editingProduct.variants];
                                    next[idx] = { ...v, name: e.target.value };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  placeholder="مثال: حبة / كرتون 12"
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  SKU
                                </label>
                                <input
                                  type="text"
                                  value={v.sku}
                                  onChange={(e) => {
                                    const next = [...editingProduct.variants];
                                    next[idx] = { ...v, sku: e.target.value };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  placeholder="SKU"
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  الوحدة
                                </label>
                                <select
                                  value={v.unitId}
                                  data-testid={`variant-base-unit-select-${idx}`}
                                  onChange={(e) => {
                                    const nextUnitId = e.target.value;
                                    if (nextUnitId !== v.unitId && hasAdditionalVariantUnits(v)) {
                                      setPendingBaseUnitChange({
                                        variantIdx: idx,
                                        variantName: v.name || `#${idx + 1}`,
                                        nextUnitId,
                                        extraCount: countAdditionalVariantUnits(v),
                                      });
                                      return;
                                    }
                                    const next = [...editingProduct.variants];
                                    next[idx] = { ...v, unitId: nextUnitId };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                                >
                                  {units.map((u) => (
                                    <option key={u.id} value={u.id}>
                                      {u.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label
                                  className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"
                                  title={
                                    editingProduct.isStockable === false
                                      ? 'تكلفة المنتج غير المخزني لا تُستخدم في المخزون. تستخدم فقط لحساب الربح الإجمالي.'
                                      : undefined
                                  }
                                >
                                  التكلفة
                                  {editingProduct.isStockable === false && (
                                    <span
                                      className="mr-1 inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-[9px] font-bold cursor-help"
                                      title="تكلفة المنتج غير المخزني لا تُستخدم في المخزون. تستخدم فقط لحساب الربح الإجمالي."
                                    >
                                      !
                                    </span>
                                  )}
                                </label>
                                <input
                                  type="number"
                                  step="any"
                                  value={v.cost}
                                  title={
                                    editingProduct.isStockable === false
                                      ? 'تكلفة المنتج غير المخزني لا تُستخدم في المخزون. تستخدم فقط لحساب الربح الإجمالي.'
                                      : undefined
                                  }
                                  onChange={(e) => {
                                    const next = [...editingProduct.variants];
                                    next[idx] = { ...v, cost: parseFloat(e.target.value) || 0 };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                                />
                                {editingProduct.isStockable === false && (
                                  <p
                                    data-testid={`non-stockable-cost-hint-${idx}`}
                                    className="mt-1 text-[10px] leading-snug text-amber-700 dark:text-amber-300"
                                  >
                                    تكلفة المنتج غير المخزني لا تُستخدم في المخزون. تستخدم فقط لحساب الربح الإجمالي.
                                  </p>
                                )}
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  سعر البيع
                                </label>
                                <input
                                  type="number"
                                  step="any"
                                  value={v.price}
                                  onChange={(e) => {
                                    const next = [...editingProduct.variants];
                                    next[idx] = { ...v, price: parseFloat(e.target.value) || 0 };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums font-bold"
                                />
                              </div>
                            </div>

                            {/* Co-located Independent Barcode Block + Live Profit Margin */}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                              <div className="sm:col-span-5">
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  الباركود المستقل
                                </label>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={v.barcode}
                                    onChange={(e) => {
                                      const next = [...editingProduct.variants];
                                      next[idx] = { ...v, barcode: e.target.value };
                                      setEditingProduct({ ...editingProduct, variants: next });
                                    }}
                                    placeholder="أدخل أو امسح الباركود"
                                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono-tabular"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const generated = `629${Math.floor(1000000000 + Math.random() * 8999999999)}`;
                                      const next = [...editingProduct.variants];
                                      next[idx] = { ...v, barcode: generated };
                                      setEditingProduct({ ...editingProduct, variants: next });
                                    }}
                                    title="توليد باركود تلقائي فريد"
                                    className="shrink-0 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    <span>توليد</span>
                                  </button>
                                </div>
                              </div>

                              <div className="sm:col-span-4 flex justify-center">
                                <div className="bg-white px-2.5 py-1 rounded border border-slate-200">
                                  <BarcodeSvg value={v.barcode} height={26} width={1.2} fontSize={9} />
                                </div>
                              </div>

                              <div className="sm:col-span-3 text-left sm:text-right">
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">هامش الربح</div>
                                <div
                                  className={`font-bold tabular-nums text-xs ${
                                    marginAmt >= 0
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {formatMoney(marginAmt)} ({marginPct.toFixed(1)}%)
                                </div>
                              </div>
                            </div>

                            {/* Low stock threshold, Sales Rep Commission, and Progressive Scale PLU */}
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                              <div>
                                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                  حد تنبيه النفاد (لكل مخزن)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  value={v.lowStockThreshold}
                                  onChange={(e) => {
                                    const next = [...editingProduct.variants];
                                    next[idx] = { ...v, lowStockThreshold: parseInt(e.target.value, 10) || 0 };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-indigo-700 dark:text-indigo-300 font-semibold mb-1">
                                  عمولة المندوب الثابتة (للقطعة)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  disabled={!canEditCommission}
                                  value={v.salesRepCommission ?? 0}
                                  onChange={(e) => {
                                    if (!canEditCommission) return;
                                    const next = [...editingProduct.variants];
                                    next[idx] = {
                                      ...v,
                                      salesRepCommission: Math.max(0, parseFloat(e.target.value) || 0),
                                    };
                                    setEditingProduct({ ...editingProduct, variants: next });
                                  }}
                                  placeholder="0"
                                  className="w-full rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/30 px-2.5 py-1.5 tabular-nums font-bold text-indigo-800 dark:text-indigo-200 disabled:opacity-60"
                                />
                              </div>
                              <div className="pb-1.5">
                                <label className="flex items-center gap-2 cursor-pointer font-semibold text-[11px] text-slate-700 dark:text-slate-300">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(v.isWeighable)}
                                    onChange={(e) => {
                                      const next = [...editingProduct.variants];
                                      next[idx] = {
                                        ...v,
                                        isWeighable: e.target.checked,
                                        pluCode: e.target.checked
                                          ? v.pluCode || String(Math.floor(100 + Math.random() * 900)).padStart(5, '0')
                                          : v.pluCode,
                                      };
                                      setEditingProduct({ ...editingProduct, variants: next });
                                    }}
                                    className="accent-teal-700"
                                  />
                                  <span>صنف وزن (ميزان إلكتروني)</span>
                                </label>
                              </div>
                              {v.isWeighable && (
                                <div>
                                  <label className="block text-[11px] text-teal-700 dark:text-teal-400 font-semibold mb-1">
                                    رمز الميزان PLU (5 أرقام)
                                  </label>
                                  <input
                                    type="text"
                                    maxLength={5}
                                    value={v.pluCode || ''}
                                    onChange={(e) => {
                                      const digits = e.target.value.replace(/\D/g, '').slice(0, 5);
                                      const next = [...editingProduct.variants];
                                      next[idx] = { ...v, pluCode: digits };
                                      setEditingProduct({ ...editingProduct, variants: next });
                                    }}
                                    placeholder="00101"
                                    className="w-full rounded-lg border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono-tabular"
                                  />
                                </div>
                              )}
                            </div>

                            {/* P9-B: Variant-level Multi-Unit Editor (shown ONLY when settings.enableMultiUnit=true) */}
                            {isMultiUnitEnabled(currentTenant.settings) && (
                              <VariantUnitsEditor
                                variant={v}
                                units={units}
                                decimals={currentTenant.settings.decimals}
                                formatMoney={formatMoney}
                                onChangeUnits={(nextUnits) => {
                                  const next = [...editingProduct.variants];
                                  next[idx] = { ...v, variantUnits: nextUnits };
                                  setEditingProduct({ ...editingProduct, variants: next });
                                }}
                              />
                            )}

                            {/* Stock ONLY for Authorized Warehouses per Active Branch */}
                            {activeBranches.length === 0 ? (
                              <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-200">
                                <span>لم يتم تحديد فرع ومخزن لهذا المنتج بعد. اختر المخازن المخولة أولاً لإدخال الأرصدة.</span>
                                <button
                                  type="button"
                                  onClick={() => setProductModalTab('basic')}
                                  className="px-2.5 py-1 rounded bg-amber-600 text-white font-bold hover:bg-amber-700"
                                >
                                  تحديد الفروع والمخازن
                                </button>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                                {activeBranches.map((b) => {
                                  const brWhs = warehouses.filter((w) => w.branchId === b.id);
                                  const { visible: scopedWhs, historicalExtra } = getProductBranchWarehouses(
                                    editingProduct,
                                    b.id
                                  );
                                  const historicalIds = new Set(historicalExtra.map((w) => w.id));
                                  const branchTotal = v.stockByBranch[b.id] ?? 0;

                                  if (brWhs.length > 0 && scopedWhs.length === 0) {
                                    return null;
                                  }

                                  if (scopedWhs.length <= 1) {
                                    const singleWh = scopedWhs[0];
                                    const val = singleWh
                                      ? v.stockByWarehouse?.[singleWh.id] ?? (singleWh.isDefault ? branchTotal : 0)
                                      : branchTotal;
                                    const isHistorical = singleWh ? historicalIds.has(singleWh.id) : false;
                                    return (
                                      <div
                                        key={b.id}
                                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 flex items-center justify-between gap-3"
                                      >
                                        <div className="min-w-0">
                                          <div className="text-[11px] font-bold text-slate-800 dark:text-slate-200 truncate">
                                            {b.name}
                                          </div>
                                          {singleWh && (
                                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                              {singleWh.name}
                                              {isHistorical ? ' · رصيد غير مفعل' : ''}
                                            </div>
                                          )}
                                        </div>
                                        <input
                                          type="number"
                                          step="any"
                                          value={val}
                                          onChange={(e) => {
                                            const parsed = parseFloat(e.target.value) || 0;
                                            const nextWhMap = { ...(v.stockByWarehouse || {}) };
                                            if (singleWh) nextWhMap[singleWh.id] = parsed;
                                            const branchSum =
                                              brWhs.length > 0
                                                ? roundQty(
                                                    brWhs.reduce((s, bw) => s + Number(nextWhMap[bw.id] || 0), 0)
                                                  )
                                                : roundQty(parsed);
                                            const next = [...editingProduct.variants];
                                            next[idx] = {
                                              ...v,
                                              stockByWarehouse: nextWhMap,
                                              stockByBranch: {
                                                ...v.stockByBranch,
                                                [b.id]: branchSum,
                                              },
                                            };
                                            setEditingProduct({ ...editingProduct, variants: next });
                                          }}
                                          className="w-28 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums text-xs font-semibold text-center"
                                        />
                                      </div>
                                    );
                                  }

                                  return (
                                    <div
                                      key={b.id}
                                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-1.5"
                                    >
                                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                        <span>{b.name}</span>
                                        <span className="font-mono-tabular text-teal-700 dark:text-teal-400">
                                          إجمالي الفرع: {branchTotal}
                                        </span>
                                      </div>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                        {scopedWhs.map((w) => {
                                          const currentWhVal =
                                            v.stockByWarehouse?.[w.id] ?? (w.isDefault ? v.stockByBranch[b.id] ?? 0 : 0);
                                          const isHistorical = historicalIds.has(w.id);
                                          return (
                                            <div key={w.id}>
                                              <label
                                                className={`block text-[11px] mb-0.5 truncate ${
                                                  isHistorical
                                                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                                    : 'text-slate-500 dark:text-slate-400'
                                                }`}
                                                title={w.name}
                                              >
                                                {w.name}
                                                {isHistorical ? ' (غير مفعل)' : ''}
                                              </label>
                                              <input
                                                type="number"
                                                step="any"
                                                value={currentWhVal}
                                                onChange={(e) => {
                                                  const val = parseFloat(e.target.value) || 0;
                                                  const nextWhMap: Record<string, number> = {
                                                    ...(v.stockByWarehouse || {}),
                                                  };
                                                  brWhs.forEach((bw) => {
                                                    if (nextWhMap[bw.id] === undefined) {
                                                      nextWhMap[bw.id] = bw.isDefault ? v.stockByBranch[b.id] ?? 0 : 0;
                                                    }
                                                  });
                                                  nextWhMap[w.id] = val;
                                                  const branchSum = roundQty(
                                                    brWhs.reduce((s, bw) => s + Number(nextWhMap[bw.id] || 0), 0)
                                                  );
                                                  const next = [...editingProduct.variants];
                                                  next[idx] = {
                                                    ...v,
                                                    stockByWarehouse: nextWhMap,
                                                    stockByBranch: {
                                                      ...v.stockByBranch,
                                                      [b.id]: branchSum,
                                                    },
                                                  };
                                                  setEditingProduct({ ...editingProduct, variants: next });
                                                }}
                                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums text-[11px]"
                                              />
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* TAB 3: Storefront Visibility, Branch Inheritance & Variants Store Matrix */}
              {productModalTab === 'store' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-4 p-3.5 rounded-xl bg-teal-50/50 dark:bg-teal-950/20 border border-teal-200 dark:border-teal-800 font-semibold">
                    <label className="flex items-center gap-2 cursor-pointer text-teal-900 dark:text-teal-200">
                      <input
                        type="checkbox"
                        className="w-4 h-4 accent-teal-700"
                        checked={editingProduct.showInStore !== false}
                        onChange={(e) => setEditingProduct({ ...editingProduct, showInStore: e.target.checked })}
                      />
                      <span>إظهار المنتج في المتجر الإلكتروني (/store)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        className="w-4 h-4 accent-amber-600"
                        checked={Boolean(editingProduct.isFeatured)}
                        onChange={(e) => setEditingProduct({ ...editingProduct, isFeatured: e.target.checked })}
                      />
                      <span>منتج مميز في المتجر</span>
                    </label>
                  </div>

                  {editingProduct.showInStore !== false ? (
                    <>
                      {/* Branch Inheritance Selector (avoids duplicating branch checkboxes by default) */}
                      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2.5">
                        <div className="font-bold text-slate-800 dark:text-slate-200">نطاق الفروع في المتجر الإلكتروني</div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingProduct({ ...editingProduct, storeBranchIds: undefined })}
                            className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                              !Array.isArray(editingProduct.storeBranchIds)
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            مطابق لفروع المنتج الأساسية (افتراضي)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingProduct({
                                ...editingProduct,
                                storeBranchIds: Array.isArray(editingProduct.storeBranchIds)
                                  ? editingProduct.storeBranchIds
                                  : [...editingProduct.branchIds],
                              })
                            }
                            className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                              Array.isArray(editingProduct.storeBranchIds)
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            تخصيص فروع محددة للمتجر
                          </button>
                        </div>

                        {Array.isArray(editingProduct.storeBranchIds) && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {scopedBranches.map((b) => {
                              const storeBranches = editingProduct.storeBranchIds || [];
                              const checked = storeBranches.includes(b.id);
                              return (
                                <label
                                  key={b.id}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    className="accent-teal-700"
                                    checked={checked}
                                    onChange={() => {
                                      const next = checked
                                        ? storeBranches.filter((x) => x !== b.id)
                                        : [...storeBranches, b.id];
                                      setEditingProduct({ ...editingProduct, storeBranchIds: next });
                                    }}
                                  />
                                  <span>{b.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                          وصف المنتج للمتجر الإلكتروني (اختياري)
                        </label>
                        <textarea
                          rows={3}
                          value={editingProduct.description || ''}
                          onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                          placeholder="تفاصيل المنتج ومميزاته التي تظهر للعملاء في صفحة المنتج..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                      </div>

                      {/* Consolidated Variants Store Visibility Table */}
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                        <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-bold text-[11px] text-slate-700 dark:text-slate-300">
                          تخصيص عرض التباينات داخل المتجر الإلكتروني
                        </div>
                        <table className="w-full text-xs text-right">
                          <thead className="bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 border-b border-slate-100 dark:border-slate-800">
                            <tr>
                              <th className="py-2 px-3">التباين</th>
                              <th className="py-2 px-3">السعر</th>
                              <th className="py-2 px-3 text-center">إظهار في المتجر</th>
                              <th className="py-2 px-3 text-center">تباين مميز</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {editingProduct.variants.map((v, idx) => (
                              <tr key={v.id}>
                                <td className="py-2 px-3 font-semibold">{v.name || `تباين ${idx + 1}`}</td>
                                <td className="py-2 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                                  {formatMoney(v.price)}
                                </td>
                                <td className="py-2 px-3 text-center">
                                  <input
                                    type="checkbox"
                                    aria-label={`إظهار ${v.name} في المتجر`}
                                    checked={v.showInStore !== false}
                                    onChange={(e) => {
                                      const next = [...editingProduct.variants];
                                      next[idx] = { ...v, showInStore: e.target.checked };
                                      setEditingProduct({ ...editingProduct, variants: next });
                                    }}
                                    className="w-4 h-4 accent-teal-700 cursor-pointer"
                                  />
                                </td>
                                <td className="py-2 px-3 text-center">
                                  <input
                                    type="checkbox"
                                    aria-label={`تمييز ${v.name} في المتجر`}
                                    checked={Boolean(v.isFeatured)}
                                    disabled={v.showInStore === false}
                                    onChange={(e) => {
                                      const next = [...editingProduct.variants];
                                      next[idx] = { ...v, isFeatured: e.target.checked };
                                      setEditingProduct({ ...editingProduct, variants: next });
                                    }}
                                    className="w-4 h-4 accent-amber-600 cursor-pointer disabled:opacity-35"
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-center text-slate-500 dark:text-slate-400">
                      هذا المنتج مخفي حالياً من المتجر الإلكتروني، ولذلك تم تعطيل خيارات العرض والوصف للتباينات تلقائياً.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/50">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {editingProduct.variants.length} تباين · {editingProduct.branchIds.length} فرع · {(editingProduct.warehouseIds?.length ?? editingProduct.branchIds.length)} مخزن
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowProductModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!editingProduct.name.trim()) {
                      notifyToast('error', 'يرجى إدخال اسم المنتج.');
                      setProductModalTab('basic');
                      return;
                    }
                    if (editingProduct.branchIds.length === 0) {
                      notifyToast('warning', 'يرجى تحديد فرع ومخزن واحد على الأقل للمنتج.');
                      setProductModalTab('basic');
                      return;
                    }
                    if (isMultiUnitEnabled(currentTenant.settings)) {
                      for (const v of editingProduct.variants) {
                        if (v.variantUnits && v.variantUnits.length > 0) {
                          const res = validateVariantUnits(v, v.variantUnits);
                          if (!res.valid) {
                            notifyToast('error', `تباين "${v.name}": ${res.error}`);
                            setProductModalTab('variants');
                            return;
                          }
                        }
                      }
                    }
                    upsertProduct({
                      ...editingProduct,
                      isStockable: editingProduct.isStockable !== false,
                    });
                    setShowProductModal(false);
                  }}
                  className="px-5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 shadow-sm"
                >
                  حفظ المنتج
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Excel Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 no-print backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/50">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  استيراد المنتجات والتباينات من إكسيل (Excel)
                </h3>
              </div>
              <button type="button" onClick={() => setShowImportModal(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="font-bold text-emerald-900 dark:text-emerald-200">
                    نموذج الاستيراد القياسي (.xlsx)
                  </div>
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    قم بتحميل النموذج، وتعبئة المنتجات والتباينات والباركودات والأسعار، ثم ارفع الملف للمعاينة والاستيراد المباشر.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadExcelTemplate}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل نموذج الإكسيل</span>
                </button>
              </div>

              {isSuperAdmin && (
                <div className="space-y-1.5">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    الفروع المستهدفة للاستيراد
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {scopedBranches.map((b) => {
                      const checked = importBranchIds.includes(b.id);
                      return (
                        <label
                          key={b.id}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer ${
                            checked
                              ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setImportBranchIds((prev) =>
                                e.target.checked ? [...prev, b.id] : prev.filter((id) => id !== b.id)
                              );
                            }}
                            className="accent-teal-700"
                          />
                          <span>{b.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center bg-slate-50/50 dark:bg-slate-950/40 space-y-2">
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={(e) => handleExcelFileChange(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <Upload className="w-7 h-7 text-teal-700 dark:text-teal-400 mx-auto" />
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {importFileName ? `الملف المختار: ${importFileName}` : 'اختر ملف إكسيل (.xlsx / .csv) لرفعه ومعاينته'}
                </div>
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold hover:bg-slate-800"
                >
                  اختيار ملف من الجهاز
                </button>
              </div>

              {importError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
                  {importError}
                </div>
              )}

              {importRows.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between font-bold text-slate-800 dark:text-slate-200">
                    <span>معاينة البيانات المستوردة ({importRows.length} صف)</span>
                    <span className="text-[11px] font-normal text-slate-500">
                      سيتم دمج التباينات التي تشترك في نفس اسم المنتج تلقائياً
                    </span>
                  </div>
                  <div className="overflow-x-auto max-h-64 rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-right text-[11px]">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                        <tr>
                          <th className="py-2 px-3">الإجراء</th>
                          <th className="py-2 px-3">المنتج</th>
                          <th className="py-2 px-3">الفئة</th>
                          <th className="py-2 px-3">التباين</th>
                          <th className="py-2 px-3">الباركود</th>
                          <th className="py-2 px-3">SKU</th>
                          <th className="py-2 px-3">التكلفة</th>
                          <th className="py-2 px-3">السعر</th>
                          <th className="py-2 px-3">الرصيد</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {importRows.map((r) => (
                          <tr key={r.rowIndex}>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span
                                className={`font-semibold ${
                                  r.actionLabel === 'تحديث تباين'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : r.actionLabel === 'إضافة تباين'
                                    ? 'text-indigo-700 dark:text-indigo-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {r.actionLabel}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-bold">{r.productName}</td>
                            <td className="py-2 px-3 text-slate-500">{r.categoryName}</td>
                            <td className="py-2 px-3">{r.variantName}</td>
                            <td className="py-2 px-3 font-mono-tabular">{r.barcode}</td>
                            <td className="py-2 px-3 font-mono-tabular">{r.sku}</td>
                            <td className="py-2 px-3 tabular-nums">{formatMoney(r.cost)}</td>
                            <td className="py-2 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                              {formatMoney(r.price)}
                            </td>
                            <td className="py-2 px-3 tabular-nums">{r.stock}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/40">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={importRows.length === 0}
                onClick={handleConfirmExcelImport}
                className="px-5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-40"
              >
                تأكيد استيراد {importRows.length > 0 ? `(${importRows.length} صف)` : ''}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          MODAL: استيراد مناطق ورسوم التوصيل من Excel / CSV
         ========================================================= */}
      {showZoneImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  استيراد مناطق ورسوم التوصيل من Excel
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  يدعم ملفات (.xlsx / .csv) مع مطابقة الفرع والحساب المحاسبي تلقائياً
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowZoneImportModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/20 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-teal-900 dark:text-teal-200">
                    نطاق الفرع عند الاستيراد:{' '}
                    {isSuperAdmin ? 'حسب عمود الفرع بالملف (افتراضي: الفرع الحالي)' : currentBranch.name}
                  </div>
                  <div className="text-teal-700 dark:text-teal-300 mt-0.5">
                    يتم ربط جميع المناطق المستوردة آلياً بالحساب المحاسبي المحمي ({protectedDeliveryAccount.code} — {protectedDeliveryAccount.name}).
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadZonesTemplate}
                  className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold inline-flex items-center gap-1.5 hover:bg-teal-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>تنزيل النموذج المعتمد</span>
                </button>
              </div>

              <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center space-y-2 bg-slate-50/70 dark:bg-slate-950/40">
                <input
                  ref={zoneExcelInputRef}
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={(e) => handleZoneExcelFileChange(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <Upload className="w-7 h-7 text-indigo-600 mx-auto" />
                <div className="font-semibold text-slate-700 dark:text-slate-200">
                  {zoneImportFileName ? `الملف المختار: ${zoneImportFileName}` : 'اختر ملف Excel (.xlsx) أو CSV'}
                </div>
                <button
                  type="button"
                  onClick={() => zoneExcelInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>اختيار ملف من الجهاز</span>
                </button>
              </div>

              {zoneImportError && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 text-rose-700 dark:text-rose-300 font-semibold">
                  {zoneImportError}
                </div>
              )}

              {zoneImportRows.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="font-bold">معاينة المناطق المقروءة ({zoneImportRows.length} صف)</span>
                    <span className="text-[11px] text-slate-500">
                      جديد: {zoneImportRows.filter((r) => r.actionLabel === 'منطقة جديدة').length} · تحديث:{' '}
                      {zoneImportRows.filter((r) => r.actionLabel === 'تحديث منطقة').length}
                    </span>
                  </div>
                  <div className="max-h-72 overflow-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 sticky top-0">
                        <tr>
                          <th className="py-2 px-3">الإجراء</th>
                          <th className="py-2 px-3">الفرع</th>
                          <th className="py-2 px-3">المحافظة</th>
                          <th className="py-2 px-3">المركز / المدينة</th>
                          <th className="py-2 px-3">الكود</th>
                          <th className="py-2 px-3">القرية / المنطقة</th>
                          <th className="py-2 px-3">الرسوم</th>
                          <th className="py-2 px-3">المدة</th>
                          <th className="py-2 px-3">الأدنى</th>
                          <th className="py-2 px-3">المجاني</th>
                          <th className="py-2 px-3">الحساب المحاسبي</th>
                          <th className="py-2 px-3">الحالة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {zoneImportRows.map((r) => (
                          <tr key={r.rowIndex}>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span
                                className={`font-semibold ${
                                  r.actionLabel === 'تحديث منطقة'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {r.actionLabel}
                              </span>
                            </td>
                            <td className="py-2 px-3">{r.branchName}</td>
                            <td className="py-2 px-3">{r.governorate}</td>
                            <td className="py-2 px-3">{r.district}</td>
                            <td className="py-2 px-3 font-mono-tabular">{r.code || '—'}</td>
                            <td className="py-2 px-3 font-bold">{r.name}</td>
                            <td className="py-2 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                              {formatMoney(r.fee)}
                            </td>
                            <td className="py-2 px-3 tabular-nums">{r.estimatedMinutes} د</td>
                            <td className="py-2 px-3 tabular-nums">
                              {r.minOrderAmount > 0 ? formatMoney(r.minOrderAmount) : '—'}
                            </td>
                            <td className="py-2 px-3 tabular-nums">
                              {r.freeDeliveryThreshold > 0 ? formatMoney(r.freeDeliveryThreshold) : '—'}
                            </td>
                            <td className="py-2 px-3 text-[11px]">
                              <span className="font-mono-tabular font-bold">{r.accountCode}</span> — {r.accountName}
                            </td>
                            <td className="py-2 px-3">{r.active ? 'نشط' : 'متوقف'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/40">
              <button
                type="button"
                onClick={() => setShowZoneImportModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={zoneImportRows.length === 0}
                onClick={handleConfirmZoneExcelImport}
                className="px-5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-40"
              >
                تأكيد استيراد {zoneImportRows.length > 0 ? `(${zoneImportRows.length} منطقة)` : ''}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingBaseUnitChange && editingProduct && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          data-testid="base-unit-change-modal"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                تأكيد تغيير الوحدة الأساسية
              </h3>
            </div>
            <div className="px-5 py-4 space-y-2 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
              <p>
                يوجد وحدات إضافية مرتبطة بهذا التباين. تغيير الوحدة الأساسية سيحذفها. هل تريد المتابعة؟
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                التباين: <span className="font-semibold text-slate-800 dark:text-slate-200">{pendingBaseUnitChange.variantName}</span> — عدد الوحدات الإضافية: <span className="font-bold tabular-nums">{pendingBaseUnitChange.extraCount}</span>
              </p>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="cancel-base-unit-change-btn"
                onClick={() => setPendingBaseUnitChange(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="button"
                data-testid="confirm-base-unit-change-btn"
                onClick={() => {
                  const next = [...editingProduct.variants];
                  const target = next[pendingBaseUnitChange.variantIdx];
                  if (target) {
                    next[pendingBaseUnitChange.variantIdx] = {
                      ...target,
                      unitId: pendingBaseUnitChange.nextUnitId,
                      variantUnits: [],
                    };
                    setEditingProduct({ ...editingProduct, variants: next });
                  }
                  setPendingBaseUnitChange(null);
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
              >
                حذف الوحدات الإضافية والمتابعة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
