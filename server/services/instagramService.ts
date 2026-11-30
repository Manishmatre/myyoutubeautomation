import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import { readDb, updateDb } from "../db/store";
import type { VideoProjectDoc, RenderedVideoDoc, InstagramImportDoc } from "../types/automation";
import { enqueuePublishingJob, processPublishingJob } from "./queueService";
import { renderThumbnailForProject } from "./renderService";
import { normalizeVideoFile } from "./videoNormalization";

export interface InstagramImportItem {
  readonly url: string;
  readonly caption?: string;
  readonly thumbnail?: string;
  readonly shortcode?: string;
  readonly postUrl?: string;
  readonly handle?: string;
}

export interface InstagramImportInput {
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly handle?: string;
  readonly urls?: readonly string[];
  readonly items?: readonly InstagramImportItem[];
  readonly intervalMinutes?: number;
  readonly startMode?: "now" | "custom";
  readonly startDate?: string;
  readonly timeIst?: string;
  readonly maxVideos?: number;
  readonly allowDuplicates?: boolean;
}

export interface InstagramImportResult {
  readonly success: boolean;
  readonly importedCount: number;
  readonly skippedCount: number;
  readonly projects: readonly VideoProjectDoc[];
  readonly error?: string;
}

export function cleanHandle(input: string): string {
  let cleaned = input.trim();
  cleaned = cleaned.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "");
  cleaned = cleaned.replace(/^@/, "");
  cleaned = cleaned.split("/")[0].split("?")[0].trim();
  return cleaned;
}

export function extractShortcode(url: string): string | null {
  const match = url.match(/instagram\.com\/(?:reel|p|tv)\/([a-zA-Z0-9_-]+)/i);
  return match ? match[1] : null;
}

export function isValidMp4File(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size < 1024) return false;
    const fd = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(64);
    fs.readSync(fd, buffer, 0, 64, 0);
    fs.closeSync(fd);
    const str = buffer.toString("utf8").toLowerCase();
    if (
      str.includes("<!doctype") ||
      str.includes("<html") ||
      str.includes("<head") ||
      str.includes("<body") ||
      str.includes("<?xml") ||
      str.includes("{\n") ||
      str.includes('{"')
    ) {
      return false;
    }
    return buffer.includes("ftyp") || buffer.includes("moov") || buffer.includes("mdat");
  } catch {
    return false;
  }
}

function downloadFileToDisk(url: string, destination: string, redirectCount = 0): Promise<number> {
  if (redirectCount > 5) {
    return Promise.reject(new Error("Too many redirects while downloading video."));
  }

  return new Promise((resolve, reject) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      reject(new Error(`Invalid URL: ${url}`));
      return;
    }

    const client = parsedUrl.protocol === "http:" ? http : https;
    const request = client.get(
      url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "*/*",
        },
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const redirectUrl = new URL(res.headers.location, url).toString();
          downloadFileToDisk(redirectUrl, destination, redirectCount + 1).then(resolve).catch(reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`Failed to download video stream, HTTP status: ${res.statusCode}`));
          return;
        }
        const contentType = String(res.headers["content-type"] || "");
        if (contentType.includes("text/html")) {
          reject(new Error("URL returned an HTML webpage instead of a direct MP4 video stream."));
          return;
        }

        const expectedLength = parseInt(String(res.headers["content-length"] || "0"), 10);
        let receivedLength = 0;

        const fileStream = fs.createWriteStream(destination);
        res.on("data", (chunk: Buffer) => {
          receivedLength += chunk.length;
        });

        res.pipe(fileStream);

        fileStream.on("finish", () => {
          fileStream.close(() => {
            try {
              if (expectedLength > 0 && receivedLength < expectedLength) {
                try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
                reject(new Error(`Video stream truncated: received ${receivedLength} of ${expectedLength} bytes.`));
                return;
              }
              const size = fs.statSync(destination).size;
              if (size < 1024) {
                try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
                reject(new Error(`Downloaded file is too small (${size} bytes). Likely invalid or empty.`));
                return;
              }
              resolve(size);
            } catch (e) {
              reject(e);
            }
          });
        });

        fileStream.on("error", (err) => {
          try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
          reject(err);
        });

        res.on("error", (err) => {
          try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
          reject(err);
        });
      },
    );

    request.on("error", (err) => {
      try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
      reject(err);
    });

    request.setTimeout(12_000, () => {
      request.destroy();
      try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
      reject(new Error("Video download timed out"));
    });
  });
}

