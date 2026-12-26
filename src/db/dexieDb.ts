import Dexie, { Table } from 'dexie';
import {
  AccountingVoucher,
  AppNotification,
  Branch,
  Category,
  ConflictRecord,
  Customer,
  DriverSettlement,
  Expense,
  InstallmentPlan,
  Invoice,
  LabelTemplate,
  PaymentMethod,
  Product,
  ProductBatch,
  PurchaseInvoice,
  PurchaseOrder,
  SalesRep,
  SerialNumberRecord,
  Shift,
  StoreDeliveryZone,
  StoreDriver,
  StoreOrder,
  Supplier,
  SyncQueueItem,
  Tenant,
  Unit,
  User,
  Warehouse,
  WarehouseInvoice,
} from '../types/pos';

export class MizanPosDexieDB extends Dexie {
  tenants!: Table<Tenant, string>;
  users!: Table<User, string>;
  products!: Table<Product, string>;
  categories!: Table<Category, string>;
  units!: Table<Unit, string>;
  branches!: Table<Branch, string>;
  warehouses!: Table<Warehouse, string>;
  paymentMethods!: Table<PaymentMethod, string>;
  customers!: Table<Customer, string>;
  suppliers!: Table<Supplier, string>;
  salesReps!: Table<SalesRep, string>;
  shifts!: Table<Shift, string>;
  invoices!: Table<Invoice, string>;
  purchases!: Table<PurchaseInvoice, string>;
  warehouseInvoices!: Table<WarehouseInvoice, string>;
  expenses!: Table<Expense, string>;
  accountingVouchers!: Table<AccountingVoucher, string>;
  installmentPlans!: Table<InstallmentPlan, string>;
  labelTemplates!: Table<LabelTemplate, string>;
  notifications!: Table<AppNotification, string>;
  storeOrders!: Table<StoreOrder, string>;
  storeDrivers!: Table<StoreDriver, string>;
  driverSettlements!: Table<DriverSettlement, string>;
  storeDeliveryZones!: Table<StoreDeliveryZone, string>;
  purchaseOrders!: Table<PurchaseOrder, string>;
  productBatches!: Table<ProductBatch, string>;
  serialRecords!: Table<SerialNumberRecord, string>;
  conflicts!: Table<ConflictRecord, string>;
  syncQueue!: Table<SyncQueueItem, number>;

