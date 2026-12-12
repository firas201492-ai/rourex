import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBookingJournalLines,
  buildInvoiceJournalLines,
  buildSupplierRefundSettlementLines,
  buildTreasuryTransferJournalLines,
  buildVoucherJournalLines,
  buildWhatsAppBookingPayload,
  buildWhatsAppInvoiceOverduePayload,
  buildWhatsAppInvoicePayload,
  buildZatcaQrPayload,
  calculateBookingPricing,
  calculateInvoiceTotals,
  calculateNightsCount,
  checkPartyCreditExposure,
  computeAgentCommissions,
  computeBackupHealthStatus,
  computeBalanceSheet,
  computeDailyCashClosing,
  computeIncomeStatement,
  computeMonthlyBookingStatusAnalytics,
  computeOverdueInvoiceTimeline,
  computeReminderScheduleTimestamp,
  computeServiceProfitability,
  computeTravelAndPassportAlerts,
  computeTrialBalance,
  computeVatReturnReport,
  convertForeignToBaseMinor,
  filterJournalEntriesByDateRange,
  formatServiceDetailsBadges,
  fromMinorUnits,
  getBookingReminderStatus,
  getExchangeRateDisplayConfig,
  isReminderScheduleDue,
  isValidSellingCurrency,
  isValidSupplierCurrency,
  normalizePhoneE164,
  resolveInputRateFromMultiplier,
  resolveMultiplierFromInputRate,
  summarizeBookingServiceItems,
  toMinorUnits,
  validateJournalLines,
} from './accounting';
import { buildCsvContent, sanitizeCsvCell } from './exportCsv';
import { parsePnrText } from './pnrParser';
import type { Account, Booking, Invoice, JournalEntry, OutboxMessage, Party, User } from './types';

test('toMinorUnits avoids floating point rounding errors (0.1 + 0.2)', () => {
  const a = toMinorUnits(0.1);
  const b = toMinorUnits(0.2);
  assert.equal(a + b, 30);
  assert.equal(fromMinorUnits(a + b), 0.3);
});

test('calculateBookingPricing computes tax, total selling, and commission profit accurately', () => {
  const pricing = calculateBookingPricing({
    costMinor: toMinorUnits(3200),
    sellingMinor: toMinorUnits(3800),
    taxRatePercent: 15,
  });
  assert.equal(pricing.taxMinor, 57000); // 15% of 3800 = 570.00
  assert.equal(pricing.totalSellingMinor, 437000); // 4370.00
  assert.equal(pricing.profitMinor, 60000); // 3800 - 3200 = 600.00
});

test('buildBookingJournalLines generates balanced 5-line double-entry for customer + supplier + VAT', () => {
  const lines = buildBookingJournalLines({
    bookingNumber: 'BK-0001',
    title: 'تذكرة الرياض - إسطنبول',
    costMinor: toMinorUnits(3200),
    sellingMinor: toMinorUnits(3800),
    taxMinor: toMinorUnits(570),
    totalSellingMinor: toMinorUnits(4370),
    accounts: {
      customerAccountId: 3,
      supplierAccountId: 5,
      revenueAccountId: 9,
      costAccountId: 10,
      vatOutputAccountId: 6,
    },
  });

  assert.equal(lines.length, 5);
  const { totalDebitMinor, totalCreditMinor } = validateJournalLines(lines);
  assert.equal(totalDebitMinor, toMinorUnits(4370 + 3200));
  assert.equal(totalCreditMinor, toMinorUnits(3800 + 570 + 3200));
});

test('computeServiceProfitability excludes draft and cancelled bookings', () => {
  const base: Omit<Booking, 'id' | 'bookingNumber' | 'serviceType' | 'status' | 'costMinor' | 'sellingMinor' | 'profitMinor'> = {
    customerId: 1,
    supplierId: 2,
    title: 'رحلة',
    destination: 'دبي',
    travelDate: '2026-12-01',
    returnDate: null,
    pnrReference: null,
    carrierOrHotel: null,
    costCurrency: 'SAR',
    exchangeRate: 1,
    costForeignMinor: 80000,
    taxRatePercent: 0,
    taxMinor: 0,
    totalSellingMinor: 100000,
    paidAmountMinor: 0,
    supplierPaidMinor: 0,
    journalEntryId: null,
    notes: null,
    createdAt: '2026-11-26',
  };

  const rows = computeServiceProfitability([
    { ...base, id: 1, bookingNumber: 'BK-1', serviceType: 'FLIGHT', status: 'CONFIRMED', costMinor: 80000, sellingMinor: 100000, profitMinor: 20000 },
    { ...base, id: 2, bookingNumber: 'BK-2', serviceType: 'FLIGHT', status: 'CANCELLED', costMinor: 80000, sellingMinor: 100000, profitMinor: 20000 },
    { ...base, id: 3, bookingNumber: 'BK-3', serviceType: 'HOTEL', status: 'DRAFT', costMinor: 50000, sellingMinor: 70000, profitMinor: 20000 },
  ]);

  const flight = rows.find((r) => r.serviceType === 'FLIGHT')!;
  const hotel = rows.find((r) => r.serviceType === 'HOTEL')!;
  assert.equal(flight.bookingsCount, 1);
  assert.equal(flight.totalProfitMinor, 20000);
  assert.equal(hotel.bookingsCount, 0);
});

test('calculateInvoiceTotals computes line subtotal, discount, VAT 15%, and total in minor units', () => {
  const totals = calculateInvoiceTotals([
    {
      description: 'حجز فندق',
      quantity: 2,
      unitPriceMinor: toMinorUnits(500),
      discountMinor: toMinorUnits(100),
      taxRatePercent: 15,
    },
  ]);

  assert.equal(totals.subtotalMinor, 100000);
  assert.equal(totals.discountMinor, 10000);
  assert.equal(totals.taxMinor, 13500);
  assert.equal(totals.totalMinor, 103500);
});

test('validateJournalLines rejects unbalanced entries and single-sided entries', () => {
  assert.throws(() => {
    validateJournalLines([
      { accountId: 1, debitMinor: 1000, creditMinor: 0 },
      { accountId: 2, debitMinor: 0, creditMinor: 900 },
    ]);
  });

  assert.throws(() => {
    validateJournalLines([{ accountId: 1, debitMinor: 1000, creditMinor: 0 }]);
  });
});

