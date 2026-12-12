import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney } from '../core/accounting';
import type { AppSettings, ApprovalRequest, ApprovalRequestStatus, ApprovalRequestType } from '../core/types';

interface ApprovalsPanelProps {
  settings: AppSettings;
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
}

const REQUEST_TYPE_LABELS: Record<ApprovalRequestType, string> = {
  BOOKING_CANCEL: 'إلغاء حجز مؤكد',
  HIGH_DISCOUNT: 'خصم يتجاوز الصلاحية',
  HIGH_OPEX: 'مصروف تشغيلي يتجاوز الحد',
  CREDIT_NOTE: 'إصدار إشعار دائن / استرداد',
};

const STATUS_META: Record<ApprovalRequestStatus, { label: string; colorClass: string }> = {
  PENDING: { label: 'بانتظار موافقة الإدارة', colorClass: 'text-amber-700' },
  APPROVED: { label: 'تمت الموافقة والتنفيذ', colorClass: 'text-emerald-700' },
  REJECTED: { label: 'مرفوض', colorClass: 'text-red-700' },
};

export function ApprovalsPanel({ settings, isAdmin, onRefresh }: ApprovalsPanelProps) {
  const currency = settings.currencyCode || 'USD';
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.getApprovals();
      setApprovals(res.approvals);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل طلبات الموافقة');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  async function handleReview(id: number, decision: 'APPROVED' | 'REJECTED') {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.reviewApproval(id, {
        decision,
        reviewNotes: decision === 'APPROVED' ? 'اعتماد إداري فوري' : 'رفض الطلب الإداري',
      });
      setApprovals((prev) => prev.map((a) => (a.id === id ? res.approval : a)));
      setNotice(
        decision === 'APPROVED'
          ? `تمت الموافقة على الطلب ${res.approval.requestNumber} وتنفيذ العملية المالية تلقائياً.`
          : `تم رفض الطلب ${res.approval.requestNumber}.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ قرار الموافقة');
    } finally {
      setBusyId(null);
    }
  }

  const pendingCount = approvals.filter((a) => a.status === 'PENDING').length;

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-teal-700" />
          <div>
            <h3 className="text-base font-bold text-slate-900">
              صندوق الموافقات الإدارية (Approvals Queue · {pendingCount} معلّق)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              طلبات الإلغاء، الخصومات الكبيرة، والمصروفات التي تتجاوز سقف الصلاحية وتُنفذ آلياً فور اعتماد المدير العام
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadApprovals}
          className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
        >
          تحديث القائمة
        </button>
      </div>

      {notice && (
        <div className="px-5 py-2.5 text-xs text-teal-900 bg-teal-50 border-b border-teal-200">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="px-5 py-2.5 text-xs text-red-700 bg-red-50 border-b border-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">جاري تحميل طلبات الموافقة...</div>
      ) : approvals.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500">لا توجد طلبات موافقة مسجلة حالياً.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="text-right font-semibold px-4 py-3">الطلب</th>
                <th className="text-right font-semibold px-3 py-3">النوع والسبب</th>
                <th className="text-right font-semibold px-3 py-3">مقدم الطلب</th>
                <th className="text-left font-semibold px-3 py-3">القيمة</th>
                <th className="text-right font-semibold px-3 py-3">الحالة</th>
                {isAdmin && <th className="text-left font-semibold px-4 py-3">قرار المدير</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {approvals.map((req) => {
                const meta = STATUS_META[req.status];
                const isBusy = busyId === req.id;
                return (
                  <tr key={req.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                      <div>{req.requestNumber}</div>
                      <div className="text-[11px] font-normal text-slate-400" dir="ltr">{req.createdAt.slice(0, 16)}</div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="text-xs font-bold text-teal-800">{REQUEST_TYPE_LABELS[req.requestType]}</div>
                      <div className="text-xs text-slate-700 mt-0.5">{req.reason}</div>
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {req.requestedByName}
                    </td>
                    <td className="px-3 py-3 text-left font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap" dir="ltr">
                      {formatMoney(req.amountMinor, currency)}
                    </td>
                    <td className={`px-3 py-3 text-xs font-semibold whitespace-nowrap ${meta.colorClass}`}>
                      <div>{meta.label}</div>
                      {req.reviewedByName && (
                        <div className="text-[11px] font-normal text-slate-500">بواسطة: {req.reviewedByName}</div>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-left whitespace-nowrap">
                        {req.status === 'PENDING' && (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReview(req.id, 'APPROVED')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>موافقة وتنفيذ</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReview(req.id, 'REJECTED')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>رفض</span>
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
