# إشعارات Web Push (VAPID) و PWA و Service Worker

- **Manifest**: `public/manifest.webmanifest` (عربي RTL، وضع `standalone`، أيقونات `any` و`maskable`).
- **Service Worker**: `public/sw.js` (JavaScript نقي بدون تبعيات) يوفّر:
  - Cache-First للأصول الثابتة.
  - Network-First مع بديل `/offline.html` للصفحات.
  - Stale-While-Revalidate لمسارات القراءة `/api/v1/{products,categories,units,settings,customers}`.
  - Network-Only لعمليات الكتابة والبث الحي.
  - `push` و`notificationclick` و`pushsubscriptionchange`.
  - Background Sync (`sync-state-patch`).
- **VAPID**: توليد مفاتيح EC P-256 عبر `crypto` المدمج في Node.js وتشفير المفتاح الخاص بـ `AES-256-GCM`.
- **محرك القواعد**: 10 قواعد افتراضية في `DEFAULT_P6_PUSH_RULES` قابلة للتفعيل والتخصيص من لوحة الإشعارات.
