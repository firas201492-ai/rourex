import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildBookingJournalLines,
  buildInvoiceJournalLines,
  buildVoucherJournalLines,
  buildWhatsAppBookingPayload,
  buildWhatsAppInvoiceOverduePayload,
  buildWhatsAppInvoicePayload,
  buildWhatsAppTravelReminderPayload,
  buildWhatsAppVoucherPayload,
  calculateBookingPricing,
  calculateInvoiceTotals,
  checkPartyCreditExposure,
  computeAgentCommissions,
  computeBalanceSheet,
  computeBackupHealthStatus,
  computeDailyCashClosing,
  computeIncomeStatement,
  computeOverdueInvoiceTimeline,
  computePartyStatement,
  computeReminderScheduleTimestamp,
  computeServiceProfitability,
  computeTravelAndPassportAlerts,
  computeTrialBalance,
  computeVatReturnReport,
  convertForeignToBaseMinor,
  filterJournalEntriesByDateRange,
  formatMoney,
  formatSqlUtcDateTime,
  isValidSellingCurrency,
  isValidSupplierCurrency,
  normalizePhoneE164,
  summarizeBookingServiceItems,
  toMinorUnits,
  validateJournalLines,
} from '../src/core/accounting.ts';
import {
  computeAgingReport,
  computeAllotmentAlerts,
  computeCashFlowForecast,
  computeSalesPerformanceComparison,
  computeSupplierAndDestinationAnalytics,
  computeSupplierPayablesSchedule,
} from '../src/core/analytics.ts';
import { DEFAULT_PRINT_DESIGN, normalizePrintDesign } from '../src/core/printDesign.ts';
import { DEFAULT_UI_PREFERENCES, normalizeUiPreferences } from '../src/core/uiPreferences.ts';
import { hashPassword, verifyPasswordHash } from './auth.ts';
import { awardLoyaltyForBookingConfirmationInternal, awardLoyaltyForPaymentInternal } from './loyalty.ts';
import type {
  Account,
  AccountType,
  Allotment,
  AllotmentServiceType,
  AllotmentStatus,
  AppSettings,
  AuditLogEntry,
  AuthUser,
  Booking,
  BookingAttachment,
  BookingPassenger,
  BookingPassengerInput,
  BookingPaxPricing,
  BookingServiceDetails,
  BookingServiceItem,
  BookingServiceItemInput,
  BookingServiceType,
  BookingStatus,
  BookingTaxMode,
  CommissionPayout,
  GroupRoomType,
  Invoice,
  InvoiceLineInput,
  InvoiceType,
  JournalEntry,
  JournalLine,
  JournalLineInput,
  OutboxMessage,
  OutboxStatus,
  Party,
  PartyType,
  PaymentMethod,
  PrintPaperSize,
  SalesTarget,
  SellingCurrency,
  TravelerProfile,
  UiPreferences,
  User,
  UserRole,
  VisaDocumentsChecklist,
  VisaStage,
  Voucher,
  VoucherType,
} from '../src/core/types';

export function resolveDatabasePath(): string {
  const custom = process.env.DB_PATH?.trim();
  if (custom) {
    return path.resolve(custom);
  }
  return path.resolve(process.cwd(), 'data', 'mizan-accounting.db');
}

