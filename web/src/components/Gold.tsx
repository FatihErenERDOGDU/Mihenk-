import { useState } from "react";
import { api, tl, toKurus } from "../api";
import { useSession } from "../App";
import { Field, toast } from "./ui";

/** Ayara göre seçilebilen milyemler (yüksekten düşüğe) ve o ayarın standart milyemi */
const KARATS: Record<number, { std: number; max: number; min: number }> = {
  24: { std: 995, max: 999, min: 990 },
  22: { std: 916, max: 930, min: 910 },
  18: { std: 750, max: 770, min: 740 },
  14: { std: 585, max: 600, min: 550 },
  8: { std: 333, max: 360, min: 300 },
};
const ORDER = [24, 22, 18, 14, 8];

/** Milyeme en yakın ayar */
export const karatOf = (milyem: number) => ORDER.reduce((a, k) => (Math.abs(KARATS[k].std - milyem) < Math.abs(KARATS[a].std - milyem) ? k : a), 24);

/** Ayar ve milyem kutuları. Ayar değişince milyem o ayarın standardına döner. */
export function KaratFields({ milyem, onChange }: { milyem: number; onChange: (milyem: number) => void }) {
  const karat = karatOf(milyem);
  const { max, min } = KARATS[karat];
  const list = Array.from({ length: max - min + 1 }, (_, i) => max - i);
  if (!list.includes(milyem)) list.unshift(milyem);
  return (
    <>
      <Field label="Ayar"><select value={karat} onChange={(e) => onChange(KARATS[Number(e.target.value)].std)}>{ORDER.map((k) => <option key={k} value={k}>{k} ayar</option>)}</select></Field>
      <Field label="Milyem"><select value={milyem} onChange={(e) => onChange(Number(e.target.value))}>{list.map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
    </>
  );
}

export interface Weight { g: string; cm: string }
/** 12 gr 3 cm → 12,03 g → 12030 mg */
export const weightMg = (w: Weight) => (Number(w.g) || 0) * 1000 + (Number(w.cm) || 0) * 10;

const GRAMS = Array.from({ length: 100 }, (_, i) => 100 - i);
const CMS = Array.from({ length: 100 }, (_, i) => i);

export function WeightFields({ value, onChange }: { value: Weight; onChange: (w: Weight) => void }) {
  return (
    <>
      <Field label="Gram">
        <input type="number" min="0" step="1" list="gram-list" value={value.g} onChange={(e) => onChange({ ...value, g: e.target.value })} required={!Number(value.cm)} />
        <datalist id="gram-list">{GRAMS.map((g) => <option key={g} value={g} />)}</datalist>
      </Field>
      <Field label="cm"><select value={value.cm} onChange={(e) => onChange({ ...value, cm: e.target.value })}>{CMS.map((c) => <option key={c} value={c}>{String(c).padStart(2, "0")}</option>)}</select></Field>
    </>
  );
}

/** Ayara göre sabit işçilik: bir kez yazılır, yeni alış, ürün ve satışlara kendiliğinden gelir */
export function LaborCard() {
  const { me, rates, reloadMe } = useSession();
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(ORDER.map((k) => [k, String(me.labor[k])])));
  const has = rates.find((r) => r.code === "HAS")?.sell ?? 0;
  if (me.user.role === "cashier") return null;
  return (
    <form className="card" style={{ marginBottom: 14 }} onSubmit={async (e) => {
      e.preventDefault();
      try { await api("/settings", { method: "PUT", body: Object.fromEntries(ORDER.map((k) => [`labor_${k}`, f[k].trim()])) }); await reloadMe(); toast("Sabit işçilikler kaydedildi"); }
      catch (err) { toast((err as Error).message, "bad"); }
    }}>
      <div className="row gap wrap" style={{ alignItems: "flex-end" }}>
        <div style={{ maxWidth: 260 }}><h3>Sabit işçilik (milyem)</h3><div className="muted">Bir kez yazın; o ayardaki bütün hesaplarda kendiliğinden kullanılır.</div></div>
        <span className="spacer" />
        {ORDER.map((k) => (
          <div key={k} style={{ width: 118 }}><Field label={`${k} ayar`} hint={`≈ ${tl((Number(f[k]) || 0) * has / 1000)}/g`}><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} inputMode="numeric" required /></Field></div>
        ))}
        <button className="primary" style={{ marginBottom: 20 }}>Kaydet</button>
      </div>
    </form>
  );
}

/** Has fiyatı kutusundaki metni kuruşa çevirir; boşsa güncel kuru kullanır */
export const rateOr = (text: string, fallback: number) => (text ? toKurus(text) : fallback);
