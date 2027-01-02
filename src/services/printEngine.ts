import { LabelElement, LabelTemplate, Product, ProductVariant, Tenant, Unit, VariantUnit } from '../types/pos';
import { isMultiUnitEnabled, resolveVariantUnitPrice } from '../utils/variantUnits';

export interface LabelDataContext {
  tenant: Tenant;
  branchName: string;
  categoryName: string;
  product: Product;
  variant: ProductVariant;
  unit?: Unit | null;
  variantUnit?: VariantUnit | null;
  unitName?: string;
  unitPrice?: number;
  unitBarcode?: string;
}

export function isAdditionalUnitLabelContext(ctx: LabelDataContext): boolean {
  return Boolean(
    isMultiUnitEnabled(ctx.tenant?.settings) &&
      ctx.variantUnit &&
      !ctx.variantUnit.isBase
  );
}

export function resolveEffectiveLabelBarcode(ctx: LabelDataContext): string {
  if (isAdditionalUnitLabelContext(ctx)) {
    const unitBc = (ctx.unitBarcode || ctx.variantUnit?.barcode || '').trim();
    if (unitBc) return unitBc;
  }
  return (ctx.variant.barcode || '').trim();
}

export function resolveEffectiveLabelPrice(ctx: LabelDataContext): number {
  if (isAdditionalUnitLabelContext(ctx)) {
    if (typeof ctx.unitPrice === 'number' && Number.isFinite(ctx.unitPrice)) {
      return ctx.unitPrice;
    }
    return resolveVariantUnitPrice(ctx.variant, ctx.variantUnit, ctx.tenant.settings.decimals);
  }
  return Number(ctx.variant.price || 0);
}

export function resolveEffectiveLabelUnitName(ctx: LabelDataContext): string {
  const fromContext = (ctx.unitName || ctx.unit?.name || ctx.unit?.shortName || '').trim();
  if (fromContext) return fromContext;
  return (ctx.variant.name || '').trim();
}

export function resolveBarcodeValue(el: LabelElement, ctx: LabelDataContext): string {
  const barcode = resolveEffectiveLabelBarcode(ctx);
  const sku = (ctx.variant.sku || '').trim();
  if (el.dynamicField === 'sku') return sku || barcode;
  if (el.dynamicField === 'unit_barcode') return barcode || sku;
  return barcode || sku;
}

export function resolveElementText(el: LabelElement, ctx: LabelDataContext): string {
  if (el.type === 'fixed_text') return el.text || '';
  const effectivePrice = resolveEffectiveLabelPrice(ctx);
  const priceStr = `${effectivePrice.toFixed(ctx.tenant.settings.decimals)} ${ctx.tenant.settings.currency}`;
  const effectiveBarcode = resolveEffectiveLabelBarcode(ctx);
  switch (el.dynamicField) {
    case 'product_name':
      return ctx.product.name;
    case 'variant_name':
      return ctx.variant.name;
    case 'price':
    case 'unit_price':
      return priceStr;
    case 'barcode':
    case 'unit_barcode':
      return effectiveBarcode || (ctx.variant.sku || '').trim();
    case 'unit_name':
      return resolveEffectiveLabelUnitName(ctx);
    case 'category':
      return ctx.categoryName;
    case 'sku':
      return (ctx.variant.sku || '').trim();
    case 'branch_name':
      return ctx.branchName;
    case 'tenant_name':
      return ctx.tenant.name;
    default:
      return el.text || effectiveBarcode || (ctx.variant.sku || '').trim();
  }
}

const mmToDots = (mm: number, dpi: 203 | 300) => Math.round((mm / 25.4) * dpi);

export interface PrinterCodeOptions {
  multiColumn?: boolean;
}

function expandItemsForMultiCol(
  items: { ctx: LabelDataContext; copies: number }[],
  cols: number
): LabelDataContext[][] {
  const flat: LabelDataContext[] = [];
  for (const { ctx, copies } of items) {
    const count = Math.max(1, copies);
    for (let i = 0; i < count; i += 1) {
      flat.push(ctx);
    }
  }
  const rows: LabelDataContext[][] = [];
  for (let i = 0; i < flat.length; i += cols) {
    rows.push(flat.slice(i, i + cols));
  }
  return rows;
}

