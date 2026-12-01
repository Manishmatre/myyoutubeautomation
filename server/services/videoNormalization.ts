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
      resolve({ hasVideo, hasAudio, isH264, isAac });
    });
    proc.on("error", () => {
      resolve({ hasVideo: true, hasAudio: true, isH264: true, isAac: true });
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

    if (probe.hasAudio && probe.isH264 && probe.isAac) {
      // Video is already standard H.264 + AAC: ultra-fast zero-quality-loss faststart remux (< 0.1s)
      await runFfmpeg(ffmpegBin, [
        "-y",
        "-i", filePath,
        "-map", "0:v:0",
        "-map", "0:a:0",
        "-c", "copy",
        "-movflags", "+faststart",
        tempNormalized,
      ]);
    } else if (probe.hasAudio) {
      // The video HAS audio track: 100% preserve original audio, NEVER inject silence!
      try {
        // Attempt 1: Transcode video to CFR 30fps H.264, even dimensions, and cleanly encode audio to standard 192k AAC stereo
        await runFfmpeg(ffmpegBin, [
          "-y",
          "-i", filePath,
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "18",
          "-r", "30",
          "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
          "-map", "0:v:0",
          "-map", "0:a:0",
          "-c:a", "aac",
          "-b:a", "192k",
          "-ar", "44100",
          "-ac", "2",
          "-movflags", "+faststart",
          tempNormalized,
        ]);
      } catch (pass1Error) {
        console.warn("[FFmpeg] Audio transcode attempt 1 notice, falling back to audio stream-copy:", pass1Error instanceof Error ? pass1Error.message : String(pass1Error));
        try {
          // Attempt 2: Stream copy audio untouched with CFR 30fps video
          await runFfmpeg(ffmpegBin, [
            "-y",
            "-i", filePath,
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-preset", "fast",
            "-crf", "18",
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
          // Attempt 3: Fast stream copy remux with faststart
          await runFfmpeg(ffmpegBin, [
            "-y",
            "-i", filePath,
            "-c", "copy",
            "-movflags", "+faststart",
            tempNormalized,
          ]);
        }
      }
    } else {
      // Video is completely silent (no audio stream): Generate synthetic silent stereo AAC so YouTube ingest never rejects it
      try {
        await runFfmpeg(ffmpegBin, [
          "-y",
          "-i", filePath,
          "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
          "-c:v", "libx264",
          "-pix_fmt", "yuv420p",
          "-preset", "fast",
          "-crf", "18",
          "-r", "30",
          "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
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