test('buildInvoiceJournalLines and buildVoucherJournalLines produce balanced double entries', () => {
  const lines = buildInvoiceJournalLines({
    invoiceType: 'SALE',
    paymentMethod: 'CREDIT',
    netBeforeTaxMinor: 90000,
    taxMinor: 13500,
    totalMinor: 103500,
    invoiceNumber: 'INV-1001',
    accounts: {
      cashAccountId: 1,
      bankAccountId: 2,
      partyAccountId: 3,
      salesAccountId: 4,
      purchasesAccountId: 5,
      vatOutputAccountId: 6,
      vatInputAccountId: 7,
    },
  });
  assert.equal(validateJournalLines(lines).totalDebitMinor, 103500);

  const receipt = buildVoucherJournalLines({
    voucherType: 'RECEIPT',
    paymentAccountId: 1,
    partyAccountId: 3,
    amountMinor: 50000,
    voucherNumber: 'RV-001',
  });
  assert.equal(receipt[0].debitMinor, 50000);
});

test('financial statements preserve accounting equation Assets = Liabilities + Equity + NetProfit', () => {
  const accounts: Account[] = [
    { id: 1, code: '1101', name: 'الصندوق', accountType: 'ASSET', parentId: null, isSystem: true, isActive: true },
    { id: 2, code: '2101', name: 'ضريبة مخرجات', accountType: 'LIABILITY', parentId: null, isSystem: true, isActive: true },
    { id: 3, code: '3101', name: 'رأس المال', accountType: 'EQUITY', parentId: null, isSystem: true, isActive: true },
    { id: 4, code: '4101', name: 'إيرادات طيران', accountType: 'REVENUE', parentId: null, isSystem: true, isActive: true },
    { id: 5, code: '5101', name: 'تكلفة طيران', accountType: 'EXPENSE', parentId: null, isSystem: true, isActive: true },
  ];

  const entries: JournalEntry[] = [
    {
      id: 1,
      entryNumber: 'JE-1',
      entryDate: '2026-11-01',
      description: 'رأس المال',
      referenceType: null,
      referenceId: null,
      status: 'POSTED',
      reversedByEntryId: null,
      createdAt: '2026-11-01T08:00:00Z',
      lines: [
        { id: 1, entryId: 1, accountId: 1, debitMinor: 1000000, creditMinor: 0 },
        { id: 2, entryId: 1, accountId: 3, debitMinor: 0, creditMinor: 1000000 },
      ],
    },
    {
      id: 2,
      entryNumber: 'JE-2',
      entryDate: '2026-11-02',
      description: 'تذكرة طيران',
      referenceType: 'BOOKING',
      referenceId: 1,
      status: 'POSTED',
      reversedByEntryId: null,
      createdAt: '2026-11-02T09:00:00Z',
      lines: [
        { id: 3, entryId: 2, accountId: 1, debitMinor: 115000, creditMinor: 0 },
        { id: 4, entryId: 2, accountId: 4, debitMinor: 0, creditMinor: 100000 },
        { id: 5, entryId: 2, accountId: 2, debitMinor: 0, creditMinor: 15000 },
      ],
    },
    {
      id: 3,
      entryNumber: 'JE-3',
      entryDate: '2026-11-03',
      description: 'تكلفة تذكرة',
      referenceType: 'BOOKING',
      referenceId: 1,
      status: 'POSTED',
      reversedByEntryId: null,
      createdAt: '2026-11-03T10:00:00Z',
      lines: [
        { id: 6, entryId: 3, accountId: 5, debitMinor: 80000, creditMinor: 0 },
        { id: 7, entryId: 3, accountId: 1, debitMinor: 0, creditMinor: 80000 },
      ],
    },
  ];

  const tb = computeTrialBalance(accounts, entries);
  const is = computeIncomeStatement(tb);
  assert.equal(is.netProfitMinor, 20000);
  const bs = computeBalanceSheet(tb);
  assert.equal(bs.totalAssetsMinor, bs.totalLiabilitiesAndEquityMinor);
});

test('normalizePhoneE164 and WhatsApp payloads format correctly', () => {
  assert.equal(normalizePhoneE164('00966 50 123-4567'), '+966501234567');
  assert.throws(() => normalizePhoneE164('0501234567'));

  const invPayload = buildWhatsAppInvoicePayload({
    companyName: 'هوانا للسياحة والسفر',
    partyName: 'عميل',
    invoiceNumber: 'INV-1',
    totalMinor: 115000,
    currencyCode: 'SAR',
    invoiceDate: '2026-11-26',
  });
  assert.equal(invPayload.document_number, 'INV-1');

  const bkPayload = buildWhatsAppBookingPayload({
    companyName: 'هوانا للسياحة والسفر',
    customerName: 'أحمد العتيبي',
    bookingNumber: 'BK-0001',
    destination: 'الرياض - إسطنبول',
    travelDate: '2026-12-05',
    pnrReference: 'XY7Z9K',
    totalSellingMinor: 437000,
    currencyCode: 'SAR',
  });
  assert.equal(bkPayload.pnr_reference, 'XY7Z9K');
  assert.equal(bkPayload.booking_number, 'BK-0001');
});

test('parsePnrText extracts PNR, flight segments, carrier, dates, and SSR DOCS passport info', () => {
  const sample = `
    RLOC: XY8K9M
    1.ALOTAIBI/KHALID MR  2.ALOTAIBI/SARA MRS
    SV 119 Y 20DEC RUHDXB HK2 0900 1150
    SV 120 Y 27DEC DXBRUH HK2 1400 1515
    SSR DOCS SV HK1 P/SAU/P9842103/SAU/12MAY90/M/14MAY29/ALOTAIBI/KHALID
  `;
  const parsed = parsePnrText(sample, 2026);
  assert.equal(parsed.pnrReference, 'XY8K9M');
  assert.equal(parsed.carrierOrHotel, 'الخطوط السعودية');
  assert.equal(parsed.destination, 'RUH → DXB → RUH');
  assert.equal(parsed.travelDate, '2026-12-20');
  assert.equal(parsed.returnDate, '2026-12-27');
  assert.equal(parsed.passengers.length, 2);
  assert.equal(parsed.passengers[0].fullName, 'KHALID ALOTAIBI');
  assert.equal(parsed.passengers[0].passportNumber, 'P9842103');
  assert.equal(parsed.passengers[0].passportExpiry, '2029-05-14');
});

test('convertForeignToBaseMinor converts USD supplier cost accurately to integer SAR minor units', () => {
  const usdCost = toMinorUnits(1000); // $1,000.00 = 100000 cents
  const sarCost = convertForeignToBaseMinor(usdCost, 3.75);
  assert.equal(sarCost, 375000); // 3,750.00 SAR
});

