import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, date, gr, MARKETPLACES, tl, tlInput, today, toKurus } from "../api";
import { useSession } from "../App";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Stat, toast, useApi } from "../components/ui";
import { downloadCsv } from "../csv";

export const ORDER_STATUS: Record<string, string> = { new: "Hazırlanıyor", shipped: "Kargoda", delivered: "Teslim edildi" };

/** Komisyon, kargo, hizmet ve tahsilat bedeli düşünce elde mağaza fiyatı kalacak satış fiyatı (stopaj vergiden mahsup edilir, eklenmez) */
const listPrice = (price: number, acc: any) => Math.ceil((price + acc.shipping_try + acc.service_try) / (1 - (acc.commission_permille + acc.collection_permille) / 1000));

export default function Marketplace({ code }: { code: string }) {
  const name = MARKETPLACES[code];
  const { me } = useSession();
  const canEdit = me.user.role !== "cashier";
  const { data: d, error, reload } = useApi(`/marketplaces/${code}`);
  const [modal, setModal] = useState<"order" | "settings" | null>(null);
  const [delivering, setDelivering] = useState<any | null>(null);
  const done = () => { setModal(null); setDelivering(null); reload(); };
  if (!d) return <ErrorBox error={error} />;
  const acc = d.account;

  async function exportProducts() {
    const products = await api<any[]>("/products?active=1&limit=5000");
    if (!products.length) return toast("Stokta aktif ürün yok", "bad");
    downloadCsv(`${code}-urunler-${today()}.csv`, ["Barkod", "SKU", "Ürün adı", "Marka", "Kategori", "Ayar (milyem)", "Gram", "Stok", "Mağaza fiyatı", `${name} fiyatı`],
      products.map((p) => [p.barcode, p.sku, p.name, p.brand, p.category, p.milyem, (p.weight_mg / 1000).toLocaleString("tr-TR", { useGrouping: false }), 1, tlInput(p.price_try), tlInput(listPrice(p.price_try, acc))]));
  }

  return (
    <>
      <PageHeader title={name} subtitle={acc.shop_name ? `${acc.shop_name}${acc.seller_id ? ` · Satıcı no ${acc.seller_id}` : ""}` : "Mağaza bilgisi girilmedi"} actions={<>
        <button onClick={exportProducts}>Ürün listesi indir</button>
        {canEdit && <button onClick={() => setModal("settings")}>Mağaza ayarları</button>}
        <button className="gold" onClick={() => setModal("order")}>+ Sipariş ekle</button>
      </>} />
      <div className="alert info" style={{ marginBottom: 14 }}>
        {name} hesabınıza otomatik bağlantı yok; siparişleri buradan elle girin. {!acc.commission_permille && <b>Hakedişin doğru çıkması için önce komisyon oranınızı Mağaza ayarları'na yazın.</b>}
      </div>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <Stat label="Sipariş" value={d.summary.count} />
        <Stat label="Satış" value={tl(d.summary.gross_try)} />
        <Stat label="Kesintiler" value={tl(d.summary.cost_try)} hint={`komisyon %${(acc.commission_permille / 10).toLocaleString("tr-TR")}`} />
        <Stat label="Bekleyen hakediş" value={tl(d.summary.pending_try)} hint={<Link to={`/hakedis?marketplace=${code}`}>Hakediş takibine git</Link>} />
      </div>
      <div className="card flush">
        <div className="card-head"><h3>Siparişler</h3></div>
        {d.orders.length === 0 ? <Empty>Henüz {name} siparişi yok.</Empty> : (
          <table>
            <thead><tr><th>Sipariş no</th><th>Tarih</th><th>Ürün</th><th className="num">Satış</th><th className="num">Kesinti</th><th className="num">Hakediş</th>{canEdit && <th className="num">Brüt kâr</th>}<th>Durum</th><th></th></tr></thead>
            <tbody>
              {d.orders.map((o: any) => (
                <tr key={o.id} className={o.sale_status === "cancelled" ? "void" : ""}>
                  <td className="mono"><Link to={`/satislar/${o.sale_id}`}>{o.order_no}</Link></td>
                  <td>{date(o.created_at)}</td>
                  <td>{o.items}<div className="muted">{o.customer_name}</div></td>
                  <td className="num">{tl(o.total_try)}</td>
                  <td className="num">{tl(o.deduction_try)}</td>
                  <td className="num"><b>{tl(o.net_try)}</b></td>
                  {canEdit && <td className="num" style={{ color: o.profit_try < 0 ? "var(--bad)" : "var(--good)" }}>{tl(o.profit_try)}</td>}
                  <td>{o.sale_status === "cancelled" ? <Badge tone="bad">İptal</Badge> : o.paid_at ? <Badge tone="good">Ödendi</Badge> : <Badge tone={o.status === "delivered" ? "gold" : "neutral"}>{ORDER_STATUS[o.status]}</Badge>}</td>
                  <td className="right">
                    {o.sale_status !== "cancelled" && o.status === "new" && <button className="small" onClick={async () => {
                      try { await api(`/marketplace-orders/${o.id}`, { method: "PATCH", body: { status: "shipped" } }); toast("Kargoya verildi"); reload(); }
                      catch (e) { toast((e as Error).message, "bad"); }
                    }}>Kargoya ver</button>}
                    {o.sale_status !== "cancelled" && o.status === "shipped" && <button className="small" onClick={() => setDelivering(o)}>Teslim edildi</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {modal === "settings" && <AccountForm code={code} name={name} acc={acc} onClose={() => setModal(null)} onSaved={done} />}
      {modal === "order" && <OrderForm code={code} name={name} acc={acc} onClose={() => setModal(null)} onSaved={done} />}
      {delivering && <DeliveryForm order={delivering} onClose={() => setDelivering(null)} onSaved={done} />}
    </>
  );
}

export function DeliveryForm({ order, onClose, onSaved }: { order: any; onClose: () => void; onSaved: () => void }) {
  const [day, setDay] = useState(order.delivered_at ?? today());
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`${order.order_no} teslim edildi`} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api(`/marketplace-orders/${order.id}`, { method: "PATCH", body: { status: "delivered", delivered_at: day } }); toast("Teslim tarihi kaydedildi"); onSaved(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <Field label="Teslim tarihi" hint="Tahmini ödeme günü, Hakediş Takibi'ndeki ödeme planına göre hesaplanır"><input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} required /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}

const pct = (permille: number) => String(permille / 10).replace(".", ",");
const permille = (text: string) => Math.round(parseFloat(text.replace(",", ".") || "0") * 10) || 0;

export function AccountForm({ code, name, acc, onClose, onSaved }: { code: string; name: string; acc: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ shop_name: acc.shop_name ?? "", seller_id: acc.seller_id ?? "", commission: pct(acc.commission_permille), service: tlInput(acc.service_try), shipping: tlInput(acc.shipping_try), collection: pct(acc.collection_permille), withholding: pct(acc.withholding_permille) });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={`${name} mağaza ayarları`} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api(`/marketplaces/${code}`, { method: "PUT", body: { shop_name: f.shop_name || null, seller_id: f.seller_id || null, commission_permille: permille(f.commission), service_try: toKurus(f.service || "0"), shipping_try: toKurus(f.shipping || "0"), collection_permille: permille(f.collection), withholding_permille: permille(f.withholding) } });
          toast("Kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g2">
          <Field label="Mağaza adı"><input value={f.shop_name} onChange={set("shop_name")} /></Field>
          <Field label="Satıcı no"><input value={f.seller_id} onChange={set("seller_id")} /></Field>
        </div>
        <h3>Sipariş tutarından düşülecekler</h3>
        <div className="grid g3">
          <Field label="Komisyon (%, KDV dahil)"><input value={f.commission} onChange={set("commission")} inputMode="decimal" /></Field>
          <Field label="Hizmet bedeli (TL)"><input value={f.service} onChange={set("service")} inputMode="decimal" /></Field>
          <Field label="Kargo kesintisi (TL)"><input value={f.shipping} onChange={set("shipping")} inputMode="decimal" /></Field>
          <Field label="Tahsilat bedeli (%)"><input value={f.collection} onChange={set("collection")} inputMode="decimal" /></Field>
          <Field label="Stopaj (%)"><input value={f.withholding} onChange={set("withholding")} inputMode="decimal" /></Field>
        </div>
        <div className="muted">Boş bıraktığınız kesinti 0 sayılır. Ödeme günü Hakediş Takibi'ndeki ödeme planından ayarlanır. Yeni oranlar bundan sonra girilen siparişlere uygulanır.</div>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}

function OrderForm({ code, name, acc, onClose, onSaved }: { code: string; name: string; acc: any; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [product, setProduct] = useState<any | null>(null);
  const [f, setF] = useState({ order_no: "", price: "", commission: "", shipping: tlInput(acc.shipping_try), service: tlInput(acc.service_try), collection: "", withholding: "", customer_id: "", buyer_name: "", buyer_id: "", buyer_phone: "", buyer_city: "" });
  const [warn, setWarn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: customers } = useApi<any[]>("/customers?active=1");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  useEffect(() => {
    const t = setTimeout(() => api(`/products?active=1&limit=6&q=${encodeURIComponent(q)}`).then(setResults).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);
  const price = toKurus(f.price || "0");
  const commission = f.commission ? toKurus(f.commission) : Math.round((price * acc.commission_permille) / 1000);
  const share = (text: string, rate: number) => (text ? toKurus(text) : Math.round((price * rate) / 1000));
  const collection = share(f.collection, acc.collection_permille);
  const withholding = share(f.withholding, acc.withholding_permille);
  const net = price - commission - toKurus(f.shipping || "0") - toKurus(f.service || "0") - collection - withholding;
  return (
    <Modal title={`${name} siparişi ekle`} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!product) return setError("Satılan ürünü seçin.");
        try {
          await api(`/marketplaces/${code}/orders`, { body: { order_no: f.order_no, product_id: product.id, price_try: price, customer_id: f.customer_id ? Number(f.customer_id) : null,
            buyer: !f.customer_id && f.buyer_name.trim() ? { name: f.buyer_name, external_id: f.buyer_id || null, phone: f.buyer_phone || null, city: f.buyer_city || null } : null,
            commission_try: commission, shipping_try: toKurus(f.shipping || "0"), service_try: toKurus(f.service || "0"), collection_try: collection, withholding_try: withholding, accept_warnings: warn } });
          toast("Sipariş kaydedildi, ürün stoktan düştü"); onSaved();
        } catch (err) {
          setWarn((err as ApiError).status === 428);
          setError((err as Error).message);
        }
      }}>
        <ErrorBox error={error} />
        {product ? (
          <div className="alert info row gap"><span><b>{product.name}</b> · {gr(product.weight_mg)} · mağaza fiyatı {tl(product.price_try)}</span><span className="spacer" /><button type="button" className="small" onClick={() => setProduct(null)}>Değiştir</button></div>
        ) : (
          <div>
            <Field label="Satılan ürün"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ad, barkod veya SKU ara" autoFocus /></Field>
            <div className="picker">
              {results.length === 0 && <div className="muted" style={{ padding: 10 }}>Ürün bulunamadı.</div>}
              {results.map((p) => <button type="button" key={p.id} onClick={() => { setProduct(p); setF({ ...f, price: tlInput(listPrice(p.price_try, acc)) }); }}><b>{p.name}</b><span className="muted">{gr(p.weight_mg)}</span><span className="spacer" />{tl(p.price_try)}</button>)}
            </div>
          </div>
        )}
        <div className="grid g2">
          <Field label="Sipariş no"><input value={f.order_no} onChange={set("order_no")} required /></Field>
          <Field label="Satış tutarı (TL)"><input value={f.price} onChange={set("price")} required inputMode="decimal" /></Field>
          <Field label="Komisyon (TL)" hint="Boş bırakırsanız orana göre hesaplanır"><input value={f.commission} onChange={set("commission")} placeholder={tlInput(commission)} inputMode="decimal" /></Field>
        </div>
        <div className="grid g4">
          <Field label="Hizmet bedeli"><input value={f.service} onChange={set("service")} inputMode="decimal" /></Field>
          <Field label="Kargo"><input value={f.shipping} onChange={set("shipping")} inputMode="decimal" /></Field>
          <Field label="Tahsilat bedeli"><input value={f.collection} onChange={set("collection")} placeholder={tlInput(collection)} inputMode="decimal" /></Field>
          <Field label="Stopaj"><input value={f.withholding} onChange={set("withholding")} placeholder={tlInput(withholding)} inputMode="decimal" /></Field>
        </div>
        <h3>Alıcı</h3>
        <Field label="Kayıtlı müşteri"><select value={f.customer_id} onChange={set("customer_id")}><option value="">Yeni alıcı, aşağıya yazacağım</option>{customers?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {!f.customer_id && <div className="grid g4">
          <Field label="Alıcı adı"><input value={f.buyer_name} onChange={set("buyer_name")} required={!!f.buyer_id} /></Field>
          <Field label={`${name} müşteri no`}><input value={f.buyer_id} onChange={set("buyer_id")} /></Field>
          <Field label="Telefon"><input value={f.buyer_phone} onChange={set("buyer_phone")} /></Field>
          <Field label="İl"><input value={f.buyer_city} onChange={set("buyer_city")} /></Field>
        </div>}
        <div className="muted" style={{ fontSize: 12 }}>Alıcı Müşteriler'e kendiliğinden eklenir. Aynı müşteri numarası tekrar gelince alışveriş sayısı artar.</div>
        <div className="row"><span>Hesabınıza geçecek hakediş</span><span className="spacer" /><b className="num" style={{ fontSize: 18 }}>{tl(net)}</b></div>
        <button className="primary">{warn ? "Uyarıyı okudum, yine de kaydet" : "Kaydet"}</button>
      </form>
    </Modal>
  );
}
