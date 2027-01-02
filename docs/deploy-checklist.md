# قائمة التحقق من الرفع إلى هوستنجر (Hostinger Production Checklist)

1. **إضافة متغيرات البيئة في hPanel**
   - افتح **hPanel → Websites → Node.js App → Environment Variables**.
   - أضف (أو تحقق من) القيم: `APP_ENCRYPTION_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `ALLOW_RUNTIME_BUILD=false`, `NODE_ENV=production`, وبيانات `DB_*` (`DB_CONNECTION=mysql`, `DB_HOST`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `DB_PREFIX`, `DB_SSL=false`).
   - ملاحظة: متغيرات hPanel لها الأولوية الأعلى وتطغى تلقائياً على `.env`.

2. **رفع الحزمة وفك الضغط**
   - ارفع ملف `deploy/hostinger-release-<timestamp>.tar.gz` إلى مجلد النطاق الفرعي وفك الضغط.
   - الحزمة **لا تحتوي** `.env` ولا `data/` ولا `backups/` لحماية بياناتك وإعدادات قاعدة البيانات الحالية عند التحديث (لا تحذف `.env` أو مجلد `data/` على السيرفر).
   - تأكد من تعيين **Application Startup File** إلى `app.js` (أو `server.js`) و**Application Mode** إلى `Production`.
   - شغّل `Run NPM Install` (لا حاجة لـ `vite build` لأن `dist/` و`server.js` جاهزان داخل الحزمة).

3. **إعادة تشغيل التطبيق (Restart)**
   - اضغط **Restart** من لوحة Node.js في hPanel وتأكد من عدم ظهور أخطاء نقص متغيرات البيئة في سجل الإقلاع.

4. **اختبار `/healthz` وحماية الملفات المخفية**
   - افتح `https://outlet.fla7yasly.com/healthz` وتأكد أن جميع الحقول `true` (`ok`, `encryptionKeySet`, `vapidSet`, `dbConnected`, `swPresent`, `manifestPresent`) دون كشف أي قيمة سرية.
   - تأكد أن `/.env` و`/.git/config` و`/.htaccess` تعيد `404`.

5. **اختبار Push + Offline**
   - افتح `/admin/push` وأرسل إشعار اختبار وتحقق من وصوله على هاتف حقيقي وفتح الـ `deepLink` عند النقر.
   - افصل الإنترنت، أنشئ فاتورة معلّقة، ثم أعد الاتصال وتحقق من المزامنة التلقائية.
