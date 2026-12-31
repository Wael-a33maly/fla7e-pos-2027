# معمارية الطباعة (Thermal, A4, Letter, Dot-Matrix, Labels)

1. **الفواتير الحرارية ESC/POS**: لم تتغير وتعمل كما هي في `InvoicePrintDocument.tsx`.
2. **A4 & Letter**: قوالب آمنة من XSS في `src/utils/invoicePrintA4.ts` مع قواعد `@page a4` و`@page letter`.
3. **Dot-Matrix Letter**: قالب أحادي اللون بعرض `<= 190mm` بخط أحادي المسافة وتصدير PDF عبر `InvoicePrintModal.tsx`.
4. **ملصقات الباركود**: `LabelDesignerView.tsx` يدعم ZPL/TSPL/EPL، معاينة دقيقة، وتصدير CSV/XML/JSON لبرنامج BarTender.
