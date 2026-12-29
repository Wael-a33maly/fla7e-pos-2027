# SECURITY.md — دليل الأمان والمخاطر المتبقية والنشر (A33maly / ميزان POS)

يُوثّق هذا الملف حزمة الإصلاحات الأمنية المطبّقة على فرع `security-hardening`، والمخاطر المتبقية، وخطة المتابعة الدورية، وإجراءات النشر والتراجع الآمن، ومتغيرات البيئة النهائية.

---

## 1. ملخص الـ Commits الأمنية (14 Commit أساسي + إصلاح الإقلاع البارد)

| # | Commit | الوصف | ما يحمي / التأثير الأمني |
|---|---|---|---|
| 1 | `d8b9745` | `baseline: Priority 1 applied` | فرض التحقق من PIN في `POST /api/v1/auth/login-session`، إضافة `POST /api/v1/auth/refresh-session` مع كوكي `HttpOnly/Secure/SameSite=None/Partitioned` (`mizan_rt`)، إضافة `canRefresh` في `session-status`، قراءة متغيرات بيئة الأمان، وإصلاح سباق `PUT /api/v1/role-templates`. |
| 2 | `b83331d` | `security(bootstrap): protect /bootstrap and add /bootstrap/public` | حماية `GET /api/v1/bootstrap` بجلسة موثقة لمنع تسريب بيانات النظام والمستخدمين، وتوفير `GET /api/v1/bootstrap/public` ببيانات عامة فقط دون أي PIN أو أسرار. |
| 3 | `57a0e18` | `security(tenants): protect tenants listing` | منع كشف قائمة الشركات (`GET /api/v1/tenants`) للزوار غير المصرح لهم مع إبقاء المسار العام المحدود `/api/v1/tenants/public`. |
| 4 | `01b5804` | `security(store-orders): require auth` | اشتراط جلسة موثقة للوصول إلى طلبات المتجر (`GET /api/v1/store/orders`) لمنع تسريب بيانات العملاء والطلبات. |
| 5 | `cbf19d7` | `security(events): protect SSE stream` | حماية بث الأحداث اللحظية (`GET /api/v1/events`) بالتحقق من الجلسة لمنع التنصت على تحديثات الشركة. |
| 6 | `3476378` | `security(products): protect + hide cost for non-managers` | اشتراط المصادقة على `GET /api/v1/products`، وحذف حقول التكلفة (`cost` / `costPrice`) تلقائياً لغير المديرين (مثل الكاشير). |
| 7 | `7e34dd0` | `security(tenant-state): enforce RBAC on write operations` | تطبيق صلاحيات RBAC على `PUT /api/v1/tenant-state` بحيث لا يتمكن غير المصرح لهم (مثل الكاشير) من تعديل مفاتيح حساسة مثل `users` أو `branches` أو الإعدادات الإدارية. |
| 8 | `ce82cd1` | `security(seed): remove hardcoded PINs from production bundle` | إزالة رموز PIN الافتراضية من مخرجات البناء النهائية (`dist/`) عبر إزالة الشيفرة الميتة في الإنتاج (`import.meta.env?.PROD`). |
| 9 | `f020db5` | `security(headers): add helmet with report-only CSP` | تفعيل `helmet` وإضافة ترويسات الحماية الأساسية (`X-Content-Type-Options: nosniff`، `Referrer-Policy`) مع سياسة `Content-Security-Policy-Report-Only` قابلة للضبط عبر `CSP_REPORT_ONLY`. |
| 10 | `b93bd84` | `security(body-limit): reduce JSON limit and isolate uploads` | تقليل حد حمولة JSON العام (إرجاع `413` للطلبات الزائدة) وعزل المسارات التي تحتاج حجماً أكبر (مثل شعارات base64 والنسخ الاحتياطي والمزامنة) بحد مخصص `10mb`. |
| 11 | `e7b9cdc` | `security(crypto): replace Math.random with crypto for security-sensitive IDs` | استبدال `Math.random()` بوحدة `crypto` في المعرفات والرموز الحساسة أمنياً (عدد مطابقات `Math.random` في `server.ts` يساوي `0`). |
| 12 | `4c72bf3` | `security(hosting): disable runtime build in production` | تعطيل البناء المباشر على الخادم في `GET /api/v1/hosting/package.zip` ما لم يُفعّل `ALLOW_RUNTIME_BUILD=true` صراحةً (يرجع `503`)، مع إتاحة `GET /api/v1/hosting/download-prebuild` لتحميل البناء الجاهز `dist/`. |
| 13 | `7e96539` | `security(deps): fix unzipper vulnerability and verify dynamic exceljs` | معالجة ثغرة `unzipper` عبر تجاوز الإصدار (`override: ^0.12.5`) والتحقق من عمل الاستيراد الديناميكي لمكتبة `exceljs`. |
| 14 | `cfcf01d` | `fix(security): preserve 413/400 status and remove upgrade-insecure-requests from report-only CSP` | الحفاظ على رمزي الحالة `413` و`400` في معالج أخطاء Express العام، وإزالة `upgrade-insecure-requests` من سياسة CSP Report-Only لمنع خطأ المتصفح في لوحة الكونسول. |
| 15 *(إصلاح إضافي بعد الـ 14)* | `de22eea` | `fix(auth): check session-status canRefresh on cold boot to prevent 401 console error` | منع طلب `POST /api/v1/auth/refresh-session` العشوائي عند الإقلاع البارد بدون `sessionId`؛ يتم فحص `session-status` أولاً وإعادة `200 { valid: false, reason: 'no_session', canRefresh }` دون إطلاق خطأ `401` في وحدة التحكم. |

