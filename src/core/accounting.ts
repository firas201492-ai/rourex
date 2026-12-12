import type {
  Account,
  AgentCommissionRow,
  BalanceSheetReport,
  Booking,
  BookingPaxPricing,
  BookingServiceDetails,
  BookingServiceItemInput,
  BookingServiceType,
  BookingTaxMode,
  CommissionPayout,
  DailyCashClosingAccountRow,
  DailyCashClosingReport,
  FlightServiceDetails,
  HotelServiceDetails,
  IncomeStatementReport,
  Invoice,
  InvoiceLineInput,
  InvoiceType,
  JournalEntry,
  JournalLineInput,
  MonthlyBookingAnalytics,
  MonthlyBookingDayPoint,
  OutboxMessage,
  OverdueInvoiceReminderSuggestion,
  OverdueInvoiceReminderUrgency,
  PackageServiceDetails,
  Party,
  PartyStatementRow,
  PaymentMethod,
  SellingCurrency,
  ServiceProfitabilityRow,
  SupplierCurrency,
  TransferServiceDetails,
  TravelAlert,
  TrialBalanceRow,
  User,
  VisaServiceDetails,
  VoucherType,
} from './types';
import { formatDigitsForUi } from './uiPreferences.ts';

export const MINOR_UNIT_SCALE = 100;

export function toMinorUnits(amount: number | string): number {
  const num = typeof amount === 'string' ? Number(amount.trim()) : amount;
  if (!Number.isFinite(num)) {
    throw new Error('قيمة مالية غير صالحة');
  }
  return Math.round((num + Number.EPSILON) * MINOR_UNIT_SCALE);
}

export function fromMinorUnits(minor: number): number {
  return minor / MINOR_UNIT_SCALE;
}

export function formatMoney(minor: number, currencyCode = 'USD'): string {
  const value = fromMinorUnits(minor);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  return formatDigitsForUi(`${formatted} ${currencyCode}`);
}

export function formatPlainDecimal(minor: number): string {
  return (minor / MINOR_UNIT_SCALE).toFixed(2);
}

export interface ComputedBookingPricing {
  costMinor: number;
  sellingMinor: number;
  taxMinor: number;
  totalSellingMinor: number;
  profitMinor: number;
}

export function calculateBookingPricing(params: {
  costMinor: number;
  sellingMinor: number;
  taxRatePercent: number;
  taxMode?: BookingTaxMode;
}): ComputedBookingPricing {
  const { costMinor, sellingMinor, taxRatePercent, taxMode = 'FULL_SELLING' } = params;
  if (!Number.isInteger(costMinor) || costMinor < 0) {
    throw new Error('تكلفة المورد غير صالحة');
  }
  if (!Number.isInteger(sellingMinor) || sellingMinor <= 0) {
    throw new Error('سعر البيع للعميل يجب أن يكون أكبر من صفر');
  }
  if (!Number.isFinite(taxRatePercent) || taxRatePercent < 0 || taxRatePercent > 100) {
    throw new Error('نسبة الضريبة غير صالحة');
  }

  const profitMinor = sellingMinor - costMinor;
  const taxableBaseMinor = taxMode === 'PROFIT_MARGIN' ? Math.max(0, profitMinor) : sellingMinor;
  const taxMinor = Math.round((taxableBaseMinor * taxRatePercent) / 100);
  const totalSellingMinor = sellingMinor + taxMinor;

  return {
    costMinor,
    sellingMinor,
    taxMinor,
    totalSellingMinor,
    profitMinor,
  };
}

export function calculatePaxPricingTotal(pax: BookingPaxPricing): {
  totalPassengers: number;
  totalMinor: number;
} {
  const adultsCount = Math.max(0, Math.floor(Number(pax.adultsCount || 0)));
  const childrenCount = Math.max(0, Math.floor(Number(pax.childrenCount || 0)));
  const infantsCount = Math.max(0, Math.floor(Number(pax.infantsCount || 0)));
  const adultUnitMinor = Math.max(0, Math.round(Number(pax.adultUnitMinor || 0)));
  const childUnitMinor = Math.max(0, Math.round(Number(pax.childUnitMinor || 0)));
  const infantUnitMinor = Math.max(0, Math.round(Number(pax.infantUnitMinor || 0)));

  return {
    totalPassengers: adultsCount + childrenCount + infantsCount,
    totalMinor:
      adultsCount * adultUnitMinor +
      childrenCount * childUnitMinor +
      infantsCount * infantUnitMinor,
  };
}

export interface BookingAccountIds {
  customerAccountId: number;
  supplierAccountId: number | null;
  revenueAccountId: number;
  costAccountId: number;
  vatOutputAccountId: number;
}

export function buildBookingJournalLines(params: {
  bookingNumber: string;
  title: string;
  costMinor: number;
  sellingMinor: number;
  taxMinor: number;
  totalSellingMinor: number;
  accounts: BookingAccountIds;
}): JournalLineInput[] {
  const { bookingNumber, title, costMinor, sellingMinor, taxMinor, totalSellingMinor, accounts } = params;

  const lines: JournalLineInput[] = [
    {
      accountId: accounts.customerAccountId,
      debitMinor: totalSellingMinor,
      creditMinor: 0,
      memo: `استحقاق حجز ${bookingNumber} — ${title}`,
    },
    {
      accountId: accounts.revenueAccountId,
      debitMinor: 0,
      creditMinor: sellingMinor,
      memo: `إيراد حجز سياحي ${bookingNumber}`,
    },
  ];

  if (taxMinor > 0) {
    lines.push({
      accountId: accounts.vatOutputAccountId,
      debitMinor: 0,
      creditMinor: taxMinor,
      memo: `ضريبة مخرجات حجز ${bookingNumber}`,
    });
  }

  if (costMinor > 0 && accounts.supplierAccountId) {
    lines.push({
      accountId: accounts.costAccountId,
      debitMinor: costMinor,
      creditMinor: 0,
      memo: `تكلفة مورد حجز ${bookingNumber}`,
    });
    lines.push({
      accountId: accounts.supplierAccountId,
      debitMinor: 0,
      creditMinor: costMinor,
      memo: `مستحق للمورد عن حجز ${bookingNumber}`,
    });
  }

  validateJournalLines(lines);
  return lines;
}

export function computeServiceProfitability(bookings: Booking[]): ServiceProfitabilityRow[] {
  const serviceTypes: BookingServiceType[] = ['FLIGHT', 'HOTEL', 'PACKAGE', 'VISA', 'TRANSFER'];
  const map = new Map<BookingServiceType, ServiceProfitabilityRow>();

  for (const st of serviceTypes) {
    map.set(st, {
      serviceType: st,
      bookingsCount: 0,
      totalCostMinor: 0,
      totalSellingMinor: 0,
      totalTaxMinor: 0,
      totalProfitMinor: 0,
    });
  }

  for (const b of bookings) {
    if (b.status === 'CANCELLED' || b.status === 'DRAFT') continue;
    const row = map.get(b.serviceType);
    if (!row) continue;
    row.bookingsCount += 1;
    row.totalCostMinor += b.costMinor;
    row.totalSellingMinor += b.sellingMinor;
    row.totalTaxMinor += b.taxMinor;
    row.totalProfitMinor += b.profitMinor;
  }

  return Array.from(map.values());
}

export interface ComputedInvoiceItem {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  taxRatePercent: number;
  lineSubtotalMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
}

export interface ComputedInvoiceTotals {
  items: ComputedInvoiceItem[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export function calculateInvoiceTotals(lines: InvoiceLineInput[]): ComputedInvoiceTotals {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('يجب إضافة بند واحد على الأقل في الفاتورة');
  }

  let subtotalMinor = 0;
  let discountMinor = 0;
  let taxMinor = 0;

  const computedItems: ComputedInvoiceItem[] = lines.map((line, index) => {
    const desc = line.description?.trim();
    if (!desc) {
      throw new Error(`وصف البند رقم ${index + 1} مطلوب`);
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new Error(`الكمية في البند "${desc}" يجب أن تكون أكبر من صفر`);
    }
    if (!Number.isInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) {
      throw new Error(`السعر في البند "${desc}" غير صالح`);
    }
    if (!Number.isInteger(line.discountMinor) || line.discountMinor < 0) {
      throw new Error(`الخصم في البند "${desc}" غير صالح`);
    }
    if (!Number.isFinite(line.taxRatePercent) || line.taxRatePercent < 0 || line.taxRatePercent > 100) {
      throw new Error(`نسبة الضريبة في البند "${desc}" غير صالحة`);
    }

    const grossMinor = Math.round(line.quantity * line.unitPriceMinor);
    if (line.discountMinor > grossMinor) {
      throw new Error(`الخصم في البند "${desc}" يتجاوز إجمالي البند`);
    }

    const netLineMinor = grossMinor - line.discountMinor;
    const lineTax = Math.round((netLineMinor * line.taxRatePercent) / 100);
    const lineTotal = netLineMinor + lineTax;

    subtotalMinor += grossMinor;
    discountMinor += line.discountMinor;
    taxMinor += lineTax;

    return {
      description: desc,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      discountMinor: line.discountMinor,
      taxRatePercent: line.taxRatePercent,
      lineSubtotalMinor: netLineMinor,
      lineTaxMinor: lineTax,
      lineTotalMinor: lineTotal,
    };
  });

  const totalMinor = subtotalMinor - discountMinor + taxMinor;
  return {
    items: computedItems,
    subtotalMinor,
    discountMinor,
    taxMinor,
    totalMinor,
  };
}

export function validateJournalLines(lines: JournalLineInput[]): {
  totalDebitMinor: number;
  totalCreditMinor: number;
} {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new Error('القيد المحاسبي يجب أن يحتوي على طرفين على الأقل (مدين ودائن)');
  }

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;

