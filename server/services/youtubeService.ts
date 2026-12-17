import crypto from "node:crypto";
import fs from "node:fs";
import { google } from "googleapis";
import { provisionWorkspaceInDb, readDb, updateDb } from "../db/store";
import {
  createSessionToken,
  signOAuthState,
  type OAuthStateClaims,
} from "../security/auth";
import { decryptSecret, encryptSecret } from "../security/crypto";
import { isValidMp4File } from "./instagramService";
import { normalizeVideoFile } from "./videoNormalization";
import type {
  PublishingJobDoc,
  UserDoc,
  WorkspaceDoc,
  YoutubeChannelDoc,
} from "../types/automation";

const YOUTUBE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

const GOOGLE_LOGIN_SCOPES = ["openid", "email", "profile"];

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET,
  );
}

export function describeYouTubeAuthorizationError(error: unknown): string | null {
  const candidate = error as { message?: string; code?: string | number; response?: { data?: { error?: string | { message?: string; status?: string }; message?: string } } };
  const googleError = candidate.response?.data?.error;
  const detail = [typeof googleError === "string" ? googleError : googleError?.message, googleError && typeof googleError === "object" ? googleError.status : "", candidate.response?.data?.message, candidate.message].filter(Boolean).join(" ");
  if (/youtubeanalytics\.googleapis\.com.*(not been used|disabled)|youtube analytics api.*(not been used|disabled)|service_disabled|accessnotconfigured/i.test(detail)) {
    return "YouTube Analytics is disabled for this Google Cloud project. Enable the YouTube Analytics API in Google Cloud Console, wait a few minutes, then retry: https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com";
  }
  if (/insufficient.*(permission|auth)|forbidden/i.test(detail) && /analytics/i.test(detail)) {
    return "This Google account has not granted YouTube Analytics access. Reconnect the channel and approve the YouTube Analytics permission.";
  }
  if (String(candidate.code ?? "") === "401" || /invalid_grant/i.test(detail)) {
    return "Google rejected this channel’s saved authorization (invalid_grant). Reconnect the channel in YouTube Channels. If the error returns, verify that the OAuth client ID and secret are the same ones used when this channel was connected.";
  }
  return null;
}

function getYouTubeRedirectUri(): string {
  return (
    process.env.GOOGLE_REDIRECT_URI ??
    "http://localhost:5000/api/youtube/oauth/callback"
  );
}

function getGoogleLoginRedirectUri(): string {
  if (process.env.GOOGLE_AUTH_REDIRECT_URI) return process.env.GOOGLE_AUTH_REDIRECT_URI;
  let origin = process.env.PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!origin && process.env.GOOGLE_REDIRECT_URI) {
    try {
      origin = new URL(process.env.GOOGLE_REDIRECT_URI).origin;
    } catch {
      origin = undefined;
    }
  }
  origin ??= `http://localhost:${process.env.PORT || "4000"}`;
  return new URL("/api/auth/google/callback", origin).toString();
}

function createOAuthClient(redirectUri = getYouTubeRedirectUri()) {
  const clientId = process.env.GOOGLE_CLIENT_ID ?? "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET ?? "";
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function getGoogleLoginUrl(returnTo = "/"): {
  readonly configured: boolean;
  readonly authUrl: string;
} {
  if (!isGoogleOAuthConfigured()) {
    return { configured: false, authUrl: "" };
  }
  const oauth2Client = createOAuthClient(getGoogleLoginRedirectUri());
  const state = signOAuthState({
    purpose: "login",
    returnTo,
  });
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "online",
    prompt: "select_account",
    scope: GOOGLE_LOGIN_SCOPES,
    state,
  });
  return { configured: true, authUrl };
}

