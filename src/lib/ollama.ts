import {
  formatZodError,
  lessonDataJsonSchema,
  lessonDataSchema,
  sanitizeLessonJson,
} from "@/lib/schemas";
import { languageMeta, type SongLanguage } from "@/lib/language";
import type { LessonData, Level, LyricLine } from "@/types";

const DEFAULT_URL = "http://localhost:11434";
const DEFAULT_MODEL = "gemma4:12b";
const FALLBACK_MODEL = "gemma4:e4b";
const MAX_ANALYZE_LINES = 24;
const MAX_RETRIES = 1;

function requestTimeoutMs(): number {
  const raw = process.env.OLLAMA_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === "" || raw === "0") return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const LEVEL_GUIDANCE: Record<Level, string> = {
  A1: "Çok basit günlük kelimeler ve kalıplar.",
  A2: "Sık kullanılan günlük kelimeler; geçmiş zaman ve karşılaştırmalar.",
  B1: "Orta seviye kelimeler; daha uzun cümleler ve bağlaçlar.",
  B2: "Üst-orta kelimeler, deyimler ve daha karmaşık yapılar.",
  C1: "İleri kelimeler, nüans, deyim ve mecaz.",
};

export type OllamaErrorCode =
  | "unreachable"
  | "timeout"
  | "model"
  | "invalid_json"
  | "validation";

export class OllamaError extends Error {
  readonly code: OllamaErrorCode;

  constructor(code: OllamaErrorCode, message: string) {
    super(message);
    this.name = "OllamaError";
    this.code = code;
  }
}

export type AnalyzeProgress = {
  current: number;
  total: number;
  message: string;
};

type ChatMessage = {
  role: "system" | "user";
  content: string;
};

type AnalyzeInput = {
  lyrics: LyricLine[];
  level: Level;
  songTitle: string;
  artist: string;
  songLanguage?: SongLanguage;
  onProgress?: (progress: AnalyzeProgress) => void;
  signal?: AbortSignal;
};

function ollamaUrl(): string {
  return (process.env.OLLAMA_URL ?? DEFAULT_URL).replace(/\/$/, "");
}

function primaryModel(): string {
  return process.env.OLLAMA_MODEL ?? DEFAULT_MODEL;
}

const ollamaChatResponseSchema = {
  parse(data: unknown): { content: string; error?: string } {
    if (!data || typeof data !== "object") {
      throw new OllamaError("invalid_json", "Ollama yanıtı JSON değil.");
    }
    const obj = data as Record<string, unknown>;
    if (typeof obj.error === "string" && obj.error.length > 0) {
      return { content: "", error: obj.error };
    }
    const message = obj.message;
    if (!message || typeof message !== "object") {
      throw new OllamaError("invalid_json", "Ollama yanıtında message alanı yok.");
    }
    const content = (message as Record<string, unknown>).content;
    if (typeof content !== "string") {
      throw new OllamaError("invalid_json", "Ollama yanıtında içerik yok.");
    }
    return { content };
  },
};

