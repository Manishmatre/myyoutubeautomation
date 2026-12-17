import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readDb, updateDb } from "../db/store";
import type { RenderedVideoDoc, VideoFormat } from "../types/automation";
import {
  assertFormatAllowed,
  consumeRenderCredits,
  refundRenderCredits,
} from "./billingService";
import { dispatchWorkspaceWebhook } from "./webhookService";
import { synthesizeVoiceover } from "./voiceoverService";
import { findFfmpegPath } from "./videoNormalization";

const OUT_DIR = path.resolve(process.cwd(), "out");
const THUMB_DIR = path.resolve(OUT_DIR, "thumbnails");
export type RenderProgress = {
  readonly projectId: string;
  readonly status: "rendering" | "complete" | "failed";
  readonly phase: string;
  readonly progress: number;
  readonly error?: string;
  readonly updatedAt: string;
};
const renderProgress = new Map<string, RenderProgress>();

function setRenderProgress(projectId: string, patch: Omit<RenderProgress, "projectId" | "updatedAt">): void {
  renderProgress.set(projectId, { ...patch, projectId, updatedAt: new Date().toISOString() });
}

export function getRenderProgress(projectId: string, workspaceId: string): RenderProgress | null {
  const project = readDb().video_projects.find((item) => item._id === projectId && item.workspaceId === workspaceId);
  return project ? renderProgress.get(projectId) ?? null : null;
}

function runRemotionCli(args: string[], onProgress?: (rendered: number, total: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const remotionCli = path.resolve(process.cwd(), "node_modules", "@remotion", "cli", "remotion-cli.js");
    const child = spawn(process.execPath, [remotionCli, ...args], {
      cwd: process.cwd(),
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let progressRemainder = "";
    const readProgress = (chunk: Buffer) => {
      const lines = `${progressRemainder}${chunk.toString()}`.split(/[\r\n]+/);
      progressRemainder = lines.pop() ?? "";
      for (const line of lines) {
        const match = line.match(/Rendered\s+(\d+)\s*\/\s*(\d+)/i);
        if (match && onProgress) onProgress(Number(match[1]), Number(match[2]));
      }
    };
    child.stdout.on("data", readProgress);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      readProgress(chunk);
    });
    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Remotion exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

export async function renderThumbnailForProject(
  projectId: string,
  workspaceId: string,
): Promise<{ readonly thumbnailPath: string; readonly thumbnailUrl: string }> {
  const db = readDb();
  const project = db.video_projects.find(
    (p) => p._id === projectId && p.workspaceId === workspaceId,
  );
  if (!project) {
    throw new Error(`Project ${projectId} not found in workspace`);
  }

  // For uploaded / imported videos, NEVER generate golden Remotion text cards.
  // Extract a pure clean video frame without any text or overlay.
  if (project.compositionId === "UploadedVideo") {
    const video = db.rendered_videos.find(
      (v) => v.projectId === projectId && v.workspaceId === workspaceId,
    );
    if (!video || !video.mp4Path || !fs.existsSync(video.mp4Path)) {
      throw new Error("Uploaded MP4 file not found on disk.");
    }
    const ffmpegBin = findFfmpegPath();
    if (!ffmpegBin) {
      throw new Error("FFmpeg binary unavailable for frame capture.");
    }
    const uploadDir = path.dirname(video.mp4Path);
    const fileName = `${project._id}-thumbnail-${crypto.randomUUID().slice(0, 6)}.jpg`;
    const thumbnailPath = path.join(uploadDir, fileName);
    const thumbnailUrl = `/api/auto-publisher/thumbnail/${project._id}`;

    await new Promise<void>((resolve, reject) => {
      const seekSec = video.durationSec && video.durationSec > 4 ? "2" : "0.5";
      const child = spawn(
        ffmpegBin,
        ["-y", "-ss", seekSec, "-i", video.mp4Path, "-vframes", "1", "-q:v", "2", thumbnailPath],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      let stderr = "";
      child.stderr.on("data", (d) => { stderr += d.toString(); });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0 && fs.existsSync(thumbnailPath)) resolve();
        else reject(new Error(`FFmpeg frame extract failed (${code}): ${stderr.slice(-300)}`));
      });
    });

    updateDb((draft) => {
      const idx = draft.rendered_videos.findIndex(
        (v) => v.projectId === projectId && v.workspaceId === workspaceId,
      );
      if (idx >= 0) {
        draft.rendered_videos[idx] = {
          ...draft.rendered_videos[idx],
          thumbnailPath,
          thumbnailUrl,
        };
      }
    });

    return { thumbnailPath, thumbnailUrl };
  }

  fs.mkdirSync(THUMB_DIR, { recursive: true });
  const stillId =
    project.format === "short" ? "ShortsThumbnail" : "LongFormThumbnail";
  const fileName = `${project._id}-${stillId}.png`;
  const thumbnailPath = path.join(THUMB_DIR, fileName);
  const thumbnailUrl = `/media/out/thumbnails/${fileName}`;

  const propsJson = JSON.stringify({
    kicker: project.niche.toUpperCase(),
    headline: (project.seo.title || project.title).toUpperCase().slice(0, 42),
    bigStat: project.format === "short" ? "SHORT STORY" : "DOCUMENTARY",
    accentColor: "#D4AF37",
    bgColor: "#08090C",
  });

  await runRemotionCli([
    "still",
    "src/index.ts",
    stillId,
    thumbnailPath,
    `--props=${propsJson}`,
  ]);

  updateDb((draft) => {
    const idx = draft.rendered_videos.findIndex(
      (v) => v.projectId === projectId && v.workspaceId === workspaceId,
    );
    if (idx >= 0) {
      draft.rendered_videos[idx] = {
        ...draft.rendered_videos[idx],
        thumbnailPath,
        thumbnailUrl,
      };
    }
  });

  return { thumbnailPath, thumbnailUrl };
}

