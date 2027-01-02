import React from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import type { ProductVariant, Unit, VariantUnit } from '../../types/pos';
import { resolveVariantUnitPrice } from '../../utils/variantUnits';

interface VariantUnitsEditorProps {
  variant: ProductVariant;
  units: Unit[];
  decimals: number;
  formatMoney: (n: number) => string;
  onChangeUnits: (next: VariantUnit[]) => void;
}

export const VariantUnitsEditor: React.FC<VariantUnitsEditorProps> = ({
  variant,
  units,
  decimals,
  formatMoney,
  onChangeUnits,
}) => {
  const baseUnitObj = units.find((u) => u.id === variant.unitId);
  const additionalUnits = (variant.variantUnits || []).filter(
    (vu) => !vu.isBase && vu.unitId !== variant.unitId
  );
  const usedUnitIds = new Set<string>([variant.unitId, ...additionalUnits.map((u) => u.unitId)]);
  const availableNextUnit = units.find((u) => !usedUnitIds.has(u.id));

  const syncWithBase = (nextExtras: VariantUnit[]) => {
    const baseRow: VariantUnit = {
      id: `vu_base_${variant.id}`,
      variantId: variant.id,
      unitId: variant.unitId,
      conversionFactor: 1,
      priceOverride: null,
      barcode: variant.barcode || null,
      isBase: true,
      isActive: true,
      sortOrder: 0,
    };
    const normalized = nextExtras.map((row, idx) => ({
      ...row,
      variantId: variant.id,
      isBase: false,
      sortOrder: idx + 1,
    }));
    onChangeUnits([baseRow, ...normalized]);
  };

  const handleAddUnit = () => {
    const fallbackUnitId = availableNextUnit?.id || '';
    const newRow: VariantUnit = {
      id: `vu_${variant.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      variantId: variant.id,
      unitId: fallbackUnitId,
      conversionFactor: 12,
      priceOverride: null,
      barcode: null,
      isBase: false,
      isActive: true,
      sortOrder: additionalUnits.length + 1,
    };
    syncWithBase([...additionalUnits, newRow]);
  };

  const handleUpdate = (rowId: string, patch: Partial<VariantUnit>) => {
    syncWithBase(additionalUnits.map((u) => (u.id === rowId ? { ...u, ...patch } : u)));
  };

  const handleRemove = (rowId: string) => {
    syncWithBase(additionalUnits.filter((u) => u.id !== rowId));
  };

  return (
    <div
      className="rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-3 space-y-2.5"
      data-testid={`variant-units-editor-${variant.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-900 dark:text-indigo-200">
          <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>وحدات التباين (الوحدة الأساسية + وحدات إضافية)</span>
        </div>
        <button
          type="button"
          data-testid={`add-variant-unit-btn-${variant.id}`}
          onClick={handleAddUnit}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold"
        >
          <Plus className="w-3 h-3" />
          <span>إضافة وحدة</span>
        </button>
      </div>

      {/* Base Unit (Mandatory, Locked conversionFactor = 1) */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 grid grid-cols-2 sm:grid-cols-5 gap-2 items-center text-[11px]">
        <div>
          <span className="text-[10px] text-slate-400 block">الوحدة الأساسية (إلزامية)</span>
          <strong className="text-slate-900 dark:text-slate-100">{baseUnitObj?.name || '—'}</strong>
        </div>
        <div>
          <span className="text-[10px] text-slate-400 block">معامل التحويل</span>
          <span className="font-mono-tabular font-bold text-slate-700 dark:text-slate-200">1 (ثابت)</span>
        </div>
        <div>
          <span className="text-[10px] text-slate-400 block">السعر</span>
          <span className="tabular-nums font-bold text-teal-700 dark:text-teal-400">
            {formatMoney(Number(variant.price || 0))}
          </span>
        </div>
        <div className="col-span-2 sm:col-span-2">
          <span className="text-[10px] text-slate-400 block">باركود الوحدة الأساسية</span>
          <span className="font-mono-tabular text-slate-600 dark:text-slate-300" dir="ltr">
            {variant.barcode || '—'}
          </span>
        </div>
      </div>

      {/* Additional Units */}
      {additionalUnits.length > 0 && (
        <div className="space-y-2">
          {additionalUnits.map((row) => {
            const autoPrice = resolveVariantUnitPrice(
              variant,
              { isBase: false, conversionFactor: row.conversionFactor, priceOverride: null },
              decimals
            );
            const effectivePrice = resolveVariantUnitPrice(variant, row, decimals);
            return (
              <div
                key={row.id}
                className="rounded-md border border-indigo-100 dark:border-indigo-900/50 bg-white dark:bg-slate-900 p-2 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-[11px]"
              >
                <div className="sm:col-span-3">
                  <label className="block text-[10px] text-slate-500 mb-0.5">الوحدة</label>
                  <select
                    value={row.unitId}
                    onChange={(e) => handleUpdate(row.id, { unitId: e.target.value })}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                  >
                    <option value="">اختر وحدة...</option>
                    {units
                      .filter((u) => u.id !== variant.unitId)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] text-slate-500 mb-0.5">
                    عددها في 1 {baseUnitObj?.name || 'أساسية'}
                  </label>
                  <input
                    type="number"
                    min="0.0001"
                    step="any"
                    value={row.conversionFactor}
                    onChange={(e) =>
                      handleUpdate(row.id, {
                        conversionFactor: Math.max(0, parseFloat(e.target.value) || 0),
                      })
                    }
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[10px] text-slate-500 mb-0.5">
                    سعر مخصص (تلقائي: {formatMoney(autoPrice)})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder={String(autoPrice)}
                    value={row.priceOverride ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      handleUpdate(row.id, {
                        priceOverride: val === '' ? null : Math.max(0, parseFloat(val) || 0),
                      });
                    }}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                  />
                  <div className="text-[9.5px] text-teal-700 dark:text-teal-400 mt-0.5">
                    الفعلي: {formatMoney(effectivePrice)}
                  </div>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[10px] text-slate-500 mb-0.5">باركود الوحدة (اختياري)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={row.barcode ?? ''}
                    onChange={(e) =>
                      handleUpdate(row.id, {
                        barcode: e.target.value.trim() || null,
                      })
                    }
                    placeholder="باركود فريد"
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-mono-tabular"
                  />
                </div>

                <div className="sm:col-span-1 flex justify-end pb-1">
                  <button
                    type="button"
                    onClick={() => handleRemove(row.id)}
                    aria-label="حذف الوحدة"
                    className="p-1.5 rounded border border-rose-200 dark:border-rose-900/60 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
