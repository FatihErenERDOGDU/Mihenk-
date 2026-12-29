import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z, ZodError } from "zod";
import { requireRole } from "../app.js";
import { audit, type DB } from "../db.js";
import { getSettings, HttpError } from "../domain.js";
import { amountsOfSale } from "./invoices.js";

/**
 * BirFatura "Özel Entegrasyon API": istekleri BirFatura atar, Mihenk cevaplar.
 * Sözleşme: https://developers.birfatura.com/dokuman/ozel-entegrasyon-api (v1.0)
 * Alan adları büyük/küçük harf dahil oradaki modelle aynı olmalıdır.
 */

interface Config {
  store_id: number;
  token_hash: string | null;
  enabled: number;
  start_date: string;
  include_marketplaces: number;
  require_approval: number;
  city: string | null;
  town: string | null;
  phone: string | null;
  last_call_at: string | null;
  last_call: string | null;
}

const STATUS = { toInvoice: 1, shipped: 2 } as const;
const ORDER_STATUS = [
  { Id: STATUS.toInvoice, Value: "Faturalanacak" },
  { Id: STATUS.shipped, Value: "Kargolandı" },
];
const PAYMENTS: Record<string, { Id: number; Value: string }> = {
  cash: { Id: 1, Value: "Nakit" },
  card: { Id: 2, Value: "Kredi Kartı" },
  transfer: { Id: 3, Value: "Banka EFT-Havale" },
  installment: { Id: 4, Value: "Taksitli Kredi Kartı" },
  account: { Id: 5, Value: "Veresiye (Cari)" },
  gold: { Id: 6, Value: "Altınla Ödeme" },
};
const MIXED_PAYMENT = { Id: 7, Value: "Parçalı Ödeme" };

const hashToken = (token: string) => createHash("sha256").update(token.trim().toLowerCase()).digest("hex");
const tl = (kurus: number) => kurus / 100;

