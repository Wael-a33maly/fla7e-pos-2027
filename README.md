# ميزان POS / A33maly — دليل التشغيل والتطوير

نظام متكامل لنقاط البيع (POS)، إدارة المخزون والمستودعات، المحاسبة والفواتير، المتجر الإلكتروني، وإدارة السائقين والمناديب متعدد الفروع، يعمل بوضع الاتصال وعدم الاتصال (PWA + Dexie) مع خادم Node.js/Express ومزامنة اختيارية مع MySQL.

- **صور المنتجات المتعددة (Multi-Image Product Gallery):** يدعم كل منتج `1–5` صور (`imageUrls` مع `imageUrl` كصورة رئيسية) مضغوطة محلياً بتدرج متكيف (`800px / 0.75` لأول 25 صورة، ثم `600px / 0.62`، ثم `512px / 0.45` عند الاقتراب من `7.5 MB`).
  > ⚠️ **تحذير سعة المزامنة (10 MB):** نظراً لمزامنة الكتالوج عبر `/api/v1/tenant-state` بسقف `10 MB`، يفرض النظام حداً أقصى **`100` صورة أو `7.5 MB`** لكل منشأة (مع تحذير مبكر عند `80%`) لترك هامش أمان `2.5 MB` لفواتير البيع والمشتريات. للكتالوجات الكبيرة جداً (`100+` صورة) يُخطَّط لاحقاً للانتقال إلى `delta sync` بعد النشر.

> **مرجع الأمان التفصيلي:** راجع [`SECURITY.md`](./SECURITY.md) لتفاصيل الضوابط الأمنية، قائمة الـ commits، المخاطر المتبقية، وسياسة المراجعة الدورية.

---

## 1. متطلبات النظام

- **Node.js:** إصدار `>= 20 LTS` (يدعم `--experimental` / ESM و`fetch` المدمج).
- **مدير الحزم والتشغيل:** `bun` (المُستخدم في المستودع مع `bun.lock`) أو `npm`.
- **قاعدة البيانات:** تخزين ملف محلي افتراضياً (`data/mizan-store.json`) مع دعم اختياري لخادم **MySQL** عبر `mysql2`.
- **المنافذ:** يعمل الخادم على المنفذ `3000` افتراضياً (`PORT=3000`) ويجب تقديم الإنتاج خلف **HTTPS** (لعمل كوكي التحديث `Secure; HttpOnly; SameSite=None; Partitioned`).

---

## 2. الإعداد المحلي (Local Development)

```bash
# 1) استنساخ المستودع والانتقال للمجلد
git clone <repo-url>
cd <project-dir>

# 2) تثبيت الاعتمادات
bun install   # أو: npm install

# 3) إنشاء ملف البيئة من القالب دون كتابة أسرار داخل Git
cp .env.example .env

# 4) تشغيل بيئة التطوير (Express + Vite على المنفذ 3000)
npm run dev
```

- فحص الأنواع: `npm run lint` (`tsc --noEmit`)
- فحص ثغرات الحزم: `bun audit`

---

## 3. متغيرات البيئة الستة

يعتمد النظام على 6 متغيرات أمنية وتشغيلية موثّقة في [`.env.example`](./.env.example) (التفاصيل الأمنية الكاملة في [`SECURITY.md`](./SECURITY.md)):

| المتغير | Dev | Staging | Production | الوظيفة باختصار |
|---|---|---|---|---|
| `SECURITY_HARDENING` | `true` | `true` | `true` | تفعيل التحقق الصارم وصلاحية الجلسات. |
| `SECURITY_LEGACY_MODE` | `false` | `false` | `false` | إيقاف وضع التوافق القديم غير المصادق. |
| `SECURITY_STRICT_AUTH` | `true` | `true` | `true` | إلزامية المصادقة على المسارات المحمية. |
| `SESSION_TTL_MINUTES` | `60` | `60` | `60` | مهلة انتهاء الجلسة النشطة بالدقائق قبل التحديث التلقائي. |
| `CSP_REPORT_ONLY` | `false` | `false` | `false` | تفعيل سياسة أمان المحتوى (CSP) بوضع الإلزام؛ ويمكن ضبط `true` مؤقتاً للتراجع عند الطوارئ. |
| `ALLOW_RUNTIME_BUILD` | `false` | `false` | `false` | تعطيل البناء الحي على الخادم؛ يُحمَّل `dist/` الجاهز فقط. |

