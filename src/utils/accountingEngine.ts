import {
  AccountingVoucher,
  Expense,
  Invoice,
  PaymentMethod,
  Product,
  PurchaseInvoice,
  Shift,
  Supplier,
  WarehouseInvoice,
} from '../types/pos';

export interface UnifiedLedgerEntry {
  id: string;
  createdAt: string;
  branchId: string;
  sourceModule: 'pos' | 'purchases' | 'expenses' | 'warehouse' | 'accounting';
  sourceLabel: string;
  referenceNo: string;
  description: string;
  fromAccount: string;
  toAccount: string;
  channel: 'cash' | 'bank' | 'credit' | 'inventory';
  channelLabel: string;
  inflow: number;
  outflow: number;
  pnlImpact: number;
  userId?: string;
  userName: string;
}

export interface AccountingSnapshot {
  // Liquidity & Balances ("أموالك الآن")
  cashBalance: number;
  bankBalance: number;
  totalLiquidity: number;
  customerReceivables: number;
  supplierPayables: number;
  inventoryCostValue: number;

  // Sales Breakdown
  grossSales: number;
  salesDiscounts: number;
  salesReturns: number;
  netSales: number;
  salesTax: number;
  cogs: number;
  grossProfit: number;

  // Cash & Bank & Voucher Flows
  posCashIn: number;
  posBankIn: number;
  posCreditSales: number;
  purchaseCashOut: number;
  shiftExpensesOut: number;

  receiptTotal: number;
  receiptCashIn: number;
  receiptBankIn: number;
  otherRevenueReceipts: number;

  paymentTotal: number;
  paymentCashOut: number;
  paymentBankOut: number;
  paymentOperatingExpenses: number;
  supplierPaymentsViaVouchers: number;
  ownerDrawings: number;

  journalTotal: number;
  journalCount: number;

  // Warehouse
  openingInventoryCost: number;
  warehouseAdjustmentNet: number;
  warehouseWasteLoss: number;

  // Bottom Line
  netProfit: number;
  totalAssetsEstimate: number;
  netEquityEstimate: number;

  // Unified Chronological Ledger
  ledger: UnifiedLedgerEntry[];
}

