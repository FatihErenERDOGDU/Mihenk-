import { useState } from "react";
import { api } from "../api";
import { ErrorBox, PageHeader, toast, useApi } from "../components/ui";

export default function Users() {
  const { data: branches } = useApi<any[]>("/branches");
  const { data: users, reload: ru } = useApi<any[]>("/users");
  const [nu, setNu] = useState({ name: "", email: "", password: "", role: "cashier", branch_id: "" });
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Kullanıcılar" subtitle="Mağaza çalışanları ve yetkileri" />
      <div className="card stack" style={{ maxWidth: 720 }}>
        {users?.map((u) => <div key={u.id} className="row"><b>{u.name}</b>&nbsp;<span className="muted">{u.email}</span><span className="spacer" /><span>{{ owner: "Sahip", manager: "Müdür", cashier: "Tezgâh" }[u.role as string]}</span></div>)}
        <ErrorBox error={err} />
        <form className="grid g2" onSubmit={async (e) => {
          e.preventDefault();
          try { await api("/users", { body: { ...nu, branch_id: Number(nu.branch_id || branches?.[0]?.id) } }); setNu({ name: "", email: "", password: "", role: "cashier", branch_id: "" }); ru(); toast("Kullanıcı eklendi"); setErr(null); }
          catch (x) { setErr((x as Error).message); }
        }}>
          <input placeholder="Ad soyad" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} required />
          <input placeholder="E-posta" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} required />
          <input placeholder="Şifre (en az 8)" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} required />
          <select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}><option value="cashier">Tezgâh</option><option value="manager">Müdür</option></select>
          <select value={nu.branch_id} onChange={(e) => setNu({ ...nu, branch_id: e.target.value })}>{branches?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <button className="primary">Kullanıcı ekle</button>
        </form>
      </div>
    </>
  );
}
