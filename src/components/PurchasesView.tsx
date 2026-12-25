import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr, todayAd } from '../lib/bsDate.ts';
import type { Lang } from '../lib/i18n.ts';
import type { MedicineItem, SupplierItem } from '../types/erp.ts';

interface PurchaseRow {
  id: number;
  purchaseNo: string;
  supplierInvoiceNo: string;
  supplierName: string;
  purchaseDate: string;
  purchaseDateBs: string;
  subtotal: string;
  vatAmount: string;
  grandTotal: string;
  paidAmount: string;
  dueAmount: string;
  paymentStatus: string;
}

interface PurchaseLineDraft {
  medicineId: number;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  qtyUnit: number;
  unitType: 'box' | 'strip' | 'bottle' | 'piece';
  ratePerUnit: number;
  sellingPricePerStrip: number;
  mrpPerStrip: number;
  vatPercent: number;
}

export function PurchasesView({ lang }: { lang: Lang }) {
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [showForm, setShowForm] = useState(false);

  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayAd());
  const [paidAmount, setPaidAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLineDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    try {
      const [pRes, sRes, mRes] = await Promise.all([
        authFetch('/api/purchases'),
        authFetch('/api/suppliers'),
        authFetch('/api/medicines'),
      ]);
      const pJson = (await pRes.json()) as { purchases?: PurchaseRow[] };
      const sJson = (await sRes.json()) as { suppliers?: SupplierItem[] };
      const mJson = (await mRes.json()) as { medicines?: MedicineItem[] };
      setPurchases(pJson.purchases || []);
      setSuppliers(sJson.suppliers || []);
      setMedicines(mJson.medicines || []);
    } catch {
      setError('Unable to load purchase data.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const addDraftLine = () => {
    const firstMed = medicines[0];
    if (!firstMed) return;
    setLines((prev) => [
      ...prev,
      {
        medicineId: firstMed.id,
        batchNumber: `B-${Date.now().toString().slice(-5)}`,
        mfgDate: todayAd(),
        expiryDate: '2028-06-30',
        qtyUnit: 10,
        unitType: (firstMed.unitType as PurchaseLineDraft['unitType']) || 'strip',
        ratePerUnit: 25,
        sellingPricePerStrip: 35,
        mrpPerStrip: 35,
        vatPercent: firstMed.isVatApplicable ? 13 : 0,
      },
    ]);
  };

  const grandTotal = lines.reduce((sum, l) => {
    const base = l.qtyUnit * l.ratePerUnit;
    const vat = (base * l.vatPercent) / 100;
    return sum + base + vat;
  }, 0);

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId || lines.length === 0) {
      setError('Select a supplier and add at least one medicine batch.');
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number(supplierId),
          supplierInvoiceNo,
          purchaseDate,
          paidAmount: paidAmount.trim() !== '' ? Number(paidAmount) : grandTotal,
          notes,
          items: lines,
        }),
      });
      const data = (await res.json()) as { purchase?: { purchaseNo: string }; error?: string };
      if (!res.ok) {
        setError(data.error || 'Purchase save failed.');
        return;
      }
      setShowForm(false);
      setLines([]);
      setSupplierInvoiceNo('');
      setPaidAmount('');
      setNotes('');
      setMessage(`Recorded purchase ${data.purchase?.purchaseNo} and updated batch inventory automatically.`);
      void load();
    } catch {
      setError('Failed to save purchase.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Supplier Purchases</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Buy by box, strip, or bottle — automatically creates batches, calculates tablet costs, and updates supplier dues
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowForm((v) => !v);
            if (!showForm && lines.length === 0) addDraftLine();
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          {showForm ? 'Close Entry Form' : 'New Purchase Entry'}
        </button>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

      {showForm && (
        <form onSubmit={handleCreatePurchase} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-display font-semibold text-base text-slate-900">Record Supplier Invoice</h2>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Supplier *</label>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Supplier</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Supplier Bill No.</label>
              <input
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="e.g. EMD-9021"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Purchase Date (AD)</label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Paid Amount (Blank = Full Paid, 0 = Credit)
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={grandTotal.toFixed(2)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 px-2">Medicine</th>
                  <th className="py-2 px-2">Batch No</th>
                  <th className="py-2 px-2">Expiry</th>
                  <th className="py-2 px-2">Unit</th>
                  <th className="py-2 px-2 text-right">Qty</th>
                  <th className="py-2 px-2 text-right">Cost/Unit</th>
                  <th className="py-2 px-2 text-right">Sell/Strip</th>
                  <th className="py-2 px-2 text-right">VAT%</th>
                  <th className="py-2 px-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((line, i) => (
                  <tr key={i}>
                    <td className="p-2">
                      <select
                        value={line.medicineId}
                        onChange={(e) => {
                          const mid = Number(e.target.value);
                          const m = medicines.find((x) => x.id === mid);
                          setLines((prev) =>
                            prev.map((row, idx) =>
                              idx === i
                                ? {
                                    ...row,
                                    medicineId: mid,
                                    vatPercent: m?.isVatApplicable ? 13 : 0,
                                  }
                                : row,
                            ),
                          );
                        }}
                        className="w-44 px-2 py-1.5 border border-slate-200 rounded bg-white"
                      >
                        {medicines.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.tabletsPerStrip}t/s)
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <input
                        required
                        value={line.batchNumber}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, batchNumber: e.target.value } : r)),
                          )
                        }
                        className="w-24 px-2 py-1.5 border border-slate-200 rounded font-mono-num"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="date"
                        required
                        value={line.expiryDate}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, expiryDate: e.target.value } : r)),
                          )
                        }
                        className="px-2 py-1.5 border border-slate-200 rounded font-mono-num"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={line.unitType}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) =>
                              idx === i
                                ? { ...r, unitType: e.target.value as PurchaseLineDraft['unitType'] }
                                : r,
                            ),
                          )
                        }
                        className="px-2 py-1.5 border border-slate-200 rounded bg-white"
                      >
                        <option value="strip">Strip</option>
                        <option value="box">Box</option>
                        <option value="bottle">Bottle</option>
                        <option value="piece">Piece</option>
                      </select>
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={1}
                        value={line.qtyUnit}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, qtyUnit: Math.max(1, Number(e.target.value)) } : r)),
                          )
                        }
                        className="w-16 px-2 py-1.5 border border-slate-200 rounded text-right font-mono-num"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={line.ratePerUnit}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, ratePerUnit: Number(e.target.value) } : r)),
                          )
                        }
                        className="w-20 px-2 py-1.5 border border-slate-200 rounded text-right font-mono-num"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={line.sellingPricePerStrip}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) =>
                              idx === i
                                ? {
                                    ...r,
                                    sellingPricePerStrip: Number(e.target.value),
                                    mrpPerStrip: Number(e.target.value),
                                  }
                                : r,
                            ),
                          )
                        }
                        className="w-20 px-2 py-1.5 border border-slate-200 rounded text-right font-mono-num"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={line.vatPercent}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, vatPercent: Number(e.target.value) } : r)),
                          )
                        }
                        className="w-14 px-2 py-1.5 border border-slate-200 rounded text-right font-mono-num"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={addDraftLine}
              className="px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-700/30 rounded-lg hover:bg-teal-50 cursor-pointer"
            >
              + Add Medicine Row
            </button>
            <div className="flex items-center gap-4">
              <div className="font-mono-num text-sm font-bold text-slate-900">
                Grand Total: {formatNpr(grandTotal, lang)}
              </div>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
              >
                {saving ? 'Saving Purchase...' : 'Save Purchase & Add Stock'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Purchase History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                <th className="py-3 px-4 font-medium">Purchase No</th>
                <th className="py-3 px-3 font-medium">Supplier / Invoice</th>
                <th className="py-3 px-3 font-medium">Date (BS / AD)</th>
                <th className="py-3 px-3 font-medium text-right">VAT</th>
                <th className="py-3 px-3 font-medium text-right">Grand Total</th>
                <th className="py-3 px-3 font-medium text-right">Paid</th>
                <th className="py-3 px-3 font-medium text-right">Due</th>
                <th className="py-3 px-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono-num font-semibold text-slate-900">{p.purchaseNo}</td>
                  <td className="py-3 px-3">
                    <div className="font-medium text-slate-900">{p.supplierName}</div>
                    <div className="text-[11px] text-slate-500 font-mono-num">
                      Bill: {p.supplierInvoiceNo || '-'}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono-num text-slate-600">
                    {p.purchaseDateBs} <span className="text-slate-400">/ {p.purchaseDate}</span>
                  </td>
                  <td className="py-3 px-3 font-mono-num text-right">{formatNpr(p.vatAmount, lang)}</td>
                  <td className="py-3 px-3 font-mono-num text-right font-semibold text-slate-900">
                    {formatNpr(p.grandTotal, lang)}
                  </td>
                  <td className="py-3 px-3 font-mono-num text-right text-emerald-700">
                    {formatNpr(p.paidAmount, lang)}
                  </td>
                  <td className="py-3 px-3 font-mono-num text-right text-amber-700">
                    {formatNpr(p.dueAmount, lang)}
                  </td>
                  <td className="py-3 px-4 capitalize font-medium text-slate-700">{p.paymentStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
