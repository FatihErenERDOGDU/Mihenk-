import { useEffect, useState } from "react";
import { api, dateTime, tl, toKurus } from "../api";
import { useSession } from "../App";
import { Field, PageHeader, toast, useApi } from "../components/ui";

const MODULES = [["module_retail", "Perakende satış", "Hızlı Satış ekranı ve mağaza satışları"], ["module_marketplace", "Pazaryeri", "Trendyol, Hepsiburada ve diğerleri, hakediş, kanal sekmeleri"], ["module_invoice", "Fatura", "Fatura sayfası ve BirFatura bağlantısı"]];

export default function Settings() {
  const { data: s, reload } = useApi<Record<string, string>>("/settings");
  const { data: branches, reload: rb } = useApi<any[]>("/branches");
  const { data: audit } = useApi<any[]>("/audit");
  const { reloadMe } = useSession();
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => { if (s) setF({ kyc: String(Number(s.kyc_threshold_try) / 100), cash: String(Number(s.cash_limit_try) / 100), ...s }); }, [s]);
  if (!s) return null;
  return (
    <>
      <PageHeader title="Ayarlar" subtitle="Modüller, mevzuat eşikleri, şubeler ve işlem kayıtları" />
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
            <h3>Modüller</h3>
            <div className="muted">Kapattığınız modül menüden kalkar, kayıtları silinmez. İstediğinizde yeniden açabilirsiniz.</div>
            {MODULES.map(([k, l, hint]) => (
              <label key={k} className="check"><input type="checkbox" checked={s[k] === "1"} onChange={async (e) => {
                try { await api("/settings", { method: "PUT", body: { [k]: e.target.checked ? "1" : "0" } }); toast(`${l} modülü ${s[k] === "1" ? "kapatıldı" : "açıldı"}`); reload(); await reloadMe(); }
                catch (err) { toast((err as Error).message, "bad"); }
              }} /> <span><b>{l}</b> <span className="muted">{hint}</span></span></label>
            ))}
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
