import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  keywords?: string;
  disabled?: boolean;
}

interface SearchablePickerProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  required?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  error?: boolean;
  clearable?: boolean;
  onQuickAdd?: () => void;
  quickAddLabel?: string;
  className?: string;
}

export const SearchablePicker: React.FC<SearchablePickerProps> = ({
  options,
  value,
  onChange,
  label,
  required = false,
  placeholder = 'ابحث واختر...',
  searchPlaceholder = 'اكتب للبحث...',
  emptyText = 'لا توجد نتائج مطابقة',
  disabled = false,
  error = false,
  clearable = true,
  onQuickAdd,
  quickAddLabel = 'إضافة جديد',
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const hay = `${o.label} ${o.sublabel || ''} ${o.badge || ''} ${o.keywords || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    document.addEventListener('mousedown', onDocClick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [open]);

  const handleSelect = (opt: SearchableOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      setQuery('');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((idx) => Math.min(Math.max(filtered.length - 1, 0), idx + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((idx) => Math.max(0, idx - 1));
    } else if (e.key === 'Enter' && filtered[highlightIdx]) {
      e.preventDefault();
      handleSelect(filtered[highlightIdx]);
    }
  };

  return (
    <div ref={containerRef} data-dropdown-open={open ? 'true' : undefined} className={`relative ${open ? 'z-[60]' : ''} ${className}`}>
      {label && (
        <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
          {label}
          {required && <span className="text-rose-500 mr-0.5">*</span>}
        </label>
      )}
      <div
        role="combobox"
        aria-expanded={open}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!open && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`w-full rounded-xl border px-3 py-2 bg-white dark:bg-slate-950 flex items-center justify-between gap-2 text-xs transition-colors ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-slate-200 dark:border-slate-800'
            : 'cursor-pointer hover:border-teal-600/70'
        } ${
          error
            ? 'border-rose-400 dark:border-rose-700'
            : open
            ? 'border-teal-600 ring-2 ring-teal-600/20'
            : 'border-slate-300 dark:border-slate-700'
        }`}
      >
        <div className="flex-1 min-w-0 flex items-center gap-2 text-right">
          {selectedOption ? (
            <div className="min-w-0 flex-1">
              <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                {selectedOption.label}
              </div>
              {selectedOption.sublabel && (
                <div className="text-[10px] text-slate-500 truncate">
                  {selectedOption.sublabel}
                </div>
              )}
            </div>
          ) : (
            <span className="text-slate-400 truncate inline-flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 shrink-0" />
              {placeholder}
            </span>
          )}
          {selectedOption?.badge && (
            <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
              {selectedOption.badge}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {clearable && value && !disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700"
              aria-label="مسح الاختيار"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
      </div>

      {open && (
        <div className="absolute z-[60] left-0 right-0 mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30"
              />
            </div>
            {onQuickAdd && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onQuickAdd();
                }}
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-bold hover:bg-teal-800 inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>{quickAddLabel}</span>
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-50 dark:divide-slate-800/60">
            {filtered.length === 0 ? (
              <div className="py-5 px-3 text-center text-[11px] text-slate-500">
                {emptyText}
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={opt.disabled}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(opt)}
                    className={`w-full px-3 py-2 text-right flex items-center justify-between gap-2 text-xs transition-colors ${
                      opt.disabled
                        ? 'opacity-45 cursor-not-allowed'
                        : isHighlighted
                        ? 'bg-teal-50 dark:bg-teal-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {opt.label}
                      </div>
                      {opt.sublabel && (
                        <div className="text-[10px] text-slate-500 truncate mt-0.5">
                          {opt.sublabel}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {opt.badge && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                          {opt.badge}
                        </span>
                      )}
                      {isSelected && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