export function openDatabase(): DatabaseSync {
  const dbPath = resolveDatabasePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  ensureTourismAccounts(db);
  seedInitialData(db);
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK (account_type IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
      parent_id INTEGER REFERENCES accounts(id),
      is_system INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_type TEXT NOT NULL CHECK (party_type IN ('CUSTOMER','SUPPLIER','BOTH')),
      name TEXT NOT NULL,
      phone_e164 TEXT,
      whatsapp_opt_in INTEGER NOT NULL DEFAULT 0,
      tax_number TEXT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_number TEXT UNIQUE NOT NULL,
      entry_date TEXT NOT NULL,
      description TEXT NOT NULL,
      reference_type TEXT,
      reference_id INTEGER,
      status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','REVERSED')),
      reversed_by_entry_id INTEGER REFERENCES journal_entries(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      debit_minor INTEGER NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
      credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
      memo TEXT,
      CHECK (NOT (debit_minor > 0 AND credit_minor > 0))
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_number TEXT UNIQUE NOT NULL,
      service_type TEXT NOT NULL CHECK (service_type IN ('FLIGHT','HOTEL','PACKAGE','VISA','TRANSFER')),
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','CONFIRMED','COMPLETED','CANCELLED')),
      customer_id INTEGER NOT NULL REFERENCES parties(id),
      supplier_id INTEGER REFERENCES parties(id),
      title TEXT NOT NULL,
      destination TEXT NOT NULL,
      travel_date TEXT NOT NULL,
      return_date TEXT,
      pnr_reference TEXT,
      carrier_or_hotel TEXT,
      cost_currency TEXT NOT NULL DEFAULT 'USD',
      exchange_rate REAL NOT NULL DEFAULT 1,
      cost_foreign_minor INTEGER NOT NULL DEFAULT 0,
      cost_minor INTEGER NOT NULL DEFAULT 0,
      selling_currency TEXT NOT NULL DEFAULT 'USD',
      selling_exchange_rate REAL NOT NULL DEFAULT 1,
      selling_foreign_minor INTEGER NOT NULL DEFAULT 0,
      selling_minor INTEGER NOT NULL,
      tax_rate_percent REAL NOT NULL DEFAULT 15,
      tax_foreign_minor INTEGER NOT NULL DEFAULT 0,
      tax_minor INTEGER NOT NULL DEFAULT 0,
      total_selling_foreign_minor INTEGER NOT NULL DEFAULT 0,
      total_selling_minor INTEGER NOT NULL,
      profit_minor INTEGER NOT NULL,
      paid_amount_minor INTEGER NOT NULL DEFAULT 0,
      supplier_paid_minor INTEGER NOT NULL DEFAULT 0,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      agent_user_id INTEGER REFERENCES users(id),
      agent_commission_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      service_details_json TEXT,
      time_limit_date TEXT,
      cancellation_fee_minor INTEGER NOT NULL DEFAULT 0,
      visa_stage TEXT,
      visa_stage_updated_at TEXT,
      last_whatsapp_reminder_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS booking_service_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      service_type TEXT NOT NULL CHECK (service_type IN ('FLIGHT','HOTEL','PACKAGE','VISA','TRANSFER')),
      supplier_id INTEGER REFERENCES parties(id),
      title TEXT NOT NULL,
      destination TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      reference_code TEXT,
      provider_name TEXT,
      cost_currency TEXT NOT NULL DEFAULT 'USD',
      exchange_rate REAL NOT NULL DEFAULT 1,
      cost_foreign_minor INTEGER NOT NULL DEFAULT 0,
      cost_minor INTEGER NOT NULL DEFAULT 0,
      selling_currency TEXT NOT NULL DEFAULT 'USD',
      selling_exchange_rate REAL NOT NULL DEFAULT 1,
      selling_foreign_minor INTEGER NOT NULL DEFAULT 0,
      selling_minor INTEGER NOT NULL,
      details_json TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS booking_passengers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      passport_number TEXT,
      nationality TEXT,
      passport_expiry TEXT
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT UNIQUE NOT NULL,
      invoice_type TEXT NOT NULL CHECK (invoice_type IN ('SALE','PURCHASE','SALE_RETURN','PURCHASE_RETURN')),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH','BANK','CREDIT')),
      party_id INTEGER NOT NULL REFERENCES parties(id),
      booking_id INTEGER REFERENCES bookings(id),
      invoice_date TEXT NOT NULL,
      due_date TEXT,
      currency_code TEXT NOT NULL DEFAULT 'USD',
      exchange_rate REAL NOT NULL DEFAULT 1,
      foreign_total_minor INTEGER NOT NULL DEFAULT 0,
      subtotal_minor INTEGER NOT NULL,
      discount_minor INTEGER NOT NULL DEFAULT 0,
      tax_minor INTEGER NOT NULL DEFAULT 0,
      total_minor INTEGER NOT NULL,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','CANCELLED')),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price_minor INTEGER NOT NULL,
      discount_minor INTEGER NOT NULL DEFAULT 0,
      tax_rate_percent REAL NOT NULL DEFAULT 15,
      line_subtotal_minor INTEGER NOT NULL,
      line_tax_minor INTEGER NOT NULL,
      line_total_minor INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_number TEXT UNIQUE NOT NULL,
      voucher_type TEXT NOT NULL CHECK (voucher_type IN ('RECEIPT','PAYMENT')),
      payment_account_code TEXT NOT NULL,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      booking_id INTEGER REFERENCES bookings(id),
      service_item_id INTEGER,
      voucher_date TEXT NOT NULL,
      currency_code TEXT NOT NULL DEFAULT 'USD',
      exchange_rate REAL NOT NULL DEFAULT 1,
      foreign_amount_minor INTEGER NOT NULL DEFAULT 0,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      fx_diff_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_travelers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      passport_number TEXT,
      nationality TEXT,
      passport_expiry TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS booking_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_key TEXT NOT NULL,
      uploaded_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL DEFAULT 'WHATSAPP' CHECK (channel IN ('WHATSAPP','EMAIL')),
      recipient_phone TEXT NOT NULL,
      template_name TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED','SKIPPED')),
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      provider_message_id TEXT,
      scheduled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN','ACCOUNTANT','AGENT','VIEWER')),
      password_hash TEXT,
      commission_percent REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      actor_name TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_number TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','APPROVED','CONVERTED','REJECTED','EXPIRED')),
      customer_id INTEGER REFERENCES parties(id),
      customer_name TEXT NOT NULL,
      customer_phone_e164 TEXT,
      agent_user_id INTEGER REFERENCES users(id),
      title TEXT NOT NULL,
      destination TEXT NOT NULL,
      travel_date TEXT NOT NULL,
      return_date TEXT,
      valid_until TEXT,
      selling_currency TEXT NOT NULL DEFAULT 'USD',
      selling_exchange_rate REAL NOT NULL DEFAULT 1,
      tax_rate_percent REAL NOT NULL DEFAULT 15,
      total_cost_minor INTEGER NOT NULL DEFAULT 0,
      total_selling_foreign_minor INTEGER NOT NULL DEFAULT 0,
      total_selling_minor INTEGER NOT NULL DEFAULT 0,
      tax_minor INTEGER NOT NULL DEFAULT 0,
      grand_total_minor INTEGER NOT NULL DEFAULT 0,
      items_json TEXT NOT NULL,
      notes TEXT,
      converted_booking_id INTEGER REFERENCES bookings(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS package_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      default_destination TEXT NOT NULL,
      default_nights INTEGER NOT NULL DEFAULT 3,
      selling_currency TEXT NOT NULL DEFAULT 'USD',
      items_json TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS operating_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_number TEXT UNIQUE NOT NULL,
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL,
      expense_account_code TEXT NOT NULL,
      payment_account_code TEXT NOT NULL,
      vendor_name TEXT,
      currency_code TEXT NOT NULL DEFAULT 'USD',
      exchange_rate REAL NOT NULL DEFAULT 1,
      foreign_amount_minor INTEGER NOT NULL DEFAULT 0,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      description TEXT NOT NULL,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS commission_payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payout_number TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      period_month TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      payment_account_code TEXT NOT NULL,
      payout_date TEXT NOT NULL,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bank_reconciliations (
      journal_line_id INTEGER PRIMARY KEY REFERENCES journal_lines(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      statement_date TEXT,
      statement_ref TEXT,
      reconciled_by TEXT,
      reconciled_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sales_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month_key TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      target_selling_minor INTEGER NOT NULL DEFAULT 0,
      target_profit_minor INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS group_tours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      destination TEXT NOT NULL,
      departure_date TEXT NOT NULL,
      return_date TEXT,
      total_seats INTEGER NOT NULL DEFAULT 20,
      supplier_id INTEGER REFERENCES parties(id),
      hotel_name TEXT,
      package_cost_minor INTEGER NOT NULL DEFAULT 0,
      selling_per_seat_minor INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CONFIRMED','COMPLETED','CANCELLED')),
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS supplier_refunds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_number TEXT UNIQUE NOT NULL,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      supplier_id INTEGER REFERENCES parties(id),
      claim_type TEXT NOT NULL CHECK (claim_type IN ('FULL_REFUND','PARTIAL_REFUND','VOID_24H','REISSUE_CHANGE')),
      status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','AIRLINE_REVIEW','SETTLED','REJECTED')),
      requested_date TEXT NOT NULL,
      reference_code TEXT,
      expected_refund_minor INTEGER NOT NULL DEFAULT 0,
      supplier_penalty_minor INTEGER NOT NULL DEFAULT 0,
      settled_refund_minor INTEGER NOT NULL DEFAULT 0,
      settlement_account_code TEXT,
      settlement_date TEXT,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_number TEXT UNIQUE NOT NULL,
      request_type TEXT NOT NULL CHECK (request_type IN ('BOOKING_CANCEL','HIGH_DISCOUNT','HIGH_OPEX','CREDIT_NOTE')),
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      requested_by_user_id INTEGER REFERENCES users(id),
      requested_by_name TEXT NOT NULL,
      amount_minor INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      payload_json TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      review_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS treasury_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_number TEXT UNIQUE NOT NULL,
      transfer_date TEXT NOT NULL,
      from_account_code TEXT NOT NULL,
      to_account_code TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      fee_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bsp_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_number TEXT UNIQUE NOT NULL,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      supplier_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
      customer_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
      airline_code TEXT NOT NULL,
      passenger_name TEXT NOT NULL,
      pnr_reference TEXT,
      issue_date TEXT NOT NULL,
      base_fare_minor INTEGER NOT NULL DEFAULT 0,
      taxes_minor INTEGER NOT NULL DEFAULT 0,
      commission_minor INTEGER NOT NULL DEFAULT 0,
      net_payable_minor INTEGER NOT NULL DEFAULT 0,
      selling_minor INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','VOID','REFUNDED','REISSUED','SETTLED')),
      bsp_cycle_ref TEXT,
      settled_date TEXT,
      settlement_journal_entry_id INTEGER REFERENCES journal_entries(id),
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recurring_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      expense_account_code TEXT NOT NULL,
      payment_account_code TEXT NOT NULL,
      vendor_name TEXT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      frequency TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (frequency IN ('MONTHLY','QUARTERLY','YEARLY')),
      next_due_date TEXT NOT NULL,
      last_generated_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_custodies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      custody_number TEXT UNIQUE NOT NULL,
      user_id INTEGER REFERENCES users(id),
      holder_name TEXT NOT NULL,
      purpose TEXT NOT NULL,
      disbursed_date TEXT NOT NULL,
      payment_account_code TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      spent_minor INTEGER NOT NULL DEFAULT 0,
      returned_minor INTEGER NOT NULL DEFAULT 0,
      expense_account_code TEXT,
      settled_date TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','SETTLED')),
      disburse_journal_entry_id INTEGER REFERENCES journal_entries(id),
      settle_journal_entry_id INTEGER REFERENCES journal_entries(id),
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_loyalty_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      tx_type TEXT NOT NULL CHECK (tx_type IN ('EARN','REDEEM','BONUS','ADJUST','EXPIRE')),
      points_delta INTEGER NOT NULL,
      amount_minor INTEGER NOT NULL DEFAULT 0,
      apply_to_balance INTEGER NOT NULL DEFAULT 0,
      reference_type TEXT,
      reference_id INTEGER,
      description TEXT NOT NULL,
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_loyalty_redemption_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_number TEXT UNIQUE NOT NULL,
      customer_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      points_requested INTEGER NOT NULL CHECK (points_requested > 0),
      discount_amount_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
      reviewed_by TEXT,
      reviewed_at TEXT,
      review_notes TEXT,
      loyalty_tx_id INTEGER REFERENCES customer_loyalty_transactions(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_otp_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      phone_e164 TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      consumed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS allotments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      allotment_code TEXT UNIQUE NOT NULL,
      supplier_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
      service_type TEXT NOT NULL DEFAULT 'HOTEL' CHECK (service_type IN ('FLIGHT','HOTEL','PACKAGE')),
      title TEXT NOT NULL,
      destination TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      release_date TEXT NOT NULL,
      total_units INTEGER NOT NULL CHECK (total_units > 0),
      used_units INTEGER NOT NULL DEFAULT 0,
      unit_cost_minor INTEGER NOT NULL DEFAULT 0,
      deposit_minor INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRED','CLOSED')),
      notes TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_agent_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wa_message_id TEXT,
      sender_phone TEXT NOT NULL,
      matched_user_id INTEGER,
      matched_user_name TEXT,
      matched_role TEXT,
      channel TEXT NOT NULL CHECK (channel IN ('WEBHOOK','ERP_CONSOLE')),
      user_message TEXT NOT NULL,
      tools_executed_json TEXT,
      agent_reply TEXT,
      status TEXT NOT NULL CHECK (status IN ('SUCCESS','UNAUTHORIZED','ERROR')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_agent_logs_wa_msg_id
      ON whatsapp_agent_logs(wa_message_id) WHERE wa_message_id IS NOT NULL;
  `);

  // Safe column upgrades if an earlier DB already existed without newer ERP columns
  const voucherCols = db.prepare('PRAGMA table_info(vouchers)').all();
  if (!voucherCols.some((c) => String(c.name) === 'booking_id')) {
    db.exec('ALTER TABLE vouchers ADD COLUMN booking_id INTEGER REFERENCES bookings(id);');
  }
  if (!voucherCols.some((c) => String(c.name) === 'service_item_id')) {
    db.exec('ALTER TABLE vouchers ADD COLUMN service_item_id INTEGER;');
  }
  if (!voucherCols.some((c) => String(c.name) === 'currency_code')) {
    db.exec("ALTER TABLE vouchers ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'USD';");
  }
  if (!voucherCols.some((c) => String(c.name) === 'exchange_rate')) {
    db.exec('ALTER TABLE vouchers ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 1;');
  }
  if (!voucherCols.some((c) => String(c.name) === 'foreign_amount_minor')) {
    db.exec('ALTER TABLE vouchers ADD COLUMN foreign_amount_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!voucherCols.some((c) => String(c.name) === 'fx_diff_minor')) {
    db.exec('ALTER TABLE vouchers ADD COLUMN fx_diff_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!voucherCols.some((c) => String(c.name) === 'gateway_fee_minor')) {
    db.exec('ALTER TABLE vouchers ADD COLUMN gateway_fee_minor INTEGER NOT NULL DEFAULT 0;');
  }
  const invoiceCols = db.prepare('PRAGMA table_info(invoices)').all();
  if (!invoiceCols.some((c) => String(c.name) === 'booking_id')) {
    db.exec('ALTER TABLE invoices ADD COLUMN booking_id INTEGER REFERENCES bookings(id);');
  }
  if (!invoiceCols.some((c) => String(c.name) === 'currency_code')) {
    db.exec("ALTER TABLE invoices ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'USD';");
  }
  if (!invoiceCols.some((c) => String(c.name) === 'exchange_rate')) {
    db.exec('ALTER TABLE invoices ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 1;');
  }
  if (!invoiceCols.some((c) => String(c.name) === 'foreign_total_minor')) {
    db.exec('ALTER TABLE invoices ADD COLUMN foreign_total_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!invoiceCols.some((c) => String(c.name) === 'due_date')) {
    db.exec('ALTER TABLE invoices ADD COLUMN due_date TEXT;');
  }
  const bookingCols = db.prepare('PRAGMA table_info(bookings)').all();
  if (!bookingCols.some((c) => String(c.name) === 'cost_currency')) {
    db.exec("ALTER TABLE bookings ADD COLUMN cost_currency TEXT NOT NULL DEFAULT 'USD';");
  }
  if (!bookingCols.some((c) => String(c.name) === 'exchange_rate')) {
    db.exec('ALTER TABLE bookings ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 1;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'cost_foreign_minor')) {
    db.exec('ALTER TABLE bookings ADD COLUMN cost_foreign_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'selling_currency')) {
    db.exec("ALTER TABLE bookings ADD COLUMN selling_currency TEXT NOT NULL DEFAULT 'USD';");
  }
  if (!bookingCols.some((c) => String(c.name) === 'selling_exchange_rate')) {
    db.exec('ALTER TABLE bookings ADD COLUMN selling_exchange_rate REAL NOT NULL DEFAULT 1;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'selling_foreign_minor')) {
    db.exec('ALTER TABLE bookings ADD COLUMN selling_foreign_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'tax_foreign_minor')) {
    db.exec('ALTER TABLE bookings ADD COLUMN tax_foreign_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'total_selling_foreign_minor')) {
    db.exec('ALTER TABLE bookings ADD COLUMN total_selling_foreign_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'agent_user_id')) {
    db.exec('ALTER TABLE bookings ADD COLUMN agent_user_id INTEGER REFERENCES users(id);');
  }
  if (!bookingCols.some((c) => String(c.name) === 'agent_commission_minor')) {
    db.exec('ALTER TABLE bookings ADD COLUMN agent_commission_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'time_limit_date')) {
    db.exec('ALTER TABLE bookings ADD COLUMN time_limit_date TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'cancellation_fee_minor')) {
    db.exec('ALTER TABLE bookings ADD COLUMN cancellation_fee_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'last_whatsapp_reminder_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN last_whatsapp_reminder_at TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'service_details_json')) {
    db.exec('ALTER TABLE bookings ADD COLUMN service_details_json TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'visa_stage')) {
    db.exec('ALTER TABLE bookings ADD COLUMN visa_stage TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'visa_stage_updated_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN visa_stage_updated_at TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'tax_mode')) {
    db.exec("ALTER TABLE bookings ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'FULL_SELLING';");
  }
  if (!bookingCols.some((c) => String(c.name) === 'pax_pricing_json')) {
    db.exec('ALTER TABLE bookings ADD COLUMN pax_pricing_json TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'group_tour_id')) {
    db.exec('ALTER TABLE bookings ADD COLUMN group_tour_id INTEGER REFERENCES group_tours(id);');
  }
  if (!bookingCols.some((c) => String(c.name) === 'room_label')) {
    db.exec('ALTER TABLE bookings ADD COLUMN room_label TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'room_type')) {
    db.exec('ALTER TABLE bookings ADD COLUMN room_type TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'portal_token')) {
    db.exec('ALTER TABLE bookings ADD COLUMN portal_token TEXT;');
  }
  const serviceItemCols = db.prepare('PRAGMA table_info(booking_service_items)').all();
  if (!serviceItemCols.some((c) => String(c.name) === 'selling_currency')) {
    db.exec("ALTER TABLE booking_service_items ADD COLUMN selling_currency TEXT NOT NULL DEFAULT 'USD';");
  }
  if (!serviceItemCols.some((c) => String(c.name) === 'selling_exchange_rate')) {
    db.exec('ALTER TABLE booking_service_items ADD COLUMN selling_exchange_rate REAL NOT NULL DEFAULT 1;');
  }
  if (!serviceItemCols.some((c) => String(c.name) === 'selling_foreign_minor')) {
    db.exec('ALTER TABLE booking_service_items ADD COLUMN selling_foreign_minor INTEGER NOT NULL DEFAULT 0;');
  }
  const auditCols = db.prepare('PRAGMA table_info(audit_logs)').all();
  if (!auditCols.some((c) => String(c.name) === 'actor_name')) {
    db.exec('ALTER TABLE audit_logs ADD COLUMN actor_name TEXT;');
  }
  const outboxCols = db.prepare('PRAGMA table_info(notification_outbox)').all();
  if (!outboxCols.some((c) => String(c.name) === 'scheduled_at')) {
    db.exec('ALTER TABLE notification_outbox ADD COLUMN scheduled_at TEXT;');
  }
  const partyCols = db.prepare('PRAGMA table_info(parties)').all();
  if (!partyCols.some((c) => String(c.name) === 'credit_limit_minor')) {
    db.exec('ALTER TABLE parties ADD COLUMN credit_limit_minor INTEGER NOT NULL DEFAULT 0;');
  }
  if (!partyCols.some((c) => String(c.name) === 'payment_terms_days')) {
    db.exec('ALTER TABLE parties ADD COLUMN payment_terms_days INTEGER NOT NULL DEFAULT 0;');
  }
  if (!partyCols.some((c) => String(c.name) === 'customer_portal_token')) {
    db.exec('ALTER TABLE parties ADD COLUMN customer_portal_token TEXT;');
  }
  if (!partyCols.some((c) => String(c.name) === 'customer_portal_enabled')) {
    db.exec('ALTER TABLE parties ADD COLUMN customer_portal_enabled INTEGER NOT NULL DEFAULT 1;');
  }
  if (!partyCols.some((c) => String(c.name) === 'customer_portal_version')) {
    db.exec('ALTER TABLE parties ADD COLUMN customer_portal_version INTEGER NOT NULL DEFAULT 1;');
  }
  if (!partyCols.some((c) => String(c.name) === 'customer_portal_updated_at')) {
    db.exec('ALTER TABLE parties ADD COLUMN customer_portal_updated_at TEXT;');
  }
  const userCols = db.prepare('PRAGMA table_info(users)').all();
  if (!userCols.some((c) => String(c.name) === 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;');
  }
  if (!userCols.some((c) => String(c.name) === 'ui_preferences_json')) {
    db.exec('ALTER TABLE users ADD COLUMN ui_preferences_json TEXT;');
  }
  if (!userCols.some((c) => String(c.name) === 'whatsapp_phone_e164')) {
    db.exec('ALTER TABLE users ADD COLUMN whatsapp_phone_e164 TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'customer_notes')) {
    db.exec('ALTER TABLE bookings ADD COLUMN customer_notes TEXT;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'portal_token_expires_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN portal_token_expires_at TEXT;');
  }
  const attCols = db.prepare('PRAGMA table_info(booking_attachments)').all();
  if (!attCols.some((c) => String(c.name) === 'is_customer_visible')) {
    db.exec('ALTER TABLE booking_attachments ADD COLUMN is_customer_visible INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingCols.some((c) => String(c.name) === 'allotment_id')) {
    db.exec('ALTER TABLE bookings ADD COLUMN allotment_id INTEGER REFERENCES allotments(id);');
  }
  if (!bookingCols.some((c) => String(c.name) === 'allotment_units')) {
    db.exec('ALTER TABLE bookings ADD COLUMN allotment_units INTEGER NOT NULL DEFAULT 0;');
  }
  const paxCols = db.prepare('PRAGMA table_info(booking_passengers)').all();
  if (!paxCols.some((c) => String(c.name) === 'visa_docs_json')) {
    db.exec('ALTER TABLE booking_passengers ADD COLUMN visa_docs_json TEXT;');
  }
  const quotationCols = db.prepare('PRAGMA table_info(quotations)').all();
  if (!quotationCols.some((c) => String(c.name) === 'source')) {
    db.exec("ALTER TABLE quotations ADD COLUMN source TEXT NOT NULL DEFAULT 'STAFF';");
  }

  // Ensure newer ERP extension tables match the active schema if empty draft tables existed
  const trCols = db.prepare('PRAGMA table_info(treasury_transfers)').all();
  if (trCols.length > 0 && !trCols.some((c) => String(c.name) === 'amount_minor')) {
    const cnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM treasury_transfers').get() as { cnt: number }).cnt);
    if (cnt === 0) {
      db.exec(`
        DROP TABLE treasury_transfers;
        CREATE TABLE treasury_transfers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transfer_number TEXT UNIQUE NOT NULL,
          transfer_date TEXT NOT NULL,
          from_account_code TEXT NOT NULL,
          to_account_code TEXT NOT NULL,
          amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
          fee_minor INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          journal_entry_id INTEGER REFERENCES journal_entries(id),
          created_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    }
  }
  const bspCols = db.prepare('PRAGMA table_info(bsp_tickets)').all();
  if (bspCols.length > 0 && !bspCols.some((c) => String(c.name) === 'base_fare_minor')) {
    const cnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM bsp_tickets').get() as { cnt: number }).cnt);
    if (cnt === 0) {
      db.exec(`
        DROP TABLE bsp_tickets;
        CREATE TABLE bsp_tickets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticket_number TEXT UNIQUE NOT NULL,
          booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
          supplier_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
          customer_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
          airline_code TEXT NOT NULL,
          passenger_name TEXT NOT NULL,
          pnr_reference TEXT,
          issue_date TEXT NOT NULL,
          base_fare_minor INTEGER NOT NULL DEFAULT 0,
          taxes_minor INTEGER NOT NULL DEFAULT 0,
          commission_minor INTEGER NOT NULL DEFAULT 0,
          net_payable_minor INTEGER NOT NULL DEFAULT 0,
          selling_minor INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','VOID','REFUNDED','REISSUED','SETTLED')),
          bsp_cycle_ref TEXT,
          settled_date TEXT,
          settlement_journal_entry_id INTEGER REFERENCES journal_entries(id),
          notes TEXT,
          created_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    }
  }
  const recCols = db.prepare('PRAGMA table_info(recurring_expenses)').all();
  if (recCols.length > 0 && !recCols.some((c) => String(c.name) === 'created_by')) {
    const cnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM recurring_expenses').get() as { cnt: number }).cnt);
    if (cnt === 0) {
      db.exec(`
        DROP TABLE recurring_expenses;
        CREATE TABLE recurring_expenses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          category TEXT NOT NULL,
          expense_account_code TEXT NOT NULL,
          payment_account_code TEXT NOT NULL,
          vendor_name TEXT,
          amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
          frequency TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (frequency IN ('MONTHLY','QUARTERLY','YEARLY')),
          next_due_date TEXT NOT NULL,
          last_generated_at TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    }
  }
  const cstCols = db.prepare('PRAGMA table_info(staff_custodies)').all();
  if (cstCols.length > 0 && !cstCols.some((c) => String(c.name) === 'holder_name')) {
    const cnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM staff_custodies').get() as { cnt: number }).cnt);
    if (cnt === 0) {
      db.exec(`
        DROP TABLE staff_custodies;
        CREATE TABLE staff_custodies (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          custody_number TEXT UNIQUE NOT NULL,
          user_id INTEGER REFERENCES users(id),
          holder_name TEXT NOT NULL,
          purpose TEXT NOT NULL,
          disbursed_date TEXT NOT NULL,
          payment_account_code TEXT NOT NULL,
          amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
          spent_minor INTEGER NOT NULL DEFAULT 0,
          returned_minor INTEGER NOT NULL DEFAULT 0,
          expense_account_code TEXT,
          settled_date TEXT,
          status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','SETTLED')),
          disburse_journal_entry_id INTEGER REFERENCES journal_entries(id),
          settle_journal_entry_id INTEGER REFERENCES journal_entries(id),
          notes TEXT,
          created_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    }
  }

  // Enforce system selling currency policy (USD or IQD only)
  db.exec(
    "UPDATE app_settings SET value = 'USD' WHERE key = 'currency_code' AND UPPER(TRIM(value)) NOT IN ('USD', 'IQD')"
  );
}

function ensureTourismAccounts(db: DatabaseSync): void {
  const tourismAccounts: Array<[string, string, AccountType, number]> = [
    ['1101', 'الصندوق الرئيسي (نقدي USD)', 'ASSET', 1],
    ['1102', 'الحساب البنكي الرئيسي (USD)', 'ASSET', 1],
    ['1103', 'الصندوق — دينار عراقي (IQD)', 'ASSET', 1],
    ['1104', 'الحساب البنكي — دينار عراقي (IQD)', 'ASSET', 1],
    ['1201', 'ذمم العملاء والمسافرين', 'ASSET', 1],
    ['1202', 'سلف وعهد لدى شركات الطيران (IATA)', 'ASSET', 1],
    ['1203', 'سلف وعهد الموظفين والمرشدين', 'ASSET', 1],
    ['2101', 'ذمم الموردين السياحيين (طيران وفنادق)', 'LIABILITY', 1],
    ['2201', 'ضريبة القيمة المضافة — مخرجات', 'LIABILITY', 1],
    ['2202', 'ضريبة القيمة المضافة — مدخلات', 'ASSET', 1],
    ['2203', 'مستحقات الهيئة الضريبية / تسوية ض.ق.م', 'LIABILITY', 1],
    ['3101', 'رأس المال', 'EQUITY', 1],
    ['3201', 'الأرباح المبقاة / أرباح السنوات السابقة', 'EQUITY', 1],
    ['4101', 'إيرادات تذاكر الطيران', 'REVENUE', 1],
    ['4102', 'إيرادات الفنادق والباقات السياحية', 'REVENUE', 1],
    ['4103', 'إيرادات التأشيرات والنقل السياحي', 'REVENUE', 1],
    ['4201', 'أرباح فروق العملة', 'REVENUE', 1],
    ['4202', 'إيرادات غرامات وإلغاء الحجوزات', 'REVENUE', 1],
    ['5101', 'تكلفة تذاكر الطيران (للموردين)', 'EXPENSE', 1],
    ['5102', 'تكلفة الفنادق والباقات (للموردين)', 'EXPENSE', 1],
    ['5103', 'تكلفة التأشيرات والنقل (للموردين)', 'EXPENSE', 1],
    ['5201', 'الرواتب والعمولات', 'EXPENSE', 0],
    ['5202', 'الإيجار والمصاريف التشغيلية', 'EXPENSE', 0],
    ['5203', 'خسائر فروق العملة', 'EXPENSE', 1],
    ['5204', 'التسويق والإعلانات السياحية', 'EXPENSE', 0],
    ['5205', 'اشتراكات أنظمة الحجز والاتصالات (GDS/IT)', 'EXPENSE', 0],
    ['5206', 'غرامات وخسائر إلغاء الموردين', 'EXPENSE', 1],
    ['5207', 'رسوم بوابات الدفع والتحصيل البنكي', 'EXPENSE', 1],
  ];

  const insertIgnore = db.prepare(
    'INSERT OR IGNORE INTO accounts (code, name, account_type, is_system, is_active) VALUES (?, ?, ?, ?, 1)'
  );
  for (const [code, name, type, isSys] of tourismAccounts) {
    insertIgnore.run(code, name, type, isSys);
  }
}

export function getSetting(db: DatabaseSync, key: string, fallback: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value?: string } | undefined;
  return row?.value ?? fallback;
}

export function setSetting(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function getCompanyDefaultUiPreferences(db: DatabaseSync): UiPreferences {
  const rawJson = getSetting(db, 'default_ui_preferences_json', '').trim();
  if (!rawJson) {
    return normalizeUiPreferences(null, DEFAULT_UI_PREFERENCES);
  }
  try {
    return normalizeUiPreferences(JSON.parse(rawJson), DEFAULT_UI_PREFERENCES);
  } catch {
    return normalizeUiPreferences(null, DEFAULT_UI_PREFERENCES);
  }
}

export function getUserUiPreferences(db: DatabaseSync, userId: number): UiPreferences {
  const companyFallback = getCompanyDefaultUiPreferences(db);
  if (userId > 0) {
    const row = db
      .prepare('SELECT ui_preferences_json FROM users WHERE id = ?')
      .get(userId) as { ui_preferences_json?: string | null } | undefined;
    if (row?.ui_preferences_json) {
      try {
        return normalizeUiPreferences(JSON.parse(row.ui_preferences_json), companyFallback);
      } catch {
        return companyFallback;
      }
    }
    return companyFallback;
  }

  const adminRaw = getSetting(db, 'admin_ui_preferences_json', '').trim();
  if (adminRaw) {
    try {
      return normalizeUiPreferences(JSON.parse(adminRaw), companyFallback);
    } catch {
      return companyFallback;
    }
  }
  return companyFallback;
}

export function updateUserUiPreferences(
  db: DatabaseSync,
  userId: number,
  patch: unknown
): UiPreferences {
  const current = getUserUiPreferences(db, userId);
  const patchObj = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {};
  const mergedInput = {
    ...current,
    ...patchObj,
    dashboardWidgets: {
      ...current.dashboardWidgets,
      ...(patchObj.dashboardWidgets && typeof patchObj.dashboardWidgets === 'object'
        ? (patchObj.dashboardWidgets as Record<string, unknown>)
        : {}),
    },
  };
  const next = normalizeUiPreferences(mergedInput, current);
  const serialized = JSON.stringify(next);

  if (userId > 0) {
    db.prepare('UPDATE users SET ui_preferences_json = ? WHERE id = ?').run(serialized, userId);
  } else {
    setSetting(db, 'admin_ui_preferences_json', serialized);
  }
  return next;
}

export function getAppSettings(db: DatabaseSync): AppSettings {
  const whatsappProviderConfigured = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );
  const parsedLeadHours = Number(getSetting(db, 'auto_reminder_lead_hours', '24'));
  const parsedBackupHours = Number(getSetting(db, 'auto_backup_interval_hours', '24'));
  const rawCurrency = getSetting(db, 'currency_code', 'USD').trim().toUpperCase();
  const currencyCode: SellingCurrency = isValidSellingCurrency(rawCurrency) ? rawCurrency : 'USD';
  const entryCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM journal_entries').get() as { cnt: number };
  const rawPaperSize = getSetting(db, 'print_paper_size', 'A4').trim().toUpperCase();
  const basePaperSize: PrintPaperSize = rawPaperSize === 'THERMAL_80' ? 'THERMAL_80' : 'A4';
  const baseShowQr = getSetting(db, 'show_qr_on_voucher', '1') !== '0';
  const rawPrintDesign = getSetting(db, 'print_design_json', '');
  let parsedPrintDesign: unknown = null;
  if (rawPrintDesign) {
    try {
      parsedPrintDesign = JSON.parse(rawPrintDesign);
    } catch {
      parsedPrintDesign = null;
    }
  }
  const printDesign = normalizePrintDesign(parsedPrintDesign, {
    ...DEFAULT_PRINT_DESIGN,
    paperSize: basePaperSize,
    showQrCode: baseShowQr,
  });

  return {
    companyName: getSetting(db, 'company_name', 'هوانا للسياحة والسفر'),
    currencyCode,
    taxNumber: getSetting(db, 'tax_number', '310458921400003'),
    defaultTaxRate: Number(getSetting(db, 'default_tax_rate', '15')),
    whatsappProviderConfigured,
    whatsappAgentEnabled: getSetting(db, 'whatsapp_agent_enabled', '1') !== '0',
    whatsappAgentAdminPhone: getSetting(db, 'admin_whatsapp_phone', '') || null,
    whatsappAgentWebhookConfigured: Boolean(
      process.env.WHATSAPP_VERIFY_TOKEN?.trim() && process.env.WHATSAPP_APP_SECRET?.trim()
    ),
    whatsappAgentAiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    autoReminderEnabled: getSetting(db, 'auto_reminder_enabled', '1') !== '0',
    autoReminderLeadHours: Number.isFinite(parsedLeadHours) && parsedLeadHours > 0 ? parsedLeadHours : 24,
    autoDispatchReminders:
      getSetting(db, 'auto_dispatch_reminders', whatsappProviderConfigured ? '1' : '0') === '1',
    lastReminderRunAt: getSetting(db, 'last_reminder_run_at', '') || null,
    fiscalLockDate: getSetting(db, 'fiscal_lock_date', '') || null,
    currencyLocked: Number(entryCountRow.cnt) > 0,
    dbPath: resolveDatabasePath(),
    lastBackupAt: getSetting(db, 'last_backup_at', '') || null,
    hideCostAndProfitForAgents: getSetting(db, 'hide_cost_and_profit_for_agents', '0') === '1',
    restrictAgentToOwnBookings: getSetting(db, 'restrict_agent_to_own_bookings', '0') === '1',
    autoBackupEnabled: getSetting(db, 'auto_backup_enabled', '1') !== '0',
    autoBackupIntervalHours: Number.isFinite(parsedBackupHours) && parsedBackupHours > 0 ? parsedBackupHours : 24,
    lastAutoBackupAt: getSetting(db, 'last_auto_backup_at', '') || null,
    highExpenseApprovalMinor: Number(getSetting(db, 'high_expense_approval_minor', '200000')) || 200000,
    maxAgentDiscountPercent: Number(getSetting(db, 'max_agent_discount_percent', '15')) || 15,
    requireApprovalForPostedCancel: getSetting(db, 'require_approval_for_posted_cancel', '1') !== '0',
    brandTitle: getSetting(db, 'brand_title', 'ميزان للسياحة والمحاسبة'),
    companySlogan: getSetting(db, 'company_slogan', ''),
    logoDataUrl: getSetting(db, 'logo_data_url', '') || null,
    stampDataUrl: getSetting(db, 'stamp_data_url', '') || null,
    companyPhone: getSetting(db, 'company_phone', ''),
    companyEmail: getSetting(db, 'company_email', ''),
    companyAddress: getSetting(db, 'company_address', ''),
    licenseNumber: getSetting(db, 'license_number', ''),
    printFooterNote: getSetting(db, 'print_footer_note', ''),
    printPaperSize: printDesign.paperSize,
    showQrOnVoucher: printDesign.showQrCode,
    printDesign,
    defaultUiPreferences: getCompanyDefaultUiPreferences(db),
  };
}

export function assertFiscalPeriodOpen(db: DatabaseSync, entryDate: string): void {
  const lockDate = getSetting(db, 'fiscal_lock_date', '').trim();
  if (lockDate && entryDate.slice(0, 10) <= lockDate) {
    throw new Error(`الفترة المالية مقفلة حتى تاريخ ${lockDate} — لا يمكن ترحيل أو عكس قيود في تاريخ سابق`);
  }
}

export function recordAuditLog(
  db: DatabaseSync,
  params: { action: string; entityType: string; entityId?: number | null; actorName?: string | null; details?: string | null }
): void {
  db.prepare(
    'INSERT INTO audit_logs (action, entity_type, entity_id, actor_name, details) VALUES (?, ?, ?, ?, ?)'
  ).run(params.action, params.entityType, params.entityId ?? null, params.actorName || 'المدير العام', params.details ?? null);
}

export function getAccountByCode(db: DatabaseSync, code: string): Account {
  const row = db
    .prepare('SELECT id, code, name, account_type, parent_id, is_system, is_active FROM accounts WHERE code = ?')
    .get(code);
  if (!row) {
    throw new Error(`الحساب برقم ${code} غير موجود`);
  }
  return mapAccount(row);
}

function mapAccount(row: Record<string, unknown>): Account {
  return {
    id: Number(row.id),
    code: String(row.code),
    name: String(row.name),
    accountType: String(row.account_type) as AccountType,
    parentId: row.parent_id !== null && row.parent_id !== undefined ? Number(row.parent_id) : null,
    isSystem: Boolean(row.is_system),
    isActive: Boolean(row.is_active),
  };
}

export function nextSequenceNumber(
  db: DatabaseSync,
  table:
    | 'invoices'
    | 'vouchers'
    | 'journal_entries'
    | 'bookings'
    | 'quotations'
    | 'operating_expenses'
    | 'commission_payouts'
    | 'supplier_refunds'
    | 'group_tours'
    | 'approval_requests'
    | 'treasury_transfers'
    | 'staff_custodies'
    | 'allotments'
    | 'customer_loyalty_redemption_requests',
  prefix: string
): string {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
  const next = Number(row.cnt) + 1;
  return `${prefix}-${String(next).padStart(4, '0')}`;
}

const txDepthMap = new WeakMap<DatabaseSync, number>();

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepthMap.get(db) ?? 0;
  if (depth > 0) {
    const sp = `sp_tx_${depth}`;
    db.exec(`SAVEPOINT ${sp}`);
    txDepthMap.set(db, depth + 1);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      throw err;
    } finally {
      txDepthMap.set(db, depth);
    }
  }
  db.exec('BEGIN IMMEDIATE');
  txDepthMap.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    txDepthMap.set(db, 0);
  }
}

export function insertJournalEntryInternal(
  db: DatabaseSync,
  params: {
    entryDate: string;
    description: string;
    referenceType: string | null;
    referenceId: number | null;
    lines: JournalLineInput[];
  }
): number {
  assertFiscalPeriodOpen(db, params.entryDate);
  validateJournalLines(params.lines);
  const entryNumber = nextSequenceNumber(db, 'journal_entries', 'JE');
  const res = db
    .prepare(
      `INSERT INTO journal_entries (entry_number, entry_date, description, reference_type, reference_id, status)
       VALUES (?, ?, ?, ?, ?, 'POSTED')`
    )
    .run(entryNumber, params.entryDate, params.description, params.referenceType, params.referenceId);

  const entryId = Number(res.lastInsertRowid);
  const insertLine = db.prepare(
    'INSERT INTO journal_lines (entry_id, account_id, debit_minor, credit_minor, memo) VALUES (?, ?, ?, ?, ?)'
  );
  for (const line of params.lines) {
    insertLine.run(entryId, line.accountId, line.debitMinor, line.creditMinor, line.memo ?? null);
  }
  return entryId;
}

function resolveBookingAccountsForService(db: DatabaseSync, serviceType: BookingServiceType): {
  revenueAcc: Account;
  costAcc: Account;
} {
  if (serviceType === 'FLIGHT') {
    return {
      revenueAcc: getAccountByCode(db, '4101'),
      costAcc: getAccountByCode(db, '5101'),
    };
  }
  if (serviceType === 'HOTEL' || serviceType === 'PACKAGE') {
    return {
      revenueAcc: getAccountByCode(db, '4102'),
      costAcc: getAccountByCode(db, '5102'),
    };
  }
  return {
    revenueAcc: getAccountByCode(db, '4103'),
    costAcc: getAccountByCode(db, '5103'),
  };
}

function seedInitialData(db: DatabaseSync): void {
  const entriesCount = db.prepare('SELECT COUNT(*) AS cnt FROM journal_entries').get() as { cnt: number };
  if (Number(entriesCount.cnt) > 0) {
    // Also ensure if an earlier DB had no bookings yet, seed sample tourism bookings cleanly?
    // Keep existing journal entries untouched, only seed if fresh DB!
    return;
  }

  setSetting(db, 'company_name', 'هوانا للسياحة والسفر');
  setSetting(db, 'currency_code', 'USD');
  setSetting(db, 'tax_number', '310458921400003');
  setSetting(db, 'default_tax_rate', '15');

  const cashAcc = getAccountByCode(db, '1101');
  const bankAcc = getAccountByCode(db, '1102');
  const arAcc = getAccountByCode(db, '1201');
  const apAcc = getAccountByCode(db, '2101');
  const capitalAcc = getAccountByCode(db, '3101');
  const rentAcc = getAccountByCode(db, '5202');

  insertJournalEntryInternal(db, {
    entryDate: '2026-11-01',
    description: 'قيد رأس المال الافتتاحي لشركة هوانا للسياحة والسفر',
    referenceType: 'OPENING',
    referenceId: null,
    lines: [
      { accountId: cashAcc.id, debitMinor: toMinorUnits(35000), creditMinor: 0, memo: 'رصيد الصندوق الافتتاحي' },
      { accountId: bankAcc.id, debitMinor: toMinorUnits(215000), creditMinor: 0, memo: 'رصيد البنك الافتتاحي' },
      { accountId: capitalAcc.id, debitMinor: 0, creditMinor: toMinorUnits(250000), memo: 'رأس مال الشركة' },
    ],
  });

  insertJournalEntryInternal(db, {
    entryDate: '2026-11-05',
    description: 'سداد إيجار مكتب هوانا للسياحة لشهر نوفمبر',
    referenceType: 'EXPENSE',
    referenceId: null,
    lines: [
      { accountId: rentAcc.id, debitMinor: toMinorUnits(7500), creditMinor: 0, memo: 'إيجار المكتب' },
      { accountId: bankAcc.id, debitMinor: 0, creditMinor: toMinorUnits(7500), memo: 'تحويل بنكي للإيجار' },
    ],
  });

  const partyInsert = db.prepare(
    `INSERT INTO parties (party_type, name, phone_e164, whatsapp_opt_in, tax_number, account_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  // Customers
  const cust1 = Number(
    partyInsert.run('CUSTOMER', 'خالد محمد العتيبي', '+966501112233', 1, null, arAcc.id, 'عميل باقات عائلية').lastInsertRowid
  );
  const cust2 = Number(
    partyInsert.run('CUSTOMER', 'شركة النخبة القابضة (حجوزات موظفين)', '+966559988776', 1, '300445566700003', arAcc.id, 'حساب شركات آجل').lastInsertRowid
  );
  const cust3 = Number(
    partyInsert.run('CUSTOMER', 'سارة عبدالله الغامدي', '+966547711223', 1, null, arAcc.id, 'تذاكر وفنادق').lastInsertRowid
  );

  // Tourism Suppliers
  const supFlight = Number(
    partyInsert.run('SUPPLIER', 'مزود التذاكر الدولي (Amadeus / IATA)', '+966504433221', 0, '300778899000003', apAcc.id, 'مورد طيران دولي').lastInsertRowid
  );
  const supHotel = Number(
    partyInsert.run('SUPPLIER', 'مجموعة الضيافة والفنادق (B2B Beds)', '+971501234567', 0, null, apAcc.id, 'مورد فنادق وباقات').lastInsertRowid
  );
  const supVisa = Number(
    partyInsert.run('SUPPLIER', 'مكتب التأشيرات والخدمات القنصلية', '+966508877665', 0, null, apAcc.id, 'تخليص تأشيرات شنغن وتركيا').lastInsertRowid
  );

  // Seed Travel Agency Staff profiles (login password remains disabled until set by Admin)
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  let agentAhmedId: number | null = null;
  if (Number(userCount.cnt) === 0) {
    agentAhmedId = Number(
      db
        .prepare("INSERT INTO users (username, full_name, role, password_hash, commission_percent, is_active) VALUES ('ahmed', 'أحمد السبيعي', 'AGENT', NULL, 15, 1)")
        .run().lastInsertRowid
    );
    db.prepare(
      "INSERT INTO users (username, full_name, role, password_hash, commission_percent, is_active) VALUES ('noura', 'نورة القحطاني', 'ACCOUNTANT', NULL, 0, 1)"
    ).run();
  }

  // Seed Travel Bookings
  const bk1 = createBooking(db, {
    serviceType: 'PACKAGE',
    customerId: cust1,
    supplierId: supHotel,
    agentUserId: agentAhmedId,
    title: 'باقة إسطنبول وطرابزون العائلية — 7 ليالٍ',
    destination: 'الرياض ⇄ إسطنبول / طرابزون',
    travelDate: '2026-12-03',
    returnDate: '2026-12-10',
    pnrReference: 'HW-IST-8841',
    carrierOrHotel: 'الخطوط السعودية + فندق Swissôtel',
    costCurrency: 'EUR',
    exchangeRate: 1.08,
    costForeignMinor: toMinorUnits(13148.15),
    costMinor: toMinorUnits(14200),
    sellingCurrency: 'USD',
    sellingMinor: toMinorUnits(17500),
    taxRatePercent: 15,
    confirmImmediately: true,
    queueWhatsApp: true,
    notes: 'يشمل الاستقبال من المطار والإفطار اليومي',
    passengers: [
      { fullName: 'خالد محمد العتيبي', passportNumber: 'P9842103', nationality: 'سعودي', passportExpiry: '2029-05-14' },
      { fullName: 'نورة سعد العتيبي', passportNumber: 'P9842104', nationality: 'سعودية', passportExpiry: '2028-11-20' },
    ],
  });

  // Collect partial payment for bk1
  recordBookingPayment(db, bk1.id, {
    direction: 'CUSTOMER_RECEIPT',
    paymentAccountCode: '1102',
    amountMinor: toMinorUnits(10000),
    voucherDate: '2026-11-24',
    notes: 'دفعة أولى لتأكيد باقة إسطنبول',
    queueWhatsApp: true,
  });

  const bk2 = createBooking(db, {
    serviceType: 'FLIGHT',
    customerId: cust2,
    supplierId: supFlight,
    title: 'تذاكر درجة رجال الأعمال — الرياض / دبي',
    destination: 'RUH → DXB → RUH',
    travelDate: '2026-11-29',
    returnDate: '2026-12-02',
    pnrReference: 'PNR-7K9M2X',
    carrierOrHotel: 'طيران الإمارات (EK)',
    costMinor: toMinorUnits(5400),
    sellingMinor: toMinorUnits(6200),
    taxRatePercent: 15,
    confirmImmediately: true,
    queueWhatsApp: true,
    notes: 'حجز موظفي شركة النخبة — مقعد مرن',
    passengers: [
      { fullName: 'فهد ناصر الدوسري', passportNumber: 'N4412098', nationality: 'سعودي', passportExpiry: '2027-08-01' },
    ],
  });

  // Mark one outbox row as SENT
  db.prepare(
    `UPDATE notification_outbox
     SET status = 'SENT', provider_message_id = 'wamid.HBgNOTY2NTAxMTEyMjMz', sent_at = datetime('now', '-1 day')
     WHERE reference_type = 'BOOKING' AND reference_id = ?`
  ).run(bk1.id);

  // Full payment for bk2
  recordBookingPayment(db, bk2.id, {
    direction: 'CUSTOMER_RECEIPT',
    paymentAccountCode: '1102',
    amountMinor: bk2.totalSellingMinor,
    voucherDate: '2026-11-25',
    notes: 'تحصيل كامل قيمة تذكرة دبي',
    queueWhatsApp: false,
  });

  createBooking(db, {
    serviceType: 'VISA',
    customerId: cust3,
    supplierId: supVisa,
    title: 'تأشيرة شنغن سياحية (إيطاليا)',
    destination: 'روما وميلانو — إيطاليا',
    travelDate: '2026-12-18',
    returnDate: '2026-12-26',
    pnrReference: 'VFS-IT-3029',
    carrierOrHotel: 'مركز التأشيرات الموحد VFS',
    costMinor: toMinorUnits(650),
    sellingMinor: toMinorUnits(1100),
    taxRatePercent: 15,
    confirmImmediately: true,
    queueWhatsApp: true,
    notes: 'شاملة حجز الموعد والتأمين الطبي',
    passengers: [
      { fullName: 'سارة عبدالله الغامدي', passportNumber: 'K7723109', nationality: 'سعودية', passportExpiry: '2030-01-12' },
    ],
  });

  // Draft quote booking
  createBooking(db, {
    serviceType: 'HOTEL',
    customerId: cust1,
    supplierId: supHotel,
    title: 'عرض سعر فندق فورسيزونز القاهرة — 4 ليالٍ',
    destination: 'القاهرة — مصر',
    travelDate: '2026-12-22',
    returnDate: '2026-12-26',
    pnrReference: null,
    carrierOrHotel: 'Four Seasons Nile Plaza',
    costMinor: toMinorUnits(4800),
    sellingMinor: toMinorUnits(5700),
    taxRatePercent: 15,
    confirmImmediately: false,
    queueWhatsApp: false,
    notes: 'بانتظار موافقة العميل النهائية',
    passengers: [
      { fullName: 'خالد محمد العتيبي', passportNumber: 'P9842103', nationality: 'سعودي', passportExpiry: '2029-05-14' },
    ],
  });

  // Completed & Cancelled bookings in current month for monthly analytics & reminder history
  const completedBk1 = createBooking(db, {
    serviceType: 'FLIGHT',
    customerId: cust3,
    supplierId: supFlight,
    agentUserId: agentAhmedId,
    title: 'تذكرة ذهاب وعودة — الرياض / القاهرة',
    destination: 'RUH → CAI → RUH',
    travelDate: '2026-11-18',
    returnDate: '2026-11-23',
    pnrReference: 'MS-9921K',
    carrierOrHotel: 'مصر للطيران',
    costMinor: toMinorUnits(1450),
    sellingMinor: toMinorUnits(1850),
    taxRatePercent: 15,
    confirmImmediately: true,
    queueWhatsApp: false,
    notes: 'رحلة منفذة ومغلقة',
    passengers: [
      { fullName: 'سارة عبدالله الغامدي', passportNumber: 'K7723109', nationality: 'سعودية', passportExpiry: '2030-01-12' },
    ],
  });
  completeBooking(db, completedBk1.id, 'النظام');
  db.prepare("UPDATE bookings SET created_at = '2026-11-10 09:30:00', last_whatsapp_reminder_at = '2026-11-17 09:00:00' WHERE id = ?").run(
    completedBk1.id
  );

  const completedBk2 = createBooking(db, {
    serviceType: 'HOTEL',
    customerId: cust1,
    supplierId: supHotel,
    agentUserId: agentAhmedId,
    title: 'إقامة فندقية — جدة كورنيش هيلتون',
    destination: 'جدة — السعودية',
    travelDate: '2026-11-12',
    returnDate: '2026-11-15',
    pnrReference: 'HLT-4410',
    carrierOrHotel: 'Hilton Jeddah',
    costMinor: toMinorUnits(2200),
    sellingMinor: toMinorUnits(2800),
    taxRatePercent: 15,
    confirmImmediately: true,
    queueWhatsApp: false,
    notes: 'تم تسجيل الخروج بنجاح',
    passengers: [
      { fullName: 'خالد محمد العتيبي', passportNumber: 'P9842103', nationality: 'سعودي', passportExpiry: '2029-05-14' },
    ],
  });
  completeBooking(db, completedBk2.id, 'النظام');
  db.prepare("UPDATE bookings SET created_at = '2026-11-08 11:15:00', last_whatsapp_reminder_at = '2026-11-11 09:00:00' WHERE id = ?").run(
    completedBk2.id
  );

  const cancelledBk = createBooking(db, {
    serviceType: 'TRANSFER',
    customerId: cust2,
    supplierId: supFlight,
    title: 'خدمة توصيل VIP — مطار الملك خالد',
    destination: 'الرياض',
    travelDate: '2026-11-15',
    returnDate: null,
    pnrReference: 'TR-1042',
    carrierOrHotel: 'أسطول الضيافة',
    costMinor: toMinorUnits(350),
    sellingMinor: toMinorUnits(500),
    taxRatePercent: 15,
    confirmImmediately: true,
    queueWhatsApp: false,
    notes: 'ألغي بناءً على طلب العميل',
    passengers: [
      { fullName: 'فهد ناصر الدوسري', passportNumber: 'N4412098', nationality: 'سعودي', passportExpiry: '2027-08-01' },
    ],
  });
  cancelBooking(db, cancelledBk.id, 'النظام');
  db.prepare("UPDATE bookings SET created_at = '2026-11-12 14:20:00' WHERE id = ?").run(cancelledBk.id);

  // Seed sample overdue CREDIT SALE invoices for the WhatsApp overdue reminder timeline
  createInvoice(db, {
    invoiceType: 'SALE',
    paymentMethod: 'CREDIT',
    partyId: cust2,
    invoiceDate: '2026-11-04',
    dueDate: '2026-11-14',
    currencyCode: 'USD',
    exchangeRate: 1,
    notes: 'فاتورة آجلة — متأخرة عن موعد الاستحقاق',
    queueWhatsApp: false,
    items: [
      {
        description: 'ترتيب باقة سفر وإقامة وفد أعمال — دبي',
        quantity: 1,
        unitPriceMinor: toMinorUnits(1500),
        discountMinor: 0,
        taxRatePercent: 15,
      },
    ],
    actorName: 'النظام',
  });

  createInvoice(db, {
    invoiceType: 'SALE',
    paymentMethod: 'CREDIT',
    partyId: cust3,
    invoiceDate: '2026-11-11',
    dueDate: '2026-11-21',
    currencyCode: 'USD',
    exchangeRate: 1,
    notes: 'فاتورة برامج سياحية وتنقلات',
    queueWhatsApp: false,
    items: [
      {
        description: 'برنامج سياحي متكامل ومواصلات خاصة — أنطاليا',
        quantity: 1,
        unitPriceMinor: toMinorUnits(1000),
        discountMinor: 0,
        taxRatePercent: 15,
      },
    ],
    actorName: 'النظام',
  });
}

export function listAccounts(db: DatabaseSync): Account[] {
  const rows = db
    .prepare('SELECT id, code, name, account_type, parent_id, is_system, is_active FROM accounts ORDER BY code ASC')
    .all();
  return rows.map(mapAccount);
}

export function createAccount(
  db: DatabaseSync,
  input: { code: string; name: string; accountType: AccountType; parentId?: number | null }
): Account {
  const code = input.code.trim();
  const name = input.name.trim();
  if (!code || !name) {
    throw new Error('رمز الحساب واسم الحساب مطلوبان');
  }
  const existing = db.prepare('SELECT id FROM accounts WHERE code = ?').get(code);
  if (existing) {
    throw new Error(`رمز الحساب ${code} مستخدم بالفعل`);
  }
  const res = db
    .prepare('INSERT INTO accounts (code, name, account_type, parent_id, is_system, is_active) VALUES (?, ?, ?, ?, 0, 1)')
    .run(code, name, input.accountType, input.parentId ?? null);

  const row = db
    .prepare('SELECT id, code, name, account_type, parent_id, is_system, is_active FROM accounts WHERE id = ?')
    .get(Number(res.lastInsertRowid));
  return mapAccount(row!);
}

export function listParties(db: DatabaseSync): Party[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.party_type, p.name, p.phone_e164, p.whatsapp_opt_in, p.tax_number, p.account_id,
              p.credit_limit_minor, p.payment_terms_days, p.notes, p.created_at
       FROM parties p ORDER BY p.id DESC`
    )
    .all();

  const balances = new Map<number, number>();

  // Confirmed/Completed Bookings receivable & payable impact (per-item supplier attribution matches GL)
  const bookings = db
    .prepare("SELECT id, customer_id, supplier_id, total_selling_minor, cost_minor, status FROM bookings WHERE status IN ('CONFIRMED','COMPLETED')")
    .all();
  const svcItemsRows = db
    .prepare(
      `SELECT si.booking_id, si.supplier_id, si.cost_minor
       FROM booking_service_items si
       JOIN bookings b ON b.id = si.booking_id
       WHERE b.status IN ('CONFIRMED','COMPLETED')`
    )
    .all();
  const svcItemsByBooking = new Map<number, Array<{ supplierId: number | null; costMinor: number }>>();
  for (const si of svcItemsRows) {
    const bid = Number(si.booking_id);
    const list = svcItemsByBooking.get(bid) ?? [];
    list.push({
      supplierId: si.supplier_id !== null && si.supplier_id !== undefined ? Number(si.supplier_id) : null,
      costMinor: Number(si.cost_minor),
    });
    svcItemsByBooking.set(bid, list);
  }
  for (const b of bookings) {
    const bid = Number(b.id);
    const cid = Number(b.customer_id);
    const fallbackSid = b.supplier_id !== null && b.supplier_id !== undefined ? Number(b.supplier_id) : null;
    balances.set(cid, (balances.get(cid) ?? 0) + Number(b.total_selling_minor));
    const itemsForBk = svcItemsByBooking.get(bid);
    if (itemsForBk && itemsForBk.length > 0) {
      for (const si of itemsForBk) {
        const sid = si.supplierId ?? fallbackSid;
        if (sid !== null) {
          balances.set(sid, (balances.get(sid) ?? 0) - si.costMinor);
        }
      }
    } else if (fallbackSid !== null) {
      balances.set(fallbackSid, (balances.get(fallbackSid) ?? 0) - Number(b.cost_minor));
    }
  }

  const invoices = db
    .prepare('SELECT party_id, invoice_type, payment_method, total_minor FROM invoices WHERE status = ?')
    .all('ISSUED');
  for (const inv of invoices) {
    if (String(inv.payment_method) !== 'CREDIT') continue;
    const pid = Number(inv.party_id);
    const total = Number(inv.total_minor);
    const type = String(inv.invoice_type) as InvoiceType;
    const delta =
      type === 'SALE'
        ? total
        : type === 'SALE_RETURN'
          ? -total
          : type === 'PURCHASE'
            ? -total
            : total;
    balances.set(pid, (balances.get(pid) ?? 0) + delta);
  }

  const cancelledFees = db
    .prepare("SELECT customer_id, cancellation_fee_minor FROM bookings WHERE status = 'CANCELLED' AND cancellation_fee_minor > 0")
    .all();
  for (const cf of cancelledFees) {
    const cid = Number(cf.customer_id);
    balances.set(cid, (balances.get(cid) ?? 0) + Number(cf.cancellation_fee_minor));
  }

  const vouchers = db.prepare('SELECT party_id, voucher_type, amount_minor, fx_diff_minor FROM vouchers').all();
  for (const v of vouchers) {
    const pid = Number(v.party_id);
    const amt = Number(v.amount_minor);
    const fxDiff = Number(v.fx_diff_minor || 0);
    const isReceipt = String(v.voucher_type) === 'RECEIPT';
    const settlementMinor = isReceipt ? amt - fxDiff : amt + fxDiff;
    const delta = isReceipt ? -settlementMinor : settlementMinor;
    balances.set(pid, (balances.get(pid) ?? 0) + delta);
  }

  const loyaltyCredits = db
    .prepare(
      "SELECT customer_id, amount_minor FROM customer_loyalty_transactions WHERE tx_type = 'REDEEM' AND apply_to_balance = 1 AND amount_minor > 0"
    )
    .all();
  for (const lc of loyaltyCredits) {
    const cid = Number(lc.customer_id);
    balances.set(cid, (balances.get(cid) ?? 0) - Number(lc.amount_minor));
  }

  return rows.map((r) => ({
    id: Number(r.id),
    partyType: String(r.party_type) as PartyType,
    name: String(r.name),
    phoneE164: r.phone_e164 ? String(r.phone_e164) : null,
    whatsappOptIn: Boolean(r.whatsapp_opt_in),
    taxNumber: r.tax_number ? String(r.tax_number) : null,
    accountId: Number(r.account_id),
    creditLimitMinor: Number(r.credit_limit_minor || 0),
    paymentTermsDays: Number(r.payment_terms_days || 0),
    notes: r.notes ? String(r.notes) : null,
    createdAt: String(r.created_at),
    balanceMinor: balances.get(Number(r.id)) ?? 0,
  }));
}

export function createParty(
  db: DatabaseSync,
  input: {
    partyType: PartyType;
    name: string;
    phoneE164?: string | null;
    whatsappOptIn?: boolean;
    taxNumber?: string | null;
    creditLimitMinor?: number;
    paymentTermsDays?: number;
    notes?: string | null;
  }
): Party {
  const name = input.name.trim();
  if (!name) throw new Error('اسم العميل أو المورد مطلوب');
  const phone = normalizePhoneE164(input.phoneE164);
  const accountCode = input.partyType === 'SUPPLIER' ? '2101' : '1201';
  const linkedAccount = getAccountByCode(db, accountCode);
  const creditLimitMinor = Math.max(0, Math.round(Number(input.creditLimitMinor || 0)));
  const paymentTermsDays = Math.max(0, Math.round(Number(input.paymentTermsDays || 0)));

  const res = db
    .prepare(
      `INSERT INTO parties (party_type, name, phone_e164, whatsapp_opt_in, tax_number, account_id, credit_limit_minor, payment_terms_days, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.partyType,
      name,
      phone,
      input.whatsappOptIn && phone ? 1 : 0,
      input.taxNumber?.trim() || null,
      linkedAccount.id,
      creditLimitMinor,
      paymentTermsDays,
      input.notes?.trim() || null
    );

  const id = Number(res.lastInsertRowid);
  const created = listParties(db).find((p) => p.id === id);
  if (!created) throw new Error('تعذر استرجاع بيانات الطرف بعد الحفظ');
  return created;
}

export function updatePartyWhatsApp(
  db: DatabaseSync,
  partyId: number,
  input: { phoneE164?: string | null; whatsappOptIn: boolean }
): Party {
  const phone = normalizePhoneE164(input.phoneE164);
  if (input.whatsappOptIn && !phone) {
    throw new Error('يجب إدخال رقم جوال دولي لتفعيل إشعارات الواتساب');
  }
  const res = db
    .prepare('UPDATE parties SET phone_e164 = ?, whatsapp_opt_in = ? WHERE id = ?')
    .run(phone, input.whatsappOptIn ? 1 : 0, partyId);
  if (Number(res.changes) === 0) {
    throw new Error('الطرف غير موجود');
  }
  return listParties(db).find((p) => p.id === partyId)!;
}

export function updateParty(
  db: DatabaseSync,
  partyId: number,
  input: {
    partyType?: PartyType;
    name: string;
    phoneE164?: string | null;
    whatsappOptIn?: boolean;
    taxNumber?: string | null;
    creditLimitMinor?: number;
    paymentTermsDays?: number;
    notes?: string | null;
  },
  actorName?: string | null
): Party {
  const existing = db.prepare('SELECT id, party_type, account_id, credit_limit_minor, payment_terms_days FROM parties WHERE id = ?').get(partyId) as
    | { id: number; party_type: PartyType; account_id: number; credit_limit_minor: number; payment_terms_days: number }
    | undefined;
  if (!existing) throw new Error('العميل أو المورد غير موجود');

  const name = input.name.trim();
  if (!name) throw new Error('اسم العميل أو المورد مطلوب');

  const phone = normalizePhoneE164(input.phoneE164);
  if (input.whatsappOptIn && !phone) {
    throw new Error('يجب إدخال رقم جوال دولي لتفعيل إشعارات الواتساب');
  }

  const nextType: PartyType =
    input.partyType && ['CUSTOMER', 'SUPPLIER', 'BOTH'].includes(input.partyType)
      ? input.partyType
      : existing.party_type;
  const accountCode = nextType === 'SUPPLIER' ? '2101' : '1201';
  const linkedAccount = getAccountByCode(db, accountCode);
  const creditLimitMinor =
    input.creditLimitMinor !== undefined
      ? Math.max(0, Math.round(Number(input.creditLimitMinor)))
      : Number(existing.credit_limit_minor || 0);
  const paymentTermsDays =
    input.paymentTermsDays !== undefined
      ? Math.max(0, Math.round(Number(input.paymentTermsDays)))
      : Number(existing.payment_terms_days || 0);

  db.prepare(
    `UPDATE parties
     SET party_type = ?, name = ?, phone_e164 = ?, whatsapp_opt_in = ?, tax_number = ?, account_id = ?, credit_limit_minor = ?, payment_terms_days = ?, notes = ?
     WHERE id = ?`
  ).run(
    nextType,
    name,
    phone,
    input.whatsappOptIn && phone ? 1 : 0,
    input.taxNumber?.trim() || null,
    linkedAccount.id,
    creditLimitMinor,
    paymentTermsDays,
    input.notes?.trim() || null,
    partyId
  );

  recordAuditLog(db, {
    action: 'UPDATE_PARTY',
    entityType: 'PARTY',
    entityId: partyId,
    actorName,
    details: `تحديث بيانات ${nextType === 'SUPPLIER' ? 'المورد' : 'العميل'}: ${name}`,
  });

  return listParties(db).find((p) => p.id === partyId)!;
}

function syncCustomerTravelersInternal(
  db: DatabaseSync,
  customerId: number,
  passengers?: BookingPassengerInput[]
): void {
  if (!Array.isArray(passengers) || passengers.length === 0) return;
  for (const pax of passengers) {
    const fullName = pax.fullName?.trim();
    if (!fullName) continue;
    const passportNumber = pax.passportNumber?.trim() || null;
    const nationality = pax.nationality?.trim() || null;
    const passportExpiry = pax.passportExpiry?.trim() || null;

    const existing = (
      passportNumber
        ? db
            .prepare(
              `SELECT id FROM customer_travelers
               WHERE customer_id = ? AND (LOWER(TRIM(full_name)) = LOWER(?) OR UPPER(TRIM(passport_number)) = UPPER(?))
               LIMIT 1`
            )
            .get(customerId, fullName, passportNumber)
        : db
            .prepare(
              `SELECT id FROM customer_travelers
               WHERE customer_id = ? AND LOWER(TRIM(full_name)) = LOWER(?)
               LIMIT 1`
            )
            .get(customerId, fullName)
    ) as { id?: number } | undefined;

    if (existing?.id) {
      db.prepare(
        `UPDATE customer_travelers
         SET full_name = ?,
             passport_number = COALESCE(?, passport_number),
             nationality = COALESCE(?, nationality),
             passport_expiry = COALESCE(?, passport_expiry)
         WHERE id = ?`
      ).run(fullName, passportNumber, nationality, passportExpiry, Number(existing.id));
    } else {
      db.prepare(
        `INSERT INTO customer_travelers (customer_id, full_name, passport_number, nationality, passport_expiry)
         VALUES (?, ?, ?, ?, ?)`
      ).run(customerId, fullName, passportNumber, nationality, passportExpiry);
    }
  }
}

export function listTravelers(db: DatabaseSync, customerId?: number): TravelerProfile[] {
  const rows = customerId
    ? db
        .prepare(
          `SELECT t.*, p.name AS customer_name
           FROM customer_travelers t
           JOIN parties p ON p.id = t.customer_id
           WHERE t.customer_id = ?
           ORDER BY t.id DESC`
        )
        .all(customerId)
    : db
        .prepare(
          `SELECT t.*, p.name AS customer_name
           FROM customer_travelers t
           JOIN parties p ON p.id = t.customer_id
           ORDER BY t.id DESC`
        )
        .all();

  return rows.map((r) => ({
    id: Number(r.id),
    customerId: Number(r.customer_id),
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    fullName: String(r.full_name),
    passportNumber: r.passport_number ? String(r.passport_number) : null,
    nationality: r.nationality ? String(r.nationality) : null,
    passportExpiry: r.passport_expiry ? String(r.passport_expiry) : null,
    notes: r.notes ? String(r.notes) : null,
    createdAt: String(r.created_at),
  }));
}

const ALLOWED_ATTACHMENT_MIMES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

function resolveAttachmentsBaseDir(): string {
  return path.resolve(path.dirname(resolveDatabasePath()), 'attachments');
}

function mapAttachmentRow(r: Record<string, unknown>): BookingAttachment {
  return {
    id: Number(r.id),
    bookingId: Number(r.booking_id),
    fileName: String(r.file_name),
    mimeType: String(r.mime_type),
    sizeBytes: Number(r.size_bytes),
    isCustomerVisible: Boolean(r.is_customer_visible),
    uploadedBy: r.uploaded_by ? String(r.uploaded_by) : null,
    createdAt: String(r.created_at),
  };
}

export function listAttachmentsByBooking(db: DatabaseSync, bookingId: number): BookingAttachment[] {
  const rows = db
    .prepare('SELECT id, booking_id, file_name, mime_type, size_bytes, is_customer_visible, uploaded_by, created_at FROM booking_attachments WHERE booking_id = ? ORDER BY id DESC')
    .all(bookingId);
  return rows.map(mapAttachmentRow);
}

export function addBookingAttachment(
  db: DatabaseSync,
  bookingId: number,
  input: { fileName: string; mimeType: string; contentBase64: string; isCustomerVisible?: boolean },
  actorName?: string | null
): BookingAttachment {
  const bookingRow = db.prepare('SELECT id, booking_number FROM bookings WHERE id = ?').get(bookingId) as
    | { id: number; booking_number: string }
    | undefined;
  if (!bookingRow) throw new Error('الحجز غير موجود');

  const mimeType = input.mimeType.trim().toLowerCase();
  const ext = ALLOWED_ATTACHMENT_MIMES[mimeType];
  if (!ext) {
    throw new Error('نوع الملف غير مدعوم — يُسمح فقط بملفات PDF و PNG و JPG و WEBP');
  }

  const rawName = path.basename(String(input.fileName || 'attachment')).trim();
  const cleanFileName = rawName.replace(/[^\w.\-\u0600-\u06FF ]+/g, '_').slice(0, 120) || `document.${ext}`;

  const rawB64 = String(input.contentBase64 || '').replace(/^data:[^;]+;base64,/i, '').trim();
  if (!rawB64) throw new Error('محتوى الملف فارغ');
  const buffer = Buffer.from(rawB64, 'base64');
  if (buffer.length === 0) throw new Error('تعذر قراءة محتوى الملف');
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error('حجم المرفق يتجاوز الحد الأقصى المسموح به (5 ميجابايت)');
  }

  const baseDir = resolveAttachmentsBaseDir();
  fs.mkdirSync(baseDir, { recursive: true });
  const storageKey = `${crypto.randomUUID()}.${ext}`;
  const targetPath = path.resolve(baseDir, storageKey);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new Error('مسار حفظ المرفق غير صالح');
  }
  fs.writeFileSync(targetPath, buffer);

  const isCustomerVisible = input.isCustomerVisible ? 1 : 0;
  const res = db
    .prepare(
      `INSERT INTO booking_attachments (booking_id, file_name, mime_type, size_bytes, is_customer_visible, storage_key, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(bookingId, cleanFileName, mimeType, buffer.length, isCustomerVisible, storageKey, actorName || 'النظام');

  const newId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'ADD_ATTACHMENT',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `رفع مرفق "${cleanFileName}" للحجز ${bookingRow.booking_number}`,
  });

  const row = db
    .prepare('SELECT id, booking_id, file_name, mime_type, size_bytes, is_customer_visible, uploaded_by, created_at FROM booking_attachments WHERE id = ?')
    .get(newId)!;
  return mapAttachmentRow(row);
}

export function toggleBookingAttachmentVisibility(
  db: DatabaseSync,
  attachmentId: number,
  isCustomerVisible: boolean,
  actorName?: string | null
): BookingAttachment {
  const existing = db.prepare('SELECT id, booking_id, file_name FROM booking_attachments WHERE id = ?').get(attachmentId) as
    | { id: number; booking_id: number; file_name: string }
    | undefined;
  if (!existing) throw new Error('المرفق غير موجود');
  db.prepare('UPDATE booking_attachments SET is_customer_visible = ? WHERE id = ?').run(isCustomerVisible ? 1 : 0, attachmentId);
  recordAuditLog(db, {
    action: 'UPDATE_ATTACHMENT_VISIBILITY',
    entityType: 'BOOKING',
    entityId: Number(existing.booking_id),
    actorName,
    details: `${isCustomerVisible ? 'إتاحة' : 'إخفاء'} المرفق "${existing.file_name}" في بوابة العميل`,
  });
  const updated = db
    .prepare('SELECT id, booking_id, file_name, mime_type, size_bytes, is_customer_visible, uploaded_by, created_at FROM booking_attachments WHERE id = ?')
    .get(attachmentId)!;
  return mapAttachmentRow(updated);
}

export function getBookingAttachmentContent(
  db: DatabaseSync,
  attachmentId: number
): { attachment: BookingAttachment; filePath: string } {
  const row = db.prepare('SELECT * FROM booking_attachments WHERE id = ?').get(attachmentId);
  if (!row) throw new Error('المرفق غير موجود');

  const baseDir = resolveAttachmentsBaseDir();
  const storageKey = path.basename(String(row.storage_key));
  const targetPath = path.resolve(baseDir, storageKey);
  if (!targetPath.startsWith(baseDir + path.sep) || !fs.existsSync(targetPath)) {
    throw new Error('ملف المرفق غير متوفر على الخادم');
  }

  return {
    attachment: mapAttachmentRow(row),
    filePath: targetPath,
  };
}

export function deleteBookingAttachment(
  db: DatabaseSync,
  attachmentId: number,
  actorName?: string | null
): void {
  const row = db.prepare('SELECT * FROM booking_attachments WHERE id = ?').get(attachmentId);
  if (!row) throw new Error('المرفق غير موجود');

  const baseDir = resolveAttachmentsBaseDir();
  const storageKey = path.basename(String(row.storage_key));
  const targetPath = path.resolve(baseDir, storageKey);
  if (targetPath.startsWith(baseDir + path.sep) && fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { force: true });
  }

  db.prepare('DELETE FROM booking_attachments WHERE id = ?').run(attachmentId);
  recordAuditLog(db, {
    action: 'DELETE_ATTACHMENT',
    entityType: 'BOOKING',
    entityId: Number(row.booking_id),
    actorName,
    details: `حذف مرفق "${String(row.file_name)}"`,
  });
}

function parseServiceDetailsJson(raw: unknown): BookingServiceDetails | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as BookingServiceDetails;
  } catch {
    return null;
  }
}

function mapBookingServiceItemRow(r: Record<string, unknown>): BookingServiceItem {
  const sellingMinor = Number(r.selling_minor);
  const sellingCurrencyRaw = r.selling_currency ? String(r.selling_currency) : 'USD';
  const sellingCurrency: SellingCurrency = isValidSellingCurrency(sellingCurrencyRaw) ? sellingCurrencyRaw : 'USD';
  return {
    id: Number(r.id),
    bookingId: Number(r.booking_id),
    serviceType: String(r.service_type) as BookingServiceType,
    supplierId: r.supplier_id !== null && r.supplier_id !== undefined ? Number(r.supplier_id) : null,
    supplierName: r.supplier_name ? String(r.supplier_name) : null,
    title: String(r.title),
    destination: String(r.destination),
    startDate: String(r.start_date),
    endDate: r.end_date ? String(r.end_date) : null,
    referenceCode: r.reference_code ? String(r.reference_code) : null,
    providerName: r.provider_name ? String(r.provider_name) : null,
    costCurrency: r.cost_currency ? String(r.cost_currency) : 'USD',
    exchangeRate: r.exchange_rate !== null && r.exchange_rate !== undefined ? Number(r.exchange_rate) : 1,
    costForeignMinor: r.cost_foreign_minor !== null && r.cost_foreign_minor !== undefined ? Number(r.cost_foreign_minor) : 0,
    costMinor: Number(r.cost_minor),
    sellingCurrency,
    sellingExchangeRate:
      r.selling_exchange_rate !== null && r.selling_exchange_rate !== undefined ? Number(r.selling_exchange_rate) : 1,
    sellingForeignMinor:
      r.selling_foreign_minor !== null && r.selling_foreign_minor !== undefined && Number(r.selling_foreign_minor) > 0
        ? Number(r.selling_foreign_minor)
        : sellingMinor,
    sellingMinor,
    details: parseServiceDetailsJson(r.details_json),
  };
}

function mapBookingRow(r: Record<string, unknown>): Booking {
  const sellingMinor = Number(r.selling_minor);
  const taxMinor = Number(r.tax_minor);
  const totalSellingMinor = Number(r.total_selling_minor);
  const sellingCurrencyRaw = r.selling_currency ? String(r.selling_currency) : 'USD';
  const sellingCurrency: SellingCurrency = isValidSellingCurrency(sellingCurrencyRaw) ? sellingCurrencyRaw : 'USD';
  const sellingForeignMinor =
    r.selling_foreign_minor !== null && r.selling_foreign_minor !== undefined && Number(r.selling_foreign_minor) > 0
      ? Number(r.selling_foreign_minor)
      : sellingMinor;
  const taxForeignMinor =
    r.tax_foreign_minor !== null && r.tax_foreign_minor !== undefined && Number(r.tax_foreign_minor) > 0
      ? Number(r.tax_foreign_minor)
      : sellingForeignMinor === sellingMinor
        ? taxMinor
        : 0;
  const totalSellingForeignMinor =
    r.total_selling_foreign_minor !== null &&
    r.total_selling_foreign_minor !== undefined &&
    Number(r.total_selling_foreign_minor) > 0
      ? Number(r.total_selling_foreign_minor)
      : totalSellingMinor;

  return {
    id: Number(r.id),
    bookingNumber: String(r.booking_number),
    serviceType: String(r.service_type) as BookingServiceType,
    status: String(r.status) as BookingStatus,
    customerId: Number(r.customer_id),
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    customerPhoneE164: r.customer_phone_e164 ? String(r.customer_phone_e164) : null,
    supplierId: r.supplier_id !== null && r.supplier_id !== undefined ? Number(r.supplier_id) : null,
    supplierName: r.supplier_name ? String(r.supplier_name) : null,
    title: String(r.title),
    destination: String(r.destination),
    travelDate: String(r.travel_date),
    returnDate: r.return_date ? String(r.return_date) : null,
    pnrReference: r.pnr_reference ? String(r.pnr_reference) : null,
    carrierOrHotel: r.carrier_or_hotel ? String(r.carrier_or_hotel) : null,
    serviceDetails: parseServiceDetailsJson(r.service_details_json),
    costCurrency: r.cost_currency ? String(r.cost_currency) : 'USD',
    exchangeRate: r.exchange_rate !== null && r.exchange_rate !== undefined ? Number(r.exchange_rate) : 1,
    costForeignMinor: r.cost_foreign_minor !== null && r.cost_foreign_minor !== undefined ? Number(r.cost_foreign_minor) : 0,
    costMinor: Number(r.cost_minor),
    sellingCurrency,
    sellingExchangeRate:
      r.selling_exchange_rate !== null && r.selling_exchange_rate !== undefined ? Number(r.selling_exchange_rate) : 1,
    sellingForeignMinor,
    sellingMinor,
    taxRatePercent: Number(r.tax_rate_percent),
    taxForeignMinor,
    taxMinor,
    totalSellingForeignMinor,
    totalSellingMinor,
    profitMinor: Number(r.profit_minor),
    paidAmountMinor: Number(r.paid_amount_minor),
    supplierPaidMinor: Number(r.supplier_paid_minor),
    journalEntryId: r.journal_entry_id !== null && r.journal_entry_id !== undefined ? Number(r.journal_entry_id) : null,
    agentUserId: r.agent_user_id !== null && r.agent_user_id !== undefined ? Number(r.agent_user_id) : null,
    agentName: r.agent_name ? String(r.agent_name) : null,
    agentCommissionMinor: r.agent_commission_minor !== null && r.agent_commission_minor !== undefined ? Number(r.agent_commission_minor) : 0,
    linkedInvoiceId: r.linked_invoice_id !== null && r.linked_invoice_id !== undefined ? Number(r.linked_invoice_id) : null,
    linkedInvoiceNumber: r.linked_invoice_number ? String(r.linked_invoice_number) : null,
    timeLimitDate: r.time_limit_date ? String(r.time_limit_date) : null,
    cancellationFeeMinor:
      r.cancellation_fee_minor !== null && r.cancellation_fee_minor !== undefined ? Number(r.cancellation_fee_minor) : 0,
    visaStage: r.visa_stage ? (String(r.visa_stage) as VisaStage) : null,
    visaStageUpdatedAt: r.visa_stage_updated_at ? String(r.visa_stage_updated_at) : null,
    notes: r.notes ? String(r.notes) : null,
    customerNotes: r.customer_notes ? String(r.customer_notes) : null,
    lastWhatsappReminderAt: r.last_whatsapp_reminder_at ? String(r.last_whatsapp_reminder_at) : null,
    reminderOutboxStatus: r.reminder_outbox_status ? (String(r.reminder_outbox_status) as OutboxStatus) : null,
    reminderScheduledAt: r.reminder_scheduled_at ? String(r.reminder_scheduled_at) : null,
    taxMode: r.tax_mode === 'PROFIT_MARGIN' ? 'PROFIT_MARGIN' : 'FULL_SELLING',
    paxPricing: (() => {
      if (!r.pax_pricing_json || typeof r.pax_pricing_json !== 'string') return null;
      try {
        return JSON.parse(r.pax_pricing_json) as BookingPaxPricing;
      } catch {
        return null;
      }
    })(),
    groupTourId: r.group_tour_id !== null && r.group_tour_id !== undefined ? Number(r.group_tour_id) : null,
    groupTourCode: r.group_tour_code ? String(r.group_tour_code) : null,
    groupTourTitle: r.group_tour_title ? String(r.group_tour_title) : null,
    allotmentId: r.allotment_id !== null && r.allotment_id !== undefined ? Number(r.allotment_id) : null,
    allotmentCode: r.allotment_code ? String(r.allotment_code) : null,
    allotmentTitle: r.allotment_title ? String(r.allotment_title) : null,
    allotmentUnits: r.allotment_units !== null && r.allotment_units !== undefined ? Number(r.allotment_units) : 0,
    roomLabel: r.room_label ? String(r.room_label) : null,
    roomType: r.room_type ? (String(r.room_type) as GroupRoomType) : null,
    portalToken: r.portal_token ? String(r.portal_token) : null,
    portalTokenExpiresAt: r.portal_token_expires_at ? String(r.portal_token_expires_at) : null,
    createdAt: String(r.created_at),
  };
}

function parseVisaDocsJson(raw: unknown): VisaDocumentsChecklist | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as VisaDocumentsChecklist;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      passportOriginal: Boolean(parsed.passportOriginal),
      personalPhoto: Boolean(parsed.personalPhoto),
      bankStatement: Boolean(parsed.bankStatement),
      flightAndHotel: Boolean(parsed.flightAndHotel),
      travelInsurance: Boolean(parsed.travelInsurance),
      appointmentConfirmed: Boolean(parsed.appointmentConfirmed),
      notes: typeof parsed.notes === 'string' && parsed.notes.trim() ? parsed.notes.trim() : null,
    };
  } catch {
    return null;
  }
}

export function listBookings(db: DatabaseSync): Booking[] {
  const rows = db
    .prepare(
      `SELECT b.*,
              c.name AS customer_name, c.phone_e164 AS customer_phone_e164,
              s.name AS supplier_name,
              u.full_name AS agent_name,
              gt.group_code AS group_tour_code, gt.title AS group_tour_title,
              al.allotment_code AS allotment_code, al.title AS allotment_title,
              (SELECT i.id FROM invoices i WHERE i.booking_id = b.id AND i.status = 'ISSUED' ORDER BY i.id DESC LIMIT 1) AS linked_invoice_id,
              (SELECT i.invoice_number FROM invoices i WHERE i.booking_id = b.id AND i.status = 'ISSUED' ORDER BY i.id DESC LIMIT 1) AS linked_invoice_number,
              (SELECT o.status FROM notification_outbox o WHERE o.reference_type = 'BOOKING' AND o.reference_id = b.id AND o.template_name = 'travel_reminder_v1' ORDER BY o.id DESC LIMIT 1) AS reminder_outbox_status,
              (SELECT o.scheduled_at FROM notification_outbox o WHERE o.reference_type = 'BOOKING' AND o.reference_id = b.id AND o.template_name = 'travel_reminder_v1' ORDER BY o.id DESC LIMIT 1) AS reminder_scheduled_at
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       LEFT JOIN parties s ON s.id = b.supplier_id
       LEFT JOIN users u ON u.id = b.agent_user_id
       LEFT JOIN group_tours gt ON gt.id = b.group_tour_id
       LEFT JOIN allotments al ON al.id = b.allotment_id
       ORDER BY b.id DESC`
    )
    .all();

  const paxRows = db.prepare('SELECT * FROM booking_passengers ORDER BY id ASC').all();
  const paxByBooking = new Map<number, BookingPassenger[]>();
  for (const p of paxRows) {
    const bId = Number(p.booking_id);
    const list = paxByBooking.get(bId) ?? [];
    list.push({
      id: Number(p.id),
      bookingId: bId,
      fullName: String(p.full_name),
      passportNumber: p.passport_number ? String(p.passport_number) : null,
      nationality: p.nationality ? String(p.nationality) : null,
      passportExpiry: p.passport_expiry ? String(p.passport_expiry) : null,
      visaDocs: parseVisaDocsJson(p.visa_docs_json),
    });
    paxByBooking.set(bId, list);
  }

  const itemRows = db
    .prepare(
      `SELECT si.*, p.name AS supplier_name
       FROM booking_service_items si
       LEFT JOIN parties p ON p.id = si.supplier_id
       ORDER BY si.sort_order ASC, si.id ASC`
    )
    .all();
  const itemsByBooking = new Map<number, BookingServiceItem[]>();
  for (const ir of itemRows) {
    const item = mapBookingServiceItemRow(ir);
    const list = itemsByBooking.get(item.bookingId) ?? [];
    list.push(item);
    itemsByBooking.set(item.bookingId, list);
  }

  const attRows = db
    .prepare('SELECT id, booking_id, file_name, mime_type, size_bytes, is_customer_visible, uploaded_by, created_at FROM booking_attachments ORDER BY id DESC')
    .all();
  const attByBooking = new Map<number, BookingAttachment[]>();
  for (const ar of attRows) {
    const att = mapAttachmentRow(ar);
    const list = attByBooking.get(att.bookingId) ?? [];
    list.push(att);
    attByBooking.set(att.bookingId, list);
  }

  return rows.map((r) => {
    const booking = mapBookingRow(r);
    booking.passengers = paxByBooking.get(booking.id) ?? [];
    booking.serviceItems = itemsByBooking.get(booking.id) ?? [];
    booking.attachments = attByBooking.get(booking.id) ?? [];
    return booking;
  });
}

export function getBookingById(db: DatabaseSync, id: number): Booking | null {
  const r = db
    .prepare(
      `SELECT b.*,
              c.name AS customer_name, c.phone_e164 AS customer_phone_e164,
              s.name AS supplier_name,
              u.full_name AS agent_name,
              gt.group_code AS group_tour_code, gt.title AS group_tour_title,
              al.allotment_code AS allotment_code, al.title AS allotment_title,
              (SELECT i.id FROM invoices i WHERE i.booking_id = b.id AND i.status = 'ISSUED' ORDER BY i.id DESC LIMIT 1) AS linked_invoice_id,
              (SELECT i.invoice_number FROM invoices i WHERE i.booking_id = b.id AND i.status = 'ISSUED' ORDER BY i.id DESC LIMIT 1) AS linked_invoice_number,
              (SELECT o.status FROM notification_outbox o WHERE o.reference_type = 'BOOKING' AND o.reference_id = b.id AND o.template_name = 'travel_reminder_v1' ORDER BY o.id DESC LIMIT 1) AS reminder_outbox_status,
              (SELECT o.scheduled_at FROM notification_outbox o WHERE o.reference_type = 'BOOKING' AND o.reference_id = b.id AND o.template_name = 'travel_reminder_v1' ORDER BY o.id DESC LIMIT 1) AS reminder_scheduled_at
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       LEFT JOIN parties s ON s.id = b.supplier_id
       LEFT JOIN users u ON u.id = b.agent_user_id
       LEFT JOIN group_tours gt ON gt.id = b.group_tour_id
       LEFT JOIN allotments al ON al.id = b.allotment_id
       WHERE b.id = ?`
    )
    .get(id);
  if (!r) return null;

  const paxRows = db.prepare('SELECT * FROM booking_passengers WHERE booking_id = ? ORDER BY id ASC').all(id);
  const itemRows = db
    .prepare(
      `SELECT si.*, p.name AS supplier_name
       FROM booking_service_items si
       LEFT JOIN parties p ON p.id = si.supplier_id
       WHERE si.booking_id = ?
       ORDER BY si.sort_order ASC, si.id ASC`
    )
    .all(id);

  const booking = mapBookingRow(r);
  booking.passengers = paxRows.map((p) => ({
    id: Number(p.id),
    bookingId: Number(p.booking_id),
    fullName: String(p.full_name),
    passportNumber: p.passport_number ? String(p.passport_number) : null,
    nationality: p.nationality ? String(p.nationality) : null,
    passportExpiry: p.passport_expiry ? String(p.passport_expiry) : null,
    visaDocs: parseVisaDocsJson(p.visa_docs_json),
  }));
  booking.serviceItems = itemRows.map((ir) => mapBookingServiceItemRow(ir));
  booking.attachments = listAttachmentsByBooking(db, id);
  return booking;
}

export function computeDefaultPortalExpiryIso(travelDate?: string | null): string {
  const nowPlus30 = Date.now() + 30 * 24 * 60 * 60 * 1000;
  let travelPlus14 = 0;
  if (travelDate && /^\d{4}-\d{2}-\d{2}/.test(travelDate.trim())) {
    const parsed = Date.parse(`${travelDate.trim().slice(0, 10)}T23:59:59Z`);
    if (Number.isFinite(parsed)) {
      travelPlus14 = parsed + 14 * 24 * 60 * 60 * 1000;
    }
  }
  return new Date(Math.max(nowPlus30, travelPlus14)).toISOString();
}

function assertPartyCreditLimitAllowed(
  db: DatabaseSync,
  partyId: number,
  additionalDebtMinor: number,
  baseCurrency: string,
  allowCreditOverride?: boolean
): void {
  if (allowCreditOverride || additionalDebtMinor <= 0) return;
  const party = listParties(db).find((p) => p.id === partyId);
  if (!party) return;
  const check = checkPartyCreditExposure({ party, additionalDebtMinor });
  if (check.exceeded) {
    throw new Error(
      `تجاوز الحد الائتماني المسموح للعميل "${party.name}": الرصيد المتوقع (${formatMoney(check.projectedBalanceMinor, baseCurrency)}) يتجاوز السقف المعتمد (${formatMoney(check.creditLimitMinor, baseCurrency)})`
    );
  }
}

export function createBooking(
  db: DatabaseSync,
  input: {
    serviceType: BookingServiceType;
    customerId?: number | null;
    customerName?: string | null;
    customerPhoneE164?: string | null;
    supplierId?: number | null;
    agentUserId?: number | null;
    title: string;
    destination: string;
    travelDate: string;
    returnDate?: string | null;
    pnrReference?: string | null;
    carrierOrHotel?: string | null;
    serviceDetails?: BookingServiceDetails | null;
    serviceItems?: BookingServiceItemInput[];
    costCurrency?: string;
    exchangeRate?: number;
    costForeignMinor?: number;
    costMinor: number;
    sellingCurrency?: string;
    sellingExchangeRate?: number;
    sellingForeignMinor?: number;
    sellingMinor: number;
    taxRatePercent: number;
    taxMode?: BookingTaxMode;
    paxPricing?: BookingPaxPricing | null;
    groupTourId?: number | null;
    allotmentId?: number | null;
    allotmentUnits?: number;
    roomLabel?: string | null;
    roomType?: GroupRoomType | null;
    confirmImmediately?: boolean;
    queueWhatsApp?: boolean;
    timeLimitDate?: string | null;
    notes?: string | null;
    customerNotes?: string | null;
    allowCreditOverride?: boolean;
    passengers?: BookingPassengerInput[];
    actorName?: string | null;
  }
): Booking {
  const settings = getAppSettings(db);
  const baseCurrency: SellingCurrency = isValidSellingCurrency(settings.currencyCode)
    ? settings.currencyCode
    : 'USD';

  const sellingCurrencyRaw = (input.sellingCurrency || baseCurrency).trim().toUpperCase();
  if (!isValidSellingCurrency(sellingCurrencyRaw)) {
    throw new Error('عملة البيع المسموحة في النظام هي الدينار (IQD) أو الدولار (USD) فقط');
  }
  const sellingCurrency: SellingCurrency = sellingCurrencyRaw;
  const sellingExchangeRate =
    sellingCurrency === baseCurrency ? 1 : Number(input.sellingExchangeRate || 1);
  if (!Number.isFinite(sellingExchangeRate) || sellingExchangeRate <= 0) {
    throw new Error('سعر صرف عملة البيع غير صالح');
  }

  const hasMultiItems = Array.isArray(input.serviceItems) && input.serviceItems.length > 0;
  const summary = hasMultiItems
    ? summarizeBookingServiceItems(input.serviceItems!, input.title, {
        baseCurrency,
        sellingCurrency,
        sellingExchangeRate,
      })
    : null;

  const effectiveServiceType = summary ? summary.primaryServiceType : input.serviceType;
  const title = summary ? summary.title : input.title.trim();
  const destination = summary ? summary.destination : input.destination.trim();
  const travelDate = summary ? summary.travelDate : input.travelDate;
  const returnDate = summary ? summary.returnDate : (input.returnDate?.trim() || null);
  const pnrReference = summary ? summary.pnrReference : (input.pnrReference?.trim() || null);
  const carrierOrHotel = summary ? summary.carrierOrHotel : (input.carrierOrHotel?.trim() || null);
  const effectiveSupplierId = input.supplierId ?? summary?.primarySupplierId ?? null;
  const effectiveServiceDetails = summary ? summary.serviceDetails : (input.serviceDetails || null);

  if (!title || !destination) {
    throw new Error('عنوان الحجز والوجهة مطلوبان');
  }

  if (effectiveSupplierId) {
    const supplierRow = db.prepare('SELECT id FROM parties WHERE id = ?').get(effectiveSupplierId);
    if (!supplierRow) throw new Error('المورد السياحي المحدد غير موجود');
  }

  if (summary) {
    for (const it of summary.items) {
      if (it.supplierId) {
        const sRow = db.prepare('SELECT id FROM parties WHERE id = ?').get(it.supplierId);
        if (!sRow) throw new Error(`المورد المحدد للخدمة "${it.title}" غير موجود`);
      }
    }
  }

  let agentRow: { id: number; full_name: string; commission_percent: number } | undefined;
  if (input.agentUserId) {
    agentRow = db
      .prepare('SELECT id, full_name, commission_percent FROM users WHERE id = ?')
      .get(input.agentUserId) as { id: number; full_name: string; commission_percent: number } | undefined;
    if (!agentRow) throw new Error('الموظف المسؤول غير موجود');
  }

  const rawCostCurrency = summary && summary.items.length === 1
    ? (summary.items[0].costCurrency || baseCurrency)
    : (input.costCurrency || baseCurrency).trim().toUpperCase().slice(0, 6);
  if (!isValidSupplierCurrency(rawCostCurrency)) {
    throw new Error('عملات الموردين المسموحة هي: الدينار (IQD)، الدولار (USD)، اليورو (EUR)، والريال السعودي (SAR) فقط');
  }
  const costCurrency = rawCostCurrency;
  const exchangeRate = summary && summary.items.length === 1
    ? Number(summary.items[0].exchangeRate || 1)
    : (costCurrency === baseCurrency ? 1 : Number(input.exchangeRate || 1));
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error('سعر صرف عملة المورد غير صالح');
  }
  const costForeignMinor = summary && summary.items.length === 1
    ? Number(summary.items[0].costForeignMinor ?? 0)
    : Number(input.costForeignMinor ?? 0);

  const effectiveCostMinor = summary
    ? summary.costMinor
    : costCurrency !== baseCurrency && costForeignMinor > 0
      ? convertForeignToBaseMinor(costForeignMinor, exchangeRate)
      : input.costMinor;

  const sellingForeignMinor = summary
    ? summary.sellingForeignMinor
    : sellingCurrency === baseCurrency
      ? input.sellingMinor
      : Number(input.sellingForeignMinor && input.sellingForeignMinor > 0 ? input.sellingForeignMinor : input.sellingMinor);

  const effectiveSellingMinor = summary
    ? summary.sellingMinor
    : sellingCurrency !== baseCurrency && input.sellingForeignMinor && input.sellingForeignMinor > 0
      ? convertForeignToBaseMinor(sellingForeignMinor, sellingExchangeRate)
      : input.sellingMinor;

  const taxMode: BookingTaxMode = input.taxMode === 'PROFIT_MARGIN' ? 'PROFIT_MARGIN' : 'FULL_SELLING';
  const pricing = calculateBookingPricing({
    costMinor: effectiveCostMinor,
    sellingMinor: effectiveSellingMinor,
    taxRatePercent: input.taxRatePercent,
    taxMode,
  });

  const taxForeignMinor =
    sellingCurrency === baseCurrency
      ? pricing.taxMinor
      : taxMode === 'PROFIT_MARGIN'
        ? Math.round(pricing.taxMinor / sellingExchangeRate)
        : Math.round((sellingForeignMinor * input.taxRatePercent) / 100);
  const totalSellingForeignMinor =
    sellingCurrency === baseCurrency
      ? pricing.totalSellingMinor
      : sellingForeignMinor + taxForeignMinor;

  const agentCommissionMinor = agentRow
    ? Math.max(0, Math.round((pricing.profitMinor * Number(agentRow.commission_percent)) / 100))
    : 0;

  const bookingId = runInTransaction(db, () => {
    // Resolve existing customer by ID or trimmed name, or auto-create a new CUSTOMER party
    let resolvedCustomerId: number | null =
      input.customerId && Number.isInteger(Number(input.customerId)) && Number(input.customerId) > 0
        ? Number(input.customerId)
        : null;

    if (resolvedCustomerId) {
      const existingById = db.prepare('SELECT id FROM parties WHERE id = ?').get(resolvedCustomerId);
      if (!existingById) throw new Error('العميل المحدد غير موجود');
    } else {
      const cleanCustomerName = (input.customerName || '').trim();
      if (!cleanCustomerName) {
        throw new Error('يرجى إدخال اسم العميل أو اختياره');
      }
      const normalizedTarget = cleanCustomerName.toLowerCase();
      const customerRows = db
        .prepare("SELECT id, name FROM parties WHERE party_type IN ('CUSTOMER', 'BOTH') ORDER BY id ASC")
        .all() as Array<{ id: number; name: string }>;
      const matched = customerRows.find((r) => String(r.name).trim().toLowerCase() === normalizedTarget);
      if (matched) {
        resolvedCustomerId = Number(matched.id);
      } else {
        const phone = normalizePhoneE164(input.customerPhoneE164);
        const arAcc = getAccountByCode(db, '1201');
        const createdPartyRes = db
          .prepare(
            `INSERT INTO parties (party_type, name, phone_e164, whatsapp_opt_in, tax_number, account_id, notes)
             VALUES ('CUSTOMER', ?, ?, ?, NULL, ?, ?)`
          )
          .run(cleanCustomerName, phone, phone ? 1 : 0, arAcc.id, 'تمت الإضافة تلقائياً من شاشة الحجز');
        resolvedCustomerId = Number(createdPartyRes.lastInsertRowid);
        recordAuditLog(db, {
          action: 'CREATE_PARTY',
          entityType: 'PARTY',
          entityId: resolvedCustomerId,
          actorName: input.actorName,
          details: `إضافة العميل "${cleanCustomerName}" تلقائياً عند إنشاء حجز جديد`,
        });
      }
    }

    const bookingNumber = nextSequenceNumber(db, 'bookings', 'BK');
    const initialStatus: BookingStatus = input.confirmImmediately ? 'CONFIRMED' : 'DRAFT';

    const hasVisaService =
      effectiveServiceType === 'VISA' ||
      Boolean(summary?.items.some((it) => it.serviceType === 'VISA'));

    const portalToken = crypto.randomBytes(18).toString('base64url');
    const portalTokenExpiresAt = computeDefaultPortalExpiryIso(travelDate);
    if (input.confirmImmediately) {
      assertPartyCreditLimitAllowed(db, resolvedCustomerId, pricing.totalSellingMinor, baseCurrency, input.allowCreditOverride);
    }

    const allotmentId = input.allotmentId ? Number(input.allotmentId) : null;
    const allotmentUnits = allotmentId ? Math.max(1, Math.round(Number(input.allotmentUnits || 1))) : 0;
    if (allotmentId) {
      const allotRow = db
        .prepare('SELECT id, title, status, total_units, used_units FROM allotments WHERE id = ?')
        .get(allotmentId) as
        | { id: number; title: string; status: string; total_units: number; used_units: number }
        | undefined;
      if (!allotRow) throw new Error('حصة المخزون (Allotment) المحددة غير موجودة');
      if (String(allotRow.status) !== 'ACTIVE') {
        throw new Error(`حصة المخزون "${allotRow.title}" ليست نشطة حالياً`);
      }
      const remaining = Number(allotRow.total_units) - Number(allotRow.used_units);
      if (allotmentUnits > remaining) {
        throw new Error(`المتبقي في حصة "${allotRow.title}" هو ${Math.max(0, remaining)} وحدة فقط`);
      }
      db.prepare('UPDATE allotments SET used_units = used_units + ? WHERE id = ?').run(allotmentUnits, allotmentId);
    }

    const res = db
      .prepare(
        `INSERT INTO bookings (
          booking_number, service_type, status, customer_id, supplier_id,
          title, destination, travel_date, return_date, pnr_reference, carrier_or_hotel,
          cost_currency, exchange_rate, cost_foreign_minor, cost_minor,
          selling_currency, selling_exchange_rate, selling_foreign_minor, selling_minor,
          tax_rate_percent, tax_foreign_minor, tax_minor, total_selling_foreign_minor, total_selling_minor,
          profit_minor, agent_user_id, agent_commission_minor, time_limit_date, notes, customer_notes, service_details_json,
          visa_stage, visa_stage_updated_at,
          tax_mode, pax_pricing_json, group_tour_id, allotment_id, allotment_units, room_label, room_type, portal_token, portal_token_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bookingNumber,
        effectiveServiceType,
        initialStatus,
        resolvedCustomerId,
        effectiveSupplierId,
        title,
        destination,
        travelDate,
        returnDate,
        pnrReference,
        carrierOrHotel,
        summary && summary.items.length > 1 ? baseCurrency : costCurrency,
        summary && summary.items.length > 1 ? 1 : exchangeRate,
        summary && summary.items.length > 1
          ? pricing.costMinor
          : costCurrency === baseCurrency
            ? effectiveCostMinor
            : costForeignMinor,
        pricing.costMinor,
        sellingCurrency,
        sellingExchangeRate,
        sellingCurrency === baseCurrency ? pricing.sellingMinor : sellingForeignMinor,
        pricing.sellingMinor,
        input.taxRatePercent,
        taxForeignMinor,
        pricing.taxMinor,
        totalSellingForeignMinor,
        pricing.totalSellingMinor,
        pricing.profitMinor,
        agentRow ? agentRow.id : null,
        agentCommissionMinor,
        input.timeLimitDate?.trim() || null,
        input.notes?.trim() || null,
        input.customerNotes?.trim() || null,
        effectiveServiceDetails ? JSON.stringify(effectiveServiceDetails) : null,
        hasVisaService ? 'DOCS_RECEIVED' : null,
        hasVisaService ? new Date().toISOString() : null,
        taxMode,
        input.paxPricing ? JSON.stringify(input.paxPricing) : null,
        input.groupTourId ? Number(input.groupTourId) : null,
        allotmentId,
        allotmentUnits,
        input.roomLabel?.trim() || null,
        input.roomType || null,
        portalToken,
        portalTokenExpiresAt
      );

    const newId = Number(res.lastInsertRowid);

    const itemsToPersist: BookingServiceItemInput[] = summary
      ? summary.items
      : [
          {
            serviceType: effectiveServiceType,
            supplierId: effectiveSupplierId,
            title,
            destination,
            startDate: travelDate,
            endDate: returnDate,
            referenceCode: pnrReference,
            providerName: carrierOrHotel,
            costCurrency,
            exchangeRate,
            costForeignMinor: costCurrency === baseCurrency ? effectiveCostMinor : costForeignMinor,
            costMinor: pricing.costMinor,
            sellingCurrency,
            sellingExchangeRate,
            sellingForeignMinor: sellingCurrency === baseCurrency ? pricing.sellingMinor : sellingForeignMinor,
            sellingMinor: pricing.sellingMinor,
            details: effectiveServiceDetails,
          },
        ];

    const insertItem = db.prepare(
      `INSERT INTO booking_service_items (
        booking_id, service_type, supplier_id, title, destination,
        start_date, end_date, reference_code, provider_name,
        cost_currency, exchange_rate, cost_foreign_minor, cost_minor,
        selling_currency, selling_exchange_rate, selling_foreign_minor, selling_minor,
        details_json, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    itemsToPersist.forEach((it, idx) => {
      insertItem.run(
        newId,
        it.serviceType,
        it.supplierId ?? effectiveSupplierId,
        it.title,
        it.destination,
        it.startDate,
        it.endDate ?? null,
        it.referenceCode ?? null,
        it.providerName ?? null,
        it.costCurrency || baseCurrency,
        it.exchangeRate ?? 1,
        it.costForeignMinor ?? it.costMinor,
        it.costMinor,
        it.sellingCurrency || sellingCurrency,
        it.sellingExchangeRate ?? sellingExchangeRate,
        it.sellingForeignMinor ?? it.sellingMinor,
        it.sellingMinor,
        it.details ? JSON.stringify(it.details) : null,
        idx
      );
    });

    if (Array.isArray(input.passengers)) {
      const insertPax = db.prepare(
        'INSERT INTO booking_passengers (booking_id, full_name, passport_number, nationality, passport_expiry, visa_docs_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const pax of input.passengers) {
        if (!pax.fullName?.trim()) continue;
        insertPax.run(
          newId,
          pax.fullName.trim(),
          pax.passportNumber?.trim() || null,
          pax.nationality?.trim() || null,
          pax.passportExpiry?.trim() || null,
          pax.visaDocs ? JSON.stringify(pax.visaDocs) : null
        );
      }
      syncCustomerTravelersInternal(db, resolvedCustomerId, input.passengers);
    }

    if (input.confirmImmediately) {
      postBookingConfirmationInternal(db, newId, Boolean(input.queueWhatsApp));
    }

    recordAuditLog(db, {
      action: 'CREATE_BOOKING',
      entityType: 'BOOKING',
      entityId: newId,
      actorName: input.actorName,
      details: `إنشاء حجز ${bookingNumber} (${initialStatus})${itemsToPersist.length > 1 ? ` · ${itemsToPersist.length} خدمات` : ''}${sellingCurrency !== baseCurrency ? ` · بيع بعملة ${sellingCurrency}` : ''}${costCurrency !== baseCurrency ? ` · تكلفة ${costCurrency}` : ''}`,
    });

    return newId;
  });

  return getBookingById(db, bookingId)!;
}

export function updateBooking(
  db: DatabaseSync,
  bookingId: number,
  input: {
    serviceType?: BookingServiceType;
    customerId?: number | null;
    customerName?: string | null;
    customerPhoneE164?: string | null;
    supplierId?: number | null;
    agentUserId?: number | null;
    title?: string;
    destination?: string;
    travelDate?: string;
    returnDate?: string | null;
    pnrReference?: string | null;
    carrierOrHotel?: string | null;
    serviceDetails?: BookingServiceDetails | null;
    serviceItems?: BookingServiceItemInput[];
    costCurrency?: string;
    exchangeRate?: number;
    costForeignMinor?: number;
    costMinor?: number;
    sellingCurrency?: string;
    sellingExchangeRate?: number;
    sellingForeignMinor?: number;
    sellingMinor?: number;
    taxRatePercent?: number;
    taxMode?: BookingTaxMode;
    paxPricing?: BookingPaxPricing | null;
    groupTourId?: number | null;
    roomLabel?: string | null;
    roomType?: GroupRoomType | null;
    timeLimitDate?: string | null;
    notes?: string | null;
    customerNotes?: string | null;
    passengers?: BookingPassengerInput[];
    actorName?: string | null;
  }
): Booking {
  const existing = getBookingById(db, bookingId);
  if (!existing) throw new Error('الحجز غير موجود');
  if (existing.status === 'CANCELLED') {
    throw new Error('لا يمكن تعديل حجز ملغى');
  }

  runInTransaction(db, () => {
    if (existing.status !== 'DRAFT') {
      // Operational edits only on confirmed/completed bookings to preserve posted GL integrity
      const pnrReference = input.pnrReference !== undefined ? (input.pnrReference?.trim() || null) : existing.pnrReference;
      const carrierOrHotel = input.carrierOrHotel !== undefined ? (input.carrierOrHotel?.trim() || null) : existing.carrierOrHotel;
      const timeLimitDate = input.timeLimitDate !== undefined ? (input.timeLimitDate?.trim() || null) : (existing.timeLimitDate ?? null);
      const notes = input.notes !== undefined ? (input.notes?.trim() || null) : existing.notes;
      const customerNotes =
        input.customerNotes !== undefined ? (input.customerNotes?.trim() || null) : (existing.customerNotes ?? null);

      const groupTourId =
        input.groupTourId !== undefined ? (input.groupTourId ? Number(input.groupTourId) : null) : (existing.groupTourId ?? null);
      const roomLabel =
        input.roomLabel !== undefined ? (input.roomLabel?.trim() || null) : (existing.roomLabel ?? null);
      const roomType =
        input.roomType !== undefined ? (input.roomType || null) : (existing.roomType ?? null);

      const serviceDetailsJson =
        input.serviceDetails !== undefined
          ? (input.serviceDetails ? JSON.stringify(input.serviceDetails) : null)
          : (existing.serviceDetails ? JSON.stringify(existing.serviceDetails) : null);

      db.prepare(
        `UPDATE bookings
         SET pnr_reference = ?, carrier_or_hotel = ?, time_limit_date = ?, notes = ?, customer_notes = ?,
             service_details_json = ?, group_tour_id = ?, room_label = ?, room_type = ?
         WHERE id = ?`
      ).run(pnrReference, carrierOrHotel, timeLimitDate, notes, customerNotes, serviceDetailsJson, groupTourId, roomLabel, roomType, bookingId);

      if (Array.isArray(input.serviceItems) && input.serviceItems.length > 0 && existing.serviceItems?.length) {
        const updateItemOp = db.prepare(
          'UPDATE booking_service_items SET reference_code = ?, provider_name = ?, details_json = COALESCE(?, details_json) WHERE id = ? AND booking_id = ?'
        );
        existing.serviceItems.forEach((existingItem, idx) => {
          const incoming = input.serviceItems?.[idx];
          if (!incoming) return;
          updateItemOp.run(
            incoming.referenceCode?.trim() || null,
            incoming.providerName?.trim() || null,
            incoming.details !== undefined ? (incoming.details ? JSON.stringify(incoming.details) : null) : null,
            existingItem.id,
            bookingId
          );
        });
      }

      if (Array.isArray(input.passengers)) {
        const existingVisaDocsByName = new Map(
          (existing.passengers || []).map((ep) => [ep.fullName.trim().toLowerCase(), ep.visaDocs ?? null])
        );
        db.prepare('DELETE FROM booking_passengers WHERE booking_id = ?').run(bookingId);
        const insertPax = db.prepare(
          'INSERT INTO booking_passengers (booking_id, full_name, passport_number, nationality, passport_expiry, visa_docs_json) VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const pax of input.passengers) {
          if (!pax.fullName?.trim()) continue;
          const cleanName = pax.fullName.trim();
          const preservedDocs =
            pax.visaDocs !== undefined ? pax.visaDocs : existingVisaDocsByName.get(cleanName.toLowerCase()) ?? null;
          insertPax.run(
            bookingId,
            cleanName,
            pax.passportNumber?.trim() || null,
            pax.nationality?.trim() || null,
            pax.passportExpiry?.trim() || null,
            preservedDocs ? JSON.stringify(preservedDocs) : null
          );
        }
        syncCustomerTravelersInternal(db, existing.customerId, input.passengers);
      }

      if (existing.status === 'CONFIRMED') {
        refreshPendingTravelReminderPayload(db, bookingId);
      }

      recordAuditLog(db, {
        action: 'UPDATE_BOOKING',
        entityType: 'BOOKING',
        entityId: bookingId,
        actorName: input.actorName,
        details: `تحديث البيانات التشغيلية للحجز ${existing.bookingNumber}`,
      });
      return;
    }

    // Full edit allowed for DRAFT bookings
    const settings = getAppSettings(db);
    const baseCurrency: SellingCurrency = isValidSellingCurrency(settings.currencyCode)
      ? settings.currencyCode
      : 'USD';

    const sellingCurrencyRaw = (input.sellingCurrency || existing.sellingCurrency || baseCurrency).trim().toUpperCase();
    if (!isValidSellingCurrency(sellingCurrencyRaw)) {
      throw new Error('عملة البيع المسموحة في النظام هي الدينار (IQD) أو الدولار (USD) فقط');
    }
    const sellingCurrency: SellingCurrency = sellingCurrencyRaw;
    const sellingExchangeRate =
      sellingCurrency === baseCurrency ? 1 : Number(input.sellingExchangeRate ?? existing.sellingExchangeRate ?? 1);
    if (!Number.isFinite(sellingExchangeRate) || sellingExchangeRate <= 0) {
      throw new Error('سعر صرف عملة البيع غير صالح');
    }

    const hasMultiItems = Array.isArray(input.serviceItems) && input.serviceItems.length > 0;
    const summary = hasMultiItems
      ? summarizeBookingServiceItems(input.serviceItems!, input.title || existing.title, {
          baseCurrency,
          sellingCurrency,
          sellingExchangeRate,
        })
      : null;

    const effectiveServiceType = summary ? summary.primaryServiceType : (input.serviceType || existing.serviceType);
    const title = summary ? summary.title : (input.title !== undefined ? input.title.trim() : existing.title);
    const destination = summary ? summary.destination : (input.destination !== undefined ? input.destination.trim() : existing.destination);
    const travelDate = summary ? summary.travelDate : (input.travelDate || existing.travelDate);
    const returnDate = summary ? summary.returnDate : (input.returnDate !== undefined ? (input.returnDate?.trim() || null) : existing.returnDate);
    const pnrReference = summary ? summary.pnrReference : (input.pnrReference !== undefined ? (input.pnrReference?.trim() || null) : existing.pnrReference);
    const carrierOrHotel = summary ? summary.carrierOrHotel : (input.carrierOrHotel !== undefined ? (input.carrierOrHotel?.trim() || null) : existing.carrierOrHotel);
    const effectiveSupplierId =
      input.supplierId !== undefined ? (input.supplierId ?? summary?.primarySupplierId ?? null) : (summary?.primarySupplierId ?? existing.supplierId);
    const effectiveServiceDetails = summary ? summary.serviceDetails : (input.serviceDetails !== undefined ? input.serviceDetails : existing.serviceDetails ?? null);

    if (!title || !destination) {
      throw new Error('عنوان الحجز والوجهة مطلوبان');
    }

    let resolvedCustomerId = existing.customerId;
    if (input.customerId && Number.isInteger(Number(input.customerId)) && Number(input.customerId) > 0) {
      const existingById = db.prepare('SELECT id FROM parties WHERE id = ?').get(Number(input.customerId));
      if (!existingById) throw new Error('العميل المحدد غير موجود');
      resolvedCustomerId = Number(input.customerId);
    } else if (input.customerName?.trim()) {
      const cleanName = input.customerName.trim();
      const customerRows = db
        .prepare("SELECT id, name FROM parties WHERE party_type IN ('CUSTOMER', 'BOTH') ORDER BY id ASC")
        .all() as Array<{ id: number; name: string }>;
      const matched = customerRows.find((r) => String(r.name).trim().toLowerCase() === cleanName.toLowerCase());
      if (matched) {
        resolvedCustomerId = Number(matched.id);
      } else {
        const phone = normalizePhoneE164(input.customerPhoneE164);
        const arAcc = getAccountByCode(db, '1201');
        const createdPartyRes = db
          .prepare(
            `INSERT INTO parties (party_type, name, phone_e164, whatsapp_opt_in, tax_number, account_id, notes)
             VALUES ('CUSTOMER', ?, ?, ?, NULL, ?, ?)`
          )
          .run(cleanName, phone, phone ? 1 : 0, arAcc.id, 'تمت الإضافة تلقائياً عند تعديل الحجز');
        resolvedCustomerId = Number(createdPartyRes.lastInsertRowid);
      }
    }

    const effectiveAgentId = input.agentUserId !== undefined ? input.agentUserId : existing.agentUserId;
    let agentRow: { id: number; commission_percent: number } | undefined;
    if (effectiveAgentId) {
      agentRow = db
        .prepare('SELECT id, commission_percent FROM users WHERE id = ?')
        .get(effectiveAgentId) as { id: number; commission_percent: number } | undefined;
      if (!agentRow) throw new Error('الموظف المسؤول غير موجود');
    }

    const rawCostCurrency =
      summary && summary.items.length === 1
        ? (summary.items[0].costCurrency || baseCurrency)
        : (input.costCurrency || existing.costCurrency || baseCurrency).trim().toUpperCase().slice(0, 6);
    if (!isValidSupplierCurrency(rawCostCurrency)) {
      throw new Error('عملات الموردين المسموحة هي: الدينار (IQD)، الدولار (USD)، اليورو (EUR)، والريال السعودي (SAR) فقط');
    }
    const costCurrency = rawCostCurrency;
    const exchangeRate =
      summary && summary.items.length === 1
        ? Number(summary.items[0].exchangeRate || 1)
        : (costCurrency === baseCurrency ? 1 : Number(input.exchangeRate ?? existing.exchangeRate ?? 1));
    const costForeignMinor =
      summary && summary.items.length === 1
        ? Number(summary.items[0].costForeignMinor ?? 0)
        : Number(input.costForeignMinor ?? existing.costForeignMinor ?? 0);

    const effectiveCostMinor = summary
      ? summary.costMinor
      : costCurrency !== baseCurrency && costForeignMinor > 0
        ? convertForeignToBaseMinor(costForeignMinor, exchangeRate)
        : (input.costMinor ?? existing.costMinor);

    const sellingForeignMinor = summary
      ? summary.sellingForeignMinor
      : sellingCurrency === baseCurrency
        ? (input.sellingMinor ?? existing.sellingMinor)
        : Number(
            input.sellingForeignMinor && input.sellingForeignMinor > 0
              ? input.sellingForeignMinor
              : (input.sellingMinor ?? existing.sellingForeignMinor ?? existing.sellingMinor)
          );

    const effectiveSellingMinor = summary
      ? summary.sellingMinor
      : sellingCurrency !== baseCurrency && sellingForeignMinor > 0
        ? convertForeignToBaseMinor(sellingForeignMinor, sellingExchangeRate)
        : (input.sellingMinor ?? existing.sellingMinor);

    const taxRatePercent = input.taxRatePercent ?? existing.taxRatePercent;
    const taxMode: BookingTaxMode = input.taxMode ?? existing.taxMode ?? 'FULL_SELLING';
    const pricing = calculateBookingPricing({
      costMinor: effectiveCostMinor,
      sellingMinor: effectiveSellingMinor,
      taxRatePercent,
      taxMode,
    });
    const taxForeignMinor =
      sellingCurrency === baseCurrency
        ? pricing.taxMinor
        : taxMode === 'PROFIT_MARGIN'
          ? Math.round(pricing.taxMinor / sellingExchangeRate)
          : Math.round((sellingForeignMinor * taxRatePercent) / 100);
    const totalSellingForeignMinor =
      sellingCurrency === baseCurrency ? pricing.totalSellingMinor : sellingForeignMinor + taxForeignMinor;
    const agentCommissionMinor = agentRow
      ? Math.max(0, Math.round((pricing.profitMinor * Number(agentRow.commission_percent)) / 100))
      : 0;

    const timeLimitDate =
      input.timeLimitDate !== undefined ? (input.timeLimitDate?.trim() || null) : (existing.timeLimitDate ?? null);
    const notes = input.notes !== undefined ? (input.notes?.trim() || null) : existing.notes;
    const customerNotes =
      input.customerNotes !== undefined ? (input.customerNotes?.trim() || null) : (existing.customerNotes ?? null);
    const effectivePaxPricing =
      input.paxPricing !== undefined ? input.paxPricing : (existing.paxPricing ?? null);
    const groupTourId =
      input.groupTourId !== undefined ? (input.groupTourId ? Number(input.groupTourId) : null) : (existing.groupTourId ?? null);
    const roomLabel =
      input.roomLabel !== undefined ? (input.roomLabel?.trim() || null) : (existing.roomLabel ?? null);
    const roomType =
      input.roomType !== undefined ? (input.roomType || null) : (existing.roomType ?? null);

    db.prepare(
      `UPDATE bookings SET
        service_type = ?, customer_id = ?, supplier_id = ?,
        title = ?, destination = ?, travel_date = ?, return_date = ?, pnr_reference = ?, carrier_or_hotel = ?,
        cost_currency = ?, exchange_rate = ?, cost_foreign_minor = ?, cost_minor = ?,
        selling_currency = ?, selling_exchange_rate = ?, selling_foreign_minor = ?, selling_minor = ?,
        tax_rate_percent = ?, tax_foreign_minor = ?, tax_minor = ?, total_selling_foreign_minor = ?, total_selling_minor = ?,
        profit_minor = ?, agent_user_id = ?, agent_commission_minor = ?, time_limit_date = ?, notes = ?, customer_notes = ?, service_details_json = ?,
        tax_mode = ?, pax_pricing_json = ?, group_tour_id = ?, room_label = ?, room_type = ?
       WHERE id = ?`
    ).run(
      effectiveServiceType,
      resolvedCustomerId,
      effectiveSupplierId,
      title,
      destination,
      travelDate,
      returnDate,
      pnrReference,
      carrierOrHotel,
      summary && summary.items.length > 1 ? baseCurrency : costCurrency,
      summary && summary.items.length > 1 ? 1 : exchangeRate,
      summary && summary.items.length > 1
        ? pricing.costMinor
        : costCurrency === baseCurrency
          ? effectiveCostMinor
          : costForeignMinor,
      pricing.costMinor,
      sellingCurrency,
      sellingExchangeRate,
      sellingCurrency === baseCurrency ? pricing.sellingMinor : sellingForeignMinor,
      pricing.sellingMinor,
      taxRatePercent,
      taxForeignMinor,
      pricing.taxMinor,
      totalSellingForeignMinor,
      pricing.totalSellingMinor,
      pricing.profitMinor,
      agentRow ? agentRow.id : null,
      agentCommissionMinor,
      timeLimitDate,
      notes,
      customerNotes,
      effectiveServiceDetails ? JSON.stringify(effectiveServiceDetails) : null,
      taxMode,
      effectivePaxPricing ? JSON.stringify(effectivePaxPricing) : null,
      groupTourId,
      roomLabel,
      roomType,
      bookingId
    );

    const itemsToPersist: BookingServiceItemInput[] = summary
      ? summary.items
      : [
          {
            serviceType: effectiveServiceType,
            supplierId: effectiveSupplierId,
            title,
            destination,
            startDate: travelDate,
            endDate: returnDate,
            referenceCode: pnrReference,
            providerName: carrierOrHotel,
            costCurrency,
            exchangeRate,
            costForeignMinor: costCurrency === baseCurrency ? effectiveCostMinor : costForeignMinor,
            costMinor: pricing.costMinor,
            sellingCurrency,
            sellingExchangeRate,
            sellingForeignMinor: sellingCurrency === baseCurrency ? pricing.sellingMinor : sellingForeignMinor,
            sellingMinor: pricing.sellingMinor,
            details: effectiveServiceDetails,
          },
        ];

    db.prepare('DELETE FROM booking_service_items WHERE booking_id = ?').run(bookingId);
    const insertItem = db.prepare(
      `INSERT INTO booking_service_items (
        booking_id, service_type, supplier_id, title, destination,
        start_date, end_date, reference_code, provider_name,
        cost_currency, exchange_rate, cost_foreign_minor, cost_minor,
        selling_currency, selling_exchange_rate, selling_foreign_minor, selling_minor,
        details_json, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    itemsToPersist.forEach((it, idx) => {
      insertItem.run(
        bookingId,
        it.serviceType,
        it.supplierId ?? effectiveSupplierId,
        it.title,
        it.destination,
        it.startDate,
        it.endDate ?? null,
        it.referenceCode ?? null,
        it.providerName ?? null,
        it.costCurrency || baseCurrency,
        it.exchangeRate ?? 1,
        it.costForeignMinor ?? it.costMinor,
        it.costMinor,
        it.sellingCurrency || sellingCurrency,
        it.sellingExchangeRate ?? sellingExchangeRate,
        it.sellingForeignMinor ?? it.sellingMinor,
        it.sellingMinor,
        it.details ? JSON.stringify(it.details) : null,
        idx
      );
    });

    if (Array.isArray(input.passengers)) {
      const existingVisaDocsByName = new Map(
        (existing.passengers || []).map((ep) => [ep.fullName.trim().toLowerCase(), ep.visaDocs ?? null])
      );
      db.prepare('DELETE FROM booking_passengers WHERE booking_id = ?').run(bookingId);
      const insertPax = db.prepare(
        'INSERT INTO booking_passengers (booking_id, full_name, passport_number, nationality, passport_expiry, visa_docs_json) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const pax of input.passengers) {
        if (!pax.fullName?.trim()) continue;
        const cleanName = pax.fullName.trim();
        const preservedDocs =
          pax.visaDocs !== undefined ? pax.visaDocs : existingVisaDocsByName.get(cleanName.toLowerCase()) ?? null;
        insertPax.run(
          bookingId,
          cleanName,
          pax.passportNumber?.trim() || null,
          pax.nationality?.trim() || null,
          pax.passportExpiry?.trim() || null,
          preservedDocs ? JSON.stringify(preservedDocs) : null
        );
      }
      syncCustomerTravelersInternal(db, resolvedCustomerId, input.passengers);
    }

    recordAuditLog(db, {
      action: 'UPDATE_BOOKING',
      entityType: 'BOOKING',
      entityId: bookingId,
      actorName: input.actorName,
      details: `تعديل تفاصيل الحجز المبدئي ${existing.bookingNumber}`,
    });
  });

  return getBookingById(db, bookingId)!;
}

function postBookingConfirmationInternal(db: DatabaseSync, bookingId: number, queueWhatsApp: boolean): void {
  const b = db
    .prepare(
      `SELECT b.*, c.name AS customer_name, c.phone_e164 AS customer_phone, c.whatsapp_opt_in AS customer_opt_in, c.account_id AS customer_account_id,
              s.account_id AS supplier_account_id
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       LEFT JOIN parties s ON s.id = b.supplier_id
       WHERE b.id = ?`
    )
    .get(bookingId);
  if (!b) throw new Error('الحجز غير موجود');

  const vatOutputAcc = getAccountByCode(db, '2201');
  const fallbackApAcc = getAccountByCode(db, '2101');
  const serviceItemRows = db
    .prepare(
      `SELECT si.*, p.account_id AS supplier_account_id
       FROM booking_service_items si
       LEFT JOIN parties p ON p.id = si.supplier_id
       WHERE si.booking_id = ?
       ORDER BY si.sort_order ASC, si.id ASC`
    )
    .all(bookingId);

  let lines: JournalLineInput[];

  if (serviceItemRows.length > 1) {
    lines = [
      {
        accountId: Number(b.customer_account_id),
        debitMinor: Number(b.total_selling_minor),
        creditMinor: 0,
        memo: `استحقاق حجز ${String(b.booking_number)} — ${String(b.title)}`,
      },
    ];

    for (const itemRow of serviceItemRows) {
      const st = String(itemRow.service_type) as BookingServiceType;
      const { revenueAcc, costAcc } = resolveBookingAccountsForService(db, st);
      const itemSell = Number(itemRow.selling_minor);
      const itemCost = Number(itemRow.cost_minor);
      if (itemSell > 0) {
        lines.push({
          accountId: revenueAcc.id,
          debitMinor: 0,
          creditMinor: itemSell,
          memo: `إيراد ${String(itemRow.title)} — ${String(b.booking_number)}`,
        });
      }
      if (itemCost > 0) {
        const itemApAccId = itemRow.supplier_account_id
          ? Number(itemRow.supplier_account_id)
          : b.supplier_account_id
            ? Number(b.supplier_account_id)
            : fallbackApAcc.id;
        lines.push({
          accountId: costAcc.id,
          debitMinor: itemCost,
          creditMinor: 0,
          memo: `تكلفة ${String(itemRow.title)} — ${String(b.booking_number)}`,
        });
        lines.push({
          accountId: itemApAccId,
          debitMinor: 0,
          creditMinor: itemCost,
          memo: `مستحق مورد ${String(itemRow.title)} — ${String(b.booking_number)}`,
        });
      }
    }

    if (Number(b.tax_minor) > 0) {
      lines.push({
        accountId: vatOutputAcc.id,
        debitMinor: 0,
        creditMinor: Number(b.tax_minor),
        memo: `ضريبة مخرجات حجز ${String(b.booking_number)}`,
      });
    }

    validateJournalLines(lines);
  } else {
    const { revenueAcc, costAcc } = resolveBookingAccountsForService(db, String(b.service_type) as BookingServiceType);
    lines = buildBookingJournalLines({
      bookingNumber: String(b.booking_number),
      title: String(b.title),
      costMinor: Number(b.cost_minor),
      sellingMinor: Number(b.selling_minor),
      taxMinor: Number(b.tax_minor),
      totalSellingMinor: Number(b.total_selling_minor),
      accounts: {
        customerAccountId: Number(b.customer_account_id),
        supplierAccountId: b.supplier_account_id ? Number(b.supplier_account_id) : Number(b.cost_minor) > 0 ? fallbackApAcc.id : null,
        revenueAccountId: revenueAcc.id,
        costAccountId: costAcc.id,
        vatOutputAccountId: vatOutputAcc.id,
      },
    });
  }

  const entryId = insertJournalEntryInternal(db, {
    entryDate: new Date().toISOString().slice(0, 10),
    description: `اعتماد حجز سياحي ${String(b.booking_number)} — ${String(b.customer_name)}`,
    referenceType: 'BOOKING',
    referenceId: bookingId,
    lines,
  });

  db.prepare("UPDATE bookings SET status = 'CONFIRMED', journal_entry_id = ? WHERE id = ?").run(entryId, bookingId);

  const phone = b.customer_phone ? String(b.customer_phone) : null;
  const optedIn = Boolean(b.customer_opt_in);
  if (queueWhatsApp && phone) {
    const settings = getAppSettings(db);
    const bookingCurrency =
      b.selling_currency && isValidSellingCurrency(String(b.selling_currency))
        ? String(b.selling_currency)
        : settings.currencyCode;
    const totalInBookingCurrency = Number(b.total_selling_foreign_minor || b.total_selling_minor);
    const payload = buildWhatsAppBookingPayload({
      companyName: settings.companyName,
      customerName: String(b.customer_name),
      bookingNumber: String(b.booking_number),
      destination: String(b.destination),
      travelDate: String(b.travel_date),
      pnrReference: b.pnr_reference ? String(b.pnr_reference) : null,
      totalSellingMinor: totalInBookingCurrency,
      currencyCode: bookingCurrency,
    });

    db.prepare(
      `INSERT INTO notification_outbox
       (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
       VALUES ('WHATSAPP', ?, 'booking_confirmed_v1', ?, 'BOOKING', ?, ?)`
    ).run(phone, JSON.stringify(payload), bookingId, optedIn ? 'PENDING' : 'SKIPPED');
  }

  const settings = getAppSettings(db);
  if (settings.autoReminderEnabled) {
    scheduleTravelReminderForBookingInternal(db, bookingId, settings);
  }

  awardLoyaltyForBookingConfirmationInternal(
    db,
    bookingId,
    Number(b.customer_id),
    String(b.booking_number),
    'النظام'
  );
}

function computeRemainingInSellingCurrency(b: Record<string, unknown>, baseCurrency: string): {
  remainingMinor: number;
  currencyCode: string;
} {
  const sellingCurrency =
    b.selling_currency && isValidSellingCurrency(String(b.selling_currency))
      ? String(b.selling_currency)
      : baseCurrency;
  const totalBase = Number(b.total_selling_minor);
  const paidBase = Number(b.paid_amount_minor);
  if (sellingCurrency === baseCurrency) {
    return {
      remainingMinor: Math.max(0, totalBase - paidBase),
      currencyCode: baseCurrency,
    };
  }
  const totalForeign = Number(b.total_selling_foreign_minor || totalBase);
  const paidRatio = totalBase > 0 ? Math.min(1, Math.max(0, paidBase / totalBase)) : 0;
  const paidForeign = Math.round(totalForeign * paidRatio);
  return {
    remainingMinor: Math.max(0, totalForeign - paidForeign),
    currencyCode: sellingCurrency,
  };
}

function scheduleTravelReminderForBookingInternal(
  db: DatabaseSync,
  bookingId: number,
  settings: AppSettings
): 'SCHEDULED' | 'SKIPPED' | 'UNCHANGED' {
  const b = db
    .prepare(
      `SELECT b.*, c.name AS customer_name, c.phone_e164 AS customer_phone, c.whatsapp_opt_in AS customer_opt_in
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       WHERE b.id = ? AND b.status = 'CONFIRMED'`
    )
    .get(bookingId);
  if (!b) return 'UNCHANGED';

  const todayIso = new Date().toISOString().slice(0, 10);
  const travelIso = String(b.travel_date).slice(0, 10);
  if (travelIso < todayIso) return 'UNCHANGED';

  const phone = b.customer_phone ? String(b.customer_phone) : null;
  if (!phone) return 'SKIPPED';

  const existing = db
    .prepare(
      "SELECT id FROM notification_outbox WHERE template_name = 'travel_reminder_v1' AND reference_type = 'BOOKING' AND reference_id = ?"
    )
    .get(bookingId);
  if (existing) return 'UNCHANGED';

  const scheduledAt = computeReminderScheduleTimestamp(travelIso, settings.autoReminderLeadHours ?? 24);
  if (!scheduledAt) return 'UNCHANGED';

  const { remainingMinor, currencyCode } = computeRemainingInSellingCurrency(b, settings.currencyCode);
  const payload = buildWhatsAppTravelReminderPayload({
    companyName: settings.companyName,
    customerName: String(b.customer_name),
    bookingNumber: String(b.booking_number),
    destination: String(b.destination),
    travelDate: travelIso,
    pnrReference: b.pnr_reference ? String(b.pnr_reference) : null,
    remainingMinor,
    currencyCode,
  });

  const optedIn = Boolean(b.customer_opt_in);
  db.prepare(
    `INSERT INTO notification_outbox
     (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status, scheduled_at)
     VALUES ('WHATSAPP', ?, 'travel_reminder_v1', ?, 'BOOKING', ?, ?, ?)`
  ).run(phone, JSON.stringify(payload), bookingId, optedIn ? 'PENDING' : 'SKIPPED', scheduledAt);

  return optedIn ? 'SCHEDULED' : 'SKIPPED';
}

function refreshPendingTravelReminderPayload(db: DatabaseSync, bookingId: number): void {
  const pending = db
    .prepare(
      "SELECT id FROM notification_outbox WHERE template_name = 'travel_reminder_v1' AND reference_type = 'BOOKING' AND reference_id = ? AND status = 'PENDING'"
    )
    .get(bookingId) as { id?: number } | undefined;
  if (!pending?.id) return;

  const b = db
    .prepare(
      `SELECT b.*, c.name AS customer_name
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       WHERE b.id = ?`
    )
    .get(bookingId);
  if (!b) return;

  const settings = getAppSettings(db);
  const { remainingMinor, currencyCode } = computeRemainingInSellingCurrency(b, settings.currencyCode);
  const payload = buildWhatsAppTravelReminderPayload({
    companyName: settings.companyName,
    customerName: String(b.customer_name),
    bookingNumber: String(b.booking_number),
    destination: String(b.destination),
    travelDate: String(b.travel_date).slice(0, 10),
    pnrReference: b.pnr_reference ? String(b.pnr_reference) : null,
    remainingMinor,
    currencyCode,
  });

  db.prepare('UPDATE notification_outbox SET payload_json = ? WHERE id = ?').run(JSON.stringify(payload), pending.id);
}

function cancelPendingTravelRemindersForBooking(db: DatabaseSync, bookingId: number): void {
  db.prepare(
    `UPDATE notification_outbox
     SET status = 'SKIPPED', last_error = 'تم إتمام أو إلغاء الحجز قبل موعد التذكير'
     WHERE template_name = 'travel_reminder_v1' AND reference_type = 'BOOKING' AND reference_id = ? AND status = 'PENDING'`
  ).run(bookingId);
}

export function confirmBooking(
  db: DatabaseSync,
  bookingId: number,
  queueWhatsApp = true,
  actorName?: string | null,
  allowCreditOverride = false
): Booking {
  const settings = getAppSettings(db);
  runInTransaction(db, () => {
    const b = db
      .prepare('SELECT status, booking_number, customer_id, total_selling_minor FROM bookings WHERE id = ?')
      .get(bookingId) as
      | { status: string; booking_number: string; customer_id: number; total_selling_minor: number }
      | undefined;
    if (!b) throw new Error('الحجز غير موجود');
    if (String(b.status) !== 'DRAFT') {
      throw new Error('يمكن اعتماد الحجوزات المبدئية فقط');
    }
    assertPartyCreditLimitAllowed(
      db,
      Number(b.customer_id),
      Number(b.total_selling_minor),
      settings.currencyCode,
      allowCreditOverride
    );
    postBookingConfirmationInternal(db, bookingId, queueWhatsApp);
    recordAuditLog(db, {
      action: 'CONFIRM_BOOKING',
      entityType: 'BOOKING',
      entityId: bookingId,
      actorName,
      details: `اعتماد وترحيل قيد الحجز ${String(b.booking_number)}`,
    });
  });
  return getBookingById(db, bookingId)!;
}

export function completeBooking(db: DatabaseSync, bookingId: number, actorName?: string | null): Booking {
  const b = db.prepare('SELECT status, booking_number FROM bookings WHERE id = ?').get(bookingId);
  if (!b) throw new Error('الحجز غير موجود');
  if (String(b.status) !== 'CONFIRMED') {
    throw new Error('يجب أن يكون الحجز مؤكداً قبل إتمامه');
  }
  db.prepare("UPDATE bookings SET status = 'COMPLETED' WHERE id = ?").run(bookingId);
  cancelPendingTravelRemindersForBooking(db, bookingId);
  recordAuditLog(db, {
    action: 'COMPLETE_BOOKING',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `إتمام رحلة الحجز ${String(b.booking_number)}`,
  });
  return getBookingById(db, bookingId)!;
}

export function cancelBooking(
  db: DatabaseSync,
  bookingId: number,
  actorName?: string | null,
  options?: {
    penaltyMinor?: number;
    refundMinor?: number;
    refundAccountCode?: string;
    refundDate?: string;
  }
): Booking {
  const penaltyMinor = options?.penaltyMinor !== undefined ? Math.round(Number(options.penaltyMinor)) : 0;
  const refundMinor = options?.refundMinor !== undefined ? Math.round(Number(options.refundMinor)) : 0;
  if (!Number.isInteger(penaltyMinor) || penaltyMinor < 0) {
    throw new Error('قيمة غرامة الإلغاء غير صالحة');
  }
  if (!Number.isInteger(refundMinor) || refundMinor < 0) {
    throw new Error('مبلغ الاسترجاع للعميل غير صالح');
  }

  runInTransaction(db, () => {
    const b = db
      .prepare('SELECT status, journal_entry_id, booking_number, customer_id FROM bookings WHERE id = ?')
      .get(bookingId) as
      | { status: string; journal_entry_id: number | null; booking_number: string; customer_id: number }
      | undefined;
    if (!b) throw new Error('الحجز غير موجود');
    if (String(b.status) === 'CANCELLED') {
      throw new Error('هذا الحجز ملغى مسبقاً');
    }

    const bookingEntryId = b.journal_entry_id !== null && b.journal_entry_id !== undefined ? Number(b.journal_entry_id) : null;
    if (bookingEntryId !== null) {
      const entryRow = db.prepare('SELECT status FROM journal_entries WHERE id = ?').get(bookingEntryId);
      if (entryRow && String(entryRow.status) === 'POSTED') {
        reverseJournalEntryInternal(db, bookingEntryId, actorName);
      }
    }

    const linkedInvoices = db
      .prepare("SELECT id, journal_entry_id FROM invoices WHERE booking_id = ? AND status = 'ISSUED'")
      .all(bookingId) as Array<{ id: number; journal_entry_id: number | null }>;
    for (const inv of linkedInvoices) {
      if (inv.journal_entry_id && Number(inv.journal_entry_id) !== bookingEntryId) {
        const invEntry = db.prepare('SELECT status FROM journal_entries WHERE id = ?').get(Number(inv.journal_entry_id));
        if (invEntry && String(invEntry.status) === 'POSTED') {
          reverseJournalEntryInternal(db, Number(inv.journal_entry_id), actorName);
        }
      }
      db.prepare("UPDATE invoices SET status = 'CANCELLED' WHERE id = ?").run(Number(inv.id));
    }

    const todayIso = options?.refundDate?.slice(0, 10) || new Date().toISOString().slice(0, 10);
    if (penaltyMinor > 0) {
      const customerRow = db.prepare('SELECT account_id, name FROM parties WHERE id = ?').get(Number(b.customer_id)) as {
        account_id: number;
        name: string;
      };
      const penaltyRevAcc = getAccountByCode(db, '4202');
      insertJournalEntryInternal(db, {
        entryDate: todayIso,
        description: `رسوم / غرامة إلغاء الحجز ${String(b.booking_number)} — ${customerRow.name}`,
        referenceType: 'BOOKING_PENALTY',
        referenceId: bookingId,
        lines: [
          {
            accountId: Number(customerRow.account_id),
            debitMinor: penaltyMinor,
            creditMinor: 0,
            memo: `غرامة إلغاء حجز ${String(b.booking_number)}`,
          },
          {
            accountId: penaltyRevAcc.id,
            debitMinor: 0,
            creditMinor: penaltyMinor,
            memo: `إيراد غرامة إلغاء ${String(b.booking_number)}`,
          },
        ],
      });
    }

    if (refundMinor > 0) {
      createVoucherInternal(db, {
        voucherType: 'PAYMENT',
        paymentAccountCode: options?.refundAccountCode || '1102',
        partyId: Number(b.customer_id),
        bookingId,
        voucherDate: todayIso,
        amountMinor: refundMinor,
        notes: `استرجاع مبلغ للعميل بعد إلغاء الحجز ${String(b.booking_number)}`,
        queueWhatsApp: false,
        actorName,
      });
    }

    const bAllot = db
      .prepare('SELECT allotment_id, allotment_units FROM bookings WHERE id = ?')
      .get(bookingId) as { allotment_id: number | null; allotment_units: number | null } | undefined;
    if (bAllot?.allotment_id && Number(bAllot.allotment_units || 0) > 0) {
      db.prepare('UPDATE allotments SET used_units = MAX(0, used_units - ?) WHERE id = ?').run(
        Number(bAllot.allotment_units),
        Number(bAllot.allotment_id)
      );
    }

    db.prepare("UPDATE bookings SET status = 'CANCELLED', cancellation_fee_minor = ? WHERE id = ?").run(
      penaltyMinor,
      bookingId
    );
    cancelPendingTravelRemindersForBooking(db, bookingId);
    const settings = getAppSettings(db);
    const extraParts: string[] = [];
    if (penaltyMinor > 0) extraParts.push(`غرامة إلغاء: ${formatMoney(penaltyMinor, settings.currencyCode)}`);
    if (refundMinor > 0) extraParts.push(`استرجاع: ${formatMoney(refundMinor, settings.currencyCode)}`);
    recordAuditLog(db, {
      action: 'CANCEL_BOOKING',
      entityType: 'BOOKING',
      entityId: bookingId,
      actorName,
      details: `إلغاء حجز ${String(b.booking_number)}${extraParts.length ? ` (${extraParts.join(' · ')})` : ''}`,
    });
  });
  return getBookingById(db, bookingId)!;
}

export function recordBookingPayment(
  db: DatabaseSync,
  bookingId: number,
  input: {
    direction: 'CUSTOMER_RECEIPT' | 'SUPPLIER_PAYMENT';
    paymentAccountCode: string;
    amountMinor: number;
    voucherDate: string;
    currencyCode?: string;
    exchangeRate?: number;
    foreignAmountMinor?: number;
    bookedEquivalentMinor?: number;
    gatewayFeeMinor?: number;
    supplierId?: number | null;
    serviceItemId?: number | null;
    notes?: string | null;
    queueWhatsApp?: boolean;
    actorName?: string | null;
  }
): Booking {
  const b = getBookingById(db, bookingId);
  if (!b) throw new Error('الحجز غير موجود');
  if (b.status === 'DRAFT' || b.status === 'CANCELLED') {
    throw new Error('يجب اعتماد الحجز أولاً قبل تسجيل أي دفعة مالية عليه');
  }
  const hasForeign = Number(input.foreignAmountMinor || 0) > 0;
  if (!hasForeign && (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0)) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
  }

  runInTransaction(db, () => {
    if (input.direction === 'CUSTOMER_RECEIPT') {
      const voucher = createVoucherInternal(db, {
        voucherType: 'RECEIPT',
        paymentAccountCode: input.paymentAccountCode,
        partyId: b.customerId,
        bookingId: b.id,
        serviceItemId: input.serviceItemId ?? null,
        voucherDate: input.voucherDate,
        currencyCode: input.currencyCode,
        exchangeRate: input.exchangeRate,
        foreignAmountMinor: input.foreignAmountMinor,
        amountMinor: input.amountMinor,
        bookedEquivalentMinor: input.bookedEquivalentMinor,
        gatewayFeeMinor: input.gatewayFeeMinor,
        notes: input.notes || `تحصيل دفعة للحجز ${b.bookingNumber}`,
        queueWhatsApp: input.queueWhatsApp,
        actorName: input.actorName,
      });
      const settledBaseMinor = voucher.amountMinor - (voucher.fxDiffMinor ?? 0);
      db.prepare('UPDATE bookings SET paid_amount_minor = paid_amount_minor + ? WHERE id = ?').run(
        settledBaseMinor,
        b.id
      );
      refreshPendingTravelReminderPayload(db, b.id);
    } else {
      let targetSupplierId = input.supplierId ? Number(input.supplierId) : null;
      if (!targetSupplierId && input.serviceItemId) {
        const matchedItem = (b.serviceItems || []).find((si) => si.id === Number(input.serviceItemId));
        if (matchedItem?.supplierId) targetSupplierId = matchedItem.supplierId;
      }
      if (!targetSupplierId) {
        targetSupplierId =
          b.supplierId ??
          (b.serviceItems || []).find((si) => Boolean(si.supplierId))?.supplierId ??
          null;
      }
      if (!targetSupplierId) throw new Error('لا يوجد مورد مرتبط بهذا الحجز');

      const voucher = createVoucherInternal(db, {
        voucherType: 'PAYMENT',
        paymentAccountCode: input.paymentAccountCode,
        partyId: targetSupplierId,
        bookingId: b.id,
        serviceItemId: input.serviceItemId ?? null,
        voucherDate: input.voucherDate,
        currencyCode: input.currencyCode,
        exchangeRate: input.exchangeRate,
        foreignAmountMinor: input.foreignAmountMinor,
        amountMinor: input.amountMinor,
        bookedEquivalentMinor: input.bookedEquivalentMinor,
        notes: input.notes || `سداد لمورد الحجز ${b.bookingNumber}`,
        queueWhatsApp: false,
        actorName: input.actorName,
      });
      const settledBaseMinor = voucher.amountMinor + (voucher.fxDiffMinor ?? 0);
      db.prepare('UPDATE bookings SET supplier_paid_minor = supplier_paid_minor + ? WHERE id = ?').run(
        settledBaseMinor,
        b.id
      );
    }
  });

  return getBookingById(db, bookingId)!;
}

export function issueInvoiceFromBooking(
  db: DatabaseSync,
  bookingId: number,
  actorName?: string | null
): Invoice {
  const settings = getAppSettings(db);

  const invoiceId = runInTransaction(db, () => {
    const initial = getBookingById(db, bookingId);
    if (!initial) throw new Error('الحجز غير موجود');
    if (initial.status === 'CANCELLED') {
      throw new Error('لا يمكن إصدار فاتورة ضريبية لحجز ملغى');
    }

    const existing = db
      .prepare("SELECT id FROM invoices WHERE booking_id = ? AND status = 'ISSUED' ORDER BY id DESC LIMIT 1")
      .get(bookingId) as { id?: number } | undefined;
    if (existing?.id) {
      return Number(existing.id);
    }

    if (initial.status === 'DRAFT') {
      postBookingConfirmationInternal(db, bookingId, false);
    }

    const confirmed = getBookingById(db, bookingId)!;
    const invoiceNumber = nextSequenceNumber(db, 'invoices', 'INV');
    const invoiceDate = new Date().toISOString().slice(0, 10);
    const dueDate = confirmed.timeLimitDate || confirmed.travelDate || invoiceDate;
    const invCurrency = confirmed.sellingCurrency || settings.currencyCode;
    const invExchangeRate = confirmed.sellingExchangeRate ?? 1;
    const invForeignTotal = confirmed.totalSellingForeignMinor ?? confirmed.totalSellingMinor;

    const invRes = db
      .prepare(
        `INSERT INTO invoices
         (invoice_number, invoice_type, payment_method, party_id, booking_id, invoice_date, due_date, currency_code, exchange_rate, foreign_total_minor, subtotal_minor, discount_minor, tax_minor, total_minor, journal_entry_id, status, notes)
         VALUES (?, 'SALE', 'CREDIT', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'ISSUED', ?)`
      )
      .run(
        invoiceNumber,
        confirmed.customerId,
        confirmed.id,
        invoiceDate,
        dueDate,
        invCurrency,
        invExchangeRate,
        invForeignTotal,
        confirmed.sellingMinor,
        confirmed.taxMinor,
        confirmed.totalSellingMinor,
        confirmed.journalEntryId ?? null,
        `فاتورة ضريبية صادرة عن الحجز ${confirmed.bookingNumber}${confirmed.pnrReference ? ` (PNR: ${confirmed.pnrReference})` : ''}`
      );

    const newInvoiceId = Number(invRes.lastInsertRowid);
    const insertInvItem = db.prepare(
      `INSERT INTO invoice_items
       (invoice_id, description, quantity, unit_price_minor, discount_minor, tax_rate_percent, line_subtotal_minor, line_tax_minor, line_total_minor)
       VALUES (?, ?, 1, ?, 0, ?, ?, ?, ?)`
    );

    const svcItems = confirmed.serviceItems && confirmed.serviceItems.length > 0 ? confirmed.serviceItems : null;
    if (svcItems && svcItems.length > 1) {
      let allocatedTax = 0;
      svcItems.forEach((si, idx) => {
        const isLast = idx === svcItems.length - 1;
        const itemTaxBase =
          confirmed.taxMode === 'PROFIT_MARGIN'
            ? Math.max(0, si.sellingMinor - si.costMinor)
            : si.sellingMinor;
        const itemTax = isLast
          ? Math.max(0, confirmed.taxMinor - allocatedTax)
          : Math.min(
              Math.max(0, confirmed.taxMinor - allocatedTax),
              Math.round((itemTaxBase * confirmed.taxRatePercent) / 100)
            );
        allocatedTax += itemTax;
        insertInvItem.run(
          newInvoiceId,
          `${si.title} — ${si.destination}`,
          si.sellingMinor,
          confirmed.taxRatePercent,
          si.sellingMinor,
          itemTax,
          si.sellingMinor + itemTax
        );
      });
    } else {
      insertInvItem.run(
        newInvoiceId,
        `${confirmed.title} — ${confirmed.destination}`,
        confirmed.sellingMinor,
        confirmed.taxRatePercent,
        confirmed.sellingMinor,
        confirmed.taxMinor,
        confirmed.totalSellingMinor
      );
    }

    const partyRow = db
      .prepare('SELECT name, phone_e164, whatsapp_opt_in FROM parties WHERE id = ?')
      .get(confirmed.customerId) as { name?: string; phone_e164?: string | null; whatsapp_opt_in?: number } | undefined;
    if (partyRow?.phone_e164 && Boolean(partyRow.whatsapp_opt_in)) {
      const payload = buildWhatsAppInvoicePayload({
        companyName: settings.companyName,
        partyName: String(partyRow.name || confirmed.customerName || ''),
        invoiceNumber,
        totalMinor: invForeignTotal,
        currencyCode: invCurrency,
        invoiceDate,
      });
      db.prepare(
        `INSERT INTO notification_outbox
         (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
         VALUES ('WHATSAPP', ?, 'invoice_issued_v1', ?, 'INVOICE', ?, 'PENDING')`
      ).run(String(partyRow.phone_e164), JSON.stringify(payload), newInvoiceId);
    }

    recordAuditLog(db, {
      action: 'ISSUE_BOOKING_INVOICE',
      entityType: 'INVOICE',
      entityId: newInvoiceId,
      actorName,
      details: `إصدار فاتورة ضريبية ${invoiceNumber} للحجز ${confirmed.bookingNumber} (بدون تكرار القيد المحاسبي)`,
    });

    return newInvoiceId;
  });

  const created = getInvoiceById(db, invoiceId);
  if (!created) throw new Error('تعذر تحميل الفاتورة الصادرة');
  return created;
}

export function createInvoice(
  db: DatabaseSync,
  input: {
    invoiceType: InvoiceType;
    paymentMethod: PaymentMethod;
    partyId: number;
    bookingId?: number | null;
    invoiceDate: string;
    dueDate?: string | null;
    currencyCode?: string;
    exchangeRate?: number;
    notes?: string | null;
    items: InvoiceLineInput[];
    queueWhatsApp?: boolean;
    allowCreditOverride?: boolean;
    actorName?: string | null;
  }
): Invoice {
  const partyRow = db.prepare('SELECT * FROM parties WHERE id = ?').get(input.partyId);
  if (!partyRow) {
    throw new Error('العميل أو المورد المحدد غير موجود');
  }

  const settings = getAppSettings(db);
  const baseCurrency = isValidSellingCurrency(settings.currencyCode) ? settings.currencyCode : 'USD';
  const rawCurrency = (input.currencyCode || baseCurrency).trim().toUpperCase();
  const isSalesSide = input.invoiceType === 'SALE' || input.invoiceType === 'SALE_RETURN';

  if (isSalesSide) {
    if (!isValidSellingCurrency(rawCurrency)) {
      throw new Error('عملة البيع المسموحة في الفواتير هي الدينار (IQD) أو الدولار (USD) فقط');
    }
  } else {
    if (!isValidSupplierCurrency(rawCurrency)) {
      throw new Error('عملات المشتريات/الموردين المسموحة هي: الدينار (IQD)، الدولار (USD)، اليورو (EUR)، والريال السعودي (SAR) فقط');
    }
  }

  const exchangeRate = rawCurrency === baseCurrency ? 1 : Number(input.exchangeRate || 1);
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error('سعر الصرف غير صالح');
  }

  const foreignTotals = calculateInvoiceTotals(input.items);
  const baseItems: InvoiceLineInput[] =
    rawCurrency === baseCurrency
      ? input.items
      : input.items.map((it) => ({
          ...it,
          unitPriceMinor: convertForeignToBaseMinor(it.unitPriceMinor, exchangeRate),
          discountMinor: convertForeignToBaseMinor(it.discountMinor, exchangeRate),
        }));
  const totals = rawCurrency === baseCurrency ? foreignTotals : calculateInvoiceTotals(baseItems);
  const foreignTotalMinor = rawCurrency === baseCurrency ? totals.totalMinor : foreignTotals.totalMinor;

  const cashAcc = getAccountByCode(db, '1101');
  const bankAcc = getAccountByCode(db, '1102');
  const salesAcc = getAccountByCode(db, '4101');
  const purchasesAcc = getAccountByCode(db, '5101');
  const vatOutputAcc = getAccountByCode(db, '2201');
  const vatInputAcc = getAccountByCode(db, '2202');

  const invoiceId = runInTransaction(db, () => {
    if (input.invoiceType === 'SALE' && input.paymentMethod === 'CREDIT') {
      assertPartyCreditLimitAllowed(db, input.partyId, totals.totalMinor, baseCurrency, input.allowCreditOverride);
    }
    const prefix =
      input.invoiceType === 'SALE'
        ? 'INV'
        : input.invoiceType === 'PURCHASE'
          ? 'PUR'
          : input.invoiceType === 'SALE_RETURN'
            ? 'SRT'
            : 'PRT';
    const invoiceNumber = nextSequenceNumber(db, 'invoices', prefix);

    let cleanDueDate = input.dueDate?.trim() ? input.dueDate.trim().slice(0, 10) : null;
    if (cleanDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDueDate)) {
      throw new Error('صيغة تاريخ الاستحقاق غير صالحة');
    }
    if (!cleanDueDate && input.paymentMethod === 'CREDIT' && Number(partyRow.payment_terms_days || 0) > 0) {
      const baseDateMs = Date.parse(`${input.invoiceDate.slice(0, 10)}T00:00:00Z`);
      if (Number.isFinite(baseDateMs)) {
        cleanDueDate = new Date(baseDateMs + Number(partyRow.payment_terms_days) * 86400000).toISOString().slice(0, 10);
      }
    }

    const invRes = db
      .prepare(
        `INSERT INTO invoices
         (invoice_number, invoice_type, payment_method, party_id, booking_id, invoice_date, due_date, currency_code, exchange_rate, foreign_total_minor, subtotal_minor, discount_minor, tax_minor, total_minor, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)`
      )
      .run(
        invoiceNumber,
        input.invoiceType,
        input.paymentMethod,
        input.partyId,
        input.bookingId ?? null,
        input.invoiceDate,
        cleanDueDate,
        rawCurrency,
        exchangeRate,
        foreignTotalMinor,
        totals.subtotalMinor,
        totals.discountMinor,
        totals.taxMinor,
        totals.totalMinor,
        input.notes?.trim() || null
      );

    const newInvoiceId = Number(invRes.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO invoice_items
       (invoice_id, description, quantity, unit_price_minor, discount_minor, tax_rate_percent, line_subtotal_minor, line_tax_minor, line_total_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of totals.items) {
      insertItem.run(
        newInvoiceId,
        item.description,
        item.quantity,
        item.unitPriceMinor,
        item.discountMinor,
        item.taxRatePercent,
        item.lineSubtotalMinor,
        item.lineTaxMinor,
        item.lineTotalMinor
      );
    }

    const journalLines = buildInvoiceJournalLines({
      invoiceType: input.invoiceType,
      paymentMethod: input.paymentMethod,
      netBeforeTaxMinor: totals.subtotalMinor - totals.discountMinor,
      taxMinor: totals.taxMinor,
      totalMinor: totals.totalMinor,
      invoiceNumber,
      accounts: {
        cashAccountId: cashAcc.id,
        bankAccountId: bankAcc.id,
        partyAccountId: Number(partyRow.account_id),
        salesAccountId: salesAcc.id,
        purchasesAccountId: purchasesAcc.id,
        vatOutputAccountId: vatOutputAcc.id,
        vatInputAccountId: vatInputAcc.id,
      },
    });

    const entryId = insertJournalEntryInternal(db, {
      entryDate: input.invoiceDate,
      description: `قيد آلي لفاتورة ${invoiceNumber} — ${String(partyRow.name)}`,
      referenceType: 'INVOICE',
      referenceId: newInvoiceId,
      lines: journalLines,
    });

    db.prepare('UPDATE invoices SET journal_entry_id = ? WHERE id = ?').run(entryId, newInvoiceId);

    const phone = partyRow.phone_e164 ? String(partyRow.phone_e164) : null;
    const optedIn = Boolean(partyRow.whatsapp_opt_in);
    if (input.queueWhatsApp && phone) {
      const payload = buildWhatsAppInvoicePayload({
        companyName: settings.companyName,
        partyName: String(partyRow.name),
        invoiceNumber,
        totalMinor: foreignTotalMinor,
        currencyCode: rawCurrency,
        invoiceDate: input.invoiceDate,
      });

      db.prepare(
        `INSERT INTO notification_outbox
         (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
         VALUES ('WHATSAPP', ?, 'invoice_issued_v1', ?, 'INVOICE', ?, ?)`
      ).run(phone, JSON.stringify(payload), newInvoiceId, optedIn ? 'PENDING' : 'SKIPPED');
    }

    if (input.invoiceType === 'SALE' && input.paymentMethod !== 'CREDIT' && totals.totalMinor > 0) {
      awardLoyaltyForPaymentInternal(db, {
        customerId: input.partyId,
        amountMinor: totals.totalMinor,
        referenceType: 'INVOICE',
        referenceId: newInvoiceId,
        description: `نقاط ولاء عن فاتورة مبيعات نقدية ${invoiceNumber}`,
        actorName: input.actorName,
      });
    }

    recordAuditLog(db, {
      action: 'CREATE_INVOICE',
      entityType: 'INVOICE',
      entityId: newInvoiceId,
      actorName: input.actorName,
      details: `إصدار فاتورة ${invoiceNumber}${rawCurrency !== baseCurrency ? ` بعملة ${rawCurrency}` : ''}`,
    });

    return newInvoiceId;
  });

  const created = getInvoiceById(db, invoiceId);
  if (!created) throw new Error('تعذر تحميل الفاتورة بعد إنشائها');
  return created;
}

export function listInvoices(db: DatabaseSync): Invoice[] {
  const rows = db
    .prepare(
      `SELECT i.*, p.name AS party_name, p.phone_e164 AS party_phone_e164, p.whatsapp_opt_in AS party_whatsapp_opt_in
       FROM invoices i
       JOIN parties p ON p.id = i.party_id
       ORDER BY i.id DESC`
    )
    .all();

  return rows.map((r) => {
    const totalMinor = Number(r.total_minor);
    const foreignTotalMinor =
      r.foreign_total_minor !== null && r.foreign_total_minor !== undefined && Number(r.foreign_total_minor) > 0
        ? Number(r.foreign_total_minor)
        : totalMinor;
    return {
      id: Number(r.id),
      invoiceNumber: String(r.invoice_number),
      invoiceType: String(r.invoice_type) as InvoiceType,
      paymentMethod: String(r.payment_method) as PaymentMethod,
      partyId: Number(r.party_id),
      partyName: String(r.party_name),
      partyPhoneE164: r.party_phone_e164 ? String(r.party_phone_e164) : null,
      partyWhatsappOptIn: Boolean(r.party_whatsapp_opt_in),
      bookingId: r.booking_id !== null && r.booking_id !== undefined ? Number(r.booking_id) : null,
      invoiceDate: String(r.invoice_date),
      dueDate: r.due_date ? String(r.due_date) : null,
      currencyCode: r.currency_code ? String(r.currency_code) : undefined,
      exchangeRate: r.exchange_rate !== null && r.exchange_rate !== undefined ? Number(r.exchange_rate) : 1,
      foreignTotalMinor,
      subtotalMinor: Number(r.subtotal_minor),
      discountMinor: Number(r.discount_minor),
      taxMinor: Number(r.tax_minor),
      totalMinor,
      journalEntryId: r.journal_entry_id !== null ? Number(r.journal_entry_id) : null,
      status: String(r.status) as 'ISSUED' | 'CANCELLED',
      notes: r.notes ? String(r.notes) : null,
      createdAt: String(r.created_at),
    };
  });
}

export function getInvoiceById(db: DatabaseSync, id: number): Invoice | null {
  const r = db
    .prepare(
      `SELECT i.*, p.name AS party_name, p.phone_e164 AS party_phone_e164, p.whatsapp_opt_in AS party_whatsapp_opt_in
       FROM invoices i
       JOIN parties p ON p.id = i.party_id
       WHERE i.id = ?`
    )
    .get(id);
  if (!r) return null;

  const itemsRows = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id ASC').all(id);
  const totalMinor = Number(r.total_minor);
  const foreignTotalMinor =
    r.foreign_total_minor !== null && r.foreign_total_minor !== undefined && Number(r.foreign_total_minor) > 0
      ? Number(r.foreign_total_minor)
      : totalMinor;
  return {
    id: Number(r.id),
    invoiceNumber: String(r.invoice_number),
    invoiceType: String(r.invoice_type) as InvoiceType,
    paymentMethod: String(r.payment_method) as PaymentMethod,
    partyId: Number(r.party_id),
    partyName: String(r.party_name),
    partyPhoneE164: r.party_phone_e164 ? String(r.party_phone_e164) : null,
    partyWhatsappOptIn: Boolean(r.party_whatsapp_opt_in),
    bookingId: r.booking_id !== null && r.booking_id !== undefined ? Number(r.booking_id) : null,
    invoiceDate: String(r.invoice_date),
    dueDate: r.due_date ? String(r.due_date) : null,
    currencyCode: r.currency_code ? String(r.currency_code) : undefined,
    exchangeRate: r.exchange_rate !== null && r.exchange_rate !== undefined ? Number(r.exchange_rate) : 1,
    foreignTotalMinor,
    subtotalMinor: Number(r.subtotal_minor),
    discountMinor: Number(r.discount_minor),
    taxMinor: Number(r.tax_minor),
    totalMinor,
    journalEntryId: r.journal_entry_id !== null ? Number(r.journal_entry_id) : null,
    status: String(r.status) as 'ISSUED' | 'CANCELLED',
    notes: r.notes ? String(r.notes) : null,
    createdAt: String(r.created_at),
    items: itemsRows.map((it) => ({
      id: Number(it.id),
      invoiceId: Number(it.invoice_id),
      description: String(it.description),
      quantity: Number(it.quantity),
      unitPriceMinor: Number(it.unit_price_minor),
      discountMinor: Number(it.discount_minor),
      taxRatePercent: Number(it.tax_rate_percent),
      lineSubtotalMinor: Number(it.line_subtotal_minor),
      lineTaxMinor: Number(it.line_tax_minor),
      lineTotalMinor: Number(it.line_total_minor),
    })),
  };
}

export function cancelInvoice(db: DatabaseSync, invoiceId: number, actorName?: string | null): Invoice {
  runInTransaction(db, () => {
    const inv = db
      .prepare('SELECT id, invoice_number, status, journal_entry_id FROM invoices WHERE id = ?')
      .get(invoiceId) as { id: number; invoice_number: string; status: string; journal_entry_id: number | null } | undefined;
    if (!inv) throw new Error('الفاتورة غير موجودة');
    if (String(inv.status) === 'CANCELLED') {
      throw new Error('هذه الفاتورة ملغاة مسبقاً');
    }

    if (inv.journal_entry_id !== null && inv.journal_entry_id !== undefined) {
      const entryRow = db
        .prepare('SELECT id, status, reference_type FROM journal_entries WHERE id = ?')
        .get(Number(inv.journal_entry_id)) as { id: number; status: string; reference_type: string | null } | undefined;
      if (entryRow && entryRow.status === 'POSTED' && entryRow.reference_type === 'INVOICE') {
        reverseJournalEntryInternal(db, Number(entryRow.id), actorName);
      }
    }

    db.prepare("UPDATE invoices SET status = 'CANCELLED' WHERE id = ?").run(invoiceId);
    recordAuditLog(db, {
      action: 'CANCEL_INVOICE',
      entityType: 'INVOICE',
      entityId: invoiceId,
      actorName,
      details: `إلغاء الفاتورة ${inv.invoice_number}`,
    });
  });

  return getInvoiceById(db, invoiceId)!;
}

function createVoucherInternal(
  db: DatabaseSync,
  input: {
    voucherType: VoucherType;
    paymentAccountCode: string;
    partyId: number;
    bookingId?: number | null;
    serviceItemId?: number | null;
    voucherDate: string;
    currencyCode?: string;
    exchangeRate?: number;
    foreignAmountMinor?: number;
    amountMinor: number;
    bookedEquivalentMinor?: number;
    gatewayFeeMinor?: number;
    notes?: string | null;
    queueWhatsApp?: boolean;
    actorName?: string | null;
  }
): Voucher {
  const partyRow = db.prepare('SELECT * FROM parties WHERE id = ?').get(input.partyId);
  if (!partyRow) throw new Error('العميل أو المورد المحدد غير موجود');

  const paymentAcc = getAccountByCode(db, input.paymentAccountCode.trim());
  if (!paymentAcc.isActive || paymentAcc.accountType !== 'ASSET' || !paymentAcc.code.startsWith('110')) {
    throw new Error('يجب اختيار حساب صندوق أو بنك نقدي نشط');
  }

  const settings = getAppSettings(db);
  const baseCurrency = isValidSellingCurrency(settings.currencyCode) ? settings.currencyCode : 'USD';
  const rawCurrency = (input.currencyCode || baseCurrency).trim().toUpperCase().slice(0, 6);
  if (input.voucherType === 'RECEIPT') {
    if (!isValidSellingCurrency(rawCurrency)) {
      throw new Error('عملة سند القبض المسموحة هي الدينار (IQD) أو الدولار (USD) فقط');
    }
  } else {
    if (!isValidSupplierCurrency(rawCurrency)) {
      throw new Error('عملات الصرف المسموحة هي: الدينار (IQD)، الدولار (USD)، اليورو (EUR)، والريال السعودي (SAR) فقط');
    }
  }

  const exchangeRate = rawCurrency === baseCurrency ? 1 : Number(input.exchangeRate || 1);
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error('سعر صرف السند غير صالح');
  }

  const foreignAmountMinor =
    rawCurrency === baseCurrency
      ? input.amountMinor
      : Number(input.foreignAmountMinor && input.foreignAmountMinor > 0 ? Math.round(input.foreignAmountMinor) : input.amountMinor);

  const amountMinor =
    rawCurrency !== baseCurrency && input.foreignAmountMinor && input.foreignAmountMinor > 0
      ? convertForeignToBaseMinor(foreignAmountMinor, exchangeRate)
      : Math.round(input.amountMinor);

  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new Error('قيمة السند بالعملة الأساسية يجب أن تكون أكبر من صفر');
  }

  const gatewayFeeMinor =
    input.gatewayFeeMinor !== undefined ? Math.max(0, Math.round(Number(input.gatewayFeeMinor))) : 0;
  if (gatewayFeeMinor > 0) {
    if (input.voucherType !== 'RECEIPT') {
      throw new Error('رسوم بوابة الدفع تنطبق على سندات القبض والتحصيل فقط');
    }
    if (gatewayFeeMinor >= amountMinor) {
      throw new Error('عمولة بوابة الدفع يجب أن تكون أقل من إجمالي مبلغ السند');
    }
  }

  const bookedEquivalent =
    input.bookedEquivalentMinor && Number(input.bookedEquivalentMinor) > 0
      ? Math.round(Number(input.bookedEquivalentMinor))
      : amountMinor;

  const fxDiffMinor =
    bookedEquivalent !== amountMinor
      ? input.voucherType === 'RECEIPT'
        ? amountMinor - bookedEquivalent
        : bookedEquivalent - amountMinor
      : 0;

  const fxGainAcc = getAccountByCode(db, '4201');
  const fxLossAcc = getAccountByCode(db, '5203');
  const gatewayFeeAcc = gatewayFeeMinor > 0 ? getAccountByCode(db, '5207') : null;

  const prefix = input.voucherType === 'RECEIPT' ? 'RV' : 'PV';
  const voucherNumber = nextSequenceNumber(db, 'vouchers', prefix);

  const res = db
    .prepare(
      `INSERT INTO vouchers (
        voucher_number, voucher_type, payment_account_code, party_id, booking_id, service_item_id,
        voucher_date, currency_code, exchange_rate, foreign_amount_minor, amount_minor, fx_diff_minor, gateway_fee_minor, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      voucherNumber,
      input.voucherType,
      paymentAcc.code,
      input.partyId,
      input.bookingId ?? null,
      input.serviceItemId ?? null,
      input.voucherDate,
      rawCurrency,
      exchangeRate,
      foreignAmountMinor,
      amountMinor,
      fxDiffMinor,
      gatewayFeeMinor,
      input.notes?.trim() || null
    );
  const id = Number(res.lastInsertRowid);

  const lines = buildVoucherJournalLines({
    voucherType: input.voucherType,
    paymentAccountId: paymentAcc.id,
    partyAccountId: Number(partyRow.account_id),
    amountMinor,
    partySettlementMinor: bookedEquivalent,
    fxDiffMinor,
    fxGainAccountId: fxGainAcc.id,
    fxLossAccountId: fxLossAcc.id,
    gatewayFeeMinor,
    gatewayFeeAccountId: gatewayFeeAcc?.id ?? undefined,
    voucherNumber,
  });

  const entryId = insertJournalEntryInternal(db, {
    entryDate: input.voucherDate,
    description: `قيد آلي ${input.voucherType === 'RECEIPT' ? 'لسند قبض' : 'لسند صرف'} ${voucherNumber} — ${String(partyRow.name)}`,
    referenceType: 'VOUCHER',
    referenceId: id,
    lines,
  });

  db.prepare('UPDATE vouchers SET journal_entry_id = ? WHERE id = ?').run(entryId, id);

  const phone = partyRow.phone_e164 ? String(partyRow.phone_e164) : null;
  if (input.queueWhatsApp && phone && Boolean(partyRow.whatsapp_opt_in)) {
    const payload = buildWhatsAppVoucherPayload({
      companyName: settings.companyName,
      partyName: String(partyRow.name),
      voucherNumber,
      voucherType: input.voucherType,
      amountMinor: foreignAmountMinor,
      currencyCode: rawCurrency,
      voucherDate: input.voucherDate,
    });

    db.prepare(
      `INSERT INTO notification_outbox
       (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
       VALUES ('WHATSAPP', ?, 'voucher_issued_v1', ?, 'VOUCHER', ?, 'PENDING')`
    ).run(phone, JSON.stringify(payload), id);
  }

  if (input.voucherType === 'RECEIPT' && bookedEquivalent > 0) {
    awardLoyaltyForPaymentInternal(db, {
      customerId: input.partyId,
      amountMinor: bookedEquivalent,
      referenceType: 'VOUCHER',
      referenceId: id,
      description: `نقاط ولاء عن سند قبض ${voucherNumber}`,
      actorName: input.actorName,
    });
  }

  recordAuditLog(db, {
    action: input.voucherType === 'RECEIPT' ? 'CREATE_RECEIPT_VOUCHER' : 'CREATE_PAYMENT_VOUCHER',
    entityType: 'VOUCHER',
    entityId: id,
    actorName: input.actorName,
    details: `إنشاء ${input.voucherType === 'RECEIPT' ? 'سند قبض' : 'سند صرف'} ${voucherNumber}${rawCurrency !== baseCurrency ? ` بعملة ${rawCurrency}` : ''}${fxDiffMinor !== 0 ? ` (فرق عملة: ${fxDiffMinor > 0 ? '+' : ''}${(fxDiffMinor / 100).toFixed(2)})` : ''}${gatewayFeeMinor > 0 ? ` · رسوم بوابة دفع: ${(gatewayFeeMinor / 100).toFixed(2)}` : ''}`,
  });

  return listVouchers(db).find((v) => v.id === id)!;
}

export function createVoucher(
  db: DatabaseSync,
  input: {
    voucherType: VoucherType;
    paymentAccountCode: string;
    partyId: number;
    bookingId?: number | null;
    serviceItemId?: number | null;
    voucherDate: string;
    currencyCode?: string;
    exchangeRate?: number;
    foreignAmountMinor?: number;
    amountMinor: number;
    bookedEquivalentMinor?: number;
    gatewayFeeMinor?: number;
    notes?: string | null;
    queueWhatsApp?: boolean;
    actorName?: string | null;
  }
): Voucher {
  return runInTransaction(db, () => createVoucherInternal(db, input));
}

export function listVouchers(db: DatabaseSync): Voucher[] {
  const rows = db
    .prepare(
      `SELECT v.*, p.name AS party_name, p.phone_e164 AS party_phone_e164, b.booking_number AS booking_number
       FROM vouchers v
       JOIN parties p ON p.id = v.party_id
       LEFT JOIN bookings b ON b.id = v.booking_id
       ORDER BY v.id DESC`
    )
    .all();

  return rows.map((r) => {
    const amountMinor = Number(r.amount_minor);
    const foreignAmountMinor =
      r.foreign_amount_minor !== null && r.foreign_amount_minor !== undefined && Number(r.foreign_amount_minor) > 0
        ? Number(r.foreign_amount_minor)
        : amountMinor;
    return {
      id: Number(r.id),
      voucherNumber: String(r.voucher_number),
      voucherType: String(r.voucher_type) as VoucherType,
      paymentAccountCode: String(r.payment_account_code),
      partyId: Number(r.party_id),
      partyName: String(r.party_name),
      partyPhoneE164: r.party_phone_e164 ? String(r.party_phone_e164) : null,
      bookingId: r.booking_id !== null && r.booking_id !== undefined ? Number(r.booking_id) : null,
      bookingNumber: r.booking_number ? String(r.booking_number) : null,
      serviceItemId: r.service_item_id !== null && r.service_item_id !== undefined ? Number(r.service_item_id) : null,
      voucherDate: String(r.voucher_date),
      currencyCode: r.currency_code ? String(r.currency_code) : undefined,
      exchangeRate: r.exchange_rate !== null && r.exchange_rate !== undefined ? Number(r.exchange_rate) : 1,
      foreignAmountMinor,
      amountMinor,
      fxDiffMinor: r.fx_diff_minor !== null && r.fx_diff_minor !== undefined ? Number(r.fx_diff_minor) : 0,
      gatewayFeeMinor: r.gateway_fee_minor !== null && r.gateway_fee_minor !== undefined ? Number(r.gateway_fee_minor) : 0,
      notes: r.notes ? String(r.notes) : null,
      journalEntryId: r.journal_entry_id !== null ? Number(r.journal_entry_id) : null,
      createdAt: String(r.created_at),
    };
  });
}

export function listJournalEntries(db: DatabaseSync): JournalEntry[] {
  const entries = db.prepare('SELECT * FROM journal_entries ORDER BY id DESC').all();
  const linesRows = db
    .prepare(
      `SELECT jl.*, a.code AS account_code, a.name AS account_name, a.account_type AS account_type
       FROM journal_lines jl
       JOIN accounts a ON a.id = jl.account_id
       ORDER BY jl.id ASC`
    )
    .all();

  const linesByEntry = new Map<number, JournalLine[]>();
  for (const l of linesRows) {
    const entryId = Number(l.entry_id);
    const list = linesByEntry.get(entryId) ?? [];
    list.push({
      id: Number(l.id),
      entryId,
      accountId: Number(l.account_id),
      debitMinor: Number(l.debit_minor),
      creditMinor: Number(l.credit_minor),
      memo: l.memo ? String(l.memo) : undefined,
      accountCode: String(l.account_code),
      accountName: String(l.account_name),
      accountType: String(l.account_type) as AccountType,
    });
    linesByEntry.set(entryId, list);
  }

  return entries.map((e) => ({
    id: Number(e.id),
    entryNumber: String(e.entry_number),
    entryDate: String(e.entry_date),
    description: String(e.description),
    referenceType: e.reference_type ? String(e.reference_type) : null,
    referenceId: e.reference_id !== null ? Number(e.reference_id) : null,
    status: String(e.status) as 'POSTED' | 'REVERSED',
    reversedByEntryId: e.reversed_by_entry_id !== null ? Number(e.reversed_by_entry_id) : null,
    createdAt: String(e.created_at),
    lines: linesByEntry.get(Number(e.id)) ?? [],
  }));
}

export function createManualJournalEntry(
  db: DatabaseSync,
  input: { entryDate: string; description: string; lines: JournalLineInput[]; actorName?: string | null }
): JournalEntry {
  const desc = input.description.trim();
  if (!desc) throw new Error('وصف القيد مطلوب');

  const id = runInTransaction(db, () => {
    const newId = insertJournalEntryInternal(db, {
      entryDate: input.entryDate,
      description: desc,
      referenceType: 'MANUAL',
      referenceId: null,
      lines: input.lines,
    });
    recordAuditLog(db, {
      action: 'CREATE_MANUAL_JOURNAL',
      entityType: 'JOURNAL_ENTRY',
      entityId: newId,
      actorName: input.actorName,
      details: desc,
    });
    return newId;
  });
  return listJournalEntries(db).find((e) => e.id === id)!;
}

function reverseJournalEntryInternal(db: DatabaseSync, entryId: number, actorName?: string | null): number {
  const original = listJournalEntries(db).find((e) => e.id === entryId);
  if (!original) throw new Error('القيد غير موجود');
  if (original.status === 'REVERSED') {
    throw new Error('تم عكس هذا القيد مسبقاً ولا يمكن عكسه مرة أخرى');
  }

  const reversedLines: JournalLineInput[] = original.lines.map((l) => ({
    accountId: l.accountId,
    debitMinor: l.creditMinor,
    creditMinor: l.debitMinor,
    memo: `عكس قيد ${original.entryNumber}`,
  }));

  const newId = insertJournalEntryInternal(db, {
    entryDate: new Date().toISOString().slice(0, 10),
    description: `قيد عكسي للقيد ${original.entryNumber}: ${original.description}`,
    referenceType: 'REVERSAL',
    referenceId: original.id,
    lines: reversedLines,
  });

  db.prepare("UPDATE journal_entries SET status = 'REVERSED', reversed_by_entry_id = ? WHERE id = ?").run(
    newId,
    original.id
  );

  if (original.referenceType === 'INVOICE' && original.referenceId) {
    db.prepare("UPDATE invoices SET status = 'CANCELLED' WHERE id = ?").run(original.referenceId);
  }
  if (original.referenceType === 'BOOKING' && original.referenceId) {
    db.prepare("UPDATE bookings SET status = 'CANCELLED' WHERE id = ?").run(original.referenceId);
  }

  recordAuditLog(db, {
    action: 'REVERSE_JOURNAL',
    entityType: 'JOURNAL_ENTRY',
    entityId: original.id,
    actorName,
    details: `إنشاء قيد عكسي رقم #${newId}`,
  });

  return newId;
}

export function reverseJournalEntry(db: DatabaseSync, entryId: number, actorName?: string | null): JournalEntry {
  const reversalId = runInTransaction(db, () => reverseJournalEntryInternal(db, entryId, actorName));
  return listJournalEntries(db).find((e) => e.id === reversalId)!;
}

export function listOutboxMessages(db: DatabaseSync): OutboxMessage[] {
  const rows = db.prepare('SELECT * FROM notification_outbox ORDER BY id DESC').all();
  return rows.map((r) => ({
    id: Number(r.id),
    channel: String(r.channel) as 'WHATSAPP' | 'EMAIL',
    recipientPhone: String(r.recipient_phone),
    templateName: String(r.template_name),
    payloadJson: String(r.payload_json),
    referenceType: String(r.reference_type),
    referenceId: Number(r.reference_id),
    status: String(r.status) as OutboxStatus,
    retryCount: Number(r.retry_count),
    lastError: r.last_error ? String(r.last_error) : null,
    providerMessageId: r.provider_message_id ? String(r.provider_message_id) : null,
    scheduledAt: r.scheduled_at ? String(r.scheduled_at) : null,
    createdAt: String(r.created_at),
    sentAt: r.sent_at ? String(r.sent_at) : null,
  }));
}

export function listUsers(db: DatabaseSync): User[] {
  const rows = db
    .prepare(
      'SELECT id, username, full_name, role, commission_percent, whatsapp_phone_e164, is_active, created_at FROM users ORDER BY id ASC'
    )
    .all();
  return rows.map((r) => ({
    id: Number(r.id),
    username: String(r.username),
    fullName: String(r.full_name),
    role: String(r.role) as UserRole,
    commissionPercent: Number(r.commission_percent),
    whatsappPhoneE164: r.whatsapp_phone_e164 ? String(r.whatsapp_phone_e164) : null,
    isActive: Boolean(r.is_active),
    createdAt: String(r.created_at),
  }));
}

function assertStaffWhatsAppPhoneUnique(
  db: DatabaseSync,
  phoneE164: string | null,
  excludeUserId?: number
): void {
  if (!phoneE164) return;
  const conflict = excludeUserId
    ? (db
        .prepare('SELECT id, full_name FROM users WHERE whatsapp_phone_e164 = ? AND id != ? LIMIT 1')
        .get(phoneE164, excludeUserId) as { id: number; full_name: string } | undefined)
    : (db
        .prepare('SELECT id, full_name FROM users WHERE whatsapp_phone_e164 = ? LIMIT 1')
        .get(phoneE164) as { id: number; full_name: string } | undefined);
  if (conflict) {
    throw new Error(`رقم الواتساب ${phoneE164} مسجل مسبقاً للموظف "${conflict.full_name}"`);
  }
}

export function createUser(
  db: DatabaseSync,
  input: {
    username: string;
    fullName: string;
    role: UserRole;
    password: string;
    commissionPercent?: number;
    whatsappPhoneE164?: string | null;
  },
  actorName?: string | null
): User {
  const username = input.username.trim().toLowerCase();
  const fullName = input.fullName.trim();
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
    throw new Error('اسم المستخدم يجب أن يكون بالأحرف الإنجليزية أو الأرقام (3 إلى 32 حرفاً)');
  }
  if (!fullName) {
    throw new Error('الاسم الكامل للموظف مطلوب');
  }
  if (!['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'].includes(input.role)) {
    throw new Error('الدور الوظيفي غير صالح');
  }
  if (!input.password || input.password.length < 6) {
    throw new Error('كلمة مرور الموظف يجب أن تكون 6 أحرف على الأقل');
  }
  const commission = Number(input.commissionPercent ?? 0);
  if (!Number.isFinite(commission) || commission < 0 || commission > 100) {
    throw new Error('نسبة العمولة يجب أن تكون بين 0% و 100%');
  }
  const whatsappPhoneE164 = normalizePhoneE164(input.whatsappPhoneE164);
  assertStaffWhatsAppPhoneUnique(db, whatsappPhoneE164);

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(username);
  if (existing) {
    throw new Error('اسم المستخدم مسجل مسبقاً');
  }

  const passwordHash = hashPassword(input.password);
  const res = db
    .prepare(
      'INSERT INTO users (username, full_name, role, password_hash, commission_percent, whatsapp_phone_e164, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)'
    )
    .run(username, fullName, input.role, passwordHash, commission, whatsappPhoneE164);

  const newId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'CREATE_USER',
    entityType: 'USER',
    entityId: newId,
    actorName,
    details: `إضافة موظف: ${fullName} (${username}) بصلاحية ${input.role}`,
  });

  return listUsers(db).find((u) => u.id === newId)!;
}

export function toggleUserActive(db: DatabaseSync, userId: number, actorName?: string | null): User {
  const row = db.prepare('SELECT id, full_name, is_active FROM users WHERE id = ?').get(userId) as
    | { id: number; full_name: string; is_active: number }
    | undefined;
  if (!row) {
    throw new Error('الموظف غير موجود');
  }
  const nextActive = row.is_active ? 0 : 1;
  db.prepare('UPDATE users SET is_active = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').run(nextActive, userId);
  recordAuditLog(db, {
    action: nextActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
    entityType: 'USER',
    entityId: userId,
    actorName,
    details: `${nextActive ? 'تفعيل' : 'تعطيل'} حساب الموظف ${row.full_name}`,
  });
  return listUsers(db).find((u) => u.id === userId)!;
}

export function updateUser(
  db: DatabaseSync,
  userId: number,
  input: {
    fullName?: string;
    role?: UserRole;
    commissionPercent?: number;
    whatsappPhoneE164?: string | null;
    newPassword?: string;
  },
  actorName?: string | null
): User {
  const existing = db
    .prepare('SELECT id, full_name, role, commission_percent, whatsapp_phone_e164 FROM users WHERE id = ?')
    .get(userId) as
    | { id: number; full_name: string; role: UserRole; commission_percent: number; whatsapp_phone_e164: string | null }
    | undefined;
  if (!existing) throw new Error('الموظف غير موجود');

  const fullName = input.fullName !== undefined ? input.fullName.trim() : existing.full_name;
  if (!fullName) throw new Error('الاسم الكامل للموظف مطلوب');

  const role = input.role ?? existing.role;
  if (!['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'].includes(role)) {
    throw new Error('الدور الوظيفي غير صالح');
  }

  const commission =
    input.commissionPercent !== undefined ? Number(input.commissionPercent) : existing.commission_percent;
  if (!Number.isFinite(commission) || commission < 0 || commission > 100) {
    throw new Error('نسبة العمولة يجب أن تكون بين 0% و 100%');
  }

  const whatsappPhoneE164 =
    input.whatsappPhoneE164 !== undefined
      ? normalizePhoneE164(input.whatsappPhoneE164)
      : existing.whatsapp_phone_e164;
  assertStaffWhatsAppPhoneUnique(db, whatsappPhoneE164, userId);

  const cleanPassword = input.newPassword?.trim() || '';
  if (cleanPassword && cleanPassword.length < 6) {
    throw new Error('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل');
  }

  const bumpToken = Boolean(cleanPassword) || role !== existing.role;

  if (cleanPassword) {
    const passwordHash = hashPassword(cleanPassword);
    db.prepare(
      'UPDATE users SET full_name = ?, role = ?, commission_percent = ?, whatsapp_phone_e164 = ?, password_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
    ).run(fullName, role, commission, whatsappPhoneE164, passwordHash, userId);
    recordAuditLog(db, {
      action: 'RESET_USER_PASSWORD',
      entityType: 'USER',
      entityId: userId,
      actorName,
      details: `تحديث ملف وتعيين كلمة مرور جديدة للموظف ${fullName}`,
    });
  } else {
    db.prepare(
      bumpToken
        ? 'UPDATE users SET full_name = ?, role = ?, commission_percent = ?, whatsapp_phone_e164 = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
        : 'UPDATE users SET full_name = ?, role = ?, commission_percent = ?, whatsapp_phone_e164 = ? WHERE id = ?'
    ).run(fullName, role, commission, whatsappPhoneE164, userId);
    recordAuditLog(db, {
      action: 'UPDATE_USER',
      entityType: 'USER',
      entityId: userId,
      actorName,
      details: `تحديث بيانات الموظف ${fullName} (${role} · عمولة ${commission}%)`,
    });
  }

  return listUsers(db).find((u) => u.id === userId)!;
}

export function queueBookingAlertWhatsApp(
  db: DatabaseSync,
  bookingId: number,
  kind: 'PASSPORT_EXPIRY' | 'PAYMENT_DUE' | 'TIME_LIMIT',
  actorName?: string | null
): { messageId: number } {
  const b = db
    .prepare(
      `SELECT b.*, c.name AS customer_name, c.phone_e164 AS customer_phone, c.whatsapp_opt_in AS customer_opt_in
       FROM bookings b
       JOIN parties c ON c.id = b.customer_id
       WHERE b.id = ?`
    )
    .get(bookingId) as Record<string, unknown> | undefined;
  if (!b) throw new Error('الحجز غير موجود');

  const phone = b.customer_phone ? String(b.customer_phone) : null;
  if (!phone) throw new Error('لا يوجد رقم جوال دولي مسجل للعميل');
  if (!Boolean(b.customer_opt_in)) {
    throw new Error('العميل لم يفعّل خيار استقبال إشعارات الواتساب بعد');
  }

  const settings = getAppSettings(db);
  const { remainingMinor, currencyCode } = computeRemainingInSellingCurrency(b, settings.currencyCode);
  const templateName = kind === 'PASSPORT_EXPIRY' ? 'passport_expiry_v1' : 'payment_reminder_v1';
  const payload =
    kind === 'PASSPORT_EXPIRY'
      ? {
          company_name: settings.companyName,
          customer_name: String(b.customer_name),
          booking_number: String(b.booking_number),
          destination: String(b.destination),
          travel_date: String(b.travel_date).slice(0, 10),
          notice: 'يرجى التأكد من تجديد جواز السفر قبل موعد السفر بمدة لا تقل عن 6 أشهر',
        }
      : {
          company_name: settings.companyName,
          customer_name: String(b.customer_name),
          booking_number: String(b.booking_number),
          destination: String(b.destination),
          travel_date: String(b.travel_date).slice(0, 10),
          remaining_amount: formatMoney(remainingMinor, currencyCode),
          time_limit_date: b.time_limit_date ? String(b.time_limit_date) : '—',
        };

  const res = db
    .prepare(
      `INSERT INTO notification_outbox
       (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
       VALUES ('WHATSAPP', ?, ?, ?, 'BOOKING', ?, 'PENDING')`
    )
    .run(phone, templateName, JSON.stringify(payload), bookingId);

  const messageId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'QUEUE_ALERT_WHATSAPP',
    entityType: 'BOOKING',
    entityId: bookingId,
    actorName,
    details: `جدولة تنبيه واتساب فوري (${templateName}) للحجز ${String(b.booking_number)}`,
  });
  return { messageId };
}

