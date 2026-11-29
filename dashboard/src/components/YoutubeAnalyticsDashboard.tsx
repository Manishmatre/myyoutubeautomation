import React, { useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import type { ChannelWithToken } from "../types/saas";

type DailyMetric = { date: string; views: number; watchMinutes: number; subscribersGained: number; subscribersLost: number; likes: number };
type TopVideo = { videoId: string; title: string; views: number; likes: number; comments: number; averageViewDurationSec: number; watchMinutes: number; thumbnailUrl: string | null; url: string };
type AnalyticsData = {
  channel: { channelId: string; title: string; description: string; customUrl: string | null; thumbnailUrl: string | null; country: string; defaultLanguage: string; keywords: string; subscriberCount: number | null; viewCount: number; videoCount: number };
  range: { startDate: string; endDate: string; days: number };
  totals: { views: number; watchMinutes: number; subscribersGained: number; subscribersLost: number; likes: number; netSubscribers: number };
  daily: DailyMetric[];
  topVideos: TopVideo[];
};

const numberFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const durationLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function MetricChart({
  id,
  title,
  description,
  series,
  rows,
}: {
  id: string;
  title: string;
  description: string;
  series: Array<{ label: string; color: string; value: (row: DailyMetric) => number }>;
  rows: DailyMetric[];
}) {
  const width = 760;
  const height = 230;
  const left = 54;
  const right = 18;
  const top = 18;
  const bottom = 38;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const allValues = rows.flatMap((row) => series.map((line) => line.value(row)));
  const minimum = Math.min(0, ...allValues);
  const maximum = Math.max(1, ...allValues);
  const span = Math.max(1, maximum - minimum);
  const x = (index: number) => left + (rows.length <= 1 ? plotWidth / 2 : index * plotWidth / (rows.length - 1));
  const y = (value: number) => top + (maximum - value) * plotHeight / span;
  const tickValues = [maximum, minimum + span * 0.66, minimum + span * 0.33, minimum];
  const labelIndexes = [...new Set([0, Math.floor((rows.length - 1) / 3), Math.floor((rows.length - 1) * 2 / 3), rows.length - 1])].filter((index) => index >= 0);
  if (!rows.length) return <section className="card analytics-chart"><h3>{title}</h3><p className="muted">No YouTube analytics data is available for this period yet.</p></section>;
  return <section className="card analytics-chart">
    <div className="analytics-chart-heading"><div><h3>{title}</h3><p className="muted">{description}</p></div><div className="analytics-legend">{series.map((line) => <span key={line.label}><i style={{ background: line.color }} />{line.label}</span>)}</div></div>
    <div className="analytics-chart-scroll"><svg className="analytics-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-title ${id}-desc`}>
      <title id={`${id}-title`}>{title}</title><desc id={`${id}-desc`}>{description}. {series.map((line) => `${line.label}: ${rows.map((row) => line.value(row)).join(", ")}`).join(". ")}</desc>
      {tickValues.map((tick, index) => <g key={index}><line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="rgba(167,181,210,.14)" /><text x={left - 8} y={y(tick) + 4} textAnchor="end" className="analytics-axis-label">{numberFormat.format(tick)}</text></g>)}
      {series.map((line) => <g key={line.label}>
        <polyline points={rows.map((row, index) => `${x(index)},${y(line.value(row))}`).join(" ")} fill="none" stroke={line.color} strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
        {rows.map((row, index) => <circle key={`${row.date}-${line.label}`} cx={x(index)} cy={y(line.value(row))} r={rows.length > 90 ? 1.8 : 3} fill={line.color}><title>{`${dateLabel(row.date)} · ${line.label}: ${line.value(row).toLocaleString()}`}</title></circle>)}
      </g>)}
      {labelIndexes.map((index) => <text key={index} x={x(index)} y={height - 10} textAnchor={index === 0 ? "start" : index === rows.length - 1 ? "end" : "middle"} className="analytics-axis-label">{dateLabel(rows[index].date)}</text>)}
    </svg></div>
  </section>;
}

export const YoutubeAnalyticsDashboard: React.FC<{
  channels: readonly ChannelWithToken[];
  onManageChannels: () => void;
  onReconnectChannel: (channelKey: string) => void;
}> = ({ channels, onManageChannels, onReconnectChannel }) => {
  const connected = useMemo(() => channels.filter((channel) => channel.connected && channel.hasToken), [channels]);
  const [channelKey, setChannelKey] = useState(connected[0]?.channelKey ?? "");
  const [range, setRange] = useState("28d");
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    if (!connected.length) { setChannelKey(""); setData(null); return; }
    if (!connected.some((channel) => channel.channelKey === channelKey)) setChannelKey(connected[0].channelKey);
  }, [connected, channelKey]);

  useEffect(() => {
    if (!channelKey) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(`/api/youtube/channels/${encodeURIComponent(channelKey)}/analytics?range=${range}`, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as AnalyticsData & { error?: string };
        if (!response.ok) throw new Error(body.error || "Could not load channel analytics.");
        setData(body);
      })
      .catch((reason: unknown) => { if (!(reason instanceof DOMException && reason.name === "AbortError")) setError(reason instanceof Error ? reason.message : "Could not load channel analytics."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [channelKey, range, refreshNonce]);

  const topVideo = data?.topVideos[0];
  const averageDailyViews = data?.daily.length ? Math.round(data.totals.views / data.daily.length) : 0;
  const summary = data ? (data.totals.netSubscribers > 0
    ? `Your channel gained ${data.totals.netSubscribers.toLocaleString()} net subscribers in this period.`
    : data.totals.netSubscribers < 0
      ? `Your channel lost ${Math.abs(data.totals.netSubscribers).toLocaleString()} net subscribers in this period.`
      : "Your channel had no net subscriber change in this period.") : "";

  return <div className="analytics-dashboard">
    <div className="row analytics-toolbar">
      <div><h2 style={{ margin: 0 }}>YouTube analytics</h2><span className="muted">Live channel performance from YouTube · figures may arrive a few days late.</span></div>
      <div className="row analytics-filters">
        <label className="sr-only" htmlFor="analytics-range">Date range</label>
        <select id="analytics-range" value={range} onChange={(event) => setRange(event.target.value)}><option value="7d">Last 7 days</option><option value="28d">Last 28 days</option><option value="90d">Last 90 days</option><option value="365d">Last 365 days</option></select>
        <button type="button" className="btn secondary sm" disabled={loading || !channelKey} onClick={() => setRefreshNonce((value) => value + 1)} aria-label="Refresh analytics"><RefreshCw size={15} /></button>
      </div>
    </div>
    {connected.length ? <div className="analytics-channel-cards" role="group" aria-label="Select a YouTube channel">{connected.map((channel) => {
      const selected = channel.channelKey === channelKey;
      const needsReconnect = Boolean(error) && selected && /invalid_grant|reconnect/i.test(error);
      return <button type="button" className={`analytics-channel-card${selected ? " selected" : ""}`} aria-pressed={selected} key={channel.channelKey} onClick={() => setChannelKey(channel.channelKey)}>
        <span className="analytics-channel-avatar" style={{ background: channel.brandingColor }}>{channel.channelTitle.trim().charAt(0).toUpperCase() || "Y"}</span>
        <span className="analytics-channel-card-copy"><strong>{channel.channelTitle}</strong><span>{channel.oauthEmail ?? channel.niche}</span></span>
        <span className={`analytics-channel-status${needsReconnect || !channel.hasAnalyticsScope ? " reconnect" : ""}`}>{needsReconnect ? "Reconnect" : channel.hasAnalyticsScope ? "Analytics" : "Enable analytics"}</span>
      </button>;
    })}</div> : null}
    {!connected.length ? <div className="card analytics-empty"><h3>Connect a YouTube channel</h3><p className="muted">Channel statistics and analytics appear here after you connect the Google account that owns the channel.</p><button className="btn" type="button" onClick={onManageChannels}>Manage channels</button></div> : null}
    {error ? <div className="card analytics-error" role="status"><strong>Analytics could not be loaded</strong><span>{error}</span>{/youtube analytics.*(not been used|disabled)/i.test(error) ? <a className="btn" href={`https://console.developers.google.com/apis/api/youtubeanalytics.googleapis.com/overview?project=${encodeURIComponent(error.match(/project\s+([\w-]+)/i)?.[1] ?? "")}`} target="_blank" rel="noreferrer">Enable YouTube Analytics API in Google Cloud</a> : null}{/reconnect|scope|permission|invalid_grant/i.test(error) ? <div className="row"><button className="btn" type="button" disabled={!channelKey} onClick={() => onReconnectChannel(channelKey)}>Reconnect selected channel</button><button className="btn secondary" type="button" onClick={onManageChannels}>Manage channels</button></div> : <button className="btn secondary" type="button" onClick={() => setRefreshNonce((value) => value + 1)}>Try again</button>}</div> : null}
    {loading && !data ? <div className="card analytics-loading"><span className="status-dot pulse-cyan" />Loading channel analytics from YouTube…</div> : null}
    {data ? <>
      <div className="card analytics-channel-banner">
        {data.channel.thumbnailUrl ? <img src={data.channel.thumbnailUrl} alt="" /> : <span className="analytics-channel-fallback">{data.channel.title.slice(0, 1)}</span>}
        <div><strong>{data.channel.title}</strong><span className="muted">{data.channel.customUrl ? `youtube.com/${data.channel.customUrl}` : data.channel.channelId}</span></div>
        <div className="analytics-period-copy">{data.range.startDate} — {data.range.endDate}</div>
      </div>
      <div className="grid analytics-kpis">
        <article className="card analytics-kpi"><span className="muted">Subscribers</span><strong>{data.channel.subscriberCount === null ? "Hidden" : data.channel.subscriberCount.toLocaleString()}</strong><span className={data.totals.netSubscribers >= 0 ? "analytics-positive" : "analytics-negative"}>{data.totals.netSubscribers >= 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}{data.totals.netSubscribers >= 0 ? "+" : ""}{data.totals.netSubscribers.toLocaleString()} net in period</span></article>
        <article className="card analytics-kpi"><span className="muted">Views · period</span><strong>{numberFormat.format(data.totals.views)}</strong><span className="muted">{averageDailyViews.toLocaleString()} average per reported day</span></article>
        <article className="card analytics-kpi"><span className="muted">Watch time · period</span><strong>{numberFormat.format(data.totals.watchMinutes / 60)} hrs</strong><span className="muted">{numberFormat.format(data.totals.watchMinutes)} minutes watched</span></article>
        <article className="card analytics-kpi"><span className="muted">Channel videos</span><strong>{data.channel.videoCount.toLocaleString()}</strong><span className="muted">{data.totals.likes.toLocaleString()} likes in period</span></article>
      </div>
      <div className="analytics-insight"><span>{summary}</span>{topVideo ? <span>Top video in this period: <strong>{topVideo.title}</strong> with {topVideo.views.toLocaleString()} views.</span> : null}</div>
      <div className="analytics-chart-grid">
        <MetricChart id="views-chart" title="Views over time" description="Daily video views reported by YouTube" rows={data.daily} series={[{ label: "Views", color: "#65c9df", value: (row) => row.views }]} />
        <MetricChart id="subscribers-chart" title="Subscriber movement" description="Daily subscribers gained and lost. Net change is gained minus lost." rows={data.daily} series={[{ label: "Gained", color: "#65d6a0", value: (row) => row.subscribersGained }, { label: "Lost", color: "#e58993", value: (row) => row.subscribersLost }]} />
      </div>
      <section className="card analytics-top-videos"><div><h3>Top videos in this period</h3><span className="muted">Ranked by YouTube views for this channel and date range.</span></div>
        {data.topVideos.length ? <div className="analytics-video-table">{data.topVideos.map((video, index) => <article key={video.videoId} className="analytics-video-row"><span className="analytics-video-rank">{index + 1}</span>{video.thumbnailUrl ? <img src={video.thumbnailUrl} alt="" /> : <div className="analytics-video-thumbnail" />}<div className="analytics-video-title"><strong>{video.title}</strong><span className="muted">{video.likes.toLocaleString()} likes · {video.comments.toLocaleString()} comments · avg. view {durationLabel(video.averageViewDurationSec)}</span></div><strong className="analytics-video-views">{numberFormat.format(video.views)} views</strong><a className="icon-btn" href={video.url} target="_blank" rel="noreferrer" aria-label={`Open ${video.title} on YouTube`}><ExternalLink size={15} /></a></article>)}</div> : <p className="muted">YouTube has no per-video analytics for this range yet.</p>}
      </section>
      {loading ? <div className="muted analytics-refresh-note">Refreshing report…</div> : null}
    </> : null}
  </div>;
};
