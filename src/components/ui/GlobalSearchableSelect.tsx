import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Search, X } from 'lucide-react';

interface SelectOptionItem {
  value: string;
  label: string;
  group?: string;
  disabled: boolean;
  index: number;
}

interface ActiveSelectState {
  element: HTMLSelectElement;
  options: SelectOptionItem[];
  selectedValue: string;
  rect: DOMRect;
  placeholder: string;
}

/**
 * Normalize Arabic and Latin text for forgiving fuzzy search:
 * - Removes Arabic diacritics (tashkeel) and tatweel
 * - Normalizes أ/إ/آ -> ا, ة -> ه, ى -> ي, ؤ -> و, ئ -> ي
 * - Lowercases and collapses whitespace
 */
function normalizeSearchText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function readOptionsFromSelect(selectEl: HTMLSelectElement): SelectOptionItem[] {
  const items: SelectOptionItem[] = [];
  let idx = 0;

  const pushOption = (opt: HTMLOptionElement, groupLabel?: string) => {
    items.push({
      value: opt.value,
      label: (opt.textContent || opt.label || opt.value || '').trim(),
      group: groupLabel,
      disabled: opt.disabled,
      index: idx++,
    });
  };

  Array.from(selectEl.children).forEach((child) => {
    if (child.tagName === 'OPTGROUP') {
      const grp = child as HTMLOptGroupElement;
      const grpLabel = grp.label || '';
      Array.from(grp.children).forEach((optChild) => {
        if (optChild.tagName === 'OPTION') {
          const opt = optChild as HTMLOptionElement;
          pushOption(
            {
              value: opt.value,
              textContent: opt.textContent,
              label: opt.label,
              disabled: grp.disabled || opt.disabled,
            } as HTMLOptionElement,
            grpLabel
          );
        }
      });
    } else if (child.tagName === 'OPTION') {
      pushOption(child as HTMLOptionElement);
    }
  });

  return items;
}

function isEnhanceableSelect(target: EventTarget | null): HTMLSelectElement | null {
  if (!(target instanceof HTMLSelectElement)) return null;
  if (target.disabled || target.multiple) return null;
  if (target.size && target.size > 1) return null;
  if (target.dataset.nativeSelect === 'true') return null;
  return target;
}

function commitNativeSelectValue(selectEl: HTMLSelectElement, nextValue: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(selectEl, nextValue);
  } else {
    selectEl.value = nextValue;
  }
  selectEl.dispatchEvent(new Event('input', { bubbles: true }));
  selectEl.dispatchEvent(new Event('change', { bubbles: true }));
}

function getLabelForSelect(selectEl: HTMLSelectElement): string {
  const ariaLabel = selectEl.getAttribute('aria-label');
  if (ariaLabel?.trim()) return ariaLabel.trim();
  if (selectEl.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(selectEl.id)}"]`);
    if (lbl?.textContent?.trim()) return lbl.textContent.trim();
  }
  const title = selectEl.getAttribute('title');
  if (title?.trim()) return title.trim();
  return 'ابحث داخل القائمة...';
}

