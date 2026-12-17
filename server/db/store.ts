import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getPlanDefinition } from "../config/plans";
import { syncDbToMongo } from "./mongoSync";
import type {
  ViralMotionDatabase,
  WorkspaceDoc,
} from "../types/automation";

const DATA_DIR = path.resolve(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "viralmotion-db.json");
export const FOUNDER_WORKSPACE_ID = "ws_founder";

export function nextIstIso(timeIst: string, addDays = 0): string {
  const [hh, mm] = timeIst.split(":").map(Number);
  const now = new Date();
  const istOffsetMs = 330 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  istNow.setUTCDate(istNow.getUTCDate() + addDays);
  istNow.setUTCHours(hh, mm, 0, 0);
  const utcDate = new Date(istNow.getTime() - istOffsetMs);
  return utcDate.toISOString();
}

function createFounderWorkspace(nowIso: string, ownerUserId = "pending_owner"): WorkspaceDoc {
  const creatorPlan = getPlanDefinition("creator");
  const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  return {
    _id: FOUNDER_WORKSPACE_ID,
    name: "MyYTStudio HQ",
    slug: "myytstudio-hq",
    ownerUserId,
    planId: "creator",
    subscriptionStatus: "active",
    billingInterval: "monthly",
    creditsBalance: creatorPlan.monthlyCredits,
    creditsMonthlyAllowance: creatorPlan.monthlyCredits,
    channelsLimit: creatorPlan.maxChannels,
    dailyPublishLimit: creatorPlan.maxDailyPublishes,
    billingCustomerId: null,
    subscriptionId: null,
    currentPeriodEnd: periodEnd,
    customDomain: process.env.APP_DOMAIN || "myytstudio.arionextech.in",
    referralCode: "FOUNDER8",
    referredByWorkspaceId: null,
    referralCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function createInitialDb(): ViralMotionDatabase {
  const nowIso = new Date().toISOString();
  const founderWs = createFounderWorkspace(nowIso);
  return {
    users: [],
    workspaces: [founderWs],
    credit_transactions: [{
      _id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: founderWs._id,
      amount: founderWs.creditsBalance,
      balanceAfter: founderWs.creditsBalance,
      reason: "Founder Creator plan monthly credits",
      referenceId: "founder-initial-credits",
      createdAt: nowIso,
    }],
    billing_invoices: [],
    api_keys: [],
    webhook_endpoints: [],
    automation_settings: [],
    youtube_channels: [],
    youtube_tokens: [],
    social_accounts: [],
    social_publishing_jobs: [],
    daily_automation_runs: [],
    channel_schedules: [],
    video_projects: [],
    rendered_videos: [],
    publishing_jobs: [],
    publishing_history: [],
    video_transformations: [],
    instagram_imports: [],
    watched_sources: [],
  };
}

function migrateLegacyDb(rawObj: Record<string, unknown>): {
  db: ViralMotionDatabase;
  changed: boolean;
} {
  let changed = false;
  const nowIso = new Date().toISOString();

  const ensureArray = <T>(key: string): T[] => {
    const val = rawObj[key];
    if (!Array.isArray(val)) {
      changed = true;
      return [];
    }
    return val as T[];
  };

  const attachWorkspaceId = <T extends Record<string, unknown>>(items: T[]): T[] =>
    items.map((item) => {
      if (typeof item.workspaceId === "string" && item.workspaceId) {
        return item;
      }
      changed = true;
      return { ...item, workspaceId: FOUNDER_WORKSPACE_ID };
    });

  const workspaces = ensureArray<WorkspaceDoc>("workspaces");
  let seededFounderWorkspace = false;
  if (workspaces.length === 0) {
    workspaces.push(createFounderWorkspace(nowIso));
    changed = true;
    seededFounderWorkspace = true;
  }

  const creditTx = ensureArray<ViralMotionDatabase["credit_transactions"][number]>(
    "credit_transactions",
  );
  if (seededFounderWorkspace) {
    const founder = workspaces[0];
    creditTx.push({
      _id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: founder._id,
      amount: founder.creditsBalance,
      balanceAfter: founder.creditsBalance,
      reason: "Founder Creator plan monthly credits",
      referenceId: "founder-initial-credits",
      createdAt: nowIso,
    });
  }

  const db: ViralMotionDatabase = {
    users: ensureArray("users"),
    workspaces,
    credit_transactions: creditTx,
    billing_invoices: ensureArray("billing_invoices"),
    api_keys: ensureArray("api_keys"),
    webhook_endpoints: ensureArray("webhook_endpoints"),
    youtube_channels: attachWorkspaceId(ensureArray("youtube_channels")) as ViralMotionDatabase["youtube_channels"],
    youtube_tokens: attachWorkspaceId(ensureArray("youtube_tokens")) as ViralMotionDatabase["youtube_tokens"],
    social_accounts: attachWorkspaceId(ensureArray("social_accounts")) as NonNullable<ViralMotionDatabase["social_accounts"]>,
    social_publishing_jobs: attachWorkspaceId(ensureArray("social_publishing_jobs")) as NonNullable<ViralMotionDatabase["social_publishing_jobs"]>,
    daily_automation_runs: attachWorkspaceId(ensureArray("daily_automation_runs")) as NonNullable<ViralMotionDatabase["daily_automation_runs"]>,
    channel_schedules: attachWorkspaceId(ensureArray("channel_schedules")) as ViralMotionDatabase["channel_schedules"],
    video_projects: attachWorkspaceId(ensureArray("video_projects")) as ViralMotionDatabase["video_projects"],
    rendered_videos: attachWorkspaceId(ensureArray("rendered_videos")) as ViralMotionDatabase["rendered_videos"],
    publishing_jobs: attachWorkspaceId(ensureArray("publishing_jobs")) as ViralMotionDatabase["publishing_jobs"],
    publishing_history: attachWorkspaceId(ensureArray("publishing_history")) as ViralMotionDatabase["publishing_history"],
    automation_settings: attachWorkspaceId(ensureArray("automation_settings")) as ViralMotionDatabase["automation_settings"],
    video_transformations: attachWorkspaceId(ensureArray("video_transformations")) as ViralMotionDatabase["video_transformations"],
    instagram_imports: attachWorkspaceId(ensureArray("instagram_imports")) as NonNullable<ViralMotionDatabase["instagram_imports"]>,
    watched_sources: attachWorkspaceId(ensureArray("watched_sources")) as NonNullable<ViralMotionDatabase["watched_sources"]>,
  };

  return { db, changed };
}

let cachedDb: ViralMotionDatabase | null = null;
let diskFlushTimer: ReturnType<typeof setTimeout> | null = null;
let mongoSyncTimer: ReturnType<typeof setTimeout> | null = null;

function flushDbToDiskNow(db: ViralMotionDatabase): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db), "utf8");
  fs.renameSync(tmpFile, DB_FILE);
}