export function queueInvoiceOverdueWhatsApp(
  db: DatabaseSync,
  invoiceId: number,
  actorName?: string | null
): { messageId: number } {
  const settings = getAppSettings(db);
  const invoices = listInvoices(db);
  const inv = invoices.find((i) => i.id === invoiceId);
  if (!inv) throw new Error('الفاتورة غير موجودة');
  if (inv.status !== 'ISSUED') throw new Error('لا يمكن إرسال تذكير لفاتورة ملغاة');
  if (inv.invoiceType !== 'SALE' || inv.paymentMethod !== 'CREDIT') {
    throw new Error('تذكير السداد المتأخر متاح لفواتير المبيعات الآجلة المستحقة فقط');
  }

  const parties = listParties(db);
  const bookings = listBookings(db);
  const outboxMessages = listOutboxMessages(db);

  const timeline = computeOverdueInvoiceTimeline({
    invoices: [inv],
    parties,
    bookings,
    outboxMessages,
    defaultCurrencyCode: settings.currencyCode,
  });
  const suggestion = timeline[0];
  if (!suggestion) {
    throw new Error('هذه الفاتورة غير متأخرة عن تاريخ الاستحقاق أو مسددة بالكامل');
  }

  if (!suggestion.phoneE164) {
    throw new Error('لا يوجد رقم جوال دولي مسجل لهذا العميل');
  }
  if (!suggestion.whatsappOptIn) {
    throw new Error('العميل لم يفعّل خيار استقبال إشعارات الواتساب بعد');
  }

  const existingPending = db
    .prepare(
      `SELECT id FROM notification_outbox
       WHERE reference_type = 'INVOICE' AND reference_id = ? AND template_name = 'invoice_overdue_v1' AND status = 'PENDING'
       LIMIT 1`
    )
    .get(invoiceId) as { id?: number } | undefined;
  if (existingPending?.id) {
    throw new Error('يوجد تذكير واتساب معلق لهذه الفاتورة بالفعل في الطابور');
  }

  const payload = buildWhatsAppInvoiceOverduePayload({
    companyName: settings.companyName,
    partyName: suggestion.partyName,
    invoiceNumber: suggestion.invoiceNumber,
    dueDate: suggestion.dueDate,
    daysOverdue: suggestion.daysOverdue,
    totalMinor: suggestion.outstandingMinor,
    currencyCode: suggestion.currencyCode,
  });

  const res = db
    .prepare(
      `INSERT INTO notification_outbox
       (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
       VALUES ('WHATSAPP', ?, 'invoice_overdue_v1', ?, 'INVOICE', ?, 'PENDING')`
    )
    .run(suggestion.phoneE164, JSON.stringify(payload), invoiceId);

  const messageId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'QUEUE_INVOICE_OVERDUE_WHATSAPP',
    entityType: 'INVOICE',
    entityId: invoiceId,
    actorName,
    details: `جدولة تذكير واتساب لفاتورة متأخرة ${suggestion.invoiceNumber} (متأخرة ${suggestion.daysOverdue} يوم)`,
  });

  return { messageId };
}

