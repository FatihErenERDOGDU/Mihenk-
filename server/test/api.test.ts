import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import { seed } from "../src/seed.js";
import { checkCompliance, DEFAULT_SETTINGS, hasOf, tryOfHas } from "../src/domain.js";
import { validTcNo } from "../src/routes/customers.js";

let app: FastifyInstance;
let token: string;
const H = () => ({ authorization: `Bearer ${token}` });

async function call(method: string, url: string, payload?: unknown) {
  const r = await app.inject({ method: method as "GET", url, payload: payload as object, headers: H() });
  return { status: r.statusCode, body: r.json() };
}

beforeEach(async () => {
  const db = openDb(":memory:");
  seed(db, { withSales: false });
  app = await buildApp(db, { jwtSecret: "test-secret-test-secret-test-secret-123" });
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "demo@mihenk.app", password: "demo1234" } });
  token = r.json().token;
});

describe("hesaplama", () => {
  it("has ve TL hesabı tam sayı ile doğru", () => {
    expect(hasOf(15_200, 916)).toBe(13_923);
    expect(tryOfHas(13_923, 657_786)).toBe(9_158_354);
  });
  it("T.C. kimlik algoritması", () => {
    expect(validTcNo("10000000146")).toBe(true);
    expect(validTcNo("12345678901")).toBe(false);
  });
  it("MASAK ve nakit kuralları", () => {
    const s = DEFAULT_SETTINGS;
    expect(checkCompliance(s, { totalTry: 400_000_00, cashTry: 0, customer: null })[0].code).toBe("KYC_CUSTOMER_REQUIRED");
    expect(checkCompliance(s, { totalTry: 40_000_00, cashTry: 1_00, customer: null })[0].code).toBe("CASH_LIMIT");
    expect(checkCompliance(s, { totalTry: 20_000_00, cashTry: 20_000_00, customer: null })).toHaveLength(0);
  });
});

