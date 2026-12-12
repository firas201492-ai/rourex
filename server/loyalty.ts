import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { formatMoney, normalizePhoneE164 } from '../src/core/accounting.ts';
import {
  DEFAULT_LOYALTY_SETTINGS,
  computeBookingBonusPoints,
  computeLoyaltyTier,
  computePaymentLoyaltyPoints,
  doesCustomerPhoneMatch,
  getTierMultiplierPercent,
  maskPhoneHint,
  normalizeArabicDigits,
  normalizeLoyaltySettings,
} from '../src/core/loyalty.ts';
import type {
  BookingAttachment,
  BookingServiceDetails,
  BookingServiceItemInput,
  BookingServiceType,
  BookingStatus,
  CustomerLoyaltySummary,
  CustomerPortalAccountPayload,
  CustomerPortalBookingItem,
  CustomerPortalMetaPayload,
  CustomerPortalStatementRow,
  InvoiceType,
  LoyaltyRedemptionRequest,
  LoyaltyRedemptionRequestStatus,
  LoyaltySettings,
  LoyaltyTransaction,
  LoyaltyTransactionType,
  PartyType,
  PaymentMethod,
  Quotation,
  QuotationSource,
  QuotationStatus,
  SellingCurrency,
  VisaStage,
  VoucherType,
} from '../src/core/types';
import { hashPassword, verifyPasswordHash } from './auth.ts';
import {
  getAccountByCode,
  getAppSettings,
  getBookingAttachmentContent,
  getSetting,
  insertJournalEntryInternal,
  listParties,
  nextSequenceNumber,
  recordAuditLog,
  runInTransaction,
  setSetting,
} from './db.ts';
import type { WhatsAppProvider } from './whatsapp.ts';

export function getLoyaltySettings(db: DatabaseSync): LoyaltySettings {
  const raw = getSetting(db, 'loyalty_settings_json', '');
  if (!raw) return { ...DEFAULT_LOYALTY_SETTINGS };
  try {
    return normalizeLoyaltySettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LOYALTY_SETTINGS };
  }
}

export function updateLoyaltySettings(
  db: DatabaseSync,
  patch: Partial<LoyaltySettings>,
  actorName?: string | null
): LoyaltySettings {
  const current = getLoyaltySettings(db);
  const next = normalizeLoyaltySettings({ ...current, ...patch });
  setSetting(db, 'loyalty_settings_json', JSON.stringify(next));
  recordAuditLog(db, {
    action: 'UPDATE_LOYALTY_SETTINGS',
    entityType: 'SYSTEM',
    entityId: null,
    actorName,
    details: `تحديث إعدادات برنامج الولاء (${next.programName})`,
  });
  return next;
}

