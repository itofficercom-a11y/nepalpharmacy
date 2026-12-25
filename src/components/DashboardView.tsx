import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr } from '../lib/bsDate.ts';
import { t, type Lang } from '../lib/i18n.ts';
import type { NavKey, SaleRecord } from '../types/erp.ts';

interface DashboardData {
  kpis: {
    todaySales: number;
    todayPurchases: number;
    todayProfit: number;
    cashReceived: number;
    digitalReceived: number;
    totalCustomerDues: number;
    totalSupplierDues: number;
    inventoryValue: number;
    totalMedicinesInStock: number;
    lowStockCount: number;
    nearExpiryCount: number;
    expiring30: number;
    expiring60: number;
    expiring90: number;
    expiredCount: number;
  };
  monthly: {
    monthLabel: string;
    sales: number;
    purchases: number;
    vatCollected: number;
    invoiceCount: number;
  };
  dailySeries: { date: string; dateBs: string; sales: number; purchases: number }[];
  expiryAlerts: {
    id: number;
    medicineName: string;
    batchNumber: string;
    expiryDate: string;
    qtyBase: number;
    daysLeft: number;
  }[];
  lowStockList: {
    id: number;
    name: string;
    code: string;
    stockBase: number;
    reorderLevelBase: number;
    baseUnit: string;
  }[];
  recentInvoices: SaleRecord[];
  recentPurchases: {
    id: number;
    purchaseNo: string;
    supplierName: string;
    purchaseDateBs: string;
    grandTotal: string;
    dueAmount: string;
    paymentStatus: string;
  }[];
}

interface DashboardViewProps {
  lang: Lang;
  onNavigate: (nav: NavKey) => void;
}

