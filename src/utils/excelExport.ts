export interface ExcelExportContext {
  companyName?: string;
  branchName?: string;
  userName?: string;
  currency?: string;
  decimals?: number;
}

export interface ExcelSheetSpec {
  name: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number | boolean | null | undefined)[][];
  includeTotalsRow?: boolean;
  /** Optional custom numeric column indices to force-sum or exclude from auto-summing */
  forceSumColumns?: number[];
  skipSumColumns?: number[];
  /** Optional frozen header row override (auto-calculated by default) */
  freezeHeader?: boolean;
  /** Optional footer note displayed under the table */
  footerNote?: string;
}

export interface ExcelWorkbookOptions {
  filename: string;
  title?: string;
  sheets: ExcelSheetSpec[];
  context?: ExcelExportContext;
}

let activeContext: ExcelExportContext = {
  companyName: '',
  branchName: '',
  userName: '',
  currency: 'د.ك',
  decimals: 3,
};

export function setExcelExportContext(ctx: ExcelExportContext): void {
  activeContext = {
    ...activeContext,
    ...ctx,
  };
}

export function getExcelExportContext(): ExcelExportContext {
  return { ...activeContext };
}

// Brand palette (matches POS Executive Teal theme)
const COLORS = {
  bannerBg: 'FF0F766E',      // deep teal
  bannerText: 'FFFFFFFF',
  metaBg: 'FFF0FDFA',        // soft mint tint
  metaText: 'FF115E59',
  metaBorder: 'FF99F6E4',
  headerBg: 'FF115E59',      // dark slate teal
  headerText: 'FFFFFFFF',
  zebraBg: 'FFF8FAFC',       // subtle slate-50
  rowBg: 'FFFFFFFF',
  dataText: 'FF0F172A',      // slate-900
  border: 'FFCBD5E1',        // slate-300
  headerBorder: 'FF0D9488',
  totalsBg: 'FFCCFBF1',      // teal-100
  totalsText: 'FF0F766E',
  totalsBorder: 'FF0F766E',
  footerText: 'FF64748B',    // slate-500
};

const FONT_NAME = 'Segoe UI';

