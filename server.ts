import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  type AuthenticatedRequest,
  CUSTOMER_DEVICE_COOKIE_NAME,
  checkLoginRateLimit,
  checkPortalRateLimit,
  clearLoginRateLimit,
  createCustomerDeviceCookieToken,
  createCustomerSessionToken,
  createRequireAuthMiddleware,
  createSessionToken,
  DEFAULT_ADMIN_USER,
  getAuthStatus,
  hashPassword,
  readCookieFromRequest,
  requireRole,
  verifyCustomerDeviceCookieToken,
  verifyCustomerSessionToken,
  verifyPasswordHash,
} from './server/auth.ts';
import {
  addBookingAttachment,
  cancelBooking,
  cancelInvoice,
  changeSelfPassword,
  completeBooking,
  confirmBooking,
  createAccount,
  createBooking,
  createDatabaseBackupSnapshot,
  createInvoice,
  createManualJournalEntry,
  createParty,
  createUser,
  createVoucher,
  deleteBookingAttachment,
  getAdminTokenVersion,
  getAppSettings,
  getBookingAttachmentContent,
  getBookingById,
  getDashboardAndReports,
  getInvoiceById,
  getUserUiPreferences,
  issueInvoiceFromBooking,
  listAccounts,
  listAuditLogs,
  listBookings,
  listDueTravelReminders,
  listInvoices,
  listJournalEntries,
  listOutboxMessages,
  listParties,
  listTravelers,
  listUsers,
  listVouchers,
  markOutboxDispatchResult,
  openDatabase,
  queueAllOverdueInvoicesWhatsApp,
  queueBookingAlertWhatsApp,
  queueInvoiceOverdueWhatsApp,
  recordAuditLog,
  recordBookingPayment,
  resolveDatabasePath,
  reverseJournalEntry,
  setSetting,
  syncScheduledTravelReminders,
  toggleBookingAttachmentVisibility,
  toggleUserActive,
  updateBooking,
  updateParty,
  updatePartyWhatsApp,
  updateUser,
  updateUserUiPreferences,
  verifyUserLogin,
} from './server/db.ts';
import { isValidSellingCurrency, convertForeignToBaseMinor, normalizePhoneE164 } from './src/core/accounting.ts';
import { isValidImageDataUrl, normalizePrintDesign } from './src/core/printDesign.ts';
import { normalizeUiPreferences } from './src/core/uiPreferences.ts';
import { extractIncomingWhatsAppTextMessages } from './src/core/whatsappAgentPolicy.ts';
import {
  assignBookingToGroupTour,
  bulkReconcileBankLines,
  closeFiscalYear,
  convertQuotationToBooking,
  createAllotment,
  createApprovalRequest,
  createBspTicket,
  createCommissionPayout,
  createGroupTour,
  createOperatingExpense,
  createPackageTemplate,
  createQuotation,
  createRecurringExpense,
  createStaffCustody,
  createSupplierRefund,
  createTreasuryTransfer,
  deleteAllotment,
  deletePackageTemplate,
  filterAllotmentsForUser,
  filterAndSanitizeBookingsForUser,
  filterGroupToursForUser,
  filterQuotationsForUser,
  filterSupplierRefundsForUser,
  generateRecurringExpense,
  getBankReconciliation,
  getOrCreateBookingPortalToken,
  getPublicBookingPortalByToken,
  getPublicPortalAttachmentContent,
  issueBookingCreditNote,
  listAllotments,
  listApprovalRequests,
  listBspTickets,
  listCommissionPayouts,
  listDatabaseBackups,
  listGroupTours,
  listOperatingExpenses,
  listPackageTemplates,
  listQuotations,
  listRecurringExpenses,
  listSalesTargets,
  listStaffCustodies,
  listSupplierRefunds,
  listTreasuryTransfers,
  queueBookingItineraryWhatsApp,
  resolveBackupFilePath,
  reviewApprovalRequest,
  revokeBookingPortalToken,
  runAutoBackupIfDue,
  sanitizeDashboardForRole,
  seedExtendedTourismData,
  settleBspTickets,
  settleStaffCustody,
  settleSupplierRefund,
  settleVatPeriod,
  toggleBankReconciliation,
  toggleRecurringExpenseActive,
  updateAllotment,
  updateBookingPassengersVisaDocs,
  updateBookingVisaStage,
  updateBspTicketStatus,
  updateGroupTourStatus,
  updateQuotationStatus,
  updateSupplierRefundStatus,
  upsertSalesTarget,
  verifyBackupFileIntegrity,
} from './server/dbExtensions.ts';
import {
  adjustCustomerLoyaltyPoints,
  createCustomerQuoteRequest,
  createCustomerRedemptionRequest,
  expireStaleLoyaltyPoints,
  generateOrUpdateCustomerPortalLink,
  getAuthenticatedCustomerPortalAccount,
  getCustomerPortalAttachment,
  getCustomerPortalMetaByToken,
  getCustomerPortalTokenBySession,
  getLoyaltySettings,
  getUnifiedCustomerAppMeta,
  listCustomerLoyaltySummaries,
  listLoyaltyRedemptionRequests,
  listLoyaltyTransactions,
  queueCustomerPortalWhatsAppInvite,
  redeemCustomerLoyaltyPoints,
  requestCustomerAppOtp,
  reviewLoyaltyRedemptionRequest,
  toggleCustomerPortalLink,
  updateLoyaltySettings,
  verifyCustomerAppOtp,
  verifyCustomerPortalPhone,
} from './server/loyalty.ts';
import { createWhatsAppProvider } from './server/whatsapp.ts';
import {
  listWhatsAppAgentLogs,
  recordWhatsAppAgentLog,
  resolveStaffActorByPhone,
  runCompanyWhatsAppAgent,
  verifyMetaWebhookSignature,
} from './server/whatsappAgent.ts';
import type {
  AccountType,
  AllotmentServiceType,
  AllotmentStatus,
  ApprovalRequestType,
  BookingPaxPricing,
  BookingServiceType,
  BookingTaxMode,
  BspTicketStatus,
  GroupRoomType,
  GroupTourStatus,
  InvoiceType,
  PartyType,
  PaymentMethod,
  QuotationStatus,
  RecurringFrequency,
  SupplierRefundClaimType,
  SupplierRefundStatus,
  UserRole,
  VisaStage,
  VoucherType,
} from './src/core/types';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
let db = openDatabase();
seedExtendedTourismData(db);
const whatsAppProvider = createWhatsAppProvider();
const requireAuth = createRequireAuthMiddleware(() => db);

function getActorName(req: AuthenticatedRequest): string {
  return req.authUser?.fullName || 'المدير العام';
}

class AccessError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function assertBookingAccess(req: AuthenticatedRequest, bookingId: number) {
  const booking = getBookingById(db, bookingId);
  if (!booking) throw new AccessError(404, 'الحجز غير موجود');
  const settings = getAppSettings(db);
  if (req.authUser?.role === 'AGENT' && settings.restrictAgentToOwnBookings) {
    if (booking.agentUserId !== null && booking.agentUserId !== req.authUser.userId) {
      throw new AccessError(403, 'لا تملك صلاحية الوصول إلى حجوزات موظف آخر');
    }
  }
  return booking;
}

