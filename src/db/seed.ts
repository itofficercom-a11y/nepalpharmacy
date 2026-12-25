import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  pharmacies,
  branches,
  roles,
  medicineCategories,
  manufacturers,
  suppliers,
  customers,
  medicines,
  medicineBatches,
  purchases,
  purchaseItems,
  sales,
  saleItems,
  invoicePayments,
  customerLedgers,
  supplierLedgers,
  expenses,
  incomes,
  stockMovements,
  auditLogs,
  systemSettings,
} from './schema.ts';
import { adToBs, todayAd } from '../lib/bsDate.ts';
import { ROLE_PERMISSIONS, type RoleName } from '../middleware/auth.ts';

let seedPromise: Promise<void> | null = null;

function shiftDate(baseAd: string, deltaDays: number): string {
  const [y, m, d] = baseAd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export async function ensureSeedData(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeedIfEmpty().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeedIfEmpty(): Promise<void> {
  const existingRoles = await db.select({ total: count() }).from(roles);
  if (Number(existingRoles[0]?.total ?? 0) > 0) {
    return;
  }

  const today = todayAd();
  const todayBs = adToBs(today).formatted;

  await db.transaction(async (tx) => {
    // 1. Pharmacy & Branches
    const [pharmacy] = await tx
      .insert(pharmacies)
      .values({
        name: 'Himalayan Care Pharmacy Pvt. Ltd.',
        nepaliName: 'हिमालयन केयर फार्मेसी प्रा. लि.',
        address: 'Maharajgunj Chowk, Ward 3, Kathmandu, Nepal',
        phone: '01-4428190, 9851122334',
        email: 'billing@himalayancarepharmacy.com.np',
        panNumber: '604829135',
        vatNumber: '604829135',
        ddaRegNo: 'DDA-BAG-078/412',
        isVatRegistered: true,
        defaultVatPercent: '13.00',
        fiscalYearBs: '2083/84',
        invoicePrefix: 'HCP',
      })
      .returning();

    const [mainBranch] = await tx
      .insert(branches)
      .values([
        {
          pharmacyId: pharmacy.id,
          name: 'Maharajgunj Main Counter',
          code: 'KTM-MAIN',
          address: 'Maharajgunj Chowk, Kathmandu',
          phone: '01-4428190',
          isActive: true,
        },
        {
          pharmacyId: pharmacy.id,
          name: 'Patan Hospital Road Branch',
          code: 'LAL-PATAN',
          address: 'Lagankhel, Lalitpur',
          phone: '01-5534210',
          isActive: true,
        },
      ])
      .returning();

    // 2. Roles
    const roleDefs: { name: RoleName; displayName: string; description: string }[] = [
      { name: 'owner', displayName: 'Owner / Admin', description: 'Full system access, financial reports, staff & settings' },
      { name: 'manager', displayName: 'Pharmacy Manager', description: 'Sales, purchases, inventory, reports, bill cancellation' },
      { name: 'pharmacist', displayName: 'Registered Pharmacist', description: 'Medicines, dispensing, batches, expiry & returns' },
      { name: 'cashier', displayName: 'Counter Cashier', description: 'Fast POS billing, customer dues & digital QR payments' },
      { name: 'inventory', displayName: 'Inventory Officer', description: 'Stock control, supplier purchases, batches & expiry' },
    ];

    await tx.insert(roles).values(
      roleDefs.map((r) => ({
        name: r.name,
        displayName: r.displayName,
        description: r.description,
        permissionsJson: JSON.stringify(ROLE_PERMISSIONS[r.name]),
      })),
    );

    // 3. Categories & Manufacturers
    const insertedCats = await tx
      .insert(medicineCategories)
      .values([
        { name: 'Analgesic & Antipyretic', description: 'Pain relief and fever medicines' },
        { name: 'Antibiotics', description: 'Prescription antibacterial formulations' },
        { name: 'Gastrointestinal', description: 'Antacids, PPIs, and digestive care' },
        { name: 'Cardiovascular & Diabetes', description: 'Chronic care medications' },
        { name: 'Respiratory & Cold', description: 'Antihistamines, cough & sinus relief' },
        { name: 'Vitamins & Supplements', description: 'Multivitamins, calcium & D3' },
        { name: 'Surgical & Antiseptic', description: 'First aid, antiseptics & medical devices (VAT applicable)' },
      ])
      .returning();

    const insertedMfrs = await tx
      .insert(manufacturers)
      .values([
        { name: 'Deurali-Janta Pharmaceuticals', country: 'Nepal', phone: '01-4372821' },
        { name: 'Lomus Pharmaceuticals', country: 'Nepal', phone: '01-4471190' },
        { name: 'Quest Pharmaceuticals', country: 'Nepal', phone: '051-522814' },
        { name: 'Time Pharmaceuticals', country: 'Nepal', phone: '056-581192' },
        { name: 'Sun Pharma', country: 'India', phone: '+91-22-43244324' },
        { name: 'Omron Healthcare', country: 'Japan', phone: '01-4251090' },
      ])
      .returning();

    // 4. Suppliers
    const insertedSuppliers = await tx
      .insert(suppliers)
      .values([
        {
          name: 'Everest Medico Distributors Pvt. Ltd.',
          contactPerson: 'Suresh Adhikari',
          phone: '9851044512',
          email: 'orders@everestmedico.com.np',
          address: 'Tripureshwor, Kathmandu',
          panNumber: '302418920',
          openingBalance: '0.00',
          currentBalance: '18500.00',
        },
        {
          name: 'Bagmati Pharma Wholesale',
          contactPerson: 'Ramesh Shrestha',
          phone: '9841229901',
          email: 'sales@bagmatipharma.com.np',
          address: 'Chhetrapati, Kathmandu',
          panNumber: '301982411',
          openingBalance: '0.00',
          currentBalance: '12400.00',
        },
        {
          name: 'Pokhara Surgical & Healthcare Supply',
          contactPerson: 'Bina Gurung',
          phone: '9856022841',
          email: 'dispatch@pokharasurgical.com.np',
          address: 'New Road, Pokhara',
          panNumber: '601294821',
          openingBalance: '0.00',
          currentBalance: '0.00',
        },
      ])
      .returning();

    // 5. Customers
    const insertedCustomers = await tx
      .insert(customers)
      .values([
        {
          name: 'Hari Prasad Sharma',
          phone: '9841567890',
          email: 'hari.sharma@example.np',
          address: 'Bansbari, Kathmandu',
          panNumber: '',
          creditLimit: '15000.00',
          currentDue: '1850.00',
        },
        {
          name: 'Sita Devi Maharjan',
          phone: '9803445512',
          email: '',
          address: 'Patan Dhoka, Lalitpur',
          panNumber: '',
          creditLimit: '10000.00',
          currentDue: '940.00',
        },
        {
          name: 'Kathmandu Valley Polyclinic',
          phone: '01-4431882',
          email: 'accounts@kvpolyclinic.com.np',
          address: 'Lazimpat, Kathmandu',
          panNumber: '605192844',
          creditLimit: '100000.00',
          currentDue: '6420.00',
        },
        {
          name: 'Bikash Tamang',
          phone: '9860112233',
          email: '',
          address: 'Bouddha, Kathmandu',
          panNumber: '',
          creditLimit: '8000.00',
          currentDue: '0.00',
        },
      ])
      .returning();

    // 6. Medicines (realistic Nepal brands + strip/tablet configs + VAT exempt vs VAT taxable)
    const medDefs = [
      {
        code: 'MED-101',
        barcode: '8904101001012',
        name: 'Cetamol 500mg',
        genericName: 'Paracetamol 500mg',
        categoryId: insertedCats[0].id,
        manufacturerId: insertedMfrs[1].id,
        dosageForm: 'Tablet',
        strength: '500mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 10,
        reorderLevelBase: 100,
        isVatApplicable: false,
        rackLocation: 'A-01',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-102',
        barcode: '8904101001029',
        name: 'Flexon Tablet',
        genericName: 'Ibuprofen 400mg + Paracetamol 325mg',
        categoryId: insertedCats[0].id,
        manufacturerId: insertedMfrs[0].id,
        dosageForm: 'Tablet',
        strength: '400/325mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 10,
        reorderLevelBase: 80,
        isVatApplicable: false,
        rackLocation: 'A-02',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-103',
        barcode: '8904101001036',
        name: 'Pantop-40',
        genericName: 'Pantoprazole 40mg',
        categoryId: insertedCats[2].id,
        manufacturerId: insertedMfrs[2].id,
        dosageForm: 'Tablet',
        strength: '40mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 10,
        reorderLevelBase: 60,
        isVatApplicable: false,
        rackLocation: 'B-01',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-104',
        barcode: '8904101001043',
        name: 'Azithro-500',
        genericName: 'Azithromycin 500mg',
        categoryId: insertedCats[1].id,
        manufacturerId: insertedMfrs[0].id,
        dosageForm: 'Tablet',
        strength: '500mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 3,
        stripsPerBox: 10,
        reorderLevelBase: 30,
        isVatApplicable: false,
        rackLocation: 'C-04',
        isPrescriptionRequired: true,
      },
      {
        code: 'MED-105',
        barcode: '8904101001050',
        name: 'Amoxyclav 625',
        genericName: 'Amoxicillin 500mg + Clavulanic Acid 125mg',
        categoryId: insertedCats[1].id,
        manufacturerId: insertedMfrs[3].id,
        dosageForm: 'Tablet',
        strength: '625mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 6,
        stripsPerBox: 10,
        reorderLevelBase: 36,
        isVatApplicable: false,
        rackLocation: 'C-05',
        isPrescriptionRequired: true,
      },
      {
        code: 'MED-106',
        barcode: '8904101001067',
        name: 'Sinex Tablet',
        genericName: 'Paracetamol + Phenylephrine + Chlorpheniramine',
        categoryId: insertedCats[4].id,
        manufacturerId: insertedMfrs[1].id,
        dosageForm: 'Tablet',
        strength: '500/10/2mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 20,
        reorderLevelBase: 100,
        isVatApplicable: false,
        rackLocation: 'D-01',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-107',
        barcode: '8904101001074',
        name: 'Metformin 500 SR',
        genericName: 'Metformin Hydrochloride 500mg SR',
        categoryId: insertedCats[3].id,
        manufacturerId: insertedMfrs[0].id,
        dosageForm: 'Tablet',
        strength: '500mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 10,
        reorderLevelBase: 80,
        isVatApplicable: false,
        rackLocation: 'E-02',
        isPrescriptionRequired: true,
      },
      {
        code: 'MED-108',
        barcode: '8904101001081',
        name: 'Amlodipine 5mg',
        genericName: 'Amlodipine Besylate 5mg',
        categoryId: insertedCats[3].id,
        manufacturerId: insertedMfrs[2].id,
        dosageForm: 'Tablet',
        strength: '5mg',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 10,
        reorderLevelBase: 60,
        isVatApplicable: false,
        rackLocation: 'E-03',
        isPrescriptionRequired: true,
      },
      {
        code: 'MED-109',
        barcode: '8904101001098',
        name: 'Neurobion Forte',
        genericName: 'Vitamin B-Complex + B12',
        categoryId: insertedCats[5].id,
        manufacturerId: insertedMfrs[4].id,
        dosageForm: 'Tablet',
        strength: 'Multi-B',
        unitType: 'strip',
        baseUnit: 'tablet',
        tabletsPerStrip: 10,
        stripsPerBox: 10,
        reorderLevelBase: 50,
        isVatApplicable: true,
        rackLocation: 'F-01',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-110',
        barcode: '8904101001104',
        name: 'Dettol Antiseptic 250ml',
        genericName: 'Chloroxylenol 4.8% Solution',
        categoryId: insertedCats[6].id,
        manufacturerId: insertedMfrs[4].id,
        dosageForm: 'Bottle',
        strength: '250ml',
        unitType: 'bottle',
        baseUnit: 'bottle',
        tabletsPerStrip: 1,
        stripsPerBox: 12,
        reorderLevelBase: 10,
        isVatApplicable: true,
        rackLocation: 'S-01',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-111',
        barcode: '8904101001111',
        name: 'Omron Digital BP Monitor',
        genericName: 'HEM-7120 Automatic Blood Pressure Monitor',
        categoryId: insertedCats[6].id,
        manufacturerId: insertedMfrs[5].id,
        dosageForm: 'Piece',
        strength: 'HEM-7120',
        unitType: 'piece',
        baseUnit: 'piece',
        tabletsPerStrip: 1,
        stripsPerBox: 1,
        reorderLevelBase: 3,
        isVatApplicable: true,
        rackLocation: 'S-04',
        isPrescriptionRequired: false,
      },
      {
        code: 'MED-112',
        barcode: '8904101001128',
        name: 'Jeevan Jal ORS Sachet',
        genericName: 'Oral Rehydration Salts WHO Formula',
        categoryId: insertedCats[2].id,
        manufacturerId: insertedMfrs[1].id,
        dosageForm: 'Piece',
        strength: '20.5g',
        unitType: 'piece',
        baseUnit: 'piece',
        tabletsPerStrip: 1,
        stripsPerBox: 25,
        reorderLevelBase: 40,
        isVatApplicable: false,
        rackLocation: 'B-06',
        isPrescriptionRequired: false,
      },
    ];

    const insertedMeds = await tx.insert(medicines).values(medDefs).returning();

    // 7. Batches (including FEFO multi-batch, expiring in 18d, 45d, 75d, and 1 already expired batch!)
    const batchDefs = [
      // Cetamol: 2 batches (earlier expiry first for FEFO demo!)
      {
        medicineId: insertedMeds[0].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'CTM-2409A',
        mfgDate: shiftDate(today, -300),
        expiryDate: shiftDate(today, 22), // Expiring within 30 days!
        qtyBase: 85, // 8 strips + 5 tablets
        purchasePricePerStrip: '14.50',
        sellingPricePerStrip: '20.00',
        mrpPerStrip: '20.00',
        purchasePricePerBase: '1.4500',
        sellingPricePerBase: '2.0000',
        status: 'active',
      },
      {
        medicineId: insertedMeds[0].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'CTM-2506B',
        mfgDate: shiftDate(today, -90),
        expiryDate: shiftDate(today, 420),
        qtyBase: 350,
        purchasePricePerStrip: '15.00',
        sellingPricePerStrip: '20.00',
        mrpPerStrip: '20.00',
        purchasePricePerBase: '1.5000',
        sellingPricePerBase: '2.0000',
        status: 'active',
      },
      // Flexon
      {
        medicineId: insertedMeds[1].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'FLX-2511',
        mfgDate: shiftDate(today, -120),
        expiryDate: shiftDate(today, 340),
        qtyBase: 190,
        purchasePricePerStrip: '26.00',
        sellingPricePerStrip: '35.00',
        mrpPerStrip: '35.00',
        purchasePricePerBase: '2.6000',
        sellingPricePerBase: '3.5000',
        status: 'active',
      },
      // Pantop-40 (expiring within 60 days)
      {
        medicineId: insertedMeds[2].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[1].id,
        batchNumber: 'PNT-2412',
        mfgDate: shiftDate(today, -365),
        expiryDate: shiftDate(today, 48),
        qtyBase: 120,
        purchasePricePerStrip: '68.00',
        sellingPricePerStrip: '95.00',
        mrpPerStrip: '95.00',
        purchasePricePerBase: '6.8000',
        sellingPricePerBase: '9.5000',
        status: 'active',
      },
      // Azithro-500 (low stock alert!)
      {
        medicineId: insertedMeds[3].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'AZT-2508',
        mfgDate: shiftDate(today, -150),
        expiryDate: shiftDate(today, 280),
        qtyBase: 18, // 6 strips * 3 tabs (below reorder 30)
        purchasePricePerStrip: '85.00',
        sellingPricePerStrip: '120.00',
        mrpPerStrip: '120.00',
        purchasePricePerBase: '28.3333',
        sellingPricePerBase: '40.0000',
        status: 'active',
      },
      // Amoxyclav 625 (1 expired batch + 1 active batch)
      {
        medicineId: insertedMeds[4].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[1].id,
        batchNumber: 'AMX-2304X',
        mfgDate: shiftDate(today, -760),
        expiryDate: shiftDate(today, -15), // ALREADY EXPIRED (must be blocked from POS!)
        qtyBase: 24,
        purchasePricePerStrip: '140.00',
        sellingPricePerStrip: '192.00',
        mrpPerStrip: '192.00',
        purchasePricePerBase: '23.3333',
        sellingPricePerBase: '32.0000',
        status: 'expired',
      },
      {
        medicineId: insertedMeds[4].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[1].id,
        batchNumber: 'AMX-2601',
        mfgDate: shiftDate(today, -60),
        expiryDate: shiftDate(today, 480),
        qtyBase: 96,
        purchasePricePerStrip: '145.00',
        sellingPricePerStrip: '198.00',
        mrpPerStrip: '198.00',
        purchasePricePerBase: '24.1667',
        sellingPricePerBase: '33.0000',
        status: 'active',
      },
      // Sinex
      {
        medicineId: insertedMeds[5].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'SNX-2509',
        mfgDate: shiftDate(today, -180),
        expiryDate: shiftDate(today, 76), // Expiring within 90 days
        qtyBase: 240,
        purchasePricePerStrip: '22.00',
        sellingPricePerStrip: '30.00',
        mrpPerStrip: '30.00',
        purchasePricePerBase: '2.2000',
        sellingPricePerBase: '3.0000',
        status: 'active',
      },
      // Metformin 500 SR
      {
        medicineId: insertedMeds[6].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[1].id,
        batchNumber: 'MET-2602',
        mfgDate: shiftDate(today, -80),
        expiryDate: shiftDate(today, 510),
        qtyBase: 220,
        purchasePricePerStrip: '36.00',
        sellingPricePerStrip: '50.00',
        mrpPerStrip: '50.00',
        purchasePricePerBase: '3.6000',
        sellingPricePerBase: '5.0000',
        status: 'active',
      },
      // Amlodipine 5mg (low stock!)
      {
        medicineId: insertedMeds[7].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[1].id,
        batchNumber: 'AML-2510',
        mfgDate: shiftDate(today, -110),
        expiryDate: shiftDate(today, 380),
        qtyBase: 40, // below reorder 60
        purchasePricePerStrip: '32.00',
        sellingPricePerStrip: '45.00',
        mrpPerStrip: '45.00',
        purchasePricePerBase: '3.2000',
        sellingPricePerBase: '4.5000',
        status: 'active',
      },
      // Neurobion Forte (VAT applicable)
      {
        medicineId: insertedMeds[8].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'NRB-2603',
        mfgDate: shiftDate(today, -75),
        expiryDate: shiftDate(today, 410),
        qtyBase: 140,
        purchasePricePerStrip: '42.00',
        sellingPricePerStrip: '60.00',
        mrpPerStrip: '60.00',
        purchasePricePerBase: '4.2000',
        sellingPricePerBase: '6.0000',
        status: 'active',
      },
      // Dettol 250ml (VAT applicable)
      {
        medicineId: insertedMeds[9].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[2].id,
        batchNumber: 'DTL-2511',
        mfgDate: shiftDate(today, -100),
        expiryDate: shiftDate(today, 550),
        qtyBase: 28,
        purchasePricePerStrip: '165.00',
        sellingPricePerStrip: '220.00',
        mrpPerStrip: '220.00',
        purchasePricePerBase: '165.0000',
        sellingPricePerBase: '220.0000',
        status: 'active',
      },
      // Omron BP Monitor (VAT applicable)
      {
        medicineId: insertedMeds[10].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[2].id,
        batchNumber: 'OMR-2601',
        mfgDate: shiftDate(today, -90),
        expiryDate: shiftDate(today, 1200),
        qtyBase: 6,
        purchasePricePerStrip: '3100.00',
        sellingPricePerStrip: '3850.00',
        mrpPerStrip: '3850.00',
        purchasePricePerBase: '3100.0000',
        sellingPricePerBase: '3850.0000',
        status: 'active',
      },
      // Jeevan Jal ORS
      {
        medicineId: insertedMeds[11].id,
        branchId: mainBranch.id,
        supplierId: insertedSuppliers[0].id,
        batchNumber: 'JVN-2602',
        mfgDate: shiftDate(today, -45),
        expiryDate: shiftDate(today, 520),
        qtyBase: 90,
        purchasePricePerStrip: '11.00',
        sellingPricePerStrip: '15.00',
        mrpPerStrip: '15.00',
        purchasePricePerBase: '11.0000',
        sellingPricePerBase: '15.0000',
        status: 'active',
      },
    ];

    const insertedBatches = await tx.insert(medicineBatches).values(batchDefs).returning();

    // 8. Sample Purchases (recent 5 days for dashboard charts)
    const pDate1 = shiftDate(today, -3);
    const pDate2 = today;

    const [p1] = await tx
      .insert(purchases)
      .values({
        purchaseNo: 'PUR-2083-0001',
        supplierInvoiceNo: 'EMD-8841',
        supplierId: insertedSuppliers[0].id,
        branchId: mainBranch.id,
        purchaseDate: pDate1,
        purchaseDateBs: adToBs(pDate1).formatted,
        subtotal: '38500.00',
        discountAmount: '0.00',
        taxableAmount: '0.00',
        vatAmount: '0.00',
        grandTotal: '38500.00',
        paidAmount: '20000.00',
        dueAmount: '18500.00',
        paymentStatus: 'partial',
        notes: 'Monthly essential stock replenishment',
      })
      .returning();

    const [p2] = await tx
      .insert(purchases)
      .values({
        purchaseNo: 'PUR-2083-0002',
        supplierInvoiceNo: 'BPW-4120',
        supplierId: insertedSuppliers[1].id,
        branchId: mainBranch.id,
        purchaseDate: pDate2,
        purchaseDateBs: todayBs,
        subtotal: '22400.00',
        discountAmount: '0.00',
        taxableAmount: '0.00',
        vatAmount: '0.00',
        grandTotal: '22400.00',
        paidAmount: '10000.00',
        dueAmount: '12400.00',
        paymentStatus: 'partial',
        notes: 'Antibiotics and chronic care stock',
      })
      .returning();

    await tx.insert(purchaseItems).values([
      {
        purchaseId: p1.id,
        medicineId: insertedMeds[0].id,
        batchId: insertedBatches[1].id,
        batchNumber: 'CTM-2506B',
        mfgDate: insertedBatches[1].mfgDate,
        expiryDate: insertedBatches[1].expiryDate,
        qtyUnit: '35.00',
        unitType: 'strip',
        qtyBase: 350,
        ratePerUnit: '15.00',
        mrpPerUnit: '20.00',
        sellingPricePerUnit: '20.00',
        vatPercent: '0.00',
        lineTotal: '525.00',
      },
      {
        purchaseId: p2.id,
        medicineId: insertedMeds[4].id,
        batchId: insertedBatches[6].id,
        batchNumber: 'AMX-2601',
        mfgDate: insertedBatches[6].mfgDate,
        expiryDate: insertedBatches[6].expiryDate,
        qtyUnit: '16.00',
        unitType: 'strip',
        qtyBase: 96,
        ratePerUnit: '145.00',
        mrpPerUnit: '198.00',
        sellingPricePerUnit: '198.00',
        vatPercent: '0.00',
        lineTotal: '2320.00',
      },
    ]);

    // 9. Supplier Ledgers
    await tx.insert(supplierLedgers).values([
      {
        supplierId: insertedSuppliers[0].id,
        entryType: 'credit_purchase',
        referenceNo: p1.purchaseNo,
        debit: '0.00',
        credit: '18500.00',
        balanceAfter: '18500.00',
        paymentMethod: 'credit',
        notes: 'Balance from invoice EMD-8841',
        entryDate: pDate1,
        entryDateBs: adToBs(pDate1).formatted,
      },
      {
        supplierId: insertedSuppliers[1].id,
        entryType: 'credit_purchase',
        referenceNo: p2.purchaseNo,
        debit: '0.00',
        credit: '12400.00',
        balanceAfter: '12400.00',
        paymentMethod: 'credit',
        notes: 'Balance from invoice BPW-4120',
        entryDate: pDate2,
        entryDateBs: todayBs,
      },
    ]);

    // 10. Sample Sales across recent days + today
    const sampleSalesData = [
      {
        invoiceNo: 'HCP-2083-0001',
        invoiceType: 'VAT',
        customerId: insertedCustomers[2].id,
        customerName: insertedCustomers[2].name,
        customerPhone: insertedCustomers[2].phone,
        customerPan: insertedCustomers[2].panNumber,
        saleDate: shiftDate(today, -4),
        subtotal: '8580.00',
        taxableAmount: '7700.00',
        nonTaxableAmount: '880.00',
        vatAmount: '1001.00',
        grandTotal: '9581.00',
        paidAmount: '3161.00',
        dueAmount: '6420.00',
        paymentMethod: 'credit',
      },
      {
        invoiceNo: 'HCP-2083-0002',
        invoiceType: 'PAN',
        customerId: insertedCustomers[0].id,
        customerName: insertedCustomers[0].name,
        customerPhone: insertedCustomers[0].phone,
        customerPan: '',
        saleDate: shiftDate(today, -2),
        subtotal: '1850.00',
        taxableAmount: '0.00',
        nonTaxableAmount: '1850.00',
        vatAmount: '0.00',
        grandTotal: '1850.00',
        paidAmount: '0.00',
        dueAmount: '1850.00',
        paymentMethod: 'credit',
      },
      {
        invoiceNo: 'HCP-2083-0003',
        invoiceType: 'PAN',
        customerId: insertedCustomers[1].id,
        customerName: insertedCustomers[1].name,
        customerPhone: insertedCustomers[1].phone,
        customerPan: '',
        saleDate: shiftDate(today, -1),
        subtotal: '1440.00',
        taxableAmount: '0.00',
        nonTaxableAmount: '1440.00',
        vatAmount: '0.00',
        grandTotal: '1440.00',
        paidAmount: '500.00',
        dueAmount: '940.00',
        paymentMethod: 'mixed',
      },
      {
        invoiceNo: 'HCP-2083-0004',
        invoiceType: 'VAT',
        customerId: null,
        customerName: 'Walk-in Customer',
        customerPhone: '9841002291',
        customerPan: '',
        saleDate: today,
        subtotal: '4290.00',
        taxableAmount: '4070.00',
        nonTaxableAmount: '220.00',
        vatAmount: '529.10',
        grandTotal: '4819.10',
        paidAmount: '4819.10',
        dueAmount: '0.00',
        paymentMethod: 'cash',
      },
      {
        invoiceNo: 'HCP-2083-0005',
        invoiceType: 'PAN',
        customerId: insertedCustomers[3].id,
        customerName: insertedCustomers[3].name,
        customerPhone: insertedCustomers[3].phone,
        customerPan: '',
        saleDate: today,
        subtotal: '615.00',
        taxableAmount: '0.00',
        nonTaxableAmount: '615.00',
        vatAmount: '0.00',
        grandTotal: '615.00',
        paidAmount: '615.00',
        dueAmount: '0.00',
        paymentMethod: 'esewa',
      },
    ];

    const insertedSales = await tx
      .insert(sales)
      .values(
        sampleSalesData.map((s) => ({
          ...s,
          branchId: mainBranch.id,
          saleDateBs: adToBs(s.saleDate).formatted,
          status: 'completed',
        })),
      )
      .returning();

    await tx.insert(saleItems).values([
      {
        saleId: insertedSales[0].id,
        medicineId: insertedMeds[10].id,
        batchId: insertedBatches[12].id,
        batchNumber: 'OMR-2601',
        expiryDate: insertedBatches[12].expiryDate,
        medicineName: 'Omron Digital BP Monitor',
        qtySold: '2.00',
        unitType: 'piece',
        qtyBase: 2,
        unitRate: '3850.0000',
        costRateBase: '3100.0000',
        isVatApplicable: true,
        vatAmount: '1001.00',
        lineTotal: '8701.00',
      },
      {
        saleId: insertedSales[3].id,
        medicineId: insertedMeds[10].id,
        batchId: insertedBatches[12].id,
        batchNumber: 'OMR-2601',
        expiryDate: insertedBatches[12].expiryDate,
        medicineName: 'Omron Digital BP Monitor',
        qtySold: '1.00',
        unitType: 'piece',
        qtyBase: 1,
        unitRate: '3850.0000',
        costRateBase: '3100.0000',
        isVatApplicable: true,
        vatAmount: '500.50',
        lineTotal: '4350.50',
      },
      {
        saleId: insertedSales[3].id,
        medicineId: insertedMeds[9].id,
        batchId: insertedBatches[11].id,
        batchNumber: 'DTL-2511',
        expiryDate: insertedBatches[11].expiryDate,
        medicineName: 'Dettol Antiseptic 250ml',
        qtySold: '1.00',
        unitType: 'bottle',
        qtyBase: 1,
        unitRate: '220.0000',
        costRateBase: '165.0000',
        isVatApplicable: true,
        vatAmount: '28.60',
        lineTotal: '248.60',
      },
      {
        saleId: insertedSales[4].id,
        medicineId: insertedMeds[2].id,
        batchId: insertedBatches[3].id,
        batchNumber: 'PNT-2412',
        expiryDate: insertedBatches[3].expiryDate,
        medicineName: 'Pantop-40',
        qtySold: '5.00',
        unitType: 'strip',
        qtyBase: 50,
        unitRate: '95.0000',
        costRateBase: '6.8000',
        isVatApplicable: false,
        vatAmount: '0.00',
        lineTotal: '475.00',
      },
      {
        saleId: insertedSales[4].id,
        medicineId: insertedMeds[0].id,
        batchId: insertedBatches[0].id,
        batchNumber: 'CTM-2409A',
        expiryDate: insertedBatches[0].expiryDate,
        medicineName: 'Cetamol 500mg',
        qtySold: '7.00',
        unitType: 'strip',
        qtyBase: 70,
        unitRate: '20.0000',
        costRateBase: '1.4500',
        isVatApplicable: false,
        vatAmount: '0.00',
        lineTotal: '140.00',
      },
    ]);

    await tx.insert(invoicePayments).values([
      { saleId: insertedSales[0].id, method: 'bank', amount: '3161.00', referenceNo: 'NABIL-88291', status: 'verified' },
      { saleId: insertedSales[2].id, method: 'cash', amount: '500.00', referenceNo: 'CASH-PART', status: 'verified' },
      { saleId: insertedSales[3].id, method: 'cash', amount: '4819.10', referenceNo: 'CASH-004', status: 'verified' },
      { saleId: insertedSales[4].id, method: 'esewa', amount: '615.00', referenceNo: 'ESW-992841', status: 'verified' },
    ]);

    // 11. Customer Ledgers
    await tx.insert(customerLedgers).values([
      {
        customerId: insertedCustomers[0].id,
        entryType: 'credit_sale',
        referenceNo: 'HCP-2083-0002',
        debit: '1850.00',
        credit: '0.00',
        balanceAfter: '1850.00',
        paymentMethod: 'credit',
        notes: 'Monthly chronic prescription udharo',
        entryDate: shiftDate(today, -2),
        entryDateBs: adToBs(shiftDate(today, -2)).formatted,
      },
      {
        customerId: insertedCustomers[1].id,
        entryType: 'credit_sale',
        referenceNo: 'HCP-2083-0003',
        debit: '940.00',
        credit: '0.00',
        balanceAfter: '940.00',
        paymentMethod: 'credit',
        notes: 'Remaining balance after Rs. 500 cash payment',
        entryDate: shiftDate(today, -1),
        entryDateBs: adToBs(shiftDate(today, -1)).formatted,
      },
      {
        customerId: insertedCustomers[2].id,
        entryType: 'credit_sale',
        referenceNo: 'HCP-2083-0001',
        debit: '6420.00',
        credit: '0.00',
        balanceAfter: '6420.00',
        paymentMethod: 'credit',
        notes: 'Clinic surgical & BP monitor supply credit',
        entryDate: shiftDate(today, -4),
        entryDateBs: adToBs(shiftDate(today, -4)).formatted,
      },
    ]);

    // 12. Expenses & Incomes
    await tx.insert(expenses).values([
      {
        category: 'Shop Rent',
        description: 'Maharajgunj counter monthly rent',
        amount: '35000.00',
        paymentAccount: 'bank',
        referenceNo: 'CHQ-1042',
        expenseDate: shiftDate(today, -5),
        expenseDateBs: adToBs(shiftDate(today, -5)).formatted,
      },
      {
        category: 'Electricity & Internet',
        description: 'NEA bill & WorldLink Fiber',
        amount: '4850.00',
        paymentAccount: 'esewa',
        referenceNo: 'NEA-9821',
        expenseDate: shiftDate(today, -1),
        expenseDateBs: adToBs(shiftDate(today, -1)).formatted,
      },
      {
        category: 'Packaging & Thermal Rolls',
        description: '80mm thermal paper rolls & medicine pouches',
        amount: '1250.00',
        paymentAccount: 'cash',
        referenceNo: 'PETTY-12',
        expenseDate: today,
        expenseDateBs: todayBs,
      },
    ]);

    await tx.insert(incomes).values([
      {
        category: 'BP & Sugar Checkup Fee',
        description: 'Walk-in blood pressure and glucose screening',
        amount: '1200.00',
        paymentAccount: 'cash',
        referenceNo: 'SVC-01',
        incomeDate: today,
        incomeDateBs: todayBs,
      },
    ]);

    // 13. Initial Stock Movement & System Settings & Audit Log
    await tx.insert(stockMovements).values({
      medicineId: insertedMeds[0].id,
      batchId: insertedBatches[1].id,
      branchId: mainBranch.id,
      movementType: 'purchase',
      qtyBaseDelta: 350,
      referenceNo: p1.purchaseNo,
      reason: 'Opening purchase stock',
    });

    await tx.insert(systemSettings).values([
      { key: 'default_print_format', value: '80mm' },
      { key: 'default_language', value: 'en' },
      { key: 'allow_negative_stock', value: 'false' },
      { key: 'expiry_alert_days', value: '90' },
    ]);

    await tx.insert(auditLogs).values({
      userEmail: 'system',
      action: 'SYSTEM_INITIALIZED',
      entityType: 'pharmacy',
      entityId: String(pharmacy.id),
      summary: 'Initialized Himalayan Care Pharmacy ERP with Nepal demo catalog and batches',
    });
  });
}
