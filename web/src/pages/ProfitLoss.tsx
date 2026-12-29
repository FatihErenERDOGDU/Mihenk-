import { useState } from "react";
import { CHANNEL_LABEL, date, tl, tlInput } from "../api";
import { useSession } from "../App";
import { ChannelTabs, Empty, ErrorBox, PageHeader, RangePicker, Segmented, Stat, thisMonth, useApi } from "../components/ui";
import { downloadCsv } from "../csv";

const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("tr-TR", { month: "long", year: "numeric" });
type Group = "day" | "week" | "month";
const periodName = (p: string, g: Group) => (g === "month" ? monthName(p) : g === "week" ? `${date(p)} haftası` : date(p));
const tone = (v: number) => (v < 0 ? "bad" : "good");

export default function ProfitLoss() {
  const [range, setRange] = useState(thisMonth);
  const { me } = useSession();
  const [channel, setChannel] = useState("");
  const [group, setGroup] = useState<Group>("day");
  const { data: d, error } = useApi(`/reports/profit?from=${range.from}&to=${range.to}&channel=${channel}&group=${group}`);
  const split: string[] = !channel && me.modules.marketplace ? (d?.channels ?? []).map((c: any) => c.channel) : [];
  const csv = () => downloadCsv(`kar-zarar-${channel || "tumu"}-${range.from}-${range.to}.csv`,
    ["Dönem", "Satış adedi", ...split.flatMap((c) => [`${CHANNEL_LABEL[c]} satış`, `${CHANNEL_LABEL[c]} kâr`]), "Toplam satış", "Brüt kâr", ...(channel ? [] : ["Gider", "Net kâr"])],
    d.periods.map((p: any) => [periodName(p.period, group), p.count, ...split.flatMap((c) => [tlInput(p.channels[c]?.revenue ?? 0), tlInput(p.channels[c]?.gross ?? 0)]), tlInput(p.revenue), tlInput(p.gross), ...(channel ? [] : [tlInput(p.expenses), tlInput(p.net)])]));
  return (
    <>
      <PageHeader title="Kar-Zarar" subtitle="Satışlardan maliyet, pazaryeri kesintileri ve giderler düşülür" />
      <ChannelTabs value={channel} onChange={setChannel} />
      <div style={{ marginBottom: 14 }}><RangePicker value={range} onChange={setRange} /></div>
      <ErrorBox error={error} />
      {d && (
        <div className="stack">
          <div className="grid g4">
            <Stat label="Satış" value={tl(d.revenue)} hint={`${d.count} satış`} />
            <Stat label="Brüt kâr" value={tl(d.gross)} tone={tone(d.gross)} hint={d.revenue ? `kâr oranı %${((d.gross / d.revenue) * 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}` : ""} />
            {channel ? <>
              <Stat label="Maliyet" value={tl(d.cost)} />
              <Stat label="Pazaryeri kesintileri" value={tl(d.fees)} />
            </> : <>
              <Stat label="Giderler" value={tl(d.expenses)} hint="Giderler sayfasından" />
              <Stat label={d.net < 0 ? "Net zarar" : "Net kâr"} value={tl(d.net)} tone={tone(d.net)} hint="vergi öncesi" />
            </>}
          </div>
          <div className="grid g2" style={{ alignItems: "start" }}>
            <div className="card flush">
              <div className="card-head"><h3>Hesap dökümü</h3></div>
              <table><tbody>
                <Line label="Satış toplamı" value={d.revenue} />
                <Line label="Satılan ürünün maliyeti" value={-d.cost} />
                {d.commission > 0 && <Line label="Pazaryeri komisyonu" value={-d.commission} />}
                {d.shipping > 0 && <Line label="Pazaryeri kargo kesintisi" value={-d.shipping} />}
                {d.service > 0 && <Line label="Pazaryeri hizmet bedeli" value={-d.service} />}
                {d.collection > 0 && <Line label="Pazaryeri tahsilat bedeli" value={-d.collection} />}
                <Line label="Brüt kâr" value={d.gross} strong />
                {d.byExpense.map((e: any) => <Line key={e.category} label={e.category} value={-e.total} />)}
                {!channel && <Line label={d.net < 0 ? "Net zarar" : "Net kâr"} value={d.net} strong />}
              </tbody></table>
            </div>
            {!channel && me.modules.marketplace && <div className="stack">
              <div className="card flush">
                <div className="card-head"><h3>Kanala göre</h3></div>
                {d.channels.length === 0 ? <Empty>Bu dönemde satış yok.</Empty> : (
                  <table>
                    <thead><tr><th>Kanal</th><th className="num">Satış</th><th className="num">Tutar</th><th className="num">Brüt kâr</th></tr></thead>
                    <tbody>{d.channels.map((c: any) => <tr key={c.channel}><td><b>{CHANNEL_LABEL[c.channel]}</b></td><td className="num">{c.count}</td><td className="num">{tl(c.revenue)}</td><td className="num" style={{ color: `var(--${tone(c.gross)})` }}>{tl(c.gross)}</td></tr>)}</tbody>
                  </table>
                )}
              </div>
            </div>}
          </div>
          <div className="card flush">
            <div className="card-head">
              <h3>Rapor</h3>
              <div className="row gap wrap no-print">
                <Segmented<Group> value={group} onChange={setGroup} options={[["day", "Günlük"], ["week", "Haftalık"], ["month", "Aylık"]]} />
                <button className="small" onClick={csv}>CSV indir</button>
                <button className="small" onClick={() => window.print()}>Yazdır</button>
              </div>
            </div>
            {d.periods.length === 0 ? <Empty>Bu dönemde hareket yok.</Empty> : (
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Dönem</th>{split.map((c) => <th key={c} className="num">{CHANNEL_LABEL[c]}</th>)}<th className="num">Toplam satış</th><th className="num">Brüt kâr</th>{!channel && <><th className="num">Gider</th><th className="num">Net</th></>}</tr></thead>
                  <tbody>{d.periods.map((p: any) => (
                    <tr key={p.period}>
                      <td><b>{periodName(p.period, group)}</b><div className="muted">{p.count} satış</div></td>
                      {split.map((c) => <td key={c} className="num">{p.channels[c] ? <>{tl(p.channels[c].revenue)}<div style={{ color: `var(--${tone(p.channels[c].gross)})` }}>{tl(p.channels[c].gross)} kâr</div></> : <span className="muted">—</span>}</td>)}
                      <td className="num"><b>{tl(p.revenue)}</b></td>
                      <td className="num" style={{ color: `var(--${tone(p.gross)})` }}>{tl(p.gross)}</td>
                      {!channel && <><td className="num">{tl(p.expenses)}</td><td className="num" style={{ color: `var(--${tone(p.net)})` }}><b>{tl(p.net)}</b></td></>}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
          <div className="muted">Maliyet, her satışın yapıldığı andaki has kuruyla TL'ye çevrilir. İptal edilen satış ve giderler hesaba katılmaz.{channel ? " Kira, maaş gibi giderler tek kanala ait olmadığı için yalnızca Tümü sekmesinde düşülür." : ""}{me.modules.marketplace ? " Stopaj vergiden mahsup edildiği için kârdan değil, hakedişten düşer." : ""}</div>
        </div>
      )}
    </>
  );
}

function Line({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <tr style={strong ? { background: "#fbfaf7" } : undefined}>
      <td>{strong ? <b>{label}</b> : label}</td>
      <td className="num" style={{ color: strong ? `var(--${tone(value)})` : undefined }}>{strong ? <b>{tl(value)}</b> : tl(value)}</td>
    </tr>
  );
}
