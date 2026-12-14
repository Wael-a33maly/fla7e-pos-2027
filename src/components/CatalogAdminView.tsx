import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FolderTree,
  Package,
  Plus,
  Printer,
  Scale,
  Search,
  Store,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Branch, Category, Customer, Product, ProductVariant, Unit } from '../types/pos';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import { BarcodeSvg } from './BarcodeSvg';

type CatalogSubTab = 'products' | 'categories' | 'units' | 'branches' | 'customers';

export const CatalogAdminView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    canAccessShift,
    categories,
    units,
    products,
    customers,
    shifts,
    formatMoney,
    upsertProduct,
    deleteProduct,
    deleteVariantSafely,
    upsertCategory,
    deleteCategory,
    upsertUnit,
    deleteUnit,
    upsertBranch,
    deleteBranch,
    upsertCustomer,
    deleteCustomer,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
  } = usePos();

  const scopedBranches = useMemo(
    () => (isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)),
    [branches, currentBranch.id, isSuperAdmin]
  );

  const [subTab, setSubTab] = useState<CatalogSubTab>('products');

  useEffect(() => {
    if (
      activeSubTab === 'products' ||
      activeSubTab === 'categories' ||
      activeSubTab === 'units' ||
      activeSubTab === 'branches' ||
      activeSubTab === 'customers'
    ) {
      setSubTab(activeSubTab);
    }
  }, [activeSubTab]);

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
  const [custSearch, setCustSearch] = useState('');
  const [custSort, setCustSort] = useState<'spent_desc' | 'points_desc' | 'newest' | 'name_asc'>('spent_desc');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Product modal & preview state
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [previewProductId, setPreviewProductId] = useState<string | null>(null);

  const activePreviewProduct = useMemo(
    () => (previewProductId ? products.find((p) => p.id === previewProductId) || null : null),
    [previewProductId, products]
  );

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

  // Customer form (create or edit)
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custPoints, setCustPoints] = useState('0');

  // Products Metrics & Filtering
  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (effectiveBranchFilter !== 'all' && !p.branchIds.includes(effectiveBranchFilter)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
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
      p.variants.forEach((v) => {
        variantsCount += 1;
        const branchIdsToCheck = effectiveBranchFilter !== 'all' ? [effectiveBranchFilter] : p.branchIds;
        let varTotalQty = 0;
        let varIsLow = false;
        branchIdsToCheck.forEach((bId) => {
          const qty = v.stockByBranch[bId] ?? 0;
          varTotalQty += qty;
          if (qty <= v.lowStockThreshold) varIsLow = true;
        });
        if (varIsLow) lowStockCount += 1;
        costValue += varTotalQty * v.cost;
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

  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    const list = customers.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
    );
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
  }, [custSearch, custSort, customers]);

  const customerStats = useMemo(() => {
    const count = customers.length;
    const totalPoints = customers.reduce((s, c) => s + c.loyaltyPoints, 0);
    const totalSpent = customers.reduce((s, c) => s + c.totalSpent, 0);
    const avgSpent = count > 0 ? totalSpent / count : 0;
    return { count, totalPoints, totalSpent, avgSpent };
  }, [customers]);

  const openNewProductModal = () => {
    const uniqueBarcode = `629${Math.floor(1000000000 + Math.random() * 8999999999)}`;
    setEditingProduct({
      id: `prd_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      categoryId: categories[0]?.id || '',
      name: '',
      branchIds: scopedBranches.map((b) => b.id),
      active: true,
      variants: [
        {
          id: `var_${Date.now().toString(36)}`,
          sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
          barcode: uniqueBarcode,
          name: 'حبة قياسية',
          unitId: units[0]?.id || '',
          cost: 1.0,
          price: 1.5,
          stockByBranch: scopedBranches.reduce((acc, b) => ({ ...acc, [b.id]: 20 }), {}),
          lowStockThreshold: currentTenant.settings.lowStockDefaultThreshold,
        },
      ],
    });
    setShowProductModal(true);
  };

  const addVariantToEditing = () => {
    if (!editingProduct) return;
    const uniqueBarcode = `629${Math.floor(1000000000 + Math.random() * 8999999999)}`;
    const newVar: ProductVariant = {
      id: `var_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: uniqueBarcode,
      name: 'تباين جديد',
      unitId: units[0]?.id || '',
      cost: 1.0,
      price: 1.5,
      stockByBranch: branches.reduce((acc, b) => ({ ...acc, [b.id]: 10 }), {}),
      lowStockThreshold: currentTenant.settings.lowStockDefaultThreshold,
    };
    setEditingProduct({ ...editingProduct, variants: [...editingProduct.variants, newVar] });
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
    customers: {
      title: 'سجل العملاء ونقاط الولاء',
      subtitle: 'قاعدة بيانات العملاء المسجلين وأرصدة نقاط الولاء وإجمالي المشتريات',
    },
  };

  return (
    <div className="space-y-5">
      {/* Print Header */}
      {!showProductModal && !activePreviewProduct && (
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
                onClick={() => window.print()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `products-${currentTenant.slug}.csv`,
                    ['المنتج', 'الفئة', 'التباين', 'الباركود', 'SKU', 'التكلفة', 'السعر', 'الربح'],
                    filteredProducts.flatMap((p) => {
                      const catName = categories.find((c) => c.id === p.categoryId)?.name || '';
                      return p.variants.map((v) => [
                        p.name,
                        catName,
                        v.name,
                        v.barcode,
                        v.sku,
                        v.cost,
                        v.price,
                        Number((v.price - v.cost).toFixed(currentTenant.settings.decimals)),
                      ]);
                    })
                  )
                }
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير CSV</span>
              </button>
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

          {/* Compact Products Table (Product & Actions Only — Details in Preview Modal) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">المنتج</th>
                    <th className="py-3 px-4">الفئة</th>
                    <th className="py-3 px-4">التباينات</th>
                    <th className="py-3 px-4">الفروع</th>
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
                            {product.name}
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {catName}
                          </td>
                          <td className="py-3 px-4 tabular-nums font-semibold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                            {product.variants.length}
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-500 whitespace-nowrap">
                            {isSuperAdmin ? `${product.branchIds.length} فروع` : currentBranch.name}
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
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewProductId(product.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold hover:bg-teal-100 dark:hover:bg-teal-900/50"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingProduct(structuredClone(product));
                                  setShowProductModal(true);
                                }}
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
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `categories-${currentTenant.slug}.csv`,
                        ['المعرف', 'الاسم', 'الفئة الأب', 'عدد المنتجات'],
                        categories.map((c) => [
                          c.id,
                          c.name,
                          categories.find((p) => p.id === c.parentId)?.name || 'رئيسية',
                          products.filter((p) => p.categoryId === c.id).length,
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
                  };
                  upsertBranch(b);
                  setEditingBranchId(null);
                  setBranchName('');
                  setBranchCode('');
                  setBranchPhone('');
                  setBranchAddress('');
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
                        ['الاسم', 'الرمز', 'الهاتف', 'العنوان', 'IP الطابعة', 'الحالة'],
                        scopedBranches.map((b) => [b.name, b.code, b.phone, b.address, b.printerIp, b.active ? 'نشط' : 'متوقف'])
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
                      </div>

                      <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 text-[11px]">
                        <div>
                          <span className="text-slate-500">الأصناف المتاحة: </span>
                          <strong className="tabular-nums">{linkedProducts}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500">ورديات مفتوحة: </span>
                          <strong className="tabular-nums text-teal-700 dark:text-teal-400">{openShiftsCount}</strong>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-3 no-print">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBranchId(b.id);
                            setBranchName(b.name);
                            setBranchCode(b.code);
                            setBranchPhone(b.phone);
                            setBranchAddress(b.address);
                            setBranchIp(b.printerIp);
                          }}
                          className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        {isSuperAdmin && renderDeleteButton(`br_${b.id}`, () => deleteBranch(b.id))}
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

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!custName.trim()) return;
                const existing = customers.find((c) => c.id === editingCustomerId);
                const c: Customer = {
                  id: existing ? existing.id : `cus_${Date.now().toString(36)}`,
                  tenantId: currentTenant.id,
                  name: custName.trim(),
                  phone: custPhone.trim(),
                  loyaltyPoints: parseInt(custPoints, 10) || 0,
                  totalSpent: existing ? existing.totalSpent : 0,
                  createdAt: existing ? existing.createdAt : new Date().toISOString(),
                };
                upsertCustomer(c);
                setEditingCustomerId(null);
                setCustName('');
                setCustPhone('');
                setCustPoints('0');
              }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit text-xs no-print"
            >
              <div className="flex items-center gap-2 font-bold text-sm">
                <Users className="w-4 h-4 text-teal-700" />
                <span>{editingCustomerId ? 'تعديل بيانات العميل' : 'إضافة عميل جديد'}</span>
              </div>
              <input
                type="text"
                placeholder="اسم العميل"
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <input
                type="text"
                placeholder="رقم الهاتف"
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
              <div>
                <label className="block mb-1 text-slate-500">نقاط الولاء</label>
                <input
                  type="number"
                  min="0"
                  value={custPoints}
                  onChange={(e) => setCustPoints(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="flex-1 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800">
                  {editingCustomerId ? 'تحديث العميل' : 'حفظ العميل'}
                </button>
                {editingCustomerId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCustomerId(null);
                      setCustName('');
                      setCustPhone('');
                      setCustPoints('0');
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
                <span className="font-bold text-sm">قائمة العملاء ({filteredCustomers.length})</span>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={custSearch}
                      onChange={(e) => setCustSearch(e.target.value)}
                      placeholder="بحث بالاسم أو الهاتف..."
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
                        ['الاسم', 'الهاتف', 'نقاط الولاء', 'إجمالي المشتريات', 'تاريخ التسجيل'],
                        filteredCustomers.map((c) => [
                          c.name,
                          c.phone,
                          c.loyaltyPoints,
                          c.totalSpent,
                          formatDateEn(c.createdAt),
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
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">الاسم</th>
                      <th className="py-2.5 px-4">الهاتف</th>
                      <th className="py-2.5 px-4">نقاط الولاء</th>
                      <th className="py-2.5 px-4">إجمالي المشتريات</th>
                      <th className="py-2.5 px-4">تاريخ التسجيل</th>
                      <th className="py-2.5 px-4 text-left no-print">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-bold">{c.name}</td>
                        <td className="py-2.5 px-4 font-mono-tabular">{c.phone}</td>
                        <td className="py-2.5 px-4 tabular-nums font-semibold text-amber-600">{c.loyaltyPoints}</td>
                        <td className="py-2.5 px-4 tabular-nums font-semibold text-teal-700 dark:text-teal-400">
                          {formatMoney(c.totalSpent)}
                        </td>
                        <td className="py-2.5 px-4 tabular-nums text-slate-500">
                          {formatDateEn(c.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 text-left space-x-3 space-x-reverse no-print">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCustomerId(c.id);
                              setCustName(c.name);
                              setCustPhone(c.phone);
                              setCustPoints(String(c.loyaltyPoints));
                            }}
                            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                          {renderDeleteButton(`cus_${c.id}`, () => deleteCustomer(c.id))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Product Preview & Variants Modal */}
      {activePreviewProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate">
                    معاينة المنتج: {activePreviewProduct.name}
                  </h3>
                  <span
                    className={`text-xs font-semibold ${
                      activePreviewProduct.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    ({activePreviewProduct.active ? 'نشط' : 'متوقف'})
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  الفئة: {categories.find((c) => c.id === activePreviewProduct.categoryId)?.name || '—'} · الفرع:{' '}
                  {scopedBranches
                    .filter((b) => activePreviewProduct.branchIds.includes(b.id))
                    .map((b) => b.name)
                    .join('، ') || '—'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProductId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 whitespace-nowrap">التباين</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">الوحدة</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">الباركود</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">SKU</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">التكلفة</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">السعر</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">هامش الربح</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">المخزون (حسب الفرع)</th>
                        <th className="py-2.5 px-3 text-left whitespace-nowrap no-print">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activePreviewProduct.variants.map((v) => {
                        const unitName = units.find((u) => u.id === v.unitId)?.shortName || '—';
                        const margin = v.price - v.cost;
                        const marginPct = v.price > 0 ? (margin / v.price) * 100 : 0;
                        const activeBranches = scopedBranches.filter((b) => activePreviewProduct.branchIds.includes(b.id));
                        return (
                          <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                              <div>{v.name}</div>
                              {v.isWeighable && (
                                <div className="text-[10px] text-teal-700 dark:text-teal-400 font-mono-tabular">
                                  ميزان إلكتروني · PLU: {v.pluCode || '—'}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{unitName}</td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">{v.barcode}</td>
                            <td className="py-2.5 px-3 font-mono-tabular text-slate-500 whitespace-nowrap">{v.sku}</td>
                            <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{formatMoney(v.cost)}</td>
                            <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                              {formatMoney(v.price)}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                              {formatMoney(margin)} ({marginPct.toFixed(0)}%)
                            </td>
                            <td className="py-2.5 px-3 tabular-nums text-[11px] min-w-[180px]">
                              <div className="flex flex-wrap gap-x-3 gap-y-1">
                                {activeBranches.map((b) => {
                                  const qty = v.stockByBranch[b.id] ?? 0;
                                  const isLow = qty <= v.lowStockThreshold;
                                  return (
                                    <span key={b.id} className={isLow ? 'text-amber-600 font-bold' : 'text-slate-700 dark:text-slate-300'}>
                                      {b.code}: {qty}
                                    </span>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-left whitespace-nowrap no-print">
                              <button
                                type="button"
                                onClick={() => deleteVariantSafely(activePreviewProduct.id, v.id)}
                                disabled={activePreviewProduct.variants.length <= 1}
                                title="حذف هذا التباين دون المساس بباركود الباقي"
                                className="text-rose-600 hover:underline disabled:opacity-30 inline-flex items-center gap-1 font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>حذف</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const clone = structuredClone(activePreviewProduct);
                    setPreviewProductId(null);
                    setEditingProduct(clone);
                    setShowProductModal(true);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-teal-800"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>تعديل المنتج والتباينات</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProductId(null)}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Product & Variants Editor Modal */}
      {showProductModal && editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-bold text-sm">بيانات المنتج والتباينات والباركود المستقل</h3>
              <button type="button" onClick={() => setShowProductModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">اسم المنتج</label>
                  <input
                    type="text"
                    value={editingProduct.name}
                    onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">الفئة</label>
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
                  <label className="flex items-center gap-2 cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={editingProduct.active}
                      onChange={(e) => setEditingProduct({ ...editingProduct, active: e.target.checked })}
                    />
                    <span>المنتج نشط في شاشة البيع</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1.5">
                  {isSuperAdmin ? 'الفروع التي يظهر فيها المنتج' : 'الفرع المخوّل'}
                </label>
                <div className="flex flex-wrap gap-3">
                  {scopedBranches.map((b) => {
                    const checked = editingProduct.branchIds.includes(b.id);
                    return (
                      <label key={b.id} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const nextIds = checked
                              ? editingProduct.branchIds.filter((x) => x !== b.id)
                              : [...editingProduct.branchIds, b.id];
                            setEditingProduct({ ...editingProduct, branchIds: nextIds });
                          }}
                        />
                        <span>{b.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">التباينات (باركود مستقل لكل تباين)</span>
                  <button
                    type="button"
                    onClick={addVariantToEditing}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة تباين</span>
                  </button>
                </div>

                {editingProduct.variants.map((v, idx) => (
                  <div key={v.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <input
                        type="text"
                        value={v.name}
                        onChange={(e) => {
                          const next = [...editingProduct.variants];
                          next[idx] = { ...v, name: e.target.value };
                          setEditingProduct({ ...editingProduct, variants: next });
                        }}
                        placeholder="اسم التباين"
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                      />
                      <input
                        type="text"
                        value={v.barcode}
                        onChange={(e) => {
                          const next = [...editingProduct.variants];
                          next[idx] = { ...v, barcode: e.target.value };
                          setEditingProduct({ ...editingProduct, variants: next });
                        }}
                        placeholder="الباركود"
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono-tabular"
                      />
                      <input
                        type="text"
                        value={v.sku}
                        onChange={(e) => {
                          const next = [...editingProduct.variants];
                          next[idx] = { ...v, sku: e.target.value };
                          setEditingProduct({ ...editingProduct, variants: next });
                        }}
                        placeholder="SKU"
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono-tabular"
                      />
                      <select
                        value={v.unitId}
                        onChange={(e) => {
                          const next = [...editingProduct.variants];
                          next[idx] = { ...v, unitId: e.target.value };
                          setEditingProduct({ ...editingProduct, variants: next });
                        }}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                      >
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="any"
                        value={v.cost}
                        onChange={(e) => {
                          const next = [...editingProduct.variants];
                          next[idx] = { ...v, cost: parseFloat(e.target.value) || 0 };
                          setEditingProduct({ ...editingProduct, variants: next });
                        }}
                        placeholder="التكلفة"
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                      />
                      <input
                        type="number"
                        step="any"
                        value={v.price}
                        onChange={(e) => {
                          const next = [...editingProduct.variants];
                          next[idx] = { ...v, price: parseFloat(e.target.value) || 0 };
                          setEditingProduct({ ...editingProduct, variants: next });
                        }}
                        placeholder="سعر البيع"
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-bold"
                      />
                    </div>

                    {/* Stock per branch + low stock threshold */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">حد تنبيه النفاد</label>
                        <input
                          type="number"
                          min="0"
                          value={v.lowStockThreshold}
                          onChange={(e) => {
                            const next = [...editingProduct.variants];
                            next[idx] = { ...v, lowStockThreshold: parseInt(e.target.value, 10) || 0 };
                            setEditingProduct({ ...editingProduct, variants: next });
                          }}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                        />
                      </div>
                      {scopedBranches
                        .filter((b) => editingProduct.branchIds.includes(b.id))
                        .map((b) => (
                          <div key={b.id}>
                            <label className="block text-[10px] text-slate-400 mb-0.5">مخزون {b.name}</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={v.stockByBranch[b.id] ?? 0}
                              onChange={(e) => {
                                const next = [...editingProduct.variants];
                                next[idx] = {
                                  ...v,
                                  stockByBranch: {
                                    ...v.stockByBranch,
                                    [b.id]: parseFloat(e.target.value) || 0,
                                  },
                                };
                                setEditingProduct({ ...editingProduct, variants: next });
                              }}
                              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                            />
                          </div>
                        ))}
                    </div>

                    {/* Scale / PLU Configuration */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 items-center bg-slate-50 dark:bg-slate-950/60 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold text-[11px]">
                        <input
                          type="checkbox"
                          checked={Boolean(v.isWeighable)}
                          onChange={(e) => {
                            const next = [...editingProduct.variants];
                            next[idx] = {
                              ...v,
                              isWeighable: e.target.checked,
                              pluCode: e.target.checked ? v.pluCode || String(Math.floor(100 + Math.random() * 900)).padStart(5, '0') : v.pluCode,
                            };
                            setEditingProduct({ ...editingProduct, variants: next });
                          }}
                          className="accent-teal-700"
                        />
                        <span>صنف وزن (يدعم الميزان الإلكتروني)</span>
                      </label>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">رمز الميزان PLU (5 أرقام لباركود الميزان)</label>
                        <input
                          type="text"
                          maxLength={5}
                          value={v.pluCode || ''}
                          disabled={!v.isWeighable}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '').slice(0, 5);
                            const next = [...editingProduct.variants];
                            next[idx] = { ...v, pluCode: digits };
                            setEditingProduct({ ...editingProduct, variants: next });
                          }}
                          placeholder="مثال: 00101"
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-mono-tabular disabled:opacity-50"
                        />
                      </div>
                      <div className="text-[10px] text-slate-500">
                        عند تفعيل الميزان يتم بيع هذا التباين بالكيلوغرام مع دعم قراءة الميزان المباشرة وملصقات الوزن.
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 pt-1">
                      <div className="bg-white p-1 rounded border border-slate-200">
                        <BarcodeSvg value={v.barcode} height={24} width={1.2} fontSize={9} />
                      </div>
                      <button
                        type="button"
                        disabled={editingProduct.variants.length <= 1}
                        onClick={() => {
                          setEditingProduct({
                            ...editingProduct,
                            variants: editingProduct.variants.filter((item) => item.id !== v.id),
                          });
                        }}
                        className="text-rose-600 font-semibold disabled:opacity-30"
                      >
                        حذف التباين
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!editingProduct.name.trim()) {
                    notifyToast('error', 'يرجى إدخال اسم المنتج.');
                    return;
                  }
                  upsertProduct(editingProduct);
                  setShowProductModal(false);
                }}
                className="px-5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
              >
                حفظ المنتج
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
