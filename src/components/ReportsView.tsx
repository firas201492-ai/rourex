import React, { useEffect, useMemo, useState } from 'react';
import { Download, Printer, Target, Wallet, X } from 'lucide-react';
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
import { apiClient, type DashboardResponse } from '../api/client';
import { computeMonthlyBookingStatusAnalytics, formatMoney, formatPlainDecimal, toMinorUnits } from '../core/accounting';
import { downloadCsvFile } from '../core/exportCsv';
import {
  AgingReportPanel,
  CashFlowForecastPanel,
  SupplierDestinationAnalyticsPanel,
} from './ExecutiveReportsPanel';
import { PRINT_ACCENT_PALETTES, resolveEffectivePrintDesign } from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import { PrintDocumentFooter, PrintDocumentHeader, PrintSheetStructureOverlay, PrintWatermark } from './PrintDocumentChrome';
import type { Account, AgentCommissionRow, Booking, BookingServiceType, Party, User } from '../core/types';

export type ReportTab =
  | 'analytics'
  | 'aging'
  | 'cashflow'
  | 'payables'
  | 'suppliers'
  | 'closing'
  | 'trial'
  | 'income'
  | 'balance'
  | 'vat'
  | 'profitability'
  | 'commissions'
  | 'party';

interface ReportsViewProps {
  data: DashboardResponse;
  bookings: Booking[];
  parties: Party[];
  accounts?: Account[];
  users?: User[];
  selectedPartyId: number | null;
  onChangePartyId: (id: number) => void;
  closingDate: string;
  onChangeClosingDate: (dateIso: string) => void;
  fromDate?: string;
  toDate?: string;
  onChangeDateRange?: (fromDate: string, toDate: string) => void;
  preferredTab?: ReportTab | null;
  onClearPreferredTab?: () => void;
  canManageAccounting?: boolean;
  hideCostAndProfit?: boolean;
  onRefresh?: () => Promise<void>;
}

const SERVICE_NAMES: Record<BookingServiceType, string> = {
  FLIGHT: 'تذاكر الطيران',
  HOTEL: 'حجوزات الفنادق',
  PACKAGE: 'الباقات السياحية المتكاملة',
  VISA: 'التأشيرات السياحية',
  TRANSFER: 'النقل والمواصلات',
};

