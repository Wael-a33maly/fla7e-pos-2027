import { LabelElement, LabelTemplate, Product, ProductVariant, Tenant } from '../types/pos';

export interface LabelDataContext {
  tenant: Tenant;
  branchName: string;
  categoryName: string;
  product: Product;
  variant: ProductVariant;
}

export function resolveBarcodeValue(el: LabelElement, ctx: LabelDataContext): string {
  const barcode = (ctx.variant.barcode || '').trim();
  const sku = (ctx.variant.sku || '').trim();
  if (el.dynamicField === 'sku') return sku || barcode;
  return barcode || sku;
}

export function resolveElementText(el: LabelElement, ctx: LabelDataContext): string {
  if (el.type === 'fixed_text') return el.text || '';
  const priceStr = `${ctx.variant.price.toFixed(ctx.tenant.settings.decimals)} ${ctx.tenant.settings.currency}`;
  switch (el.dynamicField) {
    case 'product_name':
      return ctx.product.name;
    case 'variant_name':
      return ctx.variant.name;
    case 'price':
      return priceStr;
    case 'barcode':
      return (ctx.variant.barcode || '').trim() || (ctx.variant.sku || '').trim();
    case 'category':
      return ctx.categoryName;
    case 'sku':
      return (ctx.variant.sku || '').trim();
    case 'branch_name':
      return ctx.branchName;
    case 'tenant_name':
      return ctx.tenant.name;
    default:
      return el.text || (ctx.variant.barcode || '').trim() || (ctx.variant.sku || '').trim();
  }
}

const mmToDots = (mm: number, dpi: 203 | 300) => Math.round((mm / 25.4) * dpi);

