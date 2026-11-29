import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { readDb, updateDb } from "../db/store";
import type { VideoProjectDoc, RenderedVideoDoc } from "../types/automation";
import { enqueuePublishingJob, processPublishingJob } from "./queueService";
import { renderThumbnailForProject } from "./renderService";

export interface InstagramImportItem {
  readonly url: string;
  readonly caption?: string;
  readonly thumbnail?: string;
}

export interface InstagramImportInput {
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly handle?: string;
  readonly urls?: readonly string[];
  readonly intervalMinutes?: number;
  readonly startMode?: "now" | "custom";
  readonly startDate?: string;
  readonly timeIst?: string;
  readonly maxVideos?: number;
}

export interface InstagramImportResult {
  readonly success: boolean;
  readonly importedCount: number;
  readonly projects: readonly VideoProjectDoc[];
  readonly error?: string;
}

function cleanHandle(input: string): string {
  let cleaned = input.trim();
  cleaned = cleaned.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "");
  cleaned = cleaned.replace(/^@/, "");
  cleaned = cleaned.split("/")[0].split("?")[0].trim();
  return cleaned;
}

function downloadFileToDisk(url: string, destination: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const client = parsedUrl.protocol === "http:" ? http : https;
    const request = client.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "*/*",
      },
    }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        downloadFileToDisk(res.headers.location, destination).then(resolve).catch(reject);
        return;
      }
      if (res.statusCode !== 200) {
        reject(new Error(`Failed to download video stream, HTTP status: ${res.statusCode}`));
        return;
      }
      const fileStream = fs.createWriteStream(destination);
      res.pipe(fileStream);
      fileStream.on("finish", () => {
        fileStream.close(() => {
          try {
            const size = fs.statSync(destination).size;
            resolve(size);
          } catch (e) {
            reject(e);
          }
        });
      });
      fileStream.on("error", (err) => {
        fs.unlink(destination, () => {});
        reject(err);
      });
    });

    request.on("error", (err) => {
      fs.unlink(destination, () => {});
      reject(err);
    });
    request.setTimeout(60_000, () => {
      request.destroy();
      reject(new Error("Video download timed out"));
    });
  });
}

/**
 * Resolves Instagram Reels for a given handle or URLs.
 */
export async function resolveInstagramReels(handle: string, maxCount = 8): Promise<InstagramImportItem[]> {
  const username = cleanHandle(handle);
  if (!username) return [];

  const items: InstagramImportItem[] = [];

  // Attempt 1: Fetch from Instagram public web profile info
  try {
    const profileUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`;
    const res = await fetch(profileUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "X-IG-App-ID": "936619743392459",
        "Accept": "*/*",
      },
    });

    if (res.ok) {
      const data = await res.json() as {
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
        const videoUrl = node.video_url;
        const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text ?? `Reel from @${username}`;
        if (videoUrl) {
          items.push({
            url: videoUrl,
            caption,
            thumbnail: node.display_url,
          });
          if (items.length >= maxCount) break;
        } else if (node.shortcode) {
          items.push({
            url: `https://www.instagram.com/reel/${node.shortcode}/`,
            caption,
            thumbnail: node.display_url,
          });
          if (items.length >= maxCount) break;
        }
      }
    }
  } catch (err) {
    console.warn(`[Instagram] Profile fetch error for @${username}:`, err instanceof Error ? err.message : err);
  }

  return items;
}

/**
 * Main import controller: downloads videos, creates projects, schedules with 3-hour gap, and sends to YouTube.
 */
