import type { Category, Product } from '../types/pos';

export interface BarTenderRecord {
  product_id: string;
  barcode: string;
  name: string;
  variant: string;
  price: number;
  category: string;
  unit: string;
  branch_id: string;
}

export function buildBarTenderRecords(
  products: Product[],
  categories: Category[],
  branchId: string
): BarTenderRecord[] {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const rows: BarTenderRecord[] = [];
  for (const p of products) {
    const categoryName = catMap.get(p.categoryId) || '';
    for (const v of p.variants || []) {
      rows.push({
        product_id: p.id,
        barcode: v.barcode || v.sku || '',
        name: p.name,
        variant: v.name || '',
        price: Number(v.price || 0),
        category: categoryName,
        unit: v.unitId || '',
        branch_id: branchId,
      });
    }
  }
  return rows;
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function toBarTenderCsv(records: BarTenderRecord[]): string {
  const headers: (keyof BarTenderRecord)[] = [
    'product_id',
    'barcode',
    'name',
    'variant',
    'price',
    'category',
    'unit',
    'branch_id',
  ];
  const lines = [
    headers.join(','),
    ...records.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function toBarTenderXml(records: BarTenderRecord[]): string {
  const items = records
    .map(
      (r) =>
        `  <LabelItem>` +
        `<product_id>${escapeXml(r.product_id)}</product_id>` +
        `<barcode>${escapeXml(r.barcode)}</barcode>` +
        `<name>${escapeXml(r.name)}</name>` +
        `<variant>${escapeXml(r.variant)}</variant>` +
        `<price>${escapeXml(r.price)}</price>` +
        `<category>${escapeXml(r.category)}</category>` +
        `<unit>${escapeXml(r.unit)}</unit>` +
        `<branch_id>${escapeXml(r.branch_id)}</branch_id>` +
        `</LabelItem>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<BarTenderExport>\n${items}\n</BarTenderExport>\n`;
}

export function toBarTenderJson(records: BarTenderRecord[]): string {
  return JSON.stringify(
    {
      format: 'bartender-v1',
      exportedAt: new Date().toISOString(),
      count: records.length,
      items: records,
    },
    null,
    2
  );
}

export function downloadBarTenderFile(
  format: 'csv' | 'xml' | 'json',
  products: Product[],
  categories: Category[],
  branchId: string
): number {
  const records = buildBarTenderRecords(products, categories, branchId);
  let content = '';
  let mime = 'text/plain;charset=utf-8';
  if (format === 'csv') {
    content = toBarTenderCsv(records);
    mime = 'text/csv;charset=utf-8';
  } else if (format === 'xml') {
    content = toBarTenderXml(records);
    mime = 'application/xml;charset=utf-8';
  } else {
    content = toBarTenderJson(records);
    mime = 'application/json;charset=utf-8';
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bartender-labels-${branchId}-${new Date().toISOString().slice(0, 10)}.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return records.length;
}
