import React from 'react';
import {
  PRINT_ACCENT_PALETTES,
  getPrintSheetMetrics,
  getPrintStructureStyles,
  resolveEffectivePrintDesign,
  type PrintDesignConfig,
  type PrintDocumentType,
  type PrintLogoSize,
} from '../core/printDesign';
import type { AppSettings } from '../core/types';
import { formatUiDate } from '../core/uiPreferences';

export type PrintableCompanySettings = Partial<
  Pick<
    AppSettings,
    | 'companyName'
    | 'brandTitle'
    | 'companySlogan'
    | 'logoDataUrl'
    | 'stampDataUrl'
    | 'companyPhone'
    | 'companyEmail'
    | 'companyAddress'
    | 'licenseNumber'
    | 'taxNumber'
    | 'printFooterNote'
    | 'printPaperSize'
    | 'showQrOnVoucher'
    | 'printDesign'
  >
>;

const LOGO_SIZE_CLASS: Record<PrintLogoSize, string> = {
  sm: 'w-11 h-11',
  md: 'w-16 h-16',
  lg: 'w-22 h-22',
};

export function PrintWatermark({
  settings,
  designOverride,
  documentType,
  cancelled = false,
}: {
  settings: PrintableCompanySettings;
  designOverride?: PrintDesignConfig;
  documentType?: PrintDocumentType;
  cancelled?: boolean;
}) {
  const design = designOverride || resolveEffectivePrintDesign(settings, documentType);
  if (!cancelled && !design.showWatermark) return null;

  const text = cancelled
    ? 'ملغى · CANCELLED'
    : design.watermarkText?.trim() || settings.companyName?.trim() || 'نسخة رسمية';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden z-0 print-preserve-accent"
    >
      <div
        className="font-extrabold tracking-widest text-center uppercase whitespace-nowrap px-6 print-preserve-accent"
        style={{
          transform: 'rotate(-26deg)',
          fontSize: design.paperSize === 'THERMAL_80' ? '1.6rem' : '3.25rem',
          color: cancelled ? 'rgba(220, 38, 38, 0.12)' : 'rgba(15, 23, 42, 0.055)',
          letterSpacing: '0.06em',
        }}
      >
        {text}
      </div>
    </div>
  );
}

/**
 * Optional decorative inner charter/ticket frame rendered inside .erp-paper-sheet
 * so structures like `executive_frame` and `airline_ticket` have distinct sheet geometry.
 */
export function PrintSheetStructureOverlay({
  settings,
  designOverride,
  documentType,
}: {
  settings: PrintableCompanySettings;
  designOverride?: PrintDesignConfig;
  documentType?: PrintDocumentType;
}) {
  const design = designOverride || resolveEffectivePrintDesign(settings, documentType);
  const palette = PRINT_ACCENT_PALETTES[design.accentColor] || PRINT_ACCENT_PALETTES.royal;

  if (design.paperSize === 'THERMAL_80') return null;

  if (design.templateStyle === 'executive_frame') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-2.5 rounded-md border print-preserve-accent z-0"
        style={{ borderColor: palette.primaryHex, opacity: 0.45 }}
      />
    );
  }

  if (design.templateStyle === 'airline_ticket') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-1.5 print-preserve-accent z-0"
        style={{
          backgroundImage: `repeating-linear-gradient(90deg, ${palette.primaryHex} 0 14px, transparent 14px 20px)`,
        }}
      />
    );
  }

  return null;
}

export interface PrintDocumentHeaderProps {
  settings: PrintableCompanySettings;
  designOverride?: PrintDesignConfig;
  documentType?: PrintDocumentType;
  documentTypeLabel: string;
  documentNumber?: string | null;
  documentDate?: string | null;
  subtitle?: string | null;
  statusBadge?: string | null;
  extraMeta?: Array<{ label: string; value: string; ltr?: boolean }>;
  qrDataUrl?: string | null;
  qrCaption?: string;
}