export async function handleGoogleLoginCallback(
  code: string,
  state?: OAuthStateClaims,
): Promise<{
  readonly user: UserDoc;
  readonly workspace: WorkspaceDoc;
  readonly sessionToken: string;
  readonly returnTo: string;
}> {
  const oauth2Client = createOAuthClient(getGoogleLoginRedirectUri());
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
  const profileRes = await oauth2.userinfo.get();
  const profile = profileRes.data;

  const email = profile.email?.trim().toLowerCase();
  const googleId = profile.id ?? null;
  if (!email) {
    throw new Error("Google account did not return a verified email address.");
  }
  const displayName = profile.name?.trim() || email.split("@")[0];
  const avatarUrl = profile.picture ?? null;
  const nowIso = new Date().toISOString();

  let signedInUser!: UserDoc;
  let activeWorkspace!: WorkspaceDoc;

  updateDb((db) => {
    const existingIdx = db.users.findIndex(
      (u) => (googleId && u.googleId === googleId) || u.email === email,
    );

    if (existingIdx >= 0) {
      const existing = db.users[existingIdx];
      let ws =
        db.workspaces.find((w) => w._id === existing.activeWorkspaceId) ??
        db.workspaces.find((w) => w.ownerUserId === existing._id);
      if (!ws) {
        ws = provisionWorkspaceInDb(db, {
          userId: existing._id,
          name: displayName,
          email,
        });
      }
      signedInUser = {
        ...existing,
        name: displayName,
        avatarUrl: avatarUrl ?? existing.avatarUrl,
        googleId: googleId ?? existing.googleId,
        activeWorkspaceId: ws._id,
        lastLoginAt: nowIso,
      };
      db.users[existingIdx] = signedInUser;
      activeWorkspace = ws;
    } else {
      const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
      activeWorkspace = provisionWorkspaceInDb(db, {
        userId,
        name: displayName,
        email,
      });
      signedInUser = {
        _id: userId,
        email,
        name: displayName,
        avatarUrl,
        googleId,
        passwordHash: null,
        role: "owner",
        activeWorkspaceId: activeWorkspace._id,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };
      db.users.push(signedInUser);
    }
  });

  const sessionToken = createSessionToken(signedInUser._id, activeWorkspace._id);
  return {
    user: signedInUser,
    workspace: activeWorkspace,
    sessionToken,
    returnTo: state?.returnTo || "/",
  };
}

export function getYouTubeAuthUrl(input: {
  readonly channelKey: string;
  readonly workspaceId: string;
  readonly userId: string;
}): {
  readonly configured: boolean;
  readonly authUrl: string;
} {
  if (!isGoogleOAuthConfigured()) {
    return {
      configured: false,
      authUrl: "",
    };
  }
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  const state = signOAuthState({
    purpose: "youtube",
    channelKey: input.channelKey,
    workspaceId: input.workspaceId,
    userId: input.userId,
  });
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent select_account",
    scope: YOUTUBE_SCOPES,
    state,
  });
  return { configured: true, authUrl };
}

