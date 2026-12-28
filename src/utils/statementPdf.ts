import type { FormalStatementModel, FormalStatementRow } from '../components/statements/FormalAccountStatement';
import { formatDateEn, formatDateTimeEn } from './formatters';
import { numberToArabicTafqeet } from './tafqeetAr';
import {
  ELECTRONIC_REVIEW_NOTICE_AR,
  ELECTRONIC_REVIEW_NOTICE_EN,
  sanitizePdfFilename,
  type GeneratedPdfResult,
} from './pdfShare';

const A4_W_PX = 794;
const A4_H_PX = 1123;
const PAD_X = 28;
const PAD_TOP = 18;
const PAD_BOTTOM = 16;
const INNER_W = A4_W_PX - PAD_X * 2;
const FOOTER_RESERVE = 40;
const MAX_BODY_H = A4_H_PX - PAD_TOP - PAD_BOTTOM - FOOTER_RESERVE;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeImgSrc(url?: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:image/') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function buildLetterheadHtml(model: FormalStatementModel): string {
  const isCustomer = model.kind === 'customer';
  const {
    logoDataUrl,
    companyAddress,
    companyPhone,
    companyEmail,
    companyTaxNumber,
    companyCommercialReg,
  } = model.tenant.settings;
  const logo = safeImgSrc(logoDataUrl);
  const currency = model.tenant.settings.currency || 'د.ك';
  const branchAndAddress = [
    model.currentBranch?.name ? `الفرع: ${model.currentBranch.name}` : '',
    companyAddress || model.currentBranch?.address || '',
  ]
    .filter(Boolean)
    .join(' — ');
  const contactAndRegParts = [
    companyPhone ? `<span>هاتف: <strong dir="ltr" style="color:#1e293b;">${esc(companyPhone)}</strong></span>` : '',
    companyEmail ? `<span dir="ltr" style="color:#1e293b;">${esc(companyEmail)}</span>` : '',
    companyCommercialReg ? `<span style="font-family:monospace;">س.ت: ${esc(companyCommercialReg)}</span>` : '',
    companyTaxNumber ? `<span style="font-family:monospace;">ضريبي: ${esc(companyTaxNumber)}</span>` : '',
  ].filter(Boolean);

  return `
    <div style="height:4px;background:#0f2942;margin:-${PAD_TOP}px -${PAD_X}px 10px -${PAD_X}px;"></div>
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:14px;border-bottom:2px solid #0f2942;padding-bottom:8px;">
      <div style="display:flex;align-items:flex-start;gap:11px;flex:1;min-width:0;">
        ${
          logo
            ? `<div style="width:52px;height:52px;border:1px solid #cbd5e1;padding:3px;display:flex;align-items:center;justify-content:center;flex-shrink:0;background:#fff;">
                 <img src="${esc(logo)}" alt="" style="max-width:100%;max-height:100%;object-fit:contain;" />
               </div>`
            : ''
        }
        <div style="min-width:0;">
          <div style="font-size:15.5px;font-weight:800;color:#0f2942;line-height:1.25;">${esc(model.tenant.name)}</div>
          ${
            branchAndAddress
              ? `<div style="font-size:9.3px;font-weight:600;color:#334155;line-height:1.35;margin-top:2px;">${esc(branchAndAddress)}</div>`
              : ''
          }
          ${
            contactAndRegParts.length > 0
              ? `<div style="font-size:8.9px;color:#475569;line-height:1.4;margin-top:2px;display:flex;flex-wrap:wrap;gap:9px;">${contactAndRegParts.join('')}</div>`
              : ''
          }
        </div>
      </div>

      <div style="width:288px;flex-shrink:0;">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding-bottom:4px;">
          <span style="font-size:14.5px;font-weight:900;color:#0f2942;line-height:1.15;white-space:nowrap;">
            ${isCustomer ? 'كشف حساب عميل' : 'كشف حساب مورد'}
          </span>
          <span dir="ltr" style="font-size:7.3px;font-weight:700;letter-spacing:0.1em;color:#64748b;white-space:nowrap;">
            ${isCustomer ? 'STATEMENT OF ACCOUNT' : 'SUPPLIER STATEMENT'}
          </span>
        </div>
        <table style="width:100%;border-collapse:collapse;border:1px solid #94a3b8;font-size:8.9px;">
          <tbody>
            <tr style="border-bottom:1px solid #cbd5e1;">
              <td style="background:#f1f5f9;padding:2px 5px;font-weight:700;color:#334155;border-left:1px solid #cbd5e1;white-space:nowrap;">الرقم</td>
              <td dir="ltr" style="padding:2px 5px;font-family:monospace;font-weight:700;color:#0f2942;border-left:1px solid #cbd5e1;white-space:nowrap;">${esc(model.statementRef)}</td>
              <td style="background:#f1f5f9;padding:2px 5px;font-weight:700;color:#334155;border-left:1px solid #cbd5e1;white-space:nowrap;">العملة</td>
              <td style="padding:2px 5px;font-weight:700;color:#0f172a;white-space:nowrap;">${esc(currency)}</td>
            </tr>
            <tr>
              <td style="background:#f1f5f9;padding:2px 5px;font-weight:700;color:#334155;border-left:1px solid #cbd5e1;white-space:nowrap;">الفترة</td>
              <td style="padding:2px 5px;color:#0f172a;border-left:1px solid #cbd5e1;white-space:nowrap;">${esc(model.periodFrom || 'البداية')} — ${esc(
    model.periodTo || formatDateEn(model.generatedAt)
  )}</td>
              <td style="background:#f1f5f9;padding:2px 5px;font-weight:700;color:#334155;border-left:1px solid #cbd5e1;white-space:nowrap;">الإصدار</td>
              <td dir="ltr" style="padding:2px 5px;color:#0f172a;white-space:nowrap;">${esc(formatDateTimeEn(model.generatedAt))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function buildContinuationHeaderHtml(model: FormalStatementModel, pageNum: number, totalPages: number): string {
  const isCustomer = model.kind === 'customer';
  return `
    <div style="height:4px;background:#0f2942;margin:-${PAD_TOP}px -${PAD_X}px 14px -${PAD_X}px;"></div>
    <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1.5px solid #0f2942;padding-bottom:8px;margin-bottom:12px;">
      <div>
        <div style="font-size:12.5px;font-weight:800;color:#0f2942;">${esc(model.tenant.name)} — ${
    isCustomer ? 'كشف حساب عميل (تابع)' : 'كشف حساب مورد (تابع)'
  }</div>
        <div style="font-size:10px;color:#475569;margin-top:2px;">
          ${isCustomer ? 'العميل' : 'المورد'}: <strong style="color:#0f172a;">${esc(model.party.name)}</strong>
          ${model.party.accountNumber ? ` · رقم الحساب: <strong>${esc(model.party.accountNumber)}</strong>` : ''}
        </div>
      </div>
      <div style="text-align:left;font-size:9.8px;color:#475569;">
        <div dir="ltr" style="font-family:monospace;font-weight:700;color:#0f2942;">${esc(model.statementRef)}</div>
        <div style="margin-top:2px;font-weight:700;">صفحة ${pageNum} من ${totalPages}</div>
      </div>
    </div>
  `;
}

function buildPartyAndSummaryHtml(model: FormalStatementModel): string {
  const isCustomer = model.kind === 'customer';
  const balanceAbs = Math.abs(model.finalBalance);
  const balanceStatusLabel = isCustomer
    ? model.finalBalance > 0.0001
      ? 'مدين — مستحق على العميل'
      : model.finalBalance < -0.0001
      ? 'دائن — رصيد لصالح العميل'
      : 'متزن — لا توجد ذمة'
    : model.finalBalance > 0.0001
    ? 'دائن — مستحق دفعه للمورد'
    : model.finalBalance < -0.0001
    ? 'مدين — رصيد لنا عند المورد'
    : 'متزن — لا توجد ذمة';

  const partyMeta = [
    model.party.accountNumber ? `<span style="font-family:monospace;color:#475569;">· حساب: ${esc(model.party.accountNumber)}</span>` : '',
    model.party.phone ? `<span style="color:#475569;">· هاتف: <strong dir="ltr" style="color:#0f172a;">${esc(model.party.phone)}</strong></span>` : '',
    model.party.region || model.party.address
      ? `<span style="color:#475569;">· ${esc([model.party.region, model.party.address].filter(Boolean).join(' — '))}</span>`
      : '',
    model.party.taxNumber ? `<span style="font-family:monospace;color:#475569;">· ضريبي: ${esc(model.party.taxNumber)}</span>` : '',
    model.party.salesRepName ? `<span style="color:#475569;">· المندوب: <strong style="color:#0f172a;">${esc(model.party.salesRepName)}</strong></span>` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const summaryCells = model.summary
    .map((item, idx) => {
      const color =
        item.tone === 'return' ? '#7f1d1d' : item.tone === 'payment' ? '#14532d' : '#0f172a';
      const borderStyle = idx > 0 ? 'border-right:1px solid #e2e8f0;' : '';
      return `
        <div style="flex:1;min-width:74px;padding:4px 7px;${borderStyle}">
          <div style="font-size:8px;font-weight:600;color:#64748b;line-height:1.2;">${esc(item.label)}</div>
          <div style="font-size:10px;font-weight:700;color:${color};margin-top:1px;white-space:nowrap;">${esc(
        model.formatMoney(item.amount)
      )}</div>
        </div>`;
    })
    .join('');

  return `
    <div style="border:1px solid #94a3b8;margin-top:8px;">
      <div style="background:#f8fafc;border-bottom:1px solid #cbd5e1;padding:4px 9px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:9.3px;">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;">
          <strong style="color:#0f2942;">${isCustomer ? 'العميل:' : 'المورد:'}</strong>
          <strong style="font-size:11.5px;color:#0f172a;">${esc(model.party.name)}</strong>
          ${partyMeta}
        </div>
        <span style="font-size:8.8px;font-weight:600;color:#475569;white-space:nowrap;">عدد الحركات: <strong style="color:#0f2942;">${model.rows.length}</strong></span>
      </div>
      <div style="display:flex;align-items:stretch;background:#fff;">
        <div style="flex:1;display:flex;flex-wrap:wrap;align-items:stretch;">
          ${summaryCells}
        </div>
        <div style="background:#f1f5f9;border-right:2px solid #0f2942;padding:4px 10px;display:flex;align-items:center;gap:10px;flex-shrink:0;">
          <div>
            <div style="font-size:8.6px;font-weight:800;color:#0f2942;line-height:1.2;">الرصيد الختامي</div>
            <div style="font-size:7.8px;font-weight:600;color:#475569;line-height:1.2;">${esc(balanceStatusLabel)}</div>
          </div>
          <div style="font-size:12.5px;font-weight:900;color:#0f2942;white-space:nowrap;">
            ${esc(model.formatMoney(balanceAbs))}
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildTableHeadHtml(model: FormalStatementModel): string {
  const isCustomer = model.kind === 'customer';
  return `
    <thead>
      <tr style="background:#0f2942;color:#ffffff;font-size:9.8px;">
        <th style="padding:7px 6px;font-weight:700;text-align:right;border-left:1px solid rgba(255,255,255,0.2);width:68px;white-space:nowrap;">التاريخ</th>
        <th style="padding:7px 6px;font-weight:700;text-align:right;border-left:1px solid rgba(255,255,255,0.2);width:84px;white-space:nowrap;">المرجع</th>
        <th style="padding:7px 6px;font-weight:700;text-align:right;border-left:1px solid rgba(255,255,255,0.2);white-space:nowrap;">نوع المستند</th>
        <th style="padding:7px 6px;font-weight:700;text-align:left;border-left:1px solid rgba(255,255,255,0.2);width:72px;white-space:nowrap;">${isCustomer ? 'مدين' : 'دائن (له)'}</th>
        <th style="padding:7px 6px;font-weight:700;text-align:left;border-left:1px solid rgba(255,255,255,0.2);width:72px;white-space:nowrap;">${isCustomer ? 'دائن' : 'مدين (مسدد)'}</th>
        <th style="padding:7px 8px;font-weight:700;text-align:left;width:90px;white-space:nowrap;">الرصيد</th>
      </tr>
    </thead>
  `;
}

function buildOpeningRowHtml(model: FormalStatementModel): string {
  return `
    <tr style="background:#f1f5f9;border-bottom:1px solid #cbd5e1;font-weight:600;font-size:9.6px;color:#0f172a;">
      <td style="padding:6px;border-left:1px solid #e2e8f0;white-space:nowrap;color:#475569;">${esc(model.openingBalanceDate || '—')}</td>
      <td style="padding:6px;font-family:monospace;border-left:1px solid #e2e8f0;white-space:nowrap;color:#334155;">OPENING</td>
      <td style="padding:6px;border-left:1px solid #e2e8f0;white-space:nowrap;">رصيد افتتاحي${
        model.openingBalanceInstallmentTag
          ? `<div style="font-size:8.5px;color:#475569;">${esc(model.openingBalanceInstallmentTag)}</div>`
          : ''
      }</td>
      <td style="padding:6px;text-align:left;border-left:1px solid #e2e8f0;white-space:nowrap;">${esc(
        model.formatMoney(model.openingBalance)
      )}</td>
      <td style="padding:6px;text-align:left;border-left:1px solid #e2e8f0;color:#94a3b8;">—</td>
      <td style="padding:6px 8px;text-align:left;font-weight:800;white-space:nowrap;color:#0f2942;">${esc(
        model.formatMoney(model.openingBalance)
      )}</td>
    </tr>
  `;
}

function buildSpecialCarryRowHtml(label: string, balanceText: string, bg: string): string {
  return `
    <tr style="background:${bg};border-bottom:1px solid #94a3b8;font-weight:700;font-size:9.6px;color:#0f2942;">
      <td colspan="5" style="padding:6px 8px;border-left:1px solid #cbd5e1;">${esc(label)}</td>
      <td style="padding:6px 8px;text-align:left;white-space:nowrap;font-weight:800;">${esc(balanceText)}</td>
    </tr>
  `;
}

function buildMovementRowHtml(
  r: FormalStatementRow,
  idx: number,
  formatMoney: (n: number) => string
): string {
  const bg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';
  const typeColor =
    r.tone === 'return'
      ? '#7f1d1d'
      : r.tone === 'payment'
      ? '#14532d'
      : r.tone === 'adjustment'
      ? '#78350f'
      : '#0f172a';

  return `
    <tr style="background:${bg};border-bottom:1px solid #cbd5e1;font-size:9.6px;color:#0f172a;">
      <td style="padding:6px;border-left:1px solid #e2e8f0;white-space:nowrap;color:#334155;">${esc(r.displayDate)}</td>
      <td style="padding:6px;font-family:monospace;font-weight:700;color:#0f2942;border-left:1px solid #e2e8f0;white-space:nowrap;">${esc(r.referenceNo)}</td>
      <td style="padding:6px;border-left:1px solid #e2e8f0;white-space:nowrap;font-weight:600;color:${typeColor};">${esc(r.typeLabel)}</td>
      <td style="padding:6px;text-align:left;font-weight:600;border-left:1px solid #e2e8f0;white-space:nowrap;">${r.debit > 0 ? esc(formatMoney(r.debit)) : '—'}</td>
      <td style="padding:6px;text-align:left;font-weight:600;color:#14532d;border-left:1px solid #e2e8f0;white-space:nowrap;">${r.credit > 0 ? esc(formatMoney(r.credit)) : '—'}</td>
      <td style="padding:6px 8px;text-align:left;font-weight:800;color:#0f2942;white-space:nowrap;">${esc(formatMoney(r.runningBalance))}</td>
    </tr>
  `;
}

function buildTableFootHtml(model: FormalStatementModel): string {
  const footerDebitTotal = model.visibleDebitTotal + (model.openingBalance > 0 ? model.openingBalance : 0);
  const balanceAbs = Math.abs(model.finalBalance);

  return `
    <tfoot>
      <tr style="background:#f1f5f9;border-top:2px solid #0f2942;font-weight:800;font-size:9.8px;color:#0f172a;">
        <td colspan="3" style="padding:7px 8px;border-left:1px solid #cbd5e1;">الإجماليات والرصيد الختامي (${model.rows.length} حركة)</td>
        <td style="padding:7px 6px;text-align:left;border-left:1px solid #cbd5e1;white-space:nowrap;">${esc(model.formatMoney(footerDebitTotal))}</td>
        <td style="padding:7px 6px;text-align:left;border-left:1px solid #cbd5e1;white-space:nowrap;color:#14532d;">${esc(model.formatMoney(model.visibleCreditTotal))}</td>
        <td style="padding:7px 8px;text-align:left;white-space:nowrap;color:#0f2942;">${esc(model.formatMoney(balanceAbs))}</td>
      </tr>
    </tfoot>
  `;
}

function buildTafqeetHtml(model: FormalStatementModel): string {
  const isCustomer = model.kind === 'customer';
  const currency = model.tenant.settings.currency || 'د.ك';
  const balanceAbs = Math.abs(model.finalBalance);
  const balanceStatusLabel = isCustomer
    ? model.finalBalance > 0.0001
      ? 'مدين — مستحق على العميل'
      : model.finalBalance < -0.0001
      ? 'دائن — رصيد لصالح العميل'
      : 'متزن — لا توجد ذمة'
    : model.finalBalance > 0.0001
    ? 'دائن — مستحق دفعه للمورد'
    : model.finalBalance < -0.0001
    ? 'مدين — رصيد لنا عند المورد'
    : 'متزن — لا توجد ذمة';

  const tafqeetText =
    balanceAbs <= 0.0001
      ? 'الحساب متزن — لا يوجد رصيد مستحق'
      : numberToArabicTafqeet(balanceAbs, currency, model.decimals === 2 ? 2 : 3);

  return `
    <div style="margin-top:6px;border:1px solid #94a3b8;background:#f8fafc;padding:5px 10px;display:flex;align-items:baseline;justify-content:space-between;gap:10px;font-size:9.3px;">
      <div>
        <span style="font-weight:700;color:#475569;">الرصيد الختامي بالحروف:</span>
        <strong style="color:#0f2942;margin-right:6px;">${esc(tafqeetText)}</strong>
      </div>
      <span style="font-size:8.6px;font-weight:600;color:#475569;white-space:nowrap;">${esc(balanceStatusLabel)}</span>
    </div>
  `;
}

function buildBottomPinnedBlocksHtml(model: FormalStatementModel): string {
  const isCustomer = model.kind === 'customer';
  const hasAgedBalance = model.aging.totalAged > 0.0001;
  const pct = (v: number) =>
    hasAgedBalance ? `${Math.round((v / model.aging.totalAged) * 100)}%` : '0%';

  const agingHtml = `
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:9.3px;font-weight:700;color:#0f2942;margin-bottom:3px;">
          <span>${isCustomer ? 'أعمار الذمم المدينة (Receivables Aging)' : 'أعمار الذمم الدائنة (Payables Aging)'}</span>
          ${!hasAgedBalance ? '<span style="font-size:8.3px;font-weight:600;color:#14532d;">لا توجد ذمم متأخرة مستحقة</span>' : ''}
        </div>
        <table style="width:100%;border-collapse:collapse;border:1px solid #94a3b8;text-align:center;font-size:9.3px;">
          <thead>
            <tr style="background:#f1f5f9;color:#0f2942;border-bottom:1px solid #94a3b8;">
              <th style="padding:4px;border-left:1px solid #cbd5e1;border-top:2px solid #14532d;">0 – 30 يوم (جاري)</th>
              <th style="padding:4px;border-left:1px solid #cbd5e1;border-top:2px solid #475569;">31 – 60 يوم</th>
              <th style="padding:4px;border-left:1px solid #cbd5e1;border-top:2px solid #92400e;">61 – 90 يوم</th>
              <th style="padding:4px;border-left:1px solid #cbd5e1;border-top:2px solid #7f1d1d;">أكثر من 90 يوم</th>
              <th style="padding:4px;border-top:2px solid #0f2942;">الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            <tr style="font-weight:800;color:#0f172a;">
              <td style="padding:4px;border-left:1px solid #cbd5e1;">${esc(model.formatMoney(model.aging.bucket0to30))} <span style="font-size:8px;font-weight:400;color:#64748b;">(${pct(model.aging.bucket0to30)})</span></td>
              <td style="padding:4px;border-left:1px solid #cbd5e1;">${esc(model.formatMoney(model.aging.bucket31to60))} <span style="font-size:8px;font-weight:400;color:#64748b;">(${pct(model.aging.bucket31to60)})</span></td>
              <td style="padding:4px;border-left:1px solid #cbd5e1;">${esc(model.formatMoney(model.aging.bucket61to90))} <span style="font-size:8px;font-weight:400;color:#64748b;">(${pct(model.aging.bucket61to90)})</span></td>
              <td style="padding:4px;border-left:1px solid #cbd5e1;color:${model.aging.bucket90plus > 0.0001 ? '#7f1d1d' : '#475569'};">${esc(model.formatMoney(model.aging.bucket90plus))} <span style="font-size:8px;font-weight:400;color:#64748b;">(${pct(model.aging.bucket90plus)})</span></td>
              <td style="padding:4px;background:#f8fafc;color:#0f2942;">${esc(model.formatMoney(model.aging.totalAged))} <span style="font-size:8px;font-weight:600;color:#475569;">(${hasAgedBalance ? '100%' : '0%'})</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

  const { companyPhone, companyEmail, companyAddress } = model.tenant.settings;
  const contactLine = [companyPhone, companyEmail, companyAddress].filter(Boolean);

  return `
    ${agingHtml}

    <div style="margin-top:8px;border:1px solid #94a3b8;padding:7px 12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:9px;border-bottom:1px solid #e2e8f0;padding-bottom:4px;margin-bottom:6px;">
        <span style="font-weight:700;color:#0f2942;">${
          isCustomer ? 'إقرار ومصادقة العميل على مطابقة الرصيد:' : 'إقرار ومصادقة المورد على مطابقة الرصيد:'
        }</span>
        <div style="display:flex;gap:14px;font-weight:600;color:#334155;">
          <span style="display:inline-flex;align-items:center;gap:4px;">
            <span style="display:inline-block;width:10px;height:10px;border:1px solid #0f2942;"></span>
            الرصيد مطابق
          </span>
          <span style="display:inline-flex;align-items:center;gap:4px;">
            <span style="display:inline-block;width:10px;height:10px;border:1px solid #0f2942;"></span>
            غير مطابق (مرفق بيان الفروقات)
          </span>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;gap:20px;text-align:center;font-size:9px;color:#334155;padding-top:2px;">
        <div style="flex:1;">
          <div style="font-weight:700;color:#0f2942;margin-bottom:20px;">إعداد / المحاسب</div>
          <div style="border-top:1px solid #94a3b8;padding-top:3px;font-size:8px;color:#64748b;">الاسم والتوقيع والتاريخ</div>
        </div>
        <div style="flex:1;">
          <div style="font-weight:700;color:#0f2942;margin-bottom:20px;">الاعتماد وختم الشركة</div>
          <div style="border-top:1px solid #94a3b8;padding-top:3px;font-size:8px;color:#64748b;">التوقيع والختم الرسمي</div>
        </div>
        <div style="flex:1;">
          <div style="font-weight:700;color:#0f2942;margin-bottom:20px;">${
            isCustomer ? 'توقيع وختم العميل' : 'توقيع وختم المورد'
          }</div>
          <div style="border-top:1px solid #94a3b8;padding-top:3px;font-size:8px;color:#64748b;">الاسم والتوقيع والتاريخ</div>
        </div>
      </div>
    </div>

    <div style="margin-top:8px;border-top:2px solid #0f2942;padding-top:6px;text-align:center;">
      <div style="font-size:9px;font-weight:600;color:#1e293b;white-space:pre-line;line-height:1.45;">${esc(
        model.customFooterText
      )}</div>
      ${
        contactLine.length > 0
          ? `<div style="font-size:8.8px;color:#475569;margin-top:4px;display:flex;justify-content:center;flex-wrap:wrap;gap:12px;">${contactLine
              .map((c) => `<span>${esc(c)}</span>`)
              .join('')}</div>`
          : ''
      }
    </div>
  `;
}

function buildPageFooterHtml(pageNum: number, totalPages: number): string {
  return `
    <div style="position:absolute;left:${PAD_X}px;right:${PAD_X}px;bottom:${PAD_BOTTOM}px;border-top:1px dashed #cbd5e1;padding-top:6px;display:flex;align-items:center;justify-content:space-between;font-size:8.5px;color:#64748b;font-weight:600;">
      <span>⚠️ ${esc(ELECTRONIC_REVIEW_NOTICE_AR)}</span>
      <span dir="ltr">${esc(ELECTRONIC_REVIEW_NOTICE_EN)} &nbsp;|&nbsp; Page ${pageNum} / ${totalPages}</span>
    </div>
  `;
}

function measureHtmlHeight(host: HTMLElement, html: string): number {
  const box = document.createElement('div');
  box.style.width = `${INNER_W}px`;
  box.style.boxSizing = 'border-box';
  box.innerHTML = html;
  host.appendChild(box);
  const h = Math.ceil(box.getBoundingClientRect().height);
  box.remove();
  return h;
}

/**
 * Generates an executive, row-aware multi-page A4 Account Statement PDF.
 * Rows are never sliced across page breaks; continuation pages repeat the header,
 * table columns, carried/brought-forward balances, and page numbering.
 */
export async function generateStatementPdf(
  model: FormalStatementModel,
  filename: string
): Promise<GeneratedPdfResult> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const fontFamily =
    getComputedStyle(document.body).fontFamily || "'IBM Plex Sans Arabic', Cairo, Tajawal, sans-serif";

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `
    position:fixed;left:-99999px;top:0;width:${A4_W_PX}px;
    background:#ffffff;color:#0f172a;direction:rtl;pointer-events:none;z-index:-1;
    font-family:${fontFamily};box-sizing:border-box;
  `;
  document.body.appendChild(host);

  try {
    // 1. Measure key building blocks at exact A4 inner width
    const letterheadHtml = buildLetterheadHtml(model);
    const contHeaderSampleHtml = buildContinuationHeaderHtml(model, 2, 2);
    const partySummaryHtml = buildPartyAndSummaryHtml(model);
    const tableHeadHtml = buildTableHeadHtml(model);
    const tableFootHtml = buildTableFootHtml(model);
    const openingRowHtml = model.openingBalance > 0 ? buildOpeningRowHtml(model) : '';
    const tafqeetHtml = buildTafqeetHtml(model);
    const bottomBlocksHtml = buildBottomPinnedBlocksHtml(model);
    const carrySampleHtml = buildSpecialCarryRowHtml(
      'يُتبع في الصفحة التالية — الرصيد المرحّل',
      model.formatMoney(0),
      '#f1f5f9'
    );

    const letterheadH = measureHtmlHeight(host, letterheadHtml);
    const contHeaderH = measureHtmlHeight(host, contHeaderSampleHtml);
    const partySummaryH = measureHtmlHeight(host, partySummaryHtml);
    const tableHeadH = measureHtmlHeight(host, `<table style="width:100%;border-collapse:collapse;">${tableHeadHtml}</table>`);
    const tableFootH = measureHtmlHeight(host, `<table style="width:100%;border-collapse:collapse;">${tableFootHtml}</table>`);
    const openingRowH = openingRowHtml
      ? measureHtmlHeight(host, `<table style="width:100%;border-collapse:collapse;"><tbody>${openingRowHtml}</tbody></table>`)
      : 0;
    const carryRowH = measureHtmlHeight(host, `<table style="width:100%;border-collapse:collapse;"><tbody>${carrySampleHtml}</tbody></table>`);
    const tafqeetH = measureHtmlHeight(host, tafqeetHtml);
    const bottomBlocksH = measureHtmlHeight(host, bottomBlocksHtml);

    const rowHtmls = model.rows.map((r, i) => buildMovementRowHtml(r, i, model.formatMoney));
    const rowHeights = rowHtmls.map((rh) =>
      measureHtmlHeight(host, `<table style="width:100%;border-collapse:collapse;border:1px solid #94a3b8;"><tbody>${rh}</tbody></table>`)
    );

    // 2. Pack complete rows across pages without ever splitting a row or orphan closing block
    type PageChunk = {
      isFirst: boolean;
      hasOpeningRow: boolean;
      broughtForwardBalance: number | null;
      rowIndices: number[];
      carryForwardBalance: number | null;
      isFinalWithClosing: boolean;
    };

    const pages: PageChunk[] = [];
    let cursor = 0;
    let isFirst = true;
    let prevClosingBalance = model.openingBalance;

    const totalRows = model.rows.length;

    while (true) {
      const topUsed = isFirst
        ? letterheadH + partySummaryH + 16 + tableHeadH + openingRowH
        : contHeaderH + tableHeadH + carryRowH;
      const availableForRows = Math.max(120, MAX_BODY_H - topUsed);
      const reserveForCarry = carryRowH + 8;
      const reserveForClosing = tableFootH + tafqeetH + bottomBlocksH + 14;

      const chunkIndices: number[] = [];
      let usedRowsH = 0;

      while (cursor < totalRows) {
        const nextH = rowHeights[cursor];
        const remainingAfter = totalRows - (cursor + 1);
        const neededTail = remainingAfter === 0 ? reserveForClosing : reserveForCarry;
        if (chunkIndices.length > 0 && usedRowsH + nextH + neededTail > availableForRows) {
          break;
        }
        chunkIndices.push(cursor);
        usedRowsH += nextH;
        cursor++;
      }

      const lastIdx = chunkIndices.length > 0 ? chunkIndices[chunkIndices.length - 1] : -1;
      const currentEndBalance =
        lastIdx >= 0 ? model.rows[lastIdx].runningBalance : prevClosingBalance;

      if (cursor >= totalRows) {
        // Do final closing blocks fit on this page?
        if (usedRowsH + reserveForClosing <= availableForRows) {
          pages.push({
            isFirst,
            hasOpeningRow: isFirst && Boolean(openingRowHtml),
            broughtForwardBalance: isFirst ? null : prevClosingBalance,
            rowIndices: chunkIndices,
            carryForwardBalance: null,
            isFinalWithClosing: true,
          });
          break;
        } else {
          // Put closing block cleanly on a dedicated final continuation page
          pages.push({
            isFirst,
            hasOpeningRow: isFirst && Boolean(openingRowHtml),
            broughtForwardBalance: isFirst ? null : prevClosingBalance,
            rowIndices: chunkIndices,
            carryForwardBalance: currentEndBalance,
            isFinalWithClosing: false,
          });
          pages.push({
            isFirst: false,
            hasOpeningRow: false,
            broughtForwardBalance: currentEndBalance,
            rowIndices: [],
            carryForwardBalance: null,
            isFinalWithClosing: true,
          });
          break;
        }
      } else {
        pages.push({
          isFirst,
          hasOpeningRow: isFirst && Boolean(openingRowHtml),
          broughtForwardBalance: isFirst ? null : prevClosingBalance,
          rowIndices: chunkIndices,
          carryForwardBalance: currentEndBalance,
          isFinalWithClosing: false,
        });
        prevClosingBalance = currentEndBalance;
        isFirst = false;
      }
    }

    // 3. Render each exact A4 page via native browser SVG foreignObject -> crisp PDF
    const [{ toCanvas }, { jsPDF }] = await Promise.all([
      import('html-to-image'),
      import('jspdf'),
    ]);
    const totalPages = Math.max(1, pages.length);
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    for (let i = 0; i < totalPages; i++) {
      const p = pages[i];
      if (i > 0) pdf.addPage();

      const pageEl = document.createElement('div');
      pageEl.style.cssText = `
        width:${A4_W_PX}px;height:${A4_H_PX}px;box-sizing:border-box;
        padding:${PAD_TOP}px ${PAD_X}px ${PAD_BOTTOM + FOOTER_RESERVE}px ${PAD_X}px;
        background:#ffffff;color:#0f172a;position:relative;overflow:hidden;
        display:flex;flex-direction:column;
        direction:rtl;font-family:${fontFamily};
      `;

      const tableRowsHtml = [
        p.hasOpeningRow ? openingRowHtml : '',
        p.broughtForwardBalance !== null
          ? buildSpecialCarryRowHtml(
              'رصيد منقول من الصفحة السابقة (Balance Brought Forward)',
              model.formatMoney(p.broughtForwardBalance),
              '#f1f5f9'
            )
          : '',
        ...p.rowIndices.map((idx) => rowHtmls[idx]),
        p.rowIndices.length === 0 && !p.hasOpeningRow && p.broughtForwardBalance === null
          ? `<tr><td colspan="6" style="padding:20px;text-align:center;color:#64748b;font-size:10.5px;">لا توجد حركات مسجلة ضمن الفترة أو الفلتر المحدد.</td></tr>`
          : '',
        p.carryForwardBalance !== null
          ? buildSpecialCarryRowHtml(
              'يُتبع في الصفحة التالية — الرصيد المرحّل (Balance Carried Forward)',
              model.formatMoney(p.carryForwardBalance),
              '#f1f5f9'
            )
          : '',
      ].join('');

      pageEl.innerHTML = `
        ${p.isFirst ? letterheadHtml + partySummaryHtml : buildContinuationHeaderHtml(model, i + 1, totalPages)}
        <div style="margin-top:${p.isFirst ? '8px' : '4px'};">
          <table style="width:100%;border-collapse:collapse;border:1px solid #94a3b8;">
            ${tableHeadHtml}
            <tbody>${tableRowsHtml}</tbody>
            ${p.isFinalWithClosing ? tableFootHtml : ''}
          </table>
          ${p.isFinalWithClosing ? tafqeetHtml : ''}
        </div>
        ${p.isFinalWithClosing ? `<div style="margin-top:auto;padding-top:10px;">${bottomBlocksHtml}</div>` : ''}
        ${buildPageFooterHtml(i + 1, totalPages)}
      `;

      host.innerHTML = '';
      host.appendChild(pageEl);
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

      const canvas = await toCanvas(pageEl, {
        backgroundColor: '#ffffff',
        pixelRatio: 2.25,
        cacheBust: true,
      });

      const imgData = canvas.toDataURL('image/jpeg', 0.94);
      pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }

    const safeName = sanitizePdfFilename(filename);
    const blob = pdf.output('blob');
    const file = new File([blob], safeName, { type: 'application/pdf' });
    return { blob, file, filename: safeName, pageCount: totalPages };
  } finally {
    host.remove();
  }
}
