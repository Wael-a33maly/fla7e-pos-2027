import React, { useState } from 'react';
import { Eye, Save } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type {
  InvoicePrintModeOption,
  PrintPageMargins,
  PrintPreferences,
  SheetPrintModeOption,
  TenantSettings,
} from '../../types/pos';
import { resolveEffectivePrintPreferences, sanitizePrintPreferences } from '../../utils/invoicePrintA4';

interface PrintPreferencesPanelProps {
  settingsForm: TenantSettings;
  onChangeSettings: (next: TenantSettings) => void;
  onPreviewCategory?: (category: 'cash' | 'credit' | 'cash_collection') => void;
}

const MODE_OPTIONS_ALL: Array<{ value: InvoicePrintModeOption; label: string }> = [
  { value: 'thermal', label: 'حراري (Thermal)' },
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'dot_matrix', label: 'Dot-Matrix (Letter)' },
];

const MODE_OPTIONS_SHEET: Array<{ value: SheetPrintModeOption; label: string }> = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'dot_matrix', label: 'Dot-Matrix (Letter)' },
];

export const PrintPreferencesPanel: React.FC<PrintPreferencesPanelProps> = ({
  settingsForm,
  onChangeSettings,
  onPreviewCategory,
}) => {
  const { currentTenant, currentUser, updateTenantSettings, notifyToast } = usePos();
  const [saving, setSaving] = useState(false);

  const prefs = resolveEffectivePrintPreferences(settingsForm);

  const buildNextSettings = (next: PrintPreferences): TenantSettings => {
    const clean = sanitizePrintPreferences(next);
    return {
      ...settingsForm,
      printPreferences: clean,
      printMargins: { ...clean.marginsMm },
      defaultPrintFormat: clean.cash === 'thermal' ? 'thermal' : 'a4',
      defaultInvoicePaper: clean.cash === 'dot_matrix' ? 'letter' : clean.cash,
      paperSize:
        clean.credit === 'letter' || clean.credit === 'dot_matrix'
          ? 'letter'
          : clean.credit === 'a4'
          ? 'a4'
          : settingsForm.paperSize,
    };
  };

  const updatePrefs = (next: PrintPreferences) => {
    onChangeSettings(buildNextSettings(next));
  };

  const updateMargin = (side: keyof PrintPageMargins, raw: string) => {
    const num = Math.max(0, Math.min(40, Number(raw) || 0));
    updatePrefs({
      ...prefs,
      marginsMm: {
        ...prefs.marginsMm,
        [side]: num,
      },
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const sid = localStorage.getItem('mizan_session_id') || '';
      const res = await fetch('/api/v1/settings/print-preferences', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant-ID': currentTenant.id,
          ...(currentUser?.id && sid ? { 'X-User-ID': currentUser.id, 'X-Session-ID': sid } : {}),
        },
        body: JSON.stringify({ printPreferences: prefs }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        const nextSettings = buildNextSettings(sanitizePrintPreferences(json.printPreferences));
        onChangeSettings(nextSettings);
        updateTenantSettings({
          ...currentTenant,
          settings: nextSettings,
        });
        notifyToast('success', 'تم حفظ تفضيلات الطباعة والهوامش بنجاح.');
      } else {
        notifyToast('error', json.message || 'تعذر حفظ تفضيلات الطباعة.');
      }
    } catch {
      notifyToast('error', 'تعذر الاتصال بالخادم لحفظ تفضيلات الطباعة.');
    } finally {
      setSaving(false);
    }
  };

  const rows: Array<{
    key: 'cash' | 'credit' | 'cash_collection';
    label: string;
    note: string;
    allowThermal: boolean;
  }> = [
    { key: 'cash', label: 'فاتورة نقدية (cash)', note: 'الافتراضي: حراري', allowThermal: true },
    { key: 'credit', label: 'فاتورة آجلة (credit)', note: 'ورقي رسمي فقط · الافتراضي: A4', allowThermal: false },
    { key: 'cash_collection', label: 'تحت التحصيل (cash_collection)', note: 'ورقي رسمي فقط · الافتراضي: A4', allowThermal: false },
  ];

  return (
    <div
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 no-print"
      data-testid="print-preferences-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
            تفضيلات الطباعة الافتراضية لكل نوع فاتورة والهوامش
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            تُطبق تلقائياً في شاشة البيع وتبويب الفواتير والعمليات مع إمكانية التبديل المؤقت قبل الطباعة.
          </p>
        </div>
        <button
          type="button"
          data-testid="save-print-preferences-btn"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'جاري الحفظ...' : 'حفظ التفضيلات'}</span>
        </button>
      </div>

      {/* Margins in mm */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        {([
          ['top', 'الهامش العلوي (مم)'],
          ['right', 'الهامش الأيمن (مم)'],
          ['bottom', 'الهامش السفلي (مم)'],
          ['left', 'الهامش الأيسر (مم)'],
        ] as const).map(([side, label]) => (
          <label key={side} className="space-y-1">
            <span className="block text-slate-600 dark:text-slate-300 font-semibold">{label}</span>
            <input
              type="number"
              min={0}
              max={40}
              step={1}
              data-testid={`print-pref-margin-${side}`}
              value={prefs.marginsMm[side]}
              onChange={(e) => updateMargin(side, e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 tabular-nums"
            />
          </label>
        ))}
      </div>

      {/* Table per invoice type */}
      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200">
            <tr>
              <th className="px-3 py-2.5">نوع الفاتورة</th>
              <th className="px-3 py-2.5">نوع الورق الافتراضي</th>
              <th className="px-3 py-2.5">الهوامش المطبّقة</th>
              <th className="px-3 py-2.5 text-center">معاينة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((row) => (
              <tr key={row.key}>
                <td className="px-3 py-2.5">
                  <div className="font-bold text-slate-900 dark:text-slate-100">{row.label}</div>
                  <div className="text-[11px] text-slate-500">{row.note}</div>
                </td>
                <td className="px-3 py-2.5">
                  <select
                    data-testid={`print-pref-${row.key}`}
                    value={prefs[row.key]}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (row.key === 'cash') {
                        updatePrefs({ ...prefs, cash: val as InvoicePrintModeOption });
                      } else if (row.key === 'credit') {
                        updatePrefs({ ...prefs, credit: val as SheetPrintModeOption });
                      } else {
                        updatePrefs({ ...prefs, cash_collection: val as SheetPrintModeOption });
                      }
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
                  >
                    {(row.allowThermal ? MODE_OPTIONS_ALL : MODE_OPTIONS_SHEET).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2.5 font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300" dir="ltr">
                  {row.key === 'cash' && prefs.cash === 'thermal'
                    ? '0mm (thermal)'
                    : `${prefs.marginsMm.top}mm ${prefs.marginsMm.right}mm ${prefs.marginsMm.bottom}mm ${prefs.marginsMm.left}mm`}
                </td>
                <td className="px-3 py-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => onPreviewCategory?.(row.key)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-teal-700 dark:text-teal-400"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>معاينة</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