async function downloadFileWithRetry(url: string, destination: string, maxAttempts = 1): Promise<number> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await downloadFileToDisk(url, destination);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(`[Download] Attempt ${attempt}/${maxAttempts} failed for ${url.slice(0, 80)}: ${lastError.message}`);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
  }
  throw lastError || new Error("Failed to download video after retries.");
}

/**
 * Downloads a video using standalone yt-dlp binary if available.
 */
export async function downloadWithYtDlp(url: string, destination: string, cookie?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const args = [
      "--no-warnings",
      "--no-check-certificates",
      "-f", "best[ext=mp4]/best",
      "-o", destination,
    ];
    if (cookie) {
      args.push("--add-header", `Cookie: ${cookie}`);
    }
    args.push(url);

    try {
      const proc = spawn("yt-dlp", args, { stdio: ["ignore", "ignore", "ignore"] });
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch { /* ignore kill error */ }
        resolve(false);
      }, 12_000);

      proc.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0 && isValidMp4File(destination)) {
          resolve(true);
        } else {
          resolve(false);
        }
      });
      proc.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

/**
 * Universal video resolver & downloader:
 * Tries direct download, embed shortcode resolution, yt-dlp, and normalization.
 */
export async function downloadAnyVideoStream(url: string, destination: string, cookie?: string): Promise<boolean> {
  try {
    const effectiveShortcode = extractShortcode(url);

    // 1. If direct MP4 or CDN URL, try direct download
    if (url.includes(".mp4") || url.includes("scontent") || url.includes("fbcdn")) {
      try {
        await downloadFileWithRetry(url, destination);
        if (isValidMp4File(destination)) {
          await normalizeVideoFile(destination);
          return true;
        }
      } catch {
        // Fall through
      }
    }

    // 2. If shortcode available, try embed extraction
    if (effectiveShortcode) {
      const resolved = await resolveReelFromEmbed(effectiveShortcode, cookie);
      if (resolved?.url) {
        try {
          await downloadFileWithRetry(resolved.url, destination);
          if (isValidMp4File(destination)) {
            await normalizeVideoFile(destination);
            return true;
          }
        } catch {
          // Fall through
        }
      }
    }

    // 3. Fallback: yt-dlp download
    const ytSuccess = await downloadWithYtDlp(url, destination, cookie);
    if (ytSuccess && isValidMp4File(destination)) {
      await normalizeVideoFile(destination);
      return true;
    }

    // 4. Final attempt: direct fetch on original url if not tried yet
    if (!url.includes(".mp4")) {
      try {
        await downloadFileWithRetry(url, destination);
        if (isValidMp4File(destination)) {
          await normalizeVideoFile(destination);
          return true;
        }
      } catch {
        // Failed
      }
    }
  } catch (err) {
    console.warn(`[Video Download] Error downloading ${url}:`, err instanceof Error ? err.message : err);
  }

  return false;
}

/**
 * Resolves video media and caption directly from Instagram's public embed or JSON endpoint.
 * Works even when cloud servers are blocked from the standard API.
 */
