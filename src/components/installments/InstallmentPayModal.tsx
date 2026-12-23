import React, { useMemo, useState } from 'react';
import { CheckCircle2, Receipt, X } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { InstallmentPlan } from '../../types/pos';
import {
  getInstallmentSequenceLabel,
  getInstallmentVoucherNumber,
  getTodayIsoDate,
  roundMoney,
} from '../../utils/installmentsEngine';
import { SearchablePicker } from '../ui/SearchablePicker';

interface InstallmentPayModalProps {
  plan: InstallmentPlan;
  installmentNumber: number;
  onClose: () => void;
  onPaid?: (updatedPlan: InstallmentPlan, installmentNumber: number) => void;
}

export const InstallmentPayModal: React.FC<InstallmentPayModalProps> = ({
  plan,
  installmentNumber,
  onClose,
  onPaid,
}) => {
  const {
    currentTenant,
    salesReps,
    formatMoney,
    collectInstallmentPayment,
    notifyToast,
  } = usePos();

  const decimals = currentTenant.settings.decimals;
  const item = useMemo(
    () => plan.installments.find((i) => i.number === installmentNumber) || null,
    [installmentNumber, plan.installments]
  );

  const remaining = item
    ? Math.max(0, roundMoney(item.amount - item.paidAmount, decimals))
    : 0;

  const [amount, setAmount] = useState<string>(String(remaining));
  const [channel, setChannel] = useState<'cash' | 'bank'>('cash');
  const [paidDate, setPaidDate] = useState<string>(() => getTodayIsoDate());
  const [salesRepId, setSalesRepId] = useState<string>(plan.salesRepId || '');
  const [notes, setNotes] = useState<string>('');

  const repOptions = useMemo(
    () =>
      salesReps.map((r) => ({
        value: r.id,
        label: r.name,
        sublabel: r.phone || r.code,
        keywords: `${r.code} ${r.name} ${r.phone || ''}`,
      })),
    [salesReps]
  );

  if (!item) return null;

  const seqLabel = getInstallmentSequenceLabel(item.number, plan.installmentCount);
  const existingVoucherNo = getInstallmentVoucherNumber(item);
  const parsedAmount = parseFloat(amount) || 0;
  const isPartialEntry = parsedAmount > 0 && parsedAmount < remaining - 0.0009;
  const remainingAfterThisPay = Math.max(0, roundMoney(remaining - parsedAmount, decimals));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = parseFloat(amount) || 0;
    if (numericAmount <= 0) {
      notifyToast('error', 'يرجى إدخال مبلغ صحيح أكبر من الصفر.');
      return;
    }
    const now = new Date();
    const todayLocal = getTodayIsoDate(now);
    const paidAt = paidDate === todayLocal ? now.toISOString() : `${paidDate}T12:00:00.000Z`;

    const res = collectInstallmentPayment(plan.id, item.number, {
      channel,
      amount: numericAmount,
      salesRepId: salesRepId || undefined,
      notes: notes.trim() || undefined,
      paidAt,
    });
    if (res) {
      onPaid?.(res.plan, item.number);
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`دفع ${seqLabel} كسند قبض`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 print:hidden"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-teal-50/60 dark:bg-teal-950/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
                دفع {seqLabel} (سند قبض)
              </h3>
              <p className="text-[11px] text-slate-500">
                {plan.customerName} · {plan.planNumber} · {plan.invoiceNumber}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/70 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-center">
            <div>
              <div className="text-[10px] text-slate-500">قيمة القسط</div>
              <div className="font-extrabold tabular-nums mt-0.5">{formatMoney(item.amount)}</div>
            </div>
            <div>
              <div className="text-[10px] text-emerald-700">المدفوع سابقاً</div>
              <div className="font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                {formatMoney(item.paidAmount)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-rose-600">المتبقي للسداد</div>
              <div className="font-extrabold text-rose-600 tabular-nums mt-0.5">
                {formatMoney(remaining)}
              </div>
            </div>
          </div>

          {existingVoucherNo && (
            <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-[11px] text-sky-900 dark:text-sky-200 font-semibold leading-relaxed">
              هذا القسط مسدد جزئياً مسبقاً — سيتم تسجيل هذه الدفعة{' '}
              <span className="font-mono font-extrabold">بنفس رقم السند {existingVoucherNo}</span>{' '}
              حتى يكتمل سداده.
            </div>
          )}

          {isPartialEntry && (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 font-semibold">
              سداد جزئي: سيُدفع <strong className="tabular-nums">{formatMoney(parsedAmount)}</strong> ويظل{' '}
              <strong className="tabular-nums">{formatMoney(remainingAfterThisPay)}</strong> معلقاً{' '}
              {existingVoucherNo ? `بنفس السند ${existingVoucherNo}` : 'بنفس رقم السند الجديد'}.
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                المبلغ المدفوع *
              </label>
              <input
                type="number"
                min="0"
                max={remaining}
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-extrabold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                تاريخ سند القبض
              </label>
              <input
                type="date"
                value={paidDate}
                onChange={(e) => setPaidDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
              قناة القبض المحاسبية
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setChannel('cash')}
                className={`py-2 px-3 rounded-xl border font-bold text-xs ${
                  channel === 'cash'
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                }`}
              >
                نقدي (الصندوق 120101)
              </button>
              <button
                type="button"
                onClick={() => setChannel('bank')}
                className={`py-2 px-3 rounded-xl border font-bold text-xs ${
                  channel === 'bank'
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                }`}
              >
                بنك / شبكة (120201)
              </button>
            </div>
          </div>

          <div>
            <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
              المندوب المحصّل (اختياري)
            </label>
            <SearchablePicker
              options={repOptions}
              value={salesRepId}
              onChange={setSalesRepId}
              placeholder="ابحث عن المندوب بالاسم أو الكود..."
              searchPlaceholder="اسم المندوب أو الكود..."
            />
          </div>

          <div>
            <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
              بيان / ملاحظات سند القبض
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={`تحصيل ${seqLabel} - فاتورة ${plan.invoiceNumber}`}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
            القيد التلقائي: مدين {channel === 'bank' ? 'البنك (120201)' : 'الصندوق (120101)'} / دائن حساب العميل (120301).
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold"
          >
            إلغاء
          </button>
          <button
            type="submit"
            className="flex-1 py-2 px-4 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 inline-flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>اعتماد الدفع وإصدار سند القبض</span>
          </button>
        </div>
      </form>
    </div>
  );
};
