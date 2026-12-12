import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBookingPricing,
  calculatePaxPricingTotal,
  computeAgentCommissions,
  computeTravelAndPassportAlerts,
} from './accounting';
import {
  computeAgingReport,
  computeAllotmentAlerts,
  computeBankReconciliationSummary,
  computeCashFlowForecast,
  computeGroupTourSummary,
  computeQuotationConversionMetrics,
  computeSalesPerformanceComparison,
  computeSupplierAndDestinationAnalytics,
  computeSupplierPayablesSchedule,
  computeSupplierRefundsSummary,
  matchBankStatementToBookLines,
  parseBankStatementCsv,
} from './analytics';
import type {
  Account,
  Allotment,
  BankReconciliationLineRow,
  Booking,
  GroupTour,
  Invoice,
  JournalEntry,
  Party,
  SalesTarget,
  SupplierRefundClaim,
  TrialBalanceRow,
  User,
} from './types';

test('computeAgingReport classifies customer and supplier balances into 0-30, 31-60, 61-90, and >90 day buckets', () => {
  const parties: Party[] = [
    { id: 1, partyType: 'CUSTOMER', name: 'عميل أ', phoneE164: '+966501', whatsappOptIn: true, taxNumber: null, accountId: 10, notes: null, createdAt: '2026-01-01', balanceMinor: 50000 },
    { id: 2, partyType: 'CUSTOMER', name: 'عميل مسدد', phoneE164: '+966502', whatsappOptIn: true, taxNumber: null, accountId: 10, notes: null, createdAt: '2026-01-01', balanceMinor: 0 },
    { id: 3, partyType: 'SUPPLIER', name: 'مورد فنادق', phoneE164: null, whatsappOptIn: false, taxNumber: null, accountId: 20, notes: null, createdAt: '2026-01-01', balanceMinor: -30000 },
  ];

  const invoices: Invoice[] = [
    { id: 1, invoiceNumber: 'INV-1', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 1, invoiceDate: '2026-08-01', dueDate: '2026-08-10', subtotalMinor: 10000, discountMinor: 0, taxMinor: 0, totalMinor: 10000, journalEntryId: 1, status: 'ISSUED', notes: null, createdAt: '2026-08-01' }, // >90 days from 2026-11-28 (110d)
    { id: 2, invoiceNumber: 'INV-2', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 1, invoiceDate: '2026-09-15', dueDate: '2026-09-20', subtotalMinor: 20000, discountMinor: 0, taxMinor: 0, totalMinor: 20000, journalEntryId: 2, status: 'ISSUED', notes: null, createdAt: '2026-09-15' }, // 69 days -> 61-90
    { id: 3, invoiceNumber: 'INV-3', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 2, invoiceDate: '2026-10-01', dueDate: '2026-10-05', subtotalMinor: 15000, discountMinor: 0, taxMinor: 0, totalMinor: 15000, journalEntryId: 3, status: 'ISSUED', notes: null, createdAt: '2026-10-01' }, // excluded because party balance is 0
  ];

  const bookings: Booking[] = [
    {
      id: 11, bookingNumber: 'BK-11', serviceType: 'HOTEL', status: 'CONFIRMED', customerId: 1, supplierId: 3, title: 'فندق', destination: 'دبي',
      travelDate: '2026-12-01', returnDate: null, pnrReference: null, carrierOrHotel: null,
      costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 30000, costMinor: 30000,
      sellingCurrency: 'USD', sellingExchangeRate: 1, sellingForeignMinor: 20000, sellingMinor: 20000,
      taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 20000, profitMinor: -10000,
      paidAmountMinor: 0, supplierPaidMinor: 0, journalEntryId: 4, notes: null, createdAt: '2026-10-15', // 44 days -> 31-60
    },
  ];

  const report = computeAgingReport({ parties, invoices, bookings, asOfDate: '2026-11-28' });
  assert.equal(report.customers.length, 1);
  assert.equal(report.customers[0].bucket31_60Minor, 20000);
  assert.equal(report.customers[0].bucket61_90Minor, 20000);
  assert.equal(report.customers[0].bucketOver90Minor, 10000);
  assert.equal(report.customers[0].totalMinor, 50000);

  assert.equal(report.suppliers.length, 1);
  assert.equal(report.suppliers[0].bucket31_60Minor, 30000);
  assert.equal(report.supplierTotals.totalMinor, 30000);
});

