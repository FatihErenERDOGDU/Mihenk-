import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, date, MARKETPLACES, tl, today } from "../api";
import { useSession } from "../App";
import { Badge, Empty, ErrorBox, Field, PageHeader, Stat, toast, useApi } from "../components/ui";
import { DeliveryForm, ORDER_STATUS } from "./Marketplace";

export default function Settlements() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const marketplace = params.get("marketplace") ?? "";
  const state = params.get("state") ?? "";
  const { data: d, error, reload } = useApi(`/settlements?marketplace=${marketplace}&state=${state}`);
  const [delivering, setDelivering] = useState<any | null>(null);
  const filter = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v); else n.delete(k);
    setParams(n, { replace: true });
  };
  const days = [...new Set<string>((d?.calendar ?? []).map((c: any) => c.due_date))];
  const pay = async (o: any, paid: boolean) => {
    try { await api(`/marketplace-orders/${o.id}`, { method: "PATCH", body: { paid } }); toast(paid ? "Ödendi olarak işaretlendi" : "Ödendi işareti kaldırıldı"); reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <PageHeader title="Hakediş Takibi" subtitle="Pazaryeri ödemeleri, teslim tarihleri ve tahmini ödeme günleri" />
      <ErrorBox error={error} />
      {d && (
        <div className="stack">
          <div className="grid g4">
            <Stat label="Bekleyen" value={tl(d.summary.pending)} hint="henüz ödenmeyenlerin tümü" />
            <Stat label="Bugün vadesi gelen" value={tl(d.summary.today)} />
            <Stat label="Vadesi geçen" value={tl(d.summary.overdue)} tone={d.summary.overdue ? "bad" : undefined} />
            <Stat label="Ödenen" value={tl(d.summary.paid)} tone="good" />
          </div>
          {me.user.role !== "cashier" && <PayoutPlan />}
          <div className="card flush">
            <div className="card-head"><h3>Ödeme takvimi</h3><span className="muted">tahmini tutarlar</span></div>
            {days.length === 0 ? <Empty>Önümüzdeki günlere düşen hakediş yok. Teslim tarihi girilen siparişler burada görünür.</Empty> : (
              <table><tbody>
                {days.map((day) => {
                  const rows = d.calendar.filter((c: any) => c.due_date === day);
                  return (
                    <tr key={day}>
                      <td style={{ width: 160 }}><b>{date(day)}</b></td>
                      <td>{rows.map((r: any) => `${MARKETPLACES[r.marketplace]}: ${tl(r.net_try)} (${r.count} sipariş)`).join(" · ")}</td>
                      <td className="num"><b>{tl(rows.reduce((a: number, r: any) => a + r.net_try, 0))}</b></td>
                    </tr>
                  );
                })}
              </tbody></table>
            )}
          </div>
          <div className="card flush">
            <div className="row gap wrap" style={{ padding: 14, borderBottom: "1px solid var(--line)", alignItems: "flex-end" }}>
              <Field label="Pazaryeri"><select value={marketplace} onChange={(e) => filter("marketplace", e.target.value)}><option value="">Tüm pazaryerleri</option>{Object.entries(MARKETPLACES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="Ödeme durumu"><select value={state} onChange={(e) => filter("state", e.target.value)}><option value="">Tüm durumlar</option><option value="pending">Bekleyen</option><option value="today">Bugün vadesi gelen</option><option value="overdue">Vadesi geçen</option><option value="paid">Ödenen</option></select></Field>
              {(marketplace || state) && <button onClick={() => setParams({}, { replace: true })}>Temizle</button>}
            </div>
            {d.rows.length === 0 ? <Empty>Kayıt yok.</Empty> : (
              <table>
                <thead><tr><th>Pazaryeri</th><th>Sipariş no</th><th>Ürün</th><th className="num">Satış</th><th className="num">Kesinti</th><th className="num">Hakediş</th><th>Teslim</th><th>Tahmini ödeme</th><th>Durum</th><th></th></tr></thead>
                <tbody>
                  {d.rows.map((o: any) => {
                    const late = !o.paid_at && o.due_date && o.due_date < today();
                    return (
                      <tr key={o.id}>
                        <td><b>{MARKETPLACES[o.marketplace]}</b></td>
                        <td className="mono"><Link to={`/satislar/${o.sale_id}`}>{o.order_no}</Link></td>
                        <td>{o.items}</td>
                        <td className="num">{tl(o.total_try)}</td>
                        <td className="num">{tl(o.deduction_try)}</td>
                        <td className="num"><b>{tl(o.net_try)}</b></td>
                        <td>{o.delivered_at ? date(o.delivered_at) : <span className="muted">{ORDER_STATUS[o.status]}</span>}</td>
                        <td>{date(o.due_date)}</td>
                        <td>{o.paid_at ? <Badge tone="good">Ödendi {date(o.paid_at)}</Badge> : late ? <Badge tone="bad">Gecikti</Badge> : <Badge tone="warn">Bekliyor</Badge>}</td>
                        <td className="right">
                          {o.status !== "delivered" ? <button className="small" onClick={() => setDelivering(o)}>Teslim tarihi gir</button>
                            : me.user.role !== "cashier" && (o.paid_at ? <button className="small ghost" onClick={() => pay(o, false)}>Geri al</button> : <button className="small primary" onClick={() => pay(o, true)}>Ödendi</button>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      {delivering && <DeliveryForm order={delivering} onClose={() => setDelivering(null)} onSaved={() => { setDelivering(null); reload(); }} />}
    </>
  );
}

/** Her pazaryerinin ödeme vadesi bir kez buradan ayarlanır; ödeme günü teslim tarihinden hesaplanır */
function PayoutPlan() {
  const { data, reload } = useApi<any[]>("/marketplaces");
  const [edits, setEdits] = useState<Record<string, { days: string; business: boolean }>>({});
  if (!data) return null;
  return (
    <div className="card flush">
      <div className="card-head"><h3>Ödeme planı</h3><span className="muted">sipariş teslim edildikten sonra</span></div>
      <table><tbody>
        {data.map((a) => {
          const e = edits[a.code] ?? { days: String(a.payout_days), business: !!a.payout_business };
          const change = (p: Partial<typeof e>) => setEdits({ ...edits, [a.code]: { ...e, ...p } });
          return (
            <tr key={a.code}>
              <td style={{ width: 160 }}><b>{MARKETPLACES[a.code]}</b></td>
              <td><div className="row gap">
                <input type="number" min="0" max="120" value={e.days} onChange={(x) => change({ days: x.target.value })} style={{ width: 90 }} aria-label={`${MARKETPLACES[a.code]} vadesi`} />
                <select value={e.business ? "1" : "0"} onChange={(x) => change({ business: x.target.value === "1" })} style={{ width: 140 }} aria-label={`${MARKETPLACES[a.code]} gün türü`}><option value="1">iş günü</option><option value="0">takvim günü</option></select>
                <span className="muted">sonra ödenir</span>
              </div></td>
              <td className="right">{edits[a.code] && <button className="small primary" onClick={async () => {
                try {
                  await api(`/marketplaces/${a.code}`, { method: "PUT", body: { payout_days: Number(e.days || 0), payout_business: e.business } });
                  const n = { ...edits }; delete n[a.code]; setEdits(n); toast("Ödeme planı kaydedildi"); reload();
                } catch (err) { toast((err as Error).message, "bad"); }
              }}>Kaydet</button>}</td>
            </tr>
          );
        })}
      </tbody></table>
      <div className="muted" style={{ padding: 14, fontSize: 12 }}>İş günü hesabında hafta sonu ve sabit resmî tatiller atlanır, dinî bayramlar atlanmaz. Değişiklik, bundan sonra teslim edilen siparişlere uygulanır.</div>
    </div>
  );
}
