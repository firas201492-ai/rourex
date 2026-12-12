import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Briefcase,
  Building2,
  Calendar,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  FileText,
  Gift,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Plane,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, formatServiceDetailsBadges } from '../core/accounting';
import { LOYALTY_TIER_LABELS_AR, getTierMultiplierPercent } from '../core/loyalty';
import { triggerDocumentPrint } from '../core/printHelper';
import type {
  BookingServiceType,
  BookingStatus,
  CustomerPortalAccountPayload,
  CustomerPortalBookingItem,
  CustomerPortalMetaPayload,
  LoyaltyTier,
  VisaStage,
} from '../core/types';
import { formatUiDate } from '../core/uiPreferences';
import { OfflineIndicator } from './OfflineIndicator';
import { PWAInstallButton } from './PWAInstallButton';

interface CustomerAppViewProps {
  token?: string;
  unifiedMode?: boolean;
}

type AppTab = 'loyalty' | 'bookings' | 'financials' | 'invoices';

const STATUS_LABELS: Record<BookingStatus, string> = {
  DRAFT: 'عرض مبدئي',
  CONFIRMED: 'حجز مؤكد',
  COMPLETED: 'رحلة مكتملة',
  CANCELLED: 'ملغى',
};

const SERVICE_LABELS: Record<BookingServiceType, string> = {
  FLIGHT: 'تذكرة طيران',
  HOTEL: 'إقامة فندقية',
  PACKAGE: 'برنامج سياحي',
  VISA: 'تأشيرة سفر',
  TRANSFER: 'خدمة نقل',
};

const VISA_STAGE_ORDER: VisaStage[] = [
  'DOCS_RECEIVED',
  'APPOINTMENT_BOOKED',
  'EMBASSY_PROCESSING',
  'ISSUED',
  'DELIVERED',
];

const VISA_STAGE_LABELS: Record<VisaStage, string> = {
  DOCS_RECEIVED: 'استلام المستندات',
  APPOINTMENT_BOOKED: 'حجز الموعد',
  EMBASSY_PROCESSING: 'قيد المعالجة بالسفارة',
  ISSUED: 'صدرت التأشيرة',
  DELIVERED: 'تم التسليم',
  REJECTED: 'مرفوضة',
};

const TX_TYPE_LABELS: Record<string, string> = {
  EARN: 'اكتساب نقاط',
  REDEEM: 'استبدال نقاط',
  BONUS: 'مكافأة',
  ADJUST: 'تعديل إداري',
  EXPIRE: 'انتهاء صلاحية',
};

const STATEMENT_KIND_LABELS: Record<string, string> = {
  BOOKING: 'حجز',
  INVOICE: 'فاتورة',
  VOUCHER: 'سند',
  LOYALTY_CREDIT: 'خصم ولاء',
  FEE: 'رسوم إلغاء',
};

const TIER_CARD_STYLES: Record<LoyaltyTier, { bg: string; badge: string; bar: string }> = {
  BRONZE: {
    bg: 'bg-gradient-to-bl from-amber-900 via-amber-800 to-stone-900 text-white',
    badge: 'bg-amber-400/20 text-amber-100 border-amber-300/30',
    bar: 'bg-amber-300',
  },
  SILVER: {
    bg: 'bg-gradient-to-bl from-slate-700 via-slate-800 to-slate-900 text-white',
    badge: 'bg-white/15 text-slate-100 border-white/25',
    bar: 'bg-slate-200',
  },
  GOLD: {
    bg: 'bg-gradient-to-bl from-yellow-700 via-amber-700 to-stone-900 text-white',
    badge: 'bg-yellow-300/20 text-yellow-100 border-yellow-200/40',
    bar: 'bg-yellow-300',
  },
  PLATINUM: {
    bg: 'bg-gradient-to-bl from-teal-800 via-slate-900 to-slate-950 text-white',
    badge: 'bg-teal-300/20 text-teal-100 border-teal-300/35',
    bar: 'bg-teal-300',
  },
};

const REQUEST_STATUS_LABELS: Record<string, { label: string; style: string }> = {
  PENDING: { label: 'قيد المراجعة', style: 'text-amber-800 bg-amber-50 border-amber-200' },
  APPROVED: { label: 'معتمد ومنفذ', style: 'text-emerald-800 bg-emerald-50 border-emerald-200' },
  REJECTED: { label: 'مرفوض', style: 'text-red-800 bg-red-50 border-red-200' },
};