  constructor() {
    super('mizan_pos_offline_db');
    this.version(1).stores({
      products: 'id, tenantId, categoryId, name',
      categories: 'id, tenantId, parentId',
      units: 'id, tenantId',
      branches: 'id, tenantId',
      paymentMethods: 'id, tenantId',
      customers: 'id, tenantId, phone',
      shifts: 'id, tenantId, branchId, status',
      invoices: 'id, uuid, tenantId, branchId, shiftId, syncStatus',
      labelTemplates: 'id, tenantId',
      notifications: 'id, tenantId, read',
      syncQueue: '++id, uuid, tenantId, status, entityType',
    });
    this.version(2).stores({
      products: 'id, tenantId, categoryId, name',
      categories: 'id, tenantId, parentId',
      units: 'id, tenantId',
      branches: 'id, tenantId',
      paymentMethods: 'id, tenantId',
      customers: 'id, tenantId, phone',
      salesReps: 'id, tenantId, branchId, name',
      shifts: 'id, tenantId, branchId, status',
      invoices: 'id, uuid, tenantId, branchId, shiftId, syncStatus',
      labelTemplates: 'id, tenantId',
      notifications: 'id, tenantId, read',
      syncQueue: '++id, uuid, tenantId, status, entityType',
    });
    this.version(3).stores({
      products: 'id, tenantId, categoryId, name',
      categories: 'id, tenantId, parentId',
      units: 'id, tenantId',
      branches: 'id, tenantId',
      warehouses: 'id, tenantId, branchId, code',
      paymentMethods: 'id, tenantId',
      customers: 'id, tenantId, phone',
      salesReps: 'id, tenantId, branchId, name',
      shifts: 'id, tenantId, branchId, status',
      invoices: 'id, uuid, tenantId, branchId, shiftId, syncStatus',
      labelTemplates: 'id, tenantId',
      notifications: 'id, tenantId, read',
      syncQueue: '++id, uuid, tenantId, status, entityType',
    });
    this.version(4).stores({
      products: 'id, tenantId, categoryId, name',
      categories: 'id, tenantId, parentId',
      units: 'id, tenantId',
      branches: 'id, tenantId',
      warehouses: 'id, tenantId, branchId, code',
      paymentMethods: 'id, tenantId',
      customers: 'id, tenantId, phone',
      salesReps: 'id, tenantId, branchId, name',
      shifts: 'id, tenantId, branchId, status',
      invoices: 'id, uuid, tenantId, branchId, shiftId, syncStatus',
      labelTemplates: 'id, tenantId',
      notifications: 'id, tenantId, read',
      storeOrders: 'id, tenantId, branchId, driverId, status, paymentStatus, createdAt',
      storeDrivers: 'id, tenantId, branchId, userId, active',
      driverSettlements: 'id, tenantId, branchId, driverId, shiftId, settledAt',
      storeDeliveryZones: 'id, tenantId, branchId, active',
      syncQueue: '++id, uuid, tenantId, status, entityType',
    });
    this.version(5).stores({
      products: 'id, tenantId, categoryId, name',
      categories: 'id, tenantId, parentId',
      units: 'id, tenantId',
      branches: 'id, tenantId',
      warehouses: 'id, tenantId, branchId, code',
      paymentMethods: 'id, tenantId',
      customers: 'id, tenantId, phone',
      salesReps: 'id, tenantId, branchId, name',
      shifts: 'id, tenantId, branchId, status',
      invoices: 'id, uuid, tenantId, branchId, shiftId, syncStatus',
      labelTemplates: 'id, tenantId',
      notifications: 'id, tenantId, read',
      storeOrders: 'id, tenantId, branchId, driverId, status, paymentStatus, createdAt',
      storeDrivers: 'id, tenantId, branchId, userId, active',
      driverSettlements: 'id, tenantId, branchId, driverId, shiftId, settledAt',
      storeDeliveryZones: 'id, tenantId, branchId, active',
      purchaseOrders: 'id, tenantId, branchId, status, createdAt',
      productBatches: 'id, tenantId, branchId, variantId, expiryDate',
      serialRecords: 'id, tenantId, branchId, variantId, status, serialNumber',
      syncQueue: '++id, uuid, tenantId, status, entityType',
    });
    this.version(6).stores({
      tenants: 'id, slug',
      users: 'id, tenantId, branchId, role',
      products: 'id, tenantId, categoryId, name',
      categories: 'id, tenantId, parentId',
      units: 'id, tenantId',
      branches: 'id, tenantId',
      warehouses: 'id, tenantId, branchId, code',
      paymentMethods: 'id, tenantId',
      customers: 'id, tenantId, phone',
      suppliers: 'id, tenantId',
      salesReps: 'id, tenantId, branchId, name',
      shifts: 'id, tenantId, branchId, status',
      invoices: 'id, uuid, tenantId, branchId, shiftId, syncStatus',
      purchases: 'id, tenantId, branchId, supplierId, createdAt',
      warehouseInvoices: 'id, tenantId, branchId, type, createdAt',
      expenses: 'id, tenantId, branchId, shiftId, createdAt',
      accountingVouchers: 'id, tenantId, branchId, type, createdAt',
      installmentPlans: 'id, tenantId, branchId, customerId, invoiceId, status',
      labelTemplates: 'id, tenantId',
      notifications: 'id, tenantId, read',
      storeOrders: 'id, tenantId, branchId, driverId, status, paymentStatus, createdAt',
      storeDrivers: 'id, tenantId, branchId, userId, active',
      driverSettlements: 'id, tenantId, branchId, driverId, shiftId, settledAt',
      storeDeliveryZones: 'id, tenantId, branchId, active',
      purchaseOrders: 'id, tenantId, branchId, status, createdAt',
      productBatches: 'id, tenantId, branchId, variantId, expiryDate',
      serialRecords: 'id, tenantId, branchId, variantId, status, serialNumber',
      conflicts: 'id, tenantId, uuid, resolved',
      syncQueue: '++id, uuid, tenantId, status, entityType',
    });
  }
}

export const offlineDb = new MizanPosDexieDB();

export function getOrCreateDeviceId(): string {
  const key = 'mizan_pos_device_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `POS-WEB-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    localStorage.setItem(key, id);
  }
  return id;
}

export async function cacheAllTenantsOffline(tenants: Tenant[]) {
  if (!Array.isArray(tenants) || tenants.length === 0) return;
  await offlineDb.transaction('rw', [offlineDb.tenants], async () => {
    await offlineDb.tenants.bulkPut(tenants);
  });
}