export const GlobalSearchableSelect: React.FC = () => {
  const [active, setActive] = useState<ActiveSelectState | null>(null);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [popoverPos, setPopoverPos] = useState<{
    placement: 'below' | 'above';
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({
    placement: 'below',
    top: 0,
    left: 0,
    width: 260,
    maxHeight: 280,
  });

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const activeSelectRef = useRef<HTMLSelectElement | null>(null);
  const activeOptionsCountRef = useRef<number>(0);

  const closePopover = useCallback((refocusSelect = false) => {
    const prevSelect = activeSelectRef.current;
    activeSelectRef.current = null;
    activeOptionsCountRef.current = 0;
    setActive(null);
    setQuery('');
    setHighlightIdx(0);
    if (refocusSelect && prevSelect && prevSelect.isConnected) {
      prevSelect.focus({ preventScroll: true });
    }
  }, []);

  const updatePosition = useCallback((selectEl: HTMLSelectElement, optionsCountOverride?: number) => {
    if (!selectEl.isConnected) {
      closePopover(false);
      return;
    }
    const rect = selectEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 4;

    // Close cleanly if the trigger scrolled completely out of view
    if (rect.bottom < -40 || rect.top > vh + 40 || (rect.width === 0 && rect.height === 0)) {
      closePopover(false);
      return;
    }

    const desiredWidth = Math.min(Math.max(rect.width, 220), vw - margin * 2, 460);
    const isRtl = getComputedStyle(selectEl).direction === 'rtl';

    // Horizontal alignment anchored to the trigger edge matching document direction
    let left = isRtl ? rect.right - desiredWidth : rect.left;
    if (left + desiredWidth > vw - margin) left = vw - desiredWidth - margin;
    if (left < margin) left = margin;

    const headerHeight = 46;
    const count = Math.max(1, optionsCountOverride ?? activeOptionsCountRef.current ?? 6);
    const estimatedContentHeight = Math.min(count * 34 + headerHeight + 10, 326);

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;

    // Open below whenever the menu fits cleanly, or there is comfortable room, or below >= above
    const placement: 'below' | 'above' =
      spaceBelow >= estimatedContentHeight || spaceBelow >= 200 || spaceBelow >= spaceAbove ? 'below' : 'above';

    const availableSpace = Math.max(110, placement === 'below' ? spaceBelow : spaceAbove);
    const maxListHeight = Math.max(72, Math.min(280, availableSpace - headerHeight - 8));

    if (placement === 'below') {
      setPopoverPos({
        placement: 'below',
        top: Math.max(margin, rect.bottom + gap),
        left,
        width: desiredWidth,
        maxHeight: maxListHeight,
      });
    } else {
      // Anchor by bottom edge so the popover ALWAYS kisses the top of the select regardless of option count
      setPopoverPos({
        placement: 'above',
        bottom: Math.max(margin, vh - rect.top + gap),
        left,
        width: desiredWidth,
        maxHeight: maxListHeight,
      });
    }
  }, [closePopover]);

  const openForSelect = useCallback(
    (selectEl: HTMLSelectElement) => {
      const options = readOptionsFromSelect(selectEl);
      if (options.length === 0) return;

      activeSelectRef.current = selectEl;
      activeOptionsCountRef.current = options.length;
      const currentValue = selectEl.value;
      const selectedOptionIdx = options.findIndex((o) => o.value === currentValue && !o.disabled);

      setActive({
        element: selectEl,
        options,
        selectedValue: currentValue,
        rect: selectEl.getBoundingClientRect(),
        placeholder: getLabelForSelect(selectEl),
      });
      setQuery('');
      setHighlightIdx(selectedOptionIdx >= 0 ? selectedOptionIdx : 0);
      updatePosition(selectEl, options.length);
    },
    [updatePosition]
  );

  const filteredOptions = useMemo(() => {
    if (!active) return [];
    const normQ = normalizeSearchText(query);
    if (!normQ) return active.options;
    const tokens = normQ.split(' ').filter(Boolean);
    return active.options.filter((opt) => {
      const hay = normalizeSearchText(`${opt.label} ${opt.group || ''} ${opt.value}`);
      return tokens.every((t) => hay.includes(t));
    });
  }, [active, query]);

  const selectOption = useCallback(
    (opt: SelectOptionItem) => {
      const selectEl = activeSelectRef.current;
      if (!selectEl || opt.disabled) return;
      if (selectEl.value !== opt.value) {
        commitNativeSelectValue(selectEl, opt.value);
      }
      closePopover(true);
    },
    [closePopover]
  );

  // Global capture listeners to intercept native <select> dropdowns everywhere
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && popoverRef.current.contains(e.target as Node)) {
        return;
      }
      const selectEl = isEnhanceableSelect(e.target);
      if (selectEl) {
        // Only intercept primary mouse button clicks
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (activeSelectRef.current === selectEl) {
          closePopover(false);
        } else {
          selectEl.focus({ preventScroll: true });
          openForSelect(selectEl);
        }
        return;
      }
      if (activeSelectRef.current) {
        closePopover(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (popoverRef.current && popoverRef.current.contains(e.target as Node)) {
        return;
      }
      const selectEl = isEnhanceableSelect(e.target);
      if (!selectEl) return;

      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'F4') {
        e.preventDefault();
        e.stopPropagation();
        openForSelect(selectEl);
      }
    };

    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [closePopover, openForSelect]);

  // Keep popover anchored on scroll/resize/visualViewport changes
  useEffect(() => {
    if (!active) return;
    const handleReposition = (ev?: Event) => {
      if (ev && popoverRef.current && ev.target instanceof Node && popoverRef.current.contains(ev.target)) {
        return;
      }
      if (activeSelectRef.current) {
        updatePosition(activeSelectRef.current);
      }
    };
    const rafId = window.requestAnimationFrame(() => handleReposition());
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', handleReposition);
    vv?.addEventListener('scroll', handleReposition);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      vv?.removeEventListener('resize', handleReposition);
      vv?.removeEventListener('scroll', handleReposition);
    };
  }, [active, updatePosition]);

  // Auto-focus search input whenever popover opens
  useEffect(() => {
    if (!active) return;
    const id = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [active]);

  // Clamp highlight index when filtered results change
  useEffect(() => {
    if (!active) return;
    setHighlightIdx((prev) => {
      if (filteredOptions.length === 0) return 0;
      if (prev >= filteredOptions.length) return 0;
      if (filteredOptions[prev]?.disabled) {
        const firstEnabled = filteredOptions.findIndex((o) => !o.disabled);
        return firstEnabled >= 0 ? firstEnabled : 0;
      }
      return prev;
    });
  }, [active, filteredOptions]);

  // Keep highlighted option visible ONLY inside the popover's own list (never scroll the outer page!)
  useEffect(() => {
    if (!active) return;
    const container = listRef.current;
    const item = activeItemRef.current;
    if (!container || !item) return;
    const itemTop = item.offsetTop;
    const itemBottom = itemTop + item.offsetHeight;
    if (itemTop < container.scrollTop) {
      container.scrollTop = itemTop;
    } else if (itemBottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = itemBottom - container.clientHeight;
    }
  }, [highlightIdx, active]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePopover(true);
      return;
    }
    if (e.key === 'Tab') {
      closePopover(false);
      return;
    }
    if (filteredOptions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      let next = highlightIdx;
      for (let i = 0; i < filteredOptions.length; i++) {
        next = (next + 1) % filteredOptions.length;
        if (!filteredOptions[next].disabled) break;
      }
      setHighlightIdx(next);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      let prev = highlightIdx;
      for (let i = 0; i < filteredOptions.length; i++) {
        prev = (prev - 1 + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[prev].disabled) break;
      }
      setHighlightIdx(prev);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const target = filteredOptions[highlightIdx] || filteredOptions.find((o) => !o.disabled);
      if (target && !target.disabled) {
        selectOption(target);
      }
    }
  };

  if (!active || typeof document === 'undefined') return null;

  let lastGroup: string | undefined;

  return createPortal(
    <div
      ref={popoverRef}
      dir="rtl"
      role="dialog"
      aria-label="قائمة منسدلة قابلة للبحث"
      className="fixed z-[9999] rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl shadow-slate-900/20 overflow-hidden flex flex-col"
      style={{
        ...(popoverPos.placement === 'below'
          ? { top: `${popoverPos.top ?? 0}px` }
          : { bottom: `${popoverPos.bottom ?? 0}px` }),
        left: `${popoverPos.left}px`,
        width: `${popoverPos.width}px`,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Search Header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
        <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightIdx(0);
          }}
          onKeyDown={handleSearchKeyDown}
          placeholder={
            active.placeholder === 'ابحث داخل القائمة...'
              ? 'ابحث داخل القائمة...'
              : `بحث: ${active.placeholder}`
          }
          className="w-full bg-transparent text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              searchInputRef.current?.focus({ preventScroll: true });
            }}
            className="p-0.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            title="مسح البحث"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="text-[10px] font-bold tabular-nums text-slate-400 shrink-0">
            {filteredOptions.length}
          </span>
        )}
      </div>

      {/* Options List */}
      <div
        ref={listRef}
        className="relative overflow-y-auto py-1 divide-y divide-transparent"
        style={{ maxHeight: `${popoverPos.maxHeight}px` }}
      >
        {filteredOptions.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            لا توجد نتائج مطابقة للبحث «{query}»
          </div>
        ) : (
          filteredOptions.map((opt, idx) => {
            const showGroupHeader = opt.group && opt.group !== lastGroup;
            lastGroup = opt.group;
            const isSelected = opt.value === active.selectedValue;
            const isHighlighted = idx === highlightIdx;

            return (
              <React.Fragment key={`${opt.index}-${opt.value}`}>
                {showGroupHeader && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-bold text-slate-400 dark:text-slate-500 select-none">
                    {opt.group}
                  </div>
                )}
                <button
                  ref={isHighlighted ? activeItemRef : undefined}
                  type="button"
                  disabled={opt.disabled}
                  onMouseEnter={() => {
                    if (!opt.disabled) setHighlightIdx(idx);
                  }}
                  onClick={() => selectOption(opt)}
                  className={`w-full text-right px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors ${
                    opt.disabled
                      ? 'opacity-45 cursor-not-allowed text-slate-400'
                      : isHighlighted
                      ? 'bg-teal-600/12 dark:bg-teal-500/20 text-teal-900 dark:text-teal-200 font-semibold'
                      : isSelected
                      ? 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span className="truncate">{opt.label || '(بدون نص)'}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />}
                </button>
              </React.Fragment>
            );
          })
        )}
      </div>
    </div>,
    document.body
  );
};
