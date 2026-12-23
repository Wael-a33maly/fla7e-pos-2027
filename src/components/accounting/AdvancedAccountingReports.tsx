import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Landmark,
  Percent,
  Printer,
  Settings,
  TrendingUp,
} from 'lucide-react';
import type { Invoice, PaymentMethod, PurchaseInvoice, Tenant } from '../../types/pos';
import type { AccountingSnapshot } from '../../utils/accountingEngine';
import { classifyPaymentMethodType } from '../../utils/accountingEngine';
import {
  computeAgingBuckets,
  computeBankReconciliation,
  computeCashFlowStatement,
  computeTaxReturnSummary,
} from '../../utils/accountingCore';
import { exportCsv } from '../../context/PosContext';
import { printDocument } from '../../utils/print';
import { formatDateEn } from '../../utils/formatters';

export type AdvancedReportMode = 'aging' | 'cashflow' | 'vat' | 'bank_recon';

interface AdvancedAccountingReportsProps {
  mode: AdvancedReportMode;
  tenant: Tenant;
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
  paymentMethods: PaymentMethod[];
  snapshot: AccountingSnapshot;
  formatMoney: (value: number) => string;
  onOpenSettings: () => void;
  onSaveBankReconciliation: (balance: number, reconciledIds: string[]) => void;
}

