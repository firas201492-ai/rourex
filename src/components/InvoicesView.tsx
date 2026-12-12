import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Plus, Printer, Search, Trash2, X, XCircle } from 'lucide-react';
import { apiClient } from '../api/client';
import {
  CURRENCY_LABELS_AR,
  SUPPLIER_COST_CURRENCIES,
  SYSTEM_SELLING_CURRENCIES,
  buildZatcaQrPayload,
  calculateInvoiceTotals,
  convertForeignToBaseMinor,
  formatMoney,
  formatPlainDecimal,
  getExchangeRateDisplayConfig,
  isValidSellingCurrency,
  resolveInputRateFromMultiplier,
  resolveMultiplierFromInputRate,
  toMinorUnits,
} from '../core/accounting';
import { downloadCsvFile } from '../core/exportCsv';
import { PRINT_ACCENT_PALETTES, getPrintStructureStyles, resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import type { AppSettings, Invoice, InvoiceType, Party, PaymentMethod, SellingCurrency } from '../core/types';
import { formatUiDate } from '../core/uiPreferences';
import { PrintDocumentFooter, PrintDocumentHeader, PrintSheetStructureOverlay, PrintWatermark } from './PrintDocumentChrome';

interface InvoicesViewProps {
  invoices: Invoice[];
  parties: Party[];
  settings: AppSettings;
  showCreateModal: boolean;
  onOpenCreateModal: () => void;
  onCloseCreateModal: () => void;
  selectedInvoice: Invoice | null;
  onSelectInvoice: (inv: Invoice | null) => void;
  onRefresh: () => Promise<void>;
  canCreate?: boolean;
}

interface DraftItem {
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
}

const TYPE_LABELS: Record<InvoiceType, string> = {
  SALE: 'فاتورة مبيعات',
  PURCHASE: 'فاتورة مشتريات',
  SALE_RETURN: 'مرتجع مبيعات',
  PURCHASE_RETURN: 'مرتجع مشتريات',
};

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'نقدي (الصندوق)',
  BANK: 'تحويل بنكي',
  CREDIT: 'آجل (ذمم)',
};

