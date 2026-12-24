import { useState } from "react";
import { api, gr, has } from "../api";
import { Empty, ErrorBox, Field, Modal, PageHeader, toast, useApi } from "../components/ui";

interface Category { id: number; name: string }
interface CategoryStock { name: string; count: number; weight_mg: number; has_mg: number }

export default function Categories() {
  const { data: categories, error, reload } = useApi<Category[]>("/categories");
  const { data: summary } = useApi<{ byCategory: CategoryStock[] }>("/products/summary");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Kategoriler"
        subtitle={categories ? `${categories.length} kategori` : ""}
        actions={<button className="primary" onClick={() => setAdding(true)}>+ Yeni kategori</button>}
      />
      <ErrorBox error={error} />
      <div className="card flush">
        {categories?.length === 0 && <Empty>Henüz kategori yok.</Empty>}
        {!!categories?.length && (
          <table>
            <thead><tr><th>Kategori</th><th className="num">Stoktaki ürün</th><th className="num">Gram</th><th className="num">Has</th></tr></thead>
            <tbody>
              {categories.map((c) => {
                const s = summary?.byCategory.find((x) => x.name === c.name);
                return (
                  <tr key={c.id}>
                    <td><b>{c.name}</b></td>
                    <td className="num">{s?.count ?? 0}</td>
                    <td className="num">{gr(s?.weight_mg)}</td>
                    <td className="num">{has(s?.has_mg)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {adding && <CategoryForm existing={categories ?? []} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </>
  );
}

function CategoryForm({ existing, onClose, onSaved }: { existing: Category[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Yeni kategori" onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          // Sunucu adları büyük harfle saklar; aynı ad ikinci kez eklenemez.
          if (existing.some((c) => c.name === name.trim().toLocaleUpperCase("tr-TR"))) return setError("Bu kategori zaten var.");
          try {
            await api("/categories", { body: { name: name.trim() } });
            toast("Kategori eklendi");
            onSaved();
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <ErrorBox error={error} />
        <Field label="Kategori adı"><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoFocus placeholder="Bilezik" /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}
