import { useState } from "react";
import { Link } from "react-router-dom";
import { gr, has, tl, tl0 } from "../api";
import { useSession } from "../App";
import { Empty, PageHeader, Segmented, Stat, useApi } from "../components/ui";

type Period = "today" | "week" | "month" | "all";

export default function Dashboard() {
  const [period, setPeriod] = useState<Period>("month");
  const { data: d } = useApi(`/dashboard?period=${period}`);
  const { me, rates } = useSession();
  const hasRate = rates.find((r) => r.code === "HAS");

  // Has pozisyonu: stoktaki has, fiyat %1 değişince TL değeri ne kadar oynar
  const stockHas = d?.stock?.has_mg ?? 0;
  const exposure1pct = hasRate ? Math.round((stockHas * hasRate.sell) / 1000 / 100) : 0;
  const maxTrend = Math.max(1, ...(d?.trend ?? []).map((t: any) => t.revenue_try));

  return (
    <>
      <PageHeader
        title={`Günaydın, ${me.user.name.split(" ")[0]}`}
        subtitle="Mağazanızın anlık durumu"
        actions={
          <Segmented<Period> value={period} onChange={setPeriod} options={[["today", "Bugün"], ["week", "7 gün"], ["month", "30 gün"], ["all", "Tümü"]]} />
        }
      />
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

          <div className="grid g4">
            <Stat label="Ciro" value={tl0(d.sales.revenue_try)} hint={`${d.sales.count} satış · ${has(d.sales.revenue_has_mg)}`} />
            <Stat label="Kâr" value={has(d.sales.profit_has_mg)} tone="good" hint={hasRate ? `≈ ${tl0((d.sales.profit_has_mg * hasRate.sell) / 1000)}` : ""} />
            <Stat label="Marj" value={`%${d.sales.margin_pct.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`} hint="has bazında" />
            <Stat label="Satılan" value={gr(d.sales.sold_weight_mg)} hint="toplam gram" />
          </div>

          <div className="grid" style={{ gridTemplateColumns: "2fr 1fr" }}>
            <div className="card">
              <div className="row">
                <h3>Son 30 gün ciro</h3>
                <span className="spacer" />
                <span className="muted">{(d.trend ?? []).length} gün satış var</span>
              </div>
              {d.trend.length ? (
                <div className="bars">
                  {d.trend.map((t: any) => (
                    <div key={t.day} className="bar" style={{ height: `${(t.revenue_try / maxTrend) * 100}%` }}>
                      <span>
                        {t.day.slice(5)} · {tl0(t.revenue_try)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>Henüz satış yok</Empty>
              )}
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

          <div className="grid g3">
            <div className="card">
              <h3>Stok</h3>
              <div className="stat-value">{d.stock.count} ürün</div>
              <div className="stat-hint">
                {gr(d.stock.weight_mg)} · maliyet {has(d.stock.cost_has_mg)}
              </div>
              <Link to="/stok" className="btn small" style={{ marginTop: 12 }}>Stoğa git</Link>
            </div>
            <div className="card">
              <h3>En kârlı kategoriler</h3>
              {d.topCategories.length ? (
                <table style={{ marginTop: 6 }}>
                  <tbody>
                    {d.topCategories.map((c: any) => (
                      <tr key={c.cat_name}>
                        <td style={{ padding: "6px 0" }}>{c.cat_name}</td>
                        <td className="num" style={{ padding: "6px 0" }}>{has(c.profit_has_mg)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <Empty>Veri yok</Empty>
              )}
            </div>
            <div className="card">
              <h3>Alacak / borç (cari)</h3>
              {["TRY", "HAS"].map((cur) => {
                const v = d.receivables.find((r: any) => r.currency === cur)?.total ?? 0;
                return (
                  <div className="row" key={cur} style={{ padding: "6px 0" }}>
                    <span>{cur === "TRY" ? "TL" : "Altın (has)"}</span>
                    <span className="spacer" />
                    <b className="num" style={{ color: v >= 0 ? "var(--good)" : "var(--bad)" }}>{cur === "TRY" ? tl(v) : has(v)}</b>
                  </div>
                );
              })}
              <div className="stat-hint">Artı: müşterilerin size borcu. Eksi: emanet ve kaporalar.</div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