export function InvoicesView({
  invoices,
  parties,
  settings,
  showCreateModal,
  onOpenCreateModal,
  onCloseCreateModal,
  selectedInvoice,
  onSelectInvoice,
  onRefresh,
  canCreate = true,
}: InvoicesViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | InvoiceType>('ALL');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [confirmCancelInvoiceId, setConfirmCancelInvoiceId] = useState<number | null>(null);
  const [cancellingInvoice, setCancellingInvoice] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmCancelInvoiceId(null);
    setCancelError(null);
    let active = true;
    if (!selectedInvoice) {
      setQrDataUrl(null);
      return;
    }
    const timestampIso = selectedInvoice.invoiceDate.includes('T')
      ? selectedInvoice.invoiceDate
      : `${selectedInvoice.invoiceDate.slice(0, 10)}T12:00:00Z`;
    const tlvPayload = buildZatcaQrPayload({
      sellerName: settings.companyName,
      taxNumber: settings.taxNumber || '000000000000000',
      timestampIso,
      totalMinor: selectedInvoice.totalMinor,
      taxMinor: selectedInvoice.taxMinor,
    });
    QRCode.toDataURL(tlvPayload, { width: 120, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [selectedInvoice, settings.companyName, settings.taxNumber]);

  const baseCurrency: SellingCurrency = isValidSellingCurrency(settings.currencyCode)
    ? settings.currencyCode
    : 'USD';

  const [invoiceType, setInvoiceType] = useState<InvoiceType>('SALE');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CREDIT');
  const [partyId, setPartyId] = useState<string>(() => (parties[0] ? String(parties[0].id) : ''));
  const [invoiceDate, setInvoiceDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState<string>('');
  const [currencyCode, setCurrencyCode] = useState<string>(baseCurrency);
  const [exchangeRateInput, setExchangeRateInput] = useState<string>('1');
  const [notes, setNotes] = useState('');
  const [queueWhatsApp, setQueueWhatsApp] = useState(true);
  const [items, setItems] = useState<DraftItem[]>([
    { description: '', quantity: '1', unitPrice: '', discount: '0', taxRate: String(settings.defaultTaxRate) },
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!partyId && parties.length > 0) {
      setPartyId(String(parties[0].id));
    }
  }, [parties, partyId]);

  useEffect(() => {
    if (showCreateModal) {
      setFormError(null);
      return;
    }
    setCurrencyCode(baseCurrency);
    setExchangeRateInput('1');
    setItems((prev) =>
      prev.map((it) =>
        it.description === '' && it.unitPrice === ''
          ? { ...it, taxRate: String(settings.defaultTaxRate) }
          : it
      )
    );
  }, [baseCurrency, settings.defaultTaxRate, showCreateModal]);

  const isSalesSide = invoiceType === 'SALE' || invoiceType === 'SALE_RETURN';
  const allowedCurrencies = isSalesSide ? SYSTEM_SELLING_CURRENCIES : SUPPLIER_COST_CURRENCIES;
  const invRateConfig = useMemo(
    () => getExchangeRateDisplayConfig(currencyCode, baseCurrency),
    [currencyCode, baseCurrency]
  );

  function handleInvoiceTypeChange(nextType: InvoiceType) {
    setInvoiceType(nextType);
    const nextIsSales = nextType === 'SALE' || nextType === 'SALE_RETURN';
    if (nextIsSales && !isValidSellingCurrency(currencyCode)) {
      setCurrencyCode(baseCurrency);
      setExchangeRateInput('1');
    }
  }

  function handleInvoiceCurrencyChange(nextCurr: string) {
    setCurrencyCode(nextCurr);
    const cfg = getExchangeRateDisplayConfig(nextCurr, baseCurrency);
    setExchangeRateInput(String(cfg.defaultInputRate));
  }

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (typeFilter !== 'ALL' && inv.invoiceType !== typeFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        (inv.partyName || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, search, typeFilter]);

  const liveTotals = useMemo(() => {
    try {
      const parsed = items.map((it) => ({
        description: it.description || 'بند',
        quantity: Number(it.quantity) || 0,
        unitPriceMinor: toMinorUnits(Number(it.unitPrice) || 0),
        discountMinor: toMinorUnits(Number(it.discount) || 0),
        taxRatePercent: Number(it.taxRate) || 0,
      }));
      if (parsed.some((p) => p.quantity <= 0)) return null;
      return calculateInvoiceTotals(parsed);
    } catch {
      return null;
    }
  }, [items]);

  const liveBaseTotalMinor = useMemo(() => {
    if (!liveTotals) return 0;
    if (currencyCode === baseCurrency) return liveTotals.totalMinor;
    try {
      const mult = resolveMultiplierFromInputRate(Number(exchangeRateInput) || 1, currencyCode, baseCurrency);
      return convertForeignToBaseMinor(liveTotals.totalMinor, mult);
    } catch {
      return 0;
    }
  }, [liveTotals, currencyCode, baseCurrency, exchangeRateInput]);

  async function handleInspectInvoice(id: number) {
    try {
      const res = await apiClient.getInvoiceById(id);
      onSelectInvoice(res.invoice);
    } catch {
      // handled silently if deleted
    }
  }

  function addItemRow() {
    setItems((prev) => [
      ...prev,
      { description: '', quantity: '1', unitPrice: '', discount: '0', taxRate: String(settings.defaultTaxRate) },
    ]);
  }

  function removeItemRow(idx: number) {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateItem(idx: number, field: keyof DraftItem, val: string) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: val } : it)));
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!partyId) {
      setFormError('يرجى اختيار العميل أو المورد');
      return;
    }

    setSaving(true);
    try {
      const parsedItems = items.map((it) => ({
        description: it.description.trim(),
        quantity: Number(it.quantity),
        unitPriceMinor: toMinorUnits(it.unitPrice || '0'),
        discountMinor: toMinorUnits(it.discount || '0'),
        taxRatePercent: Number(it.taxRate || '0'),
      }));

      const multiplier =
        currencyCode === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(Number(exchangeRateInput), currencyCode, baseCurrency);

      const res = await apiClient.createInvoice({
        invoiceType,
        paymentMethod,
        partyId: Number(partyId),
        invoiceDate,
        dueDate: paymentMethod === 'CREDIT' && dueDate ? dueDate : null,
        currencyCode,
        exchangeRate: multiplier,
        notes: notes.trim() || null,
        queueWhatsApp,
        items: parsedItems,
      });

      if (res.approvalRequired && res.approval) {
        setFormError(`الخصم يتجاوز حد الصلاحية — تم رفع طلب الموافقة الإدارية (${res.approval.requestNumber}) للمدير العام.`);
        await onRefresh();
        return;
      }

      await onRefresh();
      onCloseCreateModal();
      setNotes('');
      setDueDate('');
      setCurrencyCode(baseCurrency);
      setExchangeRateInput('1');
      setItems([
        { description: '', quantity: '1', unitPrice: '', discount: '0', taxRate: String(settings.defaultTaxRate) },
      ]);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ الفاتورة');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmCancelInvoice(invoiceId: number) {
    setCancellingInvoice(true);
    setCancelError(null);
    try {
      const res = await apiClient.cancelInvoice(invoiceId);
      setConfirmCancelInvoiceId(null);
      onSelectInvoice(res.invoice);
      await onRefresh();
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'تعذر إلغاء الفاتورة');
    } finally {
      setCancellingInvoice(false);
    }
  }

  function handleExportInvoicesCsv() {
    const headers = [
      'رقم الفاتورة',
      'النوع',
      'طريقة السداد',
      'الطرف',
      'التاريخ',
      'تاريخ الاستحقاق',
      'العملة',
      'الضريبة',
      'الإجمالي',
      'الحالة',
    ];
    const rows = filteredInvoices.map((inv) => [
      inv.invoiceNumber,
      TYPE_LABELS[inv.invoiceType] || inv.invoiceType,
      PAYMENT_LABELS[inv.paymentMethod] || inv.paymentMethod,
      inv.partyName || '',
      inv.invoiceDate,
      inv.dueDate || '',
      inv.currencyCode || baseCurrency,
      formatPlainDecimal(inv.taxMinor),
      formatPlainDecimal(inv.totalMinor),
      inv.status === 'CANCELLED' ? 'ملغاة' : 'صادرة',
    ]);
    downloadCsvFile(`invoices-${new Date().toISOString().slice(0, 10)}`, headers, rows);
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const chosenParty = parties.find((p) => String(p.id) === partyId);

  return (
    <div className="space-y-6">
      <div className={`space-y-6 ${selectedInvoice || showCreateModal ? 'no-print' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">الفواتير</h2>
          <p className="text-sm text-slate-500 mt-1">
            إصدار فواتير المبيعات والمشتريات مع قيد محاسبي آلي وإدراج اختياري في طابور واتساب
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportInvoicesCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4 text-teal-700" />
            <span>تصدير Excel</span>
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={onOpenCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>فاتورة جديدة</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(
            [
              ['ALL', 'الكل'],
              ['SALE', 'مبيعات'],
              ['PURCHASE', 'مشتريات'],
              ['SALE_RETURN', 'مرتجع بيع'],
              ['PURCHASE_RETURN', 'مرتجع شراء'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTypeFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                typeFilter === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الفاتورة أو اسم العميل..."
            aria-label="بحث في الفواتير"
            className="w-full pr-9 pl-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filteredInvoices.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد فواتير مطابقة لخيارات البحث الحالية.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-5 py-3">رقم الفاتورة</th>
                  <th className="text-right font-semibold px-4 py-3">النوع</th>
                  <th className="text-right font-semibold px-4 py-3">السداد</th>
                  <th className="text-right font-semibold px-4 py-3">الطرف</th>
                  <th className="text-right font-semibold px-4 py-3">التاريخ</th>
                  <th className="text-left font-semibold px-4 py-3">الضريبة</th>
                  <th className="text-left font-semibold px-5 py-3">الإجمالي</th>
                  <th className="text-left font-semibold px-5 py-3">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv) => (
                  <tr key={inv.id} className={`hover:bg-slate-50/80 transition-colors ${inv.status === 'CANCELLED' ? 'opacity-65' : ''}`}>
                    <td className="px-5 py-3 font-mono font-semibold text-slate-900 tabular-nums">
                      <div>{inv.invoiceNumber}</div>
                      {inv.status === 'CANCELLED' && (
                        <span className="inline-block text-[11px] font-sans font-semibold text-red-700">ملغاة</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{TYPE_LABELS[inv.invoiceType]}</td>
                    <td className="px-4 py-3 text-slate-600">{PAYMENT_LABELS[inv.paymentMethod]}</td>
                    <td className="px-4 py-3 text-slate-900 font-medium">{inv.partyName}</td>
                    <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                      <div>{formatUiDate(inv.invoiceDate)}</div>
                      {inv.dueDate && (
                        <div
                          className={`text-[11px] mt-0.5 ${
                            inv.status === 'ISSUED' &&
                            inv.invoiceType === 'SALE' &&
                            inv.paymentMethod === 'CREDIT' &&
                            inv.dueDate < todayIso
                              ? 'text-red-700 font-semibold'
                              : 'text-slate-400'
                          }`}
                        >
                          استحقاق: {formatUiDate(inv.dueDate)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-left font-mono text-slate-600 tabular-nums" dir="ltr">
                      {formatMoney(inv.taxMinor, settings.currencyCode)}
                    </td>
                    <td className="px-5 py-3 text-left font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                      {inv.currencyCode && inv.currencyCode !== settings.currencyCode && inv.foreignTotalMinor ? (
                        <div>
                          <div>{formatMoney(inv.foreignTotalMinor, inv.currencyCode)}</div>
                          <div className="text-[11px] font-normal text-slate-500">
                            ≈ {formatMoney(inv.totalMinor, settings.currencyCode)}
                          </div>
                        </div>
                      ) : (
                        formatMoney(inv.totalMinor, settings.currencyCode)
                      )}
                    </td>
                    <td className="px-5 py-3 text-left">
                      <button
                        type="button"
                        onClick={() => handleInspectInvoice(inv.id)}
                        className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        عرض / طباعة PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>

      {/* Create Invoice Modal */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إنشاء فاتورة جديدة"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl p-6 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-900">إصدار فاتورة جديدة</h3>
              <button
                type="button"
                onClick={onCloseCreateModal}
                aria-label="إغلاق نافذة الفاتورة"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="inv-type" className="block text-xs font-medium text-slate-700 mb-1">
                    نوع الفاتورة
                  </label>
                  <select
                    id="inv-type"
                    value={invoiceType}
                    onChange={(e) => handleInvoiceTypeChange(e.target.value as InvoiceType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="SALE">فاتورة مبيعات (دينار / دولار)</option>
                    <option value="PURCHASE">فاتورة مشتريات / موردين</option>
                    <option value="SALE_RETURN">مرتجع مبيعات (دينار / دولار)</option>
                    <option value="PURCHASE_RETURN">مرتجع مشتريات / موردين</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="inv-payment" className="block text-xs font-medium text-slate-700 mb-1">
                    طريقة السداد
                  </label>
                  <select
                    id="inv-payment"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="CREDIT">آجل (ذمم)</option>
                    <option value="CASH">نقدي (الصندوق)</option>
                    <option value="BANK">تحويل بنكي</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="inv-party" className="block text-xs font-medium text-slate-700 mb-1">
                    العميل / المورد
                  </label>
                  <select
                    id="inv-party"
                    value={partyId}
                    onChange={(e) => setPartyId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    required
                  >
                    <option value="">-- اختر --</option>
                    {parties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="inv-date" className="block text-xs font-medium text-slate-700 mb-1">
                    التاريخ
                  </label>
                  <input
                    id="inv-date"
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>

                {paymentMethod === 'CREDIT' && (
                  <div>
                    <label htmlFor="inv-due-date" className="block text-xs font-medium text-slate-700 mb-1">
                      تاريخ الاستحقاق (للآجل)
                    </label>
                    <input
                      id="inv-due-date"
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="inv-currency" className="block text-xs font-medium text-slate-700 mb-1">
                    {isSalesSide ? 'عملة البيع (دينار / دولار)' : 'عملة المورد'}
                  </label>
                  <select
                    id="inv-currency"
                    value={currencyCode}
                    onChange={(e) => handleInvoiceCurrencyChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {allowedCurrencies.map((code) => (
                      <option key={code} value={code}>
                        {CURRENCY_LABELS_AR[code] || code}
                      </option>
                    ))}
                  </select>
                </div>

                {currencyCode !== baseCurrency && (
                  <div>
                    <label
                      htmlFor="inv-exchange-rate"
                      className="block text-xs font-medium text-slate-700 mb-1 truncate"
                      title={invRateConfig.label}
                    >
                      {invRateConfig.label}
                    </label>
                    <input
                      id="inv-exchange-rate"
                      type="number"
                      step="any"
                      min="0.000001"
                      value={exchangeRateInput}
                      onChange={(e) => setExchangeRateInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      required
                    />
                  </div>
                )}
              </div>

              {/* Line items */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">بنود الفاتورة</span>
                  <button
                    type="button"
                    onClick={addItemRow}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    + إضافة بند آخر
                  </button>
                </div>

                <div className="space-y-2">
                  {items.map((it, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
                      <div className="col-span-12 sm:col-span-4">
                        <label className="block text-xs text-slate-500 mb-1">الوصف</label>
                        <input
                          type="text"
                          value={it.description}
                          onChange={(e) => updateItem(idx, 'description', e.target.value)}
                          placeholder="اسم الخدمة أو الصنف"
                          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
                          required
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-2">
                        <label className="block text-xs text-slate-500 mb-1">الكمية</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={it.quantity}
                          onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md font-mono"
                          required
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-2">
                        <label className="block text-xs text-slate-500 mb-1">سعر الوحدة</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.unitPrice}
                          onChange={(e) => updateItem(idx, 'unitPrice', e.target.value)}
                          placeholder="0.00"
                          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md font-mono"
                          required
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-1">
                        <label className="block text-xs text-slate-500 mb-1">الخصم</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.discount}
                          onChange={(e) => updateItem(idx, 'discount', e.target.value)}
                          className="w-full px-2 py-1.5 text-sm bg-white border border-slate-300 rounded-md font-mono"
                        />
                      </div>
                      <div className="col-span-8 sm:col-span-2">
                        <label className="block text-xs text-slate-500 mb-1">الضريبة %</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          max="100"
                          value={it.taxRate}
                          onChange={(e) => updateItem(idx, 'taxRate', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md font-mono"
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => removeItemRow(idx)}
                          disabled={items.length <= 1}
                          aria-label={`حذف البند ${idx + 1}`}
                          className="p-2 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div className="space-y-3">
                  <div>
                    <label htmlFor="inv-notes" className="block text-xs font-medium text-slate-700 mb-1">
                      ملاحظات الفاتورة (اختياري)
                    </label>
                    <input
                      id="inv-notes"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="شروط الدفع أو تفاصيل التسليم"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={queueWhatsApp}
                      onChange={(e) => setQueueWhatsApp(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>
                      إدراج إشعار الفاتورة في طابور واتساب
                      {chosenParty?.phoneE164 ? ` (${chosenParty.phoneE164})` : ' (يتطلب رقم جوال دولي للطرف)'}
                    </span>
                  </label>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-1.5 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>المجموع قبل الخصم ({currencyCode}):</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {liveTotals ? formatMoney(liveTotals.subtotalMinor, currencyCode) : '0.00'}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>الخصم:</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {liveTotals ? formatMoney(liveTotals.discountMinor, currencyCode) : '0.00'}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>ضريبة القيمة المضافة:</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {liveTotals ? formatMoney(liveTotals.taxMinor, currencyCode) : '0.00'}
                    </span>
                  </div>
                  <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                    <span>الإجمالي النهائي ({currencyCode}):</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {liveTotals ? formatMoney(liveTotals.totalMinor, currencyCode) : '0.00'}
                    </span>
                  </div>
                  {currencyCode !== baseCurrency && (
                    <div className="flex justify-between text-xs font-semibold text-teal-800 pt-1 border-t border-slate-200">
                      <span>المعادل في القيود المحاسبية ({baseCurrency}):</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        ≈ {formatMoney(liveBaseTotalMinor, baseCurrency)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {formError && (
                <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onCloseCreateModal}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving ? 'جاري الترحيل...' : 'حفظ وترحيل القيد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Invoice Modal */}
      {selectedInvoice && (() => {
        const printDesign = resolveEffectivePrintDesign(settings, 'invoice');
        const palette = PRINT_ACCENT_PALETTES[printDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
        const structure = getPrintStructureStyles(printDesign);
        const selectedParty = parties.find((p) => p.id === selectedInvoice.partyId);
        const netSubtotalMinor = selectedInvoice.subtotalMinor - selectedInvoice.discountMinor;
        const hasForeignCurrency =
          Boolean(selectedInvoice.currencyCode) &&
          selectedInvoice.currencyCode !== settings.currencyCode &&
          Boolean(selectedInvoice.foreignTotalMinor);
        const extraInvoiceMeta = selectedInvoice.dueDate
          ? [{ label: 'تاريخ الاستحقاق', value: formatUiDate(selectedInvoice.dueDate), ltr: true }]
          : [];
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`معاينة الفاتورة ${selectedInvoice.invoiceNumber}`}
            className="fixed inset-0 z-50 bg-slate-900/60 flex items-start justify-center p-4 overflow-y-auto"
          >
            <div
              data-sheet-paper-size={printDesign.paperSize}
              data-sheet-margin={printDesign.marginSize}
              data-sheet-font-scale={printDesign.fontScale}
              className={`erp-paper-sheet rounded-xl w-full max-w-2xl p-6 my-8 print-only-area relative ${structure.frameClass}`}
              style={structure.frameInlineStyle}
            >
              <PrintSheetStructureOverlay settings={settings} designOverride={printDesign} documentType="invoice" />
              <PrintWatermark
                settings={settings}
                designOverride={printDesign}
                documentType="invoice"
                cancelled={selectedInvoice.status === 'CANCELLED'}
              />

              <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-700">معاينة الفاتورة للطباعة أو التصدير PDF</span>
                  {selectedInvoice.status === 'CANCELLED' && (
                    <span className="px-2 py-0.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded">
                      فاتورة ملغاة
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canCreate && selectedInvoice.status === 'ISSUED' && (
                    confirmCancelInvoiceId === selectedInvoice.id ? (
                      <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1">
                        <button
                          type="button"
                          onClick={() => handleConfirmCancelInvoice(selectedInvoice.id)}
                          disabled={cancellingInvoice}
                          className="text-xs font-semibold text-white bg-red-700 hover:bg-red-800 px-2.5 py-1 rounded cursor-pointer"
                        >
                          {cancellingInvoice ? 'جاري الإلغاء...' : 'تأكيد الإلغاء'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelInvoiceId(null)}
                          className="text-xs font-medium text-slate-700 hover:text-slate-900 px-2 py-1 cursor-pointer"
                        >
                          تراجع
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCancelInvoiceId(selectedInvoice.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>إلغاء الفاتورة وعكس القيد</span>
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      triggerDocumentPrint({
                        title: `فاتورة ${selectedInvoice.invoiceNumber}`,
                        fileName: `invoice-${selectedInvoice.invoiceNumber}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>طباعة / حفظ PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectInvoice(null)}
                    aria-label="إغلاق المعاينة"
                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {cancelError && (
                <div role="alert" className="relative z-10 mt-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 no-print">
                  {cancelError}
                </div>
              )}

              <div className="relative z-10 mt-5 space-y-5">
                <PrintDocumentHeader
                  settings={settings}
                  designOverride={printDesign}
                  documentType="invoice"
                  documentTypeLabel={TYPE_LABELS[selectedInvoice.invoiceType]}
                  documentNumber={selectedInvoice.invoiceNumber}
                  documentDate={selectedInvoice.invoiceDate}
                  statusBadge={selectedInvoice.status === 'CANCELLED' ? 'ملغاة' : null}
                  extraMeta={extraInvoiceMeta}
                  qrDataUrl={qrDataUrl}
                  qrCaption="ZATCA QR"
                />

                <div
                  className={`${structure.infoCardClass} p-4 text-sm ${
                    printDesign.invoiceMetaLayout === 'stacked'
                      ? 'space-y-2.5'
                      : printDesign.invoiceMetaLayout === 'inline'
                        ? 'flex flex-wrap items-center justify-between gap-4'
                        : 'grid grid-cols-1 sm:grid-cols-2 gap-4'
                  }`}
                >
                  <div>
                    <div className="text-xs text-slate-500">العميل / المورد</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{selectedInvoice.partyName}</div>
                    {(selectedParty?.taxNumber || selectedParty?.phoneE164 || selectedInvoice.partyPhoneE164) && (
                      <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono" dir="ltr">
                        {selectedParty?.taxNumber && <span>VAT: {selectedParty.taxNumber}</span>}
                        {(selectedParty?.phoneE164 || selectedInvoice.partyPhoneE164) && (
                          <span>{selectedParty?.phoneE164 || selectedInvoice.partyPhoneE164}</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">طريقة السداد</div>
                    <div className="font-medium text-slate-800 mt-0.5">
                      {PAYMENT_LABELS[selectedInvoice.paymentMethod]}
                    </div>
                    {hasForeignCurrency && selectedInvoice.currencyCode && (
                      <div className="text-[11px] text-slate-500 mt-1 font-mono" dir="ltr">
                        {selectedInvoice.currencyCode} · Rate:{' '}
                        {resolveInputRateFromMultiplier(
                          selectedInvoice.exchangeRate ?? 1,
                          selectedInvoice.currencyCode,
                          settings.currencyCode
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <table className={`w-full text-sm ${structure.tableBorderClass}`}>
                  <thead
                    className="border-b border-slate-200 text-xs print-preserve-accent"
                    style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                  >
                    <tr>
                      <th className={`text-right ${structure.cellPaddingClass}`}>البند</th>
                      <th className={`text-center ${structure.cellPaddingClass}`}>الكمية</th>
                      <th className={`text-left ${structure.cellPaddingClass}`}>سعر الوحدة</th>
                      {printDesign.invoiceShowUnitTaxColumn && (
                        <th className={`text-left ${structure.cellPaddingClass}`}>الضريبة</th>
                      )}
                      <th className={`text-left ${structure.cellPaddingClass}`}>الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(selectedInvoice.items || []).map((line) => (
                      <tr key={line.id}>
                        <td className={`${structure.cellPaddingClass} text-slate-900`}>
                          <div>{line.description}</div>
                          {line.discountMinor > 0 && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              خصم البند:{' '}
                              <span className="font-mono" dir="ltr">
                                -{formatMoney(line.discountMinor, settings.currencyCode)}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className={`${structure.cellPaddingClass} text-center font-mono tabular-nums`}>{line.quantity}</td>
                        <td className={`${structure.cellPaddingClass} text-left font-mono tabular-nums whitespace-nowrap`} dir="ltr">
                          {formatMoney(line.unitPriceMinor, settings.currencyCode)}
                        </td>
                        {printDesign.invoiceShowUnitTaxColumn && (
                          <td className={`${structure.cellPaddingClass} text-left font-mono tabular-nums whitespace-nowrap`} dir="ltr">
                            {formatMoney(line.lineTaxMinor, settings.currencyCode)}
                          </td>
                        )}
                        <td className={`${structure.cellPaddingClass} text-left font-mono font-semibold tabular-nums whitespace-nowrap`} dir="ltr">
                          {formatMoney(line.lineTotalMinor, settings.currencyCode)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="flex justify-end">
                  <div className="w-72 space-y-1.5 text-sm">
                    {selectedInvoice.discountMinor > 0 ? (
                      <>
                        <div className="flex justify-between text-slate-600">
                          <span>المجموع قبل الخصم:</span>
                          <span className="font-mono tabular-nums" dir="ltr">
                            {formatMoney(selectedInvoice.subtotalMinor, settings.currencyCode)}
                          </span>
                        </div>
                        <div className="flex justify-between text-red-700">
                          <span>الخصم:</span>
                          <span className="font-mono tabular-nums" dir="ltr">
                            -{formatMoney(selectedInvoice.discountMinor, settings.currencyCode)}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-700 font-medium">
                          <span>الصافي الخاضع للضريبة:</span>
                          <span className="font-mono tabular-nums" dir="ltr">
                            {formatMoney(netSubtotalMinor, settings.currencyCode)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between text-slate-600">
                        <span>المجموع الفرعي:</span>
                        <span className="font-mono tabular-nums" dir="ltr">
                          {formatMoney(netSubtotalMinor, settings.currencyCode)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-600">
                      <span>الضريبة:</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {formatMoney(selectedInvoice.taxMinor, settings.currencyCode)}
                      </span>
                    </div>
                    <div
                      className="flex justify-between font-bold text-base pt-2 border-t-2 print-preserve-accent"
                      style={{ borderColor: palette.primaryHex, color: palette.badgeTextHex }}
                    >
                      <span>الإجمالي ({settings.currencyCode}):</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {formatMoney(selectedInvoice.totalMinor, settings.currencyCode)}
                      </span>
                    </div>
                    {hasForeignCurrency && selectedInvoice.currencyCode && selectedInvoice.foreignTotalMinor && (
                      <div className="flex justify-between font-bold text-slate-800 text-sm pt-1 border-t border-slate-200">
                        <span>المبلغ بعملة الفاتورة ({selectedInvoice.currencyCode}):</span>
                        <span className="font-mono tabular-nums" dir="ltr">
                          {formatMoney(selectedInvoice.foreignTotalMinor, selectedInvoice.currencyCode)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {selectedInvoice.notes && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed">
                    <strong className="text-slate-900">ملاحظات ومرجع الفاتورة: </strong>
                    <span className="whitespace-pre-line">{selectedInvoice.notes}</span>
                  </div>
                )}

                <PrintDocumentFooter settings={settings} designOverride={printDesign} documentType="invoice" />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
