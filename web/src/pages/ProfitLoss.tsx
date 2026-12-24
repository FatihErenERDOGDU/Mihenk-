import { useState } from "react";
import { has, tl0 } from "../api";
import { useSession } from "../App";
import { ErrorBox, PageHeader, Segmented, Stat, useApi } from "../components/ui";

type Period = "today" | "week" | "month" | "all";

export default function ProfitLoss() {
  const [period, setPeriod] = useState<Period>("month");
  const { data: d, error } = useApi(`/dashboard?period=${period}`);
  const { rates } = useSession();
  const hasRate = rates.find((r) => r.code === "HAS");
  const approx = (mg: number) => (hasRate ? `bugünkü kurla ≈ ${tl0((mg * hasRate.sell) / 1000)}` : "");
  return (
    <>
      <PageHeader
        title="Kar-Zarar"
        subtitle="Satışlardan elde edilen brüt kâr"
        actions={<Segmented<Period> value={period} onChange={setPeriod} options={[["today", "Bugün"], ["week", "7 gün"], ["month", "30 gün"], ["all", "Tümü"]]} />}
      />
      <ErrorBox error={error} />
      {d && (
        <div className="stack">
          <div className="grid g4">
            <Stat label="Satış" value={tl0(d.sales.revenue_try)} hint={`${d.sales.count} satış · ${has(d.sales.revenue_has_mg)}`} />
            <Stat label="Maliyet" value={has(d.sales.revenue_has_mg - d.sales.profit_has_mg)} hint={approx(d.sales.revenue_has_mg - d.sales.profit_has_mg)} />
            <Stat label="Brüt kâr" value={has(d.sales.profit_has_mg)} tone={d.sales.profit_has_mg < 0 ? "bad" : "good"} hint={approx(d.sales.profit_has_mg)} />
            <Stat label="Marj" value={`%${d.sales.margin_pct.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`} hint="has bazında" />
          </div>
          <div className="alert info">Kira, maaş gibi işletme giderleri henüz kaydedilmediği için bu tutarlardan düşülmez.</div>
        </div>
      )}
    </>
  );
}
