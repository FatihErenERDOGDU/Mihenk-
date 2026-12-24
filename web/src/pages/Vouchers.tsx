import { useState } from "react";
import { api, date, gr, has, tl, today, toKurus, toMg } from "../api";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Stat, toast, useApi } from "../components/ui";

export default function Vouchers() {
  const { data: s, reload: rs } = useApi("/vouchers/summary");
  const { data, reload } = useApi<any[]>("/vouchers");
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<number | null>(null);
  const refresh = () => { rs(); reload(); };
  return (
    <>
      <PageHeader title="Alış" subtitle="Gider pusulası ile bireylerden hurda / eski altın alımı (VUK 234)" actions={<button className="primary" onClick={() => setAdding(true)}>+ Yeni gider pusulası</button>} />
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

function VoucherForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ seller_name: "", seller_tc: "", seller_phone: "", seller_address: "", purchase_date: today(), payment_method: "transfer" });
  const [items, setItems] = useState([{ kind: "Bilezik", milyem: "916", weight: "", qty: "1", price: "" }]);
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const total = items.reduce((a, i) => a + Math.round((toMg(i.weight) * Number(i.qty || 1) * toKurus(i.price)) / 1000), 0);
  return (
    <Modal title="Yeni gider pusulası" onClose={onClose} wide>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/vouchers", { body: { ...f, seller_tc: f.seller_tc || null, seller_phone: f.seller_phone || null,
            items: items.map((i) => ({ kind: i.kind, milyem: Number(i.milyem), weight_mg: toMg(i.weight), qty: Number(i.qty || 1), unit_price_try: toKurus(i.price) })) } });
          toast("Taslak kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g4">
          <Field label="Satıcı ad soyad"><input value={f.seller_name} onChange={set("seller_name")} required /></Field>
          <Field label="T.C. kimlik no"><input value={f.seller_tc} onChange={set("seller_tc")} maxLength={11} /></Field>
          <Field label="Telefon"><input value={f.seller_phone} onChange={set("seller_phone")} /></Field>
          <Field label="Alım tarihi"><input type="date" value={f.purchase_date} onChange={set("purchase_date")} required /></Field>
        </div>
        <Field label="Adres (zorunlu)"><input value={f.seller_address} onChange={set("seller_address")} required /></Field>
        <h3>Alınan altın</h3>
        {items.map((it, i) => (
          <div className="grid" style={{ gridTemplateColumns: "2fr 1.3fr 1fr 0.7fr 1.2fr auto", alignItems: "end" }} key={i}>
            <Field label="Cinsi"><select value={it.kind} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, kind: e.target.value } : x))}>{["Bilezik", "Kolye", "Yüzük", "Küpe", "Zincir", "Çeyrek", "Yarım", "Tam", "Hurda"].map((k) => <option key={k}>{k}</option>)}</select></Field>
            <Field label="Ayar"><select value={it.milyem} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, milyem: e.target.value } : x))}><option value="916">22 ayar</option><option value="750">18 ayar</option><option value="585">14 ayar</option><option value="995">24 ayar</option></select></Field>
            <Field label="Gram"><input value={it.weight} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, weight: e.target.value } : x))} required /></Field>
            <Field label="Adet"><input value={it.qty} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></Field>
            <Field label="Birim TL/g"><input value={it.price} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, price: e.target.value } : x))} required /></Field>
            <button type="button" className="icon-btn" onClick={() => setItems(items.filter((_, j) => j !== i))} disabled={items.length === 1}>✕</button>
          </div>
        ))}
        <div className="row gap">
          <button type="button" className="small" onClick={() => setItems([...items, { kind: "Bilezik", milyem: "916", weight: "", qty: "1", price: "" }])}>+ Kalem ekle</button>
          <span className="spacer" />
          <Field label="Ödeme"><select value={f.payment_method} onChange={set("payment_method")}><option value="transfer">Havale/EFT</option><option value="cash">Nakit</option></select></Field>
          <div style={{ fontSize: 20 }}>Toplam <b className="num">{tl(total)}</b></div>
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
          <div><h3>Satıcı</h3><b>{v.seller_name}</b><div className="muted">{v.seller_tc && `T.C. ${v.seller_tc} · `}{v.seller_address}</div></div>
        </div>
        <table>
          <thead><tr><th>Cinsi</th><th className="num">Ayar</th><th className="num">Gram</th><th className="num">Adet</th><th className="num">Birim</th><th className="num">Tutar</th></tr></thead>
          <tbody>{items.map((i: any) => <tr key={i.id}><td>{i.kind}</td><td className="num">{i.milyem}</td><td className="num">{gr(i.weight_mg)}</td><td className="num">{i.qty}</td><td className="num">{tl(i.unit_price_try)}</td><td className="num">{tl(i.total_try)}</td></tr>)}</tbody>
        </table>
        <div className="row"><span>Alım tarihi: {date(v.purchase_date)}</span><span className="spacer" /><b style={{ fontSize: 18 }}>{tl(v.total_try)}</b></div>
        {v.withholding_try > 0 && <div className="row muted"><span>Stopaj</span><span className="spacer" />{tl(v.withholding_try)}</div>}
        <div className="row gap no-print">
          {v.status === "draft" && <><button className="primary" onClick={() => act("issue")}>Kesinleştir</button><button className="danger" onClick={() => act("cancel")}>İptal et</button></>}
          <button onClick={() => window.print()}>Yazdır</button>
        </div>
      </div>
    </Modal>
  );
}
