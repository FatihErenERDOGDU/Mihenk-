import type { FastifyInstance } from "fastify";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireRole, type AuthUser } from "../app.js";
import { audit } from "../db.js";
import { COST_TRY } from "./sales.js";
import { DEFAULT_SETTINGS, getSettings, HttpError } from "../domain.js";

const loginAttempts = new Map<string, { n: number; until: number }>();

export async function coreRoutes(app: FastifyInstance) {
  const db = app.db;

  /* ---------- Oturum ---------- */
  app.post("/auth/login", async (req) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const key = body.email.toLowerCase();
    const a = loginAttempts.get(key);
    if (a && a.until > Date.now()) throw new HttpError(429, "Çok fazla hatalı deneme. Birkaç dakika sonra tekrar deneyin.");
    const u = db.prepare("SELECT * FROM users WHERE lower(email)=? AND active=1").get(key) as
      | { id: number; store_id: number; branch_id: number; role: AuthUser["role"]; name: string; password_hash: string }
      | undefined;
    if (!u || !(await bcrypt.compare(body.password, u.password_hash))) {
      const n = (a?.n ?? 0) + 1;
      loginAttempts.set(key, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
      throw new HttpError(401, "E-posta veya şifre hatalı.");
    }
    loginAttempts.delete(key);
    const payload: AuthUser = { uid: u.id, sid: u.store_id, bid: u.branch_id, role: u.role, name: u.name };
    audit(db, u.store_id, u.id, "login");
    return { token: app.jwt.sign(payload), user: payload };
  });

  app.get("/auth/me", { preHandler: app.auth }, async (req) => {
    const store = db.prepare("SELECT id,name FROM stores WHERE id=?").get(req.user.sid);
    const branch = db.prepare("SELECT id,name FROM branches WHERE id=?").get(req.user.bid);
    return { user: req.user, store, branch };
  });

  /* ---------- Kurlar ---------- */
  app.get("/rates", { preHandler: app.auth }, async (req) => app.rates.list(req.user.sid));

  app.put("/rates/:code", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner", "manager");
    const { code } = req.params as { code: string };
    const b = z.object({ buy: z.number().int().positive(), sell: z.number().int().positive(), lock: z.boolean().optional() }).parse(req.body);
    if (b.sell < b.buy) throw new HttpError(400, "Satış fiyatı alıştan düşük olamaz.");
    app.rates.set(req.user.sid, code, b.buy, b.sell, b.lock ? "manual-lock" : "manual");
    if (code === "HAS") app.rates.deriveFromHas(req.user.sid);
    app.rates.publish(req.user.sid);
    audit(db, req.user.sid, req.user.uid, "rate.update", "rate", undefined, { code, ...b });
    return app.rates.list(req.user.sid);
  });

  // Canlı kur akışı (Server-Sent Events). EventSource başlık gönderemediği için token sorguda.
  app.get("/rates/stream", async (req, reply) => {
    const { token } = req.query as { token?: string };
    let user: AuthUser;
    try {
      user = app.jwt.verify<AuthUser>(token ?? "");
    } catch {
      throw new HttpError(401, "Oturum geçersiz.");
    }
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    const send = (data: unknown) => reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    send(app.rates.list(user.sid));
    const off = app.rates.subscribe(user.sid, send);
    const ping = setInterval(() => reply.raw.write(": ping\n\n"), 25000);
    req.raw.on("close", () => {
      off();
      clearInterval(ping);
    });
    return reply;
  });

  // Vitrin TV ekranı için herkese açık, salt okunur kurlar (mağaza kodu ile)
  app.get("/public/rates/:storeId", async (req) => {
    const { storeId } = req.params as { storeId: string };
    const store = db.prepare("SELECT id,name FROM stores WHERE id=?").get(Number(storeId)) as { id: number; name: string } | undefined;
    if (!store) throw new HttpError(404, "Mağaza bulunamadı.");
    return { store: store.name, rates: app.rates.list(store.id).map(({ code, label, buy, sell, prev_sell, updated_at }) => ({ code, label, buy, sell, prev_sell, updated_at })) };
  });

  /* ---------- Ayarlar ---------- */
  app.get("/settings", { preHandler: app.auth }, async (req) => getSettings(db, req.user.sid));

  app.put("/settings", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner");
    const body = z.record(z.string(), z.string()).parse(req.body);
    const stmt = db.prepare("INSERT INTO settings (store_id,key,value) VALUES (?,?,?) ON CONFLICT(store_id,key) DO UPDATE SET value=excluded.value");
    for (const [k, v] of Object.entries(body)) {
      if (!(k in DEFAULT_SETTINGS)) throw new HttpError(400, `Bilinmeyen ayar: ${k}`);
      stmt.run(req.user.sid, k, v);
    }
    audit(db, req.user.sid, req.user.uid, "settings.update", undefined, undefined, body);
    return getSettings(db, req.user.sid);
  });

  /* ---------- Şubeler ve kullanıcılar ---------- */
  app.get("/branches", { preHandler: app.auth }, async (req) => db.prepare("SELECT * FROM branches WHERE store_id=?").all(req.user.sid));

  app.post("/branches", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner");
    const b = z.object({ name: z.string().min(2), address: z.string().optional() }).parse(req.body);
    const r = db.prepare("INSERT INTO branches (store_id,name,address) VALUES (?,?,?)").run(req.user.sid, b.name, b.address ?? null);
    return { id: Number(r.lastInsertRowid) };
  });

  app.get("/users", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner", "manager");
    return db.prepare("SELECT id,name,email,role,branch_id,active FROM users WHERE store_id=?").all(req.user.sid);
  });

  app.post("/users", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner");
    const b = z
      .object({
        name: z.string().min(2),
        email: z.string().email(),
        password: z.string().min(8, "Şifre en az 8 karakter olmalı"),
        role: z.enum(["manager", "cashier"]),
        branch_id: z.number().int(),
      })
      .parse(req.body);
    const hash = await bcrypt.hash(b.password, 10);
    const r = db
      .prepare("INSERT INTO users (store_id,branch_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)")
      .run(req.user.sid, b.branch_id, b.name, b.email.toLowerCase(), hash, b.role);
    audit(db, req.user.sid, req.user.uid, "user.create", "user", Number(r.lastInsertRowid), { email: b.email, role: b.role });
    return { id: Number(r.lastInsertRowid) };
  });

  app.put("/users/:id", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner");
    const id = Number((req.params as { id: string }).id);
    const b = z
      .object({
        name: z.string().min(2).optional(),
        role: z.enum(["manager", "cashier"]).optional(),
        branch_id: z.number().int().optional(),
        active: z.boolean().optional(),
        password: z.string().min(8, "Şifre en az 8 karakter olmalı").optional(),
      })
      .parse(req.body);
    const u = db.prepare("SELECT role FROM users WHERE id=? AND store_id=?").get(id, req.user.sid) as { role: string } | undefined;
    if (!u) throw new HttpError(404, "Kullanıcı bulunamadı.");
    if (u.role === "owner" && (b.role || b.active === false)) throw new HttpError(409, "Mağaza sahibinin yetkisi değiştirilemez, hesabı pasife alınamaz.");
    if (b.branch_id && !db.prepare("SELECT 1 FROM branches WHERE id=? AND store_id=?").get(b.branch_id, req.user.sid)) throw new HttpError(404, "Şube bulunamadı.");
    const hash = b.password ? await bcrypt.hash(b.password, 10) : null;
    db.prepare(
      `UPDATE users SET name=COALESCE(?,name), role=COALESCE(?,role), branch_id=COALESCE(?,branch_id),
         active=COALESCE(?,active), password_hash=COALESCE(?,password_hash) WHERE id=?`,
    ).run(b.name ?? null, b.role ?? null, b.branch_id ?? null, b.active === undefined ? null : Number(b.active), hash, id);
    audit(db, req.user.sid, req.user.uid, "user.update", "user", id, { ...b, password: b.password ? "değişti" : undefined });
    return { ok: true };
  });

  app.get("/audit", { preHandler: app.auth }, async (req) => {
    requireRole(req, "owner");
    return db
      .prepare("SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.store_id=? ORDER BY a.id DESC LIMIT 200")
      .all(req.user.sid);
  });

  /* ---------- Özet panosu ---------- */
  app.get("/dashboard", { preHandler: app.auth }, async (req) => {
    const sid = req.user.sid;
    const { period = "today" } = req.query as { period?: string };
    const since =
      period === "today" ? "date('now','localtime')" : period === "week" ? "date('now','-7 day')" : period === "month" ? "date('now','-30 day')" : "'1970-01-01'";
    const sales = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_try),0) AS revenue_try, COALESCE(SUM(total_has_mg),0) AS revenue_has_mg,
                COALESCE(SUM(total_has_mg - cost_has_mg),0) AS profit_has_mg
         FROM sales WHERE store_id=? AND status='completed' AND created_at >= ${since}`,
      )
      .get(sid) as { count: number; revenue_try: number; revenue_has_mg: number; profit_has_mg: number };
    const soldGram = db
      .prepare(
        `SELECT COALESCE(SUM(si.weight_mg*si.qty),0) AS mg FROM sale_items si JOIN sales s ON s.id=si.sale_id
         WHERE s.store_id=? AND s.status='completed' AND s.created_at >= ${since}`,
      )
      .get(sid) as { mg: number };
    const stock = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(weight_mg),0) AS weight_mg, COALESCE(SUM(cost_has_mg),0) AS cost_has_mg,
                COALESCE(SUM(weight_mg*milyem/1000),0) AS has_mg
         FROM products WHERE store_id=? AND status='in_stock'`,
      )
      .get(sid);
    const trend = db
      .prepare(
        `SELECT date(created_at) AS day, SUM(total_try) AS revenue_try, SUM(total_has_mg - cost_has_mg) AS profit_has_mg, COUNT(*) AS count
         FROM sales WHERE store_id=? AND status='completed' AND created_at >= date('now','-30 day') GROUP BY day ORDER BY day`,
      )
      .all(sid);
    const settings = getSettings(db, sid);
    const overdueVouchers = db
      .prepare(`SELECT COUNT(*) AS n FROM expense_vouchers WHERE store_id=? AND status='draft' AND purchase_date < date('now', ?)`)
      .get(sid, `-${Number(settings.voucher_deadline_days)} day`) as { n: number };
    const openJobs = db.prepare(`SELECT status, COUNT(*) AS n FROM jobs WHERE store_id=? AND status NOT IN ('delivered','cancelled') GROUP BY status`).all(sid);
    const dueJobs = db
      .prepare(`SELECT COUNT(*) AS n FROM jobs WHERE store_id=? AND status NOT IN ('delivered','cancelled') AND due_date <= date('now','+1 day')`)
      .get(sid) as { n: number };
    const kycMissing = db
      .prepare(
        `SELECT COUNT(*) AS n FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
         WHERE s.store_id=? AND s.status='completed' AND s.total_try >= ? AND (c.id IS NULL OR c.kyc_verified_at IS NULL)`,
      )
      .get(sid, Number(settings.kyc_threshold_try)) as { n: number };
    const receivables = db
      .prepare(`SELECT currency, SUM(amount) AS total FROM ledger WHERE store_id=? GROUP BY currency`)
      .all(sid);
    const topCategories = db
      .prepare(
        `SELECT COALESCE(c.name,'Diğer') AS cat_name, COUNT(*) AS count, SUM(si.has_mg - si.cost_has_mg) AS profit_has_mg
         FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN products p ON p.id=si.product_id LEFT JOIN categories c ON c.id=p.category_id
         WHERE s.store_id=? AND s.status='completed' AND s.created_at >= ${since} GROUP BY cat_name ORDER BY profit_has_mg DESC LIMIT 6`,
      )
      .all(sid);
    // Özet kartları seçilen dönemden bağımsızdır: bugün ve içinde bulunulan ay
    const quick = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN t THEN total END),0) AS today_revenue, COALESCE(SUM(CASE WHEN t THEN cost END),0) AS today_cost,
                COALESCE(SUM(CASE WHEN t THEN total - cost - fees END),0) AS today_profit, COALESCE(SUM(total),0) AS month_revenue
         FROM (SELECT s.total_try AS total, ${COST_TRY} AS cost, COALESCE(m.commission_try + m.shipping_try,0) AS fees,
                      date(s.created_at)=date('now','localtime') AS t
               FROM sales s LEFT JOIN marketplace_orders m ON m.sale_id=s.id
               WHERE s.store_id=? AND s.status='completed' AND s.created_at >= date('now','localtime','start of month'))`,
      )
      .get(sid);
    return {
      period,
      quick,
      sales: { ...sales, sold_weight_mg: soldGram.mg, margin_pct: sales.revenue_has_mg ? (sales.profit_has_mg / sales.revenue_has_mg) * 100 : 0 },
      stock,
      trend,
      topCategories,
      receivables,
      alerts: {
        overdue_vouchers: overdueVouchers.n,
        jobs_due: dueJobs.n,
        kyc_missing: kycMissing.n,
      },
      openJobs,
    };
  });
}
