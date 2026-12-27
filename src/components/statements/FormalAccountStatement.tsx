import React from 'react';
import type { Tenant, Branch } from '../../types/pos';
import type { AgingBuckets } from '../../utils/statementHelpers';
import { formatDateEn, formatDateTimeEn } from '../../utils/formatters';
import { numberToArabicTafqeet } from '../../utils/tafqeetAr';
import { ELECTRONIC_REVIEW_NOTICE_AR, ELECTRONIC_REVIEW_NOTICE_EN } from '../../utils/pdfShare';

export interface FormalStatementRow {
  id: string;
  displayDate: string;
  referenceNo: string;
  typeLabel: string;
  branchName?: string;
  details: string;
  totalAmount?: number;
  debit: number;
  credit: number;
  runningBalance: number;
  statusLabel?: string;
  /** Semantic ink hint for doc type */
  tone?: 'neutral' | 'return' | 'payment' | 'adjustment';
  onInspect?: () => void;
}

export interface FormalStatementModel {
  kind: 'customer' | 'supplier';
  tenant: Tenant;
  currentBranch?: Branch | null;
  statementRef: string;
  generatedAt: string;
  periodFrom?: string;
  periodTo?: string;
  party: {
    name: string;
    accountNumber?: string;
    phone?: string;
    address?: string;
    region?: string;
    taxNumber?: string;
    salesRepName?: string;
  };
  openingBalance: number;
  openingBalanceDate?: string;
  openingBalanceDetails?: string;
  openingBalanceInstallmentTag?: string;
  /** Positive = normal owed balance (debit for customer, credit for supplier) */
  finalBalance: number;
  summary: {
    label: string;
    amount: number;
    tone?: 'default' | 'return' | 'payment';
  }[];
  rows: FormalStatementRow[];
  visibleDebitTotal: number;
  visibleCreditTotal: number;
  aging: AgingBuckets;
  customFooterText: string;
  decimals: number;
  formatMoney: (n: number) => string;
}

