import fs from 'fs';
import mysql, { Connection, Pool, PoolConnection } from 'mysql2/promise';
import type {
  AccountingVoucher,
  ApiKeyRecord,
  AppNotification,
  AuditLog,
  Branch,
  Category,
  ChartAccountNode,
  ConflictRecord,
  Customer,
  DriverSettlement,
  Expense,
  InstallmentPlan,
  Invoice,
  LabelTemplate,
  PaymentMethod,
  PrintJob,
  Product,
  ProductBatch,
  PurchaseInvoice,
  PurchaseOrder,
  PushRule,
  PushSubscriptionRecord,
  SalesRep,
  SalesRepCommissionScheme,
  SerialNumberRecord,
  Shift,
  StoreCoupon,
  StoreDeliveryZone,
  StoreDriver,
  StoreOffer,
  StoreOrder,
  StoreSettings,
  StoreSlide,
  Supplier,
  Tenant,
  Unit,
  User,
  Warehouse,
  WarehouseInvoice,
  WebhookRecord,
} from './src/types/pos';

export interface MysqlConnectionConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  password?: string;
  prefix?: string;
  socketPath?: string;
  ssl?: boolean;
}

export interface MysqlActiveSessionRow {
  sessionId: string;
  deviceId: string;
  deviceLabel: string;
  loginAt: string;
}

export interface MysqlChartAccountRow extends ChartAccountNode {
  tenantId: string;
}

export interface MysqlUserRow extends User {
  pinHash?: string;
  passwordHash?: string;
}

export interface MysqlStoreSnapshot {
  tenants: Tenant[];
  branches: Branch[];
  warehouses: Warehouse[];
  users: MysqlUserRow[];
  categories: Category[];
  units: Unit[];
  products: Product[];
  paymentMethods: PaymentMethod[];
  salesReps: SalesRep[];
  salesRepCommissionSchemes?: SalesRepCommissionScheme[];
  customers: Customer[];
  suppliers: Supplier[];
  shifts: Shift[];
  invoices: Invoice[];
  installmentPlans?: InstallmentPlan[];
  quotations?: Array<Record<string, unknown>>;
  loyaltyTxs?: Array<Record<string, unknown>>;
  roleTemplates?: Array<Record<string, unknown>>;
  purchases: PurchaseInvoice[];
  warehouseInvoices: WarehouseInvoice[];
  expenses: Expense[];
  chartAccounts: MysqlChartAccountRow[];
  accountingVouchers: AccountingVoucher[];
  labelTemplates: LabelTemplate[];
  printJobs: PrintJob[];
  notifications: AppNotification[];
  pushSubscriptions: PushSubscriptionRecord[];
  apiKeys: ApiKeyRecord[];
  webhooks: WebhookRecord[];
  auditLogs: AuditLog[];
  conflicts: ConflictRecord[];
  pushRules: PushRule[];
  storeSettings?: Record<string, StoreSettings>;
  storeSlides?: StoreSlide[];
  storeOffers?: StoreOffer[];
  storeCoupons?: StoreCoupon[];
  storeDeliveryZones?: StoreDeliveryZone[];
  storeDrivers?: StoreDriver[];
  driverSettlements?: DriverSettlement[];
  storeCustomers?: Array<Record<string, unknown>>;
  storeOrders?: StoreOrder[];
  purchaseOrders?: PurchaseOrder[];
  productBatches?: ProductBatch[];
  serialRecords?: SerialNumberRecord[];
  processedIdempotencyKeys: Record<string, { invoiceId: string; createdAt: string }>;
  activeSessions: Record<string, MysqlActiveSessionRow>;
  invoiceNumberSequences?: Record<string, Record<string, { lastNumber: string; updatedAt: string }>>;
  installLockJson?: string;
  adminPasswordSha256?: string;
}

function sanitizePrefix(raw?: string): string {
  if (raw === undefined || raw === null) return 'a33_';
  const trimmed = String(raw).trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'none') return '';
  return trimmed.replace(/[^a-zA-Z0-9_]/g, '');
}

const COMMON_LINUX_SOCKETS = [
  '/var/run/mysqld/mysqld.sock',
  '/var/lib/mysql/mysql.sock',
  '/tmp/mysql.sock',
];

function buildConnectCandidates(cfg: MysqlConnectionConfig): mysql.ConnectionOptions[] {
  const sslEnabled =
    cfg.ssl !== undefined
      ? cfg.ssl
      : String(process.env.DB_SSL || '').trim().toLowerCase() === 'true';
  const base: mysql.ConnectionOptions = {
    user: cfg.username,
    password: cfg.password || '',
    database: cfg.database,
    charset: 'utf8mb4',
    connectTimeout: 5000,
    ...(sslEnabled ? { ssl: { rejectUnauthorized: true } } : {}),
  };

  if (cfg.socketPath && cfg.socketPath.trim()) {
    return [{ ...base, socketPath: cfg.socketPath.trim() }];
  }

  const host = (cfg.host || '127.0.0.1').trim();
  const port = Number(cfg.port) || 3306;
  const candidates: mysql.ConnectionOptions[] = [{ ...base, host, port }];

  if (host === 'localhost') {
    candidates.push({ ...base, host: '127.0.0.1', port });
    for (const sock of COMMON_LINUX_SOCKETS) {
      if (fs.existsSync(sock)) {
        candidates.push({ ...base, socketPath: sock });
      }
    }
  }
  return candidates;
}