---

## 2. المخاطر المتبقية (4 ثغرات `moderate` — بدون `High` أو `Critical`)

نتيجة فحص `bun audit` الحالية: **0 Critical · 0 High · 4 Moderate**. جميعها تبعيات انتقالية (transitive) ضمن سلاسل `vite-plugin-pwa` (وقت البناء فقط) و`exceljs` (تصدير/استيراد Excel داخلي):

1. **`glob` (`@11.1.0`, `@7.2.3`) — GHSA-3g3m-2fjr-6pw4**
   - السلسلة: `vite-plugin-pwa > workbox-build > glob` و `exceljs > archiver > archiver-utils > glob`.
   - الوصف: تجاوز إلغاء `AbortSignal` قد يسمح باستمرار قراءة نظام الملفات بعد انتهاء المهلة (`>=9.0.0 <13.0.7`).
   - سبب الإبقاء: لا تُستخدم أنماط `glob` من مدخلات مستخدم خارجي، والتحديث القسري قد يكسر توافق `exceljs` و`workbox-build`.
2. **`minimatch` (`@5.1.9`, `@10.2.6`, `@3.1.5`) — GHSA-g3hv-75wg-m249**
   - السلسلة: `vite-plugin-pwa > workbox-build > glob > minimatch` و `exceljs > archiver > archiver-utils > glob > minimatch`.
   - الوصف: احتمال رفض الخدمة (DoS) عبر تضخيم `globparts` (`>=7.0.0 <11.0.1`).
   - سبب الإبقاء: تبعية داخلية غير معرضة لمدخلات المستخدم النهائي.
3. **`minimatch` (`@5.1.9`, `@10.2.6`, `@3.1.5`) — GHSA-c859-jr93-m5j4**
   - السلسلة: نفس السلسلة أعلاه.
   - الوصف: عدم تطابق ناتج `minimatch.escape()` مع المدخل الحرفي (`>=7.4.0 <=11.0.7`).
   - سبب الإبقاء: لا يعتمد التطبيق على `minimatch.escape()` لفرض قيود أمنية.
4. **`uuid` (`@8.3.2` داخل `exceljs`؛ التبعية المباشرة `@14.0.3` محدّثة) — GHSA-w5hq-g745-h8pq**
   - السلسلة: `exceljs > uuid`.
   - الوصف: غياب فحص حدود المخزن المؤقت (buffer bounds check) في `v3/v5/v6` عند تمرير `buf` يدوياً (`<11.1.1`).
   - سبب الإبقاء: تبعية فرعية قديمة مثبّتة داخل `exceljs` ولا يستقبل التطبيق مخزناً مؤقتاً (`buf`) من المستخدم لتوليد UUID.

---

## 3. خطة المتابعة الدورية (كل 3 أشهر)

تُنفّذ المراجعة الأمنية كل **90 يوماً** (أو فوراً عند صدور ثغرة `High`/`Critical`):

