import type { PrintDesignConfig } from './printDesign';

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';

export type PartyType = 'CUSTOMER' | 'SUPPLIER' | 'BOTH';

export type InvoiceType = 'SALE' | 'PURCHASE' | 'SALE_RETURN' | 'PURCHASE_RETURN';

export type PaymentMethod = 'CASH' | 'BANK' | 'CREDIT';

export type VoucherType = 'RECEIPT' | 'PAYMENT';

export type BookingServiceType = 'FLIGHT' | 'HOTEL' | 'PACKAGE' | 'VISA' | 'TRANSFER';

export type BookingStatus = 'DRAFT' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';

export type OutboxChannel = 'WHATSAPP' | 'EMAIL';

export type OutboxStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export type UserRole = 'ADMIN' | 'ACCOUNTANT' | 'AGENT' | 'VIEWER';

export type SellingCurrency = 'USD' | 'IQD';

export type SupplierCurrency = 'IQD' | 'USD' | 'EUR' | 'SAR';

export type UiAccentColor = 'teal' | 'navy' | 'royal' | 'emerald' | 'amber';
export type UiThemeMode = 'light' | 'dark';
export type UiSidebarStyle = 'dark' | 'light';
export type UiTableDensity = 'comfortable' | 'compact';
export type UiFontScale = 'sm' | 'md' | 'lg';
export type UiDateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY';
export type UiNumeralSystem = 'latn' | 'arab';
export type UiDefaultTab = 'dashboard' | 'bookings' | 'invoices' | 'vouchers' | 'reports';

export interface DashboardWidgetsVisibility {
  cashFlow: boolean;
  salesTarget: boolean;
  alerts: boolean;
  upcomingBookings: boolean;
  serviceProfitability: boolean;
  recentInvoices: boolean;
}

export interface UiPreferences {
  accentColor: UiAccentColor;
  themeMode: UiThemeMode;
  sidebarStyle: UiSidebarStyle;
  tableDensity: UiTableDensity;
  fontScale: UiFontScale;
  defaultTab: UiDefaultTab;
  dateFormat: UiDateFormat;
  numeralSystem: UiNumeralSystem;
  showRemotePortalNav: boolean;
  dashboardWidgets: DashboardWidgetsVisibility;
}

export interface AuthUser {
  userId: number;
  username: string;
  fullName: string;
  role: UserRole;
  tokenVersion?: number;
  uiPreferences?: UiPreferences;
}

export interface User {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  commissionPercent: number;
  whatsappPhoneE164?: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  action: string;
  entityType: string;
  entityId: number | null;
  actorName: string | null;
  details: string | null;
  createdAt: string;
}

export type VisaStage =
  | 'DOCS_RECEIVED'
  | 'APPOINTMENT_BOOKED'
  | 'EMBASSY_PROCESSING'
  | 'ISSUED'
  | 'REJECTED'
  | 'DELIVERED';

export type TravelAlertKind =
  | 'PASSPORT_EXPIRED'
  | 'PASSPORT_EXPIRING'
  | 'UPCOMING_TRAVEL'
  | 'UNPAID_BALANCE'
  | 'TIME_LIMIT_DUE'
  | 'VISA_APPOINTMENT_DUE'
  | 'VISA_DOCS_INCOMPLETE'
  | 'ALLOTMENT_RELEASE_DUE'
  | 'SUPPLIER_PAYABLE_DUE';

export interface TravelAlert {
  id: string;
  severity: 'HIGH' | 'MEDIUM';
  kind: TravelAlertKind;
  bookingId: number;
  bookingNumber: string;
  customerName: string;
  message: string;
  dueDate: string;
  allotmentId?: number;
}

