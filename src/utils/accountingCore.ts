import type {
  AccountingVoucherLine,
  AccountingVoucherType,
  Invoice,
  PurchaseInvoice,
  TenantSettings,
} from '../types/pos';

/**
 * Single source of truth for optional tax/VAT activation across POS, storefront, and accounting.
 * Defaults to (taxRate > 0) for backwards compatibility with tenants created before taxEnabled existed.
 */
export function isTaxEnabled(settings?: Pick<TenantSettings, 'taxEnabled' | 'taxRate'> | null): boolean {
  if (!settings) return false;
  if (typeof settings.taxEnabled === 'boolean') return settings.taxEnabled;
  return Number(settings.taxRate || 0) > 0;
}

/**
 * Returns the effective tax rate percentage (0 whenever tax is disabled in app settings).
 */
export function getEffectiveTaxRate(settings?: Pick<TenantSettings, 'taxEnabled' | 'taxRate'> | null): number {
  if (!isTaxEnabled(settings)) return 0;
  const raw = Number(settings?.taxRate || 0);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * Checks whether an ISO date or YYYY-MM-DD falls on or before the configured accounting period lock date.
 */
export function isDateInLockedPeriod(dateIso: string | undefined, lockDate: string | undefined): boolean {
  const cleanLock = String(lockDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanLock)) return false;
  const cleanDate = String(dateIso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return false;
  return cleanDate <= cleanLock;
}

/**
 * Collision-free sequential voucher number per voucher type & year-month (e.g. RCP-2612-0001).
 */
export function getNextSequentialVoucherNumber(
  type: AccountingVoucherType | 'reversal',
  existingVoucherNumbers: string[],
  dateStr?: string
): string {
  const prefix =
    type === 'receipt'
      ? 'RCP'
      : type === 'payment'
      ? 'PAY'
      : type === 'opening'
      ? 'OPN'
      : type === 'reversal'
      ? 'REV'
      : 'JRN';
  const d = dateStr && /^\d{4}-\d{2}/.test(dateStr) ? new Date(`${dateStr.slice(0, 10)}T12:00:00`) : new Date();
  const yy = String(Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear()).slice(-2);
  const mm = String((Number.isNaN(d.getTime()) ? new Date().getMonth() : d.getMonth()) + 1).padStart(2, '0');
  const period = `${yy}${mm}`;
  const pattern = new RegExp(`^${prefix}-${period}-(\\d+)$`);

  let maxSeq = 0;
  for (const num of existingVoucherNumbers) {
    const match = pattern.exec(String(num || '').trim());
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return `${prefix}-${period}-${String(maxSeq + 1).padStart(4, '0')}`;
}

export interface CompoundValidationResult {
  valid: boolean;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  error?: string;
}

/**
 * Validates multi-line compound journal entries ensuring strict double-entry balance.
 */
export function validateCompoundJournalLines(
  lines: AccountingVoucherLine[],
  decimals = 3
): CompoundValidationResult {
  const activeLines = (lines || []).filter(
    (l) => l && l.accountId && (Number(l.debit || 0) !== 0 || Number(l.credit || 0) !== 0)
  );
  if (activeLines.length < 2) {
    return {
      valid: false,
      totalDebit: 0,
      totalCredit: 0,
      difference: 0,
      error: 'يجب أن يحتوي القيد المركّب على سطرين ماليين على الأقل.',
    };
  }
  let totalDebit = 0;
  let totalCredit = 0;
  for (const line of activeLines) {
    const debit = Number(line.debit || 0);
    const credit = Number(line.credit || 0);
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0) {
      return {
        valid: false,
        totalDebit: 0,
        totalCredit: 0,
        difference: 0,
        error: 'المبالغ المدينة والدائنة يجب أن تكون أرقاماً موجبة.',
      };
    }
    if (debit > 0 && credit > 0) {
      return {
        valid: false,
        totalDebit: 0,
        totalCredit: 0,
        difference: 0,
        error: `لا يمكن إدخال مدين ودائن في نفس السطر (${line.accountName}).`,
      };
    }
    totalDebit += debit;
    totalCredit += credit;
  }
  const rDebit = Number(totalDebit.toFixed(decimals));
  const rCredit = Number(totalCredit.toFixed(decimals));
  const diff = Number((rDebit - rCredit).toFixed(decimals));
  if (rDebit <= 0) {
    return {
      valid: false,
      totalDebit: rDebit,
      totalCredit: rCredit,
      difference: diff,
      error: 'إجمالي القيد يجب أن يكون أكبر من الصفر.',
    };
  }
  if (Math.abs(diff) > 0.005) {
    return {
      valid: false,
      totalDebit: rDebit,
      totalCredit: rCredit,
      difference: diff,
      error: `القيد غير متزن — الفرق بين المدين والدائن: ${Math.abs(diff).toFixed(decimals)}.`,
    };
  }
  return { valid: true, totalDebit: rDebit, totalCredit: rCredit, difference: 0 };
}

export interface AgingItemInput {
  id: string;
  partyName: string;
  reference: string;
  dateIso: string;
  outstandingAmount: number;
}

export interface AgingPartyRow {
  partyName: string;
  days0to30: number;
  days31to60: number;
  days61to90: number;
  daysOver90: number;
  total: number;
  count: number;
}

export interface AgingSummary {
  rows: AgingPartyRow[];
  totals: {
    days0to30: number;
    days31to60: number;
    days61to90: number;
    daysOver90: number;
    total: number;
  };
}

/**
 * Computes AR/AP Aging Buckets (0-30, 31-60, 61-90, +90 days) as of the specified date.
 */
export function computeAgingBuckets(
  items: AgingItemInput[],
  asOfDateIso?: string,
  decimals = 3
): AgingSummary {
  const refTime = asOfDateIso
    ? new Date(`${asOfDateIso.slice(0, 10)}T23:59:59Z`).getTime()
    : Date.now();
  const round = (n: number) => Number(n.toFixed(decimals));
  const map = new Map<string, AgingPartyRow>();

  for (const item of items) {
    const amt = Number(item.outstandingAmount || 0);
    if (!Number.isFinite(amt) || amt <= 0.001) continue;
    const itemTime = new Date(item.dateIso).getTime();
    const days = Number.isFinite(itemTime) ? Math.max(0, Math.floor((refTime - itemTime) / 86_400_000)) : 0;
    const row = map.get(item.partyName) || {
      partyName: item.partyName,
      days0to30: 0,
      days31to60: 0,
      days61to90: 0,
      daysOver90: 0,
      total: 0,
      count: 0,
    };
    if (days <= 30) row.days0to30 += amt;
    else if (days <= 60) row.days31to60 += amt;
    else if (days <= 90) row.days61to90 += amt;
    else row.daysOver90 += amt;
    row.total += amt;
    row.count += 1;
    map.set(item.partyName, row);
  }

  const rows = Array.from(map.values())
    .map((r) => ({
      ...r,
      days0to30: round(r.days0to30),
      days31to60: round(r.days31to60),
      days61to90: round(r.days61to90),
      daysOver90: round(r.daysOver90),
      total: round(r.total),
    }))
    .sort((a, b) => b.total - a.total);

  const totals = rows.reduce(
    (acc, r) => ({
      days0to30: round(acc.days0to30 + r.days0to30),
      days31to60: round(acc.days31to60 + r.days31to60),
      days61to90: round(acc.days61to90 + r.days61to90),
      daysOver90: round(acc.daysOver90 + r.daysOver90),
      total: round(acc.total + r.total),
    }),
    { days0to30: 0, days31to60: 0, days61to90: 0, daysOver90: 0, total: 0 }
  );

  return { rows, totals };
}

export interface TaxReturnSummary {
  enabled: boolean;
  ratePercent: number;
  taxableSales: number;
  outputVat: number;
  salesReturnsVat: number;
  netOutputVat: number;
  taxablePurchases: number;
  inputVat: number;
  netVatPayable: number;
}

/**
 * Computes VAT Return summary (Output VAT collected vs Input VAT on purchases).
 */
export function computeTaxReturnSummary(params: {
  settings: Pick<TenantSettings, 'taxEnabled' | 'taxRate' | 'decimals'>;
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
}): TaxReturnSummary {
  const { settings, invoices, purchases } = params;
  const dec = settings.decimals ?? 3;
  const round = (n: number) => Number(n.toFixed(dec));
  const enabled = isTaxEnabled(settings);
  const ratePercent = getEffectiveTaxRate(settings);

  if (!enabled) {
    return {
      enabled: false,
      ratePercent: 0,
      taxableSales: 0,
      outputVat: 0,
      salesReturnsVat: 0,
      netOutputVat: 0,
      taxablePurchases: 0,
      inputVat: 0,
      netVatPayable: 0,
    };
  }

  let taxableSales = 0;
  let outputVat = 0;
  let salesReturnsVat = 0;
  for (const inv of invoices) {
    if (inv.status !== 'completed') continue;
    const invTax = Number(inv.tax || 0);
    const invBase = Math.max(0, Number(inv.subtotal || 0) - Number(inv.discount || 0));
    if (inv.type === 'return') {
      salesReturnsVat += invTax;
      taxableSales -= invBase;
    } else {
      outputVat += invTax;
      taxableSales += invBase;
    }
  }

  let taxablePurchases = 0;
  let inputVat = 0;
  for (const p of purchases) {
    const pTotal = Number(p.totalAmount || 0);
    if (ratePercent > 0 && pTotal > 0) {
      // Back-calculate VAT only when purchase carries taxable rate while tax is enabled
      const sign = p.type === 'purchase_return' ? -1 : 1;
      const base = (pTotal / (1 + ratePercent / 100)) * sign;
      taxablePurchases += base;
      inputVat += (pTotal * sign) - base;
    }
  }

  const netOutputVat = round(outputVat - salesReturnsVat);
  const rInputVat = round(inputVat);
  return {
    enabled: true,
    ratePercent,
    taxableSales: round(Math.max(0, taxableSales)),
    outputVat: round(outputVat),
    salesReturnsVat: round(salesReturnsVat),
    netOutputVat,
    taxablePurchases: round(Math.max(0, taxablePurchases)),
    inputVat: rInputVat,
    netVatPayable: round(netOutputVat - rInputVat),
  };
}

export interface CashFlowLineLike {
  accountCode: string;
  accountName: string;
  accountType?: string;
  debit: number;
  credit: number;
  description: string;
  module: string;
  date: string;
}

export interface CashFlowStatement {
  operatingInflow: number;
  operatingOutflow: number;
  netOperating: number;
  investingInflow: number;
  investingOutflow: number;
  netInvesting: number;
  financingInflow: number;
  financingOutflow: number;
  netFinancing: number;
  netChangeInCash: number;
}

/**
 * Classifies cash & bank movements into Operating, Investing, and Financing cash flows.
 */
export function computeCashFlowStatement(
  lines: CashFlowLineLike[],
  decimals = 3
): CashFlowStatement {
  const round = (n: number) => Number(n.toFixed(decimals));
  let operatingInflow = 0;
  let operatingOutflow = 0;
  let investingInflow = 0;
  let investingOutflow = 0;
  let financingInflow = 0;
  let financingOutflow = 0;

  for (const l of lines) {
    const isCashOrBank =
      l.accountCode.startsWith('1201') ||
      l.accountCode.startsWith('1202') ||
      l.accountCode.startsWith('1101') ||
      l.accountCode.startsWith('1102');
    if (!isCashOrBank) continue;
    const inflow = Number(l.debit || 0);
    const outflow = Number(l.credit || 0);
    const desc = `${l.description || ''} ${l.module || ''}`.toLowerCase();

    if (desc.includes('أصل') || desc.includes('معدات') || desc.includes('أثاث') || desc.includes('تجهيزات')) {
      investingInflow += inflow;
      investingOutflow += outflow;
    } else if (
      desc.includes('رأس المال') ||
      desc.includes('مسحوبات') ||
      desc.includes('قرض') ||
      desc.includes('شريك')
    ) {
      financingInflow += inflow;
      financingOutflow += outflow;
    } else {
      operatingInflow += inflow;
      operatingOutflow += outflow;
    }
  }

  const netOperating = round(operatingInflow - operatingOutflow);
  const netInvesting = round(investingInflow - investingOutflow);
  const netFinancing = round(financingInflow - financingOutflow);

  return {
    operatingInflow: round(operatingInflow),
    operatingOutflow: round(operatingOutflow),
    netOperating,
    investingInflow: round(investingInflow),
    investingOutflow: round(investingOutflow),
    netInvesting,
    financingInflow: round(financingInflow),
    financingOutflow: round(financingOutflow),
    netFinancing,
    netChangeInCash: round(netOperating + netInvesting + netFinancing),
  };
}

export interface BankReconciliationResult {
  bookBalance: number;
  statementBalance: number;
  reconciledNet: number;
  unreconciledDeposits: number;
  unreconciledWithdrawals: number;
  adjustedStatementBalance: number;
  difference: number;
  isReconciled: boolean;
}

/**
 * Computes Bank Reconciliation comparing GL bank balance against the external bank statement.
 */
export function computeBankReconciliation(
  bankLines: Array<{ id: string; debit: number; credit: number }>,
  statementBalance: number,
  reconciledIds: Set<string>,
  decimals = 3
): BankReconciliationResult {
  const round = (n: number) => Number(n.toFixed(decimals));
  let bookBalance = 0;
  let reconciledNet = 0;
  let unreconciledDeposits = 0;
  let unreconciledWithdrawals = 0;

  for (const line of bankLines) {
    const net = Number(line.debit || 0) - Number(line.credit || 0);
    bookBalance += net;
    if (reconciledIds.has(line.id)) {
      reconciledNet += net;
    } else if (net >= 0) {
      unreconciledDeposits += net;
    } else {
      unreconciledWithdrawals += Math.abs(net);
    }
  }

  const rBook = round(bookBalance);
  const rStmt = round(Number(statementBalance || 0));
  const adjustedStmt = round(rStmt + unreconciledDeposits - unreconciledWithdrawals);
  const diff = round(rBook - adjustedStmt);

  return {
    bookBalance: rBook,
    statementBalance: rStmt,
    reconciledNet: round(reconciledNet),
    unreconciledDeposits: round(unreconciledDeposits),
    unreconciledWithdrawals: round(unreconciledWithdrawals),
    adjustedStatementBalance: adjustedStmt,
    difference: diff,
    isReconciled: Math.abs(diff) <= 0.005,
  };
}

/**
 * Checks whether the current user is allowed to view/post to an account based on its security level.
 */
export function canUserAccessAccountSecurity(
  securityLevel: 'low' | 'medium' | 'high' | undefined,
  ctx: { role: string; isSuperAdmin: boolean; isBranchManager: boolean }
): boolean {
  if (!securityLevel || securityLevel === 'low') return true;
  if (ctx.isSuperAdmin || ctx.role === 'tenant_admin') return true;
  if (securityLevel === 'medium') {
    return ctx.isBranchManager || ctx.role === 'accountant';
  }
  return false;
}

/**
 * Suggests an independent code for aggregate (consolidated display-only) accounts,
 * completely separate from the main hierarchical account numbering (1..7).
 */
export function suggestNextAggregateCode(existingCodes: string[]): string {
  const pattern = /^AGG-(\d+)$/i;
  let maxNum = 0;
  for (const c of existingCodes) {
    const m = pattern.exec(String(c || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `AGG-${String(maxNum + 1).padStart(2, '0')}`;
}

