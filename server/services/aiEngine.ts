import crypto from "node:crypto";
import type { VideoFormat, VideoProjectDoc } from "../types/automation";

type GenerateIdeaInput = {
  readonly workspaceId: string;
  readonly niche: string;
  readonly topic?: string;
  readonly title?: string;
  readonly format: VideoFormat;
  readonly channelKey: string;
  readonly musicTrack?: "cinematic-tension.wav" | "cyber-pulse.wav" | "atlas-minimal.wav";
  readonly visualCategory?: string;
  readonly voice?: "en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural";
};

export function generateAiVideoProject({
  workspaceId,
  niche,
  topic,
  title,
  format,
  channelKey,
  voice = "en-US-AriaNeural",
}: GenerateIdeaInput): VideoProjectDoc {
  const storyBrief = topic?.trim() ?? "";
  if (storyBrief.length < 20) throw new Error("Enter a story brief with at least 20 characters.");
  const detected = detectStoryCategory(storyBrief, niche);
  const finalTopic = storyBrief.split(/\r?\n/)[0].trim().slice(0, 120) || storyBrief.slice(0, 120);
  const isShort = format === "short";
  const compositionId = isShort ? "TemplatePlayground" : "TemplatePlaygroundLong";

  const titleSuffix = isShort ? " #Shorts" : " — Documentary";
  const finalTitle = title?.trim() || finalTopic.replace(/[#*_`]/g, "").slice(0, 90);
  const seoTitle = `${finalTitle}${titleSuffix}`.slice(0, 98);
  const nowIso = new Date().toISOString();
  const id = `proj_${crypto.randomUUID().slice(0, 8)}`;

  return {
    _id: id,
    workspaceId,
    title: finalTitle,
    topic: finalTopic,
    niche: detected.niche,
    format,
    musicTrack: detected.musicTrack,
    visualCategory: detected.category,
    voice,
    compositionId,
    channelKey,
    hook: storyBrief.slice(0, 180),
    script: storyBrief,
    scenes: makeStoryScenes(storyBrief),
    seo: {
      title: seoTitle,
      description: `${storyBrief.slice(0, 4700)}\n\n#${detected.niche.replace(/[^a-zA-Z0-9]/g, "")} #MotionDesign`,
      tags: [...extractStoryTags(storyBrief), format === "short" ? "shorts" : "documentary"],
      categoryId: detected.niche === "AI & technology" ? "28" : "27",
      privacyStatus: "private",
      publishAtIso: null,
    },
    status: "draft",
    createdAt: nowIso,
  };
}

function extractStoryTags(story: string): string[] {
  const stopWords = new Set(["about", "after", "again", "because", "before", "could", "first", "from", "have", "into", "more", "other", "their", "there", "these", "thing", "this", "those", "through", "under", "what", "when", "where", "which", "while", "with", "would"]);
  const counts = new Map<string, number>();
  for (const word of story.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []) {
    if (!stopWords.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([word]) => word);
}

function detectStoryCategory(story: string, fallbackNiche: string): { niche: string; category: string; musicTrack: "cinematic-tension.wav" | "cyber-pulse.wav" | "atlas-minimal.wav" } {
  const text = story.toLowerCase();
  if (/\b(map|country|city|island|border|ocean|river|continent|shipping|trade route|geograph)\b/.test(text)) return { niche: "Geography explained", category: "geography-explained", musicTrack: "atlas-minimal.wav" };
  if (/\b(ai|artificial intelligence|software|robot|chip|data center|technology|algorithm)\b/.test(text)) return { niche: "AI & technology", category: "ai-technology", musicTrack: "cyber-pulse.wav" };
  if (/\b(stock|invest|money|wealth|billion|market|finance|company|business|profit|revenue)\b/.test(text)) return { niche: /invest|stock|finance|money/.test(text) ? "Financial education" : "Business stories", category: /invest|stock|finance|money/.test(text) ? "financial-education" : "business-stories", musicTrack: "cinematic-tension.wav" };
  if (/\b(brain|psychology|memory|behavior|emotion|habit)\b/.test(text)) return { niche: "Psychology facts", category: "psychology-facts", musicTrack: "cinematic-tension.wav" };
  if (/\b(motivation|discipline|athlete|overcame|failure|success)\b/.test(text)) return { niche: "Motivational stories", category: "motivational-stories", musicTrack: "cinematic-tension.wav" };
  const categoryMap: Record<string, string> = { "Billionaires & money": "billionaire-facts", "Interesting facts": "interesting-facts", "Financial education": "financial-education", "Psychology facts": "psychology-facts", "Motivational stories": "motivational-stories" };
  return { niche: fallbackNiche || "Business stories", category: categoryMap[fallbackNiche] ?? "business-stories", musicTrack: "cinematic-tension.wav" };
}

function makeStoryScenes(story: string): VideoProjectDoc["scenes"] {
  const sentences = story.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [story];
  const groups: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/);
    for (let index = 0; index < words.length; index += 18) groups.push(words.slice(index, index + 18).join(" "));
  }
  return groups.map((text, index) => ({
    id: `story-${index + 1}`,
    label: `Scene ${String(index + 1).padStart(2, "0")}`,
    visualDirection: `Story passage: ${text}`,
    durationSec: Math.max(2, Math.round(text.split(/\s+/).length / 2.4)),
  }));
}
