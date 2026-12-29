import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useSession } from "../App";
import { KaratFields, karatOf } from "../components/Gold";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, toast, useApi } from "../components/ui";

interface Category { id: number; name: string; description: string | null; active: number; product_count: number; parent_id: number | null; milyem: number | null; labor_milyem: number | null }

export default function Categories() {
  const nav = useNavigate();
  const { me } = useSession();
  const canEdit = me.user.role !== "cashier";
  const { data, error, reload } = useApi<Category[]>("/categories");
  const [form, setForm] = useState<Partial<Category> | null>(null);
  const toggle = async (c: Category) => {
    try { await api(`/categories/${c.id}`, { method: "PUT", body: { name: c.name, description: c.description, parent_id: c.parent_id, milyem: c.milyem, labor_milyem: c.labor_milyem, active: !c.active } }); toast(c.active ? "Pasife alındı" : "Aktife alındı"); reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <PageHeader title="Kategoriler" subtitle={data ? `${data.length} kategori` : ""} actions={canEdit && <button className="gold" onClick={() => setForm({})}>+ Yeni kategori</button>} />
      <ErrorBox error={error} />
      <div className="card flush">
        {data?.length === 0 && <Empty>Henüz kategori yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead><tr><th>Kategori</th><th>Açıklama</th><th className="num">Milyem</th><th className="num">İşçilik</th><th className="num">Stoktaki ürün</th><th>Durum</th><th></th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td>{c.parent_id ? <span style={{ paddingLeft: 18 }}><span className="muted">└ </span>{c.name}</span> : <b>{c.name}</b>}</td>
                  <td className="muted">{c.description}</td>
                  <td className="num">{c.milyem ?? "—"}</td>
                  <td className="num">{c.labor_milyem ?? "—"}</td>
                  <td className="num">{c.product_count}</td>
                  <td>{c.active ? <Badge tone="good">Aktif</Badge> : <Badge>Pasif</Badge>}</td>
                  <td className="right" style={{ whiteSpace: "nowrap" }}>
                    <button className="small" onClick={() => nav(`/stok?cat=${c.id}`)}>Ürünleri gör</button>{" "}
                    {canEdit && <>{!c.parent_id && <button className="small" onClick={() => setForm({ parent_id: c.id })}>+ Alt kategori</button>}{" "}<button className="small" onClick={() => setForm(c)}>Düzenle</button>{" "}<button className="small ghost danger" onClick={() => toggle(c)}>{c.active ? "Pasife al" : "Aktife al"}</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {form && <CategoryForm initial={form} parents={(data ?? []).filter((c) => !c.parent_id && c.id !== form.id)} hasChildren={!!data?.some((c) => c.parent_id === form.id)} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
    </>
  );
}

function CategoryForm({ initial, parents, hasChildren, onClose, onSaved }: { initial: Partial<Category>; parents: Category[]; hasChildren: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial.name ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [parent, setParent] = useState(String(initial.parent_id ?? ""));
  const [milyem, setMilyem] = useState<number | null>(initial.milyem ?? null);
  const [labor, setLabor] = useState(initial.labor_milyem == null ? "" : String(initial.labor_milyem));
  const { me } = useSession();
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={initial.id ? "Kategoriyi düzenle" : parent ? "Yeni alt kategori" : "Yeni kategori"} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const body = { name, description: description || null, parent_id: parent ? Number(parent) : null, milyem, labor_milyem: labor === "" ? null : Number(labor) };
        try {
          if (initial.id) await api(`/categories/${initial.id}`, { method: "PUT", body: { ...body, active: !!initial.active } });
          else await api("/categories", { body });
          toast("Kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <Field label="Kategori adı"><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoFocus placeholder={parent ? "CNC Bilezik" : "Bilezik"} /></Field>
        {!hasChildren && <Field label="Üst kategori" hint="Seçerseniz bu bir alt kategori olur (ör. Bilezik altında CNC Bilezik)"><select value={parent} onChange={(e) => setParent(e.target.value)}><option value="">Yok, ana kategori</option>{parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
        <Field label="Açıklama"><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Altın bilezik ürünleri" /></Field>
        <label className="check"><input type="checkbox" checked={milyem !== null} onChange={(e) => setMilyem(e.target.checked ? 916 : null)} /> Bu kategorinin kendi milyemi var</label>
        {milyem !== null && <div className="grid g3">
          <KaratFields milyem={milyem} onChange={setMilyem} />
          <Field label="İşçilik (milyem)" hint="Boşsa ayarın sabit işçiliği"><input value={labor} onChange={(e) => setLabor(e.target.value)} placeholder={String(me.labor[karatOf(milyem)])} inputMode="numeric" /></Field>
        </div>}
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}
