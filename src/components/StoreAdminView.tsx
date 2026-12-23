import React, { useMemo, useState } from 'react';
import {
  BadgePercent,
  BarChart3,
  Check,
  Columns3,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Gift,
  Image as ImageIcon,
  MapPin,
  Pencil,
  Plus,
  Power,
  Printer,
  RotateCcw,
  Settings,
  ShoppingBag,
  Square,
  Store,
  Ticket,
  Trash2,
  Truck,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { exportStyledExcelFromLegacyCsv } from '../utils/excelExport';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import {
  StoreComboItem,
  StoreCoupon,
  StoreDeliveryZone,
  StoreDriver,
  StoreOffer,
  StoreOrder,
  StoreOrderStatus,
  StoreSlide,
} from '../types/pos';
import {
  DEFAULT_STORE_SOCIAL_LINKS,
  getComboOriginalTotal,
  isValidAudioDataUrl,
  playNewOrderSound,
  stopPreviewOrderSound,
  STORE_ORDER_STATUS_LABELS,
  STORE_PAYMENT_STATUS_LABELS,
} from '../utils/storeHelpers';
import { printDocument } from '../utils/print';
import { FulfillmentBoardPanel } from './store/FulfillmentBoardPanel';

type StoreAdminTab =
  | 'orders'
  | 'fulfillment'
  | 'offers'
  | 'slides'
  | 'delivery'
  | 'coupons'
  | 'reports'
  | 'settings';

const SLIDE_PRESETS = [
  { label: 'صورة منتجات طازجة', url: '/store/hero-fresh.jpg' },
  { label: 'صورة عروض وكومبو', url: '/store/hero-combo.jpg' },
  { label: 'صورة توصيل سريع', url: '/store/hero-delivery.jpg' },
  { label: 'صورة باقة كومبو', url: '/store/combo-card.jpg' },
];

export const StoreAdminView: React.FC = () => {
  const {
    activeSubTab,
    currentTenant,
    branches,
    categories,
    products,
    paymentMethods,
    formatMoney,
    can,
    notifyToast,
    storeSettings,
    storeSlides,
    storeOffers,
    storeCoupons,
    storeDeliveryZones,
    storeDrivers,
    storeOrders,
    storeCustomers,
    updateStoreSettings,
    upsertStoreSlide,
    deleteStoreSlide,
    upsertStoreOffer,
    deleteStoreOffer,
    upsertStoreCoupon,
    deleteStoreCoupon,
    upsertStoreDeliveryZone,
    deleteStoreDeliveryZone,
    upsertStoreDriver,
    deleteStoreDriver,
    updateStoreOrderStatus,
    shifts,
    acceptAndCompleteOnlineOrder,
    markOnlineOrderPaid,
    currentBranch,
    currentUser,
    isSuperAdmin,
    navigateTo,
  } = usePos();

  const resolvedActiveTab = ((): StoreAdminTab => {
    const valid: StoreAdminTab[] = ['orders', 'fulfillment', 'offers', 'slides', 'delivery', 'coupons', 'reports', 'settings'];
    if (activeSubTab && valid.includes(activeSubTab as StoreAdminTab)) return activeSubTab as StoreAdminTab;
    return 'orders';
  })();
  const tab: StoreAdminTab = resolvedActiveTab;

  const storeUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/store';
    return `${window.location.origin}/store`;
  }, []);

  const copyStoreUrl = async () => {
    try {
      await navigator.clipboard.writeText(storeUrl);
      notifyToast('success', 'تم نسخ رابط المتجر الإلكتروني');
    } catch {
      notifyToast('info', storeUrl);
    }
  };

  // ==================== ORDERS STATE ====================
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [orderBranchFilter, setOrderBranchFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<StoreOrder | null>(null);

  const filteredOrders = useMemo(() => {
    return storeOrders
      .filter((o) => orderStatusFilter === 'all' || o.status === orderStatusFilter)
      .filter((o) => orderBranchFilter === 'all' || o.branchId === orderBranchFilter)
      .filter((o) => {
        if (!orderSearch.trim()) return true;
        const q = orderSearch.trim().toLowerCase();
        return (
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.includes(q)
        );
      })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }, [storeOrders, orderStatusFilter, orderBranchFilter, orderSearch]);

  const orderKpis = useMemo(() => {
    const newCount = storeOrders.filter((o) => o.status === 'new').length;
    const activeCount = storeOrders.filter((o) => ['accepted', 'preparing', 'out_for_delivery'].includes(o.status)).length;
    const completed = storeOrders.filter((o) => o.status === 'completed');
    const revenue = completed
      .filter((o) => o.paymentStatus === 'paid')
      .reduce((s, o) => s + Number(o.netTotal || 0), 0);
    return { total: storeOrders.length, newCount, activeCount, completedCount: completed.length, revenue };
  }, [storeOrders]);

  const openShiftForCurrentUser = useMemo(
    () =>
      shifts.find(
        (s) => s.status === 'open' && s.branchId === currentBranch.id && s.userId === currentUser.id
      ) || shifts.find((s) => s.status === 'open' && s.branchId === currentBranch.id),
    [shifts, currentBranch.id, currentUser.id]
  );

  // ==================== OFFERS / COMBOS STATE ====================
  const [offerFormOpen, setOfferFormOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<StoreOffer | null>(null);
  const [offerType, setOfferType] = useState<'discount' | 'combo'>('discount');
  const [offerTitle, setOfferTitle] = useState('');
  const [offerDesc, setOfferDesc] = useState('');
  const [offerImg, setOfferImg] = useState('/store/combo-card.jpg');
  const [offerDiscType, setOfferDiscType] = useState<'percent' | 'fixed'>('percent');
  const [offerDiscVal, setOfferDiscVal] = useState('15');
  const [offerProductIds, setOfferProductIds] = useState<string[]>([]);
  const [offerCategoryId, setOfferCategoryId] = useState('');
  const [offerComboItems, setOfferComboItems] = useState<StoreComboItem[]>([]);
  const [offerComboPrice, setOfferComboPrice] = useState('');
  const [offerBranchIds, setOfferBranchIds] = useState<string[]>(['all']);
  const [offerStartsAt, setOfferStartsAt] = useState('');
  const [offerEndsAt, setOfferEndsAt] = useState('');
  const [offerShowInStore, setOfferShowInStore] = useState(true);
  const [offerShowInPos, setOfferShowInPos] = useState(true);
  const [offerActive, setOfferActive] = useState(true);
  const [comboPickProductId, setComboPickProductId] = useState('');

  const openNewOffer = (type: 'discount' | 'combo') => {
    setEditingOffer(null);
    setOfferType(type);
    setOfferTitle('');
    setOfferDesc('');
    setOfferImg(type === 'combo' ? '/store/combo-card.jpg' : '/store/hero-combo.jpg');
    setOfferDiscType('percent');
    setOfferDiscVal('15');
    setOfferProductIds([]);
    setOfferCategoryId('');
    setOfferComboItems([]);
    setOfferComboPrice('');
    setOfferBranchIds(['all']);
    setOfferStartsAt('');
    setOfferEndsAt('');
    setOfferShowInStore(true);
    setOfferShowInPos(true);
    setOfferActive(true);
    setOfferFormOpen(true);
  };

  const openEditOffer = (o: StoreOffer) => {
    setEditingOffer(o);
    setOfferType(o.type);
    setOfferTitle(o.title);
    setOfferDesc(o.description || '');
    setOfferImg(o.imageUrl || '/store/combo-card.jpg');
    setOfferDiscType(o.discountType || 'percent');
    setOfferDiscVal(String(o.discountValue ?? 0));
    setOfferProductIds(o.productIds || []);
    setOfferCategoryId(o.categoryId || '');
    setOfferComboItems(o.comboItems || []);
    setOfferComboPrice(String(o.comboPrice ?? ''));
    setOfferBranchIds(o.branchIds?.length ? o.branchIds : ['all']);
    setOfferStartsAt(o.startsAt || '');
    setOfferEndsAt(o.endsAt || '');
    setOfferShowInStore(o.showInStore !== false);
    setOfferShowInPos(o.showInPos !== false);
    setOfferActive(o.active !== false);
    setOfferFormOpen(true);
  };

  const addComboItemFromPicker = () => {
    const prod = products.find((p) => p.id === comboPickProductId);
    const v = prod?.variants[0];
    if (!prod || !v) return;
    setOfferComboItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id && i.variantId === v.id);
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, qty: it.qty + 1 } : it));
      }
      return [
        ...prev,
        {
          productId: prod.id,
          variantId: v.id,
          productName: prod.name,
          variantName: v.name,
          qty: 1,
          unitPrice: Number(v.price || 0),
        },
      ];
    });
    setComboPickProductId('');
  };

  const saveOffer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerTitle.trim()) {
      notifyToast('error', 'يرجى إدخال عنوان العرض.');
      return;
    }
    if (offerType === 'combo' && offerComboItems.length === 0) {
      notifyToast('error', 'يرجى إضافة منتج واحد على الأقل داخل باقة الكومبو.');
      return;
    }
    const payload: StoreOffer = {
      id: editingOffer?.id || `off_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      type: offerType,
      title: offerTitle.trim(),
      description: offerDesc.trim(),
      imageUrl: offerImg.trim() || undefined,
      discountType: offerType === 'discount' ? offerDiscType : undefined,
      discountValue: offerType === 'discount' ? Math.max(0, Number(offerDiscVal || 0)) : undefined,
      productIds: offerType === 'discount' ? offerProductIds : undefined,
      categoryId: offerType === 'discount' && offerCategoryId ? offerCategoryId : undefined,
      comboItems: offerType === 'combo' ? offerComboItems : undefined,
      comboPrice: offerType === 'combo' ? Math.max(0, Number(offerComboPrice || 0)) : undefined,
      branchIds: offerBranchIds.length > 0 ? offerBranchIds : ['all'],
      startsAt: offerStartsAt || undefined,
      endsAt: offerEndsAt || undefined,
      showInStore: offerShowInStore,
      showInPos: offerShowInPos,
      active: offerActive,
      createdAt: editingOffer?.createdAt || new Date().toISOString(),
    };
    upsertStoreOffer(payload);
    setOfferFormOpen(false);
    notifyToast('success', 'تم حفظ العرض بنجاح وسيظهر في المتجر ونقطة البيع حسب الإعداد.');
  };

  // ==================== SLIDES STATE ====================
  const [slideTitle, setSlideTitle] = useState('');
  const [slideSub, setSlideSub] = useState('');
  const [slideCta, setSlideCta] = useState('تصفح الآن');
  const [slideTarget, setSlideTarget] = useState<StoreSlide['ctaTarget']>('catalog');
  const [slideImg, setSlideImg] = useState('/store/hero-fresh.jpg');
  const [editingSlideId, setEditingSlideId] = useState<string | null>(null);

  const saveSlide = (e: React.FormEvent) => {
    e.preventDefault();
    if (!slideTitle.trim()) return;
    upsertStoreSlide({
      id: editingSlideId || `slide_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      title: slideTitle.trim(),
      subtitle: slideSub.trim(),
      ctaLabel: slideCta.trim() || 'تسوق الآن',
      ctaTarget: slideTarget,
      imageUrl: slideImg.trim() || '/store/hero-fresh.jpg',
      active: true,
      sortOrder: editingSlideId
        ? storeSlides.find((s) => s.id === editingSlideId)?.sortOrder || 1
        : storeSlides.length + 1,
    });
    setSlideTitle('');
    setSlideSub('');
    setEditingSlideId(null);
    notifyToast('success', 'تم حفظ الشريحة بنجاح');
  };

  // ==================== ZONES & DRIVERS STATE ====================
  const scopedDeliveryBranches = useMemo(
    () => (isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)),
    [branches, currentBranch.id, isSuperAdmin]
  );
  const scopedDeliveryZones = useMemo(
    () =>
      isSuperAdmin
        ? storeDeliveryZones
        : storeDeliveryZones.filter((z) => z.branchId === currentBranch.id),
    [currentBranch.id, isSuperAdmin, storeDeliveryZones]
  );

  const [zoneBranchId, setZoneBranchId] = useState(currentBranch.id || branches[0]?.id || '');
  const [zoneGov, setZoneGov] = useState('');
  const [zoneDist, setZoneDist] = useState('');
  const [zoneName, setZoneName] = useState('');
  const [zoneFee, setZoneFee] = useState('1');
  const [zoneMins, setZoneMins] = useState('45');

  const [driverBranchId, setDriverBranchId] = useState(currentBranch.id || branches[0]?.id || '');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [driverVehicle, setDriverVehicle] = useState('');

  const addZone = (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveBranch = isSuperAdmin ? zoneBranchId : currentBranch.id;
    if (!zoneName.trim() || !effectiveBranch) return;
    const z: StoreDeliveryZone = {
      id: `zone_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: effectiveBranch,
      governorate: zoneGov.trim() || undefined,
      district: zoneDist.trim() || undefined,
      village: zoneName.trim(),
      name: zoneName.trim(),
      fee: Math.max(0, Number(zoneFee || 0)),
      estimatedMinutes: Math.max(5, Number(zoneMins || 45)),
      accountId: 'coa_320104_del',
      accountCode: '320104',
      accountName: 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
      active: true,
      updatedAt: new Date().toISOString(),
    };
    upsertStoreDeliveryZone(z);
    setZoneName('');
    notifyToast('success', 'تمت إضافة منطقة التوصيل وربطها محاسبياً (320104)');
  };

  const addDriver = (e: React.FormEvent) => {
    e.preventDefault();
    if (!driverName.trim() || !driverPhone.trim() || !driverBranchId) return;
    const d: StoreDriver = {
      id: `drv_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: driverBranchId,
      name: driverName.trim(),
      phone: driverPhone.trim(),
      vehicleInfo: driverVehicle.trim() || undefined,
      active: true,
      totalDelivered: 0,
      createdAt: new Date().toISOString(),
    };
    upsertStoreDriver(d);
    setDriverName('');
    setDriverPhone('');
    setDriverVehicle('');
    notifyToast('success', 'تمت إضافة السائق');
  };

  // ==================== COUPONS STATE ====================
  const [editingCouponId, setEditingCouponId] = useState<string | null>(null);
  const [couponCode, setCouponCode] = useState('');
  const [couponTitle, setCouponTitle] = useState('');
  const [couponType, setCouponType] = useState<'percent' | 'fixed'>('percent');
  const [couponVal, setCouponVal] = useState('10');
  const [couponMin, setCouponMin] = useState('0');
  const [couponMaxDiscount, setCouponMaxDiscount] = useState('');
  const [couponMaxUses, setCouponMaxUses] = useState('100');
  const [couponStartsAt, setCouponStartsAt] = useState('');
  const [couponEndsAt, setCouponEndsAt] = useState('');
  const [couponActive, setCouponActive] = useState(true);

  const resetCouponForm = () => {
    setEditingCouponId(null);
    setCouponCode('');
    setCouponTitle('');
    setCouponType('percent');
    setCouponVal('10');
    setCouponMin('0');
    setCouponMaxDiscount('');
    setCouponMaxUses('100');
    setCouponStartsAt('');
    setCouponEndsAt('');
    setCouponActive(true);
  };

  const startEditCoupon = (c: StoreCoupon) => {
    setEditingCouponId(c.id);
    setCouponCode(c.code);
    setCouponTitle(c.title || '');
    setCouponType(c.discountType);
    setCouponVal(String(c.value ?? 0));
    setCouponMin(String(c.minOrderAmount ?? 0));
    setCouponMaxDiscount(c.maxDiscountAmount ? String(c.maxDiscountAmount) : '');
    setCouponMaxUses(c.maxUses ? String(c.maxUses) : '');
    setCouponStartsAt(c.startsAt ? c.startsAt.slice(0, 10) : '');
    setCouponEndsAt(c.endsAt ? c.endsAt.slice(0, 10) : '');
    setCouponActive(Boolean(c.active));
  };

  const saveCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = couponCode.trim().toUpperCase();
    if (!cleanCode) {
      notifyToast('error', 'الرجاء إدخال كود الكوبون.');
      return;
    }
    const valNum = Math.max(0, Number(couponVal || 0));
    if (valNum <= 0) {
      notifyToast('error', 'قيمة الخصم يجب أن تكون أكبر من صفر.');
      return;
    }
    if (couponType === 'percent' && valNum > 100) {
      notifyToast('error', 'نسبة الخصم لا يمكن أن تتجاوز 100%.');
      return;
    }
    if (couponStartsAt && couponEndsAt && couponEndsAt < couponStartsAt) {
      notifyToast('error', 'تاريخ انتهاء الصلاحية يجب أن يكون بعد أو يساوي تاريخ البدء.');
      return;
    }
    const duplicate = storeCoupons.find(
      (x) => x.code.toUpperCase() === cleanCode && x.id !== editingCouponId
    );
    if (duplicate) {
      notifyToast('error', `كود الكوبون "${cleanCode}" مستخدم بالفعل.`);
      return;
    }
    const existing = editingCouponId ? storeCoupons.find((x) => x.id === editingCouponId) : undefined;
    const c: StoreCoupon = {
      id: existing ? existing.id : `cpn_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      code: cleanCode,
      title: couponTitle.trim() || `كوبون ${cleanCode}`,
      discountType: couponType,
      value: valNum,
      minOrderAmount: Math.max(0, Number(couponMin || 0)),
      maxDiscountAmount: Number(couponMaxDiscount) > 0 ? Number(couponMaxDiscount) : undefined,
      maxUses: Number(couponMaxUses) > 0 ? Math.floor(Number(couponMaxUses)) : undefined,
      usedCount: existing ? existing.usedCount : 0,
      startsAt: couponStartsAt || undefined,
      endsAt: couponEndsAt || undefined,
      active: couponActive,
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
    };
    upsertStoreCoupon(c);
    resetCouponForm();
    notifyToast('success', existing ? `تم تعديل الكوبون ${cleanCode} بنجاح` : `تم إنشاء الكوبون ${cleanCode} بنجاح`);
  };

  const getCouponStatusBadge = (c: StoreCoupon) => {
    const now = Date.now();
    if (!c.active) return { label: 'موقوف', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' };
    if (c.maxUses && c.maxUses > 0 && c.usedCount >= c.maxUses) {
      return { label: 'مكتمل الاستخدام', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' };
    }
    if (c.startsAt && new Date(c.startsAt).getTime() > now) {
      return { label: 'مجدول (لم يبدأ)', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' };
    }
    if (c.endsAt && new Date(c.endsAt).getTime() + 86_399_999 < now) {
      return { label: 'منتهي الصلاحية', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300' };
    }
    return { label: 'ساري', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' };
  };

  // ==================== REPORTS ====================
  const reportStats = useMemo(() => {
    const byBranch: Record<string, { name: string; count: number; total: number }> = {};
    const topProducts: Record<string, { name: string; qty: number; revenue: number }> = {};
    const byPayment: Record<string, { count: number; total: number }> = {};

    for (const o of storeOrders) {
      if (!byBranch[o.branchId]) byBranch[o.branchId] = { name: o.branchName, count: 0, total: 0 };
      byBranch[o.branchId].count += 1;
      if (o.status !== 'cancelled') byBranch[o.branchId].total += Number(o.netTotal || 0);

      const pmKey = o.paymentMethodLabel || o.paymentMethod;
      if (!byPayment[pmKey]) byPayment[pmKey] = { count: 0, total: 0 };
      byPayment[pmKey].count += 1;
      if (o.status !== 'cancelled') byPayment[pmKey].total += Number(o.netTotal || 0);

      if (o.status !== 'cancelled') {
        for (const it of o.items || []) {
          const key = it.name;
          if (!topProducts[key]) topProducts[key] = { name: it.name, qty: 0, revenue: 0 };
          topProducts[key].qty += Number(it.qty || 0);
          topProducts[key].revenue += Number(it.lineTotal || 0);
        }
      }
    }

    return {
      byBranch: Object.values(byBranch),
      topProducts: Object.values(topProducts).sort((a, b) => b.revenue - a.revenue).slice(0, 10),
      byPayment: Object.entries(byPayment),
      deliveryFeesTotal: storeOrders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + Number(o.deliveryFee || 0), 0),
      discountsTotal: storeOrders
        .filter((o) => o.status !== 'cancelled')
        .reduce((s, o) => s + Number(o.offerDiscount || 0) + Number(o.couponDiscount || 0) + Number(o.cartDiscount || 0), 0),
    };
  }, [storeOrders]);

  const exportOrdersCsv = () => {
    const header = ['رقم الطلب', 'الفرع', 'العميل', 'الهاتف', 'النوع', 'الدفع', 'حالة الدفع', 'الإجمالي', 'الحالة', 'التاريخ'];
    const rows = storeOrders.map((o) => [
      o.orderNumber,
      o.branchName,
      o.customerName,
      o.customerPhone,
      o.fulfillmentType === 'pickup' ? 'استلام' : 'توصيل',
      o.paymentMethodLabel,
      STORE_PAYMENT_STATUS_LABELS[o.paymentStatus] || o.paymentStatus,
      o.netTotal,
      STORE_ORDER_STATUS_LABELS[o.status] || o.status,
      new Date(o.createdAt).toLocaleString('ar-EG'),
    ]);
    void exportStyledExcelFromLegacyCsv(
      `store-orders-${new Date().toISOString().slice(0, 10)}.xlsx`,
      header,
      rows,
      {
        title: 'تقرير طلبات المتجر الإلكتروني',
        sheetName: 'طلبات_المتجر',
      }
    );
  };

  // ==================== SETTINGS LOCAL COPY ====================
  const [settingsDraft, setSettingsDraft] = useState(storeSettings);
  const soundFileInputRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    setSettingsDraft(storeSettings);
  }, [storeSettings]);
  React.useEffect(() => {
    return () => {
      stopPreviewOrderSound();
    };
  }, []);

  const handleUploadAlertSound = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|webm)$/i.test(file.name)) {
      notifyToast('error', 'الرجاء اختيار ملف صوتي صالح (MP3, WAV, OGG, M4A, WEBM).');
      return;
    }
    const maxBytes = 2 * 1024 * 1024;
    if (file.size > maxBytes) {
      notifyToast('error', 'حجم الملف الصوتي كبير جداً. الحد الأقصى المسموح 2 ميجابايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!isValidAudioDataUrl(result)) {
        notifyToast('error', 'تعذر قراءة الملف الصوتي. تأكد من سلامة صيغة الملف.');
        return;
      }
      setSettingsDraft((prev) => ({
        ...prev,
        customAlertSoundDataUrl: result,
        customAlertSoundName: file.name.slice(0, 120),
      }));
      notifyToast('success', `تم تحميل الصوت (${file.name}) — اضغط "حفظ الإعدادات" لتفعيله.`);
    };
    reader.onerror = () => {
      notifyToast('error', 'حدث خطأ أثناء قراءة الملف الصوتي.');
    };
    reader.readAsDataURL(file);
  };

  const handleTestOrderSound = async (customUrl?: string) => {
    const ok = await playNewOrderSound(customUrl);
    if (ok) {
      notifyToast('success', 'تم تشغيل صوت تنبيه الطلبات الجديدة.');
    } else {
      notifyToast('warning', 'تعذر تشغيل الصوت تلقائياً — تحقق من مستوى الصوت وإعدادات المتصفح.');
    }
  };

  const saveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    updateStoreSettings(settingsDraft);
    notifyToast('success', 'تم حفظ إعدادات المتجر الإلكتروني');
  };

  const pageMeta: Record<
    StoreAdminTab,
    { title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }
  > = {
    orders: {
      title: 'لوحة الطلبات',
      subtitle: 'متابعة طلبات المتجر الإلكتروني الجديدة والمقبولة وتعيين السائقين والترحيل للورديات.',
      icon: ShoppingBag,
    },
    fulfillment: {
      title: 'لوحة تجهيز الطلبات (Kanban)',
      subtitle: 'تتبع مرئي لمراحل تجهيز طلبات المتجر من الاستلام وحتى التسليم المكتمل.',
      icon: Columns3,
    },
    offers: {
      title: 'العروض والكومبو',
      subtitle: 'إدارة كروت الخصومات وباقات الكومبو الظاهرة في المتجر وشاشة البيع POS.',
      icon: BadgePercent,
    },
    slides: {
      title: 'السلايدر والبانرات',
      subtitle: 'تخصيص شرائح العرض المتحركة في الصفحة الرئيسية لمتجر كل فرع.',
      icon: ImageIcon,
    },
    delivery: {
      title: 'التوصيل والسائقون',
      subtitle: 'تحديد مناطق التوصيل ورسومها وربط السائقين بكل فرع.',
      icon: Truck,
    },
    coupons: {
      title: 'الكوبونات وخصم السلة',
      subtitle: 'إنشاء كوبونات الخصم وضبط الخصم التلقائي على سلة التسوق.',
      icon: Ticket,
    },
    reports: {
      title: 'تقارير المتجر',
      subtitle: 'تحليل مبيعات المتجر الإلكتروني حسب الفرع وطريقة الدفع والأصناف الأكثر طلباً.',
      icon: BarChart3,
    },
    settings: {
      title: 'ضبط المتجر الإلكتروني',
      subtitle: 'التحكم في حالة ظهور المتجر وطرق الدفع وبيانات التواصل وحسابات التواصل الاجتماعي.',
      icon: Settings,
    },
  };

  const currentMeta = pageMeta[tab];
  const PageIcon = currentMeta.icon;
  const activeSocialLinks = settingsDraft.socialLinks || DEFAULT_STORE_SOCIAL_LINKS;
  const appPaymentMethods = paymentMethods.filter((pm) => pm.active);
  const currentEnabledPmIds: string[] = Array.isArray(settingsDraft.enabledPaymentMethodIds)
    ? settingsDraft.enabledPaymentMethodIds
    : appPaymentMethods.map((pm) => pm.id);

  const toggleStorePaymentMethod = (pmId: string) => {
    const exists = currentEnabledPmIds.includes(pmId);
    const nextIds = exists
      ? currentEnabledPmIds.filter((id) => id !== pmId)
      : [...currentEnabledPmIds, pmId];
    setSettingsDraft({
      ...settingsDraft,
      enabledPaymentMethodIds: nextIds,
    });
  };

  const updateSocialField = (
    platform: 'facebook' | 'tiktok' | 'snapchat' | 'instagram' | 'x' | 'youtube' | 'website',
    patch: Partial<{ enabled: boolean; url: string }>
  ) => {
    const current = settingsDraft.socialLinks || DEFAULT_STORE_SOCIAL_LINKS;
    const prevEntry = current[platform] || { enabled: false, url: '' };
    setSettingsDraft({
      ...settingsDraft,
      socialLinks: {
        ...current,
        [platform]: {
          ...prevEntry,
          ...patch,
        },
      },
    });
  };

  const socialPlatforms: Array<{
    key: 'facebook' | 'tiktok' | 'snapchat' | 'instagram' | 'x' | 'youtube' | 'website';
    label: string;
    placeholder: string;
    colorClass: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'facebook',
      label: 'فيس بوك (Facebook)',
      placeholder: 'https://facebook.com/yourpage',
      colorClass: 'bg-blue-600 text-white',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
          <path d="M13.5 21v-7.5h2.55l.4-3h-2.95V8.6c0-.87.24-1.46 1.49-1.46h1.59V4.46c-.28-.04-1.22-.12-2.31-.12-2.29 0-3.85 1.4-3.85 3.96v2.2H7.83v3h2.59V21h3.08z" />
        </svg>
      ),
    },
    {
      key: 'instagram',
      label: 'إنستغرام (Instagram)',
      placeholder: 'https://instagram.com/youraccount',
      colorClass: 'bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current stroke-[1.9]" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.2" cy="6.8" r="0.9" className="fill-current stroke-none" />
        </svg>
      ),
    },
    {
      key: 'tiktok',
      label: 'تيك توك (TikTok)',
      placeholder: 'https://tiktok.com/@youraccount',
      colorClass: 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
          <path d="M16.5 3h-2.7v11.6a2.85 2.85 0 1 1-2.02-2.73V9.05a5.65 5.65 0 1 0 4.72 5.57V8.42a6.4 6.4 0 0 0 3.7 1.18V6.9a3.85 3.85 0 0 1-3.7-3.9z" />
        </svg>
      ),
    },
    {
      key: 'snapchat',
      label: 'سناب شات (Snapchat)',
      placeholder: 'https://snapchat.com/add/youraccount',
      colorClass: 'bg-amber-400 text-slate-950',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
          <path d="M12.02 3c-2.64 0-4.63 1.98-4.63 4.66 0 .82.13 1.62.21 2.2-.22.12-.52.14-.76.03-.27-.12-.63-.15-.85.08-.23.24-.17.63.1.86.34.28.94.52 1.32.72-.22.84-.82 1.96-1.88 2.48-.32.16-.54.37-.48.68.06.34.43.52 1.07.62.13.02.22.13.27.32.06.25.13.52.42.63.31.12.78-.04 1.3-.04.58 0 1.06.22 1.54.57.62.45 1.38.94 2.35.94.97 0 1.72-.49 2.34-.94.48-.35.97-.57 1.55-.57.51 0 .99.16 1.3.04.29-.11.36-.38.42-.63.05-.19.14-.3.27-.32.64-.1 1.01-.28 1.07-.62.06-.31-.16-.52-.48-.68-1.06-.52-1.66-1.64-1.88-2.48.38-.2.98-.44 1.32-.72.27-.23.33-.62.1-.86-.22-.23-.58-.2-.85-.08-.24.11-.54.09-.76-.03.08-.58.21-1.38.21-2.2C16.65 4.98 14.66 3 12.02 3z" />
        </svg>
      ),
    },
    {
      key: 'x',
      label: 'منصة X (تويتر)',
      placeholder: 'https://x.com/youraccount',
      colorClass: 'bg-black text-white',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      ),
    },
    {
      key: 'youtube',
      label: 'يوتيوب (YouTube)',
      placeholder: 'https://youtube.com/@yourchannel',
      colorClass: 'bg-red-600 text-white',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
          <path d="M23.5 6.2a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.5A3.02 3.02 0 0 0 .5 6.2 31.6 31.6 0 0 0 0 12a31.6 31.6 0 0 0 .5 5.8 3.02 3.02 0 0 0 2.12 2.14c1.88.5 9.38.5 9.38.5s7.5 0 9.38-.5a3.02 3.02 0 0 0 2.12-2.14A31.6 31.6 0 0 0 24 12a31.6 31.6 0 0 0-.5-5.8zM9.6 15.6V8.4l6.2 3.6-6.2 3.6z" />
        </svg>
      ),
    },
    {
      key: 'website',
      label: 'الموقع الإلكتروني (Website)',
      placeholder: 'https://yourwebsite.com',
      colorClass: 'bg-teal-600 text-white',
      icon: <ExternalLink className="w-4 h-4" aria-hidden="true" />,
    },
  ];

  // Keep `can` referenced safely without cross-tab navigation links
  void can;

  return (
    <div className="space-y-4">
      {/* Focused Independent Page Header (No links to other Store Admin screens) */}
      <div className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm ${selectedOrder ? 'print:hidden' : ''}`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <PageIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
              <span>{currentMeta.title}</span>
              {(tab === 'orders' || tab === 'settings') && (
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    storeSettings.enabled
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                  }`}
                >
                  {storeSettings.enabled ? 'المتجر ظاهر للعملاء' : 'المتجر مخفي'}
                </span>
              )}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 truncate sm:whitespace-normal">{currentMeta.subtitle}</p>
          </div>
        </div>

        {(tab === 'orders' || tab === 'settings') && (
          <div className="flex flex-wrap items-center gap-2">
            {tab === 'settings' && (
              <button
                type="button"
                onClick={() => {
                  const next = !storeSettings.enabled;
                  updateStoreSettings({ ...storeSettings, enabled: next });
                  notifyToast('info', next ? 'تم إظهار المتجر الإلكتروني للعملاء' : 'تم إخفاء المتجر عن العملاء مؤقتاً');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  storeSettings.enabled
                    ? 'border-rose-200 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300'
                    : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900 dark:text-emerald-300'
                }`}
              >
                {storeSettings.enabled ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{storeSettings.enabled ? 'منع ظهور المتجر' : 'عرض المتجر'}</span>
              </button>
            )}

            {tab === 'orders' && (
              <button
                type="button"
                onClick={() => void handleTestOrderSound(storeSettings.customAlertSoundDataUrl)}
                title="اختبار صوت تنبيه الطلب الجديد"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Volume2 className="w-3.5 h-3.5 text-teal-700" />
                <span className="hidden sm:inline">تجربة الصوت</span>
              </button>
            )}

            <button
              type="button"
              onClick={copyStoreUrl}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>نسخ الرابط</span>
            </button>

            <a
              href="/store"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>فتح المتجر</span>
            </a>
          </div>
        )}
      </div>

      {/* ==================== TAB: FULFILLMENT KANBAN ==================== */}
      {tab === 'fulfillment' && <FulfillmentBoardPanel />}

      {/* ==================== TAB 1: ORDERS DASHBOARD ==================== */}
      {tab === 'orders' && (
        <div className={`space-y-4 ${selectedOrder ? 'print:hidden' : ''}`}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 font-semibold">طلبات جديدة</div>
              <div className="text-2xl font-extrabold text-rose-600 tabular-nums mt-1">{orderKpis.newCount}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 font-semibold">قيد التجهيز / التوصيل</div>
              <div className="text-2xl font-extrabold text-amber-600 tabular-nums mt-1">{orderKpis.activeCount}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 font-semibold">طلبات مكتملة</div>
              <div className="text-2xl font-extrabold text-emerald-700 tabular-nums mt-1">{orderKpis.completedCount}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 font-semibold">إيراد الطلبات المكتملة</div>
              <div className="text-xl font-extrabold text-teal-700 dark:text-teal-400 tabular-nums mt-1">{formatMoney(orderKpis.revenue)}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="بحث برقم الطلب / العميل / الهاتف..."
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs w-56"
                />
                <select
                  value={orderStatusFilter}
                  onChange={(e) => setOrderStatusFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                >
                  <option value="all">كل الحالات</option>
                  {Object.entries(STORE_ORDER_STATUS_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <select
                  value={orderBranchFilter}
                  onChange={(e) => setOrderBranchFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                >
                  <option value="all">كل الفروع</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={exportOrdersCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير CSV</span>
              </button>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                لا توجد طلبات مطابقة حالياً. عند ورود طلب جديد من المتجر سيظهر هنا مع تنبيه صوتي.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right min-w-[820px]">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2.5 font-bold">رقم الطلب</th>
                      <th className="px-3 py-2.5 font-bold">الفرع</th>
                      <th className="px-3 py-2.5 font-bold">العميل</th>
                      <th className="px-3 py-2.5 font-bold">الاستلام / الدفع</th>
                      <th className="px-3 py-2.5 font-bold">الإجمالي</th>
                      <th className="px-3 py-2.5 font-bold">السائق</th>
                      <th className="px-3 py-2.5 font-bold">الحالة</th>
                      <th className="px-3 py-2.5 font-bold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredOrders.map((o) => {
                      const branchDrivers = storeDrivers.filter((d) => d.active && d.branchId === o.branchId);
                      return (
                        <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2.5 font-mono font-bold text-teal-700">{o.orderNumber}</td>
                          <td className="px-3 py-2.5">{o.branchName}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-bold">{o.customerName}</div>
                            <div className="text-[11px] text-slate-400 tabular-nums">{o.customerPhone}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold">{o.fulfillmentType === 'pickup' ? 'استلام من الفرع' : o.zoneName || 'توصيل'}</div>
                            <div className="text-[11px] text-slate-400">
                              {o.paymentMethodLabel} · {STORE_PAYMENT_STATUS_LABELS[o.paymentStatus]}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-extrabold tabular-nums">{formatMoney(o.netTotal)}</td>
                          <td className="px-3 py-2.5">
                            {o.fulfillmentType === 'delivery' ? (
                              <select
                                value={o.driverId || ''}
                                onChange={(e) => updateStoreOrderStatus(o.id, o.status, e.target.value || undefined)}
                                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px]"
                              >
                                <option value="">تعيين سائق...</option>
                                {branchDrivers.map((d) => (
                                  <option key={d.id} value={d.id}>{d.name}</option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <select
                              value={o.status}
                              onChange={(e) => updateStoreOrderStatus(o.id, e.target.value as StoreOrderStatus, o.driverId)}
                              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold"
                            >
                              {Object.entries(STORE_ORDER_STATUS_LABELS).map(([k, label]) => (
                                <option key={k} value={k}>{label}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedOrder(o)}
                                className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-[11px] font-bold"
                              >
                                تفاصيل
                              </button>
                              {o.paymentStatus !== 'paid' && o.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => markOnlineOrderPaid(o.id)}
                                  className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold"
                                >
                                  تأكيد الدفع
                                </button>
                              )}
                              {!o.linkedInvoiceId && o.status !== 'cancelled' && openShiftForCurrentUser && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const inv = acceptAndCompleteOnlineOrder(o.id, openShiftForCurrentUser.id, {
                                      paymentStatus: o.paymentStatus,
                                      driverId: o.driverId,
                                    });
                                    if (inv) {
                                      notifyToast(
                                        'success',
                                        o.paymentStatus === 'paid'
                                          ? `تم إكمال الطلب واحتسابه مالياً في الوردية (${inv.invoiceNumber})`
                                          : `تم ربط الطلب بالطلبات الأونلاين للوردية (${inv.invoiceNumber}) — غير محتسب مالياً حتى الدفع`
                                      );
                                    }
                                  }}
                                  className="px-2 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold"
                                >
                                  ترحيل للوردية
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: OFFERS & COMBOS ==================== */}
      {tab === 'offers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold">العروض والخصومات وباقات الكومبو</h2>
              <p className="text-xs text-slate-500">تظهر تلقائياً في المتجر الإلكتروني وفي تبويب "العروض والخصومات" داخل شاشة البيع POS.</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => openNewOffer('discount')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                <BadgePercent className="w-4 h-4" />
                <span>إضافة خصم</span>
              </button>
              <button
                type="button"
                onClick={() => openNewOffer('combo')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
              >
                <Gift className="w-4 h-4" />
                <span>إضافة باقة كومبو</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {storeOffers.map((o) => {
              const isCombo = o.type === 'combo';
              const orig = isCombo ? getComboOriginalTotal(o) : 0;
              return (
                <div key={o.id} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm flex flex-col">
                  <div className="h-32 relative bg-slate-100 dark:bg-slate-800">
                    <img src={o.imageUrl || (isCombo ? '/store/combo-card.jpg' : '/store/hero-combo.jpg')} alt={o.title} className="w-full h-full object-cover" />
                    <span className={`absolute top-2 right-2 px-2 py-0.5 rounded text-[11px] font-bold ${isCombo ? 'bg-amber-400 text-slate-950' : 'bg-rose-600 text-white'}`}>
                      {isCombo ? 'باقة كومبو' : o.discountType === 'fixed' ? `خصم ${formatMoney(o.discountValue || 0)}` : `خصم ${o.discountValue || 0}%`}
                    </span>
                    {!o.active && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-900/80 text-white text-[11px] font-bold">
                        موقوف
                      </span>
                    )}
                  </div>
                  <div className="p-3.5 flex-1 flex flex-col gap-2">
                    <h3 className="text-sm font-extrabold">{o.title}</h3>
                    <p className="text-xs text-slate-500 line-clamp-2">{o.description}</p>
                    {isCombo && (
                      <div className="text-xs">
                        <span className="font-extrabold text-teal-700">{formatMoney(o.comboPrice || 0)}</span>{' '}
                        <span className="text-slate-400 line-through text-[11px]">{formatMoney(orig)}</span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-2">
                      <span>{o.showInStore ? 'ظاهر بالمتجر' : 'مخفي عن المتجر'}</span>
                      <span>·</span>
                      <span>{o.showInPos ? 'ظاهر بشاشة البيع' : 'مخفي عن البيع'}</span>
                    </div>
                    <div className="mt-auto pt-2 flex gap-2">
                      <button type="button" onClick={() => openEditOffer(o)} className="flex-1 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-bold">
                        تعديل
                      </button>
                      <button type="button" onClick={() => deleteStoreOffer(o.id)} className="px-3 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 text-xs font-bold">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Offer / Combo Modal */}
          {offerFormOpen && (
            <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-6">
              <form onSubmit={saveOffer} className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-extrabold">
                    {editingOffer ? 'تعديل عرض' : offerType === 'combo' ? 'إنشاء باقة كومبو جديدة' : 'إنشاء عرض خصم جديد'}
                  </h3>
                  <button type="button" onClick={() => setOfferFormOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold">عنوان العرض</label>
                    <input type="text" required value={offerTitle} onChange={(e) => setOfferTitle(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold">وصف قصير</label>
                    <input type="text" value={offerDesc} onChange={(e) => setOfferDesc(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold">رابط صورة الكارت</label>
                    <input type="text" value={offerImg} onChange={(e) => setOfferImg(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono" />
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {SLIDE_PRESETS.map((p) => (
                        <button key={p.url} type="button" onClick={() => setOfferImg(p.url)} className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-teal-100">
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {offerType === 'discount' ? (
                  <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-xs font-bold">نوع الخصم</label>
                        <select value={offerDiscType} onChange={(e) => setOfferDiscType(e.target.value as 'percent' | 'fixed')} className="mt-1 w-full h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                          <option value="percent">نسبة مئوية (%)</option>
                          <option value="fixed">مبلغ ثابت</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-bold">قيمة الخصم</label>
                        <input type="number" step="0.01" min="0" value={offerDiscVal} onChange={(e) => setOfferDiscVal(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                      </div>
                      <div>
                        <label className="text-xs font-bold">تطبيق على فئة كاملة (اختياري)</label>
                        <select value={offerCategoryId} onChange={(e) => setOfferCategoryId(e.target.value)} className="mt-1 w-full h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                          <option value="">— بدون —</option>
                          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-bold">أو اختر منتجات محددة للخصم:</label>
                      <div className="mt-1 max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {products.map((p) => {
                          const checked = offerProductIds.includes(p.id);
                          return (
                            <label key={p.id} className="flex items-center gap-2 text-xs p-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setOfferProductIds((prev) =>
                                    checked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                                  )
                                }
                              />
                              <span className="truncate">{p.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
                    <div className="flex gap-2">
                      <select value={comboPickProductId} onChange={(e) => setComboPickProductId(e.target.value)} className="flex-1 h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                        <option value="">اختر منتجاً لإضافته للباقة...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({formatMoney(p.variants[0]?.price || 0)})
                          </option>
                        ))}
                      </select>
                      <button type="button" onClick={addComboItemFromPicker} className="px-3.5 rounded-xl bg-slate-900 text-white text-xs font-bold">
                        إضافة
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {offerComboItems.map((ci, idx) => (
                        <div key={`${ci.productId}_${idx}`} className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800 p-2 rounded-xl text-xs">
                          <span className="font-bold truncate">{ci.productName}</span>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min="1"
                              value={ci.qty}
                              onChange={(e) => {
                                const q = Math.max(1, Number(e.target.value || 1));
                                setOfferComboItems((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: q } : x)));
                              }}
                              className="w-16 h-7 px-2 rounded border text-center"
                            />
                            <button type="button" onClick={() => setOfferComboItems((prev) => prev.filter((_, i) => i !== idx))} className="text-rose-600">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div>
                      <label className="text-xs font-bold">
                        سعر باقة الكومبو النهائي (الأصلي: {formatMoney(offerComboItems.reduce((s, x) => s + x.unitPrice * x.qty, 0))})
                      </label>
                      <input type="number" step="0.001" min="0" required value={offerComboPrice} onChange={(e) => setOfferComboPrice(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3">
                  <div>
                    <label className="text-xs font-bold">تاريخ البدء (اختياري)</label>
                    <input type="date" value={offerStartsAt} onChange={(e) => setOfferStartsAt(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  </div>
                  <div>
                    <label className="text-xs font-bold">تاريخ الانتهاء (اختياري)</label>
                    <input type="date" value={offerEndsAt} onChange={(e) => setOfferEndsAt(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-xs font-semibold">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={offerShowInStore} onChange={(e) => setOfferShowInStore(e.target.checked)} />
                    <span>إظهار في المتجر الإلكتروني</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={offerShowInPos} onChange={(e) => setOfferShowInPos(e.target.checked)} />
                    <span>إظهار في شاشة البيع POS</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={offerActive} onChange={(e) => setOfferActive(e.target.checked)} />
                    <span>مفعّل</span>
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setOfferFormOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold">
                    إلغاء
                  </button>
                  <button type="submit" className="px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold">
                    حفظ العرض
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: SLIDES ==================== */}
      {tab === 'slides' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form onSubmit={saveSlide} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 h-fit">
            <h3 className="text-sm font-extrabold">{editingSlideId ? 'تعديل الشريحة' : 'إضافة شريحة جديدة'}</h3>
            <input type="text" required value={slideTitle} onChange={(e) => setSlideTitle(e.target.value)} placeholder="العنوان الرئيسي" className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            <input type="text" value={slideSub} onChange={(e) => setSlideSub(e.target.value)} placeholder="النص الفرعي" className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            <div className="grid grid-cols-2 gap-2">
              <input type="text" value={slideCta} onChange={(e) => setSlideCta(e.target.value)} placeholder="نص الزر" className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <select value={slideTarget} onChange={(e) => setSlideTarget(e.target.value as StoreSlide['ctaTarget'])} className="h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                <option value="catalog">قسم المنتجات</option>
                <option value="offers">قسم العروض</option>
                <option value="bestsellers">الأكثر مبيعاً</option>
                <option value="recent">المضافة حديثاً</option>
              </select>
            </div>
            <input type="text" value={slideImg} onChange={(e) => setSlideImg(e.target.value)} placeholder="/store/hero-fresh.jpg" className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono" />
            <div className="flex flex-wrap gap-1">
              {SLIDE_PRESETS.map((p) => (
                <button key={p.url} type="button" onClick={() => setSlideImg(p.url)} className="text-[11px] px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-teal-100">
                  {p.label}
                </button>
              ))}
            </div>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold">
              {editingSlideId ? 'تحديث الشريحة' : 'إضافة الشريحة'}
            </button>
          </form>

          <div className="lg:col-span-2 space-y-3">
            {storeSlides.map((s) => (
              <div key={s.id} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col sm:flex-row">
                <img src={s.imageUrl} alt={s.title} className="w-full sm:w-48 h-28 object-cover shrink-0" />
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-extrabold">{s.title}</h4>
                    <p className="text-xs text-slate-500">{s.subtitle}</p>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">الزر: {s.ctaLabel}</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSlideId(s.id);
                          setSlideTitle(s.title);
                          setSlideSub(s.subtitle);
                          setSlideCta(s.ctaLabel);
                          setSlideTarget(s.ctaTarget);
                          setSlideImg(s.imageUrl);
                        }}
                        className="text-teal-700 font-bold"
                      >
                        تعديل
                      </button>
                      <button type="button" onClick={() => deleteStoreSlide(s.id)} className="text-rose-600 font-bold">
                        حذف
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB 4: DELIVERY ZONES & DRIVERS ==================== */}
      {tab === 'delivery' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <MapPin className="w-4 h-4 text-teal-700" />
                <span>مناطق ورسوم التوصيل</span>
              </h3>
              <button
                type="button"
                onClick={() => navigateTo('catalog', 'delivery_zones')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline"
              >
                إدارة شاملة واستيراد/تصدير من التعريفات ←
              </button>
            </div>
            <form onSubmit={addZone} className="grid grid-cols-2 sm:grid-cols-6 gap-2">
              <select
                value={isSuperAdmin ? zoneBranchId : currentBranch.id}
                disabled={!isSuperAdmin}
                onChange={(e) => setZoneBranchId(e.target.value)}
                className="h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
              >
                {scopedDeliveryBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <input type="text" value={zoneGov} onChange={(e) => setZoneGov(e.target.value)} placeholder="المحافظة" className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <input type="text" value={zoneDist} onChange={(e) => setZoneDist(e.target.value)} placeholder="المركز / المدينة" className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <input type="text" required value={zoneName} onChange={(e) => setZoneName(e.target.value)} placeholder="القرية / المنطقة *" className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <input type="number" step="0.1" min="0" value={zoneFee} onChange={(e) => setZoneFee(e.target.value)} placeholder="الرسوم" className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <button type="submit" className="h-9 rounded-xl bg-teal-700 text-white text-xs font-bold flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة</span>
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {scopedDeliveryZones.map((z) => (
                <div key={z.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <div>
                    <div className="font-bold flex items-center gap-2">
                      <span>{z.village || z.name}</span>
                      {(z.governorate || z.district) && (
                        <span className="text-[11px] font-semibold text-slate-500">
                          ({[z.governorate, z.district].filter(Boolean).join(' - ')})
                        </span>
                      )}
                      {z.code && <span className="text-[10px] font-mono-tabular text-slate-400">({z.code})</span>}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {branches.find((b) => b.id === z.branchId)?.name} · {z.estimatedMinutes} دقيقة · حساب:{' '}
                      <span className="font-mono-tabular">{z.accountCode || '320104'}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => upsertStoreDeliveryZone({ ...z, active: z.active === false })}
                      className={`text-[11px] font-bold hover:underline ${z.active !== false ? 'text-emerald-700' : 'text-rose-600'}`}
                    >
                      {z.active !== false ? 'نشط' : 'متوقف'}
                    </button>
                    <span className="font-extrabold text-teal-700 tabular-nums">{formatMoney(z.fee)}</span>
                    <button type="button" onClick={() => deleteStoreDeliveryZone(z.id)} className="text-rose-500">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <Users className="w-4 h-4 text-teal-700" />
              <span>السائقون والمناديب المخصصون للتوصيل</span>
            </h3>
            <form onSubmit={addDriver} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <select
                value={isSuperAdmin ? driverBranchId : currentBranch.id}
                disabled={!isSuperAdmin}
                onChange={(e) => setDriverBranchId(e.target.value)}
                className="h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
              >
                {scopedDeliveryBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <input type="text" required value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="اسم السائق" className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <input type="tel" required value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} placeholder="الهاتف" className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              <button type="submit" className="h-9 rounded-xl bg-teal-700 text-white text-xs font-bold flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة</span>
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {storeDrivers.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <div>
                    <div className="font-bold">{d.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {d.phone} · {branches.find((b) => b.id === d.branchId)?.name}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-emerald-700 tabular-nums">{d.totalDelivered} طلب</span>
                    <button type="button" onClick={() => deleteStoreDriver(d.id)} className="text-rose-500">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: COUPONS & CART DISCOUNT ==================== */}
      {tab === 'coupons' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-extrabold">الخصم التلقائي على السلة</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="text-xs font-bold">نسبة الخصم التلقائي (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={settingsDraft.cartDiscountPercent}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, cartDiscountPercent: Math.max(0, Number(e.target.value || 0)) })}
                  className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-bold">الحد الأدنى لقيمة السلة</label>
                <input
                  type="number"
                  min="0"
                  value={settingsDraft.cartDiscountMinSubtotal}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, cartDiscountMinSubtotal: Math.max(0, Number(e.target.value || 0)) })}
                  className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  updateStoreSettings(settingsDraft);
                  notifyToast('success', 'تم تحديث خصم السلة التلقائي');
                }}
                className="h-9 rounded-xl bg-teal-700 text-white text-xs font-bold"
              >
                حفظ خصم السلة
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <Ticket className="w-4 h-4 text-teal-700" />
                  <span>{editingCouponId ? 'تعديل كوبون الخصم' : 'إنشاء كوبون خصم جديد'}</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  حدد فترة سريان الكوبون والحد الأدنى للطلب والحد الأقصى للخصم وعدد مرات الاستخدام، ويمكنك تعديل أو إيقاف أي كوبون لاحقاً.
                </p>
              </div>
              {editingCouponId && (
                <button
                  type="button"
                  onClick={resetCouponForm}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>إلغاء التعديل</span>
                </button>
              )}
            </div>

            <form onSubmit={saveCoupon} className={`rounded-xl border p-3.5 space-y-3 ${editingCouponId ? 'border-teal-500 bg-teal-50/30 dark:bg-teal-950/20' : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30'}`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">كود الكوبون *</label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder="SAVE15"
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs uppercase font-mono font-bold"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-2">
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">وصف / عنوان الكوبون</label>
                  <input
                    type="text"
                    value={couponTitle}
                    onChange={(e) => setCouponTitle(e.target.value)}
                    placeholder="خصم خاص لعملاء المتجر الإلكتروني"
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">نوع الخصم</label>
                  <select
                    value={couponType}
                    onChange={(e) => setCouponType(e.target.value as 'percent' | 'fixed')}
                    className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                  >
                    <option value="percent">نسبة مئوية (%)</option>
                    <option value="fixed">مبلغ ثابت ({currentTenant.settings.currency})</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    {couponType === 'percent' ? 'نسبة الخصم (%) *' : `مبلغ الخصم (${currentTenant.settings.currency}) *`}
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    max={couponType === 'percent' ? '100' : undefined}
                    step="0.01"
                    required
                    value={couponVal}
                    onChange={(e) => setCouponVal(e.target.value)}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">الحد الأدنى للطلب</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={couponMin}
                    onChange={(e) => setCouponMin(e.target.value)}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">سقف الخصم الأقصى (اختياري)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={couponMaxDiscount}
                    onChange={(e) => setCouponMaxDiscount(e.target.value)}
                    placeholder="بدون سقف"
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">أقصى عدد استخدامات (فارغ = مفتوح)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={couponMaxUses}
                    onChange={(e) => setCouponMaxUses(e.target.value)}
                    placeholder="مفتوح"
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">تاريخ بدء السريان (اختياري)</label>
                  <input
                    type="date"
                    value={couponStartsAt}
                    onChange={(e) => setCouponStartsAt(e.target.value)}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">تاريخ انتهاء السريان (اختياري)</label>
                  <input
                    type="date"
                    value={couponEndsAt}
                    onChange={(e) => setCouponEndsAt(e.target.value)}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold cursor-pointer w-full">
                    <input
                      type="checkbox"
                      checked={couponActive}
                      onChange={(e) => setCouponActive(e.target.checked)}
                      className="accent-teal-700"
                    />
                    <span>تفعيل الكوبون</span>
                  </label>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="w-full h-9 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    {editingCouponId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{editingCouponId ? 'حفظ التعديلات' : 'إضافة الكوبون'}</span>
                  </button>
                </div>
              </div>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right min-w-[780px]">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">الكود</th>
                    <th className="px-3 py-2.5">الوصف</th>
                    <th className="px-3 py-2.5">الخصم</th>
                    <th className="px-3 py-2.5">الحد الأدنى</th>
                    <th className="px-3 py-2.5">فترة السريان</th>
                    <th className="px-3 py-2.5">الاستخدام</th>
                    <th className="px-3 py-2.5">الحالة</th>
                    <th className="px-3 py-2.5">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {storeCoupons.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-slate-400">
                        لا توجد كوبونات خصم منشأة بعد.
                      </td>
                    </tr>
                  ) : (
                    storeCoupons.map((c) => {
                      const badge = getCouponStatusBadge(c);
                      return (
                        <tr key={c.id} className={editingCouponId === c.id ? 'bg-teal-50/40 dark:bg-teal-950/20' : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'}>
                          <td className="px-3 py-2.5">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="font-mono font-extrabold text-teal-700 dark:text-teal-400">{c.code}</span>
                              <button
                                type="button"
                                title="نسخ الكود"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(c.code);
                                  notifyToast('info', `تم نسخ كود الكوبون ${c.code}`);
                                }}
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-semibold">{c.title}</td>
                          <td className="px-3 py-2.5 font-bold">
                            <div>{c.discountType === 'fixed' ? formatMoney(c.value) : `${c.value}%`}</div>
                            {c.maxDiscountAmount ? (
                              <div className="text-[11px] text-slate-400 font-normal">سقف: {formatMoney(c.maxDiscountAmount)}</div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums">{formatMoney(c.minOrderAmount)}</td>
                          <td className="px-3 py-2.5 text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            {c.startsAt || c.endsAt ? (
                              <div className="space-y-0.5">
                                <div>من: <strong>{c.startsAt ? c.startsAt.slice(0, 10) : 'فوراً'}</strong></div>
                                <div>إلى: <strong>{c.endsAt ? c.endsAt.slice(0, 10) : 'مفتوح'}</strong></div>
                              </div>
                            ) : (
                              <span className="text-slate-400">مفتوح (بدون تاريخ)</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums font-semibold">
                            {c.usedCount}{c.maxUses ? ` / ${c.maxUses}` : ''}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                title="تعديل الكوبون"
                                onClick={() => startEditCoupon(c)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-100 hover:text-teal-800 text-[11px] font-bold"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>تعديل</span>
                              </button>
                              <button
                                type="button"
                                title={c.active ? 'إيقاف الكوبون' : 'تفعيل الكوبون'}
                                onClick={() => {
                                  upsertStoreCoupon({ ...c, active: !c.active });
                                  notifyToast('info', c.active ? `تم إيقاف الكوبون ${c.code}` : `تم تفعيل الكوبون ${c.code}`);
                                }}
                                className={`p-1.5 rounded-lg border text-[11px] ${c.active ? 'border-amber-200 text-amber-700 hover:bg-amber-50' : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'}`}
                              >
                                <Power className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="حذف الكوبون"
                                onClick={() => {
                                  if (editingCouponId === c.id) resetCouponForm();
                                  deleteStoreCoupon(c.id);
                                }}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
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

      {/* ==================== TAB 7: REPORTS ==================== */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">إجمالي الطلبات</div>
              <div className="text-2xl font-extrabold tabular-nums mt-1">{storeOrders.length}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">إجمالي رسوم التوصيل</div>
              <div className="text-xl font-extrabold text-teal-700 tabular-nums mt-1">{formatMoney(reportStats.deliveryFeesTotal)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">إجمالي الخصومات الممنوحة</div>
              <div className="text-xl font-extrabold text-rose-600 tabular-nums mt-1">{formatMoney(reportStats.discountsTotal)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">العملاء المسجلون</div>
              <div className="text-2xl font-extrabold tabular-nums mt-1">{storeCustomers.length}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <h3 className="text-sm font-extrabold">المبيعات حسب الفرع</h3>
              {reportStats.byBranch.length === 0 ? (
                <p className="text-xs text-slate-400">لا توجد بيانات بعد.</p>
              ) : (
                reportStats.byBranch.map((b) => (
                  <div key={b.name} className="flex justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-bold">{b.name} ({b.count} طلب)</span>
                    <span className="font-extrabold text-teal-700 tabular-nums">{formatMoney(b.total)}</span>
                  </div>
                ))
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <h3 className="text-sm font-extrabold">الطلبات حسب طريقة الدفع</h3>
              {reportStats.byPayment.length === 0 ? (
                <p className="text-xs text-slate-400">لا توجد بيانات بعد.</p>
              ) : (
                reportStats.byPayment.map(([label, val]) => (
                  <div key={label} className="flex justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-bold">{label} ({val.count})</span>
                    <span className="font-extrabold text-teal-700 tabular-nums">{formatMoney(val.total)}</span>
                  </div>
                ))
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 lg:col-span-2">
              <h3 className="text-sm font-extrabold">الأكثر طلباً في المتجر</h3>
              {reportStats.topProducts.length === 0 ? (
                <p className="text-xs text-slate-400">لا توجد بيانات بعد.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {reportStats.topProducts.map((tp) => (
                    <div key={tp.name} className="flex justify-between text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800">
                      <span className="font-bold">{tp.name} · {tp.qty} وحدة</span>
                      <span className="font-extrabold text-teal-700 tabular-nums">{formatMoney(tp.revenue)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 8: SETTINGS ==================== */}
      {tab === 'settings' && (
        <form onSubmit={saveSettings} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-bold">اسم المتجر المعروض (اختياري)</label>
              <input type="text" value={settingsDraft.storeTitle || ''} onChange={(e) => setSettingsDraft({ ...settingsDraft, storeTitle: e.target.value })} placeholder={currentTenant.name} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            </div>
            <div>
              <label className="text-xs font-bold">رقم الهاتف للتواصل</label>
              <input type="text" value={settingsDraft.contactPhone} onChange={(e) => setSettingsDraft({ ...settingsDraft, contactPhone: e.target.value })} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            </div>
            <div>
              <label className="text-xs font-bold">رقم واتساب (دولي بدون +)</label>
              <input type="text" value={settingsDraft.whatsappNumber} onChange={(e) => setSettingsDraft({ ...settingsDraft, whatsappNumber: e.target.value })} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono" />
            </div>
            <div>
              <label className="text-xs font-bold">البريد الإلكتروني</label>
              <input type="email" value={settingsDraft.contactEmail || ''} onChange={(e) => setSettingsDraft({ ...settingsDraft, contactEmail: e.target.value })} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            </div>
            <div>
              <label className="text-xs font-bold">الحد الأدنى للطلب</label>
              <input type="number" min="0" step="0.5" value={settingsDraft.minOrderAmount} onChange={(e) => setSettingsDraft({ ...settingsDraft, minOrderAmount: Math.max(0, Number(e.target.value || 0)) })} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            </div>
            <div>
              <label className="text-xs font-bold">التوصيل المجاني فوق مبلغ (0 = معطّل)</label>
              <input type="number" min="0" step="0.5" value={settingsDraft.freeDeliveryThreshold} onChange={(e) => setSettingsDraft({ ...settingsDraft, freeDeliveryThreshold: Math.max(0, Number(e.target.value || 0)) })} className="mt-1 w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-bold">نص الفوتر</label>
              <textarea rows={2} value={settingsDraft.footerNote || ''} onChange={(e) => setSettingsDraft({ ...settingsDraft, footerNote: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
            <h4 className="text-xs font-extrabold">خيارات التشغيل والتنبيهات</h4>
            <div className="flex flex-wrap gap-4 text-xs font-semibold">
              <label className="flex items-center gap-2"><input type="checkbox" checked={settingsDraft.enabled} onChange={(e) => setSettingsDraft({ ...settingsDraft, enabled: e.target.checked })} /><span>تفعيل ظهور المتجر للعملاء</span></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settingsDraft.allowGuestCheckout} onChange={(e) => setSettingsDraft({ ...settingsDraft, allowGuestCheckout: e.target.checked })} /><span>السماح بالطلب كزائر</span></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settingsDraft.allowDelivery} onChange={(e) => setSettingsDraft({ ...settingsDraft, allowDelivery: e.target.checked })} /><span>تفعيل التوصيل</span></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settingsDraft.allowPickup} onChange={(e) => setSettingsDraft({ ...settingsDraft, allowPickup: e.target.checked })} /><span>تفعيل الاستلام من الفرع</span></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settingsDraft.soundAlertEnabled} onChange={(e) => setSettingsDraft({ ...settingsDraft, soundAlertEnabled: e.target.checked })} /><span>تنبيه صوتي متواصل للطلبات الجديدة حتى قبولها</span></label>
            </div>

            <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h5 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                    <span>ملف صوت تنبيه الطلبات الجديدة</span>
                  </h5>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    في حالة عدم رفع ملف صوتي، يعمل الصوت الافتراضي المميز تلقائياً وبشكل متواصل فور وصول طلب جديد حتى يتم قبوله. يمكنك رفع نغمة خاصة بك (MP3 / WAV / OGG / M4A بحد أقصى 2 ميجابايت).
                  </p>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 max-w-full truncate">
                  {settingsDraft.customAlertSoundDataUrl
                    ? `مخصص: ${settingsDraft.customAlertSoundName || 'ملف صوتي مرفوع'}`
                    : 'الافتراضي مفعّل: جرس المتجر المميز'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={soundFileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                  onChange={handleUploadAlertSound}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => soundFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{settingsDraft.customAlertSoundDataUrl ? 'استبدال الملف الصوتي' : 'رفع ملف صوتي'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestOrderSound(settingsDraft.customAlertSoundDataUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <Volume2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>تشغيل / تجربة الصوت</span>
                </button>
                <button
                  type="button"
                  onClick={() => stopPreviewOrderSound()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  <Square className="w-3 h-3" />
                  <span>إيقاف</span>
                </button>
                {settingsDraft.customAlertSoundDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      stopPreviewOrderSound();
                      setSettingsDraft((prev) => ({
                        ...prev,
                        customAlertSoundDataUrl: undefined,
                        customAlertSoundName: undefined,
                      }));
                      notifyToast('info', 'تمت استعادة جرس المتجر الافتراضي — اضغط "حفظ الإعدادات" للتأكيد.');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إزالة والعودة للافتراضي</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
            <div>
              <h4 className="text-xs font-extrabold text-slate-900 dark:text-white">طرق الدفع المتاحة في المتجر</h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                مربوطة مباشرة بطرق الدفع النشطة المعرّفة في إعدادات التطبيق — حدد ما يظهر للعملاء في المتجر الإلكتروني.
              </p>
            </div>
            {appPaymentMethods.length === 0 ? (
              <div className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-3">
                لا توجد طرق دفع نشطة في إعدادات التطبيق حالياً.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {appPaymentMethods.map((pm) => {
                  const checked = currentEnabledPmIds.includes(pm.id);
                  return (
                    <label
                      key={pm.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        checked
                          ? 'border-teal-500 bg-teal-50/50 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          className="accent-teal-700"
                          checked={checked}
                          onChange={() => toggleStorePaymentMethod(pm.id)}
                        />
                        <span className="truncate">{pm.name}</span>
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">{pm.type}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
            <div>
              <h4 className="text-xs font-extrabold text-slate-900 dark:text-white">حسابات التواصل الاجتماعي (تظهر في الفوتر)</h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                فعّل الحسابات التي تريد إظهارها للعملاء في فوتر المتجر وأدخل رابط كل حساب.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {socialPlatforms.map((sp) => {
                const entry = activeSocialLinks[sp.key] || { enabled: false, url: '' };
                return (
                  <div
                    key={sp.key}
                    className={`rounded-xl border p-3 space-y-2 transition-colors ${
                      entry.enabled
                        ? 'border-teal-500/60 bg-teal-50/25 dark:bg-teal-950/20'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 shadow-xs ${sp.colorClass}`}>
                          {sp.icon}
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{sp.label}</span>
                      </div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer text-slate-700 dark:text-slate-200">
                        <input
                          type="checkbox"
                          className="accent-teal-700"
                          checked={Boolean(entry.enabled)}
                          onChange={(e) => updateSocialField(sp.key, { enabled: e.target.checked })}
                        />
                        <span>إظهار بالفوتر</span>
                      </label>
                    </div>
                    <input
                      type="url"
                      dir="ltr"
                      value={entry.url || ''}
                      onChange={(e) => updateSocialField(sp.key, { url: e.target.value })}
                      placeholder={sp.placeholder}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button type="submit" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold">
              <Check className="w-4 h-4" />
              <span>حفظ إعدادات المتجر</span>
            </button>
          </div>
        </form>
      )}

      {/* Order Detail Modal + Clean Printable Store Order Invoice */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0 print:block">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:rounded-none print:p-2 print:text-slate-900">
            <div className="hidden print:block pb-2 border-b border-slate-200">
              <CompanyDocumentHeader
                tenant={currentTenant}
                compact
                branchLine={selectedOrder.branchName}
                subtitle={`فاتورة طلب متجر إلكتروني — ${selectedOrder.orderNumber}`}
              />
            </div>

            <div className="flex items-center justify-between print:hidden">
              <div>
                <h3 className="text-base font-extrabold">تفاصيل الطلب {selectedOrder.orderNumber}</h3>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {STORE_ORDER_STATUS_LABELS[selectedOrder.status]} · {STORE_PAYMENT_STATUS_LABELS[selectedOrder.paymentStatus]}
                </div>
              </div>
              <button type="button" onClick={() => setSelectedOrder(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 dark:bg-slate-800 p-3 rounded-xl print:bg-white print:border print:border-slate-300">
              <div><span className="text-slate-400">رقم الطلب:</span> <strong className="font-mono">{selectedOrder.orderNumber}</strong></div>
              <div><span className="text-slate-400">الفرع:</span> <strong>{selectedOrder.branchName}</strong></div>
              <div><span className="text-slate-400">العميل:</span> <strong>{selectedOrder.customerName}</strong></div>
              <div><span className="text-slate-400">الهاتف:</span> <strong className="tabular-nums">{selectedOrder.customerPhone}</strong></div>
              <div><span className="text-slate-400">الدفع:</span> <strong>{selectedOrder.paymentMethodLabel} ({STORE_PAYMENT_STATUS_LABELS[selectedOrder.paymentStatus]})</strong></div>
              <div><span className="text-slate-400">الاستلام:</span> <strong>{selectedOrder.fulfillmentType === 'pickup' ? 'استلام من الفرع' : selectedOrder.zoneName || 'توصيل'}</strong></div>
              {selectedOrder.driverName && (
                <div><span className="text-slate-400">السائق:</span> <strong>{selectedOrder.driverName}</strong></div>
              )}
              {selectedOrder.address && (
                <div className="col-span-2"><span className="text-slate-400">العنوان:</span> <strong>{selectedOrder.address}</strong></div>
              )}
              {selectedOrder.notes && (
                <div className="col-span-2"><span className="text-slate-400">ملاحظات:</span> <strong>{selectedOrder.notes}</strong></div>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl print:border-slate-300">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 print:bg-slate-100">
                  <tr>
                    <th className="px-3 py-2 font-bold">المنتج</th>
                    <th className="px-3 py-2 font-bold">التباين / النوع</th>
                    <th className="px-3 py-2 font-bold text-center">الكمية</th>
                    <th className="px-3 py-2 font-bold text-center">السعر</th>
                    <th className="px-3 py-2 font-bold text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedOrder.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">
                        <div className="font-bold">{it.name}</div>
                        {it.kind === 'combo' && it.comboItems && it.comboItems.length > 0 && (
                          <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
                            {it.comboItems.map((ci, ciIdx) => (
                              <div key={ciIdx}>
                                • {ci.qty}× {ci.productName}
                                {ci.variantName ? ` (${ci.variantName})` : ''}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {it.variantName ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 font-bold text-[11px] print:bg-slate-100 print:text-slate-900">
                            {it.variantName}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums font-semibold">
                        {it.qty}
                        {it.unitName ? ` ${it.unitName}` : ''}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums">{formatMoney(it.unitPrice)}</td>
                      <td className="px-3 py-2 text-left font-extrabold tabular-nums">{formatMoney(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-700 pt-2 space-y-1 text-xs">
              <div className="flex justify-between"><span>المجموع الفرعي</span><span className="tabular-nums">{formatMoney(selectedOrder.subtotal)}</span></div>
              {selectedOrder.offerDiscount > 0 && <div className="flex justify-between text-rose-600"><span>خصم العروض</span><span className="tabular-nums">-{formatMoney(selectedOrder.offerDiscount)}</span></div>}
              {selectedOrder.cartDiscount > 0 && <div className="flex justify-between text-emerald-700"><span>خصم السلة</span><span className="tabular-nums">-{formatMoney(selectedOrder.cartDiscount)}</span></div>}
              {selectedOrder.couponDiscount > 0 && <div className="flex justify-between text-emerald-700"><span>كوبون ({selectedOrder.couponCode})</span><span className="tabular-nums">-{formatMoney(selectedOrder.couponDiscount)}</span></div>}
              {selectedOrder.deliveryFee > 0 && <div className="flex justify-between"><span>التوصيل</span><span className="tabular-nums">{formatMoney(selectedOrder.deliveryFee)}</span></div>}
              {selectedOrder.tax > 0 && <div className="flex justify-between"><span>الضريبة</span><span className="tabular-nums">{formatMoney(selectedOrder.tax)}</span></div>}
              <div className="flex justify-between text-sm font-extrabold pt-1 border-t border-slate-200 dark:border-slate-700">
                <span>الإجمالي النهائي</span>
                <span className="text-teal-700 tabular-nums">{formatMoney(selectedOrder.netTotal)}</span>
              </div>
              {selectedOrder.paymentStatus !== 'paid' && (
                <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-1.5 mt-2 print:bg-white">
                  ملاحظة مالية: هذا الطلب غير محتسب مالياً في الوردية حتى يتم تأكيد الدفع الفعلي.
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 print:hidden">
              {selectedOrder.paymentStatus !== 'paid' && selectedOrder.status !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => {
                    markOnlineOrderPaid(selectedOrder.id);
                    setSelectedOrder((prev) => (prev ? { ...prev, paymentStatus: 'paid' } : null));
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>تأكيد الدفع الفعلي</span>
                </button>
              )}
              <button type="button" onClick={() => printDocument()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800">
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة الفاتورة</span>
              </button>
              <button type="button" onClick={() => setSelectedOrder(null)} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
