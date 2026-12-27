import React, { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Download,
  ExternalLink,
  FileText,
  Printer,
  RotateCcw,
  Search,
  Share2,
} from 'lucide-react';
import { exportCsv, usePos } from '../../context/PosContext';
import type { AccountingVoucher, Invoice } from '../../types/pos';
import {
  computeInvoiceCreditAmount,
  computeVoucherCustomerArDelta,
  getClosedShiftIdSet,
  isInvoicePostedToLedger,
} from '../../utils/partyLedgerHelpers';
import {
  buildWhatsAppShareUrl,
  shareOrCopyText,
} from '../../utils/shareDocument';
import { printDocument } from '../../utils/print';
import {
  computePartyAgingBuckets,
  formatStatementRef,
} from '../../utils/statementHelpers';
import {
  FormalAccountStatement,
  type FormalStatementModel,
  type FormalStatementRow,
} from '../statements/FormalAccountStatement';
import { generateStatementPdf } from '../../utils/statementPdf';
import { PdfShareMenu } from '../ui/PdfShareMenu';
import {
  PreviewableStatementDoc,
  StatementDocPreviewModal,
} from '../StatementDocPreviewModal';

interface CustomerStatementPanelProps {
  customerId: string;
  onSelectCustomerId: (id: string) => void;
  scopedInvoices: Invoice[];
  scopedVouchers: AccountingVoucher[];
  onCreateReceipt?: (customerId: string, balance: number) => void;
  onCreateSalesReturn?: () => void;
}

type StmtRow = {
  id: string;
  createdAt: string;
  displayDate: string;
  referenceNo: string;
  rowType: 'sale' | 'return' | 'voucher_receipt' | 'voucher_payment';
  typeLabel: string;
  branchId: string;
  details: string;
  totalAmount: number;
  debit: number;
  credit: number;
  paidOrCredited: number;
  impact: number;
  runningBalance: number;
  paymentStatusLabel?: string;
  sourceDoc: PreviewableStatementDoc;
};

