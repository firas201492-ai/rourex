import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BedDouble, Download, Plus, Printer, Users } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, toMinorUnits } from '../core/accounting';
import { computeGroupTourSummary } from '../core/analytics';
import { downloadCsvFile } from '../core/exportCsv';
import { getPrintStructureStyles, resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import {
  PrintDocumentFooter,
  PrintDocumentHeader,
  PrintSheetStructureOverlay,
  PrintWatermark,
} from './PrintDocumentChrome';
import type {
  AppSettings,
  Booking,
  GroupRoomType,
  GroupTour,
  GroupTourStatus,
  Party,
} from '../core/types';

interface GroupToursPanelProps {
  bookings: Booking[];
  parties: Party[];
  settings: AppSettings;
  canEdit: boolean;
  canManageAccounting: boolean;
  hideCostAndProfit?: boolean;
  onRefresh: () => Promise<void>;
}

const TOUR_STATUS_LABELS: Record<GroupTourStatus, string> = {
  OPEN: 'متاح للحجز',
  CONFIRMED: 'مؤكد التشغيل',
  COMPLETED: 'مكتمل',
  CANCELLED: 'ملغى',
};

const ROOM_TYPE_LABELS: Record<GroupRoomType, string> = {
  SINGLE: 'مفردة (SGL)',
  DOUBLE: 'مزدوجة (DBL)',
  TRIPLE: 'ثلاثية (TRP)',
  QUAD: 'رباعية (QUAD)',
};

export function GroupToursPanel({
  bookings,
  parties,
  settings,
  canEdit,
  canManageAccounting,
  hideCostAndProfit = false,
  onRefresh,
}: GroupToursPanelProps) {
  const currency = settings.currencyCode || 'USD';
  const reportDesign = useMemo(() => resolveEffectivePrintDesign(settings, 'report'), [settings]);
  const reportStructure = useMemo(() => getPrintStructureStyles(reportDesign), [reportDesign]);
  const suppliers = useMemo(
    () => parties.filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH'),
    [parties]
  );

  const [tours, setTours] = useState<GroupTour[]>([]);
  const [selectedTourId, setSelectedTourId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Group Tour form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState('');
  const [destination, setDestination] = useState('');
  const [departureDate, setDepartureDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [returnDate, setReturnDate] = useState('');
  const [totalSeats, setTotalSeats] = useState('30');
  const [supplierId, setSupplierId] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [sellingPerSeat, setSellingPerSeat] = useState('');
  const [packageCost, setPackageCost] = useState('');
  const [savingTour, setSavingTour] = useState(false);

  // Assign booking & rooming form
  const [assignBookingId, setAssignBookingId] = useState('');
  const [roomLabel, setRoomLabel] = useState('غرفة 101');
  const [roomType, setRoomType] = useState<GroupRoomType>('DOUBLE');
  const [assigning, setAssigning] = useState(false);

  const loadTours = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.getGroupTours();
      setTours(res.tours);
      if (res.tours.length > 0 && !selectedTourId) {
        setSelectedTourId(res.tours[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الرحلات الجماعية');
    } finally {
      setLoading(false);
    }
  }, [selectedTourId]);

  useEffect(() => {
    loadTours();
  }, [loadTours]);

  const selectedTour = useMemo(
    () => tours.find((t) => t.id === selectedTourId) || tours[0] || null,
    [tours, selectedTourId]
  );

  const tourSummary = useMemo(
    () => (selectedTour ? computeGroupTourSummary(selectedTour, bookings) : null),
    [selectedTour, bookings]
  );

  const assignableBookings = useMemo(
    () =>
      bookings.filter(
        (b) => b.status !== 'CANCELLED' && (!selectedTour || b.groupTourId !== selectedTour.id)
      ),
    [bookings, selectedTour]
  );

  async function handleCreateTour(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSavingTour(true);
    try {
      const res = await apiClient.createGroupTour({
        title: title.trim(),
        destination: destination.trim(),
        departureDate,
        returnDate: returnDate.trim() || null,
        totalSeats: Number(totalSeats || 20),
        supplierId: supplierId ? Number(supplierId) : null,
        hotelName: hotelName.trim() || null,
        packageCostMinor: packageCost.trim() ? toMinorUnits(packageCost) : 0,
        sellingPerSeatMinor: sellingPerSeat.trim() ? toMinorUnits(sellingPerSeat) : 0,
      });
      setTours((prev) => [res.tour, ...prev]);
      setSelectedTourId(res.tour.id);
      setTitle('');
      setDestination('');
      setHotelName('');
      setSellingPerSeat('');
      setPackageCost('');
      setShowCreateForm(false);
      setNotice(`تم إنشاء الرحلة الجماعية ${res.tour.groupCode} بنجاح.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء الرحلة الجماعية');
    } finally {
      setSavingTour(false);
    }
  }

  async function handleAssignBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTour || !assignBookingId) return;
    setError(null);
    setNotice(null);
    setAssigning(true);
    try {
      await apiClient.assignBookingToGroupTour(selectedTour.id, {
        bookingId: Number(assignBookingId),
        roomLabel: roomLabel.trim() || null,
        roomType,
      });
      setAssignBookingId('');
      setNotice('تم تسكين الحجز في قائمة الغرف للرحلة الجماعية بنجاح.');
      await onRefresh();
      await loadTours();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر ربط الحجز بالرحلة الجماعية');
    } finally {
      setAssigning(false);
    }
  }

  async function handleStatusChange(tourId: number, status: GroupTourStatus) {
    setError(null);
    try {
      const res = await apiClient.updateGroupTourStatus(tourId, status);
      setTours((prev) => prev.map((t) => (t.id === tourId ? res.tour : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الرحلة');
    }
  }

  function handleExportRoomingCsv() {
    if (!selectedTour || !tourSummary) return;
    downloadCsvFile(
      `rooming-list-${selectedTour.groupCode}.csv`,
      ['الغرفة', 'نوع الغرفة', 'رقم الحجز', 'العميل', 'عدد المقاعد', 'أسماء المسافرين', 'الحالة'],
      tourSummary.roomingList.map((row) => [
        row.roomLabel,
        ROOM_TYPE_LABELS[row.roomType] || row.roomType,
        row.bookingNumber,
        row.customerName,
        row.seatsCount,
        row.passengerNames.join(' / '),
        row.status,
      ])
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex items-start gap-2.5">
          <Users className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-base font-bold text-slate-900">الرحلات الجماعية وتوزيع الغرف (Group Tours &amp; Rooming List)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              إدارة المجموعات والحجوزات الجماعية، متابعة المقاعد المتاحة، وتجهيز كشف الغرف للفنادق والمنظمين
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{showCreateForm ? 'إغلاق النموذج' : 'رحلة جماعية جديدة'}</span>
          </button>
        )}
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

      {showCreateForm && canEdit && (
        <form onSubmit={handleCreateTour} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h4 className="text-sm font-bold text-slate-900">إنشاء ملف رحلة جماعية جديدة</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="gt-title" className="block text-xs font-medium text-slate-700 mb-1">اسم الرحلة الجماعية</label>
              <input
                id="gt-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: رحلة جروب إسطنبول — عطلة الربيع"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label htmlFor="gt-dest" className="block text-xs font-medium text-slate-700 mb-1">الوجهة</label>
              <input
                id="gt-dest"
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="إسطنبول / دبي / مكة..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label htmlFor="gt-seats" className="block text-xs font-medium text-slate-700 mb-1">إجمالي المقاعد المتاحة</label>
              <input
                id="gt-seats"
                type="number"
                min="1"
                value={totalSeats}
                onChange={(e) => setTotalSeats(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="gt-dep" className="block text-xs font-medium text-slate-700 mb-1">تاريخ الانطلاق</label>
              <input
                id="gt-dep"
                type="date"
                value={departureDate}
                onChange={(e) => setDepartureDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label htmlFor="gt-ret" className="block text-xs font-medium text-slate-700 mb-1">تاريخ العودة</label>
              <input
                id="gt-ret"
                type="date"
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="gt-hotel" className="block text-xs font-medium text-slate-700 mb-1">الفندق المعتمد</label>
              <input
                id="gt-hotel"
                type="text"
                value={hotelName}
                onChange={(e) => setHotelName(e.target.value)}
                placeholder="اسم الفندق"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="gt-sup" className="block text-xs font-medium text-slate-700 mb-1">المورد المنظم</label>
              <select
                id="gt-sup"
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- اختياري --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="gt-sell" className="block text-xs font-medium text-slate-700 mb-1">سعر المقعد للعميل ({currency})</label>
              <input
                id="gt-sell"
                type="number"
                step="0.01"
                min="0"
                value={sellingPerSeat}
                onChange={(e) => setSellingPerSeat(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            {!hideCostAndProfit && (
              <div>
                <label htmlFor="gt-cost" className="block text-xs font-medium text-slate-700 mb-1">تكلفة المجموعة التقديرية ({currency})</label>
                <input
                  id="gt-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  value={packageCost}
                  onChange={(e) => setPackageCost(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingTour}
              className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              {savingTour ? 'جاري الإنشاء...' : 'حفظ الرحلة الجماعية'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          جاري تحميل المجموعات...
        </div>
      ) : tours.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          لا توجد رحلات جماعية مضافة بعد.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Group Tours List */}
          <div className="space-y-3 no-print">
            {tours.map((tour) => {
              const booked = tour.bookedSeats || 0;
              const pct = tour.totalSeats > 0 ? Math.min(100, Math.round((booked / tour.totalSeats) * 100)) : 0;
              const active = selectedTour?.id === tour.id;
              return (
                <button
                  key={tour.id}
                  type="button"
                  onClick={() => setSelectedTourId(tour.id)}
                  className={`w-full text-right p-4 rounded-lg border transition-colors cursor-pointer space-y-2 ${
                    active ? 'bg-teal-50/70 border-teal-700' : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-teal-800">{tour.groupCode}</span>
                    <span className="font-semibold text-slate-600">{TOUR_STATUS_LABELS[tour.status]}</span>
                  </div>
                  <div className="font-bold text-sm text-slate-900">{tour.title}</div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-2">
                    <span>{tour.destination}</span>
                    <span>·</span>
                    <span className="font-mono" dir="ltr">{tour.departureDate}</span>
                  </div>
                  <div className="space-y-1 pt-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600">الإشغال ({booked} / {tour.totalSeats} مقعد)</span>
                      <span className="font-mono font-bold text-teal-700" dir="ltr">{pct}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded overflow-hidden">
                      <div className="h-full bg-teal-700" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Rooming List & Assignment Workspace */}
          {selectedTour && tourSummary && (
            <div
              data-sheet-paper-size={reportDesign.paperSize}
              data-sheet-margin={reportDesign.marginSize}
              data-sheet-font-scale={reportDesign.fontScale}
              style={reportStructure.frameInlineStyle}
              className={`lg:col-span-2 erp-paper-sheet bg-white border border-slate-200 rounded-lg p-5 space-y-5 print-only-area relative ${reportStructure.frameClass}`}
            >
              <PrintSheetStructureOverlay settings={settings} designOverride={reportDesign} documentType="report" />
              <PrintWatermark settings={settings} designOverride={reportDesign} documentType="report" />
              <div className="hidden print:block relative z-10">
                <PrintDocumentHeader
                  settings={settings}
                  designOverride={reportDesign}
                  documentType="report"
                  documentTypeLabel="كشف غرف ومشتركي رحلة جماعية"
                  documentNumber={selectedTour.groupCode}
                  documentDate={selectedTour.departureDate}
                  subtitle={`${selectedTour.title} — ${selectedTour.destination}`}
                />
              </div>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 relative z-10">
                <div>
                  <div className="flex items-center gap-2">
                    <BedDouble className="w-4 h-4 text-teal-700" />
                    <h4 className="text-base font-bold text-slate-900">
                      قائمة الغرف والمشتركين — {selectedTour.title}
                    </h4>
                  </div>
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                    <span>الفندق: <strong className="text-slate-800">{selectedTour.hotelName || '—'}</strong></span>
                    <span>
                      المتبقي: <strong className="font-mono text-teal-700" dir="ltr">{tourSummary.remainingSeats}</strong> مقعد
                    </span>
                    <span>
                      المحصّل:{' '}
                      <strong className="font-mono text-emerald-700" dir="ltr">
                        {formatMoney(tourSummary.collectedMinor, currency)}
                      </strong>
                    </span>
                    {!hideCostAndProfit && (
                      <span>
                        صافي ربح المجموعة:{' '}
                        <strong className="font-mono text-slate-900" dir="ltr">
                          {formatMoney(tourSummary.totalProfitMinor, currency)}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 no-print">
                  {canManageAccounting && (
                    <select
                      aria-label="تحديث حالة الرحلة الجماعية"
                      value={selectedTour.status}
                      onChange={(e) => handleStatusChange(selectedTour.id, e.target.value as GroupTourStatus)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="OPEN">متاح للحجز</option>
                      <option value="CONFIRMED">مؤكد التشغيل</option>
                      <option value="COMPLETED">مكتمل</option>
                      <option value="CANCELLED">ملغى</option>
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={handleExportRoomingCsv}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-teal-700" />
                    <span>تصدير Rooming CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerDocumentPrint({
                        title: `كشف غرف ${selectedTour.groupCode}`,
                        fileName: `tour-rooming-${selectedTour.groupCode}`,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-teal-700" />
                    <span>طباعة الكشف</span>
                  </button>
                </div>
              </div>

              {canEdit && assignableBookings.length > 0 && (
                <form onSubmit={handleAssignBooking} className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end no-print">
                  <div className="sm:col-span-2">
                    <label htmlFor="gt-assign-bk" className="block text-xs font-medium text-slate-700 mb-1">
                      تسكين حجز في هذه الرحلة
                    </label>
                    <select
                      id="gt-assign-bk"
                      value={assignBookingId}
                      onChange={(e) => setAssignBookingId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      required
                    >
                      <option value="">-- اختر حجزا --</option>
                      {assignableBookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.bookingNumber} — {b.customerName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="gt-room-lbl" className="block text-xs font-medium text-slate-700 mb-1">
                      رقم / اسم الغرفة
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id="gt-room-lbl"
                        type="text"
                        value={roomLabel}
                        onChange={(e) => setRoomLabel(e.target.value)}
                        className="w-1/2 px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <select
                        aria-label="نوع الغرفة"
                        value={roomType}
                        onChange={(e) => setRoomType(e.target.value as GroupRoomType)}
                        className="w-1/2 px-1.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="SINGLE">مفردة</option>
                        <option value="DOUBLE">مزدوجة</option>
                        <option value="TRIPLE">ثلاثية</option>
                        <option value="QUAD">رباعية</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={assigning}
                    className="py-1.5 px-3 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                  >
                    {assigning ? 'جاري التسكين...' : 'تثبيت الغرفة'}
                  </button>
                </form>
              )}

              {tourSummary.roomingList.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  لم يتم ربط أي حجوزات بهذه الرحلة الجماعية حتى الآن.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-right font-semibold px-3 py-2.5">الغرفة والنوع</th>
                        <th className="text-right font-semibold px-3 py-2.5">الحجز والعميل</th>
                        <th className="text-right font-semibold px-3 py-2.5">النزلاء / المسافرون</th>
                        <th className="text-center font-semibold px-3 py-2.5">المقاعد</th>
                        <th className="text-left font-semibold px-3 py-2.5">البيع / المحصّل</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tourSummary.roomingList.map((row) => (
                        <tr key={row.bookingId} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-bold text-slate-900 text-right inline-block" dir="ltr">{row.roomLabel}</div>
                            <div className="text-[11px] text-teal-700">{ROOM_TYPE_LABELS[row.roomType]}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-bold text-slate-900">{row.bookingNumber}</div>
                            <div className="text-slate-600">{row.customerName}</div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            {row.passengerNames.length > 0 ? row.passengerNames.join('، ') : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-900">
                            {row.seatsCount}
                          </td>
                          <td className="px-3 py-2.5 text-left tabular-nums whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900" dir="ltr">{formatMoney(row.totalSellingMinor, currency)}</div>
                            <div className="text-[11px] text-emerald-700">
                              مدفوع: <span className="font-mono" dir="ltr">{formatMoney(row.paidAmountMinor, currency)}</span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="hidden print:block relative z-10">
                <PrintDocumentFooter settings={settings} designOverride={reportDesign} documentType="report" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
