import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, Layers, Package, Plane, Plus, Trash2, X } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, formatPlainDecimal, toMinorUnits } from '../core/accounting';
import type {
  Allotment,
  AllotmentServiceType,
  AllotmentStatus,
  AppSettings,
  Party,
} from '../core/types';
import { formatUiDate } from '../core/uiPreferences';

interface AllotmentsPanelProps {
  parties: Party[];
  settings: AppSettings;
  canEdit?: boolean;
  hideCostAndProfit?: boolean;
  onRefresh: () => Promise<void>;
}

const SERVICE_LABEL: Record<AllotmentServiceType, string> = {
  FLIGHT: 'مقاعد طيران (Block Seats)',
  HOTEL: 'غرف فندقية (Hotel Allotment)',
  PACKAGE: 'حصة باقات / عمرة',
};

const STATUS_LABEL: Record<AllotmentStatus, string> = {
  ACTIVE: 'نشط ومتاح',
  EXPIRED: 'منتهي المهلة',
  CLOSED: 'مغلق',
};

function renderServiceIcon(type: AllotmentServiceType) {
  if (type === 'FLIGHT') return <Plane className="w-4 h-4 text-teal-700 shrink-0" />;
  if (type === 'HOTEL') return <Building2 className="w-4 h-4 text-teal-700 shrink-0" />;
  return <Package className="w-4 h-4 text-teal-700 shrink-0" />;
}