export async function resolveReelFromEmbed(shortcode: string, cookie?: string): Promise<InstagramImportItem | null> {
  // 1. Try public embed endpoint
  try {
    const embedUrl = `https://www.instagram.com/p/${encodeURIComponent(shortcode)}/embed/captioned/`;
    const headers: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    if (cookie) headers["Cookie"] = cookie;

    const res = await fetch(embedUrl, { headers, signal: AbortSignal.timeout(6000) });

    if (res.ok) {
      const html = await res.text();

      // Extract video URL (handles unicode escaped forward slashes & ampersands)
      let videoUrl: string | null = null;
      const vMatch = html.match(/"video_url":"([^"]+)"/) || html.match(/<video[^>]+src="([^"]+)"/);
      if (vMatch && vMatch[1]) {
        videoUrl = vMatch[1].replace(/\\u0026/g, "&").replace(/\\/g, "");
      }

      // Extract poster / thumbnail
      let thumbnail: string | undefined;
      const tMatch = html.match(/"display_url":"([^"]+)"/) || html.match(/<img[^>]+class="[^"]*EmbeddedMediaImage[^"]*"[^>]+src="([^"]+)"/);
      if (tMatch && tMatch[1]) {
        thumbnail = tMatch[1].replace(/\\u0026/g, "&").replace(/\\/g, "");
      }

      // Extract caption text
      let caption: string | undefined;
      const cMatch = html.match(/class="Caption"[^>]*>([\s\S]*?)<\/div>/i) || html.match(/"caption":"([^"]+)"/);
      if (cMatch && cMatch[1]) {
        caption = cMatch[1]
          .replace(/<[^>]+>/g, " ")
          .replace(/\\n/g, "\n")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .trim();
      }

      if (videoUrl) {
        return {
          url: videoUrl,
          caption: caption || `Instagram Reel #${shortcode}`,
          thumbnail,
          shortcode,
          postUrl: `https://www.instagram.com/reel/${shortcode}/`,
        };
      }
    }
  } catch (err) {
    console.warn(`[Instagram] Embed resolve notice for ${shortcode}:`, err instanceof Error ? err.message : err);
  }

  // 2. Fallback: Query ?__a=1&__d=dis with cookie
  if (cookie) {
    try {
      const jsonUrl = `https://www.instagram.com/reel/${encodeURIComponent(shortcode)}/?__a=1&__d=dis`;
      const res = await fetch(jsonUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "X-IG-App-ID": "936619743392459",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cookie,
        },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const media = (data?.graphql as Record<string, unknown>)?.shortcode_media as Record<string, unknown> ||
          ((data?.items as Record<string, unknown>[])?.[0]);
        const videoUrl = (media?.video_url as string) || ((media?.video_versions as Record<string, unknown>[])?.[0]?.url as string);
        const displayUrl = (media?.display_url as string);
        const caption = ((media?.edge_media_to_caption as Record<string, unknown>)?.edges as Array<{ node: { text: string } }>)?.[0]?.node?.text;
        if (videoUrl) {
          return {
            url: videoUrl,
            caption: caption || `Instagram Reel #${shortcode}`,
            thumbnail: displayUrl,
            shortcode,
            postUrl: `https://www.instagram.com/reel/${shortcode}/`,
          };
        }
      }
    } catch {
      // Ignore fallback error
    }
  }

  return null;
}

export function getInstagramCookie(workspaceId?: string): string {
  if (process.env.INSTAGRAM_SESSION_ID) {
    return `sessionid=${process.env.INSTAGRAM_SESSION_ID};`;
  }
  if (process.env.INSTAGRAM_COOKIE) {
    return process.env.INSTAGRAM_COOKIE;
  }
  const db = readDb();
  if (workspaceId) {
    const setting = db.automation_settings.find((s) => s.workspaceId === workspaceId);
    const cookie = ((setting as Record<string, unknown>)?.instagramCookie as string) || "";
    if (cookie) return cookie;
  }
  // Server-wide fallback: if any workspace has a synced Instagram session cookie, use it
  for (const s of db.automation_settings) {
    const cookie = ((s as Record<string, unknown>)?.instagramCookie as string) || "";
    if (cookie) return cookie;
  }
  return "";
}

