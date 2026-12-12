import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Plane, Plus, Search, ShieldCheck, X } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, toMinorUnits } from '../core/accounting';
import type { Account, AppSettings, Booking, BspTicket, BspTicketStatus, Party } from '../core/types';

interface BspTicketsPanelProps {
  bookings: Booking[];
  parties: Party[];
  accounts: Account[];
  settings: AppSettings;
  canEdit?: boolean;
  canManageAccounting?: boolean;
  hideCostAndProfit?: boolean;
  onRefresh: () => Promise<void>;
}

const BSP_STATUS_LABELS: Record<BspTicketStatus, string> = {
  ISSUED: 'صادرة (مفتوحة)',
  REISSUED: 'معاد إصدارها',
  VOID: 'ملغاة (Void)',
  REFUNDED: 'مستردة',
  SETTLED: 'مسددة في كشف BSP',
};

const BSP_STATUS_STYLE: Record<BspTicketStatus, string> = {
  ISSUED: 'bg-amber-50 text-amber-800 border-amber-200',
  REISSUED: 'bg-sky-50 text-sky-800 border-sky-200',
  VOID: 'bg-slate-100 text-slate-600 border-slate-200',
  REFUNDED: 'bg-rose-50 text-rose-700 border-rose-200',
  SETTLED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

export function BspTicketsPanel({
  bookings,
  parties,
  accounts,
  settings,
  canEdit = true,
  canManageAccounting = true,
  hideCostAndProfit = false,
  onRefresh,
}: BspTicketsPanelProps) {
  const currency = settings.currencyCode;
  const [tickets, setTickets] = useState<BspTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | BspTicketStatus>('ALL');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Create form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [ticketNumber, setTicketNumber] = useState('');
  const [airlineCode, setAirlineCode] = useState('TK');
  const [passengerName, setPassengerName] = useState('');
  const [pnrReference, setPnrReference] = useState('');
  const [bookingId, setBookingId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [baseFare, setBaseFare] = useState('');
  const [taxes, setTaxes] = useState('0');
  const [commission, setCommission] = useState('0');
  const [selling, setSelling] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Batch settlement modal
  const [showSettleModal, setShowSettleModal] = useState(false);
  const [bspCycleRef, setBspCycleRef] = useState(() => `BSP-${new Date().toISOString().slice(0, 10)}`);
  const [settlementDate, setSettlementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentAccountCode, setPaymentAccountCode] = useState('1102');
  const [settling, setSettling] = useState(false);

  const suppliers = useMemo(
    () => parties.filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH'),
    [parties]
  );

  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'ASSET' && a.code.startsWith('110'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  useEffect(() => {
    if (!cashBankAccounts.some((a) => a.code === paymentAccountCode) && cashBankAccounts[0]) {
      setPaymentAccountCode(cashBankAccounts[0].code);
    }
  }, [cashBankAccounts, paymentAccountCode]);

  async function fetchTickets() {
    setLoading(true);
    try {
      const res = await apiClient.getBspTickets();
      setTickets(res.tickets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل سجل تذاكر BSP');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchTickets();
  }, []);

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.ticketNumber.toLowerCase().includes(q) ||
        t.passengerName.toLowerCase().includes(q) ||
        t.airlineCode.toLowerCase().includes(q) ||
        (t.pnrReference || '').toLowerCase().includes(q) ||
        (t.bookingNumber || '').toLowerCase().includes(q)
      );
    });
  }, [tickets, statusFilter, search]);

  const metrics = useMemo(() => {
    let openPayableMinor = 0;
    let settledPayableMinor = 0;
    let openCount = 0;
    let settledCount = 0;
    for (const t of tickets) {
      if (t.status === 'ISSUED' || t.status === 'REISSUED') {
        openCount += 1;
        openPayableMinor += t.netPayableMinor;
      } else if (t.status === 'SETTLED') {
        settledCount += 1;
        settledPayableMinor += t.netPayableMinor;
      }
    }
    return { openPayableMinor, settledPayableMinor, openCount, settledCount };
  }, [tickets]);

  const selectedSettleableTickets = useMemo(
    () => tickets.filter((t) => selectedIds.includes(t.id) && (t.status === 'ISSUED' || t.status === 'REISSUED')),
    [tickets, selectedIds]
  );

  const selectedTotalPayableMinor = useMemo(
    () => selectedSettleableTickets.reduce((s, t) => s + t.netPayableMinor, 0),
    [selectedSettleableTickets]
  );

  function toggleTicketSelection(id: number) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const baseFareMinor = baseFare ? toMinorUnits(baseFare) : 0;
      const taxesMinor = taxes ? toMinorUnits(taxes) : 0;
      const commissionMinor = commission ? toMinorUnits(commission) : 0;
      const sellingMinor = selling ? toMinorUnits(selling) : Math.max(0, baseFareMinor + taxesMinor - commissionMinor);
      const res = await apiClient.createBspTicket({
        ticketNumber: ticketNumber.trim(),
        airlineCode: airlineCode.trim(),
        passengerName: passengerName.trim(),
        pnrReference: pnrReference.trim() || null,
        bookingId: bookingId ? Number(bookingId) : null,
        supplierId: supplierId ? Number(supplierId) : null,
        issueDate,
        baseFareMinor,
        taxesMinor,
        commissionMinor,
        sellingMinor,
        notes: notes.trim() || null,
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setNotice(`تم تسجيل التذكرة ${res.ticket.ticketNumber} في سجل IATA / BSP.`);
      setTicketNumber('');
      setPassengerName('');
      setPnrReference('');
      setBaseFare('');
      setTaxes('0');
      setCommission('0');
      setSelling('');
      setNotes('');
      setShowCreateForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل التذكرة');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(ticketId: number, status: BspTicketStatus) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateBspTicketStatus(ticketId, status);
      setTickets((prev) => prev.map((t) => (t.id === ticketId ? res.ticket : t)));
      setSelectedIds((prev) => prev.filter((id) => id !== ticketId));
      setNotice(`تم تحديث حالة التذكرة ${res.ticket.ticketNumber}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة التذكرة');
    }
  }

  async function handleSettleBatch(e: React.FormEvent) {
    e.preventDefault();
    if (selectedSettleableTickets.length === 0) return;
    setError(null);
    setNotice(null);
    setSettling(true);
    try {
      const res = await apiClient.settleBspTickets({
        ticketIds: selectedSettleableTickets.map((t) => t.id),
        settlementDate,
        paymentAccountCode,
        bspCycleRef: bspCycleRef.trim() || null,
      });
      setNotice(
        `تمت تسوية ${res.settledCount} تذاكر في كشف BSP بإجمالي ${formatMoney(res.totalPayableMinor, currency)} وترحيل القيد.`
      );
      setSelectedIds([]);
      setShowSettleModal(false);
      await fetchTickets();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسوية تذاكر BSP');
    } finally {
      setSettling(false);
    }
  }

  const liveNetPreviewMinor = useMemo(() => {
    try {
      const b = baseFare ? toMinorUnits(baseFare) : 0;
      const t = taxes ? toMinorUnits(taxes) : 0;
      const c = commission ? toMinorUnits(commission) : 0;
      return Math.max(0, b + t - c);
    } catch {
      return 0;
    }
  }, [baseFare, taxes, commission]);

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">تذاكر مفتوحة للتسوية</div>
          <div className="text-2xl font-bold font-mono text-amber-700 mt-1">{metrics.openCount}</div>
        </div>
        {!hideCostAndProfit && (
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">صافي مستحقات BSP المفتوحة</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
              {formatMoney(metrics.openPayableMinor, currency)}
            </div>
          </div>
        )}
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">تذاكر مسواة بكشوف سابقة</div>
          <div className="text-2xl font-bold font-mono text-emerald-700 mt-1">{metrics.settledCount}</div>
        </div>
        {!hideCostAndProfit && (
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">إجمالي المسدد لشركات الطيران</div>
            <div className="text-xl font-bold font-mono tabular-nums text-teal-800 mt-1" dir="ltr">
              {formatMoney(metrics.settledPayableMinor, currency)}
            </div>
          </div>
        )}
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="تصفية تذاكر BSP حسب الحالة"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | BspTicketStatus)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="ALL">كل الحالات ({tickets.length})</option>
            <option value="ISSUED">صادرة مفتوحة</option>
            <option value="REISSUED">معاد إصدارها</option>
            <option value="SETTLED">مسددة في كشف BSP</option>
            <option value="VOID">ملغاة (Void)</option>
            <option value="REFUNDED">مستردة</option>
          </select>

          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="رقم التذكرة، المسافر، PNR، Airline..."
              className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageAccounting && selectedSettleableTickets.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSettleModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>
                تسوية كشف BSP ({selectedSettleableTickets.length}) ·{' '}
                {formatMoney(selectedTotalPayableMinor, currency)}
              </span>
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ تسجيل تذكرة BSP جديدة</span>
            </button>
          )}
        </div>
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

      {/* Create Ticket Form */}
      {showCreateForm && canEdit && (
        <form onSubmit={handleCreateTicket} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plane className="w-4 h-4 text-teal-700" />
              <span>إضافة تذكرة طيران إلى دفتر IATA / BSP</span>
            </h4>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">رقم التذكرة (13 رقم) *</label>
              <input
                type="text"
                value={ticketNumber}
                onChange={(e) => setTicketNumber(e.target.value)}
                placeholder="235-88412099"
                dir="ltr"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">رمز الناقل (IATA Code) *</label>
              <input
                type="text"
                value={airlineCode}
                onChange={(e) => setAirlineCode(e.target.value)}
                placeholder="TK / QR / EK"
                dir="ltr"
                className="w-full px-2.5 py-1.5 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">اسم المسافر *</label>
              <input
                type="text"
                value={passengerName}
                onChange={(e) => setPassengerName(e.target.value)}
                placeholder="الاسم كما في التذكرة"
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">مرجع PNR</label>
              <input
                type="text"
                value={pnrReference}
                onChange={(e) => setPnrReference(e.target.value)}
                placeholder="XY9K2M"
                dir="ltr"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ربط بحجز (اختياري)</label>
              <select
                value={bookingId}
                onChange={(e) => setBookingId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="">-- بدون ربط بحجز --</option>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bookingNumber} — {b.customerName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المورد / وكالة الطيران</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="">-- الحساب العام للموردين (2101) --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ الإصدار</label>
              <input
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="ملاحظة عن كشف BSP..."
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">السعر الأساسي Base ({currency})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={baseFare}
                onChange={(e) => setBaseFare(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">الضرائب Taxes ({currency})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={taxes}
                onChange={(e) => setTaxes(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">عمولة الوكالة ({currency})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={commission}
                onChange={(e) => setCommission(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">سعر البيع للعميل ({currency})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={selling}
                onChange={(e) => setSelling(e.target.value)}
                placeholder="تلقائي"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
              />
            </div>
            <div className="text-left">
              <div className="text-[11px] text-slate-500">صافي المستحق لـ IATA</div>
              <div className="text-sm font-bold font-mono text-teal-800" dir="ltr">
                {formatMoney(liveNetPreviewMinor, currency)}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ التذكرة في السجل'}
            </button>
          </div>
        </form>
      )}

      {/* Tickets Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">جاري تحميل تذاكر IATA / BSP...</div>
        ) : filteredTickets.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">لا توجد تذاكر مطابقة في سجل IATA / BSP.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  {canManageAccounting && <th className="px-3 py-2.5 text-center w-9">تحديد</th>}
                  <th className="text-right font-semibold px-3 py-2.5">التذكرة / الناقل</th>
                  <th className="text-right font-semibold px-3 py-2.5">المسافر والحجز</th>
                  <th className="text-right font-semibold px-3 py-2.5">تاريخ الإصدار</th>
                  {!hideCostAndProfit && (
                    <>
                      <th className="text-left font-semibold px-3 py-2.5">الأساسي + الضرائب</th>
                      <th className="text-left font-semibold px-3 py-2.5">العمولة</th>
                      <th className="text-left font-semibold px-3 py-2.5">صافي المستحق BSP</th>
                    </>
                  )}
                  <th className="text-left font-semibold px-3 py-2.5">سعر البيع</th>
                  <th className="text-right font-semibold px-3 py-2.5">الحالة / الدورة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTickets.map((t) => {
                  const settleable = t.status === 'ISSUED' || t.status === 'REISSUED';
                  const checked = selectedIds.includes(t.id);
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      {canManageAccounting && (
                        <td className="px-3 py-2.5 text-center">
                          {settleable ? (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleTicketSelection(t.id)}
                              aria-label={`تحديد التذكرة ${t.ticketNumber}`}
                              className="rounded border-slate-300 text-teal-700"
                            />
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900" dir="ltr">{t.ticketNumber}</div>
                        <div className="text-[11px] font-mono text-slate-500" dir="ltr">
                          {t.airlineCode} {t.pnrReference ? `· ${t.pnrReference}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{t.passengerName}</div>
                        <div className="text-[11px] text-slate-500">
                          {t.bookingNumber ? `حجز ${t.bookingNumber}` : 'إصدار مباشر'}
                          {t.supplierName ? ` · ${t.supplierName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap" dir="ltr">
                        {t.issueDate}
                      </td>
                      {!hideCostAndProfit && (
                        <>
                          <td className="px-3 py-2.5 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                            {formatMoney(t.baseFareMinor + t.taxesMinor, currency)}
                          </td>
                          <td className="px-3 py-2.5 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                            -{formatMoney(t.commissionMinor, currency)}
                          </td>
                          <td className="px-3 py-2.5 text-left font-mono font-bold tabular-nums text-slate-900" dir="ltr">
                            {formatMoney(t.netPayableMinor, currency)}
                          </td>
                        </>
                      )}
                      <td className="px-3 py-2.5 text-left font-mono font-semibold tabular-nums text-teal-800" dir="ltr">
                        {formatMoney(t.sellingMinor, currency)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {t.status === 'SETTLED' || !canEdit ? (
                          <div>
                            <span className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded ${BSP_STATUS_STYLE[t.status]}`}>
                              {BSP_STATUS_LABELS[t.status]}
                            </span>
                            {t.bspCycleRef && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5" dir="ltr">
                                {t.bspCycleRef} ({t.settledDate})
                              </div>
                            )}
                          </div>
                        ) : (
                          <select
                            aria-label={`تغيير حالة التذكرة ${t.ticketNumber}`}
                            value={t.status}
                            onChange={(e) => handleStatusChange(t.id, e.target.value as BspTicketStatus)}
                            className={`px-2 py-1 text-[11px] font-semibold border rounded bg-white ${BSP_STATUS_STYLE[t.status]}`}
                          >
                            <option value="ISSUED">صادرة (مفتوحة)</option>
                            <option value="REISSUED">معاد إصدارها</option>
                            <option value="VOID">ملغاة (Void)</option>
                            <option value="REFUNDED">مستردة</option>
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Batch BSP Settlement Modal */}
      {showSettleModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تسوية كشف حساب IATA / BSP"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-700" />
                <h3 className="text-base font-bold text-slate-900">تسوية كشف IATA / BSP</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettleModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSettleBatch} className="space-y-3">
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 space-y-1">
                <div>عدد التذاكر المحددة: <strong>{selectedSettleableTickets.length}</strong></div>
                <div>
                  إجمالي السداد الصافي:{' '}
                  <strong className="font-mono" dir="ltr">
                    {formatMoney(selectedTotalPayableMinor, currency)}
                  </strong>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">مرجع دورة الكشف (Cycle Ref)</label>
                <input
                  type="text"
                  value={bspCycleRef}
                  onChange={(e) => setBspCycleRef(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ السداد</label>
                  <input
                    type="date"
                    value={settlementDate}
                    onChange={(e) => setSettlementDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">حساب السداد</label>
                  <select
                    value={paymentAccountCode}
                    onChange={(e) => setPaymentAccountCode(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {cashBankAccounts.map((acc) => (
                      <option key={acc.id} value={acc.code}>{acc.code} — {acc.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowSettleModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                >
                  تراجع
                </button>
                <button
                  type="submit"
                  disabled={settling}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {settling ? 'جاري الترحيل...' : 'تأكيد السداد وإقفال الكشف'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
