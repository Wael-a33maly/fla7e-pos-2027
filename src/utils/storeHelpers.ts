import {
  Product,
  ProductVariant,
  StoreCoupon,
  StoreDeliveryZone,
  StoreOffer,
  StoreOrderStatus,
  StorePaymentMethodKey,
  StoreSettings,
  StoreSlide,
  StoreSocialLinks,
} from '../types/pos';

export const DEFAULT_STORE_SOCIAL_LINKS: StoreSocialLinks = {
  facebook: { enabled: false, url: '' },
  tiktok: { enabled: false, url: '' },
  snapchat: { enabled: false, url: '' },
  instagram: { enabled: false, url: '' },
  x: { enabled: false, url: '' },
  youtube: { enabled: false, url: '' },
  website: { enabled: false, url: '' },
};

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  enabled: true,
  storeTitle: '',
  contactPhone: '+965 2200 1100',
  whatsappNumber: '96522001100',
  contactEmail: '',
  welcomeTitle: 'تسوق احتياجاتك بسهولة من أقرب فرع',
  welcomeSubtitle: 'توصيل سريع لنفس اليوم وعروض كومبو حصرية ومحدثة مباشرة من مخزون الفروع.',
  allowGuestCheckout: true,
  allowDelivery: true,
  allowPickup: true,
  hideOutOfStockProducts: false,
  minOrderAmount: 0,
  freeDeliveryThreshold: 25,
  cartDiscountPercent: 0,
  cartDiscountMinSubtotal: 50,
  soundAlertEnabled: true,
  footerNote: 'جميع الأسعار شاملة الضريبة المطبّقة وحسب التوفر في الفرع المختار.',
  instagramUrl: '',
  twitterUrl: '',
  socialLinks: {
    facebook: { enabled: false, url: '' },
    tiktok: { enabled: false, url: '' },
    snapchat: { enabled: false, url: '' },
    instagram: { enabled: false, url: '' },
    x: { enabled: false, url: '' },
    youtube: { enabled: false, url: '' },
    website: { enabled: false, url: '' },
  },
  paymentMethods: {
    cod: true,
    cardOnDelivery: true,
    knet: true,
    bankTransfer: false,
  },
};

export function createDefaultStoreSlides(tenantId: string): StoreSlide[] {
  return [
    {
      id: `slide_${tenantId}_1`,
      tenantId,
      title: 'منتجات طازجة تصلك من أقرب فرع',
      subtitle: 'تصفح تشكيلة الفرع المتاحة لحظة بلحظة مع أسعار محدثة وتوصيل موثوق.',
      ctaLabel: 'تصفح المنتجات',
      ctaTarget: 'catalog',
      imageUrl: '/store/hero-fresh.jpg',
      active: true,
      sortOrder: 1,
    },
    {
      id: `slide_${tenantId}_2`,
      tenantId,
      title: 'باقات الكومبو والخصومات الحصرية',
      subtitle: 'وفر أكثر مع مجموعات التوفير المجهزة بعناية لاحتياجاتك اليومية.',
      ctaLabel: 'شاهد العروض',
      ctaTarget: 'offers',
      imageUrl: '/store/hero-combo.jpg',
      active: true,
      sortOrder: 2,
    },
    {
      id: `slide_${tenantId}_3`,
      tenantId,
      title: 'توصيل سريع ومرن لباب منزلك',
      subtitle: 'اختر منطقتك واعرف رسوم التوصيل ووقت الوصول قبل تأكيد الطلب.',
      ctaLabel: 'الأكثر مبيعاً',
      ctaTarget: 'bestsellers',
      imageUrl: '/store/hero-delivery.jpg',
      active: true,
      sortOrder: 3,
    },
  ];
}

