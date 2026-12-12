import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  Link2,
  MessageSquare,
  Phone,
  PlusCircle,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney } from '../core/accounting';
import {
  LOYALTY_TIER_LABELS_AR,
  PUBLIC_APP_ORIGIN_STORAGE_KEY,
  copyTextToClipboard,
  getDefaultPublicAppOrigin,
} from '../core/loyalty';
import type {
  AppSettings,
  CustomerLoyaltySummary,
  LoyaltyRedemptionRequest,
  LoyaltySettings,
  LoyaltyTier,
  LoyaltyTransaction,
} from '../core/types';

interface LoyaltyViewProps {
  settings: AppSettings;
  canManageSettings?: boolean;
  onRefreshDashboard?: () => Promise<void>;
}

const TIER_STYLES: Record<LoyaltyTier, string> = {
  BRONZE: 'text-amber-800 bg-amber-50 border-amber-200',
  SILVER: 'text-slate-700 bg-slate-100 border-slate-300',
  GOLD: 'text-yellow-800 bg-yellow-50 border-yellow-300',
  PLATINUM: 'text-teal-800 bg-teal-50 border-teal-200',
};

const TX_TYPE_LABELS: Record<string, string> = {
  EARN: 'اكتساب نقاط',
  REDEEM: 'استبدال نقاط',
  BONUS: 'مكافأة إضافية',
  ADJUST: 'تعديل إداري',
  EXPIRE: 'انتهاء صلاحية',
};