test('computeCashFlowForecast computes 7d/30d inflows, outflows, and detects cash deficit risk', () => {
  const trialBalance: TrialBalanceRow[] = [
    { accountId: 1, code: '1101', name: 'الصندوق', accountType: 'ASSET', totalDebitMinor: 10000, totalCreditMinor: 0, netBalanceMinor: 10000 },
    { accountId: 2, code: '1102', name: 'البنك', accountType: 'ASSET', totalDebitMinor: 15000, totalCreditMinor: 0, netBalanceMinor: 15000 },
  ];
  const bookings: Booking[] = [
    {
      id: 1, bookingNumber: 'BK-01', serviceType: 'FLIGHT', status: 'CONFIRMED', customerId: 1, supplierId: 2, title: 'رحلة', destination: 'إسطنبول',
      travelDate: '2026-12-03', returnDate: null, pnrReference: null, carrierOrHotel: null, timeLimitDate: '2026-11-30',
      costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 40000, costMinor: 40000,
      sellingCurrency: 'USD', sellingExchangeRate: 1, sellingForeignMinor: 50000, sellingMinor: 50000,
      taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 50000, profitMinor: 10000,
      paidAmountMinor: 10000, supplierPaidMinor: 0, journalEntryId: 1, notes: null, createdAt: '2026-11-25',
    },
  ];
  const report = computeCashFlowForecast({ trialBalance, bookings, invoices: [], todayIso: '2026-11-28' });
  assert.equal(report.currentLiquidCashMinor, 25000);
  assert.equal(report.inflow7DaysMinor, 40000);
  assert.equal(report.outflow7DaysMinor, 40000);
  assert.equal(report.projectedCash7DaysMinor, 25000);
  assert.equal(report.hasDeficitRisk, false);

  // If cash is lower and supplier due immediately > cash + inflows -> deficit risk
  const lowCash = computeCashFlowForecast({
    trialBalance: [{ accountId: 1, code: '1101', name: 'الصندوق', accountType: 'ASSET', totalDebitMinor: 5000, totalCreditMinor: 0, netBalanceMinor: 5000 }],
    bookings: [{ ...bookings[0], paidAmountMinor: 50000 }], // customer already paid, supplier still due 40,000
    invoices: [],
    todayIso: '2026-11-28',
  });
  assert.equal(lowCash.projectedCash7DaysMinor, -35000);
  assert.equal(lowCash.hasDeficitRisk, true);
});