export function queueAllOverdueInvoicesWhatsApp(
  db: DatabaseSync,
  actorName?: string | null
): { queuedCount: number; skippedCount: number } {
  const settings = getAppSettings(db);
  const timeline = computeOverdueInvoiceTimeline({
    invoices: listInvoices(db),
    parties: listParties(db),
    bookings: listBookings(db),
    outboxMessages: listOutboxMessages(db),
    defaultCurrencyCode: settings.currencyCode,
  });

  let queuedCount = 0;
  let skippedCount = 0;

  for (const item of timeline) {
    if (!item.canQueueWhatsApp || item.alreadyQueued) {
      skippedCount += 1;
      continue;
    }
    try {
      queueInvoiceOverdueWhatsApp(db, item.invoiceId, actorName);
      queuedCount += 1;
    } catch {
      skippedCount += 1;
    }
  }

  return { queuedCount, skippedCount };
}

export function getAdminTokenVersion(db: DatabaseSync): number {
  const val = Number(getSetting(db, 'admin_token_version', '1'));
  return Number.isFinite(val) && val > 0 ? val : 1;
}

export function verifyUserLogin(db: DatabaseSync, username: string, password: string): AuthUser | null {
  const cleanUsername = username.trim().toLowerCase();
  if (!cleanUsername || !password) return null;
  const row = db
    .prepare(
      'SELECT id, username, full_name, role, password_hash, is_active, token_version FROM users WHERE LOWER(username) = ?'
    )
    .get(cleanUsername) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        password_hash: string | null;
        is_active: number;
        token_version?: number;
      }
    | undefined;

  if (!row || !row.is_active || !row.password_hash) {
    return null;
  }
  if (!verifyPasswordHash(password, row.password_hash)) {
    return null;
  }
  const userId = Number(row.id);
  return {
    userId,
    username: String(row.username),
    fullName: String(row.full_name),
    role: String(row.role) as UserRole,
    tokenVersion: Number(row.token_version ?? 1),
    uiPreferences: getUserUiPreferences(db, userId),
  };
}

