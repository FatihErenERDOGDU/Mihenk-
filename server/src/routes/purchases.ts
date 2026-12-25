import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../db.js";
import { assertCashAllowed, getSettings, hasOf, HttpError, nextBarcode } from "../domain.js";

const purchaseSchema = z.object({
  supplier_id: z.number().int(),
  doc_no: z.string().nullable().optional(),
  purchase_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payment: z.enum(["account", "cash", "transfer"]),
  total_try: z.number().int().nonnegative().default(0),
  items: z
    .array(
      z.object({
        name: z.string().min(2),
        category_id: z.number().int().nullable().optional(),
        milyem: z.number().int().min(1).max(1000),
        weight_mg: z.number().int().positive(),
        cost_labor_milyem: z.number().int().min(0).max(1000).default(0), // toptancının işçiliği
        labor_milyem: z.number().int().min(0).max(1000).default(0), // satış işçiliği
        count: z.number().int().min(1).max(100).default(1),
      }),
    )
    .min(1),
});

/** Toptancıdan alış. Bedel ya has olarak toptancının carisine ya da TL olarak kasaya/bankaya yazılır. */
export async function purchaseRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  app.get("/purchases", async (req) =>
    db
      .prepare(
        `SELECT p.*, c.name AS supplier_name,
           (SELECT group_concat(DISTINCT name) FROM products WHERE purchase_id=p.id) AS items
         FROM purchases p JOIN customers c ON c.id=p.supplier_id WHERE p.store_id=? ORDER BY p.id DESC LIMIT 300`,
      )
      .all(req.user.sid),
  );

  app.post("/purchases", async (req) => {
    requireRole(req, "owner", "manager");
    const b = purchaseSchema.parse(req.body);
    const sid = req.user.sid;
    if (!db.prepare("SELECT 1 FROM customers WHERE id=? AND store_id=?").get(b.supplier_id, sid)) throw new HttpError(404, "Toptancı bulunamadı.");
    if (b.payment !== "account" && !b.total_try) throw new HttpError(400, "Ödenen TL tutarını girin.");
    if (b.payment === "cash") assertCashAllowed(getSettings(db, sid), b.total_try);
    for (const i of b.items)
      if (i.category_id && !db.prepare("SELECT 1 FROM categories WHERE id=? AND store_id=?").get(i.category_id, sid)) throw new HttpError(404, "Kategori bulunamadı.");
    const costOf = (i: (typeof b.items)[number]) => hasOf(i.weight_mg, i.milyem + i.cost_labor_milyem);
    const totalHas = b.items.reduce((a, i) => a + costOf(i) * i.count, 0);
    const count = b.items.reduce((a, i) => a + i.count, 0);

    const id = db.transaction(() => {
      const pid = Number(
        db
          .prepare("INSERT INTO purchases (store_id,branch_id,user_id,supplier_id,doc_no,purchase_date,payment,total_has_mg,total_try,item_count) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .run(sid, req.user.bid, req.user.uid, b.supplier_id, b.doc_no || null, b.purchase_date, b.payment, totalHas, b.payment === "account" ? 0 : b.total_try, count).lastInsertRowid,
      );
      for (const i of b.items)
        for (let n = 0; n < i.count; n++)
          db.prepare(
            `INSERT INTO products (store_id,branch_id,barcode,name,category_id,pricing,milyem,weight_mg,labor_milyem,cost_has_mg,purchase_id)
             VALUES (?,?,?,?,?,'gram',?,?,?,?,?)`,
          ).run(sid, req.user.bid, nextBarcode(db, sid), i.name, i.category_id ?? null, i.milyem, i.weight_mg, i.labor_milyem, costOf(i), pid);
      if (b.payment === "account")
        db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,ref_type,ref_id,user_id,note) VALUES (?,?,'HAS',?,'purchase','purchase',?,?,?)").run(
          sid, b.supplier_id, -totalHas, pid, req.user.uid, `Alış #${pid}${b.doc_no ? ` · ${b.doc_no}` : ""}`,
        );
      return pid;
    })();
    audit(db, sid, req.user.uid, "purchase.create", "purchase", id, { total_has_mg: totalHas, count });
    return { id, total_has_mg: totalHas, count };
  });

  app.post("/purchases/:id/cancel", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const p = db.prepare("SELECT * FROM purchases WHERE id=? AND store_id=?").get(id, req.user.sid) as { status: string; supplier_id: number; payment: string; total_has_mg: number } | undefined;
    if (!p) throw new HttpError(404, "Alış bulunamadı.");
    if (p.status !== "active") throw new HttpError(409, "Alış zaten iptal.");
    const used = db
      .prepare("SELECT 1 FROM products WHERE purchase_id=? AND (status<>'in_stock' OR id IN (SELECT product_id FROM sale_items WHERE product_id IS NOT NULL)) LIMIT 1")
      .get(id);
    if (used) throw new HttpError(409, "Bu alıştaki bir ürün satılmış veya hurdaya ayrılmış; alış iptal edilemez.");
    db.transaction(() => {
      db.prepare("DELETE FROM products WHERE purchase_id=?").run(id);
      db.prepare("UPDATE purchases SET status='cancelled' WHERE id=?").run(id);
      if (p.payment === "account")
        db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,ref_type,ref_id,user_id,note) VALUES (?,?,'HAS',?,'purchase_cancel','purchase',?,?,?)").run(
          req.user.sid, p.supplier_id, p.total_has_mg, id, req.user.uid, `Alış #${id} iptal`,
        );
    })();
    audit(db, req.user.sid, req.user.uid, "purchase.cancel", "purchase", id);
    return { ok: true };
  });
}