  for (const line of lines) {
    if (!Number.isInteger(line.accountId) || line.accountId <= 0) {
      throw new Error('معرّف الحساب غير صالح في أحد أطراف القيد');
    }
    if (!Number.isInteger(line.debitMinor) || line.debitMinor < 0) {
      throw new Error('قيمة المدين يجب أن تكون عدداً صحيحاً غير سالب');
    }
    if (!Number.isInteger(line.creditMinor) || line.creditMinor < 0) {
      throw new Error('قيمة الدائن يجب أن تكون عدداً صحيحاً غير سالب');
    }
    if (line.debitMinor > 0 && line.creditMinor > 0) {
      throw new Error('لا يمكن أن يحتوي السطر الواحد على مدين ودائن معاً');
    }
    if (line.debitMinor === 0 && line.creditMinor === 0) {
      throw new Error('لا يمكن إضافة سطر بقيمة صفر في المدين والدائن');
    }
    totalDebitMinor += line.debitMinor;
    totalCreditMinor += line.creditMinor;
  }

  if (totalDebitMinor <= 0) {
    throw new Error('إجمالي القيد يجب أن يكون أكبر من صفر');
  }
  if (totalDebitMinor !== totalCreditMinor) {
    throw new Error(
      `القيد غير متوازن: المدين (${formatPlainDecimal(totalDebitMinor)}) لا يساوي الدائن (${formatPlainDecimal(totalCreditMinor)})`
    );
  }

  return { totalDebitMinor, totalCreditMinor };
}

export interface InvoiceAccountIds {
  cashAccountId: number;
  bankAccountId: number;
  partyAccountId: number;
  salesAccountId: number;
  purchasesAccountId: number;
  vatOutputAccountId: number;
  vatInputAccountId: number;
}

export function buildInvoiceJournalLines(params: {
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  netBeforeTaxMinor: number;
  taxMinor: number;
  totalMinor: number;
  accounts: InvoiceAccountIds;
  invoiceNumber: string;
}): JournalLineInput[] {
  const { invoiceType, paymentMethod, netBeforeTaxMinor, taxMinor, totalMinor, accounts, invoiceNumber } = params;

  const settlementAccountId =
    paymentMethod === 'CASH'
      ? accounts.cashAccountId
      : paymentMethod === 'BANK'
        ? accounts.bankAccountId
        : accounts.partyAccountId;

  const lines: JournalLineInput[] = [];

  if (invoiceType === 'SALE') {
    lines.push({
      accountId: settlementAccountId,
      debitMinor: totalMinor,
      creditMinor: 0,
      memo: `استحقاق فاتورة مبيعات ${invoiceNumber}`,
    });
    if (netBeforeTaxMinor > 0) {
      lines.push({
        accountId: accounts.salesAccountId,
        debitMinor: 0,
        creditMinor: netBeforeTaxMinor,
        memo: `إيراد مبيعات ${invoiceNumber}`,
      });
    }
    if (taxMinor > 0) {
      lines.push({
        accountId: accounts.vatOutputAccountId,
        debitMinor: 0,
        creditMinor: taxMinor,
        memo: `ضريبة مخرجات ${invoiceNumber}`,
      });
    }
  } else if (invoiceType === 'SALE_RETURN') {
    if (netBeforeTaxMinor > 0) {
      lines.push({
        accountId: accounts.salesAccountId,
        debitMinor: netBeforeTaxMinor,
        creditMinor: 0,
        memo: `مرتجع مبيعات ${invoiceNumber}`,
      });
    }
    if (taxMinor > 0) {
      lines.push({
        accountId: accounts.vatOutputAccountId,
        debitMinor: taxMinor,
        creditMinor: 0,
        memo: `عكس ضريبة مخرجات ${invoiceNumber}`,
      });
    }
    lines.push({
      accountId: settlementAccountId,
      debitMinor: 0,
      creditMinor: totalMinor,
      memo: `تسوية مرتجع مبيعات ${invoiceNumber}`,
    });
  } else if (invoiceType === 'PURCHASE') {
    if (netBeforeTaxMinor > 0) {
      lines.push({
        accountId: accounts.purchasesAccountId,
        debitMinor: netBeforeTaxMinor,
        creditMinor: 0,
        memo: `مشتريات ${invoiceNumber}`,
      });
    }
    if (taxMinor > 0) {
      lines.push({
        accountId: accounts.vatInputAccountId,
        debitMinor: taxMinor,
        creditMinor: 0,
        memo: `ضريبة مدخلات ${invoiceNumber}`,
      });
    }
    lines.push({
      accountId: settlementAccountId,
      debitMinor: 0,
      creditMinor: totalMinor,
      memo: `استحقاق فاتورة مشتريات ${invoiceNumber}`,
    });
  } else if (invoiceType === 'PURCHASE_RETURN') {
    lines.push({
      accountId: settlementAccountId,
      debitMinor: totalMinor,
      creditMinor: 0,
      memo: `تسوية مرتجع مشتريات ${invoiceNumber}`,
    });
    if (netBeforeTaxMinor > 0) {
      lines.push({
        accountId: accounts.purchasesAccountId,
        debitMinor: 0,
        creditMinor: netBeforeTaxMinor,
        memo: `مرتجع مشتريات ${invoiceNumber}`,
      });
    }
    if (taxMinor > 0) {
      lines.push({
        accountId: accounts.vatInputAccountId,
        debitMinor: 0,
        creditMinor: taxMinor,
        memo: `عكس ضريبة مدخلات ${invoiceNumber}`,
      });
    }
  }

  validateJournalLines(lines);
  return lines;
}

export function buildVoucherJournalLines(params: {
  voucherType: VoucherType;
  paymentAccountId: number;
  partyAccountId: number;
  amountMinor: number;
  voucherNumber: string;
  partySettlementMinor?: number;
  gatewayFeeMinor?: number;
  gatewayFeeAccountId?: number;
  fxDiffMinor?: number;
  fxGainAccountId?: number;
  fxLossAccountId?: number;
}): JournalLineInput[] {
  const {
    voucherType,
    paymentAccountId,
    partyAccountId,
    amountMinor,
    voucherNumber,
    partySettlementMinor,
    gatewayFeeMinor = 0,
    gatewayFeeAccountId,
    fxDiffMinor = 0,
    fxGainAccountId,
    fxLossAccountId,
  } = params;

  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new Error('مبلغ السند يجب أن يكون أكبر من صفر');
  }

  const normalizedFee = Math.round(gatewayFeeMinor || 0);
  if (!Number.isInteger(normalizedFee) || normalizedFee < 0) {
    throw new Error('عمولة بوابة الدفع غير صالحة');
  }
  if (normalizedFee > 0 && voucherType !== 'RECEIPT') {
    throw new Error('عمولة بوابة الدفع تُطبق على سندات القبض فقط');
  }
  if (normalizedFee >= amountMinor) {
    throw new Error('عمولة بوابة الدفع يجب أن تكون أقل من مبلغ التحصيل');
  }
  if (normalizedFee > 0 && !gatewayFeeAccountId) {
    throw new Error('حساب مصروف رسوم بوابات الدفع غير محدد');
  }

  const settlementMinor =
    partySettlementMinor !== undefined && Number.isInteger(partySettlementMinor) && partySettlementMinor > 0
      ? partySettlementMinor
      : amountMinor;

  const netBankDebitMinor = amountMinor - normalizedFee;

  const lines: JournalLineInput[] =
    voucherType === 'RECEIPT'
      ? [
          {
            accountId: paymentAccountId,
            debitMinor: netBankDebitMinor,
            creditMinor: 0,
            memo:
              normalizedFee > 0
                ? `صافي تحصيل سند قبض ${voucherNumber} (بعد خصم عمولة الدفع)`
                : `تحصيل سند قبض ${voucherNumber}`,
          },
          ...(normalizedFee > 0 && gatewayFeeAccountId
            ? [
                {
                  accountId: gatewayFeeAccountId,
                  debitMinor: normalizedFee,
                  creditMinor: 0,
                  memo: `رسوم بوابة دفع / تحصيل بطاقة — سند ${voucherNumber}`,
                },
              ]
            : []),
          {
            accountId: partyAccountId,
            debitMinor: 0,
            creditMinor: settlementMinor,
            memo: `سداد عميل - سند ${voucherNumber}`,
          },
        ]
      : [
          {
            accountId: partyAccountId,
            debitMinor: settlementMinor,
            creditMinor: 0,
            memo: `سداد لمورد - سند صرف ${voucherNumber}`,
          },
          {
            accountId: paymentAccountId,
            debitMinor: 0,
            creditMinor: amountMinor,
            memo: `صرف نقدي/بنكي - سند ${voucherNumber}`,
          },
        ];

  if (fxDiffMinor !== 0) {
    if (fxDiffMinor > 0) {
      if (!fxGainAccountId) {
        throw new Error('حساب أرباح فروق العملة غير محدد');
      }
      lines.push({
        accountId: fxGainAccountId,
        debitMinor: 0,
        creditMinor: fxDiffMinor,
        memo: `أرباح فروق عملة - سند ${voucherNumber}`,
      });
    } else {
      if (!fxLossAccountId) {
        throw new Error('حساب خسائر فروق العملة غير محدد');
      }
      lines.push({
        accountId: fxLossAccountId,
        debitMinor: Math.abs(fxDiffMinor),
        creditMinor: 0,
        memo: `خسائر فروق عملة - سند ${voucherNumber}`,
      });
    }
  }

  validateJournalLines(lines);
  return lines;
}

export function computeTrialBalance(accounts: Account[], entries: JournalEntry[]): TrialBalanceRow[] {
  const map = new Map<number, TrialBalanceRow>();

  for (const acc of accounts) {
    map.set(acc.id, {
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      accountType: acc.accountType,
      totalDebitMinor: 0,
      totalCreditMinor: 0,
      netBalanceMinor: 0,
    });
  }

  for (const entry of entries) {
    for (const line of entry.lines) {
      const row = map.get(line.accountId);
      if (!row) continue;
      row.totalDebitMinor += line.debitMinor;
      row.totalCreditMinor += line.creditMinor;
    }
  }

  const rows = Array.from(map.values()).map((row) => ({
    ...row,
    netBalanceMinor: row.totalDebitMinor - row.totalCreditMinor,
  }));

  return rows.sort((a, b) => a.code.localeCompare(b.code));
}

