import { useState } from "react";
import { api, dateTime, tl, toKurus } from "../api";
import { useSession } from "../App";
import { Badge, Empty, ErrorBox, Field, Modal, PageHeader, RangePicker, Stat, thisMonth, toast, useApi } from "../components/ui";

const KIND: Record<string, string> = {
  sale: "Satış", ledger: "Cari", savings: "Birikim", voucher: "Alış", purchase: "Alış", expense: "Gider",
  opening: "Kasa açılışı", in: "Para girişi", out: "Para çıkışı", count: "Sayım farkı",
};

export default function Cash() {
  const { me } = useSession();
  const [range, setRange] = useState(thisMonth);
  const [modal, setModal] = useState<"move" | "count" | null>(null);
  const { data: d, error, reload } = useApi(`/cash?from=${range.from}&to=${range.to}`);
  const done = () => { setModal(null); reload(); };
  return (
    <>
      <PageHeader title="Kasa" subtitle="Nakit satış, alış, gider ve tahsilatlar kasaya kendiliğinden işlenir" actions={<>
        <button onClick={() => setModal("count")}>Gün sonu sayımı</button>
        {me.user.role !== "cashier" && <button className="gold" onClick={() => setModal("move")}>+ Para giriş / çıkış</button>}
      </>} />
      <div style={{ marginBottom: 14 }}><RangePicker value={range} onChange={setRange} /></div>
      <ErrorBox error={error} />
      {d && (
        <div className="stack">
          <div className="grid g4">
            <Stat label="Kasada şu an" value={tl(d.balance)} tone={d.balance < 0 ? "bad" : undefined} hint={d.balance < 0 ? "eksi bakiye: sayım yapın veya kasa açılışı girin" : "nakit"} />
            <Stat label="Dönem başı" value={tl(d.opening)} />
            <Stat label="Giren" value={tl(d.total_in)} tone="good" />
            <Stat label="Çıkan" value={tl(d.total_out)} tone="bad" hint={`dönem sonu ${tl(d.closing)}`} />
          </div>
          <div className="card flush">
            <div className="card-head"><h3>Kasa hareketleri</h3><span className="muted">{d.rows.length} hareket</span></div>
            {d.rows.length === 0 ? <Empty>Bu dönemde nakit hareketi yok.</Empty> : (
              <table>
                <thead><tr><th>Tarih</th><th>İşlem</th><th>Açıklama</th><th className="num">Giren</th><th className="num">Çıkan</th></tr></thead>
                <tbody>
                  {d.rows.map((r: any, i: number) => (
                    <tr key={i}>
                      <td className="muted">{dateTime(r.at)}</td>
                      <td><b>{KIND[r.kind]}</b></td>
                      <td>{r.label}</td>
                      <td className="num" style={{ color: "var(--good)" }}>{r.amount > 0 && tl(r.amount)}</td>
                      <td className="num" style={{ color: "var(--bad)" }}>{r.amount < 0 && tl(-r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {d.counts.length > 0 && (
            <div className="card flush">
              <div className="card-head"><h3>Son sayımlar</h3></div>
              <table>
                <thead><tr><th>Tarih</th><th>Sayan</th><th>Not</th><th className="num">Olması gereken</th><th className="num">Sayılan</th><th className="num">Fark</th></tr></thead>
                <tbody>
                  {d.counts.map((c: any) => {
                    const diff = c.counted_try - c.expected_try;
                    return (
                      <tr key={c.id}>
                        <td className="muted">{dateTime(c.created_at)}</td><td>{c.user_name}</td><td>{c.note}</td>
                        <td className="num">{tl(c.expected_try)}</td><td className="num">{tl(c.counted_try)}</td>
                        <td className="num">{diff === 0 ? <Badge tone="good">Tutuyor</Badge> : <Badge tone="bad">{diff > 0 ? "Fazla " : "Eksik "}{tl(Math.abs(diff))}</Badge>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {modal === "move" && <MoveForm onClose={() => setModal(null)} onSaved={done} />}
      {modal === "count" && d && <CountForm expected={d.balance} onClose={() => setModal(null)} onSaved={done} />}
    </>
  );
}

function MoveForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: "in", amount: "", note: "" });
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Para giriş / çıkış" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api("/cash/movements", { body: { kind: f.kind, amount_try: toKurus(f.amount), note: f.note || null } }); toast("Kaydedildi"); onSaved(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="alert info">Satış, gider ve tahsilatları buraya yazmayın; kendi sayfalarından kaydedince kasaya işlenir.</div>
        <div className="grid g2">
          <Field label="İşlem"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="in">Para girişi</option><option value="out">Para çıkışı (bankaya yatan vb.)</option><option value="opening">Kasa açılışı</option></select></Field>
          <Field label="Tutar (TL)"><input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required inputMode="decimal" /></Field>
        </div>
        <Field label="Açıklama"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <button className="primary">Kaydet</button>
      </form>
    </Modal>
  );
}

function CountForm({ expected, onClose, onSaved }: { expected: number; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const diff = toKurus(amount || "0") - expected;
  return (
    <Modal title="Gün sonu sayımı" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api("/cash/count", { body: { counted_try: toKurus(amount), note: note || null } }); toast("Sayım kaydedildi"); onSaved(); }
        catch (err) { setError((err as Error).message); }
      }}>
        <ErrorBox error={error} />
        <div className="row"><span>Kasada olması gereken</span><span className="spacer" /><b className="num">{tl(expected)}</b></div>
        <Field label="Saydığınız tutar (TL)"><input value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus inputMode="decimal" /></Field>
        {amount && (diff === 0 ? <div className="alert good">Kasa tutuyor.</div> : <div className="alert warn">{tl(Math.abs(diff))} {diff > 0 ? "fazla" : "eksik"}. Kaydederseniz kasa saydığınız tutara eşitlenir, fark kayıtta kalır.</div>)}
        <Field label="Not"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="primary">Sayımı kaydet</button>
      </form>
    </Modal>
  );
}