export interface TravelerProfile {
  id: number;
  customerId: number;
  customerName?: string;
  fullName: string;
  passportNumber: string | null;
  nationality: string | null;
  passportExpiry: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface BookingAttachment {
  id: number;
  bookingId: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isCustomerVisible?: boolean;
  uploadedBy: string | null;
  createdAt: string;
}

export interface AgentCommissionRow {
  userId: number;
  fullName: string;
  username: string;
  commissionPercent: number;
  bookingsCount: number;
  totalSellingMinor: number;
  totalProfitMinor: number;
  totalCommissionMinor: number;
  paidCommissionMinor?: number;
  unpaidCommissionMinor?: number;
}

export interface Account {
  id: number;
  code: string;
  name: string;
  accountType: AccountType;
  parentId: number | null;
  isSystem: boolean;
  isActive: boolean;
}

export interface Party {
  id: number;
  partyType: PartyType;
  name: string;
  phoneE164: string | null;
  whatsappOptIn: boolean;
  taxNumber: string | null;
  accountId: number;
  creditLimitMinor?: number;
  paymentTermsDays?: number;
  notes: string | null;
  createdAt: string;
  balanceMinor?: number;
}

export interface JournalLineInput {
  accountId: number;
  debitMinor: number;
  creditMinor: number;
  memo?: string;
}

export interface JournalLine extends JournalLineInput {
  id: number;
  entryId: number;
  accountCode?: string;
  accountName?: string;
  accountType?: AccountType;
}

export interface JournalEntry {
  id: number;
  entryNumber: string;
  entryDate: string;
  description: string;
  referenceType: string | null;
  referenceId: number | null;
  status: 'POSTED' | 'REVERSED';
  reversedByEntryId: number | null;
  createdAt: string;
  lines: JournalLine[];
}

export interface VisaDocumentsChecklist {
  passportOriginal: boolean;
  personalPhoto: boolean;
  bankStatement: boolean;
  flightAndHotel: boolean;
  travelInsurance: boolean;
  appointmentConfirmed: boolean;
  notes?: string | null;
}

export interface BookingPassengerInput {
  fullName: string;
  passportNumber?: string | null;
  nationality?: string | null;
  passportExpiry?: string | null;
  visaDocs?: VisaDocumentsChecklist | null;
}

export interface BookingPassenger extends BookingPassengerInput {
  id: number;
  bookingId: number;
  visaDocs?: VisaDocumentsChecklist | null;
}

export interface FlightSegmentInfo {
  airlineCode?: string;
  flightNumber: string;
  origin: string;
  destination: string;
  departureDate: string;
  departureTime?: string;
  arrivalTime?: string;
  cabinClass?: 'ECONOMY' | 'BUSINESS' | 'FIRST';
}

export interface FlightServiceDetails {
  tripKind?: 'ROUND_TRIP' | 'ONE_WAY';
  cabinClass?: 'ECONOMY' | 'BUSINESS' | 'FIRST';
  baggageAllowance?: string;
  flightNumber?: string;
  departureTime?: string;
  arrivalTime?: string;
  terminal?: string;
  legs?: FlightSegmentInfo[];
}

export interface HotelServiceDetails {
  roomType?: 'SINGLE' | 'DOUBLE' | 'TRIPLE' | 'SUITE';
  roomsCount?: number;
  nightsCount?: number;
  mealPlan?: 'ROOM_ONLY' | 'BED_BREAKFAST' | 'HALF_BOARD' | 'FULL_BOARD' | 'ALL_INCLUSIVE';
  confirmationNumber?: string;
  checkInTime?: string;
  checkOutTime?: string;
  hotelAddress?: string;
}

export interface PackageServiceDetails {
  hotelCategory?: string;
  nightsCount?: number;
  includesTransfer?: boolean;
  activitiesSummary?: string;
}

export interface VisaServiceDetails {
  visaType?: 'TOURIST' | 'UMRAH' | 'BUSINESS' | 'SCHENGEN' | 'VISIT';
  entryType?: 'SINGLE' | 'MULTIPLE';
  processingSpeed?: 'STANDARD' | 'EXPRESS';
  appointmentDate?: string;
}

export interface TransferServiceDetails {
  pickupLocation?: string;
  dropoffLocation?: string;
  pickupTime?: string;
  vehicleType?: 'SEDAN' | 'SUV' | 'FAMILY_VAN' | 'BUS';
  transferKind?: 'AIRPORT_PICKUP' | 'AIRPORT_DROPOFF' | 'CITY_TO_CITY' | 'DAILY_CHARTER';
  flightNumber?: string;
}

export type BookingServiceDetails =
  | FlightServiceDetails
  | HotelServiceDetails
  | PackageServiceDetails
  | VisaServiceDetails
  | TransferServiceDetails;

export interface BookingServiceItemInput {
  serviceType: BookingServiceType;
  supplierId?: number | null;
  title: string;
  destination: string;
  startDate: string;
  endDate?: string | null;
  referenceCode?: string | null;
  providerName?: string | null;
  costCurrency?: string;
  exchangeRate?: number;
  costForeignMinor?: number;
  costMinor: number;
  sellingCurrency?: SellingCurrency;
  sellingExchangeRate?: number;
  sellingForeignMinor?: number;
  sellingMinor: number;
  details?: BookingServiceDetails | null;
}

export interface BookingServiceItem extends BookingServiceItemInput {
  id: number;
  bookingId: number;
  supplierName?: string | null;
}

export interface Booking {
  id: number;
  bookingNumber: string;
  serviceType: BookingServiceType;
  status: BookingStatus;
  customerId: number;
  customerName?: string;
  customerPhoneE164?: string | null;
  supplierId: number | null;
  supplierName?: string | null;
  agentUserId?: number | null;
  agentName?: string | null;
  agentCommissionMinor?: number;
  linkedInvoiceId?: number | null;
  linkedInvoiceNumber?: string | null;
  title: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  pnrReference: string | null;
  carrierOrHotel: string | null;
  serviceDetails?: BookingServiceDetails | null;
  serviceItems?: BookingServiceItem[];
  costCurrency: string;
  exchangeRate: number;
  costForeignMinor: number;
  costMinor: number;
  sellingCurrency?: SellingCurrency;
  sellingExchangeRate?: number;
  sellingForeignMinor?: number;
  sellingMinor: number;
  taxRatePercent: number;
  taxForeignMinor?: number;
  taxMinor: number;
  totalSellingForeignMinor?: number;
  totalSellingMinor: number;
  profitMinor: number;
  paidAmountMinor: number;
  supplierPaidMinor: number;
  journalEntryId: number | null;
  notes: string | null;
  customerNotes?: string | null;
  timeLimitDate?: string | null;
  cancellationFeeMinor?: number;
  visaStage?: VisaStage | null;
  visaStageUpdatedAt?: string | null;
  lastWhatsappReminderAt?: string | null;
  reminderOutboxStatus?: OutboxStatus | null;
  reminderScheduledAt?: string | null;
  taxMode?: BookingTaxMode;
  paxPricing?: BookingPaxPricing | null;
  groupTourId?: number | null;
  groupTourCode?: string | null;
  groupTourTitle?: string | null;
  allotmentId?: number | null;
  allotmentCode?: string | null;
  allotmentTitle?: string | null;
  allotmentUnits?: number;
  roomLabel?: string | null;
  roomType?: GroupRoomType | null;
  portalToken?: string | null;
  portalTokenExpiresAt?: string | null;
  createdAt: string;
  passengers?: BookingPassenger[];
  attachments?: BookingAttachment[];
}

export interface InvoiceLineInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  taxRatePercent: number;
}

