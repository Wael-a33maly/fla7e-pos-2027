import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, FolderPlus, Plus, Search, X } from 'lucide-react';
import { AccountCategoryType, ChartAccountNode } from '../types/pos';
import { AccountComputedNode } from '../utils/accountingEngine';

interface AccountSearchPickerProps {
  label: string;
  accounts: AccountComputedNode[];
  groupAccounts: AccountComputedNode[];
  value: string;
  onChange: (accountId: string, account?: AccountComputedNode) => void;
  onCreateAccount?: (payload: {
    parentId: string;
    code: string;
    name: string;
  }) => ChartAccountNode | null;
  defaultNewParentId?: string;
  placeholder?: string;
  formatMoney: (amount: number) => string;
  helperText?: string;
  allowAllOption?: boolean;
  allOptionLabel?: string;
  hideBalanceLabel?: boolean;
}

const TYPE_META: Record<AccountCategoryType, { label: string; chipClass: string }> = {
  asset: {
    label: 'أصول',
    chipClass: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  },
  liability: {
    label: 'خصوم',
    chipClass: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  },
  equity: {
    label: 'ملكية',
    chipClass: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
  },
  revenue: {
    label: 'إيرادات',
    chipClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  },
  cost: {
    label: 'تكاليف',
    chipClass: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800',
  },
  expense: {
    label: 'مصروفات',
    chipClass: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  },
};