test('buildZatcaQrPayload encodes TLV tags 1-5 in valid Base64', () => {
  const b64 = buildZatcaQrPayload({
    sellerName: 'هوانا للسياحة والسفر',
    taxNumber: '310458921400003',
    timestampIso: '2026-11-26T10:00:00Z',
    totalMinor: 115000,
    taxMinor: 15000,
  });
  const bytes = Buffer.from(b64, 'base64');
  assert.equal(bytes[0], 1); // Tag 1 Seller Name
  assert.ok(bytes.includes(Buffer.from('310458921400003', 'utf8')));
  assert.ok(bytes.includes(Buffer.from('1150.00', 'utf8')));
  assert.ok(bytes.includes(Buffer.from('150.00', 'utf8')));
});

test('computeTravelAndPassportAlerts detects passport < 6 months validity, upcoming travel, and unpaid balances', () => {
  const bookings: Booking[] = [
    {
      id: 1,
      bookingNumber: 'BK-10',
      serviceType: 'FLIGHT',
      status: 'CONFIRMED',
      customerId: 1,
      customerName: 'خالد العتيبي',
      supplierId: 2,
      title: 'الرياض - لندن',
      destination: 'RUH → LHR',
      travelDate: '2026-11-29',
      returnDate: null,
      pnrReference: 'ABC123',
      carrierOrHotel: 'الخطوط السعودية',
      costCurrency: 'SAR',
      exchangeRate: 1,
      costForeignMinor: 200000,
      costMinor: 200000,
      sellingMinor: 250000,
      taxRatePercent: 15,
      taxMinor: 37500,
      totalSellingMinor: 287500,
      profitMinor: 50000,
      paidAmountMinor: 100000,
      supplierPaidMinor: 0,
      journalEntryId: 1,
      notes: null,
      createdAt: '2026-11-20',
      passengers: [
        {
          id: 1,
          bookingId: 1,
          fullName: 'خالد العتيبي',
          passportNumber: 'P111',
          nationality: 'سعودي',
          passportExpiry: '2027-02-01', // < 180 days from 2026-11-29
        },
      ],
    },
  ];
  const alerts = computeTravelAndPassportAlerts(bookings, '2026-11-26');
  assert.ok(alerts.some((a) => a.kind === 'PASSPORT_EXPIRING'));
  assert.ok(alerts.some((a) => a.kind === 'UPCOMING_TRAVEL'));
  assert.ok(alerts.some((a) => a.kind === 'UNPAID_BALANCE'));
});

test('computeAgentCommissions aggregates confirmed bookings per agent', () => {
  const users: User[] = [
    { id: 10, username: 'ahmed', fullName: 'أحمد السبيعي', role: 'AGENT', commissionPercent: 15, isActive: true, createdAt: '2026-11-01' },
  ];
  const bookings: Booking[] = [
    {
      id: 1,
      bookingNumber: 'BK-1',
      serviceType: 'PACKAGE',
      status: 'CONFIRMED',
      customerId: 1,
      supplierId: 2,
      agentUserId: 10,
      agentCommissionMinor: 15000,
      title: 'باقة',
      destination: 'دبي',
      travelDate: '2026-12-01',
      returnDate: null,
      pnrReference: null,
      carrierOrHotel: null,
      costCurrency: 'SAR',
      exchangeRate: 1,
      costForeignMinor: 300000,
      costMinor: 300000,
      sellingMinor: 400000,
      taxRatePercent: 15,
      taxMinor: 60000,
      totalSellingMinor: 460000,
      profitMinor: 100000,
      paidAmountMinor: 0,
      supplierPaidMinor: 0,
      journalEntryId: 1,
      notes: null,
      createdAt: '2026-11-26',
    },
  ];
  const rows = computeAgentCommissions(bookings, users);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bookingsCount, 1);
  assert.equal(rows[0].totalCommissionMinor, 15000);
});

test('computeReminderScheduleTimestamp schedules exactly 24 hours before travel date and detects due times', () => {
  const scheduled = computeReminderScheduleTimestamp('2026-11-28', 24);
  assert.equal(scheduled, '2026-11-27 09:00:00');
  assert.equal(computeReminderScheduleTimestamp('invalid-date', 24), null);

  assert.equal(isReminderScheduleDue(scheduled, new Date('2026-11-27T08:59:59Z')), false);
  assert.equal(isReminderScheduleDue(scheduled, new Date('2026-11-27T09:00:00Z')), true);
  assert.equal(isReminderScheduleDue(null, new Date('2026-11-26T12:00:00Z')), true);
});

test('getBookingReminderStatus resolves SENT, DUE, SCHEDULED, FAILED, SKIPPED, and UNSCHEDULED cleanly', () => {
  const now = new Date('2026-11-27T10:00:00Z');
  assert.equal(
    getBookingReminderStatus(
      { status: 'CONFIRMED', lastWhatsappReminderAt: '2026-11-27 09:05:00', reminderOutboxStatus: 'SENT', reminderScheduledAt: '2026-11-27 09:00:00' },
      now
    ),
    'SENT'
  );
  assert.equal(
    getBookingReminderStatus(
      { status: 'CONFIRMED', lastWhatsappReminderAt: null, reminderOutboxStatus: 'PENDING', reminderScheduledAt: '2026-11-27 09:00:00' },
      now
    ),
    'DUE'
  );
  assert.equal(
    getBookingReminderStatus(
      { status: 'CONFIRMED', lastWhatsappReminderAt: null, reminderOutboxStatus: 'PENDING', reminderScheduledAt: '2026-11-29 09:00:00' },
      now
    ),
    'SCHEDULED'
  );
  assert.equal(
    getBookingReminderStatus(
      { status: 'CONFIRMED', lastWhatsappReminderAt: null, reminderOutboxStatus: 'FAILED', reminderScheduledAt: '2026-11-27 09:00:00' },
      now
    ),
    'FAILED'
  );
  assert.equal(
    getBookingReminderStatus(
      { status: 'CONFIRMED', lastWhatsappReminderAt: null, reminderOutboxStatus: null, reminderScheduledAt: null },
      now
    ),
    'UNSCHEDULED'
  );
  assert.equal(
    getBookingReminderStatus(
      { status: 'DRAFT', lastWhatsappReminderAt: null, reminderOutboxStatus: null, reminderScheduledAt: null },
      now
    ),
    'NOT_APPLICABLE'
  );
});

