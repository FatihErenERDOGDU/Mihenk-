import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit, type DB } from "../db.js";
import { checkCompliance, getRate, getSettings, hasOf, HttpError, mgOfTry, priceProduct, requireModule, tryOfHas } from "../domain.js";

const itemSchema = z.union([
  z.object({ product_id: z.number().int(), price_try: z.number().int().positive().optional() }),
  z.object({ rate_code: z.string(), qty: z.number().int().positive().default(1), price_try: z.number().int().positive().optional() }),
  // Barkodsuz satış: cins, milyem ve gramdan fiyatlanır, stoktan ürün düşmez
  z.object({
    description: z.string().trim().min(2, "Ürün cinsini yazın"),
    milyem: z.number().int().min(1).max(1000),
    weight_mg: z.number().int().positive("Gram girin"),
    labor_milyem: z.number().int().min(0).max(1000).default(0),
    price_try: z.number().int().positive().optional(),
  }),
]);

const paymentSchema = z.object({
  method: z.enum(["cash", "card", "transfer", "installment", "account", "gold"]),
  amount_try: z.number().int().nonnegative().optional(),
  installments: z.number().int().min(2).max(36).optional(),
  gold_weight_mg: z.number().int().positive().optional(),
  gold_milyem: z.number().int().min(1).max(1000).optional(),
  reference: z.string().optional(),
});

export const saleSchema = z.object({
  customer_id: z.number().int().nullable().optional(),
  items: z.array(itemSchema).min(1, "Sepet boş"),
  discount_try: z.number().int().nonnegative().default(0),
  payments: z.array(paymentSchema).default([]),
  note: z.string().optional(),
  accept_warnings: z.boolean().default(false),
});

type SaleInput = z.infer<typeof saleSchema>;

interface Line {
  product_id: number | null;
  rate_code: string | null;
  description: string;
  qty: number;
  milyem: number;
  weight_mg: number;
  labor_milyem: number;
  has_mg: number;
  cost_has_mg: number;
  price_try: number;
}

