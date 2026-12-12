import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  HardDrive,
  MessageSquare,
  RefreshCw,
  Send,
  Shield,
  Smartphone,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { CompanyWhatsAppAgentPanel } from './CompanyWhatsAppAgentPanel';
import {
  buildWhatsAppInvoiceOverduePayload,
  computeBackupHealthStatus,
  computeOverdueInvoiceTimeline,
  formatMoney,
  isReminderScheduleDue,
} from '../core/accounting';
import type {
  AppSettings,
  BackupFileInfo,
  Booking,
  Invoice,
  OutboxMessage,
  OverdueInvoiceReminderUrgency,
  Party,
} from '../core/types';

interface OutboxAndRemoteViewProps {
  messages: OutboxMessage[];
  whatsappLiveConfigured: boolean;
  settings: AppSettings;
  invoices?: Invoice[];
  parties?: Party[];
  bookings?: Booking[];
  onOpenInvoicePrint?: (invoiceId: number) => void;
  onRefresh: () => Promise<void>;
  canAdmin?: boolean;
  canDispatch?: boolean;
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'بانتظار الإرسال',
  SENT: 'تم الإرسال',
  FAILED: 'فشل الإرسال',
  SKIPPED: 'متخطى (بدون موافقة)',
};

const STATUS_STYLE: Record<string, string> = {
  PENDING: 'text-amber-700',
  SENT: 'text-emerald-700',
  FAILED: 'text-red-700',
  SKIPPED: 'text-slate-500',
};

function renderPreviewText(templateName: string, payloadJson: string): string {
  try {
    const p = JSON.parse(payloadJson) as Record<string, string>;
    if (templateName === 'booking_confirmed_v1') {
      return `مرحباً ${p.customer_name || ''}، تم تأكيد حجزك رقم ${p.booking_number || ''} إلى ${p.destination || ''} بتاريخ سفر ${p.travel_date || ''}${p.pnr_reference && p.pnr_reference !== '—' ? ` · مرجع ${p.pnr_reference}` : ''}${p.total_amount ? ` · الإجمالي ${p.total_amount}` : ''} من ${p.company_name || ''}.`;
    }
    if (templateName === 'invoice_issued_v1') {
      return `مرحباً ${p.customer_name || ''}، تم إصدار الفاتورة ${p.document_number || ''} بتاريخ ${p.document_date || ''} بمبلغ ${p.total_amount || ''} من ${p.company_name || ''}.`;
    }
    if (templateName === 'voucher_issued_v1') {
      return `مرحباً ${p.customer_name || ''}، تم تسجيل ${p.voucher_kind || 'سند'} رقم ${p.document_number || ''} بمبلغ ${p.total_amount || ''} لدى ${p.company_name || ''}.`;
    }
    if (templateName === 'travel_reminder_v1') {
      return `تذكير سفر من ${p.company_name || ''} إلى ${p.customer_name || ''}: موعد رحلتك إلى ${p.destination || ''} بتاريخ ${p.travel_date || ''}${p.pnr_reference && p.pnr_reference !== '—' ? ` · مرجع ${p.pnr_reference}` : ''} · المتبقي للتحصيل ${p.remaining_amount || ''}.`;
    }
    if (templateName === 'passport_expiry_v1') {
      return `تنبيه جواز سفر من ${p.company_name || ''} إلى ${p.customer_name || ''}: الحجز ${p.booking_number || ''} (${p.destination || ''}) بتاريخ ${p.travel_date || ''} — ${p.notice || 'يرجى التأكد من تجديد جواز السفر قبل السفر بـ 6 أشهر'}.`;
    }
    if (templateName === 'payment_reminder_v1') {
      return `تذكير سداد / مهلة من ${p.company_name || ''} إلى ${p.customer_name || ''}: الحجز ${p.booking_number || ''} (${p.destination || ''}) · المتبقي ${p.remaining_amount || ''}${p.time_limit_date && p.time_limit_date !== '—' ? ` · مهلة الإصدار ${p.time_limit_date}` : ''}.`;
    }
    if (templateName === 'invoice_overdue_v1') {
      return `تذكير سداد فاتورة مستحقة من ${p.company_name || ''} إلى ${p.customer_name || ''}: الفاتورة رقم ${p.invoice_number || ''} بمبلغ ${p.total_amount || ''} كانت مستحقة بتاريخ ${p.due_date || ''} (متأخرة ${p.days_overdue || ''} يوم).`;
    }
    if (templateName === 'itinerary_voucher_v1') {
      return `برنامج الرحلة وقسيمة الحجز ${p.booking_number || ''} من ${p.company_name || ''} إلى ${p.customer_name || ''}: الوجهة ${p.destination || ''} بتاريخ ${p.travel_date || ''}${p.pnr_reference && p.pnr_reference !== '—' ? ` · مرجع ${p.pnr_reference}` : ''} — الخدمات: ${p.services_summary || ''}.`;
    }
    if (templateName === 'visa_status_v1') {
      return `تحديث حالة التأشيرة من ${p.company_name || ''} إلى ${p.customer_name || ''}: ملف ${p.booking_number || ''} (${p.destination || ''}) — المرحلة الحالية: ${p.stage_label || ''}${p.appointment_date ? ` · موعد البصمة: ${p.appointment_date}` : ''}.`;
    }
    return payloadJson;
  } catch {
    return payloadJson;
  }
}

