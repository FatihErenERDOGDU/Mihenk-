import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit } from "../db.js";
import { hasOf, HttpError, nextBarcode, priceProduct, type ProductLike } from "../domain.js";
import { MARKETPLACES } from "./marketplaces.js";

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
  sku: z.string().max(80).nullable().optional(),
  brand: z.string().max(80).nullable().optional(),
  // Tarayıcıda küçültülmüş görsel (data URL)
  image: z.string().max(200_000, "Görsel çok büyük").regex(/^data:image\/(jpeg|png|webp);base64,/, "Geçersiz görsel").nullable().optional(),
  active: z.boolean().optional(),
});

const categorySchema = z.object({
  name: z.string().trim().min(2),
  description: z.string().nullable().optional(),
  parent_id: z.number().int().nullable().default(null),
  milyem: z.number().int().min(1).max(1000).nullable().default(null),
  labor_milyem: z.number().int().min(0).max(1000).nullable().default(null),
});

/** Ürün listelerinde alt kategori "BİLEZİK › CNC BİLEZİK" olarak görünür */
const CATEGORY_NAME = "COALESCE(cp.name || ' › ', '') || c.name";

const importRow = z.object({
  name: z.string().min(2),
  category: z.string().optional(),
  milyem: z.number().int().min(1).max(1000),
  weight_mg: z.number().int().positive(),
  labor_milyem: z.number().int().min(0).max(1000).default(0),
  cost_has_mg: z.number().int().min(0).optional(),
  barcode: z.string().min(4).optional(),
  sku: z.string().max(80).optional(),
  brand: z.string().max(80).optional(),
});

