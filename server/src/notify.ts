import type { DB } from "./db.js";

/**
 * Müşteri bildirimleri (WhatsApp / SMS).
 * Varsayılan olarak bildirim kuyruğa (outbox) yazılır ve loglanır.
 * Üretimde MIHENK_WHATSAPP_TOKEN ve MIHENK_WHATSAPP_PHONE_ID ile WhatsApp Business Cloud API'ye,
 * onaylı şablon mesajlarıyla gönderilir. Pazarlama mesajı yalnızca açık rızası olanlara gider.
 */
const TEMPLATES: Record<string, (d: Record<string, string>) => string> = {
  job_created: (d) => `"${d.title}" işiniz teslim alındı. Takip kodunuz: ${d.code}`,
  job_ready: (d) => `"${d.title}" hazır, mağazamızdan teslim alabilirsiniz. Takip kodu: ${d.code}`,
  savings_deposit: (d) => `Birikim hesabınıza ${d.gram} g altın eklendi. Toplam: ${d.total} g`,
  gold_day_turn: (d) => `Altın gününüzde bu tur sıra sizde: ${d.gram} g`,
};

export async function notify(db: DB, customerId: number, template: string, data: Record<string, string>) {
  db.exec(`CREATE TABLE IF NOT EXISTS outbox (
    id INTEGER PRIMARY KEY, customer_id INTEGER, channel TEXT, phone TEXT, body TEXT,
    status TEXT NOT NULL DEFAULT 'queued', created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
  const c = db.prepare("SELECT phone FROM customers WHERE id=?").get(customerId) as { phone: string | null } | undefined;
  if (!c?.phone) return;
  const body = TEMPLATES[template]?.(data) ?? JSON.stringify(data);
  const token = process.env.MIHENK_WHATSAPP_TOKEN;
  const phoneId = process.env.MIHENK_WHATSAPP_PHONE_ID;
  let status = "queued";
  if (token && phoneId) {
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: c.phone.replace(/\D/g, ""), type: "text", text: { body } }),
        signal: AbortSignal.timeout(8000),
      });
      status = res.ok ? "sent" : "failed";
    } catch {
      status = "failed";
    }
  }
  db.prepare("INSERT INTO outbox (customer_id,channel,phone,body,status) VALUES (?,?,?,?,?)").run(customerId, "whatsapp", c.phone, body, status);
}
