import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../db.js";
import { HttpError, nextBarcode, priceProduct, type ProductLike } from "../domain.js";

const productSchema = z.object({
  name: z.string().min(2),
  category_id: z.number().int().nullable().optional(),
  supplier_id: z.number().int().nullable().optional(),
  pricing: z.enum(["gram", "piece"]).default("gram"),
  rate_code: z.string().nullable().optional(),
  milyem: z.number().int().min(1).max(1000),
  weight_mg: z.number().int().positive(),
  labor_milyem: z.number().int().min(0).max(1000).default(0),
  cost_has_mg: z.number().int().min(0).default(0),
  barcode: z.string().min(4).optional(),
  branch_id: z.number().int().optional(),
  note: z.string().nullable().optional(),
});

export async function stockRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  const withPrice = <T extends ProductLike>(sid: number, p: T) => ({ ...p, ...priceProduct(db, sid, p) });

  app.get("/categories", async (req) => db.prepare("SELECT * FROM categories WHERE store_id=? ORDER BY name").all(req.user.sid));
  app.post("/categories", async (req) => {
    const b = z.object({ name: z.string().min(2) }).parse(req.body);
    const r = db.prepare("INSERT INTO categories (store_id,name) VALUES (?,?)").run(req.user.sid, b.name.toLocaleUpperCase("tr-TR"));
    return { id: Number(r.lastInsertRowid) };
  });

  app.get("/suppliers", async (req) => db.prepare("SELECT * FROM suppliers WHERE store_id=? ORDER BY name").all(req.user.sid));
  app.post("/suppliers", async (req) => {
    const b = z.object({ name: z.string().min(2), phone: z.string().optional() }).parse(req.body);
    const r = db.prepare("INSERT INTO suppliers (store_id,name,phone) VALUES (?,?,?)").run(req.user.sid, b.name, b.phone ?? null);
    return { id: Number(r.lastInsertRowid) };
  });

  app.get("/products", async (req) => {
    const q = z
      .object({
        q: z.string().optional(),
        status: z.string().default("in_stock"),
        category_id: z.coerce.number().optional(),
        idle_days: z.coerce.number().optional(),
        limit: z.coerce.number().max(500).default(200),
      })
      .parse(req.query);
    const where = ["p.store_id=?"];
    const args: unknown[] = [req.user.sid];
    if (q.status !== "all") {
      where.push("p.status=?");
      args.push(q.status);
    }
    if (q.category_id) {
      where.push("p.category_id=?");
      args.push(q.category_id);
    }
    if (q.q) {
      where.push("(p.name LIKE ? OR p.barcode LIKE ?)");
      args.push(`%${q.q}%`, `%${q.q}%`);
    }
    if (q.idle_days) {
      where.push("p.created_at < date('now', ?)");
      args.push(`-${q.idle_days} day`);
    }
    const rows = db
      .prepare(
        `SELECT p.*, c.name AS category, s.name AS supplier FROM products p
         LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id
         WHERE ${where.join(" AND ")} ORDER BY p.id DESC LIMIT ?`,
      )
      .all(...args, q.limit) as (ProductLike & Record<string, unknown>)[];
    return rows.map((p) => withPrice(req.user.sid, p));
  });

  app.get("/products/summary", async (req) => {
    const sid = req.user.sid;
    const totals = db
      .prepare(
        `SELECT COUNT(*) AS count, COUNT(DISTINCT name) AS kinds, COALESCE(SUM(weight_mg),0) AS weight_mg,
                COALESCE(SUM(cost_has_mg),0) AS cost_has_mg,
                COALESCE(SUM(weight_mg*labor_milyem/1000),0) AS labor_has_mg
         FROM products WHERE store_id=? AND status='in_stock'`,
      )
      .get(sid);
    const byCategory = db
      .prepare(
        `SELECT COALESCE(c.name,'DİĞER') AS name, COUNT(*) AS count, SUM(p.weight_mg) AS weight_mg,
                SUM(p.weight_mg*p.milyem/1000) AS has_mg
         FROM products p LEFT JOIN categories c ON c.id=p.category_id
         WHERE p.store_id=? AND p.status='in_stock' GROUP BY c.name ORDER BY has_mg DESC`,
      )
      .all(sid);
    const scrap = db.prepare("SELECT COALESCE(SUM(has_mg),0) AS has_mg, COALESCE(SUM(weight_mg),0) AS weight_mg FROM scrap_pool WHERE store_id=?").get(sid);
    return { totals, byCategory, scrap };
  });

  app.get("/products/barcode/:code", async (req) => {
    const { code } = req.params as { code: string };
    const p = db.prepare("SELECT * FROM products WHERE store_id=? AND barcode=?").get(req.user.sid, code) as (ProductLike & { status: string }) | undefined;
    if (!p) throw new HttpError(404, "Bu barkodla ürün bulunamadı.");
    return withPrice(req.user.sid, p);
  });

  app.post("/products", async (req) => {
    requireRole(req, "owner", "manager");
    const b = productSchema.parse(req.body);
    if (b.pricing === "piece" && !b.rate_code) throw new HttpError(400, "Adet bazlı ürün için kur kodu seçin (ör. CEYREK).");
    const barcode = b.barcode ?? nextBarcode(db, req.user.sid);
    const r = db
      .prepare(
        `INSERT INTO products (store_id,branch_id,barcode,name,category_id,supplier_id,pricing,rate_code,milyem,weight_mg,labor_milyem,cost_has_mg,note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        req.user.sid,
        b.branch_id ?? req.user.bid,
        barcode,
        b.name,
        b.category_id ?? null,
        b.supplier_id ?? null,
        b.pricing,
        b.rate_code ?? null,
        b.milyem,
        b.weight_mg,
        b.labor_milyem,
        b.cost_has_mg,
        b.note ?? null,
      );
    audit(db, req.user.sid, req.user.uid, "product.create", "product", Number(r.lastInsertRowid), b);
    return { id: Number(r.lastInsertRowid), barcode };
  });

  app.put("/products/:id", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const b = productSchema.partial().parse(req.body);
    const p = db.prepare("SELECT * FROM products WHERE id=? AND store_id=?").get(id, req.user.sid) as { status: string } | undefined;
    if (!p) throw new HttpError(404, "Ürün bulunamadı.");
    if (p.status === "sold") throw new HttpError(409, "Satılmış ürün düzenlenemez.");
    // Yalnızca istekte gerçekten gönderilen alanlar (şemadaki varsayılanlar mevcut veriyi ezmesin)
    const sent = req.body as Record<string, unknown>;
    const keys = (Object.keys(b) as (keyof typeof b)[]).filter((k) => k in sent && k !== "barcode");
    if (keys.length) {
      db.prepare(`UPDATE products SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).run(...keys.map((k) => b[k] ?? null), id);
    }
    audit(db, req.user.sid, req.user.uid, "product.update", "product", id, b);
    return { ok: true };
  });

  app.delete("/products/:id", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const p = db.prepare("SELECT status, weight_mg, milyem FROM products WHERE id=? AND store_id=?").get(id, req.user.sid) as
      | { status: string; weight_mg: number; milyem: number }
      | undefined;
    if (!p) throw new HttpError(404, "Ürün bulunamadı.");
    if (p.status !== "in_stock") throw new HttpError(409, "Yalnızca stoktaki ürün hurdaya ayrılabilir.");
    // Silmek yerine hurdaya ayırırız: kayıt kaybolmaz, has hurda havuzuna geçer.
    db.transaction(() => {
      db.prepare("UPDATE products SET status='scrap' WHERE id=?").run(id);
      db.prepare("INSERT INTO scrap_pool (store_id,source,ref_id,has_mg,weight_mg) VALUES (?,?,?,?,?)").run(
        req.user.sid,
        "product",
        id,
        Math.round((p.weight_mg * p.milyem) / 1000),
        p.weight_mg,
      );
    })();
    audit(db, req.user.sid, req.user.uid, "product.scrap", "product", id);
    return { ok: true };
  });
}
