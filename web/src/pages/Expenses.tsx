import { useState } from "react";
import { api, date, METHOD_LABEL, tl, today, toKurus } from "../api";
import { useSession } from "../App";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, RangePicker, Stat, thisMonth, toast, useApi } from "../components/ui";

const CATEGORIES = ["Kira", "Maaş", "Elektrik", "Su", "Doğalgaz", "İnternet ve telefon", "Vergi ve SGK", "Muhasebe", "Ambalaj", "Kargo", "Reklam", "Yemek", "Bakım ve onarım", "Diğer"];

export default function Expenses() {
  const { me } = useSession();
  const [range, setRange] = useState(thisMonth);
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useApi(`/expenses?from=${range.from}&to=${range.to}`);
  const active = (data?.rows ?? []).filter((r: any) => r.status === "active");
  const total = active.reduce((a: number, r: any) => a + r.amount_try, 0);
  const cash = active.filter((r: any) => r.method === "cash").reduce((a: number, r: any) => a + r.amount_try, 0);
  const top = data?.byCategory[0];
  return (
    <>
      <PageHeader title="Giderler" subtitle="Kira, maaş, fatura ve diğer işletme giderleri" actions={<button className="gold" onClick={() => setAdding(true)}>+ Yeni gider</button>} />
      <div style={{ marginBottom: 14 }}><RangePicker value={range} onChange={setRange} /></div>
      <ErrorBox error={error} />
      {data && (
        <>
          <div className="grid g3" style={{ marginBottom: 14 }}>
            <Stat label="Toplam gider" value={tl(total)} hint={`${active.length} kayıt`} />
            <Stat label="Kasadan ödenen" value={tl(cash)} hint="nakit giderler" />
            <Stat label="En yüksek kalem" value={top?.category ?? "Yok"} hint={top ? tl(top.total_try) : "bu dönemde gider yok"} />
          </div>
          <div className="card flush">
            {data.rows.length === 0 ? <Empty>Bu dönemde gider yok.</Empty> : (
              <table>
                <thead><tr><th>Tarih</th><th>Tür</th><th>Açıklama</th><th>Ödeme</th><th>Kaydeden</th><th className="num">Tutar</th><th></th></tr></thead>
                <tbody>
                  {data.rows.map((r: any) => (
                    <tr key={r.id} className={r.status === "cancelled" ? "void" : ""}>
                      <td>{date(r.expense_date)}</td>
                      <td><b>{r.category}</b></td>
                      <td>{r.description}</td>
                      <td>{METHOD_LABEL[r.method]}</td>
                      <td className="muted">{r.user_name}</td>
                      <td className="num"><b>{tl(r.amount_try)}</b></td>
                      <td className="right">
                        {r.status === "cancelled" ? <Badge>İptal</Badge> : me.user.role !== "cashier" && (
                          <button className="small ghost danger" onClick={async () => {
                            if (!confirm(`${r.category} gideri (${tl(r.amount_try)}) iptal edilsin mi?`)) return;
                            try { await api(`/expenses/${r.id}/cancel`, { body: {} }); toast("Gider iptal edildi"); reload(); }
                            catch (e) { toast((e as Error).message, "bad"); }
                          }}>İptal et</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
      {adding && <ExpenseForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </>
  );
}

function ExpenseForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ category: "Kira", description: "", amount: "", method: "transfer", expense_date: today() });
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Yeni gider" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/expenses", { body: { category: f.category, description: f.description || null, amount_try: toKurus(f.amount), method: f.method, expense_date: f.expense_date } });
          toast("Gider kaydedildi"); onSaved();
        } catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="grid g2">
          <Field label="Gider türü"><select value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Tarih"><input type="date" value={f.expense_date} max={today()} onChange={set("expense_date")} required /></Field>
          <Field label="Tutar (TL)"><input value={f.amount} onChange={set("amount")} required placeholder="1.250,00" inputMode="decimal" /></Field>
          <Field label="Ödeme şekli" hint="Nakit seçilirse kasadan düşer"><select value={f.method} onChange={set("method")}><option value="transfer">Havale/EFT</option><option value="card">Kart</option><option value="cash">Nakit (kasadan)</option></select></Field>
        </div>
        <Field label="Açıklama"><input value={f.description} onChange={set("description")} /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}
