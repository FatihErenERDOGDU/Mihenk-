import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../db.js";
import { addDays, HttpError, requireModule } from "../domain.js";
import { COST_TRY, FEES, insertSale, quoteSale, saleSchema } from "./sales.js";

export const MARKETPLACES = ["trendyol", "hepsiburada", "n11", "pazarama", "amazon", "idefix"] as const;
const codeSchema = z.enum(MARKETPLACES, { message: "Pazaryeri bulunamadı" });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih geçersiz");

interface Account {
  shop_name: string | null;
  seller_id: string | null;
  commission_permille: number;
  shipping_try: number;
  service_try: number;
  collection_permille: number;
  withholding_permille: number;
  payout_days: number;
  payout_business: number;
}
const FIELDS = "shop_name,seller_id,commission_permille,shipping_try,service_try,collection_permille,withholding_permille,payout_days,payout_business";
const kurus = z.number().int().nonnegative();

/** Hesaba geçecek tutar: satış - bütün kesintiler (stopaj dahil) */
const NET = `(s.total_try - ${FEES} - m.withholding_try)`;
const ROWS = `SELECT m.*, s.total_try, s.status AS sale_status, s.created_at, c.name AS customer_name, ${NET} AS net_try,
    s.total_try - ${COST_TRY} - ${FEES} AS profit_try, ${FEES} + m.withholding_try AS deduction_try,
    (SELECT group_concat(description, ', ') FROM sale_items WHERE sale_id=s.id) AS items
  FROM marketplace_orders m JOIN sales s ON s.id=m.sale_id LEFT JOIN customers c ON c.id=s.customer_id`;
const TODAY = "date('now','localtime')";

