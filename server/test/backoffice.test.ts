import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { openDb, type DB } from "../src/db.js";
import { invoiceAmounts } from "../src/routes/invoices.js";
import { seed } from "../src/seed.js";

let app: FastifyInstance;
let db: DB;
let owner: string;
let cashier: string;
const RANGE = "from=2000-01-01&to=2099-12-31";

async function call(method: string, url: string, payload?: unknown, token = owner) {
  const r = await app.inject({ method: method as "GET", url: `/api${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: r.json() };
}
async function login(email: string, password = "demo1234") {
  return (await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } })).json().token as string;
}
const product = async (q: string) => (await call("GET", `/products?q=${encodeURIComponent(q)}`)).body[0];
const cash = async () => (await call("GET", `/cash?${RANGE}`)).body;

beforeEach(async () => {
  db = openDb(":memory:");
  seed(db, { withSales: false });
  app = await buildApp(db, { jwtSecret: "test-secret-test-secret-test-secret-123" });
  owner = await login("demo@mihenk.app");
  cashier = await login("kasa@mihenk.app");
});

describe("giderler ve kasa", () => {
  it("nakit gider kasadan düşer, iptal edilince geri gelir; havale kasayı etkilemez", async () => {
    await call("POST", "/cash/movements", { kind: "opening", amount_try: 100_000 });
    const e = await call("POST", "/expenses", { category: "Yemek", amount_try: 30_000, method: "cash", expense_date: "2026-12-01" });
    await call("POST", "/expenses", { category: "Kira", amount_try: 50_000, method: "transfer", expense_date: "2026-12-01" });
    expect((await cash()).balance).toBe(70_000);
    expect((await call("POST", `/expenses/${e.body.id}/cancel`, {}, cashier)).status).toBe(403);
    expect((await call("POST", `/expenses/${e.body.id}/cancel`, {})).status).toBe(200);
    expect((await cash()).balance).toBe(100_000);
  });

  it("nakit satış, nakit tahsilat ve kapora kasaya girer; satış iptali çıkarır", async () => {
    const s = await call("POST", "/sales", { items: [{ rate_code: "CEYREK", qty: 1 }], payments: [{ method: "cash" }] });
    expect(s.status).toBe(200);
    const c = (await call("GET", "/customers?q=Mehmet")).body[0];
    await call("POST", `/customers/${c.id}/ledger`, { currency: "TRY", amount: 5_000, kind: "collection", method: "cash" });
    await call("POST", `/customers/${c.id}/ledger`, { currency: "TRY", amount: 7_000, kind: "collection", method: "transfer" });
    await call("POST", "/jobs", { customer_id: c.id, kind: "order", title: "Yüzük", deposit_try: 2_000, deposit_method: "cash" });
    expect((await cash()).balance).toBe(s.body.total_try + 7_000);
    await call("POST", `/sales/${s.body.id}/cancel`, { reason: "vazgeçti" });
    expect((await cash()).balance).toBe(7_000);
  });

  it("dönem başı, giriş, çıkış ve dönem sonu birbirini tutar", async () => {
    db.prepare("INSERT INTO cash_movements (store_id,kind,amount_try,created_at) VALUES (1,'in',900,'2026-11-30 10:00:00'),(1,'in',500,'2026-12-01 00:00:00'),(1,'out',-200,'2026-12-31 23:59:59'),(1,'in',50,'2027-01-01 00:00:00')").run();
    const r = (await call("GET", "/cash?from=2026-12-01&to=2026-12-31")).body;
    expect([r.opening, r.total_in, r.total_out, r.closing, r.balance]).toEqual([900, 500, 200, 1_200, 1_250]);
    expect(r.rows).toHaveLength(2);
  });

  it("sayım farkı kasayı sayılan tutara eşitler", async () => {
    await call("POST", "/cash/movements", { kind: "in", amount_try: 10_000 });
    const r = await call("POST", "/cash/count", { counted_try: 9_400 });
    expect(r.body.diff_try).toBe(-600);
    expect((await cash()).balance).toBe(9_400);
  });

  it("sınırı aşan nakit gider engellenir", async () => {
    expect((await call("POST", "/expenses", { category: "Kira", amount_try: 30_000_01, method: "cash", expense_date: "2026-12-01" })).status).toBe(422);
    expect((await call("POST", "/expenses", { category: "Kira", amount_try: 30_000_00, method: "cash", expense_date: "2026-12-01" })).status).toBe(200);
  });
});

describe("kar-zarar", () => {
  it("net kâr = satış - maliyet - komisyon - kargo - gider", async () => {
    const p = await product("Burma");
    const o = await call("POST", "/marketplaces/trendyol/orders", { order_no: "T-1", product_id: p.id, price_try: 12_000_000, commission_try: 600_000, shipping_try: 9_000 });
    expect(o.status).toBe(200);
    await call("POST", "/expenses", { category: "Kira", amount_try: 100_000, method: "transfer", expense_date: "2026-12-01" });
    const r = (await call("GET", `/reports/profit?${RANGE}`)).body;
    const has = (await call("GET", "/rates")).body.find((x: { code: string }) => x.code === "HAS").sell;
    const cost = Math.round((p.cost_has_mg * has) / 1000);
    expect(r.cost).toBe(cost);
    expect(r.net).toBe(12_000_000 - cost - 609_000 - 100_000);
    expect(r.periods.reduce((a: number, m: { net: number }) => a + m.net, 0)).toBe(r.net);
    expect(r.channels[0].channel).toBe("trendyol");
    expect((await call("GET", `/reports/profit?${RANGE}`, undefined, cashier)).status).toBe(403);
  });
});

describe("pazaryeri ve hakediş", () => {
  const order = async (no: string, name = "Alyans") => call("POST", "/marketplaces/n11/orders", { order_no: no, product_id: (await product(name)).id, price_try: 5_000_000 });

  it("ayardaki komisyonla hakediş hesaplar, ürünü stoktan düşer, kasaya girmez", async () => {
    await call("PUT", "/marketplaces/n11", { shop_name: "Test", seller_id: null, commission_permille: 100, shipping_try: 8_000, payout_days: 10 });
    const p = await product("Alyans");
    const o = await order("N-1");
    expect(o.body.net_try).toBe(4_492_000);
    expect((await call("GET", `/products/barcode/${p.barcode}`)).body.status).toBe("sold");
    expect((await cash()).balance).toBe(0);
    expect((await order("N-1", "Küpe")).status).toBe(409);
    expect((await call("GET", "/marketplaces/ebay")).status).toBe(400);
  });

  it("teslimden sonra vade hesaplanır; bugün, geciken ve ödenen ayrılır", async () => {
    await call("PUT", "/marketplaces/n11", { shop_name: null, seller_id: null, commission_permille: 0, shipping_try: 0, payout_days: 10 });
    const { id } = (await order("N-2")).body;
    const patch = (b: unknown) => call("PATCH", `/marketplace-orders/${id}`, b);
    const get = async () => (await call("GET", "/settlements")).body;
    expect((await patch({ paid: true })).status).toBe(409);
    await patch({ status: "delivered", delivered_at: "2026-01-05" });
    let s = await get();
    expect(s.rows[0].due_date).toBe("2026-01-15");
    expect(s.summary).toEqual({ pending: 5_000_000, today: 0, overdue: 5_000_000, paid: 0 });
    const { d } = db.prepare("SELECT date('now','localtime') AS d").get() as { d: string };
    await patch({ due_date: d });
    s = await get();
    expect([s.summary.today, s.summary.overdue]).toEqual([5_000_000, 0]);
    expect(s.calendar).toHaveLength(1);
    await patch({ paid: true });
    s = await get();
    expect(s.summary).toEqual({ pending: 0, today: 0, overdue: 0, paid: 5_000_000 });
    expect((await call("GET", "/settlements?state=pending")).body.rows).toHaveLength(0);
    const cancel = () => call("POST", `/sales/${s.rows[0].sale_id}/cancel`, { reason: "iade edildi" });
    expect((await cancel()).status).toBe(409);
    await patch({ paid: false });
    expect((await cancel()).status).toBe(200);
    expect((await get()).summary.pending).toBe(0);
  });
});

describe("fatura", () => {
  it("özel matrah: KDV yalnızca has bedelinin üstündeki tutardan ayrılır", () => {
    expect(invoiceAmounts(112_000, 100_000, 20)).toEqual({ gold_try: 100_000, base_try: 10_000, vat_try: 2_000 });
    expect(invoiceAmounts(90_000, 100_000, 20)).toEqual({ gold_try: 90_000, base_try: 0, vat_try: 0 });
  });

  it("taslak → resmî numara → satış iptali engellenir; ikinci fatura açılamaz", async () => {
    const p = await product("Alyans");
    const s = await call("POST", "/sales", { items: [{ product_id: p.id }], payments: [{ method: "card" }] });
    const make = () => call("POST", "/invoices", { sale_id: s.body.id, buyer_name: "Ayşe Yılmaz" });
    const f = await make();
    expect((await make()).status).toBe(409);
    const inv = (await call("GET", `/invoices/${f.body.id}`)).body.invoice;
    expect(inv.gold_try + inv.base_try + inv.vat_try).toBe(s.body.total_try);
    expect((await call("POST", `/invoices/${f.body.id}/issue`, { official_no: "123" })).status).toBe(400);
    expect((await call("POST", `/invoices/${f.body.id}/issue`, { official_no: "ABC2026000000001" })).status).toBe(200);
    expect((await call("POST", `/sales/${s.body.id}/cancel`, { reason: "vazgeçti" })).status).toBe(409);
    await call("POST", `/invoices/${f.body.id}/cancel`, {});
    expect((await call("POST", `/sales/${s.body.id}/cancel`, { reason: "vazgeçti" })).status).toBe(200);
  });
});

describe("toptancı alışı", () => {
  const items = [{ name: "Test Bilezik", milyem: 916, weight_mg: 10_000, cost_labor_milyem: 20, labor_milyem: 50, count: 2 }];

  it("ürünler stoğa girer, has borcu cariye yazılır, iptal ikisini de geri alır", async () => {
    const c = (await call("POST", "/customers", { kind: "supplier", name: "Toptancı A" })).body;
    const r = await call("POST", "/purchases", { supplier_id: c.id, purchase_date: "2026-12-01", payment: "account", items });
    expect(r.body).toMatchObject({ total_has_mg: 18_720, count: 2 });
    const bal = async () => (await call("GET", `/customers/${c.id}`)).body.balances.HAS;
    expect(await bal()).toBe(-18_720);
    expect((await call("GET", "/products?q=Test Bilezik")).body).toHaveLength(2);
    expect((await call("POST", `/purchases/${r.body.id}/cancel`, {})).status).toBe(200);
    expect(await bal()).toBe(0);
    expect((await call("GET", "/products?q=Test Bilezik")).body).toHaveLength(0);
  });

  it("ürünü satılmış alış iptal edilemez", async () => {
    const c = (await call("POST", "/customers", { kind: "supplier", name: "Toptancı A" })).body;
    const r = await call("POST", "/purchases", { supplier_id: c.id, purchase_date: "2026-12-01", payment: "transfer", total_try: 100, items });
    await call("POST", "/sales", { items: [{ product_id: (await product("Test Bilezik")).id }], payments: [{ method: "card" }] });
    expect((await call("POST", `/purchases/${r.body.id}/cancel`, {})).status).toBe(409);
  });
});

describe("ürün, kategori ve kullanıcı yönetimi", () => {
  it("pasif ürün satılamaz", async () => {
    const p = await product("Alyans");
    await call("PUT", `/products/${p.id}`, { active: false });
    expect((await call("POST", "/sales/quote", { items: [{ product_id: p.id }] })).status).toBe(409);
    expect((await call("GET", "/products?active=1&q=Alyans")).body.some((x: { id: number }) => x.id === p.id)).toBe(false);
  });

  it("toplu ürün girişi: hatalı satır varsa hiçbiri eklenmez", async () => {
    const row = { name: "CSV Kolye", category: "yeni tür", milyem: 585, weight_mg: 3_000 };
    expect((await call("POST", "/products/import", { rows: [{ ...row, barcode: "AAAA1" }, { ...row, barcode: "AAAA1" }] })).status).toBe(409);
    expect((await call("GET", "/products?q=CSV")).body).toHaveLength(0);
    expect((await call("POST", "/products/import", { rows: [row, row] })).body.count).toBe(2);
    expect((await call("GET", "/products?q=CSV")).body[0].category).toBe("YENİ TÜR");
  });

  it("aynı adlı kategori açılamaz, kasiyer kategori ekleyemez", async () => {
    expect((await call("POST", "/categories", { name: "bilezik" })).status).toBe(409);
    expect((await call("POST", "/categories", { name: "Broş" }, cashier)).status).toBe(403);
  });

  it("pasife alınan kullanıcının açık oturumu da kapanır; sahip pasife alınamaz", async () => {
    const users = (await call("GET", "/users")).body as { id: number; role: string }[];
    const id = (r: string) => users.find((u) => u.role === r)!.id;
    expect((await call("PUT", `/users/${id("owner")}`, { active: false })).status).toBe(409);
    await call("PUT", `/users/${id("cashier")}`, { active: false });
    expect((await call("GET", "/products", undefined, cashier)).status).toBe(401);
    await call("PUT", `/users/${id("cashier")}`, { active: true, password: "yenisifre1" });
    expect(await login("kasa@mihenk.app", "yenisifre1")).toBeTruthy();
  });
});

describe("veritabanı", () => {
  it("önceki sürümün veritabanı açılırken yeni sütunlar eklenir, kayıtlar korunur", () => {
    const dir = mkdtempSync(join(tmpdir(), "mihenk-"));
    const file = join(dir, "eski.db");
    const old = new Database(file);
    old.exec("CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO stores VALUES (1,'Eski'); CREATE TABLE categories (id INTEGER PRIMARY KEY, store_id INTEGER, name TEXT); INSERT INTO categories VALUES (1,1,'BİLEZİK')");
    old.close();
    openDb(file).close();
    const again = openDb(file);
    expect(again.prepare("SELECT name, active FROM categories").get()).toEqual({ name: "BİLEZİK", active: 1 });
    again.close();
    rmSync(dir, { recursive: true });
  });

  it("satışlı demo verisi yüklenir ve bütün listeler açılır", async () => {
    const demo = openDb(":memory:");
    seed(demo);
    const a = await buildApp(demo, { jwtSecret: "test-secret-test-secret-test-secret-123" });
    for (const url of [`/expenses?${RANGE}`, `/cash?${RANGE}`, `/reports/profit?${RANGE}`, "/settlements", "/invoices", "/purchases", "/marketplaces/trendyol", "/sales?period=all", "/dashboard"]) {
      const r = await a.inject({ method: "GET", url: `/api${url}`, headers: { authorization: `Bearer ${owner}` } });
      expect(r.statusCode, url).toBe(200);
    }
  });
});
