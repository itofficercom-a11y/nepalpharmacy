import React, { useEffect, useState } from 'react';
import { Download, Printer, Plus } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr, todayAd } from '../lib/bsDate.ts';
import { downloadCsv } from '../lib/exportUtils.ts';
import type { Lang } from '../lib/i18n.ts';

interface AccountingData {
  pnl: {
    totalSalesRevenue: number;
    netSalesExVat: number;
    cogs: number;
    grossProfit: number;
    otherIncome: number;
    totalExpenses: number;
    netProfit: number;
  };
  vatSummary: {
    taxableSales: number;
    nonTaxableSales: number;
    outputVat: number;
    inputVat: number;
    netVatPayable: number;
  };
  books: {
    cashIn: number;
    cashOut: number;
    cashNet: number;
    bankDigitalIn: number;
    bankDigitalOut: number;
    bankDigitalNet: number;
    receivables: number;
    payables: number;
    totalPurchases: number;
  };
  expenses: {
    id: number;
    category: string;
    description: string;
    amount: string;
    paymentAccount: string;
    expenseDateBs: string;
  }[];
  incomes: {
    id: number;
    category: string;
    description: string;
    amount: string;
    paymentAccount: string;
    incomeDateBs: string;
  }[];
}

const REPORT_TYPES = [
  { key: 'sales', label: 'Sales Report (Daily/Monthly/Yearly)' },
  { key: 'purchases', label: 'Purchase Report' },
  { key: 'vat_register', label: 'Nepal VAT & PAN Register' },
  { key: 'medicine_sales', label: 'Medicine-wise Sales & Gross Profit' },
  { key: 'fast_slow', label: 'Fast-Moving & Slow-Moving Medicines' },
  { key: 'stock_valuation', label: 'Batch-wise Stock Valuation' },
  { key: 'expiry', label: 'Expiry Alert Report (≤90d & Expired)' },
  { key: 'low_stock', label: 'Low-Stock Reorder Report' },
  { key: 'customer_dues', label: 'Customer Due (Udharo) Report' },
  { key: 'supplier_dues', label: 'Supplier Payable Report' },
  { key: 'staff_performance', label: 'Staff Billing Performance' },
] as const;

