import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, CHANNEL_LABEL, dateTime, gr, has, METHOD_LABEL, tl } from "../api";
import { useSession } from "../App";
import { Badge, ChannelTabs, Empty, lastDays, PageHeader, RangePicker, Stat, toast, useApi } from "../components/ui";

export default function Sales() {
  const [range, setRange] = useState(() => lastDays(7));
  const [channel, setChannel] = useState("");
  const { me } = useSession();
  const seesCost = me.user.role !== "cashier";
  const { data } = useApi<any[]>(`/sales?from=${range.from}&to=${range.to}&channel=${channel}&limit=500`);
  const { data: sum } = useApi(seesCost ? `/reports/profit?from=${range.from}&to=${range.to}&channel=${channel}` : null);
  const nav = useNavigate();
  const total = (data ?? []).filter((s) => s.status === "completed").reduce((a, s) => a + s.total_try, 0);
  return (
    <>
      <PageHeader
        title="Satış"
        subtitle={data ? `${data.length} kayıt · ${tl(total)}` : ""}
        actions={
          <>
            {me.modules.retail && <Link to="/satis" className="btn gold">+ Yeni satış</Link>}
          </>
        }
      />
      <ChannelTabs value={channel} onChange={setChannel} />
      <div style={{ marginBottom: 14 }}><RangePicker value={range} onChange={setRange} /></div>
      {sum && (
        <div className="grid g4" style={{ marginBottom: 14 }}>
          <Stat label="Satış" value={tl(sum.revenue)} hint={`${sum.count} satış`} />
          <Stat label="Maliyet" value={tl(sum.cost)} />
          <Stat label="Pazaryeri kesintileri" value={tl(sum.fees)} />
          <Stat label="Brüt kâr" value={tl(sum.gross)} tone={sum.gross < 0 ? "bad" : "good"} hint={sum.revenue ? `marj %${((sum.gross / sum.revenue) * 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}` : undefined} />
        </div>
      )}
      <div className="card flush">
        {data?.length === 0 && <Empty>Bu dönemde satış yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead>
              <tr><th>No</th><th>Tarih</th><th>Ürünler</th><th>Müşteri</th><th>Kanal</th><th>Ödeme</th><th className="num">Tutar</th>{seesCost && <><th className="num">Maliyet</th><th className="num">Brüt kâr</th></>}<th>Durum</th></tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id} className="click" onClick={() => nav(`/satislar/${s.id}`)}>
                  <td className="mono">#{s.id}</td>
                  <td>{dateTime(s.created_at)}</td>
                  <td style={{ maxWidth: 320 }}>{s.items}</td>
                  <td>{s.customer_name ?? <span className="muted">Nihai tüketici</span>}</td>
                  <td>{CHANNEL_LABEL[s.channel]}{s.order_no && <div className="muted mono">{s.order_no}</div>}</td>
                  <td>{s.channel !== "store" ? "Hakediş" : (s.methods ?? "").split(",").map((m: string) => METHOD_LABEL[m]).join(", ")}</td>
                  <td className="num"><b>{tl(s.total_try)}</b><div className="muted">{has(s.total_has_mg)}</div></td>
                  {seesCost && <><td className="num" style={{ color: "var(--warn)" }}>{tl(s.cost_try)}</td><td className="num" style={{ color: s.profit_try < 0 ? "var(--bad)" : "var(--good)" }}><b>{tl(s.profit_try)}</b></td></>}
                  <td>{s.status === "cancelled" ? <Badge tone="bad">İptal</Badge> : s.paid_at ? <Badge tone="good">Tamam</Badge> : <Badge tone="warn">Ödeme bekliyor</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function Receipt() {
  const { id } = useParams();
  const { me } = useSession();
  const { data, reload } = useApi(`/sales/${id}`);
  if (!data) return null;
  const { sale, items, payments, store, order } = data;
  return (
    <>
      <PageHeader
        title={`Satış #${sale.id}`}
        subtitle={dateTime(sale.created_at)}
        actions={
          <>
            {me.modules.retail && <Link to="/satis" className="btn no-print">Yeni satış</Link>}
            {sale.status === "completed" && !sale.paid_at && me.user.role !== "cashier" && <button className="no-print primary" onClick={async () => {
              try { await api(`/sales/${sale.id}/confirm-payment`, { body: {} }); toast("Ödeme onaylandı"); reload(); }
              catch (e) { toast((e as Error).message, "bad"); }
            }}>Ödeme geldi</button>}
            <button className="no-print" onClick={() => window.print()}>Fiş yazdır</button>
            {sale.status === "completed" && me.user.role !== "cashier" && (
              <button
                className="no-print danger"
                onClick={async () => {
                  const reason = prompt("İptal nedeni");
                  if (!reason) return;
                  try {
                    const r = await api(`/sales/${sale.id}/cancel`, { body: { reason } });
                    if (r.in_birfatura) alert("Satış iptal edildi. BirFatura bu satışı daha önce çekmişti; oradaki siparişe fatura kesmeyin.");
                    else toast("Satış iptal edildi");
                    reload();
                  } catch (e) {
                    toast((e as Error).message, "bad");
                  }
                }}
              >
                İptal et
              </button>
            )}
          </>
        }
      />
      <div className="card" style={{ maxWidth: 640 }}>
        <div className="row">
          <div>
            <h2>{store.name}</h2>
            <div className="muted">VKN {store.vkn}</div>
          </div>
          <span className="spacer" />
          {sale.status === "cancelled" ? <Badge tone="bad">İptal edildi</Badge> : <Badge tone="good">Tamamlandı</Badge>}
        </div>
        <div style={{ margin: "14px 0" }} className="muted">
          Müşteri: <b style={{ color: "var(--text)" }}>{sale.customer_name ?? "Nihai tüketici"}</b>
          {order && <> · {CHANNEL_LABEL[sale.channel]} siparişi {order.order_no}</>}
          {sale.tc_no && <> · T.C. {sale.tc_no.slice(0, 3)}******{sale.tc_no.slice(-2)}</>}
          {sale.cargo_code && <> · Kargo {sale.cargo_company} {sale.cargo_url ? <a href={sale.cargo_url} target="_blank" rel="noreferrer">{sale.cargo_code}</a> : sale.cargo_code}</>}
        </div>
        <table>
          <thead><tr><th>Ürün</th><th className="num">Gram</th><th className="num">Ayar</th><th className="num">Tutar</th></tr></thead>
          <tbody>
            {items.map((i: any) => (
              <tr key={i.id}>
                <td>{i.description}{i.qty > 1 && ` × ${i.qty}`}</td>
                <td className="num">{gr(i.weight_mg * i.qty)}</td>
                <td className="num">{i.milyem}</td>
                <td className="num">{tl(i.price_try)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="stack" style={{ marginTop: 14 }}>
          {sale.discount_try > 0 && <div className="row"><span>İndirim</span><span className="spacer" /><span className="num">−{tl(sale.discount_try)}</span></div>}
          <div className="row" style={{ fontSize: 20 }}><b>Toplam</b><span className="spacer" /><b className="num">{tl(sale.total_try)}</b></div>
          {payments.map((p: any) => (
            <div className="row muted" key={p.id}>
              <span>{order ? "Pazaryeri ödemesi" : METHOD_LABEL[p.method]}{p.installments ? ` (${p.installments} taksit)` : ""}{p.gold_has_mg ? ` · ${has(p.gold_has_mg)}` : ""}</span>
              <span className="spacer" />
              <span className="num">{tl(p.amount_try)}</span>
            </div>
          ))}
          <div className="muted" style={{ fontSize: 12 }}>Bu belge bilgi fişidir. Mali değeri olan belge e-Arşiv/e-Fatura olarak ayrıca düzenlenir.</div>
        </div>
      </div>
    </>
  );
}
