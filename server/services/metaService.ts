import crypto from "node:crypto";
import { readDb, updateDb } from "../db/store";
import { signOAuthState, type OAuthStateClaims } from "../security/auth";
import { decryptSecret, encryptSecret } from "../security/crypto";
import { uploadMediaToCloudinary } from "./cloudinaryService";
import type { SocialAccountDoc, SocialPublishingJobDoc } from "../types/automation";

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const META_SCOPES = ["email", "pages_show_list", "pages_read_engagement", "pages_manage_posts", "publish_video", "instagram_basic", "instagram_content_publish"];
const configured = () => Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);

function redirectUri(): string {
  if (process.env.META_REDIRECT_URI) return process.env.META_REDIRECT_URI;
  const origin = (process.env.PUBLIC_APP_URL || `http://localhost:${process.env.PORT || "4000"}`).replace(/\/$/, "");
  return `${origin}/api/meta/oauth/callback`;
}

export function getMetaAuthUrl(workspaceId: string, userId: string): { configured: boolean; authUrl: string } {
  if (!configured()) return { configured: false, authUrl: "" };
  const state = signOAuthState({ purpose: "meta", workspaceId, userId });
  const query = new URLSearchParams({ client_id: process.env.META_APP_ID!, redirect_uri: redirectUri(), state, response_type: "code", scope: META_SCOPES.join(","), auth_type: "rerequest" });
  return { configured: true, authUrl: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${query}` };
}

async function graphJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json() as T & { error?: { message?: string; code?: number } };
  if (!response.ok || payload.error) throw new Error(payload.error?.message || `Meta API request failed (${response.status}).`);
  return payload;
}

export async function handleMetaOAuthCallback(code: string, state: OAuthStateClaims): Promise<number> {
  if (!configured()) throw new Error("Meta OAuth is not configured. Set META_APP_ID and META_APP_SECRET first.");
  const tokenBase = new URL(`${GRAPH}/oauth/access_token`);
  tokenBase.search = new URLSearchParams({ client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET!, redirect_uri: redirectUri(), code }).toString();
  const shortToken = await graphJson<{ access_token: string }>(tokenBase.toString());
  const longUrl = new URL(`${GRAPH}/oauth/access_token`);
  longUrl.search = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET!, fb_exchange_token: shortToken.access_token }).toString();
  const longToken = await graphJson<{ access_token: string; expires_in?: number }>(longUrl.toString());
  const profileUrl = new URL(`${GRAPH}/me`);
  profileUrl.search = new URLSearchParams({ fields: "id,name,email", access_token: longToken.access_token }).toString();
  const profile = await graphJson<{ id: string; name?: string; email?: string }>(profileUrl.toString());
  const accountsUrl = new URL(`${GRAPH}/me/accounts`);
  accountsUrl.search = new URLSearchParams({ fields: "id,name,access_token,instagram_business_account{id,username}", limit: "100", access_token: longToken.access_token }).toString();
  type MetaPage = { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } };
  const pages: MetaPage[] = [];
  let next: string | undefined = accountsUrl.toString();
  while (next) {
    const pageResponse: { data?: MetaPage[]; paging?: { next?: string } } = await graphJson(next);
    pages.push(...(pageResponse.data || []));
    next = pageResponse.paging?.next;
    if (pages.length > 500) throw new Error("Meta returned an unexpected number of Pages. Stop and reconnect with fewer assigned Pages.");
  }
  const now = new Date().toISOString();
  const expiry = longToken.expires_in ? new Date(Date.now() + longToken.expires_in * 1000).toISOString() : null;
  const accounts: SocialAccountDoc[] = pages.flatMap((page) => {
    const facebook: SocialAccountDoc = { _id: `social_fb_${page.id}`, workspaceId: state.workspaceId!, platform: "facebook", accountId: page.id, accountName: page.name, username: null, parentPageId: null, oauthEmail: profile.email || null, encryptedAccessToken: encryptSecret(page.access_token), tokenExpiresAt: expiry, createdAt: now, updatedAt: now };
    const result = [facebook];
    if (page.instagram_business_account) result.push({ _id: `social_ig_${page.instagram_business_account.id}`, workspaceId: state.workspaceId!, platform: "instagram", accountId: page.instagram_business_account.id, accountName: page.instagram_business_account.username ? `@${page.instagram_business_account.username}` : `${page.name} Instagram`, username: page.instagram_business_account.username || null, parentPageId: page.id, oauthEmail: profile.email || null, encryptedAccessToken: encryptSecret(page.access_token), tokenExpiresAt: expiry, createdAt: now, updatedAt: now });
    return result;
  });
  updateDb((db) => {
    db.social_accounts ||= [];
    for (const account of accounts) {
      const index = db.social_accounts.findIndex((item) => item.workspaceId === account.workspaceId && item._id === account._id);
      if (index >= 0) db.social_accounts[index] = { ...db.social_accounts[index], ...account, createdAt: db.social_accounts[index].createdAt };
      else db.social_accounts.push(account);
    }
  });
  return accounts.length;
}

export async function publishMetaJob(job: SocialPublishingJobDoc): Promise<{ postId: string; url: string | null }> {
  const db = readDb();
  const account = db.social_accounts?.find((item) => item.workspaceId === job.workspaceId && item._id === job.accountId);
  const video = db.rendered_videos.find((item) => item.workspaceId === job.workspaceId && item._id === job.videoId);
  if (!account || !video) throw new Error("Connected Meta account or source video was not found in this workspace.");
  const hosted = await uploadMediaToCloudinary(video.mp4Path, { folder: `viralmotionstudio/${job.workspaceId}/social`, resourceType: "video", publicId: `post-${job._id}` });
  if (!hosted.success || !hosted.secureUrl) throw new Error(hosted.error || "Could not create the public video URL required by Meta. Configure Cloudinary in the server environment.");
  const token = decryptSecret(account.encryptedAccessToken);
  if (job.platform === "facebook") {
    const form = new URLSearchParams({ file_url: hosted.secureUrl, title: job.title.slice(0, 255), description: job.caption, access_token: token });
    const result = await graphJson<{ id: string }>(`${GRAPH}/${encodeURIComponent(account.accountId)}/videos`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
    return { postId: result.id, url: `https://www.facebook.com/${account.accountId}/videos/${result.id}` };
  }
  const create = await graphJson<{ id: string }>(`${GRAPH}/${encodeURIComponent(account.accountId)}/media`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ media_type: "REELS", video_url: hosted.secureUrl, caption: job.caption, share_to_feed: "true", access_token: token }) });
  const deadline = Date.now() + 180_000;
  let status = "IN_PROGRESS";
  while (Date.now() < deadline && status !== "FINISHED") {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const statusUrl = new URL(`${GRAPH}/${encodeURIComponent(create.id)}`);
    statusUrl.search = new URLSearchParams({ fields: "status_code,status", access_token: token }).toString();
    const state = await graphJson<{ status_code?: string; status?: string }>(statusUrl.toString());
    status = state.status_code || state.status || "IN_PROGRESS";
    if (status === "ERROR" || status === "EXPIRED") throw new Error(`Instagram could not process the Reel: ${state.status || status}.`);
  }
  if (status !== "FINISHED") throw new Error("Instagram Reel processing timed out. Retry this post after checking the video format and account permissions.");
  const published = await graphJson<{ id: string }>(`${GRAPH}/${encodeURIComponent(account.accountId)}/media_publish`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ creation_id: create.id, access_token: token }) });
  return { postId: published.id, url: null };
}