export function LoyaltyView({ settings, canManageSettings = true, onRefreshDashboard }: LoyaltyViewProps) {
  const [subTab, setSubTab] = useState<'customers' | 'requests' | 'transactions' | 'settings'>('customers');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [loyaltySettings, setLoyaltySettings] = useState<LoyaltySettings | null>(null);
  const [customers, setCustomers] = useState<CustomerLoyaltySummary[]>([]);
  const [transactions, setTransactions] = useState<LoyaltyTransaction[]>([]);
  const [redemptionRequests, setRedemptionRequests] = useState<LoyaltyRedemptionRequest[]>([]);

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | LoyaltyTier>('ALL');
  const [linkFilter, setLinkFilter] = useState<'ALL' | 'LINKED' | 'UNLINKED'>('ALL');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [copiedUnified, setCopiedUnified] = useState(false);
  const [busyCustomerId, setBusyCustomerId] = useState<number | null>(null);
  const [busyRequestId, setBusyRequestId] = useState<number | null>(null);
  const [reviewNoteByRequestId, setReviewNoteByRequestId] = useState<Record<number, string>>({});

  // Modals
  const [linkModalCustomer, setLinkModalCustomer] = useState<CustomerLoyaltySummary | null>(null);
  const [linkPhoneInput, setLinkPhoneInput] = useState('');
  const [linkQrDataUrl, setLinkQrDataUrl] = useState<string | null>(null);

  const [pointsModal, setPointsModal] = useState<{
    customer: CustomerLoyaltySummary;
    mode: 'ADJUST' | 'REDEEM';
  } | null>(null);
  const [pointsAmount, setPointsAmount] = useState('50');
  const [pointsDesc, setPointsDesc] = useState('');
  const [applyRedeemToBalance, setApplyRedeemToBalance] = useState(true);
  const [modalBusy, setModalBusy] = useState(false);

  // Settings draft
  const [draftSettings, setDraftSettings] = useState<LoyaltySettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [expiringStale, setExpiringStale] = useState(false);

  const isDevPreviewOrigin =
    typeof window !== 'undefined' && /^ais-dev-/i.test(window.location.hostname);
  const [publicOrigin, setPublicOrigin] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const saved = window.localStorage.getItem(PUBLIC_APP_ORIGIN_STORAGE_KEY)?.trim();
      if (saved) return saved.replace(/\/+$/, '');
    } catch {
      // ignore storage errors
    }
    return getDefaultPublicAppOrigin();
  });

  const currency = settings.currencyCode || 'USD';

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getLoyaltyOverview();
      setLoyaltySettings(res.settings);
      setDraftSettings(res.settings);
      setCustomers(res.customers);
      setTransactions(res.transactions);
      setRedemptionRequests(res.redemptionRequests || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات برنامج الولاء');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const resolvedOrigin = useMemo(
    () => (publicOrigin || getDefaultPublicAppOrigin()).trim().replace(/\/+$/, ''),
    [publicOrigin]
  );

  const unifiedPublicAppUrl = resolvedOrigin ? `${resolvedOrigin}/?app=1` : '/?app=1';
  const unifiedPreviewUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?app=1` : '/?app=1';

  const buildCustomerUrl = useCallback(
    (token: string | null) => {
      if (!token) return '';
      return `${resolvedOrigin}/?customer=${encodeURIComponent(token)}`;
    },
    [resolvedOrigin]
  );

  const buildCurrentBrowserPreviewUrl = (token: string | null) => {
    if (!token || typeof window === 'undefined') return '';
    return `${window.location.origin}/?customer=${encodeURIComponent(token)}`;
  };

  function handlePublicOriginChange(nextValue: string) {
    setPublicOrigin(nextValue);
    try {
      const clean = nextValue.trim().replace(/\/+$/, '');
      if (clean) {
        window.localStorage.setItem(PUBLIC_APP_ORIGIN_STORAGE_KEY, clean);
      } else {
        window.localStorage.removeItem(PUBLIC_APP_ORIGIN_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    let active = true;
    if (!linkModalCustomer?.portalToken) {
      setLinkQrDataUrl(null);
      return;
    }
    const url = buildCustomerUrl(linkModalCustomer.portalToken);
    QRCode.toDataURL(url, { width: 176, margin: 1 })
      .then((dataUrl) => {
        if (active) setLinkQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) setLinkQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [linkModalCustomer?.portalToken, buildCustomerUrl]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (tierFilter !== 'ALL' && c.tier.tier !== tierFilter) return false;
      if (linkFilter === 'LINKED' && !c.portalToken) return false;
      if (linkFilter === 'UNLINKED' && c.portalToken) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phoneE164 || '').toLowerCase().includes(q) ||
        c.tier.labelAr.toLowerCase().includes(q)
      );
    });
  }, [customers, search, tierFilter, linkFilter]);

  const pendingRequestsCount = useMemo(
    () => redemptionRequests.filter((r) => r.status === 'PENDING').length,
    [redemptionRequests]
  );

  const summaryStats = useMemo(() => {
    const totalPoints = customers.reduce((s, c) => s + c.pointsBalance, 0);
    const linkedCount = customers.filter((c) => c.portalToken && c.portalEnabled).length;
    const totalValueMinor = customers.reduce((s, c) => s + c.estimatedRedeemValueMinor, 0);
    return {
      customersCount: customers.length,
      linkedCount,
      totalPoints,
      totalValueMinor,
    };
  }, [customers]);

  async function handleCopyUnifiedLink() {
    const copied = await copyTextToClipboard(unifiedPublicAppUrl);
    if (copied) {
      setCopiedUnified(true);
      setNotice('تم نسخ رابط التطبيق العام الموحد للزبائن');
      setTimeout(() => setCopiedUnified(false), 2000);
    } else {
      setNotice(`انسخ الرابط يدوياً: ${unifiedPublicAppUrl}`);
    }
  }

  async function handleCopyLink(customer: CustomerLoyaltySummary) {
    if (!customer.portalToken) return;
    const url = buildCustomerUrl(customer.portalToken);
    const copied = await copyTextToClipboard(url);
    if (copied) {
      setCopiedId(customer.customerId);
      setNotice(`تم نسخ رابط الجوال للعميل ${customer.name}`);
      setTimeout(() => setCopiedId((prev) => (prev === customer.customerId ? null : prev)), 2000);
    } else {
      setNotice(`انسخ الرابط يدوياً: ${url}`);
    }
  }

  async function handleGenerateOrUpdateLink(
    customer: CustomerLoyaltySummary,
    options?: { phoneE164?: string; regenerate?: boolean }
  ) {
    setBusyCustomerId(customer.customerId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.generateCustomerPortalLink(customer.customerId, options);
      await loadOverview();
      if (linkModalCustomer && linkModalCustomer.customerId === customer.customerId) {
        setLinkModalCustomer((prev) =>
          prev
            ? {
                ...prev,
                phoneE164: res.phoneE164,
                portalToken: res.portalToken,
                portalEnabled: res.portalEnabled,
              }
            : null
        );
      }
      setNotice(
        options?.regenerate
          ? `تم توليد رابط دخول جديد للعميل ${customer.name} وإلغاء الرابط السابق`
          : `تم تفعيل رابط تطبيق الزبون المرتبط برقم ${res.phoneE164}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء رابط العميل');
    } finally {
      setBusyCustomerId(null);
    }
  }

  async function handleToggleLinkStatus(customer: CustomerLoyaltySummary) {
    setBusyCustomerId(customer.customerId);
    setError(null);
    try {
      await apiClient.toggleCustomerPortalLink(customer.customerId, !customer.portalEnabled);
      await loadOverview();
      if (linkModalCustomer?.customerId === customer.customerId) {
        setLinkModalCustomer((prev) => (prev ? { ...prev, portalEnabled: !customer.portalEnabled } : null));
      }
      setNotice(
        !customer.portalEnabled
          ? `تم تفعيل رابط تطبيق الزبون ${customer.name}`
          : `تم تعطيل رابط تطبيق الزبون ${customer.name}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الرابط');
    } finally {
      setBusyCustomerId(null);
    }
  }

  async function handleSendWhatsAppInvite(customer: CustomerLoyaltySummary) {
    if (!customer.portalToken) return;
    setBusyCustomerId(customer.customerId);
    setError(null);
    try {
      await apiClient.queueCustomerPortalWhatsAppInvite(
        customer.customerId,
        buildCustomerUrl(customer.portalToken)
      );
      setNotice(`تم تجهيز رسالة دعوة الواتساب برابط التطبيق للعميل ${customer.name} في صندوق الإرسال`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تجهيز رسالة الواتساب');
    } finally {
      setBusyCustomerId(null);
    }
  }

  async function handleReviewRequest(req: LoyaltyRedemptionRequest, decision: 'APPROVED' | 'REJECTED') {
    setBusyRequestId(req.id);
    setError(null);
    setNotice(null);
    try {
      const note = reviewNoteByRequestId[req.id]?.trim() || undefined;
      await apiClient.reviewLoyaltyRedemptionRequest(req.id, decision, note);
      await loadOverview();
      if (decision === 'APPROVED' && onRefreshDashboard) {
        await onRefreshDashboard();
      }
      setNotice(
        decision === 'APPROVED'
          ? `تمت الموافقة على استبدال ${req.pointsRequested} نقطة للزبون ${req.customerName} وخصمها من ذمته المالية`
          : `تم رفض طلب استبدال النقاط للزبون ${req.customerName}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر معالجة طلب الاستبدال');
    } finally {
      setBusyRequestId(null);
    }
  }

  async function handleSubmitPointsModal(e: React.FormEvent) {
    e.preventDefault();
    if (!pointsModal) return;
    const pts = Math.round(Number(pointsAmount));
    if (!Number.isInteger(pts) || pts === 0) {
      setError('يرجى إدخال عدد نقاط صحيح غير صفري');
      return;
    }

    setModalBusy(true);
    setError(null);
    try {
      if (pointsModal.mode === 'ADJUST') {
        await apiClient.adjustLoyaltyPoints({
          customerId: pointsModal.customer.customerId,
          pointsDelta: pts,
          txType: pts > 0 ? 'BONUS' : 'ADJUST',
          description: pointsDesc.trim() || (pts > 0 ? 'مكافأة ولاء يدوية' : 'تسوية نقاط ولاء'),
        });
        setNotice(`تم ${pts > 0 ? 'منح' : 'خصم'} ${Math.abs(pts)} نقطة للعميل ${pointsModal.customer.name}`);
      } else {
        await apiClient.redeemLoyaltyPoints({
          customerId: pointsModal.customer.customerId,
          pointsToRedeem: Math.abs(pts),
          applyToBalance: applyRedeemToBalance,
          description: pointsDesc.trim() || undefined,
        });
        setNotice(`تم استبدال ${Math.abs(pts)} نقطة للعميل ${pointsModal.customer.name} بنجاح`);
      }
      setPointsModal(null);
      setPointsDesc('');
      await loadOverview();
      if (onRefreshDashboard) await onRefreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ حركة النقاط');
    } finally {
      setModalBusy(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!draftSettings) return;
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateLoyaltySettings(draftSettings);
      setLoyaltySettings(res.settings);
      setDraftSettings(res.settings);
      await loadOverview();
      setNotice('تم حفظ إعدادات برنامج الولاء والمستويات بنجاح');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ إعدادات برنامج الولاء');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleExpireStalePoints() {
    setExpiringStale(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.expireStaleLoyaltyPoints();
      await loadOverview();
      setNotice(
        res.totalExpiredPoints > 0
          ? `تم إسقاط ${res.totalExpiredPoints} نقطة منتهية الصلاحية لعدد ${res.customersAffected} عملاء`
          : 'لا توجد نقاط قديمة منتهية الصلاحية تستحق الإسقاط حالياً'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ انتهاء النقاط المتقادمة');
    } finally {
      setExpiringStale(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Sub-tabs */}
      <div className="erp-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {loyaltySettings?.programName || 'برنامج ولاء الزبائن وبوابة الهاتف'}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            منح واستبدال نقاط الولاء آلياً مع بوابة تطبيق هاتف موحدة وروابط خاصة بكل زبون.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl">
          {(
            [
              ['customers', 'الزبائن وروابط الهاتف'],
              ['requests', pendingRequestsCount > 0 ? `طلبات الاستبدال (${pendingRequestsCount})` : 'طلبات الاستبدال'],
              ['transactions', 'سجل حركات النقاط'],
              ...(canManageSettings ? [['settings', 'إعدادات النقاط والمستويات']] : []),
            ] as Array<['customers' | 'requests' | 'transactions' | 'settings', string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : key === 'requests' && pendingRequestsCount > 0
                    ? 'text-amber-800 hover:text-amber-950'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="erp-card p-4">
          <div className="text-xs text-slate-500">إجمالي الزبائن المسجلين</div>
          <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {summaryStats.customersCount}
          </div>
        </div>
        <div className="erp-card p-4">
          <div className="text-xs text-slate-500">روابط تطبيق الهاتف المفعّلة</div>
          <div className="text-xl font-bold text-teal-700 font-mono tabular-nums mt-1">
            {summaryStats.linkedCount}
          </div>
        </div>
        <div className="erp-card p-4">
          <div className="text-xs text-slate-500">مجموع رصيد النقاط النشطة</div>
          <div className="text-xl font-bold text-amber-700 font-mono tabular-nums mt-1">
            {summaryStats.totalPoints.toLocaleString('en-US')}
          </div>
        </div>
        <div className="erp-card p-4">
          <div className="text-xs text-slate-500">القيمة التقديرية للاستبدال</div>
          <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1" dir="ltr">
            {formatMoney(summaryStats.totalValueMinor, currency)}
          </div>
        </div>
      </div>

      {/* Unified General Customer App Link Card */}
      <div className="erp-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-teal-200/80 bg-teal-50/40">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
            <span>رابط تطبيق الزبائن الموحد (الدخول برقم الجوال ورمز واتساب OTP)</span>
          </div>
          <p className="text-xs text-slate-600">
            رابط عام واحد يصلح لجميع الزبائن — يدخل الزبون رقم جواله المسجّل ويتلقى رمز تحقق من 6 أرقام لفتح حسابه وتثبيت التطبيق.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            readOnly
            dir="ltr"
            onClick={(e) => e.currentTarget.select()}
            value={unifiedPublicAppUrl}
            aria-label="الرابط العام الموحد لتطبيق الزبائن"
            className="px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-700 min-w-[230px]"
          />
          <button
            type="button"
            onClick={handleCopyUnifiedLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedUnified ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedUnified ? 'تم النسخ' : 'نسخ الرابط الموحد'}</span>
          </button>
          <a
            href={unifiedPreviewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>معاينة</span>
          </a>
        </div>
      </div>

      {isDevPreviewOrigin && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5 text-xs text-amber-950">
          <div className="font-bold">
            تنبيه تشغيل روابط الجوال: نطاق المعاينة الحالي (<span className="font-mono" dir="ltr">ais-dev-...</span>) مخصص لجلسة المطور ولا يفتح على هواتف الزبائن
          </div>
          <p className="text-amber-900 leading-relaxed">
            تم ضبط الروابط ورمز QR تلقائياً على نطاق المشاركة العام (<span className="font-mono" dir="ltr">ais-pre-...</span>)؛ ولكي يعمل الرابط على هواتف الزبائن من خارج حسابك، تأكد من <strong>نشر التطبيق (Publish)</strong> من أعلى المنصة أو إدخال نطاقك المنشور هنا:
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              dir="ltr"
              value={publicOrigin}
              onChange={(e) => handlePublicOriginChange(e.target.value)}
              placeholder="https://..."
              aria-label="النطاق العام لتطبيق الزبائن"
              className="flex-1 min-w-[240px] px-3 py-1.5 text-xs font-mono bg-white border border-amber-300 rounded-lg text-slate-900 text-left"
            />
            <button
              type="button"
              onClick={() => handlePublicOriginChange(getDefaultPublicAppOrigin())}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 whitespace-nowrap cursor-pointer"
            >
              استعادة الافتراضي
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          {error}
        </div>
      )}
      {notice && (
        <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <span className="break-all">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs text-emerald-700 hover:underline whitespace-nowrap cursor-pointer"
          >
            إخفاء
          </button>
        </div>
      )}

      {loading ? (
        <div className="erp-card p-8 text-center text-sm text-slate-500">جاري تحميل بيانات الولاء...</div>
      ) : subTab === 'customers' ? (
        <div className="erp-card overflow-hidden">
          {/* Toolbar */}
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث باسم الزبون أو رقم الجوال..."
                className="w-full pr-9 pl-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as 'ALL' | LoyaltyTier)}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">كل المستويات</option>
                <option value="BRONZE">برونزي</option>
                <option value="SILVER">فضي</option>
                <option value="GOLD">ذهبي</option>
                <option value="PLATINUM">بلاتيني</option>
              </select>

              <select
                value={linkFilter}
                onChange={(e) => setLinkFilter(e.target.value as 'ALL' | 'LINKED' | 'UNLINKED')}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">كل حالات الروابط</option>
                <option value="LINKED">بروابط مفعّلة</option>
                <option value="UNLINKED">بدون رابط</option>
              </select>
            </div>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Award className="w-9 h-9 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">لا يوجد زبائن مطابقون للبحث</div>
              <p className="text-xs text-slate-500">أضف زبوناً جديداً مع رقم جواله من قسم السندات والعملاء ليظهر هنا.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">الزبون ورقم الجوال</th>
                    <th className="py-3 px-4 font-semibold">المستوى</th>
                    <th className="py-3 px-4 font-semibold">رصيد النقاط</th>
                    <th className="py-3 px-4 font-semibold">الذمة المالية</th>
                    <th className="py-3 px-4 font-semibold">رابط تطبيق الهاتف</th>
                    <th className="py-3 px-4 font-semibold">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.map((c) => {
                    const isBusy = busyCustomerId === c.customerId;
                    const previewUrl = buildCurrentBrowserPreviewUrl(c.portalToken);
                    return (
                      <tr key={c.customerId} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{c.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                            <Phone className="w-3 h-3 text-slate-400" />
                            <span className="font-mono" dir="ltr">
                              {c.phoneE164 || 'لم يُسجّل رقم جوال'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{c.bookingsCount} حجز</span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-md border ${
                              TIER_STYLES[c.tier.tier]
                            }`}
                          >
                            {c.tier.labelAr}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 font-mono tabular-nums">
                            {c.pointsBalance.toLocaleString('en-US')} نقطة
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                            ≈ {formatMoney(c.estimatedRedeemValueMinor, currency)}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div
                            className={`font-semibold font-mono tabular-nums ${
                              c.balanceMinor > 0
                                ? 'text-amber-700'
                                : c.balanceMinor < 0
                                  ? 'text-emerald-700'
                                  : 'text-slate-700'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(Math.abs(c.balanceMinor), currency)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {c.balanceMinor > 0 ? 'مستحق على الزبون' : c.balanceMinor < 0 ? 'رصيد دائن للزبون' : 'مسدد بالكامل'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {c.portalToken ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopyLink(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-teal-50 text-teal-800 border border-teal-200 rounded-lg hover:bg-teal-100 whitespace-nowrap cursor-pointer"
                              >
                                {copiedId === c.customerId ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>{copiedId === c.customerId ? 'تم النسخ' : 'نسخ رابط الجوال'}</span>
                              </button>
                              <a
                                href={previewUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                                title="معاينة تطبيق العميل على هذا المتصفح"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>معاينة</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => {
                                  setLinkModalCustomer(c);
                                  setLinkPhoneInput(c.phoneE164 || '');
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                              >
                                <Smartphone className="w-3.5 h-3.5" />
                                <span>إدارة / QR</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                if (c.phoneE164) {
                                  handleGenerateOrUpdateLink(c);
                                } else {
                                  setLinkModalCustomer(c);
                                  setLinkPhoneInput('');
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>إنشاء رابط خاص برقم الجوال</span>
                            </button>
                          )}
                          {c.portalToken && !c.portalEnabled && (
                            <div className="text-[11px] text-red-600 mt-1">الرابط معطّل حالياً</div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPointsModal({ customer: c, mode: 'ADJUST' });
                                setPointsAmount('50');
                                setPointsDesc('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                            >
                              <PlusCircle className="w-3.5 h-3.5 text-teal-700" />
                              <span>منح / تعديل</span>
                            </button>
                            <button
                              type="button"
                              disabled={!loyaltySettings || c.pointsBalance < loyaltySettings.minRedeemPoints}
                              onClick={() => {
                                setPointsModal({ customer: c, mode: 'REDEEM' });
                                setPointsAmount(String(loyaltySettings?.minRedeemPoints || 50));
                                setPointsDesc('');
                                setApplyRedeemToBalance(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-amber-300 bg-amber-50 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                            >
                              <Gift className="w-3.5 h-3.5" />
                              <span>استبدال</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : subTab === 'requests' ? (
        <div className="erp-card overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">طلبات استبدال النقاط الواردة من تطبيق الزبائن</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                عند الموافقة تُخصم النقاط تلقائياً ويُرحّل قيد خصم ولاء على ذمة العميل المالية.
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-600 tabular-nums">
              المعلّق: {pendingRequestsCount} · الإجمالي: {redemptionRequests.length}
            </span>
          </div>

          {redemptionRequests.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Gift className="w-9 h-9 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">لا توجد طلبات استبدال حتى الآن</div>
              <p className="text-xs text-slate-500">عندما يرسل الزبون طلب استبدال نقاط من تطبيقه سيظهر هنا للمراجعة والاعتماد.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">التاريخ</th>
                    <th className="py-3 px-4 font-semibold">الزبون</th>
                    <th className="py-3 px-4 font-semibold">النقاط والقيمة</th>
                    <th className="py-3 px-4 font-semibold">ملاحظة الزبون</th>
                    <th className="py-3 px-4 font-semibold">الحالة</th>
                    <th className="py-3 px-4 font-semibold">المراجعة والإجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {redemptionRequests.map((req) => {
                    const isBusy = busyRequestId === req.id;
                    return (
                      <tr key={req.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 text-xs text-slate-500 font-mono" dir="ltr">
                          {req.createdAt.slice(0, 16)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{req.customerName || `#${req.customerId}`}</div>
                          {req.customerPhone && (
                            <div className="text-xs text-slate-500 font-mono" dir="ltr">
                              {req.customerPhone}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 font-mono tabular-nums">
                            {req.pointsRequested.toLocaleString('en-US')} نقطة
                          </div>
                          <div className="text-xs text-teal-800 font-mono tabular-nums" dir="ltr">
                            {formatMoney(req.discountAmountMinor, currency)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                          {req.notes || '—'}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {req.status === 'PENDING' ? (
                            <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                              <Clock className="w-3.5 h-3.5" />
                              <span>قيد المراجعة</span>
                            </span>
                          ) : req.status === 'APPROVED' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>تمت الموافقة</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                              <XCircle className="w-3.5 h-3.5" />
                              <span>مرفوض</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {req.status === 'PENDING' ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={reviewNoteByRequestId[req.id] || ''}
                                onChange={(e) =>
                                  setReviewNoteByRequestId((prev) => ({ ...prev, [req.id]: e.target.value }))
                                }
                                placeholder="ملاحظة مراجعة (اختياري)..."
                                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg w-40"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReviewRequest(req, 'APPROVED')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>اعتماد وخصم</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReviewRequest(req, 'REJECTED')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white border border-red-200 text-red-700 rounded-lg hover:bg-red-50 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>رفض</span>
                              </button>
                            </div>
                          ) : (
                            <div className="text-xs text-slate-500">
                              {req.reviewedBy ? `بواسطة ${req.reviewedBy}` : ''}
                              {req.reviewNotes ? ` — ${req.reviewNotes}` : ''}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : subTab === 'transactions' ? (
        <div className="erp-card overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">سجل حركات نقاط الولاء</h3>
            <span className="text-xs text-slate-500">أحدث {transactions.length} حركة</span>
          </div>
          {transactions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              لم تُسجّل حركات نقاط ولاء بعد — تُمنح النقاط تلقائياً عند تأكيد الحجوزات أو استلام دفعات العملاء.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">التاريخ</th>
                    <th className="py-3 px-4 font-semibold">الزبون</th>
                    <th className="py-3 px-4 font-semibold">النوع</th>
                    <th className="py-3 px-4 font-semibold">النقاط</th>
                    <th className="py-3 px-4 font-semibold">الأثر المالي</th>
                    <th className="py-3 px-4 font-semibold">الوصف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 text-xs text-slate-500 font-mono" dir="ltr">
                        {t.createdAt.slice(0, 16)}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{t.customerName || `#${t.customerId}`}</td>
                      <td className="py-2.5 px-4 text-xs text-slate-700">{TX_TYPE_LABELS[t.txType] || t.txType}</td>
                      <td
                        className={`py-2.5 px-4 font-bold font-mono tabular-nums ${
                          t.pointsDelta >= 0 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                        dir="ltr"
                      >
                        {t.pointsDelta >= 0 ? `+${t.pointsDelta}` : t.pointsDelta}
                      </td>
                      <td className="py-2.5 px-4 text-xs font-mono tabular-nums text-slate-700" dir="ltr">
                        {t.applyToBalance && t.amountMinor > 0
                          ? `خصم ذمة ${formatMoney(t.amountMinor, currency)}`
                          : t.amountMinor > 0
                            ? formatMoney(t.amountMinor, currency)
                            : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600">{t.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        draftSettings && (
          <div className="space-y-4">
            <form onSubmit={handleSaveSettings} className="erp-card p-6 space-y-6">
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <div className="flex items-center gap-2.5">
                  <Settings2 className="w-5 h-5 text-teal-700" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">إعدادات احتساب واستبدال النقاط</h3>
                    <p className="text-xs text-slate-500">تُطبّق هذه القواعد والمضاعفات على المدفوعات والحجوزات الجديدة وتنعكس في تطبيق الزبون.</p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftSettings.enabled}
                    onChange={(e) => setDraftSettings({ ...draftSettings, enabled: e.target.checked })}
                    className="w-4 h-4 accent-teal-700"
                  />
                  <span>تفعيل برنامج الولاء</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">اسم برنامج الولاء</label>
                  <input
                    type="text"
                    value={draftSettings.programName}
                    onChange={(e) => setDraftSettings({ ...draftSettings, programName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نقاط لكل 100 {currency} مدفوعة
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsPer100Currency}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, pointsPer100Currency: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">نقاط مكافأة تأكيد الحجز</label>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.bonusPointsPerBooking}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, bonusPointsPerBooking: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    قيمة النقطة الواحدة عند الاستبدال ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    value={(draftSettings.redeemValuePerPointMinor / 100).toFixed(2)}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        redeemValuePerPointMinor: Math.max(1, Math.round(Number(e.target.value) * 100)),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">الحد الأدنى للاستبدال (نقطة)</label>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.minRedeemPoints}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, minRedeemPoints: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    صلاحية النقاط بالأشهر (0 = لا تنتهي)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={draftSettings.pointsExpiryMonths}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        pointsExpiryMonths: Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0))),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">حد المستوى الفضي (نقطة)</label>
                  <input
                    type="number"
                    min={50}
                    value={draftSettings.silverThreshold}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, silverThreshold: Number(e.target.value) || 500 })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">حد المستوى الذهبي (نقطة)</label>
                  <input
                    type="number"
                    min={100}
                    value={draftSettings.goldThreshold}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, goldThreshold: Number(e.target.value) || 1500 })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">حد المستوى البلاتيني (نقطة)</label>
                  <input
                    type="number"
                    min={200}
                    value={draftSettings.platinumThreshold}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, platinumThreshold: Number(e.target.value) || 5000 })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    مضاعف المستوى الفضي (%)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={500}
                    value={draftSettings.silverMultiplierPercent}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        silverMultiplierPercent: Math.max(100, Number(e.target.value) || 125),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                  <span className="text-[11px] text-slate-500">
                    ({(draftSettings.silverMultiplierPercent / 100).toFixed(2)}x مقارنة بالبرونزي 100%)
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    مضاعف المستوى الذهبي (%)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={500}
                    value={draftSettings.goldMultiplierPercent}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        goldMultiplierPercent: Math.max(100, Number(e.target.value) || 150),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                  <span className="text-[11px] text-slate-500">
                    ({(draftSettings.goldMultiplierPercent / 100).toFixed(2)}x مقارنة بالبرونزي)
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    مضاعف المستوى البلاتيني (%)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={500}
                    value={draftSettings.platinumMultiplierPercent}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        platinumMultiplierPercent: Math.max(100, Number(e.target.value) || 200),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                  <span className="text-[11px] text-slate-500">
                    ({(draftSettings.platinumMultiplierPercent / 100).toFixed(2)}x مقارنة بالبرونزي)
                  </span>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-60 cursor-pointer"
                >
                  {savingSettings ? 'جاري الحفظ...' : 'حفظ إعدادات الولاء'}
                </button>
              </div>
            </form>

            {canManageSettings && draftSettings.pointsExpiryMonths > 0 && (
              <div className="erp-card p-5 flex flex-wrap items-center justify-between gap-4 border-amber-200 bg-amber-50/40">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">إسقاط النقاط المتقادمة منتهية الصلاحية</h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      يفحص النقاط المكتسبة قبل أكثر من {draftSettings.pointsExpiryMonths} شهراً وغير المستهلكة (FIFO) ويُقيدها كمنتهية الصلاحية.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={expiringStale}
                  onClick={handleExpireStalePoints}
                  className="px-4 py-2 text-xs font-semibold bg-amber-700 text-white hover:bg-amber-800 rounded-xl disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {expiringStale ? 'جاري الفحص والتنفيذ...' : 'تنفيذ انتهاء النقاط المتقادمة الآن'}
                </button>
              </div>
            )}
          </div>
        )
      )}

      {/* Modal: Customer Private Link + Phone + QR + WhatsApp Invite */}
      {linkModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  رابط تطبيق الهاتف الخاص بالزبون — {linkModalCustomer.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  يفتح الزبون الرابط من هاتفه ويُدخل رقم جواله المسجّل للتحقق وعرض ولائه وذممه وحجوزاته.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkModalCustomer(null)}
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block text-xs font-semibold text-slate-700">
                رقم الجوال المعتمد للتحقق والدخول (بالصيغة الدولية مثل +9647701234567 أو +966501234567)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={linkPhoneInput}
                  onChange={(e) => setLinkPhoneInput(e.target.value)}
                  placeholder="+966501234567"
                  className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl text-left"
                />
                <button
                  type="button"
                  disabled={busyCustomerId === linkModalCustomer.customerId}
                  onClick={() =>
                    handleGenerateOrUpdateLink(linkModalCustomer, {
                      phoneE164: linkPhoneInput,
                      regenerate: !linkModalCustomer.portalToken,
                    })
                  }
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap cursor-pointer"
                >
                  {linkModalCustomer.portalToken ? 'حفظ الرقم وتحديث' : 'توليد الرابط الآن'}
                </button>
              </div>
            </div>

            {linkModalCustomer.portalToken && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-4">
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  {linkQrDataUrl && (
                    <img
                      src={linkQrDataUrl}
                      alt="QR رابط العميل"
                      className="w-32 h-32 rounded-lg border border-slate-200 bg-white p-1.5 shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0 space-y-2 w-full">
                    <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-teal-700" />
                      <span>الرابط العام للجوال والزبائن</span>
                    </div>
                    <input
                      type="text"
                      readOnly
                      dir="ltr"
                      onClick={(e) => e.currentTarget.select()}
                      value={buildCustomerUrl(linkModalCustomer.portalToken)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-700"
                    />
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleCopyLink(linkModalCustomer)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>نسخ الرابط</span>
                      </button>
                      <a
                        href={buildCurrentBrowserPreviewUrl(linkModalCustomer.portalToken)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>معاينة الآن</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => handleSendWhatsAppInvite(linkModalCustomer)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>إرسال دعوة واتساب</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleGenerateOrUpdateLink(linkModalCustomer, {
                            phoneE164: linkPhoneInput || linkModalCustomer.phoneE164 || undefined,
                            regenerate: true,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>إصدار رابط جديد</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleLinkStatus(linkModalCustomer)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          linkModalCustomer.portalEnabled
                            ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        <span>{linkModalCustomer.portalEnabled ? 'تعطيل الرابط' : 'إعادة تفعيل الرابط'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Adjust / Redeem Loyalty Points */}
      {pointsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <form
            onSubmit={handleSubmitPointsModal}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {pointsModal.mode === 'ADJUST' ? 'منح أو تعديل نقاط الولاء' : 'استبدال نقاط الولاء'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  الزبون: {pointsModal.customer.name} · الرصيد الحالي: {pointsModal.customer.pointsBalance} نقطة
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPointsModal(null)}
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {pointsModal.mode === 'ADJUST'
                  ? 'عدد النقاط (موجب للإضافة، سالب للخصم)'
                  : `عدد النقاط المطلوب استبدالها (الحد الأدنى ${loyaltySettings?.minRedeemPoints || 50})`}
              </label>
              <input
                type="number"
                value={pointsAmount}
                onChange={(e) => setPointsAmount(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
              />
              {pointsModal.mode === 'REDEEM' && loyaltySettings && (
                <div className="text-xs text-teal-800 mt-1.5 font-medium">
                  قيمة الاستبدال التقديرية:{' '}
                  <span className="font-mono" dir="ltr">
                    {formatMoney(
                      Math.max(0, Math.round(Number(pointsAmount) || 0)) * loyaltySettings.redeemValuePerPointMinor,
                      currency
                    )}
                  </span>
                </div>
              )}
            </div>

            {pointsModal.mode === 'REDEEM' && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyRedeemToBalance}
                  onChange={(e) => setApplyRedeemToBalance(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-teal-700"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong>تطبيق كخصم على ذمة العميل المالية</strong> (يُرحّل قيد خصم ولاء ويُخفض من رصيد العميل المستحق فوراً).
                </span>
              </label>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">البيان / السبب</label>
              <input
                type="text"
                value={pointsDesc}
                onChange={(e) => setPointsDesc(e.target.value)}
                placeholder={
                  pointsModal.mode === 'ADJUST'
                    ? 'مثال: مكافأة إحالة عميل جديد / نقاط ترحيبية'
                    : 'مثال: خصم على تذكرة سفر / ترقية غرفة'
                }
                required={pointsModal.mode === 'ADJUST'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPointsModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-xl hover:bg-slate-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-60 cursor-pointer"
              >
                {modalBusy ? 'جاري التنفيذ...' : pointsModal.mode === 'ADJUST' ? 'حفظ النقاط' : 'تأكيد الاستبدال'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
