import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Boxes,
  Clock,
  FileText,
  Landmark,
  LayoutDashboard,
  Package,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { NavTab, usePos } from '../context/PosContext';

interface CommandEntry {
  id: string;
  group: string;
  label: string;
  sublabel?: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface GlobalCommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export const GlobalCommandPalette: React.FC<GlobalCommandPaletteProps> = ({ open, onClose }) => {
  const {
    setActiveTab,
    setActiveSubTab,
    products,
    customers,
    suppliers,
    invoices,
    accountingVouchers,
    formatMoney,
  } = usePos();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const navItems: CommandEntry[] = useMemo(() => {
    const go = (tab: NavTab, subTab?: string) => () => {
      setActiveTab(tab);
      if (subTab) setActiveSubTab(subTab);
      onClose();
    };
    return [
      { id: 'nav_dash', group: 'الشاشات', label: 'لوحة التحكم الرئيسية', keywords: 'dashboard رئيسية احصائيات', icon: LayoutDashboard, onSelect: go('dashboard') },
      { id: 'nav_pos', group: 'الشاشات', label: 'نقطة البيع (الكاشير)', keywords: 'pos كاشير بيع فاتورة', icon: ShoppingCart, onSelect: go('pos') },
      { id: 'nav_sales', group: 'الشاشات', label: 'المبيعات (فاتورة مبيعات كاملة)', keywords: 'sales invoice مبيعات فاتورة بيع جديد', icon: FileText, onSelect: go('sales', 'create') },
      { id: 'nav_customer_statement', group: 'الشاشات', label: 'كشف حساب العميل', keywords: 'customer statement كشف حساب العميل عميل مديونية ارصدة عملاء', icon: FileText, onSelect: go('accounting', 'analytical_customers') },
      { id: 'nav_qtn', group: 'الشاشات', label: 'عروض الأسعار والفواتير المبدئية', keywords: 'quotations عرض سعر مبدئية', icon: FileText, onSelect: go('quotations') },
      { id: 'nav_inv', group: 'الشاشات', label: 'الفواتير والورديات', keywords: 'invoices shifts فواتير ورديات', icon: Receipt, onSelect: go('invoices') },
      { id: 'nav_sales_ret', group: 'الشاشات', label: 'فاتورة مرتجع مبيعات جديدة', keywords: 'sales return مرتجع مبيعات استرجاع مردود', icon: Receipt, onSelect: go('sales_returns', 'create') },
      { id: 'nav_sales_ret_hist', group: 'الشاشات', label: 'سجل مرتجعات المبيعات', keywords: 'sales return history سجل مرتجعات المبيعات', icon: Receipt, onSelect: go('sales_returns', 'history') },
      { id: 'nav_cat', group: 'الشاشات', label: 'إدارة المنتجات والكتالوج', keywords: 'catalog products اصناف منتجات', icon: Package, onSelect: go('catalog') },
      { id: 'nav_pur', group: 'الشاشات', label: 'فاتورة مشتريات جديدة', keywords: 'purchases شراء فاتورة مشتريات', icon: ShoppingBag, onSelect: go('purchases', 'create') },
      { id: 'nav_pur_ret', group: 'الشاشات', label: 'مرتجع مشتريات جديد', keywords: 'purchase return مرتجع مشتريات مردود', icon: ShoppingBag, onSelect: go('purchases', 'return') },
      { id: 'nav_pur_po', group: 'الشاشات', label: 'أوامر الشراء والاستلام (PO)', keywords: 'po purchase order امر شراء', icon: ShoppingBag, onSelect: go('purchases', 'orders') },
      { id: 'nav_pur_hist', group: 'الشاشات', label: 'سجل المشتريات والمرتجعات', keywords: 'purchases history سجل مشتريات مرتجعات', icon: ShoppingBag, onSelect: go('purchases', 'history') },
      { id: 'nav_sup', group: 'الشاشات', label: 'الموردون والذمم الدائنة', keywords: 'suppliers موردين', icon: Truck, onSelect: go('suppliers') },
      { id: 'nav_wh', group: 'الشاشات', label: 'المخازن والجرد الفعلي والصلاحية', keywords: 'warehouse stocktake batch serial جرد صلاحية تسلسلي', icon: Boxes, onSelect: go('warehouse') },
      { id: 'nav_exp', group: 'الشاشات', label: 'المصروفات التشغيلية', keywords: 'expenses مصروفات', icon: Wallet, onSelect: go('expenses') },
      { id: 'nav_acc', group: 'الشاشات', label: 'النظام المحاسبي وشجرة الحسابات', keywords: 'accounting coa ledger محاسبة قيود', icon: Landmark, onSelect: go('accounting') },
      { id: 'nav_loy', group: 'الشاشات', label: 'برنامج الولاء وعلاقات العملاء (CRM)', keywords: 'loyalty crm نقاط ولاء عملاء واتساب', icon: Sparkles, onSelect: go('loyalty') },
      { id: 'nav_ana', group: 'الشاشات', label: 'التحليلات الذكية (ABC / توقع النفاد / الهامش)', keywords: 'analytics abc forecast margin ذكية', icon: TrendingUp, onSelect: go('smart_analytics') },
      { id: 'nav_rep', group: 'الشاشات', label: 'التقارير العامة والمبيعات', keywords: 'reports تقارير', icon: BarChart3, onSelect: go('reports') },
      { id: 'nav_store', group: 'الشاشات', label: 'المتجر الإلكتروني (الطلبات والتجهيز الموحدة)', keywords: 'store orders kanban fulfillment متجر طلبات تجهيز', icon: Store, onSelect: go('store_admin', 'orders') },
      { id: 'nav_drivers', group: 'الشاشات', label: 'السائقون والعهد والعمولات', keywords: 'drivers custody commission سائقين سائق عهدة عمولات توصيل', icon: Truck, onSelect: go('drivers', 'drivers') },
      { id: 'nav_drv_settle', group: 'الشاشات', label: 'تسوية عهد السائقين اليومية', keywords: 'driver settlement custody تسوية تصفية عهدة سائق وردية', icon: Truck, onSelect: go('drivers', 'settlement') },
      { id: 'nav_zones', group: 'الشاشات', label: 'مناطق التوصيل (التعريفات الأساسية)', keywords: 'delivery zones مناطق توصيل محافظات قرى رسوم', icon: Package, onSelect: go('catalog', 'delivery_zones') },
      { id: 'nav_audit', group: 'الشاشات', label: 'مركز التدقيق وسجل النشاط', keywords: 'audit log تدقيق سجل نشاط', icon: ShieldCheck, onSelect: go('audit_log') },
      { id: 'nav_users', group: 'الشاشات', label: 'المستخدمون والصلاحيات', keywords: 'users permissions مستخدمين صلاحيات', icon: Users, onSelect: go('users') },
      { id: 'nav_set', group: 'الشاشات', label: 'الإعدادات والنسخ الاحتياطي التلقائي', keywords: 'settings backup ضريبة اعدادات نسخ ثيم الوان خطوط', icon: Settings, onSelect: go('settings') },
    ];
  }, [onClose, setActiveSubTab, setActiveTab]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return navItems.slice(0, 12);

    const out: CommandEntry[] = navItems.filter(
      (i) => i.label.toLowerCase().includes(q) || i.keywords.toLowerCase().includes(q)
    );

    products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.variants.some(
            (v) =>
              (v.sku || '').toLowerCase().includes(q) ||
              (v.barcode || '').toLowerCase().includes(q)
          )
      )
      .slice(0, 5)
      .forEach((p) => {
        out.push({
          id: `prd_${p.id}`,
          group: 'المنتجات',
          label: p.name,
          sublabel: `${p.variants[0]?.sku || p.variants[0]?.barcode || ''} · ${formatMoney(p.variants[0]?.price || 0)}`,
          keywords: p.name,
          icon: Package,
          onSelect: () => {
            setActiveTab('catalog');
            onClose();
          },
        });
      });

    customers
      .filter((c) => c.name.toLowerCase().includes(q) || (c.phone || '').includes(q))
      .slice(0, 5)
      .forEach((c) => {
        out.push({
          id: `cust_${c.id}`,
          group: 'العملاء',
          label: c.name,
          sublabel: c.phone || 'عميل',
          keywords: c.name,
          icon: Users,
          onSelect: () => {
            setActiveTab('loyalty');
            onClose();
          },
        });
      });

    suppliers
      .filter((s) => s.name.toLowerCase().includes(q) || (s.phone || '').includes(q))
      .slice(0, 4)
      .forEach((s) => {
        out.push({
          id: `sup_${s.id}`,
          group: 'الموردون',
          label: s.name,
          sublabel: s.phone || 'مورد',
          keywords: s.name,
          icon: Truck,
          onSelect: () => {
            setActiveTab('suppliers');
            onClose();
          },
        });
      });

    invoices
      .filter((i) => i.invoiceNumber.toLowerCase().includes(q) || (i.customerName || '').toLowerCase().includes(q))
      .slice(0, 5)
      .forEach((inv) => {
        out.push({
          id: `inv_${inv.id}`,
          group: 'الفواتير',
          label: inv.invoiceNumber,
          sublabel: `${inv.customerName || 'نقدي'} · ${formatMoney(inv.netTotal)}`,
          keywords: inv.invoiceNumber,
          icon: Receipt,
          onSelect: () => {
            setActiveTab('invoices');
            onClose();
          },
        });
      });

    accountingVouchers
      .filter((v) => v.voucherNumber.toLowerCase().includes(q) || (v.partyName || '').toLowerCase().includes(q))
      .slice(0, 4)
      .forEach((v) => {
        out.push({
          id: `vch_${v.id}`,
          group: 'السندات المحاسبية',
          label: v.voucherNumber,
          sublabel: `${v.category} · ${formatMoney(v.amount)}`,
          keywords: v.voucherNumber,
          icon: Clock,
          onSelect: () => {
            setActiveTab('accounting');
            setActiveSubTab('vouchers');
            onClose();
          },
        });
      });

    return out.slice(0, 20);
  }, [accountingVouchers, customers, formatMoney, invoices, navItems, onClose, products, query, setActiveSubTab, setActiveTab, suppliers]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (results.length > 0 ? (i + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (results.length > 0 ? (i - 1 + results.length) % results.length : 0));
      } else if (e.key === 'Enter' && results[selectedIndex]) {
        e.preventDefault();
        results[selectedIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open, results, selectedIndex]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="البحث الشامل السريع"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/55 p-3 no-print"
    >
      <div className="ui-glass-modal w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن شاشة، منتج، باركود، عميل، مورد، فاتورة أو سند..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 text-slate-500">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق البحث"
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-2">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              لا توجد نتائج مطابقة لـ «{query}».
            </div>
          ) : (
            results.map((entry, idx) => {
              const Icon = entry.icon;
              const active = idx === selectedIndex;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={entry.onSelect}
                  className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-right transition-colors ${
                    active
                      ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-900 dark:text-teal-200'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{entry.label}</div>
                      {entry.sublabel && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {entry.sublabel}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                      {entry.group}
                    </span>
                    {active && <ArrowLeft className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <span>استخدم الأسهم للتنقل و Enter للفتح</span>
          <span className="font-mono">Ctrl + K</span>
        </div>
      </div>
    </div>
  );
};