export function createDefaultStoreDeliveryZones(tenantId: string, branchIds: string[]): StoreDeliveryZone[] {
  const zones: StoreDeliveryZone[] = [];
  branchIds.forEach((branchId, idx) => {
    const gov = 'حولي';
    const distNear = idx === 0 ? 'السالمية' : 'حولي';
    const distOuter = idx === 0 ? 'السالمية' : 'الجابرية';
    const villageNear = idx === 0 ? 'السالمية الوسطى (المنطقة القريبة)' : 'حولي المركز (المناطق المجاورة)';
    const villageOuter = idx === 0 ? 'البدع والرميثية (الضواحي)' : 'الجابرية والسرة (المناطق الخارجية)';
    zones.push(
      {
        id: `zone_${branchId}_near`,
        tenantId,
        branchId,
        code: `ZN-${idx + 1}A`,
        governorate: gov,
        district: distNear,
        village: villageNear,
        name: villageNear,
        fee: 1,
        estimatedMinutes: 35,
        minOrderAmount: 0,
        freeDeliveryThreshold: 0,
        accountId: 'coa_320104_del',
        accountCode: '320104',
        accountName: 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
        active: true,
      },
      {
        id: `zone_${branchId}_outer`,
        tenantId,
        branchId,
        code: `ZN-${idx + 1}B`,
        governorate: gov,
        district: distOuter,
        village: villageOuter,
        name: villageOuter,
        fee: 2,
        estimatedMinutes: 60,
        minOrderAmount: 5,
        freeDeliveryThreshold: 0,
        accountId: 'coa_320104_del',
        accountCode: '320104',
        accountName: 'إيرادات التوصيل والشحن (المتجر الإلكتروني)',
        active: true,
      }
    );
  });
  return zones;
}

export function isOfferActiveNow(offer: StoreOffer, branchId?: string, now = Date.now()): boolean {
  if (!offer.active) return false;
  if (offer.startsAt) {
    const startMs = new Date(offer.startsAt).getTime();
    if (Number.isFinite(startMs) && startMs > now) return false;
  }
  if (offer.endsAt) {
    const endMs = new Date(offer.endsAt).getTime() + 86_399_999; // inclusive end day
    if (Number.isFinite(endMs) && endMs < now) return false;
  }
  if (branchId && Array.isArray(offer.branchIds) && offer.branchIds.length > 0) {
    if (!offer.branchIds.includes('all') && !offer.branchIds.includes(branchId)) {
      return false;
    }
  }
  return true;
}

export function isProductVisibleInStoreBranch(product: Product, branchId: string): boolean {
  if (!product.active) return false;
  if (product.showInStore === false) return false;
  const effectiveBranches =
    Array.isArray(product.storeBranchIds) && product.storeBranchIds.length > 0
      ? product.storeBranchIds
      : product.branchIds || [];
  return effectiveBranches.includes('all') || effectiveBranches.includes(branchId);
}

export function getProductBranchStock(product: Product, branchId: string): number {
  return product.variants.reduce((sum, v) => sum + Number(v.stockByBranch?.[branchId] ?? 0), 0);
}

export function getVariantBranchStock(variant: ProductVariant, branchId: string): number {
  return Number(variant.stockByBranch?.[branchId] ?? 0);
}

export interface ProductDiscountInfo {
  offer: StoreOffer;
  originalPrice: number;
  discountedPrice: number;
  discountAmount: number;
  discountPercent: number;
}

export function getBestDiscountForProduct(
  product: Product,
  basePrice: number,
  offers: StoreOffer[],
  branchId?: string
): ProductDiscountInfo | null {
  let best: ProductDiscountInfo | null = null;
  for (const offer of offers) {
    if (offer.type !== 'discount' || !isOfferActiveNow(offer, branchId)) continue;
    const matchesProduct =
      (Array.isArray(offer.productIds) && offer.productIds.includes(product.id)) ||
      (offer.categoryId && offer.categoryId === product.categoryId);
    if (!matchesProduct) continue;

    const val = Math.max(0, Number(offer.discountValue || 0));
    if (val <= 0 || basePrice <= 0) continue;

    const rawDiscount = offer.discountType === 'fixed' ? val : (basePrice * val) / 100;
    const discountAmount = Math.min(basePrice, Number(rawDiscount.toFixed(3)));
    const discountedPrice = Math.max(0, Number((basePrice - discountAmount).toFixed(3)));
    const discountPercent = Math.round((discountAmount / basePrice) * 100);

    if (!best || discountAmount > best.discountAmount) {
      best = {
        offer,
        originalPrice: basePrice,
        discountedPrice,
        discountAmount,
        discountPercent,
      };
    }
  }
  return best;
}

