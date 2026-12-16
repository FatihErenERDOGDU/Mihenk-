import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { api, auth, tl0 } from "./api";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Pos from "./pages/Pos";
import Stock from "./pages/Stock";
import Customers from "./pages/Customers";
import CustomerDetail from "./pages/CustomerDetail";
import Sales, { Receipt } from "./pages/Sales";
import Vouchers from "./pages/Vouchers";
import Jobs from "./pages/Jobs";
import Savings from "./pages/Savings";
import Rates from "./pages/Rates";
import Settings from "./pages/Settings";
import PriceBoard from "./pages/PriceBoard";
import Track from "./pages/Track";

export interface Me {
  user: { uid: number; sid: number; bid: number; role: "owner" | "manager" | "cashier"; name: string };
  store: { id: number; name: string };
  branch: { id: number; name: string };
}
export interface Rate {
  code: string;
  label: string;
  unit: "gram" | "piece" | "currency";
  milyem: number | null;
  weight_mg: number | null;
  buy: number;
  sell: number;
  prev_sell: number | null;
  source: string;
  updated_at: string;
}

const Ctx = createContext<{ me: Me; rates: Rate[]; setRates: (r: Rate[]) => void } | null>(null);
export const useSession = () => useContext(Ctx)!;

function useLiveRates(enabled: boolean) {
  const [rates, setRates] = useState<Rate[]>([]);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!enabled || !auth.token) return;
    const es = new EventSource(`/api/rates/stream?token=${encodeURIComponent(auth.token)}`);
    es.onmessage = (e) => {
      setRates(JSON.parse(e.data));
      setLive(true);
    };
    es.onerror = () => setLive(false);
    return () => es.close();
  }, [enabled]);
  return { rates, setRates, live };
}

function Ticker({ rates, live }: { rates: Rate[]; live: boolean }) {
  const show = rates.filter((r) => ["HAS", "GRAM", "CEYREK", "YARIM", "TAM", "A22", "USD", "EUR"].includes(r.code));
  return (
    <div className="ticker">
      <div className="tick row">
        <span className="live-dot" style={live ? undefined : { background: "#aaa", boxShadow: "none" }} />
        <span className="muted" style={{ fontSize: 12 }}>{live ? "Canlı" : "Bağlanıyor"}</span>
      </div>
      {show.map((r) => {
        const d = r.prev_sell ? ((r.sell - r.prev_sell) / r.prev_sell) * 100 : 0;
        return (
          <div className="tick" key={r.code}>
            <b>{r.label}</b>
            <span className="v">{tl0(r.sell)}</span>{" "}
            {d !== 0 && <span className={d > 0 ? "up" : "down"}>{d > 0 ? "▲" : "▼"}%{Math.abs(d).toLocaleString("tr-TR", { maximumFractionDigits: 2 })}</span>}
          </div>
        );
      })}
    </div>
  );
}

const NAV: [string, string, string, Me["user"]["role"][]?][] = [
  ["/", "◈", "Özet"],
  ["/satis", "⌁", "Hızlı Satış"],
  ["/satislar", "≡", "Satış Geçmişi"],
  ["/stok", "◇", "Stok"],
  ["/musteriler", "◎", "Müşteri & Cari"],
  ["/tamir", "⚒", "Tamir & Sipariş"],
  ["/birikim", "◔", "Birikim & Altın Günü"],
  ["/gider-pusulasi", "▤", "Gider Pusulası"],
  ["/kurlar", "₺", "Kurlar", ["owner", "manager"]],
  ["/ayarlar", "⚙", "Ayarlar & Uyum", ["owner"]],
];

function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const nav = useNavigate();
  const { rates, setRates, live } = useLiveRates(true);
  useEffect(() => {
    api<Rate[]>("/rates").then(setRates).catch(() => {});
  }, [setRates]);
  return (
    <Ctx.Provider value={{ me, rates, setRates }}>
      <div className="shell">
        <aside className="side">
          <div className="brand">
            <div className="brand-mark">
              <svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 13 8 2l6 11z" fill="#c9a34e" /></svg>
            </div>
            <div>
              <div className="brand-name">Mihenk</div>
              <div className="brand-sub">Kuyumcu yönetimi</div>
            </div>
          </div>
          <nav className="nav">
            <div className="nav-group">Mağaza</div>
            {NAV.filter((n) => !n[3] || n[3].includes(me.user.role)).map(([to, ico, label]) => (
              <NavLink key={to} to={to} end={to === "/"}>
                <span className="ico">{ico}</span>
                {label}
              </NavLink>
            ))}
            <div className="nav-group">Müşteriye açık</div>
            <a href={`/vitrin/${me.store.id}`} target="_blank" rel="noreferrer">
              <span className="ico">▣</span>Vitrin fiyat ekranı
            </a>
            <a href="/takip" target="_blank" rel="noreferrer">
              <span className="ico">⌕</span>Sipariş takip sayfası
            </a>
          </nav>
          <div className="side-foot">
            <div style={{ color: "#fff", fontWeight: 600 }}>{me.user.name}</div>
            <div className="muted">{me.store.name} · {me.branch?.name}</div>
            <button
              onClick={() => {
                auth.set(null);
                nav("/giris");
              }}
            >
              Çıkış yap
            </button>
          </div>
        </aside>
        <main className="main">
          <Ticker rates={rates} live={live} />
          <div className="content">{children}</div>
        </main>
      </div>
    </Ctx.Provider>
  );
}

function Private() {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!auth.token) return setFailed(true);
    api<Me>("/auth/me").then(setMe).catch(() => setFailed(true));
  }, []);
  if (failed) return <Navigate to="/giris" replace />;
  if (!me) return <div className="empty">Yükleniyor…</div>;
  return (
    <Shell me={me}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/satis" element={<Pos />} />
        <Route path="/satislar" element={<Sales />} />
        <Route path="/satislar/:id" element={<Receipt />} />
        <Route path="/stok" element={<Stock />} />
        <Route path="/musteriler" element={<Customers />} />
        <Route path="/musteriler/:id" element={<CustomerDetail />} />
        <Route path="/tamir" element={<Jobs />} />
        <Route path="/birikim" element={<Savings />} />
        <Route path="/gider-pusulasi" element={<Vouchers />} />
        <Route path="/kurlar" element={<Rates />} />
        <Route path="/ayarlar" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Shell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/giris" element={<Login />} />
        <Route path="/vitrin/:storeId" element={<PriceBoard />} />
        <Route path="/takip" element={<Track />} />
        <Route path="/takip/:code" element={<Track />} />
        <Route path="/*" element={<Private />} />
      </Routes>
    </BrowserRouter>
  );
}
