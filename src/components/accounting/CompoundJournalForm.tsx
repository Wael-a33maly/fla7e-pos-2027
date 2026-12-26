import React, { useMemo, useState } from 'react';
import { Check, Paperclip, Plus, Trash2, X } from 'lucide-react';
import type { AccountingVoucherLine } from '../../types/pos';
import type { AccountComputedNode } from '../../utils/accountingEngine';
import {
  getNextSequentialVoucherNumber,
  validateCompoundJournalLines,
} from '../../utils/accountingCore';
import { AccountSearchPicker } from '../AccountSearchPicker';

interface CompoundJournalFormProps {
  branchId: string;
  decimals: number;
  existingVoucherNumbers: string[];
  postingAccounts: AccountComputedNode[];
  groupAccounts: AccountComputedNode[];
  formatMoney: (value: number) => string;
  voucherType?: 'journal' | 'opening';
  defaultCategory?: string;
  submitLabel?: string;
  onSubmit: (payload: {
    voucherNumber: string;
    dateStr: string;
    category: string;
    referenceNo?: string;
    notes: string;
    lines: AccountingVoucherLine[];
    attachmentName?: string;
    attachmentDataUrl?: string;
  }) => boolean;
}

export const CompoundJournalForm: React.FC<CompoundJournalFormProps> = ({
  decimals,
  existingVoucherNumbers,
  postingAccounts,
  groupAccounts,
  formatMoney,
  voucherType = 'journal',
  defaultCategory,
  submitLabel,
  onSubmit,
}) => {
  const isOpening = voucherType === 'opening';
  const resolvedDefaultCategory = defaultCategory || (isOpening ? 'سند قيد افتتاحي' : 'قيد يومية مركّب');

  const today = (() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  })();

  const [dateStr, setDateStr] = useState(today);
  const [category, setCategory] = useState(resolvedDefaultCategory);
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [attachmentDataUrl, setAttachmentDataUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [rows, setRows] = useState<Array<{ key: string; accountId: string; debit: string; credit: string; memo: string }>>([
    { key: 'r1', accountId: postingAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
    { key: 'r2', accountId: postingAccounts[1]?.id || postingAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
  ]);

  const voucherNumber = useMemo(
    () => getNextSequentialVoucherNumber(voucherType, existingVoucherNumbers, dateStr),
    [dateStr, existingVoucherNumbers, voucherType]
  );

  const parsedLines: AccountingVoucherLine[] = useMemo(
    () =>
      rows.map((r) => {
        const acc = postingAccounts.find((a) => a.id === r.accountId);
        return {
          accountId: r.accountId,
          accountCode: acc?.code,
          accountName: acc?.name || '',
          debit: parseFloat(r.debit) || 0,
          credit: parseFloat(r.credit) || 0,
          memo: r.memo.trim() || undefined,
        };
      }),
    [postingAccounts, rows]
  );

  const validation = useMemo(
    () => validateCompoundJournalLines(parsedLines, decimals),
    [decimals, parsedLines]
  );

  const addRow = () => {
    setRows((prev) => [
      ...prev,
      { key: `r_${Date.now()}_${prev.length}`, accountId: postingAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
    ]);
  };

  const removeRow = (key: string) => {
    if (rows.length <= 2) return;
    setRows((prev) => prev.filter((r) => r.key !== key));
  };

  const updateRow = (key: string, patch: Partial<{ accountId: string; debit: string; credit: string; memo: string }>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const handleAttachment = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachmentName(file.name);
        setAttachmentDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !validation.valid) return;
    setIsSubmitting(true);
    try {
      const activeLines = parsedLines.filter((l) => l.accountId && (l.debit > 0 || l.credit > 0));
      const ok = onSubmit({
        voucherNumber,
        dateStr,
        category: category.trim() || resolvedDefaultCategory,
        referenceNo: referenceNo.trim() || undefined,
        notes: notes.trim(),
        lines: activeLines,
        attachmentName: attachmentName || undefined,
        attachmentDataUrl: attachmentDataUrl || undefined,
      });
      if (ok) {
        setRows([
          { key: `r1_${Date.now()}`, accountId: postingAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
          { key: `r2_${Date.now()}`, accountId: postingAccounts[1]?.id || postingAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
        ]);
        setReferenceNo('');
        setNotes('');
        setAttachmentName('');
        setAttachmentDataUrl('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 text-xs">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div>
          <label className="block mb-1 text-slate-500">رقم القيد (تسلسلي تلقائي)</label>
          <input
            type="text"
            readOnly
            value={voucherNumber}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 font-mono-tabular font-bold"
          />
        </div>
        <div>
          <label className="block mb-1 text-slate-500">تاريخ القيد</label>
          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
          />
        </div>
        <div>
          <label className="block mb-1 text-slate-500">وصف / تصنيف القيد</label>
          <input
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="مثال: استحقاق رواتب شهرية"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          />
        </div>
        <div>
          <label className="block mb-1 text-slate-500">رقم مرجعي (اختياري)</label>
          <input
            type="text"
            value={referenceNo}
            onChange={(e) => setReferenceNo(e.target.value)}
            placeholder="مثال: PAYROLL-12"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          />
        </div>
      </div>

      {/* Multi-line Journal Grid */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-visible">
        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="font-bold text-slate-800 dark:text-slate-200">
            {isOpening ? `سطور القيد الافتتاحي (${rows.length} سطور)` : `سطور القيد المركّب (${rows.length} سطور)`}
          </span>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إضافة سطر</span>
          </button>
        </div>

        {/* Desktop Column Headers: مدين - دائن - الحساب - البيان */}
        <div className="hidden md:grid md:grid-cols-12 gap-2.5 px-3 py-2 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-400">
          <div className="md:col-span-2">مدين</div>
          <div className="md:col-span-2">دائن</div>
          <div className="md:col-span-4">الحساب</div>
          <div className="md:col-span-3">البيان</div>
          <div className="md:col-span-1 text-left">حذف</div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row, idx) => (
            <div key={row.key} className="p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
              <div className="md:col-span-2">
                <label className="block md:hidden text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                  مدين (السطر {idx + 1})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="0.000"
                  value={row.debit}
                  onChange={(e) =>
                    updateRow(row.key, {
                      debit: e.target.value,
                      credit: e.target.value ? '' : row.credit,
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 tabular-nums font-semibold text-emerald-700 dark:text-emerald-400"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block md:hidden text-[11px] font-semibold text-rose-700 dark:text-rose-400 mb-1">
                  دائن (السطر {idx + 1})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="0.000"
                  value={row.credit}
                  onChange={(e) =>
                    updateRow(row.key, {
                      credit: e.target.value,
                      debit: e.target.value ? '' : row.debit,
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 tabular-nums font-semibold text-rose-700 dark:text-rose-400"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block md:hidden text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  الحساب
                </label>
                <AccountSearchPicker
                  label=""
                  accounts={postingAccounts}
                  groupAccounts={groupAccounts}
                  value={row.accountId}
                  onChange={(accId) => updateRow(row.key, { accountId: accId })}
                  placeholder={`اختر الحساب للسطر ${idx + 1}...`}
                  formatMoney={formatMoney}
                  hideBalanceLabel
                />
              </div>
              <div className="md:col-span-3">
                <label className="block md:hidden text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  البيان
                </label>
                <input
                  type="text"
                  placeholder="بيان السطر..."
                  value={row.memo}
                  onChange={(e) => updateRow(row.key, { memo: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                />
              </div>
              <div className="md:col-span-1 flex justify-end">
                <button
                  type="button"
                  disabled={rows.length <= 2}
                  onClick={() => removeRow(row.key)}
                  aria-label="حذف السطر"
                  className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Live Double-Entry Balance Bar */}
        <div
          className={`px-3.5 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs font-bold ${
            validation.valid
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
          }`}
        >
          <div className="flex flex-wrap items-center gap-4 tabular-nums">
            <span>إجمالي المدين: {formatMoney(validation.totalDebit)}</span>
            <span>إجمالي الدائن: {formatMoney(validation.totalCredit)}</span>
            <span>الفرق: {formatMoney(Math.abs(validation.difference))}</span>
          </div>
          <span className="text-[11px]">
            {validation.valid ? '✓ القيد متزن وجاهز للترحيل' : validation.error}
          </span>
        </div>
      </div>

      {/* Notes & Optional Attachment */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <div className="sm:col-span-2">
          <label className="block mb-1 text-slate-500">ملاحظات القيد</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="تفاصيل إضافية لتسهيل التدقيق والمراجعة..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          />
        </div>
        <div>
          <label className="block mb-1 text-slate-500">مرفق / مستند (اختياري، حتى 1.5MB)</label>
          {attachmentName ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30">
              <span className="truncate font-semibold text-teal-800 dark:text-teal-300">{attachmentName}</span>
              <button
                type="button"
                aria-label="إزالة المرفق"
                onClick={() => {
                  setAttachmentName('');
                  setAttachmentDataUrl('');
                }}
                className="text-slate-500 hover:text-rose-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <label className="inline-flex w-full items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-600 cursor-pointer text-slate-600 dark:text-slate-300">
              <Paperclip className="w-3.5 h-3.5" />
              <span>إرفاق صورة أو PDF</span>
              <input type="file" accept="image/*,application/pdf" className="hidden" onChange={handleAttachment} />
            </label>
          )}
        </div>
      </div>

      <button
        type="submit"
        disabled={!validation.valid || isSubmitting}
        className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-45 transition-colors"
      >
        <Check className="w-4 h-4" />
        <span>
          {isSubmitting
            ? 'جاري الترحيل...'
            : submitLabel || (isOpening ? 'اعتماد وترحيل سند القيد الافتتاحي' : 'اعتماد وترحيل القيد المركّب')}
        </span>
      </button>
    </form>
  );
};