test('computeSalesPerformanceComparison calculates MoM, YoY, targets, and 6-month series', () => {
  const users: User[] = [
    { id: 2, username: 'ahmed', fullName: 'أحمد', role: 'AGENT', commissionPercent: 10, isActive: true, createdAt: '2026-01-01' },
  ];
  const targets: SalesTarget[] = [
    { id: 1, monthKey: '2026-11', userId: null, targetSellingMinor: 100000, targetProfitMinor: 20000, updatedAt: '2026-11-01' },
    { id: 2, monthKey: '2026-11', userId: 2, targetSellingMinor: 60000, targetProfitMinor: 12000, updatedAt: '2026-11-01' },
  ];
  const mkBooking = (id: number, createdAt: string, sellingMinor: number, profitMinor: number, agentUserId: number | null): Booking => ({
    id, bookingNumber: `BK-${id}`, serviceType: 'PACKAGE', status: 'CONFIRMED', customerId: 1, supplierId: 2, agentUserId,
    title: 'باقة', destination: 'دبي', travelDate: '2026-12-10', returnDate: null, pnrReference: null, carrierOrHotel: null,
    costCurrency: 'USD', exchangeRate: 1, costForeignMinor: sellingMinor - profitMinor, costMinor: sellingMinor - profitMinor,
    sellingCurrency: 'USD', sellingExchangeRate: 1, sellingForeignMinor: sellingMinor, sellingMinor,
    taxRatePercent: 0, taxMinor: 0, totalSellingMinor: sellingMinor, profitMinor,
    paidAmountMinor: 0, supplierPaidMinor: 0, journalEntryId: 1, notes: null, createdAt,
  });

  const bookings: Booking[] = [
    mkBooking(1, '2025-11-10', 40000, 8000, 2),
    mkBooking(2, '2026-10-12', 50000, 10000, 2),
    mkBooking(3, '2026-11-15', 75000, 15000, 2),
  ];

  const perf = computeSalesPerformanceComparison({
    bookings,
    users,
    targets,
    referenceDate: new Date('2026-11-28T00:00:00Z'),
  });

  assert.equal(perf.currentSellingMinor, 75000);
  assert.equal(perf.previousSellingMinor, 50000);
  assert.equal(perf.momSellingChangePercent, 50);
  assert.equal(perf.yoySellingChangePercent, 87.5);
  assert.equal(perf.companySellingProgressPercent, 75);
  assert.equal(perf.sixMonthSeries.length, 6);
  assert.equal(perf.agentProgress[0].achievementPercent, 125);
});

test('computeSupplierAndDestinationAnalytics calculates cancellation rates and margins', () => {
  const parties: Party[] = [
    { id: 10, partyType: 'SUPPLIER', name: 'طيران الخليج', phoneE164: null, whatsappOptIn: false, taxNumber: null, accountId: 20, notes: null, createdAt: '2026-01-01' },
  ];
  const bookings: Booking[] = [
    {
      id: 1, bookingNumber: 'BK-1', serviceType: 'FLIGHT', status: 'COMPLETED', customerId: 1, supplierId: 10, title: 'طيران', destination: 'لندن',
      travelDate: '2026-11-10', returnDate: null, pnrReference: null, carrierOrHotel: null,
      costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 80000, costMinor: 80000,
      sellingCurrency: 'USD', sellingExchangeRate: 1, sellingForeignMinor: 100000, sellingMinor: 100000,
      taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 100000, profitMinor: 20000,
      paidAmountMinor: 100000, supplierPaidMinor: 50000, journalEntryId: 1, notes: null, createdAt: '2026-11-01',
    },
    {
      id: 2, bookingNumber: 'BK-2', serviceType: 'FLIGHT', status: 'CANCELLED', customerId: 1, supplierId: 10, title: 'طيران', destination: 'لندن',
      travelDate: '2026-11-15', returnDate: null, pnrReference: null, carrierOrHotel: null,
      costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 40000, costMinor: 40000,
      sellingCurrency: 'USD', sellingExchangeRate: 1, sellingForeignMinor: 50000, sellingMinor: 50000,
      taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 50000, profitMinor: 10000,
      paidAmountMinor: 0, supplierPaidMinor: 0, journalEntryId: 2, notes: null, createdAt: '2026-11-02',
    },
  ];

  const { suppliers, destinations } = computeSupplierAndDestinationAnalytics({ bookings, parties });
  assert.equal(suppliers.length, 1);
  assert.equal(suppliers[0].cancellationRatePercent, 50);
  assert.equal(suppliers[0].marginPercent, 20);
  assert.equal(suppliers[0].unpaidPayableMinor, 30000);
  assert.equal(destinations[0].destination, 'لندن');
  assert.equal(destinations[0].totalProfitMinor, 20000);
});

