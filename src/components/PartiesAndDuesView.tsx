import React, { useEffect, useState } from 'react';
import { Plus, FileText, Printer, Search, X } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr } from '../lib/bsDate.ts';
import type { Lang } from '../lib/i18n.ts';
import type { CustomerItem, SupplierItem } from '../types/erp.ts';

interface LedgerEntry {
  id: number;
  entryType: string;
  referenceNo: string;
  debit: string;
  credit: string;
  balanceAfter: string;
  paymentMethod: string;
  notes: string;
  entryDate: string;
  entryDateBs: string;
}

interface PartiesAndDuesViewProps {
  mode: 'customers' | 'customer_dues' | 'suppliers' | 'supplier_dues';
  lang: Lang;
}

export function PartiesAndDuesView({ mode, lang }: PartiesAndDuesViewProps) {
  const isCustomer = mode === 'customers' || mode === 'customer_dues';
  const duesOnly = mode === 'customer_dues' || mode === 'supplier_dues';

  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);

  const [selectedPartyId, setSelectedPartyId] = useState<number | null>(null);
  const [selectedPartyName, setSelectedPartyName] = useState('');
  const [selectedBalance, setSelectedBalance] = useState(0);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);

  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [newForm, setNewForm] = useState({
    name: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    panNumber: '',
    creditLimit: '25000',
    opening: '0',
  });

  const load = async () => {
    try {
      const endpoint = isCustomer ? '/api/customers' : '/api/suppliers';
      const res = await authFetch(endpoint);
      const data = (await res.json()) as { customers?: CustomerItem[]; suppliers?: SupplierItem[] };
      if (isCustomer) setCustomers(data.customers || []);
      else setSuppliers(data.suppliers || []);
    } catch {
      setError('Unable to load accounts.');
    }
  };

  useEffect(() => {
    setSelectedPartyId(null);
    setLedger([]);
    void load();
  }, [mode]);

  const openLedger = async (id: number, name: string, balance: number) => {
    setSelectedPartyId(id);
    setSelectedPartyName(name);
    setSelectedBalance(balance);
    setPayAmount(balance > 0 ? balance.toFixed(2) : '');
    setError('');
    try {
      const res = await authFetch(
        isCustomer ? `/api/customers/${id}/ledger` : `/api/suppliers/${id}/ledger`,
      );
      const data = (await res.json()) as { ledger?: LedgerEntry[] };
      setLedger(data.ledger || []);
    } catch {
      setError('Unable to load account statement.');
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPartyId || Number(payAmount) <= 0) return;
    setError('');
    setMessage('');
    try {
      const res = await authFetch(
        isCustomer
          ? `/api/customers/${selectedPartyId}/payments`
          : `/api/suppliers/${selectedPartyId}/payments`,
        {
          method: 'POST',
          body: JSON.stringify({
            amount: Number(payAmount),
            paymentMethod: payMethod,
            referenceNo: payRef,
            notes: payNotes,
          }),
        },
      );
      const data = (await res.json()) as {
        customer?: CustomerItem;
        supplier?: SupplierItem;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Payment failed.');
        return;
      }
      const nextBal = isCustomer
        ? parseFloat(data.customer?.currentDue || '0')
        : parseFloat(data.supplier?.currentBalance || '0');
      setMessage(`Recorded payment of ${formatNpr(payAmount, lang)} for ${selectedPartyName}.`);
      setPayRef('');
      setPayNotes('');
      await load();
      await openLedger(selectedPartyId, selectedPartyName, nextBal);
    } catch {
      setError('Failed to record payment.');
    }
  };

  const handleAddParty = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await authFetch(isCustomer ? '/api/customers' : '/api/suppliers', {
        method: 'POST',
        body: JSON.stringify(
          isCustomer
            ? {
                name: newForm.name,
                phone: newForm.phone,
                email: newForm.email,
                address: newForm.address,
                panNumber: newForm.panNumber,
                creditLimit: Number(newForm.creditLimit || 25000),
                openingDue: Number(newForm.opening || 0),
              }
            : {
                name: newForm.name,
                contactPerson: newForm.contactPerson,
                phone: newForm.phone,
                email: newForm.email,
                address: newForm.address,
                panNumber: newForm.panNumber,
                openingBalance: Number(newForm.opening || 0),
              },
        ),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Could not save account.');
        return;
      }
      setShowAdd(false);
      setNewForm({
        name: '',
        contactPerson: '',
        phone: '',
        email: '',
        address: '',
        panNumber: '',
        creditLimit: '25000',
        opening: '0',
      });
      void load();
    } catch {
      setError('Failed to create account.');
    }
  };

  const list = isCustomer
    ? customers.map((c) => ({
        id: c.id,
        name: c.name,
        sub: c.address || c.email,
        phone: c.phone,
        pan: c.panNumber,
        balance: parseFloat(c.currentDue || '0'),
        limit: parseFloat(c.creditLimit || '0'),
      }))
    : suppliers.map((s) => ({
        id: s.id,
        name: s.name,
        sub: s.contactPerson ? `${s.contactPerson} · ${s.address}` : s.address,
        phone: s.phone,
        pan: s.panNumber,
        balance: parseFloat(s.currentBalance || '0'),
        limit: 0,
      }));

  const filtered = list.filter((p) => {
    if (duesOnly && p.balance <= 0) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return p.name.toLowerCase().includes(q) || p.phone.toLowerCase().includes(q);
    }
    return true;
  });

  const totalOutstanding = filtered.reduce((s, p) => s + p.balance, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {mode === 'customer_dues'
              ? 'Customer Dues (उधारो खाता)'
              : mode === 'customers'
                ? 'Customers Directory'
                : mode === 'supplier_dues'
                  ? 'Supplier Payables & Dues'
                  : 'Suppliers Directory'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Total Outstanding: <span className="font-mono-num font-semibold text-amber-700">{formatNpr(totalOutstanding, lang)}</span> · {filtered.length} accounts
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add {isCustomer ? 'Customer' : 'Supplier'}
        </button>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left List */}
        <div className="lg:col-span-6 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${isCustomer ? 'customer' : 'supplier'} by name or phone...`}
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No matching accounts found.
              </div>
            ) : (
              filtered.map((p) => (
                <div
                  key={p.id}
                  className={`p-4 flex items-center justify-between gap-3 hover:bg-slate-50 ${
                    selectedPartyId === p.id ? 'bg-teal-50/70' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 truncate">{p.name}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {p.phone || 'No phone'} {p.sub ? `· ${p.sub}` : ''} {p.pan ? `· PAN ${p.pan}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0 flex items-center gap-3">
                    <div>
                      <div className={`font-mono-num text-sm font-bold ${p.balance > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {formatNpr(p.balance, lang)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {isCustomer ? 'Due' : 'Payable'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openLedger(p.id, p.name, p.balance)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:border-teal-700 text-slate-700 rounded-lg cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Ledger
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Statement & Payment Settlement Panel */}
        <div className="lg:col-span-6">
          {!selectedPartyId ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              Select any account on the left and click <span className="font-semibold text-slate-700">Ledger</span> to view their full statement, print a due statement, or record partial/full payments.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="font-display font-bold text-base text-slate-900">
                    {selectedPartyName}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Current Outstanding:{' '}
                    <span className="font-mono-num font-bold text-amber-700">
                      {formatNpr(selectedBalance, lang)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Statement
                </button>
              </div>

              {/* Payment Form */}
              {selectedBalance > 0 && (
                <form onSubmit={handleRecordPayment} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="text-xs font-semibold text-slate-900">
                    {isCustomer ? 'Record Customer Payment (Receive Udharo)' : 'Record Supplier Payment'}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      max={selectedBalance}
                      required
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder="Amount"
                      className="px-3 py-2 bg-white border border-slate-200 rounded-lg font-mono-num"
                    />
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value)}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="cash">Cash</option>
                      <option value="bank">Bank Transfer</option>
                      <option value="esewa">eSewa</option>
                      <option value="khalti">Khalti</option>
                      <option value="fonepay">Fonepay</option>
                    </select>
                    <input
                      type="text"
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder="Receipt / Ref No"
                      className="px-3 py-2 bg-white border border-slate-200 rounded-lg font-mono-num"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={payNotes}
                      onChange={(e) => setPayNotes(e.target.value)}
                      placeholder="Remarks (optional)"
                      className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Save Payment
                    </button>
                  </div>
                </form>
              )}

              {/* Printable Ledger Table */}
              <div id="printable-area">
                <div className="hidden print:block mb-3">
                  <h2 className="font-bold text-base">Account Statement — {selectedPartyName}</h2>
                  <p className="text-xs">Current Balance: {formatNpr(selectedBalance, lang)}</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left">
                        <th className="py-2 font-medium">BS Date</th>
                        <th className="py-2 font-medium">Ref / Details</th>
                        <th className="py-2 font-medium text-right">Debit</th>
                        <th className="py-2 font-medium text-right">Credit</th>
                        <th className="py-2 font-medium text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ledger.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-500">
                            No ledger transactions yet.
                          </td>
                        </tr>
                      ) : (
                        ledger.map((row) => (
                          <tr key={row.id}>
                            <td className="py-2 font-mono-num text-slate-600">{row.entryDateBs}</td>
                            <td className="py-2">
                              <div className="font-medium text-slate-900">{row.referenceNo}</div>
                              <div className="text-[11px] text-slate-500">{row.notes}</div>
                            </td>
                            <td className="py-2 font-mono-num text-right text-slate-700">
                              {parseFloat(row.debit) > 0 ? formatNpr(row.debit, lang) : '-'}
                            </td>
                            <td className="py-2 font-mono-num text-right text-emerald-700">
                              {parseFloat(row.credit) > 0 ? formatNpr(row.credit, lang) : '-'}
                            </td>
                            <td className="py-2 font-mono-num text-right font-semibold text-slate-900">
                              {formatNpr(row.balanceAfter, lang)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add Customer / Supplier Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddParty}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-base text-slate-900">
                Add New {isCustomer ? 'Customer' : 'Supplier'}
              </h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full / Business Name *</label>
                <input
                  required
                  value={newForm.name}
                  onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              {!isCustomer && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Contact Person</label>
                  <input
                    value={newForm.contactPerson}
                    onChange={(e) => setNewForm({ ...newForm, contactPerson: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Phone</label>
                <input
                  value={newForm.phone}
                  onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">PAN Number</label>
                <input
                  value={newForm.panNumber}
                  onChange={(e) => setNewForm({ ...newForm, panNumber: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Address</label>
                <input
                  value={newForm.address}
                  onChange={(e) => setNewForm({ ...newForm, address: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              {isCustomer && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Credit Limit (NPR)</label>
                  <input
                    type="number"
                    value={newForm.creditLimit}
                    onChange={(e) => setNewForm({ ...newForm, creditLimit: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Opening Balance (NPR)</label>
                <input
                  type="number"
                  value={newForm.opening}
                  onChange={(e) => setNewForm({ ...newForm, opening: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3.5 py-2 text-xs bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg cursor-pointer"
              >
                Save Account
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
