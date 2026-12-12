import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeftRight, Download, Edit3, FileText, Plus, Printer, Search, UserPlus, X } from 'lucide-react';
import { apiClient } from '../api/client';
import {
  CURRENCY_LABELS_AR,
  SUPPLIER_COST_CURRENCIES,
  SYSTEM_SELLING_CURRENCIES,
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
import { OperatingExpensesPanel } from './OperatingExpensesPanel';
import { PrintDocumentFooter, PrintDocumentHeader, PrintSheetStructureOverlay, PrintWatermark } from './PrintDocumentChrome';
import type { Account, AppSettings, Party, PartyType, TreasuryTransfer, Voucher, VoucherType } from '../core/types';

interface VouchersViewProps {
  vouchers: Voucher[];
  parties: Party[];
  accounts: Account[];
  settings: AppSettings;
  onRefresh: () => Promise<void>;
  onOpenPartyStatement?: (partyId: number) => void;
  canManageAccounting?: boolean;
}

export function VouchersView({
  vouchers,
  parties,
  accounts,
  settings,
  onRefresh,
  onOpenPartyStatement,
  canManageAccounting = true,
}: VouchersViewProps) {
  const [subTab, setSubTab] = useState<'vouchers' | 'transfers' | 'parties' | 'expenses'>('vouchers');
  const [selectedVoucherForPrint, setSelectedVoucherForPrint] = useState<Voucher | null>(null);
  const [voucherQrUrl, setVoucherQrUrl] = useState<string | null>(null);
  const baseCurrency = isValidSellingCurrency(settings.currencyCode) ? settings.currencyCode : 'USD';
  const printDesign = resolveEffectivePrintDesign(settings, 'receipt_voucher');

  useEffect(() => {
    let active = true;
    if (!selectedVoucherForPrint || !printDesign.showQrCode) {
      setVoucherQrUrl(null);
      return;
    }
    const payload = `${selectedVoucherForPrint.voucherNumber} | ${selectedVoucherForPrint.voucherType} | ${selectedVoucherForPrint.voucherDate} | ${selectedVoucherForPrint.amountMinor}`;
    QRCode.toDataURL(payload, { width: 88, margin: 1 })
      .then((url) => {
        if (active) setVoucherQrUrl(url);
      })
      .catch(() => {
        if (active) setVoucherQrUrl(null);
      });
    return () => {
      active = false;
    };
  }, [selectedVoucherForPrint, printDesign.showQrCode]);

  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'ASSET' && a.code.startsWith('110'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  // Voucher form state (Multi-Currency + FX Gain/Loss + Dynamic 110* Cash/Bank)
  const [voucherType, setVoucherType] = useState<VoucherType>('RECEIPT');
  const [paymentAccountCode, setPaymentAccountCode] = useState<string>(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [partyId, setPartyId] = useState<string>(parties[0] ? String(parties[0].id) : '');
  const [voucherDate, setVoucherDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [voucherCurrency, setVoucherCurrency] = useState<string>(baseCurrency);
  const [exchangeRateInput, setExchangeRateInput] = useState<string>('1');
  const [amount, setAmount] = useState('');
  const [bookedEquivalent, setBookedEquivalent] = useState('');
  const [gatewayFeeAmount, setGatewayFeeAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [queueWhatsApp, setQueueWhatsApp] = useState(true);
  const [vError, setVError] = useState<string | null>(null);
  const [vSaving, setVSaving] = useState(false);

  // Party create / edit / search / filter state
  const [pType, setPType] = useState<PartyType>('CUSTOMER');
  const [pName, setPName] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pWhatsappOptIn, setPWhatsappOptIn] = useState(true);
  const [pTaxNumber, setPTaxNumber] = useState('');
  const [pCreditLimit, setPCreditLimit] = useState('');
  const [pPaymentTermsDays, setPPaymentTermsDays] = useState('0');
  const [pNotes, setPNotes] = useState('');
  const [editingParty, setEditingParty] = useState<Party | null>(null);
  const [partySearch, setPartySearch] = useState('');
  const [partyTypeFilter, setPartyTypeFilter] = useState<'ALL' | PartyType>('ALL');
  const [pError, setPError] = useState<string | null>(null);
  const [pSaving, setPSaving] = useState(false);

  // Treasury transfers state
  const [transfers, setTransfers] = useState<TreasuryTransfer[]>([]);
  const [loadingTransfers, setLoadingTransfers] = useState(false);
  const [trDate, setTrDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trFromAccount, setTrFromAccount] = useState(
    () => cashBankAccounts.find((a) => a.code === '1101')?.code || cashBankAccounts[0]?.code || '1101'
  );
  const [trToAccount, setTrToAccount] = useState(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[1]?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [trAmount, setTrAmount] = useState('');
  const [trFee, setTrFee] = useState('0');
  const [trNotes, setTrNotes] = useState('');
  const [trError, setTrError] = useState<string | null>(null);
  const [trNotice, setTrNotice] = useState<string | null>(null);
  const [trSaving, setTrSaving] = useState(false);

  useEffect(() => {
    if (!partyId && parties.length > 0) {
      setPartyId(String(parties[0].id));
    }
  }, [parties, partyId]);

  useEffect(() => {
    if (!canManageAccounting) return;
    setLoadingTransfers(true);
    apiClient
      .getTreasuryTransfers()
      .then((res) => setTransfers(res.transfers))
      .catch(() => {
        // ignore if forbidden
      })
      .finally(() => setLoadingTransfers(false));
  }, [canManageAccounting]);

  const allowedVoucherCurrencies =
    voucherType === 'RECEIPT' ? SYSTEM_SELLING_CURRENCIES : SUPPLIER_COST_CURRENCIES;
  const voucherRateCfg = useMemo(
    () => getExchangeRateDisplayConfig(voucherCurrency, baseCurrency),
    [voucherCurrency, baseCurrency]
  );

  const filteredParties = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    return parties.filter((p) => {
      if (partyTypeFilter !== 'ALL' && p.partyType !== partyTypeFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.phoneE164 || '').toLowerCase().includes(q) ||
        (p.taxNumber || '').toLowerCase().includes(q)
      );
    });
  }, [parties, partySearch, partyTypeFilter]);

  let previewBaseMinor = 0;
  let previewFxDiffMinor = 0;
  try {
    const entered = amount ? toMinorUnits(amount) : 0;
    if (entered > 0) {
      const mult =
        voucherCurrency === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(Number(exchangeRateInput) || 1, voucherCurrency, baseCurrency);
      previewBaseMinor =
        voucherCurrency === baseCurrency ? entered : convertForeignToBaseMinor(entered, mult);
      const bookedVal =
        bookedEquivalent.trim() && Number(bookedEquivalent) > 0
          ? toMinorUnits(bookedEquivalent)
          : previewBaseMinor;
      previewFxDiffMinor =
        voucherType === 'RECEIPT' ? previewBaseMinor - bookedVal : bookedVal - previewBaseMinor;
    }
  } catch {
    previewBaseMinor = 0;
    previewFxDiffMinor = 0;
  }

  const isGatewayFeeEligible =
    voucherType === 'RECEIPT' && (paymentAccountCode === '1102' || paymentAccountCode === '1104');

  let previewGatewayFeeMinor = 0;
  try {
    if (isGatewayFeeEligible && gatewayFeeAmount.trim() && Number(gatewayFeeAmount) > 0) {
      previewGatewayFeeMinor = toMinorUnits(gatewayFeeAmount);
    }
  } catch {
    previewGatewayFeeMinor = 0;
  }
  const previewNetBankDepositMinor = Math.max(0, previewBaseMinor - previewGatewayFeeMinor);

  function handleVoucherTypeChange(nextType: VoucherType) {
    setVoucherType(nextType);
    if (nextType === 'PAYMENT') {
      setGatewayFeeAmount('');
    }
    if (nextType === 'RECEIPT' && !isValidSellingCurrency(voucherCurrency)) {
      setVoucherCurrency(baseCurrency);
      setExchangeRateInput('1');
    }
  }

  function handleVoucherCurrencyChange(nextCurr: string) {
    setVoucherCurrency(nextCurr);
    const cfg = getExchangeRateDisplayConfig(nextCurr, baseCurrency);
    setExchangeRateInput(String(cfg.defaultInputRate));
  }

  async function handleCreateVoucher(e: React.FormEvent) {
    e.preventDefault();
    setVError(null);
    if (!partyId) {
      setVError('يرجى اختيار العميل أو المورد');
      return;
    }
    setVSaving(true);
    try {
      const foreignAmountMinor = toMinorUnits(amount);
      if (foreignAmountMinor <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر');
      const multiplier =
        voucherCurrency === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(Number(exchangeRateInput), voucherCurrency, baseCurrency);
      const amountMinor =
        voucherCurrency === baseCurrency
          ? foreignAmountMinor
          : convertForeignToBaseMinor(foreignAmountMinor, multiplier);
      const bookedEquivalentMinor =
        bookedEquivalent.trim() && Number(bookedEquivalent) > 0
          ? toMinorUnits(bookedEquivalent)
          : undefined;
      const gatewayFeeMinor =
        isGatewayFeeEligible && gatewayFeeAmount.trim() && Number(gatewayFeeAmount) > 0
          ? toMinorUnits(gatewayFeeAmount)
          : undefined;
      if (gatewayFeeMinor !== undefined && gatewayFeeMinor >= amountMinor) {
        throw new Error('عمولة بوابة الدفع يجب أن تكون أقل من إجمالي مبلغ السند');
      }

      await apiClient.createVoucher({
        voucherType,
        paymentAccountCode,
        partyId: Number(partyId),
        voucherDate,
        currencyCode: voucherCurrency,
        exchangeRate: multiplier,
        foreignAmountMinor,
        amountMinor,
        bookedEquivalentMinor,
        gatewayFeeMinor,
        notes: notes.trim() || null,
        queueWhatsApp,
      });
      setAmount('');
      setBookedEquivalent('');
      setGatewayFeeAmount('');
      setNotes('');
      await onRefresh();
    } catch (err) {
      setVError(err instanceof Error ? err.message : 'تعذر حفظ السند');
    } finally {
      setVSaving(false);
    }
  }

  function handleExportVouchersCsv() {
    const headers = [
      'رقم السند',
      'النوع',
      'الحساب',
      'الطرف',
      'التاريخ',
      'عملة السند',
      'المبلغ بعملة السند',
      `المبلغ الأساسي (${baseCurrency})`,
      'فرق العملة',
      `عمولة بوابة الدفع (${baseCurrency})`,
      'الحجز المرتبط',
      'ملاحظات',
    ];
    const rows = vouchers.map((v) => [
      v.voucherNumber,
      v.voucherType === 'RECEIPT' ? 'سند قبض' : 'سند صرف',
      v.paymentAccountCode,
      v.partyName || '',
      v.voucherDate,
      v.currencyCode || baseCurrency,
      formatPlainDecimal(v.foreignAmountMinor ?? v.amountMinor),
      formatPlainDecimal(v.amountMinor),
      formatPlainDecimal(v.fxDiffMinor ?? 0),
      formatPlainDecimal(v.gatewayFeeMinor ?? 0),
      v.bookingNumber || '',
      v.notes || '',
    ]);
    downloadCsvFile(`vouchers-${new Date().toISOString().slice(0, 10)}`, headers, rows);
  }

  function startEditParty(party: Party) {
    setEditingParty(party);
    setPType(party.partyType);
    setPName(party.name);
    setPPhone(party.phoneE164 || '');
    setPWhatsappOptIn(party.whatsappOptIn);
    setPTaxNumber(party.taxNumber || '');
    setPCreditLimit(party.creditLimitMinor && party.creditLimitMinor > 0 ? formatPlainDecimal(party.creditLimitMinor) : '');
    setPPaymentTermsDays(String(party.paymentTermsDays ?? 0));
    setPNotes(party.notes || '');
    setPError(null);
  }

  function cancelEditParty() {
    setEditingParty(null);
    setPType('CUSTOMER');
    setPName('');
    setPPhone('');
    setPWhatsappOptIn(true);
    setPTaxNumber('');
    setPCreditLimit('');
    setPPaymentTermsDays('0');
    setPNotes('');
    setPError(null);
  }

  async function handleSaveParty(e: React.FormEvent) {
    e.preventDefault();
    setPError(null);
    setPSaving(true);
    try {
      const creditLimitMinor = pCreditLimit.trim() ? toMinorUnits(pCreditLimit) : 0;
      const paymentTermsDays = Math.max(0, Math.round(Number(pPaymentTermsDays || 0)));
      if (editingParty) {
        await apiClient.updateParty(editingParty.id, {
          partyType: pType,
          name: pName.trim(),
          phoneE164: pPhone.trim() || null,
          whatsappOptIn: pWhatsappOptIn,
          taxNumber: pTaxNumber.trim() || null,
          creditLimitMinor,
          paymentTermsDays,
          notes: pNotes.trim() || null,
        });
        cancelEditParty();
      } else {
        await apiClient.createParty({
          partyType: pType,
          name: pName.trim(),
          phoneE164: pPhone.trim() || null,
          whatsappOptIn: pWhatsappOptIn,
          taxNumber: pTaxNumber.trim() || null,
          creditLimitMinor,
          paymentTermsDays,
          notes: pNotes.trim() || null,
        });
        setPName('');
        setPPhone('');
        setPTaxNumber('');
        setPCreditLimit('');
        setPPaymentTermsDays('0');
        setPNotes('');
      }
      await onRefresh();
    } catch (err) {
      setPError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الطرف');
    } finally {
      setPSaving(false);
    }
  }

  async function handleCreateTransfer(e: React.FormEvent) {
    e.preventDefault();
    setTrError(null);
    setTrNotice(null);
    if (trFromAccount === trToAccount) {
      setTrError('يجب اختيار حساب محوَّل إليه مختلف عن حساب المصدر');
      return;
    }
    setTrSaving(true);
    try {
      const amountMinor = toMinorUnits(trAmount);
      if (amountMinor <= 0) throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر');
      const feeMinor = trFee.trim() ? toMinorUnits(trFee) : 0;
      const res = await apiClient.createTreasuryTransfer({
        transferDate: trDate,
        fromAccountCode: trFromAccount,
        toAccountCode: trToAccount,
        amountMinor,
        feeMinor,
        notes: trNotes.trim() || null,
      });
      setTransfers((prev) => [res.transfer, ...prev]);
      setTrAmount('');
      setTrFee('0');
      setTrNotes('');
      setTrNotice(`تم ترحيل التحويل الداخلي ${res.transfer.transferNumber} وتحديث أرصدة الخزينة والبنك.`);
      await onRefresh();
    } catch (err) {
      setTrError(err instanceof Error ? err.message : 'تعذر ترحيل التحويل الداخلي');
    } finally {
      setTrSaving(false);
    }
  }

  async function togglePartyWhatsApp(party: Party) {
    try {
      await apiClient.updatePartyWhatsApp(party.id, {
        phoneE164: party.phoneE164,
        whatsappOptIn: !party.whatsappOptIn,
      });
      await onRefresh();
    } catch (err) {
      setPError(err instanceof Error ? err.message : 'تعذر تحديث حالة واتساب');
    }
  }

  return (
    <div className="space-y-6">
      <div className={`space-y-6 ${selectedVoucherForPrint ? 'no-print' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">السندات والعملاء والموردون</h2>
          <p className="text-sm text-slate-500 mt-1">
            تسجيل سندات القبض والصرف متعددة العملات وإدارة بيانات العملاء والموردين وأرقام الواتساب
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('vouchers')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'vouchers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سندات القبض والصرف
          </button>
          {canManageAccounting && (
            <button
              type="button"
              onClick={() => setSubTab('transfers')}
              className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                subTab === 'transfers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              التحويلات الداخلية
            </button>
          )}
          {canManageAccounting && (
            <button
              type="button"
              onClick={() => setSubTab('expenses')}
              className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                subTab === 'expenses' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              المصروفات التشغيلية
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('parties')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'parties' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            العملاء والموردون ({parties.length})
          </button>
        </div>
      </div>

      {subTab === 'expenses' && canManageAccounting ? (
        <OperatingExpensesPanel accounts={accounts} settings={settings} onRefresh={onRefresh} />
      ) : subTab === 'transfers' && canManageAccounting ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <form onSubmit={handleCreateTransfer} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-teal-700" />
              <span>تحويل بين الصناديق والبنوك</span>
            </h3>

            <div>
              <label htmlFor="tr-date" className="block text-xs font-medium text-slate-700 mb-1">
                تاريخ التحويل
              </label>
              <input
                id="tr-date"
                type="date"
                value={trDate}
                onChange={(e) => setTrDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                required
              />
            </div>

            <div>
              <label htmlFor="tr-from" className="block text-xs font-medium text-slate-700 mb-1">
                من حساب (المصدر / الدائن)
              </label>
              <select
                id="tr-from"
                value={trFromAccount}
                onChange={(e) => setTrFromAccount(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {cashBankAccounts.map((a) => (
                  <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="tr-to" className="block text-xs font-medium text-slate-700 mb-1">
                إلى حساب (المستلم / المدين)
              </label>
              <select
                id="tr-to"
                value={trToAccount}
                onChange={(e) => setTrToAccount(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {cashBankAccounts.map((a) => (
                  <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="tr-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  المبلغ المحوّل ({baseCurrency})
                </label>
                <input
                  id="tr-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={trAmount}
                  onChange={(e) => setTrAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="tr-fee" className="block text-xs font-medium text-slate-700 mb-1">
                  رسوم التحويل (اختياري)
                </label>
                <input
                  id="tr-fee"
                  type="number"
                  step="0.01"
                  min="0"
                  value={trFee}
                  onChange={(e) => setTrFee(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="tr-notes" className="block text-xs font-medium text-slate-700 mb-1">
                البيان / المرجع البنكي
              </label>
              <input
                id="tr-notes"
                type="text"
                value={trNotes}
                onChange={(e) => setTrNotes(e.target.value)}
                placeholder="إيداع نقدية في البنك / تمويل عهدة..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            {trNotice && (
              <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
                {trNotice}
              </div>
            )}
            {trError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {trError}
              </div>
            )}

            <button
              type="submit"
              disabled={trSaving}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {trSaving ? 'جاري الترحيل...' : 'ترحيل التحويل الداخلي'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">سجل التحويلات بين الخزائن والبنوك ({transfers.length})</h3>
            </div>
            {loadingTransfers ? (
              <div className="p-8 text-center text-sm text-slate-500">جاري تحميل التحويلات...</div>
            ) : transfers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد تحويلات داخلية مسجلة بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-4 py-3">الرقم</th>
                      <th className="text-right font-semibold px-3 py-3">التاريخ</th>
                      <th className="text-right font-semibold px-3 py-3">من حساب</th>
                      <th className="text-right font-semibold px-3 py-3">إلى حساب</th>
                      <th className="text-left font-semibold px-4 py-3">المبلغ</th>
                      <th className="text-left font-semibold px-4 py-3">الرسوم</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {transfers.map((tr) => (
                      <tr key={tr.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          <div>{tr.transferNumber}</div>
                          {tr.notes && <div className="text-[11px] font-sans font-normal text-slate-500">{tr.notes}</div>}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600" dir="ltr">{tr.transferDate}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          <span className="font-mono font-semibold">{tr.fromAccountCode}</span> {tr.fromAccountName || ''}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          <span className="font-mono font-semibold">{tr.toAccountCode}</span> {tr.toAccountName || ''}
                        </td>
                        <td className="px-4 py-3 text-left font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                          {formatMoney(tr.amountMinor, baseCurrency)}
                        </td>
                        <td className="px-4 py-3 text-left font-mono text-xs text-slate-600 tabular-nums" dir="ltr">
                          {tr.feeMinor > 0 ? formatMoney(tr.feeMinor, baseCurrency) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : subTab === 'vouchers' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Multi-Currency Voucher form */}
          <form onSubmit={handleCreateVoucher} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-teal-700" />
              <span>تسجيل سند جديد</span>
            </h3>

            <div>
              <label htmlFor="v-type" className="block text-xs font-medium text-slate-700 mb-1">
                نوع السند
              </label>
              <select
                id="v-type"
                value={voucherType}
                onChange={(e) => handleVoucherTypeChange(e.target.value as VoucherType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="RECEIPT">سند قبض (تحصيل من عميل)</option>
                <option value="PAYMENT">سند صرف (دفع لمورد)</option>
              </select>
            </div>

            <div>
              <label htmlFor="v-account" className="block text-xs font-medium text-slate-700 mb-1">
                حساب الصندوق / البنك
              </label>
              <select
                id="v-account"
                value={paymentAccountCode}
                onChange={(e) => setPaymentAccountCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {cashBankAccounts.map((acc) => (
                  <option key={acc.id} value={acc.code}>
                    {acc.code} — {acc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="v-party" className="block text-xs font-medium text-slate-700 mb-1">
                الطرف
              </label>
              <select
                id="v-party"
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

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="v-currency" className="block text-xs font-medium text-slate-700 mb-1">
                  عملة السند
                </label>
                <select
                  id="v-currency"
                  value={voucherCurrency}
                  onChange={(e) => handleVoucherCurrencyChange(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono"
                >
                  {allowedVoucherCurrencies.map((c) => (
                    <option key={c} value={c}>
                      {CURRENCY_LABELS_AR[c] || c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="v-date" className="block text-xs font-medium text-slate-700 mb-1">
                  التاريخ
                </label>
                <input
                  id="v-date"
                  type="date"
                  value={voucherDate}
                  onChange={(e) => setVoucherDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="v-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  المبلغ ({voucherCurrency})
                </label>
                <input
                  id="v-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              {voucherCurrency !== baseCurrency ? (
                <div>
                  <label
                    htmlFor="v-rate"
                    className="block text-xs font-medium text-slate-700 mb-1 truncate"
                    title={voucherRateCfg.label}
                  >
                    {voucherRateCfg.label}
                  </label>
                  <input
                    id="v-rate"
                    type="number"
                    step="any"
                    min="0.000001"
                    value={exchangeRateInput}
                    onChange={(e) => setExchangeRateInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="v-booked-eq" className="block text-xs font-medium text-slate-700 mb-1">
                    المعادل المقيد سابقاً (اختياري)
                  </label>
                  <input
                    id="v-booked-eq"
                    type="number"
                    step="0.01"
                    min="0"
                    value={bookedEquivalent}
                    onChange={(e) => setBookedEquivalent(e.target.value)}
                    placeholder="لتصفية فرق عملة"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              )}
            </div>

            {voucherCurrency !== baseCurrency && (
              <div>
                <label htmlFor="v-booked-eq-fx" className="block text-xs font-medium text-slate-700 mb-1">
                  المعادل المقيد سابقاً لتصفية الذمة ({baseCurrency} - اختياري)
                </label>
                <input
                  id="v-booked-eq-fx"
                  type="number"
                  step="0.01"
                  min="0"
                  value={bookedEquivalent}
                  onChange={(e) => setBookedEquivalent(e.target.value)}
                  placeholder="اتركه فارغاً ما لم يختلف عن سعر القيد الأصلي"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
            )}

            {previewBaseMinor > 0 && voucherCurrency !== baseCurrency && (
              <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded px-3 py-1.5 flex justify-between">
                <span>المعادل في القيد ({baseCurrency}):</span>
                <span className="font-mono font-bold" dir="ltr">{formatMoney(previewBaseMinor, baseCurrency)}</span>
              </div>
            )}
            {previewFxDiffMinor !== 0 && (
              <div className={`text-xs font-semibold px-3 py-1.5 rounded border ${previewFxDiffMinor > 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                {previewFxDiffMinor > 0
                  ? `ربح فروق عملة (4201): ${formatMoney(previewFxDiffMinor, baseCurrency)}`
                  : `خسارة فروق عملة (5203): ${formatMoney(Math.abs(previewFxDiffMinor), baseCurrency)}`}
              </div>
            )}

            {isGatewayFeeEligible && (
              <div className="space-y-1.5">
                <label htmlFor="v-gateway-fee" className="block text-xs font-medium text-slate-700">
                  عمولة بوابة الدفع / البطاقة ({baseCurrency} — اختياري)
                </label>
                <input
                  id="v-gateway-fee"
                  type="number"
                  step="0.01"
                  min="0"
                  value={gatewayFeeAmount}
                  onChange={(e) => setGatewayFeeAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
                {previewGatewayFeeMinor > 0 && previewBaseMinor > previewGatewayFeeMinor && (
                  <div className="text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 flex flex-wrap justify-between gap-2 text-slate-700">
                    <span>
                      صافي الإيداع البنكي: <strong className="font-mono text-teal-800" dir="ltr">{formatMoney(previewNetBankDepositMinor, baseCurrency)}</strong>
                    </span>
                    <span>
                      عمولة (5207): <strong className="font-mono text-amber-800" dir="ltr">{formatMoney(previewGatewayFeeMinor, baseCurrency)}</strong>
                    </span>
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="v-notes" className="block text-xs font-medium text-slate-700 mb-1">
                البيان / الملاحظات
              </label>
              <input
                id="v-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="دفعة من الحساب..."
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
              <span>إدراج إشعار السند في طابور واتساب</span>
            </label>

            {vError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {vError}
              </div>
            )}

            <button
              type="submit"
              disabled={vSaving}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {vSaving ? 'جاري الترحيل...' : 'حفظ وترحيل السند'}
            </button>
          </form>

          {/* Vouchers table */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">سجل السندات المرحلة</h3>
              <button
                type="button"
                onClick={handleExportVouchersCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-teal-700" />
                <span>تصدير Excel</span>
              </button>
            </div>
            {vouchers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد سندات مسجلة بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-5 py-3">رقم السند</th>
                      <th className="text-right font-semibold px-4 py-3">النوع</th>
                      <th className="text-right font-semibold px-4 py-3">الطرف</th>
                      <th className="text-right font-semibold px-4 py-3">التاريخ</th>
                      <th className="text-left font-semibold px-4 py-3">المبلغ</th>
                      <th className="text-left font-semibold px-4 py-3">طباعة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vouchers.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/80">
                        <td className="px-5 py-3 font-mono font-semibold text-slate-900 tabular-nums">
                          <div>{v.voucherNumber}</div>
                          {v.bookingNumber && (
                            <div className="text-xs font-normal text-teal-700">{v.bookingNumber}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={v.voucherType === 'RECEIPT' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                            {v.voucherType === 'RECEIPT' ? 'سند قبض' : 'سند صرف'}
                          </span>
                          <div className="text-[11px] font-mono text-slate-500">{v.paymentAccountCode}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-900">{v.partyName}</td>
                        <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">{v.voucherDate}</td>
                        <td className="px-4 py-3 text-left font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                          {v.currencyCode && v.currencyCode !== baseCurrency && v.foreignAmountMinor ? (
                            <div>
                              <div>{formatMoney(v.foreignAmountMinor, v.currencyCode)}</div>
                              <div className="text-[11px] font-normal text-slate-500">
                                ≈ {formatMoney(v.amountMinor, baseCurrency)}
                              </div>
                            </div>
                          ) : (
                            <div>{formatMoney(v.amountMinor, baseCurrency)}</div>
                          )}
                          {(v.fxDiffMinor ?? 0) !== 0 && (
                            <div className={`text-[11px] font-sans font-semibold ${(v.fxDiffMinor ?? 0) > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                              فرق عملة: {(v.fxDiffMinor ?? 0) > 0 ? '+' : ''}{formatMoney(v.fxDiffMinor ?? 0, baseCurrency)}
                            </div>
                          )}
                          {(v.gatewayFeeMinor ?? 0) > 0 && (
                            <div className="text-[11px] font-sans font-medium text-slate-600">
                              عمولة بطاقة: {formatMoney(v.gatewayFeeMinor ?? 0, baseCurrency)} · صافي: {formatMoney(Math.max(0, v.amountMinor - (v.gatewayFeeMinor ?? 0)), baseCurrency)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-left whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedVoucherForPrint(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>طباعة</span>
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
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Add or Edit Party form */}
          <form onSubmit={handleSaveParty} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                {editingParty ? <Edit3 className="w-4 h-4 text-teal-700" /> : <UserPlus className="w-4 h-4 text-teal-700" />}
                <span>{editingParty ? `تعديل بيانات: ${editingParty.name}` : 'إضافة عميل أو مورد'}</span>
              </h3>
              {editingParty && (
                <button
                  type="button"
                  onClick={cancelEditParty}
                  aria-label="إلغاء تعديل الطرف"
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div>
              <label htmlFor="p-type" className="block text-xs font-medium text-slate-700 mb-1">
                التصنيف
              </label>
              <select
                id="p-type"
                value={pType}
                onChange={(e) => setPType(e.target.value as PartyType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="CUSTOMER">عميل</option>
                <option value="SUPPLIER">مورد</option>
                <option value="BOTH">عميل ومورد</option>
              </select>
            </div>

            <div>
              <label htmlFor="p-name" className="block text-xs font-medium text-slate-700 mb-1">
                الاسم الكامل / اسم الشركة
              </label>
              <input
                id="p-name"
                type="text"
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="مثال: شركة الرواد للتوريد"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label htmlFor="p-phone" className="block text-xs font-medium text-slate-700 mb-1">
                رقم الواتساب الدولي (E.164)
              </label>
              <input
                id="p-phone"
                type="text"
                value={pPhone}
                onChange={(e) => setPPhone(e.target.value)}
                placeholder="+966501234567"
                dir="ltr"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
              />
            </div>

            <div>
              <label htmlFor="p-tax" className="block text-xs font-medium text-slate-700 mb-1">
                الرقم الضريبي (اختياري)
              </label>
              <input
                id="p-tax"
                type="text"
                value={pTaxNumber}
                onChange={(e) => setPTaxNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="p-credit-limit" className="block text-xs font-medium text-slate-700 mb-1">
                  حد الائتمان ({baseCurrency} - 0 بدون حد)
                </label>
                <input
                  id="p-credit-limit"
                  type="number"
                  step="0.01"
                  min="0"
                  value={pCreditLimit}
                  onChange={(e) => setPCreditLimit(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label htmlFor="p-terms" className="block text-xs font-medium text-slate-700 mb-1">
                  فترة السماح (أيام)
                </label>
                <input
                  id="p-terms"
                  type="number"
                  min="0"
                  max="365"
                  value={pPaymentTermsDays}
                  onChange={(e) => setPPaymentTermsDays(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="p-notes" className="block text-xs font-medium text-slate-700 mb-1">
                ملاحظات (اختياري)
              </label>
              <input
                id="p-notes"
                type="text"
                value={pNotes}
                onChange={(e) => setPNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={pWhatsappOptIn}
                onChange={(e) => setPWhatsappOptIn(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              <span>موافقة الطرف على استلام الإشعارات عبر واتساب</span>
            </label>

            {pError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {pError}
              </div>
            )}

            <div className="flex items-center gap-2">
              {editingParty && (
                <button
                  type="button"
                  onClick={cancelEditParty}
                  className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
              )}
              <button
                type="submit"
                disabled={pSaving}
                className="flex-1 py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {pSaving ? 'جاري الحفظ...' : editingParty ? 'حفظ التعديلات' : 'حفظ الطرف'}
              </button>
            </div>
          </form>

          {/* Parties directory with search, filter, Edit, and Quick Statement jump */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">دليل العملاء والموردين ({filteredParties.length})</h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="تصفية حسب التصنيف"
                  value={partyTypeFilter}
                  onChange={(e) => setPartyTypeFilter(e.target.value as 'ALL' | PartyType)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="ALL">الكل</option>
                  <option value="CUSTOMER">العملاء</option>
                  <option value="SUPPLIER">الموردون</option>
                  <option value="BOTH">عميل ومورد</option>
                </select>
                <div className="relative w-48 sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={partySearch}
                    onChange={(e) => setPartySearch(e.target.value)}
                    placeholder="بحث بالاسم أو الجوال..."
                    aria-label="بحث في العملاء والموردين"
                    className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-semibold px-4 py-3">الاسم</th>
                    <th className="text-right font-semibold px-3 py-3">النوع</th>
                    <th className="text-left font-semibold px-3 py-3">رقم الواتساب</th>
                    <th className="text-right font-semibold px-3 py-3">موافقة واتساب</th>
                    <th className="text-left font-semibold px-4 py-3">الرصيد</th>
                    <th className="text-left font-semibold px-4 py-3">إدارة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredParties.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{p.name}</div>
                        {((p.creditLimitMinor ?? 0) > 0 || (p.paymentTermsDays ?? 0) > 0) && (
                          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                            {(p.creditLimitMinor ?? 0) > 0 && (
                              <span>سقف ائتمان: <strong className="font-mono" dir="ltr">{formatMoney(p.creditLimitMinor ?? 0, baseCurrency)}</strong></span>
                            )}
                            {(p.paymentTermsDays ?? 0) > 0 && (
                              <span>سداد: <strong className="font-mono">{p.paymentTermsDays}</strong> يوم</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600">
                        {p.partyType === 'CUSTOMER' ? 'عميل' : p.partyType === 'SUPPLIER' ? 'مورد' : 'مشترك'}
                      </td>
                      <td className="px-3 py-3 text-left font-mono text-xs text-slate-700 tabular-nums" dir="ltr">
                        {p.phoneE164 || '—'}
                      </td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => togglePartyWhatsApp(p)}
                          disabled={!p.phoneE164}
                          className={`text-xs font-medium cursor-pointer disabled:opacity-40 ${
                            p.whatsappOptIn ? 'text-emerald-700 hover:underline' : 'text-slate-500 hover:underline'
                          }`}
                        >
                          {p.whatsappOptIn ? 'مفعّل · إيقاف' : 'غير مفعّل · تفعيل'}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-left font-mono font-semibold text-slate-900 tabular-nums" dir="ltr">
                        {formatMoney(p.balanceMinor ?? 0, baseCurrency)}
                      </td>
                      <td className="px-4 py-3 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEditParty(p)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-teal-700 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                          {onOpenPartyStatement && (
                            <button
                              type="button"
                              onClick={() => onOpenPartyStatement(p.id)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>كشف حساب</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Printable Receipt / Payment Voucher Modal */}
      {selectedVoucherForPrint && (() => {
        const palette = PRINT_ACCENT_PALETTES[printDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
        const structure = getPrintStructureStyles(printDesign);
        const accountName =
          accounts.find((a) => a.code === selectedVoucherForPrint.paymentAccountCode)?.name ||
          selectedVoucherForPrint.paymentAccountCode;
        const isReceipt = selectedVoucherForPrint.voucherType === 'RECEIPT';
        const hasForeignCurrency =
          Boolean(selectedVoucherForPrint.currencyCode) &&
          selectedVoucherForPrint.currencyCode !== baseCurrency &&
          Boolean(selectedVoucherForPrint.foreignAmountMinor);
        const amountBlockContent =
          hasForeignCurrency && selectedVoucherForPrint.currencyCode && selectedVoucherForPrint.foreignAmountMinor ? (
            <div>
              <div>
                {formatMoney(selectedVoucherForPrint.foreignAmountMinor, selectedVoucherForPrint.currencyCode)}
              </div>
              <div className="text-[11px] font-semibold">
                ≈ {formatMoney(selectedVoucherForPrint.amountMinor, baseCurrency)}
              </div>
            </div>
          ) : (
            formatMoney(selectedVoucherForPrint.amountMinor, baseCurrency)
          );
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`معاينة ${isReceipt ? 'سند القبض' : 'سند الصرف'} ${selectedVoucherForPrint.voucherNumber}`}
            className="fixed inset-0 z-50 bg-slate-900/60 flex items-start justify-center p-4 overflow-y-auto"
          >
            <div
              data-sheet-paper-size={printDesign.paperSize}
              data-sheet-margin={printDesign.marginSize}
              data-sheet-font-scale={printDesign.fontScale}
              className={`erp-paper-sheet rounded-xl w-full max-w-2xl p-6 my-8 print-only-area relative space-y-5 ${structure.frameClass}`}
              style={structure.frameInlineStyle}
            >
              <PrintSheetStructureOverlay
                settings={settings}
                designOverride={printDesign}
                documentType="receipt_voucher"
              />
              <PrintWatermark
                settings={settings}
                designOverride={printDesign}
                documentType="receipt_voucher"
              />

              <div className="relative z-10 flex items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
                <span className="text-sm font-bold text-slate-800">
                  معاينة {isReceipt ? 'سند القبض' : 'سند الصرف'} للطباعة
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerDocumentPrint({
                        title: `${isReceipt ? 'سند قبض' : 'سند صرف'} ${selectedVoucherForPrint.voucherNumber}`,
                        fileName: `voucher-${selectedVoucherForPrint.voucherNumber}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>طباعة / حفظ PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedVoucherForPrint(null)}
                    aria-label="إغلاق معاينة السند"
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
                  documentType="receipt_voucher"
                  documentTypeLabel={isReceipt ? 'سند قبض مالي' : 'سند صرف مالي'}
                  documentNumber={selectedVoucherForPrint.voucherNumber}
                  documentDate={selectedVoucherForPrint.voucherDate}
                  extraMeta={
                    selectedVoucherForPrint.bookingNumber
                      ? [{ label: 'رقم الحجز', value: selectedVoucherForPrint.bookingNumber, ltr: true }]
                      : []
                  }
                  qrDataUrl={voucherQrUrl}
                />

                <div className={`${structure.infoCardClass} p-4 space-y-3 text-sm`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-500">
                        {isReceipt ? 'استلمنا من السيد / السادة' : 'صرفنا إلى السيد / السادة'}
                      </div>
                      <div className="text-base font-bold text-slate-900 mt-0.5">
                        {selectedVoucherForPrint.partyName || '—'}
                      </div>
                    </div>
                    {printDesign.receiptShowAmountWordsBox ? (
                      <div
                        className="px-4 py-2 rounded-lg font-mono font-extrabold text-base print-preserve-accent text-left"
                        style={{
                          backgroundColor: palette.softBgHex,
                          color: palette.badgeTextHex,
                          border: `1px solid ${palette.borderHex}`,
                        }}
                        dir="ltr"
                      >
                        {amountBlockContent}
                      </div>
                    ) : (
                      <div className="font-mono font-extrabold text-base text-slate-900 text-left" dir="ltr">
                        {amountBlockContent}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 text-xs">
                    <div>
                      <span className="text-slate-500">{isReceipt ? 'حساب الإيداع: ' : 'حساب الدفع: '}</span>
                      <strong className="text-slate-900">
                        {selectedVoucherForPrint.paymentAccountCode} — {accountName}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">رقم القيد المحاسبي: </span>
                      <strong className="font-mono text-slate-900" dir="ltr">
                        #{selectedVoucherForPrint.journalEntryId || selectedVoucherForPrint.id}
                      </strong>
                    </div>
                    {hasForeignCurrency && selectedVoucherForPrint.currencyCode && (
                      <div className="sm:col-span-2">
                        <span className="text-slate-500">سعر الصرف المعتمد: </span>
                        <strong className="font-mono text-slate-900" dir="ltr">
                          {resolveInputRateFromMultiplier(
                            selectedVoucherForPrint.exchangeRate ?? 1,
                            selectedVoucherForPrint.currencyCode,
                            baseCurrency
                          )}{' '}
                          ({selectedVoucherForPrint.currencyCode} → {baseCurrency})
                        </strong>
                      </div>
                    )}
                    {(selectedVoucherForPrint.gatewayFeeMinor ?? 0) > 0 && (
                      <>
                        <div>
                          <span className="text-slate-500">عمولة بوابة الدفع: </span>
                          <strong className="font-mono text-amber-800" dir="ltr">
                            {formatMoney(selectedVoucherForPrint.gatewayFeeMinor ?? 0, baseCurrency)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500">صافي الإيداع البنكي: </span>
                          <strong className="font-mono text-teal-900" dir="ltr">
                            {formatMoney(
                              Math.max(0, selectedVoucherForPrint.amountMinor - (selectedVoucherForPrint.gatewayFeeMinor ?? 0)),
                              baseCurrency
                            )}
                          </strong>
                        </div>
                      </>
                    )}
                  </div>

                  {selectedVoucherForPrint.notes && (
                    <div className="pt-2 border-t border-slate-200 text-xs text-slate-700">
                      <span className="text-slate-500">وذلك عن / البيان: </span>
                      <span className="font-medium text-slate-900">{selectedVoucherForPrint.notes}</span>
                    </div>
                  )}
                </div>

                <PrintDocumentFooter
                  settings={settings}
                  designOverride={printDesign}
                  documentType="receipt_voucher"
                />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
