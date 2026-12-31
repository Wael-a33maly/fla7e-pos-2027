import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Hash, Info, RotateCcw, Save } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { InvoiceNumberingRule, InvoiceNumberingType } from '../../types/pos';
import {
  compareNumericStrings,
  computeLastUsedNumericForType,
  computeNextCandidateNumber,
  DEFAULT_INVOICE_NUMBERING_RULE,
  INVOICE_NUMBERING_TYPES,
  normalizeNumericDigits,
  sanitizeInvoiceNumberingRule,
} from '../../utils/invoiceNumbering';

export const InvoiceNumberingSettingsPanel: React.FC = () => {
  const {
    currentTenant,
    storeSettings,
    invoices,
    purchases,
    updateTenantSettings,
    updateStoreSettings,
    notifyToast,
    getAuthHeaders,
    isOnline,
    can,
    isSuperAdmin,
  } = usePos();

  const canManage =
    isSuperAdmin || can('settings.invoicing') || can('settings.manage');

  const initialMap = useMemo(() => {
    const map = {} as Record<InvoiceNumberingType, InvoiceNumberingRule>;
    const src =
      currentTenant.settings?.invoiceNumbering ||
      storeSettings?.invoiceNumbering ||
      {};
    for (const meta of INVOICE_NUMBERING_TYPES) {
      map[meta.type] = sanitizeInvoiceNumberingRule(src[meta.type]);
    }
    return map;
  }, [currentTenant.settings?.invoiceNumbering, storeSettings?.invoiceNumbering]);

  const [rules, setRules] = useState<Record<InvoiceNumberingType, InvoiceNumberingRule>>(initialMap);
  const [serverSequences, setServerSequences] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRules(initialMap);
  }, [initialMap]);

  useEffect(() => {
    if (!isOnline) return;
    let active = true;
    fetch('/api/v1/settings/invoice-numbering', {
      headers: getAuthHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!active || !json?.success) return;
        if (json.sequences && typeof json.sequences === 'object') {
          setServerSequences(json.sequences as Record<string, string>);
        }
        if (json.rules && typeof json.rules === 'object') {
          const nextMap = {} as Record<InvoiceNumberingType, InvoiceNumberingRule>;
          for (const meta of INVOICE_NUMBERING_TYPES) {
            nextMap[meta.type] = sanitizeInvoiceNumberingRule(
              (json.rules as Record<string, Partial<InvoiceNumberingRule>>)[meta.type] ||
                initialMap[meta.type]
            );
          }
          setRules(nextMap);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTenant.id, isOnline]);

  const updateRuleField = <K extends keyof InvoiceNumberingRule>(
    type: InvoiceNumberingType,
    field: K,
    value: InvoiceNumberingRule[K]
  ) => {
    setRules((prev) => ({
      ...prev,
      [type]: {
        ...prev[type],
        [field]: value,
      },
    }));
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canManage) {
      notifyToast('error', 'ليست لديك صلاحية تعديل إعدادات ترقيم الفواتير.');
      return;
    }

    const sanitized = {} as Record<InvoiceNumberingType, InvoiceNumberingRule>;
    for (const meta of INVOICE_NUMBERING_TYPES) {
      const r = rules[meta.type];
      const rawStart = String(r.start ?? '').trim();
      if (!/^\d+$/.test(rawStart)) {
        notifyToast('error', `رقم البداية لنوع "${meta.labelAr}" يجب أن يحتوي أرقاماً فقط بدون مسافات أو أحرف.`);
        return;
      }
      sanitized[meta.type] = sanitizeInvoiceNumberingRule(r);
    }

    setSaving(true);
    try {
      updateTenantSettings({
        ...currentTenant,
        settings: {
          ...currentTenant.settings,
          invoiceNumbering: sanitized,
        },
      });
      updateStoreSettings({
        ...storeSettings,
        invoiceNumbering: sanitized,
      });

      if (isOnline) {
        const res = await fetch('/api/v1/settings/invoice-numbering', {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ rules: sanitized }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          notifyToast('error', err?.message || 'تعذر حفظ إعدادات الترقيم على الخادم.');
          return;
        }
        const json = await res.json().catch(() => null);
        if (json?.sequences && typeof json.sequences === 'object') {
          setServerSequences(json.sequences as Record<string, string>);
        }
      }

      notifyToast('success', 'تم حفظ إعدادات ترقيم الفواتير بنجاح (تسري على الفواتير الجديدة فقط).');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    const next = {} as Record<InvoiceNumberingType, InvoiceNumberingRule>;
    for (const meta of INVOICE_NUMBERING_TYPES) {
      next[meta.type] = { ...DEFAULT_INVOICE_NUMBERING_RULE };
    }
    setRules(next);
    notifyToast('info', 'تمت استعادة القيم الافتراضية في النموذج — اضغط حفظ لتطبيقها.');
  };

  return (
    <form onSubmit={handleSave} className="space-y-4 text-xs">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-700 dark:text-teal-300">
              <Hash className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                ترقيم الفواتير المتسلسل (أطوال غير محدودة)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                تحكم في رقم البداية والبادئة واللاحقة وطول الحشو بالأصفار لكل نوع فاتورة على حدة حتى مع أرقام من 20+ خانة.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة الافتراضي</span>
            </button>
            <button
              type="submit"
              disabled={saving || !canManage}
              className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات الترقيم'}</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/60 dark:bg-sky-950/30 p-3 flex items-start gap-2.5 text-[11px] text-sky-900 dark:text-sky-200">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
          <div className="leading-relaxed">
            <strong>ملاحظة التوافق:</strong> تعديل رقم البداية أو البادئة يسري <strong>على الفواتير الجديدة فقط</strong> ولا يعدّل أرقام أي فواتير صادرة سابقاً، كما يظل البحث وطباعة الفواتير القديمة (مثل #15) يعملان بكفاءة كاملة.
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {INVOICE_NUMBERING_TYPES.map((meta) => {
            const rule = rules[meta.type] || { ...DEFAULT_INVOICE_NUMBERING_RULE };
            const sanitizedRule = sanitizeInvoiceNumberingRule(rule);
            const lastUsed = computeLastUsedNumericForType({
              type: meta.type,
              rule: sanitizedRule,
              sequenceLastNumber: serverSequences[meta.type],
              invoices,
              purchases,
            });
            const startNormalized = normalizeNumericDigits(rule.start, '1');
            const isStartBelowLastUsed =
              lastUsed !== null && compareNumericStrings(startNormalized, lastUsed) < 0;

            const existingSet = new Set<string>(
              meta.type === 'purchase' || meta.type === 'purchase_return'
                ? purchases.map((p) => p.referenceNo)
                : invoices.map((i) => i.invoiceNumber)
            );
            const preview = computeNextCandidateNumber({
              rule: sanitizedRule,
              lastNumber: lastUsed,
              existingNumbers: existingSet,
            });

            return (
              <div
                key={meta.type}
                data-testid={`numbering-card-${meta.type}`}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                      {meta.labelAr}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {meta.descriptionAr}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px] text-slate-500">
                    {meta.type}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="col-span-2">
                    <label className="block mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      رقم البداية (Start — طول غير محدود)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      data-testid={`numbering-start-${meta.type}`}
                      value={rule.start}
                      onChange={(e) => {
                        const clean = e.target.value.replace(/[^\d]/g, '');
                        updateRuleField(meta.type, 'start', clean);
                      }}
                      placeholder="1"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      البادئة (Prefix)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      data-testid={`numbering-prefix-${meta.type}`}
                      value={rule.prefix}
                      onChange={(e) => updateRuleField(meta.type, 'prefix', e.target.value.slice(0, 32))}
                      placeholder="INV-"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      اللاحقة (Suffix)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      data-testid={`numbering-suffix-${meta.type}`}
                      value={rule.suffix}
                      onChange={(e) => updateRuleField(meta.type, 'suffix', e.target.value.slice(0, 32))}
                      placeholder="-26"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div>
                    <label className="block mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      طول الحشو بالأصفار (Padding · 0 = بدون)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={64}
                      dir="ltr"
                      data-testid={`numbering-padding-${meta.type}`}
                      value={rule.padding}
                      onChange={(e) =>
                        updateRuleField(
                          meta.type,
                          'padding',
                          Math.max(0, Math.min(64, Math.trunc(Number(e.target.value) || 0)))
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-xs"
                    />
                  </div>

                  <div className="rounded-lg border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 p-2.5">
                    <div className="text-[10px] text-teal-700 dark:text-teal-300 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>معاينة الفاتورة القادمة</span>
                    </div>
                    <div
                      dir="ltr"
                      data-testid={`numbering-preview-${meta.type}`}
                      className="font-mono font-bold text-slate-900 dark:text-slate-100 text-xs mt-1 break-all"
                    >
                      {preview.formatted}
                    </div>
                    {lastUsed !== null && (
                      <div className="text-[10px] text-slate-500 mt-0.5 break-all">
                        آخر تسلسل مُستخدم: <span className="font-mono">{lastUsed}</span>
                      </div>
                    )}
                  </div>
                </div>

                {isStartBelowLastUsed && (
                  <div
                    data-testid={`numbering-warning-${meta.type}`}
                    className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>
                      رقم البداية ({startNormalized}) أقل من آخر رقم مُستخدم ({lastUsed}). لن تتأثر الفواتير السابقة وسيستمر الترقيم التلقائي دون تكرار بعد {lastUsed}.
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </form>
  );
};