export function saveInstagramCookie(workspaceId: string, cookie: string): void {
  const nowIso = new Date().toISOString();
  updateDb((draft) => {
    const idx = draft.automation_settings.findIndex((s) => s.workspaceId === workspaceId);
    if (idx >= 0) {
      draft.automation_settings[idx] = {
        ...draft.automation_settings[idx],
        instagramCookie: cookie,
        instagramCookieUpdatedAt: nowIso,
      };
    } else {
      draft.automation_settings.push({
        _id: `sett_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        channelKey: "channel_A",
        enabled: false,
        prompt: "",
        timeIst: "18:00",
        format: "short",
        leadTimeMinutes: 360,
        socialAccountIds: [],
        instagramCookie: cookie,
        instagramCookieUpdatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      } as unknown as typeof draft.automation_settings[0]);
    }
  });
}

/**
 * Resolves Instagram Reels for a given handle or URLs.
 */
export async function resolveInstagramReels(handle: string, maxCount = 50, workspaceId?: string): Promise<InstagramImportItem[]> {
  const username = cleanHandle(handle);
  if (!username) return [];

  const items: InstagramImportItem[] = [];
  const cookie = getInstagramCookie(workspaceId);

  // Attempt 1: Instagram web profile info API (works when session cookie is synced)
  try {
    const profileUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`;
    const headers: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "X-IG-App-ID": "936619743392459",
      "X-Requested-With": "XMLHttpRequest",
      Referer: `https://www.instagram.com/${username}/`,
      Accept: "*/*",
    };
    if (cookie) {
      headers["Cookie"] = cookie;
    }

    const res = await fetch(profileUrl, { headers, signal: AbortSignal.timeout(5000) });

    if (res.ok) {
      const data = (await res.json()) as {
        data?: {
          user?: {
            edge_owner_to_timeline_media?: {
              edges?: Array<{
                node?: {
                  is_video?: boolean;
                  video_url?: string;
                  display_url?: string;
                  shortcode?: string;
                  edge_media_to_caption?: { edges?: Array<{ node?: { text?: string } }> };
                };
              }>;
            };
          };
        };
      };

      const edges = data?.data?.user?.edge_owner_to_timeline_media?.edges ?? [];
      for (const edge of edges) {
        const node = edge.node;
        if (!node?.is_video) continue;
        const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text ?? `Reel from @${username}`;
        const shortcode = node.shortcode;
        const postUrl = shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined;

        if (node.video_url) {
          items.push({
            url: node.video_url,
            caption,
            thumbnail: node.display_url,
            shortcode,
            postUrl,
            handle: username,
          });
        } else if (shortcode) {
          items.push({
            url: `https://www.instagram.com/reel/${shortcode}/`,
            caption,
            thumbnail: node.display_url,
            shortcode,
            postUrl,
            handle: username,
          });
        }
        if (items.length >= maxCount) break;
      }
    }

    if (items.length === 0) {
      // Attempt 2: Alternative ?__a=1&__d=dis endpoint
      try {
        const altUrl = `https://www.instagram.com/${encodeURIComponent(username)}/?__a=1&__d=dis`;
        const altRes = await fetch(altUrl, { headers, signal: AbortSignal.timeout(5000) });
        if (altRes.ok) {
          const altData = (await altRes.json()) as {
            graphql?: { user?: { edge_owner_to_timeline_media?: { edges?: Array<{ node?: { is_video?: boolean; video_url?: string; display_url?: string; shortcode?: string; edge_media_to_caption?: { edges?: Array<{ node?: { text?: string } }> } } }> } } };
          };
          const edges = altData?.graphql?.user?.edge_owner_to_timeline_media?.edges ?? [];
          for (const edge of edges) {
            const node = edge.node;
            if (!node?.is_video) continue;
            const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text ?? `Reel from @${username}`;
            const shortcode = node.shortcode;
            if (node.video_url) {
              items.push({
                url: node.video_url,
                caption,
                thumbnail: node.display_url,
                shortcode,
                postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined,
                handle: username,
              });
            } else if (shortcode) {
              items.push({
                url: `https://www.instagram.com/reel/${shortcode}/`,
                caption,
                thumbnail: node.display_url,
                shortcode,
                postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined,
                handle: username,
              });
            }
            if (items.length >= maxCount) break;
          }
        }
      } catch {
        // Ignore fallback error
      }
    }
  } catch (err) {
    console.warn(`[Instagram] Profile fetch error for @${username}:`, err instanceof Error ? err.message : err);
  }

  return items;
}

/**
 * Returns all imported video records for a workspace.
 */
export function getInstagramImportHistory(workspaceId: string): {
  sources: Array<{
    handle: string;
    totalImported: number;
    channelKey: string;
    lastImportAt: string;
    videos: InstagramImportDoc[];
  }>;
  totalImports: number;
} {
  const db = readDb();
  const records = (db.instagram_imports ?? []).filter((r) => r.workspaceId === workspaceId);

  const groups: Record<string, InstagramImportDoc[]> = {};
  for (const rec of records) {
    const key = rec.handle.toLowerCase();
    if (!groups[key]) groups[key] = [];
    groups[key].push(rec);
  }

  const sources = Object.entries(groups).map(([handle, vids]) => {
    vids.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    return {
      handle: `@${handle}`,
      totalImported: vids.length,
      channelKey: vids[0]?.channelKey ?? "",
      lastImportAt: vids[0]?.importedAt ?? "",
      videos: vids,
    };
  });

  sources.sort((a, b) => b.lastImportAt.localeCompare(a.lastImportAt));

  return {
    sources,
    totalImports: records.length,
  };
}

/**
 * Returns a Set of imported URLs, shortcodes, and links to avoid duplicates.
 * Scoped strictly per-channel when channelKey is provided so the same video
 * can be scheduled to different channels without collision.
 */
export function getImportedUrlsSet(workspaceId: string, channelKey?: string): Set<string> {
  const db = readDb();
  const set = new Set<string>();

  for (const r of db.instagram_imports ?? []) {
    if (r.workspaceId !== workspaceId) continue;
    // Strictly isolate duplicate checking per channel
    if (channelKey && r.channelKey !== channelKey) continue;
    if (r.postUrl) {
      const clean = r.postUrl.toLowerCase().trim();
      set.add(clean);
      set.add(clean.replace(/\/$/, ""));
      try {
        const u = new URL(clean);
        set.add(u.origin + u.pathname.replace(/\/$/, ""));
      } catch {
        /* ignore URL parse error */
      }
    }
    if (r.shortcode) {
      set.add(r.shortcode.toLowerCase().trim());
    }
  }

  for (const p of db.video_projects) {
    if (p.workspaceId !== workspaceId) continue;
    // Strictly isolate duplicate checking per channel
    if (channelKey && p.channelKey !== channelKey) continue;
    if (p.hook && (p.hook.startsWith("http") || p.hook.includes("instagram.com"))) {
      const clean = p.hook.toLowerCase().trim();
      set.add(clean);
      set.add(clean.replace(/\/$/, ""));
    }
    if (p.topic && (p.topic.startsWith("http") || p.topic.includes("instagram.com"))) {
      const clean = p.topic.toLowerCase().trim();
      set.add(clean);
      set.add(clean.replace(/\/$/, ""));
    }
  }

  return set;
}

/**
 * Main import controller: downloads videos, deduplicates, enhances metadata, schedules with 3h gap, and sends to YouTube.
 */
export async function importInstagramVideos(input: InstagramImportInput): Promise<InstagramImportResult> {
  const {
    workspaceId,
    channelKey,
    handle,
    urls = [],
    items = [],
    intervalMinutes = 180, // default 3 hours!
    startMode = "now",
    startDate,
    timeIst = "18:00",
    maxVideos = 50,
    allowDuplicates = false,
  } = input;

  const db = readDb();
  const channel = db.youtube_channels.find((c) => c.workspaceId === workspaceId && c.channelKey === channelKey);
  const tokenExists = db.youtube_tokens.some((t) => t.workspaceId === workspaceId && t.channelKey === channelKey);

  if (!channel?.connected || !tokenExists) {
    throw new Error("Connect the selected YouTube channel before importing and scheduling videos.");
  }

  // Deduplication is scoped to this target channel so the same video can be uploaded to other channels
  const importedSet = allowDuplicates ? new Set<string>() : getImportedUrlsSet(workspaceId, channelKey);

  // 1. Gather all candidates
  const candidates: InstagramImportItem[] = [];

  // Items passed from extension or client
  for (const it of items) {
    candidates.push(it);
  }

  // Direct URLs provided
  for (const rawUrl of urls) {
    const trimmed = rawUrl.trim();
    if (!trimmed) continue;
    const shortcode = extractShortcode(trimmed);
    candidates.push({
      url: trimmed,
      caption: `Reel import`,
      shortcode: shortcode || undefined,
      postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : trimmed,
    });
  }

  // If handle provided, resolve reels
  if (handle && handle.trim()) {
    const fetched = await resolveInstagramReels(handle.trim(), maxVideos, workspaceId);
    for (const item of fetched) {
      if (!candidates.some((c) => c.url === item.url || (c.shortcode && c.shortcode === item.shortcode))) {
        candidates.push(item);
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      handle
        ? `No public videos found for Instagram handle @${cleanHandle(handle)}. Use our Chrome Extension on the Instagram profile to 1-click import all reels with 100% success rate!`
        : "Provide an Instagram handle, paste Reel links, or use the Chrome Extension to select videos."
    );
  }

  // 2. Filter out already-imported videos (Deduplication!)
  const unimportedCandidates: InstagramImportItem[] = [];
  let skippedCount = 0;

  for (const cand of candidates) {
    const candUrl = cand.url.toLowerCase().trim();
    const candPostUrl = (cand.postUrl || "").toLowerCase().trim();
    const candShortcode = (cand.shortcode || "").toLowerCase().trim();

    const isDuplicate =
      (candPostUrl && importedSet.has(candPostUrl)) ||
      (candShortcode && importedSet.has(candShortcode)) ||
      importedSet.has(candUrl);

    if (isDuplicate && !allowDuplicates) {
      skippedCount++;
    } else {
      unimportedCandidates.push(cand);
    }
  }

  if (unimportedCandidates.length === 0) {
    return {
      success: false,
      importedCount: 0,
      skippedCount,
      projects: [],
      error: `All ${skippedCount} videos from this source were already scheduled for ${channel.channelTitle} (${channelKey})! You can select a different YouTube channel to upload them there, or check "Allow Re-importing Existing Videos".`,
    };
  }

  const uploadRoot = path.resolve(process.cwd(), "data", "uploads", workspaceId);
  fs.mkdirSync(uploadRoot, { recursive: true });

  const createdProjects: VideoProjectDoc[] = [];
  const createdVideos: Array<{ projectId: string; videoId: string }> = [];
  const createdRecords: InstagramImportDoc[] = [];

  // Determine starting publish time
  let firstPublishAt: Date;
  if (startMode === "now" || !startDate) {
    firstPublishAt = new Date(Date.now() + 15 * 60_000); // 15 min buffer
  } else {
    const [year, month, day] = startDate.split("-").map(Number);
    const [hour, minute] = timeIst.split(":").map(Number);
    firstPublishAt = new Date(Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000);
  }

  for (const [index, item] of unimportedCandidates.slice(0, maxVideos).entries()) {
    let downloadUrl = item.url;
    let itemCaption = item.caption;
    let itemThumbnail = item.thumbnail;
    const effectiveShortcode = item.shortcode || extractShortcode(downloadUrl) || extractShortcode(item.postUrl || "");

    // If candidate URL is a reel link rather than direct video stream, resolve via embed first
    if (!downloadUrl.includes(".mp4") && !downloadUrl.includes("scontent") && !downloadUrl.includes("fbcdn") && effectiveShortcode) {
      const cookie = getInstagramCookie(workspaceId);
      const resolved = await resolveReelFromEmbed(effectiveShortcode, cookie);
      if (resolved?.url) {
        downloadUrl = resolved.url;
        if (resolved.caption) itemCaption = resolved.caption;
        if (resolved.thumbnail) itemThumbnail = resolved.thumbnail;
      }
    }

    const projectId = `upl_${crypto.randomUUID().slice(0, 12)}`;
    const videoId = `vid_${crypto.randomUUID().slice(0, 8)}`;
    const storedPath = path.join(uploadRoot, `${projectId}.mp4`);

    try {
      let downloaded = false;
      try {
        await downloadFileWithRetry(downloadUrl, storedPath);
        if (isValidMp4File(storedPath)) downloaded = true;
      } catch {
        // Fall back to universal downloader
      }

      if (!downloaded) {
        const cookie = getInstagramCookie(workspaceId);
        downloaded = await downloadAnyVideoStream(item.postUrl || item.url || downloadUrl, storedPath, cookie);
      }

      if (!downloaded || !isValidMp4File(storedPath)) {
        try {
          fs.unlinkSync(storedPath);
        } catch {
          // Ignore unlink error
        }
        console.warn(`[Instagram] Skipping item ${index + 1}: downloaded stream is not a valid MP4.`);
        continue;
      }

      // Normalize video with FFmpeg (+faststart, standard AAC audio) to guarantee YouTube acceptance
      try {
        await normalizeVideoFile(storedPath);
      } catch (normErr) {
        console.warn(`[Instagram] Skipping item ${index + 1}: video normalization failed (shortened or corrupted file):`, normErr);
        try { fs.unlinkSync(storedPath); } catch { /* Ignore unlink */ }
        continue;
      }
      const fileSizeMb = Number((fs.statSync(storedPath).size / (1024 * 1024)).toFixed(2));

      // Download thumbnail locally for offline preservation
      let storedThumbnailPath: string | null = null;
      let thumbnailUrl: string | null = itemThumbnail || null;
      if (itemThumbnail && itemThumbnail.startsWith("http")) {
        const thumbDest = path.join(uploadRoot, `${projectId}.jpg`);
        try {
          await downloadFileToDisk(itemThumbnail, thumbDest);
          if (fs.existsSync(thumbDest) && fs.statSync(thumbDest).size > 500) {
            storedThumbnailPath = thumbDest;
            thumbnailUrl = `/api/auto-publisher/thumbnail/${projectId}`;
          }
        } catch {
          // Keep remote thumbnail URL fallback
        }
      }

      // --- HIGH-CTR TITLE & DESCRIPTION GENERATION ---
      const rawCaption = (itemCaption || "").trim();

      // Clean title: Remove hashtags and mentions, keep all Unicode letters (Hindi, English, etc.)
      let cleanTitle = rawCaption
        .replace(/#[^\s#]+/gu, "")
        .replace(/@[^\s@]+/gu, "")
        .replace(/[\r\n]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      // Extract first punchy hook sentence (max 80 chars)
      const firstSentence = cleanTitle.split(/[.!?|]/)[0]?.trim() || cleanTitle;
      cleanTitle = (firstSentence.slice(0, 80) || `Viral Reel #${index + 1}`).trim();
      const fullTitle = `${cleanTitle} #Shorts`.slice(0, 100);

      // Extract SEO Tags from caption hashtags (supports Unicode)
      const hashtagMatches = (rawCaption.match(/#([^\s#,.]+)/gu) || [])
        .map((t) => t.replace(/^#/, "").trim())
        .filter((t) => t.length > 1 && t.length < 30);
      const tags = [...new Set([...hashtagMatches, "Shorts", "Viral", "Trending", "Reels"])].slice(0, 15);

      // Formatted YouTube Description
      const sourceHandle = cleanHandle(item.handle || handle || "Instagram");
      const description = [
        cleanTitle,
        "",
        rawCaption ? `📝 ${rawCaption}` : "",
        "",
        "----------------------------------------",
        `Original Video Credit: @${sourceHandle}`,
        item.postUrl ? `Watch original: ${item.postUrl}` : "",
        "",
        tags.map((t) => `#${t}`).join(" "),
      ]
        .filter((line) => line !== null && line !== undefined)
        .join("\n")
        .slice(0, 5000);

      const nowIso = new Date().toISOString();
      const scheduledPublishAt = new Date(firstPublishAt.getTime() + index * intervalMinutes * 60_000).toISOString();

      const project: VideoProjectDoc = {
        _id: projectId,
        workspaceId,
        title: fullTitle,
        topic: cleanTitle,
        niche: "entertainment",
        format: "short",
        compositionId: "UploadedVideo",
        channelKey,
        hook: cleanTitle,
        script: rawCaption,
        scenes: [],
        seo: {
          title: fullTitle,
          description,
          tags,
          categoryId: "24", // Entertainment
          privacyStatus: "private",
          publishAtIso: scheduledPublishAt,
        },
        status: "queued",
        createdAt: nowIso,
      };

      const video: RenderedVideoDoc = {
        _id: videoId,
        workspaceId,
        projectId,
        compositionId: "UploadedVideo",
        format: "short",
        mp4Path: storedPath,
        mp4Url: `/api/auto-publisher/media/${projectId}`,
        thumbnailPath: storedThumbnailPath,
        thumbnailUrl: thumbnailUrl || `/api/auto-publisher/thumbnail/${projectId}`,
        fileSizeMb,
        durationSec: 45,
        resolution: "1080x1920",
        fps: 30,
        renderedAt: nowIso,
      };

      const record: InstagramImportDoc = {
        _id: `rec_${crypto.randomUUID().slice(0, 10)}`,
        workspaceId,
        handle: sourceHandle,
        postUrl: item.postUrl || item.url,
        shortcode: item.shortcode,
        title: fullTitle,
        caption: rawCaption,
        projectId,
        channelKey,
        scheduledPublishAt,
        importedAt: nowIso,
      };

      createdProjects.push(project);
      createdVideos.push({ projectId, videoId });
      createdRecords.push(record);

      updateDb((draft) => {
        draft.video_projects.unshift(project);
        draft.rendered_videos.unshift(video);
        draft.instagram_imports = draft.instagram_imports || [];
        draft.instagram_imports.unshift(record);
      });

      // Background thumbnail rendering
      void renderThumbnailForProject(projectId, workspaceId).catch(() => {});
    } catch (downloadErr) {
      console.warn(`[Instagram] Failed to import ${item.url}:`, downloadErr instanceof Error ? downloadErr.message : downloadErr);
      if (fs.existsSync(storedPath)) {
        try {
          fs.unlinkSync(storedPath);
        } catch {
          // ignore cleanup errors
        }
      }
    }
  }

  if (createdProjects.length === 0) {
    throw new Error(
      `Could not download videos from the provided source. ${skippedCount > 0 ? `${skippedCount} videos were already imported previously.` : ""}`
    );
  }

  // Activate fully automatic scheduler
  updateDb((draft) => {
    const idx = draft.automation_settings.findIndex((s) => s.workspaceId === workspaceId);
    if (idx >= 0) {
      draft.automation_settings[idx] = {
        ...draft.automation_settings[idx],
        schedulerRunning: true,
        publishingMode: "fully-automatic",
        updatedAt: new Date().toISOString(),
      };
    }
  });

  // Enqueue publishing jobs with staggered schedule
  const createdJobs = createdVideos.map((item, index) => {
    const publishAt = new Date(firstPublishAt.getTime() + index * intervalMinutes * 60_000).toISOString();
    return enqueuePublishingJob({
      workspaceId,
      channelKey,
      projectId: item.projectId,
      videoId: item.videoId,
      publishAt,
    });
  });

  // Just-In-Time Background YouTube upload:
  // Only upload jobs scheduled within the next 60 minutes (or due now).
  // Future videos wait safely in the Studio Waiting List and drip to YouTube 1h before release!
  void (async () => {
    const now = Date.now();
    for (const job of createdJobs) {
      const jobTime = Date.parse(job.publishAt);
      if (Number.isFinite(jobTime) && jobTime <= now + 60 * 60_000) {
        try {
          await processPublishingJob(job._id, workspaceId);
        } catch (err) {
          console.warn(`[Instagram] Initial YouTube upload notice for job ${job._id}:`, err instanceof Error ? err.message : err);
        }
      }
    }
  })();

  return {
    success: true,
    importedCount: createdProjects.length,
    skippedCount,
    projects: createdProjects,
  };
}
