import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../db.js";
import { checkCompliance, getSettings, hasOf, HttpError } from "../domain.js";

const voucherSchema = z.object({
  customer_id: z.number().int().nullable().optional(),
  seller_name: z.string().min(3, "Satıcı ad soyad zorunlu"),
  seller_tc: z.string().regex(/^\d{11}$/, "T.C. kimlik no 11 haneli olmalı").nullable().optional(),
  seller_phone: z.string().nullable().optional(),
  seller_address: z.string().min(5, "Adres zorunlu (VUK 234)"),
  purchase_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payment_method: z.enum(["cash", "transfer"]).default("transfer"),
  items: z
    .array(
      z.object({
        kind: z.string().min(2),
        milyem: z.number().int().min(1).max(1000),
        weight_mg: z.number().int().positive(),
        qty: z.number().int().positive().default(1),
        unit_price_try: z.number().int().positive(), // gram başı TL (kuruş)
      }),
    )
    .min(1),
});

export async function voucherRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  app.get("/vouchers", async (req) => {
    const settings = getSettings(db, req.user.sid);
    const days = Number(settings.voucher_deadline_days);
    return db
      .prepare(
        `SELECT v.*, (v.status='draft' AND v.purchase_date < date('now', ?)) AS overdue,
           (SELECT group_concat(kind, ', ') FROM expense_voucher_items WHERE voucher_id=v.id) AS items
         FROM expense_vouchers v WHERE v.store_id=? ORDER BY v.id DESC LIMIT 300`,
      )
      .all(`-${days} day`, req.user.sid);
  });

  app.get("/vouchers/summary", async (req) => {
    const settings = getSettings(db, req.user.sid);
    const sid = req.user.sid;
    const last30 = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_try),0) AS total_try, COALESCE(SUM(total_has_mg),0) AS has_mg,
                COALESCE((SELECT SUM(weight_mg*qty) FROM expense_voucher_items i JOIN expense_vouchers v2 ON v2.id=i.voucher_id
                          WHERE v2.store_id=? AND v2.status='issued' AND v2.purchase_date >= date('now','-30 day')),0) AS weight_mg
         FROM expense_vouchers WHERE store_id=? AND status='issued' AND purchase_date >= date('now','-30 day')`,
      )
      .get(sid, sid);
    const drafts = db
      .prepare(`SELECT COUNT(*) AS n, SUM(purchase_date < date('now', ?)) AS overdue FROM expense_vouchers WHERE store_id=? AND status='draft'`)
      .get(`-${Number(settings.voucher_deadline_days)} day`, sid);
    const total = db.prepare("SELECT COUNT(*) AS n FROM expense_vouchers WHERE store_id=?").get(sid);
    return { last30, drafts, total, deadline_days: Number(settings.voucher_deadline_days) };
  });

  app.get("/vouchers/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const v = db.prepare("SELECT * FROM expense_vouchers WHERE id=? AND store_id=?").get(id, req.user.sid);
    if (!v) throw new HttpError(404, "Gider pusulası bulunamadı.");
    return {
      voucher: v,
      items: db.prepare("SELECT * FROM expense_voucher_items WHERE voucher_id=?").all(id),
      store: db.prepare("SELECT name, vkn FROM stores WHERE id=?").get(req.user.sid),
    };
  });

  /** Taslak oluşturur. Kesinleştirme ayrı adımdır (issue). */
  app.post("/vouchers", async (req) => {
    const b = voucherSchema.parse(req.body);
    const settings = getSettings(db, req.user.sid);
    const lines = b.items.map((i) => {
      const total = Math.round((i.weight_mg * i.qty * i.unit_price_try) / 1000);
      return { ...i, total_try: total, has_mg: hasOf(i.weight_mg * i.qty, i.milyem) };
    });
    const total = lines.reduce((a, l) => a + l.total_try, 0);
    const has = lines.reduce((a, l) => a + l.has_mg, 0);
    const withholding = Math.round((total * Number(settings.voucher_withholding_permille)) / 1000);

    const id = db.transaction(() => {
      const r = db
        .prepare(
          `INSERT INTO expense_vouchers (store_id,branch_id,user_id,customer_id,seller_name,seller_tc,seller_phone,seller_address,purchase_date,total_try,total_has_mg,withholding_try,payment_method)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          req.user.sid,
          req.user.bid,
          req.user.uid,
          b.customer_id ?? null,
          b.seller_name,
          b.seller_tc ?? null,
          b.seller_phone ?? null,
          b.seller_address,
          b.purchase_date,
          total,
          has,
          withholding,
          b.payment_method,
        );
      const vid = Number(r.lastInsertRowid);
      const ins = db.prepare(
        "INSERT INTO expense_voucher_items (voucher_id,kind,milyem,weight_mg,qty,unit_price_try,total_try,has_mg) VALUES (?,?,?,?,?,?,?,?)",
      );
      for (const l of lines) ins.run(vid, l.kind, l.milyem, l.weight_mg, l.qty, l.unit_price_try, l.total_try, l.has_mg);
      return vid;
    })();
    audit(db, req.user.sid, req.user.uid, "voucher.create", "voucher", id, { total });
    return { id, total_try: total, total_has_mg: has, withholding_try: withholding };
  });

  app.post("/vouchers/:id/issue", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const v = db.prepare("SELECT * FROM expense_vouchers WHERE id=? AND store_id=?").get(id, req.user.sid) as
      | { status: string; total_try: number; payment_method: string; customer_id: number | null; seller_tc: string | null; total_has_mg: number }
      | undefined;
    if (!v) throw new HttpError(404, "Gider pusulası bulunamadı.");
    if (v.status !== "draft") throw new HttpError(409, "Yalnızca taslak pusula kesinleştirilebilir.");
    const customer = v.customer_id ? (db.prepare("SELECT * FROM customers WHERE id=?").get(v.customer_id) as never) : null;
    const issues = checkCompliance(getSettings(db, req.user.sid), {
      totalTry: v.total_try,
      cashTry: v.payment_method === "cash" ? v.total_try : 0,
      customer,
    });
    const blocks = issues.filter((i) => i.level === "block");
    if (blocks.length) throw new HttpError(422, blocks.map((b) => b.message).join(" "), issues);
    const weight = (db.prepare("SELECT SUM(weight_mg*qty) AS w FROM expense_voucher_items WHERE voucher_id=?").get(id) as { w: number }).w;
    db.transaction(() => {
      db.prepare("UPDATE expense_vouchers SET status='issued', issued_at=datetime('now','localtime') WHERE id=?").run(id);
      db.prepare("INSERT INTO scrap_pool (store_id,source,ref_id,has_mg,weight_mg) VALUES (?,?,?,?,?)").run(req.user.sid, "voucher", id, v.total_has_mg, weight);
    })();
    audit(db, req.user.sid, req.user.uid, "voucher.issue", "voucher", id);
    return { ok: true, issues };
  });

  app.post("/vouchers/:id/cancel", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const v = db.prepare("SELECT status FROM expense_vouchers WHERE id=? AND store_id=?").get(id, req.user.sid) as { status: string } | undefined;
    if (!v) throw new HttpError(404, "Gider pusulası bulunamadı.");
    if (v.status !== "draft") throw new HttpError(409, "Kesinleşmiş pusula iptal edilemez; düzeltme için yeni belge düzenleyin.");
    db.prepare("UPDATE expense_vouchers SET status='cancelled' WHERE id=?").run(id);
    audit(db, req.user.sid, req.user.uid, "voucher.cancel", "voucher", id);
    return { ok: true };
  });
}
