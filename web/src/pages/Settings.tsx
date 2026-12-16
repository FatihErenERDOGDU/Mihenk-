import { useEffect, useState } from "react";
import { api, dateTime, tl, toKurus } from "../api";
import { ErrorBox, Field, PageHeader, toast, useApi } from "../components/ui";

export default function Settings() {
  const { data: s, reload } = useApi<Record<string, string>>("/settings");
  const { data: branches, reload: rb } = useApi<any[]>("/branches");
  const { data: users, reload: ru } = useApi<any[]>("/users");
  const { data: audit } = useApi<any[]>("/audit");
  const [f, setF] = useState<Record<string, string>>({});
  const [nu, setNu] = useState({ name: "", email: "", password: "", role: "cashier", branch_id: "" });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (s) setF({ kyc: String(Number(s.kyc_threshold_try) / 100), cash: String(Number(s.cash_limit_try) / 100), ...s }); }, [s]);
  if (!s) return null;
  return (
    <>
      <PageHeader title="Ayarlar & Uyum" subtitle="Mevzuat eşikleri, şubeler, kullanıcılar ve işlem kayıtları" />
      <div className="grid g2">
        <div className="card stack">
          <h3>Mevzuat kuralları</h3>
          <div className="alert info">Eşikler mevzuat değiştikçe buradan güncellenir. Değerleri mali müşavirinizle teyit edin.</div>
          <div className="grid g2">
            <Field label="Kimlik tespiti eşiği (TL)" hint={`Şu an ${tl(Number(s.kyc_threshold_try))}`}><input value={f.kyc ?? ""} onChange={(e) => setF({ ...f, kyc: e.target.value })} /></Field>
            <Field label="Eşik üstünde"><select value={f.kyc_mode} onChange={(e) => setF({ ...f, kyc_mode: e.target.value })}><option value="block">İşlemi durdur</option><option value="warn">Sadece uyar</option></select></Field>
            <Field label="Banka/kart zorunlu tutar (TL)" hint={`Şu an ${tl(Number(s.cash_limit_try))}`}><input value={f.cash ?? ""} onChange={(e) => setF({ ...f, cash: e.target.value })} /></Field>
            <Field label="Nakit limiti aşılırsa"><select value={f.cash_limit_mode} onChange={(e) => setF({ ...f, cash_limit_mode: e.target.value })}><option value="block">İşlemi durdur</option><option value="warn">Sadece uyar</option></select></Field>
            <Field label="Gider pusulası süresi (gün)"><input value={f.voucher_deadline_days ?? ""} onChange={(e) => setF({ ...f, voucher_deadline_days: e.target.value })} /></Field>
            <Field label="Gider pusulası stopajı (binde)"><input value={f.voucher_withholding_permille ?? ""} onChange={(e) => setF({ ...f, voucher_withholding_permille: e.target.value })} /></Field>
            <Field label="Kayıt saklama (yıl)"><input value={f.record_retention_years ?? ""} onChange={(e) => setF({ ...f, record_retention_years: e.target.value })} /></Field>
            <Field label="KDV oranı (%)" hint="İşçilik üzerinden özel matrah"><input value={f.vat_rate_percent ?? ""} onChange={(e) => setF({ ...f, vat_rate_percent: e.target.value })} /></Field>
          </div>
          <button className="primary" onClick={async () => {
            await api("/settings", { method: "PUT", body: {
              kyc_threshold_try: String(toKurus(f.kyc)), cash_limit_try: String(toKurus(f.cash)), kyc_mode: f.kyc_mode, cash_limit_mode: f.cash_limit_mode,
              voucher_deadline_days: f.voucher_deadline_days, voucher_withholding_permille: f.voucher_withholding_permille,
              record_retention_years: f.record_retention_years, vat_rate_percent: f.vat_rate_percent } });
            toast("Ayarlar kaydedildi"); reload();
          }}>Kaydet</button>
        </div>
        <div className="stack">
          <div className="card stack">
            <h3>Şubeler</h3>
            {branches?.map((b) => <div key={b.id} className="row"><b>{b.name}</b><span className="spacer" /><span className="muted">{b.address}</span></div>)}
            <form className="row gap" onSubmit={async (e) => { e.preventDefault(); const el = e.currentTarget.elements.namedItem("bn") as HTMLInputElement; await api("/branches", { body: { name: el.value } }); el.value = ""; rb(); toast("Şube eklendi"); }}>
              <input name="bn" placeholder="Yeni şube adı" required /><button>Ekle</button>
            </form>
          </div>
          <div className="card stack">
            <h3>Kullanıcılar</h3>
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
        </div>
      </div>
      <div className="card flush" style={{ marginTop: 14 }}>
        <div className="card-head"><h3>İşlem kayıtları (son 200)</h3></div>
        <table><tbody>{audit?.slice(0, 40).map((a) => <tr key={a.id}><td className="muted">{dateTime(a.created_at)}</td><td>{a.user_name}</td><td className="mono">{a.action}</td><td className="muted mono" style={{ maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.data}</td></tr>)}</tbody></table>
      </div>
    </>
  );
}