function getCustomerTierContext(
  db: DatabaseSync,
  customerId: number,
  settings: LoyaltySettings
) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN points_delta > 0 THEN points_delta ELSE 0 END), 0) AS lifetime_earned
       FROM customer_loyalty_transactions
       WHERE customer_id = ?`
    )
    .get(customerId) as { lifetime_earned: number } | undefined;
  const lifetime = Math.max(0, Number(row?.lifetime_earned || 0));
  const tierInfo = computeLoyaltyTier(lifetime, settings);
  const multiplierPercent = getTierMultiplierPercent(tierInfo.tier, settings);
  return { tierInfo, multiplierPercent };
}

export function awardLoyaltyForBookingConfirmationInternal(
  db: DatabaseSync,
  bookingId: number,
  customerId: number,
  bookingNumber: string,
  actorName?: string | null
): void {
  const settings = getLoyaltySettings(db);
  if (!settings.enabled || settings.bonusPointsPerBooking <= 0) return;

  const party = db.prepare('SELECT party_type FROM parties WHERE id = ?').get(customerId) as
    | { party_type: string }
    | undefined;
  if (!party || (party.party_type !== 'CUSTOMER' && party.party_type !== 'BOTH')) return;

  const existing = db
    .prepare(
      "SELECT id FROM customer_loyalty_transactions WHERE customer_id = ? AND reference_type = 'BOOKING' AND reference_id = ? AND tx_type = 'EARN'"
    )
    .get(customerId, bookingId);
  if (existing) return;

  const { tierInfo, multiplierPercent } = getCustomerTierContext(db, customerId, settings);
  const points = computeBookingBonusPoints(settings.bonusPointsPerBooking, multiplierPercent);
  if (points <= 0) return;
  const multLabel =
    multiplierPercent > 100
      ? ` (مضاعف الفئة ${tierInfo.labelAr} ${(multiplierPercent / 100).toFixed(2).replace(/\.00$/, '')}x)`
      : '';

  db.prepare(
    `INSERT INTO customer_loyalty_transactions (
      customer_id, tx_type, points_delta, amount_minor, apply_to_balance,
      reference_type, reference_id, description, created_by
    ) VALUES (?, 'EARN', ?, 0, 0, 'BOOKING', ?, ?, ?)`
  ).run(
    customerId,
    points,
    bookingId,
    `مكافأة تأكيد الحجز ${bookingNumber}${multLabel}`,
    actorName || 'النظام'
  );
}

export function awardLoyaltyForPaymentInternal(
  db: DatabaseSync,
  params: {
    customerId: number;
    amountMinor: number;
    referenceType: 'VOUCHER' | 'INVOICE';
    referenceId: number;
    description: string;
    actorName?: string | null;
  }
): void {
  const settings = getLoyaltySettings(db);
  if (!settings.enabled || settings.pointsPer100Currency <= 0) return;

  const party = db.prepare('SELECT party_type FROM parties WHERE id = ?').get(params.customerId) as
    | { party_type: string }
    | undefined;
  if (!party || (party.party_type !== 'CUSTOMER' && party.party_type !== 'BOTH')) return;

  const { tierInfo, multiplierPercent } = getCustomerTierContext(db, params.customerId, settings);
  const points = computePaymentLoyaltyPoints(params.amountMinor, settings.pointsPer100Currency, multiplierPercent);
  if (points <= 0) return;

  const multLabel =
    multiplierPercent > 100
      ? ` (مضاعف ${tierInfo.labelAr} ${(multiplierPercent / 100).toFixed(2).replace(/\.00$/, '')}x)`
      : '';

  db.prepare(
    `INSERT INTO customer_loyalty_transactions (
      customer_id, tx_type, points_delta, amount_minor, apply_to_balance,
      reference_type, reference_id, description, created_by
    ) VALUES (?, 'EARN', ?, ?, 0, ?, ?, ?, ?)`
  ).run(
    params.customerId,
    points,
    params.amountMinor,
    params.referenceType,
    params.referenceId,
    `${params.description}${multLabel}`,
    params.actorName || 'النظام'
  );
}

function mapLoyaltyTx(r: Record<string, unknown>): LoyaltyTransaction {
  return {
    id: Number(r.id),
    customerId: Number(r.customer_id),
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    txType: String(r.tx_type) as LoyaltyTransactionType,
    pointsDelta: Number(r.points_delta),
    amountMinor: Number(r.amount_minor || 0),
    applyToBalance: Boolean(r.apply_to_balance),
    referenceType: r.reference_type ? String(r.reference_type) : null,
    referenceId: r.reference_id !== null && r.reference_id !== undefined ? Number(r.reference_id) : null,
    description: String(r.description),
    journalEntryId:
      r.journal_entry_id !== null && r.journal_entry_id !== undefined ? Number(r.journal_entry_id) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  };
}

export function listLoyaltyTransactions(
  db: DatabaseSync,
  customerId?: number | null,
  limit = 100
): LoyaltyTransaction[] {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 300);
  const rows = customerId
    ? db
        .prepare(
          `SELECT t.*, p.name AS customer_name
           FROM customer_loyalty_transactions t
           JOIN parties p ON p.id = t.customer_id
           WHERE t.customer_id = ?
           ORDER BY t.id DESC
           LIMIT ?`
        )
        .all(customerId, safeLimit)
    : db
        .prepare(
          `SELECT t.*, p.name AS customer_name
           FROM customer_loyalty_transactions t
           JOIN parties p ON p.id = t.customer_id
           ORDER BY t.id DESC
           LIMIT ?`
        )
        .all(safeLimit);

  return rows.map((r) => mapLoyaltyTx(r as Record<string, unknown>));
}

export function listCustomerLoyaltySummaries(db: DatabaseSync): CustomerLoyaltySummary[] {
  const settings = getLoyaltySettings(db);
  const allParties = listParties(db).filter((p) => p.partyType === 'CUSTOMER' || p.partyType === 'BOTH');

  const metaRows = db
    .prepare(
      `SELECT id, customer_portal_token, customer_portal_enabled, customer_portal_updated_at
       FROM parties
       WHERE party_type IN ('CUSTOMER','BOTH')`
    )
    .all() as Array<{
    id: number;
    customer_portal_token: string | null;
    customer_portal_enabled: number;
    customer_portal_updated_at: string | null;
  }>;
  const metaMap = new Map<
    number,
    { portalToken: string | null; portalEnabled: boolean; portalUpdatedAt: string | null }
  >();
  for (const m of metaRows) {
    metaMap.set(Number(m.id), {
      portalToken: m.customer_portal_token ? String(m.customer_portal_token) : null,
      portalEnabled: m.customer_portal_enabled !== 0,
      portalUpdatedAt: m.customer_portal_updated_at ? String(m.customer_portal_updated_at) : null,
    });
  }

  const ptsRows = db
    .prepare(
      `SELECT customer_id,
              COALESCE(SUM(points_delta), 0) AS points_balance,
              COALESCE(SUM(CASE WHEN points_delta > 0 THEN points_delta ELSE 0 END), 0) AS lifetime_earned,
              COALESCE(SUM(CASE WHEN tx_type = 'REDEEM' THEN -points_delta ELSE 0 END), 0) AS redeemed_points
       FROM customer_loyalty_transactions
       GROUP BY customer_id`
    )
    .all() as Array<{
    customer_id: number;
    points_balance: number;
    lifetime_earned: number;
    redeemed_points: number;
  }>;
  const ptsMap = new Map<number, { balance: number; lifetime: number; redeemed: number }>();
  for (const r of ptsRows) {
    ptsMap.set(Number(r.customer_id), {
      balance: Math.max(0, Number(r.points_balance || 0)),
      lifetime: Math.max(0, Number(r.lifetime_earned || 0)),
      redeemed: Math.max(0, Number(r.redeemed_points || 0)),
    });
  }

  const bkAggRows = db
    .prepare(
      `SELECT customer_id,
              COUNT(*) AS bookings_count,
              COALESCE(SUM(CASE WHEN status IN ('CONFIRMED','COMPLETED') THEN total_selling_minor ELSE 0 END), 0) AS total_spent_minor
       FROM bookings
       GROUP BY customer_id`
    )
    .all() as Array<{ customer_id: number; bookings_count: number; total_spent_minor: number }>;
  const bkMap = new Map<number, { count: number; totalSpentMinor: number }>();
  for (const r of bkAggRows) {
    bkMap.set(Number(r.customer_id), {
      count: Number(r.bookings_count || 0),
      totalSpentMinor: Number(r.total_spent_minor || 0),
    });
  }

  return allParties.map((p) => {
    const pts = ptsMap.get(p.id) || { balance: 0, lifetime: 0, redeemed: 0 };
    const meta = metaMap.get(p.id) || { portalToken: null, portalEnabled: true, portalUpdatedAt: null };
    const bk = bkMap.get(p.id) || { count: 0, totalSpentMinor: 0 };
    return {
      customerId: p.id,
      name: p.name,
      partyType: p.partyType,
      phoneE164: p.phoneE164,
      whatsappOptIn: p.whatsappOptIn,
      pointsBalance: pts.balance,
      lifetimeEarnedPoints: pts.lifetime,
      redeemedPoints: pts.redeemed,
      estimatedRedeemValueMinor: pts.balance * settings.redeemValuePerPointMinor,
      tier: computeLoyaltyTier(pts.lifetime, settings),
      balanceMinor: p.balanceMinor ?? 0,
      bookingsCount: bk.count,
      totalSpentMinor: bk.totalSpentMinor,
      portalToken: meta.portalToken,
      portalEnabled: meta.portalEnabled,
      portalUpdatedAt: meta.portalUpdatedAt,
    };
  });
}

export function adjustCustomerLoyaltyPoints(
  db: DatabaseSync,
  input: {
    customerId: number;
    pointsDelta: number;
    txType?: 'BONUS' | 'ADJUST';
    description: string;
    actorName?: string | null;
  }
): LoyaltyTransaction {
  const customer = db
    .prepare("SELECT id, name, party_type FROM parties WHERE id = ? AND party_type IN ('CUSTOMER','BOTH')")
    .get(input.customerId) as { id: number; name: string } | undefined;
  if (!customer) throw new Error('العميل غير موجود');

  const delta = Math.round(Number(input.pointsDelta));
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error('عدد النقاط يجب أن يكون رقماً صحيحاً غير صفري');
  }
  const desc = (input.description || '').trim();
  if (!desc) throw new Error('يرجى إدخال وصف لحركة النقاط');

  const txType: LoyaltyTransactionType = input.txType === 'ADJUST' || delta < 0 ? 'ADJUST' : 'BONUS';

  if (delta < 0) {
    const balRow = db
      .prepare('SELECT COALESCE(SUM(points_delta), 0) AS bal FROM customer_loyalty_transactions WHERE customer_id = ?')
      .get(input.customerId) as { bal: number };
    if (Number(balRow.bal || 0) + delta < 0) {
      throw new Error('رصيد نقاط العميل الحالي لا يكفي لإجراء هذا الخصم');
    }
  }

  const res = db
    .prepare(
      `INSERT INTO customer_loyalty_transactions (
        customer_id, tx_type, points_delta, amount_minor, apply_to_balance,
        reference_type, reference_id, description, created_by
      ) VALUES (?, ?, ?, 0, 0, 'MANUAL', NULL, ?, ?)`
    )
    .run(input.customerId, txType, delta, desc, input.actorName || 'الإدارة');

  recordAuditLog(db, {
    action: 'LOYALTY_ADJUST_POINTS',
    entityType: 'PARTY',
    entityId: input.customerId,
    actorName: input.actorName,
    details: `${delta > 0 ? 'إضافة' : 'خصم'} ${Math.abs(delta)} نقطة ولاء للعميل ${customer.name}: ${desc}`,
  });

  const row = db
    .prepare(
      `SELECT t.*, p.name AS customer_name
       FROM customer_loyalty_transactions t
       JOIN parties p ON p.id = t.customer_id
       WHERE t.id = ?`
    )
    .get(Number(res.lastInsertRowid));
  return mapLoyaltyTx(row as Record<string, unknown>);
}

function redeemCustomerLoyaltyPointsInternal(
  db: DatabaseSync,
  input: {
    customerId: number;
    pointsToRedeem: number;
    applyToBalance: boolean;
    description?: string | null;
    actorName?: string | null;
  }
): number {
  const settings = getLoyaltySettings(db);
  const appSettings = getAppSettings(db);
  const customer = db
    .prepare("SELECT id, name, account_id, party_type FROM parties WHERE id = ? AND party_type IN ('CUSTOMER','BOTH')")
    .get(input.customerId) as { id: number; name: string; account_id: number } | undefined;
  if (!customer) throw new Error('العميل غير موجود');

  const points = Math.round(Number(input.pointsToRedeem));
  if (!Number.isInteger(points) || points <= 0) {
    throw new Error('عدد النقاط المطلوب استبدالها يجب أن يكون أكبر من صفر');
  }
  if (points < settings.minRedeemPoints) {
    throw new Error(`الحد الأدنى للاستبدال هو ${settings.minRedeemPoints} نقطة`);
  }

  const balRow = db
    .prepare('SELECT COALESCE(SUM(points_delta), 0) AS bal FROM customer_loyalty_transactions WHERE customer_id = ?')
    .get(input.customerId) as { bal: number };
  const currentPoints = Number(balRow.bal || 0);
  if (currentPoints < points) {
    throw new Error(`رصيد العميل الحالي (${currentPoints} نقطة) لا يكفي لاستبدال ${points} نقطة`);
  }

  const discountMinor = points * settings.redeemValuePerPointMinor;
  const desc =
    input.description?.trim() ||
    (input.applyToBalance
      ? `استبدال ${points} نقطة ولاء بخصم على ذمة العميل (${formatMoney(discountMinor, appSettings.currencyCode)})`
      : `استبدال ${points} نقطة ولاء بمكافأة / ترقية خدمة`);

  let journalEntryId: number | null = null;
  if (input.applyToBalance && discountMinor > 0) {
    const loyaltyExpenseAcc = getAccountByCode(db, '5202');
    journalEntryId = insertJournalEntryInternal(db, {
      entryDate: new Date().toISOString().slice(0, 10),
      description: `خصم استبدال نقاط ولاء — ${customer.name} (${points} نقطة)`,
      referenceType: 'LOYALTY_REDEEM',
      referenceId: input.customerId,
      lines: [
        {
          accountId: loyaltyExpenseAcc.id,
          debitMinor: discountMinor,
          creditMinor: 0,
          memo: `مكافأة ولاء مستبدلة (${points} نقطة) — ${customer.name}`,
        },
        {
          accountId: Number(customer.account_id),
          debitMinor: 0,
          creditMinor: discountMinor,
          memo: `خصم ولاء على رصيد العميل ${customer.name}`,
        },
      ],
    });
  }

  const res = db
    .prepare(
      `INSERT INTO customer_loyalty_transactions (
        customer_id, tx_type, points_delta, amount_minor, apply_to_balance,
        reference_type, reference_id, description, journal_entry_id, created_by
      ) VALUES (?, 'REDEEM', ?, ?, ?, 'MANUAL', NULL, ?, ?, ?)`
    )
    .run(
      input.customerId,
      -points,
      discountMinor,
      input.applyToBalance ? 1 : 0,
      desc,
      journalEntryId,
      input.actorName || 'الإدارة'
    );

  recordAuditLog(db, {
    action: 'LOYALTY_REDEEM_POINTS',
    entityType: 'PARTY',
    entityId: input.customerId,
    actorName: input.actorName,
    details: `${desc} — ${customer.name}`,
  });

  return Number(res.lastInsertRowid);
}

export function redeemCustomerLoyaltyPoints(
  db: DatabaseSync,
  input: {
    customerId: number;
    pointsToRedeem: number;
    applyToBalance: boolean;
    description?: string | null;
    actorName?: string | null;
  }
): LoyaltyTransaction {
  const txId = runInTransaction(db, () => redeemCustomerLoyaltyPointsInternal(db, input));

  const row = db
    .prepare(
      `SELECT t.*, p.name AS customer_name
       FROM customer_loyalty_transactions t
       JOIN parties p ON p.id = t.customer_id
       WHERE t.id = ?`
    )
    .get(txId);
  return mapLoyaltyTx(row as Record<string, unknown>);
}

function mapRedemptionRequest(r: Record<string, unknown>): LoyaltyRedemptionRequest {
  return {
    id: Number(r.id),
    requestNumber: String(r.request_number),
    customerId: Number(r.customer_id),
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    customerPhone: r.customer_phone ? String(r.customer_phone) : null,
    pointsRequested: Number(r.points_requested),
    discountAmountMinor: Number(r.discount_amount_minor || 0),
    notes: r.notes ? String(r.notes) : null,
    status: String(r.status) as LoyaltyRedemptionRequestStatus,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    reviewNotes: r.review_notes ? String(r.review_notes) : null,
    loyaltyTxId:
      r.loyalty_tx_id !== null && r.loyalty_tx_id !== undefined ? Number(r.loyalty_tx_id) : null,
    createdAt: String(r.created_at),
  };
}

export function listLoyaltyRedemptionRequests(
  db: DatabaseSync,
  options?: { customerId?: number | null; status?: LoyaltyRedemptionRequestStatus | 'ALL'; limit?: number }
): LoyaltyRedemptionRequest[] {
  const limit = Math.min(Math.max(1, Number(options?.limit) || 100), 300);
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (options?.customerId) {
    clauses.push('r.customer_id = ?');
    params.push(options.customerId);
  }
  if (options?.status && options.status !== 'ALL') {
    clauses.push('r.status = ?');
    params.push(options.status);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT r.*, p.name AS customer_name, p.phone_e164 AS customer_phone
       FROM customer_loyalty_redemption_requests r
       JOIN parties p ON p.id = r.customer_id
       ${where}
       ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.id DESC
       LIMIT ?`
    )
    .all(...params);

  return rows.map((r) => mapRedemptionRequest(r as Record<string, unknown>));
}