1. تشغيل `bun audit` (أو `npm audit`) ومراجعة أي تحديثات متوافقة لـ `exceljs` و`vite-plugin-pwa` و`helmet` و`express`.
2. التحقق من سجل المتصفح وترويسة `Content-Security-Policy` المُلزِمة (`CSP_REPORT_ONLY=false`)؛ وفي حال إضافة تكامل خارجي جديد يمكن التحقق مؤقتاً عبر `CSP_REPORT_ONLY=true`.
3. مراجعة `dist/` للتأكد من خلو حزمة الواجهة من أي PIN أو أسرار، وفحص `git status` لمنع حفظ ملفات بيانات أو أسرار.
4. إعادة تشغيل اختبارات الأمان الـ 30 وفحص المتصفح (Playwright) للتأكد من `0` أخطاء `console` أو طلبات `>= 400` غير مقصودة.
5. تدوير مفاتيح API/التكاملات وكلمات مرور المديرين عند الحاجة.

---

## 4. إجراءات النشر الآمنة (Deployment Checklist)

1. ضبط متغيرات البيئة الـ 6 في بيئة الاستضافة قبل التشغيل (انظر القسم 6 أدناه).
2. بناء الواجهة مسبقاً خارج الخادم الإنتاجي عبر:
   ```bash
   npm run build
   ```
3. التحقق من فحص الأنواع (`npm run lint`) ونجاح البناء وعدم وجود مفاتيح أو رموز PIN في `dist/`.
4. إبقاء `ALLOW_RUNTIME_BUILD=false` في الإنتاج، واستخدام `/api/v1/hosting/download-prebuild` عند الحاجة لتحميل حزمة `dist/` الجاهزة.
5. تشغيل الخادم خلف HTTPS (ضروري لعمل الكوكي `Secure; HttpOnly; SameSite=None; Partitioned`).
6. التحقق بعد النشر من:
   - `GET /api/v1/health` يرجع `200`.
   - `GET /api/v1/bootstrap` بدون مصادقة يرجع `401`.
   - `GET /api/v1/bootstrap/public` يرجع `200` بدون أي حقول `pinCode`/`pinHash`.
   - `GET /api/v1/hosting/package.zip` يرجع `503`.
   - تحميل الصفحة الرئيسية و`/store` بمتصفح نظيف يسجّل `0` أخطاء في وحدة التحكم.

---

## 5. خطة التراجع (Rollback Plan — `git revert`)

في حال ظهور مشكلة إنتاجية بعد دمج أو نشر أي commit أمني:

1. **التراجع عن commit محدد** (الخيار الموصى به للحفاظ على السجل وعدم حذف عمل الآخرين):
   ```bash
   git log --oneline -n 20
   git revert <commit-hash>
   npm run build
   ```
   ثم إعادة تشغيل الخادم.
2. **التراجع المؤقت عن إعداد سياسة CSP أو البناء المباشر** (دون تعديل الكود):
   - تفعيل وضع التقرير فقط: `CSP_REPORT_ONLY=true`.
   - إرجاع مهلة الجلسة أو ضبط التشدد عند الحالات الطارئة فقط وبموافقة مسؤول النظام.
3. **ملاحظة حرجة:** لا يُنصح بالعودة إلى وضع تعطيل التحقق من PIN أو فتح مسار `/api/v1/bootstrap` بدون مصادقة إلا كإجراء إنقاذ مؤقت ولمدة قصيرة مع عزل الخادم خلف شبكة داخلية.

---

## 6. قائمة متغيرات البيئة النهائية (6 متغيرات)

| المتغير | القيمة الموصى بها في الإنتاج | الوظيفة |
|---|---|---|
| `SECURITY_HARDENING` | `true` | تفعيل طبقة التحقق الأمني المشدد وصلاحية الجلسات (`!== 'false'`). |
| `SECURITY_LEGACY_MODE` | `false` | إبقاء الوضع القديم معطلاً (`=== 'true'` يفعّله للطوارئ فقط). |
| `SECURITY_STRICT_AUTH` | `true` | فرض المصادقة الصارمة على المسارات الحساسة (`!== 'false'`). |
| `SESSION_TTL_MINUTES` | `60` | مدة صلاحية الجلسة النشطة بالدقائق قبل الحاجة لتجديدها عبر كوكي التحديث. |
| `CSP_REPORT_ONLY` | `false` | تفعيل سياسة CSP بوضع الإلزام (`Content-Security-Policy`)؛ ويمكن التراجع فوراً لوضع المراقبة بضبط `true` عند الطوارئ. |
| `ALLOW_RUNTIME_BUILD` | `false` | تعطيل تنفيذ البناء المباشر على الخادم في `/api/v1/hosting/package.zip`. |

