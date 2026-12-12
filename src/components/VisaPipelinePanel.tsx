import React, { useMemo, useState } from 'react';
import { MessageSquare, Stamp } from 'lucide-react';
import { apiClient } from '../api/client';
import type { Booking, VisaStage } from '../core/types';

interface VisaPipelinePanelProps {
  bookings: Booking[];
  canEdit?: boolean;
  onOpenBookingDetail: (booking: Booking) => void;
  onRefresh: () => Promise<void>;
}

const VISA_STAGES: Array<{ key: VisaStage; label: string; textClass: string }> = [
  { key: 'DOCS_RECEIVED', label: 'استلام المستندات', textClass: 'text-slate-700' },
  { key: 'APPOINTMENT_BOOKED', label: 'حجز موعد البصمة', textClass: 'text-amber-700' },
  { key: 'EMBASSY_PROCESSING', label: 'قيد المعالجة بالسفارة', textClass: 'text-teal-700' },
  { key: 'ISSUED', label: 'صدرت التأشيرة', textClass: 'text-emerald-700' },
  { key: 'DELIVERED', label: 'تم التسليم للعميل', textClass: 'text-emerald-800' },
  { key: 'REJECTED', label: 'مرفوضة', textClass: 'text-red-700' },
];

export function VisaPipelinePanel({
  bookings,
  canEdit = true,
  onOpenBookingDetail,
  onRefresh,
}: VisaPipelinePanelProps) {
  const [stageFilter, setStageFilter] = useState<'ALL' | VisaStage>('ALL');
  const [queueWhatsAppOnUpdate, setQueueWhatsAppOnUpdate] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visaBookings = useMemo(
    () =>
      bookings.filter(
        (b) =>
          b.status !== 'CANCELLED' &&
          (b.serviceType === 'VISA' || b.serviceItems?.some((si) => si.serviceType === 'VISA'))
      ),
    [bookings]
  );

  const stageCounts = useMemo(() => {
    const counts = new Map<VisaStage, number>();
    for (const s of VISA_STAGES) counts.set(s.key, 0);
    for (const b of visaBookings) {
      const stage: VisaStage = b.visaStage || 'DOCS_RECEIVED';
      counts.set(stage, (counts.get(stage) || 0) + 1);
    }
    return counts;
  }, [visaBookings]);

  const filtered = useMemo(() => {
    if (stageFilter === 'ALL') return visaBookings;
    return visaBookings.filter((b) => (b.visaStage || 'DOCS_RECEIVED') === stageFilter);
  }, [visaBookings, stageFilter]);

  async function handleStageChange(booking: Booking, nextStage: VisaStage) {
    setBusyId(booking.id);
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateBookingVisaStage(booking.id, nextStage, queueWhatsAppOnUpdate);
      const label = VISA_STAGES.find((s) => s.key === nextStage)?.label || nextStage;
      setNotice(
        `تم تحديث حالة تأشيرة الحجز ${booking.bookingNumber} إلى «${label}»${queueWhatsAppOnUpdate ? ' مع إدراج إشعار واتساب للعميل.' : '.'}`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث مرحلة التأشيرة');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex items-start gap-2.5">
          <Stamp className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-base font-bold text-slate-900">مسار تتبع التأشيرات والفيزا</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              متابعة مراحل إصدار التأشيرات ومواعيد البصمة وتحديث حالة الطلب للعميل عبر واتساب
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={queueWhatsAppOnUpdate}
            onChange={(e) => setQueueWhatsAppOnUpdate(e.target.checked)}
            className="rounded border-slate-300 text-teal-700"
          />
          <MessageSquare className="w-3.5 h-3.5 text-teal-700" />
          <span>إشعار العميل بالواتساب عند تغيير المرحلة</span>
        </label>
      </div>

      {/* Stage Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {VISA_STAGES.map((st) => {
          const count = stageCounts.get(st.key) || 0;
          const active = stageFilter === st.key;
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => setStageFilter(active ? 'ALL' : st.key)}
              className={`text-right border rounded-lg p-3 transition-colors cursor-pointer ${
                active ? 'bg-teal-50 border-teal-300' : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className={`text-xs font-semibold ${st.textClass}`}>{st.label}</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{count}</div>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-2.5">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            لا توجد طلبات تأشيرات في هذه المرحلة حالياً.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">رقم الحجز</th>
                  <th className="text-right font-semibold px-4 py-3">العميل</th>
                  <th className="text-right font-semibold px-4 py-3">الوجهة / التأشيرة</th>
                  <th className="text-right font-semibold px-4 py-3">موعد البصمة / السفر</th>
                  <th className="text-right font-semibold px-4 py-3">جاهزية المستندات</th>
                  <th className="text-right font-semibold px-4 py-3">المرحلة الحالية</th>
                  <th className="text-left font-semibold px-4 py-3">ملف الحجز</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((b) => {
                  const stage = b.visaStage || 'DOCS_RECEIVED';
                  const visaItem = b.serviceItems?.find((si) => si.serviceType === 'VISA');
                  const details = (visaItem?.details || b.serviceDetails || {}) as {
                    appointmentDate?: string;
                    visaType?: string;
                  };
                  const meta = VISA_STAGES.find((s) => s.key === stage);
                  const paxList = b.passengers || [];
                  const completePaxCount = paxList.filter((p) => {
                    const d = p.visaDocs;
                    return (
                      d &&
                      d.passportOriginal &&
                      d.personalPhoto &&
                      d.bankStatement &&
                      d.flightAndHotel &&
                      d.travelInsurance
                    );
                  }).length;
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div>{b.bookingNumber}</div>
                        {visaItem?.referenceCode && (
                          <div className="text-[11px] font-normal text-slate-500">{visaItem.referenceCode}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">{b.customerName}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{b.destination}</div>
                        <div className="text-xs text-slate-500">{b.carrierOrHotel || visaItem?.providerName || b.title}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-600 whitespace-nowrap">
                        {details.appointmentDate ? (
                          <div className="text-amber-800 font-semibold" dir="ltr">
                            موعد: {details.appointmentDate}
                          </div>
                        ) : null}
                        <div dir="ltr">سفر: {b.travelDate}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {paxList.length === 0 ? (
                          <span className="text-xs text-slate-400">بدون ركاب</span>
                        ) : completePaxCount === paxList.length ? (
                          <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                            مكتملة ({completePaxCount}/{paxList.length})
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            ناقص ({completePaxCount}/{paxList.length})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {canEdit ? (
                          <select
                            aria-label={`مرحلة تأشيرة ${b.bookingNumber}`}
                            value={stage}
                            disabled={busyId === b.id}
                            onChange={(e) => handleStageChange(b, e.target.value as VisaStage)}
                            className={`px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white ${meta?.textClass || ''}`}
                          >
                            {VISA_STAGES.map((st) => (
                              <option key={st.key} value={st.key}>
                                {st.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`text-xs font-semibold ${meta?.textClass || ''}`}>
                            {meta?.label || stage}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenBookingDetail(b)}
                          className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                        >
                          تدقيق المستندات / فتح
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
