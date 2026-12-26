import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Laptop,
  Layers,
  LayoutPanelLeft,
  Moon,
  Palette,
  RotateCcw,
  Save,
  Sparkles,
  Sun,
  Type,
  Undo2,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import {
  UiColorMode,
  UiDensity,
  UiFontFamily,
  UiGlassStrength,
  UiRadiusScale,
  UiSidebarStyle,
  UiThemeConfig,
  UiThemeStyle,
} from '../../types/pos';
import {
  DEFAULT_UI_THEME,
  THEME_COLOR_PRESETS,
  applyUiThemeToDocument,
  cacheUiTheme,
  generateAccentPalette,
  isValidHexColor,
  normalizeHex,
  normalizeUiTheme,
  preloadAllUiFonts,
} from '../../utils/themeEngine';

const SIDEBAR_OPTIONS: { id: UiSidebarStyle; label: string; desc: string }[] = [
  { id: 'glass', label: 'متكيّف', desc: 'يتبع طابع الثيم تلقائياً' },
  { id: 'light', label: 'فاتح', desc: 'خلفية بيضاء هادئة' },
  { id: 'dark', label: 'فحمي داكن', desc: 'تباين احترافي للتركيز' },
  { id: 'brand', label: 'بلون الهوية', desc: 'يعكس لون النشاط التجاري' },
];

const RADIUS_OPTIONS: { id: UiRadiusScale; label: string; sampleClass: string }[] = [
  { id: 'sharp', label: 'حادة', sampleClass: 'rounded-[4px]' },
  { id: 'balanced', label: 'متوازنة', sampleClass: 'rounded-[10px]' },
  { id: 'rounded', label: 'ناعمة', sampleClass: 'rounded-[16px]' },
];

const DENSITY_OPTIONS: { id: UiDensity; label: string; desc: string }[] = [
  { id: 'compact', label: 'مضغوطة', desc: 'صفوف أكثر في الجداول' },
  { id: 'balanced', label: 'متوازنة', desc: 'قياسية ومريحة يومياً' },
  { id: 'comfortable', label: 'مريحة', desc: 'مناسبة لشاشات اللمس' },
];

const GLASS_STRENGTH_OPTIONS: { id: UiGlassStrength; label: string; desc: string }[] = [
  { id: 'subtle', label: 'خفيف', desc: 'شفافية هادئة وسريعة' },
  { id: 'medium', label: 'متوسط', desc: 'توازن زجاجي أنيق' },
  { id: 'strong', label: 'قوي', desc: 'تأثير Liquid Glass بارز' },
];

const FONT_OPTIONS: { id: UiFontFamily; label: string; tag: string; sample: string; stack: string }[] = [
  {
    id: 'ibm_plex',
    label: 'IBM Plex Sans Arabic',
    tag: 'حسابات وERP',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'IBM Plex Sans Arabic', sans-serif",
  },
  {
    id: 'alexandria',
    label: 'Alexandria',
    tag: 'بلمسة Apple',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Alexandria', sans-serif",
  },
  {
    id: 'readex_pro',
    label: 'Readex Pro',
    tag: 'شاشات رقمية',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Readex Pro', sans-serif",
  },
  {
    id: 'cairo',
    label: 'Cairo',
    tag: 'هندسي مألوف',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Cairo', sans-serif",
  },
  {
    id: 'tajawal',
    label: 'Tajawal',
    tag: 'ناعم وعصري',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Tajawal', sans-serif",
  },
  {
    id: 'almarai',
    label: 'Almarai',
    tag: 'تجاري أنيق',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Almarai', sans-serif",
  },
  {
    id: 'rubik',
    label: 'Rubik',
    tag: 'دافئ للأرقام',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Rubik', sans-serif",
  },
  {
    id: 'noto_sans_arabic',
    label: 'Noto Sans Arabic',
    tag: 'تقارير وجداول',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Noto Sans Arabic', sans-serif",
  },
  {
    id: 'changa',
    label: 'Changa',
    tag: 'جريء وحاد',
    sample: 'مبيعات اليوم 48,250.00',
    stack: "'Changa', sans-serif",
  },
];

const COLOR_MODE_OPTIONS: {
  id: UiColorMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'light', label: 'فاتح', icon: Sun },
  { id: 'dark', label: 'داكن', icon: Moon },
  { id: 'system', label: 'حسب الجهاز', icon: Laptop },
];

