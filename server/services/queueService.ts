import crypto from "node:crypto";
import { readDb, updateDb } from "../db/store";
import type { PublishingJobDoc } from "../types/automation";
import { dispatchWorkspaceWebhook } from "./webhookService";
import { isYouTubeVideoPublic, makeScheduledYouTubeVideoPublicNow, uploadVideoToYouTube } from "./youtubeService";
import { runMetaPublishingJob } from "./metaService";

const activeChannelWorkers = new Set<string>();
const activeMetaJobs = new Set<string>();

function workerLockKey(workspaceId: string, channelKey: string): string {
  return `${workspaceId}:${channelKey}`;
}

export function getLastScheduledTimestampMs(workspaceId: string, channelKey: string): number {
  const db = readDb();
  const now = Date.now();
  let maxMs = 0;

  for (const job of db.publishing_jobs) {
    if (job.workspaceId !== workspaceId || job.channelKey !== channelKey) continue;
    if (job.status === "failed" || job.status === "published") continue;
    const t = Date.parse(job.publishAt);
    if (Number.isFinite(t) && t > now && t > maxMs) maxMs = t;
  }

  for (const proj of db.video_projects) {
    if (proj.workspaceId !== workspaceId || proj.channelKey !== channelKey) continue;
    if (proj.status === "published" || !proj.seo?.publishAtIso) continue;
    const t = Date.parse(proj.seo.publishAtIso);
    if (Number.isFinite(t) && t > now && t > maxMs) maxMs = t;
  }

  return maxMs;
}

export function resolveBatchFirstPublishAt(opts: {
  workspaceId: string;
  channelKey: string;
  intervalMinutes: number;
  startMode?: "after_last" | "now" | "custom";
  startDate?: string;
  timeIst?: string;
}): Date {
  const now = Date.now();
  const gapMs = Math.max(5, opts.intervalMinutes) * 60_000;
  const mode = opts.startMode || "after_last";

  if (mode === "after_last") {
    const lastMs = getLastScheduledTimestampMs(opts.workspaceId, opts.channelKey);
    if (lastMs > now) {
      return new Date(lastMs + gapMs);
    }
    return new Date(now + 15 * 60_000);
  }

  if (mode === "now" || !opts.startDate) {
    return new Date(now + 15 * 60_000);
  }

  const [year, month, day] = opts.startDate.split("-").map(Number);
  const [hour, minute] = (opts.timeIst || "18:00").split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000);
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
    const isScheduledForFuture = new Date(job.publishAt).getTime() > Date.now() + 60_000;
    const isPublishedNow = !isScheduledForFuture && result.privacyStatus === job.metadata.privacyStatus;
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

    return readDb().publishing_jobs.find((j) => j._id === jobId)!;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isQuotaError =
      message.includes("uploadLimitExceeded") ||
      message.includes("quotaExceeded") ||
      message.includes("exceeded the number of videos") ||
      message.includes("exceeded upload limit");
    const isInvalidGrant = /invalid_grant/i.test(message);
    const friendlyError = isQuotaError
      ? "YouTube daily upload limit reached (uploadLimitExceeded). Studio will safely hold this video and auto-resume uploading when YouTube quota resets."
      : isInvalidGrant
        ? "YouTube authorization expired or revoked by Google (invalid_grant). Please reconnect your YouTube channel in Channels settings to re-authorize."
        : message;

    updateDb((draft) => {
      const idx = draft.publishing_jobs.findIndex((j) => j._id === jobId);
      if (idx >= 0) {
        draft.publishing_jobs[idx] = {
          ...draft.publishing_jobs[idx],
          // If YouTube daily limit was reached, keep scheduled so it automatically resumes
          status: isQuotaError ? "scheduled" : "failed",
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
  setInterval(() => {
    const db = readDb();
    const now = Date.now();
    for (const job of (db.social_publishing_jobs || []).filter((item) => item.status === "scheduled" && Date.parse(item.publishAt) <= now && !activeMetaJobs.has(item._id))) {
      activeMetaJobs.add(job._id);
      runMetaPublishingJob(job._id, job.workspaceId).catch((error) => console.error(`[Scheduler] Meta job ${job._id} failed:`, error)).finally(() => activeMetaJobs.delete(job._id));
    }
    const enabledWorkspaces = new Set(
      db.automation_settings
        .filter((s) => s.schedulerRunning && s.publishingMode === "fully-automatic")
        .map((s) => s.workspaceId),
    );
    const activeSubscriptions = new Set(
      db.workspaces
        .filter((w) => w.subscriptionStatus !== "canceled")
        .map((w) => w._id),
    );

    // Just-In-Time (JIT) Upload Buffer: Upload to YouTube 1 hour before scheduled release time.
    // Future videos wait in Studio queue so YouTube's daily upload limit (uploadLimitExceeded) is NEVER hit!
    const JIT_UPLOAD_WINDOW_MS = 60 * 60 * 1000;
    // Daily channel upload safety limit (max 8 uploads per 24 hours per channel)
    const MAX_DAILY_UPLOADS_PER_CHANNEL = 8;
    const oneDayAgo = now - 24 * 60 * 60 * 1000;

    const recentUploadCountByChannel = new Map<string, number>();
    for (const j of db.publishing_jobs) {
      if (j.youtubeVideoId && Date.parse(j.updatedAt) >= oneDayAgo) {
        const key = workerLockKey(j.workspaceId, j.channelKey);
        recentUploadCountByChannel.set(key, (recentUploadCountByChannel.get(key) || 0) + 1);
      }
    }

    const dueJobs = db.publishing_jobs.filter(
      (j) =>
        enabledWorkspaces.has(j.workspaceId) &&
        activeSubscriptions.has(j.workspaceId) &&
        (j.status === "scheduled" || j.status === "ready") &&
        !j.youtubeVideoId &&
        // Just-in-time: only pick up jobs scheduled within the next 60 minutes (or due now)
        Number.isFinite(Date.parse(j.publishAt)) && Date.parse(j.publishAt) <= now + JIT_UPLOAD_WINDOW_MS &&
        !activeChannelWorkers.has(workerLockKey(j.workspaceId, j.channelKey)) &&
        ((recentUploadCountByChannel.get(workerLockKey(j.workspaceId, j.channelKey)) || 0) < MAX_DAILY_UPLOADS_PER_CHANNEL),
    );
    const dueScheduledUploads = db.publishing_jobs.filter((job) =>
      job.status === "scheduled" &&
      Boolean(job.youtubeVideoId) &&
      Date.parse(job.publishAt) <= now &&
      !activeChannelWorkers.has(workerLockKey(job.workspaceId, job.channelKey)),
    );
    for (const job of dueScheduledUploads) {
      activeChannelWorkers.add(workerLockKey(job.workspaceId, job.channelKey));
      isYouTubeVideoPublic(job).then((published) => {
        if (!published) return;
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
      }).catch((error) => console.error(`[Scheduler] Could not reconcile YouTube schedule ${job._id}:`, error))
        .finally(() => activeChannelWorkers.delete(workerLockKey(job.workspaceId, job.channelKey)));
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
  }, 30_000);
}
