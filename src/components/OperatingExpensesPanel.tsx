import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase, Download, Play, Plus, Receipt, Repeat, X } from 'lucide-react';
import { apiClient } from '../api/client';
import {
  CURRENCY_LABELS_AR,
  SUPPLIER_COST_CURRENCIES,
  convertForeignToBaseMinor,
  formatMoney,
  formatPlainDecimal,
  getExchangeRateDisplayConfig,
  isValidSellingCurrency,
  resolveMultiplierFromInputRate,
  toMinorUnits,
} from '../core/accounting';
import { downloadCsvFile } from '../core/exportCsv';
import type {
  Account,
  AppSettings,
  OperatingExpense,
  RecurringExpense,
  RecurringFrequency,
  StaffCustody,
} from '../core/types';

interface OperatingExpensesPanelProps {
  accounts: Account[];
  settings: AppSettings;
  onRefresh: () => Promise<void>;
}

const EXPENSE_CATEGORIES = [
  'رواتب وعمولات',
  'إيجار وفواتير ومرافق',
  'تسويق وإعلانات',
  'اشتراكات أنظمة GDS / IT',
  'ضيافة ونثريات إدارية',
];

const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  MONTHLY: 'شهري',
  QUARTERLY: 'ربع سنوي',
  YEARLY: 'سنوي',
};

