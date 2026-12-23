/** The JSON answers that OpenAI and Codex are both asked for, so the two cannot drift apart. */

type JsonSchema = Readonly<Record<string, unknown>>;

export interface MusicSuggestionCandidate {
  platform: "YOUTUBE" | "TIKTOK";
  title: string;
  artist: string;
  reason: string;
  auditionUrl: string;
  evidenceUrl: string;
  observedAt: string;
  trendEvidence: string;
  rightsEvidence: string;
}

const text: JsonSchema = { type: "string" };
const texts: JsonSchema = { type: "array", items: text };
const percent: JsonSchema = { type: "integer", minimum: 0, maximum: 100 };

/** Strict output needs every property to be required and nothing else to be allowed. */
export const strictObject = (properties: Readonly<Record<string, JsonSchema>>) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});

export const STORY_FRAME_PROPERTIES = {
  suggestedSubtitle: text,
  visualSummary: text,
  eventSummary: text,
  peopleSummary: texts,
  locationSummary: texts,
  animalSpecies: texts,
  speciesExplanation: text,
  topicRelevanceScore: percent,
  transcriptVisualMatchScore: percent,
  confidence: percent,
  warnings: texts,
};

export const MUSIC_SUGGESTIONS_SCHEMA = strictObject({
  suggestions: {
    type: "array",
    minItems: 3,
    maxItems: 13,
    items: strictObject({
      platform: { type: "string", enum: ["YOUTUBE", "TIKTOK"] },
      title: text,
      artist: text,
      reason: text,
      auditionUrl: text,
      evidenceUrl: text,
      observedAt: text,
      trendEvidence: text,
      rightsEvidence: text,
    }),
  },
  warnings: texts,
});

/** Keeps complete suggestions and trims their texts; anything malformed is left out. */
export function musicSuggestions(values: readonly unknown[]): MusicSuggestionCandidate[] {
  return values.flatMap((value): MusicSuggestionCandidate[] => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if (item.platform !== "YOUTUBE" && item.platform !== "TIKTOK") return [];
    const field = (name: string, limit?: number) =>
      typeof item[name] === "string" ? item[name].trim().slice(0, limit) : "";
    if (["title", "reason", "auditionUrl", "evidenceUrl"].some((name) => !field(name))) return [];
    return [
      {
        platform: item.platform,
        title: field("title", 160),
        artist: field("artist", 120),
        reason: field("reason", 500),
        auditionUrl: field("auditionUrl"),
        evidenceUrl: field("evidenceUrl"),
        observedAt: field("observedAt", 80),
        trendEvidence: field("trendEvidence", 300),
        rightsEvidence: field("rightsEvidence", 400),
      },
    ];
  });
}

/** Trimmed, non-empty texts; anything else an AI service returned in the list is left out. */
export function textList(value: unknown, limit = 12): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((item) => item.trim())
        .slice(0, limit)
    : [];
}
