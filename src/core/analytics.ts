import type {
  Account,
  AgingBucketSummary,
  AgingReport,
  Allotment,
  BankCsvMatchCandidate,
  BankCsvStatementRow,
  BankReconciliationLineRow,
  BankReconciliationSummary,
  Booking,
  CashFlowEventItem,
  CashFlowForecastReport,
  DestinationAnalyticsRow,
  GroupRoomType,
  GroupTour,
  GroupTourRoomingRow,
  GroupTourSummary,
  Invoice,
  JournalEntry,
  MonthlyPerformancePoint,
  Party,
  PartyAgingRow,
  SalesPerformanceReport,
  SalesTarget,
  SupplierAnalyticsRow,
  SupplierPayableScheduleItem,
  SupplierPayablesReport,
  SupplierRefundClaim,
  SupplierRefundsSummary,
  TravelAlert,
  TrialBalanceRow,
  User,
} from './types';

const ARABIC_MONTHS = [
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

function diffDays(fromIso: string, toIso: string): number | null {
  const f = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return null;
  return Math.round((t - f) / (24 * 60 * 60 * 1000));
}

function emptyBucketSummary(): AgingBucketSummary {
  return {
    bucket0_30Minor: 0,
    bucket31_60Minor: 0,
    bucket61_90Minor: 0,
    bucketOver90Minor: 0,
    totalMinor: 0,
  };
}

function addAmountToBucket(row: AgingBucketSummary, ageDays: number, amountMinor: number): void {
  if (amountMinor <= 0) return;
  if (ageDays <= 30) {
    row.bucket0_30Minor += amountMinor;
  } else if (ageDays <= 60) {
    row.bucket31_60Minor += amountMinor;
  } else if (ageDays <= 90) {
    row.bucket61_90Minor += amountMinor;
  } else {
    row.bucketOver90Minor += amountMinor;
  }
  row.totalMinor += amountMinor;
}

export function computeAgingReport(params: {
  parties: Party[];
  invoices: Invoice[];
  bookings: Booking[];
  asOfDate?: string;
}): AgingReport {
  const asOfDate = (params.asOfDate || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
  const partyById = new Map<number, Party>();
  for (const p of params.parties) {
    partyById.set(p.id, p);
  }

  const customerMap = new Map<number, PartyAgingRow>();
  const supplierMap = new Map<number, PartyAgingRow>();

  const ensureCustomerRow = (party: Party, dateIso: string, ageDays: number): PartyAgingRow => {
    let row = customerMap.get(party.id);
    if (!row) {
      row = {
        partyId: party.id,
        partyName: party.name,
        partyType: party.partyType,
        phoneE164: party.phoneE164 ?? null,
        oldestDueDate: dateIso,
        maxDaysOverdue: Math.max(0, ageDays),
        itemsCount: 0,
        ...emptyBucketSummary(),
      };
      customerMap.set(party.id, row);
    } else {
      if (dateIso < row.oldestDueDate) row.oldestDueDate = dateIso;
      if (ageDays > row.maxDaysOverdue) row.maxDaysOverdue = ageDays;
    }
    return row;
  };

  const ensureSupplierRow = (party: Party, dateIso: string, ageDays: number): PartyAgingRow => {
    let row = supplierMap.get(party.id);
    if (!row) {
      row = {
        partyId: party.id,
        partyName: party.name,
        partyType: party.partyType,
        phoneE164: party.phoneE164 ?? null,
        oldestDueDate: dateIso,
        maxDaysOverdue: Math.max(0, ageDays),
        itemsCount: 0,
        ...emptyBucketSummary(),
      };
      supplierMap.set(party.id, row);
    } else {
      if (dateIso < row.oldestDueDate) row.oldestDueDate = dateIso;
      if (ageDays > row.maxDaysOverdue) row.maxDaysOverdue = ageDays;
    }
    return row;
  };

  // Track booking IDs covered by credit sale invoices to avoid double-counting
  const bookingById = new Map<number, Booking>();
  for (const b of params.bookings) {
    bookingById.set(b.id, b);
  }
  const bookingIdsWithSaleInvoice = new Set<number>();

  for (const inv of params.invoices) {
    if (inv.status !== 'ISSUED') continue;
    const refDate = (inv.dueDate || inv.invoiceDate || asOfDate).slice(0, 10);
    const ageDays = Math.max(0, diffDays(refDate, asOfDate) ?? 0);

    if (inv.invoiceType === 'SALE' && inv.paymentMethod === 'CREDIT') {
      const party = partyById.get(inv.partyId);
      if (!party) continue;
      if (typeof party.balanceMinor === 'number' && party.balanceMinor <= 0) continue;

      let unpaidMinor = inv.totalMinor;
      if (inv.bookingId) {
        bookingIdsWithSaleInvoice.add(inv.bookingId);
        const bk = bookingById.get(inv.bookingId);
        if (bk) {
          if (bk.status === 'CANCELLED') continue;
          unpaidMinor = Math.max(0, inv.totalMinor - bk.paidAmountMinor);
        }
      }
      if (unpaidMinor <= 0) continue;

      const row = ensureCustomerRow(party, refDate, ageDays);
      addAmountToBucket(row, ageDays, unpaidMinor);
      row.itemsCount += 1;
    } else if (inv.invoiceType === 'PURCHASE' && inv.paymentMethod === 'CREDIT') {
      const party = partyById.get(inv.partyId);
      if (!party) continue;
      if (typeof party.balanceMinor === 'number' && party.balanceMinor >= 0) continue;
      const row = ensureSupplierRow(party, refDate, ageDays);
      addAmountToBucket(row, ageDays, inv.totalMinor);
      row.itemsCount += 1;
    }
  }

  for (const b of params.bookings) {
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') continue;
    const refDate = (b.createdAt || b.travelDate || asOfDate).slice(0, 10);
    const ageDays = Math.max(0, diffDays(refDate, asOfDate) ?? 0);

    // Customer unpaid balance on confirmed/completed bookings not covered by an issued sale invoice
    const remainingCustMinor = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
    if (remainingCustMinor > 0 && !bookingIdsWithSaleInvoice.has(b.id) && !b.linkedInvoiceId) {
      const cust = partyById.get(b.customerId);
      if (cust && (typeof cust.balanceMinor !== 'number' || cust.balanceMinor > 0)) {
        const row = ensureCustomerRow(cust, refDate, ageDays);
        addAmountToBucket(row, ageDays, remainingCustMinor);
        row.itemsCount += 1;
      }
    }

    // Supplier unpaid obligations
    const remainingSupMinor = Math.max(0, b.costMinor - b.supplierPaidMinor);
    if (remainingSupMinor > 0 && b.supplierId) {
      const sup = partyById.get(b.supplierId);
      if (sup && (typeof sup.balanceMinor !== 'number' || sup.balanceMinor < 0)) {
        const row = ensureSupplierRow(sup, refDate, ageDays);
        addAmountToBucket(row, ageDays, remainingSupMinor);
        row.itemsCount += 1;
      }
    }
  }

  const sumBuckets = (rows: PartyAgingRow[]): AgingBucketSummary =>
    rows.reduce<AgingBucketSummary>((acc, r) => {
      acc.bucket0_30Minor += r.bucket0_30Minor;
      acc.bucket31_60Minor += r.bucket31_60Minor;
      acc.bucket61_90Minor += r.bucket61_90Minor;
      acc.bucketOver90Minor += r.bucketOver90Minor;
      acc.totalMinor += r.totalMinor;
      return acc;
    }, emptyBucketSummary());

  const customers = Array.from(customerMap.values()).sort((a, b) => b.totalMinor - a.totalMinor);
  const suppliers = Array.from(supplierMap.values()).sort((a, b) => b.totalMinor - a.totalMinor);

  return {
    asOfDate,
    customers,
    suppliers,
    customerTotals: sumBuckets(customers),
    supplierTotals: sumBuckets(suppliers),
  };
}

export function computeCashFlowForecast(params: {
  trialBalance: TrialBalanceRow[];
  bookings: Booking[];
  invoices: Invoice[];
  parties?: Party[];
  todayIso?: string;
}): CashFlowForecastReport {
  const asOfDate = (params.todayIso || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
  const partyById = new Map<number, Party>();
  for (const p of params.parties || []) {
    partyById.set(p.id, p);
  }

  const currentLiquidCashMinor = params.trialBalance
    .filter((r) => r.accountType === 'ASSET' && r.code.startsWith('110'))
    .reduce((sum, r) => sum + r.netBalanceMinor, 0);

  const events: CashFlowEventItem[] = [];
  const bookingById = new Map<number, Booking>();
  for (const b of params.bookings) {
    bookingById.set(b.id, b);
  }
  const invoiceBookedIds = new Set<number>();

  const classifyHorizon = (dueDate: string): 'OVERDUE' | 'NEXT_7_DAYS' | 'NEXT_30_DAYS' | null => {
    const delta = diffDays(asOfDate, dueDate);
    if (delta === null) return null;
    if (delta < 0) return 'OVERDUE';
    if (delta <= 7) return 'NEXT_7_DAYS';
    if (delta <= 30) return 'NEXT_30_DAYS';
    return null;
  };

  for (const inv of params.invoices) {
    if (inv.status !== 'ISSUED' || inv.paymentMethod !== 'CREDIT') continue;
    const dueDate = (inv.dueDate || inv.invoiceDate || asOfDate).slice(0, 10);
    const horizon = classifyHorizon(dueDate);
    if (!horizon) continue;

    const party = partyById.get(inv.partyId);
    const partyName = party?.name || inv.partyName || '—';

    if (inv.invoiceType === 'SALE') {
      if (party && typeof party.balanceMinor === 'number' && party.balanceMinor <= 0) continue;
      let unpaidMinor = inv.totalMinor;
      if (inv.bookingId) {
        invoiceBookedIds.add(inv.bookingId);
        const bk = bookingById.get(inv.bookingId);
        if (bk) {
          if (bk.status === 'CANCELLED') continue;
          unpaidMinor = Math.max(0, inv.totalMinor - bk.paidAmountMinor);
        }
      }
      if (unpaidMinor <= 0) continue;
      events.push({
        id: `inv-in-${inv.id}`,
        dueDate,
        direction: 'INFLOW',
        sourceType: 'INVOICE_RECEIPT',
        referenceNumber: inv.invoiceNumber,
        partyName,
        description: `تحصيل فاتورة مبيعات آجلة ${inv.invoiceNumber}`,
        amountMinor: unpaidMinor,
        horizon,
      });
    } else if (inv.invoiceType === 'PURCHASE') {
      if (party && typeof party.balanceMinor === 'number' && party.balanceMinor >= 0) continue;
      events.push({
        id: `inv-out-${inv.id}`,
        dueDate,
        direction: 'OUTFLOW',
        sourceType: 'PURCHASE_INVOICE',
        referenceNumber: inv.invoiceNumber,
        partyName,
        description: `سداد فاتورة مشتريات ${inv.invoiceNumber}`,
        amountMinor: inv.totalMinor,
        horizon,
      });
    }
  }

  for (const b of params.bookings) {
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') continue;

    const remainingCust = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
    if (remainingCust > 0 && !invoiceBookedIds.has(b.id) && !b.linkedInvoiceId) {
      const cust = partyById.get(b.customerId);
      if (!cust || typeof cust.balanceMinor !== 'number' || cust.balanceMinor > 0) {
        const dueDate = (b.travelDate || asOfDate).slice(0, 10);
        const horizon = classifyHorizon(dueDate);
        if (horizon) {
          events.push({
            id: `bk-in-${b.id}`,
            dueDate,
            direction: 'INFLOW',
            sourceType: 'BOOKING_RECEIPT',
            referenceNumber: b.bookingNumber,
            partyName: cust?.name || b.customerName || 'عميل',
            description: `تحصيل متبقي حجز ${b.bookingNumber} (${b.destination})`,
            amountMinor: remainingCust,
            horizon,
          });
        }
      }
    }

    const remainingSup = Math.max(0, b.costMinor - b.supplierPaidMinor);
    if (remainingSup > 0 && b.supplierId) {
      const sup = partyById.get(b.supplierId);
      if (!sup || typeof sup.balanceMinor !== 'number' || sup.balanceMinor < 0) {
        const dueDate = (b.timeLimitDate || b.travelDate || asOfDate).slice(0, 10);
        const horizon = classifyHorizon(dueDate);
        if (horizon) {
          events.push({
            id: `bk-out-${b.id}`,
            dueDate,
            direction: 'OUTFLOW',
            sourceType: 'SUPPLIER_PAYABLE',
            referenceNumber: b.bookingNumber,
            partyName: sup?.name || b.supplierName || 'مورد سياحي',
            description: `سداد مستحقات مورد لحجز ${b.bookingNumber}`,
            amountMinor: remainingSup,
            horizon,
          });
        }
      }
    }
  }

  let overdueInflowMinor = 0;
  let overdueOutflowMinor = 0;
  let next7Inflow = 0;
  let next7Outflow = 0;
  let next30Inflow = 0;
  let next30Outflow = 0;

  for (const ev of events) {
    if (ev.direction === 'INFLOW') {
      if (ev.horizon === 'OVERDUE') overdueInflowMinor += ev.amountMinor;
      else if (ev.horizon === 'NEXT_7_DAYS') next7Inflow += ev.amountMinor;
      else next30Inflow += ev.amountMinor;
    } else {
      if (ev.horizon === 'OVERDUE') overdueOutflowMinor += ev.amountMinor;
      else if (ev.horizon === 'NEXT_7_DAYS') next7Outflow += ev.amountMinor;
      else next30Outflow += ev.amountMinor;
    }
  }

  const inflow7DaysMinor = overdueInflowMinor + next7Inflow;
  const outflow7DaysMinor = overdueOutflowMinor + next7Outflow;
  const projectedCash7DaysMinor = currentLiquidCashMinor + inflow7DaysMinor - outflow7DaysMinor;

  const inflow30DaysMinor = inflow7DaysMinor + next30Inflow;
  const outflow30DaysMinor = outflow7DaysMinor + next30Outflow;
  const projectedCash30DaysMinor = currentLiquidCashMinor + inflow30DaysMinor - outflow30DaysMinor;

  events.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.direction.localeCompare(b.direction));

  return {
    asOfDate,
    currentLiquidCashMinor,
    overdueInflowMinor,
    overdueOutflowMinor,
    inflow7DaysMinor,
    outflow7DaysMinor,
    projectedCash7DaysMinor,
    inflow30DaysMinor,
    outflow30DaysMinor,
    projectedCash30DaysMinor,
    hasDeficitRisk: projectedCash7DaysMinor < 0 || projectedCash30DaysMinor < 0,
    events,
  };
}

function monthKeyOffset(year: number, monthIndex0: number, deltaMonths: number): {
  monthKey: string;
  monthLabel: string;
} {
  const dt = new Date(Date.UTC(year, monthIndex0 + deltaMonths, 1));
  const y = dt.getUTCFullYear();
  const m0 = dt.getUTCMonth();
  const monthKey = `${y}-${String(m0 + 1).padStart(2, '0')}`;
  return {
    monthKey,
    monthLabel: `${ARABIC_MONTHS[m0]} ${y}`,
  };
}

function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function computeSalesPerformanceComparison(params: {
  bookings: Booking[];
  users: User[];
  targets: SalesTarget[];
  referenceDate?: Date;
}): SalesPerformanceReport {
  const ref = params.referenceDate || new Date();
  const year = ref.getUTCFullYear();
  const month0 = ref.getUTCMonth();

  const currentMeta = monthKeyOffset(year, month0, 0);
  const prevMeta = monthKeyOffset(year, month0, -1);
  const lastYearMeta = monthKeyOffset(year, month0, -12);

  const seriesMonths: Array<{ monthKey: string; monthLabel: string }> = [];
  for (let offset = -5; offset <= 0; offset += 1) {
    seriesMonths.push(monthKeyOffset(year, month0, offset));
  }

  const companyTargetByMonth = new Map<string, SalesTarget>();
  const agentTargetCurrentMonth = new Map<number, SalesTarget>();
  for (const t of params.targets) {
    if (t.userId === null || t.userId === undefined) {
      companyTargetByMonth.set(t.monthKey, t);
    } else if (t.monthKey === currentMeta.monthKey) {
      agentTargetCurrentMonth.set(t.userId, t);
    }
  }

  const monthAgg = new Map<string, { count: number; selling: number; profit: number }>();
  const agentCurrentAgg = new Map<number, { selling: number; profit: number }>();

  for (const b of params.bookings) {
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') continue;
    const mk = (b.createdAt || b.travelDate || '').trim().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mk)) continue;
    const prev = monthAgg.get(mk) || { count: 0, selling: 0, profit: 0 };
    prev.count += 1;
    prev.selling += b.sellingMinor;
    prev.profit += b.profitMinor;
    monthAgg.set(mk, prev);

    if (mk === currentMeta.monthKey && b.agentUserId) {
      const a = agentCurrentAgg.get(b.agentUserId) || { selling: 0, profit: 0 };
      a.selling += b.sellingMinor;
      a.profit += b.profitMinor;
      agentCurrentAgg.set(b.agentUserId, a);
    }
  }

  const curAgg = monthAgg.get(currentMeta.monthKey) || { count: 0, selling: 0, profit: 0 };
  const prevAgg = monthAgg.get(prevMeta.monthKey) || { count: 0, selling: 0, profit: 0 };
  const yoyAgg = monthAgg.get(lastYearMeta.monthKey) || { count: 0, selling: 0, profit: 0 };

  const curTarget = companyTargetByMonth.get(currentMeta.monthKey);
  const companyTargetSellingMinor = curTarget?.targetSellingMinor ?? 0;
  const companyTargetProfitMinor = curTarget?.targetProfitMinor ?? 0;

  const sixMonthSeries: MonthlyPerformancePoint[] = seriesMonths.map((m) => {
    const agg = monthAgg.get(m.monthKey) || { count: 0, selling: 0, profit: 0 };
    const t = companyTargetByMonth.get(m.monthKey);
    return {
      monthKey: m.monthKey,
      monthLabel: m.monthLabel,
      bookingsCount: agg.count,
      sellingMinor: agg.selling,
      profitMinor: agg.profit,
      targetSellingMinor: t?.targetSellingMinor ?? 0,
      targetProfitMinor: t?.targetProfitMinor ?? 0,
    };
  });

  const agentProgress = params.users
    .filter((u) => u.role === 'AGENT' || agentTargetCurrentMonth.has(u.id) || agentCurrentAgg.has(u.id))
    .map((u) => {
      const actual = agentCurrentAgg.get(u.id) || { selling: 0, profit: 0 };
      const t = agentTargetCurrentMonth.get(u.id);
      const targetSelling = t?.targetSellingMinor ?? 0;
      const targetProfit = t?.targetProfitMinor ?? 0;
      return {
        userId: u.id,
        fullName: u.fullName,
        actualSellingMinor: actual.selling,
        actualProfitMinor: actual.profit,
        targetSellingMinor: targetSelling,
        targetProfitMinor: targetProfit,
        achievementPercent:
          targetSelling > 0 ? Math.round((actual.selling / targetSelling) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.actualSellingMinor - a.actualSellingMinor);

  return {
    currentMonthKey: currentMeta.monthKey,
    currentMonthLabel: currentMeta.monthLabel,
    previousMonthKey: prevMeta.monthKey,
    lastYearMonthKey: lastYearMeta.monthKey,
    currentSellingMinor: curAgg.selling,
    previousSellingMinor: prevAgg.selling,
    lastYearSellingMinor: yoyAgg.selling,
    momSellingChangePercent: percentChange(curAgg.selling, prevAgg.selling),
    yoySellingChangePercent: percentChange(curAgg.selling, yoyAgg.selling),
    currentProfitMinor: curAgg.profit,
    previousProfitMinor: prevAgg.profit,
    momProfitChangePercent: percentChange(curAgg.profit, prevAgg.profit),
    companyTargetSellingMinor,
    companyTargetProfitMinor,
    companySellingProgressPercent:
      companyTargetSellingMinor > 0
        ? Math.round((curAgg.selling / companyTargetSellingMinor) * 1000) / 10
        : 0,
    companyProfitProgressPercent:
      companyTargetProfitMinor > 0
        ? Math.round((curAgg.profit / companyTargetProfitMinor) * 1000) / 10
        : 0,
    sixMonthSeries,
    agentProgress,
  };
}

export function computeSupplierAndDestinationAnalytics(params: {
  bookings: Booking[];
  parties: Party[];
}): {
  suppliers: SupplierAnalyticsRow[];
  destinations: DestinationAnalyticsRow[];
} {
  const partyById = new Map<number, Party>();
  for (const p of params.parties) {
    partyById.set(p.id, p);
  }

  const supMap = new Map<number, SupplierAnalyticsRow>();
  const destMap = new Map<string, DestinationAnalyticsRow>();

  for (const b of params.bookings) {
    if (b.status === 'DRAFT') continue;

    // Supplier metrics
    if (b.supplierId) {
      let sup = supMap.get(b.supplierId);
      if (!sup) {
        sup = {
          supplierId: b.supplierId,
          supplierName: partyById.get(b.supplierId)?.name || b.supplierName || `مورد #${b.supplierId}`,
          bookingsCount: 0,
          confirmedCount: 0,
          cancelledCount: 0,
          cancellationRatePercent: 0,
          totalCostMinor: 0,
          totalSellingMinor: 0,
          totalProfitMinor: 0,
          marginPercent: 0,
          unpaidPayableMinor: 0,
        };
        supMap.set(b.supplierId, sup);
      }
      sup.bookingsCount += 1;
      if (b.status === 'CANCELLED') {
        sup.cancelledCount += 1;
      } else {
        sup.confirmedCount += 1;
        sup.totalCostMinor += b.costMinor;
        sup.totalSellingMinor += b.sellingMinor;
        sup.totalProfitMinor += b.profitMinor;
        sup.unpaidPayableMinor += Math.max(0, b.costMinor - b.supplierPaidMinor);
      }
    }

    // Destination metrics
    const destKey = (b.destination || 'غير محددة').trim();
    let dest = destMap.get(destKey);
    if (!dest) {
      dest = {
        destination: destKey,
        bookingsCount: 0,
        cancelledCount: 0,
        totalSellingMinor: 0,
        totalProfitMinor: 0,
        marginPercent: 0,
      };
      destMap.set(destKey, dest);
    }
    dest.bookingsCount += 1;
    if (b.status === 'CANCELLED') {
      dest.cancelledCount += 1;
    } else {
      dest.totalSellingMinor += b.sellingMinor;
      dest.totalProfitMinor += b.profitMinor;
    }
  }

  const suppliers = Array.from(supMap.values())
    .map((s) => ({
      ...s,
      cancellationRatePercent:
        s.bookingsCount > 0 ? Math.round((s.cancelledCount / s.bookingsCount) * 1000) / 10 : 0,
      marginPercent:
        s.totalSellingMinor > 0 ? Math.round((s.totalProfitMinor / s.totalSellingMinor) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalSellingMinor - a.totalSellingMinor);

  const destinations = Array.from(destMap.values())
    .map((d) => ({
      ...d,
      marginPercent:
        d.totalSellingMinor > 0 ? Math.round((d.totalProfitMinor / d.totalSellingMinor) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalProfitMinor - a.totalProfitMinor);

  return { suppliers, destinations };
}

export function computeBankReconciliationSummary(params: {
  account: Account;
  entries: JournalEntry[];
  reconciledMap: Map<number, { statementDate: string | null; statementRef: string | null; reconciledBy: string | null; reconciledAt: string | null }>;
}): BankReconciliationSummary {
  const lines: BankReconciliationLineRow[] = [];
  let bookBalanceMinor = 0;
  let reconciledBalanceMinor = 0;
  let reconciledCount = 0;
  let unreconciledCount = 0;

  const sortedEntries = [...params.entries].sort(
    (a, b) => b.entryDate.localeCompare(a.entryDate) || b.id - a.id
  );

  for (const entry of sortedEntries) {
    for (const line of entry.lines) {
      if (line.accountId !== params.account.id) continue;
      const netChangeMinor = line.debitMinor - line.creditMinor;
      bookBalanceMinor += netChangeMinor;
      const rec = params.reconciledMap.get(line.id);
      const isReconciled = Boolean(rec);
      if (isReconciled) {
        reconciledBalanceMinor += netChangeMinor;
        reconciledCount += 1;
      } else {
        unreconciledCount += 1;
      }
      lines.push({
        journalLineId: line.id,
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        entryDate: entry.entryDate,
        description: entry.description,
        memo: line.memo ?? null,
        debitMinor: line.debitMinor,
        creditMinor: line.creditMinor,
        netChangeMinor,
        isReconciled,
        statementDate: rec?.statementDate ?? null,
        statementRef: rec?.statementRef ?? null,
        reconciledBy: rec?.reconciledBy ?? null,
        reconciledAt: rec?.reconciledAt ?? null,
      });
    }
  }

  return {
    accountId: params.account.id,
    accountCode: params.account.code,
    accountName: params.account.name,
    bookBalanceMinor,
    reconciledBalanceMinor,
    unreconciledDeltaMinor: bookBalanceMinor - reconciledBalanceMinor,
    reconciledCount,
    unreconciledCount,
    lines,
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeStatementDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const slashYmd = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (slashYmd) {
    return `${slashYmd[1]}-${slashYmd[2].padStart(2, '0')}-${slashYmd[3].padStart(2, '0')}`;
  }
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s.slice(0, 10);
}

function parseAmountNumberMinor(raw: string): number {
  const cleaned = raw.replace(/[,$\s]/g, '').replace(/[()]/g, (m) => (m === '(' ? '-' : ''));
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + (num >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100);
}

export function parseBankStatementCsv(csvText: string): BankCsvStatementRow[] {
  const cleanText = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleanText) return [];
  const rawLines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (rawLines.length === 0) return [];

  const first = rawLines[0];
  const delimiter = (first.match(/;/g)?.length || 0) > (first.match(/,/g)?.length || 0) ? ';' : ',';
  const firstCells = splitCsvLine(first, delimiter).map((c) => c.toLowerCase());

  const findCol = (keywords: string[]) =>
    firstCells.findIndex((c) => keywords.some((k) => c.includes(k)));

  const dateCol = findCol(['date', 'تاريخ', 'التاريخ']);
  const descCol = findCol(['desc', 'memo', 'detail', 'البيان', 'الوصف', 'التفاصيل']);
  const refCol = findCol(['ref', 'المرجع', 'رقم']);
  const amountCol = findCol(['amount', 'net', 'المبلغ', 'صافي']);
  const inflowCol = findCol(['credit', 'deposit', 'inflow', 'وارد', 'إيداع', 'ايداع', 'دائن']);
  const outflowCol = findCol(['debit', 'withdraw', 'outflow', 'صادر', 'سحب', 'مدين']);

  const hasHeader =
    dateCol >= 0 || descCol >= 0 || amountCol >= 0 || inflowCol >= 0 || outflowCol >= 0;

  const startIndex = hasHeader ? 1 : 0;
  const rows: BankCsvStatementRow[] = [];

  for (let i = startIndex; i < rawLines.length; i++) {
    const cells = splitCsvLine(rawLines[i], delimiter);
    if (cells.length < 2) continue;

    const rawDate = cells[dateCol >= 0 ? dateCol : 0] || '';
    const dateIso = normalizeStatementDate(rawDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) continue;

    const description =
      (descCol >= 0 ? cells[descCol] : cells[1]) || 'حركة كشف بنكي';
    const reference = refCol >= 0 ? cells[refCol] || null : cells[3] || null;

    let amountMinor = 0;
    if (amountCol >= 0 && cells[amountCol]) {
      amountMinor = parseAmountNumberMinor(cells[amountCol]);
    } else if (inflowCol >= 0 || outflowCol >= 0) {
      const inflow = inflowCol >= 0 ? parseAmountNumberMinor(cells[inflowCol] || '') : 0;
      const outflow = outflowCol >= 0 ? parseAmountNumberMinor(cells[outflowCol] || '') : 0;
      amountMinor = Math.abs(inflow) - Math.abs(outflow);
    } else if (cells[2]) {
      amountMinor = parseAmountNumberMinor(cells[2]);
    }

    if (amountMinor === 0) continue;

    rows.push({
      rowIndex: i + 1,
      dateIso,
      description,
      reference,
      amountMinor,
    });
  }

  return rows;
}

export function matchBankStatementToBookLines(
  statementRows: BankCsvStatementRow[],
  bookLines: BankReconciliationLineRow[]
): BankCsvMatchCandidate[] {
  const unreconciled = bookLines.filter((l) => !l.isReconciled);
  const usedLineIds = new Set<number>();
  const results: Array<BankCsvMatchCandidate | null> = statementRows.map(() => null);

  // Pass 1: Exact date & exact amount
  statementRows.forEach((row, idx) => {
    const found = unreconciled.find(
      (line) =>
        !usedLineIds.has(line.journalLineId) &&
        line.entryDate.slice(0, 10) === row.dateIso &&
        line.netChangeMinor === row.amountMinor
    );
    if (found) {
      usedLineIds.add(found.journalLineId);
      results[idx] = { statementRow: row, matchedLine: found, confidence: 'EXACT' };
    }
  });

  // Pass 2: Within +/- 3 days & exact amount
  statementRows.forEach((row, idx) => {
    if (results[idx]) return;
    const found = unreconciled.find((line) => {
      if (usedLineIds.has(line.journalLineId)) return false;
      if (line.netChangeMinor !== row.amountMinor) return false;
      const days = diffDays(line.entryDate, row.dateIso);
      return days !== null && Math.abs(days) <= 3;
    });
    if (found) {
      usedLineIds.add(found.journalLineId);
      results[idx] = { statementRow: row, matchedLine: found, confidence: 'DATE_WINDOW' };
    }
  });

  // Pass 3: Amount-only match
  statementRows.forEach((row, idx) => {
    if (results[idx]) return;
    const found = unreconciled.find(
      (line) => !usedLineIds.has(line.journalLineId) && line.netChangeMinor === row.amountMinor
    );
    if (found) {
      usedLineIds.add(found.journalLineId);
      results[idx] = { statementRow: row, matchedLine: found, confidence: 'AMOUNT_ONLY' };
    } else {
      results[idx] = { statementRow: row, matchedLine: null, confidence: 'UNMATCHED' };
    }
  });

  return results.map((r, i) => r ?? { statementRow: statementRows[i], matchedLine: null, confidence: 'UNMATCHED' });
}

export function computeGroupTourSummary(
  tour: GroupTour,
  bookings: Booking[]
): GroupTourSummary {
  const linked = bookings.filter((b) => b.groupTourId === tour.id && b.status !== 'CANCELLED');
  let bookedSeats = 0;
  let totalSellingMinor = 0;
  let totalCostMinor = 0;
  let totalProfitMinor = 0;
  let collectedMinor = 0;
  const roomingList: GroupTourRoomingRow[] = [];

  for (const b of linked) {
    const paxCount =
      b.passengers && b.passengers.length > 0
        ? b.passengers.length
        : b.paxPricing
          ? Math.max(
              1,
              (b.paxPricing.adultsCount || 0) +
                (b.paxPricing.childrenCount || 0) +
                (b.paxPricing.infantsCount || 0)
            )
          : 1;
    bookedSeats += paxCount;
    totalSellingMinor += b.totalSellingMinor;
    totalCostMinor += b.costMinor;
    totalProfitMinor += b.profitMinor;
    collectedMinor += b.paidAmountMinor;

    const rType: GroupRoomType = b.roomType || (paxCount === 1 ? 'SINGLE' : paxCount === 3 ? 'TRIPLE' : paxCount >= 4 ? 'QUAD' : 'DOUBLE');
    roomingList.push({
      bookingId: b.id,
      bookingNumber: b.bookingNumber,
      customerName: b.customerName || 'مسافر',
      roomLabel: b.roomLabel?.trim() || `غرفة ${roomingList.length + 1}`,
      roomType: rType,
      seatsCount: paxCount,
      passengerNames: (b.passengers || []).map((p) => p.fullName).filter(Boolean),
      totalSellingMinor: b.totalSellingMinor,
      paidAmountMinor: b.paidAmountMinor,
      status: b.status,
    });
  }

  const remainingSeats = Math.max(0, tour.totalSeats - bookedSeats);
  const occupancyPercent =
    tour.totalSeats > 0 ? Math.min(100, Math.round((bookedSeats / tour.totalSeats) * 1000) / 10) : 0;

  return {
    bookedSeats,
    remainingSeats,
    occupancyPercent,
    totalSellingMinor,
    totalCostMinor,
    totalProfitMinor,
    collectedMinor,
    roomingList,
  };
}

export function computeSupplierRefundsSummary(
  claims: SupplierRefundClaim[]
): SupplierRefundsSummary {
  let pendingCount = 0;
  let settledCount = 0;
  let rejectedCount = 0;
  let totalExpectedRefundMinor = 0;
  let totalSettledRefundMinor = 0;
  let totalPenaltyMinor = 0;

  for (const c of claims) {
    if (c.status === 'SETTLED') {
      settledCount += 1;
      totalSettledRefundMinor += c.settledRefundMinor;
      totalPenaltyMinor += c.supplierPenaltyMinor;
    } else if (c.status === 'REJECTED') {
      rejectedCount += 1;
    } else {
      pendingCount += 1;
      totalExpectedRefundMinor += c.expectedRefundMinor;
      totalPenaltyMinor += c.supplierPenaltyMinor;
    }
  }

  return {
    totalClaimsCount: claims.length,
    pendingCount,
    settledCount,
    rejectedCount,
    totalExpectedRefundMinor,
    totalSettledRefundMinor,
    totalPenaltyMinor,
  };
}

export function computeQuotationConversionMetrics(
  quotations: Array<{
    status: string;
    agentUserId?: number | null;
    agentName?: string | null;
    grandTotalMinor: number;
  }>,
  users: User[] = []
): {
  totalQuotes: number;
  openCount: number;
  approvedCount: number;
  convertedCount: number;
  rejectedOrExpiredCount: number;
  conversionRatePercent: number;
  pipelineValueMinor: number;
  convertedValueMinor: number;
  byAgent: Array<{
    userId: number;
    fullName: string;
    totalCount: number;
    convertedCount: number;
    conversionRatePercent: number;
    convertedValueMinor: number;
  }>;
} {
  let openCount = 0;
  let approvedCount = 0;
  let convertedCount = 0;
  let rejectedOrExpiredCount = 0;
  let pipelineValueMinor = 0;
  let convertedValueMinor = 0;

  const userNameMap = new Map<number, string>();
  for (const u of users) {
    userNameMap.set(u.id, u.fullName);
  }

  const agentStats = new Map<
    number,
    { userId: number; fullName: string; totalCount: number; convertedCount: number; convertedValueMinor: number }
  >();

  for (const q of quotations) {
    if (q.status === 'OPEN') {
      openCount += 1;
      pipelineValueMinor += q.grandTotalMinor;
    } else if (q.status === 'APPROVED') {
      approvedCount += 1;
      pipelineValueMinor += q.grandTotalMinor;
    } else if (q.status === 'CONVERTED') {
      convertedCount += 1;
      convertedValueMinor += q.grandTotalMinor;
    } else {
      rejectedOrExpiredCount += 1;
    }

    if (q.agentUserId) {
      const uid = Number(q.agentUserId);
      const entry = agentStats.get(uid) ?? {
        userId: uid,
        fullName: q.agentName || userNameMap.get(uid) || `موظف #${uid}`,
        totalCount: 0,
        convertedCount: 0,
        convertedValueMinor: 0,
      };
      entry.totalCount += 1;
      if (q.status === 'CONVERTED') {
        entry.convertedCount += 1;
        entry.convertedValueMinor += q.grandTotalMinor;
      }
      agentStats.set(uid, entry);
    }
  }

  const totalQuotes = quotations.length;
  const conversionRatePercent =
    totalQuotes > 0 ? Math.round((convertedCount / totalQuotes) * 1000) / 10 : 0;

  const byAgent = Array.from(agentStats.values())
    .map((a) => ({
      ...a,
      conversionRatePercent: a.totalCount > 0 ? Math.round((a.convertedCount / a.totalCount) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.conversionRatePercent - a.conversionRatePercent || b.convertedCount - a.convertedCount);

  return {
    totalQuotes,
    openCount,
    approvedCount,
    convertedCount,
    rejectedOrExpiredCount,
    conversionRatePercent,
    pipelineValueMinor,
    convertedValueMinor,
    byAgent,
  };
}

export function computeSupplierPayablesSchedule(params: {
  bookings: Booking[];
  invoices: Invoice[];
  parties: Party[];
  todayIso?: string;
}): SupplierPayablesReport {
  const cleanToday = (params.todayIso || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
  const partyMap = new Map<number, Party>();
  for (const p of params.parties) {
    partyMap.set(p.id, p);
  }

  const items: SupplierPayableScheduleItem[] = [];

  for (const b of params.bookings) {
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') continue;
    const unpaid = Math.max(0, b.costMinor - b.supplierPaidMinor);
    if (unpaid <= 0) continue;

    const dueDate = (b.timeLimitDate || b.travelDate || cleanToday).slice(0, 10);
    const daysUntilDue = diffDays(cleanToday, dueDate) ?? 0;
    const urgency = daysUntilDue < 0 ? 'OVERDUE' : daysUntilDue <= 7 ? 'DUE_SOON' : 'UPCOMING';
    const supplier = b.supplierId ? partyMap.get(b.supplierId) : undefined;

    items.push({
      id: `bk-ap-${b.id}`,
      sourceType: 'BOOKING',
      referenceId: b.id,
      referenceNumber: b.bookingNumber,
      supplierId: b.supplierId ?? null,
      supplierName: b.supplierName || supplier?.name || 'مورد غير محدد',
      title: `${b.title} (${b.destination})`,
      dueDate,
      daysUntilDue,
      urgency,
      totalObligationMinor: b.costMinor,
      paidMinor: b.supplierPaidMinor,
      remainingMinor: unpaid,
      bookingId: b.id,
    });
  }

  for (const inv of params.invoices) {
    if (inv.status !== 'ISSUED' || inv.invoiceType !== 'PURCHASE' || inv.paymentMethod !== 'CREDIT') continue;
    if (inv.bookingId) continue; // already tracked on the booking payable row above
    const party = partyMap.get(inv.partyId);
    const dueDate = (inv.dueDate || inv.invoiceDate || cleanToday).slice(0, 10);
    const daysUntilDue = diffDays(cleanToday, dueDate) ?? 0;
    const urgency = daysUntilDue < 0 ? 'OVERDUE' : daysUntilDue <= 7 ? 'DUE_SOON' : 'UPCOMING';

    items.push({
      id: `inv-ap-${inv.id}`,
      sourceType: 'PURCHASE_INVOICE',
      referenceId: inv.id,
      referenceNumber: inv.invoiceNumber,
      supplierId: inv.partyId,
      supplierName: inv.partyName || party?.name || `مورد #${inv.partyId}`,
      title: inv.notes?.trim() || `فاتورة مشتريات آجلة ${inv.invoiceNumber}`,
      dueDate,
      daysUntilDue,
      urgency,
      totalObligationMinor: inv.totalMinor,
      paidMinor: 0,
      remainingMinor: inv.totalMinor,
      bookingId: null,
    });
  }

  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.remainingMinor - a.remainingMinor);

  let overdueMinor = 0;
  let dueSoonMinor = 0;
  let upcomingMinor = 0;
  for (const it of items) {
    if (it.urgency === 'OVERDUE') overdueMinor += it.remainingMinor;
    else if (it.urgency === 'DUE_SOON') dueSoonMinor += it.remainingMinor;
    else upcomingMinor += it.remainingMinor;
  }

  return {
    asOfDate: cleanToday,
    totalPayableMinor: overdueMinor + dueSoonMinor + upcomingMinor,
    overdueMinor,
    dueSoonMinor,
    upcomingMinor,
    itemsCount: items.length,
    items,
  };
}

export function computeAllotmentAlerts(
  allotments: Allotment[],
  todayIso = new Date().toISOString().slice(0, 10)
): TravelAlert[] {
  const cleanToday = todayIso.trim().slice(0, 10);
  const alerts: TravelAlert[] = [];

  for (const a of allotments) {
    if (a.status !== 'ACTIVE') continue;
    if (!a.releaseDate) continue;
    const remaining = Math.max(0, a.totalUnits - a.usedUnits);
    if (remaining <= 0) continue;

    const daysToRelease = diffDays(cleanToday, a.releaseDate.slice(0, 10));
    if (daysToRelease === null || daysToRelease > 5) continue;

    alerts.push({
      id: `allotment-release-${a.id}`,
      severity: daysToRelease <= 1 ? 'HIGH' : 'MEDIUM',
      kind: 'ALLOTMENT_RELEASE_DUE',
      bookingId: 0,
      bookingNumber: a.allotmentCode,
      customerName: a.supplierName || 'مخزون محجوز مسبقاً',
      dueDate: a.releaseDate.slice(0, 10),
      allotmentId: a.id,
      message:
        daysToRelease < 0
          ? `انتهت مهلة تحرير حصة "${a.title}" ومتبقي ${remaining} وحدة غير مباعة`
          : daysToRelease === 0
            ? `اليوم آخر موعد تحرير لحصة "${a.title}" (${remaining} وحدة متبقية)`
            : `مهلة تحرير حصة "${a.title}" خلال ${daysToRelease} أيام (${remaining} وحدة متبقية)`,
    });
  }

  return alerts;
}



