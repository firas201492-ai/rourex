import React, { useMemo, useState } from 'react';
import { ArrowRight, Plane, Printer, Search } from 'lucide-react';
import type { DashboardResponse } from '../api/client';
import { formatMoney } from '../core/accounting';
import type { Booking, BookingServiceType, BookingStatus, Invoice, Party } from '../core/types';

interface RemotePortalViewProps {
  data: DashboardResponse;
  bookings: Booking[];
  invoices: Invoice[];
  parties: Party[];
  onOpenBookingDetail: (id: number) => void;
  onOpenInvoicePrint: (id: number) => void;
  onExitPortal: () => void;
}

const SERVICE_LABELS: Record<BookingServiceType, string> = {
  FLIGHT: 'طيران',
  HOTEL: 'فندق',
  PACKAGE: 'باقة',
  VISA: 'تأشيرة',
  TRANSFER: 'نقل',
};

const STATUS_LABELS: Record<BookingStatus, string> = {
  DRAFT: 'عرض سعر',
  CONFIRMED: 'مؤكد',
  COMPLETED: 'مكتمل',
  CANCELLED: 'ملغى',
};

export function RemotePortalView({
  data,
  bookings,
  invoices,
  parties,
  onOpenBookingDetail,
  onOpenInvoicePrint,
  onExitPortal,
}: RemotePortalViewProps) {
  const [search, setSearch] = useState('');
  const [portalTab, setPortalTab] = useState<'summary' | 'bookings' | 'invoices' | 'balances'>('summary');
  const currency = data.settings.currencyCode;

  const filteredBookings = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return bookings;
    return bookings.filter(
      (b) =>
        b.bookingNumber.toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q) ||
        b.destination.toLowerCase().includes(q) ||
        (b.customerName || '').toLowerCase().includes(q) ||
        (b.pnrReference || '').toLowerCase().includes(q)
    );
  }, [bookings, search]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (i) => i.invoiceNumber.toLowerCase().includes(q) || (i.partyName || '').toLowerCase().includes(q)
    );
  }, [invoices, search]);

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-teal-700">بوابة الحجوزات والتقارير عن بُعد (للقراءة)</div>
          <h2 className="text-lg font-bold text-slate-900 mt-0.5 truncate">{data.settings.companyName}</h2>
        </div>
        <button
          type="button"
          onClick={onExitPortal}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>وضع سطح المكتب</span>
        </button>
      </div>

      {/* Mobile-friendly segmented bar */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
        {(
          [
            ['summary', 'الملخص'],
            ['bookings', 'الحجوزات'],
            ['invoices', 'الفواتير'],
            ['balances', 'العملاء'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setPortalTab(key)}
            className={`py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              portalTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {portalTab === 'summary' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">السيولة (صندوق + بنك)</div>
              <div className="text-sm sm:text-base font-bold text-slate-900 font-mono tabular-nums whitespace-nowrap mt-1" dir="ltr">
                {formatMoney(data.kpis.cashBalanceMinor + data.kpis.bankBalanceMinor, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">صافي الربح</div>
              <div
                className={`text-sm sm:text-base font-bold font-mono tabular-nums whitespace-nowrap mt-1 ${
                  data.kpis.netProfitMinor >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
                dir="ltr"
              >
                {formatMoney(data.kpis.netProfitMinor, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">ذمم لنا (عملاء)</div>
              <div className="text-sm sm:text-base font-bold text-slate-900 font-mono tabular-nums whitespace-nowrap mt-1" dir="ltr">
                {formatMoney(data.kpis.receivablesMinor, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">ذمم علينا (موردون)</div>
              <div className="text-sm sm:text-base font-bold text-slate-900 font-mono tabular-nums whitespace-nowrap mt-1" dir="ltr">
                {formatMoney(data.kpis.payablesMinor, currency)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">الرحلات والحجوزات القادمة</span>
              <button
                type="button"
                onClick={() => setPortalTab('bookings')}
                className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
              >
                عرض الكل
              </button>
            </div>
            {data.upcomingBookings.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">لا توجد رحلات مجدولة حالياً.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.upcomingBookings.slice(0, 4).map((b) => {
                  const remaining = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
                  return (
                    <div key={b.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-slate-900">
                          <span>{b.bookingNumber}</span>
                          {b.pnrReference && <span className="text-slate-500">({b.pnrReference})</span>}
                        </div>
                        <div className="text-xs text-slate-600 truncate">
                          {b.customerName} · {b.destination}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">{b.travelDate}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-left">
                          <div className="font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap" dir="ltr">
                            {formatMoney(b.totalSellingMinor, currency)}
                          </div>
                          {remaining > 0 && (
                            <div className="text-[11px] text-amber-700 whitespace-nowrap">
                              متبقي{' '}
                              <span className="font-mono tabular-nums inline-block" dir="ltr">
                                {formatMoney(remaining, currency)}
                              </span>
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenBookingDetail(b.id)}
                          aria-label={`عرض قسيمة الحجز ${b.bookingNumber}`}
                          className="p-1.5 text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md cursor-pointer"
                        >
                          <Plane className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">أحدث الفواتير</span>
              <button
                type="button"
                onClick={() => setPortalTab('invoices')}
                className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
              >
                عرض الكل
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {invoices.slice(0, 4).map((inv) => (
                <div key={inv.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-slate-900 whitespace-nowrap">{inv.invoiceNumber}</div>
                    <div className="text-xs text-slate-500 truncate">{inv.partyName}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap" dir="ltr">
                      {formatMoney(inv.totalMinor, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenInvoicePrint(inv.id)}
                      aria-label={`طباعة ${inv.invoiceNumber}`}
                      className="p-1.5 text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {portalTab === 'bookings' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث برقم الحجز، PNR، الوجهة أو العميل..."
              aria-label="بحث في حجوزات البوابة"
              className="w-full pr-9 pl-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="space-y-2">
            {filteredBookings.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-500">
                لا توجد حجوزات مطابقة.
              </div>
            ) : (
              filteredBookings.map((b) => {
                const remaining = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
                return (
                  <div
                    key={b.id}
                    className="bg-white border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-sm font-bold text-slate-900 whitespace-nowrap">
                          {b.bookingNumber}
                        </span>
                        {b.pnrReference && (
                          <span className="font-mono text-xs text-slate-500 whitespace-nowrap">
                            {b.pnrReference}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-medium text-slate-800 truncate mt-0.5">{b.title}</div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        {SERVICE_LABELS[b.serviceType]} · {b.customerName} · {b.travelDate} · {STATUS_LABELS[b.status]}
                      </div>
                    </div>
                    <div className="text-left shrink-0 flex items-center gap-3">
                      <div>
                        <div className="font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap" dir="ltr">
                          {formatMoney(b.totalSellingMinor, currency)}
                        </div>
                        {remaining > 0 && b.status !== 'CANCELLED' && (
                          <div className="text-xs text-amber-700 whitespace-nowrap">
                            متبقي{' '}
                            <span className="font-mono tabular-nums inline-block" dir="ltr">
                              {formatMoney(remaining, currency)}
                            </span>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenBookingDetail(b.id)}
                        aria-label={`عرض قسيمة الحجز ${b.bookingNumber}`}
                        className="p-2 text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-lg cursor-pointer"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {portalTab === 'invoices' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث برقم الفاتورة أو العميل..."
              aria-label="بحث في فواتير البوابة"
              className="w-full pr-9 pl-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="space-y-2">
            {filteredInvoices.map((inv) => (
              <div
                key={inv.id}
                className="bg-white border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-bold text-slate-900">{inv.invoiceNumber}</div>
                  <div className="text-xs text-slate-600 truncate mt-0.5">
                    {inv.partyName} · {inv.invoiceDate}
                  </div>
                </div>
                <div className="text-left shrink-0 flex items-center gap-3">
                  <span className="font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap" dir="ltr">
                    {formatMoney(inv.totalMinor, currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenInvoicePrint(inv.id)}
                    aria-label={`عرض وطباعة الفاتورة ${inv.invoiceNumber}`}
                    className="p-2 text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-lg cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {portalTab === 'balances' && (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {parties.map((p) => (
            <div key={p.id} className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">{p.name}</div>
                <div className="text-xs text-slate-500 font-mono mt-0.5" dir="ltr">
                  {p.phoneE164 || 'بدون رقم جوال'}
                </div>
              </div>
              <div className="font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap" dir="ltr">
                {formatMoney(p.balanceMinor ?? 0, currency)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