interface FormalAccountStatementProps {
  model: FormalStatementModel;
  /** Optional container ref used for DOM measurement/print fallback */
  sheetRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Classic corporate A4 accounting statement (letterhead, structured metadata & party grid,
 * crisp ledger table, Arabic tafqeet amount in words, aging matrix, balance confirmation & signatures).
 * Renders cleanly on screen as an actual paper sheet and prints natively via @media print.
 */
export const FormalAccountStatement: React.FC<FormalAccountStatementProps> = ({
  model,
  sheetRef,
}) => {
  const {
    kind,
    tenant,
    currentBranch,
    statementRef,
    generatedAt,
    periodFrom,
    periodTo,
    party,
    openingBalance,
    openingBalanceDate,
    openingBalanceDetails,
    openingBalanceInstallmentTag,
    finalBalance,
    summary,
    rows,
    visibleDebitTotal,
    visibleCreditTotal,
    aging,
    customFooterText,
    decimals,
    formatMoney,
  } = model;

  const isCustomer = kind === 'customer';
  const currency = tenant.settings.currency || 'د.ك';
  const {
    logoDataUrl,
    companyAddress,
    companyPhone,
    companyEmail,
    companyTaxNumber,
    companyCommercialReg,
  } = tenant.settings;

  const balanceAbs = Math.abs(finalBalance);
  const balanceStatusLabel = isCustomer
    ? finalBalance > 0.0001
      ? 'مدين — مستحق على العميل'
      : finalBalance < -0.0001
      ? 'دائن — رصيد لصالح العميل'
      : 'متزن — لا توجد ذمة'
    : finalBalance > 0.0001
    ? 'دائن — مستحق دفعه للمورد'
    : finalBalance < -0.0001
    ? 'مدين — رصيد لنا عند المورد'
    : 'متزن — لا توجد ذمة';

  const tafqeetText =
    balanceAbs <= 0.0001
      ? 'الحساب متزن — لا يوجد رصيد مستحق'
      : numberToArabicTafqeet(balanceAbs, currency, decimals === 2 ? 2 : 3);

  const debitColLabel = isCustomer ? 'مدين' : 'دائن (له)';
  const creditColLabel = isCustomer ? 'دائن' : 'مدين (مسدد)';
  const footerDebitTotal = visibleDebitTotal + (openingBalance > 0 ? openingBalance : 0);
  const hasAgedBalance = aging.totalAged > 0.0001;
  const pct = (v: number) =>
    hasAgedBalance ? `${Math.round((v / aging.totalAged) * 100)}%` : '0%';

  return (
    <div className="statement-desk-backdrop bg-slate-200/75 dark:bg-slate-950/75 border border-slate-300/80 dark:border-slate-800 rounded-lg p-3 sm:p-6 overflow-x-auto print:bg-white print:border-0 print:p-0 print:overflow-visible">
      <div
        ref={sheetRef}
        dir="rtl"
        className="formal-statement-sheet mx-auto bg-white text-[#0f172a] w-full max-w-[210mm] min-w-[680px] min-h-[297mm] flex flex-col shadow-[0_6px_28px_-8px_rgba(15,23,42,0.28)] border border-[#cbd5e1] print:shadow-none print:border-0 print:max-w-none print:min-w-0 print:min-h-[275mm]"
      >
        {/* Top corporate accent bar */}
        <div className="h-[4px] bg-[#0f2942] shrink-0" />

        <div className="px-6 py-4 flex-1 flex flex-col gap-3 print:px-0 print:py-1.5">
          {/* 1. COMPACT TWO-COLUMN CORPORATE LETTERHEAD */}
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#0f2942] pb-2.5">
            {/* Right: Company Identity (Logo before name, Branch & Address below, Contacts/Meta below) */}
            <div className="flex items-start gap-3 flex-1 min-w-0">
              {logoDataUrl && (
                <div className="shrink-0 w-14 h-14 border border-[#cbd5e1] bg-white p-1 flex items-center justify-center">
                  <img
                    src={logoDataUrl}
                    alt={tenant.name}
                    className="max-w-full max-h-full object-contain"
                  />
                </div>
              )}
              <div className="min-w-0 space-y-0.5">
                <h1 className="text-[16.5px] leading-tight font-extrabold text-[#0f2942] tracking-tight">
                  {tenant.name}
                </h1>
                {(currentBranch?.name || companyAddress || currentBranch?.address) && (
                  <div className="text-[10px] font-semibold text-[#334155] leading-[1.35]">
                    {[
                      currentBranch?.name ? `الفرع: ${currentBranch.name}` : '',
                      companyAddress || currentBranch?.address || '',
                    ]
                      .filter(Boolean)
                      .join(' — ')}
                  </div>
                )}
                {(companyPhone || companyEmail || companyCommercialReg || companyTaxNumber) && (
                  <div className="text-[9.5px] text-[#475569] leading-[1.4] flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    {companyPhone && (
                      <span>
                        هاتف: <span dir="ltr" className="tabular-nums font-medium text-[#1e293b]">{companyPhone}</span>
                      </span>
                    )}
                    {companyEmail && (
                      <span dir="ltr" className="font-medium text-[#1e293b]">{companyEmail}</span>
                    )}
                    {companyCommercialReg && (
                      <span className="font-mono-tabular">س.ت: {companyCommercialReg}</span>
                    )}
                    {companyTaxNumber && (
                      <span className="font-mono-tabular">ضريبي: {companyTaxNumber}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Left: Statement Title & Compact 2x2 Reference Grid */}
            <div className="w-[292px] shrink-0">
              <div className="flex items-baseline justify-between gap-2 pb-1">
                <div className="text-[15px] font-black text-[#0f2942] leading-tight whitespace-nowrap">
                  {isCustomer ? 'كشف حساب عميل' : 'كشف حساب مورد'}
                </div>
                <div
                  dir="ltr"
                  className="text-[7.5px] font-bold tracking-[0.1em] uppercase text-[#64748b] whitespace-nowrap"
                >
                  {isCustomer ? 'STATEMENT OF ACCOUNT' : 'SUPPLIER STATEMENT'}
                </div>
              </div>
              <table className="w-full text-[9.5px] border-collapse border border-[#94a3b8]">
                <tbody>
                  <tr className="border-b border-[#cbd5e1]">
                    <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                      الرقم
                    </td>
                    <td className="px-1.5 py-0.5 font-mono-tabular font-bold text-[#0f2942] border-l border-[#cbd5e1] whitespace-nowrap" dir="ltr">
                      {statementRef}
                    </td>
                    <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                      العملة
                    </td>
                    <td className="px-1.5 py-0.5 font-bold text-[#0f172a] whitespace-nowrap">
                      {currency}
                    </td>
                  </tr>
                  <tr>
                    <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                      الفترة
                    </td>
                    <td className="px-1.5 py-0.5 tabular-nums text-[#0f172a] border-l border-[#cbd5e1] whitespace-nowrap">
                      {periodFrom || 'البداية'} — {periodTo || formatDateEn(generatedAt)}
                    </td>
                    <td className="bg-[#f1f5f9] px-1.5 py-0.5 font-bold text-[#334155] border-l border-[#cbd5e1] whitespace-nowrap">
                      الإصدار
                    </td>
                    <td className="px-1.5 py-0.5 tabular-nums text-[#0f172a] whitespace-nowrap" dir="ltr">
                      {formatDateTimeEn(generatedAt)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. COMPACT INLINE PARTY & MOVEMENT SUMMARY STRIP */}
          <div className="border border-[#94a3b8]">
            {/* Row A: Compact Party Info Line */}
            <div className="bg-[#f8fafc] border-b border-[#cbd5e1] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10px]">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                <span className="font-bold text-[#0f2942] whitespace-nowrap">
                  {isCustomer ? 'العميل:' : 'المورد:'}
                </span>
                <span className="text-[12px] font-extrabold text-[#0f172a]">{party.name}</span>
                {party.accountNumber && (
                  <span className="font-mono-tabular text-[9.5px] text-[#475569]">
                    · حساب: {party.accountNumber}
                  </span>
                )}
                {party.phone && (
                  <span className="text-[#475569] tabular-nums">
                    · هاتف: <strong dir="ltr" className="text-[#0f172a]">{party.phone}</strong>
                  </span>
                )}
                {(party.region || party.address) && (
                  <span className="text-[#475569]">
                    · {[party.region, party.address].filter(Boolean).join(' — ')}
                  </span>
                )}
                {party.taxNumber && (
                  <span className="text-[#475569] font-mono-tabular">
                    · ضريبي: {party.taxNumber}
                  </span>
                )}
                {party.salesRepName && (
                  <span className="text-[#475569]">
                    · المندوب: <strong className="text-[#0f172a]">{party.salesRepName}</strong>
                  </span>
                )}
              </div>
              <span className="text-[9.5px] font-semibold text-[#475569] tabular-nums whitespace-nowrap">
                عدد الحركات: <strong className="text-[#0f2942]">{rows.length}</strong>
              </span>
            </div>

            {/* Row B: Compact Horizontal Account Summary Strip */}
            <div className="flex items-stretch divide-x divide-x-reverse divide-[#cbd5e1] bg-white">
              <div className="flex-1 flex flex-wrap items-stretch divide-x divide-x-reverse divide-[#e2e8f0]">
                {summary.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex-1 min-w-[82px] px-2 py-1 flex flex-col justify-center"
                  >
                    <div className="text-[8.5px] font-semibold text-[#64748b] leading-tight truncate">
                      {item.label}
                    </div>
                    <div
                      className={`text-[10.5px] font-bold tabular-nums leading-tight mt-0.5 whitespace-nowrap ${
                        item.tone === 'return'
                          ? 'text-[#7f1d1d]'
                          : item.tone === 'payment'
                          ? 'text-[#14532d]'
                          : 'text-[#0f172a]'
                      }`}
                    >
                      {formatMoney(item.amount)}
                    </div>
                  </div>
                ))}
              </div>
              <div className="bg-[#0f2942]/[0.06] border-r-2 border-r-[#0f2942] px-3 py-1 flex items-center gap-3 shrink-0">
                <div>
                  <div className="text-[9px] font-extrabold text-[#0f2942] leading-tight">
                    الرصيد الختامي
                  </div>
                  <div className="text-[8.5px] font-semibold text-[#475569] leading-tight">
                    {balanceStatusLabel}
                  </div>
                </div>
                <div className="text-[13.5px] font-black tabular-nums text-[#0f2942] whitespace-nowrap">
                  {formatMoney(balanceAbs)}
                </div>
              </div>
            </div>
          </div>

          {/* 3. FORMAL ACCOUNTING LEDGER TABLE */}
          <div className="space-y-1.5">
            <table className="w-full text-[10.5px] border-collapse border border-[#94a3b8] formal-statement-table">
              <thead>
                <tr className="bg-[#0f2942] text-white">
                  <th className="py-2 px-2 font-bold text-right border-l border-white/20 w-[72px] whitespace-nowrap">
                    التاريخ
                  </th>
                  <th className="py-2 px-2 font-bold text-right border-l border-white/20 w-[88px] whitespace-nowrap">
                    المرجع
                  </th>
                  <th className="py-2 px-2 font-bold text-right border-l border-white/20 whitespace-nowrap">
                    نوع المستند
                  </th>
                  <th className="py-2 px-2 font-bold text-left border-l border-white/20 w-[76px] whitespace-nowrap">
                    {debitColLabel}
                  </th>
                  <th className="py-2 px-2 font-bold text-left border-l border-white/20 w-[76px] whitespace-nowrap">
                    {creditColLabel}
                  </th>
                  <th className="py-2 px-2.5 font-bold text-left w-[94px] whitespace-nowrap">
                    الرصيد
                  </th>
                </tr>
              </thead>
              <tbody>
                {openingBalance > 0 && (
                  <tr className="bg-[#f1f5f9] border-b border-[#cbd5e1] font-semibold text-[#0f172a]">
                    <td className="py-1.5 px-2 tabular-nums border-l border-[#e2e8f0] whitespace-nowrap text-[#475569]">
                      {openingBalanceDate || '—'}
                    </td>
                    <td className="py-1.5 px-2 font-mono-tabular border-l border-[#e2e8f0] whitespace-nowrap text-[#334155]">
                      OPENING
                    </td>
                    <td className="py-1.5 px-2 border-l border-[#e2e8f0] whitespace-nowrap">
                      رصيد افتتاحي
                      {openingBalanceInstallmentTag && (
                        <span className="block text-[9px] text-[#475569]">
                          {openingBalanceInstallmentTag}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-left tabular-nums border-l border-[#e2e8f0] whitespace-nowrap">
                      {formatMoney(openingBalance)}
                    </td>
                    <td className="py-1.5 px-2 text-left tabular-nums border-l border-[#e2e8f0] text-[#94a3b8]">
                      —
                    </td>
                    <td className="py-1.5 px-2.5 text-left tabular-nums font-extrabold whitespace-nowrap text-[#0f2942]">
                      {formatMoney(openingBalance)}
                    </td>
                  </tr>
                )}

                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#64748b] text-[11px]">
                      لا توجد حركات مسجلة ضمن الفترة أو الفلتر المحدد.
                    </td>
                  </tr>
                ) : (
                  rows.map((r, idx) => {
                    return (
                      <tr
                        key={r.id}
                        onClick={r.onInspect}
                        className={`border-b border-[#cbd5e1] ${
                          idx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'
                        } ${
                          r.onInspect
                            ? 'cursor-pointer hover:bg-[#e8f0f8]/70 transition-colors'
                            : ''
                        }`}
                        title={r.onInspect ? 'اضغط لعرض المستند الأصلي' : undefined}
                      >
                        <td className="py-2 px-2 tabular-nums border-l border-[#e2e8f0] whitespace-nowrap text-[#334155]">
                          {r.displayDate}
                        </td>
                        <td className="py-2 px-2 font-mono-tabular border-l border-[#e2e8f0] whitespace-nowrap">
                          {r.onInspect ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                r.onInspect?.();
                              }}
                              className="font-bold text-[#0f2942] hover:underline print:no-underline"
                            >
                              {r.referenceNo}
                            </button>
                          ) : (
                            <span className="font-bold text-[#0f2942]">{r.referenceNo}</span>
                          )}
                        </td>
                        <td
                          className={`py-2 px-2 border-l border-[#e2e8f0] whitespace-nowrap font-semibold ${
                            r.tone === 'return'
                              ? 'text-[#7f1d1d]'
                              : r.tone === 'payment'
                              ? 'text-[#14532d]'
                              : r.tone === 'adjustment'
                              ? 'text-[#78350f]'
                              : 'text-[#0f172a]'
                          }`}
                        >
                          {r.typeLabel}
                        </td>
                        <td className="py-2 px-2 text-left tabular-nums font-semibold border-l border-[#e2e8f0] whitespace-nowrap text-[#0f172a]">
                          {r.debit > 0 ? formatMoney(r.debit) : '—'}
                        </td>
                        <td className="py-2 px-2 text-left tabular-nums font-semibold border-l border-[#e2e8f0] whitespace-nowrap text-[#14532d]">
                          {r.credit > 0 ? formatMoney(r.credit) : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-left tabular-nums font-extrabold whitespace-nowrap text-[#0f2942]">
                          {formatMoney(r.runningBalance)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr className="bg-[#f1f5f9] border-t-2 border-[#0f2942] font-extrabold text-[#0f172a]">
                  <td colSpan={3} className="py-2 px-2.5 text-right border-l border-[#cbd5e1]">
                    الإجماليات والرصيد الختامي ({rows.length} حركة)
                  </td>
                  <td className="py-2 px-2 text-left tabular-nums border-l border-[#cbd5e1] whitespace-nowrap">
                    {formatMoney(footerDebitTotal)}
                  </td>
                  <td className="py-2 px-2 text-left tabular-nums border-l border-[#cbd5e1] whitespace-nowrap text-[#14532d]">
                    {formatMoney(visibleCreditTotal)}
                  </td>
                  <td className="py-2 px-2.5 text-left tabular-nums whitespace-nowrap text-[#0f2942]">
                    {formatMoney(balanceAbs)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Amount in Words (Tafqeet) */}
            <div className="border border-[#94a3b8] bg-[#f8fafc] px-3 py-2 flex flex-wrap items-baseline justify-between gap-2 text-[11px]">
              <div>
                <span className="font-bold text-[#475569] ml-1.5">الرصيد الختامي بالحروف:</span>
                <span className="font-extrabold text-[#0f2942]">{tafqeetText}</span>
              </div>
              <span className="text-[10px] font-semibold text-[#475569]">{balanceStatusLabel}</span>
            </div>
          </div>

          {/* 4–6. BOTTOM-PINNED CLOSING SECTION (starts at أعمار الذمم so open space belongs to ledger table) */}
          <div className="mt-auto pt-3 space-y-2.5 break-inside-avoid">
            {/* 4. ALWAYS-VISIBLE COMPACT AGING ANALYSIS TABLE (أعمار الذمم) */}
            <div>
            <div className="flex items-center justify-between text-[10px] font-bold text-[#0f2942] mb-1">
              <span>
                {isCustomer
                  ? 'أعمار الذمم المدينة (Receivables Aging)'
                  : 'أعمار الذمم الدائنة (Payables Aging)'}
              </span>
              {!hasAgedBalance && (
                <span className="text-[9px] font-semibold text-[#14532d]">
                  لا توجد ذمم متأخرة مستحقة
                </span>
              )}
            </div>
            <table className="w-full text-[10px] text-center border-collapse border border-[#94a3b8]">
              <thead>
                <tr className="bg-[#f1f5f9] text-[#0f2942] border-b border-[#94a3b8]">
                  <th className="py-1 px-2 font-bold border-l border-[#cbd5e1] border-t-2 border-t-[#14532d]">
                    0 – 30 يوم (جاري)
                  </th>
                  <th className="py-1 px-2 font-bold border-l border-[#cbd5e1] border-t-2 border-t-[#475569]">
                    31 – 60 يوم
                  </th>
                  <th className="py-1 px-2 font-bold border-l border-[#cbd5e1] border-t-2 border-t-[#92400e]">
                    61 – 90 يوم
                  </th>
                  <th className="py-1 px-2 font-bold border-l border-[#cbd5e1] border-t-2 border-t-[#7f1d1d]">
                    أكثر من 90 يوم
                  </th>
                  <th className="py-1 px-2 font-bold border-t-2 border-t-[#0f2942]">
                    الإجمالي
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="font-extrabold tabular-nums text-[#0f172a]">
                  <td className="py-1 px-2 border-l border-[#cbd5e1]">
                    {formatMoney(aging.bucket0to30)}
                    <span className="text-[8.5px] font-normal text-[#64748b] mr-1">
                      ({pct(aging.bucket0to30)})
                    </span>
                  </td>
                  <td className="py-1 px-2 border-l border-[#cbd5e1]">
                    {formatMoney(aging.bucket31to60)}
                    <span className="text-[8.5px] font-normal text-[#64748b] mr-1">
                      ({pct(aging.bucket31to60)})
                    </span>
                  </td>
                  <td className="py-1 px-2 border-l border-[#cbd5e1]">
                    {formatMoney(aging.bucket61to90)}
                    <span className="text-[8.5px] font-normal text-[#64748b] mr-1">
                      ({pct(aging.bucket61to90)})
                    </span>
                  </td>
                  <td
                    className={`py-1 px-2 border-l border-[#cbd5e1] ${
                      aging.bucket90plus > 0.0001 ? 'text-[#7f1d1d]' : 'text-[#475569]'
                    }`}
                  >
                    {formatMoney(aging.bucket90plus)}
                    <span className="text-[8.5px] font-normal text-[#64748b] mr-1">
                      ({pct(aging.bucket90plus)})
                    </span>
                  </td>
                  <td className="py-1 px-2 bg-[#f8fafc] text-[#0f2942]">
                    {formatMoney(aging.totalAged)}
                    <span className="text-[8.5px] font-semibold text-[#475569] mr-1">
                      ({hasAgedBalance ? '100%' : '0%'})
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 5. COMPACT BALANCE CONFIRMATION & SIGNATURES */}
          <div className="border border-[#94a3b8] px-3 py-2 space-y-2 break-inside-avoid">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[9.5px] border-b border-[#e2e8f0] pb-1.5">
              <span className="font-bold text-[#0f2942]">
                {isCustomer ? 'إقرار ومصادقة العميل على مطابقة الرصيد:' : 'إقرار ومصادقة المورد على مطابقة الرصيد:'}
              </span>
              <div className="flex items-center gap-4 text-[#334155] font-semibold">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-2.5 h-2.5 border border-[#0f2942]" />
                  <span>الرصيد مطابق</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-2.5 h-2.5 border border-[#0f2942]" />
                  <span>غير مطابق (مرفق بيان الفروقات)</span>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-5 pt-1 text-center text-[9.5px] text-[#334155]">
              <div className="space-y-5">
                <div className="font-bold text-[#0f2942]">إعداد / المحاسب</div>
                <div className="border-t border-[#94a3b8] pt-0.5 text-[8.5px] text-[#64748b]">
                  الاسم والتوقيع والتاريخ
                </div>
              </div>
              <div className="space-y-5">
                <div className="font-bold text-[#0f2942]">الاعتماد وختم الشركة</div>
                <div className="border-t border-[#94a3b8] pt-0.5 text-[8.5px] text-[#64748b]">
                  التوقيع والختم الرسمي
                </div>
              </div>
              <div className="space-y-5">
                <div className="font-bold text-[#0f2942]">
                  {isCustomer ? 'توقيع وختم العميل' : 'توقيع وختم المورد'}
                </div>
                <div className="border-t border-[#94a3b8] pt-0.5 text-[8.5px] text-[#64748b]">
                  الاسم والتوقيع والتاريخ
                </div>
              </div>
            </div>
          </div>

          {/* 6. CUSTOM FOOTER & COMPANY CONTACT STRIP */}
          <div className="border-t-2 border-[#0f2942] pt-2 text-center space-y-1 break-inside-avoid">
            <p className="text-[9.5px] font-semibold text-[#1e293b] whitespace-pre-line leading-snug">
              {customFooterText}
            </p>
            {(companyPhone || companyEmail || companyAddress) && (
              <div className="text-[9.5px] text-[#475569] flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
                {companyPhone && <span dir="ltr">{companyPhone}</span>}
                {companyEmail && <span dir="ltr">{companyEmail}</span>}
                {companyAddress && <span>{companyAddress}</span>}
              </div>
            )}
            <div className="pt-1.5 border-t border-dashed border-[#cbd5e1] flex flex-wrap items-center justify-between gap-2 text-[9px] text-[#64748b]">
              <span>⚠️ {ELECTRONIC_REVIEW_NOTICE_AR}</span>
              <span dir="ltr">{ELECTRONIC_REVIEW_NOTICE_EN}</span>
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
};