export const CustomerStatementPanel: React.FC<CustomerStatementPanelProps> = ({
  customerId,
  onSelectCustomerId,
  scopedInvoices,
  scopedVouchers,
  onCreateReceipt,
  onCreateSalesReturn,
}) => {
  const {
    currentTenant,
    currentBranch,
    branches,
    customers,
    paymentMethods,
    shifts,
    formatMoney,
    notifyToast,
  } = usePos();

  const decimals = currentTenant.settings.decimals ?? 3;
  const closedShiftIds = useMemo(() => getClosedShiftIdSet(shifts), [shifts]);

  const [stmtSearch, setStmtSearch] = useState('');
  const [stmtDateFrom, setStmtDateFrom] = useState('');
  const [stmtDateTo, setStmtDateTo] = useState('');
  const [stmtTypeFilter, setStmtTypeFilter] = useState<
    'all' | 'sale' | 'return' | 'voucher_receipt' | 'voucher_payment'
  >('all');
  const [previewDoc, setPreviewDoc] = useState<PreviewableStatementDoc | null>(null);
  const stmtPrintRef = useRef<HTMLDivElement>(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) || customers[0] || null,
    [customerId, customers]
  );

  const statementData = useMemo(() => {
    if (!selectedCustomer) return null;

    const rawEntries: Omit<StmtRow, 'runningBalance'>[] = [];
    const agingSources: { dateStr: string; amount: number }[] = [];

    scopedInvoices
      .filter(
        (inv) =>
          inv.status === 'completed' &&
          inv.customerId === selectedCustomer.id &&
          isInvoicePostedToLedger(inv, closedShiftIds)
      )
      .forEach((inv) => {
        const creditPart = computeInvoiceCreditAmount(inv, paymentMethods);
        const nonCreditPart = inv.netTotal - creditPart;
        const isRet = inv.type === 'return';
        const impact = isRet ? -creditPart : creditPart;
        const debit = impact > 0 ? impact : 0;
        const credit = impact < 0 ? Math.abs(impact) : 0;
        const dateStr = inv.invoiceDate || inv.createdAt.slice(0, 10);

        if (!isRet && creditPart > 0) {
          agingSources.push({ dateStr, amount: creditPart });
        }

        const paymentStatusLabel = isRet
          ? 'مرتجع'
          : creditPart <= 0.0001
          ? 'مسددة بالكامل'
          : nonCreditPart > 0.0001
          ? 'مدفوعة جزئياً'
          : 'آجل';

        rawEntries.push({
          id: inv.id,
          createdAt: inv.createdAt,
          displayDate: dateStr,
          referenceNo: inv.invoiceNumber,
          rowType: isRet ? 'return' : 'sale',
          typeLabel: isRet ? 'مرتجع مبيعات' : 'فاتورة مبيعات',
          branchId: inv.branchId,
          details: `${inv.items.map((it) => `${it.productName} (${it.variantName}) × ${it.qty}`).join('، ')}${inv.invoiceNotes ? ` — ${inv.invoiceNotes}` : ''}`,
          totalAmount: inv.netTotal,
          debit: Number(debit.toFixed(decimals)),
          credit: Number(credit.toFixed(decimals)),
          paidOrCredited: nonCreditPart,
          impact,
          paymentStatusLabel,
          sourceDoc: { kind: 'invoice', doc: inv },
        });
      });

    scopedVouchers
      .filter((v) => v.status !== 'draft' && v.partyId === selectedCustomer.id)
      .forEach((v) => {
        const arDelta = computeVoucherCustomerArDelta(v);
        if (arDelta === 0 && v.partyType !== 'customer') return;
        const isReversal = Boolean(v.reversedVoucherId);
        const reducesReceivable = arDelta <= 0;
        const debit = arDelta > 0 ? arDelta : 0;
        const credit = arDelta < 0 ? Math.abs(arDelta) : 0;
        const dateStr = v.createdAt.slice(0, 10);

        if (arDelta > 0) {
          agingSources.push({ dateStr, amount: arDelta });
        }

        rawEntries.push({
          id: v.id,
          createdAt: v.createdAt,
          displayDate: dateStr,
          referenceNo: v.voucherNumber,
          rowType: reducesReceivable ? 'voucher_receipt' : 'voucher_payment',
          typeLabel: isReversal
            ? 'قيد عكسي لعميل'
            : v.type === 'receipt'
            ? 'سند قبض وتحصيل'
            : v.type === 'payment'
            ? 'سند صرف (رد للعميل)'
            : 'قيد تسوية عميل',
          branchId: v.branchId,
          details: `${v.category}${v.status === 'voided' ? ' [ملغى بقيد عكسي]' : ''}${v.notes ? ` — ${v.notes}` : ''}`,
          totalAmount: 0,
          debit: Number(debit.toFixed(decimals)),
          credit: Number(credit.toFixed(decimals)),
          paidOrCredited: -arDelta,
          impact: arDelta,
          paymentStatusLabel: v.status === 'voided' ? 'ملغى' : 'مرحّل',
          sourceDoc: { kind: 'voucher', doc: v },
        });
      });

    rawEntries.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const openingBalance =
      selectedCustomer.openingBalanceMode === 'installments' &&
      selectedCustomer.openingBalanceInstallments?.length
        ? selectedCustomer.openingBalanceInstallments.reduce(
            (s, r) => s + Number(r.amount || 0),
            0
          )
        : Number(selectedCustomer.openingBalance || 0);

    let running = openingBalance;
    const allRows: StmtRow[] = rawEntries.map((r) => {
      running += r.impact;
      return { ...r, runningBalance: Number(running.toFixed(decimals)) };
    });

    const totalSales = allRows
      .filter((r) => r.rowType === 'sale')
      .reduce((s, r) => s + r.totalAmount, 0);
    const totalReturns = allRows
      .filter((r) => r.rowType === 'return')
      .reduce((s, r) => s + r.totalAmount, 0);
    const totalReceipts = allRows
      .filter((r) => r.rowType === 'voucher_receipt')
      .reduce((s, r) => s + r.paidOrCredited, 0);

    const q = stmtSearch.trim().toLowerCase();
    const visibleRows = allRows.filter((r) => {
      if (stmtTypeFilter !== 'all' && r.rowType !== stmtTypeFilter) return false;
      if (stmtDateFrom && r.displayDate < stmtDateFrom) return false;
      if (stmtDateTo && r.displayDate > stmtDateTo) return false;
      if (!q) return true;
      return r.referenceNo.toLowerCase().includes(q) || r.details.toLowerCase().includes(q);
    });

    const visibleDebitTotal = Number(
      visibleRows.reduce((s, r) => s + r.debit, 0).toFixed(decimals)
    );
    const visibleCreditTotal = Number(
      visibleRows.reduce((s, r) => s + r.credit, 0).toFixed(decimals)
    );

    const aging = computePartyAgingBuckets(agingSources, running, decimals);
    const statementRef = formatStatementRef('CST', selectedCustomer.id);

    return {
      customer: selectedCustomer,
      openingBalance,
      rows: visibleRows,
      totalSales,
      totalReturns,
      totalReceipts,
      visibleDebitTotal,
      visibleCreditTotal,
      finalBalance: Number(running.toFixed(decimals)),
      aging,
      statementRef,
      generatedAt: new Date().toISOString(),
    };
  }, [
    closedShiftIds,
    decimals,
    paymentMethods,
    scopedInvoices,
    scopedVouchers,
    selectedCustomer,
    stmtDateFrom,
    stmtDateTo,
    stmtSearch,
    stmtTypeFilter,
  ]);

  if (!statementData) return null;

  const customCustomerFooter = (currentTenant.settings.customerStatementFooter || '').trim();

  const shareText = [
    `${currentTenant.name} — كشف حساب العميل`,
    `رقم الكشف: ${statementData.statementRef}`,
    `العميل: ${statementData.customer.name}`,
    statementData.customer.accountNumber ? `رقم الحساب: ${statementData.customer.accountNumber}` : '',
    statementData.openingBalance > 0
      ? `رصيد أول المدة: ${formatMoney(statementData.openingBalance)}`
      : '',
    `إجمالي المبيعات: ${formatMoney(statementData.totalSales)}`,
    `إجمالي المرتجعات: ${formatMoney(statementData.totalReturns)}`,
    `إجمالي سندات القبض: ${formatMoney(statementData.totalReceipts)}`,
    `صافي الرصيد المستحق: ${formatMoney(statementData.finalBalance)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const whatsappUrl = buildWhatsAppShareUrl(statementData.customer.phone, shareText);

  const formalRows: FormalStatementRow[] = statementData.rows.map((r) => ({
    id: r.id,
    displayDate: r.displayDate,
    referenceNo: r.referenceNo,
    typeLabel: r.typeLabel,
    branchName: branches.find((b) => b.id === r.branchId)?.name || undefined,
    details: r.details,
    totalAmount: r.totalAmount,
    debit: r.debit,
    credit: r.credit,
    runningBalance: r.runningBalance,
    statusLabel: r.paymentStatusLabel,
    tone:
      r.rowType === 'return'
        ? 'return'
        : r.rowType === 'voucher_receipt'
        ? 'payment'
        : r.rowType === 'voucher_payment'
        ? 'adjustment'
        : 'neutral',
    onInspect: () => setPreviewDoc(r.sourceDoc),
  }));

  const formalModel: FormalStatementModel = {
    kind: 'customer',
    tenant: currentTenant,
    currentBranch,
    statementRef: statementData.statementRef,
    generatedAt: statementData.generatedAt,
    periodFrom: stmtDateFrom || undefined,
    periodTo: stmtDateTo || undefined,
    party: {
      name: statementData.customer.name,
      accountNumber: statementData.customer.accountNumber || undefined,
      phone: statementData.customer.phone || undefined,
      address: statementData.customer.address || undefined,
      region:
        [statementData.customer.governorate, statementData.customer.district]
          .filter(Boolean)
          .join(' / ') || undefined,
      salesRepName: statementData.customer.salesRepName || undefined,
    },
    openingBalance: statementData.openingBalance,
    openingBalanceDate: statementData.customer.openingBalanceDate,
    openingBalanceInstallmentTag:
      statementData.customer.openingBalanceMode === 'installments' &&
      statementData.customer.openingBalanceInstallments?.length
        ? `أقساط (${statementData.customer.openingBalanceInstallments.length})`
        : undefined,
    openingBalanceDetails:
      statementData.customer.openingBalanceMode === 'installments' &&
      statementData.customer.openingBalanceInstallments?.length
        ? statementData.customer.openingBalanceInstallments
            .map(
              (it) =>
                `#${it.number}: ${formatMoney(it.amount)} (${it.dueDate})${
                  it.notes ? ` - ${it.notes}` : ''
                }`
            )
            .join(' | ')
        : 'رصيد مدين مرحّل بداية الفترة',
    finalBalance: statementData.finalBalance,
    summary: [
      { label: 'رصيد أول المدة', amount: statementData.openingBalance },
      { label: 'إجمالي المبيعات', amount: statementData.totalSales },
      { label: 'إجمالي المرتجعات', amount: statementData.totalReturns, tone: 'return' },
      { label: 'سندات القبض والتحصيل', amount: statementData.totalReceipts, tone: 'payment' },
    ],
    rows: formalRows,
    visibleDebitTotal: statementData.visibleDebitTotal,
    visibleCreditTotal: statementData.visibleCreditTotal,
    aging: statementData.aging,
    customFooterText:
      customCustomerFooter ||
      'يُعتبر هذا الكشف صحيحاً ومعتمداً ما لم يردنا اعتراض خطي خلال (15) يوماً من تاريخ إصداره. شكراً لتعاملكم معنا.',
    decimals,
    formatMoney,
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 print:border-0 print:p-0 print:bg-transparent">
      {/* Toolbar (hidden on print/PDF) */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <span className="font-bold text-sm">
            كشف حساب العميل التفصيلي: {statementData.customer.name}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={statementData.customer.id}
            onChange={(e) => onSelectCustomerId(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
          >
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}{c.accountNumber ? ` (#${c.accountNumber})` : ''}
              </option>
            ))}
          </select>

          {onCreateReceipt && (
            <button
              type="button"
              onClick={() => onCreateReceipt(statementData.customer.id, statementData.finalBalance)}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
            >
              + سند قبض
            </button>
          )}
          {onCreateSalesReturn && (
            <button
              type="button"
              onClick={onCreateSalesReturn}
              className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>مرتجع مبيعات</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `customer-statement-${statementData.customer.name}.csv`,
                ['التاريخ', 'المرجع', 'العملية', 'الفرع', 'البيان', 'مدين (على العميل)', 'دائن (له / سداد)', 'الرصيد التراكمي', 'الحالة'],
                statementData.rows.map((r) => [
                  r.displayDate,
                  r.referenceNo,
                  r.typeLabel,
                  branches.find((b) => b.id === r.branchId)?.name || '',
                  r.details,
                  r.debit,
                  r.credit,
                  r.runningBalance,
                  r.paymentStatusLabel || '',
                ])
              )
            }
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <PdfShareMenu
            targetRef={stmtPrintRef}
            customGeneratePdf={() =>
              generateStatementPdf(formalModel, `customer-statement-${statementData.customer.name}`)
            }
            filename={`customer-statement-${statementData.customer.name}`}
            title={`كشف حساب العميل ${statementData.customer.name}`}
            shareText={shareText}
            phone={statementData.customer.phone}
            format="a4"
            compact
            notify={notifyToast}
          />
          <button
            type="button"
            onClick={() =>
              shareOrCopyText({
                title: `كشف حساب ${statementData.customer.name}`,
                text: shareText,
                notify: notifyToast,
              })
            }
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>مشاركة</span>
          </button>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>واتساب</span>
          </a>
          <button
            type="button"
            onClick={() => printDocument(`كشف حساب ${statementData.customer.name}`)}
            className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold inline-flex items-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
        </div>
      </div>

      {/* Filters (hidden on print/PDF) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs no-print">
        <div className="relative md:col-span-4">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={stmtSearch}
            onChange={(e) => setStmtSearch(e.target.value)}
            placeholder="بحث برقم الفاتورة، السند، أو الصنف..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
          />
        </div>
        <div className="md:col-span-5 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-[130px]">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="date"
              value={stmtDateFrom}
              onChange={(e) => setStmtDateFrom(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-1 min-w-[130px]">
            <span className="text-slate-500 shrink-0">إلى:</span>
            <input
              type="date"
              value={stmtDateTo}
              onChange={(e) => setStmtDateTo(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
            />
          </div>
        </div>
        <select
          value={stmtTypeFilter}
          onChange={(e) => setStmtTypeFilter(e.target.value as typeof stmtTypeFilter)}
          className="md:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
        >
          <option value="all">جميع الحركات</option>
          <option value="sale">فواتير المبيعات</option>
          <option value="return">مرتجعات المبيعات</option>
          <option value="voucher_receipt">سندات القبض</option>
          <option value="voucher_payment">سندات الصرف</option>
        </select>
      </div>

      {/* Official Executive A4 Customer Statement */}
      <FormalAccountStatement model={formalModel} sheetRef={stmtPrintRef} />

      <StatementDocPreviewModal target={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
};
