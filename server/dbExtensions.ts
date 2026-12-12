import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildSupplierRefundSettlementLines,
  buildTreasuryTransferJournalLines,
  buildWhatsAppItineraryVoucherPayload,
  buildWhatsAppVisaStatusPayload,
  calculateBookingPricing,
  convertForeignToBaseMinor,
  formatMoney,
  isValidSellingCurrency,
  isValidSupplierCurrency,
  normalizePhoneE164,
  summarizeBookingServiceItems,
  toMinorUnits,
} from '../src/core/accounting.ts';
import { computeBankReconciliationSummary } from '../src/core/analytics.ts';
import type {
  Allotment,
  AllotmentServiceType,
  AllotmentStatus,
  AppSettings,
  ApprovalRequest,
  ApprovalRequestStatus,
  ApprovalRequestType,
  BackupFileInfo,
  BankReconciliationSummary,
  Booking,
  BookingAttachment,
  BookingServiceDetails,
  BookingServiceItemInput,
  BookingServiceType,
  BookingStatus,
  BspTicket,
  BspTicketStatus,
  CommissionPayout,
  GroupRoomType,
  GroupTour,
  GroupTourStatus,
  Invoice,
  OperatingExpense,
  PackageTemplate,
  PublicCustomerPortalPayload,
  Quotation,
  QuotationSource,
  QuotationStatus,
  RecurringExpense,
  RecurringFrequency,
  SalesTarget,
  SellingCurrency,
  StaffCustody,
  StaffCustodyStatus,
  SupplierRefundClaim,
  SupplierRefundClaimType,
  SupplierRefundStatus,
  TreasuryTransfer,
  UserRole,
  VisaDocumentsChecklist,
  VisaStage,
} from '../src/core/types';
import {
  assertFiscalPeriodOpen,
  cancelBooking,
  computeDefaultPortalExpiryIso,
  createBooking,
  createDatabaseBackupSnapshot,
  createInvoice,
  getAccountByCode,
  getAppSettings,
  getBookingAttachmentContent,
  getBookingById,
  getSetting,
  insertJournalEntryInternal,
  listAccounts,
  listJournalEntries,
  listParties,
  nextSequenceNumber,
  recordAuditLog,
  resolveDatabasePath,
  runInTransaction,
  setSetting,
} from './db.ts';

export const VISA_STAGE_LABELS_AR: Record<VisaStage, string> = {
  DOCS_RECEIVED: 'استلام الجواز والمستندات',
  APPOINTMENT_BOOKED: 'تم حجز موعد البصمة',
  EMBASSY_PROCESSING: 'قيد المعالجة بالسفارة',
  ISSUED: 'صدرت التأشيرة بنجاح',
  REJECTED: 'مرفوضة من السفارة',
  DELIVERED: 'تم تسليم الجواز للعميل',
};

