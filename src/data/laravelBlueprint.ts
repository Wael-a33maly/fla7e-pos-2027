export interface BlueprintSection {
  id: string;
  number: string;
  title: string;
  summary: string;
  content: string;
}

export const LARAVEL_BLUEPRINT_SECTIONS: BlueprintSection[] = [
  {
    id: 'db_schema',
    number: '01',
    title: 'الهيكل الكامل لقاعدة البيانات (Landlord + Tenant) MySQL 8',
    summary: 'جداول Landlord وجداول Tenant مع الفهارس المجمّعة وعزل tenant_id واستقلالية باركود التباينات.',
    content: `-- ========================================================
-- 1) LANDLORD TABLES (القاعدة المركزية)
-- ========================================================
CREATE TABLE plans (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  max_branches INT NOT NULL DEFAULT 3,
  max_users INT NOT NULL DEFAULT 15,
  price_monthly DECIMAL(10,3) NOT NULL,
  created_at TIMESTAMP NULL
);

CREATE TABLE tenants (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  slug VARCHAR(80) NOT NULL UNIQUE,
  domain VARCHAR(150) NULL UNIQUE,
  plan_id BIGINT UNSIGNED NOT NULL,
  isolation_mode ENUM('shared_db','separate_db') DEFAULT 'shared_db',
  database_name VARCHAR(100) NULL,
  vapid_public_key TEXT NOT NULL,
  vapid_private_key TEXT NOT NULL,
  status ENUM('active','suspended') DEFAULT 'active',
  subscription_ends_at DATE NOT NULL,
  created_at TIMESTAMP NULL
);

CREATE TABLE subscriptions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tenant_id CHAR(36) NOT NULL,
  plan_id BIGINT UNSIGNED NOT NULL,
  starts_at DATE NOT NULL,
  ends_at DATE NOT NULL,
  status ENUM('active','expired','canceled') DEFAULT 'active',
  INDEX idx_sub_tenant (tenant_id, status)
);

-- ========================================================
-- 2) TENANT TABLES (Shared DB + tenant_id OR Separate DB)
-- ========================================================
CREATE TABLE branches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tenant_id CHAR(36) NOT NULL,
  name VARCHAR(120) NOT NULL,
  code VARCHAR(30) NOT NULL,
  phone VARCHAR(40) NULL,
  printer_ip VARCHAR(45) NULL,
  default_label_template_id BIGINT UNSIGNED NULL,
  active TINYINT(1) DEFAULT 1,
  UNIQUE KEY uq_branch_code (tenant_id, code),
  INDEX idx_branch_tenant (tenant_id)
);

CREATE TABLE categories (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tenant_id CHAR(36) NOT NULL,
  parent_id BIGINT UNSIGNED NULL,
  name VARCHAR(120) NOT NULL,
  sort_order INT DEFAULT 0,
  INDEX idx_cat_tenant_parent (tenant_id, parent_id)
);

CREATE TABLE products (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tenant_id CHAR(36) NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(180) NOT NULL,
  active TINYINT(1) DEFAULT 1,
  INDEX idx_prod_tenant_cat (tenant_id, category_id)
);

-- معرّف مستقل لكل تباين + SoftDeletes لضمان عدم تغير باركود الباقي عند الحذف
CREATE TABLE product_variants (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  variant_uid CHAR(36) NOT NULL UNIQUE,
  tenant_id CHAR(36) NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  unit_id BIGINT UNSIGNED NOT NULL,
  sku VARCHAR(64) NOT NULL,
  barcode VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  cost DECIMAL(12,3) NOT NULL DEFAULT 0,
  price DECIMAL(12,3) NOT NULL DEFAULT 0,
  low_stock_threshold INT DEFAULT 10,
  deleted_at TIMESTAMP NULL,
  UNIQUE KEY uq_variant_barcode (tenant_id, barcode),
  INDEX idx_var_search (tenant_id, sku, barcode)
);

CREATE TABLE shifts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  tenant_id CHAR(36) NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  status ENUM('open','closed') NOT NULL DEFAULT 'open',
  opening_cash DECIMAL(12,3) NOT NULL DEFAULT 0,
  closing_cash DECIMAL(12,3) NULL,
  expected_cash DECIMAL(12,3) NOT NULL DEFAULT 0,
  opened_at TIMESTAMP NOT NULL,
  closed_at TIMESTAMP NULL,
  INDEX idx_shift_lookup (tenant_id, branch_id, status)
);

CREATE TABLE invoices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  tenant_id CHAR(36) NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  shift_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NULL,
  invoice_number VARCHAR(50) NOT NULL,
  type ENUM('sale','return') DEFAULT 'sale',
  status ENUM('completed','held','voided') DEFAULT 'completed',
  net_total DECIMAL(12,3) NOT NULL,
  device_id VARCHAR(80) NOT NULL,
  created_offline TINYINT(1) DEFAULT 0,
  created_at TIMESTAMP NOT NULL,
  UNIQUE KEY uq_inv_num (tenant_id, invoice_number),
  INDEX idx_inv_report (tenant_id, branch_id, created_at)
);`,
  },
  {
    id: 'laravel_structure',
    number: '02',
    title: 'هيكل المجلدات في Laravel 11/12 (Services / Repositories / Policies)',
    summary: 'بنية نظيفة قابلة للتوسع دون تعقيد، تدعم هوستنجر عبر laravel-shared.',
    content: `app/
├── Domain/
│   ├── Tenancy/
│   │   ├── Scopes/TenantScope.php           # Global Scope لعزل tenant_id تلقائياً
│   │   ├── Middleware/ResolveTenant.php     # Subdomain / Domain / Header / Session
│   │   └── Services/TenantProvisioner.php   # Shared DB vs Separate DB + VAPID Gen
│   ├── Sales/
│   │   ├── Services/ShiftService.php        # فرض عدم البيع بدون وردية ومنع تعديل المغلقة
│   │   ├── Services/CheckoutService.php     # Idempotency + Multi-Payment + Stock Lock
│   │   └── Repositories/InvoiceRepository.php
│   ├── Labels/
│   │   ├── Services/ZplGenerator.php
│   │   ├── Services/TsplGenerator.php
│   │   ├── Services/RawSocketPrinter.php    # fsockopen(ip, 9100)
│   │   └── Exporters/BarTenderExporter.php  # CSV / XML / JSON
│   ├── Sync/
│   │   └── Services/OfflineSyncService.php  # معالجة طابور PWA وحل التعارضات
│   └── Notifications/
│       └── Services/TenantWebPushService.php
├── Http/
│   ├── Controllers/Api/V1/                  # Sanctum REST API v1 + OpenAPI
│   ├── Livewire/Pos/Terminal.php            # شاشة البيع عالية الضغط
│   ├── Livewire/Labels/TemplateStudio.php   # محرر السحب والإفلات
│   └── Middleware/VerifyIdempotencyKey.php
├── Policies/
│   ├── ShiftPolicy.php
│   ├── InvoicePolicy.php
│   └── TenantResetPolicy.php                # للسوبر أدمن فقط
└── Jobs/
    ├── DispatchWebPushBatchJob.php
    └── DispatchWebhookJob.php`,
  },
  {
    id: 'rbac_map',
    number: '03',
    title: 'خريطة الصلاحيات (RBAC) وعزل Multi-Tenant',
    summary: 'توزيع الصلاحيات على مستوى كل تبويب وزر وPolicy مع عزل صارم للشركة والفرع.',
    content: `• Super Admin (Landlord):
  - إدارة الشركات (إنشاء/تعليق/نقل لـ Separate DB)، الاشتراكات، إعادة الضبط الانتقائية، مراقبة Push لكل شركة.
• Tenant Admin (مدير الشركة):
  - جميع الفروع والتقارير والإعدادات ومفاتيح API وWebhooks وإدارة المستخدمين داخل شركته فقط.
• Branch Manager (مدير الفرع):
  - رؤية ورديات وفواتير فرعه فقط، المشتريات، المصروفات، الموافقة على المرتجعات، تصميم الملصقات.
• Cashier (الكاشير):
  - فتح/إغلاق ورديته فقط، البيع في شاشة POS، تعليق الفواتير، طباعة الإيصالات والملصقات، مصروفات ورديته.
• Warehouse (أمين المخزن):
  - المنتجات، التباينات، المشتريات، الموردين، طباعة رول الملصقات، تقارير المخزون فقط.
• الحماية المزدوجة:
  - Spatie Permission + TenantScope + Route Middleware + Laravel Policies (يرجع 403 لأي محاولة وصول لـ tenant_id مختلف).`,
  },
  {
    id: 'pwa_strategy',
    number: '04',
    title: 'مخطط PWA والعمل دون اتصال (Offline-First + Sync + Conflicts)',
    summary: 'استراتيجيات Service Worker و IndexedDB (Dexie.js) وطابور المزامنة وحل التعارضات.',
    content: `1. Service Worker Caching:
   - App Shell + CSS/JS + Cairo Fonts + Icons -> Cache-First (Pre-cached).
   - /api/v1/products, categories, units, paymentMethods -> Stale-While-Revalidate.
   - /api/v1/shifts, sales, reports -> Network-First مع Fallback لـ IndexedDB.
2. IndexedDB (Dexie.js):
   - جداول محلية: products, variants, categories, units, paymentMethods, shifts, invoices, notifications, syncQueue.
3. طابور المزامنة (Sync Queue):
   - كل عملية أوفلاين (فاتورة / وردية محلية) تُخزن مع UUID v4 + device_id + created_at.
   - عند عودة navigator.onLine أو عبر Background Sync API، تُرسل إلى POST /api/v1/sync.
4. منع التكرار وحل التعارضات:
   - الخادم يتحقق من Idempotency-Key (UUID) ويرفض التكرار.
   - قاعدة "الخادم هو المصدر النهائي": إذا أُغلقت الوردية على الخادم قبل وصول فاتورة أوفلاين، تُحفظ الفاتورة بحالة conflict وتُسجل في جدول sync_conflicts لمراجعتها دون المساس بأرصدة الوردية المغلقة.`,
  },
  {
    id: 'push_notifications',
    number: '05',
    title: 'مخطط الإشعارات الفورية (VAPID per Tenant + Lifecycle)',
    summary: 'عزل مفاتيح VAPID لكل شركة، دورة حياة الاشتراك، وService Worker Push Handler.',
    content: `• توليد مفاتيح VAPID مستقلة عند إنشاء كل Tenant عبر minishlink/web-push.
• طلب إذن الإشعارات بعد أول تسجيل دخول عبر شريط هادئ غير مزعج.
• حفظ PushSubscription (endpoint, p256dh, auth) في جدول push_subscriptions مربوطاً بـ tenant_id + user_id + branch_id.
• عند وقوع الحدث (فتح/إغلاق وردية، نفاد مخزون، فشل مزامنة، مصروف مرتفع، مرتجع، تنبيه أمني):
  - التحقق من جدول push_rules للشركة + صلاحية المستخدم + الفرع.
  - الإرسال عبر Laravel Queue (أو Cron Batch كل دقيقة على هوستنجر المشترك).
• داخل sw.js: استقبال حدث push وعرض الإشعار بـ dir: 'rtl' مع أزرار الإجراءات (Deep Link).`,
  },
  {
    id: 'labels_bartender',
    number: '06',
    title: 'مخطط نظام الملصقات المتقدم (ZPL / EPL / TSPL / BarTender)',
    summary: 'بنية JSON لقالب السحب والإفلات ومحركات التوليد والطباعة المباشرة.',
    content: `• بنية القالب (JSON Schema):
  - أبعاد الورقة (width_mm, height_mm, columns, rows, gap_x_mm, gap_y_mm, dpi: 203|300).
  - مصفوفة elements: { id, type, dynamic_field, barcode_format, x_mm, y_mm, w_mm, h_mm, font, size_pt, align, rotation }.
• محركات التوليد في PHP:
  - ZPL II: ^XA ^CI28 ^PW... ^FOx,y ^BC... ^FD... ^PQcopies ^XZ
  - TSPL: SIZE / GAP / CODEPAGE UTF-8 / TEXT / BARCODE / PRINT
  - EPL: N / q / Q / A / B / P
  - ESC/POS: حزم ثنائية للإيصالات والملصقات.
• منافذ الطباعة:
  - WebUSB API من المتصفح، QZ Tray للطباعة الصامتة، أو TCP Socket إلى IP:9100 عبر الخادم.
• تكامل BarTender:
  - تصدير CSV (UTF-8 BOM) و XML متوافقين مباشرة مع BarTender Data Source.`,
  },
  {
    id: 'external_api',
    number: '07',
    title: 'مخطط واجهة API الخارجي (/api/v1 + Sanctum + OpenAPI)',
    summary: 'نقاط النهاية، الحماية، Rate Limiting، Idempotency، و Webhooks الموقّعة.',
    content: `• المسار الأساسي: /api/v1 (مع دعم /api/v2 مستقبلاً).
• المصادقة: Laravel Sanctum Bearer Token مربوط بـ tenant_id + branch_id + scopes.
• Middleware Pipeline: auth:sanctum -> throttle:api-tenant -> resolve.tenant -> check.permission -> idempotency.
• Endpoints:
  - POST /api/v1/auth/login | /logout | /refresh
  - GET /api/v1/tenants/current | /branches
  - CRUD /api/v1/products | /categories | /units | /customers
  - POST /api/v1/shifts/open | /shifts/{id}/close
  - POST /api/v1/sales (يتطلب Idempotency-Key)
  - POST /api/v1/sync (دُفعات الأوفلاين)
  - POST /api/v1/labels/render (ZPL/TSPL)
  - GET /api/v1/reports/sales|inventory|pnl
• التوثيق التلقائي: l5-swagger على /api/documentation.`,
  },
  {
    id: 'packages',
    number: '08',
    title: 'حزم Composer و JavaScript المطلوبة',
    summary: 'الحزم المعتمدة المتوافقة كلياً مع PHP 8.2+ واستضافة هوستنجر المشتركة.',
    content: `# Composer (PHP 8.2+ / Laravel 11-12)
composer require livewire/livewire
composer require stancl/tenancy
composer require laravel/sanctum
composer require spatie/laravel-permission
composer require picqer/php-barcode-generator
composer require laravel-notification-channels/webpush
composer require darkaonline/l5-swagger
composer require mike42/escpos-php

# JavaScript (تُبنى محلياً وتُرفع إلى public/build دون الحاجة لـ Node على هوستنجر)
npm install dexie jsbarcode qrcode chart.js sortablejs qz-tray`,
  },
  {
    id: 'hostinger_deploy',
    number: '09',
    title: 'خطة النشر التفصيلية على هوستنجر المشترك (Shared Hosting)',
    summary: 'خطوات الرفع بدون VPS أو root عبر laravel-shared و hPanel Cron Jobs.',
    content: `1. بناء أصول الواجهة محلياً: npm run build -> يولّد public/build (لا حاجة لـ Node.js على الخادم).
2. هيكل المجلدات على هوستنجر:
   - /home/u123456/mizan-core/   (ملفات Laravel و .env و vendor)
   - /home/u123456/public_html/  (محتويات مجلد public فقط مع تعديل مسار index.php إلى ../mizan-core/)
3. إعداد .env:
   - APP_ENV=production، APP_DEBUG=false، SESSION_DRIVER=database، CACHE_STORE=database، QUEUE_CONNECTION=database.
   - إعدادات MySQL 8 من hPanel + مفاتيح VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY.
4. تشغيل الترحيل: عبر SSH في hPanel (متاح في هوستنجر Business/Premium):
   - php artisan migrate --force
   - php artisan config:cache && php artisan route:cache && php artisan view:cache
5. إعداد Cron Jobs في hPanel (كل دقيقة):
   - * * * * * cd /home/u123456/mizan-core && php artisan schedule:run >> /dev/null 2>&1
   - داخل Kernel/Console: تشغيل queue:work --stop-when-empty لإرسال Push المجمّع وWebhooks، وتنظيف السجلات، والنسخ الاحتياطي.
6. تفعيل SSL (HTTPS) مجاني من hPanel (إلزامي لعمل Service Worker و Web Push و WebUSB).`,
  },
  {
    id: 'acceptance_tests',
    number: '10',
    title: 'قائمة اختبارات القبول (Acceptance Tests) للمراحل 0–14',
    summary: 'معايير التحقق الصارمة لضمان جاهزية النظام تحت ضغط الهايبرماركت.',
    content: `[✓] المرحلة 1–2 (Tenancy & RBAC): محاولة وصول مستخدم شركة A لبيانات شركة B عبر API تعيد HTTP 403.
[✓] المرحلة 4 (الباركود المستقل): حذف التباين الأول من منتج لا يغيّر باركود التباين الثاني إطلاقاً.
[✓] المرحلة 5 (الورديات ونقطة البيع):
    - منع البيع قبل فتح وردية (يُقبل الرصيد الافتتاحي 0).
    - التوزيع التلقائي للدفع المتعدد: صافي 10 -> نقدي 10 -> إدخال 2 كي نت -> يصبح النقدي 8 تلقائياً.
    - محاولة تعديل أو إضافة فاتورة على وردية مغلقة تفشل برفض صريح.
[✓] المرحلة 9 (الملصقات): معاينة السحب والإفلات تطابق مخرجات ZPL/TSPL وتُصدّر ملف BarTender CSV/XML صحيح.
[✓] المرحلة 10 (PWA & Offline): قطع الاتصال -> فتح وردية محلية -> إصدار 5 فواتير -> إغلاق المتصفح وفتحه -> عودة الإنترنت -> مزامنة تلقائية ومنع تكرار UUID.
[✓] المرحلة 11 (Push): استلام إشعار فتح الوردية ونفاد المخزون على الجهاز المشترك مع عزل VAPID لكل شركة.
[✓] المرحلة 12 (API): تجاوز حد الطلبات يعيد 429، وتكرار نفس Idempotency-Key يعيد الفاتورة دون إنشاء نسخة مكررة.`,
  },
];