export function computeIncomeStatement(trialBalance: TrialBalanceRow[]): IncomeStatementReport {
  const revenues = trialBalance
    .filter((r) => r.accountType === 'REVENUE' && (r.totalDebitMinor > 0 || r.totalCreditMinor > 0))
    .map((r) => ({
      ...r,
      netBalanceMinor: r.totalCreditMinor - r.totalDebitMinor,
    }));

  const expenses = trialBalance
    .filter((r) => r.accountType === 'EXPENSE' && (r.totalDebitMinor > 0 || r.totalCreditMinor > 0))
    .map((r) => ({
      ...r,
      netBalanceMinor: r.totalDebitMinor - r.totalCreditMinor,
    }));

  const totalRevenueMinor = revenues.reduce((sum, r) => sum + r.netBalanceMinor, 0);
  const totalExpenseMinor = expenses.reduce((sum, r) => sum + r.netBalanceMinor, 0);

  return {
    revenues,
    expenses,
    totalRevenueMinor,
    totalExpenseMinor,
    netProfitMinor: totalRevenueMinor - totalExpenseMinor,
  };
}

export function computeBalanceSheet(trialBalance: TrialBalanceRow[]): BalanceSheetReport {
  const income = computeIncomeStatement(trialBalance);

  const assets = trialBalance
    .filter((r) => r.accountType === 'ASSET' && (r.totalDebitMinor > 0 || r.totalCreditMinor > 0))
    .map((r) => ({ ...r, netBalanceMinor: r.totalDebitMinor - r.totalCreditMinor }));

  const liabilities = trialBalance
    .filter((r) => r.accountType === 'LIABILITY' && (r.totalDebitMinor > 0 || r.totalCreditMinor > 0))
    .map((r) => ({ ...r, netBalanceMinor: r.totalCreditMinor - r.totalDebitMinor }));

  const equity = trialBalance
    .filter((r) => r.accountType === 'EQUITY' && (r.totalDebitMinor > 0 || r.totalCreditMinor > 0))
    .map((r) => ({ ...r, netBalanceMinor: r.totalCreditMinor - r.totalDebitMinor }));

  const totalAssetsMinor = assets.reduce((sum, r) => sum + r.netBalanceMinor, 0);
  const totalLiabilitiesMinor = liabilities.reduce((sum, r) => sum + r.netBalanceMinor, 0);
  const totalEquityMinor = equity.reduce((sum, r) => sum + r.netBalanceMinor, 0);

  return {
    assets,
    liabilities,
    equity,
    totalAssetsMinor,
    totalLiabilitiesMinor,
    totalEquityMinor,
    currentPeriodNetProfitMinor: income.netProfitMinor,
    totalLiabilitiesAndEquityMinor: totalLiabilitiesMinor + totalEquityMinor + income.netProfitMinor,
  };
}

export function computePartyStatement(partyAccountId: number, entries: JournalEntry[]): PartyStatementRow[] {
  const sorted = [...entries].sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id - b.id);
  const rows: PartyStatementRow[] = [];
  let running = 0;

  for (const entry of sorted) {
    for (const line of entry.lines) {
      if (line.accountId === partyAccountId) {
        running += line.debitMinor - line.creditMinor;
        rows.push({
          date: entry.entryDate,
          reference: entry.entryNumber,
          description: line.memo || entry.description,
          debitMinor: line.debitMinor,
          creditMinor: line.creditMinor,
          runningBalanceMinor: running,
        });
      }
    }
  }

  return rows;
}

export function normalizePhoneE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[\s\-().]/g, '');
  let normalized = stripped;
  if (normalized.startsWith('00')) {
    normalized = `+${normalized.slice(2)}`;
  }
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error('رقم الجوال للواتساب يجب أن يكون بالصيغة الدولية (مثال: +966501234567)');
  }
  return normalized;
}

export function buildWhatsAppInvoicePayload(params: {
  companyName: string;
  partyName: string;
  invoiceNumber: string;
  totalMinor: number;
  currencyCode: string;
  invoiceDate: string;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.partyName,
    document_number: params.invoiceNumber,
    total_amount: formatMoney(params.totalMinor, params.currencyCode),
    document_date: params.invoiceDate.slice(0, 10),
  };
}

export function buildWhatsAppVoucherPayload(params: {
  companyName: string;
  partyName: string;
  voucherNumber: string;
  voucherType: VoucherType;
  amountMinor: number;
  currencyCode: string;
  voucherDate: string;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.partyName,
    document_number: params.voucherNumber,
    voucher_kind: params.voucherType === 'RECEIPT' ? 'سند قبض' : 'سند صرف',
    total_amount: formatMoney(params.amountMinor, params.currencyCode),
    document_date: params.voucherDate.slice(0, 10),
  };
}

export function buildWhatsAppBookingPayload(params: {
  companyName: string;
  customerName: string;
  bookingNumber: string;
  destination: string;
  travelDate: string;
  pnrReference?: string | null;
  totalSellingMinor: number;
  currencyCode: string;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.customerName,
    booking_number: params.bookingNumber,
    destination: params.destination,
    travel_date: params.travelDate.slice(0, 10),
    pnr_reference: params.pnrReference || '—',
    total_amount: formatMoney(params.totalSellingMinor, params.currencyCode),
  };
}

export function buildWhatsAppTravelReminderPayload(params: {
  companyName: string;
  customerName: string;
  bookingNumber: string;
  destination: string;
  travelDate: string;
  pnrReference?: string | null;
  remainingMinor: number;
  currencyCode: string;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.customerName,
    booking_number: params.bookingNumber,
    destination: params.destination,
    travel_date: params.travelDate.slice(0, 10),
    pnr_reference: params.pnrReference || '—',
    remaining_amount: formatMoney(params.remainingMinor, params.currencyCode),
  };
}

export function buildWhatsAppInvoiceOverduePayload(params: {
  companyName: string;
  partyName: string;
  invoiceNumber: string;
  dueDate: string;
  daysOverdue: number;
  totalMinor: number;
  currencyCode: string;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.partyName,
    invoice_number: params.invoiceNumber,
    due_date: params.dueDate.slice(0, 10),
    days_overdue: String(Math.max(1, Math.round(params.daysOverdue))),
    total_amount: formatMoney(params.totalMinor, params.currencyCode),
  };
}

export function buildWhatsAppVisaStatusPayload(params: {
  companyName: string;
  customerName: string;
  bookingNumber: string;
  destination: string;
  stageLabel: string;
  appointmentDate?: string | null;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.customerName,
    booking_number: params.bookingNumber,
    destination: params.destination,
    visa_stage: params.stageLabel,
    appointment_date: params.appointmentDate ? params.appointmentDate.slice(0, 10) : '—',
  };
}

export function buildWhatsAppItineraryVoucherPayload(params: {
  companyName: string;
  customerName: string;
  bookingNumber: string;
  destination: string;
  travelDate: string;
  pnrReference?: string | null;
  servicesSummary: string;
}): Record<string, string> {
  return {
    company_name: params.companyName,
    customer_name: params.customerName,
    booking_number: params.bookingNumber,
    destination: params.destination,
    travel_date: params.travelDate.slice(0, 10),
    pnr_reference: params.pnrReference || '—',
    services_summary: params.servicesSummary,
  };
}

export const SYSTEM_SELLING_CURRENCIES: readonly SellingCurrency[] = ['USD', 'IQD'];

export const SUPPLIER_COST_CURRENCIES: readonly SupplierCurrency[] = ['IQD', 'USD', 'EUR', 'SAR'];

export const CURRENCY_LABELS_AR: Record<string, string> = {
  USD: 'دولار أمريكي (USD)',
  IQD: 'دينار (IQD)',
  EUR: 'يورو (EUR)',
  SAR: 'ريال سعودي (SAR)',
};

export function isValidSellingCurrency(code: string): code is SellingCurrency {
  return code === 'USD' || code === 'IQD';
}

export function isValidSupplierCurrency(code: string): code is SupplierCurrency {
  return code === 'IQD' || code === 'USD' || code === 'EUR' || code === 'SAR';
}

// Legacy USD-referenced rates map kept compatible with SAR/base conversion helpers
export const DEFAULT_CURRENCY_RATES: Record<string, number> = {
  USD: 1,
  IQD: 1 / 1310,
  EUR: 1.08,
  SAR: 1 / 3.75,
};

export interface ExchangeRateDisplayConfig {
  mode: 'DIRECT' | 'INVERSE';
  defaultInputRate: number;
  label: string;
}

export function getExchangeRateDisplayConfig(
  foreignCurrency: string,
  baseCurrency: string
): ExchangeRateDisplayConfig {
  const from = foreignCurrency.trim().toUpperCase();
  const base = baseCurrency.trim().toUpperCase();

  if (from === base) {
    return { mode: 'DIRECT', defaultInputRate: 1, label: 'نفس عملة النظام (1)' };
  }

  if (base === 'USD') {
    if (from === 'IQD') {
      return {
        mode: 'INVERSE',
        defaultInputRate: 1310,
        label: 'سعر الصرف (كم دينار = 1 دولار)',
      };
    }
    if (from === 'SAR') {
      return {
        mode: 'INVERSE',
        defaultInputRate: 3.75,
        label: 'سعر الصرف (كم ريال = 1 دولار)',
      };
    }
    if (from === 'EUR') {
      return {
        mode: 'DIRECT',
        defaultInputRate: 1.08,
        label: 'سعر الصرف (كم دولار = 1 يورو)',
      };
    }
  }

  if (base === 'IQD') {
    if (from === 'USD') {
      return {
        mode: 'DIRECT',
        defaultInputRate: 1310,
        label: 'سعر الصرف (كم دينار = 1 دولار)',
      };
    }
    if (from === 'EUR') {
      return {
        mode: 'DIRECT',
        defaultInputRate: 1415,
        label: 'سعر الصرف (كم دينار = 1 يورو)',
      };
    }
    if (from === 'SAR') {
      return {
        mode: 'DIRECT',
        defaultInputRate: 349.33,
        label: 'سعر الصرف (كم دينار = 1 ريال)',
      };
    }
  }

  // Fallback for legacy SAR base DB if encountered
  if (base === 'SAR') {
    if (from === 'USD') return { mode: 'DIRECT', defaultInputRate: 3.75, label: 'سعر الصرف (كم ريال = 1 دولار)' };
    if (from === 'EUR') return { mode: 'DIRECT', defaultInputRate: 4.05, label: 'سعر الصرف (كم ريال = 1 يورو)' };
    if (from === 'IQD') return { mode: 'INVERSE', defaultInputRate: 349.33, label: 'سعر الصرف (كم دينار = 1 ريال)' };
  }

  return { mode: 'DIRECT', defaultInputRate: 1, label: `سعر الصرف لـ ${base}` };
}