export interface InvoiceLine extends InvoiceLineInput {
  id: number;
  invoiceId: number;
  lineSubtotalMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  partyId: number;
  partyName?: string;
  partyPhoneE164?: string | null;
  partyWhatsappOptIn?: boolean;
  bookingId?: number | null;
  invoiceDate: string;
  dueDate?: string | null;
  currencyCode?: string;
  exchangeRate?: number;
  foreignTotalMinor?: number;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  journalEntryId: number | null;
  status: 'ISSUED' | 'CANCELLED';
  notes: string | null;
  createdAt: string;
  items?: InvoiceLine[];
}

export type OverdueInvoiceReminderUrgency = 'STANDARD' | 'HIGH' | 'URGENT';

export interface OverdueInvoiceReminderSuggestion {
  invoiceId: number;
  invoiceNumber: string;
  partyId: number;
  partyName: string;
  phoneE164: string | null;
  whatsappOptIn: boolean;
  canQueueWhatsApp: boolean;
  invoiceDate: string;
  dueDate: string;
  daysOverdue: number;
  urgency: OverdueInvoiceReminderUrgency;
  urgencyLabel: string;
  suggestedTimingLabel: string;
  currencyCode: string;
  totalMinor: number;
  foreignTotalMinor: number;
  outstandingMinor: number;
  bookingId: number | null;
  alreadyQueued: boolean;
  outboxStatus: OutboxStatus | null;
  lastReminderAt: string | null;
}

export interface Voucher {
  id: number;
  voucherNumber: string;
  voucherType: VoucherType;
  paymentAccountCode: string;
  partyId: number;
  partyName?: string;
  partyPhoneE164?: string | null;
  bookingId?: number | null;
  bookingNumber?: string | null;
  serviceItemId?: number | null;
  voucherDate: string;
  currencyCode?: string;
  exchangeRate?: number;
  foreignAmountMinor?: number;
  amountMinor: number;
  fxDiffMinor?: number;
  gatewayFeeMinor?: number;
  notes: string | null;
  journalEntryId: number | null;
  createdAt: string;
}

