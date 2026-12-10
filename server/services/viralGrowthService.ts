import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readDb, updateDb } from "../db/store";
import type { RenderedVideoDoc, VideoProjectDoc, WatchedSourceDoc } from "../types/automation";
import { sendEmail } from "./emailService";
import { scoreTitleAndGenerateFirstComment } from "./groqMetadataService";
import { importInstagramVideos } from "./instagramService";
import { allocateChannelScheduleSlots, enqueueCrossPostJobsForChannelVideo, enqueuePublishingJob, triggerDueChannelUpload } from "./queueService";
import { splitVideoIntoViralClips } from "./videoNormalization";

const activeWatchRuns = new Set<string>();

export async function runWatchedSourceSync(
  sourceId: string,
  workspaceId: string,
): Promise<{ importedCount: number; message: string }> {
  if (activeWatchRuns.has(sourceId)) {
    return { importedCount: 0, message: "Sync already running for this source." };
  }
  const source = readDb().watched_sources?.find(
    (s) => s._id === sourceId && s.workspaceId === workspaceId,
  );
  if (!source) {
    throw new Error("Watched Instagram source not found in this workspace.");
  }

  activeWatchRuns.add(sourceId);
  const nowIso = new Date().toISOString();
  try {
    const result = await importInstagramVideos({
      workspaceId,
      channelKey: source.channelKey,
      handle: source.handle,
      maxVideos: Math.max(1, Math.min(25, source.maxPerRun || 5)),
      allowDuplicates: false,
    });
    const imported = result.importedCount || 0;
    updateDb((draft) => {
      const idx = draft.watched_sources?.findIndex((s) => s._id === sourceId && s.workspaceId === workspaceId) ?? -1;
      if (idx >= 0 && draft.watched_sources) {
        draft.watched_sources[idx] = {
          ...draft.watched_sources[idx],
          lastCheckedAt: nowIso,
          lastImportedCount: imported,
          totalImported: (draft.watched_sources[idx].totalImported || 0) + imported,
          lastError: null,
          updatedAt: nowIso,
        };
      }
    });
    return {
      importedCount: imported,
      message: imported > 0
        ? `Auto-Watch imported & scheduled ${imported} new reel(s) from @${source.handle}.`
        : `No new unscheduled reels found for @${source.handle} right now.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isAllDup = /already scheduled|already imported/i.test(msg);
    updateDb((draft) => {
      const idx = draft.watched_sources?.findIndex((s) => s._id === sourceId && s.workspaceId === workspaceId) ?? -1;
      if (idx >= 0 && draft.watched_sources) {
        draft.watched_sources[idx] = {
          ...draft.watched_sources[idx],
          lastCheckedAt: nowIso,
          lastImportedCount: 0,
          lastError: isAllDup ? null : msg,
          updatedAt: nowIso,
        };
      }
    });
    if (isAllDup) {
      return { importedCount: 0, message: `All latest reels from @${source.handle} are already scheduled.` };
    }
    throw err;
  } finally {
    activeWatchRuns.delete(sourceId);
  }
}

export async function splitProjectIntoViralShorts(input: {
  workspaceId: string;
  projectId: string;
  channelKey?: string;
  clipCount?: number;
  clipDurationSec?: number;
}): Promise<{
  createdCount: number;
  clips: Array<{ projectId: string; title: string; publishAt: string; durationSec: number }>;
}> {
  const db = readDb();
  const sourceProject = db.video_projects.find(
    (p) => p._id === input.projectId && p.workspaceId === input.workspaceId,
  );
  const sourceVideo = db.rendered_videos.find(
    (v) => v.projectId === input.projectId && v.workspaceId === input.workspaceId,
  );
  if (!sourceProject || !sourceVideo || !fs.existsSync(sourceVideo.mp4Path)) {
    throw new Error("Source video file was not found in this workspace.");
  }

  const targetChannelKey = input.channelKey || sourceProject.channelKey;
  const channel = db.youtube_channels.find(
    (c) => c.workspaceId === input.workspaceId && c.channelKey === targetChannelKey,
  );
  if (!channel) {
    throw new Error("Target YouTube channel was not found.");
  }

  const outputDir = path.resolve(process.cwd(), "data", "uploads", input.workspaceId);
  const prefix = `split_${crypto.randomUUID().slice(0, 8)}`;
  const rawClips = await splitVideoIntoViralClips({
    sourcePath: sourceVideo.mp4Path,
    outputDir,
    prefix,
    clipCount: input.clipCount || 4,
    clipDurationSec: input.clipDurationSec || 42,
  });

  if (rawClips.length === 0) {
    throw new Error("Could not generate vertical clips from this video.");
  }

  const slots = allocateChannelScheduleSlots({
    workspaceId: input.workspaceId,
    channelKey: targetChannelKey,
    count: rawClips.length,
    intervalMinutes: (channel.uploadGapHours || 3) * 60,
    startMode: "after_last",
  });

  const scored = await scoreTitleAndGenerateFirstComment({
    title: sourceProject.seo.title || sourceProject.title,
    description: sourceProject.seo.description,
    niche: channel.niche,
  });

  const created: Array<{ projectId: string; title: string; publishAt: string; durationSec: number }> = [];
  const baseTitle = (sourceProject.seo.title || sourceProject.title).replace(/#Shorts/gi, "").trim().slice(0, 62);

  for (let i = 0; i < rawClips.length; i++) {
    const clip = rawClips[i];
    const clipProjectId = `upl_${crypto.randomUUID().slice(0, 12)}`;
    const clipVideoId = `vid_${crypto.randomUUID().slice(0, 8)}`;
    const finalPath = path.join(outputDir, `${clipProjectId}.mp4`);
    fs.renameSync(clip.filePath, finalPath);

    const suggested = scored.suggestions[i];
    const clipTitle = suggested
      ? suggested.slice(0, 100)
      : `${baseTitle} (Part ${i + 1}) #Shorts`.slice(0, 100);
    const publishAt = slots[i] || slots[slots.length - 1];
    const nowIso = new Date().toISOString();

    const project: VideoProjectDoc = {
      _id: clipProjectId,
      workspaceId: input.workspaceId,
      title: clipTitle,
      topic: `${sourceProject.topic} · Clip ${i + 1}`,
      niche: channel.niche || sourceProject.niche,
      format: "short",
      compositionId: "UploadedVideo",
      channelKey: targetChannelKey,
      hook: clipTitle,
      script: sourceProject.script || "",
      scenes: [],
      seo: {
        title: clipTitle,
        description: `${sourceProject.seo.description || clipTitle}\n\n#Shorts #Viral #Clips`.slice(0, 5000),
        tags: [...new Set([...(sourceProject.seo.tags || []), "Shorts", "Viral", "Clips"])].slice(0, 15),
        categoryId: sourceProject.seo.categoryId || "24",
        privacyStatus: channel.defaultPrivacy || "public",
        publishAtIso: publishAt,
      },
      status: "queued",
      createdAt: nowIso,
    };

    const rendered: RenderedVideoDoc = {
      _id: clipVideoId,
      workspaceId: input.workspaceId,
      projectId: clipProjectId,
      compositionId: "UploadedVideo",
      format: "short",
      mp4Path: finalPath,
      mp4Url: `/api/auto-publisher/media/${clipProjectId}`,
      thumbnailPath: null,
      thumbnailUrl: null,
      fileSizeMb: clip.fileSizeMb,
      durationSec: clip.durationSec,
      resolution: "1080x1920",
      fps: 30,
      renderedAt: nowIso,
    };

    updateDb((draft) => {
      draft.video_projects.unshift(project);
      draft.rendered_videos.unshift(rendered);
    });

    enqueuePublishingJob({
      workspaceId: input.workspaceId,
      channelKey: targetChannelKey,
      projectId: clipProjectId,
      videoId: clipVideoId,
      publishAt,
    });

    enqueueCrossPostJobsForChannelVideo({
      workspaceId: input.workspaceId,
      channelKey: targetChannelKey,
      videoId: clipVideoId,
      title: clipTitle,
      caption: project.seo.description,
      publishAt,
    });

    created.push({
      projectId: clipProjectId,
      title: clipTitle,
      publishAt,
      durationSec: clip.durationSec,
    });
  }

  triggerDueChannelUpload(input.workspaceId, targetChannelKey);
  return { createdCount: created.length, clips: created };
}

export async function sendTelegramAlert(
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ sent: boolean; error?: string }> {
  if (!botToken.trim() || !chatId.trim()) {
    return { sent: false, error: "Telegram bot token and chat ID are required." };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId.trim(),
        text,
        parse_mode: "HTML",
        disable_web_page_preview: false,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json()) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return { sent: false, error: data.description || `Telegram HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function dispatchViralMilestoneAlert(input: {
  workspaceId: string;
  title: string;
  views: number;
  youtubeUrl: string;
  channelTitle: string;
}): Promise<void> {
  const db = readDb();
  const settings = db.automation_settings.find((s) => s.workspaceId === input.workspaceId);
  const alerts = settings?.viralAlerts;
  if (!alerts) return;

  const message =
    `<b>Viral Milestone Hit!</b>\n` +
    `<b>${input.title}</b> (${input.channelTitle})\n` +
    `Crossed <b>${input.views.toLocaleString()} views</b>!\n` +
    `${input.youtubeUrl}`;

  if (alerts.telegramBotToken && alerts.telegramChatId) {
    await sendTelegramAlert(alerts.telegramBotToken, alerts.telegramChatId, message);
  }

  if (alerts.emailAlerts) {
    const ws = db.workspaces.find((w) => w._id === input.workspaceId);
    const owner = ws ? db.users.find((u) => u._id === ws.ownerUserId) : undefined;
    if (owner?.email) {
      await sendEmail({
        to: owner.email,
        subject: `Viral Alert: "${input.title}" crossed ${input.views.toLocaleString()} views!`,
        html: `<p>Your video <strong>${input.title}</strong> on <strong>${input.channelTitle}</strong> just crossed <strong>${input.views.toLocaleString()} views</strong>!</p><p><a href="${input.youtubeUrl}">Watch on YouTube</a></p>`,
        text: `${input.title} crossed ${input.views.toLocaleString()} views! Watch: ${input.youtubeUrl}`,
      });
    }
  }
}

export function scanAndAlertMilestones(): void {
  const db = readDb();
  for (const settings of db.automation_settings) {
    const alerts = settings.viralAlerts;
    if (!alerts || (!alerts.emailAlerts && (!alerts.telegramBotToken || !alerts.telegramChatId))) continue;
    const thresholds = [...(alerts.milestoneThresholds || [1000, 10000, 100000])].sort((a, b) => b - a);
    const alertedMap = { ...(alerts.alertedVideoMilestones || {}) };
    let changed = false;

    for (const hist of db.publishing_history) {
      if (hist.workspaceId !== settings.workspaceId || !hist.analytics?.views) continue;
      const reached = thresholds.find((t) => hist.analytics.views >= t);
      if (!reached) continue;
      const prev = alertedMap[hist.youtubeVideoId] || 0;
      if (reached > prev) {
        alertedMap[hist.youtubeVideoId] = reached;
        changed = true;
        void dispatchViralMilestoneAlert({
          workspaceId: settings.workspaceId,
          title: hist.title,
          views: reached,
          youtubeUrl: hist.youtubeUrl,
          channelTitle: hist.channelTitle,
        });
      }
    }

    if (changed) {
      updateDb((draft) => {
        const idx = draft.automation_settings.findIndex((s) => s._id === settings._id);
        if (idx >= 0) {
          draft.automation_settings[idx] = {
            ...draft.automation_settings[idx],
            viralAlerts: {
              ...draft.automation_settings[idx].viralAlerts,
              alertedVideoMilestones: alertedMap,
            },
          };
        }
      });
    }
  }
}

export function applyWorkspaceReferralBonus(
  newWorkspaceId: string,
  referralCode?: string,
): { applied: boolean; referrerWorkspaceId?: string } {
  const cleanCode = referralCode?.trim().toUpperCase();
  if (!cleanCode) return { applied: false };

  let applied = false;
  let referrerId: string | undefined;
  const nowIso = new Date().toISOString();

  updateDb((draft) => {
    const referrerIdx = draft.workspaces.findIndex(
      (w) => w._id !== newWorkspaceId && w.referralCode?.toUpperCase() === cleanCode,
    );
    const newWsIdx = draft.workspaces.findIndex((w) => w._id === newWorkspaceId);
    if (referrerIdx < 0 || newWsIdx < 0) return;

    const referrer = draft.workspaces[referrerIdx];
    const newWs = draft.workspaces[newWsIdx];
    if (newWs.referredByWorkspaceId) return;

    referrerId = referrer._id;
    const refNextBalance = (referrer.creditsBalance || 0) + 25;
    const newNextBalance = (newWs.creditsBalance || 0) + 15;

    draft.workspaces[referrerIdx] = {
      ...referrer,
      creditsBalance: refNextBalance,
      referralCount: (referrer.referralCount || 0) + 1,
      updatedAt: nowIso,
    };
    draft.workspaces[newWsIdx] = {
      ...newWs,
      creditsBalance: newNextBalance,
      referredByWorkspaceId: referrer._id,
      updatedAt: nowIso,
    };

    draft.credit_transactions.unshift(
      {
        _id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: referrer._id,
        amount: 25,
        balanceAfter: refNextBalance,
        reason: `Creator referral reward (${newWs.name})`,
        referenceId: newWs._id,
        createdAt: nowIso,
      },
      {
        _id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: newWs._id,
        amount: 15,
        balanceAfter: newNextBalance,
        reason: `Referral invite bonus (code ${cleanCode})`,
        referenceId: referrer._id,
        createdAt: nowIso,
      },
    );
    applied = true;
  });

  return { applied, referrerWorkspaceId: referrerId };
}

let viralSchedulerStarted = false;

export function startViralGrowthSchedulers(): void {
  if (viralSchedulerStarted) return;
  viralSchedulerStarted = true;

  setInterval(() => {
    const db = readDb();
    const now = Date.now();

    // 1. Run any due Auto-Watch Instagram sources
    for (const source of (db.watched_sources || []) as WatchedSourceDoc[]) {
      if (!source.enabled) continue;
      const intervalMs = Math.max(60, source.intervalMinutes || 360) * 60_000;
      const lastMs = source.lastCheckedAt ? Date.parse(source.lastCheckedAt) : 0;
      if (now - lastMs >= intervalMs) {
        void runWatchedSourceSync(source._id, source.workspaceId).catch((err) => {
          console.warn(`[AutoWatch] Sweep error for @${source.handle}:`, err instanceof Error ? err.message : err);
        });
      }
    }

    // 2. Check published videos for viral milestone alerts
    scanAndAlertMilestones();
  }, 5 * 60_000);
}
