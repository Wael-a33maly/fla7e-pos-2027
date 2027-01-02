import {
  UiColorMode,
  UiDensity,
  UiFontFamily,
  UiGlassStrength,
  UiRadiusScale,
  UiSidebarStyle,
  UiThemeConfig,
  UiThemeStyle,
} from '../types/pos';

export const UI_THEME_CACHE_KEY = 'mizan_ui_theme_cache';

export const DEFAULT_UI_THEME: UiThemeConfig = {
  style: 'ios27_glass',
  primaryHex: '#0B4F4A',
  sidebarStyle: 'glass',
  density: 'balanced',
  radiusScale: 'balanced',
  glassStrength: 'medium',
  colorMode: 'light',
  fontFamily: 'ibm_plex',
};

export interface ThemeColorPreset {
  id: string;
  name: string;
  subtitle: string;
  hex: string;
}

export const THEME_COLOR_PRESETS: ThemeColorPreset[] = [
  { id: 'deep_teal', name: 'الأخضر النفطي', subtitle: 'مالي وتجاري رصين', hex: '#0B4F4A' },
  { id: 'apple_blue', name: 'أزرق iOS', subtitle: 'حديث وواضح', hex: '#0066CC' },
  { id: 'steel_navy', name: 'الكحلي الفولاذي', subtitle: 'مؤسسي رسمي', hex: '#1B365D' },
  { id: 'graphite', name: 'الفحمي المحايد', subtitle: 'تركيز عالٍ للأرقام', hex: '#27303F' },
  { id: 'burgundy', name: 'العنّابي التجاري', subtitle: 'فاخر ودافئ', hex: '#7F1D1D' },
  { id: 'bronze', name: 'البرونزي الدافئ', subtitle: 'أنشطة التجزئة الراقية', hex: '#92400E' },
];

export const VALID_STYLES: UiThemeStyle[] = ['ios27_glass', 'sharp_erp'];
export const VALID_SIDEBAR_STYLES: UiSidebarStyle[] = ['glass', 'light', 'dark', 'brand'];
export const VALID_DENSITIES: UiDensity[] = ['compact', 'balanced', 'comfortable'];
export const VALID_RADIUS_SCALES: UiRadiusScale[] = ['sharp', 'balanced', 'rounded'];
export const VALID_GLASS_STRENGTHS: UiGlassStrength[] = ['subtle', 'medium', 'strong'];
export const VALID_COLOR_MODES: UiColorMode[] = ['light', 'dark', 'system'];
export const VALID_FONT_FAMILIES: UiFontFamily[] = [
  'ibm_plex',
  'alexandria',
  'readex_pro',
  'cairo',
  'tajawal',
  'almarai',
  'rubik',
  'noto_sans_arabic',
  'changa',
];

export const FONT_FAMILY_STACKS: Record<UiFontFamily, string> = {
  ibm_plex: "'IBM Plex Sans Arabic', 'Cairo', 'Tajawal', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  alexandria: "'Alexandria', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  readex_pro: "'Readex Pro', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  cairo: "'Cairo', 'IBM Plex Sans Arabic', 'Tajawal', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  tajawal: "'Tajawal', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  almarai: "'Almarai', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  rubik: "'Rubik', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  noto_sans_arabic: "'Noto Sans Arabic', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  changa: "'Changa', 'IBM Plex Sans Arabic', 'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
};

const GOOGLE_FONT_QUERIES: Record<UiFontFamily, string> = {
  ibm_plex: 'IBM+Plex+Sans+Arabic:wght@400;500;600;700',
  alexandria: 'Alexandria:wght@400;500;600;700',
  readex_pro: 'Readex+Pro:wght@400;500;600;700',
  cairo: 'Cairo:wght@400;600;700',
  tajawal: 'Tajawal:wght@400;500;700',
  almarai: 'Almarai:wght@400;700;800',
  rubik: 'Rubik:wght@400;500;600;700',
  noto_sans_arabic: 'Noto+Sans+Arabic:wght@400;500;600;700',
  changa: 'Changa:wght@400;500;600;700',
};

export function ensureUiFontLoaded(fontFamily: UiFontFamily): void {
  if (typeof document === 'undefined' || fontFamily === 'ibm_plex') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    document.documentElement.dataset.fontFallback = 'system';
    return;
  }
  if (document.head.querySelector(`link[data-ui-font="${fontFamily}"]`)) return;
  if (document.head.querySelector('link[data-ui-font-bundle="all"]')) return;
  const query = GOOGLE_FONT_QUERIES[fontFamily];
  if (!query) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.crossOrigin = 'anonymous';
  link.dataset.uiFont = fontFamily;
  link.href = `https://fonts.googleapis.com/css2?family=${query}&display=swap`;
  link.onerror = () => {
    document.documentElement.dataset.fontFallback = 'system';
  };
  document.head.appendChild(link);
}

