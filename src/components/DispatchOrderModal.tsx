import React from 'react';
import { Car, Printer, X } from 'lucide-react';
import { formatServiceDetailsBadges } from '../core/accounting';
import { getPrintStructureStyles, PRINT_ACCENT_PALETTES, resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import type {
  AppSettings,
  Booking,
  BookingServiceType,
  FlightServiceDetails,
  HotelServiceDetails,
  TransferServiceDetails,
} from '../core/types';
import { formatUiDate } from '../core/uiPreferences';
import { PrintDocumentFooter, PrintDocumentHeader, PrintSheetStructureOverlay, PrintWatermark } from './PrintDocumentChrome';

interface DispatchOrderModalProps {
  booking: Booking;
  settings: AppSettings;
  onClose: () => void;
}

const SERVICE_LABELS_AR: Record<BookingServiceType, string> = {
  FLIGHT: 'رحلة طيران',
  HOTEL: 'إقامة فندقية',
  PACKAGE: 'برنامج سياحي',
  VISA: 'معاملة تأشيرة',
  TRANSFER: 'استقبال وتوصيل',
};

/**
 * Operational Driver / Field Guide Dispatch Order (أمر تشغيل واستقبال ميداني)
 * Security / Confidentiality rule:
 * Strictly displays zero selling prices, zero costs, zero tax amounts, and zero profit margins.
 */
export function DispatchOrderModal({ booking, settings, onClose }: DispatchOrderModalProps) {
  const printDesign = resolveEffectivePrintDesign(settings, 'booking_voucher');
  const palette = PRINT_ACCENT_PALETTES[printDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
  const structure = getPrintStructureStyles(printDesign);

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
            sellingMinor: 0,
            details: booking.serviceDetails || null,
          },
        ];

  const operationalItems = items.map((item) => {
    const badges = formatServiceDetailsBadges(item.serviceType, item.details);
    const flightDetails = item.serviceType === 'FLIGHT' ? (item.details as FlightServiceDetails | null) : null;
    const hotelDetails = item.serviceType === 'HOTEL' ? (item.details as HotelServiceDetails | null) : null;
    const transferDetails = item.serviceType === 'TRANSFER' ? (item.details as TransferServiceDetails | null) : null;
    return { item, badges, flightDetails, hotelDetails, transferDetails };
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`أمر تشغيل واستقبال ${booking.bookingNumber}`}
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
        <PrintWatermark
          settings={settings}
          designOverride={printDesign}
          documentType="booking_voucher"
          cancelled={booking.status === 'CANCELLED'}
        />

        {/* Top Action Bar */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
          <div className="flex items-center gap-2">
            <Car className="w-5 h-5 text-teal-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                أمر تشغيل واستقبال ميداني (للسائق / المرشد السياحي)
              </h3>
              <p className="text-xs text-slate-500">
                مستند تشغيلي مخصص للفرق الميدانية: بدون أي أسعار أو تكاليف أو أرباح مالية
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                triggerDocumentPrint({
                  title: `أمر تشغيل ${booking.bookingNumber}`,
                  fileName: `dispatch-${booking.bookingNumber}`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة أمر التشغيل PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق أمر التشغيل"
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Operational Dispatch Sheet */}
        <div className="relative z-10 space-y-5">
          <PrintDocumentHeader
            settings={settings}
            designOverride={printDesign}
            documentType="booking_voucher"
            documentTypeLabel="أمر تشغيل واستقبال"
            documentNumber={booking.bookingNumber}
            documentDate={booking.travelDate}
            subtitle="Operations & Ground Dispatch Order"
            statusBadge={booking.status === 'CANCELLED' ? 'ملغى' : null}
            extraMeta={[
              ...(booking.pnrReference ? [{ label: 'PNR / Ref', value: booking.pnrReference, ltr: true }] : []),
              ...(booking.groupTourCode ? [{ label: 'المجموعة', value: booking.groupTourCode, ltr: true }] : []),
            ]}
          />

          {/* Main Operational Summary (Strictly No Financial Data) */}
          <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 text-sm ${structure.infoCardClass}`}>
            <div className="space-y-1.5">
              <div>
                <span className="text-slate-500">اسم العميل / المجموعة: </span>
                <strong className="text-slate-900">{booking.customerName || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-500">جوال التواصل المباشر: </span>
                <span className="font-mono font-semibold text-slate-900" dir="ltr">
                  {booking.customerPhoneE164 || 'غير مسجل'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">البرنامج / الرحلة: </span>
                <span className="font-medium text-slate-900">{booking.title}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div>
                <span className="text-slate-500">الوجهة / خط السير: </span>
                <strong className="text-slate-900">{booking.destination}</strong>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-slate-500">تاريخ الوصول / السفر: </span>
                <span className="font-mono font-semibold text-slate-900 whitespace-nowrap" dir="ltr">
                  {formatUiDate(booking.travelDate)}
                </span>
                {booking.returnDate && (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    <span>← المغادرة:</span>
                    <span className="font-mono font-semibold text-slate-900 whitespace-nowrap" dir="ltr">
                      {formatUiDate(booking.returnDate)}
                    </span>
                  </span>
                )}
              </div>
              <div>
                <span className="text-slate-500">عدد المسافرين: </span>
                <strong className="text-slate-900">
                  {booking.passengers && booking.passengers.length > 0 ? `${booking.passengers.length} مسافر` : 'حسب الكشف'}
                </strong>
                {booking.roomLabel && (
                  <span className="mr-2 text-xs text-slate-700">· الغرفة: <strong>{booking.roomLabel}</strong></span>
                )}
              </div>
            </div>
          </div>

          {/* Operational Schedule (Flights, Transfers, Hotels) */}
          <div className="space-y-3">
            <h4 className="text-sm font-bold text-slate-900">
              برنامج الحركة والاستقبال والتنفيذ ({operationalItems.length})
            </h4>

            <div className="space-y-2.5">
              {operationalItems.map(({ item, badges, flightDetails, hotelDetails, transferDetails }, idx) => (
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
                      <span className="font-bold text-sm text-slate-900">{item.title}</span>
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-700 whitespace-nowrap" dir="ltr">
                      {formatUiDate(item.startDate)}
                      {item.endDate ? ` → ${formatUiDate(item.endDate)}` : ''}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-700">
                    <div>
                      المسار / الموقع: <strong className="text-slate-900">{item.destination}</strong>
                    </div>
                    {item.providerName && (
                      <div>
                        الجهة / الناقل / السائق: <strong className="text-slate-900">{item.providerName}</strong>
                      </div>
                    )}
                    {item.referenceCode && (
                      <div>
                        المرجع / PNR: <strong className="font-mono text-slate-900" dir="ltr">{item.referenceCode}</strong>
                      </div>
                    )}
                  </div>

                  {transferDetails && (transferDetails.pickupLocation || transferDetails.dropoffLocation || transferDetails.pickupTime) && (
                    <div className="bg-teal-50/70 border border-teal-200 rounded-md p-2.5 text-xs text-teal-950 grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <span className="text-teal-700">نقطة الاستلام: </span>
                        <strong>{transferDetails.pickupLocation || '—'}</strong>
                      </div>
                      <div>
                        <span className="text-teal-700">نقطة التوصيل: </span>
                        <strong>{transferDetails.dropoffLocation || '—'}</strong>
                      </div>
                      <div>
                        <span className="text-teal-700">الوقت / الرحلة: </span>
                        <strong className="font-mono" dir="ltr">
                          {transferDetails.pickupTime || '—'}
                          {transferDetails.flightNumber ? ` · ${transferDetails.flightNumber}` : ''}
                        </strong>
                      </div>
                    </div>
                  )}

                  {hotelDetails && (hotelDetails.confirmationNumber || hotelDetails.hotelAddress || hotelDetails.checkInTime || hotelDetails.checkOutTime) && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-2.5 text-xs text-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {hotelDetails.confirmationNumber && (
                        <div>
                          رقم تأكيد الفندق: <strong className="font-mono" dir="ltr">{hotelDetails.confirmationNumber}</strong>
                        </div>
                      )}
                      {(hotelDetails.checkInTime || hotelDetails.checkOutTime) && (
                        <div>
                          مواعيد الدخول/الخروج:{' '}
                          <strong className="font-mono" dir="ltr">
                            {hotelDetails.checkInTime || '—'} / {hotelDetails.checkOutTime || '—'}
                          </strong>
                        </div>
                      )}
                      {hotelDetails.hotelAddress && (
                        <div className="sm:col-span-2">
                          العنوان الفندقي: <strong>{hotelDetails.hotelAddress}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  {flightDetails?.legs && flightDetails.legs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {flightDetails.legs.map((leg, lIdx) => (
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
                              {leg.arrivalTime ? `-${leg.arrivalTime}` : ''}
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}

                  {badges.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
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
                </div>
              ))}
            </div>
          </div>

          {/* Passenger Roster */}
          {booking.passengers && booking.passengers.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900">كشف الأسماء للمطابقة الميدانية</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead
                    className="border-b border-slate-200 print-preserve-accent"
                    style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                  >
                    <tr>
                      <th className="text-right font-semibold px-3 py-2">#</th>
                      <th className="text-right font-semibold px-3 py-2">اسم المسافر</th>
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

          {(booking.customerNotes || booking.notes) && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3.5 text-xs text-slate-800 space-y-1">
              {booking.customerNotes && (
                <div>
                  <strong className="text-slate-900">تعليمات الاستقبال والتنفيذ: </strong>
                  {booking.customerNotes}
                </div>
              )}
              {booking.notes && (
                <div>
                  <strong className="text-slate-900">ملاحظات تشغيلية إضافية: </strong>
                  {booking.notes}
                </div>
              )}
            </div>
          )}

          <PrintDocumentFooter settings={settings} designOverride={printDesign} documentType="booking_voucher" />
        </div>
      </div>
    </div>
  );
}