export async function handleYouTubeOAuthCallback(
  code: string,
  channelKey: string,
  workspaceId: string,
): Promise<{
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly channels: Array<{ channelKey: string; channelId: string; channelTitle: string }>;
  readonly oauthEmail: string | null;
}> {
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  const { tokens } = await oauth2Client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error(
      "Google did not return a refresh_token. Revoke prior app access or ensure prompt=consent & access_type=offline.",
    );
  }
  oauth2Client.setCredentials(tokens);

  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  const discoveredChannels: Array<{
    id?: string | null;
    snippet?: {
      title?: string | null;
      customUrl?: string | null;
      thumbnails?: {
        default?: { url?: string | null };
        medium?: { url?: string | null };
        high?: { url?: string | null };
      } | null;
    } | null;
  }> = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const response = await youtube.channels.list({
      part: ["snippet", "id"],
      mine: true,
      maxResults: 50,
      ...(pageToken ? { pageToken } : {}),
    });
    discoveredChannels.push(...(response.data.items ?? []));
    pageToken = response.data.nextPageToken ?? undefined;
    pages += 1;
  } while (pageToken && pages < 20);
  if (!discoveredChannels.length) throw new Error("Google authorized successfully, but YouTube returned no channels for this account. Confirm this Google account owns or manages a YouTube channel.");
  let oauthEmail: string | null = null;
  try {
    const profile = await google.oauth2({ version: "v2", auth: oauth2Client }).userinfo.get();
    oauthEmail = profile.data.email ?? null;
  } catch (error) {
    console.warn("Unable to read the connected Google account email:", error instanceof Error ? error.message : "Unknown error");
  }
  const nowIso = new Date().toISOString();

  const encryptedRefreshToken = encryptSecret(tokens.refresh_token);
  const linkedChannels: Array<{ channelKey: string; channelId: string; channelTitle: string }> = [];
  const palette = ["#8247FF", "#13B981", "#13C5D7", "#F59E0B", "#F472B6", "#60A5FA"];

  updateDb((db) => {
    let pendingSlot = db.youtube_channels.find((channel) => channel.workspaceId === workspaceId && channel.channelKey === channelKey);
    const workspace = db.workspaces.find((item) => item._id === workspaceId);
    const channelLimit = Math.max(1, workspace?.channelsLimit || 1);
    if (!pendingSlot) {
      if (db.youtube_channels.filter((channel) => channel.workspaceId === workspaceId).length >= channelLimit) {
        throw new Error(`Your current plan allows up to ${channelLimit} YouTube channel${channelLimit === 1 ? "" : "s"}. Upgrade your plan to connect another channel.`);
      }
      pendingSlot = {
        _id: `ch_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        channelKey,
        channelId: null,
        channelTitle: "Connecting YouTube Channel",
        niche: "Business stories",
        language: "en",
        defaultFormat: "short",
        dailyLimit: Math.max(1, workspace?.dailyPublishLimit || 1),
        connected: false,
        oauthEmail,
        brandingColor: "#8247FF",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.youtube_channels.push(pendingSlot);
    }
    let canUsePendingSlot = !pendingSlot.connected && !pendingSlot.channelId;
    for (const discovered of discoveredChannels) {
      const id = discovered.id;
      if (!id) continue;
      const profilePic = discovered.snippet?.thumbnails?.high?.url || discovered.snippet?.thumbnails?.medium?.url || discovered.snippet?.thumbnails?.default?.url || null;
      const customUrl = discovered.snippet?.customUrl || null;
      let channel = db.youtube_channels.find((item) => item.workspaceId === workspaceId && item.channelId === id);
      let shouldUpdateAuthorization = false;
      if (!channel && !canUsePendingSlot && db.youtube_channels.filter((item) => item.workspaceId === workspaceId).length >= channelLimit) {
        console.warn(`[YouTube OAuth] Skipping ${discovered.snippet?.title || id}: workspace channel plan limit reached.`);
        continue;
      }
      if (!channel && canUsePendingSlot) {
        channel = {
          ...pendingSlot,
          channelId: id,
          channelTitle: discovered.snippet?.title ?? "YouTube channel",
          profilePicture: profilePic,
          customUrl,
          connected: true,
          oauthEmail,
          updatedAt: nowIso,
        };
        const slotIndex = db.youtube_channels.findIndex((item) => item._id === pendingSlot._id);
        db.youtube_channels[slotIndex] = channel;
        canUsePendingSlot = false;
        shouldUpdateAuthorization = true;
        const scheduleIndex = db.channel_schedules.findIndex((item) => item.workspaceId === workspaceId && item.channelKey === pendingSlot.channelKey);
        if (scheduleIndex >= 0) db.channel_schedules[scheduleIndex] = { ...db.channel_schedules[scheduleIndex], updatedAt: nowIso };
      } else if (!channel) {
        const newChannelKey = `channel_${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
        channel = {
          _id: `ch_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId,
          channelKey: newChannelKey,
          channelId: id,
          channelTitle: discovered.snippet?.title ?? "YouTube channel",
          profilePicture: profilePic,
          customUrl,
          niche: pendingSlot.niche || "YouTube channel",
          language: "en",
          defaultFormat: pendingSlot.defaultFormat,
          dailyLimit: pendingSlot.dailyLimit || 1,
          connected: true,
          oauthEmail,
          brandingColor: palette[db.youtube_channels.length % palette.length],
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.youtube_channels.push(channel);
        shouldUpdateAuthorization = true;
        const scheduleTemplate = db.channel_schedules.find((item) => item.workspaceId === workspaceId && item.channelKey === pendingSlot.channelKey);
        db.channel_schedules.push({
          _id: `sched_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId,
          channelKey: newChannelKey,
          enabled: scheduleTemplate?.enabled ?? true,
          timeIst: scheduleTemplate?.timeIst ?? "18:00",
          format: pendingSlot.defaultFormat,
          compositionId: scheduleTemplate?.compositionId ?? (pendingSlot.defaultFormat === "short" ? "RichestCompaniesCinematic" : "RichestCompaniesLongForm"),
          category: scheduleTemplate?.category ?? "business-stories",
          updatedAt: nowIso,
        });
      } else {
        shouldUpdateAuthorization = (channel.channelKey === pendingSlot.channelKey && pendingSlot.channelId === id) || Boolean(oauthEmail && channel.oauthEmail?.toLowerCase() === oauthEmail.toLowerCase());
        if (shouldUpdateAuthorization) {
          const channelIndex = db.youtube_channels.findIndex((item) => item._id === channel!._id);
          channel = {
            ...channel,
            channelTitle: discovered.snippet?.title ?? channel.channelTitle,
            profilePicture: profilePic ?? channel.profilePicture ?? null,
            customUrl: customUrl ?? channel.customUrl ?? null,
            connected: true,
            oauthEmail,
            updatedAt: nowIso,
          };
          db.youtube_channels[channelIndex] = channel;
        }
      }

      if (shouldUpdateAuthorization) {
        const existingTokenIndex = db.youtube_tokens.findIndex((token) => token.workspaceId === workspaceId && token.channelKey === channel!.channelKey);
        const tokenDoc = {
          _id: `tok_${workspaceId}_${channel.channelKey}`,
          workspaceId,
          channelKey: channel.channelKey,
          encryptedRefreshToken,
          scope: tokens.scope ?? YOUTUBE_SCOPES.join(" "),
          tokenType: tokens.token_type ?? "Bearer",
          updatedAt: nowIso,
        };
        if (existingTokenIndex >= 0) db.youtube_tokens[existingTokenIndex] = tokenDoc;
        else db.youtube_tokens.push(tokenDoc);
      }
      linkedChannels.push({ channelKey: channel.channelKey, channelId: id, channelTitle: channel.channelTitle });
    }
    if (canUsePendingSlot) {
      db.youtube_channels = db.youtube_channels.filter((channel) => channel._id !== pendingSlot._id);
      db.channel_schedules = db.channel_schedules.filter((schedule) => !(schedule.workspaceId === workspaceId && schedule.channelKey === pendingSlot.channelKey));
    }
  });

  return { workspaceId, channelKey, channels: linkedChannels, oauthEmail };
}