export function ReportsView({
  data,
  bookings,
  parties,
  accounts = [],
  users = [],
  selectedPartyId,
  onChangePartyId,
  closingDate,
  onChangeClosingDate,
  fromDate = '',
  toDate = '',
  onChangeDateRange,
  preferredTab,
  onClearPreferredTab,
  canManageAccounting = true,
  hideCostAndProfit = false,
  onRefresh,
}: ReportsViewProps) {
  const [reportTab, setReportTab] = useState<ReportTab>('analytics');
  const currency = data.settings.currencyCode;
  const monthlyAnalytics = useMemo(() => computeMonthlyBookingStatusAnalytics(bookings), [bookings]);

  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'ASSET' && a.code.startsWith('110'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  // Sales Target form state
  const [targetMonth, setTargetMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [targetUserId, setTargetUserId] = useState('');
  const [targetSellingAmount, setTargetSellingAmount] = useState('');
  const [targetProfitAmount, setTargetProfitAmount] = useState('');
  const [targetSaving, setTargetSaving] = useState(false);
  const [targetNotice, setTargetNotice] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);

  // Commission Payout Modal state
  const [payoutAgent, setPayoutAgent] = useState<AgentCommissionRow | null>(null);
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutAccountCode, setPayoutAccountCode] = useState(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [payoutDate, setPayoutDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payoutNotes, setPayoutNotes] = useState('');
  const [payoutSaving, setPayoutSaving] = useState(false);
  const [payoutNotice, setPayoutNotice] = useState<string | null>(null);
  const [payoutError, setPayoutError] = useState<string | null>(null);

  // VAT Settlement Modal state
  const [showVatModal, setShowVatModal] = useState(false);
  const [vatSettleDate, setVatSettleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [vatPayAccount, setVatPayAccount] = useState(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [vatNotes, setVatNotes] = useState('');
  const [vatSaving, setVatSaving] = useState(false);
  const [vatNotice, setVatNotice] = useState<string | null>(null);
  const [vatError, setVatError] = useState<string | null>(null);

  useEffect(() => {
    if (preferredTab) {
      setReportTab(preferredTab);
      onClearPreferredTab?.();
    }
  }, [preferredTab, onClearPreferredTab]);

  function handleExportCurrentReportCsv() {
    const today = new Date().toISOString().slice(0, 10);
    if (reportTab === 'analytics') {
      downloadCsvFile(
        `monthly-analytics-${monthlyAnalytics.monthKey}.csv`,
        ['التاريخ', 'الحجوزات المكتملة', 'الحجوزات الملغاة'],
        monthlyAnalytics.dailySeries.map((d) => [d.dateIso, d.completedCount, d.cancelledCount])
      );
      return;
    }
    if (reportTab === 'trial') {
      downloadCsvFile(
        `trial-balance-${today}.csv`,
        ['الرمز', 'اسم الحساب', `إجمالي المدين (${currency})`, `إجمالي الدائن (${currency})`, `صافي الرصيد (${currency})`],
        data.trialBalance.map((r) => [
          r.code,
          r.name,
          formatPlainDecimal(r.totalDebitMinor),
          formatPlainDecimal(r.totalCreditMinor),
          formatPlainDecimal(r.netBalanceMinor),
        ])
      );
      return;
    }
    if (reportTab === 'income') {
      const rows: Array<Array<string | number>> = [
        ...data.incomeStatement.revenues.map((r) => ['إيرادات', r.code, r.name, formatPlainDecimal(r.netBalanceMinor)]),
        ['إجمالي الإيرادات', '', '', formatPlainDecimal(data.incomeStatement.totalRevenueMinor)],
        ...data.incomeStatement.expenses.map((r) => ['مصروفات', r.code, r.name, formatPlainDecimal(r.netBalanceMinor)]),
        ['إجمالي المصروفات', '', '', formatPlainDecimal(data.incomeStatement.totalExpenseMinor)],
        ['صافي الربح / الخسارة', '', '', formatPlainDecimal(data.incomeStatement.netProfitMinor)],
      ];
      downloadCsvFile(`income-statement-${today}.csv`, ['البند', 'الرمز', 'اسم الحساب', `المبلغ (${currency})`], rows);
      return;
    }
    if (reportTab === 'balance') {
      const rows: Array<Array<string | number>> = [
        ...data.balanceSheet.assets.map((r) => ['أصول', r.code, r.name, formatPlainDecimal(r.netBalanceMinor)]),
        ['إجمالي الأصول', '', '', formatPlainDecimal(data.balanceSheet.totalAssetsMinor)],
        ...data.balanceSheet.liabilities.map((r) => ['التزامات', r.code, r.name, formatPlainDecimal(r.netBalanceMinor)]),
        ...data.balanceSheet.equity.map((r) => ['حقوق ملكية', r.code, r.name, formatPlainDecimal(r.netBalanceMinor)]),
        ['أرباح الفترة الحالية', '', '', formatPlainDecimal(data.balanceSheet.currentPeriodNetProfitMinor)],
        ['إجمالي الالتزامات وحقوق الملكية', '', '', formatPlainDecimal(data.balanceSheet.totalLiabilitiesAndEquityMinor)],
      ];
      downloadCsvFile(`balance-sheet-${today}.csv`, ['التصنيف', 'الرمز', 'اسم الحساب', `المبلغ (${currency})`], rows);
      return;
    }
    if (reportTab === 'profitability') {
      downloadCsvFile(
        `service-profitability-${today}.csv`,
        ['الخدمة', 'عدد الحجوزات', `التكلفة (${currency})`, `صافي البيع (${currency})`, `الضريبة (${currency})`, `صافي الربح (${currency})`],
        data.serviceProfitability.map((r) => [
          SERVICE_NAMES[r.serviceType] || r.serviceType,
          r.bookingsCount,
          formatPlainDecimal(r.totalCostMinor),
          formatPlainDecimal(r.totalSellingMinor),
          formatPlainDecimal(r.totalTaxMinor),
          formatPlainDecimal(r.totalProfitMinor),
        ])
      );
      return;
    }
    if (reportTab === 'commissions') {
      downloadCsvFile(
        `agent-commissions-${today}.csv`,
        ['الموظف', 'المستخدم', 'نسبة العمولة %', 'الحجوزات المؤكدة', `المبيعات (${currency})`, `الربح (${currency})`, `العمولة المستحقة (${currency})`],
        data.agentCommissions.map((r) => [
          r.fullName,
          r.username,
          r.commissionPercent,
          r.bookingsCount,
          formatPlainDecimal(r.totalSellingMinor),
          formatPlainDecimal(r.totalProfitMinor),
          formatPlainDecimal(r.totalCommissionMinor),
        ])
      );
      return;
    }
    if (reportTab === 'party' && data.partyStatement) {
      downloadCsvFile(
        `party-statement-${data.partyStatement.party.id}-${today}.csv`,
        ['التاريخ', 'المرجع', 'البيان', `مدين (${currency})`, `دائن (${currency})`, `الرصيد التراكمي (${currency})`],
        data.partyStatement.rows.map((r) => [
          r.date,
          r.reference,
          r.description,
          formatPlainDecimal(r.debitMinor),
          formatPlainDecimal(r.creditMinor),
          formatPlainDecimal(r.runningBalanceMinor),
        ])
      );
      return;
    }
    if (reportTab === 'closing') {
      downloadCsvFile(
        `daily-cash-closing-${data.dailyCashClosing.dateIso}.csv`,
        ['رمز الحساب', 'الحساب', `الرصيد الافتتاحي (${currency})`, `الوارد (${currency})`, `الصادر (${currency})`, `رصيد الإغلاق (${currency})`],
        data.dailyCashClosing.accounts.map((a) => [
          a.code,
          a.name,
          formatPlainDecimal(a.openingBalanceMinor),
          formatPlainDecimal(a.inflowsMinor),
          formatPlainDecimal(a.outflowsMinor),
          formatPlainDecimal(a.closingBalanceMinor),
        ])
      );
      return;
    }
    if (reportTab === 'aging' && data.agingReport) {
      downloadCsvFile(
        `aging-report-${data.agingReport.asOfDate}.csv`,
        ['التصنيف', 'الاسم', 'أقدم استحقاق', '0-30', '31-60', '61-90', '+90', 'الإجمالي'],
        [
          ...data.agingReport.customers.map((r) => [
            'عميل',
            r.partyName,
            r.oldestDueDate,
            formatPlainDecimal(r.bucket0_30Minor),
            formatPlainDecimal(r.bucket31_60Minor),
            formatPlainDecimal(r.bucket61_90Minor),
            formatPlainDecimal(r.bucketOver90Minor),
            formatPlainDecimal(r.totalMinor),
          ]),
          ...data.agingReport.suppliers.map((r) => [
            'مورد',
            r.partyName,
            r.oldestDueDate,
            formatPlainDecimal(r.bucket0_30Minor),
            formatPlainDecimal(r.bucket31_60Minor),
            formatPlainDecimal(r.bucket61_90Minor),
            formatPlainDecimal(r.bucketOver90Minor),
            formatPlainDecimal(r.totalMinor),
          ]),
        ]
      );
      return;
    }
    if (reportTab === 'cashflow' && data.cashFlowForecast) {
      downloadCsvFile(
        `cashflow-forecast-${data.cashFlowForecast.asOfDate}.csv`,
        ['الاستحقاق', 'الاتجاه', 'المرجع', 'الطرف', 'البيان', `المبلغ (${currency})`],
        data.cashFlowForecast.events.map((ev) => [
          ev.dueDate,
          ev.direction === 'INFLOW' ? 'وارد' : 'صادر',
          ev.referenceNumber,
          ev.partyName,
          ev.description,
          formatPlainDecimal(ev.amountMinor),
        ])
      );
      return;
    }
    if (reportTab === 'payables' && data.supplierPayables) {
      downloadCsvFile(
        `supplier-payables-${data.supplierPayables.asOfDate}.csv`,
        ['المورد', 'المرجع', 'الوصف', 'تاريخ الاستحقاق', 'الحالة', 'أيام متبقية/متأخرة', `الإجمالي (${currency})`, `المدفوع (${currency})`, `المتبقي (${currency})`],
        data.supplierPayables.items.map((item) => [
          item.supplierName,
          item.referenceNumber,
          item.title,
          item.dueDate,
          item.urgency === 'OVERDUE' ? 'متأخر' : item.urgency === 'DUE_SOON' ? 'مستحق قريباً' : 'قادم',
          item.daysUntilDue,
          formatPlainDecimal(item.totalObligationMinor),
          formatPlainDecimal(item.paidMinor),
          formatPlainDecimal(item.remainingMinor),
        ])
      );
      return;
    }
    if (reportTab === 'suppliers' && data.supplierAnalytics) {
      downloadCsvFile(
        `supplier-analytics-${today}.csv`,
        ['المورد', 'إجمالي الحجوزات', 'نسبة الإلغاء %', `التكلفة (${currency})`, `صافي الربح (${currency})`, 'الهامش %', `مستحقات غير مسددة (${currency})`],
        data.supplierAnalytics.map((s) => [
          s.supplierName,
          s.bookingsCount,
          s.cancellationRatePercent,
          formatPlainDecimal(s.totalCostMinor),
          formatPlainDecimal(s.totalProfitMinor),
          s.marginPercent,
          formatPlainDecimal(s.unpaidPayableMinor),
        ])
      );
      return;
    }
    if (reportTab === 'vat' && data.vatReturn) {
      const v = data.vatReturn;
      downloadCsvFile(
        `vat-return-${today}.csv`,
        ['البند الضريبي', `الأساس (${currency})`, `الضريبة (${currency})`],
        [
          ['المبيعات الخاضعة للنسبة الأساسية', formatPlainDecimal(v.standardSalesTaxableMinor), formatPlainDecimal(v.standardSalesVatMinor)],
          ['مبيعات هامش الربح (Margin VAT)', formatPlainDecimal(v.marginSalesBaseMinor), formatPlainDecimal(v.marginSalesVatMinor)],
          ['المبيعات الصفرية / المعفاة (طيران وتأشيرات)', formatPlainDecimal(v.zeroRatedOrExemptSalesMinor), '0.00'],
          ['مرتجعات المبيعات', formatPlainDecimal(v.salesReturnsTaxableMinor), formatPlainDecimal(v.salesReturnsVatMinor)],
          ['المشتريات الخاضعة لضريبة المدخلات', formatPlainDecimal(v.purchasesTaxableMinor), formatPlainDecimal(v.purchasesInputVatMinor)],
          ['مرتجعات المشتريات', formatPlainDecimal(v.purchaseReturnsTaxableMinor), formatPlainDecimal(v.purchaseReturnsVatMinor)],
          ['ضريبة المخرجات بدفتر الأستاذ (2102)', '', formatPlainDecimal(v.ledgerOutputVatMinor)],
          ['ضريبة المدخلات بدفتر الأستاذ (1105)', '', formatPlainDecimal(v.ledgerInputVatMinor)],
          ['صافي الضريبة المستحقة / القابلة للاسترداد', '', formatPlainDecimal(v.netVatPayableMinor)],
        ]
      );
    }
  }

  async function handleSaveTarget(e: React.FormEvent) {
    e.preventDefault();
    setTargetError(null);
    setTargetNotice(null);
    setTargetSaving(true);
    try {
      const targetSellingMinor = targetSellingAmount ? toMinorUnits(targetSellingAmount) : 0;
      const targetProfitMinor = targetProfitAmount ? toMinorUnits(targetProfitAmount) : 0;
      await apiClient.upsertSalesTarget({
        monthKey: targetMonth,
        userId: targetUserId ? Number(targetUserId) : null,
        targetSellingMinor,
        targetProfitMinor,
      });
      setTargetNotice(`تم حفظ الهدف الشهري للفترة ${targetMonth} بنجاح.`);
      setTargetSellingAmount('');
      setTargetProfitAmount('');
      if (onRefresh) await onRefresh();
    } catch (err) {
      setTargetError(err instanceof Error ? err.message : 'تعذر حفظ الهدف الشهري');
    } finally {
      setTargetSaving(false);
    }
  }

  async function handlePayCommission(e: React.FormEvent) {
    e.preventDefault();
    if (!payoutAgent) return;
    setPayoutError(null);
    setPayoutNotice(null);
    setPayoutSaving(true);
    try {
      const amountMinor = toMinorUnits(payoutAmount);
      if (amountMinor <= 0) throw new Error('مبلغ العمولة المصروفة يجب أن يكون أكبر من صفر');
      const res = await apiClient.createCommissionPayout({
        userId: payoutAgent.userId,
        amountMinor,
        paymentAccountCode: payoutAccountCode,
        payoutDate,
        periodMonth: payoutDate.slice(0, 7),
        notes: payoutNotes.trim() || null,
      });
      setPayoutNotice(`تم صرف العمولة ${res.payout.payoutNumber} للموظف ${payoutAgent.fullName} وترحيل القيد المحاسبي.`);
      setPayoutAgent(null);
      setPayoutAmount('');
      setPayoutNotes('');
      if (onRefresh) await onRefresh();
    } catch (err) {
      setPayoutError(err instanceof Error ? err.message : 'تعذر صرف العمولة');
    } finally {
      setPayoutSaving(false);
    }
  }

  async function handleSettleVatSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!data.vatReturn) return;
    setVatError(null);
    setVatNotice(null);
    setVatSaving(true);
    try {
      const res = await apiClient.settleVatPeriod({
        settlementDate: vatSettleDate,
        fromDate: fromDate || null,
        toDate: toDate || null,
        outputVatMinor: data.vatReturn.ledgerOutputVatMinor,
        inputVatMinor: data.vatReturn.ledgerInputVatMinor,
        paymentAccountCode: vatPayAccount,
        notes: vatNotes.trim() || null,
      });
      setShowVatModal(false);
      setVatNotes('');
      setVatNotice(
        `تم ترحيل تسوية ضريبة القيمة المضافة بنجاح (قيد #${res.journalEntryId} — صافي التسوية: ${formatMoney(res.netVatMinor, currency)}).`
      );
      if (onRefresh) await onRefresh();
    } catch (err) {
      setVatError(err instanceof Error ? err.message : 'تعذر ترحيل تسوية الضريبة');
    } finally {
      setVatSaving(false);
    }
  }

  function applyQuickPreset(preset: 'THIS_MONTH' | 'THIS_QUARTER' | 'THIS_YEAR' | 'ALL') {
    if (!onChangeDateRange) return;
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const pad = (n: number) => String(n).padStart(2, '0');
    if (preset === 'ALL') {
      onChangeDateRange('', '');
      return;
    }
    if (preset === 'THIS_MONTH') {
      const lastDay = new Date(y, m + 1, 0).getDate();
      onChangeDateRange(`${y}-${pad(m + 1)}-01`, `${y}-${pad(m + 1)}-${pad(lastDay)}`);
      return;
    }
    if (preset === 'THIS_QUARTER') {
      const qStartMonth = Math.floor(m / 3) * 3;
      const qEndLastDay = new Date(y, qStartMonth + 3, 0).getDate();
      onChangeDateRange(
        `${y}-${pad(qStartMonth + 1)}-01`,
        `${y}-${pad(qStartMonth + 3)}-${pad(qEndLastDay)}`
      );
      return;
    }
    onChangeDateRange(`${y}-01-01`, `${y}-12-31`);
  }

  const totalDebit = data.trialBalance.reduce((s, r) => s + r.totalDebitMinor, 0);
  const totalCredit = data.trialBalance.reduce((s, r) => s + r.totalCreditMinor, 0);

  const profTotals = data.serviceProfitability.reduce(
    (acc, r) => ({
      count: acc.count + r.bookingsCount,
      cost: acc.cost + r.totalCostMinor,
      selling: acc.selling + r.totalSellingMinor,
      tax: acc.tax + r.totalTaxMinor,
      profit: acc.profit + r.totalProfitMinor,
    }),
    { count: 0, cost: 0, selling: 0, tax: 0, profit: 0 }
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">التقارير المالية والسياحية</h2>
          <p className="text-sm text-slate-500 mt-1">
            تقارير مستخرجة لحظياً من القيود المرحلة والحجوزات في قاعدة البيانات المحلية
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCurrentReportCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            <Download className="w-4 h-4 text-teal-700" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDocumentPrint({
                title: `تقرير مالي (${reportTab})`,
                fileName: `report-${reportTab}`,
              })
            }
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            <Printer className="w-4 h-4 text-teal-700" />
            <span>طباعة التقرير / PDF</span>
          </button>
        </div>
      </div>

      {onChangeDateRange && (
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-700">نطاق الفترة المالية للتقارير:</span>
            <div className="flex items-center gap-1.5">
              <label htmlFor="rep-from-date" className="text-slate-500">من</label>
              <input
                id="rep-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => onChangeDateRange(e.target.value, toDate)}
                className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <label htmlFor="rep-to-date" className="text-slate-500">إلى</label>
              <input
                id="rep-to-date"
                type="date"
                value={toDate}
                onChange={(e) => onChangeDateRange(fromDate, e.target.value)}
                className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['THIS_MONTH', 'هذا الشهر'],
                ['THIS_QUARTER', 'هذا الربع'],
                ['THIS_YEAR', 'هذا العام'],
                ['ALL', 'كامل الفترة'],
              ] as const
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyQuickPreset(preset)}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg no-print">
        {(
          [
            ['analytics', 'الأداء والأهداف الشهرية'],
            ...(!hideCostAndProfit
              ? ([
                  ['cashflow', 'التدفق النقدي المتوقع'],
                  ['payables', 'استحقاقات الموردين'],
                  ['aging', 'أعمار الديون'],
                  ['suppliers', 'الموردين والوجهات'],
                ] as const)
              : []),
            ['closing', 'إغلاق الصندوق اليومي'],
            ['trial', 'ميزان المراجعة'],
            ['income', 'قائمة الدخل'],
            ['balance', 'الميزانية العمومية'],
            ...(!hideCostAndProfit ? ([['vat', 'الإقرار الضريبي VAT']] as const) : []),
            ...(!hideCostAndProfit ? ([['profitability', 'ربحية الخدمات السياحية']] as const) : []),
            ['commissions', 'عمولات الموظفين'],
            ['party', 'كشف حساب عميل / مورد'],
          ] as ReadonlyArray<readonly [ReportTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setReportTab(key)}
            className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              reportTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {(() => {
        const reportDesign = resolveEffectivePrintDesign(data.settings, 'report');
        const reportPalette = PRINT_ACCENT_PALETTES[reportDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
        return (
          <div
            data-sheet-paper-size={reportDesign.paperSize}
            data-sheet-margin={reportDesign.marginSize}
            data-sheet-font-scale={reportDesign.fontScale}
            className="bg-white border border-slate-200 rounded-lg overflow-hidden print-only-area relative"
          >
            <PrintSheetStructureOverlay settings={data.settings} designOverride={reportDesign} />
            <PrintWatermark settings={data.settings} designOverride={reportDesign} />
            <div className="hidden print:block px-6 pt-5 relative z-10 space-y-3">
              <PrintDocumentHeader
                settings={data.settings}
                designOverride={reportDesign}
                documentType="report"
                documentTypeLabel="تقرير مالي وإداري"
                documentDate={closingDate || new Date().toISOString().slice(0, 10)}
                subtitle={
                  reportTab === 'analytics'
                    ? `الأداء الشهري ومقارنة الأهداف — ${monthlyAnalytics.monthLabel}`
                    : reportTab === 'aging'
                      ? 'تقرير أعمار الديون (العملاء والموردين)'
                      : reportTab === 'cashflow'
                        ? 'توقعات التدفق النقدي والسيولة (7 و 30 يوماً)'
                        : reportTab === 'payables'
                          ? 'جدول استحقاقات الموردين والتزامات السداد'
                          : reportTab === 'suppliers'
                            ? 'تحليلات أداء الموردين والوجهات السياحية'
                          : reportTab === 'closing'
                            ? `تقرير إغلاق الصندوق اليومي (Z-Report) — ${data.dailyCashClosing.dateIso}`
                            : reportTab === 'trial'
                              ? 'ميزان المراجعة بالمجاميع والأرصدة'
                              : reportTab === 'income'
                                ? 'قائمة الدخل (الأرباح والخسائر)'
                                : reportTab === 'balance'
                                  ? 'قائمة المركز المالي (الميزانية العمومية)'
                                  : reportTab === 'vat'
                                    ? 'ملخص الإقرار الضريبي لضريبة القيمة المضافة (VAT Return)'
                                    : reportTab === 'profitability'
                                      ? 'تقرير ربحية الخدمات والباقات السياحية'
                                      : reportTab === 'commissions'
                                        ? 'تقرير مبيعات وعمولات وصرف مستحقات الموظفين'
                                        : 'كشف حساب تفصيلي'
                }
              />
              {reportDesign.reportShowScopeBanner && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs print-preserve-accent"
                  style={{
                    backgroundColor: reportPalette.softBgHex,
                    borderColor: reportPalette.borderHex,
                    color: reportPalette.badgeTextHex,
                  }}
                >
                  <span>
                    نطاق الفترة:{' '}
                    <strong className="font-mono" dir="ltr">
                      {fromDate || 'البداية'} ← {toDate || 'اليوم'}
                    </strong>
                  </span>
                  <span>
                    العملة الأساسية: <strong className="font-mono">{currency}</strong>
                  </span>
                </div>
              )}
            </div>
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between relative z-10 no-print">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {reportTab === 'analytics' && `الأداء الشهري ومقارنة الأهداف — ${monthlyAnalytics.monthLabel}`}
              {reportTab === 'aging' && 'تقرير أعمار الديون (العملاء والموردين)'}
              {reportTab === 'cashflow' && 'توقعات التدفق النقدي والسيولة (7 و 30 يوماً)'}
              {reportTab === 'payables' && 'جدول استحقاقات الموردين والتزامات السداد'}
              {reportTab === 'suppliers' && 'تحليلات أداء الموردين والوجهات السياحية'}
              {reportTab === 'closing' && `تقرير إغلاق الصندوق اليومي (Z-Report) — ${data.dailyCashClosing.dateIso}`}
              {reportTab === 'trial' && 'ميزان المراجعة بالمجاميع والأرصدة'}
              {reportTab === 'income' && 'قائمة الدخل (الأرباح والخسائر)'}
              {reportTab === 'balance' && 'قائمة المركز المالي (الميزانية العمومية)'}
              {reportTab === 'vat' && 'ملخص الإقرار الضريبي لضريبة القيمة المضافة (VAT Return)'}
              {reportTab === 'profitability' && 'تقرير ربحية الخدمات والباقات السياحية'}
              {reportTab === 'commissions' && 'تقرير مبيعات وعمولات وصرف مستحقات الموظفين'}
              {reportTab === 'party' && 'كشف حساب تفصيلي'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {data.settings.companyName}
              {(fromDate || toDate) && (
                <span className="font-mono mr-2" dir="ltr">
                  ({fromDate || 'البداية'} → {toDate || 'اليوم'})
                </span>
              )}
            </p>
          </div>
          {reportTab === 'trial' && (
            <span className={`text-xs font-semibold ${totalDebit === totalCredit ? 'text-emerald-700' : 'text-red-700'}`}>
              {totalDebit === totalCredit ? 'متوازن (المدين = الدائن)' : 'غير متوازن'}
            </span>
          )}
        </div>

        {reportTab === 'analytics' && (
          <div className="p-6 space-y-6" data-testid="monthly-booking-analytics">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">الحجوزات المكتملة هذا الشهر</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                  {monthlyAnalytics.completedCount}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">الحجوزات الملغاة هذا الشهر</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-red-600 mt-1">
                  {monthlyAnalytics.cancelledCount}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">نسبة الإتمام (من الحالات المغلقة)</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-teal-700 mt-1" dir="ltr">
                  {monthlyAnalytics.completionRatePercent}%
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">إجمالي قيمة المكتمل هذا الشهر</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                  {formatMoney(monthlyAnalytics.completedRevenueMinor, currency)}
                </div>
              </div>
            </div>

            {data.salesPerformance && !hideCostAndProfit && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">مبيعات الشهر الحالي vs الشهر السابق (MoM)</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                      {formatMoney(data.salesPerformance.currentSellingMinor, currency)}
                    </div>
                    <div className="text-xs mt-1 text-slate-600">
                      التغير الشهري:{' '}
                      <strong
                        className={`font-mono ${
                          data.salesPerformance.momSellingChangePercent === null
                            ? 'text-slate-500'
                            : data.salesPerformance.momSellingChangePercent >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                        }`}
                        dir="ltr"
                      >
                        {data.salesPerformance.momSellingChangePercent === null
                          ? '—'
                          : `${data.salesPerformance.momSellingChangePercent >= 0 ? '+' : ''}${data.salesPerformance.momSellingChangePercent}%`}
                      </strong>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">مقارنة سنوية (YoY — نفس الشهر العام الماضي)</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                      {formatMoney(data.salesPerformance.lastYearSellingMinor, currency)}
                    </div>
                    <div className="text-xs mt-1 text-slate-600">
                      التغير السنوي:{' '}
                      <strong className="font-mono text-teal-700" dir="ltr">
                        {data.salesPerformance.yoySellingChangePercent === null
                          ? '—'
                          : `${data.salesPerformance.yoySellingChangePercent >= 0 ? '+' : ''}${data.salesPerformance.yoySellingChangePercent}%`}
                      </strong>
                    </div>
                  </div>
                  <div className="bg-teal-50 border border-teal-200 rounded-lg p-4">
                    <div className="text-xs text-teal-800">تحقيق هدف مبيعات الشركة</div>
                    <div className="text-2xl font-bold font-mono tabular-nums text-teal-900 mt-1" dir="ltr">
                      {data.salesPerformance.companySellingProgressPercent}%
                    </div>
                    <div className="text-[11px] font-mono text-teal-800 mt-1" dir="ltr">
                      Target: {formatMoney(data.salesPerformance.companyTargetSellingMinor, currency)}
                    </div>
                  </div>
                </div>

                {/* 6-Month Sales vs Target Chart */}
                <div className="border border-slate-200 rounded-lg p-4 bg-white">
                  <h4 className="text-sm font-bold text-slate-900 mb-3">
                    الأداء البيعي لآخر 6 أشهر: المبيعات الفعلية مقابل الهدف ({currency})
                  </h4>
                  <div className="w-full h-60" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={data.salesPerformance.sixMonthSeries.map((pt) => ({
                          name: pt.monthLabel,
                          actual: Math.round(pt.sellingMinor / 100),
                          target: Math.round(pt.targetSellingMinor / 100),
                        }))}
                        margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={48} />
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: '12px', direction: 'rtl' }} />
                        <Bar dataKey="actual" name="المبيعات الفعلية" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                        <Bar dataKey="target" name="الهدف الشهري" fill="#94a3b8" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Agent Progress & Set Target Form */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
                  {canManageAccounting && (
                    <form onSubmit={handleSaveTarget} className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 no-print">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        <Target className="w-4 h-4 text-teal-700" />
                        <span>تحديد الأهداف الشهرية</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">الشهر</label>
                          <input
                            type="month"
                            value={targetMonth}
                            onChange={(e) => setTargetMonth(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">النطاق</label>
                          <select
                            value={targetUserId}
                            onChange={(e) => setTargetUserId(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                          >
                            <option value="">إجمالي الشركة</option>
                            {users.filter((u) => u.isActive).map((u) => (
                              <option key={u.id} value={u.id}>{u.fullName}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">هدف المبيعات ({currency})</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={targetSellingAmount}
                            onChange={(e) => setTargetSellingAmount(e.target.value)}
                            placeholder="40000"
                            className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">هدف الربح ({currency})</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={targetProfitAmount}
                            onChange={(e) => setTargetProfitAmount(e.target.value)}
                            placeholder="8000"
                            className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                            required
                          />
                        </div>
                      </div>
                      {targetNotice && <div className="text-xs text-teal-800">{targetNotice}</div>}
                      {targetError && <div className="text-xs text-red-700">{targetError}</div>}
                      <button
                        type="submit"
                        disabled={targetSaving}
                        className="w-full py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                      >
                        {targetSaving ? 'جاري الحفظ...' : 'حفظ الهدف الشهري'}
                      </button>
                    </form>
                  )}

                  <div className={`${canManageAccounting ? 'lg:col-span-2' : 'lg:col-span-3'} overflow-x-auto border border-slate-200 rounded-lg`}>
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="text-right font-semibold px-4 py-2.5">الموظف</th>
                          <th className="text-left font-semibold px-3 py-2.5">المحقق</th>
                          <th className="text-left font-semibold px-3 py-2.5">الهدف الشهري</th>
                          <th className="text-left font-semibold px-4 py-2.5">نسبة الإنجاز</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.salesPerformance.agentProgress.map((ap) => (
                          <tr key={ap.userId}>
                            <td className="px-4 py-2.5 font-medium text-slate-900">{ap.fullName}</td>
                            <td className="px-3 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                              {formatMoney(ap.actualSellingMinor, currency)}
                            </td>
                            <td className="px-3 py-2.5 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                              {ap.targetSellingMinor > 0 ? formatMoney(ap.targetSellingMinor, currency) : 'غير محدد'}
                            </td>
                            <td className="px-4 py-2.5 text-left font-mono font-bold text-teal-700" dir="ltr">
                              {ap.targetSellingMinor > 0 ? `${ap.achievementPercent}%` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            <div className="border border-slate-200 rounded-lg p-4 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    التوزيع اليومي للحجوزات المكتملة مقابل الملغاة ({monthlyAnalytics.monthLabel})
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    مقارنة يومية لعدد الحجوزات المكتملة والملغاة خلال الشهر الحالي
                  </p>
                </div>
                <div className="text-xs text-slate-500">
                  الحجوزات النشطة المؤكدة: <strong className="font-mono text-slate-800">{monthlyAnalytics.activeConfirmedCount}</strong>
                  {' · '}
                  عروض الأسعار: <strong className="font-mono text-slate-800">{monthlyAnalytics.draftCount}</strong>
                </div>
              </div>

              <div className="w-full h-64" dir="ltr" data-testid="recharts-bookings-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyAnalytics.dailySeries}
                    margin={{ top: 12, right: 16, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      width={32}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        borderColor: '#cbd5e1',
                        borderRadius: '8px',
                        fontSize: '12px',
                        direction: 'rtl',
                        textAlign: 'right',
                      }}
                      labelFormatter={(_label, payload) => {
                        const dateIso = payload?.[0]?.payload?.dateIso as string | undefined;
                        return dateIso ? `التاريخ: ${dateIso}` : 'اليوم';
                      }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '12px', paddingTop: '8px', direction: 'rtl' }}
                    />
                    <Bar
                      dataKey="completedCount"
                      name="الحجوزات المكتملة"
                      fill="#0f766e"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                    <Bar
                      dataKey="cancelledCount"
                      name="الحجوزات الملغاة"
                      fill="#dc2626"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {reportTab === 'aging' && <AgingReportPanel report={data.agingReport} currency={currency} />}
        {reportTab === 'cashflow' && <CashFlowForecastPanel forecast={data.cashFlowForecast} currency={currency} />}
        {reportTab === 'payables' && !hideCostAndProfit && (
          <div className="p-6 space-y-5">
            {!data.supplierPayables ? (
              <div className="p-8 text-center text-sm text-slate-500">لا تتوفر بيانات استحقاقات الموردين حالياً.</div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                    <div className="text-xs font-medium text-slate-500">إجمالي المستحق للموردين</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                      {formatMoney(data.supplierPayables.totalPayableMinor, currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">عدد البنود: {data.supplierPayables.itemsCount}</div>
                  </div>
                  <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                    <div className="text-xs font-semibold text-red-700">متأخر عن موعد السداد</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-red-800 mt-1" dir="ltr">
                      {formatMoney(data.supplierPayables.overdueMinor, currency)}
                    </div>
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                    <div className="text-xs font-semibold text-amber-800">مستحق خلال 7 أيام</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-amber-900 mt-1" dir="ltr">
                      {formatMoney(data.supplierPayables.dueSoonMinor, currency)}
                    </div>
                  </div>
                  <div className="bg-teal-50 border border-teal-200 rounded-lg p-4">
                    <div className="text-xs font-semibold text-teal-800">استحقاقات قادمة</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-teal-900 mt-1" dir="ltr">
                      {formatMoney(data.supplierPayables.upcomingMinor, currency)}
                    </div>
                  </div>
                </div>

                {data.supplierPayables.items.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">
                    لا توجد ذمم أو التزامات معلقة للموردين حالياً.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <tr>
                          <th className="text-right font-semibold px-4 py-3">المورد</th>
                          <th className="text-right font-semibold px-3 py-3">المرجع / الحجز</th>
                          <th className="text-right font-semibold px-3 py-3">البيان</th>
                          <th className="text-right font-semibold px-3 py-3">تاريخ الاستحقاق</th>
                          <th className="text-right font-semibold px-3 py-3">الأولوية</th>
                          <th className="text-left font-semibold px-3 py-3">إجمالي الالتزام</th>
                          <th className="text-left font-semibold px-3 py-3">المدفوع</th>
                          <th className="text-left font-semibold px-4 py-3">المتبقي للسداد</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.supplierPayables.items.map((item) => {
                          const urgencyBadge =
                            item.urgency === 'OVERDUE'
                              ? { label: `متأخر (${Math.abs(item.daysUntilDue)} ي)`, cls: 'bg-red-50 text-red-700 border-red-200' }
                              : item.urgency === 'DUE_SOON'
                                ? { label: item.daysUntilDue === 0 ? 'مستحق اليوم' : `خلال ${item.daysUntilDue} ي`, cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                                : { label: `بعد ${item.daysUntilDue} يوم`, cls: 'bg-slate-50 text-slate-700 border-slate-200' };
                          return (
                            <tr key={item.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3 font-semibold text-slate-900">{item.supplierName}</td>
                              <td className="px-3 py-3 font-mono text-xs text-teal-800 whitespace-nowrap" dir="ltr">{item.referenceNumber}</td>
                              <td className="px-3 py-3 text-slate-700 max-w-xs truncate">{item.title}</td>
                              <td className="px-3 py-3 font-mono text-xs text-slate-700 whitespace-nowrap" dir="ltr">{item.dueDate}</td>
                              <td className="px-3 py-3 text-xs whitespace-nowrap">
                                <span className={`inline-block px-2 py-0.5 rounded border font-semibold whitespace-nowrap ${urgencyBadge.cls}`}>
                                  {urgencyBadge.label}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-700 whitespace-nowrap" dir="ltr">
                                {formatMoney(item.totalObligationMinor, currency)}
                              </td>
                              <td className="px-3 py-3 text-left font-mono tabular-nums text-emerald-700 whitespace-nowrap" dir="ltr">
                                {formatMoney(item.paidMinor, currency)}
                              </td>
                              <td className="px-4 py-3 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap" dir="ltr">
                                {formatMoney(item.remainingMinor, currency)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {reportTab === 'suppliers' && (
          <SupplierDestinationAnalyticsPanel
            suppliers={data.supplierAnalytics}
            destinations={data.destinationAnalytics}
            currency={currency}
          />
        )}

        {reportTab === 'trial' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-5 py-3">الرمز</th>
                  <th className="text-right font-semibold px-4 py-3">اسم الحساب</th>
                  <th className="text-left font-semibold px-4 py-3">إجمالي المدين</th>
                  <th className="text-left font-semibold px-4 py-3">إجمالي الدائن</th>
                  <th className="text-left font-semibold px-5 py-3">صافي الرصيد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.trialBalance.map((row) => (
                  <tr key={row.accountId}>
                    <td className="px-5 py-3 font-mono text-slate-600">{row.code}</td>
                    <td className="px-4 py-3 text-slate-900 font-medium">{row.name}</td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(row.totalDebitMinor, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(row.totalCreditMinor, currency)}
                    </td>
                    <td className="px-5 py-3 text-left font-mono font-semibold tabular-nums" dir="ltr">
                      {formatMoney(row.netBalanceMinor, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                <tr>
                  <td colSpan={2} className="px-5 py-3">الإجمالي العام</td>
                  <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                    {formatMoney(totalDebit, currency)}
                  </td>
                  <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                    {formatMoney(totalCredit, currency)}
                  </td>
                  <td className="px-5 py-3 text-left font-mono tabular-nums" dir="ltr">
                    {formatMoney(totalDebit - totalCredit, currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {reportTab === 'income' && (
          <div className="p-6 space-y-6">
            <div>
              <h4 className="text-sm font-bold text-slate-900 mb-3">الإيرادات</h4>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {data.incomeStatement.revenues.map((r) => (
                  <div key={r.accountId} className="flex justify-between px-4 py-2.5 text-sm">
                    <span>{r.code} — {r.name}</span>
                    <span className="font-mono font-semibold tabular-nums" dir="ltr">
                      {formatMoney(r.netBalanceMinor, currency)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between px-4 py-2.5 text-sm font-bold bg-slate-50">
                  <span>إجمالي الإيرادات</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    {formatMoney(data.incomeStatement.totalRevenueMinor, currency)}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-bold text-slate-900 mb-3">المصروفات والتكاليف</h4>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {data.incomeStatement.expenses.map((r) => (
                  <div key={r.accountId} className="flex justify-between px-4 py-2.5 text-sm">
                    <span>{r.code} — {r.name}</span>
                    <span className="font-mono font-semibold tabular-nums" dir="ltr">
                      {formatMoney(r.netBalanceMinor, currency)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between px-4 py-2.5 text-sm font-bold bg-slate-50">
                  <span>إجمالي المصروفات</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    {formatMoney(data.incomeStatement.totalExpenseMinor, currency)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-between items-center p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <span className="text-base font-bold text-slate-900">صافي الربح / الخسارة</span>
              <span
                className={`text-xl font-bold font-mono tabular-nums ${
                  data.incomeStatement.netProfitMinor >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
                dir="ltr"
              >
                {formatMoney(data.incomeStatement.netProfitMinor, currency)}
              </span>
            </div>
          </div>
        )}

        {reportTab === 'balance' && (
          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h4 className="text-sm font-bold text-slate-900">الأصول</h4>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {data.balanceSheet.assets.map((r) => (
                  <div key={r.accountId} className="flex justify-between px-4 py-2.5 text-sm">
                    <span>{r.name}</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatMoney(r.netBalanceMinor, currency)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between px-4 py-3 text-sm font-bold bg-slate-50">
                  <span>إجمالي الأصول</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    {formatMoney(data.balanceSheet.totalAssetsMinor, currency)}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="text-sm font-bold text-slate-900">الالتزامات وحقوق الملكية</h4>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {data.balanceSheet.liabilities.map((r) => (
                  <div key={r.accountId} className="flex justify-between px-4 py-2.5 text-sm">
                    <span>{r.name}</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatMoney(r.netBalanceMinor, currency)}
                    </span>
                  </div>
                ))}
                {data.balanceSheet.equity.map((r) => (
                  <div key={r.accountId} className="flex justify-between px-4 py-2.5 text-sm">
                    <span>{r.name}</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatMoney(r.netBalanceMinor, currency)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between px-4 py-2.5 text-sm">
                  <span>أرباح الفترة الحالية</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    {formatMoney(data.balanceSheet.currentPeriodNetProfitMinor, currency)}
                  </span>
                </div>
                <div className="flex justify-between px-4 py-3 text-sm font-bold bg-slate-50">
                  <span>إجمالي الالتزامات وحقوق الملكية</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    {formatMoney(data.balanceSheet.totalLiabilitiesAndEquityMinor, currency)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {reportTab === 'vat' && data.vatReturn && (
          <div className="p-6 space-y-6">
            {vatNotice && (
              <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-2.5 no-print">
                {vatNotice}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">ضريبة المخرجات المرحلة (حساب 2102)</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                  {formatMoney(data.vatReturn.ledgerOutputVatMinor, currency)}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">ضريبة المدخلات القابلة للخصم (حساب 1105)</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
                  {formatMoney(data.vatReturn.ledgerInputVatMinor, currency)}
                </div>
              </div>
              <div className="bg-teal-50 border border-teal-200 rounded-lg p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-teal-800">
                    {data.vatReturn.netVatPayableMinor >= 0 ? 'صافي الضريبة المستحقة للسداد' : 'رصيد ضريبي دائن (استرداد)'}
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-teal-900 mt-1" dir="ltr">
                    {formatMoney(Math.abs(data.vatReturn.netVatPayableMinor), currency)}
                  </div>
                </div>
                {canManageAccounting && (data.vatReturn.ledgerOutputVatMinor > 0 || data.vatReturn.ledgerInputVatMinor > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setVatError(null);
                      setShowVatModal(true);
                    }}
                    className="no-print px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shrink-0 cursor-pointer"
                  >
                    تسوية وترحيل الفترة
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-semibold px-4 py-3">البند الضريبي</th>
                    <th className="text-left font-semibold px-4 py-3">المبلغ الخاضع / الأساس ({currency})</th>
                    <th className="text-left font-semibold px-4 py-3">قيمة الضريبة ({currency})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-slate-900">المبيعات الخاضعة للنسبة الأساسية</td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(data.vatReturn.standardSalesTaxableMinor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-left font-mono font-semibold tabular-nums text-slate-900" dir="ltr">
                      {formatMoney(data.vatReturn.standardSalesVatMinor, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-slate-900">مبيعات خاضعة لضريبة هامش الربح (Margin VAT)</td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(data.vatReturn.marginSalesBaseMinor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-left font-mono font-semibold tabular-nums text-slate-900" dir="ltr">
                      {formatMoney(data.vatReturn.marginSalesVatMinor, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-slate-900">المبيعات الصفرية / المعفاة (طيران دولي وتأشيرات)</td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(data.vatReturn.zeroRatedOrExemptSalesMinor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-left font-mono text-slate-500" dir="ltr">
                      {formatMoney(0, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-red-700">مرتجعات وإشعارات دائنة للمبيعات</td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums text-red-700" dir="ltr">
                      -{formatMoney(data.vatReturn.salesReturnsTaxableMinor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-left font-mono font-semibold tabular-nums text-red-700" dir="ltr">
                      -{formatMoney(data.vatReturn.salesReturnsVatMinor, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-slate-900">المشتريات الخاضعة لضريبة المدخلات</td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(data.vatReturn.purchasesTaxableMinor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-left font-mono font-semibold tabular-nums text-emerald-700" dir="ltr">
                      {formatMoney(data.vatReturn.purchasesInputVatMinor, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-slate-700">مرتجعات المشتريات</td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                      -{formatMoney(data.vatReturn.purchaseReturnsTaxableMinor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                      -{formatMoney(data.vatReturn.purchaseReturnsVatMinor, currency)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {showVatModal && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="تسوية وترحيل إقرار ضريبة القيمة المضافة"
                className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print"
              >
                <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                    <h3 className="text-base font-bold text-slate-900">تسوية وترحيل ضريبة الفترة (VAT)</h3>
                    <button
                      type="button"
                      onClick={() => setShowVatModal(false)}
                      aria-label="إغلاق"
                      className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <form onSubmit={handleSettleVatSubmit} className="space-y-3">
                    <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                      <div className="flex justify-between">
                        <span>مخرجات (2102):</span>
                        <strong className="font-mono" dir="ltr">{formatMoney(data.vatReturn.ledgerOutputVatMinor, currency)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>مدخلات (1105):</span>
                        <strong className="font-mono" dir="ltr">{formatMoney(data.vatReturn.ledgerInputVatMinor, currency)}</strong>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-slate-200 font-bold text-teal-900">
                        <span>الصافي للتسوية:</span>
                        <span className="font-mono" dir="ltr">{formatMoney(data.vatReturn.netVatPayableMinor, currency)}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ التسوية</label>
                        <input
                          type="date"
                          value={vatSettleDate}
                          onChange={(e) => setVatSettleDate(e.target.value)}
                          className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">حساب السداد / التحصيل</label>
                        <select
                          value={vatPayAccount}
                          onChange={(e) => setVatPayAccount(e.target.value)}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        >
                          {cashBankAccounts.map((a) => (
                            <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات الإقرار (اختياري)</label>
                      <input
                        type="text"
                        value={vatNotes}
                        onChange={(e) => setVatNotes(e.target.value)}
                        placeholder="إقرار الربع الحالي..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>

                    {vatError && (
                      <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{vatError}</div>
                    )}

                    <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => setShowVatModal(false)}
                        className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="submit"
                        disabled={vatSaving}
                        className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                      >
                        {vatSaving ? 'جاري الترحيل...' : 'تأكيد تسوية الضريبة'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {reportTab === 'profitability' && (
          <div className="overflow-x-auto">
            {data.serviceProfitability.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد حجوزات مؤكدة أو مكتملة لعرض ربحية الخدمات بعد.
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-semibold px-5 py-3">نوع الخدمة</th>
                    <th className="text-right font-semibold px-4 py-3">عدد الحجوزات</th>
                    <th className="text-left font-semibold px-4 py-3">تكلفة الموردين</th>
                    <th className="text-left font-semibold px-4 py-3">صافي المبيعات</th>
                    <th className="text-left font-semibold px-4 py-3">الضريبة</th>
                    <th className="text-left font-semibold px-4 py-3">صافي الربح / العمولة</th>
                    <th className="text-left font-semibold px-5 py-3">نسبة الهامش</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.serviceProfitability.map((row) => {
                    const marginPct =
                      row.totalSellingMinor > 0
                        ? ((row.totalProfitMinor / row.totalSellingMinor) * 100).toFixed(1)
                        : '0.0';
                    return (
                      <tr key={row.serviceType}>
                        <td className="px-5 py-3 font-medium text-slate-900">
                          {SERVICE_NAMES[row.serviceType] || row.serviceType}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-700">{row.bookingsCount}</td>
                        <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                          {formatMoney(row.totalCostMinor, currency)}
                        </td>
                        <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                          {formatMoney(row.totalSellingMinor, currency)}
                        </td>
                        <td className="px-4 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                          {formatMoney(row.totalTaxMinor, currency)}
                        </td>
                        <td className="px-4 py-3 text-left font-mono font-semibold tabular-nums text-emerald-700" dir="ltr">
                          {formatMoney(row.totalProfitMinor, currency)}
                        </td>
                        <td className="px-5 py-3 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                          {marginPct}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <tr>
                    <td className="px-5 py-3">الإجمالي العام</td>
                    <td className="px-4 py-3 font-mono tabular-nums">{profTotals.count}</td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(profTotals.cost, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(profTotals.selling, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(profTotals.tax, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                      {formatMoney(profTotals.profit, currency)}
                    </td>
                    <td className="px-5 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {profTotals.selling > 0
                        ? `${((profTotals.profit / profTotals.selling) * 100).toFixed(1)}%`
                        : '0.0%'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        )}

        {reportTab === 'commissions' && (
          <div className="p-6 space-y-5">
            {payoutNotice && (
              <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-2.5">
                {payoutNotice}
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              {data.agentCommissions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  لا توجد حجوزات مرتبطة بموظفي مبيعات لحساب العمولات بعد.
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-4 py-3">الموظف</th>
                      <th className="text-right font-semibold px-3 py-3">النسبة</th>
                      <th className="text-right font-semibold px-3 py-3">الحجوزات</th>
                      <th className="text-left font-semibold px-3 py-3">المبيعات</th>
                      <th className="text-left font-semibold px-3 py-3">العمولة المستحقة</th>
                      <th className="text-left font-semibold px-3 py-3">المصروف</th>
                      <th className="text-left font-semibold px-3 py-3">المتبقي</th>
                      {canManageAccounting && <th className="text-left font-semibold px-4 py-3">صرف</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.agentCommissions.map((row) => {
                      const paid = row.paidCommissionMinor ?? 0;
                      const unpaid = row.unpaidCommissionMinor ?? Math.max(0, row.totalCommissionMinor - paid);
                      return (
                        <tr key={row.userId}>
                          <td className="px-4 py-3 font-medium text-slate-900">
                            <div>{row.fullName}</div>
                            <div className="text-[11px] font-mono text-slate-400" dir="ltr">{row.username}</div>
                          </td>
                          <td className="px-3 py-3 font-mono tabular-nums text-slate-700" dir="ltr">
                            {row.commissionPercent}%
                          </td>
                          <td className="px-3 py-3 font-mono tabular-nums text-slate-700">
                            {row.bookingsCount}
                          </td>
                          <td className="px-3 py-3 text-left font-mono tabular-nums" dir="ltr">
                            {formatMoney(row.totalSellingMinor, currency)}
                          </td>
                          <td className="px-3 py-3 text-left font-mono font-semibold tabular-nums text-teal-700" dir="ltr">
                            {formatMoney(row.totalCommissionMinor, currency)}
                          </td>
                          <td className="px-3 py-3 text-left font-mono tabular-nums text-slate-600" dir="ltr">
                            {formatMoney(paid, currency)}
                          </td>
                          <td className="px-3 py-3 text-left font-mono font-bold tabular-nums text-amber-700" dir="ltr">
                            {formatMoney(unpaid, currency)}
                          </td>
                          {canManageAccounting && (
                            <td className="px-4 py-3 text-left whitespace-nowrap">
                              {unpaid > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayoutAgent(row);
                                    setPayoutAmount(formatPlainDecimal(unpaid));
                                    setPayoutError(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded cursor-pointer"
                                >
                                  <Wallet className="w-3 h-3" />
                                  <span>صرف العمولة</span>
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {data.commissionPayouts && data.commissionPayouts.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-bold text-slate-900">سجل دفعات العمولات المصروفة</h4>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="text-right font-semibold px-4 py-2.5">المرجع</th>
                        <th className="text-right font-semibold px-3 py-2.5">الموظف</th>
                        <th className="text-right font-semibold px-3 py-2.5">التاريخ / الفترة</th>
                        <th className="text-right font-semibold px-3 py-2.5">حساب الصرف</th>
                        <th className="text-left font-semibold px-4 py-2.5">المبلغ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.commissionPayouts.map((cp) => (
                        <tr key={cp.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{cp.payoutNumber}</td>
                          <td className="px-3 py-2.5 text-slate-800">{cp.userName}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-600" dir="ltr">{cp.payoutDate} ({cp.periodMonth})</td>
                          <td className="px-3 py-2.5 font-mono text-slate-600">{cp.paymentAccountCode}</td>
                          <td className="px-4 py-2.5 text-left font-mono font-bold text-slate-900" dir="ltr">
                            {formatMoney(cp.amountMinor, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Commission Payout Modal */}
        {payoutAgent && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`صرف عمولة الموظف ${payoutAgent.fullName}`}
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print"
          >
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <h3 className="text-base font-bold text-slate-900">صرف عمولة: {payoutAgent.fullName}</h3>
                <button
                  type="button"
                  onClick={() => setPayoutAgent(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handlePayCommission} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">المبلغ المصروف ({currency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={payoutAmount}
                    onChange={(e) => setPayoutAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">حساب الصرف</label>
                    <select
                      value={payoutAccountCode}
                      onChange={(e) => setPayoutAccountCode(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {cashBankAccounts.map((a) => (
                        <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ الصرف</label>
                    <input
                      type="date"
                      value={payoutDate}
                      onChange={(e) => setPayoutDate(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات (اختياري)</label>
                  <input
                    type="text"
                    value={payoutNotes}
                    onChange={(e) => setPayoutNotes(e.target.value)}
                    placeholder="تسوية عمولات الشهر..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                {payoutError && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{payoutError}</div>}
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setPayoutAgent(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={payoutSaving}
                    className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    {payoutSaving ? 'جاري الترحيل...' : 'تأكيد صرف العمولة'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {reportTab === 'party' && (
          <div className="p-6 space-y-4">
            <div className="flex items-center gap-3 no-print">
              <label htmlFor="report-party-select" className="text-sm font-medium text-slate-700">
                اختر العميل أو المورد:
              </label>
              <select
                id="report-party-select"
                value={selectedPartyId ?? ''}
                onChange={(e) => onChangePartyId(Number(e.target.value))}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {data.partyStatement ? (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right px-4 py-2.5">التاريخ</th>
                      <th className="text-right px-4 py-2.5">المرجع</th>
                      <th className="text-right px-4 py-2.5">البيان</th>
                      <th className="text-left px-4 py-2.5">مدين</th>
                      <th className="text-left px-4 py-2.5">دائن</th>
                      <th className="text-left px-4 py-2.5">الرصيد التراكمي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.partyStatement.rows.map((row, i) => (
                      <tr key={i}>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{row.date}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{row.reference}</td>
                        <td className="px-4 py-2.5 text-slate-900">{row.description}</td>
                        <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                          {row.debitMinor > 0 ? formatMoney(row.debitMinor, currency) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-left font-mono tabular-nums" dir="ltr">
                          {row.creditMinor > 0 ? formatMoney(row.creditMinor, currency) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-left font-mono font-semibold tabular-nums" dir="ltr">
                          {formatMoney(row.runningBalanceMinor, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-sm text-slate-500">لا توجد حركات مسجلة لهذا الطرف.</div>
            )}
          </div>
        )}
        {reportTab === 'closing' && (
          <div className="p-6 space-y-6" data-testid="daily-cash-closing">
            <div className="flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-3">
                <label htmlFor="closing-date-input" className="text-sm font-medium text-slate-700">
                  تاريخ الإغلاق اليومي:
                </label>
                <input
                  id="closing-date-input"
                  type="date"
                  value={closingDate}
                  onChange={(e) => {
                    if (e.target.value) onChangeClosingDate(e.target.value);
                  }}
                  className="px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <span className="text-xs text-slate-500">
                تُحسب الأرصدة من واقع القيود المرحلة حتى نهاية يوم <strong className="font-mono" dir="ltr">{data.dailyCashClosing.dateIso}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">الرصيد الافتتاحي لليوم</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                  {formatMoney(data.dailyCashClosing.totalOpeningMinor, currency)}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">إجمالي المقبوضات / الوارد</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1" dir="ltr">
                  +{formatMoney(data.dailyCashClosing.totalInflowsMinor, currency)}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">إجمالي المدفوعات / الصادر</div>
                <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1" dir="ltr">
                  -{formatMoney(data.dailyCashClosing.totalOutflowsMinor, currency)}
                </div>
              </div>
              <div className="bg-teal-50 border border-teal-200 rounded-lg p-4">
                <div className="text-xs font-medium text-teal-800">صافي رصيد الإغلاق الفعلي</div>
                <div className="text-xl font-bold font-mono tabular-nums text-teal-900 mt-1" dir="ltr">
                  {formatMoney(data.dailyCashClosing.totalClosingMinor, currency)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-semibold px-4 py-3">الرمز</th>
                    <th className="text-right font-semibold px-4 py-3">الصندوق / الحساب البنكي</th>
                    <th className="text-left font-semibold px-4 py-3">رصيد افتتاحي</th>
                    <th className="text-left font-semibold px-4 py-3">الوارد اليومي</th>
                    <th className="text-left font-semibold px-4 py-3">الصادر اليومي</th>
                    <th className="text-left font-semibold px-4 py-3">رصيد الإغلاق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.dailyCashClosing.accounts.map((acc) => (
                    <tr key={acc.accountId}>
                      <td className="px-4 py-3 font-mono text-slate-600">{acc.code}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{acc.name}</td>
                      <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                        {formatMoney(acc.openingBalanceMinor, currency)}
                      </td>
                      <td className="px-4 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                        {formatMoney(acc.inflowsMinor, currency)}
                      </td>
                      <td className="px-4 py-3 text-left font-mono tabular-nums text-red-700" dir="ltr">
                        {formatMoney(acc.outflowsMinor, currency)}
                      </td>
                      <td className="px-4 py-3 text-left font-mono font-bold tabular-nums text-slate-900" dir="ltr">
                        {formatMoney(acc.closingBalanceMinor, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <tr>
                    <td colSpan={2} className="px-4 py-3">الإجمالي العام للخزائن والبنوك</td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums" dir="ltr">
                      {formatMoney(data.dailyCashClosing.totalOpeningMinor, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                      {formatMoney(data.dailyCashClosing.totalInflowsMinor, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums text-red-700" dir="ltr">
                      {formatMoney(data.dailyCashClosing.totalOutflowsMinor, currency)}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums text-teal-900" dir="ltr">
                      {formatMoney(data.dailyCashClosing.totalClosingMinor, currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
            <div className="hidden print:block px-6 pb-6 relative z-10">
              <PrintDocumentFooter settings={data.settings} designOverride={reportDesign} documentType="report" />
            </div>
          </div>
        );
      })()}
    </div>
  );
}