export function resolveMultiplierFromInputRate(
  inputRate: number,
  foreignCurrency: string,
  baseCurrency: string
): number {
  if (!Number.isFinite(inputRate) || inputRate <= 0) {
    throw new Error('سعر الصرف يجب أن يكون أكبر من صفر');
  }
  const cfg = getExchangeRateDisplayConfig(foreignCurrency, baseCurrency);
  return cfg.mode === 'INVERSE' ? 1 / inputRate : inputRate;
}

export function resolveInputRateFromMultiplier(
  multiplier: number,
  foreignCurrency: string,
  baseCurrency: string
): number {
  if (!Number.isFinite(multiplier) || multiplier <= 0) return 1;
  const cfg = getExchangeRateDisplayConfig(foreignCurrency, baseCurrency);
  if (cfg.mode === 'INVERSE') {
    return Math.round((1 / multiplier) * 10000) / 10000;
  }
  return Math.round(multiplier * 1000000) / 1000000;
}

export function getDefaultExchangeRate(foreignCurrency: string, baseCurrency: string): number {
  const cfg = getExchangeRateDisplayConfig(foreignCurrency, baseCurrency);
  return resolveMultiplierFromInputRate(cfg.defaultInputRate, foreignCurrency, baseCurrency);
}

export function convertForeignToBaseMinor(foreignMinor: number, exchangeRate: number): number {
  if (!Number.isInteger(foreignMinor) || foreignMinor < 0) {
    throw new Error('المبلغ بالعملة الأجنبية غير صالح');
  }
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error('سعر الصرف يجب أن يكون أكبر من صفر');
  }
  return Math.round(foreignMinor * exchangeRate);
}

function encodeTlvField(tag: number, value: string): Uint8Array {
  const encoder = new TextEncoder();
  const valueBytes = encoder.encode(value);
  if (valueBytes.length > 255) {
    const truncated = valueBytes.slice(0, 255);
    const out = new Uint8Array(2 + truncated.length);
    out[0] = tag;
    out[1] = truncated.length;
    out.set(truncated, 2);
    return out;
  }
  const out = new Uint8Array(2 + valueBytes.length);
  out[0] = tag;
  out[1] = valueBytes.length;
  out.set(valueBytes, 2);
  return out;
}

export function buildZatcaQrPayload(params: {
  sellerName: string;
  taxNumber: string;
  timestampIso: string;
  totalMinor: number;
  taxMinor: number;
}): string {
  const fields = [
    encodeTlvField(1, params.sellerName.trim() || 'Hawana Travel'),
    encodeTlvField(2, params.taxNumber.trim() || '000000000000000'),
    encodeTlvField(3, params.timestampIso),
    encodeTlvField(4, fromMinorUnits(params.totalMinor).toFixed(2)),
    encodeTlvField(5, fromMinorUnits(params.taxMinor).toFixed(2)),
  ];
  const totalLen = fields.reduce((s, f) => s + f.length, 0);
  const buffer = new Uint8Array(totalLen);
  let offset = 0;
  for (const f of fields) {
    buffer.set(f, offset);
    offset += f.length;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < buffer.length; i += 1) {
    binary += String.fromCharCode(buffer[i]);
  }
  return btoa(binary);
}

function diffDaysIso(fromIso: string, toIso: string): number | null {
  const fromMs = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

export function computeTravelAndPassportAlerts(
  bookings: Booking[],
  todayIso = new Date().toISOString().slice(0, 10),
  currencyCode = 'USD'
): TravelAlert[] {
  const alerts: TravelAlert[] = [];

  for (const b of bookings) {
    if (b.status === 'CANCELLED' || b.status === 'COMPLETED') continue;

    // 1. Passport expiry check against travelDate (and todayIso) — 180 days rule
    for (const pax of b.passengers || []) {
      if (!pax.passportExpiry) continue;
      const daysUntilExpiryFromTravel = diffDaysIso(b.travelDate, pax.passportExpiry);
      const daysUntilExpiryFromToday = diffDaysIso(todayIso, pax.passportExpiry);
      if (daysUntilExpiryFromToday !== null && daysUntilExpiryFromToday <= 0) {
        alerts.push({
          id: `pax-expired-${b.id}-${pax.id}`,
          severity: 'HIGH',
          kind: 'PASSPORT_EXPIRED',
          bookingId: b.id,
          bookingNumber: b.bookingNumber,
          customerName: b.customerName || '',
          dueDate: pax.passportExpiry,
          message: `جواز المسافر (${pax.fullName}) منتهي الصلاحية بتاريخ ${pax.passportExpiry}`,
        });
      } else if (daysUntilExpiryFromTravel !== null && daysUntilExpiryFromTravel < 180) {
        alerts.push({
          id: `pax-expiring-${b.id}-${pax.id}`,
          severity: 'HIGH',
          kind: 'PASSPORT_EXPIRING',
          bookingId: b.id,
          bookingNumber: b.bookingNumber,
          customerName: b.customerName || '',
          dueDate: pax.passportExpiry,
          message: `جواز (${pax.fullName}) صلاحيته أقل من 6 أشهر عند السفر (ينتهي ${pax.passportExpiry})`,
        });
      }
    }

    // 2. Upcoming travel within 7 days
    const daysToTravel = diffDaysIso(todayIso, b.travelDate);
    if (daysToTravel !== null && daysToTravel >= 0 && daysToTravel <= 7) {
      alerts.push({
        id: `travel-${b.id}`,
        severity: daysToTravel <= 2 ? 'HIGH' : 'MEDIUM',
        kind: 'UPCOMING_TRAVEL',
        bookingId: b.id,
        bookingNumber: b.bookingNumber,
        customerName: b.customerName || '',
        dueDate: b.travelDate,
        message:
          daysToTravel === 0
            ? `رحلة اليوم (${b.destination}) — ${b.title}`
            : `موعد السفر خلال ${daysToTravel} أيام (${b.destination})`,
      });
    }

    // 3. Ticket / Visa issuance time limit within 2 days (or overdue)
    if (b.timeLimitDate) {
      const daysToLimit = diffDaysIso(todayIso, b.timeLimitDate);
      if (daysToLimit !== null && daysToLimit <= 2) {
        alerts.push({
          id: `timelimit-${b.id}`,
          severity: 'HIGH',
          kind: 'TIME_LIMIT_DUE',
          bookingId: b.id,
          bookingNumber: b.bookingNumber,
          customerName: b.customerName || '',
          dueDate: b.timeLimitDate,
          message:
            daysToLimit < 0
              ? `تجاوز مهلة إصدار التذكرة/التأشيرة (Time Limit) منذ ${Math.abs(daysToLimit)} يوم`
              : daysToLimit === 0
                ? `آخر مهلة لإصدار التذكرة/التأشيرة اليوم (${b.timeLimitDate})`
                : `مهلة إصدار التذكرة/التأشيرة خلال ${daysToLimit} يوم (${b.timeLimitDate})`,
        });
      }
    }

    // 4. Unpaid balance on confirmed bookings
    if (b.status === 'CONFIRMED' && b.totalSellingMinor > b.paidAmountMinor) {
      const remaining = b.totalSellingMinor - b.paidAmountMinor;
      alerts.push({
        id: `unpaid-${b.id}`,
        severity: 'MEDIUM',
        kind: 'UNPAID_BALANCE',
        bookingId: b.id,
        bookingNumber: b.bookingNumber,
        customerName: b.customerName || '',
        dueDate: b.travelDate,
        message: `متبقي تحصيل ${formatMoney(remaining, currencyCode)} من ${b.customerName || 'العميل'}`,
      });
    }

    // 5. Visa appointment due within 2 days (for active visa bookings/items)
    const visaStage = b.visaStage || null;
    if (visaStage !== 'ISSUED' && visaStage !== 'DELIVERED' && visaStage !== 'REJECTED') {
      const appointmentDates: string[] = [];
      if (b.serviceType === 'VISA' && b.serviceDetails && 'appointmentDate' in b.serviceDetails && b.serviceDetails.appointmentDate) {
        appointmentDates.push(String(b.serviceDetails.appointmentDate).slice(0, 10));
      }
      for (const item of b.serviceItems || []) {
        if (item.serviceType === 'VISA' && item.details && 'appointmentDate' in item.details && item.details.appointmentDate) {
          appointmentDates.push(String(item.details.appointmentDate).slice(0, 10));
        }
      }
      const uniqueDates = Array.from(new Set(appointmentDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))));
      for (const apptDate of uniqueDates) {
        const daysToAppt = diffDaysIso(todayIso, apptDate);
        if (daysToAppt !== null && daysToAppt >= 0 && daysToAppt <= 2) {
          alerts.push({
            id: `visa-appt-${b.id}-${apptDate}`,
            severity: daysToAppt === 0 ? 'HIGH' : 'MEDIUM',
            kind: 'VISA_APPOINTMENT_DUE',
            bookingId: b.id,
            bookingNumber: b.bookingNumber,
            customerName: b.customerName || '',
            dueDate: apptDate,
            message:
              daysToAppt === 0
                ? `موعد بصمة/تأشيرة اليوم (${b.destination})`
                : `موعد بصمة/تأشيرة خلال ${daysToAppt} يوم (${apptDate})`,
          });
        }
        if (daysToAppt !== null && daysToAppt >= 0 && daysToAppt <= 5 && (b.passengers || []).length > 0) {
          const incompletePax = (b.passengers || []).filter((p) => {
            const d = p.visaDocs;
            if (!d) return true;
            return !(
              d.passportOriginal &&
              d.personalPhoto &&
              d.bankStatement &&
              d.flightAndHotel &&
              d.travelInsurance
            );
          });
          if (incompletePax.length > 0) {
            alerts.push({
              id: `visa-docs-${b.id}-${apptDate}`,
              severity: daysToAppt <= 2 ? 'HIGH' : 'MEDIUM',
              kind: 'VISA_DOCS_INCOMPLETE',
              bookingId: b.id,
              bookingNumber: b.bookingNumber,
              customerName: b.customerName || '',
              dueDate: apptDate,
              message: `مستندات التأشيرة غير مكتملة لـ ${incompletePax.length} مسافر قبل موعد ${apptDate}`,
            });
          }
        }
      }
    }
  }

  return alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'HIGH' ? -1 : 1;
    return a.dueDate.localeCompare(b.dueDate);
  });
}

