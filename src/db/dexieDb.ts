import Dexie, { Table } from 'dexie';
import {
  AppNotification,
  Branch,
  Category,
  Customer,
  Invoice,
  LabelTemplate,
  PaymentMethod,
  Product,
  Shift,
  SyncQueueItem,
  Unit,
} from '../types/pos';

export class MizanPosDexieDB extends Dexie {
  products!: Table<Product, string>;
  categories!: Table<Category, string>;
  units!: Table<Unit, string>;
  branches!: Table<Branch, string>;
  paymentMethods!: Table<PaymentMethod, string>;
  customers!: Table<Customer, string>;
  shifts!: Table<Shift, string>;
  invoices!: Table<Invoice, string>;
  labelTemplates!: Table<LabelTemplate, string>;
  notifications!: Table<AppNotification, string>;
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

export async function cacheTenantBundleOffline(data: {
  tenantId: string;
  products: Product[];
  categories: Category[];
  units: Unit[];
  branches: Branch[];
  paymentMethods: PaymentMethod[];
  customers: Customer[];
  shifts: Shift[];
  invoices: Invoice[];
  labelTemplates: LabelTemplate[];
  notifications: AppNotification[];
}) {
  await offlineDb.transaction(
    'rw',
    [
      offlineDb.products,
      offlineDb.categories,
      offlineDb.units,
      offlineDb.branches,
      offlineDb.paymentMethods,
      offlineDb.customers,
      offlineDb.shifts,
      offlineDb.invoices,
      offlineDb.labelTemplates,
      offlineDb.notifications,
    ],
    async () => {
      await offlineDb.products.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.categories.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.units.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.branches.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.paymentMethods.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.customers.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.shifts.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.invoices.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.labelTemplates.where('tenantId').equals(data.tenantId).delete();
      await offlineDb.notifications.where('tenantId').equals(data.tenantId).delete();

      if (data.products.length) await offlineDb.products.bulkPut(data.products);
      if (data.categories.length) await offlineDb.categories.bulkPut(data.categories);
      if (data.units.length) await offlineDb.units.bulkPut(data.units);
      if (data.branches.length) await offlineDb.branches.bulkPut(data.branches);
      if (data.paymentMethods.length) await offlineDb.paymentMethods.bulkPut(data.paymentMethods);
      if (data.customers.length) await offlineDb.customers.bulkPut(data.customers);
      if (data.shifts.length) await offlineDb.shifts.bulkPut(data.shifts);
      if (data.invoices.length) await offlineDb.invoices.bulkPut(data.invoices);
      if (data.labelTemplates.length) await offlineDb.labelTemplates.bulkPut(data.labelTemplates);
      if (data.notifications.length) await offlineDb.notifications.bulkPut(data.notifications);
    }
  );
}
