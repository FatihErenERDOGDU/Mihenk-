import { createContext, Fragment, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { BASE } from "./base";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api, auth, MARKETPLACES, tl0 } from "./api";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Pos from "./pages/Pos";
import Stock from "./pages/Stock";
import Customers from "./pages/Customers";
import CustomerDetail from "./pages/CustomerDetail";
import Sales, { Receipt } from "./pages/Sales";
import Buying from "./pages/Buying";
import Expenses from "./pages/Expenses";
import Cash from "./pages/Cash";
import Marketplace from "./pages/Marketplace";
import Settlements from "./pages/Settlements";
import Invoices from "./pages/Invoices";
import Jobs from "./pages/Jobs";
import Savings from "./pages/Savings";
import Rates from "./pages/Rates";
import Settings from "./pages/Settings";
import Integrations from "./pages/Integrations";
import Categories from "./pages/Categories";
import ProfitLoss from "./pages/ProfitLoss";
import Users from "./pages/Users";
import PriceBoard from "./pages/PriceBoard";
import Track from "./pages/Track";

export interface Me {
  user: { uid: number; sid: number; bid: number; role: "owner" | "manager" | "cashier"; name: string };
  store: { id: number; name: string };
  branch: { id: number; name: string };
  modules: { retail: boolean; marketplace: boolean; invoice: boolean };
  /** Ayara göre sabit işçilik (milyem) */
  labor: Record<string, number>;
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

const Ctx = createContext<{ me: Me; rates: Rate[]; setRates: (r: Rate[]) => void; reloadMe: () => Promise<void> } | null>(null);
export const useSession = () => useContext(Ctx)!;

function useLiveRates(enabled: boolean) {
  const [rates, setRates] = useState<Rate[]>([]);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!enabled || !auth.token) return;
    const es = new EventSource(`${BASE}/api/rates/stream?token=${encodeURIComponent(auth.token)}`);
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

interface NavItem {
  to: string;
  ico: string;
  label: string;
  roles?: Me["user"]["role"][];
  module?: keyof Me["modules"];
  /** Bu menüye ait olup adresi farklı başlayan sayfalar */
  also?: string[];
}

const NAV: { title: string; module?: keyof Me["modules"]; items: NavItem[] }[] = [
  {
    title: "Mağaza",
    items: [
      { to: "/kategoriler", ico: "▦", label: "Kategoriler" },
      { to: "/stok", ico: "◇", label: "Ürünler" },
      { to: "/gider-pusulasi", ico: "↓", label: "Alış" },
      { to: "/satislar", ico: "↑", label: "Satış", also: ["/satis"] },
    ],
  },
  {
    title: "Finans",
    items: [
      { to: "/giderler", ico: "−", label: "Giderler" },
      { to: "/kasa", ico: "₺", label: "Kasa" },
      { to: "/kar-zarar", ico: "±", label: "Kar-Zarar", roles: ["owner", "manager"] },
    ],
  },
  {
    title: "Pazaryeri",
    module: "marketplace",
    items: [
      ...Object.entries(MARKETPLACES).map(([code, label]) => ({ to: `/pazaryeri/${code}`, ico: "•", label })),
      { to: "/hakedis", ico: "◷", label: "Hakediş Takibi" },
    ],
  },
  {
    title: "Muhasebe",
    items: [
      { to: "/musteriler", ico: "◎", label: "Müşteriler" },
      { to: "/fatura", ico: "▤", label: "Fatura", module: "invoice" },
    ],
  },
  {
    title: "Yönetim",
    items: [
      { to: "/kullanicilar", ico: "◉", label: "Kullanıcılar", roles: ["owner"] },
      { to: "/entegrasyonlar", ico: "⇄", label: "Entegrasyonlar", roles: ["owner"] },
      { to: "/ayarlar", ico: "⚙", label: "Ayarlar", roles: ["owner"] },
    ],
  },
];

// Ana menü listesinde yer almayan mevcut sayfalar; "Diğer" altında kapalı durur.
const OTHER: NavItem[] = [
  { to: "/tamir", ico: "⚒", label: "Altın Tamiri" },
  { to: "/kurlar", ico: "₺", label: "Canlı Kur" },
];

function NavItemLink({ item }: { item: NavItem }) {
  const { pathname } = useLocation();
  return (
    <NavLink to={item.to} end={item.to === "/"} className={({ isActive }) => (isActive || item.also?.includes(pathname) ? "active" : "")}>
      <span className="ico">{item.ico}</span>
      {item.label}
    </NavLink>
  );
}

function Shell({ me, reloadMe, children }: { me: Me; reloadMe: () => Promise<void>; children: ReactNode }) {
  const nav = useNavigate();
  const [showOther, setShowOther] = useState(false);
  const allowed = (n: NavItem) => (!n.roles || n.roles.includes(me.user.role)) && (!n.module || me.modules[n.module]);
  const { rates, setRates, live } = useLiveRates(true);
  useEffect(() => {
    api<Rate[]>("/rates").then(setRates).catch(() => {});
  }, [setRates]);
  return (
    <Ctx.Provider value={{ me, rates, setRates, reloadMe }}>
      <div className="shell">
        <aside className="side">
          <Link to="/" className="brand" title="Özet">
            <div className="brand-mark">
              <svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 13 8 2l6 11z" fill="#c9a34e" /></svg>
            </div>
            <div>
              <div className="brand-name">Mihenk</div>
              <div className="brand-sub">Kuyumcu yönetimi</div>
            </div>
          </Link>
          <nav className="nav">
            {NAV.filter((g) => !g.module || me.modules[g.module]).map((g) => ({ ...g, items: g.items.filter(allowed) }))
              .filter((g) => g.items.length)
              .map((g) => (
                <Fragment key={g.title}>
                  <div className="nav-group">{g.title}</div>
                  {g.items.map((n) => <NavItemLink key={n.to} item={n} />)}
                </Fragment>
              ))}
            <button className="nav-group nav-toggle" aria-expanded={showOther} onClick={() => setShowOther(!showOther)}>
              Diğer <span>{showOther ? "▾" : "▸"}</span>
            </button>
            {showOther && (
              <>
                {OTHER.filter(allowed).map((n) => <NavItemLink key={n.to} item={n} />)}
                <a href={`${BASE}/takip`} target="_blank" rel="noreferrer">
                  <span className="ico">⌕</span>Tamir Takip
                </a>
              </>
            )}
          </nav>
          <div className="side-foot">
            <div className="side-user">
              <div style={{ color: "#fff", fontWeight: 600 }}>{me.user.name}</div>
              <div className="muted">{me.store.name} · {me.branch?.name}</div>
            </div>
            <button
              onClick={() => {
                auth.set(null);
                nav("/giris");
              }}
            >
              Çıkış Yap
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
  const load = useCallback(() => api<Me>("/auth/me").then(setMe), []);
  useEffect(() => {
    if (!auth.token) return setFailed(true);
    load().catch(() => setFailed(true));
  }, [load]);
  if (failed) return <Navigate to="/giris" replace />;
  if (!me) return <div className="empty">Yükleniyor…</div>;
  return (
    <Shell me={me} reloadMe={load}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        {me.modules.retail && <Route path="/satis" element={<Pos />} />}
        <Route path="/satislar" element={<Sales />} />
        <Route path="/satislar/:id" element={<Receipt />} />
        <Route path="/stok" element={<Stock />} />
        <Route path="/musteriler" element={<Customers />} />
        <Route path="/musteriler/:id" element={<CustomerDetail />} />
        <Route path="/tamir" element={<Jobs />} />
        <Route path="/birikim" element={<Savings />} />
        <Route path="/gider-pusulasi" element={<Buying />} />
        <Route path="/kurlar" element={<Rates />} />
        <Route path="/kategoriler" element={<Categories />} />
        <Route path="/kar-zarar" element={<ProfitLoss />} />
        <Route path="/kullanicilar" element={<Users />} />
        <Route path="/giderler" element={<Expenses />} />
        <Route path="/kasa" element={<Cash />} />
        {me.user.role === "owner" && <Route path="/entegrasyonlar" element={<Integrations />} />}
        {me.modules.invoice && <Route path="/fatura" element={<Invoices />} />}
        {me.modules.marketplace && <Route path="/hakedis" element={<Settlements />} />}
        {me.modules.marketplace && Object.keys(MARKETPLACES).map((code) => (
          <Route key={code} path={`/pazaryeri/${code}`} element={<Marketplace key={code} code={code} />} />
        ))}
        <Route path="/ayarlar" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Shell>
  );
}

export default function App() {
  return (
    <BrowserRouter basename={BASE || undefined}>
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
