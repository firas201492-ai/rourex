import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Building2,
  Car,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Layers,
  Link2,
  MessageSquare,
  Package,
  Paperclip,
  Plane,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Stamp,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { apiClient } from '../api/client';
import {
  CURRENCY_LABELS_AR,
  SUPPLIER_COST_CURRENCIES,
  SYSTEM_SELLING_CURRENCIES,
  calculateBookingPricing,
  calculatePaxPricingTotal,
  convertForeignToBaseMinor,
  formatMoney,
  formatPlainDecimal,
  formatServiceDetailsBadges,
  getBookingReminderStatus,
  getExchangeRateDisplayConfig,
  isValidSellingCurrency,
  resolveInputRateFromMultiplier,
  resolveMultiplierFromInputRate,
  summarizeBookingServiceItems,
  toMinorUnits,
  type BookingReminderDisplayState,
} from '../core/accounting';
import { downloadCsvFile } from '../core/exportCsv';
import { copyTextToClipboard, resolvePublicAppOrigin } from '../core/loyalty';
import {
  BookingServiceCard,
  computeDraftCostBaseMinor,
  computeDraftSellingBaseMinor,
  computeDraftSellingForeignMinor,
  createServiceDraft,
  draftToServiceItemInput,
  duplicateServiceDraft,
  serviceItemToDraft,
  type ServiceDraftRow,
} from './BookingServiceCard';
import {
  getPrintStructureStyles,
  resolveEffectivePrintDesign,
} from '../core/printDesign';
import { triggerDocumentPrint } from '../core/printHelper';
import { AllotmentsPanel } from './AllotmentsPanel';
import { BookingVoucherModal } from './BookingVoucherModal';
import { BspTicketsPanel } from './BspTicketsPanel';
import { DispatchOrderModal } from './DispatchOrderModal';
import { GroupToursPanel } from './GroupToursPanel';
import {
  PrintDocumentFooter,
  PrintDocumentHeader,
  PrintSheetStructureOverlay,
  PrintWatermark,
} from './PrintDocumentChrome';
import { QuotationsPanel } from './QuotationsPanel';
import { SupplierRefundsPanel } from './SupplierRefundsPanel';
import { VisaPipelinePanel } from './VisaPipelinePanel';
import type {
  Account,
  Allotment,
  AppSettings,
  Booking,
  BookingPassengerInput,
  BookingPaxPricing,
  BookingServiceType,
  BookingStatus,
  BookingTaxMode,
  GroupRoomType,
  GroupTour,
  PackageTemplate,
  Party,
  SellingCurrency,
  TravelerProfile,
  User,
  VisaDocumentsChecklist,
  VisaStage,
} from '../core/types';

interface BookingsViewProps {
  bookings: Booking[];
  parties: Party[];
  users: User[];
  accounts: Account[];
  settings: AppSettings;
  showCreateModal: boolean;
  onOpenCreateModal: () => void;
  onCloseCreateModal: () => void;
  selectedBooking: Booking | null;
  onSelectBooking: (b: Booking | null) => void;
  onOpenInvoicePrint: (invoiceId: number) => void;
  onRefresh: () => Promise<void>;
  canEdit?: boolean;
  canCancel?: boolean;
  canManageAccounting?: boolean;
  hideCostAndProfit?: boolean;
  isAdmin?: boolean;
}

export const SERVICE_LABELS: Record<BookingServiceType, string> = {
  FLIGHT: 'تذكرة طيران',
  HOTEL: 'حجز فندق',
  PACKAGE: 'باقة سياحية',
  VISA: 'تأشيرة سفر',
  TRANSFER: 'نقل ومواصلات',
};

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  DRAFT: 'عرض سعر مبدئي',
  CONFIRMED: 'مؤكد ومرحّل',
  COMPLETED: 'مكتمل',
  CANCELLED: 'ملغى',
};

const STATUS_TEXT_CLASS: Record<BookingStatus, string> = {
  DRAFT: 'text-amber-700',
  CONFIRMED: 'text-teal-700',
  COMPLETED: 'text-emerald-700',
  CANCELLED: 'text-red-700',
};

const REMINDER_STATUS_META: Record<
  BookingReminderDisplayState,
  { label: string; textClass: string }
> = {
  SENT: { label: 'تم الإرسال', textClass: 'text-emerald-700' },
  DUE: { label: 'مستحق الآن', textClass: 'text-amber-700' },
  SCHEDULED: { label: 'مجدول تلقائياً', textClass: 'text-teal-700' },
  FAILED: { label: 'فشل الإرسال', textClass: 'text-red-700' },
  SKIPPED: { label: 'متخطى', textClass: 'text-slate-500' },
  UNSCHEDULED: { label: 'بانتظار الجدولة', textClass: 'text-slate-600' },
  NOT_APPLICABLE: { label: '—', textClass: 'text-slate-400' },
};

