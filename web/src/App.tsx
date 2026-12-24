import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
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
import Categories from "./pages/Categories";
import ProfitLoss from "./pages/ProfitLoss";
import Users from "./pages/Users";
import ComingSoon from "./pages/ComingSoon";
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

interface NavItem {
  to: string;
  ico: string;
  label: string;
  roles?: Me["user"]["role"][];
  /** Bu menüye ait olup adresi farklı başlayan sayfalar */
  also?: string[];
}

const NAV: { title: string; items: NavItem[] }[] = [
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
      { to: "/kar-zarar", ico: "±", label: "Kar-Zarar" },
    ],
  },
  {
    title: "Pazaryeri",
    items: [
      { to: "/pazaryeri/trendyol", ico: "•", label: "Trendyol" },
      { to: "/pazaryeri/hepsiburada", ico: "•", label: "Hepsiburada" },
      { to: "/pazaryeri/n11", ico: "•", label: "N11" },
      { to: "/pazaryeri/pazarama", ico: "•", label: "Pazarama" },
      { to: "/pazaryeri/amazon", ico: "•", label: "Amazon" },
      { to: "/pazaryeri/idefix", ico: "•", label: "İdefix" },
    ],
  },
  {
    title: "Muhasebe",
    items: [
      { to: "/musteriler", ico: "◎", label: "Müşteriler" },
      { to: "/fatura", ico: "▤", label: "Fatura" },
    ],
  },
  {
    title: "Yönetim",
    items: [
      { to: "/kullanicilar", ico: "◉", label: "Kullanıcılar", roles: ["owner"] },
      { to: "/ayarlar", ico: "⚙", label: "Ayarlar", roles: ["owner"] },
    ],
  },
];

// Ana menü listesinde yer almayan mevcut sayfalar; "Diğer" altında kapalı durur.
const OTHER: NavItem[] = [
  { to: "/", ico: "◈", label: "Özet" },
  { to: "/tamir", ico: "⚒", label: "Tamir & Sipariş" },
  { to: "/birikim", ico: "◔", label: "Birikim & Altın Günü" },
  { to: "/kurlar", ico: "₺", label: "Kurlar", roles: ["owner", "manager"] },
];

const MARKETPLACES = NAV.find((g) => g.title === "Pazaryeri")!.items;

function NavItemLink({ item }: { item: NavItem }) {
  const { pathname } = useLocation();
  return (
    <NavLink to={item.to} end={item.to === "/"} className={({ isActive }) => (isActive || item.also?.includes(pathname) ? "active" : "")}>
      <span className="ico">{item.ico}</span>
      {item.label}
    </NavLink>
  );
}

function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const nav = useNavigate();
  const [showOther, setShowOther] = useState(false);
  const allowed = (n: NavItem) => !n.roles || n.roles.includes(me.user.role);
  const { rates, setRates, live } = useLiveRates(true);
  useEffect(() => {
    api<Rate[]>("/rates").then(setRates).catch(() => {});
  }, [setRates]);
  return (
    <Ctx.Provider value={{ me, rates, setRates }}>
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
            {NAV.map((g) => ({ ...g, items: g.items.filter(allowed) }))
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
                <a href={`/vitrin/${me.store.id}`} target="_blank" rel="noreferrer">
                  <span className="ico">▣</span>Vitrin fiyat ekranı
                </a>
                <a href="/takip" target="_blank" rel="noreferrer">
                  <span className="ico">⌕</span>Sipariş takip sayfası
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
        <Route path="/kategoriler" element={<Categories />} />
        <Route path="/kar-zarar" element={<ProfitLoss />} />
        <Route path="/kullanicilar" element={<Users />} />
        <Route path="/giderler" element={<ComingSoon title="Giderler" text="Kira, maaş, fatura gibi işletme giderleri burada kaydedilecek." />} />
        <Route path="/kasa" element={<ComingSoon title="Kasa" text="Nakit giriş, çıkış ve gün sonu kasa sayımı burada olacak." />} />
        <Route path="/fatura" element={<ComingSoon title="Fatura" text="e-Fatura ve e-Arşiv belgeleri burada listelenecek." />} />
        {MARKETPLACES.map((m) => (
          <Route key={m.to} path={m.to} element={<ComingSoon title={m.label} text={`${m.label} mağazanız henüz bağlı değil. Ürün, sipariş ve hakediş takibi burada olacak.`} />} />
        ))}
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
