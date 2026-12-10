import React, { useState } from "react";
import {
  Bell,
  Copy,
  Gift,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Send,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import type { StudioState } from "../types/saas";

type ViralHubProps = {
  state: StudioState;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
};

export const ViralHubView: React.FC<ViralHubProps> = ({
  state,
  onRefresh,
  onNotice,
  onError,
}) => {
  const [watchHandle, setWatchHandle] = useState("");
  const [watchChannelKey, setWatchChannelKey] = useState(
    state.channels.find((c) => c.connected)?.channelKey || state.channels[0]?.channelKey || "",
  );
  const [watchInterval, setWatchInterval] = useState(360);
  const [watchMaxPerRun, setWatchMaxPerRun] = useState(5);
  const [watchBusy, setWatchBusy] = useState(false);
  const [runningWatchId, setRunningWatchId] = useState<string | null>(null);

  const [splitProjectId, setSplitProjectId] = useState(state.renderedVideos[0]?.projectId || "");
  const [splitChannelKey, setSplitChannelKey] = useState(
    state.channels.find((c) => c.connected)?.channelKey || state.channels[0]?.channelKey || "",
  );
  const [splitCount, setSplitCount] = useState(4);
  const [splitDuration, setSplitDuration] = useState(42);
  const [splitBusy, setSplitBusy] = useState(false);

  const alerts = state.settings?.viralAlerts;
  const [telegramToken, setTelegramToken] = useState(alerts?.telegramBotToken || "");
  const [telegramChatId, setTelegramChatId] = useState(alerts?.telegramChatId || "");
  const [emailAlerts, setEmailAlerts] = useState(alerts?.emailAlerts ?? true);
  const [alertBusy, setAlertBusy] = useState(false);

  const watchedSources = state.watchedSources || [];
  const referralCode = state.workspace.referralCode || `VM${state.workspace._id.slice(-6).toUpperCase()}`;
  const referralLink = `${window.location.origin}/signup?ref=${encodeURIComponent(referralCode)}`;

  async function handleAddWatchSource(e: React.FormEvent) {
    e.preventDefault();
    if (!watchHandle.trim() || !watchChannelKey) return;
    setWatchBusy(true);
    try {
      const res = await fetch("/api/viral/watch-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          handle: watchHandle.trim(),
          channelKey: watchChannelKey,
          intervalMinutes: watchInterval,
          maxPerRun: watchMaxPerRun,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not add Auto-Watch source.");
      setWatchHandle("");
      onNotice("Auto-Watch source added! It will check for new reels automatically.");
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add Auto-Watch source.");
    } finally {
      setWatchBusy(false);
    }
  }

  async function handleSyncWatchNow(id: string) {
    setRunningWatchId(id);
    try {
      const res = await fetch(`/api/viral/watch-sources/${encodeURIComponent(id)}/run`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(data.error || "Sync failed.");
      onNotice(data.message || "Auto-Watch sync complete!");
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setRunningWatchId(null);
    }
  }

  async function handleToggleWatch(id: string, enabled: boolean) {
    try {
      const res = await fetch(`/api/viral/watch-sources/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ enabled: !enabled }),
      });
      if (!res.ok) throw new Error("Could not update Auto-Watch source.");
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Update failed.");
    }
  }

  async function handleDeleteWatch(id: string) {
    try {
      const res = await fetch(`/api/viral/watch-sources/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Could not delete source.");
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  async function handleSplitClips(e: React.FormEvent) {
    e.preventDefault();
    if (!splitProjectId) {
      onError("Select a video from your library first.");
      return;
    }
    setSplitBusy(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(splitProjectId)}/split-clips`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          channelKey: splitChannelKey,
          clipCount: splitCount,
          clipDurationSec: splitDuration,
        }),
      });
      const data = (await res.json()) as { error?: string; createdCount?: number };
      if (!res.ok) throw new Error(data.error || "Could not split video into Shorts.");
      onNotice(`Created & scheduled ${data.createdCount || splitCount} vertical 9:16 Viral Shorts!`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Clip splitting failed.");
    } finally {
      setSplitBusy(false);
    }
  }

  async function handleSaveAlerts(e: React.FormEvent) {
    e.preventDefault();
    setAlertBusy(true);
    try {
      const res = await fetch("/api/viral/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          telegramBotToken: telegramToken,
          telegramChatId: telegramChatId,
          emailAlerts,
        }),
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(data.error || "Failed to save alert settings.");
      onNotice(data.message || "Viral alert settings saved.");
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save alert settings.");
    } finally {
      setAlertBusy(false);
    }
  }

  async function handleTestTelegramAlert() {
    setAlertBusy(true);
    try {
      const res = await fetch("/api/viral/alerts/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          telegramBotToken: telegramToken,
          telegramChatId: telegramChatId,
        }),
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(data.error || "Telegram test failed.");
      onNotice(data.message || "Test alert sent to Telegram!");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Telegram test failed.");
    } finally {
      setAlertBusy(false);
    }
  }

  function handleCopyReferral() {
    void navigator.clipboard.writeText(referralLink);
    onNotice("Referral invite link copied!");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="channels-heading">
        <div>
          <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Zap size={20} style={{ color: "#a78bfa" }} /> Viral Growth Hub
          </h2>
          <span className="muted">
            Auto-Watch Instagram creators, slice videos into 9:16 Shorts, receive milestone alerts, and grow with creator referrals.
          </span>
        </div>
      </div>

      {/* 1. AUTO-WATCH INSTAGRAM SOURCES */}
      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={16} style={{ color: "#38bdf8" }} /> Auto-Watch IG Sources (Set &amp; Forget)
            </h3>
            <span className="muted" style={{ fontSize: 12 }}>
              Automatically check tracked Instagram profiles on a schedule and queue fresh unscheduled reels onto your YouTube channels.
            </span>
          </div>
          <span className="pill purple">{watchedSources.filter((s) => s.enabled).length} Active</span>
        </div>

        <form onSubmit={(e) => void handleAddWatchSource(e)} className="auto-schedule-options" style={{ display: "grid", gap: 12 }}>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Instagram Handle / URL</label>
            <input
              placeholder="@creator_handle or profile URL"
              value={watchHandle}
              onChange={(e) => setWatchHandle(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Target YouTube Channel</label>
            <select value={watchChannelKey} onChange={(e) => setWatchChannelKey(e.target.value)} required>
              {state.channels.map((ch) => (
                <option key={ch._id} value={ch.channelKey}>
                  {ch.channelTitle} {ch.connected ? "" : "(Connect Google)"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Check Frequency</label>
            <select value={watchInterval} onChange={(e) => setWatchInterval(Number(e.target.value))}>
              <option value={180}>Every 3 hours</option>
              <option value={360}>Every 6 hours (Recommended)</option>
              <option value={720}>Every 12 hours</option>
              <option value={1440}>Once daily</option>
            </select>
          </div>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Max New Reels / Run</label>
            <select value={watchMaxPerRun} onChange={(e) => setWatchMaxPerRun(Number(e.target.value))}>
              <option value={2}>Up to 2 reels</option>
              <option value={5}>Up to 5 reels</option>
              <option value={10}>Up to 10 reels</option>
              <option value={20}>Up to 20 reels</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button type="submit" className="btn" disabled={watchBusy || state.channels.length === 0}>
              <Plus size={15} /> {watchBusy ? "Adding..." : "Add Auto-Watch"}
            </button>
          </div>
        </form>

        {watchedSources.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {watchedSources.map((src) => {
              const chTitle = state.channels.find((c) => c.channelKey === src.channelKey)?.channelTitle || src.channelKey;
              return (
                <div
                  key={src._id}
                  className="personal-next-row"
                  style={{ flexWrap: "wrap", gap: 10, justifyContent: "space-between" }}
                >
                  <div>
                    <div className="row" style={{ gap: 8, alignItems: "center" }}>
                      <strong>@{src.handle}</strong>
                      <span className="pill slate" style={{ fontSize: 11 }}>{chTitle}</span>
                      <span className={`pill ${src.enabled ? "green" : "slate"}`} style={{ fontSize: 11 }}>
                        {src.enabled ? "Auto Active" : "Paused"}
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      Every {Math.round(src.intervalMinutes / 60)}h · Max {src.maxPerRun} reels · Total imported: {src.totalImported}
                      {src.lastCheckedAt ? ` · Last check: ${new Date(src.lastCheckedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" })}` : " · Not synced yet"}
                    </div>
                    {src.lastError ? <span style={{ fontSize: 11, color: "#fca5a5" }}>{src.lastError}</span> : null}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={runningWatchId === src._id}
                      onClick={() => void handleSyncWatchNow(src._id)}
                    >
                      <RefreshCw size={13} /> {runningWatchId === src._id ? "Syncing..." : "Sync Now"}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={src.enabled ? "Pause Auto-Watch" : "Resume Auto-Watch"}
                      onClick={() => void handleToggleWatch(src._id, src.enabled)}
                    >
                      {src.enabled ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Remove Auto-Watch"
                      onClick={() => void handleDeleteWatch(src._id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="muted" style={{ fontSize: 12 }}>
            No Instagram sources tracked yet. Add any @handle above for hands-free daily channel growth.
          </span>
        )}
      </section>

      {/* 2. AI VIRAL CLIPS SPLITTER (LONG TO SHORTS) */}
      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Scissors size={16} style={{ color: "#34d399" }} /> AI Viral Clips Splitter (Video to 9:16 Shorts)
          </h3>
          <span className="muted" style={{ fontSize: 12 }}>
            Automatically slice any video in your library into multiple crisp 1080×1920 vertical Shorts with AI hook titles and schedule them into your channel queue.
          </span>
        </div>

        <form onSubmit={(e) => void handleSplitClips(e)} className="auto-schedule-options" style={{ display: "grid", gap: 12 }}>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Source Video</label>
            <select value={splitProjectId} onChange={(e) => setSplitProjectId(e.target.value)} required>
              <option value="">Choose a library video...</option>
              {state.renderedVideos.slice(0, 100).map((v) => {
                const proj = state.projects.find((p) => p._id === v.projectId);
                return (
                  <option key={v._id} value={v.projectId}>
                    {(proj?.seo.title || proj?.title || v.projectId).slice(0, 60)} ({v.durationSec || 45}s)
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Destination Channel</label>
            <select value={splitChannelKey} onChange={(e) => setSplitChannelKey(e.target.value)} required>
              {state.channels.map((ch) => (
                <option key={ch._id} value={ch.channelKey}>
                  {ch.channelTitle}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Number of Clips</label>
            <select value={splitCount} onChange={(e) => setSplitCount(Number(e.target.value))}>
              <option value={2}>2 Shorts</option>
              <option value={3}>3 Shorts</option>
              <option value={4}>4 Shorts (Recommended)</option>
              <option value={6}>6 Shorts</option>
            </select>
          </div>
          <div>
            <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Clip Length</label>
            <select value={splitDuration} onChange={(e) => setSplitDuration(Number(e.target.value))}>
              <option value={30}>30 seconds</option>
              <option value={42}>42 seconds (Sweet spot)</option>
              <option value={55}>55 seconds</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button type="submit" className="btn" disabled={splitBusy || !state.renderedVideos.length}>
              <Scissors size={15} /> {splitBusy ? "Splitting..." : "Split & Schedule Shorts"}
            </button>
          </div>
        </form>
      </section>

      {/* 3. VIRAL MILESTONE ALERTS + REFERRAL LOOP */}
      <div className="grid" style={{ gap: 16 }}>
        <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Bell size={16} style={{ color: "#fbbf24" }} /> Viral Milestone Alert Bot
            </h3>
            <span className="muted" style={{ fontSize: 12 }}>
              Get instant Telegram &amp; Email notifications whenever any published video crosses 1K, 10K, or 100K views.
            </span>
          </div>
          <form onSubmit={(e) => void handleSaveAlerts(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Telegram Bot Token (optional)</label>
              <input
                placeholder="123456789:ABCdef..."
                value={telegramToken}
                onChange={(e) => setTelegramToken(e.target.value)}
              />
            </div>
            <div>
              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Telegram Chat / Channel ID</label>
              <input
                placeholder="-100... or your numeric chat ID"
                value={telegramChatId}
                onChange={(e) => setTelegramChatId(e.target.value)}
              />
            </div>
            <label className="row" style={{ gap: 8, alignItems: "center", fontSize: 13 }}>
              <input
                type="checkbox"
                checked={emailAlerts}
                onChange={(e) => setEmailAlerts(e.target.checked)}
                style={{ width: "auto" }}
              />
              <span>Send email alerts on viral milestones</span>
            </label>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button type="submit" className="btn sm" disabled={alertBusy}>
                Save Alert Settings
              </button>
              <button type="button" className="btn secondary sm" disabled={alertBusy || !telegramToken || !telegramChatId} onClick={() => void handleTestTelegramAlert()}>
                <Send size={13} /> Send Test Alert
              </button>
            </div>
          </form>
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12, justifyContent: "space-between" }}>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Gift size={16} style={{ color: "#f472b6" }} /> Creator Invite &amp; Referral Program
            </h3>
            <span className="muted" style={{ fontSize: 12 }}>
              Share ViralMotion Studio with fellow creators. You earn <strong>+25 bonus credits</strong> and they get <strong>+15 credits</strong> upon signup.
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <span className="pill purple">Code: {referralCode}</span>
              <span className="pill green">{state.workspace.referralCount || 0} Creators Referred</span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input readOnly value={referralLink} style={{ flex: 1, fontSize: 12 }} />
              <button type="button" className="btn secondary sm" onClick={handleCopyReferral}>
                <Copy size={14} /> Copy Link
              </button>
            </div>
          </div>
          <span className="muted" style={{ fontSize: 11 }}>
            Share in YouTube descriptions, Telegram communities, or creator Discords to stack free rendering credits.
          </span>
        </section>
      </div>
    </div>
  );
};
