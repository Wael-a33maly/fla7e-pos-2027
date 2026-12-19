import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  BellRing,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderTree,
  History,
  Landmark,
  Layers,
  LayoutDashboard,
  Package,
  Printer,
  Receipt,
  Scale,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  TrendingUp,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Webhook,
  X,
} from 'lucide-react';
import { NavTab, usePos } from '../context/PosContext';
import { PermissionKey } from '../types/pos';
import { computeAccountingSnapshot } from '../utils/accountingEngine';

interface SidebarNavProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

interface TreeLeafItem {
  id: string;
  tab: NavTab;
  subTab?: string;
  isDefaultForTab?: boolean;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: PermissionKey;
  children?: TreeLeafItem[];
}

interface TreeCategoryGroup {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  children: TreeLeafItem[];
}

const TREE_CATEGORIES: TreeCategoryGroup[] = [
  {
    id: 'pos_ops',
    label: 'نقاط البيع والعمليات',
    icon: ShoppingCart,
    children: [
      { id: 'dashboard', tab: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      { id: 'pos', tab: 'pos', label: 'شاشة البيع POS', icon: ShoppingCart, permission: 'pos.sell' },
    ],
  },
  {
    id: 'sales_shifts',
    label: 'الفواتير والورديات وتقارير Z',
    icon: Receipt,
    children: [
      {
        id: 'invoices_list',
        tab: 'invoices',
        subTab: 'invoices',
        isDefaultForTab: true,
        label: 'متابعة الفواتير',
        icon: Receipt,
        permission: 'invoice.view',
      },
      {
        id: 'shifts_manage',
        tab: 'invoices',
        subTab: 'shifts',
        label: 'إدارة الورديات',
        icon: Clock,
        permission: 'invoice.view',
      },
      {
        id: 'z_reports_tab',
        tab: 'invoices',
        subTab: 'zreports',
        label: 'تقارير Z-Report',
        icon: FileText,
        permission: 'invoice.view',
      },
      {
        id: 'expenses',
        tab: 'expenses',
        label: 'مصروفات الورديات',
        icon: Wallet,
        permission: 'expenses.manage',
      },
    ],
  },
  {
    id: 'catalog_group',
    label: 'التعريفات',
    icon: Package,
    children: [
      {
        id: 'cat_products',
        tab: 'catalog',
        subTab: 'products',
        isDefaultForTab: true,
        label: 'المنتجات والتباينات',
        icon: Package,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_categories',
        tab: 'catalog',
        subTab: 'categories',
        label: 'الفئات',
        icon: FolderTree,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_units',
        tab: 'catalog',
        subTab: 'units',
        label: 'الوحدات',
        icon: Scale,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_branches',
        tab: 'catalog',
        subTab: 'branches',
        label: 'الفروع',
        icon: Store,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_customers',
        tab: 'catalog',
        subTab: 'customers',
        label: 'العملاء',
        icon: Users,
        permission: 'customers.manage',
      },
      {
        id: 'sales_reps_group',
        tab: 'sales_reps',
        subTab: 'sales_reps_dashboard',
        label: 'المناديب والتقارير',
        icon: Briefcase,
        children: [
          {
            id: 'rep_sr_dashboard',
            tab: 'sales_reps',
            subTab: 'sales_reps_dashboard',
            isDefaultForTab: true,
            label: 'لوحة تحكم المناديب',
            icon: BarChart3,
            permission: 'sales_reps.view',
          },
          {
            id: 'cat_sales_reps',
            tab: 'sales_reps',
            subTab: 'sales_reps_manage',
            label: 'تعريف المناديب',
            icon: Users,
            permission: 'sales_reps.manage',
            children: [
              {
                id: 'cat_sales_reps_manage',
                tab: 'sales_reps',
                subTab: 'sales_reps_manage',
                label: 'بطاقات وإدارة المناديب',
                icon: Users,
                permission: 'sales_reps.manage',
              },
              {
                id: 'cat_sales_reps_commissions',
                tab: 'sales_reps',
                subTab: 'sales_reps_commissions',
                label: 'شرائح عمولة المناديب',
                icon: Layers,
                permission: 'sales_reps.manage',
              },
            ],
          },
          {
            id: 'rep_sr_invoices',
            tab: 'sales_reps',
            subTab: 'sales_reps_invoices',
            label: 'تقاطع الفواتير والمناديب',
            icon: FileSpreadsheet,
            permission: 'sales_reps.view',
          },
          {
            id: 'rep_sr_collections',
            tab: 'sales_reps',
            subTab: 'sales_reps_collections',
            label: 'حركة قبض المناديب',
            icon: ArrowDownLeft,
            permission: 'sales_reps.view',
          },
          {
            id: 'rep_sr_reports',
            tab: 'sales_reps',
            subTab: 'sales_reps_reports',
            label: 'التقارير التحليلية للمناديب',
            icon: TrendingUp,
            permission: 'sales_reps.view',
          },
        ],
      },
    ],
  },
  {
    id: 'purchases_group',
    label: 'المشتريات',
    icon: Truck,
    children: [
      {
        id: 'pur_create',
        tab: 'purchases',
        subTab: 'create',
        isDefaultForTab: true,
        label: 'تسجيل فاتورة مشتريات / مرتجع',
        icon: FilePlus2,
        permission: 'purchases.manage',
      },
      {
        id: 'pur_history',
        tab: 'purchases',
        subTab: 'history',
        label: 'سجل فواتير المشتريات',
        icon: History,
        permission: 'purchases.manage',
      },
    ],
  },
  {
    id: 'warehouse_group',
    label: 'نظام المخازن',
    icon: Warehouse,
    children: [
      {
        id: 'wh_stock',
        tab: 'warehouse',
        subTab: 'stock',
        isDefaultForTab: true,
        label: 'أرصدة المخازن',
        icon: Boxes,
        permission: 'warehouse.view',
      },
      {
        id: 'wh_warehouses',
        tab: 'warehouse',
        subTab: 'warehouses',
        label: 'تعريف وإدارة المخازن',
        icon: Warehouse,
        permission: 'warehouse.manage',
      },
      {
        id: 'wh_branches',
        tab: 'warehouse',
        subTab: 'branches',
        label: 'إنشاء وإدارة الأفرع',
        icon: Building2,
        permission: 'warehouse.manage',
      },
      {
        id: 'wh_item_card',
        tab: 'warehouse',
        subTab: 'item_card',
        label: 'كارت الصنف',
        icon: ClipboardList,
        permission: 'warehouse.stock_card',
      },
      {
        id: 'wh_opening',
        tab: 'warehouse',
        subTab: 'opening',
        label: 'فاتورة أول المدة',
        icon: FilePlus2,
        permission: 'warehouse.opening',
      },
      {
        id: 'wh_adjustment',
        tab: 'warehouse',
        subTab: 'adjustment',
        label: 'فاتورة تسوية رصيد',
        icon: ClipboardCheck,
        permission: 'warehouse.adjustment',
      },
      {
        id: 'wh_waste',
        tab: 'warehouse',
        subTab: 'waste',
        label: 'فاتورة توالف',
        icon: AlertTriangle,
        permission: 'warehouse.waste',
      },
      {
        id: 'wh_transfer',
        tab: 'warehouse',
        subTab: 'transfer',
        label: 'تحويل بين المخازن والأفرع',
        icon: ArrowLeftRight,
        permission: 'warehouse.transfer',
      },
      {
        id: 'wh_history',
        tab: 'warehouse',
        subTab: 'history',
        label: 'سجل وحركات المخازن',
        icon: History,
        permission: 'warehouse.view',
      },
      {
        id: 'wh_reports',
        tab: 'warehouse_report',
        label: 'تقارير المخازن الشاملة',
        icon: BarChart3,
        permission: 'reports.view',
      },
    ],
  },
  {
    id: 'suppliers_group',
    label: 'الموردون وكشف الحساب',
    icon: UserCheck,
    children: [
      {
        id: 'sup_directory',
        tab: 'suppliers',
        subTab: 'directory',
        isDefaultForTab: true,
        label: 'دليل الموردين والأرصدة',
        icon: Users,
        permission: 'purchases.manage',
      },
      {
        id: 'sup_create',
        tab: 'suppliers',
        subTab: 'create',
        label: 'تعريف مورد جديد',
        icon: UserPlus,
        permission: 'purchases.manage',
      },
      {
        id: 'sup_statement',
        tab: 'suppliers',
        subTab: 'statement',
        label: 'كشف حساب المورد',
        icon: FileText,
        permission: 'purchases.manage',
      },
    ],
  },
  {
    id: 'accounting_group',
    label: 'المحاسبة والسندات المالية',
    icon: Landmark,
    children: [
      {
        id: 'acc_overview',
        tab: 'accounting',
        subTab: 'overview',
        isDefaultForTab: true,
        label: 'لوحة الخزينة والربط',
        icon: Landmark,
        permission: 'accounting.view',
      },
      {
        id: 'acc_coa',
        tab: 'accounting',
        subTab: 'coa',
        label: 'شجرة الحسابات',
        icon: FolderTree,
        permission: 'accounting.view',
      },
      {
        id: 'acc_closing',
        tab: 'accounting',
        subTab: 'closing_trading',
        label: 'الحسابات الختامية والميزان',
        icon: FileSpreadsheet,
        permission: 'accounting.closing_reports',
        children: [
          {
            id: 'acc_close_trading',
            tab: 'accounting',
            subTab: 'closing_trading',
            label: 'حساب المتاجرة',
            icon: TrendingUp,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_close_pnl',
            tab: 'accounting',
            subTab: 'closing_pnl',
            label: 'حساب الأرباح والخسائر',
            icon: BarChart3,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_close_bs',
            tab: 'accounting',
            subTab: 'closing_balance_sheet',
            label: 'الميزانية العمومية',
            icon: Landmark,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_close_tb',
            tab: 'accounting',
            subTab: 'closing_trial_balance',
            label: 'ميزان المراجعة',
            icon: Scale,
            permission: 'accounting.closing_reports',
          },
        ],
      },
      {
        id: 'acc_analytical',
        tab: 'accounting',
        subTab: 'analytical_customers',
        label: 'الحسابات التحليلية',
        icon: Layers,
        permission: 'accounting.analytical',
        children: [
          {
            id: 'acc_ana_customers',
            tab: 'accounting',
            subTab: 'analytical_customers',
            label: 'تحليلي العملاء',
            icon: Users,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_suppliers',
            tab: 'accounting',
            subTab: 'analytical_suppliers',
            label: 'تحليلي الموردين',
            icon: UserCheck,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_branches',
            tab: 'accounting',
            subTab: 'analytical_branches',
            label: 'مراكز التكلفة والفروع',
            icon: Store,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_shifts',
            tab: 'accounting',
            subTab: 'analytical_shifts',
            label: 'تحليلي الصناديق والورديات',
            icon: Clock,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_categories',
            tab: 'accounting',
            subTab: 'analytical_categories',
            label: 'تحليل بنود المصروفات والإيرادات',
            icon: BarChart3,
            permission: 'accounting.analytical',
          },
        ],
      },
      {
        id: 'acc_ledger',
        tab: 'accounting',
        subTab: 'ledger',
        label: 'دفتر الأستاذ العام',
        icon: BookOpen,
        permission: 'accounting.view',
      },
      {
        id: 'acc_unified_report',
        tab: 'accounting_report',
        label: 'التقرير المحاسبي الموحد (لغير المحاسبين)',
        icon: FileText,
        permission: 'accounting.view',
      },
      {
        id: 'acc_receipt',
        tab: 'accounting',
        subTab: 'receipt',
        label: 'سند قبض',
        icon: ArrowDownLeft,
        permission: 'accounting.receipt',
      },
      {
        id: 'acc_payment',
        tab: 'accounting',
        subTab: 'payment',
        label: 'سند صرف',
        icon: ArrowUpRight,
        permission: 'accounting.payment',
      },
      {
        id: 'acc_journal',
        tab: 'accounting',
        subTab: 'journal',
        label: 'سند يومية',
        icon: ArrowLeftRight,
        permission: 'accounting.journal',
      },
      {
        id: 'acc_vouchers',
        tab: 'accounting',
        subTab: 'vouchers',
        label: 'سجل السندات',
        icon: History,
        permission: 'accounting.view',
      },
    ],
  },
  {
    id: 'reports_group',
    label: 'التقارير والتحليلات',
    icon: BarChart3,
    children: [
      {
        id: 'rep_financial',
        tab: 'reports',
        label: 'التقارير المالية والمخزنية',
        icon: BarChart3,
        permission: 'reports.view',
      },
      {
        id: 'rep_sales',
        tab: 'sales_report',
        label: 'مبيعات المنتجات والتباينات',
        icon: TrendingUp,
        permission: 'reports.view',
      },
      {
        id: 'rep_inventory',
        tab: 'inventory_report',
        label: 'التقرير المخزني وتنبيهات النفاد',
        icon: ClipboardList,
        permission: 'reports.view',
      },
      {
        id: 'rep_warehouse',
        tab: 'warehouse_report',
        label: 'تقارير المخازن والحركات',
        icon: Warehouse,
        permission: 'warehouse.view',
      },
    ],
  },
  {
    id: 'labels_group',
    label: 'الطباعة والملصقات',
    icon: Printer,
    children: [
      {
        id: 'labels_studio',
        tab: 'labels',
        label: 'استوديو الملصقات BarTender',
        icon: Printer,
        permission: 'labels.print',
      },
    ],
  },
  {
    id: 'system_group',
    label: 'الإدارة والنظام',
    icon: Settings,
    children: [
      {
        id: 'sys_users',
        tab: 'users',
        label: 'المستخدمون والصلاحيات',
        icon: Users,
        permission: 'users.manage',
      },
      {
        id: 'sys_notifications',
        tab: 'notifications',
        label: 'إشعارات Push',
        icon: BellRing,
        permission: 'notifications.view',
      },
      {
        id: 'sys_api',
        tab: 'api',
        label: 'واجهة API الخارجي',
        icon: Webhook,
        permission: 'api.manage',
      },
      {
        id: 'sys_settings',
        tab: 'settings',
        label: 'الإعدادات العامة',
        icon: Settings,
        permission: 'settings.manage',
      },
      {
        id: 'sys_print_templates',
        tab: 'print_templates',
        label: 'قوالب الطباعة',
        icon: Printer,
        permission: 'settings.print_templates',
      },
      {
        id: 'sys_blueprint',
        tab: 'blueprint',
        label: 'معمارية Laravel وهواستنجر',
        icon: FileCode2,
        permission: 'settings.manage',
      },
    ],
  },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  mobileOpen,
  onCloseMobile,
  collapsed,
  onToggleCollapse,
}) => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    activeTab,
    activeSubTab,
    navigateTo,
    can,
    customers,
    invoices,
    purchases,
    expenses,
    warehouseInvoices,
    accountingVouchers,
    paymentMethods,
    suppliers,
    products,
    shifts,
    salesReps,
    canAccessRecord,
  } = usePos();

  const scopedVoucherCount = useMemo(
    () => accountingVouchers.filter((v) => canAccessRecord({ userId: v.userId, branchId: v.branchId })).length,
    [accountingVouchers, canAccessRecord]
  );

  const analyticalCounts = useMemo(() => {
    const snap = computeAccountingSnapshot({
      branchFilter: isSuperAdmin ? 'all' : currentBranch.id,
      shiftClosingMode: 'closed_only',
      chartOfAccounts: currentTenant.settings.chartOfAccounts,
      branches,
      customers,
      invoices: invoices.filter((i) => canAccessRecord(i)),
      purchases: purchases.filter((p) => canAccessRecord({ userId: p.userId, branchId: p.branchId })),
      expenses: expenses.filter((e) => canAccessRecord(e)),
      warehouseInvoices: warehouseInvoices.filter((w) => canAccessRecord({ userId: w.userId, branchId: w.branchId })),
      accountingVouchers: accountingVouchers.filter((v) => canAccessRecord({ userId: v.userId, branchId: v.branchId })),
      paymentMethods,
      suppliers,
      products,
      shifts: shifts.filter((s) => canAccessRecord({ userId: s.userId, branchId: s.branchId })),
      salesReps,
      salesRepCommissionSchemes: currentTenant.settings.salesRepCommissionSchemes,
      decimals: currentTenant.settings.decimals,
    });
    return {
      customers: snap.analytical.customers.length,
      suppliers: snap.analytical.suppliers.length,
      branches: snap.analytical.branches.length,
      shifts: snap.analytical.shifts.length,
      categories: snap.analytical.categoriesBreakdown.length,
    };
  }, [
    accountingVouchers,
    branches,
    canAccessRecord,
    currentBranch.id,
    currentTenant.settings.chartOfAccounts,
    currentTenant.settings.decimals,
    currentTenant.settings.salesRepCommissionSchemes,
    customers,
    expenses,
    invoices,
    isSuperAdmin,
    paymentMethods,
    products,
    purchases,
    salesReps,
    shifts,
    suppliers,
    warehouseInvoices,
  ]);

  const filterLeafItems = (items: TreeLeafItem[]): TreeLeafItem[] =>
    items
      .filter((item) => !item.permission || can(item.permission))
      .map((item) =>
        item.children
          ? {
              ...item,
              children: filterLeafItems(item.children),
            }
          : item
      )
      .filter((item) => !item.children || item.children.length > 0);

  const visibleCategories = useMemo(() => {
    return TREE_CATEGORIES.map((group) => ({
      ...group,
      children: filterLeafItems(group.children),
    })).filter((group) => group.children.length > 0);
  }, [can]);

  // True Accordion state: only one top-level group (and one nested subgroup per level) open at a time
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => ({
    pos_ops: true,
  }));

  const isLeafActive = (item: TreeLeafItem): boolean => {
    if (item.children && item.children.length > 0) {
      return item.children.some((sub) => isLeafActive(sub));
    }
    if (item.tab !== activeTab) return false;
    if (!item.subTab) return true;
    if (activeSubTab) {
      if (activeSubTab === 'analytical' && item.subTab === 'analytical_customers') return true;
      if (activeSubTab === 'closing' && item.subTab === 'closing_trading') return true;
      return activeSubTab === item.subTab;
    }
    return Boolean(item.isDefaultForTab);
  };

  // Auto-open strictly the active route's ancestor chain (collapsing other top-level groups)
  useEffect(() => {
    const collectActiveAncestorIds = (items: TreeLeafItem[]): string[] => {
      for (const item of items) {
        if (item.children && item.children.length > 0) {
          if (item.children.some((sub) => isLeafActive(sub))) {
            return [item.id, ...collectActiveAncestorIds(item.children)];
          }
        }
      }
      return [];
    };

    const owner = visibleCategories.find((g) => g.children.some((c) => isLeafActive(c)));
    if (owner) {
      const idsToExpand = [owner.id, ...collectActiveAncestorIds(owner.children)];
      setExpandedGroups(() => {
        const next: Record<string, boolean> = {};
        for (const id of idsToExpand) next[id] = true;
        return next;
      });
    }
  }, [activeSubTab, activeTab, visibleCategories]);

  // Helper to collect sibling group IDs so opening any node closes all its siblings automatically
  const findSiblingIds = (targetId: string): string[] | null => {
    if (visibleCategories.some((g) => g.id === targetId)) {
      return visibleCategories.map((g) => g.id);
    }
    const searchChildren = (items: TreeLeafItem[]): string[] | null => {
      if (items.some((i) => i.id === targetId && i.children && i.children.length > 0)) {
        return items.filter((i) => i.children && i.children.length > 0).map((i) => i.id);
      }
      for (const item of items) {
        if (item.children && item.children.length > 0) {
          const found = searchChildren(item.children);
          if (found) return found;
        }
      }
      return null;
    };
    for (const g of visibleCategories) {
      const found = searchChildren(g.children);
      if (found) return found;
    }
    return null;
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const willOpen = !prev[groupId];
      const next: Record<string, boolean> = { ...prev };
      const siblings = findSiblingIds(groupId);
      if (willOpen && siblings) {
        // Collect all descendant group IDs of closed siblings so nothing stays stale open
        const collectDescendantIds = (items: TreeLeafItem[], acc: string[]) => {
          for (const item of items) {
            if (item.children && item.children.length > 0) {
              acc.push(item.id);
              collectDescendantIds(item.children, acc);
            }
          }
        };
        for (const sibId of siblings) {
          if (sibId !== groupId) {
            delete next[sibId];
            const topGroup = visibleCategories.find((g) => g.id === sibId);
            if (topGroup) {
              const desc: string[] = [];
              collectDescendantIds(topGroup.children, desc);
              for (const dId of desc) delete next[dId];
            }
          }
        }
      }
      next[groupId] = willOpen;
      return next;
    });
  };

  const collapseAll = () => {
    setExpandedGroups({});
  };

  const getLeafDisplayLabel = (item: TreeLeafItem): string => {
    switch (item.id) {
      case 'acc_vouchers':
        return `${item.label} (${scopedVoucherCount})`;
      case 'acc_ana_customers':
        return `${item.label} (${analyticalCounts.customers})`;
      case 'acc_ana_suppliers':
        return `${item.label} (${analyticalCounts.suppliers})`;
      case 'acc_ana_branches':
        return `${item.label} (${analyticalCounts.branches})`;
      case 'acc_ana_shifts':
        return `${item.label} (${analyticalCounts.shifts})`;
      case 'acc_ana_categories':
        return `${item.label} (${analyticalCounts.categories})`;
      default:
        return item.label;
    }
  };

  const renderSidebarContent = (isCollapsed: boolean) => (
    <div
      className={`h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 transition-all duration-200 overscroll-contain ${
        isCollapsed ? 'w-[74px]' : 'w-72 max-w-[85vw]'
      }`}
    >
      <div className="h-16 px-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 overflow-hidden">
          {currentTenant.settings.logoDataUrl ? (
            <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden p-0.5">
              <img
                src={currentTenant.settings.logoDataUrl}
                alt={currentTenant.name}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
          )}
          {!isCollapsed && (
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {currentTenant.name}
            </span>
          )}
        </div>

        <button
          onClick={onToggleCollapse}
          title={isCollapsed ? 'توسيع القائمة' : 'طي القائمة'}
          className="hidden lg:flex p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
        >
          {isCollapsed ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>

        <button
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Tree Navigation Controls */}
      {!isCollapsed && (
        <div className="px-3 pt-2.5 pb-1 flex items-center justify-between text-[11px] text-slate-400">
          <span className="font-semibold">أقسام النظام (أكورديون)</span>
          <button
            type="button"
            onClick={collapseAll}
            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
          >
            طي الكل
          </button>
        </div>
      )}

      {/* Hierarchical Tree Navigation */}
      <nav className="flex-1 overflow-y-auto p-2 space-y-1">
        {visibleCategories.map((group) => {
          const GroupIcon = group.icon;
          const groupHasActive = group.children.some((c) => isLeafActive(c));
          const isOpen = Boolean(expandedGroups[group.id]);

          if (isCollapsed) {
            const getFirstLeaf = (item?: TreeLeafItem): TreeLeafItem | undefined => {
              if (!item) return undefined;
              if (item.children && item.children.length > 0) return getFirstLeaf(item.children[0]);
              return item;
            };
            const firstLeaf = getFirstLeaf(group.children[0]);
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => {
                  if (firstLeaf) {
                    navigateTo(firstLeaf.tab, firstLeaf.subTab ?? null);
                  }
                  onCloseMobile();
                }}
                title={group.label}
                className={`w-full flex items-center justify-center px-2 py-2.5 rounded-lg transition-colors ${
                  groupHasActive
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <GroupIcon className="w-4 h-4 shrink-0" />
              </button>
            );
          }

          const renderTreeLeaf = (item: TreeLeafItem, depth: number): React.ReactNode => {
            const ItemIcon = item.icon;
            const active = isLeafActive(item);
            if (item.children && item.children.length > 0) {
              const subOpen = Boolean(expandedGroups[item.id]);
              return (
                <div key={item.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg ${
                      depth > 0 ? 'text-[11px]' : 'text-xs'
                    } font-semibold transition-colors ${
                      active
                        ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ItemIcon className={`${depth > 0 ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-normal text-slate-400 tabular-nums">
                        {item.children.length}
                      </span>
                      {subOpen ? (
                        <ChevronDown className="w-3 h-3 text-slate-400" />
                      ) : (
                        <ChevronLeft className="w-3 h-3 text-slate-400" />
                      )}
                    </span>
                  </button>

                  {subOpen && (
                    <div className="mr-3 pr-2 border-r border-slate-200 dark:border-slate-700/80 space-y-0.5 py-0.5">
                      {item.children.map((sub) => renderTreeLeaf(sub, depth + 1))}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  navigateTo(item.tab, item.subTab ?? null);
                  onCloseMobile();
                }}
                className={`w-full flex items-center gap-2 ${
                  depth > 0 ? 'px-2 py-1.5 text-[11px]' : 'px-2.5 py-1.5 text-xs'
                } rounded-lg font-medium transition-colors ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ItemIcon className={`${depth > 0 ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
                <span className="truncate flex-1 text-right">{getLeafDisplayLabel(item)}</span>
              </button>
            );
          };

          return (
            <div key={group.id} className="space-y-0.5">
              {/* Parent Category Node */}
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                  groupHasActive
                    ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <GroupIcon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{group.label}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[10px] font-normal text-slate-400 tabular-nums">
                    {group.children.length}
                  </span>
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </span>
              </button>

              {/* Tree Branch Children */}
              {isOpen && (
                <div className="mr-3.5 pr-2.5 border-r border-slate-200 dark:border-slate-700/80 space-y-0.5 py-0.5">
                  {group.children.map((item) => renderTreeLeaf(item, 0))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex h-full shrink-0 flex-col no-print">{renderSidebarContent(collapsed)}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="relative z-10 h-full max-h-dvh">{renderSidebarContent(false)}</div>
          <div className="flex-1 bg-black/50" onClick={onCloseMobile} />
        </div>
      )}
    </>
  );
};