test('computeBankReconciliationSummary computes book vs reconciled vs unreconciled delta', () => {
  const account: Account = { id: 2, code: '1102', name: 'البنك', accountType: 'ASSET', parentId: null, isSystem: true, isActive: true };
  const entries: JournalEntry[] = [
    {
      id: 1, entryNumber: 'JE-1', entryDate: '2026-11-01', description: 'إيداع', referenceType: null, referenceId: null, status: 'POSTED', reversedByEntryId: null, createdAt: '2026-11-01',
      lines: [{ id: 101, entryId: 1, accountId: 2, debitMinor: 50000, creditMinor: 0 }],
    },
    {
      id: 2, entryNumber: 'JE-2', entryDate: '2026-11-05', description: 'شيك قيد التحصيل', referenceType: null, referenceId: null, status: 'POSTED', reversedByEntryId: null, createdAt: '2026-11-05',
      lines: [{ id: 102, entryId: 2, accountId: 2, debitMinor: 0, creditMinor: 12000 }],
    },
  ];
  const reconciledMap = new Map([[101, { statementDate: '2026-11-28', statementRef: 'STMT-1', reconciledBy: 'Admin', reconciledAt: '2026-11-28' }]]);
  const summary = computeBankReconciliationSummary({ account, entries, reconciledMap });
  assert.equal(summary.bookBalanceMinor, 38000);
  assert.equal(summary.reconciledBalanceMinor, 50000);
  assert.equal(summary.unreconciledDeltaMinor, -12000);
  assert.equal(summary.reconciledCount, 1);
  assert.equal(summary.unreconciledCount, 1);
});

test('computeTravelAndPassportAlerts detects upcoming visa appointment and computeAgentCommissions tracks payouts', () => {
  const users: User[] = [{ id: 3, username: 'agent1', fullName: 'سالم', role: 'AGENT', commissionPercent: 10, isActive: true, createdAt: '2026-11-01' }];
  const bookings: Booking[] = [
    {
      id: 5, bookingNumber: 'BK-5', serviceType: 'VISA', status: 'CONFIRMED', customerId: 1, supplierId: 2, agentUserId: 3,
      title: 'تأشيرة شنغن', destination: 'إيطاليا', travelDate: '2026-12-20', returnDate: null, pnrReference: null, carrierOrHotel: null,
      serviceDetails: { visaType: 'SCHENGEN', appointmentDate: '2026-11-29' }, visaStage: 'APPOINTMENT_BOOKED',
      costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 10000, costMinor: 10000,
      sellingCurrency: 'USD', sellingExchangeRate: 1, sellingForeignMinor: 20000, sellingMinor: 20000,
      taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 20000, profitMinor: 10000,
      paidAmountMinor: 20000, supplierPaidMinor: 10000, journalEntryId: 1, notes: null, createdAt: '2026-11-20',
      agentCommissionMinor: 1000,
    },
  ];
  const alerts = computeTravelAndPassportAlerts(bookings, '2026-11-28', 'USD');
  assert.ok(alerts.some((a) => a.kind === 'VISA_APPOINTMENT_DUE'));

  const comm = computeAgentCommissions(bookings, users, [
    { id: 1, payoutNumber: 'CP-0001', userId: 3, periodMonth: '2026-11', amountMinor: 400, paymentAccountCode: '1102', payoutDate: '2026-11-28', journalEntryId: 9, notes: null, createdBy: 'Admin', createdAt: '2026-11-28' },
  ]);
  assert.equal(comm[0].totalCommissionMinor, 1000);
  assert.equal(comm[0].paidCommissionMinor, 400);
  assert.equal(comm[0].unpaidCommissionMinor, 600);
});

test('calculateBookingPricing supports PROFIT_MARGIN VAT and calculatePaxPricingTotal sums ADT/CHD/INF', () => {
  const marginVat = calculateBookingPricing({
    costMinor: 80000,
    sellingMinor: 100000,
    taxRatePercent: 15,
    taxMode: 'PROFIT_MARGIN',
  });
  // Profit = 200.00 -> 15% VAT on 200.00 = 30.00 (3000 minor)
  assert.equal(marginVat.profitMinor, 20000);
  assert.equal(marginVat.taxMinor, 3000);
  assert.equal(marginVat.totalSellingMinor, 103000);

  const pax = calculatePaxPricingTotal({
    adultsCount: 2,
    adultUnitMinor: 50000,
    childrenCount: 1,
    childUnitMinor: 35000,
    infantsCount: 1,
    infantUnitMinor: 5000,
  });
  assert.equal(pax.totalPassengers, 4);
  assert.equal(pax.totalMinor, 140000);
});