export function computeAgentCommissions(
  bookings: Booking[],
  users: User[],
  payouts: CommissionPayout[] = []
): AgentCommissionRow[] {
  const paidByUser = new Map<number, number>();
  for (const p of payouts) {
    paidByUser.set(p.userId, (paidByUser.get(p.userId) ?? 0) + p.amountMinor);
  }

  const map = new Map<number, AgentCommissionRow>();
  for (const u of users) {
    if (u.role === 'AGENT' || u.commissionPercent > 0) {
      map.set(u.id, {
        userId: u.id,
        fullName: u.fullName,
        username: u.username,
        commissionPercent: u.commissionPercent,
        bookingsCount: 0,
        totalSellingMinor: 0,
        totalProfitMinor: 0,
        totalCommissionMinor: 0,
        paidCommissionMinor: paidByUser.get(u.id) ?? 0,
        unpaidCommissionMinor: 0,
      });
    }
  }

  for (const b of bookings) {
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') continue;
    if (!b.agentUserId) continue;
    const row = map.get(b.agentUserId);
    if (!row) continue;
    row.bookingsCount += 1;
    row.totalSellingMinor += b.sellingMinor;
    row.totalProfitMinor += b.profitMinor;
    row.totalCommissionMinor += b.agentCommissionMinor ?? 0;
  }

  for (const row of map.values()) {
    const paid = row.paidCommissionMinor ?? 0;
    row.unpaidCommissionMinor = Math.max(0, row.totalCommissionMinor - paid);
  }

  return Array.from(map.values()).sort((a, b) => b.totalProfitMinor - a.totalProfitMinor);
}

export const DEFAULT_REMINDER_LEAD_HOURS = 24;

export function formatSqlUtcDateTime(date: Date = new Date()): string {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

export function computeReminderScheduleTimestamp(
  travelDateIso: string,
  leadHours = DEFAULT_REMINDER_LEAD_HOURS
): string | null {
  const cleanDate = (travelDateIso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;
  const travelRefMs = Date.parse(`${cleanDate}T09:00:00Z`);
  if (!Number.isFinite(travelRefMs)) return null;
  const safeHours = Number.isFinite(leadHours) && leadHours > 0 ? leadHours : DEFAULT_REMINDER_LEAD_HOURS;
  const scheduledMs = travelRefMs - Math.round(safeHours * 60 * 60 * 1000);
  return formatSqlUtcDateTime(new Date(scheduledMs));
}

export function isReminderScheduleDue(
  scheduledAt: string | null | undefined,
  nowDate: Date = new Date()
): boolean {
  if (!scheduledAt) return true;
  const trimmed = scheduledAt.trim();
  if (!trimmed) return true;
  const normalizedIso = trimmed.includes('T')
    ? trimmed.endsWith('Z')
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const scheduledMs = Date.parse(normalizedIso);
  if (!Number.isFinite(scheduledMs)) return true;
  return nowDate.getTime() >= scheduledMs;
}

export type BookingReminderDisplayState =
  | 'SENT'
  | 'DUE'
  | 'SCHEDULED'
  | 'FAILED'
  | 'SKIPPED'
  | 'UNSCHEDULED'
  | 'NOT_APPLICABLE';

export function getBookingReminderStatus(
  booking: Pick<Booking, 'status' | 'lastWhatsappReminderAt' | 'reminderOutboxStatus' | 'reminderScheduledAt'>,
  nowDate: Date = new Date()
): BookingReminderDisplayState {
  if (booking.lastWhatsappReminderAt) {
    return 'SENT';
  }
  if (booking.reminderOutboxStatus === 'SENT') {
    return 'SENT';
  }
  if (booking.reminderOutboxStatus === 'FAILED') {
    return 'FAILED';
  }
  if (booking.reminderOutboxStatus === 'SKIPPED') {
    return 'SKIPPED';
  }
  if (booking.reminderOutboxStatus === 'PENDING') {
    return isReminderScheduleDue(booking.reminderScheduledAt, nowDate) ? 'DUE' : 'SCHEDULED';
  }
  if (booking.status === 'CONFIRMED') {
    return 'UNSCHEDULED';
  }
  return 'NOT_APPLICABLE';
}

const ARABIC_MONTH_NAMES = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export function computeMonthlyBookingStatusAnalytics(
  bookings: Booking[],
  referenceDate: Date = new Date()
): MonthlyBookingAnalytics {
  const year = referenceDate.getUTCFullYear();
  const monthIndex = referenceDate.getUTCMonth(); // 0-11
  const monthStr = String(monthIndex + 1).padStart(2, '0');
  const monthKey = `${year}-${monthStr}`;
  const monthLabel = `${ARABIC_MONTH_NAMES[monthIndex]} ${year}`;
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

  const dailySeries: MonthlyBookingDayPoint[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dayPad = String(d).padStart(2, '0');
    dailySeries.push({
      day: d,
      label: String(d),
      dateIso: `${monthKey}-${dayPad}`,
      completedCount: 0,
      cancelledCount: 0,
    });
  }

  let completedCount = 0;
  let cancelledCount = 0;
  let activeConfirmedCount = 0;
  let draftCount = 0;
  let completedRevenueMinor = 0;

  for (const b of bookings) {
    const createdDate = (b.createdAt || '').trim().slice(0, 10);
    const travelDate = (b.travelDate || '').trim().slice(0, 10);
    const createdInMonth = createdDate.startsWith(monthKey);
    const travelInMonth = travelDate.startsWith(monthKey);
    if (!createdInMonth && !travelInMonth) continue;

    const bucketDate = createdInMonth ? createdDate : travelDate;
    const dayNum = Number(bucketDate.slice(8, 10));

    if (b.status === 'COMPLETED') {
      completedCount += 1;
      completedRevenueMinor += b.totalSellingMinor;
      if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= daysInMonth) {
        dailySeries[dayNum - 1].completedCount += 1;
      }
    } else if (b.status === 'CANCELLED') {
      cancelledCount += 1;
      if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= daysInMonth) {
        dailySeries[dayNum - 1].cancelledCount += 1;
      }
    } else if (b.status === 'CONFIRMED') {
      activeConfirmedCount += 1;
    } else if (b.status === 'DRAFT') {
      draftCount += 1;
    }
  }

  const finishedTotal = completedCount + cancelledCount;
  const completionRatePercent =
    finishedTotal > 0 ? Math.round((completedCount / finishedTotal) * 1000) / 10 : 0;

  return {
    monthKey,
    monthLabel,
    completedCount,
    cancelledCount,
    activeConfirmedCount,
    draftCount,
    completedRevenueMinor,
    completionRatePercent,
    dailySeries,
  };
}

const SERVICE_TYPE_AR_NAMES: Record<BookingServiceType, string> = {
  FLIGHT: 'تذكرة طيران',
  HOTEL: 'حجز فندق',
  PACKAGE: 'باقة سياحية',
  VISA: 'تأشيرة سفر',
  TRANSFER: 'نقل ومواصلات',
};

