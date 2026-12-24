import { useEffect, useState } from "react";
import { api, date, gr, tl, today, toKurus, toMg } from "../api";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, toast, useApi } from "../components/ui";

export default function Savings() {
  const [tab, setTab] = useState<"savings" | "days">("savings");
  return (
    <>
      <PageHeader title="Birikim & Altın Günü" subtitle="Müşterileriniz TL yatırsın, o günün kuruyla altın biriktirsin"
        actions={<Segmented value={tab} onChange={setTab} options={[["savings", "Birikim hesapları"], ["days", "Altın günleri"]]} />} />
      {tab === "savings" ? <SavingsList /> : <GoldDays />}
    </>
  );
}

function CustomerPicker({ onPick, label = "Müşteri" }: { onPick: (c: any) => void; label?: string }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<any[]>([]);
  useEffect(() => { if (q.length >= 2) api(`/customers?q=${encodeURIComponent(q)}`).then(setFound); else setFound([]); }, [q]);
  return (
    <Field label={label}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ad veya telefon ara" />
      {found.slice(0, 5).map((c) => <button type="button" key={c.id} className="small" onClick={() => { onPick(c); setQ(""); }}>{c.name} <span className="muted">{c.phone}</span></button>)}
    </Field>
  );
}

function SavingsList() {
  const { data, reload } = useApi<any[]>("/savings");
  const [adding, setAdding] = useState(false);
  const [dep, setDep] = useState<any>(null);
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><span className="spacer" /><button className="primary" onClick={() => setAdding(true)}>+ Birikim hesabı aç</button></div>
      <div className="grid g3">
        {data?.length === 0 && <Empty>Henüz birikim hesabı yok.</Empty>}
        {data?.map((a) => {
          const pct = a.target_mg ? Math.min(100, (a.balance_mg / a.target_mg) * 100) : 0;
          return (
            <div className="card stack" key={a.id}>
              <div className="row"><div><b>{a.customer_name}</b><div className="muted">{a.name}</div></div><span className="spacer" /><Badge tone="gold">{a.rate_code}</Badge></div>
              <div className="stat-value">{gr(a.balance_mg, 3)}</div>
              {a.target_mg && <><div className="progress"><div style={{ width: `${pct}%` }} /></div><div className="muted">Hedef {gr(a.target_mg)} · %{pct.toFixed(0)}</div></>}
              <div className="muted">Toplam yatırılan {tl(a.paid_try)} · son {date(a.last_at)}</div>
              <div className="row gap"><button className="small primary" onClick={() => setDep(a)}>Para yatır</button>
                <button className="small" onClick={async () => {
                  const g = prompt("Teslim edilecek gram", "1"); if (!g) return;
                  try { await api(`/savings/${a.id}/withdraw`, { body: { weight_mg: toMg(g) } }); toast("Teslim kaydedildi"); reload(); } catch (e) { toast((e as Error).message, "bad"); }
                }}>Altın teslim et</button></div>
            </div>
          );
        })}
      </div>
      {adding && <NewSaving onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {dep && (
        <Modal title={`${dep.customer_name} · para yatır`} onClose={() => setDep(null)}>
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            const v = (e.currentTarget.elements.namedItem("amt") as HTMLInputElement).value;
            const method = (e.currentTarget.elements.namedItem("method") as HTMLSelectElement).value;
            try { const r = await api(`/savings/${dep.id}/deposit`, { body: { amount_try: toKurus(v), method } }); toast(`${gr(r.weight_mg, 3)} altın eklendi`); setDep(null); reload(); }
            catch (err) { toast((err as Error).message, "bad"); }
          }}>
            <Field label="Tutar (TL)" hint="Bugünkü satış kuruyla grama çevrilir ve fiyat sabitlenir"><input name="amt" autoFocus required /></Field>
            <Field label="Ödeme şekli"><select name="method"><option value="cash">Nakit (kasaya girer)</option><option value="card">Kart</option><option value="transfer">Havale/EFT</option></select></Field>
            <button className="primary">Yatır</button>
          </form>
        </Modal>
      )}
    </>
  );
}

