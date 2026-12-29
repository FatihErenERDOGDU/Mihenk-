import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit, type DB } from "../db.js";
import { getSettings, hasOf, HttpError, requireModule, tryOfHas } from "../domain.js";

/**
 * Özel matrah: altının has bedeli KDV'ye girmez, KDV yalnızca aradaki farktan (işçilik) hesaplanır.
 * Fiyatlar KDV dahil olduğu için KDV iç yüzdeyle ayrılır.
 */
export function invoiceAmounts(totalTry: number, goldTry: number, vatPercent: number) {
  const gold = Math.min(goldTry, totalTry);
  const margin = totalTry - gold;
  const vat = Math.round((margin * vatPercent) / (100 + vatPercent));
  return { gold_try: gold, base_try: margin - vat, vat_try: vat };
}

export function amountsOfSale(db: DB, sid: number, sale: { id: number; total_try: number; has_rate: number }) {
  const items = db.prepare("SELECT weight_mg, milyem, qty FROM sale_items WHERE sale_id=?").all(sale.id) as { weight_mg: number; milyem: number; qty: number }[];
  const gold = items.reduce((a, i) => a + tryOfHas(hasOf(i.weight_mg, i.milyem) * i.qty, sale.has_rate), 0);
  const vatPercent = Number(getSettings(db, sid).vat_rate_percent);
  return { ...invoiceAmounts(sale.total_try, gold, vatPercent), vat_percent: vatPercent };
}

