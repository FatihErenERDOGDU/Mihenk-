import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, gr, has, METHOD_LABEL, tl, toKurus, toMg } from "../api";
import { useSession } from "../App";
import { KaratFields, karatOf, type Weight, WeightFields, weightMg } from "../components/Gold";
import { Badge, Empty, Field, PageHeader, toast } from "../components/ui";

type CartItem = { key: string; product_id?: number; rate_code?: string; qty?: number; label: string; meta: string; price_override?: number; manual?: { description: string; milyem: number; weight_mg: number; labor_milyem: number } };
type Payment = { method: string; amount: string; installments?: string; gold_weight?: string; gold_milyem?: string };

export default function Pos() {
  const nav = useNavigate();
  const { rates } = useSession();
  const scanRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [results, setResults] = useState<any[]>([]);
  const [customer, setCustomer] = useState<any | null>(null);
  const [custQ, setCustQ] = useState("");
  const [custResults, setCustResults] = useState<any[]>([]);
  const [discount, setDiscount] = useState("");
  const [payments, setPayments] = useState<Payment[]>([{ method: "card", amount: "" }]);
  const [quote, setQuote] = useState<any>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);

  const pieceRates = rates.filter((r) => r.unit === "piece");

  const body = useMemo(
    () => ({
      customer_id: customer?.id ?? null,
      items: cart.map((c) =>
        c.manual ? { ...c.manual, price_try: c.price_override } : c.product_id ? { product_id: c.product_id, price_try: c.price_override } : { rate_code: c.rate_code, qty: c.qty ?? 1, price_try: c.price_override },
      ),
      discount_try: toKurus(discount || "0"),
      payments: payments.map((p, i) => {
        const base: any = { method: p.method };
        if (p.method === "gold") return { ...base, gold_weight_mg: toMg(p.gold_weight || "0") || undefined, gold_milyem: Number(p.gold_milyem || 0) || undefined };
        // Son ödeme satırı boşsa kalanı otomatik alır
        if (!p.amount && i === payments.length - 1) return { ...base, amount_try: undefined, installments: p.method === "installment" ? Number(p.installments ?? 3) : undefined };
        return { ...base, amount_try: toKurus(p.amount || "0"), installments: p.method === "installment" ? Number(p.installments ?? 3) : undefined };
      }),
      accept_warnings: accept,
    }),
    [cart, customer, discount, payments, accept],
  );

  // Sepet değiştikçe sunucudan fiyat ve uyum kontrolü al
  useEffect(() => {
    if (!cart.length) return setQuote(null);
    const t = setTimeout(async () => {
      try {
        const q = await api("/sales/quote", { body });
        setQuote(q);
        setQuoteErr(null);
      } catch (e) {
        setQuoteErr((e as Error).message);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [body, cart.length]);

  useEffect(() => scanRef.current?.focus(), []);

  async function addByCode(e: React.FormEvent) {
    e.preventDefault();
    const c = code.trim();
    if (!c) return;
    try {
      const p = await api(`/products/barcode/${encodeURIComponent(c)}`);
      addProduct(p);
      setCode("");
      setResults([]);
    } catch {
      const list = await api(`/products?q=${encodeURIComponent(c)}&limit=8&active=1`);
      if (list.length === 1) {
        addProduct(list[0]);
        setCode("");
      } else setResults(list);
    }
  }

  function addProduct(p: any) {
    if (!p.active) return toast(`${p.name} pasif, satışa kapalı`, "bad");
    if (p.status !== "in_stock") return toast(`${p.name} stokta değil`, "bad");
    if (cart.some((c) => c.product_id === p.id)) return toast("Ürün zaten sepette", "bad");
    setCart((c) => [...c, { key: `p${p.id}`, product_id: p.id, label: p.name, meta: `${p.barcode} · ${gr(p.weight_mg)} · ${p.milyem}` }]);
    scanRef.current?.focus();
  }

  function addPiece(code: string, label: string) {
    setCart((c) => {
      const ex = c.find((x) => x.rate_code === code);
      if (ex) return c.map((x) => (x === ex ? { ...x, qty: (x.qty ?? 1) + 1 } : x));
      return [...c, { key: `r${code}`, rate_code: code, qty: 1, label, meta: "adet bazlı" }];
    });
  }

  useEffect(() => {
    if (custQ.length < 2) return setCustResults([]);
    const t = setTimeout(() => api(`/customers?q=${encodeURIComponent(custQ)}`).then(setCustResults), 200);
    return () => clearTimeout(t);
  }, [custQ]);

  const last = payments[payments.length - 1];
  const lastAutoAmount = quote && !last.amount && last.method !== "gold" ? quote.payments[quote.payments.length - 1]?.amount_try ?? 0 : quote?.remaining_try ?? 0;
  const blocks = (quote?.issues ?? []).filter((i: any) => i.level === "block");
  const warns = (quote?.issues ?? []).filter((i: any) => i.level === "warn");

  async function complete() {
    if (!quote) return;
    setBusy(true);
    try {
      const r = await api("/sales", { body });
      toast("Satış tamamlandı");
      nav(`/satislar/${r.id}`);
    } catch (e) {
      const err = e as ApiError;
      toast(err.message, "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Hızlı Satış" subtitle="Barkodu okutun, ürün adını yazın ya da ziynet seçin" />
      <div className="pos">
        <div className="stack">
          <form className="scan" onSubmit={addByCode}>
            <input ref={scanRef} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Barkod okut veya ürün ara…" />
            <button className="primary">Ekle</button>
          </form>
          {results.length > 0 && (
            <div className="card flush">
              <table>
                <tbody>
                  {results.map((p) => (
                    <tr key={p.id} className="click" onClick={() => { addProduct(p); setResults([]); setCode(""); }}>
                      <td>{p.name}<div className="muted mono">{p.barcode}</div></td>
                      <td className="num">{gr(p.weight_mg)}</td>
                      <td className="num"><b>{tl(p.price_try)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="quick">
            {pieceRates.map((r) => (
              <button key={r.code} onClick={() => addPiece(r.code, r.label)}>
                <b>{r.label}</b>
                <small className="num">{tl(r.sell)}</small>
              </button>
            ))}
          </div>

          <ManualItem onAdd={(c) => setCart((cs) => [...cs, c])} />

          <div className="card flush">
            <div className="card-head">
              <h3>Sepet</h3>
              {cart.length > 0 && <button className="small ghost danger" onClick={() => setCart([])}>Temizle</button>}
            </div>
            {cart.length === 0 && <Empty>Sepet boş. Barkod okutarak başlayın.</Empty>}
            {cart.map((c, i) => {
              const line = quote?.lines?.[i];
              return (
                <div className="cart-line" key={c.key}>
                  <div>
                    <b>{c.label}</b> {c.qty && c.qty > 1 && <Badge tone="gold">× {c.qty}</Badge>}
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {c.meta}
                      {line && <> · {has(line.has_mg)}</>}
                    </div>
                  </div>
                  <input
                    style={{ width: 130, textAlign: "right" }}
                    placeholder={line ? (line.price_try / 100).toLocaleString("tr-TR") : ""}
                    title="Fiyatı elle değiştir"
                    onChange={(e) => {
                      const v = e.target.value ? toKurus(e.target.value) : undefined;
                      setCart((cs) => cs.map((x) => (x.key === c.key ? { ...x, price_override: v && c.qty ? Math.round(v / c.qty) : v } : x)));
                    }}
                  />
                  <button className="icon-btn" onClick={() => setCart((cs) => cs.filter((x) => x.key !== c.key))} aria-label="Kaldır">✕</button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <Field label="Müşteri">
              {customer ? (
                <div className="row gap">
                  <div style={{ flex: 1 }}>
                    <b>{customer.name}</b>
                    <div className="muted">
                      {customer.phone} {customer.kyc_verified_at ? <Badge tone="good">Kimlik doğrulandı</Badge> : <Badge tone="warn">Kimlik yok</Badge>}
                    </div>
                  </div>
                  <button className="small" onClick={() => setCustomer(null)}>Değiştir</button>
                </div>
              ) : (
                <>
                  <input value={custQ} onChange={(e) => setCustQ(e.target.value)} placeholder="Ad, telefon veya T.C. ile ara (isteğe bağlı)" />
                  {custResults.slice(0, 5).map((c) => (
                    <button key={c.id} className="small" style={{ justifyContent: "flex-start" }} onClick={() => { setCustomer(c); setCustQ(""); }}>
                      {c.name} <span className="muted">{c.phone}</span>
                    </button>
                  ))}
                </>
              )}
            </Field>
            <Field label="İndirim (TL)">
              <input value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
            </Field>
          </div>

          <div className="total-box">
            <div className="muted">Toplam</div>
            <div className="t">{tl(quote?.total_try ?? 0)}</div>
            {quote && (
              <div className="muted" style={{ marginTop: 4 }}>
                {has(quote.total_has_mg)} · tahmini kâr {tl(quote.total_try - Math.round((quote.cost_has_mg * quote.has_rate) / 1000))}
              </div>
            )}
          </div>

          <div className="card stack">
            <h3>Ödeme</h3>
            {payments.map((p, i) => (
              <div key={i} className="stack" style={{ borderBottom: i < payments.length - 1 ? "1px solid var(--line)" : 0, paddingBottom: 10 }}>
                <div className="pay-methods">
                  {Object.entries(METHOD_LABEL).map(([m, l]) => (
                    <button key={m} className={`small ${p.method === m ? "on" : ""}`} onClick={() => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, method: m } : x)))}>
                      {l}
                    </button>
                  ))}
                </div>
                {p.method === "gold" ? (
                  <div className="grid g2">
                    <input placeholder="Gram" value={p.gold_weight ?? ""} onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, gold_weight: e.target.value } : x)))} />
                    <select value={p.gold_milyem ?? ""} onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, gold_milyem: e.target.value } : x)))}>
                      <option value="">Ayar seçin</option>
                      <option value="916">22 ayar (916)</option>
                      <option value="750">18 ayar (750)</option>
                      <option value="585">14 ayar (585)</option>
                      <option value="995">24 ayar (995)</option>
                    </select>
                  </div>
                ) : (
                  <div className="row gap">
                    <input
                      placeholder={i === payments.length - 1 ? `Kalan: ${(lastAutoAmount / 100).toLocaleString("tr-TR")}` : "Tutar"}
                      value={p.amount}
                      onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
                    />
                    {p.method === "installment" && (
                      <select style={{ width: 120 }} value={p.installments ?? "3"} onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, installments: e.target.value } : x)))}>
                        {[2, 3, 6, 9, 12].map((n) => <option key={n} value={n}>{n} taksit</option>)}
                      </select>
                    )}
                    {payments.length > 1 && <button className="icon-btn" onClick={() => setPayments((ps) => ps.filter((_, j) => j !== i))}>✕</button>}
                  </div>
                )}
              </div>
            ))}
            <button className="small" onClick={() => setPayments((ps) => [...ps, { method: "cash", amount: "" }])}>+ Parçalı ödeme ekle</button>
          </div>

          {quoteErr && <div className="alert bad">{quoteErr}</div>}
          {blocks.map((b: any) => <div key={b.code} className="alert bad"><b>Engellendi:</b> {b.message}</div>)}
          {warns.map((w: any) => <div key={w.code} className="alert warn">{w.message}</div>)}
          {warns.length > 0 && (
            <label className="check"><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> Uyarıları okudum, devam et</label>
          )}
          <button className="gold big" style={{ justifyContent: "center", width: "100%" }} disabled={!quote || busy || blocks.length > 0 || (warns.length > 0 && !accept)} onClick={complete}>
            {busy ? "Kaydediliyor…" : `Satışı tamamla · ${tl(quote?.total_try ?? 0)}`}
          </button>
        </div>
      </div>
    </>
  );
}

