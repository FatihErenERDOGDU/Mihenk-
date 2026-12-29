import { useState } from "react";
import { Link } from "react-router-dom";
import { api, CHANNEL_LABEL, date, gr, tl } from "../api";
import { useSession } from "../App";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, Stat, toast, useApi } from "../components/ui";

const KIND: Record<string, string> = { earsiv: "e-Arşiv", efatura: "e-Fatura" };
type Tab = "pending" | "invoices";

export default function Invoices() {
  const { data: d, error, reload } = useApi("/invoices");
  const { me } = useSession();
  const canEdit = me.user.role !== "cashier";
  const [tab, setTab] = useState<Tab>("pending");
  const [sale, setSale] = useState<any | null>(null);
  const [view, setView] = useState<number | null>(null);
  if (!d) return <ErrorBox error={error} />;
  const by = (s: string) => d.invoices.filter((i: any) => i.status === s);
  const vat = by("sent").reduce((a: number, i: any) => a + i.vat_try, 0);
  return (
    <>
      <PageHeader title="Fatura" subtitle="Satışlardan fatura hazırlığı ve kesilen faturaların takibi" actions={<Segmented<Tab> value={tab} onChange={setTab} options={[["pending", `Faturasız satışlar (${d.pending.length})`], ["invoices", `Faturalar (${d.invoices.length})`]]} />} />
      <div className="alert info" style={{ marginBottom: 14 }}>
        {d.birfatura
          ? `${d.birfatura.require_approval ? "Mağaza satışında ödeme gelince \"Fatura kes\" açılır, taslağı onaylayınca satış BirFatura'ya gider." : "Mağaza satışları BirFatura'ya onay beklemeden gider."} ${d.birfatura.include_marketplaces ? "Pazaryeri satışları kendiliğinden gider." : me.modules.marketplace ? "Pazaryeri satışlarının gönderimi kapalı." : ""} Numara ve PDF buraya kendiliğinden gelir.`
          : "Bu sayfa faturayı GİB'e göndermez. Tutarları buradan alıp faturayı e-Arşiv portalında ya da entegratörünüzde kesin, sonra resmî numarasını buraya yazın. BirFatura kullanıyorsanız Entegrasyonlar'dan bağlayın."}
      </div>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <Stat label="Faturasız satış" value={d.pending.length} tone={d.pending.length ? "warn" : undefined} hint={tl(d.pending.reduce((a: number, s: any) => a + s.total_try, 0))} />
        <Stat label="Taslak" value={by("draft").length} hint="onay veya resmî numara bekliyor" />
        <Stat label="Kesilen" value={by("sent").length} hint={tl(by("sent").reduce((a: number, i: any) => a + i.total_try, 0))} />
        <Stat label="Kesilenlerdeki KDV" value={tl(vat)} />
      </div>
      <div className="card flush">
        {tab === "pending" ? (d.pending.length === 0 ? <Empty>Faturasız satış yok.</Empty> : (
          <table>
            <thead><tr><th>Satış</th><th>Tarih</th><th>Müşteri</th><th>Ürün</th><th>Kanal</th><th>Ödeme</th><th className="num">Tutar</th><th></th></tr></thead>
            <tbody>{d.pending.map((s: any) => (
              <tr key={s.id}>
                <td className="mono"><Link to={`/satislar/${s.id}`}>#{s.id}</Link></td><td>{date(s.created_at)}</td>
                <td>{s.customer_name ?? <span className="muted">Nihai tüketici</span>}</td><td>{s.items}</td><td>{CHANNEL_LABEL[s.channel]} {s.birfatura_at && <Badge tone="gold">BirFatura'da</Badge>}</td>
                <td>{s.paid_at ? <Badge tone="good">Geldi</Badge> : canEdit ? <button className="small" onClick={async () => {
                  try { await api(`/sales/${s.id}/confirm-payment`, { body: {} }); toast("Ödeme onaylandı, fatura kesilebilir"); reload(); }
                  catch (e) { toast((e as Error).message, "bad"); }
                }}>Ödeme geldi</button> : <Badge tone="warn">Bekliyor</Badge>}</td>
                <td className="num"><b>{tl(s.total_try)}</b></td>
                <td className="right"><button className="small primary" disabled={!s.paid_at} title={s.paid_at ? undefined : "Önce ödemenin geldiğini onaylayın"} onClick={() => { if (!s.birfatura_at || confirm("BirFatura bu satışı çekti. Orada da fatura kesilirse çift fatura olur. Yine de elle hazırlansın mı?")) setSale(s); }}>Fatura kes</button></td>
              </tr>
            ))}</tbody>
          </table>
        )) : d.invoices.length === 0 ? <Empty>Henüz fatura yok.</Empty> : (
          <table>
            <thead><tr><th>Fatura no</th><th>Tür</th><th>Tarih</th><th>Alıcı</th><th className="num">KDV</th><th className="num">Tutar</th><th>Durum</th></tr></thead>
            <tbody>{d.invoices.map((i: any) => (
              <tr key={i.id} className={`click ${i.status === "cancelled" ? "void" : ""}`} onClick={() => setView(i.id)}>
                <td className="mono">{i.official_no ?? (i.status === "draft" ? `Taslak ${i.id}` : "No bekleniyor")}</td><td>{i.source === "birfatura" ? "BirFatura" : KIND[i.kind]}</td><td>{date(i.issued_at ?? i.created_at)}</td><td>{i.buyer_name}</td>
                <td className="num">{tl(i.vat_try)}</td><td className="num"><b>{tl(i.total_try)}</b></td>
                <td>{i.status === "sent" ? (i.sale_status === "cancelled" ? <Badge tone="bad">Kesildi, satış iptal</Badge> : <Badge tone="good">Kesildi</Badge>) : i.status === "draft" ? (i.approved_at ? <Badge tone="gold">{i.birfatura_at ? "BirFatura'da" : "Onaylandı, gönderiliyor"}</Badge> : <Badge tone="warn">Taslak</Badge>) : <Badge>İptal</Badge>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {sale && <DraftForm sale={sale} onClose={() => setSale(null)} onSaved={(id) => { setSale(null); reload(); setView(id); }} />}
      {view && <InvoiceView id={view} connected={!!d.birfatura} onClose={() => setView(null)} onChanged={reload} />}
    </>
  );
}

function DraftForm({ sale, onClose, onSaved }: { sale: any; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ kind: "earsiv", buyer_name: sale.customer_name ?? "Nihai tüketici", buyer_tax_no: sale.vkn ?? sale.tc_no ?? "", buyer_address: sale.address ?? "" });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={`Satış #${sale.id} için fatura`} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try { const r = await api("/invoices", { body: { sale_id: sale.id, ...f, buyer_tax_no: f.buyer_tax_no || null } }); toast("Fatura taslağı hazır"); onSaved(r.id); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g2">
          <Field label="Tür" hint="Alıcı e-Fatura mükellefiyse e-Fatura"><select value={f.kind} onChange={set("kind")}><option value="earsiv">e-Arşiv</option><option value="efatura">e-Fatura</option></select></Field>
          <Field label="VKN / T.C. kimlik no"><input value={f.buyer_tax_no} onChange={set("buyer_tax_no")} maxLength={11} /></Field>
        </div>
        <Field label="Alıcı"><input value={f.buyer_name} onChange={set("buyer_name")} required /></Field>
        <Field label="Adres"><input value={f.buyer_address} onChange={set("buyer_address")} /></Field>
        <button className="primary">Taslağı oluştur</button>
      </form>
    </Modal>
  );
}

const Row = ({ label, value, big }: { label: string; value: number; big?: boolean }) => <div className="row" style={big ? { fontSize: 18 } : undefined}><span>{label}</span><span className="spacer" /><b className="num">{tl(value)}</b></div>;

function InvoiceView({ id, connected, onClose, onChanged }: { id: number; connected: boolean; onClose: () => void; onChanged: () => void }) {
  const { me } = useSession();
  const { data, reload } = useApi(`/invoices/${id}`);
  const [no, setNo] = useState("");
  if (!data) return null;
  const { invoice: i, items, store } = data;
  const canEdit = me.user.role !== "cashier";
  const act = async (path: string, body: unknown, msg: string) => {
    try { await api(`/invoices/${id}/${path}`, { body }); toast(msg); reload(); onChanged(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <Modal title={i.source === "birfatura" ? `BirFatura ${i.official_no ?? "(no bekleniyor)"}` : i.official_no ? `${KIND[i.kind]} ${i.official_no}` : `${KIND[i.kind]} taslağı`} onClose={onClose} wide>
      <div className="stack">
        {i.status === "cancelled" && <div className="alert bad">Bu fatura kaydı iptal edildi.</div>}
        <div className="grid g2">
          <div><h3>Satıcı</h3><b>{store.name}</b><div className="muted">VKN {store.vkn}</div></div>
          <div><h3>Alıcı</h3><b>{i.buyer_name}</b><div className="muted">{[i.buyer_tax_no, i.buyer_address].filter(Boolean).join(" · ")}</div></div>
        </div>
        <table>
          <thead><tr><th>Ürün</th><th className="num">Gram</th><th className="num">Ayar</th><th className="num">Adet</th><th className="num">Tutar</th></tr></thead>
          <tbody>{items.map((x: any) => <tr key={x.id}><td>{x.description}</td><td className="num">{gr(x.weight_mg)}</td><td className="num">{x.milyem}</td><td className="num">{x.qty}</td><td className="num">{tl(x.price_try)}</td></tr>)}</tbody>
        </table>
        <div>
          <Row label="Altın bedeli (KDV'siz, özel matrah)" value={i.gold_try} />
          <Row label="KDV matrahı (işçilik)" value={i.base_try} />
          <Row label={`KDV %${i.vat_percent}`} value={i.vat_try} />
          <Row label="Toplam" value={i.total_try} big />
        </div>
        <div className="muted" style={{ fontSize: 12 }}>Özel matrah hesabı ve KDV oranını mali müşavirinizle teyit edin. Bu çıktı resmî fatura yerine geçmez.</div>
        {i.status === "draft" && i.approved_at && <div className="alert good">Taslak onaylandı. BirFatura satışı çekip faturayı kesince numarası buraya gelir.</div>}
        {i.status === "draft" && !i.approved_at && connected && canEdit && (
          <div className="row gap wrap no-print"><button className="primary" onClick={() => act("approve", {}, "Onaylandı, BirFatura'ya gönderilecek")}>Onayla ve gönder</button><span className="muted">ya da faturayı elle kesip numarasını yazın:</span></div>
        )}
        {i.status === "draft" && !i.approved_at && canEdit && (
          <form className="row gap no-print" style={{ alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); act("issue", { official_no: no }, "Fatura kesildi olarak işaretlendi"); }}>
            <Field label="Resmî fatura no"><input value={no} onChange={(e) => setNo(e.target.value)} placeholder="ABC2026000000001" maxLength={16} required style={{ width: 230 }} /></Field>
            <button className={connected ? "" : "primary"}>Kesildi olarak işaretle</button>
          </form>
        )}
        <div className="row gap no-print">
          {i.pdf_url && <a className="btn primary" href={i.pdf_url} target="_blank" rel="noreferrer">Fatura PDF</a>}
          <button onClick={() => window.print()}>Yazdır</button>
          {i.status !== "cancelled" && canEdit && <button className="danger" onClick={() => {
            if (confirm(i.status === "sent" ? "Faturayı GİB'de veya entegratörde de iptal ettiniz mi? Buradaki kayıt iptal edilecek." : "Taslak iptal edilsin mi?")) act("cancel", {}, "Fatura kaydı iptal edildi");
          }}>İptal et</button>}
        </div>
      </div>
    </Modal>
  );
}
