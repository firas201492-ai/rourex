import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Link2, MessageSquare, Plane, Printer, X } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, formatServiceDetailsBadges } from '../core/accounting';
import { copyTextToClipboard, resolvePublicAppOrigin } from '../core/loyalty';
import { PRINT_ACCENT_PALETTES, getPrintStructureStyles, resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import type { AppSettings, Booking, BookingServiceType } from '../core/types';
import { formatUiDate } from '../core/uiPreferences';
import { PrintDocumentFooter, PrintDocumentHeader, PrintSheetStructureOverlay, PrintWatermark } from './PrintDocumentChrome';

interface BookingVoucherModalProps {
  booking: Booking;
  settings: AppSettings;
  canSendWhatsApp?: boolean;
  onClose: () => void;
  onSentWhatsApp?: () => Promise<void>;
}

const SERVICE_LABELS_AR: Record<BookingServiceType, string> = {
  FLIGHT: 'تذكرة طيران',
  HOTEL: 'إقامة فندقية',
  PACKAGE: 'برنامج وباقة سياحية',
  VISA: 'تأشيرة سفر',
  TRANSFER: 'خدمة نقل ومواصلات',
};

export function BookingVoucherModal({
  booking,
  settings,
  canSendWhatsApp = true,
  onClose,
  onSentWhatsApp,
}: BookingVoucherModalProps) {
  const [sendingWa, setSendingWa] = useState(false);
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const [waError, setWaError] = useState<string | null>(null);
  const [voucherQrUrl, setVoucherQrUrl] = useState<string | null>(null);

  const printDesign = resolveEffectivePrintDesign(settings, 'booking_voucher');
  const palette = PRINT_ACCENT_PALETTES[printDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
  const structure = getPrintStructureStyles(printDesign);

  useEffect(() => {
    let active = true;
    if (!printDesign.showQrCode) {
      setVoucherQrUrl(null);
      return;
    }
    const qrPayload = `${booking.bookingNumber} | ${settings.companyName} | ${booking.travelDate}`;
    QRCode.toDataURL(qrPayload, { width: 88, margin: 1 })
      .then((url) => {
        if (active) setVoucherQrUrl(url);
      })
      .catch(() => {
        if (active) setVoucherQrUrl(null);
      });
    return () => {
      active = false;
    };
  }, [booking.bookingNumber, booking.travelDate, settings.companyName, printDesign.showQrCode]);

  const items =
    booking.serviceItems && booking.serviceItems.length > 0
      ? booking.serviceItems
      : [
          {
            id: booking.id,
            bookingId: booking.id,
            serviceType: booking.serviceType,
            title: booking.title,
            destination: booking.destination,
            startDate: booking.travelDate,
            endDate: booking.returnDate,
            referenceCode: booking.pnrReference,
            providerName: booking.carrierOrHotel,
            costMinor: 0,
            sellingMinor: booking.sellingMinor,
            sellingCurrency: booking.sellingCurrency,
            sellingForeignMinor: booking.sellingForeignMinor,
            details: booking.serviceDetails || null,
          },
        ];

  const displayCurrency =
    booking.sellingCurrency && booking.totalSellingForeignMinor
      ? booking.sellingCurrency
      : settings.currencyCode;
  const displayTotalMinor =
    booking.sellingCurrency && booking.totalSellingForeignMinor
      ? booking.totalSellingForeignMinor
      : booking.totalSellingMinor;

  async function handleSendWhatsAppItinerary() {
    setSendingWa(true);
    setWaNotice(null);
    setWaError(null);
    try {
      await apiClient.queueBookingItineraryWhatsApp(booking.id);
      setWaNotice('تم إدراج قسيمة الحجز وبرنامج الرحلة في طابور واتساب للعميل بنجاح.');
      if (onSentWhatsApp) await onSentWhatsApp();
    } catch (err) {
      setWaError(err instanceof Error ? err.message : 'تعذر إرسال برنامج الرحلة عبر واتساب');
    } finally {
      setSendingWa(false);
    }
  }

  async function handleCopyPortalLink() {
    setWaNotice(null);
    setWaError(null);
    try {
      const res = await apiClient.getBookingPortalToken(booking.id);
      const baseOrigin = resolvePublicAppOrigin() || window.location.origin;
      const url = `${baseOrigin}/?portal=${encodeURIComponent(res.portalToken)}`;
      const copied = await copyTextToClipboard(url);
      const expirySuffix = res.expiresAt ? ` (صالح حتى ${res.expiresAt.slice(0, 10)})` : '';
      setWaNotice(
        copied
          ? `تم نسخ رابط بوابة العميل الآمنة بنجاح${expirySuffix}: ${url}`
          : `رابط بوابة العميل الآمنة جاهز للمشاركة${expirySuffix}: ${url}`
      );
    } catch (err) {
      setWaError(err instanceof Error ? err.message : 'تعذر توليد رابط بوابة العميل');
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`قسيمة برنامج الرحلة ${booking.bookingNumber}`}
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-start justify-center p-4 overflow-y-auto"
    >
      <div
        data-sheet-paper-size={printDesign.paperSize}
        data-sheet-margin={printDesign.marginSize}
        data-sheet-font-scale={printDesign.fontScale}
        className={`erp-paper-sheet rounded-xl w-full max-w-3xl p-6 my-6 print-only-area space-y-5 relative ${structure.frameClass}`}
        style={structure.frameInlineStyle}
      >
        <PrintSheetStructureOverlay settings={settings} designOverride={printDesign} documentType="booking_voucher" />
        <PrintWatermark settings={settings} designOverride={printDesign} documentType="booking_voucher" cancelled={booking.status === 'CANCELLED'} />
        {/* Top Action Bar (hidden when printing) */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
          <div className="flex items-center gap-2">
            <Plane className="w-5 h-5 text-teal-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                قسيمة وبرنامج الرحلة الموجه للعميل (Travel Voucher)
              </h3>
              <p className="text-xs text-slate-500">
                نسخة نظيفة للعميل تخفي التكلفة الداخلية وهوامش الربح وأسماء الموردين
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyPortalLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>نسخ رابط متابعة العميل</span>
            </button>
            {canSendWhatsApp && (
              <button
                type="button"
                onClick={handleSendWhatsAppItinerary}
                disabled={sendingWa}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>{sendingWa ? 'جاري الإدراج...' : 'إرسال برنامج الرحلة بالواتساب'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                triggerDocumentPrint({
                  title: `قسيمة رحلة ${booking.bookingNumber}`,
                  fileName: `travel-voucher-${booking.bookingNumber}`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة / حفظ PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق القسيمة"
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {waNotice && (
          <div className="no-print flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{waNotice}</span>
          </div>
        )}
        {waError && (
          <div role="alert" className="no-print text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
            {waError}
          </div>
        )}

        {/* Printable Customer Voucher Sheet */}
        <div className="relative z-10 space-y-5">
          <PrintDocumentHeader
            settings={settings}
            designOverride={printDesign}
            documentType="booking_voucher"
            documentTypeLabel="قسيمة وبرنامج رحلة"
            documentNumber={booking.bookingNumber}
            documentDate={booking.travelDate}
            subtitle="Travel Itinerary & Voucher"
            statusBadge={booking.status === 'CANCELLED' ? 'ملغى' : null}
            extraMeta={
              booking.pnrReference
                ? [{ label: 'PNR / Ref', value: booking.pnrReference, ltr: true }]
                : []
            }
            qrDataUrl={voucherQrUrl}
          />

          <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 text-sm ${structure.infoCardClass}`}>
            <div className="space-y-1.5">
              <div>
                <span className="text-slate-500">اسم العميل: </span>
                <strong className="text-slate-900">{booking.customerName || '—'}</strong>
              </div>
              {booking.customerPhoneE164 && (
                <div>
                  <span className="text-slate-500">رقم التواصل: </span>
                  <span className="font-mono text-slate-800" dir="ltr">{booking.customerPhoneE164}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">عنوان البرنامج: </span>
                <span className="font-medium text-slate-900">{booking.title}</span>
              </div>
            </div>
            <div className="space-y-1.5">
              <div>
                <span className="text-slate-500">الوجهة الرئيسية: </span>
                <strong className="text-slate-900">{booking.destination}</strong>
              </div>
              <div>
                <span className="text-slate-500">تاريخ السفر: </span>
                <span className="font-mono font-semibold text-slate-900" dir="ltr">{formatUiDate(booking.travelDate)}</span>
                {booking.returnDate && (
                  <span>
                    {' '}← العودة: <span className="font-mono font-semibold text-slate-900" dir="ltr">{formatUiDate(booking.returnDate)}</span>
                  </span>
                )}
              </div>
              {printDesign.showFinancialSummary && (
                <div>
                  <span className="text-slate-500">القيمة الإجمالية للحجز: </span>
                  <strong className="font-mono text-slate-900 tabular-nums" dir="ltr">
                    {formatMoney(displayTotalMinor, displayCurrency)}
                  </strong>
                </div>
              )}
            </div>
          </div>

          {/* Service Segments (Zero Cost / Profit / Supplier) */}
          <div className="space-y-3">
            <h4 className="text-sm font-bold text-slate-900">تفاصيل الخدمات وخط السير ({items.length})</h4>

            {printDesign.voucherLayout === 'compact_table' ? (
              <div className={`overflow-x-auto rounded-lg ${structure.tableBorderClass}`}>
                <table className="w-full text-xs">
                  <thead
                    className="border-b border-slate-200 print-preserve-accent"
                    style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                  >
                    <tr>
                      <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>الخدمة</th>
                      <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>البيان والمسار</th>
                      <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>التاريخ</th>
                      <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>المرجع / الناقل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {items.map((item, idx) => (
                      <tr key={item.id ?? idx}>
                        <td className={`${structure.cellPaddingClass} font-bold text-slate-800 whitespace-nowrap`}>
                          {idx + 1}. {SERVICE_LABELS_AR[item.serviceType]}
                        </td>
                        <td className={`${structure.cellPaddingClass} text-slate-900`}>
                          <div className="font-semibold">{item.title}</div>
                          <div className="text-[11px] text-slate-500">{item.destination}</div>
                        </td>
                        <td className={`${structure.cellPaddingClass} font-mono text-slate-700 whitespace-nowrap`} dir="ltr">
                          {formatUiDate(item.startDate)}
                          {item.endDate ? ` → ${formatUiDate(item.endDate)}` : ''}
                        </td>
                        <td className={`${structure.cellPaddingClass} text-slate-700`}>
                          {item.referenceCode && <span className="font-mono font-semibold" dir="ltr">{item.referenceCode}</span>}
                          {item.referenceCode && item.providerName ? ' · ' : ''}
                          {item.providerName || (!item.referenceCode ? '—' : '')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : printDesign.voucherLayout === 'timeline' ? (
              <div className="space-y-3 border-r-2 pr-4 mr-2" style={{ borderColor: palette.primaryHex }}>
                {items.map((item, idx) => {
                  const badges = formatServiceDetailsBadges(item.serviceType, item.details);
                  return (
                    <div key={item.id ?? idx} className="relative border border-slate-200 rounded-lg p-3 bg-white space-y-1.5">
                      <span
                        aria-hidden="true"
                        className="absolute -right-[23px] top-3.5 w-3 h-3 rounded-full border-2 border-white print-preserve-accent"
                        style={{ backgroundColor: palette.primaryHex }}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="px-2 py-0.5 rounded font-bold text-[11px] print-preserve-accent"
                            style={{ backgroundColor: palette.softBgHex, color: palette.badgeTextHex }}
                          >
                            {SERVICE_LABELS_AR[item.serviceType]}
                          </span>
                          <span className="font-bold text-slate-900">{item.title}</span>
                        </div>
                        <span className="font-mono text-slate-600" dir="ltr">
                          {formatUiDate(item.startDate)}
                          {item.endDate ? ` → ${formatUiDate(item.endDate)}` : ''}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                        <span>المسار: <strong className="text-slate-900">{item.destination}</strong></span>
                        {item.providerName && <span>المزود: <strong className="text-slate-900">{item.providerName}</strong></span>}
                        {item.referenceCode && <span className="font-mono" dir="ltr">Ref: <strong>{item.referenceCode}</strong></span>}
                      </div>
                      {badges.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {badges.map((b, bIdx) => (
                            <span key={bIdx} className="px-2 py-0.5 text-[10px] bg-slate-50 border border-slate-200 rounded text-slate-700">
                              {b.label}: <strong>{b.value}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2.5">
                {items.map((item, idx) => {
                  const badges = formatServiceDetailsBadges(item.serviceType, item.details);
                  return (
                    <div key={item.id ?? idx} className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="px-2 py-0.5 text-[11px] font-bold rounded print-preserve-accent"
                            style={{
                              backgroundColor: palette.softBgHex,
                              color: palette.badgeTextHex,
                              border: `1px solid ${palette.borderHex}`,
                            }}
                          >
                            {idx + 1}. {SERVICE_LABELS_AR[item.serviceType]}
                          </span>
                          <span className="font-semibold text-sm text-slate-900">{item.title}</span>
                        </div>
                        {item.referenceCode && (
                          <span className="font-mono text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded" dir="ltr">
                            Ref: {item.referenceCode}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-600">
                        <div>
                          الوجهة / المسار: <strong className="text-slate-900">{item.destination}</strong>
                        </div>
                        <div>
                          التاريخ:{' '}
                          <span className="font-mono text-slate-900" dir="ltr">{formatUiDate(item.startDate)}</span>
                          {item.endDate && (
                            <span>
                              {' '}← <span className="font-mono text-slate-900" dir="ltr">{formatUiDate(item.endDate)}</span>
                            </span>
                          )}
                        </div>
                        {item.providerName && (
                          <div>
                            الفندق / الناقل: <strong className="text-slate-900">{item.providerName}</strong>
                          </div>
                        )}
                      </div>

                      {badges.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                          {badges.map((b, bIdx) => (
                            <span
                              key={bIdx}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-50 border border-slate-200 rounded text-slate-700"
                            >
                              <span className="text-slate-500">{b.label}:</span>
                              <strong className="text-slate-900">{b.value}</strong>
                            </span>
                          ))}
                        </div>
                      )}

                      {item.serviceType === 'FLIGHT' &&
                        item.details &&
                        'legs' in item.details &&
                        Array.isArray(item.details.legs) &&
                        item.details.legs.length > 0 && (
                          <div className="pt-2 border-t border-slate-100 space-y-1">
                            <div className="text-[11px] font-semibold text-slate-600">جدول رحلات الطيران:</div>
                            <div className="flex flex-wrap gap-1.5">
                              {item.details.legs.map((leg, lIdx) => (
                                <span
                                  key={lIdx}
                                  dir="ltr"
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-800"
                                >
                                  <strong className="text-teal-800">{leg.flightNumber}</strong>
                                  <span>{leg.origin} → {leg.destination}</span>
                                  <span className="text-slate-500">{leg.departureDate}</span>
                                  {leg.departureTime && (
                                    <span>
                                      {leg.departureTime}
                                      {leg.arrivalTime ? ` - ${leg.arrivalTime}` : ''}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Passengers Manifest */}
          {printDesign.showPassengersTable && booking.passengers && booking.passengers.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900">أسماء المسافرين</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead
                    className="border-b border-slate-200 print-preserve-accent"
                    style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                  >
                    <tr>
                      <th className="text-right font-semibold px-3 py-2">#</th>
                      <th className="text-right font-semibold px-3 py-2">الاسم الكامل</th>
                      <th className="text-right font-semibold px-3 py-2">رقم الجواز</th>
                      <th className="text-right font-semibold px-3 py-2">الجنسية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {booking.passengers.map((p, idx) => (
                      <tr key={p.id || idx}>
                        <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                        <td className="px-3 py-2 font-semibold text-slate-900">{p.fullName}</td>
                        <td className="px-3 py-2 font-mono text-slate-700" dir="ltr">{p.passportNumber || '—'}</td>
                        <td className="px-3 py-2 text-slate-600">{p.nationality || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {booking.customerNotes && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700">
              <strong className="text-slate-900">تعليمات وملاحظات السفر: </strong>
              {booking.customerNotes}
            </div>
          )}

          <PrintDocumentFooter settings={settings} designOverride={printDesign} documentType="booking_voucher" />
        </div>
      </div>
    </div>
  );
}