export function createCustomerRedemptionRequest(
  db: DatabaseSync,
  token: string,
  customerId: number,
  portalVersion: number,
  input: { pointsRequested: number; notes?: string | null }
): LoyaltyRedemptionRequest {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 20) throw new Error('رابط البوابة غير صالح');

  const partyRow = db
    .prepare(
      `SELECT id, name, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE id = ? AND customer_portal_token = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(customerId, cleanToken) as
    | { id: number; name: string; customer_portal_enabled: number; customer_portal_version: number | null }
    | undefined;

  if (!partyRow || partyRow.customer_portal_enabled === 0) {
    throw new Error('رابط العميل غير مفعّل');
  }
  if (Number(partyRow.customer_portal_version || 1) !== portalVersion) {
    throw new Error('انتهت صلاحية الجلسة');
  }

  const settings = getLoyaltySettings(db);
  if (!settings.enabled) {
    throw new Error('برنامج الولاء متوقف مؤقتاً');
  }

  const pointsRequested = Math.round(Number(input.pointsRequested));
  if (!Number.isInteger(pointsRequested) || pointsRequested <= 0) {
    throw new Error('يرجى إدخال عدد نقاط صحيح أكبر من صفر');
  }
  if (pointsRequested < settings.minRedeemPoints) {
    throw new Error(`الحد الأدنى لطلب الاستبدال هو ${settings.minRedeemPoints} نقطة`);
  }

  const balRow = db
    .prepare('SELECT COALESCE(SUM(points_delta), 0) AS bal FROM customer_loyalty_transactions WHERE customer_id = ?')
    .get(customerId) as { bal: number };
  const pendingRow = db
    .prepare(
      "SELECT COALESCE(SUM(points_requested), 0) AS pending_pts FROM customer_loyalty_redemption_requests WHERE customer_id = ? AND status = 'PENDING'"
    )
    .get(customerId) as { pending_pts: number };

  const currentPoints = Math.max(0, Number(balRow.bal || 0));
  const alreadyPending = Math.max(0, Number(pendingRow.pending_pts || 0));
  const availableForRequest = Math.max(0, currentPoints - alreadyPending);
  if (pointsRequested > availableForRequest) {
    throw new Error(
      alreadyPending > 0
        ? `الرصيد المتاح للطلب (${availableForRequest} نقطة بعد خصم طلباتك قيد المراجعة) لا يكفي`
        : `رصيدك الحالي (${currentPoints} نقطة) لا يكفي لطلب ${pointsRequested} نقطة`
    );
  }

  const discountMinor = pointsRequested * settings.redeemValuePerPointMinor;
  const reqNumber = nextSequenceNumber(db, 'customer_loyalty_redemption_requests', 'LR');
  const notes = input.notes?.trim() ? input.notes.trim().slice(0, 240) : null;

  const res = db
    .prepare(
      `INSERT INTO customer_loyalty_redemption_requests (
        request_number, customer_id, points_requested, discount_amount_minor, notes, status
      ) VALUES (?, ?, ?, ?, ?, 'PENDING')`
    )
    .run(reqNumber, customerId, pointsRequested, discountMinor, notes);

  recordAuditLog(db, {
    action: 'CUSTOMER_LOYALTY_REDEEM_REQUEST',
    entityType: 'PARTY',
    entityId: customerId,
    actorName: partyRow.name,
    details: `طلب استبدال ${pointsRequested} نقطة ولاء من تطبيق الزبون (${reqNumber})`,
  });

  const created = db
    .prepare(
      `SELECT r.*, p.name AS customer_name, p.phone_e164 AS customer_phone
       FROM customer_loyalty_redemption_requests r
       JOIN parties p ON p.id = r.customer_id
       WHERE r.id = ?`
    )
    .get(Number(res.lastInsertRowid));
  return mapRedemptionRequest(created as Record<string, unknown>);
}

export function reviewLoyaltyRedemptionRequest(
  db: DatabaseSync,
  requestId: number,
  decision: 'APPROVED' | 'REJECTED',
  reviewNotes?: string | null,
  actorName?: string | null
): LoyaltyRedemptionRequest {
  runInTransaction(db, () => {
    const reqRow = db
      .prepare('SELECT * FROM customer_loyalty_redemption_requests WHERE id = ?')
      .get(requestId) as Record<string, unknown> | undefined;
    if (!reqRow) throw new Error('طلب الاستبدال غير موجود');
    if (String(reqRow.status) !== 'PENDING') {
      throw new Error('تمت مراجعة هذا الطلب مسبقاً');
    }

    const cleanNote = reviewNotes?.trim() ? reviewNotes.trim().slice(0, 240) : null;

    if (decision === 'APPROVED') {
      const txId = redeemCustomerLoyaltyPointsInternal(db, {
        customerId: Number(reqRow.customer_id),
        pointsToRedeem: Number(reqRow.points_requested),
        applyToBalance: true,
        description: `اعتماد طلب استبدال ${String(reqRow.request_number)}${reqRow.notes ? ` — ${String(reqRow.notes)}` : ''}`,
        actorName: actorName || 'الإدارة',
      });
      db.prepare(
        `UPDATE customer_loyalty_redemption_requests
         SET status = 'APPROVED',
             reviewed_by = ?,
             reviewed_at = datetime('now'),
             review_notes = ?,
             loyalty_tx_id = ?
         WHERE id = ?`
      ).run(actorName || 'الإدارة', cleanNote, txId, requestId);
    } else {
      db.prepare(
        `UPDATE customer_loyalty_redemption_requests
         SET status = 'REJECTED',
             reviewed_by = ?,
             reviewed_at = datetime('now'),
             review_notes = ?
         WHERE id = ?`
      ).run(actorName || 'الإدارة', cleanNote, requestId);
    }

    recordAuditLog(db, {
      action: decision === 'APPROVED' ? 'APPROVE_LOYALTY_REDEEM_REQUEST' : 'REJECT_LOYALTY_REDEEM_REQUEST',
      entityType: 'PARTY',
      entityId: Number(reqRow.customer_id),
      actorName,
      details: `${decision === 'APPROVED' ? 'اعتماد' : 'رفض'} طلب استبدال ${String(reqRow.request_number)} (${Number(reqRow.points_requested)} نقطة)`,
    });
  });

  const updated = db
    .prepare(
      `SELECT r.*, p.name AS customer_name, p.phone_e164 AS customer_phone
       FROM customer_loyalty_redemption_requests r
       JOIN parties p ON p.id = r.customer_id
       WHERE r.id = ?`
    )
    .get(requestId);
  return mapRedemptionRequest(updated as Record<string, unknown>);
}

export function expireStaleLoyaltyPoints(
  db: DatabaseSync,
  actorName?: string | null
): { customersAffected: number; totalExpiredPoints: number } {
  const settings = getLoyaltySettings(db);
  if (settings.pointsExpiryMonths <= 0) {
    throw new Error('انتهاء صلاحية النقاط غير مفعّل (تم ضبط المدة على 0 شهر)');
  }

  const cutoffDate = new Date();
  cutoffDate.setMonth(cutoffDate.getMonth() - settings.pointsExpiryMonths);
  const cutoffSqlite = cutoffDate.toISOString().slice(0, 19).replace('T', ' ');

  return runInTransaction(db, () => {
    const rows = db
      .prepare(
        `SELECT customer_id,
                COALESCE(SUM(CASE WHEN points_delta > 0 AND created_at < ? THEN points_delta ELSE 0 END), 0) AS old_earned,
                COALESCE(SUM(CASE WHEN points_delta < 0 THEN -points_delta ELSE 0 END), 0) AS total_spent,
                COALESCE(SUM(points_delta), 0) AS current_balance
         FROM customer_loyalty_transactions
         GROUP BY customer_id`
      )
      .all(cutoffSqlite) as Array<{
      customer_id: number;
      old_earned: number;
      total_spent: number;
      current_balance: number;
    }>;

    let customersAffected = 0;
    let totalExpiredPoints = 0;

    for (const r of rows) {
      const currentBal = Math.max(0, Number(r.current_balance || 0));
      const oldUnspent = Math.max(0, Number(r.old_earned || 0) - Number(r.total_spent || 0));
      const toExpire = Math.min(currentBal, oldUnspent);
      if (toExpire <= 0) continue;

      db.prepare(
        `INSERT INTO customer_loyalty_transactions (
          customer_id, tx_type, points_delta, amount_minor, apply_to_balance,
          reference_type, reference_id, description, created_by
        ) VALUES (?, 'EXPIRE', ?, 0, 0, 'SYSTEM', NULL, ?, ?)`
      ).run(
        Number(r.customer_id),
        -toExpire,
        `انتهاء صلاحية ${toExpire} نقطة بعد مرور ${settings.pointsExpiryMonths} شهراً`,
        actorName || 'النظام'
      );
      customersAffected += 1;
      totalExpiredPoints += toExpire;
    }

    if (totalExpiredPoints > 0) {
      recordAuditLog(db, {
        action: 'EXPIRE_LOYALTY_POINTS',
        entityType: 'SYSTEM',
        entityId: null,
        actorName,
        details: `إسقاط ${totalExpiredPoints} نقطة منتهية الصلاحية لعدد ${customersAffected} عملاء`,
      });
    }

    return { customersAffected, totalExpiredPoints };
  });
}

export function generateOrUpdateCustomerPortalLink(
  db: DatabaseSync,
  customerId: number,
  options?: {
    phoneE164?: string | null;
    regenerate?: boolean;
    actorName?: string | null;
  }
): { portalToken: string; phoneE164: string; portalEnabled: boolean } {
  const row = db
    .prepare(
      `SELECT id, name, party_type, phone_e164, customer_portal_token, customer_portal_enabled, customer_portal_version
       FROM parties WHERE id = ?`
    )
    .get(customerId) as
    | {
        id: number;
        name: string;
        party_type: string;
        phone_e164: string | null;
        customer_portal_token: string | null;
        customer_portal_enabled: number;
        customer_portal_version: number | null;
      }
    | undefined;

  if (!row || (row.party_type !== 'CUSTOMER' && row.party_type !== 'BOTH')) {
    throw new Error('العميل غير موجود');
  }

  let effectivePhone = row.phone_e164 ? String(row.phone_e164) : null;
  if (options?.phoneE164 !== undefined && options.phoneE164 !== null && options.phoneE164.trim() !== '') {
    effectivePhone = normalizePhoneE164(options.phoneE164);
  }
  if (!effectivePhone) {
    throw new Error('يرجى إدخال رقم جوال العميل بالصيغة الدولية أولاً لتفعيل رابط الدخول الخاص به');
  }

  const existingToken = row.customer_portal_token ? String(row.customer_portal_token).trim() : '';
  const shouldGenerateNew = Boolean(options?.regenerate) || existingToken.length < 20;
  const nextToken = shouldGenerateNew ? crypto.randomBytes(24).toString('base64url') : existingToken;
  const nextVersion = shouldGenerateNew ? Number(row.customer_portal_version || 1) + 1 : Number(row.customer_portal_version || 1);

  db.prepare(
    `UPDATE parties
     SET phone_e164 = ?,
         customer_portal_token = ?,
         customer_portal_enabled = 1,
         customer_portal_version = ?,
         customer_portal_updated_at = datetime('now')
     WHERE id = ?`
  ).run(effectivePhone, nextToken, nextVersion, customerId);

  recordAuditLog(db, {
    action: shouldGenerateNew ? 'GENERATE_CUSTOMER_APP_LINK' : 'ENABLE_CUSTOMER_APP_LINK',
    entityType: 'PARTY',
    entityId: customerId,
    actorName: options?.actorName,
    details: `${shouldGenerateNew ? 'توليد رابط دخول جديد' : 'تفعيل رابط دخول'} لتطبيق الزبون ${row.name} (${effectivePhone})`,
  });

  return {
    portalToken: nextToken,
    phoneE164: effectivePhone,
    portalEnabled: true,
  };
}

export function toggleCustomerPortalLink(
  db: DatabaseSync,
  customerId: number,
  enabled: boolean,
  actorName?: string | null
): { portalEnabled: boolean } {
  const row = db
    .prepare("SELECT id, name, customer_portal_version FROM parties WHERE id = ? AND party_type IN ('CUSTOMER','BOTH')")
    .get(customerId) as { id: number; name: string; customer_portal_version: number | null } | undefined;
  if (!row) throw new Error('العميل غير موجود');

  const nextVersion = enabled ? Number(row.customer_portal_version || 1) : Number(row.customer_portal_version || 1) + 1;
  db.prepare(
    `UPDATE parties
     SET customer_portal_enabled = ?,
         customer_portal_version = ?,
         customer_portal_updated_at = datetime('now')
     WHERE id = ?`
  ).run(enabled ? 1 : 0, nextVersion, customerId);

  recordAuditLog(db, {
    action: enabled ? 'ENABLE_CUSTOMER_APP_LINK' : 'DISABLE_CUSTOMER_APP_LINK',
    entityType: 'PARTY',
    entityId: customerId,
    actorName,
    details: `${enabled ? 'تفعيل' : 'تعطيل'} رابط تطبيق الزبون ${row.name}`,
  });
  return { portalEnabled: enabled };
}

export function queueCustomerPortalWhatsAppInvite(
  db: DatabaseSync,
  customerId: number,
  portalUrl: string,
  actorName?: string | null
): { queued: boolean } {
  const row = db
    .prepare("SELECT id, name, phone_e164 FROM parties WHERE id = ? AND party_type IN ('CUSTOMER','BOTH')")
    .get(customerId) as { id: number; name: string; phone_e164: string | null } | undefined;
  if (!row) throw new Error('العميل غير موجود');
  if (!row.phone_e164) throw new Error('لا يوجد رقم جوال مسجّل لهذا العميل');

  const settings = getAppSettings(db);
  const loyaltySettings = getLoyaltySettings(db);
  const payload = {
    company_name: settings.companyName,
    customer_name: row.name,
    program_name: loyaltySettings.programName,
    portal_url: portalUrl,
    phone_hint: maskPhoneHint(row.phone_e164),
  };

  db.prepare(
    `INSERT INTO notification_outbox
     (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
     VALUES ('WHATSAPP', ?, 'customer_loyalty_portal_v1', ?, 'PARTY', ?, 'PENDING')`
  ).run(row.phone_e164, JSON.stringify(payload), customerId);

  recordAuditLog(db, {
    action: 'QUEUE_CUSTOMER_APP_INVITE',
    entityType: 'PARTY',
    entityId: customerId,
    actorName,
    details: `تجهيز رسالة واتساب برابط تطبيق الولاء للعميل ${row.name}`,
  });

  return { queued: true };
}

export function getCustomerPortalMetaByToken(db: DatabaseSync, token: string): CustomerPortalMetaPayload | null {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 20) return null;

  const row = db
    .prepare(
      `SELECT id, name, phone_e164, customer_portal_enabled
       FROM parties
       WHERE customer_portal_token = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(cleanToken) as
    | { id: number; name: string; phone_e164: string | null; customer_portal_enabled: number }
    | undefined;
  if (!row) return null;

  const settings = getAppSettings(db);
  const loyalty = getLoyaltySettings(db);
  const firstWord = String(row.name || '').trim().split(/\s+/)[0] || 'عميلنا العزيز';

  return {
    companyName: settings.companyName,
    brandTitle: settings.brandTitle || settings.companyName,
    companySlogan: settings.companySlogan || '',
    logoDataUrl: settings.logoDataUrl ?? null,
    programName: loyalty.programName,
    loyaltyEnabled: loyalty.enabled,
    customerFirstNameHint: firstWord,
    phoneHint: maskPhoneHint(row.phone_e164),
    linkEnabled: row.customer_portal_enabled !== 0 && Boolean(row.phone_e164),
  };
}

export function verifyCustomerPortalPhone(
  db: DatabaseSync,
  token: string,
  phoneCandidate: string
): { customerId: number; portalVersion: number } | null {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 20) return null;

  const row = db
    .prepare(
      `SELECT id, phone_e164, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE customer_portal_token = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(cleanToken) as
    | {
        id: number;
        phone_e164: string | null;
        customer_portal_enabled: number;
        customer_portal_version: number | null;
      }
    | undefined;

  if (!row || row.customer_portal_enabled === 0 || !row.phone_e164) {
    return null;
  }

  if (!doesCustomerPhoneMatch(phoneCandidate, row.phone_e164)) {
    return null;
  }

  return {
    customerId: Number(row.id),
    portalVersion: Number(row.customer_portal_version || 1),
  };
}

function maskPassport(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (clean.length <= 4) return clean;
  return `${'*'.repeat(Math.max(2, clean.length - 4))}${clean.slice(-4)}`;
}

export function getAuthenticatedCustomerPortalAccount(
  db: DatabaseSync,
  token: string,
  customerId: number,
  portalVersion: number
): CustomerPortalAccountPayload | null {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 20) return null;

  const partyRow = db
    .prepare(
      `SELECT id, name, phone_e164, created_at, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE id = ? AND customer_portal_token = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(customerId, cleanToken) as
    | {
        id: number;
        name: string;
        phone_e164: string | null;
        created_at: string;
        customer_portal_enabled: number;
        customer_portal_version: number | null;
      }
    | undefined;

  if (!partyRow || partyRow.customer_portal_enabled === 0) return null;
  if (Number(partyRow.customer_portal_version || 1) !== portalVersion) return null;

  const settings = getAppSettings(db);
  const baseCurrency = settings.currencyCode || 'USD';
  const loyaltySettings = getLoyaltySettings(db);

  // 1. Loyalty transactions & balance
  const loyaltyTxs = listLoyaltyTransactions(db, customerId, 100);
  const loyaltyAgg = db
    .prepare(
      `SELECT COALESCE(SUM(points_delta), 0) AS points_balance,
              COALESCE(SUM(CASE WHEN points_delta > 0 THEN points_delta ELSE 0 END), 0) AS lifetime_earned,
              COALESCE(SUM(CASE WHEN tx_type = 'REDEEM' THEN -points_delta ELSE 0 END), 0) AS redeemed_points
       FROM customer_loyalty_transactions
       WHERE customer_id = ?`
    )
    .get(customerId) as { points_balance: number; lifetime_earned: number; redeemed_points: number };

  const pointsBalance = Math.max(0, Number(loyaltyAgg.points_balance || 0));
  const lifetimeEarnedPoints = Math.max(0, Number(loyaltyAgg.lifetime_earned || 0));
  const redeemedPoints = Math.max(0, Number(loyaltyAgg.redeemed_points || 0));

  // 2. Customer bookings with service items, masked passengers & customer-visible attachments
  const bookingRows = db
    .prepare(
      `SELECT *
       FROM bookings
       WHERE customer_id = ?
       ORDER BY travel_date DESC, id DESC`
    )
    .all(customerId) as Array<Record<string, unknown>>;

  const bookings: CustomerPortalBookingItem[] = bookingRows.map((b) => {
    const bid = Number(b.id);
    const sellingCurrency = b.selling_currency ? String(b.selling_currency) : baseCurrency;
    const rate = Number(b.selling_exchange_rate || 1) || 1;
    const totalSellingBaseMinor = Number(b.total_selling_minor || 0);
    const paidBaseMinor = Number(b.paid_amount_minor || 0);
    const totalForeignMinor = Number(b.total_selling_foreign_minor || 0);

    const totalSellingDisplayMinor =
      sellingCurrency !== baseCurrency && totalForeignMinor > 0 ? totalForeignMinor : totalSellingBaseMinor;
    const paidDisplayMinor =
      sellingCurrency !== baseCurrency && totalForeignMinor > 0 && rate > 0
        ? Math.min(totalSellingDisplayMinor, Math.round(paidBaseMinor / rate))
        : paidBaseMinor;
    const remainingDisplayMinor = Math.max(0, totalSellingDisplayMinor - paidDisplayMinor);

    const itemRows = db
      .prepare(
        `SELECT id, service_type, title, destination, start_date, end_date, reference_code, provider_name, details_json
         FROM booking_service_items
         WHERE booking_id = ?
         ORDER BY sort_order ASC, id ASC`
      )
      .all(bid);

    const paxRows = db
      .prepare('SELECT full_name, passport_number, nationality FROM booking_passengers WHERE booking_id = ? ORDER BY id ASC')
      .all(bid);

    const attRows = db
      .prepare(
        `SELECT id, file_name, mime_type, size_bytes
         FROM booking_attachments
         WHERE booking_id = ? AND is_customer_visible = 1
         ORDER BY id DESC`
      )
      .all(bid);

    return {
      id: bid,
      bookingNumber: String(b.booking_number),
      serviceType: String(b.service_type) as BookingServiceType,
      status: String(b.status) as BookingStatus,
      title: String(b.title),
      destination: String(b.destination),
      travelDate: String(b.travel_date),
      returnDate: b.return_date ? String(b.return_date) : null,
      pnrReference: b.pnr_reference ? String(b.pnr_reference) : null,
      carrierOrHotel: b.carrier_or_hotel ? String(b.carrier_or_hotel) : null,
      visaStage: b.visa_stage ? (String(b.visa_stage) as VisaStage) : null,
      sellingCurrency,
      totalSellingDisplayMinor,
      paidDisplayMinor,
      remainingDisplayMinor,
      totalSellingBaseMinor,
      paidBaseMinor,
      remainingBaseMinor: Math.max(0, totalSellingBaseMinor - paidBaseMinor),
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
        passportNumberMasked: maskPassport(p.passport_number ? String(p.passport_number) : null),
        nationality: p.nationality ? String(p.nationality) : null,
      })),
      attachments: attRows.map((a) => ({
        id: Number(a.id),
        fileName: String(a.file_name),
        mimeType: String(a.mime_type),
        sizeBytes: Number(a.size_bytes),
      })),
      notes: b.customer_notes ? String(b.customer_notes) : null,
    };
  });

  // 3. Invoices & Vouchers & exact Financial Receivables Statement (mirrors listParties balanceMinor)
  const invoiceRows = db
    .prepare(
      `SELECT id, invoice_number, invoice_type, payment_method, invoice_date, due_date, currency_code,
              foreign_total_minor, total_minor, status, notes
       FROM invoices
       WHERE party_id = ?
       ORDER BY invoice_date DESC, id DESC`
    )
    .all(customerId) as Array<Record<string, unknown>>;

  const voucherRows = db
    .prepare(
      `SELECT v.id, v.voucher_number, v.voucher_type, v.voucher_date, v.currency_code,
              v.foreign_amount_minor, v.amount_minor, v.fx_diff_minor, v.notes, b.booking_number
       FROM vouchers v
       LEFT JOIN bookings b ON b.id = v.booking_id
       WHERE v.party_id = ?
       ORDER BY v.voucher_date DESC, v.id DESC`
    )
    .all(customerId) as Array<Record<string, unknown>>;

  const statementEvents: Array<Omit<CustomerPortalStatementRow, 'runningBalanceMinor'> & { sortOrder: number }> = [];
  let totalChargedMinor = 0;
  let totalPaidMinor = 0;
  let totalLoyaltyCreditMinor = 0;

  for (const b of bookingRows) {
    const st = String(b.status);
    const bDate = String(b.created_at || b.travel_date).slice(0, 10);
    if (st === 'CONFIRMED' || st === 'COMPLETED') {
      const amt = Number(b.total_selling_minor || 0);
      totalChargedMinor += amt;
      statementEvents.push({
        date: bDate,
        reference: String(b.booking_number),
        kind: 'BOOKING',
        description: `استحقاق حجز: ${String(b.title)} (${String(b.destination)})`,
        debitMinor: amt,
        creditMinor: 0,
        sortOrder: Number(b.id),
      });
    } else if (st === 'CANCELLED' && Number(b.cancellation_fee_minor || 0) > 0) {
      const fee = Number(b.cancellation_fee_minor);
      totalChargedMinor += fee;
      statementEvents.push({
        date: bDate,
        reference: String(b.booking_number),
        kind: 'FEE',
        description: `رسوم إلغاء الحجز: ${String(b.title)}`,
        debitMinor: fee,
        creditMinor: 0,
        sortOrder: Number(b.id),
      });
    }
  }

  for (const inv of invoiceRows) {
    if (String(inv.status) !== 'ISSUED' || String(inv.payment_method) !== 'CREDIT') continue;
    const total = Number(inv.total_minor || 0);
    const invType = String(inv.invoice_type) as InvoiceType;
    const isDebit = invType === 'SALE' || invType === 'PURCHASE_RETURN';
    if (isDebit) totalChargedMinor += total;
    else totalPaidMinor += total;

    statementEvents.push({
      date: String(inv.invoice_date).slice(0, 10),
      reference: String(inv.invoice_number),
      kind: 'INVOICE',
      description:
        invType === 'SALE'
          ? 'فاتورة مبيعات آجلة'
          : invType === 'SALE_RETURN'
            ? 'مرتجع مبيعات'
            : 'قيد فاتورة',
      debitMinor: isDebit ? total : 0,
      creditMinor: isDebit ? 0 : total,
      sortOrder: Number(inv.id),
    });
  }

  for (const v of voucherRows) {
    const amt = Number(v.amount_minor || 0);
    const fxDiff = Number(v.fx_diff_minor || 0);
    const isReceipt = String(v.voucher_type) === 'RECEIPT';
    const settlement = isReceipt ? amt - fxDiff : amt + fxDiff;
    if (isReceipt) totalPaidMinor += settlement;
    else totalChargedMinor += settlement;

    statementEvents.push({
      date: String(v.voucher_date).slice(0, 10),
      reference: String(v.voucher_number),
      kind: 'VOUCHER',
      description: isReceipt
        ? `سند قبض${v.booking_number ? ` — حجز ${String(v.booking_number)}` : ''}${v.notes ? ` (${String(v.notes)})` : ''}`
        : `سند صرف / رد مبلغ${v.notes ? ` (${String(v.notes)})` : ''}`,
      debitMinor: isReceipt ? 0 : settlement,
      creditMinor: isReceipt ? settlement : 0,
      sortOrder: Number(v.id),
    });
  }

  for (const lt of loyaltyTxs) {
    if (lt.txType === 'REDEEM' && lt.applyToBalance && lt.amountMinor > 0) {
      totalLoyaltyCreditMinor += lt.amountMinor;
      statementEvents.push({
        date: lt.createdAt.slice(0, 10),
        reference: `LY-${String(lt.id).padStart(4, '0')}`,
        kind: 'LOYALTY_CREDIT',
        description: lt.description,
        debitMinor: 0,
        creditMinor: lt.amountMinor,
        sortOrder: lt.id,
      });
    }
  }

  statementEvents.sort((a, b) => a.date.localeCompare(b.date) || a.sortOrder - b.sortOrder);
  let running = 0;
  const statementRows: CustomerPortalStatementRow[] = statementEvents.map((ev) => {
    running += ev.debitMinor - ev.creditMinor;
    return {
      date: ev.date,
      reference: ev.reference,
      kind: ev.kind,
      description: ev.description,
      debitMinor: ev.debitMinor,
      creditMinor: ev.creditMinor,
      runningBalanceMinor: running,
    };
  });

  return {
    companyName: settings.companyName,
    brandTitle: settings.brandTitle || settings.companyName,
    companySlogan: settings.companySlogan || '',
    logoDataUrl: settings.logoDataUrl ?? null,
    companyPhone: settings.companyPhone || '',
    companyEmail: settings.companyEmail || '',
    companyAddress: settings.companyAddress || '',
    licenseNumber: settings.licenseNumber || '',
    currencyCode: baseCurrency,
    loyaltySettings,
    customer: {
      id: Number(partyRow.id),
      name: String(partyRow.name),
      phoneMasked: maskPhoneHint(partyRow.phone_e164),
      createdAt: String(partyRow.created_at),
    },
    loyalty: {
      pointsBalance,
      lifetimeEarnedPoints,
      redeemedPoints,
      estimatedRedeemValueMinor: pointsBalance * loyaltySettings.redeemValuePerPointMinor,
      tier: computeLoyaltyTier(lifetimeEarnedPoints, loyaltySettings),
      transactions: loyaltyTxs,
      redemptionRequests: listLoyaltyRedemptionRequests(db, { customerId, limit: 30 }),
    },
    financials: {
      totalChargedMinor,
      totalPaidMinor,
      totalLoyaltyCreditMinor,
      currentBalanceMinor: running,
      statementRows: [...statementRows].reverse(),
      invoices: invoiceRows.map((inv) => ({
        id: Number(inv.id),
        invoiceNumber: String(inv.invoice_number),
        invoiceType: String(inv.invoice_type) as InvoiceType,
        paymentMethod: String(inv.payment_method) as PaymentMethod,
        invoiceDate: String(inv.invoice_date),
        dueDate: inv.due_date ? String(inv.due_date) : null,
        currencyCode: inv.currency_code ? String(inv.currency_code) : baseCurrency,
        foreignTotalMinor: Number(inv.foreign_total_minor || inv.total_minor || 0),
        totalMinor: Number(inv.total_minor || 0),
        status: String(inv.status) as 'ISSUED' | 'CANCELLED',
        notes: inv.notes ? String(inv.notes) : null,
      })),
      vouchers: voucherRows.map((v) => ({
        id: Number(v.id),
        voucherNumber: String(v.voucher_number),
        voucherType: String(v.voucher_type) as VoucherType,
        voucherDate: String(v.voucher_date),
        currencyCode: v.currency_code ? String(v.currency_code) : baseCurrency,
        foreignAmountMinor: Number(v.foreign_amount_minor || v.amount_minor || 0),
        amountMinor: Number(v.amount_minor || 0),
        bookingNumber: v.booking_number ? String(v.booking_number) : null,
        notes: v.notes ? String(v.notes) : null,
      })),
    },
    bookings,
  };
}