const TITLE_MAP: Array<{ prefix: string; title: string }> = [
  { prefix: 'products-', title: 'تقرير المنتجات والتباينات' },
  { prefix: 'categories-', title: 'تقرير الفئات والتصنيفات' },
  { prefix: 'units-', title: 'تقرير وحدات القياس' },
  { prefix: 'branches-', title: 'تقرير الفروع والمستودعات' },
  { prefix: 'customers-', title: 'تقرير العملاء والأرصدة' },
  { prefix: 'dashboard-summary-', title: 'ملخص لوحة القيادة والأداء' },
  { prefix: 'invoices-', title: 'تقرير فواتير المبيعات' },
  { prefix: 'shifts-', title: 'تقرير الورديات وإقفالات الصندوق' },
  { prefix: 'z-report-', title: 'تقرير الإقفال اليومي (Z-Report)' },
  { prefix: 'chart-of-accounts-', title: 'دليل الحسابات (شجرة الحسابات)' },
  { prefix: 'trading-account-', title: 'حساب المتاجرة' },
  { prefix: 'profit-and-loss-', title: 'قائمة الدخل (الأرباح والخسائر)' },
  { prefix: 'balance-sheet-', title: 'الميزانية العمومية (المركز المالي)' },
  { prefix: 'trial-balance-', title: 'ميزان المراجعة' },
  { prefix: 'general-ledger-', title: 'دفتر الأستاذ العام' },
  { prefix: 'accounting-vouchers-', title: 'تقرير السندات والقيود المحاسبية' },
  { prefix: 'store-orders-', title: 'تقرير طلبات المتجر الإلكتروني' },
  { prefix: 'aging-', title: 'تقرير أعمار الديون والمستحقات' },
  { prefix: 'cash-flow-', title: 'قائمة التدفقات النقدية' },
  { prefix: 'vat-return-', title: 'تقرير الإقرار الضريبي' },
  { prefix: 'customer-statement-', title: 'كشف حساب عميل' },
  { prefix: 'abc-analysis', title: 'تحليل ABC للمنتجات والمخزون' },
  { prefix: 'stockout-forecast', title: 'توقعات نفاد المخزون وإعادة الطلب' },
  { prefix: 'audit-log', title: 'سجل التدقيق والرقابة' },
  { prefix: 'sales-returns-', title: 'تقرير مرتجعات المبيعات' },
  { prefix: 'installment-schedule-', title: 'جدول سداد الأقساط' },
  { prefix: 'installment-plans', title: 'تقرير خطط وعقود الأقساط' },
  { prefix: 'installments-collection-', title: 'كشف تحصيل الأقساط' },
  { prefix: 'overdue-installments', title: 'تقرير الأقساط المتأخرة' },
  { prefix: 'paid-installments', title: 'تقرير الأقساط المحصلة' },
  { prefix: 'due-installments-', title: 'تقرير الأقساط المستحقة' },
  { prefix: 'sales-rep-installments-summary', title: 'ملخص أقساط وعمولات المندوبين' },
  { prefix: 'sales-rep-overdue-installments', title: 'الأقساط المتأخرة حسب المندوب' },
  { prefix: 'rep-collections-', title: 'تقرير تحصيلات وعمولات المندوبين' },
  { prefix: 'sales-return-', title: 'إشعار مرتجع مبيعات' },
  { prefix: 'purchase-return-', title: 'إشعار مرتجع مشتريات' },
  { prefix: 'purchase-', title: 'فاتورة مشتريات' },
  { prefix: 'invoice-', title: 'تفاصيل فاتورة مبيعات' },
  { prefix: 'voucher-', title: 'سند قيد / قبض / صرف' },
  { prefix: 'financial-report-', title: 'التقرير المالي الشامل' },
  { prefix: 'warehouses-summary-', title: 'ملخص أرصدة المستودعات' },
  { prefix: 'warehouse-items-movement-', title: 'حركة أصناف المستودعات' },
  { prefix: 'warehouse-transfers-', title: 'تقرير تحويلات المستودعات' },
  { prefix: 'warehouse-alerts-', title: 'تنبيهات ونواقص المستودعات' },
  { prefix: 'warehouse-stock-', title: 'جرد مخزون المستودع' },
  { prefix: 'item-card-', title: 'بطاقة صنف تفصيلية' },
  { prefix: 'warehouse-vouchers-', title: 'سندات المستودع المخزنية' },
  { prefix: 'warehouse-movements-', title: 'سجل حركات المستودع' },
  { prefix: 'suppliers-', title: 'دليل الموردين والأرصدة' },
  { prefix: 'statement-', title: 'كشف حساب مورد' },
  { prefix: 'purchases-', title: 'تقرير فواتير المشتريات' },
  { prefix: 'product-variant-sales-', title: 'تقرير مبيعات الأصناف والتباينات' },
  { prefix: 'expenses-', title: 'تقرير المصروفات' },
  { prefix: 'unified-daily-journal-', title: 'دفتر اليومية الموحد' },
  { prefix: 'sales-reps-summary-', title: 'ملخص أداء المناديب' },
  { prefix: 'sales-reps-directory-', title: 'دليل المناديب' },
  { prefix: 'sales-rep-commissions-', title: 'تقرير عمولات المناديب' },
  { prefix: 'rep-invoice-cross-matrix-', title: 'مصفوفة فواتير ومبيعات المناديب' },
  { prefix: 'sales-reps-collections-', title: 'تقرير تحصيلات المناديب' },
  { prefix: 'sales-reps-customer-report-', title: 'تقرير عملاء المناديب' },
  { prefix: 'delivery-zones-template-', title: 'نموذج استيراد مناطق ورسوم التوصيل' },
  { prefix: 'delivery-zones-', title: 'تقرير مناطق ورسوم التوصيل' },
  { prefix: 'driver-orders-report-', title: 'تقرير طلبات السائقين والعمولات' },
];

