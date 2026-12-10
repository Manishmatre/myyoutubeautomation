type UploadMetadata = {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  niche: string;
};

const validCategoryIds = new Set(["1", "2", "10", "15", "17", "19", "20", "22", "23", "24", "25", "26", "27", "28", "29"]);

export async function generateUploadMetadata(input: {
  filename: string;
  format: "short" | "long-form";
  fallbackTitle: string;
  fallbackDescription: string;
  fallbackTags: string[];
  fallbackCategoryId: string;
  fallbackNiche: string;
  thumbnailPaths?: string[];
}): Promise<UploadMetadata | null> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35_000);
  try {
    const userContent: Array<Record<string, unknown>> = [{
      type: "text",
      text: `Analyze these ordered sample frames from the beginning, middle, and end of the user's actual uploaded video, along with its filename. Derive accurate, specific YouTube metadata from the visual story across the frames; never invent names, locations, statistics, events, spoken words, or claims that are not supported by the frames or filename. Be clear if the frames do not reveal enough to make a specific claim. Filename: ${input.filename}. Aspect format: ${input.format}. Return JSON only with an engaging truthful title (max 95 characters; add #Shorts only for short format), a useful description that accurately summarizes visible subject and action without boilerplate subscribe requests, 5-15 relevant plain search tags, a valid YouTube categoryId, and a short niche label.` ,
    }];
    const fs = await import("node:fs/promises");
    for (const framePath of (input.thumbnailPaths ?? []).slice(0, 3)) {
      const image = await fs.readFile(framePath);
      if (image.length <= 5 * 1024 * 1024) userContent.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.toString("base64")}` } });
    }
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen/qwen3.8-27b",
        messages: [
          { role: "system", content: "You write precise, policy-safe YouTube metadata. Never fabricate content. Return one valid JSON object only." },
          { role: "user", content: userContent },
        ],
        temperature: 0.3,
        max_completion_tokens: 900,
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) {
      const body = await response.text();
      console.warn(`Groq metadata unavailable (${response.status}): ${body.slice(0, 300)}`);
      return null;
    }
    const result = await response.json() as { choices?: Array<{ message?: { content?: string | null } }> };
    const content = result.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as Partial<UploadMetadata>;
    const title = typeof parsed.title === "string" ? parsed.title.replace(/[\r\n]+/g, " ").trim().slice(0, 100) : "";
    const description = typeof parsed.description === "string" ? parsed.description.trim().slice(0, 5000) : "";
    const tags = Array.isArray(parsed.tags)
      ? [...new Set(parsed.tags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))].slice(0, 30)
      : [];
    const categoryId = typeof parsed.categoryId === "string" && validCategoryIds.has(parsed.categoryId) ? parsed.categoryId : input.fallbackCategoryId;
    const niche = typeof parsed.niche === "string" ? parsed.niche.trim().slice(0, 60) : "";
    if (!title || !description || tags.length === 0) return null;
    return { title, description, tags, categoryId, niche: niche || input.fallbackNiche };
  } catch (error) {
    console.warn("Groq upload metadata request failed; using local metadata fallback.", error instanceof Error ? error.message : "Unknown error");
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export type ViralTitleScoreResult = {
  score: number;
  strengthLabel: "Viral Ready" | "Strong Hook" | "Needs Punch" | "Weak";
  suggestions: string[];
  firstComment: string;
  reasons: string[];
};

function computeLocalViralScore(title: string, description: string, niche: string): ViralTitleScoreResult {
  const cleanTitle = title.replace(/#Shorts/gi, "").trim();
  let score = 46;
  const reasons: string[] = [];

  if (cleanTitle.length >= 25 && cleanTitle.length <= 68) {
    score += 14;
    reasons.push("Optimal mobile Shorts title length (25-68 chars)");
  } else {
    reasons.push("Aim for 25-68 characters for full mobile feed visibility");
  }
  if (/[?!]/.test(cleanTitle)) {
    score += 10;
    reasons.push("Curiosity / emotional punctuation boosts CTR");
  }
  if (/\d/.test(cleanTitle)) {
    score += 10;
    reasons.push("Concrete numbers anchor viewer expectation");
  }
  if (/(how|why|secret|never|hidden|insane|truth|real|actually|wait|shocking|stop|watch)/i.test(cleanTitle)) {
    score += 12;
    reasons.push("Strong curiosity/pattern-interrupt trigger words");
  }
  if (/#shorts/i.test(title)) {
    score += 6;
  }

  score = Math.min(98, Math.max(35, score));
  const strengthLabel: ViralTitleScoreResult["strengthLabel"] =
    score >= 82 ? "Viral Ready" : score >= 68 ? "Strong Hook" : score >= 52 ? "Needs Punch" : "Weak";

  const baseTopic = cleanTitle.replace(/[?!.]+$/, "").trim() || niche || "This Moment";
  const suggestions = [
    `Wait Until You See What Happened Next: ${baseTopic.slice(0, 48)} #Shorts`,
    `Nobody Expected This Ending (${baseTopic.slice(0, 45)}) #Shorts`,
    `Why Everyone Is Watching This ${niche ? niche.split(" ")[0] : "Clip"} Right Now #Shorts`,
  ].map((s) => s.slice(0, 100));

  const firstComment =
    description && /credit/i.test(description)
      ? "Wait till the very last second — did you spot the twist? Drop your rating 1-10 below!"
      : "Be honest: did you expect that ending? Comment your thoughts below!";

  return { score, strengthLabel, suggestions, firstComment, reasons };
}

export async function scoreTitleAndGenerateFirstComment(input: {
  title: string;
  description?: string;
  niche?: string;
}): Promise<ViralTitleScoreResult> {
  const fallback = computeLocalViralScore(input.title, input.description || "", input.niche || "Entertainment");
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return fallback;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: [
          {
            role: "system",
            content:
              "You are a YouTube Shorts virality strategist. Score CTR/hook potential and return JSON only: { score: number (40-98), reasons: string[], suggestions: string[] (3 high-CTR Shorts titles under 95 chars ending with #Shorts), firstComment: string (1 natural engaging question comment under 140 chars to spark replies) }.",
          },
          {
            role: "user",
            content: `Niche: ${input.niche || "Entertainment"}\nTitle: ${input.title}\nDescription: ${(input.description || "").slice(0, 400)}`,
          },
        ],
        temperature: 0.5,
        max_completion_tokens: 450,
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) return fallback;
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ViralTitleScoreResult>;
    const score = typeof parsed.score === "number" ? Math.min(99, Math.max(35, Math.round(parsed.score))) : fallback.score;
    const suggestions = Array.isArray(parsed.suggestions)
      ? parsed.suggestions.filter((s): s is string => typeof s === "string" && s.trim().length > 5).slice(0, 3)
      : fallback.suggestions;
    const firstComment =
      typeof parsed.firstComment === "string" && parsed.firstComment.trim().length > 5
        ? parsed.firstComment.trim().slice(0, 220)
        : fallback.firstComment;
    const reasons = Array.isArray(parsed.reasons) && parsed.reasons.length > 0
      ? parsed.reasons.filter((r): r is string => typeof r === "string").slice(0, 3)
      : fallback.reasons;
    const strengthLabel: ViralTitleScoreResult["strengthLabel"] =
      score >= 82 ? "Viral Ready" : score >= 68 ? "Strong Hook" : score >= 52 ? "Needs Punch" : "Weak";
    return { score, strengthLabel, suggestions: suggestions.length ? suggestions : fallback.suggestions, firstComment, reasons };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}