export function changeSelfPassword(
  db: DatabaseSync,
  authUser: AuthUser,
  currentPassword: string,
  newPassword: string
): AuthUser {
  if (!currentPassword || !newPassword || newPassword.length < 6) {
    throw new Error('يجب إدخال كلمة المرور الحالية وكلمة المرور الجديدة (6 أحرف على الأقل)');
  }
  if (authUser.userId > 0) {
    const row = db
      .prepare('SELECT id, username, full_name, role, password_hash, is_active, token_version FROM users WHERE id = ?')
      .get(authUser.userId) as
      | {
          id: number;
          username: string;
          full_name: string;
          role: UserRole;
          password_hash: string | null;
          is_active: number;
          token_version?: number;
        }
      | undefined;
    if (!row || !row.is_active || !row.password_hash) {
      throw new Error('حساب المستخدم غير نشط');
    }
    if (!verifyPasswordHash(currentPassword, row.password_hash)) {
      throw new Error('كلمة المرور الحالية غير صحيحة');
    }
    const nextHash = hashPassword(newPassword);
    const nextVer = Number(row.token_version ?? 1) + 1;
    db.prepare('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?').run(nextHash, nextVer, row.id);
    recordAuditLog(db, {
      action: 'CHANGE_SELF_PASSWORD',
      entityType: 'USER',
      entityId: row.id,
      actorName: row.full_name,
      details: `قام الموظف ${row.full_name} بتحديث كلمة المرور الشخصية`,
    });
    const uid = Number(row.id);
    return {
      userId: uid,
      username: String(row.username),
      fullName: String(row.full_name),
      role: String(row.role) as UserRole,
      tokenVersion: nextVer,
      uiPreferences: getUserUiPreferences(db, uid),
    };
  }

  // Root Admin account
  const hashRow = db
    .prepare("SELECT value FROM app_settings WHERE key = 'admin_passcode_hash'")
    .get() as { value?: string } | undefined;
  if (!hashRow?.value || !verifyPasswordHash(currentPassword, hashRow.value)) {
    throw new Error('كلمة مرور الإدارة الحالية غير صحيحة');
  }
  const nextAdminVer = getAdminTokenVersion(db) + 1;
  setSetting(db, 'admin_passcode_hash', hashPassword(newPassword));
  setSetting(db, 'admin_token_version', String(nextAdminVer));
  recordAuditLog(db, {
    action: 'CHANGE_ADMIN_PASSWORD',
    entityType: 'SYSTEM',
    entityId: null,
    actorName: authUser.fullName,
    details: 'تغيير كلمة مرور الإدارة وتجديد إصدار الجلسة الأمنية',
  });
  return {
    ...authUser,
    tokenVersion: nextAdminVer,
  };
}

