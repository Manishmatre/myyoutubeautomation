import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import { readDb, updateDb } from "../db/store";
import type { VideoProjectDoc, RenderedVideoDoc, InstagramImportDoc } from "../types/automation";
import { allocateChannelScheduleSlots, enqueueCrossPostJobsForChannelVideo, enqueuePublishingJob, triggerDueChannelUpload } from "./queueService";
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
  readonly startMode?: "after_last" | "now" | "custom" | "peak_hours";
  readonly startDate?: string;
  readonly timeIst?: string;
  readonly maxVideos?: number;
  readonly allowDuplicates?: boolean;
  readonly generateThumbnail?: boolean;
  /** Transient cookie header supplied by the signed-in browser for this import only. */
  readonly instagramCookie?: string;
}

export interface InstagramImportResult {
  readonly success: boolean;
  readonly importedCount: number;
  readonly skippedCount: number;
  readonly projects: readonly VideoProjectDoc[];
  readonly error?: string;
}

export interface AsyncImportJobState {
  readonly importJobId: string;
  readonly workspaceId: string;
  readonly channelKey: string;
  status: "fetching" | "downloading" | "cancelling" | "cancelled" | "completed" | "failed";
  cancelRequested?: boolean;
  totalRequested: number;
  processedCount: number;
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  failedItems: Array<{ title: string; source: string; reason: string }>;
  currentMessage: string;
  error?: string;
  firstPublishAtIso?: string;
  createdAt: string;
  updatedAt: string;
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

function downloadFileToDisk(url: string, destination: string, redirectCount = 0, signal?: AbortSignal, instagramCookie?: string): Promise<number> {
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

    const isIgHost = /(^|\.)instagram\.com$|(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/i.test(parsedUrl.hostname);
    const requestHeaders: Record<string, string> = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Referer: isIgHost ? "https://www.instagram.com/" : `${parsedUrl.origin}/`,
      Accept: "*/*",
    };
    // Instagram media links can be session-gated. Never forward cookies to a different host.
    if (isIgHost && instagramCookie) requestHeaders.Cookie = instagramCookie;
    const client = parsedUrl.protocol === "http:" ? http : https;
    const request = client.get(
      url,
      { headers: requestHeaders },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const redirectUrl = new URL(res.headers.location, url).toString();
          downloadFileToDisk(redirectUrl, destination, redirectCount + 1, signal, instagramCookie).then(resolve).catch(reject);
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

    const abortRequest = () => request.destroy(new Error("Video download cancelled."));
    request.on("error", (err) => {
      signal?.removeEventListener("abort", abortRequest);
      try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
      reject(err);
    });
    if (signal?.aborted) {
      abortRequest();
      return;
    }
    signal?.addEventListener("abort", abortRequest, { once: true });

    request.setTimeout(35_000, () => {
      request.destroy();
      try { fs.unlinkSync(destination); } catch { /* Ignore unlink */ }
      reject(new Error("Video download timed out"));
    });
  });
}

