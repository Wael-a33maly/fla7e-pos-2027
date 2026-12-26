import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  LogOut,
  Minus,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Branch, ChartAccountNode } from '../../types/pos';
import type { AccountComputedNode } from '../../utils/accountingEngine';
import { suggestNextAggregateCode } from '../../utils/accountingCore';
import { printDocument } from '../../utils/print';

interface ChartOfAccountsSplitViewProps {
  chartAccounts: ChartAccountNode[];
  accountList: AccountComputedNode[];
  chartTree: AccountComputedNode[];
  groupAccounts: AccountComputedNode[];
  branches: Branch[];
  defaultBranchId: string;
  currency: string;
  canManage: boolean;
  formatMoney: (value: number) => string;
  suggestNextChildCode: (parentId: string) => string;
  onSaveAccount: (
    mode: 'create' | 'edit',
    node: Partial<ChartAccountNode> & {
      id?: string;
      parentId: string | null;
      code: string;
      name: string;
      isGroup: boolean;
    }
  ) => ChartAccountNode | null;
  onDeleteAccount: (acc: ChartAccountNode) => boolean;
  onOpenLedgerForAccount: (accountId: string) => void;
  onExportCsv: () => void;
  onClose: () => void;
}

type FormMode = 'view' | 'edit' | 'create';

interface AccountFormDraft {
  id?: string;
  code: string;
  name: string;
  nameEn: string;
  notes: string;
  branchId: string;
  parentId: string;
  closingSection: 'balance_sheet' | 'profit_loss' | 'trading';
  defaultCurrency: string;
  accountKind: 'normal' | 'closing' | 'group' | 'aggregate';
  aggregateAccountIds: string[];
  inactive: boolean;
  securityLevel: 'low' | 'medium' | 'high';
  maxLimit: string;
  maxLimitSide: 'none' | 'debit' | 'credit';
  accountSide: 'both' | 'debit' | 'credit';
  isGroup: boolean;
}

const CLOSING_LABEL: Record<'balance_sheet' | 'profit_loss' | 'trading', string> = {
  balance_sheet: '00-الميزانية',
  profit_loss: '01-الأرباح والخسائر',
  trading: '02-المتاجرة',
};

const SECURITY_DOT: Record<'low' | 'medium' | 'high', string> = {
  low: 'bg-emerald-500',
  medium: 'bg-amber-500',
  high: 'bg-rose-500',
};

const inferClosingSection = (node: ChartAccountNode): 'balance_sheet' | 'profit_loss' | 'trading' => {
  if (node.closingSection) return node.closingSection;
  if (node.type === 'cost' || (node.type === 'revenue' && node.code.startsWith('31'))) {
    return 'trading';
  }
  if (node.type === 'expense' || node.type === 'revenue') {
    return 'profit_loss';
  }
  return 'balance_sheet';
};

const nodeToDraft = (
  node: AccountComputedNode,
  defaultBranchId: string,
  currency: string
): AccountFormDraft => ({
  id: node.id,
  code: node.code,
  name: node.name,
  nameEn: node.nameEn || '',
  notes: node.notes || '',
  branchId: node.branchId || defaultBranchId,
  parentId: node.parentId || '',
  closingSection: inferClosingSection(node),
  defaultCurrency: node.defaultCurrency || currency,
  accountKind: node.accountKind || (node.isGroup ? 'group' : 'normal'),
  aggregateAccountIds: Array.isArray(node.aggregateAccountIds) ? [...node.aggregateAccountIds] : [],
  inactive: node.active === false,
  securityLevel: node.securityLevel || 'low',
  maxLimit: node.maxLimit !== undefined ? String(node.maxLimit) : '0',
  maxLimitSide: node.maxLimitSide || 'none',
  accountSide: node.accountSide || 'both',
  isGroup: node.isGroup,
});

