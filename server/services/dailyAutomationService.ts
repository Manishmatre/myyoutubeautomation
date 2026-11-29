import crypto from "node:crypto";
import { getRenderCreditCost, getPlanDefinition } from "../config/plans";
import { readDb, updateDb } from "../db/store";
import type { ChannelScheduleDoc, DailyAutomationRunDoc, RenderedVideoDoc, SocialPublishingJobDoc, VideoProjectDoc } from "../types/automation";
import { generateAiVideoProject } from "./aiEngine";
import { createDailyStory, isDailyStoryAgentConfigured } from "./dailyStoryAgents";
import { enqueuePublishingJob, processPublishingJob } from "./queueService";
import { getRenderProgress, renderProjectVideo } from "./renderService";
import { makeSocialJob } from "./metaService";

const IST_OFFSET_MS = 330 * 60_000;
const MIN_PUBLISH_BUFFER_MS = 4 * 60 * 60_000;
const activeRuns = new Set<string>();

export function getDailyAutomationConfig() { return { configured: isDailyStoryAgentConfigured() }; }

function istDateKey(date = new Date()): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function getNextPublishTime(schedule: ChannelScheduleDoc, after = new Date()): string {
  const [hour, minute] = schedule.timeIst.split(":").map(Number);
  const localNow = new Date(after.getTime() + IST_OFFSET_MS);
  const targetLocal = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), hour, minute, 0, 0));
  if (targetLocal.getTime() - localNow.getTime() < MIN_PUBLISH_BUFFER_MS) targetLocal.setUTCDate(targetLocal.getUTCDate() + 1);
  return new Date(targetLocal.getTime() - IST_OFFSET_MS).toISOString();
}

function updateRun(runId: string, patch: Partial<DailyAutomationRunDoc>): void {
  updateDb((db) => {
    const index = (db.daily_automation_runs || []).findIndex((run) => run._id === runId);
    if (index < 0) return;
    const now = new Date().toISOString();
    db.daily_automation_runs![index] = { ...db.daily_automation_runs![index], ...patch, updatedAt: now };
  });
}

