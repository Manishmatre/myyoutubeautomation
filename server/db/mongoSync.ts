import type { AnyBulkWriteOperation, Document, ObjectId } from "mongodb";
import { getMongoDb, initMongo } from "./mongoClient";
import type { ViralMotionDatabase } from "../types/automation";

let isSyncing = false;

const TENANT_COLLECTIONS = [
  "vms_video_projects", "vms_rendered_videos", "vms_youtube_channels",
  "vms_youtube_tokens", "vms_social_accounts", "vms_social_publishing_jobs",
  "vms_daily_automation_runs", "vms_channel_schedules", "vms_publishing_jobs",
  "vms_publishing_history", "vms_credit_transactions", "vms_billing_invoices",
  "vms_api_keys", "vms_webhook_endpoints", "vms_automation_settings",
] as const;

async function ensureIndexes(): Promise<void> {
  const mongo = getMongoDb();
  if (!mongo) return;
  const existing = new Set((await mongo.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name));
  const indexIfPresent = (name: string, key: Record<string, 1 | -1>, options?: { unique?: boolean }) =>
    existing.has(name) ? mongo.collection(name).createIndex(key, options) : Promise.resolve();

  // Older releases could upsert the same channel authorization under multiple IDs.
  // Keep the most recently refreshed token and remove only duplicate records before
  // enforcing the tenant/channel uniqueness constraint.
  if (existing.has("vms_youtube_tokens")) {
    const tokenCollection = mongo.collection("vms_youtube_tokens");
    const tokens = await tokenCollection
      .find({}, { projection: { _id: 1, workspaceId: 1, channelKey: 1, updatedAt: 1 } })
      .sort({ updatedAt: -1, _id: -1 })
      .toArray();
    const seen = new Set<string>();
    const duplicateIds: ObjectId[] = [];
    for (const token of tokens) {
      const pair = `${String(token.workspaceId)}\u0000${String(token.channelKey)}`;
      if (seen.has(pair)) duplicateIds.push(token._id);
      else seen.add(pair);
    }
    if (duplicateIds.length) {
      await tokenCollection.deleteMany({ _id: { $in: duplicateIds } });
      console.warn(`[MongoDB Atlas] Removed ${duplicateIds.length} duplicate YouTube token record(s), keeping the newest authorization for each channel.`);
    }
  }

  await Promise.all([
    ...TENANT_COLLECTIONS.map((name) => indexIfPresent(name, { workspaceId: 1, _id: 1 })),
    indexIfPresent("vms_users", { email: 1 }, { unique: true }),
    indexIfPresent("vms_workspaces", { ownerUserId: 1 }),
    indexIfPresent("vms_youtube_tokens", { workspaceId: 1, channelKey: 1 }, { unique: true }),
    indexIfPresent("vms_publishing_jobs", { workspaceId: 1, status: 1, publishAt: 1 }),
  ]);
}

export async function syncDbToMongo(db: ViralMotionDatabase): Promise<void> {
  const mongo = getMongoDb();
  if (!mongo) return;

  if (isSyncing) return;
  isSyncing = true;

  try {
    const collectionsToSync: Array<{ name: string; items: Array<{ _id: string }> }> = [
      { name: "vms_workspaces", items: db.workspaces },
      { name: "vms_users", items: db.users },
      { name: "vms_video_projects", items: db.video_projects },
      { name: "vms_rendered_videos", items: db.rendered_videos },
      { name: "vms_youtube_channels", items: db.youtube_channels },
      { name: "vms_youtube_tokens", items: db.youtube_tokens },
      { name: "vms_social_accounts", items: db.social_accounts || [] },
      { name: "vms_social_publishing_jobs", items: db.social_publishing_jobs || [] },
      { name: "vms_daily_automation_runs", items: db.daily_automation_runs || [] },
      { name: "vms_channel_schedules", items: db.channel_schedules },
      { name: "vms_publishing_jobs", items: db.publishing_jobs },
      { name: "vms_publishing_history", items: db.publishing_history },
      { name: "vms_credit_transactions", items: db.credit_transactions },
      { name: "vms_billing_invoices", items: db.billing_invoices },
      { name: "vms_api_keys", items: db.api_keys },
      { name: "vms_webhook_endpoints", items: db.webhook_endpoints },
      { name: "vms_automation_settings", items: db.automation_settings },
    ];

    for (const { name, items } of collectionsToSync) {
      if (!items || items.length === 0) continue;
      const col = mongo.collection(name);
      const operations: AnyBulkWriteOperation<Document>[] = items.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id } as Document,
          update: { $set: doc } as Document,
          upsert: true,
        },
      }));
      await col.bulkWrite(operations, { ordered: false });
    }
  } catch (err: unknown) {
    console.error("[MongoDB Sync Error]:", err instanceof Error ? err.message : String(err));
  } finally {
    isSyncing = false;
  }
}

