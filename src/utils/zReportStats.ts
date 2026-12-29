import { Expense, Invoice, PaymentMethod, StoreOrder, TenantSettings } from '../types/pos';
import { classifyPaymentMethodType } from './accountingEngine';
import { isTaxEnabled } from './accountingCore';
import { isOrderInDriverCustody } from './driverHelpers';
import { isOnlineInvoicePaid } from './storeHelpers';
import { resolveInvoiceCategory } from '../services/printTemplates';

export type DrawerEffect = 'in_drawer' | 'mixed' | 'outside';

export interface InvoiceTypeBreakdownRow {
  key: 'cash' | 'credit' | 'cash_under_collection' | 'installment' | 'online';
  label: string;
  subtitle: string;
  affectsDrawer: DrawerEffect;
  drawerLabel: string;
  saleCount: number;
  returnCount: number;
  salesTotal: number;
  returnsTotal: number;
  netTotal: number;
}

export interface PaymentBreakdownRow {
  paymentMethodId: string;
  name: string;
  methodType: 'cash' | 'bank' | 'credit' | 'under_collection';
  drawerLabel: string;
  sales: number;
  returns: number;
  count: number;
}

export interface ShiftZReportStats {
  taxEnabled: boolean;
  showTax: boolean;
  saleCount: number;
  returnCount: number;
  grossSales: number;
  totalDiscounts: number;
  totalTax: number;
  netSales: number;
  totalReturns: number;
  netAfterReturns: number;
  avgTicket: number;
  cashSales: number;
  bankSales: number;
  creditSales: number;
  underCollectionSales: number;
  installmentNetSales: number;
  installmentCashDownPayments: number;
  invoiceTypeBreakdown: InvoiceTypeBreakdownRow[];
  posPaymentBreakdown: PaymentBreakdownRow[];
  paymentBreakdown: PaymentBreakdownRow[];
  shiftExpenses: Expense[];
  shiftExpensesTotal: number;
  onlineCount: number;
  onlineTotal: number;
  onlinePaidTotal: number;
  onlineUnpaidTotal: number;
  onlineInvoices: Invoice[];
  onlineByStatus: Record<'paid' | 'pending' | 'cod', { count: number; total: number }>;
  onlineByMethod: Array<{ name: string; count: number; total: number }>;
}

function getMethodDrawerLabel(methodType: 'cash' | 'bank' | 'credit' | 'under_collection'): string {
  if (methodType === 'cash') return 'داخل الدرج';
  if (methodType === 'credit') return 'ذمة عميل (خارج الدرج)';
  if (methodType === 'under_collection') return 'تحت التحصيل (خارج الدرج)';
  return 'بنك / شبكة (خارج الدرج)';
}

function addPaymentToMap(
  map: Map<string, PaymentBreakdownRow>,
  inv: Invoice,
  paymentMethods: PaymentMethod[]
): void {
  for (const p of inv.payments) {
    if (!p || Math.abs(Number(p.amount || 0)) <= 0.0001) continue;
    const methodType = classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods);
    const existing = map.get(p.paymentMethodId) || {
      paymentMethodId: p.paymentMethodId,
      name: p.methodName,
      methodType,
      drawerLabel: getMethodDrawerLabel(methodType),
      sales: 0,
      returns: 0,
      count: 0,
    };
    if (inv.type === 'sale') existing.sales += p.amount;
    else existing.returns += p.amount;
    existing.count += 1;
    map.set(p.paymentMethodId, existing);
  }
}

