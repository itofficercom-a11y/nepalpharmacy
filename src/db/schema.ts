import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const pharmacies = pgTable('pharmacies', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  nepaliName: text('nepali_name').notNull().default(''),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  panNumber: text('pan_number').notNull().default(''),
  vatNumber: text('vat_number').notNull().default(''),
  ddaRegNo: text('dda_reg_no').notNull().default(''),
  isVatRegistered: boolean('is_vat_registered').notNull().default(true),
  defaultVatPercent: numeric('default_vat_percent', { precision: 5, scale: 2 }).notNull().default('13.00'),
  fiscalYearBs: text('fiscal_year_bs').notNull().default('2083/84'),
  invoicePrefix: text('invoice_prefix').notNull().default('INV'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const branches = pgTable('branches', {
  id: serial('id').primaryKey(),
  pharmacyId: integer('pharmacy_id')
    .references(() => pharmacies.id)
    .notNull(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(), // owner, manager, pharmacist, cashier, inventory
  displayName: text('display_name').notNull(),
  description: text('description').notNull().default(''),
  permissionsJson: text('permissions_json').notNull().default('[]'),
});

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(), // Firebase Auth UID
    email: text('email').notNull().unique(),
    username: text('username').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull().default(''),
    passwordHash: text('password_hash'),
    roleId: integer('role_id')
      .references(() => roles.id)
      .notNull(),
    branchId: integer('branch_id').references(() => branches.id),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('users_email_idx').on(table.email), index('users_role_idx').on(table.roleId)],
);

export const userSessions = pgTable('user_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  userAgent: text('user_agent').notNull().default(''),
  ipAddress: text('ip_address').notNull().default(''),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const loginHistory = pgTable('login_history', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  email: text('email').notNull(),
  method: text('method').notNull(), // google_firebase, staff_password
  status: text('status').notNull(), // success, failed
  ipAddress: text('ip_address').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const medicineCategories = pgTable('medicine_categories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
});

export const manufacturers = pgTable('manufacturers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  country: text('country').notNull().default('Nepal'),
  phone: text('phone').notNull().default(''),
});

export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  contactPerson: text('contact_person').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  address: text('address').notNull().default(''),
  panNumber: text('pan_number').notNull().default(''),
  openingBalance: numeric('opening_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
  currentBalance: numeric('current_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    address: text('address').notNull().default(''),
    panNumber: text('pan_number').notNull().default(''),
    creditLimit: numeric('credit_limit', { precision: 12, scale: 2 }).notNull().default('25000.00'),
    currentDue: numeric('current_due', { precision: 12, scale: 2 }).notNull().default('0.00'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('customers_phone_idx').on(table.phone)],
);

export const medicines = pgTable(
  'medicines',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    barcode: text('barcode').notNull().default(''),
    name: text('name').notNull(),
    genericName: text('generic_name').notNull().default(''),
    categoryId: integer('category_id').references(() => medicineCategories.id),
    manufacturerId: integer('manufacturer_id').references(() => manufacturers.id),
    dosageForm: text('dosage_form').notNull().default('Tablet'),
    strength: text('strength').notNull().default(''),
    unitType: text('unit_type').notNull().default('strip'), // strip, bottle, box, piece
    baseUnit: text('base_unit').notNull().default('tablet'), // tablet, capsule, bottle, piece
    tabletsPerStrip: integer('tablets_per_strip').notNull().default(10),
    stripsPerBox: integer('strips_per_box').notNull().default(10),
    reorderLevelBase: integer('reorder_level_base').notNull().default(50),
    isVatApplicable: boolean('is_vat_applicable').notNull().default(false),
    rackLocation: text('rack_location').notNull().default(''),
    isPrescriptionRequired: boolean('is_prescription_required').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('medicines_name_idx').on(table.name),
    index('medicines_barcode_idx').on(table.barcode),
  ],
);

export const medicineBatches = pgTable(
  'medicine_batches',
  {
    id: serial('id').primaryKey(),
    medicineId: integer('medicine_id')
      .references(() => medicines.id)
      .notNull(),
    branchId: integer('branch_id').references(() => branches.id),
    supplierId: integer('supplier_id').references(() => suppliers.id),
    batchNumber: text('batch_number').notNull(),
    mfgDate: text('mfg_date').notNull(), // YYYY-MM-DD
    expiryDate: text('expiry_date').notNull(), // YYYY-MM-DD
    qtyBase: integer('qty_base').notNull().default(0),
    purchasePricePerStrip: numeric('purchase_price_per_strip', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    sellingPricePerStrip: numeric('selling_price_per_strip', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    mrpPerStrip: numeric('mrp_per_strip', { precision: 12, scale: 2 }).notNull().default('0.00'),
    purchasePricePerBase: numeric('purchase_price_per_base', { precision: 12, scale: 4 })
      .notNull()
      .default('0.0000'),
    sellingPricePerBase: numeric('selling_price_per_base', { precision: 12, scale: 4 })
      .notNull()
      .default('0.0000'),
    status: text('status').notNull().default('active'), // active, expired, damaged, depleted
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('batches_medicine_expiry_idx').on(table.medicineId, table.expiryDate),
    index('batches_expiry_idx').on(table.expiryDate),
  ],
);

export const purchases = pgTable('purchases', {
  id: serial('id').primaryKey(),
  purchaseNo: text('purchase_no').notNull().unique(),
  supplierInvoiceNo: text('supplier_invoice_no').notNull().default(''),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id)
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id),
  userId: integer('user_id').references(() => users.id),
  purchaseDate: text('purchase_date').notNull(), // YYYY-MM-DD
  purchaseDateBs: text('purchase_date_bs').notNull().default(''),
  subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0.00'),
  discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  vatAmount: numeric('vat_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  grandTotal: numeric('grand_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  dueAmount: numeric('due_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  paymentStatus: text('payment_status').notNull().default('paid'), // paid, partial, credit
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const purchaseItems = pgTable('purchase_items', {
  id: serial('id').primaryKey(),
  purchaseId: integer('purchase_id')
    .references(() => purchases.id)
    .notNull(),
  medicineId: integer('medicine_id')
    .references(() => medicines.id)
    .notNull(),
  batchId: integer('batch_id').references(() => medicineBatches.id),
  batchNumber: text('batch_number').notNull(),
  mfgDate: text('mfg_date').notNull(),
  expiryDate: text('expiry_date').notNull(),
  qtyUnit: numeric('qty_unit', { precision: 12, scale: 2 }).notNull(),
  unitType: text('unit_type').notNull().default('strip'), // box, strip, bottle, piece
  qtyBase: integer('qty_base').notNull(),
  ratePerUnit: numeric('rate_per_unit', { precision: 12, scale: 2 }).notNull(),
  mrpPerUnit: numeric('mrp_per_unit', { precision: 12, scale: 2 }).notNull().default('0.00'),
  sellingPricePerUnit: numeric('selling_price_per_unit', { precision: 12, scale: 2 }).notNull(),
  vatPercent: numeric('vat_percent', { precision: 5, scale: 2 }).notNull().default('0.00'),
  lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
});

export const sales = pgTable(
  'sales',
  {
    id: serial('id').primaryKey(),
    invoiceNo: text('invoice_no').notNull().unique(),
    invoiceType: text('invoice_type').notNull().default('PAN'), // PAN, VAT
    customerId: integer('customer_id').references(() => customers.id),
    customerName: text('customer_name').notNull().default('Walk-in Customer'),
    customerPhone: text('customer_phone').notNull().default(''),
    customerPan: text('customer_pan').notNull().default(''),
    prescriptionRef: text('prescription_ref').notNull().default(''),
    branchId: integer('branch_id').references(() => branches.id),
    userId: integer('user_id').references(() => users.id),
    saleDate: text('sale_date').notNull(), // YYYY-MM-DD
    saleDateBs: text('sale_date_bs').notNull().default(''),
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountPercent: numeric('discount_percent', { precision: 5, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    nonTaxableAmount: numeric('non_taxable_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    vatAmount: numeric('vat_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    grandTotal: numeric('grand_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    dueAmount: numeric('due_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    paymentMethod: text('payment_method').notNull().default('cash'), // cash, credit, esewa, khalti, fonepay, mixed
    status: text('status').notNull().default('completed'), // completed, suspended, cancelled
    cancelledBy: integer('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('sales_date_idx').on(table.saleDate),
    index('sales_customer_idx').on(table.customerId),
  ],
);

export const saleItems = pgTable('sale_items', {
  id: serial('id').primaryKey(),
  saleId: integer('sale_id')
    .references(() => sales.id)
    .notNull(),
  medicineId: integer('medicine_id')
    .references(() => medicines.id)
    .notNull(),
  batchId: integer('batch_id').references(() => medicineBatches.id),
  batchNumber: text('batch_number').notNull(),
  expiryDate: text('expiry_date').notNull(),
  medicineName: text('medicine_name').notNull(),
  qtySold: numeric('qty_sold', { precision: 12, scale: 2 }).notNull(),
  unitType: text('unit_type').notNull().default('strip'), // tablet, capsule, strip, box, bottle, piece
  qtyBase: integer('qty_base').notNull(),
  unitRate: numeric('unit_rate', { precision: 12, scale: 4 }).notNull(),
  costRateBase: numeric('cost_rate_base', { precision: 12, scale: 4 }).notNull().default('0.0000'),
  discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  isVatApplicable: boolean('is_vat_applicable').notNull().default(false),
  vatAmount: numeric('vat_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
});

export const invoicePayments = pgTable('invoice_payments', {
  id: serial('id').primaryKey(),
  saleId: integer('sale_id')
    .references(() => sales.id)
    .notNull(),
  method: text('method').notNull(), // cash, esewa, khalti, fonepay, bank
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  referenceNo: text('reference_no').notNull().default(''),
  status: text('status').notNull().default('verified'), // verified, pending, failed
  userId: integer('user_id').references(() => users.id),
  paidAt: timestamp('paid_at').defaultNow().notNull(),
});

export const paymentTransactions = pgTable('payment_transactions', {
  id: serial('id').primaryKey(),
  saleId: integer('sale_id').references(() => sales.id),
  provider: text('provider').notNull(), // esewa, khalti, fonepay
  transactionUuid: text('transaction_uuid').notNull().unique(),
  providerRefId: text('provider_ref_id').notNull().default(''),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  qrPayload: text('qr_payload').notNull().default(''),
  status: text('status').notNull().default('pending'), // pending, verified, failed, expired
  gatewayConfigured: boolean('gateway_configured').notNull().default(false),
  rawResponseJson: text('raw_response_json').notNull().default('{}'),
  verifiedAt: timestamp('verified_at'),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const customerLedgers = pgTable('customer_ledgers', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  entryType: text('entry_type').notNull(), // credit_sale, payment, credit_note, opening
  referenceNo: text('reference_no').notNull().default(''),
  debit: numeric('debit', { precision: 12, scale: 2 }).notNull().default('0.00'),
  credit: numeric('credit', { precision: 12, scale: 2 }).notNull().default('0.00'),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 2 }).notNull().default('0.00'),
  paymentMethod: text('payment_method').notNull().default('cash'),
  notes: text('notes').notNull().default(''),
  entryDate: text('entry_date').notNull(),
  entryDateBs: text('entry_date_bs').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const supplierLedgers = pgTable('supplier_ledgers', {
  id: serial('id').primaryKey(),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id)
    .notNull(),
  entryType: text('entry_type').notNull(), // credit_purchase, payment, supplier_return, opening
  referenceNo: text('reference_no').notNull().default(''),
  debit: numeric('debit', { precision: 12, scale: 2 }).notNull().default('0.00'),
  credit: numeric('credit', { precision: 12, scale: 2 }).notNull().default('0.00'),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 2 }).notNull().default('0.00'),
  paymentMethod: text('payment_method').notNull().default('bank'),
  notes: text('notes').notNull().default(''),
  entryDate: text('entry_date').notNull(),
  entryDateBs: text('entry_date_bs').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const returns = pgTable('returns', {
  id: serial('id').primaryKey(),
  returnNo: text('return_no').notNull().unique(),
  returnType: text('return_type').notNull(), // customer_return, supplier_return
  originalSaleId: integer('original_sale_id').references(() => sales.id),
  originalPurchaseId: integer('original_purchase_id').references(() => purchases.id),
  customerId: integer('customer_id').references(() => customers.id),
  supplierId: integer('supplier_id').references(() => suppliers.id),
  medicineId: integer('medicine_id')
    .references(() => medicines.id)
    .notNull(),
  batchId: integer('batch_id')
    .references(() => medicineBatches.id)
    .notNull(),
  qtyBase: integer('qty_base').notNull(),
  unitType: text('unit_type').notNull().default('strip'),
  qtyUnit: numeric('qty_unit', { precision: 12, scale: 2 }).notNull(),
  refundAmount: numeric('refund_amount', { precision: 12, scale: 2 }).notNull(),
  vatAdjustment: numeric('vat_adjustment', { precision: 12, scale: 2 }).notNull().default('0.00'),
  reason: text('reason').notNull().default(''),
  restocked: boolean('restocked').notNull().default(true),
  creditNoteNo: text('credit_note_no').notNull().default(''),
  returnDate: text('return_date').notNull(),
  returnDateBs: text('return_date_bs').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const creditNotes = pgTable('credit_notes', {
  id: serial('id').primaryKey(),
  creditNoteNo: text('credit_note_no').notNull().unique(),
  saleId: integer('sale_id').references(() => sales.id),
  returnId: integer('return_id').references(() => returns.id),
  customerId: integer('customer_id').references(() => customers.id),
  taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  vatAmount: numeric('vat_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
  reason: text('reason').notNull().default(''),
  issueDate: text('issue_date').notNull(),
  issueDateBs: text('issue_date_bs').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stockMovements = pgTable('stock_movements', {
  id: serial('id').primaryKey(),
  medicineId: integer('medicine_id')
    .references(() => medicines.id)
    .notNull(),
  batchId: integer('batch_id')
    .references(() => medicineBatches.id)
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id),
  movementType: text('movement_type').notNull(), // purchase, sale, customer_return, supplier_return, adjustment_in, adjustment_out, damaged, expired_writeoff, transfer
  qtyBaseDelta: integer('qty_base_delta').notNull(),
  referenceNo: text('reference_no').notNull().default(''),
  reason: text('reason').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  paymentAccount: text('payment_account').notNull().default('cash'), // cash, bank, esewa, khalti, fonepay
  referenceNo: text('reference_no').notNull().default(''),
  expenseDate: text('expense_date').notNull(),
  expenseDateBs: text('expense_date_bs').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const incomes = pgTable('incomes', {
  id: serial('id').primaryKey(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  paymentAccount: text('payment_account').notNull().default('cash'),
  referenceNo: text('reference_no').notNull().default(''),
  incomeDate: text('income_date').notNull(),
  incomeDateBs: text('income_date_bs').notNull().default(''),
  userId: integer('user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    userEmail: text('user_email').notNull().default('system'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull().default(''),
    summary: text('summary').notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('audit_created_idx').on(table.createdAt)],
);

export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ one }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  branch: one(branches, { fields: [users.branchId], references: [branches.id] }),
}));

export const medicinesRelations = relations(medicines, ({ one, many }) => ({
  category: one(medicineCategories, {
    fields: [medicines.categoryId],
    references: [medicineCategories.id],
  }),
  manufacturer: one(manufacturers, {
    fields: [medicines.manufacturerId],
    references: [manufacturers.id],
  }),
  batches: many(medicineBatches),
}));

export const batchesRelations = relations(medicineBatches, ({ one }) => ({
  medicine: one(medicines, {
    fields: [medicineBatches.medicineId],
    references: [medicines.id],
  }),
  supplier: one(suppliers, {
    fields: [medicineBatches.supplierId],
    references: [suppliers.id],
  }),
}));

export const salesRelations = relations(sales, ({ one, many }) => ({
  customer: one(customers, {
    fields: [sales.customerId],
    references: [customers.id],
  }),
  user: one(users, {
    fields: [sales.userId],
    references: [users.id],
  }),
  items: many(saleItems),
  payments: many(invoicePayments),
}));

export const saleItemsRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, { fields: [saleItems.saleId], references: [sales.id] }),
  medicine: one(medicines, { fields: [saleItems.medicineId], references: [medicines.id] }),
  batch: one(medicineBatches, { fields: [saleItems.batchId], references: [medicineBatches.id] }),
}));
