import type { DB } from "./db.js";

/* ---------- Hesaplama yardımcıları (tam sayı aritmetiği) ---------- */

/** gram(mg) × milyem → has(mg) */
export const hasOf = (weightMg: number, milyem: number) => Math.round((weightMg * milyem) / 1000);

/** has(mg) × TL/gram(kuruş) → kuruş */
export const tryOfHas = (hasMg: number, ratePerGram: number) => Math.round((hasMg * ratePerGram) / 1000);

/** kuruş ÷ TL/gram(kuruş) → mg */
export const mgOfTry = (amountTry: number, ratePerGram: number) => Math.round((amountTry * 1000) / ratePerGram);

export interface Rate {
  code: string;
  label: string;
  unit: "gram" | "piece" | "currency";
  milyem: number | null;
  weight_mg: number | null;
  buy: number;
  sell: number;
  prev_sell: number | null;
  source: string;
  updated_at: string;
}

export function getRate(db: DB, storeId: number, code: string): Rate {
  const r = db.prepare("SELECT * FROM rates WHERE store_id=? AND code=?").get(storeId, code) as Rate | undefined;
  if (!r) throw new HttpError(400, `Kur bulunamadı: ${code}`);
  return r;
}

export interface ProductLike {
  pricing: "gram" | "piece";
  rate_code: string | null;
  milyem: number;
  weight_mg: number;
  labor_milyem: number;
}

/**
 * Bir ürünün satış hası ve TL fiyatı.
 *  - gram ürün: has = gram × (milyem + işçilik milyemi) / 1000, TL = has × HAS satış
 *  - adet ürün (çeyrek, yarım...): TL = kur satış fiyatı, has = gram × milyem
 */
export function priceProduct(db: DB, storeId: number, p: ProductLike) {
  if (p.pricing === "piece" && p.rate_code) {
    const r = getRate(db, storeId, p.rate_code);
    return { has_mg: hasOf(p.weight_mg, p.milyem), price_try: r.sell };
  }
  const has = getRate(db, storeId, "HAS");
  const hasMg = hasOf(p.weight_mg, p.milyem + p.labor_milyem);
  return { has_mg: hasMg, price_try: tryOfHas(hasMg, has.sell) };
}

/* ---------- Ayarlar ve mevzuat kuralları ---------- */

export const DEFAULT_SETTINGS: Record<string, string> = {
  // MASAK: bu tutar ve üzerindeki işlemlerde kimlik tespiti + yaptırım taraması (kuruş)
  kyc_threshold_try: String(370_000_00),
  // Bu tutarın üzerindeki tahsilat/ödeme banka, kart veya PTT ile yapılmalı (kuruş)
  cash_limit_try: String(30_000_00),
  // 'block' işlemi durdurur, 'warn' sadece uyarır
  cash_limit_mode: "block",
  kyc_mode: "block",
  // Gider pusulası alım tarihinden itibaren kaç gün içinde düzenlenmeli
  voucher_deadline_days: "7",
  // Gider pusulası stopaj oranı (binde). Mali müşavirinizle teyit edin.
  voucher_withholding_permille: "0",
  record_retention_years: "8",
  vat_rate_percent: "20",
  // Ayara göre sabit satış işçiliği (has'a eklenen milyem). Bir kez girilir, yeni alış ve satışlara kendiliğinden gelir.
  labor_24: "30",
  labor_22: "30",
  labor_18: "30",
  labor_14: "30",
  labor_8: "30",
  // Satın alınan modüller: kapalı modülün menüsü gizlenir, işlemleri kapanır
  module_retail: "1",
  module_marketplace: "1",
  module_invoice: "1",
};

export type Module = "retail" | "marketplace" | "invoice";
const MODULE_LABEL: Record<Module, string> = { retail: "Perakende satış", marketplace: "Pazaryeri", invoice: "Fatura" };

export function requireModule(db: DB, storeId: number, m: Module) {
  if (getSettings(db, storeId)[`module_${m}`] !== "1") throw new HttpError(403, `${MODULE_LABEL[m]} modülü kapalı. Ayarlar'dan açılabilir.`);
}