test('computeMonthlyBookingStatusAnalytics aggregates completed vs cancelled bookings for target month', () => {
  const base: Omit<Booking, 'id' | 'bookingNumber' | 'status' | 'createdAt' | 'travelDate'> = {
    serviceType: 'PACKAGE',
    customerId: 1,
    supplierId: 2,
    title: 'رحلة',
    destination: 'دبي',
    returnDate: null,
    pnrReference: null,
    carrierOrHotel: null,
    costCurrency: 'SAR',
    exchangeRate: 1,
    costForeignMinor: 100000,
    costMinor: 100000,
    sellingMinor: 120000,
    taxRatePercent: 15,
    taxMinor: 18000,
    totalSellingMinor: 138000,
    profitMinor: 20000,
    paidAmountMinor: 0,
    supplierPaidMinor: 0,
    journalEntryId: 1,
    notes: null,
  };

  const analytics = computeMonthlyBookingStatusAnalytics(
    [
      { ...base, id: 1, bookingNumber: 'BK-1', status: 'COMPLETED', createdAt: '2026-11-05 10:00:00', travelDate: '2026-11-08' },
      { ...base, id: 2, bookingNumber: 'BK-2', status: 'COMPLETED', createdAt: '2026-11-12 10:00:00', travelDate: '2026-11-14' },
      { ...base, id: 3, bookingNumber: 'BK-3', status: 'CANCELLED', createdAt: '2026-11-12 12:00:00', travelDate: '2026-11-18' },
      { ...base, id: 4, bookingNumber: 'BK-4', status: 'COMPLETED', createdAt: '2026-10-20 12:00:00', travelDate: '2026-10-25' }, // previous month excluded
      { ...base, id: 5, bookingNumber: 'BK-5', status: 'CONFIRMED', createdAt: '2026-11-20 09:00:00', travelDate: '2026-11-28' },
    ],
    new Date('2026-11-27T12:00:00Z')
  );

  assert.equal(analytics.monthKey, '2026-11');
  assert.equal(analytics.completedCount, 2);
  assert.equal(analytics.cancelledCount, 1);
  assert.equal(analytics.activeConfirmedCount, 1);
  assert.equal(analytics.completionRatePercent, 66.7);
  assert.equal(analytics.dailySeries.length, 30);
  assert.equal(analytics.dailySeries[4].completedCount, 1);
  assert.equal(analytics.dailySeries[11].completedCount, 1);
  assert.equal(analytics.dailySeries[11].cancelledCount, 1);
});

test('summarizeBookingServiceItems aggregates multiple services (Flight + Hotel + Transfer) and converts FX', () => {
  assert.equal(calculateNightsCount('2026-12-01', '2026-12-05'), 4);
  assert.equal(calculateNightsCount('2026-12-05', '2026-12-01'), 0);

  // Base USD ledger, selling to customer in IQD (1 USD = 1310 IQD), supplier costs in USD / EUR / SAR
  const sellingMultiplier = resolveMultiplierFromInputRate(1310, 'IQD', 'USD');
  const sarMultiplier = resolveMultiplierFromInputRate(3.75, 'SAR', 'USD');

  const summary = summarizeBookingServiceItems(
    [
      {
        serviceType: 'FLIGHT',
        supplierId: 10,
        title: 'ذهاب وعودة بغداد - دبي',
        destination: 'BGW → DXB → BGW',
        startDate: '2026-12-10',
        endDate: '2026-12-14',
        referenceCode: 'PNR111',
        providerName: 'العراقية',
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: 30000, // 300.00 USD
        costMinor: 30000,
        sellingForeignMinor: 52400000, // 524,000.00 IQD => 400.00 USD
        sellingMinor: 0,
        details: { tripKind: 'ROUND_TRIP', cabinClass: 'ECONOMY', baggageAllowance: '20 كجم' },
      },
      {
        serviceType: 'HOTEL',
        supplierId: 11,
        title: 'إقامة فندق العنوان دبي',
        destination: 'دبي',
        startDate: '2026-12-10',
        endDate: '2026-12-14',
        referenceCode: 'HTL-99',
        providerName: 'فندق العنوان',
        costCurrency: 'EUR',
        exchangeRate: 1.08,
        costForeignMinor: 100000, // 1,000.00 EUR => 1,080.00 USD (108000 minor)
        costMinor: 0,
        sellingForeignMinor: 157200000, // 1,572,000.00 IQD => 1,200.00 USD
        sellingMinor: 0,
        details: { roomType: 'DOUBLE', roomsCount: 1, mealPlan: 'BED_BREAKFAST' },
      },
      {
        serviceType: 'TRANSFER',
        supplierId: 12,
        title: 'استقبال مطار دبي',
        destination: 'مطار دبي → الفندق',
        startDate: '2026-12-10',
        referenceCode: null,
        providerName: 'نخبة النقل',
        costCurrency: 'SAR',
        exchangeRate: sarMultiplier,
        costForeignMinor: 37500, // 375.00 SAR => 100.00 USD (10000 minor)
        costMinor: 0,
        sellingForeignMinor: 19650000, // 196,500.00 IQD => 150.00 USD
        sellingMinor: 0,
        details: { pickupLocation: 'مطار دبي T3', dropoffLocation: 'فندق العنوان', vehicleType: 'SEDAN', pickupTime: '14:30' },
      },
    ],
    undefined,
    {
      baseCurrency: 'USD',
      sellingCurrency: 'IQD',
      sellingExchangeRate: sellingMultiplier,
    }
  );

  assert.equal(summary.primaryServiceType, 'PACKAGE');
  assert.equal(summary.costMinor, 30000 + 108000 + 10000);
  assert.equal(summary.sellingMinor, 40000 + 120000 + 15000);
  assert.equal(summary.sellingForeignMinor, 52400000 + 157200000 + 19650000);
  assert.equal(summary.sellingCurrency, 'IQD');
  assert.equal(summary.travelDate, '2026-12-10');
  assert.equal(summary.returnDate, '2026-12-14');
  assert.equal((summary.items[1].details as { nightsCount?: number }).nightsCount, 4);

  const hotelBadges = formatServiceDetailsBadges('HOTEL', summary.items[1].details);
  assert.ok(hotelBadges.some((b) => b.label === 'عدد الليالي' && b.value === '4 ليلة'));
  assert.ok(hotelBadges.some((b) => b.label === 'الوجبات' && b.value === 'شامل الإفطار'));
});