export const AccountSearchPicker: React.FC<AccountSearchPickerProps> = ({
  label,
  accounts,
  groupAccounts,
  value,
  onChange,
  onCreateAccount,
  defaultNewParentId,
  placeholder = 'ابحث برمز الحساب أو اسمه...',
  formatMoney,
  helperText,
  allowAllOption = false,
  allOptionLabel = 'جميع حسابات شجرة الحسابات',
  hideBalanceLabel = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | AccountCategoryType>('all');
  const [showQuickAdd, setShowQuickAdd] = useState(false);

  const initialParentId = useMemo(() => {
    if (defaultNewParentId && groupAccounts.some((g) => g.id === defaultNewParentId)) {
      return defaultNewParentId;
    }
    return groupAccounts[0]?.id || '';
  }, [defaultNewParentId, groupAccounts]);

  const [newParentId, setNewParentId] = useState(initialParentId);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');

  const suggestCodeForParent = (parentId: string) => {
    const parent = groupAccounts.find((g) => g.id === parentId);
    if (!parent) return '';
    const siblingCount =
      accounts.filter((a) => a.parentId === parentId).length +
      groupAccounts.filter((g) => g.parentId === parentId).length;
    return `${parent.code}${String(siblingCount + 1).padStart(2, '0')}`;
  };

  useEffect(() => {
    setNewParentId(initialParentId);
  }, [initialParentId]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setShowQuickAdd(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setShowQuickAdd(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const selectedAccount = useMemo(
    () => (value === 'all' ? null : accounts.find((a) => a.id === value) || null),
    [accounts, value]
  );

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (typeFilter !== 'all' && acc.type !== typeFilter) return false;
      if (!q) return true;
      return (
        acc.code.toLowerCase().includes(q) ||
        acc.name.toLowerCase().includes(q) ||
        TYPE_META[acc.type].label.includes(q)
      );
    });
  }, [accounts, query, typeFilter]);

  const openQuickAddForm = (prefillName = '') => {
    const targetParent = newParentId || initialParentId;
    setNewParentId(targetParent);
    setNewCode(suggestCodeForParent(targetParent));
    setNewName(prefillName);
    setShowQuickAdd(true);
  };

  const handleQuickCreate = () => {
    if (!onCreateAccount) return;
    const created = onCreateAccount({
      parentId: newParentId,
      code: newCode.trim(),
      name: newName.trim(),
    });
    if (created) {
      const syntheticComputed: AccountComputedNode = {
        ...created,
        debitTotal: 0,
        creditTotal: 0,
        balance: 0,
        debitBalance: 0,
        creditBalance: 0,
        children: [],
      };
      onChange(created.id, syntheticComputed);
      setShowQuickAdd(false);
      setQuery('');
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} data-dropdown-open={open ? 'true' : undefined} className={`relative text-xs ${open ? 'z-[60]' : ''}`}>
      {(label || (selectedAccount && !hideBalanceLabel)) && (
        <div className="flex items-center justify-between gap-2 mb-1">
          {label ? <label className="font-semibold text-slate-700 dark:text-slate-300">{label}</label> : <span />}
          {selectedAccount && !hideBalanceLabel && (
            <span className="text-[11px] text-slate-500 tabular-nums">
              الرصيد: <strong className="text-slate-700 dark:text-slate-200">{formatMoney(selectedAccount.balance)}</strong>
            </span>
          )}
        </div>
      )}

      {/* Selected Trigger Button */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className={`w-full rounded-lg border px-3 py-2 bg-white dark:bg-slate-950 text-right flex items-center justify-between gap-2 transition-colors ${
            open
              ? 'border-teal-600 ring-2 ring-teal-500/20'
              : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
          }`}
        >
          {allowAllOption && value === 'all' ? (
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="font-bold text-teal-700 dark:text-teal-400 truncate">{allOptionLabel}</span>
            </div>
          ) : selectedAccount ? (
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="font-mono-tabular text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0">
                {selectedAccount.code}
              </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {selectedAccount.name}
              </span>
              {selectedAccount.accountKind === 'aggregate' ? (
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0 font-semibold">
                  تجميعي موحّد
                </span>
              ) : selectedAccount.isGroup ? (
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                  مجموعة رئيسية
                </span>
              ) : null}
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded border shrink-0 ${TYPE_META[selectedAccount.type].chipClass}`}
              >
                {TYPE_META[selectedAccount.type].label}
              </span>
            </div>
          ) : (
            <span className="text-slate-400 flex-1 truncate">{placeholder}</span>
          )}
          <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {allowAllOption && value !== 'all' && (
          <button
            type="button"
            title="عرض جميع الحسابات"
            onClick={() => {
              onChange('all');
              setQuery('');
              setOpen(false);
            }}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 hover:border-rose-300 transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {helperText && <p className="text-[11px] text-slate-400 mt-1">{helperText}</p>}

      {/* Dropdown Search & Quick-Add Panel */}
      {open && (
        <div className="absolute z-[60] left-0 right-0 mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
          {!showQuickAdd ? (
            <>
              {/* Search Bar */}
              <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 space-y-2 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={placeholder}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-8 pl-7 py-1.5 text-xs focus:outline-none focus:border-teal-600"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Category Filter Tabs */}
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['all', 'الكل'],
                      ['asset', 'أصول'],
                      ['liability', 'خصوم'],
                      ['equity', 'ملكية'],
                      ['revenue', 'إيرادات'],
                      ['cost', 'تكاليف'],
                      ['expense', 'مصروفات'],
                    ] as const
                  ).map(([key, lbl]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTypeFilter(key)}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                        typeFilter === key
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Accounts List */}
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                {allowAllOption && !query.trim() && typeFilter === 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange('all');
                      setOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-right flex items-center justify-between gap-2 transition-colors ${
                      value === 'all'
                        ? 'bg-teal-50 dark:bg-teal-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="font-bold text-teal-700 dark:text-teal-400">{allOptionLabel}</span>
                    {value === 'all' && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />}
                  </button>
                )}
                {filteredAccounts.length === 0 ? (
                  <div className="p-4 text-center space-y-2 text-slate-500">
                    <div>لا يوجد حساب مطابق لـ "{query}" في شجرة الحسابات.</div>
                    {onCreateAccount && (
                      <button
                        type="button"
                        onClick={() => openQuickAddForm(query.trim())}
                        className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>إضافة "{query.trim() || 'حساب جديد'}" إلى الشجرة</span>
                      </button>
                    )}
                  </div>
                ) : (
                  filteredAccounts.map((acc) => {
                    const isSelected = acc.id === value;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => {
                          onChange(acc.id, acc);
                          setOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-right flex items-center justify-between gap-2 transition-colors ${
                          isSelected
                            ? 'bg-teal-50 dark:bg-teal-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="font-mono-tabular text-[11px] font-bold text-slate-500 shrink-0">
                            {acc.code}
                          </span>
                          <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {acc.name}
                          </span>
                          {acc.accountKind === 'aggregate' ? (
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0 font-semibold">
                              تجميعي موحّد
                            </span>
                          ) : acc.isGroup ? (
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 shrink-0">
                              مجموعة رئيسية
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] tabular-nums text-slate-500">
                            {formatMoney(acc.balance)}
                          </span>
                          <span
                            className={`text-[11px] px-1.5 py-0.5 rounded border ${TYPE_META[acc.type].chipClass}`}
                          >
                            {TYPE_META[acc.type].label}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Footer Quick-Add CTA */}
              {onCreateAccount && (
                <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 flex items-center justify-between">
                  <span className="text-[11px] text-slate-500">
                    {filteredAccounts.length} حساب متاح من الشجرة
                  </span>
                  <button
                    type="button"
                    onClick={() => openQuickAddForm(query.trim())}
                    className="px-2.5 py-1 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-semibold hover:bg-teal-100 dark:hover:bg-teal-900/50 inline-flex items-center gap-1"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>+ إضافة حساب جديد للشجرة</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            /* Quick Inline Create Account Form */
            <div className="p-3 space-y-2.5 bg-teal-50/40 dark:bg-teal-950/20">
              <div className="flex items-center justify-between">
                <span className="font-bold text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
                  <FolderPlus className="w-4 h-4" />
                  <span>إضافة حساب فرعي مباشر في شجرة الحسابات</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowQuickAdd(false)}
                  className="text-slate-400 hover:text-slate-600 p-0.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">
                  الحساب الأب (التصنيف بالشجرة)
                </label>
                <select
                  value={newParentId}
                  onChange={(e) => {
                    setNewParentId(e.target.value);
                    setNewCode(suggestCodeForParent(e.target.value));
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
                >
                  {groupAccounts.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.code} — {g.name} ({TYPE_META[g.type].label})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">الرمز *</label>
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">اسم الحساب *</label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleQuickCreate();
                      }
                    }}
                    placeholder="مثال: مصاريف دعاية وإعلان"
                    autoFocus
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowQuickAdd(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  رجوع للبحث
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreate}
                  className="px-3.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>حفظ واختيار الحساب</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
