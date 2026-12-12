import React, { useMemo, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney, toMinorUnits } from '../core/accounting';
import { BankReconciliationPanel } from './BankReconciliationPanel';
import type { Account, AccountType, AppSettings, JournalEntry, JournalLineInput } from '../core/types';

interface LedgerViewProps {
  accounts: Account[];
  journals: JournalEntry[];
  settings: AppSettings;
  onRefresh: () => Promise<void>;
}

interface DraftJournalRow {
  uid: string;
  accountId: string;
  debitAmount: string;
  creditAmount: string;
  memo: string;
}

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  ASSET: 'أصول',
  LIABILITY: 'التزامات',
  EQUITY: 'حقوق ملكية',
  REVENUE: 'إيرادات',
  EXPENSE: 'مصروفات',
};

let jeLineCounter = 1;
function createJournalLineRow(defaultAccountId = ''): DraftJournalRow {
  jeLineCounter += 1;
  return {
    uid: `jl-${jeLineCounter}`,
    accountId: defaultAccountId,
    debitAmount: '',
    creditAmount: '',
    memo: '',
  };
}

export function LedgerView({ accounts, journals, settings, onRefresh }: LedgerViewProps) {
  const [tab, setTab] = useState<'journals' | 'reconciliation' | 'accounts'>('journals');

  // Dynamic Multi-Line Manual Journal form
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [journalRows, setJournalRows] = useState<DraftJournalRow[]>(() => [
    createJournalLineRow(accounts[0] ? String(accounts[0].id) : ''),
    createJournalLineRow(accounts[1] ? String(accounts[1].id) : accounts[0] ? String(accounts[0].id) : ''),
  ]);
  const [jError, setJError] = useState<string | null>(null);
  const [jSaving, setJSaving] = useState(false);

  // New account form
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('EXPENSE');
  const [aError, setAError] = useState<string | null>(null);
  const [aSaving, setASaving] = useState(false);

  const liveTotals = useMemo(() => {
    let debitMinor = 0;
    let creditMinor = 0;
    for (const r of journalRows) {
      try {
        debitMinor += r.debitAmount ? toMinorUnits(r.debitAmount) : 0;
        creditMinor += r.creditAmount ? toMinorUnits(r.creditAmount) : 0;
      } catch {
        // ignore invalid intermediate input
      }
    }
    return {
      debitMinor,
      creditMinor,
      balanced: debitMinor > 0 && debitMinor === creditMinor,
    };
  }, [journalRows]);

  function updateRow(uid: string, patch: Partial<DraftJournalRow>) {
    setJournalRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  }

  function addJournalRow() {
    setJournalRows((prev) => [...prev, createJournalLineRow(accounts[0] ? String(accounts[0].id) : '')]);
  }

  function removeJournalRow(uid: string) {
    setJournalRows((prev) => (prev.length <= 2 ? prev : prev.filter((r) => r.uid !== uid)));
  }

  async function handleCreateManualJournal(e: React.FormEvent) {
    e.preventDefault();
    setJError(null);
    setJSaving(true);
    try {
      const parsedLines: JournalLineInput[] = [];
      for (const row of journalRows) {
        if (!row.accountId) throw new Error('يرجى اختيار الحساب لكل سطر في القيد');
        const debitMinor = row.debitAmount ? toMinorUnits(row.debitAmount) : 0;
        const creditMinor = row.creditAmount ? toMinorUnits(row.creditAmount) : 0;
        if (debitMinor === 0 && creditMinor === 0) continue;
        if (debitMinor > 0 && creditMinor > 0) {
          throw new Error('لا يمكن إدخال مبلغ في عمودي المدين والدائن لنفس السطر');
        }
        parsedLines.push({
          accountId: Number(row.accountId),
          debitMinor,
          creditMinor,
          memo: row.memo.trim() || description.trim(),
        });
      }
      if (parsedLines.length < 2) throw new Error('يجب أن يحتوي القيد على سطرين بقيم صالحة على الأقل');
      const totalDebit = parsedLines.reduce((s, l) => s + l.debitMinor, 0);
      const totalCredit = parsedLines.reduce((s, l) => s + l.creditMinor, 0);
      if (totalDebit !== totalCredit || totalDebit <= 0) {
        throw new Error('القيد غير متوازن: يجب أن يساوي إجمالي المدين إجمالي الدائن');
      }

      await apiClient.createJournal({
        entryDate,
        description: description.trim(),
        lines: parsedLines,
      });
      setDescription('');
      setJournalRows([
        createJournalLineRow(accounts[0] ? String(accounts[0].id) : ''),
        createJournalLineRow(accounts[1] ? String(accounts[1].id) : accounts[0] ? String(accounts[0].id) : ''),
      ]);
      await onRefresh();
    } catch (err) {
      setJError(err instanceof Error ? err.message : 'تعذر ترحيل القيد');
    } finally {
      setJSaving(false);
    }
  }

  async function handleReverseEntry(entry: JournalEntry) {
    setJError(null);
    try {
      await apiClient.reverseJournal(entry.id);
      await onRefresh();
    } catch (err) {
      setJError(err instanceof Error ? err.message : 'تعذر عكس القيد');
    }
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setAError(null);
    setASaving(true);
    try {
      await apiClient.createAccount({
        code: accCode.trim(),
        name: accName.trim(),
        accountType: accType,
      });
      setAccCode('');
      setAccName('');
      await onRefresh();
    } catch (err) {
      setAError(err instanceof Error ? err.message : 'تعذر إضافة الحساب');
    } finally {
      setASaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">القيود اليومية وشجرة الحسابات</h2>
          <p className="text-sm text-slate-500 mt-1">
            نظام القيد المزدوج غير القابل للحذف (يتم التصحيح عبر القيود العكسية للحفاظ على سجل التدقيق)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('journals')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              tab === 'journals' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            دفتر القيود ({journals.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('reconciliation')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              tab === 'reconciliation' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            التسوية البنكية
          </button>
          <button
            type="button"
            onClick={() => setTab('accounts')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              tab === 'accounts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            شجرة الحسابات ({accounts.length})
          </button>
        </div>
      </div>

      {tab === 'reconciliation' ? (
        <BankReconciliationPanel accounts={accounts} settings={settings} />
      ) : tab === 'journals' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Dynamic Multi-Line Manual journal form */}
          <form onSubmit={handleCreateManualJournal} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-teal-700" />
                <span>قيد يومية متعدد الأطراف</span>
              </h3>
              <button
                type="button"
                onClick={addJournalRow}
                className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
              >
                + إضافة سطر
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="je-date" className="block text-xs font-medium text-slate-700 mb-1">
                  تاريخ القيد
                </label>
                <input
                  id="je-date"
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="je-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  البيان العام
                </label>
                <input
                  id="je-desc"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="وصف القيد..."
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
            </div>

            <div className="space-y-2.5">
              {journalRows.map((row, idx) => (
                <div key={row.uid} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">سطر #{idx + 1}</span>
                    {journalRows.length > 2 && (
                      <button
                        type="button"
                        onClick={() => removeJournalRow(row.uid)}
                        aria-label={`حذف السطر ${idx + 1}`}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <select
                    aria-label={`حساب السطر ${idx + 1}`}
                    value={row.accountId}
                    onChange={(e) => updateRow(row.uid, { accountId: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    required
                  >
                    <option value="">-- اختر الحساب --</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-0.5">مدين</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={row.debitAmount}
                        onChange={(e) => updateRow(row.uid, { debitAmount: e.target.value, creditAmount: e.target.value ? '' : row.creditAmount })}
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-0.5">دائن</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={row.creditAmount}
                        onChange={(e) => updateRow(row.uid, { creditAmount: e.target.value, debitAmount: e.target.value ? '' : row.debitAmount })}
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className={`text-xs px-3 py-2 rounded-lg border flex items-center justify-between ${liveTotals.balanced ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              <div className="space-y-0.5 font-mono" dir="ltr">
                <div>D: {formatMoney(liveTotals.debitMinor, settings.currencyCode)}</div>
                <div>C: {formatMoney(liveTotals.creditMinor, settings.currencyCode)}</div>
              </div>
              <span className="font-semibold">
                {liveTotals.balanced ? 'متوازن (جاهز للترحيل)' : 'غير متوازن بعد'}
              </span>
            </div>

            {jError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {jError}
              </div>
            )}

            <button
              type="submit"
              disabled={jSaving || !liveTotals.balanced}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {jSaving ? 'جاري الترحيل...' : 'ترحيل القيد المتوازن'}
            </button>
          </form>

          {/* Journal entries list */}
          <div className="lg:col-span-2 space-y-3">
            {journals.map((entry) => (
              <div key={entry.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-mono font-bold text-slate-900">{entry.entryNumber}</span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="font-mono text-xs text-slate-500">{entry.entryDate}</span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="text-slate-800 font-medium">{entry.description}</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className={`text-xs font-medium ${entry.status === 'REVERSED' ? 'text-red-700' : 'text-emerald-700'}`}>
                      {entry.status === 'REVERSED' ? 'معكوس' : 'مرحّل'}
                    </span>
                    {entry.status === 'POSTED' && entry.referenceType !== 'REVERSAL' && (
                      <button
                        type="button"
                        onClick={() => handleReverseEntry(entry)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>قيد عكسي</span>
                      </button>
                    )}
                  </div>
                </div>

                <table className="w-full text-xs">
                  <thead className="text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="text-right font-medium px-4 py-2">الحساب</th>
                      <th className="text-left font-medium px-4 py-2">مدين</th>
                      <th className="text-left font-medium px-4 py-2">دائن</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entry.lines.map((line) => (
                      <tr key={line.id}>
                        <td className="px-4 py-2 text-slate-800">
                          <span className="font-mono text-slate-500 ml-2">{line.accountCode}</span>
                          {line.accountName}
                        </td>
                        <td className="px-4 py-2 text-left font-mono tabular-nums text-slate-900" dir="ltr">
                          {line.debitMinor > 0 ? formatMoney(line.debitMinor, settings.currencyCode) : '—'}
                        </td>
                        <td className="px-4 py-2 text-left font-mono tabular-nums text-slate-900" dir="ltr">
                          {line.creditMinor > 0 ? formatMoney(line.creditMinor, settings.currencyCode) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <form onSubmit={handleCreateAccount} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">إضافة حساب في الشجرة</h3>
            <div>
              <label htmlFor="acc-code" className="block text-xs font-medium text-slate-700 mb-1">
                رقم الحساب
              </label>
              <input
                id="acc-code"
                type="text"
                value={accCode}
                onChange={(e) => setAccCode(e.target.value)}
                placeholder="مثال: 5203"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                required
              />
            </div>
            <div>
              <label htmlFor="acc-name" className="block text-xs font-medium text-slate-700 mb-1">
                اسم الحساب
              </label>
              <input
                id="acc-name"
                type="text"
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="مثال: مصروف الاتصالات والإنترنت"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label htmlFor="acc-type" className="block text-xs font-medium text-slate-700 mb-1">
                نوع الحساب
              </label>
              <select
                id="acc-type"
                value={accType}
                onChange={(e) => setAccType(e.target.value as AccountType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ASSET">أصول</option>
                <option value="LIABILITY">التزامات</option>
                <option value="EQUITY">حقوق ملكية</option>
                <option value="REVENUE">إيرادات</option>
                <option value="EXPENSE">مصروفات</option>
              </select>
            </div>
            {aError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {aError}
              </div>
            )}
            <button
              type="submit"
              disabled={aSaving}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              {aSaving ? 'جاري الإضافة...' : 'إضافة الحساب'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-right font-semibold px-5 py-3">الرمز</th>
                  <th className="text-right font-semibold px-4 py-3">اسم الحساب</th>
                  <th className="text-right font-semibold px-4 py-3">التصنيف</th>
                  <th className="text-right font-semibold px-5 py-3">الطبيعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3 font-mono font-semibold text-slate-900">{acc.code}</td>
                    <td className="px-4 py-3 text-slate-900 font-medium">{acc.name}</td>
                    <td className="px-4 py-3 text-slate-600">{ACCOUNT_TYPE_LABELS[acc.accountType]}</td>
                    <td className="px-5 py-3 text-xs text-slate-500">
                      {acc.isSystem ? 'حساب نظام أساسي' : 'حساب فرعي'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
