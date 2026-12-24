import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, date, dateTime, has, JOB_STATUS, tl, toKurus, toMg } from "../api";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Stat, toast, useApi } from "../components/ui";
import { CustomerForm } from "./Customers";

const LEDGER_KIND: Record<string, string> = {
  collection: "Tahsilat", payment: "Ödeme / borçlandırma", deposit_in: "Emanet / kapora alındı", deposit_out: "Emanet teslim edildi",
  opening: "Devir", adjustment: "Düzeltme", sale: "Veresiye satış", sale_cancel: "Satış iptali",
  purchase: "Toptancı alışı", purchase_cancel: "Alış iptali",
};

export default function CustomerDetail() {
  const { id } = useParams();
  const { data, reload } = useApi(`/customers/${id}`);
  const [editing, setEditing] = useState(false);
  const [ledger, setLedger] = useState(false);
  const [kyc, setKyc] = useState(false);
  if (!data) return null;
  const { customer: c, balances: b } = data;
  return (
    <>
      <PageHeader
        title={c.name}
        subtitle={[!c.active && "Pasif", c.phone, c.email, c.city].filter(Boolean).join(" · ")}
        actions={<>
          <button onClick={() => setEditing(true)}>Düzenle</button>
          <button onClick={async () => {
            try { await api(`/customers/${c.id}`, { method: "PUT", body: { active: !c.active } }); toast(c.active ? "Pasife alındı" : "Aktife alındı"); reload(); }
            catch (e) { toast((e as Error).message, "bad"); }
          }}>{c.active ? "Pasife al" : "Aktife al"}</button>
          <button onClick={() => setKyc(true)}>Kimlik tespiti</button>
          <button className="primary" onClick={() => setLedger(true)}>+ Cari hareket</button>
        </>}
      />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat label="TL bakiye" value={tl(b.TRY)} tone={b.TRY > 0 ? "good" : b.TRY < 0 ? "bad" : undefined} hint={b.TRY > 0 ? "müşterinin borcu" : b.TRY < 0 ? "bizim borcumuz (kapora vb.)" : "bakiye yok"} />
        <Stat label="Has bakiye" value={has(b.HAS)} tone={b.HAS > 0 ? "good" : b.HAS < 0 ? "bad" : undefined} hint={b.HAS < 0 ? "emanet altın" : b.HAS > 0 ? "altın alacağımız" : "bakiye yok"} />
        <Stat label="Kimlik" value={c.kyc_verified_at ? "Doğrulandı" : "Yok"} tone={c.kyc_verified_at ? "good" : "warn"} hint={c.kyc_verified_at ? `${date(c.kyc_verified_at)} · ${c.kyc_method === "nfc" ? "NFC çip" : "elle"}` : "370.000 TL üstü işlemde zorunlu"} />
        <Stat label="Risk" value={{ low: "Düşük", medium: "Orta", high: "Yüksek" }[c.risk as string]} tone={c.risk === "high" ? "bad" : undefined} />
      </div>
      <div className="grid g2">
        <div className="card flush">
          <div className="card-head"><h3>Cari hareketler</h3></div>
          {data.ledger.length === 0 && <Empty>Hareket yok</Empty>}
          <table><tbody>
            {data.ledger.map((l: any) => (
              <tr key={l.id}>
                <td><b>{LEDGER_KIND[l.kind] ?? l.kind}</b><div className="muted">{l.note}</div></td>
                <td className="muted">{dateTime(l.created_at)}</td>
                <td className="num" style={{ color: l.amount > 0 ? "var(--good)" : "var(--bad)" }}>{l.currency === "HAS" ? has(l.amount) : l.currency === "TRY" ? tl(l.amount) : `${(l.amount / 100).toLocaleString("tr-TR")} ${l.currency}`}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div className="stack">
          <div className="card flush">
            <div className="card-head"><h3>Satışlar</h3></div>
            {data.sales.length === 0 && <Empty>Satış yok</Empty>}
            <table><tbody>
              {data.sales.map((s: any) => (
                <tr key={s.id}><td><Link to={`/satislar/${s.id}`}>#{s.id}</Link></td><td className="muted">{dateTime(s.created_at)}</td><td className="num">{tl(s.total_try)}</td><td>{s.status === "cancelled" && <Badge tone="bad">İptal</Badge>}</td></tr>
              ))}
            </tbody></table>
          </div>
          <div className="card flush">
            <div className="card-head"><h3>Tamir & sipariş</h3></div>
            {data.jobs.length === 0 && <Empty>Kayıt yok</Empty>}
            <table><tbody>
              {data.jobs.map((j: any) => (
                <tr key={j.id}><td>{j.title}</td><td className="mono">{j.tracking_code}</td><td><Badge>{JOB_STATUS[j.status]}</Badge></td></tr>
              ))}
            </tbody></table>
          </div>
        </div>
      </div>
      {editing && <CustomerForm initial={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {ledger && <LedgerForm id={c.id} onClose={() => setLedger(false)} onSaved={() => { setLedger(false); reload(); }} />}
      {kyc && <KycForm customer={c} onClose={() => setKyc(false)} onSaved={() => { setKyc(false); reload(); }} />}
    </>
  );
}

function LedgerForm({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: "collection", currency: "TRY", amount: "", method: "cash", note: "" });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const showMethod = f.currency === "TRY" && f.kind !== "opening";
  return (
    <Modal title="Cari hareket" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const amount = f.currency === "HAS" ? toMg(f.amount) : toKurus(f.amount);
        try { await api(`/customers/${id}/ledger`, { body: { kind: f.kind, currency: f.currency, amount, method: showMethod ? f.method || null : null, note: f.note || undefined } }); toast("Kaydedildi"); onSaved(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <Field label="İşlem">
          <select value={f.kind} onChange={set("kind")}>
            <option value="collection">Tahsilat (müşteri ödedi)</option>
            <option value="payment">Borçlandır (müşteriye mal/para verdik)</option>
            <option value="deposit_in">Emanet altın / kapora aldık</option>
            <option value="deposit_out">Emaneti teslim ettik</option>
            <option value="opening">Devir bakiyesi</option>
          </select>
        </Field>
        <div className="grid g2">
          <Field label="Birim">
            <select value={f.currency} onChange={set("currency")}>
              <option value="TRY">TL</option><option value="HAS">Has altın (gram)</option><option value="USD">USD</option><option value="EUR">EUR</option>
            </select>
          </Field>
          <Field label={f.currency === "HAS" ? "Gram (has)" : "Tutar"}><input value={f.amount} onChange={set("amount")} required /></Field>
        </div>
        {showMethod && <Field label="Ödeme şekli" hint="Nakit seçilirse kasaya işlenir"><select value={f.method} onChange={set("method")}><option value="cash">Nakit</option><option value="card">Kart</option><option value="transfer">Havale/EFT</option><option value="">Para hareketi yok</option></select></Field>}
        <Field label="Açıklama"><input value={f.note} onChange={set("note")} /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}

function KycForm({ customer, onClose, onSaved }: { customer: any; onClose: () => void; onSaved: () => void }) {
  const [method, setMethod] = useState("nfc");
  const [doc, setDoc] = useState("");
  const [informed, setInformed] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Kimlik tespiti ve yaptırım taraması" onClose={onClose}>
      <div className="stack">
        <ErrorBox error={error} />
        {!customer.tc_no && !customer.vkn && <div className="alert warn">Önce müşteri kaydına T.C. kimlik no veya VKN ekleyin.</div>}
        <details className="alert info"><summary><b>Müşteriye bilgilendirme metni (KVKK)</b></summary>
          <p>Kimlik bilgileriniz 5549 sayılı Kanun ve ilgili mevzuat gereği kimlik tespiti, yaptırım listesi taraması ve yasal saklama yükümlülüğü amacıyla işlenir ve mevzuatta öngörülen süre boyunca saklanır.</p>
        </details>
        <label className="check"><input type="checkbox" checked={informed} onChange={(e) => setInformed(e.target.checked)} /> Müşteriyi bu metinle bilgilendirdim</label>
        <div className="grid g2">
          <Field label="Yöntem"><select value={method} onChange={(e) => setMethod(e.target.value)}><option value="nfc">Kimlik kartı çipi (NFC)</option><option value="manual">Belge üzerinden elle</option></select></Field>
          <Field label="Kimlik belge no"><input value={doc} onChange={(e) => setDoc(e.target.value)} /></Field>
        </div>
        {result && (result.result === "clear"
          ? <div className="alert good">Tarama temiz ({result.screened_entries} kayıtlık liste). Kimlik tespiti kaydedildi.</div>
          : <div className="alert bad">Yaptırım listesiyle eşleşme: {result.lists.join(", ")}. İşlemi yapmayın, MASAK bildirim sürecini başlatın.</div>)}
        {!result ? (
          <button className="primary" disabled={!informed || !doc} onClick={async () => {
            try { setResult(await api(`/customers/${customer.id}/kyc`, { body: { method, doc_no: doc, informed_kvkk: informed } })); }
            catch (err) { setError((err as Error).message); }
          }}>Tara ve kaydet</button>
        ) : <button onClick={onSaved}>Kapat</button>}
      </div>
    </Modal>
  );
}
