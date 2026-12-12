import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Building2,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Plane,
  Receipt,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import { apiClient, setAuthToken, type AuthStatusResponse } from '../api/client';
import type { AuthUser } from '../core/types';

interface AuthGateProps {
  authStatus: AuthStatusResponse;
  onAuthenticated: (token: string, status: AuthStatusResponse, user: AuthUser) => void;
  onStatusChange: (status: AuthStatusResponse) => void;
}

const ERP_MODULES_PREVIEW = [
  {
    title: 'الحجوزات والرحلات',
    subtitle: 'طيران وفنادق وتأشيرات وPNR',
    icon: Plane,
    tone: 'text-sky-300 bg-sky-500/15 border-sky-400/20',
  },
  {
    title: 'الفواتير الضريبية',
    subtitle: 'إصدار فوري وطباعة A4 وحراري',
    icon: FileText,
    tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/20',
  },
  {
    title: 'السندات والعملاء',
    subtitle: 'قبض وصرف وكشوفات ذمم لحظية',
    icon: Receipt,
    tone: 'text-amber-300 bg-amber-500/15 border-amber-400/20',
  },
  {
    title: 'القيود والمحاسبة',
    subtitle: 'قيد مزدوج آلي ومطابقة بنكية',
    icon: BookOpen,
    tone: 'text-indigo-300 bg-indigo-500/15 border-indigo-400/20',
  },
  {
    title: 'التقارير والتحليلات',
    subtitle: 'أرباح الخدمات والتدفق النقدي',
    icon: BarChart3,
    tone: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/20',
  },
  {
    title: 'بوابة المسافر عن بُعد',
    subtitle: 'تذاكر وحجوزات وتنبيهات واتساب',
    icon: Smartphone,
    tone: 'text-teal-300 bg-teal-500/15 border-teal-400/20',
  },
];