export async function cacheTenantBundleOffline(data: {
  tenantId: string;
  tenant?: Tenant;
  users?: User[];
  products: Product[];
  categories: Category[];
  units: Unit[];
  branches: Branch[];
  warehouses?: Warehouse[];
  paymentMethods: PaymentMethod[];
  customers: Customer[];
  suppliers?: Supplier[];
  salesReps?: SalesRep[];
  shifts: Shift[];
  invoices: Invoice[];
  purchases?: PurchaseInvoice[];
  warehouseInvoices?: WarehouseInvoice[];
  expenses?: Expense[];
  accountingVouchers?: AccountingVoucher[];
  installmentPlans?: InstallmentPlan[];
  labelTemplates: LabelTemplate[];
  notifications: AppNotification[];
  storeOrders?: StoreOrder[];
  storeDrivers?: StoreDriver[];
  driverSettlements?: DriverSettlement[];
  storeDeliveryZones?: StoreDeliveryZone[];
  purchaseOrders?: PurchaseOrder[];
  productBatches?: ProductBatch[];
  serialRecords?: SerialNumberRecord[];
  conflicts?: ConflictRecord[];
}) {
  await offlineDb.transaction(
    'rw',
    [
      offlineDb.tenants,
      offlineDb.users,
      offlineDb.products,
      offlineDb.categories,
      offlineDb.units,
      offlineDb.branches,
      offlineDb.warehouses,
      offlineDb.paymentMethods,
      offlineDb.customers,
      offlineDb.suppliers,
      offlineDb.salesReps,
      offlineDb.shifts,
      offlineDb.invoices,
      offlineDb.purchases,
      offlineDb.warehouseInvoices,
      offlineDb.expenses,
      offlineDb.accountingVouchers,
      offlineDb.installmentPlans,
      offlineDb.labelTemplates,
      offlineDb.notifications,
      offlineDb.storeOrders,
      offlineDb.storeDrivers,
      offlineDb.driverSettlements,
      offlineDb.storeDeliveryZones,
      offlineDb.purchaseOrders,
      offlineDb.productBatches,
      offlineDb.serialRecords,
      offlineDb.conflicts,
    ],
    async () => {
      if (data.tenant) {
        await offlineDb.tenants.put(data.tenant);
      }
      if (Array.isArray(data.users)) {
        await offlineDb.users.where('tenantId').equals(data.tenantId).delete();
        if (data.users.length) await offlineDb.users.bulkPut(data.users);
      }
      await offlineDb.products.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.categories.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.units.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.branches.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.warehouses.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.paymentMethods.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.customers.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.suppliers.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.salesReps.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.shifts.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.invoices.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.purchases.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.warehouseInvoices.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.expenses.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.accountingVouchers.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.installmentPlans.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.labelTemplates.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.notifications.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.storeOrders.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.storeDrivers.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.driverSettlements.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.storeDeliveryZones.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.purchaseOrders.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.productBatches.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.serialRecords.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.conflicts.where('tenantId').equals(data.tenantId).delete();

      if (data.products.length) await offlineDb.products.bulkPut(data.products);
      if (data.categories.length) await offlineDb.categories.bulkPut(data.categories);
      if (data.units.length) await offlineDb.units.bulkPut(data.units);
      if (data.branches.length) await offlineDb.branches.bulkPut(data.branches);
      if (data.warehouses?.length) await offlineDb.warehouses.bulkPut(data.warehouses);
      if (data.paymentMethods.length) await offlineDb.paymentMethods.bulkPut(data.paymentMethods);
      if (data.customers.length) await offlineDb.customers.bulkPut(data.customers);
      if (data.suppliers?.length) await offlineDb.suppliers.bulkPut(data.suppliers);
      if (data.salesReps?.length) await offlineDb.salesReps.bulkPut(data.salesReps);
      if (data.shifts.length) await offlineDb.shifts.bulkPut(data.shifts);
      if (data.invoices.length) await offlineDb.invoices.bulkPut(data.invoices);
      if (data.purchases?.length) await offlineDb.purchases.bulkPut(data.purchases);
      if (data.warehouseInvoices?.length) await offlineDb.warehouseInvoices.bulkPut(data.warehouseInvoices);
      if (data.expenses?.length) await offlineDb.expenses.bulkPut(data.expenses);
      if (data.accountingVouchers?.length) await offlineDb.accountingVouchers.bulkPut(data.accountingVouchers);
      if (data.installmentPlans?.length) await offlineDb.installmentPlans.bulkPut(data.installmentPlans);
      if (data.labelTemplates.length) await offlineDb.labelTemplates.bulkPut(data.labelTemplates);
      if (data.notifications.length) await offlineDb.notifications.bulkPut(data.notifications);
      if (data.storeOrders?.length) await offlineDb.storeOrders.bulkPut(data.storeOrders);
      if (data.storeDrivers?.length) await offlineDb.storeDrivers.bulkPut(data.storeDrivers);
      if (data.driverSettlements?.length) await offlineDb.driverSettlements.bulkPut(data.driverSettlements);
      if (data.storeDeliveryZones?.length) await offlineDb.storeDeliveryZones.bulkPut(data.storeDeliveryZones);
      if (data.purchaseOrders?.length) await offlineDb.purchaseOrders.bulkPut(data.purchaseOrders);
      if (data.productBatches?.length) await offlineDb.productBatches.bulkPut(data.productBatches);
      if (data.serialRecords?.length) await offlineDb.serialRecords.bulkPut(data.serialRecords);
      if (data.conflicts?.length) await offlineDb.conflicts.bulkPut(data.conflicts);
    }
  );
}