describe("API", () => {
  it("özet panosu ve stok özeti çalışır", async () => {
    for (const period of ["today", "week", "month", "all"]) {
      const d = await call("GET", `/api/dashboard?period=${period}`);
      expect(d.status).toBe(200);
    }
    expect((await call("GET", "/api/products/summary")).status).toBe(200);
    expect((await call("GET", "/api/vouchers/summary")).status).toBe(200);
  });

  it("giriş yapmadan erişim yok", async () => {
    const r = await app.inject({ method: "GET", url: "/api/products" });
    expect(r.statusCode).toBe(401);
  });

  it("barkodla ürün bulur ve satar, ürün stoktan düşer", async () => {
    const list = (await call("GET", "/api/products?q=Alyans")).body;
    const p = list[0];
    const byCode = await call("GET", `/api/products/barcode/${p.barcode}`);
    expect(byCode.body.id).toBe(p.id);
    const q = await call("POST", "/api/sales/quote", { items: [{ product_id: p.id }] });
    const total = q.body.total_try;
    const sale = await call("POST", "/api/sales", { items: [{ product_id: p.id }], payments: [{ method: "card", amount_try: total }] });
    expect(sale.status).toBe(200);
    const again = await call("POST", "/api/sales", { items: [{ product_id: p.id }], payments: [{ method: "card", amount_try: total }] });
    expect(again.status).toBe(409);
  });

  it("30.000 TL üstü nakit satışı engeller", async () => {
    const p = (await call("GET", "/api/products?q=Gelin")).body[0];
    const q = await call("POST", "/api/sales/quote", { items: [{ product_id: p.id }] });
    const r = await call("POST", "/api/sales", { items: [{ product_id: p.id }], payments: [{ method: "cash", amount_try: q.body.total_try }] });
    expect(r.status).toBe(422);
    expect(r.body.error).toContain("nakit");
  });

  it("370.000 TL üstü satışta kimlik tespiti ister", async () => {
    const items = Array.from({ length: 40 }, () => ({ rate_code: "CEYREK", qty: 1 }));
    const q = await call("POST", "/api/sales/quote", { items });
    expect(q.body.total_try).toBeGreaterThan(370_000_00);
    const r = await call("POST", "/api/sales", { items, payments: [{ method: "transfer", amount_try: q.body.total_try }] });
    expect(r.status).toBe(422);
    const customers = (await call("GET", "/api/customers?q=Ayşe")).body;
    const ok = await call("POST", "/api/sales", { customer_id: customers[0].id, items, payments: [{ method: "transfer", amount_try: q.body.total_try }] });
    expect(ok.status).toBe(200);
  });

  it("veresiye satış cariye işlenir, iptalde geri alınır", async () => {
    const c = (await call("GET", "/api/customers?q=Zeynep")).body[0];
    const p = (await call("GET", "/api/products?q=Küpe")).body[0];
    const q = await call("POST", "/api/sales/quote", { items: [{ product_id: p.id }] });
    const s = await call("POST", "/api/sales", { customer_id: c.id, items: [{ product_id: p.id }], payments: [{ method: "account", amount_try: q.body.total_try }] });
    let d = await call("GET", `/api/customers/${c.id}`);
    expect(d.body.balances.TRY).toBe(q.body.total_try);
    await call("POST", `/api/sales/${s.body.id}/cancel`, { reason: "müşteri vazgeçti" });
    d = await call("GET", `/api/customers/${c.id}`);
    expect(d.body.balances.TRY).toBe(0);
  });

  it("gider pusulası taslak → kesinleşir, hurda havuzuna geçer", async () => {
    const v = await call("POST", "/api/vouchers", {
      seller_name: "Test Satıcı",
      seller_address: "Deneme Mah. 1 Sk.",
      purchase_date: "2026-12-14",
      items: [{ kind: "Bilezik", milyem: 916, weight_mg: 10_000, unit_price_try: 600_000 }],
    });
    expect(v.body.total_try).toBe(6_000_000);
    const i = await call("POST", `/api/vouchers/${v.body.id}/issue`);
    expect(i.status).toBe(200);
    const s = await call("GET", "/api/products/summary");
    expect(s.body.scrap.has_mg).toBe(9_160);
  });

  it("birikim: TL yatırılır, grama çevrilir", async () => {
    const acc = (await call("GET", "/api/savings")).body[0];
    const r = await call("POST", `/api/savings/${acc.id}/deposit`, { amount_try: 665_000 });
    expect(r.body.weight_mg).toBe(1_000);
  });

  it("altın günü: sırası gelen kendine ödeme yapamaz", async () => {
    const g = (await call("GET", "/api/gold-days")).body[0];
    const d = (await call("GET", `/api/gold-days/${g.id}`)).body;
    const self = await call("POST", `/api/gold-days/${g.id}/pay`, { round: 1, member_id: d.rounds[0].receiver_member_id });
    expect(self.status).toBe(400);
    const ok = await call("POST", `/api/gold-days/${g.id}/pay`, { round: 1, member_id: d.members[1].id });
    expect(ok.status).toBe(200);
  });

  it("kasiyer kur değiştiremez", async () => {
    const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "kasa@mihenk.app", password: "demo1234" } });
    const res = await app.inject({ method: "PUT", url: "/api/rates/HAS", headers: { authorization: `Bearer ${r.json().token}` }, payload: { buy: 1, sell: 2 } });
    expect(res.statusCode).toBe(403);
  });

  it("HAS kuru değişince 22 ayar kuru türetilir", async () => {
    await call("PUT", "/api/rates/HAS", { buy: 700_000, sell: 710_000 });
    const rates = (await call("GET", "/api/rates")).body as { code: string; sell: number }[];
    expect(rates.find((r) => r.code === "A22")!.sell).toBe(650_360);
  });

  it("tamir: takip kodu ile herkese açık durum sorgusu", async () => {
    const c = (await call("GET", "/api/customers?q=Fatma")).body[0];
    const j = await call("POST", "/api/jobs", { customer_id: c.id, kind: "repair", title: "Yüzük daraltma" });
    const r = await app.inject({ method: "GET", url: `/api/public/jobs/${j.body.tracking_code}` });
    expect(r.json().status_text).toBe("Teslim alındı");
    expect(JSON.stringify(r.json())).not.toContain("Fatma");
  });
});