test('parseBankStatementCsv and matchBankStatementToBookLines auto-match exact, 3-day window, and amount-only lines', () => {
  const csv = [
    'التاريخ,البيان,وارد,صادر,المرجع',
    '2026-11-10,حوالة عميل عمر,500.00,0,REF-01',
    '2026-11-14,سداد فندق,0,220.00,REF-02',
    '2026-11-25,إيداع نقدي,150.00,0,REF-03',
  ].join('\n');

  const parsed = parseBankStatementCsv(csv);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].amountMinor, 50000);
  assert.equal(parsed[1].amountMinor, -22000);

  const bookLines: BankReconciliationLineRow[] = [
    {
      journalLineId: 11, entryId: 1, entryNumber: 'JE-1', entryDate: '2026-11-10',
      description: 'تحصيل عمر', memo: null, debitMinor: 50000, creditMinor: 0, netChangeMinor: 50000,
      isReconciled: false, statementDate: null, statementRef: null, reconciledBy: null, reconciledAt: null,
    },
    {
      journalLineId: 12, entryId: 2, entryNumber: 'JE-2', entryDate: '2026-11-12',
      description: 'دفع مورد', memo: null, debitMinor: 0, creditMinor: 22000, netChangeMinor: -22000,
      isReconciled: false, statementDate: null, statementRef: null, reconciledBy: null, reconciledAt: null,
    },
    {
      journalLineId: 13, entryId: 3, entryNumber: 'JE-3', entryDate: '2026-11-01',
      description: 'إيداع قديم', memo: null, debitMinor: 15000, creditMinor: 0, netChangeMinor: 15000,
      isReconciled: false, statementDate: null, statementRef: null, reconciledBy: null, reconciledAt: null,
    },
  ];

  const matches = matchBankStatementToBookLines(parsed, bookLines);
  assert.equal(matches[0].confidence, 'EXACT');
  assert.equal(matches[0].matchedLine?.journalLineId, 11);
  assert.equal(matches[1].confidence, 'DATE_WINDOW');
  assert.equal(matches[1].matchedLine?.journalLineId, 12);
  assert.equal(matches[2].confidence, 'AMOUNT_ONLY');
  assert.equal(matches[2].matchedLine?.journalLineId, 13);
});

