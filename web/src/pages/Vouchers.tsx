import { useState } from "react";
import { api, date, gr, has, tl, tlInput, today } from "../api";
import { useSession } from "../App";
import { KaratFields, karatOf, rateOr, type Weight, WeightFields, weightMg } from "../components/Gold";
import { Badge, Empty, ErrorBox, Field, Modal, Stat, toast, useApi } from "../components/ui";

export default function Vouchers({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const { data: s, reload: rs } = useApi("/vouchers/summary");
  const { data, reload } = useApi<any[]>("/vouchers");
  const [view, setView] = useState<number | null>(null);
  const refresh = () => { rs(); reload(); };
  return (
    <>
      {s && (
        <>
          <div className="grid g4" style={{ marginBottom: 14 }}>
            <Stat label="Son 30 gün" value={`${s.last30.count} pusula`} hint={`toplam ${s.total.n}`} />
            <Stat label="Alınan altın (30g)" value={gr(s.last30.weight_mg)} hint={has(s.last30.has_mg)} />
            <Stat label="Ödenen (30g)" value={tl(s.last30.total_try)} />
            <Stat label="Taslak" value={s.drafts.n ?? 0} tone={s.drafts.overdue ? "bad" : undefined} hint={s.drafts.overdue ? `${s.drafts.overdue} tanesi ${s.deadline_days} günü geçti` : "süresi geçen yok"} />
          </div>
          {s.drafts.overdue > 0 && <div className="alert bad" style={{ marginBottom: 14 }}><b>{s.drafts.overdue} taslak {s.deadline_days} günü geçti.</b> Gider pusulası alımdan itibaren {s.deadline_days} gün içinde düzenlenmeli. Listeden açıp kesin ya da iptal edin.</div>}
        </>
      )}
      <div className="card flush">
        {data?.length === 0 && <Empty>Henüz gider pusulası yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead><tr><th>No</th><th>Alım tarihi</th><th>Satıcı</th><th>Cinsi</th><th className="num">Has</th><th className="num">Tutar</th><th>Durum</th></tr></thead>
            <tbody>
              {data.map((v) => (
                <tr key={v.id} className="click" onClick={() => setView(v.id)}>
                  <td className="mono">GP-{String(v.id).padStart(5, "0")}</td>
                  <td>{date(v.purchase_date)}</td>
                  <td>{v.seller_name}</td>
                  <td>{v.items}</td>
                  <td className="num">{has(v.total_has_mg)}</td>
                  <td className="num"><b>{tl(v.total_try)}</b></td>
                  <td>{v.status === "issued" ? <Badge tone="good">Kesildi</Badge> : v.status === "cancelled" ? <Badge>İptal</Badge> : v.overdue ? <Badge tone="bad">Süresi geçti</Badge> : <Badge tone="warn">Taslak</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <VoucherForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
      {view && <VoucherView id={view} onClose={() => setView(null)} onChanged={refresh} />}
    </>
  );
}

interface Item { kind: string; milyem: number; w: Weight; qty: string; labor: string | null }
const NEW_ITEM: Item = { kind: "Bilezik", milyem: 916, w: { g: "", cm: "0" }, qty: "1", labor: null };

function VoucherForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { me, rates } = useSession();
  const [f, setF] = useState({ seller_name: "", seller_tc: "", seller_phone: "", seller_address: "", purchase_date: today(), payment_method: "transfer" });
  const [items, setItems] = useState<Item[]>([NEW_ITEM]);
  // Has fiyatı form açılınca alış kurundan gelir ve canlı kur oynasa da değişmez
  const [hasText, setHasText] = useState("");
  const [opened] = useState(() => rates.find((r) => r.code === "HAS")?.buy ?? 0);
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const edit = (i: number, patch: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const hasRate = rateOr(hasText, opened || (rates.find((r) => r.code === "HAS")?.buy ?? 0));
  const lines = items.map((i) => {
    const labor = i.labor === null ? me.labor[karatOf(i.milyem)] : Number(i.labor) || 0;
    const mg = weightMg(i.w) * Number(i.qty || 1);
    const cost = Math.round((mg * i.milyem * hasRate) / 1_000_000);
    const profit = Math.round((mg * labor * hasRate) / 1_000_000);
    return { labor, cost, profit, sale: cost + profit };
  });
  const sum = (k: "cost" | "profit" | "sale") => lines.reduce((a, l) => a + l[k], 0);
  return (
    <Modal title="Yeni gider pusulası" onClose={onClose} wide>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/vouchers", { body: { ...f, seller_tc: f.seller_tc || null, seller_phone: f.seller_phone || null, has_rate: hasRate,
            items: items.map((i, n) => ({ kind: i.kind, milyem: i.milyem, weight_mg: weightMg(i.w), qty: Number(i.qty || 1), labor_milyem: lines[n].labor })) } });
          toast("Taslak kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g4">
          <Field label="Satıcı ad soyad / unvan"><input value={f.seller_name} onChange={set("seller_name")} required /></Field>
          <Field label="T.C. kimlik no / VKN"><input value={f.seller_tc} onChange={set("seller_tc")} maxLength={11} /></Field>
          <Field label="Telefon"><input value={f.seller_phone} onChange={set("seller_phone")} /></Field>
          <Field label="Alım tarihi"><input type="date" value={f.purchase_date} onChange={set("purchase_date")} required /></Field>
        </div>
        <Field label="Adres (zorunlu)"><input value={f.seller_address} onChange={set("seller_address")} required /></Field>
        <div className="row gap" style={{ alignItems: "flex-end" }}>
          <h3>Alınan altın</h3><span className="spacer" />
          <div style={{ width: 190 }}><Field label="Has altın (TL/g)"><input value={hasText} onChange={(e) => setHasText(e.target.value)} placeholder={tlInput(hasRate)} inputMode="decimal" /></Field></div>
        </div>
        {items.map((it, i) => (
          <div className="gold-item" key={i}>
            <div className="grid" style={{ gridTemplateColumns: "1.5fr 1.1fr 1fr 1fr 0.9fr 0.8fr auto", alignItems: "end", gap: 8 }}>
              <Field label="Cinsi"><select value={it.kind} onChange={(e) => edit(i, { kind: e.target.value })}>{["Bilezik", "Kolye", "Yüzük", "Küpe", "Zincir", "Çeyrek", "Yarım", "Tam", "Hurda"].map((k) => <option key={k}>{k}</option>)}</select></Field>
              <KaratFields milyem={it.milyem} onChange={(milyem) => edit(i, { milyem })} />
              <WeightFields value={it.w} onChange={(w) => edit(i, { w })} />
              <Field label="Adet"><input type="number" min="1" value={it.qty} onChange={(e) => edit(i, { qty: e.target.value })} /></Field>
              <button type="button" className="icon-btn" aria-label="Kalemi sil" onClick={() => setItems(items.filter((_, j) => j !== i))} disabled={items.length === 1}>✕</button>
            </div>
            <div className="grid g4" style={{ alignItems: "end", gap: 8 }}>
              <Field label="Maliyet (otomatik)"><input readOnly value={tl(lines[i].cost)} /></Field>
              <Field label="İşçilik (milyem)"><input value={it.labor ?? String(lines[i].labor)} onChange={(e) => edit(i, { labor: e.target.value })} inputMode="numeric" /></Field>
              <Field label="Satış (otomatik)"><input readOnly value={tl(lines[i].sale)} /></Field>
              <Field label="Kâr (otomatik)"><input readOnly value={tl(lines[i].profit)} style={{ color: "var(--good)" }} /></Field>
            </div>
          </div>
        ))}
        <div className="muted" style={{ fontSize: 12 }}>Maliyet = has altın × gram × milyem ÷ 1000. Satış ve kâr, işçilik eklenerek hesaplanan tahmindir; satıcıya ödenen tutar maliyettir.</div>
        <div className="row gap wrap">
          <button type="button" className="small" onClick={() => setItems([...items, NEW_ITEM])}>+ Kalem ekle</button>
          <span className="spacer" />
          <Field label="Ödeme"><select value={f.payment_method} onChange={set("payment_method")}><option value="transfer">Havale/EFT</option><option value="cash">Nakit</option></select></Field>
          <div className="right"><div style={{ fontSize: 20 }}>Ödenecek <b className="num">{tl(sum("cost"))}</b></div><div className="muted">Satış {tl(sum("sale"))} · kâr {tl(sum("profit"))}</div></div>
        </div>
        <button className="primary">Taslak olarak kaydet</button>
      </form>
    </Modal>
  );
}

function VoucherView({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { data, reload } = useApi(`/vouchers/${id}`);
  if (!data) return null;
  const { voucher: v, items, store } = data;
  const act = async (a: string) => {
    try { await api(`/vouchers/${id}/${a}`, { body: {} }); toast(a === "issue" ? "Pusula kesildi" : "İptal edildi"); reload(); onChanged(); }
    catch (err) { toast((err as Error).message, "bad"); }
  };
  return (
    <Modal title={`Gider pusulası GP-${String(v.id).padStart(5, "0")}`} onClose={onClose} wide>
      <div className="stack">
        <div className="grid g2">
          <div><h3>Düzenleyen</h3><b>{store.name}</b><div className="muted">VKN {store.vkn}</div></div>
          <div><h3>Satıcı</h3><b>{v.seller_name}</b><div className="muted">{v.seller_tc && `${v.seller_tc.length === 10 ? "VKN" : "T.C."} ${v.seller_tc} · `}{v.seller_address}</div></div>
        </div>
        <table>
          <thead><tr><th>Cinsi</th><th className="num">Ayar</th><th className="num">Gram</th><th className="num">Adet</th><th className="num">Birim</th><th className="num">Tutar</th></tr></thead>
          <tbody>{items.map((i: any) => <tr key={i.id}><td>{i.kind}</td><td className="num">{i.milyem}</td><td className="num">{gr(i.weight_mg)}</td><td className="num">{i.qty}</td><td className="num">{tl(i.unit_price_try)}</td><td className="num">{tl(i.total_try)}</td></tr>)}</tbody>
        </table>
        <div className="row"><span>Alım tarihi: {date(v.purchase_date)}{v.has_rate && <span className="muted"> · has altın {tl(v.has_rate)}/g</span>}</span><span className="spacer" /><b style={{ fontSize: 18 }}>{tl(v.total_try)}</b></div>
        {items.some((i: any) => i.sale_try) && <div className="row muted no-print"><span>İşçilikle tahmini satış</span><span className="spacer" />{tl(items.reduce((a: number, i: any) => a + (i.sale_try ?? i.total_try), 0))}</div>}
        {v.withholding_try > 0 && <div className="row muted"><span>Stopaj</span><span className="spacer" />{tl(v.withholding_try)}</div>}
        <div className="row gap no-print">
          {v.status === "draft" && <><button className="primary" onClick={() => act("issue")}>Kesinleştir</button><button className="danger" onClick={() => act("cancel")}>İptal et</button></>}
          <button onClick={() => window.print()}>Yazdır</button>
        </div>
      </div>
    </Modal>
  );
}
