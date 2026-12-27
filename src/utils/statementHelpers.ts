/**
 * Helpers for professional Customer & Supplier Account Statements:
 * aging analysis buckets (FIFO settlement against open balance) and Arabic summary formatting.
 */

export interface AgingBuckets {
  bucket0to30: number;
  bucket31to60: number;
  bucket61to90: number;
  bucket90plus: number;
  totalAged: number;
}

/**
 * Computes FIFO aging breakdown for a party's current positive closing balance
 * using open debit entries (sales invoices for customers, purchase invoices for suppliers).
 */
export function computePartyAgingBuckets(
  entries: { dateStr: string; amount: number }[],
  closingBalance: number,
  decimals = 3
): AgingBuckets {
  const zero: AgingBuckets = {
    bucket0to30: 0,
    bucket31to60: 0,
    bucket61to90: 0,
    bucket90plus: 0,
    totalAged: 0,
  };
  const target = Math.max(0, Number(closingBalance || 0));
  if (target <= 0.0001) return zero;

  const round = (n: number) => Number(n.toFixed(decimals));
  const todayMs = Date.now();
  const sortedNewestFirst = [...entries]
    .filter((e) => Number(e.amount || 0) > 0 && e.dateStr)
    .sort((a, b) => (a.dateStr < b.dateStr ? 1 : -1));

  let remaining = target;
  let b0 = 0;
  let b31 = 0;
  let b61 = 0;
  let b90 = 0;

  for (const entry of sortedNewestFirst) {
    if (remaining <= 0.0001) break;
    const amt = Math.min(remaining, Number(entry.amount || 0));
    const parsedMs = new Date(`${entry.dateStr.slice(0, 10)}T00:00:00`).getTime();
    const days = Number.isFinite(parsedMs)
      ? Math.max(0, Math.floor((todayMs - parsedMs) / 86_400_000))
      : 0;

    if (days <= 30) b0 += amt;
    else if (days <= 60) b31 += amt;
    else if (days <= 90) b61 += amt;
    else b90 += amt;

    remaining -= amt;
  }

  // Any remaining balance older than recorded invoices (e.g. opening balance) goes into 90+
  if (remaining > 0.0001) {
    b90 += remaining;
  }

  return {
    bucket0to30: round(b0),
    bucket31to60: round(b31),
    bucket61to90: round(b61),
    bucket90plus: round(b90),
    totalAged: round(b0 + b31 + b61 + b90),
  };
}

export function formatStatementRef(prefix: 'CST' | 'SUP', partyId: string): string {
  const shortId = (partyId || '0000').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || '0001';
  const d = new Date();
  const y = String(d.getFullYear()).slice(-2);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${prefix}-STMT-${y}${m}${day}-${shortId}`;
}
