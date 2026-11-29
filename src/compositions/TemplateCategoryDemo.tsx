import React from "react";
import { z } from "zod";
import { TemplateVideo } from "../templates/TemplateVideo";
import { TEMPLATE_PRESETS } from "../templates/presets";
import type { StoryboardScene, TemplateCategory } from "../types/video";
import { buildStoryboardFromScript } from "../workflows/scriptToStoryboard";

const CATEGORY_VALUES = [
  "business-stories",
  "billionaire-facts",
  "ai-technology",
  "psychology-facts",
  "geography-explained",
  "motivational-stories",
  "interesting-facts",
  "financial-education",
] as const;

export const TemplateDemoSchema = z.object({
  category: z.enum(CATEGORY_VALUES),
  topic: z.string(),
  headline: z.string(),
  script: z.string().min(1),
  muted: z.boolean(),
  bgmSrc: z.string().optional(),
  voiceoverSrc: z.string().optional(),
  voiceoverDurationInFrames: z.number().int().positive().optional(),
  voiceoverCaptions: z.array(z.object({
    text: z.string(), startMs: z.number(), endMs: z.number(), timestampMs: z.number(), confidence: z.number().nullable(),
  })).optional(),
});

export type TemplateDemoProps = z.infer<typeof TemplateDemoSchema>;

export const TEMPLATE_DEMO_DURATION = 426;

export const TemplateCategoryDemo: React.FC<TemplateDemoProps> = ({
  category,
  topic,
  headline,
  script,
  muted,
  bgmSrc,
  voiceoverSrc,
  voiceoverDurationInFrames,
  voiceoverCaptions,
}) => {
  const preset = TEMPLATE_PRESETS[category as TemplateCategory];
  const totalSeconds = voiceoverDurationInFrames ? (voiceoverDurationInFrames + 24) / 30 : 15;
  const sentences = script.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((part) => part.trim()).filter(Boolean) ?? [script.trim()];
  const chunks: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/);
    for (let index = 0; index < words.length; index += 18) chunks.push(words.slice(index, index + 18).join(" "));
  }
  const sceneNarrations = chunks.length ? chunks : [script.trim()];
  const totalWords = sceneNarrations.reduce((sum, part) => sum + part.split(/\s+/).length, 0);
  const transitionSeconds = 12 / 30;
  const availableSeconds = Math.max(2, totalSeconds + Math.max(0, sceneNarrations.length - 1) * transitionSeconds);
  const sceneBeats = sceneNarrations.map((narration, index) => {
    const sceneHeadline = index === 0 && headline.trim()
      ? headline.trim().slice(0, 64)
      : narration.split(/\s+/).slice(0, 8).join(" ");
    const visualType = /map|country|city|river|border|ocean|continent|trade route/i.test(narration) && category === "geography-explained" ? "map" : "editorial";
    return {
      id: `story-${index + 1}`,
      title: `Scene ${String(index + 1).padStart(2, "0")}`,
      durationSeconds: Math.max(1.5, availableSeconds * narration.split(/\s+/).length / totalWords),
      narration,
      sceneSpec: {
        type: (index === 0 ? "hook" : visualType === "map" ? "map-story" : "hud-breakdown") as StoryboardScene["type"],
        eyebrow: `${category.replaceAll("-", " ").toUpperCase()} · ${String(index + 1).padStart(2, "0")}`,
        headline: sceneHeadline,
        subheadline: narration,
        ...(visualType === "map" ? { mapData: { markers: [], arcs: [], focusCenter: [500, 250] as [number, number], zoom: 1.1 } } : {}),
        sfx: index === 0 ? "whoosh" as const : undefined,
      },
    };
  });
  const { storyboard } = buildStoryboardFromScript({
    id: `Template-${category}`,
    topic,
    category,
    visualStyle: preset.style,
    transitionOverlapFrames: 12,
    beats: sceneBeats,
  });

  return <TemplateVideo storyboard={storyboard} muted={muted} bgmSrc={bgmSrc} voiceoverSrc={voiceoverSrc} voiceoverCaptions={voiceoverCaptions} />;
};

