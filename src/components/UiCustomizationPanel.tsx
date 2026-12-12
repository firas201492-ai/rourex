import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Monitor,
  Palette,
  Printer,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type {
  AppSettings,
  PrintPaperSize,
  UiAccentColor,
  UiDateFormat,
  UiDefaultTab,
  UiFontScale,
  UiNumeralSystem,
  UiPreferences,
  UiSidebarStyle,
  UiTableDensity,
  UiThemeMode,
  UserRole,
} from '../core/types';
import { DEFAULT_UI_PREFERENCES, UI_ACCENT_META } from '../core/uiPreferences';

interface UiCustomizationPanelProps {
  preferences: UiPreferences;
  onSavePreferences: (patch: Partial<UiPreferences>) => Promise<void>;
  settings?: AppSettings;
  canEditBranding?: boolean;
  onRefreshSettings?: () => Promise<void>;
  userRole?: UserRole;
  onOpenPrintStudio?: () => void;
}

const WIDGET_LABELS: Array<{ key: keyof UiPreferences['dashboardWidgets']; label: string }> = [
  { key: 'cashFlow', label: 'بطاقة توقعات السيولة النقدية (7 / 30 يوماً)' },
  { key: 'salesTarget', label: 'بطاقة تقدم هدف المبيعات الشهري' },
  { key: 'alerts', label: 'تنبيهات الجوازات والرحلات والذمم' },
  { key: 'upcomingBookings', label: 'جدول الرحلات والحجوزات القادمة' },
  { key: 'serviceProfitability', label: 'ربحية الخدمات السياحية' },
  { key: 'recentInvoices', label: 'أحدث الفواتير المسجلة' },
];

