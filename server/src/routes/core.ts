import type { FastifyInstance } from "fastify";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireRole, type AuthUser } from "../app.js";
import { audit } from "../db.js";
import { COST_TRY, FEES } from "./sales.js";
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
    const s = getSettings(db, req.user.sid);
    const on = (m: string) => s[`module_${m}`] === "1";
    return {
      user: req.user,
      store,
      branch,
      modules: { retail: on("retail"), marketplace: on("marketplace"), invoice: on("invoice") },
      labor: Object.fromEntries([24, 22, 18, 14, 8].map((k) => [k, Number(s[`labor_${k}`])])),
    };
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
    const body = z.record(z.string(), z.string()).parse(req.body);
    // Müdür yalnızca sabit işçilikleri değiştirebilir
    if (Object.keys(body).every((k) => k.startsWith("labor_"))) requireRole(req, "owner", "manager");
    else requireRole(req, "owner");
    for (const [k, v] of Object.entries(body)) {
      if (k.startsWith("labor_") && !(/^\d{1,4}$/.test(v) && Number(v) <= 1000)) throw new HttpError(400, "İşçilik 0 ile 1000 milyem arasında olmalı.");
      if (k.startsWith("module_") && !["0", "1"].includes(v)) throw new HttpError(400, "Modül değeri geçersiz.");
    }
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
  /** Dönemden bağımsız kısım: stok ve uyarılar */
  app.get("/dashboard", { preHandler: app.auth }, async (req) => {
    const sid = req.user.sid;
    const settings = getSettings(db, sid);
    const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(sid, ...args) as { n: number }).n;
    return {
      stock: db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(weight_mg*milyem/1000),0) AS has_mg FROM products WHERE store_id=? AND status='in_stock'").get(sid),
      alerts: {
        overdue_vouchers: count("SELECT COUNT(*) AS n FROM expense_vouchers WHERE store_id=? AND status='draft' AND purchase_date < date('now', ?)", `-${Number(settings.voucher_deadline_days)} day`),
        jobs_due: count("SELECT COUNT(*) AS n FROM jobs WHERE store_id=? AND status NOT IN ('delivered','cancelled') AND due_date <= date('now','+1 day')"),
        kyc_missing: count(
          `SELECT COUNT(*) AS n FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
           WHERE s.store_id=? AND s.status='completed' AND s.total_try >= ? AND (c.id IS NULL OR c.kyc_verified_at IS NULL)`,
          Number(settings.kyc_threshold_try),
        ),
      },
    };
  });

  /** Seçilen tarih aralığının satış, maliyet ve kâr özeti ile günlük cirosu */
  app.get("/dashboard/sales", { preHandler: app.auth }, async (req) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih geçersiz");
    const { from, to } = z.object({ from: day, to: day }).parse(req.query);
    const args = [req.user.sid, from, to];
    const FROM = `FROM sales s LEFT JOIN marketplace_orders m ON m.sale_id=s.id
                  WHERE s.store_id=? AND s.status='completed' AND date(s.created_at) BETWEEN ? AND ?`;
    // Has kârı da TL kârıyla aynı kalemlerden: satış - maliyet - pazaryeri kesintileri, satış anındaki kurla
    const total = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(s.total_try),0) AS revenue_try, COALESCE(SUM(${COST_TRY}),0) AS cost_try,
                COALESCE(SUM(s.total_try - ${COST_TRY} - ${FEES}),0) AS profit_try, COALESCE(SUM(s.total_has_mg),0) AS revenue_has_mg,
                CAST(COALESCE(ROUND(SUM(s.total_has_mg - s.cost_has_mg - ${FEES} * 1000.0 / s.has_rate)),0) AS INTEGER) AS profit_has_mg ${FROM}`,
      )
      .get(...args) as { count: number; revenue_try: number; cost_try: number; profit_try: number; revenue_has_mg: number; profit_has_mg: number };
    const weight = db
      .prepare(
        `SELECT COALESCE(SUM(i.weight_mg*i.qty),0) AS mg FROM sale_items i JOIN sales s ON s.id=i.sale_id
         WHERE s.store_id=? AND s.status='completed' AND date(s.created_at) BETWEEN ? AND ?`,
      )
      .get(...args) as { mg: number };
    return {
      ...total,
      sold_weight_mg: weight.mg,
      margin_pct: total.revenue_try ? (total.profit_try / total.revenue_try) * 100 : 0,
      trend: db.prepare(`SELECT date(s.created_at) AS day, SUM(s.total_try) AS revenue_try ${FROM} GROUP BY day ORDER BY day`).all(...args),
    };
  });
}