export function AllotmentsPanel({
  parties,
  settings,
  canEdit = true,
  hideCostAndProfit = false,
  onRefresh,
}: AllotmentsPanelProps) {
  const [allotments, setAllotments] = useState<Allotment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | AllotmentStatus>('ALL');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const suppliers = useMemo(
    () => parties.filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH'),
    [parties]
  );

  // Create form state
  const [serviceType, setServiceType] = useState<AllotmentServiceType>('HOTEL');
  const [supplierId, setSupplierId] = useState<string>(() => (suppliers[0] ? String(suppliers[0].id) : ''));
  const [title, setTitle] = useState('');
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [releaseDate, setReleaseDate] = useState('');
  const [totalUnits, setTotalUnits] = useState('10');
  const [unitCostAmount, setUnitCostAmount] = useState('0');
  const [depositAmount, setDepositAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  async function loadAllotments() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getAllotments();
      setAllotments(res.allotments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل حصص المخزون');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAllotments();
  }, []);

  const filtered = useMemo(() => {
    if (statusFilter === 'ALL') return allotments;
    return allotments.filter((a) => a.status === statusFilter);
  }, [allotments, statusFilter]);

  const stats = useMemo(() => {
    const active = allotments.filter((a) => a.status === 'ACTIVE');
    const totalUnitsAll = active.reduce((s, a) => s + a.totalUnits, 0);
    const usedUnitsAll = active.reduce((s, a) => s + a.usedUnits, 0);
    const remainingUnitsAll = active.reduce((s, a) => s + a.remainingUnits, 0);
    return {
      activeCount: active.length,
      totalUnitsAll,
      usedUnitsAll,
      remainingUnitsAll,
    };
  }, [allotments]);

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const unitsNum = Math.max(1, Math.round(Number(totalUnits) || 0));
      const res = await apiClient.createAllotment({
        supplierId: supplierId ? Number(supplierId) : null,
        serviceType,
        title: title.trim(),
        destination: destination.trim(),
        startDate,
        endDate: endDate || null,
        releaseDate: releaseDate || startDate,
        totalUnits: unitsNum,
        unitCostMinor: hideCostAndProfit ? 0 : toMinorUnits(unitCostAmount || '0'),
        depositMinor: hideCostAndProfit ? 0 : toMinorUnits(depositAmount || '0'),
        notes: notes.trim() || null,
      });
      setAllotments((prev) => [res.allotment, ...prev]);
      setNotice(`تمت إضافة حصة المخزون ${res.allotment.allotmentCode} (${res.allotment.totalUnits} وحدة) بنجاح.`);
      setShowCreateModal(false);
      setTitle('');
      setDestination('');
      setEndDate('');
      setReleaseDate('');
      setTotalUnits('10');
      setUnitCostAmount('0');
      setDepositAmount('0');
      setNotes('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء حصة المخزون');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusToggle(a: Allotment, nextStatus: AllotmentStatus) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateAllotment(a.id, { status: nextStatus });
      setAllotments((prev) => prev.map((item) => (item.id === a.id ? res.allotment : item)));
      setNotice(`تم تحديث حالة الحصة ${a.allotmentCode} إلى ${STATUS_LABEL[nextStatus]}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الحصة');
    }
  }

  async function handleAdjustTotalUnits(a: Allotment, delta: number) {
    const nextTotal = Math.max(a.usedUnits, a.totalUnits + delta);
    if (nextTotal === a.totalUnits) return;
    setError(null);
    try {
      const res = await apiClient.updateAllotment(a.id, { totalUnits: nextTotal });
      setAllotments((prev) => prev.map((item) => (item.id === a.id ? res.allotment : item)));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تعديل السعة الكلية');
    }
  }

  async function handleDelete(a: Allotment) {
    setError(null);
    setNotice(null);
    try {
      await apiClient.deleteAllotment(a.id);
      setAllotments((prev) => prev.filter((item) => item.id !== a.id));
      setNotice(`تم حذف حصة المخزون ${a.allotmentCode}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف الحصة (قد تكون مرتبطة بحجوزات)');
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            إدارة حصص المخزون والغرف والمقاعد المسبقة (Allotments & Block Inventory)
          </h3>
          <p className="text-xs text-slate-500">
            متابعة المقاعد الفندقية والطيران المشتراة مسبقاً، نسب السحب، ومواعيد الاسترداد قبل الغرامة (Release Date)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="تصفية حسب حالة الحصة"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | AllotmentStatus)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="ALL">كل الحالات ({allotments.length})</option>
            <option value="ACTIVE">نشط ومتاح</option>
            <option value="EXPIRED">منتهي المهلة</option>
            <option value="CLOSED">مغلق</option>
          </select>

          {canEdit && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>حصة مخزون جديدة</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3">
          <div className="text-xs text-slate-500">الحصص النشطة</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">{stats.activeCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3">
          <div className="text-xs text-slate-500">إجمالي السعة المتعاقدة</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">{stats.totalUnitsAll} وحدة</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3">
          <div className="text-xs text-slate-500">المسحوب في الحجوزات</div>
          <div className="text-xl font-bold font-mono text-teal-700 mt-1">{stats.usedUnitsAll} وحدة</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3">
          <div className="text-xs text-slate-500">المتاح للبيع</div>
          <div className="text-xl font-bold font-mono text-emerald-700 mt-1">{stats.remainingUnitsAll} وحدة</div>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          جاري تحميل حصص المخزون...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          لا توجد حصص مخزون مطابقة. اضغط «حصة مخزون جديدة» لتسجيل بلوك غرف أو مقاعد طيران.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((a) => {
            const pct = a.totalUnits > 0 ? Math.min(100, Math.round((a.usedUnits / a.totalUnits) * 100)) : 0;
            const daysToRelease = a.releaseDate
              ? Math.round((Date.parse(`${a.releaseDate.slice(0, 10)}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / (24 * 60 * 60 * 1000))
              : null;
            const releaseUrgent = a.status === 'ACTIVE' && a.remainingUnits > 0 && daysToRelease !== null && daysToRelease <= 5;
            return (
              <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-teal-50 border border-teal-200">
                      {renderServiceIcon(a.serviceType)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-teal-800">{a.allotmentCode}</span>
                        <span className="font-bold text-sm text-slate-900 truncate">{a.title}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {SERVICE_LABEL[a.serviceType]} · {a.destination}
                        {a.supplierName ? ` · المورد: ${a.supplierName}` : ''}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[11px] font-bold rounded border ${
                      a.status === 'ACTIVE'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : a.status === 'EXPIRED'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {STATUS_LABEL[a.status]}
                  </span>
                </div>

                {/* Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      المستخدم: <strong className="font-mono text-slate-900">{a.usedUnits}</strong> من{' '}
                      <strong className="font-mono text-slate-900">{a.totalUnits}</strong>
                    </span>
                    <span className="font-mono font-bold text-teal-800">
                      متبقي {a.remainingUnits} ({pct}% مسحوب)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${pct >= 90 ? 'bg-amber-600' : 'bg-teal-600'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                  <div>
                    <div className="text-[11px] text-slate-500">فترة الحصة</div>
                    <div className="font-mono font-semibold text-slate-800" dir="ltr">
                      {formatUiDate(a.startDate)}
                      {a.endDate ? ` → ${formatUiDate(a.endDate)}` : ''}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">مهلة التحرير (Release)</div>
                    <div
                      className={`font-mono font-semibold ${releaseUrgent ? 'text-red-700' : 'text-slate-800'}`}
                      dir="ltr"
                    >
                      {a.releaseDate ? formatUiDate(a.releaseDate) : '—'}
                    </div>
                  </div>
                  {!hideCostAndProfit && (
                    <div>
                      <div className="text-[11px] text-slate-500">تكلفة الوحدة / العربون</div>
                      <div className="font-mono font-semibold text-slate-800" dir="ltr">
                        {formatMoney(a.unitCostMinor, settings.currencyCode)}
                        {a.depositMinor > 0 ? ` / ${formatMoney(a.depositMinor, settings.currencyCode)}` : ''}
                      </div>
                    </div>
                  )}
                </div>

                {releaseUrgent && daysToRelease !== null && (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      {daysToRelease < 0
                        ? `تجاوزت مهلة الإطلاق مع بقاء ${a.remainingUnits} وحدة غير مباعة`
                        : daysToRelease === 0
                          ? `اليوم آخر موعد لتحرير ${a.remainingUnits} وحدة متبقية`
                          : `يتبقى ${daysToRelease} يوم على مهلة الإطلاق (${a.remainingUnits} وحدة متاحة)`}
                    </span>
                  </div>
                )}

                {a.notes && <div className="text-xs text-slate-600">{a.notes}</div>}

                {canEdit && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAdjustTotalUnits(a, 1)}
                        className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        +1 سعة
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustTotalUnits(a, -1)}
                        disabled={a.totalUnits <= a.usedUnits}
                        className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded cursor-pointer"
                      >
                        -1 سعة
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      {a.status === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusToggle(a, 'CLOSED')}
                          className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                        >
                          إغلاق الحصة
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStatusToggle(a, 'ACTIVE')}
                          className="px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded cursor-pointer"
                        >
                          إعادة تفعيل
                        </button>
                      )}
                      {a.usedUnits === 0 && (
                        <button
                          type="button"
                          onClick={() => handleDelete(a)}
                          aria-label={`حذف الحصة ${a.allotmentCode}`}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إنشاء حصة مخزون جديدة"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-teal-700" />
                <h3 className="text-lg font-bold text-slate-900">إضافة حصة مخزون / بلوك حجز مسبق</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="إغلاق"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">نوع المخزون</label>
                  <select
                    value={serviceType}
                    onChange={(e) => setServiceType(e.target.value as AllotmentServiceType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="HOTEL">{SERVICE_LABEL.HOTEL}</option>
                    <option value="FLIGHT">{SERVICE_LABEL.FLIGHT}</option>
                    <option value="PACKAGE">{SERVICE_LABEL.PACKAGE}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">المورد المتعاقد معه</label>
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- بدون مورد محدد --</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">اسم الحصة / الفندق / الرحلة</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: بلوك فندق برج الساعة - موسم رمضان"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">الوجهة</label>
                  <input
                    type="text"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="مكة المكرمة / دبي / إسطنبول"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ البداية</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ الانتهاء</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">آخر موعد تحرير (Release Date)</label>
                  <input
                    type="date"
                    value={releaseDate}
                    onChange={(e) => setReleaseDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">عدد الوحدات / الغرف / المقاعد</label>
                  <input
                    type="number"
                    min="1"
                    value={totalUnits}
                    onChange={(e) => setTotalUnits(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>
                {!hideCostAndProfit && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        تكلفة الوحدة التقديرية ({settings.currencyCode})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={unitCostAmount}
                        onChange={(e) => setUnitCostAmount(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        العربون المدفوع ({settings.currencyCode})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">شروط وملاحظات الإلغاء والتعاقد</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: يحق استرجاع الغرف غير المباعة قبل موعد التحرير بـ 7 أيام بدون غرامة"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : 'حفظ حصة المخزون'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