> **أول إقلاع إنتاجي بقاعدة مستخدمين فارغة:** يكتب الخادم كلمة مرور المدير الأولية إلى `/tmp/initial-admin-password.txt` بصلاحيات `0600` بدلاً من طباعتها في السجلات؛ اقرأها، سجّل الدخول، غيّرها فوراً، ثم احذف الملف.

---

## 4. البناء والنشر (Build, Staging & Production)

### البناء المسبق (Pre-build)
```bash
bun run build   # أو: npm run build
npm run lint
```
تأكد من وجود مخرجات `dist/` المحدّثة وعدم وجود أي أسرار أو PINs افتراضية داخلها.

### التشغيل في Staging و Production
```bash
NODE_ENV=production npm run start
```
1. انشر أولاً على بيئة **Staging** وتحقق من فحص الصحة العام (`GET /api/v1/health/public` ← `{"ok":true}`)، وتسجيل الدخول، ونقطة البيع، واستعادة النسخة الاحتياطية، والمزامنة.
2. أنشئ نسخة احتياطية قبل أي ترقية إنتاجية.
3. شغّل خلف HTTPS مع إبقاء `app.set('trust proxy', 1)` في `server.ts` (الإعداد المعتمد لاستضافة Hostinger خلف Apache/Passenger؛ راجع قسم `Trust Proxy` أدناه).
4. راجع قائمة التحقق الكاملة قبل وبعد النشر في [`SECURITY.md`](./SECURITY.md).

---

## 4.1 إعداد الوكيل العكسي (`Trust Proxy`)

يضبط التطبيق في `server.ts` القيمة `app.set('trust proxy', 1)` لتحديد عنوان IP الحقيقي للعميل بدقة في `req.ip` وعزل عدادات `rateLimiter` و`pinRateLimiter`:

- **البيئة المستهدفة (Hostinger Shared Hosting — Node.js خلف Apache/Passenger):** القيمة الصحيحة هي **`1`** (الافتراضية الحالية — لا تغيّرها)، لأن Passenger/Apache يمرّر طلب العميل عبر طبقة وكيل عكسي واحدة موثوقة.
- **متى تُرفع القيمة إلى `2`؟** فقط إذا أضفت طبقة CDN/Proxy ثانية أمام Hostinger (مثل تفعيل **Cloudflare** في وضع Proxy أمام خادم Hostinger)، بحيث تمر الترويسة `X-Forwarded-For` عبر وكيلين موثوقين.
- **تحذير أمني:** **يُمنع استخدام `app.set('trust proxy', true)`** في الإنتاج؛ لأن `true` يثق بجميع الوكلاء بلا حدود ويسمح بتزوير ترويسة `X-Forwarded-For` وتجاوز حظر Rate Limiting.
- **التحقق بعد النشر:**
  1. أرسل طلباً من جهازك أو عبر `curl` وتحقق من أن `req.ip` يطابق عنوان IP العام الفعلي لجهازك (وليس `127.0.0.1` أو IP الوكيل الداخلي).
  2. شغّل فحص عزل Rate Limiting (`C4_trust_proxy_independent_rl` ضمن `npm run test:security` في بيئة Staging) للتأكد من حظر IP المخالف دون التأثير على بقية المستخدمين.

---

## 4.2 النشر الآلي على Hostinger Shared Hosting (دون بناء على الخادم)

