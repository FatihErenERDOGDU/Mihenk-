import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../db.js";
import { assertCashAllowed, getSettings, HttpError, trackingCode } from "../domain.js";
import { notify } from "../notify.js";

const STATUS_TEXT: Record<string, string> = {
  received: "Teslim alındı",
  in_workshop: "Atölyede",
  ready: "Hazır, teslim alabilirsiniz",
  delivered: "Teslim edildi",
  cancelled: "İptal edildi",
};

export async function jobRoutes(app: FastifyInstance) {
  const db = app.db;

  // Müşterinin takip kodu ile durum sorgulaması (giriş gerekmez, kişisel veri döndürmez)
  app.get("/public/jobs/:code", async (req) => {
    const { code } = req.params as { code: string };
    const j = db
      .prepare("SELECT j.kind, j.title, j.status, j.due_date, j.updated_at, s.name AS store FROM jobs j JOIN stores s ON s.id=j.store_id WHERE j.tracking_code=?")
      .get(code.toUpperCase()) as { status: string } | undefined;
    if (!j) throw new HttpError(404, "Takip kodu bulunamadı.");
    return { ...j, status_text: STATUS_TEXT[j.status] };
  });

  app.register(async (priv) => {
    priv.addHook("preHandler", app.auth);

    priv.get("/jobs", async (req) => {
      const { status, kind } = req.query as { status?: string; kind?: string };
      const where = ["j.store_id=?"];
      const args: unknown[] = [req.user.sid];
      if (status === "open") where.push("j.status NOT IN ('delivered','cancelled')");
      else if (status) {
        where.push("j.status=?");
        args.push(status);
      }
      if (kind) {
        where.push("j.kind=?");
        args.push(kind);
      }
      return db
        .prepare(
          `SELECT j.*, c.name AS customer_name, c.phone AS customer_phone, w.name AS workshop_name,
             (j.status NOT IN ('delivered','cancelled') AND j.due_date < date('now','localtime')) AS late
           FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN customers w ON w.id=j.workshop_id
           WHERE ${where.join(" AND ")} ORDER BY j.due_date IS NULL, j.due_date, j.id DESC LIMIT 300`,
        )
        .all(...args);
    });

    priv.post("/jobs", async (req) => {
      const b = z
        .object({
          customer_id: z.number().int(),
          kind: z.enum(["repair", "order"]),
          title: z.string().min(2),
          description: z.string().optional(),
          weight_in_mg: z.number().int().positive().optional(),
          milyem: z.number().int().optional(),
          size: z.string().optional(),
          workshop_id: z.number().int().nullable().optional(),
          estimate_try: z.number().int().nonnegative().default(0),
          deposit_try: z.number().int().nonnegative().default(0),
          deposit_method: z.enum(["cash", "card", "transfer"]).nullable().optional(),
          due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);
      const c = db.prepare("SELECT id FROM customers WHERE id=? AND store_id=?").get(b.customer_id, req.user.sid);
      if (!c) throw new HttpError(404, "Müşteri bulunamadı.");
      if (b.deposit_method === "cash" && b.deposit_try) assertCashAllowed(getSettings(db, req.user.sid), b.deposit_try);
      const code = trackingCode();
      const id = db.transaction(() => {
        const r = db
          .prepare(
            `INSERT INTO jobs (store_id,branch_id,customer_id,kind,title,description,weight_in_mg,milyem,size,workshop_id,estimate_try,deposit_try,due_date,tracking_code)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            req.user.sid,
            req.user.bid,
            b.customer_id,
            b.kind,
            b.title,
            b.description ?? null,
            b.weight_in_mg ?? null,
            b.milyem ?? null,
            b.size ?? null,
            b.workshop_id ?? null,
            b.estimate_try,
            b.deposit_try,
            b.due_date ?? null,
            code,
          );
        const jid = Number(r.lastInsertRowid);
        // Kapora müşteriye borç olarak (bizim borcumuz) cariye işlenir
        if (b.deposit_try > 0)
          db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,ref_type,ref_id,user_id,note,method) VALUES (?,?,?,?,?,?,?,?,?,?)").run(
            req.user.sid,
            b.customer_id,
            "TRY",
            -b.deposit_try,
            "deposit_in",
            "job",
            jid,
            req.user.uid,
            `${b.title} kaporası`,
            b.deposit_method ?? null,
          );
        return jid;
      })();
      audit(db, req.user.sid, req.user.uid, "job.create", "job", id);
      await notify(db, b.customer_id, "job_created", { title: b.title, code });
      return { id, tracking_code: code };
    });

    priv.patch("/jobs/:id", async (req) => {
      const id = Number((req.params as { id: string }).id);
      const b = z
        .object({
          status: z.enum(["received", "in_workshop", "ready", "delivered", "cancelled"]).optional(),
          workshop_id: z.number().int().nullable().optional(),
          due_date: z.string().optional(),
          estimate_try: z.number().int().nonnegative().optional(),
        })
        .parse(req.body);
      const j = db.prepare("SELECT * FROM jobs WHERE id=? AND store_id=?").get(id, req.user.sid) as { customer_id: number; title: string; tracking_code: string } | undefined;
      if (!j) throw new HttpError(404, "İş bulunamadı.");
      const sent = req.body as Record<string, unknown>;
      const keys = (Object.keys(b) as (keyof typeof b)[]).filter((k) => k in sent);
      if (keys.length)
        db.prepare(`UPDATE jobs SET ${keys.map((k) => `${k}=?`).join(",")}, updated_at=datetime('now','localtime') WHERE id=?`).run(...keys.map((k) => b[k] ?? null), id);
      audit(db, req.user.sid, req.user.uid, "job.update", "job", id, b);
      if (b.status === "ready") await notify(db, j.customer_id, "job_ready", { title: j.title, code: j.tracking_code });
      return { ok: true };
    });
  });
}
