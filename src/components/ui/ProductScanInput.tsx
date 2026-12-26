import React, { useId, useMemo, useRef, useState } from 'react';
import { Barcode, Camera, CornerDownLeft, Search } from 'lucide-react';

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
  onSelect: (option: ProductScanOption) => void;
  onNotFound?: (query: string) => void;
  onOpenCamera?: () => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
}

const normalize = (s?: string) => (s || '').trim().toLowerCase();

export const ProductScanInput: React.FC<ProductScanInputProps> = ({
  options,
  onSelect,
  onNotFound,
  onOpenCamera,
  placeholder = 'امسح الباركود أو اكتب اسم الصنف / SKU لإضافته فوراً (Enter)...',
  disabled = false,
  className = '',
  autoFocus = false,
}) => {
  const datalistId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [value, setValue] = useState('');

  // Build unique display tokens for native browser <datalist> autocomplete (no DOM list underneath)
  const { entries, tokenMap } = useMemo(() => {
    const map = new Map<string, ProductScanOption>();
    const usedTokens = new Map<string, number>();

    const built = options.map((opt) => {
      const cleanVariant =
        opt.variantName &&
        opt.variantName !== 'افتراضي' &&
        opt.variantName !== 'أساسي'
          ? ` — ${opt.variantName}`
          : '';
      const codeTag = opt.barcode || opt.sku || opt.pluCode || '';
      const baseToken = `${opt.productName}${cleanVariant}${codeTag ? ` [${codeTag}]` : ''}`;
      const count = (usedTokens.get(baseToken) || 0) + 1;
      usedTokens.set(baseToken, count);
      const token = count > 1 ? `${baseToken} #${count}` : baseToken;
      const metaParts = [opt.stockLabel, opt.priceLabel].filter(Boolean);
      const label = metaParts.length > 0 ? metaParts.join(' · ') : undefined;
      map.set(token.toLowerCase(), opt);
      return { opt, token, label };
    });

    return { entries: built, tokenMap: map };
  }, [options]);

  const tryCommitQuery = (raw: string): boolean => {
    const q = normalize(raw);
    if (!q) return false;

    // 1. Exact native datalist token match
    const byToken = tokenMap.get(q);
    if (byToken && !byToken.disabled) {
      onSelect(byToken);
      setValue('');
      return true;
    }

    // 2. Exact barcode / SKU / PLU match (hardware scanner flow)
    const exactCode = options.find(
      (opt) =>
        !opt.disabled &&
        (normalize(opt.barcode) === q ||
          normalize(opt.sku) === q ||
          normalize(opt.pluCode) === q)
    );
    if (exactCode) {
      onSelect(exactCode);
      setValue('');
      return true;
    }

    // 3. Exact full name / combined name match
    const exactName = options.filter((opt) => {
      if (opt.disabled) return false;
      const pName = normalize(opt.productName);
      const combined = normalize(
        `${opt.productName}${opt.variantName ? ` ${opt.variantName}` : ''}`
      );
      return pName === q || combined === q;
    });
    if (exactName.length === 1) {
      onSelect(exactName[0]);
      setValue('');
      return true;
    }

    // 4. Single fuzzy match across name/variant/code
    const fuzzy = options.filter((opt) => {
      if (opt.disabled) return false;
      const hay = normalize(
        `${opt.productName} ${opt.variantName || ''} ${opt.barcode || ''} ${opt.sku || ''} ${opt.pluCode || ''}`
      );
      return hay.includes(q);
    });
    if (fuzzy.length === 1) {
      onSelect(fuzzy[0]);
      setValue('');
      return true;
    }

    return false;
  };

  const handleChange = (nextVal: string) => {
    setValue(nextVal);
    // Browser datalist click sets exact token immediately
    const matched = tokenMap.get(normalize(nextVal));
    if (matched && !matched.disabled) {
      onSelect(matched);
      setValue('');
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleSubmitQuery = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const committed = tryCommitQuery(trimmed);
    if (!committed) {
      onNotFound?.(trimmed);
    } else {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  return (
    <div className={`relative flex items-center gap-1.5 ${className}`}>
      <div className="relative flex-1 flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-600/20 transition-colors">
        <span className="pr-3 pl-1.5 text-slate-400 flex items-center shrink-0 pointer-events-none">
          <Barcode className="w-4 h-4 text-teal-700 dark:text-teal-400" />
        </span>
        <input
          ref={inputRef}
          type="text"
          list={datalistId}
          autoFocus={autoFocus}
          disabled={disabled}
          value={value}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleSubmitQuery();
            } else if (e.key === 'Escape' && value) {
              e.preventDefault();
              setValue('');
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className="w-full py-2 pl-2 bg-transparent text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          disabled={disabled || !value.trim()}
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

      <datalist id={datalistId}>
        {entries.map((entry, idx) => (
          <option
            key={`${entry.opt.productId}_${entry.opt.variantId}_${idx}`}
            value={entry.token}
            label={entry.label}
          />
        ))}
      </datalist>
    </div>
  );
};