export function inferReportTitle(filename: string): string {
  const cleanName = filename
    .replace(/^.*[\\/]/, '')
    .replace(/\.(xlsx|xls|csv)$/i, '');
  const lower = cleanName.toLowerCase();
  const matched = TITLE_MAP.find((entry) => lower.startsWith(entry.prefix));
  if (matched) return matched.title;
  return cleanName
    .replace(/[-_]+/g, ' ')
    .replace(/\b\d{4}\s\d{2}\s\d{2}\b/g, '')
    .trim() || 'تقرير النظام';
}

function sanitizeSheetName(name: string, fallback: string): string {
  const cleaned = (name || fallback)
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, 31);
}

function normalizeXlsxFilename(filename: string): string {
  const trimmed = (filename || 'report.xlsx').trim();
  const withoutExt = trimmed.replace(/\.(csv|xls|xlsx)$/i, '');
  return `${withoutExt || 'report'}.xlsx`;
}

function formatExportTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function isArabicText(value: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(value);
}

function measureVisualWidth(value: string): number {
  let width = 0;
  for (const ch of value) {
    width += isArabicText(ch) ? 1.35 : ch.charCodeAt(0) > 127 ? 1.25 : 1.0;
  }
  return width;
}

const NON_SUM_HEADER_REGEX = /(رقم|كود|رمز|معرف|باركود|sku|code|id\b|هاتف|جوال|موبايل|تلفون|phone|tel|mobile|تاريخ|date|وقت|time|سنة|year|شهر|month|نسبة|معدل|%|percent|rate|ratio|مؤشر|تسلسل|#|فهرس|index|رقم\s*السند|رقم\s*الفاتورة|رقم\s*المرجع|رقم\s*القسط|رقم\s*العميل|رقم\s*المنتج|الترتيب|أولوية|أيام\s*التأخير|عدد\s*الأيام)/i;

const INTEGER_HEADER_REGEX = /(الكمية|كمية|عدد|المخزون|رصيد\s*المخزون|الطلبات|الفواتير|الوحدات|الأقساط|العملاء|الأصناف|المنتجات|qty|quantity|count|stock|orders|items|units|days|أيام|ترتيب|أولوية|تسلسل)/i;

const CURRENCY_HEADER_REGEX = /(مبلغ|سعر|تكلفة|إجمالي|اجمالي|صافي|ضريبة|خصم|رصيد|مدين|دائن|ربح|خسارة|إيراد|مصروف|عمولة|مدفوع|متبقي|مستحق|متأخر|تحصيل|مبيعات|مشتريات|قيمة|فارق|فرق|amount|price|cost|total|net|tax|vat|discount|balance|debit|credit|profit|loss|revenue|expense|commission|paid|remaining|due|overdue|sales|value|subtotal|delivery|توصيل|شحن|خزينة|نقد)/i;

function parseNumericValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/,/g, '')
    .replace(/\u066C/g, '')
    .replace(/\u066B/g, '.');
  if (!cleaned) return null;
  // Preserve leading-zero strings (e.g. phone numbers, barcodes, codes like "00123")
  if (/^0\d+$/.test(cleaned)) return null;
  // Preserve strings with internal dashes/spaces/plus signs (phones, dates, codes)
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function getColumnLetter(colIndex: number): string {
  let n = colIndex;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function makeThinBorder(color = COLORS.border) {
  return {
    top: { style: 'thin' as const, color: { argb: color } },
    bottom: { style: 'thin' as const, color: { argb: color } },
    left: { style: 'thin' as const, color: { argb: color } },
    right: { style: 'thin' as const, color: { argb: color } },
  };
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 150);
}

async function loadExcelJS(): Promise<typeof import('exceljs')> {
  const mod = await import('exceljs');
  return ((mod as unknown as { default?: typeof import('exceljs') }).default ?? mod) as typeof import('exceljs');
}

