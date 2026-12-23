import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Home,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Package,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Star,
  Trash2,
  Truck,
  User,
  X,
} from 'lucide-react';
import type {
  StoreCustomerAddress,
  StoreDeliveryZone,
  StoreOrder,
  StoreOrderStatus,
  StoreSettings,
} from '../../types/pos';
import { formatDateTimeEn } from '../../utils/formatters';
import { sanitizeWhatsAppDigits } from '../../utils/storeHelpers';
import { CascadingGeoPicker } from '../ui/CascadingGeoPicker';
import { formatGeoPath, resolveEntityGeo } from '../../utils/deliveryHelpers';

export interface DashboardCustomer {
  id: string;
  name: string;
  phone: string;
  email: string;
  governorate?: string;
  district?: string;
  village?: string;
  address: string;
  zoneId: string;
  savedAddresses?: StoreCustomerAddress[];
  createdAt?: string;
}

type DashboardTab = 'orders' | 'track' | 'addresses' | 'profile' | 'password';

const STATUS_LABELS: Record<StoreOrderStatus, string> = {
  new: 'طلب جديد',
  accepted: 'تم القبول',
  preparing: 'قيد التجهيز',
  out_for_delivery: 'خرج للتوصيل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

const STATUS_TEXT_CLASS: Record<StoreOrderStatus, string> = {
  new: 'text-sky-700 dark:text-sky-400',
  accepted: 'text-indigo-700 dark:text-indigo-400',
  preparing: 'text-amber-700 dark:text-amber-400',
  out_for_delivery: 'text-teal-700 dark:text-teal-400',
  completed: 'text-emerald-700 dark:text-emerald-400',
  cancelled: 'text-rose-700 dark:text-rose-400',
};

const TRACK_STEPS: StoreOrderStatus[] = [
  'new',
  'accepted',
  'preparing',
  'out_for_delivery',
  'completed',
];

interface StoreCustomerDashboardModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: DashboardTab;
  customer: DashboardCustomer;
  token: string;
  onCustomerUpdate: (next: DashboardCustomer, nextToken?: string) => void;
  onLogout: () => void;
  onReauthRequired: () => void;
  onReorder: (order: StoreOrder) => void;
  onUseAddressInCheckout: (address: StoreCustomerAddress) => void;
  branchZones: StoreDeliveryZone[];
  formatPrice: (amount: number) => string;
  settings?: StoreSettings;
  companyName: string;
  showToast: (text: string, type?: 'success' | 'error') => void;
}