export function computeAccountingSnapshot(params: {
  branchFilter: string; // 'all' or branchId
  dateFrom?: string;
  dateTo?: string;
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
  expenses: Expense[];
  warehouseInvoices: WarehouseInvoice[];
  accountingVouchers: AccountingVoucher[];
  paymentMethods: PaymentMethod[];
  suppliers: Supplier[];
  products: Product[];
  shifts: Shift[];
  decimals?: number;
}): AccountingSnapshot {
  const {
    branchFilter,
    dateFrom,
    dateTo,
    invoices,
    purchases,
    expenses,
    warehouseInvoices,
    accountingVouchers,
    paymentMethods,
    suppliers,
    products,
    shifts,
    decimals = 3,
  } = params;

  const round = (v: number) => Number(v.toFixed(decimals));
  const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

  const inFilter = (branchId: string, createdAt: string) => {
    if (branchFilter !== 'all' && branchId !== branchFilter) return false;
    const ts = new Date(createdAt).getTime();
    if (fromTs !== null && ts < fromTs) return false;
    if (toTs !== null && ts > toTs) return false;
    return true;
  };

  let grossSales = 0;
  let salesDiscounts = 0;
  let salesReturns = 0;
  let salesTax = 0;
  let cogs = 0;
  let posCashIn = 0;
  let posBankIn = 0;
  let posCreditSales = 0;

  // Shift opening cash floats (initial cash added to drawers)
  const openingShiftCash = shifts
    .filter((s) => inFilter(s.branchId, s.openedAt))
    .reduce((sum, s) => sum + s.openingCash, 0);

  const ledger: UnifiedLedgerEntry[] = [];

  // 1. Invoices (POS Sales & Returns)
  invoices
    .filter((i) => i.status === 'completed' && inFilter(i.branchId, i.createdAt))
    .forEach((inv) => {
      const isSale = inv.type === 'sale';
      const sign = isSale ? 1 : -1;

      if (isSale) {
        grossSales += inv.netTotal;
        salesDiscounts += inv.discount;
        salesTax += inv.tax;
      } else {
        salesReturns += inv.netTotal;
        salesTax -= inv.tax;
      }

      let invCogs = 0;
      for (const it of inv.items) {
        invCogs += it.cost * it.qty;
      }
      cogs += sign * invCogs;

      let cashPart = 0;
      let bankPart = 0;
      let creditPart = 0;

      for (const pay of inv.payments) {
        const pm = paymentMethods.find((m) => m.id === pay.paymentMethodId);
        if (!pm || pm.type === 'cash') {
          cashPart += pay.amount;
        } else if (pm.type === 'credit') {
          creditPart += pay.amount;
        } else {
          bankPart += pay.amount;
        }
      }

      posCashIn += sign * cashPart;
      posBankIn += sign * bankPart;
      posCreditSales += sign * creditPart;

      const primaryChannel: UnifiedLedgerEntry['channel'] =
        cashPart >= bankPart && cashPart >= creditPart
          ? 'cash'
          : bankPart >= creditPart
          ? 'bank'
          : 'credit';

      const channelLabel =
        inv.payments.length > 1
          ? inv.payments.map((p) => p.methodName).join(' + ')
          : inv.payments[0]?.methodName || 'نقدي';

      ledger.push({
        id: `led_inv_${inv.id}`,
        createdAt: inv.createdAt,
        branchId: inv.branchId,
        sourceModule: 'pos',
        sourceLabel: isSale ? 'فاتورة مبيعات POS' : 'مرتجع مبيعات POS',
        referenceNo: inv.invoiceNumber,
        description: `${isSale ? 'بيع' : 'مرتجع'} (${inv.items.length} صنف)${
          inv.discount > 0 ? ` · خصم ${inv.discount.toFixed(decimals)}` : ''
        }${inv.customerName ? ` · العميل: ${inv.customerName}` : ''}`,
        fromAccount: isSale ? (inv.customerName || 'عميل مبيعات') : primaryChannel === 'bank' ? 'البنك / الشبكة' : 'الصندوق النقدي',
        toAccount: isSale
          ? primaryChannel === 'credit'
            ? 'ذمم العملاء المدينة'
            : primaryChannel === 'bank'
            ? 'الحساب البنكي / الشبكة'
            : 'الصندوق النقدي (الخزينة)'
          : inv.customerName || 'عميل مرتجع',
        channel: primaryChannel,
        channelLabel,
        inflow: isSale ? inv.netTotal : 0,
        outflow: isSale ? 0 : inv.netTotal,
        pnlImpact: sign * (inv.netTotal - invCogs),
        userId: inv.userId,
        userName: inv.userName,
      });
    });

  // 2. Purchases & Purchase Returns
  let purchaseCashOut = 0;
  let purchasesCreditNet = 0;

  purchases
    .filter((p) => inFilter(p.branchId, p.createdAt))
    .forEach((p) => {
      const isPurchase = p.type === 'purchase';
      const unpaid = p.totalAmount - p.paidAmount;
      if (isPurchase) {
        purchaseCashOut += p.paidAmount;
        purchasesCreditNet += unpaid;
      } else {
        purchaseCashOut -= p.paidAmount;
        purchasesCreditNet -= unpaid;
      }

      ledger.push({
        id: `led_pur_${p.id}`,
        createdAt: p.createdAt,
        branchId: p.branchId,
        sourceModule: 'purchases',
        sourceLabel: isPurchase ? 'فاتورة مشتريات' : 'مرتجع مشتريات',
        referenceNo: p.referenceNo,
        description: `${p.supplierName} — إجمالي ${p.totalAmount.toFixed(decimals)} (مدفوع ${p.paidAmount.toFixed(decimals)})`,
        fromAccount: isPurchase ? 'الصندوق / ذمة المورد' : `مورد: ${p.supplierName}`,
        toAccount: isPurchase ? `مخزون البضاعة (${p.supplierName})` : 'الصندوق / تسوية المورد',
        channel: p.paidAmount > 0 ? 'cash' : 'credit',
        channelLabel: p.paidAmount > 0 ? (unpaid > 0 ? 'نقدي + آجل' : 'نقدي') : 'آجل للمورد',
        inflow: !isPurchase ? p.paidAmount : 0,
        outflow: isPurchase ? p.paidAmount : 0,
        pnlImpact: 0,
        userId: p.userId,
        userName: p.userName,
      });
    });

  // 3. Shift Expenses
  let shiftExpensesOut = 0;
  expenses
    .filter((e) => inFilter(e.branchId, e.createdAt))
    .forEach((e) => {
      shiftExpensesOut += e.amount;
      ledger.push({
        id: `led_exp_${e.id}`,
        createdAt: e.createdAt,
        branchId: e.branchId,
        sourceModule: 'expenses',
        sourceLabel: 'مصروف وردية',
        referenceNo: e.shiftId.slice(-6).toUpperCase(),
        description: `${e.category}: ${e.description}`,
        fromAccount: 'الصندوق النقدي (درج الوردية)',
        toAccount: `مصروف: ${e.category}`,
        channel: 'cash',
        channelLabel: 'نقدي (الوردية)',
        inflow: 0,
        outflow: e.amount,
        pnlImpact: -e.amount,
        userId: e.userId,
        userName: e.userName,
      });
    });

  // 4. Warehouse Invoices (Opening Balance, Adjustment, Waste)
  let openingInventoryCost = 0;
  let warehouseAdjustmentNet = 0;
  let warehouseWasteLoss = 0;

  warehouseInvoices
    .filter((w) => inFilter(w.branchId, w.createdAt))
    .forEach((w) => {
      let pnlImpact = 0;
      let label = 'فاتورة أول المدة';
      if (w.type === 'opening_balance') {
        openingInventoryCost += w.totalCostImpact;
        label = 'فاتورة أول المدة (مخازن)';
      } else if (w.type === 'stock_adjustment') {
        warehouseAdjustmentNet += w.totalCostImpact;
        pnlImpact = w.totalCostImpact;
        label = 'فاتورة تسوية مخزنية';
      } else {
        warehouseWasteLoss += Math.abs(w.totalCostImpact);
        pnlImpact = -Math.abs(w.totalCostImpact);
        label = 'فاتورة توالف (خصم تالف)';
      }

      ledger.push({
        id: `led_wh_${w.id}`,
        createdAt: w.createdAt,
        branchId: w.branchId,
        sourceModule: 'warehouse',
        sourceLabel: label,
        referenceNo: w.referenceNo,
        description: `${w.notes || label} (${w.items.length} صنف)`,
        fromAccount: w.type === 'opening_balance' ? 'رأس مال المخزون الافتتاحي' : 'مخزون الفرع',
        toAccount:
          w.type === 'opening_balance'
            ? 'مخزون الفرع'
            : w.type === 'waste'
            ? 'حساب خسائر التوالف'
            : 'حساب تسويات الجرد',
        channel: 'inventory',
        channelLabel: 'أثر مخزني / تكلفة',
        inflow: w.totalCostImpact > 0 ? w.totalCostImpact : 0,
        outflow: w.totalCostImpact < 0 ? Math.abs(w.totalCostImpact) : 0,
        pnlImpact,
        userId: w.userId,
        userName: w.userName,
      });
    });

  // 5. Accounting Vouchers (Receipt, Payment, Journal)
  let receiptTotal = 0;
  let receiptCashIn = 0;
  let receiptBankIn = 0;
  let otherRevenueReceipts = 0;
  let customerVoucherReceipts = 0;

  let paymentTotal = 0;
  let paymentCashOut = 0;
  let paymentBankOut = 0;
  let paymentOperatingExpenses = 0;
  let supplierPaymentsViaVouchers = 0;
  let ownerDrawings = 0;

  let journalTotal = 0;
  let journalCount = 0;
  let journalCashDelta = 0;
  let journalBankDelta = 0;

  accountingVouchers
    .filter((v) => inFilter(v.branchId, v.createdAt))
    .forEach((v) => {
      if (v.type === 'receipt') {
        receiptTotal += v.amount;
        if (v.channel === 'cash') receiptCashIn += v.amount;
        else receiptBankIn += v.amount;

        if (v.partyType === 'customer') {
          customerVoucherReceipts += v.amount;
        } else if (v.category === 'إيراد إضافي' || v.category === 'إيرادات أخرى') {
          otherRevenueReceipts += v.amount;
        }

        ledger.push({
          id: `led_acc_${v.id}`,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: 'سند قبض',
          referenceNo: v.voucherNumber,
          description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: v.fromAccount,
          toAccount: v.toAccount,
          channel: v.channel,
          channelLabel: v.channel === 'cash' ? 'نقدي (الخزينة)' : 'تحويل بنكي',
          inflow: v.amount,
          outflow: 0,
          pnlImpact: v.category === 'إيراد إضافي' || v.category === 'إيرادات أخرى' ? v.amount : 0,
          userId: v.userId,
          userName: v.userName,
        });
      } else if (v.type === 'payment') {
        paymentTotal += v.amount;
        if (v.channel === 'cash') paymentCashOut += v.amount;
        else paymentBankOut += v.amount;

        let pnlImpact = 0;
        if (v.partyType === 'supplier') {
          supplierPaymentsViaVouchers += v.amount;
        } else if (v.partyType === 'owner') {
          ownerDrawings += v.amount;
        } else {
          paymentOperatingExpenses += v.amount;
          pnlImpact = -v.amount;
        }

        ledger.push({
          id: `led_acc_${v.id}`,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: 'سند صرف',
          referenceNo: v.voucherNumber,
          description: `${v.category}${v.partyName ? ` (${v.partyName})` : ''}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: v.fromAccount,
          toAccount: v.toAccount,
          channel: v.channel,
          channelLabel: v.channel === 'cash' ? 'نقدي (الخزينة)' : 'تحويل بنكي',
          inflow: 0,
          outflow: v.amount,
          pnlImpact,
          userId: v.userId,
          userName: v.userName,
        });
      } else {
        // Journal Voucher
        journalTotal += v.amount;
        journalCount += 1;

        const fromIsCash = v.fromAccount.includes('الصندوق') || v.fromAccount.includes('الخزينة');
        const toIsCash = v.toAccount.includes('الصندوق') || v.toAccount.includes('الخزينة');
        const fromIsBank = v.fromAccount.includes('البنك');
        const toIsBank = v.toAccount.includes('البنك');

        if (fromIsCash) journalCashDelta -= v.amount;
        if (toIsCash) journalCashDelta += v.amount;
        if (fromIsBank) journalBankDelta -= v.amount;
        if (toIsBank) journalBankDelta += v.amount;

        ledger.push({
          id: `led_acc_${v.id}`,
          createdAt: v.createdAt,
          branchId: v.branchId,
          sourceModule: 'accounting',
          sourceLabel: 'سند يومية',
          referenceNo: v.voucherNumber,
          description: `${v.category}${v.notes ? ` — ${v.notes}` : ''}`,
          fromAccount: v.fromAccount,
          toAccount: v.toAccount,
          channel: v.channel,
          channelLabel: 'قيد يومية / تحويل',
          inflow: toIsCash || toIsBank ? v.amount : 0,
          outflow: fromIsCash || fromIsBank ? v.amount : 0,
          pnlImpact: 0,
          userId: v.userId,
          userName: v.userName,
        });
      }
    });

  // Inventory current valuation for selected scope
  let inventoryCostValue = 0;
  for (const prod of products) {
    for (const v of prod.variants) {
      const qty =
        branchFilter === 'all'
          ? Object.values(v.stockByBranch).reduce((a, b) => a + b, 0)
          : v.stockByBranch[branchFilter] ?? 0;
      inventoryCostValue += qty * v.cost;
    }
  }

  // Supplier opening balances (only included when viewing all branches or overall)
  const supplierOpening =
    branchFilter === 'all' ? suppliers.reduce((sum, s) => sum + s.openingBalance, 0) : 0;

  const cashBalance = round(
    openingShiftCash + posCashIn + receiptCashIn - purchaseCashOut - shiftExpensesOut - paymentCashOut + journalCashDelta
  );
  const bankBalance = round(posBankIn + receiptBankIn - paymentBankOut + journalBankDelta);
  const totalLiquidity = round(cashBalance + bankBalance);
  const customerReceivables = round(Math.max(0, posCreditSales - customerVoucherReceipts));
  const supplierPayables = round(Math.max(0, supplierOpening + purchasesCreditNet - supplierPaymentsViaVouchers));

  const netSales = round(grossSales - salesReturns);
  const grossProfit = round(netSales - cogs);
  const netProfit = round(
    grossProfit +
      otherRevenueReceipts -
      shiftExpensesOut -
      paymentOperatingExpenses -
      warehouseWasteLoss +
      warehouseAdjustmentNet
  );

  const totalAssetsEstimate = round(totalLiquidity + customerReceivables + inventoryCostValue);
  const netEquityEstimate = round(totalAssetsEstimate - supplierPayables);

  ledger.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    cashBalance,
    bankBalance,
    totalLiquidity,
    customerReceivables,
    supplierPayables,
    inventoryCostValue: round(inventoryCostValue),
    grossSales: round(grossSales),
    salesDiscounts: round(salesDiscounts),
    salesReturns: round(salesReturns),
    netSales,
    salesTax: round(salesTax),
    cogs: round(cogs),
    grossProfit,
    posCashIn: round(posCashIn),
    posBankIn: round(posBankIn),
    posCreditSales: round(posCreditSales),
    purchaseCashOut: round(purchaseCashOut),
    shiftExpensesOut: round(shiftExpensesOut),
    receiptTotal: round(receiptTotal),
    receiptCashIn: round(receiptCashIn),
    receiptBankIn: round(receiptBankIn),
    otherRevenueReceipts: round(otherRevenueReceipts),
    paymentTotal: round(paymentTotal),
    paymentCashOut: round(paymentCashOut),
    paymentBankOut: round(paymentBankOut),
    paymentOperatingExpenses: round(paymentOperatingExpenses),
    supplierPaymentsViaVouchers: round(supplierPaymentsViaVouchers),
    ownerDrawings: round(ownerDrawings),
    journalTotal: round(journalTotal),
    journalCount,
    openingInventoryCost: round(openingInventoryCost),
    warehouseAdjustmentNet: round(warehouseAdjustmentNet),
    warehouseWasteLoss: round(warehouseWasteLoss),
    netProfit,
    totalAssetsEstimate,
    netEquityEstimate,
    ledger,
  };
}
