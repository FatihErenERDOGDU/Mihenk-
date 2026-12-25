import { useEffect, useState } from "react";
import { api, date, gr, JOB_STATUS, tl, toKurus, toMg } from "../api";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, toast, useApi } from "../components/ui";

const FLOW = ["received", "in_workshop", "ready", "delivered"];

export default function Jobs() {
  const [status, setStatus] = useState("open");
  const { data, reload } = useApi<any[]>(`/jobs?status=${status}`);
  const [adding, setAdding] = useState(false);
  const move = async (j: any, s: string) => {
    await api(`/jobs/${j.id}`, { method: "PATCH", body: { status: s } });
    toast(s === "ready" ? "Hazır. Müşteriye bildirim gönderildi." : `Durum: ${JOB_STATUS[s]}`);
    reload();
  };
  return (
    <>
      <PageHeader title="Tamir & Sipariş" subtitle="Müşteri ürünleri, atölye ve teslim takibi" actions={<>
        <Segmented value={status} onChange={setStatus} options={[["open", "Açık"], ["ready", "Hazır"], ["delivered", "Teslim edilen"], ["", "Tümü"]]} />
        <button className="primary" onClick={() => setAdding(true)}>+ Yeni kayıt</button>
      </>} />
      <div className="card flush">
        {data?.length === 0 && <Empty>Kayıt yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead><tr><th>Takip</th><th>İş</th><th>Müşteri</th><th>Atölye</th><th className="num">Ücret</th><th className="num">Kapora</th><th>Teslim</th><th>Durum</th><th></th></tr></thead>
            <tbody>
              {data.map((j) => {
                const next = FLOW[FLOW.indexOf(j.status) + 1];
                return (
                  <tr key={j.id}>
                    <td className="mono">{j.tracking_code}</td>
                    <td><b>{j.title}</b> <Badge tone="gold">{j.kind === "repair" ? "Tamir" : "Sipariş"}</Badge><div className="muted">{j.description}{j.weight_in_mg ? ` · ${gr(j.weight_in_mg)}` : ""}{j.size ? ` · ölçü ${j.size}` : ""}</div></td>
                    <td>{j.customer_name}<div className="muted">{j.customer_phone}</div></td>
                    <td>{j.workshop_name ?? "—"}</td>
                    <td className="num">{tl(j.estimate_try)}</td>
                    <td className="num">{tl(j.deposit_try)}</td>
                    <td>{j.late ? <Badge tone="bad">{date(j.due_date)} gecikti</Badge> : date(j.due_date)}</td>
                    <td><Badge tone={j.status === "ready" ? "good" : j.status === "cancelled" ? "bad" : "neutral"}>{JOB_STATUS[j.status]}</Badge></td>
                    <td className="right">{next && <button className="small" onClick={() => move(j, next)}>→ {JOB_STATUS[next]}</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {adding && <JobForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </>
  );
}

function JobForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState("");
  const [cust, setCust] = useState<any>(null);
  const [found, setFound] = useState<any[]>([]);
  const { data: workshops } = useApi<any[]>("/customers?kind=workshop");
  const [f, setF] = useState({ kind: "repair", title: "", description: "", weight: "", milyem: "585", size: "", workshop_id: "", estimate: "", deposit: "", deposit_method: "cash", due_date: "" });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { if (q.length >= 2) api(`/customers?q=${encodeURIComponent(q)}`).then(setFound); else setFound([]); }, [q]);
  return (
    <Modal title="Yeni tamir / sipariş" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!cust) return setError("Müşteri seçin.");
        try {
          const r = await api("/jobs", { body: { customer_id: cust.id, kind: f.kind, title: f.title, description: f.description || undefined,
            weight_in_mg: f.weight ? toMg(f.weight) : undefined, milyem: Number(f.milyem), size: f.size || undefined,
            workshop_id: f.workshop_id ? Number(f.workshop_id) : null, estimate_try: toKurus(f.estimate || "0"), deposit_try: toKurus(f.deposit || "0"), deposit_method: f.deposit ? f.deposit_method : null, due_date: f.due_date || undefined } });
          toast(`Kaydedildi. Takip kodu: ${r.tracking_code}`); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <Field label="Müşteri">
          {cust ? <div className="row gap"><b>{cust.name}</b><span className="muted">{cust.phone}</span><span className="spacer" /><button type="button" className="small" onClick={() => setCust(null)}>Değiştir</button></div>
            : <><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ad veya telefon ara" />{found.slice(0, 5).map((c) => <button type="button" key={c.id} className="small" onClick={() => setCust(c)}>{c.name} <span className="muted">{c.phone}</span></button>)}</>}
        </Field>
        <div className="grid g2">
          <Field label="Tür"><select value={f.kind} onChange={set("kind")}><option value="repair">Tamir</option><option value="order">Özel sipariş</option></select></Field>
          <Field label="Başlık"><input value={f.title} onChange={set("title")} required placeholder="Kolye zinciri lehim" /></Field>
        </div>
        <Field label="Açıklama"><input value={f.description} onChange={set("description")} /></Field>
        <div className="grid g3">
          <Field label="Gram"><input value={f.weight} onChange={set("weight")} /></Field>
          <Field label="Ayar"><select value={f.milyem} onChange={set("milyem")}><option value="916">22</option><option value="750">18</option><option value="585">14</option></select></Field>
          <Field label="Ölçü"><input value={f.size} onChange={set("size")} /></Field>
        </div>
        <div className="grid g2">
          <Field label="Atölye"><select value={f.workshop_id} onChange={set("workshop_id")}><option value="">—</option>{workshops?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label="Teslim tarihi"><input type="date" value={f.due_date} onChange={set("due_date")} /></Field>
          <Field label="Ücret (TL)"><input value={f.estimate} onChange={set("estimate")} /></Field>
          <Field label="Kapora (TL)" hint="Cariye müşteri alacağı olarak işlenir"><input value={f.deposit} onChange={set("deposit")} /></Field>
          <Field label="Kapora ödeme şekli"><select value={f.deposit_method} onChange={set("deposit_method")}><option value="cash">Nakit (kasaya girer)</option><option value="card">Kart</option><option value="transfer">Havale/EFT</option></select></Field>
        </div>
        <button className="primary">Kaydet ve müşteriye takip kodu gönder</button>
      </form>
    </Modal>
  );
}
