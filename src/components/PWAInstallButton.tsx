import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  label?: string;
}

export function PWAInstallButton({ compact = false, label = 'تثبيت التطبيق على الهاتف' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'min-h-[40px] px-3 py-1.5 text-xs' : 'min-h-[44px] px-4 py-2 text-sm'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'min-h-[40px] px-3 py-1.5 text-xs' : 'min-h-[44px] px-4 py-2 text-sm'
        }`}
      >
        <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
        <span>{isIOS ? 'تثبيت على آيفون' : 'تثبيت على الشاشة الرئيسية'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">تثبيت التطبيق على هاتفك</h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="إغلاق"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-sm text-slate-700 space-y-2.5 leading-relaxed list-decimal pr-5">
                <li>
                  افتح هذا الرابط في متصفح <strong>Safari</strong> واضغط زر <strong>المشاركة</strong>{' '}
                  <Share className="w-3.5 h-3.5 inline text-teal-700" /> في شريط المتصفح.
                </li>
                <li>
                  اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                </li>
                <li>اضغط <strong>إضافة</strong> لتظهر أيقونة التطبيق مباشرة على شاشة هاتفك.</li>
              </ol>
            ) : (
              <ol className="text-sm text-slate-700 space-y-2.5 leading-relaxed list-decimal pr-5">
                <li>افتح قائمة المتصفح (النقاط الثلاث أعلى الشاشة في Chrome).</li>
                <li>
                  اختر <strong>تثبيت التطبيق (Install app)</strong> أو{' '}
                  <strong>الإضافة إلى الشاشة الرئيسية</strong>.
                </li>
                <li>سيظهر التطبيق كأيقونة مستقلة تفتح حسابك مباشرةً.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
            >
              حسناً، فهمت
            </button>
          </div>
        </div>
      )}
    </>
  );
}