test('currency allowlists and direct/inverse exchange rates enforce USD/IQD selling and IQD/USD/EUR/SAR supplier rules', () => {
  assert.equal(isValidSellingCurrency('USD'), true);
  assert.equal(isValidSellingCurrency('IQD'), true);
  assert.equal(isValidSellingCurrency('SAR'), false);
  assert.equal(isValidSellingCurrency('EUR'), false);

  assert.equal(isValidSupplierCurrency('IQD'), true);
  assert.equal(isValidSupplierCurrency('USD'), true);
  assert.equal(isValidSupplierCurrency('EUR'), true);
  assert.equal(isValidSupplierCurrency('SAR'), true);
  assert.equal(isValidSupplierCurrency('AED'), false);

  const iqdInUsdConfig = getExchangeRateDisplayConfig('IQD', 'USD');
  assert.equal(iqdInUsdConfig.mode, 'INVERSE');
  const iqdMult = resolveMultiplierFromInputRate(1310, 'IQD', 'USD');
  assert.equal(convertForeignToBaseMinor(toMinorUnits(1310000), iqdMult), toMinorUnits(1000));
  assert.equal(Math.round(resolveInputRateFromMultiplier(iqdMult, 'IQD', 'USD')), 1310);

  const usdInIqdConfig = getExchangeRateDisplayConfig('USD', 'IQD');
  assert.equal(usdInIqdConfig.mode, 'DIRECT');
  const usdMult = resolveMultiplierFromInputRate(1310, 'USD', 'IQD');
  assert.equal(convertForeignToBaseMinor(toMinorUnits(100), usdMult), toMinorUnits(131000));

  assert.throws(() =>
    summarizeBookingServiceItems(
      [
        {
          serviceType: 'FLIGHT',
          supplierId: 10,
          title: 'تجربة عملة بيع مرفوضة',
          destination: 'BGW',
          startDate: '2026-12-10',
          costCurrency: 'EUR',
          exchangeRate: 1.08,
          costForeignMinor: 10000,
          costMinor: 10800,
          sellingMinor: 15000,
          details: {},
        },
      ],
      undefined,
      { baseCurrency: 'USD', sellingCurrency: 'EUR' as unknown as 'USD', sellingExchangeRate: 1.08 }
    )
  );

  assert.throws(() =>
    summarizeBookingServiceItems(
      [
        {
          serviceType: 'FLIGHT',
          supplierId: 10,
          title: 'تجربة عملة مورد مرفوضة',
          destination: 'BGW',
          startDate: '2026-12-10',
          costCurrency: 'AED' as unknown as 'USD',
          exchangeRate: 0.27,
          costForeignMinor: 10000,
          costMinor: 2700,
          sellingMinor: 5000,
          details: {},
        },
      ],
      undefined,
      { baseCurrency: 'USD', sellingCurrency: 'USD', sellingExchangeRate: 1 }
    )
  );
});

test('buildVoucherJournalLines posts realized FX gain (4201) and FX loss (5203) balanced', () => {
  // Receipt: received 1050.00 USD cash for 1000.00 USD customer receivable => +50.00 USD FX Gain
  const gainLines = buildVoucherJournalLines({
    voucherType: 'RECEIPT',
    paymentAccountId: 1,
    partyAccountId: 3,
    amountMinor: 105000,
    partySettlementMinor: 100000,
    fxDiffMinor: 5000,
    fxGainAccountId: 42,
    voucherNumber: 'RV-FX-1',
  });
  assert.equal(gainLines.length, 3);
  assert.equal(validateJournalLines(gainLines).totalDebitMinor, 105000);
  assert.ok(gainLines.some((l) => l.accountId === 42 && l.creditMinor === 5000));

  // Supplier payment: settled 1000.00 USD AP by paying 1035.00 USD cash => -35.00 USD FX Loss
  const lossLines = buildVoucherJournalLines({
    voucherType: 'PAYMENT',
    paymentAccountId: 2,
    partyAccountId: 5,
    amountMinor: 103500,
    partySettlementMinor: 100000,
    fxDiffMinor: -3500,
    fxLossAccountId: 52,
    voucherNumber: 'PV-FX-1',
  });
  assert.equal(lossLines.length, 3);
  assert.equal(validateJournalLines(lossLines).totalDebitMinor, 103500);
  assert.ok(lossLines.some((l) => l.accountId === 52 && l.debitMinor === 3500));
});

test('computeTravelAndPassportAlerts emits TIME_LIMIT_DUE within 2 days or overdue', () => {
  const bookings: Booking[] = [
    {
      id: 99,
      bookingNumber: 'BK-99',
      serviceType: 'FLIGHT',
      status: 'DRAFT',
      customerId: 1,
      customerName: 'عميل',
      supplierId: 2,
      title: 'حجز طيران',
      destination: 'BGW → IST',
      travelDate: '2026-12-20',
      timeLimitDate: '2026-11-28',
      returnDate: null,
      pnrReference: 'PNR-99',
      carrierOrHotel: 'التركية',
      costCurrency: 'USD',
      exchangeRate: 1,
      costForeignMinor: 40000,
      costMinor: 40000,
      sellingMinor: 50000,
      taxRatePercent: 0,
      taxMinor: 0,
      totalSellingMinor: 50000,
      profitMinor: 10000,
      paidAmountMinor: 0,
      supplierPaidMinor: 0,
      journalEntryId: null,
      notes: null,
      createdAt: '2026-11-26',
      passengers: [],
    },
  ];
  const alerts = computeTravelAndPassportAlerts(bookings, '2026-11-26');
  const tl = alerts.find((a) => a.kind === 'TIME_LIMIT_DUE');
  assert.ok(tl);
  assert.equal(tl!.severity, 'HIGH');
  assert.equal(tl!.dueDate, '2026-11-28');
});

