import { useState } from "react";
import { api, date, has, tl, today, toKurus } from "../api";
import { useSession } from "../App";
import { KaratFields, karatOf, LaborCard, type Weight, WeightFields, weightMg } from "../components/Gold";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, toast, useApi } from "../components/ui";
import Vouchers from "./Vouchers";

type Tab = "person" | "supplier";
const PAYMENT: Record<string, string> = { account: "Has cari", cash: "Nakit", transfer: "Havale/EFT" };

export default function Buying() {
  const [tab, setTab] = useState<Tab>("person");
  const [adding, setAdding] = useState(false);
  const { me } = useSession();
  return (
    <>
      <PageHeader title="Alış" subtitle={tab === "person" ? "Gider pusulası ile bireylerden hurda / eski altın alımı (VUK 234)" : "Toptancıdan alınan ürünler stoğa girer"} actions={<>
        <Segmented<Tab> value={tab} onChange={setTab} options={[["person", "Bireyden"], ["supplier", "Toptancıdan"]]} />
        {(tab === "person" || me.user.role !== "cashier") && <button className="gold" onClick={() => setAdding(true)}>{tab === "person" ? "+ Yeni gider pusulası" : "+ Yeni alış"}</button>}
      </>} />
      <LaborCard />
      {tab === "person" ? <Vouchers adding={adding} setAdding={setAdding} /> : <Purchases adding={adding} setAdding={setAdding} />}
    </>
  );
}