/** Pazaryeri siparişleri ve hakediş takibi. Siparişler elle girilir; pazaryeri API bağlantısı yoktur. */
export async function marketplaceRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);
  app.addHook("preHandler", async (req) => requireModule(db, req.user.sid, "marketplace"));

  const codeOf = (req: FastifyRequest) => codeSchema.parse((req.params as { code: string }).code);
  const accountOf = (sid: number, code: string): Account =>
    (db.prepare(`SELECT ${FIELDS} FROM marketplace_accounts WHERE store_id=? AND code=?`).get(sid, code) as Account | undefined) ?? {
      shop_name: null, seller_id: null, commission_permille: 0, shipping_try: 0, service_try: 0, collection_permille: 0, withholding_permille: 0,
      // Trendyol teslimden 7 iş günü sonra öder; diğerlerinin vadesi elle girilir
      payout_days: code === "trendyol" ? 7 : 0, payout_business: Number(code === "trendyol"),
    };

  /** Bütün pazaryerlerinin ayarları: entegrasyon listesi ve ödeme planı */
  app.get("/marketplaces", async (req) => MARKETPLACES.map((code) => ({ code, ...accountOf(req.user.sid, code) })));

  app.get("/marketplaces/:code", async (req) => {
    const code = codeOf(req);
    const sid = req.user.sid;
    return {
      account: accountOf(sid, code),
      summary: db
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(SUM(s.total_try),0) AS gross_try, COALESCE(SUM(${FEES} + m.withholding_try),0) AS cost_try,
                  COALESCE(SUM(CASE WHEN m.paid_at IS NULL THEN ${NET} END),0) AS pending_try
           FROM marketplace_orders m JOIN sales s ON s.id=m.sale_id WHERE m.store_id=? AND m.marketplace=? AND s.status='completed'`,
        )
        .get(sid, code),
      orders: db.prepare(`${ROWS} WHERE m.store_id=? AND m.marketplace=? ORDER BY m.id DESC LIMIT 300`).all(sid, code),
    };
  });

  app.put("/marketplaces/:code", async (req) => {
    requireRole(req, "owner", "manager");
    const code = codeOf(req);
    const rate = z.number().int().min(0).max(900);
    const sent = z
      .object({
        shop_name: z.string().nullable(),
        seller_id: z.string().nullable(),
        commission_permille: rate,
        shipping_try: kurus,
        service_try: kurus,
        collection_permille: rate,
        withholding_permille: rate,
        payout_days: z.number().int().min(0).max(120),
        payout_business: z.boolean().transform(Number),
      })
      .partial()
      .parse(req.body);
    // Gönderilmeyen alanlar olduğu gibi kalır (ödeme planı ve kesintiler ayrı ekranlardan kaydedilir)
    const b = { ...accountOf(req.user.sid, code), ...sent };
    if (b.commission_permille + b.collection_permille + b.withholding_permille > 900) throw new HttpError(400, "Kesinti oranlarının toplamı çok yüksek.");
    db.prepare(
      `INSERT INTO marketplace_accounts (store_id,code,${FIELDS}) VALUES (@sid,@code,${FIELDS.split(",").map((f) => `@${f}`)})
       ON CONFLICT(store_id,code) DO UPDATE SET ${FIELDS.split(",").map((f) => `${f}=excluded.${f}`)}`,
    ).run({ sid: req.user.sid, code, ...b });
    audit(db, req.user.sid, req.user.uid, "marketplace.settings", "marketplace", undefined, { code, ...sent });
    return { ok: true };
  });

  function buyerId(sid: number, code: string, b: { external_id?: string | null; name: string; phone?: string | null; city?: string | null }): number {
    // Numara yoksa ancak aynı pazaryerindeki aynı ad ve telefon aynı kişi sayılır
    const found = (
      b.external_id
        ? db.prepare("SELECT id FROM customers WHERE store_id=? AND channel=? AND external_id=?").get(sid, code, b.external_id)
        : db.prepare("SELECT id FROM customers WHERE store_id=? AND channel=? AND external_id IS NULL AND name=? AND phone IS ?").get(sid, code, b.name, b.phone || null)
    ) as { id: number } | undefined;
    if (found) {
      db.prepare("UPDATE customers SET name=?, phone=COALESCE(?,phone), city=COALESCE(?,city) WHERE id=?").run(b.name, b.phone || null, b.city || null, found.id);
      return found.id;
    }
    return Number(
      db.prepare("INSERT INTO customers (store_id,kind,name,phone,city,channel,external_id) VALUES (?,'person',?,?,?,?,?)").run(sid, b.name, b.phone || null, b.city || null, code, b.external_id || null).lastInsertRowid,
    );
  }

  /** Siparişi satış olarak işler: ürün stoktan düşer, hakediş beklemeye alınır. */
  app.post("/marketplaces/:code/orders", async (req) => {
    const code = codeOf(req);
    const b = z
      .object({
        order_no: z.string().trim().min(3, "Sipariş numarası girin"),
        product_id: z.number().int(),
        price_try: z.number().int().positive("Satış tutarı girin"),
        customer_id: z.number().int().nullable().optional(),
        // Alıcı müşteri listesine pazaryerindeki numarasıyla kaydolur; aynı numara gelince sipariş sayısı artar
        buyer: z.object({ external_id: z.string().trim().max(60).nullable().optional(), name: z.string().trim().min(2, "Alıcı adını girin"), phone: z.string().trim().nullable().optional(), city: z.string().trim().nullable().optional() }).nullable().optional(),
        commission_try: kurus.optional(),
        shipping_try: kurus.optional(),
        service_try: kurus.optional(),
        collection_try: kurus.optional(),
        withholding_try: kurus.optional(),
        accept_warnings: z.boolean().default(false),
      })
      .parse(req.body);
    const sid = req.user.sid;
    if (db.prepare("SELECT 1 FROM marketplace_orders WHERE store_id=? AND marketplace=? AND order_no=?").get(sid, code, b.order_no)) throw new HttpError(409, "Bu sipariş numarası zaten kayıtlı.");
    const acc = accountOf(sid, code);
    const part = (permille: number) => Math.round((b.price_try * permille) / 1000);
    const fees = {
      commission: b.commission_try ?? part(acc.commission_permille),
      shipping: b.shipping_try ?? acc.shipping_try,
      service: b.service_try ?? acc.service_try,
      collection: b.collection_try ?? part(acc.collection_permille),
      withholding: b.withholding_try ?? part(acc.withholding_permille),
    };
    const deduction = Object.values(fees).reduce((a, f) => a + f, 0);
    if (deduction > b.price_try) throw new HttpError(400, "Kesintiler satış tutarını aşamaz.");
    // Müşteri kaydı da işlemin içinde: satış engellenirse müşteri de eklenmez
    const id = db.transaction(() => {
      const customerId = b.customer_id ?? (b.buyer ? buyerId(sid, code, b.buyer) : null);
      // Tutarı pazaryeri bankaya aktardığı için ödeme havale olarak kaydedilir; kasaya girmez.
      const input = saleSchema.parse({
        customer_id: customerId,
        items: [{ product_id: b.product_id, price_try: b.price_try }],
        payments: [{ method: "transfer", amount_try: b.price_try, reference: `${code} ${b.order_no}` }],
        accept_warnings: b.accept_warnings,
      });
      const q = quoteSale(db, req, input);
      const blocks = q.issues.filter((i) => i.level === "block");
      if (blocks.length) throw new HttpError(422, blocks.map((i) => i.message).join(" "), q.issues);
      if (q.issues.length && !b.accept_warnings) throw new HttpError(428, q.issues.map((i) => i.message).join(" "), q.issues);
      const saleId = insertSale(db, req, input, q, code);
      return Number(
        db
          .prepare("INSERT INTO marketplace_orders (store_id,sale_id,marketplace,order_no,commission_try,shipping_try,service_try,collection_try,withholding_try) VALUES (?,?,?,?,?,?,?,?,?)")
          .run(sid, saleId, code, b.order_no, fees.commission, fees.shipping, fees.service, fees.collection, fees.withholding).lastInsertRowid,
      );
    })();
    audit(db, sid, req.user.uid, "marketplace.order", "marketplace_order", id, { code, order_no: b.order_no });
    return { id, net_try: b.price_try - deduction };
  });

  app.patch("/marketplace-orders/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z
      .object({
        status: z.enum(["new", "shipped", "delivered"]).optional(),
        delivered_at: day.optional(),
        due_date: day.optional(),
        paid: z.boolean().optional(),
      })
      .parse(req.body);
    const o = db
      .prepare("SELECT m.*, s.status AS sale_status, s.total_try FROM marketplace_orders m JOIN sales s ON s.id=m.sale_id WHERE m.id=? AND m.store_id=?")
      .get(id, req.user.sid) as
      | { marketplace: string; sale_status: string; total_try: number; status: string; delivered_at: string | null; due_date: string | null; paid_at: string | null }
      | undefined;
    if (!o) throw new HttpError(404, "Sipariş bulunamadı.");
    if (o.sale_status !== "completed") throw new HttpError(409, "İptal edilmiş sipariş değiştirilemez.");
    if (b.paid !== undefined) requireRole(req, "owner", "manager");

    const n = { ...o, status: b.status ?? o.status };
    if (n.status !== "delivered") {
      n.delivered_at = null;
      n.due_date = null;
    } else if (b.delivered_at || !o.delivered_at) {
      // Tahmini ödeme günü = teslim tarihi + pazaryerinin vadesi
      const acc = accountOf(req.user.sid, o.marketplace);
      n.delivered_at = b.delivered_at ?? (db.prepare(`SELECT ${TODAY} AS d`).get() as { d: string }).d;
      n.due_date = addDays(n.delivered_at, acc.payout_days, !!acc.payout_business);
    }
    if (b.due_date && n.status === "delivered") n.due_date = b.due_date;
    if (b.paid && n.status !== "delivered") throw new HttpError(409, "Teslim edilmemiş siparişin hakedişi ödendi işaretlenemez.");
    if (o.paid_at && b.paid !== false && n.status !== "delivered") throw new HttpError(409, "Hakedişi ödenmiş sipariş geri alınamaz; önce ödendi işaretini kaldırın.");
    const paidAt = b.paid === undefined ? o.paid_at : b.paid ? (db.prepare(`SELECT ${TODAY} AS d`).get() as { d: string }).d : null;
    db.prepare("UPDATE marketplace_orders SET status=?, delivered_at=?, due_date=?, paid_at=? WHERE id=?").run(
      n.status, n.delivered_at, n.due_date, paidAt, id,
    );
    audit(db, req.user.sid, req.user.uid, "marketplace.order_update", "marketplace_order", id, b);
    return { ok: true };
  });

  /* ---------- Hakediş takibi ---------- */
  app.get("/settlements", async (req) => {
    const q = z.object({ marketplace: z.union([codeSchema, z.literal("")]).default(""), state: z.enum(["", "pending", "today", "overdue", "paid"]).default("") }).parse(req.query);
    const sid = req.user.sid;
    const BASE = "WHERE m.store_id=? AND s.status='completed'";
    const FROM = "FROM marketplace_orders m JOIN sales s ON s.id=m.sale_id";
    const STATE = {
      "": "",
      pending: " AND m.paid_at IS NULL",
      today: ` AND m.paid_at IS NULL AND m.due_date=${TODAY}`,
      overdue: ` AND m.paid_at IS NULL AND m.due_date<${TODAY}`,
      paid: " AND m.paid_at IS NOT NULL",
    };
    const sum = (state: keyof typeof STATE) => (db.prepare(`SELECT COALESCE(SUM(${NET}),0) AS t ${FROM} ${BASE}${STATE[state]}`).get(sid) as { t: number }).t;
    return {
      summary: { pending: sum("pending"), today: sum("today"), overdue: sum("overdue"), paid: sum("paid") },
      calendar: db
        .prepare(
          `SELECT m.due_date, m.marketplace, COUNT(*) AS count, SUM(${NET}) AS net_try ${FROM} ${BASE} AND m.paid_at IS NULL AND m.due_date>=${TODAY}
           GROUP BY m.due_date, m.marketplace ORDER BY m.due_date`,
        )
        .all(sid),
      rows: db
        .prepare(`${ROWS} ${BASE}${STATE[q.state]} AND (?='' OR m.marketplace=?) ORDER BY m.paid_at IS NOT NULL, m.due_date IS NULL, m.due_date, m.id DESC LIMIT 500`)
        .all(sid, q.marketplace, q.marketplace),
    };
  });
}