export function BookingsView({
  bookings,
  parties,
  users,
  accounts,
  settings,
  showCreateModal,
  onOpenCreateModal,
  onCloseCreateModal,
  selectedBooking,
  onSelectBooking,
  onOpenInvoicePrint,
  onRefresh,
  canEdit = true,
  canCancel = true,
  canManageAccounting = true,
  hideCostAndProfit = false,
  isAdmin = false,
}: BookingsViewProps) {
  const [bookingSection, setBookingSection] = useState<'bookings' | 'quotations' | 'visas' | 'groups' | 'allotments' | 'refunds' | 'bsp'>('bookings');
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState<'ALL' | BookingServiceType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BookingStatus>('ALL');
  const [voucherBooking, setVoucherBooking] = useState<Booking | null>(null);
  const [dispatchBooking, setDispatchBooking] = useState<Booking | null>(null);

  const customers = useMemo(
    () => parties.filter((p) => p.partyType === 'CUSTOMER' || p.partyType === 'BOTH'),
    [parties]
  );
  const suppliers = useMemo(
    () => parties.filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH'),
    [parties]
  );
  const activeAgents = useMemo(
    () => users.filter((u) => u.isActive),
    [users]
  );
  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'ASSET' && a.code.startsWith('110'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const baseCurrency: SellingCurrency = isValidSellingCurrency(settings.currencyCode)
    ? settings.currencyCode
    : 'USD';

  // Create / Edit Booking Form State
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [customerNameInput, setCustomerNameInput] = useState<string>(() => (customers[0] ? customers[0].name : ''));
  const [customerPhoneInput, setCustomerPhoneInput] = useState<string>('');
  const [agentUserId, setAgentUserId] = useState<string>('');
  const [overallTitle, setOverallTitle] = useState('');
  const [sellingCurrency, setSellingCurrency] = useState<SellingCurrency>(baseCurrency);
  const [sellingExchangeRateInput, setSellingExchangeRateInput] = useState<string>('1');
  const [timeLimitDate, setTimeLimitDate] = useState<string>('');
  const [serviceDrafts, setServiceDrafts] = useState<ServiceDraftRow[]>(() => [
    createServiceDraft('FLIGHT', suppliers[0] ? String(suppliers[0].id) : '', undefined, baseCurrency),
  ]);
  const [taxRate, setTaxRate] = useState(String(settings.defaultTaxRate));
  const [taxEditedManually, setTaxEditedManually] = useState(false);
  const [taxMode, setTaxMode] = useState<BookingTaxMode>('FULL_SELLING');
  const [showPaxCalculator, setShowPaxCalculator] = useState(false);
  const [paxAdultsCount, setPaxAdultsCount] = useState('1');
  const [paxAdultUnit, setPaxAdultUnit] = useState('');
  const [paxChildrenCount, setPaxChildrenCount] = useState('0');
  const [paxChildUnit, setPaxChildUnit] = useState('');
  const [paxInfantsCount, setPaxInfantsCount] = useState('0');
  const [paxInfantUnit, setPaxInfantUnit] = useState('');
  const [groupTourId, setGroupTourId] = useState<string>('');
  const [roomLabel, setRoomLabel] = useState<string>('');
  const [roomType, setRoomType] = useState<GroupRoomType>('DOUBLE');
  const [groupToursList, setGroupToursList] = useState<GroupTour[]>([]);
  const [allotmentId, setAllotmentId] = useState<string>('');
  const [allotmentUnits, setAllotmentUnits] = useState<string>('1');
  const [allotmentsList, setAllotmentsList] = useState<Allotment[]>([]);
  const [confirmImmediately, setConfirmImmediately] = useState(true);
  const [allowCreditOverride, setAllowCreditOverride] = useState(false);
  const [queueWhatsApp, setQueueWhatsApp] = useState(true);
  const [notes, setNotes] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');
  const [passengers, setPassengers] = useState<BookingPassengerInput[]>([
    { fullName: '', passportNumber: '', nationality: 'سعودي', passportExpiry: '' },
  ]);
  const [showPassportsForTransfer, setShowPassportsForTransfer] = useState(false);
  const [travelers, setTravelers] = useState<TravelerProfile[]>([]);
  const [selectedTravelerPickId, setSelectedTravelerPickId] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (showCreateModal) return;
    setEditingBooking(null);
    setSellingCurrency(baseCurrency);
    setSellingExchangeRateInput('1');
    setTaxRate(String(settings.defaultTaxRate));
    setTaxEditedManually(false);
    setTaxMode('FULL_SELLING');
    setTimeLimitDate('');
    setGroupTourId('');
    setRoomLabel('');
    setRoomType('DOUBLE');
    setAllotmentId('');
    setAllotmentUnits('1');
    setCustomerNotes('');
    setAllowCreditOverride(false);
    setServiceDrafts((prev) =>
      prev.map((row) =>
        row.costAmount === '' && row.sellingAmount === ''
          ? {
              ...row,
              costCurrency: baseCurrency,
              exchangeRate: '1',
            }
          : row
      )
    );
  }, [baseCurrency, settings.defaultTaxRate, showCreateModal]);

  useEffect(() => {
    if (!showCreateModal || editingBooking || taxEditedManually) return;
    const allFlights = serviceDrafts.length > 0 && serviceDrafts.every((d) => d.serviceType === 'FLIGHT');
    setTaxRate(allFlights ? '0' : String(settings.defaultTaxRate));
  }, [showCreateModal, editingBooking, taxEditedManually, serviceDrafts, settings.defaultTaxRate]);

  // Detail modal payment, cancellation, and attachment states
  const [payDirection, setPayDirection] = useState<'CUSTOMER_RECEIPT' | 'SUPPLIER_PAYMENT'>('CUSTOMER_RECEIPT');
  const [payAccount, setPayAccount] = useState<string>('1102');
  const [payCurrency, setPayCurrency] = useState<string>(baseCurrency);
  const [payRateInput, setPayRateInput] = useState<string>('1');
  const [payAmount, setPayAmount] = useState('');
  const [payGatewayFee, setPayGatewayFee] = useState('');
  const [payBookedEquivalent, setPayBookedEquivalent] = useState('');
  const [payServiceItemId, setPayServiceItemId] = useState<string>('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payQueueWa, setPayQueueWa] = useState(true);
  const [visaDocsDraft, setVisaDocsDraft] = useState<Record<number, VisaDocumentsChecklist>>({});
  const [visaDocsSaving, setVisaDocsSaving] = useState(false);
  const [visaDocsNotice, setVisaDocsNotice] = useState<string | null>(null);
  const [showCancelPanel, setShowCancelPanel] = useState(false);
  const [cancelPenaltyAmount, setCancelPenaltyAmount] = useState('0');
  const [cancelRefundAmount, setCancelRefundAmount] = useState('0');
  const [cancelRefundAccount, setCancelRefundAccount] = useState('1102');
  const [showCreditNotePanel, setShowCreditNotePanel] = useState(false);
  const [creditNoteAmount, setCreditNoteAmount] = useState('');
  const [creditNoteReason, setCreditNoteReason] = useState('');
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [attachmentCustomerVisible, setAttachmentCustomerVisible] = useState(true);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [portalNotice, setPortalNotice] = useState<{ text: string; url?: string; expiresAt?: string | null } | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  // Package templates state inside Create/Edit modal
  const [packageTemplates, setPackageTemplates] = useState<PackageTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [showSaveTemplateBox, setShowSaveTemplateBox] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  const matchedCustomer = useMemo(() => {
    const q = customerNameInput.trim().toLowerCase();
    if (!q) return null;
    return customers.find((c) => c.name.trim().toLowerCase() === q) || null;
  }, [customers, customerNameInput]);

  useEffect(() => {
    if (!showCreateModal) return;
    let active = true;
    apiClient
      .listTravelers(matchedCustomer?.id)
      .then((res) => {
        if (active) setTravelers(res.travelers);
      })
      .catch(() => {
        if (active) setTravelers([]);
      });
    return () => {
      active = false;
    };
  }, [showCreateModal, matchedCustomer?.id]);

  useEffect(() => {
    if (!showCreateModal) return;
    let active = true;
    apiClient
      .getPackageTemplates()
      .then((res) => {
        if (active) setPackageTemplates(res.templates);
      })
      .catch(() => {
        if (active) setPackageTemplates([]);
      });
    apiClient
      .getGroupTours()
      .then((res) => {
        if (active) setGroupToursList(res.tours);
      })
      .catch(() => {
        if (active) setGroupToursList([]);
      });
    apiClient
      .getAllotments()
      .then((res) => {
        if (active) setAllotmentsList(res.allotments.filter((a) => a.status === 'ACTIVE' && a.remainingUnits > 0));
      })
      .catch(() => {
        if (active) setAllotmentsList([]);
      });
    return () => {
      active = false;
    };
  }, [showCreateModal]);

  useEffect(() => {
    if (!selectedBooking) {
      setVisaDocsDraft({});
      setVisaDocsNotice(null);
      return;
    }
    const nextMap: Record<number, VisaDocumentsChecklist> = {};
    for (const pax of selectedBooking.passengers || []) {
      nextMap[pax.id] = {
        passportOriginal: Boolean(pax.visaDocs?.passportOriginal),
        personalPhoto: Boolean(pax.visaDocs?.personalPhoto),
        bankStatement: Boolean(pax.visaDocs?.bankStatement),
        flightAndHotel: Boolean(pax.visaDocs?.flightAndHotel),
        travelInsurance: Boolean(pax.visaDocs?.travelInsurance),
        appointmentConfirmed: Boolean(pax.visaDocs?.appointmentConfirmed),
        notes: pax.visaDocs?.notes || '',
      };
    }
    setVisaDocsDraft(nextMap);
    setVisaDocsNotice(null);
  }, [selectedBooking]);

  const sellingRateConfig = useMemo(
    () => getExchangeRateDisplayConfig(sellingCurrency, baseCurrency),
    [sellingCurrency, baseCurrency]
  );

  const isOperationalEdit = Boolean(editingBooking && editingBooking.status !== 'DRAFT');

  const filteredBookings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookings.filter((b) => {
      if (serviceFilter !== 'ALL' && b.serviceType !== serviceFilter) return false;
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.bookingNumber.toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q) ||
        b.destination.toLowerCase().includes(q) ||
        (b.customerName || '').toLowerCase().includes(q) ||
        (b.pnrReference || '').toLowerCase().includes(q)
      );
    });
  }, [bookings, search, serviceFilter, statusFilter]);

  const parsedSellingRateInput = Number(sellingExchangeRateInput) || 1;

  const liveTotalCostMinor = useMemo(
    () => serviceDrafts.reduce((sum, d) => sum + computeDraftCostBaseMinor(d, baseCurrency), 0),
    [serviceDrafts, baseCurrency]
  );

  const liveTotalSellingForeignMinor = useMemo(
    () => serviceDrafts.reduce((sum, d) => sum + computeDraftSellingForeignMinor(d), 0),
    [serviceDrafts]
  );

  const liveTotalSellingMinor = useMemo(
    () =>
      serviceDrafts.reduce(
        (sum, d) => sum + computeDraftSellingBaseMinor(d, baseCurrency, sellingCurrency, parsedSellingRateInput),
        0
      ),
    [serviceDrafts, baseCurrency, sellingCurrency, parsedSellingRateInput]
  );

  const livePricing = useMemo(() => {
    try {
      if (liveTotalSellingMinor <= 0) return null;
      return calculateBookingPricing({
        costMinor: liveTotalCostMinor,
        sellingMinor: liveTotalSellingMinor,
        taxRatePercent: Number(taxRate) || 0,
        taxMode,
      });
    } catch {
      return null;
    }
  }, [liveTotalCostMinor, liveTotalSellingMinor, taxRate, taxMode]);

  const parsedPaxPricing: BookingPaxPricing | null = useMemo(() => {
    if (!showPaxCalculator) return null;
    try {
      return {
        adultsCount: Math.max(0, Math.round(Number(paxAdultsCount || 0))),
        adultUnitMinor: paxAdultUnit.trim() ? toMinorUnits(paxAdultUnit) : 0,
        childrenCount: Math.max(0, Math.round(Number(paxChildrenCount || 0))),
        childUnitMinor: paxChildUnit.trim() ? toMinorUnits(paxChildUnit) : 0,
        infantsCount: Math.max(0, Math.round(Number(paxInfantsCount || 0))),
        infantUnitMinor: paxInfantUnit.trim() ? toMinorUnits(paxInfantUnit) : 0,
      };
    } catch {
      return null;
    }
  }, [
    showPaxCalculator,
    paxAdultsCount,
    paxAdultUnit,
    paxChildrenCount,
    paxChildUnit,
    paxInfantsCount,
    paxInfantUnit,
  ]);

  const livePaxCalculatedMinor = useMemo(
    () => (parsedPaxPricing ? calculatePaxPricingTotal(parsedPaxPricing).totalMinor : 0),
    [parsedPaxPricing]
  );

  const liveForeignTaxMinor = useMemo(() => {
    const pct = Number(taxRate) || 0;
    return Math.round((liveTotalSellingForeignMinor * pct) / 100);
  }, [liveTotalSellingForeignMinor, taxRate]);

  const liveForeignGrandTotalMinor = liveTotalSellingForeignMinor + liveForeignTaxMinor;

  const selectedAgent = useMemo(
    () => activeAgents.find((u) => String(u.id) === agentUserId) || null,
    [activeAgents, agentUserId]
  );

  const liveCommissionMinor = useMemo(() => {
    if (!livePricing || !selectedAgent || livePricing.profitMinor <= 0) return 0;
    return Math.round((livePricing.profitMinor * selectedAgent.commissionPercent) / 100);
  }, [livePricing, selectedAgent]);

  const isTransferOnlyBooking = useMemo(
    () => serviceDrafts.length > 0 && serviceDrafts.every((d) => d.serviceType === 'TRANSFER'),
    [serviceDrafts]
  );

  function handleServiceDraftChange(
    uid: string,
    updater: (prev: ServiceDraftRow) => ServiceDraftRow
  ) {
    setServiceDrafts((prev) => prev.map((row) => (row.uid === uid ? updater(row) : row)));
  }

  function handleSellingCurrencyChange(nextCurrency: SellingCurrency) {
    setSellingCurrency(nextCurrency);
    const cfg = getExchangeRateDisplayConfig(nextCurrency, baseCurrency);
    setSellingExchangeRateInput(String(cfg.defaultInputRate));
  }

  function handleAddServiceDraft(type: BookingServiceType) {
    const defaultSupplier = suppliers[0] ? String(suppliers[0].id) : '';
    const lastDraft = serviceDrafts[serviceDrafts.length - 1];
    const inheritedDate = lastDraft?.startDate || new Date().toISOString().slice(0, 10);
    setServiceDrafts((prev) => [...prev, createServiceDraft(type, defaultSupplier, inheritedDate, baseCurrency)]);
  }

  function handleDuplicateServiceDraft(uid: string) {
    setServiceDrafts((prev) => {
      const idx = prev.findIndex((d) => d.uid === uid);
      if (idx === -1) return prev;
      const copy = duplicateServiceDraft(prev[idx]);
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }

  function handleRemoveServiceDraft(uid: string) {
    setServiceDrafts((prev) => (prev.length <= 1 ? prev : prev.filter((d) => d.uid !== uid)));
  }

  function handleApplyPackageTemplate(templateIdStr: string) {
    setSelectedTemplateId(templateIdStr);
    setTemplateNotice(null);
    if (!templateIdStr) return;
    const tpl = packageTemplates.find((t) => String(t.id) === templateIdStr);
    if (!tpl) return;

    const todayStr = new Date().toISOString().slice(0, 10);
    const tplSellCurr: SellingCurrency = isValidSellingCurrency(tpl.sellingCurrency)
      ? tpl.sellingCurrency
      : baseCurrency;
    setSellingCurrency(tplSellCurr);
    setSellingExchangeRateInput(
      String(getExchangeRateDisplayConfig(tplSellCurr, baseCurrency).defaultInputRate)
    );
    if (!overallTitle.trim()) {
      setOverallTitle(tpl.name);
    }
    if (tpl.notes && !notes.trim()) {
      setNotes(tpl.notes);
    }
    if (tpl.serviceItems && tpl.serviceItems.length > 0) {
      setServiceDrafts(
        tpl.serviceItems.map((si) => {
          const d = serviceItemToDraft(
            {
              ...si,
              startDate: si.startDate || todayStr,
              sellingCurrency: tplSellCurr,
            },
            baseCurrency
          );
          if (!d.startDate) d.startDate = todayStr;
          return d;
        })
      );
    }
    setTemplateNotice(`تمت تعبئة بنود قالب «${tpl.name}» بنجاح، يمكنك تعديل الأسعار أو التواريخ قبل الحفظ.`);
  }

  async function handleSaveCurrentAsTemplate() {
    const name = newTemplateName.trim();
    if (!name) {
      setFormError('يرجى كتابة اسم لقالب الباقة قبل الحفظ');
      return;
    }
    setFormError(null);
    setTemplateNotice(null);
    setSavingTemplate(true);
    try {
      const items = serviceDrafts.map((d) =>
        draftToServiceItemInput(d, baseCurrency, sellingCurrency, parsedSellingRateInput)
      );
      const res = await apiClient.createPackageTemplate({
        name,
        description: overallTitle.trim() || null,
        defaultDestination: items[0]?.destination || 'وجهة سياحية',
        defaultNights: 4,
        sellingCurrency,
        serviceItems: items,
        notes: notes.trim() || null,
      });
      setPackageTemplates((prev) => [res.template, ...prev]);
      setNewTemplateName('');
      setShowSaveTemplateBox(false);
      setSelectedTemplateId(String(res.template.id));
      setTemplateNotice(`تم حفظ الباقة «${res.template.name}» في مكتبة القوالب الجاهزة.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ قالب الباقة');
    } finally {
      setSavingTemplate(false);
    }
  }

  async function openBookingDetail(id: number) {
    setDetailError(null);
    setAttachmentNotice(null);
    setPortalNotice(null);
    setShowCancelPanel(false);
    setShowCreditNotePanel(false);
    setCreditNoteAmount('');
    setCreditNoteReason('');
    setCancelPenaltyAmount('0');
    setCancelRefundAmount('0');
    setCancelRefundAccount(cashBankAccounts[0]?.code || '1102');
    setPayAmount('');
    setPayGatewayFee('');
    setPayBookedEquivalent('');
    setPayDirection('CUSTOMER_RECEIPT');
    setPayCurrency(baseCurrency);
    setPayRateInput('1');
    setPayServiceItemId('');
    setPayAccount(cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102');
    try {
      const res = await apiClient.getBookingById(id);
      onSelectBooking(res.booking);
      setCreditNoteAmount(formatPlainDecimal(res.booking.totalSellingMinor));
      if (res.booking.sellingCurrency && isValidSellingCurrency(res.booking.sellingCurrency)) {
        const bCurr = res.booking.sellingCurrency;
        setPayCurrency(bCurr);
        const cfg = getExchangeRateDisplayConfig(bCurr, baseCurrency);
        setPayRateInput(
          bCurr === baseCurrency
            ? '1'
            : String(resolveInputRateFromMultiplier(res.booking.sellingExchangeRate ?? 1, bCurr, baseCurrency) || cfg.defaultInputRate)
        );
      }
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر فتح ملف الحجز');
    }
  }

  function handleOpenNewBookingModal() {
    setEditingBooking(null);
    setCustomerNameInput(customers[0] ? customers[0].name : '');
    setCustomerPhoneInput('');
    setAgentUserId('');
    setOverallTitle('');
    setSellingCurrency(baseCurrency);
    setSellingExchangeRateInput('1');
    setTimeLimitDate('');
    const defaultDraft = createServiceDraft('FLIGHT', suppliers[0] ? String(suppliers[0].id) : '', undefined, baseCurrency);
    setServiceDrafts([defaultDraft]);
    setTaxEditedManually(false);
    setTaxRate('0');
    setTaxMode('FULL_SELLING');
    setShowPaxCalculator(false);
    setPaxAdultsCount('1');
    setPaxAdultUnit('');
    setPaxChildrenCount('0');
    setPaxChildUnit('');
    setPaxInfantsCount('0');
    setPaxInfantUnit('');
    setGroupTourId('');
    setRoomLabel('');
    setRoomType('DOUBLE');
    setAllotmentId('');
    setAllotmentUnits('1');
    setConfirmImmediately(true);
    setAllowCreditOverride(false);
    setQueueWhatsApp(true);
    setNotes('');
    setCustomerNotes('');
    setPassengers([{ fullName: '', passportNumber: '', nationality: 'سعودي', passportExpiry: '' }]);
    setFormError(null);
    onOpenCreateModal();
  }

  function handleOpenEditBooking(booking: Booking) {
    setEditingBooking(booking);
    setCustomerNameInput(booking.customerName || '');
    setCustomerPhoneInput(booking.customerPhoneE164 || '');
    setAgentUserId(booking.agentUserId ? String(booking.agentUserId) : '');
    setOverallTitle(booking.title || '');
    const sellCurr: SellingCurrency =
      booking.sellingCurrency && isValidSellingCurrency(booking.sellingCurrency)
        ? booking.sellingCurrency
        : baseCurrency;
    setSellingCurrency(sellCurr);
    setSellingExchangeRateInput(
      sellCurr === baseCurrency
        ? '1'
        : String(resolveInputRateFromMultiplier(booking.sellingExchangeRate ?? 1, sellCurr, baseCurrency))
    );
    setTimeLimitDate(booking.timeLimitDate || '');
    setTaxEditedManually(true);
    setTaxRate(String(booking.taxRatePercent ?? settings.defaultTaxRate));
    setTaxMode(booking.taxMode === 'PROFIT_MARGIN' ? 'PROFIT_MARGIN' : 'FULL_SELLING');
    if (booking.paxPricing) {
      setShowPaxCalculator(true);
      setPaxAdultsCount(String(booking.paxPricing.adultsCount ?? 1));
      setPaxAdultUnit(booking.paxPricing.adultUnitMinor ? formatPlainDecimal(booking.paxPricing.adultUnitMinor) : '');
      setPaxChildrenCount(String(booking.paxPricing.childrenCount ?? 0));
      setPaxChildUnit(booking.paxPricing.childUnitMinor ? formatPlainDecimal(booking.paxPricing.childUnitMinor) : '');
      setPaxInfantsCount(String(booking.paxPricing.infantsCount ?? 0));
      setPaxInfantUnit(booking.paxPricing.infantUnitMinor ? formatPlainDecimal(booking.paxPricing.infantUnitMinor) : '');
    } else {
      setShowPaxCalculator(false);
    }
    setGroupTourId(booking.groupTourId ? String(booking.groupTourId) : '');
    setRoomLabel(booking.roomLabel || '');
    setRoomType(booking.roomType || 'DOUBLE');
    setNotes(booking.notes || '');
    setCustomerNotes(booking.customerNotes || '');
    setAllowCreditOverride(false);

    if (booking.serviceItems && booking.serviceItems.length > 0) {
      setServiceDrafts(booking.serviceItems.map((si) => serviceItemToDraft(si, baseCurrency)));
    } else {
      setServiceDrafts([
        serviceItemToDraft(
          {
            serviceType: booking.serviceType,
            supplierId: booking.supplierId,
            title: booking.title,
            destination: booking.destination,
            startDate: booking.travelDate,
            endDate: booking.returnDate,
            referenceCode: booking.pnrReference,
            providerName: booking.carrierOrHotel,
            costCurrency: booking.costCurrency,
            exchangeRate: booking.exchangeRate,
            costForeignMinor: booking.costForeignMinor,
            costMinor: booking.costMinor,
            sellingCurrency: sellCurr,
            sellingExchangeRate: booking.sellingExchangeRate,
            sellingForeignMinor: booking.sellingForeignMinor,
            sellingMinor: booking.sellingMinor,
            details: booking.serviceDetails,
          },
          baseCurrency
        ),
      ]);
    }

    setPassengers(
      booking.passengers && booking.passengers.length > 0
        ? booking.passengers.map((p) => ({
            fullName: p.fullName,
            passportNumber: p.passportNumber || '',
            nationality: p.nationality || '',
            passportExpiry: p.passportExpiry || '',
          }))
        : [{ fullName: '', passportNumber: '', nationality: 'سعودي', passportExpiry: '' }]
    );
    setFormError(null);
    onSelectBooking(null);
    onOpenCreateModal();
  }

  function handlePickTraveler(travelerIdStr: string) {
    setSelectedTravelerPickId(travelerIdStr);
    if (!travelerIdStr) return;
    const tr = travelers.find((t) => String(t.id) === travelerIdStr);
    if (!tr) return;
    const entry: BookingPassengerInput = {
      fullName: tr.fullName,
      passportNumber: tr.passportNumber || '',
      nationality: tr.nationality || '',
      passportExpiry: tr.passportExpiry || '',
    };
    setPassengers((prev) => {
      const emptyIdx = prev.findIndex((p) => !p.fullName.trim());
      if (emptyIdx !== -1) {
        return prev.map((p, idx) => (idx === emptyIdx ? entry : p));
      }
      return [...prev, entry];
    });
    setSelectedTravelerPickId('');
  }

  function handleExportBookingsCsv() {
    const headers = [
      'رقم الحجز',
      'مرجع PNR',
      'الخدمة / البرنامج',
      'النوع',
      'الوجهة',
      'العميل',
      'تاريخ السفر',
      'تاريخ العودة',
      'مهلة الإصدار Time Limit',
      'عملة البيع',
      'إجمالي البيع',
      'المدفوع',
      'المتبقي',
      ...(hideCostAndProfit ? [] : ['الربح']),
      'حالة تذكير واتساب',
      'آخر تذكير واتساب',
      'الحالة',
    ];
    const rows = filteredBookings.map((b) => {
      const remaining = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
      const remState = getBookingReminderStatus(b);
      return [
        b.bookingNumber,
        b.pnrReference || '',
        b.title,
        SERVICE_LABELS[b.serviceType] || b.serviceType,
        b.destination,
        b.customerName || '',
        b.travelDate,
        b.returnDate || '',
        b.timeLimitDate || '',
        b.sellingCurrency || baseCurrency,
        formatPlainDecimal(b.totalSellingMinor),
        formatPlainDecimal(b.paidAmountMinor),
        b.status === 'CANCELLED' ? '0.00' : formatPlainDecimal(remaining),
        ...(hideCostAndProfit ? [] : [formatPlainDecimal(b.profitMinor)]),
        REMINDER_STATUS_META[remState].label,
        b.lastWhatsappReminderAt || b.reminderScheduledAt || '',
        BOOKING_STATUS_LABELS[b.status] || b.status,
      ];
    });
    downloadCsvFile(`bookings-${new Date().toISOString().slice(0, 10)}`, headers, rows);
  }

  function addPassengerRow() {
    setPassengers((prev) => [
      ...prev,
      { fullName: '', passportNumber: '', nationality: '', passportExpiry: '' },
    ]);
  }

  function removePassengerRow(idx: number) {
    if (passengers.length <= 1) return;
    setPassengers((prev) => prev.filter((_, i) => i !== idx));
  }

  function updatePassenger(idx: number, field: keyof BookingPassengerInput, value: string) {
    setPassengers((prev) => prev.map((p, i) => (i === idx ? { ...p, [field]: value } : p)));
  }

  async function handleCreateOrUpdateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (editingBooking && editingBooking.status !== 'DRAFT') {
      setSaving(true);
      try {
        const res = await apiClient.updateBooking(editingBooking.id, {
          pnrReference:
            serviceDrafts.map((d) => d.referenceCode.trim()).filter(Boolean).join(' · ') || null,
          carrierOrHotel:
            serviceDrafts.map((d) => d.providerName.trim()).filter(Boolean).join(' · ') || null,
          timeLimitDate: timeLimitDate.trim() || null,
          notes: notes.trim() || null,
          customerNotes: customerNotes.trim() || null,
          groupTourId: groupTourId ? Number(groupTourId) : null,
          roomLabel: roomLabel.trim() || null,
          roomType: groupTourId ? roomType : null,
          serviceItems: serviceDrafts.map((d) => {
            const built = draftToServiceItemInput(d, baseCurrency, sellingCurrency, parsedSellingRateInput);
            return {
              serviceType: d.serviceType,
              supplierId: d.supplierId ? Number(d.supplierId) : null,
              title: d.title || 'خدمة',
              destination: d.destination || editingBooking.destination,
              startDate: d.startDate || editingBooking.travelDate,
              endDate: d.endDate || null,
              referenceCode: d.referenceCode.trim() || null,
              providerName: d.providerName.trim() || null,
              costCurrency: d.costCurrency,
              exchangeRate: 1,
              costForeignMinor: 0,
              costMinor: 0,
              sellingMinor: 1,
              details: built.details,
            };
          }),
          passengers: passengers.filter((p) => p.fullName.trim().length > 0),
        });
        await onRefresh();
        setEditingBooking(null);
        onCloseCreateModal();
        onSelectBooking(res.booking);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'تعذر تحديث بيانات الحجز');
      } finally {
        setSaving(false);
      }
      return;
    }

    const cleanCustomerName = customerNameInput.trim();
    if (!cleanCustomerName) {
      setFormError('يرجى كتابة اسم العميل أو اختياره من القائمة');
      return;
    }

    let sellingExchangeRateMultiplier = 1;
    let serviceItems;
    let summary;
    try {
      sellingExchangeRateMultiplier =
        sellingCurrency === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(Number(sellingExchangeRateInput), sellingCurrency, baseCurrency);
      serviceItems = serviceDrafts.map((d) =>
        draftToServiceItemInput(d, baseCurrency, sellingCurrency, parsedSellingRateInput)
      );
      summary = summarizeBookingServiceItems(serviceItems, overallTitle.trim() || null, {
        baseCurrency,
        sellingCurrency,
        sellingExchangeRate: sellingExchangeRateMultiplier,
      });
    } catch (validationErr) {
      setFormError(validationErr instanceof Error ? validationErr.message : 'يرجى التحقق من بيانات الخدمات');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        serviceType: summary.primaryServiceType,
        customerId: matchedCustomer ? matchedCustomer.id : null,
        customerName: matchedCustomer ? undefined : cleanCustomerName,
        customerPhoneE164: !matchedCustomer && customerPhoneInput.trim() ? customerPhoneInput.trim() : null,
        supplierId: summary.primarySupplierId,
        agentUserId: agentUserId ? Number(agentUserId) : null,
        title: summary.title,
        destination: summary.destination,
        travelDate: summary.travelDate,
        returnDate: summary.returnDate,
        pnrReference: summary.pnrReference,
        carrierOrHotel: summary.carrierOrHotel,
        serviceDetails: summary.serviceDetails,
        serviceItems: summary.items,
        costCurrency: summary.items.length === 1 ? summary.items[0].costCurrency : baseCurrency,
        exchangeRate: summary.items.length === 1 ? summary.items[0].exchangeRate : 1,
        costForeignMinor: summary.items.length === 1 ? summary.items[0].costForeignMinor : summary.costMinor,
        costMinor: summary.costMinor,
        sellingCurrency,
        sellingExchangeRate: sellingExchangeRateMultiplier,
        sellingForeignMinor: summary.sellingForeignMinor,
        sellingMinor: summary.sellingMinor,
        taxRatePercent: Number(taxRate || '0'),
        taxMode,
        paxPricing: parsedPaxPricing,
        groupTourId: groupTourId ? Number(groupTourId) : null,
        allotmentId: allotmentId ? Number(allotmentId) : null,
        allotmentUnits: allotmentId ? Math.max(1, Math.round(Number(allotmentUnits) || 1)) : 1,
        roomLabel: roomLabel.trim() || null,
        roomType: groupTourId ? roomType : null,
        timeLimitDate: timeLimitDate.trim() || null,
        confirmImmediately,
        allowCreditOverride: isAdmin ? allowCreditOverride : false,
        queueWhatsApp,
        notes: notes.trim() || null,
        customerNotes: customerNotes.trim() || null,
        passengers: passengers.filter((p) => p.fullName.trim().length > 0),
      };

      if (editingBooking) {
        const updated = await apiClient.updateBooking(editingBooking.id, payload);
        await onRefresh();
        setEditingBooking(null);
        onCloseCreateModal();
        onSelectBooking(updated.booking);
      } else {
        await apiClient.createBooking(payload);
        await onRefresh();
        onCloseCreateModal();
      }

      setOverallTitle('');
      setCustomerPhoneInput('');
      setSellingCurrency(baseCurrency);
      setSellingExchangeRateInput('1');
      setTimeLimitDate('');
      setServiceDrafts([createServiceDraft('FLIGHT', suppliers[0] ? String(suppliers[0].id) : '', undefined, baseCurrency)]);
      setNotes('');
      setCustomerNotes('');
      setTaxEditedManually(false);
      setAllowCreditOverride(false);
      setShowPassportsForTransfer(false);
      setPassengers([{ fullName: '', passportNumber: '', nationality: 'سعودي', passportExpiry: '' }]);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ الحجز');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusAction(action: 'confirm' | 'complete', creditOverride = false) {
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      const res =
        action === 'confirm'
          ? await apiClient.confirmBooking(selectedBooking.id, true, isAdmin ? creditOverride : false)
          : await apiClient.completeBooking(selectedBooking.id);
      onSelectBooking(res.booking);
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر تحديث حالة الحجز');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleConfirmCancelBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    setPortalNotice(null);
    try {
      const penaltyMinor = cancelPenaltyAmount ? toMinorUnits(cancelPenaltyAmount) : 0;
      const refundMinor = cancelRefundAmount ? toMinorUnits(cancelRefundAmount) : 0;
      const res = await apiClient.cancelBooking(selectedBooking.id, {
        penaltyMinor,
        refundMinor,
        refundAccountCode: cancelRefundAccount,
      });
      setShowCancelPanel(false);
      if (res.approvalRequired && res.approval) {
        setPortalNotice({
          text: `تم رفع طلب الموافقة الإدارية لإلغاء الحجز (${res.approval.requestNumber}) إلى المدير العام.`,
        });
      } else if (res.booking) {
        onSelectBooking(res.booking);
      }
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر إلغاء الحجز');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleCopyBookingPortalLink(regenerate = false) {
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    setPortalNotice(null);
    try {
      const res = await apiClient.getBookingPortalToken(selectedBooking.id, regenerate);
      const baseOrigin = resolvePublicAppOrigin() || window.location.origin;
      const url = `${baseOrigin}/?portal=${encodeURIComponent(res.portalToken)}`;
      const copied = await copyTextToClipboard(url);
      setPortalNotice({
        text: regenerate
          ? copied
            ? 'تم تجديد وإصدار رابط بوابة عميل جديد ونسخه (تم إبطال الرابط السابق):'
            : 'تم تجديد وإصدار رابط بوابة عميل جديد (تم إبطال الرابط السابق):'
          : copied
            ? 'تم تجهيز ونسخ رابط بوابة متابعة العميل الآمنة:'
            : 'تم تجهيز رابط بوابة متابعة العميل الآمنة (يمكنك فتحه أو نسخه أدناه):',
        url,
        expiresAt: res.expiresAt,
      });
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر توليد رابط متابعة العميل');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleRevokeBookingPortalLink() {
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      await apiClient.revokeBookingPortalToken(selectedBooking.id);
      setPortalNotice({ text: 'تم تعطيل وإلغاء صلاحية رابط بوابة العميل السابق فوراً.' });
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر تعطيل رابط البوابة');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleIssueTaxInvoice() {
    if (!selectedBooking) return;
    if (selectedBooking.linkedInvoiceId) {
      onSelectBooking(null);
      onOpenInvoicePrint(selectedBooking.linkedInvoiceId);
      return;
    }
    setDetailBusy(true);
    setDetailError(null);
    try {
      const res = await apiClient.issueBookingInvoice(selectedBooking.id);
      await onRefresh();
      onSelectBooking(null);
      onOpenInvoicePrint(res.invoice.id);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر إصدار الفاتورة الضريبية');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleIssueCreditNote(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    setPortalNotice(null);
    try {
      const amountMinor = toMinorUnits(creditNoteAmount);
      if (amountMinor <= 0) throw new Error('يرجى إدخال مبلغ استرداد صحيح أكبر من صفر');
      const res = await apiClient.issueBookingCreditNote(selectedBooking.id, {
        amountMinor,
        reason: creditNoteReason.trim() || null,
      });
      setShowCreditNotePanel(false);
      if (res.approvalRequired && res.approval) {
        setPortalNotice({
          text: `تم رفع طلب موافقة إدارية للإشعار الدائن (${res.approval.requestNumber}) للمدير العام.`,
        });
        await onRefresh();
      } else if (res.invoice) {
        await onRefresh();
        onSelectBooking(null);
        onOpenInvoicePrint(res.invoice.id);
      }
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر إصدار الإشعار الدائن');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleDetailVisaStageChange(nextStage: VisaStage) {
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      const res = await apiClient.updateBookingVisaStage(selectedBooking.id, nextStage, false);
      onSelectBooking(res.booking);
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر تحديث مرحلة التأشيرة');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleSaveVisaDocs() {
    if (!selectedBooking || !selectedBooking.passengers || selectedBooking.passengers.length === 0) return;
    setVisaDocsSaving(true);
    setVisaDocsNotice(null);
    setDetailError(null);
    try {
      const items = selectedBooking.passengers.map((p) => ({
        passengerId: p.id,
        visaDocs: visaDocsDraft[p.id] || {
          passportOriginal: false,
          personalPhoto: false,
          bankStatement: false,
          flightAndHotel: false,
          travelInsurance: false,
          appointmentConfirmed: false,
          notes: '',
        },
      }));
      const res = await apiClient.updateBookingVisaDocs(selectedBooking.id, items);
      onSelectBooking(res.booking);
      setVisaDocsNotice('تم حفظ حالة مستندات التأشيرة للمسافرين بنجاح.');
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر حفظ مستندات التأشيرة');
    } finally {
      setVisaDocsSaving(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      const enteredMinor = toMinorUnits(payAmount);
      if (enteredMinor <= 0) throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
      const gatewayFeeMinor =
        payDirection === 'CUSTOMER_RECEIPT' &&
        (payAccount === '1102' || payAccount === '1104') &&
        payGatewayFee.trim()
          ? toMinorUnits(payGatewayFee)
          : 0;
      const multiplier =
        payCurrency === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(Number(payRateInput), payCurrency, baseCurrency);
      const baseAmountMinor =
        payCurrency === baseCurrency ? enteredMinor : convertForeignToBaseMinor(enteredMinor, multiplier);
      const bookedEqMinor =
        payBookedEquivalent.trim() && Number(payBookedEquivalent) > 0
          ? toMinorUnits(payBookedEquivalent)
          : undefined;

      const selectedItem =
        payDirection === 'SUPPLIER_PAYMENT' && payServiceItemId
          ? (selectedBooking.serviceItems || []).find((si) => String(si.id) === payServiceItemId)
          : undefined;

      const res = await apiClient.recordBookingPayment(selectedBooking.id, {
        direction: payDirection,
        paymentAccountCode: payAccount,
        currencyCode: payCurrency,
        exchangeRate: multiplier,
        foreignAmountMinor: enteredMinor,
        amountMinor: baseAmountMinor,
        gatewayFeeMinor,
        bookedEquivalentMinor: bookedEqMinor,
        serviceItemId: selectedItem ? selectedItem.id : null,
        supplierId: selectedItem?.supplierId ?? null,
        voucherDate: payDate,
        queueWhatsApp: payQueueWa,
      });
      onSelectBooking(res.booking);
      setPayAmount('');
      setPayGatewayFee('');
      setPayBookedEquivalent('');
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر تسجيل الدفعة');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleAttachmentUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedBooking) return;
    setAttachmentNotice(null);
    setDetailError(null);
    setUploadingAttachment(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('تعذر قراءة الملف المحدد'));
        reader.readAsDataURL(file);
      });
      const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      await apiClient.uploadBookingAttachment(selectedBooking.id, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64: base64Part,
        isCustomerVisible: attachmentCustomerVisible,
      });
      const refreshed = await apiClient.getBookingById(selectedBooking.id);
      onSelectBooking(refreshed.booking);
      setAttachmentNotice(`تم رفع المرفق "${file.name}" بنجاح.`);
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر رفع المرفق');
    } finally {
      setUploadingAttachment(false);
    }
  }

  async function handleToggleAttachmentVisibility(attId: number, nextVisible: boolean) {
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      await apiClient.toggleAttachmentVisibility(attId, nextVisible);
      const refreshed = await apiClient.getBookingById(selectedBooking.id);
      onSelectBooking(refreshed.booking);
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر تحديث صلاحية ظهور المرفق');
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleDeleteAttachment(attId: number) {
    if (!selectedBooking) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      await apiClient.deleteBookingAttachment(attId);
      const refreshed = await apiClient.getBookingById(selectedBooking.id);
      onSelectBooking(refreshed.booking);
      await onRefresh();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'تعذر حذف المرفق');
    } finally {
      setDetailBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">إدارة الحجوزات والرحلات السياحية</h2>
          <p className="text-sm text-slate-500 mt-1">
            تذاكر الطيران، الفنادق، الباقات، عروض الأسعار، والتأشيرات مع ربط مباشر ببيانات المسافرين والقيود المحاسبية
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {bookingSection === 'bookings' && (
            <button
              type="button"
              onClick={handleExportBookingsCsv}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 text-teal-700" />
              <span>تصدير Excel</span>
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={handleOpenNewBookingModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>حجز / عرض سعر جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation: Bookings | Quotations | Visa Pipeline | Group Tours | Supplier Refunds */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={() => setBookingSection('bookings')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'bookings' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Plane className="w-3.5 h-3.5 text-teal-700" />
          <span>سجل الحجوزات ({bookings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setBookingSection('quotations')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'quotations' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileText className="w-3.5 h-3.5 text-teal-700" />
          <span>عروض الأسعار</span>
        </button>
        <button
          type="button"
          onClick={() => setBookingSection('visas')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'visas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Stamp className="w-3.5 h-3.5 text-teal-700" />
          <span>تتبع التأشيرات</span>
        </button>
        <button
          type="button"
          onClick={() => setBookingSection('groups')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'groups' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-3.5 h-3.5 text-teal-700" />
          <span>الرحلات الجماعية والغرف</span>
        </button>
        <button
          type="button"
          onClick={() => setBookingSection('allotments')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'allotments' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Layers className="w-3.5 h-3.5 text-teal-700" />
          <span>حصص المخزون</span>
        </button>
        <button
          type="button"
          onClick={() => setBookingSection('refunds')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'refunds' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5 text-teal-700" />
          <span>استرجاعات الموردين</span>
        </button>
        <button
          type="button"
          onClick={() => setBookingSection('bsp')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            bookingSection === 'bsp' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Plane className="w-3.5 h-3.5 text-teal-700" />
          <span>تذاكر IATA / BSP</span>
        </button>
      </div>

      {bookingSection === 'quotations' && (
        <QuotationsPanel
          parties={parties}
          users={users}
          settings={settings}
          canEdit={canEdit}
          hideCostAndProfit={hideCostAndProfit}
          onConvertedBooking={async (newBookingId) => {
            setBookingSection('bookings');
            await openBookingDetail(newBookingId);
          }}
          onRefresh={onRefresh}
        />
      )}

      {bookingSection === 'visas' && (
        <VisaPipelinePanel
          bookings={bookings}
          canEdit={canEdit}
          onOpenBookingDetail={(b) => openBookingDetail(b.id)}
          onRefresh={onRefresh}
        />
      )}

      {bookingSection === 'groups' && (
        <GroupToursPanel
          bookings={bookings}
          parties={parties}
          settings={settings}
          canEdit={canEdit}
          canManageAccounting={canManageAccounting}
          hideCostAndProfit={hideCostAndProfit}
          onRefresh={onRefresh}
        />
      )}

      {bookingSection === 'allotments' && (
        <AllotmentsPanel
          parties={parties}
          settings={settings}
          canEdit={canEdit}
          hideCostAndProfit={hideCostAndProfit}
          onRefresh={onRefresh}
        />
      )}

      {bookingSection === 'refunds' && (
        <SupplierRefundsPanel
          bookings={bookings}
          parties={parties}
          accounts={accounts}
          settings={settings}
          canEdit={canEdit}
          canManageAccounting={canManageAccounting}
          hideCostAndProfit={hideCostAndProfit}
          onRefresh={onRefresh}
        />
      )}

      {bookingSection === 'bsp' && (
        <BspTicketsPanel
          bookings={bookings}
          parties={parties}
          accounts={accounts}
          settings={settings}
          canEdit={canEdit}
          canManageAccounting={canManageAccounting}
          hideCostAndProfit={hideCostAndProfit}
          onRefresh={onRefresh}
        />
      )}

      {bookingSection === 'bookings' && (
        <>
          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full">
                {(
                  [
                    ['ALL', 'كل الخدمات'],
                    ['FLIGHT', 'طيران'],
                    ['HOTEL', 'فنادق'],
                    ['PACKAGE', 'باقات'],
                    ['VISA', 'تأشيرات'],
                    ['TRANSFER', 'نقل'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setServiceFilter(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      serviceFilter === key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                aria-label="تصفية حسب حالة الحجز"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | BookingStatus)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
              >
                <option value="ALL">كل الحالات</option>
                <option value="DRAFT">عرض سعر مبدئي</option>
                <option value="CONFIRMED">مؤكد ومرحّل</option>
                <option value="COMPLETED">مكتمل</option>
                <option value="CANCELLED">ملغى</option>
              </select>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث برقم الحجز، PNR، العميل أو الوجهة..."
                aria-label="بحث في الحجوزات"
                className="w-full pr-9 pl-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>
          </div>

          {/* Bookings Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredBookings.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                لا توجد حجوزات مطابقة. اضغط «حجز / عرض سعر جديد» لإضافة أول حجز سياحي.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-2 py-2.5">المرجع</th>
                      <th className="text-right font-semibold px-2 py-2.5">الخدمة والحجز</th>
                      <th className="text-right font-semibold px-2 py-2.5">العميل</th>
                      <th className="text-right font-semibold px-2 py-2.5">السفر</th>
                      <th className="text-left font-semibold px-2 py-2.5">
                        {hideCostAndProfit ? 'قيمة البيع' : 'البيع / الربح'}
                      </th>
                      <th className="text-left font-semibold px-2 py-2.5">المتبقي</th>
                      <th className="text-right font-semibold px-2 py-2.5">تذكير واتساب</th>
                      <th className="text-right font-semibold px-2 py-2.5">الحالة</th>
                      <th className="text-left font-semibold px-2 py-2.5">إدارة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBookings.map((b) => {
                      const remaining = Math.max(0, b.totalSellingMinor - b.paidAmountMinor);
                      const reminderState = getBookingReminderStatus(b);
                      const reminderMeta = REMINDER_STATUS_META[reminderState];
                      const reminderTimestamp = b.lastWhatsappReminderAt || b.reminderScheduledAt;
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-2 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            <div>{b.bookingNumber}</div>
                            {b.pnrReference && (
                              <div className="text-[11px] font-normal text-slate-500">{b.pnrReference}</div>
                            )}
                          </td>
                          <td className="px-2 py-2.5 max-w-[155px]">
                            <div className="font-semibold text-slate-900 truncate" title={b.title}>{b.title}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {SERVICE_LABELS[b.serviceType]}
                              {b.serviceItems && b.serviceItems.length > 1 ? ` (${b.serviceItems.length} خدمات)` : ''}
                              {' · '}
                              {b.destination}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-800 font-medium max-w-[95px]">
                            <div className="truncate" title={b.customerName}>{b.customerName}</div>
                          </td>
                          <td className="px-2 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                            <span className="inline-block" dir="ltr">{b.travelDate}</span>
                          </td>
                          <td className="px-2 py-2.5 text-left font-mono tabular-nums whitespace-nowrap" dir="ltr">
                            {b.sellingCurrency &&
                            b.sellingCurrency !== settings.currencyCode &&
                            b.totalSellingForeignMinor ? (
                              <div>
                                <div className="font-semibold text-slate-900">
                                  {formatMoney(b.totalSellingForeignMinor, b.sellingCurrency)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  ≈ {formatMoney(b.totalSellingMinor, settings.currencyCode)}
                                </div>
                              </div>
                            ) : (
                              <div className="font-semibold text-slate-900">
                                {formatMoney(b.totalSellingMinor, settings.currencyCode)}
                              </div>
                            )}
                            {!hideCostAndProfit && (
                              <div className="text-[11px] font-semibold text-emerald-700">
                                +{formatMoney(b.profitMinor, settings.currencyCode)}
                              </div>
                            )}
                          </td>
                          <td
                            className={`px-2 py-2.5 text-left font-mono font-semibold tabular-nums whitespace-nowrap ${
                              remaining > 0 && b.status !== 'CANCELLED' ? 'text-amber-700' : 'text-slate-500'
                            }`}
                            dir="ltr"
                          >
                            {b.status === 'CANCELLED' ? '—' : formatMoney(remaining, settings.currencyCode)}
                          </td>
                          <td className="px-2 py-2.5 whitespace-nowrap">
                            <div className={`inline-flex items-center gap-1 text-xs font-semibold ${reminderMeta.textClass}`}>
                              {reminderState === 'SENT' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                              {(reminderState === 'SCHEDULED' || reminderState === 'DUE') && (
                                <Clock className="w-3.5 h-3.5 shrink-0" />
                              )}
                              {reminderState === 'FAILED' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                              {(reminderState === 'UNSCHEDULED' || reminderState === 'SKIPPED') && (
                                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>{reminderMeta.label}</span>
                            </div>
                            {reminderTimestamp && reminderState !== 'NOT_APPLICABLE' && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums" dir="ltr">
                                {reminderTimestamp.slice(0, 16)}
                              </div>
                            )}
                          </td>
                          <td className={`px-2 py-2.5 text-xs font-semibold whitespace-nowrap ${STATUS_TEXT_CLASS[b.status]}`}>
                            {BOOKING_STATUS_LABELS[b.status]}
                          </td>
                          <td className="px-2.5 py-2.5 text-left whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openBookingDetail(b.id)}
                              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                            >
                              ملف الحجز
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create / Edit Booking Modal */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingBooking ? `تعديل الحجز ${editingBooking.bookingNumber}` : 'إنشاء حجز سياحي جديد'}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl p-6 my-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Plane className="w-5 h-5 text-teal-700" />
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {editingBooking
                      ? isOperationalEdit
                        ? `تحديث البيانات التشغيلية للحجز (${editingBooking.bookingNumber})`
                        : `تعديل عرض السعر / الحجز (${editingBooking.bookingNumber})`
                      : 'إنشاء حجز أو عرض سعر سياحي'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isOperationalEdit
                      ? 'الحجز مرحّل محاسبياً: يمكنك تحديث أرقام المراجع PNR، الفنادق، مهلة الإصدار، وكشف المسافرين دون المساس بالقيد'
                      : 'أضف خدمة واحدة أو عدة خدمات متكاملة (طيران + فنادق + نقل + تأشيرات) في ملف حجز واحد'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingBooking(null);
                  onCloseCreateModal();
                }}
                aria-label="إغلاق نافذة الحجز"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateOrUpdateSubmit} className="mt-5 space-y-6">
              {/* Top Booking Header */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="bk-customer-name" className="block text-xs font-medium text-slate-700 mb-1">
                      العميل / المسافر الرئيسي (اختر أو اكتب اسماً جديداً)
                    </label>
                    <input
                      id="bk-customer-name"
                      type="text"
                      list="bk-customers-datalist"
                      value={customerNameInput}
                      onChange={(e) => setCustomerNameInput(e.target.value)}
                      disabled={isOperationalEdit}
                      placeholder="اكتب اسم العميل أو اختر من القائمة..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                      required
                    />
                    <datalist id="bk-customers-datalist">
                      {customers.map((c) => (
                        <option key={c.id} value={c.name} />
                      ))}
                    </datalist>
                    {customerNameInput.trim() && (
                      <div className="mt-1 text-[11px]">
                        {matchedCustomer ? (
                          <span className="text-emerald-700 font-medium">
                            عميل مسجل مسبقاً{matchedCustomer.phoneE164 ? ` (${matchedCustomer.phoneE164})` : ''}
                          </span>
                        ) : (
                          <span className="text-teal-700 font-semibold">
                            عميل جديد — سيُضاف تلقائياً إلى صفحة العملاء عند الحفظ
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {!matchedCustomer && customerNameInput.trim().length > 0 ? (
                    <div>
                      <label htmlFor="bk-customer-phone" className="block text-xs font-medium text-slate-700 mb-1">
                        واتساب العميل الجديد (اختياري)
                      </label>
                      <input
                        id="bk-customer-phone"
                        type="tel"
                        dir="ltr"
                        value={customerPhoneInput}
                        onChange={(e) => setCustomerPhoneInput(e.target.value)}
                        placeholder="+9647701234567"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono text-left"
                      />
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="bk-agent" className="block text-xs font-medium text-slate-700 mb-1">
                        الموظف المسؤول (العمولة)
                      </label>
                      <select
                        id="bk-agent"
                        value={agentUserId}
                        onChange={(e) => setAgentUserId(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">-- الإدارة / مباشر --</option>
                        {activeAgents.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName} ({u.commissionPercent}%)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label htmlFor="bk-selling-currency" className="block text-xs font-medium text-slate-700 mb-1">
                      عملة البيع للعميل (دينار / دولار)
                    </label>
                    <select
                      id="bk-selling-currency"
                      value={sellingCurrency}
                      onChange={(e) => handleSellingCurrencyChange(e.target.value as SellingCurrency)}
                      disabled={isOperationalEdit}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-semibold disabled:bg-slate-100"
                    >
                      {SYSTEM_SELLING_CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {CURRENCY_LABELS_AR[code] || code}
                        </option>
                      ))}
                    </select>
                  </div>

                  {sellingCurrency !== baseCurrency ? (
                    <div>
                      <label
                        htmlFor="bk-selling-rate"
                        className="block text-xs font-medium text-slate-700 mb-1 truncate"
                        title={sellingRateConfig.label}
                      >
                        {sellingRateConfig.label}
                      </label>
                      <input
                        id="bk-selling-rate"
                        type="number"
                        step="any"
                        min="0.000001"
                        value={sellingExchangeRateInput}
                        onChange={(e) => setSellingExchangeRateInput(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono"
                        required
                      />
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="bk-overall-title" className="block text-xs font-medium text-slate-700 mb-1">
                        عنوان إجمالي للحجز (اختياري)
                      </label>
                      <input
                        id="bk-overall-title"
                        type="text"
                        value={overallTitle}
                        onChange={(e) => setOverallTitle(e.target.value)}
                        placeholder={
                          serviceDrafts.length > 1
                            ? 'مثال: رحلة عائلة العتيبي — لندن'
                            : 'يُستخدم عنوان الخدمة تلقائياً'
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  )}
                </div>

                {((!matchedCustomer && customerNameInput.trim().length > 0) || sellingCurrency !== baseCurrency) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                    {!matchedCustomer && customerNameInput.trim().length > 0 && (
                      <div>
                        <label htmlFor="bk-agent" className="block text-xs font-medium text-slate-700 mb-1">
                          الموظف المسؤول (العمولة)
                        </label>
                        <select
                          id="bk-agent"
                          value={agentUserId}
                          onChange={(e) => setAgentUserId(e.target.value)}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">-- الإدارة / مباشر --</option>
                          {activeAgents.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName} ({u.commissionPercent}%)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {sellingCurrency !== baseCurrency && (
                      <div>
                        <label htmlFor="bk-overall-title" className="block text-xs font-medium text-slate-700 mb-1">
                          عنوان إجمالي للحجز (اختياري)
                        </label>
                        <input
                          id="bk-overall-title"
                          type="text"
                          value={overallTitle}
                          onChange={(e) => setOverallTitle(e.target.value)}
                          placeholder={
                            serviceDrafts.length > 1
                              ? 'مثال: رحلة عائلة العتيبي — لندن'
                              : 'يُستخدم عنوان الخدمة تلقائياً'
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Package Template Library Bar */}
              {!isOperationalEdit && (
                <div className="bg-teal-50/60 border border-teal-200 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-teal-900">
                      <Layers className="w-4 h-4 text-teal-700" />
                      <span>قوالب الباقات الجاهزة (تعبئة سريعة لبنود الرحلة)</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="تعبئة من قالب باقة جاهز"
                        value={selectedTemplateId}
                        onChange={(e) => handleApplyPackageTemplate(e.target.value)}
                        className="px-2.5 py-1.5 text-xs bg-white border border-teal-300 rounded-lg text-slate-800"
                      >
                        <option value="">-- تعبئة من قالب باقة جاهز ({packageTemplates.length}) --</option>
                        {packageTemplates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.name} ({tpl.defaultDestination} · {tpl.serviceItems.length} خدمات)
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setShowSaveTemplateBox((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-white border border-teal-300 hover:bg-teal-100 rounded-lg cursor-pointer"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>حفظ الخدمات الحالية كقالب</span>
                      </button>
                    </div>
                  </div>
                  {showSaveTemplateBox && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-teal-200">
                      <input
                        type="text"
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        placeholder="اسم القالب (مثال: عمرة VIP — 5 أيام)..."
                        className="flex-1 min-w-[200px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={handleSaveCurrentAsTemplate}
                        disabled={savingTemplate}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                      >
                        {savingTemplate ? 'جاري الحفظ...' : 'تأكيد حفظ القالب'}
                      </button>
                    </div>
                  )}
                  {templateNotice && (
                    <div className="text-xs text-emerald-800 font-medium">{templateNotice}</div>
                  )}
                </div>
              )}

              {/* Dynamic Service Cards */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900">
                    الخدمات المشمولة في الحجز ({serviceDrafts.length})
                  </div>
                  <span className="text-xs text-slate-500">
                    تتغير الحقول تلقائياً حسب نوع كل خدمة، ويمكنك إضافة أكثر من فندق أو تذكرة أو نقل
                  </span>
                </div>

                <div className="space-y-4">
                  {serviceDrafts.map((draft, idx) => (
                    <BookingServiceCard
                      key={draft.uid}
                      index={idx}
                      draft={draft}
                      suppliers={suppliers}
                      baseCurrencyCode={baseCurrency}
                      sellingCurrency={sellingCurrency}
                      sellingExchangeRateInput={parsedSellingRateInput}
                      canRemove={!isOperationalEdit && serviceDrafts.length > 1}
                      financialLocked={isOperationalEdit}
                      hideCostAndProfit={hideCostAndProfit}
                      onChange={handleServiceDraftChange}
                      onDuplicate={handleDuplicateServiceDraft}
                      onRemove={handleRemoveServiceDraft}
                      onApplyParsedPassengers={(parsedPax) => setPassengers(parsedPax)}
                    />
                  ))}
                </div>

                {/* Quick Add Service Bar */}
                {!isOperationalEdit && (
                  <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-dashed border-slate-300 rounded-xl p-3">
                    <span className="text-xs font-semibold text-slate-700 ml-1">إضافة خدمة أخرى للحجز:</span>
                    <button
                      type="button"
                      onClick={() => handleAddServiceDraft('FLIGHT')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:border-teal-700 hover:text-teal-800 rounded-lg cursor-pointer"
                    >
                      <Plane className="w-3.5 h-3.5 text-teal-700" />
                      <span>+ تذكرة طيران</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddServiceDraft('HOTEL')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:border-teal-700 hover:text-teal-800 rounded-lg cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5 text-teal-700" />
                      <span>+ حجز فندق</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddServiceDraft('TRANSFER')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:border-teal-700 hover:text-teal-800 rounded-lg cursor-pointer"
                    >
                      <Car className="w-3.5 h-3.5 text-teal-700" />
                      <span>+ نقل ومواصلات</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddServiceDraft('VISA')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:border-teal-700 hover:text-teal-800 rounded-lg cursor-pointer"
                    >
                      <Stamp className="w-3.5 h-3.5 text-teal-700" />
                      <span>+ تأشيرة سفر</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddServiceDraft('PACKAGE')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:border-teal-700 hover:text-teal-800 rounded-lg cursor-pointer"
                    >
                      <Package className="w-3.5 h-3.5 text-teal-700" />
                      <span>+ باقة سياحية</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Passengers Manifest (Smart Passport Toggle + Traveler Directory Auto-fill) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <UserPlus className="w-4 h-4 text-teal-700" />
                    <span>
                      {isTransferOnlyBooking ? 'بيانات الركاب / المستفيدين' : 'بيانات المسافرين والجوازات'}
                    </span>
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {travelers.length > 0 && (
                      <select
                        aria-label="اختيار مسافر محفوظ من السجل"
                        value={selectedTravelerPickId}
                        onChange={(e) => handlePickTraveler(e.target.value)}
                        className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                      >
                        <option value="">+ تعبئة من دليل المسافرين ({travelers.length})...</option>
                        {travelers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.fullName}
                            {t.passportNumber ? ` (${t.passportNumber})` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                    {isTransferOnlyBooking && (
                      <button
                        type="button"
                        onClick={() => setShowPassportsForTransfer((v) => !v)}
                        className="text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
                      >
                        {showPassportsForTransfer ? 'إخفاء حقول الجوازات' : 'إظهار حقول الجوازات (اختياري للنقل)'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addPassengerRow}
                      className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      + إضافة مسافر
                    </button>
                  </div>
                </div>

                {passengers.map((pax, idx) => {
                  const showPassportCols = !isTransferOnlyBooking || showPassportsForTransfer;
                  return (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
                      <div className={showPassportCols ? 'col-span-12 sm:col-span-4' : 'col-span-10 sm:col-span-11'}>
                        <label className="block text-xs text-slate-500 mb-1">
                          {isTransferOnlyBooking ? 'اسم الراكب / المستلم' : 'اسم المسافر (كما في الجواز)'}
                        </label>
                        <input
                          type="text"
                          value={pax.fullName}
                          onChange={(e) => updatePassenger(idx, 'fullName', e.target.value)}
                          placeholder="الاسم الكامل"
                          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      {showPassportCols && (
                        <>
                          <div className="col-span-6 sm:col-span-3">
                            <label className="block text-xs text-slate-500 mb-1">رقم الجواز</label>
                            <input
                              type="text"
                              value={pax.passportNumber || ''}
                              onChange={(e) => updatePassenger(idx, 'passportNumber', e.target.value)}
                              placeholder="P1234567"
                              dir="ltr"
                              className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md font-mono text-left"
                            />
                          </div>
                          <div className="col-span-6 sm:col-span-2">
                            <label className="block text-xs text-slate-500 mb-1">الجنسية</label>
                            <input
                              type="text"
                              value={pax.nationality || ''}
                              onChange={(e) => updatePassenger(idx, 'nationality', e.target.value)}
                              placeholder="سعودي"
                              className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div className="col-span-10 sm:col-span-2">
                            <label className="block text-xs text-slate-500 mb-1">انتهاء الجواز</label>
                            <input
                              type="date"
                              value={pax.passportExpiry || ''}
                              onChange={(e) => updatePassenger(idx, 'passportExpiry', e.target.value)}
                              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                            />
                          </div>
                        </>
                      )}
                      <div className={showPassportCols ? 'col-span-2 sm:col-span-1 flex justify-end' : 'col-span-2 sm:col-span-1 flex justify-end'}>
                        <button
                          type="button"
                          onClick={() => removePassengerRow(idx)}
                          disabled={passengers.length <= 1}
                          aria-label={`حذف المسافر ${idx + 1}`}
                          className="p-2 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Aggregate Tax, Margin VAT Mode, ADT/CHD/INF Calculator, Group Rooming, Time Limit & Summary */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="bk-tax" className="block text-xs font-medium text-slate-700 mb-1">
                        نسبة الضريبة %
                      </label>
                      <input
                        id="bk-tax"
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={taxRate}
                        onChange={(e) => {
                          setTaxEditedManually(true);
                          setTaxRate(e.target.value);
                        }}
                        disabled={isOperationalEdit}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                      />
                      {!isOperationalEdit && (
                        <p className="text-[11px] text-slate-500 mt-1">
                          {serviceDrafts.length > 0 && serviceDrafts.every((d) => d.serviceType === 'FLIGHT')
                            ? 'اقتراح تلقائي: تذاكر الطيران معفاة / صفرية الضريبة (0%)'
                            : `الافتراضي للخدمات الأرضية والباقات: ${settings.defaultTaxRate}%`}
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="bk-tax-mode" className="block text-xs font-medium text-slate-700 mb-1">
                        أسلوب احتساب الضريبة
                      </label>
                      <select
                        id="bk-tax-mode"
                        value={taxMode}
                        onChange={(e) => setTaxMode(e.target.value as BookingTaxMode)}
                        disabled={isOperationalEdit}
                        className="w-full px-2.5 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                      >
                        <option value="FULL_SELLING">على إجمالي سعر البيع</option>
                        <option value="PROFIT_MARGIN">على هامش الربح / العمولة فقط (Margin VAT)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="bk-time-limit" className="block text-xs font-medium text-slate-700 mb-1">
                        مهلة الإصدار (Time Limit)
                      </label>
                      <input
                        id="bk-time-limit"
                        type="date"
                        value={timeLimitDate}
                        onChange={(e) => setTimeLimitDate(e.target.value)}
                        className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="bk-notes" className="block text-xs font-medium text-slate-700 mb-1">
                        ملاحظات داخلية للموظفين فقط (لا تظهر للعميل)
                      </label>
                      <input
                        id="bk-notes"
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="تفاصيل التفاوض، تنبيهات المحاسب..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="bk-customer-notes" className="block text-xs font-medium text-slate-700 mb-1">
                      ملاحظات وتعليمات للعميل (تظهر في القسيمة وبوابة المتابعة)
                    </label>
                    <input
                      id="bk-customer-notes"
                      type="text"
                      value={customerNotes}
                      onChange={(e) => setCustomerNotes(e.target.value)}
                      placeholder="وزن الأمتعة المسموح، موعد التواجد بالمطار، تعليمات تسجيل الدخول..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  {/* Optional ADT/CHD/INF Pax Pricing Calculator */}
                  {!isOperationalEdit && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setShowPaxCalculator((v) => !v)}
                          className="text-xs font-semibold text-teal-800 hover:underline cursor-pointer"
                        >
                          {showPaxCalculator
                            ? 'إخفاء حاسبة التسعير التفصيلي (ADT / CHD / INF)'
                            : '+ حاسبة التسعير التفصيلي (بالغ / طفل / رضيع)'}
                        </button>
                        {showPaxCalculator && livePaxCalculatedMinor > 0 && (
                          <span className="font-mono text-xs font-bold text-slate-900" dir="ltr">
                            {formatMoney(livePaxCalculatedMinor, sellingCurrency)}
                          </span>
                        )}
                      </div>
                      {showPaxCalculator && (
                        <div className="space-y-2 pt-1">
                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <div>
                              <span className="text-[11px] text-slate-500">بالغون (ADT) × السعر</span>
                              <div className="flex gap-1 mt-1">
                                <input
                                  type="number"
                                  min="0"
                                  value={paxAdultsCount}
                                  onChange={(e) => setPaxAdultsCount(e.target.value)}
                                  className="w-12 px-1.5 py-1 border border-slate-300 rounded bg-white font-mono"
                                  aria-label="عدد البالغين"
                                />
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={paxAdultUnit}
                                  onChange={(e) => setPaxAdultUnit(e.target.value)}
                                  placeholder="سعر البالغ"
                                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                                />
                              </div>
                            </div>
                            <div>
                              <span className="text-[11px] text-slate-500">أطفال (CHD) × السعر</span>
                              <div className="flex gap-1 mt-1">
                                <input
                                  type="number"
                                  min="0"
                                  value={paxChildrenCount}
                                  onChange={(e) => setPaxChildrenCount(e.target.value)}
                                  className="w-12 px-1.5 py-1 border border-slate-300 rounded bg-white font-mono"
                                  aria-label="عدد الأطفال"
                                />
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={paxChildUnit}
                                  onChange={(e) => setPaxChildUnit(e.target.value)}
                                  placeholder="سعر الطفل"
                                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                                />
                              </div>
                            </div>
                            <div>
                              <span className="text-[11px] text-slate-500">رضّع (INF) × السعر</span>
                              <div className="flex gap-1 mt-1">
                                <input
                                  type="number"
                                  min="0"
                                  value={paxInfantsCount}
                                  onChange={(e) => setPaxInfantsCount(e.target.value)}
                                  className="w-12 px-1.5 py-1 border border-slate-300 rounded bg-white font-mono"
                                  aria-label="عدد الرضع"
                                />
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={paxInfantUnit}
                                  onChange={(e) => setPaxInfantUnit(e.target.value)}
                                  placeholder="سعر الرضيع"
                                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                                />
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={livePaxCalculatedMinor <= 0}
                            onClick={() => {
                              if (livePaxCalculatedMinor <= 0 || serviceDrafts.length === 0) return;
                              const firstId = serviceDrafts[0].uid;
                              handleServiceDraftChange(firstId, (prev) => ({
                                ...prev,
                                sellingAmount: (livePaxCalculatedMinor / 100).toFixed(2),
                              }));
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 disabled:opacity-50 rounded cursor-pointer"
                          >
                            اعتماد مجموع المسافرين كسعر بيع للخدمة الأولى
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Optional Group Tour & Room Assignment */}
                  {groupToursList.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                      <div>
                        <label htmlFor="bk-grp" className="block text-[11px] text-slate-500 mb-1">رحلة جماعية (اختياري)</label>
                        <select
                          id="bk-grp"
                          value={groupTourId}
                          onChange={(e) => setGroupTourId(e.target.value)}
                          className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="">حجز فردي مستقل</option>
                          {groupToursList.map((gt) => (
                            <option key={gt.id} value={gt.id}>
                              {gt.groupCode} — {gt.title}
                            </option>
                          ))}
                        </select>
                      </div>
                      {groupTourId && (
                        <>
                          <div>
                            <label htmlFor="bk-room-lbl" className="block text-[11px] text-slate-500 mb-1">رقم/تسمية الغرفة</label>
                            <input
                              id="bk-room-lbl"
                              type="text"
                              value={roomLabel}
                              onChange={(e) => setRoomLabel(e.target.value)}
                              placeholder="غرفة 101"
                              className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                            />
                          </div>
                          <div>
                            <label htmlFor="bk-room-type" className="block text-[11px] text-slate-500 mb-1">نوع الغرفة</label>
                            <select
                              id="bk-room-type"
                              value={roomType}
                              onChange={(e) => setRoomType(e.target.value as GroupRoomType)}
                              className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="SINGLE">مفردة</option>
                              <option value="DOUBLE">مزدوجة</option>
                              <option value="TRIPLE">ثلاثية</option>
                              <option value="QUAD">رباعية</option>
                            </select>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* Optional Block Inventory / Allotment Drawdown */}
                  {!editingBooking && !isOperationalEdit && allotmentsList.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-teal-50/60 border border-teal-200 rounded-lg p-2.5">
                      <div className="sm:col-span-2">
                        <label htmlFor="bk-allotment" className="block text-[11px] text-teal-900 font-semibold mb-1">
                          السحب من حصة مخزون مسبقة (Allotment — اختياري)
                        </label>
                        <select
                          id="bk-allotment"
                          value={allotmentId}
                          onChange={(e) => setAllotmentId(e.target.value)}
                          className="w-full px-2 py-1.5 text-xs border border-teal-300 rounded bg-white"
                        >
                          <option value="">-- بدون سحب من حصة مخزون --</option>
                          {allotmentsList.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.allotmentCode} — {a.title} (متاح: {a.remainingUnits})
                            </option>
                          ))}
                        </select>
                      </div>
                      {allotmentId && (
                        <div>
                          <label htmlFor="bk-allotment-units" className="block text-[11px] text-teal-900 font-semibold mb-1">
                            عدد الوحدات / الغرف
                          </label>
                          <input
                            id="bk-allotment-units"
                            type="number"
                            min="1"
                            max={allotmentsList.find((a) => String(a.id) === allotmentId)?.remainingUnits || 999}
                            value={allotmentUnits}
                            onChange={(e) => setAllotmentUnits(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs border border-teal-300 rounded bg-white font-mono"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {!editingBooking && (
                    <div className="space-y-2 pt-1">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmImmediately}
                          onChange={(e) => setConfirmImmediately(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>اعتماد الحجز فوراً وترحيل القيد المحاسبي المزدوج لكل الخدمات</span>
                      </label>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={queueWhatsApp}
                          onChange={(e) => setQueueWhatsApp(e.target.checked)}
                          disabled={!confirmImmediately}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>إدراج رسالة تأكيد الحجز في طابور واتساب عند الاعتماد</span>
                      </label>
                      {isAdmin && matchedCustomer && (matchedCustomer.creditLimitMinor ?? 0) > 0 && confirmImmediately && (
                        <label className="flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allowCreditOverride}
                            onChange={(e) => setAllowCreditOverride(e.target.checked)}
                            className="rounded border-amber-400 text-amber-700"
                          />
                          <span>
                            تجاوز حد ائتمان العميل ({formatMoney(matchedCustomer.creditLimitMinor ?? 0, baseCurrency)}) — صلاحية المدير العام
                          </span>
                        </label>
                      )}
                    </div>
                  )}
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-sm">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700 mb-1">
                    <span>ملخص الربحية والتسعير الإجمالي</span>
                    <span className="text-teal-700">
                      {serviceDrafts.length} {serviceDrafts.length === 1 ? 'خدمة' : 'خدمات'}
                      {sellingCurrency !== baseCurrency ? ` · بيع بعملة ${sellingCurrency}` : ''}
                    </span>
                  </div>
                  {sellingCurrency !== baseCurrency && (
                    <div className="flex justify-between font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded px-2.5 py-1.5 text-xs">
                      <span>إجمالي المطلوب من العميل ({sellingCurrency}):</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {formatMoney(liveForeignGrandTotalMinor, sellingCurrency)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>صافي البيع قبل الضريبة ({baseCurrency}):</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {livePricing ? formatMoney(livePricing.sellingMinor, baseCurrency) : '0.00'}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>
                      ضريبة القيمة المضافة ({taxMode === 'PROFIT_MARGIN' ? 'على هامش الربح' : 'على البيع'}):
                    </span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {livePricing ? formatMoney(livePricing.taxMinor, baseCurrency) : '0.00'}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-900">
                    <span>المقيد في الدفاتر ({baseCurrency}):</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {livePricing ? formatMoney(livePricing.totalSellingMinor, baseCurrency) : '0.00'}
                    </span>
                  </div>
                  {!hideCostAndProfit && (
                    <>
                      <div className="flex justify-between text-slate-600 pt-2 border-t border-slate-200">
                        <span>
                          إجمالي تكلفة الموردين ({baseCurrency}):
                        </span>
                        <span className="font-mono tabular-nums" dir="ltr">
                          {formatMoney(liveTotalCostMinor, baseCurrency)}
                        </span>
                      </div>
                      <div className="flex justify-between font-bold text-emerald-700 text-base">
                        <span>صافي الربح / الهامش الإجمالي:</span>
                        <span className="font-mono tabular-nums" dir="ltr">
                          {livePricing ? formatMoney(livePricing.profitMinor, baseCurrency) : '0.00'}
                        </span>
                      </div>
                      {selectedAgent && (
                        <div className="flex justify-between text-xs font-semibold text-teal-700 pt-1 border-t border-slate-200">
                          <span>عمولة {selectedAgent.fullName} ({selectedAgent.commissionPercent}%):</span>
                          <span className="font-mono tabular-nums" dir="ltr">
                            {formatMoney(liveCommissionMinor, baseCurrency)}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {formError && (
                <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setEditingBooking(null);
                    onCloseCreateModal();
                  }}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving
                    ? 'جاري الحفظ...'
                    : editingBooking
                      ? 'حفظ التعديلات'
                      : confirmImmediately
                        ? 'اعتماد الحجز وترحيل القيد'
                        : 'حفظ كعرض سعر مبدئي'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Booking Detail + Payments + Printable Travel Voucher Modal */}
      {selectedBooking && (() => {
        const bookingPrintDesign = resolveEffectivePrintDesign(settings, 'booking_voucher');
        const bookingStructure = getPrintStructureStyles(bookingPrintDesign);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`ملف الحجز ${selectedBooking.bookingNumber}`}
            className={`fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto ${voucherBooking || dispatchBooking ? 'no-print' : ''}`}
          >
            <div
              data-sheet-paper-size={bookingPrintDesign.paperSize}
              data-sheet-margin={bookingPrintDesign.marginSize}
              data-sheet-font-scale={bookingPrintDesign.fontScale}
              style={voucherBooking || dispatchBooking ? undefined : bookingStructure.frameInlineStyle}
              className={`bg-white border border-slate-200 rounded-xl w-full max-w-3xl p-6 my-6 relative ${voucherBooking || dispatchBooking ? 'no-print' : `erp-paper-sheet print-only-area ${bookingStructure.frameClass}`}`}
            >
              {!voucherBooking && !dispatchBooking && (
                <>
                  <PrintSheetStructureOverlay
                    settings={settings}
                    designOverride={bookingPrintDesign}
                    documentType="booking_voucher"
                  />
                  <PrintWatermark
                    settings={settings}
                    designOverride={bookingPrintDesign}
                    documentType="booking_voucher"
                    cancelled={selectedBooking.status === 'CANCELLED'}
                  />
                </>
              )}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-slate-900">{selectedBooking.bookingNumber}</span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className={`text-xs font-semibold ${STATUS_TEXT_CLASS[selectedBooking.status]}`}>
                  {BOOKING_STATUS_LABELS[selectedBooking.status]}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEdit && selectedBooking.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    onClick={() => handleOpenEditBooking(selectedBooking)}
                    disabled={detailBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-teal-700" />
                    <span>{selectedBooking.status === 'DRAFT' ? 'تعديل البيانات' : 'تعديل تشغيلي'}</span>
                  </button>
                )}
                {canEdit && selectedBooking.status === 'DRAFT' && (
                  <button
                    type="button"
                    onClick={() => handleStatusAction('confirm')}
                    disabled={detailBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>اعتماد الحجز وترحيل القيد</span>
                  </button>
                )}
                {canEdit && selectedBooking.status === 'CONFIRMED' && (
                  <button
                    type="button"
                    onClick={() => handleStatusAction('complete')}
                    disabled={detailBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>تحديد كمكتمل</span>
                  </button>
                )}
                {selectedBooking.status !== 'CANCELLED' && (canEdit || selectedBooking.linkedInvoiceId) && (
                  <button
                    type="button"
                    onClick={handleIssueTaxInvoice}
                    disabled={detailBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>
                      {selectedBooking.linkedInvoiceNumber
                        ? `عرض الفاتورة (${selectedBooking.linkedInvoiceNumber})`
                        : 'إصدار فاتورة ضريبية (QR)'}
                    </span>
                  </button>
                )}
                {canManageAccounting && (selectedBooking.status === 'CONFIRMED' || selectedBooking.status === 'COMPLETED') && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreditNotePanel((v) => !v);
                      setShowCancelPanel(false);
                    }}
                    disabled={detailBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إشعار دائن / استرداد</span>
                  </button>
                )}
                {(canCancel || canEdit) && selectedBooking.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCancelPanel((v) => !v);
                      setShowCreditNotePanel(false);
                    }}
                    disabled={detailBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>{canCancel ? 'إلغاء / غرامة' : 'طلب إلغاء بموافقة إدارية'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCopyBookingPortalLink(false)}
                  disabled={detailBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded-lg cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>رابط بوابة العميل</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVoucherBooking(selectedBooking)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>برنامج الرحلة / Voucher</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDispatchBooking(selectedBooking)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg cursor-pointer"
                >
                  <Car className="w-3.5 h-3.5 text-amber-700" />
                  <span>أمر تشغيل (بدون أسعار)</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerDocumentPrint({
                      title: `حجز ${selectedBooking.bookingNumber}`,
                      fileName: `booking-${selectedBooking.bookingNumber}`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة قسيمة الحجز PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectBooking(null)}
                  aria-label="إغلاق ملف الحجز"
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {portalNotice && (
              <div className="mt-4 text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-2.5 space-y-2 no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{portalNotice.text}</span>
                  {portalNotice.expiresAt && (
                    <span className="font-mono text-[11px] text-teal-700" dir="ltr">
                      صالح حتى: {portalNotice.expiresAt.slice(0, 10)}
                    </span>
                  )}
                </div>
                {portalNotice.url && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-teal-200/70">
                    <a
                      href={portalNotice.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="font-mono font-semibold text-teal-800 underline break-all"
                    >
                      {portalNotice.url}
                    </a>
                    {canEdit && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyBookingPortalLink(true)}
                          disabled={detailBusy}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-teal-300 text-teal-800 hover:bg-teal-100 rounded-md cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>تجديد الرابط</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRevokeBookingPortalLink}
                          disabled={detailBusy}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-red-200 text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>تعطيل الرابط</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {showCreditNotePanel && (selectedBooking.status === 'CONFIRMED' || selectedBooking.status === 'COMPLETED') && (
              <form
                onSubmit={handleIssueCreditNote}
                className="mt-4 bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3 no-print"
              >
                <div className="text-sm font-bold text-amber-900">
                  إصدار إشعار دائن / مرتجع مبيعات للحجز ({selectedBooking.bookingNumber})
                </div>
                <p className="text-xs text-amber-800">
                  يُصدر فاتورة مرتجع مبيعات ضريبية (SALE_RETURN) تُخفض ذمة العميل وترحل القيد العكسي تلقائياً.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="cn-amount" className="block text-xs font-medium text-amber-900 mb-1">
                      مبلغ الإشعار الدائن ({baseCurrency})
                    </label>
                    <input
                      id="cn-amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={creditNoteAmount}
                      onChange={(e) => setCreditNoteAmount(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-amber-300 rounded-md font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="cn-reason" className="block text-xs font-medium text-amber-900 mb-1">
                      سبب الاسترداد / التخفيض
                    </label>
                    <input
                      id="cn-reason"
                      type="text"
                      value={creditNoteReason}
                      onChange={(e) => setCreditNoteReason(e.target.value)}
                      placeholder="استرجاع تذكرة / تعديل ليالي الفندق..."
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-amber-300 rounded-md"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreditNotePanel(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="submit"
                    disabled={detailBusy}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {detailBusy ? 'جاري الإصدار...' : 'إصدار وفتح الإشعار الدائن'}
                  </button>
                </div>
              </form>
            )}

            {showCancelPanel && selectedBooking.status !== 'CANCELLED' && (
              <form
                onSubmit={handleConfirmCancelBooking}
                className="mt-4 bg-red-50 border border-red-200 rounded-lg p-4 space-y-3 no-print"
              >
                <div className="text-sm font-bold text-red-900">
                  تأكيد إلغاء الحجز ({selectedBooking.bookingNumber}) مع معالجة الغرامة والاسترجاع
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="cancel-penalty" className="block text-xs font-medium text-red-900 mb-1">
                      غرامة إلغاء على العميل ({baseCurrency})
                    </label>
                    <input
                      id="cancel-penalty"
                      type="number"
                      step="0.01"
                      min="0"
                      value={cancelPenaltyAmount}
                      onChange={(e) => setCancelPenaltyAmount(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-red-300 rounded-md font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="cancel-refund" className="block text-xs font-medium text-red-900 mb-1">
                      مبلغ مسترجع للعميل ({baseCurrency})
                    </label>
                    <input
                      id="cancel-refund"
                      type="number"
                      step="0.01"
                      min="0"
                      value={cancelRefundAmount}
                      onChange={(e) => setCancelRefundAmount(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-red-300 rounded-md font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="cancel-account" className="block text-xs font-medium text-red-900 mb-1">
                      حساب الصرف للاسترجاع
                    </label>
                    <select
                      id="cancel-account"
                      value={cancelRefundAccount}
                      onChange={(e) => setCancelRefundAccount(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-red-300 rounded-md"
                    >
                      {cashBankAccounts.map((acc) => (
                        <option key={acc.id} value={acc.code}>
                          {acc.code} — {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCancelPanel(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="submit"
                    disabled={detailBusy}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {detailBusy ? 'جاري التنفيذ...' : 'تأكيد الإلغاء النهائي'}
                  </button>
                </div>
              </form>
            )}

            {/* Printable Itinerary Header */}
            <div className="mt-5 space-y-5 relative z-10">
              <PrintDocumentHeader
                settings={settings}
                designOverride={bookingPrintDesign}
                documentType="booking_voucher"
                documentTypeLabel={SERVICE_LABELS[selectedBooking.serviceType]}
                documentNumber={selectedBooking.bookingNumber}
                documentDate={selectedBooking.travelDate}
                subtitle="قسيمة حجز وبيان رحلة سياحية (Travel Voucher)"
                statusBadge={selectedBooking.status === 'CANCELLED' ? 'ملغى' : null}
                extraMeta={
                  selectedBooking.pnrReference
                    ? [{ label: 'PNR', value: selectedBooking.pnrReference, ltr: true }]
                    : []
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-sm">
                <div className="space-y-1">
                  <div><span className="text-slate-500">العميل:</span> <strong>{selectedBooking.customerName}</strong></div>
                  <div><span className="text-slate-500">البرنامج / الخدمة:</span> {selectedBooking.title}</div>
                  <div><span className="text-slate-500">الوجهة / المسار:</span> {selectedBooking.destination}</div>
                </div>
                <div className="space-y-1">
                  <div>
                    <span className="text-slate-500">تاريخ السفر:</span>{' '}
                    <span className="font-mono inline-block" dir="ltr">{selectedBooking.travelDate}</span>
                    {selectedBooking.returnDate && (
                      <span>
                        {' '}— العودة:{' '}
                        <span className="font-mono inline-block" dir="ltr">{selectedBooking.returnDate}</span>
                      </span>
                    )}
                  </div>
                  {selectedBooking.timeLimitDate && (
                    <div className="no-print">
                      <span className="text-slate-500">مهلة الإصدار (Time Limit):</span>{' '}
                      <span className="font-mono font-semibold text-amber-800 inline-block" dir="ltr">
                        {selectedBooking.timeLimitDate}
                      </span>
                    </div>
                  )}
                  {(selectedBooking.cancellationFeeMinor ?? 0) > 0 && (
                    <div className="no-print">
                      <span className="text-slate-500">غرامة الإلغاء المحتسبة:</span>{' '}
                      <span className="font-mono font-semibold text-red-700 inline-block" dir="ltr">
                        {formatMoney(selectedBooking.cancellationFeeMinor ?? 0, baseCurrency)}
                      </span>
                    </div>
                  )}
                  {selectedBooking.carrierOrHotel && (
                    <div><span className="text-slate-500">الناقل / الفندق:</span> {selectedBooking.carrierOrHotel}</div>
                  )}
                  {!hideCostAndProfit && selectedBooking.supplierName && (
                    <div className="no-print"><span className="text-slate-500">المورد السياحي:</span> {selectedBooking.supplierName}</div>
                  )}
                  {selectedBooking.agentName && (
                    <div className="no-print">
                      <span className="text-slate-500">موظف المبيعات:</span> {selectedBooking.agentName}{' '}
                      {!hideCostAndProfit && (
                        <span className="font-mono text-teal-700" dir="ltr">
                          ({formatMoney(selectedBooking.agentCommissionMinor ?? 0, settings.currencyCode)})
                        </span>
                      )}
                    </div>
                  )}
                  {selectedBooking.sellingCurrency &&
                    selectedBooking.sellingCurrency !== settings.currencyCode &&
                    selectedBooking.totalSellingForeignMinor && (
                      <div className="text-xs text-teal-800">
                        <span className="text-slate-500">عملة البيع للعميل:</span>{' '}
                        <span className="font-mono font-semibold" dir="ltr">
                          {formatMoney(selectedBooking.totalSellingForeignMinor, selectedBooking.sellingCurrency)}
                        </span>{' '}
                        <span className="font-mono text-slate-500">
                          (سعر الصرف:{' '}
                          {resolveInputRateFromMultiplier(
                            selectedBooking.sellingExchangeRate ?? 1,
                            selectedBooking.sellingCurrency,
                            settings.currencyCode
                          )}
                          )
                        </span>
                      </div>
                    )}
                  {!hideCostAndProfit &&
                    selectedBooking.costCurrency &&
                    selectedBooking.costCurrency !== settings.currencyCode && (
                      <div className="no-print text-xs text-slate-600">
                        <span className="text-slate-500">تكلفة المورد الأجنبية:</span>{' '}
                        <span className="font-mono" dir="ltr">
                          {formatMoney(selectedBooking.costForeignMinor ?? 0, selectedBooking.costCurrency)} ={' '}
                          {formatMoney(selectedBooking.costMinor, settings.currencyCode)}
                        </span>
                      </div>
                    )}
                  {(selectedBooking.serviceType === 'VISA' ||
                    selectedBooking.serviceItems?.some((si) => si.serviceType === 'VISA')) && (
                    <div className="no-print flex items-center gap-2 pt-1">
                      <span className="text-slate-500">مرحلة التأشيرة:</span>
                      {canEdit ? (
                        <select
                          aria-label="مرحلة معالجة التأشيرة"
                          value={selectedBooking.visaStage || 'DOCS_RECEIVED'}
                          disabled={detailBusy}
                          onChange={(e) => handleDetailVisaStageChange(e.target.value as VisaStage)}
                          className="px-2 py-1 text-xs font-semibold bg-white border border-slate-300 rounded-md text-teal-800"
                        >
                          <option value="DOCS_RECEIVED">استلام المستندات</option>
                          <option value="APPOINTMENT_BOOKED">حجز موعد البصمة</option>
                          <option value="EMBASSY_PROCESSING">قيد المعالجة بالسفارة</option>
                          <option value="ISSUED">صدرت التأشيرة</option>
                          <option value="DELIVERED">تم التسليم للعميل</option>
                          <option value="REJECTED">مرفوضة</option>
                        </select>
                      ) : (
                        <span className="font-semibold text-teal-800">
                          {selectedBooking.visaStage || 'DOCS_RECEIVED'}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="no-print">
                    <span className="text-slate-500">تذكير السفر (واتساب):</span>{' '}
                    <span className={`font-semibold ${REMINDER_STATUS_META[getBookingReminderStatus(selectedBooking)].textClass}`}>
                      {REMINDER_STATUS_META[getBookingReminderStatus(selectedBooking)].label}
                    </span>
                    {(selectedBooking.lastWhatsappReminderAt || selectedBooking.reminderScheduledAt) && (
                      <span className="font-mono text-xs text-slate-500 mr-2 inline-block" dir="ltr">
                        ({(selectedBooking.lastWhatsappReminderAt || selectedBooking.reminderScheduledAt || '').slice(0, 16)})
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Legacy single-service details badges if no serviceItems rows */}
              {(!selectedBooking.serviceItems || selectedBooking.serviceItems.length === 0) &&
                selectedBooking.serviceDetails && (() => {
                  const badges = formatServiceDetailsBadges(
                    selectedBooking.serviceType,
                    selectedBooking.serviceDetails
                  );
                  if (badges.length === 0) return null;
                  return (
                    <div className="flex flex-wrap gap-2">
                      {badges.map((badge, bIdx) => (
                        <span
                          key={bIdx}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-slate-100 border border-slate-200 rounded-md text-slate-800"
                        >
                          <span className="text-slate-500">{badge.label}:</span>
                          <strong>{badge.value}</strong>
                        </span>
                      ))}
                    </div>
                  );
                })()}

              {/* Multi-Service / Itemized Services Breakdown */}
              {selectedBooking.serviceItems && selectedBooking.serviceItems.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-sm font-bold text-slate-900">
                    تفاصيل الخدمات المشمولة في الحجز ({selectedBooking.serviceItems.length})
                  </h4>
                  <div className="space-y-2.5">
                    {selectedBooking.serviceItems.map((item, sIdx) => {
                      const badges = formatServiceDetailsBadges(item.serviceType, item.details);
                      return (
                        <div
                          key={item.id ?? sIdx}
                          className="border border-slate-200 rounded-lg p-3 bg-white space-y-2"
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200 rounded-md">
                                  {sIdx + 1}. {SERVICE_LABELS[item.serviceType]}
                                </span>
                                <span className="font-semibold text-sm text-slate-900">{item.title}</span>
                              </div>
                              <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                                <span>الوجهة: <strong>{item.destination}</strong></span>
                                <span>
                                  التاريخ:{' '}
                                  <span className="font-mono" dir="ltr">{item.startDate}</span>
                                  {item.endDate && (
                                    <span>
                                      {' '}←{' '}
                                      <span className="font-mono" dir="ltr">{item.endDate}</span>
                                    </span>
                                  )}
                                </span>
                                {item.providerName && (
                                  <span>الجهة/الناقل: <strong>{item.providerName}</strong></span>
                                )}
                                {item.referenceCode && (
                                  <span>
                                    المرجع: <span className="font-mono font-semibold" dir="ltr">{item.referenceCode}</span>
                                  </span>
                                )}
                                {!hideCostAndProfit && item.supplierName && (
                                  <span className="no-print text-slate-500">المورد: {item.supplierName}</span>
                                )}
                              </div>
                            </div>
                            <div className="shrink-0 text-left font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap" dir="ltr">
                              {item.sellingCurrency &&
                              item.sellingCurrency !== settings.currencyCode &&
                              item.sellingForeignMinor ? (
                                <div>
                                  <div>{formatMoney(item.sellingForeignMinor, item.sellingCurrency)}</div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    ≈ {formatMoney(item.sellingMinor, settings.currencyCode)}
                                  </div>
                                </div>
                              ) : (
                                formatMoney(item.sellingMinor, settings.currencyCode)
                              )}
                              {!hideCostAndProfit && item.costCurrency && item.costCurrency !== settings.currencyCode && (item.costForeignMinor ?? 0) > 0 && (
                                <div className="no-print text-[11px] font-normal text-slate-500 mt-0.5">
                                  تكلفة: {formatMoney(item.costForeignMinor ?? 0, item.costCurrency)}
                                </div>
                              )}
                            </div>
                          </div>

                          {badges.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                              {badges.map((badge, bIdx) => (
                                <span
                                  key={bIdx}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                                >
                                  <span className="text-slate-500">{badge.label}:</span>
                                  <strong className="text-slate-900">{badge.value}</strong>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Passengers */}
              {selectedBooking.passengers && selectedBooking.passengers.length > 0 && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-2">كشف المسافرين</h4>
                  <table className="w-full text-xs border border-slate-200">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-right p-2.5">الاسم الكامل</th>
                        <th className="text-right p-2.5">رقم الجواز</th>
                        <th className="text-right p-2.5">الجنسية</th>
                        <th className="text-right p-2.5">انتهاء الجواز</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedBooking.passengers.map((p) => {
                        let passportWarning = false;
                        if (p.passportExpiry && selectedBooking.travelDate) {
                          const expMs = Date.parse(`${p.passportExpiry.slice(0, 10)}T00:00:00Z`);
                          const trvMs = Date.parse(`${selectedBooking.travelDate.slice(0, 10)}T00:00:00Z`);
                          if (Number.isFinite(expMs) && Number.isFinite(trvMs)) {
                            const diffDays = (expMs - trvMs) / (24 * 60 * 60 * 1000);
                            if (diffDays < 180) passportWarning = true;
                          }
                        }
                        return (
                          <tr key={p.id}>
                            <td className="p-2.5 font-medium text-slate-900">{p.fullName}</td>
                            <td className="p-2.5 font-mono text-slate-700">{p.passportNumber || '—'}</td>
                            <td className="p-2.5 text-slate-600">{p.nationality || '—'}</td>
                            <td className="p-2.5 font-mono text-slate-600">
                              <span dir="ltr">{p.passportExpiry || '—'}</span>
                              {passportWarning && (
                                <span className="inline-flex items-center gap-1 mr-2 text-red-700 font-sans font-semibold no-print">
                                  <AlertTriangle className="w-3 h-3" />
                                  <span>أقل من 6 أشهر</span>
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Visa Documents Checklist (For VISA bookings) */}
              {(selectedBooking.serviceType === 'VISA' ||
                selectedBooking.serviceItems?.some((si) => si.serviceType === 'VISA')) &&
                selectedBooking.passengers &&
                selectedBooking.passengers.length > 0 && (
                  <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/70 no-print">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        <Stamp className="w-4 h-4 text-teal-700" />
                        <span>قائمة تدقيق مستندات التأشيرة لكل مسافر</span>
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={handleSaveVisaDocs}
                          disabled={visaDocsSaving}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                        >
                          {visaDocsSaving ? 'جاري الحفظ...' : 'حفظ حالة المستندات'}
                        </button>
                      )}
                    </div>

                    {visaDocsNotice && (
                      <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-1.5">
                        {visaDocsNotice}
                      </div>
                    )}

                    <div className="space-y-2.5">
                      {selectedBooking.passengers.map((p) => {
                        const docState = visaDocsDraft[p.id] || {
                          passportOriginal: false,
                          personalPhoto: false,
                          bankStatement: false,
                          flightAndHotel: false,
                          travelInsurance: false,
                          appointmentConfirmed: false,
                          notes: '',
                        };
                        const docFields: Array<{ key: keyof Omit<VisaDocumentsChecklist, 'notes'>; label: string }> = [
                          { key: 'passportOriginal', label: 'أصل الجواز' },
                          { key: 'personalPhoto', label: 'صور شخصية' },
                          { key: 'bankStatement', label: 'كشف حساب بنكي' },
                          { key: 'flightAndHotel', label: 'تأكيد الطيران والفندق' },
                          { key: 'travelInsurance', label: 'تأمين السفر' },
                          { key: 'appointmentConfirmed', label: 'تأكيد موعد البصمة' },
                        ];
                        const doneCount = docFields.filter((f) => docState[f.key]).length;
                        return (
                          <div key={p.id} className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-xs text-slate-900">{p.fullName}</span>
                              <span
                                className={`px-2 py-0.5 text-[11px] font-bold rounded border ${
                                  doneCount >= 5
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {doneCount} / 6 مستندات
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {docFields.map((f) => (
                                <label
                                  key={f.key}
                                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    disabled={!canEdit}
                                    checked={Boolean(docState[f.key])}
                                    onChange={(e) =>
                                      setVisaDocsDraft((prev) => ({
                                        ...prev,
                                        [p.id]: {
                                          ...docState,
                                          [f.key]: e.target.checked,
                                        },
                                      }))
                                    }
                                    className="rounded border-slate-300 text-teal-700"
                                  />
                                  <span>{f.label}</span>
                                </label>
                              ))}
                            </div>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={docState.notes || ''}
                              onChange={(e) =>
                                setVisaDocsDraft((prev) => ({
                                  ...prev,
                                  [p.id]: { ...docState, notes: e.target.value },
                                }))
                              }
                              placeholder="ملاحظة مستندات المسافر (مثلاً: بانتظار تعريف الراتب)..."
                              className="w-full px-2.5 py-1 text-xs border border-slate-200 rounded bg-slate-50"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Financial Summary */}
              <div className={`grid grid-cols-2 ${hideCostAndProfit ? 'sm:grid-cols-3' : 'sm:grid-cols-4 print:grid-cols-3'} gap-3 text-sm`}>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">إجمالي البيع</div>
                  <div className="font-mono font-bold text-slate-900 mt-1" dir="ltr">
                    {formatMoney(selectedBooking.totalSellingMinor, settings.currencyCode)}
                  </div>
                  {selectedBooking.sellingCurrency &&
                    selectedBooking.sellingCurrency !== settings.currencyCode &&
                    selectedBooking.totalSellingForeignMinor && (
                      <div className="font-mono text-xs text-teal-700 mt-0.5" dir="ltr">
                        {formatMoney(selectedBooking.totalSellingForeignMinor, selectedBooking.sellingCurrency)}
                      </div>
                    )}
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">المدفوع من العميل</div>
                  <div className="font-mono font-bold text-emerald-700 mt-1" dir="ltr">
                    {formatMoney(selectedBooking.paidAmountMinor, settings.currencyCode)}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">المتبقي على العميل</div>
                  <div className="font-mono font-bold text-amber-700 mt-1" dir="ltr">
                    {formatMoney(
                      Math.max(0, selectedBooking.totalSellingMinor - selectedBooking.paidAmountMinor),
                      settings.currencyCode
                    )}
                  </div>
                </div>
                {!hideCostAndProfit && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 no-print">
                    <div className="text-xs text-slate-500">صافي العمولة / الربح</div>
                    <div className="font-mono font-bold text-teal-700 mt-1" dir="ltr">
                      {formatMoney(selectedBooking.profitMinor, settings.currencyCode)}
                    </div>
                  </div>
                )}
              </div>

              {selectedBooking.customerNotes && (
                <div className="text-xs text-teal-900 bg-teal-50/70 border border-teal-200 rounded-lg p-3">
                  <strong>تعليمات وملاحظات العميل (تظهر في القسيمة والبوابة):</strong> {selectedBooking.customerNotes}
                </div>
              )}

              {selectedBooking.notes && (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 no-print">
                  <strong>ملاحظات داخلية للموظفين:</strong> {selectedBooking.notes}
                </div>
              )}

              {/* Attachments Panel */}
              <div className="border border-slate-200 rounded-lg p-4 space-y-3 no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Paperclip className="w-4 h-4 text-teal-700" />
                    <span>مرفقات التذاكر والجوازات والتأشيرات ({selectedBooking.attachments?.length || 0})</span>
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={attachmentCustomerVisible}
                          onChange={(e) => setAttachmentCustomerVisible(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>إظهار للعميل في البوابة</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{uploadingAttachment ? 'جاري الرفع...' : 'رفع مرفق (PDF / صورة)'}</span>
                        <input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.webp"
                          onChange={handleAttachmentUpload}
                          disabled={uploadingAttachment}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {attachmentNotice && (
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-1.5">
                    {attachmentNotice}
                  </div>
                )}

                {!selectedBooking.attachments || selectedBooking.attachments.length === 0 ? (
                  <div className="text-xs text-slate-500">
                    لا توجد مرفقات محفوظة لهذا الحجز بعد (يُسمح بملفات PDF و PNG و JPG و WEBP حتى 5MB).
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {selectedBooking.attachments.map((att) => {
                      const visibleToCustomer = att.isCustomerVisible !== false;
                      return (
                        <div key={att.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900 truncate">{att.fileName}</span>
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border shrink-0 ${
                                  visibleToCustomer
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {visibleToCustomer ? 'مرئي للعميل' : 'مخفي عن العميل'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                              {(att.sizeBytes / 1024).toFixed(1)} KB · {att.createdAt.slice(0, 16)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleToggleAttachmentVisibility(att.id, !visibleToCustomer)}
                                disabled={detailBusy}
                                title={visibleToCustomer ? 'إخفاء عن بوابة العميل' : 'إظهار في بوابة العميل'}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                              >
                                {visibleToCustomer ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                <span>{visibleToCustomer ? 'إخفاء' : 'إظهار'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                apiClient
                                  .downloadBookingAttachment(att.id, att.fileName)
                                  .catch((e) => setDetailError(e instanceof Error ? e.message : 'تعذر التحميل'))
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>تنزيل</span>
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleDeleteAttachment(att.id)}
                                disabled={detailBusy}
                                aria-label={`حذف المرفق ${att.fileName}`}
                                className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Quick Multi-Currency & Supplier-Level Payment Form */}
              {canEdit && (selectedBooking.status === 'CONFIRMED' || selectedBooking.status === 'COMPLETED') && (() => {
                const payableItems = (selectedBooking.serviceItems || []).filter((si) => Boolean(si.supplierId));
                const allowedPayCurrencies =
                  payDirection === 'CUSTOMER_RECEIPT' ? SYSTEM_SELLING_CURRENCIES : SUPPLIER_COST_CURRENCIES;
                const payRateCfg = getExchangeRateDisplayConfig(payCurrency, baseCurrency);
                let previewFxDiff = 0;
                try {
                  const entered = payAmount ? toMinorUnits(payAmount) : 0;
                  if (entered > 0) {
                    const mult =
                      payCurrency === baseCurrency
                        ? 1
                        : resolveMultiplierFromInputRate(Number(payRateInput) || 1, payCurrency, baseCurrency);
                    const baseVal =
                      payCurrency === baseCurrency ? entered : convertForeignToBaseMinor(entered, mult);
                    const bookedVal =
                      payBookedEquivalent.trim() && Number(payBookedEquivalent) > 0
                        ? toMinorUnits(payBookedEquivalent)
                        : baseVal;
                    previewFxDiff =
                      payDirection === 'CUSTOMER_RECEIPT' ? baseVal - bookedVal : bookedVal - baseVal;
                  }
                } catch {
                  previewFxDiff = 0;
                }

                return (
                  <form
                    onSubmit={handleRecordPayment}
                    className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/70 no-print"
                  >
                    <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                      <Wallet className="w-4 h-4 text-teal-700" />
                      <span>تسجيل دفعة مالية مرتبطة بالحجز (سند قبض / صرف متعدد العملات)</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">العملية</label>
                        <select
                          value={payDirection}
                          onChange={(e) => {
                            const nextDir = e.target.value as 'CUSTOMER_RECEIPT' | 'SUPPLIER_PAYMENT';
                            setPayDirection(nextDir);
                            if (nextDir === 'CUSTOMER_RECEIPT' && !isValidSellingCurrency(payCurrency)) {
                              setPayCurrency(baseCurrency);
                              setPayRateInput('1');
                            }
                          }}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          <option value="CUSTOMER_RECEIPT">تحصيل من العميل (قبض)</option>
                          {!hideCostAndProfit && (selectedBooking.supplierId || payableItems.length > 0) && (
                            <option value="SUPPLIER_PAYMENT">سداد للمورد (صرف)</option>
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-600 mb-1">الخزينة / البنك</label>
                        <select
                          value={payAccount}
                          onChange={(e) => setPayAccount(e.target.value)}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          {cashBankAccounts.map((acc) => (
                            <option key={acc.id} value={acc.code}>
                              {acc.code} — {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {payDirection === 'SUPPLIER_PAYMENT' && payableItems.length > 0 ? (
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">المورد / الخدمة المستهدفة</label>
                          <select
                            value={payServiceItemId}
                            onChange={(e) => setPayServiceItemId(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                          >
                            <option value="">المورد الرئيسي الافتراضي</option>
                            {payableItems.map((si) => (
                              <option key={si.id} value={si.id}>
                                {si.supplierName || 'مورد'} — {si.title}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">التاريخ</label>
                          <input
                            type="date"
                            value={payDate}
                            onChange={(e) => setPayDate(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                            required
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">عملة السند</label>
                        <select
                          value={payCurrency}
                          onChange={(e) => {
                            const nextCurr = e.target.value;
                            setPayCurrency(nextCurr);
                            setPayRateInput(String(getExchangeRateDisplayConfig(nextCurr, baseCurrency).defaultInputRate));
                          }}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                        >
                          {allowedPayCurrencies.map((c) => (
                            <option key={c} value={c}>
                              {CURRENCY_LABELS_AR[c] || c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">المبلغ ({payCurrency})</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={payAmount}
                          onChange={(e) => setPayAmount(e.target.value)}
                          placeholder="0.00"
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                          required
                        />
                      </div>
                      {payCurrency !== baseCurrency && (
                        <div>
                          <label className="block text-xs text-slate-600 mb-1 truncate" title={payRateCfg.label}>
                            {payRateCfg.label}
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0.000001"
                            value={payRateInput}
                            onChange={(e) => setPayRateInput(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                            required
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">
                          المعادل المقيد سابقاً ({baseCurrency} - اختياري)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={payBookedEquivalent}
                          onChange={(e) => setPayBookedEquivalent(e.target.value)}
                          placeholder="لتسجيل فرق العملة"
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                        />
                      </div>
                      {payDirection === 'CUSTOMER_RECEIPT' && (payAccount === '1102' || payAccount === '1104') && (
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">
                            عمولة بوابة الدفع / البطاقة ({baseCurrency})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={payGatewayFee}
                            onChange={(e) => setPayGatewayFee(e.target.value)}
                            placeholder="0.00 (اختياري)"
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                          />
                        </div>
                      )}
                      {payDirection === 'SUPPLIER_PAYMENT' && payableItems.length > 0 && (
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">التاريخ</label>
                          <input
                            type="date"
                            value={payDate}
                            onChange={(e) => setPayDate(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                            required
                          />
                        </div>
                      )}
                    </div>

                    {previewFxDiff !== 0 && (
                      <div className={`text-xs font-semibold px-2.5 py-1.5 rounded border ${previewFxDiff > 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                        {previewFxDiff > 0
                          ? `سيُرحّل ربح فروق عملة (حساب 4201): ${formatMoney(previewFxDiff, baseCurrency)}`
                          : `سيُرحّل خسارة فروق عملة (حساب 5203): ${formatMoney(Math.abs(previewFxDiff), baseCurrency)}`}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={payQueueWa}
                          onChange={(e) => setPayQueueWa(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>إرسال إشعار استلام الدفعة عبر طابور واتساب</span>
                      </label>
                      <button
                        type="submit"
                        disabled={detailBusy}
                        className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                      >
                        {detailBusy ? 'جاري الترحيل...' : 'تسجيل وترحيل السند'}
                      </button>
                    </div>
                  </form>
                );
              })()}

              {detailError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 no-print">
                  <span>{detailError}</span>
                  {isAdmin && selectedBooking.status === 'DRAFT' && detailError.includes('الائتماني') && (
                    <button
                      type="button"
                      onClick={() => handleStatusAction('confirm', true)}
                      disabled={detailBusy}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded-md cursor-pointer"
                    >
                      اعتماد وتجاوز الحد الائتماني (صلاحية المدير)
                    </button>
                  )}
                </div>
              )}

              <div className="hidden print:block">
                <PrintDocumentFooter
                  settings={settings}
                  designOverride={bookingPrintDesign}
                  documentType="booking_voucher"
                />
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {voucherBooking && (
        <BookingVoucherModal
          booking={voucherBooking}
          settings={settings}
          canSendWhatsApp={canEdit}
          onClose={() => setVoucherBooking(null)}
          onSentWhatsApp={onRefresh}
        />
      )}

      {dispatchBooking && (
        <DispatchOrderModal
          booking={dispatchBooking}
          settings={settings}
          onClose={() => setDispatchBooking(null)}
        />
      )}
    </div>
  );
}