function getAuthorizedChannelClient(workspaceId: string, channelKey: string) {
  const db = readDb();
  const channel = db.youtube_channels.find((item) => item.workspaceId === workspaceId && item.channelKey === channelKey && item.connected);
  if (!channel?.channelId) throw new Error("Connect this YouTube channel before requesting its data.");
  const token = db.youtube_tokens.find((item) => item.workspaceId === workspaceId && item.channelKey === channelKey);
  if (!token) throw new Error("Reconnect this channel to grant analytics and settings access.");
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  oauth2Client.setCredentials({ refresh_token: decryptSecret(token.encryptedRefreshToken) });
  return { channel, token, youtube: google.youtube({ version: "v3", auth: oauth2Client }), analytics: google.youtubeAnalytics({ version: "v2", auth: oauth2Client }) };
}

async function getFullChannelResource(workspaceId: string, channelKey: string) {
  const client = getAuthorizedChannelClient(workspaceId, channelKey);
  const response = await client.youtube.channels.list({
    part: ["snippet", "brandingSettings", "statistics"],
    id: [client.channel.channelId!],
  });
  const resource = response.data.items?.[0];
  if (!resource) throw new Error("YouTube did not return this channel. Reconnect the correct Google account.");
  return { ...client, resource };
}

export async function syncYouTubeChannel(
  workspaceId: string,
  channelKey: string,
): Promise<YoutubeChannelDoc> {
  const { channel, resource } = await getFullChannelResource(workspaceId, channelKey);
  const nowIso = new Date().toISOString();
  const latestTitle = resource.snippet?.title ?? channel.channelTitle;
  const latestCustomUrl = resource.snippet?.customUrl ?? channel.customUrl ?? null;
  const latestThumb =
    resource.snippet?.thumbnails?.high?.url ??
    resource.snippet?.thumbnails?.medium?.url ??
    resource.snippet?.thumbnails?.default?.url ??
    channel.profilePicture ??
    null;
  const subscriberCount = resource.statistics?.hiddenSubscriberCount
    ? null
    : Number(resource.statistics?.subscriberCount ?? 0);

  let updatedChannel: YoutubeChannelDoc = channel;
  updateDb((db) => {
    const idx = db.youtube_channels.findIndex(
      (item) => item.workspaceId === workspaceId && item.channelKey === channelKey,
    );
    if (idx >= 0) {
      db.youtube_channels[idx] = {
        ...db.youtube_channels[idx],
        channelTitle: latestTitle,
        customUrl: latestCustomUrl,
        profilePicture: latestThumb,
        subscriberCount,
        updatedAt: nowIso,
      };
      updatedChannel = db.youtube_channels[idx];
    }
  });

  return updatedChannel;
}

export async function syncAllWorkspaceChannels(
  workspaceId: string,
): Promise<{
  readonly synced: number;
  readonly channels: YoutubeChannelDoc[];
  readonly errors: Array<{ channelKey: string; error: string }>;
}> {
  const db = readDb();
  const connectedChannels = db.youtube_channels.filter(
    (c) => c.workspaceId === workspaceId && c.connected && c.channelId,
  );

  const errors: Array<{ channelKey: string; error: string }> = [];
  let synced = 0;

  for (const ch of connectedChannels) {
    try {
      await syncYouTubeChannel(workspaceId, ch.channelKey);
      synced++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push({ channelKey: ch.channelKey, error: msg });
    }
  }

  const freshDb = readDb();
  const updatedChannels = freshDb.youtube_channels.filter((c) => c.workspaceId === workspaceId);
  return { synced, channels: updatedChannels, errors };
}

