import { useState } from "react";
import { MARKETPLACES } from "../api";
import { useSession } from "../App";
import BirFatura from "../components/BirFatura";
import { Badge, PageHeader, useApi } from "../components/ui";
import { AccountForm } from "./Marketplace";

export default function Integrations() {
  const { me } = useSession();
  return (
    <>
      <PageHeader title="Entegrasyonlar" subtitle="Pazaryeri, banka, fatura ve kargo bağlantıları" />
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="stack">
          {me.modules.marketplace && <Marketplaces />}
          <Waiting title="Banka" text="Hesap hareketlerinin kendiliğinden gelmesi için bankanın veya aracı firmanın API bilgisi gerekiyor." />
          <Waiting title="Kargo" text="Teslim tarihinin kendiliğinden işlenmesi için kargo firmasının API bilgisi gerekiyor. Şimdilik teslim tarihi Hakediş Takibi'nden girilir." />
        </div>
        {me.modules.invoice && (me.user.role === "owner" ? <BirFatura /> : <div className="card"><h3>Fatura</h3><div className="muted">BirFatura bağlantısını yalnızca mağaza sahibi değiştirebilir.</div></div>)}
      </div>
    </>
  );
}

function Marketplaces() {
  const { data, reload } = useApi<any[]>("/marketplaces");
  const [form, setForm] = useState<any | null>(null);
  return (
    <div className="card flush">
      <div className="card-head"><h3>Pazaryeri</h3></div>
      <table><tbody>
        {data?.map((a) => (
          <tr key={a.code}>
            <td><b>{MARKETPLACES[a.code]}</b><div className="muted">{a.shop_name ?? "Mağaza bilgisi girilmedi"}</div></td>
            <td><Badge>API bağlı değil</Badge></td>
            <td className="right"><button className="small" onClick={() => setForm(a)}>Mağaza ayarları</button></td>
          </tr>
        ))}
      </tbody></table>
      <div className="muted" style={{ padding: 14 }}>Ürün ve siparişlerin kendiliğinden gelmesi için her pazaryerinin API bilgisi gerekiyor. Bağlanana kadar siparişler elle girilir.</div>
      {form && <AccountForm code={form.code} name={MARKETPLACES[form.code]} acc={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
    </div>
  );
}

const Waiting = ({ title, text }: { title: string; text: string }) => (
  <div className="card stack"><div className="row"><h3>{title}</h3><span className="spacer" /><Badge>Bağlı değil</Badge></div><div className="muted">{text}</div></div>
);
