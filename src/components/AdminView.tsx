import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, History, Lock, ShieldCheck, SlidersHorizontal, UserPlus, X } from 'lucide-react';
import { apiClient } from '../api/client';
import { ApprovalsPanel } from './ApprovalsPanel';
import { UiCustomizationPanel } from './UiCustomizationPanel';
import type { AppSettings, AuditLogEntry, UiPreferences, User, UserRole } from '../core/types';

interface AdminViewProps {
  currentUserRole: UserRole;
  users: User[];
  settings: AppSettings;
  onRefreshUsers: () => Promise<void>;
  uiPreferences?: UiPreferences;
  onSaveUiPreferences?: (patch: Partial<UiPreferences>) => Promise<void>;
  onOpenPrintStudio?: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'مدير عام (كامل الصلاحيات)',
  ACCOUNTANT: 'محاسب مالي',
  AGENT: 'موظف حجوزات ومبيعات',
  VIEWER: 'مشاهد تقارير فقط',
};

const ACTION_LABELS: Record<string, string> = {
  CREATE_BOOKING: 'إنشاء حجز',
  UPDATE_BOOKING: 'تعديل حجز',
  CONFIRM_BOOKING: 'اعتماد حجز',
  COMPLETE_BOOKING: 'إتمام رحلة',
  CANCEL_BOOKING: 'إلغاء / غرامة حجز',
  ADD_ATTACHMENT: 'رفع مرفق حجز',
  DELETE_ATTACHMENT: 'حذف مرفق حجز',
  ISSUE_BOOKING_INVOICE: 'إصدار فاتورة ضريبية لحجز',
  CREATE_INVOICE: 'إصدار فاتورة',
  CANCEL_INVOICE: 'إلغاء فاتورة',
  UPDATE_PARTY: 'تعديل عميل / مورد',
  CREATE_RECEIPT_VOUCHER: 'سند قبض',
  CREATE_PAYMENT_VOUCHER: 'سند صرف',
  CREATE_MANUAL_JOURNAL: 'قيد يدوي',
  REVERSE_JOURNAL: 'عكس قيد',
  CREATE_USER: 'إضافة موظف',
  UPDATE_USER: 'تعديل بيانات موظف',
  RESET_USER_PASSWORD: 'تغيير كلمة مرور موظف',
  ACTIVATE_USER: 'تفعيل موظف',
  DEACTIVATE_USER: 'تعطيل موظف',
  UPDATE_FISCAL_LOCK: 'تحديث قفل الفترة المالية',
  QUEUE_TRAVEL_REMINDERS: 'جدولة تذكيرات السفر',
  QUEUE_ALERT_WHATSAPP: 'إرسال تنبيه واتساب فوري',
  QUEUE_INVOICE_OVERDUE_WHATSAPP: 'جدولة تذكير واتساب لفاتورة متأخرة',
  AUTO_SCHEDULE_TRAVEL_REMINDERS: 'جدولة تلقائية لتذكيرات السفر',
  AUTO_DISPATCH_TRAVEL_REMINDERS: 'إرسال تلقائي لتذكيرات السفر',
  UPDATE_SCHEDULER_SETTINGS: 'تحديث إعدادات الجدولة',
  BACKUP_DATABASE: 'نسخ احتياطي',
  AUTO_BACKUP_DATABASE: 'نسخ احتياطي تلقائي مجدول',
  CREATE_QUOTATION: 'إنشاء عرض سعر',
  UPDATE_QUOTATION_STATUS: 'تحديث حالة عرض سعر',
  CONVERT_QUOTATION: 'تحويل عرض سعر لحجز مؤكد',
  CREATE_PACKAGE_TEMPLATE: 'حفظ قالب باقة سياحية',
  DELETE_PACKAGE_TEMPLATE: 'حذف قالب باقة',
  UPDATE_VISA_STAGE: 'تحديث مرحلة تأشيرة',
  QUEUE_ITINERARY_WHATSAPP: 'إرسال برنامج الرحلة بالواتساب',
  ISSUE_BOOKING_CREDIT_NOTE: 'إصدار إشعار دائن / استرداد',
  CREATE_OPERATING_EXPENSE: 'تسجيل مصروف تشغيلي',
  CREATE_COMMISSION_PAYOUT: 'صرف عمولة موظف',
  BANK_RECONCILE: 'مطابقة تسوية بنكية',
  UPSERT_SALES_TARGET: 'تحديث هدف مبيعات شهري',
  UPDATE_PRIVACY_SETTINGS: 'تحديث خصوصية الموظفين',
  UPDATE_BACKUP_SETTINGS: 'تحديث إعدادات النسخ التلقائي',
  CREATE_SUPPLIER_REFUND: 'فتح مطالبة استرجاع مورد',
  UPDATE_SUPPLIER_REFUND: 'تحديث حالة مطالبة المورد',
  SETTLE_SUPPLIER_REFUND: 'تسوية وترحيل استرجاع مورد',
  CREATE_GROUP_TOUR: 'إنشاء رحلة جماعية',
  UPDATE_GROUP_TOUR: 'تحديث حالة رحلة جماعية',
  ASSIGN_GROUP_ROOM: 'تسكين حجز بغرفة رحلة جماعية',
  CREATE_APPROVAL_REQUEST: 'رفع طلب موافقة إدارية',
  APPROVE_REQUEST: 'اعتماد وتنفيذ طلب موافقة',
  REJECT_REQUEST: 'رفض طلب موافقة',
  GENERATE_PORTAL_TOKEN: 'توليد رابط متابعة المسافر',
  REVOKE_PORTAL_TOKEN: 'تعطيل رابط متابعة المسافر',
  TOGGLE_ATTACHMENT_VISIBILITY: 'تعديل ظهور مرفق للعميل',
  CHANGE_OWN_PASSWORD: 'تغيير كلمة المرور الشخصية',
  VAT_SETTLE: 'تسوية وترحيل ضريبة القيمة المضافة',
  YEAR_END_CLOSE: 'إقفال السنة المالية وترحيل الأرباح',
  CREATE_TREASURY_TRANSFER: 'تحويل بين الصناديق والبنوك',
  CREATE_BSP_TICKET: 'تسجيل تذكرة IATA / BSP',
  UPDATE_BSP_TICKET_STATUS: 'تحديث حالة تذكرة BSP',
  SETTLE_BSP_TICKETS: 'تسوية دورة تذاكر BSP',
  CREATE_RECURRING_EXPENSE: 'إضافة مصروف دوري متكرر',
  GENERATE_RECURRING_EXPENSE: 'توليد وترحيل مصروف دوري',
  TOGGLE_RECURRING_EXPENSE: 'تفعيل/إيقاف مصروف دوري',
  CREATE_STAFF_CUSTODY: 'صرف عهدة موظف / مرشد',
  SETTLE_STAFF_CUSTODY: 'تصفية عهدة موظف',
  RESTORE_DATABASE: 'استعادة نسخة احتياطية لقاعدة البيانات',
  UPDATE_UI_BRANDING_SETTINGS: 'تحديث الهوية البصرية وإعدادات الواجهة والطباعة',
  WHATSAPP_AGENT_ACTION: 'أمر منفذ عبر وكيل الواتساب الذكي',
  WHATSAPP_AGENT_UNAUTHORIZED: 'محاولة غير مصرح بها لوكيل الواتساب',
  UPDATE_WHATSAPP_AGENT_SETTINGS: 'تحديث إعدادات وكيل واتساب الشركة',
};