export function getProductCombos(productId: string, offers: StoreOffer[], branchId?: string): StoreOffer[] {
  return offers.filter(
    (o) =>
      o.type === 'combo' &&
      isOfferActiveNow(o, branchId) &&
      Array.isArray(o.comboItems) &&
      o.comboItems.some((ci) => ci.productId === productId)
  );
}

export function getComboOriginalTotal(offer: StoreOffer): number {
  return (offer.comboItems || []).reduce(
    (sum, item) => sum + Number(item.unitPrice || 0) * Math.max(1, Number(item.qty || 1)),
    0
  );
}

export function validateCouponCode(
  coupon: StoreCoupon | undefined,
  subtotal: number,
  now = Date.now()
): { valid: boolean; discount: number; message: string } {
  if (!coupon || !coupon.active) {
    return { valid: false, discount: 0, message: 'كود الكوبون غير صالح أو غير مفعّل.' };
  }
  if (coupon.startsAt && new Date(coupon.startsAt).getTime() > now) {
    return { valid: false, discount: 0, message: 'هذا الكوبون لم يبدأ سريانه بعد.' };
  }
  if (coupon.endsAt && new Date(coupon.endsAt).getTime() + 86_399_999 < now) {
    return { valid: false, discount: 0, message: 'انتهت صلاحية هذا الكوبون.' };
  }
  if (coupon.maxUses && coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
    return { valid: false, discount: 0, message: 'تم استنفاد الحد الأقصى لاستخدام هذا الكوبون.' };
  }
  if (subtotal < Number(coupon.minOrderAmount || 0)) {
    return {
      valid: false,
      discount: 0,
      message: `الحد الأدنى لتفعيل هذا الكوبون هو ${coupon.minOrderAmount}.`,
    };
  }
  let rawDiscount =
    coupon.discountType === 'fixed'
      ? Number(coupon.value || 0)
      : (subtotal * Number(coupon.value || 0)) / 100;
  if (coupon.maxDiscountAmount && coupon.maxDiscountAmount > 0) {
    rawDiscount = Math.min(rawDiscount, coupon.maxDiscountAmount);
  }
  const discount = Math.min(subtotal, Math.max(0, Number(rawDiscount.toFixed(3))));
  return { valid: true, discount, message: 'تم تطبيق كوبون الخصم بنجاح.' };
}

export const STORE_ORDER_STATUS_LABELS: Record<StoreOrderStatus, string> = {
  new: 'طلب جديد',
  accepted: 'مقبول',
  preparing: 'قيد التجهيز',
  out_for_delivery: 'خرج للتوصيل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

export const STORE_PAYMENT_METHOD_LABELS: Record<StorePaymentMethodKey, string> = {
  cod: 'الدفع عند الاستلام (نقدي)',
  card_on_delivery: 'بطاقة عند الاستلام',
  knet: 'كي نت / دفع إلكتروني',
  bank_transfer: 'تحويل بنكي',
};

export const STORE_PAYMENT_STATUS_LABELS: Record<'pending' | 'paid' | 'cod', string> = {
  paid: 'مدفوع',
  pending: 'بانتظار الدفع',
  cod: 'عند الاستلام',
};

export function isOnlineInvoicePaid(inv: {
  isOnlineOrder?: boolean;
  onlinePaymentStatus?: string;
  driverCustodyPending?: boolean;
}): boolean {
  if (inv.driverCustodyPending) return false;
  return !inv.isOnlineOrder || inv.onlinePaymentStatus === 'paid';
}

let cachedBuiltInBellUrl: string | null = null;
let activeLoopAudio: HTMLAudioElement | null = null;
let activeLoopSource = '';
let activeLoopFallbackTimer: number | null = null;
let activePreviewAudio: HTMLAudioElement | null = null;
let continuousAlertActive = false;
let audioUnlockAttached = false;
let preferredSoundUrl = '';
let loopAudioUnlocked = false;
let fallbackAudioCtx: AudioContext | null = null;

/**
 * Validate that a custom alert sound is a safe base64 audio data URL.
 */
export function isValidAudioDataUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  return /^data:audio\/[a-z0-9.+-]+;base64,/i.test(url.trim());
}

