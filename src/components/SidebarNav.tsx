import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BadgePercent,
  BarChart3,
  BellRing,
  BookOpen,
  Boxes,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Columns3,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Gift,
  Hash,
  History,
  Image as ImageIcon,
  Landmark,
  Layers,
  LayoutDashboard,
  Lock,
  MapPin,
  Package,
  Palette,
  Pin,
  Printer,
  Receipt,
  RotateCcw,
  Scale,
  ScanBarcode,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  Ticket,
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
import { ROLE_LABELS } from '../services/permissions';
import { PermissionKey } from '../types/pos';
import { computeAccountingSnapshot } from '../utils/accountingEngine';
import { buildScopedStorageKey, readStorageJson, writeStorageJson } from '../utils/storage';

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
  keywords?: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: PermissionKey;
  anyPermissions?: PermissionKey[];
  children?: TreeLeafItem[];
}

interface TreeCategoryGroup {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  children: TreeLeafItem[];
}

const MAX_PINNED_ITEMS = 6;

const TREE_CATEGORIES: TreeCategoryGroup[] = [
  {
    id: 'pos_ops',
    label: 'نقاط البيع والعمليات',
    icon: ShoppingCart,
    children: [
      { id: 'dashboard', tab: 'dashboard', label: 'لوحة التحكم', keywords: 'home main الرئيسية', icon: LayoutDashboard },
      { id: 'pos', tab: 'pos', label: 'شاشة البيع POS', keywords: 'pos sale sell بيع كاشير', icon: ShoppingCart, permission: 'pos.sell' },
      {
        id: 'sales_invoices_create',
        tab: 'sales',
        subTab: 'create',
        isDefaultForTab: true,
        label: 'المبيعات',
        keywords: 'sales invoice فاتورة مبيعات بيع جديد خارج الكاشير',
        icon: FilePlus2,
        permission: 'pos.sell',
      },
      {
        id: 'sales_customer_statement',
        tab: 'accounting',
        subTab: 'analytical_customers',
        label: 'كشف حساب العميل',
        keywords: 'customer statement كشف حساب العميل عميل مديونية ارصدة عملاء',
        icon: FileText,
        permission: 'accounting.analytical',
      },
    ],
  },
  {
    id: 'sales_shifts',
    label: 'الفواتير والورديات',
    icon: Receipt,
    children: [
      {
        id: 'invoices_list',
        tab: 'invoices',
        subTab: 'invoices',
        isDefaultForTab: true,
        label: 'متابعة الفواتير',
        keywords: 'invoice مبيعات مرتجع فاتورة',
        icon: Receipt,
        permission: 'invoice.view',
      },
      {
        id: 'sales_return_view',
        tab: 'sales_returns',
        subTab: 'create',
        isDefaultForTab: true,
        label: 'فاتورة مرتجع مبيعات',
        keywords: 'sales return مرتجع مبيعات استرجاع مردود',
        icon: RotateCcw,
        permission: 'pos.return',
      },
      {
        id: 'sales_return_history',
        tab: 'sales_returns',
        subTab: 'history',
        label: 'سجل مرتجعات المبيعات',
        keywords: 'sales return history سجل مرتجعات مبيعات',
        icon: History,
        permission: 'pos.return',
      },
      {
        id: 'shifts_manage',
        tab: 'invoices',
        subTab: 'shifts',
        label: 'إدارة الورديات',
        keywords: 'shift وردية كاشير اغلاق',
        icon: Clock,
        permission: 'invoice.view',
      },
      {
        id: 'z_reports_tab',
        tab: 'invoices',
        subTab: 'zreports',
        label: 'تقارير Z-Report',
        keywords: 'z report زد اقفال',
        icon: FileText,
        permission: 'invoice.view',
      },
      {
        id: 'quotations_view',
        tab: 'quotations',
        label: 'عروض الأسعار والفواتير المبدئية',
        keywords: 'quotation quote proforma عرض سعر مبدئية',
        icon: FileText,
        anyPermissions: ['quotations.view', 'quotations.manage', 'invoice.view'],
      },
      {
        id: 'loyalty_view',
        tab: 'loyalty',
        label: 'برنامج الولاء والعملاء (CRM)',
        keywords: 'loyalty crm points ولاء نقاط عملاء تذكير',
        icon: Gift,
        anyPermissions: ['loyalty.view', 'loyalty.manage', 'customers.manage'],
      },
      {
        id: 'expenses',
        tab: 'expenses',
        label: 'مصروفات درج الكاشير',
        keywords: 'expense مصروف درج وردية',
        icon: Wallet,
        permission: 'expenses.manage',
      },
    ],
  },
  {
    id: 'store_group',
    label: 'المتجر الإلكتروني',
    icon: Store,
    children: [
      {
        id: 'store_orders',
        tab: 'store_admin',
        subTab: 'orders',
        isDefaultForTab: true,
        label: 'الطلبات والتجهيز',
        keywords: 'online order kanban fulfillment طلب اونلاين متجر تجهيز',
        icon: ShoppingBag,
        permission: 'store.view',
      },
      {
        id: 'drivers_system',
        tab: 'drivers',
        label: 'السائقون والعهد والعمولات',
        keywords: 'driver custody settlement commission سائق عهدة تسوية عمولة توصيل',
        icon: Truck,
        permission: 'drivers.view',
      },
      {
        id: 'store_offers',
        tab: 'store_admin',
        subTab: 'offers',
        label: 'العروض والكومبو',
        keywords: 'combo offer عرض خصم باقة',
        icon: BadgePercent,
        permission: 'store.offers',
      },
      {
        id: 'store_slides',
        tab: 'store_admin',
        subTab: 'slides',
        label: 'السلايدر والبانرات',
        keywords: 'banner slider بانر سلايدر',
        icon: ImageIcon,
        permission: 'store.manage',
      },
      {
        id: 'store_delivery',
        tab: 'store_admin',
        subTab: 'delivery',
        label: 'مناطق التوصيل (مرجع)',
        keywords: 'delivery zones مناطق توصيل',
        icon: MapPin,
        permission: 'store.delivery',
      },
      {
        id: 'store_coupons',
        tab: 'store_admin',
        subTab: 'coupons',
        label: 'الكوبونات وخصم السلة',
        keywords: 'coupon discount كوبون خصم سلة',
        icon: Ticket,
        permission: 'store.offers',
      },
      {
        id: 'store_reports',
        tab: 'store_admin',
        subTab: 'reports',
        label: 'تقارير المتجر',
        keywords: 'store report تقرير متجر',
        icon: BarChart3,
        permission: 'store.reports',
      },
      {
        id: 'store_settings',
        tab: 'store_admin',
        subTab: 'settings',
        label: 'ضبط المتجر الإلكتروني',
        keywords: 'store settings اعدادات صوت تواصل',
        icon: Settings,
        permission: 'store.settings',
      },
    ],
  },
  {
    id: 'purchases_group',
    label: 'المشتريات والموردون',
    icon: Truck,
    children: [
      {
        id: 'pur_create',
        tab: 'purchases',
        subTab: 'create',
        isDefaultForTab: true,
        label: 'فاتورة مشتريات',
        keywords: 'purchase شراء فاتورة توريد',
        icon: FilePlus2,
        permission: 'purchases.manage',
      },
      {
        id: 'pur_return',
        tab: 'purchases',
        subTab: 'return',
        label: 'مرتجع مشتريات',
        keywords: 'purchase return مرتجع مشتريات مردود',
        icon: RotateCcw,
        permission: 'purchases.manage',
      },
      {
        id: 'pur_orders',
        tab: 'purchases',
        subTab: 'orders',
        label: 'أوامر الشراء والاستلام (PO)',
        keywords: 'purchase order po grn امر شراء استلام',
        icon: ClipboardList,
        permission: 'purchases.manage',
      },
      {
        id: 'pur_history',
        tab: 'purchases',
        subTab: 'history',
        label: 'سجل المشتريات والمرتجعات',
        keywords: 'purchase history سجل فواتير شراء مرتجعات',
        icon: History,
        permission: 'purchases.manage',
      },
      {
        id: 'sup_directory',
        tab: 'suppliers',
        subTab: 'directory',
        isDefaultForTab: true,
        label: 'دليل الموردين والأرصدة',
        keywords: 'supplier موردين دليل ارصدة',
        icon: Users,
        anyPermissions: ['suppliers.view', 'suppliers.manage', 'purchases.manage'],
      },
      {
        id: 'sup_statement',
        tab: 'suppliers',
        subTab: 'statement',
        label: 'كشف حساب المورد',
        keywords: 'supplier statement كشف حساب مورد',
        icon: FileText,
        anyPermissions: ['suppliers.view', 'suppliers.manage', 'purchases.manage'],
      },
    ],
  },
  {
    id: 'warehouse_group',
    label: 'المخازن والجرد',
    icon: Warehouse,
    children: [
      {
        id: 'wh_stock',
        tab: 'warehouse',
        subTab: 'stock',
        isDefaultForTab: true,
        label: 'أرصدة المخازن',
        keywords: 'stock balance رصيد مخزن',
        icon: Boxes,
        permission: 'warehouse.view',
      },
      {
        id: 'wh_warehouses',
        tab: 'warehouse',
        subTab: 'warehouses',
        label: 'إدارة المخازن',
        keywords: 'warehouse مخازن تعريف',
        icon: Warehouse,
        permission: 'warehouse.manage',
      },
      {
        id: 'wh_item_card',
        tab: 'warehouse',
        subTab: 'item_card',
        label: 'كارت الصنف',
        keywords: 'item card كارت صنف حركة',
        icon: ClipboardList,
        permission: 'warehouse.stock_card',
      },
      {
        id: 'wh_opening',
        tab: 'warehouse',
        subTab: 'opening',
        label: 'فاتورة أول المدة',
        keywords: 'opening balance اول مدة افتتاحي',
        icon: FilePlus2,
        permission: 'warehouse.opening',
      },
      {
        id: 'wh_adjustment',
        tab: 'warehouse',
        subTab: 'adjustment',
        label: 'تسوية رصيد',
        keywords: 'adjustment جرد تسوية',
        icon: ClipboardCheck,
        permission: 'warehouse.adjustment',
      },
      {
        id: 'wh_waste',
        tab: 'warehouse',
        subTab: 'waste',
        label: 'فاتورة توالف',
        keywords: 'waste تالف هالك',
        icon: AlertTriangle,
        permission: 'warehouse.waste',
      },
      {
        id: 'wh_transfer',
        tab: 'warehouse',
        subTab: 'transfer',
        label: 'تحويل مخزني',
        keywords: 'transfer تحويل مخازن فروع',
        icon: ArrowLeftRight,
        permission: 'warehouse.transfer',
      },
      {
        id: 'wh_history',
        tab: 'warehouse',
        subTab: 'history',
        label: 'سجل وحركات المخازن',
        keywords: 'history movements سجل حركات',
        icon: History,
        permission: 'warehouse.view',
      },
      {
        id: 'wh_stocktake',
        tab: 'warehouse',
        subTab: 'stocktake',
        label: 'الجرد الفعلي بالباركود',
        keywords: 'stocktake barcode جرد باركود كاميرا',
        icon: ScanBarcode,
        permission: 'warehouse.adjustment',
      },
      {
        id: 'wh_batches',
        tab: 'warehouse',
        subTab: 'batches',
        label: 'التشغيلات وتواريخ الصلاحية',
        keywords: 'batch expiry صلاحية تشغيله انتهاء',
        icon: Calendar,
        permission: 'warehouse.view',
      },
      {
        id: 'wh_serials',
        tab: 'warehouse',
        subTab: 'serials',
        label: 'الأرقام التسلسلية والضمان',
        keywords: 'serial imei warranty ضمان تسلسلي سيريال',
        icon: Hash,
        permission: 'warehouse.view',
      },
    ],
  },
  {
    id: 'sales_reps_group',
    label: 'المناديب والعمولات',
    icon: Briefcase,
    children: [
      {
        id: 'rep_sr_dashboard',
        tab: 'sales_reps',
        subTab: 'sales_reps_dashboard',
        isDefaultForTab: true,
        label: 'لوحة تحكم المناديب',
        keywords: 'sales rep مندوب لوحة',
        icon: BarChart3,
        anyPermissions: ['sales_reps.view', 'sales_reps.view_own'],
      },
      {
        id: 'cat_sales_reps_manage',
        tab: 'sales_reps',
        subTab: 'sales_reps_manage',
        label: 'بطاقات وإدارة المناديب',
        keywords: 'sales rep manage ادارة مناديب',
        icon: Users,
        permission: 'sales_reps.manage',
      },
      {
        id: 'cat_sales_reps_commissions',
        tab: 'sales_reps',
        subTab: 'sales_reps_commissions',
        label: 'شرائح عمولة المناديب',
        keywords: 'commission عمولة شرائح',
        icon: Layers,
        anyPermissions: ['sales_reps.commissions', 'sales_reps.commissions_view', 'sales_reps.manage'],
      },
      {
        id: 'rep_sr_invoices',
        tab: 'sales_reps',
        subTab: 'sales_reps_invoices',
        label: 'تقاطع الفواتير والمناديب',
        keywords: 'rep invoices فواتير مندوب',
        icon: FileSpreadsheet,
        anyPermissions: ['sales_reps.view', 'sales_reps.view_own'],
      },
      {
        id: 'rep_sr_collections',
        tab: 'sales_reps',
        subTab: 'sales_reps_collections',
        label: 'حركة قبض المناديب',
        keywords: 'collection قبض تحصيل مندوب',
        icon: ArrowDownLeft,
        anyPermissions: ['sales_reps.view', 'sales_reps.view_own'],
      },
      {
        id: 'rep_sr_reports',
        tab: 'sales_reps',
        subTab: 'sales_reps_reports',
        label: 'التقارير التحليلية للمناديب',
        keywords: 'rep report تقرير مندوب',
        icon: TrendingUp,
        anyPermissions: ['sales_reps.view', 'sales_reps.view_own'],
      },
    ],
  },
  {
    id: 'installments_group',
    label: 'التقسيط والأقساط',
    icon: Wallet,
    children: [
      {
        id: 'inst_invoice',
        tab: 'installments',
        subTab: 'invoice',
        label: 'فاتورة تقسيط جديدة',
        keywords: 'installment invoice فاتورة تقسيط جديدة بيع بالتقسيط',
        icon: FilePlus2,
        anyPermissions: ['installments.manage', 'installments.create', 'pos.sell'],
      },
      {
        id: 'inst_plans',
        tab: 'installments',
        subTab: 'plans',
        isDefaultForTab: true,
        label: 'خطط وجداول الأقساط',
        keywords: 'installments plans تقسيط خطط جدول اقساط',
        icon: ClipboardList,
        anyPermissions: ['installments.view', 'installments.manage'],
      },
      {
        id: 'inst_collect',
        tab: 'installments',
        subTab: 'collect',
        label: 'تحصيل الأقساط',
        keywords: 'installment collect تحصيل سداد قسط',
        icon: Wallet,
        anyPermissions: ['installments.manage', 'installments.collect', 'installments.bulk_collect', 'accounting.receipt'],
      },
      {
        id: 'inst_create',
        tab: 'installments',
        subTab: 'create',
        label: 'إنشاء خطة تقسيط لفاتورة',
        keywords: 'installment create تقسيط فاتورة خطة جديدة',
        icon: FilePlus2,
        anyPermissions: ['installments.manage', 'installments.create', 'pos.sell'],
      },
      {
        id: 'inst_overdue',
        tab: 'installments',
        subTab: 'overdue',
        label: 'الأقساط المتأخرة',
        keywords: 'overdue installments اقساط متاخرة',
        icon: AlertTriangle,
        anyPermissions: ['installments.view', 'installments.reports', 'installments.manage'],
      },
      {
        id: 'inst_paid',
        tab: 'installments',
        subTab: 'paid',
        label: 'الأقساط المدفوعة',
        keywords: 'paid installments اقساط مدفوعة مسددة',
        icon: CheckCircle2,
        anyPermissions: ['installments.view', 'installments.reports', 'installments.manage'],
      },
      {
        id: 'inst_due_month',
        tab: 'installments',
        subTab: 'due_month',
        label: 'أقساط الشهر المستحقة',
        keywords: 'due month installments اقساط الشهر مستحقة',
        icon: Calendar,
        anyPermissions: ['installments.view', 'installments.reports', 'installments.manage'],
      },
      {
        id: 'inst_rep_summary',
        tab: 'installments',
        subTab: 'rep_summary',
        label: 'تقرير المناديب والأقساط',
        keywords: 'rep installments تقرير المناديب والاقساط',
        icon: Users,
        anyPermissions: ['installments.view', 'installments.reports', 'sales_reps.view', 'sales_reps.view_own'],
      },
      {
        id: 'inst_rep_overdue',
        tab: 'installments',
        subTab: 'rep_overdue',
        label: 'الأقساط المتأخرة للمناديب',
        keywords: 'rep overdue متاخرة للمناديب',
        icon: Clock,
        anyPermissions: ['installments.view', 'installments.reports', 'sales_reps.view', 'sales_reps.view_own'],
      },
      {
        id: 'inst_rep_collections',
        tab: 'installments',
        subTab: 'rep_collections',
        label: 'تقرير التحصيل للمناديب',
        keywords: 'rep collections تقرير التحصيل للمناديب',
        icon: UserCheck,
        anyPermissions: ['installments.view', 'installments.reports', 'sales_reps.view', 'sales_reps.view_own'],
      },
    ],
  },
  {
    id: 'accounting_group',
    label: 'المحاسبة والسندات',
    icon: Landmark,
    children: [
      {
        id: 'acc_overview',
        tab: 'accounting',
        subTab: 'overview',
        isDefaultForTab: true,
        label: 'لوحة الخزينة والربط',
        keywords: 'treasury cash خزينة محاسبة',
        icon: Landmark,
        permission: 'accounting.view',
      },
      {
        id: 'acc_receipt',
        tab: 'accounting',
        subTab: 'receipt',
        label: 'سند قبض',
        keywords: 'receipt voucher قبض سند',
        icon: ArrowDownLeft,
        permission: 'accounting.receipt',
      },
      {
        id: 'acc_payment',
        tab: 'accounting',
        subTab: 'payment',
        label: 'سند صرف مالي عام',
        keywords: 'payment voucher صرف سند مالي',
        icon: ArrowUpRight,
        permission: 'accounting.payment',
      },
      {
        id: 'acc_journal_compound',
        tab: 'accounting',
        subTab: 'journal_compound',
        label: 'قيد يومية مركّب',
        keywords: 'compound journal قيد يومية مركب متعدد اسطر',
        icon: Layers,
        permission: 'accounting.journal',
      },
      {
        id: 'acc_opening',
        tab: 'accounting',
        subTab: 'opening',
        label: 'سند قيد افتتاحي',
        keywords: 'opening balance voucher قيد افتتاحي ارصدة بداية',
        icon: FilePlus2,
        permission: 'accounting.journal',
      },
      {
        id: 'acc_vouchers',
        tab: 'accounting',
        subTab: 'vouchers',
        label: 'سجل السندات',
        keywords: 'vouchers سجل سندات',
        icon: History,
        permission: 'accounting.view',
      },
      {
        id: 'acc_coa',
        tab: 'accounting',
        subTab: 'coa',
        label: 'شجرة الحسابات',
        keywords: 'coa chart شجرة حسابات دليل',
        icon: FolderTree,
        permission: 'accounting.view',
      },
      {
        id: 'acc_ledger',
        tab: 'accounting',
        subTab: 'ledger',
        label: 'دفتر الأستاذ العام',
        keywords: 'ledger استاذ دفتر',
        icon: BookOpen,
        permission: 'accounting.view',
      },
      {
        id: 'acc_unified_report',
        tab: 'accounting_report',
        label: 'التقرير المحاسبي الموحد',
        keywords: 'unified report تقرير محاسبي موحد',
        icon: FileText,
        permission: 'accounting.view',
      },
      {
        id: 'acc_closing',
        tab: 'accounting',
        subTab: 'closing_trading',
        label: 'القوائم الختامية والتقارير المتقدمة',
        icon: FileSpreadsheet,
        anyPermissions: ['accounting.closing_reports', 'accounting.view'],
        children: [
          {
            id: 'acc_close_trading',
            tab: 'accounting',
            subTab: 'closing_trading',
            label: 'حساب المتاجرة',
            keywords: 'trading متاجرة ختامي',
            icon: TrendingUp,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_close_pnl',
            tab: 'accounting',
            subTab: 'closing_pnl',
            label: 'الأرباح والخسائر',
            keywords: 'pnl profit loss ارباح خسائر',
            icon: BarChart3,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_close_bs',
            tab: 'accounting',
            subTab: 'closing_balance_sheet',
            label: 'الميزانية العمومية',
            keywords: 'balance sheet ميزانية عمومية',
            icon: Landmark,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_close_tb',
            tab: 'accounting',
            subTab: 'closing_trial_balance',
            label: 'ميزان المراجعة',
            keywords: 'trial balance ميزان مراجعة',
            icon: Scale,
            permission: 'accounting.closing_reports',
          },
          {
            id: 'acc_cashflow',
            tab: 'accounting',
            subTab: 'cashflow',
            label: 'التدفقات النقدية',
            keywords: 'cashflow cash flow تدفقات نقدية',
            icon: Wallet,
            anyPermissions: ['accounting.closing_reports', 'accounting.view'],
          },
          {
            id: 'acc_vat',
            tab: 'accounting',
            subTab: 'vat',
            label: 'الإقرار الضريبي',
            keywords: 'vat tax ضريبة اقرار ضريبي',
            icon: Receipt,
            anyPermissions: ['accounting.closing_reports', 'accounting.view'],
          },
          {
            id: 'acc_bank_recon',
            tab: 'accounting',
            subTab: 'bank_recon',
            label: 'مطابقة البنك',
            keywords: 'bank reconciliation مطابقة بنك تسوية بنكية',
            icon: ClipboardCheck,
            anyPermissions: ['accounting.closing_reports', 'accounting.view'],
          },
          {
            id: 'acc_period_compare',
            tab: 'accounting',
            subTab: 'period_compare',
            label: 'مقارنة فترتين',
            keywords: 'compare period مقارنة فترتين سنوية',
            icon: ArrowLeftRight,
            anyPermissions: ['accounting.closing_reports', 'accounting.view'],
          },
          {
            id: 'acc_fiscal_rollover',
            tab: 'accounting',
            subTab: 'fiscal_rollover',
            label: 'إقفال وتدوير السنة المالية',
            keywords: 'fiscal rollover closing اقفال تدوير سنة مالية',
            icon: Lock,
            permission: 'accounting.closing_reports',
          },
        ],
      },
      {
        id: 'acc_analytical',
        tab: 'accounting',
        subTab: 'analytical_customers',
        label: 'الحسابات التحليلية والديون',
        icon: Layers,
        anyPermissions: ['accounting.analytical', 'accounting.view'],
        children: [
          {
            id: 'acc_aging',
            tab: 'accounting',
            subTab: 'aging',
            label: 'أعمار الديون',
            keywords: 'aging debt اعمار ديون متأخرة',
            icon: Calendar,
            anyPermissions: ['accounting.analytical', 'accounting.view'],
          },
          {
            id: 'acc_ana_customers',
            tab: 'accounting',
            subTab: 'analytical_customers',
            label: 'تحليلي العملاء',
            keywords: 'analytical customers تحليلي عملاء',
            icon: Users,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_suppliers',
            tab: 'accounting',
            subTab: 'analytical_suppliers',
            label: 'تحليلي الموردين',
            keywords: 'analytical suppliers تحليلي موردين',
            icon: UserCheck,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_branches',
            tab: 'accounting',
            subTab: 'analytical_branches',
            label: 'مراكز التكلفة والفروع',
            keywords: 'cost center branches مراكز تكلفة فروع',
            icon: Store,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_shifts',
            tab: 'accounting',
            subTab: 'analytical_shifts',
            label: 'تحليلي الصناديق والورديات',
            keywords: 'shifts boxes صناديق ورديات تحليلي',
            icon: Clock,
            permission: 'accounting.analytical',
          },
          {
            id: 'acc_ana_categories',
            tab: 'accounting',
            subTab: 'analytical_categories',
            label: 'تحليل المصروفات والإيرادات',
            keywords: 'categories expenses revenue بنود مصروفات ايرادات',
            icon: BarChart3,
            permission: 'accounting.analytical',
          },
        ],
      },
    ],
  },
  {
    id: 'catalog_group',
    label: 'التعريفات الأساسية',
    icon: Package,
    children: [
      {
        id: 'cat_products',
        tab: 'catalog',
        subTab: 'products',
        isDefaultForTab: true,
        label: 'المنتجات والتباينات',
        keywords: 'product variant منتج صنف تباين باركود',
        icon: Package,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_categories',
        tab: 'catalog',
        subTab: 'categories',
        label: 'الفئات',
        keywords: 'category فئة اقسام تصنيف',
        icon: FolderTree,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_units',
        tab: 'catalog',
        subTab: 'units',
        label: 'الوحدات',
        keywords: 'unit وحدة قياس',
        icon: Scale,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_branches',
        tab: 'catalog',
        subTab: 'branches',
        label: 'الفروع',
        keywords: 'branch فرع افرع',
        icon: Store,
        permission: 'catalog.manage',
      },
      {
        id: 'cat_delivery_zones',
        tab: 'catalog',
        subTab: 'delivery_zones',
        label: 'مناطق ورسوم التوصيل',
        keywords: 'delivery zone منطقة مناطق توصيل رسوم متجر',
        icon: MapPin,
        anyPermissions: ['catalog.manage', 'store.delivery'],
      },
      {
        id: 'cat_customers',
        tab: 'catalog',
        subTab: 'customers',
        label: 'قائمة العملاء',
        keywords: 'customer عميل عملاء قائمة',
        icon: Users,
        anyPermissions: ['customers.view', 'customers.manage'],
      },
      {
        id: 'cat_customer_create',
        tab: 'catalog',
        subTab: 'customers_new',
        label: 'إضافة عميل جديد',
        keywords: 'new customer عميل جديد اضافة عميل',
        icon: UserPlus,
        permission: 'customers.manage',
      },
      {
        id: 'cat_supplier_create',
        tab: 'suppliers',
        subTab: 'create',
        label: 'تعريف مورد جديد',
        keywords: 'new supplier مورد جديد اضافة مورد',
        icon: UserPlus,
        anyPermissions: ['suppliers.manage', 'purchases.manage'],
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
        keywords: 'financial report تقرير مالي ارباح',
        icon: BarChart3,
        permission: 'reports.view',
      },
      {
        id: 'rep_sales',
        tab: 'sales_report',
        label: 'مبيعات المنتجات والتباينات',
        keywords: 'sales report تقرير مبيعات منتجات تباينات',
        icon: TrendingUp,
        permission: 'reports.view',
      },
      {
        id: 'rep_driver_orders',
        tab: 'driver_orders_report',
        label: 'طلبات السائقين والعمولات',
        keywords: 'driver orders commissions تقرير طلبات سائقين عمولات توصيل',
        icon: Truck,
        permission: 'reports.view',
      },
      {
        id: 'rep_warehouse',
        tab: 'warehouse_report',
        subTab: 'summary',
        label: 'تقارير المخازن والنفاد',
        icon: Warehouse,
        anyPermissions: ['warehouse.view', 'reports.view'],
        children: [
          {
            id: 'rep_wh_summary',
            tab: 'warehouse_report',
            subTab: 'summary',
            isDefaultForTab: true,
            label: 'ملخص وتقييم المخازن',
            keywords: 'warehouse summary تقييم مخازن',
            icon: Warehouse,
            anyPermissions: ['warehouse.view', 'reports.view'],
          },
          {
            id: 'rep_wh_items',
            tab: 'warehouse_report',
            subTab: 'items',
            label: 'حركة الأصناف التفصيلية',
            keywords: 'warehouse items حركة اصناف',
            icon: Boxes,
            anyPermissions: ['warehouse.view', 'reports.view'],
          },
          {
            id: 'rep_wh_transfers',
            tab: 'warehouse_report',
            subTab: 'transfers',
            label: 'تقرير التحويلات بين المخازن',
            keywords: 'warehouse transfers تحويلات مخازن',
            icon: ArrowLeftRight,
            anyPermissions: ['warehouse.view', 'reports.view'],
          },
          {
            id: 'rep_wh_alerts',
            tab: 'warehouse_report',
            subTab: 'alerts',
            label: 'تنبيهات النفاد والسالب',
            keywords: 'warehouse alerts تنبيه نفاد سالب',
            icon: AlertTriangle,
            anyPermissions: ['warehouse.view', 'reports.view'],
          },
        ],
      },
      {
        id: 'rep_smart_analytics',
        tab: 'smart_analytics',
        subTab: 'abc',
        label: 'التحليلات الذكية',
        icon: Sparkles,
        anyPermissions: ['analytics.view', 'reports.view'],
        children: [
          {
            id: 'rep_sa_abc',
            tab: 'smart_analytics',
            subTab: 'abc',
            isDefaultForTab: true,
            label: 'تحليل ABC للأصناف',
            keywords: 'abc pareto باريتو',
            icon: BarChart3,
            anyPermissions: ['analytics.view', 'reports.view'],
          },
          {
            id: 'rep_sa_forecast',
            tab: 'smart_analytics',
            subTab: 'forecast',
            label: 'توقعات نفاد المخزون',
            keywords: 'forecast stockout نفاد إعادة طلب',
            icon: AlertTriangle,
            anyPermissions: ['analytics.view', 'reports.view'],
          },
          {
            id: 'rep_sa_margins',
            tab: 'smart_analytics',
            subTab: 'margins',
            label: 'مراقبة هامش الربح',
            keywords: 'margin profit هامش ربح',
            icon: ShieldCheck,
            anyPermissions: ['analytics.view', 'reports.view'],
          },
        ],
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
        keywords: 'label barcode bartender ملصق باركود',
        icon: Printer,
        permission: 'labels.print',
      },
      {
        id: 'sys_print_templates',
        tab: 'settings',
        subTab: 'printing',
        label: 'قوالب طباعة الفواتير والهوامش',
        keywords: 'print template قالب طباعة فاتورة هوامش ورق',
        icon: FileText,
        anyPermissions: ['settings.print_templates', 'settings.invoicing', 'settings.manage'],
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
        subTab: 'users',
        label: 'المستخدمون والصلاحيات',
        icon: Users,
        permission: 'users.manage',
        children: [
          {
            id: 'sys_users_list',
            tab: 'users',
            subTab: 'users',
            isDefaultForTab: true,
            label: 'المستخدمون وحسابات الفروع',
            keywords: 'user role permission مستخدم صلاحيات',
            icon: Users,
            permission: 'users.manage',
          },
          {
            id: 'sys_role_templates',
            tab: 'users',
            subTab: 'templates',
            label: 'قوالب الصلاحيات والأدوار',
            keywords: 'role template قوالب صلاحيات ادوار',
            icon: Layers,
            permission: 'tenant.super_admin',
          },
        ],
      },
      {
        id: 'sys_notifications',
        tab: 'notifications',
        label: 'إشعارات Push',
        keywords: 'notification push اشعارات تنبيهات',
        icon: BellRing,
        permission: 'notifications.view',
      },
      {
        id: 'sys_api',
        tab: 'api',
        label: 'واجهة API الخارجي',
        keywords: 'api webhook ربط خارجي',
        icon: Webhook,
        permission: 'api.manage',
      },
      {
        id: 'sys_audit_log',
        tab: 'audit_log',
        label: 'مركز التدقيق وسجل النشاط',
        keywords: 'audit log security تدقيق سجل نشاط رقابة',
        icon: ShieldCheck,
        anyPermissions: ['audit_log.view', 'settings.manage'],
      },
      {
        id: 'sys_settings',
        tab: 'settings',
        subTab: 'company',
        label: 'الإعدادات العامة',
        icon: Settings,
        anyPermissions: ['settings.manage', 'settings.company', 'settings.invoicing', 'settings.payments', 'settings.hosting', 'settings.security', 'tenant.super_admin'],
        children: [
          {
            id: 'set_company',
            tab: 'settings',
            subTab: 'company',
            isDefaultForTab: true,
            label: 'بيانات الشركة والشعار',
            keywords: 'company logo شركة شعار هوية',
            icon: Store,
            anyPermissions: ['settings.company', 'settings.manage'],
          },
          {
            id: 'set_appearance',
            tab: 'settings',
            subTab: 'appearance',
            label: 'المظهر والثيم',
            keywords: 'theme appearance color glass ios مظهر ثيم الوان زجاج خط',
            icon: Palette,
            anyPermissions: ['settings.company', 'settings.invoicing', 'settings.payments', 'settings.manage', 'tenant.super_admin'],
          },
          {
            id: 'set_printing',
            tab: 'settings',
            subTab: 'printing',
            label: 'الفواتير وقوالب الطباعة والهوامش',
            keywords: 'printing paper margins templates ورق هوامش طباعة فاتورة قوالب',
            icon: Printer,
            anyPermissions: ['settings.invoicing', 'settings.print_templates', 'settings.manage'],
          },
          {
            id: 'set_invoice_numbering',
            tab: 'settings',
            subTab: 'invoice_numbering',
            label: 'ترقيم الفواتير',
            keywords: 'invoice numbering serial prefix start ترقيم فواتير تسلسل بادئة بداية',
            icon: Hash,
            anyPermissions: ['settings.invoicing', 'settings.manage'],
          },
          {
            id: 'set_pos_sales',
            tab: 'settings',
            subTab: 'pos_sales',
            label: 'المبيعات وطرق الدفع والضريبة',
            keywords: 'payments tax ضريبة دفع مبيعات',
            icon: Wallet,
            anyPermissions: ['settings.payments', 'settings.manage'],
          },
          {
            id: 'set_hosting',
            tab: 'settings',
            subTab: 'hosting',
            label: 'حزمة الاستضافة وقاعدة البيانات',
            keywords: 'hosting backup database استضافة قاعدة بيانات نسخة',
            icon: Package,
            anyPermissions: ['settings.hosting', 'tenant.super_admin'],
          },
          {
            id: 'set_security',
            tab: 'settings',
            subTab: 'security',
            label: 'الأمان والجلسات',
            keywords: 'security session امان جلسات تدقيق',
            icon: ShieldCheck,
            anyPermissions: ['settings.security', 'settings.manage'],
          },
        ],
      },
    ],
  },
];