export async function getYouTubeChannelSettings(workspaceId: string, channelKey: string) {
  const { channel, resource } = await getFullChannelResource(workspaceId, channelKey);
  const branding = resource.brandingSettings?.channel;
  const statistics = resource.statistics;
  return {
    channelId: channel.channelId,
    title: resource.snippet?.title ?? channel.channelTitle,
    description: resource.snippet?.description ?? "",
    customUrl: resource.snippet?.customUrl ?? null,
    thumbnailUrl: resource.snippet?.thumbnails?.medium?.url ?? resource.snippet?.thumbnails?.default?.url ?? null,
    country: branding?.country ?? "",
    defaultLanguage: branding?.defaultLanguage ?? resource.snippet?.defaultLanguage ?? "",
    keywords: branding?.keywords ?? "",
    subscriberCount: statistics?.hiddenSubscriberCount ? null : Number(statistics?.subscriberCount ?? 0),
    viewCount: Number(statistics?.viewCount ?? 0),
    videoCount: Number(statistics?.videoCount ?? 0),
  };
}

export async function updateYouTubeChannelSettings(input: {
  workspaceId: string;
  channelKey: string;
  description: string;
  country: string;
  defaultLanguage: string;
  keywords: string;
}) {
  if (input.description.length > 1000) throw new Error("Channel description must be 1,000 characters or fewer.");
  if (input.country && !/^[A-Z]{2}$/.test(input.country)) throw new Error("Choose a valid two-letter country code.");
  if (input.defaultLanguage && !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(input.defaultLanguage)) throw new Error("Enter a valid language code, such as en or en-US.");
  if (input.keywords.length > 500) throw new Error("Channel keywords must be 500 characters or fewer.");
  const { channel, resource, youtube } = await getFullChannelResource(input.workspaceId, input.channelKey);
  const current = resource.brandingSettings?.channel ?? {};
  await youtube.channels.update({
    part: ["brandingSettings"],
    requestBody: {
      id: channel.channelId!,
      brandingSettings: {
        channel: {
          ...current,
          title: resource.snippet?.title ?? channel.channelTitle,
          description: input.description,
          country: input.country,
          defaultLanguage: input.defaultLanguage,
          keywords: input.keywords,
        },
      },
    },
  });
  return getYouTubeChannelSettings(input.workspaceId, input.channelKey);
}

export async function getYouTubeChannelAnalytics(input: {
  workspaceId: string;
  channelKey: string;
  days: number;
}) {
  const { channel, youtube, analytics, token } = await getFullChannelResource(input.workspaceId, input.channelKey);
  if (!(token.scope ?? "").includes("https://www.googleapis.com/auth/yt-analytics.readonly")) {
    throw new Error("Reconnect this channel and approve YouTube Analytics access to view performance data.");
  }
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - Math.max(1, Math.min(365, input.days)) + 1);
  const dateKey = (date: Date) => date.toISOString().slice(0, 10);
  const [channelReport, videoReport] = await Promise.all([
    analytics.reports.query({
      ids: `channel==${channel.channelId}`,
      startDate: dateKey(start),
      endDate: dateKey(end),
      metrics: "views,estimatedMinutesWatched,subscribersGained,subscribersLost,likes",
      dimensions: "day",
      sort: "day",
    }),
    analytics.reports.query({
      ids: `channel==${channel.channelId}`,
      startDate: dateKey(start),
      endDate: dateKey(end),
      metrics: "views,likes,comments,averageViewDuration,estimatedMinutesWatched",
      dimensions: "video",
      sort: "-views",
      maxResults: 10,
    }),
  ]);
  const daily = (channelReport.data.rows ?? []).map((row) => ({
    date: String(row[0]),
    views: Number(row[1] ?? 0),
    watchMinutes: Number(row[2] ?? 0),
    subscribersGained: Number(row[3] ?? 0),
    subscribersLost: Number(row[4] ?? 0),
    likes: Number(row[5] ?? 0),
  }));
  const videoRows = (videoReport.data.rows ?? []).map((row) => ({
    videoId: String(row[0]),
    views: Number(row[1] ?? 0),
    likes: Number(row[2] ?? 0),
    comments: Number(row[3] ?? 0),
    averageViewDurationSec: Number(row[4] ?? 0),
    watchMinutes: Number(row[5] ?? 0),
  }));
  const videoDetails = videoRows.length ? await youtube.videos.list({ part: ["snippet", "statistics"], id: videoRows.map((row) => row.videoId) }) : null;
  const detailsById = new Map((videoDetails?.data.items ?? []).map((item) => [item.id, item]));
  const totals = daily.reduce((sum, item) => ({
    views: sum.views + item.views,
    watchMinutes: sum.watchMinutes + item.watchMinutes,
    subscribersGained: sum.subscribersGained + item.subscribersGained,
    subscribersLost: sum.subscribersLost + item.subscribersLost,
    likes: sum.likes + item.likes,
  }), { views: 0, watchMinutes: 0, subscribersGained: 0, subscribersLost: 0, likes: 0 });
  const profile = await getYouTubeChannelSettings(input.workspaceId, input.channelKey);
  return {
    channel: profile,
    range: { startDate: dateKey(start), endDate: dateKey(end), days: input.days },
    totals: { ...totals, netSubscribers: totals.subscribersGained - totals.subscribersLost },
    daily,
    topVideos: videoRows.map((row) => {
      const detail = detailsById.get(row.videoId);
      return { ...row, title: detail?.snippet?.title ?? "Video", thumbnailUrl: detail?.snippet?.thumbnails?.medium?.url ?? detail?.snippet?.thumbnails?.default?.url ?? null, url: `https://www.youtube.com/watch?v=${row.videoId}` };
    }),
  };
}

