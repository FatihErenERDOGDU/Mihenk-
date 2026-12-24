import { useState } from "react";
import { api } from "../api";
import { Badge, ErrorBox, Field, Modal, PageHeader, toast, useApi } from "../components/ui";

const ROLE: Record<string, string> = { owner: "Sahip", manager: "Müdür", cashier: "Tezgâh" };

export default function Users() {
  const { data: branches } = useApi<any[]>("/branches");
  const { data: users, error, reload } = useApi<any[]>("/users");
  const [form, setForm] = useState<any | null>(null);
  const toggle = async (u: any) => {
    if (u.active && !confirm(`${u.name} pasife alınsın mı? Açık oturumu da kapanır.`)) return;
    try { await api(`/users/${u.id}`, { method: "PUT", body: { active: !u.active } }); toast(u.active ? "Pasife alındı" : "Aktife alındı"); reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <PageHeader title="Kullanıcılar" subtitle="Mağaza çalışanları ve yetkileri" actions={<button className="gold" onClick={() => setForm({})}>+ Yeni kullanıcı</button>} />
      <ErrorBox error={error} />
      <div className="card flush">
        <table>
          <thead><tr><th>Ad</th><th>E-posta</th><th>Yetki</th><th>Şube</th><th>Durum</th><th></th></tr></thead>
          <tbody>
            {users?.map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b></td><td>{u.email}</td><td>{ROLE[u.role]}</td><td>{branches?.find((b) => b.id === u.branch_id)?.name}</td>
                <td>{u.active ? <Badge tone="good">Aktif</Badge> : <Badge>Pasif</Badge>}</td>
                <td className="right"><button className="small" onClick={() => setForm(u)}>Düzenle</button>{" "}{u.role !== "owner" && <button className="small ghost danger" onClick={() => toggle(u)}>{u.active ? "Pasife al" : "Aktife al"}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="alert info" style={{ marginTop: 14 }}><b>Tezgâh</b> satış, alış ve müşteri işlemlerini yapar. <b>Müdür</b> ayrıca ürün, kur, kasa girişi, iptal ve kar-zararı yönetir. <b>Sahip</b> her şeyi görür, kullanıcı ve ayarları değiştirir.</div>
      {form && <UserForm initial={form.id ? form : null} branches={branches ?? []} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
    </>
  );
}

function UserForm({ initial, branches, onClose, onSaved }: { initial: any | null; branches: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: initial?.name ?? "", email: initial?.email ?? "", password: "", role: initial?.role ?? "cashier", branch_id: String(initial?.branch_id ?? branches[0]?.id ?? "") });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const isOwner = initial?.role === "owner";
  return (
    <Modal title={initial ? "Kullanıcıyı düzenle" : "Yeni kullanıcı"} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          if (initial) await api(`/users/${initial.id}`, { method: "PUT", body: { name: f.name, role: isOwner ? undefined : f.role, branch_id: Number(f.branch_id), password: f.password || undefined } });
          else await api("/users", { body: { ...f, branch_id: Number(f.branch_id) } });
          toast("Kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g2">
          <Field label="Ad soyad"><input value={f.name} onChange={set("name")} required minLength={2} /></Field>
          <Field label="E-posta"><input type="email" value={f.email} onChange={set("email")} required disabled={!!initial} /></Field>
          <Field label="Yetki">{isOwner ? <input value="Sahip" disabled /> : <select value={f.role} onChange={set("role")}><option value="cashier">Tezgâh</option><option value="manager">Müdür</option></select>}</Field>
          <Field label="Şube"><select value={f.branch_id} onChange={set("branch_id")}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        </div>
        <Field label={initial ? "Yeni şifre" : "Şifre"} hint={initial ? "Değiştirmeyecekseniz boş bırakın" : "En az 8 karakter"}><input type="password" autoComplete="new-password" minLength={8} value={f.password} onChange={set("password")} required={!initial} /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}
