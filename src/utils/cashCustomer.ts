import type { Customer } from '../types/pos';

export const SYSTEM_CASH_CUSTOMER_ID = 'cust_cash_default';
export const SYSTEM_CASH_CUSTOMER_NAME = 'عميل نقدي';
export const SYSTEM_CASH_CUSTOMER_ACCOUNT = 'CASH-001';

/**
 * Checks whether a customer record is the protected system cash customer.
 */
export function isSystemCashCustomer(
  customer?: Partial<Pick<Customer, 'id' | 'name' | 'isSystemCash'>> | null
): boolean {
  if (!customer) return false;
  if (customer.isSystemCash === true) return true;
  if (customer.id === SYSTEM_CASH_CUSTOMER_ID) return true;
  return false;
}

/**
 * Creates a canonical fixed system cash customer record for a tenant.
 */
export function buildSystemCashCustomer(
  tenantId: string,
  createdAt = '2025-01-01T00:00:00.000Z'
): Customer {
  return {
    id: SYSTEM_CASH_CUSTOMER_ID,
    tenantId,
    name: SYSTEM_CASH_CUSTOMER_NAME,
    phone: '00000000',
    accountNumber: SYSTEM_CASH_CUSTOMER_ACCOUNT,
    loyaltyPoints: 0,
    totalSpent: 0,
    openingBalance: 0,
    openingBalanceMode: 'fixed',
    isSystemCash: true,
    createdAt,
  };
}

/**
 * Guarantees that the tenant's customers list contains the protected fixed cash customer.
 * Reuses an existing record named "عميل نقدي" if one exists, otherwise prepends a new record.
 */
export function ensureSystemCashCustomer(
  customers: Customer[] | undefined,
  tenantId: string
): { customers: Customer[]; cashCustomer: Customer; changed: boolean } {
  const list = Array.isArray(customers) ? [...customers] : [];
  const existingIdx = list.findIndex(
    (c) =>
      c.isSystemCash === true ||
      c.id === SYSTEM_CASH_CUSTOMER_ID ||
      (c.name || '').trim() === SYSTEM_CASH_CUSTOMER_NAME
  );

  if (existingIdx >= 0) {
    const existing = list[existingIdx];
    const needsFlag = existing.isSystemCash !== true;
    const cashCustomer: Customer = needsFlag
      ? { ...existing, isSystemCash: true }
      : existing;
    if (needsFlag) {
      list[existingIdx] = cashCustomer;
    }
    return { customers: list, cashCustomer, changed: needsFlag };
  }

  const cashCustomer = buildSystemCashCustomer(tenantId);
  return {
    customers: [cashCustomer, ...list],
    cashCustomer,
    changed: true,
  };
}