test('computeGroupTourSummary and computeSupplierRefundsSummary aggregate occupancy and claims accurately', () => {
  const tour: GroupTour = {
    id: 1, groupCode: 'GRP-0001', title: 'جروب إسطنبول الشتوي', destination: 'إسطنبول',
    departureDate: '2026-12-15', returnDate: '2026-12-22', totalSeats: 20, supplierId: 2,
    hotelName: 'Hilton', packageCostMinor: 1000000, sellingPerSeatMinor: 85000, status: 'CONFIRMED',
    notes: null, createdBy: 'Admin', createdAt: '2026-11-20',
  };
  const bookings: Booking[] = [
    {
      id: 1, bookingNumber: 'BK-1', serviceType: 'PACKAGE', status: 'CONFIRMED', customerId: 1, supplierId: 2,
      title: 'حجز عائلة', destination: 'إسطنبول', travelDate: '2026-12-15', returnDate: '2026-12-22',
      pnrReference: null, carrierOrHotel: null, costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 180000,
      costMinor: 180000, sellingMinor: 255000, taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 255000,
      profitMinor: 75000, paidAmountMinor: 100000, supplierPaidMinor: 0, journalEntryId: 1, notes: null,
      groupTourId: 1, roomLabel: 'Room 101', roomType: 'TRIPLE',
      passengers: [
        { id: 1, bookingId: 1, fullName: 'أحمد' },
        { id: 2, bookingId: 1, fullName: 'سارة' },
        { id: 3, bookingId: 1, fullName: 'ليلى' },
      ],
      createdAt: '2026-11-21',
    },
  ];
  const tourSummary = computeGroupTourSummary(tour, bookings);
  assert.equal(tourSummary.bookedSeats, 3);
  assert.equal(tourSummary.remainingSeats, 17);
  assert.equal(tourSummary.occupancyPercent, 15);
  assert.equal(tourSummary.roomingList[0].roomLabel, 'Room 101');
  assert.equal(tourSummary.roomingList[0].roomType, 'TRIPLE');

  const claims: SupplierRefundClaim[] = [
    {
      id: 1, claimNumber: 'RFN-0001', bookingId: 1, supplierId: 2, claimType: 'PARTIAL_REFUND',
      status: 'AIRLINE_REVIEW', requestedDate: '2026-11-22', referenceCode: 'RF-99',
      expectedRefundMinor: 40000, supplierPenaltyMinor: 5000, settledRefundMinor: 0,
      settlementAccountCode: null, settlementDate: null, journalEntryId: null, notes: null, createdBy: 'Admin', createdAt: '2026-11-22',
    },
    {
      id: 2, claimNumber: 'RFN-0002', bookingId: 2, supplierId: 2, claimType: 'VOID_24H',
      status: 'SETTLED', requestedDate: '2026-11-20', referenceCode: 'VD-12',
      expectedRefundMinor: 30000, supplierPenaltyMinor: 0, settledRefundMinor: 30000,
      settlementAccountCode: '1102', settlementDate: '2026-11-24', journalEntryId: 9, notes: null, createdBy: 'Admin', createdAt: '2026-11-20',
    },
  ];
  const refundSummary = computeSupplierRefundsSummary(claims);
  assert.equal(refundSummary.pendingCount, 1);
  assert.equal(refundSummary.settledCount, 1);
  assert.equal(refundSummary.totalExpectedRefundMinor, 40000);
  assert.equal(refundSummary.totalSettledRefundMinor, 30000);
});

test('computeQuotationConversionMetrics calculates overall and per-agent conversion rate', () => {
  const users: User[] = [
    { id: 1, username: 'ahmed', fullName: 'أحمد السبيعي', role: 'AGENT', commissionPercent: 15, isActive: true, createdAt: '2026-11-01' },
    { id: 2, username: 'sara', fullName: 'سارة علي', role: 'AGENT', commissionPercent: 10, isActive: true, createdAt: '2026-11-01' },
  ];
  const quotations = [
    { status: 'CONVERTED', agentUserId: 1, grandTotalMinor: 200000 },
    { status: 'CONVERTED', agentUserId: 1, grandTotalMinor: 300000 },
    { status: 'OPEN', agentUserId: 1, grandTotalMinor: 150000 },
    { status: 'REJECTED', agentUserId: 2, grandTotalMinor: 100000 },
    { status: 'APPROVED', agentUserId: 2, grandTotalMinor: 120000 },
  ];
  const metrics = computeQuotationConversionMetrics(quotations, users);
  assert.equal(metrics.totalQuotes, 5);
  assert.equal(metrics.convertedCount, 2);
  assert.equal(metrics.conversionRatePercent, 40);
  assert.equal(metrics.pipelineValueMinor, 270000);
  assert.equal(metrics.convertedValueMinor, 500000);
  assert.equal(metrics.byAgent[0].userId, 1);
  assert.equal(metrics.byAgent[0].conversionRatePercent, 66.7);
});