export const AdvancedAccountingReports: React.FC<AdvancedAccountingReportsProps> = ({
  mode,
  tenant,
  invoices,
  purchases,
  paymentMethods,
  snapshot,
  formatMoney,
  onOpenSettings,
  onSaveBankReconciliation,
}) => {
  const decimals = tenant.settings.decimals ?? 3;
  const [agingType, setAgingType] = useState<'ar' | 'ap'>('ar');
  const [asOfDate, setAsOfDate] = useState(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  });
  const [statementBalInput, setStatementBalInput] = useState<string>(
    String(tenant.settings.bankStatementClosingBalance ?? '')
  );
  const [reconciledIds, setReconciledIds] = useState<Set<string>>(
    () => new Set(tenant.settings.bankReconciledLineIds || [])
  );

  // 1. Aging Report (Customers AR & Suppliers AP)
  const agingData = useMemo(() => {
    if (agingType === 'ar') {
      const items = invoices
        .filter((inv) => inv.status === 'completed' && inv.type === 'sale')
        .map((inv) => {
          let paidAtSale = 0;
          for (const pm of inv.payments || []) {
            const kind = classifyPaymentMethodType(pm.paymentMethodId, pm.methodName, paymentMethods);
            if (kind === 'cash' || kind === 'bank') {
              paidAtSale += Number(pm.amount || 0);
            }
          }
          const totalSettled = paidAtSale + Number(inv.collectedAmount || 0);
          const outstanding = Math.max(0, Number((inv.netTotal - totalSettled).toFixed(decimals)));
          return {
            id: inv.id,
            partyName: inv.customerName || 'عميل نقدي / غير محدد',
            reference: inv.invoiceNumber,
            dateIso: inv.dueDate || inv.createdAt,
            outstandingAmount: outstanding,
          };
        })
        .filter((x) => x.outstandingAmount > 0.001);
      return computeAgingBuckets(items, asOfDate, decimals);
    }

    const apItems = purchases
      .filter((p) => p.type === 'purchase')
      .map((p) => {
        const paid = Number(p.paidAmount || 0);
        const outstanding = Math.max(0, Number((p.totalAmount - paid).toFixed(decimals)));
        return {
          id: p.id,
          partyName: p.supplierName || 'مورد غير محدد',
          reference: p.referenceNo,
          dateIso: p.createdAt,
          outstandingAmount: outstanding,
        };
      })
      .filter((x) => x.outstandingAmount > 0.001);
    return computeAgingBuckets(apItems, asOfDate, decimals);
  }, [agingType, asOfDate, decimals, invoices, paymentMethods, purchases]);

  // 2. Cash Flow Statement
  const cashFlow = useMemo(
    () =>
      computeCashFlowStatement(
        snapshot.generalLedgerLines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.debit,
          credit: l.credit,
          description: l.description,
          module: l.sourceModule,
          date: l.createdAt,
        })),
        decimals
      ),
    [decimals, snapshot.generalLedgerLines]
  );

  // 3. Optional VAT Return Summary
  const vatSummary = useMemo(
    () =>
      computeTaxReturnSummary({
        settings: tenant.settings,
        invoices,
        purchases,
      }),
    [invoices, purchases, tenant.settings]
  );

  // 4. Bank Reconciliation
  const bankLines = useMemo(
    () =>
      snapshot.generalLedgerLines.filter(
        (l) => l.accountCode.startsWith('1202') || l.accountCode.startsWith('1102')
      ),
    [snapshot.generalLedgerLines]
  );
  const bankRecon = useMemo(
    () =>
      computeBankReconciliation(
        bankLines.map((l) => ({ id: l.id, debit: l.debit, credit: l.credit })),
        parseFloat(statementBalInput) || 0,
        reconciledIds,
        decimals
      ),
    [bankLines, decimals, reconciledIds, statementBalInput]
  );

  const toggleReconciled = (id: string) => {
    setReconciledIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (mode === 'aging') {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm">تقرير أعمار الديون (Aging Report)</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs no-print">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
              <button
                type="button"
                onClick={() => setAgingType('ar')}
                className={`px-3 py-1 rounded-md font-semibold ${agingType === 'ar' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'}`}
              >
                ذمم العملاء (AR)
              </button>
              <button
                type="button"
                onClick={() => setAgingType('ap')}
                className={`px-3 py-1 rounded-md font-semibold ${agingType === 'ap' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'}`}
              >
                ذمم الموردين (AP)
              </button>
            </div>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
            />
            <button
              type="button"
              onClick={() => printDocument()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `aging-${agingType}-${asOfDate}.csv`,
                  ['الطرف', '0-30 يوماً', '31-60 يوماً', '61-90 يوماً', '+90 يوماً', 'الإجمالي'],
                  agingData.rows.map((r) => [
                    r.partyName,
                    r.days0to30,
                    r.days31to60,
                    r.days61to90,
                    r.daysOver90,
                    r.total,
                  ])
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 sticky-thead">
              <tr>
                <th className="py-2.5 px-3 text-right">{agingType === 'ar' ? 'العميل' : 'المورد'}</th>
                <th className="py-2.5 px-3 text-left tabular-nums">0–30 يوماً</th>
                <th className="py-2.5 px-3 text-left tabular-nums">31–60 يوماً</th>
                <th className="py-2.5 px-3 text-left tabular-nums">61–90 يوماً</th>
                <th className="py-2.5 px-3 text-left tabular-nums text-rose-600">+90 يوماً</th>
                <th className="py-2.5 px-3 text-left tabular-nums font-bold">الإجمالي المستحق</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {agingData.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    لا توجد ذمم غير مسددة في هذا القسم حتى تاريخ {asOfDate}.
                  </td>
                </tr>
              ) : (
                agingData.rows.map((row) => (
                  <tr key={row.partyName} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-semibold">{row.partyName}</td>
                    <td className="py-2.5 px-3 text-left tabular-nums">{formatMoney(row.days0to30)}</td>
                    <td className="py-2.5 px-3 text-left tabular-nums">{formatMoney(row.days31to60)}</td>
                    <td className="py-2.5 px-3 text-left tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMoney(row.days61to90)}
                    </td>
                    <td className="py-2.5 px-3 text-left tabular-nums text-rose-600 font-semibold">
                      {formatMoney(row.daysOver90)}
                    </td>
                    <td className="py-2.5 px-3 text-left tabular-nums font-bold">
                      {formatMoney(row.total)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {agingData.rows.length > 0 && (
              <tfoot className="bg-slate-50 dark:bg-slate-950/80 font-bold border-t-2 border-slate-200 dark:border-slate-700">
                <tr>
                  <td className="py-2.5 px-3">الإجمالي</td>
                  <td className="py-2.5 px-3 text-left tabular-nums">{formatMoney(agingData.totals.days0to30)}</td>
                  <td className="py-2.5 px-3 text-left tabular-nums">{formatMoney(agingData.totals.days31to60)}</td>
                  <td className="py-2.5 px-3 text-left tabular-nums">{formatMoney(agingData.totals.days61to90)}</td>
                  <td className="py-2.5 px-3 text-left tabular-nums text-rose-600">{formatMoney(agingData.totals.daysOver90)}</td>
                  <td className="py-2.5 px-3 text-left tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(agingData.totals.total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'cashflow') {
    const sections = [
      {
        title: 'أولاً: التدفقات النقدية من الأنشطة التشغيلية',
        inflow: cashFlow.operatingInflow,
        outflow: cashFlow.operatingOutflow,
        net: cashFlow.netOperating,
      },
      {
        title: 'ثانياً: التدفقات النقدية من الأنشطة الاستثمارية',
        inflow: cashFlow.investingInflow,
        outflow: cashFlow.investingOutflow,
        net: cashFlow.netInvesting,
      },
      {
        title: 'ثالثاً: التدفقات النقدية من الأنشطة التمويلية',
        inflow: cashFlow.financingInflow,
        outflow: cashFlow.financingOutflow,
        net: cashFlow.netFinancing,
      },
    ];

    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm">قائمة التدفقات النقدية (Cash Flow Statement)</h3>
          </div>
          <div className="flex items-center gap-2 text-xs no-print">
            <button
              type="button"
              onClick={() => printDocument()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  'cash-flow-statement.csv',
                  ['البند', 'الداخل', 'الخارج', 'الصافي'],
                  [
                    ...sections.map((s) => [s.title, s.inflow, s.outflow, s.net]),
                    ['صافي التغير في النقدية والبنوك', '', '', cashFlow.netChangeInCash],
                  ]
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {sections.map((sec) => (
              <div
                key={sec.title}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/40"
              >
                <div className="font-bold text-slate-900 dark:text-slate-100">{sec.title}</div>
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400 tabular-nums">
                  <span>المقبوضات / الداخل</span>
                  <span className="font-semibold">+{formatMoney(sec.inflow)}</span>
                </div>
                <div className="flex justify-between text-rose-600 tabular-nums">
                  <span>المدفوعات / الخارج</span>
                  <span className="font-semibold">-{formatMoney(sec.outflow)}</span>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between font-extrabold tabular-nums">
                  <span>صافي النشاط</span>
                  <span className={sec.net >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600'}>
                    {formatMoney(sec.net)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-sm text-teal-900 dark:text-teal-200">
              صافي التغير في النقدية وما في حكمها (الصناديق + البنوك)
            </span>
            <span className="text-xl font-extrabold tabular-nums text-teal-800 dark:text-teal-300">
              {formatMoney(cashFlow.netChangeInCash)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'vat') {
    if (!vatSummary.enabled) {
      return (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center mx-auto">
            <Percent className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
            نظام الضريبة (VAT) معطّل حالياً
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            استخدام الضريبة في التطبيق اختياري. حالياً لا تُحتسب أي ضريبة في شاشة البيع أو المتجر الإلكتروني أو الإقرار الضريبي. يمكنك تفعيلها في أي وقت من إعدادات التطبيق.
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
          >
            <Settings className="w-4 h-4" />
            <span>الانتقال إلى إعدادات الضريبة</span>
          </button>
        </div>
      );
    }

    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Percent className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm">
              تقرير الإقرار الضريبي (نسبة الضريبة {vatSummary.ratePercent}%)
            </h3>
          </div>
          <div className="flex items-center gap-2 text-xs no-print">
            <button
              type="button"
              onClick={() => printDocument()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  'vat-return.csv',
                  ['البند', 'المبلغ'],
                  [
                    ['المبيعات الخاضعة للضريبة', vatSummary.taxableSales],
                    ['ضريبة المخرجات (المبيعات)', vatSummary.outputVat],
                    ['ضريبة مرتجعات المبيعات', vatSummary.salesReturnsVat],
                    ['صافي ضريبة المخرجات', vatSummary.netOutputVat],
                    ['تقدير المشتريات الخاضعة', vatSummary.taxablePurchases],
                    ['ضريبة المدخلات (المشتريات)', vatSummary.inputVat],
                    ['صافي الضريبة المستحقة', vatSummary.netVatPayable],
                  ]
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="font-bold text-slate-900 dark:text-slate-100">ضريبة المخرجات (المبيعات) — 220201</div>
            <div className="flex justify-between tabular-nums"><span>وعاء المبيعات الصافي</span><span className="font-semibold">{formatMoney(vatSummary.taxableSales)}</span></div>
            <div className="flex justify-between tabular-nums"><span>الضريبة المحصّلة من الفواتير</span><span className="font-semibold text-emerald-700 dark:text-emerald-400">{formatMoney(vatSummary.outputVat)}</span></div>
            <div className="flex justify-between tabular-nums"><span>يُخصم: ضريبة مرتجعات المبيعات</span><span className="font-semibold text-rose-600">-{formatMoney(vatSummary.salesReturnsVat)}</span></div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between font-bold tabular-nums">
              <span>صافي ضريبة المخرجات</span>
              <span>{formatMoney(vatSummary.netOutputVat)}</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="font-bold text-slate-900 dark:text-slate-100">ضريبة المدخلات (المشتريات) — 120402</div>
            <div className="flex justify-between tabular-nums"><span>صافي المشتريات الخاضعة</span><span className="font-semibold">{formatMoney(vatSummary.taxablePurchases)}</span></div>
            <div className="flex justify-between tabular-nums"><span>ضريبة المدخلات القابلة للخصم</span><span className="font-semibold text-teal-700 dark:text-teal-400">{formatMoney(vatSummary.inputVat)}</span></div>
          </div>

          <div className="md:col-span-2 p-4 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-sm text-teal-900 dark:text-teal-200">
                {vatSummary.netVatPayable >= 0 ? 'صافي الضريبة المستحقة للسداد' : 'رصيد ضريبي دائن (مسترد)'}
              </div>
              <div className="text-[11px] text-teal-700/80 dark:text-teal-300/80">
                صافي ضريبة المخرجات − ضريبة المدخلات القابلة للخصم
              </div>
            </div>
            <span className="text-xl font-extrabold tabular-nums text-teal-800 dark:text-teal-300">
              {formatMoney(Math.abs(vatSummary.netVatPayable))}
            </span>
          </div>
        </div>
      </div>
    );
  }

  // mode === 'bank_recon'
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Landmark className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <h3 className="font-bold text-sm">مطابقة وتسوية كشف البنك (Bank Reconciliation)</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="text-slate-500">رصيد كشف البنك الفعلي:</label>
          <input
            type="number"
            step="any"
            value={statementBalInput}
            onChange={(e) => setStatementBalInput(e.target.value)}
            placeholder="0.000"
            className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-bold tabular-nums"
          />
          <button
            type="button"
            onClick={() =>
              onSaveBankReconciliation(parseFloat(statementBalInput) || 0, Array.from(reconciledIds))
            }
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>حفظ المطابقة</span>
          </button>
        </div>
      </div>

      <div className="p-4 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-slate-50/60 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800">
        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-slate-500">الرصيد الدفتري بالنظام</div>
          <div className="text-base font-bold tabular-nums mt-0.5">{formatMoney(bankRecon.bookBalance)}</div>
        </div>
        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-slate-500">إيداعات غير مطابقة (+)</div>
          <div className="text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
            {formatMoney(bankRecon.unreconciledDeposits)}
          </div>
        </div>
        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-slate-500">مسحوبات غير مطابقة (-)</div>
          <div className="text-base font-bold tabular-nums text-rose-600 mt-0.5">
            {formatMoney(bankRecon.unreconciledWithdrawals)}
          </div>
        </div>
        <div
          className={`p-3 rounded-lg border ${
            bankRecon.isReconciled
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
          }`}
        >
          <div>{bankRecon.isReconciled ? '✓ مطابق بالكامل' : 'فرق المطابقة'}</div>
          <div className="text-base font-bold tabular-nums mt-0.5">{formatMoney(bankRecon.difference)}</div>
        </div>
      </div>

      <div className="overflow-x-auto max-h-96 overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 sticky-thead">
            <tr>
              <th className="py-2 px-3 w-12 text-center">مطابق</th>
              <th className="py-2 px-3 text-right">التاريخ</th>
              <th className="py-2 px-3 text-right">المرجع</th>
              <th className="py-2 px-3 text-right">البيان</th>
              <th className="py-2 px-3 text-left tabular-nums">وارد (مدين)</th>
              <th className="py-2 px-3 text-left tabular-nums">صادر (دائن)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {bankLines.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  لا توجد حركات بنكية مسجّلة في هذه الفترة.
                </td>
              </tr>
            ) : (
              bankLines.map((line) => {
                const checked = reconciledIds.has(line.id);
                return (
                  <tr
                    key={line.id}
                    onClick={() => toggleReconciled(line.id)}
                    className={`cursor-pointer transition-colors ${
                      checked ? 'bg-emerald-50/50 dark:bg-emerald-950/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="py-2 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {}}
                        className="accent-teal-700 w-4 h-4"
                      />
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap tabular-nums">{formatDateEn(line.createdAt)}</td>
                    <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{line.referenceNo}</td>
                    <td className="py-2 px-3">{line.description}</td>
                    <td className="py-2 px-3 text-left tabular-nums text-emerald-700 dark:text-emerald-400">
                      {line.debit > 0 ? formatMoney(line.debit) : '—'}
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums text-rose-600">
                      {line.credit > 0 ? formatMoney(line.credit) : '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
