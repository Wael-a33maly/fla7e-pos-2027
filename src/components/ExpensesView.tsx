import React, { useEffect, useMemo, useState } from 'react';
import { Download, FolderPlus, Printer, Search, Tag, Trash2, X } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Expense } from '../types/pos';
import { BarcodeSvg } from './BarcodeSvg';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { formatDateTimeEn } from '../utils/formatters';
import { printDocument } from '../utils/print';

export const ExpensesView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    currentUser,
    isSuperAdmin,
    canAccessShift,
    canAccessRecord,
    can,
    expenses,
    expenseCategories,
    shifts,
    formatMoney,
    addExpense,
    deleteExpense,
    addExpenseCategory,
    deleteExpenseCategory,
  } = usePos();

  const canManageExpenses = can('expenses.manage');
  const canDeleteExpense = can('expenses.delete');

  const openShifts = useMemo(
    () =>
      shifts.filter((s) => {
        if (s.status !== 'open') return false;
        if (!canAccessShift(s)) return false;
        if (!isSuperAdmin && (s.userId !== currentUser.id || s.branchId !== currentBranch.id)) return false;
        return true;
      }),
    [canAccessShift, currentBranch.id, currentUser.id, isSuperAdmin, shifts]
  );

  const [expShiftId, setExpShiftId] = useState(openShifts[0]?.id || '');
  const [expCat, setExpCat] = useState(expenseCategories[0] || 'مستلزمات تشغيل');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');

  // Expense category builder state
  const [newCategoryName, setNewCategoryName] = useState('');
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<string | null>(null);

  // Filters & sorting
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [catFilter, setCatFilter] = useState('all');
  const [shiftStatusFilter, setShiftStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [voucherExpense, setVoucherExpense] = useState<Expense | null>(null);

  // Keep selected open shift synchronized
  useEffect(() => {
    if (openShifts.length === 0) {
      setExpShiftId('');
    } else if (!openShifts.some((s) => s.id === expShiftId)) {
      setExpShiftId(openShifts[0].id);
    }
  }, [expShiftId, openShifts]);

  // Keep default selected category valid if categories list changes
  useEffect(() => {
    if (expenseCategories.length > 0 && !expenseCategories.includes(expCat)) {
      setExpCat(expenseCategories[0]);
    }
  }, [expCat, expenseCategories]);

  const filterCategories = useMemo(
    () => Array.from(new Set([...expenseCategories, ...expenses.map((e) => e.category).filter(Boolean)])),
    [expenseCategories, expenses]
  );

  const categoryUsage = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const ex of expenses) {
      if (!canAccessRecord(ex)) continue;
      if (effectiveBranchFilter !== 'all' && ex.branchId !== effectiveBranchFilter) continue;
      const prev = map.get(ex.category) || { count: 0, total: 0 };
      map.set(ex.category, { count: prev.count + 1, total: prev.total + ex.amount });
    }
    return map;
  }, [canAccessRecord, effectiveBranchFilter, expenses]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = expenses.filter((ex) => {
      if (!canAccessRecord(ex)) return false;
      if (effectiveBranchFilter !== 'all' && ex.branchId !== effectiveBranchFilter) return false;
      if (catFilter !== 'all' && ex.category !== catFilter) return false;
      const shiftStatus = shifts.find((s) => s.id === ex.shiftId)?.status || 'closed';
      if (shiftStatusFilter !== 'all' && shiftStatus !== shiftStatusFilter) return false;
      if (!q) return true;
      return (
        ex.category.toLowerCase().includes(q) ||
        ex.description.toLowerCase().includes(q) ||
        ex.userName.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'amount_desc':
          return b.amount - a.amount;
        case 'amount_asc':
          return a.amount - b.amount;
        case 'newest':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });
  }, [canAccessRecord, catFilter, effectiveBranchFilter, expenses, search, shiftStatusFilter, shifts, sortBy]);

  const stats = useMemo(() => {
    const total = filteredExpenses.reduce((s, e) => s + e.amount, 0);
    const openTotal = filteredExpenses
      .filter((e) => shifts.find((s) => s.id === e.shiftId)?.status === 'open')
      .reduce((s, e) => s + e.amount, 0);
    const byCat = new Map<string, number>();
    for (const e of filteredExpenses) {
      byCat.set(e.category, (byCat.get(e.category) || 0) + e.amount);
    }
    let topCategory = '—';
    let topAmt = 0;
    byCat.forEach((amt, cat) => {
      if (amt > topAmt) {
        topAmt = amt;
        topCategory = cat;
      }
    });
    return { total, count: filteredExpenses.length, openTotal, topCategory };
  }, [filteredExpenses, shifts]);

  const selectedOpenShift = openShifts.find((s) => s.id === expShiftId) || null;

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="flex items-center gap-3">
          {currentTenant.settings.logoDataUrl && (
            <img
              src={currentTenant.settings.logoDataUrl}
              alt={currentTenant.name}
              className="w-12 h-12 object-contain shrink-0"
            />
          )}
          <div>
            <div className="text-lg font-bold">{currentTenant.name} — تقرير مصروفات الورديات</div>
            <div className="text-slate-600 mt-1">
              تاريخ الطباعة: {formatDateTimeEn(new Date())} · عدد السندات: {filteredExpenses.length}
            </div>
          </div>
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">مصروفات الورديات وسندات الصرف</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تسجيل ومراجعة مصروفات الصندوق المرتبطة بالورديات مع إدارة فئات المصروفات وطباعة سندات الصرف
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => printDocument()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير</span>
          </button>
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `expenses-${currentTenant.slug}.csv`,
                ['التاريخ', 'الفئة', 'الوصف', 'الفرع', 'الكاشير', 'حالة الوردية', 'المبلغ'],
                filteredExpenses.map((ex) => [
                  formatDateTimeEn(ex.createdAt),
                  ex.category,
                  ex.description,
                  branches.find((b) => b.id === ex.branchId)?.name || '',
                  ex.userName,
                  shifts.find((s) => s.id === ex.shiftId)?.status === 'open' ? 'مفتوحة' : 'مغلقة',
                  ex.amount,
                ])
              )
            }
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي المصروفات</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-rose-600">{formatMoney(stats.total)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">مصروفات الورديات المفتوحة</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(stats.openTotal)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">عدد سندات الصرف</div>
          <div className="text-xl font-bold tabular-nums mt-1">{stats.count}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">أعلى فئة إنفاق</div>
          <div className="text-base font-bold mt-1 truncate text-slate-900 dark:text-slate-100">{stats.topCategory}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Right Column: Add Expense Form + Expense Categories Manager */}
        <div className="space-y-4 no-print">
          {/* Add Expense Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!expShiftId || !expDesc.trim()) return;
              const amt = parseFloat(expAmount) || 0;
              if (amt <= 0) return;
              const ok = addExpense(expCat.trim() || expenseCategories[0] || 'مصروفات', expDesc.trim(), amt, expShiftId);
              if (ok) {
                setExpDesc('');
                setExpAmount('');
              }
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">تسجيل مصروف على وردية مفتوحة</h3>
              {selectedOpenShift && (
                <span className="text-[11px] text-slate-500 tabular-nums">
                  المتوفر: {formatMoney(selectedOpenShift.expectedCash)}
                </span>
              )}
            </div>

            <div>
              <label className="block mb-1 text-slate-500">الوردية المفتوحة</label>
              <select
                value={expShiftId}
                onChange={(e) => setExpShiftId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {openShifts.length === 0 ? (
                  <option value="">لا توجد ورديات مفتوحة</option>
                ) : (
                  openShifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {branches.find((b) => b.id === s.branchId)?.name} — {s.userName} ({formatMoney(s.expectedCash)})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block mb-1 text-slate-500">فئة المصروف</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {expenseCategories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setExpCat(c)}
                    className={`px-2 py-1 rounded border text-[11px] transition-colors ${
                      expCat === c
                        ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <select
                value={expenseCategories.includes(expCat) ? expCat : ''}
                onChange={(e) => setExpCat(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {expenseCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <input
              type="text"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="الوصف والتفاصيل"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
            <input
              type="number"
              step="any"
              min="0.01"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder={`المبلغ (${currentTenant.settings.currency})`}
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums font-bold"
            />
            <button
              type="submit"
              disabled={!canManageExpenses || openShifts.length === 0}
              className="w-full py-2.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              {canManageExpenses ? 'خصم المصروف من الوردية' : 'لا تملك صلاحية تسجيل المصروف'}
            </button>
          </form>

          {/* Expense Categories Management Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-bold text-sm text-slate-900 dark:text-slate-100">
                <Tag className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>فئات المصروفات ({expenseCategories.length})</span>
              </div>
              <span className="text-[11px] text-slate-500">تظهر في شاشة البيع</span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCategoryName.trim()) return;
                const ok = addExpenseCategory(newCategoryName);
                if (ok) {
                  setExpCat(newCategoryName.trim());
                  setNewCategoryName('');
                }
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="اسم فئة مصروفات جديدة..."
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 flex items-center gap-1 shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>إضافة فئة</span>
              </button>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {expenseCategories.map((cat) => {
                const usage = categoryUsage.get(cat) || { count: 0, total: 0 };
                return (
                  <div key={cat} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">{cat}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {usage.count} سند · {formatMoney(usage.total)}
                      </div>
                    </div>
                    {expenseCategories.length > 1 && (
                      confirmDeleteCat === cat ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              deleteExpenseCategory(cat);
                              setConfirmDeleteCat(null);
                            }}
                            className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]"
                          >
                            حذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCat(null)}
                            className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCat(cat)}
                          title="حذف الفئة"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Expenses Table + Filters */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3 no-print">
            <span className="font-bold text-sm block">سجل المصروفات ({filteredExpenses.length})</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2 text-xs">
              <div className="relative xl:col-span-2">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالوصف أو الفئة أو الكاشير..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
              >
                <option value="all">كل الفئات</option>
                {filterCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={shiftStatusFilter}
                onChange={(e) => setShiftStatusFilter(e.target.value as typeof shiftStatusFilter)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
              >
                <option value="all">كل الورديات</option>
                <option value="open">وردية مفتوحة</option>
                <option value="closed">وردية مغلقة</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
              >
                <option value="newest">الأحدث أولاً</option>
                <option value="oldest">الأقدم أولاً</option>
                <option value="amount_desc">الأعلى مبلغاً</option>
                <option value="amount_asc">الأقل مبلغاً</option>
              </select>
            </div>
            {isSuperAdmin && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">تصفية حسب الفرع:</span>
                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1"
                >
                  <option value="all">جميع الفروع</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">التاريخ</th>
                  <th className="py-2.5 px-3">الفئة والوصف</th>
                  <th className="py-2.5 px-3">الفرع / الكاشير</th>
                  <th className="py-2.5 px-3">الوردية</th>
                  <th className="py-2.5 px-3">المبلغ</th>
                  <th className="py-2.5 px-3 text-left no-print">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      لا توجد مصروفات مطابقة للتصفية الحالية.
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.map((ex) => {
                    const isClosedShift = shifts.find((s) => s.id === ex.shiftId)?.status === 'closed';
                    return (
                      <tr key={ex.id}>
                        <td className="py-2.5 px-3 tabular-nums text-slate-500">
                          {formatDateTimeEn(ex.createdAt)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{ex.category}</div>
                          <div className="text-slate-500">{ex.description}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {branches.find((b) => b.id === ex.branchId)?.name} · {ex.userName}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={isClosedShift ? 'text-slate-400' : 'text-emerald-700 dark:text-emerald-400 font-semibold'}>
                            {isClosedShift ? 'مغلقة' : 'مفتوحة'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">{formatMoney(ex.amount)}</td>
                        <td className="py-2.5 px-3 text-left space-x-2 space-x-reverse whitespace-nowrap no-print">
                          <button
                            type="button"
                            onClick={() => setVoucherExpense(ex)}
                            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>سند صرف</span>
                          </button>
                          {!isClosedShift && canDeleteExpense && canAccessRecord(ex) && (
                            confirmDeleteId === ex.id ? (
                              <span className="inline-flex items-center gap-1 mr-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteExpense(ex.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]"
                                >
                                  تأكيد
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                                >
                                  إلغاء
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(ex.id)}
                                className="text-rose-600 font-semibold hover:underline inline-flex items-center gap-1 mr-2"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>حذف</span>
                              </button>
                            )
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Expense Voucher Print Modal */}
      {voucherExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">سند صرف نقدية — {voucherExpense.id}</span>
              <button type="button" onClick={() => setVoucherExpense(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 bg-white text-slate-900 text-xs space-y-3">
              <CompanyDocumentHeader
                tenant={currentTenant}
                compact
                subtitle="سند صرف من صندوق الوردية"
              />
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">رقم السند:</span>
                  <strong className="font-mono-tabular">{voucherExpense.id}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">التاريخ والوقت:</span>
                  <span className="tabular-nums">{formatDateTimeEn(voucherExpense.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الفرع:</span>
                  <span>{branches.find((b) => b.id === voucherExpense.branchId)?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الكاشير / المسجل:</span>
                  <span>{voucherExpense.userName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">فئة المصروف:</span>
                  <strong>{voucherExpense.category}</strong>
                </div>
                <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block mb-0.5">البيان:</span>
                  <strong>{voucherExpense.description}</strong>
                </div>
                <div className="flex justify-between text-base font-bold pt-2 border-t border-dashed border-slate-300">
                  <span>المبلغ المصروف:</span>
                  <span className="tabular-nums text-rose-700">{formatMoney(voucherExpense.amount)}</span>
                </div>
              </div>
              <div className="flex justify-center pt-2">
                <BarcodeSvg value={voucherExpense.id} height={28} width={1.3} fontSize={9} />
              </div>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="flex-1 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة السند</span>
              </button>
              <button
                type="button"
                onClick={() => setVoucherExpense(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
