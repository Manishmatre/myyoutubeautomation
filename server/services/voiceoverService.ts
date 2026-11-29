import fs from "node:fs";
import path from "node:path";
import { parseFile } from "music-metadata";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import type { Caption } from "@remotion/captions";

export const VOICE_OPTIONS = [
  "en-US-AriaNeural",
  "en-US-GuyNeural",
  "en-GB-SoniaNeural",
  "en-IN-NeerjaNeural",
] as const;
export type VoiceOption = (typeof VOICE_OPTIONS)[number];

export async function synthesizeVoiceover(input: {
  projectId: string;
  script: string;
  voice: VoiceOption;
}): Promise<{ src: string; durationInFrames: number; captions: Caption[] }> {
  const outputDir = path.resolve(process.cwd(), "public", "voiceover", "generated");
  const tempDir = path.join(outputDir, `_tmp_${input.projectId}`);
  const filename = `${input.projectId}.mp3`;
  const targetPath = path.join(outputDir, filename);
  fs.mkdirSync(outputDir, { recursive: true });
  fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  let audioFilePath: string | null = null;
  try {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const tts = new MsEdgeTTS({ connectionTimeoutMs: 30000, synthesisTimeoutMs: 180000 });
      fs.rmSync(tempDir, { recursive: true, force: true });
      fs.mkdirSync(tempDir, { recursive: true });
      try {
        await tts.setMetadata(input.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
          wordBoundaryEnabled: true,
        });
        const result = await tts.toFile(tempDir, input.script.slice(0, 6000), { rate: "+0%" });
        audioFilePath = result.audioFilePath;
        fs.copyFileSync(result.audioFilePath, targetPath);
        tts.close();
        break;
      } catch (error) {
        lastError = error;
        tts.close();
        fs.rmSync(tempDir, { recursive: true, force: true });
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      }
    }
    if (!audioFilePath || !fs.existsSync(targetPath) || fs.statSync(targetPath).size < 1024) {
      throw lastError ?? new Error("The voice service returned an empty audio file.");
    }
    const metadataPath = path.join(tempDir, "metadata.json");
    const metadata = fs.existsSync(metadataPath)
      ? JSON.parse(fs.readFileSync(metadataPath, "utf8")) as { Metadata?: Array<{ Type?: string; Data?: { Offset?: number; Duration?: number; text?: { Text?: string } } }> }
      : {};
    const captions: Caption[] = (metadata.Metadata ?? [])
      .filter((event) => event.Type === "WordBoundary" && event.Data?.text?.Text)
      .map((event, index) => {
        const startMs = Math.round((event.Data?.Offset ?? 0) / 10_000);
        const endMs = startMs + Math.max(120, Math.round((event.Data?.Duration ?? 0) / 10_000));
        return {
          text: `${index === 0 ? "" : " "}${event.Data?.text?.Text ?? ""}`,
          startMs,
          endMs,
          timestampMs: Math.round((startMs + endMs) / 2),
          confidence: 1,
        };
      });
    const media = await parseFile(targetPath);
    const audioFrames = Math.ceil((media.format.duration ?? 8) * 30);
    return {
      src: `voiceover/generated/${filename}`,
      durationInFrames: audioFrames + 30,
      captions,
    };
  } catch (error) {
    fs.rmSync(targetPath, { force: true });
    throw new Error(`Voiceover synthesis failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