/**
 * Generate a crisp, unmistakable 16-bit PCM WAV double-bell retail order motif (~2.2s).
 * Using a real WAV data URL played via <audio loop> avoids Web Audio resume/currentTime bugs
 * across Chrome, Safari, Edge, iOS, and Android, and works 100% offline.
 */
function getBuiltInOrderBellWavUrl(): string {
  if (cachedBuiltInBellUrl) return cachedBuiltInBellUrl;
  if (typeof window === 'undefined') return '';

  const sampleRate = 22050;
  const totalDuration = 2.2;
  const numSamples = Math.floor(sampleRate * totalDuration);
  const samples = new Int16Array(numSamples);

  const notes: Array<{ start: number; dur: number; freq: number; amp: number }> = [
    // Distinctive rising retail bell phrase
    { start: 0.0, dur: 0.28, freq: 1046.5, amp: 0.42 }, // C6
    { start: 0.13, dur: 0.3, freq: 1318.51, amp: 0.45 }, // E6
    { start: 0.26, dur: 0.48, freq: 1567.98, amp: 0.5 }, // G6
    // Second crisp attention-grabbing double ring
    { start: 0.72, dur: 0.24, freq: 1318.51, amp: 0.42 }, // E6
    { start: 0.85, dur: 0.56, freq: 1760.0, amp: 0.52 }, // A6
  ];

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const n of notes) {
      if (t >= n.start && t <= n.start + n.dur) {
        const localT = t - n.start;
        const attack = Math.min(1, localT / 0.008);
        const decay = Math.exp(-localT * 5.2);
        const env = attack * decay * n.amp;
        // Fundamental + bright metallic bell overtones
        val +=
          env *
          (0.68 * Math.sin(2 * Math.PI * n.freq * localT) +
            0.22 * Math.sin(2 * Math.PI * n.freq * 2.0 * localT) +
            0.1 * Math.sin(2 * Math.PI * n.freq * 3.0 * localT));
      }
    }
    const clamped = Math.max(-0.98, Math.min(0.98, val));
    samples[i] = Math.round(clamped * 32767);
  }

  const dataByteLen = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataByteLen, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  cachedBuiltInBellUrl = `data:audio/wav;base64,${window.btoa(binary)}`;
  return cachedBuiltInBellUrl;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!fallbackAudioCtx) {
    fallbackAudioCtx = new AudioCtx();
  }
  return fallbackAudioCtx;
}

function unlockAudioContextSilently(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    // 1-sample silent buffer permanently unlocks Web Audio on iOS/Chrome/Safari
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore
  }
}

/**
 * Secondary Web Audio double-bell fallback (also works seamlessly inside strict iframes
 * once any user gesture has unlocked AudioContext).
 */
async function playBuiltInWebAudioBell(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return false;
    const now = ctx.currentTime;
    const notes = [
      { start: 0.0, dur: 0.28, freq: 1046.5, amp: 0.28 },
      { start: 0.13, dur: 0.3, freq: 1318.51, amp: 0.3 },
      { start: 0.26, dur: 0.48, freq: 1567.98, amp: 0.32 },
      { start: 0.72, dur: 0.24, freq: 1318.51, amp: 0.28 },
      { start: 0.85, dur: 0.56, freq: 1760.0, amp: 0.35 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.amp, now + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.03);
    }
    return true;
  } catch {
    return false;
  }
}

