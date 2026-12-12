import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Plane,
  Printer,
  Receipt,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { apiClient, setAuthToken, type AuthStatusResponse, type DashboardResponse } from './api/client';
import { formatMoney } from './core/accounting';
import { AdminView } from './components/AdminView';
import { AuthGate } from './components/AuthGate';
import { BookingsView } from './components/BookingsView';
import { CustomerAppView } from './components/CustomerAppView';
import { CustomerPortalView } from './components/CustomerPortalView';
import { DashboardView } from './components/DashboardView';
import { InvoicesView } from './components/InvoicesView';
import { LedgerView } from './components/LedgerView';
import { LoyaltyView } from './components/LoyaltyView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OutboxAndRemoteView } from './components/OutboxAndRemoteView';
import { PrintFallbackBanner } from './components/PrintFallbackBanner';
import { PrintStudioView } from './components/PrintStudioView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RemotePortalView } from './components/RemotePortalView';
import { ReportsView, type ReportTab } from './components/ReportsView';
import { UiCustomizationPanel } from './components/UiCustomizationPanel';
import { VouchersView } from './components/VouchersView';
import type {
  Account,
  AuthUser,
  Booking,
  Invoice,
  JournalEntry,
  OutboxMessage,
  Party,
  UiDefaultTab,
  UiPreferences,
  User,
  UserRole,
  Voucher,
} from './core/types';
import {
  DEFAULT_UI_PREFERENCES,
  applyUiPreferencesToDocument,
  normalizeUiPreferences,
} from './core/uiPreferences';

type ActiveTab =
  | 'dashboard'
  | 'bookings'
  | 'invoices'
  | 'vouchers'
  | 'loyalty'
  | 'ledger'
  | 'reports'
  | 'outbox'
  | 'print-studio'
  | 'admin'
  | 'remote-portal';

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: UserRole[];
}> = [
  { id: 'dashboard', label: 'لوحة المتابعة', icon: LayoutDashboard },
  { id: 'bookings', label: 'الحجوزات والرحلات', icon: Plane },
  { id: 'invoices', label: 'الفواتير', icon: FileText },
  { id: 'vouchers', label: 'السندات والعملاء', icon: Receipt, roles: ['ADMIN', 'ACCOUNTANT', 'AGENT'] },
  { id: 'loyalty', label: 'برنامج الولاء', icon: Award, roles: ['ADMIN', 'ACCOUNTANT', 'AGENT'] },
  { id: 'ledger', label: 'القيود والحسابات', icon: BookOpen, roles: ['ADMIN', 'ACCOUNTANT'] },
  { id: 'reports', label: 'التقارير المالية', icon: BarChart3 },
  { id: 'outbox', label: 'واتساب والنسخ', icon: MessageSquare, roles: ['ADMIN', 'ACCOUNTANT'] },
  { id: 'print-studio', label: 'تصميم المطبوعات', icon: Printer, roles: ['ADMIN', 'ACCOUNTANT'] },
  { id: 'admin', label: 'الموظفون والتدقيق', icon: ShieldCheck, roles: ['ADMIN', 'ACCOUNTANT'] },
  { id: 'remote-portal', label: 'بوابة الجوال عن بُعد', icon: Smartphone },
];

const ROLE_BADGE_LABELS: Record<UserRole, string> = {
  ADMIN: 'مدير عام',
  ACCOUNTANT: 'محاسب مالي',
  AGENT: 'موظف حجوزات',
  VIEWER: 'مشاهد فقط',
};

export default function App() {
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const customerToken = params?.get('customer')?.trim() || '';
  let viewNode: React.ReactNode;
  if (customerToken.length >= 20) {
    viewNode = <CustomerAppView token={customerToken} />;
  } else if (params?.get('app') === '1' || customerToken === 'login') {
    viewNode = <CustomerAppView unifiedMode />;
  } else {
    const portalToken = params?.get('portal');
    if (portalToken && portalToken.trim().length >= 16) {
      viewNode = <CustomerPortalView token={portalToken.trim()} />;
    } else {
      viewNode = <MainErpApp />;
    }
  }

  return (
    <>
      <PrintFallbackBanner />
      {viewNode}
    </>
  );
}

