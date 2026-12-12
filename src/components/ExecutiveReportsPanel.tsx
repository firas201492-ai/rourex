import React, { useState } from 'react';
import { AlertTriangle, Globe2, TrendingDown, TrendingUp, Users, Wallet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatMoney } from '../core/accounting';
import type {
  AgingReport,
  CashFlowForecastReport,
  DestinationAnalyticsRow,
  SupplierAnalyticsRow,
} from '../core/types';

export function AgingReportPanel({
  report,
  currency,
}: {
  report?: AgingReport;
  currency: string;
}) {
  const [kind, setKind] = useState<'CUSTOMERS' | 'SUPPLIERS'>('CUSTOMERS');

  if (!report) {
    return <div className="p-8 text-center text-sm text-slate-500">لا توجد بيانات متاحة لتقرير أعمار الديون.</div>;
  }

  const rows = kind === 'CUSTOMERS' ? report.customers : report.suppliers;
  const totals = kind === 'CUSTOMERS' ? report.customerTotals : report.supplierTotals;

  return (
    <div className="p-6 space-y-5" data-testid="aging-report-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg no-print">
          <button
            type="button"
            onClick={() => setKind('CUSTOMERS')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              kind === 'CUSTOMERS' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            ذمم العملاء ({report.customers.length})
          </button>
          <button
            type="button"
            onClick={() => setKind('SUPPLIERS')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              kind === 'SUPPLIERS' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            مستحقات الموردين ({report.suppliers.length})
          </button>
        </div>

        <div className="text-xs text-slate-500">
          تاريخ الاحتساب: <span className="font-mono font-semibold text-slate-800" dir="ltr">{report.asOfDate}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
          <div className="text-xs text-slate-500">0–30 يوماً</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
            {formatMoney(totals.bucket0_30Minor, currency)}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
          <div className="text-xs text-slate-500">31–60 يوماً</div>
          <div className="text-base font-bold font-mono tabular-nums text-amber-700 mt-1" dir="ltr">
            {formatMoney(totals.bucket31_60Minor, currency)}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
          <div className="text-xs text-slate-500">61–90 يوماً</div>
          <div className="text-base font-bold font-mono tabular-nums text-amber-800 mt-1" dir="ltr">
            {formatMoney(totals.bucket61_90Minor, currency)}
          </div>
        </div>
        <div className="bg-red-50 border border-red-200 rounded-lg p-3.5">
          <div className="text-xs text-red-800">أكثر من 90 يوماً</div>
          <div className="text-base font-bold font-mono tabular-nums text-red-700 mt-1" dir="ltr">
            {formatMoney(totals.bucketOver90Minor, currency)}
          </div>
        </div>
        <div className="bg-teal-50 border border-teal-200 rounded-lg p-3.5 col-span-2 lg:col-span-1">
          <div className="text-xs text-teal-800">الإجمالي المفتوح</div>
          <div className="text-base font-bold font-mono tabular-nums text-teal-900 mt-1" dir="ltr">
            {formatMoney(totals.totalMinor, currency)}
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">
          لا توجد أرصدة متأخرة أو مفتوحة في هذا التصنيف حالياً.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="text-right font-semibold px-4 py-3">{kind === 'CUSTOMERS' ? 'العميل' : 'المورد'}</th>
                <th className="text-right font-semibold px-3 py-3">أقدم استحقاق</th>
                <th className="text-left font-semibold px-3 py-3">0–30</th>
                <th className="text-left font-semibold px-3 py-3">31–60</th>
                <th className="text-left font-semibold px-3 py-3">61–90</th>
                <th className="text-left font-semibold px-3 py-3">+90</th>
                <th className="text-left font-semibold px-4 py-3">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.partyId} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-medium text-slate-900">
                    <div>{r.partyName}</div>
                    <div className="text-[11px] text-slate-500">{r.itemsCount} بنود مفتوحة</div>
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-slate-600 whitespace-nowrap" dir="ltr">
                    {r.oldestDueDate}
                    {r.maxDaysOverdue > 0 && <span className="text-red-700 mr-1.5">({r.maxDaysOverdue}d)</span>}
                  </td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">{formatMoney(r.bucket0_30Minor, currency)}</td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">{formatMoney(r.bucket31_60Minor, currency)}</td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">{formatMoney(r.bucket61_90Minor, currency)}</td>
                  <td className="px-3 py-3 text-left font-mono tabular-nums text-red-700" dir="ltr">{formatMoney(r.bucketOver90Minor, currency)}</td>
                  <td className="px-4 py-3 text-left font-mono font-bold tabular-nums text-slate-900" dir="ltr">{formatMoney(r.totalMinor, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function CashFlowForecastPanel({
  forecast,
  currency,
}: {
  forecast?: CashFlowForecastReport;
  currency: string;
}) {
  if (!forecast) {
    return <div className="p-8 text-center text-sm text-slate-500">لا تتوفر بيانات للتدفق النقدي المتوقع.</div>;
  }

  return (
    <div className="p-6 space-y-6" data-testid="cashflow-forecast-panel">
      {forecast.hasDeficitRisk && (
        <div role="alert" className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <div>
            <strong>تنبيه عجز سيولة محتمل: </strong>
            التدفقات النقدية الصادرة المتوقعة (سداد الموردين والمهل) تتجاوز السيولة الحالية والمتحصلات خلال الأفق الزمني القادم.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>السيولة النقدية الحالية</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
            {formatMoney(forecast.currentLiquidCashMinor, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">مجموع حسابات الصندوق والبنوك</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>المتوقع خلال 7 أيام</span>
            <TrendingUp className="w-4 h-4 text-teal-700" />
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              forecast.projectedCash7DaysMinor >= 0 ? 'text-teal-800' : 'text-red-700'
            }`}
            dir="ltr"
          >
            {formatMoney(forecast.projectedCash7DaysMinor, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex justify-between" dir="ltr">
            <span className="text-emerald-700">+{formatMoney(forecast.inflow7DaysMinor, currency)}</span>
            <span className="text-red-700">-{formatMoney(forecast.outflow7DaysMinor, currency)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>المتوقع خلال 30 يوماً</span>
            <TrendingUp className="w-4 h-4 text-emerald-700" />
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              forecast.projectedCash30DaysMinor >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
            dir="ltr"
          >
            {formatMoney(forecast.projectedCash30DaysMinor, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex justify-between" dir="ltr">
            <span className="text-emerald-700">+{formatMoney(forecast.inflow30DaysMinor, currency)}</span>
            <span className="text-red-700">-{formatMoney(forecast.outflow30DaysMinor, currency)}</span>
          </div>
        </div>

        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-amber-800">
            <span>مستحقات متأخرة (تاريخ سابق)</span>
            <TrendingDown className="w-4 h-4 text-amber-700" />
          </div>
          <div className="text-sm font-bold font-mono tabular-nums text-emerald-800 mt-1" dir="ltr">
            تحصيل: +{formatMoney(forecast.overdueInflowMinor, currency)}
          </div>
          <div className="text-sm font-bold font-mono tabular-nums text-red-700 mt-0.5" dir="ltr">
            سداد: -{formatMoney(forecast.overdueOutflowMinor, currency)}
          </div>
        </div>
      </div>

      {forecast.events.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">
          لا توجد تدفقات نقدية مجدولة خلال الـ 30 يوماً القادمة.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="text-right font-semibold px-4 py-3">تاريخ الاستحقاق</th>
                <th className="text-right font-semibold px-4 py-3">التدفق</th>
                <th className="text-right font-semibold px-4 py-3">المرجع والطرف</th>
                <th className="text-right font-semibold px-4 py-3">البيان</th>
                <th className="text-left font-semibold px-4 py-3">المبلغ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {forecast.events.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap" dir="ltr">
                    <div>{ev.dueDate}</div>
                    <div className="text-[11px] text-slate-400">
                      {ev.horizon === 'OVERDUE' ? 'متأخر' : ev.horizon === 'NEXT_7_DAYS' ? 'خلال 7 أيام' : 'خلال 30 يوماً'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                    <span className={ev.direction === 'INFLOW' ? 'text-emerald-700' : 'text-red-700'}>
                      {ev.direction === 'INFLOW' ? 'وارد متوقع (+)' : 'صادر متوقع (-)'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-mono text-xs font-semibold text-slate-900">{ev.referenceNumber}</div>
                    <div className="text-xs text-slate-600">{ev.partyName}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">{ev.description}</td>
                  <td
                    className={`px-4 py-3 text-left font-mono font-bold tabular-nums whitespace-nowrap ${
                      ev.direction === 'INFLOW' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                    dir="ltr"
                  >
                    {ev.direction === 'INFLOW' ? '+' : '-'}{formatMoney(ev.amountMinor, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function SupplierDestinationAnalyticsPanel({
  suppliers = [],
  destinations = [],
  currency,
}: {
  suppliers?: SupplierAnalyticsRow[];
  destinations?: DestinationAnalyticsRow[];
  currency: string;
}) {
  const chartData = destinations.slice(0, 8).map((d) => ({
    name: d.destination.slice(0, 18),
    selling: Math.round(d.totalSellingMinor / 100),
    profit: Math.round(d.totalProfitMinor / 100),
  }));

  return (
    <div className="p-6 space-y-6" data-testid="supplier-destination-analytics">
      {chartData.length > 0 && (
        <div className="border border-slate-200 rounded-lg p-4 bg-white">
          <div className="flex items-center gap-2 mb-3">
            <Globe2 className="w-4 h-4 text-teal-700" />
            <h4 className="text-sm font-bold text-slate-900">أرباح ومبيعات الوجهات السياحية الأعلى أداءً ({currency})</h4>
          </div>
          <div className="w-full h-64" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={48} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: '12px', direction: 'rtl' }} />
                <Bar dataKey="selling" name="المبيعات" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="profit" name="صافي الربح" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-teal-700" />
          <h4 className="text-sm font-bold text-slate-900">أداء الموردين والالتزام المالي ونسب الإلغاء ({suppliers.length})</h4>
        </div>
        {suppliers.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">لا توجد حجوزات مرتبطة بموردين بعد.</div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">المورد</th>
                  <th className="text-right font-semibold px-3 py-3">الحجوزات</th>
                  <th className="text-right font-semibold px-3 py-3">نسبة الإلغاء</th>
                  <th className="text-left font-semibold px-3 py-3">إجمالي التكلفة</th>
                  <th className="text-left font-semibold px-3 py-3">صافي الربح</th>
                  <th className="text-left font-semibold px-3 py-3">الهامش %</th>
                  <th className="text-left font-semibold px-4 py-3">مستحقات غير مسددة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s) => (
                  <tr key={s.supplierId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">{s.supplierName}</td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-700">
                      {s.confirmedCount} مؤكد / {s.bookingsCount} إجمالي
                    </td>
                    <td className={`px-3 py-3 font-mono text-xs font-semibold ${s.cancellationRatePercent > 20 ? 'text-red-700' : 'text-slate-600'}`} dir="ltr">
                      {s.cancellationRatePercent}%
                    </td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">{formatMoney(s.totalCostMinor, currency)}</td>
                    <td className="px-3 py-3 text-left font-mono font-semibold tabular-nums text-emerald-700" dir="ltr">{formatMoney(s.totalProfitMinor, currency)}</td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">{s.marginPercent}%</td>
                    <td className="px-4 py-3 text-left font-mono font-semibold tabular-nums text-amber-800" dir="ltr">{formatMoney(s.unpaidPayableMinor, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Globe2 className="w-4 h-4 text-teal-700" />
          <h4 className="text-sm font-bold text-slate-900">ملخص الوجهات السياحية ({destinations.length})</h4>
        </div>
        {destinations.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">لا توجد وجهات سياحية مسجلة بعد.</div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">الوجهة</th>
                  <th className="text-right font-semibold px-3 py-3">عدد الحجوزات</th>
                  <th className="text-left font-semibold px-3 py-3">المبيعات</th>
                  <th className="text-left font-semibold px-3 py-3">صافي الربح</th>
                  <th className="text-left font-semibold px-4 py-3">نسبة الهامش</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {destinations.map((d) => (
                  <tr key={d.destination} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">{d.destination}</td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-700">{d.bookingsCount} (ملغى: {d.cancelledCount})</td>
                    <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">{formatMoney(d.totalSellingMinor, currency)}</td>
                    <td className="px-3 py-3 text-left font-mono font-semibold tabular-nums text-emerald-700" dir="ltr">{formatMoney(d.totalProfitMinor, currency)}</td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">{d.marginPercent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