export function OperatingExpensesPanel({
  accounts,
  settings,
  onRefresh,
}: OperatingExpensesPanelProps) {
  const baseCurrency = isValidSellingCurrency(settings.currencyCode) ? settings.currencyCode : 'USD';
  const [panelTab, setPanelTab] = useState<'direct' | 'recurring' | 'custodies'>('direct');

  const expenseAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'EXPENSE' && !a.code.startsWith('510'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.accountType === 'ASSET' && a.code.startsWith('110'))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const [expenses, setExpenses] = useState<OperatingExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[2]);
  const [expenseAccountCode, setExpenseAccountCode] = useState(
    () => expenseAccounts.find((a) => a.code === '5204')?.code || expenseAccounts[0]?.code || '5202'
  );
  const [paymentAccountCode, setPaymentAccountCode] = useState(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [vendorName, setVendorName] = useState('');
  const [currencyCode, setCurrencyCode] = useState<string>(baseCurrency);
  const [exchangeRateInput, setExchangeRateInput] = useState('1');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Recurring Expenses state
  const [recurringList, setRecurringList] = useState<RecurringExpense[]>([]);
  const [recTitle, setRecTitle] = useState('');
  const [recCategory, setRecCategory] = useState(EXPENSE_CATEGORIES[1]);
  const [recExpenseAccount, setRecExpenseAccount] = useState(
    () => expenseAccounts.find((a) => a.code === '5202')?.code || expenseAccounts[0]?.code || '5202'
  );
  const [recPaymentAccount, setRecPaymentAccount] = useState(
    () => cashBankAccounts.find((a) => a.code === '1102')?.code || cashBankAccounts[0]?.code || '1102'
  );
  const [recVendor, setRecVendor] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recFrequency, setRecFrequency] = useState<RecurringFrequency>('MONTHLY');
  const [recNextDueDate, setRecNextDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [recSaving, setRecSaving] = useState(false);
  const [recBusyId, setRecBusyId] = useState<number | null>(null);

  // Staff Cash Custodies state
  const [custodies, setCustodies] = useState<StaffCustody[]>([]);
  const [cusHolderName, setCusHolderName] = useState('');
  const [cusPurpose, setCusPurpose] = useState('');
  const [cusDate, setCusDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [cusPaymentAccount, setCusPaymentAccount] = useState(
    () => cashBankAccounts.find((a) => a.code === '1101')?.code || cashBankAccounts[0]?.code || '1101'
  );
  const [cusAmount, setCusAmount] = useState('');
  const [cusNotes, setCusNotes] = useState('');
  const [cusSaving, setCusSaving] = useState(false);
  const [settlingCustody, setSettlingCustody] = useState<StaffCustody | null>(null);
  const [settleSpentAmount, setSettleSpentAmount] = useState('');
  const [settleReturnedAmount, setSettleReturnedAmount] = useState('0');
  const [settleExpenseAccount, setSettleExpenseAccount] = useState(
    () => expenseAccounts.find((a) => a.code === '5205')?.code || expenseAccounts[0]?.code || '5202'
  );
  const [settleReturnAccount, setSettleReturnAccount] = useState(
    () => cashBankAccounts.find((a) => a.code === '1101')?.code || cashBankAccounts[0]?.code || '1101'
  );
  const [settleDate, setSettleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [settleNotes, setSettleNotes] = useState('');

  async function loadAllOpexData() {
    setLoading(true);
    try {
      const [expRes, recRes, cusRes] = await Promise.all([
        apiClient.getExpenses(),
        apiClient.getRecurringExpenses(),
        apiClient.getStaffCustodies(),
      ]);
      setExpenses(expRes.expenses);
      setRecurringList(recRes.recurringExpenses);
      setCustodies(cusRes.custodies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل سجل المصروفات والعهد');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAllOpexData();
  }, []);

  const rateCfg = useMemo(
    () => getExchangeRateDisplayConfig(currencyCode, baseCurrency),
    [currencyCode, baseCurrency]
  );

  const totalBaseMinor = useMemo(
    () => expenses.reduce((s, e) => s + e.amountMinor, 0),
    [expenses]
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const enteredMinor = toMinorUnits(amount);
      if (enteredMinor <= 0) throw new Error('مبلغ المصروف يجب أن يكون أكبر من صفر');
      const mult =
        currencyCode === baseCurrency
          ? 1
          : resolveMultiplierFromInputRate(Number(exchangeRateInput), currencyCode, baseCurrency);
      const baseMinor =
        currencyCode === baseCurrency ? enteredMinor : convertForeignToBaseMinor(enteredMinor, mult);

      const res = await apiClient.createExpense({
        expenseDate,
        category,
        expenseAccountCode,
        paymentAccountCode,
        vendorName: vendorName.trim() || null,
        currencyCode,
        exchangeRate: mult,
        foreignAmountMinor: enteredMinor,
        amountMinor: baseMinor,
        description: description.trim(),
      });
      if (res.approvalRequired && res.approval) {
        setNotice(`تجاوز المصروف سقف الصلاحية — تم رفع طلب الموافقة الإدارية (${res.approval.requestNumber}) للمدير العام.`);
      } else if (res.expense) {
        setExpenses((prev) => [res.expense!, ...prev]);
        setNotice(`تم ترحيل المصروف ${res.expense.expenseNumber} بنجاح.`);
      }
      setAmount('');
      setVendorName('');
      setDescription('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر ترحيل المصروف التشغيلي');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateRecurring(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setRecSaving(true);
    try {
      const amountMinor = toMinorUnits(recAmount);
      if (amountMinor <= 0) throw new Error('مبلغ المصروف الدوري يجب أن يكون أكبر من صفر');
      const res = await apiClient.createRecurringExpense({
        title: recTitle.trim(),
        category: recCategory,
        expenseAccountCode: recExpenseAccount,
        paymentAccountCode: recPaymentAccount,
        vendorName: recVendor.trim() || null,
        amountMinor,
        frequency: recFrequency,
        nextDueDate: recNextDueDate,
      });
      setRecurringList((prev) => [res.recurringExpense, ...prev]);
      setRecTitle('');
      setRecVendor('');
      setRecAmount('');
      setNotice(`تمت إضافة جدول المصروف الدوري «${res.recurringExpense.title}».`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المصروف الدوري');
    } finally {
      setRecSaving(false);
    }
  }

  async function handleGenerateRecurring(id: number) {
    setError(null);
    setNotice(null);
    setRecBusyId(id);
    try {
      const res = await apiClient.generateRecurringExpense(id);
      setExpenses((prev) => [res.expense, ...prev]);
      setRecurringList((prev) => prev.map((r) => (r.id === id ? res.recurring : r)));
      setNotice(`تم توليد وترحيل المصروف ${res.expense.expenseNumber} وتحديث موعد الاستحقاق القادم.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر توليد المصروف الدوري');
    } finally {
      setRecBusyId(null);
    }
  }

  async function handleToggleRecurring(id: number) {
    setError(null);
    setRecBusyId(id);
    try {
      const res = await apiClient.toggleRecurringExpenseActive(id);
      setRecurringList((prev) => prev.map((r) => (r.id === id ? res.recurringExpense : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة المصروف الدوري');
    } finally {
      setRecBusyId(null);
    }
  }

  async function handleCreateCustody(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCusSaving(true);
    try {
      const amountMinor = toMinorUnits(cusAmount);
      if (amountMinor <= 0) throw new Error('مبلغ العهدة يجب أن يكون أكبر من صفر');
      const res = await apiClient.createStaffCustody({
        holderName: cusHolderName.trim(),
        purpose: cusPurpose.trim(),
        disbursedDate: cusDate,
        paymentAccountCode: cusPaymentAccount,
        amountMinor,
        notes: cusNotes.trim() || null,
      });
      setCustodies((prev) => [res.custody, ...prev]);
      setCusHolderName('');
      setCusPurpose('');
      setCusAmount('');
      setCusNotes('');
      setNotice(`تم صرف العهدة ${res.custody.custodyNumber} وترحيل قيد ذمم العهد بنجاح.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر صرف العهدة');
    } finally {
      setCusSaving(false);
    }
  }

  async function handleSettleCustodySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!settlingCustody) return;
    setError(null);
    setNotice(null);
    setCusSaving(true);
    try {
      const spentMinor = settleSpentAmount.trim() ? toMinorUnits(settleSpentAmount) : 0;
      const returnedMinor = settleReturnedAmount.trim() ? toMinorUnits(settleReturnedAmount) : 0;
      const res = await apiClient.settleStaffCustody(settlingCustody.id, {
        spentMinor,
        returnedMinor,
        expenseAccountCode: settleExpenseAccount,
        returnAccountCode: settleReturnAccount,
        settledDate: settleDate,
        notes: settleNotes.trim() || null,
      });
      setCustodies((prev) => prev.map((c) => (c.id === settlingCustody.id ? res.custody : c)));
      setNotice(`تمت تصفية العهدة ${res.custody.custodyNumber} وترحيل المصروف والفائض للخزينة.`);
      setSettlingCustody(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تصفية العهدة');
    } finally {
      setCusSaving(false);
    }
  }

  function handleExportCsv() {
    downloadCsvFile(
      `operating-expenses-${new Date().toISOString().slice(0, 10)}.csv`,
      ['رقم المصروف', 'التاريخ', 'التصنيف', 'حساب المصروف', 'حساب الدفع', 'الجهة', 'البيان', `المبلغ (${baseCurrency})`],
      expenses.map((e) => [
        e.expenseNumber,
        e.expenseDate,
        e.category,
        `${e.expenseAccountCode} ${e.expenseAccountName || ''}`,
        e.paymentAccountCode,
        e.vendorName || '',
        e.description,
        formatPlainDecimal(e.amountMinor),
      ])
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setPanelTab('direct')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              panelTab === 'direct' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-3.5 h-3.5 text-teal-700" />
            <span>المصروفات المباشرة ({expenses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('recurring')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              panelTab === 'recurring' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Repeat className="w-3.5 h-3.5 text-teal-700" />
            <span>المصروفات الدورية ({recurringList.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('custodies')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              panelTab === 'custodies' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5 text-teal-700" />
            <span>عُهد الموظفين والمرشدين ({custodies.filter((c) => c.status === 'OPEN').length} مفتوحة)</span>
          </button>
        </div>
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

      {panelTab === 'direct' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-bold text-slate-900">تسجيل مصروف تشغيلي</h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="opex-date" className="block text-xs font-medium text-slate-700 mb-1">التاريخ</label>
                <input
                  id="opex-date"
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="opex-cat" className="block text-xs font-medium text-slate-700 mb-1">البند / التصنيف</label>
                <select
                  id="opex-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="opex-acc" className="block text-xs font-medium text-slate-700 mb-1">حساب المصروف (مدين)</label>
              <select
                id="opex-acc"
                value={expenseAccountCode}
                onChange={(e) => setExpenseAccountCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="opex-pay" className="block text-xs font-medium text-slate-700 mb-1">حساب الصرف (دائن)</label>
              <select
                id="opex-pay"
                value={paymentAccountCode}
                onChange={(e) => setPaymentAccountCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {cashBankAccounts.map((a) => (
                  <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="opex-curr" className="block text-xs font-medium text-slate-700 mb-1">العملة</label>
                <select
                  id="opex-curr"
                  value={currencyCode}
                  onChange={(e) => {
                    const nextCurr = e.target.value;
                    setCurrencyCode(nextCurr);
                    setExchangeRateInput(String(getExchangeRateDisplayConfig(nextCurr, baseCurrency).defaultInputRate));
                  }}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono"
                >
                  {SUPPLIER_COST_CURRENCIES.map((c) => (
                    <option key={c} value={c}>{CURRENCY_LABELS_AR[c] || c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="opex-amount" className="block text-xs font-medium text-slate-700 mb-1">المبلغ ({currencyCode})</label>
                <input
                  id="opex-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
            </div>

            {currencyCode !== baseCurrency && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{rateCfg.label}</label>
                <input
                  type="number"
                  step="any"
                  min="0.000001"
                  value={exchangeRateInput}
                  onChange={(e) => setExchangeRateInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
            )}

            <div>
              <label htmlFor="opex-vendor" className="block text-xs font-medium text-slate-700 mb-1">الجهة المستفيدة (اختياري)</label>
              <input
                id="opex-vendor"
                type="text"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="مثال: Amadeus / Meta Ads / شركة الكهرباء"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="opex-desc" className="block text-xs font-medium text-slate-700 mb-1">الوصف / البيان</label>
              <input
                id="opex-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: اشتراك نظام أماديوس الشهري"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {saving ? 'جاري الترحيل...' : 'تسجيل وترحيل المصروف'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-teal-700" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">سجل المصروفات التشغيلية ({expenses.length})</h3>
                  <p className="text-xs text-slate-500">
                    الإجمالي المرحّل: <span className="font-mono font-bold text-slate-900" dir="ltr">{formatMoney(totalBaseMinor, baseCurrency)}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-teal-700" />
                <span>تصدير Excel</span>
              </button>
            </div>

            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">جاري تحميل المصروفات...</div>
            ) : expenses.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد مصروفات تشغيلية مسجلة بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-4 py-3">المرجع</th>
                      <th className="text-right font-semibold px-4 py-3">البند والحساب</th>
                      <th className="text-right font-semibold px-4 py-3">البيان والجهة</th>
                      <th className="text-right font-semibold px-4 py-3">التاريخ</th>
                      <th className="text-left font-semibold px-4 py-3">المبلغ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          <div>{exp.expenseNumber}</div>
                          <div className="text-[11px] font-normal text-slate-500">صرف: {exp.paymentAccountCode}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{exp.category}</div>
                          <div className="text-xs text-slate-500 font-mono">{exp.expenseAccountCode} {exp.expenseAccountName || ''}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-slate-900">{exp.description}</div>
                          {exp.vendorName && <div className="text-xs text-slate-500">{exp.vendorName}</div>}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap" dir="ltr">
                          {exp.expenseDate}
                        </td>
                        <td className="px-4 py-3 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap" dir="ltr">
                          {exp.currencyCode !== baseCurrency ? (
                            <div>
                              <div>{formatMoney(exp.foreignAmountMinor, exp.currencyCode)}</div>
                              <div className="text-[11px] font-normal text-slate-500">≈ {formatMoney(exp.amountMinor, baseCurrency)}</div>
                            </div>
                          ) : (
                            formatMoney(exp.amountMinor, baseCurrency)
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
      )}

      {panelTab === 'recurring' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <form onSubmit={handleCreateRecurring} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Repeat className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-bold text-slate-900">إضافة مصروف دوري متكرر</h3>
            </div>

            <div>
              <label htmlFor="rec-title" className="block text-xs font-medium text-slate-700 mb-1">اسم المصروف</label>
              <input
                id="rec-title"
                type="text"
                value={recTitle}
                onChange={(e) => setRecTitle(e.target.value)}
                placeholder="مثال: إيجار المكتب / اشتراك GDS الشهري"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rec-cat" className="block text-xs font-medium text-slate-700 mb-1">التصنيف</label>
                <select
                  id="rec-cat"
                  value={recCategory}
                  onChange={(e) => setRecCategory(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rec-freq" className="block text-xs font-medium text-slate-700 mb-1">التكرار</label>
                <select
                  id="rec-freq"
                  value={recFrequency}
                  onChange={(e) => setRecFrequency(e.target.value as RecurringFrequency)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="MONTHLY">شهري</option>
                  <option value="QUARTERLY">ربع سنوي</option>
                  <option value="YEARLY">سنوي</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rec-exp-acc" className="block text-xs font-medium text-slate-700 mb-1">حساب المصروف</label>
                <select
                  id="rec-exp-acc"
                  value={recExpenseAccount}
                  onChange={(e) => setRecExpenseAccount(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {expenseAccounts.map((a) => (
                    <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rec-pay-acc" className="block text-xs font-medium text-slate-700 mb-1">حساب الصرف</label>
                <select
                  id="rec-pay-acc"
                  value={recPaymentAccount}
                  onChange={(e) => setRecPaymentAccount(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {cashBankAccounts.map((a) => (
                    <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rec-amount" className="block text-xs font-medium text-slate-700 mb-1">المبلغ ({baseCurrency})</label>
                <input
                  id="rec-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={recAmount}
                  onChange={(e) => setRecAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="rec-due" className="block text-xs font-medium text-slate-700 mb-1">الاستحقاق القادم</label>
                <input
                  id="rec-due"
                  type="date"
                  value={recNextDueDate}
                  onChange={(e) => setRecNextDueDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="rec-vendor" className="block text-xs font-medium text-slate-700 mb-1">الجهة المستفيدة (اختياري)</label>
              <input
                id="rec-vendor"
                type="text"
                value={recVendor}
                onChange={(e) => setRecVendor(e.target.value)}
                placeholder="مثال: مالك العقار / Amadeus"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={recSaving}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {recSaving ? 'جاري الحفظ...' : 'حفظ جدول المصروف الدوري'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">جدول المصروفات الدورية ({recurringList.length})</h3>
            </div>
            {recurringList.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد مصروفات دورية مجدولة بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-4 py-3">المصروف</th>
                      <th className="text-right font-semibold px-3 py-3">الدورية</th>
                      <th className="text-right font-semibold px-3 py-3">الاستحقاق القادم</th>
                      <th className="text-left font-semibold px-3 py-3">المبلغ</th>
                      <th className="text-left font-semibold px-4 py-3">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recurringList.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{r.title}</div>
                          <div className="text-xs text-slate-500">
                            {r.category} · <span className="font-mono">{r.expenseAccountCode}</span> ← <span className="font-mono">{r.paymentAccountCode}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span className="font-medium text-slate-700">{FREQUENCY_LABELS[r.frequency]}</span>
                          <div className={`text-[11px] font-semibold ${r.isActive ? 'text-emerald-700' : 'text-slate-400'}`}>
                            {r.isActive ? 'نشط' : 'موقوف'}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-700" dir="ltr">
                          {r.nextDueDate}
                        </td>
                        <td className="px-3 py-3 text-left font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                          {formatMoney(r.amountMinor, baseCurrency)}
                        </td>
                        <td className="px-4 py-3 text-left whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!r.isActive || recBusyId === r.id}
                              onClick={() => handleGenerateRecurring(r.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 rounded cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              <span>توليد وترحيل الآن</span>
                            </button>
                            <button
                              type="button"
                              disabled={recBusyId === r.id}
                              onClick={() => handleToggleRecurring(r.id)}
                              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                            >
                              {r.isActive ? 'إيقاف' : 'تفعيل'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {panelTab === 'custodies' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <form onSubmit={handleCreateCustody} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-bold text-slate-900">صرف عهدة موظف / مرشد سياحي</h3>
            </div>

            <div>
              <label htmlFor="cus-holder" className="block text-xs font-medium text-slate-700 mb-1">اسم المستلم (الموظف / المرشد)</label>
              <input
                id="cus-holder"
                type="text"
                value={cusHolderName}
                onChange={(e) => setCusHolderName(e.target.value)}
                placeholder="مثال: أحمد المنصور — مرشد رحلة إسطنبول"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label htmlFor="cus-purpose" className="block text-xs font-medium text-slate-700 mb-1">غرض العهدة</label>
              <input
                id="cus-purpose"
                type="text"
                value={cusPurpose}
                onChange={(e) => setCusPurpose(e.target.value)}
                placeholder="نثريات وتنقلات ومصاريف المجموعة..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="cus-date" className="block text-xs font-medium text-slate-700 mb-1">تاريخ الصرف</label>
                <input
                  id="cus-date"
                  type="date"
                  value={cusDate}
                  onChange={(e) => setCusDate(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="cus-amount" className="block text-xs font-medium text-slate-700 mb-1">المبلغ ({baseCurrency})</label>
                <input
                  id="cus-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={cusAmount}
                  onChange={(e) => setCusAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="cus-pay-acc" className="block text-xs font-medium text-slate-700 mb-1">حساب الصرف</label>
              <select
                id="cus-pay-acc"
                value={cusPaymentAccount}
                onChange={(e) => setCusPaymentAccount(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {cashBankAccounts.map((a) => (
                  <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="cus-notes" className="block text-xs font-medium text-slate-700 mb-1">ملاحظات (اختياري)</label>
              <input
                id="cus-notes"
                type="text"
                value={cusNotes}
                onChange={(e) => setCusNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={cusSaving}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {cusSaving ? 'جاري الترحيل...' : 'صرف وترحيل العهدة'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">سجل عُهد الموظفين والمرشدين ({custodies.length})</h3>
            </div>
            {custodies.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد عهد نقدية مصروفة بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-right font-semibold px-4 py-3">الرقم</th>
                      <th className="text-right font-semibold px-3 py-3">المستلم والغرض</th>
                      <th className="text-right font-semibold px-3 py-3">التاريخ</th>
                      <th className="text-left font-semibold px-3 py-3">مبلغ العهدة</th>
                      <th className="text-right font-semibold px-3 py-3">الحالة</th>
                      <th className="text-left font-semibold px-4 py-3">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {custodies.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">{c.custodyNumber}</td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-900">{c.holderName}</div>
                          <div className="text-xs text-slate-500">{c.purpose}</div>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600" dir="ltr">{c.disbursedDate}</td>
                        <td className="px-3 py-3 text-left font-mono font-bold text-slate-900 tabular-nums" dir="ltr">
                          {formatMoney(c.amountMinor, baseCurrency)}
                        </td>
                        <td className="px-3 py-3 text-xs">
                          {c.status === 'OPEN' ? (
                            <span className="font-semibold text-amber-700">مفتوحة (ذمة)</span>
                          ) : (
                            <div>
                              <span className="font-semibold text-emerald-700">تمت التصفية</span>
                              <div className="text-[11px] font-mono text-slate-500" dir="ltr">
                                منصرف: {formatMoney(c.spentMinor, baseCurrency)} · مرتجع: {formatMoney(c.returnedMinor, baseCurrency)}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-left whitespace-nowrap">
                          {c.status === 'OPEN' && (
                            <button
                              type="button"
                              onClick={() => {
                                setSettlingCustody(c);
                                setSettleSpentAmount(formatPlainDecimal(c.amountMinor));
                                setSettleReturnedAmount('0');
                                setSettleReturnAccount(c.paymentAccountCode || '1101');
                                setSettleNotes('');
                              }}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded cursor-pointer"
                            >
                              تصفية العهدة
                            </button>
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
      )}

      {/* Settle Staff Custody Modal */}
      {settlingCustody && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`تصفية العهدة ${settlingCustody.custodyNumber}`}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                تصفية العهدة: {settlingCustody.custodyNumber} ({settlingCustody.holderName})
              </h3>
              <button
                type="button"
                onClick={() => setSettlingCustody(null)}
                aria-label="إغلاق"
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex justify-between">
              <span>أصل مبلغ العهدة المصروف:</span>
              <strong className="font-mono text-slate-900" dir="ltr">{formatMoney(settlingCustody.amountMinor, baseCurrency)}</strong>
            </div>

            <form onSubmit={handleSettleCustodySubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">المصروف الفعلي بالفواتير ({baseCurrency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={settleSpentAmount}
                    onChange={(e) => setSettleSpentAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">المرتجع للخزينة ({baseCurrency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={settleReturnedAmount}
                    onChange={(e) => setSettleReturnedAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">حساب المصروف</label>
                  <select
                    value={settleExpenseAccount}
                    onChange={(e) => setSettleExpenseAccount(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {expenseAccounts.map((a) => (
                      <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">حساب استلام الفائض</label>
                  <select
                    value={settleReturnAccount}
                    onChange={(e) => setSettleReturnAccount(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {cashBankAccounts.map((a) => (
                      <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ التصفية</label>
                  <input
                    type="date"
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات التسوية</label>
                  <input
                    type="text"
                    value={settleNotes}
                    onChange={(e) => setSettleNotes(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSettlingCustody(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={cusSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {cusSaving ? 'جاري التصفية...' : 'اعتماد تصفية العهدة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

