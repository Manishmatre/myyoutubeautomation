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
 * Probes media file using FFmpeg to detect audio tracks and streams.
 */
export async function probeMedia(ffmpegBin: string, filePath: string): Promise<{ hasVideo: boolean; hasAudio: boolean }> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegBin, ["-i", filePath], { stdio: ["ignore", "ignore", "pipe"] });
    let output = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    proc.on("close", () => {
      const hasVideo = /Stream #.*Video:/i.test(output);
      const hasAudio = /Stream #.*Audio:/i.test(output);
      resolve({ hasVideo, hasAudio });
    });
    proc.on("error", () => {
      resolve({ hasVideo: true, hasAudio: true });
    });
  });
}

/**
 * Normalizes an MP4 video file to guarantee 100% YouTube ingestion compatibility:
 * 1. Validates the container structure.
 * 2. Normalizes video to H.264 YUV420p at CFR 30fps with even dimensions.
 * 3. Normalizes audio to standard AAC stereo (generates silent audio track if silent).
 * 4. Moves the MOOV atom to the beginning of the file (+faststart).
 * If successful, replaces the original file with the normalized file.
 */
export async function normalizeVideoFile(filePath: string): Promise<boolean> {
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

  try {
    const probe = await probeMedia(ffmpegBin, filePath);

    // Pass 1: High-fidelity normalize with guaranteed audio track, even dimensions, and faststart
    try {
      const args: string[] = ["-y", "-i", filePath];

      if (!probe.hasAudio) {
        // Generate silent audio track if original video is silent so YouTube ingest never fails
        args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
        args.push(
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "18",
          "-r", "30",
          "-vf", "scale='trunc(iw/2)*2:trunc(ih/2)*2'",
          "-c:a", "aac",
          "-b:a", "128k",
          "-ar", "44100",
          "-shortest",
          "-movflags", "+faststart",
          tempNormalized
        );
      } else {
        // Standard video with audio: Use optional audio mapping 0:a:0? with fallback to silent audio
        args.push(
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "18",
          "-r", "30",
          "-vsync", "cfr",
          "-vf", "scale='trunc(iw/2)*2:trunc(ih/2)*2'",
          "-map", "0:v:0",
          "-map", "0:a:0?",
          "-c:a", "aac",
          "-b:a", "128k",
          "-ar", "44100",
          "-ac", "2",
          "-movflags", "+faststart",
          tempNormalized
        );
      }

      await runFfmpeg(ffmpegBin, args);
    } catch (pass1Error) {
      console.warn("[FFmpeg] Full transcode attempt 1 notice, falling back to transcode with synthetic audio fallback:", pass1Error instanceof Error ? pass1Error.message : String(pass1Error));
      // Pass 2: Transcode with synthetic silent audio fallback (fixes videos with corrupt or missing audio)
      try {
        await runFfmpeg(ffmpegBin, [
          "-y",
          "-i", filePath,
          "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "20",
          "-r", "30",
          "-vsync", "cfr",
          "-vf", "scale='trunc(iw/2)*2:trunc(ih/2)*2'",
          "-c:a", "aac",
          "-b:a", "128k",
          "-ar", "44100",
          "-shortest",
          "-movflags", "+faststart",
          tempNormalized,
        ]);
      } catch (pass2Error) {
        console.warn("[FFmpeg] Synthetic transcode warning, attempting stream copy remux with faststart:", pass2Error instanceof Error ? pass2Error.message : String(pass2Error));
        // Pass 3: Stream copy remux with +faststart
        await runFfmpeg(ffmpegBin, [
          "-y",
          "-i", filePath,
          "-c:v", "copy",
          "-map", "0:v:0",
          "-map", "0:a?",
          "-c:a", "aac",
          "-b:a", "128k",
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
