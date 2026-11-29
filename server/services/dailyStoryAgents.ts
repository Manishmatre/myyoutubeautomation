export type DailyStoryDraft = {
  title: string;
  hook: string;
  script: string;
  description: string;
  tags: string[];
  category: string;
  sceneDirections: string[];
};

const categories = new Set(["business-stories", "billionaire-facts", "ai-technology", "psychology-facts", "geography-explained", "motivational-stories", "interesting-facts", "financial-education"]);

export function isDailyStoryAgentConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim());
}

function parseJson(content: string): Record<string, unknown> {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The AI agent returned an invalid story format.");
  return parsed as Record<string, unknown>;
}

async function askAgent(system: string, prompt: string, temperature: number): Promise<Record<string, unknown>> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!geminiKey && !apiKey) throw new Error("Daily AI automation needs GEMINI_API_KEY or GROQ_API_KEY configured on the server.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);
  try {
    const useGemini = Boolean(geminiKey);
    const requestBody = JSON.stringify(useGemini ? {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature, maxOutputTokens: 2600, responseMimeType: "application/json" },
    } : {
      model: "qwen/qwen3.8-27b",
      messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
      temperature,
      max_completion_tokens: 2600,
      response_format: { type: "json_object" },
    });
    let response: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      response = await fetch(useGemini
        ? "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent"
        : "https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: { ...(useGemini ? { "x-goog-api-key": geminiKey! } : { Authorization: `Bearer ${apiKey}` }), "Content-Type": "application/json" },
        body: requestBody,
      });
      if (response.ok || (response.status !== 429 && response.status < 500)) break;
      if (attempt === 3) break;
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(30_000, Math.ceil(retryAfter * 1_000) + 250)
        : Math.min(15_000, 1_000 * (2 ** attempt));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (!response) throw new Error("The daily AI agent did not return a response.");
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400);
      const retryHint = response.status === 429 ? ` The ${useGemini ? "Gemini" : "Groq"} API limit or quota is still full; wait for its reset or review the provider usage page.` : "";
      throw new Error(`Daily AI agent request failed (${response.status}): ${detail}${retryHint}`);
    }
    const body = await response.json() as {
      choices?: Array<{ message?: { content?: string | null } }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = useGemini
      ? body.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("")
      : body.choices?.[0]?.message?.content;
    if (!content) throw new Error("The daily AI agent returned an empty response.");
    return parseJson(content);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error("The daily AI agent timed out. The channel run is stopped and can be retried.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function stringField(value: unknown, name: string, max: number): string {
  if (typeof value !== "string") throw new Error(`The AI agent did not provide ${name}.`);
  return value.trim().slice(0, max);
}

export async function createDailyStory(input: {
  channelName: string;
  niche: string;
  instructions: string;
  format: "short" | "long-form";
  previousTitles: readonly string[];
  dateKey: string;
}): Promise<DailyStoryDraft> {
  const lengthGuide = input.format === "short" ? "Write 130–190 spoken words for a 45–75 second Short." : "Write 650–950 spoken words for a 4–7 minute long-form video.";
  const prompt = [
    `Channel: ${input.channelName}`,
    `Niche: ${input.niche}`,
    `Creator instructions: ${input.instructions}`,
    `Publish day (IST): ${input.dateKey}`,
    `Format: ${input.format}. ${lengthGuide}`,
    `Avoid repeating these recent titles: ${input.previousTitles.join(" | ") || "none yet"}`,
    "Create a distinct, evergreen story idea suited to this channel. Use careful language: do not invent current events, names, quotations, exact statistics, or claims of secret knowledge. If a creator-provided source or fact is not available, avoid precise claims. Write narration that can be read aloud naturally, with a strong opening, clear progression, and satisfying ending.",
    "Return JSON with title (under 90 chars), hook, script, description (no boilerplate), 6-12 plain search tags, category (one of business-stories, billionaire-facts, ai-technology, psychology-facts, geography-explained, motivational-stories, interesting-facts, financial-education), and 6-12 sceneDirections. Each scene direction must describe a distinct visual treatment for that passage using cinematic motion graphics, maps, charts, or editorial imagery; do not request copyrighted characters or logos.",
  ].join("\n");
  const draft = await askAgent("You are the channel's story writer agent. Produce original evergreen narration. Never present guesses as verified facts. Return JSON only.", prompt, 0.65);
  const writerScript = stringField(draft.script, "a narration script", 6000);
  if (writerScript.length < 200) throw new Error("The writer agent returned a script that is too short. Retry this channel run.");

  const reviewed = await askAgent(
    "You are an independent editorial QA agent. Review a video script for unsupported factual assertions, repetition, awkward spoken phrasing, harmful stereotypes, and misleading clickbait. Preserve the story and length. Remove exact statistics or claims that cannot be supported by the supplied brief; do not add new facts. Return corrected JSON only.",
    `Creator brief: ${input.instructions}\nChannel niche: ${input.niche}\nFormat: ${input.format}. Keep within the requested spoken-word range.\nReview this writer draft and return the same JSON fields (title, hook, script, description, tags, category, sceneDirections):\n${JSON.stringify(draft)}`,
    0.2,
  );
  const script = stringField(reviewed.script, "a reviewed narration script", 6000);
  const title = stringField(reviewed.title, "a title", 90);
  const hook = stringField(reviewed.hook, "a hook", 220);
  const description = stringField(reviewed.description, "a description", 4500);
  const tags = Array.isArray(reviewed.tags) ? [...new Set(reviewed.tags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))].slice(0, 15) : [];
  const rawCategory = typeof reviewed.category === "string" ? reviewed.category : "business-stories";
  const sceneDirections = Array.isArray(reviewed.sceneDirections) ? reviewed.sceneDirections.filter((value): value is string => typeof value === "string" && value.trim().length > 8).map((value) => value.trim().slice(0, 240)).slice(0, 12) : [];
  if (script.length < 200 || !title || !hook || !description || tags.length < 3 || sceneDirections.length < 3) throw new Error("Editorial QA returned incomplete story, metadata, or scene direction. No video was published.");
  return { title, hook, script, description, tags, category: categories.has(rawCategory) ? rawCategory : "business-stories", sceneDirections };
}
