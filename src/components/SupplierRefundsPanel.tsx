import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Plus, RotateCcw, XCircle } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, toMinorUnits } from '../core/accounting';
import { computeSupplierRefundsSummary } from '../core/analytics';
import type {
  Account,
  AppSettings,
  Booking,
  Party,
  SupplierRefundClaim,
  SupplierRefundClaimType,
  SupplierRefundStatus,
} from '../core/types';

interface SupplierRefundsPanelProps {
  bookings: Booking[];
  parties: Party[];
  accounts: Account[];
  settings: AppSettings;
  canEdit: boolean;
  canManageAccounting: boolean;
  hideCostAndProfit?: boolean;
  onRefresh: () => Promise<void>;
}

const CLAIM_TYPE_LABELS: Record<SupplierRefundClaimType, string> = {
  FULL_REFUND: 'استرجاع كامل',
  PARTIAL_REFUND: 'استرجاع جزئي',
  VOID_24H: 'إلغاء فوري (Void 24h)',
  REISSUE_CHANGE: 'تعديل / إعادة إصدار (Reissue)',
};

const CLAIM_STATUS_META: Record<SupplierRefundStatus, { label: string; colorClass: string }> = {
  REQUESTED: { label: 'مرفوعة للمورد', colorClass: 'text-amber-700' },
  AIRLINE_REVIEW: { label: 'قيد مراجعة الناقل / الفندق', colorClass: 'text-teal-700' },
  SETTLED: { label: 'تمت التسوية والترحيل', colorClass: 'text-emerald-700' },
  REJECTED: { label: 'مرفوضة من المورد', colorClass: 'text-red-700' },
};

