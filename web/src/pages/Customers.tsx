import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, CHANNEL_LABEL, has, tl } from "../api";
import { Badge, ChannelTabs, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, toast, useApi } from "../components/ui";

const KIND: Record<string, string> = { person: "Bireysel", company: "Kurumsal", supplier: "Toptancı", workshop: "Atölye" };

export default function Customers() {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("");
  const [kind, setKind] = useState("");
  const [active, setActive] = useState("1");
  const [adding, setAdding] = useState(false);
  const { data, reload } = useApi<any[]>(`/customers?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ""}&active=${active}&channel=${channel}`);
  return (
    <>
      <PageHeader title="Müşteriler" subtitle="Müşteri, toptancı ve atölye hesapları; TL ve has bakiyeleri" actions={<button className="gold" onClick={() => setAdding(true)}>+ Yeni müşteri</button>} />
      <ChannelTabs value={channel} onChange={setChannel} />
      <div className="card flush">
        <div className="row gap wrap" style={{ padding: 14, borderBottom: "1px solid var(--line)" }}>
          <input placeholder="Ad, müşteri kodu, telefon, e-posta veya T.C. ara" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
          <Segmented value={kind} onChange={setKind} options={[["", "Tümü"], ["person", "Bireysel"], ["company", "Kurumsal"], ["supplier", "Toptancı"], ["workshop", "Atölye"]]} />
          <select value={active} onChange={(e) => setActive(e.target.value)} style={{ width: 130 }} aria-label="Durum"><option value="1">Aktif</option><option value="0">Pasif</option><option value="">Tümü</option></select>
        </div>
        {data?.length === 0 && <Empty>Kayıt yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead><tr><th>Müşteri</th><th>Kod</th><th>Tür</th><th className="num">Alışveriş</th><th>Telefon</th><th>E-posta</th><th>Kimlik</th><th className="num">TL bakiye</th><th className="num">Has bakiye</th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id} className="click" onClick={() => nav(`/musteriler/${c.id}`)}>
                  <td><b>{c.name}</b> {c.risk === "high" && <Badge tone="bad">Yüksek risk</Badge>}{!c.active && <Badge>Pasif</Badge>}{(c.city || c.channel !== "store") && <div className="muted">{[c.channel !== "store" && `${CHANNEL_LABEL[c.channel]}${c.external_id ? ` no ${c.external_id}` : ""}`, c.city].filter(Boolean).join(" · ")}</div>}</td>
                  <td className="mono">{c.code}</td>
                  <td>{KIND[c.kind]}</td>
                  <td className="num">{c.sale_count > 1 ? <Badge tone="gold">{c.sale_count} alışveriş</Badge> : c.sale_count || "—"}</td>
                  <td>{c.phone}</td>
                  <td>{c.email}</td>
                  <td>{c.kyc_verified_at ? <Badge tone="good">Doğrulandı</Badge> : <Badge>Yok</Badge>}</td>
                  <td className="num" style={{ color: c.bal_try > 0 ? "var(--good)" : c.bal_try < 0 ? "var(--bad)" : undefined }}>{tl(c.bal_try)}</td>
                  <td className="num" style={{ color: c.bal_has > 0 ? "var(--good)" : c.bal_has < 0 ? "var(--bad)" : undefined }}>{has(c.bal_has)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <CustomerForm onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); reload(); nav(`/musteriler/${id}`); }} />}
    </>
  );
}

export function CustomerForm({ initial, onClose, onSaved }: { initial?: any; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ kind: "person", name: "", phone: "", email: "", tc_no: "", vkn: "", address: "", city: "", town: "", tax_office: "", birth_date: "", marketing_consent: false, ...(initial ?? {}) });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <Modal title={initial ? "Müşteriyi düzenle" : "Yeni kayıt"} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const body: any = { kind: f.kind, name: f.name, phone: f.phone || null, email: f.email || null, tc_no: f.tc_no || null, vkn: f.vkn || null, address: f.address || null, city: f.city || null, town: f.town || null, tax_office: f.tax_office || null, birth_date: f.birth_date || null, marketing_consent: !!f.marketing_consent };
        try {
          if (initial) { await api(`/customers/${initial.id}`, { method: "PUT", body }); onSaved(initial.id); }
          else { const r = await api("/customers", { body }); onSaved(r.id); }
          toast("Kaydedildi");
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g2">
          <Field label="Tür"><select value={f.kind} onChange={set("kind")}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Ad soyad / unvan"><input value={f.name} onChange={set("name")} required /></Field>
          <Field label="Telefon"><input value={f.phone ?? ""} onChange={set("phone")} placeholder="05xx" /></Field>
          <Field label="E-posta"><input type="email" value={f.email ?? ""} onChange={set("email")} /></Field>
          <Field label="Doğum tarihi"><input type="date" value={f.birth_date ?? ""} onChange={set("birth_date")} /></Field>
          <Field label="T.C. kimlik no"><input value={f.tc_no ?? ""} onChange={set("tc_no")} maxLength={11} /></Field>
          <Field label="VKN"><input value={f.vkn ?? ""} onChange={set("vkn")} maxLength={10} /></Field>
          <Field label="Vergi dairesi"><input value={f.tax_office ?? ""} onChange={set("tax_office")} /></Field>
        </div>
        <Field label="Adres"><input value={f.address ?? ""} onChange={set("address")} /></Field>
        <div className="grid g2">
          <Field label="İl"><input value={f.city ?? ""} onChange={set("city")} /></Field>
          <Field label="İlçe"><input value={f.town ?? ""} onChange={set("town")} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={!!f.marketing_consent} onChange={set("marketing_consent")} /> Kampanya mesajı almaya açık rıza verdi (KVKK / İYS)</label>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}
