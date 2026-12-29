import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CHANNEL_LABEL, dateTime, gr, has, tl, tl0 } from "../api";
import { useSession } from "../App";
import { Badge, Empty, lastDays, PageHeader, PeriodPicker, type Range, Stat, useApi } from "../components/ui";

const useSales = (r: Range) => useApi(`/dashboard/sales?from=${r.from}&to=${r.to}`).data;
const percent = (n: number) => `%${n.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

/** Bölüm başlığı; sağ üstünde kendi dönem seçimi */
function Section({ title, range, onRange, children }: { title: string; range: Range; onRange: (r: Range) => void; children: ReactNode }) {
  return (
    <section>
      <div className="row gap wrap" style={{ marginBottom: 10 }}><h3>{title}</h3><span className="spacer" /><PeriodPicker value={range} onChange={onRange} /></div>
      {children}
    </section>
  );
}

/** Satış olmayan günler de görünsün diye aralığı doldurur; uzun aralıkta haftalık veya aylık toplar */
function buckets(range: Range, trend: { day: string; revenue_try: number }[]) {
  const byDay = new Map(trend.map((t) => [t.day, t.revenue_try]));
  const end = Date.parse(range.to);
  const length = Math.round((end - Date.parse(range.from)) / 86_400_000) + 1;
  const step = length <= 45 ? 1 : length <= 400 ? 7 : 30;
  const out: { label: string; total: number }[] = [];
  const short = (t: number) => new Date(t).toLocaleDateString("tr-TR", { day: "numeric", month: "short", timeZone: "UTC" });
  for (let t = Date.parse(range.from); t <= end; t += step * 86_400_000) {
    const last = Math.min(end, t + (step - 1) * 86_400_000);
    let total = 0;
    for (let d = t; d <= last; d += 86_400_000) total += byDay.get(new Date(d).toISOString().slice(0, 10)) ?? 0;
    out.push({ label: last > t ? `${short(t)} – ${short(last)}` : short(t), total });
  }
  return out;
}

export default function Dashboard() {
  const [sum, setSum] = useState(() => lastDays(1));
  const [margin, setMargin] = useState(() => lastDays(30));
  const [chart, setChart] = useState(() => lastDays(30));
  const { data: d } = useApi("/dashboard");
  const s = useSales(sum);
  const m = useSales(margin);
  const c = useSales(chart);
  const [last, setLast] = useState(() => lastDays(30));
  const { data: recent } = useApi<any[]>(`/sales?from=${last.from}&to=${last.to}&limit=8`);
  const { me, rates } = useSession();
  const hasRate = rates.find((r) => r.code === "HAS");

  // Has pozisyonu: stoktaki has, fiyat %1 değişince TL değeri ne kadar oynar
  const stockHas = d?.stock?.has_mg ?? 0;
  const exposure1pct = hasRate ? Math.round((stockHas * hasRate.sell) / 1000 / 100) : 0;
  const bars = c ? buckets(chart, c.trend) : [];
  const max = Math.max(1, ...bars.map((b) => b.total));

  return (
    <>
      <PageHeader title={`Günaydın, ${me.user.name.split(" ")[0]}`} subtitle="Mağazanızın anlık durumu" />
      {d && (
        <div className="stack">
          {(d.alerts.overdue_vouchers > 0 || d.alerts.jobs_due > 0 || d.alerts.kyc_missing > 0) && (
            <div className="grid g3">
              {d.alerts.overdue_vouchers > 0 && (
                <Link to="/gider-pusulasi" className="alert bad" style={{ textDecoration: "none" }}>
                  <b>{d.alerts.overdue_vouchers} gider pusulası taslağı</b> yasal süreyi geçti. Kesin veya iptal edin.
                </Link>
              )}
              {d.alerts.jobs_due > 0 && (
                <Link to="/tamir" className="alert warn" style={{ textDecoration: "none" }}>
                  <b>{d.alerts.jobs_due} tamir/sipariş</b> bugün veya yarın teslim edilmeli.
                </Link>
              )}
              {d.alerts.kyc_missing > 0 && (
                <Link to="/satislar" className="alert bad" style={{ textDecoration: "none" }}>
                  <b>{d.alerts.kyc_missing} eşik üstü satışta</b> kimlik tespiti eksik.
                </Link>
              )}
            </div>
          )}

          <Section title="Satış ve kâr" range={sum} onRange={setSum}>
            <div className="grid g4">
              <Stat label="Satış" value={tl(s?.revenue_try)} />
              <Stat label="Maliyet" value={tl(s?.cost_try)} />
              <Stat label="Brüt kâr" value={tl(s?.profit_try)} tone={s?.profit_try < 0 ? "bad" : "good"} />
              <Stat label="Satış adedi" value={s?.count ?? 0} />
            </div>
          </Section>

          <div className="grid" style={{ gridTemplateColumns: "2fr 1fr", alignItems: "start" }}>
            <div className="card flush">
              <div className="card-head wrap" style={{ gap: 8 }}><h3>Son satışlar</h3><span className="spacer" /><PeriodPicker value={last} onChange={setLast} /><Link to="/satislar" className="btn small">Tümü</Link></div>
              {!recent?.length ? <Empty>Bu dönemde satış yok</Empty> : (
                <table>
                  <thead><tr><th>No</th><th>Tarih</th><th className="num">Satış</th><th className="num">Maliyet</th><th className="num">Kâr</th><th>Platform</th></tr></thead>
                  <tbody>{recent.map((s) => (
                    <tr key={s.id}>
                      <td className="mono"><Link to={`/satislar/${s.id}`}>#{s.id}</Link></td><td className="muted">{dateTime(s.created_at)}</td>
                      <td className="num"><b>{tl(s.total_try)}</b></td><td className="num" style={{ color: "var(--warn)" }}>{tl(s.cost_try)}</td>
                      <td className="num" style={{ color: s.profit_try < 0 ? "var(--bad)" : "var(--good)" }}>{tl(s.profit_try)}</td>
                      <td>{s.status === "cancelled" ? <Badge tone="bad">{CHANNEL_LABEL[s.channel]} · iptal</Badge> : <Badge tone={s.channel === "store" ? "gold" : "neutral"}>{CHANNEL_LABEL[s.channel]}</Badge>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </div>
            <div className="card flush">
              <div className="card-head"><h3>Piyasa fiyatları</h3></div>
              <table><tbody>{rates.filter((r) => ["HAS", "GRAM", "CEYREK", "USD", "EUR"].includes(r.code)).map((r) => <tr key={r.code}><td>{r.label}</td><td className="num"><b>{tl(r.sell)}</b></td></tr>)}</tbody></table>
            </div>
          </div>

          <Section title="Kâr ve marj" range={margin} onRange={setMargin}>
            <div className="grid g4">
              <Stat label="Ciro" value={tl0(m?.revenue_try)} hint={`${m?.count ?? 0} satış · ${has(m?.revenue_has_mg)}`} />
              <Stat label="Kâr" value={has(m?.profit_has_mg)} tone={m?.profit_has_mg < 0 ? "bad" : "good"} hint={`satış günkü kurlarla ${tl0(m?.profit_try)}`} />
              <Stat label="Marj" value={percent(m?.margin_pct ?? 0)} hint="kâr ÷ ciro" />
              <Stat label="Satılan" value={gr(m?.sold_weight_mg)} hint="toplam gram" />
            </div>
            <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>Kâr = satış tutarı − ürünün has maliyeti (satış anındaki kurla){me.modules.marketplace && " − pazaryeri komisyonu, kargo, hizmet ve tahsilat bedeli"}. Kira ve maaş gibi giderler burada değil, Kar-Zarar'da düşülür.</div>
          </Section>

          <div className="grid" style={{ gridTemplateColumns: "2fr 1fr" }}>
            <div className="card">
              <Section title="Ciro" range={chart} onRange={setChart}>
                {c?.count ? (
                  <div className="bars">
                    {bars.map((b) => <div key={b.label} className="bar" style={{ height: `${(b.total / max) * 100}%` }}><span>{b.label} · {tl0(b.total)}</span></div>)}
                  </div>
                ) : <Empty>Bu dönemde satış yok</Empty>}
              </Section>
            </div>
            <div className="card">
              <h3>Has pozisyonu</h3>
              <div className="stat-value">{has(stockHas)}</div>
              <div className="stat-hint">stoktaki altının saf altın karşılığı</div>
              <div className="alert info" style={{ marginTop: 14 }}>
                Altın %1 düşerse stok değeriniz yaklaşık <b>{tl0(exposure1pct)}</b> azalır, %1 artarsa aynı kadar artar.
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
