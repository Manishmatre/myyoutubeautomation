import { spawn, execSync } from "child_process";
import fs from "fs";
import path from "path";

let cachedFfmpegPath: string | null = null;
let hasCheckedFfmpeg = false;

/**
 * Automatically locate FFmpeg binary:
 * 1. System PATH (/usr/bin/ffmpeg, /usr/local/bin/ffmpeg, or PATH lookup)
 * 2. Bundled Remotion compositor packages (Windows, Linux, macOS)
 */
export function findFfmpegPath(): string | null {
  if (hasCheckedFfmpeg) return cachedFfmpegPath;
  hasCheckedFfmpeg = true;

  // 1. Check common system paths
  const systemCandidates = [
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "ffmpeg",
  ];

  for (const candidate of systemCandidates) {
    try {
      if (candidate === "ffmpeg") {
        // Test if ffmpeg is in system PATH
        const cmd = process.platform === "win32" ? "where ffmpeg" : "which ffmpeg";
        const found = execSync(cmd, { stdio: ["pipe", "pipe", "ignore"] }).toString().trim().split(/[\r\n]+/)[0]?.trim();
        if (found && fs.existsSync(found)) {
          cachedFfmpegPath = found;
          console.log(`[FFmpeg] Using system FFmpeg at: ${found}`);
          return cachedFfmpegPath;
        }
      } else if (fs.existsSync(candidate)) {
        cachedFfmpegPath = candidate;
        console.log(`[FFmpeg] Using system FFmpeg at: ${candidate}`);
        return cachedFfmpegPath;
      }
    } catch {
      // Ignore lookup failure
    }
  }

  // 2. Check node_modules compositor binaries
  const projectRoot = process.cwd();
  const compositorCandidates = [
    path.resolve(projectRoot, "node_modules", "@remotion", "compositor-win32-x64-msvc", "ffmpeg.exe"),
    path.resolve(projectRoot, "node_modules", "@remotion", "compositor-linux-x64-gnu", "ffmpeg"),
    path.resolve(projectRoot, "node_modules", "@remotion", "compositor-linux-x64-musl", "ffmpeg"),
    path.resolve(projectRoot, "node_modules", "@remotion", "compositor-darwin-arm64", "ffmpeg"),
    path.resolve(projectRoot, "node_modules", "@remotion", "compositor-darwin-x64", "ffmpeg"),
  ];

  for (const candidate of compositorCandidates) {
    if (fs.existsSync(candidate)) {
      cachedFfmpegPath = candidate;
      console.log(`[FFmpeg] Using bundled Remotion FFmpeg at: ${candidate}`);
      return cachedFfmpegPath;
    }
  }

  console.warn("[FFmpeg] No FFmpeg binary found. Video files will be passed without remuxing.");
  return null;
}

function runFfmpeg(ffmpegBin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) {
        resolve(stderr);
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      }
    });
  });
}

/**
 * Probes media file using FFmpeg to detect audio tracks and video/audio codecs.
 */
export async function probeMedia(ffmpegBin: string, filePath: string): Promise<{
  hasVideo: boolean;
  hasAudio: boolean;
  isH264: boolean;
  isAac: boolean;
  durationSec: number;
  width: number;
  height: number;
}> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegBin, ["-i", filePath], { stdio: ["ignore", "ignore", "pipe"] });
    let output = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    proc.on("close", () => {
      const hasVideo = /Stream #.*Video:/i.test(output);
      const hasAudio = /Stream #.*Audio:/i.test(output);
      const isH264 = /Stream #.*Video:.*h264/i.test(output);
      const isAac = /Stream #.*Audio:.*aac/i.test(output);
      const durMatch = output.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const durationSec = durMatch
        ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
        : 0;
      const dimMatch = output.match(/Stream #.*Video:.*?,\s*(\d{2,5})x(\d{2,5})/);
      const width = dimMatch ? Number(dimMatch[1]) : 0;
      const height = dimMatch ? Number(dimMatch[2]) : 0;
      resolve({ hasVideo, hasAudio, isH264, isAac, durationSec, width, height });
    });
    proc.on("error", () => {
      resolve({ hasVideo: true, hasAudio: true, isH264: true, isAac: true, durationSec: 0, width: 0, height: 0 });
    });
  });
}

export async function getMediaDurationSec(filePath: string): Promise<number> {
  const ffmpegBin = findFfmpegPath();
  if (!ffmpegBin || !fs.existsSync(filePath)) return 0;
  const info = await probeMedia(ffmpegBin, filePath);
  return info.durationSec;
}

