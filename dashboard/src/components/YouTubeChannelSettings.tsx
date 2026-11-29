import React, { useEffect, useState } from "react";
import { ExternalLink, Save, Settings2 } from "lucide-react";
import type { ChannelWithToken } from "../types/saas";

type SettingsData = {
  channelId: string;
  title: string;
  description: string;
  customUrl: string | null;
  thumbnailUrl: string | null;
  country: string;
  defaultLanguage: string;
  keywords: string;
  subscriberCount: number | null;
  viewCount: number;
  videoCount: number;
};

export const YouTubeChannelSettings: React.FC<{
  channel: ChannelWithToken;
  onReconnect: () => void;
}> = ({ channel, onReconnect }) => {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [description, setDescription] = useState("");
  const [country, setCountry] = useState("");
  const [language, setLanguage] = useState("");
  const [keywords, setKeywords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!open || settings) return;
    const controller = new AbortController();
    setBusy(true);
    fetch(`/api/youtube/channels/${encodeURIComponent(channel.channelKey)}/settings`, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as SettingsData & { error?: string };
        if (!response.ok) throw new Error(body.error || "Could not load channel settings.");
        setSettings(body); setDescription(body.description); setCountry(body.country); setLanguage(body.defaultLanguage); setKeywords(body.keywords);
      })
      .catch((reason: unknown) => { if (!(reason instanceof DOMException && reason.name === "AbortError")) setError(reason instanceof Error ? reason.message : "Could not load channel settings."); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [channel.channelKey, open, settings]);

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setSaved(false);
    try {
      const response = await fetch(`/api/youtube/channels/${encodeURIComponent(channel.channelKey)}/settings`, {
        method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description, country, defaultLanguage: language, keywords }),
      });
      const body = await response.json() as SettingsData & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not save channel settings.");
      setSettings(body); setDescription(body.description); setCountry(body.country); setLanguage(body.defaultLanguage); setKeywords(body.keywords); setSaved(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save channel settings."); }
    finally { setBusy(false); }
  }

  return <section className="channel-settings-card">
    <button type="button" className="channel-settings-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}><span><Settings2 size={15} /> Channel settings &amp; stats</span><span>{open ? "Close" : "Manage"}</span></button>
    {open ? <div className="channel-settings-content">
      {busy && !settings ? <div className="muted">Loading settings from YouTube…</div> : null}
      {error ? <div className="channel-settings-error" role="status"><span>{error}</span>{/reconnect|scope|permission/i.test(error) ? <button type="button" className="btn secondary sm" onClick={onReconnect}>Reconnect for settings access</button> : null}</div> : null}
      {settings ? <>
        <div className="channel-youtube-profile">
          {settings.thumbnailUrl ? <img src={settings.thumbnailUrl} alt="" /> : null}
          <div><strong>{settings.title}</strong><span className="muted">{settings.customUrl ? `youtube.com/${settings.customUrl}` : settings.channelId}</span><span className="muted">{settings.subscriberCount === null ? "Subscriber count hidden" : `${settings.subscriberCount.toLocaleString()} subscribers`} · {settings.viewCount.toLocaleString()} total views · {settings.videoCount.toLocaleString()} videos</span></div>
          <a className="icon-btn" href={`https://www.youtube.com/channel/${settings.channelId}`} target="_blank" rel="noreferrer" aria-label="Open channel on YouTube"><ExternalLink size={15} /></a>
        </div>
        <form className="channel-settings-form" onSubmit={(event) => void save(event)}>
          <label htmlFor={`channel-description-${channel.channelKey}`}>Channel description</label>
          <textarea id={`channel-description-${channel.channelKey}`} rows={4} maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} />
          <div className="channel-settings-meta"><span>{description.length}/1,000</span><span>Channel name and artwork are controlled in YouTube Studio.</span></div>
          <div className="channel-settings-fields">
            <div><label htmlFor={`channel-country-${channel.channelKey}`}>Country code</label><input id={`channel-country-${channel.channelKey}`} maxLength={2} placeholder="US" value={country} onChange={(event) => setCountry(event.target.value.toUpperCase())} /></div>
            <div><label htmlFor={`channel-language-${channel.channelKey}`}>Default language</label><input id={`channel-language-${channel.channelKey}`} maxLength={8} placeholder="en-US" value={language} onChange={(event) => setLanguage(event.target.value)} /></div>
          </div>
          <label htmlFor={`channel-keywords-${channel.channelKey}`}>Channel keywords · comma separated</label>
          <input id={`channel-keywords-${channel.channelKey}`} maxLength={500} value={keywords} onChange={(event) => setKeywords(event.target.value)} />
          {saved ? <span className="channel-settings-saved" role="status">Settings saved to YouTube.</span> : null}
          {error ? <span className="channel-settings-error" role="alert">{error}</span> : null}
          <div className="row channel-settings-actions"><button type="submit" className="btn sm" disabled={busy || !channel.hasChannelManageScope}><Save size={14} /> Save channel settings</button>{!channel.hasChannelManageScope ? <button type="button" className="btn secondary sm" onClick={onReconnect}>Reconnect to grant settings access</button> : null}</div>
          <span className="muted channel-settings-note">YouTube limits which profile fields third-party apps can edit. The channel name, handle, profile photo, and banner are managed in YouTube Studio.</span>
        </form>
      </> : null}
    </div> : null}
  </section>;
};