export const StoreCustomerDashboardModal: React.FC<StoreCustomerDashboardModalProps> = ({
  open,
  onClose,
  initialTab = 'orders',
  customer,
  token,
  onCustomerUpdate,
  onLogout,
  onReauthRequired,
  onReorder,
  onUseAddressInCheckout,
  branchZones,
  formatPrice,
  settings,
  companyName,
  showToast,
}) => {
  const [tab, setTab] = useState<DashboardTab>(initialTab);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [orderFilter, setOrderFilter] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);

  // Tracking state
  const [selectedTrackOrder, setSelectedTrackOrder] = useState<StoreOrder | null>(null);
  const [manualTrackNum, setManualTrackNum] = useState('');
  const [manualTrackError, setManualTrackError] = useState('');
  const [manualTrackLoading, setManualTrackLoading] = useState(false);

  // Addresses state
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [addrLabel, setAddrLabel] = useState('المنزل');
  const [addrText, setAddrText] = useState('');
  const [addrGeo, setAddrGeo] = useState({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [addrNotes, setAddrNotes] = useState('');
  const [addrIsDefault, setAddrIsDefault] = useState(false);
  const [addrSaving, setAddrSaving] = useState(false);

  // Profile state
  const [profName, setProfName] = useState(customer.name);
  const [profEmail, setProfEmail] = useState(customer.email || '');
  const [profSaving, setProfSaving] = useState(false);

  // Password state
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showCurPass, setShowCurPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [passSaving, setPassSaving] = useState(false);
  const [passError, setPassError] = useState('');
  const [passSuccess, setPassSuccess] = useState('');

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setProfName(customer.name);
      setProfEmail(customer.email || '');
      setPassError('');
      setPassSuccess('');
    }
  }, [customer.email, customer.name, initialTab, open]);

  const savedAddresses = useMemo<StoreCustomerAddress[]>(() => {
    if (Array.isArray(customer.savedAddresses) && customer.savedAddresses.length > 0) {
      return customer.savedAddresses;
    }
    if (customer.address) {
      return [
        {
          id: 'addr_default',
          label: 'العنوان الافتراضي',
          governorate: customer.governorate || '',
          district: customer.district || '',
          village: customer.village || '',
          address: customer.address,
          zoneId: customer.zoneId || '',
          isDefault: true,
        },
      ];
    }
    return [];
  }, [customer.address, customer.district, customer.governorate, customer.savedAddresses, customer.village, customer.zoneId]);

  const authHeaders = useCallback(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }),
    [token]
  );

  const loadAccountData = useCallback(async () => {
    if (!token) {
      onReauthRequired();
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/v1/public/store/account/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        customer?: DashboardCustomer;
        orders?: StoreOrder[];
        message?: string;
      } | null;
      if (res.status === 401) {
        onReauthRequired();
        return;
      }
      if (res.ok && json?.success) {
        if (json.customer) {
          onCustomerUpdate(json.customer);
        }
        if (Array.isArray(json.orders)) {
          setOrders(json.orders);
          setSelectedTrackOrder((prev) => {
            if (prev) {
              return json.orders!.find((o) => o.id === prev.id) || json.orders![0] || null;
            }
            return json.orders!.find((o) => o.status !== 'completed' && o.status !== 'cancelled') || json.orders![0] || null;
          });
        }
      }
    } catch {
      showToast('تعذر تحديث بيانات الحساب حالياً', 'error');
    } finally {
      setLoading(false);
    }
  }, [onCustomerUpdate, onReauthRequired, showToast, token]);

  useEffect(() => {
    if (open) {
      loadAccountData();
    }
  }, [open, loadAccountData]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (orderFilter === 'active') return o.status !== 'completed' && o.status !== 'cancelled';
      if (orderFilter === 'completed') return o.status === 'completed';
      if (orderFilter === 'cancelled') return o.status === 'cancelled';
      return true;
    });
  }, [orderFilter, orders]);

  const stats = useMemo(() => {
    const activeCount = orders.filter((o) => o.status !== 'completed' && o.status !== 'cancelled').length;
    const totalSpent = orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + Number(o.netTotal || 0), 0);
    return {
      totalOrders: orders.length,
      activeCount,
      totalSpent,
      addressCount: savedAddresses.length,
    };
  }, [orders, savedAddresses.length]);

  const zoneNameById = (zId?: string) =>
    zId ? branchZones.find((z) => z.id === zId)?.name || '' : '';

  const saveAddressesToServer = async (nextList: StoreCustomerAddress[], toastMsg: string) => {
    setAddrSaving(true);
    try {
      const res = await fetch('/api/v1/public/store/account/addresses', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ addresses: nextList }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        customer?: DashboardCustomer;
        message?: string;
      } | null;
      if (res.status === 401) {
        onReauthRequired();
        return false;
      }
      if (!res.ok || !json?.success || !json.customer) {
        showToast(json?.message || 'تعذر حفظ العناوين', 'error');
        return false;
      }
      onCustomerUpdate(json.customer);
      showToast(toastMsg);
      return true;
    } catch {
      showToast('حدث خطأ في الاتصال', 'error');
      return false;
    } finally {
      setAddrSaving(false);
    }
  };

  const handleOpenNewAddress = () => {
    setEditingAddrId(null);
    setAddrLabel('المنزل');
    setAddrText('');
    const defZone = branchZones[0];
    setAddrGeo({
      governorate: defZone?.governorate || '',
      district: defZone?.district || '',
      village: defZone?.village || defZone?.name || '',
      deliveryZoneId: defZone?.id || '',
    });
    setAddrNotes('');
    setAddrIsDefault(savedAddresses.length === 0);
    setShowAddrForm(true);
  };

  const handleEditAddress = (addr: StoreCustomerAddress) => {
    setEditingAddrId(addr.id);
    setAddrLabel(addr.label);
    setAddrText(addr.address);
    const resolved = resolveEntityGeo(addr, branchZones);
    setAddrGeo({
      governorate: resolved.governorate,
      district: resolved.district,
      village: resolved.village,
      deliveryZoneId: resolved.deliveryZoneId,
    });
    setAddrNotes(addr.notes || '');
    setAddrIsDefault(Boolean(addr.isDefault));
    setShowAddrForm(true);
  };

  const handleSubmitAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addrText.trim().length < 3) {
      showToast('يرجى إدخال تفاصيل العنوان كاملة', 'error');
      return;
    }
    const newItem: StoreCustomerAddress = {
      id: editingAddrId || `addr_${Date.now().toString(36)}`,
      label: addrLabel.trim() || 'عنوان',
      governorate: addrGeo.governorate || '',
      district: addrGeo.district || '',
      village: addrGeo.village || '',
      address: addrText.trim(),
      zoneId: addrGeo.deliveryZoneId || '',
      notes: addrNotes.trim(),
      isDefault: addrIsDefault,
    };
    let next = editingAddrId
      ? savedAddresses.map((a) => (a.id === editingAddrId ? newItem : a))
      : [...savedAddresses, newItem];
    if (newItem.isDefault) {
      next = next.map((a) => ({ ...a, isDefault: a.id === newItem.id }));
    }
    const ok = await saveAddressesToServer(
      next,
      editingAddrId ? 'تم تحديث العنوان بنجاح' : 'تمت إضافة العنوان بنجاح'
    );
    if (ok) {
      setShowAddrForm(false);
      setEditingAddrId(null);
    }
  };

  const handleSetDefaultAddress = async (id: string) => {
    const next = savedAddresses.map((a) => ({ ...a, isDefault: a.id === id }));
    await saveAddressesToServer(next, 'تم تعيين العنوان الافتراضي');
  };

  const handleDeleteAddress = async (id: string) => {
    const next = savedAddresses.filter((a) => a.id !== id);
    await saveAddressesToServer(next, 'تم حذف العنوان');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profName.trim().length < 2) {
      showToast('يرجى إدخال اسم صحيح', 'error');
      return;
    }
    setProfSaving(true);
    try {
      const res = await fetch('/api/v1/public/store/account/profile', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ name: profName.trim(), email: profEmail.trim() }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        customer?: DashboardCustomer;
        message?: string;
      } | null;
      if (res.status === 401) {
        onReauthRequired();
        return;
      }
      if (!res.ok || !json?.success || !json.customer) {
        showToast(json?.message || 'تعذر تحديث البيانات', 'error');
        return;
      }
      onCustomerUpdate(json.customer);
      showToast('تم حفظ بياناتك الشخصية بنجاح');
    } catch {
      showToast('حدث خطأ في الاتصال', 'error');
    } finally {
      setProfSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError('');
    setPassSuccess('');
    if (newPass.length < 4) {
      setPassError('كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل.');
      return;
    }
    if (newPass !== confirmPass) {
      setPassError('كلمتا المرور غير متطابقتين.');
      return;
    }
    setPassSaving(true);
    try {
      const res = await fetch('/api/v1/public/store/account/change-password', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ currentPassword: curPass, newPassword: newPass }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        token?: string;
        message?: string;
      } | null;
      if (res.status === 401 && !json?.message?.includes('الحالية')) {
        onReauthRequired();
        return;
      }
      if (!res.ok || !json?.success) {
        setPassError(json?.message || 'تعذر تغيير كلمة المرور.');
        return;
      }
      if (json.token) {
        onCustomerUpdate(customer, json.token);
      }
      setCurPass('');
      setNewPass('');
      setConfirmPass('');
      setPassSuccess('تم تغيير كلمة المرور بنجاح وحماية حسابك.');
      showToast('تم تغيير كلمة المرور بنجاح');
    } catch {
      setPassError('تعذر الاتصال بالخادم.');
    } finally {
      setPassSaving(false);
    }
  };

  const handleManualTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualTrackError('');
    if (!manualTrackNum.trim()) return;
    const localMatch = orders.find(
      (o) => o.orderNumber.toUpperCase() === manualTrackNum.trim().toUpperCase()
    );
    if (localMatch) {
      setSelectedTrackOrder(localMatch);
      return;
    }
    setManualTrackLoading(true);
    try {
      const qs = `?orderNumber=${encodeURIComponent(manualTrackNum.trim())}&phone=${encodeURIComponent(customer.phone)}`;
      const res = await fetch(`/api/v1/public/store/orders/track${qs}`);
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        order?: StoreOrder;
        message?: string;
      } | null;
      if (!res.ok || !json?.success || !json.order) {
        setManualTrackError(json?.message || 'لم يتم العثور على طلب بهذا الرقم.');
      } else {
        setSelectedTrackOrder(json.order);
      }
    } catch {
      setManualTrackError('تعذر الاتصال بالخادم.');
    } finally {
      setManualTrackLoading(false);
    }
  };

  const waDigits = sanitizeWhatsAppDigits(settings?.whatsappNumber || '');

  if (!open) return null;

  const TABS: { id: DashboardTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'orders', label: 'طلباتي', icon: Package },
    { id: 'track', label: 'تتبع الطلب', icon: Truck },
    { id: 'addresses', label: 'عناويني', icon: MapPin },
    { id: 'profile', label: 'حسابي', icon: User },
    { id: 'password', label: 'الأمان', icon: Lock },
  ];

  const initials = (customer.name || 'م').trim().slice(0, 2);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-full sm:max-w-4xl h-[92vh] sm:h-[85vh] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-teal-700 text-white font-bold text-sm flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">{customer.name}</h2>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate" dir="ltr">
                {customer.phone}
                {customer.email ? ` · ${customer.email}` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadAccountData}
              disabled={loading}
              aria-label="تحديث"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                onLogout();
                onClose();
              }}
              className="px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">خروج</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 min-w-max sm:min-w-0">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex-1 px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.label}</span>
                  {t.id === 'orders' && orders.length > 0 && (
                    <span className="text-[11px] opacity-70 tabular-nums">({orders.length})</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 text-xs">
          {/* Summary Metrics Strip */}
          {tab === 'orders' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="text-slate-500 dark:text-slate-400">إجمالي الطلبات</div>
                <div className="text-lg font-bold tabular-nums mt-1">{stats.totalOrders}</div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="text-slate-500 dark:text-slate-400">طلبات قيد التنفيذ</div>
                <div className="text-lg font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                  {stats.activeCount}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="text-slate-500 dark:text-slate-400">إجمالي المشتريات</div>
                <div className="text-lg font-bold tabular-nums mt-1">{formatPrice(stats.totalSpent)}</div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="text-slate-500 dark:text-slate-400">العناوين المحفوظة</div>
                <div className="text-lg font-bold tabular-nums mt-1">{stats.addressCount}</div>
              </div>
            </div>
          )}

          {/* TAB 1: ORDERS HISTORY */}
          {tab === 'orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  {(
                    [
                      { id: 'all', label: 'الكل' },
                      { id: 'active', label: 'نشطة' },
                      { id: 'completed', label: 'مكتملة' },
                      { id: 'cancelled', label: 'ملغاة' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setOrderFilter(f.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                        orderFilter === f.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {loading && orders.length === 0 ? (
                <div className="py-12 text-center text-slate-400">جارٍ تحميل طلباتك...</div>
              ) : filteredOrders.length === 0 ? (
                <div className="py-12 text-center space-y-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  <ShoppingBag className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="text-slate-500 font-semibold">لا توجد طلبات في هذا القسم بعد.</p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl bg-teal-700 text-white font-bold hover:bg-teal-800 transition"
                  >
                    تصفح المنتجات
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredOrders.map((order) => {
                    const expanded = expandedOrderId === order.id;
                    return (
                      <div
                        key={order.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                      >
                        <div className="p-4 flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                                {order.orderNumber}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className={`font-bold ${STATUS_TEXT_CLASS[order.status]}`}>
                                {STATUS_LABELS[order.status]}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                              <span className="tabular-nums">{formatDateTimeEn(order.createdAt)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{order.branchName}</span>
                              <span aria-hidden="true">·</span>
                              <span>{order.fulfillmentType === 'delivery' ? 'توصيل للمنزل' : 'استلام من الفرع'}</span>
                              <span aria-hidden="true">·</span>
                              <span>{order.paymentMethodLabel}</span>
                            </div>
                          </div>

                          <div className="text-left shrink-0">
                            <div className="text-sm font-bold tabular-nums text-teal-700 dark:text-teal-400">
                              {formatPrice(order.netTotal)}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {order.items.length} أصناف
                            </div>
                          </div>
                        </div>

                        {expanded && (
                          <div className="px-4 pb-3 border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2 bg-slate-50/50 dark:bg-slate-950/30">
                            <div className="space-y-1.5">
                              {order.items.map((item, idx) => (
                                <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                                  <span className="min-w-0 truncate">
                                    <span className="font-mono font-semibold tabular-nums">{item.qty}×</span>{' '}
                                    <strong>{item.name}</strong>
                                    {item.variantName ? (
                                      <span className="text-slate-500 dark:text-slate-400"> ({item.variantName})</span>
                                    ) : null}
                                  </span>
                                  <span className="font-semibold tabular-nums shrink-0">
                                    {formatPrice(item.lineTotal)}
                                  </span>
                                </div>
                              ))}
                            </div>
                            <div className="border-t border-slate-200 dark:border-slate-800 pt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                              {order.address && <span>العنوان: {order.address}</span>}
                              {order.deliveryFee > 0 && (
                                <span className="tabular-nums">التوصيل: {formatPrice(order.deliveryFee)}</span>
                              )}
                              {order.couponDiscount + order.offerDiscount + order.cartDiscount > 0 && (
                                <span className="tabular-nums text-emerald-700 dark:text-emerald-400">
                                  إجمالي الخصم: {formatPrice(order.couponDiscount + order.offerDiscount + order.cartDiscount)}
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900">
                          <button
                            type="button"
                            onClick={() => setExpandedOrderId(expanded ? null : order.id)}
                            className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400"
                          >
                            {expanded ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}
                          </button>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTrackOrder(order);
                                setTab('track');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                            >
                              <Truck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                              <span>تتبع</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onReorder(order);
                                onClose();
                              }}
                              className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>إعادة الطلب</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: ORDER TRACKING */}
          {tab === 'track' && (
            <div className="space-y-5">
              <form onSubmit={handleManualTrack} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={manualTrackNum}
                  onChange={(e) => setManualTrackNum(e.target.value)}
                  placeholder="أدخل رقم الطلب للتتبع (مثال: ONL-1001)"
                  className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={manualTrackLoading}
                  className="px-4 h-10 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs shrink-0"
                >
                  {manualTrackLoading ? 'جارٍ البحث...' : 'بحث'}
                </button>
              </form>
              {manualTrackError && (
                <p className="text-xs font-semibold text-rose-600">{manualTrackError}</p>
              )}

              {orders.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {orders.slice(0, 8).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setSelectedTrackOrder(o)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold whitespace-nowrap shrink-0 transition ${
                        selectedTrackOrder?.id === o.id
                          ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {o.orderNumber}
                    </button>
                  ))}
                </div>
              )}

              {!selectedTrackOrder ? (
                <div className="py-12 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-slate-500">
                  اختر طلباً من القائمة أو ابحث برقم الطلب لعرض حالة التوصيل.
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-5 bg-white dark:bg-slate-900">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-500">رقم الطلب</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                        {selectedTrackOrder.orderNumber}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                        {formatDateTimeEn(selectedTrackOrder.createdAt)} · {selectedTrackOrder.branchName}
                      </div>
                    </div>
                    <div className="text-left">
                      <div className={`text-sm font-bold ${STATUS_TEXT_CLASS[selectedTrackOrder.status]}`}>
                        {STATUS_LABELS[selectedTrackOrder.status]}
                      </div>
                      <div className="text-sm font-bold tabular-nums mt-0.5">
                        {formatPrice(selectedTrackOrder.netTotal)}
                      </div>
                    </div>
                  </div>

                  {/* Stepper Timeline */}
                  {selectedTrackOrder.status === 'cancelled' ? (
                    <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-3.5 text-rose-700 dark:text-rose-300 font-semibold">
                      تم إلغاء هذا الطلب. للاستفسار يمكنك التواصل مع المتجر.
                    </div>
                  ) : (
                    <div className="grid grid-cols-5 gap-2 text-center">
                      {TRACK_STEPS.map((step, i) => {
                        const currentIdx = TRACK_STEPS.indexOf(selectedTrackOrder.status);
                        const done = i <= currentIdx;
                        const active = i === currentIdx;
                        return (
                          <div key={step} className="space-y-2">
                            <div className="flex items-center justify-center">
                              <div
                                className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold ${
                                  done
                                    ? 'bg-teal-700 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                                } ${active ? 'ring-4 ring-teal-500/20' : ''}`}
                              >
                                {done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
                              </div>
                            </div>
                            <div className={`h-1.5 rounded-full ${done ? 'bg-teal-600' : 'bg-slate-200 dark:bg-slate-800'}`} />
                            <div
                              className={`text-[11px] leading-tight ${
                                done ? 'font-bold text-teal-700 dark:text-teal-400' : 'text-slate-400'
                              }`}
                            >
                              {STATUS_LABELS[step]}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <div className="space-y-1">
                      <span className="text-slate-500">طريقة الاستلام</span>
                      <div className="font-semibold">
                        {selectedTrackOrder.fulfillmentType === 'delivery' ? 'توصيل للمنزل' : 'استلام من الفرع'}
                      </div>
                    </div>
                    {selectedTrackOrder.driverName && (
                      <div className="space-y-1">
                        <span className="text-slate-500">مندوب التوصيل</span>
                        <div className="font-semibold">{selectedTrackOrder.driverName}</div>
                      </div>
                    )}
                    {selectedTrackOrder.address && (
                      <div className="space-y-1 sm:col-span-2">
                        <span className="text-slate-500">عنوان التوصيل</span>
                        <div className="font-semibold">
                          {selectedTrackOrder.zoneName ? `${selectedTrackOrder.zoneName} — ` : ''}
                          {selectedTrackOrder.address}
                        </div>
                      </div>
                    )}
                  </div>

                  {waDigits && (
                    <a
                      href={`https://wa.me/${waDigits}?text=${encodeURIComponent(
                        `مرحباً ${companyName}، أود الاستفسار عن الطلب رقم ${selectedTrackOrder.orderNumber}`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center justify-center gap-2 transition"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>متابعة الطلب عبر واتساب</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: SAVED ADDRESSES */}
          {tab === 'addresses' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold">العناوين المحفوظة</h3>
                {!showAddrForm && (
                  <button
                    type="button"
                    onClick={handleOpenNewAddress}
                    className="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة عنوان جديد</span>
                  </button>
                )}
              </div>

              {showAddrForm && (
                <form
                  onSubmit={handleSubmitAddress}
                  className="rounded-2xl border border-teal-200 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/20 p-4 space-y-3"
                >
                  <div className="space-y-3">
                    <div>
                      <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                        تسمية العنوان
                      </label>
                      <select
                        value={addrLabel}
                        onChange={(e) => setAddrLabel(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="المنزل">المنزل</option>
                        <option value="العمل">العمل</option>
                        <option value="منزل العائلة">منزل العائلة</option>
                        <option value="عنوان آخر">عنوان آخر</option>
                      </select>
                    </div>
                    {branchZones.length > 0 && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3 space-y-2">
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          المنطقة الجغرافية (المحافظة ← المركز/المدينة ← القرية/المنطقة)
                        </div>
                        <CascadingGeoPicker
                          zones={branchZones}
                          activeOnly
                          compact
                          showFeeInVillage
                          formatPrice={formatPrice}
                          value={addrGeo}
                          onChange={setAddrGeo}
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      العنوان بالتفصيل
                    </label>
                    <input
                      type="text"
                      required
                      value={addrText}
                      onChange={(e) => setAddrText(e.target.value)}
                      placeholder="القطعة، الشارع، المنزل / العمارة، الشقة..."
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      ملاحظات للمندوب (اختياري)
                    </label>
                    <input
                      type="text"
                      value={addrNotes}
                      onChange={(e) => setAddrNotes(e.target.value)}
                      placeholder="مثال: بجانب المسجد / رن الجرس مرتين"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={addrIsDefault}
                      onChange={(e) => setAddrIsDefault(e.target.checked)}
                      className="w-4 h-4 accent-teal-700"
                    />
                    <span>تعيين كعنوان افتراضي للتوصيل</span>
                  </label>
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddrForm(false);
                        setEditingAddrId(null);
                      }}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      disabled={addrSaving}
                      className="px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold disabled:opacity-50"
                    >
                      {addrSaving ? 'جارٍ الحفظ...' : 'حفظ العنوان'}
                    </button>
                  </div>
                </form>
              )}

              {savedAddresses.length === 0 && !showAddrForm ? (
                <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-slate-500 space-y-2">
                  <Home className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
                  <p>لا توجد عناوين محفوظة بعد. أضف عنوانك لتسريع إتمام الطلب.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {savedAddresses.map((addr) => {
                    const resolved = resolveEntityGeo(addr, branchZones);
                    const zonePath = formatGeoPath(resolved) || zoneNameById(addr.zoneId);
                    return (
                      <div
                        key={addr.id}
                        className={`rounded-2xl border p-4 space-y-2.5 flex flex-col justify-between ${
                          addr.isDefault
                            ? 'border-teal-600 bg-teal-50/30 dark:bg-teal-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-sm inline-flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                              <span>{addr.label}</span>
                            </span>
                            {addr.isDefault && (
                              <span className="text-[11px] font-bold text-teal-700 dark:text-teal-400 inline-flex items-center gap-1">
                                <Star className="w-3 h-3 fill-current" />
                                افتراضي
                              </span>
                            )}
                          </div>
                          {zonePath && (
                            <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">{zonePath}</div>
                          )}
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            {addr.address}
                          </p>
                          {addr.notes && (
                            <p className="text-[11px] text-slate-500">{addr.notes}</p>
                          )}
                        </div>
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onUseAddressInCheckout(addr);
                              onClose();
                              showToast(`تم اختيار "${addr.label}" للتوصيل`);
                            }}
                            className="text-teal-700 dark:text-teal-400 font-bold hover:underline"
                          >
                            استخدام للطلب
                          </button>
                          <div className="flex items-center gap-2">
                            {!addr.isDefault && (
                              <button
                                type="button"
                                disabled={addrSaving}
                                onClick={() => handleSetDefaultAddress(addr.id)}
                                className="text-slate-500 hover:text-teal-700 font-semibold"
                              >
                                تعيين افتراضي
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleEditAddress(addr)}
                              aria-label="تعديل العنوان"
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={addrSaving}
                              onClick={() => handleDeleteAddress(addr.id)}
                              aria-label="حذف العنوان"
                              className="p-1 text-slate-500 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: PROFILE */}
          {tab === 'profile' && (
            <div className="max-w-lg space-y-5">
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <label className="block font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
                    الاسم الكامل
                  </label>
                  <input
                    type="text"
                    required
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
                    رقم الهاتف المسجّل
                  </label>
                  <input
                    type="text"
                    disabled
                    dir="ltr"
                    value={customer.phone}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/70 text-slate-500 font-mono text-right"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
                    البريد الإلكتروني
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={profEmail}
                    onChange={(e) => setProfEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-right"
                  />
                </div>
                <button
                  type="submit"
                  disabled={profSaving}
                  className="px-5 h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold disabled:opacity-50"
                >
                  {profSaving ? 'جارٍ الحفظ...' : 'حفظ التغييرات'}
                </button>
              </form>

              {(settings?.contactPhone || waDigits) && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="font-bold text-slate-700 dark:text-slate-300">الدعم وخدمة العملاء</div>
                  <div className="flex flex-wrap gap-2">
                    {waDigits && (
                      <a
                        href={`https://wa.me/${waDigits}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>واتساب</span>
                      </a>
                    )}
                    {settings?.contactPhone && (
                      <a
                        href={`tel:${settings.contactPhone}`}
                        className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5"
                      >
                        <Phone className="w-4 h-4 text-teal-700" />
                        <span className="font-mono tabular-nums" dir="ltr">{settings.contactPhone}</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: CHANGE PASSWORD */}
          {tab === 'password' && (
            <div className="max-w-lg space-y-4">
              <form onSubmit={handleChangePassword} className="space-y-4">
                <div>
                  <label className="block font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
                    كلمة المرور الحالية
                  </label>
                  <div className="relative">
                    <input
                      type={showCurPass ? 'text' : 'password'}
                      required
                      value={curPass}
                      onChange={(e) => setCurPass(e.target.value)}
                      className="w-full h-11 px-3.5 pl-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurPass((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showCurPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
                    كلمة المرور الجديدة
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPass ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={newPass}
                      onChange={(e) => setNewPass(e.target.value)}
                      className="w-full h-11 px-3.5 pl-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPass((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
                    تأكيد كلمة المرور الجديدة
                  </label>
                  <input
                    type={showNewPass ? 'text' : 'password'}
                    required
                    minLength={4}
                    value={confirmPass}
                    onChange={(e) => setConfirmPass(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                {passError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-rose-700 dark:text-rose-300 font-semibold">
                    {passError}
                  </div>
                )}
                {passSuccess && (
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-2 w-full">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>{passSuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={passSaving}
                  className="px-5 h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold disabled:opacity-50"
                >
                  {passSaving ? 'جارٍ التحديث...' : 'تغيير كلمة المرور'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
