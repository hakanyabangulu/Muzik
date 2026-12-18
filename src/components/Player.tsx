"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, FileAudio, Music2, Pause, Play } from "lucide-react";
import {
  createYouTubePlayer,
  loadYouTubeAPI,
  YT_ENDED,
  YT_PAUSED,
  YT_PLAYING,
  type YTPlayerHandle,
} from "@/lib/youtube";
import type { LyricLine, Song } from "@/types";

type PlayerProps = {
  song: Song | null;
  lyrics: LyricLine[] | null;
  lyricsSynced?: boolean;
  onTimeUpdate: (time: number) => void;
  onLineSelect: (line: LyricLine) => void;
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function findActiveLineIndex(lyrics: LyricLine[], currentTime: number): number {
  let lo = 0;
  let hi = lyrics.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const line = lyrics[mid];
    if (line && line.time <= currentTime) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function hueFromId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

function isAudioFile(file: File): boolean {
  return file.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg)$/i.test(file.name);
}

export function Player({ song, lyrics, lyricsSynced = true, onTimeUpdate, onLineSelect }: PlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerHandle | null>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const songId = song?.id ?? "";
  const [trackedId, setTrackedId] = useState(songId);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(song?.duration ?? 0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [fileStatus, setFileStatus] = useState<"unknown" | "ok" | "missing">("unknown");
  const [localSrcById, setLocalSrcById] = useState<Record<string, string>>({});
  const [ytReady, setYtReady] = useState(false);

  const localSrc = song ? localSrcById[song.id] : undefined;
  const youtubeOnly = Boolean(song?.youtubeId) && (song?.source === "youtube" || !song?.file);
  const useLocal = Boolean(localSrc) || fileStatus === "ok";
  const useYouTube = Boolean(song?.youtubeId) && !useLocal && (fileStatus === "missing" || youtubeOnly);
  const audioSrc = localSrc ?? (fileStatus === "missing" ? undefined : song?.file);

  if (trackedId !== songId) {
    setTrackedId(songId);
    setPlaying(false);
    setCurrentTime(0);
    setAudioError(null);
    setDuration(song?.duration ?? 0);
    setFileStatus(youtubeOnly ? "missing" : "unknown");
    setYtReady(false);
  }

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
  }, [songId]);

  useEffect(() => {
    if (!song || localSrc) return;
    if (song.source === "youtube" || !song.file) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch(song.file, { method: "GET", headers: { Range: "bytes=0-1" } })
        .then((res) => {
          if (cancelled) return;
          if (res.ok || res.status === 206) {
            setFileStatus("ok");
            setAudioError(null);
          } else {
            setFileStatus("missing");
            if (!song.youtubeId) {
              setAudioError(
                `MP3 yok ve YouTube kimliği tanımlı değil. public/songs/${song.file.split("/").pop() ?? ""} ekleyin.`,
              );
            }
          }
        })
        .catch(() => {
          if (cancelled) return;
          setFileStatus("missing");
          if (!song.youtubeId) {
            setAudioError("Yerel MP3 bulunamadı.");
          }
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [song, localSrc]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !useLocal) return;

    const handleTime = () => {
      setCurrentTime(audio.currentTime);
      onTimeUpdate(audio.currentTime);
    };
    const handleMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const handleEnded = () => setPlaying(false);
    const handleError = () => {
      setPlaying(false);
      setFileStatus("missing");
    };

    audio.addEventListener("timeupdate", handleTime);
    audio.addEventListener("loadedmetadata", handleMeta);
    audio.addEventListener("ended", handleEnded);
    audio.addEventListener("error", handleError);
    return () => {
      audio.removeEventListener("timeupdate", handleTime);
      audio.removeEventListener("loadedmetadata", handleMeta);
      audio.removeEventListener("ended", handleEnded);
      audio.removeEventListener("error", handleError);
    };
  }, [audioSrc, onTimeUpdate, useLocal]);

  useEffect(() => {
    const videoId = song?.youtubeId;
    if (!useYouTube || !song || !videoId) {
      ytPlayerRef.current?.destroy();
      ytPlayerRef.current = null;
      return;
    }

    let cancelled = false;
    const hostId = `yt-host-${song.id}`;

    void (async () => {
      try {
        await loadYouTubeAPI();
        if (cancelled) return;
        const host = document.getElementById(hostId);
        if (!host) {
          setAudioError("YouTube oynatıcı alanı oluşmadı. Sayfayı yenileyin.");
          return;
        }
        ytPlayerRef.current?.destroy();
        const player = createYouTubePlayer(host, videoId, {
          onReady: (p) => {
            if (cancelled) return;
            ytPlayerRef.current = p;
            setYtReady(true);
            const d = p.getDuration();
            if (d > 0) setDuration(d);
          },
          onStateChange: (state) => {
            if (state === YT_PLAYING) setPlaying(true);
            if (state === YT_PAUSED || state === YT_ENDED) setPlaying(false);
          },
          onError: () => {
            setYtReady(false);
            setAudioError("YouTube bu videoyu gömülü oynatmayı engelledi. MP3 seçin.");
          },
        });
        ytPlayerRef.current = player;
      } catch (err) {
        if (!cancelled) {
          setAudioError(err instanceof Error ? err.message : "YouTube yüklenemedi.");
        }
      }
    })();

    return () => {
      cancelled = true;
      ytPlayerRef.current?.destroy();
      ytPlayerRef.current = null;
    };
  }, [useYouTube, song]);

  useEffect(() => {
    if (!useYouTube || !playing) return;
    const id = window.setInterval(() => {
      const player = ytPlayerRef.current;
      if (!player) return;
      const t = player.getCurrentTime();
      setCurrentTime(t);
      onTimeUpdate(t);
      const d = player.getDuration();
      if (d > 0) setDuration(d);
    }, 120);
    return () => window.clearInterval(id);
  }, [useYouTube, playing, onTimeUpdate]);

  const activeIndex = useMemo(() => {
    if (!lyrics || lyrics.length === 0) return -1;
    return findActiveLineIndex(lyrics, currentTime);
  }, [lyrics, currentTime]);

  useEffect(() => {
    if (activeIndex < 0) return;
    rowRefs.current[activeIndex]?.scrollIntoView({ behavior: "smooth", block: "center" });
    const line = lyrics?.[activeIndex];
    if (line) onLineSelect(line);
  }, [activeIndex, lyrics, onLineSelect]);

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const hue = song ? hueFromId(song.id) : 32;

  function seekTo(time: number) {
    if (useYouTube) {
      ytPlayerRef.current?.seekTo(time, true);
      setCurrentTime(time);
      return;
    }
    const audio = audioRef.current;
    if (audio) audio.currentTime = time;
  }

  function seekFromClientX(clientX: number) {
    const el = barRef.current;
    if (!el || duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  }

  function attachLocalFile(file: File) {
    if (!song) return;
    if (!isAudioFile(file)) {
      setAudioError("Ses dosyası seçin (mp3, m4a, wav).");
      return;
    }
    const url = URL.createObjectURL(file);
    setLocalSrcById((prev) => {
      const old = prev[song.id];
      if (old) URL.revokeObjectURL(old);
      return { ...prev, [song.id]: url };
    });
    setFileStatus("ok");
    setAudioError(null);
    setPlaying(false);
    setCurrentTime(0);
    window.setTimeout(() => {
      void audioRef.current
        ?.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }, 0);
  }

  async function togglePlay() {
    if (!song) return;

    if (useYouTube) {
      const player = ytPlayerRef.current;
      if (!player || !ytReady) return;
      if (playing) player.pauseVideo();
      else player.playVideo();
      return;
    }

    const audio = audioRef.current;
    if (!audio || !useLocal) {
      fileInputRef.current?.click();
      return;
    }
    try {
      if (playing) {
        audio.pause();
        setPlaying(false);
      } else {
        await audio.play();
        setPlaying(true);
        setAudioError(null);
      }
    } catch (err) {
      setPlaying(false);
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setAudioError("Tarayıcı oynatmayı engelledi. Play düğmesine tekrar basın.");
        return;
      }
      setFileStatus("missing");
    }
  }

  function jumpToLine(line: LyricLine) {
    seekTo(line.time);
    onLineSelect(line);
  }

  if (!song) {
    return (
      <section className="flex h-full min-h-[22rem] flex-col items-center justify-center rounded-3xl border border-line/80 bg-panel/80 px-6 text-center">
        <Music2 className="mb-4 h-10 w-10 text-gold/80" />
        <p className="font-display text-2xl text-ink">Bir şarkı seç</p>
        <p className="mt-2 max-w-sm text-sm text-muted">
          Soldan seviye seç veya YouTube’da ara. Şarkı indirilmez; sözler karaoke gibi senkron akar.
        </p>
      </section>
    );
  }

  return (
    <section
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl border border-line/80 bg-panel/80"
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (file) attachLocalFile(file);
      }}
    >
      {useLocal ? <audio ref={audioRef} src={audioSrc} preload="metadata" /> : null}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/mpeg,audio/mp3,audio/mp4,audio/wav,audio/ogg,.mp3,.m4a,.wav,.ogg"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) attachLocalFile(file);
        }}
      />

      <div className="flex items-center gap-4 border-b border-line/70 px-5 py-4">
        <div
          className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl shadow-inner"
          style={{
            background: `linear-gradient(145deg, hsl(${hue} 70% 45%), hsl(${(hue + 40) % 360} 50% 18%))`,
          }}
        >
          <Music2 className="h-6 w-6 text-white/90" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-xl text-ink">{song.title}</h2>
          <p className="truncate text-sm text-muted">{song.artist}</p>
        </div>
        <span className="rounded-full border border-gold/30 bg-gold/10 px-3 py-1 text-xs font-medium text-gold">
          {song.level}
        </span>
      </div>

      {useYouTube ? (
        <div className="border-b border-line/70 px-4 pt-3">
          <div className="relative aspect-video max-h-48 w-full overflow-hidden rounded-xl bg-black">
            <div id={`yt-host-${song.id}`} className="h-full w-full" />
          </div>
          <p className="px-1 py-2 text-[11px] text-muted">
            Kaynak: YouTube (resmi oynatıcı). Tam MP3 indirilmez.
          </p>
        </div>
      ) : null}

      <div className="border-b border-line/70 px-5 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={playing ? "Duraklat" : "Oynat"}
            className="grid h-11 w-11 place-items-center rounded-full bg-gold text-gold-fg transition hover:brightness-110"
          >
            {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 translate-x-0.5" />}
          </button>
          <span className="w-10 text-right font-mono text-xs text-muted">{formatTime(currentTime)}</span>
          <div
            ref={barRef}
            role="slider"
            aria-label="İlerleme"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            className="h-2 flex-1 cursor-pointer rounded-full bg-line"
            onClick={(e) => seekFromClientX(e.clientX)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") seekTo(Math.min(duration, currentTime + 5));
              if (e.key === "ArrowLeft") seekTo(Math.max(0, currentTime - 5));
            }}
          >
            <div className="h-2 rounded-full bg-gold" style={{ width: `${progress * 100}%` }} />
          </div>
          <span className="w-10 font-mono text-xs text-muted">{formatTime(duration)}</span>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-gold/40 hover:text-gold"
          >
            <FileAudio className="h-3.5 w-3.5" />
            MP3
          </button>
        </div>
        {audioError ? (
          <p className="mt-3 flex items-start gap-2 text-sm text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {audioError}
          </p>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {lyrics === null ? (
          <div className="flex h-full items-center justify-center text-sm text-muted">
            Sözler yükleniyor…
          </div>
        ) : lyrics.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted">
            <AlertCircle className="h-5 w-5 text-gold" />
            Bu kayıtta söz yok. YouTube Topic veya az bilinen parçalarda LRCLIB/Musixmatch söz yüklemez. Bilinen bir şarkı dene.
          </div>
        ) : (
          <ul className="space-y-1">
            {!lyricsSynced ? (
              <li className="px-4 pb-2 text-[11px] text-muted">
                Sözler var, zaman damgası yok; karaoke yaklaşık akar. Analiz yine çalışır.
              </li>
            ) : null}
            {lyrics.map((line, i) => {
              const active = i === activeIndex;
              return (
                <li key={`${line.time}-${i}`}>
                  <button
                    type="button"
                    ref={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    onClick={() => jumpToLine(line)}
                    className={`w-full rounded-2xl border-l-2 px-4 py-2.5 text-left text-[15px] leading-relaxed transition ${
                      active
                        ? "border-teal bg-teal/10 text-ink"
                        : "border-transparent text-muted hover:bg-white/5 hover:text-ink"
                    }`}
                  >
                    <span className="mr-3 font-mono text-[10px] text-muted/80">
                      {formatTime(line.time)}
                    </span>
                    {line.text}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
