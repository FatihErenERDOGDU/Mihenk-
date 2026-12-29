import { BASE } from "../base";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { tl0 } from "../api";

/** Dükkândaki TV için tam ekran fiyat panosu. Giriş gerektirmez, 15 sn'de bir yenilenir. */
export default function PriceBoard() {
  const { storeId } = useParams();
  const [d, setD] = useState<any>(null);
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const load = () => fetch(`${BASE}/api/public/rates/${storeId}`).then((r) => r.json()).then(setD).catch(() => {});
    load();
    const t = setInterval(() => { load(); setNow(new Date()); }, 15000);
    return () => clearInterval(t);
  }, [storeId]);
  if (!d) return <div className="board" />;
  return (
    <div className="board">
      <div className="row">
        <div><div style={{ color: "#c9a34e", letterSpacing: ".2em", fontSize: 13, textTransform: "uppercase" }}>Güncel fiyatlar</div><h1>{d.store}</h1></div>
        <span className="spacer" />
        <div style={{ fontSize: 28, fontVariantNumeric: "tabular-nums" }}>{now.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}</div>
      </div>
      <div className="board-grid">
        {d.rates.map((r: any) => (
          <div className="board-card" key={r.code}>
            <div className="l">{r.label}</div>
            <div className="p"><div><small>Alış</small>{tl0(r.buy)}</div><div style={{ textAlign: "right" }}><small>Satış</small>{tl0(r.sell)}</div></div>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 30, color: "#6f757d" }}>Fiyatlar bilgi amaçlıdır; işlem anındaki fiyat geçerlidir.</div>
    </div>
  );
}
