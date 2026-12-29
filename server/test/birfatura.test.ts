import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { openDb, type DB } from "../src/db.js";
import { parseDate, splitItems } from "../src/routes/birfatura.js";
import { invoiceAmounts } from "../src/routes/invoices.js";
import { seed } from "../src/seed.js";

let app: FastifyInstance;
let db: DB;
let owner: string;
let token: string;
const CONFIG = { enabled: true, include_marketplaces: false, require_approval: false, start_date: "2000-01-01", city: "İstanbul", town: "Fatih", phone: "02120000000" };
const RANGE = { orderStatusId: 1, startDateTime: "01.01.2000 00:00:00", endDateTime: "31.12.2099 23:59:59" };

async function call(method: string, url: string, payload?: unknown, auth = owner) {
  const r = await app.inject({ method: method as "GET", url: `/api${url}`, payload: payload as object, headers: { authorization: `Bearer ${auth}` } });
  return { status: r.statusCode, body: r.json() };
}
/** BirFatura'nın attığı istek */
async function bf(path: string, payload?: unknown, t = token) {
  const r = await app.inject({ method: "POST", url: `/api/${path}`, payload: payload as object, headers: { token: t } });
  return { status: r.statusCode, body: r.json() };
}
const login = async (email: string) => (await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "demo1234" } })).json().token as string;
const product = async (q: string) => (await call("GET", `/products?q=${encodeURIComponent(q)}`)).body[0];
async function sell(body: Record<string, unknown> = {}) {
  const r = await call("POST", "/sales", { items: [{ product_id: (await product("Alyans")).id }], payments: [{ method: "card" }], ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: number; total_try: number };
}
const orders = async () => (await bf("orders", RANGE)).body.Orders;
const kurus = (n: number) => Math.round(n * 100);

beforeEach(async () => {
  db = openDb(":memory:");
  seed(db, { withSales: false });
  app = await buildApp(db, { jwtSecret: "test-secret-test-secret-test-secret-123" });
  owner = await login("demo@mihenk.app");
  token = (await call("POST", "/birfatura/token", {})).body.token;
  expect((await call("PUT", "/birfatura", CONFIG)).status).toBe(200);
});

describe("yetki", () => {
  it("token yoksa, yanlışsa, yenilenmişse ya da bağlantı kapalıysa veri vermez", async () => {
    expect(token).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    for (const path of ["orderStatus", "paymentMethods", "orders", "invoiceLinkUpdate", "orderCargoUpdate"]) {
      expect((await app.inject({ method: "POST", url: `/api/${path}` })).statusCode).toBe(401);
      expect((await bf(path, {}, "yanlis")).status).toBe(401);
    }
    const old = token;
    token = (await call("POST", "/birfatura/token", {})).body.token;
    expect((await bf("orderStatus", {}, old)).status).toBe(401);
    expect((await bf("orderStatus")).status).toBe(200);
    await call("PUT", "/birfatura", { ...CONFIG, enabled: false });
    expect((await bf("orders", RANGE)).status).toBe(403);
  });

  it("ayarları yalnızca mağaza sahibi görür; token sonradan okunamaz", async () => {
    const cashier = await login("kasa@mihenk.app");
    expect((await call("GET", "/birfatura", undefined, cashier)).status).toBe(403);
    expect((await call("POST", "/birfatura/token", {}, cashier)).status).toBe(403);
    const c = (await call("GET", "/birfatura")).body;
    expect(c.has_token).toBe(true);
    expect(JSON.stringify(c)).not.toContain(token);
    expect(c.token_hash).toBeUndefined();
    expect((await call("PUT", "/birfatura", { ...CONFIG, phone: null })).status).toBe(400);
  });
});

describe("zorunlu servisler", () => {
  it("gövdesiz JSON isteğinde durum ve ödeme listelerini döner", async () => {
    const r = await app.inject({ method: "POST", url: "/api/orderStatus", headers: { token, "content-type": "application/json" }, payload: "" });
    expect(r.json()).toEqual({ OrderStatus: [{ Id: 1, Value: "Faturalanacak" }, { Id: 2, Value: "Kargolandı" }] });
    expect((await bf("paymentMethods")).body.PaymentMethods).toHaveLength(7);
  });

  it("sipariş zorunlu alanların tümünü dolu gönderir, altına KDV hesaplamaz", async () => {
    const s = await sell();
    const [o] = await orders();
    for (const k of ["OrderId", "OrderCode", "OrderDate", "BillingName", "BillingAddress", "BillingTown", "BillingCity", "BillingMobilePhone", "ShippingName", "ShippingAddress", "ShippingTown", "ShippingCity", "PaymentTypeId", "Currency", "TotalPaidTaxExcluding", "TotalPaidTaxIncluding", "ProductsTotalTaxExcluding", "ProductsTotalTaxIncluding", "OrderDetails"])
      expect(o[k] ?? "", k).not.toBe("");
    for (const d of o.OrderDetails)
      for (const k of ["ProductId", "ProductCode", "ProductName", "ProductQuantityType", "ProductQuantity", "VatRate", "ProductUnitPriceTaxExcluding", "ProductUnitPriceTaxIncluding"]) expect(d[k] ?? "", k).not.toBe("");
    expect(o).toMatchObject({ OrderId: s.id, BillingName: "Nihai Tüketici", SSNTCNo: "11111111111", PaymentTypeId: 2, Currency: "TRY", TotalPaidTaxIncluding: s.total_try / 100 });
    expect(o.OrderDate).toMatch(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/);

    const inv = await call("POST", "/invoices", { sale_id: s.id, buyer_name: "Deneme" });
    const { invoice } = (await call("GET", `/invoices/${inv.body.id}`)).body;
    const [gold, labor] = o.OrderDetails;
    expect(gold).toMatchObject({ VatRate: 0, ProductUnitPriceTaxExcluding: invoice.gold_try / 100, ProductUnitPriceTaxIncluding: invoice.gold_try / 100 });
    expect(labor).toMatchObject({ VatRate: 20, ProductUnitPriceTaxExcluding: invoice.base_try / 100 });
    expect(kurus(o.TotalPaidTaxIncluding - o.TotalPaidTaxExcluding)).toBe(invoice.vat_try);
    expect(new Set(o.OrderDetails.map((d: any) => d.ProductId)).size).toBe(2);
  });

  it("çok kalemli, indirimli, parçalı ödemeli satışta satırlar toplamı tutar", async () => {
    const c = (await call("GET", "/customers?q=Ay%C5%9Fe")).body[0];
    await call("PUT", `/customers/${c.id}`, { town: "Kadıköy", tax_office: "Kadıköy" });
    const s = await sell({
      customer_id: c.id,
      items: [{ product_id: (await product("Alyans")).id }, { rate_code: "CEYREK", qty: 3 }, { product_id: (await product("Harf")).id }],
      discount_try: 12_345,
      payments: [{ method: "card", amount_try: 1_000_000 }, { method: "transfer" }],
    });
    const [o] = await orders();
    const sum = (k: string) => kurus(o.OrderDetails.reduce((a: number, d: any) => a + d[k] * d.ProductQuantity, 0));
    expect(sum("ProductUnitPriceTaxIncluding")).toBe(s.total_try);
    expect(sum("ProductUnitPriceTaxExcluding")).toBe(kurus(o.TotalPaidTaxExcluding));
    expect(o).toMatchObject({ PaymentTypeId: 7, BillingTown: "Kadıköy", SSNTCNo: "10000000146", CustomerId: c.id });
    expect(o.OrderDetails.filter((d: any) => d.ProductQuantity === 3)).toHaveLength(2);
  });

  it("yalnızca faturalanacak satışları döner", async () => {
    const [a, b, c, d] = [await sell(), await sell(), await sell(), await sell()];
    await call("POST", `/sales/${a.id}/cancel`, { reason: "vazgeçti" });
    await call("POST", "/invoices", { sale_id: b.id, buyer_name: "Elle Kesilen" });
    db.prepare("UPDATE sales SET channel='trendyol' WHERE id=?").run(c.id);
    expect((await orders()).map((o: any) => o.OrderId)).toEqual([d.id]);
    expect((await bf("orders", { ...RANGE, orderStatusId: 2 })).body.Orders).toEqual([]);
    expect((await bf("orders", { ...RANGE, orderStatusId: 99 })).body.Orders).toEqual([]);
    expect((await bf("orders", { ...RANGE, endDateTime: "02.01.2000 00:00:00" })).body.Orders).toEqual([]);
    await call("PUT", "/birfatura", { ...CONFIG, include_marketplaces: true });
    expect((await orders()).map((o: any) => o.OrderId)).toEqual([c.id, d.id]);
    await call("PUT", "/birfatura", { ...CONFIG, start_date: "2099-01-01" });
    expect(await orders()).toEqual([]);
    expect((await bf("orders", { ...RANGE, startDateTime: "2026-01-01" })).status).toBe(400);
  });

  it("başka mağazanın satışına erişilemez", async () => {
    const s = await sell();
    db.prepare("INSERT INTO stores (id,name) VALUES (2,'Diğer')").run();
    db.prepare("UPDATE birfatura SET store_id=2").run();
    expect(await orders()).toEqual([]);
    expect((await bf("invoiceLinkUpdate", { orderId: s.id, faturaUrl: "https://x.test/a.pdf" })).status).toBe(404);
  });
});

describe("geri bildirimler", () => {
  const link = (orderId: number, extra = {}) => bf("invoiceLinkUpdate", { orderId, faturaUrl: "https://uygulama.birfatura.com/dosyagetir?tur=1&guid=a.pdf", faturaNo: "ARS2026000000001", faturaTarihi: "16.07.2026 14:27:09", ...extra });
  const invoices = async () => (await call("GET", "/invoices")).body.invoices;

  it("fatura bir kez işlenir, satış listeden çıkar ve iptali engellenir", async () => {
    const s = await sell();
    expect((await link(s.id, { faturaNo: undefined })).body).toEqual({ Success: true, Message: "Fatura bağlantısı güncellendi." });
    await link(s.id);
    await link(s.id);
    const list = await invoices();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ official_no: "ARS2026000000001", issued_at: "2026-07-16 14:27:09", status: "sent", source: "birfatura", total_try: s.total_try });
    expect(await orders()).toEqual([]);
    expect((await call("POST", `/sales/${s.id}/cancel`, { reason: "vazgeçti" })).status).toBe(409);
  });

  it("yeni numara eski BirFatura kaydının yerine geçer; elle işlenen numara ezilmez", async () => {
    const s = await sell();
    await link(s.id);
    await link(s.id, { faturaNo: "ARS2026000000002" });
    expect((await invoices()).map((i: any) => [i.official_no, i.status])).toEqual([["ARS2026000000002", "sent"], ["ARS2026000000001", "cancelled"]]);

    const m = await sell();
    const f = await call("POST", "/invoices", { sale_id: m.id, buyer_name: "Elle" });
    await call("POST", `/invoices/${f.body.id}/issue`, { official_no: "ABC2026000000009" });
    expect((await link(m.id, { faturaNo: "ARS2026000000003" })).status).toBe(409);
  });

  it("https olmayan bağlantı reddedilir", async () => {
    const s = await sell();
    for (const faturaUrl of ["javascript:alert(1)", "http://x.test/a.pdf", ""]) expect((await link(s.id, { faturaUrl })).status).toBe(400);
  });

  it("çekildikten sonra iptal edilen satışa kesilen fatura kaybolmaz", async () => {
    const s = await sell();
    await orders();
    expect((await call("POST", `/sales/${s.id}/cancel`, { reason: "vazgeçti" })).body.in_birfatura).toBe(true);
    expect((await link(s.id)).status).toBe(200);
    expect((await invoices())[0]).toMatchObject({ sale_status: "cancelled", status: "sent" });
  });

  it("kargo bilgisi satışa işlenir", async () => {
    const s = await sell();
    const cargo = { orderId: s.id, orderStatusId: 2, cargoTrackingCode: "AT27NN805", cargoCompany: "Aras", cargoTrackingCodeUrl: "https://kargo.test/AT27NN805" };
    expect((await bf("orderCargoUpdate", cargo)).body.Success).toBe(true);
    expect((await bf("orderCargoUpdate", cargo)).status).toBe(200);
    expect((await call("GET", `/sales/${s.id}`)).body.sale).toMatchObject({ cargo_code: "AT27NN805", cargo_company: "Aras" });
    expect((await bf("orders", { ...RANGE, orderStatusId: 2 })).body.Orders).toHaveLength(1);
  });
});

describe("hesap", () => {
  it("tarihi doğrular", () => {
    expect(parseDate("16.07.2026 14:27:09")).toBe("2026-07-16 14:27:09");
    expect(parseDate("31.02.2026 00:00:00")).toBeNull();
    expect(parseDate("16.07.2026")).toBeNull();
  });

  it("her indirimde satır payları fatura toplamına eşit ve eksi değil", () => {
    const items = [{ price_try: 10_001, gold_try: 9_000 }, { price_try: 33_333, gold_try: 30_001 }, { price_try: 5_000, gold_try: 5_500 }];
    for (let discount = 0; discount < 48_000; discount += 7) {
      const t = invoiceAmounts(48_334 - discount, 44_501, 20);
      const parts = splitItems(items, t);
      const sum = (k: "gold_try" | "margin_try" | "vat_try") => parts.reduce((a, p) => a + p[k], 0);
      expect([sum("gold_try"), sum("margin_try"), sum("vat_try")]).toEqual([t.gold_try, t.base_try + t.vat_try, t.vat_try]);
      expect(Math.min(...parts.flatMap((p) => [p.gold_try, p.margin_try, p.vat_try]))).toBeGreaterThanOrEqual(0);
    }
  });
});