> تحذير: لا تحفظ أي أسرار أو كلمات مرور أو مفاتيح API داخل المستودع أو في `.env.example`.

---

## 7. تعليمات للمستخدمين

بعد تطبيق هذا التحديث الأمني:
- **قد يُطلب من كل مستخدم تسجيل الدخول مرة واحدة فقط** برمز PIN الخاص به بعد تحديث التطبيق، لأن الجلسات القديمة المخزنة محلياً بدون كوكي تحديث صالح (`mizan_rt`) لن تُقبل تلقائياً.
- بعد تسجيل الدخول الأول، سيتم حفظ الجلسة وتجديدها تلقائياً بسلاسة طوال فترة العمل المحددة، مع طرد الجلسات المنسوخة أو المسجل دخولها من جهاز آخر لحماية الحسابات.
- **ملاحظة للمدير العام:** تأكد من تغيير أي رموز PIN أو كلمات مرور افتراضية من داخل شاشة إدارة المستخدمين بعد أول دخول في بيئة الإنتاج.

---

## 8. Conditions Closed — Post-Review Remediation

تم إغلاق جميع الشروط الخمسة لقرار `GO-WITH-CONDITIONS` عبر 5 commits منفصلة، بالإضافة إلى حزمة اختبارات أمان آلية دائمة (`npm run test:security`):

| الشرط | الحالة | Commit | الاختبارات التي نجحت | الملاحظات |
|---|---|---|---|---|
| 1 — تصفية `/api/v1/bootstrap` حسب الدور والشركة | **مغلق** | `d83c2aa` | `C1_*` (5 فحوصات أدوار: `cashier`, `warehouse`, `branch_manager`, `super_admin`) | إخفاء `cost`/`stockByWarehouse` لغير المديرين، حجب `apiKeys`/`webhooks` (باستثناء `super_admin` و`tokenPreview` لـ `tenant_admin`)، تصفية `pushRules` بـ `tenantId`. |
| 2 — إصلاح مسار `largePayloadParser` ونقله بعد المصادقة | **مغلق** | `973278d` | `C2_*` (7 فحوصات `1.5MB` مصادق/غير مصادق) | تصحيح `/api/v1/admin/restore-backup` → `/api/v1/admin/backup/restore`، والتحقق من الجلسة قبل تحليل `10mb` على `/tenant-state` و`/sync` و`/admin/backup/restore`. |
| 3 — فحص `isSessionExpired` في `/sales` و`/sync` | **مغلق** | `eb43ea2` | `C3_*` + `S4`–`S6` | حذف التحقق اليدوي المكرر (`-64` سطر) واستخدام `requireVerifiedSession` الموحّدة التي تتحقق من `isSessionExpired`. |
| 4 — تفعيل `app.set('trust proxy', 1)` | **مغلق** | `54271a6` | `C4_trust_proxy_independent_rl` + `S3` | عزل عدادات `pinRateLimiter` لكل `X-Forwarded-For` (يُحظر IP عند المحاولة 21 بينما يبقى IP آخر فعالاً). إذا كان الإنتاج خلف أكثر من proxy (مثل Cloudflare → Cloud Run) ارفع القيمة إلى `2`. |
| 5 — تقليص صلاحيات `branch_manager` | **مغلق** | `c3a951a` | `C5_*` (4 فحوصات) | إزالة `branch_manager` من `isPrivileged` ومن `['*']` في `WRITE_PERMISSIONS` مع قائمة تشغيلية صريحة لا تتضمن `users`/`branches`/`apiKeys`/`webhooks`/`pushRules`. |