export function UiCustomizationPanel({
  preferences,
  onSavePreferences,
  settings,
  canEditBranding = false,
  onRefreshSettings,
  userRole = 'ADMIN',
  onOpenPrintStudio,
}: UiCustomizationPanelProps) {
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const [brandTitle, setBrandTitle] = useState(settings?.brandTitle || 'ميزان للسياحة والمحاسبة');
  const [companySlogan, setCompanySlogan] = useState(settings?.companySlogan || '');
  const [companyName, setCompanyName] = useState(settings?.companyName || '');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(settings?.logoDataUrl || null);
  const [companyPhone, setCompanyPhone] = useState(settings?.companyPhone || '');
  const [companyEmail, setCompanyEmail] = useState(settings?.companyEmail || '');
  const [companyAddress, setCompanyAddress] = useState(settings?.companyAddress || '');
  const [licenseNumber, setLicenseNumber] = useState(settings?.licenseNumber || '');
  const [printFooterNote, setPrintFooterNote] = useState(settings?.printFooterNote || '');
  const [printPaperSize, setPrintPaperSize] = useState<PrintPaperSize>(settings?.printPaperSize || 'A4');
  const [showQrOnVoucher, setShowQrOnVoucher] = useState(settings?.showQrOnVoucher !== false);
  const [savingBranding, setSavingBranding] = useState(false);
  const [brandingNotice, setBrandingNotice] = useState<string | null>(null);
  const [brandingError, setBrandingError] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    setBrandTitle(settings.brandTitle || 'ميزان للسياحة والمحاسبة');
    setCompanySlogan(settings.companySlogan || '');
    setCompanyName(settings.companyName || '');
    setLogoDataUrl(settings.logoDataUrl || null);
    setCompanyPhone(settings.companyPhone || '');
    setCompanyEmail(settings.companyEmail || '');
    setCompanyAddress(settings.companyAddress || '');
    setLicenseNumber(settings.licenseNumber || '');
    setPrintFooterNote(settings.printFooterNote || '');
    setPrintPaperSize(settings.printPaperSize || 'A4');
    setShowQrOnVoucher(settings.showQrOnVoucher !== false);
  }, [settings]);

  async function applyPersonalPatch(patch: Partial<UiPreferences>, successText = 'تم حفظ تفضيلات الواجهة الشخصية.') {
    setSavingPrefs(true);
    setPrefsError(null);
    setPrefsNotice(null);
    try {
      await onSavePreferences(patch);
      setPrefsNotice(successText);
    } catch (err) {
      setPrefsError(err instanceof Error ? err.message : 'تعذر حفظ تفضيلات الواجهة');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleResetPersonalDefaults() {
    const target = settings?.defaultUiPreferences || DEFAULT_UI_PREFERENCES;
    await applyPersonalPatch(target, 'تمت استعادة تفضيلات الواجهة الافتراضية بنجاح.');
  }

  function handleLogoFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setBrandingError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) {
      setBrandingError('حجم ملف الشعار يجب ألا يتجاوز 500 كيلوبايت.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoDataUrl(reader.result);
      }
    };
    reader.onerror = () => {
      setBrandingError('تعذر قراءة ملف الشعار المختار.');
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveBrandingSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSavingBranding(true);
    setBrandingNotice(null);
    setBrandingError(null);
    try {
      await apiClient.updateSettings({
        companyName: companyName.trim() || undefined,
        brandTitle: brandTitle.trim() || 'ميزان للسياحة والمحاسبة',
        companySlogan: companySlogan.trim(),
        logoDataUrl: logoDataUrl || '',
        companyPhone: companyPhone.trim(),
        companyEmail: companyEmail.trim(),
        companyAddress: companyAddress.trim(),
        licenseNumber: licenseNumber.trim(),
        printFooterNote: printFooterNote.trim(),
        printPaperSize,
        showQrOnVoucher,
      });
      if (onRefreshSettings) await onRefreshSettings();
      setBrandingNotice('تم حفظ الهوية البصرية وإعدادات الطباعة والفواتير بنجاح.');
    } catch (err) {
      setBrandingError(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الهوية البصرية');
    } finally {
      setSavingBranding(false);
    }
  }

  async function handleSaveAsCompanyDefaultUi() {
    setSavingBranding(true);
    setBrandingNotice(null);
    setBrandingError(null);
    try {
      await apiClient.updateSettings({
        defaultUiPreferences: preferences,
      });
      if (onRefreshSettings) await onRefreshSettings();
      setBrandingNotice('تم اعتماد تفضيلات الواجهة الحالية كإعداد افتراضي لجميع المستخدمين الجدد.');
    } catch (err) {
      setBrandingError(err instanceof Error ? err.message : 'تعذر حفظ الإعداد الافتراضي للشركة');
    } finally {
      setSavingBranding(false);
    }
  }

  const allowedLandingTabs: Array<{ id: UiDefaultTab; label: string }> = [
    { id: 'dashboard', label: 'لوحة المتابعة الرئيسية' },
    { id: 'bookings', label: 'الحجوزات والرحلات' },
    { id: 'invoices', label: 'الفواتير الضريبية' },
    ...(userRole !== 'VIEWER' ? [{ id: 'vouchers' as UiDefaultTab, label: 'السندات والعملاء' }] : []),
    { id: 'reports', label: 'التقارير المالية' },
  ];

  return (
    <div className="space-y-6">
      {/* Personal UI Preferences Section */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-start gap-2.5">
            <Palette className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
            <div>
              <h3 className="text-base font-bold text-slate-900">تفضيلات الواجهة الشخصية</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                تُحفظ تلقائياً لحسابك الشخصي وتُطبّق فوراً عند كل تسجيل دخول (المظهر، الألوان، الكثافة، الأرقام)
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingPrefs}
            onClick={handleResetPersonalDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
        </div>

        {prefsNotice && (
          <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2">
            {prefsNotice}
          </div>
        )}
        {prefsError && (
          <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2">
            {prefsError}
          </div>
        )}

        {/* Accent Color Swatches */}
        <div>
          <div className="text-xs font-semibold text-slate-800 mb-2">لون الهوية الأساسي (Accent Color)</div>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(UI_ACCENT_META) as UiAccentColor[]).map((colorKey) => {
              const meta = UI_ACCENT_META[colorKey];
              const active = preferences.accentColor === colorKey;
              return (
                <button
                  key={colorKey}
                  type="button"
                  disabled={savingPrefs}
                  onClick={() => applyPersonalPatch({ accentColor: colorKey })}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'border-slate-900 bg-slate-100 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className={`w-4 h-4 rounded-full ${meta.swatchClass} inline-flex items-center justify-center text-white`}>
                    {active && <Check className="w-2.5 h-2.5" />}
                  </span>
                  <span>{meta.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Theme, Sidebar Style, Density, Font Scale */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="ui-theme-mode" className="block text-xs font-semibold text-slate-800 mb-1.5">
              مظهر الإضاءة
            </label>
            <select
              id="ui-theme-mode"
              disabled={savingPrefs}
              value={preferences.themeMode}
              onChange={(e) => applyPersonalPatch({ themeMode: e.target.value as UiThemeMode })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="light">الوضع الفاتح (نهاري)</option>
              <option value="dark">الوضع الداكن (ليلي)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ui-sidebar-style" className="block text-xs font-semibold text-slate-800 mb-1.5">
              نمط القائمة الجانبية
            </label>
            <select
              id="ui-sidebar-style"
              disabled={savingPrefs}
              value={preferences.sidebarStyle}
              onChange={(e) => applyPersonalPatch({ sidebarStyle: e.target.value as UiSidebarStyle })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="dark">داكن (كحلي احترافي)</option>
              <option value="light">فاتح (أبيض نظيف)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ui-table-density" className="block text-xs font-semibold text-slate-800 mb-1.5">
              كثافة الجداول
            </label>
            <select
              id="ui-table-density"
              disabled={savingPrefs}
              value={preferences.tableDensity}
              onChange={(e) => applyPersonalPatch({ tableDensity: e.target.value as UiTableDensity })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="comfortable">مريح (مسافات قياسية)</option>
              <option value="compact">مكثف (صفوف أكثر في الشاشة)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ui-font-scale" className="block text-xs font-semibold text-slate-800 mb-1.5">
              حجم الخط العام
            </label>
            <select
              id="ui-font-scale"
              disabled={savingPrefs}
              value={preferences.fontScale}
              onChange={(e) => applyPersonalPatch({ fontScale: e.target.value as UiFontScale })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="sm">صغير (مناسب للشاشات الصغيرة)</option>
              <option value="md">قياسي (16px)</option>
              <option value="lg">كبير (مريح للقراءة)</option>
            </select>
          </div>
        </div>

        {/* Landing Tab, Date Format, Numeral System */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="ui-default-tab" className="block text-xs font-semibold text-slate-800 mb-1.5">
              الشاشة الافتراضية عند الدخول
            </label>
            <select
              id="ui-default-tab"
              disabled={savingPrefs}
              value={preferences.defaultTab}
              onChange={(e) => applyPersonalPatch({ defaultTab: e.target.value as UiDefaultTab })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {allowedLandingTabs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ui-date-format" className="block text-xs font-semibold text-slate-800 mb-1.5">
              صيغة عرض التاريخ
            </label>
            <select
              id="ui-date-format"
              disabled={savingPrefs}
              value={preferences.dateFormat}
              onChange={(e) => applyPersonalPatch({ dateFormat: e.target.value as UiDateFormat })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="YYYY-MM-DD">YYYY-MM-DD (2026-11-30)</option>
              <option value="DD/MM/YYYY">DD/MM/YYYY (30/11/2026)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ui-numerals" className="block text-xs font-semibold text-slate-800 mb-1.5">
              نظام الأرقام في الواجهة
            </label>
            <select
              id="ui-numerals"
              disabled={savingPrefs}
              value={preferences.numeralSystem}
              onChange={(e) => applyPersonalPatch({ numeralSystem: e.target.value as UiNumeralSystem })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="latn">أرقام لاتينية قياسية (1234.50)</option>
              <option value="arab">أرقام عربية مشرقية (١٢٣٤.٥٠)</option>
            </select>
          </div>
        </div>

        {/* Navigation & Dashboard Widgets */}
        <div className="space-y-3 pt-2 border-t border-slate-200">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.showRemotePortalNav}
              disabled={savingPrefs}
              onChange={(e) => applyPersonalPatch({ showRemotePortalNav: e.target.checked })}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>إظهار رابط «بوابة الجوال عن بُعد» في القائمة الجانبية</span>
          </label>

          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 mb-2">
              <Monitor className="w-3.5 h-3.5 text-teal-700" />
              <span>البطاقات والأقسام المعروضة في لوحة المتابعة</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {WIDGET_LABELS.map((w) => (
                <label
                  key={w.key}
                  className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={preferences.dashboardWidgets[w.key]}
                    disabled={savingPrefs}
                    onChange={(e) =>
                      applyPersonalPatch({
                        dashboardWidgets: {
                          ...preferences.dashboardWidgets,
                          [w.key]: e.target.checked,
                        },
                      })
                    }
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>{w.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Company Branding & Print Settings (Admin Only) */}
      {canEditBranding && settings && (
        <form onSubmit={handleSaveBrandingSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-start gap-2.5">
              <Building2 className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
              <div>
                <h3 className="text-base font-bold text-slate-900">الهوية البصرية للشركة وإعدادات الطباعة والقسائم</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  تظهر هذه البيانات في شاشة الدخول، القائمة الجانبية، الفواتير الضريبية، قسائم السفر، وبوابة العميل
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenPrintStudio && (
                <button
                  type="button"
                  onClick={onOpenPrintStudio}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>فتح استوديو تصميم المطبوعات</span>
                </button>
              )}
              <button
                type="button"
                disabled={savingBranding}
                onClick={handleSaveAsCompanyDefaultUi}
                className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer"
              >
                اعتماد مظهري الحالي كافتراضي للشركة
              </button>
            </div>
          </div>

          {brandingNotice && (
            <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2">
              {brandingNotice}
            </div>
          )}
          {brandingError && (
            <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2">
              {brandingError}
            </div>
          )}

          {/* Logo upload + preview */}
          <div className="flex flex-wrap items-center gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="w-16 h-16 rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
              {logoDataUrl ? (
                <img src={logoDataUrl} alt="شعار الشركة" className="w-full h-full object-contain p-1" />
              ) : (
                <Building2 className="w-6 h-6 text-slate-400" />
              )}
            </div>
            <div className="flex-1 min-w-[200px] space-y-1.5">
              <div className="text-xs font-semibold text-slate-800">شعار الشركة (Logo — PNG / JPG / WEBP / SVG حتى 500KB)</div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>رفع شعار جديد</span>
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleLogoFileChange}
                    className="sr-only"
                  />
                </label>
                {logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl(null)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>إزالة الشعار</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="br-company-name" className="block text-xs font-medium text-slate-700 mb-1">
                الاسم التجاري / القانوني للشركة
              </label>
              <input
                id="br-company-name"
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label htmlFor="br-brand-title" className="block text-xs font-medium text-slate-700 mb-1">
                عنوان النظام في الترويسة والقائمة
              </label>
              <input
                id="br-brand-title"
                type="text"
                value={brandTitle}
                onChange={(e) => setBrandTitle(e.target.value)}
                placeholder="ميزان للسياحة والمحاسبة"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="br-slogan" className="block text-xs font-medium text-slate-700 mb-1">
                الشعار النصي المختصر (Slogan)
              </label>
              <input
                id="br-slogan"
                type="text"
                value={companySlogan}
                onChange={(e) => setCompanySlogan(e.target.value)}
                placeholder="مثال: حلول السفر والسياحة المتكاملة"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="br-phone" className="block text-xs font-medium text-slate-700 mb-1">
                هاتف الشركة في المطبوعات
              </label>
              <input
                id="br-phone"
                type="text"
                dir="ltr"
                value={companyPhone}
                onChange={(e) => setCompanyPhone(e.target.value)}
                placeholder="+964 770 000 0000"
                className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="br-email" className="block text-xs font-medium text-slate-700 mb-1">
                البريد الإلكتروني الرسمي
              </label>
              <input
                id="br-email"
                type="email"
                dir="ltr"
                value={companyEmail}
                onChange={(e) => setCompanyEmail(e.target.value)}
                placeholder="info@agency.com"
                className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="br-license" className="block text-xs font-medium text-slate-700 mb-1">
                رقم الترخيص السياحي / IATA
              </label>
              <input
                id="br-license"
                type="text"
                dir="ltr"
                value={licenseNumber}
                onChange={(e) => setLicenseNumber(e.target.value)}
                placeholder="IATA-000000"
                className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="br-address" className="block text-xs font-medium text-slate-700 mb-1">
                عنوان المكتب / الفرع
              </label>
              <input
                id="br-address"
                type="text"
                value={companyAddress}
                onChange={(e) => setCompanyAddress(e.target.value)}
                placeholder="بغداد — المنصور — شارع 14 رمضان"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="br-paper-size" className="block text-xs font-medium text-slate-700 mb-1">
                مقاس ورق الطباعة الافتراضي
              </label>
              <div className="flex items-center gap-2">
                <Printer className="w-4 h-4 text-slate-400 shrink-0" />
                <select
                  id="br-paper-size"
                  value={printPaperSize}
                  onChange={(e) => setPrintPaperSize(e.target.value as PrintPaperSize)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="A4">ورق رسمي A4 (قياسي)</option>
                  <option value="THERMAL_80">إيصال حراري 80mm (POS / كاشير)</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="br-footer" className="block text-xs font-medium text-slate-700 mb-1">
              ملاحظة وتذييل المطبوعات الثابت (الحساب البنكي، الشروط والأحكام)
            </label>
            <textarea
              id="br-footer"
              rows={2}
              value={printFooterNote}
              onChange={(e) => setPrintFooterNote(e.target.value)}
              placeholder="مثال: التذاكر المصدرة تخضع لشروط شركة الطيران · للمساعدة على مدار الساعة يرجى التواصل معنا..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={showQrOnVoucher}
                onChange={(e) => setShowQrOnVoucher(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              <span>إظهار الرقم الضريبي ورمز الاستجابة السريعة في القسائم والفواتير</span>
            </label>

            <button
              type="submit"
              disabled={savingBranding}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {savingBranding ? 'جاري الحفظ...' : 'حفظ الهوية البصرية وإعدادات الطباعة'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