export function PrintDocumentHeader({
  settings,
  designOverride,
  documentType,
  documentTypeLabel,
  documentNumber,
  documentDate,
  subtitle,
  statusBadge,
  extraMeta = [],
  qrDataUrl,
  qrCaption,
}: PrintDocumentHeaderProps) {
  const design = designOverride || resolveEffectivePrintDesign(settings, documentType);
  const palette = PRINT_ACCENT_PALETTES[design.accentColor] || PRINT_ACCENT_PALETTES.royal;
  const logoSizeClass = design.paperSize === 'THERMAL_80' ? 'w-12 h-12' : LOGO_SIZE_CLASS[design.logoSize];

  const style = design.templateStyle;
  const isCompact = style === 'compact' || design.paperSize === 'THERMAL_80';
  const isModern = style === 'modern';
  const isExecutive = style === 'executive_frame';
  const isSplitBanner = style === 'split_banner';
  const isTicket = style === 'airline_ticket';
  const isMinimal = style === 'minimal_editorial';

  const showLogo = design.showLogo && Boolean(settings.logoDataUrl);
  const showQr = design.showQrCode && Boolean(qrDataUrl);
  const customTagline = design.headerTitleAr?.trim() || subtitle?.trim() || '';

  const companyBlock = (alignCenter = false, onDarkBanner = false) => (
    <div
      className={`flex ${
        alignCenter ? 'flex-col items-center text-center' : 'items-start'
      } gap-3 min-w-0`}
    >
      {showLogo && settings.logoDataUrl && (
        <img
          src={settings.logoDataUrl}
          alt={settings.companyName || 'شعار الشركة'}
          className={`${logoSizeClass} object-contain border rounded-lg bg-white p-1 shrink-0`}
          style={{ borderColor: onDarkBanner ? 'rgba(255,255,255,0.45)' : palette.borderHex }}
        />
      )}
      <div className="min-w-0">
        <h2
          className={`${isCompact ? 'text-lg' : 'text-xl'} font-extrabold ${
            onDarkBanner ? 'text-white' : 'text-slate-900'
          } leading-snug break-words`}
        >
          {settings.companyName || 'شركة السياحة والسفر'}
        </h2>
        {settings.companySlogan && (
          <p
            className={`text-xs font-semibold mt-0.5 ${onDarkBanner ? 'text-white/90' : 'print-preserve-accent'}`}
            style={onDarkBanner ? undefined : { color: palette.badgeTextHex }}
          >
            {settings.companySlogan}
          </p>
        )}
        {customTagline && (
          <p className={`text-xs mt-0.5 ${onDarkBanner ? 'text-white/85' : 'text-slate-600'}`}>{customTagline}</p>
        )}
        {design.showTaxAndLicense && (settings.taxNumber || settings.licenseNumber) && (
          <div
            className={`flex flex-wrap ${alignCenter ? 'justify-center' : ''} gap-x-3 gap-y-0.5 text-[11px] mt-1 ${
              onDarkBanner ? 'text-white/85' : 'text-slate-600'
            }`}
          >
            {settings.taxNumber && (
              <span className="font-mono" dir="ltr">
                VAT: {settings.taxNumber}
              </span>
            )}
            {settings.licenseNumber && (
              <span className="font-mono" dir="ltr">
                Lic: {settings.licenseNumber}
              </span>
            )}
          </div>
        )}
        {design.showCompanyContact &&
          (settings.companyPhone || settings.companyEmail || settings.companyAddress) && (
            <div
              className={`flex flex-wrap ${alignCenter ? 'justify-center' : ''} gap-x-3 gap-y-0.5 text-[11px] mt-0.5 ${
                onDarkBanner ? 'text-white/80' : 'text-slate-500'
              }`}
            >
              {settings.companyPhone && (
                <span className="font-mono" dir="ltr">
                  {settings.companyPhone}
                </span>
              )}
              {settings.companyEmail && (
                <span className="font-mono" dir="ltr">
                  {settings.companyEmail}
                </span>
              )}
              {settings.companyAddress && <span>{settings.companyAddress}</span>}
            </div>
          )}
      </div>
    </div>
  );

  const documentMetaBlock = (alignRight = false, onDarkBanner = false) => (
    <div className={`flex items-start gap-3 shrink-0 ${alignRight ? 'text-right' : 'text-left'}`}>
      <div className="space-y-0.5 min-w-0">
        {isMinimal ? (
          <div
            className="text-xs font-extrabold uppercase tracking-wide print-preserve-accent"
            style={{ color: palette.badgeTextHex }}
          >
            {documentTypeLabel}
            {statusBadge ? ` (${statusBadge})` : ''}
          </div>
        ) : (
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-bold ${
              onDarkBanner ? 'bg-white text-slate-900' : 'print-preserve-accent'
            }`}
            style={
              onDarkBanner
                ? { color: palette.badgeTextHex }
                : {
                    backgroundColor: palette.softBgHex,
                    color: palette.badgeTextHex,
                    border: `1px solid ${palette.borderHex}`,
                  }
            }
          >
            <span>{documentTypeLabel}</span>
            {statusBadge && <span>({statusBadge})</span>}
          </div>
        )}
        {documentNumber && (
          <div
            className={`${isCompact ? 'text-sm' : 'text-base'} font-extrabold font-mono mt-1 ${
              onDarkBanner ? 'text-white' : 'text-slate-900'
            }`}
            dir="ltr"
          >
            {documentNumber}
          </div>
        )}
        {documentDate && (
          <div
            className={`text-[11px] font-mono ${onDarkBanner ? 'text-white/85' : 'text-slate-500'}`}
            dir="ltr"
          >
            {formatUiDate(documentDate)}
          </div>
        )}
        {extraMeta.map((item, idx) => (
          <div key={idx} className={`text-[11px] ${onDarkBanner ? 'text-white/90' : 'text-slate-600'}`}>
            <span className={onDarkBanner ? 'text-white/75' : 'text-slate-500'}>{item.label}: </span>
            <span className={item.ltr ? 'font-mono font-semibold' : 'font-semibold'} dir={item.ltr ? 'ltr' : undefined}>
              {item.value}
            </span>
          </div>
        ))}
      </div>
      {showQr && qrDataUrl && (
        <div className="text-center shrink-0">
          <img
            src={qrDataUrl}
            alt={qrCaption || 'رمز الاستجابة السريعة'}
            className={`${isCompact ? 'w-14 h-14' : 'w-20 h-20'} border rounded bg-white p-0.5`}
            style={{ borderColor: onDarkBanner ? 'rgba(255,255,255,0.6)' : palette.borderHex }}
          />
          {qrCaption && (
            <div className={`text-[9px] mt-0.5 font-mono ${onDarkBanner ? 'text-white/85' : 'text-slate-500'}`}>
              {qrCaption}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (design.paperSize === 'THERMAL_80') {
    return (
      <div
        className="relative z-10 pb-3 mb-3 border-b-2 border-dashed text-center space-y-2"
        style={{ borderColor: palette.primaryHex }}
      >
        {companyBlock(true)}
        <div className="pt-2 border-t border-slate-200 flex flex-col items-center gap-1">
          <div
            className="px-2.5 py-0.5 rounded text-xs font-bold print-preserve-accent"
            style={{
              backgroundColor: palette.softBgHex,
              color: palette.badgeTextHex,
              border: `1px solid ${palette.borderHex}`,
            }}
          >
            {documentTypeLabel} {statusBadge ? `(${statusBadge})` : ''}
          </div>
          {documentNumber && (
            <div className="text-sm font-extrabold font-mono text-slate-900" dir="ltr">
              {documentNumber}
            </div>
          )}
          {documentDate && (
            <div className="text-[11px] font-mono text-slate-500" dir="ltr">
              {formatUiDate(documentDate)}
            </div>
          )}
          {extraMeta.map((item, idx) => (
            <div key={idx} className="text-[11px] text-slate-600">
              <span className="text-slate-500">{item.label}: </span>
              <span className={item.ltr ? 'font-mono font-semibold' : 'font-semibold'} dir={item.ltr ? 'ltr' : undefined}>
                {item.value}
              </span>
            </div>
          ))}
          {showQr && qrDataUrl && (
            <img
              src={qrDataUrl}
              alt={qrCaption || 'QR'}
              className="w-16 h-16 border border-slate-200 rounded bg-white p-0.5 mt-1"
            />
          )}
        </div>
      </div>
    );
  }

  /* Full-Bleed Split Banner Structure */
  if (isSplitBanner) {
    return (
      <div className="relative z-10 mb-4 space-y-3">
        <div
          className="rounded-xl p-4 sm:p-5 text-white flex flex-wrap items-start justify-between gap-4 print-preserve-accent"
          style={{ backgroundColor: palette.primaryHex, color: '#ffffff' }}
        >
          {design.logoPosition === 'left' ? (
            <>
              {documentMetaBlock(true, true)}
              {companyBlock(false, true)}
            </>
          ) : (
            <>
              {companyBlock(design.logoPosition === 'center', true)}
              {documentMetaBlock(false, true)}
            </>
          )}
        </div>
      </div>
    );
  }

  /* Executive Double-Frame Structure */
  if (isExecutive) {
    return (
      <div className="relative z-10 pb-4 mb-4 space-y-3">
        <div
          className="border-y-2 py-3.5 px-2 flex flex-wrap items-center justify-between gap-4 print-preserve-accent"
          style={{ borderColor: palette.primaryHex }}
        >
          {design.logoPosition === 'center' ? (
            <div className="w-full space-y-3">
              <div className="flex justify-center">{companyBlock(true)}</div>
              <div
                className="border-t pt-2.5 flex flex-wrap items-center justify-between gap-3"
                style={{ borderColor: palette.borderHex }}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className="px-3 py-1 rounded text-xs font-extrabold print-preserve-accent"
                    style={{
                      backgroundColor: palette.primaryHex,
                      color: '#ffffff',
                    }}
                  >
                    {documentTypeLabel}
                    {statusBadge ? ` (${statusBadge})` : ''}
                  </span>
                  {documentNumber && (
                    <span className="font-mono font-extrabold text-slate-900" dir="ltr">
                      {documentNumber}
                    </span>
                  )}
                  {documentDate && (
                    <span className="font-mono text-xs text-slate-600" dir="ltr">
                      {formatUiDate(documentDate)}
                    </span>
                  )}
                  {extraMeta.map((item, idx) => (
                    <span key={idx} className="text-xs text-slate-700">
                      {item.label}:{' '}
                      <strong className={item.ltr ? 'font-mono' : ''} dir={item.ltr ? 'ltr' : undefined}>
                        {item.value}
                      </strong>
                    </span>
                  ))}
                </div>
                {showQr && qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt={qrCaption || 'QR'}
                    className="w-16 h-16 border rounded bg-white p-0.5"
                    style={{ borderColor: palette.borderHex }}
                  />
                )}
              </div>
            </div>
          ) : design.logoPosition === 'left' ? (
            <>
              {documentMetaBlock(true)}
              {companyBlock(false)}
            </>
          ) : (
            <>
              {companyBlock(false)}
              {documentMetaBlock(false)}
            </>
          )}
        </div>
      </div>
    );
  }

  /* Airline Boarding / Ticket Stub Structure */
  if (isTicket) {
    return (
      <div className="relative z-10 pb-3 mb-4 space-y-3 border-b-2 border-dashed" style={{ borderColor: palette.primaryHex }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          {design.logoPosition === 'left' ? (
            <>
              {documentMetaBlock(true)}
              {companyBlock(false)}
            </>
          ) : (
            <>
              {companyBlock(design.logoPosition === 'center')}
              {documentMetaBlock(false)}
            </>
          )}
        </div>
        {(documentNumber || documentDate || extraMeta.length > 0) && (
          <div
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-dashed p-2.5 text-xs print-preserve-accent"
            style={{ backgroundColor: palette.softBgHex, borderColor: palette.primaryHex }}
          >
            <div>
              <div className="text-[10px] text-slate-500">نوع الوثيقة</div>
              <div className="font-bold" style={{ color: palette.badgeTextHex }}>
                {documentTypeLabel}
              </div>
            </div>
            {documentNumber && (
              <div>
                <div className="text-[10px] text-slate-500">رقم المرجع</div>
                <div className="font-mono font-extrabold text-slate-900" dir="ltr">
                  {documentNumber}
                </div>
              </div>
            )}
            {documentDate && (
              <div>
                <div className="text-[10px] text-slate-500">التاريخ</div>
                <div className="font-mono font-semibold text-slate-900" dir="ltr">
                  {formatUiDate(documentDate)}
                </div>
              </div>
            )}
            {extraMeta.slice(0, 1).map((item, idx) => (
              <div key={idx}>
                <div className="text-[10px] text-slate-500">{item.label}</div>
                <div className={item.ltr ? 'font-mono font-bold text-slate-900' : 'font-bold text-slate-900'} dir={item.ltr ? 'ltr' : undefined}>
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* Minimal Editorial Structure */
  if (isMinimal) {
    return (
      <div className="relative z-10 pb-3.5 mb-4 border-b border-slate-300">
        <div className="flex flex-wrap items-end justify-between gap-4">
          {design.logoPosition === 'left' ? (
            <>
              {documentMetaBlock(true)}
              {companyBlock(false)}
            </>
          ) : (
            <>
              {companyBlock(design.logoPosition === 'center')}
              {documentMetaBlock(false)}
            </>
          )}
        </div>
      </div>
    );
  }

  /* Classic, Modern & Compact Structures */
  return (
    <div className="relative z-10">
      {isModern && (
        <div
          className="h-2 w-full rounded-t-md mb-3 print-preserve-accent"
          style={{ backgroundColor: palette.primaryHex }}
        />
      )}

      {design.logoPosition === 'center' ? (
        <div
          className={`${isCompact ? 'pb-3 mb-3' : 'pb-4 mb-4'} border-b-2 space-y-3`}
          style={{ borderColor: palette.primaryHex }}
        >
          <div className="flex justify-center">{companyBlock(true)}</div>
          <div
            className={`pt-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 ${
              isModern ? 'rounded-lg px-3.5 py-2.5 print-preserve-accent' : ''
            }`}
            style={isModern ? { backgroundColor: palette.softBgHex, borderColor: palette.borderHex } : undefined}
          >
            <div className="space-y-0.5">
              <div className="text-sm font-extrabold print-preserve-accent" style={{ color: palette.badgeTextHex }}>
                {documentTypeLabel}
                {statusBadge ? ` (${statusBadge})` : ''}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                {documentNumber && (
                  <span className="font-mono font-bold text-slate-900" dir="ltr">
                    {documentNumber}
                  </span>
                )}
                {documentDate && (
                  <span className="font-mono" dir="ltr">
                    {formatUiDate(documentDate)}
                  </span>
                )}
                {extraMeta.map((item, idx) => (
                  <span key={idx}>
                    {item.label}:{' '}
                    <strong className={item.ltr ? 'font-mono' : ''} dir={item.ltr ? 'ltr' : undefined}>
                      {item.value}
                    </strong>
                  </span>
                ))}
              </div>
            </div>
            {showQr && qrDataUrl && (
              <div className="text-center shrink-0">
                <img
                  src={qrDataUrl}
                  alt={qrCaption || 'QR'}
                  className="w-16 h-16 border rounded bg-white p-0.5"
                  style={{ borderColor: palette.borderHex }}
                />
                {qrCaption && <div className="text-[9px] text-slate-500 mt-0.5 font-mono">{qrCaption}</div>}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          className={`flex flex-wrap items-start justify-between gap-4 ${
            isCompact ? 'pb-3 mb-3' : 'pb-4 mb-4'
          } ${isModern ? 'p-4 rounded-xl border print-preserve-accent' : 'border-b-2'}`}
          style={{
            borderColor: isModern ? palette.borderHex : palette.primaryHex,
            backgroundColor: isModern ? palette.softBgHex : undefined,
          }}
        >
          {design.logoPosition === 'left' ? (
            <>
              {documentMetaBlock(true)}
              {companyBlock(false)}
            </>
          ) : (
            <>
              {companyBlock(false)}
              {documentMetaBlock(false)}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function PrintDocumentFooter({
  settings,
  designOverride,
  documentType,
  showDateStamp = true,
}: {
  settings: PrintableCompanySettings;
  designOverride?: PrintDesignConfig;
  documentType?: PrintDocumentType;
  showDateStamp?: boolean;
}) {
  const design = designOverride || resolveEffectivePrintDesign(settings, documentType);
  const palette = PRINT_ACCENT_PALETTES[design.accentColor] || PRINT_ACCENT_PALETTES.royal;
  const isCompact = design.templateStyle === 'compact' || design.paperSize === 'THERMAL_80';
  const isTicket = design.templateStyle === 'airline_ticket';
  const isExecutive = design.templateStyle === 'executive_frame';

  return (
    <div
      className={`relative z-10 ${isCompact ? 'pt-3 mt-4' : 'pt-4 mt-5'} ${
        isTicket ? 'border-t-2 border-dashed' : isExecutive ? 'border-t-2' : 'border-t border-slate-200'
      } space-y-4`}
      style={isTicket || isExecutive ? { borderColor: palette.primaryHex } : undefined}
    >
      {settings.printFooterNote && (
        <div
          className="bg-slate-50 rounded-lg px-3.5 py-2.5 text-[11px] text-slate-700 leading-relaxed whitespace-pre-line border"
          style={{
            borderColor: palette.borderHex,
          }}
        >
          {settings.printFooterNote}
        </div>
      )}

      {design.showSignatures && (
        <div
          className={`grid ${
            design.paperSize === 'THERMAL_80' ? 'grid-cols-1 gap-4' : 'grid-cols-2 gap-6'
          } pt-2`}
        >
          <div className="text-center space-y-2">
            <div className="text-xs font-semibold text-slate-700">{design.signatureRightLabel}</div>
            <div className="h-14 flex items-center justify-center relative">
              {settings.stampDataUrl ? (
                <img
                  src={settings.stampDataUrl}
                  alt="الختم الرسمي للشركة"
                  className="max-h-14 max-w-[140px] object-contain opacity-90"
                />
              ) : (
                <div className="w-36 border-b border-dashed border-slate-400 mt-6" />
              )}
            </div>
            {settings.stampDataUrl && <div className="w-36 mx-auto border-b border-dashed border-slate-400" />}
          </div>

          <div className="text-center space-y-2">
            <div className="text-xs font-semibold text-slate-700">{design.signatureLeftLabel}</div>
            <div className="h-14 flex items-end justify-center">
              <div className="w-36 border-b border-dashed border-slate-400 mb-1" />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 pt-2 border-t border-slate-100">
        <span>
          {settings.companyName || 'نظام السياحة والمحاسبة'}
          {design.showCompanyContact && settings.companyAddress ? ` · ${settings.companyAddress}` : ''}
        </span>
        {showDateStamp && (
          <span className="font-mono" dir="ltr">
            {formatUiDate(new Date().toISOString().slice(0, 10))}
          </span>
        )}
      </div>
    </div>
  );
}

export function getPrintPreviewSheetStyle(design: PrintDesignConfig): React.CSSProperties {
  const metrics = getPrintSheetMetrics(design);
  const structure = getPrintStructureStyles(design);
  return {
    padding: `${metrics.paddingPx}px`,
    fontSize: `${metrics.fontSizePx}px`,
    maxWidth: metrics.maxWidthCss,
    ...(structure.frameInlineStyle || {}),
  };
}