function NewSaving({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [cust, setCust] = useState<any>(null);
  const [name, setName] = useState("Altın birikimi");
  const [target, setTarget] = useState("");
  const [rate, setRate] = useState("GRAM");
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Birikim hesabı aç" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!cust) return setError("Müşteri seçin");
        try { await api("/savings", { body: { customer_id: cust.id, name, rate_code: rate, target_mg: target ? toMg(target) : undefined } }); toast("Hesap açıldı"); onSaved(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        {cust ? <div className="row gap"><b>{cust.name}</b><span className="spacer" /><button type="button" className="small" onClick={() => setCust(null)}>Değiştir</button></div> : <CustomerPicker onPick={setCust} />}
        <Field label="Hesap adı"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid g2">
          <Field label="Birikim türü"><select value={rate} onChange={(e) => setRate(e.target.value)}><option value="GRAM">Gram altın (24 ayar)</option><option value="A22">22 ayar gram</option><option value="CEYREK">Çeyrek</option></select></Field>
          <Field label="Hedef (gram)"><input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="50" /></Field>
        </div>
        <button className="primary">Aç</button>
      </form>
    </Modal>
  );
}

function GoldDays() {
  const { data, reload } = useApi<any[]>("/gold-days");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><span className="spacer" /><button className="primary" onClick={() => setAdding(true)}>+ Altın günü kur</button></div>
      <div className="card flush">
        {data?.length === 0 && <Empty>Henüz altın günü yok.</Empty>}
        {!!data?.length && <table><thead><tr><th>Ad</th><th>Üye</th><th>Kişi başı</th><th>Dönem</th><th>Başlangıç</th><th className="num">Alınan ödeme</th></tr></thead><tbody>
          {data.map((g) => <tr className="click" key={g.id} onClick={() => setOpen(g.id)}><td><b>{g.name}</b></td><td>{g.members}</td><td>{gr(g.per_member_mg)}</td><td>{g.period === "monthly" ? "Aylık" : "Haftalık"}</td><td>{date(g.start_date)}</td><td className="num">{g.payments}</td></tr>)}
        </tbody></table>}
      </div>
      {adding && <NewGoldDay onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {open && <GoldDayView id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function NewGoldDay({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [members, setMembers] = useState<any[]>([]);
  const [f, setF] = useState({ name: "", per: "1,75", period: "monthly", start: today() });
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Altın günü kur" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api("/gold-days", { body: { name: f.name, per_member_mg: toMg(f.per), period: f.period, start_date: f.start, member_ids: members.map((m) => m.id) } }); toast("Altın günü kuruldu"); onSaved(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <Field label="Ad"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required placeholder="Komşular altın günü" /></Field>
        <div className="grid g3">
          <Field label="Kişi başı gram"><input value={f.per} onChange={(e) => setF({ ...f, per: e.target.value })} /></Field>
          <Field label="Dönem"><select value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })}><option value="monthly">Aylık</option><option value="weekly">Haftalık</option></select></Field>
          <Field label="Başlangıç"><input type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        </div>
        <CustomerPicker label="Üye ekle (sıra eklenme sırasıdır)" onPick={(c) => !members.some((m) => m.id === c.id) && setMembers([...members, c])} />
        <ol>{members.map((m) => <li key={m.id}>{m.name} <button type="button" className="icon-btn" onClick={() => setMembers(members.filter((x) => x.id !== m.id))}>✕</button></li>)}</ol>
        <button className="primary" disabled={members.length < 2}>Kur</button>
      </form>
    </Modal>
  );
}

function GoldDayView({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, reload } = useApi(`/gold-days/${id}`);
  if (!data) return null;
  return (
    <Modal title={data.goldDay.name} onClose={onClose} wide>
      <table>
        <thead><tr><th>Tur</th><th>Tarih</th><th>Alan</th><th className="num">Toplanan</th><th>Ödemeler</th></tr></thead>
        <tbody>{data.rounds.map((r: any) => (
          <tr key={r.round}>
            <td>{r.round}</td><td>{date(r.date)}</td><td><b>{r.receiver}</b></td>
            <td className="num">{gr(r.collected_mg)} / {gr(r.expected_mg)}</td>
            <td><div className="row gap wrap">{data.members.filter((m: any) => m.id !== r.receiver_member_id).map((m: any) => {
              const paid = r.paid_member_ids.includes(m.id);
              return <button key={m.id} className={`small ${paid ? "" : "ghost"}`} disabled={paid} onClick={async () => {
                try { await api(`/gold-days/${id}/pay`, { body: { round: r.round, member_id: m.id } }); reload(); } catch (e) { toast((e as Error).message, "bad"); }
              }}>{paid ? "✓ " : "○ "}{m.name.split(" ")[0]}</button>;
            })}</div></td>
          </tr>))}
        </tbody>
      </table>
    </Modal>
  );
}