/** Sepeti fiyatlar, ödemeleri doğrular ve mevzuat kontrollerini çalıştırır. Kayıt yapmaz. */
export function quoteSale(db: DB, req: FastifyRequest, input: SaleInput) {
  const sid = req.user.sid;
  const hasRate = getRate(db, sid, "HAS");
  const lines: Line[] = [];
  const seen = new Set<number>();

  for (const it of input.items) {
    if ("product_id" in it) {
      if (seen.has(it.product_id)) throw new HttpError(400, "Aynı ürün sepette iki kez var.");
      seen.add(it.product_id);
      const p = db.prepare("SELECT * FROM products WHERE id=? AND store_id=?").get(it.product_id, sid) as
        | { id: number; name: string; status: string; pricing: "gram" | "piece"; rate_code: string | null; milyem: number; weight_mg: number; labor_milyem: number; cost_has_mg: number; barcode: string; active: number }
        | undefined;
      if (!p) throw new HttpError(404, `Ürün bulunamadı (#${it.product_id}).`);
      if (!p.active) throw new HttpError(409, `${p.name} (${p.barcode}) pasif; satmak için önce aktife alın.`);
      if (p.status !== "in_stock") throw new HttpError(409, `${p.name} (${p.barcode}) stokta değil.`);
      const pr = priceProduct(db, sid, p);
      lines.push({
        product_id: p.id,
        rate_code: null,
        description: p.name,
        qty: 1,
        milyem: p.milyem,
        weight_mg: p.weight_mg,
        labor_milyem: p.labor_milyem,
        has_mg: pr.has_mg,
        cost_has_mg: p.cost_has_mg || hasOf(p.weight_mg, p.milyem),
        price_try: it.price_try ?? pr.price_try,
      });
    } else if ("description" in it) {
      const price = priceProduct(db, sid, { pricing: "gram", rate_code: null, milyem: it.milyem, weight_mg: it.weight_mg, labor_milyem: it.labor_milyem });
      lines.push({
        product_id: null,
        rate_code: null,
        description: it.description,
        qty: 1,
        milyem: it.milyem,
        weight_mg: it.weight_mg,
        labor_milyem: it.labor_milyem,
        has_mg: price.has_mg,
        cost_has_mg: hasOf(it.weight_mg, it.milyem),
        price_try: it.price_try ?? price.price_try,
      });
    } else {
      const r = getRate(db, sid, it.rate_code);
      if (r.unit === "currency") throw new HttpError(400, "Döviz satışı bu ekrandan yapılmaz.");
      const weight = r.unit === "piece" ? (r.weight_mg ?? 0) : 1000;
      const milyem = r.milyem ?? 995;
      const unitPrice = it.price_try ?? r.sell;
      lines.push({
        product_id: null,
        rate_code: r.code,
        description: r.label,
        qty: it.qty,
        milyem,
        weight_mg: weight,
        labor_milyem: 0,
        has_mg: hasOf(weight, milyem) * it.qty,
        cost_has_mg: hasOf(weight, milyem) * it.qty,
        price_try: unitPrice * it.qty,
      });
    }
  }

  const subtotal = lines.reduce((a, l) => a + l.price_try, 0);
  if (input.discount_try > subtotal) throw new HttpError(400, "İndirim tutarı toplamı aşamaz.");
  const total = subtotal - input.discount_try;

  // Ödemeler: altınla ödeme (bozdurma) HAS alış kuruyla TL'ye çevrilir
  // Tutarı boş bırakılan son ödeme satırı kalan tutarı alır
  let restIndex = -1;
  const payments = input.payments.map((p, i) => {
    if (p.method === "gold") {
      if (!p.gold_weight_mg || !p.gold_milyem) throw new HttpError(400, "Altınla ödemede gram ve ayar girilmeli.");
      const goldHas = hasOf(p.gold_weight_mg, p.gold_milyem);
      return { ...p, gold_has_mg: goldHas as number | undefined, amount_try: tryOfHas(goldHas, hasRate.buy) };
    }
    if (p.amount_try === undefined) {
      if (i !== input.payments.length - 1) throw new HttpError(400, "Ödeme tutarı eksik.");
      restIndex = i;
    }
    return { ...p, gold_has_mg: undefined as number | undefined, amount_try: p.amount_try ?? 0 };
  });
  if (restIndex >= 0) {
    const others = payments.reduce((a, p, i) => (i === restIndex ? a : a + p.amount_try), 0);
    payments[restIndex].amount_try = Math.max(0, total - others);
  }
  const paid = payments.reduce((a, p) => a + p.amount_try, 0);
  const cashTry = payments.filter((p) => p.method === "cash").reduce((a, p) => a + p.amount_try, 0);

  const customer = input.customer_id
    ? (db.prepare("SELECT * FROM customers WHERE id=? AND store_id=?").get(input.customer_id, sid) as
        | { id: number; tc_no: string | null; vkn: string | null; kyc_verified_at: string | null; risk: string }
        | undefined)
    : null;
  if (input.customer_id && !customer) throw new HttpError(404, "Müşteri bulunamadı.");
  if (payments.some((p) => p.method === "account") && !customer) throw new HttpError(400, "Veresiye (cari) satış için müşteri seçin.");

  const issues = checkCompliance(getSettings(db, sid), { totalTry: total, cashTry, customer: customer ?? null });
  const totalHas = mgOfTry(total, hasRate.sell);
  const costHas = lines.reduce((a, l) => a + l.cost_has_mg, 0);

  return {
    lines,
    subtotal_try: subtotal,
    discount_try: input.discount_try,
    total_try: total,
    total_has_mg: totalHas,
    cost_has_mg: costHas,
    profit_has_mg: totalHas - costHas,
    has_rate: hasRate.sell,
    payments,
    paid_try: paid,
    remaining_try: total - paid,
    issues,
    customer,
  };
}