export function DashboardView({ lang, onNavigate }: DashboardViewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/dashboard');
      const json = (await res.json()) as DashboardData & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
      setData(json);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 bg-white border border-red-200 rounded-xl text-sm text-red-700 flex items-center justify-between">
        <span>{error || 'Unable to load dashboard.'}</span>
        <button
          type="button"
          onClick={load}
          className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-medium cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const { kpis } = data;

  const primaryMetrics = [
    { label: t(lang, 'todaySales'), value: formatNpr(kpis.todaySales, lang), sub: `Cash ${formatNpr(kpis.cashReceived, lang)} · Digital ${formatNpr(kpis.digitalReceived, lang)}` },
    { label: t(lang, 'todayProfit'), value: formatNpr(kpis.todayProfit, lang), sub: 'Net margin ex-VAT vs batch cost', accent: 'text-emerald-700' },
    { label: t(lang, 'todayPurchases'), value: formatNpr(kpis.todayPurchases, lang), sub: `Monthly ${formatNpr(data.monthly.purchases, lang)}` },
    { label: t(lang, 'inventoryValue'), value: formatNpr(kpis.inventoryValue, lang), sub: `${kpis.totalMedicinesInStock} medicines in stock` },
  ];

  const secondaryMetrics = [
    { label: t(lang, 'customerDues'), value: formatNpr(kpis.totalCustomerDues, lang), action: () => onNavigate('customer_dues'), tone: kpis.totalCustomerDues > 0 ? 'text-amber-700' : 'text-slate-900' },
    { label: t(lang, 'supplierDues'), value: formatNpr(kpis.totalSupplierDues, lang), action: () => onNavigate('supplier_dues'), tone: 'text-slate-900' },
    { label: t(lang, 'lowStock'), value: `${kpis.lowStockCount} items`, action: () => onNavigate('inventory'), tone: kpis.lowStockCount > 0 ? 'text-amber-700' : 'text-emerald-700' },
    { label: t(lang, 'nearExpiry'), value: `${kpis.nearExpiryCount} batches · ${kpis.expiredCount} expired`, action: () => onNavigate('batches'), tone: kpis.expiredCount > 0 || kpis.expiring30 > 0 ? 'text-red-700' : 'text-slate-900' },
  ];

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {t(lang, 'nav_dashboard')}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {t(lang, 'nepaliTagline')} · Monthly Sales {formatNpr(data.monthly.sales, lang)} ({data.monthly.invoiceCount} invoices · VAT {formatNpr(data.monthly.vatCollected, lang)})
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            {t(lang, 'quickPos')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {primaryMetrics.map((m) => (
          <div key={m.label} className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">{m.label}</div>
            <div className={`font-mono-num text-2xl font-bold mt-1.5 ${m.accent || 'text-slate-900'}`}>
              {m.value}
            </div>
            <div className="text-xs text-slate-500 mt-1.5 truncate">{m.sub}</div>
          </div>
        ))}
      </div>

      {/* Secondary Actionable Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {secondaryMetrics.map((m) => (
          <button
            key={m.label}
            type="button"
            onClick={m.action}
            className="text-left bg-white border border-slate-200 hover:border-teal-600/40 rounded-xl p-4 transition-colors cursor-pointer"
          >
            <div className="text-xs font-medium text-slate-500">{m.label}</div>
            <div className={`font-mono-num text-base font-semibold mt-1 ${m.tone}`}>{m.value}</div>
          </button>
        ))}
      </div>

      {/* Charts + Expiry Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                7-Day Sales & Purchases (NPR)
              </h2>
              <p className="text-xs text-slate-500">Daily revenue vs supplier stock intake (BS dates)</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span>Teal: Sales</span>
              <span>·</span>
              <span>Slate: Purchases</span>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.dailySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="dateBs" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v: unknown) => formatNpr(Number(v || 0), lang)}
                  contentStyle={{ borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 }}
                />
                <Bar dataKey="sales" name="Sales" fill="#0f766e" radius={[4, 4, 0, 0]} />
                <Bar dataKey="purchases" name="Purchases" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Expiry Alert Summary */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Batch Expiry Alerts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('batches')}
              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 py-2.5 border-y border-slate-100 text-center mb-3">
            <div>
              <div className="font-mono-num font-bold text-red-700 text-base">{kpis.expiredCount}</div>
              <div className="text-[11px] text-slate-500">Expired</div>
            </div>
            <div>
              <div className="font-mono-num font-bold text-red-600 text-base">{kpis.expiring30}</div>
              <div className="text-[11px] text-slate-500">≤30d</div>
            </div>
            <div>
              <div className="font-mono-num font-bold text-amber-600 text-base">{kpis.expiring60}</div>
              <div className="text-[11px] text-slate-500">≤60d</div>
            </div>
            <div>
              <div className="font-mono-num font-bold text-slate-700 text-base">{kpis.expiring90}</div>
              <div className="text-[11px] text-slate-500">≤90d</div>
            </div>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-48">
            {data.expiryAlerts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No batches expiring within 90 days.</p>
            ) : (
              data.expiryAlerts.map((b) => (
                <div key={b.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{b.medicineName}</div>
                    <div className="text-slate-500 font-mono-num">
                      {b.batchNumber} · {b.expiryDate}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`font-mono-num font-semibold ${b.daysLeft <= 0 ? 'text-red-700' : b.daysLeft <= 30 ? 'text-red-600' : 'text-amber-700'}`}>
                      {b.daysLeft <= 0 ? 'EXPIRED' : `${b.daysLeft}d left`}
                    </div>
                    <div className="text-slate-500 font-mono-num">{b.qtyBase} units</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Bottom 2-col Tables: Recent Invoices & Recent Purchases + Low Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display font-semibold text-base text-slate-900">Recent Invoices</h2>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
            >
              Sales History
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 font-medium">Invoice</th>
                  <th className="py-2 font-medium">Customer</th>
                  <th className="py-2 font-medium">BS Date</th>
                  <th className="py-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="py-2.5 font-mono-num font-medium text-slate-900">
                      {inv.invoiceNo}
                      <span className="text-slate-400"> · {inv.invoiceType}</span>
                    </td>
                    <td className="py-2.5 text-slate-700">{inv.customerName}</td>
                    <td className="py-2.5 font-mono-num text-slate-500">{inv.saleDateBs}</td>
                    <td className="py-2.5 font-mono-num text-right font-semibold text-slate-900">
                      {formatNpr(inv.grandTotal, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Recent Purchases & Low Stock
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('purchases')}
              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
            >
              Purchases
            </button>
          </div>
          <div className="overflow-x-auto mb-4">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 font-medium">Purchase No</th>
                  <th className="py-2 font-medium">Supplier</th>
                  <th className="py-2 font-medium text-right">Total</th>
                  <th className="py-2 font-medium text-right">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentPurchases.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-2.5 font-mono-num font-medium text-slate-900">{p.purchaseNo}</td>
                    <td className="py-2.5 text-slate-700 truncate max-w-[160px]">{p.supplierName}</td>
                    <td className="py-2.5 font-mono-num text-right font-semibold">{formatNpr(p.grandTotal, lang)}</td>
                    <td className="py-2.5 font-mono-num text-right text-amber-700">{formatNpr(p.dueAmount, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.lowStockList.length > 0 && (
            <div className="pt-3 border-t border-slate-200">
              <div className="text-xs font-semibold text-amber-700 mb-2">Low-Stock Reorder Needed</div>
              <div className="space-y-1.5">
                {data.lowStockList.map((m) => (
                  <div key={m.id} className="flex items-center justify-between text-xs">
                    <span className="text-slate-800">{m.name}</span>
                    <span className="font-mono-num text-amber-700">
                      {m.stockBase} / {m.reorderLevelBase} {m.baseUnit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