export async function importInstagramVideos(input: InstagramImportInput): Promise<InstagramImportResult> {
  const {
    workspaceId,
    channelKey,
    handle,
    urls = [],
    intervalMinutes = 180, // 3 hours default gap!
    startMode = "now",
    startDate,
    timeIst = "18:00",
    maxVideos = 12,
  } = input;

  const db = readDb();
  const channel = db.youtube_channels.find((c) => c.workspaceId === workspaceId && c.channelKey === channelKey);
  const tokenExists = db.youtube_tokens.some((t) => t.workspaceId === workspaceId && t.channelKey === channelKey);

  if (!channel?.connected || !tokenExists) {
    throw new Error("Connect the selected YouTube channel before importing and scheduling videos.");
  }

  // 1. Gather candidate video URLs
  const candidates: InstagramImportItem[] = [];

  // Direct URLs provided
  for (const rawUrl of urls) {
    const trimmed = rawUrl.trim();
    if (!trimmed) continue;
    candidates.push({
      url: trimmed,
      caption: `Reel import`,
    });
  }

  // If a handle is provided, fetch public reels
  if (handle && handle.trim()) {
    const fetched = await resolveInstagramReels(handle.trim(), maxVideos);
    for (const item of fetched) {
      if (!candidates.some((c) => c.url === item.url)) {
        candidates.push(item);
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      handle
        ? `No public videos found for Instagram handle @${cleanHandle(handle)}. You can also paste direct Reel or MP4 download links directly into the field below!`
        : "Provide an Instagram handle or at least one video/reel link to import."
    );
  }

  const uploadRoot = path.resolve(process.cwd(), "data", "uploads", workspaceId);
  fs.mkdirSync(uploadRoot, { recursive: true });

  const createdProjects: VideoProjectDoc[] = [];
  const createdVideos: Array<{ projectId: string; videoId: string }> = [];

  // Determine starting publish time
  let firstPublishAt: Date;
  if (startMode === "now" || !startDate) {
    firstPublishAt = new Date(Date.now() + 15 * 60_000); // 15 min buffer
  } else {
    const [year, month, day] = startDate.split("-").map(Number);
    const [hour, minute] = timeIst.split(":").map(Number);
    firstPublishAt = new Date(Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000);
  }

  for (const [index, item] of candidates.slice(0, maxVideos).entries()) {
    const projectId = `upl_${crypto.randomUUID().slice(0, 12)}`;
    const videoId = `vid_${crypto.randomUUID().slice(0, 8)}`;
    const storedPath = path.join(uploadRoot, `${projectId}.mp4`);

    try {
      // Download video directly to disk
      const bytes = await downloadFileToDisk(item.url, storedPath);
      const fileSizeMb = Number((bytes / (1024 * 1024)).toFixed(2));

      // Build clean title and metadata
      const rawCaption = item.caption || `Viral Reel #${index + 1}`;
      const titleCandidate = rawCaption
        .replace(/[#@][\w_]+/g, "")
        .replace(/[^\w\s-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const title = (titleCandidate.slice(0, 80) || `Viral Instagram Reel #${index + 1}`).trim();
      const tags = [...new Set(rawCaption.match(/#([\w_]+)/g)?.map((t) => t.slice(1)) || ["viral", "reels", "shorts"])].slice(0, 12);
      const nowIso = new Date().toISOString();

      const project: VideoProjectDoc = {
        _id: projectId,
        workspaceId,
        title: `${title} #Shorts`.slice(0, 100),
        topic: title,
        niche: "entertainment",
        format: "short",
        compositionId: "UploadedVideo",
        channelKey,
        hook: title,
        script: rawCaption,
        scenes: [],
        seo: {
          title: `${title} #Shorts`.slice(0, 100),
          description: `${title}\n\nOriginal Reel: ${item.caption || ""}\n\n#Shorts #Reels #Viral`,
          tags,
          categoryId: "24", // Entertainment
          privacyStatus: "private",
          publishAtIso: null,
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
        thumbnailPath: null,
        thumbnailUrl: null,
        fileSizeMb,
        durationSec: 45, // default estimated reel duration
        resolution: "1080x1920",
        fps: 30,
        renderedAt: nowIso,
      };

      createdProjects.push(project);
      createdVideos.push({ projectId, videoId });

      updateDb((draft) => {
        draft.video_projects.unshift(project);
        draft.rendered_videos.unshift(video);
      });

      // Generate representative thumbnail in background
      void renderThumbnailForProject(projectId, workspaceId).catch(() => {});
    } catch (downloadErr) {
      console.warn(`[Instagram] Failed to import video ${item.url}:`, downloadErr instanceof Error ? downloadErr.message : downloadErr);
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
    throw new Error("Could not download any videos from the provided Instagram source. Verify the link is accessible or try entering direct video download URLs.");
  }

  // Activate fully automatic scheduler on the workspace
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

  // Enqueue publishing jobs with the 3-hour staggered interval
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

  // Trigger background upload to YouTube with publishAt schedule
  void (async () => {
    for (const job of createdJobs) {
      try {
        await processPublishingJob(job._id, workspaceId);
      } catch (err) {
        console.warn(`[Instagram] YouTube background schedule failed for job ${job._id}:`, err instanceof Error ? err.message : err);
      }
    }
  })();

  return {
    success: true,
    importedCount: createdProjects.length,
    projects: createdProjects,
  };
}
