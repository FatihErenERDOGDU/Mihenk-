import { BASE } from "../base";
import { useEffect, useState } from "react";
import { api, dateTime } from "../api";
import { Badge, ErrorBox, Field, toast, useApi } from "./ui";

interface Config {
  enabled: number; include_marketplaces: number; require_approval: number; start_date: string; city: string | null; town: string | null; phone: string | null;
  has_token: boolean; pending: number; missing_tax_no: number; last_call_at: string | null; last_call: string | null;
}

/** Entegrasyonlar sayfasındaki BirFatura bağlantı kartı */
export default function BirFatura() {
  const { data: c, error: loadError, reload } = useApi<Config>("/birfatura");
  const [f, setF] = useState({ enabled: false, include_marketplaces: false, require_approval: true, start_date: "", city: "", town: "", phone: "" });
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (c) setF({ enabled: !!c.enabled, include_marketplaces: !!c.include_marketplaces, require_approval: !!c.require_approval, start_date: c.start_date, city: c.city ?? "", town: c.town ?? "", phone: c.phone ?? "" });
  }, [c]);
  if (!c) return <ErrorBox error={loadError} />;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast("Kopyalandı"); }
    catch { toast("Kopyalanamadı, elle seçip kopyalayın", "bad"); }
  };
  const local = location.protocol !== "https:";
  return (
    <div className="card stack">
      <div className="row"><h3>BirFatura bağlantısı</h3><span className="spacer" />{c.enabled ? <Badge tone="good">Açık</Badge> : <Badge>Kapalı</Badge>}</div>
      <div className="muted">BirFatura faturasız satışları buradan çeker. Fatura kesilince numarası ve PDF bağlantısı Fatura sayfasına kendiliğinden gelir.</div>
      <ErrorBox error={error} />
      <Field label="Web sitesi adresi" hint={local ? "BirFatura bu adrese ulaşamaz; Mihenk'in https ile açılan kalıcı bir internet adresi olmalı" : "BirFatura'da mağazanın web sitesi alanına yazın"}>
        <div className="row gap"><input readOnly value={location.origin + BASE} /><button type="button" onClick={() => copy(location.origin + BASE)}>Kopyala</button></div>
      </Field>
      {token ? (
        <div className="alert warn">
          <b>API şifresi bir daha gösterilmez, şimdi kopyalayın.</b>
          <div className="row gap" style={{ marginTop: 8 }}><input readOnly className="mono" value={token} aria-label="API şifresi" /><button type="button" onClick={() => copy(token)}>Kopyala</button></div>
          <div style={{ marginTop: 6 }}>BirFatura'daki API Şifresi alanına yapıştırın, kimseyle paylaşmayın.</div>
        </div>
      ) : (
        <div className="row gap">
          <span>API şifresi: <b>{c.has_token ? "oluşturuldu" : "yok"}</b></span><span className="spacer" />
          <button type="button" onClick={async () => {
            if (c.has_token && !confirm("Yeni şifre oluşturulunca eskisi çalışmaz. BirFatura'daki şifreyi de değiştirmeniz gerekir. Devam edilsin mi?")) return;
            try { setToken((await api("/birfatura/token", { method: "POST", body: {} })).token); reload(); }
            catch (e) { toast((e as Error).message, "bad"); }
          }}>{c.has_token ? "Şifreyi yenile" : "API şifresi oluştur"}</button>
        </div>
      )}
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api("/birfatura", { method: "PUT", body: f }); setError(null); toast("BirFatura ayarları kaydedildi"); reload(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <div className="grid g2">
          <Field label="Mağaza ili"><input value={f.city} onChange={set("city")} /></Field>
          <Field label="Mağaza ilçesi"><input value={f.town} onChange={set("town")} /></Field>
          <Field label="Mağaza telefonu"><input value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Bu tarihten sonraki satışlar" hint="Öncekiler gönderilmez"><input type="date" value={f.start_date} onChange={set("start_date")} required /></Field>
        </div>
        <div className="muted" style={{ fontSize: 12 }}>İl, ilçe ve telefon BirFatura'da zorunlu. Müşteri kaydında yoksa mağazanınki gönderilir.</div>
        <label className="check"><input type="checkbox" checked={f.include_marketplaces} onChange={set("include_marketplaces")} /> Pazaryeri satışlarını kendiliğinden gönder (pazaryerini BirFatura'ya ayrıca bağladıysanız açmayın, çift fatura kesilir)</label>
        <label className="check"><input type="checkbox" checked={f.require_approval} onChange={set("require_approval")} /> Mağaza satışını, ödemesi gelip taslağı onaylanınca gönder</label>
        <label className="check"><input type="checkbox" checked={f.enabled} onChange={set("enabled")} /> Bağlantı açık</label>
        <button className="primary">Kaydet</button>
      </form>
      <div className="alert warn">Altın bedeli %0, işçilik KDV'li iki ayrı satır olarak gider. İlk faturayı kesmeden önce fatura tipini (özel matrah) BirFatura ve mali müşavirinizle netleştirin.</div>
      <div className="muted">
        {c.pending} satış fatura bekliyor.{c.missing_tax_no > 0 && ` ${c.missing_tax_no} tanesinde müşterinin T.C. kimlik no veya VKN bilgisi eksik.`}
        <br />{c.last_call_at ? `Son istek: ${dateTime(c.last_call_at)} · ${c.last_call}` : "BirFatura henüz bağlanmadı."}
      </div>
    </div>
  );
}
