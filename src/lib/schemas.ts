import { z } from "zod";
import { LEVELS, SONG_LANGUAGE_IDS, type LessonData } from "@/types";

export const songLanguageSchema = z.enum(SONG_LANGUAGE_IDS);

export const levelSchema = z.enum(LEVELS);

export const lyricLineSchema = z.object({
  time: z.number(),
  text: z.string(),
});

export const songSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  artist: z.string().min(1),
  level: levelSchema,
  file: z.string(),
  duration: z.number().positive(),
  youtubeId: z.string().min(1).optional(),
  source: z.enum(["catalog", "youtube"]).optional(),
  thumbnail: z.string().optional(),
  language: songLanguageSchema.optional(),
});

export const songCatalogSchema = z.array(songSchema);

export const youtubeSearchSongSchema = songSchema.extend({
  source: z.literal("youtube"),
  youtubeId: z.string().min(1),
});

export const youtubeSearchResponseSchema = z.object({
  results: z.array(youtubeSearchSongSchema),
  counts: z.object({
    A1: z.number(),
    A2: z.number(),
    B1: z.number(),
    B2: z.number(),
    C1: z.number(),
  }),
});

export const vocabularyCardSchema = z.object({
  word: z.string().min(1),
  meaningTr: z.string().min(1),
  example: z.string().min(1),
  level: levelSchema,
});

export const grammarAnalysisSchema = z.object({
  line: z.string().min(1),
  explanation: z.string().min(1),
  grammarPoint: z.string().min(1),
});

export const quizQuestionSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(1),
});

export const lessonDataSchema = z.object({
  vocabulary: z.array(vocabularyCardSchema).min(4).max(8),
  grammar: z.array(grammarAnalysisSchema).min(2).max(4),
  quiz: z.array(quizQuestionSchema).min(3).max(5),
});

export const chunkLessonSchema = z.object({
  vocabulary: z.array(vocabularyCardSchema).min(1).max(5),
  grammar: z.array(grammarAnalysisSchema).min(1).max(2),
  quiz: z.array(quizQuestionSchema).min(1).max(3),
});

export const analyzeRequestSchema = z.object({
  lyrics: z.array(lyricLineSchema).min(1),
  level: levelSchema,
  songTitle: z.string().min(1),
  artist: z.string().min(1),
  songLanguage: songLanguageSchema.optional(),
});

export const errorResponseSchema = z.object({
  error: z.string(),
});

export const lyricsResponseSchema = z.object({
  lyrics: z.array(lyricLineSchema),
  synced: z.boolean().optional(),
  source: z.enum(["lrclib", "youtube"]).optional(),
});

export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;

function stripJsonSchemaMeta(schema: Record<string, unknown>): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...schema };
  delete rest.$schema;
  delete rest.$id;
  return rest;
}

export function toOllamaFormat(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-07" });
  return stripJsonSchemaMeta(json as Record<string, unknown>);
}

export const lessonDataJsonSchema = toOllamaFormat(lessonDataSchema);
export const chunkLessonJsonSchema = toOllamaFormat(chunkLessonSchema);

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "kök";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export function parseLessonData(data: unknown): LessonData {
  return lessonDataSchema.parse(sanitizeLessonJson(data));
}

export function safeParseLessonData(data: unknown) {
  return lessonDataSchema.safeParse(sanitizeLessonJson(data));
}

export function sanitizeLessonJson(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  const quizRaw = obj.quiz;
  if (!Array.isArray(quizRaw)) return raw;
  return {
    ...obj,
    quiz: quizRaw.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const q = item as Record<string, unknown>;
      if (typeof q.correctIndex !== "number" || !Number.isFinite(q.correctIndex)) {
        return item;
      }
      return { ...q, correctIndex: Math.round(q.correctIndex) };
    }),
  };
}
