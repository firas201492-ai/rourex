import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';
import { formatMoney, normalizePhoneE164, toMinorUnits } from '../src/core/accounting.ts';
import type {
  AuthUser,
  Booking,
  BookingServiceType,
  Party,
  PartyType,
  PaymentMethod,
  UserRole,
  VoucherType,
  WhatsAppAgentChannel,
  WhatsAppAgentChatMessage,
  WhatsAppAgentChatResponse,
  WhatsAppAgentLog,
  WhatsAppAgentLogStatus,
} from '../src/core/types.ts';
import {
  WHATSAPP_AGENT_MUTATING_TOOLS,
  isToolAllowedForRole,
  normalizeIncomingWebhookPhone,
  type WhatsAppAgentToolName,
} from '../src/core/whatsappAgentPolicy.ts';
import {
  cancelBooking,
  completeBooking,
  confirmBooking,
  createBooking,
  createParty,
  createVoucher,
  getAppSettings,
  getBookingById,
  getDashboardAndReports,
  getSetting,
  issueInvoiceFromBooking,
  listBookings,
  listInvoices,
  listParties,
  recordAuditLog,
  recordBookingPayment,
} from './db.ts';
import {
  convertQuotationToBooking,
  createOperatingExpense,
  createQuotation,
  createTreasuryTransfer,
  filterAndSanitizeBookingsForUser,
  filterQuotationsForUser,
  listAllotments,
  listQuotations,
  sanitizeDashboardForRole,
} from './dbExtensions.ts';