function stopLoopFallbackTimer(): void {
  if (activeLoopFallbackTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(activeLoopFallbackTimer);
    activeLoopFallbackTimer = null;
  }
}

function startWebAudioFallbackLoop(): void {
  if (!continuousAlertActive || typeof window === 'undefined') return;
  if (activeLoopFallbackTimer !== null) return;
  void playBuiltInWebAudioBell();
  activeLoopFallbackTimer = window.setInterval(() => {
    if (!continuousAlertActive) {
      stopLoopFallbackTimer();
      return;
    }
    void playBuiltInWebAudioBell();
  }, 2200);
}

function resolveAlertSoundSrc(customDataUrl?: string): string {
  if (isValidAudioDataUrl(customDataUrl)) return customDataUrl!.trim();
  return getBuiltInOrderBellWavUrl();
}

function isAutoplayBlockedError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'NotAllowedError');
}

function ensureSharedLoopAudio(src: string, isDefault: boolean): HTMLAudioElement {
  if (!activeLoopAudio) {
    const audio = new Audio(src);
    audio.loop = true;
    audio.volume = 1.0;
    audio.preload = 'auto';
    audio.addEventListener('error', () => {
      if (!continuousAlertActive) return;
      const curDefault = activeLoopSource === getBuiltInOrderBellWavUrl();
      if (!curDefault) {
        fallbackLoopToDefaultBell();
      } else {
        startWebAudioFallbackLoop();
      }
    });
    activeLoopAudio = audio;
    activeLoopSource = src;
    return audio;
  }

  if (activeLoopSource !== src) {
    activeLoopAudio.pause();
    activeLoopAudio.src = src;
    activeLoopAudio.load();
    activeLoopAudio.loop = true;
    activeLoopAudio.volume = 1.0;
    activeLoopSource = src;
  }
  void isDefault;
  return activeLoopAudio;
}

function unlockLoopAudioElementSilently(): void {
  if (typeof window === 'undefined' || loopAudioUnlocked) return;
  const src = resolveAlertSoundSrc(preferredSoundUrl);
  if (!src) return;
  const audio = ensureSharedLoopAudio(src, src === getBuiltInOrderBellWavUrl());
  if (continuousAlertActive) {
    audio.muted = false;
    tryPlayActiveLoop();
    return;
  }
  audio.muted = true;
  const p = audio.play();
  if (p && typeof p.then === 'function') {
    p.then(() => {
      loopAudioUnlocked = true;
      if (!continuousAlertActive) {
        audio.pause();
        audio.currentTime = 0;
      }
      audio.muted = false;
    }).catch(() => {
      audio.muted = false;
    });
  } else {
    audio.muted = false;
  }
}

function fallbackLoopToDefaultBell(): void {
  if (!continuousAlertActive) return;
  const defaultSrc = getBuiltInOrderBellWavUrl();
  if (defaultSrc && activeLoopSource !== defaultSrc) {
    ensureSharedLoopAudio(defaultSrc, true);
    tryPlayActiveLoop(true);
  } else {
    startWebAudioFallbackLoop();
  }
}

function tryPlayActiveLoop(isDefault = activeLoopSource === getBuiltInOrderBellWavUrl()): void {
  if (!continuousAlertActive || !activeLoopAudio) return;
  activeLoopAudio.muted = false;
  activeLoopAudio.volume = 1.0;
  if (!activeLoopAudio.paused) return;
  activeLoopAudio
    .play()
    .then(() => {
      loopAudioUnlocked = true;
      stopLoopFallbackTimer();
    })
    .catch((err) => {
      if (!continuousAlertActive) return;
      if (isAutoplayBlockedError(err)) {
        // Fallback immediately to pre-unlocked AudioContext if HTMLAudio was blocked!
        startWebAudioFallbackLoop();
        return;
      }
      // Custom sound failed to decode or play -> fall back automatically to the default bell.
      if (!isDefault) {
        fallbackLoopToDefaultBell();
      } else {
        startWebAudioFallbackLoop();
      }
    });
}

function attachAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || audioUnlockAttached) return;
  audioUnlockAttached = true;
  const onGesture = () => {
    unlockAudioContextSilently();
    unlockLoopAudioElementSilently();
    if (continuousAlertActive) {
      tryPlayActiveLoop();
    }
  };
  window.addEventListener('pointerdown', onGesture, { passive: true });
  window.addEventListener('keydown', onGesture, { passive: true });
  window.addEventListener('touchstart', onGesture, { passive: true });
  window.addEventListener('click', onGesture, { passive: true });
}

/**
 * Call early on app mount so the VERY FIRST click/tap anywhere unlocks both the
 * persistent HTMLAudioElement and AudioContext BEFORE any background order arrives.
 */
export function installOrderAlertAutoUnlock(customDataUrl?: string): void {
  if (typeof window === 'undefined') return;
  preferredSoundUrl = customDataUrl && isValidAudioDataUrl(customDataUrl) ? customDataUrl.trim() : '';
  attachAudioUnlockListeners();
}

export function isOrderAlertAudioReady(): boolean {
  return loopAudioUnlocked;
}

export async function unlockOrderAlertAudio(customDataUrl?: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  preferredSoundUrl = customDataUrl && isValidAudioDataUrl(customDataUrl) ? customDataUrl.trim() : '';
  attachAudioUnlockListeners();
  unlockAudioContextSilently();
  unlockLoopAudioElementSilently();
  return playNewOrderSound(customDataUrl);
}

/**
 * Play a one-shot preview of the order alert sound.
 * Always falls back to the built-in default bell if no custom audio file is uploaded
 * or if the uploaded file cannot be decoded/played.
 */
export async function playNewOrderSound(customDataUrl?: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  unlockAudioContextSilently();
  stopPreviewOrderSound();

  const hasCustom = isValidAudioDataUrl(customDataUrl);
  const defaultSrc = getBuiltInOrderBellWavUrl();
  const candidates = hasCustom ? [customDataUrl!.trim(), defaultSrc] : [defaultSrc];

  for (const src of candidates) {
    if (!src) continue;
    try {
      const audio = new Audio(src);
      audio.volume = 1.0;
      audio.loop = false;
      activePreviewAudio = audio;
      await audio.play();
      return true;
    } catch (err) {
      if (isAutoplayBlockedError(err)) {
        return playBuiltInWebAudioBell();
      }
      // Try next candidate (default bell)
    }
  }

  return playBuiltInWebAudioBell();
}

/**
 * Stop any active one-shot preview sound.
 */
export function stopPreviewOrderSound(): void {
  if (activePreviewAudio) {
    activePreviewAudio.pause();
    activePreviewAudio.currentTime = 0;
    activePreviewAudio = null;
  }
}

/**
 * Start a continuous looping alert sound (custom uploaded file if valid, otherwise built-in default bell)
 * until explicitly stopped when all `status === 'new'` orders are accepted/handled.
 */
export function startContinuousOrderAlert(customDataUrl?: string): void {
  if (typeof window === 'undefined') return;
  preferredSoundUrl = customDataUrl && isValidAudioDataUrl(customDataUrl) ? customDataUrl.trim() : '';
  attachAudioUnlockListeners();
  const defaultSrc = getBuiltInOrderBellWavUrl();
  const src = resolveAlertSoundSrc(customDataUrl);
  if (!src) return;
  const isDefault = src === defaultSrc;

  continuousAlertActive = true;
  ensureSharedLoopAudio(src, isDefault);
  tryPlayActiveLoop(isDefault);
}

/**
 * Immediately stop the continuous new-order alert sound.
 */
export function stopContinuousOrderAlert(): void {
  continuousAlertActive = false;
  stopLoopFallbackTimer();
  if (activeLoopAudio) {
    activeLoopAudio.pause();
    activeLoopAudio.currentTime = 0;
  }
}

export function sanitizeWhatsAppDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

/**
 * Only permit http/https URLs for external social profile links.
 */
export function sanitizeSocialUrl(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return '';
  }
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}
