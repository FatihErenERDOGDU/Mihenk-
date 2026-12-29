import { useState } from "react";
import { api, dateTime, tl, toKurus } from "../api";
import { useSession } from "../App";
import { BASE } from "../base";
import { Badge, PageHeader, toast } from "../components/ui";

const SRC: Record<string, string> = { manual: "Elle", "manual-lock": "Elle (kilitli)", feed: "Canlı besleme", simulated: "Demo akış", derived: "HAS'tan türetilir" };

export default function Rates() {
  const { me, rates, setRates } = useSession();
  const canEdit = me.user.role !== "cashier";
  const [edit, setEdit] = useState<Record<string, { buy: string; sell: string }>>({});
  return (
    <>
      <PageHeader title="Canlı Kur" actions={<a className="btn" href={`${BASE}/vitrin/${me.store.id}`} target="_blank" rel="noreferrer">Vitrin fiyat ekranı</a>} subtitle="Satış ekranı ve vitrin bu fiyatları kullanır. HAS değişince ayar kurları otomatik hesaplanır." />
      <div className="card flush">
        <table>
          <thead><tr><th>Kod</th><th>Ad</th><th>Kaynak</th><th className="num">Alış</th><th className="num">Satış</th><th>Güncelleme</th><th></th></tr></thead>
          <tbody>
            {rates.map((r) => {
              const e = edit[r.code];
              return (
                <tr key={r.code}>
                  <td className="mono">{r.code}</td>
                  <td><b>{r.label}</b>{r.milyem && <span className="muted"> · {r.milyem}</span>}</td>
                  <td><Badge tone={r.source === "feed" ? "good" : r.source === "derived" ? "gold" : "neutral"}>{SRC[r.source] ?? r.source}</Badge></td>
                  <td className="num">{e ? <input style={{ width: 120 }} value={e.buy} onChange={(x) => setEdit({ ...edit, [r.code]: { ...e, buy: x.target.value } })} /> : tl(r.buy)}</td>
                  <td className="num">{e ? <input style={{ width: 120 }} value={e.sell} onChange={(x) => setEdit({ ...edit, [r.code]: { ...e, sell: x.target.value } })} /> : <b>{tl(r.sell)}</b>}</td>
                  <td className="muted">{dateTime(r.updated_at)}</td>
                  <td className="right">
                    {canEdit && r.source !== "derived" && (e ? (
                      <button className="small primary" onClick={async () => {
                        try { setRates(await api(`/rates/${r.code}`, { method: "PUT", body: { buy: toKurus(e.buy), sell: toKurus(e.sell) } })); const n = { ...edit }; delete n[r.code]; setEdit(n); toast("Kur güncellendi"); }
                        catch (err) { toast((err as Error).message, "bad"); }
                      }}>Kaydet</button>
                    ) : <button className="small" onClick={() => setEdit({ ...edit, [r.code]: { buy: String(r.buy / 100).replace(".", ","), sell: String(r.sell / 100).replace(".", ",") } })}>Düzenle</button>)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="alert info" style={{ marginTop: 14 }}>
        Canlı kur için lisanslı bir veri sağlayıcının adresini sunucu ayarında <span className="mono">MIHENK_RATE_FEED_URL</span> olarak tanımlayın. Besleme kesilirse son kurlar geçerli kalır.
      </div>
    </>
  );
}
