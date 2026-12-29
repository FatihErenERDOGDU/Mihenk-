import { BASE } from "./base";

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const TOKEN_KEY = "mihenk_token";
export const auth = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  set(t: string | null) {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  },
};

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/auth/login") {
    auth.set(null);
    window.location.href = `${BASE}/giris`;
  }
  if (!res.ok) throw new ApiError(res.status, data.error ?? "İstek başarısız", data.details);
  return data as T;
}

/* ---------- Biçimlendirme (sunucu tam sayı birimleri gönderir) ---------- */
const tlFmt = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", minimumFractionDigits: 2 });
export const tl = (kurus: number | null | undefined) => tlFmt.format((kurus ?? 0) / 100);
export const tl0 = (kurus: number | null | undefined) =>
  "₺" + Math.round((kurus ?? 0) / 100).toLocaleString("tr-TR");
export const gr = (mg: number | null | undefined, digits = 2) =>
  ((mg ?? 0) / 1000).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + " g";
export const has = (mg: number | null | undefined) =>
  ((mg ?? 0) / 1000).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " HAS";
export const date = (s: string | null | undefined) =>
  s ? new Date(s.replace(" ", "T")).toLocaleDateString("tr-TR", { day: "2-digit", month: "short", year: "numeric" }) : "—";
export const dateTime = (s: string | null | undefined) =>
  s ? new Date(s.replace(" ", "T")).toLocaleString("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

/** "12,5" veya "12.5" → miligram */
export const toMg = (v: string) => Math.round(parseFloat(v.replace(",", ".")) * 1000) || 0;
/** "1.234,56", "1.234" veya "1234.56" → kuruş */
export const toKurus = (v: string) => {
  const s = v.includes(",") || /^\d{1,3}(\.\d{3})+$/.test(v.trim()) ? v.replace(/\./g, "").replace(",", ".") : v;
  return Math.round(parseFloat(s) * 100) || 0;
};

/** Yerel tarih (YYYY-AA-GG); toISOString gece yarısından sonra bir önceki günü verirdi */
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => isoDay(new Date());
export const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };
export const monthsAgo = (n: number) => { const d = new Date(); const day = d.getDate(); d.setMonth(d.getMonth() - n); if (d.getDate() !== day) d.setDate(0); return isoDay(d); };
export const monthStart = () => today().slice(0, 8) + "01";
export const yearStart = () => today().slice(0, 5) + "01-01";

/** Kuruşu düzenleme kutusuna yazılacak metne çevirir: 123450 → "1234,5" */
export const tlInput = (kurus: number) => String(kurus / 100).replace(".", ",");

export const MARKETPLACES: Record<string, string> = {
  trendyol: "Trendyol", hepsiburada: "Hepsiburada", n11: "N11", pazarama: "Pazarama", amazon: "Amazon", idefix: "İdefix",
};
export const CHANNEL_LABEL: Record<string, string> = { store: "Mağaza", ...MARKETPLACES };

export const METHOD_LABEL: Record<string, string> = {
  cash: "Nakit",
  card: "Kart",
  transfer: "Havale/EFT",
  installment: "Taksitli kart",
  account: "Veresiye (cari)",
  gold: "Altınla (bozdurma)",
};

export const JOB_STATUS: Record<string, string> = {
  received: "Teslim alındı",
  in_workshop: "Atölyede",
  ready: "Hazır",
  delivered: "Teslim edildi",
  cancelled: "İptal",
};