export function AccountingAndReportsView({ mode, lang }: { mode: 'accounting' | 'reports'; lang: Lang }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // Accounting state
  const [acc, setAcc] = useState<AccountingData | null>(null);
  const [entryMode, setEntryMode] = useState<'expense' | 'income'>('expense');
  const [entryForm, setEntryForm] = useState({
    category: 'Shop Rent',
    description: '',
    amount: '',
    paymentAccount: 'cash',
    date: todayAd(),
  });

  // Reports state
  const [reportType, setReportType] = useState<string>('sales');
  const [reportRows, setReportRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAccounting = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const res = await authFetch(`/api/accounting/summary?${qs.toString()}`);
      const data = (await res.json()) as AccountingData & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Access denied or failed');
      setAcc(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load accounting.');
    } finally {
      setLoading(false);
    }
  };

  const loadReport = async (typeVal = reportType) => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ type: typeVal });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const res = await authFetch(`/api/reports?${qs.toString()}`);
      const data = (await res.json()) as { rows?: Record<string, unknown>[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Access denied or failed');
      setReportRows(data.rows || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'accounting') void loadAccounting();
    else void loadReport(reportType);
  }, [mode, reportType]);

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const url = entryMode === 'expense' ? '/api/expenses' : '/api/incomes';
      const res = await authFetch(url, {
        method: 'POST',
        body: JSON.stringify({
          category: entryForm.category,
          description: entryForm.description,
          amount: Number(entryForm.amount),
          paymentAccount: entryForm.paymentAccount,
          expenseDate: entryForm.date,
          incomeDate: entryForm.date,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Could not record entry.');
        return;
      }
      setEntryForm({ ...entryForm, description: '', amount: '' });
      void loadAccounting();
    } catch {
      setError('Failed to save entry.');
    }
  };

  if (mode === 'accounting') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Accounting & Bookkeeping (हिसाब-किताब)
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Profit & Loss, Nepal VAT Input/Output summary, Cashbook, Bank/Digital Book, Expenses & Incomes
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono-num"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono-num"
            />
            <button
              type="button"
              onClick={() => void loadAccounting()}
              className="px-3.5 py-1.5 bg-teal-700 text-white font-semibold rounded-lg cursor-pointer"
            >
              Filter
            </button>
          </div>
        </div>

        {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

        {loading || !acc ? (
          <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-xs text-slate-500">
            Calculating books...
          </div>
        ) : (
          <>
            {/* P&L + VAT + Cash/Bank Books */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
                <h2 className="font-display font-semibold text-sm text-slate-900 border-b border-slate-100 pb-2">
                  Profit & Loss Statement
                </h2>
                <div className="space-y-1.5 text-xs font-mono-num">
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Net Sales (ex-VAT)</span>
                    <span className="font-semibold">{formatNpr(acc.pnl.netSalesExVat, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Cost of Goods Sold (COGS)</span>
                    <span className="text-red-700">- {formatNpr(acc.pnl.cogs, lang)}</span>
                  </div>
                  <div className="flex justify-between font-semibold border-t border-slate-100 pt-1.5">
                    <span className="font-sans">Gross Profit</span>
                    <span className="text-emerald-700">{formatNpr(acc.pnl.grossProfit, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Other Income</span>
                    <span className="text-emerald-700">+ {formatNpr(acc.pnl.otherIncome, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Operating Expenses</span>
                    <span className="text-red-700">- {formatNpr(acc.pnl.totalExpenses, lang)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-2">
                    <span className="font-sans">Net Profit</span>
                    <span className={acc.pnl.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                      {formatNpr(acc.pnl.netProfit, lang)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
                <h2 className="font-display font-semibold text-sm text-slate-900 border-b border-slate-100 pb-2">
                  Nepal VAT Register Summary
                </h2>
                <div className="space-y-1.5 text-xs font-mono-num">
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Taxable Sales</span>
                    <span>{formatNpr(acc.vatSummary.taxableSales, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">VAT-Exempt Medicine Sales</span>
                    <span>{formatNpr(acc.vatSummary.nonTaxableSales, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Output VAT Collected</span>
                    <span className="font-semibold">{formatNpr(acc.vatSummary.outputVat, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Input VAT Paid on Purchases</span>
                    <span className="text-emerald-700">- {formatNpr(acc.vatSummary.inputVat, lang)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-2">
                    <span className="font-sans">Net VAT Payable (IRD)</span>
                    <span className="text-teal-800">{formatNpr(acc.vatSummary.netVatPayable, lang)}</span>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
                <h2 className="font-display font-semibold text-sm text-slate-900 border-b border-slate-100 pb-2">
                  Cashbook, Bank & Balances
                </h2>
                <div className="space-y-1.5 text-xs font-mono-num">
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Cashbook Net (In - Out)</span>
                    <span className="font-semibold">{formatNpr(acc.books.cashNet, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Bank & Digital QR Net</span>
                    <span className="font-semibold">{formatNpr(acc.books.bankDigitalNet, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Total Purchases</span>
                    <span>{formatNpr(acc.books.totalPurchases, lang)}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-1.5">
                    <span className="text-slate-600 font-sans">Customer Receivables</span>
                    <span className="text-amber-700 font-semibold">{formatNpr(acc.books.receivables, lang)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-sans">Supplier Payables</span>
                    <span className="text-slate-800 font-semibold">{formatNpr(acc.books.payables, lang)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Record Expense / Income + Tables */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <form onSubmit={handleSaveEntry} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setEntryMode('expense');
                      setEntryForm({ ...entryForm, category: 'Shop Rent' });
                    }}
                    className={`flex-1 py-1.5 font-semibold rounded-md cursor-pointer ${
                      entryMode === 'expense' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Add Expense
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEntryMode('income');
                      setEntryForm({ ...entryForm, category: 'Checkup / Service Fee' });
                    }}
                    className={`flex-1 py-1.5 font-semibold rounded-md cursor-pointer ${
                      entryMode === 'income' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Add Other Income
                  </button>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Category</label>
                  <input
                    required
                    value={entryForm.category}
                    onChange={(e) => setEntryForm({ ...entryForm, category: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Description *</label>
                  <input
                    required
                    value={entryForm.description}
                    onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })}
                    placeholder="e.g. NEA Electricity Bill"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Amount (NPR)</label>
                    <input
                      type="number"
                      min={1}
                      step="0.01"
                      required
                      value={entryForm.amount}
                      onChange={(e) => setEntryForm({ ...entryForm, amount: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Account</label>
                    <select
                      value={entryForm.paymentAccount}
                      onChange={(e) => setEntryForm({ ...entryForm, paymentAccount: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="cash">Cash</option>
                      <option value="bank">Bank</option>
                      <option value="esewa">eSewa</option>
                      <option value="khalti">Khalti</option>
                      <option value="fonepay">Fonepay</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save {entryMode === 'expense' ? 'Expense' : 'Income'}
                </button>
              </form>

              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
                  Expenses & Other Incomes Ledger
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                        <th className="py-2.5 px-3">BS Date</th>
                        <th className="py-2.5 px-3">Type / Category</th>
                        <th className="py-2.5 px-3">Description</th>
                        <th className="py-2.5 px-3">Account</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {acc.expenses.map((ex) => (
                        <tr key={`ex-${ex.id}`}>
                          <td className="py-2.5 px-3 font-mono-num text-slate-600">{ex.expenseDateBs}</td>
                          <td className="py-2.5 px-3 font-medium text-red-700">Expense · {ex.category}</td>
                          <td className="py-2.5 px-3 text-slate-700">{ex.description}</td>
                          <td className="py-2.5 px-3 uppercase text-slate-500">{ex.paymentAccount}</td>
                          <td className="py-2.5 px-3 font-mono-num text-right font-semibold text-red-700">
                            - {formatNpr(ex.amount, lang)}
                          </td>
                        </tr>
                      ))}
                      {acc.incomes.map((inc) => (
                        <tr key={`inc-${inc.id}`}>
                          <td className="py-2.5 px-3 font-mono-num text-slate-600">{inc.incomeDateBs}</td>
                          <td className="py-2.5 px-3 font-medium text-emerald-700">Income · {inc.category}</td>
                          <td className="py-2.5 px-3 text-slate-700">{inc.description}</td>
                          <td className="py-2.5 px-3 uppercase text-slate-500">{inc.paymentAccount}</td>
                          <td className="py-2.5 px-3 font-mono-num text-right font-semibold text-emerald-700">
                            + {formatNpr(inc.amount, lang)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // REPORTS VIEW
  const columns = reportRows.length > 0 ? Object.keys(reportRows[0]) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Reports & Analytics</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live database reports with date filtering, Excel CSV export (Nepali UTF-8), and PDF print
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={reportRows.length === 0}
            onClick={() => downloadCsv(`nepal-pharmacy-${reportType}`, reportRows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel (CSV)
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {/* Report Selector & Date Filter */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
        <select
          value={reportType}
          onChange={(e) => setReportType(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg bg-white font-medium text-slate-900 min-w-[260px]"
        >
          {REPORT_TYPES.map((rt) => (
            <option key={rt.key} value={rt.key}>
              {rt.label}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num"
        />
        <span className="text-slate-400">to</span>
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num"
        />
        <button
          type="button"
          onClick={() => void loadReport(reportType)}
          className="px-4 py-2 bg-slate-900 text-white font-medium rounded-lg cursor-pointer"
        >
          Run Report
        </button>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      <div id="printable-area" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <span className="font-display font-semibold text-sm text-slate-900">
            {REPORT_TYPES.find((r) => r.key === reportType)?.label} ({reportRows.length} rows)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                {columns.map((col) => (
                  <th key={col} className="py-2.5 px-3 font-medium capitalize whitespace-nowrap">
                    {col.replace(/([A-Z])/g, ' $1')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={Math.max(1, columns.length)} className="py-8 text-center text-slate-500">
                    Generating report...
                  </td>
                </tr>
              ) : reportRows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, columns.length)} className="py-8 text-center text-slate-500">
                    No records match the selected report criteria.
                  </td>
                </tr>
              ) : (
                reportRows.map((row, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    {columns.map((col) => (
                      <td key={col} className="py-2.5 px-3 font-mono-num text-slate-800 whitespace-nowrap">
                        {String(row[col] ?? '-')}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