لتجنّب قيود الخيوط (`EAGAIN`) في CloudLinux LVE أثناء `vite build`، يتم بناء الحزمة محلياً ورفعها جاهزة:

1. **تحضير الحزمة محلياً:**
   ```bash
   npm run build:hostinger
   ```
   ينتج ملف `a33maly-hostinger-YYYY-MM-DD.zip` يحتوي على `dist/` المبنية، `server.js` المجمّع، `app.js`، ملف `package.json` إنتاجي خفيف (بدون `vite` أو حزم Rust/Oxide)، مخطط MySQL، و`.env.example` (ومستبعد منه `node_modules/` و`src/` و`index.html` التطويري).

2. **الإعداد في لوحة hPanel:**
   - أنشئ **Subdomain مستقل** (وليس مجلداً فرعياً) وفعّل **SSL (HTTPS)**.
   - أنشئ قاعدة بيانات **MySQL** واحفظ الاسم والمستخدم وكلمة المرور.
   - ارفع ملف الـ ZIP وفكّه في مجلد الـ Subdomain، ثم من **Advanced ← Node.js** أنشئ تطبيق **Node 22** (Startup file: `server.js`، Mode: `Production`) واضغط **Run NPM Install** ثم **Start**.

3. **معالج التنصيب التلقائي (`SetupWizard`):**
   - افتح رابط الـ Subdomain في المتصفح: يفحص المعالج الجاهزية (`distBuilt`, `server.js`, `HTTPS`, Subdomain)، يجرّب `localhost` ثم يحوّل تلقائياً إلى `127.0.0.1` لـ MySQL عند الحاجة، ويكتب `.env` كاملاً بمتغيرات الأمان الستة تلقائياً مع إشعار Passenger بإعادة التحميل عبر `tmp/restart.txt`.

4. **التحقق من النشر عن بُعد (دون الحاجة إلى `curl localhost` داخل LVE):**
   ```bash
   npm run verify:deploy -- https://pos.yourdomain.com
   ```

---

## 5. الاختبارات (Automated Security & Smoke Tests)

مع تشغيل الخادم على `http://localhost:3000`:

```bash
npm run test:security
npm run verify:deploy -- http://localhost:3000
```

يشغّل هذا السكربت (`tests/security.mjs`) حزمة التحقق من المصادقة، تصفية `/bootstrap` حسب الدور، حدود حجم الطلبات بعد المصادقة، فحص انتهاء الجلسة على `/sales` و`/sync`، تقييد `branch_manager`، ترويسات `helmet`/`CSP`، وعزل حدود المعدل خلف الوكيل.

---

## 6. المراقبة والصيانة الدورية

- **سجلات الخادم (Logs):** راقب أحداث الأمان بصيغة JSON (`type: "security_event"`) مثل `login_session_unauthorized` و`unauthorized_write_attempt` و`runtime_build_blocked`.
- **سياسة CSP:** تعمل السياسة حالياً بوضع الإلزام (`CSP_REPORT_ONLY=false`). إذا ظهرت أي مخالفة حقيقية بعد تكامل خارجي جديد يمكنك التراجع مؤقتاً عبر `CSP_REPORT_ONLY=true` لحين تحديث التوجيهات.
- **فحص التبعيات:** نفّذ `bun audit` كل 3 أشهر (أو عند صدور تحذيرات حرجة) وفق خطة المتابعة في [`SECURITY.md`](./SECURITY.md).
- **فحص صحة قاعدة البيانات للإدارة:** عبر `GET /api/v1/db/health` (يتطلب جلسة `super_admin` أو `tenant_admin`).

---

## 7. التراجع السريع (Rollback)

في حال رصد خلل بعد النشر:

```bash
git log --oneline -n 15
git revert <commit-hash>
bun run build
```

ثم أعد تشغيل الخدمة وتحقق من `GET /api/v1/health/public` و`npm run test:security`. لتفاصيل إجراءات التراجع والطوارئ راجع [`SECURITY.md`](./SECURITY.md).