export async function isOllamaReachable(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetch(`${ollamaUrl()}/api/tags`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function isUnreachable(err: unknown): boolean {
  if (err instanceof OllamaError) {
    return err.code === "unreachable" || err.code === "timeout";
  }
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === "AbortError" ||
    msg.includes("fetch") ||
    msg.includes("econnrefused") ||
    msg.includes("network")
  );
}

function isModelMissing(err: unknown, httpStatus?: number): boolean {
  if (httpStatus === 404) return true;
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : typeof err === "string"
        ? err.toLowerCase()
        : "";
  return msg.includes("not found") || msg.includes("model") && msg.includes("not");
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const payload = (fenced?.[1] ?? trimmed).trim();
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    throw new OllamaError(
      "invalid_json",
      "Model geçerli JSON döndüremedi. Yanıt bozuk veya şema dışı.",
    );
  }
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordInLyrics(word: string, corpus: string): boolean {
  const w = normalizeText(word);
  if (w.length < 2) return false;
  return corpus.includes(w);
}

function uniqueOptions(options: string[]): boolean {
  const set = new Set(options.map((o) => o.trim().toLowerCase()));
  return set.size === options.length && options.length === 4;
}

function coerceLesson(lesson: LessonData, lyrics: LyricLine[]): LessonData {
  const corpus = normalizeText(lyrics.map((l) => l.text).join(" "));
  return {
    vocabulary: lesson.vocabulary.filter((v) => wordInLyrics(v.word, corpus)),
    grammar: lesson.grammar,
    quiz: lesson.quiz.filter((q) => uniqueOptions(q.options)),
  };
}

function formatLyricsForPrompt(lines: LyricLine[]): string {
  return lines.map((line, i) => `${i + 1}. ${line.text}`).join("\n");
}

function selectLyricLines(lyrics: LyricLine[]): LyricLine[] {
  const unique: LyricLine[] = [];
  const seen = new Set<string>();
  for (const line of lyrics) {
    const key = normalizeText(line.text);
    if (key.length < 2 || seen.has(key)) continue;
    seen.add(key);
    unique.push(line);
  }
  if (unique.length <= MAX_ANALYZE_LINES) return unique;
  const picked: LyricLine[] = [];
  const last = unique.length - 1;
  for (let i = 0; i < MAX_ANALYZE_LINES; i += 1) {
    const idx = Math.round((i * last) / (MAX_ANALYZE_LINES - 1));
    const line = unique[idx];
    if (line && picked[picked.length - 1] !== line) picked.push(line);
  }
  return picked;
}

const SYSTEM_PROMPT = "Türkçe konuşan öğrenci için dil öğretmenisin. Sadece JSON döndür.";

function buildUserPrompt(input: {
  songTitle: string;
  artist: string;
  level: Level;
  songLanguage: SongLanguage;
  lines: LyricLine[];
  extraError?: string;
}): string {
  const extra = input.extraError
    ? `\n\nÖnceki çıktı geçersiz. Hata: ${input.extraError}\nAynı hataları tekrarlama.`
    : "";
  const songLang = languageMeta(input.songLanguage).label;

  return `Şarkı: ${input.songTitle} — ${input.artist}
Dil: ${songLang} | Seviye: ${input.level} (${LEVEL_GUIDANCE[input.level]})
Sözleri ${songLang} analiz et. meaningTr, explanation, grammarPoint, question, options Türkçe.
word ve example ${songLang} kalsın. Sadece verilen satırlardaki kelimeler.
vocabulary 5, grammar 2, quiz 4. Her quiz sorusunda 4 farklı şık. correctIndex 0-3.
Alanlar: vocabulary {word, meaningTr, example, level}, grammar {line, explanation, grammarPoint}, quiz {question, options, correctIndex, explanation}.

Sözler:
${formatLyricsForPrompt(input.lines)}${extra}`;
}

type FormatMode = "schema" | "json" | "off";

type ChatSession = {
  model: string;
  formatMode: FormatMode;
};

function isStructuredOutputUnavailable(err: string, status: number): boolean {
  return status === 501 || /structured output/i.test(err);
}

function initialFormatMode(model: string): FormatMode {
  return /gemma/i.test(model) ? "json" : "schema";
}

function nextFormatMode(mode: FormatMode): FormatMode | null {
  if (mode === "schema") return "json";
  if (mode === "json") return "off";
  return null;
}

async function chatOnce(params: {
  session: ChatSession;
  messages: ChatMessage[];
  format: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<string> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  params.signal?.addEventListener("abort", onAbort);
  const timeoutMs = requestTimeoutMs();
  const timer =
    timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    for (let pass = 0; pass < 3; pass += 1) {
      const payload: Record<string, unknown> = {
        model: params.session.model,
        messages: params.messages,
        stream: false,
        keep_alive: "30m",
        options: {
          temperature: 0.15,
          num_ctx: 3072,
          num_predict: 1400,
        },
      };
      if (params.session.formatMode === "schema") {
        payload.format = params.format;
      } else if (params.session.formatMode === "json") {
        payload.format = "json";
      }

      const res = await fetch(`${ollamaUrl()}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let body: unknown;
      try {
        body = await res.json();
      } catch {
        if (isStructuredOutputUnavailable("", res.status)) {
          const next = nextFormatMode(params.session.formatMode);
          if (next) {
            params.session.formatMode = next;
            continue;
          }
        }
        throw new OllamaError("invalid_json", "Ollama yanıtı JSON değil.");
      }

      let parsed: { content: string; error?: string };
      try {
        parsed = ollamaChatResponseSchema.parse(body);
      } catch (err) {
        if (isStructuredOutputUnavailable("", res.status)) {
          const next = nextFormatMode(params.session.formatMode);
          if (next) {
            params.session.formatMode = next;
            continue;
          }
        }
        throw err;
      }
      if (parsed.error) {
        if (isStructuredOutputUnavailable(parsed.error, res.status)) {
          const next = nextFormatMode(params.session.formatMode);
          if (next) {
            params.session.formatMode = next;
            continue;
          }
        }
        if (res.status === 404 || isModelMissing(parsed.error, res.status)) {
          throw new OllamaError(
            "model",
            `Model yüklü değil (${params.session.model}). \`ollama pull ${params.session.model}\` çalıştırın.`,
          );
        }
        throw new OllamaError("validation", parsed.error);
      }

      if (!res.ok) {
        if (isStructuredOutputUnavailable("", res.status)) {
          const next = nextFormatMode(params.session.formatMode);
          if (next) {
            params.session.formatMode = next;
            continue;
          }
        }
        if (res.status === 404) {
          throw new OllamaError(
            "model",
            `Model yüklü değil (${params.session.model}). \`ollama pull ${params.session.model}\` çalıştırın.`,
          );
        }
        throw new OllamaError(
          "validation",
          `Ollama hata verdi (HTTP ${res.status}).`,
        );
      }

      return parsed.content;
    }

    throw new OllamaError(
      "validation",
      "Model yapılandırılmış JSON desteklemiyor. Ollama'yı güncelleyin veya format: json ile tekrar deneyin.",
    );
  } catch (err) {
    if (err instanceof OllamaError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      if (params.signal?.aborted) {
        throw new OllamaError("timeout", "Analiz iptal edildi.");
      }
      throw new OllamaError(
        "timeout",
        timeoutMs > 0
          ? `Analiz zaman aşımına uğradı (${Math.round(timeoutMs / 1000)} sn). OLLAMA_TIMEOUT_MS=0 ile sınırsız bekleyebilirsiniz.`
          : "Analiz iptal edildi.",
      );
    }
    if (isUnreachable(err)) {
      throw new OllamaError(
        "unreachable",
        "Ollama çalışıyor mu? `brew services start ollama`",
      );
    }
    throw new OllamaError(
      "unreachable",
      "Ollama çalışıyor mu? `brew services start ollama`",
    );
  } finally {
    if (timer) clearTimeout(timer);
    params.signal?.removeEventListener("abort", onAbort);
  }
}