export function generateZPL(
  template: LabelTemplate,
  items: { ctx: LabelDataContext; copies: number }[],
  options?: PrinterCodeOptions
): string {
  const cols = options?.multiColumn && template.columns > 1 ? Math.max(2, template.columns) : 1;
  const gapX = Math.max(0, Number(template.gapXMm ?? 0));
  const rowWidthMm = cols > 1 ? cols * template.widthMm + (cols - 1) * gapX : template.widthMm;
  const pw = mmToDots(rowWidthMm, template.dpi);
  const ll = mmToDots(template.heightMm, template.dpi);
  const gapY = Number(template.gapYMm ?? 0);
  const blocks: string[] = [];

  const renderZplSlot = (ctx: LabelDataContext, colOffsetMm: number, lines: string[], state: { hasArabic: boolean }) => {
    const offsetDots = mmToDots(colOffsetMm, template.dpi);
    for (const el of template.elements) {
      const x = mmToDots(el.xMm, template.dpi) + offsetDots;
      const y = mmToDots(el.yMm, template.dpi);
      const w = Math.max(4, mmToDots(el.wMm, template.dpi));
      const h = Math.max(4, mmToDots(el.hMm, template.dpi));
      const rotMap: Record<number, string> = { 0: 'N', 90: 'R', 180: 'I', 270: 'B' };
      const ori = rotMap[el.rotation] || 'N';
      const val = resolveElementText(el, ctx);
      if (/[\u0600-\u06FF]/.test(val)) state.hasArabic = true;

      if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
        const fontDots = Math.max(18, Math.round(el.fontSizePt * (template.dpi === 300 ? 4.1 : 2.8)));
        lines.push(
          `^FO${x},${y}^A0${ori},${fontDots},${Math.round(fontDots * 0.85)}^FB${w},2,0,${el.align === 'center' ? 'C' : el.align === 'left' ? 'L' : 'R'},0^FD${val}^FS`
        );
      } else if (el.type === 'barcode') {
        const barcodeVal = resolveBarcodeValue(el, ctx);
        const captionReserveDots = mmToDots(
          Math.min(el.hMm * 0.42, Math.max(2.2, el.fontSizePt * (25.4 / 72) * 1.15)),
          template.dpi
        );
        const barH = Math.max(16, Math.min(h, h - captionReserveDots));
        const estModules = Math.max(45, barcodeVal.length * 11 + 45);
        const modW = Math.max(1, Math.min(template.dpi === 300 ? 3 : 2, Math.floor(w / estModules) || 1));
        lines.push(`^FO${x},${y}^BY${modW},2,${barH}^BC${ori},${barH},Y,N,N^FD${barcodeVal}^FS`);
      } else if (el.type === 'qr') {
        const qrMag = Math.max(2, Math.min(10, Math.floor(Math.min(w, h) / 34)));
        lines.push(`^FO${x},${y}^BQ${ori},2,${qrMag}^FDQA,${resolveBarcodeValue(el, ctx)}^FS`);
      } else if (el.type === 'line') {
        lines.push(`^FO${x},${y}^GB${w},${Math.max(2, h)},${Math.max(2, h)}^FS`);
      } else if (el.type === 'rect') {
        const stroke = template.dpi === 300 ? 3 : 2;
        lines.push(`^FO${x},${y}^GB${Math.max(stroke, w)},${Math.max(stroke, h)},${stroke}^FS`);
      }
    }
  };

  if (cols > 1) {
    const rows = expandItemsForMultiCol(items, cols);
    for (const row of rows) {
      const lines: string[] = ['^XA', '^CI28', gapY > 0 ? '^MNY' : '^MNN', `^PW${pw}`, `^LL${ll}`];
      const state = { hasArabic: false };
      row.forEach((ctx, colIdx) => renderZplSlot(ctx, colIdx * (template.widthMm + gapX), lines, state));
      if (state.hasArabic) {
        lines.splice(5, 0, '^FX Arabic RTL text requires a Unicode font (e.g. Swiss721/TT0003M) preloaded on printer^FS');
      }
      lines.push(`^PQ1,0,1,Y`, '^XZ');
      blocks.push(lines.join('\n'));
    }
    return blocks.join('\n\n');
  }

  for (const { ctx, copies } of items) {
    const lines: string[] = ['^XA', '^CI28', gapY > 0 ? '^MNY' : '^MNN', `^PW${pw}`, `^LL${ll}`];
    const state = { hasArabic: false };
    renderZplSlot(ctx, 0, lines, state);
    if (state.hasArabic) {
      lines.splice(5, 0, '^FX Arabic RTL text requires a Unicode font (e.g. Swiss721/TT0003M) preloaded on printer^FS');
    }
    lines.push(`^PQ${Math.max(1, copies)},0,1,Y`);
    lines.push('^XZ');
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function generateTSPL(
  template: LabelTemplate,
  items: { ctx: LabelDataContext; copies: number }[],
  options?: PrinterCodeOptions
): string {
  const cols = options?.multiColumn && template.columns > 1 ? Math.max(2, template.columns) : 1;
  const gapX = Math.max(0, Number(template.gapXMm ?? 0));
  const rowWidthMm = cols > 1 ? cols * template.widthMm + (cols - 1) * gapX : template.widthMm;
  const blocks: string[] = [];
  const gapY = Math.max(0, Number(template.gapYMm ?? 0));
  const stroke = template.dpi === 300 ? 3 : 2;

  const renderTsplSlot = (ctx: LabelDataContext, colOffsetMm: number, lines: string[]) => {
    const offsetDots = mmToDots(colOffsetMm, template.dpi);
    for (const el of template.elements) {
      const x = mmToDots(el.xMm, template.dpi) + offsetDots;
      const y = mmToDots(el.yMm, template.dpi);
      const w = Math.max(4, mmToDots(el.wMm, template.dpi));
      const h = Math.max(4, mmToDots(el.hMm, template.dpi));
      const val = resolveElementText(el, ctx).replace(/"/g, "'");
      if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
        const fontMul = Math.max(
          1,
          Math.min(10, Math.round((el.fontSizePt * (template.dpi === 300 ? 1.45 : 1)) / 5.5))
        );
        lines.push(`TEXT ${x},${y},"0",${el.rotation},${fontMul},${fontMul},"${val}"`);
      } else if (el.type === 'barcode') {
        const barcodeVal = resolveBarcodeValue(el, ctx);
        const captionReserveDots = mmToDots(
          Math.min(el.hMm * 0.42, Math.max(2.2, el.fontSizePt * (25.4 / 72) * 1.15)),
          template.dpi
        );
        const barH = Math.max(16, Math.min(h, h - captionReserveDots));
        const estModules = Math.max(45, barcodeVal.length * 11 + 45);
        const narrow = Math.max(1, Math.min(template.dpi === 300 ? 3 : 2, Math.floor(w / estModules) || 1));
        lines.push(`BARCODE ${x},${y},"128",${barH},1,${el.rotation},${narrow},${narrow},"${barcodeVal}"`);
      } else if (el.type === 'qr') {
        const cellW = Math.max(2, Math.min(10, Math.floor(Math.min(w, h) / 29)));
        lines.push(`QRCODE ${x},${y},L,${cellW},A,${el.rotation},"${resolveBarcodeValue(el, ctx)}"`);
      } else if (el.type === 'line') {
        lines.push(`BAR ${x},${y},${w},${Math.max(stroke, h)}`);
      } else if (el.type === 'rect') {
        lines.push(`BOX ${x},${y},${x + w},${y + Math.max(stroke, h)},${stroke}`);
      }
    }
  };

  if (cols > 1) {
    const rows = expandItemsForMultiCol(items, cols);
    for (const row of rows) {
      const lines: string[] = [
        `SIZE ${rowWidthMm} mm, ${template.heightMm} mm`,
        `GAP ${gapY} mm, 0 mm`,
        `DIRECTION 1,0`,
        `CODEPAGE UTF-8`,
        `CLS`,
      ];
      row.forEach((ctx, colIdx) => renderTsplSlot(ctx, colIdx * (template.widthMm + gapX), lines));
      lines.push(`PRINT 1,1`);
      blocks.push(lines.join('\n'));
    }
    return blocks.join('\n\n');
  }

  for (const { ctx, copies } of items) {
    const lines: string[] = [
      `SIZE ${rowWidthMm} mm, ${template.heightMm} mm`,
      `GAP ${gapY} mm, 0 mm`,
      `DIRECTION 1,0`,
      `CODEPAGE UTF-8`,
      `CLS`,
    ];
    renderTsplSlot(ctx, 0, lines);
    lines.push(`PRINT ${Math.max(1, copies)},1`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function generateEPL(template: LabelTemplate, items: { ctx: LabelDataContext; copies: number }[]): string {
  const blocks: string[] = [];
  const gapY = Math.max(0, Number(template.gapYMm ?? 0));
  const stroke = template.dpi === 300 ? 3 : 2;
  const rotMap: Record<number, number> = { 0: 0, 90: 1, 180: 2, 270: 3 };
  for (const { ctx, copies } of items) {
    const lines: string[] = [
      'N',
      `q${mmToDots(template.widthMm, template.dpi)}`,
      `Q${mmToDots(template.heightMm, template.dpi)},${mmToDots(gapY, template.dpi)}`,
    ];
    for (const el of template.elements) {
      const x = mmToDots(el.xMm, template.dpi);
      const y = mmToDots(el.yMm, template.dpi);
      const w = Math.max(4, mmToDots(el.wMm, template.dpi));
      const h = Math.max(2, mmToDots(el.hMm, template.dpi));
      const rot = rotMap[el.rotation] ?? 0;
      const val = resolveElementText(el, ctx).replace(/"/g, "'");
      if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
        const fontId = el.fontSizePt >= 18 ? 5 : el.fontSizePt >= 12 ? 4 : el.fontSizePt >= 8 ? 3 : el.fontSizePt >= 6 ? 2 : 1;
        const mul =
          template.dpi === 300
            ? Math.max(1, Math.min(4, Math.round(el.fontSizePt / 9)))
            : Math.max(1, Math.min(4, Math.round(el.fontSizePt / 11)));
        lines.push(`A${x},${y},${rot},${fontId},${mul},${mul},N,"${val}"`);
      } else if (el.type === 'barcode') {
        const barcodeVal = resolveBarcodeValue(el, ctx);
        const captionReserveDots = mmToDots(
          Math.min(el.hMm * 0.42, Math.max(2.2, el.fontSizePt * (25.4 / 72) * 1.15)),
          template.dpi
        );
        const barH = Math.max(16, Math.min(h, h - captionReserveDots));
        const estModules = Math.max(45, barcodeVal.length * 11 + 45);
        const narrow = Math.max(1, Math.min(template.dpi === 300 ? 3 : 2, Math.floor(w / estModules) || 1));
        const wide = Math.min(6, narrow * 2);
        lines.push(`B${x},${y},${rot},1,${narrow},${wide},${barH},B,"${barcodeVal}"`);
      } else if (el.type === 'qr') {
        lines.push(`; NOTE: Standard EPL2 printers do not support 2D QR codes (use ZPL or TSPL) — "${resolveBarcodeValue(el, ctx)}"`);
      } else if (el.type === 'line') {
        lines.push(`LO${x},${y},${w},${Math.max(stroke, h)}`);
      } else if (el.type === 'rect') {
        lines.push(`X${x},${y},${stroke},${x + w},${y + Math.max(stroke, h)}`);
      }
    }
    lines.push(`P${Math.max(1, copies)}`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function generateEscPos(template: LabelTemplate, items: { ctx: LabelDataContext; copies: number }[]): string {
  const blocks: string[] = [];
  const gapY = Math.max(0, Number(template.gapYMm ?? 0));
  const sortedElements = [...(template.elements || [])].sort((a, b) =>
    a.yMm !== b.yMm ? a.yMm - b.yMm : a.xMm - b.xMm
  );

  for (const { ctx, copies } of items) {
    const lines: string[] = [
      `[INFO] ESC/POS Text Preview (معاينة أوامر نصية غير ثنائية)`,
      `[SIZE] ${template.widthMm}x${template.heightMm}mm | GAP ${gapY}mm | ${template.dpi} DPI | ${template.columns || 1}x${template.rows || 1}`,
      `[ESC @] Initialize Printer`,
    ];

    if (sortedElements.length === 0) {
      const effectivePrice = resolveEffectiveLabelPrice(ctx);
      const effectiveBarcode = resolveEffectiveLabelBarcode(ctx);
      const priceStr = `${effectivePrice.toFixed(ctx.tenant.settings.decimals)} ${ctx.tenant.settings.currency}`;
      lines.push(`[ESC a 1] [ESC E 1] ${ctx.tenant.name}`);
      lines.push(`[ESC E 0] ${ctx.product.name} - ${ctx.variant.name}`);
      lines.push(`[GS ! 17] PRICE: ${priceStr}`);
      lines.push(`[GS k 73] CODE128: ${effectiveBarcode || (ctx.variant.sku || '').trim()}`);
    } else {
      for (const el of sortedElements) {
        const alignCode = el.align === 'center' ? 1 : el.align === 'left' ? 0 : 2;
        const alignTag = `[ESC a ${alignCode}]`;
        const boldTag = el.fontWeight === 'bold' ? '[ESC E 1]' : '[ESC E 0]';
        const sizeTag = el.fontSizePt >= 14 ? '[GS ! 17]' : '[GS ! 0]';

        if (el.type === 'fixed_text' || el.type === 'dynamic_field') {
          lines.push(`${alignTag} ${boldTag} ${sizeTag} ${resolveElementText(el, ctx)}`);
        } else if (el.type === 'barcode') {
          const barDots = Math.max(24, Math.min(255, mmToDots(el.hMm, template.dpi)));
          lines.push(
            `${alignTag} [GS h ${barDots}] [GS k 73] ${el.barcodeFormat || 'CODE128'}: ${resolveBarcodeValue(el, ctx)}`
          );
        } else if (el.type === 'qr') {
          lines.push(`${alignTag} [GS ( k QR] ${resolveBarcodeValue(el, ctx)}`);
        } else if (el.type === 'line') {
          lines.push(`--------------------------------`);
        } else if (el.type === 'rect') {
          lines.push(`[BOX ${el.wMm}x${el.hMm}mm]`);
        }
      }
    }

    lines.push(`[COPIES: ${Math.max(1, copies)}] [GS V 66 0] Cut`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n---\n');
}

export function generateBarTenderCSV(items: { ctx: LabelDataContext; copies: number }[]): string {
  const header = ['SKU', 'Barcode', 'ProductName', 'VariantName', 'Category', 'Price', 'Currency', 'Branch', 'Copies'];
  const rows = items.map(({ ctx, copies }) => [
    `"${ctx.variant.sku}"`,
    `"${resolveEffectiveLabelBarcode(ctx)}"`,
    `"${ctx.product.name.replace(/"/g, '""')}"`,
    `"${ctx.variant.name.replace(/"/g, '""')}"`,
    `"${ctx.categoryName.replace(/"/g, '""')}"`,
    resolveEffectiveLabelPrice(ctx).toFixed(ctx.tenant.settings.decimals),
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
    <Barcode>${resolveEffectiveLabelBarcode(ctx)}</Barcode>
    <ProductName>${ctx.product.name}</ProductName>
    <VariantName>${ctx.variant.name}</VariantName>
    <Category>${ctx.categoryName}</Category>
    <Price>${resolveEffectiveLabelPrice(ctx).toFixed(ctx.tenant.settings.decimals)}</Price>
    <Currency>${ctx.tenant.settings.currency}</Currency>
    <Branch>${ctx.branchName}</Branch>
  </LabelRecord>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<BarTenderData>\n${records}\n</BarTenderData>`;
}