export function SupplierRefundsPanel({
  bookings,
  parties,
  accounts,
  settings,
  canEdit,
  canManageAccounting,
  hideCostAndProfit = false,
  onRefresh,
}: SupplierRefundsPanelProps) {
  const currency = settings.currencyCode || 'USD';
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

  const [claims, setClaims] = useState<SupplierRefundClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create claim form
  const [bookingId, setBookingId] = useState<string>(() => (bookings[0] ? String(bookings[0].id) : ''));
  const [supplierId, setSupplierId] = useState<string>('');
  const [claimType, setClaimType] = useState<SupplierRefundClaimType>('FULL_REFUND');
  const [referenceCode, setReferenceCode] = useState('');
  const [expectedAmount, setExpectedAmount] = useState('');
  const [penaltyAmount, setPenaltyAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline settlement modal state
  const [settlingClaim, setSettlingClaim] = useState<SupplierRefundClaim | null>(null);
  const [settledAmount, setSettledAmount] = useState('');
  const [settledPenalty, setSettledPenalty] = useState('0');
  const [settlementAccountCode, setSettlementAccountCode] = useState('1102');
  const [settlementDate, setSettlementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [settlementNotes, setSettlementNotes] = useState('');
  const [issueCustomerCreditNote, setIssueCustomerCreditNote] = useState(false);
  const [customerCreditAmount, setCustomerCreditAmount] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadClaims = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.getSupplierRefunds();
      setClaims(res.claims);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل مطالبات استرجاعات الموردين');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClaims();
  }, [loadClaims]);

  useEffect(() => {
    if (!bookingId && bookings.length > 0) {
      setBookingId(String(bookings[0].id));
    }
  }, [bookings, bookingId]);

  const summary = useMemo(() => computeSupplierRefundsSummary(claims), [claims]);

  async function handleCreateClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingId) {
      setError('يرجى اختيار الحجز المرتبط بالمطالبة');
      return;
    }
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const expMinor = expectedAmount.trim() ? toMinorUnits(expectedAmount) : 0;
      const penMinor = penaltyAmount.trim() ? toMinorUnits(penaltyAmount) : 0;
      const res = await apiClient.createSupplierRefund({
        bookingId: Number(bookingId),
        supplierId: supplierId ? Number(supplierId) : null,
        claimType,
        referenceCode: referenceCode.trim() || null,
        expectedRefundMinor: expMinor,
        supplierPenaltyMinor: penMinor,
        notes: notes.trim() || null,
      });
      setClaims((prev) => [res.claim, ...prev]);
      setReferenceCode('');
      setExpectedAmount('');
      setPenaltyAmount('0');
      setNotes('');
      setNotice(`تم تسجيل مطالبة المورد ${res.claim.claimNumber} بنجاح.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل مطالبة الاسترجاع');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusUpdate(claimId: number, status: SupplierRefundStatus) {
    setBusyId(claimId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateSupplierRefundStatus(claimId, status);
      setClaims((prev) => prev.map((c) => (c.id === claimId ? res.claim : c)));
      setNotice(`تم تحديث حالة المطالبة ${res.claim.claimNumber}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة المطالبة');
    } finally {
      setBusyId(null);
    }
  }

  function handleOpenSettle(claim: SupplierRefundClaim) {
    setSettlingClaim(claim);
    const amtStr = (claim.expectedRefundMinor / 100).toFixed(2);
    setSettledAmount(amtStr);
    setSettledPenalty((claim.supplierPenaltyMinor / 100).toFixed(2));
    setSettlementAccountCode(cashBankAccounts[0]?.code || '1102');
    setSettlementDate(new Date().toISOString().slice(0, 10));
    setSettlementNotes('');
    setIssueCustomerCreditNote(false);
    setCustomerCreditAmount(amtStr);
    setError(null);
  }

  async function handleConfirmSettle(e: React.FormEvent) {
    e.preventDefault();
    if (!settlingClaim) return;
    setBusyId(settlingClaim.id);
    setError(null);
    setNotice(null);
    try {
      const settledMinor = toMinorUnits(settledAmount);
      const penaltyMinor = settledPenalty.trim() ? toMinorUnits(settledPenalty) : 0;
      const creditMinor =
        issueCustomerCreditNote && customerCreditAmount.trim()
          ? toMinorUnits(customerCreditAmount)
          : settledMinor;
      const res = await apiClient.settleSupplierRefund(settlingClaim.id, {
        settledRefundMinor: settledMinor,
        supplierPenaltyMinor: penaltyMinor,
        settlementAccountCode,
        settlementDate,
        notes: settlementNotes.trim() || null,
        issueCustomerCreditNote,
        customerCreditMinor: issueCustomerCreditNote ? creditMinor : undefined,
      });
      setClaims((prev) => prev.map((c) => (c.id === settlingClaim.id ? res.claim : c)));
      setNotice(
        `تمت تسوية المطالبة ${res.claim.claimNumber} وترحيل القيد المحاسبي المزدوج بنجاح.${
          res.creditNoteInvoice
            ? ` كما تم إصدار الإشعار الدائن للعميل رقم ${res.creditNoteInvoice.invoiceNumber}.`
            : ''
        }`
      );
      setSettlingClaim(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسوية المطالبة');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">المطالبات المفتوحة</div>
          <div className="text-xl font-bold font-mono text-amber-700 mt-1" dir="ltr">
            {summary.pendingCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">بانتظار رد الناقل / المورد</div>
        </div>
        {!hideCostAndProfit && (
          <>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">مبالغ متوقع استردادها</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                {formatMoney(summary.totalExpectedRefundMinor, currency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">من شركات الطيران والموردين</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">المسترد الفعلي المرحّل</div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
                {formatMoney(summary.totalSettledRefundMinor, currency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">{summary.settledCount} مطالبة مقفلة</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">إجمالي غرامات الموردين</div>
              <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1" dir="ltr">
                {formatMoney(summary.totalPenaltyMinor, currency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">رسوم الإلغاء والتعديل</div>
            </div>
          </>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {canEdit && (
          <form onSubmit={handleCreateClaim} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-bold text-slate-900">فتح مطالبة استرجاع / تعديل تذكرة</h3>
            </div>

            <div>
              <label htmlFor="rfn-booking" className="block text-xs font-medium text-slate-700 mb-1">
                الحجز المرتبط
              </label>
              <select
                id="rfn-booking"
                value={bookingId}
                onChange={(e) => setBookingId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                required
              >
                <option value="">-- اختر الحجز --</option>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bookingNumber} — {b.customerName} ({b.title})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rfn-type" className="block text-xs font-medium text-slate-700 mb-1">
                  نوع العملية
                </label>
                <select
                  id="rfn-type"
                  value={claimType}
                  onChange={(e) => setClaimType(e.target.value as SupplierRefundClaimType)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="FULL_REFUND">استرجاع كامل</option>
                  <option value="PARTIAL_REFUND">استرجاع جزئي</option>
                  <option value="VOID_24H">Void خلال 24 ساعة</option>
                  <option value="REISSUE_CHANGE">تعديل / Reissue</option>
                </select>
              </div>
              <div>
                <label htmlFor="rfn-supplier" className="block text-xs font-medium text-slate-700 mb-1">
                  المورد (اختياري)
                </label>
                <select
                  id="rfn-supplier"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">تلقائي من الحجز</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="rfn-ref" className="block text-xs font-medium text-slate-700 mb-1">
                مرجع التذكرة / BSP / GDS
              </label>
              <input
                id="rfn-ref"
                type="text"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="مثال: TKT-1762348901"
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rfn-expected" className="block text-xs font-medium text-slate-700 mb-1">
                  المتوقع استرداده ({currency})
                </label>
                <input
                  id="rfn-expected"
                  type="number"
                  step="0.01"
                  min="0"
                  value={expectedAmount}
                  onChange={(e) => setExpectedAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label htmlFor="rfn-penalty" className="block text-xs font-medium text-slate-700 mb-1">
                  غرامة المورد ({currency})
                </label>
                <input
                  id="rfn-penalty"
                  type="number"
                  step="0.01"
                  min="0"
                  value={penaltyAmount}
                  onChange={(e) => setPenaltyAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label htmlFor="rfn-notes" className="block text-xs font-medium text-slate-700 mb-1">
                ملاحظات المتابعة
              </label>
              <input
                id="rfn-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="تفاصيل موافقة الخطوط أو سبب التعديل..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || bookings.length === 0}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {submitting ? 'جاري التسجيل...' : 'تسجيل مطالبة المورد'}
            </button>
          </form>
        )}

        <div className={`${canEdit ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white border border-slate-200 rounded-lg overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-bold text-slate-900">سجل استرجاعات الموردين وتعديلات التذاكر ({claims.length})</h3>
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">جاري تحميل المطالبات...</div>
          ) : claims.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">لا توجد مطالبات استرجاع مسجلة بعد.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-semibold px-4 py-3">المطالبة / الحجز</th>
                    <th className="text-right font-semibold px-3 py-3">النوع والمرجع</th>
                    {!hideCostAndProfit && (
                      <>
                        <th className="text-left font-semibold px-3 py-3">المتوقع</th>
                        <th className="text-left font-semibold px-3 py-3">الغرامة / المسترد</th>
                      </>
                    )}
                    <th className="text-right font-semibold px-3 py-3">الحالة</th>
                    {canManageAccounting && <th className="text-left font-semibold px-4 py-3">إجراءات التسوية</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {claims.map((c) => {
                    const meta = CLAIM_STATUS_META[c.status];
                    const isBusy = busyId === c.id;
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-slate-900">{c.claimNumber}</div>
                          <div className="text-xs text-slate-600">
                            {c.bookingNumber} · {c.customerName}
                          </div>
                          {!hideCostAndProfit && c.supplierName && (
                            <div className="text-[11px] text-slate-400">المورد: {c.supplierName}</div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <div className="font-semibold text-slate-800">{CLAIM_TYPE_LABELS[c.claimType]}</div>
                          {c.referenceCode && (
                            <div className="font-mono text-slate-500" dir="ltr">{c.referenceCode}</div>
                          )}
                          <div className="font-mono text-[11px] text-slate-400" dir="ltr">{c.requestedDate}</div>
                        </td>
                        {!hideCostAndProfit && (
                          <>
                            <td className="px-3 py-3 text-left font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                              {formatMoney(c.expectedRefundMinor, currency)}
                            </td>
                            <td className="px-3 py-3 text-left font-mono tabular-nums text-xs" dir="ltr">
                              <div className="text-red-700">غرامة: {formatMoney(c.supplierPenaltyMinor, currency)}</div>
                              {c.settledRefundMinor > 0 && (
                                <div className="text-emerald-700 font-bold">
                                  مسترد: {formatMoney(c.settledRefundMinor, currency)}
                                </div>
                              )}
                            </td>
                          </>
                        )}
                        <td className={`px-3 py-3 text-xs font-semibold ${meta.colorClass}`}>
                          {meta.label}
                        </td>
                        {canManageAccounting && (
                          <td className="px-4 py-3 text-left whitespace-nowrap">
                            {c.status !== 'SETTLED' && c.status !== 'REJECTED' && (
                              <div className="inline-flex items-center gap-2">
                                {c.status === 'REQUESTED' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleStatusUpdate(c.id, 'AIRLINE_REVIEW')}
                                    className="px-2 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded cursor-pointer"
                                  >
                                    قيد مراجعة الناقل
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleOpenSettle(c)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>تسوية وترحيل</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleStatusUpdate(c.id, 'REJECTED')}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>رفض</span>
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Inline Settlement Modal */}
      {settlingClaim && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`تسوية مطالبة المورد ${settlingClaim.claimNumber}`}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <form onSubmit={handleConfirmSettle} className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              تسوية وترحيل استرجاع المورد ({settlingClaim.claimNumber})
            </h3>
            <p className="text-xs text-slate-600">
              سيتم ترحيل قيد مزدوج: مدين الصندوق/البنك أو ذمة المورد، دائن حساب تكلفة الموردين.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="stl-amt" className="block text-xs font-medium text-slate-700 mb-1">
                  المسترد الفعلي ({currency})
                </label>
                <input
                  id="stl-amt"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={settledAmount}
                  onChange={(e) => setSettledAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label htmlFor="stl-pen" className="block text-xs font-medium text-slate-700 mb-1">
                  الغرامة الفعلية ({currency})
                </label>
                <input
                  id="stl-pen"
                  type="number"
                  step="0.01"
                  min="0"
                  value={settledPenalty}
                  onChange={(e) => setSettledPenalty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="stl-acc" className="block text-xs font-medium text-slate-700 mb-1">
                  طريقة الاستلام (مدين)
                </label>
                <select
                  id="stl-acc"
                  value={settlementAccountCode}
                  onChange={(e) => setSettlementAccountCode(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {cashBankAccounts.map((a) => (
                    <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                  ))}
                  <option value="SUPPLIER_AP">خصم رصيد من ذمة المورد (رصيد دائن)</option>
                </select>
              </div>
              <div>
                <label htmlFor="stl-date" className="block text-xs font-medium text-slate-700 mb-1">
                  تاريخ التسوية
                </label>
                <input
                  id="stl-date"
                  type="date"
                  value={settlementDate}
                  onChange={(e) => setSettlementDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="stl-notes" className="block text-xs font-medium text-slate-700 mb-1">
                مرجع الحوالة / إشعار المورد
              </label>
              <input
                id="stl-notes"
                type="text"
                value={settlementNotes}
                onChange={(e) => setSettlementNotes(e.target.value)}
                placeholder="مثال: إشعار BSP #8821"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={issueCustomerCreditNote}
                  onChange={(e) => setIssueCustomerCreditNote(e.target.checked)}
                  className="rounded border-amber-400 text-amber-700"
                />
                <span>إصدار إشعار دائن للعميل تلقائياً (SALE_RETURN) وتخفيض رصيده</span>
              </label>
              {issueCustomerCreditNote && (
                <div>
                  <label htmlFor="stl-cust-credit" className="block text-[11px] text-amber-900 mb-1">
                    صافي مبلغ الإشعار الدائن للعميل ({currency})
                  </label>
                  <input
                    id="stl-cust-credit"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={customerCreditAmount}
                    onChange={(e) => setCustomerCreditAmount(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-amber-300 rounded-lg"
                    required
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setSettlingClaim(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busyId === settlingClaim.id}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
              >
                {busyId === settlingClaim.id ? 'جاري الترحيل...' : 'تأكيد التسوية والقيد'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
