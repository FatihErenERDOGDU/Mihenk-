import { useState } from "react";
import { CHANNEL_LABEL, tl } from "../api";
import { Empty, ErrorBox, PageHeader, RangePicker, Stat, thisMonth, useApi } from "../components/ui";

const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("tr-TR", { month: "long", year: "numeric" });
const tone = (v: number) => (v < 0 ? "bad" : "good");

export default function ProfitLoss() {
  const [range, setRange] = useState(thisMonth);
  const { data: d, error } = useApi(`/reports/profit?from=${range.from}&to=${range.to}`);
  return (
    <>
      <PageHeader title="Kar-Zarar" subtitle="Satışlardan maliyet, pazaryeri kesintileri ve giderler düşülür" />
      <div style={{ marginBottom: 14 }}><RangePicker value={range} onChange={setRange} /></div>
      <ErrorBox error={error} />
      {d && (
        <div className="stack">
          <div className="grid g4">
            <Stat label="Satış" value={tl(d.revenue)} hint={`${d.count} satış`} />
            <Stat label="Brüt kâr" value={tl(d.gross)} tone={tone(d.gross)} hint={d.revenue ? `kâr oranı %${((d.gross / d.revenue) * 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}` : ""} />
            <Stat label="Giderler" value={tl(d.expenses)} hint="Giderler sayfasından" />
            <Stat label={d.net < 0 ? "Net zarar" : "Net kâr"} value={tl(d.net)} tone={tone(d.net)} hint="vergi öncesi" />
          </div>
          <div className="grid g2" style={{ alignItems: "start" }}>
            <div className="card flush">
              <div className="card-head"><h3>Hesap dökümü</h3></div>
              <table><tbody>
                <Line label="Satış toplamı" value={d.revenue} />
                <Line label="Satılan ürünün maliyeti" value={-d.cost} />
                {d.commission > 0 && <Line label="Pazaryeri komisyonu" value={-d.commission} />}
                {d.shipping > 0 && <Line label="Pazaryeri kargo kesintisi" value={-d.shipping} />}
                <Line label="Brüt kâr" value={d.gross} strong />
                {d.byExpense.map((e: any) => <Line key={e.category} label={e.category} value={-e.total} />)}
                <Line label={d.net < 0 ? "Net zarar" : "Net kâr"} value={d.net} strong />
              </tbody></table>
            </div>
            <div className="stack">
              <div className="card flush">
                <div className="card-head"><h3>Kanala göre</h3></div>
                {d.channels.length === 0 ? <Empty>Bu dönemde satış yok.</Empty> : (
                  <table>
                    <thead><tr><th>Kanal</th><th className="num">Satış</th><th className="num">Tutar</th><th className="num">Brüt kâr</th></tr></thead>
                    <tbody>{d.channels.map((c: any) => <tr key={c.channel}><td><b>{CHANNEL_LABEL[c.channel]}</b></td><td className="num">{c.count}</td><td className="num">{tl(c.revenue)}</td><td className="num" style={{ color: `var(--${tone(c.gross)})` }}>{tl(c.gross)}</td></tr>)}</tbody>
                  </table>
                )}
              </div>
              {d.months.length > 1 && (
                <div className="card flush">
                  <div className="card-head"><h3>Aylara göre</h3></div>
                  <table>
                    <thead><tr><th>Ay</th><th className="num">Brüt kâr</th><th className="num">Gider</th><th className="num">Net</th></tr></thead>
                    <tbody>{d.months.map((m: any) => <tr key={m.month}><td><b>{monthName(m.month)}</b></td><td className="num">{tl(m.gross)}</td><td className="num">{tl(m.expenses)}</td><td className="num" style={{ color: `var(--${tone(m.net)})` }}><b>{tl(m.net)}</b></td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
          <div className="muted">Maliyet, her satışın yapıldığı andaki has kuruyla TL'ye çevrilir. İptal edilen satış ve giderler hesaba katılmaz.</div>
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