/** Fiyatlanmış satışı kaydeder: kalemler, ödemeler, stok ve cari birlikte işlenir. */
export function insertSale(db: DB, req: FastifyRequest, input: SaleInput, q: ReturnType<typeof quoteSale>, channel = "store"): number {
  // Havale ve veresiyede para sonradan gelir; fatura için ödeme ayrıca onaylanır
  const received = channel !== "store" || !q.payments.some((p) => (p.method === "transfer" || p.method === "account") && p.amount_try > 0);
  return db.transaction(() => {
    const r = db
      .prepare(
        `INSERT INTO sales (store_id,branch_id,user_id,customer_id,subtotal_try,discount_try,total_try,total_has_mg,cost_has_mg,has_rate,note,channel,paid_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,CASE WHEN ? THEN datetime('now','localtime') END)`,
      )
      .run(req.user.sid, req.user.bid, req.user.uid, q.customer?.id ?? null, q.subtotal_try, q.discount_try, q.total_try, q.total_has_mg, q.cost_has_mg, q.has_rate, input.note ?? null, channel, Number(received));
    const id = Number(r.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO sale_items (sale_id,product_id,rate_code,description,qty,milyem,weight_mg,labor_milyem,has_mg,cost_has_mg,price_try)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const l of q.lines) {
      ins.run(id, l.product_id, l.rate_code, l.description, l.qty, l.milyem, l.weight_mg, l.labor_milyem, l.has_mg, l.cost_has_mg, l.price_try);
      if (l.product_id) {
        const u = db.prepare("UPDATE products SET status='sold', sold_at=datetime('now','localtime') WHERE id=? AND status='in_stock'").run(l.product_id);
        if (u.changes !== 1) throw new HttpError(409, `${l.description} az önce başka bir satışta satıldı.`);
      }
    }
    const pay = db.prepare("INSERT INTO sale_payments (sale_id,method,amount_try,installments,gold_has_mg,reference) VALUES (?,?,?,?,?,?)");
    for (const p of q.payments) {
      pay.run(id, p.method, p.amount_try, p.installments ?? null, p.gold_has_mg ?? null, p.reference ?? null);
      if (p.method === "gold")
        db.prepare("INSERT INTO scrap_pool (store_id,source,ref_id,has_mg,weight_mg) VALUES (?,?,?,?,?)").run(req.user.sid, "sale_trade_in", id, p.gold_has_mg, p.gold_weight_mg);
      if (p.method === "account")
        db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,ref_type,ref_id,user_id,note) VALUES (?,?,?,?,?,?,?,?,?)").run(
          req.user.sid,
          q.customer!.id,
          "TRY",
          p.amount_try,
          "sale",
          "sale",
          id,
          req.user.uid,
          `Satış #${id} veresiye`,
        );
    }
    return id;
  })();
}

/** Satışın TL maliyeti: satış anındaki has kuruyla */
export const COST_TRY = "CAST(ROUND(s.cost_has_mg * s.has_rate / 1000.0) AS INTEGER)";
/** Kârdan düşen pazaryeri kesintileri. Stopaj vergiden mahsup edildiği için burada yok, yalnızca hakedişten düşer. */
export const FEES = "COALESCE(m.commission_try + m.shipping_try + m.service_try + m.collection_try, 0)";

