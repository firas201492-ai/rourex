import type {
  Account,
  AccountType,
  AgentCommissionRow,
  AgingReport,
  Allotment,
  AllotmentServiceType,
  AllotmentStatus,
  AppSettings,
  ApprovalRequest,
  ApprovalRequestType,
  AuditLogEntry,
  AuthUser,
  BackupFileInfo,
  BackupHealthStatus,
  BalanceSheetReport,
  BankReconciliationSummary,
  Booking,
  BookingAttachment,
  BookingPassengerInput,
  BookingPaxPricing,
  BookingServiceDetails,
  BookingServiceItemInput,
  BookingServiceType,
  BookingTaxMode,
  BspTicket,
  BspTicketStatus,
  CashFlowForecastReport,
  CommissionPayout,
  CustomerLoyaltySummary,
  CustomerPortalAccountPayload,
  CustomerPortalMetaPayload,
  DailyCashClosingReport,
  DestinationAnalyticsRow,
  GroupRoomType,
  GroupTour,
  GroupTourStatus,
  IncomeStatementReport,
  Invoice,
  InvoiceLineInput,
  InvoiceType,
  JournalEntry,
  PrintDesignConfig,
  JournalLineInput,
  LoyaltyRedemptionRequest,
  LoyaltySettings,
  LoyaltyTransaction,
  OperatingExpense,
  OutboxMessage,
  PackageTemplate,
  Party,
  PartyStatementRow,
  PartyType,
  PaymentMethod,
  PublicCustomerPortalPayload,
  Quotation,
  QuotationStatus,
  RecurringExpense,
  RecurringFrequency,
  SalesPerformanceReport,
  SalesTarget,
  SellingCurrency,
  ServiceProfitabilityRow,
  StaffCustody,
  SupplierAnalyticsRow,
  SupplierPayablesReport,
  SupplierRefundClaim,
  SupplierRefundClaimType,
  SupplierRefundStatus,
  TravelAlert,
  TravelerProfile,
  TreasuryTransfer,
  TrialBalanceRow,
  UiPreferences,
  User,
  UserRole,
  VatReturnReport,
  VisaDocumentsChecklist,
  VisaStage,
  Voucher,
  VoucherType,
  WhatsAppAgentChatMessage,
  WhatsAppAgentChatResponse,
  WhatsAppAgentLog,
} from '../core/types';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let message = `خطأ في الخادم (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export interface AuthStatusResponse {
  configured: boolean;
  mode: 'env' | 'claimed' | 'unclaimed';
  companyName: string;
  brandTitle?: string;
  companySlogan?: string;
  logoDataUrl?: string | null;
}

export interface DashboardResponse {
  kpis: {
    cashBalanceMinor: number;
    bankBalanceMinor: number;
    cashIqdBalanceMinor?: number;
    bankIqdBalanceMinor?: number;
    receivablesMinor: number;
    payablesMinor: number;
    totalRevenueMinor: number;
    netProfitMinor: number;
    invoicesCount: number;
    bookingsCount: number;
    confirmedBookingsCount: number;
    unpaidBookingsCount: number;
    totalBookingProfitMinor: number;
    pendingWhatsAppCount: number;
  };
  trialBalance: TrialBalanceRow[];
  incomeStatement: IncomeStatementReport;
  balanceSheet: BalanceSheetReport;
  vatReturn?: VatReturnReport;
  serviceProfitability: ServiceProfitabilityRow[];
  agentCommissions: AgentCommissionRow[];
  commissionPayouts?: CommissionPayout[];
  dailyCashClosing: DailyCashClosingReport;
  agingReport?: AgingReport;
  cashFlowForecast?: CashFlowForecastReport;
  salesPerformance?: SalesPerformanceReport;
  salesTargets?: SalesTarget[];
  supplierAnalytics?: SupplierAnalyticsRow[];
  destinationAnalytics?: DestinationAnalyticsRow[];
  supplierPayables?: SupplierPayablesReport;
  backupHealth?: BackupHealthStatus;
  alerts: TravelAlert[];
  partyStatement: { party: Party; rows: PartyStatementRow[] } | null;
  upcomingBookings: Booking[];
  recentInvoices: Invoice[];
  settings: AppSettings;
}

export interface CreateOrUpdateBookingInput {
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
  sellingCurrency?: SellingCurrency;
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
  passengers: BookingPassengerInput[];
}

export const apiClient = {
  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),
  setupAdmin: (companyName: string, passcode: string) =>
    requestJson<{ token: string; status: AuthStatusResponse; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ companyName, passcode }),
    }),
  login: (passcode: string) =>
    requestJson<{ token: string; status: AuthStatusResponse; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  loginWithCredentials: (username: string, password: string) =>
    requestJson<{ token: string; status: AuthStatusResponse; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getMe: () => requestJson<{ user: AuthUser; status: AuthStatusResponse }>('/api/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    requestJson<{ user: AuthUser; token: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  logout: () => requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getDashboard: (partyId?: number, closingDate?: string, fromDate?: string, toDate?: string) => {
    const params = new URLSearchParams();
    if (partyId) params.set('partyId', String(partyId));
    if (closingDate) params.set('closingDate', closingDate);
    if (fromDate) params.set('fromDate', fromDate);
    if (toDate) params.set('toDate', toDate);
    const qs = params.toString();
    return requestJson<DashboardResponse>(qs ? `/api/dashboard?${qs}` : '/api/dashboard');
  },

  // Bookings API
  getBookings: () => requestJson<{ bookings: Booking[] }>('/api/bookings'),
  getBookingById: (id: number) => requestJson<{ booking: Booking }>(`/api/bookings/${id}`),
  createBooking: (input: CreateOrUpdateBookingInput) =>
    requestJson<{ booking: Booking }>('/api/bookings', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateBooking: (id: number, input: Partial<CreateOrUpdateBookingInput>) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  confirmBooking: (id: number, queueWhatsApp = true, allowCreditOverride = false) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${id}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ queueWhatsApp, allowCreditOverride }),
    }),
  completeBooking: (id: number) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${id}/complete`, { method: 'POST' }),
  cancelBooking: (
    id: number,
    options?: {
      penaltyMinor?: number;
      refundMinor?: number;
      refundAccountCode?: string;
      reason?: string;
    }
  ) =>
    requestJson<{ booking?: Booking; approvalRequired?: boolean; approval?: ApprovalRequest }>(`/api/bookings/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),
  getBookingPortalToken: (id: number, regenerate = false) =>
    requestJson<{ portalToken: string; expiresAt: string | null }>(`/api/bookings/${id}/portal-token`, {
      method: 'POST',
      body: JSON.stringify({ regenerate }),
    }),
  revokeBookingPortalToken: (id: number) =>
    requestJson<{ revoked: boolean }>(`/api/bookings/${id}/portal-token/revoke`, { method: 'POST' }),
  getPublicPortal: (token: string) =>
    requestJson<{ portal: PublicCustomerPortalPayload }>(`/api/public/portal/${encodeURIComponent(token)}`),
  recordBookingPayment: (
    id: number,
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
    }
  ) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${id}/pay`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  issueBookingInvoice: (id: number) =>
    requestJson<{ invoice: Invoice }>(`/api/bookings/${id}/invoice`, { method: 'POST' }),
  updateBookingVisaStage: (id: number, visaStage: VisaStage, queueWhatsApp = false) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${id}/visa-stage`, {
      method: 'PATCH',
      body: JSON.stringify({ visaStage, queueWhatsApp }),
    }),
  updateBookingVisaDocs: (
    id: number,
    items: Array<{ passengerId: number; visaDocs: VisaDocumentsChecklist }>
  ) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${id}/visa-docs`, {
      method: 'PATCH',
      body: JSON.stringify({ items }),
    }),
  queueBookingItineraryWhatsApp: (id: number) =>
    requestJson<{ messageId: number }>(`/api/bookings/${id}/whatsapp-itinerary`, { method: 'POST' }),
  issueBookingCreditNote: (id: number, input: { amountMinor: number; reason?: string | null }) =>
    requestJson<{ invoice?: Invoice; approvalRequired?: boolean; approval?: ApprovalRequest }>(
      `/api/bookings/${id}/credit-note`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  // Quotations & Package Templates
  getQuotations: () => requestJson<{ quotations: Quotation[] }>('/api/quotations'),
  createQuotation: (input: {
    customerId?: number | null;
    customerName: string;
    customerPhoneE164?: string | null;
    agentUserId?: number | null;
    title?: string;
    validUntil?: string | null;
    sellingCurrency?: SellingCurrency;
    sellingExchangeRate?: number;
    taxRatePercent?: number;
    serviceItems: BookingServiceItemInput[];
    notes?: string | null;
  }) =>
    requestJson<{ quotation: Quotation }>('/api/quotations', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateQuotationStatus: (id: number, status: QuotationStatus) =>
    requestJson<{ quotation: Quotation }>(`/api/quotations/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  convertQuotationToBooking: (id: number, queueWhatsApp = true) =>
    requestJson<{ quotation: Quotation; booking: Booking }>(`/api/quotations/${id}/convert`, {
      method: 'POST',
      body: JSON.stringify({ queueWhatsApp }),
    }),

  getPackageTemplates: () => requestJson<{ templates: PackageTemplate[] }>('/api/package-templates'),
  createPackageTemplate: (input: {
    name: string;
    description?: string | null;
    defaultDestination: string;
    defaultNights?: number;
    sellingCurrency?: SellingCurrency;
    serviceItems: BookingServiceItemInput[];
    notes?: string | null;
  }) =>
    requestJson<{ template: PackageTemplate }>('/api/package-templates', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deletePackageTemplate: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/package-templates/${id}`, { method: 'DELETE' }),

  // Attachments
  uploadBookingAttachment: (
    bookingId: number,
    input: { fileName: string; mimeType: string; contentBase64: string; isCustomerVisible?: boolean }
  ) =>
    requestJson<{ attachment: BookingAttachment }>(`/api/bookings/${bookingId}/attachments`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  toggleAttachmentVisibility: (attachmentId: number, isCustomerVisible: boolean) =>
    requestJson<{ attachment: BookingAttachment }>(`/api/attachments/${attachmentId}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({ isCustomerVisible }),
    }),
  downloadBookingAttachment: async (attachmentId: number, fileName: string) => {
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    const res = await fetch(`/api/attachments/${attachmentId}`, { method: 'GET', headers });
    if (!res.ok) {
      let msg = 'تعذر تحميل المرفق';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) msg = body.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  deleteBookingAttachment: (attachmentId: number) =>
    requestJson<{ ok: boolean }>(`/api/attachments/${attachmentId}`, { method: 'DELETE' }),

  // Alerts & Travelers
  queueTravelReminders: () =>
    requestJson<{
      queuedCount: number;
      scheduledCount: number;
      dispatchedCount: number;
      dueCount: number;
      skippedCount: number;
      failedCount: number;
    }>('/api/alerts/queue-reminders', { method: 'POST' }),
  queueAlertWhatsApp: (bookingId: number, kind: 'PASSPORT_EXPIRY' | 'PAYMENT_DUE' | 'TIME_LIMIT') =>
    requestJson<{ messageId: number }>(`/api/alerts/${bookingId}/whatsapp`, {
      method: 'POST',
      body: JSON.stringify({ kind }),
    }),
  listTravelers: (customerId?: number) =>
    requestJson<{ travelers: TravelerProfile[] }>(
      customerId ? `/api/travelers?customerId=${customerId}` : '/api/travelers'
    ),

  getAccounts: () => requestJson<{ accounts: Account[] }>('/api/accounts'),
  createAccount: (input: { code: string; name: string; accountType: AccountType }) =>
    requestJson<{ account: Account }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getParties: () => requestJson<{ parties: Party[] }>('/api/parties'),
  createParty: (input: {
    partyType: PartyType;
    name: string;
    phoneE164?: string | null;
    whatsappOptIn?: boolean;
    taxNumber?: string | null;
    creditLimitMinor?: number;
    paymentTermsDays?: number;
    notes?: string | null;
  }) =>
    requestJson<{ party: Party }>('/api/parties', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateParty: (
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
    }
  ) =>
    requestJson<{ party: Party }>(`/api/parties/${partyId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  updatePartyWhatsApp: (partyId: number, input: { phoneE164?: string | null; whatsappOptIn: boolean }) =>
    requestJson<{ party: Party }>(`/api/parties/${partyId}/whatsapp`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  getInvoices: () => requestJson<{ invoices: Invoice[] }>('/api/invoices'),
  getInvoiceById: (id: number) => requestJson<{ invoice: Invoice }>(`/api/invoices/${id}`),
  createInvoice: (input: {
    invoiceType: InvoiceType;
    paymentMethod: PaymentMethod;
    partyId: number;
    bookingId?: number | null;
    invoiceDate: string;
    dueDate?: string | null;
    currencyCode?: string;
    exchangeRate?: number;
    notes?: string | null;
    queueWhatsApp: boolean;
    items: InvoiceLineInput[];
  }) =>
    requestJson<{ invoice?: Invoice; approvalRequired?: boolean; approval?: ApprovalRequest }>('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  queueInvoiceOverdueWhatsApp: (invoiceId: number) =>
    requestJson<{ messageId: number }>(`/api/invoices/${invoiceId}/whatsapp-reminder`, {
      method: 'POST',
    }),
  queueAllOverdueInvoiceReminders: () =>
    requestJson<{ queuedCount: number; skippedCount: number }>('/api/invoices/whatsapp-overdue-reminders', {
      method: 'POST',
    }),
  cancelInvoice: (id: number) =>
    requestJson<{ invoice: Invoice }>(`/api/invoices/${id}/cancel`, { method: 'POST' }),

  getVouchers: () => requestJson<{ vouchers: Voucher[] }>('/api/vouchers'),
  createVoucher: (input: {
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
    queueWhatsApp: boolean;
  }) =>
    requestJson<{ voucher: Voucher }>('/api/vouchers', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getJournals: () => requestJson<{ journals: JournalEntry[] }>('/api/journals'),
  createJournal: (input: { entryDate: string; description: string; lines: JournalLineInput[] }) =>
    requestJson<{ entry: JournalEntry }>('/api/journals', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  reverseJournal: (id: number) =>
    requestJson<{ entry: JournalEntry }>(`/api/journals/${id}/reverse`, {
      method: 'POST',
    }),

  getOutbox: () =>
    requestJson<{ messages: OutboxMessage[]; whatsappLiveConfigured: boolean }>('/api/outbox'),
  dispatchOutbox: (id: number) =>
    requestJson<{ result: { success: boolean; mode: string; error?: string }; messages: OutboxMessage[] }>(
      `/api/outbox/${id}/dispatch`,
      { method: 'POST' }
    ),
  runReminderScheduler: (dispatchDue = false) =>
    requestJson<{
      summary: {
        scheduledCount: number;
        dispatchedCount: number;
        dueCount: number;
        skippedCount: number;
        failedCount: number;
      };
      messages: OutboxMessage[];
      settings: AppSettings;
    }>('/api/outbox/scheduler/run', {
      method: 'POST',
      body: JSON.stringify({ dispatchDue }),
    }),
  updateReminderSchedulerSettings: (input: {
    autoReminderEnabled: boolean;
    autoReminderLeadHours: number;
    autoDispatchReminders: boolean;
  }) =>
    requestJson<{ settings: AppSettings }>('/api/outbox/scheduler/settings', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  // Company-Only WhatsApp AI Operations Agent
  getWhatsAppAgentLogs: (limit = 60) =>
    requestJson<{ logs: WhatsAppAgentLog[] }>(`/api/whatsapp/agent/logs?limit=${limit}`),
  updateWhatsAppAgentSettings: (input: {
    whatsappAgentEnabled?: boolean;
    whatsappAgentAdminPhone?: string | null;
  }) =>
    requestJson<{ settings: AppSettings }>('/api/whatsapp/agent/settings', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  sendWhatsAppAgentChat: (input: {
    message: string;
    history?: WhatsAppAgentChatMessage[];
  }) =>
    requestJson<WhatsAppAgentChatResponse>('/api/whatsapp/agent/chat', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Staff Users & Audit Log
  getUsers: () => requestJson<{ users: User[] }>('/api/users'),
  createUser: (input: {
    username: string;
    fullName: string;
    role: UserRole;
    password: string;
    commissionPercent?: number;
    whatsappPhoneE164?: string | null;
  }) =>
    requestJson<{ user: User }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateUser: (
    id: number,
    input: {
      fullName?: string;
      role?: UserRole;
      commissionPercent?: number;
      whatsappPhoneE164?: string | null;
      newPassword?: string;
    }
  ) =>
    requestJson<{ user: User }>(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  toggleUserActive: (id: number) =>
    requestJson<{ user: User }>(`/api/users/${id}/toggle`, { method: 'PATCH' }),
  getAuditLogs: (limit = 100) => requestJson<{ logs: AuditLogEntry[] }>(`/api/audit-logs?limit=${limit}`),

  updateUiPreferences: (preferences: Partial<UiPreferences>) =>
    requestJson<{ preferences: UiPreferences }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify(preferences),
    }),

  updateSettings: (input: {
    companyName?: string;
    currencyCode?: string;
    taxNumber?: string;
    fiscalLockDate?: string | null;
    hideCostAndProfitForAgents?: boolean;
    restrictAgentToOwnBookings?: boolean;
    autoBackupEnabled?: boolean;
    autoBackupIntervalHours?: number;
    highExpenseApprovalMinor?: number;
    maxAgentDiscountPercent?: number;
    requireApprovalForPostedCancel?: boolean;
    brandTitle?: string;
    companySlogan?: string;
    logoDataUrl?: string | null;
    stampDataUrl?: string | null;
    companyPhone?: string;
    companyEmail?: string;
    companyAddress?: string;
    licenseNumber?: string;
    printFooterNote?: string;
    printPaperSize?: 'A4' | 'THERMAL_80';
    showQrOnVoucher?: boolean;
    printDesign?: PrintDesignConfig;
    defaultUiPreferences?: UiPreferences;
  }) =>
    requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  // Operating Expenses, Commission Payouts, Bank Reconciliation, and Sales Targets
  getExpenses: () => requestJson<{ expenses: OperatingExpense[] }>('/api/expenses'),
  createExpense: (input: {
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
  }) =>
    requestJson<{ expense?: OperatingExpense; approvalRequired?: boolean; approval?: ApprovalRequest }>('/api/expenses', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getCommissionPayouts: () => requestJson<{ payouts: CommissionPayout[] }>('/api/commissions/payouts'),
  createCommissionPayout: (input: {
    userId: number;
    amountMinor: number;
    paymentAccountCode: string;
    payoutDate: string;
    periodMonth?: string;
    notes?: string | null;
  }) =>
    requestJson<{ payout: CommissionPayout }>('/api/commissions/payout', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getBankReconciliation: (accountCode = '1102') =>
    requestJson<{ reconciliation: BankReconciliationSummary }>(
      `/api/reconciliation?accountCode=${encodeURIComponent(accountCode)}`
    ),
  toggleBankReconciliation: (input: {
    journalLineId: number;
    reconciled: boolean;
    statementDate?: string | null;
    statementRef?: string | null;
  }) =>
    requestJson<{ reconciliation: BankReconciliationSummary }>('/api/reconciliation/toggle', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  bulkReconcileBankLines: (input: {
    accountCode: string;
    items: Array<{ journalLineId: number; statementDate?: string | null; statementRef?: string | null }>;
  }) =>
    requestJson<{ reconciliation: BankReconciliationSummary }>('/api/reconciliation/bulk', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Supplier Refunds & Ticket Void / Reissue Tracking
  getSupplierRefunds: () => requestJson<{ claims: SupplierRefundClaim[] }>('/api/supplier-refunds'),
  createSupplierRefund: (input: {
    bookingId: number;
    supplierId?: number | null;
    claimType: SupplierRefundClaimType;
    requestedDate?: string;
    referenceCode?: string | null;
    expectedRefundMinor: number;
    supplierPenaltyMinor?: number;
    notes?: string | null;
  }) =>
    requestJson<{ claim: SupplierRefundClaim }>('/api/supplier-refunds', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateSupplierRefundStatus: (id: number, status: SupplierRefundStatus) =>
    requestJson<{ claim: SupplierRefundClaim }>(`/api/supplier-refunds/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  settleSupplierRefund: (
    id: number,
    input: {
      settledRefundMinor: number;
      supplierPenaltyMinor?: number;
      settlementAccountCode: string;
      settlementDate?: string;
      notes?: string | null;
      issueCustomerCreditNote?: boolean;
      customerCreditMinor?: number;
    }
  ) =>
    requestJson<{ claim: SupplierRefundClaim; creditNoteInvoice?: Invoice }>(`/api/supplier-refunds/${id}/settle`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Allotments / Pre-Purchased Block Inventory
  getAllotments: () => requestJson<{ allotments: Allotment[] }>('/api/allotments'),
  createAllotment: (input: {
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
  }) =>
    requestJson<{ allotment: Allotment }>('/api/allotments', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAllotment: (
    id: number,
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
    }
  ) =>
    requestJson<{ allotment: Allotment }>(`/api/allotments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAllotment: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/allotments/${id}`, { method: 'DELETE' }),

  // Group Tours & Rooming List
  getGroupTours: () => requestJson<{ tours: GroupTour[] }>('/api/group-tours'),
  createGroupTour: (input: {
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
  }) =>
    requestJson<{ tour: GroupTour }>('/api/group-tours', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateGroupTourStatus: (id: number, status: GroupTourStatus) =>
    requestJson<{ tour: GroupTour }>(`/api/group-tours/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  assignBookingToGroupTour: (
    tourId: number,
    input: {
      bookingId: number;
      roomLabel?: string | null;
      roomType?: GroupRoomType | null;
      unassign?: boolean;
    }
  ) =>
    requestJson<{ booking: Booking }>(`/api/group-tours/${tourId}/assign`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Administrative Approval Requests
  getApprovals: () => requestJson<{ approvals: ApprovalRequest[] }>('/api/approvals'),
  createApproval: (input: {
    requestType: ApprovalRequestType;
    entityType: string;
    entityId?: number | null;
    amountMinor: number;
    reason: string;
    payload?: Record<string, unknown> | null;
  }) =>
    requestJson<{ approval: ApprovalRequest }>('/api/approvals', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  reviewApproval: (id: number, input: { decision: 'APPROVED' | 'REJECTED'; reviewNotes?: string | null }) =>
    requestJson<{ approval: ApprovalRequest; executedEntity?: unknown }>(`/api/approvals/${id}/review`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getSalesTargets: () => requestJson<{ targets: SalesTarget[] }>('/api/targets'),
  upsertSalesTarget: (input: {
    monthKey: string;
    userId?: number | null;
    targetSellingMinor: number;
    targetProfitMinor: number;
  }) =>
    requestJson<{ targets: SalesTarget[] }>('/api/targets', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  listBackups: () => requestJson<{ backups: BackupFileInfo[] }>('/api/backup/list'),

  createLocalBackup: () =>
    requestJson<{ ok: boolean; fileName: string; backupPath: string; settings: AppSettings; backups?: BackupFileInfo[] }>(
      '/api/backup/local',
      { method: 'POST' }
    ),

  downloadBackupByFileName: async (fileName: string) => {
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    const res = await fetch(`/api/backup/download/${encodeURIComponent(fileName)}`, { method: 'GET', headers });
    if (!res.ok) {
      throw new Error('تعذر تنزيل النسخة الاحتياطية المحددة');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  downloadBackup: async () => {
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    const res = await fetch('/api/backup/download', { method: 'POST', headers });
    if (!res.ok) {
      throw new Error('تعذر تنزيل النسخة الاحتياطية');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hawana-erp-backup-${new Date().toISOString().slice(0, 10)}.db`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  restoreBackup: (fileName: string) =>
    requestJson<{ ok: boolean; restoredFrom: string; safetySnapshot: string; backups: BackupFileInfo[] }>(
      `/api/backup/restore/${encodeURIComponent(fileName)}`,
      { method: 'POST' }
    ),

  // VAT Settlement, Year-End Close, Treasury Transfers, BSP Tickets, Recurring & Custodies
  settleVatPeriod: (input: {
    settlementDate: string;
    fromDate?: string | null;
    toDate?: string | null;
    outputVatMinor: number;
    inputVatMinor: number;
    paymentAccountCode?: string;
    notes?: string | null;
  }) =>
    requestJson<{ journalEntryId: number; netVatMinor: number }>('/api/accounting/vat-settle', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  closeFiscalYear: (closingDate: string) =>
    requestJson<{ journalEntryId: number; netProfitMinor: number; lockedUntil: string }>(
      '/api/accounting/year-end-close',
      {
        method: 'POST',
        body: JSON.stringify({ closingDate }),
      }
    ),

  getTreasuryTransfers: () => requestJson<{ transfers: TreasuryTransfer[] }>('/api/treasury-transfers'),
  createTreasuryTransfer: (input: {
    transferDate: string;
    fromAccountCode: string;
    toAccountCode: string;
    amountMinor: number;
    feeMinor?: number;
    notes?: string | null;
  }) =>
    requestJson<{ transfer: TreasuryTransfer }>('/api/treasury-transfers', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getBspTickets: () => requestJson<{ tickets: BspTicket[] }>('/api/bsp-tickets'),
  createBspTicket: (input: {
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
  }) =>
    requestJson<{ ticket: BspTicket }>('/api/bsp-tickets', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateBspTicketStatus: (id: number, status: BspTicketStatus) =>
    requestJson<{ ticket: BspTicket }>(`/api/bsp-tickets/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  settleBspTickets: (input: {
    ticketIds: number[];
    settlementDate: string;
    paymentAccountCode: string;
    bspCycleRef?: string | null;
  }) =>
    requestJson<{ settledCount: number; totalPayableMinor: number; journalEntryId: number }>(
      '/api/bsp-tickets/settle',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  getRecurringExpenses: () => requestJson<{ recurringExpenses: RecurringExpense[] }>('/api/recurring-expenses'),
  createRecurringExpense: (input: {
    title: string;
    category: string;
    expenseAccountCode: string;
    paymentAccountCode: string;
    vendorName?: string | null;
    amountMinor: number;
    frequency?: RecurringFrequency;
    nextDueDate: string;
  }) =>
    requestJson<{ recurringExpense: RecurringExpense }>('/api/recurring-expenses', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  generateRecurringExpense: (id: number) =>
    requestJson<{ expense: OperatingExpense; recurring: RecurringExpense }>(
      `/api/recurring-expenses/${id}/generate`,
      { method: 'POST' }
    ),
  toggleRecurringExpenseActive: (id: number) =>
    requestJson<{ recurringExpense: RecurringExpense }>(`/api/recurring-expenses/${id}/toggle`, {
      method: 'PATCH',
    }),

  getStaffCustodies: () => requestJson<{ custodies: StaffCustody[] }>('/api/staff-custodies'),
  createStaffCustody: (input: {
    userId?: number | null;
    holderName: string;
    purpose: string;
    disbursedDate: string;
    paymentAccountCode: string;
    amountMinor: number;
    notes?: string | null;
  }) =>
    requestJson<{ custody: StaffCustody }>('/api/staff-custodies', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  settleStaffCustody: (
    id: number,
    input: {
      spentMinor: number;
      returnedMinor: number;
      expenseAccountCode: string;
      returnAccountCode?: string;
      settledDate?: string;
      notes?: string | null;
    }
  ) =>
    requestJson<{ custody: StaffCustody }>(`/api/staff-custodies/${id}/settle`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Customer Loyalty Program & Phone-Linked Mobile App
  getLoyaltyOverview: (customerId?: number) =>
    requestJson<{
      settings: LoyaltySettings;
      customers: CustomerLoyaltySummary[];
      transactions: LoyaltyTransaction[];
      redemptionRequests: LoyaltyRedemptionRequest[];
    }>(`/api/loyalty/overview${customerId ? `?customerId=${customerId}` : ''}`),

  updateLoyaltySettings: (patch: Partial<LoyaltySettings>) =>
    requestJson<{ settings: LoyaltySettings }>('/api/loyalty/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  adjustLoyaltyPoints: (input: {
    customerId: number;
    pointsDelta: number;
    txType?: 'BONUS' | 'ADJUST';
    description: string;
  }) =>
    requestJson<{ transaction: LoyaltyTransaction }>('/api/loyalty/adjust', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  redeemLoyaltyPoints: (input: {
    customerId: number;
    pointsToRedeem: number;
    applyToBalance: boolean;
    description?: string | null;
  }) =>
    requestJson<{ transaction: LoyaltyTransaction }>('/api/loyalty/redeem', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  reviewLoyaltyRedemptionRequest: (
    requestId: number,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes?: string | null
  ) =>
    requestJson<{ request: LoyaltyRedemptionRequest }>(
      `/api/loyalty/redemption-requests/${requestId}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, reviewNotes }),
      }
    ),

  expireStaleLoyaltyPoints: () =>
    requestJson<{ customersAffected: number; totalExpiredPoints: number }>('/api/loyalty/expire-stale', {
      method: 'POST',
    }),

  generateCustomerPortalLink: (
    customerId: number,
    options?: { phoneE164?: string; regenerate?: boolean }
  ) =>
    requestJson<{ portalToken: string; phoneE164: string; portalEnabled: boolean }>(
      `/api/loyalty/customers/${customerId}/link`,
      {
        method: 'POST',
        body: JSON.stringify(options || {}),
      }
    ),

  toggleCustomerPortalLink: (customerId: number, enabled: boolean) =>
    requestJson<{ portalEnabled: boolean }>(`/api/loyalty/customers/${customerId}/link-status`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  queueCustomerPortalWhatsAppInvite: (customerId: number, portalUrl: string) =>
    requestJson<{ queued: boolean }>(`/api/loyalty/customers/${customerId}/whatsapp-invite`, {
      method: 'POST',
      body: JSON.stringify({ portalUrl }),
    }),

  // Public Phone-Verified Customer App Endpoints
  getCustomerPortalMeta: (token: string) =>
    requestJson<{ meta: CustomerPortalMetaPayload }>(
      `/api/public/customer/${encodeURIComponent(token)}/meta`
    ),

  verifyCustomerPortalPhone: (token: string, phone: string, rememberDevice = false) =>
    requestJson<{ token: string; account: CustomerPortalAccountPayload }>(
      `/api/public/customer/${encodeURIComponent(token)}/verify`,
      {
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ phone, rememberDevice }),
      }
    ),

  resumeCustomerPortalSession: async (token: string) => {
    const res = await fetch(`/api/public/customer/${encodeURIComponent(token)}/resume`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'HawanaCustomerApp' },
    });
    if (!res.ok) return null;
    return (await res.json()) as { token: string; account: CustomerPortalAccountPayload };
  },

  logoutCustomerPortalSession: async (token: string) => {
    await fetch(`/api/public/customer/${encodeURIComponent(token)}/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'HawanaCustomerApp' },
    }).catch(() => {});
  },

  submitCustomerRedemptionRequest: async (
    token: string,
    customerSessionToken: string,
    input: { pointsRequested: number; notes?: string | null }
  ) => {
    const res = await fetch(`/api/public/customer/${encodeURIComponent(token)}/redemption-request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerSessionToken}`,
      },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as {
      request?: LoyaltyRedemptionRequest;
      error?: string;
    };
    if (!res.ok || !body.request) {
      throw new Error(body.error || `خطأ في الخادم (${res.status})`);
    }
    return body.request;
  },

  submitCustomerQuoteRequest: async (
    token: string,
    customerSessionToken: string,
    input: {
      serviceType: BookingServiceType;
      destination: string;
      travelDate: string;
      returnDate?: string | null;
      travelersCount?: number;
      notes?: string | null;
    }
  ) => {
    const res = await fetch(`/api/public/customer/${encodeURIComponent(token)}/quote-request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerSessionToken}`,
      },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as {
      quotation?: Quotation;
      error?: string;
    };
    if (!res.ok || !body.quotation) {
      throw new Error(body.error || `خطأ في الخادم (${res.status})`);
    }
    return body.quotation;
  },

  getCustomerPortalAccount: async (token: string, customerSessionToken: string) => {
    const res = await fetch(`/api/public/customer/${encodeURIComponent(token)}/account`, {
      headers: { Authorization: `Bearer ${customerSessionToken}` },
    });
    if (!res.ok) {
      let msg = `خطأ في الخادم (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) msg = body.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return (await res.json()) as { account: CustomerPortalAccountPayload };
  },

  // Unified Customer App (/?app=1) Phone + OTP Login
  getUnifiedCustomerAppMeta: () =>
    requestJson<{
      meta: {
        companyName: string;
        brandTitle: string;
        companySlogan: string;
        logoDataUrl: string | null;
        programName: string;
        loyaltyEnabled: boolean;
      };
    }>('/api/public/customer-app/meta'),

  requestCustomerAppOtp: (phone: string) =>
    requestJson<{ sent: boolean; whatsappLive: boolean }>('/api/public/customer-app/request-otp', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),

  verifyCustomerAppOtp: (phone: string, code: string, rememberDevice = false) =>
    requestJson<{ portalToken: string; token: string; account: CustomerPortalAccountPayload }>(
      '/api/public/customer-app/verify-otp',
      {
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ phone, code, rememberDevice }),
      }
    ),

  resumeUnifiedCustomerAppSession: async () => {
    const res = await fetch('/api/public/customer-app/resume', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'HawanaCustomerApp' },
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      portalToken: string;
      token: string;
      account: CustomerPortalAccountPayload;
    };
  },

  logoutUnifiedCustomerAppSession: async () => {
    await fetch('/api/public/customer-app/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'HawanaCustomerApp' },
    }).catch(() => {});
  },
};
