import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  BellRing,
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileCode2,
  FilePlus2,
  FileText,
  FolderTree,
  History,
  Landmark,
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
    label: 'الكتالوج والعملاء والفروع',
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
        permission: 'catalog.manage',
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
    label: 'نظام المخازن (حسب الفرع)',
    icon: Warehouse,
    children: [
      {
        id: 'wh_stock',
        tab: 'warehouse',
        subTab: 'stock',
        isDefaultForTab: true,
        label: 'أرصدة مخزن الفرع',
        icon: Boxes,
        permission: 'warehouse.view',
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
        id: 'wh_history',
        tab: 'warehouse',
        subTab: 'history',
        label: 'سجل وحركات المخزن',
        icon: History,
        permission: 'warehouse.view',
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
        label: 'لوحة الخزينة والربط المالي',
        icon: Landmark,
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
        label: 'سجل السندات المحاسبية',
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
      {
        id: 'rep_accounting',
        tab: 'accounting_report',
        label: 'التقرير المحاسبي الموحد',
        icon: Landmark,
        permission: 'accounting.view',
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
        permission: 'notifications.manage',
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
        id: 'sys_blueprint',
        tab: 'blueprint',
        label: 'معمارية Laravel وهواستنجر',
        icon: FileCode2,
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
    activeTab,
    activeSubTab,
    navigateTo,
    can,
  } = usePos();

  const visibleCategories = useMemo(() => {
    return TREE_CATEGORIES.map((group) => ({
      ...group,
      children: group.children.filter((item) => !item.permission || can(item.permission)),
    })).filter((group) => group.children.length > 0);
  }, [can]);

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => ({
    pos_ops: true,
    sales_shifts: true,
    catalog_group: true,
    purchases_group: true,
    warehouse_group: true,
    suppliers_group: true,
    accounting_group: true,
    reports_group: true,
    labels_group: true,
    system_group: false,
  }));

  // Ensure the group containing the active tab stays expanded when activeTab changes
  useEffect(() => {
    const owner = visibleCategories.find((g) => g.children.some((c) => c.tab === activeTab));
    if (owner) {
      setExpandedGroups((prev) => (prev[owner.id] ? prev : { ...prev, [owner.id]: true }));
    }
  }, [activeTab, visibleCategories]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const allExpanded = visibleCategories.every((g) => expandedGroups[g.id]);

  const toggleExpandAll = () => {
    const nextVal = !allExpanded;
    const nextMap: Record<string, boolean> = {};
    visibleCategories.forEach((g) => {
      nextMap[g.id] = nextVal;
    });
    setExpandedGroups(nextMap);
  };

  const isLeafActive = (item: TreeLeafItem) => {
    if (item.tab !== activeTab) return false;
    if (!item.subTab) return true;
    if (activeSubTab) return activeSubTab === item.subTab;
    return Boolean(item.isDefaultForTab);
  };

  const renderSidebarContent = (isCollapsed: boolean) => (
    <div
      className={`h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 transition-all duration-200 overscroll-contain ${
        isCollapsed ? 'w-[74px]' : 'w-72 max-w-[85vw]'
      }`}
    >
      <div className="h-16 px-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            <ShoppingBag className="w-5 h-5" />
          </div>
          {!isCollapsed && (
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              ميزان POS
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
          <span className="font-semibold">شجرة أقسام النظام</span>
          <button
            type="button"
            onClick={toggleExpandAll}
            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
          >
            {allExpanded ? 'طي الكل' : 'توسيع الكل'}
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
            const firstChild = group.children[0];
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => {
                  if (firstChild) {
                    navigateTo(firstChild.tab, firstChild.subTab ?? null);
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
                  {group.children.map((item) => {
                    const ChildIcon = item.icon;
                    const active = isLeafActive(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          navigateTo(item.tab, item.subTab ?? null);
                          onCloseMobile();
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <ChildIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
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