export function calculateNightsCount(startDate?: string | null, endDate?: string | null): number {
  if (!startDate || !endDate) return 0;
  const s = Date.parse(`${startDate.slice(0, 10)}T00:00:00Z`);
  const e = Date.parse(`${endDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.round((e - s) / (24 * 60 * 60 * 1000));
}

export interface SummarizedBookingServices {
  items: BookingServiceItemInput[];
  primaryServiceType: BookingServiceType;
  title: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  pnrReference: string | null;
  carrierOrHotel: string | null;
  primarySupplierId: number | null;
  costMinor: number;
  sellingCurrency: SellingCurrency;
  sellingExchangeRate: number;
  sellingForeignMinor: number;
  sellingMinor: number;
  serviceDetails: BookingServiceDetails | null;
}

export function summarizeBookingServiceItems(
  rawItems: BookingServiceItemInput[],
  customTitle?: string | null,
  options?: {
    baseCurrency?: SellingCurrency;
    sellingCurrency?: SellingCurrency;
    sellingExchangeRate?: number;
  }
): SummarizedBookingServices {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error('يجب إضافة خدمة واحدة على الأقل داخل الحجز');
  }

  const baseCurrency: SellingCurrency =
    options?.baseCurrency && isValidSellingCurrency(options.baseCurrency) ? options.baseCurrency : 'USD';
  const sellingCurrencyRaw = (options?.sellingCurrency || baseCurrency).trim().toUpperCase();
  if (!isValidSellingCurrency(sellingCurrencyRaw)) {
    throw new Error('عملة البيع المسموحة في النظام هي الدينار (IQD) أو الدولار (USD) فقط');
  }
  const sellingCurrency: SellingCurrency = sellingCurrencyRaw;
  const sellingExchangeRate =
    sellingCurrency === baseCurrency ? 1 : Number(options?.sellingExchangeRate || 1);
  if (!Number.isFinite(sellingExchangeRate) || sellingExchangeRate <= 0) {
    throw new Error('سعر صرف عملة البيع غير صالح');
  }

  let totalCostMinor = 0;
  let totalSellingMinor = 0;
  let totalSellingForeignMinor = 0;
  const uniqueDestinations: string[] = [];
  const refs: string[] = [];
  const providers: string[] = [];
  const serviceTypes = new Set<BookingServiceType>();
  let minStartDate = '';
  let maxEndDate = '';
  let primarySupplierId: number | null = null;

  const normalizedItems: BookingServiceItemInput[] = rawItems.map((item, idx) => {
    const dest = (item.destination || '').trim();
    const title = (item.title || '').trim();
    const startDate = (item.startDate || '').trim().slice(0, 10);
    const endDate = item.endDate ? item.endDate.trim().slice(0, 10) : null;

    if (!title) {
      throw new Error(`يرجى إدخال وصف/عنوان الخدمة رقم ${idx + 1}`);
    }
    if (!dest) {
      throw new Error(`يرجى إدخال الوجهة أو المسار أو الموقع للخدمة رقم ${idx + 1}`);
    }
    if (!startDate) {
      throw new Error(`يرجى تحديد تاريخ الخدمة رقم ${idx + 1}`);
    }

    const currency = (item.costCurrency || baseCurrency).trim().toUpperCase().slice(0, 6);
    if (!isValidSupplierCurrency(currency)) {
      throw new Error('عملات الموردين المسموحة هي: الدينار (IQD)، الدولار (USD)، اليورو (EUR)، والريال السعودي (SAR) فقط');
    }
    const rate = currency === baseCurrency ? 1 : Number(item.exchangeRate || 1);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`سعر الصرف للخدمة "${title}" غير صالح`);
    }

    const foreignMinor = Number(item.costForeignMinor ?? 0);
    const baseCostMinor =
      currency !== baseCurrency && foreignMinor > 0
        ? convertForeignToBaseMinor(foreignMinor, rate)
        : item.costMinor;

    if (!Number.isInteger(baseCostMinor) || baseCostMinor < 0) {
      throw new Error(`التكلفة للخدمة "${title}" غير صالحة`);
    }

    const itemSellingForeignMinor = Number(
      item.sellingForeignMinor !== undefined && item.sellingForeignMinor > 0
        ? item.sellingForeignMinor
        : item.sellingMinor
    );
    const itemSellingBaseMinor =
      sellingCurrency !== baseCurrency && item.sellingForeignMinor !== undefined && item.sellingForeignMinor > 0
        ? convertForeignToBaseMinor(itemSellingForeignMinor, sellingExchangeRate)
        : item.sellingMinor;

    if (!Number.isInteger(itemSellingBaseMinor) || itemSellingBaseMinor <= 0) {
      throw new Error(`سعر البيع للخدمة "${title}" يجب أن يكون أكبر من صفر`);
    }

    totalCostMinor += baseCostMinor;
    totalSellingMinor += itemSellingBaseMinor;
    totalSellingForeignMinor += sellingCurrency === baseCurrency ? itemSellingBaseMinor : itemSellingForeignMinor;
    serviceTypes.add(item.serviceType);

    if (!uniqueDestinations.includes(dest)) {
      uniqueDestinations.push(dest);
    }
    if (item.referenceCode?.trim() && !refs.includes(item.referenceCode.trim())) {
      refs.push(item.referenceCode.trim());
    }
    if (item.providerName?.trim() && !providers.includes(item.providerName.trim())) {
      providers.push(item.providerName.trim());
    }
    if (!minStartDate || startDate < minStartDate) {
      minStartDate = startDate;
    }
    if (endDate && (!maxEndDate || endDate > maxEndDate)) {
      maxEndDate = endDate;
    }
    if (primarySupplierId === null && item.supplierId) {
      primarySupplierId = item.supplierId;
    }

    let details = item.details ? { ...item.details } : null;
    if (item.serviceType === 'HOTEL' || item.serviceType === 'PACKAGE') {
      const nights = calculateNightsCount(startDate, endDate);
      if (nights > 0) {
        details = { ...(details || {}), nightsCount: nights };
      }
    }

    return {
      ...item,
      title,
      destination: dest,
      startDate,
      endDate: endDate || null,
      referenceCode: item.referenceCode?.trim() || null,
      providerName: item.providerName?.trim() || null,
      costCurrency: currency,
      exchangeRate: rate,
      costForeignMinor: currency === baseCurrency ? baseCostMinor : foreignMinor,
      costMinor: baseCostMinor,
      sellingCurrency,
      sellingExchangeRate,
      sellingForeignMinor: sellingCurrency === baseCurrency ? itemSellingBaseMinor : itemSellingForeignMinor,
      sellingMinor: itemSellingBaseMinor,
      details,
    };
  });

  const primaryServiceType: BookingServiceType =
    serviceTypes.size === 1 ? normalizedItems[0].serviceType : 'PACKAGE';

  const trimmedCustomTitle = (customTitle || '').trim();
  const autoTitle =
    normalizedItems.length === 1
      ? normalizedItems[0].title
      : normalizedItems
          .map((it) => `${SERVICE_TYPE_AR_NAMES[it.serviceType]}: ${it.title}`)
          .slice(0, 3)
          .join(' + ') + (normalizedItems.length > 3 ? ` (+${normalizedItems.length - 3})` : '');

  return {
    items: normalizedItems,
    primaryServiceType,
    title: trimmedCustomTitle || autoTitle,
    destination: uniqueDestinations.join(' / '),
    travelDate: minStartDate,
    returnDate: maxEndDate || null,
    pnrReference: refs.length > 0 ? refs.join(' · ') : null,
    carrierOrHotel: providers.length > 0 ? providers.join(' · ') : null,
    primarySupplierId,
    costMinor: totalCostMinor,
    sellingCurrency,
    sellingExchangeRate,
    sellingForeignMinor: totalSellingForeignMinor,
    sellingMinor: totalSellingMinor,
    serviceDetails: normalizedItems.length === 1 ? normalizedItems[0].details || null : null,
  };
}

export function formatServiceDetailsBadges(
  serviceType: BookingServiceType,
  details?: BookingServiceDetails | null
): Array<{ label: string; value: string }> {
  if (!details) return [];
  const badges: Array<{ label: string; value: string }> = [];

  if (serviceType === 'FLIGHT') {
    const d = details as FlightServiceDetails;
    if (d.flightNumber?.trim()) {
      badges.push({ label: 'رقم الرحلة', value: d.flightNumber.trim() });
    }
    if (d.departureTime?.trim() || d.arrivalTime?.trim()) {
      const dep = d.departureTime?.trim() || '—';
      const arr = d.arrivalTime?.trim() || '—';
      badges.push({ label: 'التوقيت', value: `${dep} → ${arr}` });
    }
    if (d.terminal?.trim()) {
      badges.push({ label: 'صالة المغادرة', value: d.terminal.trim() });
    }
    if (Array.isArray(d.legs) && d.legs.length > 0) {
      badges.push({ label: 'المقاطع', value: `${d.legs.length} مقاطع` });
    }
    if (d.tripKind) {
      badges.push({ label: 'نوع الرحلة', value: d.tripKind === 'ONE_WAY' ? 'ذهاب فقط' : 'ذهاب وعودة' });
    }
    if (d.cabinClass) {
      badges.push({
        label: 'درجة السفر',
        value: d.cabinClass === 'BUSINESS' ? 'رجال الأعمال' : d.cabinClass === 'FIRST' ? 'الأولى' : 'السياحية',
      });
    }
    if (d.baggageAllowance?.trim()) {
      badges.push({ label: 'الأمتعة', value: d.baggageAllowance.trim() });
    }
  } else if (serviceType === 'HOTEL') {
    const d = details as HotelServiceDetails;
    if (d.confirmationNumber?.trim()) {
      badges.push({ label: 'رقم التأكيد', value: d.confirmationNumber.trim() });
    }
    if (d.roomType) {
      const roomLabels: Record<string, string> = {
        SINGLE: 'غرفة مفردة',
        DOUBLE: 'غرفة مزدوجة',
        TRIPLE: 'غرفة ثلاثية',
        SUITE: 'جناح فندقي',
      };
      badges.push({ label: 'نوع الغرفة', value: roomLabels[d.roomType] || d.roomType });
    }
    if (d.roomsCount && d.roomsCount > 0) {
      badges.push({ label: 'عدد الغرف', value: String(d.roomsCount) });
    }
    if (d.nightsCount && d.nightsCount > 0) {
      badges.push({ label: 'عدد الليالي', value: `${d.nightsCount} ليلة` });
    }
    if (d.mealPlan) {
      const mealLabels: Record<string, string> = {
        ROOM_ONLY: 'غرفة فقط',
        BED_BREAKFAST: 'شامل الإفطار',
        HALF_BOARD: 'نصف إقامة',
        FULL_BOARD: 'إقامة كاملة',
        ALL_INCLUSIVE: 'شامل كلياً',
      };
      badges.push({ label: 'الوجبات', value: mealLabels[d.mealPlan] || d.mealPlan });
    }
    if (d.checkInTime?.trim() || d.checkOutTime?.trim()) {
      badges.push({
        label: 'الدخول/المغادرة',
        value: `${d.checkInTime?.trim() || '14:00'} / ${d.checkOutTime?.trim() || '12:00'}`,
      });
    }
    if (d.hotelAddress?.trim()) {
      badges.push({ label: 'العنوان', value: d.hotelAddress.trim() });
    }
  } else if (serviceType === 'PACKAGE') {
    const d = details as PackageServiceDetails;
    if (d.hotelCategory?.trim()) {
      badges.push({ label: 'تصنيف الفندق', value: d.hotelCategory.trim() });
    }
    if (d.nightsCount && d.nightsCount > 0) {
      badges.push({ label: 'المدة', value: `${d.nightsCount} ليلة` });
    }
    if (typeof d.includesTransfer === 'boolean') {
      badges.push({ label: 'المواصلات', value: d.includesTransfer ? 'مشمولة' : 'غير مشمولة' });
    }
    if (d.activitiesSummary?.trim()) {
      badges.push({ label: 'الجولات والأنشطة', value: d.activitiesSummary.trim() });
    }
  } else if (serviceType === 'VISA') {
    const d = details as VisaServiceDetails;
    if (d.visaType) {
      const visaLabels: Record<string, string> = {
        TOURIST: 'سياحية',
        UMRAH: 'عمرة',
        BUSINESS: 'عمل / تجارية',
        SCHENGEN: 'شنغن',
        VISIT: 'زيارة',
      };
      badges.push({ label: 'نوع التأشيرة', value: visaLabels[d.visaType] || d.visaType });
    }
    if (d.entryType) {
      badges.push({ label: 'مرات الدخول', value: d.entryType === 'MULTIPLE' ? 'دخول متعدد' : 'سفرة واحدة' });
    }
    if (d.processingSpeed) {
      badges.push({ label: 'المعالجة', value: d.processingSpeed === 'EXPRESS' ? 'مستعجلة VIP' : 'عادية' });
    }
    if (d.appointmentDate?.trim()) {
      badges.push({ label: 'موعد البصمة/السفارة', value: d.appointmentDate.trim() });
    }
  } else if (serviceType === 'TRANSFER') {
    const d = details as TransferServiceDetails;
    if (d.transferKind) {
      const kindLabels: Record<string, string> = {
        AIRPORT_PICKUP: 'استقبال من المطار',
        AIRPORT_DROPOFF: 'توصيل إلى المطار',
        CITY_TO_CITY: 'انتقال بين المدن',
        DAILY_CHARTER: 'تخصيص يومي بالسائق',
      };
      badges.push({ label: 'نوع الخدمة', value: kindLabels[d.transferKind] || d.transferKind });
    }
    if (d.vehicleType) {
      const vehicleLabels: Record<string, string> = {
        SEDAN: 'سيدان VIP',
        SUV: 'دفع رباعي',
        FAMILY_VAN: 'فان عائلي',
        BUS: 'حافلة سياحية',
      };
      badges.push({ label: 'المركبة', value: vehicleLabels[d.vehicleType] || d.vehicleType });
    }
    if (d.pickupLocation?.trim()) {
      badges.push({ label: 'نقطة الاستلام', value: d.pickupLocation.trim() });
    }
    if (d.dropoffLocation?.trim()) {
      badges.push({ label: 'نقطة التوصيل', value: d.dropoffLocation.trim() });
    }
    if (d.pickupTime?.trim()) {
      badges.push({ label: 'الوقت', value: d.pickupTime.trim() });
    }
    if (d.flightNumber?.trim()) {
      badges.push({ label: 'رقم الرحلة', value: d.flightNumber.trim() });
    }
  }

  return badges;
}

export function computeDailyCashClosing(
  accounts: Account[],
  entries: JournalEntry[],
  targetDateIso: string = new Date().toISOString().slice(0, 10)
): DailyCashClosingReport {
  const cleanDate = targetDateIso.trim().slice(0, 10);
  const cashAndBankAccounts = accounts
    .filter((a) => a.accountType === 'ASSET' && a.code.startsWith('110'))
    .sort((a, b) => a.code.localeCompare(b.code));

  const map = new Map<number, DailyCashClosingAccountRow>();
  for (const acc of cashAndBankAccounts) {
    map.set(acc.id, {
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      openingBalanceMinor: 0,
      inflowsMinor: 0,
      outflowsMinor: 0,
      closingBalanceMinor: 0,
    });
  }

  for (const entry of entries) {
    const entryDay = entry.entryDate.slice(0, 10);
    if (entryDay > cleanDate) continue;
    for (const line of entry.lines) {
      const row = map.get(line.accountId);
      if (!row) continue;
      if (entryDay < cleanDate) {
        row.openingBalanceMinor += line.debitMinor - line.creditMinor;
      } else {
        row.inflowsMinor += line.debitMinor;
        row.outflowsMinor += line.creditMinor;
      }
    }
  }

  const rows = Array.from(map.values()).map((row) => ({
    ...row,
    closingBalanceMinor: row.openingBalanceMinor + row.inflowsMinor - row.outflowsMinor,
  }));

  return {
    dateIso: cleanDate,
    accounts: rows,
    totalOpeningMinor: rows.reduce((s, r) => s + r.openingBalanceMinor, 0),
    totalInflowsMinor: rows.reduce((s, r) => s + r.inflowsMinor, 0),
    totalOutflowsMinor: rows.reduce((s, r) => s + r.outflowsMinor, 0),
    totalClosingMinor: rows.reduce((s, r) => s + r.closingBalanceMinor, 0),
  };
}

export function computeOverdueInvoiceTimeline(params: {
  invoices: Invoice[];
  parties?: Party[];
  bookings?: Booking[];
  outboxMessages?: OutboxMessage[];
  defaultCurrencyCode?: string;
  todayIso?: string;
}): OverdueInvoiceReminderSuggestion[] {
  const cleanToday = (params.todayIso || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
  const defaultCurrency = (params.defaultCurrencyCode || 'USD').trim().toUpperCase();

  const partyById = new Map<number, Party>();
  for (const p of params.parties || []) {
    partyById.set(p.id, p);
  }

  const bookingById = new Map<number, Booking>();
  for (const b of params.bookings || []) {
    bookingById.set(b.id, b);
  }

  const latestOutboxByInvoiceId = new Map<number, OutboxMessage>();
  for (const m of params.outboxMessages || []) {
    if (m.referenceType !== 'INVOICE' || m.templateName !== 'invoice_overdue_v1') continue;
    const prev = latestOutboxByInvoiceId.get(m.referenceId);
    if (!prev || m.id > prev.id) {
      latestOutboxByInvoiceId.set(m.referenceId, m);
    }
  }

  const suggestions: OverdueInvoiceReminderSuggestion[] = [];

  for (const inv of params.invoices) {
    if (inv.status !== 'ISSUED') continue;
    if (inv.invoiceType !== 'SALE') continue;
    if (inv.paymentMethod !== 'CREDIT') continue;

    const effectiveDueDate = (inv.dueDate || inv.invoiceDate || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDueDate)) continue;

    const daysOverdue = diffDaysIso(effectiveDueDate, cleanToday);
    if (daysOverdue === null || daysOverdue <= 0) continue;

    const party = partyById.get(inv.partyId);
    if (party && typeof party.balanceMinor === 'number' && party.balanceMinor <= 0) {
      continue;
    }

    const currencyCode = (inv.currencyCode || defaultCurrency).trim().toUpperCase();
    const foreignTotalMinor =
      inv.foreignTotalMinor && inv.foreignTotalMinor > 0 ? inv.foreignTotalMinor : inv.totalMinor;

    let outstandingMinor = foreignTotalMinor;
    if (inv.bookingId) {
      const booking = bookingById.get(inv.bookingId);
      if (booking) {
        if (booking.status === 'CANCELLED') continue;
        if (booking.paidAmountMinor >= booking.totalSellingMinor) continue;
        const baseRemaining = Math.max(0, inv.totalMinor - booking.paidAmountMinor);
        if (baseRemaining <= 0) continue;
        if (currencyCode === defaultCurrency || !inv.totalMinor || inv.totalMinor === foreignTotalMinor) {
          outstandingMinor = baseRemaining;
        } else {
          outstandingMinor = Math.max(1, Math.round((foreignTotalMinor * baseRemaining) / inv.totalMinor));
        }
      }
    }

    if (outstandingMinor <= 0) continue;

    let urgency: OverdueInvoiceReminderUrgency = 'STANDARD';
    let urgencyLabel = 'تجاوز الاستحقاق حديثاً';
    let suggestedTimingLabel = 'اقتراح تذكير ودي أول عبر واتساب';

    if (daysOverdue >= 14) {
      urgency = 'URGENT';
      urgencyLabel = 'تأخير حرج (+14 يوم)';
      suggestedTimingLabel = 'إرسال فوري — متابعة متأخرة للتحصيل';
    } else if (daysOverdue >= 7) {
      urgency = 'HIGH';
      urgencyLabel = 'تأخير متوسط (7–13 يوم)';
      suggestedTimingLabel = 'يُقترح الإرسال اليوم — تذكير متابعة';
    }

    const phoneE164 = party?.phoneE164 ?? inv.partyPhoneE164 ?? null;
    const whatsappOptIn = party ? Boolean(party.whatsappOptIn) : Boolean(inv.partyWhatsappOptIn);
    const canQueueWhatsApp = Boolean(phoneE164 && whatsappOptIn);

    const latestOutbox = latestOutboxByInvoiceId.get(inv.id);
    const lastReminderAt = latestOutbox ? latestOutbox.sentAt || latestOutbox.createdAt : null;
    const alreadyQueued = Boolean(
      latestOutbox &&
        (latestOutbox.status === 'PENDING' ||
          ((latestOutbox.sentAt || latestOutbox.createdAt || '').slice(0, 10) === cleanToday &&
            latestOutbox.status === 'SENT'))
    );

    suggestions.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      partyId: inv.partyId,
      partyName: party?.name || inv.partyName || '',
      phoneE164,
      whatsappOptIn,
      canQueueWhatsApp,
      invoiceDate: inv.invoiceDate.slice(0, 10),
      dueDate: effectiveDueDate,
      daysOverdue,
      urgency,
      urgencyLabel,
      suggestedTimingLabel,
      currencyCode,
      totalMinor: inv.totalMinor,
      foreignTotalMinor,
      outstandingMinor,
      bookingId: inv.bookingId ?? null,
      alreadyQueued,
      outboxStatus: latestOutbox ? latestOutbox.status : null,
      lastReminderAt,
    });
  }

  return suggestions.sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || b.daysOverdue - a.daysOverdue || a.invoiceId - b.invoiceId
  );
}

export function filterJournalEntriesByDateRange(
  entries: JournalEntry[],
  range?: { fromDate?: string | null; toDate?: string | null }
): JournalEntry[] {
  const from = range?.fromDate?.trim().slice(0, 10) || '';
  const to = range?.toDate?.trim().slice(0, 10) || '';
  if (!from && !to) return entries;
  return entries.filter((entry) => {
    const day = entry.entryDate.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });
}

export function buildTreasuryTransferJournalLines(params: {
  fromAccountId: number;
  toAccountId: number;
  amountMinor: number;
  transferNumber: string;
  notes?: string | null;
}): JournalLineInput[] {
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('قيمة التحويل يجب أن تكون أكبر من صفر');
  }
  if (params.fromAccountId === params.toAccountId) {
    throw new Error('لا يمكن التحويل من وإلى نفس الحساب النقدي');
  }
  const memoSuffix = params.notes?.trim() ? ` — ${params.notes.trim()}` : '';
  const lines: JournalLineInput[] = [
    {
      accountId: params.toAccountId,
      debitMinor: params.amountMinor,
      creditMinor: 0,
      memo: `وارد تحويل داخلي ${params.transferNumber}${memoSuffix}`,
    },
    {
      accountId: params.fromAccountId,
      debitMinor: 0,
      creditMinor: params.amountMinor,
      memo: `صادر تحويل داخلي ${params.transferNumber}${memoSuffix}`,
    },
  ];
  validateJournalLines(lines);
  return lines;
}

export function buildSupplierRefundSettlementLines(params: {
  settlementAccountId: number;
  costAccountId: number;
  penaltyExpenseAccountId?: number | null;
  settledRefundMinor: number;
  penaltyMinor?: number;
  claimNumber: string;
  bookingNumber?: string;
}): JournalLineInput[] {
  const settled = Math.round(params.settledRefundMinor);
  const penalty = Math.max(0, Math.round(params.penaltyMinor ?? 0));
  if (!Number.isInteger(settled) || settled <= 0) {
    throw new Error('صافي المبلغ المسترد من المورد يجب أن يكون أكبر من صفر');
  }
  const totalCostRecovery = settled + penalty;
  const bookingRef = params.bookingNumber ? ` لحجز ${params.bookingNumber}` : '';
  const lines: JournalLineInput[] = [
    {
      accountId: params.settlementAccountId,
      debitMinor: settled,
      creditMinor: 0,
      memo: `استلام/قيد استرداد مورد ${params.claimNumber}${bookingRef}`,
    },
  ];

  if (penalty > 0 && params.penaltyExpenseAccountId && params.penaltyExpenseAccountId !== params.costAccountId) {
    lines.push({
      accountId: params.penaltyExpenseAccountId,
      debitMinor: penalty,
      creditMinor: 0,
      memo: `غرامة/خصم إلغاء مورد — ${params.claimNumber}`,
    });
    lines.push({
      accountId: params.costAccountId,
      debitMinor: 0,
      creditMinor: totalCostRecovery,
      memo: `تسوية استرداد تكلفة المورد ${params.claimNumber}${bookingRef}`,
    });
  } else {
    lines.push({
      accountId: params.costAccountId,
      debitMinor: 0,
      creditMinor: settled,
      memo: `تخفيض تكلفة مورد بموجب ${params.claimNumber}${bookingRef}`,
    });
  }

  validateJournalLines(lines);
  return lines;
}

export function checkPartyCreditExposure(params: {
  party: Pick<Party, 'creditLimitMinor' | 'balanceMinor'>;
  additionalDebtMinor: number;
}): {
  hasLimit: boolean;
  creditLimitMinor: number;
  currentBalanceMinor: number;
  projectedBalanceMinor: number;
  exceeded: boolean;
  excessMinor: number;
} {
  const limit = Math.max(0, Math.round(params.party.creditLimitMinor ?? 0));
  const current = Math.round(params.party.balanceMinor ?? 0);
  const added = Math.max(0, Math.round(params.additionalDebtMinor));
  const projected = current + added;
  const exceeded = limit > 0 && added > 0 && projected > limit;
  return {
    hasLimit: limit > 0,
    creditLimitMinor: limit,
    currentBalanceMinor: current,
    projectedBalanceMinor: projected,
    exceeded,
    excessMinor: exceeded ? projected - limit : 0,
  };
}

export function computeVatReturnReport(params: {
  invoices: Invoice[];
  bookings: Booking[];
  entries: JournalEntry[];
  accounts: Account[];
  fromDate?: string | null;
  toDate?: string | null;
}): {
  fromDate: string | null;
  toDate: string | null;
  standardSalesTaxableMinor: number;
  standardSalesVatMinor: number;
  marginSalesBaseMinor: number;
  marginSalesVatMinor: number;
  zeroRatedOrExemptSalesMinor: number;
  salesReturnsTaxableMinor: number;
  salesReturnsVatMinor: number;
  purchasesTaxableMinor: number;
  purchasesInputVatMinor: number;
  purchaseReturnsTaxableMinor: number;
  purchaseReturnsVatMinor: number;
  ledgerOutputVatMinor: number;
  ledgerInputVatMinor: number;
  netVatPayableMinor: number;
  confirmedBookingsCount: number;
  taxableInvoicesCount: number;
} {
  const from = params.fromDate?.trim().slice(0, 10) || null;
  const to = params.toDate?.trim().slice(0, 10) || null;
  const inRange = (dateStr: string) => {
    const day = dateStr.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  };

  let standardSalesTaxableMinor = 0;
  let standardSalesVatMinor = 0;
  let marginSalesBaseMinor = 0;
  let marginSalesVatMinor = 0;
  let zeroRatedOrExemptSalesMinor = 0;
  let salesReturnsTaxableMinor = 0;
  let salesReturnsVatMinor = 0;
  let purchasesTaxableMinor = 0;
  let purchasesInputVatMinor = 0;
  let purchaseReturnsTaxableMinor = 0;
  let purchaseReturnsVatMinor = 0;
  let confirmedBookingsCount = 0;
  let taxableInvoicesCount = 0;

  // Map booking-linked invoices so we don't double count revenue/VAT already carried by the booking
  const bookingIdsWithIssuedInvoice = new Set<number>();

  for (const inv of params.invoices) {
    if (inv.status !== 'ISSUED') continue;
    if (inv.bookingId) {
      bookingIdsWithIssuedInvoice.add(inv.bookingId);
    }
    if (!inRange(inv.invoiceDate)) continue;
    const netMinor = Math.max(0, inv.subtotalMinor - inv.discountMinor);
    if (inv.invoiceType === 'SALE') {
      if (inv.taxMinor > 0) {
        taxableInvoicesCount += 1;
        standardSalesTaxableMinor += netMinor;
        standardSalesVatMinor += inv.taxMinor;
      } else {
        zeroRatedOrExemptSalesMinor += netMinor;
      }
    } else if (inv.invoiceType === 'SALE_RETURN') {
      salesReturnsTaxableMinor += netMinor;
      salesReturnsVatMinor += inv.taxMinor;
    } else if (inv.invoiceType === 'PURCHASE') {
      purchasesTaxableMinor += netMinor;
      purchasesInputVatMinor += inv.taxMinor;
    } else if (inv.invoiceType === 'PURCHASE_RETURN') {
      purchaseReturnsTaxableMinor += netMinor;
      purchaseReturnsVatMinor += inv.taxMinor;
    }
  }

  // Include confirmed/completed bookings that have not been mirrored as a booking-linked invoice
  // (or whose booking date falls in the range when uninvoiced)
  for (const b of params.bookings) {
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') continue;
    const bookingDay = (b.createdAt || b.travelDate).slice(0, 10);
    if (!inRange(bookingDay)) continue;
    confirmedBookingsCount += 1;
    if (bookingIdsWithIssuedInvoice.has(b.id)) continue;

    if (b.taxMinor > 0) {
      if (b.taxMode === 'PROFIT_MARGIN') {
        marginSalesBaseMinor += Math.max(0, b.sellingMinor - b.costMinor);
        marginSalesVatMinor += b.taxMinor;
      } else {
        standardSalesTaxableMinor += b.sellingMinor;
        standardSalesVatMinor += b.taxMinor;
      }
    } else {
      zeroRatedOrExemptSalesMinor += b.sellingMinor;
    }
  }

  const vatOutAcc = params.accounts.find((a) => a.code === '2201');
  const vatInAcc = params.accounts.find((a) => a.code === '2202');
  const filteredEntries = filterJournalEntriesByDateRange(params.entries, { fromDate: from, toDate: to });

  let ledgerOutputVatMinor = 0;
  let ledgerInputVatMinor = 0;
  for (const entry of filteredEntries) {
    for (const line of entry.lines) {
      if (vatOutAcc && line.accountId === vatOutAcc.id) {
        ledgerOutputVatMinor += line.creditMinor - line.debitMinor;
      }
      if (vatInAcc && line.accountId === vatInAcc.id) {
        ledgerInputVatMinor += line.debitMinor - line.creditMinor;
      }
    }
  }

  const netVatPayableMinor = ledgerOutputVatMinor - ledgerInputVatMinor;

  return {
    fromDate: from,
    toDate: to,
    standardSalesTaxableMinor,
    standardSalesVatMinor,
    marginSalesBaseMinor,
    marginSalesVatMinor,
    zeroRatedOrExemptSalesMinor,
    salesReturnsTaxableMinor,
    salesReturnsVatMinor,
    purchasesTaxableMinor,
    purchasesInputVatMinor,
    purchaseReturnsTaxableMinor,
    purchaseReturnsVatMinor,
    ledgerOutputVatMinor,
    ledgerInputVatMinor,
    netVatPayableMinor,
    confirmedBookingsCount,
    taxableInvoicesCount,
  };
}

export function computeBackupHealthStatus(
  settings: {
    lastBackupAt?: string | null;
    lastAutoBackupAt?: string | null;
    autoBackupIntervalHours?: number;
  },
  nowMs = Date.now()
): {
  isOverdue: boolean;
  lastBackupAt: string | null;
  hoursSinceLastBackup: number | null;
  thresholdHours: number;
  message: string | null;
} {
  const intervalHours = Math.max(24, Number(settings.autoBackupIntervalHours || 24));
  const thresholdHours = Math.max(48, intervalHours * 2);

  const manualMs = settings.lastBackupAt ? Date.parse(settings.lastBackupAt) : NaN;
  const autoMs = settings.lastAutoBackupAt ? Date.parse(settings.lastAutoBackupAt) : NaN;

  let latestMs = NaN;
  let lastBackupAt: string | null = null;
  if (Number.isFinite(manualMs) && (!Number.isFinite(autoMs) || manualMs >= autoMs)) {
    latestMs = manualMs;
    lastBackupAt = settings.lastBackupAt || null;
  } else if (Number.isFinite(autoMs)) {
    latestMs = autoMs;
    lastBackupAt = settings.lastAutoBackupAt || null;
  }

  if (!Number.isFinite(latestMs)) {
    return {
      isOverdue: true,
      lastBackupAt: null,
      hoursSinceLastBackup: null,
      thresholdHours,
      message: 'لم يتم أخذ أي نسخة احتياطية لقاعدة البيانات حتى الآن — يُنصح بإنشاء نسخة فورية.',
    };
  }

  const hoursSince = Math.max(0, Math.round((nowMs - latestMs) / (60 * 60 * 1000)));
  const isOverdue = hoursSince > thresholdHours;
  return {
    isOverdue,
    lastBackupAt,
    hoursSinceLastBackup: hoursSince,
    thresholdHours,
    message: isOverdue
      ? `مرّ ${hoursSince} ساعة منذ آخر نسخة احتياطية (تجاوز الحد الوقائي ${thresholdHours} ساعة).`
      : null,
  };
}





