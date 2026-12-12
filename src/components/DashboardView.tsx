import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  FileText,
  Gauge,
  MessageSquare,
  Plane,
  Plus,
  Receipt,
  Smartphone,
  TrendingUp,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiClient, type DashboardResponse } from '../api/client';
import { formatMoney } from '../core/accounting';
import type { BookingServiceType, BookingStatus, UiPreferences } from '../core/types';
import { DEFAULT_UI_PREFERENCES, formatDigitsForUi, formatUiDate } from '../core/uiPreferences';

interface DashboardViewProps {
  data: DashboardResponse;
  onNavigate: (tab: string) => void;
  onOpenNewBooking: () => void;
  onOpenBookingDetail: (id: number) => void;
  onOpenInvoicePrint: (id: number) => void;
  onRefresh: () => Promise<void>;
  canQueueReminders?: boolean;
  hideCostAndProfit?: boolean;
  uiPreferences?: UiPreferences;
}

const INVOICE_TYPE_LABEL: Record<string, string> = {
  SALE: 'مبيعات',
  PURCHASE: 'مشتريات',
  SALE_RETURN: 'مرتجع مبيعات',
  PURCHASE_RETURN: 'مرتجع مشتريات',
};

const SERVICE_LABEL: Record<BookingServiceType, string> = {
  FLIGHT: 'طيران',
  HOTEL: 'فنادق',
  PACKAGE: 'باقات',
  VISA: 'تأشيرات',
  TRANSFER: 'نقل',
};

const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  DRAFT: 'عرض سعر',
  CONFIRMED: 'مؤكد',
  COMPLETED: 'مكتمل',
  CANCELLED: 'ملغى',
};

