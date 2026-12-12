import type {
  AppSettings,
  UiAccentColor,
  UiDateFormat,
  UiDefaultTab,
  UiFontScale,
  UiNumeralSystem,
  UiPreferences,
  UiSidebarStyle,
  UiTableDensity,
  UiThemeMode,
} from './types';

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  accentColor: 'royal',
  themeMode: 'dark',
  sidebarStyle: 'dark',
  tableDensity: 'comfortable',
  fontScale: 'md',
  defaultTab: 'dashboard',
  dateFormat: 'YYYY-MM-DD',
  numeralSystem: 'latn',
  showRemotePortalNav: true,
  dashboardWidgets: {
    cashFlow: true,
    salesTarget: true,
    alerts: true,
    upcomingBookings: true,
    serviceProfitability: true,
    recentInvoices: true,
  },
};

const VALID_ACCENTS: UiAccentColor[] = ['teal', 'navy', 'royal', 'emerald', 'amber'];
const VALID_THEMES: UiThemeMode[] = ['light', 'dark'];
const VALID_SIDEBARS: UiSidebarStyle[] = ['dark', 'light'];
const VALID_DENSITIES: UiTableDensity[] = ['comfortable', 'compact'];
const VALID_SCALES: UiFontScale[] = ['sm', 'md', 'lg'];
const VALID_TABS: UiDefaultTab[] = ['dashboard', 'bookings', 'invoices', 'vouchers', 'reports'];
const VALID_DATE_FORMATS: UiDateFormat[] = ['YYYY-MM-DD', 'DD/MM/YYYY'];
const VALID_NUMERALS: UiNumeralSystem[] = ['latn', 'arab'];

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

let activeDateFormat: UiDateFormat = 'YYYY-MM-DD';
let activeNumeralSystem: UiNumeralSystem = 'latn';

export function setActiveUiFormatting(dateFormat: UiDateFormat, numeralSystem: UiNumeralSystem): void {
  activeDateFormat = VALID_DATE_FORMATS.includes(dateFormat) ? dateFormat : 'YYYY-MM-DD';
  activeNumeralSystem = VALID_NUMERALS.includes(numeralSystem) ? numeralSystem : 'latn';
}

export function getActiveNumeralSystem(): UiNumeralSystem {
  return activeNumeralSystem;
}

export function getActiveDateFormat(): UiDateFormat {
  return activeDateFormat;
}

export function formatDigitsForUi(value: string | number, numeralSystem: UiNumeralSystem = activeNumeralSystem): string {
  const str = String(value);
  if (numeralSystem !== 'arab') return str;
  return str.replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[Number(d)] ?? d);
}

export function formatUiDate(
  isoDate: string | null | undefined,
  dateFormat: UiDateFormat = activeDateFormat,
  numeralSystem: UiNumeralSystem = activeNumeralSystem
): string {
  if (!isoDate) return '—';
  const clean = String(isoDate).trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return formatDigitsForUi(clean, numeralSystem);
  }
  const [, yyyy, mm, dd] = match;
  const formatted = dateFormat === 'DD/MM/YYYY' ? `${dd}/${mm}/${yyyy}` : `${yyyy}-${mm}-${dd}`;
  return formatDigitsForUi(formatted, numeralSystem);
}