/** Barkodsuz ürün: cins, ayar, milyem ve gram seçilir, fiyat kendiliğinden hesaplanır */
function ManualItem({ onAdd }: { onAdd: (c: CartItem) => void }) {
  const { me, rates } = useSession();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [milyem, setMilyem] = useState(916);
  const [w, setW] = useState<Weight>({ g: "", cm: "0" });
  const [laborText, setLabor] = useState<string | null>(null);
  const labor = laborText === null ? me.labor[karatOf(milyem)] : Number(laborText) || 0;
  const mg = weightMg(w);
  const hasRate = rates.find((r) => r.code === "HAS")?.sell ?? 0;
  if (!open) return <button type="button" onClick={() => setOpen(true)}>+ Barkodsuz ürün sat</button>;
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      if (!mg) return;
      onAdd({ key: `m${Date.now()}`, label: name, meta: `${gr(mg)} · ${milyem} · işçilik ${labor}`, manual: { description: name, milyem, weight_mg: mg, labor_milyem: labor } });
      setName(""); setW({ g: "", cm: "0" }); setLabor(null); setOpen(false);
    }}>
      <div className="row"><h3>Barkodsuz ürün</h3><span className="spacer" /><button type="button" className="icon-btn" aria-label="Kapat" onClick={() => setOpen(false)}>✕</button></div>
      <Field label="Cinsi"><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} placeholder="22 ayar bilezik" autoFocus /></Field>
      <div className="grid g4" style={{ gap: 8 }}><KaratFields milyem={milyem} onChange={setMilyem} /><WeightFields value={w} onChange={setW} /></div>
      <div className="row gap wrap" style={{ alignItems: "flex-end" }}>
        <div style={{ width: 140 }}><Field label="İşçilik (milyem)"><input value={laborText ?? String(labor)} onChange={(e) => setLabor(e.target.value)} inputMode="numeric" /></Field></div>
        <span className="spacer" />
        <div className="right"><b className="num" style={{ fontSize: 18 }}>{tl(Math.round((mg * (milyem + labor) * hasRate) / 1_000_000))}</b><div className="muted">stoktan ürün düşmez</div></div>
        <button className="primary">Sepete ekle</button>
      </div>
    </form>
  );
}