export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  const cleanSecret = appSecret.trim();
  if (!cleanSecret || !rawBody || !signatureHeader) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expected = `sha256=${crypto.createHmac('sha256', cleanSecret).update(rawBody).digest('hex')}`;
  const actualBuf = Buffer.from(signatureHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function resolveStaffActorByPhone(
  db: DatabaseSync,
  rawPhone: string
): { phoneE164: string; user: AuthUser } | null {
  const agentEnabled = getSetting(db, 'whatsapp_agent_enabled', '1') !== '0';
  if (!agentEnabled) return null;

  const phoneE164 = normalizeIncomingWebhookPhone(rawPhone);
  if (!phoneE164) return null;

  const adminPhoneRaw = getSetting(db, 'admin_whatsapp_phone', '').trim();
  if (adminPhoneRaw) {
    try {
      const normalizedAdmin = normalizePhoneE164(adminPhoneRaw);
      if (normalizedAdmin && normalizedAdmin === phoneE164) {
        return {
          phoneE164,
          user: {
            userId: 0,
            username: 'admin',
            fullName: 'المدير العام',
            role: 'ADMIN',
          },
        };
      }
    } catch {
      // Ignore malformed stored admin phone
    }
  }

  const row = db
    .prepare(
      `SELECT id, username, full_name, role, token_version
       FROM users
       WHERE whatsapp_phone_e164 = ? AND is_active = 1
       LIMIT 1`
    )
    .get(phoneE164) as
    | { id: number; username: string; full_name: string; role: UserRole; token_version: number | null }
    | undefined;

  if (!row) return null;

  return {
    phoneE164,
    user: {
      userId: Number(row.id),
      username: String(row.username),
      fullName: String(row.full_name),
      role: String(row.role) as UserRole,
      tokenVersion: Number(row.token_version ?? 1),
    },
  };
}

export function hasProcessedWaMessageId(db: DatabaseSync, waMessageId: string): boolean {
  if (!waMessageId.trim()) return false;
  const row = db
    .prepare('SELECT id FROM whatsapp_agent_logs WHERE wa_message_id = ? LIMIT 1')
    .get(waMessageId.trim());
  return Boolean(row);
}

export function recordWhatsAppAgentLog(
  db: DatabaseSync,
  entry: {
    waMessageId?: string | null;
    senderPhone: string;
    matchedUserId?: number | null;
    matchedUserName?: string | null;
    matchedRole?: UserRole | null;
    channel: WhatsAppAgentChannel;
    userMessage: string;
    toolsExecuted?: string[];
    agentReply?: string | null;
    status: WhatsAppAgentLogStatus;
  }
): number | null {
  try {
    const res = db
      .prepare(
        `INSERT INTO whatsapp_agent_logs (
          wa_message_id, sender_phone, matched_user_id, matched_user_name, matched_role,
          channel, user_message, tools_executed_json, agent_reply, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.waMessageId?.trim() || null,
        entry.senderPhone,
        entry.matchedUserId ?? null,
        entry.matchedUserName ?? null,
        entry.matchedRole ?? null,
        entry.channel,
        entry.userMessage.slice(0, 4000),
        JSON.stringify(entry.toolsExecuted ?? []),
        entry.agentReply ? entry.agentReply.slice(0, 8000) : null,
        entry.status
      );
    return Number(res.lastInsertRowid);
  } catch (err) {
    // Ignore duplicate wa_message_id if webhook retries concurrently
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) return null;
    throw err;
  }
}

export function listWhatsAppAgentLogs(db: DatabaseSync, limit = 60): WhatsAppAgentLog[] {
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  const rows = db
    .prepare('SELECT * FROM whatsapp_agent_logs ORDER BY id DESC LIMIT ?')
    .all(safeLimit);

  return rows.map((r) => {
    let toolsExecuted: string[] = [];
    if (r.tools_executed_json) {
      try {
        const parsed = JSON.parse(String(r.tools_executed_json));
        if (Array.isArray(parsed)) toolsExecuted = parsed.map((x) => String(x));
      } catch {
        toolsExecuted = [];
      }
    }
    return {
      id: Number(r.id),
      waMessageId: r.wa_message_id ? String(r.wa_message_id) : null,
      senderPhone: String(r.sender_phone),
      matchedUserId: r.matched_user_id !== null && r.matched_user_id !== undefined ? Number(r.matched_user_id) : null,
      matchedUserName: r.matched_user_name ? String(r.matched_user_name) : null,
      matchedRole: r.matched_role ? (String(r.matched_role) as UserRole) : null,
      channel: String(r.channel) as WhatsAppAgentChannel,
      userMessage: String(r.user_message),
      toolsExecuted,
      agentReply: r.agent_reply ? String(r.agent_reply) : null,
      status: String(r.status) as WhatsAppAgentLogStatus,
      createdAt: String(r.created_at),
    };
  });
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function resolveBookingByArg(
  db: DatabaseSync,
  args: Record<string, unknown>,
  actor: AuthUser
): Booking {
  const settings = getAppSettings(db);
  const allVisible = filterAndSanitizeBookingsForUser(listBookings(db), actor.role, actor.userId, settings);

  const rawId = Number(args.bookingId || 0);
  if (Number.isInteger(rawId) && rawId > 0) {
    const match = allVisible.find((b) => b.id === rawId);
    if (!match) throw new Error(`الحجز رقم #${rawId} غير موجود أو لا تملك صلاحية الوصول إليه`);
    return match;
  }

  const rawNumber = typeof args.bookingNumber === 'string' ? args.bookingNumber.trim().toUpperCase() : '';
  if (rawNumber) {
    const match = allVisible.find((b) => b.bookingNumber.toUpperCase() === rawNumber);
    if (!match) throw new Error(`الحجز رقم "${rawNumber}" غير موجود أو لا تملك صلاحية الوصول إليه`);
    return match;
  }

  throw new Error('يرجى تحديد رقم الحجز (مثل BK-0001) أو معرف الحجز');
}

function resolvePartyByArg(db: DatabaseSync, args: Record<string, unknown>, preferredType?: PartyType): Party {
  const allParties = listParties(db);
  const rawId = Number(args.partyId || 0);
  if (Number.isInteger(rawId) && rawId > 0) {
    const byId = allParties.find((p) => p.id === rawId);
    if (!byId) throw new Error(`الطرف رقم #${rawId} غير موجود`);
    return byId;
  }

  const query = typeof args.partyQuery === 'string' ? args.partyQuery.trim() : '';
  if (!query) throw new Error('يرجى تحديد اسم أو رقم جوال العميل أو المورد');
  const qLower = query.toLowerCase();
  const candidates = allParties.filter((p) => {
    if (preferredType && p.partyType !== preferredType && p.partyType !== 'BOTH') return false;
    return (
      p.name.toLowerCase().includes(qLower) ||
      (p.phoneE164 && p.phoneE164.toLowerCase().includes(qLower))
    );
  });

  if (candidates.length === 0) {
    throw new Error(`لم يتم العثور على عميل أو مورد يطابق "${query}"`);
  }
  if (candidates.length > 1) {
    const exact = candidates.find((c) => c.name.toLowerCase() === qLower || c.phoneE164 === query);
    if (exact) return exact;
    throw new Error(
      `يوجد أكثر من طرف مطابق لـ "${query}": ${candidates
        .slice(0, 5)
        .map((c) => `${c.name} (#${c.id})`)
        .join('، ')}. يرجى تحديد الاسم الكامل أو المعرف.`
    );
  }
  return candidates[0];
}

interface PartyStatementLineSummary {
  date: string;
  reference: string;
  description: string;
  debitMinor: number;
  creditMinor: number;
  runningBalanceMinor: number;
  sortOrder: number;
}

function computeIndividualPartyStatement(
  db: DatabaseSync,
  party: Party,
  baseCurrency: string
): {
  currentBalanceMinor: number;
  currentBalanceFormatted: string;
  balanceDirectionLabel: string;
  totalDebitMinor: number;
  totalCreditMinor: number;
  rows: Array<{
    date: string;
    reference: string;
    description: string;
    debit: string;
    credit: string;
    runningBalance: string;
  }>;
} {
  const events: Omit<PartyStatementLineSummary, 'runningBalanceMinor'>[] = [];

  // 1. Confirmed / Completed bookings as Customer
  const custBookings = db
    .prepare(
      `SELECT id, booking_number, title, travel_date, created_at, total_selling_minor
       FROM bookings
       WHERE customer_id = ? AND status IN ('CONFIRMED','COMPLETED')`
    )
    .all(party.id) as Array<{
    id: number;
    booking_number: string;
    title: string;
    travel_date: string;
    created_at: string;
    total_selling_minor: number;
  }>;

  for (const b of custBookings) {
    events.push({
      date: String(b.created_at).slice(0, 10) || String(b.travel_date).slice(0, 10),
      reference: String(b.booking_number),
      description: `استحقاق حجز: ${String(b.title)}`,
      debitMinor: Number(b.total_selling_minor),
      creditMinor: 0,
      sortOrder: 1,
    });
  }

  // 2. Confirmed / Completed bookings as Supplier (cost obligation)
  const supBookings = db
    .prepare(
      `SELECT id, booking_number, title, supplier_id, cost_minor, created_at
       FROM bookings
       WHERE status IN ('CONFIRMED','COMPLETED')`
    )
    .all() as Array<{
    id: number;
    booking_number: string;
    title: string;
    supplier_id: number | null;
    cost_minor: number;
    created_at: string;
  }>;
  const svcRows = db
    .prepare('SELECT booking_id, supplier_id, cost_minor, title FROM booking_service_items')
    .all() as Array<{ booking_id: number; supplier_id: number | null; cost_minor: number; title: string }>;
  const svcByBooking = new Map<number, typeof svcRows>();
  for (const s of svcRows) {
    const arr = svcByBooking.get(Number(s.booking_id)) ?? [];
    arr.push(s);
    svcByBooking.set(Number(s.booking_id), arr);
  }
  for (const sb of supBookings) {
    const fallbackSid = sb.supplier_id !== null && sb.supplier_id !== undefined ? Number(sb.supplier_id) : null;
    const items = svcByBooking.get(Number(sb.id));
    if (items && items.length > 0) {
      let supplierCostForParty = 0;
      for (const si of items) {
        const sid = si.supplier_id !== null && si.supplier_id !== undefined ? Number(si.supplier_id) : fallbackSid;
        if (sid === party.id) supplierCostForParty += Number(si.cost_minor);
      }
      if (supplierCostForParty > 0) {
        events.push({
          date: String(sb.created_at).slice(0, 10),
          reference: String(sb.booking_number),
          description: `مستحق مورد عن حجز: ${String(sb.title)}`,
          debitMinor: 0,
          creditMinor: supplierCostForParty,
          sortOrder: 1,
        });
      }
    } else if (fallbackSid === party.id && Number(sb.cost_minor) > 0) {
      events.push({
        date: String(sb.created_at).slice(0, 10),
        reference: String(sb.booking_number),
        description: `مستحق مورد عن حجز: ${String(sb.title)}`,
        debitMinor: 0,
        creditMinor: Number(sb.cost_minor),
        sortOrder: 1,
      });
    }
  }

  // 3. Cancellation fees on cancelled bookings
  const cancelledFees = db
    .prepare(
      `SELECT booking_number, title, cancellation_fee_minor, created_at
       FROM bookings
       WHERE customer_id = ? AND status = 'CANCELLED' AND cancellation_fee_minor > 0`
    )
    .all(party.id) as Array<{
    booking_number: string;
    title: string;
    cancellation_fee_minor: number;
    created_at: string;
  }>;
  for (const cf of cancelledFees) {
    events.push({
      date: String(cf.created_at).slice(0, 10),
      reference: String(cf.booking_number),
      description: `غرامة إلغاء حجز: ${String(cf.title)}`,
      debitMinor: Number(cf.cancellation_fee_minor),
      creditMinor: 0,
      sortOrder: 2,
    });
  }

  // 4. Issued credit invoices
  const invoices = db
    .prepare(
      `SELECT invoice_number, invoice_type, payment_method, invoice_date, total_minor
       FROM invoices
       WHERE party_id = ? AND status = 'ISSUED' AND payment_method = 'CREDIT'`
    )
    .all(party.id) as Array<{
    invoice_number: string;
    invoice_type: string;
    invoice_date: string;
    total_minor: number;
  }>;
  for (const inv of invoices) {
    const total = Number(inv.total_minor);
    const isDebit = inv.invoice_type === 'SALE' || inv.invoice_type === 'PURCHASE_RETURN';
    events.push({
      date: String(inv.invoice_date).slice(0, 10),
      reference: String(inv.invoice_number),
      description:
        inv.invoice_type === 'SALE'
          ? 'فاتورة مبيعات آجلة'
          : inv.invoice_type === 'SALE_RETURN'
            ? 'إشعار دائن / مرتجع مبيعات'
            : inv.invoice_type === 'PURCHASE'
              ? 'فاتورة مشتريات من المورد'
              : 'مرتجع مشتريات',
      debitMinor: isDebit ? total : 0,
      creditMinor: isDebit ? 0 : total,
      sortOrder: 2,
    });
  }

  // 5. Vouchers
  const vouchers = db
    .prepare(
      `SELECT voucher_number, voucher_type, voucher_date, amount_minor, fx_diff_minor, notes
       FROM vouchers
       WHERE party_id = ?`
    )
    .all(party.id) as Array<{
    voucher_number: string;
    voucher_type: string;
    voucher_date: string;
    amount_minor: number;
    fx_diff_minor: number | null;
    notes: string | null;
  }>;
  for (const v of vouchers) {
    const amt = Number(v.amount_minor);
    const fxDiff = Number(v.fx_diff_minor || 0);
    const isReceipt = String(v.voucher_type) === 'RECEIPT';
    const settled = isReceipt ? amt - fxDiff : amt + fxDiff;
    events.push({
      date: String(v.voucher_date).slice(0, 10),
      reference: String(v.voucher_number),
      description: `${isReceipt ? 'سند قبض' : 'سند صرف'}${v.notes ? ` — ${String(v.notes)}` : ''}`,
      debitMinor: isReceipt ? 0 : settled,
      creditMinor: isReceipt ? settled : 0,
      sortOrder: 3,
    });
  }

  // 6. Applied loyalty balance credits
  const loyaltyCredits = db
    .prepare(
      `SELECT id, created_at, amount_minor, description
       FROM customer_loyalty_transactions
       WHERE customer_id = ? AND tx_type = 'REDEEM' AND apply_to_balance = 1 AND amount_minor > 0`
    )
    .all(party.id) as Array<{ id: number; created_at: string; amount_minor: number; description: string }>;
  for (const lc of loyaltyCredits) {
    events.push({
      date: String(lc.created_at).slice(0, 10),
      reference: `LOY-${lc.id}`,
      description: String(lc.description || 'استبدال نقاط ولاء'),
      debitMinor: 0,
      creditMinor: Number(lc.amount_minor),
      sortOrder: 4,
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.sortOrder - b.sortOrder || a.reference.localeCompare(b.reference));

  let running = 0;
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  const fullRows: PartyStatementLineSummary[] = events.map((e) => {
    totalDebitMinor += e.debitMinor;
    totalCreditMinor += e.creditMinor;
    running += e.debitMinor - e.creditMinor;
    return { ...e, runningBalanceMinor: running };
  });

  const balanceDirectionLabel =
    running > 0
      ? 'مدين (مستحق للشركة على الطرف)'
      : running < 0
        ? 'دائن (مستحق للطرف على الشركة)'
        : 'رصيد متوازن (صفر)';

  return {
    currentBalanceMinor: running,
    currentBalanceFormatted: formatMoney(Math.abs(running), baseCurrency),
    balanceDirectionLabel,
    totalDebitMinor,
    totalCreditMinor,
    rows: fullRows.slice(-25).map((r) => ({
      date: r.date,
      reference: r.reference,
      description: r.description,
      debit: r.debitMinor > 0 ? formatMoney(r.debitMinor, baseCurrency) : '0.00',
      credit: r.creditMinor > 0 ? formatMoney(r.creditMinor, baseCurrency) : '0.00',
      runningBalance: formatMoney(r.runningBalanceMinor, baseCurrency),
    })),
  };
}

const ALL_AGENT_FUNCTION_DECLARATIONS: Array<FunctionDeclaration & { name: WhatsAppAgentToolName }> = [
  {
    name: 'get_dashboard_summary',
    description: 'استعلام ملخص الوضع التشغيلي والمالي للشركة (الأرصدة النقدية والبنكية، الذمم، الإيرادات، الحجوزات غير المسددة، والتنبيهات).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fromDate: { type: Type.STRING, description: 'تاريخ بداية الفترة بصيغة YYYY-MM-DD (اختياري)' },
        toDate: { type: Type.STRING, description: 'تاريخ نهاية الفترة بصيغة YYYY-MM-DD (اختياري)' },
      },
    },
  },
  {
    name: 'list_operational_alerts',
    description: 'عرض التنبيهات التشغيلية العاجلة: انتهاء الجوازات، مواعيد السفر القريبة، مهلة التذاكر (Time Limit)، والمستحقات المتأخرة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.INTEGER, description: 'الحد الأقصى لعدد التنبيهات (افتراضي 10)' },
      },
    },
  },
  {
    name: 'search_bookings',
    description: 'البحث عن الحجوزات السياحية حسب رقم الحجز أو اسم العميل أو الوجهة أو رقم PNR أو حالة الحجز أو الحجوزات غير المسددة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'كلمة البحث: رقم الحجز، اسم العميل، الوجهة، أو PNR' },
        status: { type: Type.STRING, description: 'فلتر الحالة: DRAFT أو CONFIRMED أو COMPLETED أو CANCELLED' },
        unpaidOnly: { type: Type.BOOLEAN, description: 'إذا كان true يعرض فقط الحجوزات التي عليها متبقي تحصيل' },
      },
    },
  },
  {
    name: 'get_booking_details',
    description: 'جلب التفاصيل الكاملة لحجز محدد مع المسافرين والخدمات والمدفوعات والمتبقي.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        bookingNumber: { type: Type.STRING, description: 'رقم الحجز مثل BK-0001' },
        bookingId: { type: Type.INTEGER, description: 'المعرف الرقمي للحجز' },
      },
    },
  },
  {
    name: 'create_booking',
    description: 'تسجيل حجز سياحي جديد في النظام (طيران، فندق، باقة، تأشيرة، أو توصيل).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        serviceType: { type: Type.STRING, description: 'نوع الخدمة: FLIGHT أو HOTEL أو PACKAGE أو VISA أو TRANSFER' },
        customerId: { type: Type.INTEGER, description: 'معرف العميل إذا كان مسجلاً مسبقاً' },
        customerName: { type: Type.STRING, description: 'اسم العميل (إذا لم يحدد customerId)' },
        customerPhoneE164: { type: Type.STRING, description: 'رقم جوال العميل الدولي مثل +966501234567 (اختياري)' },
        supplierId: { type: Type.INTEGER, description: 'معرف المورد السياحي (اختياري)' },
        title: { type: Type.STRING, description: 'عنوان الحجز' },
        destination: { type: Type.STRING, description: 'الوجهة أو خط الرحلة' },
        travelDate: { type: Type.STRING, description: 'تاريخ السفر بصيغة YYYY-MM-DD' },
        returnDate: { type: Type.STRING, description: 'تاريخ العودة بصيغة YYYY-MM-DD (اختياري)' },
        pnrReference: { type: Type.STRING, description: 'مرجع الحجز PNR (اختياري)' },
        costAmount: { type: Type.NUMBER, description: 'تكلفة المورد بالعملة الأساسية (اختياري، 0 أو أكثر)' },
        sellingAmount: { type: Type.NUMBER, description: 'سعر البيع للعميل قبل الضريبة بالعملة الأساسية' },
        taxRatePercent: { type: Type.NUMBER, description: 'نسبة الضريبة % (اختياري، يأخذ الافتراضي من الإعدادات)' },
        confirmImmediately: { type: Type.BOOLEAN, description: 'اعتماد الحجز وترحيل القيد المحاسبي فوراً (افتراضي true)' },
        notes: { type: Type.STRING, description: 'ملاحظات الحجز (اختياري)' },
      },
      required: ['serviceType', 'title', 'destination', 'travelDate', 'sellingAmount'],
    },
  },
  {
    name: 'update_booking_status',
    description: 'تحديث حالة حجز موجود: اعتماد (CONFIRM) أو إتمام (COMPLETE) أو إلغاء (CANCEL).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        bookingNumber: { type: Type.STRING, description: 'رقم الحجز مثل BK-0001' },
        bookingId: { type: Type.INTEGER, description: 'المعرف الرقمي للحجز' },
        action: { type: Type.STRING, description: 'الإجراء: CONFIRM أو COMPLETE أو CANCEL' },
        penaltyAmount: { type: Type.NUMBER, description: 'غرامة الإلغاء إن وجدت عند الإلغاء' },
        refundAmount: { type: Type.NUMBER, description: 'مبلغ الاسترجاع للعميل عند الإلغاء إن وجد' },
        refundAccountCode: { type: Type.STRING, description: 'حساب الاسترجاع 1101 أو 1102 عند وجود استرجاع نقدي' },
      },
      required: ['action'],
    },
  },
  {
    name: 'record_booking_payment',
    description: 'تسجيل دفعة مالية على حجز سياحي: تحصيل دفعة من العميل (CUSTOMER_RECEIPT) أو سداد للمورد (SUPPLIER_PAYMENT) مع إنشاء السند والقيد المحاسبي تلقائياً.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        bookingNumber: { type: Type.STRING, description: 'رقم الحجز مثل BK-0001' },
        bookingId: { type: Type.INTEGER, description: 'المعرف الرقمي للحجز' },
        direction: { type: Type.STRING, description: 'CUSTOMER_RECEIPT لتحصيل من عميل، أو SUPPLIER_PAYMENT لسداد مورد (افتراضي CUSTOMER_RECEIPT)' },
        amount: { type: Type.NUMBER, description: 'مبلغ الدفعة بالعملة الأساسية (رقم أكبر من صفر)' },
        paymentAccountCode: { type: Type.STRING, description: 'كود الخزينة أو البنك: 1101 صندوق رئيسي، 1102 البنك (افتراضي 1102)' },
        voucherDate: { type: Type.STRING, description: 'تاريخ السند YYYY-MM-DD (افتراضي تاريخ اليوم)' },
        notes: { type: Type.STRING, description: 'بيان أو ملاحظة السند' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'search_parties',
    description: 'البحث عن العملاء أو الموردين بالاسم أو رقم الجوال لمعرفة معرفهم ورصيدهم الحالي.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'جزء من الاسم أو رقم الجوال (اختياري، يعرض الكل إذا كان فارغاً)' },
        partyType: { type: Type.STRING, description: 'CUSTOMER للعملاء أو SUPPLIER للموردين أو BOTH' },
      },
    },
  },
  {
    name: 'create_party',
    description: 'إضافة عميل أو مورد جديد إلى دليل العملاء والموردين.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        partyType: { type: Type.STRING, description: 'CUSTOMER أو SUPPLIER أو BOTH' },
        name: { type: Type.STRING, description: 'الاسم الكامل للعميل أو المورد' },
        phoneE164: { type: Type.STRING, description: 'رقم الواتساب بالصيغة الدولية مثل +966501234567' },
        notes: { type: Type.STRING, description: 'ملاحظات إضافية' },
      },
      required: ['partyType', 'name'],
    },
  },
  {
    name: 'get_party_statement',
    description: 'استخراج كشف حساب تفصيلي لعميل أو مورد محدد (الرصيد الحالي وآخر الحركات المالية من حجوزات وفواتير وسندات).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        partyQuery: { type: Type.STRING, description: 'اسم العميل أو المورد أو رقم جواله' },
        partyId: { type: Type.INTEGER, description: 'معرف الطرف الرقمي' },
      },
    },
  },
  {
    name: 'list_invoices',
    description: 'استعراض الفواتير المسجلة في النظام (مبيعات / مشتريات / مرتجعات) حسب العميل أو النوع أو الحالة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'بحث برقم الفاتورة أو اسم العميل/المورد' },
        invoiceType: { type: Type.STRING, description: 'SALE أو PURCHASE أو SALE_RETURN أو PURCHASE_RETURN' },
      },
    },
  },
  {
    name: 'issue_invoice_from_booking',
    description: 'إصدار فاتورة ضريبية رسمية مرتبطة بحجز مؤكد وترحيلها.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        bookingNumber: { type: Type.STRING, description: 'رقم الحجز مثل BK-0001' },
        bookingId: { type: Type.INTEGER, description: 'معرف الحجز الرقمي' },
      },
    },
  },
  {
    name: 'record_voucher',
    description: 'تسجيل سند قبض (RECEIPT) من عميل أو سند صرف (PAYMENT) لمورد على الحساب العام (غير مرتبط بحجز محدد أو مرتبط بحجز اختيارياً).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        voucherType: { type: Type.STRING, description: 'RECEIPT لسند قبض، أو PAYMENT لسند صرف' },
        partyQuery: { type: Type.STRING, description: 'اسم العميل أو المورد' },
        partyId: { type: Type.INTEGER, description: 'معرف العميل أو المورد' },
        amount: { type: Type.NUMBER, description: 'مبلغ السند' },
        paymentAccountCode: { type: Type.STRING, description: 'حساب الصندوق أو البنك (1101 صندوق، 1102 بنك - افتراضي 1102)' },
        voucherDate: { type: Type.STRING, description: 'التاريخ YYYY-MM-DD (افتراضي اليوم)' },
        bookingNumber: { type: Type.STRING, description: 'رقم حجز مرتبط اختياري' },
        notes: { type: Type.STRING, description: 'ملاحظات السند' },
      },
      required: ['voucherType', 'amount'],
    },
  },
  {
    name: 'record_operating_expense',
    description: 'تسجيل مصروف تشغيلي للشركة (مثل رواتب، إيجار، كهرباء، تسويق، مصروفات إدارية) مع القيد المحاسبي.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: { type: Type.NUMBER, description: 'قيمة المصروف' },
        description: { type: Type.STRING, description: 'بيان ووصف المصروف' },
        category: { type: Type.STRING, description: 'تصنيف المصروف مثل: رواتب، إيجار، تسويق، مرافق، مصروفات عامة' },
        expenseAccountCode: { type: Type.STRING, description: 'كود حساب المصروف: 5201 رواتب، 5202 إيجار، 5203 تسويق، 5204 مرافق، 5205 عمولات بنكية (افتراضي 5204 أو 5202 حسب الوصف)' },
        paymentAccountCode: { type: Type.STRING, description: 'حساب الدفع: 1101 صندوق، 1102 بنك (افتراضي 1102)' },
        vendorName: { type: Type.STRING, description: 'اسم الجهة المستفيدة (اختياري)' },
        expenseDate: { type: Type.STRING, description: 'تاريخ المصروف YYYY-MM-DD (افتراضي اليوم)' },
      },
      required: ['amount', 'description'],
    },
  },
  {
    name: 'list_quotations',
    description: 'استعراض عروض الأسعار السياحية المفتوحة والمعتمدة والمحولة إلى حجوزات.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'بحث برقم العرض أو اسم العميل أو الوجهة' },
        status: { type: Type.STRING, description: 'OPEN أو APPROVED أو CONVERTED أو REJECTED أو EXPIRED' },
      },
    },
  },
  {
    name: 'create_quotation',
    description: 'إنشاء عرض سعر سياحي جديد لعميل مع إمكانية تحويله لاحقاً إلى حجز.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: 'اسم العميل' },
        customerPhoneE164: { type: Type.STRING, description: 'جوال العميل الدولي (اختياري)' },
        title: { type: Type.STRING, description: 'عنوان عرض السعر' },
        destination: { type: Type.STRING, description: 'الوجهة' },
        travelDate: { type: Type.STRING, description: 'تاريخ السفر YYYY-MM-DD' },
        returnDate: { type: Type.STRING, description: 'تاريخ العودة YYYY-MM-DD (اختياري)' },
        serviceType: { type: Type.STRING, description: 'FLIGHT أو HOTEL أو PACKAGE أو VISA أو TRANSFER' },
        costAmount: { type: Type.NUMBER, description: 'التكلفة التقديرية (اختياري)' },
        sellingAmount: { type: Type.NUMBER, description: 'سعر البيع قبل الضريبة' },
        notes: { type: Type.STRING, description: 'ملاحظات العرض' },
      },
      required: ['customerName', 'title', 'destination', 'travelDate', 'sellingAmount'],
    },
  },
  {
    name: 'convert_quotation_to_booking',
    description: 'تحويل عرض سعر قائم إلى حجز سياحي مؤكد في النظام.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        quoteNumber: { type: Type.STRING, description: 'رقم عرض السعر مثل QT-0001' },
        quotationId: { type: Type.INTEGER, description: 'المعرف الرقمي لعرض السعر' },
      },
    },
  },
  {
    name: 'get_financial_reports_summary',
    description: 'جلب التقارير المالية والمحاسبية الشاملة: قائمة الدخل، الميزانية العمومية، إقرار ضريبة القيمة المضافة، أعمار الذمم، مستحقات الموردين، وإغلاق الصندوق اليومي.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fromDate: { type: Type.STRING, description: 'من تاريخ YYYY-MM-DD (اختياري)' },
        toDate: { type: Type.STRING, description: 'إلى تاريخ YYYY-MM-DD (اختياري)' },
        closingDate: { type: Type.STRING, description: 'تاريخ إغلاق الصندوق اليومي YYYY-MM-DD (افتراضي اليوم)' },
      },
    },
  },
  {
    name: 'create_treasury_transfer',
    description: 'تنفيذ تحويل نقدي/بنكي داخلي بين الصناديق والحسابات البنكية (1101، 1102، 1103، 1104).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fromAccountCode: { type: Type.STRING, description: 'كود الحساب المحوّل منه (مثل 1101 أو 1102)' },
        toAccountCode: { type: Type.STRING, description: 'كود الحساب المحوّل إليه (مثل 1102 أو 1101)' },
        amount: { type: Type.NUMBER, description: 'قيمة التحويل' },
        feeAmount: { type: Type.NUMBER, description: 'عمولة التحويل البنكي إن وجدت (افتراضي 0)' },
        transferDate: { type: Type.STRING, description: 'تاريخ التحويل YYYY-MM-DD (افتراضي اليوم)' },
        notes: { type: Type.STRING, description: 'ملاحظات التحويل' },
      },
      required: ['fromAccountCode', 'toAccountCode', 'amount'],
    },
  },
];

export async function executeAgentTool(
  db: DatabaseSync,
  actor: AuthUser,
  rawToolName: string,
  rawArgs: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const toolName = rawToolName as WhatsAppAgentToolName;
  if (!isToolAllowedForRole(toolName, actor.role)) {
    return {
      ok: false,
      error: `غير مصرح لدورك الوظيفي (${actor.role}) بتنفيذ الأداة (${rawToolName}).`,
    };
  }

  const settings = getAppSettings(db);
  const baseCurrency = settings.currencyCode || 'USD';
  const actorLabel = `${actor.fullName} (وكيل واتساب)`;

  try {
    switch (toolName) {
      case 'get_dashboard_summary': {
        const fromDate = typeof rawArgs.fromDate === 'string' ? rawArgs.fromDate : undefined;
        const toDate = typeof rawArgs.toDate === 'string' ? rawArgs.toDate : undefined;
        const dash = getDashboardAndReports(db, undefined, undefined, fromDate, toDate);
        const sanitized = sanitizeDashboardForRole(dash, actor.role, actor.userId, settings);
        const visibleBookings = filterAndSanitizeBookingsForUser(listBookings(db), actor.role, actor.userId, settings);
        const hideCost = actor.role === 'AGENT' && Boolean(settings.hideCostAndProfitForAgents);

        return {
          ok: true,
          currencyCode: baseCurrency,
          kpis: {
            cashBalance: formatMoney(sanitized.kpis.cashBalanceMinor, baseCurrency),
            bankBalance: formatMoney(sanitized.kpis.bankBalanceMinor, baseCurrency),
            receivables: formatMoney(sanitized.kpis.receivablesMinor, baseCurrency),
            payables: hideCost ? 'مخفي حسب الصلاحية' : formatMoney(sanitized.kpis.payablesMinor, baseCurrency),
            totalRevenue: formatMoney(sanitized.kpis.totalRevenueMinor, baseCurrency),
            netProfit: hideCost ? 'مخفي حسب الصلاحية' : formatMoney(sanitized.kpis.netProfitMinor, baseCurrency),
            bookingsCount: visibleBookings.length,
            confirmedBookingsCount: visibleBookings.filter((b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED').length,
            unpaidBookingsCount: visibleBookings.filter(
              (b) => (b.status === 'CONFIRMED' || b.status === 'COMPLETED') && b.paidAmountMinor < b.totalSellingMinor
            ).length,
            pendingWhatsAppCount: sanitized.kpis.pendingWhatsAppCount,
            alertsCount: sanitized.alerts.length,
          },
          topAlerts: sanitized.alerts.slice(0, 5).map((a) => ({
            severity: a.severity,
            message: a.message,
          })),
        };
      }

      case 'list_operational_alerts': {
        const limit = Math.max(1, Math.min(25, Number(rawArgs.limit || 10)));
        const dash = getDashboardAndReports(db);
        const sanitized = sanitizeDashboardForRole(dash, actor.role, actor.userId, settings);
        const allotments = listAllotments(db).filter((a) => a.status === 'ACTIVE' && a.remainingUnits > 0);
        return {
          ok: true,
          alertsCount: sanitized.alerts.length,
          alerts: sanitized.alerts.slice(0, limit).map((a) => ({
            severity: a.severity,
            kind: a.kind,
            bookingNumber: a.bookingNumber,
            customerName: a.customerName,
            dueDate: a.dueDate,
            message: a.message,
          })),
          activeAllotmentsCount: allotments.length,
        };
      }

      case 'search_bookings': {
        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
        const statusFilter = typeof rawArgs.status === 'string' ? rawArgs.status.trim().toUpperCase() : '';
        const unpaidOnly = Boolean(rawArgs.unpaidOnly);
        let rows = filterAndSanitizeBookingsForUser(listBookings(db), actor.role, actor.userId, settings);

        if (statusFilter) {
          rows = rows.filter((b) => b.status === statusFilter);
        }
        if (unpaidOnly) {
          rows = rows.filter(
            (b) => (b.status === 'CONFIRMED' || b.status === 'COMPLETED') && b.paidAmountMinor < b.totalSellingMinor
          );
        }
        if (query) {
          rows = rows.filter((b) =>
            [b.bookingNumber, b.customerName, b.title, b.destination, b.pnrReference || '']
              .join(' ')
              .toLowerCase()
              .includes(query)
          );
        }

        return {
          ok: true,
          totalMatched: rows.length,
          bookings: rows.slice(0, 15).map((b) => ({
            id: b.id,
            bookingNumber: b.bookingNumber,
            status: b.status,
            serviceType: b.serviceType,
            customerName: b.customerName,
            title: b.title,
            destination: b.destination,
            travelDate: b.travelDate,
            pnrReference: b.pnrReference,
            totalSelling: formatMoney(b.totalSellingMinor, baseCurrency),
            paidAmount: formatMoney(b.paidAmountMinor, baseCurrency),
            remainingToCollect: formatMoney(Math.max(0, b.totalSellingMinor - b.paidAmountMinor), baseCurrency),
          })),
        };
      }

      case 'get_booking_details': {
        const b = resolveBookingByArg(db, rawArgs, actor);
        const hideCost = actor.role === 'AGENT' && Boolean(settings.hideCostAndProfitForAgents);
        return {
          ok: true,
          booking: {
            id: b.id,
            bookingNumber: b.bookingNumber,
            status: b.status,
            serviceType: b.serviceType,
            customerId: b.customerId,
            customerName: b.customerName,
            customerPhone: b.customerPhoneE164,
            supplierName: b.supplierName,
            title: b.title,
            destination: b.destination,
            travelDate: b.travelDate,
            returnDate: b.returnDate,
            pnrReference: b.pnrReference,
            carrierOrHotel: b.carrierOrHotel,
            visaStage: b.visaStage,
            costAmount: hideCost ? 'مخفي حسب الصلاحية' : formatMoney(b.costMinor, baseCurrency),
            totalSelling: formatMoney(b.totalSellingMinor, baseCurrency),
            paidAmount: formatMoney(b.paidAmountMinor, baseCurrency),
            remainingAmount: formatMoney(Math.max(0, b.totalSellingMinor - b.paidAmountMinor), baseCurrency),
            profitAmount: hideCost ? 'مخفي حسب الصلاحية' : formatMoney(b.profitMinor, baseCurrency),
            passengersCount: (b.passengers || []).length,
            passengers: (b.passengers || []).map((p) => ({
              fullName: p.fullName,
              passportNumber: p.passportNumber,
              passportExpiry: p.passportExpiry,
            })),
            notes: b.notes,
          },
        };
      }

      case 'create_booking': {
        const rawSvc = String(rawArgs.serviceType || 'PACKAGE').trim().toUpperCase();
        const validSvc: BookingServiceType[] = ['FLIGHT', 'HOTEL', 'PACKAGE', 'VISA', 'TRANSFER'];
        const serviceType: BookingServiceType = validSvc.includes(rawSvc as BookingServiceType)
          ? (rawSvc as BookingServiceType)
          : 'PACKAGE';
        const sellingAmount = Number(rawArgs.sellingAmount || 0);
        const costAmount = Number(rawArgs.costAmount || 0);
        if (!Number.isFinite(sellingAmount) || sellingAmount <= 0) {
          throw new Error('سعر البيع يجب أن يكون أكبر من صفر');
        }
        const sellingMinor = toMinorUnits(sellingAmount);
        const costMinor = Number.isFinite(costAmount) && costAmount >= 0 ? toMinorUnits(costAmount) : 0;
        const taxRatePercent =
          rawArgs.taxRatePercent !== undefined ? Number(rawArgs.taxRatePercent) : settings.defaultTaxRate;

        const created = createBooking(db, {
          serviceType,
          customerId: rawArgs.customerId ? Number(rawArgs.customerId) : null,
          customerName: typeof rawArgs.customerName === 'string' ? rawArgs.customerName : null,
          customerPhoneE164: typeof rawArgs.customerPhoneE164 === 'string' ? rawArgs.customerPhoneE164 : null,
          supplierId: rawArgs.supplierId ? Number(rawArgs.supplierId) : null,
          agentUserId: actor.role === 'AGENT' ? actor.userId : null,
          title: String(rawArgs.title || ''),
          destination: String(rawArgs.destination || ''),
          travelDate: String(rawArgs.travelDate || getTodayIso()).slice(0, 10),
          returnDate: typeof rawArgs.returnDate === 'string' ? rawArgs.returnDate.slice(0, 10) : null,
          pnrReference: typeof rawArgs.pnrReference === 'string' ? rawArgs.pnrReference : null,
          costMinor,
          sellingMinor,
          taxRatePercent,
          confirmImmediately: rawArgs.confirmImmediately !== false,
          queueWhatsApp: false,
          notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : null,
          actorName: actorLabel,
        });

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'BOOKING',
          entityId: created.id,
          actorName: actorLabel,
          details: `إنشاء حجز ${created.bookingNumber} للعميل ${created.customerName} بمبلغ ${formatMoney(created.totalSellingMinor, baseCurrency)}`,
        });

        return {
          ok: true,
          bookingId: created.id,
          bookingNumber: created.bookingNumber,
          status: created.status,
          customerName: created.customerName,
          totalSelling: formatMoney(created.totalSellingMinor, baseCurrency),
        };
      }

      case 'update_booking_status': {
        const b = resolveBookingByArg(db, rawArgs, actor);
        const action = String(rawArgs.action || '').trim().toUpperCase();
        let updated: Booking;

        if (action === 'CONFIRM') {
          updated = confirmBooking(db, b.id, false, actorLabel);
        } else if (action === 'COMPLETE') {
          updated = completeBooking(db, b.id, actorLabel);
        } else if (action === 'CANCEL') {
          if (actor.role === 'AGENT' && settings.requireApprovalForPostedCancel !== false && b.status !== 'DRAFT') {
            throw new Error('إلغاء الحجوزات المرحلة يتطلب صلاحية مدير أو محاسب أو طلب موافقة من النظام.');
          }
          const penaltyMinor = rawArgs.penaltyAmount ? toMinorUnits(Number(rawArgs.penaltyAmount)) : 0;
          const refundMinor = rawArgs.refundAmount ? toMinorUnits(Number(rawArgs.refundAmount)) : 0;
          updated = cancelBooking(db, b.id, actorLabel, {
            penaltyMinor,
            refundMinor,
            refundAccountCode: typeof rawArgs.refundAccountCode === 'string' ? rawArgs.refundAccountCode : '1102',
            refundDate: getTodayIso(),
          });
        } else {
          throw new Error('الإجراء غير صالح؛ استخدم CONFIRM أو COMPLETE أو CANCEL');
        }

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'BOOKING',
          entityId: updated.id,
          actorName: actorLabel,
          details: `تحديث حالة الحجز ${updated.bookingNumber} (${action}) -> ${updated.status}`,
        });

        return {
          ok: true,
          bookingNumber: updated.bookingNumber,
          status: updated.status,
        };
      }

      case 'record_booking_payment': {
        const b = resolveBookingByArg(db, rawArgs, actor);
        const directionRaw = String(rawArgs.direction || 'CUSTOMER_RECEIPT').trim().toUpperCase();
        const direction = directionRaw === 'SUPPLIER_PAYMENT' ? 'SUPPLIER_PAYMENT' : 'CUSTOMER_RECEIPT';
        if (direction === 'SUPPLIER_PAYMENT' && !['ADMIN', 'ACCOUNTANT'].includes(actor.role)) {
          throw new Error('تسجيل دفعات الموردين مسموح للمدير والمحاسب فقط');
        }
        const amount = Number(rawArgs.amount || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
        }
        const amountMinor = toMinorUnits(amount);
        const paymentAccountCode =
          typeof rawArgs.paymentAccountCode === 'string' && rawArgs.paymentAccountCode.trim()
            ? rawArgs.paymentAccountCode.trim()
            : '1102';
        const voucherDate =
          typeof rawArgs.voucherDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.voucherDate.trim())
            ? rawArgs.voucherDate.trim()
            : getTodayIso();

        const updated = recordBookingPayment(db, b.id, {
          direction,
          paymentAccountCode,
          amountMinor,
          voucherDate,
          notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : undefined,
          queueWhatsApp: false,
          actorName: actorLabel,
        });

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'BOOKING',
          entityId: updated.id,
          actorName: actorLabel,
          details: `تسجيل ${direction === 'CUSTOMER_RECEIPT' ? 'تحصيل عميل' : 'دفعة مورد'} بمبلغ ${formatMoney(amountMinor, baseCurrency)} على الحجز ${updated.bookingNumber}`,
        });

        return {
          ok: true,
          bookingNumber: updated.bookingNumber,
          direction,
          recordedAmount: formatMoney(amountMinor, baseCurrency),
          totalSelling: formatMoney(updated.totalSellingMinor, baseCurrency),
          totalPaid: formatMoney(updated.paidAmountMinor, baseCurrency),
          remainingToCollect: formatMoney(Math.max(0, updated.totalSellingMinor - updated.paidAmountMinor), baseCurrency),
        };
      }

      case 'search_parties': {
        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
        const typeFilter = typeof rawArgs.partyType === 'string' ? rawArgs.partyType.trim().toUpperCase() : '';
        let parties = listParties(db);
        if (typeFilter && ['CUSTOMER', 'SUPPLIER', 'BOTH'].includes(typeFilter)) {
          parties = parties.filter((p) => p.partyType === typeFilter || p.partyType === 'BOTH');
        }
        if (query) {
          parties = parties.filter(
            (p) =>
              p.name.toLowerCase().includes(query) ||
              (p.phoneE164 && p.phoneE164.toLowerCase().includes(query))
          );
        }
        return {
          ok: true,
          totalMatched: parties.length,
          parties: parties.slice(0, 20).map((p) => ({
            id: p.id,
            name: p.name,
            partyType: p.partyType,
            phoneE164: p.phoneE164,
            balance: formatMoney(p.balanceMinor ?? 0, baseCurrency),
          })),
        };
      }

      case 'create_party': {
        const rawType = String(rawArgs.partyType || 'CUSTOMER').trim().toUpperCase();
        const partyType: PartyType = ['CUSTOMER', 'SUPPLIER', 'BOTH'].includes(rawType)
          ? (rawType as PartyType)
          : 'CUSTOMER';
        const created = createParty(db, {
          partyType,
          name: String(rawArgs.name || ''),
          phoneE164: typeof rawArgs.phoneE164 === 'string' ? rawArgs.phoneE164 : null,
          whatsappOptIn: Boolean(rawArgs.phoneE164),
          notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : null,
        });

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'PARTY',
          entityId: created.id,
          actorName: actorLabel,
          details: `إضافة طرف جديد (${created.partyType}): ${created.name}`,
        });

        return {
          ok: true,
          party: {
            id: created.id,
            name: created.name,
            partyType: created.partyType,
            phoneE164: created.phoneE164,
          },
        };
      }

      case 'get_party_statement': {
        const party = resolvePartyByArg(db, rawArgs);
        const stmt = computeIndividualPartyStatement(db, party, baseCurrency);
        return {
          ok: true,
          party: {
            id: party.id,
            name: party.name,
            partyType: party.partyType,
            phoneE164: party.phoneE164,
          },
          currencyCode: baseCurrency,
          currentBalanceFormatted: stmt.currentBalanceFormatted,
          balanceDirectionLabel: stmt.balanceDirectionLabel,
          totalDebit: formatMoney(stmt.totalDebitMinor, baseCurrency),
          totalCredit: formatMoney(stmt.totalCreditMinor, baseCurrency),
          recentMovementsCount: stmt.rows.length,
          movements: stmt.rows,
        };
      }

      case 'list_invoices': {
        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
        const invType = typeof rawArgs.invoiceType === 'string' ? rawArgs.invoiceType.trim().toUpperCase() : '';
        let invoices = listInvoices(db);
        if (invType) {
          invoices = invoices.filter((i) => i.invoiceType === invType);
        }
        if (query) {
          invoices = invoices.filter(
            (i) =>
              i.invoiceNumber.toLowerCase().includes(query) ||
              (i.partyName || '').toLowerCase().includes(query)
          );
        }
        return {
          ok: true,
          totalMatched: invoices.length,
          invoices: invoices.slice(0, 15).map((inv) => ({
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            invoiceType: inv.invoiceType,
            status: inv.status,
            partyName: inv.partyName,
            invoiceDate: inv.invoiceDate,
            total: formatMoney(inv.totalMinor, baseCurrency),
            bookingId: inv.bookingId,
          })),
        };
      }

      case 'issue_invoice_from_booking': {
        const b = resolveBookingByArg(db, rawArgs, actor);
        const inv = issueInvoiceFromBooking(db, b.id, actorLabel);
        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'INVOICE',
          entityId: inv.id,
          actorName: actorLabel,
          details: `إصدار فاتورة ${inv.invoiceNumber} من الحجز ${b.bookingNumber}`,
        });
        return {
          ok: true,
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          bookingNumber: b.bookingNumber,
          customerName: inv.partyName,
          total: formatMoney(inv.totalMinor, baseCurrency),
        };
      }

      case 'record_voucher': {
        const voucherTypeRaw = String(rawArgs.voucherType || '').trim().toUpperCase();
        if (voucherTypeRaw !== 'RECEIPT' && voucherTypeRaw !== 'PAYMENT') {
          throw new Error('نوع السند يجب أن يكون RECEIPT (قبض) أو PAYMENT (صرف)');
        }
        const party = resolvePartyByArg(
          db,
          rawArgs,
          voucherTypeRaw === 'RECEIPT' ? 'CUSTOMER' : 'SUPPLIER'
        );
        const amount = Number(rawArgs.amount || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error('قيمة السند يجب أن تكون أكبر من صفر');
        }
        const amountMinor = toMinorUnits(amount);
        const paymentAccountCode =
          typeof rawArgs.paymentAccountCode === 'string' && rawArgs.paymentAccountCode.trim()
            ? rawArgs.paymentAccountCode.trim()
            : '1102';
        const voucherDate =
          typeof rawArgs.voucherDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.voucherDate.trim())
            ? rawArgs.voucherDate.trim()
            : getTodayIso();

        let bookingId: number | null = null;
        if (typeof rawArgs.bookingNumber === 'string' && rawArgs.bookingNumber.trim()) {
          const bk = resolveBookingByArg(db, { bookingNumber: rawArgs.bookingNumber }, actor);
          bookingId = bk.id;
        }

        const voucher = createVoucher(db, {
          voucherType: voucherTypeRaw as VoucherType,
          paymentAccountCode,
          partyId: party.id,
          bookingId,
          voucherDate,
          amountMinor,
          notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : undefined,
          queueWhatsApp: false,
          actorName: actorLabel,
        });

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'VOUCHER',
          entityId: voucher.id,
          actorName: actorLabel,
          details: `قيد ${voucherTypeRaw === 'RECEIPT' ? 'سند قبض' : 'سند صرف'} ${voucher.voucherNumber} للطرف ${party.name} بمبلغ ${formatMoney(amountMinor, baseCurrency)}`,
        });

        return {
          ok: true,
          voucherId: voucher.id,
          voucherNumber: voucher.voucherNumber,
          voucherType: voucher.voucherType,
          partyName: party.name,
          amount: formatMoney(voucher.amountMinor, baseCurrency),
        };
      }

      case 'record_operating_expense': {
        const amount = Number(rawArgs.amount || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error('قيمة المصروف يجب أن تكون أكبر من صفر');
        }
        const amountMinor = toMinorUnits(amount);
        const description = String(rawArgs.description || '').trim();
        if (!description) throw new Error('وصف المصروف مطلوب');
        const category = String(rawArgs.category || 'مصروف تشغيلي').trim();
        const paymentAccountCode =
          typeof rawArgs.paymentAccountCode === 'string' && rawArgs.paymentAccountCode.trim()
            ? rawArgs.paymentAccountCode.trim()
            : '1102';
        const expenseAccountCode =
          typeof rawArgs.expenseAccountCode === 'string' && rawArgs.expenseAccountCode.trim()
            ? rawArgs.expenseAccountCode.trim()
            : '5204';
        const expenseDate =
          typeof rawArgs.expenseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.expenseDate.trim())
            ? rawArgs.expenseDate.trim()
            : getTodayIso();

        const exp = createOperatingExpense(db, {
          expenseDate,
          category,
          expenseAccountCode,
          paymentAccountCode,
          vendorName: typeof rawArgs.vendorName === 'string' ? rawArgs.vendorName : null,
          amountMinor,
          description,
          actorName: actorLabel,
        });

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'OPERATING_EXPENSE',
          entityId: exp.id,
          actorName: actorLabel,
          details: `تسجيل مصروف تشغيلي ${exp.expenseNumber}: ${description} (${formatMoney(exp.amountMinor, baseCurrency)})`,
        });

        return {
          ok: true,
          expenseId: exp.id,
          expenseNumber: exp.expenseNumber,
          category: exp.category,
          amount: formatMoney(exp.amountMinor, baseCurrency),
        };
      }

      case 'list_quotations': {
        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
        const statusFilter = typeof rawArgs.status === 'string' ? rawArgs.status.trim().toUpperCase() : '';
        let quotes = filterQuotationsForUser(listQuotations(db), actor.role, actor.userId, settings);
        if (statusFilter) quotes = quotes.filter((q) => q.status === statusFilter);
        if (query) {
          quotes = quotes.filter((q) =>
            [q.quoteNumber, q.customerName, q.title, q.destination].join(' ').toLowerCase().includes(query)
          );
        }
        return {
          ok: true,
          totalMatched: quotes.length,
          quotations: quotes.slice(0, 15).map((q) => ({
            id: q.id,
            quoteNumber: q.quoteNumber,
            status: q.status,
            customerName: q.customerName,
            title: q.title,
            destination: q.destination,
            travelDate: q.travelDate,
            grandTotal: formatMoney(q.grandTotalMinor, baseCurrency),
            convertedBookingId: q.convertedBookingId,
          })),
        };
      }

      case 'create_quotation': {
        const sellingAmount = Number(rawArgs.sellingAmount || 0);
        if (!Number.isFinite(sellingAmount) || sellingAmount <= 0) {
          throw new Error('سعر البيع لعرض السعر يجب أن يكون أكبر من صفر');
        }
        const costAmount = Number(rawArgs.costAmount || 0);
        const rawSvc = String(rawArgs.serviceType || 'PACKAGE').trim().toUpperCase();
        const serviceType: BookingServiceType = ['FLIGHT', 'HOTEL', 'PACKAGE', 'VISA', 'TRANSFER'].includes(rawSvc)
          ? (rawSvc as BookingServiceType)
          : 'PACKAGE';
        const travelDate = String(rawArgs.travelDate || getTodayIso()).slice(0, 10);

        const q = createQuotation(db, {
          customerName: String(rawArgs.customerName || ''),
          customerPhoneE164: typeof rawArgs.customerPhoneE164 === 'string' ? rawArgs.customerPhoneE164 : null,
          agentUserId: actor.role === 'AGENT' ? actor.userId : null,
          title: String(rawArgs.title || ''),
          notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : null,
          serviceItems: [
            {
              serviceType,
              title: String(rawArgs.title || ''),
              destination: String(rawArgs.destination || ''),
              startDate: travelDate,
              endDate: typeof rawArgs.returnDate === 'string' ? rawArgs.returnDate.slice(0, 10) : null,
              costMinor: Number.isFinite(costAmount) && costAmount >= 0 ? toMinorUnits(costAmount) : 0,
              sellingMinor: toMinorUnits(sellingAmount),
            },
          ],
          actorName: actorLabel,
        });

        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'QUOTATION',
          entityId: q.id,
          actorName: actorLabel,
          details: `إنشاء عرض سعر ${q.quoteNumber} للعميل ${q.customerName}`,
        });

        return {
          ok: true,
          quotationId: q.id,
          quoteNumber: q.quoteNumber,
          customerName: q.customerName,
          grandTotal: formatMoney(q.grandTotalMinor, baseCurrency),
        };
      }

      case 'convert_quotation_to_booking': {
        const quotes = filterQuotationsForUser(listQuotations(db), actor.role, actor.userId, settings);
        const rawId = Number(rawArgs.quotationId || 0);
        const rawNumber = typeof rawArgs.quoteNumber === 'string' ? rawArgs.quoteNumber.trim().toUpperCase() : '';
        const target = rawId > 0
          ? quotes.find((q) => q.id === rawId)
          : quotes.find((q) => q.quoteNumber.toUpperCase() === rawNumber);
        if (!target) {
          throw new Error('عرض السعر غير موجود أو لا تملك صلاحية تحويله');
        }
        const res = convertQuotationToBooking(db, target.id, {
          queueWhatsApp: false,
          actorName: actorLabel,
        });
        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'QUOTATION',
          entityId: res.quotation.id,
          actorName: actorLabel,
          details: `تحويل عرض السعر ${res.quotation.quoteNumber} إلى الحجز ${res.booking.bookingNumber}`,
        });
        return {
          ok: true,
          quoteNumber: res.quotation.quoteNumber,
          bookingNumber: res.booking.bookingNumber,
          totalSelling: formatMoney(res.booking.totalSellingMinor, baseCurrency),
        };
      }

      case 'get_financial_reports_summary': {
        const fromDate = typeof rawArgs.fromDate === 'string' ? rawArgs.fromDate : undefined;
        const toDate = typeof rawArgs.toDate === 'string' ? rawArgs.toDate : undefined;
        const closingDate = typeof rawArgs.closingDate === 'string' ? rawArgs.closingDate : getTodayIso();
        const dash = getDashboardAndReports(db, undefined, closingDate, fromDate, toDate);
        return {
          ok: true,
          currencyCode: baseCurrency,
          incomeStatement: {
            totalRevenue: formatMoney(dash.incomeStatement.totalRevenueMinor, baseCurrency),
            totalExpenses: formatMoney(dash.incomeStatement.totalExpenseMinor, baseCurrency),
            netProfit: formatMoney(dash.incomeStatement.netProfitMinor, baseCurrency),
          },
          balanceSheet: {
            totalAssets: formatMoney(dash.balanceSheet.totalAssetsMinor, baseCurrency),
            totalLiabilities: formatMoney(dash.balanceSheet.totalLiabilitiesMinor, baseCurrency),
            totalEquity: formatMoney(dash.balanceSheet.totalEquityMinor, baseCurrency),
          },
          vatReturn: {
            outputVat: formatMoney(dash.vatReturn.ledgerOutputVatMinor, baseCurrency),
            inputVat: formatMoney(dash.vatReturn.ledgerInputVatMinor, baseCurrency),
            netVatPayable: formatMoney(dash.vatReturn.netVatPayableMinor, baseCurrency),
          },
          dailyCashClosing: {
            date: dash.dailyCashClosing.dateIso,
            totalInflows: formatMoney(dash.dailyCashClosing.totalInflowsMinor, baseCurrency),
            totalOutflows: formatMoney(dash.dailyCashClosing.totalOutflowsMinor, baseCurrency),
            closingBalance: formatMoney(dash.dailyCashClosing.totalClosingMinor, baseCurrency),
          },
          supplierPayables: {
            totalPayable: formatMoney(dash.supplierPayables.totalPayableMinor, baseCurrency),
            overdue: formatMoney(dash.supplierPayables.overdueMinor, baseCurrency),
            dueSoon: formatMoney(dash.supplierPayables.dueSoonMinor, baseCurrency),
          },
        };
      }

      case 'create_treasury_transfer': {
        const amount = Number(rawArgs.amount || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر');
        }
        const feeAmount = Number(rawArgs.feeAmount || 0);
        const transfer = createTreasuryTransfer(db, {
          transferDate:
            typeof rawArgs.transferDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.transferDate.trim())
              ? rawArgs.transferDate.trim()
              : getTodayIso(),
          fromAccountCode: String(rawArgs.fromAccountCode || '').trim(),
          toAccountCode: String(rawArgs.toAccountCode || '').trim(),
          amountMinor: toMinorUnits(amount),
          feeMinor: Number.isFinite(feeAmount) && feeAmount > 0 ? toMinorUnits(feeAmount) : 0,
          notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : null,
          actorName: actorLabel,
        });
        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_ACTION',
          entityType: 'TREASURY_TRANSFER',
          entityId: transfer.id,
          actorName: actorLabel,
          details: `تحويل نقدي ${transfer.transferNumber} من ${transfer.fromAccountCode} إلى ${transfer.toAccountCode} بمبلغ ${formatMoney(transfer.amountMinor, baseCurrency)}`,
        });
        return {
          ok: true,
          transferNumber: transfer.transferNumber,
          amount: formatMoney(transfer.amountMinor, baseCurrency),
          fromAccountCode: transfer.fromAccountCode,
          toAccountCode: transfer.toAccountCode,
        };
      }

      default:
        return { ok: false, error: `الأداة "${rawToolName}" غير معروفة.` };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر تنفيذ العملية المطلوبة',
    };
  }
}

export async function runCompanyWhatsAppAgent(
  db: DatabaseSync,
  params: {
    actor: AuthUser;
    senderPhone: string;
    message: string;
    history?: WhatsAppAgentChatMessage[];
    channel: WhatsAppAgentChannel;
    waMessageId?: string | null;
  }
): Promise<WhatsAppAgentChatResponse> {
  const cleanMessage = (params.message || '').trim();
  if (!cleanMessage) {
    throw new Error('نص الرسالة فارغ');
  }

  if (params.waMessageId && hasProcessedWaMessageId(db, params.waMessageId)) {
    return {
      reply: 'تمت معالجة هذه الرسالة مسبقاً.',
      toolsExecuted: [],
      mutatedData: false,
      logId: null,
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const errMsg = 'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مهيأ في الخادم بعد.';
    recordWhatsAppAgentLog(db, {
      waMessageId: params.waMessageId,
      senderPhone: params.senderPhone,
      matchedUserId: params.actor.userId,
      matchedUserName: params.actor.fullName,
      matchedRole: params.actor.role,
      channel: params.channel,
      userMessage: cleanMessage,
      toolsExecuted: [],
      agentReply: errMsg,
      status: 'ERROR',
    });
    throw new Error(errMsg);
  }

  const settings = getAppSettings(db);
  const allowedDeclarations = ALL_AGENT_FUNCTION_DECLARATIONS.filter((decl) =>
    isToolAllowedForRole(decl.name, params.actor.role)
  );

  const systemInstruction = `أنت "وكيل العمليات الذكي الداخلي" لشركة "${settings.companyName}" للسياحة والسفر والمحاسبة (ERP).
هذا الوكيل مخصص حصراً لموظفي وإدارة الشركة وليس للعملاء أو الزبائن.
بيانات الموظف المتحدث الآن:
- الاسم: ${params.actor.fullName}
- الدور الوظيفي: ${params.actor.role}
- العملة الأساسية للنظام: ${settings.currencyCode}
- تاريخ اليوم: ${getTodayIso()}

قواعد العمل الصارمة:
1. اعتمد فقط على الأدوات البرمجية (Function Calls) لاستعلام البيانات أو تسجيل العمليات داخل النظام؛ لا تخمّن أي أرقام حجوزات أو فواتير أو أرصدة أو سندات أبداً.
2. إذا أراد الموظف تسجيل دفعة أو سند أو مصروف أو حجز وكانت المعطيات الأساسية ناقصة (مثل رقم الحجز أو اسم العميل أو المبلغ)، استخدم أداة البحث أولاً (search_bookings / search_parties) أو اسأل الموظف بوضوح عن المعلومة الناقصة قبل التسجيل.
3. أجب باللغة العربية بأسلوب عملي ومختصر وواضح ومناسب لقراءة رسائل واتساب (نقاط منظمة عند عرض كشوف الحساب أو القوائم).
4. لا تسمح بتجاوز الصلاحيات الوظيفية أبداً؛ وإذا رفضت أداة التنفيذ بسبب الصلاحية فأخبر الموظف بالسبب بوضوح.
5. عند إتمام أي قيد مالي أو حجز أو سند، اعرض رقم المرجع الناتج (مثل BK-0001 أو RV-0001) والمبلغ المؤكد والرصيد المتبقي إذا توفر.`;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const contents: Array<Record<string, unknown>> = [];
  if (Array.isArray(params.history)) {
    for (const h of params.history.slice(-10)) {
      if (!h.text?.trim()) continue;
      contents.push({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.text.trim() }],
      });
    }
  }
  contents.push({
    role: 'user',
    parts: [{ text: cleanMessage }],
  });

  const toolsExecuted: string[] = [];
  let mutatedData = false;
  let finalReply = '';

  try {
    const MAX_TOOL_TURNS = 6;
    for (let turn = 0; turn < MAX_TOOL_TURNS; turn += 1) {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: contents as never,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          tools: [{ functionDeclarations: allowedDeclarations }],
        },
      });

      const functionCalls = response.functionCalls;
      if (!functionCalls || functionCalls.length === 0) {
        finalReply = (response.text || '').trim();
        break;
      }

      const modelContent = response.candidates?.[0]?.content;
      if (modelContent) {
        contents.push(modelContent as unknown as Record<string, unknown>);
      } else {
        contents.push({
          role: 'model',
          parts: functionCalls.map((fc) => ({ functionCall: fc })),
        });
      }

      const functionResponseParts = [];
      for (const call of functionCalls) {
        const toolName = call.name || '';
        const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>;
        const result = await executeAgentTool(db, params.actor, toolName, toolArgs);
        toolsExecuted.push(toolName);
        if (result.ok === true && WHATSAPP_AGENT_MUTATING_TOOLS.has(toolName as WhatsAppAgentToolName)) {
          mutatedData = true;
        }
        functionResponseParts.push({
          functionResponse: {
            id: call.id,
            name: toolName,
            response: result,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });
    }

    if (!finalReply) {
      finalReply =
        toolsExecuted.length > 0
          ? `تم تنفيذ الطلب بنجاح (${toolsExecuted.join('، ')}).`
          : 'تعذر توليد رد واضح، يرجى إعادة صياغة الطلب.';
    }

    const logId = recordWhatsAppAgentLog(db, {
      waMessageId: params.waMessageId,
      senderPhone: params.senderPhone,
      matchedUserId: params.actor.userId,
      matchedUserName: params.actor.fullName,
      matchedRole: params.actor.role,
      channel: params.channel,
      userMessage: cleanMessage,
      toolsExecuted,
      agentReply: finalReply,
      status: 'SUCCESS',
    });

    return {
      reply: finalReply,
      toolsExecuted,
      mutatedData,
      logId,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'فشل تنفيذ طلب وكيل الذكاء الاصطناعي';
    recordWhatsAppAgentLog(db, {
      waMessageId: params.waMessageId,
      senderPhone: params.senderPhone,
      matchedUserId: params.actor.userId,
      matchedUserName: params.actor.fullName,
      matchedRole: params.actor.role,
      channel: params.channel,
      userMessage: cleanMessage,
      toolsExecuted,
      agentReply: errMsg,
      status: 'ERROR',
    });
    throw new Error(errMsg);
  }
}