export function listAuditLogs(db: DatabaseSync, limit = 100): AuditLogEntry[] {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  const rows = db
    .prepare('SELECT id, action, entity_type, entity_id, actor_name, details, created_at FROM audit_logs ORDER BY id DESC LIMIT ?')
    .all(safeLimit);

  return rows.map((r) => ({
    id: Number(r.id),
    action: String(r.action),
    entityType: String(r.entity_type),
    entityId: r.entity_id !== null && r.entity_id !== undefined ? Number(r.entity_id) : null,
    actorName: r.actor_name ? String(r.actor_name) : null,
    details: r.details ? String(r.details) : null,
    createdAt: String(r.created_at),
  }));
}

export function syncScheduledTravelReminders(
  db: DatabaseSync,
  actorName?: string | null
): {
  scheduledCount: number;
  skippedCount: number;
  dueCount: number;
  cancelledStaleCount: number;
} {
  const settings = getAppSettings(db);
  const nowSql = formatSqlUtcDateTime();

  // 1. Mark stale pending reminders for cancelled or completed bookings as SKIPPED
  const staleRes = db
    .prepare(
      `UPDATE notification_outbox
       SET status = 'SKIPPED', last_error = 'تم إتمام أو إلغاء الحجز قبل موعد التذكير'
       WHERE template_name = 'travel_reminder_v1'
         AND reference_type = 'BOOKING'
         AND status = 'PENDING'
         AND reference_id IN (
           SELECT id FROM bookings WHERE status IN ('CANCELLED', 'COMPLETED')
         )`
    )
    .run();
  const cancelledStaleCount = Number(staleRes.changes || 0);

  // 2. Schedule 24h reminders for all confirmed bookings whose travel date is today or upcoming
  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT id
       FROM bookings
       WHERE status = 'CONFIRMED' AND travel_date >= ?`
    )
    .all(todayIso);

  let scheduledCount = 0;
  let skippedCount = 0;

  for (const row of rows) {
    const outcome = scheduleTravelReminderForBookingInternal(db, Number(row.id), settings);
    if (outcome === 'SCHEDULED') scheduledCount += 1;
    else if (outcome === 'SKIPPED') skippedCount += 1;
  }

  // 3. Count how many scheduled travel reminders are currently due (scheduled_at <= now)
  const dueRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM notification_outbox
       WHERE template_name = 'travel_reminder_v1'
         AND status = 'PENDING'
         AND (scheduled_at IS NULL OR scheduled_at <= ?)`
    )
    .get(nowSql) as { cnt?: number };
  const dueCount = Number(dueRow?.cnt || 0);

  setSetting(db, 'last_reminder_run_at', new Date().toISOString());

  if (scheduledCount > 0) {
    recordAuditLog(db, {
      action: 'AUTO_SCHEDULE_TRAVEL_REMINDERS',
      entityType: 'NOTIFICATION_OUTBOX',
      entityId: null,
      actorName,
      details: `جدولة ${scheduledCount} تذكير سفر قبل الرحلة بـ ${settings.autoReminderLeadHours ?? 24} ساعة`,
    });
  }

  return { scheduledCount, skippedCount, dueCount, cancelledStaleCount };
}