function sendRouteError(res: express.Response, err: unknown, fallback: string) {
  if (err instanceof AccessError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  res.status(400).json({ error: err instanceof Error ? err.message : fallback });
}

let isReminderCycleRunning = false;

async function runAutoTravelReminderCycle(options?: {
  forceSchedule?: boolean;
  forceDispatch?: boolean;
  actorName?: string | null;
}): Promise<{
  scheduledCount: number;
  skippedCount: number;
  dueCount: number;
  cancelledStaleCount: number;
  dispatchedCount: number;
  failedCount: number;
  queuedCount: number;
}> {
  if (isReminderCycleRunning) {
    return {
      scheduledCount: 0,
      skippedCount: 0,
      dueCount: 0,
      cancelledStaleCount: 0,
      dispatchedCount: 0,
      failedCount: 0,
      queuedCount: 0,
    };
  }

  isReminderCycleRunning = true;
  try {
    const settings = getAppSettings(db);
    if (!options?.forceSchedule && !settings.autoReminderEnabled) {
      return {
        scheduledCount: 0,
        skippedCount: 0,
        dueCount: 0,
        cancelledStaleCount: 0,
        dispatchedCount: 0,
        failedCount: 0,
        queuedCount: 0,
      };
    }

    const actor = options?.actorName || 'المجدول التلقائي';
    const syncRes = syncScheduledTravelReminders(db, actor);
    let dispatchedCount = 0;
    let failedCount = 0;

    const shouldDispatch = options?.forceDispatch || settings.autoDispatchReminders;
    if (shouldDispatch) {
      const dueMessages = listDueTravelReminders(db);
      for (const msg of dueMessages) {
        try {
          const payload = JSON.parse(msg.payloadJson) as Record<string, string>;
          const result = await whatsAppProvider.sendTemplateMessage({
            recipientPhone: msg.recipientPhone,
            templateName: msg.templateName,
            payload,
          });
          markOutboxDispatchResult(db, msg.id, result);
          if (result.success) dispatchedCount += 1;
          else failedCount += 1;
        } catch (err) {
          markOutboxDispatchResult(db, msg.id, {
            success: false,
            error: err instanceof Error ? err.message : 'فشل الإرسال التلقائي',
          });
          failedCount += 1;
        }
      }

      if (dispatchedCount > 0) {
        recordAuditLog(db, {
          action: 'AUTO_DISPATCH_TRAVEL_REMINDERS',
          entityType: 'NOTIFICATION_OUTBOX',
          entityId: null,
          actorName: actor,
          details: `إرسال تلقائي لـ ${dispatchedCount} تذكير سفر عبر واتساب`,
        });
      }
    }

    return {
      ...syncRes,
      dispatchedCount,
      failedCount,
      queuedCount: syncRes.scheduledCount,
    };
  } finally {
    isReminderCycleRunning = false;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'local-sqlite-travel-erp' });
  });

  // Meta WhatsApp Cloud API Webhook (Verification + Company-Only AI Agent Dispatch)
  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
    const token = typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
    const challenge = typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '';

    if (mode !== 'subscribe' || !expectedToken || !token) {
      res.status(403).send('Forbidden');
      return;
    }
    const tokenBuf = Buffer.from(token, 'utf8');
    const expectedBuf = Buffer.from(expectedToken, 'utf8');
    if (tokenBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(tokenBuf, expectedBuf)) {
      res.status(403).send('Forbidden');
      return;
    }
    res.status(200).type('text/plain').send(challenge);
  });

  app.post('/api/whatsapp/webhook', async (req, res) => {
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
    if (!appSecret) {
      res.status(503).json({ error: 'WHATSAPP_APP_SECRET غير مضبوط في الخادم' });
      return;
    }

    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    const signatureHeader =
      typeof req.headers['x-hub-signature-256'] === 'string' ? req.headers['x-hub-signature-256'] : undefined;
    if (!rawBody || !verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret)) {
      res.status(401).json({ error: 'توقيع Meta Webhook غير صالح' });
      return;
    }

    const inboundMessages = extractIncomingWhatsAppTextMessages(req.body);
    for (const msg of inboundMessages) {
      const actorMatch = resolveStaffActorByPhone(db, msg.fromPhoneRaw);
      if (!actorMatch) {
        const displaySender = msg.fromPhoneE164 || msg.fromPhoneRaw;
        recordWhatsAppAgentLog(db, {
          waMessageId: msg.waMessageId,
          senderPhone: displaySender,
          matchedUserId: null,
          matchedUserName: null,
          matchedRole: null,
          channel: 'WEBHOOK',
          userMessage: msg.text,
          toolsExecuted: [],
          agentReply: 'تم تجاهل الرسالة — الرقم غير مصرح له ضمن موظفي الشركة.',
          status: 'UNAUTHORIZED',
        });
        recordAuditLog(db, {
          action: 'WHATSAPP_AGENT_UNAUTHORIZED',
          entityType: 'SYSTEM',
          entityId: null,
          actorName: displaySender,
          details: `محاولة إرسال أمر لوكيل الشركة من رقم غير مسجل: ${displaySender}`,
        });
        continue;
      }

      try {
        const result = await runCompanyWhatsAppAgent(db, {
          actor: actorMatch.user,
          senderPhone: actorMatch.phoneE164,
          message: msg.text,
          channel: 'WEBHOOK',
          waMessageId: msg.waMessageId,
        });
        await whatsAppProvider.sendTextMessage(actorMatch.phoneE164, result.reply);
      } catch (err) {
        const errText = err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة الطلب';
        await whatsAppProvider
          .sendTextMessage(actorMatch.phoneE164, `تعذر إتمام الطلب: ${errText}`)
          .catch(() => {});
      }
    }

    res.status(200).json({ ok: true, processedCount: inboundMessages.length });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus(db));
  });

  app.post('/api/auth/setup', (req, res) => {
    try {
      const status = getAuthStatus(db);
      if (status.configured) {
        res.status(409).json({ error: 'تم إعداد كلمة مرور الإدارة مسبقاً' });
        return;
      }

      const companyName = typeof req.body?.companyName === 'string' ? req.body.companyName.trim() : '';
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (passcode.length < 6) {
        res.status(400).json({ error: 'يجب أن تتكون كلمة المرور من 6 أحرف على الأقل' });
        return;
      }

      if (companyName) {
        setSetting(db, 'company_name', companyName);
      }
      const hashed = hashPassword(passcode);
      const insertResult = db
        .prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('admin_passcode_hash', ?)")
        .run(hashed);

      if (Number(insertResult.changes) === 0) {
        res.status(409).json({ error: 'تم إعداد كلمة المرور بالفعل' });
        return;
      }

      const adminUser = {
        ...DEFAULT_ADMIN_USER,
        tokenVersion: getAdminTokenVersion(db),
        uiPreferences: getUserUiPreferences(db, 0),
      };
      const token = createSessionToken(adminUser);
      res.status(201).json({ token, status: getAuthStatus(db), user: adminUser });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل إعداد النظام' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkLoginRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد محاولات الدخول المسموح بها، يرجى المحاولة لاحقاً' });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';

    // 1. Staff username + password login
    if (username) {
      if (!password) {
        res.status(400).json({ error: 'يرجى إدخال كلمة مرور الموظف' });
        return;
      }
      const user = verifyUserLogin(db, username, password);
      if (!user) {
        res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة أو الحساب معطّل' });
        return;
      }
      clearLoginRateLimit(clientIp);
      res.json({ token: createSessionToken(user), status: getAuthStatus(db), user });
      return;
    }

    // 2. Admin passcode login
    if (!passcode) {
      res.status(400).json({ error: 'يرجى إدخال كلمة المرور' });
      return;
    }

    const adminUser = {
      ...DEFAULT_ADMIN_USER,
      tokenVersion: getAdminTokenVersion(db),
      uiPreferences: getUserUiPreferences(db, 0),
    };

    const hashRow = db
      .prepare("SELECT value FROM app_settings WHERE key = 'admin_passcode_hash'")
      .get() as { value?: string } | undefined;

    if (!hashRow?.value) {
      res.status(400).json({ error: 'يرجى إتمام الإعداد الأولي للنظام أولاً' });
      return;
    }

    if (!verifyPasswordHash(passcode, hashRow.value)) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
      return;
    }

    clearLoginRateLimit(clientIp);
    res.json({ token: createSessionToken(adminUser), status: getAuthStatus(db), user: adminUser });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({ ok: true });
  });

  // Public Unauthenticated Read-Only Customer Self-Service Portal
  app.get('/api/public/portal/:token', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    try {
      const portal = getPublicBookingPortalByToken(db, String(req.params.token || ''));
      if (!portal) {
        res.status(404).json({ error: 'رابط متابعة الحجز غير موجود أو منتهي الصلاحية' });
        return;
      }
      res.json({ portal });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحميل بوابة المسافر' });
    }
  });

  app.get('/api/public/portal/:token/attachments/:attachmentId', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    try {
      const { attachment, filePath } = getPublicPortalAttachmentContent(
        db,
        String(req.params.token || ''),
        Number(req.params.attachmentId)
      );
      res.setHeader('Content-Type', attachment.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'تعذر تحميل المرفق' });
    }
  });

  // Public Phone-Verified Customer Loyalty & Account Mobile App (PWA)
  app.get('/api/public/customer/:token/manifest.webmanifest', (req, res) => {
    const cleanToken = String(req.params.token || '').trim();
    const meta = getCustomerPortalMetaByToken(db, cleanToken);
    const startUrl = cleanToken.length >= 20 ? `/?customer=${encodeURIComponent(cleanToken)}` : '/';
    const appTitle = meta ? `${meta.companyName} — بوابة العميل` : 'بوابة العميل والولاء';
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.json({
      id: startUrl,
      name: appTitle,
      short_name: 'حسابي',
      description: 'متابعة الحجوزات والذمم المالية ونقاط الولاء الخاصة بك.',
      theme_color: '#0f766e',
      background_color: '#0f172a',
      display: 'standalone',
      start_url: startUrl,
      scope: '/',
      icons: [
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  });

  app.get('/api/public/customer/:token/meta', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    const meta = getCustomerPortalMetaByToken(db, String(req.params.token || ''));
    if (!meta) {
      res.status(404).json({ error: 'رابط بوابة العميل غير موجود أو غير صالح' });
      return;
    }
    res.json({ meta });
  });

  function verifyCustomerCookieOriginOrHeader(req: express.Request): boolean {
    if (req.headers['x-requested-with'] !== 'HawanaCustomerApp') {
      return false;
    }
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (originHeader) {
      try {
        const originHost = new URL(originHeader).host;
        const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
          .split(',')[0]
          .trim();
        if (expectedHost && originHost !== expectedHost) {
          return false;
        }
      } catch {
        return false;
      }
    }
    return true;
  }

  function setCustomerDeviceCookie(res: express.Response, customerId: number, portalVersion: number) {
    const deviceToken = createCustomerDeviceCookieToken(customerId, portalVersion);
    res.cookie(CUSTOMER_DEVICE_COOKIE_NAME, deviceToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }

  function clearCustomerDeviceCookie(res: express.Response) {
    res.clearCookie(CUSTOMER_DEVICE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    });
  }

  // Unified Phone + WhatsApp OTP Customer App Endpoints (/?app=1)
  app.get('/api/public/customer-app/meta', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    res.json({ meta: getUnifiedCustomerAppMeta(db) });
  });

  app.post('/api/public/customer-app/request-otp', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkLoginRateLimit(clientIp) || !checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد محاولات إرسال الرمز، يرجى المحاولة بعد قليل' });
      return;
    }
    try {
      const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
      const result = await requestCustomerAppOtp(db, phone, whatsAppProvider);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرسال رمز التحقق' });
    }
  });

  app.post('/api/public/customer-app/verify-otp', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkLoginRateLimit(clientIp) || !checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد محاولات التحقق المسموح بها، يرجى المحاولة لاحقاً' });
      return;
    }
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const verified = verifyCustomerAppOtp(db, phone, code);
    if (!verified) {
      res.status(401).json({ error: 'رمز التحقق غير صحيح أو منتهي الصلاحية' });
      return;
    }
    clearLoginRateLimit(clientIp);
    const sessionToken = createCustomerSessionToken(verified.customerId, verified.portalVersion);
    const account = getAuthenticatedCustomerPortalAccount(
      db,
      verified.portalToken,
      verified.customerId,
      verified.portalVersion
    );
    if (!account) {
      res.status(404).json({ error: 'تعذر تحميل بيانات الحساب' });
      return;
    }
    if (req.body?.rememberDevice) {
      setCustomerDeviceCookie(res, verified.customerId, verified.portalVersion);
    }
    res.json({ portalToken: verified.portalToken, token: sessionToken, account });
  });

  app.post('/api/public/customer-app/resume', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها' });
      return;
    }
    if (!verifyCustomerCookieOriginOrHeader(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به' });
      return;
    }
    const rawCookie = readCookieFromRequest(req, CUSTOMER_DEVICE_COOKIE_NAME);
    const device = rawCookie ? verifyCustomerDeviceCookieToken(rawCookie) : null;
    if (!device) {
      res.status(401).json({ error: 'لا توجد جلسة محفوظة لهذا الجهاز' });
      return;
    }
    const portalToken = getCustomerPortalTokenBySession(db, device.customerId, device.portalVersion);
    if (!portalToken) {
      clearCustomerDeviceCookie(res);
      res.status(401).json({ error: 'تم تحديث صلاحية الرابط — يرجى إعادة تسجيل الدخول' });
      return;
    }
    const account = getAuthenticatedCustomerPortalAccount(
      db,
      portalToken,
      device.customerId,
      device.portalVersion
    );
    if (!account) {
      clearCustomerDeviceCookie(res);
      res.status(401).json({ error: 'تم تحديث صلاحية الرابط — يرجى إعادة تسجيل الدخول' });
      return;
    }
    const sessionToken = createCustomerSessionToken(device.customerId, device.portalVersion);
    res.json({ portalToken, token: sessionToken, account });
  });

  app.post('/api/public/customer-app/logout', (req, res) => {
    if (!verifyCustomerCookieOriginOrHeader(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به' });
      return;
    }
    clearCustomerDeviceCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/public/customer/:token/verify', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkLoginRateLimit(clientIp) || !checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد محاولات التحقق المسموح بها، يرجى المحاولة لاحقاً' });
      return;
    }
    const cleanToken = String(req.params.token || '').trim();
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    if (!phone.trim()) {
      res.status(400).json({ error: 'يرجى إدخال رقم الجوال المسجّل' });
      return;
    }
    const verified = verifyCustomerPortalPhone(db, cleanToken, phone);
    if (!verified) {
      res.status(401).json({ error: 'رقم الجوال غير مطابق للرقم المسجّل على هذا الحساب أو الرابط معطّل' });
      return;
    }
    clearLoginRateLimit(clientIp);
    const sessionToken = createCustomerSessionToken(verified.customerId, verified.portalVersion);
    const account = getAuthenticatedCustomerPortalAccount(
      db,
      cleanToken,
      verified.customerId,
      verified.portalVersion
    );
    if (!account) {
      res.status(404).json({ error: 'تعذر تحميل بيانات الحساب' });
      return;
    }
    if (req.body?.rememberDevice) {
      setCustomerDeviceCookie(res, verified.customerId, verified.portalVersion);
    }
    res.json({ token: sessionToken, account });
  });

  app.post('/api/public/customer/:token/resume', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها' });
      return;
    }
    if (!verifyCustomerCookieOriginOrHeader(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به' });
      return;
    }
    const rawCookie = readCookieFromRequest(req, CUSTOMER_DEVICE_COOKIE_NAME);
    const device = rawCookie ? verifyCustomerDeviceCookieToken(rawCookie) : null;
    if (!device) {
      res.status(401).json({ error: 'لا توجد جلسة محفوظة' });
      return;
    }
    const cleanToken = String(req.params.token || '').trim();
    const account = getAuthenticatedCustomerPortalAccount(
      db,
      cleanToken,
      device.customerId,
      device.portalVersion
    );
    if (!account) {
      clearCustomerDeviceCookie(res);
      res.status(401).json({ error: 'انتهت صلاحية الجلسة أو تم تغيير الرابط' });
      return;
    }
    const sessionToken = createCustomerSessionToken(device.customerId, device.portalVersion);
    res.json({ token: sessionToken, account });
  });

  app.post('/api/public/customer/:token/logout', (req, res) => {
    if (!verifyCustomerCookieOriginOrHeader(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به' });
      return;
    }
    clearCustomerDeviceCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/public/customer/:token/account', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تأكيد رقم الجوال أولاً للوصول إلى حسابك' });
      return;
    }
    const session = verifyCustomerSessionToken(authHeader.slice(7).trim());
    if (!session) {
      res.status(401).json({ error: 'انتهت جلسة الدخول — يرجى تأكيد رقم الجوال مجدداً' });
      return;
    }
    const account = getAuthenticatedCustomerPortalAccount(
      db,
      String(req.params.token || ''),
      session.customerId,
      session.portalVersion
    );
    if (!account) {
      res.status(401).json({ error: 'انتهت صلاحية الجلسة أو تم تعطيل الرابط' });
      return;
    }
    res.json({ account });
  });

  app.post('/api/public/customer/:token/redemption-request', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تأكيد رقم الجوال أولاً' });
      return;
    }
    const session = verifyCustomerSessionToken(authHeader.slice(7).trim());
    if (!session) {
      res.status(401).json({ error: 'انتهت جلسة الدخول — يرجى تأكيد رقم الجوال مجدداً' });
      return;
    }
    try {
      const requestItem = createCustomerRedemptionRequest(
        db,
        String(req.params.token || ''),
        session.customerId,
        session.portalVersion,
        {
          pointsRequested: Number(req.body?.pointsRequested),
          notes: req.body?.notes ? String(req.body.notes) : null,
        }
      );
      res.status(201).json({ request: requestItem });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرسال طلب استبدال النقاط' });
    }
  });

  app.post('/api/public/customer/:token/quote-request', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تأكيد رقم الجوال أولاً' });
      return;
    }
    const session = verifyCustomerSessionToken(authHeader.slice(7).trim());
    if (!session) {
      res.status(401).json({ error: 'انتهت جلسة الدخول — يرجى تأكيد رقم الجوال مجدداً' });
      return;
    }
    try {
      const quotation = createCustomerQuoteRequest(
        db,
        String(req.params.token || ''),
        session.customerId,
        session.portalVersion,
        {
          serviceType: req.body?.serviceType ? (String(req.body.serviceType) as BookingServiceType) : 'PACKAGE',
          destination: String(req.body?.destination || ''),
          travelDate: String(req.body?.travelDate || ''),
          returnDate: typeof req.body?.returnDate === 'string' ? req.body.returnDate : null,
          travelersCount: req.body?.travelersCount !== undefined ? Number(req.body.travelersCount) : 1,
          notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        }
      );
      res.status(201).json({ quotation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرسال طلب عرض السعر' });
    }
  });

  app.get('/api/public/customer/:token/attachments/:attachmentId', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkPortalRateLimit(clientIp)) {
      res.status(429).json({ error: 'تم تجاوز عدد الطلبات المسموح بها، يرجى المحاولة بعد قليل' });
      return;
    }
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تأكيد رقم الجوال أولاً' });
      return;
    }
    const session = verifyCustomerSessionToken(authHeader.slice(7).trim());
    if (!session) {
      res.status(401).json({ error: 'انتهت جلسة الدخول' });
      return;
    }
    try {
      const { attachment, filePath } = getCustomerPortalAttachment(
        db,
        String(req.params.token || ''),
        session.customerId,
        session.portalVersion,
        Number(req.params.attachmentId)
      );
      res.setHeader('Content-Type', attachment.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'تعذر تحميل المرفق' });
    }
  });

  const api = express.Router();
  api.use(requireAuth);

  api.get('/auth/me', (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser || DEFAULT_ADMIN_USER;
    res.json({
      user: {
        ...authUser,
        uiPreferences: getUserUiPreferences(db, authUser.userId),
      },
      status: getAuthStatus(db),
    });
  });

  api.patch('/auth/preferences', (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.authUser?.userId ?? 0;
      const preferences = updateUserUiPreferences(db, userId, req.body);
      res.json({ preferences });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ تفضيلات الواجهة' });
    }
  });

  api.post('/auth/change-password', (req: AuthenticatedRequest, res) => {
    try {
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      const updatedUser = changeSelfPassword(db, req.authUser || DEFAULT_ADMIN_USER, currentPassword, newPassword);
      const token = createSessionToken(updatedUser);
      res.json({
        user: {
          ...updatedUser,
          uiPreferences: getUserUiPreferences(db, updatedUser.userId),
        },
        token,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور' });
    }
  });

  api.get('/dashboard', (req: AuthenticatedRequest, res) => {
    const partyIdParam = req.query.partyId ? Number(req.query.partyId) : undefined;
    const closingDateParam = typeof req.query.closingDate === 'string' ? req.query.closingDate : undefined;
    const fromDateParam = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
    const toDateParam = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
    const rawDash = {
      ...getDashboardAndReports(db, partyIdParam, closingDateParam, fromDateParam, toDateParam),
      settings: getAppSettings(db),
    };
    const role: UserRole = req.authUser?.role || 'ADMIN';
    const userId = req.authUser?.userId || 0;
    res.json(sanitizeDashboardForRole(rawDash, role, userId, rawDash.settings));
  });

  // Bookings & Travel Reservations API
  api.get('/bookings', (req: AuthenticatedRequest, res) => {
    const settings = getAppSettings(db);
    const role: UserRole = req.authUser?.role || 'ADMIN';
    const userId = req.authUser?.userId || 0;
    const bookings = filterAndSanitizeBookingsForUser(listBookings(db), role, userId, settings);
    res.json({ bookings });
  });

  api.get('/bookings/:id', (req: AuthenticatedRequest, res) => {
    const booking = getBookingById(db, Number(req.params.id));
    if (!booking) {
      res.status(404).json({ error: 'الحجز غير موجود' });
      return;
    }
    const settings = getAppSettings(db);
    const role: UserRole = req.authUser?.role || 'ADMIN';
    const userId = req.authUser?.userId || 0;
    const [sanitized] = filterAndSanitizeBookingsForUser([booking], role, userId, settings);
    if (!sanitized) {
      res.status(403).json({ error: 'لا تملك صلاحية الاطلاع على هذا الحجز' });
      return;
    }
    res.json({ booking: sanitized });
  });

  api.post('/bookings', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const effectiveAgentUserId =
        req.authUser?.role === 'AGENT'
          ? req.authUser.userId
          : req.body?.agentUserId
            ? Number(req.body.agentUserId)
            : null;
      const booking = createBooking(db, {
        serviceType: String(req.body?.serviceType || 'FLIGHT') as BookingServiceType,
        customerId: req.body?.customerId ? Number(req.body.customerId) : null,
        customerName: typeof req.body?.customerName === 'string' ? req.body.customerName : null,
        customerPhoneE164: typeof req.body?.customerPhoneE164 === 'string' ? req.body.customerPhoneE164 : null,
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        agentUserId: effectiveAgentUserId,
        title: String(req.body?.title || ''),
        destination: String(req.body?.destination || ''),
        travelDate: String(req.body?.travelDate || new Date().toISOString().slice(0, 10)),
        returnDate: req.body?.returnDate ? String(req.body.returnDate) : null,
        pnrReference: req.body?.pnrReference ? String(req.body.pnrReference) : null,
        carrierOrHotel: req.body?.carrierOrHotel ? String(req.body.carrierOrHotel) : null,
        serviceDetails: req.body?.serviceDetails && typeof req.body.serviceDetails === 'object' ? req.body.serviceDetails : null,
        serviceItems: Array.isArray(req.body?.serviceItems) ? req.body.serviceItems : undefined,
        costCurrency: typeof req.body?.costCurrency === 'string' ? req.body.costCurrency : undefined,
        exchangeRate: req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : 1,
        costForeignMinor: req.body?.costForeignMinor !== undefined ? Number(req.body.costForeignMinor) : 0,
        costMinor: Number(req.body?.costMinor || 0),
        sellingCurrency: typeof req.body?.sellingCurrency === 'string' ? req.body.sellingCurrency : undefined,
        sellingExchangeRate: req.body?.sellingExchangeRate !== undefined ? Number(req.body.sellingExchangeRate) : undefined,
        sellingForeignMinor: req.body?.sellingForeignMinor !== undefined ? Number(req.body.sellingForeignMinor) : undefined,
        sellingMinor: Number(req.body?.sellingMinor || 0),
        taxRatePercent: Number(req.body?.taxRatePercent ?? 15),
        taxMode: req.body?.taxMode === 'PROFIT_MARGIN' ? ('PROFIT_MARGIN' as BookingTaxMode) : 'FULL_SELLING',
        paxPricing: req.body?.paxPricing && typeof req.body.paxPricing === 'object' ? (req.body.paxPricing as BookingPaxPricing) : null,
        groupTourId: req.body?.groupTourId ? Number(req.body.groupTourId) : null,
        allotmentId: req.body?.allotmentId ? Number(req.body.allotmentId) : null,
        allotmentUnits: req.body?.allotmentUnits !== undefined ? Number(req.body.allotmentUnits) : undefined,
        roomLabel: req.body?.roomLabel ? String(req.body.roomLabel) : null,
        roomType: req.body?.roomType ? (String(req.body.roomType) as GroupRoomType) : null,
        confirmImmediately: Boolean(req.body?.confirmImmediately),
        queueWhatsApp: Boolean(req.body?.queueWhatsApp),
        timeLimitDate: req.body?.timeLimitDate ? String(req.body.timeLimitDate) : null,
        notes: req.body?.notes ? String(req.body.notes) : null,
        customerNotes: req.body?.customerNotes ? String(req.body.customerNotes) : null,
        allowCreditOverride: req.authUser?.role === 'ADMIN' && Boolean(req.body?.allowCreditOverride),
        passengers: Array.isArray(req.body?.passengers) ? req.body.passengers : [],
        actorName: getActorName(req),
      });
      res.status(201).json({ booking });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء الحجز' });
    }
  });

  api.patch('/bookings/:id', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const booking = updateBooking(db, bookingId, {
        serviceType: req.body?.serviceType ? (String(req.body.serviceType) as BookingServiceType) : undefined,
        customerId: req.body?.customerId !== undefined ? (req.body.customerId ? Number(req.body.customerId) : null) : undefined,
        customerName: typeof req.body?.customerName === 'string' ? req.body.customerName : undefined,
        customerPhoneE164: typeof req.body?.customerPhoneE164 === 'string' ? req.body.customerPhoneE164 : undefined,
        supplierId: req.body?.supplierId !== undefined ? (req.body.supplierId ? Number(req.body.supplierId) : null) : undefined,
        agentUserId:
          req.authUser?.role === 'AGENT'
            ? undefined
            : req.body?.agentUserId !== undefined
              ? req.body.agentUserId
                ? Number(req.body.agentUserId)
                : null
              : undefined,
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        destination: typeof req.body?.destination === 'string' ? req.body.destination : undefined,
        travelDate: typeof req.body?.travelDate === 'string' ? req.body.travelDate : undefined,
        returnDate: req.body?.returnDate !== undefined ? (req.body.returnDate ? String(req.body.returnDate) : null) : undefined,
        pnrReference: req.body?.pnrReference !== undefined ? (req.body.pnrReference ? String(req.body.pnrReference) : null) : undefined,
        carrierOrHotel: req.body?.carrierOrHotel !== undefined ? (req.body.carrierOrHotel ? String(req.body.carrierOrHotel) : null) : undefined,
        serviceDetails: req.body?.serviceDetails && typeof req.body.serviceDetails === 'object' ? req.body.serviceDetails : undefined,
        serviceItems: Array.isArray(req.body?.serviceItems) ? req.body.serviceItems : undefined,
        costCurrency: typeof req.body?.costCurrency === 'string' ? req.body.costCurrency : undefined,
        exchangeRate: req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : undefined,
        costForeignMinor: req.body?.costForeignMinor !== undefined ? Number(req.body.costForeignMinor) : undefined,
        costMinor: req.body?.costMinor !== undefined ? Number(req.body.costMinor) : undefined,
        sellingCurrency: typeof req.body?.sellingCurrency === 'string' ? req.body.sellingCurrency : undefined,
        sellingExchangeRate: req.body?.sellingExchangeRate !== undefined ? Number(req.body.sellingExchangeRate) : undefined,
        sellingForeignMinor: req.body?.sellingForeignMinor !== undefined ? Number(req.body.sellingForeignMinor) : undefined,
        sellingMinor: req.body?.sellingMinor !== undefined ? Number(req.body.sellingMinor) : undefined,
        taxRatePercent: req.body?.taxRatePercent !== undefined ? Number(req.body.taxRatePercent) : undefined,
        taxMode: req.body?.taxMode === 'PROFIT_MARGIN' ? ('PROFIT_MARGIN' as BookingTaxMode) : req.body?.taxMode === 'FULL_SELLING' ? 'FULL_SELLING' : undefined,
        paxPricing: req.body?.paxPricing !== undefined ? (req.body.paxPricing as BookingPaxPricing | null) : undefined,
        groupTourId: req.body?.groupTourId !== undefined ? (req.body.groupTourId ? Number(req.body.groupTourId) : null) : undefined,
        roomLabel: req.body?.roomLabel !== undefined ? (req.body.roomLabel ? String(req.body.roomLabel) : null) : undefined,
        roomType: req.body?.roomType !== undefined ? (req.body.roomType ? (String(req.body.roomType) as GroupRoomType) : null) : undefined,
        timeLimitDate: req.body?.timeLimitDate !== undefined ? (req.body.timeLimitDate ? String(req.body.timeLimitDate) : null) : undefined,
        notes: req.body?.notes !== undefined ? (req.body.notes ? String(req.body.notes) : null) : undefined,
        customerNotes: req.body?.customerNotes !== undefined ? (req.body.customerNotes ? String(req.body.customerNotes) : null) : undefined,
        passengers: Array.isArray(req.body?.passengers) ? req.body.passengers : undefined,
        actorName: getActorName(req),
      });
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تعديل الحجز');
    }
  });

  api.post('/bookings/:id/portal-token', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const out = getOrCreateBookingPortalToken(db, bookingId, {
        actorName: getActorName(req),
        regenerate: Boolean(req.body?.regenerate),
      });
      res.json(out);
    } catch (err) {
      sendRouteError(res, err, 'تعذر توليد رابط متابعة العميل');
    }
  });

  api.post('/bookings/:id/portal-token/revoke', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const out = revokeBookingPortalToken(db, bookingId, getActorName(req));
      res.json(out);
    } catch (err) {
      sendRouteError(res, err, 'تعذر تعطيل رابط بوابة المسافر');
    }
  });

  api.post('/bookings/:id/confirm', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const booking = confirmBooking(
        db,
        bookingId,
        req.body?.queueWhatsApp !== false,
        getActorName(req),
        req.authUser?.role === 'ADMIN' && Boolean(req.body?.allowCreditOverride)
      );
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر اعتماد الحجز');
    }
  });

  api.post('/bookings/:id/complete', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const booking = completeBooking(db, bookingId, getActorName(req));
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر إتمام الحجز');
    }
  });

  api.post('/bookings/:id/cancel', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      const existing = assertBookingAccess(req, bookingId);
      const settings = getAppSettings(db);
      const penaltyMinor = req.body?.penaltyMinor !== undefined ? Number(req.body.penaltyMinor) : 0;
      const refundMinor = req.body?.refundMinor !== undefined ? Number(req.body.refundMinor) : 0;
      const refundAccountCode = typeof req.body?.refundAccountCode === 'string' ? req.body.refundAccountCode : '1102';
      const needsApproval =
        req.authUser?.role === 'AGENT' ||
        (req.authUser?.role !== 'ADMIN' &&
          Boolean(settings.requireApprovalForPostedCancel) &&
          (existing.status === 'CONFIRMED' || existing.status === 'COMPLETED'));

      if (needsApproval) {
        const reason =
          (typeof req.body?.reason === 'string' && req.body.reason.trim()) ||
          `طلب إلغاء الحجز ${existing.bookingNumber} (${existing.customerName || 'عميل'})`;
        const approval = createApprovalRequest(db, {
          requestType: 'BOOKING_CANCEL',
          entityType: 'BOOKING',
          entityId: bookingId,
          requestedByUserId: req.authUser?.userId ?? null,
          requestedByName: getActorName(req),
          amountMinor: existing.totalSellingMinor,
          reason,
          payload: { penaltyMinor, refundMinor, refundAccountCode },
        });
        res.status(202).json({ approvalRequired: true, approval });
        return;
      }

      const booking = cancelBooking(db, bookingId, getActorName(req), {
        penaltyMinor,
        refundMinor,
        refundAccountCode,
      });
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر إلغاء الحجز');
    }
  });

  api.post('/bookings/:id/pay', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const booking = recordBookingPayment(db, bookingId, {
        direction: req.body?.direction === 'SUPPLIER_PAYMENT' ? 'SUPPLIER_PAYMENT' : 'CUSTOMER_RECEIPT',
        paymentAccountCode: String(req.body?.paymentAccountCode || '1102'),
        amountMinor: Number(req.body?.amountMinor || 0),
        voucherDate: String(req.body?.voucherDate || new Date().toISOString().slice(0, 10)),
        currencyCode: typeof req.body?.currencyCode === 'string' ? req.body.currencyCode : undefined,
        exchangeRate: req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : undefined,
        foreignAmountMinor: req.body?.foreignAmountMinor !== undefined ? Number(req.body.foreignAmountMinor) : undefined,
        bookedEquivalentMinor: req.body?.bookedEquivalentMinor !== undefined ? Number(req.body.bookedEquivalentMinor) : undefined,
        gatewayFeeMinor: req.body?.gatewayFeeMinor !== undefined ? Number(req.body.gatewayFeeMinor) : undefined,
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        serviceItemId: req.body?.serviceItemId ? Number(req.body.serviceItemId) : null,
        notes: req.body?.notes ? String(req.body.notes) : null,
        queueWhatsApp: Boolean(req.body?.queueWhatsApp),
        actorName: getActorName(req),
      });
      res.status(201).json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تسجيل الدفعة المالية');
    }
  });

  api.post('/bookings/:id/invoice', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const invoice = issueInvoiceFromBooking(db, bookingId, getActorName(req));
      res.status(201).json({ invoice });
    } catch (err) {
      sendRouteError(res, err, 'تعذر إصدار الفاتورة الضريبية للحجز');
    }
  });

  api.patch('/bookings/:id/visa-stage', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const booking = updateBookingVisaStage(
        db,
        bookingId,
        String(req.body?.visaStage || '') as VisaStage,
        Boolean(req.body?.queueWhatsApp),
        getActorName(req)
      );
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تحديث مرحلة التأشيرة');
    }
  });

  api.patch('/bookings/:id/visa-docs', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const booking = updateBookingPassengersVisaDocs(db, bookingId, items, getActorName(req));
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تحديث قائمة مستندات التأشيرة');
    }
  });

  api.post('/bookings/:id/whatsapp-itinerary', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const out = queueBookingItineraryWhatsApp(db, bookingId, getActorName(req));
      res.status(201).json(out);
    } catch (err) {
      sendRouteError(res, err, 'تعذر إرسال برنامج الرحلة بالواتساب');
    }
  });

  api.post('/bookings/:id/credit-note', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const amountMinor = Number(req.body?.amountMinor || 0);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : null;
      const settings = getAppSettings(db);
      const needsApproval =
        req.authUser?.role === 'AGENT' ||
        (req.authUser?.role !== 'ADMIN' && Boolean(settings.requireApprovalForPostedCancel));

      if (needsApproval) {
        const approval = createApprovalRequest(db, {
          requestType: 'CREDIT_NOTE',
          entityType: 'BOOKING',
          entityId: bookingId,
          requestedByUserId: req.authUser?.userId ?? null,
          requestedByName: getActorName(req),
          amountMinor,
          reason: reason || `طلب إشعار دائن للحجز #${bookingId}`,
          payload: { amountMinor, reason },
        });
        res.status(202).json({ approvalRequired: true, approval });
        return;
      }

      const invoice = issueBookingCreditNote(db, bookingId, {
        amountMinor,
        reason,
        actorName: getActorName(req),
      });
      res.status(201).json({ invoice });
    } catch (err) {
      sendRouteError(res, err, 'تعذر إصدار الإشعار الدائن');
    }
  });

  // Quotations & Package Templates API
  api.get('/quotations', (req: AuthenticatedRequest, res) => {
    const settings = getAppSettings(db);
    const role: UserRole = req.authUser?.role || 'ADMIN';
    const userId = req.authUser?.userId || 0;
    res.json({ quotations: filterQuotationsForUser(listQuotations(db), role, userId, settings) });
  });

  api.post('/quotations', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const effectiveAgentUserId =
        req.authUser?.role === 'AGENT'
          ? req.authUser.userId
          : req.body?.agentUserId
            ? Number(req.body.agentUserId)
            : null;
      const quotation = createQuotation(db, {
        customerId: req.body?.customerId ? Number(req.body.customerId) : null,
        customerName: String(req.body?.customerName || ''),
        customerPhoneE164: typeof req.body?.customerPhoneE164 === 'string' ? req.body.customerPhoneE164 : null,
        agentUserId: effectiveAgentUserId,
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        validUntil: typeof req.body?.validUntil === 'string' ? req.body.validUntil : null,
        sellingCurrency: typeof req.body?.sellingCurrency === 'string' ? req.body.sellingCurrency : undefined,
        sellingExchangeRate: req.body?.sellingExchangeRate !== undefined ? Number(req.body.sellingExchangeRate) : undefined,
        taxRatePercent: req.body?.taxRatePercent !== undefined ? Number(req.body.taxRatePercent) : undefined,
        serviceItems: Array.isArray(req.body?.serviceItems) ? req.body.serviceItems : [],
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ quotation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ عرض السعر' });
    }
  });

  api.patch('/quotations/:id/status', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const quotation = updateQuotationStatus(
        db,
        Number(req.params.id),
        String(req.body?.status || '') as QuotationStatus,
        getActorName(req)
      );
      res.json({ quotation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة عرض السعر' });
    }
  });

  api.post('/quotations/:id/convert', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const result = convertQuotationToBooking(db, Number(req.params.id), {
        queueWhatsApp: req.body?.queueWhatsApp !== false,
        actorName: getActorName(req),
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحويل عرض السعر لحجز' });
    }
  });

  api.get('/package-templates', (_req, res) => {
    res.json({ templates: listPackageTemplates(db) });
  });

  api.post('/package-templates', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const template = createPackageTemplate(db, {
        name: String(req.body?.name || ''),
        description: typeof req.body?.description === 'string' ? req.body.description : null,
        defaultDestination: String(req.body?.defaultDestination || ''),
        defaultNights: req.body?.defaultNights !== undefined ? Number(req.body.defaultNights) : 3,
        sellingCurrency: typeof req.body?.sellingCurrency === 'string' ? (req.body.sellingCurrency as 'USD' | 'IQD') : 'USD',
        serviceItems: Array.isArray(req.body?.serviceItems) ? req.body.serviceItems : [],
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ template });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ قالب الباقة' });
    }
  });

  api.delete('/package-templates/:id', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      deletePackageTemplate(db, Number(req.params.id), getActorName(req));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حذف قالب الباقة' });
    }
  });

  api.post('/bookings/:id/attachments', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      assertBookingAccess(req, bookingId);
      const attachment = addBookingAttachment(
        db,
        bookingId,
        {
          fileName: String(req.body?.fileName || ''),
          mimeType: String(req.body?.mimeType || ''),
          contentBase64: String(req.body?.contentBase64 || ''),
          isCustomerVisible: Boolean(req.body?.isCustomerVisible),
        },
        getActorName(req)
      );
      res.status(201).json({ attachment });
    } catch (err) {
      sendRouteError(res, err, 'تعذر رفع المرفق');
    }
  });

  api.get('/attachments/:id', (req: AuthenticatedRequest, res) => {
    try {
      const { attachment, filePath } = getBookingAttachmentContent(db, Number(req.params.id));
      assertBookingAccess(req, attachment.bookingId);
      res.setHeader('Content-Type', attachment.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
      const stream = fs.createReadStream(filePath);
      stream.pipe(res);
    } catch (err) {
      if (err instanceof AccessError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(404).json({ error: err instanceof Error ? err.message : 'تعذر تحميل المرفق' });
    }
  });

  api.patch('/attachments/:id/visibility', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const attachmentId = Number(req.params.id);
      const { attachment: existing } = getBookingAttachmentContent(db, attachmentId);
      assertBookingAccess(req, existing.bookingId);
      const attachment = toggleBookingAttachmentVisibility(
        db,
        attachmentId,
        Boolean(req.body?.isCustomerVisible),
        getActorName(req)
      );
      res.json({ attachment });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تحديث صلاحية عرض المرفق');
    }
  });

  api.delete('/attachments/:id', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const attachmentId = Number(req.params.id);
      const { attachment } = getBookingAttachmentContent(db, attachmentId);
      assertBookingAccess(req, attachment.bookingId);
      deleteBookingAttachment(db, attachmentId, getActorName(req));
      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'تعذر حذف المرفق');
    }
  });

  api.post('/alerts/queue-reminders', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    try {
      const result = await runAutoTravelReminderCycle({
        forceSchedule: true,
        forceDispatch: false,
        actorName: getActorName(req),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر جدولة تذكيرات السفر' });
    }
  });

  api.post('/alerts/:bookingId/whatsapp', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.params.bookingId);
      assertBookingAccess(req, bookingId);
      const kindRaw = String(req.body?.kind || 'PAYMENT_DUE');
      const kind =
        kindRaw === 'PASSPORT_EXPIRY' || kindRaw === 'TIME_LIMIT' ? kindRaw : 'PAYMENT_DUE';
      const out = queueBookingAlertWhatsApp(db, bookingId, kind, getActorName(req));
      res.status(201).json(out);
    } catch (err) {
      sendRouteError(res, err, 'تعذر إرسال تنبيه الواتساب');
    }
  });

  api.get('/accounts', (_req, res) => {
    res.json({ accounts: listAccounts(db) });
  });

  api.post('/accounts', requireRole('ACCOUNTANT', 'ADMIN'), (req, res) => {
    try {
      const account = createAccount(db, {
        code: String(req.body?.code || ''),
        name: String(req.body?.name || ''),
        accountType: String(req.body?.accountType || '') as AccountType,
        parentId: req.body?.parentId ? Number(req.body.parentId) : null,
      });
      res.status(201).json({ account });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء الحساب' });
    }
  });

  api.get('/parties', (_req, res) => {
    res.json({ parties: listParties(db) });
  });

  api.post('/parties', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req, res) => {
    try {
      const party = createParty(db, {
        partyType: String(req.body?.partyType || 'CUSTOMER') as PartyType,
        name: String(req.body?.name || ''),
        phoneE164: req.body?.phoneE164 ? String(req.body.phoneE164) : null,
        whatsappOptIn: Boolean(req.body?.whatsappOptIn),
        taxNumber: req.body?.taxNumber ? String(req.body.taxNumber) : null,
        creditLimitMinor: req.body?.creditLimitMinor !== undefined ? Number(req.body.creditLimitMinor) : 0,
        paymentTermsDays: req.body?.paymentTermsDays !== undefined ? Number(req.body.paymentTermsDays) : 0,
        notes: req.body?.notes ? String(req.body.notes) : null,
      });
      res.status(201).json({ party });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إضافة العميل/المورد' });
    }
  });

  api.get('/travelers', (req, res) => {
    const customerId = req.query.customerId ? Number(req.query.customerId) : undefined;
    res.json({ travelers: listTravelers(db, customerId) });
  });

  api.patch('/parties/:id', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const party = updateParty(
        db,
        Number(req.params.id),
        {
          partyType: req.body?.partyType ? (String(req.body.partyType) as PartyType) : undefined,
          name: String(req.body?.name || ''),
          phoneE164: req.body?.phoneE164 !== undefined ? (req.body.phoneE164 ? String(req.body.phoneE164) : null) : undefined,
          whatsappOptIn: req.body?.whatsappOptIn !== undefined ? Boolean(req.body.whatsappOptIn) : undefined,
          taxNumber: req.body?.taxNumber !== undefined ? (req.body.taxNumber ? String(req.body.taxNumber) : null) : undefined,
          creditLimitMinor: req.body?.creditLimitMinor !== undefined ? Number(req.body.creditLimitMinor) : undefined,
          paymentTermsDays: req.body?.paymentTermsDays !== undefined ? Number(req.body.paymentTermsDays) : undefined,
          notes: req.body?.notes !== undefined ? (req.body.notes ? String(req.body.notes) : null) : undefined,
        },
        getActorName(req)
      );
      res.json({ party });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تعديل بيانات الطرف' });
    }
  });

  api.patch('/parties/:id/whatsapp', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req, res) => {
    try {
      const party = updatePartyWhatsApp(db, Number(req.params.id), {
        phoneE164: req.body?.phoneE164 ? String(req.body.phoneE164) : null,
        whatsappOptIn: Boolean(req.body?.whatsappOptIn),
      });
      res.json({ party });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث بيانات الواتساب' });
    }
  });

  api.get('/invoices', (_req, res) => {
    res.json({ invoices: listInvoices(db) });
  });

  api.get('/invoices/:id', (req, res) => {
    const invoice = getInvoiceById(db, Number(req.params.id));
    if (!invoice) {
      res.status(404).json({ error: 'الفاتورة غير موجودة' });
      return;
    }
    res.json({ invoice });
  });

  api.post('/invoices', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const settings = getAppSettings(db);
      const maxPct = settings.maxAgentDiscountPercent ?? 15;
      let highestDiscountPct = 0;
      let totalDiscountMinor = 0;
      for (const it of items) {
        const gross = Math.round(Number(it?.quantity || 0) * Number(it?.unitPriceMinor || 0));
        const disc = Number(it?.discountMinor || 0);
        totalDiscountMinor += disc;
        if (gross > 0 && disc > 0) {
          highestDiscountPct = Math.max(highestDiscountPct, (disc / gross) * 100);
        }
      }

      if (req.authUser?.role !== 'ADMIN' && highestDiscountPct > maxPct) {
        const approval = createApprovalRequest(db, {
          requestType: 'HIGH_DISCOUNT',
          entityType: 'INVOICE',
          entityId: req.body?.bookingId ? Number(req.body.bookingId) : null,
          requestedByUserId: req.authUser?.userId ?? null,
          requestedByName: getActorName(req),
          amountMinor: totalDiscountMinor,
          reason: `خصم فاتورة بنسبة ${highestDiscountPct.toFixed(1)}% يتجاوز الحد المسموح (${maxPct}%)`,
          payload: {
            invoiceType: String(req.body?.invoiceType || 'SALE'),
            paymentMethod: String(req.body?.paymentMethod || 'CASH'),
            partyId: Number(req.body?.partyId),
            bookingId: req.body?.bookingId ? Number(req.body.bookingId) : null,
            invoiceDate: String(req.body?.invoiceDate || new Date().toISOString().slice(0, 10)),
            dueDate: req.body?.dueDate ? String(req.body.dueDate) : null,
            currencyCode: typeof req.body?.currencyCode === 'string' ? req.body.currencyCode : undefined,
            exchangeRate: req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : undefined,
            notes: req.body?.notes ? String(req.body.notes) : null,
            queueWhatsApp: Boolean(req.body?.queueWhatsApp),
            items,
          },
        });
        res.status(202).json({ approvalRequired: true, approval });
        return;
      }

      const invoice = createInvoice(db, {
        invoiceType: String(req.body?.invoiceType || 'SALE') as InvoiceType,
        paymentMethod: String(req.body?.paymentMethod || 'CASH') as PaymentMethod,
        partyId: Number(req.body?.partyId),
        bookingId: req.body?.bookingId ? Number(req.body.bookingId) : null,
        invoiceDate: String(req.body?.invoiceDate || new Date().toISOString().slice(0, 10)),
        dueDate: req.body?.dueDate ? String(req.body.dueDate) : null,
        currencyCode: typeof req.body?.currencyCode === 'string' ? req.body.currencyCode : undefined,
        exchangeRate: req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : undefined,
        notes: req.body?.notes ? String(req.body.notes) : null,
        queueWhatsApp: Boolean(req.body?.queueWhatsApp),
        allowCreditOverride: req.authUser?.role === 'ADMIN' && Boolean(req.body?.allowCreditOverride),
        items,
        actorName: getActorName(req),
      });
      res.status(201).json({ invoice });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الفاتورة' });
    }
  });

  api.post('/invoices/whatsapp-overdue-reminders', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const result = queueAllOverdueInvoicesWhatsApp(db, getActorName(req));
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر جدولة تذكيرات الفواتير المتأخرة' });
    }
  });

  api.post('/invoices/:id/whatsapp-reminder', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const out = queueInvoiceOverdueWhatsApp(db, Number(req.params.id), getActorName(req));
      res.status(201).json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر جدولة تذكير الفاتورة المتأخرة' });
    }
  });

  api.post('/invoices/:id/cancel', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const invoice = cancelInvoice(db, Number(req.params.id), getActorName(req));
      res.json({ invoice });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إلغاء الفاتورة' });
    }
  });

  api.get('/vouchers', requireRole('ACCOUNTANT', 'ADMIN', 'VIEWER'), (_req, res) => {
    res.json({ vouchers: listVouchers(db) });
  });

  api.post('/vouchers', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const voucher = createVoucher(db, {
        voucherType: String(req.body?.voucherType || 'RECEIPT') as VoucherType,
        paymentAccountCode: String(req.body?.paymentAccountCode || '1101'),
        partyId: Number(req.body?.partyId),
        bookingId: req.body?.bookingId ? Number(req.body.bookingId) : null,
        serviceItemId: req.body?.serviceItemId ? Number(req.body.serviceItemId) : null,
        voucherDate: String(req.body?.voucherDate || new Date().toISOString().slice(0, 10)),
        currencyCode: typeof req.body?.currencyCode === 'string' ? req.body.currencyCode : undefined,
        exchangeRate: req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : undefined,
        foreignAmountMinor: req.body?.foreignAmountMinor !== undefined ? Number(req.body.foreignAmountMinor) : undefined,
        amountMinor: Number(req.body?.amountMinor || 0),
        bookedEquivalentMinor: req.body?.bookedEquivalentMinor !== undefined ? Number(req.body.bookedEquivalentMinor) : undefined,
        gatewayFeeMinor: req.body?.gatewayFeeMinor !== undefined ? Number(req.body.gatewayFeeMinor) : undefined,
        notes: req.body?.notes ? String(req.body.notes) : null,
        queueWhatsApp: Boolean(req.body?.queueWhatsApp),
        actorName: getActorName(req),
      });
      res.status(201).json({ voucher });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ السند' });
    }
  });

  api.get('/journals', requireRole('ACCOUNTANT', 'ADMIN', 'VIEWER'), (_req, res) => {
    res.json({ journals: listJournalEntries(db) });
  });

  api.post('/journals', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const entry = createManualJournalEntry(db, {
        entryDate: String(req.body?.entryDate || new Date().toISOString().slice(0, 10)),
        description: String(req.body?.description || ''),
        lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
        actorName: getActorName(req),
      });
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر ترحيل القيد' });
    }
  });

  api.post('/journals/:id/reverse', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const entry = reverseJournalEntry(db, Number(req.params.id), getActorName(req));
      res.status(201).json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر عكس القيد' });
    }
  });

  // Operating Expenses, Commission Payouts, Bank Reconciliation, and Sales Targets
  api.get('/expenses', requireRole('ACCOUNTANT', 'ADMIN'), (_req, res) => {
    res.json({ expenses: listOperatingExpenses(db) });
  });

  api.post('/expenses', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const settings = getAppSettings(db);
      const baseCurrency = isValidSellingCurrency(settings.currencyCode) ? settings.currencyCode : 'USD';
      const currencyCode = typeof req.body?.currencyCode === 'string' ? req.body.currencyCode : baseCurrency;
      const exchangeRate = req.body?.exchangeRate !== undefined ? Number(req.body.exchangeRate) : 1;
      const enteredAmountMinor = Number(req.body?.amountMinor || 0);
      const foreignAmountMinor =
        req.body?.foreignAmountMinor !== undefined ? Number(req.body.foreignAmountMinor) : enteredAmountMinor;
      const baseAmountMinor =
        currencyCode.toUpperCase() === baseCurrency
          ? enteredAmountMinor
          : convertForeignToBaseMinor(foreignAmountMinor, exchangeRate);

      const thresholdMinor = settings.highExpenseApprovalMinor ?? 200000;
      if (req.authUser?.role !== 'ADMIN' && thresholdMinor > 0 && baseAmountMinor > thresholdMinor) {
        const approval = createApprovalRequest(db, {
          requestType: 'HIGH_OPEX',
          entityType: 'OPERATING_EXPENSE',
          entityId: null,
          requestedByUserId: req.authUser?.userId ?? null,
          requestedByName: getActorName(req),
          amountMinor: baseAmountMinor,
          reason: `مصروف تشغيلي (${String(req.body?.category || 'مصروف')}) يتجاوز حد الموافقة الإدارية: ${String(req.body?.description || '')}`,
          payload: {
            expenseDate: String(req.body?.expenseDate || new Date().toISOString().slice(0, 10)),
            category: String(req.body?.category || 'مصروف تشغيلي'),
            expenseAccountCode: String(req.body?.expenseAccountCode || '5202'),
            paymentAccountCode: String(req.body?.paymentAccountCode || '1102'),
            vendorName: typeof req.body?.vendorName === 'string' ? req.body.vendorName : null,
            currencyCode,
            exchangeRate,
            foreignAmountMinor,
            amountMinor: baseAmountMinor,
            description: String(req.body?.description || ''),
          },
        });
        res.status(202).json({ approvalRequired: true, approval });
        return;
      }

      const expense = createOperatingExpense(db, {
        expenseDate: String(req.body?.expenseDate || new Date().toISOString().slice(0, 10)),
        category: String(req.body?.category || 'مصروف تشغيلي'),
        expenseAccountCode: String(req.body?.expenseAccountCode || '5202'),
        paymentAccountCode: String(req.body?.paymentAccountCode || '1102'),
        vendorName: typeof req.body?.vendorName === 'string' ? req.body.vendorName : null,
        currencyCode,
        exchangeRate,
        foreignAmountMinor,
        amountMinor: enteredAmountMinor,
        description: String(req.body?.description || ''),
        actorName: getActorName(req),
      });
      res.status(201).json({ expense });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل المصروف التشغيلي' });
    }
  });

  api.get('/commissions/payouts', requireRole('ACCOUNTANT', 'ADMIN'), (_req, res) => {
    res.json({ payouts: listCommissionPayouts(db) });
  });

  api.post('/commissions/payout', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const payout = createCommissionPayout(db, {
        userId: Number(req.body?.userId),
        amountMinor: Number(req.body?.amountMinor || 0),
        paymentAccountCode: String(req.body?.paymentAccountCode || '1102'),
        payoutDate: String(req.body?.payoutDate || new Date().toISOString().slice(0, 10)),
        periodMonth: typeof req.body?.periodMonth === 'string' ? req.body.periodMonth : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ payout });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر صرف العمولة' });
    }
  });

  api.get('/reconciliation', requireRole('ACCOUNTANT', 'ADMIN'), (req, res) => {
    try {
      const accountCode = typeof req.query.accountCode === 'string' ? req.query.accountCode : '1102';
      res.json({ reconciliation: getBankReconciliation(db, accountCode) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحميل بيانات التسوية البنكية' });
    }
  });

  api.post('/reconciliation/toggle', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const reconciliation = toggleBankReconciliation(db, {
        journalLineId: Number(req.body?.journalLineId),
        reconciled: Boolean(req.body?.reconciled),
        statementDate: typeof req.body?.statementDate === 'string' ? req.body.statementDate : null,
        statementRef: typeof req.body?.statementRef === 'string' ? req.body.statementRef : null,
        actorName: getActorName(req),
      });
      res.json({ reconciliation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة المطابقة البنكية' });
    }
  });

  api.post('/reconciliation/bulk', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const reconciliation = bulkReconcileBankLines(db, {
        accountCode: String(req.body?.accountCode || '1102'),
        items: Array.isArray(req.body?.items) ? req.body.items : [],
        actorName: getActorName(req),
      });
      res.json({ reconciliation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ المطابقة التلقائية لكشف البنك' });
    }
  });

  // Supplier Refunds & Ticket Void / Reissue Tracking
  api.get('/supplier-refunds', (req: AuthenticatedRequest, res) => {
    const settings = getAppSettings(db);
    const role: UserRole = req.authUser?.role || 'ADMIN';
    const userId = req.authUser?.userId || 0;
    const accessibleIds = new Set(
      filterAndSanitizeBookingsForUser(listBookings(db), role, userId, settings).map((b) => b.id)
    );
    res.json({ claims: filterSupplierRefundsForUser(listSupplierRefunds(db), role, userId, settings, accessibleIds) });
  });

  api.post('/supplier-refunds', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const bookingId = Number(req.body?.bookingId);
      assertBookingAccess(req, bookingId);
      const claim = createSupplierRefund(db, {
        bookingId,
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        claimType: String(req.body?.claimType || 'FULL_REFUND') as SupplierRefundClaimType,
        requestedDate: typeof req.body?.requestedDate === 'string' ? req.body.requestedDate : undefined,
        referenceCode: typeof req.body?.referenceCode === 'string' ? req.body.referenceCode : null,
        expectedRefundMinor: Number(req.body?.expectedRefundMinor || 0),
        supplierPenaltyMinor: Number(req.body?.supplierPenaltyMinor || 0),
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ claim });
    } catch (err) {
      sendRouteError(res, err, 'تعذر فتح مطالبة استرجاع المورد');
    }
  });

  api.patch('/supplier-refunds/:id/status', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const claim = updateSupplierRefundStatus(
        db,
        Number(req.params.id),
        String(req.body?.status || '') as SupplierRefundStatus,
        getActorName(req)
      );
      res.json({ claim });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة المطالبة' });
    }
  });

  api.post('/supplier-refunds/:id/settle', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const result = settleSupplierRefund(db, Number(req.params.id), {
        settledRefundMinor: Number(req.body?.settledRefundMinor || 0),
        supplierPenaltyMinor:
          req.body?.supplierPenaltyMinor !== undefined ? Number(req.body.supplierPenaltyMinor) : undefined,
        settlementAccountCode: String(req.body?.settlementAccountCode || '1102'),
        settlementDate: typeof req.body?.settlementDate === 'string' ? req.body.settlementDate : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        issueCustomerCreditNote: Boolean(req.body?.issueCustomerCreditNote),
        customerCreditMinor:
          req.body?.customerCreditMinor !== undefined ? Number(req.body.customerCreditMinor) : undefined,
        actorName: getActorName(req),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسوية مطالبة المورد' });
    }
  });

  // Allotments / Pre-Purchased Hotel & Airline Block Inventory
  api.get('/allotments', (req: AuthenticatedRequest, res) => {
    const settings = getAppSettings(db);
    const role: UserRole = req.authUser?.role || 'ADMIN';
    res.json({ allotments: filterAllotmentsForUser(listAllotments(db), role, settings) });
  });

  api.post('/allotments', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const allotment = createAllotment(db, {
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        serviceType: String(req.body?.serviceType || 'HOTEL') as AllotmentServiceType,
        title: String(req.body?.title || ''),
        destination: String(req.body?.destination || ''),
        startDate: String(req.body?.startDate || new Date().toISOString().slice(0, 10)),
        endDate: typeof req.body?.endDate === 'string' ? req.body.endDate : null,
        releaseDate: String(req.body?.releaseDate || new Date().toISOString().slice(0, 10)),
        totalUnits: Number(req.body?.totalUnits || 0),
        unitCostMinor: Number(req.body?.unitCostMinor || 0),
        depositMinor: Number(req.body?.depositMinor || 0),
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ allotment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء حصة المخزون' });
    }
  });

  api.patch('/allotments/:id', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const allotment = updateAllotment(db, Number(req.params.id), {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        destination: typeof req.body?.destination === 'string' ? req.body.destination : undefined,
        startDate: typeof req.body?.startDate === 'string' ? req.body.startDate : undefined,
        endDate: req.body?.endDate !== undefined ? (req.body.endDate ? String(req.body.endDate) : null) : undefined,
        releaseDate: typeof req.body?.releaseDate === 'string' ? req.body.releaseDate : undefined,
        totalUnits: req.body?.totalUnits !== undefined ? Number(req.body.totalUnits) : undefined,
        unitCostMinor: req.body?.unitCostMinor !== undefined ? Number(req.body.unitCostMinor) : undefined,
        depositMinor: req.body?.depositMinor !== undefined ? Number(req.body.depositMinor) : undefined,
        status: req.body?.status ? (String(req.body.status) as AllotmentStatus) : undefined,
        notes: req.body?.notes !== undefined ? (req.body.notes ? String(req.body.notes) : null) : undefined,
        actorName: getActorName(req),
      });
      res.json({ allotment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حصة المخزون' });
    }
  });

  api.delete('/allotments/:id', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      deleteAllotment(db, Number(req.params.id), getActorName(req));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حذف حصة المخزون' });
    }
  });

  // Group Tours & Rooming List
  api.get('/group-tours', (req: AuthenticatedRequest, res) => {
    const settings = getAppSettings(db);
    const role: UserRole = req.authUser?.role || 'ADMIN';
    res.json({ tours: filterGroupToursForUser(listGroupTours(db), role, settings) });
  });

  api.post('/group-tours', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const tour = createGroupTour(db, {
        title: String(req.body?.title || ''),
        destination: String(req.body?.destination || ''),
        departureDate: String(req.body?.departureDate || new Date().toISOString().slice(0, 10)),
        returnDate: typeof req.body?.returnDate === 'string' ? req.body.returnDate : null,
        totalSeats: Number(req.body?.totalSeats || 20),
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        hotelName: typeof req.body?.hotelName === 'string' ? req.body.hotelName : null,
        packageCostMinor: Number(req.body?.packageCostMinor || 0),
        sellingPerSeatMinor: Number(req.body?.sellingPerSeatMinor || 0),
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ tour });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء الرحلة الجماعية' });
    }
  });

  api.patch('/group-tours/:id/status', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const tour = updateGroupTourStatus(
        db,
        Number(req.params.id),
        String(req.body?.status || '') as GroupTourStatus,
        getActorName(req)
      );
      res.json({ tour });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة الرحلة الجماعية' });
    }
  });

  api.post('/group-tours/:id/assign', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const rawId = Number(req.params.id);
      const tourId = rawId > 0 && !req.body?.unassign ? rawId : null;
      const bookingId = Number(req.body?.bookingId);
      assertBookingAccess(req, bookingId);
      const booking = assignBookingToGroupTour(db, tourId, {
        bookingId,
        roomLabel: typeof req.body?.roomLabel === 'string' ? req.body.roomLabel : null,
        roomType: req.body?.roomType ? (String(req.body.roomType) as GroupRoomType) : null,
        actorName: getActorName(req),
      });
      res.json({ booking });
    } catch (err) {
      sendRouteError(res, err, 'تعذر ربط الحجز بالرحلة الجماعية');
    }
  });

  // =========================================================================
  // VAT Settlement, Year-End Closing, Treasury Transfers, BSP Tickets, Recurring & Custodies
  // =========================================================================
  api.post('/accounting/vat-settle', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const result = settleVatPeriod(db, {
        settlementDate: String(req.body?.settlementDate || new Date().toISOString().slice(0, 10)),
        fromDate: typeof req.body?.fromDate === 'string' ? req.body.fromDate : null,
        toDate: typeof req.body?.toDate === 'string' ? req.body.toDate : null,
        outputVatMinor: Number(req.body?.outputVatMinor || 0),
        inputVatMinor: Number(req.body?.inputVatMinor || 0),
        paymentAccountCode: typeof req.body?.paymentAccountCode === 'string' ? req.body.paymentAccountCode : '2203',
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر ترحيل تسوية ضريبة القيمة المضافة' });
    }
  });

  api.post('/accounting/year-end-close', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const closingDate = String(req.body?.closingDate || '');
      const result = closeFiscalYear(db, closingDate, getActorName(req));
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إقفال السنة المالية' });
    }
  });

  api.get('/treasury-transfers', requireRole('ACCOUNTANT', 'ADMIN', 'VIEWER'), (_req, res) => {
    res.json({ transfers: listTreasuryTransfers(db) });
  });

  api.post('/treasury-transfers', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const transfer = createTreasuryTransfer(db, {
        transferDate: String(req.body?.transferDate || new Date().toISOString().slice(0, 10)),
        fromAccountCode: String(req.body?.fromAccountCode || ''),
        toAccountCode: String(req.body?.toAccountCode || ''),
        amountMinor: Number(req.body?.amountMinor || 0),
        feeMinor: req.body?.feeMinor !== undefined ? Number(req.body.feeMinor) : 0,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ transfer });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ التحويل المالي' });
    }
  });

  api.get('/bsp-tickets', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN', 'VIEWER'), (_req, res) => {
    res.json({ tickets: listBspTickets(db) });
  });

  api.post('/bsp-tickets', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const ticket = createBspTicket(db, {
        ticketNumber: String(req.body?.ticketNumber || ''),
        bookingId: req.body?.bookingId ? Number(req.body.bookingId) : null,
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        customerId: req.body?.customerId ? Number(req.body.customerId) : null,
        airlineCode: String(req.body?.airlineCode || ''),
        passengerName: String(req.body?.passengerName || ''),
        pnrReference: typeof req.body?.pnrReference === 'string' ? req.body.pnrReference : null,
        issueDate: String(req.body?.issueDate || new Date().toISOString().slice(0, 10)),
        baseFareMinor: Number(req.body?.baseFareMinor || 0),
        taxesMinor: Number(req.body?.taxesMinor || 0),
        commissionMinor: Number(req.body?.commissionMinor || 0),
        sellingMinor: req.body?.sellingMinor !== undefined ? Number(req.body.sellingMinor) : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ ticket });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل تذكرة BSP' });
    }
  });

  api.patch('/bsp-tickets/:id/status', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const ticket = updateBspTicketStatus(
        db,
        Number(req.params.id),
        String(req.body?.status || '') as BspTicketStatus,
        getActorName(req)
      );
      res.json({ ticket });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة التذكرة' });
    }
  });

  api.post('/bsp-tickets/settle', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const result = settleBspTickets(db, {
        ticketIds: Array.isArray(req.body?.ticketIds) ? req.body.ticketIds.map(Number) : [],
        settlementDate: String(req.body?.settlementDate || new Date().toISOString().slice(0, 10)),
        paymentAccountCode: String(req.body?.paymentAccountCode || '1102'),
        bspCycleRef: typeof req.body?.bspCycleRef === 'string' ? req.body.bspCycleRef : null,
        actorName: getActorName(req),
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسوية كشف BSP' });
    }
  });

  api.get('/recurring-expenses', requireRole('ACCOUNTANT', 'ADMIN'), (_req, res) => {
    res.json({ recurringExpenses: listRecurringExpenses(db) });
  });

  api.post('/recurring-expenses', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const recurringExpense = createRecurringExpense(db, {
        title: String(req.body?.title || ''),
        category: String(req.body?.category || 'مصروف دوري'),
        expenseAccountCode: String(req.body?.expenseAccountCode || '5202'),
        paymentAccountCode: String(req.body?.paymentAccountCode || '1102'),
        vendorName: typeof req.body?.vendorName === 'string' ? req.body.vendorName : null,
        amountMinor: Number(req.body?.amountMinor || 0),
        frequency: String(req.body?.frequency || 'MONTHLY') as RecurringFrequency,
        nextDueDate: String(req.body?.nextDueDate || new Date().toISOString().slice(0, 10)),
        actorName: getActorName(req),
      });
      res.status(201).json({ recurringExpense });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إضافة المصروف الدوري' });
    }
  });

  api.post('/recurring-expenses/:id/generate', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const result = generateRecurringExpense(db, Number(req.params.id), getActorName(req));
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر توليد المصروف الدوري' });
    }
  });

  api.patch('/recurring-expenses/:id/toggle', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const recurringExpense = toggleRecurringExpenseActive(db, Number(req.params.id), getActorName(req));
      res.json({ recurringExpense });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تعديل حالة المصروف الدوري' });
    }
  });

  api.get('/staff-custodies', requireRole('ACCOUNTANT', 'ADMIN'), (_req, res) => {
    res.json({ custodies: listStaffCustodies(db) });
  });

  api.post('/staff-custodies', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const custody = createStaffCustody(db, {
        userId: req.body?.userId ? Number(req.body.userId) : null,
        holderName: String(req.body?.holderName || ''),
        purpose: String(req.body?.purpose || ''),
        disbursedDate: String(req.body?.disbursedDate || new Date().toISOString().slice(0, 10)),
        paymentAccountCode: String(req.body?.paymentAccountCode || '1101'),
        amountMinor: Number(req.body?.amountMinor || 0),
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ custody });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر صرف العهدة النقدية' });
    }
  });

  api.post('/staff-custodies/:id/settle', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const custody = settleStaffCustody(db, Number(req.params.id), {
        spentMinor: Number(req.body?.spentMinor || 0),
        returnedMinor: Number(req.body?.returnedMinor || 0),
        expenseAccountCode: String(req.body?.expenseAccountCode || '5202'),
        returnAccountCode: typeof req.body?.returnAccountCode === 'string' ? req.body.returnAccountCode : undefined,
        settledDate: typeof req.body?.settledDate === 'string' ? req.body.settledDate : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        actorName: getActorName(req),
      });
      res.json({ custody });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تصفية العهدة' });
    }
  });

  // Administrative Approval Workflow
  api.get('/approvals', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    const all = listApprovalRequests(db);
    const filtered =
      req.authUser?.role === 'AGENT'
        ? all.filter((a) => a.requestedByUserId === req.authUser?.userId)
        : all;
    res.json({ approvals: filtered });
  });

  api.post('/approvals', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const approval = createApprovalRequest(db, {
        requestType: String(req.body?.requestType || '') as ApprovalRequestType,
        entityType: String(req.body?.entityType || 'SYSTEM'),
        entityId: req.body?.entityId ? Number(req.body.entityId) : null,
        requestedByUserId: req.authUser?.userId ?? null,
        requestedByName: getActorName(req),
        amountMinor: Number(req.body?.amountMinor || 0),
        reason: String(req.body?.reason || ''),
        payload: req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : null,
      });
      res.status(201).json({ approval });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تقديم طلب الموافقة' });
    }
  });

  api.post('/approvals/:id/review', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const decision = req.body?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED';
      const result = reviewApprovalRequest(db, Number(req.params.id), {
        decision,
        reviewNotes: typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes : null,
        reviewerName: getActorName(req),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر مراجعة طلب الموافقة' });
    }
  });

  api.get('/targets', (_req, res) => {
    res.json({ targets: listSalesTargets(db) });
  });

  api.put('/targets', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const targets = upsertSalesTarget(db, {
        monthKey: String(req.body?.monthKey || new Date().toISOString().slice(0, 7)),
        userId: req.body?.userId ? Number(req.body.userId) : null,
        targetSellingMinor: Number(req.body?.targetSellingMinor || 0),
        targetProfitMinor: Number(req.body?.targetProfitMinor || 0),
        actorName: getActorName(req),
      });
      res.json({ targets });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الهدف البيعي' });
    }
  });

  api.get('/outbox', requireRole('ACCOUNTANT', 'ADMIN', 'VIEWER'), (_req, res) => {
    res.json({
      messages: listOutboxMessages(db),
      whatsappLiveConfigured: whatsAppProvider.isLiveConfigured(),
    });
  });

  api.post('/outbox/:id/dispatch', requireRole('ACCOUNTANT', 'ADMIN'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const row = db.prepare('SELECT * FROM notification_outbox WHERE id = ?').get(id);
      if (!row) {
        res.status(404).json({ error: 'الرسالة غير موجودة في الطابور' });
        return;
      }

      const payload = JSON.parse(String(row.payload_json)) as Record<string, string>;
      const result = await whatsAppProvider.sendTemplateMessage({
        recipientPhone: String(row.recipient_phone),
        templateName: String(row.template_name),
        payload,
      });

      markOutboxDispatchResult(db, id, result);

      res.json({
        result,
        messages: listOutboxMessages(db),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل معالجة رسالة الطابور' });
    }
  });

  api.post('/outbox/scheduler/run', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    try {
      const dispatchDue = Boolean(req.body?.dispatchDue);
      const summary = await runAutoTravelReminderCycle({
        forceSchedule: true,
        forceDispatch: dispatchDue,
        actorName: getActorName(req),
      });
      res.json({
        summary,
        messages: listOutboxMessages(db),
        settings: getAppSettings(db),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل المجدول التلقائي' });
    }
  });

  api.patch('/outbox/scheduler/settings', requireRole('ACCOUNTANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      if (typeof req.body?.autoReminderEnabled === 'boolean') {
        setSetting(db, 'auto_reminder_enabled', req.body.autoReminderEnabled ? '1' : '0');
      }
      if (req.body?.autoReminderLeadHours !== undefined) {
        const hours = Number(req.body.autoReminderLeadHours);
        if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
          res.status(400).json({ error: 'يجب أن تكون ساعات التذكير بين 1 و 168 ساعة' });
          return;
        }
        setSetting(db, 'auto_reminder_lead_hours', String(Math.round(hours)));
      }
      if (typeof req.body?.autoDispatchReminders === 'boolean') {
        setSetting(db, 'auto_dispatch_reminders', req.body.autoDispatchReminders ? '1' : '0');
      }

      const updated = getAppSettings(db);
      recordAuditLog(db, {
        action: 'UPDATE_SCHEDULER_SETTINGS',
        entityType: 'SYSTEM',
        entityId: null,
        actorName: getActorName(req),
        details: `تحديث جدولة التذكير: ${updated.autoReminderEnabled ? 'مفعلة' : 'متوقفة'} · قبل ${updated.autoReminderLeadHours} ساعة · إرسال تلقائي: ${updated.autoDispatchReminders ? 'نعم' : 'لا'}`,
      });

      res.json({ settings: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات الجدولة' });
    }
  });

  // Company-Only WhatsApp AI Operations Agent API
  api.get('/whatsapp/agent/logs', requireRole('AGENT', 'ACCOUNTANT', 'ADMIN'), (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 60;
    res.json({ logs: listWhatsAppAgentLogs(db, limit) });
  });

  api.patch('/whatsapp/agent/settings', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      if (typeof req.body?.whatsappAgentEnabled === 'boolean') {
        setSetting(db, 'whatsapp_agent_enabled', req.body.whatsappAgentEnabled ? '1' : '0');
      }
      if (req.body?.whatsappAgentAdminPhone !== undefined) {
        const rawPhone =
          typeof req.body.whatsappAgentAdminPhone === 'string' ? req.body.whatsappAgentAdminPhone.trim() : '';
        const normalized = rawPhone ? normalizePhoneE164(rawPhone) : null;
        if (normalized) {
          const staffConflict = db
            .prepare('SELECT id, full_name FROM users WHERE whatsapp_phone_e164 = ? LIMIT 1')
            .get(normalized) as { id: number; full_name: string } | undefined;
          if (staffConflict) {
            res.status(400).json({
              error: `رقم الواتساب ${normalized} مسجل مسبقاً للموظف "${staffConflict.full_name}"`,
            });
            return;
          }
        }
        setSetting(db, 'admin_whatsapp_phone', normalized || '');
      }

      const updated = getAppSettings(db);
      recordAuditLog(db, {
        action: 'UPDATE_WHATSAPP_AGENT_SETTINGS',
        entityType: 'SYSTEM',
        entityId: null,
        actorName: getActorName(req),
        details: `تحديث إعدادات وكيل الواتساب للشركة: ${updated.whatsappAgentEnabled ? 'مفعل' : 'متوقف'}${updated.whatsappAgentAdminPhone ? ` · رقم المدير ${updated.whatsappAgentAdminPhone}` : ''}`,
      });
      res.json({ settings: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات وكيل الواتساب' });
    }
  });

  api.post('/whatsapp/agent/chat', async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.authUser || DEFAULT_ADMIN_USER;
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message) {
        res.status(400).json({ error: 'يرجى كتابة الأمر أو الاستفسار للوكيل الذكي' });
        return;
      }
      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const result = await runCompanyWhatsAppAgent(db, {
        actor,
        senderPhone: actor.username || 'erp-console',
        message,
        history,
        channel: 'ERP_CONSOLE',
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تنفيذ طلب وكيل العمليات الذكي';
      const statusCode = msg.includes('GEMINI_API_KEY') ? 503 : 400;
      res.status(statusCode).json({ error: msg });
    }
  });

  // Users & Audit Logs API
  api.get('/users', (_req, res) => {
    res.json({ users: listUsers(db) });
  });

  api.post('/users', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const user = createUser(
        db,
        {
          username: String(req.body?.username || ''),
          fullName: String(req.body?.fullName || ''),
          role: String(req.body?.role || 'AGENT') as UserRole,
          password: String(req.body?.password || ''),
          commissionPercent: Number(req.body?.commissionPercent ?? 0),
          whatsappPhoneE164:
            typeof req.body?.whatsappPhoneE164 === 'string' ? req.body.whatsappPhoneE164 : null,
        },
        getActorName(req)
      );
      res.status(201).json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إضافة الموظف' });
    }
  });

  api.patch('/users/:id', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const user = updateUser(
        db,
        Number(req.params.id),
        {
          fullName: typeof req.body?.fullName === 'string' ? req.body.fullName : undefined,
          role: req.body?.role ? (String(req.body.role) as UserRole) : undefined,
          commissionPercent: req.body?.commissionPercent !== undefined ? Number(req.body.commissionPercent) : undefined,
          whatsappPhoneE164:
            req.body?.whatsappPhoneE164 !== undefined
              ? typeof req.body.whatsappPhoneE164 === 'string'
                ? req.body.whatsappPhoneE164
                : null
              : undefined,
          newPassword: typeof req.body?.newPassword === 'string' ? req.body.newPassword : undefined,
        },
        getActorName(req)
      );
      res.json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث بيانات الموظف' });
    }
  });

  api.patch('/users/:id/toggle', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const user = toggleUserActive(db, Number(req.params.id), getActorName(req));
      res.json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة الموظف' });
    }
  });

  api.get('/audit-logs', requireRole('ADMIN', 'ACCOUNTANT'), (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    res.json({ logs: listAuditLogs(db, limit) });
  });

  api.get('/settings', (_req, res) => {
    res.json({ settings: getAppSettings(db) });
  });

  api.patch('/settings', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const current = getAppSettings(db);
      if (typeof req.body?.companyName === 'string' && req.body.companyName.trim()) {
        setSetting(db, 'company_name', req.body.companyName.trim());
      }
      if (typeof req.body?.currencyCode === 'string' && req.body.currencyCode.trim()) {
        const nextCurrency = req.body.currencyCode.trim().toUpperCase().slice(0, 6);
        if (!isValidSellingCurrency(nextCurrency)) {
          res.status(400).json({ error: 'عملة البيع الأساسية في النظام يجب أن تكون USD (دولار) أو IQD (دينار) فقط' });
          return;
        }
        if (nextCurrency !== current.currencyCode && current.currencyLocked) {
          res.status(400).json({ error: 'لا يمكن تغيير العملة الأساسية للنظام بعد وجود قيود محاسبية مرحّلة' });
          return;
        }
        setSetting(db, 'currency_code', nextCurrency);
      }
      if (typeof req.body?.taxNumber === 'string') {
        setSetting(db, 'tax_number', req.body.taxNumber.trim());
      }
      if (req.body?.fiscalLockDate !== undefined) {
        const lockVal = req.body.fiscalLockDate ? String(req.body.fiscalLockDate).trim().slice(0, 10) : '';
        if (lockVal && !/^\d{4}-\d{2}-\d{2}$/.test(lockVal)) {
          res.status(400).json({ error: 'تاريخ قفل الفترة المالية غير صالح' });
          return;
        }
        setSetting(db, 'fiscal_lock_date', lockVal);
        recordAuditLog(db, {
          action: 'UPDATE_FISCAL_LOCK',
          entityType: 'SYSTEM',
          entityId: null,
          actorName: getActorName(req),
          details: lockVal ? `تفعيل قفل الفترة المالية حتى تاريخ ${lockVal}` : 'إلغاء قفل الفترة المالية',
        });
      }
      if (typeof req.body?.hideCostAndProfitForAgents === 'boolean') {
        setSetting(db, 'hide_cost_and_profit_for_agents', req.body.hideCostAndProfitForAgents ? '1' : '0');
        recordAuditLog(db, {
          action: 'UPDATE_AGENT_PRIVACY',
          entityType: 'SYSTEM',
          entityId: null,
          actorName: getActorName(req),
          details: `إخفاء التكلفة والربح عن موظفي المبيعات: ${req.body.hideCostAndProfitForAgents ? 'مفعّل' : 'معطّل'}`,
        });
      }
      if (typeof req.body?.restrictAgentToOwnBookings === 'boolean') {
        setSetting(db, 'restrict_agent_to_own_bookings', req.body.restrictAgentToOwnBookings ? '1' : '0');
        recordAuditLog(db, {
          action: 'UPDATE_AGENT_PRIVACY',
          entityType: 'SYSTEM',
          entityId: null,
          actorName: getActorName(req),
          details: `تقييد الموظف برؤية حجوزاته فقط: ${req.body.restrictAgentToOwnBookings ? 'مفعّل' : 'معطّل'}`,
        });
      }
      if (typeof req.body?.autoBackupEnabled === 'boolean') {
        setSetting(db, 'auto_backup_enabled', req.body.autoBackupEnabled ? '1' : '0');
      }
      if (req.body?.autoBackupIntervalHours !== undefined) {
        const hours = Number(req.body.autoBackupIntervalHours);
        if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
          res.status(400).json({ error: 'يجب أن تكون مدة النسخ الاحتياطي التلقائي بين 1 و 168 ساعة' });
          return;
        }
        setSetting(db, 'auto_backup_interval_hours', String(Math.round(hours)));
      }
      if (req.body?.highExpenseApprovalMinor !== undefined) {
        const val = Math.max(0, Math.round(Number(req.body.highExpenseApprovalMinor)));
        setSetting(db, 'high_expense_approval_minor', String(val));
      }
      if (req.body?.maxAgentDiscountPercent !== undefined) {
        const val = Math.max(0, Math.min(100, Number(req.body.maxAgentDiscountPercent)));
        setSetting(db, 'max_agent_discount_percent', String(val));
      }
      if (typeof req.body?.requireApprovalForPostedCancel === 'boolean') {
        setSetting(
          db,
          'require_approval_for_posted_cancel',
          req.body.requireApprovalForPostedCancel ? '1' : '0'
        );
      }

      let brandingChanged = false;
      if (typeof req.body?.brandTitle === 'string') {
        setSetting(db, 'brand_title', req.body.brandTitle.trim().slice(0, 80) || 'ميزان للسياحة والمحاسبة');
        brandingChanged = true;
      }
      if (typeof req.body?.companySlogan === 'string') {
        setSetting(db, 'company_slogan', req.body.companySlogan.trim().slice(0, 140));
        brandingChanged = true;
      }
      if (req.body?.logoDataUrl !== undefined) {
        if (req.body.logoDataUrl === null || req.body.logoDataUrl === '') {
          setSetting(db, 'logo_data_url', '');
          brandingChanged = true;
        } else if (typeof req.body.logoDataUrl === 'string') {
          const cleanLogo = req.body.logoDataUrl.trim();
          if (cleanLogo.length > 750_000) {
            res.status(400).json({ error: 'حجم شعار الشركة يتجاوز الحد المسموح (700 كيلوبايت)' });
            return;
          }
          if (!isValidImageDataUrl(cleanLogo)) {
            res.status(400).json({ error: 'صيغة الشعار غير مدعومة (يرجى اختيار PNG أو JPG أو WEBP أو SVG)' });
            return;
          }
          setSetting(db, 'logo_data_url', cleanLogo);
          brandingChanged = true;
        }
      }
      if (req.body?.stampDataUrl !== undefined) {
        if (req.body.stampDataUrl === null || req.body.stampDataUrl === '') {
          setSetting(db, 'stamp_data_url', '');
          brandingChanged = true;
        } else if (typeof req.body.stampDataUrl === 'string') {
          const cleanStamp = req.body.stampDataUrl.trim();
          if (cleanStamp.length > 750_000) {
            res.status(400).json({ error: 'حجم صورة الختم الرسمي يتجاوز الحد المسموح (700 كيلوبايت)' });
            return;
          }
          if (!isValidImageDataUrl(cleanStamp)) {
            res.status(400).json({ error: 'صيغة الختم غير مدعومة (يرجى اختيار PNG أو JPG أو WEBP أو SVG)' });
            return;
          }
          setSetting(db, 'stamp_data_url', cleanStamp);
          brandingChanged = true;
        }
      }
      if (typeof req.body?.companyPhone === 'string') {
        setSetting(db, 'company_phone', req.body.companyPhone.trim().slice(0, 60));
        brandingChanged = true;
      }
      if (typeof req.body?.companyEmail === 'string') {
        setSetting(db, 'company_email', req.body.companyEmail.trim().slice(0, 120));
        brandingChanged = true;
      }
      if (typeof req.body?.companyAddress === 'string') {
        setSetting(db, 'company_address', req.body.companyAddress.trim().slice(0, 200));
        brandingChanged = true;
      }
      if (typeof req.body?.licenseNumber === 'string') {
        setSetting(db, 'license_number', req.body.licenseNumber.trim().slice(0, 80));
        brandingChanged = true;
      }
      if (typeof req.body?.printFooterNote === 'string') {
        setSetting(db, 'print_footer_note', req.body.printFooterNote.trim().slice(0, 400));
        brandingChanged = true;
      }

      let nextPrintDesign = current.printDesign ? normalizePrintDesign(current.printDesign) : undefined;
      if (req.body?.printDesign && typeof req.body.printDesign === 'object') {
        nextPrintDesign = normalizePrintDesign(req.body.printDesign, nextPrintDesign);
        setSetting(db, 'print_paper_size', nextPrintDesign.paperSize);
        setSetting(db, 'show_qr_on_voucher', nextPrintDesign.showQrCode ? '1' : '0');
        setSetting(db, 'print_design_json', JSON.stringify(nextPrintDesign));
        brandingChanged = true;
      }
      if (req.body?.printPaperSize !== undefined) {
        const ps = String(req.body.printPaperSize).trim().toUpperCase();
        if (ps !== 'A4' && ps !== 'THERMAL_80') {
          res.status(400).json({ error: 'مقاس ورق الطباعة يجب أن يكون A4 أو THERMAL_80' });
          return;
        }
        setSetting(db, 'print_paper_size', ps);
        if (nextPrintDesign) {
          nextPrintDesign = { ...nextPrintDesign, paperSize: ps };
          setSetting(db, 'print_design_json', JSON.stringify(nextPrintDesign));
        }
        brandingChanged = true;
      }
      if (typeof req.body?.showQrOnVoucher === 'boolean') {
        setSetting(db, 'show_qr_on_voucher', req.body.showQrOnVoucher ? '1' : '0');
        if (nextPrintDesign) {
          nextPrintDesign = { ...nextPrintDesign, showQrCode: req.body.showQrOnVoucher };
          setSetting(db, 'print_design_json', JSON.stringify(nextPrintDesign));
        }
        brandingChanged = true;
      }
      if (req.body?.defaultUiPreferences && typeof req.body.defaultUiPreferences === 'object') {
        const normalizedDefaults = normalizeUiPreferences(
          req.body.defaultUiPreferences,
          current.defaultUiPreferences
        );
        setSetting(db, 'default_ui_preferences_json', JSON.stringify(normalizedDefaults));
        brandingChanged = true;
      }
      if (brandingChanged) {
        recordAuditLog(db, {
          action: 'UPDATE_UI_BRANDING_SETTINGS',
          entityType: 'SYSTEM',
          entityId: null,
          actorName: getActorName(req),
          details: 'تحديث الهوية البصرية وإعدادات الواجهة الافتراضية والطباعة',
        });
      }

      res.json({ settings: getAppSettings(db) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات' });
    }
  });

  api.get('/backup/list', requireRole('ADMIN', 'ACCOUNTANT'), (_req, res) => {
    res.json({ backups: listDatabaseBackups() });
  });

  api.get('/backup/download/:fileName', requireRole('ADMIN'), (req, res) => {
    try {
      const target = resolveBackupFilePath(String(req.params.fileName || ''));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(target)}"`);
      fs.createReadStream(target).pipe(res);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'ملف النسخة غير موجود' });
    }
  });

  api.post('/backup/local', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const backupFile = createDatabaseBackupSnapshot(db, getActorName(req));
      res.json({
        ok: true,
        fileName: path.basename(backupFile),
        backupPath: backupFile,
        settings: getAppSettings(db),
        backups: listDatabaseBackups(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل حفظ النسخة الاحتياطية على القرص' });
    }
  });

  api.post('/backup/download', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const backupFile = createDatabaseBackupSnapshot(db, getActorName(req));
      const fileName = path.basename(backupFile);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      const stream = fs.createReadStream(backupFile);
      stream.pipe(res);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل إنشاء النسخة الاحتياطية' });
    }
  });

  api.post('/backup/restore/:fileName', requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    try {
      const targetBackup = resolveBackupFilePath(String(req.params.fileName || ''));
      verifyBackupFileIntegrity(targetBackup);

      // 1. Pre-restore safety snapshot
      const preRestorePath = createDatabaseBackupSnapshot(db, getActorName(req), 'pre-restore');
      const livePath = resolveDatabasePath();

      // 2. Close active handle, remove stale WAL/SHM files, copy verified snapshot
      db.close();
      fs.rmSync(`${livePath}-wal`, { force: true });
      fs.rmSync(`${livePath}-shm`, { force: true });
      fs.copyFileSync(targetBackup, livePath);

      // 3. Re-open database cleanly and log restore
      db = openDatabase();
      seedExtendedTourismData(db);
      recordAuditLog(db, {
        action: 'RESTORE_DATABASE',
        entityType: 'SYSTEM',
        entityId: null,
        actorName: getActorName(req),
        details: `استعادة قاعدة البيانات من النسخة ${path.basename(targetBackup)} (نسخة أمان سابقة: ${path.basename(preRestorePath)})`,
      });

      res.json({
        ok: true,
        restoredFrom: path.basename(targetBackup),
        safetySnapshot: path.basename(preRestorePath),
        backups: listDatabaseBackups(),
      });
    } catch (err) {
      // Ensure db handle stays valid if restore aborted before close/reopen
      try {
        db.prepare('SELECT 1').get();
      } catch {
        db = openDatabase();
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر استعادة النسخة الاحتياطية' });
    }
  });

  // Customer Loyalty Program & Phone-Linked Mobile Portal Management
  api.get('/loyalty/overview', (req, res) => {
    const customerId = req.query.customerId ? Number(req.query.customerId) : undefined;
    res.json({
      settings: getLoyaltySettings(db),
      customers: listCustomerLoyaltySummaries(db),
      transactions: listLoyaltyTransactions(db, customerId || null, 150),
      redemptionRequests: listLoyaltyRedemptionRequests(db, { customerId: customerId || null, limit: 150 }),
    });
  });

  api.put('/loyalty/settings', requireRole('ADMIN', 'ACCOUNTANT'), (req: AuthenticatedRequest, res) => {
    try {
      const settings = updateLoyaltySettings(db, req.body || {}, getActorName(req));
      res.json({ settings });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تحديث إعدادات برنامج الولاء');
    }
  });

  api.post('/loyalty/adjust', requireRole('ADMIN', 'ACCOUNTANT'), (req: AuthenticatedRequest, res) => {
    try {
      const tx = adjustCustomerLoyaltyPoints(db, {
        customerId: Number(req.body?.customerId),
        pointsDelta: Number(req.body?.pointsDelta),
        txType: req.body?.txType === 'ADJUST' ? 'ADJUST' : 'BONUS',
        description: String(req.body?.description || ''),
        actorName: getActorName(req),
      });
      res.status(201).json({ transaction: tx });
    } catch (err) {
      sendRouteError(res, err, 'تعذر تعديل نقاط الولاء');
    }
  });

  api.post('/loyalty/redeem', requireRole('ADMIN', 'ACCOUNTANT', 'AGENT'), (req: AuthenticatedRequest, res) => {
    try {
      const tx = redeemCustomerLoyaltyPoints(db, {
        customerId: Number(req.body?.customerId),
        pointsToRedeem: Number(req.body?.pointsToRedeem),
        applyToBalance: req.body?.applyToBalance !== false,
        description: req.body?.description ? String(req.body.description) : null,
        actorName: getActorName(req),
      });
      res.status(201).json({ transaction: tx });
    } catch (err) {
      sendRouteError(res, err, 'تعذر استبدال نقاط الولاء');
    }
  });

  api.post(
    '/loyalty/redemption-requests/:id/review',
    requireRole('ADMIN', 'ACCOUNTANT', 'AGENT'),
    (req: AuthenticatedRequest, res) => {
      try {
        const decision = req.body?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED';
        const requestItem = reviewLoyaltyRedemptionRequest(
          db,
          Number(req.params.id),
          decision,
          req.body?.reviewNotes ? String(req.body.reviewNotes) : null,
          getActorName(req)
        );
        res.json({ request: requestItem });
      } catch (err) {
        sendRouteError(res, err, 'تعذر مراجعة طلب الاستبدال');
      }
    }
  );

  api.post('/loyalty/expire-stale', requireRole('ADMIN', 'ACCOUNTANT'), (req: AuthenticatedRequest, res) => {
    try {
      const summary = expireStaleLoyaltyPoints(db, getActorName(req));
      res.json(summary);
    } catch (err) {
      sendRouteError(res, err, 'تعذر تنفيذ انتهاء صلاحية النقاط');
    }
  });

  api.post('/loyalty/customers/:id/link', requireRole('ADMIN', 'ACCOUNTANT', 'AGENT'), (req: AuthenticatedRequest, res) => {
    try {
      const result = generateOrUpdateCustomerPortalLink(db, Number(req.params.id), {
        phoneE164: req.body?.phoneE164 ? String(req.body.phoneE164) : undefined,
        regenerate: Boolean(req.body?.regenerate),
        actorName: getActorName(req),
      });
      res.json(result);
    } catch (err) {
      sendRouteError(res, err, 'تعذر توليد رابط الدخول الخاص بالعميل');
    }
  });

  api.patch('/loyalty/customers/:id/link-status', requireRole('ADMIN', 'ACCOUNTANT', 'AGENT'), (req: AuthenticatedRequest, res) => {
    try {
      const result = toggleCustomerPortalLink(db, Number(req.params.id), Boolean(req.body?.enabled), getActorName(req));
      res.json(result);
    } catch (err) {
      sendRouteError(res, err, 'تعذر تحديث حالة رابط العميل');
    }
  });

  api.post('/loyalty/customers/:id/whatsapp-invite', requireRole('ADMIN', 'ACCOUNTANT', 'AGENT'), (req: AuthenticatedRequest, res) => {
    try {
      const portalUrl = String(req.body?.portalUrl || '').trim();
      if (!portalUrl) throw new Error('رابط البوابة مطلوب');
      const result = queueCustomerPortalWhatsAppInvite(db, Number(req.params.id), portalUrl, getActorName(req));
      res.status(201).json(result);
    } catch (err) {
      sendRouteError(res, err, 'تعذر تجهيز دعوة الواتساب');
    }
  });

  app.use('/api', api);

  app.get('/manifest.webmanifest', (req, res, next) => {
    let customerToken = typeof req.query.customer === 'string' ? req.query.customer.trim() : '';
    let isUnifiedApp = req.query.app === '1';
    if (!customerToken && !isUnifiedApp && req.headers.referer) {
      try {
        const refUrl = new URL(req.headers.referer);
        customerToken = (refUrl.searchParams.get('customer') || '').trim();
        isUnifiedApp = refUrl.searchParams.get('app') === '1';
      } catch {
        // ignore invalid referer
      }
    }
    if (customerToken.length < 20 && !isUnifiedApp) {
      next();
      return;
    }
    const meta =
      customerToken.length >= 20 ? getCustomerPortalMetaByToken(db, customerToken) : getUnifiedCustomerAppMeta(db);
    const startUrl =
      customerToken.length >= 20 ? `/?customer=${encodeURIComponent(customerToken)}` : '/?app=1';
    const appTitle = meta ? `${meta.companyName} — بوابة العميل` : 'بوابة العميل والولاء';
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.json({
      id: startUrl,
      name: appTitle,
      short_name: 'حسابي',
      description: 'متابعة الحجوزات والذمم المالية ونقاط الولاء الخاصة بك.',
      theme_color: '#0f766e',
      background_color: '#0f172a',
      display: 'standalone',
      start_url: startUrl,
      scope: '/',
      icons: [
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hawana Travel ERP Server listening on http://0.0.0.0:${PORT}`);
    setTimeout(() => {
      runAutoTravelReminderCycle().catch((err) => {
        console.error('Initial travel reminder scheduler pass failed:', err);
      });
      try {
        runAutoBackupIfDue(db);
      } catch (err) {
        console.error('Initial auto backup check failed:', err);
      }
    }, 1500).unref();
    setInterval(() => {
      runAutoTravelReminderCycle().catch((err) => {
        console.error('Periodic travel reminder scheduler pass failed:', err);
      });
      try {
        runAutoBackupIfDue(db);
      } catch (err) {
        console.error('Periodic auto backup check failed:', err);
      }
    }, 60_000).unref();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Hawana Travel ERP server:', err);
  process.exit(1);
});