export function normalizeUiPreferences(
  raw: unknown,
  fallback: UiPreferences = DEFAULT_UI_PREFERENCES
): UiPreferences {
  const base = fallback || DEFAULT_UI_PREFERENCES;
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      dashboardWidgets: { ...base.dashboardWidgets },
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawWidgets =
    obj.dashboardWidgets && typeof obj.dashboardWidgets === 'object'
      ? (obj.dashboardWidgets as Record<string, unknown>)
      : {};

  return {
    accentColor: VALID_ACCENTS.includes(obj.accentColor as UiAccentColor)
      ? (obj.accentColor as UiAccentColor)
      : base.accentColor,
    themeMode: VALID_THEMES.includes(obj.themeMode as UiThemeMode)
      ? (obj.themeMode as UiThemeMode)
      : base.themeMode,
    sidebarStyle: VALID_SIDEBARS.includes(obj.sidebarStyle as UiSidebarStyle)
      ? (obj.sidebarStyle as UiSidebarStyle)
      : base.sidebarStyle,
    tableDensity: VALID_DENSITIES.includes(obj.tableDensity as UiTableDensity)
      ? (obj.tableDensity as UiTableDensity)
      : base.tableDensity,
    fontScale: VALID_SCALES.includes(obj.fontScale as UiFontScale)
      ? (obj.fontScale as UiFontScale)
      : base.fontScale,
    defaultTab: VALID_TABS.includes(obj.defaultTab as UiDefaultTab)
      ? (obj.defaultTab as UiDefaultTab)
      : base.defaultTab,
    dateFormat: VALID_DATE_FORMATS.includes(obj.dateFormat as UiDateFormat)
      ? (obj.dateFormat as UiDateFormat)
      : base.dateFormat,
    numeralSystem: VALID_NUMERALS.includes(obj.numeralSystem as UiNumeralSystem)
      ? (obj.numeralSystem as UiNumeralSystem)
      : base.numeralSystem,
    showRemotePortalNav:
      typeof obj.showRemotePortalNav === 'boolean' ? obj.showRemotePortalNav : base.showRemotePortalNav,
    dashboardWidgets: {
      cashFlow:
        typeof rawWidgets.cashFlow === 'boolean' ? rawWidgets.cashFlow : base.dashboardWidgets.cashFlow,
      salesTarget:
        typeof rawWidgets.salesTarget === 'boolean' ? rawWidgets.salesTarget : base.dashboardWidgets.salesTarget,
      alerts: typeof rawWidgets.alerts === 'boolean' ? rawWidgets.alerts : base.dashboardWidgets.alerts,
      upcomingBookings:
        typeof rawWidgets.upcomingBookings === 'boolean'
          ? rawWidgets.upcomingBookings
          : base.dashboardWidgets.upcomingBookings,
      serviceProfitability:
        typeof rawWidgets.serviceProfitability === 'boolean'
          ? rawWidgets.serviceProfitability
          : base.dashboardWidgets.serviceProfitability,
      recentInvoices:
        typeof rawWidgets.recentInvoices === 'boolean'
          ? rawWidgets.recentInvoices
          : base.dashboardWidgets.recentInvoices,
    },
  };
}

export function applyUiPreferencesToDocument(
  prefs: UiPreferences,
  settings?: Partial<Pick<AppSettings, 'brandTitle' | 'companyName' | 'printPaperSize' | 'printDesign'>>
): void {
  setActiveUiFormatting(prefs.dateFormat, prefs.numeralSystem);
  if (typeof document === 'undefined') return;

  const root = document.documentElement;
  root.setAttribute('data-theme', prefs.themeMode);
  root.setAttribute('data-accent', prefs.accentColor);
  root.setAttribute('data-density', prefs.tableDensity);
  root.setAttribute('data-font-scale', prefs.fontScale);
  const effectivePaperSize =
    settings?.printDesign?.paperSize || (settings?.printPaperSize === 'THERMAL_80' ? 'THERMAL_80' : 'A4');
  root.setAttribute('data-paper-size', effectivePaperSize);
  root.setAttribute('data-print-margin', settings?.printDesign?.marginSize || 'normal');
  root.setAttribute('data-print-font-scale', settings?.printDesign?.fontScale || 'md');

  const title = settings?.brandTitle?.trim() || settings?.companyName?.trim();
  if (title) {
    document.title = `${title} — نظام السياحة والمحاسبة`;
  }
}

export const UI_ACCENT_META: Record<
  UiAccentColor,
  { label: string; swatchClass: string }
> = {
  teal: { label: 'التركوازي (الافتراضي)', swatchClass: 'bg-teal-700' },
  navy: { label: 'الكحلي الفاخر', swatchClass: 'bg-slate-800' },
  royal: { label: 'الأزرق الملكي', swatchClass: 'bg-blue-700' },
  emerald: { label: 'الأخضر الزمردي', swatchClass: 'bg-emerald-700' },
  amber: { label: 'الذهبي الدافئ', swatchClass: 'bg-amber-700' },
};