/** "16.07.2026 14:27:09" → "2026-07-16 14:27:09" (veritabanı biçimi) */
export function parseDate(v: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}`;
  const d = new Date(`${iso}Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso.replace("T", " ") : null;
}
const formatDate = (v: string) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)} ${v.slice(11, 19)}`;

/** Tutarı ağırlıklara göre tam sayı paylara böler; payların toplamı her zaman tutara eşittir. */
function share(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, w) => a + w, 0);
  if (!sum) return weights.map(() => 0);
  let acc = 0;
  let given = 0;
  return weights.map((w) => {
    acc += w;
    const upTo = Math.round((amount * acc) / sum);
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/**
 * Satışın toplam altın bedelini ve işçiliğini kalemlere dağıtır.
 * İndirim önce işçilikten düşer (fatura sayfasındaki hesapla aynı kural).
 */
export function splitItems(items: { price_try: number; gold_try: number }[], total: { gold_try: number; base_try: number; vat_try: number }) {
  const margin = total.base_try + total.vat_try;
  const prices = items.map((i) => i.price_try);
  if (margin === 0) return share(total.gold_try, prices).map((gold_try) => ({ gold_try, margin_try: 0, vat_try: 0 }));
  const room = items.map((i) => Math.max(0, i.price_try - i.gold_try));
  const nonGold = share(prices.reduce((a, p) => a + p, 0) - total.gold_try, room);
  const margins = share(margin, room);
  const vats = share(total.vat_try, margins);
  return items.map((i, n) => ({ gold_try: i.price_try - nonGold[n], margin_try: margins[n], vat_try: vats[n] }));
}

interface SaleRow {
  id: number;
  created_at: string;
  total_try: number;
  has_rate: number;
  channel: string;
  customer_id: number | null;
  name: string | null;
  tc_no: string | null;
  vkn: string | null;
  tax_office: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  town: string | null;
  order_no: string | null;
}
interface ItemRow {
  id: number;
  description: string;
  qty: number;
  milyem: number;
  weight_mg: number;
  price_try: number;
  rate_code: string | null;
  barcode: string | null;
}

const money = (kurus: number) => `${tl(kurus).toLocaleString("tr-TR", { minimumFractionDigits: 2 })} TL`;

export function toOrder(db: DB, cfg: Config, s: SaleRow) {
  const items = db
    .prepare("SELECT i.id, i.description, i.qty, i.milyem, i.weight_mg, i.price_try, i.rate_code, p.barcode FROM sale_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.sale_id=? ORDER BY i.id")
    .all(s.id) as ItemRow[];
  const methods = db.prepare("SELECT DISTINCT method FROM sale_payments WHERE sale_id=? AND amount_try>0").all(s.id) as { method: string }[];
  const payment = methods.length === 1 ? PAYMENTS[methods[0].method] : MIXED_PAYMENT;
  const a = amountsOfSale(db, cfg.store_id, s);
  const golds = items.map((i) => ({ price_try: i.price_try, gold_try: Math.round((Math.round((i.weight_mg * i.milyem) / 1000) * i.qty * s.has_rate) / 1000) }));

  // Özel matrah: her ürün iki satır gider. Altın bedeli %0, işçilik ayardaki KDV oranıyla.
  const details = splitItems(golds, a).flatMap((part, n) => {
    const i = items[n];
    const code = i.barcode ?? i.rate_code ?? `KALEM-${i.id}`;
    const line = (kind: 0 | 1, suffix: string, label: string, vatRate: number, incl: number, vat: number) => ({
      // Aynı üründen gelen iki satır BirFatura'da birbirine karışmasın diye kimlikleri ayrı
      ProductId: i.id * 10 + kind,
      ProductCode: `${code}-${suffix}`,
      ProductName: `${i.description} (${label})`,
      Variants: [
        { Type: "Ayar", Value: `${i.milyem} milyem` },
        { Type: "Gram", Value: (i.weight_mg / 1000).toLocaleString("tr-TR", { maximumFractionDigits: 3 }) },
      ],
      ProductQuantityType: "Adet",
      ProductQuantity: i.qty,
      VatRate: vatRate,
      ProductUnitPriceTaxExcluding: tl(incl - vat) / i.qty,
      ProductUnitPriceTaxIncluding: tl(incl) / i.qty,
    });
    return [
      ...(part.gold_try > 0 ? [line(0, "ALTIN", "altın bedeli", 0, part.gold_try, 0)] : []),
      ...(part.margin_try > 0 ? [line(1, "ISCILIK", "işçilik", a.vat_percent, part.margin_try, part.vat_try)] : []),
    ];
  });

  const name = s.name?.trim() || "Nihai Tüketici";
  const city = s.city?.trim() || cfg.city!;
  const town = s.town?.trim() || cfg.town!;
  const address = s.address?.trim() || `${town} / ${city}`;
  const phone = s.phone?.trim() || cfg.phone!;
  const excluding = tl(s.total_try - a.vat_try);
  const including = tl(s.total_try);
  return {
    OrderId: s.id,
    OrderCode: `MHN-${String(s.id).padStart(6, "0")}`,
    OrderDate: formatDate(s.created_at),
    InvoiceExplanation: [
      `Özel matrah: altın bedeli ${money(a.gold_try)}, işçilik matrahı ${money(a.base_try)}, KDV ${money(a.vat_try)}.`,
      s.order_no && `Pazaryeri sipariş no: ${s.order_no}`,
    ].filter(Boolean).join(" "),
    ...(s.customer_id ? { CustomerId: s.customer_id } : {}),
    BillingName: name,
    BillingAddress: address,
    BillingTown: town,
    BillingCity: city,
    BillingMobilePhone: phone,
    ...(s.vkn ? { TaxNo: s.vkn, ...(s.tax_office ? { TaxOffice: s.tax_office } : {}) } : {}),
    // Kimliği alınmamış tezgâh satışında e-Arşiv'in genel nihai tüketici numarası kullanılır
    ...(!s.vkn && (s.tc_no || !s.customer_id) ? { SSNTCNo: s.tc_no ?? "11111111111" } : {}),
    ...(s.email ? { Email: s.email } : {}),
    ShippingName: name,
    ShippingAddress: address,
    ShippingTown: town,
    ShippingCity: city,
    PaymentTypeId: payment.Id,
    PaymentType: payment.Value,
    Currency: "TRY",
    TotalPaidTaxExcluding: excluding,
    TotalPaidTaxIncluding: including,
    ProductsTotalTaxExcluding: excluding,
    ProductsTotalTaxIncluding: including,
    // Satır fiyatları indirim düşülmüş gider: genel iskonto altın satırına da dağılıp matrahı bozabilir
    DiscountTotalTaxExcluding: 0,
    DiscountTotalTaxIncluding: 0,
    OrderDetails: details,
  };
}

const APPROVED_DRAFT = "SELECT * FROM invoices i WHERE i.sale_id=s.id AND i.status='draft' AND i.approved_at IS NOT NULL";
// Pazaryeri satışları beklemeden gider. Mağaza satışı, onay isteniyorsa ancak taslağı onaylanınca gider.
const PENDING = `s.store_id=@sid AND s.status='completed' AND s.total_try>0 AND s.created_at>=@start AND (@marketplaces=1 OR s.channel='store')
  AND ((s.invoice_status='none' AND (@approval=0 OR s.channel<>'store')) OR (s.invoice_status='draft' AND EXISTS (${APPROVED_DRAFT})))`;
const scope = (c: Config) => ({ sid: c.store_id, start: c.start_date, marketplaces: c.include_marketplaces, approval: c.require_approval });

const dateField = z.string().transform((v, ctx) => {
  const d = parseDate(v);
  if (d) return d;
  ctx.addIssue({ code: "custom", message: "Tarih dd.MM.yyyy HH:mm:ss biçiminde olmalı" });
  return z.NEVER;
});
const idField = z.coerce.number().int().positive();
/** Bağlantı arayüzde tıklanabilir gösterildiği için yalnızca https kabul edilir */
const httpsUrl = z.string().trim().max(2000).refine((v) => URL.canParse(v) && new URL(v).protocol === "https:", "Bağlantı https ile başlamalı");

/** BirFatura'nın çağırdığı servisler. Oturum değil, `token` başlığı ile doğrulanır. */
export async function birfaturaRoutes(app: FastifyInstance) {
  const db = app.db;

  // Gövdesiz istekler "application/json" başlığıyla gelebilir; Fastify'ın varsayılanı bunu reddeder
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, String(body).trim() ? JSON.parse(String(body)) : {});
    } catch {
      done(new HttpError(400, "İstek gövdesi geçerli JSON değil."));
    }
  });
  app.setErrorHandler((err, req, reply) => {
    const e = err as { status?: number; statusCode?: number };
    if (err instanceof ZodError) return reply.status(400).send({ Success: false, Message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    if (err instanceof HttpError) return reply.status(err.status).send({ Success: false, Message: err.message });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ Success: false, Message: "Geçersiz istek." });
    req.log.error(err);
    return reply.status(500).send({ Success: false, Message: "Beklenmeyen bir hata oluştu." });
  });

  const configOf = (req: FastifyRequest): Config => {
    const token = req.headers.token;
    const cfg = typeof token === "string" && token.trim() ? (db.prepare("SELECT * FROM birfatura WHERE token_hash=?").get(hashToken(token)) as Config | undefined) : undefined;
    if (!cfg) throw new HttpError(401, "Token geçersiz.");
    if (!cfg.enabled || getSettings(db, cfg.store_id).module_invoice !== "1") throw new HttpError(403, "BirFatura bağlantısı Mihenk ayarlarında kapalı.");
    return cfg;
  };
  const logCall = (cfg: Config, text: string) => db.prepare("UPDATE birfatura SET last_call_at=datetime('now','localtime'), last_call=? WHERE store_id=?").run(text, cfg.store_id);
  const saleOf = (cfg: Config, id: number) => {
    const s = db.prepare("SELECT id, status, invoice_status, total_try, has_rate FROM sales WHERE id=? AND store_id=?").get(id, cfg.store_id) as
      | { id: number; status: string; invoice_status: string; total_try: number; has_rate: number }
      | undefined;
    if (!s) throw new HttpError(404, "Sipariş bulunamadı.");
    return s;
  };

  app.post("/orderStatus", async (req) => {
    logCall(configOf(req), "Sipariş durumları alındı");
    return { OrderStatus: ORDER_STATUS };
  });

  app.post("/paymentMethods", async (req) => {
    logCall(configOf(req), "Ödeme yöntemleri alındı");
    return { PaymentMethods: [...Object.values(PAYMENTS), MIXED_PAYMENT] };
  });

  app.post("/orders", async (req) => {
    const cfg = configOf(req);
    const b = z.object({ orderStatusId: z.coerce.number().int(), startDateTime: dateField, endDateTime: dateField }).parse(req.body ?? {});
    const known = ORDER_STATUS.some((s) => s.Id === b.orderStatusId);
    const sales = !known
      ? []
      : (db
          .prepare(
            `SELECT s.id, s.created_at, s.total_try, s.has_rate, s.channel, s.customer_id, c.name, c.tc_no, c.vkn, c.tax_office, c.phone, c.email, c.address, c.city, c.town, m.order_no
             FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN marketplace_orders m ON m.sale_id=s.id
             WHERE ${PENDING} AND s.created_at BETWEEN @from AND @to
               AND (@shipped=0 OR s.cargo_code IS NOT NULL OR m.status IN ('shipped','delivered'))
             ORDER BY s.created_at, s.id`,
          )
          .all({ ...scope(cfg), from: b.startDateTime, to: b.endDateTime, shipped: b.orderStatusId === STATUS.shipped ? 1 : 0 }) as SaleRow[]);
    // Onaylanan taslaktaki alıcı bilgisi müşteri kaydının önüne geçer
    const draftOf = db.prepare("SELECT buyer_name, buyer_tax_no, buyer_address FROM invoices WHERE sale_id=? AND status='draft' AND approved_at IS NOT NULL");
    const orders = sales.map((s) => {
      const d = draftOf.get(s.id) as { buyer_name: string; buyer_tax_no: string | null; buyer_address: string | null } | undefined;
      if (!d) return toOrder(db, cfg, s);
      const tax = d.buyer_tax_no;
      return toOrder(db, cfg, { ...s, name: d.buyer_name, vkn: tax?.length === 10 ? tax : null, tc_no: tax?.length === 11 ? tax : null, address: d.buyer_address ?? s.address });
    });
    db.transaction(() => {
      const mark = db.prepare("UPDATE sales SET birfatura_at=datetime('now','localtime') WHERE id=? AND birfatura_at IS NULL");
      for (const s of sales) mark.run(s.id);
      logCall(cfg, `${orders.length} satış alındı`);
    })();
    return { Orders: orders };
  });

  app.post("/invoiceLinkUpdate", async (req) => {
    const cfg = configOf(req);
    const b = z
      .object({ orderId: idField, faturaUrl: httpsUrl, faturaNo: z.string().trim().max(50).nullish(), faturaTarihi: z.string().nullish() })
      .parse(req.body ?? {});
    const sale = saleOf(cfg, b.orderId);
    const no = b.faturaNo || null;
    const issuedAt = b.faturaTarihi ? parseDate(b.faturaTarihi) : null;
    db.transaction(() => {
      const current = db.prepare("SELECT id, status, source, official_no FROM invoices WHERE sale_id=? AND status<>'cancelled' ORDER BY id DESC LIMIT 1").get(sale.id) as
        | { id: number; status: string; source: string; official_no: string | null }
        | undefined;
      const same = current && (current.status === "draft" || !no || !current.official_no || current.official_no === no);
      let id: number;
      if (current && same) {
        // Taslağı kesinleştir ya da tekrarlanan bildirimi aynı kayda işle
        id = current.id;
        db.prepare(
          `UPDATE invoices SET status='sent', source=CASE WHEN status='draft' THEN 'birfatura' ELSE source END, pdf_url=?,
             official_no=COALESCE(?,official_no), issued_at=COALESCE(?,issued_at,datetime('now','localtime')) WHERE id=?`,
        ).run(b.faturaUrl, no, issuedAt, id);
      } else {
        if (current?.source === "manual") throw new HttpError(409, `Bu satışa Mihenk'te ${current.official_no} numaralı başka bir fatura işlenmiş.`);
        if (current) db.prepare("UPDATE invoices SET status='cancelled' WHERE id=?").run(current.id);
        const c = db.prepare("SELECT c.name, COALESCE(c.vkn,c.tc_no) AS tax_no, c.address FROM sales s JOIN customers c ON c.id=s.customer_id WHERE s.id=?").get(sale.id) as
          | { name: string; tax_no: string | null; address: string | null }
          | undefined;
        const a = amountsOfSale(db, cfg.store_id, sale);
        id = Number(
          db
            .prepare(
              `INSERT INTO invoices (store_id,sale_id,kind,buyer_name,buyer_tax_no,buyer_address,total_try,gold_try,base_try,vat_try,vat_percent,official_no,issued_at,status,source,pdf_url)
               VALUES (?,?,'earsiv',?,?,?,?,?,?,?,?,?,COALESCE(?,datetime('now','localtime')),'sent','birfatura',?)`,
            )
            .run(cfg.store_id, sale.id, c?.name ?? "Nihai tüketici", c?.tax_no ?? null, c?.address ?? null, sale.total_try, a.gold_try, a.base_try, a.vat_try, a.vat_percent, no, issuedAt, b.faturaUrl).lastInsertRowid,
        );
      }
      db.prepare("UPDATE sales SET invoice_status='sent' WHERE id=?").run(sale.id);
      logCall(cfg, `Satış #${sale.id} faturası işlendi`);
      audit(db, cfg.store_id, null, "invoice.birfatura", "invoice", id, { sale_id: sale.id, official_no: no, replaced: current && !same ? current.official_no : undefined, sale_cancelled: sale.status === "cancelled" || undefined });
    })();
    return { Success: true, Message: "Fatura bağlantısı güncellendi." };
  });

  app.post("/orderCargoUpdate", async (req) => {
    const cfg = configOf(req);
    const b = z
      .object({ orderId: idField, orderStatusId: z.coerce.number().int(), cargoTrackingCode: z.string().trim().min(1).max(100), cargoTrackingCodeUrl: z.string().nullish(), cargoCompany: z.string().trim().max(100).nullish() })
      .parse(req.body ?? {});
    const sale = saleOf(cfg, b.orderId);
    if (sale.status !== "completed") throw new HttpError(409, "Sipariş Mihenk'te iptal edilmiş.");
    const url = httpsUrl.safeParse(b.cargoTrackingCodeUrl);
    db.transaction(() => {
      db.prepare("UPDATE sales SET cargo_code=?, cargo_company=COALESCE(?,cargo_company), cargo_url=? WHERE id=?").run(b.cargoTrackingCode, b.cargoCompany || null, url.success ? url.data : null, sale.id);
      if (b.orderStatusId === STATUS.shipped) db.prepare("UPDATE marketplace_orders SET status='shipped' WHERE sale_id=? AND status='new'").run(sale.id);
      logCall(cfg, `Satış #${sale.id} kargo bilgisi işlendi`);
      audit(db, cfg.store_id, null, "sale.cargo", "sale", sale.id, { code: b.cargoTrackingCode, company: b.cargoCompany });
    })();
    return { Success: true, Message: "Kargo bilgisi güncellendi." };
  });
}