export async function openMysqlConnection(cfg: MysqlConnectionConfig): Promise<{
  conn: Connection;
  resolvedOption: mysql.ConnectionOptions;
}> {
  const candidates = buildConnectCandidates(cfg);
  let lastError: unknown = null;

  for (const opt of candidates) {
    try {
      const conn = await mysql.createConnection(opt);
      await conn.ping();
      return { conn, resolvedOption: opt };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('تعذر الاتصال بخادم MySQL.');
}

export function formatMysqlErrorArabic(err: unknown, cfg: MysqlConnectionConfig): string {
  const e = err as { code?: string; errno?: number; message?: string };
  switch (e?.code) {
    case 'ER_ACCESS_DENIED_ERROR':
      return `تم رفض الدخول لقاعدة البيانات: تأكد من اسم المستخدم (${cfg.username}) وكلمة المرور من لوحة هوستنجر hPanel.`;
    case 'ER_BAD_DB_ERROR':
      return `قاعدة البيانات (${cfg.database}) غير موجودة. يرجى إنشاؤها أولاً من قسم Databases في لوحة هوستنجر.`;
    case 'ENOTFOUND':
      return `تعذر العثور على مضيف قاعدة البيانات (${cfg.host}). في استضافة هوستنجر المشتركة استخدم localhost أو 127.0.0.1.`;
    case 'ECONNREFUSED':
    case 'ETIMEDOUT':
      return `تعذر الوصول إلى خادم MySQL على ${cfg.host}:${cfg.port}. تأكد من استخدام localhost على استضافة هوستنجر المشتركة.`;
    default:
      return e?.message || 'فشل الاتصال بقاعدة بيانات MySQL.';
  }
}

export async function testMysqlConnection(cfg: MysqlConnectionConfig): Promise<{
  ok: boolean;
  version?: string;
  resolvedSocketOrHost?: string;
  resolvedHost?: string;
  fallbackUsed?: boolean;
  message: string;
}> {
  const prefix = sanitizePrefix(cfg.prefix);
  let conn: Connection | null = null;
  try {
    const opened = await openMysqlConnection(cfg);
    conn = opened.conn;
    const [rows] = await conn.query('SELECT VERSION() AS version, DATABASE() AS dbName');
    const info = Array.isArray(rows) && rows.length > 0 ? (rows[0] as { version?: string; dbName?: string }) : {};

    const probeTable = `\`${prefix}install_probe\``;
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ${probeTable} (id INT PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );
    await conn.query(`DROP TABLE IF EXISTS ${probeTable}`);

    const requestedHost = (cfg.host || 'localhost').trim();
    const resolvedHost = opened.resolvedOption.socketPath
      ? undefined
      : opened.resolvedOption.host || requestedHost;
    const fallbackUsed =
      requestedHost.toLowerCase() === 'localhost' &&
      Boolean(opened.resolvedOption.socketPath || resolvedHost === '127.0.0.1');

    const via = opened.resolvedOption.socketPath
      ? `Socket: ${opened.resolvedOption.socketPath}`
      : `${opened.resolvedOption.host}:${opened.resolvedOption.port}`;

    const fallbackNote =
      requestedHost.toLowerCase() === 'localhost' && resolvedHost === '127.0.0.1'
        ? ' — تعذّر localhost وتم التحويل تلقائياً إلى 127.0.0.1 بنجاح'
        : '';

    return {
      ok: true,
      version: info.version || 'MySQL/MariaDB',
      resolvedSocketOrHost: via,
      resolvedHost,
      fallbackUsed,
      message: `تم الاتصال بقاعدة بيانات هوستنجر بنجاح (${info.version || 'MySQL'} · ${via})${fallbackNote} وتم التحقق من صلاحية إنشاء جميع الجداول.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: formatMysqlErrorArabic(err, cfg),
    };
  } finally {
    if (conn) {
      await conn.end().catch(() => {});
    }
  }
}

function getCreateTableStatements(rawPrefix?: string): string[] {
  const p = sanitizePrefix(rawPrefix);
  return [
    `CREATE TABLE IF NOT EXISTS \`${p}app_state\` (
      state_key VARCHAR(64) NOT NULL PRIMARY KEY,
      payload LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}tenants\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      slug VARCHAR(120) NOT NULL DEFAULT '',
      domain VARCHAR(255) NOT NULL DEFAULT '',
      plan VARCHAR(32) NOT NULL DEFAULT 'enterprise',
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      isolation_mode VARCHAR(32) NOT NULL DEFAULT 'shared_db',
      currency VARCHAR(32) NOT NULL,
      decimals TINYINT(1) NOT NULL DEFAULT 3,
      tax_rate DECIMAL(10,3) NOT NULL DEFAULT 0,
      logo_data_url MEDIUMTEXT NULL,
      settings_json LONGTEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}branches\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      code VARCHAR(80) NOT NULL,
      phone VARCHAR(64) NULL,
      address VARCHAR(500) NULL,
      printer_ip VARCHAR(64) NULL,
      default_label_template_id VARCHAR(80) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      INDEX idx_branches_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}warehouses\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      code VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_en VARCHAR(255) NULL,
      type VARCHAR(32) NOT NULL DEFAULT 'main',
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      address VARCHAR(500) NULL,
      keeper_name VARCHAR(255) NULL,
      phone VARCHAR(64) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_warehouses_tenant (tenant_id),
      INDEX idx_warehouses_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}users\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL,
      role VARCHAR(64) NOT NULL,
      auth_mode VARCHAR(16) NOT NULL DEFAULT 'pin',
      pin_code VARCHAR(16) NOT NULL DEFAULT '',
      pin_hash VARCHAR(255) NULL,
      password_hash VARCHAR(255) NULL,
      password_sha256 VARCHAR(128) NULL,
      custom_permissions_json TEXT NULL,
      sales_rep_id VARCHAR(80) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      INDEX idx_users_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}categories\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      parent_id VARCHAR(80) NULL,
      name VARCHAR(255) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_categories_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}units\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(120) NOT NULL,
      short_name VARCHAR(32) NOT NULL,
      INDEX idx_units_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}products\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      category_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_en VARCHAR(255) NULL,
      image_url MEDIUMTEXT NULL,
      branch_ids_json TEXT NOT NULL,
      warehouse_ids_json TEXT NULL,
      variants_json LONGTEXT NOT NULL,
      is_stockable TINYINT(1) NOT NULL DEFAULT 1,
      active TINYINT(1) NOT NULL DEFAULT 1,
      INDEX idx_products_tenant (tenant_id),
      INDEX idx_products_cat (category_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}variant_units\` (
      id VARCHAR(120) NOT NULL PRIMARY KEY,
      variant_id VARCHAR(120) NOT NULL,
      unit_id VARCHAR(80) NOT NULL,
      conversion_factor DECIMAL(18,6) NOT NULL,
      price_override DECIMAL(18,4) NULL,
      barcode VARCHAR(128) NULL,
      is_base TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      sort_order INT NOT NULL DEFAULT 0,
      UNIQUE KEY uq_variant_units_var_unit (variant_id, unit_id),
      INDEX idx_variant_units_barcode (barcode),
      INDEX idx_variant_units_var_active (variant_id, is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}payment_methods\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(120) NOT NULL,
      type VARCHAR(32) NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_pm_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}sales_reps\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      code VARCHAR(64) NOT NULL DEFAULT '',
      name VARCHAR(255) NOT NULL,
      name_en VARCHAR(255) NULL,
      phone VARCHAR(64) NOT NULL DEFAULT '',
      commission_rate DECIMAL(6,2) NOT NULL DEFAULT 0,
      installment_collection_commission_rate DECIMAL(6,2) NOT NULL DEFAULT 0,
      commission_scheme_id VARCHAR(80) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_sales_reps_tenant (tenant_id),
      INDEX idx_sales_reps_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}customers\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(64) NOT NULL DEFAULT '',
      account_number VARCHAR(80) NULL,
      address VARCHAR(500) NULL,
      sales_rep_id VARCHAR(80) NULL,
      sales_rep_name VARCHAR(255) NULL,
      loyalty_points INT NOT NULL DEFAULT 0,
      total_spent DECIMAL(14,3) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_customers_tenant (tenant_id),
      INDEX idx_customers_rep (sales_rep_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}suppliers\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(64) NOT NULL DEFAULT '',
      tax_number VARCHAR(120) NOT NULL DEFAULT '',
      opening_balance DECIMAL(14,3) NOT NULL DEFAULT 0,
      INDEX idx_suppliers_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}shifts\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL,
      opening_cash DECIMAL(14,3) NOT NULL DEFAULT 0,
      closing_cash DECIMAL(14,3) NULL,
      expected_cash DECIMAL(14,3) NOT NULL DEFAULT 0,
      total_sales DECIMAL(14,3) NOT NULL DEFAULT 0,
      total_returns DECIMAL(14,3) NOT NULL DEFAULT 0,
      total_expenses DECIMAL(14,3) NOT NULL DEFAULT 0,
      invoice_count INT NOT NULL DEFAULT 0,
      opened_at VARCHAR(40) NOT NULL,
      closed_at VARCHAR(40) NULL,
      created_offline TINYINT(1) NOT NULL DEFAULT 0,
      events_json LONGTEXT NULL,
      INDEX idx_shifts_tenant_branch (tenant_id, branch_id),
      INDEX idx_shifts_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}invoices\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      uuid VARCHAR(80) NOT NULL DEFAULT '',
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      warehouse_id VARCHAR(80) NULL,
      warehouse_name VARCHAR(255) NULL,
      shift_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL DEFAULT '',
      customer_id VARCHAR(80) NULL,
      customer_name VARCHAR(255) NULL,
      sales_rep_id VARCHAR(80) NULL,
      sales_rep_name VARCHAR(255) NULL,
      parent_invoice_id VARCHAR(80) NULL,
      invoice_number VARCHAR(512) NOT NULL,
      offline_invoice_number VARCHAR(512) NULL,
      type VARCHAR(32) NOT NULL,
      invoice_category VARCHAR(32) NULL,
      numbering_type VARCHAR(32) NULL,
      print_format VARCHAR(16) NULL,
      collection_status VARCHAR(24) NULL,
      collected_amount DECIMAL(14,3) NULL,
      collected_at VARCHAR(40) NULL,
      collection_voucher_id VARCHAR(80) NULL,
      due_date VARCHAR(40) NULL,
      invoice_date VARCHAR(40) NULL,
      is_installment TINYINT(1) NOT NULL DEFAULT 0,
      installment_plan_id VARCHAR(100) NULL,
      is_online_order TINYINT(1) NOT NULL DEFAULT 0,
      online_order_id VARCHAR(100) NULL,
      online_order_number VARCHAR(100) NULL,
      online_payment_status VARCHAR(24) NULL,
      delivery_fee DECIMAL(14,3) NULL,
      invoice_notes TEXT NULL,
      invoice_notes_en TEXT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'completed',
      subtotal DECIMAL(14,3) NOT NULL DEFAULT 0,
      discount DECIMAL(14,3) NOT NULL DEFAULT 0,
      tax DECIMAL(14,3) NOT NULL DEFAULT 0,
      net_total DECIMAL(14,3) NOT NULL DEFAULT 0,
      items_json LONGTEXT NULL,
      payments_json LONGTEXT NULL,
      created_offline TINYINT(1) NOT NULL DEFAULT 0,
      sync_status VARCHAR(32) NOT NULL DEFAULT 'synced',
      device_id VARCHAR(80) NOT NULL DEFAULT '',
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_invoices_tenant_shift (tenant_id, shift_id),
      INDEX idx_invoices_tenant_branch_date (tenant_id, branch_id, created_at),
      INDEX idx_invoices_branch_date (branch_id, created_at),
      INDEX idx_invoices_tenant_num (tenant_id, numbering_type, invoice_number(128))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}purchases\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      warehouse_id VARCHAR(80) NULL,
      warehouse_name VARCHAR(255) NULL,
      supplier_id VARCHAR(80) NOT NULL,
      supplier_name VARCHAR(255) NOT NULL,
      reference_no VARCHAR(512) NOT NULL,
      type VARCHAR(32) NOT NULL,
      total_amount DECIMAL(14,3) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(14,3) NOT NULL DEFAULT 0,
      items_json LONGTEXT NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_purchases_tenant (tenant_id),
      INDEX idx_purchases_supplier (supplier_id),
      INDEX idx_purchases_tenant_ref (tenant_id, type, reference_no(128))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}warehouse_invoices\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      warehouse_id VARCHAR(80) NULL,
      warehouse_name VARCHAR(255) NULL,
      target_branch_id VARCHAR(80) NULL,
      target_warehouse_id VARCHAR(80) NULL,
      target_warehouse_name VARCHAR(255) NULL,
      reference_no VARCHAR(512) NOT NULL,
      type VARCHAR(40) NOT NULL,
      notes TEXT NULL,
      total_cost_impact DECIMAL(14,3) NOT NULL DEFAULT 0,
      items_json LONGTEXT NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_wh_tenant (tenant_id),
      INDEX idx_wh_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}expenses\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      shift_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      category VARCHAR(120) NOT NULL,
      description VARCHAR(500) NOT NULL,
      amount DECIMAL(14,3) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_expenses_shift (tenant_id, shift_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}chart_accounts\` (
      id VARCHAR(80) NOT NULL,
      tenant_id VARCHAR(80) NOT NULL,
      code VARCHAR(32) NOT NULL,
      name VARCHAR(255) NOT NULL,
      parent_id VARCHAR(80) NULL,
      level TINYINT(1) NOT NULL DEFAULT 4,
      type VARCHAR(32) NOT NULL,
      normal_balance VARCHAR(16) NOT NULL,
      sub_group VARCHAR(32) NULL,
      is_group TINYINT(1) NOT NULL DEFAULT 0,
      system_key VARCHAR(64) NULL,
      closing_section VARCHAR(32) NULL,
      is_system TINYINT(1) NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      PRIMARY KEY (tenant_id, id),
      INDEX idx_coa_code (tenant_id, code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}accounting_vouchers\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      voucher_number VARCHAR(100) NOT NULL,
      type VARCHAR(32) NOT NULL,
      channel VARCHAR(32) NOT NULL,
      from_account_id VARCHAR(80) NULL,
      to_account_id VARCHAR(80) NULL,
      from_account VARCHAR(255) NOT NULL,
      to_account VARCHAR(255) NOT NULL,
      category VARCHAR(120) NOT NULL,
      party_type VARCHAR(32) NULL,
      party_id VARCHAR(80) NULL,
      party_name VARCHAR(255) NULL,
      sales_rep_id VARCHAR(80) NULL,
      sales_rep_name VARCHAR(255) NULL,
      amount DECIMAL(14,3) NOT NULL DEFAULT 0,
      reference_no VARCHAR(120) NULL,
      linked_invoice_id VARCHAR(80) NULL,
      notes TEXT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_vouchers_tenant (tenant_id),
      INDEX idx_vouchers_date (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}label_templates\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      width_mm DECIMAL(8,2) NOT NULL,
      height_mm DECIMAL(8,2) NOT NULL,
      columns_count INT NOT NULL DEFAULT 1,
      rows_count INT NOT NULL DEFAULT 1,
      gap_x_mm DECIMAL(8,2) NOT NULL DEFAULT 2,
      gap_y_mm DECIMAL(8,2) NOT NULL DEFAULT 2,
      dpi INT NOT NULL DEFAULT 203,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      branch_id VARCHAR(80) NOT NULL DEFAULT 'all',
      category_id VARCHAR(80) NOT NULL DEFAULT 'all',
      elements_json LONGTEXT NOT NULL,
      INDEX idx_labels_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}print_jobs\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      template_name VARCHAR(255) NOT NULL,
      language VARCHAR(32) NOT NULL,
      transport VARCHAR(32) NOT NULL,
      total_labels INT NOT NULL DEFAULT 1,
      summary VARCHAR(500) NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_printjobs_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}notifications\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      type VARCHAR(64) NOT NULL,
      title VARCHAR(255) NOT NULL,
      body TEXT NOT NULL,
      deep_link_view VARCHAR(80) NOT NULL,
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_notif_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}push_subscriptions\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      device_name VARCHAR(255) NOT NULL,
      endpoint_masked VARCHAR(500) NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_pushsub_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}api_keys\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      name VARCHAR(255) NOT NULL,
      prefix VARCHAR(32) NOT NULL,
      token_preview VARCHAR(120) NOT NULL,
      key_hash VARCHAR(128) NULL,
      scopes_json TEXT NOT NULL,
      rate_limit_per_min INT NOT NULL DEFAULT 60,
      last_used_at VARCHAR(40) NULL,
      revoked TINYINT(1) NOT NULL DEFAULT 0,
      revoked_at VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_apikeys_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}webhooks\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      url VARCHAR(500) NOT NULL,
      events_json TEXT NOT NULL,
      secret_masked VARCHAR(120) NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      last_status INT NULL,
      INDEX idx_webhooks_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}audit_logs\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      action VARCHAR(120) NOT NULL,
      entity VARCHAR(120) NOT NULL,
      details TEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_audit_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}conflicts\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      uuid VARCHAR(80) NOT NULL,
      entity_type VARCHAR(32) NOT NULL,
      reason TEXT NOT NULL,
      local_summary TEXT NOT NULL,
      server_resolution TEXT NOT NULL,
      resolved TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_conflicts_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}active_sessions\` (
      user_id VARCHAR(80) NOT NULL PRIMARY KEY,
      session_id VARCHAR(120) NOT NULL,
      device_id VARCHAR(120) NOT NULL DEFAULT '',
      device_label VARCHAR(255) NOT NULL DEFAULT '',
      login_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}installment_plans\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL DEFAULT '',
      customer_id VARCHAR(80) NOT NULL DEFAULT '',
      sales_rep_id VARCHAR(80) NULL,
      invoice_id VARCHAR(100) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      plan_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_inst_plans_tenant_status (tenant_id, status),
      INDEX idx_inst_plans_customer (tenant_id, customer_id),
      INDEX idx_inst_plans_rep (tenant_id, sales_rep_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}quotations\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL DEFAULT '',
      customer_id VARCHAR(80) NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'draft',
      quote_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_quotes_tenant_status (tenant_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}loyalty_txs\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      customer_id VARCHAR(80) NOT NULL DEFAULT '',
      type VARCHAR(32) NOT NULL DEFAULT 'earn',
      tx_json LONGTEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_loyalty_tenant_customer (tenant_id, customer_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}role_templates\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL DEFAULT 'global',
      role_key VARCHAR(64) NOT NULL,
      template_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_role_tpl_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}sales_rep_schemes\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NULL,
      scheme_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_rep_schemes_tenant (tenant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}store_configs\` (
      tenant_id VARCHAR(80) NOT NULL,
      config_key VARCHAR(64) NOT NULL,
      config_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      PRIMARY KEY (tenant_id, config_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}store_customers\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      phone VARCHAR(64) NOT NULL DEFAULT '',
      customer_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_store_cust_tenant_phone (tenant_id, phone)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}store_orders\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL DEFAULT '',
      customer_id VARCHAR(100) NULL,
      driver_id VARCHAR(100) NULL,
      linked_invoice_id VARCHAR(100) NULL,
      linked_shift_id VARCHAR(100) NULL,
      driver_settled_at VARCHAR(40) NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'new',
      payment_status VARCHAR(24) NOT NULL DEFAULT 'pending',
      order_json LONGTEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_store_orders_tenant_status (tenant_id, status, created_at),
      INDEX idx_store_orders_driver_custody (tenant_id, driver_id, driver_settled_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}store_delivery_zones\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      code VARCHAR(40) NULL,
      governorate VARCHAR(120) NULL,
      district VARCHAR(120) NULL,
      village VARCHAR(120) NULL,
      name VARCHAR(255) NOT NULL,
      fee DECIMAL(14,3) NOT NULL DEFAULT 0,
      estimated_minutes INT NOT NULL DEFAULT 45,
      min_order_amount DECIMAL(14,3) NULL,
      free_delivery_threshold DECIMAL(14,3) NULL,
      account_id VARCHAR(80) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      zone_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_delivery_zones_tenant_branch (tenant_id, branch_id, active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}driver_settlements\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      driver_id VARCHAR(100) NOT NULL,
      shift_id VARCHAR(100) NOT NULL,
      cashier_user_id VARCHAR(100) NOT NULL,
      order_count INT NOT NULL DEFAULT 0,
      total_order_value DECIMAL(14,3) NOT NULL DEFAULT 0,
      cash_collected DECIMAL(14,3) NOT NULL DEFAULT 0,
      electronic_collected DECIMAL(14,3) NOT NULL DEFAULT 0,
      settled_amount DECIMAL(14,3) NOT NULL DEFAULT 0,
      settlement_json LONGTEXT NOT NULL,
      settled_at VARCHAR(40) NOT NULL,
      INDEX idx_driver_settlements_tenant_shift (tenant_id, branch_id, shift_id),
      INDEX idx_driver_settlements_driver (tenant_id, driver_id, settled_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}purchase_orders\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      order_number VARCHAR(64) NOT NULL,
      supplier_id VARCHAR(100) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'draft',
      po_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_purchase_orders_tenant_branch (tenant_id, branch_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}product_batches\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      variant_id VARCHAR(100) NOT NULL,
      batch_number VARCHAR(100) NOT NULL,
      expiry_date VARCHAR(40) NOT NULL,
      qty DECIMAL(14,3) NOT NULL DEFAULT 0,
      batch_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_product_batches_tenant_variant (tenant_id, branch_id, variant_id, expiry_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}serial_records\` (
      id VARCHAR(100) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NOT NULL,
      variant_id VARCHAR(100) NOT NULL,
      serial_number VARCHAR(120) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'in_stock',
      serial_json LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_serial_records_tenant_variant (tenant_id, branch_id, variant_id, status),
      INDEX idx_serial_records_lookup (tenant_id, serial_number)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}invoice_number_sequences\` (
      tenant_id VARCHAR(80) NOT NULL,
      invoice_type VARCHAR(32) NOT NULL,
      last_number VARCHAR(512) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      PRIMARY KEY (tenant_id, invoice_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}app_settings\` (
      tenant_id VARCHAR(80) NOT NULL,
      setting_key VARCHAR(120) NOT NULL,
      setting_value_enc LONGTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      PRIMARY KEY (tenant_id, setting_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}p6_push_subscriptions\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NULL,
      endpoint VARCHAR(1024) NOT NULL,
      p256dh VARCHAR(255) NOT NULL,
      auth_secret VARCHAR(255) NOT NULL,
      user_agent VARCHAR(255) NULL,
      created_at VARCHAR(40) NOT NULL,
      last_seen_at VARCHAR(40) NOT NULL,
      revoked_at VARCHAR(40) NULL,
      INDEX idx_p6_push_tenant_user (tenant_id, user_id, revoked_at),
      INDEX idx_p6_push_tenant_branch (tenant_id, branch_id, revoked_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}p6_push_rules\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      event_key VARCHAR(64) NOT NULL,
      label VARCHAR(160) NOT NULL,
      enabled TINYINT(1) NOT NULL DEFAULT 1,
      target_roles_json TEXT NOT NULL,
      target_branches_json TEXT NOT NULL,
      conditions_json TEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_p6_push_rules_event (event_key, enabled)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}notifications_log\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      tenant_id VARCHAR(80) NOT NULL,
      user_id VARCHAR(80) NOT NULL,
      branch_id VARCHAR(80) NULL,
      event_key VARCHAR(64) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      sent_at VARCHAR(40) NOT NULL,
      error_text TEXT NULL,
      INDEX idx_notif_log_tenant_branch_sent (tenant_id, branch_id, sent_at),
      INDEX idx_notif_log_user_sent (user_id, sent_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}webhook_deliveries\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      webhook_id VARCHAR(80) NOT NULL,
      tenant_id VARCHAR(80) NOT NULL,
      event_key VARCHAR(64) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      signature VARCHAR(255) NOT NULL,
      attempt INT NOT NULL DEFAULT 1,
      max_attempts INT NOT NULL DEFAULT 5,
      status VARCHAR(24) NOT NULL DEFAULT 'pending',
      next_retry_at VARCHAR(40) NULL,
      http_status INT NULL,
      last_error TEXT NULL,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_wh_del_status_retry (status, next_retry_at),
      INDEX idx_wh_del_tenant_created (tenant_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS \`${p}webhook_dead_letters\` (
      id VARCHAR(80) NOT NULL PRIMARY KEY,
      delivery_id VARCHAR(80) NOT NULL,
      webhook_id VARCHAR(80) NOT NULL,
      tenant_id VARCHAR(80) NOT NULL,
      event_key VARCHAR(64) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      last_error TEXT NOT NULL,
      attempts INT NOT NULL,
      moved_at VARCHAR(40) NOT NULL,
      INDEX idx_wh_dl_tenant_moved (tenant_id, moved_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];
}

export function getMysqlTableCount(rawPrefix = 'a33_'): number {
  return getCreateTableStatements(sanitizePrefix(rawPrefix)).length;
}

export function generateMysqlSchemaSql(rawPrefix = 'a33_'): string {
  const p = sanitizePrefix(rawPrefix);
  const statements = getCreateTableStatements(p);
  return [
    '-- ============================================================================',
    `-- A33maly Complete MySQL / MariaDB Schema (${statements.length} Tables, Prefix: ${p})`,
    '-- Compatible with Hostinger Shared Hosting (hPanel MySQL Databases)',
    '-- ============================================================================',
    'SET NAMES utf8mb4;',
    'SET time_zone = "+00:00";',
    '',
    ...statements.map((stmt) => `${stmt};`),
    '',
  ].join('\n');
}

const migratedSchemaPrefixes = new Set<string>();

const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9_]+$/;

async function ensureColumn(
  connOrPool: Connection | Pool | PoolConnection,
  tableName: string,
  colName: string,
  colDefinitionSql: string
): Promise<void> {
  if (!SAFE_IDENTIFIER_RE.test(tableName) || !SAFE_IDENTIFIER_RE.test(colName)) {
    throw new Error(`Unsafe SQL identifier blocked: ${tableName}.${colName}`);
  }
  const [rows] = await connOrPool.query(`SHOW COLUMNS FROM \`${tableName}\` LIKE ?`, [colName]);
  if (!Array.isArray(rows) || rows.length === 0) {
    await connOrPool.query(`ALTER TABLE \`${tableName}\` ADD COLUMN ${colDefinitionSql}`);
  }
}

async function ensureStringColumnMinWidth(
  connOrPool: Connection | Pool | PoolConnection,
  tableName: string,
  colName: string,
  minWidth: number,
  nullable: boolean
): Promise<void> {
  if (!SAFE_IDENTIFIER_RE.test(tableName) || !SAFE_IDENTIFIER_RE.test(colName)) {
    throw new Error(`Unsafe SQL identifier blocked: ${tableName}.${colName}`);
  }
  const [rows] = await connOrPool.query(`SHOW COLUMNS FROM \`${tableName}\` LIKE ?`, [colName]);
  if (!Array.isArray(rows) || rows.length === 0) return;
  const col = rows[0] as { Type?: string };
  const typeLower = String(col.Type || '').toLowerCase();
  const varcharMatch = /varchar\((\d+)\)/.exec(typeLower);
  const currentWidth = varcharMatch ? Number(varcharMatch[1]) : 0;
  const needsModify =
    typeLower.includes('int') ||
    typeLower.includes('decimal') ||
    typeLower.includes('float') ||
    typeLower.includes('double') ||
    (varcharMatch && currentWidth < minWidth);
  if (needsModify) {
    await connOrPool.query(
      `ALTER TABLE \`${tableName}\` MODIFY COLUMN \`${colName}\` VARCHAR(${minWidth}) ${nullable ? 'NULL' : 'NOT NULL'}`
    );
  }
}

async function ensureInvoiceNumberUniqueIndex(
  connOrPool: Connection | Pool | PoolConnection,
  p: string
): Promise<void> {
  const tableName = `${p}invoices`;
  const [idxRows] = await connOrPool.query(`SHOW INDEX FROM \`${tableName}\` WHERE Key_name = 'uq_invoices_tenant_type_num'`);
  if (Array.isArray(idxRows) && idxRows.length > 0) return;
  const [dupRows] = await connOrPool.query(
    `SELECT tenant_id FROM \`${tableName}\` WHERE numbering_type IS NOT NULL GROUP BY tenant_id, numbering_type, invoice_number HAVING COUNT(*) > 1 LIMIT 1`
  );
  if (Array.isArray(dupRows) && dupRows.length > 0) return;
  await connOrPool.query(
    `CREATE UNIQUE INDEX uq_invoices_tenant_type_num ON \`${tableName}\` (tenant_id, numbering_type, invoice_number(128))`
  ).catch(() => {});
}

export async function ensureMysqlSchema(
  connOrPool: Connection | Pool | PoolConnection,
  rawPrefix?: string,
  schemaCacheKey?: string
): Promise<void> {
  const p = sanitizePrefix(rawPrefix);
  const cacheId = `${schemaCacheKey || 'default'}|${p}`;
  if (migratedSchemaPrefixes.has(cacheId)) {
    return;
  }

  for (const ddl of getCreateTableStatements(p)) {
    await connOrPool.query(ddl);
  }

  // Safe auto-migration for installations created by earlier schema versions
  await ensureColumn(connOrPool, `${p}tenants`, 'slug', "slug VARCHAR(120) NOT NULL DEFAULT ''");
  await ensureColumn(connOrPool, `${p}tenants`, 'domain', "domain VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn(connOrPool, `${p}tenants`, 'plan', "plan VARCHAR(32) NOT NULL DEFAULT 'enterprise'");
  await ensureColumn(connOrPool, `${p}tenants`, 'status', "status VARCHAR(32) NOT NULL DEFAULT 'active'");
  await ensureColumn(connOrPool, `${p}tenants`, 'isolation_mode', "isolation_mode VARCHAR(32) NOT NULL DEFAULT 'shared_db'");
  await ensureColumn(connOrPool, `${p}tenants`, 'decimals', 'decimals TINYINT(1) NOT NULL DEFAULT 3');
  await ensureColumn(connOrPool, `${p}tenants`, 'created_at', "created_at VARCHAR(40) NOT NULL DEFAULT ''");

  await ensureColumn(connOrPool, `${p}branches`, 'printer_ip', 'printer_ip VARCHAR(64) NULL');
  await ensureColumn(connOrPool, `${p}branches`, 'default_label_template_id', 'default_label_template_id VARCHAR(80) NULL');

  await ensureColumn(connOrPool, `${p}users`, 'custom_permissions_json', 'custom_permissions_json TEXT NULL');

  await ensureColumn(connOrPool, `${p}shifts`, 'user_name', "user_name VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn(connOrPool, `${p}shifts`, 'total_sales', 'total_sales DECIMAL(14,3) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}shifts`, 'total_returns', 'total_returns DECIMAL(14,3) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}shifts`, 'total_expenses', 'total_expenses DECIMAL(14,3) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}shifts`, 'invoice_count', 'invoice_count INT NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}shifts`, 'created_offline', 'created_offline TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}shifts`, 'events_json', 'events_json LONGTEXT NULL');

  await ensureColumn(connOrPool, `${p}invoices`, 'uuid', "uuid VARCHAR(80) NOT NULL DEFAULT ''");
  await ensureColumn(connOrPool, `${p}invoices`, 'user_name', "user_name VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn(connOrPool, `${p}invoices`, 'customer_id', 'customer_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'customer_name', 'customer_name VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'parent_invoice_id', 'parent_invoice_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'status', "status VARCHAR(32) NOT NULL DEFAULT 'completed'");
  await ensureColumn(connOrPool, `${p}invoices`, 'items_json', 'items_json LONGTEXT NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'payments_json', 'payments_json LONGTEXT NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'created_offline', 'created_offline TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}invoices`, 'sync_status', "sync_status VARCHAR(32) NOT NULL DEFAULT 'synced'");
  await ensureColumn(connOrPool, `${p}invoices`, 'device_id', "device_id VARCHAR(80) NOT NULL DEFAULT ''");
  await ensureColumn(connOrPool, `${p}invoices`, 'invoice_category', 'invoice_category VARCHAR(32) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'print_format', 'print_format VARCHAR(16) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'collection_status', 'collection_status VARCHAR(24) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'collected_amount', 'collected_amount DECIMAL(14,3) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'collected_at', 'collected_at VARCHAR(40) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'collection_voucher_id', 'collection_voucher_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}products`, 'name_en', 'name_en VARCHAR(255) NULL');

  await ensureColumn(connOrPool, `${p}customers`, 'account_number', 'account_number VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}customers`, 'address', 'address VARCHAR(500) NULL');
  await ensureColumn(connOrPool, `${p}customers`, 'sales_rep_id', 'sales_rep_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}customers`, 'sales_rep_name', 'sales_rep_name VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}users`, 'sales_rep_id', 'sales_rep_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}users`, 'auth_mode', "auth_mode VARCHAR(16) NOT NULL DEFAULT 'pin'");
  await ensureColumn(connOrPool, `${p}users`, 'pin_hash', 'pin_hash VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}users`, 'password_hash', 'password_hash VARCHAR(255) NULL');

  await ensureColumn(connOrPool, `${p}invoices`, 'due_date', 'due_date VARCHAR(40) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'invoice_date', 'invoice_date VARCHAR(40) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'is_installment', 'is_installment TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}invoices`, 'installment_plan_id', 'installment_plan_id VARCHAR(100) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'is_online_order', 'is_online_order TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn(connOrPool, `${p}invoices`, 'online_order_id', 'online_order_id VARCHAR(100) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'online_order_number', 'online_order_number VARCHAR(100) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'online_payment_status', 'online_payment_status VARCHAR(24) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'delivery_fee', 'delivery_fee DECIMAL(14,3) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'invoice_notes', 'invoice_notes TEXT NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'invoice_notes_en', 'invoice_notes_en TEXT NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'sales_rep_id', 'sales_rep_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'sales_rep_name', 'sales_rep_name VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}accounting_vouchers`, 'linked_invoice_id', 'linked_invoice_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}accounting_vouchers`, 'sales_rep_id', 'sales_rep_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}accounting_vouchers`, 'sales_rep_name', 'sales_rep_name VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}sales_reps`, 'commission_scheme_id', 'commission_scheme_id VARCHAR(80) NULL');
  await ensureColumn(
    connOrPool,
    `${p}sales_reps`,
    'installment_collection_commission_rate',
    'installment_collection_commission_rate DECIMAL(6,2) NOT NULL DEFAULT 0'
  );

  await ensureColumn(connOrPool, `${p}products`, 'warehouse_ids_json', 'warehouse_ids_json TEXT NULL');
  await ensureColumn(connOrPool, `${p}products`, 'is_stockable', 'is_stockable TINYINT(1) NOT NULL DEFAULT 1');
  await ensureColumn(connOrPool, `${p}invoices`, 'warehouse_id', 'warehouse_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}invoices`, 'warehouse_name', 'warehouse_name VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}purchases`, 'warehouse_id', 'warehouse_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}purchases`, 'warehouse_name', 'warehouse_name VARCHAR(255) NULL');
  await ensureColumn(connOrPool, `${p}warehouse_invoices`, 'warehouse_id', 'warehouse_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}warehouse_invoices`, 'target_branch_id', 'target_branch_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}warehouse_invoices`, 'target_warehouse_id', 'target_warehouse_id VARCHAR(80) NULL');
  await ensureColumn(connOrPool, `${p}warehouse_invoices`, 'target_warehouse_name', 'target_warehouse_name VARCHAR(255) NULL');

  // Latest updates: driver custody & settlement tracking + 3-level delivery zone hierarchy
  await ensureColumn(connOrPool, `${p}store_orders`, 'driver_id', 'driver_id VARCHAR(100) NULL');
  await ensureColumn(connOrPool, `${p}store_orders`, 'linked_invoice_id', 'linked_invoice_id VARCHAR(100) NULL');
  await ensureColumn(connOrPool, `${p}store_orders`, 'linked_shift_id', 'linked_shift_id VARCHAR(100) NULL');

  // P8-3: Server-side API key hash, rate-limit, and revocation timestamp
  await ensureColumn(connOrPool, `${p}api_keys`, 'key_hash', 'key_hash VARCHAR(128) NULL');
  await ensureColumn(connOrPool, `${p}api_keys`, 'rate_limit_per_min', 'rate_limit_per_min INT NOT NULL DEFAULT 60');
  await ensureColumn(connOrPool, `${p}api_keys`, 'revoked_at', 'revoked_at VARCHAR(40) NULL');
  await ensureColumn(connOrPool, `${p}store_orders`, 'driver_settled_at', 'driver_settled_at VARCHAR(40) NULL');
  await ensureColumn(connOrPool, `${p}store_delivery_zones`, 'governorate', 'governorate VARCHAR(120) NULL');
  await ensureColumn(connOrPool, `${p}store_delivery_zones`, 'district', 'district VARCHAR(120) NULL');
  await ensureColumn(connOrPool, `${p}store_delivery_zones`, 'village', 'village VARCHAR(120) NULL');

  // P5-1: Non-destructive widening of invoice / purchase numbers to VARCHAR(512) + numbering_type index
  await ensureColumn(connOrPool, `${p}invoices`, 'numbering_type', 'numbering_type VARCHAR(32) NULL');
  await ensureStringColumnMinWidth(connOrPool, `${p}invoices`, 'invoice_number', 512, false);
  await ensureStringColumnMinWidth(connOrPool, `${p}invoices`, 'offline_invoice_number', 512, true);
  await ensureStringColumnMinWidth(connOrPool, `${p}purchases`, 'reference_no', 512, false);
  await ensureStringColumnMinWidth(connOrPool, `${p}warehouse_invoices`, 'reference_no', 512, false);
  await ensureStringColumnMinWidth(connOrPool, `${p}accounting_vouchers`, 'voucher_number', 512, false);
  await ensureInvoiceNumberUniqueIndex(connOrPool, p);

  migratedSchemaPrefixes.add(cacheId);
}

let cachedPoolKey = '';
let cachedPool: Pool | null = null;

export async function getMysqlPool(cfg: MysqlConnectionConfig): Promise<Pool> {
  const key = JSON.stringify({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    username: cfg.username,
    password: cfg.password || '',
    socketPath: cfg.socketPath || '',
  });
  if (cachedPool && cachedPoolKey === key) {
    return cachedPool;
  }
  if (cachedPool) {
    await cachedPool.end().catch(() => {});
    cachedPool = null;
  }
  const { conn, resolvedOption } = await openMysqlConnection(cfg);
  await conn.end().catch(() => {});

  cachedPool = mysql.createPool({
    ...resolvedOption,
    waitForConnections: true,
    connectionLimit: 4,
    queueLimit: 0,
  });
  cachedPoolKey = key;
  return cachedPool;
}

async function upsertChunks(
  conn: PoolConnection,
  tableName: string,
  columns: string[],
  rows: unknown[][],
  updateAssignments: string[],
  chunkSize = 100
): Promise<void> {
  if (rows.length === 0) return;
  const rowPlaceholder = `(${columns.map(() => '?').join(', ')})`;
  const colList = columns.map((c) => `\`${c}\``).join(', ');
  const updateSql = updateAssignments.join(', ');

  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const placeholders = slice.map(() => rowPlaceholder).join(', ');
    const flatValues = slice.flat();
    await conn.query(
      `INSERT INTO \`${tableName}\` (${colList}) VALUES ${placeholders} ON DUPLICATE KEY UPDATE ${updateSql}`,
      flatValues
    );
  }
}

async function pruneMissingBySinglePk(
  conn: PoolConnection,
  tableName: string,
  pkCol: string,
  activeIds: string[],
  chunkSize = 400
): Promise<void> {
  if (activeIds.length === 0) {
    await conn.query(`DELETE FROM \`${tableName}\``);
    return;
  }
  if (activeIds.length <= chunkSize) {
    const placeholders = activeIds.map(() => '?').join(', ');
    await conn.query(`DELETE FROM \`${tableName}\` WHERE \`${pkCol}\` NOT IN (${placeholders})`, activeIds);
    return;
  }
  const keepSet = new Set(activeIds);
  const [existingRows] = await conn.query(`SELECT \`${pkCol}\` AS id FROM \`${tableName}\``);
  if (!Array.isArray(existingRows)) return;
  const toDelete = (existingRows as Array<{ id: string }>).map((r) => r.id).filter((id) => !keepSet.has(id));
  for (let i = 0; i < toDelete.length; i += chunkSize) {
    const batch = toDelete.slice(i, i + chunkSize);
    const placeholders = batch.map(() => '?').join(', ');
    await conn.query(`DELETE FROM \`${tableName}\` WHERE \`${pkCol}\` IN (${placeholders})`, batch);
  }
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function reconstructStorePayloadFromTables(pool: Pool, p: string): Promise<string | null> {
  try {
    const [tenantRows] = await pool.query(`SELECT * FROM \`${p}tenants\``);
    if (!Array.isArray(tenantRows) || tenantRows.length === 0) return null;

    const queryRows = async (table: string): Promise<Record<string, unknown>[]> => {
      const [r] = await pool.query(`SELECT * FROM \`${p}${table}\``);
      return Array.isArray(r) ? (r as Record<string, unknown>[]) : [];
    };

    const [
      branchRows,
      warehouseRows,
      userRows,
      catRows,
      unitRows,
      prodRows,
      pmRows,
      repRows,
      custRows,
      supRows,
      shiftRows,
      invRows,
      purRows,
      whRows,
      expRows,
      coaRows,
      voucherRows,
      tplRows,
      jobRows,
      notifRows,
      pushSubRows,
      apiKeyRows,
      webhookRows,
      auditRows,
      conflictRows,
      sessionRows,
      appStateRows,
      instPlanRows,
      quoteRows,
      loyaltyRows,
      roleTplRows,
      schemeRows,
      storeCfgRows,
      storeCustRows,
      storeOrderRows,
      storeDeliveryZoneRows,
      driverSettlementRows,
      purchaseOrderRows,
      productBatchRows,
      serialRecordRows,
      invoiceSeqRows,
      variantUnitRows,
    ] = await Promise.all([
      queryRows('branches'),
      queryRows('warehouses'),
      queryRows('users'),
      queryRows('categories'),
      queryRows('units'),
      queryRows('products'),
      queryRows('payment_methods'),
      queryRows('sales_reps'),
      queryRows('customers'),
      queryRows('suppliers'),
      queryRows('shifts'),
      queryRows('invoices'),
      queryRows('purchases'),
      queryRows('warehouse_invoices'),
      queryRows('expenses'),
      queryRows('chart_accounts'),
      queryRows('accounting_vouchers'),
      queryRows('label_templates'),
      queryRows('print_jobs'),
      queryRows('notifications'),
      queryRows('push_subscriptions'),
      queryRows('api_keys'),
      queryRows('webhooks'),
      queryRows('audit_logs'),
      queryRows('conflicts'),
      queryRows('active_sessions'),
      queryRows('app_state'),
      queryRows('installment_plans'),
      queryRows('quotations'),
      queryRows('loyalty_txs'),
      queryRows('role_templates'),
      queryRows('sales_rep_schemes'),
      queryRows('store_configs'),
      queryRows('store_customers'),
      queryRows('store_orders'),
      queryRows('store_delivery_zones'),
      queryRows('driver_settlements'),
      queryRows('purchase_orders'),
      queryRows('product_batches'),
      queryRows('serial_records'),
      queryRows('invoice_number_sequences'),
      queryRows('variant_units'),
    ]);

    const coaByTenant = new Map<string, ChartAccountNode[]>();
    for (const r of coaRows) {
      const tId = String(r.tenant_id || '');
      const list = coaByTenant.get(tId) || [];
      list.push({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        parentId: r.parent_id ? String(r.parent_id) : null,
        level: Number(r.level || 4) as 1 | 2 | 3 | 4,
        type: String(r.type) as ChartAccountNode['type'],
        normalBalance: String(r.normal_balance) as ChartAccountNode['normalBalance'],
        subGroup: r.sub_group ? (String(r.sub_group) as ChartAccountNode['subGroup']) : undefined,
        isGroup: Boolean(r.is_group),
        systemKey: r.system_key ? (String(r.system_key) as ChartAccountNode['systemKey']) : undefined,
        closingSection: r.closing_section ? (String(r.closing_section) as ChartAccountNode['closingSection']) : undefined,
        isSystem: Boolean(r.is_system),
        active: Boolean(r.active),
      });
      coaByTenant.set(tId, list);
    }

    const tenants = (tenantRows as Record<string, unknown>[]).map((r) => {
      const id = String(r.id);
      const settings = safeParseJson<Record<string, unknown>>(String(r.settings_json || '{}'), {});
      const tableCoa = coaByTenant.get(id);
      if (tableCoa && tableCoa.length > 0 && !settings.chartOfAccounts) {
        settings.chartOfAccounts = tableCoa;
      }
      return {
        id,
        name: String(r.name || ''),
        slug: String(r.slug || id),
        domain: String(r.domain || ''),
        plan: String(r.plan || 'enterprise'),
        status: String(r.status || 'active'),
        isolationMode: String(r.isolation_mode || 'shared_db'),
        subscriptionEndsAt: '2028-12-31',
        vapidPublicKey: '',
        vapidPrivateKeyMasked: '••••••••',
        logoSvgColor: '#0F766E',
        settings,
        createdAt: String(r.created_at || r.updated_at || new Date().toISOString()),
      };
    });

    const pushRulesRow = appStateRows.find((r) => r.state_key === 'push_rules');
    const idemRow = appStateRows.find((r) => r.state_key === 'idempotency_keys');

    const activeSessions: Record<string, MysqlActiveSessionRow> = {};
    for (const s of sessionRows) {
      activeSessions[String(s.user_id)] = {
        sessionId: String(s.session_id),
        deviceId: String(s.device_id || ''),
        deviceLabel: String(s.device_label || ''),
        loginAt: String(s.login_at || ''),
      };
    }

    const reconstructed = {
      tenants,
      branches: branchRows.map((b) => ({
        id: String(b.id),
        tenantId: String(b.tenant_id),
        name: String(b.name),
        code: String(b.code),
        phone: String(b.phone || ''),
        address: String(b.address || ''),
        printerIp: String(b.printer_ip || '192.168.1.200'),
        defaultLabelTemplateId: b.default_label_template_id ? String(b.default_label_template_id) : undefined,
        active: Boolean(b.active),
      })),
      warehouses: warehouseRows.map((w) => ({
        id: String(w.id),
        tenantId: String(w.tenant_id),
        branchId: String(w.branch_id),
        code: String(w.code),
        name: String(w.name),
        nameEn: w.name_en ? String(w.name_en) : undefined,
        type: (String(w.type || 'main') as Warehouse['type']),
        isDefault: Boolean(w.is_default),
        address: w.address ? String(w.address) : undefined,
        keeperName: w.keeper_name ? String(w.keeper_name) : undefined,
        phone: w.phone ? String(w.phone) : undefined,
        active: Boolean(w.active),
        createdAt: String(w.created_at || new Date().toISOString()),
      })),
      users: userRows.map((u) => ({
        id: String(u.id),
        tenantId: String(u.tenant_id),
        branchId: String(u.branch_id),
        name: String(u.name),
        email: String(u.email),
        role: String(u.role),
        authMode:
          u.auth_mode === 'password' || u.auth_mode === 'both' || u.auth_mode === 'pin'
            ? u.auth_mode
            : u.password_hash && !u.pin_hash && !u.pin_code
            ? 'password'
            : u.password_hash && (u.pin_hash || u.pin_code)
            ? 'both'
            : 'pin',
        pinCode: String(u.pin_code || ''),
        pinHash: u.pin_hash ? String(u.pin_hash) : undefined,
        passwordHash: u.password_hash ? String(u.password_hash) : undefined,
        customPermissions: u.custom_permissions_json
          ? safeParseJson(String(u.custom_permissions_json), undefined)
          : undefined,
        salesRepId: u.sales_rep_id ? String(u.sales_rep_id) : undefined,
        active: Boolean(u.active),
      })),
      categories: catRows.map((c) => ({
        id: String(c.id),
        tenantId: String(c.tenant_id),
        parentId: c.parent_id ? String(c.parent_id) : null,
        name: String(c.name),
        sortOrder: Number(c.sort_order || 0),
      })),
      units: unitRows.map((u) => ({
        id: String(u.id),
        tenantId: String(u.tenant_id),
        name: String(u.name),
        shortName: String(u.short_name),
      })),
      products: (() => {
        const vuByVariant = new Map<string, NonNullable<Product['variants'][number]['variantUnits']>>();
        for (const r of variantUnitRows) {
          const vid = String(r.variant_id || '');
          if (!vid) continue;
          const list = vuByVariant.get(vid) || [];
          list.push({
            id: String(r.id),
            variantId: vid,
            unitId: String(r.unit_id),
            conversionFactor: Number(r.conversion_factor || 1),
            priceOverride: r.price_override === null || r.price_override === undefined ? null : Number(r.price_override),
            barcode: r.barcode ? String(r.barcode) : null,
            isBase: Boolean(r.is_base),
            isActive: r.is_active === undefined || r.is_active === null ? true : Boolean(r.is_active),
            sortOrder: Number(r.sort_order || 0),
          });
          vuByVariant.set(vid, list);
        }
        return prodRows.map((pr) => {
          const parsedVariants = safeParseJson<Product['variants']>(String(pr.variants_json || '[]'), []);
          const variantsWithUnits = parsedVariants.map((v) => {
            const dbUnits = vuByVariant.get(v.id);
            if (dbUnits && dbUnits.length > 0) {
              return { ...v, variantUnits: dbUnits };
            }
            return v;
          });
          return {
            id: String(pr.id),
            tenantId: String(pr.tenant_id),
            categoryId: String(pr.category_id),
            name: String(pr.name),
            nameEn: pr.name_en ? String(pr.name_en) : undefined,
            imageUrl: pr.image_url ? String(pr.image_url) : undefined,
            branchIds: safeParseJson<string[]>(String(pr.branch_ids_json || '[]'), []),
            warehouseIds: pr.warehouse_ids_json
              ? safeParseJson<string[]>(String(pr.warehouse_ids_json), [])
              : undefined,
            variants: variantsWithUnits,
            isStockable: pr.is_stockable === undefined || pr.is_stockable === null ? true : Boolean(pr.is_stockable),
            active: Boolean(pr.active),
          };
        });
      })(),
      paymentMethods: pmRows.map((pm) => ({
        id: String(pm.id),
        tenantId: String(pm.tenant_id),
        name: String(pm.name),
        type: String(pm.type),
        active: Boolean(pm.active),
        sortOrder: Number(pm.sort_order || 0),
      })),
      salesReps: repRows.map((sr) => ({
        id: String(sr.id),
        tenantId: String(sr.tenant_id),
        branchId: String(sr.branch_id),
        code: String(sr.code || ''),
        name: String(sr.name),
        nameEn: sr.name_en ? String(sr.name_en) : undefined,
        phone: String(sr.phone || ''),
        commissionRate: Number(sr.commission_rate || 0),
        installmentCollectionCommissionRate: Number(sr.installment_collection_commission_rate || 0),
        commissionSchemeId: sr.commission_scheme_id ? String(sr.commission_scheme_id) : undefined,
        active: Boolean(sr.active),
        createdAt: String(sr.created_at),
      })),
      customers: custRows.map((c) => ({
        id: String(c.id),
        tenantId: String(c.tenant_id),
        name: String(c.name),
        phone: String(c.phone || ''),
        accountNumber: c.account_number ? String(c.account_number) : undefined,
        address: c.address ? String(c.address) : undefined,
        salesRepId: c.sales_rep_id ? String(c.sales_rep_id) : undefined,
        salesRepName: c.sales_rep_name ? String(c.sales_rep_name) : undefined,
        loyaltyPoints: Number(c.loyalty_points || 0),
        totalSpent: Number(c.total_spent || 0),
        createdAt: String(c.created_at),
      })),
      suppliers: supRows.map((s) => ({
        id: String(s.id),
        tenantId: String(s.tenant_id),
        name: String(s.name),
        phone: String(s.phone || ''),
        taxNumber: String(s.tax_number || ''),
        openingBalance: Number(s.opening_balance || 0),
      })),
      shifts: shiftRows.map((s) => ({
        id: String(s.id),
        tenantId: String(s.tenant_id),
        branchId: String(s.branch_id),
        userId: String(s.user_id),
        userName: String(s.user_name || ''),
        status: String(s.status),
        openingCash: Number(s.opening_cash || 0),
        closingCash: s.closing_cash !== null && s.closing_cash !== undefined ? Number(s.closing_cash) : null,
        expectedCash: Number(s.expected_cash || 0),
        totalSales: Number(s.total_sales || 0),
        totalReturns: Number(s.total_returns || 0),
        totalExpenses: Number(s.total_expenses || 0),
        invoiceCount: Number(s.invoice_count || 0),
        openedAt: String(s.opened_at),
        closedAt: s.closed_at ? String(s.closed_at) : null,
        createdOffline: Boolean(s.created_offline),
        events: safeParseJson(String(s.events_json || '[]'), []),
      })),
      invoices: invRows.map((i) => ({
        id: String(i.id),
        uuid: String(i.uuid || i.id),
        tenantId: String(i.tenant_id),
        branchId: String(i.branch_id),
        warehouseId: i.warehouse_id ? String(i.warehouse_id) : undefined,
        warehouseName: i.warehouse_name ? String(i.warehouse_name) : undefined,
        shiftId: String(i.shift_id),
        userId: String(i.user_id),
        userName: String(i.user_name || ''),
        customerId: i.customer_id ? String(i.customer_id) : undefined,
        customerName: i.customer_name ? String(i.customer_name) : undefined,
        salesRepId: i.sales_rep_id ? String(i.sales_rep_id) : undefined,
        salesRepName: i.sales_rep_name ? String(i.sales_rep_name) : undefined,
        parentInvoiceId: i.parent_invoice_id ? String(i.parent_invoice_id) : undefined,
        invoiceNumber: String(i.invoice_number),
        offlineInvoiceNumber: i.offline_invoice_number ? String(i.offline_invoice_number) : undefined,
        type: String(i.type),
        invoiceCategory: i.invoice_category ? String(i.invoice_category) : undefined,
        printFormat: i.print_format ? String(i.print_format) : undefined,
        collectionStatus: i.collection_status ? String(i.collection_status) : undefined,
        collectedAmount:
          i.collected_amount !== null && i.collected_amount !== undefined ? Number(i.collected_amount) : undefined,
        collectedAt: i.collected_at ? String(i.collected_at) : undefined,
        collectionVoucherId: i.collection_voucher_id ? String(i.collection_voucher_id) : undefined,
        dueDate: i.due_date ? String(i.due_date) : undefined,
        invoiceDate: i.invoice_date ? String(i.invoice_date) : undefined,
        isInstallment: Boolean(i.is_installment),
        installmentPlanId: i.installment_plan_id ? String(i.installment_plan_id) : undefined,
        isOnlineOrder: Boolean(i.is_online_order),
        onlineOrderId: i.online_order_id ? String(i.online_order_id) : undefined,
        onlineOrderNumber: i.online_order_number ? String(i.online_order_number) : undefined,
        onlinePaymentStatus: i.online_payment_status ? String(i.online_payment_status) : undefined,
        deliveryFee:
          i.delivery_fee !== null && i.delivery_fee !== undefined ? Number(i.delivery_fee) : undefined,
        invoiceNotes: i.invoice_notes ? String(i.invoice_notes) : undefined,
        invoiceNotesEn: i.invoice_notes_en ? String(i.invoice_notes_en) : undefined,
        status: String(i.status || 'completed'),
        subtotal: Number(i.subtotal || 0),
        discount: Number(i.discount || 0),
        tax: Number(i.tax || 0),
        netTotal: Number(i.net_total || 0),
        items: safeParseJson(String(i.items_json || '[]'), []),
        payments: safeParseJson(String(i.payments_json || '[]'), []),
        createdOffline: Boolean(i.created_offline),
        syncStatus: String(i.sync_status || 'synced'),
        deviceId: String(i.device_id || ''),
        createdAt: String(i.created_at),
      })),
      purchases: purRows.map((pu) => ({
        id: String(pu.id),
        tenantId: String(pu.tenant_id),
        branchId: String(pu.branch_id),
        warehouseId: pu.warehouse_id ? String(pu.warehouse_id) : undefined,
        warehouseName: pu.warehouse_name ? String(pu.warehouse_name) : undefined,
        supplierId: String(pu.supplier_id),
        supplierName: String(pu.supplier_name),
        referenceNo: String(pu.reference_no),
        type: String(pu.type),
        totalAmount: Number(pu.total_amount || 0),
        paidAmount: Number(pu.paid_amount || 0),
        items: safeParseJson(String(pu.items_json || '[]'), []),
        userId: String(pu.user_id),
        userName: String(pu.user_name),
        createdAt: String(pu.created_at),
      })),
      warehouseInvoices: whRows.map((w) => ({
        id: String(w.id),
        tenantId: String(w.tenant_id),
        branchId: String(w.branch_id),
        warehouseId: w.warehouse_id ? String(w.warehouse_id) : undefined,
        warehouseName: w.warehouse_name ? String(w.warehouse_name) : undefined,
        targetBranchId: w.target_branch_id ? String(w.target_branch_id) : undefined,
        targetWarehouseId: w.target_warehouse_id ? String(w.target_warehouse_id) : undefined,
        targetWarehouseName: w.target_warehouse_name ? String(w.target_warehouse_name) : undefined,
        referenceNo: String(w.reference_no),
        type: String(w.type),
        notes: String(w.notes || ''),
        totalCostImpact: Number(w.total_cost_impact || 0),
        items: safeParseJson(String(w.items_json || '[]'), []),
        userId: String(w.user_id),
        userName: String(w.user_name),
        createdAt: String(w.created_at),
      })),
      expenses: expRows.map((e) => ({
        id: String(e.id),
        tenantId: String(e.tenant_id),
        branchId: String(e.branch_id),
        shiftId: String(e.shift_id),
        userId: String(e.user_id),
        userName: String(e.user_name),
        category: String(e.category),
        description: String(e.description),
        amount: Number(e.amount || 0),
        createdAt: String(e.created_at),
      })),
      accountingVouchers: voucherRows.map((v) => ({
        id: String(v.id),
        tenantId: String(v.tenant_id),
        branchId: String(v.branch_id),
        voucherNumber: String(v.voucher_number),
        type: String(v.type),
        channel: String(v.channel),
        fromAccountId: v.from_account_id ? String(v.from_account_id) : undefined,
        toAccountId: v.to_account_id ? String(v.to_account_id) : undefined,
        fromAccount: String(v.from_account),
        toAccount: String(v.to_account),
        category: String(v.category),
        partyType: v.party_type ? String(v.party_type) : undefined,
        partyId: v.party_id ? String(v.party_id) : undefined,
        partyName: v.party_name ? String(v.party_name) : undefined,
        salesRepId: v.sales_rep_id ? String(v.sales_rep_id) : undefined,
        salesRepName: v.sales_rep_name ? String(v.sales_rep_name) : undefined,
        amount: Number(v.amount || 0),
        referenceNo: v.reference_no ? String(v.reference_no) : undefined,
        linkedInvoiceId: v.linked_invoice_id ? String(v.linked_invoice_id) : undefined,
        notes: String(v.notes || ''),
        userId: String(v.user_id),
        userName: String(v.user_name),
        createdAt: String(v.created_at),
      })),
      labelTemplates: tplRows.map((t) => ({
        id: String(t.id),
        tenantId: String(t.tenant_id),
        name: String(t.name),
        widthMm: Number(t.width_mm),
        heightMm: Number(t.height_mm),
        columns: Number(t.columns_count || 1),
        rows: Number(t.rows_count || 1),
        gapXMm: Number(t.gap_x_mm || 2),
        gapYMm: Number(t.gap_y_mm || 2),
        dpi: Number(t.dpi || 203),
        isDefault: Boolean(t.is_default),
        branchId: String(t.branch_id || 'all'),
        categoryId: String(t.category_id || 'all'),
        elements: safeParseJson(String(t.elements_json || '[]'), []),
      })),
      printJobs: jobRows.map((j) => ({
        id: String(j.id),
        tenantId: String(j.tenant_id),
        branchId: String(j.branch_id),
        userName: String(j.user_name),
        templateName: String(j.template_name),
        language: String(j.language),
        transport: String(j.transport),
        totalLabels: Number(j.total_labels || 1),
        summary: String(j.summary),
        createdAt: String(j.created_at),
      })),
      notifications: notifRows.map((n) => ({
        id: String(n.id),
        tenantId: String(n.tenant_id),
        branchId: String(n.branch_id),
        type: String(n.type),
        title: String(n.title),
        body: String(n.body),
        deepLinkView: String(n.deep_link_view),
        read: Boolean(n.is_read),
        createdAt: String(n.created_at),
      })),
      pushSubscriptions: pushSubRows.map((ps) => ({
        id: String(ps.id),
        tenantId: String(ps.tenant_id),
        userId: String(ps.user_id),
        userName: String(ps.user_name),
        branchId: String(ps.branch_id),
        deviceName: String(ps.device_name),
        endpointMasked: String(ps.endpoint_masked),
        active: Boolean(ps.active),
        createdAt: String(ps.created_at),
      })),
      apiKeys: apiKeyRows.map((k) => ({
        id: String(k.id),
        tenantId: String(k.tenant_id),
        name: String(k.name),
        prefix: String(k.prefix),
        tokenPreview: String(k.token_preview),
        ...(k.key_hash ? { keyHash: String(k.key_hash) } : {}),
        scopes: safeParseJson(String(k.scopes_json || '[]'), []),
        rateLimitPerMin: Number(k.rate_limit_per_min || 60),
        lastUsedAt: k.last_used_at ? String(k.last_used_at) : null,
        active: !Boolean(k.revoked),
        revoked: Boolean(k.revoked),
        revokedAt: k.revoked_at ? String(k.revoked_at) : null,
        createdAt: String(k.created_at),
      })),
      webhooks: webhookRows.map((w) => ({
        id: String(w.id),
        tenantId: String(w.tenant_id),
        url: String(w.url),
        events: safeParseJson(String(w.events_json || '[]'), []),
        secretMasked: String(w.secret_masked),
        active: Boolean(w.active),
        lastStatus: w.last_status !== null && w.last_status !== undefined ? Number(w.last_status) : null,
      })),
      auditLogs: auditRows.map((a) => ({
        id: String(a.id),
        tenantId: String(a.tenant_id),
        userId: String(a.user_id),
        userName: String(a.user_name),
        action: String(a.action),
        entity: String(a.entity),
        details: String(a.details),
        createdAt: String(a.created_at),
      })),
      conflicts: conflictRows.map((c) => ({
        id: String(c.id),
        tenantId: String(c.tenant_id),
        uuid: String(c.uuid),
        entityType: String(c.entity_type),
        reason: String(c.reason),
        localSummary: String(c.local_summary),
        serverResolution: String(c.server_resolution),
        resolved: Boolean(c.resolved),
        createdAt: String(c.created_at),
      })),
      pushRules: pushRulesRow ? safeParseJson(String(pushRulesRow.payload), []) : [],
      installmentPlans: instPlanRows.map((r) => safeParseJson(String(r.plan_json || '{}'), {})),
      quotations: quoteRows.map((r) => safeParseJson(String(r.quote_json || '{}'), {})),
      loyaltyTxs: loyaltyRows.map((r) => safeParseJson(String(r.tx_json || '{}'), {})),
      roleTemplates: roleTplRows.map((r) => safeParseJson(String(r.template_json || '{}'), {})),
      salesRepCommissionSchemes: schemeRows.map((r) => safeParseJson(String(r.scheme_json || '{}'), {})),
      storeSettings: (() => {
        const map: Record<string, unknown> = {};
        for (const r of storeCfgRows) {
          if (String(r.config_key) === 'settings') {
            map[String(r.tenant_id)] = safeParseJson(String(r.config_json || '{}'), {});
          }
        }
        return map;
      })(),
      storeSlides: storeCfgRows
        .filter((r) => String(r.config_key) === 'slides')
        .flatMap((r) => safeParseJson<unknown[]>(String(r.config_json || '[]'), [])),
      storeOffers: storeCfgRows
        .filter((r) => String(r.config_key) === 'offers')
        .flatMap((r) => safeParseJson<unknown[]>(String(r.config_json || '[]'), [])),
      storeCoupons: storeCfgRows
        .filter((r) => String(r.config_key) === 'coupons')
        .flatMap((r) => safeParseJson<unknown[]>(String(r.config_json || '[]'), [])),
      storeDeliveryZones:
        storeDeliveryZoneRows.length > 0
          ? storeDeliveryZoneRows.map((r) => {
              const parsed = safeParseJson<Record<string, unknown>>(String(r.zone_json || '{}'), {});
              return {
                ...parsed,
                id: String(r.id),
                tenantId: String(r.tenant_id),
                branchId: String(r.branch_id),
                code: r.code ? String(r.code) : parsed.code,
                name: String(r.name || parsed.name || ''),
                fee: Number(r.fee ?? parsed.fee ?? 0),
                estimatedMinutes: Number(r.estimated_minutes ?? parsed.estimatedMinutes ?? 45),
                minOrderAmount:
                  r.min_order_amount !== null && r.min_order_amount !== undefined
                    ? Number(r.min_order_amount)
                    : parsed.minOrderAmount,
                freeDeliveryThreshold:
                  r.free_delivery_threshold !== null && r.free_delivery_threshold !== undefined
                    ? Number(r.free_delivery_threshold)
                    : parsed.freeDeliveryThreshold,
                accountId: r.account_id ? String(r.account_id) : parsed.accountId,
                active: Boolean(r.active),
                updatedAt: String(r.updated_at || parsed.updatedAt || ''),
              };
            })
          : storeCfgRows
              .filter((r) => String(r.config_key) === 'deliveryZones')
              .flatMap((r) => safeParseJson<unknown[]>(String(r.config_json || '[]'), [])),
      storeDrivers: storeCfgRows
        .filter((r) => String(r.config_key) === 'drivers')
        .flatMap((r) => safeParseJson<unknown[]>(String(r.config_json || '[]'), [])),
      driverSettlements: driverSettlementRows.map((r) =>
        safeParseJson(String(r.settlement_json || '{}'), {})
      ),
      storeCustomers: storeCustRows.map((r) => safeParseJson(String(r.customer_json || '{}'), {})),
      storeOrders: storeOrderRows.map((r) => safeParseJson(String(r.order_json || '{}'), {})),
      purchaseOrders: purchaseOrderRows.map((r) => safeParseJson(String(r.po_json || '{}'), {})),
      productBatches: productBatchRows.map((r) => safeParseJson(String(r.batch_json || '{}'), {})),
      serialRecords: serialRecordRows.map((r) => safeParseJson(String(r.serial_json || '{}'), {})),
      invoiceNumberSequences: (() => {
        const seqMap: Record<string, Record<string, { lastNumber: string; updatedAt: string }>> = {};
        for (const r of invoiceSeqRows) {
          const tId = String(r.tenant_id || '');
          const iType = String(r.invoice_type || '');
          if (!tId || !iType) continue;
          if (!seqMap[tId]) seqMap[tId] = {};
          seqMap[tId][iType] = {
            lastNumber: String(r.last_number || '0'),
            updatedAt: String(r.updated_at || ''),
          };
        }
        return seqMap;
      })(),
      processedIdempotencyKeys: idemRow ? safeParseJson(String(idemRow.payload), {}) : {},
      activeSessions,
    };

    return JSON.stringify(reconstructed);
  } catch {
    return null;
  }
}

export async function loadStateFromMysql(cfg: MysqlConnectionConfig): Promise<{
  storePayload: string | null;
  installLockPayload: string | null;
}> {
  const p = sanitizePrefix(cfg.prefix);
  const pool = await getMysqlPool(cfg);
  const schemaKey = `${cfg.host}:${cfg.port}/${cfg.database}`;
  await ensureMysqlSchema(pool, p, schemaKey);

  const [rows] = await pool.query(
    `SELECT state_key, payload FROM \`${p}app_state\` WHERE state_key IN ('a33maly_store', 'install_lock')`
  );
  let storePayload: string | null = null;
  let installLockPayload: string | null = null;
  if (Array.isArray(rows)) {
    for (const r of rows as Array<{ state_key: string; payload: string }>) {
      if (r.state_key === 'a33maly_store') storePayload = r.payload;
      if (r.state_key === 'install_lock') installLockPayload = r.payload;
    }
  }
  if (!storePayload) {
    storePayload = await reconstructStorePayloadFromTables(pool, p);
  }
  return { storePayload, installLockPayload };
}

export async function saveStateToMysql(
  cfg: MysqlConnectionConfig,
  storeJson: string,
  snapshot: MysqlStoreSnapshot
): Promise<void> {
  const p = sanitizePrefix(cfg.prefix);
  const pool = await getMysqlPool(cfg);
  const schemaKey = `${cfg.host}:${cfg.port}/${cfg.database}`;
  await ensureMysqlSchema(pool, p, schemaKey);
  const nowIso = new Date().toISOString();

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Key-value full snapshot & system flags
    const appStateEntries: Array<[string, string]> = [
      ['a33maly_store', storeJson],
      ['push_rules', JSON.stringify(snapshot.pushRules || [])],
      ['idempotency_keys', JSON.stringify(snapshot.processedIdempotencyKeys || {})],
    ];
    if (snapshot.installLockJson) {
      appStateEntries.push(['install_lock', snapshot.installLockJson]);
    }
    await upsertChunks(
      conn,
      `${p}app_state`,
      ['state_key', 'payload', 'updated_at'],
      appStateEntries.map(([k, v]) => [k, v, nowIso]),
      ['payload = VALUES(payload)', 'updated_at = VALUES(updated_at)']
    );

    // 2. Tenants
    await upsertChunks(
      conn,
      `${p}tenants`,
      ['id', 'name', 'slug', 'domain', 'plan', 'status', 'isolation_mode', 'currency', 'decimals', 'tax_rate', 'logo_data_url', 'settings_json', 'created_at', 'updated_at'],
      snapshot.tenants.map((t) => [
        t.id,
        t.name,
        t.slug || '',
        t.domain || '',
        t.plan || 'enterprise',
        t.status || 'active',
        t.isolationMode || 'shared_db',
        t.settings?.currency || 'د.ك',
        t.settings?.decimals ?? 3,
        t.settings?.taxRate ?? 0,
        t.settings?.logoDataUrl || '',
        JSON.stringify(t.settings || {}),
        t.createdAt || nowIso,
        nowIso,
      ]),
      [
        'name = VALUES(name)',
        'slug = VALUES(slug)',
        'domain = VALUES(domain)',
        'plan = VALUES(plan)',
        'status = VALUES(status)',
        'isolation_mode = VALUES(isolation_mode)',
        'currency = VALUES(currency)',
        'decimals = VALUES(decimals)',
        'tax_rate = VALUES(tax_rate)',
        'logo_data_url = VALUES(logo_data_url)',
        'settings_json = VALUES(settings_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}tenants`, 'id', snapshot.tenants.map((t) => t.id));

    // 3. Branches
    await upsertChunks(
      conn,
      `${p}branches`,
      ['id', 'tenant_id', 'name', 'code', 'phone', 'address', 'printer_ip', 'default_label_template_id', 'active'],
      snapshot.branches.map((b) => [
        b.id,
        b.tenantId,
        b.name,
        b.code,
        b.phone || '',
        b.address || '',
        b.printerIp || '',
        b.defaultLabelTemplateId ?? null,
        b.active ? 1 : 0,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'name = VALUES(name)',
        'code = VALUES(code)',
        'phone = VALUES(phone)',
        'address = VALUES(address)',
        'printer_ip = VALUES(printer_ip)',
        'default_label_template_id = VALUES(default_label_template_id)',
        'active = VALUES(active)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}branches`, 'id', snapshot.branches.map((b) => b.id));

    // 3b. Warehouses
    await upsertChunks(
      conn,
      `${p}warehouses`,
      ['id', 'tenant_id', 'branch_id', 'code', 'name', 'name_en', 'type', 'is_default', 'address', 'keeper_name', 'phone', 'active', 'created_at'],
      (snapshot.warehouses || []).map((w) => [
        w.id,
        w.tenantId,
        w.branchId,
        w.code,
        w.name,
        w.nameEn ?? null,
        w.type || 'main',
        w.isDefault ? 1 : 0,
        w.address ?? null,
        w.keeperName ?? null,
        w.phone ?? null,
        w.active ? 1 : 0,
        w.createdAt || nowIso,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'code = VALUES(code)',
        'name = VALUES(name)',
        'name_en = VALUES(name_en)',
        'type = VALUES(type)',
        'is_default = VALUES(is_default)',
        'address = VALUES(address)',
        'keeper_name = VALUES(keeper_name)',
        'phone = VALUES(phone)',
        'active = VALUES(active)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}warehouses`, 'id', (snapshot.warehouses || []).map((w) => w.id));

    // 4. Users
    await upsertChunks(
      conn,
      `${p}users`,
      ['id', 'tenant_id', 'branch_id', 'name', 'email', 'role', 'auth_mode', 'pin_code', 'pin_hash', 'password_hash', 'password_sha256', 'custom_permissions_json', 'sales_rep_id', 'active'],
      snapshot.users.map((u) => [
        u.id,
        u.tenantId,
        u.branchId,
        u.name,
        u.email,
        u.role,
        u.authMode || (u.passwordHash && !u.pinHash && !u.pinCode ? 'password' : u.passwordHash && (u.pinHash || u.pinCode) ? 'both' : 'pin'),
        u.pinHash ? '' : u.pinCode || '',
        u.pinHash ?? null,
        u.passwordHash ?? null,
        u.role === 'super_admin' && snapshot.adminPasswordSha256 ? snapshot.adminPasswordSha256 : null,
        u.customPermissions ? JSON.stringify(u.customPermissions) : null,
        u.salesRepId || null,
        u.active ? 1 : 0,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'name = VALUES(name)',
        'email = VALUES(email)',
        'role = VALUES(role)',
        'auth_mode = VALUES(auth_mode)',
        'pin_code = VALUES(pin_code)',
        'pin_hash = VALUES(pin_hash)',
        'password_hash = VALUES(password_hash)',
        'password_sha256 = COALESCE(VALUES(password_sha256), password_sha256)',
        'custom_permissions_json = VALUES(custom_permissions_json)',
        'sales_rep_id = VALUES(sales_rep_id)',
        'active = VALUES(active)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}users`, 'id', snapshot.users.map((u) => u.id));

    // 5. Categories
    await upsertChunks(
      conn,
      `${p}categories`,
      ['id', 'tenant_id', 'parent_id', 'name', 'sort_order'],
      snapshot.categories.map((c) => [c.id, c.tenantId, c.parentId ?? null, c.name, c.sortOrder || 0]),
      ['tenant_id = VALUES(tenant_id)', 'parent_id = VALUES(parent_id)', 'name = VALUES(name)', 'sort_order = VALUES(sort_order)']
    );
    await pruneMissingBySinglePk(conn, `${p}categories`, 'id', snapshot.categories.map((c) => c.id));

    // 6. Units
    await upsertChunks(
      conn,
      `${p}units`,
      ['id', 'tenant_id', 'name', 'short_name'],
      snapshot.units.map((u) => [u.id, u.tenantId, u.name, u.shortName]),
      ['tenant_id = VALUES(tenant_id)', 'name = VALUES(name)', 'short_name = VALUES(short_name)']
    );
    await pruneMissingBySinglePk(conn, `${p}units`, 'id', snapshot.units.map((u) => u.id));

    // 7. Products
    await upsertChunks(
      conn,
      `${p}products`,
      ['id', 'tenant_id', 'category_id', 'name', 'name_en', 'image_url', 'branch_ids_json', 'warehouse_ids_json', 'variants_json', 'is_stockable', 'active'],
      snapshot.products.map((pr) => [
        pr.id,
        pr.tenantId,
        pr.categoryId,
        pr.name,
        pr.nameEn ?? null,
        pr.imageUrl ?? null,
        JSON.stringify(pr.branchIds || []),
        pr.warehouseIds ? JSON.stringify(pr.warehouseIds) : null,
        JSON.stringify(pr.variants || []),
        pr.isStockable !== false ? 1 : 0,
        pr.active ? 1 : 0,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'category_id = VALUES(category_id)',
        'name = VALUES(name)',
        'name_en = VALUES(name_en)',
        'image_url = VALUES(image_url)',
        'branch_ids_json = VALUES(branch_ids_json)',
        'warehouse_ids_json = VALUES(warehouse_ids_json)',
        'variants_json = VALUES(variants_json)',
        'is_stockable = VALUES(is_stockable)',
        'active = VALUES(active)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}products`, 'id', snapshot.products.map((pr) => pr.id));

    // 7b. Variant Units (kept empty when multi-unit is disabled and no variants define units)
    const variantUnitTuples: Array<Array<string | number | null>> = [];
    const variantUnitIds: string[] = [];
    for (const pr of snapshot.products) {
      for (const v of pr.variants || []) {
        if (!Array.isArray(v.variantUnits) || v.variantUnits.length === 0) continue;
        for (const vu of v.variantUnits) {
          if (!vu?.id || !vu?.unitId) continue;
          variantUnitIds.push(vu.id);
          variantUnitTuples.push([
            vu.id,
            v.id,
            vu.unitId,
            Number(vu.conversionFactor || 1),
            vu.priceOverride === null || vu.priceOverride === undefined ? null : Number(vu.priceOverride),
            vu.barcode ? String(vu.barcode) : null,
            vu.isBase ? 1 : 0,
            vu.isActive !== false ? 1 : 0,
            Number(vu.sortOrder || 0),
          ]);
        }
      }
    }
    if (variantUnitTuples.length > 0) {
      await upsertChunks(
        conn,
        `${p}variant_units`,
        ['id', 'variant_id', 'unit_id', 'conversion_factor', 'price_override', 'barcode', 'is_base', 'is_active', 'sort_order'],
        variantUnitTuples,
        [
          'variant_id = VALUES(variant_id)',
          'unit_id = VALUES(unit_id)',
          'conversion_factor = VALUES(conversion_factor)',
          'price_override = VALUES(price_override)',
          'barcode = VALUES(barcode)',
          'is_base = VALUES(is_base)',
          'is_active = VALUES(is_active)',
          'sort_order = VALUES(sort_order)',
        ]
      );
      await pruneMissingBySinglePk(conn, `${p}variant_units`, 'id', variantUnitIds);
    }

    // 8. Payment Methods
    await upsertChunks(
      conn,
      `${p}payment_methods`,
      ['id', 'tenant_id', 'name', 'type', 'active', 'sort_order'],
      snapshot.paymentMethods.map((pm) => [
        pm.id,
        pm.tenantId,
        pm.name,
        pm.type,
        pm.active ? 1 : 0,
        pm.sortOrder || 0,
      ]),
      ['tenant_id = VALUES(tenant_id)', 'name = VALUES(name)', 'type = VALUES(type)', 'active = VALUES(active)', 'sort_order = VALUES(sort_order)']
    );
    await pruneMissingBySinglePk(conn, `${p}payment_methods`, 'id', snapshot.paymentMethods.map((pm) => pm.id));

    // 8b. Sales Reps
    await upsertChunks(
      conn,
      `${p}sales_reps`,
      ['id', 'tenant_id', 'branch_id', 'code', 'name', 'name_en', 'phone', 'commission_rate', 'installment_collection_commission_rate', 'commission_scheme_id', 'active', 'created_at'],
      (snapshot.salesReps || []).map((sr) => [
        sr.id,
        sr.tenantId,
        sr.branchId,
        sr.code || '',
        sr.name,
        sr.nameEn ?? null,
        sr.phone || '',
        sr.commissionRate || 0,
        sr.installmentCollectionCommissionRate || 0,
        sr.commissionSchemeId ?? null,
        sr.active ? 1 : 0,
        sr.createdAt || nowIso,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'code = VALUES(code)',
        'name = VALUES(name)',
        'name_en = VALUES(name_en)',
        'phone = VALUES(phone)',
        'commission_rate = VALUES(commission_rate)',
        'installment_collection_commission_rate = VALUES(installment_collection_commission_rate)',
        'commission_scheme_id = VALUES(commission_scheme_id)',
        'active = VALUES(active)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}sales_reps`, 'id', (snapshot.salesReps || []).map((sr) => sr.id));

    // 9. Customers
    await upsertChunks(
      conn,
      `${p}customers`,
      ['id', 'tenant_id', 'name', 'phone', 'account_number', 'address', 'sales_rep_id', 'sales_rep_name', 'loyalty_points', 'total_spent', 'created_at'],
      snapshot.customers.map((c) => [
        c.id,
        c.tenantId,
        c.name,
        c.phone || '',
        c.accountNumber ?? null,
        c.address ?? null,
        c.salesRepId ?? null,
        c.salesRepName ?? null,
        c.loyaltyPoints || 0,
        c.totalSpent || 0,
        c.createdAt || nowIso,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'name = VALUES(name)',
        'phone = VALUES(phone)',
        'account_number = VALUES(account_number)',
        'address = VALUES(address)',
        'sales_rep_id = VALUES(sales_rep_id)',
        'sales_rep_name = VALUES(sales_rep_name)',
        'loyalty_points = VALUES(loyalty_points)',
        'total_spent = VALUES(total_spent)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}customers`, 'id', snapshot.customers.map((c) => c.id));

    // 10. Suppliers
    await upsertChunks(
      conn,
      `${p}suppliers`,
      ['id', 'tenant_id', 'name', 'phone', 'tax_number', 'opening_balance'],
      snapshot.suppliers.map((s) => [
        s.id,
        s.tenantId,
        s.name,
        s.phone || '',
        s.taxNumber || '',
        s.openingBalance || 0,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'name = VALUES(name)',
        'phone = VALUES(phone)',
        'tax_number = VALUES(tax_number)',
        'opening_balance = VALUES(opening_balance)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}suppliers`, 'id', snapshot.suppliers.map((s) => s.id));

    // 11. Shifts (ALL shifts, no cap)
    await upsertChunks(
      conn,
      `${p}shifts`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'user_id',
        'user_name',
        'status',
        'opening_cash',
        'closing_cash',
        'expected_cash',
        'total_sales',
        'total_returns',
        'total_expenses',
        'invoice_count',
        'opened_at',
        'closed_at',
        'created_offline',
        'events_json',
      ],
      snapshot.shifts.map((s) => [
        s.id,
        s.tenantId,
        s.branchId,
        s.userId,
        s.userName || '',
        s.status,
        s.openingCash || 0,
        s.closingCash ?? null,
        s.expectedCash || 0,
        s.totalSales || 0,
        s.totalReturns || 0,
        s.totalExpenses || 0,
        s.invoiceCount || 0,
        s.openedAt,
        s.closedAt ?? null,
        s.createdOffline ? 1 : 0,
        JSON.stringify(s.events || []),
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'user_id = VALUES(user_id)',
        'user_name = VALUES(user_name)',
        'status = VALUES(status)',
        'opening_cash = VALUES(opening_cash)',
        'closing_cash = VALUES(closing_cash)',
        'expected_cash = VALUES(expected_cash)',
        'total_sales = VALUES(total_sales)',
        'total_returns = VALUES(total_returns)',
        'total_expenses = VALUES(total_expenses)',
        'invoice_count = VALUES(invoice_count)',
        'closed_at = VALUES(closed_at)',
        'created_offline = VALUES(created_offline)',
        'events_json = VALUES(events_json)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}shifts`, 'id', snapshot.shifts.map((s) => s.id));

    // 12. Invoices (ALL invoices, no cap)
    await upsertChunks(
      conn,
      `${p}invoices`,
      [
        'id',
        'uuid',
        'tenant_id',
        'branch_id',
        'warehouse_id',
        'warehouse_name',
        'shift_id',
        'user_id',
        'user_name',
        'customer_id',
        'customer_name',
        'sales_rep_id',
        'sales_rep_name',
        'parent_invoice_id',
        'invoice_number',
        'offline_invoice_number',
        'type',
        'invoice_category',
        'numbering_type',
        'print_format',
        'collection_status',
        'collected_amount',
        'collected_at',
        'collection_voucher_id',
        'due_date',
        'invoice_date',
        'is_installment',
        'installment_plan_id',
        'is_online_order',
        'online_order_id',
        'online_order_number',
        'online_payment_status',
        'delivery_fee',
        'invoice_notes',
        'invoice_notes_en',
        'status',
        'subtotal',
        'discount',
        'tax',
        'net_total',
        'items_json',
        'payments_json',
        'created_offline',
        'sync_status',
        'device_id',
        'created_at',
      ],
      snapshot.invoices.map((inv) => {
        const invNumType =
          inv.type === 'return'
            ? 'return'
            : inv.invoiceCategory === 'credit'
            ? 'credit'
            : inv.invoiceCategory === 'cash_under_collection'
            ? 'cash_collection'
            : 'cash';
        return [
        inv.id,
        inv.uuid || inv.id,
        inv.tenantId,
        inv.branchId,
        inv.warehouseId ?? null,
        inv.warehouseName ?? null,
        inv.shiftId,
        inv.userId,
        inv.userName || '',
        inv.customerId ?? null,
        inv.customerName ?? null,
        inv.salesRepId ?? null,
        inv.salesRepName ?? null,
        inv.parentInvoiceId ?? null,
        inv.invoiceNumber,
        inv.offlineInvoiceNumber ?? null,
        inv.type,
        inv.invoiceCategory ?? null,
        invNumType,
        inv.printFormat ?? null,
        inv.collectionStatus ?? null,
        inv.collectedAmount ?? null,
        inv.collectedAt ?? null,
        inv.collectionVoucherId ?? null,
        inv.dueDate ?? null,
        inv.invoiceDate ?? null,
        inv.isInstallment ? 1 : 0,
        inv.installmentPlanId ?? null,
        inv.isOnlineOrder ? 1 : 0,
        inv.onlineOrderId ?? null,
        inv.onlineOrderNumber ?? null,
        inv.onlinePaymentStatus ?? null,
        inv.deliveryFee ?? null,
        inv.invoiceNotes ?? null,
        inv.invoiceNotesEn ?? null,
        inv.status || 'completed',
        inv.subtotal || 0,
        inv.discount || 0,
        inv.tax || 0,
        inv.netTotal || 0,
        JSON.stringify(inv.items || []),
        JSON.stringify(inv.payments || []),
        inv.createdOffline ? 1 : 0,
        inv.syncStatus || 'synced',
        inv.deviceId || '',
        inv.createdAt,
      ];
      }),
      [
        'uuid = VALUES(uuid)',
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'warehouse_id = VALUES(warehouse_id)',
        'warehouse_name = VALUES(warehouse_name)',
        'shift_id = VALUES(shift_id)',
        'user_id = VALUES(user_id)',
        'user_name = VALUES(user_name)',
        'customer_id = VALUES(customer_id)',
        'customer_name = VALUES(customer_name)',
        'sales_rep_id = VALUES(sales_rep_id)',
        'sales_rep_name = VALUES(sales_rep_name)',
        'parent_invoice_id = VALUES(parent_invoice_id)',
        'invoice_number = VALUES(invoice_number)',
        'offline_invoice_number = VALUES(offline_invoice_number)',
        'type = VALUES(type)',
        'invoice_category = VALUES(invoice_category)',
        'numbering_type = VALUES(numbering_type)',
        'print_format = VALUES(print_format)',
        'collection_status = VALUES(collection_status)',
        'collected_amount = VALUES(collected_amount)',
        'collected_at = VALUES(collected_at)',
        'collection_voucher_id = VALUES(collection_voucher_id)',
        'due_date = VALUES(due_date)',
        'invoice_date = VALUES(invoice_date)',
        'is_installment = VALUES(is_installment)',
        'installment_plan_id = VALUES(installment_plan_id)',
        'is_online_order = VALUES(is_online_order)',
        'online_order_id = VALUES(online_order_id)',
        'online_order_number = VALUES(online_order_number)',
        'online_payment_status = VALUES(online_payment_status)',
        'delivery_fee = VALUES(delivery_fee)',
        'invoice_notes = VALUES(invoice_notes)',
        'invoice_notes_en = VALUES(invoice_notes_en)',
        'status = VALUES(status)',
        'subtotal = VALUES(subtotal)',
        'discount = VALUES(discount)',
        'tax = VALUES(tax)',
        'net_total = VALUES(net_total)',
        'items_json = VALUES(items_json)',
        'payments_json = VALUES(payments_json)',
        'created_offline = VALUES(created_offline)',
        'sync_status = VALUES(sync_status)',
        'device_id = VALUES(device_id)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}invoices`, 'id', snapshot.invoices.map((inv) => inv.id));

    // 13. Purchases
    await upsertChunks(
      conn,
      `${p}purchases`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'warehouse_id',
        'warehouse_name',
        'supplier_id',
        'supplier_name',
        'reference_no',
        'type',
        'total_amount',
        'paid_amount',
        'items_json',
        'user_id',
        'user_name',
        'created_at',
      ],
      snapshot.purchases.map((pu) => [
        pu.id,
        pu.tenantId,
        pu.branchId,
        pu.warehouseId ?? null,
        pu.warehouseName ?? null,
        pu.supplierId,
        pu.supplierName,
        pu.referenceNo,
        pu.type,
        pu.totalAmount || 0,
        pu.paidAmount || 0,
        JSON.stringify(pu.items || []),
        pu.userId || '',
        pu.userName || '',
        pu.createdAt,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'warehouse_id = VALUES(warehouse_id)',
        'warehouse_name = VALUES(warehouse_name)',
        'supplier_id = VALUES(supplier_id)',
        'supplier_name = VALUES(supplier_name)',
        'reference_no = VALUES(reference_no)',
        'type = VALUES(type)',
        'total_amount = VALUES(total_amount)',
        'paid_amount = VALUES(paid_amount)',
        'items_json = VALUES(items_json)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}purchases`, 'id', snapshot.purchases.map((pu) => pu.id));

    // 14. Warehouse Invoices (Opening Stock, Adjustments, Waste, Transfers)
    await upsertChunks(
      conn,
      `${p}warehouse_invoices`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'warehouse_id',
        'warehouse_name',
        'target_branch_id',
        'target_warehouse_id',
        'target_warehouse_name',
        'reference_no',
        'type',
        'notes',
        'total_cost_impact',
        'items_json',
        'user_id',
        'user_name',
        'created_at',
      ],
      snapshot.warehouseInvoices.map((w) => [
        w.id,
        w.tenantId,
        w.branchId,
        w.warehouseId ?? null,
        w.warehouseName ?? null,
        w.targetBranchId ?? null,
        w.targetWarehouseId ?? null,
        w.targetWarehouseName ?? null,
        w.referenceNo,
        w.type,
        w.notes || '',
        w.totalCostImpact || 0,
        JSON.stringify(w.items || []),
        w.userId,
        w.userName,
        w.createdAt,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'warehouse_id = VALUES(warehouse_id)',
        'warehouse_name = VALUES(warehouse_name)',
        'target_branch_id = VALUES(target_branch_id)',
        'target_warehouse_id = VALUES(target_warehouse_id)',
        'target_warehouse_name = VALUES(target_warehouse_name)',
        'reference_no = VALUES(reference_no)',
        'type = VALUES(type)',
        'notes = VALUES(notes)',
        'total_cost_impact = VALUES(total_cost_impact)',
        'items_json = VALUES(items_json)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}warehouse_invoices`,
      'id',
      snapshot.warehouseInvoices.map((w) => w.id)
    );

    // 15. Shift Expenses
    await upsertChunks(
      conn,
      `${p}expenses`,
      ['id', 'tenant_id', 'branch_id', 'shift_id', 'user_id', 'user_name', 'category', 'description', 'amount', 'created_at'],
      snapshot.expenses.map((e) => [
        e.id,
        e.tenantId,
        e.branchId,
        e.shiftId,
        e.userId,
        e.userName,
        e.category,
        e.description,
        e.amount || 0,
        e.createdAt,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'shift_id = VALUES(shift_id)',
        'category = VALUES(category)',
        'description = VALUES(description)',
        'amount = VALUES(amount)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}expenses`, 'id', snapshot.expenses.map((e) => e.id));

    // 16. Chart of Accounts
    await conn.query(`DELETE FROM \`${p}chart_accounts\``);
    await upsertChunks(
      conn,
      `${p}chart_accounts`,
      [
        'id',
        'tenant_id',
        'code',
        'name',
        'parent_id',
        'level',
        'type',
        'normal_balance',
        'sub_group',
        'is_group',
        'system_key',
        'closing_section',
        'is_system',
        'active',
      ],
      snapshot.chartAccounts.map((a) => [
        a.id,
        a.tenantId,
        a.code,
        a.name,
        a.parentId ?? null,
        a.level,
        a.type,
        a.normalBalance,
        a.subGroup ?? null,
        a.isGroup ? 1 : 0,
        a.systemKey ?? null,
        a.closingSection ?? null,
        a.isSystem ? 1 : 0,
        a.active ? 1 : 0,
      ]),
      [
        'code = VALUES(code)',
        'name = VALUES(name)',
        'parent_id = VALUES(parent_id)',
        'level = VALUES(level)',
        'type = VALUES(type)',
        'normal_balance = VALUES(normal_balance)',
        'sub_group = VALUES(sub_group)',
        'is_group = VALUES(is_group)',
        'system_key = VALUES(system_key)',
        'closing_section = VALUES(closing_section)',
        'is_system = VALUES(is_system)',
        'active = VALUES(active)',
      ]
    );

    // 17. Accounting Vouchers (Receipt, Payment, Journal)
    await upsertChunks(
      conn,
      `${p}accounting_vouchers`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'voucher_number',
        'type',
        'channel',
        'from_account_id',
        'to_account_id',
        'from_account',
        'to_account',
        'category',
        'party_type',
        'party_id',
        'party_name',
        'sales_rep_id',
        'sales_rep_name',
        'amount',
        'reference_no',
        'linked_invoice_id',
        'notes',
        'user_id',
        'user_name',
        'created_at',
      ],
      snapshot.accountingVouchers.map((v) => [
        v.id,
        v.tenantId,
        v.branchId,
        v.voucherNumber,
        v.type,
        v.channel,
        v.fromAccountId ?? null,
        v.toAccountId ?? null,
        v.fromAccount,
        v.toAccount,
        v.category,
        v.partyType ?? null,
        v.partyId ?? null,
        v.partyName ?? null,
        v.salesRepId ?? null,
        v.salesRepName ?? null,
        v.amount || 0,
        v.referenceNo ?? null,
        v.linkedInvoiceId ?? null,
        v.notes || '',
        v.userId,
        v.userName,
        v.createdAt,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'voucher_number = VALUES(voucher_number)',
        'type = VALUES(type)',
        'channel = VALUES(channel)',
        'from_account_id = VALUES(from_account_id)',
        'to_account_id = VALUES(to_account_id)',
        'from_account = VALUES(from_account)',
        'to_account = VALUES(to_account)',
        'category = VALUES(category)',
        'party_type = VALUES(party_type)',
        'party_id = VALUES(party_id)',
        'party_name = VALUES(party_name)',
        'sales_rep_id = VALUES(sales_rep_id)',
        'sales_rep_name = VALUES(sales_rep_name)',
        'amount = VALUES(amount)',
        'reference_no = VALUES(reference_no)',
        'linked_invoice_id = VALUES(linked_invoice_id)',
        'notes = VALUES(notes)',
        'created_at = VALUES(created_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}accounting_vouchers`,
      'id',
      snapshot.accountingVouchers.map((v) => v.id)
    );

    // 18. Label Templates
    await upsertChunks(
      conn,
      `${p}label_templates`,
      [
        'id',
        'tenant_id',
        'name',
        'width_mm',
        'height_mm',
        'columns_count',
        'rows_count',
        'gap_x_mm',
        'gap_y_mm',
        'dpi',
        'is_default',
        'branch_id',
        'category_id',
        'elements_json',
      ],
      snapshot.labelTemplates.map((lt) => [
        lt.id,
        lt.tenantId,
        lt.name,
        lt.widthMm,
        lt.heightMm,
        lt.columns,
        lt.rows,
        lt.gapXMm,
        lt.gapYMm,
        lt.dpi,
        lt.isDefault ? 1 : 0,
        lt.branchId,
        lt.categoryId,
        JSON.stringify(lt.elements || []),
      ]),
      [
        'name = VALUES(name)',
        'width_mm = VALUES(width_mm)',
        'height_mm = VALUES(height_mm)',
        'columns_count = VALUES(columns_count)',
        'rows_count = VALUES(rows_count)',
        'gap_x_mm = VALUES(gap_x_mm)',
        'gap_y_mm = VALUES(gap_y_mm)',
        'dpi = VALUES(dpi)',
        'is_default = VALUES(is_default)',
        'branch_id = VALUES(branch_id)',
        'category_id = VALUES(category_id)',
        'elements_json = VALUES(elements_json)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}label_templates`,
      'id',
      snapshot.labelTemplates.map((lt) => lt.id)
    );

    // 19. Print Jobs
    await upsertChunks(
      conn,
      `${p}print_jobs`,
      ['id', 'tenant_id', 'branch_id', 'user_name', 'template_name', 'language', 'transport', 'total_labels', 'summary', 'created_at'],
      snapshot.printJobs.map((pj) => [
        pj.id,
        pj.tenantId,
        pj.branchId,
        pj.userName,
        pj.templateName,
        pj.language,
        pj.transport,
        pj.totalLabels,
        pj.summary,
        pj.createdAt,
      ]),
      ['total_labels = VALUES(total_labels)', 'summary = VALUES(summary)']
    );
    await pruneMissingBySinglePk(conn, `${p}print_jobs`, 'id', snapshot.printJobs.map((pj) => pj.id));

    // 20. Notifications
    await upsertChunks(
      conn,
      `${p}notifications`,
      ['id', 'tenant_id', 'branch_id', 'type', 'title', 'body', 'deep_link_view', 'is_read', 'created_at'],
      snapshot.notifications.map((n) => [
        n.id,
        n.tenantId,
        n.branchId,
        n.type,
        n.title,
        n.body,
        n.deepLinkView,
        n.read ? 1 : 0,
        n.createdAt,
      ]),
      ['is_read = VALUES(is_read)']
    );
    await pruneMissingBySinglePk(conn, `${p}notifications`, 'id', snapshot.notifications.map((n) => n.id));

    // 21. Push Subscriptions
    await upsertChunks(
      conn,
      `${p}push_subscriptions`,
      ['id', 'tenant_id', 'user_id', 'user_name', 'branch_id', 'device_name', 'endpoint_masked', 'active', 'created_at'],
      snapshot.pushSubscriptions.map((ps) => [
        ps.id,
        ps.tenantId,
        ps.userId,
        ps.userName,
        ps.branchId,
        ps.deviceName,
        ps.endpointMasked,
        ps.active ? 1 : 0,
        ps.createdAt,
      ]),
      ['active = VALUES(active)', 'device_name = VALUES(device_name)']
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}push_subscriptions`,
      'id',
      snapshot.pushSubscriptions.map((ps) => ps.id)
    );

    // 22. API Keys
    await upsertChunks(
      conn,
      `${p}api_keys`,
      [
        'id',
        'tenant_id',
        'name',
        'prefix',
        'token_preview',
        'key_hash',
        'scopes_json',
        'rate_limit_per_min',
        'last_used_at',
        'revoked',
        'revoked_at',
        'created_at',
      ],
      snapshot.apiKeys.map((k) => [
        k.id,
        k.tenantId,
        k.name,
        k.prefix,
        k.tokenPreview,
        k.keyHash ?? null,
        JSON.stringify(k.scopes || []),
        Number(k.rateLimitPerMin || 60),
        k.lastUsedAt ?? null,
        k.revoked || k.active === false ? 1 : 0,
        k.revokedAt ?? null,
        k.createdAt,
      ]),
      [
        'name = VALUES(name)',
        'key_hash = VALUES(key_hash)',
        'scopes_json = VALUES(scopes_json)',
        'rate_limit_per_min = VALUES(rate_limit_per_min)',
        'last_used_at = VALUES(last_used_at)',
        'revoked = VALUES(revoked)',
        'revoked_at = VALUES(revoked_at)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}api_keys`, 'id', snapshot.apiKeys.map((k) => k.id));

    // 23. Webhooks
    await upsertChunks(
      conn,
      `${p}webhooks`,
      ['id', 'tenant_id', 'url', 'events_json', 'secret_masked', 'active', 'last_status'],
      snapshot.webhooks.map((w) => [
        w.id,
        w.tenantId,
        w.url,
        JSON.stringify(w.events || []),
        w.secretMasked,
        w.active ? 1 : 0,
        w.lastStatus ?? null,
      ]),
      ['url = VALUES(url)', 'events_json = VALUES(events_json)', 'active = VALUES(active)', 'last_status = VALUES(last_status)']
    );
    await pruneMissingBySinglePk(conn, `${p}webhooks`, 'id', snapshot.webhooks.map((w) => w.id));

    // 24. Audit Logs
    await upsertChunks(
      conn,
      `${p}audit_logs`,
      ['id', 'tenant_id', 'user_id', 'user_name', 'action', 'entity', 'details', 'created_at'],
      snapshot.auditLogs.map((a) => [
        a.id,
        a.tenantId,
        a.userId,
        a.userName,
        a.action,
        a.entity,
        a.details,
        a.createdAt,
      ]),
      ['details = VALUES(details)']
    );
    await pruneMissingBySinglePk(conn, `${p}audit_logs`, 'id', snapshot.auditLogs.map((a) => a.id));

    // 25. Conflicts
    await upsertChunks(
      conn,
      `${p}conflicts`,
      ['id', 'tenant_id', 'uuid', 'entity_type', 'reason', 'local_summary', 'server_resolution', 'resolved', 'created_at'],
      snapshot.conflicts.map((c) => [
        c.id,
        c.tenantId,
        c.uuid,
        c.entityType,
        c.reason,
        c.localSummary,
        c.serverResolution,
        c.resolved ? 1 : 0,
        c.createdAt,
      ]),
      ['resolved = VALUES(resolved)']
    );
    await pruneMissingBySinglePk(conn, `${p}conflicts`, 'id', snapshot.conflicts.map((c) => c.id));

    // 26. Active Sessions
    const sessionEntries = Object.entries(snapshot.activeSessions || {});
    await upsertChunks(
      conn,
      `${p}active_sessions`,
      ['user_id', 'session_id', 'device_id', 'device_label', 'login_at'],
      sessionEntries.map(([uid, s]) => [uid, s.sessionId, s.deviceId || '', s.deviceLabel || '', s.loginAt]),
      ['session_id = VALUES(session_id)', 'device_id = VALUES(device_id)', 'device_label = VALUES(device_label)', 'login_at = VALUES(login_at)']
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}active_sessions`,
      'user_id',
      sessionEntries.map(([uid]) => uid)
    );

    // 27. Installment Plans
    const instPlans = snapshot.installmentPlans || [];
    await upsertChunks(
      conn,
      `${p}installment_plans`,
      ['id', 'tenant_id', 'branch_id', 'customer_id', 'sales_rep_id', 'invoice_id', 'status', 'plan_json', 'updated_at'],
      instPlans.map((pl) => [
        pl.id,
        pl.tenantId,
        pl.branchId || '',
        pl.customerId || '',
        pl.salesRepId ?? null,
        pl.invoiceId || '',
        pl.status || 'active',
        JSON.stringify(pl),
        pl.updatedAt || nowIso,
      ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'customer_id = VALUES(customer_id)',
        'sales_rep_id = VALUES(sales_rep_id)',
        'invoice_id = VALUES(invoice_id)',
        'status = VALUES(status)',
        'plan_json = VALUES(plan_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}installment_plans`, 'id', instPlans.map((pl) => pl.id));

    // 28. Quotations
    const quotes = snapshot.quotations || [];
    await upsertChunks(
      conn,
      `${p}quotations`,
      ['id', 'tenant_id', 'branch_id', 'customer_id', 'status', 'quote_json', 'updated_at'],
      quotes
        .filter((q) => Boolean(q && q.id))
        .map((q) => [
          String(q.id),
          String(q.tenantId || ''),
          String(q.branchId || ''),
          q.customerId ? String(q.customerId) : null,
          String(q.status || 'draft'),
          JSON.stringify(q),
          String(q.updatedAt || q.createdAt || nowIso),
        ]),
      [
        'tenant_id = VALUES(tenant_id)',
        'branch_id = VALUES(branch_id)',
        'customer_id = VALUES(customer_id)',
        'status = VALUES(status)',
        'quote_json = VALUES(quote_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}quotations`,
      'id',
      quotes.filter((q) => Boolean(q && q.id)).map((q) => String(q.id))
    );

    // 29. Loyalty Transactions
    const loyaltyTxs = snapshot.loyaltyTxs || [];
    await upsertChunks(
      conn,
      `${p}loyalty_txs`,
      ['id', 'tenant_id', 'customer_id', 'type', 'tx_json', 'created_at'],
      loyaltyTxs
        .filter((tx) => Boolean(tx && tx.id))
        .map((tx) => [
          String(tx.id),
          String(tx.tenantId || ''),
          String(tx.customerId || ''),
          String(tx.type || 'earn'),
          JSON.stringify(tx),
          String(tx.createdAt || nowIso),
        ]),
      ['tx_json = VALUES(tx_json)', 'type = VALUES(type)']
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}loyalty_txs`,
      'id',
      loyaltyTxs.filter((tx) => Boolean(tx && tx.id)).map((tx) => String(tx.id))
    );

    // 30. Role Templates
    const roleTpls = snapshot.roleTemplates || [];
    await upsertChunks(
      conn,
      `${p}role_templates`,
      ['id', 'tenant_id', 'role_key', 'template_json', 'updated_at'],
      roleTpls
        .filter((rt) => Boolean(rt && rt.id))
        .map((rt) => [
          String(rt.id),
          String(rt.tenantId || 'global'),
          String(rt.roleKey || ''),
          JSON.stringify(rt),
          nowIso,
        ]),
      ['role_key = VALUES(role_key)', 'template_json = VALUES(template_json)', 'updated_at = VALUES(updated_at)']
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}role_templates`,
      'id',
      roleTpls.filter((rt) => Boolean(rt && rt.id)).map((rt) => String(rt.id))
    );

    // 31. Sales Rep Commission Schemes
    const repSchemes = snapshot.salesRepCommissionSchemes || [];
    await upsertChunks(
      conn,
      `${p}sales_rep_schemes`,
      ['id', 'tenant_id', 'branch_id', 'scheme_json', 'updated_at'],
      repSchemes.map((sc) => [
        sc.id,
        sc.tenantId,
        null,
        JSON.stringify(sc),
        sc.createdAt || nowIso,
      ]),
      ['branch_id = VALUES(branch_id)', 'scheme_json = VALUES(scheme_json)', 'updated_at = VALUES(updated_at)']
    );
    await pruneMissingBySinglePk(conn, `${p}sales_rep_schemes`, 'id', repSchemes.map((sc) => sc.id));

    // 32. Store Configs (settings, slides, offers, coupons, deliveryZones, drivers)
    const storeCfgEntries: Array<[string, string, string, string]> = [];
    const settingsObj = snapshot.storeSettings || {};
    for (const [tId, cfg] of Object.entries(settingsObj)) {
      storeCfgEntries.push([tId, 'settings', JSON.stringify(cfg), nowIso]);
    }
    const groupByTenant = (items: Array<{ tenantId?: string }> | undefined, key: string) => {
      const grouped = new Map<string, unknown[]>();
      for (const item of items || []) {
        const tId = String(item.tenantId || '');
        if (!tId) continue;
        const arr = grouped.get(tId) || [];
        arr.push(item);
        grouped.set(tId, arr);
      }
      for (const [tId, arr] of grouped.entries()) {
        storeCfgEntries.push([tId, key, JSON.stringify(arr), nowIso]);
      }
    };
    groupByTenant(snapshot.storeSlides, 'slides');
    groupByTenant(snapshot.storeOffers, 'offers');
    groupByTenant(snapshot.storeCoupons, 'coupons');
    groupByTenant(snapshot.storeDeliveryZones, 'deliveryZones');
    groupByTenant(snapshot.storeDrivers, 'drivers');
    if (storeCfgEntries.length > 0) {
      await upsertChunks(
        conn,
        `${p}store_configs`,
        ['tenant_id', 'config_key', 'config_json', 'updated_at'],
        storeCfgEntries,
        ['config_json = VALUES(config_json)', 'updated_at = VALUES(updated_at)']
      );
    }

    // 32b. Normalized Branch-Scoped Store Delivery Zones (Canonical source: التعريفات الأساسية)
    const deliveryZones = snapshot.storeDeliveryZones || [];
    await upsertChunks(
      conn,
      `${p}store_delivery_zones`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'code',
        'governorate',
        'district',
        'village',
        'name',
        'fee',
        'estimated_minutes',
        'min_order_amount',
        'free_delivery_threshold',
        'account_id',
        'active',
        'zone_json',
        'updated_at',
      ],
      deliveryZones
        .filter((z) => Boolean(z && z.id))
        .map((z) => [
          String(z.id),
          String(z.tenantId || ''),
          String(z.branchId || ''),
          z.code ? String(z.code) : null,
          z.governorate ? String(z.governorate) : null,
          z.district ? String(z.district) : null,
          z.village ? String(z.village) : null,
          String(z.name || ''),
          Number(z.fee || 0),
          Math.max(5, Number(z.estimatedMinutes || 45)),
          z.minOrderAmount !== undefined && z.minOrderAmount !== null ? Number(z.minOrderAmount) : null,
          z.freeDeliveryThreshold !== undefined && z.freeDeliveryThreshold !== null
            ? Number(z.freeDeliveryThreshold)
            : null,
          z.accountId ? String(z.accountId) : null,
          z.active !== false ? 1 : 0,
          JSON.stringify(z),
          String(z.updatedAt || nowIso),
        ]),
      [
        'branch_id = VALUES(branch_id)',
        'code = VALUES(code)',
        'governorate = VALUES(governorate)',
        'district = VALUES(district)',
        'village = VALUES(village)',
        'name = VALUES(name)',
        'fee = VALUES(fee)',
        'estimated_minutes = VALUES(estimated_minutes)',
        'min_order_amount = VALUES(min_order_amount)',
        'free_delivery_threshold = VALUES(free_delivery_threshold)',
        'account_id = VALUES(account_id)',
        'active = VALUES(active)',
        'zone_json = VALUES(zone_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}store_delivery_zones`,
      'id',
      deliveryZones.filter((z) => Boolean(z && z.id)).map((z) => String(z.id))
    );

    // 33. Store Customers
    const storeCustomers = snapshot.storeCustomers || [];
    await upsertChunks(
      conn,
      `${p}store_customers`,
      ['id', 'tenant_id', 'phone', 'customer_json', 'updated_at'],
      storeCustomers
        .filter((c) => Boolean(c && c.id))
        .map((c) => [
          String(c.id),
          String(c.tenantId || ''),
          String(c.phone || ''),
          JSON.stringify(c),
          nowIso,
        ]),
      ['phone = VALUES(phone)', 'customer_json = VALUES(customer_json)', 'updated_at = VALUES(updated_at)']
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}store_customers`,
      'id',
      storeCustomers.filter((c) => Boolean(c && c.id)).map((c) => String(c.id))
    );

    // 34. Store Orders (with indexed driver custody & invoice/shift linkage)
    const storeOrders = snapshot.storeOrders || [];
    await upsertChunks(
      conn,
      `${p}store_orders`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'customer_id',
        'driver_id',
        'linked_invoice_id',
        'linked_shift_id',
        'driver_settled_at',
        'status',
        'payment_status',
        'order_json',
        'created_at',
      ],
      storeOrders.map((o) => [
        o.id,
        o.tenantId,
        o.branchId || '',
        o.customerId ?? null,
        o.driverId ?? null,
        o.linkedInvoiceId ?? null,
        o.linkedShiftId ?? null,
        o.driverSettledAt ?? null,
        o.status || 'new',
        o.paymentStatus || 'pending',
        JSON.stringify(o),
        o.createdAt || nowIso,
      ]),
      [
        'branch_id = VALUES(branch_id)',
        'customer_id = VALUES(customer_id)',
        'driver_id = VALUES(driver_id)',
        'linked_invoice_id = VALUES(linked_invoice_id)',
        'linked_shift_id = VALUES(linked_shift_id)',
        'driver_settled_at = VALUES(driver_settled_at)',
        'status = VALUES(status)',
        'payment_status = VALUES(payment_status)',
        'order_json = VALUES(order_json)',
      ]
    );
    await pruneMissingBySinglePk(conn, `${p}store_orders`, 'id', storeOrders.map((o) => o.id));

    // 35. Driver Custody Settlements
    const driverSettlements = snapshot.driverSettlements || [];
    await upsertChunks(
      conn,
      `${p}driver_settlements`,
      [
        'id',
        'tenant_id',
        'branch_id',
        'driver_id',
        'shift_id',
        'cashier_user_id',
        'order_count',
        'total_order_value',
        'cash_collected',
        'electronic_collected',
        'settled_amount',
        'settlement_json',
        'settled_at',
      ],
      driverSettlements
        .filter((s) => Boolean(s && s.id))
        .map((s) => [
          String(s.id),
          String(s.tenantId || ''),
          String(s.branchId || ''),
          String(s.driverId || ''),
          String(s.shiftId || ''),
          String(s.cashierUserId || ''),
          Number(s.orderCount || 0),
          Number(s.totalOrderValue || 0),
          Number(s.cashCollected || 0),
          Number(s.electronicCollected || 0),
          Number(s.settledAmount || 0),
          JSON.stringify(s),
          String(s.settledAt || nowIso),
        ]),
      [
        'branch_id = VALUES(branch_id)',
        'driver_id = VALUES(driver_id)',
        'shift_id = VALUES(shift_id)',
        'cashier_user_id = VALUES(cashier_user_id)',
        'order_count = VALUES(order_count)',
        'total_order_value = VALUES(total_order_value)',
        'cash_collected = VALUES(cash_collected)',
        'electronic_collected = VALUES(electronic_collected)',
        'settled_amount = VALUES(settled_amount)',
        'settlement_json = VALUES(settlement_json)',
        'settled_at = VALUES(settled_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}driver_settlements`,
      'id',
      driverSettlements.filter((s) => Boolean(s && s.id)).map((s) => String(s.id))
    );

    // 36. Purchase Orders
    const purchaseOrders = snapshot.purchaseOrders || [];
    await upsertChunks(
      conn,
      `${p}purchase_orders`,
      ['id', 'tenant_id', 'branch_id', 'order_number', 'supplier_id', 'status', 'po_json', 'updated_at'],
      purchaseOrders
        .filter((po) => Boolean(po && po.id))
        .map((po) => [
          String(po.id),
          String(po.tenantId || ''),
          String(po.branchId || ''),
          String(po.poNumber || ''),
          String(po.supplierId || ''),
          String(po.status || 'ordered'),
          JSON.stringify(po),
          String(po.updatedAt || nowIso),
        ]),
      [
        'branch_id = VALUES(branch_id)',
        'order_number = VALUES(order_number)',
        'supplier_id = VALUES(supplier_id)',
        'status = VALUES(status)',
        'po_json = VALUES(po_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}purchase_orders`,
      'id',
      purchaseOrders.filter((po) => Boolean(po && po.id)).map((po) => String(po.id))
    );

    // 37. Product Batches
    const productBatches = snapshot.productBatches || [];
    await upsertChunks(
      conn,
      `${p}product_batches`,
      ['id', 'tenant_id', 'branch_id', 'variant_id', 'batch_number', 'expiry_date', 'qty', 'batch_json', 'updated_at'],
      productBatches
        .filter((b) => Boolean(b && b.id))
        .map((b) => [
          String(b.id),
          String(b.tenantId || ''),
          String(b.branchId || ''),
          String(b.variantId || ''),
          String(b.batchNumber || ''),
          String(b.expiryDate || ''),
          Number(b.qty || 0),
          JSON.stringify(b),
          nowIso,
        ]),
      [
        'branch_id = VALUES(branch_id)',
        'variant_id = VALUES(variant_id)',
        'batch_number = VALUES(batch_number)',
        'expiry_date = VALUES(expiry_date)',
        'qty = VALUES(qty)',
        'batch_json = VALUES(batch_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}product_batches`,
      'id',
      productBatches.filter((b) => Boolean(b && b.id)).map((b) => String(b.id))
    );

    // 38. Serial / IMEI Records
    const serialRecords = snapshot.serialRecords || [];
    await upsertChunks(
      conn,
      `${p}serial_records`,
      ['id', 'tenant_id', 'branch_id', 'variant_id', 'serial_number', 'status', 'serial_json', 'updated_at'],
      serialRecords
        .filter((sr) => Boolean(sr && sr.id))
        .map((sr) => [
          String(sr.id),
          String(sr.tenantId || ''),
          String(sr.branchId || ''),
          String(sr.variantId || ''),
          String(sr.serialNumber || ''),
          String(sr.status || 'in_stock'),
          JSON.stringify(sr),
          nowIso,
        ]),
      [
        'branch_id = VALUES(branch_id)',
        'variant_id = VALUES(variant_id)',
        'serial_number = VALUES(serial_number)',
        'status = VALUES(status)',
        'serial_json = VALUES(serial_json)',
        'updated_at = VALUES(updated_at)',
      ]
    );
    await pruneMissingBySinglePk(
      conn,
      `${p}serial_records`,
      'id',
      serialRecords.filter((sr) => Boolean(sr && sr.id)).map((sr) => String(sr.id))
    );

    // 39. Invoice Number Sequences (per-tenant per-type unlimited sequence tracking)
    const seqRowsToWrite: unknown[][] = [];
    for (const [tId, typeMap] of Object.entries(snapshot.invoiceNumberSequences || {})) {
      if (!tId || !typeMap || typeof typeMap !== 'object') continue;
      for (const [iType, rec] of Object.entries(typeMap)) {
        if (!iType || !rec || typeof rec !== 'object') continue;
        seqRowsToWrite.push([tId, iType, String(rec.lastNumber || '0'), String(rec.updatedAt || nowIso)]);
      }
    }
    if (seqRowsToWrite.length > 0) {
      await upsertChunks(
        conn,
        `${p}invoice_number_sequences`,
        ['tenant_id', 'invoice_type', 'last_number', 'updated_at'],
        seqRowsToWrite,
        ['last_number = VALUES(last_number)', 'updated_at = VALUES(updated_at)']
      );
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function allocateNextInvoiceNumberMysql(
  cfg: MysqlConnectionConfig,
  params: {
    tenantId: string;
    invoiceType: string;
    startDigits: string;
    prefix: string;
    suffix: string;
    padding: number;
    compareDigits: (a: string, b: string) => -1 | 0 | 1;
    incrementDigits: (a: string) => string;
    formatNumber: (digits: string) => string;
  }
): Promise<{ digits: string; formatted: string; updatedAt: string }> {
  const p = sanitizePrefix(cfg.prefix);
  const pool = await getMysqlPool(cfg);
  const schemaKey = `${cfg.host}:${cfg.port}/${cfg.database}`;
  await ensureMysqlSchema(pool, p, schemaKey);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT last_number FROM \`${p}invoice_number_sequences\` WHERE tenant_id = ? AND invoice_type = ? FOR UPDATE`,
      [params.tenantId, params.invoiceType]
    );
    const existingRow =
      Array.isArray(rows) && rows.length > 0 ? (rows[0] as { last_number?: string }) : null;
    const lastNum =
      existingRow?.last_number && /^\d+$/.test(String(existingRow.last_number))
        ? String(existingRow.last_number)
        : null;

    let candidateDigits =
      !lastNum || params.compareDigits(params.startDigits, lastNum) > 0
        ? params.startDigits
        : params.incrementDigits(lastNum);
    let formatted = params.formatNumber(candidateDigits);

    const isPurchaseType =
      params.invoiceType === 'purchase' || params.invoiceType === 'purchase_return';

    for (let guard = 0; guard < 10000; guard += 1) {
      const [dupRows] = isPurchaseType
        ? await conn.query(
            `SELECT id FROM \`${p}purchases\` WHERE tenant_id = ? AND type = ? AND reference_no = ? LIMIT 1`,
            [params.tenantId, params.invoiceType, formatted]
          )
        : await conn.query(
            `SELECT id FROM \`${p}invoices\` WHERE tenant_id = ? AND invoice_number = ? LIMIT 1`,
            [params.tenantId, formatted]
          );
      if (!Array.isArray(dupRows) || dupRows.length === 0) break;
      candidateDigits = params.incrementDigits(candidateDigits);
      formatted = params.formatNumber(candidateDigits);
    }

    const updatedAt = new Date().toISOString();
    await conn.query(
      `INSERT INTO \`${p}invoice_number_sequences\` (tenant_id, invoice_type, last_number, updated_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE last_number = VALUES(last_number), updated_at = VALUES(updated_at)`,
      [params.tenantId, params.invoiceType, candidateDigits, updatedAt]
    );
    await conn.commit();
    return { digits: candidateDigits, formatted, updatedAt };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
