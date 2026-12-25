import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../db.js";
import { assertCashAllowed, getRate, getSettings, HttpError, mgOfTry } from "../domain.js";
import { notify } from "../notify.js";

const fmtG = (mg: number) => (mg / 1000).toLocaleString("tr-TR", { maximumFractionDigits: 3 });

export async function savingsRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  /* ---------- Altın birikim hesapları ---------- */
  app.get("/savings", async (req) =>
    db
      .prepare(
        `SELECT a.*, c.name AS customer_name, c.phone,
           COALESCE((SELECT SUM(weight_mg) FROM savings_movements m WHERE m.account_id=a.id),0) AS balance_mg,
           COALESCE((SELECT SUM(CASE WHEN kind='deposit' THEN amount_try ELSE 0 END) FROM savings_movements m WHERE m.account_id=a.id),0) AS paid_try,
           (SELECT MAX(created_at) FROM savings_movements m WHERE m.account_id=a.id) AS last_at
         FROM savings_accounts a JOIN customers c ON c.id=a.customer_id WHERE a.store_id=? ORDER BY a.id DESC`,
      )
      .all(req.user.sid),
  );

  app.post("/savings", async (req) => {
    const b = z
      .object({ customer_id: z.number().int(), name: z.string().min(2), rate_code: z.string().default("GRAM"), target_mg: z.number().int().positive().optional() })
      .parse(req.body);
    const c = db.prepare("SELECT 1 FROM customers WHERE id=? AND store_id=?").get(b.customer_id, req.user.sid);
    if (!c) throw new HttpError(404, "Müşteri bulunamadı.");
    getRate(db, req.user.sid, b.rate_code);
    const r = db.prepare("INSERT INTO savings_accounts (store_id,customer_id,name,rate_code,target_mg) VALUES (?,?,?,?,?)").run(req.user.sid, b.customer_id, b.name, b.rate_code, b.target_mg ?? null);
    audit(db, req.user.sid, req.user.uid, "savings.create", "savings", Number(r.lastInsertRowid));
    return { id: Number(r.lastInsertRowid) };
  });

  app.get("/savings/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const a = db.prepare("SELECT a.*, c.name AS customer_name FROM savings_accounts a JOIN customers c ON c.id=a.customer_id WHERE a.id=? AND a.store_id=?").get(id, req.user.sid);
    if (!a) throw new HttpError(404, "Hesap bulunamadı.");
    return { account: a, movements: db.prepare("SELECT * FROM savings_movements WHERE account_id=? ORDER BY id DESC").all(id) };
  });

  /** TL yatırma: o anki satış kuruyla grama çevrilir, altın fiyatı sabitlenir */
  app.post("/savings/:id/deposit", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z.object({ amount_try: z.number().int().positive(), method: z.enum(["cash", "card", "transfer"]).nullable().optional() }).parse(req.body);
    const a = db.prepare("SELECT * FROM savings_accounts WHERE id=? AND store_id=? AND status='open'").get(id, req.user.sid) as
      | { rate_code: string; customer_id: number }
      | undefined;
    if (!a) throw new HttpError(404, "Açık hesap bulunamadı.");
    if (b.method === "cash") assertCashAllowed(getSettings(db, req.user.sid), b.amount_try);
    const rate = getRate(db, req.user.sid, a.rate_code);
    const perGram = rate.unit === "gram" ? rate.sell : Math.round((rate.sell * 1000) / (rate.weight_mg ?? 1000));
    const mg = mgOfTry(b.amount_try, perGram);
    db.prepare("INSERT INTO savings_movements (account_id,amount_try,rate,weight_mg,kind,method) VALUES (?,?,?,?,'deposit',?)").run(id, b.amount_try, perGram, mg, b.method ?? null);
    const total = (db.prepare("SELECT SUM(weight_mg) AS t FROM savings_movements WHERE account_id=?").get(id) as { t: number }).t;
    audit(db, req.user.sid, req.user.uid, "savings.deposit", "savings", id, b);
    await notify(db, a.customer_id, "savings_deposit", { gram: fmtG(mg), total: fmtG(total) });
    return { weight_mg: mg, rate: perGram, balance_mg: total };
  });

  /** Fiziki altın teslimi */
  app.post("/savings/:id/withdraw", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z.object({ weight_mg: z.number().int().positive() }).parse(req.body);
    const a = db.prepare("SELECT 1 FROM savings_accounts WHERE id=? AND store_id=?").get(id, req.user.sid);
    if (!a) throw new HttpError(404, "Hesap bulunamadı.");
    const bal = (db.prepare("SELECT COALESCE(SUM(weight_mg),0) AS t FROM savings_movements WHERE account_id=?").get(id) as { t: number }).t;
    if (b.weight_mg > bal) throw new HttpError(400, `Bakiye yetersiz (${fmtG(bal)} g).`);
    db.prepare("INSERT INTO savings_movements (account_id,amount_try,rate,weight_mg,kind) VALUES (?,0,0,?,'withdraw')").run(id, -b.weight_mg);
    audit(db, req.user.sid, req.user.uid, "savings.withdraw", "savings", id, b);
    return { balance_mg: bal - b.weight_mg };
  });

  /* ---------- Altın günü ---------- */
  app.get("/gold-days", async (req) =>
    db
      .prepare(
        `SELECT g.*, (SELECT COUNT(*) FROM gold_day_members m WHERE m.gold_day_id=g.id) AS members,
           (SELECT COUNT(*) FROM gold_day_payments p WHERE p.gold_day_id=g.id) AS payments
         FROM gold_days g WHERE g.store_id=? ORDER BY g.id DESC`,
      )
      .all(req.user.sid),
  );

  app.post("/gold-days", async (req) => {
    const b = z
      .object({
        name: z.string().min(2),
        per_member_mg: z.number().int().positive(),
        period: z.enum(["weekly", "monthly"]).default("monthly"),
        start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        member_ids: z.array(z.number().int()).min(2, "En az 2 üye gerekli"),
      })
      .parse(req.body);
    const id = db.transaction(() => {
      const r = db.prepare("INSERT INTO gold_days (store_id,name,per_member_mg,period,start_date) VALUES (?,?,?,?,?)").run(req.user.sid, b.name, b.per_member_mg, b.period, b.start_date);
      const gid = Number(r.lastInsertRowid);
      b.member_ids.forEach((cid, i) => {
        const ok = db.prepare("SELECT 1 FROM customers WHERE id=? AND store_id=?").get(cid, req.user.sid);
        if (!ok) throw new HttpError(404, `Müşteri bulunamadı (#${cid}).`);
        db.prepare("INSERT INTO gold_day_members (gold_day_id,customer_id,turn) VALUES (?,?,?)").run(gid, cid, i + 1);
      });
      return gid;
    })();
    audit(db, req.user.sid, req.user.uid, "goldday.create", "gold_day", id);
    return { id };
  });

  app.get("/gold-days/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const g = db.prepare("SELECT * FROM gold_days WHERE id=? AND store_id=?").get(id, req.user.sid) as
      | { start_date: string; period: string; per_member_mg: number }
      | undefined;
    if (!g) throw new HttpError(404, "Altın günü bulunamadı.");
    const members = db
      .prepare("SELECT m.*, c.name, c.phone FROM gold_day_members m JOIN customers c ON c.id=m.customer_id WHERE gold_day_id=? ORDER BY turn")
      .all(id) as { id: number; turn: number; name: string }[];
    const payments = db.prepare("SELECT * FROM gold_day_payments WHERE gold_day_id=?").all(id) as { round: number; member_id: number }[];
    const rounds = members.map((m) => {
      const d = new Date(g.start_date + "T00:00:00");
      if (g.period === "weekly") d.setDate(d.getDate() + (m.turn - 1) * 7);
      else d.setMonth(d.getMonth() + (m.turn - 1));
      const paid = payments.filter((p) => p.round === m.turn).map((p) => p.member_id);
      return {
        round: m.turn,
        date: d.toISOString().slice(0, 10),
        receiver: m.name,
        receiver_member_id: m.id,
        collected_mg: paid.length * g.per_member_mg,
        expected_mg: (members.length - 1) * g.per_member_mg,
        paid_member_ids: paid,
      };
    });
    return { goldDay: g, members, rounds };
  });

  app.post("/gold-days/:id/pay", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z.object({ round: z.number().int().positive(), member_id: z.number().int() }).parse(req.body);
    const g = db.prepare("SELECT * FROM gold_days WHERE id=? AND store_id=?").get(id, req.user.sid) as { per_member_mg: number } | undefined;
    if (!g) throw new HttpError(404, "Altın günü bulunamadı.");
    const receiver = db.prepare("SELECT id FROM gold_day_members WHERE gold_day_id=? AND turn=?").get(id, b.round) as { id: number } | undefined;
    if (!receiver) throw new HttpError(400, "Geçersiz tur.");
    if (receiver.id === b.member_id) throw new HttpError(400, "Sırası gelen üye kendi turunda ödeme yapmaz.");
    const m = db.prepare("SELECT 1 FROM gold_day_members WHERE id=? AND gold_day_id=?").get(b.member_id, id);
    if (!m) throw new HttpError(404, "Üye bulunamadı.");
    try {
      db.prepare("INSERT INTO gold_day_payments (gold_day_id,round,member_id,weight_mg) VALUES (?,?,?,?)").run(id, b.round, b.member_id, g.per_member_mg);
    } catch {
      throw new HttpError(409, "Bu üyenin bu turdaki ödemesi zaten alınmış.");
    }
    audit(db, req.user.sid, req.user.uid, "goldday.pay", "gold_day", id, b);
    return { ok: true };
  });
}
