# توثيق واجهة برمجة التطبيقات (API v1)

- **OpenAPI 3.0.3 JSON**: `GET /api/v1/openapi.json`
- **صفحة التوثيق التفاعلية (HTML)**: `GET /api/documentation`
- **مجموعة Postman v2.1**: `docs/api/postman_collection.json` (تُولّد عبر `npm run api:docs`)

## حدود الاستخدام (Rate Limiting)
- القراءة (`read`): 300 طلب / دقيقة
- الكتابة (`write`): 60 طلب / دقيقة
- المزامنة (`sync`): 10 طلبات / دقيقة
- تسجيل الدخول (`login-session`): 20 طلب / دقيقة (متوافق مع اختبار الحماية `C4_trust_proxy_independent_rl`)

## Webhooks الموقّعة
- الترويسة `X-Webhook-Signature: t=<timestamp>,v1=<hmac_sha256_hex>`
- حماية SSRF ضد الروابط الداخلية وHTTP غير المشفّر.
- إعادة المحاولة التصاعدية: `1m / 5m / 30m / 2h / 12h` (5 محاولات) ثم النقل إلى `Dead Letters`.
