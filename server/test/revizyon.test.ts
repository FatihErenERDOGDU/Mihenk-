import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { openDb, type DB } from "../src/db.js";
import { addDays } from "../src/domain.js";
import { seed } from "../src/seed.js";

let app: FastifyInstance;
let db: DB;
let owner: string;
let cashier: string;

async function call(method: string, url: string, payload?: unknown, token = owner) {
  const r = await app.inject({ method: method as "GET", url: `/api${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: r.json() };
}
const login = async (email: string) => (await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "demo1234" } })).json().token as string;
const product = async (q: string) => (await call("GET", `/products?q=${encodeURIComponent(q)}`)).body[0];
const order = async (code: string, no: string, extra: object = {}) =>
  call("POST", `/marketplaces/${code}/orders`, { order_no: no, product_id: (await product("Küpe")).id, price_try: 1_000_000, ...extra });
const today = () => (db.prepare("SELECT date('now','localtime') AS d").get() as { d: string }).d;

beforeEach(async () => {
  db = openDb(":memory:");
  seed(db, { withSales: false });
  app = await buildApp(db, { jwtSecret: "test-secret-test-secret-test-secret-123" });
  owner = await login("demo@mihenk.app");
  cashier = await login("kasa@mihenk.app");
});

describe("alış ve işçilik", () => {
  const voucher = (item: object, extra: object = {}) =>
    call("POST", "/vouchers", { seller_name: "Test Satıcı", seller_address: "Deneme Mah. 1", purchase_date: "2026-12-14", items: [{ kind: "Bilezik", ...item }], ...extra });

  it("maliyet = has × gram × milyem: 6200 TL, 925 milyem, 12 gram = 68.820 TL", async () => {
    const v = await voucher({ milyem: 925, weight_mg: 12_000, labor_milyem: 30 }, { has_rate: 620_000 });
    expect(v.body.total_try).toBe(68_820_00);
    const [item] = (await call("GET", `/vouchers/${v.body.id}`)).body.items;
    expect(item.unit_price_try).toBe(573_500);
    expect(item.sale_try).toBe(68_820_00 + 2_232_00);
  });

  it("gram ve cm: 12 gr 3 cm = 12,03 g kuruşu kuruşuna hesaplanır; has fiyatı yoksa reddedilir", async () => {
    expect((await voucher({ milyem: 925, weight_mg: 12_030 }, { has_rate: 620_000 })).body.total_try).toBe(6_899_205);
    expect((await voucher({ milyem: 925, weight_mg: 12_030 })).status).toBe(400);
  });

  it("sabit işçilik bir kez kaydedilir; kasiyer değiştiremez", async () => {
    expect((await call("PUT", "/settings", { labor_22: "45" }, cashier)).status).toBe(403);
    expect((await call("PUT", "/settings", { labor_22: "abc" })).status).toBe(400);
    expect((await call("PUT", "/settings", { labor_22: "45" })).status).toBe(200);
    expect((await call("GET", "/auth/me", undefined, cashier)).body.labor["22"]).toBe(45);
  });

  it("barkodsuz satış milyem, gram ve işçilikten fiyatlanır", async () => {
    await call("PUT", "/rates/HAS", { buy: 600_000, sell: 620_000 });
    const q = (await call("POST", "/sales/quote", { items: [{ description: "Bilezik", milyem: 925, weight_mg: 12_000, labor_milyem: 30 }] })).body;
    expect(q.total_try).toBe(71_052_00);
    expect(q.cost_has_mg).toBe(11_100);
  });
});

describe("kategori ve kanal", () => {
  it("alt kategori üst kategorinin listesinde çıkar, üçüncü seviye açılamaz", async () => {
    const cats = (await call("GET", "/categories")).body as { id: number; name: string; path: string; product_count: number }[];
    const cnc = cats.find((c) => c.name === "CNC BİLEZİK")!;
    const parent = cats.find((c) => c.name === "BİLEZİK")!;
    expect(cnc.path).toBe("BİLEZİK › CNC BİLEZİK");
    await call("POST", "/products", { name: "CNC Test", category_id: cnc.id, milyem: 916, weight_mg: 5_000 });
    const list = (await call("GET", `/products?category_id=${parent.id}`)).body as { name: string; category: string }[];
    expect(list.find((p) => p.name === "CNC Test")?.category).toBe("BİLEZİK › CNC BİLEZİK");
    expect(list).toHaveLength(parent.product_count + 1);
    expect((await call("POST", "/categories", { name: "Üçüncü", parent_id: cnc.id })).status).toBe(400);
    expect((await call("PUT", `/categories/${parent.id}`, { name: "Bilezik", active: true, parent_id: parent.id })).status).toBe(400);
  });

  it("ürün sekmeleri: pazaryerine açılan ürün orada, diğerleri mağazada görünür", async () => {
    const all = (await call("GET", "/products")).body as { id: number }[];
    await call("POST", "/products/listings", { ids: [all[0].id], marketplace: "n11", listed: true });
    expect((await call("GET", "/products?channel=n11")).body.map((p: { id: number }) => p.id)).toEqual([all[0].id]);
    expect((await call("GET", "/products?channel=store")).body).toHaveLength(all.length - 1);
    await call("POST", "/products/listings", { ids: [all[0].id], marketplace: "n11", listed: false });
    expect((await call("GET", "/products?channel=n11")).body).toHaveLength(0);
  });

  it("kâr raporu kanala göre süzülür, genel giderler kanal kârına karışmaz; gün, hafta ve ay toplamları tutar", async () => {
    await call("POST", "/sales", { items: [{ rate_code: "CEYREK", qty: 1 }], payments: [{ method: "card" }] });
    await order("trendyol", "T-1");
    await call("POST", "/expenses", { category: "Kira", amount_try: 1_000, method: "transfer", expense_date: today() });
    const get = async (q: string) => (await call("GET", `/reports/profit?from=${today()}&to=${today()}${q}`)).body;
    const all = await get("");
    const t = await get("&channel=trendyol");
    const s = await get("&channel=store");
    expect(t.revenue).toBe(1_000_000);
    expect(t.gross + s.gross).toBe(all.gross);
    expect([t.expenses, all.expenses]).toEqual([0, 1_000]);
    for (const g of ["day", "week", "month"]) {
      const r = await get(`&group=${g}`);
      expect(r.periods).toHaveLength(1);
      expect(r.periods[0].net).toBe(all.net);
    }
    db.prepare("UPDATE sales SET created_at='2026-12-27 12:00:00'").run(); // pazar
    expect((await call("GET", "/reports/profit?from=2026-12-01&to=2026-12-31&channel=store&group=week")).body.periods[0].period).toBe("2026-12-21");
  });
});

describe("pazaryeri kesintileri, vade ve müşteri", () => {
  it("bütün kesintiler hakedişten düşer; stopaj kârdan düşmez", async () => {
    await call("PUT", "/marketplaces/hepsiburada", { commission_permille: 100, shipping_try: 5_000, service_try: 1_000, collection_permille: 8, withholding_permille: 10 });
    const o = await order("hepsiburada", "H-1");
    expect(o.body.net_try).toBe(1_000_000 - 100_000 - 5_000 - 1_000 - 8_000 - 10_000);
    const [row] = (await call("GET", "/marketplaces/hepsiburada")).body.orders;
    expect(row.net_try).toBe(876_000);
    expect(row.deduction_try).toBe(124_000);
    const r = (await call("GET", `/reports/profit?from=${today()}&to=${today()}`)).body;
    expect(r.fees).toBe(114_000);
    expect(row.profit_try).toBe(r.gross);
    const d = (await call("GET", `/dashboard/sales?from=${today()}&to=${today()}`)).body;
    expect(d.profit_try).toBe(r.gross);
  });

  it("ödeme planı ayrı kaydedilince kesintiler korunur", async () => {
    await call("PUT", "/marketplaces/n11", { commission_permille: 50, service_try: 700 });
    await call("PUT", "/marketplaces/n11", { payout_days: 3, payout_business: true });
    const n11 = (await call("GET", "/marketplaces")).body.find((m: { code: string }) => m.code === "n11");
    expect(n11).toMatchObject({ commission_permille: 50, service_try: 700, payout_days: 3, payout_business: 1 });
  });

  it("iş günü vadesi hafta sonunu ve resmî tatili atlar", async () => {
    expect(addDays("2026-12-24", 7, true)).toBe("2027-01-05");
    expect(addDays("2026-12-24", 7, false)).toBe("2026-12-31");
    const { id } = (await order("trendyol", "T-7")).body;
    await call("PATCH", `/marketplace-orders/${id}`, { status: "delivered", delivered_at: "2026-12-07" });
    expect((await call("GET", "/settlements")).body.rows[0].due_date).toBe("2026-12-16");
  });

  it("alıcı müşteri olur, aynı numarayla ikinci sipariş sayısını artırır", async () => {
    const buyer = { external_id: "TY-55", name: "Deniz Alıcı", city: "İzmir" };
    await order("trendyol", "T-1", { buyer });
    await order("trendyol", "T-2", { buyer: { ...buyer, phone: "05550000000" } });
    const list = (await call("GET", "/customers?channel=trendyol")).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Deniz Alıcı", phone: "05550000000", sale_count: 2, external_id: "TY-55" });
    expect((await call("GET", "/customers?channel=store&q=Deniz")).body).toHaveLength(0);
    // Kaydedilemeyen sipariş geride müşteri bırakmaz
    expect((await order("trendyol", "T-3", { price_try: 40_000_000, buyer: { external_id: "TY-99", name: "Eşik Üstü" } })).status).toBe(422);
    expect((await call("GET", "/customers?channel=trendyol")).body).toHaveLength(1);
  });
});

describe("modüller", () => {
  it("kapalı modülün işlemleri engellenir", async () => {
    await call("PUT", "/settings", { module_marketplace: "0", module_invoice: "0", module_retail: "0" });
    expect((await call("GET", "/auth/me")).body.modules).toEqual({ retail: false, marketplace: false, invoice: false });
    expect((await call("GET", "/marketplaces")).status).toBe(403);
    expect((await call("GET", "/invoices")).status).toBe(403);
    expect((await call("POST", "/sales", { items: [{ rate_code: "CEYREK" }], payments: [{ method: "card" }] })).status).toBe(403);
    expect((await call("GET", "/sales")).status).toBe(200);
  });
});

describe("fatura onayı", () => {
  const RANGE = { orderStatusId: 1, startDateTime: "01.01.2000 00:00:00", endDateTime: "31.12.2099 23:59:59" };
  let token: string;
  const pulled = async () => (await app.inject({ method: "POST", url: "/api/orders", payload: RANGE, headers: { token } })).json().Orders as { OrderId: number; BillingName: string; SSNTCNo?: string }[];
  const sell = async (method: string) => (await call("POST", "/sales", { items: [{ rate_code: "CEYREK" }], payments: [{ method }] })).body.id as number;

  it("ödeme onaylanmadan fatura kesilmez; onaylanan taslak ve pazaryeri satışı BirFatura'ya gider", async () => {
    const sale = await sell("transfer");
    expect((await call("POST", "/invoices", { sale_id: sale, buyer_name: "Ayşe Yılmaz" })).status).toBe(409);
    expect((await call("POST", `/sales/${sale}/confirm-payment`, {}, cashier)).status).toBe(403);
    expect((await call("POST", `/sales/${sale}/confirm-payment`, {})).status).toBe(200);
    const f = await call("POST", "/invoices", { sale_id: sale, buyer_name: "Ayşe Yılmaz", buyer_tax_no: "10000000146" });
    expect(f.status).toBe(200);
    expect((await call("POST", `/invoices/${f.body.id}/approve`, {})).status).toBe(409); // BirFatura bağlı değil

    token = (await call("POST", "/birfatura/token", {})).body.token;
    await call("PUT", "/birfatura", { enabled: true, include_marketplaces: true, start_date: "2000-01-01", city: "İstanbul", town: "Fatih", phone: "02120000000" });
    await sell("card");
    expect(await pulled()).toHaveLength(0);
    await order("trendyol", "T-1");
    expect(await pulled()).toHaveLength(1);

    expect((await call("POST", `/invoices/${f.body.id}/approve`, {})).status).toBe(200);
    const mine = (await pulled()).find((o) => o.OrderId === sale)!;
    expect(mine).toMatchObject({ BillingName: "Ayşe Yılmaz", SSNTCNo: "10000000146" });
    await app.inject({ method: "POST", url: "/api/invoiceLinkUpdate", payload: { orderId: sale, faturaUrl: "https://ornek.com/f.pdf", faturaNo: "ABC2026000000009" }, headers: { token } });
    expect((await call("GET", `/invoices/${f.body.id}`)).body.invoice).toMatchObject({ status: "sent", official_no: "ABC2026000000009" });
    expect((await pulled()).some((o) => o.OrderId === sale)).toBe(false);
  });
});