export type UniquenessMode = "none" | "subtle" | "boost";

/**
 * Normalizes an MP4 video file to guarantee 100% YouTube ingestion compatibility,
 * strips embedded source metadata, and optionally applies clean subtle algorithmic
 * uniqueness filters (crop + color + pace) without any overlays or watermarks.
 */
export async function normalizeVideoFile(
  filePath: string,
  opts?: { uniquenessMode?: UniquenessMode },
): Promise<boolean> {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Video file does not exist at: ${filePath}`);
  }

  const stat = fs.statSync(filePath);
  if (stat.size < 1024) {
    throw new Error(`Video file is too small (${stat.size} bytes). Likely truncated or corrupted.`);
  }

  const ffmpegBin = findFfmpegPath();
  if (!ffmpegBin) {
    return true;
  }

  const tempNormalized = `${filePath}.norm_${Date.now()}.mp4`;
  const uniquenessMode: UniquenessMode = opts?.uniquenessMode || "subtle";

  try {
    const probe = await probeMedia(ffmpegBin, filePath);
    const applyUnique = uniquenessMode !== "none" && probe.hasVideo;
    const zoomFactor = uniquenessMode === "boost" ? 1.04 : 1.02;
    const paceFactor = uniquenessMode === "boost" ? 1.025 : 1.01;
    const eqFilter =
      uniquenessMode === "boost"
        ? "eq=saturation=1.06:contrast=1.04"
        : "eq=saturation=1.03:contrast=1.02";

    const buildVideoFilter = (): string => {
      if (!applyUnique) return "scale=trunc(iw/2)*2:trunc(ih/2)*2";
      // Micro-crop center slightly (removes edge artifacts & creates unique visual hash) + subtle color & pace polish
      return `crop=trunc(iw/${zoomFactor}/2)*2:trunc(ih/${zoomFactor}/2)*2,scale=trunc(iw*${zoomFactor}/2)*2:trunc(ih*${zoomFactor}/2)*2,${eqFilter},setpts=PTS/${paceFactor}`;
    };

    if (!applyUnique && probe.hasAudio && probe.isH264 && probe.isAac) {
      // Standard H.264 + AAC with uniqueness disabled: zero-quality-loss faststart remux with metadata strip
      await runFfmpeg(ffmpegBin, [
        "-y",
        "-i", filePath,
        "-map_metadata", "-1",
        "-map", "0:v:0",
        "-map", "0:a:0",
        "-c", "copy",
        "-movflags", "+faststart",
        tempNormalized,
      ]);
    } else if (probe.hasAudio) {
      try {
        const args = [
          "-y",
          "-i", filePath,
          "-map_metadata", "-1",
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "19",
          "-r", "30",
          "-vf", buildVideoFilter(),
          "-map", "0:v:0",
          "-map", "0:a:0",
          ...(applyUnique ? ["-af", `atempo=${paceFactor}`] : []),
          "-c:a", "aac",
          "-b:a", "192k",
          "-ar", "44100",
          "-ac", "2",
          "-movflags", "+faststart",
          tempNormalized,
        ];
        await runFfmpeg(ffmpegBin, args);
      } catch (pass1Error) {
        console.warn("[FFmpeg] Normalize pass 1 fallback:", pass1Error instanceof Error ? pass1Error.message : String(pass1Error));
        try {
          await runFfmpeg(ffmpegBin, [
            "-y",
            "-i", filePath,
            "-map_metadata", "-1",
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-preset", "fast",
            "-crf", "19",
            "-r", "30",
            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
            "-map", "0:v:0",
            "-map", "0:a:0",
            "-c:a", "copy",
            "-movflags", "+faststart",
            tempNormalized,
          ]);
        } catch (pass2Error) {
          console.warn("[FFmpeg] Transcode fallback notice, using fast stream copy remux:", pass2Error instanceof Error ? pass2Error.message : String(pass2Error));
          await runFfmpeg(ffmpegBin, [
            "-y",
            "-i", filePath,
            "-map_metadata", "-1",
            "-c", "copy",
            "-movflags", "+faststart",
            tempNormalized,
          ]);
        }
      }
    } else {
      try {
        await runFfmpeg(ffmpegBin, [
          "-y",
          "-i", filePath,
          "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
          "-map_metadata", "-1",
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "19",
          "-r", "30",
          "-vf", buildVideoFilter(),
          "-map", "0:v:0",
          "-map", "1:a:0",
          "-c:a", "aac",
          "-b:a", "128k",
          "-ar", "44100",
          "-shortest",
          "-movflags", "+faststart",
          tempNormalized,
        ]);
      } catch (silentErr) {
        console.warn("[FFmpeg] Silent video transcode fallback notice:", silentErr);
        await runFfmpeg(ffmpegBin, [
          "-y",
          "-i", filePath,
          "-map_metadata", "-1",
          "-c", "copy",
          "-movflags", "+faststart",
          tempNormalized,
        ]);
      }
    }

    if (fs.existsSync(tempNormalized) && fs.statSync(tempNormalized).size > 1024) {
      // Safely replace original file with normalized video
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore unlink error
      }
      fs.renameSync(tempNormalized, filePath);
      console.log(`[FFmpeg] Video successfully normalized with faststart: ${filePath}`);
      return true;
    } else {
      throw new Error("Normalized video was not generated or has zero bytes.");
    }
  } catch (err) {
    // Clean up temporary file
    try {
      if (fs.existsSync(tempNormalized)) fs.unlinkSync(tempNormalized);
    } catch {
      // Ignore unlink error
    }
    throw err;
  }
}

export type SplitClipResult = {
  filePath: string;
  clipIndex: number;
  startSec: number;
  durationSec: number;
  fileSizeMb: number;
};

/**
 * Splits a longer source video into clean 9:16 vertical Shorts clips using FFmpeg.
 */
export async function splitVideoIntoViralClips(opts: {
  sourcePath: string;
  outputDir: string;
  prefix: string;
  clipCount?: number;
  clipDurationSec?: number;
}): Promise<SplitClipResult[]> {
  const ffmpegBin = findFfmpegPath();
  if (!ffmpegBin) {
    throw new Error("FFmpeg binary is required on the server to split videos into clips.");
  }
  if (!fs.existsSync(opts.sourcePath)) {
    throw new Error("Source video file was not found on disk.");
  }

  const probe = await probeMedia(ffmpegBin, opts.sourcePath);
  const totalSec = probe.durationSec > 0 ? probe.durationSec : 120;
  const targetDuration = Math.max(15, Math.min(58, Math.round(opts.clipDurationSec || 42)));
  const maxPossible = Math.max(1, Math.floor(totalSec / Math.min(20, targetDuration)));
  const count = Math.max(1, Math.min(opts.clipCount || 4, maxPossible, 10));

  fs.mkdirSync(opts.outputDir, { recursive: true });
  const results: SplitClipResult[] = [];
  const usableWindow = Math.max(0, totalSec - targetDuration);
  const stepSec = count > 1 && usableWindow > 0 ? usableWindow / (count - 1) : 0;

  for (let i = 0; i < count; i++) {
    const startSec = Math.max(0, Math.round(i * stepSec));
    const actualDur = Math.min(targetDuration, Math.max(12, Math.round(totalSec - startSec)));
    const outPath = path.join(opts.outputDir, `${opts.prefix}_clip_${i + 1}.mp4`);

    // Convert any 16:9 or 1:1 video cleanly to crisp 1080x1920 YouTube Shorts vertical frame
    const vf = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1";
    const baseArgs = [
      "-y",
      "-ss", String(startSec),
      "-t", String(actualDur),
      "-i", opts.sourcePath,
      "-map_metadata", "-1",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-preset", "fast",
      "-crf", "20",
      "-r", "30",
      "-vf", vf,
    ];

    if (probe.hasAudio) {
      await runFfmpeg(ffmpegBin, [
        ...baseArgs,
        "-map", "0:v:0",
        "-map", "0:a:0",
        "-c:a", "aac",
        "-b:a", "160k",
        "-ar", "44100",
        "-ac", "2",
        "-movflags", "+faststart",
        outPath,
      ]);
    } else {
      await runFfmpeg(ffmpegBin, [
        "-y",
        "-ss", String(startSec),
        "-t", String(actualDur),
        "-i", opts.sourcePath,
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
        "-map_metadata", "-1",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-preset", "fast",
        "-crf", "20",
        "-r", "30",
        "-vf", vf,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:a", "aac",
        "-b:a", "128k",
        "-shortest",
        "-movflags", "+faststart",
        outPath,
      ]);
    }

    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 2048) {
      results.push({
        filePath: outPath,
        clipIndex: i + 1,
        startSec,
        durationSec: actualDur,
        fileSizeMb: Number((fs.statSync(outPath).size / (1024 * 1024)).toFixed(2)),
      });
    }
  }

  return results;
}
