import React, { useEffect, useState } from 'react';
import { Printer, Ban, PlayCircle, Download, Search } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr } from '../lib/bsDate.ts';
import { downloadCsv } from '../lib/exportUtils.ts';
import type { Lang } from '../lib/i18n.ts';
import type { AuthUser, PharmacyInfo, SaleLineItem, SaleRecord } from '../types/erp.ts';
import { InvoicePrintModal } from './InvoicePrintModal.tsx';

interface SalesHistoryViewProps {
  lang: Lang;
  user: AuthUser;
  onResumeSuspended: (saleId: number) => void;
}

export function SalesHistoryView({ lang, user, onResumeSuspended }: SalesHistoryViewProps) {
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'suspended' | 'cancelled'>('all');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  const [printData, setPrintData] = useState<{
    sale: SaleRecord;
    items: SaleLineItem[];
    pharmacy: PharmacyInfo | null;
  } | null>(null);

  const [cancelTarget, setCancelTarget] = useState<SaleRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const canCancel = user.roleName === 'owner' || user.permissions.includes('sales:cancel');

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sales');
      const data = (await res.json()) as { sales?: SaleRecord[] };
      setSales(data.sales || []);
    } catch {
      setError('Unable to load sales history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleOpenInvoice = async (saleId: number) => {
    try {
      const res = await authFetch(`/api/sales/${saleId}`);
      const data = (await res.json()) as {
        sale: SaleRecord;
        items: SaleLineItem[];
        pharmacy: PharmacyInfo | null;
      };
      if (res.ok) setPrintData(data);
    } catch {
      setError('Unable to load invoice details.');
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelling(true);
    setError('');
    try {
      const res = await authFetch(`/api/sales/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason || 'Authorized cancellation' }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Cancellation denied.');
        return;
      }
      setCancelTarget(null);
      setCancelReason('');
      void load();
    } catch {
      setError('Unable to cancel invoice.');
    } finally {
      setCancelling(false);
    }
  };

  const filtered = sales.filter((s) => {
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        s.invoiceNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.customerPhone.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Sales History</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            PAN & VAT invoice register, thermal/A4 reprints, suspended bills, and authorized cancellations
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            downloadCsv(
              'nepal-pharmacy-sales',
              filtered.map((s) => ({
                InvoiceNo: s.invoiceNo,
                Type: s.invoiceType,
                DateBS: s.saleDateBs,
                DateAD: s.saleDate,
                Customer: s.customerName,
                Payment: s.paymentMethod,
                Subtotal: s.subtotal,
                VAT: s.vatAmount,
                GrandTotal: s.grandTotal,
                Due: s.dueAmount,
                Status: s.status,
              })),
            )
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(['all', 'completed', 'suspended', 'cancelled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice, customer, phone..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                <th className="py-3 px-4 font-medium">Invoice No</th>
                <th className="py-3 px-3 font-medium">Date (BS / AD)</th>
                <th className="py-3 px-3 font-medium">Customer</th>
                <th className="py-3 px-3 font-medium">Payment</th>
                <th className="py-3 px-3 font-medium text-right">VAT</th>
                <th className="py-3 px-3 font-medium text-right">Grand Total</th>
                <th className="py-3 px-3 font-medium text-right">Due</th>
                <th className="py-3 px-3 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    Loading invoices...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No matching sales records found.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono-num font-semibold text-slate-900">
                      {s.invoiceNo}
                      <span className="text-slate-400 font-normal"> · {s.invoiceType}</span>
                    </td>
                    <td className="py-3 px-3 font-mono-num text-slate-600">
                      {s.saleDateBs} <span className="text-slate-400">/ {s.saleDate}</span>
                    </td>
                    <td className="py-3 px-3 text-slate-800">{s.customerName}</td>
                    <td className="py-3 px-3 uppercase text-slate-600">{s.paymentMethod}</td>
                    <td className="py-3 px-3 font-mono-num text-right text-slate-600">
                      {formatNpr(s.vatAmount, lang)}
                    </td>
                    <td className="py-3 px-3 font-mono-num text-right font-semibold text-slate-900">
                      {formatNpr(s.grandTotal, lang)}
                    </td>
                    <td className="py-3 px-3 font-mono-num text-right text-amber-700">
                      {parseFloat(s.dueAmount) > 0 ? formatNpr(s.dueAmount, lang) : '-'}
                    </td>
                    <td className="py-3 px-3 capitalize">
                      <span
                        className={`font-medium ${
                          s.status === 'completed'
                            ? 'text-emerald-700'
                            : s.status === 'cancelled'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {s.status === 'suspended' ? (
                          <button
                            type="button"
                            onClick={() => onResumeSuspended(s.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-teal-700 text-white rounded-md text-[11px] font-medium cursor-pointer"
                          >
                            <PlayCircle className="w-3 h-3" />
                            Resume
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleOpenInvoice(s.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded-md text-[11px] font-medium text-slate-700 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            Print
                          </button>
                        )}
                        {s.status === 'completed' && canCancel && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                          >
                            <Ban className="w-3 h-3" />
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Authorized Cancel Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCancel}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h2 className="font-display font-bold text-base text-slate-900">
              Cancel Invoice {cancelTarget.invoiceNo}
            </h2>
            <p className="text-xs text-slate-600">
              Cancelling this invoice will automatically restock all sold quantities to their original batches and reverse any customer credit due. This action is logged in the audit trail.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Authorization Reason
              </label>
              <input
                type="text"
                required
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Wrong quantity billed / customer requested change"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                Keep Invoice
              </button>
              <button
                type="submit"
                disabled={cancelling}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </form>
        </div>
      )}

      {printData && (
        <InvoicePrintModal
          sale={printData.sale}
          items={printData.items}
          pharmacy={printData.pharmacy}
          lang={lang}
          onClose={() => setPrintData(null)}
        />
      )}
    </div>
  );
}