export async function buildStyledExcelBuffer(options: ExcelWorkbookOptions): Promise<ArrayBuffer> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const ctx: ExcelExportContext = {
    ...activeContext,
    ...(options.context || {}),
  };
  const decimals = Math.max(0, Math.min(4, ctx.decimals ?? 3));
  const currencyFormat = decimals > 0 ? `#,##0.${'0'.repeat(decimals)}` : '#,##0';
  const integerFormat = '#,##0';
  const timestamp = formatExportTimestamp();

  wb.creator = ctx.userName || ctx.companyName || 'POS System';
  wb.lastModifiedBy = ctx.userName || ctx.companyName || 'POS System';
  wb.created = new Date();
  wb.modified = new Date();
  wb.title = options.title || options.sheets[0]?.title || inferReportTitle(options.filename);
  wb.company = ctx.companyName || '';
  wb.subject = options.title || wb.title;

  const usedSheetNames = new Set<string>();

  options.sheets.forEach((sheetSpec, idx) => {
    let sheetName = sanitizeSheetName(sheetSpec.name, `Sheet ${idx + 1}`);
    if (usedSheetNames.has(sheetName)) {
      const suffix = ` ${idx + 1}`;
      sheetName = `${sheetName.slice(0, 31 - suffix.length)}${suffix}`;
    }
    usedSheetNames.add(sheetName);

    const headers = sheetSpec.headers.length > 0 ? sheetSpec.headers : ['البيانات'];
    const colCount = headers.length;
    const rows = sheetSpec.rows || [];
    const headerRowIndex = 4; // 1: Banner, 2: Metadata, 3: Spacer, 4: Column Headers

    const ws = wb.addWorksheet(sheetName, {
      views: [
        {
          rightToLeft: true,
          state: sheetSpec.freezeHeader === false ? 'normal' : 'frozen',
          ySplit: sheetSpec.freezeHeader === false ? 0 : headerRowIndex,
          showGridLines: true,
        },
      ],
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9, // A4
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        margins: {
          left: 0.35,
          right: 0.35,
          top: 0.45,
          bottom: 0.45,
          header: 0.25,
          footer: 0.25,
        },
        printTitlesRow: `1:${headerRowIndex}`,
      },
      properties: {
        defaultRowHeight: 20,
      },
    });

    // Row 1: Brand Title Banner
    const titleText = sheetSpec.title || options.title || inferReportTitle(options.filename);
    const titleRow = ws.getRow(1);
    titleRow.height = 34;
    if (colCount > 1) {
      ws.mergeCells(1, 1, 1, colCount);
    }
    const titleCell = titleRow.getCell(1);
    titleCell.value = ctx.companyName ? `${ctx.companyName}  —  ${titleText}` : titleText;
    titleCell.font = { name: FONT_NAME, size: 15, bold: true, color: { argb: COLORS.bannerText } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.bannerBg } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle', readingOrder: 'rtl' };
    titleCell.border = {
      top: { style: 'medium', color: { argb: COLORS.bannerBg } },
      bottom: { style: 'medium', color: { argb: COLORS.headerBorder } },
      left: { style: 'medium', color: { argb: COLORS.bannerBg } },
      right: { style: 'medium', color: { argb: COLORS.bannerBg } },
    };

    // Row 2: Metadata Bar
    const metaParts: string[] = [];
    if (sheetSpec.subtitle) {
      metaParts.push(sheetSpec.subtitle);
    } else {
      if (ctx.branchName) metaParts.push(`الفرع: ${ctx.branchName}`);
      if (ctx.userName) metaParts.push(`المستخدم: ${ctx.userName}`);
      metaParts.push(`تاريخ التصدير: ${timestamp}`);
      metaParts.push(`عدد السجلات: ${rows.length}`);
      if (ctx.currency) metaParts.push(`العملة: ${ctx.currency}`);
    }
    const metaRow = ws.getRow(2);
    metaRow.height = 24;
    if (colCount > 1) {
      ws.mergeCells(2, 1, 2, colCount);
    }
    const metaCell = metaRow.getCell(1);
    metaCell.value = metaParts.join('   |   ');
    metaCell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: COLORS.metaText } };
    metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.metaBg } };
    metaCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true, readingOrder: 'rtl' };
    metaCell.border = {
      top: { style: 'thin', color: { argb: COLORS.metaBorder } },
      bottom: { style: 'medium', color: { argb: COLORS.metaBorder } },
      left: { style: 'thin', color: { argb: COLORS.metaBorder } },
      right: { style: 'thin', color: { argb: COLORS.metaBorder } },
    };

    // Row 3: Subtle Spacer
    ws.getRow(3).height = 8;

    // Row 4: Styled Column Headers
    const headerRow = ws.getRow(headerRowIndex);
    headerRow.height = 28;
    const maxColWidths = headers.map((h) => Math.max(12, measureVisualWidth(String(h ?? '')) + 5));

    headers.forEach((headerText, cIdx) => {
      const cell = headerRow.getCell(cIdx + 1);
      cell.value = String(headerText ?? '');
      cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: COLORS.headerText } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.headerBg } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true, readingOrder: 'rtl' };
      cell.border = makeThinBorder(COLORS.headerBorder);
    });

    // Determine column numeric stats for formatting & totals row
    const colHasNumeric = new Array<boolean>(colCount).fill(false);
    const colHasDecimal = new Array<boolean>(colCount).fill(false);
    const colNumericCount = new Array<number>(colCount).fill(0);
    const colStringCount = new Array<number>(colCount).fill(0);

    // Populate Data Rows
    const firstDataRow = headerRowIndex + 1;
    rows.forEach((rawRow, rIdx) => {
      const excelRow = ws.getRow(firstDataRow + rIdx);
      excelRow.height = 22;
      const rowBg = rIdx % 2 === 1 ? COLORS.zebraBg : COLORS.rowBg;
      let maxLinesInRow = 1;

      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        const rawVal = rawRow?.[cIdx];
        const headerText = String(headers[cIdx] ?? '');
        const cell = excelRow.getCell(cIdx + 1);
        const parsedNum = parseNumericValue(rawVal);
        const treatAsText =
          typeof rawVal === 'string' &&
          NON_SUM_HEADER_REGEX.test(headerText) &&
          /(رقم|كود|رمز|معرف|باركود|هاتف|جوال|موبايل|تلفون|sku|code|id\b|phone|tel|mobile|تاريخ|date|وقت|time)/i.test(headerText);

        let displayStr = '';
        if (rawVal === null || rawVal === undefined) {
          cell.value = '';
          cell.alignment = { horizontal: 'right', vertical: 'middle', readingOrder: 'rtl', wrapText: true };
        } else if (typeof rawVal === 'boolean') {
          displayStr = rawVal ? 'نعم' : 'لا';
          cell.value = displayStr;
          cell.alignment = { horizontal: 'center', vertical: 'middle', readingOrder: 'rtl' };
        } else if (parsedNum !== null && !treatAsText) {
          cell.value = parsedNum;
          colHasNumeric[cIdx] = true;
          colNumericCount[cIdx] += 1;
          const isCurrencyCol = CURRENCY_HEADER_REGEX.test(headerText);
          const isIntCol = INTEGER_HEADER_REGEX.test(headerText) && !isCurrencyCol;
          if (!Number.isInteger(parsedNum)) {
            colHasDecimal[cIdx] = true;
          }
          if (isCurrencyCol) {
            cell.numFmt = currencyFormat;
          } else if (isIntCol && Number.isInteger(parsedNum)) {
            cell.numFmt = integerFormat;
          } else if (Number.isInteger(parsedNum)) {
            cell.numFmt = integerFormat;
          } else {
            cell.numFmt = currencyFormat;
          }
          displayStr = parsedNum.toLocaleString('en-US', {
            minimumFractionDigits: isCurrencyCol ? decimals : Number.isInteger(parsedNum) ? 0 : Math.min(2, decimals),
            maximumFractionDigits: decimals,
          });
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
        } else {
          displayStr = String(rawVal);
          cell.value = displayStr;
          if (displayStr.trim() !== '') {
            colStringCount[cIdx] += 1;
          }
          const isCentered =
            displayStr.length <= 16 &&
            /(تاريخ|date|وقت|حالة|status|نوع|type|رمز|كود|باركود|sku|رقم|هاتف|جوال)/i.test(headerText);
          cell.alignment = {
            horizontal: isCentered ? 'center' : 'right',
            vertical: 'middle',
            wrapText: true,
            readingOrder: isArabicText(displayStr) ? 'rtl' : 'ltr',
          };
        }

        const lineCount = displayStr ? displayStr.split('\n').length : 1;
        if (lineCount > maxLinesInRow) maxLinesInRow = lineCount;

        const longestLine = displayStr
          .split('\n')
          .reduce((m, line) => Math.max(m, measureVisualWidth(line)), 0);
        if (longestLine + 4 > maxColWidths[cIdx]) {
          maxColWidths[cIdx] = Math.min(48, longestLine + 4);
        }

        cell.font = { name: FONT_NAME, size: 10, color: { argb: COLORS.dataText } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
        cell.border = makeThinBorder(COLORS.border);
      }

      if (maxLinesInRow > 1) {
        excelRow.height = Math.min(90, 18 * maxLinesInRow + 6);
      }
    });

    const lastDataRow = rows.length > 0 ? firstDataRow + rows.length - 1 : firstDataRow - 1;

    // AutoFilter on header row (including data rows if any)
    ws.autoFilter = {
      from: { row: headerRowIndex, column: 1 },
      to: { row: Math.max(headerRowIndex, lastDataRow), column: colCount },
    };

    // Smart Auto-Totals Row
    const includeTotals = sheetSpec.includeTotalsRow !== false && rows.length > 1;
    let footerStartRow = (rows.length > 0 ? lastDataRow : headerRowIndex) + 1;

    if (includeTotals) {
      const forceSet = new Set(sheetSpec.forceSumColumns || []);
      const skipSet = new Set(sheetSpec.skipSumColumns || []);
      const summableCols: number[] = [];

      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        if (skipSet.has(cIdx)) continue;
        const headerText = String(headers[cIdx] ?? '');
        if (forceSet.has(cIdx)) {
          summableCols.push(cIdx);
          continue;
        }
        if (cIdx === 0) continue; // reserve first column for "الإجمالي" label
        if (NON_SUM_HEADER_REGEX.test(headerText)) continue;
        const totalNonEmpty = colNumericCount[cIdx] + colStringCount[cIdx];
        const mostlyNumeric = totalNonEmpty > 0 && colNumericCount[cIdx] / totalNonEmpty >= 0.8;
        if (colHasNumeric[cIdx] && mostlyNumeric) {
          // Avoid summing unit prices if it's clearly a catalog price column without totals intent
          if (/(سعر\s*البيع|سعر\s*الشراء|سعر\s*الوحدة|سعر\s*القطعة|سعر\s*الجملة|التكلفة\s*للوحدة|حد\s*الطلب|حد\s*الائتمان|unit\s*price|unit\s*cost)/i.test(headerText)) {
            continue;
          }
          summableCols.push(cIdx);
        }
      }

      if (summableCols.length > 0) {
        const totalsRow = ws.getRow(footerStartRow);
        totalsRow.height = 26;
        for (let cIdx = 0; cIdx < colCount; cIdx++) {
          const cell = totalsRow.getCell(cIdx + 1);
          cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: COLORS.totalsText } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.totalsBg } };
          cell.border = {
            top: { style: 'medium', color: { argb: COLORS.totalsBorder } },
            bottom: { style: 'double', color: { argb: COLORS.totalsBorder } },
            left: { style: 'thin', color: { argb: COLORS.metaBorder } },
            right: { style: 'thin', color: { argb: COLORS.metaBorder } },
          };

          if (cIdx === 0) {
            cell.value = `الإجمالي (${rows.length})`;
            cell.alignment = { horizontal: 'right', vertical: 'middle', readingOrder: 'rtl' };
          } else if (summableCols.includes(cIdx)) {
            const colLetter = getColumnLetter(cIdx + 1);
            let fallbackSum = 0;
            rows.forEach((r) => {
              const n = parseNumericValue(r?.[cIdx]);
              if (n !== null) fallbackSum += n;
            });
            cell.value = {
              formula: `SUM(${colLetter}${firstDataRow}:${colLetter}${lastDataRow})`,
              result: Number(fallbackSum.toFixed(decimals)),
            };
            const headerText = String(headers[cIdx] ?? '');
            const isCurrencyCol = CURRENCY_HEADER_REGEX.test(headerText);
            const isIntCol = INTEGER_HEADER_REGEX.test(headerText) && !isCurrencyCol && !colHasDecimal[cIdx];
            cell.numFmt = isIntCol ? integerFormat : currencyFormat;
            cell.alignment = { horizontal: 'right', vertical: 'middle' };
            const formattedSum = fallbackSum.toLocaleString('en-US', {
              minimumFractionDigits: isIntCol ? 0 : decimals,
              maximumFractionDigits: decimals,
            });
            if (measureVisualWidth(formattedSum) + 5 > maxColWidths[cIdx]) {
              maxColWidths[cIdx] = Math.min(48, measureVisualWidth(formattedSum) + 5);
            }
          } else {
            cell.value = '';
          }
        }
        footerStartRow += 1;
      }
    }

    // Footer Note Row
    const noteRow = ws.getRow(footerStartRow + 1);
    noteRow.height = 18;
    if (colCount > 1) {
      ws.mergeCells(footerStartRow + 1, 1, footerStartRow + 1, colCount);
    }
    const noteCell = noteRow.getCell(1);
    noteCell.value =
      sheetSpec.footerNote ||
      `تم إنشاء هذا التقرير تلقائياً في ${timestamp}${ctx.companyName ? ` — ${ctx.companyName}` : ''}`;
    noteCell.font = { name: FONT_NAME, size: 9, italic: true, color: { argb: COLORS.footerText } };
    noteCell.alignment = { horizontal: 'right', vertical: 'middle', readingOrder: 'rtl' };

    // Apply auto-fitted column widths
    for (let cIdx = 0; cIdx < colCount; cIdx++) {
      ws.getColumn(cIdx + 1).width = Math.max(12, Math.min(48, Math.ceil(maxColWidths[cIdx])));
    }
  });

  const buffer = await wb.xlsx.writeBuffer();
  return buffer as ArrayBuffer;
}

