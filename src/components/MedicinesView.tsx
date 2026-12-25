import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Plus, Upload, Download, Barcode, Search, X, Trash2, PackagePlus } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatStripTablet, todayAd } from '../lib/bsDate.ts';
import { downloadCsv, parseCsvText } from '../lib/exportUtils.ts';
import type { MedicineItem } from '../types/erp.ts';

interface CategoryRef {
  id: number;
  name: string;
}

function defaultExpiryDate(): string {
  const now = new Date();
  now.setFullYear(now.getFullYear() + 2);
  return now.toISOString().slice(0, 10);
}

function BarcodeLabelModal({ med, onClose }: { med: MedicineItem; onClose: () => void }) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (svgRef.current && med.barcode) {
      try {
        JsBarcode(svgRef.current, med.barcode, {
          format: 'CODE128',
          width: 2,
          height: 55,
          displayValue: true,
          fontSize: 13,
        });
      } catch {
        // fallback if non-standard barcode chars
      }
    }
  }, [med.barcode]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display font-bold text-sm text-slate-900">Barcode Label</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div id="printable-area" className="p-4 border border-dashed border-slate-300 rounded-lg text-center bg-white">
          <div className="font-semibold text-sm text-slate-900">{med.name}</div>
          <div className="text-[11px] text-slate-500">
            {med.genericName} · Rack {med.rackLocation || '-'}
          </div>
          <div className="flex justify-center my-2">
            <svg ref={svgRef} />
          </div>
          {med.fefoBatch && (
            <div className="text-[11px] font-mono-num text-slate-700">
              MRP Rs. {med.fefoBatch.mrpPerStrip}/{med.unitType} · Mfg {med.fefoBatch.mfgDate} · Exp {med.fefoBatch.expiryDate}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 no-print">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 text-xs text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg cursor-pointer"
          >
            Print Barcode
          </button>
        </div>
      </div>
    </div>
  );
}

