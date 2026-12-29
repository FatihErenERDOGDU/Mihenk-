import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, date, gr, has, MARKETPLACES, tl, today, toMg } from "../api";
import { useSession } from "../App";
import { KaratFields, karatOf } from "../components/Gold";
import Barcode from "../components/Barcode";
import { downloadCsv, parseCsv } from "../csv";
import { Badge, ChannelTabs, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, Stat, toast, useApi } from "../components/ui";

type Tab = "list" | "idle" | "categories";

const STATES: Record<string, [label: string, query: string]> = {
  active: ["Aktif", "&active=1"], passive: ["Pasif", "&active=0"], sold: ["Satılan", "&status=sold"], scrap: ["Hurda", "&status=scrap"], all: ["Tüm durumlar", "&status=all"],
};

/** Görseli kayıt şişmesin diye tarayıcıda en çok 240 px'e küçültür */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}

export default function Stock() {
  const { me, rates } = useSession();
  const [tab, setTab] = useState<Tab>("list");
  const [q, setQ] = useState("");
  const [params] = useSearchParams();
  const [cat, setCat] = useState(params.get("cat") ?? "");
  const [state, setState] = useState("active");
  const [channel, setChannel] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [target, setTarget] = useState("trendyol");
  const [form, setForm] = useState<any | null>(null);
  const [csv, setCsv] = useState(false);
  const [label, setLabel] = useState<any | null>(null);
  const { data: summary, reload: reloadSummary } = useApi("/products/summary");
  const { data: categories } = useApi<any[]>("/categories");
  const path = tab === "idle" ? `/products?idle_days=60` : `/products?q=${encodeURIComponent(q)}${cat ? `&category_id=${cat}` : ""}${STATES[state][1]}${channel ? `&channel=${channel}` : ""}`;
  const { data: products, reload } = useApi<any[]>(path);
  const canEdit = me.user.role !== "cashier";
  const listing = canEdit && me.modules.marketplace && tab === "list";
  const list = async (listed: boolean) => {
    try {
      await api("/products/listings", { body: { ids: picked, marketplace: target, listed } });
      toast(`${picked.length} ürün ${MARKETPLACES[target]} ${listed ? "listesine eklendi" : "listesinden çıkarıldı"}`);
      setPicked([]); reload();
    } catch (e) { toast((e as Error).message, "bad"); }
  };
  const t = summary?.totals;

  return (
    <>
      <PageHeader
        title="Ürünler"
        subtitle="Stok, gram, has maliyeti ve etiketler"
        actions={
          <>
            <Segmented<Tab> value={tab} onChange={setTab} options={[["list", "Liste"], ["idle", "Hareketsiz (60+ gün)"], ["categories", "Kategori dağılımı"]]} />
            {canEdit && <button onClick={() => setCsv(true)}>Excel / CSV</button>}
            {canEdit && <button className="gold" onClick={() => setForm({})}>+ Yeni ürün</button>}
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

      {tab === "list" && <ChannelTabs value={channel} onChange={(c) => { setChannel(c); setPicked([]); }} />}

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
        <div className="card flush" style={{ overflowX: "auto" }}>
          {tab === "list" && (
            <div className="row gap" style={{ padding: 14, borderBottom: "1px solid var(--line)" }}>
              <input placeholder="Ürün adı, SKU, barkod veya marka ara" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
              <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ maxWidth: 200 }}>
                <option value="">Tüm kategoriler</option>
                {categories?.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
              </select>
              <select value={state} onChange={(e) => setState(e.target.value)} style={{ maxWidth: 160 }} aria-label="Durum">
                {Object.entries(STATES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <span className="spacer" />
              <span className="muted">{products?.length ?? 0} ürün</span>
            </div>
          )}
          {listing && picked.length > 0 && (
            <div className="row gap wrap" style={{ padding: 14, borderBottom: "1px solid var(--line)" }}>
              <b>{picked.length} ürün seçili</b>
              <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: 160 }} aria-label="Pazaryeri">{Object.entries(MARKETPLACES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <button className="small primary" onClick={() => list(true)}>Bu pazaryerine ekle</button>
              <button className="small" onClick={() => list(false)}>Bu pazaryerinden çıkar</button>
              <button className="small ghost" onClick={() => setPicked([])}>Seçimi kaldır</button>
            </div>
          )}
          {tab === "idle" && <div className="alert info" style={{ margin: 14 }}>60 günden uzun süredir satılmayan ürünler. Vitrine öne çıkarmayı, kampanyayı veya eritmeyi düşünün.</div>}
          {products?.length === 0 && <Empty>Ürün bulunamadı.</Empty>}
          {!!products?.length && (
            <table>
              <thead><tr>{listing && <th><input type="checkbox" aria-label="Hepsini seç" checked={picked.length === products.length} onChange={(e) => setPicked(e.target.checked ? products.map((p) => p.id) : [])} /></th>}<th>Görsel</th><th>Ürün</th><th>Kategori</th><th className="num">Gram</th><th className="num">Ayar</th><th className="num">İşçilik</th><th className="num">Maliyet</th><th className="num">Satış fiyatı</th><th>Durum</th><th></th></tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    {listing && <td><input type="checkbox" aria-label={`${p.name} seç`} checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /></td>}
                    <td><div className="thumb">{p.image ? <img src={p.image} alt="" /> : "◇"}</div></td>
                    <td style={{ minWidth: 125 }}><b>{p.name}</b>{p.pricing === "piece" && <> <Badge tone="gold">adet</Badge></>}<div className="muted mono">{p.barcode}{p.sku && ` · ${p.sku}`}</div><div className="muted">{[p.brand, `giriş ${date(p.created_at)}`].filter(Boolean).join(" · ")}</div>{me.modules.marketplace && p.listings && <div style={{ marginTop: 4 }}>{p.listings.split(",").map((m: string) => <Badge key={m}>{MARKETPLACES[m]}</Badge>)}</div>}</td>
                    <td>{p.category}</td>
                    <td className="num">{gr(p.weight_mg)}</td>
                    <td className="num">{p.milyem}</td>
                    <td className="num">{p.labor_milyem ? `${p.labor_milyem} ‰` : "—"}</td>
                    <td className="num">{has(p.cost_has_mg)}</td>
                    <td className="num"><b>{tl(p.price_try)}</b></td>
                    <td>{p.status === "sold" ? <Badge tone="gold">Satıldı</Badge> : p.status === "scrap" ? <Badge>Hurda</Badge> : p.active ? <Badge tone="good">Aktif</Badge> : <Badge tone="warn">Pasif</Badge>}</td>
                    <td className="right" style={{ whiteSpace: "nowrap" }}>
                      <button className="small" onClick={() => setLabel(p)}>Etiket</button>{" "}
                      {canEdit && p.status === "in_stock" && <>
                        <button className="small" onClick={() => setForm(p)}>Düzenle</button>{" "}
                        <button className="small ghost" onClick={async () => {
                          try { await api(`/products/${p.id}`, { method: "PUT", body: { active: !p.active } }); toast(p.active ? "Pasife alındı, satışta çıkmaz" : "Aktife alındı"); reload(); }
                          catch (e) { toast((e as Error).message, "bad"); }
                        }}>{p.active ? "Pasife al" : "Aktife al"}</button>
                        <button className="small ghost danger" onClick={async () => {
                          if (!confirm(`${p.name} hurdaya ayrılsın mı?`)) return;
                          await api(`/products/${p.id}`, { method: "DELETE" });
                          toast("Hurdaya ayrıldı");
                          reload(); reloadSummary();
                        }}>Hurda</button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {form && <ProductForm initial={form.id ? form : null} categories={(categories ?? []).filter((c) => c.active || c.id === form.category_id)} onClose={() => setForm(null)} onSaved={(p) => { setForm(null); reload(); reloadSummary(); if (p) setLabel(p); }} />}
      {csv && <CsvModal onClose={() => setCsv(false)} onImported={() => { setCsv(false); reload(); reloadSummary(); }} />}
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

const num = (mg: number) => String(mg / 1000).replace(".", ",");

function ProductForm({ initial, categories, onClose, onSaved }: { initial: any | null; categories: any[]; onClose: () => void; onSaved: (p: any) => void }) {
  const { me, rates } = useSession();
  const [f, setF] = useState({
    name: initial?.name ?? "", category_id: String(initial?.category_id ?? ""), pricing: initial?.pricing ?? "gram", rate_code: initial?.rate_code ?? "", milyem: String(initial?.milyem ?? 916),
    weight: initial ? num(initial.weight_mg) : "", labor: initial ? String(initial.labor_milyem) : null as string | null, cost: initial ? num(initial.cost_has_mg) : "", count: "1",
    sku: initial?.sku ?? "", brand: initial?.brand ?? "", image: (initial?.image ?? null) as string | null,
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const weight_mg = Math.round(parseFloat(f.weight.replace(",", ".")) * 1000) || 0;
  // İşçilik elle yazılmadıysa ayarın sabit işçiliği gelir
  const labor = f.labor ?? String(me.labor[karatOf(Number(f.milyem))]);
  const pickCategory = (id: string) => {
    const c = categories.find((x) => String(x.id) === id);
    setF({ ...f, category_id: id, ...(c?.milyem ? { milyem: String(c.milyem) } : {}), ...(c?.labor_milyem != null ? { labor: String(c.labor_milyem) } : {}) });
  };
  const defaultCost = Math.round((weight_mg * Number(f.milyem)) / 1000);
  return (
    <Modal title={initial ? "Ürünü düzenle" : "Yeni ürün"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const body = {
              name: f.name,
              category_id: f.category_id ? Number(f.category_id) : null,
              pricing: f.pricing,
              rate_code: f.pricing === "piece" ? f.rate_code : null,
              milyem: Number(f.milyem),
              weight_mg,
              labor_milyem: f.pricing === "gram" ? Number(labor) : 0,
              cost_has_mg: f.cost ? toMg(f.cost) : defaultCost,
              sku: f.sku || null,
              brand: f.brand || null,
              image: f.image,
            };
            if (initial) {
              await api(`/products/${initial.id}`, { method: "PUT", body });
              toast("Ürün güncellendi");
              return onSaved(null);
            }
            let last: any = null;
            for (let i = 0; i < Math.max(1, Number(f.count)); i++) {
              const r = await api("/products", { body });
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
            <select value={f.category_id} onChange={(e) => pickCategory(e.target.value)}>
              <option value="">Seçin</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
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
        <div className="grid g4">
          <Field label="Gram"><input value={f.weight} onChange={set("weight")} required placeholder="15,20" /></Field>
          <KaratFields milyem={Number(f.milyem)} onChange={(m) => setF({ ...f, milyem: String(m) })} />
          {f.pricing === "gram" && <Field label="Satış işçiliği (‰)"><input value={labor} onChange={set("labor")} /></Field>}
        </div>
        <div className="grid g2">
          <Field label="Maliyet (has gram)" hint={`Boşsa ${(defaultCost / 1000).toLocaleString("tr-TR")} has`}><input value={f.cost} onChange={set("cost")} /></Field>
          {!initial && <Field label="Adet" hint="Aynı üründen kaç tane, her birine ayrı barkod"><input type="number" min="1" max="100" value={f.count} onChange={set("count")} /></Field>}
          <Field label="SKU"><input value={f.sku} onChange={set("sku")} /></Field>
          <Field label="Marka"><input value={f.brand} onChange={set("brand")} /></Field>
        </div>
        <div className="row gap">
          <div className="thumb big">{f.image ? <img src={f.image} alt="" /> : "◇"}</div>
          <Field label="Görsel"><input type="file" accept="image/*" onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try { const image = await shrink(file); setF((x) => ({ ...x, image })); setError(null); } catch { setError("Görsel açılamadı. JPG veya PNG deneyin."); }
          }} /></Field>
          {f.image && <button type="button" className="small ghost danger" onClick={() => setF({ ...f, image: null })}>Görseli kaldır</button>}
        </div>
        <button className="primary">{initial ? "Kaydet" : "Kaydet ve etiket bas"}</button>
      </form>
    </Modal>
  );
}

const COLUMNS = ["Ürün adı", "Kategori", "Ayar (milyem)", "Gram", "Satış işçiliği (‰)", "Maliyet (has gram)", "Barkod", "SKU", "Marka"];
const AYAR: Record<number, number> = { 24: 995, 22: 916, 18: 750, 14: 585, 8: 333 };

function CsvModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function read(file: File) {
    setRows(null);
    setError(null);
    if (/\.xlsx?$/i.test(file.name)) return setError("Excel dosyasını önce \"CSV UTF-8\" olarak farklı kaydedin, sonra o dosyayı seçin.");
    const [head, ...body] = parseCsv(await file.text());
    const at = COLUMNS.map((c) => (head ?? []).findIndex((h) => h.toLocaleLowerCase("tr-TR") === c.toLocaleLowerCase("tr-TR")));
    const missing = [0, 2, 3].filter((i) => at[i] < 0).map((i) => COLUMNS[i]);
    if (missing.length) return setError(`Dosyada şu sütunlar yok: ${missing.join(", ")}. Boş şablonu indirip kullanın.`);
    const parsed = body.map((r) => {
      const v = (i: number) => (at[i] < 0 ? "" : (r[at[i]] ?? "").replace(/^'/, ""));
      const milyem = Number(v(2).replace(",", "."));
      return { name: v(0), category: v(1) || undefined, milyem: AYAR[milyem] ?? milyem, weight_mg: toMg(v(3)), labor_milyem: Number(v(4) || 0), cost_has_mg: v(5) ? toMg(v(5)) : undefined, barcode: v(6) || undefined, sku: v(7) || undefined, brand: v(8) || undefined };
    });
    const bad = parsed.findIndex((p) => p.name.length < 2 || !Number.isInteger(p.milyem) || p.milyem < 1 || p.milyem > 1000 || p.weight_mg <= 0 || !Number.isInteger(p.labor_milyem));
    if (bad >= 0) return setError(`${bad + 2}. satırda ürün adı, ayar, gram veya işçilik hatalı.`);
    if (!parsed.length) return setError("Dosyada ürün yok.");
    setRows(parsed);
  }

  return (
    <Modal title="Excel / CSV aktarımı" onClose={onClose}>
      <div className="stack">
        <ErrorBox error={error} />
        <h3>Dışa aktar</h3>
        <button onClick={async () => {
          const list = await api<any[]>("/products?limit=5000");
          downloadCsv(`urunler-${today()}.csv`, COLUMNS, list.map((p) => [p.name, p.category, p.milyem, num(p.weight_mg), p.labor_milyem, num(p.cost_has_mg), p.barcode, p.sku, p.brand]));
        }}>Stoktaki ürünleri indir</button>
        <h3>İçe aktar</h3>
        <div className="muted">Her satır ayrı bir ürün olarak stoğa girer. Barkodu boş bırakırsanız yeni barkod verilir. <button type="button" className="small" onClick={() => downloadCsv("urun-sablonu.csv", COLUMNS, [["22 Ayar Burma Bilezik", "Bilezik", 916, "15,20", 30, "", "", "BRM-01", ""]])}>Boş şablonu indir</button></div>
        <input type="file" accept=".csv,.txt,.xls,.xlsx" aria-label="CSV dosyası" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
        {rows && <>
          <div className="alert good">{rows.length} ürün okundu: {rows.slice(0, 3).map((r) => r.name).join(", ")}{rows.length > 3 && "…"}</div>
          <button className="primary" onClick={async () => {
            try { const r = await api("/products/import", { body: { rows } }); toast(`${r.count} ürün eklendi`); onImported(); }
            catch (e) { setError((e as Error).message); }
          }}>{rows.length} ürünü stoğa ekle</button>
        </>}
      </div>
    </Modal>
  );
}
