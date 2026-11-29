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