export function readDb(): ViralMotionDatabase {
  if (cachedDb) return cachedDb;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDb();
    cachedDb = initial;
    flushDbToDiskNow(initial);
    return initial;
  }
  const raw = fs.readFileSync(DB_FILE, "utf8");
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const { db, changed } = migrateLegacyDb(parsed);
  cachedDb = db;
  if (changed) {
    flushDbToDiskNow(db);
  }
  return db;
}

export function writeDb(db: ViralMotionDatabase): void {
  cachedDb = db;
  // Batch rapid writes (e.g. concurrent 100-video imports) to keep API responses sub-millisecond
  if (!diskFlushTimer) {
    diskFlushTimer = setTimeout(() => {
      diskFlushTimer = null;
      if (cachedDb) {
        try {
          flushDbToDiskNow(cachedDb);
        } catch (err) {
          console.error("[Store] Disk flush error:", err instanceof Error ? err.message : err);
        }
      }
    }, 150);
  }
  if (!mongoSyncTimer) {
    mongoSyncTimer = setTimeout(() => {
      mongoSyncTimer = null;
      if (cachedDb) {
        syncDbToMongo(cachedDb).catch(() => {});
      }
    }, 2500);
  }
}

export function updateDb(
  mutator: (db: ViralMotionDatabase) => void,
): ViralMotionDatabase {
  const db = readDb();
  mutator(db);
  writeDb(db);
  return db;
}

