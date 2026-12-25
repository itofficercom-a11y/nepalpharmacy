import React, { useState } from 'react';
import { Printer, X } from 'lucide-react';
import type { PharmacyInfo, SaleLineItem, SaleRecord } from '../types/erp.ts';
import { formatNpr, toNepaliDigits } from '../lib/bsDate.ts';
import type { Lang } from '../lib/i18n.ts';

interface InvoicePrintModalProps {
  sale: SaleRecord;
  items: SaleLineItem[];
  pharmacy: PharmacyInfo | null;
  lang: Lang;
  onClose: () => void;
}

type PrintFormat = '80mm' | '58mm' | 'A4';

export function InvoicePrintModal({
  sale,
  items,
  pharmacy,
  lang,
  onClose,
}: InvoicePrintModalProps) {
  const [format, setFormat] = useState<PrintFormat>('80mm');
  const [invoiceLang, setInvoiceLang] = useState<Lang>(lang);

  const isThermal = format !== 'A4';
  const widthClass = format === '58mm' ? 'max-w-[260px] text-[11px]' : format === '80mm' ? 'max-w-[340px] text-xs' : 'max-w-[780px] text-sm';

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold text-sm text-slate-900">
              Invoice Preview · {sale.invoiceNo}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(['80mm', '58mm', 'A4'] as PrintFormat[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFormat(f)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    format === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              <button
                type="button"
                onClick={() => setInvoiceLang('en')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  invoiceLang === 'en' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setInvoiceLang('ne')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  invoiceLang === 'ne' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                नेपाली
              </button>
            </div>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print ({format})
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-100 flex justify-center">
          <div
            id="printable-area"
            className={`w-full ${widthClass} bg-white border border-slate-200 p-5 text-slate-900 mx-auto`}
          >
            {/* Header */}
            <div className="text-center border-b border-dashed border-slate-400 pb-3 mb-3">
              <div className="font-display font-bold text-base">
                {invoiceLang === 'ne' && pharmacy?.nepaliName
                  ? pharmacy.nepaliName
                  : pharmacy?.name || 'Himalayan Care Pharmacy Pvt. Ltd.'}
              </div>
              {invoiceLang === 'en' && pharmacy?.nepaliName && (
                <div className="text-xs text-slate-600">{pharmacy.nepaliName}</div>
              )}
              <div className="text-slate-600 mt-0.5">{pharmacy?.address}</div>
              <div className="text-slate-600">
                {invoiceLang === 'ne' ? 'फोन:' : 'Tel:'} {pharmacy?.phone}
              </div>
              <div className="font-mono-num font-semibold mt-1">
                {sale.invoiceType === 'VAT' ? 'VAT' : 'PAN'} No:{' '}
                {invoiceLang === 'ne'
                  ? toNepaliDigits(pharmacy?.vatNumber || pharmacy?.panNumber || '')
                  : pharmacy?.vatNumber || pharmacy?.panNumber}
                {pharmacy?.ddaRegNo ? ` · DDA: ${pharmacy.ddaRegNo}` : ''}
              </div>
              <div className="mt-1.5 font-bold uppercase tracking-wide border-t border-slate-300 pt-1">
                {sale.invoiceType === 'VAT'
                  ? invoiceLang === 'ne'
                    ? 'कर बीजक (TAX INVOICE)'
                    : 'TAX INVOICE (VAT)'
                  : invoiceLang === 'ne'
                    ? 'संक्षिप्त कर बीजक (PAN BILL)'
                    : 'ABBREVIATED TAX INVOICE (PAN)'}
              </div>
            </div>

            {/* Metadata */}
            <div className={`grid ${isThermal ? 'grid-cols-1 gap-0.5' : 'grid-cols-2 gap-2'} mb-3 pb-2 border-b border-dashed border-slate-400`}>
              <div>
                <span className="text-slate-500">{invoiceLang === 'ne' ? 'बिल नं.: ' : 'Invoice No: '}</span>
                <span className="font-mono-num font-semibold">{sale.invoiceNo}</span>
              </div>
              <div className={isThermal ? '' : 'text-right'}>
                <span className="text-slate-500">{invoiceLang === 'ne' ? 'मिति (बि.सं.): ' : 'Date (BS): '}</span>
                <span className="font-mono-num">
                  {invoiceLang === 'ne' ? toNepaliDigits(sale.saleDateBs) : sale.saleDateBs}
                </span>
                <span className="text-slate-400"> / </span>
                <span className="font-mono-num">{sale.saleDate}</span>
              </div>
              <div>
                <span className="text-slate-500">{invoiceLang === 'ne' ? 'ग्राहक: ' : 'Customer: '}</span>
                <span className="font-medium">{sale.customerName}</span>
                {sale.customerPhone ? ` (${sale.customerPhone})` : ''}
              </div>
              <div className={isThermal ? '' : 'text-right'}>
                {sale.customerPan && (
                  <span>
                    <span className="text-slate-500">Buyer PAN: </span>
                    <span className="font-mono-num">{sale.customerPan}</span>
                  </span>
                )}
                {sale.prescriptionRef && (
                  <span className="ml-2">
                    <span className="text-slate-500">Rx: </span>
                    <span>{sale.prescriptionRef}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Items Table */}
            <table className="w-full border-collapse mb-3">
              <thead>
                <tr className="border-b border-slate-400 text-left">
                  <th className="py-1 font-semibold">{invoiceLang === 'ne' ? 'औषधि / ब्याच' : 'Particulars'}</th>
                  <th className="py-1 text-right font-semibold">{invoiceLang === 'ne' ? 'परिमाण' : 'Qty'}</th>
                  <th className="py-1 text-right font-semibold">{invoiceLang === 'ne' ? 'दर' : 'Rate'}</th>
                  <th className="py-1 text-right font-semibold">{invoiceLang === 'ne' ? 'जम्मा' : 'Amt'}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => (
                  <tr key={idx} className="border-b border-dashed border-slate-200 align-top">
                    <td className="py-1.5 pr-2">
                      <div className="font-medium">{it.medicineName}</div>
                      <div className="text-[10px] text-slate-500 font-mono-num">
                        B:{it.batchNumber} · Exp:{it.expiryDate}
                        {it.isVatApplicable ? ' · VAT' : ''}
                      </div>
                    </td>
                    <td className="py-1.5 text-right font-mono-num whitespace-nowrap">
                      {Number(it.qtySold)} {it.unitType}
                    </td>
                    <td className="py-1.5 text-right font-mono-num whitespace-nowrap">
                      {Number(it.unitRate).toFixed(2)}
                    </td>
                    <td className="py-1.5 text-right font-mono-num font-medium whitespace-nowrap">
                      {Number(it.lineTotal).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals */}
            <div className="border-t border-slate-400 pt-2 space-y-1 font-mono-num">
              <div className="flex justify-between">
                <span>{invoiceLang === 'ne' ? 'जम्मा रकम (Subtotal)' : 'Subtotal'}</span>
                <span>{formatNpr(sale.subtotal, invoiceLang)}</span>
              </div>
              {parseFloat(sale.discountAmount) > 0 && (
                <div className="flex justify-between">
                  <span>{invoiceLang === 'ne' ? 'छुट (Discount)' : 'Discount'}</span>
                  <span>- {formatNpr(sale.discountAmount, invoiceLang)}</span>
                </div>
              )}
              {parseFloat(sale.nonTaxableAmount) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>{invoiceLang === 'ne' ? 'कर छुट रकम (Non-Taxable)' : 'Non-Taxable Amt'}</span>
                  <span>{formatNpr(sale.nonTaxableAmount, invoiceLang)}</span>
                </div>
              )}
              {parseFloat(sale.taxableAmount) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>{invoiceLang === 'ne' ? 'कर योग्य रकम (Taxable)' : 'Taxable Amount'}</span>
                  <span>{formatNpr(sale.taxableAmount, invoiceLang)}</span>
                </div>
              )}
              {parseFloat(sale.vatAmount) > 0 && (
                <div className="flex justify-between">
                  <span>{invoiceLang === 'ne' ? 'भ्याट (१३% VAT)' : 'VAT (13%)'}</span>
                  <span>{formatNpr(sale.vatAmount, invoiceLang)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-sm border-t border-slate-400 pt-1.5 mt-1">
                <span>{invoiceLang === 'ne' ? 'कुल जम्मा (Grand Total)' : 'Grand Total'}</span>
                <span>{formatNpr(sale.grandTotal, invoiceLang)}</span>
              </div>
              <div className="flex justify-between text-slate-600 pt-1">
                <span>
                  {invoiceLang === 'ne' ? 'भुक्तानी विधि:' : 'Payment:'} {sale.paymentMethod.toUpperCase()}
                </span>
                <span>
                  {invoiceLang === 'ne' ? 'प्राप्त:' : 'Paid:'} {formatNpr(sale.paidAmount, invoiceLang)}
                </span>
              </div>
              {parseFloat(sale.dueAmount) > 0 && (
                <div className="flex justify-between font-semibold text-red-700">
                  <span>{invoiceLang === 'ne' ? 'बाँकी उधारो (Credit Due)' : 'Credit Due Balance'}</span>
                  <span>{formatNpr(sale.dueAmount, invoiceLang)}</span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="mt-4 pt-3 border-t border-dashed border-slate-400 text-center text-[11px] text-slate-600 space-y-1">
              <div>
                {invoiceLang === 'ne'
                  ? 'औषधि फिर्ता लिन बिल अनिवार्य छ। धन्यवाद!'
                  : 'Original bill required for medicine returns. Get well soon!'}
              </div>
              {!isThermal && (
                <div className="pt-8 flex justify-between text-xs text-slate-700">
                  <span className="border-t border-slate-400 pt-1 px-6">Customer Signature</span>
                  <span className="border-t border-slate-400 pt-1 px-6">Authorized Pharmacist</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
