import React, { useMemo, useState } from 'react';
import { Calendar, Plus, Trash2, Wand2 } from 'lucide-react';
import type { OpeningBalanceInstallmentRow, OpeningBalanceMode } from '../../types/pos';
import { getTodayIsoDate, roundMoney } from '../../utils/installmentsEngine';

interface OpeningBalanceEditorProps {
  partyLabel: 'العميل' | 'المورد';
  mode: OpeningBalanceMode;
  onModeChange: (mode: OpeningBalanceMode) => void;
  fixedAmount: string;
  onFixedAmountChange: (val: string) => void;
  date: string;
  onDateChange: (val: string) => void;
  installments: OpeningBalanceInstallmentRow[];
  onInstallmentsChange: (rows: OpeningBalanceInstallmentRow[]) => void;
  decimals: number;
  formatMoney: (value: number) => string;
}

export const getOpeningBalanceTotal = (
  mode: OpeningBalanceMode,
  fixedAmount: string | number,
  installments: OpeningBalanceInstallmentRow[],
  decimals: number = 3
): number => {
  const safeDec: 2 | 3 = decimals === 2 ? 2 : 3;
  if (mode === 'installments') {
    return roundMoney(
      installments.reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
      safeDec
    );
  }
  return roundMoney(Math.max(0, Number(fixedAmount) || 0), safeDec);
};

