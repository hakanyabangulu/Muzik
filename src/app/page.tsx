"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle, Music2, Search } from "lucide-react";
import { AnalysisPanel } from "@/components/AnalysisPanel";
import { LanguageSelect } from "@/components/LanguageSelect";
import { Player } from "@/components/Player";
import {
  errorResponseSchema,
  lyricsResponseSchema,
  songCatalogSchema,
  youtubeSearchResponseSchema,
} from "@/lib/schemas";
import { filterMeta, type LanguageFilter } from "@/lib/language";
import { LEVELS, type Level, type LyricLine, type Song } from "@/types";
import songsJson from "@/data/songs.json";

const SONGS = songCatalogSchema.parse(songsJson);
type LevelFilter = Level | "all";

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function sameTrack(a: Song, b: Song): boolean {
  if (a.youtubeId && b.youtubeId && a.youtubeId === b.youtubeId) return true;
  return (
    a.title.toLowerCase() === b.title.toLowerCase() &&
    a.artist.toLowerCase() === b.artist.toLowerCase()
  );
}

function matchesQuery(item: Song, q: string): boolean {
  if (!q) return true;
  return item.title.toLowerCase().includes(q) || item.artist.toLowerCase().includes(q);
}

export default function Home() {
  const [songLang, setSongLang] = useState<LanguageFilter>("all");
  const [level, setLevel] = useState<Level>("A1");
  const [searchFilter, setSearchFilter] = useState<LevelFilter>("all");
  const [searchMode, setSearchMode] = useState(false);
  const [query, setQuery] = useState("");
  const [song, setSong] = useState<Song | null>(null);
  const [lyrics, setLyrics] = useState<LyricLine[] | null>(null);
  const [lyricsError, setLyricsError] = useState<string | null>(null);
  const [lyricsSynced, setLyricsSynced] = useState(true);
  const [activeLine, setActiveLine] = useState<LyricLine | null>(null);
  const [ytResults, setYtResults] = useState<Song[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const searching = q.length >= 2;
  if (searchMode !== searching) {
    setSearchMode(searching);
    if (searching) setSearchFilter("all");
  }
  const levelFilter: LevelFilter = searching ? searchFilter : level;

  useEffect(() => {
    if (!searching) return;

    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      setYtLoading(true);
      setYtError(null);
      void (async () => {
        try {
          const res = await fetch(
            `/api/youtube/search?q=${encodeURIComponent(query.trim())}&lang=${songLang}`,
            { signal: ac.signal },
          );
          const data: unknown = await res.json();
          if (ac.signal.aborted) return;
          if (!res.ok) {
            const parsed = errorResponseSchema.safeParse(data);
            setYtResults([]);
            setYtError(parsed.success ? parsed.data.error : "YouTube araması başarısız.");
            return;
          }
          const parsed = youtubeSearchResponseSchema.safeParse(data);
          if (!parsed.success) {
            setYtResults([]);
            setYtError("Arama yanıtı bozuk JSON.");
            return;
          }
          setYtResults(parsed.data.results);
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") return;
          setYtResults([]);
          setYtError("YouTube araması başarısız. Ağ hatası.");
        } finally {
          if (!ac.signal.aborted) setYtLoading(false);
        }
      })();
    }, 400);

    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [query, searching, songLang]);

  const merged = useMemo(() => {
    const local = SONGS.filter((item) => {
      if (songLang !== "all" && (item.language ?? "en") !== songLang) return false;
      return matchesQuery(item, q);
    });
    if (!searching) return local;
    const extra = ytResults.filter((item) => !local.some((row) => sameTrack(row, item)));
    return [...local, ...extra];
  }, [q, searching, ytResults, songLang]);

  const visible = useMemo(() => {
    return merged.filter((item) => levelFilter === "all" || item.level === levelFilter);
  }, [merged, levelFilter]);

  const grouped = useMemo(() => {
    return LEVELS.map((item) => ({
      level: item,
      songs: visible.filter((songItem) => songItem.level === item),
    })).filter((group) => group.songs.length > 0);
  }, [visible]);

  const counts = useMemo(() => {
    const next = { A1: 0, A2: 0, B1: 0, B2: 0, C1: 0 };
    for (const item of merged) next[item.level] += 1;
    return next;
  }, [merged]);

  function selectLevel(next: Level) {
    setLevel(next);
    setSearchFilter(next);
    if (!searching && song && song.level !== next) {
      setSong(null);
      setLyrics(null);
      setLyricsError(null);
      setLyricsSynced(true);
      setActiveLine(null);
    }
  }

  function selectAll() {
    setSearchFilter("all");
  }

  function selectSongLang(next: LanguageFilter) {
    if (next === songLang) return;
    setSongLang(next);
    setYtResults([]);
    setYtError(null);
    setSong(null);
    setLyrics(null);
    setLyricsError(null);
    setLyricsSynced(true);
    setActiveLine(null);
  }

  function selectSong(next: Song) {
    if (song?.id === next.id) return;
    setSong(next);
    setLevel(next.level);
    setLyrics(null);
    setLyricsError(null);
    setLyricsSynced(true);
    setActiveLine(null);
  }

  useEffect(() => {
    if (!song) return;

    let cancelled = false;
    const params = new URLSearchParams({
      title: song.title,
      artist: song.artist,
      duration: String(song.duration),
    });
    if (song.youtubeId) params.set("youtubeId", song.youtubeId);

    void (async () => {
      try {
        const res = await fetch(`/api/lyrics?${params.toString()}`);
        const data: unknown = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          const parsed = errorResponseSchema.safeParse(data);
          setLyrics([]);
          setLyricsSynced(true);
          setLyricsError(parsed.success ? parsed.data.error : "Sözler alınamadı.");
          return;
        }
        const parsed = lyricsResponseSchema.safeParse(data);
        if (!parsed.success) {
          setLyrics([]);
          setLyricsSynced(true);
          setLyricsError("Söz yanıtı bozuk JSON.");
          return;
        }
        setLyrics(parsed.data.lyrics);
        setLyricsSynced(parsed.data.synced !== false);
        setLyricsError(null);
      } catch {
        if (!cancelled) {
          setLyrics([]);
          setLyricsSynced(true);
          setLyricsError("Sözler alınamadı. Ağ hatası veya söz kaynağı erişilemiyor.");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [song]);

  const handleTimeUpdate = useCallback(() => {}, []);

  const handleLineSelect = useCallback((line: LyricLine) => {
    setActiveLine(line);
  }, []);

  function renderSongButton(item: Song) {
    const selected = song?.id === item.id;
    const fromYt = item.source === "youtube";
    return (
      <button
        type="button"
        onClick={() => selectSong(item)}
        className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-3 text-left transition ${
          selected ? "border-gold/50 bg-gold/10" : "border-line hover:border-gold/30"
        }`}
      >
        {item.thumbnail ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={item.thumbnail}
            alt=""
            className="h-11 w-11 shrink-0 rounded-xl object-cover"
          />
        ) : (
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gold/15 text-gold">
            <Music2 className="h-4 w-4" />
          </div>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-ink">{item.title}</span>
            {fromYt ? (
              <span className="shrink-0 rounded bg-line px-1 py-px text-[9px] uppercase tracking-wide text-muted">
                YT
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
            <span className="truncate">{item.artist}</span>
            {item.duration ? <span className="shrink-0">{formatTime(item.duration)}</span> : null}
          </span>
        </span>
        {levelFilter === "all" ? (
          <span className="shrink-0 rounded-full border border-gold/30 bg-gold/10 px-2 py-0.5 text-[10px] font-medium text-gold">
            {item.level}
          </span>
        ) : null}
      </button>
    );
  }

  const emptyMessage = searching
    ? ytLoading
      ? "YouTube’da aranıyor…"
      : ytError ??
        `${filterMeta(songLang).label} sonuç yok. Başka seviye / Tümü, veya bu dilde başlık dene.`
    : "Bu seviyede şarkı yok. YouTube’da arayın veya `src/data/songs.json` dosyasına ekleyin.";

  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-gold text-gold-fg">
            <Music2 className="h-4 w-4" />
          </div>
          <h1 className="font-display text-[1.65rem] italic leading-none tracking-tight text-ink">
            SongLingo
          </h1>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 px-3 pb-4 lg:grid-cols-[18rem_minmax(0,1fr)_22rem] lg:overflow-hidden lg:px-4">
        <aside className="flex min-h-0 flex-col overflow-visible rounded-3xl border border-line/80 bg-panel/80 p-4">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">Dil</p>
          <LanguageSelect value={songLang} onChange={selectSongLang} />

          <p className="mt-5 text-xs uppercase tracking-[0.2em] text-muted">Seviye</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {LEVELS.map((item) => {
              const active = item === levelFilter;
              const count = counts[item];
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => selectLevel(item)}
                  className={`rounded-full px-3 py-1.5 text-sm ${
                    active ? "bg-gold text-gold-fg" : "border border-line text-muted hover:text-ink"
                  }`}
                >
                  {item}
                  {searching || count > 0 ? (
                    <span className={`ml-1.5 text-[10px] ${active ? "text-gold-fg/70" : "text-muted"}`}>
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
            {searching ? (
              <button
                type="button"
                onClick={selectAll}
                className={`rounded-full px-3 py-1.5 text-sm ${
                  levelFilter === "all"
                    ? "bg-gold text-gold-fg"
                    : "border border-line text-muted hover:text-ink"
                }`}
              >
                Tümü
              </button>
            ) : null}
          </div>

          <label className="relative mt-5 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`${filterMeta(songLang).label} şarkı veya sanatçı ara`}
              className="w-full rounded-2xl border border-line bg-zinc-950/50 py-2.5 pl-10 pr-3 text-sm text-ink outline-none placeholder:text-muted focus:border-gold/50"
            />
          </label>
          <p className="mt-2 text-[11px] text-muted">
            {searching
              ? `Şarkı: ${filterMeta(songLang).label} · çeviri: Türkçe`
              : "Şarkı dili seç · çeviri her zaman Türkçe"}
          </p>

          {ytError && searching ? (
            <p className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
              {ytError}
            </p>
          ) : null}

          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {ytLoading && searching && ytResults.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-line px-3 py-8 text-sm text-muted">
                <LoaderCircle className="h-4 w-4 animate-spin" />
                YouTube’da aranıyor…
              </div>
            ) : visible.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted">
                {emptyMessage}
              </div>
            ) : levelFilter === "all" ? (
              <div className="space-y-4">
                {grouped.map((group) => (
                  <section key={group.level}>
                    <p className="mb-2 text-[11px] uppercase tracking-[0.18em] text-muted">
                      {group.level}
                    </p>
                    <ul className="space-y-2">
                      {group.songs.map((item) => (
                        <li key={item.id}>{renderSongButton(item)}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <ul className="space-y-2">
                {visible.map((item) => (
                  <li key={item.id}>{renderSongButton(item)}</li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <main className="flex min-h-[28rem] flex-col lg:min-h-0 lg:overflow-hidden">
          {lyricsError ? (
            <p className="mb-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
              {lyricsError}
            </p>
          ) : null}
          <Player
            song={song}
            lyrics={lyrics}
            lyricsSynced={lyricsSynced}
            onTimeUpdate={handleTimeUpdate}
            onLineSelect={handleLineSelect}
          />
        </main>

        <div className="min-h-[28rem] lg:min-h-0 lg:overflow-hidden">
          <AnalysisPanel
            song={song}
            lyrics={lyrics}
            level={level}
            songLanguage={songLang === "all" ? (song?.language ?? "en") : songLang}
            activeLine={activeLine}
          />
        </div>
      </div>
    </div>
  );
}