function createRun(input: {
  workspaceId: string;
  channelKey: string;
  channelTitle: string;
  publishAt: string;
  manual: boolean;
}): DailyAutomationRunDoc {
  const publishDay = istDateKey(new Date(input.publishAt));
  const runKey = input.manual
    ? `${input.workspaceId}:${input.channelKey}:manual:${crypto.randomUUID()}`
    : `${input.workspaceId}:${input.channelKey}:${publishDay}`;
  const now = new Date().toISOString();
  const run: DailyAutomationRunDoc = {
    _id: `autorun_${crypto.randomUUID().slice(0, 10)}`,
    workspaceId: input.workspaceId,
    runKey,
    channelKey: input.channelKey,
    channelTitle: input.channelTitle,
    storyTitle: "",
    targetPublishAt: input.publishAt,
    status: "queued",
    currentStep: "Waiting for the automation worker",
    projectId: null,
    videoId: null,
    youtubeJobId: null,
    socialJobIds: [],
    error: null,
    attempt: 1,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
  updateDb((db) => {
    db.daily_automation_runs ||= [];
    db.daily_automation_runs.unshift(run);
  });
  return run;
}

async function executeRun(run: DailyAutomationRunDoc, schedule: ChannelScheduleDoc): Promise<void> {
  const lock = `${run.workspaceId}:${run.channelKey}`;
  if (activeRuns.has(lock)) {
    updateRun(run._id, { status: "failed", currentStep: "Another run is already active", error: "Wait for the active channel run to finish before starting another.", completedAt: new Date().toISOString() });
    return;
  }
  activeRuns.add(lock);
  try {
    const initial = readDb();
    const workspace = initial.workspaces.find((item) => item._id === run.workspaceId);
    const channel = initial.youtube_channels.find((item) => item.workspaceId === run.workspaceId && item.channelKey === run.channelKey);
    const token = initial.youtube_tokens.find((item) => item.workspaceId === run.workspaceId && item.channelKey === run.channelKey);
    if (!workspace || !channel?.connected || !token) throw new Error("This channel is no longer connected. Reconnect it before daily automation can publish.");
    const plan = getPlanDefinition(workspace.planId);
    if (!plan.allowFullAuto) throw new Error(`The ${plan.name} plan does not include automatic daily production.`);
    if (!["active", "trialing"].includes(workspace.subscriptionStatus)) throw new Error("The workspace subscription is not active. Restore the plan before daily automation can continue.");
    if (!plan.allowedFormats.includes(schedule.format)) throw new Error(`${plan.name} does not allow ${schedule.format} videos.`);
    const requiredCredits = getRenderCreditCost(schedule.format);
    if (workspace.creditsBalance < requiredCredits) throw new Error(`Not enough render credits for this ${schedule.format} video. Need ${requiredCredits}; available ${workspace.creditsBalance}. Add credits or change the channel format.`);
    const recentTitles = (initial.daily_automation_runs || []).filter((item) => item.workspaceId === run.workspaceId && item.channelKey === run.channelKey && item.storyTitle).slice(0, 20).map((item) => item.storyTitle);
    updateRun(run._id, { status: "writing", currentStep: "Writer agent is creating a fresh channel-specific script" });
    const story = await createDailyStory({
      channelName: channel.channelTitle,
      niche: channel.niche,
      instructions: schedule.automationPrompt || channel.niche,
      format: schedule.format,
      previousTitles: recentTitles,
      dateKey: istDateKey(new Date(run.targetPublishAt)),
    });
    updateRun(run._id, { status: "editing", currentStep: "Editorial agent is checking the script and metadata", storyTitle: story.title });
    const projectBase = generateAiVideoProject({
      workspaceId: run.workspaceId,
      niche: channel.niche,
      topic: story.script,
      title: story.title,
      format: schedule.format,
      channelKey: channel.channelKey,
      voice: schedule.voice || "en-US-AriaNeural",
    });
    const project: VideoProjectDoc = {
      ...projectBase,
      topic: story.title,
      niche: channel.niche,
      hook: story.hook,
      script: story.script,
      visualCategory: story.category,
      scenes: projectBase.scenes.map((scene, index) => ({ ...scene, visualDirection: story.sceneDirections[index % story.sceneDirections.length] })),
      seo: { ...projectBase.seo, title: story.title.slice(0, 100), description: story.description.slice(0, 5000), tags: story.tags, categoryId: story.category === "ai-technology" ? "28" : story.category === "business-stories" ? "22" : "27", privacyStatus: "private", publishAtIso: run.targetPublishAt },
      status: "draft",
    };
    updateDb((db) => { db.video_projects.unshift(project); });
    updateRun(run._id, { projectId: project._id, status: "rendering", currentStep: "Synthesizing voiceover and rendering the motion-graphics video" });
    let lastPhase = "";
    const heartbeat = setInterval(() => {
      const progress = getRenderProgress(project._id, run.workspaceId);
      if (progress && progress.phase !== lastPhase) {
        lastPhase = progress.phase;
        updateRun(run._id, { currentStep: progress.phase });
      }
    }, 15_000);
    let video: RenderedVideoDoc;
    try { video = await renderProjectVideo(project._id, run.workspaceId); }
    finally { clearInterval(heartbeat); }
    updateRun(run._id, { videoId: video._id, status: "scheduling", currentStep: "Scheduling the video on YouTube and selected Meta accounts" });
    const refreshed = readDb();
    const accounts = (refreshed.social_accounts || []).filter((account) => account.workspaceId === run.workspaceId && (schedule.socialAccountIds || []).includes(account._id));
    if (accounts.length !== (schedule.socialAccountIds || []).length) throw new Error("One of this channel's selected Meta accounts was disconnected. Reconnect it and retry the run.");
    const youtubeJob = enqueuePublishingJob({
      workspaceId: run.workspaceId,
      channelKey: channel.channelKey,
      projectId: project._id,
      videoId: video._id,
      publishAt: run.targetPublishAt,
      metadata: { title: story.title.slice(0, 100), description: story.description, tags: story.tags, privacyStatus: "private" },
    });
    const socialJobs: SocialPublishingJobDoc[] = accounts.map((account) => makeSocialJob({ workspaceId: run.workspaceId, accountId: account._id, platform: account.platform, videoId: video._id, title: story.title, caption: story.description, publishAt: run.targetPublishAt }));
    if (socialJobs.length) updateDb((db) => { db.social_publishing_jobs ||= []; db.social_publishing_jobs.unshift(...socialJobs); });
    updateRun(run._id, { status: "scheduling", currentStep: "Uploading privately so YouTube can release at the scheduled time", youtubeJobId: youtubeJob._id, socialJobIds: socialJobs.map((job) => job._id) });
    await processPublishingJob(youtubeJob._id, run.workspaceId);
    updateRun(run._id, { status: "scheduled", currentStep: "Video rendered and scheduled on all selected destinations" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateRun(run._id, { status: "failed", currentStep: "Automation stopped", error: message, completedAt: new Date().toISOString() });
    console.error(`[Daily Automation] ${run._id} failed:`, message);
  } finally {
    activeRuns.delete(lock);
  }
}

export function startDailyAutomationRun(workspaceId: string, channelKey: string, manual = false): DailyAutomationRunDoc {
  const db = readDb();
  const schedule = db.channel_schedules.find((item) => item.workspaceId === workspaceId && item.channelKey === channelKey);
  const channel = db.youtube_channels.find((item) => item.workspaceId === workspaceId && item.channelKey === channelKey);
  if (!schedule || !channel) throw new Error("The channel schedule was not found in this workspace.");
  if (activeRuns.has(`${workspaceId}:${channelKey}`)) throw new Error("A daily AI production run is already active for this channel.");
  if (!schedule.autoGenerateEnabled && !manual) throw new Error("Enable daily automation for this channel first.");
  const publishAt = getNextPublishTime(schedule);
  const dateKey = istDateKey(new Date(publishAt));
  const runKey = `${workspaceId}:${channelKey}:${dateKey}`;
  if (!manual) {
    const existing = (db.daily_automation_runs || []).find((item) => item.runKey === runKey);
    if (existing) return existing;
  }
  const run = createRun({ workspaceId, channelKey, channelTitle: channel.channelTitle, publishAt, manual });
  void executeRun(run, schedule);
  return run;
}

function updateScheduledRunStatuses(): void {
  const db = readDb();
  for (const run of (db.daily_automation_runs || []).filter((item) => item.status === "scheduled")) {
    const youtubeJob = run.youtubeJobId ? db.publishing_jobs.find((item) => item._id === run.youtubeJobId && item.workspaceId === run.workspaceId) : null;
    const socialJobs = (db.social_publishing_jobs || []).filter((item) => run.socialJobIds.includes(item._id) && item.workspaceId === run.workspaceId);
    const jobs = [youtubeJob, ...socialJobs].filter((item): item is NonNullable<typeof item> => Boolean(item));
    const failed = jobs.find((job) => job.status === "failed");
    if (failed) {
      updateRun(run._id, { status: "failed", currentStep: "A destination failed to publish", error: failed.lastError || "A publishing destination failed.", completedAt: new Date().toISOString() });
    } else if (jobs.length && jobs.every((job) => job.status === "published")) {
      updateRun(run._id, { status: "published", currentStep: "Published to every selected destination", completedAt: new Date().toISOString() });
    }
  }
  for (const run of (db.daily_automation_runs || []).filter((item) => ["writing", "editing", "rendering", "scheduling"].includes(item.status))) {
    if (Date.now() - Date.parse(run.updatedAt) > 60 * 60_000) updateRun(run._id, { status: "failed", currentStep: "Automation timed out", error: "The server stopped responding during this run. Retry it from Daily AI automation.", completedAt: new Date().toISOString() });
  }
}

export function runDailyAutomationScheduler(): void {
  const db = readDb();
  updateScheduledRunStatuses();
  const now = Date.now();
  for (const schedule of db.channel_schedules.filter((item) => item.autoGenerateEnabled)) {
    const channel = db.youtube_channels.find((item) => item.workspaceId === schedule.workspaceId && item.channelKey === schedule.channelKey);
    if (!channel?.connected || !db.youtube_tokens.some((item) => item.workspaceId === schedule.workspaceId && item.channelKey === schedule.channelKey)) continue;
    const target = getNextPublishTime(schedule, new Date(now - MIN_PUBLISH_BUFFER_MS));
    const publishAt = Date.parse(target);
    const leadTime = Math.min(1440, Math.max(60, schedule.leadTimeMinutes ?? 360)) * 60_000;
    if (now < publishAt - leadTime || now >= publishAt - 30 * 60_000) continue;
    const key = `${schedule.workspaceId}:${schedule.channelKey}:${istDateKey(new Date(target))}`;
    const existing = (db.daily_automation_runs || []).find((item) => item.runKey === key);
    if (existing) continue;
    try { startDailyAutomationRun(schedule.workspaceId, schedule.channelKey); }
    catch (error) { console.error(`[Daily Automation] Could not start ${schedule.channelKey}:`, error instanceof Error ? error.message : error); }
  }
}

export function startDailyAutomationScheduler(): void {
  setInterval(() => {
    try { runDailyAutomationScheduler(); }
    catch (error) { console.error("[Daily Automation] Scheduler tick failed:", error instanceof Error ? error.message : error); }
  }, 30_000);
  setTimeout(() => runDailyAutomationScheduler(), 2_000);
}
