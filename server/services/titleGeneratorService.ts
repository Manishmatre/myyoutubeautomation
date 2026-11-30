export type TitleGeneratorInput = {
  caption?: string | null;
  existingTitle?: string | null;
  topic?: string | null;
  niche?: string | null;
  channelTitle?: string | null;
  filename?: string | null;
  format?: "short" | "long-form";
};

const NICHE_HOOKS: Record<string, string[]> = {
  "Business stories": [
    "The Secret Strategy Behind Billion-Dollar Empires 📈",
    "How Top Entrepreneurs Win Against All Odds 🚀",
    "The 1 Habit That Made Him Millions 💡",
    "Why 99% Of People Never Get Rich 💰",
    "The Brutal Truth About Money Nobody Tells You 🧠",
  ],
  "Billionaires & money": [
    "How Billionaires Actually Think Differently 💎",
    "The Wealth Rule The Ultra Rich Live By 💰",
    "From Zero To Millions: The Untold Truth 🚀",
    "Why Saving Money Won't Make You Rich 💸",
    "The Most Valuable Skill In The Modern World ✨",
  ],
  "AI & technology": [
    "This New AI Secret Changes Everything 🤯",
    "The Future of Tech is Arriving Faster Than You Think ⚡",
    "Why Everyone Is Talking About This AI Tool 🤖",
    "Mind-Blowing Tech You Need To See To Believe 🚀",
    "What AI Will Look Like In Just 2 Years 🧠",
  ],
  "Motivational stories": [
    "The Hardest Lesson You Need To Hear Today 💥",
    "When You Feel Like Giving Up, Remember This ✨",
    "The Daily Discipline That Changes Your Whole Life 🔥",
    "Stop Doubting Yourself And Watch This ⚡",
    "The Mindset That Turns Pain Into Pure Power 🏆",
  ],
  "Finance & Crypto": [
    "The Hidden Financial Trap Keeping People Broke ⚠️",
    "Smart Money Rules You Must Know In 2026 📊",
    "How Compound Interest Actually Creates Wealth 💎",
    "The Biggest Financial Mistake To Avoid 💡",
  ],
  "Science & Facts": [
    "The Mind-Blowing Scientific Fact Nobody Taught You 🔬",
    "Why This Phenomenon Baffles The Smartest Scientists 🌌",
    "Incredible Fact About Reality That Feels Illegal To Know 🤯",
  ],
  "Entertainment": [
    "Wait Till You See What Happens Next! 😱",
    "Nobody Expected This Crazy Twist! 🔥",
    "This Is Absolutely Incredible To Watch! ✨",
    "You Won't Believe How This Ended! 🤯",
    "The Moment Everything Changed! ⚡",
  ],
};

function cleanRawCaption(text: string): string {
  return text
    .replace(/#[^\s#]+/gu, "") // remove hashtags
    .replace(/@[^\s@]+/gu, "") // remove @mentions
    .replace(/\b(follow|subscribe|link in bio|dm for credit|credit to|tag a friend|all rights reserved|repost)\b[^\n.!?]*/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function toTitleCase(str: string): string {
  const minorWords = new Set(["a", "an", "the", "and", "but", "or", "for", "nor", "on", "at", "to", "from", "by", "over", "in", "of"]);
  return str
    .split(" ")
    .map((word, i) => {
      const lower = word.toLowerCase();
      if (i > 0 && minorWords.has(lower)) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

/**
 * Generates an engaging, high-CTR YouTube title using AI (Groq LLM) with an intelligent NLP heuristic fallback.
 */
export async function generateSmartYouTubeTitle(input: TitleGeneratorInput): Promise<string> {
  const format = input.format || "short";
  const isShort = format === "short";
  const niche = input.niche || "Entertainment";
  const rawSource = input.caption || input.topic || input.existingTitle || input.filename || "";
  const cleaned = cleanRawCaption(rawSource);

  // 1. Try Groq AI generation if API key is configured
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (apiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000); // 7s strict timeout

      const prompt = `Write ONE viral, high-CTR YouTube ${isShort ? "Shorts" : "video"} title based on this context.
Niche: ${niche}
Video Context / Caption: "${cleaned.slice(0, 300)}"
${input.channelTitle ? `Channel: ${input.channelTitle}` : ""}

Rules:
- Length: strictly between 30 and 85 characters.
- Must be catchy, curiosity-inducing, and truthful to the context.
- Use 1 or 2 natural emojis (e.g. 😱, 🔥, 🚀, 💡, 🤯, 💰, ✨).
- ${isShort ? "Always end with #Shorts" : "Do not include #Shorts"}.
- Return ONLY the title text. No quotation marks, no explanations, no labels.`;

      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "llama-3.3-70b-versatile",
          messages: [
            {
              role: "system",
              content: "You are an expert YouTube title strategist. You create viral, high-CTR, policy-compliant titles. Return only the raw title string.",
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.6,
          max_completion_tokens: 60,
        }),
      });

      clearTimeout(timeout);

      if (response.ok) {
        const result = (await response.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
        let aiTitle = result.choices?.[0]?.message?.content?.trim();
        if (aiTitle) {
          aiTitle = aiTitle.replace(/^["']|["']$/g, "").replace(/[\r\n]+/g, " ").trim();
          if (isShort && !aiTitle.toLowerCase().includes("#shorts")) {
            aiTitle = `${aiTitle} #Shorts`;
          }
          if (aiTitle.length > 15 && aiTitle.length <= 100) {
            return aiTitle;
          }
        }
      }
    } catch {
      /* fallback to heuristic below */
    }
  }

  // 2. Intelligent NLP Heuristic Fallback
  // If we have meaningful text from the caption
  if (cleaned.length >= 10 && !/^(viral|reel|video|upload|instagram reel|mp4)\b/i.test(cleaned)) {
    // Check if there is a question
    const questionMatch = cleaned.match(/([^.!?\n]+?\?)/);
    if (questionMatch && questionMatch[1].trim().length >= 15 && questionMatch[1].trim().length <= 75) {
      const q = toTitleCase(questionMatch[1].trim());
      const emoji = q.includes("Why") ? "🤔" : "💡";
      return isShort ? `${q} ${emoji} #Shorts`.slice(0, 100) : `${q} ${emoji}`.slice(0, 100);
    }

    // Split into sentences and take the first punchy statement
    const sentences = cleaned.split(/[.!|]/).map((s) => s.trim()).filter((s) => s.length >= 10);
    if (sentences.length > 0) {
      let candidate = sentences[0];
      if (candidate.length > 70) {
        // take first 8-10 words
        const words = candidate.split(/\s+/);
        candidate = words.slice(0, 9).join(" ");
      }
      const title = toTitleCase(candidate);
      const emoji = "✨";
      return isShort ? `${title} ${emoji} #Shorts`.slice(0, 100) : `${title} ${emoji}`.slice(0, 100);
    }
  }

  // 3. Fallback to niche-based viral hook
  const hooks = NICHE_HOOKS[niche] || NICHE_HOOKS["Entertainment"];
  const pick = hooks[Math.floor(Math.random() * hooks.length)];
  return isShort ? `${pick} #Shorts`.slice(0, 100) : pick.slice(0, 100);
}
