import React, { useState } from "react";
import { Lock, Mail } from "lucide-react";
import { BrandLogo } from "../BrandLogo";

type AuthPageProps = {
  oauthConfigured: boolean;
  onNavigate: (path: string) => void;
  onAuthSuccess: () => Promise<void>;
};

export const AuthPage: React.FC<AuthPageProps> = ({
  oauthConfigured,
  onNavigate,
  onAuthSuccess,
}) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function startGoogleOAuth() {
    const returnTo = `${window.location.origin}/dashboard`;
    window.location.href = `/api/auth/google/start?redirect=1&returnTo=${encodeURIComponent(returnTo)}`;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || "Authentication failed. Please verify your details.");
        return;
      }
      await onAuthSuccess();
      onNavigate("/dashboard");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="vms-auth-shell">
      <div className="vms-auth-glow vms-auth-glow-a" aria-hidden="true" />
      <div className="vms-auth-glow vms-auth-glow-b" aria-hidden="true" />

      <div className="vms-auth-topbar">
        <span className="personal-auth-label">PERSONAL YOUTUBE STUDIO</span>
      </div>

      <main className="vms-auth-card" aria-labelledby="auth-heading">
        <BrandLogo size={38} animate showWordmark subtitle="Private publishing workspace" />

        <h1 id="auth-heading" className="vms-auth-title">Sign in to your YouTube Studio</h1>
        <p className="vms-auth-sub">Manage your connected channels, video uploads, and publishing calendar.</p>

        <button
          type="button"
          className="vms-btn vms-btn-google"
          onClick={startGoogleOAuth}
          disabled={!oauthConfigured}
        >
          <span>Continue with Google</span>
        </button>

        {!oauthConfigured ? (
          <p className="vms-auth-hint">
            Google Sign-In is not configured on this server yet — email access is active below.
          </p>
        ) : null}

        <div className="vms-divider">
          <span>or continue with email</span>
        </div>

        <form className="vms-auth-form" onSubmit={(e) => void handleSubmit(e)}>
          <label className="vms-field">
            <span>Email</span>
            <div className="vms-input-wrap">
              <Mail size={15} className="vms-input-icon" />
              <input
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </label>

          <label className="vms-field">
            <span>Password</span>
            <div className="vms-input-wrap">
              <Lock size={15} className="vms-input-icon" />
              <input
                type="password"
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
            </div>
          </label>

          {errorMsg ? (
            <div className="vms-error-box" role="alert">
              {errorMsg}
            </div>
          ) : null}

          <button
            type="submit"
            className="vms-btn vms-btn-primary"
            style={{ width: "100%", justifyContent: "center" }}
            disabled={submitting}
          >
            {submitting
              ? "Authenticating..."
              : "Sign In to Studio"}
          </button>
        </form>

        <div className="vms-auth-switch"><span>Private access · video scheduling stays under your control</span></div>
      </main>
    </div>
  );
};