export function AuthGate({ authStatus, onAuthenticated, onStatusChange }: AuthGateProps) {
  const isSetup = !authStatus.configured;
  const [loginMode, setLoginMode] = useState<'admin' | 'staff'>('admin');
  const [companyName, setCompanyName] = useState(authStatus.companyName);
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (!companyName.trim()) {
        setError('يرجى إدخال اسم الشركة أو النشاط التجاري');
        return;
      }
      if (passcode.length < 6) {
        setError('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل');
        return;
      }
      if (passcode !== confirmPasscode) {
        setError('كلمة المرور وتأكيدها غير متطابقين');
        return;
      }
    } else if (loginMode === 'staff') {
      if (!username.trim() || !passcode) {
        setError('يرجى إدخال اسم المستخدم وكلمة المرور');
        return;
      }
    } else if (!passcode) {
      setError('يرجى إدخال كلمة المرور');
      return;
    }

    setSubmitting(true);
    try {
      const res = isSetup
        ? await apiClient.setupAdmin(companyName.trim(), passcode)
        : loginMode === 'staff'
          ? await apiClient.loginWithCredentials(username.trim(), passcode)
          : await apiClient.login(passcode);
      setAuthToken(res.token);
      onAuthenticated(res.token, res.status, res.user);
    } catch (err) {
      if (isSetup) {
        try {
          const fresh = await apiClient.getAuthStatus();
          if (fresh.configured) {
            try {
              const loginRes = await apiClient.login(passcode);
              setAuthToken(loginRes.token);
              onAuthenticated(loginRes.token, loginRes.status, loginRes.user);
              return;
            } catch {
              onStatusChange(fresh);
              setConfirmPasscode('');
              setPasscode('');
              setError('تم إعداد كلمة مرور الإدارة مسبقاً. يرجى تسجيل الدخول بكلمة المرور المعتمدة.');
              return;
            }
          }
        } catch {
          // fall through to standard error
        }
      }
      setError(err instanceof Error ? err.message : 'فشل التحقق');
    } finally {
      setSubmitting(false);
    }
  }

  const resolvedBrandTitle = authStatus.brandTitle?.trim() || 'ميزان للسياحة والمحاسبة';

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 lg:p-10">
      <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Login / Initial Setup Card */}
        <div className="lg:col-span-5 erp-card p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3.5 mb-7">
              {authStatus.logoDataUrl ? (
                <img
                  src={authStatus.logoDataUrl}
                  alt={authStatus.companyName}
                  className="w-14 h-14 rounded-xl object-contain border border-slate-200 bg-white p-1.5 shadow-xs shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-teal-700 text-white flex items-center justify-center shadow-sm shrink-0">
                  {isSetup ? (
                    <ShieldCheck className="w-6 h-6" />
                  ) : loginMode === 'staff' ? (
                    <UserCheck className="w-6 h-6" />
                  ) : (
                    <Lock className="w-6 h-6" />
                  )}
                </div>
              )}
              <div className="min-w-0">
                <h1 className="text-xl font-bold text-slate-900 leading-snug">
                  {isSetup ? 'التهيئة الأولية لبرنامج ميزان' : `تسجيل الدخول — ${resolvedBrandTitle}`}
                </h1>
                <p className="text-sm text-slate-500 mt-0.5 truncate">
                  {isSetup
                    ? 'إعداد كلمة مرور الحماية لقاعدة البيانات المحلية وبوابة الجوال'
                    : authStatus.companyName}
                </p>
                {!isSetup && authStatus.companySlogan && (
                  <p className="text-xs font-medium text-teal-700 mt-0.5 truncate">{authStatus.companySlogan}</p>
                )}
              </div>
            </div>

            {!isSetup && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setLoginMode('admin');
                    setError(null);
                    setPasscode('');
                  }}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg transition-all cursor-pointer min-w-0 ${
                    loginMode === 'admin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  دخول المدير العام
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginMode('staff');
                    setError(null);
                    setPasscode('');
                  }}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg transition-all cursor-pointer min-w-0 ${
                    loginMode === 'staff'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  دخول الموظفين (حساب شخصي)
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {isSetup && (
                <div>
                  <label htmlFor="company-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    اسم الشركة أو المؤسسة
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="company-name"
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="w-full pr-9 pl-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      placeholder="مثال: مؤسسة الأفق التجارية"
                      required
                    />
                  </div>
                </div>
              )}

              {!isSetup && loginMode === 'staff' && (
                <div>
                  <label htmlFor="staff-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    اسم المستخدم للموظف
                  </label>
                  <input
                    id="staff-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 text-sm text-left font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    placeholder="ahmed"
                    required
                  />
                </div>
              )}

              <div>
                <label htmlFor="admin-passcode" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {isSetup
                    ? 'تعيين كلمة مرور المدير (6 أحرف فأكثر)'
                    : loginMode === 'staff'
                      ? 'كلمة مرور الموظف'
                      : 'كلمة مرور الإدارة'}
                </label>
                <div className="relative">
                  <input
                    id="admin-passcode"
                    type={showPasscode ? 'text' : 'password'}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full pr-3.5 pl-10 py-2.5 text-sm text-right border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    placeholder="••••••"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasscode((prev) => !prev)}
                    aria-label={showPasscode ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isSetup && (
                <div>
                  <label htmlFor="confirm-passcode" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    تأكيد كلمة المرور
                  </label>
                  <input
                    id="confirm-passcode"
                    type={showPasscode ? 'text' : 'password'}
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm text-right border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    placeholder="••••••"
                    required
                  />
                </div>
              )}

              {error && (
                <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-xl shadow-xs transition-all cursor-pointer"
              >
                {submitting
                  ? 'جاري التحقق...'
                  : isSetup
                    ? 'حفظ كلمة المرور والدخول للنظام'
                    : 'دخول للنظام المحاسبي'}
              </button>
            </form>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200 text-xs text-slate-500 leading-relaxed space-y-1.5">
            <p>
              تُحفظ كافة البيانات المحاسبية محلياً في قاعدة بيانات SQLite على الجهاز، وتُستخدم كلمة المرور لحماية الجلسة وبوابة التقارير عن بُعد.
            </p>
          </div>
        </div>

        {/* Modern ERP Command Showcase Panel */}
        <div className="hidden lg:flex lg:col-span-7 erp-command-backdrop rounded-2xl p-8 text-white flex-col justify-between border border-slate-800/80 shadow-xl overflow-hidden">
          <div className="space-y-2">
            <div className="text-xs font-medium text-sky-300/90">
              {resolvedBrandTitle} · منصة إدارة السياحة والمحاسبة المتكاملة
            </div>
            <h2 className="text-3xl font-extrabold tracking-tight text-white leading-snug max-w-xl" style={{ textWrap: 'balance' }}>
              سيطر على عمليات وكالتك السياحية والمحاسبية من لوحة واحدة
            </h2>
            <p className="text-sm text-slate-300 max-w-xl leading-relaxed">
              منظومة موحدة تجمع الحجوزات وتذاكر الطيران والتأشيرات مع الفواتير الضريبية والقيود المزدوجة والتقارير التنفيذية لحظة بلحظة.
            </p>
          </div>

          {/* Architectural Cockpit Frame */}
          <div className="my-6 rounded-xl bg-white/[0.04] border border-white/10 p-4 backdrop-blur-xs">
            <div className="flex items-center justify-between pb-3 mb-3.5 border-b border-white/10">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-400/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-300/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/80" />
              </div>
              <span className="text-[11px] font-mono text-slate-300/80" dir="ltr">
                command center
              </span>
            </div>

            <div className="grid grid-cols-2 xl:grid-cols-3 gap-3">
              {ERP_MODULES_PREVIEW.map((mod) => {
                const Icon = mod.icon;
                return (
                  <div
                    key={mod.title}
                    className="rounded-lg bg-slate-900/55 border border-white/10 p-3.5 space-y-2"
                  >
                    <div className={`w-9 h-9 rounded-lg border flex items-center justify-center ${mod.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white">{mod.title}</div>
                      <div className="text-[11px] text-slate-300/80 mt-0.5 leading-snug">{mod.subtitle}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-300/85 pt-2 border-t border-white/10">
            <span>كل بيانات عملك أمامك لحظة بلحظة بدون ورق أو عشوائية</span>
            <span className="font-mono text-sky-300/90" dir="ltr">SQLite · Real-time ERP</span>
          </div>
        </div>
      </div>
    </div>
  );
}
