import type {
  InstallmentItem,
  InstallmentPaymentRecord,
  InstallmentPlan,
  InvoiceItem,
  Product,
  SalesRep,
} from '../types/pos';

export interface BuildScheduleInput {
  totalAmount: number;
  downPayment: number;
  count: number;
  installmentAmount: number;
  firstDueDate: string; // YYYY-MM-DD
  decimals?: 2 | 3;
}

export interface BuildScheduleResult {
  valid: boolean;
  error?: string;
  financedAmount: number;
  baseInstallmentAmount: number;
  lastInstallmentAmount: number;
  differenceOnLast: number; // last - base (negative = deficit, positive = excess)
  installments: InstallmentItem[];
}

export function roundMoney(val: number, decimals: 2 | 3 = 3): number {
  const factor = Math.pow(10, decimals);
  const safe = Number.isFinite(val) ? val : 0;
  return Math.round((safe + Number.EPSILON) * factor) / factor;
}

export function getTodayIsoDate(refDate?: Date): string {
  const d = refDate || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getCurrentYearMonth(refDate?: Date): string {
  return getTodayIsoDate(refDate).slice(0, 7);
}

/**
 * Adds `monthsToAdd` months to a YYYY-MM-DD date string while preserving
 * the original day-of-month clamped to the target month's last valid day.
 * Example: 2026-01-31 + 1 month => 2026-02-28; + 2 months => 2026-03-31.
 */
export function addMonthsIsoDate(baseIsoDate: string, monthsToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIsoDate.trim());
  if (!match) return baseIsoDate;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  const totalMonths = monthIndex + monthsToAdd;
  const targetYear = year + Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const targetDay = Math.min(day, lastDayOfTargetMonth);

  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

/**
 * Builds the installment schedule for an invoice.
 * Exact business rule:
 * - First (N - 1) installments equal `installmentAmount`.
 * - Last installment (N) absorbs ANY deficit or excess so that
 *   sum(installments) === (totalAmount - downPayment) exactly.
 *
 * Example (deficit): 1350 - 200 = 1150, 12 x 100 => 11 x 100 + 50
 * Example (excess):  1350 - 100 = 1250, 12 x 100 => 11 x 100 + 150
 */
export function buildInstallmentSchedule(input: BuildScheduleInput): BuildScheduleResult {
  const decimals = input.decimals ?? 3;
  const totalAmount = roundMoney(Number(input.totalAmount), decimals);
  const downPayment = roundMoney(Number(input.downPayment || 0), decimals);
  const count = Math.floor(Number(input.count));
  const rawBase = roundMoney(Number(input.installmentAmount), decimals);
  const firstDueDate = (input.firstDueDate || '').trim();

  const fail = (error: string): BuildScheduleResult => ({
    valid: false,
    error,
    financedAmount: 0,
    baseInstallmentAmount: 0,
    lastInstallmentAmount: 0,
    differenceOnLast: 0,
    installments: [],
  });

  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    return fail('إجمالي الفاتورة يجب أن يكون أكبر من الصفر.');
  }
  if (!Number.isFinite(downPayment) || downPayment < 0) {
    return fail('قيمة المقدم يجب أن تكون صفراً أو أكبر.');
  }
  if (downPayment >= totalAmount - 0.0001) {
    return fail('قيمة المقدم يجب أن تكون أقل من إجمالي الفاتورة.');
  }
  if (!Number.isFinite(count) || count < 1 || count > 120) {
    return fail('عدد الأقساط يجب أن يكون بين 1 و 120 قسطاً.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate)) {
    return fail('يرجى إدخال تاريخ أول قسط بصيغة صحيحة.');
  }

  const financedAmount = roundMoney(totalAmount - downPayment, decimals);

  if (count === 1) {
    const item: InstallmentItem = {
      number: 1,
      dueDate: firstDueDate,
      amount: financedAmount,
      paidAmount: 0,
      status: 'unpaid',
      payments: [],
      isLastAdjusted: rawBase > 0 && Math.abs(financedAmount - rawBase) > 0.0001,
    };
    return {
      valid: true,
      financedAmount,
      baseInstallmentAmount: financedAmount,
      lastInstallmentAmount: financedAmount,
      differenceOnLast: 0,
      installments: [item],
    };
  }

  if (!Number.isFinite(rawBase) || rawBase <= 0) {
    return fail('يرجى إدخال قيمة القسط الشهري أكبر من الصفر.');
  }

  const firstNMinus1Sum = roundMoney(rawBase * (count - 1), decimals);
  const lastInstallmentAmount = roundMoney(financedAmount - firstNMinus1Sum, decimals);

  if (lastInstallmentAmount <= 0.0001) {
    return fail(
      `مجموع الأقساط الأولى (${count - 1} × ${rawBase}) يساوي أو يتجاوز المبلغ المتبقي (${financedAmount}). يرجى تقليل قيمة القسط أو عدد الأقساط.`
    );
  }

  const differenceOnLast = roundMoney(lastInstallmentAmount - rawBase, decimals);
  const installments: InstallmentItem[] = [];

  for (let i = 0; i < count; i++) {
    const isLast = i === count - 1;
    const amount = isLast ? lastInstallmentAmount : rawBase;
    installments.push({
      number: i + 1,
      dueDate: addMonthsIsoDate(firstDueDate, i),
      amount,
      paidAmount: 0,
      status: 'unpaid',
      isLastAdjusted: isLast && Math.abs(differenceOnLast) > 0.0001,
      payments: [],
    });
  }

  return {
    valid: true,
    financedAmount,
    baseInstallmentAmount: rawBase,
    lastInstallmentAmount,
    differenceOnLast,
    installments,
  };
}

export function recalcInstallmentPlanTotals(
  plan: InstallmentPlan,
  decimals: 2 | 3 = 3
): InstallmentPlan {
  const totalPaidInstallments = roundMoney(
    plan.installments.reduce((sum, it) => sum + Number(it.paidAmount || 0), 0),
    decimals
  );
  const remainingBalance = Math.max(
    0,
    roundMoney(plan.financedAmount - totalPaidInstallments, decimals)
  );
  const allPaid =
    plan.installments.length > 0 &&
    plan.installments.every((it) => it.paidAmount >= it.amount - 0.0009);

  return {
    ...plan,
    totalPaidInstallments,
    remainingBalance,
    status:
      plan.status === 'cancelled'
        ? 'cancelled'
        : allPaid
        ? 'completed'
        : 'active',
  };
}

export interface ApplyPaymentResult {
  ok: boolean;
  error?: string;
  plan?: InstallmentPlan;
  updatedItem?: InstallmentItem;
  paymentRecord?: InstallmentPaymentRecord;
}

export function applyInstallmentPayment(
  plan: InstallmentPlan,
  installmentNumber: number,
  amount: number,
  meta: {
    channel: 'cash' | 'bank';
    voucherId?: string;
    voucherNumber?: string;
    salesRepId?: string;
    salesRepName?: string;
    notes?: string;
    collectedByUserId?: string;
    collectedByUserName?: string;
    paidAt?: string;
    decimals?: 2 | 3;
  }
): ApplyPaymentResult {
  const decimals = meta.decimals ?? 3;
  if (plan.status === 'cancelled') {
    return { ok: false, error: 'خطة التقسيط ملغاة ولا يمكن تحصيلها.' };
  }
  const target = plan.installments.find((it) => it.number === installmentNumber);
  if (!target) {
    return { ok: false, error: `القسط رقم ${installmentNumber} غير موجود في الخطة.` };
  }
  const remainingForItem = roundMoney(target.amount - target.paidAmount, decimals);
  if (remainingForItem <= 0.0009) {
    return { ok: false, error: `القسط رقم ${installmentNumber} مدفوع بالكامل بالفعل.` };
  }
  const payAmount = roundMoney(Number(amount), decimals);
  if (!Number.isFinite(payAmount) || payAmount <= 0) {
    return { ok: false, error: 'يرجى إدخال مبلغ تحصيل صحيح أكبر من الصفر.' };
  }
  if (payAmount > remainingForItem + 0.001) {
    return {
      ok: false,
      error: `المبلغ المدخل يتجاوز المتبقي من القسط (${remainingForItem}).`,
    };
  }

  const paidAt = meta.paidAt || new Date().toISOString();
  const paymentRecord: InstallmentPaymentRecord = {
    id: `instpay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    installmentNumber,
    amount: payAmount,
    channel: meta.channel,
    voucherId: meta.voucherId,
    voucherNumber: meta.voucherNumber,
    salesRepId: meta.salesRepId ?? plan.salesRepId,
    salesRepName: meta.salesRepName ?? plan.salesRepName,
    notes: meta.notes?.trim() || undefined,
    collectedByUserId: meta.collectedByUserId,
    collectedByUserName: meta.collectedByUserName,
    paidAt,
  };

  const nextPaid = roundMoney(Math.min(target.amount, target.paidAmount + payAmount), decimals);
  const nextStatus: InstallmentItem['status'] =
    nextPaid >= target.amount - 0.0009 ? 'paid' : nextPaid > 0 ? 'partial' : 'unpaid';

  const updatedItem: InstallmentItem = {
    ...target,
    paidAmount: nextPaid,
    status: nextStatus,
    paidAt: nextStatus === 'paid' ? paidAt : target.paidAt,
    payments: [...target.payments, paymentRecord],
  };

  const updatedPlan = recalcInstallmentPlanTotals(
    {
      ...plan,
      installments: plan.installments.map((it) =>
        it.number === installmentNumber ? updatedItem : it
      ),
      updatedAt: paidAt,
    },
    decimals
  );

  return {
    ok: true,
    plan: updatedPlan,
    updatedItem,
    paymentRecord,
  };
}

export function isInstallmentFullyPaid(item: InstallmentItem): boolean {
  return item.status === 'paid' || item.paidAmount >= item.amount - 0.0009;
}

export function hasInstallmentPayments(item: InstallmentItem): boolean {
  return (
    Number(item.paidAmount || 0) > 0.0009 ||
    (Array.isArray(item.payments) && item.payments.length > 0)
  );
}

/**
 * Returns the canonical voucher number tied to an installment.
 * When an installment is paid partially across multiple payments, all
 * subsequent payments reuse the first recorded voucher number until fully paid.
 */
export function getInstallmentVoucherNumber(item: InstallmentItem): string | undefined {
  if (!Array.isArray(item.payments) || item.payments.length === 0) return undefined;
  const firstWithNumber = item.payments.find((p) => p.voucherNumber && p.voucherNumber.trim());
  return firstWithNumber?.voucherNumber?.trim() || undefined;
}

export interface RebuildRemainingScheduleInput {
  plan: InstallmentPlan;
  remainingCount: number;
  baseInstallmentAmount: number;
  firstRemainingDueDate: string;
  targetFinancedAmount?: number;
  decimals?: 2 | 3;
}

export interface ScheduleEditResult {
  ok: boolean;
  error?: string;
  installments?: InstallmentItem[];
  baseInstallmentAmount?: number;
  lastInstallmentAmount?: number;
  differenceOnLast?: number;
}

/**
 * Rebuilds ONLY the unpaid portion of an installment plan while strictly preserving
 * all installments that already have payments (fully paid OR partially paid).
 * The last regenerated installment absorbs any deficit or excess so that
 * sum(all installments) === targetFinancedAmount exactly.
 */
export function rebuildRemainingSchedule(
  input: RebuildRemainingScheduleInput
): ScheduleEditResult {
  const decimals = input.decimals ?? 3;
  const { plan } = input;
  if (plan.status === 'cancelled') {
    return { ok: false, error: 'خطة التقسيط ملغاة ولا يمكن تعديلها.' };
  }

  const targetFinanced = roundMoney(
    input.targetFinancedAmount ?? plan.financedAmount,
    decimals
  );
  const sorted = [...plan.installments].sort((a, b) => a.number - b.number);
  const protectedRows = sorted.filter((it) => hasInstallmentPayments(it));
  const protectedTotal = roundMoney(
    protectedRows.reduce((s, it) => s + Number(it.amount || 0), 0),
    decimals
  );
  const remainingPool = roundMoney(targetFinanced - protectedTotal, decimals);
  const count = Math.floor(Number(input.remainingCount));

  if (remainingPool < -0.001) {
    return {
      ok: false,
      error: `مجموع الأقساط المدفوعة/الجزئية (${protectedTotal}) يتجاوز المبلغ المقسّط (${targetFinanced}).`,
    };
  }

  if (count === 0) {
    if (remainingPool > 0.001) {
      return {
        ok: false,
        error: `لا يمكن جعل عدد الأقساط المتبقية صفراً بينما يوجد رصيد غير موزع (${remainingPool}).`,
      };
    }
    const renumbered = protectedRows.map((it, idx) => ({ ...it, number: idx + 1 }));
    return {
      ok: true,
      installments: renumbered,
      baseInstallmentAmount: renumbered[0]?.amount ?? 0,
      lastInstallmentAmount: renumbered[renumbered.length - 1]?.amount ?? 0,
      differenceOnLast: 0,
    };
  }

  if (remainingPool <= 0.0009) {
    return {
      ok: false,
      error: 'لا يوجد مبلغ متبقٍ غير مدفوع لإنشاء أقساط جديدة عليه.',
    };
  }

  const built = buildInstallmentSchedule({
    totalAmount: remainingPool,
    downPayment: 0,
    count,
    installmentAmount: input.baseInstallmentAmount,
    firstDueDate: input.firstRemainingDueDate,
    decimals,
  });
  if (!built.valid) {
    return { ok: false, error: built.error || 'بيانات الأقساط المتبقية غير صالحة.' };
  }

  const combined: InstallmentItem[] = [
    ...protectedRows.map((it, idx) => ({ ...it, number: idx + 1 })),
    ...built.installments.map((it, idx) => ({
      ...it,
      number: protectedRows.length + idx + 1,
    })),
  ];

  return {
    ok: true,
    installments: combined,
    baseInstallmentAmount: built.baseInstallmentAmount,
    lastInstallmentAmount: built.lastInstallmentAmount,
    differenceOnLast: built.differenceOnLast,
  };
}

export interface ApplyManualScheduleEditResult {
  ok: boolean;
  error?: string;
  plan?: InstallmentPlan;
}

/**
 * Validates and applies a manually edited installment schedule to a plan.
 * Strictly guarantees:
 * - Already paid installments CANNOT be modified, deleted, or reduced.
 * - Partially paid installments CANNOT be deleted or reduced below their paidAmount.
 * - Sum of all installment amounts MUST equal targetFinancedAmount strictly.
 */
export function applyManualScheduleEdit(
  plan: InstallmentPlan,
  editedInstallments: InstallmentItem[],
  opts?: {
    targetTotalAmount?: number;
    targetDownPayment?: number;
    targetFinancedAmount?: number;
    salesRepId?: string;
    salesRepName?: string;
    salesRepPhone?: string;
    notes?: string;
    decimals?: 2 | 3;
    updatedAt?: string;
  }
): ApplyManualScheduleEditResult {
  const decimals = opts?.decimals ?? 3;
  if (plan.status === 'cancelled') {
    return { ok: false, error: 'خطة التقسيط ملغاة ولا يمكن تعديلها.' };
  }

  const nextTotal = roundMoney(opts?.targetTotalAmount ?? plan.totalAmount, decimals);
  const nextDown = roundMoney(opts?.targetDownPayment ?? plan.downPayment, decimals);
  const nextFinanced = roundMoney(
    opts?.targetFinancedAmount ?? (nextTotal - nextDown),
    decimals
  );

  if (nextFinanced < -0.001) {
    return { ok: false, error: 'قيمة المقدم لا يمكن أن تتجاوز إجمالي الفاتورة.' };
  }
  if (!Array.isArray(editedInstallments) || editedInstallments.length === 0) {
    return { ok: false, error: 'يجب أن يحتوي الجدول على قسط واحد على الأقل.' };
  }
  if (editedInstallments.length > 120) {
    return { ok: false, error: 'الحد الأقصى لعدد الأقساط هو 120 قسطاً.' };
  }

  // Enforce strict immutability of already-paid installments & floor on partial installments
  const origWithPayments = plan.installments.filter((it) => hasInstallmentPayments(it));
  const getPayKey = (it: InstallmentItem): string =>
    it.payments && it.payments.length > 0 && it.payments[0]?.id
      ? `pid:${it.payments[0].id}`
      : `num:${it.number}`;

  const editedByKey = new Map<string, InstallmentItem>();
  for (const row of editedInstallments) {
    if (hasInstallmentPayments(row)) {
      editedByKey.set(getPayKey(row), row);
    }
  }

  for (const orig of origWithPayments) {
    const match = editedByKey.get(getPayKey(orig));
    if (!match) {
      return {
        ok: false,
        error: `لا يمكن حذف القسط رقم ${orig.number} لأن عليه دفعات مسجلة بالفعل.`,
      };
    }
    const origPaid = roundMoney(orig.paidAmount, decimals);
    const matchAmount = roundMoney(Number(match.amount), decimals);
    if (isInstallmentFullyPaid(orig)) {
      if (Math.abs(matchAmount - roundMoney(orig.amount, decimals)) > 0.001) {
        return {
          ok: false,
          error: `لا يمكن تعديل مبلغ القسط المدفوع بالكامل رقم ${orig.number}.`,
        };
      }
      if (match.dueDate !== orig.dueDate) {
        return {
          ok: false,
          error: `لا يمكن تعديل تاريخ القسط المدفوع بالكامل رقم ${orig.number}.`,
        };
      }
    } else if (matchAmount < origPaid - 0.0009) {
      return {
        ok: false,
        error: `لا يمكن تقليص مبلغ القسط رقم ${orig.number} لأقل من المدفوع بالفعل (${origPaid}).`,
      };
    }
  }

  // Validate every row
  let sumAmounts = 0;
  for (let i = 0; i < editedInstallments.length; i++) {
    const row = editedInstallments[i];
    const amt = roundMoney(Number(row.amount), decimals);
    if (!Number.isFinite(amt) || amt <= 0) {
      return { ok: false, error: `قيمة القسط رقم ${i + 1} يجب أن تكون أكبر من صفر.` };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test((row.dueDate || '').trim())) {
      return { ok: false, error: `تاريخ استحقاق القسط رقم ${i + 1} غير صالح.` };
    }
    sumAmounts = roundMoney(sumAmounts + amt, decimals);
  }

  const diff = roundMoney(sumAmounts - nextFinanced, decimals);
  if (Math.abs(diff) > 0.001) {
    return {
      ok: false,
      error:
        diff > 0
          ? `مجموع الأقساط (${sumAmounts}) يزيد عن المبلغ المقسّط (${nextFinanced}) بمقدار ${diff}.`
          : `مجموع الأقساط (${sumAmounts}) يقل عن المبلغ المقسّط (${nextFinanced}) بمقدار ${Math.abs(diff)}.`,
    };
  }

  const origByKey = new Map(origWithPayments.map((it) => [getPayKey(it), it]));
  const normalized: InstallmentItem[] = editedInstallments.map((row, idx) => {
    const orig = hasInstallmentPayments(row) ? origByKey.get(getPayKey(row)) : undefined;
    const paidAmount = orig ? roundMoney(orig.paidAmount, decimals) : 0;
    const amount = roundMoney(Number(row.amount), decimals);
    const status: InstallmentItem['status'] =
      paidAmount >= amount - 0.0009
        ? 'paid'
        : paidAmount > 0.0009
        ? 'partial'
        : 'unpaid';
    return {
      number: idx + 1,
      dueDate: row.dueDate.trim(),
      amount,
      paidAmount,
      status,
      paidAt: orig?.paidAt,
      payments: orig ? orig.payments : [],
      isLastAdjusted: false,
    };
  });

  // Determine base & last installment figures
  const unpaidRows = normalized.filter((it) => it.status !== 'paid');
  const baseAmt =
    unpaidRows.length > 0 ? unpaidRows[0].amount : normalized[0].amount;
  const lastRow = normalized[normalized.length - 1];
  if (normalized.length > 1 && Math.abs(lastRow.amount - baseAmt) > 0.001) {
    lastRow.isLastAdjusted = true;
  }

  const updatedPlan = recalcInstallmentPlanTotals(
    {
      ...plan,
      totalAmount: nextTotal,
      downPayment: nextDown,
      financedAmount: nextFinanced,
      installmentCount: normalized.length,
      baseInstallmentAmount: baseAmt,
      lastInstallmentAmount: lastRow.amount,
      firstDueDate: normalized[0].dueDate,
      installments: normalized,
      salesRepId: opts?.salesRepId !== undefined ? opts.salesRepId : plan.salesRepId,
      salesRepName: opts?.salesRepName !== undefined ? opts.salesRepName : plan.salesRepName,
      salesRepPhone: opts?.salesRepPhone !== undefined ? opts.salesRepPhone : plan.salesRepPhone,
      notes: opts?.notes !== undefined ? opts.notes : plan.notes,
      updatedAt: opts?.updatedAt || new Date().toISOString(),
    },
    decimals
  );

  return { ok: true, plan: updatedPlan };
}

export type InstallmentComputedStatus =
  | 'paid'
  | 'overdue'
  | 'due_today'
  | 'partial'
  | 'upcoming';

export function getInstallmentComputedStatus(
  item: InstallmentItem,
  todayIso: string = getTodayIsoDate()
): { status: InstallmentComputedStatus; daysOverdue: number; remaining: number } {
  const remaining = Math.max(0, roundMoney(item.amount - item.paidAmount, 3));
  if (item.status === 'paid' || remaining <= 0.0009) {
    return { status: 'paid', daysOverdue: 0, remaining: 0 };
  }
  const dueMs = Date.parse(`${item.dueDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const diffDays =
    Number.isFinite(dueMs) && Number.isFinite(todayMs)
      ? Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24))
      : 0;

  if (diffDays > 0) {
    return { status: 'overdue', daysOverdue: diffDays, remaining };
  }
  if (diffDays === 0) {
    return { status: 'due_today', daysOverdue: 0, remaining };
  }
  if (item.paidAmount > 0.0009) {
    return { status: 'partial', daysOverdue: 0, remaining };
  }
  return { status: 'upcoming', daysOverdue: 0, remaining };
}

export function getNextUnpaidInstallment(
  plan: InstallmentPlan,
  afterNumber?: number
): InstallmentItem | null {
  const sorted = [...plan.installments].sort((a, b) => a.number - b.number);
  for (const it of sorted) {
    if (afterNumber !== undefined && it.number <= afterNumber) continue;
    if (it.paidAmount < it.amount - 0.0009) {
      return it;
    }
  }
  return null;
}

/**
 * Returns remaining balance of the plan after the specified installment number
 * is paid (useful when printing receipts "قسط 1 من 12", "قسط 2 من 12", ...).
 */
export function getRemainingAfterInstallment(
  plan: InstallmentPlan,
  installmentNumber: number,
  decimals: 2 | 3 = 3
): number {
  const sumThrough = plan.installments
    .filter((it) => it.number <= installmentNumber)
    .reduce((sum, it) => sum + Number(it.amount || 0), 0);
  return Math.max(0, roundMoney(plan.financedAmount - sumThrough, decimals));
}

export function getInstallmentSequenceLabel(
  installmentNumber: number,
  totalCount: number
): string {
  return `قسط ${installmentNumber} من ${totalCount}`;
}

export interface InstallmentReportRow {
  planId: string;
  planNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  customerAccountNumber?: string;
  salesRepId?: string;
  salesRepName?: string;
  branchId: string;
  installmentNumber: number;
  totalCount: number;
  sequenceLabel: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  remaining: number;
  computedStatus: InstallmentComputedStatus;
  daysOverdue: number;
  paidAt?: string;
  isLastAdjusted?: boolean;
  voucherNumber?: string;
}

export function computeItemsFixedCommission(
  items: InvoiceItem[],
  products?: Product[],
  decimals: 2 | 3 = 3
): number {
  const variantCommMap = new Map<string, number>();
  if (products) {
    for (const p of products) {
      for (const v of p.variants) {
        variantCommMap.set(`${p.id}::${v.id}`, Math.max(0, Number(v.salesRepCommission) || 0));
      }
    }
  }
  let total = 0;
  for (const item of items) {
    const unitComm =
      item.salesRepCommission !== undefined
        ? Math.max(0, Number(item.salesRepCommission) || 0)
        : variantCommMap.get(`${item.productId}::${item.variantId}`) ?? 0;
    total += unitComm * Math.max(0, Number(item.qty) || 0);
  }
  return roundMoney(total, decimals);
}

export interface RepInstallmentSummary {
  repKey: string;
  repId?: string;
  repName: string;
  plansCount: number;
  totalFinanced: number;
  totalDownPayments: number;
  totalInstallmentsCount: number;
  paidInstallmentsCount: number;
  overdueInstallmentsCount: number;
  dueThisMonthCount: number;
  collectedAmount: number;
  remainingAmount: number;
  overdueAmount: number;
  collectionRate: number; // 0..100
  fixedProductCommission: number;
  collectionCommissionRate: number;
  collectionCommissionEarned: number;
  periodCollectedAmount: number;
  periodCollectionCommission: number;
  totalCommissionEarned: number;
}

export interface RepCollectionRow {
  paymentId: string;
  planId: string;
  planNumber: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  salesRepId?: string;
  salesRepName: string;
  installmentNumber: number;
  totalCount: number;
  sequenceLabel: string;
  amount: number;
  commissionRate: number;
  commissionAmount: number;
  channel: 'cash' | 'bank';
  voucherNumber?: string;
  paidAt: string;
  notes?: string;
}

export function buildInstallmentReports(
  plans: InstallmentPlan[],
  opts?: {
    todayIso?: string;
    month?: string; // YYYY-MM
    dateFrom?: string; // YYYY-MM-DD
    dateTo?: string; // YYYY-MM-DD
    decimals?: 2 | 3;
    salesReps?: SalesRep[];
  }
) {
  const decimals = opts?.decimals ?? 3;
  const todayIso = opts?.todayIso || getTodayIsoDate();
  const targetMonth = opts?.month || todayIso.slice(0, 7);
  const dateFrom = opts?.dateFrom || '';
  const dateTo = opts?.dateTo || '';

  const activePlans = plans.filter((p) => p.status !== 'cancelled');

  const allRows: InstallmentReportRow[] = [];
  const overdueItems: InstallmentReportRow[] = [];
  const paidItems: InstallmentReportRow[] = [];
  const dueMonthItems: InstallmentReportRow[] = [];
  const repOverdueItems: InstallmentReportRow[] = [];
  const repCollections: RepCollectionRow[] = [];

  const repMap = new Map<string, RepInstallmentSummary>();

  const repById = new Map((opts?.salesReps || []).map((r) => [r.id, r]));
  const getRepCollectionRate = (repId?: string, snapshotRate?: number): number => {
    if (repId) {
      const liveRep = repById.get(repId);
      if (liveRep && liveRep.installmentCollectionCommissionRate !== undefined) {
        return Math.max(0, Number(liveRep.installmentCollectionCommissionRate) || 0);
      }
    }
    return Math.max(0, Number(snapshotRate) || 0);
  };

  const ensureRep = (repId?: string, repName?: string, snapshotRate?: number): RepInstallmentSummary => {
    const repKey = repId || '__unassigned__';
    const liveRep = repId ? repById.get(repId) : undefined;
    const label = liveRep?.name || repName || 'بدون مندوب محدد';
    let entry = repMap.get(repKey);
    if (!entry) {
      entry = {
        repKey,
        repId,
        repName: label,
        plansCount: 0,
        totalFinanced: 0,
        totalDownPayments: 0,
        totalInstallmentsCount: 0,
        paidInstallmentsCount: 0,
        overdueInstallmentsCount: 0,
        dueThisMonthCount: 0,
        collectedAmount: 0,
        remainingAmount: 0,
        overdueAmount: 0,
        collectionRate: 0,
        fixedProductCommission: 0,
        collectionCommissionRate: getRepCollectionRate(repId, snapshotRate),
        collectionCommissionEarned: 0,
        periodCollectedAmount: 0,
        periodCollectionCommission: 0,
        totalCommissionEarned: 0,
      };
      repMap.set(repKey, entry);
    } else if (entry.collectionCommissionRate === 0 && snapshotRate && snapshotRate > 0 && !liveRep) {
      entry.collectionCommissionRate = Math.max(0, Number(snapshotRate) || 0);
    }
    return entry;
  };

  for (const plan of activePlans) {
    const repEntry = ensureRep(
      plan.salesRepId,
      plan.salesRepName,
      plan.collectionCommissionRateSnapshot
    );
    repEntry.plansCount += 1;
    repEntry.totalFinanced = roundMoney(repEntry.totalFinanced + plan.financedAmount, decimals);
    repEntry.totalDownPayments = roundMoney(
      repEntry.totalDownPayments + plan.downPayment,
      decimals
    );
    repEntry.fixedProductCommission = roundMoney(
      repEntry.fixedProductCommission + Math.max(0, Number(plan.productFixedCommissionTotal) || 0),
      decimals
    );

    for (const item of plan.installments) {
      const statusInfo = getInstallmentComputedStatus(item, todayIso);
      const row: InstallmentReportRow = {
        planId: plan.id,
        planNumber: plan.planNumber,
        invoiceId: plan.invoiceId,
        invoiceNumber: plan.invoiceNumber,
        customerId: plan.customerId,
        customerName: plan.customerName,
        customerPhone: plan.customerPhone,
        customerAccountNumber: plan.customerAccountNumber,
        salesRepId: plan.salesRepId,
        salesRepName: plan.salesRepName || 'بدون مندوب محدد',
        branchId: plan.branchId,
        installmentNumber: item.number,
        totalCount: plan.installmentCount,
        sequenceLabel: getInstallmentSequenceLabel(item.number, plan.installmentCount),
        dueDate: item.dueDate,
        amount: item.amount,
        paidAmount: item.paidAmount,
        remaining: statusInfo.remaining,
        computedStatus: statusInfo.status,
        daysOverdue: statusInfo.daysOverdue,
        paidAt: item.paidAt,
        isLastAdjusted: item.isLastAdjusted,
        voucherNumber: getInstallmentVoucherNumber(item),
      };
      allRows.push(row);

      repEntry.totalInstallmentsCount += 1;
      repEntry.collectedAmount = roundMoney(repEntry.collectedAmount + item.paidAmount, decimals);
      repEntry.remainingAmount = roundMoney(
        repEntry.remainingAmount + statusInfo.remaining,
        decimals
      );

      if (statusInfo.status === 'paid') {
        paidItems.push(row);
        repEntry.paidInstallmentsCount += 1;
      }
      if (statusInfo.status === 'overdue') {
        overdueItems.push(row);
        repOverdueItems.push(row);
        repEntry.overdueInstallmentsCount += 1;
        repEntry.overdueAmount = roundMoney(repEntry.overdueAmount + statusInfo.remaining, decimals);
      }
      if (item.dueDate.startsWith(targetMonth)) {
        dueMonthItems.push(row);
        if (statusInfo.status !== 'paid') {
          repEntry.dueThisMonthCount += 1;
        }
      }

      for (const pay of item.payments || []) {
        const payRepId = pay.salesRepId || plan.salesRepId;
        const payRepName =
          (payRepId ? repById.get(payRepId)?.name : undefined) ||
          pay.salesRepName ||
          plan.salesRepName ||
          'بدون مندوب محدد';
        const commRate = getRepCollectionRate(payRepId, plan.collectionCommissionRateSnapshot);
        const commAmount = roundMoney((pay.amount * commRate) / 100, decimals);

        // Always accrue all-time collection commission on the collecting rep
        const collectorEntry = ensureRep(
          payRepId,
          payRepName,
          plan.collectionCommissionRateSnapshot
        );
        collectorEntry.collectionCommissionEarned = roundMoney(
          collectorEntry.collectionCommissionEarned + commAmount,
          decimals
        );

        const payDate = (pay.paidAt || '').slice(0, 10);
        if (dateFrom && payDate < dateFrom) continue;
        if (dateTo && payDate > dateTo) continue;

        collectorEntry.periodCollectedAmount = roundMoney(
          collectorEntry.periodCollectedAmount + pay.amount,
          decimals
        );
        collectorEntry.periodCollectionCommission = roundMoney(
          collectorEntry.periodCollectionCommission + commAmount,
          decimals
        );

        repCollections.push({
          paymentId: pay.id,
          planId: plan.id,
          planNumber: plan.planNumber,
          invoiceNumber: plan.invoiceNumber,
          customerName: plan.customerName,
          customerPhone: plan.customerPhone,
          salesRepId: payRepId,
          salesRepName: payRepName,
          installmentNumber: item.number,
          totalCount: plan.installmentCount,
          sequenceLabel: getInstallmentSequenceLabel(item.number, plan.installmentCount),
          amount: pay.amount,
          commissionRate: commRate,
          commissionAmount: commAmount,
          channel: pay.channel,
          voucherNumber: pay.voucherNumber,
          paidAt: pay.paidAt,
          notes: pay.notes,
        });
      }
    }
  }

  const repSummaries = Array.from(repMap.values()).map((r) => ({
    ...r,
    collectionRate:
      r.totalFinanced > 0
        ? roundMoney((r.collectedAmount / r.totalFinanced) * 100, 2)
        : 0,
    totalCommissionEarned: roundMoney(
      r.fixedProductCommission + r.collectionCommissionEarned,
      decimals
    ),
  }));

  overdueItems.sort((a, b) => b.daysOverdue - a.daysOverdue || a.dueDate.localeCompare(b.dueDate));
  repOverdueItems.sort(
    (a, b) =>
      (a.salesRepName || '').localeCompare(b.salesRepName || '') ||
      b.daysOverdue - a.daysOverdue
  );
  dueMonthItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  paidItems.sort((a, b) => (b.paidAt || b.dueDate).localeCompare(a.paidAt || a.dueDate));
  repCollections.sort((a, b) => b.paidAt.localeCompare(a.paidAt));

  return {
    allRows,
    overdueItems,
    paidItems,
    dueMonthItems,
    repSummaries,
    repOverdueItems,
    repCollections,
    totals: {
      activePlansCount: activePlans.filter((p) => p.status === 'active').length,
      completedPlansCount: activePlans.filter((p) => p.status === 'completed').length,
      totalFinanced: roundMoney(
        activePlans.reduce((s, p) => s + p.financedAmount, 0),
        decimals
      ),
      totalCollected: roundMoney(
        activePlans.reduce((s, p) => s + p.totalPaidInstallments, 0),
        decimals
      ),
      totalRemaining: roundMoney(
        activePlans.reduce((s, p) => s + p.remainingBalance, 0),
        decimals
      ),
      overdueCount: overdueItems.length,
      overdueAmount: roundMoney(
        overdueItems.reduce((s, r) => s + r.remaining, 0),
        decimals
      ),
      dueMonthCount: dueMonthItems.filter((r) => r.computedStatus !== 'paid').length,
      dueMonthRemainingAmount: roundMoney(
        dueMonthItems.reduce((s, r) => s + r.remaining, 0),
        decimals
      ),
      paidCount: paidItems.length,
      paidTotalAmount: roundMoney(
        paidItems.reduce((s, r) => s + r.paidAmount, 0),
        decimals
      ),
      repCollectionsTotal: roundMoney(
        repCollections.reduce((s, r) => s + r.amount, 0),
        decimals
      ),
      repCollectionsCommissionTotal: roundMoney(
        repCollections.reduce((s, r) => s + r.commissionAmount, 0),
        decimals
      ),
      fixedProductCommissionTotal: roundMoney(
        repSummaries.reduce((s, r) => s + r.fixedProductCommission, 0),
        decimals
      ),
      repTotalCommissionEarned: roundMoney(
        repSummaries.reduce((s, r) => s + r.totalCommissionEarned, 0),
        decimals
      ),
    },
  };
}