export const OpeningBalanceEditor: React.FC<OpeningBalanceEditorProps> = ({
  partyLabel,
  mode,
  onModeChange,
  fixedAmount,
  onFixedAmountChange,
  date,
  onDateChange,
  installments,
  onInstallmentsChange,
  decimals,
  formatMoney,
}) => {
  const [genCount, setGenCount] = useState('3');
  const [genAmount, setGenAmount] = useState('');
  const [genFirstDate, setGenFirstDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return getTodayIsoDate(d);
  });

  const totalAmount = useMemo(
    () => getOpeningBalanceTotal(mode, fixedAmount, installments, decimals),
    [decimals, fixedAmount, installments, mode]
  );

  const addRow = () => {
    const nextNum = installments.length + 1;
    const baseDate = installments.length > 0
      ? (() => {
          const last = installments[installments.length - 1].dueDate;
          const d = new Date(`${last}T12:00:00Z`);
          if (Number.isNaN(d.getTime())) return getTodayIsoDate();
          d.setMonth(d.getMonth() + 1);
          return getTodayIsoDate(d);
        })()
      : genFirstDate || getTodayIsoDate();
    onInstallmentsChange([
      ...installments,
      {
        number: nextNum,
        amount: 0,
        dueDate: baseDate,
        notes: '',
      },
    ]);
  };

  const updateRow = (index: number, patch: Partial<OpeningBalanceInstallmentRow>) => {
    onInstallmentsChange(
      installments.map((row, i) => (i === index ? { ...row, ...patch } : row))
    );
  };

  const removeRow = (index: number) => {
    const next = installments
      .filter((_, i) => i !== index)
      .map((row, idx) => ({ ...row, number: idx + 1 }));
    onInstallmentsChange(next);
  };

  const handleAutoGenerate = () => {
    const count = Math.min(120, Math.max(1, parseInt(genCount, 10) || 0));
    const safeDec: 2 | 3 = decimals === 2 ? 2 : 3;
    const amt = roundMoney(Math.max(0, parseFloat(genAmount) || 0), safeDec);
    if (count <= 0 || amt <= 0 || !genFirstDate) return;
    const start = new Date(`${genFirstDate}T12:00:00Z`);
    if (Number.isNaN(start.getTime())) return;
    const rows: OpeningBalanceInstallmentRow[] = [];
    for (let i = 0; i < count; i += 1) {
      const d = new Date(start);
      d.setMonth(d.getMonth() + i);
      rows.push({
        number: i + 1,
        amount: amt,
        dueDate: getTodayIsoDate(d),
        notes: `قسط رصيد أول المدة ${i + 1} من ${count}`,
      });
    }
    onInstallmentsChange(rows);
  };

  const balanceMeaning =
    partyLabel === 'العميل'
      ? 'رصيد مدين مستحق على العميل لصالح المنشأة'
      : 'رصيد دائن مستحق للمورد بذمة المنشأة';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-slate-800 dark:text-slate-100 text-xs">
            رصيد أول المدة لـ{partyLabel}
          </div>
          <div className="text-[11px] text-slate-500">{balanceMeaning}</div>
        </div>
        <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => onModeChange('fixed')}
            className={`px-3 py-1.5 transition-colors ${
              mode === 'fixed'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            مبلغ ثابت
          </button>
          <button
            type="button"
            onClick={() => {
              onModeChange('installments');
              if (installments.length === 0) {
                onInstallmentsChange([
                  {
                    number: 1,
                    amount: Math.max(0, parseFloat(fixedAmount) || 0),
                    dueDate: genFirstDate || getTodayIsoDate(),
                    notes: '',
                  },
                ]);
              }
            }}
            className={`px-3 py-1.5 transition-colors ${
              mode === 'installments'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            جدول أقساط
          </button>
        </div>
      </div>

      {/* Opening Date */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block mb-1 text-[11px] text-slate-500 font-semibold">
            تاريخ رصيد أول المدة
          </label>
          <div className="relative">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={date}
              onChange={(e) => onDateChange(e.target.value)}
              className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
            />
          </div>
        </div>
        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-1.5 flex items-center justify-between">
          <span className="text-[11px] text-slate-500 font-semibold">إجمالي رصيد أول المدة:</span>
          <span className="font-extrabold text-sm text-teal-700 dark:text-teal-400 tabular-nums">
            {formatMoney(totalAmount)}
          </span>
        </div>
      </div>

      {mode === 'fixed' ? (
        <div>
          <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-300 font-semibold">
            المبلغ الثابت لرصيد أول المدة
          </label>
          <input
            type="number"
            min="0"
            step="any"
            value={fixedAmount}
            onChange={(e) => onFixedAmountChange(e.target.value)}
            placeholder="0.000"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold tabular-nums"
          />
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Optional Quick Generator */}
          <div className="rounded-lg border border-teal-200/80 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/25 p-2.5 space-y-2">
            <div className="text-[11px] font-bold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
              <Wand2 className="w-3.5 h-3.5" />
              <span>توليد سريع لجدول أقساط أول المدة (اختياري)</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
              <div>
                <label className="block mb-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                  عدد الأقساط
                </label>
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={genCount}
                  onChange={(e) => setGenCount(e.target.value)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                  قيمة القسط
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={genAmount}
                  onChange={(e) => setGenAmount(e.target.value)}
                  placeholder="مثال: 100"
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                  تاريخ أول قسط
                </label>
                <input
                  type="date"
                  value={genFirstDate}
                  onChange={(e) => setGenFirstDate(e.target.value)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs tabular-nums"
                />
              </div>
              <button
                type="button"
                onClick={handleAutoGenerate}
                className="py-1.5 px-2.5 rounded-md bg-teal-700 text-white text-[11px] font-bold hover:bg-teal-800"
              >
                توليد الجدول
              </button>
            </div>
          </div>

          {/* Installments Schedule Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                <tr>
                  <th className="py-1.5 px-2 text-center w-16">مسلسل</th>
                  <th className="py-1.5 px-2 text-right w-28">قيمة القسط</th>
                  <th className="py-1.5 px-2 text-right w-36">تاريخ الاستحقاق</th>
                  <th className="py-1.5 px-2 text-right">ملاحظات</th>
                  <th className="py-1.5 px-2 text-center w-10">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {installments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-slate-400">
                      لا توجد أقساط بعد — اضغط «إضافة قسط» أو استخدم التوليد السريع.
                    </td>
                  </tr>
                ) : (
                  installments.map((row, idx) => (
                    <tr key={`${idx}-${row.number}`}>
                      <td className="py-1.5 px-2 text-center font-bold tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={row.amount === 0 ? '' : row.amount}
                          onChange={(e) =>
                            updateRow(idx, { amount: Math.max(0, parseFloat(e.target.value) || 0) })
                          }
                          placeholder="0"
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-bold tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="date"
                          value={row.dueDate}
                          onChange={(e) => updateRow(idx, { dueDate: e.target.value })}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          value={row.notes || ''}
                          onChange={(e) => updateRow(idx, { notes: e.target.value })}
                          placeholder="ملاحظة اختيارية..."
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                        />
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeRow(idx)}
                          className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="حذف القسط"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-50 dark:bg-slate-800/70 font-bold border-t border-slate-200 dark:border-slate-700">
                <tr>
                  <td className="py-1.5 px-2 text-center">{installments.length} قسط</td>
                  <td className="py-1.5 px-2 text-teal-700 dark:text-teal-400 tabular-nums">
                    {formatMoney(totalAmount)}
                  </td>
                  <td colSpan={3} className="py-1.5 px-2 text-[10px] text-slate-500">
                    يُعتمد مجموع الأقساط تلقائياً كرصيد أول المدة ويُرحّل محاسبياً.
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <button
            type="button"
            onClick={addRow}
            className="w-full py-1.5 rounded-lg border border-dashed border-teal-500 text-teal-700 dark:text-teal-300 text-xs font-bold hover:bg-teal-50/50 dark:hover:bg-teal-950/30 inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إضافة قسط جديد</span>
          </button>
        </div>
      )}
    </div>
  );
};