export function listDueTravelReminders(db: DatabaseSync): OutboxMessage[] {
  const nowSql = formatSqlUtcDateTime();
  const rows = db
    .prepare(
      `SELECT o.*
       FROM notification_outbox o
       LEFT JOIN bookings b ON (o.reference_type = 'BOOKING' AND o.reference_id = b.id)
       WHERE o.template_name = 'travel_reminder_v1'
         AND o.status = 'PENDING'
         AND (o.scheduled_at IS NULL OR o.scheduled_at <= ?)
         AND (b.id IS NULL OR b.status = 'CONFIRMED')
       ORDER BY o.scheduled_at ASC, o.id ASC`
    )
    .all(nowSql);

  return rows.map((r) => ({
    id: Number(r.id),
    channel: String(r.channel) as 'WHATSAPP' | 'EMAIL',
    recipientPhone: String(r.recipient_phone),
    templateName: String(r.template_name),
    payloadJson: String(r.payload_json),
    referenceType: String(r.reference_type),
    referenceId: Number(r.reference_id),
    status: String(r.status) as OutboxStatus,
    retryCount: Number(r.retry_count),
    lastError: r.last_error ? String(r.last_error) : null,
    providerMessageId: r.provider_message_id ? String(r.provider_message_id) : null,
    scheduledAt: r.scheduled_at ? String(r.scheduled_at) : null,
    createdAt: String(r.created_at),
    sentAt: r.sent_at ? String(r.sent_at) : null,
  }));
}