export function computeShiftZReportStats(
  shiftId: string,
  branchId: string,
  invoices: Invoice[],
  paymentMethods: PaymentMethod[],
  expenses: Expense[],
  settings?: Pick<TenantSettings, 'taxEnabled' | 'taxRate'> | null,
  storeOrders?: StoreOrder[]
): ShiftZReportStats {
  const taxEnabled = isTaxEnabled(settings);

  const pendingCustodyOrderIds = new Set<string>();
  const pendingCustodyInvoiceIds = new Set<string>();
  if (storeOrders) {
    for (const o of storeOrders) {
      if (isOrderInDriverCustody(o)) {
        pendingCustodyOrderIds.add(o.id);
        if (o.linkedInvoiceId) pendingCustodyInvoiceIds.add(o.linkedInvoiceId);
      }
    }
  }
  const isPendingCustodyInvoice = (inv: Invoice) =>
    Boolean(inv.driverCustodyPending) ||
    pendingCustodyInvoiceIds.has(inv.id) ||
    (Boolean(inv.onlineOrderId) && pendingCustodyOrderIds.has(inv.onlineOrderId!));

  const shiftInvoices = invoices.filter(
    (i) => i.shiftId === shiftId && i.branchId === branchId && i.status === 'completed'
  );
  const saleInvoices = shiftInvoices.filter((i) => i.type === 'sale');
  const financialSaleInvoices = saleInvoices.filter(
    (i) => !isPendingCustodyInvoice(i) && isOnlineInvoicePaid(i)
  );
  const returnInvoices = shiftInvoices.filter((i) => i.type === 'return');
  const financialInvoices = [...financialSaleInvoices, ...returnInvoices];

  const grossSales = financialSaleInvoices.reduce((s, i) => s + i.subtotal, 0);
  const totalDiscounts = financialSaleInvoices.reduce((s, i) => s + i.discount, 0);
  const totalTax = financialSaleInvoices.reduce((s, i) => s + i.tax, 0);
  const netSales = financialSaleInvoices.reduce((s, i) => s + i.netTotal, 0);
  const totalReturns = returnInvoices.reduce((s, i) => s + i.netTotal, 0);
  const netAfterReturns = netSales - totalReturns;
  const avgTicket = financialSaleInvoices.length > 0 ? netSales / financialSaleInvoices.length : 0;
  const showTax = taxEnabled && Math.abs(totalTax) > 0.0001;

  // All payment methods breakdown (preserves exact cashSales math used by shift.expectedCash)
  const pmMap = new Map<string, PaymentBreakdownRow>();
  for (const pm of paymentMethods) {
    const methodType = classifyPaymentMethodType(pm.id, pm.name, paymentMethods);
    pmMap.set(pm.id, {
      paymentMethodId: pm.id,
      name: pm.name,
      methodType,
      drawerLabel: getMethodDrawerLabel(methodType),
      sales: 0,
      returns: 0,
      count: 0,
    });
  }

  // POS-only payment breakdown (walk-in cash/credit/under_collection invoices, excluding online & installment)
  const posPmMap = new Map<string, PaymentBreakdownRow>();

  // Mutually exclusive sales buckets by Invoice Type (multi-invoice system + installment + online)
  const buckets: Record<InvoiceTypeBreakdownRow['key'], InvoiceTypeBreakdownRow> = {
    cash: {
      key: 'cash',
      label: 'فاتورة نقدية',
      subtitle: 'سداد فوري (شاشة البيع)',
      affectsDrawer: 'mixed',
      drawerLabel: 'نقدي بالدرج / شبكة بالبنك',
      saleCount: 0,
      returnCount: 0,
      salesTotal: 0,
      returnsTotal: 0,
      netTotal: 0,
    },
    credit: {
      key: 'credit',
      label: 'فاتورة آجلة',
      subtitle: 'ذمة عميل (A4 إجباري)',
      affectsDrawer: 'outside',
      drawerLabel: 'خارج الدرج',
      saleCount: 0,
      returnCount: 0,
      salesTotal: 0,
      returnsTotal: 0,
      netTotal: 0,
    },
    cash_under_collection: {
      key: 'cash_under_collection',
      label: 'نقدية تحت التحصيل',
      subtitle: 'تحصيل لاحق (A4 إجباري)',
      affectsDrawer: 'outside',
      drawerLabel: 'خارج الدرج',
      saleCount: 0,
      returnCount: 0,
      salesTotal: 0,
      returnsTotal: 0,
      netTotal: 0,
    },
    installment: {
      key: 'installment',
      label: 'مبيعات التقسيط',
      subtitle: 'فواتير بعقود أقساط',
      affectsDrawer: 'mixed',
      drawerLabel: 'المقدم حسب وسيلة الدفع',
      saleCount: 0,
      returnCount: 0,
      salesTotal: 0,
      returnsTotal: 0,
      netTotal: 0,
    },
    online: {
      key: 'online',
      label: 'طلبات المتجر الإلكتروني (المدفوعة)',
      subtitle: 'أونلاين محصّل ومحتسب مالياً',
      affectsDrawer: 'mixed',
      drawerLabel: 'حسب وسيلة تحصيل الطلب',
      saleCount: 0,
      returnCount: 0,
      salesTotal: 0,
      returnsTotal: 0,
      netTotal: 0,
    },
  };

  let installmentCashDownPayments = 0;

  for (const inv of financialInvoices) {
    addPaymentToMap(pmMap, inv, paymentMethods);

    const isInstallment = Boolean(inv.isInstallment || inv.installmentPlanId);
    const isOnline = Boolean(inv.isOnlineOrder);

    let bucketKey: InvoiceTypeBreakdownRow['key'];
    if (isInstallment) {
      bucketKey = 'installment';
      const sign = inv.type === 'sale' ? 1 : -1;
      for (const p of inv.payments) {
        if (classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash') {
          installmentCashDownPayments += sign * p.amount;
        }
      }
    } else if (isOnline) {
      bucketKey = 'online';
    } else {
      addPaymentToMap(posPmMap, inv, paymentMethods);
      bucketKey = resolveInvoiceCategory(inv);
    }

    const bucket = buckets[bucketKey];
    if (inv.type === 'sale') {
      bucket.saleCount += 1;
      bucket.salesTotal += inv.netTotal;
    } else {
      bucket.returnCount += 1;
      bucket.returnsTotal += inv.netTotal;
    }
    bucket.netTotal = bucket.salesTotal - bucket.returnsTotal;
  }

  const allPaymentBreakdown = Array.from(pmMap.values()).filter(
    (v) => v.count > 0 && (Math.abs(v.sales) > 0.0001 || Math.abs(v.returns) > 0.0001)
  );
  const posPaymentBreakdown = Array.from(posPmMap.values()).filter(
    (v) => v.count > 0 && (Math.abs(v.sales) > 0.0001 || Math.abs(v.returns) > 0.0001)
  );

  const cashSales = allPaymentBreakdown
    .filter((v) => v.methodType === 'cash')
    .reduce((s, v) => s + v.sales - v.returns, 0);
  const bankSales = allPaymentBreakdown
    .filter((v) => v.methodType === 'bank')
    .reduce((s, v) => s + v.sales - v.returns, 0);
  const creditSales = allPaymentBreakdown
    .filter((v) => v.methodType === 'credit')
    .reduce((s, v) => s + v.sales - v.returns, 0);
  const underCollectionSales = allPaymentBreakdown
    .filter((v) => v.methodType === 'under_collection')
    .reduce((s, v) => s + v.sales - v.returns, 0);

  const shiftExpenses = expenses.filter((e) => e.shiftId === shiftId && e.branchId === branchId);
  const shiftExpensesTotal = shiftExpenses.reduce((s, e) => s + e.amount, 0);

  // Online store orders breakdown by status & method (excludes orders pending driver custody settlement)
  const onlineInvoices = saleInvoices.filter(
    (i) => i.isOnlineOrder && !isPendingCustodyInvoice(i)
  );
  const onlineTotal = onlineInvoices.reduce((s, i) => s + i.netTotal, 0);
  const onlinePaidTotal = onlineInvoices
    .filter((i) => i.onlinePaymentStatus === 'paid')
    .reduce((s, i) => s + i.netTotal, 0);
  const onlineUnpaidTotal = onlineTotal - onlinePaidTotal;
  const onlineByStatus: Record<'paid' | 'pending' | 'cod', { count: number; total: number }> = {
    paid: { count: 0, total: 0 },
    pending: { count: 0, total: 0 },
    cod: { count: 0, total: 0 },
  };
  const onlineByMethod = new Map<string, { name: string; count: number; total: number }>();
  for (const inv of onlineInvoices) {
    const st = inv.onlinePaymentStatus || 'cod';
    onlineByStatus[st].count += 1;
    onlineByStatus[st].total += inv.netTotal;
    const mKey = inv.onlinePaymentMethod || inv.payments[0]?.methodName || 'أونلاين';
    const entry = onlineByMethod.get(mKey) || { name: mKey, count: 0, total: 0 };
    entry.count += 1;
    entry.total += inv.netTotal;
    onlineByMethod.set(mKey, entry);
  }

  // Show only invoice types actually used in this shift (multi-invoice settings remain intact)
  const invoiceTypeBreakdown: InvoiceTypeBreakdownRow[] = [
    buckets.cash,
    buckets.credit,
    buckets.cash_under_collection,
    buckets.installment,
    buckets.online,
  ].filter(
    (row) =>
      row.saleCount > 0 ||
      row.returnCount > 0 ||
      Math.abs(row.salesTotal) > 0.0001 ||
      Math.abs(row.returnsTotal) > 0.0001
  );

  return {
    taxEnabled,
    showTax,
    saleCount: financialSaleInvoices.length,
    returnCount: returnInvoices.length,
    grossSales,
    totalDiscounts,
    totalTax,
    netSales,
    totalReturns,
    netAfterReturns,
    avgTicket,
    cashSales,
    bankSales,
    creditSales,
    underCollectionSales,
    installmentNetSales: buckets.installment.netTotal,
    installmentCashDownPayments,
    invoiceTypeBreakdown,
    posPaymentBreakdown,
    paymentBreakdown: allPaymentBreakdown,
    shiftExpenses,
    shiftExpensesTotal,
    onlineCount: onlineInvoices.length,
    onlineTotal,
    onlinePaidTotal,
    onlineUnpaidTotal,
    onlineInvoices,
    onlineByStatus,
    onlineByMethod: Array.from(onlineByMethod.values()),
  };
}
