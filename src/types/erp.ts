export type NavKey =
  | 'dashboard'
  | 'pos'
  | 'sales'
  | 'medicines'
  | 'inventory'
  | 'batches'
  | 'purchases'
  | 'suppliers'
  | 'customers'
  | 'customer_dues'
  | 'supplier_dues'
  | 'returns'
  | 'qr_payments'
  | 'accounting'
  | 'reports'
  | 'staff'
  | 'settings';

export interface AuthUser {
  id: number;
  email: string;
  username: string;
  fullName: string;
  roleName: 'owner' | 'manager' | 'pharmacist' | 'cashier' | 'inventory';
  permissions: string[];
  branchId: number | null;
  hasPassword?: boolean;
}

export interface PharmacyInfo {
  id: number;
  name: string;
  nepaliName: string;
  address: string;
  phone: string;
  email: string;
  panNumber: string;
  vatNumber: string;
  ddaRegNo: string;
  isVatRegistered: boolean;
  defaultVatPercent: string;
  fiscalYearBs: string;
  invoicePrefix: string;
}

export interface BranchInfo {
  id: number;
  name: string;
  code: string;
  address: string;
  phone: string;
  isActive: boolean;
}

export interface GatewayStatus {
  provider: 'esewa' | 'khalti' | 'fonepay';
  label: string;
  configured: boolean;
  requiredEnvVars: string[];
}

export interface BatchItem {
  id: number;
  medicineId: number;
  medicineName?: string;
  genericName?: string;
  medicineCode?: string;
  tabletsPerStrip?: number;
  baseUnit?: string;
  unitType?: string;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  qtyBase: number;
  purchasePricePerStrip: string;
  sellingPricePerStrip: string;
  mrpPerStrip: string;
  purchasePricePerBase: string;
  sellingPricePerBase: string;
  status: string;
  daysLeft?: number;
  expiryBucket?: 'expired' | 'within_30' | 'within_60' | 'within_90' | 'safe';
  stockValueCost?: number;
  stockValueRetail?: number;
}

export interface MedicineItem {
  id: number;
  code: string;
  barcode: string;
  name: string;
  genericName: string;
  categoryId: number | null;
  categoryName: string;
  manufacturerId: number | null;
  manufacturerName: string;
  dosageForm: string;
  strength: string;
  unitType: string;
  baseUnit: string;
  tabletsPerStrip: number;
  stripsPerBox: number;
  reorderLevelBase: number;
  isVatApplicable: boolean;
  rackLocation: string;
  isPrescriptionRequired: boolean;
  totalStockBase: number;
  expiredQtyBase: number;
  isLowStock: boolean;
  fefoBatch: BatchItem | null;
  batches: BatchItem[];
}

export interface CustomerItem {
  id: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  panNumber: string;
  creditLimit: string;
  currentDue: string;
}

export interface SupplierItem {
  id: number;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  panNumber: string;
  openingBalance: string;
  currentBalance: string;
}

export interface SaleRecord {
  id: number;
  invoiceNo: string;
  invoiceType: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  customerPan: string;
  prescriptionRef: string;
  saleDate: string;
  saleDateBs: string;
  subtotal: string;
  discountPercent: string;
  discountAmount: string;
  taxableAmount: string;
  nonTaxableAmount: string;
  vatAmount: string;
  grandTotal: string;
  paidAmount: string;
  dueAmount: string;
  paymentMethod: string;
  status: string;
  cancelReason: string;
  notes: string;
  createdAt: string;
}

export interface SaleLineItem {
  id?: number;
  medicineId: number;
  batchId?: number | null;
  batchNumber: string;
  expiryDate: string;
  medicineName: string;
  qtySold: string | number;
  unitType: string;
  qtyBase: number;
  unitRate: string | number;
  discountAmount: string | number;
  isVatApplicable: boolean;
  vatAmount: string | number;
  lineTotal: string | number;
}