test('computeDailyCashClosing computes opening, inflows, outflows, and closing per 110* cash/bank account', () => {
  const accounts: Account[] = [
    { id: 1, code: '1101', name: 'صندوق الدولار', accountType: 'ASSET', parentId: null, isSystem: true, isActive: true },
    { id: 2, code: '1103', name: 'صندوق الدينار', accountType: 'ASSET', parentId: null, isSystem: true, isActive: true },
    { id: 3, code: '1201', name: 'ذمم العملاء', accountType: 'ASSET', parentId: null, isSystem: true, isActive: true },
  ];
  const entries: JournalEntry[] = [
    {
      id: 1,
      entryNumber: 'JE-1',
      entryDate: '2026-11-25',
      description: 'رصيد سابق',
      referenceType: null,
      referenceId: null,
      status: 'POSTED',
      reversedByEntryId: null,
      createdAt: '2026-11-25',
      lines: [
        { id: 1, entryId: 1, accountId: 1, debitMinor: 50000, creditMinor: 0 },
        { id: 2, entryId: 1, accountId: 3, debitMinor: 0, creditMinor: 50000 },
      ],
    },
    {
      id: 2,
      entryNumber: 'JE-2',
      entryDate: '2026-11-27',
      description: 'تحصيل اليوم',
      referenceType: null,
      referenceId: null,
      status: 'POSTED',
      reversedByEntryId: null,
      createdAt: '2026-11-27',
      lines: [
        { id: 3, entryId: 2, accountId: 1, debitMinor: 20000, creditMinor: 0 },
        { id: 4, entryId: 2, accountId: 3, debitMinor: 0, creditMinor: 20000 },
      ],
    },
    {
      id: 3,
      entryNumber: 'JE-3',
      entryDate: '2026-11-27',
      description: 'صرف اليوم',
      referenceType: null,
      referenceId: null,
      status: 'POSTED',
      reversedByEntryId: null,
      createdAt: '2026-11-27',
      lines: [
        { id: 5, entryId: 3, accountId: 3, debitMinor: 5000, creditMinor: 0 },
        { id: 6, entryId: 3, accountId: 1, debitMinor: 0, creditMinor: 5000 },
      ],
    },
  ];
  const closing = computeDailyCashClosing(accounts, entries, '2026-11-27');
  assert.equal(closing.accounts.length, 2); // 1101 and 1103 only, excludes 1201
  const usdCash = closing.accounts.find((a) => a.code === '1101')!;
  assert.equal(usdCash.openingBalanceMinor, 50000);
  assert.equal(usdCash.inflowsMinor, 20000);
  assert.equal(usdCash.outflowsMinor, 5000);
  assert.equal(usdCash.closingBalanceMinor, 65000);
});

test('buildCsvContent emits UTF-8 BOM and neutralizes formula injection payloads', () => {
  assert.equal(sanitizeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(sanitizeCsvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(sanitizeCsvCell('-125.50'), '-125.50');
  const csv = buildCsvContent(['العميل', 'المبلغ'], [['=1+1', '-450.00'], ['=SUM(1,2)', '100']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=1+1,-450.00"));
  assert.ok(csv.includes('"\'=SUM(1,2)",100'));
});

test('computeOverdueInvoiceTimeline orders past-due CREDIT SALE invoices chronologically and excludes paid/cancelled/cash', () => {
  const parties: Party[] = [
    {
      id: 1,
      partyType: 'CUSTOMER',
      name: 'خالد العتيبي',
      phoneE164: '+966501112233',
      whatsappOptIn: true,
      taxNumber: null,
      accountId: 3,
      notes: null,
      createdAt: '2026-11-01',
      balanceMinor: 250000,
    },
    {
      id: 2,
      partyType: 'CUSTOMER',
      name: 'سارة الغامدي',
      phoneE164: '+966547711223',
      whatsappOptIn: false,
      taxNumber: null,
      accountId: 3,
      notes: null,
      createdAt: '2026-11-01',
      balanceMinor: 100000,
    },
    {
      id: 3,
      partyType: 'CUSTOMER',
      name: 'شركة مسددة بالكامل',
      phoneE164: '+966559988776',
      whatsappOptIn: true,
      taxNumber: null,
      accountId: 3,
      notes: null,
      createdAt: '2026-11-01',
      balanceMinor: 0,
    },
  ];

  const baseInv: Omit<Invoice, 'id' | 'invoiceNumber' | 'invoiceType' | 'paymentMethod' | 'partyId' | 'invoiceDate' | 'dueDate' | 'status'> = {
    bookingId: null,
    currencyCode: 'USD',
    exchangeRate: 1,
    foreignTotalMinor: 115000,
    subtotalMinor: 100000,
    discountMinor: 0,
    taxMinor: 15000,
    totalMinor: 115000,
    journalEntryId: 10,
    notes: null,
    createdAt: '2026-11-01',
  };

  const invoices: Invoice[] = [
    // Overdue 4 days (STANDARD)
    { ...baseInv, id: 1, invoiceNumber: 'INV-001', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 2, invoiceDate: '2026-11-18', dueDate: '2026-11-24', status: 'ISSUED' },
    // Overdue 16 days (URGENT) - should come first chronologically
    { ...baseInv, id: 2, invoiceNumber: 'INV-002', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 1, invoiceDate: '2026-11-02', dueDate: '2026-11-12', status: 'ISSUED' },
    // Excluded: CASH invoice
    { ...baseInv, id: 3, invoiceNumber: 'INV-003', invoiceType: 'SALE', paymentMethod: 'CASH', partyId: 1, invoiceDate: '2026-11-01', dueDate: '2026-11-10', status: 'ISSUED' },
    // Excluded: CANCELLED invoice
    { ...baseInv, id: 4, invoiceNumber: 'INV-004', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 1, invoiceDate: '2026-11-01', dueDate: '2026-11-10', status: 'CANCELLED' },
    // Excluded: PURCHASE invoice
    { ...baseInv, id: 5, invoiceNumber: 'PUR-005', invoiceType: 'PURCHASE', paymentMethod: 'CREDIT', partyId: 1, invoiceDate: '2026-11-01', dueDate: '2026-11-10', status: 'ISSUED' },
    // Excluded: Not overdue yet (due today)
    { ...baseInv, id: 6, invoiceNumber: 'INV-006', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 1, invoiceDate: '2026-11-20', dueDate: '2026-11-28', status: 'ISSUED' },
    // Excluded: Party net balance <= 0
    { ...baseInv, id: 7, invoiceNumber: 'INV-007', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 3, invoiceDate: '2026-11-01', dueDate: '2026-11-10', status: 'ISSUED' },
  ];

  const outbox: OutboxMessage[] = [
    {
      id: 50,
      channel: 'WHATSAPP',
      recipientPhone: '+966501112233',
      templateName: 'invoice_overdue_v1',
      payloadJson: '{}',
      referenceType: 'INVOICE',
      referenceId: 2,
      status: 'PENDING',
      retryCount: 0,
      lastError: null,
      providerMessageId: null,
      scheduledAt: null,
      createdAt: '2026-11-28 08:00:00',
      sentAt: null,
    },
  ];

  const timeline = computeOverdueInvoiceTimeline({
    invoices,
    parties,
    outboxMessages: outbox,
    defaultCurrencyCode: 'USD',
    todayIso: '2026-11-28',
  });

  assert.equal(timeline.length, 2);
  // Chronological oldest due date first
  assert.equal(timeline[0].invoiceNumber, 'INV-002');
  assert.equal(timeline[0].daysOverdue, 16);
  assert.equal(timeline[0].urgency, 'URGENT');
  assert.equal(timeline[0].canQueueWhatsApp, true);
  assert.equal(timeline[0].alreadyQueued, true);

  assert.equal(timeline[1].invoiceNumber, 'INV-001');
  assert.equal(timeline[1].daysOverdue, 4);
  assert.equal(timeline[1].urgency, 'STANDARD');
  assert.equal(timeline[1].canQueueWhatsApp, false); // opt-in is false
  assert.equal(timeline[1].alreadyQueued, false);

  const payload = buildWhatsAppInvoiceOverduePayload({
    companyName: 'هوانا للسياحة والسفر',
    partyName: 'خالد العتيبي',
    invoiceNumber: 'INV-002',
    dueDate: '2026-11-12',
    daysOverdue: 16,
    totalMinor: 115000,
    currencyCode: 'USD',
  });
  assert.equal(payload.invoice_number, 'INV-002');
  assert.equal(payload.days_overdue, '16');
  assert.equal(payload.total_amount, '1,150.00 USD');
});

test('filterJournalEntriesByDateRange filters entries inclusively by ISO date', () => {
  const entries: JournalEntry[] = [
    {
      id: 1, entryNumber: 'JE-1', entryDate: '2026-10-31', description: 'Oct', referenceType: null, referenceId: null,
      status: 'POSTED', reversedByEntryId: null, createdAt: '2026-10-31', lines: [],
    },
    {
      id: 2, entryNumber: 'JE-2', entryDate: '2026-11-15', description: 'Nov', referenceType: null, referenceId: null,
      status: 'POSTED', reversedByEntryId: null, createdAt: '2026-11-15', lines: [],
    },
    {
      id: 3, entryNumber: 'JE-3', entryDate: '2026-12-01', description: 'Dec', referenceType: null, referenceId: null,
      status: 'POSTED', reversedByEntryId: null, createdAt: '2026-12-01', lines: [],
    },
  ];
  const filtered = filterJournalEntriesByDateRange(entries, { fromDate: '2026-11-01', toDate: '2026-11-30' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].entryNumber, 'JE-2');
});

test('buildTreasuryTransferJournalLines creates balanced cash/bank transfer lines', () => {
  const lines = buildTreasuryTransferJournalLines({
    fromAccountId: 1,
    toAccountId: 2,
    amountMinor: 500000,
    transferNumber: 'TRF-0001',
    notes: 'تغذية الحساب البنكي',
  });
  validateJournalLines(lines);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].accountId, 2);
  assert.equal(lines[0].debitMinor, 500000);
  assert.equal(lines[1].accountId, 1);
  assert.equal(lines[1].creditMinor, 500000);
});

test('buildSupplierRefundSettlementLines splits settled cash and supplier penalty into balanced GL lines', () => {
  const lines = buildSupplierRefundSettlementLines({
    settlementAccountId: 2,
    costAccountId: 16,
    penaltyExpenseAccountId: 25,
    settledRefundMinor: 85000,
    penaltyMinor: 15000,
    claimNumber: 'RFN-0001',
    bookingNumber: 'BK-0001',
  });
  validateJournalLines(lines);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].debitMinor, 85000);
  assert.equal(lines[1].accountId, 25);
  assert.equal(lines[1].debitMinor, 15000);
  assert.equal(lines[2].accountId, 16);
  assert.equal(lines[2].creditMinor, 100000);
});