export async function uploadVideoToYouTube(
  job: PublishingJobDoc,
  mp4Path: string,
  thumbnailPath: string | null,
  onProgress?: (pct: number) => void,
): Promise<{
  readonly youtubeVideoId: string;
  readonly youtubeUrl: string;
  readonly simulated: boolean;
  readonly thumbnailWarning: string | null;
  readonly privacyStatus: "private" | "unlisted" | "public";
}> {
  const db = readDb();
  const tokenDoc = db.youtube_tokens.find(
    (t) =>
      t.workspaceId === job.workspaceId && t.channelKey === job.channelKey,
  );
  // Upload scheduled posts privately while their release time is still ahead. If the
  // server missed that time, publish publicly on recovery instead of uploading private.
  const publishAtMs = Date.parse(job.publishAt);
  const hasFutureSchedule = Number.isFinite(publishAtMs) && publishAtMs > Date.now() + 60_000;
  const isOverdueScheduledPost = Number.isFinite(publishAtMs) && publishAtMs <= Date.now() + 60_000;
  const privacyStatus = hasFutureSchedule
    ? "private"
    : isOverdueScheduledPost && job.metadata.privacyStatus === "private"
      ? "public"
      : job.metadata.privacyStatus;

  if (!isGoogleOAuthConfigured() || !tokenDoc) {
    throw new Error(
      !isGoogleOAuthConfigured()
        ? "YouTube publishing is unavailable until Google OAuth is configured."
        : "Connect this YouTube channel before publishing.",
    );
  }

  if (!fs.existsSync(mp4Path)) {
    throw new Error(`Rendered MP4 not found at ${mp4Path}`);
  }

  // Ensure file is standard H.264 + AAC with MOOV faststart to prevent YouTube "Processing abandoned"
  try {
    await normalizeVideoFile(mp4Path);
  } catch (normErr) {
    console.warn(`[YouTube Upload] Video normalization notice for ${mp4Path}:`, normErr);
    if (!isValidMp4File(mp4Path)) {
      throw new Error(`Video file at ${mp4Path} is truncated or invalid MP4 format: ${normErr instanceof Error ? normErr.message : String(normErr)}`);
    }
  }

  const refreshToken = decryptSecret(tokenDoc.encryptedRefreshToken);
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  const fileSize = fs.statSync(mp4Path).size;

  const publishAtFuture =
    job.publishAt && new Date(job.publishAt).getTime() > Date.now() + 60_000
      ? new Date(job.publishAt).toISOString()
      : undefined;

  const res = await youtube.videos.insert(
    {
      part: ["snippet", "status"],
      requestBody: {
        snippet: {
          title: job.metadata.title,
          description: job.metadata.description,
          tags: [...job.metadata.tags],
          categoryId: job.metadata.categoryId || "27",
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: false,
          ...(publishAtFuture ? { publishAt: publishAtFuture } : {}),
        },
      },
      media: {
        mimeType: "video/mp4",
        body: fs.createReadStream(mp4Path, { highWaterMark: 1024 * 1024 }),
      },
    },
    {
      onUploadProgress: (evt) => {
        if (onProgress && fileSize > 0) {
          onProgress(Math.min(99, Math.round((evt.bytesRead / fileSize) * 100)));
        }
      },
    },
  );

  const youtubeVideoId = res.data.id;
  if (!youtubeVideoId) {
    throw new Error("YouTube videos.insert succeeded without returning a video ID");
  }

  let thumbnailWarning: string | null = null;
  let actualPrivacyStatus: "private" | "unlisted" | "public" = res.data.status?.privacyStatus === "public" || res.data.status?.privacyStatus === "unlisted" ? res.data.status.privacyStatus : "private";
  try {
    const currentStatus = await youtube.videos.list({ part: ["status"], id: [youtubeVideoId] });
    const currentPrivacy = currentStatus.data.items?.[0]?.status?.privacyStatus;
    if (currentPrivacy === "public" || currentPrivacy === "unlisted" || currentPrivacy === "private") actualPrivacyStatus = currentPrivacy;
  } catch (error) {
    console.warn(`[YouTube] Could not confirm ${youtubeVideoId} visibility after upload:`, error instanceof Error ? error.message : "Unknown error");
  }
  if (privacyStatus === "public" && actualPrivacyStatus !== "public") {
    try {
      await youtube.videos.update({ part: ["status"], requestBody: { id: youtubeVideoId, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } } });
      const currentStatus = await youtube.videos.list({ part: ["status"], id: [youtubeVideoId] });
      const currentPrivacy = currentStatus.data.items?.[0]?.status?.privacyStatus;
      if (currentPrivacy === "public") actualPrivacyStatus = "public";
    } catch (error) {
      thumbnailWarning = `Video uploaded, but YouTube kept it private: ${error instanceof Error ? error.message : "YouTube did not allow public visibility."}`;
    }
    if (actualPrivacyStatus !== "public" && !thumbnailWarning) thumbnailWarning = "Video uploaded, but YouTube kept it private. Use Publish now to retry or check the channel’s publishing permissions.";
  }
  const isGoldenLegacyThumb =
    typeof thumbnailPath === "string" &&
    /(?:ShortsThumbnail|LongFormThumbnail|RichestCompanies-16x9)\.png$/i.test(thumbnailPath);
  if (thumbnailPath && !isGoldenLegacyThumb && fs.existsSync(thumbnailPath)) {
    try {
      if (job.format === "short") await waitForShortsProcessing(youtube, youtubeVideoId);
      await youtube.thumbnails.set({
        videoId: youtubeVideoId,
        media: { mimeType: thumbnailPath.toLowerCase().endsWith(".jpg") || thumbnailPath.toLowerCase().endsWith(".jpeg") ? "image/jpeg" : "image/png", body: fs.createReadStream(thumbnailPath) },
      });
    } catch (error) {
      const details = error as { code?: number; message?: string };
      const thumbnailMessage = details.code === 403
        ? "Video uploaded, but YouTube rejected the custom thumbnail. Enable custom thumbnail features for this channel in YouTube Studio, then retry the thumbnail."
        : `Video uploaded, but the custom thumbnail could not be set: ${details.message ?? "unknown YouTube API error"}`;
      thumbnailWarning = [thumbnailWarning, thumbnailMessage].filter(Boolean).join(" ");
      console.warn(`[YouTube] ${thumbnailMessage}`);
    }
  }

  if (onProgress) {
    onProgress(100);
  }

  return {
    youtubeVideoId,
    youtubeUrl: `https://www.youtube.com/watch?v=${youtubeVideoId}`,
    simulated: false,
    thumbnailWarning,
    privacyStatus: actualPrivacyStatus,
  };
}

