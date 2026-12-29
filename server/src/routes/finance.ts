import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../app.js";
import { audit, type DB } from "../db.js";
import { assertCashAllowed, getSettings, HttpError } from "../domain.js";
import { COST_TRY, FEES } from "./sales.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih geçersiz");
const range = z.object({ from: day, to: day });

/**
 * Kasadaki tüm nakit hareketleri tek listede. Satış, alış, gider ve cari kayıtlarından
 * türetilir; kasaya ayrıca yazılmadığı için iki kayıt birbirinden ayrı düşemez.
 * Her alt sorgu tek parametre (mağaza no) alır.
 */
const CASH_SOURCES = [
  `SELECT s.created_at AS at, 'sale' AS kind, 'Satış #' || s.id AS label, p.amount_try AS amount
   FROM sale_payments p JOIN sales s ON s.id=p.sale_id WHERE s.store_id=? AND s.status='completed' AND p.method='cash' AND p.amount_try<>0`,
  `SELECT l.created_at, 'ledger', c.name || COALESCE(' · ' || l.note, ''), -l.amount
   FROM ledger l JOIN customers c ON c.id=l.customer_id WHERE l.store_id=? AND l.currency='TRY' AND l.method='cash'`,
  `SELECT m.created_at, 'savings', c.name || ' · ' || a.name, m.amount_try
   FROM savings_movements m JOIN savings_accounts a ON a.id=m.account_id JOIN customers c ON c.id=a.customer_id
   WHERE a.store_id=? AND m.kind='deposit' AND m.method='cash'`,
  `SELECT issued_at, 'voucher', 'Gider pusulası · ' || seller_name, -(total_try - withholding_try)
   FROM expense_vouchers WHERE store_id=? AND status='issued' AND payment_method='cash'`,
  `SELECT p.created_at, 'purchase', 'Toptancı alışı · ' || c.name, -p.total_try
   FROM purchases p JOIN customers c ON c.id=p.supplier_id WHERE p.store_id=? AND p.status='active' AND p.payment='cash'`,
  `SELECT expense_date || ' ' || time(created_at), 'expense', category || COALESCE(' · ' || description, ''), -amount_try
   FROM expenses WHERE store_id=? AND status='active' AND method='cash'`,
  `SELECT created_at, kind, COALESCE(note, ''), amount_try FROM cash_movements WHERE store_id=?`,
];
const CASH = CASH_SOURCES.join(" UNION ALL ");
const sids = (sid: number) => CASH_SOURCES.map(() => sid);

export function cashBalance(db: DB, sid: number) {
  return (db.prepare(`SELECT COALESCE(SUM(amount),0) AS t FROM (${CASH})`).get(...sids(sid)) as { t: number }).t;
}

