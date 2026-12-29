import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, CHANNEL_LABEL, daysAgo, MARKETPLACES, monthsAgo, monthStart, today, yearStart } from "../api";
import { useSession } from "../App";

export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    if (!path) return;
    setLoading(true);
    api<T>(path)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(reload, [reload]);
  return { data, error, loading, reload, setData };
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="row gap wrap">{actions}</div>}
    </header>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "bad" | "warn" }) {
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ?? ""}`}>{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "bad" | "warn" | "gold" }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className={`modal ${wide ? "wide" : ""}`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([v, l]) => (
        <button key={v} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

let toastTimer: number | undefined;
export function toast(msg: string, tone: "good" | "bad" = "good") {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast show ${tone}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove("show"), 3200);
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="alert bad">{error}</div>;
}

export interface Range { from: string; to: string }
export const thisMonth = (): Range => ({ from: monthStart(), to: today() });

export const lastDays = (n: number): Range => ({ from: daysAgo(n - 1), to: today() });

/** Özet bölümlerinin sağ üstündeki dönem seçimi; tarih kutuları yalnızca "Tarih gir" seçilince açılır */
export function PeriodPicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const [custom, setCustom] = useState(false);
  const presets: [string, string][] = [[today(), "Bugün"], [daysAgo(6), "7 Gün"], [daysAgo(29), "30 Gün"], [monthsAgo(3), "3 Ay"], [monthsAgo(6), "6 Ay"], ["custom", "Tarih Gir"]];
  return (
    <div className="row gap wrap">
      {custom && <>
        <input type="date" aria-label="Başlangıç" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} style={{ width: 145 }} />
        <input type="date" aria-label="Bitiş" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} style={{ width: 145 }} />
      </>}
      <Segmented value={custom ? "custom" : value.from} options={presets} onChange={(v) => { setCustom(v === "custom"); if (v !== "custom") onChange({ from: v, to: today() }); }} />
    </div>
  );
}

/** Tümü / Mağaza / pazaryerleri sekmeleri. Kapalı modülün sekmesi çıkmaz; tek kanal kalırsa sekmeye gerek yoktur. */
export function ChannelTabs({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { me } = useSession();
  if (!me.modules.marketplace) return null;
  const options: [string, string][] = [["", "Tümü"], ...(me.modules.retail ? ([["store", CHANNEL_LABEL.store]] as [string, string][]) : []), ...Object.entries(MARKETPLACES)];
  return <div style={{ marginBottom: 14, maxWidth: "100%", overflowX: "auto" }}><Segmented value={value} options={options} onChange={onChange} /></div>;
}

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const presets: [string, string][] = [["Bugün", today()], ["7 gün", daysAgo(6)], ["30 gün", daysAgo(29)], ["Bu ay", monthStart()], ["Bu yıl", yearStart()]];
  return (
    <div className="row gap wrap">
      <div className="segmented">
        {presets.map(([label, from]) => (
          <button key={label} className={value.from === from && value.to === today() ? "on" : ""} onClick={() => onChange({ from, to: today() })}>{label}</button>
        ))}
      </div>
      <input type="date" aria-label="Başlangıç" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} style={{ width: 150 }} />
      <input type="date" aria-label="Bitiş" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} style={{ width: 150 }} />
    </div>
  );
}