export function generateZPL(template: LabelTemplate, items: { ctx: LabelDataContext; copies: number }[]): string {
  const pw = mmToDots(template.widthMm, template.dpi);
  const ll = mmToDots(template.heightMm, template.dpi);
  const blocks: string[] = [];

  for (const { ctx, copies } of items) {
    const lines: string[] = ['^XA', `^CI28`, `^PW${pw}`, `^LL${ll}`];
    for (const el of template.elements) {
      const x = mmToDots(el.xMm, template.dpi);
      const y = mmToDots(el.yMm, template.dpi);
      const w = mmToDots(el.wMm, template.dpi);
      const h = mmToDots(el.hMm, template.dpi);
      const rotMap: Record<number, string> = { 0: 'N', 90: 'R', 180: 'I', 270: 'B' };
      const ori = rotMap[el.rotation] || 'N';
      const val = resolveElementText(el, ctx);

      if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
        const fontDots = Math.max(18, Math.round(el.fontSizePt * (template.dpi === 300 ? 4.1 : 2.8)));
        lines.push(`^FO${x},${y}^A0${ori},${fontDots},${Math.round(fontDots * 0.85)}^FB${w},2,0,${el.align === 'center' ? 'C' : el.align === 'left' ? 'L' : 'R'},0^FD${val}^FS`);
      } else if (el.type === 'barcode') {
        lines.push(`^FO${x},${y}^BY2,2,${Math.max(40, h - 18)}^BC${ori},${Math.max(40, h - 18)},Y,N,N^FD${resolveBarcodeValue(el, ctx)}^FS`);
      } else if (el.type === 'qr') {
        lines.push(`^FO${x},${y}^BQ${ori},2,4^FDQA,${resolveBarcodeValue(el, ctx)}^FS`);
      } else if (el.type === 'line') {
        lines.push(`^FO${x},${y}^GB${w},${Math.max(2, h)},${Math.max(2, h)}^FS`);
      } else if (el.type === 'rect') {
        lines.push(`^FO${x},${y}^GB${w},${h},2^FS`);
      }
    }
    lines.push(`^PQ${Math.max(1, copies)},0,1,Y`);
    lines.push('^XZ');
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function generateTSPL(template: LabelTemplate, items: { ctx: LabelDataContext; copies: number }[]): string {
  const blocks: string[] = [];
  for (const { ctx, copies } of items) {
    const lines: string[] = [
      `SIZE ${template.widthMm} mm, ${template.heightMm} mm`,
      `GAP ${template.gapYMm} mm, 0 mm`,
      `DIRECTION 1,0`,
      `CODEPAGE UTF-8`,
      `CLS`,
    ];
    for (const el of template.elements) {
      const x = mmToDots(el.xMm, template.dpi);
      const y = mmToDots(el.yMm, template.dpi);
      const val = resolveElementText(el, ctx).replace(/"/g, "'");
      if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
        lines.push(`TEXT ${x},${y},"0",${el.rotation},1,1,"${val}"`);
      } else if (el.type === 'barcode') {
        const h = mmToDots(el.hMm, template.dpi);
        lines.push(`BARCODE ${x},${y},"128",${Math.max(36, h - 14)},1,${el.rotation},2,2,"${resolveBarcodeValue(el, ctx)}"`);
      } else if (el.type === 'qr') {
        lines.push(`QRCODE ${x},${y},L,4,A,${el.rotation},"${resolveBarcodeValue(el, ctx)}"`);
      } else if (el.type === 'line' || el.type === 'rect') {
        const w = mmToDots(el.wMm, template.dpi);
        const h = mmToDots(el.hMm, template.dpi);
        lines.push(`BOX ${x},${y},${x + w},${y + Math.max(2, h)},2`);
      }
    }
    lines.push(`PRINT ${Math.max(1, copies)},1`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function generateEPL(template: LabelTemplate, items: { ctx: LabelDataContext; copies: number }[]): string {
  const blocks: string[] = [];
  for (const { ctx, copies } of items) {
    const lines: string[] = [
      'N',
      `q${mmToDots(template.widthMm, template.dpi)}`,
      `Q${mmToDots(template.heightMm, template.dpi)},${mmToDots(template.gapYMm, template.dpi)}`,
    ];
    for (const el of template.elements) {
      const x = mmToDots(el.xMm, template.dpi);
      const y = mmToDots(el.yMm, template.dpi);
      const val = resolveElementText(el, ctx).replace(/"/g, "'");
      if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
        lines.push(`A${x},${y},0,3,1,1,N,"${val}"`);
      } else if (el.type === 'barcode') {
        const h = mmToDots(el.hMm, template.dpi);
        lines.push(`B${x},${y},0,1,2,4,${Math.max(36, h - 14)},B,"${resolveBarcodeValue(el, ctx)}"`);
      } else if (el.type === 'line') {
        lines.push(`LO${x},${y},${mmToDots(el.wMm, template.dpi)},3`);
      }
    }
    lines.push(`P${Math.max(1, copies)}`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function generateEscPos(template: LabelTemplate, items: { ctx: LabelDataContext; copies: number }[]): string {
  const blocks: string[] = [];
  for (const { ctx, copies } of items) {
    const priceStr = `${ctx.variant.price.toFixed(ctx.tenant.settings.decimals)} ${ctx.tenant.settings.currency}`;
    blocks.push(
      [
        `[ESC @] Initialize Printer`,
        `[ESC a 1] Align Center`,
        `[ESC E 1] ${ctx.tenant.name}`,
        `[ESC E 0] ${ctx.product.name} - ${ctx.variant.name}`,
        `[GS ! 17] PRICE: ${priceStr}`,
        `[GS k 73] CODE128: ${(ctx.variant.barcode || '').trim() || (ctx.variant.sku || '').trim()}`,
        `[COPIES: ${copies}] [GS V 66 0] Cut`,
      ].join('\n')
    );
  }
  return blocks.join('\n---\n');
}

export function generateBarTenderCSV(items: { ctx: LabelDataContext; copies: number }[]): string {
  const header = ['SKU', 'Barcode', 'ProductName', 'VariantName', 'Category', 'Price', 'Currency', 'Branch', 'Copies'];
  const rows = items.map(({ ctx, copies }) => [
    `"${ctx.variant.sku}"`,
    `"${ctx.variant.barcode}"`,
    `"${ctx.product.name.replace(/"/g, '""')}"`,
    `"${ctx.variant.name.replace(/"/g, '""')}"`,
    `"${ctx.categoryName.replace(/"/g, '""')}"`,
    ctx.variant.price.toFixed(ctx.tenant.settings.decimals),
    `"${ctx.tenant.settings.currency}"`,
    `"${ctx.branchName.replace(/"/g, '""')}"`,
    String(copies),
  ]);
  return '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function generateBarTenderXML(items: { ctx: LabelDataContext; copies: number }[]): string {
  const records = items
    .map(
      ({ ctx, copies }) => `  <LabelRecord copies="${copies}">
    <SKU>${ctx.variant.sku}</SKU>
    <Barcode>${ctx.variant.barcode}</Barcode>
    <ProductName>${ctx.product.name}</ProductName>
    <VariantName>${ctx.variant.name}</VariantName>
    <Category>${ctx.categoryName}</Category>
    <Price>${ctx.variant.price.toFixed(ctx.tenant.settings.decimals)}</Price>
    <Currency>${ctx.tenant.settings.currency}</Currency>
    <Branch>${ctx.branchName}</Branch>
  </LabelRecord>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<BarTenderData>\n${records}\n</BarTenderData>`;
}
