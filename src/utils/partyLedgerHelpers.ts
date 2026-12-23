import type { AccountingVoucher, Invoice, PaymentMethod, Shift } from '../types/pos';
import { classifyPaymentMethodType } from './accountingEngine';

/**
 * Returns the set of shift IDs that are officially closed.
 * Matches accountingEngine shift posting rules so open-shift invoices never affect party statements or balances.
 */
export function getClosedShiftIdSet(shifts: Pick<Shift, 'id' | 'status'>[]): Set<string> {
  const closed = new Set<string>();
  for (const s of shifts) {
    if (s.status === 'closed') closed.add(s.id);
  }
  return closed;
}

/**
 * Returns true when an invoice belongs to a closed shift.
 */
export function isInvoiceInClosedShift(
  inv: Pick<Invoice, 'shiftId'>,
  closedShiftIds: Set<string>
): boolean {
  return Boolean(inv.shiftId && closedShiftIds.has(inv.shiftId));
}

/**
 * Returns true when an invoice is posted to the general ledger & customer statement:
 * - Either belongs to a closed POS shift, OR
 * - Is a standalone installment invoice issued directly from the Installments module (no shiftId).
 */
export function isInvoicePostedToLedger(
  inv: Pick<Invoice, 'shiftId' | 'isInstallment'>,
  closedShiftIds: Set<string>
): boolean {
  if (inv.shiftId) return closedShiftIds.has(inv.shiftId);
  return Boolean(inv.isInstallment);
}

const isArAccountRef = (id?: string, label?: string, code?: string): boolean => {
  if (id === 'coa_110301') return true;
  if (code && code.startsWith('1203')) return true;
  const txt = (label || '').toLowerCase();
  return txt.includes('1203') || txt.includes('العملاء') || txt.includes('ذمم مدينة');
};

const isApAccountRef = (id?: string, label?: string, code?: string): boolean => {
  if (id === 'coa_210101') return true;
  if (code && code.startsWith('2201')) return true;
  const txt = (label || '').toLowerCase();
  return txt.includes('2201') || txt.includes('الموردين') || txt.includes('المورد') || txt.includes('ذمم دائنة');
};

/**
 * Returns the credit (receivable) portion of an invoice, matching accountingEngine shift posting rules exactly.
 */
export function computeInvoiceCreditAmount(
  inv: Pick<Invoice, 'invoiceCategory' | 'netTotal' | 'payments'>,
  paymentMethods: PaymentMethod[]
): number {
  if (inv.invoiceCategory === 'credit') return inv.netTotal;
  if (inv.invoiceCategory === 'cash_under_collection') return 0;
  return inv.payments
    .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'credit')
    .reduce((sum, p) => sum + p.amount, 0);
}

/**
 * Returns the cash portion of an invoice, respecting invoiceCategory overrides.
 */
export function computeInvoiceCashAmount(
  inv: Pick<Invoice, 'invoiceCategory' | 'payments'>,
  paymentMethods: PaymentMethod[]
): number {
  if (inv.invoiceCategory === 'credit' || inv.invoiceCategory === 'cash_under_collection') return 0;
  return inv.payments
    .filter((p) => classifyPaymentMethodType(p.paymentMethodId, p.methodName, paymentMethods) === 'cash')
    .reduce((sum, p) => sum + p.amount, 0);
}

/**
 * Signed impact on Customer Receivable balance (120301):
 *   positive (+) = increases amount owed BY customer (debit AR)
 *   negative (-) = decreases amount owed BY customer (credit AR)
 *
 * Matches accountingEngine double-entry rules: draft vouchers are ignored;
 * voided originals AND their reversal journal vouchers are BOTH included so they net to 0.000.
 */
export function computeVoucherCustomerArDelta(v: AccountingVoucher): number {
  if (v.status === 'draft') return 0;

  if (v.lines && v.lines.length >= 2) {
    return v.lines.reduce((sum, ln) => {
      if (!isArAccountRef(ln.accountId, ln.accountName, ln.accountCode)) return sum;
      return sum + Number(ln.debit || 0) - Number(ln.credit || 0);
    }, 0);
  }

  if (v.type === 'receipt') {
    if (v.partyType === 'customer' || isArAccountRef(v.fromAccountId, v.fromAccount)) {
      return -v.amount;
    }
    return 0;
  }
  if (v.type === 'payment') {
    if (v.partyType === 'customer' || isArAccountRef(v.toAccountId, v.toAccount)) {
      return v.amount;
    }
    return 0;
  }

  // Simple journal entry (including reversals of receipt/payment vouchers)
  const fromIsAr = isArAccountRef(v.fromAccountId, v.fromAccount);
  const toIsAr = isArAccountRef(v.toAccountId, v.toAccount);
  if (toIsAr && !fromIsAr) return v.amount;
  if (fromIsAr && !toIsAr) return -v.amount;
  return 0;
}

/**
 * Signed impact on Supplier Payable balance (220101):
 *   positive (+) = increases amount owed TO supplier (credit AP)
 *   negative (-) = decreases amount owed TO supplier (debit AP)
 *
 * Matches accountingEngine double-entry rules: draft vouchers are ignored;
 * voided originals AND their reversal journal vouchers are BOTH included so they net to 0.000.
 */
export function computeVoucherSupplierApDelta(v: AccountingVoucher): number {
  if (v.status === 'draft') return 0;

  if (v.lines && v.lines.length >= 2) {
    return v.lines.reduce((sum, ln) => {
      if (!isApAccountRef(ln.accountId, ln.accountName, ln.accountCode)) return sum;
      return sum + Number(ln.credit || 0) - Number(ln.debit || 0);
    }, 0);
  }

  if (v.type === 'payment') {
    if (v.partyType === 'supplier' || isApAccountRef(v.toAccountId, v.toAccount)) {
      return -v.amount;
    }
    return 0;
  }
  if (v.type === 'receipt') {
    if (v.partyType === 'supplier' || isApAccountRef(v.fromAccountId, v.fromAccount)) {
      return v.amount;
    }
    return 0;
  }

  // Simple journal entry (including reversals of payment/receipt vouchers)
  const fromIsAp = isApAccountRef(v.fromAccountId, v.fromAccount);
  const toIsAp = isApAccountRef(v.toAccountId, v.toAccount);
  if (toIsAp && !fromIsAp) return -v.amount;
  if (fromIsAp && !toIsAp) return v.amount;
  return 0;
}