export async function exportStyledExcelWorkbook(options: ExcelWorkbookOptions): Promise<void> {
  const buffer = await buildStyledExcelBuffer(options);
  const blob = new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, normalizeXlsxFilename(options.filename));
}

export async function exportStyledExcelFromLegacyCsv(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
  extra?: { title?: string; subtitle?: string; sheetName?: string; includeTotalsRow?: boolean; footerNote?: string }
): Promise<void> {
  const reportTitle = extra?.title || inferReportTitle(filename);
  await exportStyledExcelWorkbook({
    filename: normalizeXlsxFilename(filename),
    title: reportTitle,
    sheets: [
      {
        name: extra?.sheetName || reportTitle,
        title: reportTitle,
        subtitle: extra?.subtitle,
        headers,
        rows,
        includeTotalsRow: extra?.includeTotalsRow ?? true,
        footerNote: extra?.footerNote,
      },
    ],
  });
}

export function exportPlainCsv(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
): void {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    if (/[",\r\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [
    headers.map(esc).join(','),
    ...rows.map((r) => headers.map((_, i) => esc(r[i])).join(',')),
  ];
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const safeName = filename.toLowerCase().endsWith('.csv') ? filename : `${filename}.csv`;
  downloadBlob(blob, safeName);
}

// ============================================================
// Import Parser (.xlsx via ExcelJS + RFC-4180 .csv)
// ============================================================

function unwrapExcelCellValue(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Math.abs(value) >= 1e11 && Math.abs(value) < Number.MAX_SAFE_INTEGER) {
      return value.toFixed(0);
    }
    return value;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => String((part as { text?: unknown })?.text ?? '')).join('');
    }
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      return unwrapExcelCellValue(obj.result);
    }
    if ('text' in obj && obj.text !== undefined && obj.text !== null) {
      return String(obj.text);
    }
  }
  return String(value);
}

function detectCsvDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  if (tabs > commas && tabs > semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

function parseCsvText(csvText: string): Record<string, unknown>[] {
  const text = csvText.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(text);
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((c) => c.trim() !== '')) matrix.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim() !== '')) matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) matrix.push(row);

  if (matrix.length < 2) return [];
  const headerIdx = detectHeaderRowIndex(matrix);
  const headers = matrix[headerIdx].map((h) => String(h ?? '').trim());
  const out: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const values = matrix[r];
    if (!values.some((v) => String(v ?? '').trim() !== '')) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, c) => {
      if (h) obj[h] = values[c] ?? '';
    });
    out.push(obj);
  }
  return out;
}

function detectHeaderRowIndex(rows: (string | number | boolean)[][]): number {
  const scanLimit = Math.min(rows.length, 10);
  // First priority: look for known catalog template header keywords (supports re-importing styled templates)
  for (let i = 0; i < scanLimit; i++) {
    const joined = rows[i].map((c) => String(c ?? '').trim()).join(' ');
    if (
      joined.includes('اسم المنتج') ||
      joined.includes('اسم الفئة') ||
      joined.includes('اسم المنطقة') ||
      joined.includes('رسوم التوصيل') ||
      joined.toLowerCase().includes('product name') ||
      joined.toLowerCase().includes('category name') ||
      joined.includes('المنتج') && joined.includes('الباركود') ||
      joined.includes('الاسم')
    ) {
      return i;
    }
  }
  // Fallback: first row that has at least 2 non-empty cells (skips single-cell merged banner rows)
  for (let i = 0; i < scanLimit; i++) {
    const nonEmpty = rows[i].filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty >= 2) return i;
  }
  return 0;
}

