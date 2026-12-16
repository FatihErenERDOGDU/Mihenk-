import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, auth } from "../api";
import { ErrorBox, Field } from "../components/ui";

export default function Login() {
  const nav = useNavigate();
  const [email, setEmail] = useState("demo@mihenk.app");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <div className="login-art">
        <div className="row gap">
          <svg width="26" height="26" viewBox="0 0 16 16"><path d="M2 13 8 2l6 11z" fill="#c9a34e" /></svg>
          <span style={{ fontFamily: "var(--serif)", fontSize: 24 }}>Mihenk</span>
        </div>
        <div>
          <h1>Tezgâhta en hızlı, <em>mevzuata</em> en uyumlu kuyumcu yazılımı.</h1>
          <p style={{ color: "#aab0b8", maxWidth: 460, lineHeight: 1.6, marginTop: 18 }}>
            Barkodla 3 dokunuşta satış, has bazlı cari ve emanet, gider pusulası, MASAK kontrolleri,
            tamir takibi, altın birikimi ve canlı kurlar tek ekranda.
          </p>
        </div>
        <small style={{ color: "#6f757d" }}>© 2026 Mihenk</small>
      </div>
      <div className="login-form">
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const r = await api<{ token: string }>("/auth/login", { body: { email, password } });
              auth.set(r.token);
              nav("/");
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div>
            <h1>Giriş yap</h1>
            <p className="muted">Mağaza panelinize erişin.</p>
          </div>
          <ErrorBox error={error} />
          <Field label="E-posta">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
          </Field>
          <Field label="Şifre">
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </Field>
          <button className="primary big" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>
            {busy ? "Giriş yapılıyor…" : "Giriş yap"}
          </button>
          <div className="alert info">Demo hesap: demo@mihenk.app / demo1234</div>
        </form>
      </div>
    </div>
  );
}