/** Fatura hazırlığı. Resmî belge entegratör veya GİB portalında kesilir; buraya resmî numarası işlenir. */
export async function invoiceRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);
  app.addHook("preHandler", async (req) => requireModule(db, req.user.sid, "invoice"));

  app.get("/invoices", async (req) => ({
    invoices: db.prepare("SELECT i.*, s.status AS sale_status, s.channel, s.birfatura_at FROM invoices i JOIN sales s ON s.id=i.sale_id WHERE i.store_id=? ORDER BY i.id DESC LIMIT 300").all(req.user.sid),
    birfatura: db.prepare("SELECT require_approval, include_marketplaces FROM birfatura WHERE store_id=? AND enabled=1 AND token_hash IS NOT NULL").get(req.user.sid) ?? null,
    pending: db
      .prepare(
        `SELECT s.id, s.created_at, s.total_try, s.channel, s.birfatura_at, s.paid_at, c.name AS customer_name, c.tc_no, c.vkn, c.address, c.kind,
           (SELECT group_concat(description, ', ') FROM sale_items WHERE sale_id=s.id) AS items
         FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
         WHERE s.store_id=? AND s.status='completed' AND s.invoice_status='none' ORDER BY s.created_at DESC, s.id DESC LIMIT 300`,
      )
      .all(req.user.sid),
  }));

  app.get("/invoices/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const invoice = db.prepare("SELECT * FROM invoices WHERE id=? AND store_id=?").get(id, req.user.sid) as { sale_id: number } | undefined;
    if (!invoice) throw new HttpError(404, "Fatura bulunamadı.");
    return {
      invoice,
      items: db.prepare("SELECT * FROM sale_items WHERE sale_id=?").all(invoice.sale_id),
      store: db.prepare("SELECT name, vkn FROM stores WHERE id=?").get(req.user.sid),
    };
  });

  app.post("/invoices", async (req) => {
    const b = z
      .object({
        sale_id: z.number().int(),
        kind: z.enum(["earsiv", "efatura"]).default("earsiv"),
        buyer_name: z.string().trim().min(2, "Alıcı adı girin"),
        buyer_tax_no: z.string().regex(/^(\d{10}|\d{11})$/, "VKN 10, T.C. kimlik no 11 haneli olmalı").nullable().optional(),
        buyer_address: z.string().nullable().optional(),
      })
      .parse(req.body);
    if (b.kind === "efatura" && !b.buyer_tax_no) throw new HttpError(400, "e-Fatura için alıcının VKN veya T.C. kimlik numarası gerekli.");
    const sale = db.prepare("SELECT * FROM sales WHERE id=? AND store_id=?").get(b.sale_id, req.user.sid) as
      | { id: number; status: string; invoice_status: string; total_try: number; has_rate: number; paid_at: string | null }
      | undefined;
    if (!sale) throw new HttpError(404, "Satış bulunamadı.");
    if (sale.status !== "completed") throw new HttpError(409, "İptal edilmiş satışa fatura hazırlanamaz.");
    if (sale.invoice_status !== "none") throw new HttpError(409, "Bu satışın faturası zaten var.");
    if (!sale.paid_at) throw new HttpError(409, "Bu satışın ödemesi henüz onaylanmadı. Önce ödemenin geldiğini onaylayın.");
    const a = amountsOfSale(db, req.user.sid, sale);
    const id = db.transaction(() => {
      const r = db
        .prepare(
          `INSERT INTO invoices (store_id,sale_id,user_id,kind,buyer_name,buyer_tax_no,buyer_address,total_try,gold_try,base_try,vat_try,vat_percent)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(req.user.sid, sale.id, req.user.uid, b.kind, b.buyer_name, b.buyer_tax_no ?? null, b.buyer_address || null, sale.total_try, a.gold_try, a.base_try, a.vat_try, a.vat_percent);
      db.prepare("UPDATE sales SET invoice_status='draft' WHERE id=?").run(sale.id);
      return Number(r.lastInsertRowid);
    })();
    audit(db, req.user.sid, req.user.uid, "invoice.create", "invoice", id, { sale_id: sale.id });
    return { id };
  });

  /** Taslağı onaylar: BirFatura bir sonraki sipariş çekişinde alıp faturayı keser */
  app.post("/invoices/:id/approve", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const inv = db
      .prepare("SELECT i.status, i.approved_at, s.channel, s.created_at FROM invoices i JOIN sales s ON s.id=i.sale_id WHERE i.id=? AND i.store_id=?")
      .get(id, req.user.sid) as { status: string; approved_at: string | null; channel: string; created_at: string } | undefined;
    if (!inv) throw new HttpError(404, "Fatura bulunamadı.");
    if (inv.status !== "draft" || inv.approved_at) throw new HttpError(409, "Yalnızca onaylanmamış taslak onaylanabilir.");
    const cfg = db.prepare("SELECT start_date, include_marketplaces FROM birfatura WHERE store_id=? AND enabled=1 AND token_hash IS NOT NULL").get(req.user.sid) as { start_date: string; include_marketplaces: number } | undefined;
    if (!cfg) throw new HttpError(409, "BirFatura bağlı değil. Entegrasyonlar sayfasından bağlayın ya da faturayı elle kesip numarasını yazın.");
    if (inv.created_at < cfg.start_date) throw new HttpError(409, "Bu satış BirFatura başlangıç tarihinden önce yapılmış, gönderilemez.");
    if (inv.channel !== "store" && !cfg.include_marketplaces) throw new HttpError(409, "Pazaryeri satışlarının BirFatura'ya gönderimi kapalı.");
    db.prepare("UPDATE invoices SET approved_at=datetime('now','localtime') WHERE id=?").run(id);
    audit(db, req.user.sid, req.user.uid, "invoice.approve", "invoice", id);
    return { ok: true };
  });

  app.post("/invoices/:id/issue", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const { official_no } = z
      .object({ official_no: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3}\d{13}$/, "Fatura no 3 karakter ve 13 rakamdan oluşur (ör. ABC2026000000001)") })
      .parse(req.body);
    const inv = db.prepare("SELECT * FROM invoices WHERE id=? AND store_id=?").get(id, req.user.sid) as { status: string; sale_id: number } | undefined;
    if (!inv) throw new HttpError(404, "Fatura bulunamadı.");
    if (inv.status !== "draft") throw new HttpError(409, "Yalnızca taslak fatura kesildi olarak işaretlenir.");
    if (db.prepare("SELECT 1 FROM invoices WHERE store_id=? AND official_no=? AND status='sent'").get(req.user.sid, official_no)) throw new HttpError(409, "Bu fatura numarası zaten kayıtlı.");
    db.transaction(() => {
      db.prepare("UPDATE invoices SET status='sent', official_no=?, issued_at=datetime('now','localtime') WHERE id=?").run(official_no, id);
      db.prepare("UPDATE sales SET invoice_status='sent' WHERE id=?").run(inv.sale_id);
    })();
    audit(db, req.user.sid, req.user.uid, "invoice.issue", "invoice", id, { official_no });
    return { ok: true };
  });

  app.post("/invoices/:id/cancel", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const inv = db.prepare("SELECT * FROM invoices WHERE id=? AND store_id=?").get(id, req.user.sid) as { status: string; sale_id: number } | undefined;
    if (!inv) throw new HttpError(404, "Fatura bulunamadı.");
    if (inv.status === "cancelled") throw new HttpError(409, "Fatura zaten iptal.");
    db.transaction(() => {
      db.prepare("UPDATE invoices SET status='cancelled' WHERE id=?").run(id);
      db.prepare("UPDATE sales SET invoice_status='none' WHERE id=?").run(inv.sale_id);
    })();
    audit(db, req.user.sid, req.user.uid, "invoice.cancel", "invoice", id, { was: inv.status });
    return { ok: true };
  });
}
