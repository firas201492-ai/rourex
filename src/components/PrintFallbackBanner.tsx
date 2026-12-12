import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Printer, X } from 'lucide-react';
import {
  PRINT_BLOCKED_EVENT,
  downloadPrintableHtmlSnapshot,
  type PrintBlockedDetail,
} from '../core/printHelper';

export function PrintFallbackBanner() {
  const [blockedDetail, setBlockedDetail] = useState<PrintBlockedDetail | null>(null);
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => {
    const onBlocked = (event: Event) => {
      const custom = event as CustomEvent<PrintBlockedDetail>;
      setDownloaded(false);
      setBlockedDetail(custom.detail || { isInIframe: true });
    };
    window.addEventListener(PRINT_BLOCKED_EVENT, onBlocked);
    return () => window.removeEventListener(PRINT_BLOCKED_EVENT, onBlocked);
  }, []);

  if (!blockedDetail) return null;

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '#';

  function handleDownloadSnapshot() {
    const ok = downloadPrintableHtmlSnapshot(blockedDetail || undefined);
    if (ok) {
      setDownloaded(true);
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 inset-x-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:max-w-xl z-[90] no-print"
    >
      <div className="bg-slate-900 text-white border border-slate-700 rounded-xl shadow-2xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-amber-500/20 text-amber-300 shrink-0 mt-0.5">
              <Printer className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold">
                {blockedDetail.isInIframe
                  ? 'نافذة المعاينة المدمجة تمنع أمر الطباعة المباشر'
                  : 'تعذر فتح نافذة الطابعة تلقائياً في هذا المتصفح'}
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {blockedDetail.isInIframe
                  ? 'يعمل النظام حالياً داخل إطار معاينة مقيد يمنع نوافذ الطباعة. يمكنك تحميل المستند جاهزاً للطباعة أو فتح النظام في نافذة متصفح مستقلة.'
                  : 'يمكنك تحميل نسخة المستند الجاهزة للطباعة أو الضغط على Ctrl+P من قائمة المتصفح.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBlockedDetail(null)}
            aria-label="إغلاق التنبيه"
            className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleDownloadSnapshot}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تحميل نسخة للطباعة / PDF</span>
          </button>

          {blockedDetail.isInIframe && (
            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 rounded-lg"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>فتح في تبويب مستقل للطباعة</span>
            </a>
          )}

          {downloaded && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-300 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>تم تنزيل الملف — افتحه وسيبدأ الطباعة تلقائياً</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
