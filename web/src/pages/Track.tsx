import { BASE } from "../base";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { date } from "../api";

/** Müşterinin tamir/sipariş durumunu takip kodu ile sorguladığı herkese açık sayfa */
export default function Track() {
  const { code } = useParams();
  const nav = useNavigate();
  const [q, setQ] = useState(code ?? "");
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!code) return;
    fetch(`${BASE}/api/public/jobs/${code}`).then(async (r) => { const j = await r.json(); if (r.ok) { setD(j); setErr(null); } else { setD(null); setErr(j.error); } });
  }, [code]);
  return (
    <div className="login-form" style={{ minHeight: "100vh" }}>
      <div className="stack" style={{ width: "min(420px, 100%)" }}>
        <div className="row gap"><svg width="22" height="22" viewBox="0 0 16 16"><path d="M2 13 8 2l6 11z" fill="#c9a34e" /></svg><h2>Sipariş & tamir takibi</h2></div>
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); nav(`/takip/${q.trim().toUpperCase()}`); }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Takip kodu (ör. K7M2QP)" className="mono" />
          <button className="primary">Sorgula</button>
        </form>
        {err && <div className="alert bad">{err}</div>}
        {d && (
          <div className="card stack">
            <div className="muted">{d.store}</div>
            <h2>{d.title}</h2>
            <div className={`alert ${d.status === "ready" ? "good" : "info"}`}><b>{d.status_text}</b></div>
            {d.due_date && <div>Tahmini teslim: <b>{date(d.due_date)}</b></div>}
            <div className="muted">Son güncelleme: {date(d.updated_at)}</div>
          </div>
        )}
      </div>
    </div>
  );
}
