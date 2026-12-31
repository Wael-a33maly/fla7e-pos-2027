# معمارية الشركة الواحدة متعددة الفروع (Single-Company, Multi-Branch)

يعمل التطبيق كنموذج **شركة واحدة متعددة الفروع** (`branch_id` scoping + RBAC):
- المستخدمون من نوع `super_admin` و`tenant_admin` يشاهدون جميع الفروع.
- مدير الفرع والكاشير وموظف المخزن مقيّدون بـ `branchId` المعيّن لهم في:
  - `/api/v1/dashboard/summary`
  - `/api/v1/dashboard/stream` (SSE)
  - `/api/v1/notifications`
  - `/api/v1/admin/push`
- يتم الحفاظ على التوافق الخلفي مع ترويسة `X-Tenant-ID` لحماية العقود البرمجية واختبارات الأمان الحالية.