/** Mağaza sahibinin bağlantıyı kurduğu ayar servisleri */
export async function birfaturaSettingsRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook("preHandler", app.auth);
  app.addHook("preHandler", async (req) => requireRole(req, "owner"));

  const load = (sid: number): Config => {
    db.prepare("INSERT OR IGNORE INTO birfatura (store_id) VALUES (?)").run(sid);
    return db.prepare("SELECT * FROM birfatura WHERE store_id=?").get(sid) as Config;
  };
  const view = (sid: number) => {
    const { token_hash, store_id: _, ...c } = load(sid);
    const n = db
      .prepare(`SELECT COUNT(*) AS pending, COALESCE(SUM(s.customer_id IS NOT NULL AND c.tc_no IS NULL AND c.vkn IS NULL),0) AS missing_tax_no FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE ${PENDING}`)
      .get(scope({ token_hash, store_id: sid, ...c })) as { pending: number; missing_tax_no: number };
    return { ...c, has_token: !!token_hash, ...n };
  };

  app.get("/birfatura", async (req) => view(req.user.sid));

  app.put("/birfatura", async (req) => {
    const text = z.string().trim().max(100).nullable();
    const b = z
      .object({ enabled: z.boolean(), include_marketplaces: z.boolean(), require_approval: z.boolean().default(true), start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih geçersiz"), city: text, town: text, phone: text })
      .parse(req.body);
    const c = load(req.user.sid);
    if (b.enabled && !c.token_hash) throw new HttpError(400, "Önce API şifresi oluşturun.");
    if (b.enabled && !(b.city && b.town && b.phone)) throw new HttpError(400, "Mağazanın ili, ilçesi ve telefonu gerekli; müşteri bilgisi eksik satışlarda bunlar gönderilir.");
    db.prepare("UPDATE birfatura SET enabled=?, include_marketplaces=?, require_approval=?, start_date=?, city=?, town=?, phone=? WHERE store_id=?").run(
      Number(b.enabled), Number(b.include_marketplaces), Number(b.require_approval), b.start_date, b.city || null, b.town || null, b.phone || null, req.user.sid,
    );
    audit(db, req.user.sid, req.user.uid, "birfatura.update", undefined, undefined, b);
    return view(req.user.sid);
  });

  /** Yeni GUID üretir; öncekini geçersiz kılar. Düz metin yalnızca bu cevapta görünür. */
  app.post("/birfatura/token", async (req) => {
    load(req.user.sid);
    const token = randomUUID();
    db.prepare("UPDATE birfatura SET token_hash=? WHERE store_id=?").run(hashToken(token), req.user.sid);
    audit(db, req.user.sid, req.user.uid, "birfatura.token");
    return { token };
  });
}
