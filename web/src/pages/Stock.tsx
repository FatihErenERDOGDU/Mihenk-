import { useState } from "react";
import { api, date, gr, has, tl } from "../api";
import { useSession } from "../App";
import Barcode from "../components/Barcode";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, Stat, toast, useApi } from "../components/ui";

type Tab = "list" | "idle" | "categories";

export default function Stock() {
  const { me, rates } = useSession();
  const [tab, setTab] = useState<Tab>("list");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState<any | null>(null);
  const { data: summary, reload: reloadSummary } = useApi("/products/summary");
  const { data: categories } = useApi<any[]>("/categories");
  const path = tab === "idle" ? `/products?idle_days=60` : `/products?q=${encodeURIComponent(q)}${cat ? `&category_id=${cat}` : ""}`;
  const { data: products, reload } = useApi<any[]>(path);
  const canEdit = me.user.role !== "cashier";
  const t = summary?.totals;

  return (
    <>
      <PageHeader
        title="Ürünler"
        subtitle="Stok, gram, has maliyeti ve etiketler"
        actions={
          <>
            <Segmented<Tab> value={tab} onChange={setTab} options={[["list", "Liste"], ["idle", "Hareketsiz (60+ gün)"], ["categories", "Kategori dağılımı"]]} />
            {canEdit && <button className="primary" onClick={() => setAdding(true)}>+ Ürün ekle</button>}
          </>
        }
      />
      {t && (
        <div className="grid g4" style={{ marginBottom: 16 }}>
          <Stat label="Ürün" value={t.count} hint={`${t.kinds} çeşit`} />
          <Stat label="Gram" value={gr(t.weight_mg)} />
          <Stat label="Maliyet" value={has(t.cost_has_mg)} />
          <Stat label="Hurda havuzu" value={has(summary.scrap.has_mg)} hint={`${gr(summary.scrap.weight_mg)} eritilecek`} />
        </div>
      )}

      {tab === "categories" ? (
        <div className="card flush">
          <table>
            <thead><tr><th>Kategori</th><th className="num">Ürün</th><th className="num">Gram</th><th className="num">Has</th><th className="num">Güncel değer</th></tr></thead>
            <tbody>
              {summary?.byCategory.map((c: any) => {
                const hasRate = rates.find((r) => r.code === "HAS");
                return (
                  <tr key={c.name}>
                    <td><b>{c.name}</b></td>
                    <td className="num">{c.count}</td>
                    <td className="num">{gr(c.weight_mg)}</td>
                    <td className="num">{has(c.has_mg)}</td>
                    <td className="num">{hasRate ? tl((c.has_mg * hasRate.sell) / 1000) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card flush">
          {tab === "list" && (
            <div className="row gap" style={{ padding: 14, borderBottom: "1px solid var(--line)" }}>
              <input placeholder="Ad veya barkod ara" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
              <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ maxWidth: 200 }}>
                <option value="">Tüm kategoriler</option>
                {categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          {tab === "idle" && <div className="alert info" style={{ margin: 14 }}>60 günden uzun süredir satılmayan ürünler. Vitrine öne çıkarmayı, kampanyayı veya eritmeyi düşünün.</div>}
          {products?.length === 0 && <Empty>Ürün bulunamadı.</Empty>}
          {!!products?.length && (
            <table>
              <thead><tr><th>Barkod</th><th>Ürün</th><th>Kategori</th><th className="num">Gram</th><th className="num">Ayar</th><th className="num">İşçilik</th><th className="num">Maliyet</th><th className="num">Satış fiyatı</th><th>Giriş</th><th></th></tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">{p.barcode}</td>
                    <td><b>{p.name}</b>{p.pricing === "piece" && <> <Badge tone="gold">adet</Badge></>}</td>
                    <td>{p.category}</td>
                    <td className="num">{gr(p.weight_mg)}</td>
                    <td className="num">{p.milyem}</td>
                    <td className="num">{p.labor_milyem ? `${p.labor_milyem} ‰` : "—"}</td>
                    <td className="num">{has(p.cost_has_mg)}</td>
                    <td className="num"><b>{tl(p.price_try)}</b></td>
                    <td className="muted">{date(p.created_at)}</td>
                    <td className="right" style={{ whiteSpace: "nowrap" }}>
                      <button className="small" onClick={() => setLabel(p)}>Etiket</button>{" "}
                      {canEdit && (
                        <button className="small ghost danger" onClick={async () => {
                          if (!confirm(`${p.name} hurdaya ayrılsın mı?`)) return;
                          await api(`/products/${p.id}`, { method: "DELETE" });
                          toast("Hurdaya ayrıldı");
                          reload(); reloadSummary();
                        }}>Hurda</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {adding && <ProductForm categories={categories ?? []} onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); reload(); reloadSummary(); setLabel(p); }} />}
      {label && (
        <Modal title="Ürün etiketi" onClose={() => setLabel(null)}>
          <div id="label" style={{ border: "1px dashed var(--line)", borderRadius: 10, padding: 14, display: "inline-block" }}>
            <b>{label.name}</b>
            <div className="mono">{gr(label.weight_mg)} · {label.milyem}</div>
            <Barcode code={label.barcode} />
          </div>
          <div className="row gap" style={{ marginTop: 14 }}>
            <button className="primary" onClick={() => window.print()}>Yazdır</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function ProductForm({ categories, onClose, onSaved }: { categories: any[]; onClose: () => void; onSaved: (p: any) => void }) {
  const { rates } = useSession();
  const [f, setF] = useState({ name: "", category_id: "", pricing: "gram", rate_code: "", milyem: "916", weight: "", labor: "30", cost: "", count: "1" });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const weight_mg = Math.round(parseFloat(f.weight.replace(",", ".")) * 1000) || 0;
  const defaultCost = Math.round((weight_mg * Number(f.milyem)) / 1000);
  return (
    <Modal title="Ürün ekle" onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            let last: any = null;
            for (let i = 0; i < Math.max(1, Number(f.count)); i++) {
              const r = await api("/products", {
                body: {
                  name: f.name,
                  category_id: f.category_id ? Number(f.category_id) : null,
                  pricing: f.pricing,
                  rate_code: f.pricing === "piece" ? f.rate_code : null,
                  milyem: Number(f.milyem),
                  weight_mg,
                  labor_milyem: f.pricing === "gram" ? Number(f.labor) : 0,
                  cost_has_mg: f.cost ? Math.round(parseFloat(f.cost.replace(",", ".")) * 1000) : defaultCost,
                },
              });
              last = { ...r, name: f.name, weight_mg, milyem: Number(f.milyem) };
            }
            toast(`${f.count} ürün eklendi`);
            onSaved(last);
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <ErrorBox error={error} />
        <Field label="Ürün adı"><input value={f.name} onChange={set("name")} required placeholder="22 Ayar Burma Bilezik" /></Field>
        <div className="grid g2">
          <Field label="Kategori">
            <select value={f.category_id} onChange={set("category_id")}>
              <option value="">Seçin</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Fiyatlama">
            <select value={f.pricing} onChange={set("pricing")}>
              <option value="gram">Gram + işçilik</option>
              <option value="piece">Adet (çeyrek, yarım…)</option>
            </select>
          </Field>
        </div>
        {f.pricing === "piece" && (
          <Field label="Kur">
            <select value={f.rate_code} onChange={set("rate_code")} required>
              <option value="">Seçin</option>
              {rates.filter((r) => r.unit === "piece").map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
          </Field>
        )}
        <div className="grid g3">
          <Field label="Gram"><input value={f.weight} onChange={set("weight")} required placeholder="15,20" /></Field>
          <Field label="Ayar (milyem)">
            <select value={f.milyem} onChange={set("milyem")}>
              <option value="995">24 ayar (995)</option>
              <option value="916">22 ayar (916)</option>
              <option value="750">18 ayar (750)</option>
              <option value="585">14 ayar (585)</option>
              <option value="333">8 ayar (333)</option>
            </select>
          </Field>
          {f.pricing === "gram" && <Field label="Satış işçiliği (‰)" hint="Has'a eklenen milyem"><input value={f.labor} onChange={set("labor")} /></Field>}
        </div>
        <div className="grid g2">
          <Field label="Maliyet (has gram)" hint={`Boşsa ${(defaultCost / 1000).toLocaleString("tr-TR")} has`}><input value={f.cost} onChange={set("cost")} /></Field>
          <Field label="Adet" hint="Aynı üründen kaç tane, her birine ayrı barkod"><input type="number" min="1" max="100" value={f.count} onChange={set("count")} /></Field>
        </div>
        <button className="primary">Kaydet ve etiket bas</button>
      </form>
    </Modal>
  );
}