export function provisionWorkspaceInDb(
  db: ViralMotionDatabase,
  input: {
    readonly userId: string;
    readonly name: string;
    readonly email: string;
  },
): WorkspaceDoc {
  const ownerEmailEnv = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const founderWsIdx = db.workspaces.findIndex(
    (w) => w._id === FOUNDER_WORKSPACE_ID,
  );
  // Only an explicitly configured platform owner may claim the platform workspace.
  if (founderWsIdx >= 0 && ownerEmailEnv && input.email.toLowerCase() === ownerEmailEnv) {
    const nowIso = new Date().toISOString();
    const founderPlan = getPlanDefinition("creator");
    const founder = db.workspaces[founderWsIdx];
    const initializeFounderCredits = founder.creditsBalance <= 0 && founder.creditsMonthlyAllowance <= 0;
    const updated: WorkspaceDoc = {
      ...founder,
      ownerUserId: input.userId,
      ...(initializeFounderCredits ? {
        creditsBalance: founderPlan.monthlyCredits,
        creditsMonthlyAllowance: founderPlan.monthlyCredits,
        channelsLimit: founderPlan.maxChannels,
        dailyPublishLimit: founderPlan.maxDailyPublishes,
      } : {}),
      updatedAt: nowIso,
    };
    db.workspaces[founderWsIdx] = updated;
    if (initializeFounderCredits && !db.credit_transactions.some((transaction) => transaction.workspaceId === founder._id && transaction.referenceId === "founder-initial-credits")) {
      db.credit_transactions.unshift({
        _id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: founder._id,
        amount: founderPlan.monthlyCredits,
        balanceAfter: updated.creditsBalance,
        reason: "Founder Creator plan monthly credits",
        referenceId: "founder-initial-credits",
        createdAt: nowIso,
      });
    }
    return updated;
  }

  const starterPlan = getPlanDefinition("starter");
  const nowIso = new Date().toISOString();
  const wsId = `ws_${crypto.randomUUID().slice(0, 8)}`;
  const slugBase = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "studio";
  const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const workspace: WorkspaceDoc = {
    _id: wsId,
    name: `${input.name}'s Studio`,
    slug: `${slugBase}-${wsId.slice(-4)}`,
    ownerUserId: input.userId,
    planId: "starter",
    subscriptionStatus: "trialing",
    billingInterval: "monthly",
    creditsBalance: starterPlan.monthlyCredits,
    creditsMonthlyAllowance: starterPlan.monthlyCredits,
    channelsLimit: starterPlan.maxChannels,
    dailyPublishLimit: starterPlan.maxDailyPublishes,
    billingCustomerId: null,
    subscriptionId: null,
    currentPeriodEnd: periodEnd,
    customDomain: process.env.APP_DOMAIN || "myytstudio.arionextech.in",
    referralCode: `VM${wsId.slice(-6).toUpperCase()}`,
    referredByWorkspaceId: null,
    referralCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.workspaces.push(workspace);

  db.credit_transactions.unshift({
    _id: `tx_${crypto.randomUUID().slice(0, 8)}`,
    workspaceId: wsId,
    amount: starterPlan.monthlyCredits,
    balanceAfter: starterPlan.monthlyCredits,
    reason: "Starter Trial welcome credits",
    referenceId: wsId,
    createdAt: nowIso,
  });

  db.automation_settings.push({
    _id: `set_${wsId}`,
    workspaceId: wsId,
    channelMode: "single",
    dailyProductionTarget: 1,
    monthlyTarget: 30,
    publishingMode: "semi-automatic",
    formatScope: "shorts",
    defaultPrivacyStatus: "private",
    enforcePrivateUntilVerified: true,
    schedulerRunning: true,
    updatedAt: nowIso,
  });

  const defaultChannelKey = `channel_${wsId.slice(-4)}`;
  db.youtube_channels.push({
    _id: `ch_${crypto.randomUUID().slice(0, 6)}`,
    workspaceId: wsId,
    channelKey: defaultChannelKey,
    channelId: null,
    channelTitle: `${input.name} Main Channel`,
    niche: "Business stories",
    language: "en",
    defaultFormat: "short",
    dailyLimit: 1,
    connected: false,
    oauthEmail: null,
    brandingColor: "#8247FF",
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  db.channel_schedules.push({
    _id: `sched_${crypto.randomUUID().slice(0, 6)}`,
    workspaceId: wsId,
    channelKey: defaultChannelKey,
    enabled: false,
    timeIst: "09:00",
    format: "short",
    compositionId: "RichestCompaniesCinematic",
    category: "business-stories",
    autoGenerateEnabled: false,
    automationPrompt: "Create evergreen, evidence-conscious business stories. Avoid recent news and unsupported exact statistics.",
    leadTimeMinutes: 360,
    socialAccountIds: [],
    updatedAt: nowIso,
  });

  return workspace;
}