export function getCustomerPortalAttachment(
  db: DatabaseSync,
  token: string,
  customerId: number,
  portalVersion: number,
  attachmentId: number
): { attachment: BookingAttachment; filePath: string } {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 20) throw new Error('رابط البوابة غير صالح');

  const partyRow = db
    .prepare(
      `SELECT id, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE id = ? AND customer_portal_token = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(customerId, cleanToken) as
    | { id: number; customer_portal_enabled: number; customer_portal_version: number | null }
    | undefined;

  if (!partyRow || partyRow.customer_portal_enabled === 0) {
    throw new Error('رابط العميل غير مفعّل');
  }
  if (Number(partyRow.customer_portal_version || 1) !== portalVersion) {
    throw new Error('انتهت صلاحية الجلسة بعد تحديث الرابط');
  }

  const result = getBookingAttachmentContent(db, attachmentId);
  const bookingRow = db.prepare('SELECT customer_id FROM bookings WHERE id = ?').get(result.attachment.bookingId) as
    | { customer_id: number }
    | undefined;
  if (!bookingRow || Number(bookingRow.customer_id) !== customerId) {
    throw new Error('المرفق لا ينتمي لهذا الحساب');
  }
  if (!result.attachment.isCustomerVisible) {
    throw new Error('هذا المرفق غير متاح للعرض في بوابة العميل');
  }

  return result;
}

export function getCustomerPortalTokenBySession(
  db: DatabaseSync,
  customerId: number,
  portalVersion: number
): string | null {
  const row = db
    .prepare(
      `SELECT customer_portal_token, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE id = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(customerId) as
    | {
        customer_portal_token: string | null;
        customer_portal_enabled: number;
        customer_portal_version: number | null;
      }
    | undefined;
  if (!row || row.customer_portal_enabled === 0) return null;
  if (Number(row.customer_portal_version || 1) !== portalVersion) return null;
  const clean = row.customer_portal_token ? String(row.customer_portal_token).trim() : '';
  return clean.length >= 20 ? clean : null;
}