export function markOutboxDispatchResult(
  db: DatabaseSync,
  id: number,
  result: { success: boolean; providerMessageId?: string; error?: string }
): void {
  if (result.success) {
    const msgRow = db
      .prepare('SELECT template_name, reference_type, reference_id FROM notification_outbox WHERE id = ?')
      .get(id) as
      | { template_name?: string; reference_type?: string; reference_id?: number }
      | undefined;

    db.prepare(
      `UPDATE notification_outbox
       SET status = 'SENT', provider_message_id = ?, last_error = NULL, sent_at = datetime('now')
       WHERE id = ?`
    ).run(result.providerMessageId ?? null, id);

    if (
      msgRow &&
      msgRow.template_name === 'travel_reminder_v1' &&
      msgRow.reference_type === 'BOOKING' &&
      msgRow.reference_id
    ) {
      db.prepare("UPDATE bookings SET last_whatsapp_reminder_at = datetime('now') WHERE id = ?").run(
        Number(msgRow.reference_id)
      );
    }
  } else {
    db.prepare(
      `UPDATE notification_outbox
       SET status = 'FAILED', retry_count = retry_count + 1, last_error = ?
       WHERE id = ?`
    ).run(result.error ?? 'Unknown error', id);
  }
}

export function queueUpcomingTravelReminders(
  db: DatabaseSync,
  actorName?: string | null
): { queuedCount: number; skippedCount: number; dueCount: number } {
  const res = syncScheduledTravelReminders(db, actorName);
  return {
    queuedCount: res.scheduledCount,
    skippedCount: res.skippedCount,
    dueCount: res.dueCount,
  };
}

export function getDashboardAndReports(
  db: DatabaseSync,
  partyId?: number,
  closingDate?: string,
  fromDate?: string,
  toDate?: string
) {
  const accounts = listAccounts(db);
  const entries = listJournalEntries(db);
  const bookings = listBookings(db);
  const users = listUsers(db);
  const parties = listParties(db);
  const invoices = listInvoices(db);
  const outbox = listOutboxMessages(db);

  const cleanFromDate = fromDate?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(fromDate.trim()) ? fromDate.trim().slice(0, 10) : undefined;
  const cleanToDate = toDate?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(toDate.trim()) ? toDate.trim().slice(0, 10) : undefined;

  const payoutRows = db
    .prepare(
      `SELECT cp.*, u.full_name AS user_name
       FROM commission_payouts cp
       JOIN users u ON u.id = cp.user_id
       ORDER BY cp.id DESC`
    )
    .all();
  const commissionPayouts: CommissionPayout[] = payoutRows.map((r) => ({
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

  const targetRows = db
    .prepare(
      `SELECT st.*, u.full_name AS user_name
       FROM sales_targets st
       LEFT JOIN users u ON u.id = st.user_id
       ORDER BY st.month_key DESC, st.id ASC`
    )
    .all();
  const salesTargets: SalesTarget[] = targetRows.map((r) => ({
    id: Number(r.id),
    monthKey: String(r.month_key),
    userId: r.user_id !== null && r.user_id !== undefined ? Number(r.user_id) : null,
    userName: r.user_name ? String(r.user_name) : null,
    targetSellingMinor: Number(r.target_selling_minor),
    targetProfitMinor: Number(r.target_profit_minor),
    updatedAt: String(r.updated_at),
  }));

  const periodEntries = cleanFromDate || cleanToDate
    ? filterJournalEntriesByDateRange(entries, { fromDate: cleanFromDate, toDate: cleanToDate })
    : entries;
  const cumulativeEntries = cleanToDate
    ? filterJournalEntriesByDateRange(entries, { toDate: cleanToDate })
    : entries;

  const trialBalance = computeTrialBalance(accounts, periodEntries);
  const incomeStatement = computeIncomeStatement(trialBalance);
  const cumulativeTrialBalance = cleanFromDate || cleanToDate ? computeTrialBalance(accounts, cumulativeEntries) : trialBalance;
  const balanceSheet = computeBalanceSheet(cumulativeTrialBalance);
  const vatReturn = computeVatReturnReport({
    invoices,
    bookings,
    entries,
    accounts,
    fromDate: cleanFromDate,
    toDate: cleanToDate,
  });

  const settings = getAppSettings(db);
  const serviceProfitability = computeServiceProfitability(bookings);
  const bookingAlerts = computeTravelAndPassportAlerts(bookings, undefined, settings.currencyCode);
  const allotmentRows = db
    .prepare(
      `SELECT al.*, p.name AS supplier_name
       FROM allotments al
       LEFT JOIN parties p ON p.id = al.supplier_id
       ORDER BY al.release_date ASC, al.id DESC`
    )
    .all();
  const allotmentsList: Allotment[] = allotmentRows.map((r) => {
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
  const allotmentAlerts = computeAllotmentAlerts(allotmentsList);
  const supplierPayables = computeSupplierPayablesSchedule({ bookings, invoices, parties });
  const backupHealth = computeBackupHealthStatus({
    lastBackupAt: settings.lastBackupAt,
    lastAutoBackupAt: settings.lastAutoBackupAt,
    autoBackupIntervalHours: settings.autoBackupIntervalHours,
  });
  const payableDueAlerts = supplierPayables.items
    .filter((item) => item.urgency === 'OVERDUE' || item.urgency === 'DUE_SOON')
    .slice(0, 8)
    .map((item) => ({
      id: `payable-due-${item.id}`,
      severity: item.urgency === 'OVERDUE' ? ('HIGH' as const) : ('MEDIUM' as const),
      kind: 'SUPPLIER_PAYABLE_DUE' as const,
      bookingId: item.bookingId ?? 0,
      bookingNumber: item.referenceNumber,
      customerName: item.supplierName,
      dueDate: item.dueDate,
      message:
        item.daysUntilDue < 0
          ? `مستحق لمورد (${item.supplierName}) متأخر بـ ${Math.abs(item.daysUntilDue)} يوم — ${formatMoney(item.remainingMinor, settings.currencyCode)}`
          : `مستحق لمورد (${item.supplierName}) خلال ${item.daysUntilDue} يوم — ${formatMoney(item.remainingMinor, settings.currencyCode)}`,
    }));
  const alerts = [...bookingAlerts, ...allotmentAlerts, ...payableDueAlerts];
  const agentCommissions = computeAgentCommissions(bookings, users, commissionPayouts);
  const dailyCashClosing = computeDailyCashClosing(
    accounts,
    entries,
    closingDate && /^\d{4}-\d{2}-\d{2}$/.test(closingDate) ? closingDate : new Date().toISOString().slice(0, 10)
  );
  const agingReport = computeAgingReport({ parties, invoices, bookings });
  const cashFlowForecast = computeCashFlowForecast({ trialBalance: cumulativeTrialBalance, bookings, invoices, parties });
  const salesPerformance = computeSalesPerformanceComparison({ bookings, users, targets: salesTargets });
  const { suppliers: supplierAnalytics, destinations: destinationAnalytics } =
    computeSupplierAndDestinationAnalytics({ bookings, parties });

  const findBalance = (code: string) => {
    const row = cumulativeTrialBalance.find((r) => r.code === code);
    return row ? row.netBalanceMinor : 0;
  };

  const confirmedBookings = bookings.filter((b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED');
  const upcomingBookings = bookings
    .filter((b) => b.status === 'CONFIRMED')
    .sort((a, b) => a.travelDate.localeCompare(b.travelDate))
    .slice(0, 6);

  const unpaidBookingsCount = confirmedBookings.filter((b) => b.paidAmountMinor < b.totalSellingMinor).length;

  let partyStatement = null;
  if (partyId) {
    const party = parties.find((p) => p.id === partyId);
    if (party) {
      partyStatement = {
        party,
        rows: computePartyStatement(party.accountId, periodEntries),
      };
    }
  }

  return {
    kpis: {
      cashBalanceMinor: findBalance('1101'),
      bankBalanceMinor: findBalance('1102'),
      cashIqdBalanceMinor: findBalance('1103'),
      bankIqdBalanceMinor: findBalance('1104'),
      receivablesMinor: findBalance('1201'),
      payablesMinor: -findBalance('2101'),
      totalRevenueMinor: incomeStatement.totalRevenueMinor,
      netProfitMinor: incomeStatement.netProfitMinor,
      invoicesCount: invoices.length,
      bookingsCount: bookings.length,
      confirmedBookingsCount: confirmedBookings.length,
      unpaidBookingsCount,
      totalBookingProfitMinor: confirmedBookings.reduce((s, b) => s + b.profitMinor, 0),
      pendingWhatsAppCount: outbox.filter((m) => m.status === 'PENDING').length,
    },
    dateRange: { fromDate: cleanFromDate || null, toDate: cleanToDate || null },
    trialBalance,
    incomeStatement,
    balanceSheet,
    vatReturn,
    serviceProfitability,
    agentCommissions,
    commissionPayouts,
    dailyCashClosing,
    agingReport,
    cashFlowForecast,
    salesPerformance,
    salesTargets,
    supplierAnalytics,
    destinationAnalytics,
    supplierPayables,
    backupHealth,
    alerts,
    partyStatement,
    upcomingBookings,
    recentInvoices: invoices.slice(0, 6),
  };
}

export function createDatabaseBackupSnapshot(
  db: DatabaseSync,
  actorName?: string | null,
  prefix = 'hawana-erp-backup'
): string {
  const baseDir = path.resolve(path.dirname(resolveDatabasePath()), 'backups');
  fs.mkdirSync(baseDir, { recursive: true });
  const safeName = `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const targetPath = path.resolve(baseDir, safeName);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new Error('مسار النسخ الاحتياطي غير صالح');
  }
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  setSetting(db, 'last_backup_at', new Date().toISOString());

  // Enforce retention policy: keep newest 30 snapshots
  try {
    const snapshots = fs
      .readdirSync(baseDir)
      .filter((f) => f.endsWith('.db') && f.startsWith('hawana-erp-backup-'))
      .map((f) => {
        const full = path.join(baseDir, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of snapshots.slice(30)) {
      fs.rmSync(stale.full, { force: true });
    }
  } catch {
    // Ignore cleanup errors
  }

  recordAuditLog(db, {
    action: 'BACKUP_DATABASE',
    entityType: 'SYSTEM',
    entityId: null,
    actorName,
    details: `حفظ نسخة احتياطية: ${safeName}`,
  });
  return targetPath;
}
