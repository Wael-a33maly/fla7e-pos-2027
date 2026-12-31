# تصدير البيانات لبرنامج BarTender

يتيح مصمم الملصقات (`LabelDesignerView`) تصدير بيانات المنتجات والمتغيرات مباشرة بصيغ متوافقة مع **Seagull Scientific BarTender**:

- **CSV (UTF-8 with BOM)**: لدعم اللغة العربية مباشرة داخل BarTender وExcel.
- **XML**: `<BarTenderExport><LabelItem>...</LabelItem></BarTenderExport>` مع ترميز XML آمن.
- **JSON**: `{ "format": "bartender-v1", "items": [...] }`.

## الحقول المصدّرة
- `product_id`: معرّف المنتج
- `barcode`: الباركود أو SKU
- `name`: اسم المنتج
- `variant`: اسم المتغير
- `price`: سعر البيع
- `category`: اسم التصنيف
- `unit`: وحدة القياس
- `branch_id`: معرّف الفرع