/** Resmî tatiller (sabit günler). Dinî bayramlar her yıl değiştiği için hesaba katılmaz. */
const HOLIDAYS = ["01-01", "04-23", "05-01", "05-19", "07-15", "08-30", "10-29"];

/** Teslim gününden sonraki n. gün; business ise hafta sonu ve sabit resmî tatiller sayılmaz */
export function addDays(from: string, n: number, business: boolean): string {
  const d = new Date(`${from}T00:00:00Z`);
  for (let left = n; left > 0; ) {
    d.setUTCDate(d.getUTCDate() + 1);
    const off = d.getUTCDay() === 0 || d.getUTCDay() === 6 || HOLIDAYS.includes(d.toISOString().slice(5, 10));
    if (!business || !off) left--;
  }
  return d.toISOString().slice(0, 10);
}

export function getSettings(db: DB, storeId: number): Record<string, string> {
  const rows = db.prepare("SELECT key,value FROM settings WHERE store_id=?").all(storeId) as { key: string; value: string }[];
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = r.value;
  return s;
}

export interface ComplianceIssue {
  code: string;
  level: "block" | "warn";
  message: string;
}

export interface ComplianceInput {
  totalTry: number;
  cashTry: number;
  customer: { tc_no: string | null; vkn: string | null; kyc_verified_at: string | null; risk: string } | null;
}

/** Satış ve gider pusulası için ortak MASAK / VUK kontrolleri */
export function checkCompliance(settings: Record<string, string>, input: ComplianceInput): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const kycThreshold = Number(settings.kyc_threshold_try);
  const cashLimit = Number(settings.cash_limit_try);
  const fmt = (k: number) => (k / 100).toLocaleString("tr-TR") + " TL";

  if (input.totalTry >= kycThreshold) {
    const c = input.customer;
    if (!c) {
      issues.push({
        code: "KYC_CUSTOMER_REQUIRED",
        level: settings.kyc_mode === "warn" ? "warn" : "block",
        message: `${fmt(kycThreshold)} ve üzeri işlemde müşteri seçilmeli ve kimlik tespiti yapılmalı.`,
      });
    } else if (!c.kyc_verified_at || !(c.tc_no || c.vkn)) {
      issues.push({
        code: "KYC_REQUIRED",
        level: settings.kyc_mode === "warn" ? "warn" : "block",
        message: `${fmt(kycThreshold)} ve üzeri işlem: müşterinin kimlik tespiti ve yaptırım taraması eksik.`,
      });
    }
  }
  if (input.totalTry > cashLimit && input.cashTry > 0) {
    issues.push({
      code: "CASH_LIMIT",
      level: settings.cash_limit_mode === "warn" ? "warn" : "block",
      message: `${fmt(cashLimit)} üzerindeki işlemde tahsilat banka, kart veya PTT ile alınmalı; nakit kullanılamaz.`,
    });
  }
  if (input.customer?.risk === "high") {
    issues.push({ code: "HIGH_RISK", level: "warn", message: "Yüksek riskli müşteri: işlemi şüpheli işlem açısından değerlendirin." });
  }
  return issues;
}

/** Tek kalem nakit ödeme/tahsilat, tevsik sınırını aşamaz (ayarda "uyar" seçiliyse serbest) */
export function assertCashAllowed(settings: Record<string, string>, cashTry: number) {
  const block = checkCompliance({ ...settings, kyc_mode: "warn" }, { totalTry: cashTry, cashTry, customer: null }).find((i) => i.level === "block");
  if (block) throw new HttpError(422, block.message);
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export function trackingCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

/** EAN-13 uyumlu, mağazaya özel barkod (önek 2 = iç kullanım) */
export function nextBarcode(db: DB, storeId: number) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM products WHERE store_id=?").get(storeId) as { n: number };
  let n = row.n + 1;
  for (;;) {
    const body = "2" + String(storeId).padStart(3, "0") + String(n).padStart(8, "0");
    const digits = body.split("").map(Number);
    const sum = digits.reduce((a, d, i) => a + d * (i % 2 === 0 ? 1 : 3), 0);
    const code = body + ((10 - (sum % 10)) % 10);
    const exists = db.prepare("SELECT 1 FROM products WHERE store_id=? AND barcode=?").get(storeId, code);
    if (!exists) return code;
    n++;
  }
}