function Purchases({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const { me } = useSession();
  const { data, error, reload } = useApi<any[]>("/purchases");
  return (
    <>
      <ErrorBox error={error} />
      <div className="card flush">
        {data?.length === 0 && <Empty>Henüz toptancı alışı yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead><tr><th>No</th><th>Tarih</th><th>Toptancı</th><th>Belge</th><th>Ürünler</th><th className="num">Adet</th><th className="num">Has</th><th>Ödeme</th><th></th></tr></thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className={p.status === "cancelled" ? "void" : ""}>
                  <td className="mono">#{p.id}</td><td>{date(p.purchase_date)}</td><td><b>{p.supplier_name}</b></td><td>{p.doc_no}</td><td>{p.items}</td>
                  <td className="num">{p.item_count}</td><td className="num">{has(p.total_has_mg)}</td>
                  <td>{PAYMENT[p.payment]}{p.total_try > 0 && <div className="muted">{tl(p.total_try)}</div>}</td>
                  <td className="right">{p.status === "cancelled" ? <Badge>İptal</Badge> : me.user.role !== "cashier" && (
                    <button className="small ghost danger" onClick={async () => {
                      if (!confirm(`Alış #${p.id} iptal edilsin mi? ${p.item_count} ürün stoktan çıkarılacak.`)) return;
                      try { await api(`/purchases/${p.id}/cancel`, { body: {} }); toast("Alış iptal edildi"); reload(); }
                      catch (e) { toast((e as Error).message, "bad"); }
                    }}>İptal et</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <PurchaseForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </>
  );
}

interface Item { name: string; category_id: string; milyem: number; w: Weight; cost: string; labor: string | null; count: string }
const EMPTY: Item = { name: "", category_id: "", milyem: 916, w: { g: "", cm: "0" }, cost: "20", labor: null, count: "1" };

function PurchaseForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data: suppliers } = useApi<any[]>("/customers?kind=supplier&active=1");
  const { data: categories } = useApi<any[]>("/categories");
  const [f, setF] = useState({ supplier_id: "", doc_no: "", purchase_date: today(), payment: "account", total: "" });
  const [items, setItems] = useState<Item[]>([EMPTY]);
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const { me } = useSession();
  const edit = (i: number, patch: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setItem = (i: number, k: keyof Item) => (e: any) => edit(i, { [k]: e.target.value });
  const laborOf = (i: Item) => (i.labor === null ? me.labor[karatOf(i.milyem)] : Number(i.labor) || 0);
  // Alt kategorinin milyemi ve işçiliği kaleme gelir
  const pickCategory = (i: number, id: string) => {
    const c = categories?.find((x) => String(x.id) === id);
    edit(i, { category_id: id, ...(c?.milyem ? { milyem: c.milyem } : {}), ...(c?.labor_milyem != null ? { labor: String(c.labor_milyem) } : {}) });
  };
  const totalHas = items.reduce((a, i) => a + Math.round((weightMg(i.w) * (i.milyem + Number(i.cost || 0))) / 1000) * Number(i.count || 1), 0);
  return (
    <Modal title="Toptancıdan alış" onClose={onClose} wide>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await api("/purchases", { body: {
            supplier_id: Number(f.supplier_id), doc_no: f.doc_no || null, purchase_date: f.purchase_date, payment: f.payment, total_try: f.payment === "account" ? 0 : toKurus(f.total || "0"),
            items: items.map((i) => ({ name: i.name, category_id: i.category_id ? Number(i.category_id) : null, milyem: i.milyem, weight_mg: weightMg(i.w), cost_labor_milyem: Number(i.cost || 0), labor_milyem: laborOf(i), count: Number(i.count || 1) })) } });
          toast(`${r.count} ürün stoğa eklendi`); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        {suppliers?.length === 0 && <div className="alert warn">Önce Müşteriler sayfasından türü "Toptancı" olan bir kayıt açın.</div>}
        <div className="grid g4">
          <Field label="Toptancı"><select value={f.supplier_id} onChange={set("supplier_id")} required><option value="">Seçin</option>{suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Belge / irsaliye no"><input value={f.doc_no} onChange={set("doc_no")} /></Field>
          <Field label="Tarih"><input type="date" value={f.purchase_date} max={today()} onChange={set("purchase_date")} required /></Field>
          <Field label="Ödeme"><select value={f.payment} onChange={set("payment")}><option value="account">Has cariye yaz (borç)</option><option value="transfer">Havale/EFT</option><option value="cash">Nakit (kasadan)</option></select></Field>
        </div>
        {items.map((it, i) => (
          <div className="gold-item" key={i}>
          <div className="grid" style={{ gridTemplateColumns: "2fr 1.6fr 0.9fr 0.9fr 0.7fr auto", alignItems: "end", gap: 8 }}>
            <Field label="Ürün"><input value={it.name} onChange={setItem(i, "name")} required minLength={2} /></Field>
            <Field label="Kategori"><select value={it.category_id} onChange={(e) => pickCategory(i, e.target.value)}><option value="">Seçin</option>{categories?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}</select></Field>
            <Field label="Alış işç. ‰"><input value={it.cost} onChange={setItem(i, "cost")} inputMode="numeric" /></Field>
            <Field label="Satış işç. ‰"><input value={it.labor ?? String(laborOf(it))} onChange={setItem(i, "labor")} inputMode="numeric" /></Field>
            <Field label="Adet"><input type="number" min="1" max="100" value={it.count} onChange={setItem(i, "count")} /></Field>
            <button type="button" className="icon-btn" aria-label="Kalemi sil" onClick={() => setItems(items.filter((_, j) => j !== i))} disabled={items.length === 1}>✕</button>
          </div>
          <div className="grid g4" style={{ gap: 8 }}><KaratFields milyem={it.milyem} onChange={(milyem) => edit(i, { milyem })} /><WeightFields value={it.w} onChange={(w) => edit(i, { w })} /></div>
          </div>
        ))}
        <div className="row gap" style={{ alignItems: "flex-end" }}>
          <button type="button" className="small" onClick={() => setItems([...items, EMPTY])}>+ Kalem ekle</button>
          <span className="spacer" />
          {f.payment !== "account" && <Field label="Ödenen (TL)"><input value={f.total} onChange={set("total")} required inputMode="decimal" /></Field>}
          <div style={{ fontSize: 18 }}>Toplam <b className="num">{has(totalHas)}</b></div>
        </div>
        <button className="primary">Kaydet ve stoğa ekle</button>
      </form>
    </Modal>
  );
}
