import type { DB } from "./db.js";
import type { Rate } from "./domain.js";

type Listener = (rates: Rate[]) => void;

/**
 * Canlı kur merkezi.
 *  - Elle girilen kurlar (manual)
 *  - Lisanslı veri sağlayıcıdan HTTP besleme: MIHENK_RATE_FEED_URL
 *    beklenen biçim: { "HAS": { "buy": 6544.98, "sell": 6577.86 }, "USD": {...} }  (TL)
 *  - Demo için simülasyon: MIHENK_RATE_SIMULATE=1
 * Değişiklikler bağlı ekranlara (SSE) anında iletilir.
 */
export class RateHub {
  private listeners = new Map<number, Set<Listener>>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private db: DB) {}

  list(storeId: number): Rate[] {
    return this.db.prepare("SELECT * FROM rates WHERE store_id=? ORDER BY sort, code").all(storeId) as Rate[];
  }

  set(storeId: number, code: string, buy: number, sell: number, source = "manual") {
    if (buy <= 0 || sell <= 0) throw new Error("Kur sıfırdan büyük olmalı");
    this.db
      .prepare("UPDATE rates SET prev_sell=sell, buy=?, sell=?, source=?, updated_at=datetime('now','localtime') WHERE store_id=? AND code=?")
      .run(buy, sell, source, storeId, code);
  }

  /** HAS değişince, has'a bağlı (milyemli, gram bazlı) kurları da güncelle */
  deriveFromHas(storeId: number) {
    const has = this.db.prepare("SELECT buy,sell FROM rates WHERE store_id=? AND code='HAS'").get(storeId) as
      | { buy: number; sell: number }
      | undefined;
    if (!has) return;
    // Sadece gram bazlı ayar kurları türetilir (ör. 22 ayar gram = HAS × 916/1000).
    // Çeyrek, yarım gibi adet fiyatları piyasada ayrı oluştuğu için elle veya beslemeyle gelir.
    const rows = this.db
      .prepare("SELECT code, milyem FROM rates WHERE store_id=? AND source='derived' AND unit='gram'")
      .all(storeId) as { code: string; milyem: number }[];
    for (const r of rows) {
      const buy = Math.round((has.buy * r.milyem) / 1000);
      const sell = Math.round((has.sell * r.milyem) / 1000);
      this.db
        .prepare("UPDATE rates SET prev_sell=sell, buy=?, sell=?, updated_at=datetime('now','localtime') WHERE store_id=? AND code=?")
        .run(buy, sell, storeId, r.code);
    }
  }

  publish(storeId: number) {
    const rates = this.list(storeId);
    for (const l of this.listeners.get(storeId) ?? []) l(rates);
  }

  subscribe(storeId: number, l: Listener) {
    if (!this.listeners.has(storeId)) this.listeners.set(storeId, new Set());
    this.listeners.get(storeId)!.add(l);
    return () => this.listeners.get(storeId)!.delete(l);
  }

  start() {
    const feed = process.env.MIHENK_RATE_FEED_URL;
    // Geliştirme ortamında (besleme tanımlı değilse) demo kur akışı varsayılan olarak açık
    const simFlag = process.env.MIHENK_RATE_SIMULATE;
    const simulate = simFlag === "1" || (simFlag === undefined && process.env.NODE_ENV !== "production");
    if (!feed && !simulate) return;
    const interval = Number(process.env.MIHENK_RATE_INTERVAL_MS ?? 15000);
    this.timer = setInterval(() => {
      const stores = this.db.prepare("SELECT id FROM stores").all() as { id: number }[];
      if (feed) void this.pullFeed(feed, stores.map((s) => s.id));
      else for (const s of stores) this.simulate(s.id);
    }, interval);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private simulate(storeId: number) {
    const drift = 1 + (Math.random() - 0.5) * 0.002; // ±%0,1
    for (const r of this.list(storeId)) {
      if (r.source === "derived") continue;
      this.set(storeId, r.code, Math.round(r.buy * drift), Math.round(r.sell * drift), "simulated");
    }
    this.deriveFromHas(storeId);
    this.publish(storeId);
  }

  private async pullFeed(url: string, storeIds: number[]) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return;
      const data = (await res.json()) as Record<string, { buy: number; sell: number }>;
      for (const sid of storeIds) {
        for (const [code, v] of Object.entries(data)) {
          const exists = this.db.prepare("SELECT source FROM rates WHERE store_id=? AND code=?").get(sid, code) as
            | { source: string }
            | undefined;
          if (!exists || exists.source === "manual-lock") continue;
          this.set(sid, code, Math.round(v.buy * 100), Math.round(v.sell * 100), "feed");
        }
        this.deriveFromHas(sid);
        this.publish(sid);
      }
    } catch {
      /* besleme geçici olarak ulaşılamaz: son kurlar geçerli kalır */
    }
  }
}
