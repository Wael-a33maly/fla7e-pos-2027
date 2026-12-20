import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BadgePercent,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  Gift,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  Tag,
  Trash2,
  TrendingUp,
  Truck,
  User,
  X,
} from 'lucide-react';
import {
  Category,
  StoreDeliveryZone,
  StoreOffer,
  StoreOrder,
  StorePaymentMethodKey,
  StoreSettings,
  StoreSlide,
  Unit,
} from '../types/pos';
import {
  getBestDiscountForProduct,
  getComboOriginalTotal,
  getProductBranchStock,
  getProductCombos,
  getVariantBranchStock,
  isOfferActiveNow,
  sanitizeSocialUrl,
  sanitizeWhatsAppDigits,
  STORE_ORDER_STATUS_LABELS,
  STORE_PAYMENT_METHOD_LABELS,
} from '../utils/storeHelpers';
import { readStorageJson, removeStorageKey, writeStorageJson } from '../utils/storage';

interface PublicBranch {
  id: string;
  name: string;
  code: string;
  phone: string;
  address: string;
}

interface PublicVariant {
  id: string;
  sku: string;
  name: string;
  unitId: string;
  price: number;
  stockByBranch: Record<string, number>;
  isFeatured?: boolean;
}

interface PublicProduct {
  id: string;
  categoryId: string;
  name: string;
  nameEn: string;
  description: string;
  imageUrl: string;
  branchIds: string[];
  isFeatured: boolean;
  createdAt: string;
  variants: PublicVariant[];
}

interface PublicCompany {
  id: string;
  slug?: string;
  name: string;
  nameEn: string;
  logoDataUrl: string;
  currency?: string;
  decimals?: number;
  taxRate?: number;
  phone: string;
  whatsappNumber: string;
  email?: string;
  address?: string;
  addressEn?: string;
  taxNumber?: string;
  commercialReg?: string;
}

interface PublicPaymentMethod {
  id: string;
  name: string;
  type: string;
  isDefault?: boolean;
}

interface StoreBootstrapPayload {
  success: boolean;
  storeDisabled: boolean;
  company: PublicCompany;
  settings?: StoreSettings;
  paymentMethods?: PublicPaymentMethod[];
  branches?: PublicBranch[];
  categories?: Category[];
  units?: Unit[];
  slides?: StoreSlide[];
  offers?: StoreOffer[];
  deliveryZones?: StoreDeliveryZone[];
  products?: PublicProduct[];
  soldCounts?: Record<string, number>;
}

interface PublicCustomer {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  zoneId: string;
}

interface CartItem {
  key: string;
  kind: 'product' | 'combo';
  productId?: string;
  variantId?: string;
  offerId?: string;
  name: string;
  variantName?: string;
  unitName?: string;
  imageUrl?: string;
  qty: number;
  unitPrice: number;
  originalUnitPrice: number;
  maxStock?: number;
}

const CUSTOMER_STORAGE_KEY = 'a33maly_store_customer_v1';
const CART_STORAGE_PREFIX = 'a33maly_store_cart_v1_';

function parseBranchIdFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'store' && parts[1]) {
    try {
      return decodeURIComponent(parts[1]);
    } catch {
      return parts[1];
    }
  }
  return null;
}

function getTenantParamFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  return (params.get('tenant') || '').trim();
}

