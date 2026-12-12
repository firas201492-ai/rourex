import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type {
  AppSettings,
  WhatsAppAgentChatMessage,
  WhatsAppAgentLog,
} from '../core/types';

interface CompanyWhatsAppAgentPanelProps {
  settings: AppSettings;
  whatsappLiveConfigured: boolean;
  canAdmin: boolean;
  onRefresh: () => Promise<void>;
}

const TOOL_LABELS_AR: Record<string, string> = {
  get_dashboard_summary: 'ملخص النظام',
  list_operational_alerts: 'التنبيهات العاجلة',
  search_bookings: 'بحث الحجوزات',
  get_booking_details: 'تفاصيل حجز',
  create_booking: 'تسجيل حجز',
  update_booking_status: 'تحديث حالة حجز',
  record_booking_payment: 'دفعة على حجز',
  search_parties: 'بحث العملاء والموردين',
  create_party: 'إضافة عميل/مورد',
  get_party_statement: 'كشف حساب',
  list_invoices: 'استعراض الفواتير',
  issue_invoice_from_booking: 'إصدار فاتورة حجز',
  record_voucher: 'قيد سند قبض/صرف',
  record_operating_expense: 'تسجيل مصروف تشغيلي',
  list_quotations: 'عروض الأسعار',
  create_quotation: 'إنشاء عرض سعر',
  convert_quotation_to_booking: 'تحويل عرض لحجز',
  get_financial_reports_summary: 'التقارير المالية',
  create_treasury_transfer: 'تحويل خزينة',
};

const QUICK_PROMPTS = [
  'أعطني ملخص الوضع المالي والحجوزات غير المسددة اليوم',
  'أخرج كشف حساب العميل خالد محمد العتيبي',
  'ما هي التنبيهات التشغيلية العاجلة ومواعيد السفر القريبة؟',
  'استعرض قائمة الحجوزات المؤكدة والباقي للتحصيل',
];

