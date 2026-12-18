"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  Languages,
  ListChecks,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import {
  errorResponseSchema,
  lessonDataSchema,
  safeParseLessonData,
} from "@/lib/schemas";
import type { GrammarAnalysis, LessonData, Level, LyricLine, QuizQuestion, Song, SongLanguage } from "@/types";

type AnalysisPanelProps = {
  song: Song | null;
  lyrics: LyricLine[] | null;
  level: Level;
  songLanguage: SongLanguage;
  activeLine: LyricLine | null;
};

type Tab = "vocab" | "grammar" | "quiz";

type ProgressState = {
  current: number;
  total: number;
  message: string;
};

type AnswerState = {
  selected: number;
  isCorrect: boolean;
};

function cacheKey(songId: string, level: Level, songLanguage: SongLanguage): string {
  return `songlingo:${songId}:${level}:${songLanguage}`;
}

function relatedGrammar(item: GrammarAnalysis, line: LyricLine | null): boolean {
  if (!line) return false;
  const a = item.line.toLowerCase();
  const b = line.text.toLowerCase();
  if (a.includes(b) || b.includes(a)) return true;
  const words = b.split(/\s+/).filter((w) => w.length > 3);
  return words.filter((w) => a.includes(w)).length >= 2;
}

async function readSse(
  response: Response,
  onProgress: (progress: ProgressState) => void,
): Promise<LessonData> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("Analiz yanıtı okunamadı.");
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let result: LessonData | null = null;
  let streamError: string | null = null;

  const consume = (block: string) => {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n");
    let data: unknown;
    try {
      data = JSON.parse(raw) as unknown;
    } catch {
      throw new Error("Analiz akışı bozuk JSON içeriyor.");
    }

    if (event === "progress" && data && typeof data === "object") {
      const p = data as Record<string, unknown>;
      if (
        typeof p.current === "number" &&
        typeof p.total === "number" &&
        typeof p.message === "string"
      ) {
        onProgress({ current: p.current, total: p.total, message: p.message });
      }
    } else if (event === "done") {
      const parsed = safeParseLessonData(data);
      if (!parsed.success) {
        throw new Error("Analiz sonucu şemaya uymuyor. Tekrar deneyin.");
      }
      result = parsed.data;
    } else if (event === "error") {
      const parsed = errorResponseSchema.safeParse(data);
      const fallback =
        data && typeof data === "object" && "message" in data
          ? String((data as { message: unknown }).message)
          : null;
      streamError = parsed.success ? parsed.data.error : fallback ?? "Analiz başarısız oldu.";
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      if (part.trim()) consume(part);
    }
  }
  if (buffer.trim()) consume(buffer);

  if (streamError) throw new Error(streamError);
  if (!result) throw new Error("Analiz tamamlanamadı. Model yanıt vermedi.");
  return result;
}

function FlipCard({
  word,
  meaningTr,
  example,
  level,
  flipped,
  onToggle,
}: {
  word: string;
  meaningTr: string;
  example: string;
  level: Level;
  flipped: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="h-40 w-full [perspective:1000px]"
      aria-pressed={flipped}
    >
      <div
        className={`relative h-full w-full transition-transform duration-500 [transform-style:preserve-3d] ${
          flipped ? "[transform:rotateY(180deg)]" : ""
        }`}
      >
        <div className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl border border-line bg-zinc-900/80 px-4 [backface-visibility:hidden]">
          <span className="mb-2 rounded-full bg-gold/15 px-2 py-0.5 text-[10px] uppercase tracking-wide text-gold">
            {level}
          </span>
          <span className="font-display text-2xl text-ink">{word}</span>
          <span className="mt-2 text-xs text-muted">çevirmek için dokun</span>
        </div>
        <div className="absolute inset-0 flex flex-col justify-center rounded-2xl border border-gold/30 bg-gold/10 px-4 text-left [transform:rotateY(180deg)] [backface-visibility:hidden]">
          <p className="text-lg font-medium text-gold">{meaningTr}</p>
          <p className="mt-2 text-sm leading-relaxed text-ink/90">{example}</p>
        </div>
      </div>
    </button>
  );
}