interface FlatLeafEntry {
  item: TreeLeafItem;
  groupId: string;
  groupLabel: string;
  pathLabel: string;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  mobileOpen,
  onCloseMobile,
  collapsed,
  onToggleCollapse,
}) => {
  const {
    currentTenant,
    currentUser,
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
    storeDeliveryZones,
    notifications,
    unacceptedNewStoreOrdersCount,
    canAccessRecord,
  } = usePos();

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Collapsed rail hover popover state (fixed positioning avoids overflow clipping)
  const [hoveredFlyout, setHoveredFlyout] = useState<{ groupId: string; top: number } | null>(null);
  const flyoutCloseTimerRef = useRef<number | null>(null);

  const clearFlyoutTimer = () => {
    if (flyoutCloseTimerRef.current !== null) {
      window.clearTimeout(flyoutCloseTimerRef.current);
      flyoutCloseTimerRef.current = null;
    }
  };

  const scheduleFlyoutClose = () => {
    clearFlyoutTimer();
    flyoutCloseTimerRef.current = window.setTimeout(() => {
      setHoveredFlyout(null);
    }, 120);
  };

  useEffect(() => {
    return () => clearFlyoutTimer();
  }, []);

  // Per-user pinned favorites in localStorage
  const pinsStorageKey = buildScopedStorageKey('sidebar_pins', currentTenant.id, currentUser.id);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    const parsed = readStorageJson<unknown>(pinsStorageKey, []);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  });
  const [preferredLeafId, setPreferredLeafId] = useState<string | null>(null);

  useEffect(() => {
    const parsed = readStorageJson<unknown>(pinsStorageKey, []);
    setPinnedIds(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  }, [pinsStorageKey]);

  // Sidebar view mode: compact cashier vs full admin
  const modeStorageKey = buildScopedStorageKey('sidebar_mode', currentTenant.id, currentUser.id);
  const [sidebarMode, setSidebarMode] = useState<'admin' | 'cashier'>(() => {
    const saved = readStorageJson<string>(modeStorageKey, 'admin');
    return saved === 'cashier' ? 'cashier' : 'admin';
  });

  useEffect(() => {
    const saved = readStorageJson<string>(modeStorageKey, 'admin');
    setSidebarMode(saved === 'cashier' ? 'cashier' : 'admin');
  }, [modeStorageKey]);

  const toggleSidebarMode = (next: 'admin' | 'cashier') => {
    setSidebarMode(next);
    writeStorageJson(modeStorageKey, next);
  };

  const togglePin = (itemId: string) => {
    setPinnedIds((prev) => {
      let next: string[];
      if (prev.includes(itemId)) {
        next = prev.filter((id) => id !== itemId);
      } else {
        if (prev.length >= MAX_PINNED_ITEMS) {
          next = [...prev.slice(1), itemId];
        } else {
          next = [...prev, itemId];
        }
      }
      writeStorageJson(pinsStorageKey, next);
      return next;
    });
  };

  // Alt+/ focuses sidebar quick search (Ctrl+K opens Global Command Palette)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === '/') {
        e.preventDefault();
        if (collapsed && onToggleCollapse && window.innerWidth >= 1024) {
          onToggleCollapse();
          window.setTimeout(() => searchInputRef.current?.focus(), 180);
        } else {
          searchInputRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [collapsed, onToggleCollapse]);

  const scopedVoucherCount = useMemo(
    () => accountingVouchers.filter((v) => canAccessRecord({ userId: v.userId, branchId: v.branchId })).length,
    [accountingVouchers, canAccessRecord]
  );

  // Live notification & stock-alert badges
  const unreadNotificationsCount = useMemo(
    () =>
      notifications.filter(
        (n) => !n.read && (isSuperAdmin || n.branchId === 'all' || n.branchId === currentBranch.id)
      ).length,
    [currentBranch.id, isSuperAdmin, notifications]
  );

  const lowStockAlertsCount = useMemo(() => {
    let count = 0;
    for (const p of products) {
      if (!p.active) continue;
      if (!isSuperAdmin && !p.branchIds.includes(currentBranch.id)) continue;
      for (const v of p.variants) {
        const qty = isSuperAdmin
          ? Object.values(v.stockByBranch || {}).reduce((s, n) => s + Number(n || 0), 0)
          : Number(v.stockByBranch?.[currentBranch.id] ?? 0);
        if (qty <= Number(v.lowStockThreshold || 0)) count += 1;
      }
    }
    return count;
  }, [currentBranch.id, isSuperAdmin, products]);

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
      storeDeliveryZones,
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
    storeDeliveryZones,
    suppliers,
    warehouseInvoices,
  ]);

  const filterLeafItems = (items: TreeLeafItem[]): TreeLeafItem[] =>
    items
      .filter((item) => {
        if (item.anyPermissions && item.anyPermissions.length > 0) {
          return item.anyPermissions.some((p) => can(p));
        }
        return !item.permission || can(item.permission);
      })
      .map((item) =>
        item.children
          ? {
              ...item,
              children: filterLeafItems(item.children),
            }
          : item
      )
      .filter((item) => !item.children || item.children.length > 0);

  const CASHIER_ALLOWED_GROUPS = useMemo(
    () => new Set(['pos_ops', 'sales_shifts', 'store_group']),
    []
  );

  const installmentsEnabled = Boolean(currentTenant.settings.installmentsEnabled);

  const visibleCategories = useMemo(() => {
    return TREE_CATEGORIES.filter((group) => {
      if (group.id === 'installments_group' && !installmentsEnabled) return false;
      return sidebarMode === 'cashier' ? CASHIER_ALLOWED_GROUPS.has(group.id) : true;
    })
      .map((group) => ({
        ...group,
        children: filterLeafItems(group.children),
      }))
      .filter((group) => group.children.length > 0);
  }, [CASHIER_ALLOWED_GROUPS, can, installmentsEnabled, sidebarMode]);

  // Flat list of accessible leaf entries for quick search & pinned favorites
  const flatLeaves = useMemo<FlatLeafEntry[]>(() => {
    const out: FlatLeafEntry[] = [];
    const walk = (items: TreeLeafItem[], groupId: string, groupLabel: string, trail: string[]) => {
      for (const it of items) {
        if (it.children && it.children.length > 0) {
          walk(it.children, groupId, groupLabel, [...trail, it.label]);
        } else {
          out.push({
            item: it,
            groupId,
            groupLabel,
            pathLabel: trail.join(' / '),
          });
        }
      }
    };
    for (const g of visibleCategories) {
      walk(g.children, g.id, g.label, [g.label]);
    }
    return out;
  }, [visibleCategories]);

  const pinnedEntries = useMemo(
    () =>
      pinnedIds
        .map((id) => flatLeaves.find((e) => e.item.id === id))
        .filter((e): e is FlatLeafEntry => Boolean(e)),
    [flatLeaves, pinnedIds]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return flatLeaves.filter(
      (entry) =>
        entry.item.label.toLowerCase().includes(q) ||
        entry.groupLabel.toLowerCase().includes(q) ||
        entry.pathLabel.toLowerCase().includes(q) ||
        (entry.item.keywords || '').toLowerCase().includes(q)
    );
  }, [flatLeaves, searchQuery]);

  // True Accordion state: only one top-level group (and one nested subgroup per level) open at a time
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => ({
    pos_ops: true,
  }));

  const doesLeafMatchRoute = (item: TreeLeafItem): boolean => {
    const matchesTab =
      item.tab === activeTab || (item.tab === 'warehouse_report' && activeTab === 'inventory_report');
    if (!matchesTab) return false;
    if (!item.subTab) return true;
    if (activeSubTab) {
      if (activeSubTab === 'analytical' && item.subTab === 'analytical_customers') return true;
      if (activeSubTab === 'closing' && item.subTab === 'closing_trading') return true;
      return activeSubTab === item.subTab;
    }
    return Boolean(item.isDefaultForTab);
  };

  const preferredMatchesActiveRoute = useMemo(() => {
    if (!preferredLeafId) return null;
    const match = flatLeaves.find(
      (entry) => entry.item.id === preferredLeafId && doesLeafMatchRoute(entry.item)
    );
    return match ? preferredLeafId : null;
  }, [activeSubTab, activeTab, flatLeaves, preferredLeafId]);

  const isLeafActive = (item: TreeLeafItem): boolean => {
    if (item.children && item.children.length > 0) {
      return item.children.some((sub) => isLeafActive(sub));
    }
    if (!doesLeafMatchRoute(item)) return false;
    if (preferredMatchesActiveRoute) {
      return item.id === preferredMatchesActiveRoute;
    }
    return true;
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
  }, [activeSubTab, activeTab, preferredMatchesActiveRoute, visibleCategories]);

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

  const getLeafBadge = (itemId: string): { count: number; cls: string; pulse?: boolean } | null => {
    if (itemId === 'store_orders' && unacceptedNewStoreOrdersCount > 0) {
      return { count: unacceptedNewStoreOrdersCount, cls: 'bg-rose-600 text-white', pulse: true };
    }
    if (itemId === 'rep_warehouse' && lowStockAlertsCount > 0) {
      return { count: lowStockAlertsCount, cls: 'bg-amber-500 text-white' };
    }
    if (itemId === 'sys_notifications' && unreadNotificationsCount > 0) {
      return { count: unreadNotificationsCount, cls: 'bg-sky-600 text-white' };
    }
    return null;
  };

  const getGroupBadge = (groupId: string): { count: number; cls: string; pulse?: boolean } | null => {
    if (groupId === 'store_group' && unacceptedNewStoreOrdersCount > 0) {
      return { count: unacceptedNewStoreOrdersCount, cls: 'bg-rose-600 text-white', pulse: true };
    }
    if (groupId === 'reports_group' && lowStockAlertsCount > 0) {
      return { count: lowStockAlertsCount, cls: 'bg-amber-500 text-white' };
    }
    if (groupId === 'system_group' && unreadNotificationsCount > 0) {
      return { count: unreadNotificationsCount, cls: 'bg-sky-600 text-white' };
    }
    return null;
  };

  const userInitials = useMemo(() => {
    const parts = (currentUser.name || 'م').trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`;
    return parts[0].slice(0, 2);
  }, [currentUser.name]);

  const roleLabel = ROLE_LABELS[currentUser.role] || currentUser.role;
  const activeFlyoutGroup = hoveredFlyout
    ? visibleCategories.find((g) => g.id === hoveredFlyout.groupId) || null
    : null;

  const renderBadge = (badge: { count: number; cls: string; pulse?: boolean } | null, compact = false) => {
    if (!badge) return null;
    const label = badge.count > 99 ? '99+' : String(badge.count);
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full font-bold tabular-nums shrink-0 ${
          compact ? 'min-w-[16px] h-4 px-1 text-[11px]' : 'min-w-[18px] h-[18px] px-1 text-[11px]'
        } ${badge.cls} ${badge.pulse ? 'animate-pulse' : ''}`}
      >
        {label}
      </span>
    );
  };

  const renderSidebarContent = (isCollapsed: boolean) => (
    <div
      className={`ui-sidebar-root h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 transition-all duration-200 overscroll-contain ${
        isCollapsed ? 'w-[74px]' : 'w-72 max-w-[85vw]'
      }`}
    >
      {/* Brand Header */}
      <div className="ui-sb-divider h-16 px-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            navigateTo('dashboard');
            onCloseMobile();
          }}
          title="الانتقال إلى لوحة التحكم الرئيسية"
          aria-label="الانتقال إلى لوحة التحكم الرئيسية"
          className="flex items-center gap-2.5 overflow-hidden min-w-0 text-right rounded-lg p-1 -m-1 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
        >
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
            <span className="ui-sb-title text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {currentTenant.name}
            </span>
          )}
        </button>

        <button
          onClick={onToggleCollapse}
          title={isCollapsed ? 'توسيع القائمة' : 'طي القائمة'}
          className="ui-sb-icon-btn hidden lg:flex p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
        >
          {isCollapsed ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>

        <button
          onClick={onCloseMobile}
          className="ui-sb-icon-btn lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Quick Search (Expanded mode) */}
      {!isCollapsed && (
        <div className="px-2.5 pt-2.5 pb-1 shrink-0 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  searchInputRef.current?.blur();
                } else if (e.key === 'Enter' && searchResults.length > 0) {
                  const first = searchResults[0].item;
                  navigateTo(first.tab, first.subTab ?? null);
                  setSearchQuery('');
                  onCloseMobile();
                }
              }}
              placeholder="بحث سريع في القوائم..."
              className="ui-sb-search w-full h-8 pr-8 pl-12 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white dark:focus:bg-slate-900"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="ui-sb-muted absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="ui-sb-muted absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono-tabular px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-500 border border-slate-300/60 dark:border-slate-700">
                Alt+/
              </kbd>
            )}
          </div>

          {!searchQuery && (
            <div className="space-y-1.5">
              <div className="ui-sb-segment grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold">
                <button
                  type="button"
                  data-active={sidebarMode === 'cashier' ? 'true' : 'false'}
                  onClick={() => toggleSidebarMode('cashier')}
                  className={`ui-sb-segment-btn py-1 rounded-md transition-colors ${
                    sidebarMode === 'cashier'
                      ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  وضع الكاشير
                </button>
                <button
                  type="button"
                  data-active={sidebarMode === 'admin' ? 'true' : 'false'}
                  onClick={() => toggleSidebarMode('admin')}
                  className={`ui-sb-segment-btn py-1 rounded-md transition-colors ${
                    sidebarMode === 'admin'
                      ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  وضع الإدارة
                </button>
              </div>
              <div className="ui-sb-muted px-0.5 flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold">
                  {sidebarMode === 'cashier' ? 'القائمة المختصرة' : 'القائمة الكاملة'}
                </span>
                <button
                  type="button"
                  onClick={collapseAll}
                  className="ui-sb-title text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                >
                  طي الكل
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Navigation Body */}
      <nav className="flex-1 overflow-y-auto p-2 space-y-1">
        {/* Search Results View */}
        {!isCollapsed && searchQuery.trim() !== '' ? (
          <div className="space-y-1">
            {searchResults.length === 0 ? (
              <div className="text-center text-xs text-slate-400 py-8 px-3">
                لا توجد شاشة مطابقة لـ «{searchQuery}»
              </div>
            ) : (
              searchResults.map(({ item, pathLabel }) => {
                const ItemIcon = item.icon;
                const active = isLeafActive(item);
                const badge = getLeafBadge(item.id);
                const isPinned = pinnedIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    data-active={active ? 'true' : 'false'}
                    className={`ui-sb-item group flex items-center gap-1 rounded-lg transition-colors ${
                      active
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => {
                        if (item.tab === 'pos') void import('./PosTerminalView');
                        else if (item.tab === 'reports' || item.tab === 'sales_report' || item.tab === 'inventory_report') void import('./ReportsView');
                        else if (item.tab === 'warehouse' || item.tab === 'warehouse_report') void import('./WarehouseView');
                        else if (item.tab === 'accounting' || item.tab === 'accounting_report') void import('./AccountingView');
                      }}
                      onFocus={() => {
                        if (item.tab === 'pos') void import('./PosTerminalView');
                      }}
                      onClick={() => {
                        setPreferredLeafId(item.id);
                        navigateTo(item.tab, item.subTab ?? null);
                        setSearchQuery('');
                        onCloseMobile();
                      }}
                      className="flex-1 flex items-center gap-2 px-2.5 py-2 text-right min-w-0"
                    >
                      <ItemIcon className="w-3.5 h-3.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{getLeafDisplayLabel(item)}</div>
                        <div className={`text-[11px] truncate ${active ? 'text-teal-100' : 'text-slate-400'}`}>
                          {pathLabel}
                        </div>
                      </div>
                      {renderBadge(badge, true)}
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePin(item.id)}
                      title={isPinned ? 'إزالة من المفضلة' : 'تثبيت في المفضلة'}
                      className={`p-1.5 ml-1 rounded shrink-0 transition-opacity ${
                        isPinned
                          ? active
                            ? 'text-amber-300 opacity-100'
                            : 'text-amber-500 opacity-100'
                          : active
                          ? 'text-teal-200 opacity-0 group-hover:opacity-100'
                          : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-amber-500'
                      }`}
                    >
                      <Pin className={`w-3 h-3 ${isPinned ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <>
            {/* Pinned Favorites Section (Expanded Mode) */}
            {!isCollapsed && pinnedEntries.length > 0 && (
              <div className="mb-2 pb-2 border-b border-slate-100 dark:border-slate-800 space-y-0.5">
                <div className="px-2.5 pb-1 flex items-center justify-between text-[11px] font-bold text-amber-700 dark:text-amber-400">
                  <span className="flex items-center gap-1">
                    <Pin className="w-3 h-3 fill-current" />
                    <span>المفضلة</span>
                  </span>
                  <span className="text-slate-400 font-normal tabular-nums">
                    {pinnedEntries.length}/{MAX_PINNED_ITEMS}
                  </span>
                </div>
                {pinnedEntries.map(({ item }) => {
                  const ItemIcon = item.icon;
                  const active = isLeafActive(item);
                  const badge = getLeafBadge(item.id);
                  return (
                    <div
                      key={`pin_${item.id}`}
                      data-active={active ? 'true' : 'false'}
                      className={`ui-sb-item group flex items-center rounded-lg transition-colors ${
                        active
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-amber-50 dark:hover:bg-amber-950/20'
                      }`}
                    >
                      <button
                        type="button"
                        onMouseEnter={() => {
                          if (item.tab === 'pos') void import('./PosTerminalView');
                        }}
                        onFocus={() => {
                          if (item.tab === 'pos') void import('./PosTerminalView');
                        }}
                        onClick={() => {
                          setPreferredLeafId(item.id);
                          navigateTo(item.tab, item.subTab ?? null);
                          onCloseMobile();
                        }}
                        className="flex-1 flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium min-w-0"
                      >
                        <ItemIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate flex-1 text-right">{item.label}</span>
                        {renderBadge(badge, true)}
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePin(item.id)}
                        title="إزالة من المفضلة"
                        className={`p-1 ml-1 rounded shrink-0 ${
                          active ? 'text-amber-200 hover:text-white' : 'text-amber-500 hover:text-rose-500'
                        }`}
                      >
                        <Pin className="w-3 h-3 fill-current" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Category Groups */}
            {visibleCategories.map((group) => {
              const GroupIcon = group.icon;
              const groupHasActive = group.children.some((c) => isLeafActive(c));
              const isOpen = Boolean(expandedGroups[group.id]);
              const groupBadge = getGroupBadge(group.id);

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
                    onMouseEnter={(e) => {
                      clearFlyoutTimer();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setHoveredFlyout({ groupId: group.id, top: rect.top });
                    }}
                    onMouseLeave={scheduleFlyoutClose}
                    onClick={() => {
                      if (firstLeaf) {
                        navigateTo(firstLeaf.tab, firstLeaf.subTab ?? null);
                      }
                      setHoveredFlyout(null);
                      onCloseMobile();
                    }}
                    aria-label={group.label}
                    data-active={groupHasActive ? 'true' : 'false'}
                    className={`ui-sb-item relative w-full flex items-center justify-center px-2 py-2.5 rounded-lg transition-colors ${
                      groupHasActive
                        ? 'bg-teal-700 text-white'
                        : hoveredFlyout?.groupId === group.id
                        ? 'bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <GroupIcon className="w-4 h-4 shrink-0" />
                    {groupBadge && (
                      <span
                        className={`absolute top-1 left-2 min-w-[14px] h-[14px] px-0.5 rounded-full text-[8px] font-bold flex items-center justify-center tabular-nums ${groupBadge.cls} ${
                          groupBadge.pulse ? 'animate-pulse' : ''
                        }`}
                      >
                        {groupBadge.count > 99 ? '99+' : groupBadge.count}
                      </span>
                    )}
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
                        data-group-active={active ? 'true' : 'false'}
                        onClick={() => toggleGroup(item.id)}
                        className={`ui-sb-group w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg ${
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
                          <span className="ui-sb-muted text-[11px] font-normal text-slate-400 tabular-nums">
                            {item.children.length}
                          </span>
                          {subOpen ? (
                            <ChevronDown className="ui-sb-muted w-3 h-3 text-slate-400" />
                          ) : (
                            <ChevronLeft className="ui-sb-muted w-3 h-3 text-slate-400" />
                          )}
                        </span>
                      </button>

                      {subOpen && (
                        <div className="ui-sb-branch-line mr-3 pr-2 border-r border-slate-200 dark:border-slate-700/80 space-y-0.5 py-0.5">
                          {item.children.map((sub) => renderTreeLeaf(sub, depth + 1))}
                        </div>
                      )}
                    </div>
                  );
                }

                const badge = getLeafBadge(item.id);
                const isPinned = pinnedIds.includes(item.id);

                return (
                  <div
                    key={item.id}
                    data-active={active ? 'true' : 'false'}
                    className={`ui-sb-item group flex items-center rounded-lg transition-colors ${
                      active
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => {
                        if (item.tab === 'pos') void import('./PosTerminalView');
                        else if (item.tab === 'reports' || item.tab === 'sales_report' || item.tab === 'inventory_report') void import('./ReportsView');
                        else if (item.tab === 'warehouse' || item.tab === 'warehouse_report') void import('./WarehouseView');
                        else if (item.tab === 'accounting' || item.tab === 'accounting_report') void import('./AccountingView');
                      }}
                      onFocus={() => {
                        if (item.tab === 'pos') void import('./PosTerminalView');
                      }}
                      onClick={() => {
                        setPreferredLeafId(item.id);
                        navigateTo(item.tab, item.subTab ?? null);
                        onCloseMobile();
                      }}
                      className={`flex-1 flex items-center gap-2 min-w-0 ${
                        depth > 0 ? 'px-2 py-1.5 text-[11px]' : 'px-2.5 py-1.5 text-xs'
                      } font-medium`}
                    >
                      <ItemIcon className={`${depth > 0 ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
                      <span className="truncate flex-1 text-right">{getLeafDisplayLabel(item)}</span>
                      {renderBadge(badge, true)}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePin(item.id);
                      }}
                      title={isPinned ? 'إزالة من المفضلة' : 'تثبيت في المفضلة'}
                      className={`p-1 ml-1 rounded shrink-0 transition-opacity ${
                        isPinned
                          ? active
                            ? 'text-amber-300 opacity-100'
                            : 'text-amber-500 opacity-100'
                          : active
                          ? 'text-teal-200 opacity-0 group-hover:opacity-100 hover:text-white'
                          : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-amber-500'
                      }`}
                    >
                      <Pin className={`w-3 h-3 ${isPinned ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              };

              return (
                <div key={group.id} className="space-y-0.5">
                  <button
                    type="button"
                    data-group-active={groupHasActive ? 'true' : 'false'}
                    onClick={() => toggleGroup(group.id)}
                    className={`ui-sb-group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors ${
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
                      {renderBadge(groupBadge)}
                      <span className="ui-sb-muted text-[11px] font-normal text-slate-400 tabular-nums">
                        {group.children.length}
                      </span>
                      {isOpen ? (
                        <ChevronDown className="ui-sb-muted w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronLeft className="ui-sb-muted w-3.5 h-3.5 text-slate-400" />
                      )}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="ui-sb-branch-line mr-3.5 pr-2.5 border-r border-slate-200 dark:border-slate-700/80 space-y-0.5 py-0.5">
                      {group.id === 'store_group' && (
                        <a
                          href="/store"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 mb-1 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/60 text-teal-800 dark:text-teal-300 text-[11px] font-bold hover:bg-teal-100 dark:hover:bg-teal-900/40 transition-colors"
                        >
                          <span className="flex items-center gap-1.5">
                            <Store className="w-3.5 h-3.5 shrink-0" />
                            <span>فتح المتجر الإلكتروني (/store)</span>
                          </span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                      {group.children.map((item) => renderTreeLeaf(item, 0))}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </nav>

      {/* Compact User Profile Footer */}
      <div className="ui-sb-footer border-t border-slate-200 dark:border-slate-800 p-2.5 shrink-0 bg-slate-50/70 dark:bg-slate-950/50">
        {isCollapsed ? (
          <div
            title={`${currentUser.name} — ${roleLabel} (${currentBranch.name})`}
            className="w-9 h-9 mx-auto rounded-lg bg-teal-700 text-white font-bold text-xs flex items-center justify-center"
          >
            {userInitials}
          </div>
        ) : (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white font-bold text-[11px] flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="ui-sb-title text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {currentUser.name}
              </div>
              <div className="ui-sb-muted text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {roleLabel} · {isSuperAdmin ? 'جميع الفروع' : currentBranch.name}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  // Render floating popover flyout when hovering a group in collapsed desktop rail
  const renderCollapsedFlyout = () => {
    if (!collapsed || !hoveredFlyout || !activeFlyoutGroup) return null;
    const clampedTop =
      typeof window !== 'undefined'
        ? Math.max(12, Math.min(hoveredFlyout.top, window.innerHeight - 360))
        : hoveredFlyout.top;
    const FlyIcon = activeFlyoutGroup.icon;

    const renderFlyoutItems = (items: TreeLeafItem[], depth = 0): React.ReactNode =>
      items.map((item) => {
        const ItemIcon = item.icon;
        if (item.children && item.children.length > 0) {
          return (
            <div key={item.id} className="pt-1.5 mt-1 border-t border-slate-100 dark:border-slate-800 space-y-0.5">
              <div className="px-2.5 py-1 text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <ItemIcon className="w-3 h-3 shrink-0" />
                <span className="truncate">{item.label}</span>
              </div>
              {renderFlyoutItems(item.children, depth + 1)}
            </div>
          );
        }
        const active = isLeafActive(item);
        const badge = getLeafBadge(item.id);
        return (
          <button
            key={item.id}
            type="button"
            onMouseEnter={() => {
              if (item.tab === 'pos') void import('./PosTerminalView');
            }}
            onClick={() => {
              navigateTo(item.tab, item.subTab ?? null);
              setHoveredFlyout(null);
            }}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              depth > 0 ? 'pr-4 text-[11px]' : ''
            } ${
              active
                ? 'bg-teal-700 text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <ItemIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate flex-1 text-right">{getLeafDisplayLabel(item)}</span>
            {renderBadge(badge, true)}
          </button>
        );
      });

    return (
      <div
        onMouseEnter={clearFlyoutTimer}
        onMouseLeave={scheduleFlyoutClose}
        style={{ top: clampedTop, right: 80 }}
        className="ui-glass-popover fixed z-[60] hidden lg:flex flex-col w-60 max-h-[75vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2 no-print"
      >
        <div className="px-2.5 py-1.5 mb-1 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-xs font-extrabold text-teal-800 dark:text-teal-300">
          <FlyIcon className="w-4 h-4 shrink-0" />
          <span className="truncate flex-1">{activeFlyoutGroup.label}</span>
          {renderBadge(getGroupBadge(activeFlyoutGroup.id), true)}
        </div>
        {activeFlyoutGroup.id === 'store_group' && (
          <a
            href="/store"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 mb-1 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/60 text-teal-800 dark:text-teal-300 text-[11px] font-bold hover:bg-teal-100 dark:hover:bg-teal-900/40 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 shrink-0" />
              <span>فتح المتجر (/store)</span>
            </span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
        )}
        <div className="space-y-0.5">{renderFlyoutItems(activeFlyoutGroup.children)}</div>
      </div>
    );
  };

  return (
    <>
      <aside className="hidden lg:flex h-full shrink-0 flex-col no-print">{renderSidebarContent(collapsed)}</aside>
      {renderCollapsedFlyout()}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="relative z-10 h-full max-h-dvh">{renderSidebarContent(false)}</div>
          <div className="flex-1 bg-black/50" onClick={onCloseMobile} />
        </div>
      )}
    </>
  );
};