### الاختبارات الآلية الجديدة
- الأمر: `npm run test:security` (`tests/security.mjs`)
- النتيجة الحالية: **56/56 PASS** (فحوصات ثابتة + مصادقة وجلسات `T1–T13` + `bootstrap` لكل دور + حدود الحجم بعد المصادقة + `sales`/`sync` + مصفوفة RBAC + `helmet`/`CSP` + `trust proxy` + `hosting`).
- فحص المتصفح (Playwright): **0 أخطاء console** و**0 طلبات `>= 400`** عبر الإقلاع البارد والجلسة القديمة ومسار `/store`.

### ملخص الحالة المحدّث
- إجمالي الـ commits الأمنية والتوثيقية والاختبارية على فرع `security-hardening`: **23 commit** (14 أساسية + `de22eea` + `9ffa521` + 5 شروط + `test(security)` + `docs(security)`).
- الجاهزية المحدّثة للإنتاج: **~90%** (ارتفعت من `52%` → `76%` → `90%`).
- ملاحظة تشغيلية: لا تنسَ ضبط `trust proxy` إلى `2` فقط إن وُجد وكيلان (مثل Cloudflare أمام Cloud Run)، وإبقاء البنود الـ 30 يوماً (تحويل `CSP_REPORT_ONLY=false` بعد 14 يوماً، تقليل `dist/`، حماية `/api/v1/db/health`، إضافة `README.md`) ضمن خطة ما بعد الإطلاق.

---

## 9. Pre-Deployment Quick Wins

قبل الإطلاق الإنتاجي مباشرةً، تم إغلاق 4 ثغرات سريعة من خطة الـ 30 يوماً وإضافة `README.md` للعمليات عبر 5 commits منفصلة:

| المهمة | الحالة | Commit | الاختبارات التي نجحت | الملاحظات |
|---|---|---|---|---|
| 1 — حماية `GET /api/v1/db/health` وإضافة `/api/v1/health/public` | **مغلقة** | `5ecb143` | `QW1_*` (5 فحوصات: `401` بدون توكن، `403` للكاشير، `200` لـ `super_admin`، `200 {ok:true}` لـ `/health/public`) | ربط `SettingsView.tsx` بترويسات المصادقة عند فتح تبويب `hosting`. |
| 2 — ربط `rateLimiter` العام بـ `req.ip` أو `userId` الموثق | **مغلقة** | `6802a33` | `QW2_*` (حظر عند الطلب `301` رغم تغيير `x-tenant-id`، وعزل IPs مختلفة) | تجاهل ترويسة `x-tenant-id` القادمة من العميل كلياً في مفتاح التقييد. |
| 3 — إخفاء `activeDeviceLabel` و`loginAt` من `session-status` | **مغلقة** | `bcfab65` | `QW3_*` (3 فحوصات) | إزالة `activeDeviceLabel` و`loginAt` عند عدم تطابق `sessionId`؛ وإبقاؤهما للجلسة الصالحة فقط. |
| 4 — كتابة كلمة مرور المدير الأولية إلى ملف `0600` | **مغلقة** | `be62dc7` | `QW4_*` (تحقق عملي في وضع `production` بصلاحية `600` دون تسرب في السجلات) | كتابة الكلمة في `/tmp/initial-admin-password.txt` بصلاحيات `0600` مع رسالة تحذير دون طباعة الكلمة. |
| 5 — إنشاء `README.md` شامل للعمليات والتطوير | **مكتملة** | `4573dad` | مراجعة المحتوى + فحص خلوه من الأسرار | يغطي الإعداد، المتغيرات الستة، البناء، النشر، الاختبار، المراقبة، وRollback مع الإشارة إلى `SECURITY.md`. |

### الملخص المحدّث بعد Quick Wins
- **إجمالي الـ commits الأمنية والتوثيقية والاختبارية على `security-hardening`:** **29 commit** (من `d8b9745` إلى `docs(security): document pre-deployment quick wins`؛ 23 + 5 مهام + هذا التحديث).
- **نسبة الجاهزية المحدّثة للإنتاج:** **~95%** (ارتفعت من `52%` → `76%` → `90%` → `95%`).
- **اختبارات الأمان الآلية (`npm run test:security`):** **56/56 PASS** + فحص Playwright **0 errors**.
- **البندان السابق تأجيلهما وتم إغلاقهما قبل النشر:** انظر القسم 10 أدناه.

---

## 10. Post-Deployment Finalization

تم إغلاق البندين المتبقيين وتوثيق إعداد الوكيل العكسي للاستضافة (Hostinger Apache/Passenger) قبل الإطلاق:

| البند | الحالة | Commit | التاريخ | النتيجة والتحقق |
|---|---|---|---|---|
| تفعيل سياسة CSP بوضع الإلزام (`CSP_REPORT_ONLY=false`) | **مُفعّل (Enforced)** | `c3d8ae5` | `2026-12-28` | إزالة `'unsafe-inline'` و`'unsafe-eval'` من `script-src`، تقييد الخطوط والأنماط بنطاقات Google Fonts، إضافة `frame-src`/`object-src`/`base-uri`/`form-action`، والتحقق عبر Playwright عبر جميع الأدوار وPOS و`/store` وتصدير Excel/PDF وSW بـ **0 مخالفات CSP**. |
| تقليص حجم حزمة الإنتاج (`dist/`) | **مُنجز (-64%)** | `8550bbc` | `2026-12-28` | تقليص `dist/` من **`19M` إلى `6.8M`**: حذف 4 صور مكررة في `src/assets/images/` ولقطة غير مستخدمة في `public/assets/`، ضغط صور POS والمتجر، تحويل `jspdf` و`html-to-image` إلى dynamic `import()` (`PdfShareMenu` من `704K` إلى `23K`)، فصل `manualChunks` لـ `exceljs`/`jspdf`/`html2canvas`/`@zxing`/`canvg`، وضبط `NODE_ENV=production` في `npm run build`. |
| توثيق `trust proxy` لـ Hostinger وتحديث الأدلة | **مكتمل** | *(هذه المراجعة)* | `2026-12-28` | تثبيت `app.set('trust proxy', 1)` الموصى به خلف Hostinger Apache/Passenger في `README.md` مع خطوات التحقق بعد النشر. |

### الملخص النهائي المحدّث
- **إجمالي الـ commits الأمنية والتوثيقية على فرع `security-hardening`:** **32 commit** (29 سابقة + `c3d8ae5` + `8550bbc` + توثيق الإنهاء).
- **حجم البناء النهائي (`dist/`):** **`6.8M`** (من أصل `19M` سابقاً).
- **اختبارات الأمان الآلية (`npm run test:security`):** **56/56 PASS** (بما فيها التحقق من `Content-Security-Policy` المُلزمة دون `upgrade-insecure-requests` أو `'unsafe-eval'`).
- **فحص المتصفح الشامل (Playwright):** **0 أخطاء console** · **0 أخطاء صفحة** · **0 طلبات فاشلة** · **0 مخالفات CSP**.
- **نسبة الجاهزية النهائية للإنتاج:** **98%** (معتمدة للإطلاق الإنتاجي على Hostinger).
- **ميزة صور المنتجات المتعددة وحدود المزامنة:**
  - يدعم كل منتج **1–5 صور** (`imageUrls?: string[]`) مع إبقاء الصورة الأولى (`imageUrls[0]`) مطابقة لحقل `imageUrl` كصورة رئيسية لبطاقات `POS` و`/store` وعرض باقي الصور في معرض المنتج.
  - **ضغط متكيف بالمتصفح** (دون تبعيات إضافية، وتحت `CSP img-src 'self' data: blob: https:`):
    - الوضع القياسي: `800px / quality 0.75` لأول `25` صورة في الكتالوج.
    - وضع التوفير: `600px / quality 0.62` تلقائياً بعد `25` صورة.
    - وضع الطوارئ: `512px / quality 0.45` (ومحاولات تدريجية) عند الاقتراب من سقف `7.5 MB` مع تنبيه `"تم تحسين جودة الصورة تلقائياً لتوفير مساحة الكتالوج"`.
  - **تحذير وحدود السعة لكل Tenant (`100` صورة / `7.5 MB` Base64):** نظراً لأن مسار `/api/v1/tenant-state` (بحد `10 MB`) يزامن مصفوفة `products` كاملةً مع الفواتير والمشتريات وحركات المخازن، يُطبّق سقف **`100` صورة إجمالي** و**`7.5 MB`** (مع تحذير مبكر عند `80%`) لمنع أخطاء `413 Payload Too Large` وترك هامش أمان `2.5 MB` للعمليات اليومية. لتجاوز 100+ صورة بعد النشر يُوصى بالانتقال لاحقاً إلى `delta sync` أو تخزين صور مستقل.