export function preloadAllUiFonts(): void {
  if (typeof document === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    document.documentElement.dataset.fontFallback = 'system';
    return;
  }
  if (document.head.querySelector('link[data-ui-font-bundle="all"]')) return;
  const optionalFamilies = VALID_FONT_FAMILIES.filter((f) => f !== 'ibm_plex')
    .map((f) => `family=${GOOGLE_FONT_QUERIES[f]}`)
    .join('&');
  if (!optionalFamilies) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.crossOrigin = 'anonymous';
  link.dataset.uiFontBundle = 'all';
  link.href = `https://fonts.googleapis.com/css2?${optionalFamilies}&display=swap`;
  link.onerror = () => {
    document.documentElement.dataset.fontFallback = 'system';
  };
  document.head.appendChild(link);
}

export type AccentShadeKey = '50' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900' | '950';
export type AccentPalette = Record<AccentShadeKey, string>;

export function isValidHexColor(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(value.trim());
}

export function normalizeHex(hex: string | undefined | null, fallback = DEFAULT_UI_THEME.primaryHex): string {
  if (!isValidHexColor(hex)) return fallback.toUpperCase();
  const clean = (hex as string).trim().replace('#', '');
  if (clean.length === 3) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toUpperCase();
  }
  return `#${clean}`.toUpperCase();
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h: h * 360, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hn = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

function mixRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
  t: number
): string {
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

/**
 * Generates a balanced 50–950 accent palette from any user-selected hex color.
 * Keeps `700` anchored near the chosen color (clamped for crisp white-text contrast),
 * produces airy soft tints (50–200), luminous dark-mode accents (300–400), and deep surfaces (800–950).
 */
export function generateAccentPalette(hex: string): AccentPalette {
  const safeHex = normalizeHex(hex);
  const baseRgb = hexToRgb(safeHex);
  const baseHsl = rgbToHsl(baseRgb.r, baseRgb.g, baseRgb.b);

  const isNearNeutral = baseHsl.s < 0.08;
  const satScale = (mult: number, max = 0.92) =>
    isNearNeutral ? Math.min(0.14, baseHsl.s * mult) : Math.min(max, Math.max(0.18, baseHsl.s * mult));

  const shade = (targetL: number, satMult = 1): string => {
    const rgb = hslToRgb(baseHsl.h, satScale(satMult), targetL);
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  };

  // Clamp primary `700` lightness so white button text always remains readable
  const l700 = Math.min(0.42, Math.max(0.17, baseHsl.l));
  const rgb700 = hslToRgb(baseHsl.h, satScale(1.0), l700);
  const white = { r: 255, g: 255, b: 255 };
  const deepInk = { r: 7, g: 12, b: 18 };

  return {
    '50': mixRgb(rgb700, white, 0.93),
    '100': mixRgb(rgb700, white, 0.85),
    '200': mixRgb(rgb700, white, 0.7),
    '300': shade(Math.min(0.76, l700 + 0.36), 0.92),
    '400': shade(Math.min(0.64, l700 + 0.25), 0.96),
    '500': shade(Math.min(0.52, l700 + 0.14), 1.0),
    '600': shade(Math.min(0.46, l700 + 0.07), 1.0),
    '700': rgbToHex(rgb700.r, rgb700.g, rgb700.b),
    '800': mixRgb(rgb700, deepInk, 0.22),
    '900': mixRgb(rgb700, deepInk, 0.42),
    '950': mixRgb(rgb700, deepInk, 0.68),
  };
}

export function normalizeUiTheme(raw?: Partial<UiThemeConfig> | null): UiThemeConfig {
  const input = raw || {};
  return {
    style: VALID_STYLES.includes(input.style as UiThemeStyle) ? (input.style as UiThemeStyle) : DEFAULT_UI_THEME.style,
    primaryHex: normalizeHex(input.primaryHex, DEFAULT_UI_THEME.primaryHex),
    sidebarStyle: VALID_SIDEBAR_STYLES.includes(input.sidebarStyle as UiSidebarStyle)
      ? (input.sidebarStyle as UiSidebarStyle)
      : DEFAULT_UI_THEME.sidebarStyle,
    density: VALID_DENSITIES.includes(input.density as UiDensity)
      ? (input.density as UiDensity)
      : DEFAULT_UI_THEME.density,
    radiusScale: VALID_RADIUS_SCALES.includes(input.radiusScale as UiRadiusScale)
      ? (input.radiusScale as UiRadiusScale)
      : DEFAULT_UI_THEME.radiusScale,
    glassStrength: VALID_GLASS_STRENGTHS.includes(input.glassStrength as UiGlassStrength)
      ? (input.glassStrength as UiGlassStrength)
      : DEFAULT_UI_THEME.glassStrength,
    colorMode: VALID_COLOR_MODES.includes(input.colorMode as UiColorMode)
      ? (input.colorMode as UiColorMode)
      : DEFAULT_UI_THEME.colorMode,
    fontFamily: VALID_FONT_FAMILIES.includes(input.fontFamily as UiFontFamily)
      ? (input.fontFamily as UiFontFamily)
      : DEFAULT_UI_THEME.fontFamily,
  };
}

function getRadiusTokens(scale: UiRadiusScale, style: UiThemeStyle) {
  if (style === 'sharp_erp') {
    if (scale === 'sharp') return { btn: '4px', card: '6px', modal: '8px', input: '4px', nav: '5px' };
    if (scale === 'rounded') return { btn: '10px', card: '12px', modal: '16px', input: '9px', nav: '8px' };
    return { btn: '6px', card: '8px', modal: '12px', input: '6px', nav: '6px' };
  }
  // iOS 27 Liquid Glass scale
  if (scale === 'sharp') return { btn: '8px', card: '12px', modal: '16px', input: '8px', nav: '8px' };
  if (scale === 'rounded') return { btn: '16px', card: '22px', modal: '28px', input: '14px', nav: '14px' };
  return { btn: '12px', card: '18px', modal: '24px', input: '11px', nav: '11px' };
}

function getGlassTokens(strength: UiGlassStrength, isDark: boolean) {
  if (strength === 'subtle') {
    return {
      blur: '12px',
      saturate: '135%',
      surfaceAlpha: isDark ? '0.84' : '0.86',
      chromeAlpha: isDark ? '0.80' : '0.82',
      rimAlpha: isDark ? '0.10' : '0.72',
    };
  }
  if (strength === 'strong') {
    return {
      blur: '28px',
      saturate: '190%',
      surfaceAlpha: isDark ? '0.62' : '0.66',
      chromeAlpha: isDark ? '0.56' : '0.60',
      rimAlpha: isDark ? '0.20' : '0.92',
    };
  }
  return {
    blur: '20px',
    saturate: '165%',
    surfaceAlpha: isDark ? '0.72' : '0.76',
    chromeAlpha: isDark ? '0.66' : '0.70',
    rimAlpha: isDark ? '0.14' : '0.84',
  };
}

export function applyUiThemeToDocument(themeInput: Partial<UiThemeConfig> | null | undefined, isDark: boolean): UiThemeConfig {
  const theme = normalizeUiTheme(themeInput);
  if (typeof document === 'undefined') return theme;

  const root = document.documentElement;
  const palette = generateAccentPalette(theme.primaryHex);
  const radii = getRadiusTokens(theme.radiusScale, theme.style);
  const glass = getGlassTokens(theme.glassStrength, isDark);
  const accentRgb = hexToRgb(palette['700']);
  const accentRgbLight = hexToRgb(palette['400']);

  root.dataset.uiTheme = theme.style;
  root.dataset.uiSidebar = theme.sidebarStyle;
  root.dataset.uiDensity = theme.density;
  root.dataset.uiRadius = theme.radiusScale;
  root.dataset.uiGlass = theme.glassStrength;
  root.dataset.uiFont = theme.fontFamily;
  ensureUiFontLoaded(theme.fontFamily);

  (Object.keys(palette) as AccentShadeKey[]).forEach((shade) => {
    root.style.setProperty(`--ui-accent-${shade}`, palette[shade]);
  });

  root.style.setProperty('--ui-accent-rgb', `${accentRgb.r} ${accentRgb.g} ${accentRgb.b}`);
  root.style.setProperty('--ui-accent-glow-rgb', `${accentRgbLight.r} ${accentRgbLight.g} ${accentRgbLight.b}`);
  root.style.setProperty('--ui-font-sans', FONT_FAMILY_STACKS[theme.fontFamily]);

  root.style.setProperty('--ui-radius-btn', radii.btn);
  root.style.setProperty('--ui-radius-card', radii.card);
  root.style.setProperty('--ui-radius-modal', radii.modal);
  root.style.setProperty('--ui-radius-input', radii.input);
  root.style.setProperty('--ui-radius-nav', radii.nav);

  root.style.setProperty('--ui-glass-blur', glass.blur);
  root.style.setProperty('--ui-glass-saturate', glass.saturate);
  root.style.setProperty('--ui-glass-surface-alpha', glass.surfaceAlpha);
  root.style.setProperty('--ui-glass-chrome-alpha', glass.chromeAlpha);
  root.style.setProperty('--ui-glass-rim-alpha', glass.rimAlpha);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', isDark ? '#0B1220' : palette['700']);
  }

  return theme;
}

export function readCachedUiTheme(): UiThemeConfig {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_UI_THEME;
    const raw = localStorage.getItem(UI_THEME_CACHE_KEY);
    if (!raw) return DEFAULT_UI_THEME;
    return normalizeUiTheme(JSON.parse(raw));
  } catch {
    return DEFAULT_UI_THEME;
  }
}

export function cacheUiTheme(theme: UiThemeConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(UI_THEME_CACHE_KEY, JSON.stringify(normalizeUiTheme(theme)));
  } catch {
    // ignore storage quota errors
  }
}