export function getUnifiedCustomerAppMeta(db: DatabaseSync): {
  companyName: string;
  brandTitle: string;
  companySlogan: string;
  logoDataUrl: string | null;
  programName: string;
  loyaltyEnabled: boolean;
} {
  const settings = getAppSettings(db);
  const loyalty = getLoyaltySettings(db);
  return {
    companyName: settings.companyName,
    brandTitle: settings.brandTitle || settings.companyName,
    companySlogan: settings.companySlogan || '',
    logoDataUrl: settings.logoDataUrl ?? null,
    programName: loyalty.programName,
    loyaltyEnabled: loyalty.enabled,
  };
}

export async function requestCustomerAppOtp(
  db: DatabaseSync,
  phoneCandidate: string,
  whatsAppProvider: WhatsAppProvider
): Promise<{ sent: boolean; whatsappLive: boolean }> {
  const cleanCandidate = (phoneCandidate || '').trim();
  if (!cleanCandidate) {
    throw new Error('يرجى إدخال رقم الجوال المسجل');
  }

  const rows = db
    .prepare(
      `SELECT id, name, phone_e164, customer_portal_enabled
       FROM parties
       WHERE party_type IN ('CUSTOMER','BOTH')
         AND phone_e164 IS NOT NULL
         AND customer_portal_enabled != 0`
    )
    .all() as Array<{
    id: number;
    name: string;
    phone_e164: string;
    customer_portal_enabled: number;
  }>;

  const matched = rows.find((r) => doesCustomerPhoneMatch(cleanCandidate, r.phone_e164));
  if (!matched) {
    // Avoid disclosing whether phone number exists in DB
    return { sent: true, whatsappLive: whatsAppProvider.isLiveConfigured() };
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashPassword(otpCode);
  const expiresAtIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  db.prepare('UPDATE customer_otp_challenges SET consumed = 1 WHERE customer_id = ? AND consumed = 0').run(
    matched.id
  );
  db.prepare(
    `INSERT INTO customer_otp_challenges (customer_id, phone_e164, otp_hash, expires_at)
     VALUES (?, ?, ?, ?)`
  ).run(matched.id, matched.phone_e164, otpHash, expiresAtIso);

  const settings = getAppSettings(db);
  const loyalty = getLoyaltySettings(db);
  const payload = {
    company_name: settings.companyName,
    program_name: loyalty.programName,
    customer_name: matched.name,
    otp_code: otpCode,
  };

  const outboxRes = db
    .prepare(
      `INSERT INTO notification_outbox
       (channel, recipient_phone, template_name, payload_json, reference_type, reference_id, status)
       VALUES ('WHATSAPP', ?, 'customer_otp_v1', ?, 'PARTY', ?, 'PENDING')`
    )
    .run(matched.phone_e164, JSON.stringify(payload), matched.id);

  if (whatsAppProvider.isLiveConfigured()) {
    try {
      const dispatchRes = await whatsAppProvider.sendTemplateMessage({
        recipientPhone: matched.phone_e164,
        templateName: 'customer_otp_v1',
        payload,
      });
      if (dispatchRes.success) {
        db.prepare(
          `UPDATE notification_outbox
           SET status = 'SENT', provider_message_id = ?, sent_at = datetime('now')
           WHERE id = ?`
        ).run(dispatchRes.providerMessageId || null, Number(outboxRes.lastInsertRowid));
      } else {
        db.prepare("UPDATE notification_outbox SET status = 'FAILED', error_message = ? WHERE id = ?").run(
          dispatchRes.error || 'فشل الإرسال',
          Number(outboxRes.lastInsertRowid)
        );
      }
    } catch (err) {
      db.prepare("UPDATE notification_outbox SET status = 'FAILED', error_message = ? WHERE id = ?").run(
        err instanceof Error ? err.message : 'فشل الإرسال',
        Number(outboxRes.lastInsertRowid)
      );
    }
  }

  return { sent: true, whatsappLive: whatsAppProvider.isLiveConfigured() };
}

export function verifyCustomerAppOtp(
  db: DatabaseSync,
  phoneCandidate: string,
  codeCandidate: string
): { portalToken: string; customerId: number; portalVersion: number } | null {
  const cleanPhone = (phoneCandidate || '').trim();
  const cleanCode = normalizeArabicDigits(String(codeCandidate || '')).replace(/\D/g, '');
  if (!cleanPhone || cleanCode.length !== 6) return null;

  const rows = db
    .prepare(
      `SELECT id, name, phone_e164, customer_portal_token, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE party_type IN ('CUSTOMER','BOTH')
         AND phone_e164 IS NOT NULL
         AND customer_portal_enabled != 0`
    )
    .all() as Array<{
    id: number;
    name: string;
    phone_e164: string;
    customer_portal_token: string | null;
    customer_portal_enabled: number;
    customer_portal_version: number | null;
  }>;

  const matched = rows.find((r) => doesCustomerPhoneMatch(cleanPhone, r.phone_e164));
  if (!matched) return null;

  const nowIso = new Date().toISOString();
  const challenge = db
    .prepare(
      `SELECT id, otp_hash, attempts, expires_at
       FROM customer_otp_challenges
       WHERE customer_id = ? AND consumed = 0
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(matched.id) as
    | { id: number; otp_hash: string; attempts: number; expires_at: string }
    | undefined;

  if (!challenge || challenge.expires_at < nowIso) {
    return null;
  }

  if (Number(challenge.attempts) >= 5) {
    db.prepare('UPDATE customer_otp_challenges SET consumed = 1 WHERE id = ?').run(challenge.id);
    return null;
  }

  const valid = verifyPasswordHash(cleanCode, challenge.otp_hash);
  if (!valid) {
    const nextAttempts = Number(challenge.attempts) + 1;
    db.prepare('UPDATE customer_otp_challenges SET attempts = ?, consumed = ? WHERE id = ?').run(
      nextAttempts,
      nextAttempts >= 5 ? 1 : 0,
      challenge.id
    );
    return null;
  }

  db.prepare('UPDATE customer_otp_challenges SET consumed = 1 WHERE id = ?').run(challenge.id);

  let portalToken = matched.customer_portal_token ? String(matched.customer_portal_token).trim() : '';
  const portalVersion = Number(matched.customer_portal_version || 1);
  if (portalToken.length < 20) {
    portalToken = crypto.randomBytes(24).toString('base64url');
    db.prepare(
      `UPDATE parties
       SET customer_portal_token = ?,
           customer_portal_enabled = 1,
           customer_portal_version = ?,
           customer_portal_updated_at = datetime('now')
       WHERE id = ?`
    ).run(portalToken, portalVersion, matched.id);
  }

  return {
    portalToken,
    customerId: Number(matched.id),
    portalVersion,
  };
}

export function createCustomerQuoteRequest(
  db: DatabaseSync,
  token: string,
  customerId: number,
  portalVersion: number,
  input: {
    serviceType?: BookingServiceType;
    destination: string;
    travelDate: string;
    returnDate?: string | null;
    travelersCount?: number;
    notes?: string | null;
  }
): Quotation {
  const cleanToken = (token || '').trim();
  if (cleanToken.length < 20) throw new Error('رابط البوابة غير صالح');

  const partyRow = db
    .prepare(
      `SELECT id, name, phone_e164, customer_portal_enabled, customer_portal_version
       FROM parties
       WHERE id = ? AND customer_portal_token = ? AND party_type IN ('CUSTOMER','BOTH')`
    )
    .get(customerId, cleanToken) as
    | {
        id: number;
        name: string;
        phone_e164: string | null;
        customer_portal_enabled: number;
        customer_portal_version: number | null;
      }
    | undefined;

  if (!partyRow || partyRow.customer_portal_enabled === 0) {
    throw new Error('رابط العميل غير مفعّل');
  }
  if (Number(partyRow.customer_portal_version || 1) !== portalVersion) {
    throw new Error('انتهت صلاحية الجلسة — يرجى تسجيل الدخول مجدداً');
  }

  const destination = (input.destination || '').trim().slice(0, 120);
  if (!destination) throw new Error('يرجى إدخال الوجهة المطلوبة');
  const travelDate = (input.travelDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(travelDate)) {
    throw new Error('تاريخ السفر المطلوب غير صالح (YYYY-MM-DD)');
  }
  const returnDate =
    input.returnDate && /^\d{4}-\d{2}-\d{2}$/.test(input.returnDate.trim().slice(0, 10))
      ? input.returnDate.trim().slice(0, 10)
      : null;
  const serviceType: BookingServiceType =
    input.serviceType && ['FLIGHT', 'HOTEL', 'PACKAGE', 'VISA', 'TRANSFER'].includes(input.serviceType)
      ? input.serviceType
      : 'PACKAGE';
  const travelersCount = Math.max(1, Math.min(40, Math.round(Number(input.travelersCount || 1))));
  const notes = input.notes?.trim() ? input.notes.trim().slice(0, 400) : null;

  const settings = getAppSettings(db);
  const baseCurrency: SellingCurrency = settings.currencyCode === 'IQD' ? 'IQD' : 'USD';
  const serviceTypeNames: Record<BookingServiceType, string> = {
    FLIGHT: 'حجز طيران',
    HOTEL: 'حجز فندقي',
    PACKAGE: 'باقة سياحية متكاملة',
    VISA: 'معاملة تأشيرة سفر',
    TRANSFER: 'نقل واستقبال',
  };
  const title = `طلب ${serviceTypeNames[serviceType]} — ${destination} (${travelersCount} مسافر)`;
  const draftItems: BookingServiceItemInput[] = [
    {
      serviceType,
      title,
      destination,
      startDate: travelDate,
      endDate: returnDate,
      costCurrency: baseCurrency,
      exchangeRate: 1,
      costForeignMinor: 0,
      costMinor: 0,
      sellingCurrency: baseCurrency,
      sellingExchangeRate: 1,
      sellingForeignMinor: 0,
      sellingMinor: 0,
      details: serviceType === 'PACKAGE' ? { activitiesSummary: `طلب من تطبيق العميل لعدد ${travelersCount} مسافر` } : null,
    },
  ];

  const quoteNumber = nextSequenceNumber(db, 'quotations', 'QT');
  const combinedNotes = `طلب مباشر من تطبيق العميل — عدد المسافرين: ${travelersCount}${notes ? `\n${notes}` : ''}`;

  const res = db
    .prepare(
      `INSERT INTO quotations (
        quote_number, status, customer_id, customer_name, customer_phone_e164, agent_user_id,
        title, destination, travel_date, return_date, valid_until,
        selling_currency, selling_exchange_rate, tax_rate_percent,
        total_cost_minor, total_selling_foreign_minor, total_selling_minor, tax_minor, grand_total_minor,
        items_json, notes, source
      ) VALUES (?, 'OPEN', ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, 1, ?, 0, 0, 0, 0, 0, ?, ?, 'CUSTOMER_APP')`
    )
    .run(
      quoteNumber,
      customerId,
      partyRow.name,
      partyRow.phone_e164,
      title,
      destination,
      travelDate,
      returnDate,
      baseCurrency,
      settings.defaultTaxRate ?? 15,
      JSON.stringify(draftItems),
      combinedNotes
    );

  const quoteId = Number(res.lastInsertRowid);
  recordAuditLog(db, {
    action: 'CUSTOMER_APP_QUOTE_REQUEST',
    entityType: 'QUOTATION',
    entityId: quoteId,
    actorName: partyRow.name,
    details: `استلام طلب عرض سعر ${quoteNumber} من تطبيق العميل: ${title}`,
  });

  const createdRow = db
    .prepare(
      `SELECT q.*, u.full_name AS agent_name, b.booking_number AS converted_booking_number
       FROM quotations q
       LEFT JOIN users u ON u.id = q.agent_user_id
       LEFT JOIN bookings b ON b.id = q.converted_booking_id
       WHERE q.id = ?`
    )
    .get(quoteId) as Record<string, unknown>;

  return {
    id: Number(createdRow.id),
    quoteNumber: String(createdRow.quote_number),
    status: String(createdRow.status) as QuotationStatus,
    customerId: Number(createdRow.customer_id),
    customerName: String(createdRow.customer_name),
    customerPhoneE164: createdRow.customer_phone_e164 ? String(createdRow.customer_phone_e164) : null,
    agentUserId: null,
    agentName: null,
    title: String(createdRow.title),
    destination: String(createdRow.destination),
    travelDate: String(createdRow.travel_date),
    returnDate: createdRow.return_date ? String(createdRow.return_date) : null,
    validUntil: null,
    sellingCurrency: baseCurrency,
    sellingExchangeRate: 1,
    taxRatePercent: Number(createdRow.tax_rate_percent || 15),
    totalCostMinor: 0,
    totalSellingForeignMinor: 0,
    totalSellingMinor: 0,
    taxMinor: 0,
    grandTotalMinor: 0,
    serviceItems: draftItems,
    notes: combinedNotes,
    convertedBookingId: null,
    convertedBookingNumber: null,
    source: 'CUSTOMER_APP' as QuotationSource,
    createdAt: String(createdRow.created_at),
  };
}