async function completeJson(params: {
  session: ChatSession;
  userPrompt: string;
  lyrics: LyricLine[];
  signal?: AbortSignal;
}): Promise<LessonData> {
  let lastError = "";

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const prompt =
      attempt === 0
        ? params.userPrompt
        : `${params.userPrompt}\n\nÖnceki çıktı geçersiz. Hata: ${lastError}\nSadece geçerli JSON döndür.`;

    const content = await chatOnce({
      session: params.session,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      format: lessonDataJsonSchema,
      signal: params.signal,
    });

    try {
      const raw = sanitizeLessonJson(extractJson(content));
      const parsed = lessonDataSchema.safeParse(raw);
      if (!parsed.success) {
        lastError = formatZodError(parsed.error);
        continue;
      }

      const cleaned = coerceLesson(
        {
          vocabulary: parsed.data.vocabulary,
          grammar: parsed.data.grammar,
          quiz: parsed.data.quiz,
        },
        params.lyrics,
      );
      const ok = lessonDataSchema.safeParse(cleaned);
      if (ok.success) return ok.data;
      lastError = formatZodError(ok.error);
    } catch (err) {
      lastError = err instanceof Error ? err.message : "JSON bozuk.";
    }
  }

  throw new OllamaError(
    "validation",
    `Model çıktısı doğrulanamadı: ${lastError || "şema dışı JSON"}`,
  );
}

export async function analyzeLyrics(input: AnalyzeInput): Promise<LessonData> {
  const lyrics = input.lyrics.filter((l) => l.text.trim().length > 0);
  if (lyrics.length === 0) {
    throw new OllamaError("validation", "Analiz için söz satırı yok.");
  }

  const selected = selectLyricLines(lyrics);
  const model = primaryModel();
  const session: ChatSession = {
    model,
    formatMode: initialFormatMode(model),
  };

  const run = () =>
    completeJson({
      session,
      userPrompt: buildUserPrompt({
        songTitle: input.songTitle,
        artist: input.artist,
        level: input.level,
        songLanguage: input.songLanguage ?? "en",
        lines: selected,
      }),
      lyrics: selected,
      signal: input.signal,
    });

  input.onProgress?.({
    current: 1,
    total: 1,
    message: "Ders hazırlanıyor",
  });

  try {
    return await run();
  } catch (err) {
    if (err instanceof OllamaError && err.code === "model" && session.model !== FALLBACK_MODEL) {
      session.model = FALLBACK_MODEL;
      session.formatMode = initialFormatMode(FALLBACK_MODEL);
      return run();
    }
    throw err;
  }
}
