import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import type { PublishingHistoryDoc, PublishingJobDoc, YoutubeChannelDoc } from "../../../server/types/automation";

type CalendarEvent = {
  id: string;
  title: string;
  channelTitle: string;
  date: string;
  status: "Uploaded to YouTube" | "Queued (1h Window)" | "Published" | "Needs attention";
  url?: string | null;
};

export const PublishingCalendar: React.FC<{
  jobs: readonly PublishingJobDoc[];
  history: readonly PublishingHistoryDoc[];
  channels: readonly YoutubeChannelDoc[];
}> = ({ jobs, history, channels }) => {
  const [cursor, setCursor] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const [selectedDay, setSelectedDay] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
  const events = useMemo(() => {
    const publishedJobIds = new Set(history.map((item) => item.jobId));
    const scheduled: CalendarEvent[] = jobs.filter((job) => !publishedJobIds.has(job._id) && job.status !== "published").map((job) => ({
      id: job._id,
      title: job.metadata.title,
      channelTitle: channels.find((channel) => channel.channelKey === job.channelKey)?.channelTitle ?? "YouTube channel",
      date: job.publishAt,
      status: job.status === "failed" ? "Needs attention" : job.youtubeVideoId ? "Uploaded to YouTube" : "Queued (1h Window)",
      url: job.youtubeUrl,
    }));
    const published: CalendarEvent[] = history.filter((item) => !item.simulated).map((item) => ({
      id: item._id,
      title: item.title,
      channelTitle: item.channelTitle,
      date: item.publishedAt,
      status: "Published",
      url: item.youtubeUrl,
    }));
    return [...scheduled, ...published].sort((a, b) => a.date.localeCompare(b.date));
  }, [channels, history, jobs]);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDayOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const dayCount = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(firstDayOffset).fill(null), ...Array.from({ length: dayCount }, (_, index) => index + 1)];
  const dayKey = (day: number) => `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const eventsForDay = (key: string) => events.filter((item) => new Date(item.date).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) === key);
  const selectedEvents = eventsForDay(selectedDay);

  return <section className="card publish-calendar">
    <div className="row calendar-heading">
      <div><h2 style={{ margin: 0 }}>Publishing calendar</h2><span className="muted">Scheduled times are shown in India Standard Time (IST).</span></div>
      <div className="row calendar-controls">
        <button type="button" className="btn secondary sm" aria-label="Previous month" onClick={() => { const next = new Date(year, month - 1, 1); setCursor(next); setSelectedDay(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`); }}><ChevronLeft size={16} /></button>
        <strong>{cursor.toLocaleString("en-IN", { month: "long", year: "numeric" })}</strong>
        <button type="button" className="btn secondary sm" aria-label="Next month" onClick={() => { const next = new Date(year, month + 1, 1); setCursor(next); setSelectedDay(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`); }}><ChevronRight size={16} /></button>
      </div>
    </div>
    <div className="calendar-month-scroll" role="region" aria-label="Monthly publishing calendar" tabIndex={0}>
    <div className="calendar-month-grid">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((weekday) => <div className="calendar-weekday" key={weekday}>{weekday}</div>)}
      {cells.map((day, index) => {
        if (day === null) return <div className="calendar-day calendar-day-empty" key={`blank-${index}`} />;
        const key = dayKey(day);
        const dayEvents = eventsForDay(key);
        const isSelected = key === selectedDay;
        return <button type="button" key={key} className={`calendar-day${isSelected ? " selected" : ""}`} onClick={() => setSelectedDay(key)} aria-pressed={isSelected}>
          <span className="calendar-day-number">{day}</span>
          <span className="calendar-day-events">
            {dayEvents.slice(0, 3).map((event) => <span className={`calendar-event-chip ${event.status === "Published" ? "published" : event.status === "Needs attention" ? "failed" : "scheduled"}`} key={event.id}>{event.title}</span>)}
            {dayEvents.length > 3 ? <span className="calendar-more">+{dayEvents.length - 3} more</span> : null}
          </span>
        </button>;
      })}
    </div>
    </div>
    <div className="calendar-day-detail">
      <h3>{new Date(`${selectedDay}T12:00:00`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", month: "long", day: "numeric" })}</h3>
      {selectedEvents.length ? selectedEvents.map((event) => <article className="calendar-event-row" key={event.id}>
        <div className="calendar-event-time">{new Date(event.date).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}</div>
        <div className="calendar-event-copy"><strong>{event.title}</strong><span className="muted">{event.channelTitle}</span></div>
        <span className={`pill ${event.status === "Published" || event.status === "Uploaded to YouTube" ? "green" : event.status === "Needs attention" ? "slate" : "purple"}`}>{event.status}</span>
        {event.url ? <a className="icon-btn" href={event.url} target="_blank" rel="noreferrer" aria-label="Open YouTube video"><ExternalLink size={15} /></a> : null}
      </article>) : <p className="muted">No videos scheduled or published on this day.</p>}
    </div>
  </section>;
};