function MainErpApp() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showCreateBookingModal, setShowCreateBookingModal] = useState(false);
  const [selectedBookingDetail, setSelectedBookingDetail] = useState<Booking | null>(null);
  const [showCreateInvoiceModal, setShowCreateInvoiceModal] = useState(false);
  const [selectedInvoiceForPrint, setSelectedInvoiceForPrint] = useState<Invoice | null>(null);
  const [selectedPartyId, setSelectedPartyId] = useState<number | null>(null);
  const [closingDate, setClosingDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [preferredReportTab, setPreferredReportTab] = useState<ReportTab | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');

  const [uiPreferences, setUiPreferences] = useState<UiPreferences>(DEFAULT_UI_PREFERENCES);
  const [uiModalOpen, setUiModalOpen] = useState(false);

  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [journals, setJournals] = useState<JournalEntry[]>([]);
  const [outbox, setOutbox] = useState<{ messages: OutboxMessage[]; whatsappLiveConfigured: boolean }>({
    messages: [],
    whatsappLiveConfigured: false,
  });

  const refreshAuthStatus = useCallback(() => {
    apiClient
      .getAuthStatus()
      .then((status) => setAuthStatus(status))
      .catch((err) => setBootError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم المحلي'));
  }, []);

  useEffect(() => {
    refreshAuthStatus();
    window.addEventListener('focus', refreshAuthStatus);
    return () => window.removeEventListener('focus', refreshAuthStatus);
  }, [refreshAuthStatus]);

  useEffect(() => {
    const fallback = dashboard?.settings?.defaultUiPreferences || DEFAULT_UI_PREFERENCES;
    if (currentUser?.uiPreferences) {
      setUiPreferences(normalizeUiPreferences(currentUser.uiPreferences, fallback));
    } else if (dashboard?.settings?.defaultUiPreferences) {
      setUiPreferences(normalizeUiPreferences(dashboard.settings.defaultUiPreferences, DEFAULT_UI_PREFERENCES));
    }
  }, [currentUser?.uiPreferences, dashboard?.settings?.defaultUiPreferences]);

  useEffect(() => {
    applyUiPreferencesToDocument(uiPreferences, dashboard?.settings || authStatus || undefined);
  }, [uiPreferences, dashboard?.settings, authStatus]);

  useEffect(() => {
    if (!authenticated) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setPasswordModalOpen(false);
        setUiModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [authenticated]);

  const loadAllData = useCallback(
    async (
      partyFilterId?: number | null,
      targetClosingDate?: string,
      targetFromDate?: string,
      targetToDate?: string
    ) => {
      setLoadingData(true);
      setDataError(null);
      const effectiveClosingDate = targetClosingDate || closingDate;
      const effectiveFromDate = targetFromDate !== undefined ? targetFromDate : fromDate;
      const effectiveToDate = targetToDate !== undefined ? targetToDate : toDate;
      const role: UserRole = currentUser?.role || 'ADMIN';
      const canFetchLedgerAndVouchers = role === 'ADMIN' || role === 'ACCOUNTANT' || role === 'VIEWER';

      try {
        const [dashRes, bookRes, accRes, partyRes, invRes, vouRes, jeRes, outRes, userRes] = await Promise.all([
          apiClient.getDashboard(
            partyFilterId ?? undefined,
            effectiveClosingDate,
            effectiveFromDate || undefined,
            effectiveToDate || undefined
          ),
          apiClient.getBookings(),
          apiClient.getAccounts(),
          apiClient.getParties(),
          apiClient.getInvoices(),
          canFetchLedgerAndVouchers ? apiClient.getVouchers() : Promise.resolve({ vouchers: [] as Voucher[] }),
          canFetchLedgerAndVouchers ? apiClient.getJournals() : Promise.resolve({ journals: [] as JournalEntry[] }),
          canFetchLedgerAndVouchers
            ? apiClient.getOutbox()
            : Promise.resolve({ messages: [] as OutboxMessage[], whatsappLiveConfigured: false }),
          apiClient.getUsers(),
        ]);
        setDashboard(dashRes);
        setBookings(bookRes.bookings);
        setAccounts(accRes.accounts);
        setParties(partyRes.parties);
        setInvoices(invRes.invoices);
        setVouchers(vouRes.vouchers);
        setJournals(jeRes.journals);
        setOutbox(outRes);
        setUsers(userRes.users);

        if (!partyFilterId && partyRes.parties.length > 0) {
          const firstId = partyRes.parties[0].id;
          setSelectedPartyId(firstId);
          const withParty = await apiClient.getDashboard(
            firstId,
            effectiveClosingDate,
            effectiveFromDate || undefined,
            effectiveToDate || undefined
          );
          setDashboard(withParty);
        }
      } catch (err) {
        setDataError(err instanceof Error ? err.message : 'تعذر تحميل البيانات المحاسبية');
      } finally {
        setLoadingData(false);
      }
    },
    [closingDate, fromDate, toDate, currentUser?.role]
  );

  useEffect(() => {
    if (authenticated) {
      loadAllData(selectedPartyId, closingDate, fromDate, toDate);
    }
  }, [authenticated, loadAllData, selectedPartyId, closingDate, fromDate, toDate]);

  const quickSearchResults = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) {
      return {
        bookings: bookings.slice(0, 5),
        invoices: [] as Invoice[],
        parties: [] as Party[],
      };
    }
    return {
      bookings: bookings
        .filter(
          (b) =>
            b.bookingNumber.toLowerCase().includes(q) ||
            b.title.toLowerCase().includes(q) ||
            (b.customerName || '').toLowerCase().includes(q) ||
            (b.pnrReference || '').toLowerCase().includes(q) ||
            b.destination.toLowerCase().includes(q)
        )
        .slice(0, 6),
      invoices: invoices
        .filter(
          (inv) =>
            inv.invoiceNumber.toLowerCase().includes(q) ||
            (inv.partyName || '').toLowerCase().includes(q)
        )
        .slice(0, 5),
      parties: parties
        .filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.phoneE164 || '').toLowerCase().includes(q)
        )
        .slice(0, 5),
    };
  }, [quickQuery, bookings, invoices, parties]);

  async function handleChangePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);
    if (newPassword.length < 6) {
      setPasswordError('كلمة المرور الجديدة يجب أن لا تقل عن 6 أحرف');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('كلمتا المرور غير متطابقتين');
      return;
    }
    setPasswordBusy(true);
    try {
      const res = await apiClient.changePassword(currentPassword, newPassword);
      setAuthToken(res.token);
      setCurrentUser(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess('تم تحديث كلمة المرور وإبطال أي جلسات سابقة بنجاح.');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleOpenInvoicePrint(invoiceId: number) {
    try {
      const res = await apiClient.getInvoiceById(invoiceId);
      setSelectedInvoiceForPrint(res.invoice);
      setActiveTab('invoices');
    } catch {
      // ignore if missing
    }
  }

  async function handleOpenBookingDetail(bookingId: number) {
    try {
      const res = await apiClient.getBookingById(bookingId);
      setSelectedBookingDetail(res.booking);
      setActiveTab('bookings');
    } catch {
      // ignore if missing
    }
  }

  function handleOpenNewBooking() {
    setActiveTab('bookings');
    setShowCreateBookingModal(true);
  }

  function handleOpenPartyStatement(partyId: number) {
    setSelectedPartyId(partyId);
    setPreferredReportTab('party');
    setActiveTab('reports');
  }

  async function handleSaveUiPreferences(patch: Partial<UiPreferences>) {
    const res = await apiClient.updateUiPreferences(patch);
    setUiPreferences(res.preferences);
    setCurrentUser((prev) => (prev ? { ...prev, uiPreferences: res.preferences } : prev));
  }

  async function handleLogout() {
    try {
      await apiClient.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setAuthenticated(false);
    setCurrentUser(null);
    setDashboard(null);
    setUiPreferences(DEFAULT_UI_PREFERENCES);
    setActiveTab('dashboard');
    refreshAuthStatus();
  }

  if (bootError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-red-200 rounded-xl p-6 max-w-md w-full text-center space-y-3">
          <h1 className="text-lg font-bold text-red-700">تعذر الاتصال بالخادم المحلي</h1>
          <p className="text-sm text-slate-600">{bootError}</p>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">جاري تشغيل الخادم المحلي وقاعدة البيانات...</div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <AuthGate
        authStatus={authStatus}
        onStatusChange={(nextStatus) => setAuthStatus(nextStatus)}
        onAuthenticated={(_token, nextStatus, user) => {
          setAuthStatus(nextStatus);
          setCurrentUser(user);
          const nextPrefs = normalizeUiPreferences(user.uiPreferences, DEFAULT_UI_PREFERENCES);
          setUiPreferences(nextPrefs);
          const allowedLanding: UiDefaultTab[] =
            user.role === 'VIEWER'
              ? ['dashboard', 'bookings', 'invoices', 'reports']
              : ['dashboard', 'bookings', 'invoices', 'vouchers', 'reports'];
          setActiveTab(allowedLanding.includes(nextPrefs.defaultTab) ? nextPrefs.defaultTab : 'dashboard');
          setAuthenticated(true);
        }}
      />
    );
  }

  const userRole: UserRole = currentUser?.role || 'ADMIN';
  const canEditBookings = userRole === 'ADMIN' || userRole === 'ACCOUNTANT' || userRole === 'AGENT';
  const canCancelBookings = userRole === 'ADMIN' || userRole === 'ACCOUNTANT';
  const canManageAccounting = userRole === 'ADMIN' || userRole === 'ACCOUNTANT';
  const isAdmin = userRole === 'ADMIN';
  const hideCostAndProfit = userRole === 'AGENT' && Boolean(dashboard?.settings.hideCostAndProfitForAgents);

  const visibleNavItems = NAV_ITEMS.filter(
    (item) =>
      (!item.roles || item.roles.includes(userRole)) &&
      (item.id !== 'remote-portal' || uiPreferences.showRemotePortalNav)
  );

  const brandTitle = dashboard?.settings.brandTitle?.trim() || authStatus.brandTitle?.trim() || 'ميزان للسياحة والمحاسبة';
  const companyDisplayName = dashboard?.settings.companyName || authStatus.companyName;
  const companySlogan = dashboard?.settings.companySlogan?.trim() || authStatus.companySlogan?.trim() || '';
  const logoDataUrl = dashboard?.settings.logoDataUrl ?? authStatus.logoDataUrl ?? null;
  const isLightSidebar = uiPreferences.sidebarStyle === 'light';

  if (activeTab === 'remote-portal' && dashboard) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-6">
        <RemotePortalView
          data={dashboard}
          bookings={bookings}
          invoices={invoices}
          parties={parties}
          onOpenBookingDetail={handleOpenBookingDetail}
          onOpenInvoicePrint={handleOpenInvoicePrint}
          onExitPortal={() => setActiveTab('dashboard')}
        />
      </div>
    );
  }

  const currentNavLabel = visibleNavItems.find((n) => n.id === activeTab)?.label || 'ميزان';

  return (
    <div className="min-h-screen flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col w-68 shrink-0 border-l no-print ${
          isLightSidebar
            ? 'bg-white text-slate-900 border-slate-200 shadow-xs'
            : 'erp-sidebar-dark text-slate-100 border-slate-800/80'
        }`}
      >
        <div className={`px-5 py-4 border-b flex items-center gap-3 ${isLightSidebar ? 'border-slate-200' : 'border-white/10'}`}>
          {logoDataUrl ? (
            <img
              src={logoDataUrl}
              alt={companyDisplayName}
              className="w-11 h-11 rounded-xl object-contain bg-white border border-slate-200 p-1 shadow-xs shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center shadow-xs shrink-0">
              <Plane className="w-5 h-5" />
            </div>
          )}
          <div className="min-w-0">
            <div className={`text-base font-extrabold tracking-tight truncate ${isLightSidebar ? 'text-slate-900' : 'text-white'}`}>
              {brandTitle}
            </div>
            <div className={`text-xs mt-0.5 truncate ${isLightSidebar ? 'text-slate-600' : 'text-slate-300/85'}`}>
              {companyDisplayName}
            </div>
            {companySlogan && (
              <div className={`text-[11px] truncate ${isLightSidebar ? 'text-teal-700' : 'text-sky-300'}`}>
                {companySlogan}
              </div>
            )}
          </div>
        </div>

        <nav aria-label="القائمة الرئيسية" className="flex-1 p-3.5 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-xl transition-all duration-150 text-right cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : isLightSidebar
                      ? 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      : 'text-slate-300 hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className={`p-3.5 border-t space-y-1.5 ${isLightSidebar ? 'border-slate-200' : 'border-white/10'}`}>
          {currentUser && (
            <div className={`px-3.5 py-2.5 rounded-xl mb-1 ${isLightSidebar ? 'bg-slate-100 border border-slate-200' : 'bg-white/[0.06] border border-white/10'}`}>
              <div className={`text-xs font-bold truncate ${isLightSidebar ? 'text-slate-900' : 'text-white'}`}>
                {currentUser.fullName}
              </div>
              <div className={`text-[11px] mt-0.5 ${isLightSidebar ? 'text-teal-700' : 'text-sky-300'}`}>
                {ROLE_BADGE_LABELS[currentUser.role]}
              </div>
            </div>
          )}
          <div className="py-1">
            <PWAInstallButton compact label="تثبيت كتطبيق" />
          </div>
          <button
            type="button"
            onClick={() => setUiModalOpen(true)}
            className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-sm rounded-xl transition-colors cursor-pointer ${
              isLightSidebar ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:text-white hover:bg-white/8'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>تخصيص الواجهة</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPasswordError(null);
              setPasswordSuccess(null);
              setPasswordModalOpen(true);
            }}
            className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-sm rounded-xl transition-colors cursor-pointer ${
              isLightSidebar ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:text-white hover:bg-white/8'
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>تغيير كلمة المرور</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-sm rounded-xl transition-colors cursor-pointer ${
              isLightSidebar ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:text-white hover:bg-white/8'
            }`}
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className={`w-68 flex flex-col h-full ${isLightSidebar ? 'bg-white text-slate-900' : 'erp-sidebar-dark text-slate-100'}`}>
            <div className={`px-4 py-4 border-b flex items-center justify-between gap-2 ${isLightSidebar ? 'border-slate-200' : 'border-white/10'}`}>
              <div className="flex items-center gap-2.5 min-w-0">
                {logoDataUrl ? (
                  <img
                    src={logoDataUrl}
                    alt={companyDisplayName}
                    className="w-8 h-8 rounded-lg object-contain bg-white border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <Plane className="w-4 h-4" />
                  </div>
                )}
                <span className={`font-bold text-sm truncate ${isLightSidebar ? 'text-slate-900' : 'text-white'}`}>
                  {brandTitle}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="إغلاق القائمة"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-xl text-right cursor-pointer ${
                      active
                        ? 'bg-teal-700 text-white shadow-sm'
                        : isLightSidebar
                          ? 'text-slate-700 hover:bg-slate-100'
                          : 'text-slate-300 hover:bg-white/8'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className={`p-3 border-t space-y-1.5 ${isLightSidebar ? 'border-slate-200' : 'border-white/10'}`}>
              {currentUser && (
                <div className={`px-3 py-2 rounded-xl ${isLightSidebar ? 'bg-slate-100 border border-slate-200' : 'bg-white/[0.06] border border-white/10'}`}>
                  <div className={`text-xs font-semibold truncate ${isLightSidebar ? 'text-slate-900' : 'text-white'}`}>
                    {currentUser.fullName}
                  </div>
                  <div className={`text-[11px] ${isLightSidebar ? 'text-teal-700' : 'text-sky-300'}`}>
                    {ROLE_BADGE_LABELS[currentUser.role]}
                  </div>
                </div>
              )}
              <div className="py-1">
                <PWAInstallButton compact label="تثبيت كتطبيق" />
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setUiModalOpen(true);
                }}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm rounded-xl cursor-pointer ${
                  isLightSidebar ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:text-white hover:bg-white/8'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>تخصيص الواجهة</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setPasswordError(null);
                  setPasswordSuccess(null);
                  setPasswordModalOpen(true);
                }}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm rounded-xl cursor-pointer ${
                  isLightSidebar ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:text-white hover:bg-white/8'
                }`}
              >
                <KeyRound className="w-4 h-4" />
                <span>تغيير كلمة المرور</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm rounded-xl cursor-pointer ${
                  isLightSidebar ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:text-white hover:bg-white/8'
                }`}
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>
          <div className="flex-1 bg-slate-900/50 backdrop-blur-xs" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 h-16 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="فتح قائمة التنقل"
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-xl cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">{currentNavLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setUiModalOpen(true)}
              title="تخصيص ألوان ومظهر الواجهة"
              aria-label="تخصيص الواجهة"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
              <span className="hidden md:inline">تخصيص الواجهة</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setQuickQuery('');
                setSearchOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-teal-700" />
              <span className="hidden sm:inline">بحث سريع</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-white border border-slate-300 rounded text-slate-500" dir="ltr">
                Ctrl+K
              </kbd>
            </button>
            {canEditBookings && activeTab !== 'bookings' && activeTab !== 'invoices' && (
              <button
                type="button"
                onClick={handleOpenNewBooking}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl shadow-xs transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                + حجز جديد
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {dataError && (
            <div role="alert" className="mb-6 bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 flex items-center justify-between text-sm">
              <span>{dataError}</span>
              <button
                type="button"
                onClick={() => loadAllData(selectedPartyId)}
                className="font-semibold underline cursor-pointer"
              >
                إعادة المحاولة
              </button>
            </div>
          )}

          {loadingData && !dashboard ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          ) : (
            dashboard && (
              <>
                {activeTab === 'dashboard' && (
                  <DashboardView
                    data={dashboard}
                    onNavigate={(tab) => setActiveTab(tab as ActiveTab)}
                    onOpenNewBooking={handleOpenNewBooking}
                    onOpenBookingDetail={handleOpenBookingDetail}
                    onOpenInvoicePrint={handleOpenInvoicePrint}
                    onRefresh={() => loadAllData(selectedPartyId)}
                    canQueueReminders={canEditBookings}
                    hideCostAndProfit={hideCostAndProfit}
                    uiPreferences={uiPreferences}
                  />
                )}

                {activeTab === 'bookings' && (
                  <BookingsView
                    bookings={bookings}
                    parties={parties}
                    users={users}
                    accounts={accounts}
                    settings={dashboard.settings}
                    showCreateModal={showCreateBookingModal}
                    onOpenCreateModal={() => setShowCreateBookingModal(true)}
                    onCloseCreateModal={() => setShowCreateBookingModal(false)}
                    selectedBooking={selectedBookingDetail}
                    onSelectBooking={setSelectedBookingDetail}
                    onOpenInvoicePrint={handleOpenInvoicePrint}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                    canEdit={canEditBookings}
                    canCancel={canCancelBookings}
                    canManageAccounting={canManageAccounting}
                    hideCostAndProfit={hideCostAndProfit}
                    isAdmin={isAdmin}
                  />
                )}

                {activeTab === 'invoices' && (
                  <InvoicesView
                    invoices={invoices}
                    parties={parties}
                    settings={dashboard.settings}
                    showCreateModal={showCreateInvoiceModal}
                    onOpenCreateModal={() => setShowCreateInvoiceModal(true)}
                    onCloseCreateModal={() => setShowCreateInvoiceModal(false)}
                    selectedInvoice={selectedInvoiceForPrint}
                    onSelectInvoice={setSelectedInvoiceForPrint}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                    canCreate={canManageAccounting}
                  />
                )}

                {activeTab === 'vouchers' && (
                  <VouchersView
                    vouchers={vouchers}
                    parties={parties}
                    accounts={accounts}
                    settings={dashboard.settings}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                    onOpenPartyStatement={handleOpenPartyStatement}
                    canManageAccounting={canManageAccounting}
                  />
                )}

                {activeTab === 'loyalty' && (userRole === 'ADMIN' || userRole === 'ACCOUNTANT' || userRole === 'AGENT') && (
                  <LoyaltyView
                    settings={dashboard.settings}
                    canManageSettings={canManageAccounting}
                    onRefreshDashboard={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                  />
                )}

                {activeTab === 'ledger' && (
                  <LedgerView
                    accounts={accounts}
                    journals={journals}
                    settings={dashboard.settings}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                  />
                )}

                {activeTab === 'reports' && (
                  <ReportsView
                    data={dashboard}
                    bookings={bookings}
                    parties={parties}
                    accounts={accounts}
                    users={users}
                    selectedPartyId={selectedPartyId}
                    onChangePartyId={(id) => {
                      setSelectedPartyId(id);
                    }}
                    closingDate={closingDate}
                    onChangeClosingDate={(dateIso) => {
                      setClosingDate(dateIso);
                    }}
                    fromDate={fromDate}
                    toDate={toDate}
                    onChangeDateRange={(nextFrom, nextTo) => {
                      setFromDate(nextFrom);
                      setToDate(nextTo);
                    }}
                    preferredTab={preferredReportTab}
                    onClearPreferredTab={() => setPreferredReportTab(null)}
                    canManageAccounting={canManageAccounting}
                    hideCostAndProfit={hideCostAndProfit}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                  />
                )}

                {activeTab === 'outbox' && (
                  <OutboxAndRemoteView
                    messages={outbox.messages}
                    whatsappLiveConfigured={outbox.whatsappLiveConfigured}
                    settings={dashboard.settings}
                    invoices={invoices}
                    parties={parties}
                    bookings={bookings}
                    onOpenInvoicePrint={handleOpenInvoicePrint}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                    canAdmin={isAdmin}
                    canDispatch={canManageAccounting}
                  />
                )}

                {activeTab === 'print-studio' && canManageAccounting && (
                  <PrintStudioView
                    settings={dashboard.settings}
                    userRole={userRole}
                    onRefresh={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                  />
                )}

                {activeTab === 'admin' && canManageAccounting && (
                  <AdminView
                    currentUserRole={userRole}
                    users={users}
                    settings={dashboard.settings}
                    onRefreshUsers={() => loadAllData(selectedPartyId, closingDate, fromDate, toDate)}
                    uiPreferences={uiPreferences}
                    onSaveUiPreferences={handleSaveUiPreferences}
                    onOpenPrintStudio={() => setActiveTab('print-studio')}
                  />
                )}
              </>
            )
          )}
        </main>
      </div>

      {/* Global Quick Search Modal (Ctrl+K) */}
      {searchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="البحث السريع في النظام"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 pt-16 no-print"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200">
              <Search className="w-4 h-4 text-teal-700 shrink-0" />
              <input
                type="search"
                autoFocus
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="ابحث برقم الحجز، مرجع PNR، رقم الفاتورة، اسم العميل، أو رقم الهاتف..."
                className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="إغلاق البحث"
                className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-3 space-y-4">
              {quickSearchResults.bookings.length === 0 &&
              quickSearchResults.invoices.length === 0 &&
              quickSearchResults.parties.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  لا توجد نتائج مطابقة لعبارة البحث «{quickQuery}»
                </div>
              ) : (
                <>
                  {quickSearchResults.bookings.length > 0 && (
                    <div>
                      <div className="text-[11px] font-bold text-slate-500 px-2 mb-1">
                        {quickQuery.trim() ? 'الحجوزات والرحلات' : 'أحدث الحجوزات'}
                      </div>
                      <div className="divide-y divide-slate-100">
                        {quickSearchResults.bookings.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              handleOpenBookingDetail(b.id);
                            }}
                            className="w-full px-3 py-2 flex items-center justify-between gap-3 text-right hover:bg-teal-50/70 rounded-lg cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Plane className="w-4 h-4 text-teal-700 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 truncate">
                                  <span className="font-mono text-teal-700 ml-1.5" dir="ltr">{b.bookingNumber}</span>
                                  {b.title}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {b.customerName} · {b.destination}
                                  {b.pnrReference ? ` · PNR: ${b.pnrReference}` : ''}
                                </div>
                              </div>
                            </div>
                            <span className="font-mono text-xs font-semibold text-slate-700 shrink-0" dir="ltr">
                              {formatMoney(b.totalSellingMinor, dashboard?.settings.currencyCode || 'USD')}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {quickSearchResults.invoices.length > 0 && (
                    <div>
                      <div className="text-[11px] font-bold text-slate-500 px-2 mb-1">الفواتير الضريبية</div>
                      <div className="divide-y divide-slate-100">
                        {quickSearchResults.invoices.map((inv) => (
                          <button
                            key={inv.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              handleOpenInvoicePrint(inv.id);
                            }}
                            className="w-full px-3 py-2 flex items-center justify-between gap-3 text-right hover:bg-teal-50/70 rounded-lg cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileText className="w-4 h-4 text-teal-700 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 truncate">
                                  <span className="font-mono text-teal-700 ml-1.5" dir="ltr">{inv.invoiceNumber}</span>
                                  {inv.partyName || 'فاتورة'}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono" dir="ltr">{inv.invoiceDate}</div>
                              </div>
                            </div>
                            <span className="font-mono text-xs font-semibold text-slate-700 shrink-0" dir="ltr">
                              {formatMoney(inv.totalMinor, dashboard?.settings.currencyCode || 'USD')}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {quickSearchResults.parties.length > 0 && (
                    <div>
                      <div className="text-[11px] font-bold text-slate-500 px-2 mb-1">العملاء والموردون</div>
                      <div className="divide-y divide-slate-100">
                        {quickSearchResults.parties.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              handleOpenPartyStatement(p.id);
                            }}
                            className="w-full px-3 py-2 flex items-center justify-between gap-3 text-right hover:bg-teal-50/70 rounded-lg cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Users className="w-4 h-4 text-teal-700 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 truncate">{p.name}</div>
                                <div className="text-[11px] text-slate-500 font-mono" dir="ltr">{p.phoneE164 || '—'}</div>
                              </div>
                            </div>
                            <span className="text-[11px] font-semibold text-teal-700 shrink-0">كشف الحساب</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Self-Service Password Change Modal */}
      {passwordModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تغيير كلمة المرور"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-teal-700" />
                <h3 className="text-base font-bold text-slate-900">تغيير كلمة المرور</h3>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalOpen(false)}
                aria-label="إغلاق"
                className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleChangePasswordSubmit} className="space-y-3">
              <div>
                <label htmlFor="pw-current" className="block text-xs font-medium text-slate-700 mb-1">
                  كلمة المرور الحالية
                </label>
                <input
                  id="pw-current"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label htmlFor="pw-new" className="block text-xs font-medium text-slate-700 mb-1">
                  كلمة المرور الجديدة (6 أحرف فأكثر)
                </label>
                <input
                  id="pw-new"
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label htmlFor="pw-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                  تأكيد كلمة المرور الجديدة
                </label>
                <input
                  id="pw-confirm"
                  type="password"
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>

              {passwordError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {passwordError}
                </div>
              )}
              {passwordSuccess && (
                <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {passwordSuccess}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="submit"
                  disabled={passwordBusy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {passwordBusy ? 'جاري التحديث...' : 'حفظ كلمة المرور الجديدة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Personal & Admin UI Customization Modal */}
      {uiModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تخصيص إعدادات الواجهة"
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto no-print"
          onClick={() => setUiModalOpen(false)}
        >
          <div
            className="bg-slate-50 border border-slate-200 rounded-2xl w-full max-w-4xl p-5 sm:p-6 my-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-teal-700" />
                <h3 className="text-base font-bold text-slate-900">تخصيص إعدادات الواجهة والمظهر</h3>
              </div>
              <button
                type="button"
                onClick={() => setUiModalOpen(false)}
                aria-label="إغلاق نافذة التخصيص"
                className="p-1.5 text-slate-400 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <UiCustomizationPanel
              preferences={uiPreferences}
              onSavePreferences={handleSaveUiPreferences}
              settings={dashboard?.settings}
              canEditBranding={isAdmin}
              onRefreshSettings={async () => {
                refreshAuthStatus();
                await loadAllData(selectedPartyId, closingDate, fromDate, toDate);
              }}
              userRole={userRole}
              onOpenPrintStudio={
                canManageAccounting
                  ? () => {
                      setUiModalOpen(false);
                      setActiveTab('print-studio');
                    }
                  : undefined
              }
            />
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