export function DashboardView({
  data,
  onNavigate,
  onOpenNewBooking,
  onOpenBookingDetail,
  onOpenInvoicePrint,
  onRefresh,
  canQueueReminders = true,
  hideCostAndProfit = false,
  uiPreferences,
}: DashboardViewProps) {
  const {
    kpis,
    upcomingBookings,
    serviceProfitability,
    recentInvoices,
    alerts,
    settings,
    cashFlowForecast,
    salesPerformance,
  } = data;

  const currency = settings.currencyCode;
  const liquidityMinor = kpis.cashBalanceMinor + kpis.bankBalanceMinor;
  const widgets = uiPreferences?.dashboardWidgets || DEFAULT_UI_PREFERENCES.dashboardWidgets;
  const [reminderNotice, setReminderNotice] = useState<string | null>(null);
  const [queuingReminders, setQueuingReminders] = useState(false);
  const [alertBusyId, setAlertBusyId] = useState<string | null>(null);
  const [salesChartTab, setSalesChartTab] = useState<'sales' | 'cashflow'>('sales');

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const serviceChartData = useMemo(
    () =>
      serviceProfitability.map((row) => ({
        serviceType: row.serviceType,
        name: SERVICE_LABEL[row.serviceType] || row.serviceType,
        selling: Number((row.totalSellingMinor / 100).toFixed(2)),
        profit: Number((row.totalProfitMinor / 100).toFixed(2)),
        sellingMinor: row.totalSellingMinor,
        profitMinor: row.totalProfitMinor,
        bookingsCount: row.bookingsCount,
      })),
    [serviceProfitability]
  );

  const cashFlowChartData = useMemo(() => {
    if (!cashFlowForecast) return [];
    return [
      {
        stage: 'الآن',
        amount: Number((liquidityMinor / 100).toFixed(2)),
        amountMinor: liquidityMinor,
      },
      {
        stage: '7 أيام',
        amount: Number((cashFlowForecast.projectedCash7DaysMinor / 100).toFixed(2)),
        amountMinor: cashFlowForecast.projectedCash7DaysMinor,
      },
      {
        stage: '30 يوماً',
        amount: Number((cashFlowForecast.projectedCash30DaysMinor / 100).toFixed(2)),
        amountMinor: cashFlowForecast.projectedCash30DaysMinor,
      },
    ];
  }, [cashFlowForecast, liquidityMinor]);

  const effectiveSalesChartTab =
    salesChartTab === 'cashflow' && widgets.cashFlow && cashFlowForecast && !hideCostAndProfit
      ? 'cashflow'
      : 'sales';

  const latestInvoice = recentInvoices[0] || null;
  const leadBooking = upcomingBookings[0] || null;

  const targetPercent = Math.min(100, Math.max(0, salesPerformance?.companySellingProgressPercent ?? 0));
  // Speedometer needle angle from -90deg (left, 0%) to +90deg (right, 100%)
  const needleAngleDeg = -90 + (targetPercent / 100) * 180;

  async function handleQueueSingleAlertWhatsApp(alert: DashboardResponse['alerts'][number]) {
    setAlertBusyId(alert.id);
    setReminderNotice(null);
    try {
      const kind =
        alert.kind === 'TIME_LIMIT_DUE'
          ? 'TIME_LIMIT'
          : alert.kind === 'PASSPORT_EXPIRED' || alert.kind === 'PASSPORT_EXPIRING'
            ? 'PASSPORT_EXPIRY'
            : 'PAYMENT_DUE';
      await apiClient.queueAlertWhatsApp(alert.bookingId, kind);
      setReminderNotice(`تم إدراج تنبيه واتساب للحجز ${alert.bookingNumber} (${alert.customerName}) في طابور الإرسال بنجاح.`);
      await onRefresh();
    } catch (err) {
      setReminderNotice(err instanceof Error ? err.message : 'تعذر جدولة تنبيه الواتساب');
    } finally {
      setAlertBusyId(null);
    }
  }

  async function handleQueueReminders() {
    setQueuingReminders(true);
    setReminderNotice(null);
    try {
      const res = await apiClient.queueTravelReminders();
      if (res.scheduledCount > 0 || res.dispatchedCount > 0) {
        setReminderNotice(
          `تمت جدولة ${res.scheduledCount} تذكير سفر قبل الرحلة بـ 24 ساعة في طابور الواتساب (مستحق للإرسال الآن: ${res.dueCount}).`
        );
      } else if (res.dueCount > 0) {
        setReminderNotice(`يوجد حالياً ${res.dueCount} تذكير سفر مجدول ومستحق للإرسال عبر طابور الواتساب.`);
      } else {
        setReminderNotice('كافة الحجوزات المؤكدة مجدولة مسبقاً في طابور التذكير التلقائي (قبل 24 ساعة من السفر).');
      }
      await onRefresh();
    } catch (err) {
      setReminderNotice(err instanceof Error ? err.message : 'تعذر جدولة تذكيرات السفر');
    } finally {
      setQueuingReminders(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Executive Command Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight" style={{ textWrap: 'balance' }}>
            مركز عمليات السياحة والمحاسبة
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 flex flex-wrap items-center gap-2">
            <span>{settings.companyName}</span>
            <span aria-hidden="true">·</span>
            <span>تحديث مباشر</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatUiDate(todayIso)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('remote-portal')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-4 h-4 text-teal-700" />
            <span>معاينة بوابة الجوال</span>
          </button>
          {canQueueReminders && (
            <button
              type="button"
              onClick={onOpenNewBooking}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl shadow-xs transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>حجز جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* Backup Overdue Safeguard Banner */}
      {data.backupHealth?.isOverdue && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>تنبيه النسخ الاحتياطي:</strong>{' '}
              {data.backupHealth.message || 'يُرجى أخذ نسخة احتياطية لقاعدة البيانات لحماية بيانات الوكالة.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('outbox')}
            className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg whitespace-nowrap cursor-pointer"
          >
            إدارة النسخ الاحتياطي ←
          </button>
        </div>
      )}

      {/* Top 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="erp-card p-4 sm:p-5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 truncate">السيولة النقدية والبنكية</div>
            <div className="text-base sm:text-lg xl:text-xl 2xl:text-2xl font-extrabold text-slate-900 font-mono tabular-nums truncate mt-1.5" dir="ltr">
              {formatMoney(liquidityMinor, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                الصندوق:{' '}
                <span className="font-mono text-slate-700" dir="ltr">
                  {formatMoney(kpis.cashBalanceMinor, currency)}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                البنك:{' '}
                <span className="font-mono text-slate-700" dir="ltr">
                  {formatMoney(kpis.bankBalanceMinor, currency)}
                </span>
              </span>
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
        </div>

        {!hideCostAndProfit && (
          <div className="erp-card p-4 sm:p-5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-500 truncate">صافي الربح والأرباح</div>
              <div
                className={`text-base sm:text-lg xl:text-xl 2xl:text-2xl font-extrabold font-mono tabular-nums truncate mt-1.5 ${
                  kpis.netProfitMinor >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
                dir="ltr"
              >
                {formatMoney(kpis.netProfitMinor, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span>عمولات الحجوزات:</span>
                <span className="font-mono text-slate-700" dir="ltr">
                  {formatMoney(kpis.totalBookingProfitMinor, currency)}
                </span>
              </div>
            </div>
            <div className="w-11 h-11 rounded-xl bg-blue-50 border border-teal-200 text-blue-700 flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
        )}

        <div className="erp-card p-4 sm:p-5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 truncate">ذمم العملاء والموردين</div>
            <div className="text-base sm:text-lg xl:text-xl 2xl:text-2xl font-extrabold text-slate-900 font-mono tabular-nums truncate mt-1.5" dir="ltr">
              {formatMoney(kpis.receivablesMinor, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>{formatDigitsForUi(kpis.unpaidBookingsCount)} حجوزات للتحصيل</span>
              <span aria-hidden="true">·</span>
              <span>
                موردون:{' '}
                <span className="font-mono text-slate-700" dir="ltr">
                  {formatMoney(kpis.payablesMinor, currency)}
                </span>
              </span>
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
        </div>

        <div className="erp-card p-4 sm:p-5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 truncate">الحجوزات وطابور واتساب</div>
            <div className="text-lg sm:text-xl 2xl:text-2xl font-extrabold text-slate-900 font-mono tabular-nums truncate mt-1.5">
              {formatDigitsForUi(kpis.bookingsCount)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{formatDigitsForUi(kpis.confirmedBookingsCount)} مؤكد</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onNavigate('outbox')}
                className="inline-flex items-center gap-1 text-teal-700 hover:underline font-semibold cursor-pointer"
              >
                <MessageSquare className="w-3 h-3" />
                <span>واتساب ({formatDigitsForUi(kpis.pendingWhatsAppCount)})</span>
              </button>
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-indigo-50 border border-teal-200 text-indigo-700 flex items-center justify-center shrink-0">
            <Plane className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Main 6-Panel Glass Command Center Window */}
      <section aria-label="لوحة التحكم التنفيذية" className="erp-cockpit-frame overflow-hidden">
        {/* Window Chrome Bar */}
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400/85" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/85" />
          </div>
          <div className="text-xs font-mono text-slate-500 tracking-wide" dir="ltr">
            command center
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="text-xs font-semibold text-teal-700 hover:underline whitespace-nowrap cursor-pointer"
          >
            التقارير الشاملة ←
          </button>
        </div>

        {/* 6-Panel 3x2 Cockpit Grid */}
        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
          {/* PANEL 1: المبيعات والتدفق النقدي (Area Chart) */}
          <div className="erp-card p-4 sm:p-5 flex flex-col justify-between min-h-[290px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-teal-700 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">
                  {effectiveSalesChartTab === 'cashflow' ? 'التدفق النقدي' : 'المبيعات'}
                </h3>
              </div>

              {!hideCostAndProfit && widgets.cashFlow && cashFlowForecast ? (
                <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSalesChartTab('sales')}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      effectiveSalesChartTab === 'sales'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    المبيعات
                  </button>
                  <button
                    type="button"
                    onClick={() => setSalesChartTab('cashflow')}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      effectiveSalesChartTab === 'cashflow'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    السيولة
                  </button>
                </div>
              ) : (
                <span className="text-xs font-mono font-semibold text-teal-700" dir="ltr">
                  {formatMoney(kpis.totalRevenueMinor, currency)}
                </span>
              )}
            </div>

            {effectiveSalesChartTab === 'cashflow' && cashFlowChartData.length > 0 ? (
              <div className="h-48 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={cashFlowChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="cockpitCashGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                    <XAxis dataKey="stage" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} width={48} />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        const item = payload[0].payload as (typeof cashFlowChartData)[number];
                        return (
                          <div className="bg-white border border-slate-200 rounded-lg shadow-lg px-3 py-2 text-xs" dir="rtl">
                            <div className="font-bold text-slate-900">{label}</div>
                            <div className="font-mono font-bold text-teal-700 mt-0.5" dir="ltr">
                              {formatMoney(item.amountMinor, currency)}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="amount"
                      stroke="#38bdf8"
                      strokeWidth={2.5}
                      fill="url(#cockpitCashGrad)"
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : serviceChartData.length === 0 ? (
              <div className="h-48 flex flex-col items-center justify-center text-center gap-2 border border-dashed border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">لا توجد مبيعات مؤكدة لعرض منحنى المبيعات بعد.</p>
                {canQueueReminders && (
                  <button
                    type="button"
                    onClick={onOpenNewBooking}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    + إضافة حجز
                  </button>
                )}
              </div>
            ) : (
              <div className="h-48 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={serviceChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="cockpitSalesGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.48} />
                        <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} width={48} />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const row = payload[0].payload as (typeof serviceChartData)[number];
                        return (
                          <div className="bg-white border border-slate-200 rounded-lg shadow-lg px-3 py-2 text-xs space-y-0.5" dir="rtl">
                            <div className="font-bold text-slate-900">{row.name}</div>
                            <div className="font-mono font-bold text-teal-700" dir="ltr">
                              {formatMoney(row.sellingMinor, currency)}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="selling"
                      stroke="#38bdf8"
                      strokeWidth={2.5}
                      fill="url(#cockpitSalesGrad)"
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="pt-2.5 mt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>إجمالي الإيرادات</span>
              <span className="font-mono font-bold text-slate-900" dir="ltr">
                {formatMoney(kpis.totalRevenueMinor, currency)}
              </span>
            </div>
          </div>

          {/* PANEL 2: الأهداف والأداء (Multi-Segment Speedometer Gauge) */}
          <div className="erp-card p-4 sm:p-5 flex flex-col justify-between min-h-[290px]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-teal-700 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">
                  {!hideCostAndProfit && widgets.salesTarget && salesPerformance
                    ? 'الأهداف والأداء'
                    : 'السيولة والرصيد'}
                </h3>
              </div>
              {!hideCostAndProfit && salesPerformance && (
                <span className="text-[11px] font-mono text-slate-500">{salesPerformance.currentMonthLabel}</span>
              )}
            </div>

            {!hideCostAndProfit && widgets.salesTarget && salesPerformance ? (
              <>
                <div className="flex flex-col items-center justify-center my-1">
                  <svg viewBox="-10 0 240 128" className="w-56 max-w-full h-32" aria-hidden="true">
                    {/* 4-Zone Segmented Speedometer Arc matching image */}
                    <path d="M 24 106 A 86 86 0 0 1 56 39" fill="none" stroke="#10b981" strokeWidth="16" strokeLinecap="butt" />
                    <path d="M 60 36 A 86 86 0 0 1 110 20" fill="none" stroke="#38bdf8" strokeWidth="16" strokeLinecap="butt" />
                    <path d="M 114 20 A 86 86 0 0 1 164 36" fill="none" stroke="#f59e0b" strokeWidth="16" strokeLinecap="butt" />
                    <path d="M 168 39 A 86 86 0 0 1 196 106" fill="none" stroke="#ef4444" strokeWidth="16" strokeLinecap="butt" />

                    {/* Tick Labels */}
                    <text x="14" y="109" fill="#94a3b8" fontSize="9" textAnchor="middle">0</text>
                    <text x="42" y="42" fill="#94a3b8" fontSize="9" textAnchor="middle">25</text>
                    <text x="110" y="12" fill="#94a3b8" fontSize="9" textAnchor="middle">50</text>
                    <text x="178" y="42" fill="#94a3b8" fontSize="9" textAnchor="middle">75</text>
                    <text x="207" y="109" fill="#94a3b8" fontSize="9" textAnchor="middle">100</text>

                    {/* Gauge Needle */}
                    <g transform={`translate(110, 106) rotate(${needleAngleDeg})`}>
                      <polygon points="-3.5,0 0,-66 3.5,0" fill="#e2e8f0" />
                      <circle cx="0" cy="0" r="7" fill="#38bdf8" stroke="#0f172a" strokeWidth="2" />
                    </g>
                  </svg>
                  <div className="text-xl font-extrabold font-mono tabular-nums text-slate-900 -mt-1" dir="ltr">
                    {formatDigitsForUi(salesPerformance.companySellingProgressPercent)}%
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-3 border-t border-slate-100 text-center">
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-bold text-emerald-700 truncate" dir="ltr">
                      {formatMoney(salesPerformance.currentSellingMinor, currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">المبيعات</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-bold text-teal-700 truncate" dir="ltr">
                      {formatMoney(salesPerformance.companyTargetSellingMinor, currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">المستهدف</div>
                  </div>
                  <div className="min-w-0">
                    <div
                      className={`text-xs font-mono font-bold truncate ${
                        (cashFlowForecast?.projectedCash30DaysMinor ?? liquidityMinor) >= 0
                          ? 'text-slate-900'
                          : 'text-red-700'
                      }`}
                      dir="ltr"
                    >
                      {formatMoney(cashFlowForecast?.projectedCash30DaysMinor ?? liquidityMinor, currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">سيولة 30ي</div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col justify-center space-y-3 py-4">
                <div className="text-center">
                  <div className="text-xs text-slate-500">إجمالي السيولة المتاحة</div>
                  <div className="text-2xl font-extrabold font-mono tabular-nums text-teal-700 mt-1" dir="ltr">
                    {formatMoney(liquidityMinor, currency)}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-center text-xs">
                  <div>
                    <div className="font-mono font-bold text-slate-900" dir="ltr">
                      {formatMoney(kpis.cashBalanceMinor, currency)}
                    </div>
                    <div className="text-slate-500 mt-0.5">الصندوق</div>
                  </div>
                  <div>
                    <div className="font-mono font-bold text-slate-900" dir="ltr">
                      {formatMoney(kpis.bankBalanceMinor, currency)}
                    </div>
                    <div className="text-slate-500 mt-0.5">البنك</div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* PANEL 3: العملاء والذمم (Customer Snapshot Card) */}
          <div className="erp-card p-4 sm:p-5 flex flex-col justify-between min-h-[290px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">العملاء</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('vouchers')}
                className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
              >
                كشوفات العملاء
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center flex-1 min-w-0">
              {/* Customer Avatar & Primary Highlight */}
              <div className="sm:col-span-5 min-w-0 flex flex-col items-center justify-center text-center p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="w-12 h-12 rounded-full bg-blue-50 border border-teal-200 flex items-center justify-center text-teal-700 mb-2 shrink-0">
                  <UserCheck className="w-6 h-6" />
                </div>
                <div className="text-xs font-bold text-slate-900 truncate w-full">
                  {leadBooking?.customerName || 'متابعة العملاء'}
                </div>
                <div className="text-[11px] text-slate-500 truncate w-full mt-0.5">
                  {leadBooking ? leadBooking.destination : `${formatDigitsForUi(kpis.bookingsCount)} حجوزات`}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('invoices')}
                  className="mt-2.5 w-full py-1.5 px-2 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer truncate"
                >
                  الفواتير
                </button>
              </div>

              {/* Clean Customer Financial Summary Rows */}
              <div className="sm:col-span-7 min-w-0 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-slate-100 min-w-0">
                  <span className="text-slate-500 truncate">ذمم العملاء</span>
                  <span className="font-mono font-bold text-slate-900 shrink-0" dir="ltr">
                    {formatMoney(kpis.receivablesMinor, currency)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-slate-100 min-w-0">
                  <span className="text-slate-500 truncate">حجوزات غير محصلة</span>
                  <span className="font-mono font-bold text-amber-700 shrink-0">
                    {formatDigitsForUi(kpis.unpaidBookingsCount)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-slate-100 min-w-0">
                  <span className="text-slate-500 truncate">الحجوزات المؤكدة</span>
                  <span className="font-mono font-bold text-emerald-700 shrink-0">
                    {formatDigitsForUi(kpis.confirmedBookingsCount)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                  <span className="text-slate-500 truncate">مستحقات الموردين</span>
                  <span className="font-mono font-bold text-slate-900 shrink-0" dir="ltr">
                    {formatMoney(kpis.payablesMinor, currency)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* PANEL 4: الموردون والرحلات القادمة (Bookings & Suppliers List) */}
          {widgets.upcomingBookings && (
            <div className="erp-card p-4 sm:p-5 flex flex-col justify-between min-h-[290px]">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-teal-700 shrink-0" />
                  <h3 className="text-base font-bold text-slate-900">الرحلات والموردون</h3>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('bookings')}
                  className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  كل الحجوزات ({formatDigitsForUi(kpis.bookingsCount)})
                </button>
              </div>

              {upcomingBookings.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-6">
                  <p className="text-xs text-slate-500">لا توجد حجوزات قادمة مسجلة حالياً.</p>
                  {canQueueReminders && (
                    <button
                      type="button"
                      onClick={onOpenNewBooking}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                    >
                      إضافة أول حجز
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-w-0 divide-y divide-slate-100">
                  {upcomingBookings.slice(0, 5).map((b) => {
                    const remaining = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => onOpenBookingDetail(b.id)}
                        className="w-full py-2 px-1.5 flex items-center justify-between gap-2 text-right hover:bg-slate-50/70 rounded-lg transition-colors cursor-pointer min-w-0 overflow-hidden"
                      >
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {b.customerName}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {b.destination}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span>{b.bookingNumber}</span>
                            <span aria-hidden="true">·</span>
                            <span dir="ltr">{formatUiDate(b.travelDate)}</span>
                          </div>
                        </div>
                        <div className="text-left shrink-0 flex flex-col items-end gap-0.5 max-w-[44%]">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded-md whitespace-nowrap ${
                              b.status === 'CONFIRMED'
                                ? 'bg-teal-50 text-teal-700'
                                : b.status === 'COMPLETED'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : b.status === 'DRAFT'
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {BOOKING_STATUS_LABEL[b.status]}
                          </span>
                          <div className="text-[11px] font-mono text-slate-600 tabular-nums truncate max-w-full" dir="ltr">
                            {remaining > 0 ? formatMoney(remaining, currency) : formatMoney(b.totalSellingMinor, currency)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* PANEL 5: الفواتير (Invoice Sheet Preview + Recent Invoices) */}
          {widgets.recentInvoices && (
            <div className="erp-card p-4 sm:p-5 flex flex-col justify-between min-h-[290px]">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-teal-700 shrink-0" />
                  <h3 className="text-base font-bold text-slate-900">الفواتير</h3>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('invoices')}
                  className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  كل الفواتير ({formatDigitsForUi(kpis.invoicesCount)})
                </button>
              </div>

              {recentInvoices.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-slate-500 py-8">
                  لا توجد فواتير مسجلة بعد.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch flex-1 min-w-0">
                  {/* Miniature Paper Invoice Card matching Center-Bottom Panel in reference */}
                  {latestInvoice && (
                    <button
                      type="button"
                      onClick={() => onOpenInvoicePrint(latestInvoice.id)}
                      className="sm:col-span-5 min-w-0 erp-paper-sheet rounded-xl p-3 flex flex-col justify-between text-right hover:opacity-95 transition-opacity cursor-pointer"
                    >
                      <div className="space-y-1.5 min-w-0 w-full">
                        <div className="flex items-center justify-between gap-1 text-[10px] font-mono font-bold text-slate-500" dir="ltr">
                          <span className="text-slate-900 shrink-0">INV</span>
                          <span className="truncate">{latestInvoice.invoiceNumber}</span>
                        </div>
                        <div className="h-px bg-slate-200" />
                        <div className="text-[11px] font-bold text-slate-900 truncate">
                          {latestInvoice.partyName || 'عميل'}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          {formatUiDate(latestInvoice.invoiceDate)}
                        </div>
                        <div className="space-y-1 pt-1" aria-hidden="true">
                          <div className="h-1 w-full bg-slate-200 rounded" />
                          <div className="h-1 w-4/5 bg-slate-200 rounded" />
                        </div>
                      </div>
                      <div className="pt-2 border-t border-dashed border-slate-300 mt-2 min-w-0 w-full">
                        <div className="text-[10px] text-slate-500">الإجمالي</div>
                        <div className="text-xs font-extrabold font-mono text-slate-900 truncate" dir="ltr">
                          {formatMoney(latestInvoice.totalMinor, currency)}
                        </div>
                      </div>
                    </button>
                  )}

                  {/* Clickable Recent Invoices List */}
                  <div className="sm:col-span-7 min-w-0 divide-y divide-slate-100">
                    {recentInvoices.slice(0, 4).map((inv) => (
                      <button
                        key={inv.id}
                        type="button"
                        onClick={() => onOpenInvoicePrint(inv.id)}
                        className="w-full py-2 px-1.5 flex items-center justify-between gap-2 text-right hover:bg-slate-50/70 rounded-lg transition-colors cursor-pointer min-w-0 overflow-hidden"
                      >
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <div className="text-xs font-mono font-bold text-slate-900 truncate">{inv.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {inv.partyName}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {INVOICE_TYPE_LABEL[inv.invoiceType] || inv.invoiceType}
                          </div>
                        </div>
                        <span className="text-xs font-mono font-semibold text-teal-700 shrink-0 max-w-[46%] truncate" dir="ltr">
                          {formatMoney(inv.totalMinor, currency)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PANEL 6: التقارير والتحليلات (Service Bar Chart + Report Document Tiles) */}
          <div className="erp-card p-4 sm:p-5 flex flex-col justify-between min-h-[290px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-teal-700 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">التقارير والتحليلات</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
              >
                فتح التقارير
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center flex-1 min-w-0">
              {/* Compact Service Bar Chart */}
              {!hideCostAndProfit && widgets.serviceProfitability && (
                <div className="sm:col-span-7 min-w-0 h-44" dir="ltr">
                  {serviceChartData.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl p-3">
                      لا توجد بيانات خدمات مؤكدة للرسم البياني بعد.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={serviceChartData} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.18)" vertical={false} />
                        <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: '#94a3b8', fontSize: 9 }} axisLine={false} tickLine={false} width={40} />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const row = payload[0].payload as (typeof serviceChartData)[number];
                            return (
                              <div className="bg-white border border-slate-200 rounded-lg shadow-lg px-2.5 py-1.5 text-xs" dir="rtl">
                                <div className="font-bold text-slate-900">{row.name}</div>
                                <div className="font-mono text-teal-700" dir="ltr">
                                  {formatMoney(row.sellingMinor, currency)}
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="selling" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="profit" fill="#10b981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              )}

              {/* 4 Crisp White PDF/Report Document Tiles mirroring bottom-right panel in reference */}
              <div
                className={`${
                  !hideCostAndProfit && widgets.serviceProfitability ? 'sm:col-span-5' : 'sm:col-span-12'
                } min-w-0 grid grid-cols-2 gap-2.5`}
              >
                {[
                  { title: 'قائمة الدخل', tag: 'PDF' },
                  { title: 'الميزانية', tag: 'PDF' },
                  { title: 'الضريبة', tag: 'VAT' },
                  { title: 'الأرباح', tag: 'XLS' },
                ].map((doc) => (
                  <button
                    key={doc.title}
                    type="button"
                    onClick={() => onNavigate('reports')}
                    className="erp-paper-sheet p-2.5 rounded-xl flex flex-col items-center justify-center text-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer"
                  >
                    <span className="px-2 py-0.5 text-[10px] font-mono font-bold text-white bg-red-600 rounded shadow-xs">
                      {doc.tag}
                    </span>
                    <span className="text-[11px] font-bold text-slate-900 truncate w-full">{doc.title}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Proactive Travel, Passport Expiry & Unpaid Alerts */}
      {widgets.alerts && (
        <div className="erp-card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  التنبيهات السياحية وجوازات السفر ({formatDigitsForUi(alerts.length)})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  فحص صلاحية الجوازات (&lt; 6 أشهر)، الرحلات القريبة، مهل الحصص، مستندات التأشيرة، واستحقاقات الموردين
                </p>
              </div>
            </div>

            {canQueueReminders && (
              <button
                type="button"
                onClick={handleQueueReminders}
                disabled={queuingReminders}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{queuingReminders ? 'جاري الفحص...' : 'جدولة تذكيرات السفر (24 ساعة)'}</span>
              </button>
            )}
          </div>

          {reminderNotice && (
            <div className="px-5 py-2.5 text-xs text-teal-900 bg-teal-50 border-b border-teal-200">
              {reminderNotice}
            </div>
          )}

          {alerts.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              لا توجد تنبيهات عاجلة بخصوص الجوازات أو الرحلات القريبة حالياً.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {alerts.slice(0, 8).map((alert) => {
                const kindLabel =
                  alert.kind === 'ALLOTMENT_RELEASE_DUE'
                    ? 'تحرير حصة'
                    : alert.kind === 'VISA_DOCS_INCOMPLETE'
                      ? 'مستندات تأشيرة'
                      : alert.kind === 'SUPPLIER_PAYABLE_DUE'
                        ? 'استحقاق مورد'
                        : alert.kind === 'VISA_APPOINTMENT_DUE'
                          ? 'موعد بصمة'
                          : alert.kind === 'TIME_LIMIT_DUE'
                            ? 'مهلة إصدار'
                            : alert.kind === 'PASSPORT_EXPIRED' || alert.kind === 'PASSPORT_EXPIRING'
                              ? 'جواز سفر'
                              : alert.kind === 'UNPAID_BALANCE'
                                ? 'تحصيل عميل'
                                : 'رحلة قريبة';

                return (
                  <div key={alert.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`font-bold ${alert.severity === 'HIGH' ? 'text-red-700' : 'text-amber-700'}`}>
                          {alert.severity === 'HIGH' ? 'تنبيه عاجل' : 'متابعة'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700">
                          {kindLabel}
                        </span>
                        {alert.bookingNumber && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-slate-700" dir="ltr">{alert.bookingNumber}</span>
                          </>
                        )}
                        {alert.customerName && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="text-slate-600">{alert.customerName}</span>
                          </>
                        )}
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-mono text-slate-500" dir="ltr">{formatUiDate(alert.dueDate)}</span>
                      </div>
                      <div className="text-sm text-slate-900 font-medium">{alert.message}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
                      {canQueueReminders &&
                        alert.bookingId > 0 &&
                        (alert.kind === 'UNPAID_BALANCE' ||
                          alert.kind === 'PASSPORT_EXPIRING' ||
                          alert.kind === 'PASSPORT_EXPIRED' ||
                          alert.kind === 'TIME_LIMIT_DUE') && (
                          <button
                            type="button"
                            onClick={() => handleQueueSingleAlertWhatsApp(alert)}
                            disabled={alertBusyId === alert.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>{alertBusyId === alert.id ? 'جاري الإدراج...' : 'تنبيه واتساب'}</span>
                          </button>
                        )}
                      {alert.kind === 'ALLOTMENT_RELEASE_DUE' ? (
                        <button
                          type="button"
                          onClick={() => onNavigate('bookings')}
                          className="text-xs font-semibold text-teal-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          إدارة الحصص
                        </button>
                      ) : alert.kind === 'SUPPLIER_PAYABLE_DUE' && (!alert.bookingId || alert.bookingId <= 0) ? (
                        <button
                          type="button"
                          onClick={() => onNavigate('reports')}
                          className="text-xs font-semibold text-teal-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          استحقاقات الموردين
                        </button>
                      ) : alert.bookingId > 0 ? (
                        <button
                          type="button"
                          onClick={() => onOpenBookingDetail(alert.bookingId)}
                          className="text-xs font-semibold text-teal-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          فتح ملف الحجز
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
