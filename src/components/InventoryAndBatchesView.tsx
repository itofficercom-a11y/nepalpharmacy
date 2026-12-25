import React, { useEffect, useState } from 'react';
import { Download, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr, formatStripTablet } from '../lib/bsDate.ts';
import { downloadCsv } from '../lib/exportUtils.ts';
import type { Lang } from '../lib/i18n.ts';
import type { BatchItem } from '../types/erp.ts';

interface StockMovementRow {
  id: number;
  medicineName: string;
  batchNumber: string;
  movementType: string;
  qtyBaseDelta: number;
  referenceNo: string;
  reason: string;
  createdAt: string;
}

interface InventoryAndBatchesViewProps {
  mode: 'inventory' | 'batches';
  lang: Lang;
}

export function InventoryAndBatchesView({ mode, lang }: InventoryAndBatchesViewProps) {
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [bucket, setBucket] = useState<'all' | 'expired' | 'within_30' | 'within_60' | 'within_90' | 'safe'>('all');
  const [search, setSearch] = useState('');
  const [showMovements, setShowMovements] = useState(false);

  const [adjustTarget, setAdjustTarget] = useState<BatchItem | null>(null);
  const [removeBatchTarget, setRemoveBatchTarget] = useState<BatchItem | null>(null);
  const [adjType, setAdjType] = useState<'adjustment_in' | 'adjustment_out' | 'damaged' | 'expired_writeoff'>('adjustment_out');
  const [adjQty, setAdjQty] = useState(1);
  const [adjReason, setAdjReason] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [bRes, mRes] = await Promise.all([
        authFetch('/api/batches'),
        authFetch('/api/stock-movements'),
      ]);
      const bJson = (await bRes.json()) as { batches?: BatchItem[] };
      const mJson = (await mRes.json()) as { movements?: StockMovementRow[] };
      setBatches(bJson.batches || []);
      setMovements(mJson.movements || []);
    } catch {
      setError('Unable to load batch & stock data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/batches/adjust', {
        method: 'POST',
        body: JSON.stringify({
          batchId: adjustTarget.id,
          movementType: adjType,
          qtyBase: adjQty,
          reason: adjReason || adjType,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Adjustment failed.');
        return;
      }
      setAdjustTarget(null);
      setAdjReason('');
      setAdjQty(1);
      setMessage('Stock adjustment saved and recorded in stock ledger.');
      void load();
    } catch {
      setError('Unable to save adjustment.');
    }
  };

  const handleRemoveBatch = async () => {
    if (!removeBatchTarget) return;
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/batches/${removeBatchTarget.id}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Could not remove batch.');
        return;
      }
      setMessage(`Removed batch ${removeBatchTarget.batchNumber} of ${removeBatchTarget.medicineName}.`);
      setRemoveBatchTarget(null);
      void load();
    } catch {
      setError('Unable to remove batch.');
    }
  };

  const filtered = batches.filter((b) => {
    if (bucket !== 'all' && b.expiryBucket !== bucket) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        (b.medicineName || '').toLowerCase().includes(q) ||
        b.batchNumber.toLowerCase().includes(q) ||
        (b.medicineCode || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalCostVal = filtered.reduce((s, b) => s + (b.stockValueCost || 0), 0);
  const totalRetailVal = filtered.reduce((s, b) => s + (b.stockValueRetail || 0), 0);
  const counts = {
    expired: batches.filter((b) => b.qtyBase > 0 && b.expiryBucket === 'expired').length,
    within_30: batches.filter((b) => b.qtyBase > 0 && b.expiryBucket === 'within_30').length,
    within_60: batches.filter((b) => b.qtyBase > 0 && b.expiryBucket === 'within_60').length,
    within_90: batches.filter((b) => b.qtyBase > 0 && b.expiryBucket === 'within_90').length,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {mode === 'batches' ? 'Batch & Expiry Management (FEFO)' : 'Inventory & Stock Valuation'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {mode === 'batches'
              ? 'Earliest-expiry batches automatically sell first; expired stock is locked from POS billing'
              : 'Strip/tablet batch quantities, cost vs retail valuation, physical stock adjustments & movements'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMovements((v) => !v)}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            {showMovements ? 'Show Batch Stock' : 'Stock Movement Log'}
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                mode === 'batches' ? 'expiry-report' : 'stock-valuation',
                filtered.map((b) => ({
                  Medicine: b.medicineName,
                  Batch: b.batchNumber,
                  MfgDate: b.mfgDate,
                  ExpiryDate: b.expiryDate,
                  DaysLeft: b.daysLeft,
                  QtyBase: b.qtyBase,
                  PurchaseStrip: b.purchasePricePerStrip,
                  SellingStrip: b.sellingPricePerStrip,
                  CostValue: b.stockValueCost,
                  RetailValue: b.stockValueRetail,
                  Status: b.expiryBucket,
                })),
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Valuation & Expiry Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Cost Valuation</div>
          <div className="font-mono-num text-base font-bold text-slate-900 mt-1">
            {formatNpr(totalCostVal, lang)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Retail Valuation</div>
          <div className="font-mono-num text-base font-bold text-teal-700 mt-1">
            {formatNpr(totalRetailVal, lang)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Already Expired</div>
          <div className="font-mono-num text-base font-bold text-red-700 mt-1">{counts.expired} batches</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Expiring ≤30d</div>
          <div className="font-mono-num text-base font-bold text-red-600 mt-1">{counts.within_30} batches</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Expiring ≤60d</div>
          <div className="font-mono-num text-base font-bold text-amber-700 mt-1">{counts.within_60} batches</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Expiring ≤90d</div>
          <div className="font-mono-num text-base font-bold text-slate-800 mt-1">{counts.within_90} batches</div>
        </div>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

      {showMovements ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
            Recent Stock Movements Audit Log
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                  <th className="py-2.5 px-4 font-medium">Medicine</th>
                  <th className="py-2.5 px-3 font-medium">Batch</th>
                  <th className="py-2.5 px-3 font-medium">Movement</th>
                  <th className="py-2.5 px-3 font-medium text-right">Qty Delta (Base)</th>
                  <th className="py-2.5 px-3 font-medium">Reference</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((mv) => (
                  <tr key={mv.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{mv.medicineName}</td>
                    <td className="py-2.5 px-3 font-mono-num text-slate-600">{mv.batchNumber}</td>
                    <td className="py-2.5 px-3 capitalize text-slate-700">{mv.movementType.replace('_', ' ')}</td>
                    <td className={`py-2.5 px-3 font-mono-num text-right font-semibold ${mv.qtyBaseDelta >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {mv.qtyBaseDelta >= 0 ? `+${mv.qtyBaseDelta}` : mv.qtyBaseDelta}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-slate-500">{mv.referenceNo}</td>
                    <td className="py-2.5 px-4 text-slate-600">{mv.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {(
                [
                  ['all', 'All Batches'],
                  ['expired', 'Expired'],
                  ['within_30', '≤ 30 Days'],
                  ['within_60', '≤ 60 Days'],
                  ['within_90', '≤ 90 Days'],
                  ['safe', 'Healthy (>90d)'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setBucket(k)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    bucket === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter medicine or batch..."
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg w-full sm:w-64"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                    <th className="py-3 px-4 font-medium">Medicine</th>
                    <th className="py-3 px-3 font-medium">Batch / Mfg / Expiry</th>
                    <th className="py-3 px-3 font-medium">Expiry Status</th>
                    <th className="py-3 px-3 font-medium text-right">Stock (Strips & Tabs)</th>
                    <th className="py-3 px-3 font-medium text-right">Cost / Sell (Strip)</th>
                    <th className="py-3 px-3 font-medium text-right">Cost Value</th>
                    <th className="py-3 px-4 font-medium text-right">Adjust</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Loading batch inventory...
                      </td>
                    </tr>
                  ) : (
                    filtered.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{b.medicineName}</div>
                          <div className="text-[11px] text-slate-500">{b.genericName}</div>
                        </td>
                        <td className="py-3 px-3 font-mono-num text-slate-700">
                          <div className="font-medium">{b.batchNumber}</div>
                          <div className="text-[11px] text-slate-500">
                            {b.mfgDate} → {b.expiryDate}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono-num">
                          <span
                            className={`font-semibold ${
                              b.expiryBucket === 'expired'
                                ? 'text-red-700'
                                : b.expiryBucket === 'within_30'
                                  ? 'text-red-600'
                                  : b.expiryBucket === 'within_60'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                            }`}
                          >
                            {b.expiryBucket === 'expired'
                              ? 'EXPIRED (Blocked)'
                              : `${b.daysLeft}d left`}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num text-slate-900">
                          {formatStripTablet(b.qtyBase, b.tabletsPerStrip || 1, b.baseUnit || 'tab')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num text-slate-600">
                          Rs. {b.purchasePricePerStrip} / Rs. {b.sellingPricePerStrip}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-900">
                          {formatNpr(b.stockValueCost || 0, lang)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustTarget(b);
                                setAdjType(b.expiryBucket === 'expired' ? 'expired_writeoff' : 'adjustment_out');
                                setAdjQty(b.expiryBucket === 'expired' ? Math.max(1, b.qtyBase) : 1);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded-md text-[11px] text-slate-700 cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              Adjust
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoveBatchTarget(b)}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-red-200 hover:bg-red-50 rounded-md text-[11px] text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-base text-slate-900">
                Stock Adjustment · {adjustTarget.batchNumber}
              </h2>
              <button type="button" onClick={() => setAdjustTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              {adjustTarget.medicineName} · Current stock: <span className="font-mono-num font-semibold">{adjustTarget.qtyBase} {adjustTarget.baseUnit || 'units'}</span>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Adjustment Type</label>
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="adjustment_in">Physical Count Surplus (+ Add)</option>
                  <option value="adjustment_out">Physical Count Shortage (- Deduct)</option>
                  <option value="damaged">Damaged / Broken Stock (- Deduct)</option>
                  <option value="expired_writeoff">Expired Stock Write-Off (- Deduct)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Quantity ({adjustTarget.baseUnit || 'base units'})
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={adjQty}
                  onChange={(e) => setAdjQty(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reason / Verification Note</label>
                <input
                  type="text"
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Monthly shelf verification / expired write-off"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-3.5 py-2 text-xs bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg cursor-pointer"
              >
                Apply Adjustment
              </button>
            </div>
          </form>
        </div>
      )}
      {removeBatchTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h2 className="font-display font-bold text-base text-slate-900">
              Remove Batch {removeBatchTarget.batchNumber}?
            </h2>
            <p className="text-xs text-slate-600">
              Remove batch <span className="font-mono-num font-semibold">{removeBatchTarget.batchNumber}</span> ({removeBatchTarget.medicineName}, Exp {removeBatchTarget.expiryDate}) from active inventory?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemoveBatchTarget(null)}
                className="px-3.5 py-2 text-xs bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRemoveBatch()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                Confirm Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
