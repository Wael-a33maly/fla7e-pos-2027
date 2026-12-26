import React, { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Download,
  ExternalLink,
  Eye,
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
import { CompanyDocumentHeader } from '../CompanyDocumentHeader';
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
  paidOrCredited: number;
  impact: number;
  runningBalance: number;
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
    branches,
    customers,
    paymentMethods,
    shifts,
    formatMoney,
    notifyToast,
  } = usePos();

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
        rawEntries.push({
          id: inv.id,
          createdAt: inv.createdAt,
          displayDate: inv.invoiceDate || inv.createdAt.slice(0, 10),
          referenceNo: inv.invoiceNumber,
          rowType: isRet ? 'return' : 'sale',
          typeLabel: isRet ? 'مرتجع مبيعات' : 'فاتورة مبيعات',
          branchId: inv.branchId,
          details: `${inv.items.map((it) => `${it.productName} (${it.variantName}) × ${it.qty}`).join('، ')}${inv.invoiceNotes ? ` — ${inv.invoiceNotes}` : ''}`,
          totalAmount: inv.netTotal,
          paidOrCredited: nonCreditPart,
          impact: isRet ? -creditPart : creditPart,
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
        rawEntries.push({
          id: v.id,
          createdAt: v.createdAt,
          displayDate: v.createdAt.slice(0, 10),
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
          paidOrCredited: -arDelta,
          impact: arDelta,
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
      return { ...r, runningBalance: Number(running.toFixed(currentTenant.settings.decimals ?? 3)) };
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

    return {
      customer: selectedCustomer,
      openingBalance,
      rows: visibleRows,
      totalSales,
      totalReturns,
      totalReceipts,
      finalBalance: running,
    };
  }, [
    closedShiftIds,
    currentTenant.settings.decimals,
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

  const shareText = [
    `${currentTenant.name} — كشف حساب العميل`,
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

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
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
                ['التاريخ', 'المرجع', 'العملية', 'الفرع', 'البيان', 'الإجمالي', 'المسدد/النقدي', 'الأثر على الذمة', 'الرصيد التراكمي'],
                statementData.rows.map((r) => [
                  r.displayDate,
                  r.referenceNo,
                  r.typeLabel,
                  branches.find((b) => b.id === r.branchId)?.name || '',
                  r.details,
                  r.totalAmount,
                  r.paidOrCredited,
                  r.impact,
                  r.runningBalance,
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

      {/* Printable Statement Body */}
      <div ref={stmtPrintRef} className="space-y-4">
        <div className="bg-white text-slate-900 border border-slate-200 rounded-xl p-4 space-y-2">
          <CompanyDocumentHeader
            tenant={currentTenant}
            compact
            subtitle={`كشف حساب العميل التفصيلي — ${statementData.customer.name}`}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 border-t border-slate-100 pt-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>العميل: <strong className="text-slate-900">{statementData.customer.name}</strong></span>
              {statementData.customer.accountNumber && (
                <span>رقم الحساب: <strong className="font-mono-tabular text-slate-900">#{statementData.customer.accountNumber}</strong></span>
              )}
              {statementData.customer.phone && (
                <span>الهاتف: <strong className="tabular-nums text-slate-900" dir="ltr">{statementData.customer.phone}</strong></span>
              )}
            </div>
            {(stmtDateFrom || stmtDateTo) && (
              <span className="tabular-nums">
                الفترة: {stmtDateFrom || 'البداية'} إلى {stmtDateTo || 'اليوم'}
              </span>
            )}
          </div>
        </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs">
        <div>
          <span className="text-slate-500 block">إجمالي المبيعات</span>
          <strong className="tabular-nums text-sm">{formatMoney(statementData.totalSales)}</strong>
        </div>
        <div>
          <span className="text-slate-500 block">مرتجعات المبيعات</span>
          <strong className="tabular-nums text-sm text-rose-600">
            {formatMoney(statementData.totalReturns)}
          </strong>
        </div>
        <div>
          <span className="text-slate-500 block">سندات القبض والتحصيل</span>
          <strong className="tabular-nums text-sm text-emerald-700 dark:text-emerald-400">
            {formatMoney(statementData.totalReceipts)}
          </strong>
        </div>
        <div>
          <span className="text-slate-500 block">صافي الرصيد الحالي</span>
          <strong
            className={`tabular-nums text-sm ${
              statementData.finalBalance > 0
                ? 'text-amber-600'
                : statementData.finalBalance < 0
                ? 'text-sky-600'
                : 'text-slate-500'
            }`}
          >
            {formatMoney(statementData.finalBalance)}
          </strong>
        </div>
      </div>

      {/* Filters */}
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

      {/* Statement Table (every row clickable to open review modal) */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="py-2.5 px-3">التاريخ</th>
              <th className="py-2.5 px-3">المرجع</th>
              <th className="py-2.5 px-3">العملية</th>
              <th className="py-2.5 px-3">الفرع</th>
              <th className="py-2.5 px-3">البيان / الأصناف</th>
              <th className="py-2.5 px-3">الإجمالي</th>
              <th className="py-2.5 px-3">المسدد / القبض</th>
              <th className="py-2.5 px-3">الأثر على الذمة</th>
              <th className="py-2.5 px-3">الرصيد التراكمي</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {statementData.openingBalance > 0 && (
              <tr className="bg-slate-50/70 dark:bg-slate-950/40 font-semibold">
                <td className="py-2.5 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                  {statementData.customer.openingBalanceDate || '—'}
                </td>
                <td className="py-2.5 px-3 font-mono-tabular">OPENING</td>
                <td className="py-2.5 px-3">
                  رصيد أول المدة
                  {statementData.customer.openingBalanceMode === 'installments' &&
                  statementData.customer.openingBalanceInstallments?.length ? (
                    <span className="mr-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                      أقساط ({statementData.customer.openingBalanceInstallments.length})
                    </span>
                  ) : null}
                </td>
                <td className="py-2.5 px-3">—</td>
                <td className="py-2.5 px-3 text-slate-500">
                  {statementData.customer.openingBalanceMode === 'installments' &&
                  statementData.customer.openingBalanceInstallments?.length
                    ? statementData.customer.openingBalanceInstallments
                        .map(
                          (it) =>
                            `#${it.number}: ${formatMoney(it.amount)} (${it.dueDate})${it.notes ? ` - ${it.notes}` : ''}`
                        )
                        .join(' | ')
                    : 'رصيد مدين مرحّل بداية الفترة'}
                </td>
                <td className="py-2.5 px-3 tabular-nums">—</td>
                <td className="py-2.5 px-3 tabular-nums">—</td>
                <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">
                  {formatMoney(statementData.openingBalance)}
                </td>
                <td className="py-2.5 px-3 tabular-nums font-extrabold">
                  {formatMoney(statementData.openingBalance)}
                </td>
              </tr>
            )}
            {statementData.rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-slate-400">
                  لا توجد حركات مسجلة لهذا العميل ضمن الفلتر المحدد.
                </td>
              </tr>
            ) : (
              statementData.rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setPreviewDoc(r.sourceDoc)}
                  className="cursor-pointer hover:bg-teal-50/60 dark:hover:bg-teal-950/30 transition-colors group"
                  title="اضغط لمراجعة المستند بالكامل"
                >
                  <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{r.displayDate}</td>
                  <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewDoc(r.sourceDoc);
                      }}
                      className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-bold"
                    >
                      <span>{r.referenceNo}</span>
                      <Eye className="w-3 h-3 opacity-70 group-hover:opacity-100 no-print" />
                    </button>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span
                      className={
                        r.rowType === 'return'
                          ? 'text-rose-600 font-semibold'
                          : r.rowType === 'voucher_receipt'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : r.rowType === 'voucher_payment'
                          ? 'text-amber-700 dark:text-amber-400 font-semibold'
                          : 'text-teal-700 dark:text-teal-400 font-semibold'
                      }
                    >
                      {r.typeLabel}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {branches.find((b) => b.id === r.branchId)?.name || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300 max-w-[220px]">
                    {r.details}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums">
                    {r.totalAmount > 0 ? formatMoney(r.totalAmount) : '—'}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                    {r.paidOrCredited !== 0 ? formatMoney(r.paidOrCredited) : '—'}
                  </td>
                  <td className={`py-2.5 px-3 tabular-nums ${r.impact < 0 ? 'text-rose-600' : ''}`}>
                    {r.impact !== 0 ? formatMoney(r.impact) : '—'}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(r.runningBalance)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      </div>

      <StatementDocPreviewModal target={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
};