async function waitForShortsProcessing(youtube: ReturnType<typeof google.youtube>, videoId: string): Promise<void> {
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    const response = await youtube.videos.list({ part: ["processingDetails"], id: [videoId] });
    const status = response.data.items?.[0]?.processingDetails?.processingStatus;
    if (status === "succeeded") return;
    if (status === "failed" || status === "terminated") throw new Error(`YouTube video processing ${status}; the custom thumbnail was not set.`);
    await new Promise((resolve) => setTimeout(resolve, 20_000));
  }
  throw new Error("YouTube is still processing the Short. Its video is uploaded; retry setting the thumbnail after processing completes.");
}

export async function isYouTubeVideoPublic(job: PublishingJobDoc): Promise<boolean> {
  if (!job.youtubeVideoId) return false;
  const tokenDoc = readDb().youtube_tokens.find((token) => token.workspaceId === job.workspaceId && token.channelKey === job.channelKey);
  if (!tokenDoc) return false;
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  oauth2Client.setCredentials({ refresh_token: decryptSecret(tokenDoc.encryptedRefreshToken) });
  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  const response = await youtube.videos.list({ part: ["status"], id: [job.youtubeVideoId] });
  return response.data.items?.[0]?.status?.privacyStatus === "public";
}

export async function updateScheduledYouTubeVideo(job: PublishingJobDoc): Promise<string | null> {
  if (!job.youtubeVideoId) return null;
  const publishAt = new Date(job.publishAt);
  if (Number.isNaN(publishAt.getTime()) || publishAt.getTime() < Date.now() + 30 * 60_000) {
    throw new Error("Choose a YouTube publish time at least 30 minutes in the future.");
  }
  const tokenDoc = readDb().youtube_tokens.find(
    (token) => token.workspaceId === job.workspaceId && token.channelKey === job.channelKey,
  );
  if (!tokenDoc) throw new Error("Reconnect the YouTube channel to update its scheduled video.");
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  oauth2Client.setCredentials({ refresh_token: decryptSecret(tokenDoc.encryptedRefreshToken) });
  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  await youtube.videos.update({
    part: ["snippet", "status"],
    requestBody: {
      id: job.youtubeVideoId,
      snippet: {
        title: job.metadata.title,
        description: job.metadata.description,
        tags: [...job.metadata.tags],
        categoryId: job.metadata.categoryId || "27",
      },
      status: {
        privacyStatus: "private",
        publishAt: publishAt.toISOString(),
        selfDeclaredMadeForKids: false,
      },
    },
  });
  const video = readDb().rendered_videos.find((item) => item.projectId === job.projectId && item.workspaceId === job.workspaceId);
  if (video?.thumbnailPath && fs.existsSync(video.thumbnailPath)) {
    try {
      await youtube.thumbnails.set({
        videoId: job.youtubeVideoId,
        media: { mimeType: video.thumbnailPath.toLowerCase().endsWith(".jpg") || video.thumbnailPath.toLowerCase().endsWith(".jpeg") ? "image/jpeg" : "image/png", body: fs.createReadStream(video.thumbnailPath) },
      });
    } catch (error) {
      const details = error as { code?: number; message?: string };
      const warning = details.code === 403
        ? "Thumbnail saved in your workspace, but YouTube cannot set custom thumbnails for this channel yet. Enable thumbnail features in YouTube Studio."
        : `Thumbnail saved in your workspace, but YouTube did not accept it: ${details.message ?? "unknown API error"}`;
      console.warn(`[YouTube] ${warning}`);
      return warning;
    }
  }
  return null;
}