test('computeSupplierPayablesSchedule classifies overdue, due soon, and upcoming supplier payables accurately', () => {
  const parties: Party[] = [
    { id: 10, partyType: 'SUPPLIER', name: 'الخطوط السعودية', phoneE164: null, whatsappOptIn: false, taxNumber: null, accountId: 20, notes: null, createdAt: '2026-11-01' },
    { id: 11, partyType: 'SUPPLIER', name: 'فندق هيلتون', phoneE164: null, whatsappOptIn: false, taxNumber: null, accountId: 20, notes: null, createdAt: '2026-11-01' },
  ];
  const bookings: Booking[] = [
    {
      id: 1, bookingNumber: 'BK-1', serviceType: 'FLIGHT', status: 'CONFIRMED', customerId: 1, supplierId: 10, supplierName: 'الخطوط السعودية',
      title: 'تذكرة الرياض دبي', destination: 'RUH → DXB', travelDate: '2026-12-05', timeLimitDate: '2026-11-25', returnDate: null,
      pnrReference: null, carrierOrHotel: null, costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 50000, costMinor: 50000,
      sellingMinor: 60000, taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 60000, profitMinor: 10000,
      paidAmountMinor: 60000, supplierPaidMinor: 10000, journalEntryId: 1, notes: null, createdAt: '2026-11-20',
    },
    {
      id: 2, bookingNumber: 'BK-2', serviceType: 'HOTEL', status: 'CONFIRMED', customerId: 1, supplierId: 11, supplierName: 'فندق هيلتون',
      title: 'فندق إسطنبول', destination: 'IST', travelDate: '2026-12-02', timeLimitDate: null, returnDate: null,
      pnrReference: null, carrierOrHotel: null, costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 30000, costMinor: 30000,
      sellingMinor: 40000, taxRatePercent: 0, taxMinor: 0, totalSellingMinor: 40000, profitMinor: 10000,
      paidAmountMinor: 40000, supplierPaidMinor: 30000, journalEntryId: 2, notes: null, createdAt: '2026-11-20', // already settled
    },
  ];
  const invoices: Invoice[] = [
    {
      id: 9, invoiceNumber: 'PUR-9', invoiceType: 'PURCHASE', paymentMethod: 'CREDIT', partyId: 11, partyName: 'فندق هيلتون',
      invoiceDate: '2026-11-20', dueDate: '2026-12-03', subtotalMinor: 25000, discountMinor: 0, taxMinor: 0, totalMinor: 25000,
      journalEntryId: 3, status: 'ISSUED', notes: 'فاتورة إقامة جروب', createdAt: '2026-11-20',
    },
  ];

  const report = computeSupplierPayablesSchedule({ bookings, invoices, parties, todayIso: '2026-11-28' });
  assert.equal(report.itemsCount, 2);
  assert.equal(report.overdueMinor, 40000);
  assert.equal(report.dueSoonMinor, 25000);
  assert.equal(report.totalPayableMinor, 65000);
  assert.equal(report.items[0].urgency, 'OVERDUE');
  assert.equal(report.items[1].urgency, 'DUE_SOON');
});

test('computeAllotmentAlerts alerts on ACTIVE allotments with remaining units approaching releaseDate', () => {
  const allotments: Allotment[] = [
    {
      id: 1, allotmentCode: 'ALT-0001', supplierId: 10, supplierName: 'فلاي بغداد', serviceType: 'FLIGHT',
      title: 'مقاعد بغداد - إسطنبول العيد', destination: 'BGW → IST', startDate: '2026-12-10', endDate: '2026-12-17',
      releaseDate: '2026-11-29', totalUnits: 30, usedUnits: 18, remainingUnits: 12, unitCostMinor: 22000,
      depositMinor: 150000, status: 'ACTIVE', notes: null, createdBy: 'Admin', createdAt: '2026-11-01',
    },
    {
      id: 2, allotmentCode: 'ALT-0002', supplierId: 10, supplierName: 'فندق', serviceType: 'HOTEL',
      title: 'غرف مكتملة', destination: 'DXB', startDate: '2026-12-10', endDate: '2026-12-15',
      releaseDate: '2026-11-28', totalUnits: 10, usedUnits: 10, remainingUnits: 0, unitCostMinor: 10000,
      depositMinor: 0, status: 'ACTIVE', notes: null, createdBy: 'Admin', createdAt: '2026-11-01',
    },
  ];
  const alerts = computeAllotmentAlerts(allotments, '2026-11-28');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'ALLOTMENT_RELEASE_DUE');
  assert.equal(alerts[0].severity, 'HIGH');
  assert.ok(alerts[0].message.includes('12 وحدة'));
});