function QuizView({
  questions,
  answers,
  onAnswer,
  onRetry,
}: {
  questions: QuizQuestion[];
  answers: Record<number, AnswerState>;
  onAnswer: (index: number, selected: number) => void;
  onRetry: () => void;
}) {
  const answered = Object.keys(answers).length;
  const score = Object.values(answers).filter((a) => a.isCorrect).length;
  const done = answered === questions.length && questions.length > 0;

  return (
    <div className="space-y-4">
      {questions.map((q, qi) => {
        const answer = answers[qi];
        return (
          <div key={q.question} className="rounded-2xl border border-line bg-zinc-950/40 p-4">
            <p className="text-sm font-medium text-ink">
              {qi + 1}. {q.question}
            </p>
            <div className="mt-3 grid gap-2">
              {q.options.map((opt, oi) => {
                const selected = answer?.selected === oi;
                const reveal = Boolean(answer);
                const correct = oi === q.correctIndex;
                let style = "border-line text-muted hover:border-gold/40 hover:text-ink";
                if (reveal && correct) style = "border-emerald-400/50 bg-emerald-400/10 text-emerald-200";
                else if (reveal && selected && !correct) {
                  style = "border-rose-400/50 bg-rose-400/10 text-rose-200";
                }
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={Boolean(answer)}
                    onClick={() => onAnswer(qi, oi)}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition ${style}`}
                  >
                    {reveal && correct ? <Check className="h-4 w-4" /> : null}
                    {reveal && selected && !correct ? <X className="h-4 w-4" /> : null}
                    {opt}
                  </button>
                );
              })}
            </div>
            {answer ? <p className="mt-3 text-xs leading-relaxed text-muted">{q.explanation}</p> : null}
          </div>
        );
      })}
      <div className="flex items-center justify-between rounded-2xl border border-line px-4 py-3">
        <p className="text-sm text-ink">
          Skor: <span className="text-gold">{score}</span> / {questions.length}
          {done ? (score === questions.length ? " · harika" : "") : ""}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-gold"
        >
          <RotateCcw className="h-4 w-4" />
          Tekrar dene
        </button>
      </div>
    </div>
  );
}

export function AnalysisPanel({ song, lyrics, level, songLanguage, activeLine }: AnalysisPanelProps) {
  const identity = song ? `${song.id}:${level}:${songLanguage}` : "";
  const [activeIdentity, setActiveIdentity] = useState(identity);
  const [tab, setTab] = useState<Tab>("vocab");
  const [lesson, setLesson] = useState<LessonData | null>(null);
  const [cacheReady, setCacheReady] = useState(!song);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState<ReadonlySet<number>>(new Set());
  const [answers, setAnswers] = useState<Record<number, AnswerState>>({});

  if (identity !== activeIdentity) {
    setActiveIdentity(identity);
    setLesson(null);
    setCacheReady(!identity);
    setLoading(false);
    setProgress(null);
    setError(null);
    setFlipped(new Set());
    setAnswers({});
  }

  useEffect(() => {
    if (!song) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        const raw = localStorage.getItem(cacheKey(song.id, level, songLanguage));
        if (!raw) {
          setLesson(null);
          setCacheReady(true);
          return;
        }
        const parsed = safeParseLessonData(JSON.parse(raw) as unknown);
        if (parsed.success) {
          setLesson(parsed.data);
        } else {
          localStorage.removeItem(cacheKey(song.id, level, songLanguage));
          setLesson(null);
        }
      } catch {
        setLesson(null);
      } finally {
        if (!cancelled) setCacheReady(true);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [song, level, songLanguage]);

  const grammarSorted = useMemo(() => {
    if (!lesson) return [];
    return [...lesson.grammar].sort((a, b) => {
      const ra = relatedGrammar(a, activeLine) ? 0 : 1;
      const rb = relatedGrammar(b, activeLine) ? 0 : 1;
      return ra - rb;
    });
  }, [lesson, activeLine]);

  async function runAnalysis(force: boolean) {
    if (!song || !lyrics || lyrics.length === 0) return;
    if (!force && lesson) return;

    setLoading(true);
    setError(null);
    setProgress({ current: 0, total: 1, message: "Analiz başlıyor…" });

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lyrics,
          level,
          songTitle: song.title,
          artist: song.artist,
          songLanguage,
        }),
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        if (contentType.includes("application/json")) {
          const data: unknown = await res.json();
          const parsed = errorResponseSchema.safeParse(data);
          throw new Error(parsed.success ? parsed.data.error : "Analiz isteği başarısız.");
        }
        throw new Error("Analiz isteği başarısız.");
      }

      const data = await readSse(res, setProgress);
      const validated = lessonDataSchema.parse(data);
      setLesson(validated);
      setFlipped(new Set());
      setAnswers({});
      localStorage.setItem(cacheKey(song.id, level, songLanguage), JSON.stringify(validated));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analiz başarısız oldu.");
    } finally {
      setLoading(false);
      setProgress(null);
    }
  }

  function answerQuestion(index: number, selected: number) {
    const q = lesson?.quiz[index];
    if (!q || answers[index]) return;
    setAnswers((prev) => ({
      ...prev,
      [index]: { selected, isCorrect: selected === q.correctIndex },
    }));
  }

  if (!song) {
    return (
      <section className="flex h-full min-h-[22rem] flex-col items-center justify-center rounded-3xl border border-line/80 bg-panel/80 px-6 text-center">
        <Sparkles className="mb-3 h-8 w-8 text-gold" />
        <p className="text-sm text-muted">Kelime, gramer ve quiz için bir şarkı seç.</p>
      </section>
    );
  }

  const canAnalyze = Boolean(lyrics && lyrics.length > 0) && !loading;
  const tabs: { id: Tab; label: string; icon: typeof BookOpen }[] = [
    { id: "vocab", label: "Kelimeler", icon: Languages },
    { id: "grammar", label: "Gramer", icon: BookOpen },
    { id: "quiz", label: "Quiz", icon: ListChecks },
  ];

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl border border-line/80 bg-panel/80">
      <div className="border-b border-line/70 px-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-display text-lg text-ink">Ders</p>
            <p className="text-xs text-muted">
              {song.title} · {level}
            </p>
          </div>
          <button
            type="button"
            disabled={!canAnalyze}
            onClick={() => void runAnalysis(Boolean(lesson))}
            className="inline-flex items-center gap-2 rounded-full bg-gold px-3 py-1.5 text-xs font-medium text-gold-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {lesson ? "Yeniden analiz et" : "Analiz Et"}
          </button>
        </div>
        {loading && progress ? (
          <p className="mt-3 text-xs text-gold">{progress.message}</p>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-1 border-b border-line/70 p-2">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-medium ${
                active ? "bg-white/10 text-gold" : "text-muted hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {!cacheReady ? (
          <p className="text-sm text-muted">Kayıtlı ders kontrol ediliyor…</p>
        ) : error ? (
          <div className="flex items-start gap-2 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </div>
        ) : loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <LoaderCircle className="h-8 w-8 animate-spin text-gold" />
            <p className="text-sm text-muted">Yerel model çalışıyor…</p>
          </div>
        ) : !lesson ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <BookOpen className="h-8 w-8 text-muted" />
            <p className="text-sm text-muted">
              {lyrics && lyrics.length > 0
                ? "Bu şarkı için analiz henüz yok. Analiz Et’e bas."
                : "Önce senkron sözler yüklenmeli."}
            </p>
          </div>
        ) : tab === "vocab" ? (
          <div className="grid grid-cols-1 gap-3">
            {lesson.vocabulary.map((card, i) => (
              <FlipCard
                key={`${card.word}-${i}`}
                {...card}
                flipped={flipped.has(i)}
                onToggle={() => {
                  setFlipped((prev) => {
                    const next = new Set(prev);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    return next;
                  });
                }}
              />
            ))}
          </div>
        ) : tab === "grammar" ? (
          <div className="space-y-3">
            {grammarSorted.map((item) => {
              const hot = relatedGrammar(item, activeLine);
              return (
                <article
                  key={`${item.grammarPoint}-${item.line}`}
                  className={`rounded-2xl border p-4 ${
                    hot ? "border-teal/50 bg-teal/10" : "border-line bg-zinc-950/40"
                  }`}
                >
                  <p className="text-xs uppercase tracking-wide text-gold">{item.grammarPoint}</p>
                  <p className="mt-1 font-display text-base text-ink">{item.line}</p>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{item.explanation}</p>
                </article>
              );
            })}
          </div>
        ) : (
          <QuizView
            questions={lesson.quiz}
            answers={answers}
            onAnswer={answerQuestion}
            onRetry={() => setAnswers({})}
          />
        )}
      </div>
    </section>
  );
}