async function downloadFileWithRetry(url: string, destination: string, maxAttempts = 2, signal?: AbortSignal, instagramCookie?: string): Promise<number> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await downloadFileToDisk(url, destination, 0, signal, instagramCookie);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (signal?.aborted) throw lastError;
      let sourceHost = "source";
      try { sourceHost = new URL(url).hostname; } catch { /* Do not log raw signed URLs. */ }
      console.warn(`[Download] Attempt ${attempt}/${maxAttempts} failed for ${sourceHost}: ${lastError.message}`);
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
export async function downloadWithYtDlp(url: string, destination: string, cookie?: string, signal?: AbortSignal): Promise<boolean> {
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
      const abortProcess = () => {
        try { proc.kill("SIGKILL"); } catch { /* ignore kill error */ }
        try { fs.unlinkSync(destination); } catch { /* ignore */ }
        resolve(false);
      };
      if (signal?.aborted) {
        abortProcess();
        return;
      }
      signal?.addEventListener("abort", abortProcess, { once: true });
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch { /* ignore kill error */ }
        resolve(false);
      }, 35_000);

      proc.on("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abortProcess);
        if (code === 0 && isValidMp4File(destination)) {
          resolve(true);
        } else {
          resolve(false);
        }
      });
      proc.on("error", () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abortProcess);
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
export async function downloadAnyVideoStream(url: string, destination: string, cookie?: string, signal?: AbortSignal, onFailure?: (reason: string) => void): Promise<boolean> {
  let lastDownloadError = "";
  try {
    const effectiveShortcode = extractShortcode(url);

    // 1. If direct MP4 or CDN URL, try direct download
    if (url.includes(".mp4") || url.includes("scontent") || url.includes("fbcdn")) {
      try {
        await downloadFileWithRetry(url, destination, 3, signal, cookie);
        if (isValidMp4File(destination)) {
          await normalizeVideoFile(destination);
          return true;
        }
      } catch (error) {
        lastDownloadError = error instanceof Error ? error.message : String(error);
        if (signal?.aborted) return false;
        // Fall through
      }
    }

    // 2. If shortcode available, try embed extraction
    if (effectiveShortcode) {
      const resolved = await resolveReelFromEmbed(effectiveShortcode, cookie);
      if (resolved?.url) {
        try {
        await downloadFileWithRetry(resolved.url, destination, 3, signal, cookie);
          if (isValidMp4File(destination)) {
            await normalizeVideoFile(destination);
            return true;
          }
        } catch (error) {
          lastDownloadError = error instanceof Error ? error.message : String(error);
          if (signal?.aborted) return false;
          // Fall through
        }
      }
    }

    // 3. Fallback: yt-dlp download
    if (signal?.aborted) return false;
    const ytSuccess = await downloadWithYtDlp(url, destination, cookie, signal);
    if (ytSuccess && isValidMp4File(destination)) {
      await normalizeVideoFile(destination);
      return true;
    }

    // 4. Final attempt: direct fetch on original url if not tried yet
    if (!url.includes(".mp4")) {
      try {
        await downloadFileWithRetry(url, destination, 3, signal, cookie);
        if (isValidMp4File(destination)) {
          await normalizeVideoFile(destination);
          return true;
        }
      } catch (error) {
        lastDownloadError = error instanceof Error ? error.message : String(error);
        // Failed
      }
    }
  } catch (err) {
    lastDownloadError = err instanceof Error ? err.message : String(err);
    console.warn(`[Video Download] Error downloading ${url}:`, lastDownloadError);
  }

  onFailure?.(lastDownloadError || "Instagram did not provide a downloadable stream. The video may be private, removed, region-restricted, or need a refreshed Instagram session.");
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

    const res = await fetch(embedUrl, { headers, signal: AbortSignal.timeout(10_000) });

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

    const res = await fetch(profileUrl, { headers, signal: AbortSignal.timeout(8000) });

    if (res.ok) {
      const data = (await res.json()) as {
        data?: {
          user?: {
            id?: string;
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

      const userId = data?.data?.user?.id;
      const seenCodes = new Set<string>();
      const edges = data?.data?.user?.edge_owner_to_timeline_media?.edges ?? [];
      for (const edge of edges) {
        const node = edge.node;
        if (!node?.is_video) continue;
        const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text ?? `Reel from @${username}`;
        const shortcode = node.shortcode;
        if (shortcode) seenCodes.add(shortcode);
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

      // Paginate Reels clips API when more videos are requested and userId is known
      if (userId && items.length < maxCount) {
        let maxId: string | undefined;
        let pageGuard = 0;
        while (items.length < maxCount && pageGuard < 15) {
          pageGuard++;
          try {
            const form = new URLSearchParams({
              target_user_id: String(userId),
              page_size: "50",
              include_feed_video: "true",
            });
            if (maxId) form.set("max_id", maxId);
            const clipsRes = await fetch("https://www.instagram.com/api/v1/clips/user/", {
              method: "POST",
              headers: {
                ...headers,
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: form.toString(),
              signal: AbortSignal.timeout(8000),
            });
            if (!clipsRes.ok) break;
            const clipsData = (await clipsRes.json()) as {
              items?: Array<{
                media?: {
                  code?: string;
                  caption?: { text?: string };
                  video_versions?: Array<{ url?: string }>;
                  image_versions2?: { candidates?: Array<{ url?: string }> };
                };
              }>;
              paging_info?: { max_id?: string; more_available?: boolean };
            };
            const clipItems = clipsData?.items ?? [];
            if (clipItems.length === 0) break;
            for (const ci of clipItems) {
              const m = ci?.media;
              if (!m) continue;
              const shortcode = m.code;
              if (shortcode && seenCodes.has(shortcode)) continue;
              if (shortcode) seenCodes.add(shortcode);
              const videoUrl = m.video_versions?.[0]?.url || (shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined);
              if (!videoUrl) continue;
              items.push({
                url: videoUrl,
                caption: m.caption?.text ?? `Reel from @${username}`,
                thumbnail: m.image_versions2?.candidates?.[0]?.url,
                shortcode,
                postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined,
                handle: username,
              });
              if (items.length >= maxCount) break;
            }
            if (!clipsData?.paging_info?.more_available || !clipsData?.paging_info?.max_id) break;
            maxId = clipsData.paging_info.max_id;
          } catch {
            break;
          }
        }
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

const asyncImportJobs = new Map<string, AsyncImportJobState>();
const asyncImportAbortControllers = new Map<string, AbortController>();

function pruneOldImportJobs(): void {
  const cutoff = Date.now() - 6 * 60 * 60_000;
  for (const [id, job] of asyncImportJobs.entries()) {
    if ((job.status === "completed" || job.status === "failed" || job.status === "cancelled") && Date.parse(job.updatedAt) < cutoff) {
      asyncImportJobs.delete(id);
    }
  }
}

export function getInstagramImportJob(importJobId: string, workspaceId?: string): AsyncImportJobState | null {
  const job = asyncImportJobs.get(importJobId);
  if (!job) return null;
  if (workspaceId && job.workspaceId !== workspaceId) return null;
  return job;
}

export function requestInstagramImportCancellation(importJobId: string, workspaceId: string): AsyncImportJobState | null {
  const job = getInstagramImportJob(importJobId, workspaceId);
  if (!job) return null;
  if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") return job;
  job.cancelRequested = true;
  job.status = "cancelling";
  job.currentMessage = "Stop requested. Cancelling active downloads and stopping the remaining queue...";
  job.updatedAt = new Date().toISOString();
  asyncImportAbortControllers.get(importJobId)?.abort(new Error("Import cancelled by user."));
  return job;
}

export function getWorkspaceImportJobs(workspaceId: string): AsyncImportJobState[] {
  pruneOldImportJobs();
  return Array.from(asyncImportJobs.values())
    .filter((j) => j.workspaceId === workspaceId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 20);
}

function collectInitialCandidates(input: InstagramImportInput): InstagramImportItem[] {
  const candidates: InstagramImportItem[] = [];
  for (const it of input.items ?? []) {
    candidates.push(it);
  }
  for (const rawUrl of input.urls ?? []) {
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
  return candidates;
}

function filterCandidatesByChannel(
  candidates: readonly InstagramImportItem[],
  workspaceId: string,
  channelKey: string,
  allowDuplicates: boolean,
): { unimportedCandidates: InstagramImportItem[]; skippedCount: number } {
  const importedSet = allowDuplicates ? new Set<string>() : getImportedUrlsSet(workspaceId, channelKey);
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
  return { unimportedCandidates, skippedCount };
}

async function runImportWorker(
  input: InstagramImportInput,
  initialUnimported: InstagramImportItem[] | null,
  initialSkippedCount: number,
  jobState?: AsyncImportJobState,
  abortSignal?: AbortSignal,
): Promise<InstagramImportResult> {
  const {
    workspaceId,
    channelKey,
    handle,
    intervalMinutes = 180,
    startMode = "after_last",
    startDate,
    timeIst = "18:00",
    maxVideos = 500,
    allowDuplicates = false,
    generateThumbnail = false,
  } = input;
  const cancellationRequested = () => Boolean(jobState?.cancelRequested || abortSignal?.aborted);
  const markCancelled = () => {
    if (!jobState) return;
    jobState.status = "cancelled";
    jobState.currentMessage = `Stopped by user. ${jobState.importedCount} video(s) already scheduled; remaining videos were not queued.`;
    jobState.updatedAt = new Date().toISOString();
  };

  const db = readDb();
  const channel = db.youtube_channels.find((c) => c.workspaceId === workspaceId && c.channelKey === channelKey);
  const tokenExists = db.youtube_tokens.some((t) => t.workspaceId === workspaceId && t.channelKey === channelKey);
  if (!channel?.connected || !tokenExists) {
    throw new Error("Connect the selected YouTube channel before importing and scheduling videos.");
  }

  let unimportedCandidates: InstagramImportItem[];
  let skippedCount = initialSkippedCount;

  if (initialUnimported) {
    unimportedCandidates = initialUnimported;
  } else {
    const candidates = collectInitialCandidates(input);
    if (handle && handle.trim()) {
      if (jobState) {
        jobState.status = "fetching";
        jobState.currentMessage = `Fetching reels from @${cleanHandle(handle)}...`;
        jobState.updatedAt = new Date().toISOString();
      }
      const fetched = await resolveInstagramReels(handle.trim(), maxVideos, workspaceId);
      for (const item of fetched) {
        if (!candidates.some((c) => c.url === item.url || (c.shortcode && c.shortcode === item.shortcode))) {
          candidates.push(item);
        }
      }
    }

    if (cancellationRequested()) {
      markCancelled();
      return { success: false, importedCount: jobState?.importedCount || 0, skippedCount, projects: [] };
    }

    if (candidates.length === 0) {
      throw new Error(
        handle
          ? `No public videos found for Instagram handle @${cleanHandle(handle)}. Use our Chrome Extension on the Instagram profile to 1-click import all reels with 100% success rate!`
          : "Provide an Instagram handle, paste Reel links, or use the Chrome Extension to select videos.",
      );
    }

    const filtered = filterCandidatesByChannel(candidates, workspaceId, channelKey, allowDuplicates);
    unimportedCandidates = filtered.unimportedCandidates;
    skippedCount = filtered.skippedCount;

    if (unimportedCandidates.length === 0) {
      const msg = `All ${skippedCount} videos from this source were already scheduled for ${channel.channelTitle} (${channelKey})! Select a different channel or enable "Allow Re-importing".`;
      if (jobState) {
        jobState.status = "failed";
        jobState.skippedCount = skippedCount;
        jobState.error = msg;
        jobState.currentMessage = msg;
        jobState.updatedAt = new Date().toISOString();
      }
      return {
        success: false,
        importedCount: 0,
        skippedCount,
        projects: [],
        error: msg,
      };
    }
  }

  const batchItems = unimportedCandidates.slice(0, maxVideos);
  const scheduledSlots = allocateChannelScheduleSlots({
    workspaceId,
    channelKey,
    count: batchItems.length,
    intervalMinutes,
    startMode,
    startDate,
    timeIst,
  });
  const firstPublishAt = new Date(scheduledSlots[0]);

  if (jobState) {
    jobState.status = "downloading";
    jobState.totalRequested = batchItems.length;
    jobState.skippedCount = skippedCount;
    jobState.firstPublishAtIso = firstPublishAt.toISOString();
    jobState.currentMessage = `Downloading & scheduling 0 / ${batchItems.length} videos...`;
    jobState.updatedAt = new Date().toISOString();
  }

  const uploadRoot = path.resolve(process.cwd(), "data", "uploads", workspaceId);
  fs.mkdirSync(uploadRoot, { recursive: true });

  const createdProjects: VideoProjectDoc[] = [];
  let slotCounter = 0;
  let nextItemIndex = 0;
  const CONCURRENCY = Math.min(4, Math.max(1, batchItems.length));
  const recordFailure = (item: InstagramImportItem, index: number, reason: string) => {
    if (!jobState) return;
    let source = "Unknown source";
    try {
      const parsed = new URL(item.postUrl || item.url);
      source = /(^|\.)instagram\.com$/i.test(parsed.hostname)
        ? `${parsed.origin}${parsed.pathname}`
        : parsed.hostname;
    } catch { /* Keep the safe fallback label. */ }
    const title = (item.caption || "").replace(/\s+/g, " ").trim().slice(0, 100) || `Video ${index + 1}`;
    jobState.failedItems.push({ title, source, reason: reason.slice(0, 300) });
  };

  // Activate scheduler immediately so JIT queue picks up incoming items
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

  const processNext = async (): Promise<void> => {
    while (!cancellationRequested()) {
      const index = nextItemIndex++;
      if (index >= batchItems.length) break;

      const item = batchItems[index];
      let downloadUrl = item.url;
      let itemCaption = item.caption;
      let itemThumbnail = item.thumbnail;
      const effectiveShortcode = item.shortcode || extractShortcode(downloadUrl) || extractShortcode(item.postUrl || "");
      const instagramCookie = input.instagramCookie || getInstagramCookie(workspaceId);
      let downloadFailureReason = "";

      const projectId = `upl_${crypto.randomUUID().slice(0, 12)}`;
      const videoId = `vid_${crypto.randomUUID().slice(0, 8)}`;
      const storedPath = path.join(uploadRoot, `${projectId}.mp4`);

      try {
        if (!downloadUrl.includes(".mp4") && !downloadUrl.includes("scontent") && !downloadUrl.includes("fbcdn") && effectiveShortcode) {
          const resolved = await resolveReelFromEmbed(effectiveShortcode, instagramCookie);
          if (resolved?.url) {
            downloadUrl = resolved.url;
            if (resolved.caption) itemCaption = resolved.caption;
            if (resolved.thumbnail) itemThumbnail = resolved.thumbnail;
          }
        }

        let downloaded = false;
        try {
          await downloadFileWithRetry(downloadUrl, storedPath, 3, abortSignal, instagramCookie);
          if (isValidMp4File(storedPath)) downloaded = true;
        } catch (error) {
          downloadFailureReason = error instanceof Error ? error.message : String(error);
          // Fall back to universal downloader
        }

        if (!downloaded) {
          downloaded = await downloadAnyVideoStream(item.postUrl || item.url || downloadUrl, storedPath, instagramCookie, abortSignal, (reason) => {
            downloadFailureReason = reason;
          });
        }

        if (cancellationRequested()) {
          try { fs.unlinkSync(storedPath); } catch { /* ignore */ }
          return;
        }

        if (!downloaded || !isValidMp4File(storedPath)) {
          try { fs.unlinkSync(storedPath); } catch { /* ignore */ }
          recordFailure(item, index, downloadFailureReason || "Download did not produce a valid MP4 file. The source may block server downloads or the link may have expired.");
          if (jobState) {
            jobState.failedCount++;
            jobState.processedCount++;
            jobState.currentMessage = `Processed ${jobState.processedCount} / ${batchItems.length} (${jobState.importedCount} scheduled)...`;
            jobState.updatedAt = new Date().toISOString();
          }
          continue;
        }

        try {
          await normalizeVideoFile(storedPath, { uniquenessMode: channel.uniquenessMode || "subtle" });
        } catch (normErr) {
          console.warn(`[Instagram] Skipping item ${index + 1}: video normalization failed:`, normErr);
          try { fs.unlinkSync(storedPath); } catch { /* Ignore unlink */ }
          recordFailure(item, index, `Video processing failed: ${normErr instanceof Error ? normErr.message : String(normErr)}`);
          if (jobState) {
            jobState.failedCount++;
            jobState.processedCount++;
            jobState.currentMessage = `Processed ${jobState.processedCount} / ${batchItems.length} (${jobState.importedCount} scheduled)...`;
            jobState.updatedAt = new Date().toISOString();
          }
          continue;
        }

        if (cancellationRequested()) {
          try { fs.unlinkSync(storedPath); } catch { /* ignore */ }
          return;
        }

        const fileSizeMb = Number((fs.statSync(storedPath).size / (1024 * 1024)).toFixed(2));

        let storedThumbnailPath: string | null = null;
        let thumbnailUrl: string | null = null;
        if (generateThumbnail && itemThumbnail && itemThumbnail.startsWith("http")) {
          const thumbDest = path.join(uploadRoot, `${projectId}.jpg`);
          try {
            await downloadFileToDisk(itemThumbnail, thumbDest);
            if (fs.existsSync(thumbDest) && fs.statSync(thumbDest).size > 500) {
              storedThumbnailPath = thumbDest;
              thumbnailUrl = `/api/auto-publisher/thumbnail/${projectId}`;
            }
          } catch {
            // Keep thumbnail unset if download fails
          }
        }

        if (cancellationRequested()) {
          try { fs.unlinkSync(storedPath); } catch { /* ignore */ }
          if (storedThumbnailPath && fs.existsSync(storedThumbnailPath)) {
            try { fs.unlinkSync(storedThumbnailPath); } catch { /* ignore */ }
          }
          return;
        }

        const rawCaption = (itemCaption || "").trim();
        let cleanTitle = rawCaption
          .replace(/#[^\s#]+/gu, "")
          .replace(/@[^\s@]+/gu, "")
          .replace(/[\r\n]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const firstSentence = cleanTitle.split(/[.!?|]/)[0]?.trim() || cleanTitle;
        cleanTitle = (firstSentence.slice(0, 80) || `Viral Reel #${index + 1}`).trim();
        const fullTitle = `${cleanTitle} #Shorts`.slice(0, 100);

        const hashtagMatches = (rawCaption.match(/#([^\s#,.]+)/gu) || [])
          .map((t) => t.replace(/^#/, "").trim())
          .filter((t) => t.length > 1 && t.length < 30);
        const tags = [...new Set([...hashtagMatches, "Shorts", "Viral", "Trending", "Reels"])].slice(0, 15);

        const sourceHandle = cleanHandle(item.handle || handle || "Instagram");
        const description = [
          cleanTitle,
          "",
          rawCaption ? rawCaption : "",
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

        // Assign contiguous slot atomically upon success so failed links leave no gap
        const assignedSlot = slotCounter++;
        const nowIso = new Date().toISOString();
        const scheduledPublishAt =
          scheduledSlots[assignedSlot] ||
          new Date(firstPublishAt.getTime() + assignedSlot * intervalMinutes * 60_000).toISOString();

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
            categoryId: "24",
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
          thumbnailUrl: generateThumbnail ? (thumbnailUrl || `/api/auto-publisher/thumbnail/${projectId}`) : null,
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

        updateDb((draft) => {
          draft.video_projects.unshift(project);
          draft.rendered_videos.unshift(video);
          draft.instagram_imports = draft.instagram_imports || [];
          draft.instagram_imports.unshift(record);
        });

        const enqueued = enqueuePublishingJob({
          workspaceId,
          channelKey,
          projectId,
          videoId,
          publishAt: scheduledPublishAt,
        });

        enqueueCrossPostJobsForChannelVideo({
          workspaceId,
          channelKey,
          videoId,
          title: fullTitle,
          caption: description,
          publishAt: scheduledPublishAt,
        });

        if (generateThumbnail) {
          void renderThumbnailForProject(projectId, workspaceId).catch(() => {});
        }

        // Strict 1-hour-before-publish rule: only upload to YouTube if due within channel's lead window (default 1h).
        void enqueued;
        triggerDueChannelUpload(workspaceId, channelKey);

        if (jobState) {
          jobState.importedCount++;
          jobState.processedCount++;
          jobState.currentMessage = `Scheduled ${jobState.importedCount} of ${batchItems.length} videos...`;
          jobState.updatedAt = new Date().toISOString();
        }
      } catch (downloadErr) {
        if (cancellationRequested()) {
          try { fs.unlinkSync(storedPath); } catch { /* ignore */ }
          return;
        }
        console.warn(`[Instagram] Failed to import ${item.url}:`, downloadErr instanceof Error ? downloadErr.message : downloadErr);
        if (fs.existsSync(storedPath)) {
          try { fs.unlinkSync(storedPath); } catch { /* ignore */ }
        }
        if (jobState) {
          jobState.failedCount++;
          recordFailure(item, index, downloadFailureReason || (downloadErr instanceof Error ? downloadErr.message : String(downloadErr)));
          jobState.processedCount++;
          jobState.currentMessage = `Processed ${jobState.processedCount} / ${batchItems.length} (${jobState.importedCount} scheduled)...`;
          jobState.updatedAt = new Date().toISOString();
        }
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => processNext()));

  if (cancellationRequested()) {
    markCancelled();
    return { success: false, importedCount: jobState?.importedCount || 0, skippedCount, projects: createdProjects };
  }

  if (createdProjects.length === 0) {
    const errMsg = `Could not download videos from the provided source.${skippedCount > 0 ? ` ${skippedCount} videos were already imported previously.` : ""}`;
    if (jobState) {
      jobState.status = "failed";
      jobState.error = errMsg;
      jobState.currentMessage = errMsg;
      jobState.updatedAt = new Date().toISOString();
    }
    throw new Error(errMsg);
  }

  if (jobState) {
    jobState.status = "completed";
    jobState.currentMessage = `Completed! ${jobState.importedCount} video(s) scheduled successfully.`;
    jobState.updatedAt = new Date().toISOString();
  }

  return {
    success: true,
    importedCount: createdProjects.length,
    skippedCount,
    projects: createdProjects,
  };
}

/**
 * Starts an asynchronous background import job (returns in < 30ms so Nginx 504 Gateway Time-out never occurs, even for 100+ videos).
 */
export async function startAsyncInstagramImport(input: InstagramImportInput): Promise<AsyncImportJobState> {
  const { workspaceId, channelKey, handle, maxVideos = 500, allowDuplicates = false } = input;
  const db = readDb();
  const channel = db.youtube_channels.find((c) => c.workspaceId === workspaceId && c.channelKey === channelKey);
  const tokenExists = db.youtube_tokens.some((t) => t.workspaceId === workspaceId && t.channelKey === channelKey);

  if (!channel?.connected || !tokenExists) {
    throw new Error("Connect the selected YouTube channel before importing and scheduling videos.");
  }

  const initialCandidates = collectInitialCandidates(input);
  let unimported: InstagramImportItem[] | null = null;
  let skippedCount = 0;

  // Fast pre-check when items or direct URLs are provided upfront
  if (!handle?.trim()) {
    if (initialCandidates.length === 0) {
      throw new Error("Provide an Instagram handle, paste Reel links, or use the Chrome Extension to select videos.");
    }
    const filtered = filterCandidatesByChannel(initialCandidates, workspaceId, channelKey, allowDuplicates);
    unimported = filtered.unimportedCandidates;
    skippedCount = filtered.skippedCount;

    if (unimported.length === 0) {
      throw new Error(
        `All ${skippedCount} videos from this source were already scheduled for ${channel.channelTitle} (${channelKey})! You can select a different YouTube channel to upload them there, or enable "Allow re-importing".`
      );
    }
  }

  pruneOldImportJobs();
  const importJobId = `imp_${crypto.randomUUID().slice(0, 10)}`;
  const nowIso = new Date().toISOString();
  const totalRequested = unimported ? Math.min(unimported.length, maxVideos) : Math.min(initialCandidates.length || maxVideos, maxVideos);

  const jobState: AsyncImportJobState = {
    importJobId,
    workspaceId,
    channelKey,
    status: unimported ? "downloading" : "fetching",
    totalRequested,
    processedCount: 0,
    importedCount: 0,
    skippedCount,
    failedCount: 0,
    failedItems: [],
    currentMessage: unimported
      ? `Queued ${totalRequested} video(s) for background import & scheduling...`
      : `Fetching reels from @${cleanHandle(handle || "")} in background...`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  asyncImportJobs.set(importJobId, jobState);
  const abortController = new AbortController();
  asyncImportAbortControllers.set(importJobId, abortController);

  void runImportWorker(input, unimported, skippedCount, jobState, abortController.signal)
    .catch((err) => {
      const errMsg = err instanceof Error ? err.message : String(err);
      jobState.status = "failed";
      jobState.error = errMsg;
      jobState.currentMessage = errMsg;
      jobState.updatedAt = new Date().toISOString();
    })
    .finally(() => asyncImportAbortControllers.delete(importJobId));

  return jobState;
}

/**
 * Synchronous wrapper retained for direct callers.
 */
export async function importInstagramVideos(input: InstagramImportInput): Promise<InstagramImportResult> {
  return runImportWorker(input, null, 0);
}