export interface OutboxMessage {
  id: number;
  channel: OutboxChannel;
  recipientPhone: string;
  templateName: string;
  payloadJson: string;
  referenceType: string;
  referenceId: number;
  status: OutboxStatus;
  retryCount: number;
  lastError: string | null;
  providerMessageId: string | null;
  scheduledAt?: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface TrialBalanceRow {
  accountId: number;
  code: string;
  name: string;
  accountType: AccountType;
  totalDebitMinor: number;
  totalCreditMinor: number;
  netBalanceMinor: number;
}

export interface IncomeStatementReport {
  revenues: TrialBalanceRow[];
  expenses: TrialBalanceRow[];
  totalRevenueMinor: number;
  totalExpenseMinor: number;
  netProfitMinor: number;
}

export interface BalanceSheetReport {
  assets: TrialBalanceRow[];
  liabilities: TrialBalanceRow[];
  equity: TrialBalanceRow[];
  totalAssetsMinor: number;
  totalLiabilitiesMinor: number;
  totalEquityMinor: number;
  currentPeriodNetProfitMinor: number;
  totalLiabilitiesAndEquityMinor: number;
}

export interface PartyStatementRow {
  date: string;
  reference: string;
  description: string;
  debitMinor: number;
  creditMinor: number;
  runningBalanceMinor: number;
}

export interface ServiceProfitabilityRow {
  serviceType: BookingServiceType;
  bookingsCount: number;
  totalCostMinor: number;
  totalSellingMinor: number;
  totalTaxMinor: number;
  totalProfitMinor: number;
}

export type PrintPaperSize = 'A4' | 'THERMAL_80';

export type {
  PrintAccentColor,
  PrintDesignConfig,
  PrintFontScale,
  PrintLogoPosition,
  PrintLogoSize,
  PrintMarginSize,
  PrintTemplateStyle,
} from './printDesign';

export interface AppSettings {
  companyName: string;
  brandTitle?: string;
  companySlogan?: string;
  logoDataUrl?: string | null;
  stampDataUrl?: string | null;
  companyPhone?: string;
  companyEmail?: string;
  companyAddress?: string;
  licenseNumber?: string;
  printFooterNote?: string;
  printPaperSize?: PrintPaperSize;
  showQrOnVoucher?: boolean;
  printDesign?: PrintDesignConfig;
  currencyCode: string;
  taxNumber: string;
  defaultTaxRate: number;
  whatsappProviderConfigured: boolean;
  whatsappAgentEnabled?: boolean;
  whatsappAgentAdminPhone?: string | null;
  whatsappAgentWebhookConfigured?: boolean;
  whatsappAgentAiConfigured?: boolean;
  autoReminderEnabled?: boolean;
  autoReminderLeadHours?: number;
  autoDispatchReminders?: boolean;
  lastReminderRunAt?: string | null;
  dbPath: string;
  lastBackupAt?: string | null;
  fiscalLockDate?: string | null;
  currencyLocked?: boolean;
  hideCostAndProfitForAgents?: boolean;
  restrictAgentToOwnBookings?: boolean;
  autoBackupEnabled?: boolean;
  autoBackupIntervalHours?: number;
  lastAutoBackupAt?: string | null;
  highExpenseApprovalMinor?: number;
  maxAgentDiscountPercent?: number;
  requireApprovalForPostedCancel?: boolean;
  defaultUiPreferences?: UiPreferences;
}

export interface DailyCashClosingAccountRow {
  accountId: number;
  code: string;
  name: string;
  openingBalanceMinor: number;
  inflowsMinor: number;
  outflowsMinor: number;
  closingBalanceMinor: number;
}

export interface DailyCashClosingReport {
  dateIso: string;
  accounts: DailyCashClosingAccountRow[];
  totalOpeningMinor: number;
  totalInflowsMinor: number;
  totalOutflowsMinor: number;
  totalClosingMinor: number;
}

export interface MonthlyBookingDayPoint {
  day: number;
  label: string;
  dateIso: string;
  completedCount: number;
  cancelledCount: number;
}

export interface MonthlyBookingAnalytics {
  monthKey: string;
  monthLabel: string;
  completedCount: number;
  cancelledCount: number;
  activeConfirmedCount: number;
  draftCount: number;
  completedRevenueMinor: number;
  completionRatePercent: number;
  dailySeries: MonthlyBookingDayPoint[];
}

export type QuotationStatus = 'OPEN' | 'APPROVED' | 'CONVERTED' | 'REJECTED' | 'EXPIRED';

export type QuotationSource = 'STAFF' | 'CUSTOMER_APP';

export interface Quotation {
  id: number;
  quoteNumber: string;
  status: QuotationStatus;
  source?: QuotationSource;
  customerId: number | null;
  customerName: string;
  customerPhoneE164: string | null;
  agentUserId: number | null;
  agentName?: string | null;
  title: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  validUntil: string | null;
  sellingCurrency: SellingCurrency;
  sellingExchangeRate: number;
  taxRatePercent: number;
  totalCostMinor: number;
  totalSellingForeignMinor: number;
  totalSellingMinor: number;
  taxMinor: number;
  grandTotalMinor: number;
  serviceItems: BookingServiceItemInput[];
  notes: string | null;
  convertedBookingId: number | null;
  convertedBookingNumber?: string | null;
  createdAt: string;
}

export interface PackageTemplate {
  id: number;
  name: string;
  description: string | null;
  defaultDestination: string;
  defaultNights: number;
  sellingCurrency: SellingCurrency;
  serviceItems: BookingServiceItemInput[];
  notes: string | null;
  createdAt: string;
}

export interface OperatingExpense {
  id: number;
  expenseNumber: string;
  expenseDate: string;
  category: string;
  expenseAccountCode: string;
  expenseAccountName?: string;
  paymentAccountCode: string;
  paymentAccountName?: string;
  vendorName: string | null;
  currencyCode: string;
  exchangeRate: number;
  foreignAmountMinor: number;
  amountMinor: number;
  description: string;
  journalEntryId: number | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CommissionPayout {
  id: number;
  payoutNumber: string;
  userId: number;
  userName?: string;
  periodMonth: string;
  amountMinor: number;
  paymentAccountCode: string;
  payoutDate: string;
  journalEntryId: number | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface BankReconciliationLineRow {
  journalLineId: number;
  entryId: number;
  entryNumber: string;
  entryDate: string;
  description: string;
  memo: string | null;
  debitMinor: number;
  creditMinor: number;
  netChangeMinor: number;
  isReconciled: boolean;
  statementDate: string | null;
  statementRef: string | null;
  reconciledBy: string | null;
  reconciledAt: string | null;
}

export interface BankReconciliationSummary {
  accountId: number;
  accountCode: string;
  accountName: string;
  bookBalanceMinor: number;
  reconciledBalanceMinor: number;
  unreconciledDeltaMinor: number;
  reconciledCount: number;
  unreconciledCount: number;
  lines: BankReconciliationLineRow[];
}

export interface SalesTarget {
  id: number;
  monthKey: string;
  userId: number | null;
  userName?: string | null;
  targetSellingMinor: number;
  targetProfitMinor: number;
  updatedAt: string;
}

export interface AgingBucketSummary {
  bucket0_30Minor: number;
  bucket31_60Minor: number;
  bucket61_90Minor: number;
  bucketOver90Minor: number;
  totalMinor: number;
}

export interface PartyAgingRow extends AgingBucketSummary {
  partyId: number;
  partyName: string;
  partyType: PartyType;
  phoneE164: string | null;
  oldestDueDate: string;
  maxDaysOverdue: number;
  itemsCount: number;
}

export interface AgingReport {
  asOfDate: string;
  customers: PartyAgingRow[];
  suppliers: PartyAgingRow[];
  customerTotals: AgingBucketSummary;
  supplierTotals: AgingBucketSummary;
}

export interface CashFlowEventItem {
  id: string;
  dueDate: string;
  direction: 'INFLOW' | 'OUTFLOW';
  sourceType: 'BOOKING_RECEIPT' | 'INVOICE_RECEIPT' | 'SUPPLIER_PAYABLE' | 'PURCHASE_INVOICE';
  referenceNumber: string;
  partyName: string;
  description: string;
  amountMinor: number;
  horizon: 'OVERDUE' | 'NEXT_7_DAYS' | 'NEXT_30_DAYS';
}

export interface CashFlowForecastReport {
  asOfDate: string;
  currentLiquidCashMinor: number;
  overdueInflowMinor: number;
  overdueOutflowMinor: number;
  inflow7DaysMinor: number;
  outflow7DaysMinor: number;
  projectedCash7DaysMinor: number;
  inflow30DaysMinor: number;
  outflow30DaysMinor: number;
  projectedCash30DaysMinor: number;
  hasDeficitRisk: boolean;
  events: CashFlowEventItem[];
}

export interface MonthlyPerformancePoint {
  monthKey: string;
  monthLabel: string;
  bookingsCount: number;
  sellingMinor: number;
  profitMinor: number;
  targetSellingMinor: number;
  targetProfitMinor: number;
}

export interface AgentTargetProgressRow {
  userId: number;
  fullName: string;
  actualSellingMinor: number;
  actualProfitMinor: number;
  targetSellingMinor: number;
  targetProfitMinor: number;
  achievementPercent: number;
}

export interface SalesPerformanceReport {
  currentMonthKey: string;
  currentMonthLabel: string;
  previousMonthKey: string;
  lastYearMonthKey: string;
  currentSellingMinor: number;
  previousSellingMinor: number;
  lastYearSellingMinor: number;
  momSellingChangePercent: number | null;
  yoySellingChangePercent: number | null;
  currentProfitMinor: number;
  previousProfitMinor: number;
  momProfitChangePercent: number | null;
  companyTargetSellingMinor: number;
  companyTargetProfitMinor: number;
  companySellingProgressPercent: number;
  companyProfitProgressPercent: number;
  sixMonthSeries: MonthlyPerformancePoint[];
  agentProgress: AgentTargetProgressRow[];
}

export interface SupplierAnalyticsRow {
  supplierId: number;
  supplierName: string;
  bookingsCount: number;
  confirmedCount: number;
  cancelledCount: number;
  cancellationRatePercent: number;
  totalCostMinor: number;
  totalSellingMinor: number;
  totalProfitMinor: number;
  marginPercent: number;
  unpaidPayableMinor: number;
}

export interface DestinationAnalyticsRow {
  destination: string;
  bookingsCount: number;
  cancelledCount: number;
  totalSellingMinor: number;
  totalProfitMinor: number;
  marginPercent: number;
}

export interface BackupFileInfo {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

export type BookingTaxMode = 'FULL_SELLING' | 'PROFIT_MARGIN';

export interface BookingPaxPricing {
  adultsCount: number;
  adultUnitMinor: number;
  childrenCount: number;
  childUnitMinor: number;
  infantsCount: number;
  infantUnitMinor: number;
}

export type SupplierRefundClaimType =
  | 'FULL_REFUND'
  | 'PARTIAL_REFUND'
  | 'VOID_24H'
  | 'REISSUE_CHANGE';

export type SupplierRefundStatus =
  | 'REQUESTED'
  | 'AIRLINE_REVIEW'
  | 'SETTLED'
  | 'REJECTED';

export interface SupplierRefundClaim {
  id: number;
  claimNumber: string;
  bookingId: number;
  bookingNumber?: string;
  customerName?: string;
  supplierId: number | null;
  supplierName?: string | null;
  claimType: SupplierRefundClaimType;
  status: SupplierRefundStatus;
  requestedDate: string;
  referenceCode: string | null;
  expectedRefundMinor: number;
  supplierPenaltyMinor: number;
  settledRefundMinor: number;
  settlementAccountCode: string | null;
  settlementDate: string | null;
  journalEntryId: number | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface SupplierRefundsSummary {
  totalClaimsCount: number;
  pendingCount: number;
  settledCount: number;
  rejectedCount: number;
  totalExpectedRefundMinor: number;
  totalSettledRefundMinor: number;
  totalPenaltyMinor: number;
}

export type GroupTourStatus = 'OPEN' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
export type GroupRoomType = 'SINGLE' | 'DOUBLE' | 'TRIPLE' | 'QUAD';

export interface GroupTour {
  id: number;
  groupCode: string;
  title: string;
  destination: string;
  departureDate: string;
  returnDate: string | null;
  totalSeats: number;
  bookedSeats?: number;
  remainingSeats?: number;
  supplierId: number | null;
  supplierName?: string | null;
  hotelName: string | null;
  packageCostMinor: number;
  sellingPerSeatMinor: number;
  status: GroupTourStatus;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface GroupTourRoomingRow {
  bookingId: number;
  bookingNumber: string;
  customerName: string;
  roomLabel: string;
  roomType: GroupRoomType;
  seatsCount: number;
  passengerNames: string[];
  totalSellingMinor: number;
  paidAmountMinor: number;
  status: BookingStatus;
}

export interface GroupTourSummary {
  bookedSeats: number;
  remainingSeats: number;
  occupancyPercent: number;
  totalSellingMinor: number;
  totalCostMinor: number;
  totalProfitMinor: number;
  collectedMinor: number;
  roomingList: GroupTourRoomingRow[];
}

export type ApprovalRequestType =
  | 'BOOKING_CANCEL'
  | 'HIGH_DISCOUNT'
  | 'HIGH_OPEX'
  | 'CREDIT_NOTE';

export type ApprovalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface ApprovalRequest {
  id: number;
  requestNumber: string;
  requestType: ApprovalRequestType;
  entityType: string;
  entityId: number | null;
  requestedByUserId: number | null;
  requestedByName: string;
  amountMinor: number;
  reason: string;
  payloadJson: string | null;
  status: ApprovalRequestStatus;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
}

export interface BankCsvStatementRow {
  rowIndex: number;
  dateIso: string;
  description: string;
  reference: string | null;
  amountMinor: number;
}

export interface BankCsvMatchCandidate {
  statementRow: BankCsvStatementRow;
  matchedLine: BankReconciliationLineRow | null;
  confidence: 'EXACT' | 'DATE_WINDOW' | 'AMOUNT_ONLY' | 'UNMATCHED';
}

export interface PublicCustomerPortalPayload {
  companyName: string;
  brandTitle?: string;
  companySlogan?: string;
  logoDataUrl?: string | null;
  stampDataUrl?: string | null;
  companyPhone?: string;
  companyEmail?: string;
  companyAddress?: string;
  licenseNumber?: string;
  taxNumber?: string;
  printFooterNote?: string;
  printDesign?: PrintDesignConfig;
  bookingNumber: string;
  status: BookingStatus;
  serviceType: BookingServiceType;
  title: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  pnrReference: string | null;
  carrierOrHotel: string | null;
  visaStage: VisaStage | null;
  customerName: string;
  sellingCurrency: string;
  totalSellingDisplayMinor: number;
  paidDisplayMinor: number;
  remainingDisplayMinor: number;
  serviceItems: Array<{
    id: number;
    serviceType: BookingServiceType;
    title: string;
    destination: string;
    startDate: string;
    endDate: string | null;
    referenceCode: string | null;
    providerName: string | null;
    details: BookingServiceDetails | null;
  }>;
  passengers: Array<{
    fullName: string;
    passportNumberMasked: string | null;
    nationality: string | null;
  }>;
  attachments: Array<{
    id: number;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }>;
  notes: string | null;
  portalExpiresAt?: string | null;
}

export interface VatReturnReport {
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
}

export interface TreasuryTransfer {
  id: number;
  transferNumber: string;
  transferDate: string;
  fromAccountCode: string;
  fromAccountName?: string;
  toAccountCode: string;
  toAccountName?: string;
  amountMinor: number;
  feeMinor: number;
  notes: string | null;
  journalEntryId: number | null;
  createdBy: string | null;
  createdAt: string;
}

export type BspTicketStatus = 'ISSUED' | 'VOID' | 'REFUNDED' | 'REISSUED' | 'SETTLED';

export interface BspTicket {
  id: number;
  ticketNumber: string;
  bookingId: number | null;
  bookingNumber?: string | null;
  supplierId: number | null;
  supplierName?: string | null;
  customerId: number | null;
  customerName?: string | null;
  airlineCode: string;
  passengerName: string;
  pnrReference: string | null;
  issueDate: string;
  baseFareMinor: number;
  taxesMinor: number;
  commissionMinor: number;
  netPayableMinor: number;
  sellingMinor: number;
  status: BspTicketStatus;
  bspCycleRef: string | null;
  settledDate: string | null;
  settlementJournalEntryId: number | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export type RecurringFrequency = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export interface RecurringExpense {
  id: number;
  title: string;
  category: string;
  expenseAccountCode: string;
  expenseAccountName?: string;
  paymentAccountCode: string;
  paymentAccountName?: string;
  vendorName: string | null;
  amountMinor: number;
  frequency: RecurringFrequency;
  nextDueDate: string;
  lastGeneratedAt: string | null;
  isActive: boolean;
  createdBy: string | null;
  createdAt: string;
}

export type StaffCustodyStatus = 'OPEN' | 'SETTLED';

export interface StaffCustody {
  id: number;
  custodyNumber: string;
  userId: number | null;
  userName?: string | null;
  holderName: string;
  purpose: string;
  disbursedDate: string;
  paymentAccountCode: string;
  amountMinor: number;
  spentMinor: number;
  returnedMinor: number;
  expenseAccountCode: string | null;
  settledDate: string | null;
  status: StaffCustodyStatus;
  disburseJournalEntryId: number | null;
  settleJournalEntryId: number | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface PartyCreditCheckResult {
  hasLimit: boolean;
  creditLimitMinor: number;
  currentBalanceMinor: number;
  projectedBalanceMinor: number;
  exceeded: boolean;
  excessMinor: number;
}

export interface AgentQuotationConversionRow {
  userId: number;
  fullName: string;
  totalCount: number;
  convertedCount: number;
  conversionRatePercent: number;
  convertedValueMinor: number;
}

export interface QuotationConversionMetrics {
  totalQuotes: number;
  openCount: number;
  approvedCount: number;
  convertedCount: number;
  rejectedOrExpiredCount: number;
  conversionRatePercent: number;
  pipelineValueMinor: number;
  convertedValueMinor: number;
  byAgent: AgentQuotationConversionRow[];
}

export type LoyaltyTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';

export type LoyaltyTransactionType = 'EARN' | 'REDEEM' | 'BONUS' | 'ADJUST' | 'EXPIRE';

export interface LoyaltySettings {
  enabled: boolean;
  programName: string;
  pointsPer100Currency: number;
  bonusPointsPerBooking: number;
  redeemValuePerPointMinor: number;
  minRedeemPoints: number;
  silverThreshold: number;
  goldThreshold: number;
  platinumThreshold: number;
  silverMultiplierPercent: number;
  goldMultiplierPercent: number;
  platinumMultiplierPercent: number;
  pointsExpiryMonths: number;
}

export type LoyaltyRedemptionRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface LoyaltyRedemptionRequest {
  id: number;
  requestNumber: string;
  customerId: number;
  customerName?: string;
  customerPhone?: string | null;
  pointsRequested: number;
  discountAmountMinor: number;
  notes: string | null;
  status: LoyaltyRedemptionRequestStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  loyaltyTxId: number | null;
  createdAt: string;
}

export interface LoyaltyTierInfo {
  tier: LoyaltyTier;
  labelAr: string;
  nextTier: LoyaltyTier | null;
  nextTierLabelAr: string | null;
  pointsToNextTier: number;
  progressPercent: number;
}

export interface LoyaltyTransaction {
  id: number;
  customerId: number;
  customerName?: string;
  txType: LoyaltyTransactionType;
  pointsDelta: number;
  amountMinor: number;
  applyToBalance: boolean;
  referenceType: string | null;
  referenceId: number | null;
  description: string;
  journalEntryId: number | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CustomerLoyaltySummary {
  customerId: number;
  name: string;
  partyType: PartyType;
  phoneE164: string | null;
  whatsappOptIn: boolean;
  pointsBalance: number;
  lifetimeEarnedPoints: number;
  redeemedPoints: number;
  estimatedRedeemValueMinor: number;
  tier: LoyaltyTierInfo;
  balanceMinor: number;
  bookingsCount: number;
  totalSpentMinor: number;
  portalToken: string | null;
  portalEnabled: boolean;
  portalUpdatedAt: string | null;
}

export interface CustomerPortalMetaPayload {
  companyName: string;
  brandTitle: string;
  companySlogan: string;
  logoDataUrl: string | null;
  programName: string;
  loyaltyEnabled: boolean;
  customerFirstNameHint: string;
  phoneHint: string;
  linkEnabled: boolean;
}

export interface CustomerPortalStatementRow {
  date: string;
  reference: string;
  kind: 'BOOKING' | 'INVOICE' | 'VOUCHER' | 'LOYALTY_CREDIT' | 'FEE';
  description: string;
  debitMinor: number;
  creditMinor: number;
  runningBalanceMinor: number;
}

export interface CustomerPortalBookingItem {
  id: number;
  bookingNumber: string;
  serviceType: BookingServiceType;
  status: BookingStatus;
  title: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  pnrReference: string | null;
  carrierOrHotel: string | null;
  visaStage: VisaStage | null;
  sellingCurrency: string;
  totalSellingDisplayMinor: number;
  paidDisplayMinor: number;
  remainingDisplayMinor: number;
  totalSellingBaseMinor: number;
  paidBaseMinor: number;
  remainingBaseMinor: number;
  serviceItems: Array<{
    id: number;
    serviceType: BookingServiceType;
    title: string;
    destination: string;
    startDate: string;
    endDate: string | null;
    referenceCode: string | null;
    providerName: string | null;
    details: BookingServiceDetails | null;
  }>;
  passengers: Array<{
    fullName: string;
    passportNumberMasked: string | null;
    nationality: string | null;
  }>;
  attachments: Array<{
    id: number;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }>;
  notes: string | null;
}

export interface CustomerPortalAccountPayload {
  companyName: string;
  brandTitle: string;
  companySlogan: string;
  logoDataUrl: string | null;
  companyPhone: string;
  companyEmail: string;
  companyAddress: string;
  licenseNumber: string;
  currencyCode: string;
  loyaltySettings: LoyaltySettings;
  customer: {
    id: number;
    name: string;
    phoneMasked: string;
    createdAt: string;
  };
  loyalty: {
    pointsBalance: number;
    lifetimeEarnedPoints: number;
    redeemedPoints: number;
    estimatedRedeemValueMinor: number;
    tier: LoyaltyTierInfo;
    transactions: LoyaltyTransaction[];
    redemptionRequests: LoyaltyRedemptionRequest[];
  };
  financials: {
    totalChargedMinor: number;
    totalPaidMinor: number;
    totalLoyaltyCreditMinor: number;
    currentBalanceMinor: number;
    statementRows: CustomerPortalStatementRow[];
    invoices: Array<{
      id: number;
      invoiceNumber: string;
      invoiceType: InvoiceType;
      paymentMethod: PaymentMethod;
      invoiceDate: string;
      dueDate: string | null;
      currencyCode: string;
      foreignTotalMinor: number;
      totalMinor: number;
      status: 'ISSUED' | 'CANCELLED';
      notes: string | null;
    }>;
    vouchers: Array<{
      id: number;
      voucherNumber: string;
      voucherType: VoucherType;
      voucherDate: string;
      currencyCode: string;
      foreignAmountMinor: number;
      amountMinor: number;
      bookingNumber: string | null;
      notes: string | null;
    }>;
  };
  bookings: CustomerPortalBookingItem[];
}

export type AllotmentStatus = 'ACTIVE' | 'EXPIRED' | 'CLOSED';
export type AllotmentServiceType = 'FLIGHT' | 'HOTEL' | 'PACKAGE';

export interface Allotment {
  id: number;
  allotmentCode: string;
  supplierId: number | null;
  supplierName?: string | null;
  serviceType: AllotmentServiceType;
  title: string;
  destination: string;
  startDate: string;
  endDate: string | null;
  releaseDate: string | null;
  totalUnits: number;
  usedUnits: number;
  remainingUnits: number;
  unitCostMinor: number;
  depositMinor: number;
  status: AllotmentStatus;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export type SupplierPayableUrgency = 'OVERDUE' | 'DUE_SOON' | 'UPCOMING';

export interface SupplierPayableScheduleItem {
  id: string;
  sourceType: 'BOOKING' | 'PURCHASE_INVOICE';
  referenceId: number;
  referenceNumber: string;
  supplierId: number | null;
  supplierName: string;
  title: string;
  dueDate: string;
  daysUntilDue: number;
  urgency: SupplierPayableUrgency;
  totalObligationMinor: number;
  paidMinor: number;
  remainingMinor: number;
  bookingId?: number | null;
}

export interface SupplierPayablesReport {
  asOfDate: string;
  totalPayableMinor: number;
  overdueMinor: number;
  dueSoonMinor: number;
  upcomingMinor: number;
  itemsCount: number;
  items: SupplierPayableScheduleItem[];
}

export interface BackupHealthStatus {
  isOverdue: boolean;
  lastBackupAt: string | null;
  hoursSinceLastBackup: number | null;
  thresholdHours: number;
  message: string | null;
}

export type WhatsAppAgentChannel = 'WEBHOOK' | 'ERP_CONSOLE';
export type WhatsAppAgentLogStatus = 'SUCCESS' | 'UNAUTHORIZED' | 'ERROR';

export interface WhatsAppAgentLog {
  id: number;
  waMessageId: string | null;
  senderPhone: string;
  matchedUserId: number | null;
  matchedUserName: string | null;
  matchedRole: UserRole | null;
  channel: WhatsAppAgentChannel;
  userMessage: string;
  toolsExecuted: string[];
  agentReply: string | null;
  status: WhatsAppAgentLogStatus;
  createdAt: string;
}

export interface WhatsAppAgentChatMessage {
  role: 'user' | 'assistant';
  text: string;
  toolsExecuted?: string[];
  timestamp?: string;
}

export interface WhatsAppAgentChatResponse {
  reply: string;
  toolsExecuted: string[];
  mutatedData: boolean;
  logId: number | null;
}






