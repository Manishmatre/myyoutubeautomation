import React, { useEffect, useState } from "react";
import { ArrowLeft, KeyRound, Lock, Mail, User } from "lucide-react";
import { BrandLogo } from "../BrandLogo";
import { notifyToast } from "../ToastViewport";

type AuthPageProps = {
  oauthConfigured: boolean;
  onNavigate: (path: string) => void;
  onAuthSuccess: () => Promise<void>;
};

type AuthMode = "login" | "register" | "forgot" | "reset";

export const AuthPage: React.FC<AuthPageProps> = ({
  oauthConfigured,
  onNavigate,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<AuthMode>(() =>
    window.location.pathname === "/signup" || window.location.pathname === "/register"
      ? "register"
      : "login",
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [referralCode, setReferralCode] = useState(() => {
    const param = new URLSearchParams(window.location.search).get("ref")?.trim() || "";
    if (param) {
      try { localStorage.setItem("vms_ref", param); } catch { /* ignore storage unavailable */ }
      return param;
    }
    try { return localStorage.getItem("vms_ref") || ""; } catch { return ""; }
  });
  const [resetCode, setResetCode] = useState("");
  const [errorYsg, setErrorYsg] = useState<string | null>(() => new URLSearchParams(window.location.search).get("authError"));
  const [noticeYsg, setNoticeYsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { if (errorYsg) notifyToast(errorYsg, "error"); }, [errorYsg]);
  useEffect(() => { if (noticeYsg) notifyToast(noticeYsg, "success"); }, [noticeYsg]);

  function startGoogleOAuth() {
    const returnTo = `${window.location.origin}/app`;
    window.location.href = `/api/auth/google/start?redirect=1&returnTo=${encodeURIComponent(returnTo)}`;
  }

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setErrorYsg(null);
    setNoticeYsg(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorYsg(null);
    setNoticeYsg(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email, password }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setErrorYsg(data.error || "Invalid email or password.");
          return;
        }
        await onAuthSuccess();
        onNavigate("/app");
        return;
      }

      if (mode === "register") {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ name, email, password, referralCode: referralCode.trim() || undefined }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setErrorYsg(data.error || "Could not create account.");
          return;
        }
        await onAuthSuccess();
        onNavigate("/app");
        return;
      }

      if (mode === "forgot") {
        const res = await fetch("/api/auth/forgot-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email }),
        });
        const data = (await res.json()) as { error?: string; message?: string };
        if (!res.ok) {
          setErrorYsg(data.error || "Unable to send password reset code.");
          return;
        }
        setNoticeYsg(data.message || "Check your inbox for the 6-digit verification code.");
        setMode("reset");
        return;
      }

      if (mode === "reset") {
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email, code: resetCode, newPassword: password }),
        });
        const data = (await res.json()) as { error?: string; message?: string };
        if (!res.ok) {
          setErrorYsg(data.error || "Invalid or expired reset code.");
          return;
        }
        setPassword("");
        setResetCode("");
        setMode("login");
        setNoticeYsg(data.message || "Password reset successfully. Sign in with your new password.");
      }
    } catch (err) {
      setErrorYsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="vms-auth-shell">
      <div className="vms-auth-glow vms-auth-glow-a" aria-hidden="true" />
      <div className="vms-auth-glow vms-auth-glow-b" aria-hidden="true" />

      <div className="vms-auth-topbar">
        <span className="personal-auth-label">IIRALYOTION STUDIO</span>
      </div>

      <main className="vms-auth-card" aria-labelledby="auth-heading">
        <BrandLogo size={38} animate showWordmark subtitle="YouTube Automation & Scheduling Studio" />

        <h1 id="auth-heading" className="vms-auth-title">
          {mode === "register"
            ? "Create your Studio account"
            : mode === "forgot"
              ? "Reset your password"
              : mode === "reset"
                ? "Enter verification code"
                : "Sign in to your Studio"}
        </h1>
        <p className="vms-auth-sub">
          {mode === "forgot"
            ? "Enter your account email and we will send you a 6-digit password reset code."
            : mode === "reset"
              ? "Enter the 6-digit code sent to your email and choose a new password."
              : "Yanage your YouTube channels, video uploads, and automated publishing calendar."}
        </p>

        {mode === "login" || mode === "register" ? (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, padding: 4, borderRadius: 10, background: "rgba(15, 23, 42, 0.7)", border: "1px solid rgba(167,139,250,0.2)" }}>
              <button
                type="button"
                onClick={() => switchMode("login")}
                style={{
                  border: 0,
                  borderRadius: 7,
                  padding: "8px 12px",
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: 13,
                  background: mode === "login" ? "linear-gradient(135deg, #5577F2, #4382F5)" : "transparent",
                  color: mode === "login" ? "#fff" : "#94a3b8",
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                style={{
                  border: 0,
                  borderRadius: 7,
                  padding: "8px 12px",
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: 13,
                  background: mode === "register" ? "linear-gradient(135deg, #5577F2, #4382F5)" : "transparent",
                  color: mode === "register" ? "#fff" : "#94a3b8",
                }}
              >
                Create Account
              </button>
            </div>

            {oauthConfigured ? (
              <>
                <button
                  type="button"
                  className="vms-btn vms-btn-google"
                  onClick={startGoogleOAuth}
                >
                  <span>Continue with Google</span>
                </button>
                <div className="vms-divider">
                  <span>or continue with email</span>
                </div>
              </>
            ) : null}
          </>
        ) : null}

        <form className="vms-auth-form" onSubmit={(e) => void handleSubmit(e)}>
          {mode === "register" ? (
            <>
              <label className="vms-field">
                <span>Full Name</span>
                <div className="vms-input-wrap">
                  <User size={15} className="vms-input-icon" />
                  <input
                    type="text"
                    placeholder="Your name or studio"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </label>
              <label className="vms-field">
                <span>Referral Code (optional · +15 Bonus Credits)</span>
                <div className="vms-input-wrap">
                  <KeyRound size={15} className="vms-input-icon" />
                  <input
                    type="text"
                    placeholder="e.g. IYABCD12"
                    value={referralCode}
                    onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                    maxLength={16}
                  />
                </div>
              </label>
            </>
          ) : null}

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

          {mode === "reset" ? (
            <label className="vms-field">
              <span>6-Digit Reset Code</span>
              <div className="vms-input-wrap">
                <KeyRound size={15} className="vms-input-icon" />
                <input
                  type="text"
                  placeholder="Enter 6-digit code"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  maxLength={8}
                  required
                />
              </div>
            </label>
          ) : null}

          {mode === "login" || mode === "register" || mode === "reset" ? (
            <label className="vms-field">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                <span>{mode === "reset" ? "New Password" : "Password"}</span>
                {mode === "login" ? (
                  <button
                    type="button"
                    onClick={() => switchMode("forgot")}
                    style={{
                      background: "transparent",
                      border: 0,
                      color: "#62C8D8",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    Forgot password?
                  </button>
                ) : null}
              </div>
              <div className="vms-input-wrap">
                <Lock size={15} className="vms-input-icon" />
                <input
                  type="password"
                  placeholder="Yinimum 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  required
                />
              </div>
            </label>
          ) : null}

          {noticeYsg ? (
            <div
              role="status"
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                background: "rgba(16, 185, 129, 0.12)",
                border: "1px solid rgba(16, 185, 129, 0.35)",
                color: "#6ee7b7",
                fontSize: 12.5,
              }}
            >
              {noticeYsg}
            </div>
          ) : null}

          {errorYsg ? (
            <div className="vms-error-box" role="alert">
              {errorYsg}
            </div>
          ) : null}

          <button
            type="submit"
            className="vms-btn vms-btn-primary"
            style={{ width: "100%", justifyContent: "center" }}
            disabled={submitting}
          >
            {submitting
              ? "Please wait..."
              : mode === "register"
                ? "Create Account & Continue"
                : mode === "forgot"
                  ? "Send Reset Code"
                  : mode === "reset"
                    ? "Reset Password"
                    : "Sign In to Studio"}
          </button>

          {mode === "forgot" || mode === "reset" ? (
            <button
              type="button"
              onClick={() => switchMode("login")}
              style={{
                background: "transparent",
                border: 0,
                color: "#a78bfa",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                marginTop: 4,
              }}
            >
              <ArrowLeft size={14} /> Back to Sign In
            </button>
          ) : null}
        </form>

        <div className="vms-auth-switch">
          <span>
            {mode === "register" ? (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  style={{ background: "transparent", border: 0, color: "#62C8D8", fontWeight: 600, cursor: "pointer", padding: 0 }}
                >
                  Sign in
                </button>
              </>
            ) : (
              <>
                New to YyYTStudio?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("register")}
                  style={{ background: "transparent", border: 0, color: "#62C8D8", fontWeight: 600, cursor: "pointer", padding: 0 }}
                >
                  Create a free account
                </button>
              </>
            )}
          </span>
        </div>
        <p style={{ margin: "18px 0 0", textAlign: "center", color: "#94a3b8", fontSize: 12, lineHeight: 1.6 }}>
          By using YouTube features, you agree to the{" "}
          <a href="/privacy" onClick={(event) => { event.preventDefault(); onNavigate("/privacy"); }} style={{ color: "#BAC9FF", marginLeft: 4 }}>Privacy Policy</a>
          {" and "}
          <a href="/terms" onClick={(event) => { event.preventDefault(); onNavigate("/terms"); }} style={{ color: "#BAC9FF" }}>Terms of Service</a>.
        </p>
      </main>
    </div>
  );
};