export async function stockRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  const withPrice = <T extends ProductLike>(sid: number, p: T) => ({ ...p, ...priceProduct(db, sid, p) });

  app.get("/categories", async (req) =>
    db
      .prepare(
        `SELECT c.*, ${CATEGORY_NAME} AS path,
           (SELECT COUNT(*) FROM products p JOIN categories pc ON pc.id=p.category_id WHERE (pc.id=c.id OR pc.parent_id=c.id) AND p.status='in_stock') AS product_count
         FROM categories c LEFT JOIN categories cp ON cp.id=c.parent_id WHERE c.store_id=? ORDER BY COALESCE(cp.name, c.name), c.parent_id IS NOT NULL, c.name`,
      )
      .all(req.user.sid),
  );
  /** İki seviye vardır: ana kategori ve onun altındaki modeller */
  const checkParent = (sid: number, parentId: number | null, id?: number) => {
    if (!parentId) return;
    const parent = db.prepare("SELECT parent_id FROM categories WHERE id=? AND store_id=?").get(parentId, sid) as { parent_id: number | null } | undefined;
    if (!parent) throw new HttpError(404, "Üst kategori bulunamadı.");
    if (parentId === id || parent.parent_id) throw new HttpError(400, "Alt kategorinin altına kategori açılamaz.");
    if (id && db.prepare("SELECT 1 FROM categories WHERE parent_id=?").get(id)) throw new HttpError(400, "Alt kategorisi olan kategori başka kategorinin altına taşınamaz.");
  };
  app.post("/categories", async (req) => {
    requireRole(req, "owner", "manager");
    const b = categorySchema.parse(req.body);
    checkParent(req.user.sid, b.parent_id);
    const name = b.name.toLocaleUpperCase("tr-TR");
    if (db.prepare("SELECT 1 FROM categories WHERE store_id=? AND name=?").get(req.user.sid, name)) throw new HttpError(409, "Bu kategori zaten var.");
    const r = db.prepare("INSERT INTO categories (store_id,name,description,parent_id,milyem,labor_milyem) VALUES (?,?,?,?,?,?)").run(req.user.sid, name, b.description ?? null, b.parent_id, b.milyem, b.labor_milyem);
    return { id: Number(r.lastInsertRowid) };
  });
  app.put("/categories/:id", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const b = categorySchema.extend({ active: z.boolean() }).parse(req.body);
    checkParent(req.user.sid, b.parent_id, id);
    const name = b.name.toLocaleUpperCase("tr-TR");
    if (!db.prepare("SELECT 1 FROM categories WHERE id=? AND store_id=?").get(id, req.user.sid)) throw new HttpError(404, "Kategori bulunamadı.");
    if (db.prepare("SELECT 1 FROM categories WHERE store_id=? AND name=? AND id<>?").get(req.user.sid, name, id)) throw new HttpError(409, "Bu kategori zaten var.");
    db.prepare("UPDATE categories SET name=?, description=?, active=?, parent_id=?, milyem=?, labor_milyem=? WHERE id=?").run(name, b.description ?? null, Number(b.active), b.parent_id, b.milyem, b.labor_milyem, id);
    audit(db, req.user.sid, req.user.uid, "category.update", "category", id, b);
    return { ok: true };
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
        active: z.enum(["0", "1"]).optional(),
        idle_days: z.coerce.number().optional(),
        // store: yalnızca mağazada satılanlar; pazaryeri kodu: orada satışa açık olanlar
        channel: z.enum(["store", ...MARKETPLACES]).optional(),
        limit: z.coerce.number().max(5000).default(500),
      })
      .parse(req.query);
    const where = ["p.store_id=?"];
    const args: unknown[] = [req.user.sid];
    if (q.status !== "all") {
      where.push("p.status=?");
      args.push(q.status);
    }
    if (q.category_id) {
      where.push("(c.id=? OR c.parent_id=?)");
      args.push(q.category_id, q.category_id);
    }
    if (q.channel === "store") where.push("NOT EXISTS (SELECT 1 FROM product_listings l WHERE l.product_id=p.id)");
    else if (q.channel) {
      where.push("EXISTS (SELECT 1 FROM product_listings l WHERE l.product_id=p.id AND l.marketplace=?)");
      args.push(q.channel);
    }
    if (q.q) {
      where.push("(p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ? OR p.brand LIKE ?)");
      args.push(...Array(4).fill(`%${q.q}%`));
    }
    if (q.active) {
      where.push("p.active=?");
      args.push(Number(q.active));
    }
    if (q.idle_days) {
      where.push("p.created_at < date('now', ?)");
      args.push(`-${q.idle_days} day`);
    }
    const rows = db
      .prepare(
        `SELECT p.*, ${CATEGORY_NAME} AS category, s.name AS supplier,
           (SELECT group_concat(marketplace) FROM product_listings WHERE product_id=p.id) AS listings FROM products p
         LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN categories cp ON cp.id=c.parent_id LEFT JOIN suppliers s ON s.id=p.supplier_id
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
        `SELECT COALESCE(${CATEGORY_NAME},'DİĞER') AS name, COUNT(*) AS count, SUM(p.weight_mg) AS weight_mg,
                SUM(p.weight_mg*p.milyem/1000) AS has_mg
         FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN categories cp ON cp.id=c.parent_id
         WHERE p.store_id=? AND p.status='in_stock' GROUP BY c.id ORDER BY has_mg DESC`,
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
        `INSERT INTO products (store_id,branch_id,barcode,name,category_id,supplier_id,pricing,rate_code,milyem,weight_mg,labor_milyem,cost_has_mg,note,sku,brand,image)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
        b.sku ?? null,
        b.brand ?? null,
        b.image ?? null,
      );
    audit(db, req.user.sid, req.user.uid, "product.create", "product", Number(r.lastInsertRowid), { ...b, image: undefined });
    return { id: Number(r.lastInsertRowid), barcode };
  });

  /** Seçilen ürünleri bir pazaryerinde satışa açar ya da oradan kaldırır */
  app.post("/products/listings", async (req) => {
    requireRole(req, "owner", "manager");
    const b = z.object({ ids: z.array(z.number().int()).min(1, "Ürün seçin").max(5000), marketplace: z.enum(MARKETPLACES), listed: z.boolean() }).parse(req.body);
    const own = db.prepare("SELECT 1 FROM products WHERE id=? AND store_id=?");
    const change = db.prepare(b.listed ? "INSERT OR IGNORE INTO product_listings (product_id,marketplace) VALUES (?,?)" : "DELETE FROM product_listings WHERE product_id=? AND marketplace=?");
    db.transaction(() => {
      for (const id of b.ids) {
        if (!own.get(id, req.user.sid)) throw new HttpError(404, "Ürün bulunamadı.");
        change.run(id, b.marketplace);
      }
    })();
    audit(db, req.user.sid, req.user.uid, "product.listings", "product", undefined, { count: b.ids.length, marketplace: b.marketplace, listed: b.listed });
    return { ok: true };
  });

  /** Excel/CSV'den toplu ürün girişi. Bir satır hatalıysa hiçbiri eklenmez. */
  app.post("/products/import", async (req) => {
    requireRole(req, "owner", "manager");
    const { rows } = z.object({ rows: z.array(importRow).min(1, "Dosyada ürün yok").max(2000) }).parse(req.body);
    const sid = req.user.sid;
    db.transaction(() => {
      rows.forEach((row, i) => {
        let categoryId: number | null = null;
        if (row.category?.trim()) {
          const name = row.category.trim().toLocaleUpperCase("tr-TR");
          const found = db.prepare("SELECT id FROM categories WHERE store_id=? AND name=?").get(sid, name) as { id: number } | undefined;
          categoryId = found?.id ?? Number(db.prepare("INSERT INTO categories (store_id,name) VALUES (?,?)").run(sid, name).lastInsertRowid);
        }
        const barcode = row.barcode ?? nextBarcode(db, sid);
        if (db.prepare("SELECT 1 FROM products WHERE store_id=? AND barcode=?").get(sid, barcode)) throw new HttpError(409, `${i + 1}. ürün: ${barcode} barkodu zaten kayıtlı.`);
        db.prepare(
          `INSERT INTO products (store_id,branch_id,barcode,name,category_id,pricing,milyem,weight_mg,labor_milyem,cost_has_mg,sku,brand)
           VALUES (?,?,?,?,?,'gram',?,?,?,?,?,?)`,
        ).run(sid, req.user.bid, barcode, row.name, categoryId, row.milyem, row.weight_mg, row.labor_milyem, row.cost_has_mg ?? hasOf(row.weight_mg, row.milyem), row.sku ?? null, row.brand ?? null);
      });
    })();
    audit(db, sid, req.user.uid, "product.import", "product", undefined, { count: rows.length });
    return { count: rows.length };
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
      db.prepare(`UPDATE products SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).run(...keys.map((k) => (typeof b[k] === "boolean" ? Number(b[k]) : (b[k] ?? null))), id);
    }
    audit(db, req.user.sid, req.user.uid, "product.update", "product", id, { ...b, image: undefined });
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