test('checkPartyCreditExposure detects exceeded corporate credit limits', () => {
  const ok = checkPartyCreditExposure({
    party: { creditLimitMinor: 100000, balanceMinor: 40000 },
    additionalDebtMinor: 50000,
  });
  assert.equal(ok.exceeded, false);
  assert.equal(ok.projectedBalanceMinor, 90000);

  const exceeded = checkPartyCreditExposure({
    party: { creditLimitMinor: 100000, balanceMinor: 60000 },
    additionalDebtMinor: 55000,
  });
  assert.equal(exceeded.exceeded, true);
  assert.equal(exceeded.excessMinor, 15000);
});

test('computeVatReturnReport computes output, margin, input, and net VAT accurately', () => {
  const accounts: Account[] = [
    { id: 1, code: '2201', name: 'ضريبة المخرجات', accountType: 'LIABILITY', parentId: null, isSystem: true, isActive: true },
    { id: 2, code: '2202', name: 'ضريبة المدخلات', accountType: 'ASSET', parentId: null, isSystem: true, isActive: true },
  ];
  const invoices: Invoice[] = [
    {
      id: 1, invoiceNumber: 'INV-1', invoiceType: 'SALE', paymentMethod: 'CREDIT', partyId: 10,
      invoiceDate: '2026-11-10', subtotalMinor: 100000, discountMinor: 0, taxMinor: 15000, totalMinor: 115000,
      journalEntryId: 1, status: 'ISSUED', notes: null, createdAt: '2026-11-10',
    },
    {
      id: 2, invoiceNumber: 'PUR-1', invoiceType: 'PURCHASE', paymentMethod: 'CREDIT', partyId: 20,
      invoiceDate: '2026-11-12', subtotalMinor: 40000, discountMinor: 0, taxMinor: 6000, totalMinor: 46000,
      journalEntryId: 2, status: 'ISSUED', notes: null, createdAt: '2026-11-12',
    },
  ];
  const bookings: Booking[] = [
    {
      id: 5, bookingNumber: 'BK-5', serviceType: 'PACKAGE', status: 'CONFIRMED', customerId: 10, supplierId: 20,
      title: 'Margin package', destination: 'Dubai', travelDate: '2026-12-01', returnDate: null,
      pnrReference: null, carrierOrHotel: null, costCurrency: 'USD', exchangeRate: 1, costForeignMinor: 80000,
      costMinor: 80000, sellingMinor: 100000, taxRatePercent: 15, taxMode: 'PROFIT_MARGIN', taxMinor: 3000,
      totalSellingMinor: 103000, profitMinor: 20000, paidAmountMinor: 0, supplierPaidMinor: 0,
      journalEntryId: 3, notes: null, createdAt: '2026-11-15',
    },
  ];
  const entries: JournalEntry[] = [
    {
      id: 1, entryNumber: 'JE-1', entryDate: '2026-11-10', description: 'Sale', referenceType: 'INVOICE', referenceId: 1,
      status: 'POSTED', reversedByEntryId: null, createdAt: '2026-11-10',
      lines: [{ id: 1, entryId: 1, accountId: 1, debitMinor: 0, creditMinor: 15000 }],
    },
    {
      id: 2, entryNumber: 'JE-2', entryDate: '2026-11-12', description: 'Purchase', referenceType: 'INVOICE', referenceId: 2,
      status: 'POSTED', reversedByEntryId: null, createdAt: '2026-11-12',
      lines: [{ id: 2, entryId: 2, accountId: 2, debitMinor: 6000, creditMinor: 0 }],
    },
    {
      id: 3, entryNumber: 'JE-3', entryDate: '2026-11-15', description: 'Booking margin VAT', referenceType: 'BOOKING', referenceId: 5,
      status: 'POSTED', reversedByEntryId: null, createdAt: '2026-11-15',
      lines: [{ id: 3, entryId: 3, accountId: 1, debitMinor: 0, creditMinor: 3000 }],
    },
  ];

  const report = computeVatReturnReport({
    invoices,
    bookings,
    entries,
    accounts,
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(report.standardSalesTaxableMinor, 100000);
  assert.equal(report.standardSalesVatMinor, 15000);
  assert.equal(report.marginSalesBaseMinor, 20000);
  assert.equal(report.marginSalesVatMinor, 3000);
  assert.equal(report.purchasesInputVatMinor, 6000);
  assert.equal(report.ledgerOutputVatMinor, 18000);
  assert.equal(report.ledgerInputVatMinor, 6000);
  assert.equal(report.netVatPayableMinor, 12000);
});

test('buildVoucherJournalLines handles gatewayFeeMinor on RECEIPT balanced with bank + gateway expense account', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'RECEIPT',
    paymentAccountId: 2,
    partyAccountId: 3,
    amountMinor: 100000, // 1000.00 customer paid
    gatewayFeeMinor: 2500, // 25.00 card/gateway fee
    gatewayFeeAccountId: 5207,
    voucherNumber: 'RV-GW-1',
  });
  const totals = validateJournalLines(lines);
  assert.equal(totals.totalDebitMinor, 100000);
  assert.equal(totals.totalCreditMinor, 100000);
  assert.equal(lines[0].accountId, 2);
  assert.equal(lines[0].debitMinor, 97500);
  assert.equal(lines[1].accountId, 5207);
  assert.equal(lines[1].debitMinor, 2500);
  assert.equal(lines[2].accountId, 3);
  assert.equal(lines[2].creditMinor, 100000);

  assert.throws(() =>
    buildVoucherJournalLines({
      voucherType: 'PAYMENT',
      paymentAccountId: 2,
      partyAccountId: 5,
      amountMinor: 50000,
      gatewayFeeMinor: 1000,
      gatewayFeeAccountId: 5207,
      voucherNumber: 'PV-BAD',
    })
  );
  assert.throws(() =>
    buildVoucherJournalLines({
      voucherType: 'RECEIPT',
      paymentAccountId: 2,
      partyAccountId: 3,
      amountMinor: 5000,
      gatewayFeeMinor: 5000,
      gatewayFeeAccountId: 5207,
      voucherNumber: 'RV-BAD',
    })
  );
});

