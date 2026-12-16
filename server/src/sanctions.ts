import { existsSync, readFileSync } from "node:fs";

/**
 * Yaptırım / PEP taraması.
 * Liste `data/sanctions.json` dosyasından okunur: [{ "name": "...", "birth_date": "YYYY-MM-DD?", "list": "BM|OFAC|MASAK|PEP" }]
 * Üretimde bu dosya resmi kaynaklardan (MASAK malvarlığı dondurma listeleri, BM Güvenlik Konseyi,
 * OFAC SDN) düzenli olarak güncellenmeli ya da lisanslı bir tarama servisine bağlanmalıdır.
 */
interface Entry {
  name: string;
  birth_date?: string;
  list: string;
}

let cache: { entries: Entry[]; loadedAt: number } | null = null;

const norm = (s: string) =>
  s
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I")
    .replace(/Ş/g, "S")
    .replace(/Ğ/g, "G")
    .replace(/Ü/g, "U")
    .replace(/Ö/g, "O")
    .replace(/Ç/g, "C")
    .replace(/[^A-Z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");

function load(): Entry[] {
  const file = process.env.MIHENK_SANCTIONS_FILE ?? "data/sanctions.json";
  if (cache && Date.now() - cache.loadedAt < 60 * 60_000) return cache.entries;
  const entries = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Entry[]) : [];
  cache = { entries, loadedAt: Date.now() };
  return entries;
}

export function screenSanctions(name: string, birthDate: string | null) {
  const n = norm(name);
  const hits = load().filter((e) => norm(e.name) === n && (!e.birth_date || !birthDate || e.birth_date === birthDate));
  return {
    result: hits.length ? ("match" as const) : ("clear" as const),
    lists: [...new Set(hits.map((h) => h.list))],
    screened_entries: load().length,
  };
}