export function seedExtendedTourismData(db: DatabaseSync): void {
  // 1. Package templates
  const tplCount = db.prepare('SELECT COUNT(*) AS cnt FROM package_templates').get() as { cnt: number };
  if (Number(tplCount.cnt) === 0) {
    const supHotel = db.prepare("SELECT id FROM parties WHERE party_type IN ('SUPPLIER','BOTH') ORDER BY id ASC LIMIT 1").get() as { id?: number } | undefined;
    const supFlight = db.prepare("SELECT id FROM parties WHERE party_type IN ('SUPPLIER','BOTH') ORDER BY id ASC LIMIT 1").get() as { id?: number } | undefined;

    const istItems: BookingServiceItemInput[] = [
      {
        serviceType: 'FLIGHT',
        supplierId: supFlight?.id ?? null,
        title: 'تذاكر طيران ذهاب وعودة — إسطنبول',
        destination: 'RUH → IST → RUH',
        startDate: '2026-12-10',
        endDate: '2026-12-17',
        providerName: 'الخطوط التركية (TK)',
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: toMinorUnits(950),
        costMinor: toMinorUnits(950),
        sellingCurrency: 'USD',
        sellingExchangeRate: 1,
        sellingForeignMinor: toMinorUnits(1250),
        sellingMinor: toMinorUnits(1250),
        details: { tripKind: 'ROUND_TRIP', cabinClass: 'ECONOMY', baggageAllowance: '30 كجم' },
      },
      {
        serviceType: 'HOTEL',
        supplierId: supHotel?.id ?? null,
        title: 'إقامة 7 ليالٍ فندق 5 نجوم مع الإفطار',
        destination: 'إسطنبول — تقسيم / البوسفور',
        startDate: '2026-12-10',
        endDate: '2026-12-17',
        providerName: 'Swissôtel The Bosphorus',
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: toMinorUnits(1400),
        costMinor: toMinorUnits(1400),
        sellingCurrency: 'USD',
        sellingExchangeRate: 1,
        sellingForeignMinor: toMinorUnits(1850),
        sellingMinor: toMinorUnits(1850),
        details: { roomType: 'DOUBLE', roomsCount: 1, nightsCount: 7, mealPlan: 'BED_BREAKFAST' },
      },
      {
        serviceType: 'TRANSFER',
        supplierId: supHotel?.id ?? null,
        title: 'استقبال وتوديع خاص (VIP Van)',
        destination: 'مطار إسطنبول ↔ الفندق',
        startDate: '2026-12-10',
        providerName: 'VIP Tourism Transport',
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: toMinorUnits(120),
        costMinor: toMinorUnits(120),
        sellingCurrency: 'USD',
        sellingExchangeRate: 1,
        sellingForeignMinor: toMinorUnits(200),
        sellingMinor: toMinorUnits(200),
        details: {
          pickupLocation: 'مطار إسطنبول الدولي (IST)',
          dropoffLocation: 'فندق Swissôtel',
          vehicleType: 'FAMILY_VAN',
          transferKind: 'AIRPORT_PICKUP',
        },
      },
    ];

    const dubaiItems: BookingServiceItemInput[] = [
      {
        serviceType: 'HOTEL',
        supplierId: supHotel?.id ?? null,
        title: 'فندق أتلانتس النخلة — 4 ليالٍ',
        destination: 'دبي — نخلة جميرا',
        startDate: '2026-12-15',
        endDate: '2026-12-19',
        providerName: 'Atlantis The Palm',
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: toMinorUnits(1600),
        costMinor: toMinorUnits(1600),
        sellingCurrency: 'USD',
        sellingExchangeRate: 1,
        sellingForeignMinor: toMinorUnits(2100),
        sellingMinor: toMinorUnits(2100),
        details: { roomType: 'DOUBLE', roomsCount: 1, nightsCount: 4, mealPlan: 'HALF_BOARD' },
      },
    ];

    db.prepare(
      `INSERT INTO package_templates (name, description, default_destination, default_nights, selling_currency, items_json, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'باقة إسطنبول المتكاملة — 7 ليالٍ (طيران + فندق + نقل)',
      'تشمل تذاكر الطيران وإقامة 5 نجوم والاستقبال من المطار',
      'إسطنبول — تركيا',
      7,
      'USD',
      JSON.stringify(istItems),
      'قالب موسمي جاهز للعائلات'
    );

    db.prepare(
      `INSERT INTO package_templates (name, description, default_destination, default_nights, selling_currency, items_json, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'باقة عطلة دبي الفاخرة — 4 ليالٍ',
      'إقامة فاخرة في دبي مع نصف إقامة',
      'دبي — الإمارات',
      4,
      'USD',
      JSON.stringify(dubaiItems),
      'يشمل الإفطار والعشاء ودخول الألعاب المائية'
    );
  }

  // 2. Quotations
  const quoteCount = db.prepare('SELECT COUNT(*) AS cnt FROM quotations').get() as { cnt: number };
  if (Number(quoteCount.cnt) === 0) {
    const cust = db.prepare("SELECT id, name, phone_e164 FROM parties WHERE party_type IN ('CUSTOMER','BOTH') ORDER BY id ASC LIMIT 1").get() as
      | { id: number; name: string; phone_e164: string | null }
      | undefined;
    const agent = db.prepare("SELECT id FROM users WHERE role = 'AGENT' ORDER BY id ASC LIMIT 1").get() as { id?: number } | undefined;
    const sup = db.prepare("SELECT id FROM parties WHERE party_type IN ('SUPPLIER','BOTH') ORDER BY id ASC LIMIT 1").get() as { id?: number } | undefined;

    const quoteItems: BookingServiceItemInput[] = [
      {
        serviceType: 'HOTEL',
        supplierId: sup?.id ?? null,
        title: 'منتجع أنطاليا الشامل — 5 ليالٍ',
        destination: 'أنطاليا — تركيا',
        startDate: '2026-12-20',
        endDate: '2026-12-25',
        providerName: 'Rixos Premium Belek',
        costCurrency: 'USD',
        exchangeRate: 1,
        costForeignMinor: toMinorUnits(2200),
        costMinor: toMinorUnits(2200),
        sellingCurrency: 'USD',
        sellingExchangeRate: 1,
        sellingForeignMinor: toMinorUnits(2900),
        sellingMinor: toMinorUnits(2900),
        details: { roomType: 'SUITE', roomsCount: 1, nightsCount: 5, mealPlan: 'ALL_INCLUSIVE' },
      },
    ];
    const taxMinor = Math.round(toMinorUnits(2900) * 0.15);
    db.prepare(
      `INSERT INTO quotations (
        quote_number, status, customer_id, customer_name, customer_phone_e164, agent_user_id,
        title, destination, travel_date, return_date, valid_until,
        selling_currency, selling_exchange_rate, tax_rate_percent,
        total_cost_minor, total_selling_foreign_minor, total_selling_minor, tax_minor, grand_total_minor,
        items_json, notes
      ) VALUES (?, 'APPROVED', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', 1, 15, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'QT-0001',
      cust?.id ?? null,
      cust?.name || 'خالد محمد العتيبي',
      cust?.phone_e164 || '+966501112233',
      agent?.id ?? null,
      'عرض سعر باقة أنطاليا الشاملة — 5 ليالٍ',
      'أنطاليا — تركيا',
      '2026-12-20',
      '2026-12-25',
      '2026-12-08',
      toMinorUnits(2200),
      toMinorUnits(2900),
      toMinorUnits(2900),
      taxMinor,
      toMinorUnits(2900) + taxMinor,
      JSON.stringify(quoteItems),
      'بانتظار موافقة العميل النهائية للتحويل إلى حجز مؤكد'
    );
  }

  // 3. Operating expenses seed
  const expCount = db.prepare('SELECT COUNT(*) AS cnt FROM operating_expenses').get() as { cnt: number };
  if (Number(expCount.cnt) === 0) {
    const expAcc = getAccountByCode(db, '5204');
    const bankAcc = getAccountByCode(db, '1102');
    const amountMinor = toMinorUnits(850);
    const jeId = insertJournalEntryInternal(db, {
      entryDate: '2026-11-12',
      description: 'مصروف تشغيلي OPEX-0001 — حملة إعلانية لموسم الشتاء',
      referenceType: 'OPERATING_EXPENSE',
      referenceId: null,
      lines: [
        { accountId: expAcc.id, debitMinor: amountMinor, creditMinor: 0, memo: 'حملة إعلانية لموسم الشتاء' },
        { accountId: bankAcc.id, debitMinor: 0, creditMinor: amountMinor, memo: 'سداد من البنك' },
      ],
    });
    db.prepare(
      `INSERT INTO operating_expenses (
        expense_number, expense_date, category, expense_account_code, payment_account_code,
        vendor_name, currency_code, exchange_rate, foreign_amount_minor, amount_minor,
        description, journal_entry_id, created_by
      ) VALUES ('OPEX-0001', '2026-11-12', 'تسويق وإعلانات', '5204', '1102', 'Meta Ads / Google', 'USD', 1, ?, ?, 'حملة إعلانية لباقات إسطنبول ودبي الشتوية', ?, 'النظام')`
    ).run(amountMinor, amountMinor, jeId);
  }

  // 4. Sales Targets seed for current month
  const targetCount = db.prepare('SELECT COUNT(*) AS cnt FROM sales_targets').get() as { cnt: number };
  if (Number(targetCount.cnt) === 0) {
    const currentMonthKey = new Date().toISOString().slice(0, 7);
    db.prepare(
      `INSERT INTO sales_targets (month_key, user_id, target_selling_minor, target_profit_minor)
       VALUES (?, NULL, ?, ?)`
    ).run(currentMonthKey, toMinorUnits(40000), toMinorUnits(8000));

    const agent = db.prepare("SELECT id FROM users WHERE role = 'AGENT' ORDER BY id ASC LIMIT 1").get() as { id?: number } | undefined;
    if (agent?.id) {
      db.prepare(
        `INSERT INTO sales_targets (month_key, user_id, target_selling_minor, target_profit_minor)
         VALUES (?, ?, ?, ?)`
      ).run(currentMonthKey, agent.id, toMinorUnits(25000), toMinorUnits(5000));
    }
  }

  // 5. Ensure existing VISA bookings have a stage set
  db.prepare(
    `UPDATE bookings
     SET visa_stage = 'APPOINTMENT_BOOKED', visa_stage_updated_at = COALESCE(visa_stage_updated_at, datetime('now'))
     WHERE service_type = 'VISA' AND visa_stage IS NULL AND status != 'CANCELLED'`
  ).run();

  // 6. Ensure existing bookings have secure portal tokens + default expiry
  const missingTokens = db
    .prepare('SELECT id, travel_date, portal_token, portal_token_expires_at FROM bookings WHERE portal_token IS NULL OR portal_token_expires_at IS NULL')
    .all() as Array<{ id: number; travel_date: string | null; portal_token: string | null; portal_token_expires_at: string | null }>;
  const updateTokenStmt = db.prepare('UPDATE bookings SET portal_token = ?, portal_token_expires_at = ? WHERE id = ?');
  for (const row of missingTokens) {
    const token = row.portal_token || crypto.randomBytes(18).toString('base64url');
    const exp = row.portal_token_expires_at || computeDefaultPortalExpiryIso(row.travel_date);
    updateTokenStmt.run(token, exp, Number(row.id));
  }

  // 7. Group Tours seed
  const gtCount = db.prepare('SELECT COUNT(*) AS cnt FROM group_tours').get() as { cnt: number };
  if (Number(gtCount.cnt) === 0) {
    const sup = db.prepare("SELECT id FROM parties WHERE party_type IN ('SUPPLIER','BOTH') ORDER BY id ASC LIMIT 1").get() as { id?: number } | undefined;
    const resGt = db
      .prepare(
        `INSERT INTO group_tours (
          group_code, title, destination, departure_date, return_date, total_seats,
          supplier_id, hotel_name, package_cost_minor, selling_per_seat_minor, status, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'GRP-0001',
        'جروب إسطنبول وبورصة الشتوي — 7 ليالٍ',
        'إسطنبول — تركيا',
        '2026-12-18',
        '2026-12-25',
        24,
        sup?.id ?? null,
        'Swissôtel The Bosphorus',
        toMinorUnits(14500),
        toMinorUnits(950),
        'CONFIRMED',
        'يشمل الطيران والانتقالات والرحلات اليومية مع مرشد عربي',
        'النظام'
      );
    const gtId = Number(resGt.lastInsertRowid);
    const sampleBooking = db
      .prepare("SELECT id FROM bookings WHERE status IN ('CONFIRMED','COMPLETED') ORDER BY id ASC LIMIT 1")
      .get() as { id?: number } | undefined;
    if (sampleBooking?.id) {
      db.prepare("UPDATE bookings SET group_tour_id = ?, room_label = '101-A', room_type = 'DOUBLE' WHERE id = ? AND group_tour_id IS NULL").run(
        gtId,
        sampleBooking.id
      );
    }
  }

  // 8. Supplier Refunds seed
  const rfnCount = db.prepare('SELECT COUNT(*) AS cnt FROM supplier_refunds').get() as { cnt: number };
  if (Number(rfnCount.cnt) === 0) {
    const bk = db
      .prepare("SELECT id, supplier_id, pnr_reference FROM bookings WHERE status != 'DRAFT' ORDER BY id ASC LIMIT 1")
      .get() as { id: number; supplier_id: number | null; pnr_reference: string | null } | undefined;
    if (bk?.id) {
      db.prepare(
        `INSERT INTO supplier_refunds (
          claim_number, booking_id, supplier_id, claim_type, status, requested_date,
          reference_code, expected_refund_minor, supplier_penalty_minor, settled_refund_minor, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        'RFN-0001',
        bk.id,
        bk.supplier_id ?? null,
        'PARTIAL_REFUND',
        'AIRLINE_REVIEW',
        new Date().toISOString().slice(0, 10),
        bk.pnr_reference || 'TK-REF-8841',
        toMinorUnits(320),
        toMinorUnits(45),
        'تعديل فئة تذكرة ومطالبة استرجاع الفرق من المورد',
        'النظام'
      );
    }
  }

  // 9. BSP Tickets seed
  const bspCount = db.prepare('SELECT COUNT(*) AS cnt FROM bsp_tickets').get() as { cnt: number };
  if (Number(bspCount.cnt) === 0) {
    const sampleBooking = db
      .prepare("SELECT id, customer_id, supplier_id, pnr_reference FROM bookings WHERE service_type IN ('FLIGHT','PACKAGE') ORDER BY id ASC LIMIT 1")
      .get() as { id?: number; customer_id?: number; supplier_id?: number | null; pnr_reference?: string | null } | undefined;
    const today = new Date().toISOString().slice(0, 10);
    db.prepare(
      `INSERT INTO bsp_tickets (
        ticket_number, booking_id, supplier_id, customer_id, airline_code, passenger_name,
        pnr_reference, issue_date, base_fare_minor, taxes_minor, commission_minor, net_payable_minor, selling_minor,
        status, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?, 'النظام')`
    ).run(
      '235-88412091',
      sampleBooking?.id ?? null,
      sampleBooking?.supplier_id ?? null,
      sampleBooking?.customer_id ?? null,
      'TK',
      'خالد محمد العتيبي',
      sampleBooking?.pnr_reference || 'TK-8412',
      today,
      toMinorUnits(780),
      toMinorUnits(170),
      toMinorUnits(40),
      toMinorUnits(910),
      toMinorUnits(1250),
      'تذكرة إسطنبول ذهاب وعودة — كشف BSP الجاري'
    );
    db.prepare(
      `INSERT INTO bsp_tickets (
        ticket_number, booking_id, supplier_id, customer_id, airline_code, passenger_name,
        pnr_reference, issue_date, base_fare_minor, taxes_minor, commission_minor, net_payable_minor, selling_minor,
        status, notes, created_by
      ) VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?, 'النظام')`
    ).run(
      '157-44901233',
      sampleBooking?.supplier_id ?? null,
      'QR',
      'نورة سعد الدوسري',
      'QR-9921',
      today,
      toMinorUnits(620),
      toMinorUnits(140),
      toMinorUnits(30),
      toMinorUnits(730),
      toMinorUnits(980),
      'تذكرة الخطوط القطرية — الدوحة / لندن'
    );
  }

  // 10. Recurring expenses seed
  const recCount = db.prepare('SELECT COUNT(*) AS cnt FROM recurring_expenses').get() as { cnt: number };
  if (Number(recCount.cnt) === 0) {
    const nextDue = new Date();
    nextDue.setDate(1);
    nextDue.setMonth(nextDue.getMonth() + 1);
    db.prepare(
      `INSERT INTO recurring_expenses (
        title, category, expense_account_code, payment_account_code, vendor_name,
        amount_minor, frequency, next_due_date, is_active, created_by
      ) VALUES (?, ?, '5202', '1102', ?, ?, 'MONTHLY', ?, 1, 'النظام')`
    ).run('إيجار المقر الرئيسي الشهري', 'إيجارات ومرافق', 'شركة العقارات المتحدة', toMinorUnits(2500), nextDue.toISOString().slice(0, 10));
  }

  // 11. Allotments / Block Inventory seed
  const allotCount = db.prepare('SELECT COUNT(*) AS cnt FROM allotments').get() as { cnt: number };
  if (Number(allotCount.cnt) === 0) {
    const sup = db.prepare("SELECT id FROM parties WHERE party_type IN ('SUPPLIER','BOTH') ORDER BY id ASC LIMIT 1").get() as
      | { id?: number }
      | undefined;
    const start = new Date();
    start.setDate(start.getDate() + 18);
    const end = new Date(start);
    end.setDate(end.getDate() + 5);
    const release = new Date();
    release.setDate(release.getDate() + 6);

    db.prepare(
      `INSERT INTO allotments (
        allotment_code, supplier_id, service_type, title, destination,
        start_date, end_date, release_date, total_units, used_units,
        unit_cost_minor, deposit_minor, status, notes, created_by
      ) VALUES (?, ?, 'HOTEL', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 'النظام')`
    ).run(
      'ALT-0001',
      sup?.id ?? null,
      'حصة غرف موسمية — فندق 5 نجوم إسطنبول',
      'إسطنبول',
      start.toISOString().slice(0, 10),
      end.toISOString().slice(0, 10),
      release.toISOString().slice(0, 10),
      15,
      3,
      toMinorUnits(180),
      toMinorUnits(1000),
      'اتفاقية غرف قابلة للاسترجاع قبل موعد Release Date المحدد'
    );
  }
}

export function listQuotations(db: DatabaseSync): Quotation[] {
  const rows = db
    .prepare(
      `SELECT q.*, u.full_name AS agent_name, b.booking_number AS converted_booking_number
       FROM quotations q
       LEFT JOIN users u ON u.id = q.agent_user_id
       LEFT JOIN bookings b ON b.id = q.converted_booking_id
       ORDER BY q.id DESC`
    )
    .all();

  return rows.map((r) => {
    let parsedItems: BookingServiceItemInput[] = [];
    try {
      const parsed = JSON.parse(String(r.items_json));
      if (Array.isArray(parsed)) parsedItems = parsed;
    } catch {
      parsedItems = [];
    }
    return {
      id: Number(r.id),
      quoteNumber: String(r.quote_number),
      status: String(r.status) as QuotationStatus,
      customerId: r.customer_id !== null && r.customer_id !== undefined ? Number(r.customer_id) : null,
      customerName: String(r.customer_name),
      customerPhoneE164: r.customer_phone_e164 ? String(r.customer_phone_e164) : null,
      agentUserId: r.agent_user_id !== null && r.agent_user_id !== undefined ? Number(r.agent_user_id) : null,
      agentName: r.agent_name ? String(r.agent_name) : null,
      title: String(r.title),
      destination: String(r.destination),
      travelDate: String(r.travel_date),
      returnDate: r.return_date ? String(r.return_date) : null,
      validUntil: r.valid_until ? String(r.valid_until) : null,
      sellingCurrency: (isValidSellingCurrency(String(r.selling_currency)) ? String(r.selling_currency) : 'USD') as SellingCurrency,
      sellingExchangeRate: Number(r.selling_exchange_rate || 1),
      taxRatePercent: Number(r.tax_rate_percent || 15),
      totalCostMinor: Number(r.total_cost_minor || 0),
      totalSellingForeignMinor: Number(r.total_selling_foreign_minor || 0),
      totalSellingMinor: Number(r.total_selling_minor || 0),
      taxMinor: Number(r.tax_minor || 0),
      grandTotalMinor: Number(r.grand_total_minor || 0),
      serviceItems: parsedItems,
      notes: r.notes ? String(r.notes) : null,
      convertedBookingId:
        r.converted_booking_id !== null && r.converted_booking_id !== undefined
          ? Number(r.converted_booking_id)
          : null,
      convertedBookingNumber: r.converted_booking_number ? String(r.converted_booking_number) : null,
      source: (String(r.source || 'STAFF') === 'CUSTOMER_APP' ? 'CUSTOMER_APP' : 'STAFF') as QuotationSource,
      createdAt: String(r.created_at),
    };
  });
}

export function createQuotation(
  db: DatabaseSync,
  input: {
    customerId?: number | null;
    customerName: string;
    customerPhoneE164?: string | null;
    agentUserId?: number | null;
    title?: string;
    validUntil?: string | null;
    sellingCurrency?: string;
    sellingExchangeRate?: number;
    taxRatePercent?: number;
    serviceItems: BookingServiceItemInput[];
    notes?: string | null;
    source?: QuotationSource;
    actorName?: string | null;
  }
): Quotation {
  const settings = getAppSettings(db);
  const baseCurrency: SellingCurrency = isValidSellingCurrency(settings.currencyCode)
    ? settings.currencyCode
    : 'USD';

  const cleanName = (input.customerName || '').trim();
  if (!cleanName) throw new Error('اسم العميل مطلوب لإنشاء عرض السعر');
  const phone = normalizePhoneE164(input.customerPhoneE164);

  const sellingCurrencyRaw = (input.sellingCurrency || baseCurrency).trim().toUpperCase();
  if (!isValidSellingCurrency(sellingCurrencyRaw)) {
    throw new Error('عملة البيع المسموحة هي USD أو IQD فقط');
  }
  const sellingCurrency: SellingCurrency = sellingCurrencyRaw;
  const sellingExchangeRate =
    sellingCurrency === baseCurrency ? 1 : Number(input.sellingExchangeRate || 1);
  if (!Number.isFinite(sellingExchangeRate) || sellingExchangeRate <= 0) {
    throw new Error('سعر الصرف غير صالح');
  }

  const taxRatePercent = Number(input.taxRatePercent ?? settings.defaultTaxRate ?? 15);
  const summary = summarizeBookingServiceItems(input.serviceItems, input.title, {
    baseCurrency,
    sellingCurrency,
    sellingExchangeRate,
  });
  const pricing = calculateBookingPricing({
    costMinor: summary.costMinor,
    sellingMinor: summary.sellingMinor,
    taxRatePercent,
  });

  const source: QuotationSource = input.source === 'CUSTOMER_APP' ? 'CUSTOMER_APP' : 'STAFF';
  const quoteNumber = nextSequenceNumber(db, 'quotations', 'QT');
  const res = db
    .prepare(
      `INSERT INTO quotations (
        quote_number, status, customer_id, customer_name, customer_phone_e164, agent_user_id,
        title, destination, travel_date, return_date, valid_until,
        selling_currency, selling_exchange_rate, tax_rate_percent,
        total_cost_minor, total_selling_foreign_minor, total_selling_minor, tax_minor, grand_total_minor,
        items_json, notes, source
      ) VALUES (?, 'OPEN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      quoteNumber,
      input.customerId || null,
      cleanName,
      phone,
      input.agentUserId || null,
      summary.title,
      summary.destination,
      summary.travelDate,
      summary.returnDate,
      input.validUntil?.trim() || null,
      sellingCurrency,
      sellingExchangeRate,
      taxRatePercent,
      pricing.costMinor,
      summary.sellingForeignMinor,
      pricing.sellingMinor,
      pricing.taxMinor,
      pricing.totalSellingMinor,
      JSON.stringify(summary.items),
      input.notes?.trim() || null,
      source
    );

  const quoteId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'CREATE_QUOTATION',
    entityType: 'QUOTATION',
    entityId: quoteId,
    actorName: input.actorName,
    details: `إنشاء عرض سعر ${quoteNumber} للعميل ${cleanName} (${formatMoney(pricing.totalSellingMinor, baseCurrency)})`,
  });
  return listQuotations(db).find((q) => q.id === quoteId)!;
}

export function updateQuotationStatus(
  db: DatabaseSync,
  quoteId: number,
  status: QuotationStatus,
  actorName?: string | null
): Quotation {
  const existing = listQuotations(db).find((q) => q.id === quoteId);
  if (!existing) throw new Error('عرض السعر غير موجود');
  if (existing.status === 'CONVERTED') {
    throw new Error('تم تحويل عرض السعر إلى حجز بالفعل ولا يمكن تغيير حالته');
  }
  if (!['OPEN', 'APPROVED', 'REJECTED', 'EXPIRED'].includes(status)) {
    throw new Error('حالة عرض السعر غير صالحة');
  }
  db.prepare('UPDATE quotations SET status = ? WHERE id = ?').run(status, quoteId);
  recordAuditLog(db, {
    action: 'UPDATE_QUOTATION_STATUS',
    entityType: 'QUOTATION',
    entityId: quoteId,
    actorName,
    details: `تحديث حالة عرض السعر ${existing.quoteNumber} إلى ${status}`,
  });
  return listQuotations(db).find((q) => q.id === quoteId)!;
}

export function convertQuotationToBooking(
  db: DatabaseSync,
  quoteId: number,
  options?: { queueWhatsApp?: boolean; actorName?: string | null }
): { quotation: Quotation; booking: Booking } {
  const q = listQuotations(db).find((x) => x.id === quoteId);
  if (!q) throw new Error('عرض السعر غير موجود');
  if (q.status === 'CONVERTED') {
    throw new Error('تم تحويل عرض السعر هذا إلى حجز مسبقاً');
  }
  if (q.status === 'REJECTED' || q.status === 'EXPIRED') {
    throw new Error('لا يمكن تحويل عرض سعر مرفوض أو منتهي الصلاحية');
  }

  const booking = createBooking(db, {
    serviceType: q.serviceItems[0]?.serviceType || 'PACKAGE',
    customerId: q.customerId,
    customerName: q.customerName,
    customerPhoneE164: q.customerPhoneE164,
    agentUserId: q.agentUserId,
    title: q.title,
    destination: q.destination,
    travelDate: q.travelDate,
    returnDate: q.returnDate,
    serviceItems: q.serviceItems,
    sellingCurrency: q.sellingCurrency,
    sellingExchangeRate: q.sellingExchangeRate,
    sellingForeignMinor: q.totalSellingForeignMinor,
    sellingMinor: q.totalSellingMinor,
    costMinor: q.totalCostMinor,
    taxRatePercent: q.taxRatePercent,
    confirmImmediately: true,
    queueWhatsApp: options?.queueWhatsApp !== false,
    notes: q.notes ? `${q.notes} (محول من عرض السعر ${q.quoteNumber})` : `محول من عرض السعر ${q.quoteNumber}`,
    actorName: options?.actorName,
  });

  db.prepare("UPDATE quotations SET status = 'CONVERTED', converted_booking_id = ? WHERE id = ?").run(
    booking.id,
    quoteId
  );

  recordAuditLog(db, {
    action: 'CONVERT_QUOTATION',
    entityType: 'QUOTATION',
    entityId: quoteId,
    actorName: options?.actorName,
    details: `تحويل عرض السعر ${q.quoteNumber} إلى حجز مؤكد ${booking.bookingNumber}`,
  });

  return {
    quotation: listQuotations(db).find((x) => x.id === quoteId)!,
    booking,
  };
}

export function listPackageTemplates(db: DatabaseSync): PackageTemplate[] {
  const rows = db.prepare('SELECT * FROM package_templates ORDER BY id DESC').all();
  return rows.map((r) => {
    let items: BookingServiceItemInput[] = [];
    try {
      const parsed = JSON.parse(String(r.items_json));
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
    return {
      id: Number(r.id),
      name: String(r.name),
      description: r.description ? String(r.description) : null,
      defaultDestination: String(r.default_destination),
      defaultNights: Number(r.default_nights || 3),
      sellingCurrency: (isValidSellingCurrency(String(r.selling_currency)) ? String(r.selling_currency) : 'USD') as SellingCurrency,
      serviceItems: items,
      notes: r.notes ? String(r.notes) : null,
      createdAt: String(r.created_at),
    };
  });
}

export function createPackageTemplate(
  db: DatabaseSync,
  input: {
    name: string;
    description?: string | null;
    defaultDestination: string;
    defaultNights?: number;
    sellingCurrency?: SellingCurrency;
    serviceItems: BookingServiceItemInput[];
    notes?: string | null;
    actorName?: string | null;
  }
): PackageTemplate {
  const name = (input.name || '').trim();
  const dest = (input.defaultDestination || '').trim();
  if (!name || !dest) throw new Error('اسم القالب والوجهة الافتراضية مطلوبان');
  if (!Array.isArray(input.serviceItems) || input.serviceItems.length === 0) {
    throw new Error('يجب أن يحتوي القالب على خدمة واحدة على الأقل');
  }
  const currency: SellingCurrency =
    input.sellingCurrency && isValidSellingCurrency(input.sellingCurrency) ? input.sellingCurrency : 'USD';
  const nights = Math.max(1, Math.round(Number(input.defaultNights || 3)));

  const res = db
    .prepare(
      `INSERT INTO package_templates (name, description, default_destination, default_nights, selling_currency, items_json, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      input.description?.trim() || null,
      dest,
      nights,
      currency,
      JSON.stringify(input.serviceItems),
      input.notes?.trim() || null
    );
  const newId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'CREATE_PACKAGE_TEMPLATE',
    entityType: 'PACKAGE_TEMPLATE',
    entityId: newId,
    actorName: input.actorName,
    details: `حفظ قالب باقة جاهز: ${name}`,
  });
  return listPackageTemplates(db).find((t) => t.id === newId)!;
}

export function deletePackageTemplate(
  db: DatabaseSync,
  templateId: number,
  actorName?: string | null
): void {
  const existing = db.prepare('SELECT id, name FROM package_templates WHERE id = ?').get(templateId) as
    | { id: number; name: string }
    | undefined;
  if (!existing) throw new Error('القالب غير موجود');
  db.prepare('DELETE FROM package_templates WHERE id = ?').run(templateId);
  recordAuditLog(db, {
    action: 'DELETE_PACKAGE_TEMPLATE',
    entityType: 'PACKAGE_TEMPLATE',
    entityId: templateId,
    actorName,
    details: `حذف قالب الباقة: ${existing.name}`,
  });
}

export function updateBookingVisaStage(
  db: DatabaseSync,
  bookingId: number,
  stage: VisaStage,
  queueWhatsApp = false,
  actorName?: string | null
): Booking {
  const validStages: VisaStage[] = [
    'DOCS_RECEIVED',
    'APPOINTMENT_BOOKED',
    'EMBASSY_PROCESSING',
    'ISSUED',
    'REJECTED',
    'DELIVERED',
  ];
  if (!validStages.includes(stage)) {
    throw new Error('مرحلة التأشيرة غير صالحة');
  }
  const booking = getBookingById(db, bookingId);
  if (!booking) throw new Error('الحجز غير موجود');

  db.prepare('UPDATE bookings SET visa_stage = ?, visa_stage_updated_at = ? WHERE id = ?').run(
    stage,
    new Date().toISOString(),
    bookingId
  );

  if (queueWhatsApp) {
    const cust = db
      .prepare('SELECT name, phone_e164, whatsapp_opt_in FROM parties WHERE id = ?')
      .get(booking.customerId) as { name: string; phone_e164: string | null; whatsapp_opt_in: number } | undefined;
    if (cust?.phone_e164 && cust.whatsapp_opt_in) {
      const settings = getAppSettings(db);
      let appointmentDate: string | null = null;
      if (booking.serviceDetails && 'appointmentDate' in booking.serviceDetails) {
        appointmentDate = booking.serviceDetails.appointmentDate || null;
      }
      const payload = buildWhatsAppVisaStatusPayload({
        companyName: settings.companyName,
        customerName: cust.name,
        bookingNumber: booking.bookingNumber,
        destination: booking.destination,
        stageLabel: VISA_STAGE_LABELS_AR[stage],
        appointmentDate,
      });
      db.prepare(
        `INSERT INTO notification_outbox
         (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
         VALUES ('WHATSAPP', ?, 'visa_status_v1', ?, 'BOOKING', ?, 'PENDING')`
      ).run(cust.phone_e164, JSON.stringify(payload), bookingId);
    }
  }

  recordAuditLog(db, {
    action: 'UPDATE_VISA_STAGE',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `تحديث حالة تأشيرة الحجز ${booking.bookingNumber} إلى: ${VISA_STAGE_LABELS_AR[stage]}`,
  });

  return getBookingById(db, bookingId)!;
}

export function updateBookingPassengersVisaDocs(
  db: DatabaseSync,
  bookingId: number,
  items: Array<{ passengerId: number; visaDocs: VisaDocumentsChecklist }>,
  actorName?: string | null
): Booking {
  const booking = getBookingById(db, bookingId);
  if (!booking) throw new Error('الحجز غير موجود');
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('لا توجد تحديثات مستندات لحفظها');
  }

  runInTransaction(db, () => {
    const stmt = db.prepare('UPDATE booking_passengers SET visa_docs_json = ? WHERE id = ? AND booking_id = ?');
    for (const item of items) {
      const paxId = Number(item.passengerId);
      if (!Number.isInteger(paxId) || paxId <= 0) continue;
      const cleanChecklist: VisaDocumentsChecklist = {
        passportOriginal: Boolean(item.visaDocs?.passportOriginal),
        personalPhoto: Boolean(item.visaDocs?.personalPhoto),
        bankStatement: Boolean(item.visaDocs?.bankStatement),
        flightAndHotel: Boolean(item.visaDocs?.flightAndHotel),
        travelInsurance: Boolean(item.visaDocs?.travelInsurance),
        appointmentConfirmed: Boolean(item.visaDocs?.appointmentConfirmed),
        notes: typeof item.visaDocs?.notes === 'string' && item.visaDocs.notes.trim() ? item.visaDocs.notes.trim().slice(0, 240) : null,
      };
      stmt.run(JSON.stringify(cleanChecklist), paxId, bookingId);
    }

    recordAuditLog(db, {
      action: 'UPDATE_VISA_DOCS_CHECKLIST',
      entityType: 'BOOKING',
      entityId: bookingId,
      actorName,
      details: `تحديث قائمة مستندات التأشيرة لمسافري الحجز ${booking.bookingNumber}`,
    });
  });

  return getBookingById(db, bookingId)!;
}

export function queueBookingItineraryWhatsApp(
  db: DatabaseSync,
  bookingId: number,
  actorName?: string | null
): { messageId: number } {
  const booking = getBookingById(db, bookingId);
  if (!booking) throw new Error('الحجز غير موجود');
  const cust = db
    .prepare('SELECT name, phone_e164, whatsapp_opt_in FROM parties WHERE id = ?')
    .get(booking.customerId) as { name: string; phone_e164: string | null; whatsapp_opt_in: number } | undefined;
  if (!cust?.phone_e164) throw new Error('لا يوجد رقم جوال مسجل للعميل');
  if (!cust.whatsapp_opt_in) throw new Error('العميل لم يفعّل خيار استقبال رسائل الواتساب');

  const settings = getAppSettings(db);
  const servicesList =
    booking.serviceItems && booking.serviceItems.length > 0
      ? booking.serviceItems.map((s) => `${s.title} (${s.destination})`).join(' + ')
      : `${booking.title} (${booking.destination})`;

  const payload = buildWhatsAppItineraryVoucherPayload({
    companyName: settings.companyName,
    customerName: cust.name,
    bookingNumber: booking.bookingNumber,
    destination: booking.destination,
    travelDate: booking.travelDate,
    pnrReference: booking.pnrReference,
    servicesSummary: servicesList,
  });

  const res = db
    .prepare(
      `INSERT INTO notification_outbox
       (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
       VALUES ('WHATSAPP', ?, 'itinerary_voucher_v1', ?, 'BOOKING', ?, 'PENDING')`
    )
    .run(cust.phone_e164, JSON.stringify(payload), bookingId);

  const messageId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'QUEUE_ITINERARY_WHATSAPP',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `إدراج برنامج الرحلة وتأكيد الفاوتشر للحجز ${booking.bookingNumber} في طابور الواتساب`,
  });
  return { messageId };
}

export function issueBookingCreditNote(
  db: DatabaseSync,
  bookingId: number,
  params: { amountMinor: number; reason?: string | null; currencyCode?: string | null; actorName?: string | null }
): Invoice {
  const booking = getBookingById(db, bookingId);
  if (!booking) throw new Error('الحجز غير موجود');
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('مبلغ الإشعار الدائن / الاسترداد يجب أن يكون أكبر من صفر');
  }
  const settings = getAppSettings(db);
  const baseCurrency = params.currencyCode?.trim() || booking.sellingCurrency || settings.currencyCode || 'USD';
  const taxRate = booking.taxRatePercent ?? 15;
  const netBeforeTax = Math.round(params.amountMinor / (1 + taxRate / 100));

  const invoice = createInvoice(db, {
    invoiceType: 'SALE_RETURN',
    paymentMethod: 'CREDIT',
    partyId: booking.customerId,
    bookingId: booking.id,
    invoiceDate: new Date().toISOString().slice(0, 10),
    currencyCode: baseCurrency,
    exchangeRate: 1,
    notes: params.reason?.trim() || `إشعار دائن / استرداد جزئي للحجز ${booking.bookingNumber}`,
    queueWhatsApp: false,
    items: [
      {
        description: `استرداد / إشعار دائن للحجز ${booking.bookingNumber} — ${booking.title}`,
        quantity: 1,
        unitPriceMinor: netBeforeTax,
        discountMinor: 0,
        taxRatePercent: taxRate,
      },
    ],
    actorName: params.actorName,
  });

  recordAuditLog(db, {
    action: 'ISSUE_BOOKING_CREDIT_NOTE',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName: params.actorName,
    details: `إصدار إشعار دائن ${invoice.invoiceNumber} للحجز ${booking.bookingNumber}`,
  });

  return invoice;
}

export function listOperatingExpenses(db: DatabaseSync): OperatingExpense[] {
  const rows = db
    .prepare(
      `SELECT oe.*, ea.name AS expense_account_name, pa.name AS payment_account_name
       FROM operating_expenses oe
       LEFT JOIN accounts ea ON ea.code = oe.expense_account_code
       LEFT JOIN accounts pa ON pa.code = oe.payment_account_code
       ORDER BY oe.expense_date DESC, oe.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    expenseNumber: String(r.expense_number),
    expenseDate: String(r.expense_date),
    category: String(r.category),
    expenseAccountCode: String(r.expense_account_code),
    expenseAccountName: r.expense_account_name ? String(r.expense_account_name) : undefined,
    paymentAccountCode: String(r.payment_account_code),
    paymentAccountName: r.payment_account_name ? String(r.payment_account_name) : undefined,
    vendorName: r.vendor_name ? String(r.vendor_name) : null,
    currencyCode: String(r.currency_code || 'USD'),
    exchangeRate: Number(r.exchange_rate || 1),
    foreignAmountMinor: Number(r.foreign_amount_minor || r.amount_minor || 0),
    amountMinor: Number(r.amount_minor),
    description: String(r.description),
    journalEntryId: r.journal_entry_id !== null && r.journal_entry_id !== undefined ? Number(r.journal_entry_id) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createOperatingExpense(
  db: DatabaseSync,
  input: {
    expenseDate: string;
    category: string;
    expenseAccountCode: string;
    paymentAccountCode: string;
    vendorName?: string | null;
    currencyCode?: string;
    exchangeRate?: number;
    foreignAmountMinor?: number;
    amountMinor: number;
    description: string;
    actorName?: string | null;
  }
): OperatingExpense {
  const settings = getAppSettings(db);
  const baseCurrency = isValidSellingCurrency(settings.currencyCode) ? settings.currencyCode : 'USD';
  const currencyCode = (input.currencyCode || baseCurrency).trim().toUpperCase();
  if (!isValidSupplierCurrency(currencyCode)) {
    throw new Error('عملة المصروف غير مدعومة');
  }
  const exchangeRate = currencyCode === baseCurrency ? 1 : Number(input.exchangeRate || 1);
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error('سعر الصرف غير صالح');
  }

  const foreignMinor =
    currencyCode === baseCurrency
      ? input.amountMinor
      : Number(input.foreignAmountMinor && input.foreignAmountMinor > 0 ? input.foreignAmountMinor : input.amountMinor);
  const baseAmountMinor =
    currencyCode === baseCurrency ? input.amountMinor : convertForeignToBaseMinor(foreignMinor, exchangeRate);

  if (!Number.isInteger(baseAmountMinor) || baseAmountMinor <= 0) {
    throw new Error('مبلغ المصروف يجب أن يكون أكبر من صفر');
  }
  const description = (input.description || '').trim();
  const category = (input.category || '').trim() || 'مصروف تشغيلي';
  if (!description) throw new Error('وصف المصروف التشغيلي مطلوب');

  const expenseAcc = getAccountByCode(db, input.expenseAccountCode);
  if (expenseAcc.accountType !== 'EXPENSE') {
    throw new Error('الحساب المختار يجب أن يكون حساب مصروفات');
  }
  const payAcc = getAccountByCode(db, input.paymentAccountCode);
  if (!payAcc.code.startsWith('110')) {
    throw new Error('حساب الدفع يجب أن يكون صندوقاً أو بنكاً (110*)');
  }

  const expenseId = runInTransaction(db, () => {
    const expenseNumber = nextSequenceNumber(db, 'operating_expenses', 'OPEX');
    const jeId = insertJournalEntryInternal(db, {
      entryDate: input.expenseDate.slice(0, 10),
      description: `مصروف تشغيلي ${expenseNumber} (${category}) — ${description}`,
      referenceType: 'OPERATING_EXPENSE',
      referenceId: null,
      lines: [
        {
          accountId: expenseAcc.id,
          debitMinor: baseAmountMinor,
          creditMinor: 0,
          memo: `${category}: ${description}`,
        },
        {
          accountId: payAcc.id,
          debitMinor: 0,
          creditMinor: baseAmountMinor,
          memo: `صرف مصروف ${expenseNumber}`,
        },
      ],
    });

    const res = db
      .prepare(
        `INSERT INTO operating_expenses (
          expense_number, expense_date, category, expense_account_code, payment_account_code,
          vendor_name, currency_code, exchange_rate, foreign_amount_minor, amount_minor,
          description, journal_entry_id, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        expenseNumber,
        input.expenseDate.slice(0, 10),
        category,
        expenseAcc.code,
        payAcc.code,
        input.vendorName?.trim() || null,
        currencyCode,
        exchangeRate,
        foreignMinor,
        baseAmountMinor,
        description,
        jeId,
        input.actorName || 'المحاسب'
      );

    const newId = Number(res.lastInsertRowid);
    db.prepare('UPDATE journal_entries SET reference_id = ? WHERE id = ?').run(newId, jeId);

    recordAuditLog(db, {
      action: 'CREATE_OPERATING_EXPENSE',
      entityType: 'OPERATING_EXPENSE',
      entityId: newId,
      actorName: input.actorName,
      details: `تسجيل مصروف ${expenseNumber} (${category}): ${formatMoney(baseAmountMinor, baseCurrency)}`,
    });
    return newId;
  });

  return listOperatingExpenses(db).find((e) => e.id === expenseId)!;
}

export function listCommissionPayouts(db: DatabaseSync): CommissionPayout[] {
  const rows = db
    .prepare(
      `SELECT cp.*, u.full_name AS user_name
       FROM commission_payouts cp
       JOIN users u ON u.id = cp.user_id
       ORDER BY cp.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    payoutNumber: String(r.payout_number),
    userId: Number(r.user_id),
    userName: r.user_name ? String(r.user_name) : undefined,
    periodMonth: String(r.period_month),
    amountMinor: Number(r.amount_minor),
    paymentAccountCode: String(r.payment_account_code),
    payoutDate: String(r.payout_date),
    journalEntryId: r.journal_entry_id !== null && r.journal_entry_id !== undefined ? Number(r.journal_entry_id) : null,
    notes: r.notes ? String(r.notes) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createCommissionPayout(
  db: DatabaseSync,
  input: {
    userId: number;
    amountMinor: number;
    paymentAccountCode: string;
    payoutDate: string;
    periodMonth?: string;
    notes?: string | null;
    actorName?: string | null;
  }
): CommissionPayout {
  const userRow = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(input.userId) as
    | { id: number; full_name: string }
    | undefined;
  if (!userRow) throw new Error('الموظف المحدد غير موجود');
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('مبلغ صرف العمولة يجب أن يكون أكبر من صفر');
  }

  const salaryCommissionAcc = getAccountByCode(db, '5201');
  const payAcc = getAccountByCode(db, input.paymentAccountCode);
  if (!payAcc.code.startsWith('110')) {
    throw new Error('حساب الدفع يجب أن يكون صندوقاً أو بنكاً (110*)');
  }

  const settings = getAppSettings(db);
  const payoutDate = input.payoutDate.slice(0, 10);
  const periodMonth = input.periodMonth?.trim().slice(0, 7) || payoutDate.slice(0, 7);

  const payoutId = runInTransaction(db, () => {
    const payoutNumber = nextSequenceNumber(db, 'commission_payouts', 'CP');
    const jeId = insertJournalEntryInternal(db, {
      entryDate: payoutDate,
      description: `صرف عمولات الموظف ${userRow.full_name} — ${payoutNumber}`,
      referenceType: 'COMMISSION_PAYOUT',
      referenceId: null,
      lines: [
        {
          accountId: salaryCommissionAcc.id,
          debitMinor: input.amountMinor,
          creditMinor: 0,
          memo: `صرف عمولة مبيعات (${periodMonth}) — ${userRow.full_name}`,
        },
        {
          accountId: payAcc.id,
          debitMinor: 0,
          creditMinor: input.amountMinor,
          memo: `صرف عمولة ${payoutNumber}`,
        },
      ],
    });

    const res = db
      .prepare(
        `INSERT INTO commission_payouts (
          payout_number, user_id, period_month, amount_minor, payment_account_code,
          payout_date, journal_entry_id, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        payoutNumber,
        input.userId,
        periodMonth,
        input.amountMinor,
        payAcc.code,
        payoutDate,
        jeId,
        input.notes?.trim() || null,
        input.actorName || 'المحاسب'
      );

    const newId = Number(res.lastInsertRowid);
    db.prepare('UPDATE journal_entries SET reference_id = ? WHERE id = ?').run(newId, jeId);

    recordAuditLog(db, {
      action: 'CREATE_COMMISSION_PAYOUT',
      entityType: 'COMMISSION_PAYOUT',
      entityId: newId,
      actorName: input.actorName,
      details: `صرف عمولة ${payoutNumber} للموظف ${userRow.full_name}: ${formatMoney(input.amountMinor, settings.currencyCode)}`,
    });
    return newId;
  });

  return listCommissionPayouts(db).find((p) => p.id === payoutId)!;
}

export function getBankReconciliation(db: DatabaseSync, accountCode = '1102'): BankReconciliationSummary {
  const accounts = listAccounts(db);
  const acc =
    accounts.find((a) => a.code === accountCode) ||
    accounts.find((a) => a.code.startsWith('110')) ||
    getAccountByCode(db, '1102');
  const entries = listJournalEntries(db);

  const recRows = db
    .prepare('SELECT * FROM bank_reconciliations WHERE account_id = ?')
    .all(acc.id);
  const recMap = new Map<
    number,
    { statementDate: string | null; statementRef: string | null; reconciledBy: string | null; reconciledAt: string | null }
  >();
  for (const r of recRows) {
    recMap.set(Number(r.journal_line_id), {
      statementDate: r.statement_date ? String(r.statement_date) : null,
      statementRef: r.statement_ref ? String(r.statement_ref) : null,
      reconciledBy: r.reconciled_by ? String(r.reconciled_by) : null,
      reconciledAt: r.reconciled_at ? String(r.reconciled_at) : null,
    });
  }

  return computeBankReconciliationSummary({
    account: acc,
    entries,
    reconciledMap: recMap,
  });
}

export function toggleBankReconciliation(
  db: DatabaseSync,
  input: {
    journalLineId: number;
    reconciled: boolean;
    statementDate?: string | null;
    statementRef?: string | null;
    actorName?: string | null;
  }
): BankReconciliationSummary {
  const line = db
    .prepare(
      `SELECT jl.id, jl.account_id, a.code AS account_code
       FROM journal_lines jl
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.id = ?`
    )
    .get(input.journalLineId) as { id: number; account_id: number; account_code: string } | undefined;
  if (!line) throw new Error('بند القيد غير موجود');

  if (input.reconciled) {
    db.prepare(
      `INSERT INTO bank_reconciliations (journal_line_id, account_id, statement_date, statement_ref, reconciled_by, reconciled_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(journal_line_id) DO UPDATE SET
         statement_date = excluded.statement_date,
         statement_ref = excluded.statement_ref,
         reconciled_by = excluded.reconciled_by,
         reconciled_at = datetime('now')`
    ).run(
      line.id,
      line.account_id,
      input.statementDate?.trim() || new Date().toISOString().slice(0, 10),
      input.statementRef?.trim() || null,
      input.actorName || 'المحاسب'
    );
  } else {
    db.prepare('DELETE FROM bank_reconciliations WHERE journal_line_id = ?').run(line.id);
  }

  recordAuditLog(db, {
    action: 'BANK_RECONCILE',
    entityType: 'JOURNAL_LINE',
    entityId: line.id,
    actorName: input.actorName,
    details: `${input.reconciled ? 'مطابقة' : 'إلغاء مطابقة'} حركة حساب ${line.account_code}`,
  });

  return getBankReconciliation(db, line.account_code);
}

export function listSalesTargets(db: DatabaseSync): SalesTarget[] {
  const rows = db
    .prepare(
      `SELECT st.*, u.full_name AS user_name
       FROM sales_targets st
       LEFT JOIN users u ON u.id = st.user_id
       ORDER BY st.month_key DESC, st.id ASC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    monthKey: String(r.month_key),
    userId: r.user_id !== null && r.user_id !== undefined ? Number(r.user_id) : null,
    userName: r.user_name ? String(r.user_name) : null,
    targetSellingMinor: Number(r.target_selling_minor),
    targetProfitMinor: Number(r.target_profit_minor),
    updatedAt: String(r.updated_at),
  }));
}

export function upsertSalesTarget(
  db: DatabaseSync,
  input: {
    monthKey: string;
    userId?: number | null;
    targetSellingMinor: number;
    targetProfitMinor: number;
    actorName?: string | null;
  }
): SalesTarget[] {
  const mk = (input.monthKey || '').trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(mk)) {
    throw new Error('الشهر المستهدف يجب أن يكون بصيغة YYYY-MM');
  }
  if (!Number.isInteger(input.targetSellingMinor) || input.targetSellingMinor < 0) {
    throw new Error('قيمة هدف المبيعات غير صالحة');
  }
  if (!Number.isInteger(input.targetProfitMinor) || input.targetProfitMinor < 0) {
    throw new Error('قيمة هدف الربح غير صالحة');
  }

  const userId = input.userId ? Number(input.userId) : null;
  const existing = userId
    ? (db.prepare('SELECT id FROM sales_targets WHERE month_key = ? AND user_id = ?').get(mk, userId) as
        | { id: number }
        | undefined)
    : (db.prepare('SELECT id FROM sales_targets WHERE month_key = ? AND user_id IS NULL').get(mk) as
        | { id: number }
        | undefined);

  if (existing) {
    db.prepare(
      `UPDATE sales_targets
       SET target_selling_minor = ?, target_profit_minor = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(input.targetSellingMinor, input.targetProfitMinor, existing.id);
  } else {
    db.prepare(
      `INSERT INTO sales_targets (month_key, user_id, target_selling_minor, target_profit_minor)
       VALUES (?, ?, ?, ?)`
    ).run(mk, userId, input.targetSellingMinor, input.targetProfitMinor);
  }

  recordAuditLog(db, {
    action: 'UPDATE_SALES_TARGET',
    entityType: 'SALES_TARGET',
    entityId: userId,
    actorName: input.actorName,
    details: `تحديد الهدف البيعي لشهر ${mk} (${userId ? `موظف #${userId}` : 'الشركة كاملة'})`,
  });

  return listSalesTargets(db);
}

export function listDatabaseBackups(): BackupFileInfo[] {
  const baseDir = path.resolve(path.dirname(resolveDatabasePath()), 'backups');
  if (!fs.existsSync(baseDir)) return [];
  const files = fs
    .readdirSync(baseDir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => {
      const fullPath = path.join(baseDir, f);
      const stat = fs.statSync(fullPath);
      return {
        fileName: f,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return files.slice(0, 20);
}

export function resolveBackupFilePath(fileName: string): string {
  const clean = path.basename(fileName);
  if (!clean.endsWith('.db')) throw new Error('اسم ملف النسخة الاحتياطية غير صالح');
  const baseDir = path.resolve(path.dirname(resolveDatabasePath()), 'backups');
  const target = path.resolve(baseDir, clean);
  if (!target.startsWith(baseDir + path.sep) || !fs.existsSync(target)) {
    throw new Error('ملف النسخة الاحتياطية غير موجود');
  }
  return target;
}

export function runAutoBackupIfDue(db: DatabaseSync): { ran: boolean; fileName?: string } {
  const settings = getAppSettings(db);
  if (!settings.autoBackupEnabled) return { ran: false };
  const intervalHours = Math.max(1, settings.autoBackupIntervalHours || 24);
  const lastAt = settings.lastAutoBackupAt ? Date.parse(settings.lastAutoBackupAt) : 0;
  const elapsedMs = Date.now() - (Number.isFinite(lastAt) ? lastAt : 0);
  if (lastAt && elapsedMs < intervalHours * 3600 * 1000) {
    return { ran: false };
  }
  const backupPath = createDatabaseBackupSnapshot(db, 'الجدول التلقائي للنسخ الاحتياطي');
  setSetting(db, 'last_auto_backup_at', new Date().toISOString());
  return { ran: true, fileName: path.basename(backupPath) };
}

export function filterAndSanitizeBookingsForUser(
  bookings: Booking[],
  userRole: UserRole,
  userId: number,
  settings: AppSettings
): Booking[] {
  let list = bookings;
  if (userRole === 'AGENT' && settings.restrictAgentToOwnBookings) {
    list = list.filter((b) => b.agentUserId === userId || b.agentUserId === null);
  }
  if (userRole === 'AGENT' && settings.hideCostAndProfitForAgents) {
    list = list.map((b) => ({
      ...b,
      costForeignMinor: 0,
      costMinor: 0,
      profitMinor: 0,
      supplierPaidMinor: 0,
      serviceItems: (b.serviceItems || []).map((it) => ({
        ...it,
        costForeignMinor: 0,
        costMinor: 0,
      })),
    }));
  }
  return list;
}

export function sanitizeDashboardForRole<T extends Record<string, any>>(
  dashboard: T,
  userRole: UserRole,
  userId: number,
  settings: AppSettings
): T {
  if (userRole !== 'AGENT' || (!settings.hideCostAndProfitForAgents && !settings.restrictAgentToOwnBookings)) {
    return dashboard;
  }

  const sanitizedUpcoming = filterAndSanitizeBookingsForUser(
    dashboard.upcomingBookings || [],
    userRole,
    userId,
    settings
  );

  if (!settings.hideCostAndProfitForAgents) {
    return {
      ...dashboard,
      upcomingBookings: sanitizedUpcoming,
    };
  }

  return {
    ...dashboard,
    kpis: {
      ...dashboard.kpis,
      netProfitMinor: 0,
      totalBookingProfitMinor: 0,
      payablesMinor: 0,
    },
    serviceProfitability: [],
    supplierAnalytics: [],
    destinationAnalytics: [],
    supplierPayables: dashboard.supplierPayables
      ? {
          ...dashboard.supplierPayables,
          totalPayableMinor: 0,
          overdueMinor: 0,
          dueSoonMinor: 0,
          upcomingMinor: 0,
          itemsCount: 0,
          items: [],
        }
      : undefined,
    upcomingBookings: sanitizedUpcoming,
  };
}

// =========================================================================
// Bank Statement CSV Bulk Reconciliation
// =========================================================================
export function bulkReconcileBankLines(
  db: DatabaseSync,
  input: {
    accountCode: string;
    items: Array<{ journalLineId: number; statementDate?: string | null; statementRef?: string | null }>;
    actorName?: string | null;
  }
): BankReconciliationSummary {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('لا توجد بنود محددة للمطابقة الجماعية');
  }
  const acc = getAccountByCode(db, input.accountCode || '1102');
  runInTransaction(db, () => {
    const upsert = db.prepare(
      `INSERT INTO bank_reconciliations (journal_line_id, account_id, statement_date, statement_ref, reconciled_by, reconciled_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(journal_line_id) DO UPDATE SET
         statement_date = excluded.statement_date,
         statement_ref = excluded.statement_ref,
         reconciled_by = excluded.reconciled_by,
         reconciled_at = datetime('now')`
    );
    let count = 0;
    for (const item of input.items) {
      const row = db
        .prepare('SELECT id, account_id FROM journal_lines WHERE id = ?')
        .get(Number(item.journalLineId)) as { id: number; account_id: number } | undefined;
      if (!row || Number(row.account_id) !== acc.id) continue;
      upsert.run(
        row.id,
        acc.id,
        item.statementDate?.trim() || new Date().toISOString().slice(0, 10),
        item.statementRef?.trim() || 'CSV-AUTO',
        input.actorName || 'المحاسب'
      );
      count += 1;
    }
    recordAuditLog(db, {
      action: 'BANK_RECONCILE',
      entityType: 'ACCOUNT',
      entityId: acc.id,
      actorName: input.actorName,
      details: `مطابقة تلقائية جماعية لـ ${count} حركة على حساب ${acc.code} من كشف البنك`,
    });
  });

  return getBankReconciliation(db, acc.code);
}

// =========================================================================
// Supplier Refunds & Ticket Void / Reissue Tracking
// =========================================================================
export function listSupplierRefunds(db: DatabaseSync): SupplierRefundClaim[] {
  const rows = db
    .prepare(
      `SELECT sr.*, b.booking_number, c.name AS customer_name, s.name AS supplier_name
       FROM supplier_refunds sr
       JOIN bookings b ON b.id = sr.booking_id
       JOIN parties c ON c.id = b.customer_id
       LEFT JOIN parties s ON s.id = sr.supplier_id
       ORDER BY sr.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    claimNumber: String(r.claim_number),
    bookingId: Number(r.booking_id),
    bookingNumber: r.booking_number ? String(r.booking_number) : undefined,
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    supplierId: r.supplier_id !== null && r.supplier_id !== undefined ? Number(r.supplier_id) : null,
    supplierName: r.supplier_name ? String(r.supplier_name) : null,
    claimType: String(r.claim_type) as SupplierRefundClaimType,
    status: String(r.status) as SupplierRefundStatus,
    requestedDate: String(r.requested_date),
    referenceCode: r.reference_code ? String(r.reference_code) : null,
    expectedRefundMinor: Number(r.expected_refund_minor || 0),
    supplierPenaltyMinor: Number(r.supplier_penalty_minor || 0),
    settledRefundMinor: Number(r.settled_refund_minor || 0),
    settlementAccountCode: r.settlement_account_code ? String(r.settlement_account_code) : null,
    settlementDate: r.settlement_date ? String(r.settlement_date) : null,
    journalEntryId: r.journal_entry_id !== null && r.journal_entry_id !== undefined ? Number(r.journal_entry_id) : null,
    notes: r.notes ? String(r.notes) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createSupplierRefund(
  db: DatabaseSync,
  input: {
    bookingId: number;
    supplierId?: number | null;
    claimType: SupplierRefundClaimType;
    requestedDate?: string;
    referenceCode?: string | null;
    expectedRefundMinor: number;
    supplierPenaltyMinor?: number;
    notes?: string | null;
    actorName?: string | null;
  }
): SupplierRefundClaim {
  const booking = getBookingById(db, Number(input.bookingId));
  if (!booking) throw new Error('الحجز المحدد غير موجود');
  if (!['FULL_REFUND', 'PARTIAL_REFUND', 'VOID_24H', 'REISSUE_CHANGE'].includes(input.claimType)) {
    throw new Error('نوع مطالبة الاسترجاع غير صالح');
  }
  if (!Number.isInteger(input.expectedRefundMinor) || input.expectedRefundMinor < 0) {
    throw new Error('مبلغ الاسترجاع المتوقع غير صالح');
  }
  const penaltyMinor = Math.max(0, Math.round(Number(input.supplierPenaltyMinor || 0)));
  const supplierId = input.supplierId ?? booking.supplierId ?? null;
  const requestedDate = (input.requestedDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const claimId = runInTransaction(db, () => {
    const claimNumber = nextSequenceNumber(db, 'supplier_refunds', 'RFN');
    const res = db
      .prepare(
        `INSERT INTO supplier_refunds (
          claim_number, booking_id, supplier_id, claim_type, status, requested_date,
          reference_code, expected_refund_minor, supplier_penalty_minor, notes, created_by
        ) VALUES (?, ?, ?, ?, 'REQUESTED', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        claimNumber,
        booking.id,
        supplierId,
        input.claimType,
        requestedDate,
        input.referenceCode?.trim() || booking.pnrReference || null,
        input.expectedRefundMinor,
        penaltyMinor,
        input.notes?.trim() || null,
        input.actorName || 'النظام'
      );
    const id = Number(res.lastInsertRowid);
    recordAuditLog(db, {
      action: 'CREATE_SUPPLIER_REFUND',
      entityType: 'SUPPLIER_REFUND',
      entityId: id,
      actorName: input.actorName,
      details: `فتح مطالبة استرجاع مورد ${claimNumber} للحجز ${booking.bookingNumber}`,
    });
    return id;
  });

  return listSupplierRefunds(db).find((c) => c.id === claimId)!;
}

export function updateSupplierRefundStatus(
  db: DatabaseSync,
  claimId: number,
  status: SupplierRefundStatus,
  actorName?: string | null
): SupplierRefundClaim {
  const existing = listSupplierRefunds(db).find((c) => c.id === claimId);
  if (!existing) throw new Error('مطالبة الاسترجاع غير موجودة');
  if (existing.status === 'SETTLED') {
    throw new Error('تمت تسوية المطالبة وترحيل قيدها المحاسبي بالفعل');
  }
  if (!['REQUESTED', 'AIRLINE_REVIEW', 'REJECTED'].includes(status)) {
    throw new Error('استخدم شاشة التسوية المالية لإقفال المطالبة المستلمة');
  }
  db.prepare('UPDATE supplier_refunds SET status = ? WHERE id = ?').run(status, claimId);
  recordAuditLog(db, {
    action: 'UPDATE_SUPPLIER_REFUND',
    entityType: 'SUPPLIER_REFUND',
    entityId: claimId,
    actorName,
    details: `تحديث حالة مطالبة المورد ${existing.claimNumber} إلى ${status}`,
  });
  return listSupplierRefunds(db).find((c) => c.id === claimId)!;
}

export function settleSupplierRefund(
  db: DatabaseSync,
  claimId: number,
  input: {
    settledRefundMinor: number;
    supplierPenaltyMinor?: number;
    settlementAccountCode: string;
    settlementDate?: string;
    notes?: string | null;
    issueCustomerCreditNote?: boolean;
    customerCreditMinor?: number;
    actorName?: string | null;
  }
): { claim: SupplierRefundClaim; creditNoteInvoice?: Invoice } {
  const existing = listSupplierRefunds(db).find((c) => c.id === claimId);
  if (!existing) throw new Error('مطالبة الاسترجاع غير موجودة');
  if (existing.status === 'SETTLED') {
    throw new Error('تمت تسوية هذه المطالبة مسبقاً');
  }
  if (!Number.isInteger(input.settledRefundMinor) || input.settledRefundMinor <= 0) {
    throw new Error('المبلغ المسترد الفعلي يجب أن يكون أكبر من صفر');
  }
  const booking = getBookingById(db, existing.bookingId);
  if (!booking) throw new Error('الحجز المرتبط غير موجود');

  const settlementDate = (input.settlementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const penaltyMinor =
    input.supplierPenaltyMinor !== undefined
      ? Math.max(0, Math.round(Number(input.supplierPenaltyMinor)))
      : existing.supplierPenaltyMinor;

  const costCode =
    booking.serviceType === 'FLIGHT'
      ? '5101'
      : booking.serviceType === 'HOTEL' || booking.serviceType === 'PACKAGE'
        ? '5102'
        : '5103';
  const costAcc = getAccountByCode(db, costCode);

  let debitAccId: number;
  let effectiveAccountCode = input.settlementAccountCode.trim() || '1102';
  if (effectiveAccountCode === 'SUPPLIER_AP') {
    const supRow = existing.supplierId
      ? (db.prepare('SELECT account_id FROM parties WHERE id = ?').get(existing.supplierId) as { account_id: number } | undefined)
      : undefined;
    debitAccId = supRow?.account_id ? Number(supRow.account_id) : getAccountByCode(db, '2101').id;
  } else {
    const cashOrBank = getAccountByCode(db, effectiveAccountCode);
    if (!cashOrBank.code.startsWith('110')) {
      throw new Error('حساب الاستلام يجب أن يكون نقدياً/بنكياً (110*) أو خصماً من ذمة المورد');
    }
    debitAccId = cashOrBank.id;
    effectiveAccountCode = cashOrBank.code;
  }

  const penaltyAcc = penaltyMinor > 0 ? getAccountByCode(db, '5206') : null;
  const lines = buildSupplierRefundSettlementLines({
    settlementAccountId: debitAccId,
    costAccountId: costAcc.id,
    penaltyExpenseAccountId: penaltyAcc?.id ?? null,
    settledRefundMinor: input.settledRefundMinor,
    penaltyMinor,
    claimNumber: existing.claimNumber,
    bookingNumber: booking.bookingNumber,
  });

  const settings = getAppSettings(db);
  const customerCreditMinor = input.issueCustomerCreditNote
    ? Math.max(0, Math.round(Number(input.customerCreditMinor ?? input.settledRefundMinor)))
    : 0;
  if (input.issueCustomerCreditNote && customerCreditMinor <= 0) {
    throw new Error('مبلغ الإشعار الدائن للعميل يجب أن يكون أكبر من صفر');
  }

  let creditNoteInvoice: Invoice | undefined;
  runInTransaction(db, () => {
    const jeId = insertJournalEntryInternal(db, {
      entryDate: settlementDate,
      description: `تسوية استرجاع مورد ${existing.claimNumber} — ${booking.bookingNumber}`,
      referenceType: 'SUPPLIER_REFUND',
      referenceId: claimId,
      lines,
    });

    db.prepare(
      `UPDATE supplier_refunds
       SET status = 'SETTLED',
           settled_refund_minor = ?,
           supplier_penalty_minor = ?,
           settlement_account_code = ?,
           settlement_date = ?,
           journal_entry_id = ?,
           notes = COALESCE(?, notes)
       WHERE id = ?`
    ).run(
      input.settledRefundMinor,
      penaltyMinor,
      effectiveAccountCode,
      settlementDate,
      jeId,
      input.notes?.trim() || null,
      claimId
    );

    if (input.issueCustomerCreditNote && customerCreditMinor > 0) {
      creditNoteInvoice = issueBookingCreditNote(db, booking.id, {
        amountMinor: customerCreditMinor,
        currencyCode: settings.currencyCode,
        reason: `إشعار دائن آلي مرتبط بتسوية استرجاع المورد ${existing.claimNumber} (${booking.bookingNumber})`,
        actorName: input.actorName,
      });
    }

    recordAuditLog(db, {
      action: 'SETTLE_SUPPLIER_REFUND',
      entityType: 'SUPPLIER_REFUND',
      entityId: claimId,
      actorName: input.actorName,
      details: `تسوية مطالبة المورد ${existing.claimNumber} بمبلغ ${formatMoney(input.settledRefundMinor, settings.currencyCode)}${creditNoteInvoice ? ` + إصدار إشعار دائن للعميل ${creditNoteInvoice.invoiceNumber}` : ''}`,
    });
  });

  return {
    claim: listSupplierRefunds(db).find((c) => c.id === claimId)!,
    creditNoteInvoice,
  };
}

// =========================================================================
// Group Tours & Rooming List Management
// =========================================================================
export function listGroupTours(db: DatabaseSync): GroupTour[] {
  const rows = db
    .prepare(
      `SELECT gt.*, p.name AS supplier_name
       FROM group_tours gt
       LEFT JOIN parties p ON p.id = gt.supplier_id
       ORDER BY gt.departure_date ASC, gt.id DESC`
    )
    .all();

  const bookedRows = db
    .prepare(
      `SELECT b.id, b.group_tour_id, b.pax_pricing_json,
              (SELECT COUNT(*) FROM booking_passengers bp WHERE bp.booking_id = b.id) AS pax_count
       FROM bookings b
       WHERE b.group_tour_id IS NOT NULL AND b.status != 'CANCELLED'`
    )
    .all();

  const seatsByTour = new Map<number, number>();
  for (const br of bookedRows) {
    const gtId = Number(br.group_tour_id);
    let seats = Number(br.pax_count || 0);
    if (seats <= 0 && br.pax_pricing_json && typeof br.pax_pricing_json === 'string') {
      try {
        const pp = JSON.parse(br.pax_pricing_json) as { adultsCount?: number; childrenCount?: number; infantsCount?: number };
        seats = (pp.adultsCount || 0) + (pp.childrenCount || 0) + (pp.infantsCount || 0);
      } catch {
        seats = 0;
      }
    }
    if (seats <= 0) seats = 1;
    seatsByTour.set(gtId, (seatsByTour.get(gtId) || 0) + seats);
  }

  return rows.map((r) => {
    const id = Number(r.id);
    const totalSeats = Number(r.total_seats || 0);
    const bookedSeats = seatsByTour.get(id) || 0;
    return {
      id,
      groupCode: String(r.group_code),
      title: String(r.title),
      destination: String(r.destination),
      departureDate: String(r.departure_date),
      returnDate: r.return_date ? String(r.return_date) : null,
      totalSeats,
      bookedSeats,
      remainingSeats: Math.max(0, totalSeats - bookedSeats),
      supplierId: r.supplier_id !== null && r.supplier_id !== undefined ? Number(r.supplier_id) : null,
      supplierName: r.supplier_name ? String(r.supplier_name) : null,
      hotelName: r.hotel_name ? String(r.hotel_name) : null,
      packageCostMinor: Number(r.package_cost_minor || 0),
      sellingPerSeatMinor: Number(r.selling_per_seat_minor || 0),
      status: String(r.status) as GroupTourStatus,
      notes: r.notes ? String(r.notes) : null,
      createdBy: r.created_by ? String(r.created_by) : null,
      createdAt: String(r.created_at),
    };
  });
}

export function createGroupTour(
  db: DatabaseSync,
  input: {
    title: string;
    destination: string;
    departureDate: string;
    returnDate?: string | null;
    totalSeats: number;
    supplierId?: number | null;
    hotelName?: string | null;
    packageCostMinor?: number;
    sellingPerSeatMinor?: number;
    notes?: string | null;
    actorName?: string | null;
  }
): GroupTour {
  const title = (input.title || '').trim();
  const destination = (input.destination || '').trim();
  if (!title || !destination) throw new Error('اسم الرحلة الجماعية والوجهة مطلوبان');
  const totalSeats = Math.max(1, Math.round(Number(input.totalSeats || 20)));
  const departureDate = (input.departureDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const id = runInTransaction(db, () => {
    const groupCode = nextSequenceNumber(db, 'group_tours', 'GRP');
    const res = db
      .prepare(
        `INSERT INTO group_tours (
          group_code, title, destination, departure_date, return_date, total_seats,
          supplier_id, hotel_name, package_cost_minor, selling_per_seat_minor, status, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
      )
      .run(
        groupCode,
        title,
        destination,
        departureDate,
        input.returnDate?.trim() || null,
        totalSeats,
        input.supplierId ? Number(input.supplierId) : null,
        input.hotelName?.trim() || null,
        Math.max(0, Math.round(Number(input.packageCostMinor || 0))),
        Math.max(0, Math.round(Number(input.sellingPerSeatMinor || 0))),
        input.notes?.trim() || null,
        input.actorName || 'النظام'
      );
    const newId = Number(res.lastInsertRowid);
    recordAuditLog(db, {
      action: 'CREATE_GROUP_TOUR',
      entityType: 'GROUP_TOUR',
      entityId: newId,
      actorName: input.actorName,
      details: `إنشاء رحلة جماعية ${groupCode}: ${title} (${totalSeats} مقعداً)`,
    });
    return newId;
  });

  return listGroupTours(db).find((g) => g.id === id)!;
}

export function updateGroupTourStatus(
  db: DatabaseSync,
  tourId: number,
  status: GroupTourStatus,
  actorName?: string | null
): GroupTour {
  const existing = listGroupTours(db).find((g) => g.id === tourId);
  if (!existing) throw new Error('الرحلة الجماعية غير موجودة');
  if (!['OPEN', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(status)) {
    throw new Error('حالة الرحلة الجماعية غير صالحة');
  }
  db.prepare('UPDATE group_tours SET status = ? WHERE id = ?').run(status, tourId);
  recordAuditLog(db, {
    action: 'UPDATE_GROUP_TOUR',
    entityType: 'GROUP_TOUR',
    entityId: tourId,
    actorName,
    details: `تحديث حالة الرحلة الجماعية ${existing.groupCode} إلى ${status}`,
  });
  return listGroupTours(db).find((g) => g.id === tourId)!;
}

export function assignBookingToGroupTour(
  db: DatabaseSync,
  tourId: number | null,
  input: {
    bookingId: number;
    roomLabel?: string | null;
    roomType?: GroupRoomType | null;
    actorName?: string | null;
  }
): Booking {
  const booking = getBookingById(db, Number(input.bookingId));
  if (!booking) throw new Error('الحجز غير موجود');
  if (booking.status === 'CANCELLED') throw new Error('لا يمكن ربط حجز ملغى برحلة جماعية');
  if (tourId !== null) {
    const tour = listGroupTours(db).find((g) => g.id === tourId);
    if (!tour) throw new Error('الرحلة الجماعية المحددة غير موجودة');
  }

  db.prepare('UPDATE bookings SET group_tour_id = ?, room_label = ?, room_type = ? WHERE id = ?').run(
    tourId,
    input.roomLabel?.trim() || null,
    input.roomType || null,
    booking.id
  );

  recordAuditLog(db, {
    action: 'ASSIGN_GROUP_ROOM',
    entityType: 'BOOKING',
    entityId: booking.id,
    actorName: input.actorName,
    details: tourId
      ? `ربط الحجز ${booking.bookingNumber} بالرحلة الجماعية #${tourId} (${input.roomLabel || 'غرفة افتراضية'})`
      : `فك ارتباط الحجز ${booking.bookingNumber} من الرحلة الجماعية`,
  });

  return getBookingById(db, booking.id)!;
}

// =========================================================================
// Administrative Approval Requests Workflow
// =========================================================================
export function listApprovalRequests(db: DatabaseSync): ApprovalRequest[] {
  const rows = db.prepare('SELECT * FROM approval_requests ORDER BY id DESC').all();
  return rows.map((r) => ({
    id: Number(r.id),
    requestNumber: String(r.request_number),
    requestType: String(r.request_type) as ApprovalRequestType,
    entityType: String(r.entity_type),
    entityId: r.entity_id !== null && r.entity_id !== undefined ? Number(r.entity_id) : null,
    requestedByUserId: r.requested_by_user_id !== null && r.requested_by_user_id !== undefined ? Number(r.requested_by_user_id) : null,
    requestedByName: String(r.requested_by_name),
    amountMinor: Number(r.amount_minor || 0),
    reason: String(r.reason),
    payloadJson: r.payload_json ? String(r.payload_json) : null,
    status: String(r.status) as ApprovalRequestStatus,
    reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    reviewNotes: r.review_notes ? String(r.review_notes) : null,
    createdAt: String(r.created_at),
  }));
}

export function createApprovalRequest(
  db: DatabaseSync,
  input: {
    requestType: ApprovalRequestType;
    entityType: string;
    entityId?: number | null;
    requestedByUserId?: number | null;
    requestedByName: string;
    amountMinor: number;
    reason: string;
    payload?: Record<string, unknown> | null;
  }
): ApprovalRequest {
  if (!['BOOKING_CANCEL', 'HIGH_DISCOUNT', 'HIGH_OPEX', 'CREDIT_NOTE'].includes(input.requestType)) {
    throw new Error('نوع طلب الموافقة غير صالح');
  }
  const reason = (input.reason || '').trim();
  if (!reason) throw new Error('سبب طلب الموافقة الإدارية مطلوب');

  const id = runInTransaction(db, () => {
    const normalizedEntityId = input.entityId ? Number(input.entityId) : null;
    const normalizedEntityType = input.entityType || 'SYSTEM';
    if (normalizedEntityId !== null) {
      const duplicate = db
        .prepare(
          `SELECT request_number FROM approval_requests
           WHERE request_type = ? AND entity_type = ? AND entity_id = ? AND status = 'PENDING'`
        )
        .get(input.requestType, normalizedEntityType, normalizedEntityId) as
        | { request_number: string }
        | undefined;
      if (duplicate) {
        throw new Error(`يوجد طلب موافقة معلق بالفعل برقم ${duplicate.request_number} لنفس المعاملة`);
      }
    }

    const requestNumber = nextSequenceNumber(db, 'approval_requests', 'APR');
    const res = db
      .prepare(
        `INSERT INTO approval_requests (
          request_number, request_type, entity_type, entity_id,
          requested_by_user_id, requested_by_name, amount_minor, reason, payload_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`
      )
      .run(
        requestNumber,
        input.requestType,
        normalizedEntityType,
        normalizedEntityId,
        input.requestedByUserId && input.requestedByUserId > 0 ? Number(input.requestedByUserId) : null,
        input.requestedByName || 'موظف',
        Math.max(0, Math.round(Number(input.amountMinor || 0))),
        reason,
        input.payload ? JSON.stringify(input.payload) : null
      );
    const newId = Number(res.lastInsertRowid);
    recordAuditLog(db, {
      action: 'CREATE_APPROVAL_REQUEST',
      entityType: 'APPROVAL_REQUEST',
      entityId: newId,
      actorName: input.requestedByName,
      details: `تقديم طلب موافقة ${requestNumber} (${input.requestType}): ${reason}`,
    });
    return newId;
  });

  return listApprovalRequests(db).find((a) => a.id === id)!;
}

export function reviewApprovalRequest(
  db: DatabaseSync,
  approvalId: number,
  input: {
    decision: 'APPROVED' | 'REJECTED';
    reviewNotes?: string | null;
    reviewerName: string;
  }
): { approval: ApprovalRequest; executedEntity?: unknown } {
  const executedEntity = runInTransaction(db, () => {
    const existing = listApprovalRequests(db).find((a) => a.id === approvalId);
    if (!existing) throw new Error('طلب الموافقة غير موجود');
    if (existing.status !== 'PENDING') {
      throw new Error('تمت مراجعة هذا الطلب مسبقاً');
    }

    const updRes = db
      .prepare(
        `UPDATE approval_requests
         SET status = ?, reviewed_by_name = ?, reviewed_at = datetime('now'), review_notes = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(input.decision, input.reviewerName, input.reviewNotes?.trim() || null, approvalId);
    if (Number(updRes.changes) !== 1) {
      throw new Error('تعذر تحديث حالة الطلب — ربما تمت معالجته في عملية متزامنة أخرى');
    }

    let createdOrUpdated: unknown = undefined;
    if (input.decision === 'APPROVED') {
      let payload: Record<string, any> = {};
      if (existing.payloadJson) {
        try {
          payload = JSON.parse(existing.payloadJson) as Record<string, any>;
        } catch {
          payload = {};
        }
      }

      if (existing.requestType === 'HIGH_OPEX' && payload.description) {
        createdOrUpdated = createOperatingExpense(db, {
          expenseDate: String(payload.expenseDate || new Date().toISOString().slice(0, 10)),
          category: String(payload.category || 'مصروف تشغيلي'),
          expenseAccountCode: String(payload.expenseAccountCode || '5202'),
          paymentAccountCode: String(payload.paymentAccountCode || '1102'),
          vendorName: payload.vendorName ? String(payload.vendorName) : null,
          currencyCode: payload.currencyCode ? String(payload.currencyCode) : undefined,
          exchangeRate: payload.exchangeRate !== undefined ? Number(payload.exchangeRate) : undefined,
          foreignAmountMinor: payload.foreignAmountMinor !== undefined ? Number(payload.foreignAmountMinor) : undefined,
          amountMinor: Number(payload.amountMinor || existing.amountMinor),
          description: String(payload.description),
          actorName: `${input.reviewerName} (موافقة ${existing.requestNumber})`,
        });
      } else if (existing.requestType === 'BOOKING_CANCEL' && existing.entityId) {
        createdOrUpdated = cancelBooking(
          db,
          existing.entityId,
          `${input.reviewerName} (موافقة ${existing.requestNumber})`,
          {
            penaltyMinor: Number(payload.penaltyMinor || 0),
            refundMinor: Number(payload.refundMinor || 0),
            refundAccountCode: String(payload.refundAccountCode || '1102'),
          }
        );
      } else if (existing.requestType === 'CREDIT_NOTE' && existing.entityId) {
        createdOrUpdated = issueBookingCreditNote(db, existing.entityId, {
          amountMinor: Number(payload.amountMinor || existing.amountMinor),
          reason: payload.reason ? String(payload.reason) : existing.reason,
          actorName: `${input.reviewerName} (موافقة ${existing.requestNumber})`,
        });
      } else if (existing.requestType === 'HIGH_DISCOUNT' && Array.isArray(payload.items)) {
        createdOrUpdated = createInvoice(db, {
          invoiceType: payload.invoiceType || 'SALE',
          paymentMethod: payload.paymentMethod || 'CASH',
          partyId: Number(payload.partyId),
          bookingId: payload.bookingId ? Number(payload.bookingId) : null,
          invoiceDate: String(payload.invoiceDate || new Date().toISOString().slice(0, 10)),
          dueDate: payload.dueDate ? String(payload.dueDate) : null,
          currencyCode: payload.currencyCode,
          exchangeRate: payload.exchangeRate,
          notes: payload.notes || null,
          queueWhatsApp: Boolean(payload.queueWhatsApp),
          allowCreditOverride: true,
          items: payload.items,
          actorName: `${input.reviewerName} (موافقة ${existing.requestNumber})`,
        });
      }
    }

    recordAuditLog(db, {
      action: input.decision === 'APPROVED' ? 'APPROVE_REQUEST' : 'REJECT_REQUEST',
      entityType: 'APPROVAL_REQUEST',
      entityId: approvalId,
      actorName: input.reviewerName,
      details: `${input.decision === 'APPROVED' ? 'اعتماد' : 'رفض'} الطلب الإداري ${existing.requestNumber}${input.reviewNotes ? ` — ${input.reviewNotes}` : ''}`,
    });

    return createdOrUpdated;
  });

  return {
    approval: listApprovalRequests(db).find((a) => a.id === approvalId)!,
    executedEntity,
  };
}

// =========================================================================
// Public Read-Only Customer Self-Service Portal (Strictly Sanitized)
// =========================================================================
export function getOrCreateBookingPortalToken(
  db: DatabaseSync,
  bookingId: number,
  optionsOrActor?: string | { actorName?: string | null; regenerate?: boolean } | null
): { portalToken: string; expiresAt: string | null } {
  const actorName = typeof optionsOrActor === 'string' ? optionsOrActor : optionsOrActor?.actorName;
  const regenerate = typeof optionsOrActor === 'object' && Boolean(optionsOrActor?.regenerate);

  const row = db
    .prepare('SELECT id, booking_number, travel_date, portal_token, portal_token_expires_at FROM bookings WHERE id = ?')
    .get(bookingId) as
    | {
        id: number;
        booking_number: string;
        travel_date: string | null;
        portal_token: string | null;
        portal_token_expires_at: string | null;
      }
    | undefined;
  if (!row) throw new Error('الحجز غير موجود');

  const isExpired =
    row.portal_token_expires_at !== null &&
    Number.isFinite(Date.parse(row.portal_token_expires_at)) &&
    Date.now() > Date.parse(row.portal_token_expires_at);

  if (!regenerate && !isExpired && row.portal_token && row.portal_token.trim().length >= 16) {
    return {
      portalToken: row.portal_token.trim(),
      expiresAt: row.portal_token_expires_at,
    };
  }

  const token = crypto.randomBytes(18).toString('base64url');
  const expiresAt = computeDefaultPortalExpiryIso(row.travel_date);
  db.prepare('UPDATE bookings SET portal_token = ?, portal_token_expires_at = ? WHERE id = ?').run(
    token,
    expiresAt,
    bookingId
  );
  recordAuditLog(db, {
    action: regenerate ? 'REGENERATE_PORTAL_TOKEN' : 'GENERATE_PORTAL_TOKEN',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `${regenerate ? 'إعادة توليد' : 'توليد'} رابط متابعة المسافر للحجز ${row.booking_number}`,
  });
  return { portalToken: token, expiresAt };
}

export function revokeBookingPortalToken(
  db: DatabaseSync,
  bookingId: number,
  actorName?: string | null
): { revoked: boolean } {
  const row = db.prepare('SELECT id, booking_number FROM bookings WHERE id = ?').get(bookingId) as
    | { id: number; booking_number: string }
    | undefined;
  if (!row) throw new Error('الحجز غير موجود');
  db.prepare('UPDATE bookings SET portal_token = NULL, portal_token_expires_at = NULL WHERE id = ?').run(bookingId);
  recordAuditLog(db, {
    action: 'REVOKE_PORTAL_TOKEN',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `تعطيل وإلغاء رابط بوابة المسافر للحجز ${row.booking_number}`,
  });
  return { revoked: true };
}

function maskPassportNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (clean.length <= 4) return clean;
  return `${'*'.repeat(Math.max(2, clean.length - 4))}${clean.slice(-4)}`;
}

export function getPublicBookingPortalByToken(
  db: DatabaseSync,
  token: string
): PublicCustomerPortalPayload | null {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 16) return null;

  const r = db
    .prepare(
      `SELECT b.id, b.booking_number, b.service_type, b.status, b.title, b.destination,
              b.travel_date, b.return_date, b.pnr_reference, b.carrier_or_hotel, b.visa_stage,
              b.selling_currency, b.selling_exchange_rate, b.total_selling_minor,
              b.total_selling_foreign_minor, b.paid_amount_minor, b.customer_notes, b.portal_token_expires_at,
              c.name AS customer_name
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       WHERE b.portal_token = ?`
    )
    .get(cleanToken) as Record<string, unknown> | undefined;

  if (!r) return null;
  if (r.portal_token_expires_at && typeof r.portal_token_expires_at === 'string') {
    const expMs = Date.parse(r.portal_token_expires_at);
    if (Number.isFinite(expMs) && Date.now() > expMs) {
      return null;
    }
  }

  const bookingId = Number(r.id);
  const settings = getAppSettings(db);
  const baseCurrency = settings.currencyCode || 'USD';
  const sellingCurrency = r.selling_currency ? String(r.selling_currency) : baseCurrency;
  const rate = Number(r.selling_exchange_rate || 1) || 1;

  const totalSellingMinor = Number(r.total_selling_minor || 0);
  const paidAmountMinor = Number(r.paid_amount_minor || 0);
  const totalSellingForeignMinor = Number(r.total_selling_foreign_minor || 0);

  const totalSellingDisplayMinor =
    sellingCurrency !== baseCurrency && totalSellingForeignMinor > 0
      ? totalSellingForeignMinor
      : totalSellingMinor;
  const paidDisplayMinor =
    sellingCurrency !== baseCurrency && totalSellingForeignMinor > 0 && rate > 0
      ? Math.min(totalSellingDisplayMinor, Math.round(paidAmountMinor / rate))
      : paidAmountMinor;
  const remainingDisplayMinor = Math.max(0, totalSellingDisplayMinor - paidDisplayMinor);

  const itemRows = db
    .prepare(
      `SELECT id, service_type, title, destination, start_date, end_date, reference_code, provider_name, details_json
       FROM booking_service_items
       WHERE booking_id = ?
       ORDER BY sort_order ASC, id ASC`
    )
    .all(bookingId);

  const paxRows = db
    .prepare('SELECT full_name, passport_number, nationality FROM booking_passengers WHERE booking_id = ? ORDER BY id ASC')
    .all(bookingId);

  const attRows = db
    .prepare(
      `SELECT id, file_name, mime_type, size_bytes
       FROM booking_attachments
       WHERE booking_id = ? AND is_customer_visible = 1
       ORDER BY id DESC`
    )
    .all(bookingId);

  return {
    companyName: settings.companyName,
    brandTitle: settings.brandTitle,
    companySlogan: settings.companySlogan,
    logoDataUrl: settings.logoDataUrl,
    stampDataUrl: settings.stampDataUrl,
    companyPhone: settings.companyPhone,
    companyEmail: settings.companyEmail,
    companyAddress: settings.companyAddress,
    licenseNumber: settings.licenseNumber,
    taxNumber: settings.taxNumber,
    printFooterNote: settings.printFooterNote,
    printDesign: settings.printDesign,
    bookingNumber: String(r.booking_number),
    status: String(r.status) as BookingStatus,
    serviceType: String(r.service_type) as BookingServiceType,
    title: String(r.title),
    destination: String(r.destination),
    travelDate: String(r.travel_date),
    returnDate: r.return_date ? String(r.return_date) : null,
    pnrReference: r.pnr_reference ? String(r.pnr_reference) : null,
    carrierOrHotel: r.carrier_or_hotel ? String(r.carrier_or_hotel) : null,
    visaStage: r.visa_stage ? (String(r.visa_stage) as VisaStage) : null,
    customerName: String(r.customer_name),
    sellingCurrency,
    totalSellingDisplayMinor,
    paidDisplayMinor,
    remainingDisplayMinor,
    serviceItems: itemRows.map((it) => {
      let details: BookingServiceDetails | null = null;
      if (it.details_json && typeof it.details_json === 'string') {
        try {
          details = JSON.parse(it.details_json) as BookingServiceDetails;
        } catch {
          details = null;
        }
      }
      return {
        id: Number(it.id),
        serviceType: String(it.service_type) as BookingServiceType,
        title: String(it.title),
        destination: String(it.destination),
        startDate: String(it.start_date),
        endDate: it.end_date ? String(it.end_date) : null,
        referenceCode: it.reference_code ? String(it.reference_code) : null,
        providerName: it.provider_name ? String(it.provider_name) : null,
        details,
      };
    }),
    passengers: paxRows.map((p) => ({
      fullName: String(p.full_name),
      passportNumberMasked: maskPassportNumber(p.passport_number ? String(p.passport_number) : null),
      nationality: p.nationality ? String(p.nationality) : null,
    })),
    attachments: attRows.map((a) => ({
      id: Number(a.id),
      fileName: String(a.file_name),
      mimeType: String(a.mime_type),
      sizeBytes: Number(a.size_bytes),
    })),
    notes: r.customer_notes ? String(r.customer_notes) : null,
    portalExpiresAt: r.portal_token_expires_at ? String(r.portal_token_expires_at) : null,
  };
}

export function getPublicPortalAttachmentContent(
  db: DatabaseSync,
  token: string,
  attachmentId: number
): { attachment: BookingAttachment; filePath: string } {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 16) throw new Error('رابط البوابة غير صالح');
  const bookingRow = db
    .prepare('SELECT id, portal_token_expires_at FROM bookings WHERE portal_token = ?')
    .get(cleanToken) as { id: number; portal_token_expires_at: string | null } | undefined;
  if (!bookingRow) throw new Error('الحجز غير موجود');
  if (bookingRow.portal_token_expires_at) {
    const expMs = Date.parse(bookingRow.portal_token_expires_at);
    if (Number.isFinite(expMs) && Date.now() > expMs) {
      throw new Error('رابط بوابة المسافر منتهي الصلاحية');
    }
  }

  const result = getBookingAttachmentContent(db, attachmentId);
  if (result.attachment.bookingId !== Number(bookingRow.id)) {
    throw new Error('المرفق لا ينتمي لهذا الحجز');
  }
  if (!result.attachment.isCustomerVisible) {
    throw new Error('هذا المرفق غير متاح للعرض في بوابة العميل');
  }
  return result;
}

// =========================================================================
// Role Scoping Helpers for Quotations, Group Tours & Supplier Refunds
// =========================================================================
export function filterQuotationsForUser(
  quotations: Quotation[],
  userRole: UserRole,
  userId: number,
  settings: AppSettings
): Quotation[] {
  let list = quotations;
  if (userRole === 'AGENT' && settings.restrictAgentToOwnBookings) {
    list = list.filter((q) => q.agentUserId === userId || q.agentUserId === null);
  }
  if (userRole === 'AGENT' && settings.hideCostAndProfitForAgents) {
    list = list.map((q) => ({
      ...q,
      totalCostMinor: 0,
      serviceItems: (q.serviceItems || []).map((it) => ({
        ...it,
        costForeignMinor: 0,
        costMinor: 0,
      })),
    }));
  }
  return list;
}

export function filterGroupToursForUser(
  tours: GroupTour[],
  userRole: UserRole,
  settings: AppSettings
): GroupTour[] {
  if (userRole === 'AGENT' && settings.hideCostAndProfitForAgents) {
    return tours.map((t) => ({ ...t, packageCostMinor: 0 }));
  }
  return tours;
}

export function filterSupplierRefundsForUser(
  claims: SupplierRefundClaim[],
  userRole: UserRole,
  userId: number,
  settings: AppSettings,
  accessibleBookingIds: Set<number>
): SupplierRefundClaim[] {
  let list = claims;
  if (userRole === 'AGENT' && settings.restrictAgentToOwnBookings && userId > 0) {
    list = list.filter((c) => accessibleBookingIds.has(c.bookingId));
  }
  return list;
}

// =========================================================================
// VAT Period Settlement & Fiscal Year-End Closing
// =========================================================================
export function settleVatPeriod(
  db: DatabaseSync,
  input: {
    settlementDate: string;
    fromDate?: string | null;
    toDate?: string | null;
    outputVatMinor: number;
    inputVatMinor: number;
    paymentAccountCode?: string;
    notes?: string | null;
    actorName?: string | null;
  }
): { journalEntryId: number; netVatMinor: number } {
  const entryDate = (input.settlementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertFiscalPeriodOpen(db, entryDate);

  const outputVatMinor = Math.max(0, Math.round(Number(input.outputVatMinor || 0)));
  const inputVatMinor = Math.max(0, Math.round(Number(input.inputVatMinor || 0)));
  const netVatMinor = outputVatMinor - inputVatMinor;

  if (outputVatMinor === 0 && inputVatMinor === 0) {
    throw new Error('لا توجد ضريبة مخرجات أو مدخلات مستحقة للتسوية في هذه الفترة');
  }

  const outputAcc = getAccountByCode(db, '2201');
  const inputAcc = getAccountByCode(db, '2202');
  const vatSettlementAcc = getAccountByCode(db, '2203');
  const paymentAcc = input.paymentAccountCode
    ? getAccountByCode(db, input.paymentAccountCode)
    : vatSettlementAcc;

  if (input.paymentAccountCode && !paymentAcc.code.startsWith('110') && paymentAcc.code !== '2203') {
    throw new Error('حساب التسوية الضريبية يجب أن يكون صندوقاً/بنكاً (110*) أو حساب التسوية (2203)');
  }

  const lines: Array<{ accountId: number; debitMinor: number; creditMinor: number; memo: string }> = [];
  if (outputVatMinor > 0) {
    lines.push({
      accountId: outputAcc.id,
      debitMinor: outputVatMinor,
      creditMinor: 0,
      memo: 'إقفال ضريبة المخرجات (VAT Output)',
    });
  }
  if (inputVatMinor > 0) {
    lines.push({
      accountId: inputAcc.id,
      debitMinor: 0,
      creditMinor: inputVatMinor,
      memo: 'إقفال ضريبة المدخلات القابلة للاسترداد (VAT Input)',
    });
  }
  if (netVatMinor > 0) {
    lines.push({
      accountId: paymentAcc.id,
      debitMinor: 0,
      creditMinor: netVatMinor,
      memo: paymentAcc.code === '2203' ? 'صافي ضريبة مستحقة للهيئة' : 'سداد صافي الضريبة المستحقة',
    });
  } else if (netVatMinor < 0) {
    lines.push({
      accountId: vatSettlementAcc.id,
      debitMinor: Math.abs(netVatMinor),
      creditMinor: 0,
      memo: 'رصيد ضريبي دائن/مسترد من الهيئة',
    });
  }

  const settings = getAppSettings(db);
  const periodLabel = input.fromDate && input.toDate ? `${input.fromDate} → ${input.toDate}` : `حتى ${entryDate}`;

  const jeId = runInTransaction(db, () => {
    const id = insertJournalEntryInternal(db, {
      entryDate,
      description: `إقرار وتسوية ضريبة القيمة المضافة (${periodLabel})${input.notes ? ` — ${input.notes}` : ''}`,
      referenceType: 'VAT_SETTLEMENT',
      referenceId: null,
      lines,
    });
    recordAuditLog(db, {
      action: 'VAT_SETTLEMENT',
      entityType: 'JOURNAL_ENTRY',
      entityId: id,
      actorName: input.actorName,
      details: `تسوية ضريبة الفترة (${periodLabel}) — الصافي ${formatMoney(netVatMinor, settings.currencyCode)}`,
    });
    return id;
  });

  return { journalEntryId: jeId, netVatMinor };
}

export function closeFiscalYear(
  db: DatabaseSync,
  closingDate: string,
  actorName?: string | null
): { journalEntryId: number; netProfitMinor: number; lockedUntil: string } {
  const cleanDate = (closingDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('تاريخ إقفال السنة المالية غير صالح (YYYY-MM-DD)');
  }
  assertFiscalPeriodOpen(db, cleanDate);

  const accounts = listAccounts(db);
  const entries = listJournalEntries(db).filter((e) => e.entryDate <= cleanDate);

  const balances = new Map<number, number>();
  for (const acc of accounts) {
    balances.set(acc.id, 0);
  }
  for (const e of entries) {
    for (const ln of e.lines) {
      balances.set(ln.accountId, (balances.get(ln.accountId) || 0) + ln.debitMinor - ln.creditMinor);
    }
  }

  const lines: Array<{ accountId: number; debitMinor: number; creditMinor: number; memo: string }> = [];
  let totalClosedCreditMinusDebit = 0; // positive = Net Profit

  for (const acc of accounts) {
    if (acc.accountType !== 'REVENUE' && acc.accountType !== 'EXPENSE') continue;
    const rawNet = balances.get(acc.id) || 0; // debit - credit
    if (rawNet === 0) continue;

    if (rawNet > 0) {
      // Debit balance -> credit to zero out
      lines.push({
        accountId: acc.id,
        debitMinor: 0,
        creditMinor: rawNet,
        memo: `إقفال نهاية السنة لحساب ${acc.code} (${acc.name})`,
      });
      totalClosedCreditMinusDebit -= rawNet;
    } else {
      // Credit balance -> debit to zero out
      const absBal = Math.abs(rawNet);
      lines.push({
        accountId: acc.id,
        debitMinor: absBal,
        creditMinor: 0,
        memo: `إقفال نهاية السنة لحساب ${acc.code} (${acc.name})`,
      });
      totalClosedCreditMinusDebit += absBal;
    }
  }

  if (lines.length === 0) {
    throw new Error('لا توجد أرصدة إيرادات أو مصروفات مفتوحة حتى هذا التاريخ للإقفال');
  }

  const retainedAcc = getAccountByCode(db, '3201');
  if (totalClosedCreditMinusDebit > 0) {
    lines.push({
      accountId: retainedAcc.id,
      debitMinor: 0,
      creditMinor: totalClosedCreditMinusDebit,
      memo: `ترحيل صافي ربح السنة المالية إلى الأرباح المبقاة (${cleanDate})`,
    });
  } else if (totalClosedCreditMinusDebit < 0) {
    lines.push({
      accountId: retainedAcc.id,
      debitMinor: Math.abs(totalClosedCreditMinusDebit),
      creditMinor: 0,
      memo: `ترحيل صافي خسارة السنة المالية إلى الأرباح المبقاة (${cleanDate})`,
    });
  }

  const settings = getAppSettings(db);
  const jeId = runInTransaction(db, () => {
    const id = insertJournalEntryInternal(db, {
      entryDate: cleanDate,
      description: `قيد إقفال السنة المالية حتى تاريخ ${cleanDate}`,
      referenceType: 'YEAR_END_CLOSING',
      referenceId: null,
      lines,
    });
    setSetting(db, 'fiscal_lock_date', cleanDate);
    recordAuditLog(db, {
      action: 'YEAR_END_CLOSE',
      entityType: 'JOURNAL_ENTRY',
      entityId: id,
      actorName,
      details: `إقفال السنة المالية حتى ${cleanDate} وقفل الفترة — صافي النتيجة: ${formatMoney(totalClosedCreditMinusDebit, settings.currencyCode)}`,
    });
    return id;
  });

  return {
    journalEntryId: jeId,
    netProfitMinor: totalClosedCreditMinusDebit,
    lockedUntil: cleanDate,
  };
}

// =========================================================================
// Internal Treasury & Currency Transfers
// =========================================================================
export function listTreasuryTransfers(db: DatabaseSync): TreasuryTransfer[] {
  const rows = db
    .prepare(
      `SELECT tt.*, fa.name AS from_account_name, ta.name AS to_account_name
       FROM treasury_transfers tt
       LEFT JOIN accounts fa ON fa.code = tt.from_account_code
       LEFT JOIN accounts ta ON ta.code = tt.to_account_code
       ORDER BY tt.transfer_date DESC, tt.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    transferNumber: String(r.transfer_number),
    transferDate: String(r.transfer_date),
    fromAccountCode: String(r.from_account_code),
    fromAccountName: r.from_account_name ? String(r.from_account_name) : undefined,
    toAccountCode: String(r.to_account_code),
    toAccountName: r.to_account_name ? String(r.to_account_name) : undefined,
    amountMinor: Number(r.amount_minor || 0),
    feeMinor: Number(r.fee_minor || 0),
    notes: r.notes ? String(r.notes) : null,
    journalEntryId: r.journal_entry_id !== null && r.journal_entry_id !== undefined ? Number(r.journal_entry_id) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createTreasuryTransfer(
  db: DatabaseSync,
  input: {
    transferDate: string;
    fromAccountCode: string;
    toAccountCode: string;
    amountMinor: number;
    feeMinor?: number;
    notes?: string | null;
    actorName?: string | null;
  }
): TreasuryTransfer {
  const transferDate = (input.transferDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const fromAcc = getAccountByCode(db, input.fromAccountCode);
  const toAcc = getAccountByCode(db, input.toAccountCode);
  if (!fromAcc.code.startsWith('110') || !toAcc.code.startsWith('110')) {
    throw new Error('يجب أن يكون حسابا التحويل من الصناديق أو البنوك (110*)');
  }
  if (fromAcc.code === toAcc.code) {
    throw new Error('لا يمكن التحويل من الحساب إلى نفسه');
  }

  const amountMinor = Math.round(Number(input.amountMinor || 0));
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new Error('قيمة التحويل يجب أن تكون أكبر من صفر');
  }
  const feeMinor = Math.max(0, Math.round(Number(input.feeMinor || 0)));

  const settings = getAppSettings(db);
  const transferId = runInTransaction(db, () => {
    const transferNumber = nextSequenceNumber(db, 'treasury_transfers', 'TRF');
    const lines =
      feeMinor === 0
        ? buildTreasuryTransferJournalLines({
            fromAccountId: fromAcc.id,
            toAccountId: toAcc.id,
            amountMinor,
            transferNumber,
            notes: input.notes,
          })
        : [
            {
              accountId: toAcc.id,
              debitMinor: amountMinor,
              creditMinor: 0,
              memo: `تحويل وارد ${transferNumber} من ${fromAcc.name}`,
            },
            {
              accountId: getAccountByCode(db, '5205').id,
              debitMinor: feeMinor,
              creditMinor: 0,
              memo: `عمولة تحويل بنكي ${transferNumber}`,
            },
            {
              accountId: fromAcc.id,
              debitMinor: 0,
              creditMinor: amountMinor + feeMinor,
              memo: `تحويل صادر ${transferNumber} إلى ${toAcc.name}`,
            },
          ];

    const jeId = insertJournalEntryInternal(db, {
      entryDate: transferDate,
      description: `تحويل نقدي/بنكي ${transferNumber}: من ${fromAcc.name} إلى ${toAcc.name}`,
      referenceType: 'TREASURY_TRANSFER',
      referenceId: null,
      lines,
    });

    const res = db
      .prepare(
        `INSERT INTO treasury_transfers (
          transfer_number, transfer_date, from_account_code, to_account_code,
          amount_minor, fee_minor, notes, journal_entry_id, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        transferNumber,
        transferDate,
        fromAcc.code,
        toAcc.code,
        amountMinor,
        feeMinor,
        input.notes?.trim() || null,
        jeId,
        input.actorName || 'المحاسب'
      );

    const newId = Number(res.lastInsertRowid);
    db.prepare('UPDATE journal_entries SET reference_id = ? WHERE id = ?').run(newId, jeId);

    recordAuditLog(db, {
      action: 'CREATE_TREASURY_TRANSFER',
      entityType: 'TREASURY_TRANSFER',
      entityId: newId,
      actorName: input.actorName,
      details: `تحويل ${transferNumber} بمبلغ ${formatMoney(amountMinor, settings.currencyCode)} من ${fromAcc.name} إلى ${toAcc.name}`,
    });
    return newId;
  });

  return listTreasuryTransfers(db).find((t) => t.id === transferId)!;
}

// =========================================================================
// IATA / BSP Ticket Ledger & Batch Settlement
// =========================================================================
export function listBspTickets(db: DatabaseSync): BspTicket[] {
  const rows = db
    .prepare(
      `SELECT bt.*, b.booking_number, s.name AS supplier_name, c.name AS customer_name
       FROM bsp_tickets bt
       LEFT JOIN bookings b ON b.id = bt.booking_id
       LEFT JOIN parties s ON s.id = bt.supplier_id
       LEFT JOIN parties c ON c.id = bt.customer_id
       ORDER BY bt.issue_date DESC, bt.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    ticketNumber: String(r.ticket_number),
    bookingId: r.booking_id !== null && r.booking_id !== undefined ? Number(r.booking_id) : null,
    bookingNumber: r.booking_number ? String(r.booking_number) : null,
    supplierId: r.supplier_id !== null && r.supplier_id !== undefined ? Number(r.supplier_id) : null,
    supplierName: r.supplier_name ? String(r.supplier_name) : null,
    customerId: r.customer_id !== null && r.customer_id !== undefined ? Number(r.customer_id) : null,
    customerName: r.customer_name ? String(r.customer_name) : null,
    airlineCode: String(r.airline_code),
    passengerName: String(r.passenger_name),
    pnrReference: r.pnr_reference ? String(r.pnr_reference) : null,
    issueDate: String(r.issue_date),
    baseFareMinor: Number(r.base_fare_minor || 0),
    taxesMinor: Number(r.taxes_minor || 0),
    commissionMinor: Number(r.commission_minor || 0),
    netPayableMinor: Number(r.net_payable_minor || 0),
    sellingMinor: Number(r.selling_minor || 0),
    status: String(r.status) as BspTicketStatus,
    bspCycleRef: r.bsp_cycle_ref ? String(r.bsp_cycle_ref) : null,
    settledDate: r.settled_date ? String(r.settled_date) : null,
    settlementJournalEntryId:
      r.settlement_journal_entry_id !== null && r.settlement_journal_entry_id !== undefined
        ? Number(r.settlement_journal_entry_id)
        : null,
    notes: r.notes ? String(r.notes) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createBspTicket(
  db: DatabaseSync,
  input: {
    ticketNumber: string;
    bookingId?: number | null;
    supplierId?: number | null;
    customerId?: number | null;
    airlineCode: string;
    passengerName: string;
    pnrReference?: string | null;
    issueDate: string;
    baseFareMinor: number;
    taxesMinor?: number;
    commissionMinor?: number;
    sellingMinor?: number;
    notes?: string | null;
    actorName?: string | null;
  }
): BspTicket {
  const ticketNumber = (input.ticketNumber || '').trim().toUpperCase();
  const airlineCode = (input.airlineCode || '').trim().toUpperCase();
  const passengerName = (input.passengerName || '').trim();
  if (!ticketNumber || !airlineCode || !passengerName) {
    throw new Error('رقم التذكرة ورمز شركة الطيران واسم المسافر حقول مطلوبة');
  }
  const baseFareMinor = Math.max(0, Math.round(Number(input.baseFareMinor || 0)));
  const taxesMinor = Math.max(0, Math.round(Number(input.taxesMinor || 0)));
  const commissionMinor = Math.max(0, Math.round(Number(input.commissionMinor || 0)));
  const netPayableMinor = Math.max(0, baseFareMinor + taxesMinor - commissionMinor);
  const sellingMinor = Math.max(0, Math.round(Number(input.sellingMinor ?? netPayableMinor)));
  const issueDate = (input.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  let bookingCustomerId = input.customerId ? Number(input.customerId) : null;
  let bookingSupplierId = input.supplierId ? Number(input.supplierId) : null;
  if (input.bookingId) {
    const bk = getBookingById(db, Number(input.bookingId));
    if (bk) {
      bookingCustomerId = bookingCustomerId ?? bk.customerId;
      bookingSupplierId = bookingSupplierId ?? bk.supplierId;
    }
  }

  try {
    const res = db
      .prepare(
        `INSERT INTO bsp_tickets (
          ticket_number, booking_id, supplier_id, customer_id, airline_code, passenger_name,
          pnr_reference, issue_date, base_fare_minor, taxes_minor, commission_minor,
          net_payable_minor, selling_minor, status, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?, ?)`
      )
      .run(
        ticketNumber,
        input.bookingId ? Number(input.bookingId) : null,
        bookingSupplierId,
        bookingCustomerId,
        airlineCode,
        passengerName,
        input.pnrReference?.trim() || null,
        issueDate,
        baseFareMinor,
        taxesMinor,
        commissionMinor,
        netPayableMinor,
        sellingMinor,
        input.notes?.trim() || null,
        input.actorName || 'النظام'
      );
    const id = Number(res.lastInsertRowid);
    recordAuditLog(db, {
      action: 'CREATE_BSP_TICKET',
      entityType: 'BSP_TICKET',
      entityId: id,
      actorName: input.actorName,
      details: `تسجيل تذكرة BSP ${ticketNumber} (${airlineCode}) للمسافر ${passengerName}`,
    });
    return listBspTickets(db).find((t) => t.id === id)!;
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      throw new Error(`رقم التذكرة ${ticketNumber} مسجل مسبقاً في السجل`);
    }
    throw err;
  }
}

export function updateBspTicketStatus(
  db: DatabaseSync,
  ticketId: number,
  status: BspTicketStatus,
  actorName?: string | null
): BspTicket {
  const existing = listBspTickets(db).find((t) => t.id === ticketId);
  if (!existing) throw new Error('التذكرة غير موجودة');
  if (existing.status === 'SETTLED') {
    throw new Error('تمت تسوية هذه التذكرة في كشف BSP بالفعل');
  }
  if (!['ISSUED', 'VOID', 'REFUNDED', 'REISSUED'].includes(status)) {
    throw new Error('استخدم زر التسوية الجماعية لإقفال التذاكر في كشف BSP');
  }
  db.prepare('UPDATE bsp_tickets SET status = ? WHERE id = ?').run(status, ticketId);
  recordAuditLog(db, {
    action: 'UPDATE_BSP_TICKET',
    entityType: 'BSP_TICKET',
    entityId: ticketId,
    actorName,
    details: `تحديث حالة تذكرة BSP ${existing.ticketNumber} إلى ${status}`,
  });
  return listBspTickets(db).find((t) => t.id === ticketId)!;
}

export function settleBspTickets(
  db: DatabaseSync,
  input: {
    ticketIds: number[];
    settlementDate: string;
    paymentAccountCode: string;
    bspCycleRef?: string | null;
    actorName?: string | null;
  }
): { settledCount: number; totalPayableMinor: number; journalEntryId: number } {
  const ids = Array.from(new Set((input.ticketIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0)));
  if (ids.length === 0) throw new Error('يرجى تحديد تذكرة واحدة على الأقل للتسوية');

  const settlementDate = (input.settlementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const payAcc = getAccountByCode(db, input.paymentAccountCode || '1102');
  if (!payAcc.code.startsWith('110')) {
    throw new Error('حساب السداد يجب أن يكون صندوقاً أو بنكاً (110*)');
  }

  const allTickets = listBspTickets(db);
  const selected = allTickets.filter((t) => ids.includes(t.id));
  if (selected.length !== ids.length) throw new Error('بعض التذاكر المحددة غير موجودة');
  const invalid = selected.find((t) => t.status !== 'ISSUED' && t.status !== 'REISSUED');
  if (invalid) {
    throw new Error(`التذكرة ${invalid.ticketNumber} ليست قابلة للتسوية (الحالة: ${invalid.status})`);
  }

  const partyAccountBySupplier = new Map<number, number>();
  const parties = listParties(db);
  for (const p of parties) {
    if (p.accountId) partyAccountBySupplier.set(p.id, p.accountId);
  }
  const fallbackApAcc = getAccountByCode(db, '2101');

  const totalByAccount = new Map<number, number>();
  let totalPayableMinor = 0;
  for (const tk of selected) {
    if (tk.netPayableMinor <= 0) continue;
    const apAccId = (tk.supplierId && partyAccountBySupplier.get(tk.supplierId)) || fallbackApAcc.id;
    totalByAccount.set(apAccId, (totalByAccount.get(apAccId) || 0) + tk.netPayableMinor);
    totalPayableMinor += tk.netPayableMinor;
  }
  if (totalPayableMinor <= 0) {
    throw new Error('إجمالي صافي التسوية للتذاكر المحددة يساوي صفراً');
  }

  const cycleRef = input.bspCycleRef?.trim() || `BSP-${settlementDate}`;
  const settings = getAppSettings(db);

  const jeId = runInTransaction(db, () => {
    const lines: Array<{ accountId: number; debitMinor: number; creditMinor: number; memo: string }> = [];
    for (const [accId, amt] of totalByAccount.entries()) {
      lines.push({
        accountId: accId,
        debitMinor: amt,
        creditMinor: 0,
        memo: `تسوية ذمة IATA / مورد (${cycleRef})`,
      });
    }
    lines.push({
      accountId: payAcc.id,
      debitMinor: 0,
      creditMinor: totalPayableMinor,
      memo: `سداد كشف BSP (${cycleRef}) لـ ${selected.length} تذاكر`,
    });

    const entryId = insertJournalEntryInternal(db, {
      entryDate: settlementDate,
      description: `تسوية كشف IATA / BSP (${cycleRef}) — ${selected.length} تذاكر`,
      referenceType: 'BSP_SETTLEMENT',
      referenceId: null,
      lines,
    });

    const upd = db.prepare(
      `UPDATE bsp_tickets
       SET status = 'SETTLED', bsp_cycle_ref = ?, settled_date = ?, settlement_journal_entry_id = ?
       WHERE id = ? AND status IN ('ISSUED', 'REISSUED')`
    );
    for (const tk of selected) {
      const r = upd.run(cycleRef, settlementDate, entryId, tk.id);
      if (Number(r.changes) !== 1) {
        throw new Error(`تعذر إقفال التذكرة ${tk.ticketNumber} بسبب تغيير حالتها`);
      }
    }

    recordAuditLog(db, {
      action: 'SETTLE_BSP_CYCLE',
      entityType: 'BSP_TICKET',
      entityId: entryId,
      actorName: input.actorName,
      details: `تسوية كشف BSP (${cycleRef}) لعدد ${selected.length} تذاكر بإجمالي ${formatMoney(totalPayableMinor, settings.currencyCode)}`,
    });

    return entryId;
  });

  return { settledCount: selected.length, totalPayableMinor, journalEntryId: jeId };
}

// =========================================================================
// Recurring Operating Expenses & Employee/Tour-Leader Cash Custodies
// =========================================================================
export function listRecurringExpenses(db: DatabaseSync): RecurringExpense[] {
  const rows = db
    .prepare(
      `SELECT re.*, ea.name AS expense_account_name, pa.name AS payment_account_name
       FROM recurring_expenses re
       LEFT JOIN accounts ea ON ea.code = re.expense_account_code
       LEFT JOIN accounts pa ON pa.code = re.payment_account_code
       ORDER BY re.is_active DESC, re.next_due_date ASC, re.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    title: String(r.title),
    category: String(r.category),
    expenseAccountCode: String(r.expense_account_code),
    expenseAccountName: r.expense_account_name ? String(r.expense_account_name) : undefined,
    paymentAccountCode: String(r.payment_account_code),
    paymentAccountName: r.payment_account_name ? String(r.payment_account_name) : undefined,
    vendorName: r.vendor_name ? String(r.vendor_name) : null,
    amountMinor: Number(r.amount_minor || 0),
    frequency: String(r.frequency) as RecurringFrequency,
    nextDueDate: String(r.next_due_date),
    lastGeneratedAt: r.last_generated_at ? String(r.last_generated_at) : null,
    isActive: Boolean(r.is_active),
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createRecurringExpense(
  db: DatabaseSync,
  input: {
    title: string;
    category: string;
    expenseAccountCode: string;
    paymentAccountCode: string;
    vendorName?: string | null;
    amountMinor: number;
    frequency?: RecurringFrequency;
    nextDueDate: string;
    actorName?: string | null;
  }
): RecurringExpense {
  const title = (input.title || '').trim();
  const category = (input.category || '').trim() || 'مصروف دوري';
  if (!title) throw new Error('عنوان المصروف الدوري مطلوب');
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('مبلغ المصروف الدوري يجب أن يكون أكبر من صفر');
  }
  const expAcc = getAccountByCode(db, input.expenseAccountCode);
  if (expAcc.accountType !== 'EXPENSE') throw new Error('حساب المصروف يجب أن يكون من فئة المصروفات');
  const payAcc = getAccountByCode(db, input.paymentAccountCode);
  if (!payAcc.code.startsWith('110')) throw new Error('حساب الدفع يجب أن يكون صندوقاً أو بنكاً (110*)');
  const freq: RecurringFrequency = input.frequency === 'QUARTERLY' || input.frequency === 'YEARLY' ? input.frequency : 'MONTHLY';
  const nextDue = (input.nextDueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const res = db
    .prepare(
      `INSERT INTO recurring_expenses (
        title, category, expense_account_code, payment_account_code, vendor_name,
        amount_minor, frequency, next_due_date, is_active, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      title,
      category,
      expAcc.code,
      payAcc.code,
      input.vendorName?.trim() || null,
      input.amountMinor,
      freq,
      nextDue,
      input.actorName || 'المحاسب'
    );
  const newId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'CREATE_RECURRING_EXPENSE',
    entityType: 'RECURRING_EXPENSE',
    entityId: newId,
    actorName: input.actorName,
    details: `إضافة قالب مصروف دوري: ${title}`,
  });
  return listRecurringExpenses(db).find((e) => e.id === newId)!;
}

function advanceDateByFrequency(dateIso: string, frequency: RecurringFrequency): string {
  const parsed = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString().slice(0, 10);
  if (frequency === 'YEARLY') parsed.setUTCFullYear(parsed.getUTCFullYear() + 1);
  else if (frequency === 'QUARTERLY') parsed.setUTCMonth(parsed.getUTCMonth() + 3);
  else parsed.setUTCMonth(parsed.getUTCMonth() + 1);
  return parsed.toISOString().slice(0, 10);
}

export function generateRecurringExpense(
  db: DatabaseSync,
  recurringId: number,
  actorName?: string | null
): { expense: OperatingExpense; recurring: RecurringExpense } {
  const tpl = listRecurringExpenses(db).find((r) => r.id === recurringId);
  if (!tpl) throw new Error('قالب المصروف الدوري غير موجود');
  if (!tpl.isActive) throw new Error('قالب المصروف الدوري موقوف حالياً');

  return runInTransaction(db, () => {
    const expense = createOperatingExpense(db, {
      expenseDate: tpl.nextDueDate,
      category: tpl.category,
      expenseAccountCode: tpl.expenseAccountCode,
      paymentAccountCode: tpl.paymentAccountCode,
      vendorName: tpl.vendorName,
      amountMinor: tpl.amountMinor,
      description: `${tpl.title} (توليد دوري ${tpl.nextDueDate})`,
      actorName,
    });
    const nextDue = advanceDateByFrequency(tpl.nextDueDate, tpl.frequency);
    db.prepare(
      `UPDATE recurring_expenses
       SET next_due_date = ?, last_generated_at = datetime('now')
       WHERE id = ?`
    ).run(nextDue, recurringId);
    return {
      expense,
      recurring: listRecurringExpenses(db).find((r) => r.id === recurringId)!,
    };
  });
}

export function toggleRecurringExpenseActive(
  db: DatabaseSync,
  recurringId: number,
  actorName?: string | null
): RecurringExpense {
  const tpl = listRecurringExpenses(db).find((r) => r.id === recurringId);
  if (!tpl) throw new Error('قالب المصروف الدوري غير موجود');
  const next = tpl.isActive ? 0 : 1;
  db.prepare('UPDATE recurring_expenses SET is_active = ? WHERE id = ?').run(next, recurringId);
  recordAuditLog(db, {
    action: 'TOGGLE_RECURRING_EXPENSE',
    entityType: 'RECURRING_EXPENSE',
    entityId: recurringId,
    actorName,
    details: `${next ? 'تفعيل' : 'إيقاف'} المصروف الدوري: ${tpl.title}`,
  });
  return listRecurringExpenses(db).find((r) => r.id === recurringId)!;
}

export function listStaffCustodies(db: DatabaseSync): StaffCustody[] {
  const rows = db
    .prepare(
      `SELECT sc.*, u.full_name AS user_name
       FROM staff_custodies sc
       LEFT JOIN users u ON u.id = sc.user_id
       ORDER BY CASE sc.status WHEN 'OPEN' THEN 0 ELSE 1 END, sc.disbursed_date DESC, sc.id DESC`
    )
    .all();

  return rows.map((r) => ({
    id: Number(r.id),
    custodyNumber: String(r.custody_number),
    userId: r.user_id !== null && r.user_id !== undefined ? Number(r.user_id) : null,
    userName: r.user_name ? String(r.user_name) : null,
    holderName: String(r.holder_name),
    purpose: String(r.purpose),
    disbursedDate: String(r.disbursed_date),
    paymentAccountCode: String(r.payment_account_code),
    amountMinor: Number(r.amount_minor || 0),
    spentMinor: Number(r.spent_minor || 0),
    returnedMinor: Number(r.returned_minor || 0),
    expenseAccountCode: r.expense_account_code ? String(r.expense_account_code) : null,
    settledDate: r.settled_date ? String(r.settled_date) : null,
    status: String(r.status) as StaffCustodyStatus,
    disburseJournalEntryId:
      r.disburse_journal_entry_id !== null && r.disburse_journal_entry_id !== undefined
        ? Number(r.disburse_journal_entry_id)
        : null,
    settleJournalEntryId:
      r.settle_journal_entry_id !== null && r.settle_journal_entry_id !== undefined
        ? Number(r.settle_journal_entry_id)
        : null,
    notes: r.notes ? String(r.notes) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  }));
}

export function createStaffCustody(
  db: DatabaseSync,
  input: {
    userId?: number | null;
    holderName: string;
    purpose: string;
    disbursedDate: string;
    paymentAccountCode: string;
    amountMinor: number;
    notes?: string | null;
    actorName?: string | null;
  }
): StaffCustody {
  const holderName = (input.holderName || '').trim();
  const purpose = (input.purpose || '').trim();
  if (!holderName || !purpose) throw new Error('اسم حامل العهدة والغرض مطلوبان');
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('مبلغ العهدة يجب أن يكون أكبر من صفر');
  }
  const disbursedDate = (input.disbursedDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const payAcc = getAccountByCode(db, input.paymentAccountCode || '1101');
  if (!payAcc.code.startsWith('110')) throw new Error('حساب الصرف يجب أن يكون صندوقاً أو بنكاً (110*)');
  const custodyAcc = getAccountByCode(db, '1203');
  const settings = getAppSettings(db);

  const custodyId = runInTransaction(db, () => {
    const custodyNumber = nextSequenceNumber(db, 'staff_custodies', 'CST');
    const jeId = insertJournalEntryInternal(db, {
      entryDate: disbursedDate,
      description: `صرف عهدة موظف/مرشد ${custodyNumber} — ${holderName}`,
      referenceType: 'STAFF_CUSTODY_DISBURSE',
      referenceId: null,
      lines: [
        {
          accountId: custodyAcc.id,
          debitMinor: input.amountMinor,
          creditMinor: 0,
          memo: `عهدة ${custodyNumber} (${holderName}): ${purpose}`,
        },
        {
          accountId: payAcc.id,
          debitMinor: 0,
          creditMinor: input.amountMinor,
          memo: `صرف عهدة ${custodyNumber}`,
        },
      ],
    });

    const res = db
      .prepare(
        `INSERT INTO staff_custodies (
          custody_number, user_id, holder_name, purpose, disbursed_date, payment_account_code,
          amount_minor, status, disburse_journal_entry_id, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)`
      )
      .run(
        custodyNumber,
        input.userId ? Number(input.userId) : null,
        holderName,
        purpose,
        disbursedDate,
        payAcc.code,
        input.amountMinor,
        jeId,
        input.notes?.trim() || null,
        input.actorName || 'المحاسب'
      );
    const newId = Number(res.lastInsertRowid);
    db.prepare('UPDATE journal_entries SET reference_id = ? WHERE id = ?').run(newId, jeId);

    recordAuditLog(db, {
      action: 'CREATE_STAFF_CUSTODY',
      entityType: 'STAFF_CUSTODY',
      entityId: newId,
      actorName: input.actorName,
      details: `صرف عهدة ${custodyNumber} لـ ${holderName}: ${formatMoney(input.amountMinor, settings.currencyCode)}`,
    });
    return newId;
  });

  return listStaffCustodies(db).find((c) => c.id === custodyId)!;
}

export function settleStaffCustody(
  db: DatabaseSync,
  custodyId: number,
  input: {
    spentMinor: number;
    returnedMinor: number;
    expenseAccountCode: string;
    returnAccountCode?: string;
    settledDate?: string;
    notes?: string | null;
    actorName?: string | null;
  }
): StaffCustody {
  const existing = listStaffCustodies(db).find((c) => c.id === custodyId);
  if (!existing) throw new Error('العهدة غير موجودة');
  if (existing.status === 'SETTLED') throw new Error('تمت تصفية هذه العهدة مسبقاً');

  const spentMinor = Math.max(0, Math.round(Number(input.spentMinor || 0)));
  const returnedMinor = Math.max(0, Math.round(Number(input.returnedMinor || 0)));
  if (spentMinor + returnedMinor !== existing.amountMinor) {
    throw new Error('مجموع المصروف الفعلي + المبلغ المرتجع للصندوق يجب أن يساوي إجمالي قيمة العهدة بالكامل');
  }

  const settledDate = (input.settledDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const custodyAcc = getAccountByCode(db, '1203');
  const lines: Array<{ accountId: number; debitMinor: number; creditMinor: number; memo: string }> = [];

  if (spentMinor > 0) {
    const expAcc = getAccountByCode(db, input.expenseAccountCode || '5202');
    if (expAcc.accountType !== 'EXPENSE') {
      throw new Error('حساب المصروف المختار غير صالح');
    }
    lines.push({
      accountId: expAcc.id,
      debitMinor: spentMinor,
      creditMinor: 0,
      memo: `إثبات مصروفات عهدة ${existing.custodyNumber} (${existing.holderName})`,
    });
  }
  if (returnedMinor > 0) {
    const retAcc = getAccountByCode(db, input.returnAccountCode || existing.paymentAccountCode || '1101');
    if (!retAcc.code.startsWith('110')) {
      throw new Error('حساب استرداد الفائض يجب أن يكون صندوقاً أو بنكاً (110*)');
    }
    lines.push({
      accountId: retAcc.id,
      debitMinor: returnedMinor,
      creditMinor: 0,
      memo: `رد فائض عهدة ${existing.custodyNumber} إلى ${retAcc.name}`,
    });
  }
  lines.push({
    accountId: custodyAcc.id,
    debitMinor: 0,
    creditMinor: existing.amountMinor,
    memo: `تصفية عهدة ${existing.custodyNumber} (${existing.holderName})`,
  });

  runInTransaction(db, () => {
    const jeId = insertJournalEntryInternal(db, {
      entryDate: settledDate,
      description: `تصفية عهدة ${existing.custodyNumber} — ${existing.holderName}`,
      referenceType: 'STAFF_CUSTODY_SETTLE',
      referenceId: custodyId,
      lines,
    });

    const upd = db
      .prepare(
        `UPDATE staff_custodies
         SET status = 'SETTLED',
             spent_minor = ?,
             returned_minor = ?,
             expense_account_code = ?,
             settled_date = ?,
             settle_journal_entry_id = ?,
             notes = COALESCE(?, notes)
         WHERE id = ? AND status = 'OPEN'`
      )
      .run(
        spentMinor,
        returnedMinor,
        input.expenseAccountCode || '5202',
        settledDate,
        jeId,
        input.notes?.trim() || null,
        custodyId
      );
    if (Number(upd.changes) !== 1) {
      throw new Error('تعذر تحديث حالة العهدة');
    }

    recordAuditLog(db, {
      action: 'SETTLE_STAFF_CUSTODY',
      entityType: 'STAFF_CUSTODY',
      entityId: custodyId,
      actorName: input.actorName,
      details: `تصفية عهدة ${existing.custodyNumber} (${existing.holderName})`,
    });
  });

  return listStaffCustodies(db).find((c) => c.id === custodyId)!;
}

// =========================================================================
// Database Backup Integrity Verification
// =========================================================================
export function verifyBackupFileIntegrity(filePath: string): void {
  const probe = new DatabaseSync(filePath, { readOnly: true });
  try {
    const check = probe.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    if (!check || String(check.integrity_check).toLowerCase() !== 'ok') {
      throw new Error('ملف النسخة الاحتياطية تالف ولم يجتز فحص السلامة');
    }
    const tablesRow = probe
      .prepare("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','bookings','journal_entries')")
      .get() as { cnt: number } | undefined;
    if (!tablesRow || Number(tablesRow.cnt) < 3) {
      throw new Error('ملف النسخة الاحتياطية لا يحتوي على جداول النظام الأساسية');
    }
  } finally {
    probe.close();
  }
}

// =========================================================================
// Allotments / Pre-Purchased Hotel & Airline Block Inventory
// =========================================================================
export function listAllotments(db: DatabaseSync): Allotment[] {
  const rows = db
    .prepare(
      `SELECT al.*, p.name AS supplier_name
       FROM allotments al
       LEFT JOIN parties p ON p.id = al.supplier_id
       ORDER BY CASE al.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, al.release_date ASC, al.id DESC`
    )
    .all();

  return rows.map((r) => {
    const totalUnits = Number(r.total_units || 0);
    const usedUnits = Number(r.used_units || 0);
    return {
      id: Number(r.id),
      allotmentCode: String(r.allotment_code),
      supplierId: r.supplier_id !== null && r.supplier_id !== undefined ? Number(r.supplier_id) : null,
      supplierName: r.supplier_name ? String(r.supplier_name) : null,
      serviceType: String(r.service_type) as AllotmentServiceType,
      title: String(r.title),
      destination: String(r.destination),
      startDate: String(r.start_date),
      endDate: r.end_date ? String(r.end_date) : null,
      releaseDate: String(r.release_date),
      totalUnits,
      usedUnits,
      remainingUnits: Math.max(0, totalUnits - usedUnits),
      unitCostMinor: Number(r.unit_cost_minor || 0),
      depositMinor: Number(r.deposit_minor || 0),
      status: String(r.status) as AllotmentStatus,
      notes: r.notes ? String(r.notes) : null,
      createdBy: r.created_by ? String(r.created_by) : null,
      createdAt: String(r.created_at),
    };
  });
}

export function filterAllotmentsForUser(
  allotments: Allotment[],
  userRole: UserRole,
  settings: AppSettings
): Allotment[] {
  if (userRole === 'AGENT' && settings.hideCostAndProfitForAgents) {
    return allotments.map((a) => ({ ...a, unitCostMinor: 0, depositMinor: 0 }));
  }
  return allotments;
}

export function createAllotment(
  db: DatabaseSync,
  input: {
    supplierId?: number | null;
    serviceType: AllotmentServiceType;
    title: string;
    destination: string;
    startDate: string;
    endDate?: string | null;
    releaseDate: string;
    totalUnits: number;
    unitCostMinor?: number;
    depositMinor?: number;
    notes?: string | null;
    actorName?: string | null;
  }
): Allotment {
  const title = (input.title || '').trim();
  const destination = (input.destination || '').trim();
  if (!title || !destination) throw new Error('عنوان الحصة والوجهة مطلوبان');
  const serviceType: AllotmentServiceType =
    input.serviceType === 'FLIGHT' || input.serviceType === 'PACKAGE' ? input.serviceType : 'HOTEL';
  const totalUnits = Math.round(Number(input.totalUnits || 0));
  if (!Number.isInteger(totalUnits) || totalUnits <= 0) {
    throw new Error('عدد الوحدات/الغرف/المقاعد يجب أن يكون أكبر من صفر');
  }
  const startDate = (input.startDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const releaseDate = (input.releaseDate || startDate).slice(0, 10);
  const unitCostMinor = Math.max(0, Math.round(Number(input.unitCostMinor || 0)));
  const depositMinor = Math.max(0, Math.round(Number(input.depositMinor || 0)));

  const allotmentCode = nextSequenceNumber(db, 'allotments', 'ALT');
  const res = db
    .prepare(
      `INSERT INTO allotments (
        allotment_code, supplier_id, service_type, title, destination,
        start_date, end_date, release_date, total_units, used_units,
        unit_cost_minor, deposit_minor, status, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'ACTIVE', ?, ?)`
    )
    .run(
      allotmentCode,
      input.supplierId ? Number(input.supplierId) : null,
      serviceType,
      title,
      destination,
      startDate,
      input.endDate?.trim() || null,
      releaseDate,
      totalUnits,
      unitCostMinor,
      depositMinor,
      input.notes?.trim() || null,
      input.actorName || 'النظام'
    );
  const newId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'CREATE_ALLOTMENT',
    entityType: 'ALLOTMENT',
    entityId: newId,
    actorName: input.actorName,
    details: `إنشاء حصة مخزون ${allotmentCode}: ${title} (${totalUnits} وحدة)`,
  });
  return listAllotments(db).find((a) => a.id === newId)!;
}

export function updateAllotment(
  db: DatabaseSync,
  allotmentId: number,
  input: {
    title?: string;
    destination?: string;
    startDate?: string;
    endDate?: string | null;
    releaseDate?: string;
    totalUnits?: number;
    unitCostMinor?: number;
    depositMinor?: number;
    status?: AllotmentStatus;
    notes?: string | null;
    actorName?: string | null;
  }
): Allotment {
  const existing = listAllotments(db).find((a) => a.id === allotmentId);
  if (!existing) throw new Error('الحصة المحددة غير موجودة');

  const totalUnits = input.totalUnits !== undefined ? Math.round(Number(input.totalUnits)) : existing.totalUnits;
  if (!Number.isInteger(totalUnits) || totalUnits < existing.usedUnits) {
    throw new Error(`إجمالي الوحدات لا يمكن أن يقل عن المستهلك فعلياً (${existing.usedUnits})`);
  }
  const status: AllotmentStatus =
    input.status && ['ACTIVE', 'EXPIRED', 'CLOSED'].includes(input.status) ? input.status : existing.status;

  db.prepare(
    `UPDATE allotments
     SET title = ?, destination = ?, start_date = ?, end_date = ?, release_date = ?,
         total_units = ?, unit_cost_minor = ?, deposit_minor = ?, status = ?, notes = ?
     WHERE id = ?`
  ).run(
    input.title !== undefined ? input.title.trim() || existing.title : existing.title,
    input.destination !== undefined ? input.destination.trim() || existing.destination : existing.destination,
    input.startDate !== undefined ? input.startDate.slice(0, 10) : existing.startDate,
    input.endDate !== undefined ? input.endDate?.trim() || null : existing.endDate ?? null,
    input.releaseDate !== undefined ? input.releaseDate.slice(0, 10) : existing.releaseDate,
    totalUnits,
    input.unitCostMinor !== undefined ? Math.max(0, Math.round(Number(input.unitCostMinor))) : existing.unitCostMinor,
    input.depositMinor !== undefined ? Math.max(0, Math.round(Number(input.depositMinor))) : existing.depositMinor,
    status,
    input.notes !== undefined ? input.notes?.trim() || null : existing.notes ?? null,
    allotmentId
  );

  recordAuditLog(db, {
    action: 'UPDATE_ALLOTMENT',
    entityType: 'ALLOTMENT',
    entityId: allotmentId,
    actorName: input.actorName,
    details: `تحديث حصة المخزون ${existing.allotmentCode}`,
  });

  return listAllotments(db).find((a) => a.id === allotmentId)!;
}

export function deleteAllotment(db: DatabaseSync, allotmentId: number, actorName?: string | null): void {
  const existing = listAllotments(db).find((a) => a.id === allotmentId);
  if (!existing) throw new Error('الحصة المحددة غير موجودة');
  if (existing.usedUnits > 0) {
    throw new Error('لا يمكن حذف حصة مخزون مرتبطة بحجوزات نشطة — يمكنك إغلاقها بدلاً من الحذف');
  }
  db.prepare('DELETE FROM allotments WHERE id = ?').run(allotmentId);
  recordAuditLog(db, {
    action: 'DELETE_ALLOTMENT',
    entityType: 'ALLOTMENT',
    entityId: allotmentId,
    actorName,
    details: `حذف حصة المخزون ${existing.allotmentCode}: ${existing.title}`,
  });
}

