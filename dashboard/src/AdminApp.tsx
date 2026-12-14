import React, { useEffect, useState } from "react";
import { Activity, Cloud, CreditCard, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { StudioLoader } from "./components/StudioLoader";
import { PortalPage } from "./pages/PortalPage";
import type { AuthMeResponse } from "./types/saas";
import { notifyToast } from "./components/ToastViewport";

export const App: React.FC = () => {
  const [auth, setAuth] = useState<AuthMeResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [activeSection, setActiveSection] = useState(() => window.location.hash.slice(1) || "overview");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => { if (error) notifyToast(error, "error"); }, [error]);
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me", { credentials: "include" }).then(async (response) => {
      const result = await response.json() as AuthMeResponse;
      if (alive) setAuth(result);
    }).catch(() => { if (alive) setError("Could not reach MyYTStudio. Check the API and try again."); });
    return () => { alive = false; };
  }, [stamp]);
  useEffect(() => {
    const sync = () => setActiveSection(window.location.hash.slice(1) || "overview");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  if (!auth) return error ? <main className="admin-gate"><section><h1>Control Center unavailable</h1><p>{error}</p><button onClick={() => { setError(""); setStamp((value) => value + 1); }}>Retry</button></section></main> : <StudioLoader label="Verifying company administrator…" />;
  if (!auth.authenticated) return <main className="admin-login-page"><form className="admin-login-card" onSubmit={async (event) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/login", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Sign-in failed.");
      const meResponse = await fetch("/api/auth/me", { credentials: "include" });
      const me = await meResponse.json() as AuthMeResponse;
      if (!meResponse.ok || !me.authenticated) throw new Error("Signed in, but the admin session cookie was not accepted. Check HTTPS and cookie domain settings.");
      setAuth(me);
    } catch (loginError) { setError(loginError instanceof Error ? loginError.message : "Could not sign in."); }
    finally { setBusy(false); }
  }}>
    <div className="admin-login-mark">MY</div><span className="admin-login-kicker">MY YT STUDIO · COMPANY CONTROL</span><h1>Administrator sign in</h1><p>Sign in with the owner account configured for this platform.</p>
    {error ? <div className="admin-login-error" role="alert">{error}</div> : null}
    <label>Email address<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
    <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
    <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in to admin"}</button>
    {auth.oauthConfigured ? <a className="admin-google-login" href={`/api/auth/google/start?redirect=1&returnTo=${encodeURIComponent(`${window.location.origin}/admin`)}`}>Continue with Google</a> : null}
    <small>Access is restricted to the configured platform owner.</small>
  </form></main>;
  if (!auth.platformOwner) return <main className="admin-gate"><section><ShieldCheck size={32}/><h1>Owner access required</h1><p>This separate company control center is restricted to the configured platform owner account.</p><a href="/app">Return to MyYTStudio</a></section></main>;
  return <div className="admin-app">
    <aside className="admin-rail"><div className="admin-brand"><span>MY</span><div><b>MyYTStudio</b><small>Company control center</small></div></div><nav><a className={activeSection === "overview" ? "active" : ""} href="#overview"><Activity size={17}/>Overview</a><a className={activeSection === "database" ? "active" : ""} href="#database"><Users size={17}/>Users & workspaces</a><a className={activeSection === "infrastructure" ? "active" : ""} href="#infrastructure"><Cloud size={17}/>Infrastructure</a><a className={activeSection === "billing" ? "active" : ""} href="#billing"><CreditCard size={17}/>Billing & usage</a></nav><div className="admin-rail-footer">Owner authenticated<br/><small>{auth.user.email}</small></div></aside>
    <main className="admin-main"><header className="admin-page-header"><div><small>MY YT STUDIO <span>/</span> CONTROL PLANE</small><h1>{activeSection === "database" ? "Users & workspaces" : activeSection === "infrastructure" ? "Infrastructure" : activeSection === "billing" ? "Billing & usage" : "Overview"}</h1></div><button disabled={busy} onClick={() => { setBusy(true); setStamp((value) => value + 1); setTimeout(() => setBusy(false), 500); }}><RefreshCw size={16}/>Refresh</button></header>
      <div className="admin-notice"><ShieldCheck size={17}/> Owner-only console · customer workspace data remains tenant-isolated.</div>
      <PortalPage adminMode refreshKey={stamp} authenticated appDomain={auth.appDomain} systemHealthy={true} onNavigate={(path) => { window.location.href = path; }}/>
      <footer>MyYTStudio Control Center · <a href="/app">Open creator workspace</a></footer>
    </main>
  </div>;
};