export async function financeRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);

  /* ---------- Giderler ---------- */
  app.get("/expenses", async (req) => {
    const { from, to } = range.parse(req.query);
    const args = [req.user.sid, from, to];
    return {
      rows: db
        .prepare(
          `SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id=e.user_id
           WHERE e.store_id=? AND e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date DESC, e.id DESC LIMIT 1000`,
        )
        .all(...args),
      byCategory: db
        .prepare(
          `SELECT category, COUNT(*) AS count, SUM(amount_try) AS total_try FROM expenses
           WHERE store_id=? AND expense_date BETWEEN ? AND ? AND status='active' GROUP BY category ORDER BY total_try DESC`,
        )
        .all(...args),
    };
  });

  app.post("/expenses", async (req) => {
    const b = z
      .object({
        category: z.string().trim().min(2, "Gider türü seçin"),
        description: z.string().nullable().optional(),
        amount_try: z.number().int().positive("Tutar sıfırdan büyük olmalı"),
        method: z.enum(["cash", "card", "transfer"]),
        expense_date: day,
      })
      .parse(req.body);
    if (b.method === "cash") assertCashAllowed(getSettings(db, req.user.sid), b.amount_try);
    const r = db
      .prepare("INSERT INTO expenses (store_id,branch_id,user_id,category,description,amount_try,method,expense_date) VALUES (?,?,?,?,?,?,?,?)")
      .run(req.user.sid, req.user.bid, req.user.uid, b.category, b.description || null, b.amount_try, b.method, b.expense_date);
    audit(db, req.user.sid, req.user.uid, "expense.create", "expense", Number(r.lastInsertRowid), b);
    return { id: Number(r.lastInsertRowid) };
  });

  app.post("/expenses/:id/cancel", async (req) => {
    requireRole(req, "owner", "manager");
    const id = Number((req.params as { id: string }).id);
    const r = db.prepare("UPDATE expenses SET status='cancelled' WHERE id=? AND store_id=? AND status='active'").run(id, req.user.sid);
    if (!r.changes) throw new HttpError(404, "Aktif gider bulunamadı.");
    audit(db, req.user.sid, req.user.uid, "expense.cancel", "expense", id);
    return { ok: true };
  });

  /* ---------- Kasa ---------- */
  app.get("/cash", async (req) => {
    const { from, to } = range.parse(req.query);
    const sid = req.user.sid;
    const total = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN date(at) < ? THEN amount END),0) AS opening,
                COALESCE(SUM(CASE WHEN date(at) BETWEEN ? AND ? AND amount>0 THEN amount END),0) AS total_in,
                COALESCE(SUM(CASE WHEN date(at) BETWEEN ? AND ? AND amount<0 THEN -amount END),0) AS total_out
         FROM (${CASH})`,
      )
      .get(from, from, to, from, to, ...sids(sid)) as { opening: number; total_in: number; total_out: number };
    return {
      balance: cashBalance(db, sid),
      ...total,
      closing: total.opening + total.total_in - total.total_out,
      rows: db.prepare(`SELECT * FROM (${CASH}) WHERE date(at) BETWEEN ? AND ? ORDER BY at DESC LIMIT 1000`).all(...sids(sid), from, to),
      counts: db
        .prepare("SELECT k.*, u.name AS user_name FROM cash_counts k LEFT JOIN users u ON u.id=k.user_id WHERE k.store_id=? ORDER BY k.id DESC LIMIT 10")
        .all(sid),
    };
  });

  app.post("/cash/movements", async (req) => {
    requireRole(req, "owner", "manager");
    const b = z
      .object({ kind: z.enum(["opening", "in", "out"]), amount_try: z.number().int().positive("Tutar sıfırdan büyük olmalı"), note: z.string().nullable().optional() })
      .parse(req.body);
    const amount = b.kind === "out" ? -b.amount_try : b.amount_try;
    const r = db.prepare("INSERT INTO cash_movements (store_id,user_id,kind,amount_try,note) VALUES (?,?,?,?,?)").run(req.user.sid, req.user.uid, b.kind, amount, b.note || null);
    audit(db, req.user.sid, req.user.uid, "cash.movement", "cash", Number(r.lastInsertRowid), b);
    return { balance: cashBalance(db, req.user.sid) };
  });

  /** Gün sonu sayımı: fark varsa kasa, sayılan tutara eşitlenir ve fark kayıtta kalır. */
  app.post("/cash/count", async (req) => {
    const b = z.object({ counted_try: z.number().int().nonnegative(), note: z.string().nullable().optional() }).parse(req.body);
    const sid = req.user.sid;
    return db.transaction(() => {
      const expected = cashBalance(db, sid);
      const diff = b.counted_try - expected;
      db.prepare("INSERT INTO cash_counts (store_id,user_id,expected_try,counted_try,note) VALUES (?,?,?,?,?)").run(sid, req.user.uid, expected, b.counted_try, b.note || null);
      if (diff) db.prepare("INSERT INTO cash_movements (store_id,user_id,kind,amount_try,note) VALUES (?,?,'count',?,?)").run(sid, req.user.uid, diff, b.note || null);
      audit(db, sid, req.user.uid, "cash.count", "cash", undefined, { expected, counted: b.counted_try, diff });
      return { expected_try: expected, counted_try: b.counted_try, diff_try: diff };
    })();
  });

  /* ---------- Kar-Zarar ---------- */
  app.get("/reports/profit", async (req) => {
    requireRole(req, "owner", "manager");
    const { from, to, channel, group } = range.extend({ channel: z.string().default(""), group: z.enum(["day", "week", "month"]).default("month") }).parse(req.query);
    const args = [req.user.sid, from, to];
    const saleArgs = [...args, channel, channel];
    const SALES = `FROM sales s LEFT JOIN marketplace_orders m ON m.sale_id=s.id
                   WHERE s.store_id=? AND s.status='completed' AND date(s.created_at) BETWEEN ? AND ? AND (?='' OR s.channel=?)`;
    // Hafta pazartesi başlar
    const periodOf = (col: string) => ({ day: `date(${col})`, week: `date(${col},'weekday 0','-6 days')`, month: `strftime('%Y-%m',${col})` })[group];
    const SUMS = `COUNT(*) AS count, COALESCE(SUM(s.total_try),0) AS revenue, COALESCE(SUM(${COST_TRY}),0) AS cost,
                  COALESCE(SUM(m.commission_try),0) AS commission, COALESCE(SUM(m.shipping_try),0) AS shipping,
                  COALESCE(SUM(m.service_try),0) AS service, COALESCE(SUM(m.collection_try),0) AS collection, COALESCE(SUM(${FEES}),0) AS fees`;
    type Sums = { count: number; revenue: number; cost: number; commission: number; shipping: number; service: number; collection: number; fees: number };
    const gross = (x: Sums) => x.revenue - x.cost - x.fees;

    const total = db.prepare(`SELECT ${SUMS} ${SALES}`).get(...saleArgs) as Sums;
    const channels = db.prepare(`SELECT s.channel, ${SUMS} ${SALES} GROUP BY s.channel ORDER BY revenue DESC`).all(...saleArgs) as (Sums & { channel: string })[];
    const saleRows = db.prepare(`SELECT ${periodOf("s.created_at")} AS period, s.channel, ${SUMS} ${SALES} GROUP BY period, s.channel`).all(...saleArgs) as (Sums & { period: string; channel: string })[];
    // Kira, maaş gibi giderler tek bir kanala ait değildir; kanal seçilince hesaba katılmaz
    const expArgs = channel ? [0, from, to] : args;
    const EXP = "FROM expenses WHERE store_id=? AND expense_date BETWEEN ? AND ? AND status='active'";
    const expenses = db.prepare(`SELECT category, SUM(amount_try) AS total ${EXP} GROUP BY category ORDER BY total DESC`).all(...expArgs) as { category: string; total: number }[];
    const expRows = db.prepare(`SELECT ${periodOf("expense_date")} AS period, SUM(amount_try) AS total ${EXP} GROUP BY period`).all(...expArgs) as { period: string; total: number }[];

    const expenseTotal = expenses.reduce((a, e) => a + e.total, 0);
    const periods = [...new Set([...saleRows, ...expRows].map((m) => m.period))].sort().reverse().map((period) => {
      const rows = saleRows.filter((x) => x.period === period);
      const e = expRows.find((x) => x.period === period)?.total ?? 0;
      const g = rows.reduce((a, r) => a + gross(r), 0);
      return {
        period,
        count: rows.reduce((a, r) => a + r.count, 0),
        revenue: rows.reduce((a, r) => a + r.revenue, 0),
        gross: g,
        expenses: e,
        net: g - e,
        channels: Object.fromEntries(rows.map((r) => [r.channel, { revenue: r.revenue, gross: gross(r) }])),
      };
    });
    return { ...total, gross: gross(total), expenses: expenseTotal, net: gross(total) - expenseTotal, byExpense: expenses, channels: channels.map((c) => ({ ...c, gross: gross(c) })), periods };
  });
}
