import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../db.js";
import { assertCashAllowed, getSettings, HttpError } from "../domain.js";
import { screenSanctions } from "../sanctions.js";

const customerSchema = z.object({
  kind: z.enum(["person", "company", "supplier", "workshop"]).default("person"),
  name: z.string().min(2),
  tc_no: z
    .string()
    .regex(/^\d{11}$/, "T.C. kimlik no 11 haneli olmalı")
    .nullable()
    .optional(),
  vkn: z
    .string()
    .regex(/^\d{10}$/, "VKN 10 haneli olmalı")
    .nullable()
    .optional(),
  phone: z.string().nullable().optional(),
  email: z.string().email("E-posta geçersiz").nullable().optional(),
  active: z.boolean().optional(),
  address: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  town: z.string().nullable().optional(),
  tax_office: z.string().nullable().optional(),
  birth_date: z.string().nullable().optional(),
  risk: z.enum(["low", "medium", "high"]).optional(),
  marketing_consent: z.boolean().optional(),
  note: z.string().nullable().optional(),
});

/** T.C. kimlik numarası algoritma kontrolü */
export function validTcNo(tc: string) {
  if (!/^[1-9]\d{10}$/.test(tc)) return false;
  const d = tc.split("").map(Number);
  const d10 = ((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return (d10 + 10) % 10 === d[9] && d11 === d[10];
}

export function balancesOf(db: FastifyInstance["db"], customerId: number) {
  const rows = db.prepare("SELECT currency, COALESCE(SUM(amount),0) AS total FROM ledger WHERE customer_id=? GROUP BY currency").all(customerId) as {
    currency: string;
    total: number;
  }[];
  const out: Record<string, number> = { TRY: 0, HAS: 0, USD: 0, EUR: 0 };
  for (const r of rows) out[r.currency] = r.total;
  return out;
}

export async function customerRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  app.get("/customers", async (req) => {
    const { q, kind, active, channel } = req.query as { q?: string; kind?: string; active?: string; channel?: string };
    const where = ["c.store_id=?"];
    const args: unknown[] = [req.user.sid];
    if (q) {
      where.push("(c.name LIKE ? OR c.phone LIKE ? OR c.tc_no LIKE ? OR c.email LIKE ? OR printf('MUS-%05d', c.id) LIKE ?)");
      args.push(`%${q}%`, `%${q}%`, `${q}%`, `%${q}%`, `%${q}%`);
    }
    if (active === "0" || active === "1") {
      where.push("c.active=?");
      args.push(Number(active));
    }
    if (channel) {
      where.push("(c.channel=? OR EXISTS (SELECT 1 FROM sales s WHERE s.customer_id=c.id AND s.channel=? AND s.status='completed'))");
      args.push(channel, channel);
    }
    if (kind) {
      where.push("c.kind=?");
      args.push(kind);
    }
    return db
      .prepare(
        `SELECT c.*, printf('MUS-%05d', c.id) AS code,
          (SELECT COALESCE(SUM(amount),0) FROM ledger l WHERE l.customer_id=c.id AND currency='TRY') AS bal_try,
          (SELECT COALESCE(SUM(amount),0) FROM ledger l WHERE l.customer_id=c.id AND currency='HAS') AS bal_has,
          (SELECT COUNT(*) FROM sales s WHERE s.customer_id=c.id AND s.status='completed') AS sale_count
         FROM customers c WHERE ${where.join(" AND ")} ORDER BY c.name LIMIT 300`,
      )
      .all(...args);
  });

  app.get("/customers/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const c = db.prepare("SELECT * FROM customers WHERE id=? AND store_id=?").get(id, req.user.sid);
    if (!c) throw new HttpError(404, "Müşteri bulunamadı.");
    return {
      customer: c,
      balances: balancesOf(db, id),
      ledger: db.prepare("SELECT l.*, u.name AS user_name FROM ledger l LEFT JOIN users u ON u.id=l.user_id WHERE customer_id=? ORDER BY l.id DESC LIMIT 200").all(id),
      sales: db.prepare("SELECT id,total_try,total_has_mg,created_at,status FROM sales WHERE customer_id=? ORDER BY id DESC LIMIT 50").all(id),
      jobs: db.prepare("SELECT id,kind,title,status,due_date,tracking_code FROM jobs WHERE customer_id=? ORDER BY id DESC LIMIT 50").all(id),
      kyc: db.prepare("SELECT * FROM kyc_checks WHERE customer_id=? ORDER BY id DESC LIMIT 20").all(id),
    };
  });

  app.post("/customers", async (req) => {
    const b = customerSchema.parse(req.body);
    if (b.tc_no && !validTcNo(b.tc_no)) throw new HttpError(400, "T.C. kimlik numarası geçersiz.");
    const r = db
      .prepare(
        `INSERT INTO customers (store_id,kind,name,tc_no,vkn,phone,address,city,birth_date,risk,marketing_consent,note,email,town,tax_office)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        req.user.sid,
        b.kind,
        b.name,
        b.tc_no ?? null,
        b.vkn ?? null,
        b.phone ?? null,
        b.address ?? null,
        b.city ?? null,
        b.birth_date ?? null,
        b.risk ?? "low",
        b.marketing_consent ? 1 : 0,
        b.note ?? null,
        b.email ?? null,
        b.town ?? null,
        b.tax_office ?? null,
      );
    audit(db, req.user.sid, req.user.uid, "customer.create", "customer", Number(r.lastInsertRowid));
    return { id: Number(r.lastInsertRowid) };
  });

  app.put("/customers/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = customerSchema.partial().parse(req.body);
    if (b.tc_no && !validTcNo(b.tc_no)) throw new HttpError(400, "T.C. kimlik numarası geçersiz.");
    const exists = db.prepare("SELECT 1 FROM customers WHERE id=? AND store_id=?").get(id, req.user.sid);
    if (!exists) throw new HttpError(404, "Müşteri bulunamadı.");
    const sent = req.body as Record<string, unknown>;
    const keys = (Object.keys(b) as (keyof typeof b)[]).filter((k) => k in sent);
    if (keys.length)
      db.prepare(`UPDATE customers SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).run(
        ...keys.map((k) => (typeof b[k] === "boolean" ? (b[k] ? 1 : 0) : (b[k] ?? null))),
        id,
      );
    audit(db, req.user.sid, req.user.uid, "customer.update", "customer", id);
    return { ok: true };
  });

  /** Elle cari hareket: tahsilat, ödeme, emanet altın alma/teslim, devir */
  app.post("/customers/:id/ledger", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z
      .object({
        currency: z.enum(["TRY", "HAS", "USD", "EUR"]),
        amount: z.number().int().refine((v) => v !== 0, "Tutar sıfır olamaz"),
        kind: z.enum(["collection", "payment", "deposit_in", "deposit_out", "opening", "adjustment"]),
        // TL hareketlerde ödeme şekli; nakit olan kasaya da yansır
        method: z.enum(["cash", "card", "transfer"]).nullable().optional(),
        note: z.string().optional(),
      })
      .parse(req.body);
    const exists = db.prepare("SELECT 1 FROM customers WHERE id=? AND store_id=?").get(id, req.user.sid);
    if (!exists) throw new HttpError(404, "Müşteri bulunamadı.");
    // İşaret kuralı: tahsilat ve emanet alma müşterinin borcunu azaltır (negatif)
    const sign = { collection: -1, deposit_in: -1, payment: 1, deposit_out: 1, opening: 1, adjustment: 1 }[b.kind];
    const amount = b.kind === "opening" || b.kind === "adjustment" ? b.amount : sign * Math.abs(b.amount);
    const moves = b.kind !== "opening" && b.kind !== "adjustment";
    const method = b.currency === "TRY" && moves ? (b.method ?? null) : null;
    if (method === "cash") assertCashAllowed(getSettings(db, req.user.sid), Math.abs(amount));
    const r = db
      .prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,note,user_id,method) VALUES (?,?,?,?,?,?,?,?)")
      .run(req.user.sid, id, b.currency, amount, b.kind, b.note ?? null, req.user.uid, method);
    audit(db, req.user.sid, req.user.uid, "ledger.create", "customer", id, b);
    return { id: Number(r.lastInsertRowid), balances: balancesOf(db, id) };
  });

  /** Kimlik tespiti + yaptırım taraması (MASAK) */
  app.post("/customers/:id/kyc", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z
      .object({
        method: z.enum(["manual", "nfc"]),
        doc_no: z.string().min(3),
        informed_kvkk: z.literal(true, { message: "Müşteri KVKK metniyle bilgilendirilmeli" }),
      })
      .parse(req.body);
    const c = db.prepare("SELECT * FROM customers WHERE id=? AND store_id=?").get(id, req.user.sid) as
      | { name: string; tc_no: string | null; vkn: string | null; birth_date: string | null }
      | undefined;
    if (!c) throw new HttpError(404, "Müşteri bulunamadı.");
    if (!c.tc_no && !c.vkn) throw new HttpError(400, "Kimlik tespiti için T.C. kimlik no veya VKN gerekli.");
    const screen = screenSanctions(c.name, c.birth_date);
    db.transaction(() => {
      db.prepare("INSERT INTO kyc_checks (store_id,customer_id,user_id,method,doc_no,sanctions_result,informed_kvkk) VALUES (?,?,?,?,?,?,1)").run(
        req.user.sid,
        id,
        req.user.uid,
        b.method,
        b.doc_no,
        screen.result,
      );
      if (screen.result === "clear")
        db.prepare("UPDATE customers SET kyc_verified_at=datetime('now','localtime'), kyc_method=?, id_doc_no=? WHERE id=?").run(b.method, b.doc_no, id);
      else db.prepare("UPDATE customers SET risk='high' WHERE id=?").run(id);
    })();
    audit(db, req.user.sid, req.user.uid, "kyc.check", "customer", id, { method: b.method, result: screen.result });
    return screen;
  });
}