export async function makeScheduledYouTubeVideoPublicNow(job: PublishingJobDoc): Promise<void> {
  if (!job.youtubeVideoId) throw new Error("This video has not uploaded to YouTube yet.");
  const tokenDoc = readDb().youtube_tokens.find((token) => token.workspaceId === job.workspaceId && token.channelKey === job.channelKey);
  if (!tokenDoc) throw new Error("Reconnect the YouTube channel before publishing this scheduled video.");
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  oauth2Client.setCredentials({ refresh_token: decryptSecret(tokenDoc.encryptedRefreshToken) });
  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  const updated = await youtube.videos.update({
    part: ["snippet", "status"],
    requestBody: {
      id: job.youtubeVideoId,
      snippet: { title: job.metadata.title, description: job.metadata.description, tags: [...job.metadata.tags], categoryId: job.metadata.categoryId || "27" },
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
    },
  });
  let visibility = updated.data.status?.privacyStatus;
  if (visibility !== "public") {
    const confirmed = await youtube.videos.list({ part: ["status"], id: [job.youtubeVideoId] });
    visibility = confirmed.data.items?.[0]?.status?.privacyStatus;
  }
  if (visibility !== "public") throw new Error("YouTube accepted the update but the video is still not public. Check the channel’s publishing permissions and retry.");
}

export async function cancelScheduledYouTubeVideo(job: PublishingJobDoc): Promise<void> {
  if (!job.youtubeVideoId) return;
  const tokenDoc = readDb().youtube_tokens.find((token) => token.workspaceId === job.workspaceId && token.channelKey === job.channelKey);
  if (!tokenDoc) throw new Error("Reconnect the YouTube channel before removing its scheduled video.");
  const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
  oauth2Client.setCredentials({ refresh_token: decryptSecret(tokenDoc.encryptedRefreshToken) });
  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  await youtube.videos.update({
    part: ["status"],
    requestBody: { id: job.youtubeVideoId, status: { privacyStatus: "private", selfDeclaredMadeForKids: false } },
  });
}

export async function postFirstCommentOnYouTube(
  job: PublishingJobDoc,
  commentText: string,
): Promise<string | null> {
  if (!job.youtubeVideoId || !commentText.trim()) return null;
  const tokenDoc = readDb().youtube_tokens.find(
    (token) => token.workspaceId === job.workspaceId && token.channelKey === job.channelKey,
  );
  if (!tokenDoc) return null;
  try {
    const oauth2Client = createOAuthClient(getYouTubeRedirectUri());
    oauth2Client.setCredentials({ refresh_token: decryptSecret(tokenDoc.encryptedRefreshToken) });
    const youtube = google.youtube({ version: "v3", auth: oauth2Client });
    const inserted = await youtube.commentThreads.insert({
      part: ["snippet"],
      requestBody: {
        snippet: {
          videoId: job.youtubeVideoId,
          topLevelComment: {
            snippet: {
              textOriginal: commentText.trim().slice(0, 1000),
            },
          },
        },
      },
    });
    return inserted.data.id ?? null;
  } catch (err) {
    console.warn(`[YouTube] Auto-comment skipped for ${job.youtubeVideoId}:`, err instanceof Error ? err.message : String(err));
    return null;
  }
}