function resolveIsDark(mode: UiColorMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export const AppearanceSettingsPanel: React.FC = () => {
  const { currentTenant, updateTenantSettings, darkMode, setDarkMode } = usePos();

  const savedTheme = useMemo(
    () => normalizeUiTheme(currentTenant.settings.uiTheme),
    [currentTenant.settings.uiTheme]
  );

  const [draft, setDraft] = useState<UiThemeConfig>(savedTheme);
  const [hexInput, setHexInput] = useState<string>(savedTheme.primaryHex);
  const savedRef = useRef<UiThemeConfig>(savedTheme);
  const savedDarkRef = useRef<boolean>(darkMode);

  // Sync when tenant changes externally (e.g. switch company or saved reload)
  useEffect(() => {
    setDraft(savedTheme);
    setHexInput(savedTheme.primaryHex);
    savedRef.current = savedTheme;
  }, [savedTheme]);

  // Remember initial dark mode on mount so reverting un-saved preview works seamlessly
  useEffect(() => {
    preloadAllUiFonts();
    savedDarkRef.current = darkMode;
    return () => {
      // Revert live preview to last persisted theme when leaving the screen without saving
      applyUiThemeToDocument(savedRef.current, savedDarkRef.current);
      document.documentElement.classList.toggle('dark', savedDarkRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedTheme),
    [draft, savedTheme]
  );

  const previewDark = useMemo(
    () => (isDirty ? resolveIsDark(draft.colorMode) : darkMode),
    [draft.colorMode, darkMode, isDirty]
  );

  // Apply live preview directly on the real workspace whenever draft changes
  useEffect(() => {
    applyUiThemeToDocument(draft, previewDark);
  }, [draft, previewDark]);

  const palette = useMemo(() => generateAccentPalette(draft.primaryHex), [draft.primaryHex]);

  const updateField = <K extends keyof UiThemeConfig>(key: K, value: UiThemeConfig[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (key === 'primaryHex' && typeof value === 'string') {
      setHexInput(value.toUpperCase());
    }
    if (key === 'colorMode') {
      const nextDark = resolveIsDark(value as UiColorMode);
      document.documentElement.classList.toggle('dark', nextDark);
    }
  };

  const handleHexChange = (raw: string) => {
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    setHexInput(cleaned.toUpperCase().slice(0, 7));
    if (isValidHexColor(cleaned)) {
      setDraft((prev) => ({ ...prev, primaryHex: normalizeHex(cleaned) }));
    }
  };

  const handleSave = () => {
    const normalized = normalizeUiTheme(draft);
    const nextDark = resolveIsDark(normalized.colorMode);
    savedRef.current = normalized;
    savedDarkRef.current = nextDark;
    setDarkMode(nextDark);
    applyUiThemeToDocument(normalized, nextDark);
    cacheUiTheme(normalized);

    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        uiTheme: normalized,
      },
    });
  };

  const handleRevert = () => {
    setDraft(savedTheme);
    setHexInput(savedTheme.primaryHex);
    document.documentElement.classList.toggle('dark', savedDarkRef.current);
    applyUiThemeToDocument(savedTheme, savedDarkRef.current);
  };

  const handleResetDefault = () => {
    setDraft(DEFAULT_UI_THEME);
    setHexInput(DEFAULT_UI_THEME.primaryHex);
    const nextDark = resolveIsDark(DEFAULT_UI_THEME.colorMode);
    document.documentElement.classList.toggle('dark', nextDark);
  };

  const previewRadiusBtn =
    draft.style === 'sharp_erp'
      ? draft.radiusScale === 'sharp'
        ? '4px'
        : draft.radiusScale === 'rounded'
        ? '10px'
        : '6px'
      : draft.radiusScale === 'sharp'
      ? '8px'
      : draft.radiusScale === 'rounded'
      ? '16px'
      : '12px';

  const previewRadiusCard =
    draft.style === 'sharp_erp'
      ? draft.radiusScale === 'sharp'
        ? '6px'
        : draft.radiusScale === 'rounded'
        ? '12px'
        : '8px'
      : draft.radiusScale === 'sharp'
      ? '12px'
      : draft.radiusScale === 'rounded'
      ? '20px'
      : '16px';

  const previewSidebarBg =
    draft.sidebarStyle === 'brand'
      ? `linear-gradient(180deg, ${palette['800']} 0%, ${palette['950']} 100%)`
      : draft.sidebarStyle === 'dark'
      ? '#131a24'
      : previewDark
      ? draft.style === 'ios27_glass'
        ? 'rgba(15, 23, 38, 0.78)'
        : '#111722'
      : draft.style === 'ios27_glass'
      ? 'rgba(255, 255, 255, 0.76)'
      : '#ffffff';

  const previewSidebarLightText = draft.sidebarStyle === 'brand' || draft.sidebarStyle === 'dark' || previewDark;

  return (
    <div className="space-y-5 text-xs">
      {/* Top Action Strip */}
      <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <Palette className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              مركز تخصيص المظهر والثيم
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              كل تغيير يظهر فوراً للمعاينة الحية على التطبيق بالكامل ولا يُطبّق نهائياً إلا بعد الضغط على «حفظ المظهر».
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDirty && (
            <button
              type="button"
              onClick={handleRevert}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>تراجع</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleResetDefault}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>الوضع الافتراضي</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center gap-1.5 shadow-sm"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isDirty ? 'حفظ وتطبيق المظهر *' : 'حفظ المظهر'}</span>
          </button>
        </div>
      </div>

      {/* Live Interactive Mini Preview */}
      <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">معاينة حيّة للتصميم</span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {draft.style === 'ios27_glass' ? 'iOS 27 Liquid Glass' : 'Sharp Operational ERP'} ·{' '}
            <span dir="ltr" className="font-mono-tabular">{draft.primaryHex}</span>
          </span>
        </div>

        <div
          className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden grid grid-cols-1 sm:grid-cols-[155px_1fr] min-h-[168px]"
          style={{
            background:
              draft.style === 'ios27_glass'
                ? previewDark
                  ? `radial-gradient(28rem 16rem at 85% 0%, ${palette['700']}44, transparent 60%), #090e16`
                  : `radial-gradient(28rem 16rem at 85% 0%, ${palette['300']}38, transparent 60%), #eef2f6`
                : previewDark
                ? '#0d121a'
                : '#f3f5f8',
            borderRadius: previewRadiusCard,
          }}
        >
          {/* Mini Sidebar */}
          <div
            className="hidden sm:flex flex-col p-2.5 gap-1.5 border-l"
            style={{
              background: previewSidebarBg,
              borderColor: previewSidebarLightText ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)',
            }}
          >
            <div className="flex items-center gap-1.5 pb-2 mb-0.5 border-b" style={{ borderColor: previewSidebarLightText ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)' }}>
              <span
                className="w-5 h-5 flex items-center justify-center text-white text-[10px] font-bold"
                style={{ background: palette['700'], borderRadius: previewRadiusBtn }}
              >
                م
              </span>
              <span
                className="text-[11px] font-bold truncate"
                style={{ color: previewSidebarLightText ? '#f8fafc' : '#0f172a' }}
              >
                {currentTenant.name}
              </span>
            </div>
            <div
              className="px-2 py-1.5 text-[10px] font-bold"
              style={{
                background: draft.sidebarStyle === 'brand' ? 'rgba(255,255,255,0.92)' : palette['700'],
                color: draft.sidebarStyle === 'brand' ? palette['900'] : '#ffffff',
                borderRadius: previewRadiusBtn,
              }}
            >
              لوحة التحكم
            </div>
            <div
              className="px-2 py-1 text-[10px] font-medium"
              style={{ color: previewSidebarLightText ? 'rgba(255,255,255,0.75)' : '#475569' }}
            >
              نقطة البيع السريعة
            </div>
            <div
              className="px-2 py-1 text-[10px] font-medium"
              style={{ color: previewSidebarLightText ? 'rgba(255,255,255,0.75)' : '#475569' }}
            >
              الحسابات والأقساط
            </div>
          </div>

          {/* Mini Workspace */}
          <div className="p-3 flex flex-col gap-2.5">
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border"
              style={{
                background: previewDark ? 'rgba(17,24,39,0.76)' : 'rgba(255,255,255,0.82)',
                borderColor: previewDark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)',
                borderRadius: previewRadiusCard,
              }}
            >
              <div>
                <div className={`text-[10px] ${previewDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  مبيعات اليوم الصافية
                </div>
                <div
                  className="text-base font-bold tabular-nums"
                  style={{ color: previewDark ? palette['300'] : palette['700'] }}
                >
                  48,250.00
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className="px-2.5 py-1 text-[10px] font-bold text-white"
                  style={{
                    background: palette['700'],
                    borderRadius: previewRadiusBtn,
                    boxShadow:
                      draft.style === 'ios27_glass'
                        ? 'inset 0 1px 0 rgba(255,255,255,0.28), 0 4px 10px -4px rgba(0,0,0,0.24)'
                        : 'none',
                  }}
                >
                  فاتورة جديدة
                </span>
                <span
                  className="px-2.5 py-1 text-[10px] font-semibold border"
                  style={{
                    borderRadius: previewRadiusBtn,
                    borderColor: previewDark ? 'rgba(255,255,255,0.16)' : '#cbd5e1',
                    color: previewDark ? '#e2e8f0' : '#334155',
                  }}
                >
                  تصدير
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'الفواتير', val: '124' },
                { label: 'تحصيل الأقساط', val: '16,400' },
                { label: 'المخزون الحرج', val: '7' },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="px-2.5 py-2 border"
                  style={{
                    background: previewDark ? 'rgba(17,24,39,0.72)' : 'rgba(255,255,255,0.8)',
                    borderColor: previewDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
                    borderRadius: previewRadiusBtn,
                  }}
                >
                  <div className={`text-[10px] ${previewDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {kpi.label}
                  </div>
                  <div className={`text-xs font-bold tabular-nums mt-0.5 ${previewDark ? 'text-slate-100' : 'text-slate-900'}`}>
                    {kpi.val}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Section 1: Style System Picker */}
      <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">أسلوب التصميم العام</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(
            [
              {
                id: 'ios27_glass' as UiThemeStyle,
                title: 'iOS 27 Liquid Glass',
                subtitle: 'الزجاج السائل الحديث (افتراضي)',
                desc: 'طبقات شفافة خفيفة في الأشرطة والنوافذ مع إضاءة حواف دقيقة، وأزرار ملموسة بنمط Apple مع بقاء الجداول والأرقام حادة وواضحة.',
              },
              {
                id: 'sharp_erp' as UiThemeStyle,
                title: 'Sharp Operational ERP',
                subtitle: 'النظام العملي الحاد',
                desc: 'خلفية ورقية محايدة، بطاقات مسطحة بحدود دقيقة وبدون ضبابية أو ظلال ثقيلة — مصمم للعمل المحاسبي السريع وكثافة الجداول العالية.',
              },
            ]
          ).map((opt) => {
            const active = draft.style === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateField('style', opt.id)}
                className={`text-right p-4 rounded-xl border transition-all flex items-start justify-between gap-3 ${
                  active
                    ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 ring-1 ring-teal-700/30'
                    : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span dir="ltr">{opt.title}</span>
                  </div>
                  <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                    {opt.subtitle}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-0.5">
                    {opt.desc}
                  </p>
                </div>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 border ${
                    active
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Accent Colors + Custom Picker */}
      <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">لون الهوية الأساسي</h3>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            يتم توليد كامل درجات الأزرار والروابط والتحديد تلقائياً بتباين متوازن
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {THEME_COLOR_PRESETS.map((preset) => {
            const active = normalizeHex(draft.primaryHex) === normalizeHex(preset.hex);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => updateField('primaryHex', preset.hex)}
                className={`p-2.5 rounded-xl border text-right transition-all ${
                  active
                    ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 ring-1 ring-teal-700/30'
                    : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-2">
                  <span
                    className="w-7 h-7 rounded-lg border border-black/10 shadow-inner"
                    style={{ backgroundColor: preset.hex }}
                  />
                  {active && <Check className="w-4 h-4 text-teal-700 dark:text-teal-400" />}
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {preset.name}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {preset.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            أو اختر لوناً مخصصاً:
          </label>
          <input
            type="color"
            value={draft.primaryHex}
            onChange={(e) => updateField('primaryHex', e.target.value.toUpperCase())}
            aria-label="منتقي اللون الأساسي المخصص"
            className="w-10 h-9 p-0.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 cursor-pointer"
          />
          <input
            type="text"
            dir="ltr"
            value={hexInput}
            onChange={(e) => handleHexChange(e.target.value)}
            placeholder="#0B4F4A"
            className={`w-28 h-9 px-2.5 rounded-lg border font-mono-tabular text-xs font-semibold bg-white dark:bg-slate-950 ${
              isValidHexColor(hexInput)
                ? 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                : 'border-rose-500 text-rose-600'
            }`}
          />
          {/* Derived Shade Strip */}
          <div className="flex items-center gap-1 mr-auto" aria-label="تدرج الألوان المشتقة">
            {(['50', '200', '400', '600', '700', '900'] as const).map((s) => (
              <span
                key={s}
                title={`درجة ${s}: ${palette[s]}`}
                className="w-5 h-5 rounded border border-black/10"
                style={{ backgroundColor: palette[s] }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Section 3: Layout, Glass, Radius, Density & Mode */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Sidebar Style */}
        <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <LayoutPanelLeft className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">نمط القائمة الجانبية</h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {SIDEBAR_OPTIONS.map((opt) => {
              const active = draft.sidebarStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateField('sidebarStyle', opt.id)}
                  className={`p-3 rounded-xl border text-right transition-all ${
                    active
                      ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                    <span>{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Color Mode */}
        <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Sun className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">وضع الإضاءة الافتراضي</h3>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {COLOR_MODE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = draft.colorMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateField('colorMode', opt.id)}
                  className={`p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all ${
                    active
                      ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 text-teal-800 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-xs font-bold">{opt.label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            يمكن لأي مستخدم التبديل المؤقت بين الفاتح والداكن في أي لحظة من أيقونة الشمس/القمر في الشريط العلوي.
          </p>
        </div>

        {/* Corner Radius & Density */}
        <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">انحناء الحواف (الزوايا)</h3>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {RADIUS_OPTIONS.map((opt) => {
                const active = draft.radiusScale === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateField('radiusScale', opt.id)}
                    className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition-all ${
                      active
                        ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 text-teal-800 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span className={`w-8 h-5 border-2 border-current ${opt.sampleClass}`} />
                    <span className="text-xs font-bold">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <h4 className="font-bold text-xs text-slate-800 dark:text-slate-100">كثافة العرض والجداول</h4>
            <div className="grid grid-cols-3 gap-2">
              {DENSITY_OPTIONS.map((opt) => {
                const active = draft.density === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateField('density', opt.id)}
                    className={`p-2.5 rounded-xl border text-center transition-all ${
                      active
                        ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 text-teal-800 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] opacity-80 mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Glass Blur Intensity (when Liquid Glass is active) */}
        {draft.style === 'ios27_glass' && (
          <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 flex flex-col justify-center">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">شدة شفافية الزجاج (Liquid Glass)</h3>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {GLASS_STRENGTH_OPTIONS.map((opt) => {
                const active = draft.glassStrength === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateField('glassStrength', opt.id)}
                    className={`p-3 rounded-xl border text-center transition-all ${
                      active
                        ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 text-teal-800 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] opacity-80 mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              يؤثر على وضوح الضبابية والانعكاس في الأشرطة الجانبية والعلوية والنوافذ المنبثقة.
            </p>
          </div>
        )}
      </div>

      {/* Section 4: Expanded Arabic Font Library (9 fonts) */}
      <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Type className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
              الخط العربي للواجهة ({FONT_OPTIONS.length} خطوط احترافية)
            </h3>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            اختر الخط الأنسب لطابع متجرك وسهولة قراءة الأرقام
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {FONT_OPTIONS.map((opt) => {
            const active = draft.fontFamily === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateField('fontFamily', opt.id)}
                className={`p-3.5 rounded-xl border text-right flex flex-col gap-2 transition-all ${
                  active
                    ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 ring-1 ring-teal-700/25'
                    : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span dir="ltr" className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {opt.label}
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {opt.tag}
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />}
                  </span>
                </div>
                <div
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200 tabular-nums"
                  style={{ fontFamily: opt.stack }}
                >
                  {opt.sample}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Print Safety Guarantee Note */}
      <div className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
        ملاحظة: جميع إعدادات المظهر والألوان والزجاج تُطبّق على الشاشة فقط؛ تبقى جميع قوالب الطباعة الحرارية وفواتير A4 وإيصالات الأقساط معزولة تماماً بالأبيض والأسود الواضح.
      </div>
    </div>
  );
};