export async function runMetaPublishingJob(jobId: string, workspaceId: string): Promise<SocialPublishingJobDoc> {
  const job = readDb().social_publishing_jobs?.find((item) => item._id === jobId && item.workspaceId === workspaceId);
  if (!job) throw new Error("Meta publishing job not found in this workspace.");
  if (job.status === "published") return job;
  if (job.status === "publishing") return job;
  updateDb((db) => { const i = db.social_publishing_jobs!.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId); if (i >= 0) db.social_publishing_jobs![i] = { ...db.social_publishing_jobs![i], status: "publishing", lastError: null, updatedAt: new Date().toISOString() }; });
  try {
    const result = await publishMetaJob(job);
    updateDb((db) => { const i = db.social_publishing_jobs!.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId); if (i >= 0) db.social_publishing_jobs![i] = { ...db.social_publishing_jobs![i], status: "published", remotePostId: result.postId, postUrl: result.url, updatedAt: new Date().toISOString() }; });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateDb((db) => { const i = db.social_publishing_jobs!.findIndex((item) => item._id === jobId && item.workspaceId === workspaceId); if (i >= 0) db.social_publishing_jobs![i] = { ...db.social_publishing_jobs![i], status: "failed", lastError: message, updatedAt: new Date().toISOString() }; });
    throw error;
  }
  return readDb().social_publishing_jobs!.find((item) => item._id === jobId && item.workspaceId === workspaceId)!;
}

export function makeSocialJob(input: Omit<SocialPublishingJobDoc, "_id" | "status" | "remotePostId" | "postUrl" | "lastError" | "createdAt" | "updatedAt">): SocialPublishingJobDoc {
  const now = new Date().toISOString();
  return { ...input, _id: `spj_${crypto.randomUUID().slice(0, 12)}`, status: "scheduled", remotePostId: null, postUrl: null, lastError: null, createdAt: now, updatedAt: now };
}
