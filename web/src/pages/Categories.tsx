import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useSession } from "../App";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, toast, useApi } from "../components/ui";

interface Category { id: number; name: string; description: string | null; active: number; product_count: number }

export default function Categories() {
  const nav = useNavigate();
  const { me } = useSession();
  const canEdit = me.user.role !== "cashier";
  const { data, error, reload } = useApi<Category[]>("/categories");
  const [form, setForm] = useState<Category | "new" | null>(null);
  const toggle = async (c: Category) => {
    try { await api(`/categories/${c.id}`, { method: "PUT", body: { name: c.name, description: c.description, active: !c.active } }); toast(c.active ? "Pasife alındı" : "Aktife alındı"); reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <PageHeader title="Kategoriler" subtitle={data ? `${data.length} kategori` : ""} actions={canEdit && <button className="gold" onClick={() => setForm("new")}>+ Yeni kategori</button>} />
      <ErrorBox error={error} />
      <div className="card flush">
        {data?.length === 0 && <Empty>Henüz kategori yok.</Empty>}
        {!!data?.length && (
          <table>
            <thead><tr><th>Kategori</th><th>Açıklama</th><th className="num">Stoktaki ürün</th><th>Durum</th><th></th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td className="muted">{c.description}</td>
                  <td className="num">{c.product_count}</td>
                  <td>{c.active ? <Badge tone="good">Aktif</Badge> : <Badge>Pasif</Badge>}</td>
                  <td className="right" style={{ whiteSpace: "nowrap" }}>
                    <button className="small" onClick={() => nav(`/stok?cat=${c.id}`)}>Ürünleri gör</button>{" "}
                    {canEdit && <><button className="small" onClick={() => setForm(c)}>Düzenle</button>{" "}<button className="small ghost danger" onClick={() => toggle(c)}>{c.active ? "Pasife al" : "Aktife al"}</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {form && <CategoryForm initial={form === "new" ? null : form} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
    </>
  );
}

function CategoryForm({ initial, onClose, onSaved }: { initial: Category | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={initial ? "Kategoriyi düzenle" : "Yeni kategori"} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const body = { name, description: description || null };
        try {
          if (initial) await api(`/categories/${initial.id}`, { method: "PUT", body: { ...body, active: !!initial.active } });
          else await api("/categories", { body });
          toast("Kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <Field label="Kategori adı"><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoFocus placeholder="Bilezik" /></Field>
        <Field label="Açıklama"><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Altın bilezik ürünleri" /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}
