import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Barcode, Camera, CornerDownLeft, Search } from 'lucide-react';
import {
  DEFAULT_PRODUCT_SEARCH_LIMIT,
  DEFAULT_SCALE_BARCODE_PREFIXES,
  resolveExactScanOption,
  searchRankedOptions,
} from '../../utils/productSearch';

export interface ProductScanOption {
  productId: string;
  variantId: string;
  productName: string;
  variantName?: string;
  barcode?: string;
  sku?: string;
  pluCode?: string;
  priceLabel?: string;
  stockLabel?: string;
  disabled?: boolean;
}

interface ProductScanInputProps {
  options: ProductScanOption[];
  onSelect: (option: ProductScanOption, meta?: { weightKg?: number }) => void;
  onNotFound?: (query: string) => void;
  onOpenCamera?: () => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
  maxResults?: number;
  scalePrefixes?: string[];
}

function renderHighlighted(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || !text) return text;
  const lower = text.toLowerCase();
  const idx = lower.indexOf(q.toLowerCase());
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  return (
    <>
      {before}
      <mark className="bg-amber-200/80 dark:bg-amber-500/30 text-inherit rounded px-0.5">
        {match}
      </mark>
      {after}
    </>
  );
}

export const ProductScanInput: React.FC<ProductScanInputProps> = ({
  options,
  onSelect,
  onNotFound,
  onOpenCamera,
  placeholder = 'امسح الباركود أو اكتب اسم الصنف / SKU لإضافته فوراً (Enter)...',
  disabled = false,
  className = '',
  autoFocus = false,
  maxResults = DEFAULT_PRODUCT_SEARCH_LIMIT,
  scalePrefixes = DEFAULT_SCALE_BARCODE_PREFIXES,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [visibleLimit, setVisibleLimit] = useState(maxResults);
  const [notFoundMsg, setNotFoundMsg] = useState('');

  useEffect(() => {
    setVisibleLimit(maxResults);
  }, [value, maxResults]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHighlightIdx(-1);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const trimmed = value.trim();
  const { items: rankedItems, totalMatches, hasMore } = useMemo(
    () => searchRankedOptions(options, trimmed, visibleLimit),
    [options, trimmed, visibleLimit]
  );

  const commitSelection = (opt: ProductScanOption, weightKg?: number) => {
    if (opt.disabled) return;
    onSelect(opt, weightKg !== undefined ? { weightKg } : undefined);
    setValue('');
    setOpen(false);
    setHighlightIdx(-1);
    setNotFoundMsg('');
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleSubmitQuery = () => {
    if (!trimmed) return;

    // 1) Hardware barcode / SKU / PLU / EAN-13 scale barcode takes immediate priority (no dropdown needed)
    const exactScan = resolveExactScanOption(options, trimmed, scalePrefixes);
    if (exactScan && !exactScan.option.disabled) {
      commitSelection(exactScan.option, exactScan.weightKg);
      return;
    }

    // 2) Explicitly highlighted row from Arrow keys
    if (open && highlightIdx >= 0 && rankedItems[highlightIdx] && !rankedItems[highlightIdx].disabled) {
      commitSelection(rankedItems[highlightIdx]);
      return;
    }

    // 3) Single unambiguous enabled match
    const enabledMatches = rankedItems.filter((opt) => !opt.disabled);
    if (totalMatches === 1 && enabledMatches.length === 1) {
      commitSelection(enabledMatches[0]);
      return;
    }

    // 4) Multiple matches -> keep capped dropdown open for user selection
    if (totalMatches > 1) {
      setOpen(true);
      setNotFoundMsg('');
      return;
    }

    // 5) Not found -> clear feedback, never add a wrong item
    setOpen(false);
    setNotFoundMsg(`لم يتم العثور على "${trimmed}"`);
    onNotFound?.(trimmed);
  };

  const showDropdown = open && Boolean(trimmed);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center gap-1.5">
        <div className="relative flex-1 flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-600/20 transition-colors">
          <span className="pr-3 pl-1.5 text-slate-400 flex items-center shrink-0 pointer-events-none">
            <Barcode className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          </span>
          <input
            ref={inputRef}
            type="text"
            autoFocus={autoFocus}
            disabled={disabled}
            value={value}
            autoComplete="off"
            onChange={(e) => {
              const next = e.target.value;
              setValue(next);
              setNotFoundMsg('');
              setHighlightIdx(-1);
              setOpen(Boolean(next.trim()));
            }}
            onFocus={() => {
              if (trimmed) setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                if (!trimmed) return;
                e.preventDefault();
                setOpen(true);
                setHighlightIdx((idx) => Math.min(Math.max(rankedItems.length - 1, 0), idx + 1));
              } else if (e.key === 'ArrowUp') {
                if (!showDropdown) return;
                e.preventDefault();
                setHighlightIdx((idx) => Math.max(0, idx - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmitQuery();
              } else if (e.key === 'Escape') {
                if (showDropdown) {
                  e.preventDefault();
                  setOpen(false);
                  setHighlightIdx(-1);
                } else if (value) {
                  e.preventDefault();
                  setValue('');
                  setNotFoundMsg('');
                }
              }
            }}
            placeholder={placeholder}
            aria-label={placeholder}
            aria-expanded={showDropdown}
            role="combobox"
            className="w-full py-2 pl-2 bg-transparent text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            disabled={disabled || !trimmed}
            onClick={handleSubmitQuery}
            title="إضافة الصنف"
            className="shrink-0 m-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
          >
            <Search className="w-3 h-3" />
            <span className="hidden sm:inline">إضافة</span>
            <CornerDownLeft className="w-3 h-3 opacity-80" />
          </button>
        </div>

        {onOpenCamera && (
          <button
            type="button"
            disabled={disabled}
            onClick={onOpenCamera}
            title="مسح الباركود بالكاميرا"
            aria-label="مسح الباركود بالكاميرا"
            className="shrink-0 p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-400 text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-colors"
          >
            <Camera className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Inline Not Found Feedback */}
      {notFoundMsg && !showDropdown && (
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{notFoundMsg}</span>
        </div>
      )}

      {/* Capped Relevance-Ranked Search Dropdown (never renders when input is empty) */}
      {showDropdown && (
        <div
          role="listbox"
          className="absolute z-[70] left-0 right-0 mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
        >
          {rankedItems.length === 0 ? (
            <div className="py-4 px-3 text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span>لا توجد أصناف مطابقة لـ &quot;{trimmed}&quot;</span>
            </div>
          ) : (
            <>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {rankedItems.map((opt, idx) => {
                  const isHighlighted = idx === highlightIdx;
                  const cleanVariant =
                    opt.variantName && opt.variantName !== 'افتراضي' && opt.variantName !== 'أساسي'
                      ? opt.variantName
                      : '';
                  const codeParts = [opt.barcode, opt.sku && opt.sku !== opt.barcode ? opt.sku : '', opt.pluCode ? `PLU:${opt.pluCode}` : ''].filter((s): s is string => Boolean(s));
                  return (
                    <button
                      key={`${opt.productId}_${opt.variantId}_${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => commitSelection(opt)}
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
                          {renderHighlighted(opt.productName, trimmed)}
                          {cleanVariant && (
                            <span className="font-medium text-slate-500 mr-1.5">
                              — {renderHighlighted(cleanVariant, trimmed)}
                            </span>
                          )}
                        </div>
                        {codeParts.length > 0 && (
                          <div className="text-[10px] text-slate-500 font-mono-tabular truncate mt-0.5">
                            {codeParts.map((part, i) => (
                              <React.Fragment key={i}>
                                {i > 0 && ' · '}
                                {renderHighlighted(part, trimmed)}
                              </React.Fragment>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10px] tabular-nums">
                        {opt.stockLabel && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                            {opt.stockLabel}
                          </span>
                        )}
                        {opt.priceLabel && (
                          <span className="px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 font-bold">
                            {opt.priceLabel}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {(hasMore || trimmed.length === 1) && (
                <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/70 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    عرض {rankedItems.length} من أصل {totalMatches} نتيجة
                    {trimmed.length === 1 ? ' — اكتب أكثر لتضييق النتائج' : ''}
                  </span>
                  {hasMore && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setVisibleLimit((prev) => prev + maxResults);
                      }}
                      className="text-teal-700 dark:text-teal-400 font-bold hover:underline whitespace-nowrap"
                    >
                      عرض المزيد
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