export function CompanyWhatsAppAgentPanel({
  settings,
  whatsappLiveConfigured,
  canAdmin,
  onRefresh,
}: CompanyWhatsAppAgentPanelProps) {
  const [agentEnabled, setAgentEnabled] = useState(settings.whatsappAgentEnabled !== false);
  const [adminPhone, setAdminPhone] = useState(settings.whatsappAgentAdminPhone || '');
  const [savingSettings, setSavingSettings] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const [logs, setLogs] = useState<WhatsAppAgentLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [chatHistory, setChatHistory] = useState<WhatsAppAgentChatMessage[]>([]);
  const [sendingChat, setSendingChat] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);

  useEffect(() => {
    setAgentEnabled(settings.whatsappAgentEnabled !== false);
    setAdminPhone(settings.whatsappAgentAdminPhone || '');
  }, [settings.whatsappAgentEnabled, settings.whatsappAgentAdminPhone]);

  const loadAgentLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await apiClient.getWhatsAppAgentLogs(50);
      setLogs(res.logs);
    } catch {
      // handled silently for restricted viewers
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    loadAgentLogs();
  }, [loadAgentLogs]);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/whatsapp/webhook`
      : '/api/whatsapp/webhook';

  async function handleCopyWebhookUrl() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleSaveAgentSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setPanelError(null);
    setPanelNotice(null);
    try {
      await apiClient.updateWhatsAppAgentSettings({
        whatsappAgentEnabled: agentEnabled,
        whatsappAgentAdminPhone: adminPhone.trim() || null,
      });
      setPanelNotice('تم حفظ إعدادات وكيل واتساب الشركة وتحديث قائمة الأرقام المصرح لها.');
      await onRefresh();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الوكيل');
    } finally {
      setSavingSettings(false);
    }
  }

  async function submitChatMessage(rawText?: string) {
    const text = (rawText ?? chatInput).trim();
    if (!text || sendingChat) return;

    setPanelError(null);
    setPanelNotice(null);
    setSendingChat(true);

    const nextUserMsg: WhatsAppAgentChatMessage = {
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    const priorHistory = chatHistory;
    setChatHistory([...priorHistory, nextUserMsg]);
    if (!rawText) setChatInput('');

    try {
      const res = await apiClient.sendWhatsAppAgentChat({
        message: text,
        history: priorHistory,
      });
      setChatHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.reply,
          toolsExecuted: res.toolsExecuted,
          timestamp: new Date().toISOString(),
        },
      ]);
      await loadAgentLogs();
      if (res.mutatedData) {
        await onRefresh();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر الاتصال بوكيل العمليات الذكي';
      setPanelError(msg);
      setChatHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `تعذر إتمام الطلب: ${msg}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSendingChat(false);
    }
  }

  return (
    <section
      aria-labelledby="company-wa-agent-heading"
      className="bg-white border border-slate-200 rounded-lg p-5 space-y-6"
    >
      {/* Header & Readiness Summary */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="flex items-start gap-2.5">
          <Bot className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="company-wa-agent-heading" className="text-base font-bold text-slate-900">
                وكيل العمليات الذكي عبر واتساب (خاص بموظفي الشركة فقط)
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  agentEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {agentEnabled ? 'مفعل للشركة' : 'متوقف'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              يرد وينفذ العمليات الحقيقية في النظام (تسجيل دفعات، سندات قبض/صرف، كشوف حسابات، استعلام حجوزات، مصروفات، وعروض أسعار)
              حصراً عند استلام رسالة من رقم واتساب مسجل ضمن الموظفين أو رقم المدير العام، مع رفض أي رقم خارجي أو عميل.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span>
            محرك الذكاء:{' '}
            <strong className={settings.whatsappAgentAiConfigured ? 'text-emerald-700' : 'text-amber-700'}>
              {settings.whatsappAgentAiConfigured ? 'جاهز' : 'بانتظار GEMINI_API_KEY'}
            </strong>
          </span>
          <span className="text-slate-300">·</span>
          <span>
            أمان Webhook:{' '}
            <strong className={settings.whatsappAgentWebhookConfigured ? 'text-emerald-700' : 'text-amber-700'}>
              {settings.whatsappAgentWebhookConfigured ? 'مضبوط' : 'غير مضبوط في البيئة'}
            </strong>
          </span>
          <span className="text-slate-300">·</span>
          <span>
            الرد التلقائي واتساب:{' '}
            <strong className={whatsappLiveConfigured ? 'text-emerald-700' : 'text-slate-700'}>
              {whatsappLiveConfigured ? 'متصل Meta API' : 'محاكاة محلية'}
            </strong>
          </span>
        </div>
      </div>

      {panelNotice && (
        <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-2.5">
          {panelNotice}
        </div>
      )}
      {panelError && (
        <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {panelError}
        </div>
      )}

      {/* Configuration & Internal Chat Console */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Settings + Security Allowlist Info */}
        <form
          onSubmit={handleSaveAgentSettings}
          className="xl:col-span-5 bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <h4 className="text-sm font-bold text-slate-900">إعدادات التصريح والربط الآمن</h4>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={agentEnabled}
              onChange={(e) => setAgentEnabled(e.target.checked)}
              disabled={!canAdmin}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>تفعيل استقبال وتنفيذ الأوامر الواردة من أرقام الشركة عبر واتساب</span>
          </label>

          <div>
            <label htmlFor="wa-agent-admin-phone" className="block text-xs font-medium text-slate-700 mb-1">
              رقم واتساب المدير العام (بصلاحية كاملة ADMIN)
            </label>
            <input
              id="wa-agent-admin-phone"
              type="text"
              value={adminPhone}
              onChange={(e) => setAdminPhone(e.target.value)}
              disabled={!canAdmin}
              placeholder="+966501234567"
              dir="ltr"
              className="w-full px-3 py-2 text-sm font-mono text-left bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              لربط أرقام الموظفين والمحاسبين الآخرين، أضف رقم واتساب لكل موظف من تبويب <strong>الموظفون والتدقيق</strong>.
            </p>
          </div>

          <div>
            <div className="block text-xs font-medium text-slate-700 mb-1">رابط Webhook لـ Meta Cloud API</div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                value={webhookUrl}
                dir="ltr"
                aria-label="رابط Webhook للواتساب"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono text-left bg-white border border-slate-300 rounded-lg text-slate-700"
              />
              <button
                type="button"
                onClick={handleCopyWebhookUrl}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedWebhook ? 'تم' : 'نسخ'}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              يتم التحقق تلقائياً من توقيع Meta (<span className="font-mono" dir="ltr">X-Hub-Signature-256</span>) ومطابقة رقم المرسل مع قائمة الموظفين النشطين فقط.
            </p>
          </div>

          {canAdmin && (
            <button
              type="submit"
              disabled={savingSettings}
              className="w-full py-2 px-4 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {savingSettings ? 'جاري الحفظ...' : 'حفظ إعدادات وكيل الشركة'}
            </button>
          )}
        </form>

        {/* Internal ERP Console for Company Operations Agent */}
        <div className="xl:col-span-7 border border-slate-200 rounded-lg flex flex-col bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">غرفة الأوامر الذكية المباشرة (داخل النظام)</h4>
                <p className="text-[11px] text-slate-500">
                  أرسل أي أمر محاسبي أو تشغيلي مباشرة بنفس صلاحيات حسابك الحالي ({settings.currencyCode})
                </p>
              </div>
            </div>
            {chatHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setChatHistory([])}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-600 hover:text-red-700 bg-white border border-slate-200 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>مسح المحادثة</span>
              </button>
            )}
          </div>

          {/* Quick prompts */}
          <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/40 flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={sendingChat}
                onClick={() => submitChatMessage(q)}
                className="text-[11px] text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md px-2.5 py-1 text-right cursor-pointer disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Conversation body */}
          <div className="p-4 space-y-3 h-72 overflow-y-auto bg-slate-50/30">
            {chatHistory.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-500 space-y-1.5">
                <Bot className="w-7 h-7 text-slate-300" />
                <p className="font-semibold text-slate-700">وكيل العمليات جاهز لتنفيذ أوامر الشركة</p>
                <p className="max-w-md">
                  مثال: «سجل دفعة 1000 على حجز رقم BK-0001 من البنك»، «استخرج كشف حساب العميل خالد العتيبي»، أو «سجل مصروف إيجار 1500 من الصندوق».
                </p>
              </div>
            ) : (
              chatHistory.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white border border-slate-200 text-slate-800'
                    }`}
                  >
                    {msg.text}
                  </div>
                  {msg.role === 'assistant' && msg.toolsExecuted && msg.toolsExecuted.length > 0 && (
                    <div className="mt-1 text-[11px] text-slate-500">
                      الأدوات المنفذة:{' '}
                      <span className="font-medium text-teal-800">
                        {msg.toolsExecuted.map((t) => TOOL_LABELS_AR[t] || t).join(' · ')}
                      </span>
                    </div>
                  )}
                </div>
              ))
            )}
            {sendingChat && (
              <div className="flex justify-end">
                <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2 text-xs text-slate-500">
                  جاري تنفيذ الطلب عبر الوكيل الذكي...
                </div>
              </div>
            )}
          </div>

          {/* Input form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitChatMessage();
            }}
            className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              disabled={sendingChat}
              placeholder="اكتب أمرك هنا (مثال: سجل دفعة 500 على حجز BK-0001 أو أعطني كشف حساب...)"
              className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
            <button
              type="submit"
              disabled={sendingChat || !chatInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>تنفيذ</span>
            </button>
          </form>
        </div>
      </div>

      {/* WhatsApp Agent Audit/Activity Logs */}
      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-teal-700" />
            <h4 className="text-sm font-bold text-slate-900">
              سجل أوامر الوكيل والمحاولات الواردة ({logs.length})
            </h4>
          </div>
          <button
            type="button"
            onClick={loadAgentLogs}
            disabled={loadingLogs}
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            لا توجد أوامر مسجلة للوكيل الذكي حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-3 py-2.5">الوقت</th>
                  <th className="text-right font-semibold px-3 py-2.5">القناة</th>
                  <th className="text-right font-semibold px-3 py-2.5">المرسل / الموظف</th>
                  <th className="text-right font-semibold px-3 py-2.5">الأمر المطلوب</th>
                  <th className="text-right font-semibold px-3 py-2.5">العمليات المنفذة</th>
                  <th className="text-right font-semibold px-3 py-2.5">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-mono text-slate-500 whitespace-nowrap text-right" dir="ltr">
                      {log.createdAt.slice(0, 16)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                      {log.channel === 'WEBHOOK' ? 'واتساب' : 'لوحة النظام'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {log.matchedUserName || 'مرسل غير مصرح'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 text-right" dir="ltr">
                        {log.senderPhone}
                        {log.matchedRole ? ` · ${log.matchedRole}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 max-w-xs truncate" title={log.userMessage}>
                      {log.userMessage}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 max-w-xs">
                      {log.toolsExecuted.length > 0
                        ? log.toolsExecuted.map((t) => TOOL_LABELS_AR[t] || t).join('، ')
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">
                      {log.status === 'SUCCESS' ? (
                        <span className="text-emerald-700">تم التنفيذ</span>
                      ) : log.status === 'UNAUTHORIZED' ? (
                        <span className="text-amber-700">مرفوض (غير مصرح)</span>
                      ) : (
                        <span className="text-red-700">خطأ</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