export async function saleRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  app.post("/sales/quote", async (req) => quoteSale(db, req, saleSchema.parse(req.body)));

  app.post("/sales", async (req) => {
    requireModule(db, req.user.sid, "retail");
    const input = saleSchema.parse(req.body);
    const q = quoteSale(db, req, input);
    const blocks = q.issues.filter((i) => i.level === "block");
    if (blocks.length) throw new HttpError(422, blocks.map((b) => b.message).join(" "), q.issues);
    if (q.issues.length && !input.accept_warnings) throw new HttpError(428, "Uyarıları onaylayın.", q.issues);
    if (q.remaining_try !== 0) throw new HttpError(400, q.remaining_try > 0 ? "Ödeme toplamı eksik." : "Ödeme toplamı satış tutarını aşıyor.");

    const saleId = insertSale(db, req, input, q);
    audit(db, req.user.sid, req.user.uid, "sale.create", "sale", saleId, { total_try: q.total_try, warnings: q.issues.map((i) => i.code) });
    return { id: saleId, total_try: q.total_try };
  });

  app.get("/sales", async (req) => {
    const { period = "today", limit = "100", channel = "", from, to } = req.query as { period?: string; limit?: string; channel?: string; from?: string; to?: string };
    const since = period === "today" ? "date('now','localtime')" : period === "week" ? "date('now','-7 day')" : period === "month" ? "date('now','-30 day')" : "'1970-01-01'";
    return db
      .prepare(
        `SELECT s.*, c.name AS customer_name, u.name AS user_name, m.order_no,
           ${COST_TRY} AS cost_try,
           s.total_try - ${COST_TRY} - ${FEES} AS profit_try,
           (SELECT group_concat(description, ', ') FROM sale_items WHERE sale_id=s.id) AS items,
           (SELECT group_concat(method, ',') FROM sale_payments WHERE sale_id=s.id) AS methods
         FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.user_id LEFT JOIN marketplace_orders m ON m.sale_id=s.id
         WHERE s.store_id=? AND (?='' OR s.channel=?) AND ${from && to ? "date(s.created_at) BETWEEN ? AND ?" : `s.created_at >= ${since}`} ORDER BY s.created_at DESC, s.id DESC LIMIT ?`,
      )
      .all(req.user.sid, channel, channel, ...(from && to ? [from, to] : []), Math.min(500, Number(limit)));
  });

  app.get("/sales/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const s = db
      .prepare("SELECT s.*, c.name AS customer_name, c.tc_no, c.vkn, c.address FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=? AND s.store_id=?")
      .get(id, req.user.sid);
    if (!s) throw new HttpError(404, "Satış bulunamadı.");
    return {
      sale: s,
      items: db.prepare("SELECT * FROM sale_items WHERE sale_id=?").all(id),
      payments: db.prepare("SELECT * FROM sale_payments WHERE sale_id=?").all(id),
      order: db.prepare("SELECT * FROM marketplace_orders WHERE sale_id=?").get(id) ?? null,
      store: db.prepare("SELECT name, vkn FROM stores WHERE id=?").get(req.user.sid),
    };
  });

  /** Havale ya da veresiye ödemesinin geldiğini onaylar; fatura bundan sonra kesilebilir */
  app.post("/sales/:id/confirm-payment", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const r = db.prepare("UPDATE sales SET paid_at=datetime('now','localtime') WHERE id=? AND store_id=? AND status='completed' AND paid_at IS NULL").run(id, req.user.sid);
    if (!r.changes) throw new HttpError(409, "Ödeme bekleyen satış bulunamadı.");
    audit(db, req.user.sid, req.user.uid, "sale.payment_confirmed", "sale", id);
    return { ok: true };
  });

  app.post("/sales/:id/cancel", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const { reason } = z.object({ reason: z.string().min(3, "İptal nedeni yazın") }).parse(req.body);
    const s = db.prepare("SELECT * FROM sales WHERE id=? AND store_id=?").get(id, req.user.sid) as { status: string; invoice_status: string; birfatura_at: string | null } | undefined;
    if (!s) throw new HttpError(404, "Satış bulunamadı.");
    if (s.status !== "completed") throw new HttpError(409, "Satış zaten iptal.");
    if (s.invoice_status === "sent") throw new HttpError(409, "Faturası gönderilmiş satış iptal edilemez; iade faturası düzenleyin.");
    if (db.prepare("SELECT 1 FROM marketplace_orders WHERE sale_id=? AND paid_at IS NOT NULL").get(id))
      throw new HttpError(409, "Bu siparişin hakedişi ödendi görünüyor. Önce Hakediş Takibi'nden ödendi işaretini kaldırın.");
    db.transaction(() => {
      db.prepare("UPDATE invoices SET status='cancelled' WHERE sale_id=? AND status='draft'").run(id);
      db.prepare("UPDATE sales SET status='cancelled', invoice_status='none', note=COALESCE(note,'') || ? WHERE id=?").run(` [İptal: ${reason}]`, id);
      db.prepare("UPDATE products SET status='in_stock', sold_at=NULL WHERE id IN (SELECT product_id FROM sale_items WHERE sale_id=? AND product_id IS NOT NULL)").run(id);
      db.prepare("DELETE FROM scrap_pool WHERE source='sale_trade_in' AND ref_id=?").run(id);
      db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,ref_type,ref_id,user_id,note) SELECT store_id,customer_id,currency,-amount,'sale_cancel','sale',ref_id,?,? FROM ledger WHERE ref_type='sale' AND ref_id=? AND kind='sale'").run(
        req.user.uid,
        `Satış #${id} iptal`,
        id,
      );
    })();
    audit(db, req.user.sid, req.user.uid, "sale.cancel", "sale", id, { reason });
    return { ok: true, in_birfatura: !!s.birfatura_at };
  });
}
