import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Landmark, Upload } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, toMinorUnits } from '../core/accounting';
import { matchBankStatementToBookLines, parseBankStatementCsv } from '../core/analytics';
import type { Account, AppSettings, BankCsvMatchCandidate, BankReconciliationSummary } from '../core/types';

interface BankReconciliationPanelProps {
  accounts: Account[];
  settings: AppSettings;
}

export function BankReconciliationPanel({ accounts, settings }: BankReconciliationPanelProps) {
  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'ASSET' && a.code.startsWith('110'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const [selectedCode, setSelectedCode] = useState(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [statementBalanceInput, setStatementBalanceInput] = useState('');
  const [statementRefInput, setStatementRefInput] = useState('');
  const [summary, setSummary] = useState<BankReconciliationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyLineId, setBusyLineId] = useState<number | null>(null);
  const [csvText, setCsvText] = useState('');
  const [csvCandidates, setCsvCandidates] = useState<BankCsvMatchCandidate[] | null>(null);
  const [selectedMatchIds, setSelectedMatchIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReconciliation = useCallback(async (code: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getBankReconciliation(code);
      setSummary(res.reconciliation);
      setCsvCandidates(null);
      setSelectedMatchIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات التسوية البنكية');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReconciliation(selectedCode);
  }, [selectedCode, loadReconciliation]);

  async function handleToggleLine(journalLineId: number, currentlyReconciled: boolean) {
    setBusyLineId(journalLineId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.toggleBankReconciliation({
        journalLineId,
        reconciled: !currentlyReconciled,
        statementDate: new Date().toISOString().slice(0, 10),
        statementRef: statementRefInput.trim() || null,
      });
      setSummary(res.reconciliation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة المطابقة');
    } finally {
      setBusyLineId(null);
    }
  }

  function runCsvAutoMatch(rawCsv: string) {
    setCsvText(rawCsv);
    setError(null);
    setNotice(null);
    if (!summary) return;
    const parsed = parseBankStatementCsv(rawCsv);
    if (parsed.length === 0) {
      setCsvCandidates([]);
      setSelectedMatchIds([]);
      setError('لم يتم العثور على صفوف صالحة في ملف كشف البنك (تأكد من وجود أعمدة التاريخ والمبلغ).');
      return;
    }
    const candidates = matchBankStatementToBookLines(parsed, summary.lines);
    setCsvCandidates(candidates);
    setSelectedMatchIds(
      candidates.filter((c) => c.matchedLine !== null).map((c) => c.matchedLine!.journalLineId)
    );
  }

  async function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      runCsvAutoMatch(text);
    } catch {
      setError('تعذر قراءة ملف كشف البنك CSV');
    }
  }

  function handleLoadSampleFromUnreconciled() {
    if (!summary) return;
    const unreconciled = summary.lines.filter((l) => !l.isReconciled).slice(0, 5);
    if (unreconciled.length === 0) {
      setError('جميع حركات هذا الحساب مطابقة بالفعل.');
      return;
    }
    const header = 'date,description,amount,ref';
    const rows = unreconciled.map(
      (l) =>
        `${l.entryDate.slice(0, 10)},"${l.description.replace(/"/g, '""')}",${(l.netChangeMinor / 100).toFixed(2)},${l.entryNumber}`
    );
    runCsvAutoMatch([header, ...rows].join('\n'));
  }

  async function handleConfirmBulkMatch() {
    if (!csvCandidates || selectedMatchIds.length === 0) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const items = csvCandidates
        .filter((c) => c.matchedLine && selectedMatchIds.includes(c.matchedLine.journalLineId))
        .map((c) => ({
          journalLineId: c.matchedLine!.journalLineId,
          statementDate: c.statementRow.dateIso,
          statementRef: c.statementRow.reference || statementRefInput.trim() || 'CSV-AUTO',
        }));
      const res = await apiClient.bulkReconcileBankLines({
        accountCode: selectedCode,
        items,
      });
      setSummary(res.reconciliation);
      setCsvCandidates(null);
      setSelectedMatchIds([]);
      setCsvText('');
      setNotice(`تمت مطابقة واعتماد ${items.length} حركة بنجاح من كشف البنك.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر اعتماد المطابقة الجماعية');
    } finally {
      setBulkBusy(false);
    }
  }

  let statementDiffMinor: number | null = null;
  if (summary && statementBalanceInput.trim()) {
    try {
      const entered = toMinorUnits(statementBalanceInput);
      statementDiffMinor = entered - summary.reconciledBalanceMinor;
    } catch {
      statementDiffMinor = null;
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Landmark className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-base font-bold text-slate-900">التسوية البنكية ومطابقة الصندوق</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                طابق حركات الخزينة والبنك في الدفاتر مع كشف الحساب البنكي الفعلي لاكتشاف أي حركات معلقة أو فوارق
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label htmlFor="rec-acc" className="block text-[11px] text-slate-500 mb-1">الحساب المستهدف</label>
              <select
                id="rec-acc"
                value={selectedCode}
                onChange={(e) => setSelectedCode(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white"
              >
                {cashBankAccounts.map((a) => (
                  <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rec-stmt-bal" className="block text-[11px] text-slate-500 mb-1">
                رصيد كشف البنك الفعلي ({settings.currencyCode})
              </label>
              <input
                id="rec-stmt-bal"
                type="number"
                step="0.01"
                value={statementBalanceInput}
                onChange={(e) => setStatementBalanceInput(e.target.value)}
                placeholder="اختياري للمقارنة"
                className="w-40 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="rec-stmt-ref" className="block text-[11px] text-slate-500 mb-1">مرجع الكشف</label>
              <input
                id="rec-stmt-ref"
                type="text"
                value={statementRefInput}
                onChange={(e) => setStatementRefInput(e.target.value)}
                placeholder="STMT-NOV"
                className="w-32 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>

        {summary && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">الرصيد الدفتري الإجمالي</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1" dir="ltr">
                {formatMoney(summary.bookBalanceMinor, settings.currencyCode)}
              </div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5">
              <div className="text-xs text-emerald-800">الرصيد المطابق ({summary.reconciledCount} حركة)</div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1" dir="ltr">
                {formatMoney(summary.reconciledBalanceMinor, settings.currencyCode)}
              </div>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5">
              <div className="text-xs text-amber-800">فارق الحركات غير المطابقة ({summary.unreconciledCount})</div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-900 mt-1" dir="ltr">
                {formatMoney(summary.unreconciledDeltaMinor, settings.currencyCode)}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">مقارنة برصيد كشف البنك</div>
              <div
                className={`text-lg font-bold font-mono tabular-nums mt-1 ${
                  statementDiffMinor === null
                    ? 'text-slate-400'
                    : statementDiffMinor === 0
                      ? 'text-emerald-700'
                      : 'text-red-700'
                }`}
                dir="ltr"
              >
                {statementDiffMinor === null
                  ? '—'
                  : statementDiffMinor === 0
                    ? 'مطابق 100%'
                    : formatMoney(statementDiffMinor, settings.currencyCode)}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* CSV Bank Statement Auto-Match Importer */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <FileSpreadsheet className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
            <div>
              <h4 className="text-sm font-bold text-slate-900">استيراد كشف البنك (CSV) والمطابقة التلقائية</h4>
              <p className="text-xs text-slate-500">
                ارفع ملف CSV من البنك أو الصق السطور لتتم مطابقة التاريخ والمبلغ آلياً مع قيود الدفاتر قبل الاعتماد النهائي
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>رفع ملف CSV</span>
              <input type="file" accept=".csv,.txt" onChange={handleCsvFileUpload} className="sr-only" />
            </label>
            <button
              type="button"
              onClick={handleLoadSampleFromUnreconciled}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              توليد نموذج تجريبي للمطابقة
            </button>
          </div>
        </div>

        <textarea
          value={csvText}
          onChange={(e) => runCsvAutoMatch(e.target.value)}
          rows={3}
          dir="ltr"
          placeholder="date,description,amount,ref&#10;2026-11-28,Bank Transfer Deposit,1250.00,REF-901"
          className="w-full px-3 py-2 text-xs font-mono text-left border border-slate-300 rounded-lg bg-slate-50/60"
        />

        {csvCandidates && csvCandidates.length > 0 && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                نتائج الفحص التلقائي ({csvCandidates.filter((c) => c.matchedLine).length} متطابق من {csvCandidates.length})
              </span>
              <button
                type="button"
                disabled={bulkBusy || selectedMatchIds.length === 0}
                onClick={handleConfirmBulkMatch}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {bulkBusy ? 'جاري الترحيل...' : `تأكيد المطابقة التلقائية (${selectedMatchIds.length})`}
              </button>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-right font-semibold px-3 py-2">كشف البنك (التاريخ / البيان)</th>
                    <th className="text-left font-semibold px-3 py-2">مبلغ الكشف</th>
                    <th className="text-right font-semibold px-3 py-2">التطابق الدفتري</th>
                    <th className="text-right font-semibold px-3 py-2">درجة الثقة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {csvCandidates.map((cand, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">
                        <span className="font-mono text-slate-600" dir="ltr">{cand.statementRow.dateIso}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="text-slate-900">{cand.statementRow.description}</span>
                      </td>
                      <td className="px-3 py-2 text-left font-mono font-semibold" dir="ltr">
                        {formatMoney(cand.statementRow.amountMinor, settings.currencyCode)}
                      </td>
                      <td className="px-3 py-2">
                        {cand.matchedLine ? (
                          <span className="text-emerald-800 font-medium">
                            <span className="font-mono">{cand.matchedLine.entryNumber}</span> — {cand.matchedLine.description}
                          </span>
                        ) : (
                          <span className="text-slate-400">لم يتم العثور على قيد غير مطابق بنفس المبلغ</span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        {cand.confidence === 'EXACT' && <span className="text-emerald-700">تطابق تام</span>}
                        {cand.confidence === 'DATE_WINDOW' && <span className="text-teal-700">تطابق (±3 أيام)</span>}
                        {cand.confidence === 'AMOUNT_ONLY' && <span className="text-amber-700">تطابق بالمبلغ</span>}
                        {cand.confidence === 'UNMATCHED' && <span className="text-red-700">غير مطابق</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {notice && (
        <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-4 py-2.5">
          {notice}
        </div>
      )}

      {error && (
        <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جاري تحميل الحركات...</div>
        ) : !summary || summary.lines.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">لا توجد حركات مرحلة على هذا الحساب بعد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-4 py-3">مطابقة</th>
                  <th className="text-right font-semibold px-4 py-3">القيد / التاريخ</th>
                  <th className="text-right font-semibold px-4 py-3">البيان</th>
                  <th className="text-left font-semibold px-4 py-3">وارد (مدين)</th>
                  <th className="text-left font-semibold px-4 py-3">صادر (دائن)</th>
                  <th className="text-right font-semibold px-4 py-3">حالة الكشف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.lines.map((line) => (
                  <tr key={line.journalLineId} className={line.isReconciled ? 'bg-emerald-50/30' : 'hover:bg-slate-50/70'}>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={busyLineId === line.journalLineId}
                        onClick={() => handleToggleLine(line.journalLineId, line.isReconciled)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded border cursor-pointer ${
                          line.isReconciled
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{line.isReconciled ? 'مطابق' : 'تأكيد'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{line.entryNumber}</div>
                      <div className="text-slate-500" dir="ltr">{line.entryDate}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-900 font-medium">{line.description}</div>
                      {line.memo && <div className="text-xs text-slate-500">{line.memo}</div>}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums text-emerald-700" dir="ltr">
                      {line.debitMinor > 0 ? formatMoney(line.debitMinor, settings.currencyCode) : '—'}
                    </td>
                    <td className="px-4 py-3 text-left font-mono tabular-nums text-red-700" dir="ltr">
                      {line.creditMinor > 0 ? formatMoney(line.creditMinor, settings.currencyCode) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {line.isReconciled ? (
                        <div>
                          <span className="text-emerald-700 font-semibold">تمت المطابقة</span>
                          {line.statementRef && <span className="font-mono text-slate-500 mr-1.5">({line.statementRef})</span>}
                        </div>
                      ) : (
                        <span className="text-amber-700">بانتظار المطابقة</span>
                      )}
                    </td>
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