export function OutboxAndRemoteView({
  messages,
  whatsappLiveConfigured,
  settings,
  invoices = [],
  parties = [],
  bookings = [],
  onOpenInvoicePrint,
  onRefresh,
  canAdmin = true,
  canDispatch = true,
}: OutboxAndRemoteViewProps) {
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [currencyCode, setCurrencyCode] = useState(settings.currencyCode);
  const [taxNumber, setTaxNumber] = useState(settings.taxNumber);
  const [autoReminderEnabled, setAutoReminderEnabled] = useState(settings.autoReminderEnabled ?? true);
  const [autoReminderLeadHours, setAutoReminderLeadHours] = useState(String(settings.autoReminderLeadHours ?? 24));
  const [autoDispatchReminders, setAutoDispatchReminders] = useState(settings.autoDispatchReminders ?? false);
  const [savingScheduler, setSavingScheduler] = useState(false);
  const [runningScheduler, setRunningScheduler] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyInvoiceId, setBusyInvoiceId] = useState<number | null>(null);
  const [batchQueueing, setBatchQueueing] = useState(false);
  const [urgencyFilter, setUrgencyFilter] = useState<'ALL' | OverdueInvoiceReminderUrgency>('ALL');
  const [backingUp, setBackingUp] = useState(false);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(Boolean(settings.autoBackupEnabled));
  const [autoBackupIntervalHours, setAutoBackupIntervalHours] = useState(String(settings.autoBackupIntervalHours ?? 24));
  const [savingAutoBackup, setSavingAutoBackup] = useState(false);
  const [backupsList, setBackupsList] = useState<BackupFileInfo[]>([]);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);

  useEffect(() => {
    setCompanyName(settings.companyName);
    setCurrencyCode(settings.currencyCode);
    setTaxNumber(settings.taxNumber);
    setAutoReminderEnabled(settings.autoReminderEnabled ?? true);
    setAutoReminderLeadHours(String(settings.autoReminderLeadHours ?? 24));
    setAutoDispatchReminders(settings.autoDispatchReminders ?? false);
    setAutoBackupEnabled(Boolean(settings.autoBackupEnabled));
    setAutoBackupIntervalHours(String(settings.autoBackupIntervalHours ?? 24));
  }, [settings]);

  useEffect(() => {
    if (!canAdmin) return;
    apiClient
      .listBackups()
      .then((res) => setBackupsList(res.backups))
      .catch(() => {
        // ignore if forbidden
      });
  }, [canAdmin]);

  const overdueTimeline = useMemo(
    () =>
      computeOverdueInvoiceTimeline({
        invoices,
        parties,
        bookings,
        outboxMessages: messages,
        defaultCurrencyCode: settings.currencyCode,
      }),
    [invoices, parties, bookings, messages, settings.currencyCode]
  );

  const filteredOverdueTimeline = useMemo(
    () =>
      urgencyFilter === 'ALL'
        ? overdueTimeline
        : overdueTimeline.filter((item) => item.urgency === urgencyFilter),
    [overdueTimeline, urgencyFilter]
  );

  const eligibleOverdueCount = useMemo(
    () => overdueTimeline.filter((item) => item.canQueueWhatsApp && !item.alreadyQueued).length,
    [overdueTimeline]
  );

  const dueTravelRemindersCount = messages.filter(
    (m) => m.templateName === 'travel_reminder_v1' && m.status === 'PENDING' && isReminderScheduleDue(m.scheduledAt)
  ).length;
  const upcomingScheduledCount = messages.filter(
    (m) => m.templateName === 'travel_reminder_v1' && m.status === 'PENDING' && !isReminderScheduleDue(m.scheduledAt)
  ).length;

  const backupHealth = useMemo(() => computeBackupHealthStatus(settings), [settings]);

  async function handleDispatch(id: number) {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await apiClient.dispatchOutbox(id);
      setNotice(
        res.result.mode === 'meta_cloud_api'
          ? 'تم إرسال الرسالة عبر WhatsApp Business Cloud API.'
          : 'تمت محاكاة الإرسال محلياً في وضع التجربة (أضف بيانات Meta Cloud API لتفعيل الإرسال الحقيقي).'
      );
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر الإرسال');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    try {
      await apiClient.updateSettings({ companyName, currencyCode, taxNumber });
      setNotice('تم حفظ إعدادات المنشأة في قاعدة البيانات المحلية.');
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات');
    }
  }

  async function handleDownloadBackup() {
    setNotice(null);
    try {
      await apiClient.downloadBackup();
      setNotice('تم إنشاء وتنزيل نسخة احتياطية كاملة من قاعدة بيانات SQLite.');
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل تنزيل النسخة الاحتياطية');
    }
  }

  async function handleLocalDiskBackup() {
    setBackingUp(true);
    setNotice(null);
    try {
      const res = await apiClient.createLocalBackup();
      if (res.backups) setBackupsList(res.backups);
      setNotice(`تم حفظ نسخة احتياطية فورية على القرص: ${res.fileName}`);
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل حفظ النسخة الاحتياطية على القرص');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleConfirmRestoreBackup() {
    if (!restoreTarget) return;
    setRestoringBackup(true);
    setNotice(null);
    try {
      const res = await apiClient.restoreBackup(restoreTarget);
      if (res.backups) setBackupsList(res.backups);
      setNotice(
        `تمت استعادة قاعدة البيانات بنجاح من النسخة (${res.restoredFrom})، مع حفظ نسخة أمان تلقائية (${res.safetySnapshot}) قبل الاستعادة.`
      );
      setRestoreTarget(null);
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل استعادة النسخة الاحتياطية');
    } finally {
      setRestoringBackup(false);
    }
  }

  async function handleSaveAutoBackup(nextEnabled: boolean, nextHoursStr: string) {
    setSavingAutoBackup(true);
    setNotice(null);
    try {
      await apiClient.updateSettings({
        autoBackupEnabled: nextEnabled,
        autoBackupIntervalHours: Math.max(1, Math.min(720, Number(nextHoursStr || '24'))),
      });
      setNotice('تم تحديث إعدادات النسخ الاحتياطي التلقائي المجدول بنجاح.');
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر حفظ إعدادات النسخ التلقائي');
    } finally {
      setSavingAutoBackup(false);
    }
  }

  async function handleSaveScheduler(e: React.FormEvent) {
    e.preventDefault();
    setSavingScheduler(true);
    setNotice(null);
    try {
      const hours = Number(autoReminderLeadHours || '24');
      await apiClient.updateReminderSchedulerSettings({
        autoReminderEnabled,
        autoReminderLeadHours: hours,
        autoDispatchReminders,
      });
      setNotice('تم حفظ إعدادات الجدولة التلقائية لتذكيرات السفر بنجاح.');
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الجدولة');
    } finally {
      setSavingScheduler(false);
    }
  }

  async function handleRunScheduler(dispatchDue: boolean) {
    setRunningScheduler(true);
    setNotice(null);
    try {
      const res = await apiClient.runReminderScheduler(dispatchDue);
      const s = res.summary;
      setNotice(
        dispatchDue
          ? `اكتمل الفحص التلقائي: تمت جدولة ${s.scheduledCount} تذكير جديد، وإرسال ${s.dispatchedCount} رسالة مستحقة (فشل: ${s.failedCount}).`
          : `اكتمل الفحص التلقائي من الحجوزات: تمت جدولة ${s.scheduledCount} تذكير جديد (${s.dueCount} مستحق للإرسال الآن).`
      );
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر تشغيل المجدول التلقائي');
    } finally {
      setRunningScheduler(false);
    }
  }

  async function handleQueueOverdueInvoice(invoiceId: number) {
    setBusyInvoiceId(invoiceId);
    setNotice(null);
    try {
      await apiClient.queueInvoiceOverdueWhatsApp(invoiceId);
      setNotice('تم إدراج رسالة التذكير بالفاتورة المتأخرة في طابور الواتساب بنجاح.');
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر جدولة تذكير الفاتورة المتأخرة');
    } finally {
      setBusyInvoiceId(null);
    }
  }

  async function handleQueueAllOverdueInvoices() {
    setBatchQueueing(true);
    setNotice(null);
    try {
      const res = await apiClient.queueAllOverdueInvoiceReminders();
      setNotice(
        res.queuedCount > 0
          ? `تم إدراج ${res.queuedCount} تذكير واتساب للفواتير المتأخرة في الطابور (تخطي ${res.skippedCount}).`
          : 'لا توجد فواتير متأخرة إضافية مؤهلة للإدراج حالياً.'
      );
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر جدولة تذكيرات الفواتير المتأخرة');
    } finally {
      setBatchQueueing(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">طابور واتساب، النسخ الاحتياطي والاتصال عن بُعد</h2>
        <p className="text-sm text-slate-500 mt-1">
          جدولة تلقائية لتذكيرات السفر قبل موعد الرحلة بـ 24 ساعة عبر طابور الرسائل (Notification Outbox) وبوابة WhatsApp Cloud API
        </p>
      </div>

      {notice && (
        <div className="text-sm text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-3">
          {notice}
        </div>
      )}

      {/* Company-Only WhatsApp AI Operations Agent */}
      <CompanyWhatsAppAgentPanel
        settings={settings}
        whatsappLiveConfigured={whatsappLiveConfigured}
        canAdmin={canAdmin}
        onRefresh={onRefresh}
      />

      {/* 24-Hour Automatic Travel Reminder Scheduler */}
      <form
        onSubmit={handleSaveScheduler}
        className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-start gap-2">
            <Clock className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                الجدولة التلقائية لتذكيرات السفر (قبل 24 ساعة)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                فحص دوري تلقائي لجدول الحجوزات المؤكدة وإدراج التذكيرات في طابور الواتساب قبل موعد السفر
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleRunScheduler(false)}
              disabled={runningScheduler || !canDispatch}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-teal-700 ${runningScheduler ? 'animate-spin' : ''}`} />
              <span>فحص وجدولة من الحجوزات</span>
            </button>
            {canDispatch && (
              <button
                type="button"
                onClick={() => handleRunScheduler(true)}
                disabled={runningScheduler}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>إرسال المستحق الآن ({dueTravelRemindersCount})</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
          <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={autoReminderEnabled}
              onChange={(e) => setAutoReminderEnabled(e.target.checked)}
              disabled={!canDispatch}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>تفعيل الجدولة التلقائية للحجوزات المؤكدة</span>
          </label>

          <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={autoDispatchReminders}
              onChange={(e) => setAutoDispatchReminders(e.target.checked)}
              disabled={!canDispatch}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>إرسال تلقائي فور حلول الموعد (كل دقيقة)</span>
          </label>

          <div className="flex items-center gap-2">
            <label htmlFor="sched-hours" className="text-xs font-medium text-slate-700 whitespace-nowrap">
              قبل موعد الرحلة (ساعة):
            </label>
            <input
              id="sched-hours"
              type="number"
              min="1"
              max="168"
              value={autoReminderLeadHours}
              onChange={(e) => setAutoReminderLeadHours(e.target.value)}
              disabled={!canDispatch}
              className="w-20 px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              تذكيرات مجدولة قادمة: <strong className="text-slate-800 font-mono">{upcomingScheduledCount}</strong>
            </span>
            <span>
              مستحقة للإرسال حالياً: <strong className="text-amber-700 font-mono">{dueTravelRemindersCount}</strong>
            </span>
            {settings.lastReminderRunAt && (
              <span>
                آخر فحص تلقائي:{' '}
                <span className="font-mono text-slate-700 inline-block" dir="ltr">
                  {settings.lastReminderRunAt.replace('T', ' ').slice(0, 19)}
                </span>
              </span>
            )}
          </div>
          {canDispatch && (
            <button
              type="submit"
              disabled={savingScheduler}
              className="px-3.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer"
            >
              {savingScheduler ? 'جاري الحفظ...' : 'حفظ إعدادات الجدولة'}
            </button>
          )}
        </div>
      </form>

      {/* Overdue Invoices WhatsApp Reminder Timeline */}
      <section
        aria-labelledby="overdue-timeline-heading"
        className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-5 max-w-full min-w-0"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <CalendarClock className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 id="overdue-timeline-heading" className="text-base font-bold text-slate-900">
                الجدول الزمني لتذكيرات الفواتير المتأخرة عن السداد
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                اقتراحات مرتبة زمنياً لإرسال رسائل واتساب تذكيرية للعملاء أصحاب الفواتير الآجلة التي تجاوزت تاريخ الاستحقاق
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto max-w-full min-w-0">
            {overdueTimeline.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full">
                {(
                  [
                    ['ALL', `الكل (${overdueTimeline.length})`],
                    ['URGENT', 'حرج +14 يوم'],
                    ['HIGH', 'متوسط 7–13 يوم'],
                    ['STANDARD', 'حديث 1–6 أيام'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setUrgencyFilter(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      urgencyFilter === key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {canDispatch && eligibleOverdueCount > 0 && (
              <button
                type="button"
                onClick={handleQueueAllOverdueInvoices}
                disabled={batchQueueing}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {batchQueueing
                    ? 'جاري الجدولة...'
                    : `إدراج كل التذكيرات المقترحة (${eligibleOverdueCount})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {overdueTimeline.length === 0 ? (
          <div className="py-8 text-center space-y-1.5">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              لا توجد فواتير عملاء متأخرة عن تاريخ الاستحقاق حالياً
            </div>
            <p className="text-xs text-slate-500">
              أي فاتورة مبيعات آجلة تتجاوز تاريخ استحقاقها دون سداد ستظهر تلقائياً هنا مع اقتراح رسالة واتساب.
            </p>
          </div>
        ) : filteredOverdueTimeline.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500">
            لا توجد فواتير متأخرة ضمن مستوى التأخير المحدد.
          </div>
        ) : (
          <div className="relative pr-7 sm:pr-8 space-y-4">
            <div aria-hidden="true" className="absolute right-2.5 sm:right-3 top-2 bottom-2 w-px bg-slate-200" />
            {filteredOverdueTimeline.map((item, idx) => {
              const urgencyTone =
                item.urgency === 'URGENT'
                  ? {
                      marker: 'bg-red-50 border-red-300 text-red-700',
                      label: 'text-red-700',
                      border: 'border-red-200',
                    }
                  : item.urgency === 'HIGH'
                    ? {
                        marker: 'bg-amber-50 border-amber-300 text-amber-800',
                        label: 'text-amber-800',
                        border: 'border-slate-200',
                      }
                    : {
                        marker: 'bg-slate-50 border-slate-300 text-slate-700',
                        label: 'text-slate-700',
                        border: 'border-slate-200',
                      };

              const suggestedPreview = buildWhatsAppInvoiceOverduePayload({
                companyName: settings.companyName,
                partyName: item.partyName,
                invoiceNumber: item.invoiceNumber,
                dueDate: item.dueDate,
                daysOverdue: item.daysOverdue,
                totalMinor: item.outstandingMinor,
                currencyCode: item.currencyCode,
              });
              const previewMessage = renderPreviewText('invoice_overdue_v1', JSON.stringify(suggestedPreview));

              return (
                <div key={item.invoiceId} className="relative">
                  <div
                    aria-hidden="true"
                    className={`absolute -right-7 sm:-right-8 top-3.5 w-5 h-5 sm:w-6 sm:h-6 rounded-md border flex items-center justify-center text-[11px] font-mono font-bold tabular-nums ${urgencyTone.marker}`}
                  >
                    {idx + 1}
                  </div>

                  <div className={`border ${urgencyTone.border} rounded-lg p-3.5 sm:p-4 bg-white space-y-3`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <span className="font-mono font-semibold text-slate-700 tabular-nums" dir="ltr">
                            استحقاق: {item.dueDate}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className={`font-semibold tabular-nums ${urgencyTone.label}`}>
                            متأخرة {item.daysOverdue} يوم
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">{item.urgencyLabel}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <span className="text-sm font-bold text-slate-900">{item.partyName}</span>
                          {onOpenInvoicePrint ? (
                            <button
                              type="button"
                              onClick={() => onOpenInvoicePrint(item.invoiceId)}
                              className="text-xs font-mono font-semibold text-teal-700 hover:underline cursor-pointer"
                            >
                              {item.invoiceNumber}
                            </button>
                          ) : (
                            <span className="text-xs font-mono font-semibold text-teal-700">{item.invoiceNumber}</span>
                          )}
                          <span className="text-xs text-slate-500">
                            · {item.suggestedTimingLabel}
                          </span>
                        </div>
                      </div>

                      <div className="text-right sm:text-left shrink-0">
                        <div className="text-[11px] text-slate-500">المبلغ المستحق</div>
                        <div className="text-sm font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                          {formatMoney(item.outstandingMinor, item.currencyCode)}
                        </div>
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">نص التذكير المقترح: </span>
                      {previewMessage}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="text-xs text-slate-500">
                        <span>رقم الواتساب: </span>
                        <span className="font-mono text-slate-700 inline-block" dir="ltr">
                          {item.phoneE164 ? item.phoneE164 : 'غير مسجل'}
                        </span>
                      </div>

                      {item.alreadyQueued ? (
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {item.outboxStatus === 'SENT'
                              ? 'تم إرسال التذكير اليوم'
                              : 'مُدرج في طابور الإرسال'}
                          </span>
                        </div>
                      ) : !item.canQueueWhatsApp ? (
                        <div className="inline-flex items-center gap-1.5 text-xs text-amber-800">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>
                            {!item.phoneE164
                              ? 'أضف رقم جوال دولي للعميل لتفعيل الإرسال'
                              : 'فعّل خيار موافقة الواتساب في ملف العميل'}
                          </span>
                        </div>
                      ) : canDispatch ? (
                        <button
                          type="button"
                          onClick={() => handleQueueOverdueInvoice(item.invoiceId)}
                          disabled={busyInvoiceId === item.invoiceId}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>
                            {busyInvoiceId === item.invoiceId
                              ? 'جاري الإدراج...'
                              : 'إدراج تذكير واتساب في الطابور'}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* WhatsApp Outbox Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-teal-700" />
            <h3 className="text-base font-bold text-slate-900">طابور رسائل واتساب (Notification Outbox)</h3>
          </div>
          <span className="text-xs text-slate-600">
            حالة الربط الحي:{' '}
            <strong className={whatsappLiveConfigured ? 'text-emerald-700' : 'text-amber-700'}>
              {whatsappLiveConfigured ? 'متصل بـ WhatsApp Cloud API' : 'وضع التجهيز المحلي (جاهز للربط)'}
            </strong>
          </span>
        </div>

        {messages.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">لا توجد رسائل مجدولة في الطابور بعد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-5 py-3">الرقم المستلم</th>
                  <th className="text-right font-semibold px-4 py-3">القالب</th>
                  <th className="text-right font-semibold px-4 py-3">موعد الإرسال</th>
                  <th className="text-right font-semibold px-4 py-3">نص الرسالة المجهز</th>
                  <th className="text-right font-semibold px-4 py-3">الحالة</th>
                  <th className="text-left font-semibold px-5 py-3">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {messages.map((m) => {
                  const isDue = m.status === 'PENDING' && isReminderScheduleDue(m.scheduledAt);
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3 font-mono text-slate-900 whitespace-nowrap text-right" dir="ltr">
                        {m.recipientPhone}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                        {m.templateName}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        {m.scheduledAt ? (
                          <div>
                            <div className="font-mono text-slate-700 text-right" dir="ltr">
                              {m.scheduledAt.slice(0, 16)}
                            </div>
                            {m.status === 'PENDING' && (
                              <div className={`font-semibold mt-0.5 ${isDue ? 'text-amber-700' : 'text-teal-700'}`}>
                                {isDue ? 'مستحق للإرسال الآن' : 'مجدول تلقائياً'}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">فوري</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700 max-w-md">
                        {renderPreviewText(m.templateName, m.payloadJson)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className={`font-semibold ${STATUS_STYLE[m.status] || 'text-slate-600'}`}>
                          {STATUS_LABEL[m.status] || m.status}
                        </div>
                        {m.lastError && (
                          <div className="text-[11px] text-slate-400 mt-0.5 max-w-[180px] truncate" title={m.lastError}>
                            {m.lastError}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-left whitespace-nowrap">
                        {(() => {
                          const digits = (m.recipientPhone || '').replace(/\D/g, '');
                          const msgText = renderPreviewText(m.templateName, m.payloadJson);
                          const waHref = digits.length >= 7 ? `https://wa.me/${digits}?text=${encodeURIComponent(msgText)}` : null;

                          if ((m.status === 'PENDING' || m.status === 'FAILED') && canDispatch) {
                            return (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDispatch(m.id)}
                                  disabled={busyId === m.id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  <span>{busyId === m.id ? 'جاري الإرسال...' : 'إرسال / تجربة'}</span>
                                </button>
                                {m.channel === 'WHATSAPP' && waHref && (
                                  <a
                                    href={waHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="فتح المحادثة في واتساب ويب"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>واتساب ويب</span>
                                  </a>
                                )}
                              </div>
                            );
                          }
                          return (
                            <span className="text-xs font-mono text-slate-400">
                              {m.providerMessageId ? m.providerMessageId.slice(0, 18) : '—'}
                            </span>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Settings & Local Backup + Remote Access Info */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-base font-bold text-slate-900">إعدادات المنشأة والعملة</h3>
          <div>
            <label htmlFor="s-company" className="block text-xs font-medium text-slate-700 mb-1">
              اسم الشركة
            </label>
            <input
              id="s-company"
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="s-currency" className="block text-xs font-medium text-slate-700 mb-1">
                عملة النظام والبيع الأساسية
              </label>
              <select
                id="s-currency"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                disabled={Boolean(settings.currencyLocked) || !canAdmin}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-500 font-mono"
              >
                <option value="USD">USD — دولار أمريكي</option>
                <option value="IQD">IQD — دينار</option>
              </select>
              {settings.currencyLocked && (
                <p className="text-[11px] text-amber-800 mt-1">
                  العملة الأساسية مقفلة تلقائياً بعد ترحيل قيود محاسبية لضمان توازن الدفاتر.
                </p>
              )}
            </div>
            <div>
              <label htmlFor="s-tax" className="block text-xs font-medium text-slate-700 mb-1">
                الرقم الضريبي
              </label>
              <input
                id="s-tax"
                type="text"
                value={taxNumber}
                onChange={(e) => setTaxNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={!canAdmin}
            className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            حفظ الإعدادات
          </button>
        </form>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-teal-700" />
            <h3 className="text-base font-bold text-slate-900">قاعدة البيانات المحلية والاتصال عن بُعد</h3>
          </div>

          {backupHealth.isOverdue && (
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-lg">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>تحذير النسخ الاحتياطي الوقائي: </strong>
                <span>{backupHealth.message || 'يرجى أخذ نسخة احتياطية فورية لقاعدة البيانات.'}</span>
              </div>
            </div>
          )}

          <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
            <p>
              <strong>مسار قاعدة البيانات على الجهاز:</strong>{' '}
              <span className="font-mono text-slate-800" dir="ltr">{settings.dbPath}</span>
            </p>
            {settings.lastBackupAt && (
              <p>
                <strong>آخر نسخة احتياطية:</strong>{' '}
                <span className="font-mono text-emerald-700" dir="ltr">
                  {settings.lastBackupAt.replace('T', ' ').slice(0, 19)}
                </span>
              </p>
            )}
            <p className="flex items-start gap-2">
              <Smartphone className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>
                للوصول من الجوال خارج المكتب بدون سحابة، شغّل <strong>Tailscale</strong> أو <strong>Cloudflare Tunnel</strong> على جهاز المكتب لفتح بوابة التقارير عن بُعد بأمان.
              </span>
            </p>
            <p className="flex items-start gap-2">
              <Shield className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>
                لتشغيل البرنامج كنافذة سطح مكتب مستقلة على جهازك: نفّذ <span className="font-mono" dir="ltr">npx electron electron/main.cjs</span>.
              </span>
            </p>
          </div>

          {canAdmin && (
            <div className="space-y-4 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleLocalDiskBackup}
                  disabled={backingUp}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  <HardDrive className="w-4 h-4" />
                  <span>{backingUp ? 'جاري النسخ...' : 'حفظ نسخة احتياطية على القرص الآن'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <Download className="w-4 h-4 text-teal-700" />
                  <span>تنزيل نسخة (.db)</span>
                </button>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoBackupEnabled}
                      onChange={(e) => {
                        setAutoBackupEnabled(e.target.checked);
                        handleSaveAutoBackup(e.target.checked, autoBackupIntervalHours);
                      }}
                      disabled={savingAutoBackup}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>تفعيل النسخ الاحتياطي التلقائي المجدول</span>
                  </label>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-600">كل</span>
                    <input
                      type="number"
                      min="1"
                      max="720"
                      value={autoBackupIntervalHours}
                      onChange={(e) => setAutoBackupIntervalHours(e.target.value)}
                      onBlur={() => handleSaveAutoBackup(autoBackupEnabled, autoBackupIntervalHours)}
                      className="w-16 px-2 py-1 font-mono bg-white border border-slate-300 rounded text-center"
                    />
                    <span className="text-slate-600">ساعة</span>
                  </div>
                </div>

                {backupsList.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-200">
                    <div className="text-[11px] font-semibold text-slate-600">
                      أحدث النسخ المحفوظة على القرص ({backupsList.length}):
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-200 bg-white border border-slate-200 rounded">
                      {backupsList.slice(0, 8).map((b) => (
                        <div key={b.fileName} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0 truncate font-mono text-slate-800" dir="ltr">
                            {b.fileName} ({Math.round(b.sizeBytes / 1024)} KB)
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => apiClient.downloadBackupByFileName(b.fileName)}
                              className="text-teal-700 font-semibold hover:underline cursor-pointer"
                            >
                              تنزيل
                            </button>
                            <button
                              type="button"
                              onClick={() => setRestoreTarget(b.fileName)}
                              className="text-amber-700 font-semibold hover:underline cursor-pointer"
                            >
                              استعادة
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Database Restore Confirmation Modal */}
      {restoreTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد استعادة قاعدة البيانات"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-bold text-slate-900">تأكيد استعادة قاعدة البيانات</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  سيتم استبدال قاعدة البيانات الحالية بمحتوى النسخة{' '}
                  <span className="font-mono font-semibold text-slate-900" dir="ltr">{restoreTarget}</span>.
                  سيقوم النظام تلقائياً بإنشاء نسخة أمان احتياطية من الحالة الحالية قبل تنفيذ الاستعادة.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                disabled={restoringBackup}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmRestoreBackup}
                disabled={restoringBackup}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {restoringBackup ? 'جاري الاستعادة...' : 'تأكيد الاستعادة الآن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