export async function hydrateFromMongo(
  currentDb: ViralMotionDatabase,
): Promise<{ db: ViralMotionDatabase; loadedFromMongo: boolean }> {
  const mongo = await initMongo();
  if (!mongo) {
    return { db: currentDb, loadedFromMongo: false };
  }

  try {
    await ensureIndexes();
    const workspaces = await mongo.collection("vms_workspaces").find().toArray();

    // If MongoDB has workspaces, load them and related collections
    if (workspaces && workspaces.length > 0) {
      const users = await mongo.collection("vms_users").find().toArray();
      const video_projects = await mongo.collection("vms_video_projects").find().toArray();
      const rendered_videos = await mongo.collection("vms_rendered_videos").find().toArray();
      const youtube_channels = await mongo.collection("vms_youtube_channels").find().toArray();
      const youtube_tokens = await mongo.collection("vms_youtube_tokens").find().toArray();
      const social_accounts = await mongo.collection("vms_social_accounts").find().toArray();
      const social_publishing_jobs = await mongo.collection("vms_social_publishing_jobs").find().toArray();
      const daily_automation_runs = await mongo.collection("vms_daily_automation_runs").find().toArray();
      const channel_schedules = await mongo.collection("vms_channel_schedules").find().toArray();
      const publishing_jobs = await mongo.collection("vms_publishing_jobs").find().toArray();
      const publishing_history = await mongo.collection("vms_publishing_history").find().toArray();
      const credit_transactions = await mongo.collection("vms_credit_transactions").find().toArray();
      const billing_invoices = await mongo.collection("vms_billing_invoices").find().toArray();
      const api_keys = await mongo.collection("vms_api_keys").find().toArray();
      const webhook_endpoints = await mongo.collection("vms_webhook_endpoints").find().toArray();
      const automation_settings = await mongo.collection("vms_automation_settings").find().toArray();

      const merged: ViralMotionDatabase = {
        workspaces: (workspaces as unknown) as ViralMotionDatabase["workspaces"],
        users: (users as unknown) as ViralMotionDatabase["users"],
        video_projects: (video_projects as unknown) as ViralMotionDatabase["video_projects"],
        rendered_videos: (rendered_videos as unknown) as ViralMotionDatabase["rendered_videos"],
        youtube_channels: (youtube_channels as unknown) as ViralMotionDatabase["youtube_channels"],
        youtube_tokens: (youtube_tokens as unknown) as ViralMotionDatabase["youtube_tokens"],
        social_accounts: (social_accounts as unknown) as NonNullable<ViralMotionDatabase["social_accounts"]>,
        social_publishing_jobs: (social_publishing_jobs as unknown) as NonNullable<ViralMotionDatabase["social_publishing_jobs"]>,
        daily_automation_runs: (daily_automation_runs as unknown) as NonNullable<ViralMotionDatabase["daily_automation_runs"]>,
        channel_schedules: (channel_schedules as unknown) as ViralMotionDatabase["channel_schedules"],
        publishing_jobs: (publishing_jobs as unknown) as ViralMotionDatabase["publishing_jobs"],
        publishing_history: (publishing_history as unknown) as ViralMotionDatabase["publishing_history"],
        credit_transactions: (credit_transactions as unknown) as ViralMotionDatabase["credit_transactions"],
        billing_invoices: (billing_invoices as unknown) as ViralMotionDatabase["billing_invoices"],
        api_keys: (api_keys as unknown) as ViralMotionDatabase["api_keys"],
        webhook_endpoints: (webhook_endpoints as unknown) as ViralMotionDatabase["webhook_endpoints"],
        automation_settings: (automation_settings as unknown) as ViralMotionDatabase["automation_settings"],
      };

      console.log(`[MongoDB Atlas] Successfully hydrated ${workspaces.length} workspaces and data from Atlas.`);
      return { db: merged, loadedFromMongo: true };
    } else {
      // First time on MongoDB Atlas: Seed current data to Mongo
      console.log("[MongoDB Atlas] Initializing remote Atlas database with seed data...");
      await syncDbToMongo(currentDb);
      return { db: currentDb, loadedFromMongo: true };
    }
  } catch (err: unknown) {
    console.error("[MongoDB Atlas] Failed to hydrate:", err instanceof Error ? err.message : String(err));
    return { db: currentDb, loadedFromMongo: false };
  }
}