export function AdminView({
  currentUserRole,
  users,
  settings,
  onRefreshUsers,
  uiPreferences,
  onSaveUiPreferences,
  onOpenPrintStudio,
}: AdminViewProps) {
  const isAdmin = currentUserRole === 'ADMIN';
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<UserRole>('AGENT');
  const [commissionPercent, setCommissionPercent] = useState('15');
  const [whatsappPhoneE164, setWhatsappPhoneE164] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [fiscalLockInput, setFiscalLockInput] = useState(settings.fiscalLockDate || '');
  const [savingLock, setSavingLock] = useState(false);
  const [hideCostForAgents, setHideCostForAgents] = useState(Boolean(settings.hideCostAndProfitForAgents));
  const [restrictOwnBookings, setRestrictOwnBookings] = useState(Boolean(settings.restrictAgentToOwnBookings));
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  const [highExpenseMajor, setHighExpenseMajor] = useState(() =>
    String((settings.highExpenseApprovalMinor ?? 200000) / 100)
  );
  const [maxDiscountPct, setMaxDiscountPct] = useState(() =>
    String(settings.maxAgentDiscountPercent ?? 15)
  );
  const [requireCancelApproval, setRequireCancelApproval] = useState(() =>
    settings.requireApprovalForPostedCancel !== false
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('AGENT');
  const [editCommission, setEditCommission] = useState('0');
  const [editWhatsappPhone, setEditWhatsappPhone] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [savingEditUser, setSavingEditUser] = useState(false);

  const [yearEndDate, setYearEndDate] = useState(() => `${new Date().getFullYear() - 1}-12-31`);
  const [showYearEndModal, setShowYearEndModal] = useState(false);
  const [closingYearEnd, setClosingYearEnd] = useState(false);

  useEffect(() => {
    setFiscalLockInput(settings.fiscalLockDate || '');
    setHideCostForAgents(Boolean(settings.hideCostAndProfitForAgents));
    setRestrictOwnBookings(Boolean(settings.restrictAgentToOwnBookings));
    setHighExpenseMajor(String((settings.highExpenseApprovalMinor ?? 200000) / 100));
    setMaxDiscountPct(String(settings.maxAgentDiscountPercent ?? 15));
    setRequireCancelApproval(settings.requireApprovalForPostedCancel !== false);
  }, [
    settings.fiscalLockDate,
    settings.hideCostAndProfitForAgents,
    settings.restrictAgentToOwnBookings,
    settings.highExpenseApprovalMinor,
    settings.maxAgentDiscountPercent,
    settings.requireApprovalForPostedCancel,
  ]);

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await apiClient.getAuditLogs(100);
      setLogs(res.logs);
    } catch {
      // handled silently if unauthorized
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await apiClient.createUser({
        username: username.trim(),
        fullName: fullName.trim(),
        role,
        password,
        commissionPercent: Number(commissionPercent || '0'),
        whatsappPhoneE164: whatsappPhoneE164.trim() || null,
      });
      setUsername('');
      setFullName('');
      setPassword('');
      setCommissionPercent('15');
      setWhatsappPhoneE164('');
      setNotice('تم إنشاء حساب الموظف وتفعيله بنجاح.');
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة الموظف');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleUser(id: number) {
    setError(null);
    setNotice(null);
    try {
      await apiClient.toggleUserActive(id);
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الحساب');
    }
  }

  function handleOpenEditUser(u: User) {
    setEditingUser(u);
    setEditFullName(u.fullName);
    setEditRole(u.role);
    setEditCommission(String(u.commissionPercent));
    setEditWhatsappPhone(u.whatsappPhoneE164 || '');
    setEditNewPassword('');
    setError(null);
    setNotice(null);
  }

  async function handleSaveEditUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setError(null);
    setNotice(null);
    setSavingEditUser(true);
    try {
      const payload: {
        fullName?: string;
        role?: UserRole;
        commissionPercent?: number;
        whatsappPhoneE164?: string | null;
        newPassword?: string;
      } = {
        fullName: editFullName.trim(),
        role: editRole,
        commissionPercent: Number(editCommission || '0'),
        whatsappPhoneE164: editWhatsappPhone.trim() || null,
      };
      if (editNewPassword.trim()) {
        payload.newPassword = editNewPassword.trim();
      }
      await apiClient.updateUser(editingUser.id, payload);
      setEditingUser(null);
      setNotice(`تم تحديث بيانات الموظف "${editFullName.trim()}" بنجاح.`);
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث بيانات الموظف');
    } finally {
      setSavingEditUser(false);
    }
  }

  async function handleSaveFiscalLock(targetDate: string | null) {
    setError(null);
    setNotice(null);
    setSavingLock(true);
    try {
      await apiClient.updateSettings({ fiscalLockDate: targetDate });
      setFiscalLockInput(targetDate || '');
      setNotice(
        targetDate
          ? `تم تفعيل قفل الفترة المالية حتى تاريخ ${targetDate} (يمنع ترحيل أو عكس القيود قبل هذا التاريخ).`
          : 'تم إلغاء قفل الفترة المالية بنجاح.'
      );
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث قفل الفترة المالية');
    } finally {
      setSavingLock(false);
    }
  }

  async function handleSavePrivacySettings(nextHideCost: boolean, nextRestrictOwn: boolean) {
    setError(null);
    setNotice(null);
    setSavingPrivacy(true);
    try {
      await apiClient.updateSettings({
        hideCostAndProfitForAgents: nextHideCost,
        restrictAgentToOwnBookings: nextRestrictOwn,
      });
      setHideCostForAgents(nextHideCost);
      setRestrictOwnBookings(nextRestrictOwn);
      setNotice('تم تحديث سياسات خصوصية وصلاحيات موظفي الحجوزات بنجاح.');
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الخصوصية');
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleSaveApprovalPolicy(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSavingPolicy(true);
    try {
      const highExpenseApprovalMinor = Math.max(0, Math.round(Number(highExpenseMajor || 0) * 100));
      const maxAgentDiscountPercent = Math.max(0, Math.min(100, Number(maxDiscountPct || 0)));
      await apiClient.updateSettings({
        highExpenseApprovalMinor,
        maxAgentDiscountPercent,
        requireApprovalForPostedCancel: requireCancelApproval,
      });
      setNotice('تم حفظ حدود الصلاحيات والموافقات الإدارية بنجاح.');
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ حدود الموافقات');
    } finally {
      setSavingPolicy(false);
    }
  }

  async function handleConfirmYearEndClose() {
    if (!yearEndDate) return;
    setError(null);
    setNotice(null);
    setClosingYearEnd(true);
    try {
      const res = await apiClient.closeFiscalYear(yearEndDate);
      setShowYearEndModal(false);
      setFiscalLockInput(res.lockedUntil);
      setNotice(
        `تم إقفال السنة المالية حتى ${res.lockedUntil} بنجاح وترحيل صافي النتيجة للأرباح المحتجزة (قيد رقم #${res.journalEntryId}).`
      );
      await onRefreshUsers();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ إقفال السنة المالية');
    } finally {
      setClosingYearEnd(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">الموظفون والصلاحيات وسجل التدقيق</h2>
        <p className="text-sm text-slate-500 mt-1">
          إدارة حسابات فريق المبيعات والمحاسبة، تحديد نسب العمولات، ومراقبة كافة العمليات الحساسة
        </p>
      </div>

      {notice && (
        <div className="text-sm text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-3">
          {notice}
        </div>
      )}

      {error && (
        <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      {/* Staff Accounts & Add Form */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {isAdmin && (
          <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-bold text-slate-900">إضافة موظف جديد</h3>
            </div>

            <div>
              <label htmlFor="u-fullname" className="block text-xs font-medium text-slate-700 mb-1">
                الاسم الكامل
              </label>
              <input
                id="u-fullname"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="مثال: سالم القحطاني"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label htmlFor="u-username" className="block text-xs font-medium text-slate-700 mb-1">
                اسم المستخدم (بالإنجليزية)
              </label>
              <input
                id="u-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="salem"
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="u-role" className="block text-xs font-medium text-slate-700 mb-1">
                  الصلاحية / الدور
                </label>
                <select
                  id="u-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="AGENT">موظف حجوزات</option>
                  <option value="ACCOUNTANT">محاسب مالي</option>
                  <option value="ADMIN">مدير عام</option>
                  <option value="VIEWER">مشاهد تقارير</option>
                </select>
              </div>
              <div>
                <label htmlFor="u-comm" className="block text-xs font-medium text-slate-700 mb-1">
                  نسبة العمولة %
                </label>
                <input
                  id="u-comm"
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={commissionPercent}
                  onChange={(e) => setCommissionPercent(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label htmlFor="u-whatsapp" className="block text-xs font-medium text-slate-700 mb-1">
                رقم الواتساب للوكيل الذكي (اختياري)
              </label>
              <input
                id="u-whatsapp"
                type="text"
                value={whatsappPhoneE164}
                onChange={(e) => setWhatsappPhoneE164(e.target.value)}
                placeholder="+966501234567"
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="u-pass" className="block text-xs font-medium text-slate-700 mb-1">
                كلمة المرور (6 أحرف فأكثر)
              </label>
              <input
                id="u-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {saving ? 'جاري الإضافة...' : 'إنشاء حساب الموظف'}
            </button>
          </form>
        )}

        <div className={`${isAdmin ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white border border-slate-200 rounded-lg overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <h3 className="text-base font-bold text-slate-900">فريق العمل المسجل ({users.length})</h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">الموظف</th>
                  <th className="text-right font-semibold px-3 py-3">المستخدم</th>
                  <th className="text-right font-semibold px-3 py-3">الدور</th>
                  <th className="text-right font-semibold px-3 py-3">واتساب الوكيل</th>
                  <th className="text-right font-semibold px-3 py-3">العمولة</th>
                  <th className="text-right font-semibold px-3 py-3">الحالة</th>
                  {isAdmin && <th className="text-left font-semibold px-4 py-3">إجراء</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">{u.fullName}</td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-600 text-right" dir="ltr">
                      {u.username}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700">{ROLE_LABELS[u.role]}</td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-600 text-right whitespace-nowrap" dir="ltr">
                      {u.whatsappPhoneE164 || '—'}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs tabular-nums text-slate-700" dir="ltr">
                      {u.commissionPercent}%
                    </td>
                    <td className={`px-3 py-3 text-xs font-semibold ${u.isActive ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {u.isActive ? 'نشط' : 'معطّل'}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleOpenEditUser(u)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-teal-700 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleUser(u.id)}
                            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                          >
                            {u.isActive ? 'تعطيل' : 'تفعيل'}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Fiscal Period Lock Card */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <Lock className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
              <div>
                <h3 className="text-base font-bold text-slate-900">قفل الفترة المالية (Fiscal Period Lock)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  يمنع ترحيل الفواتير أو السندات أو القيود اليدوية أو عكس أي قيد بتاريخ يساوي أو يسبق تاريخ القفل المحدد
                </p>
              </div>
            </div>
            {settings.fiscalLockDate && (
              <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1 font-mono" dir="ltr">
                مقفل حتى: {settings.fiscalLockDate}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div>
              <label htmlFor="fiscal-lock-date" className="block text-xs font-medium text-slate-700 mb-1">
                تاريخ نهاية الفترة المقفلة
              </label>
              <input
                id="fiscal-lock-date"
                type="date"
                value={fiscalLockInput}
                onChange={(e) => setFiscalLockInput(e.target.value)}
                className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <button
              type="button"
              disabled={savingLock || !fiscalLockInput}
              onClick={() => handleSaveFiscalLock(fiscalLockInput || null)}
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {savingLock ? 'جاري الحفظ...' : 'حفظ تاريخ القفل'}
            </button>
            {settings.fiscalLockDate && (
              <button
                type="button"
                disabled={savingLock}
                onClick={() => handleSaveFiscalLock(null)}
                className="px-4 py-2 text-sm font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
              >
                إزالة القفل
              </button>
            )}
          </div>
        </div>
      )}

      {/* Year-End Fiscal Closing Card */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-1" />
              <div>
                <h3 className="text-base font-bold text-slate-900">إقفال السنة المالية وترحيل الأرباح المحتجزة (Year-End Close)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  يقوم بتصفير حسابات الإيرادات (4xxx) والمصروفات (5xxx) حتى نهاية السنة المختارة وترحيل صافي الربح إلى الأرباح المحتجزة (3201) مع قفل الفترة تلقائياً
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div>
              <label htmlFor="year-end-close-date" className="block text-xs font-medium text-slate-700 mb-1">
                تاريخ نهاية السنة المالية
              </label>
              <input
                id="year-end-close-date"
                type="date"
                value={yearEndDate}
                onChange={(e) => setYearEndDate(e.target.value)}
                className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <button
              type="button"
              disabled={!yearEndDate || closingYearEnd}
              onClick={() => setShowYearEndModal(true)}
              className="px-4 py-2 text-sm font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              إقفال السنة المالية وترحيل الأرباح
            </button>
          </div>
        </div>
      )}

      {/* Agent Privacy & Data Access Controls */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
            <div>
              <h3 className="text-base font-bold text-slate-900">سياسات خصوصية موظفي الحجوزات والبيانات المالية</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                تحكم في ما يراه موظف المبيعات (AGENT) داخل النظام حمايةً لهوامش الربح وتفاصيل الموردين
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={hideCostForAgents}
                disabled={savingPrivacy}
                onChange={(e) => handleSavePrivacySettings(e.target.checked, restrictOwnBookings)}
                className="mt-0.5 rounded border-slate-300 text-teal-700"
              />
              <div>
                <div className="text-xs font-bold text-slate-900">إخفاء تكلفة المورد وصافي الربح عن موظفي الحجوزات</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  يرى الموظف سعر البيع للعميل فقط وتُحجب عنه التكلفة والربح والهوامش على مستوى الخادم والواجهة
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={restrictOwnBookings}
                disabled={savingPrivacy}
                onChange={(e) => handleSavePrivacySettings(hideCostForAgents, e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-700"
              />
              <div>
                <div className="text-xs font-bold text-slate-900">حصر اطلاع الموظف على حجوزاته وعروضه فقط</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  يمنع الموظف من عرض ملفات حجوزات الزملاء الآخرين داخل جدول الحجوزات
                </div>
              </div>
            </label>
          </div>
        </div>
      )}

      {/* Approvals Thresholds & Live Approvals Queue */}
      {isAdmin && (
        <form onSubmit={handleSaveApprovalPolicy} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start gap-2">
            <SlidersHorizontal className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
            <div>
              <h3 className="text-base font-bold text-slate-900">سقوف الصلاحيات وسلسلة الموافقات الإدارية</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                أي عملية تتجاوز الحدود التالية من المحاسب أو الموظف تتحول تلقائياً لطلب موافقة بانتظار اعتماد المدير العام
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="pol-opex" className="block text-xs font-medium text-slate-700 mb-1">
                سقف المصروف التشغيلي الفوري ({settings.currencyCode})
              </label>
              <input
                id="pol-opex"
                type="number"
                step="1"
                min="0"
                value={highExpenseMajor}
                onChange={(e) => setHighExpenseMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pol-disc" className="block text-xs font-medium text-slate-700 mb-1">
                الحد الأقصى للخصم المباشر بالفواتير (%)
              </label>
              <input
                id="pol-disc"
                type="number"
                step="0.5"
                min="0"
                max="100"
                value={maxDiscountPct}
                onChange={(e) => setMaxDiscountPct(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <label className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={requireCancelApproval}
                onChange={(e) => setRequireCancelApproval(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              <span>إلزام بموافقة المدير عند إلغاء حجز مرحّل أو إشعار دائن</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPolicy}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {savingPolicy ? 'جاري الحفظ...' : 'حفظ حدود الموافقات'}
            </button>
          </div>
        </form>
      )}

      <ApprovalsPanel
        settings={settings}
        isAdmin={isAdmin}
        onRefresh={async () => {
          await onRefreshUsers();
          await loadLogs();
        }}
      />

      {/* Edit User Modal */}
      {editingUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`تعديل الموظف ${editingUser.fullName}`}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                تعديل بيانات الموظف ({editingUser.username})
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="إغلاق نافذة تعديل الموظف"
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditUser} className="space-y-3">
              <div>
                <label htmlFor="eu-fullname" className="block text-xs font-medium text-slate-700 mb-1">
                  الاسم الكامل
                </label>
                <input
                  id="eu-fullname"
                  type="text"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="eu-role" className="block text-xs font-medium text-slate-700 mb-1">
                    الدور / الصلاحية
                  </label>
                  <select
                    id="eu-role"
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="AGENT">موظف حجوزات</option>
                    <option value="ACCOUNTANT">محاسب مالي</option>
                    <option value="ADMIN">مدير عام</option>
                    <option value="VIEWER">مشاهد تقارير</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="eu-comm" className="block text-xs font-medium text-slate-700 mb-1">
                    نسبة العمولة %
                  </label>
                  <input
                    id="eu-comm"
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    value={editCommission}
                    onChange={(e) => setEditCommission(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="eu-whatsapp" className="block text-xs font-medium text-slate-700 mb-1">
                  رقم الواتساب لوكيل الشركة الذكي (E.164)
                </label>
                <input
                  id="eu-whatsapp"
                  type="text"
                  value={editWhatsappPhone}
                  onChange={(e) => setEditWhatsappPhone(e.target.value)}
                  placeholder="+966501234567"
                  dir="ltr"
                  className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="eu-pass" className="block text-xs font-medium text-slate-700 mb-1">
                  كلمة مرور جديدة (اتركه فارغاً للإبقاء على الحالية)
                </label>
                <input
                  id="eu-pass"
                  type="password"
                  value={editNewPassword}
                  onChange={(e) => setEditNewPassword(e.target.value)}
                  placeholder="6 أحرف فأكثر عند التغيير"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingEditUser}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {savingEditUser ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Year-End Close Confirmation Modal */}
      {showYearEndModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد إقفال السنة المالية"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">تأكيد إقفال السنة المالية</h3>
              <button
                type="button"
                onClick={() => setShowYearEndModal(false)}
                disabled={closingYearEnd}
                aria-label="إغلاق"
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              سيتم إنشاء قيد إقفال محاسبي بتاريخ <strong className="font-mono" dir="ltr">{yearEndDate}</strong> لإغلاق كافة أرصدة الإيرادات والمصروفات وترحيل صافي الربح أو الخسارة إلى حساب الأرباح المحتجزة (3201)، ثم قفل الفترة المالية حتى هذا التاريخ.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowYearEndModal(false)}
                disabled={closingYearEnd}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmYearEndClose}
                disabled={closingYearEnd}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {closingYearEnd ? 'جاري الإقفال...' : 'تأكيد الإقفال والترحيل'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* UI Customization & Company Branding Panel */}
      {uiPreferences && onSaveUiPreferences && (
        <UiCustomizationPanel
          preferences={uiPreferences}
          onSavePreferences={onSaveUiPreferences}
          settings={settings}
          canEditBranding={isAdmin}
          onRefreshSettings={async () => {
            await onRefreshUsers();
            await loadLogs();
          }}
          userRole={currentUserRole}
          onOpenPrintStudio={onOpenPrintStudio}
        />
      )}

      {/* Audit Log Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-teal-700" />
            <h3 className="text-base font-bold text-slate-900">سجل التدقيق والعمليات (Audit Log)</h3>
          </div>
          <button
            type="button"
            onClick={loadLogs}
            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            تحديث السجل
          </button>
        </div>

        {loadingLogs && logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">جاري تحميل سجل التدقيق...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">لا توجد عمليات مسجلة بعد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">التاريخ والوقت</th>
                  <th className="text-right font-semibold px-3 py-3">المنفذ</th>
                  <th className="text-right font-semibold px-3 py-3">الإجراء</th>
                  <th className="text-right font-semibold px-4 py-3">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap text-right" dir="ltr">
                      {log.createdAt}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-semibold text-slate-800 whitespace-nowrap">
                      {log.actorName || 'المدير العام'}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-medium text-teal-800 whitespace-nowrap">
                      {ACTION_LABELS[log.action] || log.action}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