const activeProjectRenders = new Map<string, Promise<RenderedVideoDoc>>();

export function renderProjectVideo(
  projectId: string,
  workspaceId: string,
): Promise<RenderedVideoDoc> {
  const key = `${workspaceId}:${projectId}`;
  const active = activeProjectRenders.get(key);
  if (active) return active;

  const render = renderProjectVideoOnce(projectId, workspaceId);
  activeProjectRenders.set(key, render);
  void render.finally(() => {
    if (activeProjectRenders.get(key) === render) activeProjectRenders.delete(key);
  }).catch(() => {});
  return render;
}

async function renderProjectVideoOnce(
  projectId: string,
  workspaceId: string,
): Promise<RenderedVideoDoc> {
  const db = readDb();
  const project = db.video_projects.find(
    (p) => p._id === projectId && p.workspaceId === workspaceId,
  );
  if (!project) {
    throw new Error(`Project ${projectId} not found in workspace`);
  }

  let deductedCredits = 0;
  const renderAttemptReference = `${project._id}:${crypto.randomUUID()}`;
  setRenderProgress(projectId, { status: "rendering", phase: "Checking plan & credits", progress: 1 });
  try {
    assertFormatAllowed(workspaceId, project.format);
    deductedCredits = consumeRenderCredits(workspaceId, project.format, renderAttemptReference);
    setRenderProgress(projectId, { status: "rendering", phase: "Preparing narration", progress: 3 });
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const fileName = `${project.compositionId}-${project._id}.mp4`;
    const mp4Path = path.join(OUT_DIR, fileName);
    const mp4Url = `/media/out/${fileName}`;

    const title = project.title.trim();
    const renderProps: Record<string, unknown> = {
      bgmSrc: `bgm/${project.musicTrack ?? "cinematic-tension.wav"}`,
      muted: false,
    };
    let durationFrames: number | null = null;
    if (project.compositionId === "TemplatePlayground" || project.compositionId === "TemplatePlaygroundLong") {
      setRenderProgress(projectId, { status: "rendering", phase: "Synthesizing story narration", progress: 8 });
      const voiceover = await synthesizeVoiceover({
        projectId: project._id,
        script: project.script,
        voice: project.voice ?? "en-US-AriaNeural",
      });
      renderProps.voiceoverSrc = voiceover.src;
      renderProps.voiceoverDurationInFrames = voiceover.durationInFrames;
      renderProps.voiceoverCaptions = voiceover.captions;
      durationFrames = voiceover.durationInFrames;
      setRenderProgress(projectId, { status: "rendering", phase: "Preparing storyboard scenes", progress: 12 });
    }
    setRenderProgress(projectId, { status: "rendering", phase: "Rendering video", progress: 15 });
    switch (project.compositionId) {
      case "RichestCompaniesCinematic":
        renderProps.hookHeadline = title.toUpperCase().slice(0, 72);
        break;
      case "AiAgentsHudTech":
      case "GeographySingaporeAnomaly":
        renderProps.headline = title.toUpperCase().slice(0, 72);
        break;
      case "RichestCompaniesLongForm":
        renderProps.title = title.toUpperCase().slice(0, 90);
        renderProps.subtitle = project.hook.slice(0, 180);
        break;
      case "TemplatePlayground":
      case "TemplatePlaygroundLong":
        renderProps.category = project.visualCategory ?? "business-stories";
        renderProps.topic = project.topic;
        renderProps.headline = title.toUpperCase().slice(0, 64);
        renderProps.script = project.script;
        break;
    }

    const propsPath = path.join(OUT_DIR, `${project._id}-render-props.json`);
    fs.writeFileSync(propsPath, JSON.stringify(renderProps), "utf8");
    const renderArgs = [
      "render",
      "src/index.ts",
      project.compositionId,
      mp4Path,
      "--codec=h264",
      "--pixel-format=yuv420p",
      "--crf=18",
      `--props=${propsPath}`,
    ];
    if (durationFrames) {
      renderArgs.push(`--duration=${durationFrames}`);
    }

    try {
      await runRemotionCli(renderArgs, (rendered, total) => {
        if (total > 0) setRenderProgress(projectId, {
          status: "rendering",
          phase: `Rendering video · ${rendered}/${total} frames`,
          progress: Math.min(90, 15 + Math.round((rendered / total) * 75)),
        });
      });
    } finally {
      fs.rmSync(propsPath, { force: true });
    }

    setRenderProgress(projectId, { status: "rendering", phase: "Creating YouTube thumbnail", progress: 93 });
    const { thumbnailPath, thumbnailUrl } = await renderThumbnailForProject(
      projectId,
      workspaceId,
    );
    const sizeMb = Number((fs.statSync(mp4Path).size / (1024 * 1024)).toFixed(2));
    const format: VideoFormat = project.format;
    const videoDoc: RenderedVideoDoc = {
      _id: `vid_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId,
      projectId: project._id,
      compositionId: project.compositionId,
      format,
      mp4Path,
      mp4Url,
      thumbnailPath,
      thumbnailUrl,
      fileSizeMb: sizeMb,
      durationSec: durationFrames ? Math.round(durationFrames / 30) : format === "short" ? 30 : 45,
      resolution: format === "short" ? "1080x1920" : "1920x1080",
      fps: 30,
      renderedAt: new Date().toISOString(),
    };

    updateDb((draft) => {
      const existingIdx = draft.rendered_videos.findIndex(
        (v) => v.projectId === project._id && v.workspaceId === workspaceId,
      );
      if (existingIdx >= 0) {
        draft.rendered_videos[existingIdx] = videoDoc;
      } else {
        draft.rendered_videos.push(videoDoc);
      }

      const pIdx = draft.video_projects.findIndex(
        (p) => p._id === project._id && p.workspaceId === workspaceId,
      );
      if (pIdx >= 0) {
        draft.video_projects[pIdx] = {
          ...draft.video_projects[pIdx],
          status: "rendered",
        };
      }
    });

    void dispatchWorkspaceWebhook(workspaceId, "video.rendered", {
      projectId: project._id,
      videoId: videoDoc._id,
      mp4Url: videoDoc.mp4Url,
      thumbnailUrl: videoDoc.thumbnailUrl,
    });

    setRenderProgress(projectId, { status: "complete", phase: "Video ready", progress: 100 });

    return videoDoc;
  } catch (err) {
    setRenderProgress(projectId, {
      status: "failed",
      phase: "Render failed",
      progress: 0,
      error: err instanceof Error ? err.message : String(err),
    });
    refundRenderCredits(workspaceId, deductedCredits, renderAttemptReference);
    throw err;
  }
}