export const StorefrontView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [data, setData] = useState<StoreBootstrapPayload | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(() => parseBranchIdFromPath());

  // Hero slider state
  const [slideIndex, setSlideIndex] = useState(0);

  // Filters & search
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [expandedCatIds, setExpandedCatIds] = useState<Record<string, boolean>>({});
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [onlyOffers, setOnlyOffers] = useState(false);
  const [activeOfferFilterId, setActiveOfferFilterId] = useState<string | null>(null);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'price_asc' | 'price_desc' | 'newest' | 'bestseller'>('default');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

  // Modals & drawers
  const [activeProduct, setActiveProduct] = useState<PublicProduct | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [modalQty, setModalQty] = useState<number>(1);
  const [cartOpen, setCartOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [trackOpen, setTrackOpen] = useState(false);

  // Store toast
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Customer session
  const [customer, setCustomer] = useState<PublicCustomer | null>(() =>
    readStorageJson<PublicCustomer | null>(CUSTOMER_STORAGE_KEY, null)
  );

  // Cart per branch
  const [cart, setCart] = useState<CartItem[]>([]);

  // Checkout fields
  const [fulfillmentType, setFulfillmentType] = useState<'delivery' | 'pickup'>('delivery');
  const [zoneId, setZoneId] = useState('');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [address, setAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<StorePaymentMethodKey>('cod');
  const [paymentMethodId, setPaymentMethodId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; title: string; discount: number } | null>(null);
  const [couponMsg, setCouponMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<StoreOrder | null>(null);

  // Auth form fields
  const [authName, setAuthName] = useState('');
  const [authPhone, setAuthPhone] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authAddress, setAuthAddress] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');

  // Order tracking
  const [trackOrderNum, setTrackOrderNum] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackedOrder, setTrackedOrder] = useState<StoreOrder | null>(null);
  const [trackError, setTrackError] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);

  // Load bootstrap
  const fetchBootstrap = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const tenant = getTenantParamFromUrl();
      const qs = tenant ? `?tenant=${encodeURIComponent(tenant)}` : '';
      const res = await fetch(`/api/v1/public/store/bootstrap${qs}`);
      const json = (await res.json()) as StoreBootstrapPayload & { message?: string };
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || 'تعذر تحميل بيانات المتجر حالياً.');
      } else {
        setData(json);
        const companyName = json.company?.name || 'المتجر الإلكتروني';
        document.title = `متجر ${companyName}`;
      }
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم، يرجى المحاولة بعد قليل.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBootstrap();
    const handlePop = () => {
      setSelectedBranchId(parseBranchIdFromPath());
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, [fetchBootstrap]);

  // Sync cart with localStorage per selected branch
  useEffect(() => {
    if (!selectedBranchId) {
      setCart([]);
      return;
    }
    setCart(readStorageJson<CartItem[]>(`${CART_STORAGE_PREFIX}${selectedBranchId}`, []));
  }, [selectedBranchId]);

  useEffect(() => {
    if (!selectedBranchId) return;
    writeStorageJson(`${CART_STORAGE_PREFIX}${selectedBranchId}`, cart);
  }, [cart, selectedBranchId]);

  // Pre-fill checkout fields when customer logs in
  useEffect(() => {
    if (customer) {
      setCustName(customer.name);
      setCustPhone(customer.phone);
      setCustEmail(customer.email || '');
      if (customer.address) setAddress(customer.address);
      if (customer.zoneId) setZoneId(customer.zoneId);
    }
  }, [customer]);

  const company = data?.company;
  const settings = data?.settings;
  const branches = data?.branches || [];
  const categories = data?.categories || [];
  const units = data?.units || [];
  const slides = useMemo(
    () => (data?.slides || []).filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [data?.slides]
  );
  const decimals = company?.decimals ?? 3;
  const currency = company?.currency || 'د.ك';
  const formatPrice = useCallback(
    (val: number) => `${Number(val || 0).toFixed(decimals)} ${currency}`,
    [decimals, currency]
  );

  // Selected branch record
  const selectedBranch = useMemo(
    () => (selectedBranchId ? branches.find((b) => b.id === selectedBranchId) || null : null),
    [branches, selectedBranchId]
  );

  // Auto-select fulfillment & first delivery zone when branch changes
  const branchZones = useMemo(
    () => (data?.deliveryZones || []).filter((z) => z.active && (!selectedBranch || z.branchId === selectedBranch.id)),
    [data?.deliveryZones, selectedBranch]
  );

  useEffect(() => {
    if (settings && !settings.allowDelivery && settings.allowPickup) {
      setFulfillmentType('pickup');
    } else if (settings && settings.allowDelivery) {
      setFulfillmentType('delivery');
    }
  }, [settings]);

  useEffect(() => {
    if (branchZones.length > 0 && !branchZones.some((z) => z.id === zoneId)) {
      setZoneId(branchZones[0].id);
    }
  }, [branchZones, zoneId]);

  const storePaymentMethods = data?.paymentMethods || [];

  useEffect(() => {
    if (storePaymentMethods.length > 0) {
      if (!storePaymentMethods.some((pm) => pm.id === paymentMethodId)) {
        const def = storePaymentMethods.find((pm) => pm.isDefault) || storePaymentMethods[0];
        setPaymentMethodId(def.id);
      }
      return;
    }
    if (!settings?.paymentMethods) return;
    const pm = settings.paymentMethods;
    if (pm.cod) setPaymentMethod('cod');
    else if (pm.cardOnDelivery) setPaymentMethod('card_on_delivery');
    else if (pm.knet) setPaymentMethod('knet');
    else if (pm.bankTransfer) setPaymentMethod('bank_transfer');
  }, [storePaymentMethods, paymentMethodId, settings?.paymentMethods]);

  // Auto-advance hero slider
  useEffect(() => {
    if (!selectedBranch || slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slides.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [selectedBranch, slides.length]);

  const navigateToBranch = (branchId: string | null) => {
    const tenant = getTenantParamFromUrl();
    const qs = tenant ? `?tenant=${encodeURIComponent(tenant)}` : '';
    const path = branchId ? `/store/${encodeURIComponent(branchId)}${qs}` : `/store${qs}`;
    window.history.pushState({}, '', path);
    setSelectedBranchId(branchId);
    setSelectedCategoryId('all');
    setSearchTerm('');
    setOnlyAvailable(false);
    setOnlyOffers(false);
    setActiveOfferFilterId(null);
    setConfirmedOrder(null);
    setAppliedCoupon(null);
    setCouponMsg(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Offers active for selected branch
  const branchOffers = useMemo(() => {
    if (!selectedBranch) return [];
    return (data?.offers || []).filter((o) => o.showInStore && isOfferActiveNow(o, selectedBranch.id));
  }, [data?.offers, selectedBranch]);

  // Products available in selected branch
  const branchProducts = useMemo(() => {
    if (!selectedBranch) return [];
    return (data?.products || []).filter(
      (p) => p.branchIds.includes('all') || p.branchIds.includes(selectedBranch.id)
    );
  }, [data?.products, selectedBranch]);

  // Build category tree
  const { rootCategories, childrenByParentId } = useMemo(() => {
    const byId = new Set(categories.map((c) => c.id));
    const roots: Category[] = [];
    const childMap: Record<string, Category[]> = {};
    for (const c of categories) {
      if (c.parentId && byId.has(c.parentId)) {
        if (!childMap[c.parentId]) childMap[c.parentId] = [];
        childMap[c.parentId].push(c);
      } else {
        roots.push(c);
      }
    }
    return { rootCategories: roots, childrenByParentId: childMap };
  }, [categories]);

  const getDescendantIds = useCallback(
    (catId: string): string[] => {
      const ids = [catId];
      const children = childrenByParentId[catId] || [];
      for (const ch of children) {
        ids.push(...getDescendantIds(ch.id));
      }
      return ids;
    },
    [childrenByParentId]
  );

  // Compute product count per category (branch-scoped)
  const productCountByCat = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of branchProducts) {
      counts[p.categoryId] = (counts[p.categoryId] || 0) + 1;
    }
    return counts;
  }, [branchProducts]);

  const getRecursiveCount = useCallback(
    (catId: string): number => getDescendantIds(catId).reduce((s, id) => s + (productCountByCat[id] || 0), 0),
    [getDescendantIds, productCountByCat]
  );

  // Helper to adapt PublicProduct to minimal shape expected by storeHelpers
  const getProductDiscount = useCallback(
    (prod: PublicProduct, basePrice: number) =>
      getBestDiscountForProduct(prod as unknown as Parameters<typeof getBestDiscountForProduct>[0], basePrice, branchOffers, selectedBranch?.id),
    [branchOffers, selectedBranch?.id]
  );

  const getProductStockTotal = useCallback(
    (prod: PublicProduct) =>
      selectedBranch
        ? getProductBranchStock(prod as unknown as Parameters<typeof getProductBranchStock>[0], selectedBranch.id)
        : 0,
    [selectedBranch]
  );

  const soldCounts = data?.soldCounts || {};

  // Filtered & sorted catalog products
  const filteredProducts = useMemo(() => {
    let list = [...branchProducts];
    if (selectedCategoryId !== 'all') {
      const allowed = new Set(getDescendantIds(selectedCategoryId));
      list = list.filter((p) => allowed.has(p.categoryId));
    }
    if (activeOfferFilterId) {
      const offer = branchOffers.find((o) => o.id === activeOfferFilterId);
      if (offer) {
        list = list.filter((p) => {
          if (offer.type === 'combo') {
            return (offer.comboItems || []).some((ci) => ci.productId === p.id);
          }
          return (
            (offer.productIds || []).includes(p.id) ||
            Boolean(offer.categoryId && offer.categoryId === p.categoryId)
          );
        });
      }
    }
    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.nameEn || '').toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q) ||
          p.variants.some((v) => v.sku.toLowerCase().includes(q) || v.name.toLowerCase().includes(q))
      );
    }
    if (onlyAvailable) {
      list = list.filter((p) => getProductStockTotal(p) > 0);
    }
    if (onlyOffers) {
      list = list.filter((p) => {
        const base = p.variants[0]?.price || 0;
        const disc = getProductDiscount(p, base);
        const combos = getProductCombos(p.id, branchOffers, selectedBranch?.id);
        return Boolean(disc) || combos.length > 0;
      });
    }
    const minP = parseFloat(minPrice);
    const maxP = parseFloat(maxPrice);
    if (Number.isFinite(minP)) {
      list = list.filter((p) => (p.variants[0]?.price || 0) >= minP);
    }
    if (Number.isFinite(maxP)) {
      list = list.filter((p) => (p.variants[0]?.price || 0) <= maxP);
    }

    if (sortBy === 'price_asc') {
      list.sort((a, b) => (a.variants[0]?.price || 0) - (b.variants[0]?.price || 0));
    } else if (sortBy === 'price_desc') {
      list.sort((a, b) => (b.variants[0]?.price || 0) - (a.variants[0]?.price || 0));
    } else if (sortBy === 'newest') {
      list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    } else if (sortBy === 'bestseller') {
      list.sort((a, b) => (soldCounts[b.id] || 0) - (soldCounts[a.id] || 0));
    }
    return list;
  }, [
    branchProducts,
    selectedCategoryId,
    getDescendantIds,
    activeOfferFilterId,
    branchOffers,
    searchTerm,
    onlyAvailable,
    onlyOffers,
    getProductStockTotal,
    getProductDiscount,
    selectedBranch?.id,
    minPrice,
    maxPrice,
    sortBy,
    soldCounts,
  ]);

  // Recently added & Best sellers sections
  const recentProducts = useMemo(
    () =>
      [...branchProducts]
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 6),
    [branchProducts]
  );

  const bestSellerProducts = useMemo(
    () =>
      [...branchProducts]
        .sort((a, b) => {
          const diff = (soldCounts[b.id] || 0) - (soldCounts[a.id] || 0);
          if (diff !== 0) return diff;
          return Number(b.isFeatured) - Number(a.isFeatured);
        })
        .slice(0, 6),
    [branchProducts, soldCounts]
  );

  // Cart helpers
  const unitNameById = useCallback(
    (unitId: string) => units.find((u) => u.id === unitId)?.shortName || '',
    [units]
  );

  const addProductToCart = (prod: PublicProduct, variant: PublicVariant, qty = 1) => {
    if (!selectedBranch) return;
    const stock = getVariantBranchStock(variant as unknown as Parameters<typeof getVariantBranchStock>[0], selectedBranch.id);
    if (stock <= 0) {
      showToast('عذراً، هذا المنتج غير متوفر حالياً في الفرع.', 'error');
      return;
    }
    const basePrice = Number(variant.price || 0);
    const disc = getProductDiscount(prod, basePrice);
    const finalUnit = disc ? disc.discountedPrice : basePrice;
    const key = `p_${prod.id}_${variant.id}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        const nextQty = Math.min(stock, existing.qty + qty);
        return prev.map((i) => (i.key === key ? { ...i, qty: nextQty, unitPrice: finalUnit, originalUnitPrice: basePrice } : i));
      }
      return [
        ...prev,
        {
          key,
          kind: 'product',
          productId: prod.id,
          variantId: variant.id,
          name: prod.name,
          variantName: prod.variants.length > 1 ? variant.name : undefined,
          unitName: unitNameById(variant.unitId),
          imageUrl: prod.imageUrl,
          qty: Math.min(stock, qty),
          unitPrice: finalUnit,
          originalUnitPrice: basePrice,
          maxStock: stock,
        },
      ];
    });
    showToast(`تمت إضافة "${prod.name}" إلى السلة`);
  };

  const addComboToCart = (offer: StoreOffer) => {
    const comboPrice = Number(offer.comboPrice || 0);
    const originalTotal = getComboOriginalTotal(offer);
    const key = `c_${offer.id}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        return prev.map((i) => (i.key === key ? { ...i, qty: i.qty + 1 } : i));
      }
      return [
        ...prev,
        {
          key,
          kind: 'combo',
          offerId: offer.id,
          name: offer.title,
          variantName: 'باقة كومبو',
          imageUrl: offer.imageUrl || '/store/combo-card.jpg',
          qty: 1,
          unitPrice: comboPrice,
          originalUnitPrice: originalTotal,
        },
      ];
    });
    showToast(`تمت إضافة باقة "${offer.title}" إلى السلة`);
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.key !== key) return item;
          const next = item.qty + delta;
          if (next <= 0) return null;
          if (item.maxStock && next > item.maxStock) {
            showToast(`الكمية المتاحة في الفرع هي ${item.maxStock} فقط.`, 'error');
            return item;
          }
          return { ...item, qty: next };
        })
        .filter(Boolean) as CartItem[]
    );
  };

  const removeCartItem = (key: string) => {
    setCart((prev) => prev.filter((i) => i.key !== key));
  };

  // Totals computation (mirrors server-side logic)
  const cartSummary = useMemo(() => {
    let originalSubtotal = 0;
    let afterOfferSubtotal = 0;
    for (const item of cart) {
      originalSubtotal += item.originalUnitPrice * item.qty;
      afterOfferSubtotal += item.unitPrice * item.qty;
    }
    const offerDiscount = Math.max(0, originalSubtotal - afterOfferSubtotal);
    const cartDiscount =
      settings && settings.cartDiscountPercent > 0 && afterOfferSubtotal >= settings.cartDiscountMinSubtotal
        ? (afterOfferSubtotal * settings.cartDiscountPercent) / 100
        : 0;
    const couponDiscount = appliedCoupon ? Math.min(Math.max(0, afterOfferSubtotal - cartDiscount), appliedCoupon.discount) : 0;
    const selectedZone = branchZones.find((z) => z.id === zoneId);
    const isFreeDelivery =
      fulfillmentType === 'delivery' &&
      Boolean(settings && settings.freeDeliveryThreshold > 0 && afterOfferSubtotal >= settings.freeDeliveryThreshold);
    const deliveryFee = fulfillmentType === 'delivery' ? (isFreeDelivery ? 0 : Number(selectedZone?.fee || 0)) : 0;
    const netBeforeTax = Math.max(0, afterOfferSubtotal - cartDiscount - couponDiscount);
    const taxRate = Number(company?.taxRate || 0);
    const tax = taxRate > 0 ? (netBeforeTax * taxRate) / 100 : 0;
    const netTotal = netBeforeTax + tax + deliveryFee;
    const itemCount = cart.reduce((s, i) => s + i.qty, 0);
    const freeDeliveryRemaining =
      settings && settings.freeDeliveryThreshold > 0
        ? Math.max(0, settings.freeDeliveryThreshold - afterOfferSubtotal)
        : 0;
    return {
      originalSubtotal,
      offerDiscount,
      afterOfferSubtotal,
      cartDiscount,
      couponDiscount,
      deliveryFee,
      isFreeDelivery,
      freeDeliveryRemaining,
      tax,
      netTotal,
      itemCount,
      selectedZone,
    };
  }, [cart, settings, appliedCoupon, branchZones, zoneId, fulfillmentType, company?.taxRate]);

  // Apply coupon via server
  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code || !company) return;
    setCouponMsg(null);
    try {
      const res = await fetch('/api/v1/public/store/validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: company.id,
          code,
          subtotal: Math.max(0, cartSummary.afterOfferSubtotal - cartSummary.cartDiscount),
        }),
      });
      const json = (await res.json()) as { success?: boolean; code?: string; title?: string; discount?: number; message?: string };
      if (!res.ok || !json.success) {
        setAppliedCoupon(null);
        setCouponMsg({ text: json.message || 'الكوبون غير صالح.', ok: false });
      } else {
        setAppliedCoupon({
          code: json.code || code,
          title: json.title || code,
          discount: Number(json.discount || 0),
        });
        setCouponMsg({ text: json.message || 'تم تطبيق الكوبون.', ok: true });
      }
    } catch {
      setCouponMsg({ text: 'تعذر التحقق من الكوبون.', ok: false });
    }
  };

  // Submit order
  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !selectedBranch || cart.length === 0) return;
    if (settings && !settings.allowGuestCheckout && !customer) {
      setAuthOpen(true);
      return;
    }
    if (!custName.trim() || custPhone.trim().length < 6) {
      showToast('يرجى إدخال الاسم ورقم الهاتف بشكل صحيح.', 'error');
      return;
    }
    if (fulfillmentType === 'delivery' && !address.trim()) {
      showToast('يرجى إدخال عنوان التوصيل.', 'error');
      return;
    }
    setSubmittingOrder(true);
    try {
      const res = await fetch('/api/v1/public/store/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: company.id,
          branchId: selectedBranch.id,
          customerId: customer?.id,
          customerName: custName.trim(),
          customerPhone: custPhone.trim(),
          customerEmail: custEmail.trim() || undefined,
          isGuest: !customer,
          fulfillmentType,
          zoneId: fulfillmentType === 'delivery' ? zoneId : undefined,
          address: fulfillmentType === 'delivery' ? address.trim() : undefined,
          paymentMethodId: storePaymentMethods.length > 0 ? paymentMethodId : undefined,
          paymentMethod,
          couponCode: appliedCoupon?.code || undefined,
          notes: notes.trim() || undefined,
          items: cart.map((item) => ({
            kind: item.kind,
            productId: item.productId,
            variantId: item.variantId,
            offerId: item.offerId,
            qty: item.qty,
          })),
        }),
      });
      const json = (await res.json()) as { success?: boolean; order?: StoreOrder; message?: string };
      if (!res.ok || !json.success || !json.order) {
        showToast(json.message || 'تعذر إرسال الطلب، يرجى المحاولة مجدداً.', 'error');
      } else {
        setConfirmedOrder(json.order);
        setCart([]);
        setAppliedCoupon(null);
        setCouponInput('');
        setCouponMsg(null);
        setNotes('');
        showToast(`تم استلام طلبك بنجاح (${json.order.orderNumber})`);
      }
    } catch {
      showToast('حدث خطأ في الاتصال بالخادم.', 'error');
    } finally {
      setSubmittingOrder(false);
    }
  };

  // Customer Login / Register
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company) return;
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const endpoint = authMode === 'login' ? '/api/v1/public/store/login' : '/api/v1/public/store/register';
      const payload =
        authMode === 'login'
          ? { tenantId: company.id, phone: authPhone, password: authPassword }
          : {
              tenantId: company.id,
              name: authName,
              phone: authPhone,
              email: authEmail,
              address: authAddress,
              zoneId,
              password: authPassword,
            };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { success?: boolean; customer?: PublicCustomer; message?: string };
      if (!res.ok || !json.success || !json.customer) {
        setAuthError(json.message || 'تعذر إتمام العملية.');
      } else {
        setCustomer(json.customer);
        writeStorageJson(CUSTOMER_STORAGE_KEY, json.customer);
        setAuthOpen(false);
        setAuthPassword('');
        showToast(`مرحباً ${json.customer.name}`);
      }
    } catch {
      setAuthError('حدث خطأ في الاتصال.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogoutCustomer = () => {
    setCustomer(null);
    removeStorageKey(CUSTOMER_STORAGE_KEY);
    showToast('تم تسجيل الخروج بنجاح');
  };

  // Order tracking
  const handleTrackOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError('');
    setTrackedOrder(null);
    if (!trackOrderNum.trim() || trackPhone.trim().length < 4) {
      setTrackError('يرجى إدخال رقم الطلب ورقم الهاتف.');
      return;
    }
    setTrackLoading(true);
    try {
      const qs = `?orderNumber=${encodeURIComponent(trackOrderNum.trim())}&phone=${encodeURIComponent(trackPhone.trim())}`;
      const res = await fetch(`/api/v1/public/store/orders/track${qs}`);
      const json = (await res.json()) as { success?: boolean; order?: StoreOrder; message?: string };
      if (!res.ok || !json.success || !json.order) {
        setTrackError(json.message || 'لم يتم العثور على طلب مطابق.');
      } else {
        setTrackedOrder(json.order);
      }
    } catch {
      setTrackError('تعذر الاتصال بالخادم.');
    } finally {
      setTrackLoading(false);
    }
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openProductModal = (prod: PublicProduct) => {
    setActiveProduct(prod);
    setSelectedVariantId(prod.variants[0]?.id || '');
    setModalQty(1);
  };

  // Compact product card renderer
  const renderProductCard = (prod: PublicProduct) => {
    const primaryVariant = prod.variants[0];
    if (!primaryVariant) return null;
    const totalStock = getProductStockTotal(prod);
    const isAvailable = totalStock > 0;
    const hasMultipleVariants = prod.variants.length > 1;
    const basePrice = Number(primaryVariant.price || 0);
    const disc = getProductDiscount(prod, basePrice);
    const combos = getProductCombos(prod.id, branchOffers, selectedBranch?.id);
    const inCombo = combos.length > 0;

    return (
      <article
        key={prod.id}
        className="group bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-teal-600/40 shadow-sm hover:shadow-md transition-all duration-200 flex flex-col overflow-hidden"
      >
        <button
          type="button"
          onClick={() => openProductModal(prod)}
          className="relative w-full h-32 sm:h-36 bg-slate-100 dark:bg-slate-800 overflow-hidden text-right block"
        >
          {prod.imageUrl ? (
            <img
              src={prod.imageUrl}
              alt={prod.name}
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-800 dark:to-slate-900 text-slate-400">
              <Package className="w-8 h-8" />
            </div>
          )}

          {/* Discount & Combo badges — compact corner markers */}
          {disc && (
            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold shadow-sm">
              -{disc.discountPercent}%
            </span>
          )}
          {inCombo && (
            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[11px] font-bold shadow-sm flex items-center gap-0.5">
              <Gift className="w-2.5 h-2.5" />
              كومبو
            </span>
          )}
          {!isAvailable && (
            <div className="absolute inset-0 bg-slate-900/50 flex items-center justify-center">
              <span className="px-2 py-0.5 rounded bg-white/95 text-slate-900 text-[11px] font-bold">
                نفدت الكمية
              </span>
            </div>
          )}
        </button>

        <div className="p-2.5 flex-1 flex flex-col">
          <button
            type="button"
            onClick={() => openProductModal(prod)}
            className="text-right text-xs font-bold text-slate-900 dark:text-slate-100 line-clamp-2 hover:text-teal-700 leading-snug min-h-[2rem]"
          >
            {prod.name}
          </button>

          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span className={isAvailable ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-rose-600 font-semibold'}>
              {isAvailable ? 'متاح' : 'غير متاح'}
            </span>
            {hasMultipleVariants && (
              <>
                <span>·</span>
                <span>{prod.variants.length} خيارات</span>
              </>
            )}
          </div>

          <div className="mt-auto pt-2 flex items-center justify-between gap-1.5">
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold text-teal-800 dark:text-teal-300 tabular-nums leading-tight">
                {formatPrice(disc ? disc.discountedPrice : basePrice)}
              </div>
              {disc && (
                <div className="text-[11px] text-slate-400 line-through tabular-nums leading-tight">
                  {formatPrice(basePrice)}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!isAvailable && !hasMultipleVariants}
              onClick={() => {
                if (hasMultipleVariants) {
                  openProductModal(prod);
                } else {
                  addProductToCart(prod, primaryVariant, 1);
                }
              }}
              title={hasMultipleVariants ? 'اختيار المواصفات' : 'إضافة سريعة للسلة'}
              className={`shrink-0 h-8 rounded-lg text-[11px] font-bold transition-colors flex items-center justify-center gap-1 px-2 ${
                !isAvailable && !hasMultipleVariants
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : hasMultipleVariants
                  ? 'bg-slate-900 hover:bg-slate-800 text-white'
                  : 'bg-teal-700 hover:bg-teal-800 text-white'
              }`}
            >
              {hasMultipleVariants ? (
                <span>الخيارات</span>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">أضف</span>
                </>
              )}
            </button>
          </div>
        </div>
      </article>
    );
  };

  // Recursive Category Tree Node
  const renderCategoryTreeNode = (cat: Category, depth = 0): React.ReactNode => {
    const children = childrenByParentId[cat.id] || [];
    const hasChildren = children.length > 0;
    const isExpanded = Boolean(expandedCatIds[cat.id]);
    const isSelected = selectedCategoryId === cat.id;
    const count = getRecursiveCount(cat.id);

    return (
      <div key={cat.id} className="select-none">
        <div
          className={`flex items-center justify-between gap-1 rounded-lg transition-colors ${
            isSelected
              ? 'bg-teal-700 text-white'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
          }`}
          style={{ paddingRight: `${depth * 12 + 8}px` }}
        >
          <button
            type="button"
            onClick={() => {
              setSelectedCategoryId(cat.id);
              setActiveOfferFilterId(null);
              if (hasChildren) {
                setExpandedCatIds((prev) => ({ ...prev, [cat.id]: true }));
              }
              setMobileFilterOpen(false);
            }}
            className="flex-1 text-right py-1.5 px-1 text-xs font-semibold truncate flex items-center justify-between gap-2"
          >
            <span className="truncate">{cat.name}</span>
            <span className={`text-[11px] tabular-nums ${isSelected ? 'text-teal-100' : 'text-slate-400'}`}>
              {count}
            </span>
          </button>

          {hasChildren && (
            <button
              type="button"
              onClick={() => setExpandedCatIds((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))}
              className={`p-1.5 rounded-lg ${isSelected ? 'text-white' : 'text-slate-400'}`}
              aria-label="توسيع الفئة"
            >
              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {hasChildren && isExpanded && (
          <div className="mt-0.5 space-y-0.5 border-r border-slate-200 dark:border-slate-700 mr-3">
            {children.map((ch) => renderCategoryTreeNode(ch, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  // Loading state
  if (loading) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-teal-700/10 text-teal-700 flex items-center justify-center mx-auto animate-pulse">
            <Store className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold text-slate-600">جاري تجهيز المتجر...</p>
        </div>
      </div>
    );
  }

  // Error state
  if (errorMsg || !data || !company) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm space-y-4">
          <Store className="w-10 h-10 text-rose-500 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">تعذر فتح المتجر</h1>
          <p className="text-sm text-slate-500">{errorMsg || 'حدث خطأ غير متوقع.'}</p>
          <button
            type="button"
            onClick={fetchBootstrap}
            className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  const waDigits = sanitizeWhatsAppDigits(company.whatsappNumber || company.phone);

  // Store Disabled (Hidden from public by admin toggle)
  if (data.storeDisabled) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm space-y-5">
          {company.logoDataUrl ? (
            <img src={company.logoDataUrl} alt={company.name} className="h-14 w-auto mx-auto object-contain" />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-slate-900 text-white flex items-center justify-center mx-auto">
              <Store className="w-7 h-7" />
            </div>
          )}
          <div className="space-y-2">
            <h1 className="text-xl font-extrabold text-slate-900">{company.name}</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              المتجر الإلكتروني متوقف مؤقتاً للصيانة والتحديث. يسعدنا تواصلكم معنا مباشرة لخدمتكم.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            {company.phone && (
              <a
                href={`tel:${company.phone}`}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
              >
                <Phone className="w-4 h-4" />
                {company.phone}
              </a>
            )}
            {waDigits && (
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
              >
                <MessageCircle className="w-4 h-4" />
                واتساب
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 1. BRANCH PICKER LANDING SCREEN — Strictly ONLY sleek animated branch cards
  // =========================================================================
  if (!selectedBranch) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-teal-50/40 flex flex-col items-center justify-center p-5 sm:p-8"
      >
        <div className="w-full max-w-5xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 justify-items-stretch">
            {branches.map((branch, idx) => (
              <button
                key={branch.id}
                type="button"
                onClick={() => navigateToBranch(branch.id)}
                style={{ animationDelay: `${idx * 70}ms` }}
                className="group relative text-right bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_8px_30px_rgb(15,23,42,0.06)] hover:shadow-[0_18px_40px_rgb(13,148,136,0.16)] hover:-translate-y-1.5 hover:border-teal-600/40 transition-all duration-300 flex flex-col gap-4 overflow-hidden cursor-pointer"
              >
                <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-l from-teal-600 to-emerald-500 opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                <div className="flex items-start justify-between gap-3">
                  <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 group-hover:bg-teal-700 group-hover:text-white flex items-center justify-center transition-colors duration-300 shrink-0 shadow-sm">
                    <Store className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 group-hover:text-teal-700 transition-colors">
                    {branch.code}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-extrabold text-slate-900 group-hover:text-teal-800 transition-colors">
                    {branch.name}
                  </h2>
                  {branch.address && (
                    <p className="text-xs text-slate-500 flex items-center gap-1.5 leading-relaxed">
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span>{branch.address}</span>
                    </p>
                  )}
                  {branch.phone && (
                    <p className="text-xs text-slate-500 flex items-center gap-1.5 tabular-nums">
                      <Phone className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span dir="ltr">{branch.phone}</span>
                    </p>
                  )}
                </div>
                <div className="mt-auto pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-teal-700">
                  <span>دخول متجر الفرع</span>
                  <ArrowLeft className="w-4 h-4 transform group-hover:-translate-x-1 transition-transform duration-300" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. FULL BRANCH STOREFRONT
  // =========================================================================
  const activeSlide = slides[slideIndex % Math.max(1, slides.length)];
  const activeVariant = activeProduct?.variants.find((v) => v.id === selectedVariantId) || activeProduct?.variants[0];
  const activeVariantStock =
    activeProduct && activeVariant
      ? getVariantBranchStock(activeVariant as unknown as Parameters<typeof getVariantBranchStock>[0], selectedBranch.id)
      : 0;
  const activeProductDisc =
    activeProduct && activeVariant ? getProductDiscount(activeProduct, activeVariant.price) : null;
  const activeProductCombos = activeProduct
    ? getProductCombos(activeProduct.id, branchOffers, selectedBranch.id)
    : [];

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar 1: User info + Company Phone & WhatsApp */}
      <div className="bg-slate-900 text-slate-200 text-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-9 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {customer ? (
              <div className="flex items-center gap-2 min-w-0">
                <User className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="truncate font-semibold">{customer.name}</span>
                <button
                  type="button"
                  onClick={handleLogoutCustomer}
                  className="text-slate-400 hover:text-white inline-flex items-center gap-1 shrink-0"
                >
                  <LogOut className="w-3 h-3" />
                  <span className="hidden sm:inline">خروج</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                  setAuthOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-slate-200 hover:text-white font-semibold"
              >
                <LogIn className="w-3.5 h-3.5 text-teal-400" />
                <span>دخول / تسجيل حساب</span>
              </button>
            )}
            <span className="hidden md:inline text-slate-600">·</span>
            <span className="hidden md:inline text-teal-300 font-semibold truncate">
              فرع: {selectedBranch.name}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {company.phone && (
              <a
                href={`tel:${company.phone}`}
                className="inline-flex items-center gap-1 hover:text-white tabular-nums"
              >
                <Phone className="w-3.5 h-3.5 text-teal-400" />
                <span dir="ltr" className="hidden sm:inline">{company.phone}</span>
              </a>
            )}
            {waDigits && (
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-semibold"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>واتساب</span>
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Top Bar 2: Navigation Links + Cart */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => navigateToBranch(selectedBranch.id)}
              className="flex items-center gap-2.5 min-w-0 text-right"
            >
              {company.logoDataUrl ? (
                <img
                  src={company.logoDataUrl}
                  alt={company.name}
                  className="w-9 h-9 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
                  <ShoppingBag className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0 hidden sm:block">
                <div className="text-sm font-extrabold text-slate-900 dark:text-white truncate leading-tight">
                  {settings?.storeTitle || company.name}
                </div>
                <div className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold truncate">
                  {selectedBranch.name}
                </div>
              </div>
            </button>
          </div>

          <nav className="hidden lg:flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-200">
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              الرئيسية
            </button>
            {branchOffers.length > 0 && (
              <button
                type="button"
                onClick={() => scrollToSection('store-offers')}
                className="px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                العروض والكومبو
              </button>
            )}
            <button
              type="button"
              onClick={() => scrollToSection('store-catalog')}
              className="px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              المنتجات
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('store-recent')}
              className="px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              المضافة حديثاً
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('store-bestsellers')}
              className="px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              الأكثر مبيعاً
            </button>
            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              className="px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              تتبع الطلب
            </button>
            <button
              type="button"
              onClick={() => navigateToBranch(null)}
              className="px-3 py-2 rounded-lg text-teal-700 hover:bg-teal-50 dark:hover:bg-teal-950/50"
            >
              تغيير الفرع
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              className="lg:hidden px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200"
            >
              تتبع
            </button>
            <button
              type="button"
              onClick={() => navigateToBranch(null)}
              className="lg:hidden px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-teal-700"
            >
              الفروع
            </button>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="relative flex items-center gap-2 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-sm transition-colors"
            >
              <ShoppingCart className="w-4 h-4" />
              <span className="hidden sm:inline tabular-nums">{formatPrice(cartSummary.netTotal)}</span>
              {cartSummary.itemCount > 0 && (
                <span className="absolute -top-1.5 -left-1.5 min-w-[20px] h-5 px-1 rounded-full bg-amber-400 text-slate-950 text-[11px] font-extrabold flex items-center justify-center tabular-nums shadow">
                  {cartSummary.itemCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-8">
        {/* Hero Slider */}
        {activeSlide && (
          <section className="relative rounded-2xl overflow-hidden shadow-md bg-slate-900 h-56 sm:h-72 lg:h-80">
            <img
              src={activeSlide.imageUrl || '/store/hero-fresh.jpg'}
              alt={activeSlide.title}
              className="w-full h-full object-cover transition-all duration-700"
            />
            <div className="absolute inset-0 bg-gradient-to-l from-slate-950/80 via-slate-950/45 to-transparent" />
            <div className="absolute inset-0 flex items-center px-6 sm:px-10 lg:px-14">
              <div className="max-w-lg text-white space-y-2.5 sm:space-y-3">
                <h1 className="text-xl sm:text-3xl lg:text-4xl font-extrabold leading-tight">
                  {activeSlide.title}
                </h1>
                {activeSlide.subtitle && (
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed line-clamp-2">
                    {activeSlide.subtitle}
                  </p>
                )}
                {activeSlide.ctaLabel && (
                  <button
                    type="button"
                    onClick={() => {
                      const map: Record<StoreSlide['ctaTarget'], string> = {
                        offers: 'store-offers',
                        bestsellers: 'store-bestsellers',
                        recent: 'store-recent',
                        catalog: 'store-catalog',
                      };
                      scrollToSection(map[activeSlide.ctaTarget] || 'store-catalog');
                    }}
                    className="mt-1 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs sm:text-sm font-bold shadow transition-colors"
                  >
                    <span>{activeSlide.ctaLabel}</span>
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {slides.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setSlideIndex((p) => (p - 1 + slides.length) % slides.length)}
                  className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/20 hover:bg-white/35 backdrop-blur text-white items-center justify-center"
                  aria-label="الشريحة السابقة"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIndex((p) => (p + 1) % slides.length)}
                  className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/20 hover:bg-white/35 backdrop-blur text-white items-center justify-center"
                  aria-label="الشريحة التالية"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5">
                  {slides.map((s, idx) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSlideIndex(idx)}
                      className={`h-2 rounded-full transition-all ${
                        idx === slideIndex % slides.length ? 'w-6 bg-white' : 'w-2 bg-white/50'
                      }`}
                      aria-label={`شريحة ${idx + 1}`}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* Discounts & Combos Cards */}
        {branchOffers.length > 0 && (
          <section id="store-offers" className="space-y-3 scroll-mt-20">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <BadgePercent className="w-5 h-5 text-rose-600" />
                <span>العروض والخصومات وباقات الكومبو</span>
              </h2>
              {activeOfferFilterId && (
                <button
                  type="button"
                  onClick={() => setActiveOfferFilterId(null)}
                  className="text-xs font-bold text-teal-700 hover:underline"
                >
                  إلغاء فلتر العرض
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {branchOffers.map((offer) => {
                const isCombo = offer.type === 'combo';
                const origTotal = isCombo ? getComboOriginalTotal(offer) : 0;
                const savings = isCombo ? Math.max(0, origTotal - Number(offer.comboPrice || 0)) : 0;
                return (
                  <div
                    key={offer.id}
                    className="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md transition-all overflow-hidden flex"
                  >
                    <div className="w-28 sm:w-32 shrink-0 relative bg-slate-100 dark:bg-slate-800">
                      <img
                        src={offer.imageUrl || (isCombo ? '/store/combo-card.jpg' : '/store/hero-combo.jpg')}
                        alt={offer.title}
                        className="w-full h-full object-cover"
                      />
                      <span
                        className={`absolute top-2 right-2 px-1.5 py-0.5 rounded text-[11px] font-bold ${
                          isCombo ? 'bg-amber-400 text-slate-950' : 'bg-rose-600 text-white'
                        }`}
                      >
                        {isCombo
                          ? 'كومبو'
                          : offer.discountType === 'fixed'
                          ? `خصم ${formatPrice(offer.discountValue || 0)}`
                          : `خصم ${offer.discountValue || 0}%`}
                      </span>
                    </div>

                    <div className="p-3 flex-1 flex flex-col justify-between min-w-0">
                      <div>
                        <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white line-clamp-1">
                          {offer.title}
                        </h3>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                          {offer.description || (isCombo ? (offer.comboItems || []).map((ci) => `${ci.qty}× ${ci.productName}`).join(' · ') : '')}
                        </p>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        {isCombo ? (
                          <div>
                            <div className="text-xs sm:text-sm font-extrabold text-teal-700 dark:text-teal-400 tabular-nums">
                              {formatPrice(offer.comboPrice || 0)}
                            </div>
                            {savings > 0 && (
                              <div className="text-[11px] text-slate-400 line-through tabular-nums">
                                {formatPrice(origTotal)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-rose-600">عرض نشط</span>
                        )}

                        {isCombo ? (
                          <button
                            type="button"
                            onClick={() => addComboToCart(offer)}
                            className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold shrink-0"
                          >
                            أضف الباقة
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveOfferFilterId(offer.id);
                              setSelectedCategoryId('all');
                              scrollToSection('store-catalog');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold shrink-0"
                          >
                            تسوق العرض
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Catalog Area: Side Tree Categories + Filters + Search + Compact Product Cards */}
        <section id="store-catalog" className="scroll-mt-20 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                تصفح المنتجات
              </h2>
              <p className="text-xs text-slate-500">
                {filteredProducts.length} منتج في {selectedBranch.name}
                {settings?.cartDiscountPercent ? ` · خصم سلة تلقائي ${settings.cartDiscountPercent}% فوق ${formatPrice(settings.cartDiscountMinSubtotal)}` : ''}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(true)}
                className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>الفئات والفلاتر</span>
              </button>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <option value="default">الترتيب الافتراضي</option>
                <option value="bestseller">الأكثر مبيعاً</option>
                <option value="newest">الأحدث</option>
                <option value="price_asc">السعر: الأقل للأعلى</option>
                <option value="price_desc">السعر: الأعلى للأقل</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row gap-5 items-start">
            {/* Desktop Sidebar Tree Categories + Filters + Search */}
            <aside className="hidden lg:block w-64 shrink-0 sticky top-20 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-4 shadow-sm">
              <div>
                <h3 className="text-xs font-extrabold text-slate-900 dark:text-white mb-2 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-teal-700" />
                  <span>الفئات</span>
                </h3>
                <div className="space-y-0.5 max-h-72 overflow-y-auto pl-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategoryId('all');
                      setActiveOfferFilterId(null);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      selectedCategoryId === 'all' && !activeOfferFilterId
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>كل المنتجات</span>
                    <span className={`text-[11px] tabular-nums ${selectedCategoryId === 'all' && !activeOfferFilterId ? 'text-teal-100' : 'text-slate-400'}`}>
                      {branchProducts.length}
                    </span>
                  </button>
                  {rootCategories.map((c) => renderCategoryTreeNode(c, 0))}
                </div>
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-3">
                <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-teal-700" />
                  <span>الفلاتر</span>
                </h3>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyAvailable}
                    onChange={(e) => setOnlyAvailable(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>المتاحة في الفرع فقط</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyOffers}
                    onChange={(e) => setOnlyOffers(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>منتجات عليها خصم / كومبو</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={minPrice}
                    onChange={(e) => setMinPrice(e.target.value)}
                    placeholder="من سعر"
                    className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={maxPrice}
                    onChange={(e) => setMaxPrice(e.target.value)}
                    placeholder="إلى سعر"
                    className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="ابحث عن منتج..."
                    className="w-full h-9 pr-8 pl-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            </aside>

            {/* Compact Product Grid */}
            <div className="flex-1 min-w-0 w-full">
              {filteredProducts.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
                  <Package className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">لا توجد منتجات مطابقة للبحث أو الفلتر.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setSelectedCategoryId('all');
                      setOnlyAvailable(false);
                      setOnlyOffers(false);
                      setActiveOfferFilterId(null);
                      setMinPrice('');
                      setMaxPrice('');
                    }}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    إعادة تعيين الفلاتر
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                  {filteredProducts.map(renderProductCard)}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Recently Added */}
        {recentProducts.length > 0 && (
          <section id="store-recent" className="scroll-mt-20 space-y-3">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-teal-700" />
              <span>المضافة حديثاً</span>
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3">
              {recentProducts.map(renderProductCard)}
            </div>
          </section>
        )}

        {/* Best Sellers */}
        {bestSellerProducts.length > 0 && (
          <section id="store-bestsellers" className="scroll-mt-20 space-y-3">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-amber-600" />
              <span>الأكثر مبيعاً</span>
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3">
              {bestSellerProducts.map(renderProductCard)}
            </div>
          </section>
        )}
      </main>

      {/* Elegant Footer */}
      <footer className="mt-10 bg-slate-900 text-slate-300 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              {company.logoDataUrl ? (
                <img src={company.logoDataUrl} alt={company.name} className="w-9 h-9 rounded-lg object-contain bg-white p-0.5" />
              ) : (
                <div className="w-9 h-9 rounded-lg bg-teal-600 text-white flex items-center justify-center">
                  <Store className="w-5 h-5" />
                </div>
              )}
              <div>
                <div className="text-sm font-extrabold text-white">{company.name}</div>
                {company.nameEn && <div className="text-[11px] text-slate-400">{company.nameEn}</div>}
              </div>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {settings?.footerNote || 'متجر إلكتروني متكامل مربوط مباشرة بأرصدة الفروع ونقاط البيع.'}
            </p>
            {(() => {
              const sl = settings?.socialLinks;
              const items = [
                {
                  key: 'facebook',
                  label: 'فيس بوك',
                  href: sl?.facebook?.enabled ? sanitizeSocialUrl(sl.facebook.url) : '',
                  className: 'bg-blue-600/90 hover:bg-blue-600 text-white',
                  icon: (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                      <path d="M13.5 21v-7.5h2.55l.4-3h-2.95V8.6c0-.87.24-1.46 1.49-1.46h1.59V4.46c-.28-.04-1.22-.12-2.31-.12-2.29 0-3.85 1.4-3.85 3.96v2.2H7.83v3h2.59V21h3.08z" />
                    </svg>
                  ),
                },
                {
                  key: 'instagram',
                  label: 'إنستغرام',
                  href: sl?.instagram?.enabled ? sanitizeSocialUrl(sl.instagram.url) : '',
                  className: 'bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 hover:brightness-110 text-white',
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
                  label: 'تيك توك',
                  href: sl?.tiktok?.enabled ? sanitizeSocialUrl(sl.tiktok.url) : '',
                  className: 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white',
                  icon: (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                      <path d="M16.5 3h-2.7v11.6a2.85 2.85 0 1 1-2.02-2.73V9.05a5.65 5.65 0 1 0 4.72 5.57V8.42a6.4 6.4 0 0 0 3.7 1.18V6.9a3.85 3.85 0 0 1-3.7-3.9z" />
                    </svg>
                  ),
                },
                {
                  key: 'snapchat',
                  label: 'سناب شات',
                  href: sl?.snapchat?.enabled ? sanitizeSocialUrl(sl.snapchat.url) : '',
                  className: 'bg-amber-400 hover:bg-amber-300 text-slate-950',
                  icon: (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                      <path d="M12.02 3c-2.64 0-4.63 1.98-4.63 4.66 0 .82.13 1.62.21 2.2-.22.12-.52.14-.76.03-.27-.12-.63-.15-.85.08-.23.24-.17.63.1.86.34.28.94.52 1.32.72-.22.84-.82 1.96-1.88 2.48-.32.16-.54.37-.48.68.06.34.43.52 1.07.62.13.02.22.13.27.32.06.25.13.52.42.63.31.12.78-.04 1.3-.04.58 0 1.06.22 1.54.57.62.45 1.38.94 2.35.94.97 0 1.72-.49 2.34-.94.48-.35.97-.57 1.55-.57.51 0 .99.16 1.3.04.29-.11.36-.38.42-.63.05-.19.14-.3.27-.32.64-.1 1.01-.28 1.07-.62.06-.31-.16-.52-.48-.68-1.06-.52-1.66-1.64-1.88-2.48.38-.2.98-.44 1.32-.72.27-.23.33-.62.1-.86-.22-.23-.58-.2-.85-.08-.24.11-.54.09-.76-.03.08-.58.21-1.38.21-2.2C16.65 4.98 14.66 3 12.02 3z" />
                    </svg>
                  ),
                },
              ].filter((x) => Boolean(x.href));

              if (items.length === 0) return null;
              return (
                <div className="pt-2 flex flex-wrap items-center gap-2">
                  {items.map((item) => (
                    <a
                      key={item.key}
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={item.label}
                      aria-label={item.label}
                      className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-200 hover:-translate-y-0.5 shadow-sm ${item.className}`}
                    >
                      {item.icon}
                    </a>
                  ))}
                </div>
              );
            })()}
          </div>

          <div className="space-y-2.5 text-xs">
            <h4 className="font-extrabold text-white text-sm">التواصل</h4>
            {company.phone && (
              <a href={`tel:${company.phone}`} className="flex items-center gap-2 hover:text-white">
                <Phone className="w-3.5 h-3.5 text-teal-400" />
                <span dir="ltr">{company.phone}</span>
              </a>
            )}
            {waDigits && (
              <a href={`https://wa.me/${waDigits}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 hover:text-emerald-300">
                <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
                <span>تواصل عبر واتساب</span>
              </a>
            )}
            {company.email && (
              <a href={`mailto:${company.email}`} className="flex items-center gap-2 hover:text-white">
                <Mail className="w-3.5 h-3.5 text-teal-400" />
                <span dir="ltr">{company.email}</span>
              </a>
            )}
            {company.address && (
              <div className="flex items-start gap-2 text-slate-400">
                <MapPin className="w-3.5 h-3.5 text-teal-400 shrink-0 mt-0.5" />
                <span>{company.address}</span>
              </div>
            )}
          </div>

          <div className="space-y-2 text-xs">
            <h4 className="font-extrabold text-white text-sm">فروعنا</h4>
            <div className="space-y-1.5">
              {branches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => navigateToBranch(b.id)}
                  className="block text-right text-slate-400 hover:text-white transition-colors"
                >
                  {b.name}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <h4 className="font-extrabold text-white text-sm">معلومات الشركة</h4>
            {company.taxNumber && <p className="text-slate-400">الرقم الضريبي: {company.taxNumber}</p>}
            {company.commercialReg && <p className="text-slate-400">السجل التجاري: {company.commercialReg}</p>}
            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold"
            >
              <Truck className="w-3.5 h-3.5 text-teal-400" />
              <span>تتبع طلبك</span>
            </button>
          </div>
        </div>
        <div className="border-t border-slate-800 py-3 px-4 text-center text-[11px] text-slate-500">
          © {new Date().getFullYear()} {company.name} — جميع الحقوق محفوظة
        </div>
      </footer>

      {/* Mobile Filters Drawer */}
      {mobileFilterOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 p-4 overflow-y-auto space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold">الفئات والفلاتر</h3>
              <button type="button" onClick={() => setMobileFilterOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ابحث عن منتج..."
                className="w-full h-9 pr-8 pl-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs"
              />
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedCategoryId('all');
                  setActiveOfferFilterId(null);
                  setMobileFilterOpen(false);
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                  selectedCategoryId === 'all' ? 'bg-teal-700 text-white' : 'hover:bg-slate-100'
                }`}
              >
                <span>كل المنتجات</span>
                <span className="tabular-nums">{branchProducts.length}</span>
              </button>
              {rootCategories.map((c) => renderCategoryTreeNode(c, 0))}
            </div>
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} />
                <span>المتاحة فقط</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={onlyOffers} onChange={(e) => setOnlyOffers(e.target.checked)} />
                <span>عروض وخصومات</span>
              </label>
            </div>
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileFilterOpen(false)} />
        </div>
      )}

      {/* Product Detail Modal */}
      {activeProduct && activeVariant && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="relative">
              <button
                type="button"
                onClick={() => setActiveProduct(null)}
                className="absolute top-3 left-3 z-10 w-8 h-8 rounded-full bg-white/90 text-slate-800 shadow flex items-center justify-center hover:bg-white"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="grid grid-cols-1 sm:grid-cols-2">
                <div className="h-56 sm:h-full min-h-[240px] bg-slate-100 dark:bg-slate-800 relative">
                  {activeProduct.imageUrl ? (
                    <img src={activeProduct.imageUrl} alt={activeProduct.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <Package className="w-12 h-12" />
                    </div>
                  )}
                  {activeProductDisc && (
                    <span className="absolute top-3 right-3 px-2 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold">
                      خصم {activeProductDisc.discountPercent}%
                    </span>
                  )}
                </div>

                <div className="p-5 flex flex-col gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">{activeProduct.name}</h2>
                    {activeProduct.nameEn && <p className="text-xs text-slate-400">{activeProduct.nameEn}</p>}
                  </div>

                  {activeProduct.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeProduct.description}
                    </p>
                  )}

                  <div className="flex items-baseline gap-2">
                    <span className="text-xl font-extrabold text-teal-700 dark:text-teal-400 tabular-nums">
                      {formatPrice(activeProductDisc ? activeProductDisc.discountedPrice : activeVariant.price)}
                    </span>
                    {activeProductDisc && (
                      <span className="text-xs text-slate-400 line-through tabular-nums">
                        {formatPrice(activeVariant.price)}
                      </span>
                    )}
                  </div>

                  <div className="text-xs font-semibold">
                    {activeVariantStock > 0 ? (
                      <span className="text-emerald-700">متاح في الفرع ({activeVariantStock} قطعة)</span>
                    ) : (
                      <span className="text-rose-600">غير متاح حالياً في هذا الفرع</span>
                    )}
                  </div>

                  {activeProduct.variants.length > 1 && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-200">اختر المواصفات:</label>
                      <div className="flex flex-wrap gap-1.5">
                        {activeProduct.variants.map((v) => {
                          const vStock = getVariantBranchStock(v as unknown as Parameters<typeof getVariantBranchStock>[0], selectedBranch.id);
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => {
                                setSelectedVariantId(v.id);
                                setModalQty(1);
                              }}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                                v.id === activeVariant.id
                                  ? 'bg-teal-700 text-white border-teal-700'
                                  : vStock <= 0
                                  ? 'border-slate-200 text-slate-400 line-through'
                                  : 'border-slate-200 hover:border-teal-600 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {v.isFeatured && (
                                <span
                                  className={`ml-1 ${v.id === activeVariant.id ? 'text-amber-300' : 'text-amber-500'}`}
                                  title="تباين مميز"
                                >
                                  ★
                                </span>
                              )}
                              {v.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activeProductCombos.length > 0 && (
                    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2.5 space-y-1.5">
                      <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1">
                        <Gift className="w-3.5 h-3.5" />
                        <span>هذا المنتج متوفر ضمن باقات توفير:</span>
                      </div>
                      {activeProductCombos.map((c) => (
                        <div key={c.id} className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{c.title}</span>
                          <button
                            type="button"
                            onClick={() => {
                              addComboToCart(c);
                              setActiveProduct(null);
                            }}
                            className="text-teal-700 font-bold hover:underline shrink-0"
                          >
                            أضف ({formatPrice(c.comboPrice || 0)})
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-auto pt-2 flex items-center gap-2">
                    <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                        className="w-9 h-10 flex items-center justify-center hover:bg-slate-100"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-9 text-center text-sm font-bold tabular-nums">{modalQty}</span>
                      <button
                        type="button"
                        onClick={() => setModalQty((q) => Math.min(Math.max(1, activeVariantStock), q + 1))}
                        className="w-9 h-10 flex items-center justify-center hover:bg-slate-100"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={activeVariantStock <= 0}
                      onClick={() => {
                        addProductToCart(activeProduct, activeVariant, modalQty);
                        setActiveProduct(null);
                      }}
                      className="flex-1 h-10 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-xs font-bold flex items-center justify-center gap-2"
                    >
                      <ShoppingCart className="w-4 h-4" />
                      <span>إضافة للسلة</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cart & Checkout Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="flex-1 bg-black/50" onClick={() => setCartOpen(false)} />
          <div className="w-full max-w-md bg-white dark:bg-slate-900 h-full shadow-2xl flex flex-col">
            <div className="px-4 h-14 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-teal-700" />
                <span>سلة التسوق ({cartSummary.itemCount})</span>
              </h3>
              <button type="button" onClick={() => setCartOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmedOrder ? (
              <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center text-center space-y-4">
                <CheckCircle2 className="w-14 h-14 text-emerald-600" />
                <div className="space-y-1">
                  <h4 className="text-lg font-extrabold text-slate-900 dark:text-white">تم إرسال طلبك بنجاح!</h4>
                  <p className="text-xs text-slate-500">رقم الطلب للمتابعة:</p>
                  <div className="text-xl font-mono font-extrabold text-teal-700">{confirmedOrder.orderNumber}</div>
                </div>
                <div className="w-full bg-slate-50 dark:bg-slate-800 rounded-xl p-3.5 text-xs text-right space-y-1.5">
                  <div className="flex justify-between"><span className="text-slate-500">الفرع</span><span className="font-bold">{confirmedOrder.branchName}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">الإجمالي النهائي</span><span className="font-extrabold text-teal-700 tabular-nums">{formatPrice(confirmedOrder.netTotal)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">الحالة</span><span className="font-bold">{STORE_ORDER_STATUS_LABELS[confirmedOrder.status]}</span></div>
                  {confirmedOrder.items && confirmedOrder.items.length > 0 && (
                    <div className="border-t border-slate-200 dark:border-slate-700 pt-2 mt-2 space-y-1">
                      <div className="font-bold text-slate-600 dark:text-slate-300 text-[11px]">الأصناف المطلوبة:</div>
                      {confirmedOrder.items.map((it, idx) => (
                        <div key={idx} className="flex justify-between gap-2 text-[11px]">
                          <span className="min-w-0 truncate">
                            {it.qty}× <strong>{it.name}</strong>
                            {it.variantName ? <span className="text-teal-700 dark:text-teal-400 font-semibold"> ({it.variantName})</span> : null}
                          </span>
                          <span className="tabular-nums shrink-0 font-bold">{formatPrice(it.lineTotal)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex gap-2 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setTrackOrderNum(confirmedOrder.orderNumber);
                      setTrackPhone(confirmedOrder.customerPhone);
                      setTrackedOrder(confirmedOrder);
                      setCartOpen(false);
                      setTrackOpen(true);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
                  >
                    تتبع الطلب
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmedOrder(null);
                      setCartOpen(false);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold"
                  >
                    متابعة التسوق
                  </button>
                </div>
              </div>
            ) : cart.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 text-slate-400">
                <ShoppingBag className="w-12 h-12" />
                <p className="text-sm font-bold text-slate-600 dark:text-slate-300">السلة فارغة حالياً</p>
                <button
                  type="button"
                  onClick={() => setCartOpen(false)}
                  className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold"
                >
                  تصفح المنتجات
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitOrder} className="flex-1 flex flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {/* Free delivery progress */}
                  {fulfillmentType === 'delivery' && settings && settings.freeDeliveryThreshold > 0 && (
                    <div className="rounded-xl bg-teal-50 dark:bg-teal-950/40 p-2.5 text-[11px] text-teal-800 dark:text-teal-200 space-y-1.5">
                      <div className="font-semibold flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5" />
                        {cartSummary.isFreeDelivery ? (
                          <span>مبروك! حصلت على توصيل مجاني</span>
                        ) : (
                          <span>أضف {formatPrice(cartSummary.freeDeliveryRemaining)} للحصول على توصيل مجاني</span>
                        )}
                      </div>
                      <div className="h-1.5 rounded-full bg-teal-200/70 overflow-hidden">
                        <div
                          className="h-full bg-teal-600 transition-all"
                          style={{
                            width: `${Math.min(100, (cartSummary.afterOfferSubtotal / settings.freeDeliveryThreshold) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Items list */}
                  <div className="space-y-2.5">
                    {cart.map((item) => (
                      <div key={item.key} className="flex items-center gap-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl p-2.5">
                        <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-200 shrink-0">
                          {item.imageUrl ? (
                            <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <Package className="w-5 h-5" />
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-bold truncate">{item.name}</div>
                          {item.variantName && <div className="text-[11px] text-slate-500">{item.variantName}</div>}
                          <div className="text-xs font-extrabold text-teal-700 tabular-nums mt-0.5">
                            {formatPrice(item.unitPrice * item.qty)}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <button type="button" onClick={() => removeCartItem(item.key)} className="text-slate-400 hover:text-rose-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900">
                            <button type="button" onClick={() => updateCartQty(item.key, -1)} className="w-6 h-6 flex items-center justify-center">
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-6 text-center text-xs font-bold tabular-nums">{item.qty}</span>
                            <button type="button" onClick={() => updateCartQty(item.key, 1)} className="w-6 h-6 flex items-center justify-center">
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Coupon */}
                  <div className="space-y-1">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value)}
                        placeholder="كود كوبون الخصم"
                        className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs uppercase"
                      />
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        className="px-3.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
                      >
                        تطبيق
                      </button>
                    </div>
                    {couponMsg && (
                      <p className={`text-[11px] font-semibold ${couponMsg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {couponMsg.text}
                      </p>
                    )}
                  </div>

                  {/* Fulfillment Type */}
                  {settings && (settings.allowDelivery || settings.allowPickup) && (
                    <div className="grid grid-cols-2 gap-2">
                      {settings.allowDelivery && (
                        <button
                          type="button"
                          onClick={() => setFulfillmentType('delivery')}
                          className={`py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                            fulfillmentType === 'delivery'
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'border-slate-200 text-slate-700'
                          }`}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>توصيل للمنزل</span>
                        </button>
                      )}
                      {settings.allowPickup && (
                        <button
                          type="button"
                          onClick={() => setFulfillmentType('pickup')}
                          className={`py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                            fulfillmentType === 'pickup'
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'border-slate-200 text-slate-700'
                          }`}
                        >
                          <Store className="w-3.5 h-3.5" />
                          <span>استلام من الفرع</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Customer & Delivery Fields */}
                  <div className="space-y-2.5 border-t border-slate-200 dark:border-slate-800 pt-3">
                    {!customer && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-slate-600">
                          {settings?.allowGuestCheckout ? 'إكمال الطلب كزائر أو' : 'يرجى تسجيل الدخول لإكمال الطلب'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAuthMode('login');
                            setAuthOpen(true);
                          }}
                          className="text-teal-700 font-bold hover:underline"
                        >
                          دخول / حساب جديد
                        </button>
                      </div>
                    )}
                    <input
                      type="text"
                      required
                      value={custName}
                      onChange={(e) => setCustName(e.target.value)}
                      placeholder="الاسم الكامل"
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    />
                    <input
                      type="tel"
                      required
                      value={custPhone}
                      onChange={(e) => setCustPhone(e.target.value)}
                      placeholder="رقم الهاتف"
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    />
                    {fulfillmentType === 'delivery' && (
                      <>
                        {branchZones.length > 0 && (
                          <select
                            value={zoneId}
                            onChange={(e) => setZoneId(e.target.value)}
                            className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                          >
                            {branchZones.map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.name} — {formatPrice(z.fee)} (~{z.estimatedMinutes} دقيقة)
                              </option>
                            ))}
                          </select>
                        )}
                        <input
                          type="text"
                          required
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="العنوان الكامل (المنطقة، القطعة، الشارع، المنزل)"
                          className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </>
                    )}
                    {storePaymentMethods.length > 0 ? (
                      <select
                        value={paymentMethodId}
                        onChange={(e) => setPaymentMethodId(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      >
                        {storePaymentMethods.map((pm) => (
                          <option key={pm.id} value={pm.id}>
                            {pm.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as StorePaymentMethodKey)}
                        className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      >
                        {(!settings || settings.paymentMethods.cod) && (
                          <option value="cod">{STORE_PAYMENT_METHOD_LABELS.cod}</option>
                        )}
                        {settings?.paymentMethods.cardOnDelivery && (
                          <option value="card_on_delivery">{STORE_PAYMENT_METHOD_LABELS.card_on_delivery}</option>
                        )}
                        {settings?.paymentMethods.knet && (
                          <option value="knet">{STORE_PAYMENT_METHOD_LABELS.knet}</option>
                        )}
                        {settings?.paymentMethods.bankTransfer && (
                          <option value="bank_transfer">{STORE_PAYMENT_METHOD_LABELS.bank_transfer}</option>
                        )}
                      </select>
                    )}
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={2}
                      placeholder="ملاحظات إضافية للطلب (اختياري)"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    />
                  </div>
                </div>

                {/* Summary & Submit */}
                <div className="border-t border-slate-200 dark:border-slate-800 p-4 bg-slate-50 dark:bg-slate-900 space-y-2.5">
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">المجموع الفرعي</span>
                      <span className="tabular-nums font-semibold">{formatPrice(cartSummary.originalSubtotal)}</span>
                    </div>
                    {cartSummary.offerDiscount > 0 && (
                      <div className="flex justify-between text-rose-600">
                        <span>خصومات العروض</span>
                        <span className="tabular-nums font-bold">-{formatPrice(cartSummary.offerDiscount)}</span>
                      </div>
                    )}
                    {cartSummary.cartDiscount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>خصم السلة التلقائي ({settings?.cartDiscountPercent}%)</span>
                        <span className="tabular-nums font-bold">-{formatPrice(cartSummary.cartDiscount)}</span>
                      </div>
                    )}
                    {cartSummary.couponDiscount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>كوبون ({appliedCoupon?.code})</span>
                        <span className="tabular-nums font-bold">-{formatPrice(cartSummary.couponDiscount)}</span>
                      </div>
                    )}
                    {fulfillmentType === 'delivery' && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">رسوم التوصيل</span>
                        <span className="tabular-nums font-semibold">
                          {cartSummary.deliveryFee === 0 ? 'مجاني' : formatPrice(cartSummary.deliveryFee)}
                        </span>
                      </div>
                    )}
                    {cartSummary.tax > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">الضريبة ({company.taxRate}%)</span>
                        <span className="tabular-nums font-semibold">{formatPrice(cartSummary.tax)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-extrabold pt-1.5 border-t border-slate-200 dark:border-slate-700">
                      <span>الإجمالي النهائي</span>
                      <span className="text-teal-700 dark:text-teal-400 tabular-nums">{formatPrice(cartSummary.netTotal)}</span>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submittingOrder}
                    className="w-full py-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 text-white text-sm font-extrabold shadow"
                  >
                    {submittingOrder ? 'جاري تأكيد الطلب...' : 'تأكيد وإرسال الطلب'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Customer Auth Modal */}
      {authOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">{authMode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب عميل'}</h3>
              <button type="button" onClick={() => setAuthOpen(false)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                }}
                className={`py-1.5 rounded-lg ${authMode === 'login' ? 'bg-white dark:bg-slate-900 shadow text-teal-700' : 'text-slate-500'}`}
              >
                دخول
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError('');
                }}
                className={`py-1.5 rounded-lg ${authMode === 'register' ? 'bg-white dark:bg-slate-900 shadow text-teal-700' : 'text-slate-500'}`}
              >
                حساب جديد
              </button>
            </div>
            <form onSubmit={handleAuthSubmit} className="space-y-2.5">
              {authMode === 'register' && (
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="الاسم الكامل"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              )}
              <input
                type="tel"
                required
                value={authPhone}
                onChange={(e) => setAuthPhone(e.target.value)}
                placeholder="رقم الهاتف"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
              {authMode === 'register' && (
                <>
                  <input
                    type="email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="البريد الإلكتروني (اختياري)"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="text"
                    value={authAddress}
                    onChange={(e) => setAuthAddress(e.target.value)}
                    placeholder="العنوان الافتراضي (اختياري)"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                </>
              )}
              <input
                type="password"
                required
                minLength={4}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="كلمة المرور"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
              {authError && <p className="text-xs font-semibold text-rose-600">{authError}</p>}
              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
              >
                {authSubmitting ? 'جاري التنفيذ...' : authMode === 'login' ? 'دخول' : 'إنشاء الحساب'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Order Tracking Modal */}
      {trackOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <Clock className="w-4 h-4 text-teal-700" />
                <span>تتبع حالة الطلب</span>
              </h3>
              <button type="button" onClick={() => setTrackOpen(false)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTrackOrder} className="space-y-2.5">
              <input
                type="text"
                value={trackOrderNum}
                onChange={(e) => setTrackOrderNum(e.target.value)}
                placeholder="رقم الطلب (مثال: ONL-1001)"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
              />
              <input
                type="tel"
                value={trackPhone}
                onChange={(e) => setTrackPhone(e.target.value)}
                placeholder="رقم الهاتف المستخدم في الطلب"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
              {trackError && <p className="text-xs font-semibold text-rose-600">{trackError}</p>}
              <button
                type="submit"
                disabled={trackLoading}
                className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
              >
                {trackLoading ? 'جاري البحث...' : 'بحث عن الطلب'}
              </button>
            </form>

            {trackedOrder && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">رقم الطلب</span>
                  <span className="font-mono font-bold text-teal-700">{trackedOrder.orderNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الفرع</span>
                  <span className="font-bold">{trackedOrder.branchName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الحالة الحالية</span>
                  <span className="font-extrabold text-emerald-700">{STORE_ORDER_STATUS_LABELS[trackedOrder.status]}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الإجمالي</span>
                  <span className="font-bold tabular-nums">{formatPrice(trackedOrder.netTotal)}</span>
                </div>
                {trackedOrder.driverName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">السائق</span>
                    <span className="font-bold">{trackedOrder.driverName}</span>
                  </div>
                )}
                {trackedOrder.items && trackedOrder.items.length > 0 && (
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-2 space-y-1">
                    <div className="font-bold text-slate-600 dark:text-slate-300 text-[11px]">تفاصيل الأصناف:</div>
                    {trackedOrder.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between gap-2 text-[11px]">
                        <span className="min-w-0 truncate">
                          {it.qty}× <strong>{it.name}</strong>
                          {it.variantName ? <span className="text-teal-700 dark:text-teal-400 font-semibold"> ({it.variantName})</span> : null}
                        </span>
                        <span className="tabular-nums shrink-0 font-bold">{formatPrice(it.lineTotal)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="pt-2 grid grid-cols-5 gap-1 text-[11px] text-center">
                  {(['new', 'accepted', 'preparing', 'out_for_delivery', 'completed'] as const).map((step, i) => {
                    const orderIdx = ['new', 'accepted', 'preparing', 'out_for_delivery', 'completed'].indexOf(trackedOrder.status);
                    const done = trackedOrder.status !== 'cancelled' && i <= orderIdx;
                    return (
                      <div key={step} className="space-y-1">
                        <div className={`h-1.5 rounded-full ${done ? 'bg-teal-600' : 'bg-slate-200'}`} />
                        <span className={done ? 'font-bold text-teal-700' : 'text-slate-400'}>
                          {STORE_ORDER_STATUS_LABELS[step]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Store Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 left-4 z-50 px-4 py-2.5 rounded-xl shadow-lg text-xs font-bold text-white flex items-center gap-2 ${
            toast.type === 'error' ? 'bg-rose-700' : 'bg-slate-900'
          }`}
        >
          <span>{toast.text}</span>
          <ArrowRight className="w-3.5 h-3.5 opacity-60 hidden" />
        </div>
      )}
    </div>
  );
};