export function CustomerAppView({ token = '', unifiedMode = false }: CustomerAppViewProps) {
  const [activeToken, setActiveToken] = useState(token);
  const [meta, setMeta] = useState<CustomerPortalMetaPayload | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [rememberDevice, setRememberDevice] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Kept strictly in React state memory (never localStorage/sessionStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [account, setAccount] = useState<CustomerPortalAccountPayload | null>(null);
  const [refreshingAccount, setRefreshingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('loyalty');
  const [expandedBookingId, setExpandedBookingId] = useState<number | null>(null);
  const [downloadingAttId, setDownloadingAttId] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Customer self-service redemption request form
  const [redeemPointsInput, setRedeemPointsInput] = useState('');
  const [redeemNotesInput, setRedeemNotesInput] = useState('');
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemSuccess, setRedeemSuccess] = useState<string | null>(null);
  const [redeemError, setRedeemError] = useState<string | null>(null);

  // Customer self-service new quote / trip request form
  const [showQuoteForm, setShowQuoteForm] = useState(false);
  const [quoteServiceType, setQuoteServiceType] = useState<BookingServiceType>('PACKAGE');
  const [quoteDestination, setQuoteDestination] = useState('');
  const [quoteTravelDate, setQuoteTravelDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [quoteReturnDate, setQuoteReturnDate] = useState('');
  const [quoteTravelersCount, setQuoteTravelersCount] = useState('2');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteSuccess, setQuoteSuccess] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  useEffect(() => {
    setActiveToken(token);
  }, [token]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevTheme = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', 'light');
    return () => {
      if (prevTheme) {
        document.documentElement.setAttribute('data-theme', prevTheme);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingMeta(true);
    setMetaError(null);

    const boot = async () => {
      try {
        if (unifiedMode && !token) {
          const [metaRes, resumed] = await Promise.all([
            apiClient.getUnifiedCustomerAppMeta(),
            apiClient.resumeUnifiedCustomerAppSession(),
          ]);
          if (!active) return;
          setMeta({
            ...metaRes.meta,
            customerFirstNameHint: 'حسابك الشخصي',
            phoneHint: 'مسجل بالشركة',
            linkEnabled: true,
          });
          if (typeof document !== 'undefined') {
            document.title = `${metaRes.meta.programName} — ${metaRes.meta.brandTitle || metaRes.meta.companyName}`;
          }
          if (resumed) {
            setActiveToken(resumed.portalToken);
            setSessionToken(resumed.token);
            setAccount(resumed.account);
            if (resumed.account.bookings.length > 0) {
              setExpandedBookingId(resumed.account.bookings[0].id);
            }
          }
        } else {
          const [metaRes, resumed] = await Promise.all([
            apiClient.getCustomerPortalMeta(token),
            apiClient.resumeCustomerPortalSession(token),
          ]);
          if (!active) return;
          setMeta(metaRes.meta);
          if (typeof document !== 'undefined') {
            document.title = `${metaRes.meta.programName} — ${metaRes.meta.brandTitle || metaRes.meta.companyName}`;
          }
          if (resumed) {
            setActiveToken(token);
            setSessionToken(resumed.token);
            setAccount(resumed.account);
            if (resumed.account.bookings.length > 0) {
              setExpandedBookingId(resumed.account.bookings[0].id);
            }
          }
        }
      } catch (err) {
        if (active) {
          setMetaError(err instanceof Error ? err.message : 'تعذر فتح تطبيق العميل');
        }
      } finally {
        if (active) setLoadingMeta(false);
      }
    };

    boot();
    return () => {
      active = false;
    };
  }, [token, unifiedMode]);

  const handleRefreshAccount = useCallback(async () => {
    if (!sessionToken || !activeToken) return;
    setRefreshingAccount(true);
    setAccountError(null);
    try {
      const res = await apiClient.getCustomerPortalAccount(activeToken, sessionToken);
      setAccount(res.account);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحديث البيانات';
      setAccountError(msg);
      if (msg.includes('انتهت') || msg.includes('صلاحية') || msg.includes('401')) {
        setSessionToken(null);
        setAccount(null);
      }
    } finally {
      setRefreshingAccount(false);
    }
  }, [activeToken, sessionToken]);

  async function handleVerifyPhoneSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!phoneInput.trim()) {
      setVerifyError('أدخل رقم الجوال المسجل للمتابعة');
      return;
    }
    setVerifying(true);
    setVerifyError(null);
    setOtpNotice(null);
    try {
      if (unifiedMode && !token) {
        if (!otpRequested) {
          const reqRes = await apiClient.requestCustomerAppOtp(phoneInput.trim());
          setOtpRequested(true);
          setOtpNotice(
            reqRes.whatsappLive
              ? 'تم إرسال رمز التحقق المكون من 6 أرقام إلى واتساب جوالك المسجل.'
              : 'تم تجهيز رمز التحقق المكون من 6 أرقام في صندوق واتساب لدى الشركة — أدخله أدناه للمتابعة.'
          );
        } else {
          if (!otpInput.trim()) {
            setVerifyError('أدخل رمز التحقق المكون من 6 أرقام');
            setVerifying(false);
            return;
          }
          const res = await apiClient.verifyCustomerAppOtp(
            phoneInput.trim(),
            otpInput.trim(),
            rememberDevice
          );
          setActiveToken(res.portalToken);
          setSessionToken(res.token);
          setAccount(res.account);
          setPhoneInput('');
          setOtpInput('');
          setOtpRequested(false);
          if (res.account.bookings.length > 0) {
            setExpandedBookingId(res.account.bookings[0].id);
          }
        }
      } else {
        const res = await apiClient.verifyCustomerPortalPhone(
          activeToken || token,
          phoneInput.trim(),
          rememberDevice
        );
        setSessionToken(res.token);
        setAccount(res.account);
        setPhoneInput('');
        if (res.account.bookings.length > 0) {
          setExpandedBookingId(res.account.bookings[0].id);
        }
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'تعذر التحقق من البيانات');
    } finally {
      setVerifying(false);
    }
  }

  async function handleLockSession() {
    if (unifiedMode && !token) {
      await apiClient.logoutUnifiedCustomerAppSession();
      setActiveToken('');
    } else if (activeToken || token) {
      await apiClient.logoutCustomerPortalSession(activeToken || token);
    }
    setSessionToken(null);
    setAccount(null);
    setOtpRequested(false);
    setOtpInput('');
    setOtpNotice(null);
    setVerifyError(null);
    setAccountError(null);
    setDownloadError(null);
  }

  async function handleSubmitRedemptionRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionToken || !activeToken || !account) return;
    const pts = Math.round(Number(redeemPointsInput));
    if (!Number.isInteger(pts) || pts <= 0) {
      setRedeemError('يرجى إدخال عدد نقاط صحيح');
      return;
    }
    setRedeemBusy(true);
    setRedeemError(null);
    setRedeemSuccess(null);
    try {
      const req = await apiClient.submitCustomerRedemptionRequest(activeToken, sessionToken, {
        pointsRequested: pts,
        notes: redeemNotesInput.trim() || null,
      });
      setRedeemPointsInput('');
      setRedeemNotesInput('');
      setRedeemSuccess(`تم إرسال طلب استبدال ${req.pointsRequested} نقطة (${req.requestNumber}) للمراجعة بنجاح.`);
      await handleRefreshAccount();
    } catch (err) {
      setRedeemError(err instanceof Error ? err.message : 'تعذر إرسال طلب الاستبدال');
    } finally {
      setRedeemBusy(false);
    }
  }

  async function handleSubmitQuoteRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionToken || !activeToken || !account) return;
    if (!quoteDestination.trim()) {
      setQuoteError('يرجى إدخال الوجهة المطلوبة للرحلة أو الخدمة');
      return;
    }
    if (!quoteTravelDate) {
      setQuoteError('يرجى تحديد تاريخ السفر المتوقع');
      return;
    }
    setQuoteBusy(true);
    setQuoteError(null);
    setQuoteSuccess(null);
    try {
      const travelers = Math.max(1, Math.round(Number(quoteTravelersCount) || 1));
      const quotation = await apiClient.submitCustomerQuoteRequest(activeToken, sessionToken, {
        serviceType: quoteServiceType,
        destination: quoteDestination.trim(),
        travelDate: quoteTravelDate,
        returnDate: quoteReturnDate.trim() || null,
        travelersCount: travelers,
        notes: quoteNotes.trim() || null,
      });
      setQuoteDestination('');
      setQuoteReturnDate('');
      setQuoteNotes('');
      setShowQuoteForm(false);
      setQuoteSuccess(
        `تم إرسال طلب عرض السعر رقم ${quotation.quoteNumber} بنجاح، وسيتواصل معك فريق المبيعات بالتفاصيل والأسعار قريباً.`
      );
    } catch (err) {
      setQuoteError(err instanceof Error ? err.message : 'تعذر إرسال طلب عرض السعر');
    } finally {
      setQuoteBusy(false);
    }
  }

  async function handleDownloadAttachment(attId: number, fileName: string) {
    if (!sessionToken || !activeToken) return;
    setDownloadingAttId(attId);
    setDownloadError(null);
    try {
      const res = await fetch(
        `/api/public/customer/${encodeURIComponent(activeToken)}/attachments/${attId}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${sessionToken}` },
        }
      );
      if (!res.ok) {
        let msg = 'تعذر تحميل المرفق';
        try {
          const body = (await res.json()) as { error?: string };
          if (body?.error) msg = body.error;
        } catch {
          // ignore parse failure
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
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'تعذر تنزيل المرفق');
    } finally {
      setDownloadingAttId(null);
    }
  }

  if (loadingMeta) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 mx-auto rounded-xl bg-teal-700 text-white flex items-center justify-center">
            <Award className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-600">جاري تجهيز تطبيق العميل...</p>
        </div>
      </div>
    );
  }

  if (metaError || !meta || !meta.linkEnabled) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full text-center space-y-3 shadow-xs">
          <div className="w-12 h-12 mx-auto rounded-xl bg-red-50 border border-red-200 text-red-700 flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">الرابط غير متاح حالياً</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {metaError ||
              'تم إيقاف رابط الدخول الخاص مؤقتاً أو تم استبداله برابط جديد. تواصل مع خدمة العملاء لتجديد رابطك.'}
          </p>
        </div>
        <OfflineIndicator />
      </div>
    );
  }

  // Phone verification gate (private link OR unified OTP login)
  if (!sessionToken || !account) {
    const isUnified = unifiedMode && !token;
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 shadow-xs space-y-5">
            <div className="flex items-center gap-3.5">
              {meta.logoDataUrl ? (
                <img
                  src={meta.logoDataUrl}
                  alt={meta.companyName}
                  className="w-12 h-12 rounded-xl object-contain border border-slate-200 bg-white p-1 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                  <Plane className="w-6 h-6" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-teal-700 truncate">
                  {meta.brandTitle || meta.companyName}
                </div>
                <h1 className="text-lg font-extrabold text-slate-900 truncate">{meta.programName}</h1>
                {meta.companySlogan && (
                  <div className="text-xs text-slate-500 truncate">{meta.companySlogan}</div>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span>
                  {isUnified
                    ? 'البوابة الموحدة للعملاء · دخول برقم الجوال ورمز واتساب'
                    : `دخول محمي برقم الجوال · حساب ${meta.customerFirstNameHint}`}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {isUnified
                  ? 'أدخل رقم جوالك المسجل لدى الشركة لإرسال رمز تحقق عبر واتساب واستعراض ولائك وذممك وحجوزاتك.'
                  : 'أدخل رقم جوالك المسجل لدى الشركة لاستعراض نقاط الولاء، الذمم المالية، وتفاصيل حجوزاتك.'}
              </p>
              {!isUnified && (
                <div className="text-xs text-slate-500 pt-1">
                  تلميح الرقم المسجل:{' '}
                  <span className="font-mono font-bold text-slate-800 tabular-nums" dir="ltr">
                    {meta.phoneHint}
                  </span>
                </div>
              )}
            </div>

            <form onSubmit={handleVerifyPhoneSubmit} className="space-y-4">
              <div>
                <label htmlFor="customer-phone-verify" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  رقم الجوال المسجل
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-phone-verify"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    autoFocus
                    disabled={isUnified && otpRequested}
                    dir="ltr"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="+966 5X XXX XXXX"
                    className="w-full min-h-[48px] pr-10 pl-4 py-2.5 text-base font-mono border border-slate-300 rounded-xl bg-white text-slate-900 placeholder:text-slate-400 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-700"
                    required
                  />
                </div>
              </div>

              {isUnified && otpRequested && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="customer-otp-code" className="text-xs font-semibold text-slate-700">
                      رمز التحقق (6 أرقام)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpRequested(false);
                        setOtpInput('');
                        setOtpNotice(null);
                      }}
                      className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                    >
                      تغيير الرقم
                    </button>
                  </div>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="customer-otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      autoFocus
                      dir="ltr"
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      placeholder="123456"
                      className="w-full min-h-[48px] pr-10 pl-4 py-2.5 text-lg tracking-widest font-mono border border-slate-300 rounded-xl bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-700"
                      required
                    />
                  </div>
                </div>
              )}

              {otpNotice && (
                <div className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
                  {otpNotice}
                </div>
              )}

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberDevice}
                  onChange={(e) => setRememberDevice(e.target.checked)}
                  className="w-4 h-4 accent-teal-700"
                />
                <span>تذكر هذا الجهاز لمدة 30 يوماً (دخول تلقائي عند فتح التطبيق)</span>
              </label>

              {verifyError && (
                <div
                  role="alert"
                  className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
                >
                  {verifyError}
                </div>
              )}

              <button
                type="submit"
                disabled={verifying}
                className="w-full min-h-[48px] px-4 py-3 text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-xl shadow-xs transition-colors cursor-pointer"
              >
                {verifying
                  ? 'جاري التحقق...'
                  : isUnified && !otpRequested
                    ? 'إرسال رمز التحقق عبر واتساب'
                    : 'دخول إلى حسابي'}
              </button>
            </form>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-slate-500">ثبّت الرابط كتطبيق على جوالك للوصول السريع</span>
              <PWAInstallButton compact label="تثبيت التطبيق" />
            </div>
          </div>
        </div>
        <OfflineIndicator />
      </div>
    );
  }

  const currency = account.currencyCode || 'USD';
  const tierInfo = account.loyalty.tier;
  const cardTheme = TIER_CARD_STYLES[tierInfo.tier] || TIER_CARD_STYLES.BRONZE;
  const netBalance = account.financials.currentBalanceMinor;
  const balanceStatusText =
    netBalance > 0
      ? 'مبلغ مستحق للسداد'
      : netBalance < 0
        ? 'رصيد دائن متوفر لك'
        : 'الحساب مسدد بالكامل';

  const navItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'loyalty', label: 'الولاء', icon: Award },
    { id: 'bookings', label: 'الحجوزات', icon: Plane },
    { id: 'financials', label: 'الذمم', icon: Wallet },
    { id: 'invoices', label: 'الفواتير', icon: Receipt },
  ];

  const tierMultiplierPercent = getTierMultiplierPercent(tierInfo.tier, account.loyaltySettings);
  const pendingRequestedPoints = account.loyalty.redemptionRequests
    .filter((r) => r.status === 'PENDING')
    .reduce((sum, r) => sum + r.pointsRequested, 0);
  const availablePointsToRequest = Math.max(0, account.loyalty.pointsBalance - pendingRequestedPoints);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24 md:pb-10">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 h-14 px-3.5 sm:px-6 flex items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2.5 min-w-0">
          {account.logoDataUrl ? (
            <img
              src={account.logoDataUrl}
              alt={account.companyName}
              className="w-9 h-9 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Plane className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 truncate">{account.customer.name}</div>
            <div className="text-[11px] text-slate-500 truncate">
              {account.brandTitle || account.companyName} ·{' '}
              <span className="font-mono" dir="ltr">
                {account.customer.phoneMasked}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:block">
            <PWAInstallButton compact label="تثبيت التطبيق" />
          </div>
          <button
            type="button"
            onClick={handleRefreshAccount}
            disabled={refreshingAccount}
            aria-label="تحديث البيانات"
            className="min-h-[40px] min-w-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshingAccount ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">تحديث</span>
          </button>
          <button
            type="button"
            onClick={handleLockSession}
            aria-label="قفل الجلسة"
            className="min-h-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">خروج</span>
          </button>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-3.5 sm:px-6 pt-4 sm:pt-6 space-y-5 no-print">
        {/* Desktop Segmented Navigation */}
        <nav
          aria-label="أقسام تطبيق العميل"
          className="hidden md:flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-1.5"
        >
          <div className="flex items-center gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <div className="px-3 text-xs text-slate-500">
            العملة: <strong className="font-mono text-slate-800">{currency}</strong>
          </div>
        </nav>

        {(accountError || downloadError) && (
          <div
            role="alert"
            className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-xs font-medium"
          >
            {accountError || downloadError}
          </div>
        )}

        {/* TAB 1: LOYALTY & SUMMARY */}
        {activeTab === 'loyalty' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Digital Loyalty Membership Card */}
              <div className={`lg:col-span-2 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5 ${cardTheme.bg}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-white/75 font-medium">
                      {account.loyaltySettings.programName}
                    </div>
                    <h2 className="text-xl sm:text-2xl font-extrabold mt-0.5">{account.customer.name}</h2>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 ${cardTheme.badge}`}
                  >
                    الفئة {tierInfo.labelAr}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-1">
                  <div>
                    <div className="text-xs text-white/75">رصيد النقاط المتاح</div>
                    <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums mt-0.5" dir="ltr">
                      {account.loyalty.pointsBalance.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-white/75">القيمة التقديرية</div>
                    <div className="text-lg sm:text-xl font-bold font-mono tabular-nums mt-1" dir="ltr">
                      {formatMoney(account.loyalty.estimatedRedeemValueMinor, currency)}
                    </div>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <div className="text-xs text-white/75">إجمالي المكتسب تاريخياً</div>
                    <div className="text-lg sm:text-xl font-bold font-mono tabular-nums mt-1" dir="ltr">
                      {account.loyalty.lifetimeEarnedPoints.toLocaleString('en-US')} نقطة
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-white/15">
                  <div className="flex items-center justify-between text-xs text-white/85">
                    {tierInfo.nextTierLabelAr ? (
                      <span>
                        متبقي{' '}
                        <strong className="font-mono tabular-nums" dir="ltr">
                          {tierInfo.pointsToNextTier.toLocaleString('en-US')}
                        </strong>{' '}
                        نقطة للوصول إلى الفئة {tierInfo.nextTierLabelAr}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>أنت في أعلى فئة ولاء متاحة في البرنامج</span>
                      </span>
                    )}
                    <span className="font-mono font-bold tabular-nums" dir="ltr">
                      {tierInfo.progressPercent}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${cardTheme.bar}`}
                      style={{ width: `${tierInfo.progressPercent}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Financial & Bookings Quick Summary */}
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('financials')}
                  className="w-full text-right bg-white border border-slate-200 hover:border-teal-300 rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer space-y-2"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>صافي الذمة المالية</span>
                    <Wallet className="w-4 h-4 text-teal-700" />
                  </div>
                  <div
                    className={`text-2xl font-extrabold font-mono tabular-nums ${
                      netBalance > 0
                        ? 'text-amber-700'
                        : netBalance < 0
                          ? 'text-emerald-700'
                          : 'text-slate-900'
                    }`}
                    dir="ltr"
                  >
                    {formatMoney(Math.abs(netBalance), currency)}
                  </div>
                  <div className="text-xs font-medium text-slate-600">{balanceStatusText} · اضغط للتفاصيل</div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('bookings')}
                  className="w-full text-right bg-white border border-slate-200 hover:border-teal-300 rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>حجوزاتك ورحلاتك</span>
                    <Plane className="w-4 h-4 text-teal-700" />
                  </div>
                  <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900" dir="ltr">
                    {account.bookings.length}
                  </div>
                  <div className="text-xs text-slate-600">اضغط لاستعراض التفاصيل والتذاكر والمرفقات</div>
                </button>

                <div className="sm:hidden bg-white border border-slate-200 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-slate-700">تثبيت التطبيق على الشاشة الرئيسية</span>
                  <PWAInstallButton compact label="تثبيت" />
                </div>
              </div>
            </div>

            {/* Loyalty Rules Notice */}
            {account.loyaltySettings.enabled ? (
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span>
                  معدل الاكتساب:{' '}
                  <strong className="text-slate-900 font-mono tabular-nums" dir="ltr">
                    {account.loyaltySettings.pointsPer100Currency}
                  </strong>{' '}
                  نقطة لكل 100 {currency}
                </span>
                {tierMultiplierPercent > 100 && (
                  <span>
                    · مضاعف فئتك الحالية:{' '}
                    <strong className="text-teal-700 font-mono tabular-nums" dir="ltr">
                      {(tierMultiplierPercent / 100).toFixed(2).replace(/\.00$/, '')}x
                    </strong>
                  </span>
                )}
                {account.loyaltySettings.bonusPointsPerBooking > 0 && (
                  <span>
                    · مكافأة تأكيد الحجز:{' '}
                    <strong className="text-slate-900 font-mono tabular-nums" dir="ltr">
                      +{account.loyaltySettings.bonusPointsPerBooking}
                    </strong>{' '}
                    نقطة
                  </span>
                )}
                <span>
                  · الحد الأدنى للاستبدال:{' '}
                  <strong className="text-slate-900 font-mono tabular-nums" dir="ltr">
                    {account.loyaltySettings.minRedeemPoints}
                  </strong>{' '}
                  نقطة
                </span>
                {account.loyaltySettings.pointsExpiryMonths > 0 && (
                  <span>
                    · صلاحية النقاط:{' '}
                    <strong className="text-slate-900">{account.loyaltySettings.pointsExpiryMonths} شهراً</strong>
                  </span>
                )}
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-800">
                برنامج اكتساب النقاط متوقف مؤقتاً، ويظل رصيدك الحالي محفوظاً.
              </div>
            )}

            {/* Self-Service Points Redemption Request */}
            {account.loyaltySettings.enabled && (
              <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Gift className="w-4 h-4 text-teal-700" />
                    <h3 className="text-sm font-bold text-slate-900">طلب استبدال النقاط بخصم مالي</h3>
                  </div>
                  <div className="text-xs text-slate-500">
                    المتاح للطلب:{' '}
                    <strong className="font-mono text-slate-900 tabular-nums" dir="ltr">
                      {availablePointsToRequest.toLocaleString('en-US')}
                    </strong>{' '}
                    نقطة
                  </div>
                </div>

                <form onSubmit={handleSubmitRedemptionRequest} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label htmlFor="cust-redeem-pts" className="block text-xs font-semibold text-slate-700 mb-1">
                      عدد النقاط (الحد الأدنى {account.loyaltySettings.minRedeemPoints})
                    </label>
                    <input
                      id="cust-redeem-pts"
                      type="number"
                      min={account.loyaltySettings.minRedeemPoints}
                      max={Math.max(account.loyaltySettings.minRedeemPoints, availablePointsToRequest)}
                      value={redeemPointsInput}
                      onChange={(e) => setRedeemPointsInput(e.target.value)}
                      placeholder={String(account.loyaltySettings.minRedeemPoints)}
                      disabled={availablePointsToRequest < account.loyaltySettings.minRedeemPoints}
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl bg-white disabled:bg-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <label htmlFor="cust-redeem-note" className="block text-xs font-semibold text-slate-700 mb-1">
                      ملاحظة (مثال: خصم على حجز قادم)
                    </label>
                    <input
                      id="cust-redeem-note"
                      type="text"
                      value={redeemNotesInput}
                      onChange={(e) => setRedeemNotesInput(e.target.value)}
                      placeholder="اختياري..."
                      disabled={availablePointsToRequest < account.loyaltySettings.minRedeemPoints}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white disabled:bg-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={
                        redeemBusy || availablePointsToRequest < account.loyaltySettings.minRedeemPoints
                      }
                      className="w-full min-h-[44px] px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl cursor-pointer whitespace-nowrap"
                    >
                      {redeemBusy ? 'جاري الإرسال...' : 'إرسال طلب الاستبدال'}
                    </button>
                  </div>
                </form>

                {Number(redeemPointsInput) > 0 && (
                  <div className="text-xs text-teal-800 font-medium">
                    قيمة الخصم المتوقعة عند الاعتماد:{' '}
                    <strong className="font-mono tabular-nums" dir="ltr">
                      {formatMoney(
                        Math.round(Number(redeemPointsInput)) * account.loyaltySettings.redeemValuePerPointMinor,
                        currency
                      )}
                    </strong>
                  </div>
                )}

                {redeemError && (
                  <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                    {redeemError}
                  </div>
                )}
                {redeemSuccess && (
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                    {redeemSuccess}
                  </div>
                )}

                {account.loyalty.redemptionRequests.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="text-xs font-bold text-slate-700">طلبات الاستبدال السابقة</div>
                    <div className="divide-y divide-slate-100">
                      {account.loyalty.redemptionRequests.map((req) => {
                        const st = REQUEST_STATUS_LABELS[req.status] || REQUEST_STATUS_LABELS.PENDING;
                        return (
                          <div key={req.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-semibold text-slate-900 flex items-center gap-2">
                                <span className="font-mono text-teal-700" dir="ltr">
                                  {req.requestNumber}
                                </span>
                                <span>·</span>
                                <span className="font-mono tabular-nums" dir="ltr">
                                  {req.pointsRequested} نقطة ({formatMoney(req.discountAmountMinor, currency)})
                                </span>
                              </div>
                              {(req.notes || req.reviewNotes) && (
                                <div className="text-slate-500 truncate">
                                  {req.reviewNotes ? `رد الإدارة: ${req.reviewNotes}` : req.notes}
                                </div>
                              )}
                            </div>
                            <span className={`px-2 py-0.5 rounded-md border font-semibold shrink-0 ${st.style}`}>
                              {st.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Loyalty Points Transactions */}
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  سجل حركات النقاط ({account.loyalty.transactions.length})
                </h3>
                <span className="text-xs text-slate-500">
                  المستبدل:{' '}
                  <strong className="font-mono text-slate-800 tabular-nums" dir="ltr">
                    {account.loyalty.redeemedPoints.toLocaleString('en-US')}
                  </strong>
                </span>
              </div>

              {account.loyalty.transactions.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  لا توجد حركات نقاط مسجلة حتى الآن. تكتسب النقاط تلقائياً عند تأكيد الحجوزات وسداد الدفعات.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {account.loyalty.transactions.map((tx) => {
                    const positive = tx.pointsDelta >= 0;
                    return (
                      <div key={tx.id} className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-sm font-semibold text-slate-900 truncate">{tx.description}</div>
                          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                            <span>{TX_TYPE_LABELS[tx.txType] || tx.txType}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums" dir="ltr">
                              {formatUiDate(tx.createdAt.slice(0, 10))}
                            </span>
                            {tx.amountMinor > 0 && tx.txType === 'REDEEM' && (
                              <>
                                <span>·</span>
                                <span className="text-emerald-700 font-semibold font-mono" dir="ltr">
                                  خصم {formatMoney(tx.amountMinor, currency)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div
                          className={`text-sm font-extrabold font-mono tabular-nums shrink-0 ${
                            positive ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                          dir="ltr"
                        >
                          {positive ? '+' : ''}
                          {tx.pointsDelta.toLocaleString('en-US')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 2: BOOKINGS & DETAILS */}
        {activeTab === 'bookings' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                الحجوزات وتفاصيل الرحلات ({account.bookings.length})
              </h2>
              <button
                type="button"
                onClick={() => {
                  setQuoteError(null);
                  setShowQuoteForm((prev) => !prev);
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{showQuoteForm ? 'إخفاء نموذج الطلب' : 'طلب عرض سعر / رحلة جديدة'}</span>
              </button>
            </div>

            {quoteSuccess && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 text-xs text-emerald-900 font-medium">
                {quoteSuccess}
              </div>
            )}

            {showQuoteForm && (
              <section className="bg-white border border-teal-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">طلب عرض سعر أو حجز مخصص</h3>
                    <p className="text-xs text-slate-500 mt-0.5">أرسل تفاصيل رحلتك القادمة ليقوم المستشار السياحي بتسعيرها لك</p>
                  </div>
                </div>
                <form onSubmit={handleSubmitQuoteRequest} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label htmlFor="quote-req-service" className="block text-xs font-semibold text-slate-700 mb-1">
                        نوع الخدمة المطلوبة
                      </label>
                      <select
                        id="quote-req-service"
                        value={quoteServiceType}
                        onChange={(e) => setQuoteServiceType(e.target.value as BookingServiceType)}
                        className="w-full min-h-[42px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                      >
                        <option value="PACKAGE">باقة سياحية متكاملة</option>
                        <option value="FLIGHT">تذكرة طيران</option>
                        <option value="HOTEL">إقامة فندقية</option>
                        <option value="VISA">تأشيرة سفر</option>
                        <option value="TRANSFER">نقل ومواصلات</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="quote-req-dest" className="block text-xs font-semibold text-slate-700 mb-1">
                        الوجهة / المدينة
                      </label>
                      <input
                        id="quote-req-dest"
                        type="text"
                        value={quoteDestination}
                        onChange={(e) => setQuoteDestination(e.target.value)}
                        placeholder="مثال: إسطنبول / دبي"
                        className="w-full min-h-[42px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="quote-req-date" className="block text-xs font-semibold text-slate-700 mb-1">
                        تاريخ السفر المتوقع
                      </label>
                      <input
                        id="quote-req-date"
                        type="date"
                        value={quoteTravelDate}
                        onChange={(e) => setQuoteTravelDate(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="quote-req-return" className="block text-xs font-semibold text-slate-700 mb-1">
                        تاريخ العودة (اختياري)
                      </label>
                      <input
                        id="quote-req-return"
                        type="date"
                        value={quoteReturnDate}
                        onChange={(e) => setQuoteReturnDate(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-3">
                      <label htmlFor="quote-req-pax" className="block text-xs font-semibold text-slate-700 mb-1">
                        عدد المسافرين
                      </label>
                      <input
                        id="quote-req-pax"
                        type="number"
                        min="1"
                        max="50"
                        value={quoteTravelersCount}
                        onChange={(e) => setQuoteTravelersCount(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label htmlFor="quote-req-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                        ملاحظات إضافية (فئة الفندق، درجة الطيران، طلبات خاصة)
                      </label>
                      <input
                        id="quote-req-notes"
                        type="text"
                        value={quoteNotes}
                        onChange={(e) => setQuoteNotes(e.target.value)}
                        placeholder="مثال: فندق 5 نجوم قريب من المركز مع إفطار..."
                        className="w-full min-h-[42px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="submit"
                        disabled={quoteBusy}
                        className="w-full min-h-[42px] px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl cursor-pointer"
                      >
                        {quoteBusy ? 'جاري الإرسال...' : 'إرسال طلب العرض'}
                      </button>
                    </div>
                  </div>
                  {quoteError && (
                    <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                      {quoteError}
                    </div>
                  )}
                </form>
              </section>
            )}

            {account.bookings.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                لا توجد حجوزات مسجلة تحت حسابك حتى الآن.
              </div>
            ) : (
              <div className="space-y-3.5">
                {account.bookings.map((booking: CustomerPortalBookingItem) => {
                  const isExpanded = expandedBookingId === booking.id;
                  const paidPercent =
                    booking.totalSellingDisplayMinor > 0
                      ? Math.min(
                          100,
                          Math.round((booking.paidDisplayMinor / booking.totalSellingDisplayMinor) * 100)
                        )
                      : 100;
                  const visaStepIndex = booking.visaStage ? VISA_STAGE_ORDER.indexOf(booking.visaStage) : -1;

                  return (
                    <article
                      key={booking.id}
                      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedBookingId(isExpanded ? null : booking.id)}
                        className="w-full text-right p-4 sm:p-5 flex items-start justify-between gap-3 hover:bg-slate-50/70 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-teal-700" dir="ltr">
                              {booking.bookingNumber}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span
                              className={`font-semibold ${
                                booking.status === 'CANCELLED'
                                  ? 'text-red-700'
                                  : booking.status === 'CONFIRMED'
                                    ? 'text-emerald-700'
                                    : 'text-slate-700'
                              }`}
                            >
                              {STATUS_LABELS[booking.status]}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600">{SERVICE_LABELS[booking.serviceType]}</span>
                          </div>

                          <h3 className="text-base font-bold text-slate-900">{booking.title}</h3>

                          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-slate-400" />
                              <span>{booking.destination}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums" dir="ltr">
                              <Calendar className="w-3.5 h-3.5 text-slate-400" />
                              <span>{booking.travelDate}</span>
                              {booking.returnDate && <span>→ {booking.returnDate}</span>}
                            </span>
                            {booking.pnrReference && (
                              <span className="font-mono text-slate-800" dir="ltr">
                                PNR: {booking.pnrReference}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="text-left">
                            <div
                              className="text-sm font-extrabold font-mono tabular-nums text-slate-900"
                              dir="ltr"
                            >
                              {formatMoney(booking.totalSellingDisplayMinor, booking.sellingCurrency)}
                            </div>
                            <div
                              className={`text-[11px] font-mono tabular-nums ${
                                booking.remainingDisplayMinor > 0 ? 'text-amber-700 font-semibold' : 'text-emerald-700'
                              }`}
                              dir="ltr"
                            >
                              {booking.remainingDisplayMinor > 0
                                ? `متبقي ${formatMoney(booking.remainingDisplayMinor, booking.sellingCurrency)}`
                                : 'مسدد بالكامل'}
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
                          {/* Payment progress */}
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-700">حالة سداد الحجز</span>
                              <span className="font-mono font-bold text-teal-700 tabular-nums" dir="ltr">
                                {paidPercent}%
                              </span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                              <div className="h-full bg-teal-700 rounded-full" style={{ width: `${paidPercent}%` }} />
                            </div>
                            <div className="grid grid-cols-3 gap-2 text-xs">
                              <div>
                                <div className="text-slate-500">الإجمالي</div>
                                <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5" dir="ltr">
                                  {formatMoney(booking.totalSellingDisplayMinor, booking.sellingCurrency)}
                                </div>
                              </div>
                              <div>
                                <div className="text-slate-500">المدفوع</div>
                                <div className="font-mono font-bold text-emerald-700 tabular-nums mt-0.5" dir="ltr">
                                  {formatMoney(booking.paidDisplayMinor, booking.sellingCurrency)}
                                </div>
                              </div>
                              <div>
                                <div className="text-slate-500">المتبقي</div>
                                <div className="font-mono font-bold text-amber-700 tabular-nums mt-0.5" dir="ltr">
                                  {formatMoney(booking.remainingDisplayMinor, booking.sellingCurrency)}
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Visa stage tracker */}
                          {booking.visaStage && (
                            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-slate-700">تتبع حالة التأشيرة</span>
                                <span
                                  className={`font-bold ${
                                    booking.visaStage === 'REJECTED' ? 'text-red-700' : 'text-teal-700'
                                  }`}
                                >
                                  {VISA_STAGE_LABELS[booking.visaStage]}
                                </span>
                              </div>
                              {booking.visaStage !== 'REJECTED' && (
                                <div className="grid grid-cols-5 gap-1.5 pt-1">
                                  {VISA_STAGE_ORDER.map((stage, sIdx) => {
                                    const completed = visaStepIndex >= sIdx;
                                    return (
                                      <div key={stage} className="space-y-1">
                                        <div
                                          className={`h-1.5 rounded-full ${
                                            completed ? 'bg-teal-700' : 'bg-slate-200'
                                          }`}
                                        />
                                        <div
                                          className={`text-[10px] leading-tight truncate ${
                                            completed ? 'text-slate-900 font-semibold' : 'text-slate-400'
                                          }`}
                                        >
                                          {VISA_STAGE_LABELS[stage]}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Itinerary / Service Items */}
                          {booking.serviceItems.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-xs font-bold text-slate-700">
                                تفاصيل البرنامج والخدمات ({booking.serviceItems.length})
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                {booking.serviceItems.map((item) => {
                                  const badges = formatServiceDetailsBadges(item.serviceType, item.details);
                                  return (
                                    <div
                                      key={item.id}
                                      className="border border-slate-200 rounded-xl p-3 space-y-1.5 bg-white"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-bold text-slate-900">
                                          {SERVICE_LABELS[item.serviceType]} · {item.title}
                                        </span>
                                        {item.referenceCode && (
                                          <span className="font-mono text-[11px] text-slate-600" dir="ltr">
                                            {item.referenceCode}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                                        <span>الوجهة: {item.destination}</span>
                                        <span className="font-mono" dir="ltr">
                                          {item.startDate}
                                          {item.endDate ? ` ← ${item.endDate}` : ''}
                                        </span>
                                        {item.providerName && <span>المزود: {item.providerName}</span>}
                                      </div>
                                      {badges.length > 0 && (
                                        <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-100 flex flex-wrap gap-x-3 gap-y-1">
                                          {badges.map((b, bIdx) => (
                                            <span key={bIdx}>
                                              {b.label}: <strong className="text-slate-900">{b.value}</strong>
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                      {item.serviceType === 'FLIGHT' &&
                                        item.details &&
                                        'legs' in item.details &&
                                        Array.isArray(item.details.legs) &&
                                        item.details.legs.length > 0 && (
                                          <div className="pt-1.5 border-t border-slate-100 flex flex-wrap gap-1.5">
                                            {item.details.legs.map((leg, lIdx) => (
                                              <span
                                                key={lIdx}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] bg-teal-50 border border-teal-200 rounded text-slate-800 font-mono"
                                                dir="ltr"
                                              >
                                                <strong className="text-teal-900">
                                                  {leg.airlineCode ? `${leg.airlineCode} ` : ''}
                                                  {leg.flightNumber}
                                                </strong>
                                                <span>{leg.origin}→{leg.destination}</span>
                                                <span className="text-slate-500">{leg.departureDate}</span>
                                                {(leg.departureTime || leg.arrivalTime) && (
                                                  <span className="text-slate-600">
                                                    ({leg.departureTime || '--:--'}-{leg.arrivalTime || '--:--'})
                                                  </span>
                                                )}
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
                          {booking.passengers.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-slate-500" />
                                <span>المسافرون ({booking.passengers.length})</span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {booking.passengers.map((pax, idx) => (
                                  <div
                                    key={idx}
                                    className="border border-slate-200 rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2"
                                  >
                                    <span className="font-semibold text-slate-900 truncate">{pax.fullName}</span>
                                    <span className="text-slate-500 font-mono shrink-0" dir="ltr">
                                      {pax.passportNumberMasked || pax.nationality || '—'}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Attachments (Authenticated Download via Blob) */}
                          {booking.attachments.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                                <Briefcase className="w-3.5 h-3.5 text-slate-500" />
                                <span>التذاكر والمستندات المرفقة ({booking.attachments.length})</span>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {booking.attachments.map((att) => (
                                  <button
                                    key={att.id}
                                    type="button"
                                    disabled={downloadingAttId === att.id}
                                    onClick={() => handleDownloadAttachment(att.id, att.fileName)}
                                    className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer disabled:opacity-50"
                                  >
                                    <Download className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                                    <span className="truncate max-w-[200px]">{att.fileName}</span>
                                    <span className="text-[10px] text-slate-400 font-mono">
                                      {downloadingAttId === att.id
                                        ? '...'
                                        : `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB`}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {booking.notes && (
                            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
                              <strong className="text-slate-800">ملاحظات الحجز:</strong> {booking.notes}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: FINANCIAL RECEIVABLES & STATEMENT */}
        {activeTab === 'financials' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                <div className="text-xs text-slate-500">إجمالي المستحقات</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-slate-900" dir="ltr">
                  {formatMoney(account.financials.totalChargedMinor, currency)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                <div className="text-xs text-slate-500">إجمالي المدفوعات</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-emerald-700" dir="ltr">
                  {formatMoney(account.financials.totalPaidMinor, currency)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                <div className="text-xs text-slate-500">خصومات نقاط الولاء</div>
                <div className="text-lg font-extrabold font-mono tabular-nums text-teal-700" dir="ltr">
                  {formatMoney(account.financials.totalLoyaltyCreditMinor, currency)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                <div className="text-xs text-slate-500">صافي الذمة الحالية</div>
                <div
                  className={`text-lg font-extrabold font-mono tabular-nums ${
                    netBalance > 0
                      ? 'text-amber-700'
                      : netBalance < 0
                        ? 'text-emerald-700'
                        : 'text-slate-900'
                  }`}
                  dir="ltr"
                >
                  {formatMoney(Math.abs(netBalance), currency)}
                </div>
                <div className="text-[11px] text-slate-500">{balanceStatusText}</div>
              </div>
            </div>

            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    كشف الذمم المالية التفصيلي ({account.financials.statementRows.length})
                  </h2>
                  <span className="text-xs text-slate-500">مرتب زمنياً مع الرصيد التراكمي</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    triggerDocumentPrint({
                      title: `كشف حساب ${account.customer.name}`,
                      fileName: `statement-${account.customer.id}`,
                    })
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة / حفظ كشف الحساب PDF</span>
                </button>
              </div>

              {account.financials.statementRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  لا توجد حركات مالية مسجلة حتى الآن.
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <tr>
                          <th className="text-right font-semibold px-4 py-3">التاريخ</th>
                          <th className="text-right font-semibold px-4 py-3">المرجع</th>
                          <th className="text-right font-semibold px-4 py-3">البيان</th>
                          <th className="text-left font-semibold px-4 py-3">مدين (عليك)</th>
                          <th className="text-left font-semibold px-4 py-3">دائن (مسدد)</th>
                          <th className="text-left font-semibold px-4 py-3">الرصيد</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {account.financials.statementRows.map((row, idx) => (
                          <tr key={`${row.reference}-${idx}`} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3 text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap" dir="ltr">
                              {formatUiDate(row.date)}
                            </td>
                            <td className="px-4 py-3 text-xs whitespace-nowrap">
                              <span className="font-mono font-semibold text-teal-700" dir="ltr">
                                {row.reference}
                              </span>
                              <div className="text-[11px] text-slate-500">
                                {STATEMENT_KIND_LABELS[row.kind] || row.kind}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-800">{row.description}</td>
                            <td className="px-4 py-3 text-left text-xs font-mono tabular-nums text-slate-900" dir="ltr">
                              {row.debitMinor > 0 ? formatMoney(row.debitMinor, currency) : '—'}
                            </td>
                            <td className="px-4 py-3 text-left text-xs font-mono tabular-nums text-emerald-700" dir="ltr">
                              {row.creditMinor > 0 ? formatMoney(row.creditMinor, currency) : '—'}
                            </td>
                            <td
                              className={`px-4 py-3 text-left text-xs font-mono font-bold tabular-nums ${
                                row.runningBalanceMinor > 0
                                  ? 'text-amber-700'
                                  : row.runningBalanceMinor < 0
                                    ? 'text-emerald-700'
                                    : 'text-slate-900'
                              }`}
                              dir="ltr"
                            >
                              {formatMoney(row.runningBalanceMinor, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card Rows */}
                  <div className="md:hidden divide-y divide-slate-100">
                    {account.financials.statementRows.map((row, idx) => (
                      <div key={`${row.reference}-${idx}`} className="p-4 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-bold text-teal-700" dir="ltr">
                            {row.reference} · {STATEMENT_KIND_LABELS[row.kind] || row.kind}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums" dir="ltr">
                            {formatUiDate(row.date)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-800 font-medium">{row.description}</div>
                        <div className="flex items-center justify-between text-xs pt-1">
                          <div>
                            {row.debitMinor > 0 ? (
                              <span className="font-mono font-semibold text-slate-900 tabular-nums" dir="ltr">
                                مدين: {formatMoney(row.debitMinor, currency)}
                              </span>
                            ) : (
                              <span className="font-mono font-semibold text-emerald-700 tabular-nums" dir="ltr">
                                سداد: {formatMoney(row.creditMinor, currency)}
                              </span>
                            )}
                          </div>
                          <div className="font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                            الرصيد: {formatMoney(row.runningBalanceMinor, currency)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: INVOICES, VOUCHERS & COMPANY INFO */}
        {activeTab === 'invoices' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Invoices */}
              <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-teal-700" />
                  <h2 className="text-sm font-bold text-slate-900">
                    الفواتير الصادرة ({account.financials.invoices.length})
                  </h2>
                </div>
                {account.financials.invoices.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">لا توجد فواتير مسجلة.</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {account.financials.invoices.map((inv) => (
                      <div key={inv.id} className="p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                            <span className="font-mono text-teal-700" dir="ltr">
                              {inv.invoiceNumber}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span>{inv.paymentMethod === 'CREDIT' ? 'آجل' : 'نقدي / فوري'}</span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums" dir="ltr">
                            {formatUiDate(inv.invoiceDate)}
                            {inv.dueDate ? ` · استحقاق ${formatUiDate(inv.dueDate)}` : ''}
                          </div>
                          {inv.notes && <div className="text-xs text-slate-600 truncate">{inv.notes}</div>}
                        </div>
                        <div className="text-left shrink-0">
                          <div className="text-sm font-extrabold font-mono tabular-nums text-slate-900" dir="ltr">
                            {formatMoney(inv.totalMinor, currency)}
                          </div>
                          {inv.currencyCode !== currency && inv.foreignTotalMinor > 0 && (
                            <div className="text-[11px] font-mono text-slate-500 tabular-nums" dir="ltr">
                              {formatMoney(inv.foreignTotalMinor, inv.currencyCode)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Vouchers */}
              <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-teal-700" />
                  <h2 className="text-sm font-bold text-slate-900">
                    السندات المالية ({account.financials.vouchers.length})
                  </h2>
                </div>
                {account.financials.vouchers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">لا توجد سندات مسجلة.</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {account.financials.vouchers.map((v) => (
                      <div key={v.id} className="p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                            <span className="font-mono text-teal-700" dir="ltr">
                              {v.voucherNumber}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className={v.voucherType === 'RECEIPT' ? 'text-emerald-700' : 'text-amber-700'}>
                              {v.voucherType === 'RECEIPT' ? 'سند قبض' : 'سند صرف'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums" dir="ltr">
                            {formatUiDate(v.voucherDate)}
                            {v.bookingNumber ? ` · ${v.bookingNumber}` : ''}
                          </div>
                          {v.notes && <div className="text-xs text-slate-600 truncate">{v.notes}</div>}
                        </div>
                        <div className="text-left shrink-0">
                          <div
                            className={`text-sm font-extrabold font-mono tabular-nums ${
                              v.voucherType === 'RECEIPT' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(v.amountMinor, currency)}
                          </div>
                          {v.currencyCode !== currency && v.foreignAmountMinor > 0 && (
                            <div className="text-[11px] font-mono text-slate-500 tabular-nums" dir="ltr">
                              {formatMoney(v.foreignAmountMinor, v.currencyCode)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Company Contact Details */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Building2 className="w-4 h-4 text-teal-700" />
                  <span>{account.companyName}</span>
                </div>
                <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                  {account.companyPhone && (
                    <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {account.companyPhone}
                    </span>
                  )}
                  {account.companyEmail && (
                    <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                      <Mail className="w-3.5 h-3.5 text-slate-400" />
                      {account.companyEmail}
                    </span>
                  )}
                  {account.companyAddress && <span>{account.companyAddress}</span>}
                  {account.licenseNumber && (
                    <span className="font-mono" dir="ltr">
                      ترخيص: {account.licenseNumber}
                    </span>
                  )}
                </div>
              </div>
              <PWAInstallButton label="تثبيت تطبيق الولاء على الجوال" />
            </section>
          </div>
        )}
      </div>

      {/* Mobile Bottom Thumb-Zone Navigation */}
      <nav
        aria-label="التنقل السريع للجوال"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 py-1.5 grid grid-cols-4 gap-1 no-print"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors cursor-pointer ${
                active ? 'text-teal-700 bg-teal-50/80' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Clean Printable Financial Statement (PDF Export via Print) */}
      <div className="hidden print:block print-only-area bg-white text-slate-900 p-6 space-y-5" dir="rtl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-4">
          <div className="flex items-center gap-3">
            {account.logoDataUrl && (
              <img src={account.logoDataUrl} alt={account.companyName} className="w-12 h-12 object-contain" />
            )}
            <div>
              <h1 className="text-lg font-extrabold">{account.companyName}</h1>
              <div className="text-xs text-slate-600">كشف حساب العميل والذمم المالية</div>
            </div>
          </div>
          <div className="text-left text-xs text-slate-600 space-y-0.5">
            <div>العميل: <strong className="text-slate-900">{account.customer.name}</strong></div>
            <div className="font-mono" dir="ltr">تاريخ الكشف: {new Date().toISOString().slice(0, 10)}</div>
            <div className="font-mono" dir="ltr">العملة: {currency}</div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3 text-xs border border-slate-300 rounded-lg p-3">
          <div>
            <div className="text-slate-500">إجمالي المستحقات</div>
            <div className="font-mono font-bold mt-0.5" dir="ltr">
              {formatMoney(account.financials.totalChargedMinor, currency)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">إجمالي المدفوعات</div>
            <div className="font-mono font-bold mt-0.5" dir="ltr">
              {formatMoney(account.financials.totalPaidMinor, currency)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">خصومات الولاء</div>
            <div className="font-mono font-bold mt-0.5" dir="ltr">
              {formatMoney(account.financials.totalLoyaltyCreditMinor, currency)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">صافي الرصيد الحالي</div>
            <div className="font-mono font-extrabold mt-0.5" dir="ltr">
              {formatMoney(netBalance, currency)}
            </div>
          </div>
        </div>

        <table className="w-full text-xs border-collapse border border-slate-300">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-300 px-2.5 py-2 text-right">التاريخ</th>
              <th className="border border-slate-300 px-2.5 py-2 text-right">المرجع</th>
              <th className="border border-slate-300 px-2.5 py-2 text-right">البيان</th>
              <th className="border border-slate-300 px-2.5 py-2 text-left">مدين</th>
              <th className="border border-slate-300 px-2.5 py-2 text-left">دائن</th>
              <th className="border border-slate-300 px-2.5 py-2 text-left">الرصيد</th>
            </tr>
          </thead>
          <tbody>
            {account.financials.statementRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="border border-slate-300 px-3 py-4 text-center text-slate-500">
                  لا توجد حركات مالية مسجلة حتى الآن.
                </td>
              </tr>
            ) : (
              account.financials.statementRows.map((row, idx) => (
                <tr key={`print-${row.reference}-${idx}`}>
                  <td className="border border-slate-300 px-2.5 py-1.5 font-mono" dir="ltr">{row.date}</td>
                  <td className="border border-slate-300 px-2.5 py-1.5 font-mono" dir="ltr">{row.reference}</td>
                  <td className="border border-slate-300 px-2.5 py-1.5">{row.description}</td>
                  <td className="border border-slate-300 px-2.5 py-1.5 font-mono text-left" dir="ltr">
                    {row.debitMinor > 0 ? formatMoney(row.debitMinor, currency) : '—'}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 font-mono text-left" dir="ltr">
                    {row.creditMinor > 0 ? formatMoney(row.creditMinor, currency) : '—'}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 font-mono font-bold text-left" dir="ltr">
                    {formatMoney(row.runningBalanceMinor, currency)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="text-[11px] text-slate-500 border-t border-slate-200 pt-2 flex justify-between">
          <span>{account.companyName} {account.companyPhone ? `· ${account.companyPhone}` : ''}</span>
          <span>رصيد نقاط الولاء المتاح: {account.loyalty.pointsBalance} نقطة ({tierInfo.labelAr})</span>
        </div>
      </div>

      <div className="no-print">
        <OfflineIndicator />
      </div>
    </div>
  );
}