export function MedicinesView() {
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [categories, setCategories] = useState<CategoryRef[]>([]);
  const [manufacturers, setManufacturers] = useState<CategoryRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [barcodeMed, setBarcodeMed] = useState<MedicineItem | null>(null);
  const [addBatchMed, setAddBatchMed] = useState<MedicineItem | null>(null);
  const [removeTarget, setRemoveTarget] = useState<MedicineItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const makeInitialForm = () => ({
    code: '',
    barcode: '',
    name: '',
    genericName: '',
    categoryId: '',
    manufacturerId: '',
    dosageForm: 'Tablet',
    strength: '',
    unitType: 'strip',
    baseUnit: 'tablet',
    tabletsPerStrip: 10,
    stripsPerBox: 10,
    reorderLevelBase: 50,
    isVatApplicable: false,
    rackLocation: '',
    isPrescriptionRequired: false,
    // Initial stock batch with Mfg, Exp, Qty & Price
    batchNumber: `B-${Date.now().toString().slice(-5)}`,
    mfgDate: todayAd(),
    expiryDate: defaultExpiryDate(),
    qtyUnit: 10,
    qtyUnitType: 'strip' as 'strip' | 'tablet' | 'box' | 'bottle' | 'piece',
    purchasePrice: 20,
    sellingPrice: 30,
  });

  const [form, setForm] = useState(makeInitialForm);

  const [batchForm, setBatchForm] = useState({
    batchNumber: '',
    mfgDate: todayAd(),
    expiryDate: defaultExpiryDate(),
    qtyUnit: 10,
    qtyUnitType: 'strip' as 'strip' | 'tablet' | 'box' | 'bottle' | 'piece',
    purchasePrice: 20,
    sellingPrice: 30,
  });

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/medicines');
      const data = (await res.json()) as {
        medicines?: MedicineItem[];
        categories?: CategoryRef[];
        manufacturers?: CategoryRef[];
      };
      setMedicines(data.medicines || []);
      setCategories(data.categories || []);
      setManufacturers(data.manufacturers || []);
    } catch {
      setError('Unable to load medicines.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await authFetch('/api/medicines', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          categoryId: form.categoryId ? Number(form.categoryId) : null,
          manufacturerId: form.manufacturerId ? Number(form.manufacturerId) : null,
          qtyUnit: Number(form.qtyUnit || 0),
          purchasePrice: Number(form.purchasePrice || 0),
          sellingPrice: Number(form.sellingPrice || 0),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Could not create medicine.');
        return;
      }
      setShowAdd(false);
      setForm(makeInitialForm());
      setMessage('Medicine and initial batch (Mfg/Exp, Qty & Price) saved.');
      void load();
    } catch {
      setError('Failed to save medicine.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addBatchMed) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await authFetch(`/api/medicines/${addBatchMed.id}/batches`, {
        method: 'POST',
        body: JSON.stringify({
          ...batchForm,
          qtyUnit: Number(batchForm.qtyUnit),
          purchasePrice: Number(batchForm.purchasePrice),
          sellingPrice: Number(batchForm.sellingPrice),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Could not add batch.');
        return;
      }
      setMessage(`Added new stock batch to ${addBatchMed.name}.`);
      setAddBatchMed(null);
      void load();
    } catch {
      setError('Failed to add batch.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMedicine = async () => {
    if (!removeTarget) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await authFetch(`/api/medicines/${removeTarget.id}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { archived?: boolean; name?: string; error?: string };
      if (!res.ok) {
        setError(data.error || 'Unable to remove medicine.');
        return;
      }
      setMessage(
        data.archived
          ? `Removed ${removeTarget.name} from active inventory (past invoice history preserved).`
          : `Removed ${removeTarget.name} permanently from catalog.`,
      );
      setRemoveTarget(null);
      void load();
    } catch {
      setError('Failed to remove medicine.');
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');
    try {
      const text = await file.text();
      const rows = parseCsvText(text);
      if (rows.length === 0) {
        setError('CSV file has no valid data rows. Expected header columns: name, genericName, code, tabletsPerStrip.');
        return;
      }
      const res = await authFetch('/api/medicines/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      const data = (await res.json()) as { importedCount?: number; error?: string };
      if (!res.ok) {
        setError(data.error || 'Bulk import failed.');
        return;
      }
      setMessage(`Imported ${data.importedCount || 0} medicines successfully.`);
      void load();
    } catch {
      setError('Failed to import CSV file.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const filtered = medicines.filter((m) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      m.name.toLowerCase().includes(q) ||
      m.genericName.toLowerCase().includes(q) ||
      m.code.toLowerCase().includes(q) ||
      m.barcode.toLowerCase().includes(q)
    );
  });

  const perBaseSellPreview =
    form.tabletsPerStrip > 0 ? (Number(form.sellingPrice || 0) / form.tabletsPerStrip).toFixed(2) : '0.00';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Medicines Master</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Add or remove medicines with Mfg/Exp dates, quantity, purchase & selling price, strip/tablet config, and barcode labels
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv"
            onChange={handleCsvUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                'medicines-catalog',
                medicines.map((m) => ({
                  code: m.code,
                  barcode: m.barcode,
                  name: m.name,
                  genericName: m.genericName,
                  mfgDate: m.fefoBatch?.mfgDate || '',
                  expiryDate: m.fefoBatch?.expiryDate || '',
                  purchasePrice: m.fefoBatch?.purchasePricePerStrip || '',
                  sellingPrice: m.fefoBatch?.sellingPricePerStrip || '',
                  stockBase: m.totalStockBase,
                  tabletsPerStrip: m.tabletsPerStrip,
                  vatApplicable: m.isVatApplicable,
                  rack: m.rackLocation,
                })),
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => {
              setForm(makeInitialForm());
              setShowAdd(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Medicine
          </button>
        </div>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by brand, generic, code, or barcode..."
          className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                <th className="py-3 px-4 font-medium">Medicine & Generic</th>
                <th className="py-3 px-3 font-medium">FEFO Batch · Mfg / Exp</th>
                <th className="py-3 px-3 font-medium text-right">Price (Buy / Sell)</th>
                <th className="py-3 px-3 font-medium text-right">Available Qty</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Loading medicine database...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No medicines found. Click Add Medicine to create one.
                  </td>
                </tr>
              ) : (
                filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{m.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {m.genericName || m.categoryName || '-'} · <span className="font-mono-num">{m.code}</span> · Rack {m.rackLocation || '-'}
                        {m.isVatApplicable ? ' · 13% VAT' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono-num text-slate-700">
                      {m.fefoBatch ? (
                        <>
                          <div className="font-medium">{m.fefoBatch.batchNumber}</div>
                          <div className="text-[11px] text-slate-500">
                            Mfg {m.fefoBatch.mfgDate} · Exp {m.fefoBatch.expiryDate}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-400">No active batch</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      {m.fefoBatch ? (
                        <>
                          <div className="font-semibold text-slate-900">
                            Rs. {m.fefoBatch.sellingPricePerStrip}/{m.unitType}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Cost Rs. {m.fefoBatch.purchasePricePerStrip}
                            {m.tabletsPerStrip > 1 ? ` · Rs. ${Number(m.fefoBatch.sellingPricePerBase).toFixed(2)}/${m.baseUnit}` : ''}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      <div className={m.isLowStock ? 'text-amber-700 font-semibold' : 'text-slate-900 font-medium'}>
                        {formatStripTablet(m.totalStockBase, m.tabletsPerStrip, m.baseUnit)}
                      </div>
                      {m.expiredQtyBase > 0 && (
                        <div className="text-[10px] text-red-600">
                          +{m.expiredQtyBase} expired blocked
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAddBatchMed(m);
                            setBatchForm({
                              batchNumber: `B-${Date.now().toString().slice(-5)}`,
                              mfgDate: todayAd(),
                              expiryDate: defaultExpiryDate(),
                              qtyUnit: 10,
                              qtyUnitType: (m.unitType as typeof batchForm.qtyUnitType) || 'strip',
                              purchasePrice: m.fefoBatch ? parseFloat(m.fefoBatch.purchasePricePerStrip) : 20,
                              sellingPrice: m.fefoBatch ? parseFloat(m.fefoBatch.sellingPricePerStrip) : 30,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded-md text-[11px] text-teal-800 font-medium cursor-pointer"
                        >
                          <PackagePlus className="w-3.5 h-3.5" />
                          Stock
                        </button>
                        <button
                          type="button"
                          onClick={() => setBarcodeMed(m)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-200 hover:bg-slate-100 rounded-md text-[11px] text-slate-700 cursor-pointer"
                        >
                          <Barcode className="w-3.5 h-3.5" />
                          Label
                        </button>
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(m)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-red-200 hover:bg-red-50 rounded-md text-[11px] text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* Add Medicine Modal (includes Mfg Date, Exp Date, Qty & Price) */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-base text-slate-900">
                Add Medicine with Batch, Mfg/Exp Date, Qty & Price
              </h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Brand Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Nico 500mg"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Generic Name</label>
                <input
                  value={form.genericName}
                  onChange={(e) => setForm({ ...form, genericName: e.target.value })}
                  placeholder="e.g. Paracetamol 500mg"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Category</label>
                <select
                  value={form.categoryId}
                  onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Select category</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Manufacturer</label>
                <select
                  value={form.manufacturerId}
                  onChange={(e) => setForm({ ...form, manufacturerId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Select manufacturer</option>
                  {manufacturers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pack Unit / Base Unit</label>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={form.unitType}
                    onChange={(e) => {
                      const u = e.target.value as typeof form.qtyUnitType;
                      const perStrip = u === 'bottle' || u === 'piece' ? 1 : form.tabletsPerStrip;
                      setForm({ ...form, unitType: u, qtyUnitType: u, tabletsPerStrip: perStrip });
                    }}
                    className="px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="strip">Strip</option>
                    <option value="bottle">Bottle</option>
                    <option value="box">Box</option>
                    <option value="piece">Piece</option>
                  </select>
                  <select
                    value={form.baseUnit}
                    onChange={(e) => setForm({ ...form, baseUnit: e.target.value })}
                    className="px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="tablet">Tablet</option>
                    <option value="capsule">Capsule</option>
                    <option value="bottle">Bottle</option>
                    <option value="piece">Piece</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tabs / Strip</label>
                  <input
                    type="number"
                    min={1}
                    value={form.tabletsPerStrip}
                    onChange={(e) => setForm({ ...form, tabletsPerStrip: Math.max(1, Number(e.target.value) || 1) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rack</label>
                  <input
                    value={form.rackLocation}
                    onChange={(e) => setForm({ ...form, rackLocation: e.target.value })}
                    placeholder="A-04"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>

            {/* Batch, Mfg Date, Exp Date, Qty & Price Section */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="font-display font-semibold text-xs text-teal-800">
                Stock Batch, Mfg & Exp Dates, Quantity & Pricing
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Batch Number *</label>
                  <input
                    required
                    value={form.batchNumber}
                    onChange={(e) => setForm({ ...form, batchNumber: e.target.value })}
                    placeholder="e.g. B-2601"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mfg Date *</label>
                  <input
                    type="date"
                    required
                    value={form.mfgDate}
                    onChange={(e) => setForm({ ...form, mfgDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Expiry Date *</label>
                  <input
                    type="date"
                    required
                    value={form.expiryDate}
                    onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Quantity *</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      required
                      value={form.qtyUnit}
                      onChange={(e) => setForm({ ...form, qtyUnit: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                    />
                    <select
                      value={form.qtyUnitType}
                      onChange={(e) =>
                        setForm({ ...form, qtyUnitType: e.target.value as typeof form.qtyUnitType })
                      }
                      className="px-2 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="strip">Strip</option>
                      <option value="tablet">Tab</option>
                      <option value="box">Box</option>
                      <option value="bottle">Bottle</option>
                      <option value="piece">Piece</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Purchase Price (Rs/{form.unitType}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.purchasePrice}
                    onChange={(e) => setForm({ ...form, purchasePrice: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Selling Price / MRP (Rs/{form.unitType}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.sellingPrice}
                    onChange={(e) => setForm({ ...form, sellingPrice: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                  {form.tabletsPerStrip > 1 && (
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                      = Rs. {perBaseSellPreview} / {form.baseUnit}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-xs pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isVatApplicable}
                  onChange={(e) => setForm({ ...form, isVatApplicable: e.target.checked })}
                />
                <span>13% VAT Applicable</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isPrescriptionRequired}
                  onChange={(e) => setForm({ ...form, isPrescriptionRequired: e.target.checked })}
                />
                <span>Prescription Required (Rx)</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 text-xs text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {busy ? 'Saving...' : 'Save Medicine & Stock'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Stock Batch to Existing Medicine Modal */}
      {addBatchMed && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddBatchSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-base text-slate-900">
                Add Stock Batch · {addBatchMed.name}
              </h2>
              <button type="button" onClick={() => setAddBatchMed(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Batch Number *</label>
                <input
                  required
                  value={batchForm.batchNumber}
                  onChange={(e) => setBatchForm({ ...batchForm, batchNumber: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Quantity *</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    required
                    value={batchForm.qtyUnit}
                    onChange={(e) => setBatchForm({ ...batchForm, qtyUnit: Math.max(1, Number(e.target.value) || 1) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                  <select
                    value={batchForm.qtyUnitType}
                    onChange={(e) =>
                      setBatchForm({ ...batchForm, qtyUnitType: e.target.value as typeof batchForm.qtyUnitType })
                    }
                    className="px-2 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="strip">Strip</option>
                    <option value="tablet">Tab</option>
                    <option value="box">Box</option>
                    <option value="bottle">Bottle</option>
                    <option value="piece">Piece</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mfg Date *</label>
                <input
                  type="date"
                  required
                  value={batchForm.mfgDate}
                  onChange={(e) => setBatchForm({ ...batchForm, mfgDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Expiry Date *</label>
                <input
                  type="date"
                  required
                  value={batchForm.expiryDate}
                  onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Purchase Price (Rs/{addBatchMed.unitType})
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={batchForm.purchasePrice}
                  onChange={(e) => setBatchForm({ ...batchForm, purchasePrice: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Selling Price (Rs/{addBatchMed.unitType})
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={batchForm.sellingPrice}
                  onChange={(e) => setBatchForm({ ...batchForm, sellingPrice: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddBatchMed(null)}
                className="px-4 py-2 text-xs text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
              >
                {busy ? 'Adding...' : 'Add Stock Batch'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Remove Medicine Confirmation Modal */}
      {removeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h2 className="font-display font-bold text-base text-slate-900">
              Remove Medicine?
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to remove <span className="font-semibold text-slate-900">{removeTarget.name}</span> ({removeTarget.code})? It will be removed from POS billing and active inventory. Any past sales or purchase records remain intact for accounting compliance.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="px-4 py-2 text-xs text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemoveMedicine()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                {busy ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {barcodeMed && <BarcodeLabelModal med={barcodeMed} onClose={() => setBarcodeMed(null)} />}
    </div>
  );
}
