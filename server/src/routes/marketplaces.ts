import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../db.js";
import { HttpError } from "../domain.js";
import { COST_TRY, insertSale, quoteSale, saleSchema } from "./sales.js";

export const MARKETPLACES = ["trendyol", "hepsiburada", "n11", "pazarama", "amazon", "idefix"] as const;
const codeSchema = z.enum(MARKETPLACES, { message: "Pazaryeri bulunamadı" });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih geçersiz");

interface Account {
  shop_name: string | null;
  seller_id: string | null;
  commission_permille: number;
  shipping_try: number;
  payout_days: number;
}

const NET = "(s.total_try - m.commission_try - m.shipping_try)";
const ROWS = `SELECT m.*, s.total_try, s.status AS sale_status, s.created_at, c.name AS customer_name, ${NET} AS net_try,
    ${NET} - ${COST_TRY} AS profit_try,
    (SELECT group_concat(description, ', ') FROM sale_items WHERE sale_id=s.id) AS items
  FROM marketplace_orders m JOIN sales s ON s.id=m.sale_id LEFT JOIN customers c ON c.id=s.customer_id`;
const TODAY = "date('now','localtime')";

/** Pazaryeri siparişleri ve hakediş takibi. Siparişler elle girilir; pazaryeri API bağlantısı yoktur. */
export async function marketplaceRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  const codeOf = (req: FastifyRequest) => codeSchema.parse((req.params as { code: string }).code);
  const accountOf = (sid: number, code: string): Account =>
    (db.prepare("SELECT shop_name,seller_id,commission_permille,shipping_try,payout_days FROM marketplace_accounts WHERE store_id=? AND code=?").get(sid, code) as Account | undefined) ?? {
      shop_name: null, seller_id: null, commission_permille: 0, shipping_try: 0, payout_days: 0,
    };

  app.get("/marketplaces/:code", async (req) => {
    const code = codeOf(req);
    const sid = req.user.sid;
    return {
      account: accountOf(sid, code),
      summary: db
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(SUM(s.total_try),0) AS gross_try, COALESCE(SUM(m.commission_try + m.shipping_try),0) AS cost_try,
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
    const b = z
      .object({
        shop_name: z.string().nullable(),
        seller_id: z.string().nullable(),
        commission_permille: z.number().int().min(0).max(900),
        shipping_try: z.number().int().nonnegative(),
        payout_days: z.number().int().min(0).max(120),
      })
      .parse(req.body);
    db.prepare(
      `INSERT INTO marketplace_accounts (store_id,code,shop_name,seller_id,commission_permille,shipping_try,payout_days) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(store_id,code) DO UPDATE SET shop_name=excluded.shop_name, seller_id=excluded.seller_id,
         commission_permille=excluded.commission_permille, shipping_try=excluded.shipping_try, payout_days=excluded.payout_days`,
    ).run(req.user.sid, code, b.shop_name, b.seller_id, b.commission_permille, b.shipping_try, b.payout_days);
    audit(db, req.user.sid, req.user.uid, "marketplace.settings", "marketplace", undefined, { code, ...b });
    return { ok: true };
  });

  /** Siparişi satış olarak işler: ürün stoktan düşer, hakediş beklemeye alınır. */
  app.post("/marketplaces/:code/orders", async (req) => {
    const code = codeOf(req);
    const b = z
      .object({
        order_no: z.string().trim().min(3, "Sipariş numarası girin"),
        product_id: z.number().int(),
        price_try: z.number().int().positive("Satış tutarı girin"),
        customer_id: z.number().int().nullable().optional(),
        commission_try: z.number().int().nonnegative().optional(),
        shipping_try: z.number().int().nonnegative().optional(),
        accept_warnings: z.boolean().default(false),
      })
      .parse(req.body);
    const sid = req.user.sid;
    if (db.prepare("SELECT 1 FROM marketplace_orders WHERE store_id=? AND marketplace=? AND order_no=?").get(sid, code, b.order_no)) throw new HttpError(409, "Bu sipariş numarası zaten kayıtlı.");
    const acc = accountOf(sid, code);
    const commission = b.commission_try ?? Math.round((b.price_try * acc.commission_permille) / 1000);
    const shipping = b.shipping_try ?? acc.shipping_try;
    if (commission + shipping > b.price_try) throw new HttpError(400, "Komisyon ve kargo, satış tutarını aşamaz.");
    // Tutarı pazaryeri bankaya aktardığı için ödeme havale olarak kaydedilir; kasaya girmez.
    const input = saleSchema.parse({
      customer_id: b.customer_id ?? null,
      items: [{ product_id: b.product_id, price_try: b.price_try }],
      payments: [{ method: "transfer", amount_try: b.price_try, reference: `${code} ${b.order_no}` }],
      accept_warnings: b.accept_warnings,
    });
    const q = quoteSale(db, req, input);
    const blocks = q.issues.filter((i) => i.level === "block");
    if (blocks.length) throw new HttpError(422, blocks.map((i) => i.message).join(" "), q.issues);
    if (q.issues.length && !b.accept_warnings) throw new HttpError(428, q.issues.map((i) => i.message).join(" "), q.issues);
    const id = db.transaction(() => {
      const saleId = insertSale(db, req, input, q, code);
      return Number(
        db
          .prepare("INSERT INTO marketplace_orders (store_id,sale_id,marketplace,order_no,commission_try,shipping_try) VALUES (?,?,?,?,?,?)")
          .run(sid, saleId, code, b.order_no, commission, shipping).lastInsertRowid,
      );
    })();
    audit(db, sid, req.user.uid, "marketplace.order", "marketplace_order", id, { code, order_no: b.order_no });
    return { id, net_try: b.price_try - commission - shipping };
  });

  app.patch("/marketplace-orders/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z
      .object({
        status: z.enum(["new", "shipped", "delivered"]).optional(),
        delivered_at: day.optional(),
        due_date: day.optional(),
        commission_try: z.number().int().nonnegative().optional(),
        shipping_try: z.number().int().nonnegative().optional(),
        paid: z.boolean().optional(),
      })
      .parse(req.body);
    const o = db
      .prepare("SELECT m.*, s.status AS sale_status, s.total_try FROM marketplace_orders m JOIN sales s ON s.id=m.sale_id WHERE m.id=? AND m.store_id=?")
      .get(id, req.user.sid) as
      | { marketplace: string; sale_status: string; total_try: number; status: string; delivered_at: string | null; due_date: string | null; paid_at: string | null; commission_try: number; shipping_try: number }
      | undefined;
    if (!o) throw new HttpError(404, "Sipariş bulunamadı.");
    if (o.sale_status !== "completed") throw new HttpError(409, "İptal edilmiş sipariş değiştirilemez.");
    if (b.paid !== undefined || b.commission_try !== undefined || b.shipping_try !== undefined) requireRole(req, "owner", "manager");

    const n = { ...o, commission_try: b.commission_try ?? o.commission_try, shipping_try: b.shipping_try ?? o.shipping_try, status: b.status ?? o.status };
    if (n.commission_try + n.shipping_try > o.total_try) throw new HttpError(400, "Komisyon ve kargo, satış tutarını aşamaz.");
    if (n.status !== "delivered") {
      n.delivered_at = null;
      n.due_date = null;
    } else if (b.delivered_at || !o.delivered_at) {
      // Tahmini ödeme günü = teslim tarihi + pazaryerinin vadesi
      const r = db.prepare(`SELECT COALESCE(?, ${TODAY}) AS d, date(COALESCE(?, ${TODAY}), ?) AS due`).get(b.delivered_at ?? null, b.delivered_at ?? null, `+${accountOf(req.user.sid, o.marketplace).payout_days} day`) as { d: string; due: string };
      n.delivered_at = r.d;
      n.due_date = r.due;
    }
    if (b.due_date && n.status === "delivered") n.due_date = b.due_date;
    if (b.paid && n.status !== "delivered") throw new HttpError(409, "Teslim edilmemiş siparişin hakedişi ödendi işaretlenemez.");
    if (o.paid_at && b.paid !== false && n.status !== "delivered") throw new HttpError(409, "Hakedişi ödenmiş sipariş geri alınamaz; önce ödendi işaretini kaldırın.");
    const paidAt = b.paid === undefined ? o.paid_at : b.paid ? (db.prepare(`SELECT ${TODAY} AS d`).get() as { d: string }).d : null;
    db.prepare("UPDATE marketplace_orders SET status=?, delivered_at=?, due_date=?, commission_try=?, shipping_try=?, paid_at=? WHERE id=?").run(
      n.status, n.delivered_at, n.due_date, n.commission_try, n.shipping_try, paidAt, id,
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