test('formatServiceDetailsBadges formats rich flight/hotel fields and computeTravelAndPassportAlerts emits VISA_DOCS_INCOMPLETE', () => {
  const flightBadges = formatServiceDetailsBadges('FLIGHT', {
    flightNumber: 'SV 119',
    departureTime: '09:00',
    arrivalTime: '11:50',
    terminal: 'T1',
    tripKind: 'ROUND_TRIP',
    cabinClass: 'BUSINESS',
  });
  assert.ok(flightBadges.some((b) => b.label === 'رقم الرحلة' && b.value === 'SV 119'));
  assert.ok(flightBadges.some((b) => b.label === 'التوقيت' && b.value === '09:00 → 11:50'));
  assert.ok(flightBadges.some((b) => b.label === 'صالة المغادرة' && b.value === 'T1'));

  const hotelBadges = formatServiceDetailsBadges('HOTEL', {
    confirmationNumber: 'HTL-8821',
    checkInTime: '15:00',
    checkOutTime: '12:00',
    hotelAddress: 'Taksim Sq, Istanbul',
    roomType: 'DOUBLE',
  });
  assert.ok(hotelBadges.some((b) => b.label === 'رقم التأكيد' && b.value === 'HTL-8821'));
  assert.ok(hotelBadges.some((b) => b.label === 'الدخول/المغادرة' && b.value === '15:00 / 12:00'));

  const alerts = computeTravelAndPassportAlerts(
    [
      {
        id: 21,
        bookingNumber: 'BK-21',
        serviceType: 'VISA',
        status: 'CONFIRMED',
        customerId: 1,
        customerName: 'سارة',
        supplierId: 2,
        title: 'تأشيرة شنغن',
        destination: 'فرنسا',
        travelDate: '2026-12-20',
        returnDate: null,
        pnrReference: null,
        carrierOrHotel: null,
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: 10000,
        costMinor: 10000,
        sellingMinor: 15000,
        taxRatePercent: 0,
        taxMinor: 0,
        totalSellingMinor: 15000,
        profitMinor: 5000,
        paidAmountMinor: 15000,
        supplierPaidMinor: 10000,
        journalEntryId: 1,
        notes: null,
        serviceDetails: { visaType: 'SCHENGEN', appointmentDate: '2026-11-30' },
        visaStage: 'APPOINTMENT_BOOKED',
        createdAt: '2026-11-20',
        passengers: [
          {
            id: 1,
            bookingId: 21,
            fullName: 'سارة الغامدي',
            visaDocs: {
              passportOriginal: true,
              personalPhoto: true,
              bankStatement: false,
              flightAndHotel: false,
              travelInsurance: true,
              appointmentConfirmed: true,
            },
          },
        ],
      },
    ],
    '2026-11-26'
  );
  assert.ok(alerts.some((a) => a.kind === 'VISA_DOCS_INCOMPLETE'));
});

test('computeBackupHealthStatus detects missing or overdue database backups cleanly', () => {
  const missing = computeBackupHealthStatus({ lastBackupAt: null, lastAutoBackupAt: null, autoBackupIntervalHours: 24 }, Date.parse('2026-12-10T12:00:00Z'));
  assert.equal(missing.isOverdue, true);

  const stale = computeBackupHealthStatus(
    { lastBackupAt: '2026-12-07T08:00:00Z', lastAutoBackupAt: null, autoBackupIntervalHours: 24 },
    Date.parse('2026-12-10T12:00:00Z')
  );
  assert.equal(stale.isOverdue, true);
  assert.ok((stale.hoursSinceLastBackup ?? 0) > 48);

  const fresh = computeBackupHealthStatus(
    { lastBackupAt: '2026-12-09T20:00:00Z', lastAutoBackupAt: null, autoBackupIntervalHours: 24 },
    Date.parse('2026-12-10T12:00:00Z')
  );
  assert.equal(fresh.isOverdue, false);
});







