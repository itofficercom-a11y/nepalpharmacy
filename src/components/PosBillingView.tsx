import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Search,
  Trash2,
  PauseCircle,
  PlayCircle,
  Printer,
  QrCode,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatNpr, formatStripTablet, todayBs } from '../lib/bsDate.ts';
import { t, type Lang } from '../lib/i18n.ts';
import type {
  CustomerItem,
  MedicineItem,
  PharmacyInfo,
  SaleLineItem,
  SaleRecord,
} from '../types/erp.ts';
import { InvoicePrintModal } from './InvoicePrintModal.tsx';

interface CartLine {
  medicine: MedicineItem;
  batchId: number;
  batchNumber: string;
  expiryDate: string;
  qtySold: number;
  unitType: 'tablet' | 'capsule' | 'strip' | 'box' | 'bottle' | 'piece';
  discountPercent: number;
}

interface QrSession {
  transactionUuid: string;
  provider: 'esewa' | 'khalti' | 'fonepay';
  amount: number;
  status: string;
  qrDataUrl: string;
  gatewayConfigured: boolean;
  message: string;
}

interface PosBillingViewProps {
  lang: Lang;
  pharmacy: PharmacyInfo | null;
  resumeSaleId: number | null;
  onClearResume: () => void;
}

export function PosBillingView({
  lang,
  pharmacy,
  resumeSaleId,
  onClearResume,
}: PosBillingViewProps) {
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [suspendedSales, setSuspendedSales] = useState<SaleRecord[]>([]);
  const [showSuspended, setShowSuspended] = useState(false);

  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [cart, setCart] = useState<CartLine[]>([]);

  const [invoiceType, setInvoiceType] = useState<'PAN' | 'VAT'>(
    pharmacy?.isVatRegistered ? 'VAT' : 'PAN',
  );
  const [customerId, setCustomerId] = useState<number | ''>('');
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [customerPan, setCustomerPan] = useState('');
  const [prescriptionRef, setPrescriptionRef] = useState('');
  const [billDiscountPct, setBillDiscountPct] = useState(0);

  const [paymentMethod, setPaymentMethod] = useState<
    'cash' | 'credit' | 'esewa' | 'khalti' | 'fonepay' | 'mixed'
  >('cash');
  const [paidAmountInput, setPaidAmountInput] = useState('');
  const [qrSession, setQrSession] = useState<QrSession | null>(null);
  const [qrLoading, setQrLoading] = useState(false);

  const [activeResumedId, setActiveResumedId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [printedInvoice, setPrintedInvoice] = useState<{
    sale: SaleRecord;
    items: SaleLineItem[];
    pharmacy: PharmacyInfo | null;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const vatRate = parseFloat(pharmacy?.defaultVatPercent || '13') || 13;

  const loadPosCatalog = useCallback(async () => {
    try {
      const [medRes, custRes, suspRes] = await Promise.all([
        authFetch('/api/medicines'),
        authFetch('/api/customers'),
        authFetch('/api/sales?status=suspended'),
      ]);
      const medJson = (await medRes.json()) as { medicines?: MedicineItem[] };
      const custJson = (await custRes.json()) as { customers?: CustomerItem[] };
      const suspJson = (await suspRes.json()) as { sales?: SaleRecord[] };
      setMedicines(medJson.medicines || []);
      setCustomers(custJson.customers || []);
      setSuspendedSales(suspJson.sales || []);
    } catch (err) {
      console.error('POS load failed:', err);
    }
  }, []);

  useEffect(() => {
    void loadPosCatalog();
    searchInputRef.current?.focus();
  }, [loadPosCatalog]);

  // Resume suspended bill if requested from Sales History
  const handleResumeSuspended = useCallback(
    async (saleId: number) => {
      try {
        const res = await authFetch(`/api/sales/${saleId}`);
        const data = (await res.json()) as { sale?: SaleRecord; items?: SaleLineItem[] };
        if (!res.ok || !data.sale || !data.items) return;

        const restoredLines: CartLine[] = [];
        for (const it of data.items) {
          const med = medicines.find((m) => m.id === it.medicineId);
          if (med && med.fefoBatch) {
            restoredLines.push({
              medicine: med,
              batchId: it.batchId || med.fefoBatch.id,
              batchNumber: it.batchNumber || med.fefoBatch.batchNumber,
              expiryDate: it.expiryDate || med.fefoBatch.expiryDate,
              qtySold: Number(it.qtySold) || 1,
              unitType: (it.unitType as CartLine['unitType']) || 'strip',
              discountPercent: 0,
            });
          }
        }
        setCart(restoredLines);
        setCustomerId(data.sale.customerId ?? '');
        setWalkInName(data.sale.customerId ? '' : data.sale.customerName);
        setWalkInPhone(data.sale.customerPhone || '');
        setPrescriptionRef(data.sale.prescriptionRef || '');
        setBillDiscountPct(parseFloat(data.sale.discountPercent || '0') || 0);
        setActiveResumedId(saleId);
        setShowSuspended(false);
        setSuccessMsg(`Resumed suspended bill ${data.sale.invoiceNo}`);
        onClearResume();
      } catch (err) {
        console.error('Resume suspended error:', err);
      }
    },
    [medicines, onClearResume],
  );

  useEffect(() => {
    if (resumeSaleId && medicines.length > 0) {
      void handleResumeSuspended(resumeSaleId);
    }
  }, [resumeSaleId, medicines.length, handleResumeSuspended]);

  const filteredMeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return medicines.slice(0, 12);
    return medicines
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.genericName.toLowerCase().includes(q) ||
          m.code.toLowerCase().includes(q) ||
          m.barcode.toLowerCase().includes(q),
      )
      .slice(0, 15);
  }, [medicines, query]);

  const addMedicineToCart = useCallback((med: MedicineItem) => {
    setError('');
    if (!med.fefoBatch || med.totalStockBase <= 0) {
      setError(
        `${med.name} has no sellable non-expired stock.${med.expiredQtyBase > 0 ? ` (${med.expiredQtyBase} expired units blocked from sale)` : ''}`,
      );
      return;
    }

    const defaultUnit = (med.unitType as CartLine['unitType']) || 'strip';

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.medicine.id === med.id && c.unitType === defaultUnit);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qtySold: next[idx].qtySold + 1 };
        return next;
      }
      return [
        ...prev,
        {
          medicine: med,
          batchId: med.fefoBatch!.id,
          batchNumber: med.fefoBatch!.batchNumber,
          expiryDate: med.fefoBatch!.expiryDate,
          qtySold: 1,
          unitType: defaultUnit,
          discountPercent: 0,
        },
      ];
    });
    setQuery('');
    setHighlightIdx(0);
    searchInputRef.current?.focus();
  }, []);

  // Calculate totals identically to backend
  const totals = useMemo(() => {
    let subtotal = 0;
    let totalDiscount = 0;
    let taxableAmount = 0;
    let nonTaxableAmount = 0;
    let vatAmount = 0;

    const lineCalcs = cart.map((line) => {
      const batch =
        line.medicine.batches.find((b) => b.id === line.batchId) || line.medicine.fefoBatch;
      const perStrip = Math.max(1, line.medicine.tabletsPerStrip || 1);
      const perBox = Math.max(1, line.medicine.stripsPerBox || 1);
      const sellBase = parseFloat(batch?.sellingPricePerBase || '0');
      const sellStrip = parseFloat(batch?.sellingPricePerStrip || String(sellBase * perStrip));

      let qtyBase = Math.round(line.qtySold);
      let displayRate = sellBase;
      if (line.unitType === 'strip') {
        qtyBase = Math.round(line.qtySold * perStrip);
        displayRate = sellStrip;
      } else if (line.unitType === 'box') {
        qtyBase = Math.round(line.qtySold * perStrip * perBox);
        displayRate = sellStrip * perBox;
      }

      const gross = Number((qtyBase * sellBase).toFixed(2));
      const discPct = Math.min(50, Math.max(0, line.discountPercent + billDiscountPct));
      const discAmt = Number(((gross * discPct) / 100).toFixed(2));
      const net = Number((gross - discAmt).toFixed(2));
      const applyVat = invoiceType === 'VAT' && line.medicine.isVatApplicable;
      const vat = applyVat ? Number(((net * vatRate) / 100).toFixed(2)) : 0;
      const total = Number((net + vat).toFixed(2));

      subtotal += gross;
      totalDiscount += discAmt;
      if (applyVat) {
        taxableAmount += net;
        vatAmount += vat;
      } else {
        nonTaxableAmount += net;
      }

      return { qtyBase, displayRate, gross, discAmt, vat, total, applyVat };
    });

    const grandTotal = Number((taxableAmount + nonTaxableAmount + vatAmount).toFixed(2));
    return {
      lineCalcs,
      subtotal: Number(subtotal.toFixed(2)),
      totalDiscount: Number(totalDiscount.toFixed(2)),
      taxableAmount: Number(taxableAmount.toFixed(2)),
      nonTaxableAmount: Number(nonTaxableAmount.toFixed(2)),
      vatAmount: Number(vatAmount.toFixed(2)),
      grandTotal,
    };
  }, [cart, billDiscountPct, invoiceType, vatRate]);

  const handleSubmitBill = useCallback(
    async (status: 'completed' | 'suspended') => {
      if (cart.length === 0) {
        setError('Add at least one medicine to the bill first.');
        return;
      }
      setError('');
      setSuccessMsg('');
      setSubmitting(true);
      try {
        const numericPaid =
          paidAmountInput.trim() !== ''
            ? Number(paidAmountInput)
            : paymentMethod === 'credit'
              ? 0
              : totals.grandTotal;

        const paymentsPayload: {
          method: string;
          amount: number;
          referenceNo?: string;
          transactionUuid?: string;
        }[] = [];

        if (status === 'completed') {
          if (['esewa', 'khalti', 'fonepay'].includes(paymentMethod)) {
            if (!qrSession || qrSession.status !== 'verified') {
              setError(
                `Generate and verify the official ${paymentMethod.toUpperCase()} QR payment before completing this bill.`,
              );
              setSubmitting(false);
              return;
            }
            paymentsPayload.push({
              method: paymentMethod,
              amount: totals.grandTotal,
              transactionUuid: qrSession.transactionUuid,
            });
          } else if (paymentMethod === 'mixed') {
            if (qrSession && qrSession.status === 'verified') {
              paymentsPayload.push({
                method: qrSession.provider,
                amount: qrSession.amount,
                transactionUuid: qrSession.transactionUuid,
              });
            }
            const remainingCash = Math.max(0, numericPaid - (qrSession?.status === 'verified' ? qrSession.amount : 0));
            if (remainingCash > 0) {
              paymentsPayload.push({ method: 'cash', amount: remainingCash, referenceNo: 'MIXED-CASH' });
            }
          }
        }

        const res = await authFetch('/api/sales', {
          method: 'POST',
          body: JSON.stringify({
            invoiceType,
            customerId: customerId || null,
            customerName: walkInName || undefined,
            customerPhone: walkInPhone || undefined,
            customerPan: customerPan || undefined,
            prescriptionRef: prescriptionRef || undefined,
            discountPercent: billDiscountPct,
            paymentMethod,
            paidAmount: numericPaid,
            payments: paymentsPayload,
            status,
            resumedSaleId: activeResumedId || undefined,
            items: cart.map((c) => ({
              medicineId: c.medicine.id,
              batchId: c.batchId,
              qtySold: c.qtySold,
              unitType: c.unitType,
              discountPercent: c.discountPercent,
            })),
          }),
        });

        const data = (await res.json()) as {
          sale?: SaleRecord;
          items?: SaleLineItem[];
          pharmacy?: PharmacyInfo;
          error?: string;
        };
        if (!res.ok) {
          setError(data.error || 'Failed to save bill.');
          return;
        }

        setCart([]);
        setPaidAmountInput('');
        setBillDiscountPct(0);
        setPrescriptionRef('');
        setQrSession(null);
        setActiveResumedId(null);

        if (status === 'suspended') {
          setSuccessMsg(`Bill suspended as ${data.sale?.invoiceNo}. Press F8 anytime to resume.`);
        } else if (data.sale && data.items) {
          setSuccessMsg(`Invoice ${data.sale.invoiceNo} completed and inventory deducted via FEFO.`);
          setPrintedInvoice({
            sale: data.sale,
            items: data.items,
            pharmacy: data.pharmacy || pharmacy,
          });
        }
        void loadPosCatalog();
        searchInputRef.current?.focus();
      } catch {
        setError('Network error while saving bill.');
      } finally {
        setSubmitting(false);
      }
    },
    [
      cart,
      paidAmountInput,
      paymentMethod,
      totals.grandTotal,
      qrSession,
      invoiceType,
      customerId,
      walkInName,
      walkInPhone,
      customerPan,
      prescriptionRef,
      billDiscountPct,
      activeResumedId,
      pharmacy,
      loadPosCatalog,
    ],
  );

  // Global POS Keyboard Shortcuts (F1, F4, F6, F8, F9)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        const order: typeof paymentMethod[] = ['cash', 'credit', 'esewa', 'khalti', 'fonepay', 'mixed'];
        setPaymentMethod((prev) => order[(order.indexOf(prev) + 1) % order.length]);
      } else if (e.key === 'F6') {
        e.preventDefault();
        void handleSubmitBill('suspended');
      } else if (e.key === 'F8') {
        e.preventDefault();
        setShowSuspended((v) => !v);
      } else if (e.key === 'F9') {
        e.preventDefault();
        void handleSubmitBill('completed');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSubmitBill]);

  const handleGenerateQr = async (provider: 'esewa' | 'khalti' | 'fonepay') => {
    if (totals.grandTotal <= 0) {
      setError('Add medicines to generate a QR payment request.');
      return;
    }
    setQrLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/payments/qr/initiate', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          amount: totals.grandTotal,
          invoiceRef: `POS-${Date.now().toString().slice(-5)}`,
        }),
      });
      const data = (await res.json()) as {
        transaction?: {
          transactionUuid: string;
          provider: 'esewa' | 'khalti' | 'fonepay';
          amount: string;
          qrPayload: string;
          status: string;
        };
        gatewayConfigured?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.transaction) {
        setError(data.error || 'Failed to generate QR payment.');
        return;
      }
      const qrDataUrl = data.transaction.qrPayload
        ? await QRCode.toDataURL(data.transaction.qrPayload, { width: 180, margin: 1 })
        : '';
      setQrSession({
        transactionUuid: data.transaction.transactionUuid,
        provider: data.transaction.provider,
        amount: parseFloat(data.transaction.amount),
        status: data.transaction.status,
        qrDataUrl,
        gatewayConfigured: Boolean(data.gatewayConfigured),
        message: data.message || '',
      });
    } catch {
      setError('Unable to initiate QR payment.');
    } finally {
      setQrLoading(false);
    }
  };

  const handleVerifyQr = async () => {
    if (!qrSession) return;
    setQrLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/payments/qr/verify', {
        method: 'POST',
        body: JSON.stringify({ transactionUuid: qrSession.transactionUuid }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        transaction?: { status: string };
        message?: string;
        error?: string;
      };
      setQrSession((prev) =>
        prev
          ? {
              ...prev,
              status: data.transaction?.status || prev.status,
              message: data.message || data.error || prev.message,
            }
          : null,
      );
      if (!data.verified) {
        setError(data.message || data.error || 'Payment not verified yet.');
      }
    } catch {
      setError('Verification check failed.');
    } finally {
      setQrLoading(false);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filteredMeds.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Exact barcode match takes instant priority
      const exactBarcode = medicines.find(
        (m) => m.barcode && m.barcode.toLowerCase() === query.trim().toLowerCase(),
      );
      if (exactBarcode) {
        addMedicineToCart(exactBarcode);
      } else if (filteredMeds[highlightIdx]) {
        addMedicineToCart(filteredMeds[highlightIdx]);
      }
    }
  };

  const paidNum =
    paidAmountInput.trim() !== ''
      ? Number(paidAmountInput)
      : paymentMethod === 'credit'
        ? 0
        : totals.grandTotal;
  const changeReturn = Math.max(0, paidNum - totals.grandTotal);
  const dueBalance = Math.max(0, totals.grandTotal - paidNum);

  return (
    <div className="space-y-4">
      {/* Top Shortcut Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900">
            {t(lang, 'nav_pos')}
          </h1>
          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
            <span>F1 Search</span>
            <span>·</span>
            <span>↑/↓ + Enter Add (FEFO)</span>
            <span>·</span>
            <span>F4 Payment</span>
            <span>·</span>
            <span>F6 Suspend</span>
            <span>·</span>
            <span>F9 Complete & Print</span>
            <span>·</span>
            <span className="font-mono-num">BS {todayBs()}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {(['PAN', 'VAT'] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setInvoiceType(type)}
                className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                  invoiceType === type
                    ? 'bg-white text-teal-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {type} Bill
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowSuspended((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <PlayCircle className="w-3.5 h-3.5 text-teal-700" />
            {t(lang, 'resumeBill')} ({suspendedSales.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Suspended Bills Drawer */}
      {showSuspended && (
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-900 mb-2">
            Suspended Bills (Press F8 to toggle)
          </div>
          {suspendedSales.length === 0 ? (
            <p className="text-xs text-slate-500">No suspended bills waiting.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {suspendedSales.map((s) => (
                <div key={s.id} className="py-2 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono-num font-semibold text-slate-900">{s.invoiceNo}</span>
                    <span className="text-slate-500"> · {s.customerName} · {s.saleDateBs}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-num font-semibold">{formatNpr(s.grandTotal, lang)}</span>
                    <button
                      type="button"
                      onClick={() => void handleResumeSuspended(s.id)}
                      className="px-3 py-1 bg-teal-700 text-white rounded-md text-xs font-medium cursor-pointer"
                    >
                      Resume
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left 8 Columns: Fast Search + Cart Grid */}
        <div className="xl:col-span-8 space-y-4">
          {/* Medicine Search Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightIdx(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={t(lang, 'searchMedicinePlaceholder')}
                className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            {/* Instant Search Results Table */}
            <div className="mt-3 max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-lg">
              {filteredMeds.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No matching medicines found.
                </div>
              ) : (
                filteredMeds.map((m, idx) => {
                  const isHighlighted = idx === highlightIdx;
                  const outOfStock = m.totalStockBase <= 0 || !m.fefoBatch;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => addMedicineToCart(m)}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        isHighlighted ? 'bg-teal-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {m.name}
                          <span className="text-xs font-normal text-slate-500 ml-2">
                            {m.genericName}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-num">
                          {m.code} · Rack {m.rackLocation || '-'}
                          {m.fefoBatch ? ` · FEFO ${m.fefoBatch.batchNumber} (Exp ${m.fefoBatch.expiryDate})` : ' · No valid batch'}
                          {m.isVatApplicable ? ' · 13% VAT' : ' · VAT Exempt'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-xs font-mono-num font-semibold ${outOfStock ? 'text-red-600' : 'text-emerald-700'}`}>
                          {outOfStock
                            ? 'Out of Stock'
                            : formatStripTablet(m.totalStockBase, m.tabletsPerStrip, m.baseUnit)}
                        </div>
                        {m.fefoBatch && (
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            Rs. {m.fefoBatch.sellingPricePerStrip}/{m.unitType}
                            {m.tabletsPerStrip > 1 ? ` · Rs. ${Number(m.fefoBatch.sellingPricePerBase).toFixed(2)}/${m.baseUnit}` : ''}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Bill Line Items */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <span className="font-display font-semibold text-sm text-slate-900">
                Bill Items ({cart.length})
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  Clear Cart
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Press <span className="font-mono-num font-semibold text-slate-700">F1</span>, type a medicine name or scan barcode, and hit <span className="font-mono-num font-semibold text-slate-700">Enter</span> to start billing.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/40">
                      <th className="py-2.5 px-3 font-medium">Medicine & FEFO Batch</th>
                      <th className="py-2.5 px-2 font-medium">Unit</th>
                      <th className="py-2.5 px-2 font-medium text-right">Qty</th>
                      <th className="py-2.5 px-2 font-medium text-right">Rate</th>
                      <th className="py-2.5 px-2 font-medium text-right">Disc%</th>
                      <th className="py-2.5 px-3 font-medium text-right">Total</th>
                      <th className="py-2.5 px-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cart.map((line, i) => {
                      const calc = totals.lineCalcs[i];
                      const exceeds = calc.qtyBase > line.medicine.totalStockBase;
                      const unitOptions =
                        line.medicine.tabletsPerStrip > 1
                          ? (['strip', 'tablet', 'box'] as const)
                          : ([line.medicine.unitType as CartLine['unitType']] as const);

                      return (
                        <tr key={`${line.medicine.id}-${i}`} className={exceeds ? 'bg-red-50/60' : ''}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{line.medicine.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono-num">
                              FEFO {line.batchNumber} · Exp {line.expiryDate} · Deducts {calc.qtyBase} {line.medicine.baseUnit}
                              {exceeds ? ` (Exceeds stock ${line.medicine.totalStockBase}!)` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-2">
                            <select
                              value={line.unitType}
                              onChange={(e) => {
                                const unit = e.target.value as CartLine['unitType'];
                                setCart((prev) =>
                                  prev.map((item, idx) => (idx === i ? { ...item, unitType: unit } : item)),
                                );
                              }}
                              className="px-2 py-1 border border-slate-200 rounded-md text-xs bg-white"
                            >
                              {unitOptions.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={line.qtySold}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setCart((prev) =>
                                  prev.map((item, idx) => (idx === i ? { ...item, qtySold: val } : item)),
                                );
                              }}
                              className="w-16 px-2 py-1 text-right font-mono-num border border-slate-200 rounded-md"
                            />
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono-num text-slate-700">
                            {calc.displayRate.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              max={50}
                              value={line.discountPercent}
                              onChange={(e) => {
                                const val = Math.min(50, Math.max(0, Number(e.target.value) || 0));
                                setCart((prev) =>
                                  prev.map((item, idx) =>
                                    idx === i ? { ...item, discountPercent: val } : item,
                                  ),
                                );
                              }}
                              className="w-14 px-1.5 py-1 text-right font-mono-num border border-slate-200 rounded-md"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-slate-900">
                            {calc.total.toFixed(2)}
                            {calc.applyVat && (
                              <div className="text-[10px] font-normal text-teal-700">+VAT {calc.vat.toFixed(2)}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            <button
                              type="button"
                              aria-label="Remove item"
                              onClick={() => setCart((prev) => prev.filter((_, idx) => idx !== i))}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right 4 Columns: Customer, Payment, QR Verification & Summary */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="font-display font-semibold text-sm text-slate-900">
              Customer & Prescription
            </h2>
            <select
              value={customerId}
              onChange={(e) => {
                const val = e.target.value ? Number(e.target.value) : '';
                setCustomerId(val);
                const found = customers.find((c) => c.id === val);
                if (found) {
                  setWalkInPhone(found.phone);
                  setCustomerPan(found.panNumber);
                }
              }}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="">{t(lang, 'walkInCustomer')}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ''} · Due Rs. {c.currentDue}
                </option>
              ))}
            </select>

            {customerId === '' && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={walkInName}
                  onChange={(e) => setWalkInName(e.target.value)}
                  placeholder="Customer name (optional)"
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  value={walkInPhone}
                  onChange={(e) => setWalkInPhone(e.target.value)}
                  placeholder="Phone number"
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={customerPan}
                onChange={(e) => setCustomerPan(e.target.value)}
                placeholder="Buyer PAN (optional)"
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
              <input
                type="text"
                value={prescriptionRef}
                onChange={(e) => setPrescriptionRef(e.target.value)}
                placeholder="Doctor / Rx Ref"
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
            <h2 className="font-display font-semibold text-sm text-slate-900">
              Payment & Tax Summary
            </h2>

            <div className="grid grid-cols-3 gap-1.5">
              {(['cash', 'credit', 'esewa', 'khalti', 'fonepay', 'mixed'] as const).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => {
                    setPaymentMethod(pm);
                    if (pm === 'credit') setPaidAmountInput('0');
                    else setPaidAmountInput('');
                  }}
                  className={`py-2 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    paymentMethod === pm
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {pm === 'fonepay' ? 'Fonepay' : pm.charAt(0).toUpperCase() + pm.slice(1)}
                </button>
              ))}
            </div>

            {/* Official QR Payment Initiation & Verification Box */}
            {(paymentMethod === 'esewa' ||
              paymentMethod === 'khalti' ||
              paymentMethod === 'fonepay' ||
              paymentMethod === 'mixed') && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <QrCode className="w-3.5 h-3.5 text-teal-700" />
                    Official QR Verification
                  </span>
                  <div className="flex gap-1">
                    {(paymentMethod === 'mixed'
                      ? (['esewa', 'khalti', 'fonepay'] as const)
                      : ([paymentMethod] as ('esewa' | 'khalti' | 'fonepay')[])
                    ).map((prov) => (
                      <button
                        key={prov}
                        type="button"
                        disabled={qrLoading || totals.grandTotal <= 0}
                        onClick={() => void handleGenerateQr(prov)}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                      >
                        Generate {prov}
                      </button>
                    ))}
                  </div>
                </div>

                {qrSession && (
                  <div className="space-y-2 pt-1 border-t border-slate-200">
                    <div className="flex items-start gap-3">
                      {qrSession.qrDataUrl && (
                        <img
                          src={qrSession.qrDataUrl}
                          alt={`${qrSession.provider} payment QR`}
                          className="w-24 h-24 rounded border border-slate-200 bg-white p-1 shrink-0"
                        />
                      )}
                      <div className="text-[11px] space-y-1 min-w-0">
                        <div className="font-mono-num font-semibold text-slate-900 truncate">
                          {qrSession.transactionUuid}
                        </div>
                        <div className="text-slate-600">
                          Status:{' '}
                          <span
                            className={`font-semibold uppercase ${
                              qrSession.status === 'verified' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {qrSession.status}
                          </span>
                        </div>
                        <p className="text-slate-500 leading-snug">{qrSession.message}</p>
                        {qrSession.status !== 'verified' && (
                          <button
                            type="button"
                            disabled={qrLoading}
                            onClick={() => void handleVerifyQr()}
                            className="mt-1 px-2.5 py-1 bg-slate-900 text-white rounded text-[11px] font-medium cursor-pointer"
                          >
                            {qrLoading ? 'Checking...' : 'Verify with Provider API'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Totals Breakdown */}
            <div className="space-y-1.5 text-xs border-t border-slate-200 pt-3 font-mono-num">
              <div className="flex justify-between text-slate-600">
                <span>{t(lang, 'subtotal')}</span>
                <span>{formatNpr(totals.subtotal, lang)}</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Bill Discount %</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={billDiscountPct}
                  onChange={(e) => setBillDiscountPct(Math.min(50, Math.max(0, Number(e.target.value) || 0)))}
                  className="w-16 px-2 py-0.5 text-right border border-slate-200 rounded text-xs"
                />
              </div>
              {totals.totalDiscount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>{t(lang, 'discount')}</span>
                  <span>- {formatNpr(totals.totalDiscount, lang)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>{t(lang, 'taxableAmount')}</span>
                <span>{formatNpr(totals.taxableAmount, lang)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>VAT ({vatRate}%)</span>
                <span>{formatNpr(totals.vatAmount, lang)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 border-t border-slate-200 pt-2">
                <span>{t(lang, 'grandTotal')}</span>
                <span>{formatNpr(totals.grandTotal, lang)}</span>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-slate-700 font-sans font-medium">{t(lang, 'paidAmount')}</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={paidAmountInput}
                  onChange={(e) => setPaidAmountInput(e.target.value)}
                  placeholder={paymentMethod === 'credit' ? '0.00' : totals.grandTotal.toFixed(2)}
                  className="w-28 px-2.5 py-1 text-right font-mono-num border border-slate-200 rounded-md"
                />
              </div>

              {changeReturn > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Change Return</span>
                  <span>{formatNpr(changeReturn, lang)}</span>
                </div>
              )}
              {dueBalance > 0 && (
                <div className="flex justify-between text-amber-700 font-semibold">
                  <span>{t(lang, 'dueAmount')}</span>
                  <span>{formatNpr(dueBalance, lang)}</span>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => void handleSubmitBill('suspended')}
                className="py-2.5 px-3 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <PauseCircle className="w-4 h-4" />
                {t(lang, 'suspendBill')}
              </button>
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => void handleSubmitBill('completed')}
                className="py-2.5 px-3 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                {submitting ? 'Saving...' : t(lang, 'completeBill')}
              </button>
            </div>
          </div>
        </div>
      </div>

      {printedInvoice && (
        <InvoicePrintModal
          sale={printedInvoice.sale}
          items={printedInvoice.items}
          pharmacy={printedInvoice.pharmacy}
          lang={lang}
          onClose={() => setPrintedInvoice(null)}
        />
      )}
    </div>
  );
}
