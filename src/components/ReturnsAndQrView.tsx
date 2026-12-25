import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr } from '../lib/bsDate.ts';
import type { Lang } from '../lib/i18n.ts';
import type { BatchItem, CustomerItem, GatewayStatus, SupplierItem } from '../types/erp.ts';

interface ReturnRow {
  id: number;
  returnNo: string;
  returnType: string;
  medicineName: string;
  batchNumber: string;
  qtyBase: number;
  refundAmount: string;
  vatAdjustment: string;
  reason: string;
  restocked: boolean;
  creditNoteNo: string;
  returnDateBs: string;
}

interface CreditNoteRow {
  id: number;
  creditNoteNo: string;
  taxableAmount: string;
  vatAmount: string;
  totalAmount: string;
  reason: string;
  issueDateBs: string;
}

interface PaymentTxnRow {
  id: number;
  provider: string;
  transactionUuid: string;
  providerRefId: string;
  amount: string;
  status: string;
  gatewayConfigured: boolean;
  createdAt: string;
}

export function ReturnsAndQrView({ mode, lang }: { mode: 'returns' | 'qr_payments'; lang: Lang }) {
  // Returns state
  const [returnsList, setReturnsList] = useState<ReturnRow[]>([]);
  const [creditNotes, setCreditNotes] = useState<CreditNoteRow[]>([]);
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);

  const [retForm, setRetForm] = useState({
    returnType: 'customer_return' as 'customer_return' | 'supplier_return',
    batchId: '',
    customerId: '',
    supplierId: '',
    qtyBase: 1,
    refundAmount: 0,
    vatAdjustment: 0,
    reason: '',
    restocked: true,
  });

  // QR state
  const [txns, setTxns] = useState<PaymentTxnRow[]>([]);
  const [gateways, setGateways] = useState<GatewayStatus[]>([]);
  const [qrProvider, setQrProvider] = useState<'esewa' | 'khalti' | 'fonepay'>('esewa');
  const [qrAmount, setQrAmount] = useState('500');
  const [qrRef, setQrRef] = useState('');
  const [activeQrImg, setActiveQrImg] = useState('');
  const [activeUuid, setActiveUuid] = useState('');
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    setError('');
    try {
      if (mode === 'returns') {
        const [rRes, bRes, cRes, sRes] = await Promise.all([
          authFetch('/api/returns'),
          authFetch('/api/batches'),
          authFetch('/api/customers'),
          authFetch('/api/suppliers'),
        ]);
        const rJson = (await rRes.json()) as { returns?: ReturnRow[]; creditNotes?: CreditNoteRow[] };
        const bJson = (await bRes.json()) as { batches?: BatchItem[] };
        const cJson = (await cRes.json()) as { customers?: CustomerItem[] };
        const sJson = (await sRes.json()) as { suppliers?: SupplierItem[] };
        setReturnsList(rJson.returns || []);
        setCreditNotes(rJson.creditNotes || []);
        setBatches(bJson.batches || []);
        setCustomers(cJson.customers || []);
        setSuppliers(sJson.suppliers || []);
      } else {
        const res = await authFetch('/api/payments/qr');
        const data = (await res.json()) as { transactions?: PaymentTxnRow[]; gateways?: GatewayStatus[] };
        setTxns(data.transactions || []);
        setGateways(data.gateways || []);
      }
    } catch {
      setError('Unable to load records.');
    }
  };

  useEffect(() => {
    void load();
  }, [mode]);

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const batch = batches.find((b) => b.id === Number(retForm.batchId));
    if (!batch) {
      setError('Select a medicine batch.');
      return;
    }
    try {
      const res = await authFetch('/api/returns', {
        method: 'POST',
        body: JSON.stringify({
          returnType: retForm.returnType,
          medicineId: batch.medicineId,
          batchId: batch.id,
          customerId: retForm.customerId ? Number(retForm.customerId) : null,
          supplierId: retForm.supplierId ? Number(retForm.supplierId) : null,
          qtyBase: Number(retForm.qtyBase),
          refundAmount: Number(retForm.refundAmount),
          vatAdjustment: Number(retForm.vatAdjustment || 0),
          reason: retForm.reason,
          restocked: retForm.restocked,
        }),
      });
      const data = (await res.json()) as { returnRecord?: { returnNo: string; creditNoteNo: string }; error?: string };
      if (!res.ok) {
        setError(data.error || 'Return processing failed.');
        return;
      }
      setMessage(
        `Processed ${data.returnRecord?.returnNo}${data.returnRecord?.creditNoteNo ? ` and issued Credit Note ${data.returnRecord.creditNoteNo}` : ''}. Stock and ledgers updated.`,
      );
      setRetForm({
        ...retForm,
        qtyBase: 1,
        refundAmount: 0,
        vatAdjustment: 0,
        reason: '',
      });
      void load();
    } catch {
      setError('Unable to submit return.');
    }
  };

  const handleGenerateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await authFetch('/api/payments/qr/initiate', {
        method: 'POST',
        body: JSON.stringify({
          provider: qrProvider,
          amount: Number(qrAmount),
          invoiceRef: qrRef || `COUNTER-${Date.now().toString().slice(-4)}`,
        }),
      });
      const data = (await res.json()) as {
        transaction?: { transactionUuid: string; qrPayload: string };
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.transaction) {
        setError(data.error || 'Could not initiate QR request.');
        return;
      }
      setActiveUuid(data.transaction.transactionUuid);
      if (data.transaction.qrPayload) {
        const url = await QRCode.toDataURL(data.transaction.qrPayload, { width: 200, margin: 1 });
        setActiveQrImg(url);
      }
      setMessage(data.message || 'QR payment request created.');
      void load();
    } catch {
      setError('Failed to generate QR.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTxn = async (uuid: string) => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await authFetch('/api/payments/qr/verify', {
        method: 'POST',
        body: JSON.stringify({ transactionUuid: uuid }),
      });
      const data = (await res.json()) as { verified?: boolean; message?: string; error?: string };
      if (data.verified) {
        setMessage(data.message || 'Verified by payment provider.');
      } else {
        setError(data.message || data.error || 'Payment not verified.');
      }
      void load();
    } catch {
      setError('Verification check failed.');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'returns') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Medicine Returns & Credit Notes
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Process customer returns (auto-restock + Nepal Credit Note) and supplier near-expiry/damaged returns
          </p>
        </div>

        {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
        {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

        <form onSubmit={handleCreateReturn} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-display font-semibold text-slate-900">
            <RotateCcw className="w-4 h-4 text-teal-700" />
            Record Return Entry
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Return Type</label>
              <select
                value={retForm.returnType}
                onChange={(e) =>
                  setRetForm({ ...retForm, returnType: e.target.value as 'customer_return' | 'supplier_return' })
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="customer_return">Customer Return (Credit Note)</option>
                <option value="supplier_return">Supplier Return (Debit Supplier)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Medicine & Batch *</label>
              <select
                required
                value={retForm.batchId}
                onChange={(e) => {
                  const bid = e.target.value;
                  const b = batches.find((x) => x.id === Number(bid));
                  const rate = b ? parseFloat(b.sellingPricePerBase || '0') : 0;
                  setRetForm({
                    ...retForm,
                    batchId: bid,
                    refundAmount: Number((rate * retForm.qtyBase).toFixed(2)),
                  });
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select medicine batch</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.medicineName} · Batch {b.batchNumber} · Exp {b.expiryDate} (Stock: {b.qtyBase})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {retForm.returnType === 'customer_return' ? 'Customer (Optional)' : 'Supplier'}
              </label>
              {retForm.returnType === 'customer_return' ? (
                <select
                  value={retForm.customerId}
                  onChange={(e) => setRetForm({ ...retForm, customerId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={retForm.supplierId}
                  onChange={(e) => setRetForm({ ...retForm, supplierId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Batch Default Supplier</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Return Qty (Base Units)</label>
              <input
                type="number"
                min={1}
                required
                value={retForm.qtyBase}
                onChange={(e) => setRetForm({ ...retForm, qtyBase: Math.max(1, Number(e.target.value) || 1) })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Refund / Adjustment (NPR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                required
                value={retForm.refundAmount}
                onChange={(e) => setRetForm({ ...retForm, refundAmount: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">VAT Adjustment (NPR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={retForm.vatAdjustment}
                onChange={(e) => setRetForm({ ...retForm, vatAdjustment: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Reason *</label>
              <input
                required
                value={retForm.reason}
                onChange={(e) => setRetForm({ ...retForm, reason: e.target.value })}
                placeholder="e.g. Doctor changed dose / near-expiry"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            {retForm.returnType === 'customer_return' ? (
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={retForm.restocked}
                  onChange={(e) => setRetForm({ ...retForm, restocked: e.target.checked })}
                />
                <span>Restock unopened non-expired units back to batch inventory</span>
              </label>
            ) : (
              <span className="text-xs text-slate-500">Deducts units from batch and reduces supplier payable.</span>
            )}
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              Process Return
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
              Returns History ({returnsList.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                    <th className="py-2.5 px-3">Return No</th>
                    <th className="py-2.5 px-3">Medicine / Batch</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {returnsList.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        No returns recorded yet.
                      </td>
                    </tr>
                  ) : (
                    returnsList.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-mono-num">
                          <div className="font-semibold text-slate-900">{r.returnNo}</div>
                          <div className="text-[10px] text-slate-500">{r.returnType.replace('_', ' ')} · {r.returnDateBs}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{r.medicineName}</div>
                          <div className="text-[11px] text-slate-500">{r.batchNumber} · {r.reason}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-right">{r.qtyBase}</td>
                        <td className="py-2.5 px-3 font-mono-num text-right font-semibold">
                          {formatNpr(r.refundAmount, lang)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
              Issued Credit Notes ({creditNotes.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                    <th className="py-2.5 px-3">Credit Note No</th>
                    <th className="py-2.5 px-3">BS Date</th>
                    <th className="py-2.5 px-3 text-right">VAT Adj</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {creditNotes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        No credit notes issued yet.
                      </td>
                    </tr>
                  ) : (
                    creditNotes.map((cn) => (
                      <tr key={cn.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-mono-num font-semibold text-slate-900">{cn.creditNoteNo}</div>
                          <div className="text-[11px] text-slate-500">{cn.reason}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-slate-600">{cn.issueDateBs}</td>
                        <td className="py-2.5 px-3 font-mono-num text-right">{formatNpr(cn.vatAmount, lang)}</td>
                        <td className="py-2.5 px-3 font-mono-num text-right font-semibold">
                          {formatNpr(cn.totalAmount, lang)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // QR PAYMENTS MODULE
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Nepal QR Payments (eSewa · Khalti · Fonepay via RuDwar)
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Server-verified digital payment requests and daily reconciliation — never marks paid from unverified screenshots
        </p>
      </div>

      {/* Gateway Config Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {gateways.map((g) => (
          <div key={g.provider} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between">
              <span className="font-display font-semibold text-sm text-slate-900">{g.label}</span>
              <span className={`text-xs font-semibold ${g.configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                {g.configured ? 'Live Credentials Ready' : 'Credentials Needed'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-2 font-mono-num">
              Server Secrets: {g.requiredEnvVars.join(', ')}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {message && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <form onSubmit={handleGenerateQr} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="font-display font-semibold text-sm text-slate-900 flex items-center gap-2">
            <QrCode className="w-4 h-4 text-teal-700" />
            Create Payment QR Request
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Payment Provider</label>
              <div className="grid grid-cols-3 gap-2">
                {(['esewa', 'khalti', 'fonepay'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setQrProvider(p)}
                    className={`py-2 px-2 rounded-lg border font-semibold cursor-pointer ${
                      qrProvider === p
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {p === 'fonepay' ? 'Fonepay' : p === 'esewa' ? 'eSewa' : 'Khalti'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Amount (NPR)</label>
              <input
                type="number"
                min={1}
                step="0.01"
                required
                value={qrAmount}
                onChange={(e) => setQrAmount(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Invoice / Order Reference</label>
              <input
                value={qrRef}
                onChange={(e) => setQrRef(e.target.value)}
                placeholder="e.g. HCP-2083-0006"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              {busy ? 'Requesting...' : 'Generate Official QR Code'}
            </button>
          </div>

          {activeQrImg && (
            <div className="pt-4 border-t border-slate-200 flex flex-col items-center gap-2 text-center">
              <img src={activeQrImg} alt="Dynamic Payment QR" className="w-44 h-44 border border-slate-200 rounded-lg p-2" />
              <div className="font-mono-num text-xs font-semibold text-slate-900">{activeUuid}</div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVerifyTxn(activeUuid)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-lg cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Check Official Verification Status
              </button>
            </div>
          )}
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
            Digital Payment Reconciliation Log ({txns.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                  <th className="py-2.5 px-3">Transaction UUID</th>
                  <th className="py-2.5 px-3">Provider</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Verify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {txns.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No QR payment requests generated yet.
                    </td>
                  </tr>
                ) : (
                  txns.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 px-3 font-mono-num text-slate-900">
                        <div>{tx.transactionUuid}</div>
                        {tx.providerRefId && (
                          <div className="text-[10px] text-slate-500">Ref: {tx.providerRefId}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 uppercase font-medium text-slate-700">{tx.provider}</td>
                      <td className="py-2.5 px-3 font-mono-num text-right font-semibold">
                        {formatNpr(tx.amount, lang)}
                      </td>
                      <td className="py-2.5 px-3 capitalize">
                        <span
                          className={`font-semibold ${
                            tx.status === 'verified'
                              ? 'text-emerald-700'
                              : tx.status === 'failed'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {tx.status !== 'verified' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleVerifyTxn(tx.transactionUuid)}
                            className="px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[11px] font-medium cursor-pointer"
                          >
                            Verify API
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
