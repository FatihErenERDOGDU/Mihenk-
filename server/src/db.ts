import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Birimler (tüm tutarlar tam sayı tutulur, kayan nokta hatası olmaz):
 *  - TL tutarları: kuruş  (1 TL = 100)
 *  - Gram ve has: miligram (1 g = 1000)
 *  - Ayar: milyem (22 ayar = 916, 14 ayar = 585, 24 ayar = 995/999)
 */
export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  vkn TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  address TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER REFERENCES branches(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier')),
  active INTEGER NOT NULL DEFAULT 1
);

-- Kurallar mevzuat değiştikçe koddan bağımsız güncellenebilsin diye tabloda.
CREATE TABLE IF NOT EXISTS settings (
  store_id INTEGER NOT NULL REFERENCES stores(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (store_id, key)
);

CREATE TABLE IF NOT EXISTS rates (
  store_id INTEGER NOT NULL REFERENCES stores(id),
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('gram','piece','currency')),
  milyem INTEGER,
  weight_mg INTEGER,
  buy INTEGER NOT NULL,
  sell INTEGER NOT NULL,
  prev_sell INTEGER,
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, code)
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  UNIQUE (store_id, name)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  phone TEXT
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  barcode TEXT NOT NULL,
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  pricing TEXT NOT NULL DEFAULT 'gram' CHECK (pricing IN ('gram','piece')),
  rate_code TEXT,                       -- adet ürünlerde (çeyrek vb.) fiyat kodu
  milyem INTEGER NOT NULL,
  weight_mg INTEGER NOT NULL,
  labor_milyem INTEGER NOT NULL DEFAULT 0, -- satış işçiliği (has'a eklenen milyem)
  cost_has_mg INTEGER NOT NULL DEFAULT 0,  -- alış maliyeti (has)
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','reserved','scrap')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  sold_at TEXT,
  UNIQUE (store_id, barcode)
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  kind TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person','company','supplier','workshop')),
  name TEXT NOT NULL,
  tc_no TEXT,
  vkn TEXT,
  phone TEXT,
  address TEXT,
  city TEXT,
  birth_date TEXT,
  id_doc_no TEXT,
  kyc_verified_at TEXT,
  kyc_method TEXT,
  risk TEXT NOT NULL DEFAULT 'low' CHECK (risk IN ('low','medium','high')),
  marketing_consent INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Cari hareket. amount > 0: müşteri bize borçlu (alacağımız). amount < 0: biz ona borçluyuz (emanet, avans).
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  currency TEXT NOT NULL CHECK (currency IN ('TRY','HAS','USD','EUR')),
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref_type TEXT,
  ref_id INTEGER,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  customer_id INTEGER REFERENCES customers(id),
  subtotal_try INTEGER NOT NULL,
  discount_try INTEGER NOT NULL DEFAULT 0,
  total_try INTEGER NOT NULL,
  total_has_mg INTEGER NOT NULL,
  cost_has_mg INTEGER NOT NULL,
  has_rate INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','cancelled')),
  invoice_status TEXT NOT NULL DEFAULT 'none' CHECK (invoice_status IN ('none','draft','sent')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  product_id INTEGER REFERENCES products(id),
  rate_code TEXT,
  description TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  milyem INTEGER NOT NULL,
  weight_mg INTEGER NOT NULL,
  labor_milyem INTEGER NOT NULL,
  has_mg INTEGER NOT NULL,
  cost_has_mg INTEGER NOT NULL,
  price_try INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_payments (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  method TEXT NOT NULL CHECK (method IN ('cash','card','transfer','installment','account','gold')),
  amount_try INTEGER NOT NULL,
  installments INTEGER,
  gold_has_mg INTEGER,
  reference TEXT
);

-- Gider pusulası: bireyden hurda/eski altın alımı (VUK 234)
CREATE TABLE IF NOT EXISTS expense_vouchers (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  customer_id INTEGER REFERENCES customers(id),
  seller_name TEXT NOT NULL,
  seller_tc TEXT,
  seller_phone TEXT,
  seller_address TEXT NOT NULL,
  purchase_date TEXT NOT NULL,
  total_try INTEGER NOT NULL,
  total_has_mg INTEGER NOT NULL,
  withholding_try INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'transfer',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','cancelled')),
  issued_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS expense_voucher_items (
  id INTEGER PRIMARY KEY,
  voucher_id INTEGER NOT NULL REFERENCES expense_vouchers(id),
  kind TEXT NOT NULL,
  milyem INTEGER NOT NULL,
  weight_mg INTEGER NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  unit_price_try INTEGER NOT NULL,  -- gram başı (veya adet başı) fiyat
  total_try INTEGER NOT NULL,
  has_mg INTEGER NOT NULL
);

-- Hurda / eritilecek altın havuzu
CREATE TABLE IF NOT EXISTS scrap_pool (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  source TEXT NOT NULL,
  ref_id INTEGER,
  has_mg INTEGER NOT NULL,
  weight_mg INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS kyc_checks (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  method TEXT NOT NULL CHECK (method IN ('manual','nfc')),
  doc_no TEXT,
  sanctions_result TEXT NOT NULL DEFAULT 'clear',
  informed_kvkk INTEGER NOT NULL DEFAULT 0,
  ref_type TEXT,
  ref_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Tamir ve sipariş takibi
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  kind TEXT NOT NULL CHECK (kind IN ('repair','order')),
  title TEXT NOT NULL,
  description TEXT,
  weight_in_mg INTEGER,
  milyem INTEGER,
  size TEXT,
  workshop_id INTEGER REFERENCES customers(id),
  estimate_try INTEGER NOT NULL DEFAULT 0,
  deposit_try INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','in_workshop','ready','delivered','cancelled')),
  tracking_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Altın birikim hesabı (müşteri TL yatırır, o anki kurla grama çevrilir)
CREATE TABLE IF NOT EXISTS savings_accounts (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  rate_code TEXT NOT NULL DEFAULT 'GRAM',
  target_mg INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS savings_movements (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES savings_accounts(id),
  amount_try INTEGER NOT NULL,
  rate INTEGER NOT NULL,
  weight_mg INTEGER NOT NULL,   -- + yatırma, - teslim
  kind TEXT NOT NULL CHECK (kind IN ('deposit','withdraw')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Altın günü: üyeler her tur belirli gram öder, sıradaki üye toplar
CREATE TABLE IF NOT EXISTS gold_days (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  per_member_mg INTEGER NOT NULL,
  period TEXT NOT NULL DEFAULT 'monthly',
  start_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS gold_day_members (
  id INTEGER PRIMARY KEY,
  gold_day_id INTEGER NOT NULL REFERENCES gold_days(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  turn INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gold_day_payments (
  id INTEGER PRIMARY KEY,
  gold_day_id INTEGER NOT NULL REFERENCES gold_days(id),
  round INTEGER NOT NULL,
  member_id INTEGER NOT NULL REFERENCES gold_day_members(id),
  weight_mg INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (gold_day_id, round, member_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- İşletme giderleri (kira, maaş, elektrik...). Silinmez, iptal edilir.
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER REFERENCES branches(id),
  user_id INTEGER REFERENCES users(id),
  category TEXT NOT NULL,
  description TEXT,
  amount_try INTEGER NOT NULL CHECK (amount_try > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','card','transfer')),
  expense_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Kasaya elle giriş/çıkış ve sayım farkları. amount_try > 0 giriş, < 0 çıkış.
CREATE TABLE IF NOT EXISTS cash_movements (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('opening','in','out','count')),
  amount_try INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS cash_counts (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  user_id INTEGER REFERENCES users(id),
  expected_try INTEGER NOT NULL,
  counted_try INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Toptancıdan ürün alışı: ürünler stoğa girer, bedel has cariye ya da kasaya/bankaya yazılır
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  user_id INTEGER REFERENCES users(id),
  supplier_id INTEGER NOT NULL REFERENCES customers(id),
  doc_no TEXT,
  purchase_date TEXT NOT NULL,
  payment TEXT NOT NULL CHECK (payment IN ('account','cash','transfer')),
  total_has_mg INTEGER NOT NULL,
  total_try INTEGER NOT NULL DEFAULT 0,
  item_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS marketplace_accounts (
  store_id INTEGER NOT NULL REFERENCES stores(id),
  code TEXT NOT NULL,
  shop_name TEXT,
  seller_id TEXT,
  commission_permille INTEGER NOT NULL DEFAULT 0,
  shipping_try INTEGER NOT NULL DEFAULT 0,
  payout_days INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, code)
);

-- Pazaryeri siparişi bir satışa bağlıdır; hakediş = satış - komisyon - kargo
CREATE TABLE IF NOT EXISTS marketplace_orders (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  sale_id INTEGER NOT NULL UNIQUE REFERENCES sales(id),
  marketplace TEXT NOT NULL,
  order_no TEXT NOT NULL,
  commission_try INTEGER NOT NULL DEFAULT 0,
  shipping_try INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','shipped','delivered')),
  delivered_at TEXT,
  due_date TEXT,
  paid_at TEXT,
  UNIQUE (store_id, marketplace, order_no)
);

-- Ürünün satışa açık olduğu pazaryerleri. Kaydı olmayan ürün yalnızca mağazada satılır.
CREATE TABLE IF NOT EXISTS product_listings (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  marketplace TEXT NOT NULL,
  PRIMARY KEY (product_id, marketplace)
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('earsiv','efatura')),
  buyer_name TEXT NOT NULL,
  buyer_tax_no TEXT,
  buyer_address TEXT,
  total_try INTEGER NOT NULL,
  gold_try INTEGER NOT NULL,      -- özel matrah: KDV'siz altın bedeli
  base_try INTEGER NOT NULL,      -- KDV matrahı (işçilik)
  vat_try INTEGER NOT NULL,
  vat_percent INTEGER NOT NULL,
  official_no TEXT,
  issued_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- BirFatura özel entegrasyonu. Token açık metin tutulmaz, yalnızca özeti saklanır.
CREATE TABLE IF NOT EXISTS birfatura (
  store_id INTEGER PRIMARY KEY REFERENCES stores(id),
  token_hash TEXT UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  include_marketplaces INTEGER NOT NULL DEFAULT 0,
  city TEXT,
  town TEXT,
  phone TEXT,
  last_call_at TEXT,
  last_call TEXT
);

CREATE INDEX IF NOT EXISTS ix_expenses_store_date ON expenses(store_id, expense_date);
CREATE INDEX IF NOT EXISTS ix_products_store_status ON products(store_id, status);
CREATE INDEX IF NOT EXISTS ix_sales_store_date ON sales(store_id, created_at);
CREATE INDEX IF NOT EXISTS ix_ledger_customer ON ledger(customer_id);
`;

/** Sonradan eklenen sütunlar: önceki sürümle açılmış veritabanlarına da eklenir. */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["categories", "description", "TEXT"],
  ["categories", "active", "INTEGER NOT NULL DEFAULT 1"],
  ["products", "sku", "TEXT"],
  ["products", "brand", "TEXT"],
  ["products", "image", "TEXT"],
  ["products", "active", "INTEGER NOT NULL DEFAULT 1"],
  ["products", "purchase_id", "INTEGER REFERENCES purchases(id)"],
  ["customers", "email", "TEXT"],
  ["customers", "active", "INTEGER NOT NULL DEFAULT 1"],
  ["sales", "channel", "TEXT NOT NULL DEFAULT 'store'"],
  ["ledger", "method", "TEXT"],
  ["savings_movements", "method", "TEXT"],
  ["customers", "town", "TEXT"],
  ["customers", "tax_office", "TEXT"],
  ["sales", "birfatura_at", "TEXT"],
  ["sales", "cargo_company", "TEXT"],
  ["sales", "cargo_code", "TEXT"],
  ["sales", "cargo_url", "TEXT"],
  ["invoices", "source", "TEXT NOT NULL DEFAULT 'manual'"],
  ["invoices", "pdf_url", "TEXT"],
  // Alt kategori: milyem ve işçilik ürüne varsayılan olarak gelir
  ["categories", "parent_id", "INTEGER REFERENCES categories(id)"],
  ["categories", "milyem", "INTEGER"],
  ["categories", "labor_milyem", "INTEGER"],
  ["expense_vouchers", "has_rate", "INTEGER"],
  ["expense_voucher_items", "labor_milyem", "INTEGER NOT NULL DEFAULT 0"],
  ["expense_voucher_items", "sale_try", "INTEGER"],
  ["marketplace_accounts", "service_try", "INTEGER NOT NULL DEFAULT 0"],
  ["marketplace_accounts", "collection_permille", "INTEGER NOT NULL DEFAULT 0"],
  ["marketplace_accounts", "withholding_permille", "INTEGER NOT NULL DEFAULT 0"],
  ["marketplace_accounts", "payout_business", "INTEGER NOT NULL DEFAULT 0"],
  ["marketplace_orders", "service_try", "INTEGER NOT NULL DEFAULT 0"],
  ["marketplace_orders", "collection_try", "INTEGER NOT NULL DEFAULT 0"],
  ["marketplace_orders", "withholding_try", "INTEGER NOT NULL DEFAULT 0"],
  // Pazaryerinden gelen müşteri: kanal ve o pazaryerindeki müşteri numarası
  ["customers", "channel", "TEXT NOT NULL DEFAULT 'store'"],
  ["customers", "external_id", "TEXT"],
  ["sales", "paid_at", "TEXT"],
  ["invoices", "approved_at", "TEXT"],
  ["birfatura", "require_approval", "INTEGER NOT NULL DEFAULT 1"],
];

/**
 * Parası kesin gelmiş satışları "ödendi" sayar. Havale ve veresiyede ödeme elle onaylanır;
 * pazaryeri satışında tahsilatı pazaryeri yapar.
 */
export const MARK_PAID_SALES = `UPDATE sales SET paid_at=created_at WHERE paid_at IS NULL AND (channel<>'store'
  OR NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id=sales.id AND p.method IN ('transfer','account') AND p.amount_try>0))`;

function migrate(db: DB) {
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const cols = db.pragma(`table_info(${table})`) as { name: string }[];
    if (cols.some((c) => c.name === column)) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    if (table === "sales" && column === "paid_at") db.exec(MARK_PAID_SALES);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_external ON customers(store_id, channel, external_id) WHERE external_id IS NOT NULL");
}

export function openDb(file = process.env.MIHENK_DB ?? "data/mihenk.db"): DB {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

export function audit(db: DB, storeId: number, userId: number | null, action: string, entity?: string, entityId?: number, data?: unknown) {
  db.prepare(
    "INSERT INTO audit_log (store_id,user_id,action,entity,entity_id,data) VALUES (?,?,?,?,?,?)",
  ).run(storeId, userId, action, entity ?? null, entityId ?? null, data === undefined ? null : JSON.stringify(data));
}
