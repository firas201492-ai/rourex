import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  Car,
  CheckCircle2,
  Copy,
  FileText,
  MessageSquare,
  Package,
  Plane,
  Plus,
  Printer,
  Stamp,
  X,
  XCircle,
} from 'lucide-react';
import { apiClient } from '../api/client';
import {
  CURRENCY_LABELS_AR,
  SYSTEM_SELLING_CURRENCIES,
  calculateBookingPricing,
  formatMoney,
  getExchangeRateDisplayConfig,
  isValidSellingCurrency,
  resolveMultiplierFromInputRate,
  summarizeBookingServiceItems,
} from '../core/accounting';
import { computeQuotationConversionMetrics } from '../core/analytics';
import { copyTextToClipboard } from '../core/loyalty';
import { getPrintStructureStyles, PRINT_ACCENT_PALETTES, resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import { formatUiDate } from '../core/uiPreferences';
import {
  BookingServiceCard,
  computeDraftCostBaseMinor,
  computeDraftSellingBaseMinor,
  createServiceDraft,
  draftToServiceItemInput,
  duplicateServiceDraft,
  serviceItemToDraft,
  type ServiceDraftRow,
} from './BookingServiceCard';
import {
  PrintDocumentFooter,
  PrintDocumentHeader,
  PrintSheetStructureOverlay,
  PrintWatermark,
} from './PrintDocumentChrome';
import type {
  AppSettings,
  BookingServiceType,
  Party,
  Quotation,
  QuotationStatus,
  SellingCurrency,
  User,
} from '../core/types';

interface QuotationsPanelProps {
  parties: Party[];
  users: User[];
  settings: AppSettings;
  canEdit?: boolean;
  hideCostAndProfit?: boolean;
  onConvertedBooking?: (bookingId: number) => Promise<void>;
  onRefresh: () => Promise<void>;
}

const QUOTE_STATUS_META: Record<QuotationStatus, { label: string; colorClass: string }> = {
  OPEN: { label: 'مفتوح للمراجعة', colorClass: 'text-amber-700' },
  APPROVED: { label: 'موافق عليه', colorClass: 'text-teal-700' },
  CONVERTED: { label: 'تم تحويله لحجز', colorClass: 'text-emerald-700' },
  REJECTED: { label: 'مرفوض', colorClass: 'text-red-700' },
  EXPIRED: { label: 'منتهي الصلاحية', colorClass: 'text-slate-500' },
};

export function QuotationsPanel({
  parties,
  users,
  settings,
  canEdit = true,
  hideCostAndProfit = false,
  onConvertedBooking,
  onRefresh,
}: QuotationsPanelProps) {
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [printingQuote, setPrintingQuote] = useState<Quotation | null>(null);

  const baseCurrency: SellingCurrency = isValidSellingCurrency(settings.currencyCode)
    ? settings.currencyCode
    : 'USD';

  const customers = useMemo(
    () => parties.filter((p) => p.partyType === 'CUSTOMER' || p.partyType === 'BOTH'),
    [parties]
  );
  const suppliers = useMemo(
    () => parties.filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH'),
    [parties]
  );
  const activeAgents = useMemo(() => users.filter((u) => u.isActive), [users]);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [agentUserId, setAgentUserId] = useState('');
  const [title, setTitle] = useState('');
  const [validUntil, setValidUntil] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });
  const [sellingCurrency, setSellingCurrency] = useState<SellingCurrency>(baseCurrency);
  const [sellingExchangeRateInput, setSellingExchangeRateInput] = useState('1');
  const [taxRate, setTaxRate] = useState(String(settings.defaultTaxRate ?? 15));
  const [notes, setNotes] = useState('');
  const [serviceDrafts, setServiceDrafts] = useState<ServiceDraftRow[]>(() => [
    createServiceDraft('PACKAGE', '', undefined, baseCurrency),
  ]);
  const [saving, setSaving] = useState(false);

  async function loadQuotations() {
    setLoading(true);
    try {
      const res = await apiClient.getQuotations();
      setQuotations(res.quotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل عروض الأسعار');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadQuotations();
  }, []);

  const conversionMetrics = useMemo(
    () => computeQuotationConversionMetrics(quotations, users),
    [quotations, users]
  );

  const matchedCustomer = useMemo(() => {
    const q = customerName.trim().toLowerCase();
    return q ? customers.find((c) => c.name.trim().toLowerCase() === q) || null : null;
  }, [customers, customerName]);

  const parsedRateInput = Number(sellingExchangeRateInput) || 1;
  const sellingRateCfg = useMemo(
    () => getExchangeRateDisplayConfig(sellingCurrency, baseCurrency),
    [sellingCurrency, baseCurrency]
  );

  const liveCostMinor = useMemo(
    () => serviceDrafts.reduce((s, d) => s + computeDraftCostBaseMinor(d, baseCurrency), 0),
    [serviceDrafts, baseCurrency]
  );
  const liveSellingMinor = useMemo(
    () => serviceDrafts.reduce((s, d) => s + computeDraftSellingBaseMinor(d, baseCurrency, sellingCurrency, parsedRateInput), 0),
    [serviceDrafts, baseCurrency, sellingCurrency, parsedRateInput]
  );
  const livePricing = useMemo(() => {
    try {
      return liveSellingMinor > 0
        ? calculateBookingPricing({ costMinor: liveCostMinor, sellingMinor: liveSellingMinor, taxRatePercent: Number(taxRate) || 0 })
        : null;
    } catch {
      return null;
    }
  }, [liveCostMinor, liveSellingMinor, taxRate]);

  function handleAddService(type: BookingServiceType) {
    setServiceDrafts((prev) => [
      ...prev,
      createServiceDraft(type, suppliers[0] ? String(suppliers[0].id) : '', undefined, baseCurrency),
    ]);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!customerName.trim()) {
      setError('اسم العميل مطلوب لإنشاء عرض السعر');
      return;
    }
    setSaving(true);
    try {
      const rateMult =
        sellingCurrency === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(parsedRateInput, sellingCurrency, baseCurrency);
      const items = serviceDrafts.map((d) =>
        draftToServiceItemInput(d, baseCurrency, sellingCurrency, parsedRateInput)
      );
      const summary = summarizeBookingServiceItems(items, title.trim() || null, {
        baseCurrency,
        sellingCurrency,
        sellingExchangeRate: rateMult,
      });

      const res = await apiClient.createQuotation({
        customerId: matchedCustomer?.id || null,
        customerName: customerName.trim(),
        customerPhoneE164: matchedCustomer?.phoneE164 || customerPhone.trim() || null,
        agentUserId: agentUserId ? Number(agentUserId) : null,
        title: summary.title,
        validUntil: validUntil || null,
        sellingCurrency,
        sellingExchangeRate: rateMult,
        taxRatePercent: Number(taxRate || '0'),
        serviceItems: summary.items,
        notes: notes.trim() || null,
      });

      setQuotations((prev) => [res.quotation, ...prev]);
      setShowCreateModal(false);
      setCustomerName('');
      setCustomerPhone('');
      setTitle('');
      setNotes('');
      setServiceDrafts([createServiceDraft('PACKAGE', suppliers[0] ? String(suppliers[0].id) : '', undefined, baseCurrency)]);
      setNotice(`تم إنشاء عرض السعر ${res.quotation.quoteNumber} دون أي قيد مالي لحين اعتماد العميل.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ عرض السعر');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(id: number, status: QuotationStatus) {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateQuotationStatus(id, status);
      setQuotations((prev) => prev.map((q) => (q.id === id ? res.quotation : q)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة عرض السعر');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConvert(quote: Quotation) {
    setBusyId(quote.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.convertQuotationToBooking(quote.id, true);
      setQuotations((prev) => prev.map((q) => (q.id === quote.id ? res.quotation : q)));
      setNotice(`تم تحويل عرض السعر ${quote.quoteNumber} إلى حجز مؤكد رقم ${res.booking.bookingNumber}.`);
      await onRefresh();
      if (onConvertedBooking) {
        await onConvertedBooking(res.booking.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحويل عرض السعر إلى حجز');
    } finally {
      setBusyId(null);
    }
  }

  function buildQuoteShareText(q: Quotation): string {
    const itemsLines = (q.serviceItems || [])
      .map((item, i) => `${i + 1}. ${item.title} (${item.destination}) — ${item.startDate}`)
      .join('\n');
    const totalLabel =
      q.grandTotalMinor > 0
        ? formatMoney(q.grandTotalMinor, baseCurrency)
        : 'بانتظار تحديد التسعير النهائي';
    return [
      `مرحباً ${q.customerName}،`,
      `عرض السعر رقم ${q.quoteNumber} من ${settings.companyName || 'وكالتنا'}:`,
      `البرنامج: ${q.title} (${q.destination})`,
      itemsLines,
      `الإجمالي شامل الضريبة: ${totalLabel}`,
      q.validUntil ? `صالح حتى: ${q.validUntil}` : '',
      q.notes ? `ملاحظات: ${q.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  function buildWhatsAppHref(phone: string | null | undefined, text: string): string | null {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length < 7) return null;
    return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  }

  async function handleCopyQuote(q: Quotation) {
    const ok = await copyTextToClipboard(buildQuoteShareText(q));
    setNotice(ok ? `تم نسخ نص عرض السعر ${q.quoteNumber} للمشاركة.` : 'تعذر نسخ النص إلى الحافظة.');
  }

  function handleOpenPriceFromRequest(q: Quotation) {
    setCustomerName(q.customerName || '');
    setCustomerPhone(q.customerPhoneE164 || '');
    setTitle(q.title || '');
    setNotes(q.notes || '');
    setSellingCurrency(isValidSellingCurrency(q.sellingCurrency) ? q.sellingCurrency : baseCurrency);
    setSellingExchangeRateInput('1');
    setTaxRate(String(q.taxRatePercent ?? settings.defaultTaxRate ?? 15));
    if (q.serviceItems && q.serviceItems.length > 0) {
      setServiceDrafts(
        q.serviceItems.map((si) => ({
          ...serviceItemToDraft(
            {
              ...si,
              startDate: si.startDate || q.travelDate,
              sellingCurrency: q.sellingCurrency,
            },
            baseCurrency
          ),
          sellingAmount: si.sellingMinor > 0 ? String(si.sellingMinor / 100) : '',
        }))
      );
    } else {
      const draft = createServiceDraft('PACKAGE', suppliers[0] ? String(suppliers[0].id) : '', q.travelDate, baseCurrency);
      draft.destination = q.destination;
      draft.title = q.title;
      setServiceDrafts([draft]);
    }
    setShowCreateModal(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">عروض الأسعار المبدئية (Quotations)</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            إعداد عروض الأسعار للعملاء دون ترحيل أي التزام محاسبي، مع إمكانية التحويل الفوري لحجز مؤكد بضغطة واحدة
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>عرض سعر جديد</span>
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

      {/* Quotation Conversion Analytics KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] text-slate-500">معدل تحويل العروض لحجوزات</div>
          <div className="text-xl font-bold font-mono tabular-nums text-teal-700 mt-1" dir="ltr">
            {conversionMetrics.conversionRatePercent}%
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {conversionMetrics.convertedCount} محوّل من أصل {conversionMetrics.totalQuotes} عرض
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] text-slate-500">عروض مفتوحة / معتمدة</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {conversionMetrics.openCount + conversionMetrics.approvedCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            مفتوح: {conversionMetrics.openCount} · موافق عليه: {conversionMetrics.approvedCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] text-slate-500">قيمة العروض قيد المتابعة</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
            {formatMoney(conversionMetrics.pipelineValueMinor, baseCurrency)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            مرفوض / منتهي: {conversionMetrics.rejectedOrExpiredCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] text-slate-500">قيمة المحولة لحجوزات مؤكدة</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
            {formatMoney(conversionMetrics.convertedValueMinor, baseCurrency)}
          </div>
          {conversionMetrics.byAgent.length > 0 && (
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
              أعلى تحويل: {conversionMetrics.byAgent[0].fullName} ({conversionMetrics.byAgent[0].conversionRatePercent}%)
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جاري تحميل عروض الأسعار...</div>
        ) : quotations.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            لا توجد عروض أسعار مسجلة بعد. اضغط «+ عرض سعر جديد» لتجهيز أول عرض سعر للعميل.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">الرقم</th>
                  <th className="text-right font-semibold px-4 py-3">العميل</th>
                  <th className="text-right font-semibold px-4 py-3">البرنامج والوجهة</th>
                  <th className="text-right font-semibold px-4 py-3">تاريخ السفر / الصلاحية</th>
                  <th className="text-left font-semibold px-4 py-3">الإجمالي المعروض</th>
                  <th className="text-right font-semibold px-4 py-3">الحالة</th>
                  <th className="text-left font-semibold px-4 py-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotations.map((q) => {
                  const meta = QUOTE_STATUS_META[q.status];
                  const isBusy = busyId === q.id;
                  const waHref = buildWhatsAppHref(q.customerPhoneE164, buildQuoteShareText(q));
                  const isUnpricedRequest = q.grandTotalMinor <= 0;
                  return (
                    <tr key={q.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div>{q.quoteNumber}</div>
                        {q.source === 'CUSTOMER_APP' && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            طلب من تطبيق العميل
                          </span>
                        )}
                        {q.convertedBookingNumber && (
                          <div className="text-[11px] font-normal text-emerald-700">← {q.convertedBookingNumber}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{q.customerName}</div>
                        {q.customerPhoneE164 && (
                          <div className="text-[11px] font-mono text-slate-500" dir="ltr">{q.customerPhoneE164}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <div className="font-medium text-slate-900 truncate">{q.title}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {q.destination} · {q.serviceItems.length} {q.serviceItems.length === 1 ? 'خدمة' : 'خدمات'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        <div>
                          سفر: <span className="font-mono" dir="ltr">{q.travelDate}</span>
                        </div>
                        {q.validUntil && (
                          <div className="text-slate-400">
                            صالح حتى: <span className="font-mono" dir="ltr">{q.validUntil}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap" dir="ltr">
                        {isUnpricedRequest ? (
                          <span className="text-xs font-sans font-semibold text-amber-700">بانتظار التسعير</span>
                        ) : (
                          formatMoney(q.grandTotalMinor, baseCurrency)
                        )}
                      </td>
                      <td className={`px-4 py-3 text-xs font-semibold whitespace-nowrap ${meta.colorClass}`}>
                        {meta.label}
                      </td>
                      <td className="px-4 py-3 text-left whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPrintingQuote(q)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            <span>عرض / PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyQuote(q)}
                            title="نسخ نص العرض"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            <span>نسخ</span>
                          </button>
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>واتساب</span>
                            </a>
                          )}
                          {canEdit && q.status !== 'CONVERTED' && (
                            <>
                              {isUnpricedRequest && q.status !== 'REJECTED' && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenPriceFromRequest(q)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>تسعير وإصدار عرض</span>
                                </button>
                              )}
                              {!isUnpricedRequest && (q.status === 'OPEN' || q.status === 'APPROVED') && (
                                <button
                                  type="button"
                                  onClick={() => handleConvert(q)}
                                  disabled={isBusy}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded cursor-pointer"
                                >
                                  <ArrowRightLeft className="w-3 h-3" />
                                  <span>{isBusy ? 'جاري التحويل...' : 'تحويل لحجز مؤكد'}</span>
                                </button>
                              )}
                              {q.status === 'OPEN' && (
                                <>
                                  {!isUnpricedRequest && (
                                    <button
                                      type="button"
                                      onClick={() => handleStatusChange(q.id, 'APPROVED')}
                                      disabled={isBusy}
                                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>موافقة</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleStatusChange(q.id, 'REJECTED')}
                                    disabled={isBusy}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    <span>رفض</span>
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Quotation Modal */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إنشاء عرض سعر جديد"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl p-6 my-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-teal-700" />
                <div>
                  <h3 className="text-lg font-bold text-slate-900">إعداد عرض سعر جديد للعميل</h3>
                  <p className="text-xs text-slate-500">لا يترتب عليه قيد محاسبي إلا عند موافقة العميل وتحويله لحجز مؤكد</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="إغلاق نافذة عرض السعر"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div>
                  <label htmlFor="qt-customer" className="block text-xs font-medium text-slate-700 mb-1">اسم العميل</label>
                  <input
                    id="qt-customer"
                    type="text"
                    list="qt-customers-list"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="اكتب اسم العميل..."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    required
                  />
                  <datalist id="qt-customers-list">
                    {customers.map((c) => (
                      <option key={c.id} value={c.name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label htmlFor="qt-phone" className="block text-xs font-medium text-slate-700 mb-1">رقم الواتساب</label>
                  <input
                    id="qt-phone"
                    type="tel"
                    dir="ltr"
                    value={matchedCustomer?.phoneE164 || customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+9647701234567"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono text-left"
                  />
                </div>
                <div>
                  <label htmlFor="qt-valid" className="block text-xs font-medium text-slate-700 mb-1">صالح حتى تاريخ</label>
                  <input
                    id="qt-valid"
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="qt-currency" className="block text-xs font-medium text-slate-700 mb-1">عملة العرض</label>
                  <select
                    id="qt-currency"
                    value={sellingCurrency}
                    onChange={(e) => {
                      const nextCurr = e.target.value as SellingCurrency;
                      setSellingCurrency(nextCurr);
                      setSellingExchangeRateInput(String(getExchangeRateDisplayConfig(nextCurr, baseCurrency).defaultInputRate));
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {SYSTEM_SELLING_CURRENCIES.map((c) => (
                      <option key={c} value={c}>{CURRENCY_LABELS_AR[c] || c}</option>
                    ))}
                  </select>
                </div>
                {sellingCurrency !== baseCurrency && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{sellingRateCfg.label}</label>
                    <input
                      type="number"
                      step="any"
                      min="0.000001"
                      value={sellingExchangeRateInput}
                      onChange={(e) => setSellingExchangeRateInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
                      required
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">الموظف المسؤول</label>
                  <select
                    value={agentUserId}
                    onChange={(e) => setAgentUserId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">-- مباشر --</option>
                    {activeAgents.map((u) => (
                      <option key={u.id} value={u.id}>{u.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">عنوان إجمالي للعرض (اختياري)</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: عرض رحلة إسطنبول العائلية"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">نسبة الضريبة %</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="space-y-3">
                {serviceDrafts.map((draft, idx) => (
                  <BookingServiceCard
                    key={draft.uid}
                    index={idx}
                    draft={draft}
                    suppliers={suppliers}
                    baseCurrencyCode={baseCurrency}
                    sellingCurrency={sellingCurrency}
                    sellingExchangeRateInput={parsedRateInput}
                    canRemove={serviceDrafts.length > 1}
                    hideCostAndProfit={hideCostAndProfit}
                    onChange={(uid, updater) =>
                      setServiceDrafts((prev) => prev.map((r) => (r.uid === uid ? updater(r) : r)))
                    }
                    onDuplicate={(uid) =>
                      setServiceDrafts((prev) => {
                        const i = prev.findIndex((r) => r.uid === uid);
                        if (i === -1) return prev;
                        const next = [...prev];
                        next.splice(i + 1, 0, duplicateServiceDraft(prev[i]));
                        return next;
                      })
                    }
                    onRemove={(uid) =>
                      setServiceDrafts((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.uid !== uid)))
                    }
                    onApplyParsedPassengers={() => {}}
                  />
                ))}

                <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-dashed border-slate-300 rounded-lg p-3">
                  <span className="text-xs font-semibold text-slate-700">إضافة خدمة للعرض:</span>
                  {(
                    [
                      ['FLIGHT', 'طيران', Plane],
                      ['HOTEL', 'فندق', Building2],
                      ['TRANSFER', 'نقل', Car],
                      ['VISA', 'تأشيرة', Stamp],
                      ['PACKAGE', 'باقة', Package],
                    ] as const
                  ).map(([t, label, Icon]) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => handleAddService(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-slate-300 rounded-md hover:border-teal-700 cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-teal-700" />
                      <span>+ {label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات العرض وشروط الإلغاء</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="الأسعار خاضعة للتوفر وقت التأكيد..."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="text-left space-y-1">
                  <div className="text-xs text-slate-500">الإجمالي المعروض شامل الضريبة</div>
                  <div className="text-xl font-bold font-mono text-slate-900 tabular-nums" dir="ltr">
                    {livePricing ? formatMoney(livePricing.totalSellingMinor, baseCurrency) : formatMoney(0, baseCurrency)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : 'حفظ عرض السعر'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Quotation Sheet Modal */}
      {printingQuote && (() => {
        const printDesign = resolveEffectivePrintDesign(settings, 'booking_voucher');
        const palette = PRINT_ACCENT_PALETTES[printDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
        const structure = getPrintStructureStyles(printDesign);
        const waHref = buildWhatsAppHref(printingQuote.customerPhoneE164, buildQuoteShareText(printingQuote));

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`طباعة عرض السعر ${printingQuote.quoteNumber}`}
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
                cancelled={printingQuote.status === 'REJECTED' || printingQuote.status === 'EXPIRED'}
              />

              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 no-print">
                <div className="flex items-center gap-2">
                  <FileText className="w-5 h-5 text-teal-700" />
                  <h3 className="text-base font-bold text-slate-900">
                    معاينة وطباعة عرض السعر ({printingQuote.quoteNumber})
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyQuote(printingQuote)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ عرض السعر</span>
                  </button>
                  {waHref && (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>إرسال عبر واتساب</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      triggerDocumentPrint({
                        title: `عرض سعر ${printingQuote.quoteNumber}`,
                        fileName: `quotation-${printingQuote.quoteNumber}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintingQuote(null)}
                    aria-label="إغلاق معاينة عرض السعر"
                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="relative z-10 space-y-5">
                <PrintDocumentHeader
                  settings={settings}
                  designOverride={printDesign}
                  documentType="booking_voucher"
                  documentTypeLabel="عرض سعر سياحي"
                  documentNumber={printingQuote.quoteNumber}
                  documentDate={printingQuote.createdAt.slice(0, 10)}
                  subtitle="Official Travel Quotation"
                  statusBadge={QUOTE_STATUS_META[printingQuote.status].label}
                  extraMeta={
                    printingQuote.validUntil
                      ? [{ label: 'صالح حتى', value: formatUiDate(printingQuote.validUntil), ltr: true }]
                      : []
                  }
                />

                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 text-sm ${structure.infoCardClass}`}>
                  <div className="space-y-1">
                    <div>
                      <span className="text-slate-500">مقدّم إلى: </span>
                      <strong className="text-slate-900">{printingQuote.customerName}</strong>
                    </div>
                    {printingQuote.customerPhoneE164 && (
                      <div>
                        <span className="text-slate-500">رقم التواصل: </span>
                        <span className="font-mono text-slate-800" dir="ltr">{printingQuote.customerPhoneE164}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-slate-500">عنوان العرض: </span>
                      <span className="font-semibold text-slate-900">{printingQuote.title}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div>
                      <span className="text-slate-500">الوجهة: </span>
                      <strong className="text-slate-900">{printingQuote.destination}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">تاريخ السفر المقترح: </span>
                      <span className="font-mono font-semibold text-slate-900" dir="ltr">
                        {formatUiDate(printingQuote.travelDate)}
                      </span>
                      {printingQuote.returnDate && (
                        <span>
                          {' '}←{' '}
                          <span className="font-mono font-semibold text-slate-900" dir="ltr">
                            {formatUiDate(printingQuote.returnDate)}
                          </span>
                        </span>
                      )}
                    </div>
                    {printingQuote.validUntil && (
                      <div>
                        <span className="text-slate-500">صلاحية العرض حتى: </span>
                        <span className="font-mono font-semibold text-amber-800" dir="ltr">
                          {formatUiDate(printingQuote.validUntil)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className={`overflow-x-auto rounded-lg ${structure.tableBorderClass}`}>
                  <table className="w-full text-xs">
                    <thead
                      className="border-b border-slate-200 print-preserve-accent"
                      style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                    >
                      <tr>
                        <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>#</th>
                        <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>تفاصيل الخدمة</th>
                        <th className={`text-right font-semibold ${structure.cellPaddingClass}`}>الوجهة والتاريخ</th>
                        <th className={`text-left font-semibold ${structure.cellPaddingClass}`}>القيمة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {printingQuote.serviceItems.map((item, idx) => (
                        <tr key={idx}>
                          <td className={`${structure.cellPaddingClass} font-mono text-slate-500`}>{idx + 1}</td>
                          <td className={`${structure.cellPaddingClass}`}>
                            <div className="font-bold text-slate-900">{item.title}</div>
                            {item.providerName && (
                              <div className="text-[11px] text-slate-500">{item.providerName}</div>
                            )}
                          </td>
                          <td className={`${structure.cellPaddingClass} text-slate-700`}>
                            <div>{item.destination}</div>
                            <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                              {formatUiDate(item.startDate)}
                              {item.endDate ? ` → ${formatUiDate(item.endDate)}` : ''}
                            </div>
                          </td>
                          <td className={`${structure.cellPaddingClass} text-left font-mono font-bold text-slate-900`} dir="ltr">
                            {formatMoney(item.sellingMinor, baseCurrency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <div className="w-full sm:w-72 bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>المجموع قبل الضريبة:</span>
                      <span className="font-mono font-semibold" dir="ltr">
                        {formatMoney(printingQuote.totalSellingMinor, baseCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>ضريبة القيمة المضافة ({printingQuote.taxRatePercent}%):</span>
                      <span className="font-mono font-semibold" dir="ltr">
                        {formatMoney(printingQuote.taxMinor, baseCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-2 border-t border-slate-200">
                      <span>الإجمالي النهائي للعرض:</span>
                      <span className="font-mono" dir="ltr">
                        {formatMoney(printingQuote.grandTotalMinor, baseCurrency)}
                      </span>
                    </div>
                  </div>
                </div>

                {printingQuote.notes && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700">
                    <strong className="text-slate-900">الشروط والملاحظات: </strong>
                    {printingQuote.notes}
                  </div>
                )}

                <PrintDocumentFooter settings={settings} designOverride={printDesign} documentType="booking_voucher" />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