export async function readExcelFileRows(
  buffer: ArrayBuffer,
  fileName: string
): Promise<Record<string, unknown>[]> {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.csv')) {
    const decoded = new TextDecoder('utf-8').decode(buffer);
    return parseCsvText(decoded);
  }
  if (lower.endsWith('.xls')) {
    throw new Error('صيغة .xls القديمة غير مدعومة. يرجى حفظ الملف بصيغة .xlsx أو .csv ثم إعادة المحاولة.');
  }

  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const ws = wb.worksheets[0];
  if (!ws) return [];

  const matrix: (string | number | boolean)[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values: (string | number | boolean)[] = [];
    const maxCol = Math.max(row.cellCount, row.actualCellCount);
    for (let c = 1; c <= maxCol; c++) {
      values.push(unwrapExcelCellValue(row.getCell(c).value));
    }
    if (values.some((v) => String(v ?? '').trim() !== '')) {
      matrix.push(values);
    }
  });

  if (matrix.length < 2) return [];
  const headerIdx = detectHeaderRowIndex(matrix);
  const headers = matrix[headerIdx].map((h) => String(h ?? '').trim());
  const out: Record<string, unknown>[] = [];

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const vals = matrix[r];
    if (!vals.some((v) => String(v ?? '').trim() !== '')) continue;
    const firstVal = String(vals[0] ?? '').trim();
    // Skip auto-generated footer/totals rows if someone re-imports an exported report
    if (firstVal.startsWith('الإجمالي (') || firstVal.startsWith('تم إنشاء هذا التقرير')) continue;
    const obj: Record<string, unknown> = {};
    let hasData = false;
    headers.forEach((h, c) => {
      if (!h) return;
      const v = vals[c] ?? '';
      if (String(v).trim() !== '') hasData = true;
      obj[h] = v;
    });
    if (hasData) out.push(obj);
  }

  return out;
}
