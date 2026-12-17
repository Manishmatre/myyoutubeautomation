import crypto from "node:crypto";
import { readDb, updateDb } from "../db/store";
import type { PublishingJobDoc, YoutubeChannelDoc } from "../types/automation";
import { dispatchWorkspaceWebhook } from "./webhookService";
import { isYouTubeVideoPublic, makeScheduledYouTubeVideoPublicNow, postFirstCommentOnYouTube, uploadVideoToYouTube } from "./youtubeService";
import { makeSocialJob, runMetaPublishingJob } from "./metaService";
import { scoreTitleAndGenerateFirstComment } from "./groqMetadataService";

const activeChannelWorkers = new Set<string>();
const activeMetaJobs = new Set<string>();
const channelQuotaCooldownUntil = new Map<string, number>();
const jobRetryAfter = new Map<string, number>();
const publicationCheckAfter = new Map<string, number>();

function workerLockKey(workspaceId: string, channelKey: string): string {
  return `${workspaceId}:${channelKey}`;
}

function isTransientNetworkError(message: string): boolean {
  return /ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|socket hang up|network|fetch failed|client network socket disconnected/i.test(message);
}

const IST_OFFSET_MS = 330 * 60_000;

export function toIstDateKey(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function buildIstDayTimestamp(dateKey: string, timeIst: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = (timeIst || "09:00").split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh || 0, mm || 0) - IST_OFFSET_MS;
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function getChannelDayScheduleCounts(
  workspaceId: string,
  channelKey: string,
): { dayCounts: Map<string, number>; lastFutureMs: number; lastAnyMs: number } {
  const db = readDb();
  const now = Date.now();
  const dayCounts = new Map<string, number>();
  const seenProjectIds = new Set<string>();
  let lastFutureMs = 0;
  let lastAnyMs = 0;

  const recordSlot = (iso: string | null | undefined, projectId?: string) => {
    if (!iso) return;
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return;
    if (projectId) {
      if (seenProjectIds.has(projectId)) return;
      seenProjectIds.add(projectId);
    }
    const dayKey = toIstDateKey(t);
    dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
    if (t > lastAnyMs) lastAnyMs = t;
    if (t > now && t > lastFutureMs) lastFutureMs = t;
  };

  for (const job of db.publishing_jobs) {
    if (job.workspaceId !== workspaceId || job.channelKey !== channelKey) continue;
    if (job.status === "failed") continue;
    recordSlot(job.publishAt, job.projectId);
  }

  for (const proj of db.video_projects) {
    if (proj.workspaceId !== workspaceId || proj.channelKey !== channelKey) continue;
    if (!proj.seo?.publishAtIso) continue;
    recordSlot(proj.seo.publishAtIso, proj._id);
  }

  for (const hist of db.publishing_history) {
    if (hist.workspaceId !== workspaceId || hist.channelKey !== channelKey) continue;
    recordSlot(hist.publishAt || hist.publishedAt, hist.jobId);
  }

  return { dayCounts, lastFutureMs, lastAnyMs };
}

export function getLastScheduledTimestampMs(workspaceId: string, channelKey: string): number {
  return getChannelDayScheduleCounts(workspaceId, channelKey).lastFutureMs;
}

export function resolveBatchFirstPublishAt(opts: {
  workspaceId: string;
  channelKey: string;
  intervalMinutes: number;
  startMode?: "after_last" | "now" | "custom";
  startDate?: string;
  timeIst?: string;
}): Date {
  const slots = allocateChannelScheduleSlots({ ...opts, count: 1 });
  return new Date(slots[0]);
}

const PEAK_IST_SLOTS = ["09:00", "12:15", "15:30", "18:30", "20:30", "22:00"] as const;

export function allocateChannelScheduleSlots(opts: {
  workspaceId: string;
  channelKey: string;
  count: number;
  intervalMinutes: number;
  startMode?: "after_last" | "now" | "custom" | "peak_hours";
  startDate?: string;
  timeIst?: string;
}): string[] {
  const db = readDb();
  const now = Date.now();
  const channel = db.youtube_channels.find(
    (c) => c.workspaceId === opts.workspaceId && c.channelKey === opts.channelKey,
  );
  const dailyLimit = Math.max(1, channel?.dailyLimit || 8);
  const preferredStartTimeIst = channel?.preferredStartTimeIst || opts.timeIst || "09:00";
  const effectiveInterval = opts.intervalMinutes || (channel?.uploadGapHours ? channel.uploadGapHours * 60 : 180);
  const gapMs = Math.max(5, effectiveInterval) * 60_000;
  const mode = opts.startMode || "after_last";
  const usePeakHours = mode === "peak_hours" || (mode === "after_last" && channel?.schedulingStrategy === "peak_hours");

  const { dayCounts, lastFutureMs } = getChannelDayScheduleCounts(opts.workspaceId, opts.channelKey);
  const total = Math.max(1, opts.count);

  if (usePeakHours) {
    const minAnchorMs = Math.max(now + 15 * 60_000, lastFutureMs > now ? lastFutureMs + 45 * 60_000 : now + 15 * 60_000);
    const startDayKey = toIstDateKey(minAnchorMs);
    const peakSlots: string[] = [];
    for (let dayOffset = 0; dayOffset < 365 && peakSlots.length < total; dayOffset++) {
      const dayKey = addDaysToDateKey(startDayKey, dayOffset);
      if ((dayCounts.get(dayKey) || 0) >= dailyLimit) continue;
      for (const hhmm of PEAK_IST_SLOTS) {
        if ((dayCounts.get(dayKey) || 0) >= dailyLimit) break;
        const candidateMs = buildIstDayTimestamp(dayKey, hhmm);
        if (candidateMs < minAnchorMs) continue;
        dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
        peakSlots.push(new Date(candidateMs).toISOString());
        if (peakSlots.length >= total) break;
      }
    }
    if (peakSlots.length === total) return peakSlots;
  }

  let cursorMs: number;

  if (mode === "after_last" || mode === "peak_hours") {
    if (lastFutureMs > now) {
      cursorMs = lastFutureMs + gapMs;
    } else {
      const todayKey = toIstDateKey(now);
      if ((dayCounts.get(todayKey) || 0) >= dailyLimit) {
        const nextDayKey = addDaysToDateKey(todayKey, 1);
        cursorMs = Math.max(now + 15 * 60_000, buildIstDayTimestamp(nextDayKey, preferredStartTimeIst));
      } else {
        cursorMs = now + 15 * 60_000;
      }
    }
  } else if (mode === "now" || !opts.startDate) {
    cursorMs = now + 15 * 60_000;
  } else {
    cursorMs = buildIstDayTimestamp(opts.startDate, opts.timeIst || "18:00");
  }

  const slots: string[] = [];
  for (let i = 0; i < total; i++) {
    if (mode !== "now") {
      // Advance to the next IST calendar date whenever the current date already meets the channel's dailyLimit
      let safety = 0;
      while ((dayCounts.get(toIstDateKey(cursorMs)) || 0) >= dailyLimit && safety < 365) {
        const nextDayKey = addDaysToDateKey(toIstDateKey(cursorMs), 1);
        const nextDayStartMs = buildIstDayTimestamp(nextDayKey, preferredStartTimeIst);
        const prevSlotMs = slots.length > 0 ? Date.parse(slots[slots.length - 1]) + gapMs : now + 15 * 60_000;
        cursorMs = Math.max(nextDayStartMs, prevSlotMs);
        safety++;
      }
    }
    const dayKey = toIstDateKey(cursorMs);
    dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
    slots.push(new Date(cursorMs).toISOString());
    cursorMs += gapMs;
  }

  return slots;
}

export async function triggerAutoFirstComment(job: PublishingJobDoc, channel?: YoutubeChannelDoc): Promise<void> {
  if (!channel?.autoPinComment || !job.youtubeVideoId) return;
  try {
    let commentText = channel.firstCommentTemplate?.trim();
    if (!commentText) {
      const scored = await scoreTitleAndGenerateFirstComment({
        title: job.metadata.title,
        description: job.metadata.description,
        niche: channel.niche,
      });
      commentText = scored.firstComment;
    }
    if (commentText) {
      await postFirstCommentOnYouTube(job, commentText);
    }
  } catch {
    // Non-blocking best-effort comment
  }
}

export function enqueueCrossPostJobsForChannelVideo(opts: {
  workspaceId: string;
  channelKey: string;
  videoId: string;
  title: string;
  caption: string;
  publishAt: string;
}): number {
  const db = readDb();
  const channel = db.youtube_channels.find(
    (c) => c.workspaceId === opts.workspaceId && c.channelKey === opts.channelKey,
  );
  const targetAccountIds = channel?.crossPostAccountIds || [];
  if (targetAccountIds.length === 0) return 0;

  const connectedAccounts = (db.social_accounts || []).filter(
    (acc) => acc.workspaceId === opts.workspaceId && targetAccountIds.includes(acc._id),
  );
  if (connectedAccounts.length === 0) return 0;

  let added = 0;
  updateDb((draft) => {
    draft.social_publishing_jobs ||= [];
    for (const acc of connectedAccounts) {
      const duplicate = draft.social_publishing_jobs.some(
        (j) => j.workspaceId === opts.workspaceId && j.accountId === acc._id && j.videoId === opts.videoId,
      );
      if (duplicate) continue;
      draft.social_publishing_jobs.unshift(
        makeSocialJob({
          workspaceId: opts.workspaceId,
          accountId: acc._id,
          platform: acc.platform,
          videoId: opts.videoId,
          title: opts.title.slice(0, 250),
          caption: opts.caption.slice(0, 2200),
          publishAt: opts.publishAt,
        }),
      );
      added++;
    }
  });
  return added;
}

export function enqueuePublishingJob(input: {
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly projectId: string;
  readonly videoId: string;
  readonly publishAt: string;
  readonly metadata?: Partial<PublishingJobDoc["metadata"]>;
}): PublishingJobDoc {
  const db = readDb();
  const project = db.video_projects.find(
    (p) => p._id === input.projectId && p.workspaceId === input.workspaceId,
  );
  const video = db.rendered_videos.find(
    (v) => v._id === input.videoId && v.workspaceId === input.workspaceId,
  );
  if (!project || !video) {
    throw new Error("Project or rendered video not found in workspace");
  }

  // Unique idempotency key preventing duplicate uploads on retry/restart
  const jobKey = `${input.workspaceId}:${input.channelKey}:${input.videoId}:${input.publishAt.slice(0, 16)}`;
  const existing = db.publishing_jobs.find((j) => j.jobKey === jobKey);
  if (existing) {
    return existing;
  }

  const nowIso = new Date().toISOString();
  const job: PublishingJobDoc = {
    _id: `job_${crypto.randomUUID().slice(0, 8)}`,
    workspaceId: input.workspaceId,
    jobKey,
    channelKey: input.channelKey,
    projectId: input.projectId,
    videoId: input.videoId,
    format: project.format,
    status: "scheduled",
    publishAt: input.publishAt,
    metadata: {
      title: input.metadata?.title ?? project.seo.title,
      description: input.metadata?.description ?? project.seo.description,
      tags: input.metadata?.tags ?? project.seo.tags,
      categoryId: project.seo.categoryId,
      privacyStatus: input.metadata?.privacyStatus ?? project.seo.privacyStatus,
    },
    youtubeVideoId: null,
    youtubeUrl: null,
    retryCount: 0,
    uploadProgressPct: 0,
    lastError: null,
    simulated: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  updateDb((draft) => {
    draft.publishing_jobs.unshift(job);
    const pIdx = draft.video_projects.findIndex(
      (p) => p._id === project._id && p.workspaceId === input.workspaceId,
    );
    if (pIdx >= 0) {
      draft.video_projects[pIdx] = {
        ...draft.video_projects[pIdx],
        status: "queued",
        seo: {
          ...draft.video_projects[pIdx].seo,
          publishAtIso: input.publishAt,
        },
      };
    }
  });

  return job;
}

export async function processPublishingJob(
  jobId: string,
  workspaceId?: string,
): Promise<PublishingJobDoc> {
  const db = readDb();
  const job = db.publishing_jobs.find(
    (j) => j._id === jobId && (!workspaceId || j.workspaceId === workspaceId),
  );
  if (!job) {
    throw new Error(`Publishing job ${jobId} not found`);
  }
  if (job.youtubeVideoId) {
    return job;
  }
  const lockKey = workerLockKey(job.workspaceId, job.channelKey);
  if (activeChannelWorkers.has(lockKey)) {
    throw new Error(`Channel worker ${job.channelKey} is currently busy`);
  }

  const video = db.rendered_videos.find(
    (v) => v._id === job.videoId && v.workspaceId === job.workspaceId,
  );
  if (!video) {
    throw new Error(`Rendered video ${job.videoId} missing`);
  }

  activeChannelWorkers.add(lockKey);
  updateDb((draft) => {
    const idx = draft.publishing_jobs.findIndex((j) => j._id === jobId);
    if (idx >= 0) {
      draft.publishing_jobs[idx] = {
        ...draft.publishing_jobs[idx],
        status: "uploading",
        uploadProgressPct: 5,
        updatedAt: new Date().toISOString(),
      };
    }
  });

  try {
    const result = await uploadVideoToYouTube(
      job,
      video.mp4Path,
      video.thumbnailPath,
      (pct) => {
        updateDb((draft) => {
          const idx = draft.publishing_jobs.findIndex((j) => j._id === jobId);
          if (idx >= 0) {
            draft.publishing_jobs[idx] = {
              ...draft.publishing_jobs[idx],
              uploadProgressPct: pct,
              updatedAt: new Date().toISOString(),
            };
          }
        });
      },
    );

    const nowIso = new Date().toISOString();
    channelQuotaCooldownUntil.delete(lockKey);
    jobRetryAfter.delete(jobId);
    const publishAtMs = Date.parse(job.publishAt);
    const isScheduledForFuture = Number.isFinite(publishAtMs) && publishAtMs > Date.now() + 60_000;
    const expectedImmediatePrivacy = Number.isFinite(publishAtMs) && publishAtMs <= Date.now() + 60_000 && job.metadata.privacyStatus === "private"
      ? "public"
      : job.metadata.privacyStatus;
    const isPublishedNow = !isScheduledForFuture && result.privacyStatus === expectedImmediatePrivacy;
    const needsVisibilityAction = !isScheduledForFuture && !isPublishedNow;
    const channel = readDb().youtube_channels.find(
      (c) =>
        c.workspaceId === job.workspaceId && c.channelKey === job.channelKey,
    );

    updateDb((draft) => {
      const idx = draft.publishing_jobs.findIndex((j) => j._id === jobId);
      if (idx >= 0) {
        draft.publishing_jobs[idx] = {
          ...draft.publishing_jobs[idx],
          status: isScheduledForFuture ? "scheduled" : isPublishedNow ? "published" : "ready",
          youtubeVideoId: result.youtubeVideoId,
          youtubeUrl: result.youtubeUrl,
          simulated: result.simulated,
          uploadProgressPct: 100,
          lastError: result.thumbnailWarning,
          updatedAt: nowIso,
        };
      }

      const pIdx = draft.video_projects.findIndex((p) => p._id === job.projectId);
      if (pIdx >= 0) {
        draft.video_projects[pIdx] = {
          ...draft.video_projects[pIdx],
          status: isScheduledForFuture || needsVisibilityAction ? "queued" : "published",
        };
      }

      if (!needsVisibilityAction) draft.publishing_history.unshift({
          _id: `hist_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId: job.workspaceId,
          jobId: job._id,
          channelKey: job.channelKey,
          channelTitle: channel?.channelTitle ?? job.channelKey,
          title: job.metadata.title,
          format: job.format,
          youtubeVideoId: result.youtubeVideoId,
          youtubeUrl: result.youtubeUrl,
          privacyStatus: isScheduledForFuture ? job.metadata.privacyStatus : result.privacyStatus,
          publishAt: job.publishAt,
          publishedAt: isScheduledForFuture ? job.publishAt : nowIso,
          simulated: result.simulated,
          analytics: { views: 0, likes: 0, comments: 0, ctrPercent: 0 },
        });
    });

    if (!needsVisibilityAction) void dispatchWorkspaceWebhook(job.workspaceId, isScheduledForFuture ? "video.scheduled" : "video.published", {
        jobId: job._id,
        channelKey: job.channelKey,
        youtubeVideoId: result.youtubeVideoId,
        youtubeUrl: result.youtubeUrl,
        simulated: result.simulated,
      });
    if (isPublishedNow) {
      void triggerAutoFirstComment(
        { ...job, youtubeVideoId: result.youtubeVideoId, youtubeUrl: result.youtubeUrl },
        channel,
      );
    }

    return readDb().publishing_jobs.find((j) => j._id === jobId)!;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isQuotaError =
      message.includes("uploadLimitExceeded") ||
      message.includes("quotaExceeded") ||
      message.includes("exceeded the number of videos") ||
      message.includes("exceeded upload limit");
    const isNetworkError = isTransientNetworkError(message);
    const isInvalidGrant = /invalid_grant/i.test(message);
    const friendlyError = isQuotaError
      ? "YouTube daily upload limit reached (uploadLimitExceeded). Remaining videos will stay scheduled and auto-resume pre-uploading when YouTube quota resets."
      : isNetworkError
        ? "Internet disconnected or unstable during upload. Will automatically resume pre-uploading to YouTube once reconnected."
        : isInvalidGrant
          ? "YouTube authorization expired or revoked by Google (invalid_grant). Please reconnect your YouTube channel in Channels settings to re-authorize."
          : message;

    if (isQuotaError) {
      channelQuotaCooldownUntil.set(lockKey, Date.now() + 4 * 60 * 60_000);
    } else if (isNetworkError) {
      jobRetryAfter.set(jobId, Date.now() + 60_000);
    }

    updateDb((draft) => {
      const idx = draft.publishing_jobs.findIndex((j) => j._id === jobId);
      if (idx >= 0) {
        draft.publishing_jobs[idx] = {
          ...draft.publishing_jobs[idx],
          // Keep scheduled on quota limit or transient internet disconnection so it auto-resumes
          status: isQuotaError || isNetworkError ? "scheduled" : "failed",
          uploadProgressPct: isQuotaError || isNetworkError ? 0 : draft.publishing_jobs[idx].uploadProgressPct,
          retryCount: draft.publishing_jobs[idx].retryCount + 1,
          lastError: friendlyError,
          updatedAt: new Date().toISOString(),
        };
      }
      if (isInvalidGrant) {
        draft.youtube_tokens = draft.youtube_tokens.filter(
          (t) => !(t.channelKey === job.channelKey && t.workspaceId === job.workspaceId),
        );
        const chIdx = draft.youtube_channels.findIndex(
          (c) => c.channelKey === job.channelKey && c.workspaceId === job.workspaceId,
        );
        if (chIdx >= 0) {
          draft.youtube_channels[chIdx] = {
            ...draft.youtube_channels[chIdx],
            connected: false,
            updatedAt: new Date().toISOString(),
          };
        }
      }
    });
    throw err;
  } finally {
    activeChannelWorkers.delete(lockKey);
  }
}

export function triggerDueChannelUpload(
  workspaceId: string,
  channelKey?: string,
  forceResetCooldown = false,
): { readonly queuedCount: number } {
  const db = readDb();
  const now = Date.now();
  const oneDayAgo = now - 24 * 60 * 60 * 1000;

  const dueJobs = db.publishing_jobs.filter((j) => {
    if (j.workspaceId !== workspaceId) return false;
    if (channelKey && j.channelKey !== channelKey) return false;
    if ((j.status !== "scheduled" && j.status !== "ready") || j.youtubeVideoId) return false;
    const ch = db.youtube_channels.find((c) => c.workspaceId === j.workspaceId && c.channelKey === j.channelKey);
    const leadMs = Math.max(15, ch?.uploadLeadMinutes ?? 60) * 60_000;
    const t = Date.parse(j.publishAt);
    return Number.isFinite(t) && t <= now + leadMs;
  });

  const channelKeys = [...new Set(dueJobs.map((j) => j.channelKey))];
  let startedCount = 0;
  for (const chKey of channelKeys) {
    const lockKey = workerLockKey(workspaceId, chKey);
    if (forceResetCooldown) {
      channelQuotaCooldownUntil.delete(lockKey);
      for (const j of dueJobs) {
        if (j.channelKey === chKey) jobRetryAfter.delete(j._id);
      }
    }
    if (activeChannelWorkers.has(lockKey)) continue;
    const ch = db.youtube_channels.find((c) => c.workspaceId === workspaceId && c.channelKey === chKey);
    const hasToken = db.youtube_tokens.some((t) => t.workspaceId === workspaceId && t.channelKey === chKey);
    if (!ch?.connected || !hasToken) continue;

    const dailyLimit = Math.max(1, ch.dailyLimit || 8);
    const recentCount = db.publishing_jobs.filter(
      (j) => j.workspaceId === workspaceId && j.channelKey === chKey && j.youtubeVideoId && Date.parse(j.updatedAt) >= oneDayAgo,
    ).length;
    if (recentCount >= dailyLimit) continue;

    const firstDue = dueJobs
      .filter((j) => j.channelKey === chKey)
      .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt))[0];
    if (firstDue) {
      startedCount++;
      void processPublishingJob(firstDue._id, workspaceId).catch(() => {});
    }
  }
  return { queuedCount: startedCount };
}

export async function publishJobNow(jobId: string, workspaceId: string): Promise<PublishingJobDoc> {
  const job = readDb().publishing_jobs.find((item) => item._id === jobId && item.workspaceId === workspaceId);
  if (!job) throw new Error("Publishing job not found in this workspace.");
  if (job.status === "published") return job;
  if (job.status === "uploading") throw new Error("This video is already uploading. Wait for that upload to finish.");
  const nowIso = new Date().toISOString();
  const immediateJob: PublishingJobDoc = { ...job, publishAt: nowIso, metadata: { ...job.metadata, privacyStatus: "public" }, status: "ready", lastError: null, updatedAt: nowIso };
  if (!job.youtubeVideoId) {
    updateDb((draft) => {
      const index = draft.publishing_jobs.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId);
      if (index >= 0) draft.publishing_jobs[index] = immediateJob;
    });
    return processPublishingJob(jobId, workspaceId);
  }

  const lockKey = workerLockKey(workspaceId, job.channelKey);
  if (activeChannelWorkers.has(lockKey)) throw new Error("This channel is processing another upload. Try again in a moment.");
  activeChannelWorkers.add(lockKey);
  updateDb((draft) => {
    const index = draft.publishing_jobs.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId);
    if (index >= 0) draft.publishing_jobs[index] = immediateJob;
  });
  try {
    await makeScheduledYouTubeVideoPublicNow(immediateJob);
    const channel = readDb().youtube_channels.find((item) => item.workspaceId === workspaceId && item.channelKey === job.channelKey);
    updateDb((draft) => {
      const index = draft.publishing_jobs.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId);
      if (index >= 0) draft.publishing_jobs[index] = { ...immediateJob, status: "published", uploadProgressPct: 100, updatedAt: new Date().toISOString() };
      const projectIndex = draft.video_projects.findIndex((item) => item._id === job.projectId && item.workspaceId === workspaceId);
      if (projectIndex >= 0) draft.video_projects[projectIndex] = { ...draft.video_projects[projectIndex], status: "published", seo: { ...draft.video_projects[projectIndex].seo, privacyStatus: "public", publishAtIso: null } };
      const historyIndex = draft.publishing_history.findIndex((item) => item.jobId === jobId && item.workspaceId === workspaceId);
      if (historyIndex >= 0) draft.publishing_history[historyIndex] = { ...draft.publishing_history[historyIndex], privacyStatus: "public", publishAt: nowIso, publishedAt: nowIso };
      else draft.publishing_history.unshift({
        _id: `hist_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        jobId,
        channelKey: job.channelKey,
        channelTitle: channel?.channelTitle ?? job.channelKey,
        title: immediateJob.metadata.title,
        format: job.format,
        youtubeVideoId: job.youtubeVideoId!,
        youtubeUrl: job.youtubeUrl ?? `https://www.youtube.com/watch?v=${job.youtubeVideoId}`,
        privacyStatus: "public",
        publishAt: nowIso,
        publishedAt: nowIso,
        simulated: job.simulated,
        analytics: { views: 0, likes: 0, comments: 0, ctrPercent: 0 },
      });
    });
    void dispatchWorkspaceWebhook(workspaceId, "video.published", { jobId, channelKey: job.channelKey, youtubeVideoId: job.youtubeVideoId, youtubeUrl: job.youtubeUrl, simulated: job.simulated });
    void triggerAutoFirstComment(immediateJob, channel);
    return readDb().publishing_jobs.find((item) => item._id === jobId && item.workspaceId === workspaceId)!;
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    const isInvalidGrant = /invalid_grant/i.test(errorMsg);
    const friendlyError = isInvalidGrant
      ? "YouTube authorization expired or revoked by Google (invalid_grant). Please reconnect your YouTube channel in Channels settings to re-authorize."
      : errorMsg;
    updateDb((draft) => {
      const index = draft.publishing_jobs.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId);
      if (index >= 0) {
        draft.publishing_jobs[index] = {
          ...draft.publishing_jobs[index],
          status: "failed",
          retryCount: draft.publishing_jobs[index].retryCount + 1,
          lastError: friendlyError,
          updatedAt: new Date().toISOString(),
        };
      }
      if (isInvalidGrant) {
        draft.youtube_tokens = draft.youtube_tokens.filter(
          (t) => !(t.channelKey === job.channelKey && t.workspaceId === workspaceId),
        );
        const chIdx = draft.youtube_channels.findIndex(
          (c) => c.channelKey === job.channelKey && c.workspaceId === workspaceId,
        );
        if (chIdx >= 0) {
          draft.youtube_channels[chIdx] = {
            ...draft.youtube_channels[chIdx],
            connected: false,
            updatedAt: new Date().toISOString(),
          };
        }
      }
    });
    throw error;
  } finally {
    activeChannelWorkers.delete(lockKey);
  }
}

export function startAutomationScheduler(): void {
  const scheduleTick = () => {
    const db = readDb();
    const now = Date.now();
    for (const job of (db.social_publishing_jobs || []).filter((item) => item.status === "scheduled" && Date.parse(item.publishAt) <= now && !activeMetaJobs.has(item._id))) {
      activeMetaJobs.add(job._id);
      runMetaPublishingJob(job._id, job.workspaceId).catch((error) => console.error(`[Scheduler] Meta job ${job._id} failed:`, error)).finally(() => activeMetaJobs.delete(job._id));
    }
    const activeSubscriptions = new Set(
      db.workspaces
        .filter((w) => w.subscriptionStatus !== "canceled")
        .map((w) => w._id),
    );

    // Recover uploads interrupted by a process/container restart. Upload progress updates
    // updatedAt, so only an upload with no progress for five minutes is considered stale.
    // YouTube has no idempotency key for videos.insert, so a crash after remote acceptance
    // but before saving its video ID can require manual duplicate cleanup.
    const staleUploadCutoff = now - 5 * 60_000;
    const staleUploadIds = db.publishing_jobs
      .filter((job) =>
        job.status === "uploading" &&
        !job.youtubeVideoId &&
        Date.parse(job.updatedAt) < staleUploadCutoff &&
        !activeChannelWorkers.has(workerLockKey(job.workspaceId, job.channelKey)),
      )
      .map((job) => job._id);
    if (staleUploadIds.length > 0) {
      updateDb((draft) => {
        const staleIds = new Set(staleUploadIds);
        draft.publishing_jobs = draft.publishing_jobs.map((job) =>
          staleIds.has(job._id) && job.status === "uploading" && !job.youtubeVideoId
            ? {
              ...job,
              status: "ready",
              uploadProgressPct: 0,
              retryCount: job.retryCount + 1,
              lastError: "Upload was interrupted before completion. The background scheduler is retrying it.",
              updatedAt: new Date().toISOString(),
            }
            : job,
        );
      });
    }
    const currentDb = staleUploadIds.length > 0 ? readDb() : db;

    // Strict Just-In-Time (JIT) Upload: ONLY upload to YouTube within the channel's lead window
    // (default 1 hour / 60 minutes before scheduled publishAt) and strictly respect per-channel dailyLimit.
    // Never bulk-upload all future scheduled videos at once.
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const channelConfigByKey = new Map<string, { leadMs: number; dailyLimit: number }>();
    for (const c of currentDb.youtube_channels) {
      const hasToken = currentDb.youtube_tokens.some((t) => t.workspaceId === c.workspaceId && t.channelKey === c.channelKey);
      if (c.connected && hasToken) {
        channelConfigByKey.set(workerLockKey(c.workspaceId, c.channelKey), {
          leadMs: Math.max(15, c.uploadLeadMinutes ?? 60) * 60_000,
          dailyLimit: Math.max(1, c.dailyLimit || 8),
        });
      }
    }

    const recentUploadCountByChannel = new Map<string, number>();
    for (const j of currentDb.publishing_jobs) {
      if (j.youtubeVideoId && Date.parse(j.updatedAt) >= oneDayAgo) {
        const key = workerLockKey(j.workspaceId, j.channelKey);
        recentUploadCountByChannel.set(key, (recentUploadCountByChannel.get(key) || 0) + 1);
      }
    }

    const dueJobs = currentDb.publishing_jobs
      .filter((j) => {
        const lockKey = workerLockKey(j.workspaceId, j.channelKey);
        const cfg = channelConfigByKey.get(lockKey);
        if (!cfg) return false;
        const publishMs = Date.parse(j.publishAt);
        const recentCount = recentUploadCountByChannel.get(lockKey) || 0;
        return (
          activeSubscriptions.has(j.workspaceId) &&
          (j.status === "scheduled" || j.status === "ready") &&
          !j.youtubeVideoId &&
          Number.isFinite(publishMs) &&
          publishMs <= now + cfg.leadMs &&
          recentCount < cfg.dailyLimit &&
          !activeChannelWorkers.has(lockKey) &&
          (channelQuotaCooldownUntil.get(lockKey) ?? 0) <= now &&
          (jobRetryAfter.get(j._id) ?? 0) <= now
        );
      })
      .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt));
    const dueScheduledUploads = currentDb.publishing_jobs
      .filter((job) =>
        job.status === "scheduled" &&
        Boolean(job.youtubeVideoId) &&
        Date.parse(job.publishAt) <= now &&
        (publicationCheckAfter.get(job._id) ?? 0) <= now &&
        !activeChannelWorkers.has(workerLockKey(job.workspaceId, job.channelKey)),
      )
      .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt));
    const nextReconciliationByChannel = new Map<string, (typeof dueScheduledUploads)[number]>();
    for (const job of dueScheduledUploads) {
      const key = workerLockKey(job.workspaceId, job.channelKey);
      if (!nextReconciliationByChannel.has(key)) nextReconciliationByChannel.set(key, job);
    }
    for (const job of nextReconciliationByChannel.values()) {
      const lockKey = workerLockKey(job.workspaceId, job.channelKey);
      activeChannelWorkers.add(lockKey);
      publicationCheckAfter.set(job._id, now + 60_000);
      isYouTubeVideoPublic(job).then((published) => {
        if (!published) return;
        publicationCheckAfter.delete(job._id);
        const publishedAt = new Date().toISOString();
        updateDb((draft) => {
          const jobIndex = draft.publishing_jobs.findIndex((item) => item._id === job._id && item.workspaceId === job.workspaceId);
          if (jobIndex >= 0) draft.publishing_jobs[jobIndex] = { ...draft.publishing_jobs[jobIndex], status: "published", updatedAt: publishedAt };
          const projectIndex = draft.video_projects.findIndex((item) => item._id === job.projectId && item.workspaceId === job.workspaceId);
          if (projectIndex >= 0) draft.video_projects[projectIndex] = { ...draft.video_projects[projectIndex], status: "published" };
          const historyIndex = draft.publishing_history.findIndex((item) => item.jobId === job._id && item.workspaceId === job.workspaceId);
          if (historyIndex >= 0) draft.publishing_history[historyIndex] = { ...draft.publishing_history[historyIndex], publishedAt };
        });
        void dispatchWorkspaceWebhook(job.workspaceId, "video.published", { jobId: job._id, channelKey: job.channelKey, youtubeVideoId: job.youtubeVideoId, youtubeUrl: job.youtubeUrl, simulated: job.simulated });
        const publishedChannel = readDb().youtube_channels.find((c) => c.workspaceId === job.workspaceId && c.channelKey === job.channelKey);
        void triggerAutoFirstComment(job, publishedChannel);
      }).catch((error) => console.error(`[Scheduler] Could not reconcile YouTube schedule ${job._id}:`, error))
        .finally(() => activeChannelWorkers.delete(lockKey));
    }
    const nextByChannel = new Map<string, (typeof dueJobs)[number]>();
    for (const job of dueJobs) {
      const key = workerLockKey(job.workspaceId, job.channelKey);
      if (!nextByChannel.has(key)) nextByChannel.set(key, job);
    }
    for (const job of nextByChannel.values()) {
      processPublishingJob(job._id).catch((err) => {
        console.error(`[Scheduler] Job ${job._id} failed:`, err);
      });
    }
  };
  // Catch up immediately after boot, then poll even when no creator is logged in.
  // Publishing runs on the VPS; an open browser is not required.
  scheduleTick();
  setInterval(scheduleTick, 10_000);
}