const getAccountNatureDisplay = (
  accountSide: 'both' | 'debit' | 'credit',
  normalBalance?: 'debit' | 'credit'
) => {
  if (accountSide === 'debit') {
    return {
      label: 'مدين',
      detail: 'مدين فقط',
      className:
        'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    };
  }
  if (accountSide === 'credit') {
    return {
      label: 'دائن',
      detail: 'دائن فقط',
      className:
        'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    };
  }
  const orig = normalBalance === 'credit' ? 'الأصل: دائن' : normalBalance === 'debit' ? 'الأصل: مدين' : '';
  return {
    label: 'كلاهما',
    detail: orig ? `كلاهما (مدين ودائن · ${orig})` : 'كلاهما (مدين ودائن)',
    className:
      'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700',
  };
};

export const ChartOfAccountsSplitView: React.FC<ChartOfAccountsSplitViewProps> = ({
  chartAccounts,
  accountList,
  chartTree,
  groupAccounts,
  branches,
  defaultBranchId,
  currency,
  canManage,
  formatMoney,
  suggestNextChildCode,
  onSaveAccount,
  onDeleteAccount,
  onOpenLedgerForAccount,
  onExportCsv,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = { __aggregate_root__: true };
    chartTree.forEach((n) => {
      init[n.id] = true;
    });
    return init;
  });

  const regularChartTree = useMemo(
    () => chartTree.filter((n) => n.accountKind !== 'aggregate'),
    [chartTree]
  );

  const aggregateNodes = useMemo(
    () =>
      accountList
        .filter((a) => a.accountKind === 'aggregate')
        .sort((a, b) => a.code.localeCompare(b.code, 'en-US')),
    [accountList]
  );

  const sortedAccounts = useMemo(
    () => [...accountList].sort((a, b) => a.code.localeCompare(b.code, 'en-US')),
    [accountList]
  );

  const [selectedId, setSelectedId] = useState<string>(() => sortedAccounts[0]?.id || '');
  const [mode, setMode] = useState<FormMode>('view');
  const [draft, setDraft] = useState<AccountFormDraft>(() => {
    const first = sortedAccounts[0];
    return first
      ? nodeToDraft(first, defaultBranchId, currency)
      : {
          code: '',
          name: '',
          nameEn: '',
          notes: '',
          branchId: defaultBranchId,
          parentId: '',
          closingSection: 'balance_sheet',
          defaultCurrency: currency,
          accountKind: 'normal',
          aggregateAccountIds: [],
          inactive: false,
          securityLevel: 'low',
          maxLimit: '0',
          maxLimitSide: 'none',
          accountSide: 'both',
          isGroup: false,
        };
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [aggPickerSearch, setAggPickerSearch] = useState('');

  const selectedIndex = useMemo(
    () => sortedAccounts.findIndex((a) => a.id === selectedId),
    [selectedId, sortedAccounts]
  );

  const selectedAccount = useMemo(
    () => (selectedIndex >= 0 ? sortedAccounts[selectedIndex] : sortedAccounts[0] || null),
    [selectedIndex, sortedAccounts]
  );

  useEffect(() => {
    if (mode === 'view' && selectedAccount) {
      setDraft(nodeToDraft(selectedAccount, defaultBranchId, currency));
      setConfirmDelete(false);
    }
  }, [currency, defaultBranchId, mode, selectedAccount]);

  // Keep valid selection if accounts list changes
  useEffect(() => {
    if (!sortedAccounts.length) return;
    if (!sortedAccounts.some((a) => a.id === selectedId)) {
      setSelectedId(sortedAccounts[0].id);
    }
  }, [selectedId, sortedAccounts]);

  const toggleNode = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    chartAccounts.filter((a) => a.isGroup).forEach((a) => (next[a.id] = true));
    setExpanded(next);
  };

  const collapseAll = () => {
    setExpanded({});
  };

  const handleSelectAccount = (id: string) => {
    setSelectedId(id);
    setMode('view');
    setConfirmDelete(false);
  };

  const handleNavigate = (idx: number) => {
    if (!sortedAccounts.length) return;
    const bounded = Math.max(0, Math.min(sortedAccounts.length - 1, idx));
    handleSelectAccount(sortedAccounts[bounded].id);
  };

  const handleStartCreate = () => {
    if (!canManage) return;
    const parentCandidate =
      selectedAccount?.isGroup && selectedAccount.level < 4
        ? selectedAccount.id
        : selectedAccount?.parentId || groupAccounts[0]?.id || '';
    const parentNode = chartAccounts.find((a) => a.id === parentCandidate);
    const nextCode = parentCandidate ? suggestNextChildCode(parentCandidate) : '';
    setDraft({
      code: nextCode,
      name: '',
      nameEn: '',
      notes: '',
      branchId: defaultBranchId,
      parentId: parentCandidate,
      closingSection: parentNode ? inferClosingSection(parentNode) : 'balance_sheet',
      defaultCurrency: currency,
      accountKind: 'normal',
      aggregateAccountIds: [],
      inactive: false,
      securityLevel: 'low',
      maxLimit: '0',
      maxLimitSide: 'none',
      accountSide: 'both',
      isGroup: false,
    });
    setAggPickerSearch('');
    setConfirmDelete(false);
    setMode('create');
  };

  const handleStartEdit = () => {
    if (!canManage || !selectedAccount) return;
    setDraft(nodeToDraft(selectedAccount, defaultBranchId, currency));
    setAggPickerSearch('');
    setConfirmDelete(false);
    setMode('edit');
  };

  const handleCancel = () => {
    setMode('view');
    setAggPickerSearch('');
    setConfirmDelete(false);
    if (selectedAccount) {
      setDraft(nodeToDraft(selectedAccount, defaultBranchId, currency));
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'view' || !canManage) return;
    const parsedMax = parseFloat(draft.maxLimit);
    const isAggregate = draft.accountKind === 'aggregate';
    const isGroup =
      !isAggregate &&
      (draft.accountKind === 'group' ||
        (mode === 'edit' && Boolean(selectedAccount?.isSystem && selectedAccount?.isGroup)));
    const cleanedAggIds = isAggregate
      ? Array.from(new Set(draft.aggregateAccountIds)).filter((id) => id !== draft.id)
      : undefined;
    const saved = onSaveAccount(mode === 'create' ? 'create' : 'edit', {
      id: mode === 'edit' ? draft.id : undefined,
      parentId: isAggregate ? null : draft.parentId || null,
      code: draft.code.trim(),
      name: draft.name.trim(),
      nameEn: draft.nameEn.trim() || undefined,
      notes: draft.notes.trim() || undefined,
      branchId: isAggregate ? undefined : draft.branchId || undefined,
      closingSection: isAggregate ? 'balance_sheet' : draft.closingSection,
      defaultCurrency: draft.defaultCurrency.trim() || currency,
      accountKind: draft.accountKind,
      aggregateAccountIds: cleanedAggIds,
      active: mode === 'edit' && selectedAccount?.isSystem ? true : !draft.inactive,
      securityLevel: draft.securityLevel,
      maxLimit: isAggregate ? 0 : Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 0,
      maxLimitSide: isAggregate ? 'none' : draft.maxLimitSide,
      accountSide: draft.accountSide,
      isGroup,
    });
    if (saved) {
      setMode('view');
      setAggPickerSearch('');
      setSelectedId(saved.id);
      if (isAggregate) {
        setExpanded((prev) => ({ ...prev, __aggregate_root__: true }));
      } else if (saved.parentId) {
        setExpanded((prev) => ({ ...prev, [saved.parentId!]: true }));
      }
    }
  };

  const handleDelete = () => {
    if (!canManage || !selectedAccount || selectedAccount.isSystem) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const ok = onDeleteAccount(selectedAccount);
    setConfirmDelete(false);
    if (ok) {
      const nextFallback = sortedAccounts.find((a) => a.id !== selectedAccount.id);
      if (nextFallback) setSelectedId(nextFallback.id);
    }
  };

  const searchQ = search.trim().toLowerCase();

  const matchesOrHasMatchingChild = (node: AccountComputedNode): boolean => {
    if (!searchQ) return true;
    const selfHit =
      node.code.toLowerCase().includes(searchQ) ||
      node.name.toLowerCase().includes(searchQ) ||
      (node.nameEn || '').toLowerCase().includes(searchQ);
    if (selfHit) return true;
    return node.children.some((ch) => matchesOrHasMatchingChild(ch));
  };

  const renderTree = (nodes: AccountComputedNode[], depth = 0): React.ReactNode => {
    return nodes
      .filter((n) => matchesOrHasMatchingChild(n))
      .map((node) => {
        const isSelected = node.id === selectedAccount?.id && mode !== 'create';
        const hasKids = node.children.length > 0;
        const isExp = searchQ ? true : Boolean(expanded[node.id]);

        return (
          <div key={node.id}>
            <div
              onClick={() => handleSelectAccount(node.id)}
              style={{ paddingRight: `${10 + depth * 18}px` }}
              className={`group flex items-center gap-1.5 py-1.5 pl-2 text-xs cursor-pointer select-none border-b border-transparent transition-colors ${
                isSelected
                  ? 'bg-teal-700 text-white font-bold'
                  : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              } ${!node.active ? 'opacity-55' : ''}`}
            >
              {node.isGroup && hasKids ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleNode(node.id);
                  }}
                  aria-label={isExp ? 'طي الحساب' : 'توسيع الحساب'}
                  className={`w-4 h-4 shrink-0 inline-flex items-center justify-center rounded border text-[11px] leading-none font-bold ${
                    isSelected
                      ? 'border-white/50 text-white hover:bg-white/15'
                      : 'border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 hover:border-teal-600'
                  }`}
                >
                  {isExp ? '−' : '+'}
                </button>
              ) : (
                <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isSelected ? 'bg-white/70' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                </span>
              )}

              {node.accountKind === 'aggregate' ? (
                <Layers
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isSelected ? 'text-indigo-200' : 'text-indigo-600 dark:text-indigo-400'
                  }`}
                />
              ) : node.isGroup ? (
                isExp ? (
                  <FolderOpen
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-amber-200' : 'text-amber-500 dark:text-amber-400'
                    }`}
                  />
                ) : (
                  <Folder
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-amber-200' : 'text-amber-500 dark:text-amber-400'
                    }`}
                  />
                )
              ) : (
                <FileText
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isSelected ? 'text-teal-100' : 'text-teal-600 dark:text-teal-400'
                  }`}
                />
              )}

              <span className="truncate flex-1">
                <span className="font-mono-tabular">{node.code}</span>
                <span className={isSelected ? 'text-white/80 mx-1' : 'text-slate-400 mx-1'}>-</span>
                <span>{node.name}</span>
              </span>

              {node.accountKind === 'aggregate' && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 font-semibold ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/80'
                  }`}
                >
                  تجميعي
                </span>
              )}

              {!node.active && (
                <span
                  className={`text-[10px] px-1 rounded shrink-0 ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  معطّل
                </span>
              )}
            </div>

            {node.isGroup && hasKids && isExp && (
              <div className="relative">{renderTree(node.children, depth + 1)}</div>
            )}
          </div>
        );
      });
  };

  const isEditing = mode === 'edit' || mode === 'create';
  const parentAccObj = draft.parentId
    ? chartAccounts.find((a) => a.id === draft.parentId) || null
    : null;
  const branchObj = draft.branchId
    ? branches.find((b) => b.id === draft.branchId) || null
    : null;

  const accountById = useMemo(
    () => new Map(accountList.map((a) => [a.id, a])),
    [accountList]
  );

  const natureDisplay = getAccountNatureDisplay(
    draft.accountSide,
    mode === 'create' ? parentAccObj?.normalBalance : selectedAccount?.normalBalance
  );

  const eligibleAggregateCandidates = useMemo(() => {
    const q = aggPickerSearch.trim().toLowerCase();
    return sortedAccounts.filter((acc) => {
      if (acc.accountKind === 'aggregate') return false;
      if (draft.id && acc.id === draft.id) return false;
      if (!q) return true;
      return (
        acc.code.toLowerCase().includes(q) ||
        acc.name.toLowerCase().includes(q) ||
        (acc.nameEn || '').toLowerCase().includes(q)
      );
    });
  }, [aggPickerSearch, draft.id, sortedAccounts]);

  const aggregatePreviewTotals = useMemo(() => {
    if (draft.accountKind !== 'aggregate') {
      return { debit: 0, credit: 0, balance: 0, uniqueLeafCount: 0 };
    }
    const leafIds = new Set<string>();
    const collectLeaves = (node: AccountComputedNode) => {
      if (node.accountKind === 'aggregate') return;
      if (!node.isGroup && node.children.length === 0) {
        leafIds.add(node.id);
        return;
      }
      node.children.forEach(collectLeaves);
    };
    for (const id of draft.aggregateAccountIds) {
      const target = accountById.get(id);
      if (target) collectLeaves(target);
    }
    let debit = 0;
    let credit = 0;
    for (const lid of leafIds) {
      const leaf = accountById.get(lid);
      if (!leaf) continue;
      debit += leaf.debitTotal;
      credit += leaf.creditTotal;
    }
    const normal =
      draft.accountSide === 'debit'
        ? 'debit'
        : draft.accountSide === 'credit'
        ? 'credit'
        : selectedAccount?.normalBalance || 'debit';
    const balance = normal === 'debit' ? debit - credit : credit - debit;
    return { debit, credit, balance, uniqueLeafCount: leafIds.size };
  }, [accountById, draft.accountKind, draft.accountSide, draft.aggregateAccountIds, selectedAccount?.normalBalance]);

  const toggleAggregateAccount = (accId: string) => {
    setDraft((prev) => {
      const exists = prev.aggregateAccountIds.includes(accId);
      return {
        ...prev,
        aggregateAccountIds: exists
          ? prev.aggregateAccountIds.filter((id) => id !== accId)
          : [...prev.aggregateAccountIds, accId],
      };
    });
  };

  const moveAggregateAccount = (idx: number, dir: -1 | 1) => {
    setDraft((prev) => {
      const next = [...prev.aggregateAccountIds];
      const swapIdx = idx + dir;
      if (swapIdx < 0 || swapIdx >= next.length) return prev;
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return { ...prev, aggregateAccountIds: next };
    });
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
      {/* Main Split-Pane Layout: Right = Tree (first in RTL), Left = Account Card Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[560px]">
        {/* RIGHT PANE (in RTL): Hierarchical Tree View */}
        <div className="lg:col-span-5 xl:col-span-5 flex flex-col border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 no-print">
          {/* Tree Header & Toolbar */}
          <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
            <span className="font-bold text-xs text-slate-800 dark:text-slate-100">الحساب</span>
            <div className="flex items-center gap-1">
              {canManage && (
                <button
                  type="button"
                  onClick={handleStartCreate}
                  title="إضافة حساب جديد تحت الحساب المحدد"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}
              {canManage && (
                <button
                  type="button"
                  disabled={!selectedAccount || selectedAccount.isSystem}
                  onClick={handleDelete}
                  title="حذف الحساب المحدد"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-35"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const anyCollapsed = chartAccounts
                    .filter((a) => a.isGroup)
                    .some((a) => !expanded[a.id]);
                  if (anyCollapsed) expandAll();
                  else collapseAll();
                }}
                title="توسيع / طي الشجرة بالكامل"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onExportCsv}
                title="تصدير الشجرة CSV"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Tree Search */}
          <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث برمز الحساب أو اسمه..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5 text-xs focus:outline-none focus:border-teal-600"
              />
            </div>
          </div>

          {/* Scrollable Folder Tree */}
          <div className="flex-1 overflow-y-auto max-h-[280px] sm:max-h-[340px] lg:max-h-[600px] py-1">
            {renderTree(regularChartTree)}

            {/* Dedicated Bottom Section for Aggregate (Display-Only) Accounts */}
            <div className="mt-2 pt-2 border-t border-indigo-200/80 dark:border-indigo-900/70">
              <div
                onClick={() =>
                  setExpanded((prev) => ({
                    ...prev,
                    __aggregate_root__: !prev.__aggregate_root__,
                  }))
                }
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs cursor-pointer select-none hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 text-indigo-900 dark:text-indigo-200 font-bold"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center rounded border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-900 text-[11px] leading-none">
                    {expanded.__aggregate_root__ || searchQ ? '−' : '+'}
                  </span>
                  <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="truncate">الحسابات التجميعية</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 tabular-nums shrink-0">
                    {aggregateNodes.length}
                  </span>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextAggCode = suggestNextAggregateCode(chartAccounts.map((a) => a.code));
                      setDraft({
                        code: nextAggCode,
                        name: '',
                        nameEn: '',
                        notes: '',
                        branchId: '',
                        parentId: '',
                        closingSection: 'balance_sheet',
                        defaultCurrency: currency,
                        accountKind: 'aggregate',
                        aggregateAccountIds: [],
                        inactive: false,
                        securityLevel: 'low',
                        maxLimit: '0',
                        maxLimitSide: 'none',
                        accountSide: 'both',
                        isGroup: false,
                      });
                      setAggPickerSearch('');
                      setConfirmDelete(false);
                      setMode('create');
                      setExpanded((prev) => ({ ...prev, __aggregate_root__: true }));
                    }}
                    title="إضافة حساب تجميعي"
                    className="p-1 rounded border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950 shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                )}
              </div>

              {(expanded.__aggregate_root__ || searchQ) && (
                <div className="pr-3">
                  {aggregateNodes.filter((n) => matchesOrHasMatchingChild(n)).length === 0 ? (
                    <div className="px-4 py-2 text-[11px] text-slate-400">
                      لا توجد حسابات تجميعية بعد.
                    </div>
                  ) : (
                    renderTree(
                      aggregateNodes.filter((n) => matchesOrHasMatchingChild(n)),
                      1
                    )
                  )}
                </div>
              )}
            </div>

            {/* Closing Summary Nodes matching classic ERP tree footer */}
            <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 px-3 pb-2 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="font-semibold">00-الميزانية العمومية</span>
              </div>
              <div className="flex items-center gap-1.5 pr-4">
                <BookOpen className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>01-الأرباح والخسائر</span>
              </div>
              <div className="flex items-center gap-1.5 pr-4">
                <BookOpen className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>02-حساب المتاجرة</span>
              </div>
            </div>
          </div>
        </div>

        {/* LEFT PANE (in RTL): Account Card Form + Live Balances + Navigation */}
        <form onSubmit={handleSave} className="lg:col-span-7 xl:col-span-7 flex flex-col">
          {/* Card Header Banner */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {mode === 'create'
                  ? 'بطاقة حساب جديد'
                  : mode === 'edit'
                  ? `تعديل بطاقة الحساب: ${selectedAccount?.code || ''}`
                  : 'بطاقة بيانات الحساب'}
              </span>
              {selectedAccount?.isSystem && mode !== 'create' && (
                <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  حساب نظامي
                </span>
              )}
              {selectedAccount?.accountKind === 'aggregate' && mode !== 'create' && (
                <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  تجميعي (دفتر أستاذ موحّد)
                </span>
              )}
              <span
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded border ${natureDisplay.className}`}
                title="طبيعة الحساب المحاسبية"
              >
                طبيعة الحساب: {natureDisplay.label}
              </span>
              {mode !== 'view' && (
                <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                  {mode === 'create' ? 'وضع الإضافة' : 'وضع التعديل'}
                </span>
              )}
            </div>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {selectedAccount && mode !== 'create'
                ? selectedAccount.accountKind === 'aggregate'
                  ? `مدمج: ${(selectedAccount.aggregateAccountIds || []).length} حسابات · للعرض في دفتر الأستاذ فقط`
                  : `المستوى ${selectedAccount.level} · ${
                      selectedAccount.isGroup ? 'رئيسي (مجموعة هرمية)' : 'عادي (غير تجميعي — حركة)'
                    }`
                : 'اختر نوع الحساب وأدخل الرمز والاسم'}
            </span>
          </div>

          {/* Form Fields Body */}
          <div className="p-4 sm:p-5 space-y-3.5 text-xs flex-1">
            {/* Top Row: Account Kind | Inactive | Security Level */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start md:items-center pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="md:col-span-4 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0">
                <label className="sm:w-16 shrink-0 font-semibold text-slate-600 dark:text-slate-400">
                  نوع الحساب
                </label>
                <select
                  disabled={!isEditing || (mode === 'edit' && Boolean(selectedAccount?.isSystem))}
                  value={draft.accountKind}
                  onChange={(e) => {
                    const kind = e.target.value as AccountFormDraft['accountKind'];
                    setDraft((d) => {
                      if (kind === 'aggregate') {
                        return {
                          ...d,
                          accountKind: kind,
                          isGroup: false,
                          parentId: '',
                          branchId: '',
                          code:
                            mode === 'create'
                              ? suggestNextAggregateCode(chartAccounts.map((a) => a.code))
                              : d.code,
                        };
                      }
                      const nextCode =
                        mode === 'create' && d.accountKind === 'aggregate' && d.parentId
                          ? suggestNextChildCode(d.parentId)
                          : mode === 'create' && /^AGG-/i.test(d.code)
                          ? ''
                          : d.code;
                      return {
                        ...d,
                        accountKind: kind,
                        isGroup: kind === 'group',
                        code: nextCode,
                      };
                    });
                  }}
                  className="w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900 disabled:text-slate-600"
                >
                  <option value="normal">عادي</option>
                  <option value="group">رئيسي</option>
                  <option value="aggregate">تجميعي</option>
                  <option value="closing">ختامي</option>
                </select>
              </div>

              <div className="md:col-span-4 flex items-center md:justify-center">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={!isEditing || (mode === 'edit' && Boolean(selectedAccount?.isSystem))}
                    checked={draft.inactive}
                    onChange={(e) => setDraft((d) => ({ ...d, inactive: e.target.checked }))}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span className="font-semibold text-slate-600 dark:text-slate-400">حساب غير فعال</span>
                </label>
              </div>

              <div className="md:col-span-4 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0">
                <label className="shrink-0 font-semibold text-slate-600 dark:text-slate-400">
                  درجة السرية
                </label>
                <div className="flex-1 flex items-center gap-1.5 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${SECURITY_DOT[draft.securityLevel]}`} />
                  <select
                    disabled={!isEditing}
                    value={draft.securityLevel}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        securityLevel: e.target.value as AccountFormDraft['securityLevel'],
                      }))
                    }
                    className="w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900 disabled:text-slate-600"
                  >
                    <option value="low">منخفضة</option>
                    <option value="medium">متوسطة</option>
                    <option value="high">عالية</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Code */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <label className="sm:col-span-3 font-semibold text-slate-600 dark:text-slate-400">
                رمز الحساب
              </label>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  required
                  disabled={mode !== 'create'}
                  value={draft.code}
                  onChange={(e) => setDraft((d) => ({ ...d, code: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-mono-tabular font-bold disabled:bg-slate-50 dark:disabled:bg-slate-900"
                />
              </div>
            </div>

            {/* Arabic Name */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <label className="sm:col-span-3 font-semibold text-slate-600 dark:text-slate-400">
                اسم الحساب
              </label>
              <div className="sm:col-span-9">
                <input
                  type="text"
                  required
                  disabled={!isEditing}
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="مثال: أصول / الصندوق الرئيسي"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold disabled:bg-slate-50 dark:disabled:bg-slate-900"
                />
              </div>
            </div>

            {/* Latin / English Name */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <label className="sm:col-span-3 font-semibold text-slate-600 dark:text-slate-400">
                الاسم اللاتيني
              </label>
              <div className="sm:col-span-9">
                <input
                  type="text"
                  dir="ltr"
                  disabled={!isEditing}
                  value={draft.nameEn}
                  onChange={(e) => setDraft((d) => ({ ...d, nameEn: e.target.value }))}
                  placeholder="e.g. Assets"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-left disabled:bg-slate-50 dark:disabled:bg-slate-900"
                />
              </div>
            </div>

            {/* Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <label className="sm:col-span-3 font-semibold text-slate-600 dark:text-slate-400">
                ملاحظة
              </label>
              <div className="sm:col-span-9">
                <input
                  type="text"
                  disabled={!isEditing}
                  value={draft.notes}
                  onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                  placeholder="ملاحظات داخلية أو وصف استخدام الحساب..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                />
              </div>
            </div>

            {/* Right sub-column (Branch, Parent, Closing, Currency) + Left sub-column (Record Nav + Warning Limit box) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 pt-1">
              <div className="xl:col-span-7 space-y-2.5 min-w-0">
                {draft.accountKind === 'aggregate' ? (
                  <div className="rounded-lg border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 px-3 py-2.5 text-[11px] text-indigo-900 dark:text-indigo-200">
                    قسم مستقل: <strong>الحسابات التجميعية</strong> — للتحليل وعرض دفتر أستاذ موحّد فقط، وغير مرتبط بالقوائم الختامية أو ميزان المراجعة.
                  </div>
                ) : (
                  <>
                    {/* Branch */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-2 items-center">
                      <label className="sm:col-span-4 font-semibold text-slate-600 dark:text-slate-400">
                        الفرع
                      </label>
                      <div className="sm:col-span-8 flex items-center gap-1.5 min-w-0">
                        <select
                          disabled={!isEditing}
                          value={draft.branchId}
                          onChange={(e) => setDraft((d) => ({ ...d, branchId: e.target.value }))}
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                        >
                          <option value="">كل الفروع</option>
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                        <span
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-teal-700 dark:text-teal-400 shrink-0"
                          title={branchObj?.name || 'الفرع'}
                        >
                          <Search className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>

                    {/* Parent Account */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-2 items-center">
                      <label className="sm:col-span-4 font-semibold text-slate-600 dark:text-slate-400">
                        الحساب الأب
                      </label>
                      <div className="sm:col-span-8 flex items-center gap-1.5 min-w-0">
                        <select
                          disabled={!isEditing || (mode === 'edit' && Boolean(selectedAccount?.isSystem))}
                          value={draft.parentId}
                          onChange={(e) => {
                            const pid = e.target.value;
                            const pNode = chartAccounts.find((a) => a.id === pid);
                            setDraft((d) => ({
                              ...d,
                              parentId: pid,
                              code: mode === 'create' && pid ? suggestNextChildCode(pid) : d.code,
                              closingSection: pNode ? inferClosingSection(pNode) : d.closingSection,
                            }));
                          }}
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                        >
                          <option value="">— حساب رئيسي (مستوى أول) —</option>
                          {groupAccounts.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.code} - {g.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!parentAccObj}
                          onClick={() => parentAccObj && handleSelectAccount(parentAccObj.id)}
                          title={parentAccObj ? `الانتقال إلى ${parentAccObj.name}` : 'لا يوجد حساب أب'}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-teal-700 dark:text-teal-400 hover:bg-teal-50 disabled:opacity-40 shrink-0"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Final / Closing Statement */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-2 items-center">
                      <label className="sm:col-span-4 font-semibold text-slate-600 dark:text-slate-400">
                        الحساب الختامي
                      </label>
                      <div className="sm:col-span-8 flex items-center gap-1.5 min-w-0">
                        <select
                          disabled={!isEditing || (mode === 'edit' && Boolean(selectedAccount?.isSystem))}
                          value={draft.closingSection}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              closingSection: e.target.value as AccountFormDraft['closingSection'],
                            }))
                          }
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                        >
                          <option value="balance_sheet">{CLOSING_LABEL.balance_sheet}</option>
                          <option value="profit_loss">{CLOSING_LABEL.profit_loss}</option>
                          <option value="trading">{CLOSING_LABEL.trading}</option>
                        </select>
                        <span className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-teal-700 dark:text-teal-400 shrink-0">
                          <Search className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>

                    {/* Default Currency */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-2 items-center">
                      <label className="sm:col-span-4 font-semibold text-slate-600 dark:text-slate-400">
                        العملة الافتراضية
                      </label>
                      <div className="sm:col-span-8 flex items-center gap-1.5 min-w-0">
                        <input
                          type="text"
                          disabled={!isEditing}
                          value={draft.defaultCurrency}
                          onChange={(e) => setDraft((d) => ({ ...d, defaultCurrency: e.target.value }))}
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                        />
                        <span className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-teal-700 dark:text-teal-400 shrink-0">
                          <Search className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </>
                )}

                {/* Account Nature / Side (medin / daen / both) */}
                <div className="pt-1 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-2 items-start sm:items-center">
                    <label className="sm:col-span-4 font-semibold text-slate-600 dark:text-slate-400">
                      طبيعة الحساب
                    </label>
                    <div className="sm:col-span-8 space-y-1.5 min-w-0">
                      <select
                        disabled={!isEditing}
                        value={draft.accountSide}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            accountSide: e.target.value as AccountFormDraft['accountSide'],
                          }))
                        }
                        className="w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                      >
                        <option value="both">كلاهما (مدين ودائن)</option>
                        <option value="debit">مدين</option>
                        <option value="credit">دائن</option>
                      </select>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className={`px-2 py-0.5 rounded border font-semibold ${natureDisplay.className}`}>
                          {natureDisplay.detail}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Left Column: Record Navigator + Warning Limit Box */}
              <div className="xl:col-span-5 space-y-3">
                {/* Record Navigator (classic ERP |< < [pos] > >|) */}
                <div className="flex items-center justify-center gap-1 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 no-print">
                  <button
                    type="button"
                    disabled={selectedIndex <= 0}
                    onClick={() => handleNavigate(0)}
                    title="أول حساب"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 disabled:opacity-35"
                  >
                    <ChevronsRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selectedIndex <= 0}
                    onClick={() => handleNavigate(selectedIndex - 1)}
                    title="الحساب السابق"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 disabled:opacity-35"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-tabular font-bold text-[11px] min-w-[68px] text-center">
                    {sortedAccounts.length ? `${selectedIndex + 1} / ${sortedAccounts.length}` : '0 / 0'}
                  </span>
                  <button
                    type="button"
                    disabled={selectedIndex < 0 || selectedIndex >= sortedAccounts.length - 1}
                    onClick={() => handleNavigate(selectedIndex + 1)}
                    title="الحساب التالي"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 disabled:opacity-35"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selectedIndex < 0 || selectedIndex >= sortedAccounts.length - 1}
                    onClick={() => handleNavigate(sortedAccounts.length - 1)}
                    title="آخر حساب"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 disabled:opacity-35"
                  >
                    <ChevronsLeft className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Warning Limit Box (hidden for display-only aggregate accounts) */}
                {draft.accountKind !== 'aggregate' && (
                  <fieldset className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2.5 bg-slate-50/40 dark:bg-slate-950/30">
                    <legend className="px-2 text-[11px] font-bold text-slate-600 dark:text-slate-400">
                      تحذير
                    </legend>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 shrink-0">
                        الحد الأعلى
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        disabled={!isEditing}
                        value={draft.maxLimit}
                        onChange={(e) => setDraft((d) => ({ ...d, maxLimit: e.target.value }))}
                        className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums font-semibold text-left disabled:bg-slate-50 dark:disabled:bg-slate-900"
                      />
                    </div>
                    <div className="flex items-center justify-around pt-1">
                      {(
                        [
                          { value: 'debit', label: 'مدين' },
                          { value: 'credit', label: 'دائن' },
                          { value: 'none', label: 'بدون' },
                        ] as const
                      ).map((opt) => (
                        <label key={opt.value} className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold">
                          <input
                            type="radio"
                            name="maxLimitSide"
                            disabled={!isEditing}
                            checked={draft.maxLimitSide === opt.value}
                            onChange={() => setDraft((d) => ({ ...d, maxLimitSide: opt.value }))}
                            className="text-teal-700 focus:ring-teal-600"
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
            </div>

            {/* Aggregate Account Multi-Selector Panel */}
            {draft.accountKind === 'aggregate' && (
              <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-700 dark:text-indigo-400 shrink-0" />
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        الحسابات المدمجة في الحساب التجميعي (ترتيب دفتر الأستاذ الموحّد)
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        يُعرض كل حساب بالترتيب التالي داخل دفتر الأستاذ الموحّد مع مجاميعه الفرعية والإجمالي العام، دون ازدواج في ميزان المراجعة أو القوائم الختامية.
                      </div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 font-bold tabular-nums text-[11px]">
                    {draft.aggregateAccountIds.length} حساب محدد
                  </span>
                </div>

                {/* Selected ordered list */}
                {draft.aggregateAccountIds.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-indigo-300 dark:border-indigo-800 bg-white/70 dark:bg-slate-900/50 px-3 py-3 text-center text-[11px] text-slate-500">
                    لم يتم تحديد حسابات بعد. {isEditing ? 'ابحث بالأسفل وحدد الحسابات المطلوب دمجها.' : 'اضغط «تعديل» لاختيار الحسابات.'}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pl-0.5">
                    {draft.aggregateAccountIds.map((accId, idx) => {
                      const target = accountById.get(accId);
                      if (!target) return null;
                      return (
                        <div
                          key={accId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 h-5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold inline-flex items-center justify-center shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <span className="font-mono-tabular font-bold text-slate-500 shrink-0">
                              {target.code}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {target.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 shrink-0">
                              {target.normalBalance === 'debit' ? 'مدين' : 'دائن'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="tabular-nums text-slate-500 hidden sm:inline">
                              {formatMoney(target.balance)}
                            </span>
                            {isEditing && (
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveAggregateAccount(idx, -1)}
                                  title="نقل لأعلى"
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === draft.aggregateAccountIds.length - 1}
                                  onClick={() => moveAggregateAccount(idx, 1)}
                                  title="نقل لأسفل"
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleAggregateAccount(accId)}
                                  title="إزالة الحساب"
                                  className="p-1 rounded border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Searchable Multi-Select Checklist in Edit/Create Mode */}
                {isEditing && (
                  <div className="space-y-2 pt-1 border-t border-indigo-200/70 dark:border-indigo-900/60">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={aggPickerSearch}
                        onChange={(e) => setAggPickerSearch(e.target.value)}
                        placeholder="ابحث لإضافة أو إزالة حسابات (بالرمز أو الاسم)..."
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-3 py-1.5 text-xs focus:outline-none focus:border-indigo-600"
                      />
                    </div>
                    <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                      {eligibleAggregateCandidates.length === 0 ? (
                        <div className="p-3 text-center text-[11px] text-slate-400">
                          لا توجد حسابات مطابقة للبحث.
                        </div>
                      ) : (
                        eligibleAggregateCandidates.map((cand) => {
                          const checked = draft.aggregateAccountIds.includes(cand.id);
                          return (
                            <label
                              key={cand.id}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 cursor-pointer text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                                checked ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleAggregateAccount(cand.id)}
                                  className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                                />
                                <span className="font-mono-tabular font-bold text-slate-500 shrink-0">
                                  {cand.code}
                                </span>
                                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  {cand.name}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 shrink-0">
                                  {cand.isGroup ? 'مجموعة' : 'عادي'}
                                </span>
                              </div>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {cand.normalBalance === 'debit' ? 'مدين' : 'دائن'}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* Live Consolidated Preview */}
                {draft.aggregateAccountIds.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                      <div className="text-slate-500">مجموع المدين</div>
                      <div className="font-mono-tabular font-bold text-sky-700 dark:text-sky-400">
                        {formatMoney(aggregatePreviewTotals.debit)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                      <div className="text-slate-500">مجموع الدائن</div>
                      <div className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(aggregatePreviewTotals.credit)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                      <div className="text-slate-500">صافي الرصيد</div>
                      <div className="font-mono-tabular font-bold text-indigo-700 dark:text-indigo-300">
                        {formatMoney(aggregatePreviewTotals.balance)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Balance Summary Strip: مدين [x] - دائن [y] = الرصيد [z] + دفتر الأستاذ */}
          {selectedAccount && mode !== 'create' && (
            <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5 text-xs">
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                الحساب خاص بـ{' '}
                <span className="text-slate-900 dark:text-slate-100">
                  {selectedAccount.code} - {selectedAccount.name}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 flex sm:block items-center justify-between gap-2">
                  <div className="text-[11px] text-slate-500 font-semibold">مدين</div>
                  <div className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400 text-left mt-0.5">
                    {formatMoney(selectedAccount.debitTotal)}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 flex sm:block items-center justify-between gap-2">
                  <div className="text-[11px] text-slate-500 font-semibold">دائن</div>
                  <div className="font-mono-tabular font-bold text-rose-700 dark:text-rose-400 text-left mt-0.5">
                    {formatMoney(selectedAccount.creditTotal)}
                  </div>
                </div>
                <div className="rounded-md border border-teal-300 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 px-3 py-2 flex sm:block items-center justify-between gap-2">
                  <div className="text-[11px] text-teal-800 dark:text-teal-300 font-semibold">الرصيد</div>
                  <div className="font-mono-tabular font-black text-teal-900 dark:text-teal-200 text-left mt-0.5">
                    {formatMoney(selectedAccount.balance)}
                  </div>
                </div>
              </div>

              {selectedAccount.maxLimit &&
                selectedAccount.maxLimit > 0 &&
                selectedAccount.maxLimitSide &&
                selectedAccount.maxLimitSide !== 'none' &&
                ((selectedAccount.maxLimitSide === 'debit' && selectedAccount.debitBalance > selectedAccount.maxLimit) ||
                  (selectedAccount.maxLimitSide === 'credit' && selectedAccount.creditBalance > selectedAccount.maxLimit)) && (
                  <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                    تنبيه: تجاوز هذا الحساب الحد الأعلى ({selectedAccount.maxLimitSide === 'debit' ? 'مدين' : 'دائن'}:{' '}
                    {formatMoney(selectedAccount.maxLimit)}).
                  </div>
                )}

              <div className="no-print">
                <button
                  type="button"
                  onClick={() => onOpenLedgerForAccount(selectedAccount.id)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-teal-50 dark:hover:bg-teal-950/30 hover:border-teal-600 text-slate-800 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>دفتر الأستاذ</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom ERP Action Toolbar: جديد | تعديل | حفظ | إلغاء الأمر | حذف | طباعة | إغلاق */}
          <div className="px-3 sm:px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-start sm:justify-end gap-1.5 text-xs no-print">
            <button
              type="button"
              disabled={!canManage || isEditing}
              onClick={handleStartCreate}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-teal-50 hover:border-teal-400 dark:hover:bg-teal-950/40 font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              <span>جديد</span>
            </button>

            <button
              type="button"
              disabled={!canManage || !selectedAccount || isEditing}
              onClick={handleStartEdit}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-sky-50 hover:border-sky-400 dark:hover:bg-sky-950/40 font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <Pencil className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
              <span>تعديل</span>
            </button>

            <button
              type="submit"
              disabled={!canManage || !isEditing}
              className="px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ</span>
            </button>

            <button
              type="button"
              disabled={!isEditing}
              onClick={handleCancel}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
              <span>إلغاء الأمر</span>
            </button>

            <button
              type="button"
              disabled={!canManage || !selectedAccount || selectedAccount.isSystem || isEditing}
              onClick={handleDelete}
              className={`px-3 py-2 rounded-lg border font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 ${
                confirmDelete
                  ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{confirmDelete ? 'تأكيد الحذف' : 'حذف'}</span>
            </button>

            <button
              type="button"
              onClick={() => printDocument('شجرة الحسابات')}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              <span>طباعة</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
              <span>إغلاق</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
