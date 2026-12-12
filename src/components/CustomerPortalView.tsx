import React, { useEffect, useState } from 'react';
import { Download, FileCheck, Plane, Printer, ShieldCheck } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, formatServiceDetailsBadges } from '../core/accounting';
import { resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import type { BookingServiceType, BookingStatus, PublicCustomerPortalPayload, VisaStage } from '../core/types';
import { PrintDocumentFooter, PrintDocumentHeader, PrintWatermark } from './PrintDocumentChrome';

interface CustomerPortalViewProps {
  token: string;
}

const STATUS_LABELS: Record<BookingStatus, string> = {
  DRAFT: 'عرض سعر مبدئي',
  CONFIRMED: 'حجز مؤكد',
  COMPLETED: 'رحلة مكتملة',
  CANCELLED: 'ملغى',
};

const SERVICE_LABELS: Record<BookingServiceType, string> = {
  FLIGHT: 'تذكرة طيران',
  HOTEL: 'إقامة فندقية',
  PACKAGE: 'برنامج وباقة سياحية',
  VISA: 'تأشيرة سفر',
  TRANSFER: 'خدمة نقل',
};

const VISA_STAGE_LABELS: Record<VisaStage, string> = {
  DOCS_RECEIVED: 'تم استلام المستندات',
  APPOINTMENT_BOOKED: 'تم حجز موعد البصمة',
  EMBASSY_PROCESSING: 'قيد المعالجة بالسفارة',
  ISSUED: 'صدرت التأشيرة بنجاح',
  DELIVERED: 'تم التسليم للمسافر',
  REJECTED: 'مرفوضة',
};

export function CustomerPortalView({ token }: CustomerPortalViewProps) {
  const [portal, setPortal] = useState<PublicCustomerPortalPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiClient
      .getPublicPortal(token)
      .then((res) => {
        if (active) setPortal(res.portal);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'رابط المتابعة غير صالح أو منتهي');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-600">جاري تحميل بيانات رحلتك...</div>
      </div>
    );
  }

  if (error || !portal) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-red-200 rounded-xl p-6 max-w-md w-full text-center space-y-3">
          <h1 className="text-lg font-bold text-red-700">تعذر فتح بوابة المسافر</h1>
          <p className="text-sm text-slate-600">{error || 'الرابط غير متاح'}</p>
        </div>
      </div>
    );
  }

  const paidPercent =
    portal.totalSellingDisplayMinor > 0
      ? Math.min(100, Math.round((portal.paidDisplayMinor / portal.totalSellingDisplayMinor) * 100))
      : 100;

  const portalDesign = resolveEffectivePrintDesign(portal, 'booking_voucher');

  return (
    <div className="min-h-screen bg-slate-50 py-6 px-4">
      <div
        data-sheet-paper-size={portalDesign.paperSize}
        data-sheet-margin={portalDesign.marginSize}
        data-sheet-font-scale={portalDesign.fontScale}
        className="max-w-3xl mx-auto space-y-5 print-only-area relative"
      >
        <PrintWatermark settings={portal} documentType="booking_voucher" cancelled={portal.status === 'CANCELLED'} />
        <div className="hidden print:block relative z-10">
          <PrintDocumentHeader
            settings={portal}
            documentType="booking_voucher"
            documentTypeLabel="برنامج وثيقة سفر العميل"
            documentNumber={portal.bookingNumber}
            documentDate={portal.travelDate}
            subtitle={portal.title}
            statusBadge={portal.status === 'CANCELLED' ? 'ملغى' : null}
            extraMeta={
              portal.pnrReference ? [{ label: 'PNR', value: portal.pnrReference, ltr: true }] : []
            }
          />
        </div>
        {/* Header */}
        <header className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 no-print relative z-10">
          <div className="flex items-start gap-3">
            {portal.logoDataUrl ? (
              <img
                src={portal.logoDataUrl}
                alt={portal.companyName}
                className="w-12 h-12 object-contain border border-slate-200 rounded-lg bg-white p-1 shrink-0"
              />
            ) : (
              <div className="p-2.5 bg-teal-50 border border-teal-200 rounded-lg text-teal-700">
                <Plane className="w-5 h-5" />
              </div>
            )}
            <div>
              <div className="text-xs font-semibold text-teal-700">{portal.companyName}</div>
              <h1 className="text-xl font-bold text-slate-900 mt-0.5">{portal.title}</h1>
              <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                <span>رقم الحجز: <strong className="font-mono text-slate-800" dir="ltr">{portal.bookingNumber}</strong></span>
                {portal.pnrReference && (
                  <span>· مرجع PNR: <strong className="font-mono text-slate-800" dir="ltr">{portal.pnrReference}</strong></span>
                )}
              </div>
              {(portal.companyPhone || portal.companyEmail || portal.licenseNumber) && (
                <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-3 font-mono" dir="ltr">
                  {portal.companyPhone && <span>{portal.companyPhone}</span>}
                  {portal.companyEmail && <span>{portal.companyEmail}</span>}
                  {portal.licenseNumber && <span>Lic: {portal.licenseNumber}</span>}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 no-print">
            <span className="px-3 py-1 text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200 rounded-md">
              {STATUS_LABELS[portal.status]}
            </span>
            <button
              type="button"
              onClick={() =>
                triggerDocumentPrint({
                  title: `برنامج الحجز ${portal.bookingNumber}`,
                  fileName: `portal-${portal.bookingNumber}`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة البرنامج</span>
            </button>
          </div>
        </header>

        {/* Trip & Payment Overview */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-sm">
            <div className="text-xs font-bold text-slate-500">تفاصيل المسافر والوجهة</div>
            <div>
              <span className="text-slate-500">المسافر الرئيسي: </span>
              <strong className="text-slate-900">{portal.customerName}</strong>
            </div>
            <div>
              <span className="text-slate-500">الوجهة: </span>
              <strong className="text-slate-900">{portal.destination}</strong>
            </div>
            <div>
              <span className="text-slate-500">تاريخ السفر: </span>
              <span className="font-mono font-semibold text-slate-900" dir="ltr">{portal.travelDate}</span>
              {portal.returnDate && (
                <span>
                  {' '}← <span className="font-mono font-semibold text-slate-900" dir="ltr">{portal.returnDate}</span>
                </span>
              )}
            </div>
            {portal.visaStage && (
              <div className="pt-1">
                <span className="text-slate-500">حالة التأشيرة: </span>
                <span className="font-semibold text-teal-800">{VISA_STAGE_LABELS[portal.visaStage]}</span>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-500">ملخص الدفعات المستحقة</span>
              <span className="font-mono font-bold text-teal-700" dir="ltr">{paidPercent}% مسدد</span>
            </div>
            <div className="w-full h-2 bg-slate-100 rounded overflow-hidden">
              <div className="h-full bg-teal-700 print-preserve-accent" style={{ width: `${paidPercent}%` }} />
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs pt-1">
              <div>
                <div className="text-slate-500">الإجمالي</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5" dir="ltr">
                  {formatMoney(portal.totalSellingDisplayMinor, portal.sellingCurrency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">المدفوع</div>
                <div className="font-mono font-bold text-emerald-700 mt-0.5" dir="ltr">
                  {formatMoney(portal.paidDisplayMinor, portal.sellingCurrency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">المتبقي</div>
                <div className="font-mono font-bold text-amber-700 mt-0.5" dir="ltr">
                  {formatMoney(portal.remainingDisplayMinor, portal.sellingCurrency)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Service Itinerary */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">برنامج الرحلة والخدمات ({portal.serviceItems.length})</h2>
          <div className="space-y-3">
            {portal.serviceItems.map((item, idx) => {
              const badges = formatServiceDetailsBadges(item.serviceType, item.details);
              return (
                <div key={item.id ?? idx} className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200 rounded">
                        {idx + 1}. {SERVICE_LABELS[item.serviceType]}
                      </span>
                      <span className="font-semibold text-sm text-slate-900">{item.title}</span>
                    </div>
                    {item.referenceCode && (
                      <span className="font-mono text-xs text-slate-700 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded" dir="ltr">
                        Ref: {item.referenceCode}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap gap-3">
                    <span>الوجهة: <strong className="text-slate-900">{item.destination}</strong></span>
                    <span>
                      التاريخ: <span className="font-mono text-slate-900" dir="ltr">{item.startDate}</span>
                      {item.endDate && (
                        <span> ← <span className="font-mono text-slate-900" dir="ltr">{item.endDate}</span></span>
                      )}
                    </span>
                    {item.providerName && <span>الفندق / الناقل: <strong className="text-slate-900">{item.providerName}</strong></span>}
                  </div>
                  {badges.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                      {badges.map((b, bIdx) => (
                        <span key={bIdx} className="px-2 py-0.5 text-[11px] bg-slate-50 border border-slate-200 rounded text-slate-700">
                          {b.label}: <strong className="text-slate-900">{b.value}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                  {item.serviceType === 'FLIGHT' &&
                    item.details &&
                    'legs' in item.details &&
                    Array.isArray(item.details.legs) &&
                    item.details.legs.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-600">مقاطع وتفاصيل الرحلة:</div>
                        <div className="flex flex-wrap gap-1.5">
                          {item.details.legs.map((leg, lIdx) => (
                            <span
                              key={lIdx}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] bg-teal-50/60 border border-teal-200 rounded text-slate-800 font-mono"
                              dir="ltr"
                            >
                              <strong className="text-teal-900">
                                {leg.airlineCode ? `${leg.airlineCode} ` : ''}
                                {leg.flightNumber}
                              </strong>
                              <span>
                                {leg.origin} → {leg.destination}
                              </span>
                              <span className="text-slate-500">{leg.departureDate}</span>
                              {(leg.departureTime || leg.arrivalTime) && (
                                <span className="text-slate-600">
                                  ({leg.departureTime || '--:--'} - {leg.arrivalTime || '--:--'})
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
        </section>

        {/* Masked Passenger List */}
        {portal.passengers.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">كشف المسافرين</h2>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-right font-semibold px-3 py-2">#</th>
                    <th className="text-right font-semibold px-3 py-2">الاسم الكامل</th>
                    <th className="text-right font-semibold px-3 py-2">رقم الجواز (مقنّع)</th>
                    <th className="text-right font-semibold px-3 py-2">الجنسية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {portal.passengers.map((p, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{p.fullName}</td>
                      <td className="px-3 py-2 font-mono text-slate-700" dir="ltr">{p.passportNumberMasked || '—'}</td>
                      <td className="px-3 py-2 text-slate-600">{p.nationality || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Attachments */}
        {portal.attachments.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 no-print">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileCheck className="w-4 h-4 text-teal-700" />
              <span>التذاكر ومستندات السفر ({portal.attachments.length})</span>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {portal.attachments.map((att) => (
                <div key={att.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{att.fileName}</div>
                    <div className="text-[11px] font-mono text-slate-400" dir="ltr">
                      {(att.sizeBytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                  <a
                    href={`/api/public/portal/${encodeURIComponent(token)}/attachments/${att.id}`}
                    download={att.fileName}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل</span>
                  </a>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Customer-visible Travel Instructions / Notes */}
        {portal.notes && (
          <section className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-700 leading-relaxed">
            <strong className="text-slate-900 block mb-1">تعليمات وملاحظات السفر للعميل:</strong>
            <p className="whitespace-pre-line">{portal.notes}</p>
          </section>
        )}

        <div className="hidden print:block relative z-10">
          <PrintDocumentFooter settings={portal} documentType="booking_voucher" />
        </div>
        <footer className="text-center text-[11px] text-slate-500 py-3 space-y-1.5 no-print">
          {portal.printFooterNote && (
            <p className="text-slate-600 leading-relaxed whitespace-pre-line">{portal.printFooterNote}</p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
              <span>بوابة متابعة محمية ومخصّصة للعميل — {portal.companyName}</span>
            </span>
            {portal.companyAddress && <span>· {portal.companyAddress}</span>}
            {portal.portalExpiresAt && (
              <span className="font-mono text-slate-400" dir="ltr">
                · Valid until {portal.portalExpiresAt.slice(0, 10)}
              </span>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
