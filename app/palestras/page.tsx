"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import Image from "next/image";
import palestrasData from "@/data/palestras.json";
import { APP_USERS, UserId } from "@/lib/users";
import { NavTabs } from "@/components/NavTabs";
import { db } from "@/firebase";
import {
  doc,
  onSnapshot,
  setDoc,
  getDoc,
  updateDoc,
  FieldPath,
} from "firebase/firestore";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  CheckCircle2,
  Headphones,
  AlertCircle,
  RefreshCw,
  Layers,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

type LecturePart = {
  id: string;
  title: string;
  audioUrl: string;
  durationSeconds?: number;
};

type LectureSeries = {
  id: string;
  title: string;
  category: string;
  imageUrl?: string;
  parts: LecturePart[];
};

type LectureProgress = {
  currentTime: number;
  duration: number;
  completed?: boolean;
  updatedAt?: number;
};

type AllUsersAudioProgress = Partial<
  Record<UserId, Record<string, LectureProgress>>
>;

const STORAGE_PROGRESS_KEY = "palestras_audio_progress_v1";
const STORAGE_USER_KEY = "palestras_selected_user_v1";
const PLAYBACK_RATES = [1, 1.25, 1.5, 2];

function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "00:00";
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");

  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function formatMinutesLabel(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "";
  if (totalSeconds < 60) return `${Math.round(totalSeconds)} seg`;
  return `${Math.round(totalSeconds / 60)} min`;
}

function CategoryCarouselRow({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const timer = setTimeout(updateScrollState, 50);
    window.addEventListener("resize", updateScrollState);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [updateScrollState, count]);

  const scrollByAmount = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(220, Math.round(el.clientWidth * 0.75));
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  };

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm sm:text-base font-bold text-neutral-800 flex items-center gap-2 tracking-tight">
          <span>{title}</span>
          <span className="text-[11px] font-semibold text-neutral-500 bg-neutral-200/70 px-2 py-0.5 rounded-full">
            {count}
          </span>
        </h2>

        {(canScrollLeft || canScrollRight) && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => scrollByAmount(-1)}
              disabled={!canScrollLeft}
              aria-label={`Anterior em ${title}`}
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full border flex items-center justify-center transition-colors ${
                canScrollLeft
                  ? "bg-white border-neutral-200 text-neutral-800 hover:bg-neutral-100 shadow-xs cursor-pointer"
                  : "bg-neutral-100 border-neutral-200/60 text-neutral-300 cursor-default"
              }`}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => scrollByAmount(1)}
              disabled={!canScrollRight}
              aria-label={`Próximo em ${title}`}
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full border flex items-center justify-center transition-colors ${
                canScrollRight
                  ? "bg-white border-neutral-200 text-neutral-800 hover:bg-neutral-100 shadow-xs cursor-pointer"
                  : "bg-neutral-100 border-neutral-200/60 text-neutral-300 cursor-default"
              }`}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      <div className="relative -mx-4 sm:mx-0">
        {canScrollLeft && (
          <div className="hidden sm:flex absolute left-0 top-0 bottom-2 z-10 items-center pl-1 pr-4 bg-gradient-to-r from-neutral-50/95 via-neutral-50/60 to-transparent pointer-events-none">
            <button
              type="button"
              onClick={() => scrollByAmount(-1)}
              aria-label={`Rolar ${title} para a esquerda`}
              className="pointer-events-auto w-9 h-9 rounded-full bg-white/95 border border-neutral-200 shadow-md flex items-center justify-center text-neutral-800 hover:bg-white cursor-pointer"
            >
              <ChevronLeft size={18} />
            </button>
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={updateScrollState}
          className="flex items-stretch gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory scroll-pl-4 sm:scroll-pl-0 px-4 sm:px-0 pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {children}
        </div>

        {canScrollRight && (
          <div className="hidden sm:flex absolute right-0 top-0 bottom-2 z-10 items-center pr-1 pl-4 bg-gradient-to-l from-neutral-50/95 via-neutral-50/60 to-transparent pointer-events-none">
            <button
              type="button"
              onClick={() => scrollByAmount(1)}
              aria-label={`Rolar ${title} para a direita`}
              className="pointer-events-auto w-9 h-9 rounded-full bg-white/95 border border-neutral-200 shadow-md flex items-center justify-center text-neutral-800 hover:bg-white cursor-pointer"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export default function PalestrasPage() {
  const seriesList = palestrasData as LectureSeries[];

  const [selectedUser, setSelectedUser] = useState<UserId>("blue");
  const [selectedPartBySeries, setSelectedPartBySeries] = useState<
    Record<string, string>
  >({});
  const [allProgress, setAllProgress] = useState<AllUsersAudioProgress>({});
  const [hydrated, setHydrated] = useState(false);

  // Audio player states
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activePartId, setActivePartId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [liveTime, setLiveTime] = useState(0);
  const [liveDuration, setLiveDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [audioErrorId, setAudioErrorId] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Refs for async audio metadata / throttling
  const pendingSeekRef = useRef<number | null>(null);
  const shouldAutoPlayRef = useRef<boolean>(false);

  const currentUserObj =
    APP_USERS.find((u) => u.id === selectedUser) || APP_USERS[0];
  const userProgress = useMemo(
    () => allProgress[selectedUser] || {},
    [allProgress, selectedUser],
  );

  // Flatten parts lookup for active player
  const partLookup = useMemo(() => {
    const map = new Map<
      string,
      { series: LectureSeries; part: LecturePart }
    >();
    for (const s of seriesList) {
      for (const p of s.parts) {
        map.set(p.id, { series: s, part: p });
      }
    }
    return map;
  }, [seriesList]);

  const categorizedSeries = useMemo(() => {
    const groups: { category: string; items: LectureSeries[] }[] = [];
    for (const s of seriesList) {
      let group = groups.find((g) => g.category === s.category);
      if (!group) {
        group = { category: s.category, items: [] };
        groups.push(group);
      }
      group.items.push(s);
    }
    return groups;
  }, [seriesList]);

  const totalPartsCount = useMemo(
    () => seriesList.reduce((acc, s) => acc + s.parts.length, 0),
    [seriesList],
  );

  const completedPartsCount = useMemo(() => {
    let count = 0;
    for (const s of seriesList) {
      for (const p of s.parts) {
        if (userProgress[p.id]?.completed) count++;
      }
    }
    return count;
  }, [seriesList, userProgress]);

  const { overallListenedSeconds, overallTotalSeconds } = useMemo(() => {
    let listened = 0;
    let total = 0;
    for (const s of seriesList) {
      for (const p of s.parts) {
        const isCurr = activePartId === p.id;
        const saved = userProgress[p.id];
        const dur = isCurr
          ? liveDuration || saved?.duration || p.durationSeconds || 0
          : saved?.duration || p.durationSeconds || 0;
        const time = saved?.completed
          ? dur
          : isCurr
            ? liveTime
            : saved?.currentTime || 0;
        total += dur;
        listened += Math.min(time, dur);
      }
    }
    return { overallListenedSeconds: listened, overallTotalSeconds: total };
  }, [seriesList, userProgress, activePartId, liveTime, liveDuration]);

  const overallPercentage =
    overallTotalSeconds > 0
      ? Math.min(100, (overallListenedSeconds / overallTotalSeconds) * 100)
      : 0;

  // Load saved user & local progress on mount
  useEffect(() => {
    try {
      const savedUser = localStorage.getItem(STORAGE_USER_KEY) as UserId | null;
      if (savedUser && APP_USERS.some((u) => u.id === savedUser)) {
        setSelectedUser(savedUser);
      }

      const rawProgress = localStorage.getItem(STORAGE_PROGRESS_KEY);
      if (rawProgress) {
        const parsed = JSON.parse(rawProgress) as AllUsersAudioProgress;
        setAllProgress(parsed);
      }
    } catch (err) {
      console.warn("Erro ao carregar progresso local:", err);
    } finally {
      setHydrated(true);
    }
  }, []);

  // Sync with Firestore
  useEffect(() => {
    if (!db) return;

    const docRef = doc(db, "progress", "audio");

    const unsubscribe = onSnapshot(
      docRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data?.lectures) {
            setAllProgress((prev) => {
              const merged: AllUsersAudioProgress = { ...prev };
              for (const user of APP_USERS) {
                const remoteUserMap = data.lectures[user.id] || {};
                const localUserMap = prev[user.id] || {};
                const mergedUserMap: Record<string, LectureProgress> = {
                  ...localUserMap,
                };
                for (const [lecId, remoteEntry] of Object.entries(
                  remoteUserMap,
                )) {
                  const r = remoteEntry as LectureProgress;
                  const l = localUserMap[lecId];
                  if (!l || (r.updatedAt || 0) >= (l.updatedAt || 0)) {
                    mergedUserMap[lecId] = r;
                  }
                }
                merged[user.id] = mergedUserMap;
              }
              try {
                localStorage.setItem(
                  STORAGE_PROGRESS_KEY,
                  JSON.stringify(merged),
                );
              } catch {
                // ignore
              }
              return merged;
            });
          }
        }
      },
      (error) => {
        console.error("Erro no listener de palestras:", error);
      },
    );

    getDoc(docRef)
      .then((snapshot) => {
        if (!snapshot.exists()) {
          setDoc(docRef, { lectures: {} });
        }
      })
      .catch(() => {
        // Offline, ignore
      });

    return () => unsubscribe();
  }, []);

  const persistProgress = useCallback(
    async (
      userId: UserId,
      partId: string,
      currentTime: number,
      duration: number,
      forceCompleted?: boolean,
    ) => {
      const safeDuration =
        Number.isFinite(duration) && duration > 0 ? duration : 0;
      const safeTime = Math.max(
        0,
        safeDuration > 0 ? Math.min(currentTime, safeDuration) : currentTime,
      );
      const isNearEnd = safeDuration > 0 && safeTime >= safeDuration - 10;
      const completed =
        forceCompleted !== undefined ? forceCompleted : isNearEnd || false;

      const entry: LectureProgress = {
        currentTime: safeTime,
        duration: safeDuration,
        completed,
        updatedAt: Date.now(),
      };

      setAllProgress((prev) => {
        const next: AllUsersAudioProgress = {
          ...prev,
          [userId]: {
            ...(prev[userId] || {}),
            [partId]: entry,
          },
        };
        try {
          localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });

      if (!db) return;

      try {
        const docRef = doc(db, "progress", "audio");
        await updateDoc(
          docRef,
          new FieldPath("lectures", userId, partId),
          entry,
        );
      } catch (error: unknown) {
        const err = error as { code?: string; message?: string };
        if (
          err?.code === "not-found" ||
          err?.message?.includes("No document to update")
        ) {
          const docRef = doc(db, "progress", "audio");
          await setDoc(
            docRef,
            { lectures: { [userId]: { [partId]: entry } } },
            { merge: true },
          );
        } else {
          console.error("Falha ao salvar progresso da palestra:", error);
        }
      }
    },
    [],
  );

  // Flush progress on tab close / app backgrounding
  useEffect(() => {
    const flushNow = () => {
      const audio = audioRef.current;
      if (!audio || !activePartId) return;
      persistProgress(
        selectedUser,
        activePartId,
        audio.currentTime,
        audio.duration || liveDuration,
      );
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushNow();
      }
    };

    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", flushNow);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("pagehide", flushNow);
      window.removeEventListener("beforeunload", flushNow);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [activePartId, selectedUser, liveDuration, persistProgress]);

  const handleUserChange = (newUser: UserId) => {
    const audio = audioRef.current;
    if (audio && activePartId) {
      audio.pause();
      persistProgress(
        selectedUser,
        activePartId,
        audio.currentTime,
        audio.duration || liveDuration,
      );
    }
    setIsPlaying(false);
    setActivePartId(null);
    setLiveTime(0);
    setLiveDuration(0);
    setAudioErrorId(null);
    setSelectedUser(newUser);
    try {
      localStorage.setItem(STORAGE_USER_KEY, newUser);
    } catch {
      // ignore
    }
  };

  const handlePlayPausePart = (seriesId: string, part: LecturePart) => {
    const audio = audioRef.current;
    if (!audio) return;

    setAudioErrorId(null);

    if (activePartId === part.id) {
      if (isPlaying) {
        audio.pause();
        persistProgress(
          selectedUser,
          part.id,
          audio.currentTime,
          audio.duration || liveDuration,
        );
      } else {
        audio.playbackRate = playbackRate;
        audio.play().catch(() => {
          setAudioErrorId(part.id);
        });
      }
      return;
    }

    // Save previous active part before switching
    if (activePartId) {
      audio.pause();
      persistProgress(
        selectedUser,
        activePartId,
        audio.currentTime,
        audio.duration || liveDuration,
      );
    }

    const saved = userProgress[part.id];
    const startAt =
      saved && !saved.completed && saved.currentTime > 0
        ? saved.currentTime
        : 0;

    pendingSeekRef.current = startAt;
    shouldAutoPlayRef.current = true;
    setLiveTime(startAt);
    setLiveDuration(saved?.duration || 0);
    setActivePartId(part.id);
    setSelectedPartBySeries((prev) => ({ ...prev, [seriesId]: part.id }));
  };

  // Load new audio src when activePartId changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !activePartId) return;

    const found = partLookup.get(activePartId);
    if (!found) return;

    audio.src = found.part.audioUrl;
    audio.playbackRate = playbackRate;
    audio.load();
  }, [activePartId, partLookup]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    if (!audio || !activePartId) return;

    const dur = audio.duration || 0;
    setLiveDuration(dur);
    audio.playbackRate = playbackRate;

    if (pendingSeekRef.current !== null) {
      const target =
        dur > 0
          ? Math.min(pendingSeekRef.current, Math.max(0, dur - 1))
          : pendingSeekRef.current;
      audio.currentTime = target;
      setLiveTime(target);
      pendingSeekRef.current = null;
    }

    if (shouldAutoPlayRef.current) {
      shouldAutoPlayRef.current = false;
      audio.play().catch(() => {
        setAudioErrorId(activePartId);
      });
    }
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio || !activePartId) return;

    const current = audio.currentTime;
    const dur = audio.duration || liveDuration;
    setLiveTime(current);
    if (dur > 0 && dur !== liveDuration) setLiveDuration(dur);
  };

  const handleSeek = (newTime: number) => {
    const audio = audioRef.current;
    if (!audio || !activePartId) return;
    const clamped = Math.max(
      0,
      liveDuration > 0 ? Math.min(newTime, liveDuration) : newTime,
    );
    audio.currentTime = clamped;
    setLiveTime(clamped);
    persistProgress(
      selectedUser,
      activePartId,
      clamped,
      audio.duration || liveDuration,
    );
  };

  const handleSkip = (deltaSeconds: number) => {
    const audio = audioRef.current;
    if (!audio || !activePartId) return;
    handleSeek(audio.currentTime + deltaSeconds);
  };

  const cyclePlaybackRate = () => {
    const nextIdx =
      (PLAYBACK_RATES.indexOf(playbackRate) + 1) % PLAYBACK_RATES.length;
    const nextRate = PLAYBACK_RATES[nextIdx];
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  };

  const handleResetPart = (partId: string) => {
    const audio = audioRef.current;
    if (activePartId === partId && audio) {
      audio.pause();
      audio.currentTime = 0;
      setIsPlaying(false);
      setLiveTime(0);
    }
    const existingDuration = userProgress[partId]?.duration || 0;
    persistProgress(selectedUser, partId, 0, existingDuration, false);
  };

  const activeEntry = activePartId ? partLookup.get(activePartId) : null;
  const miniDuration =
    liveDuration || activeEntry?.part.durationSeconds || 0;

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 pb-36">
      {/* Shared hidden audio element */}
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          if (audioRef.current && activePartId) {
            persistProgress(
              selectedUser,
              activePartId,
              audioRef.current.currentTime,
              audioRef.current.duration || liveDuration,
            );
          }
        }}
        onEnded={() => {
          setIsPlaying(false);
          if (audioRef.current && activePartId) {
            const dur = audioRef.current.duration || liveDuration;
            setLiveTime(dur);
            persistProgress(selectedUser, activePartId, dur, dur, true);
          }
        }}
        onError={() => {
          setIsPlaying(false);
          if (activePartId) {
            setAudioErrorId(activePartId);
          }
        }}
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm shadow-sm border-b border-neutral-200 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-bold text-neutral-800 flex gap-2.5 items-center">
              <Image src="/logo.png" alt="Logo" width={28} height={28} />
              <span>Palestras</span>
            </h1>

            <NavTabs />
          </div>

          {/* Simple User Combo Box + Overall Progress Bar */}
          <div className="flex items-center justify-between gap-3 sm:gap-5">
            <div className="flex items-center gap-2 shrink-0">
              <label
                htmlFor="user-select"
                className="text-xs sm:text-sm font-medium text-neutral-500 shrink-0 hidden sm:inline"
              >
                Ouvinte:
              </label>
              <div className="relative flex items-center">
                <span
                  className={`w-2.5 h-2.5 rounded-full absolute left-3 pointer-events-none ${currentUserObj.dotClass}`}
                />
                <select
                  id="user-select"
                  value={selectedUser}
                  onChange={(e) => handleUserChange(e.target.value as UserId)}
                  aria-label="Selecionar ouvinte"
                  className={`pl-8 pr-7 py-1.5 text-sm font-semibold rounded-xl border bg-white text-neutral-800 shadow-xs focus:outline-none focus:ring-2 transition-all cursor-pointer ${currentUserObj.ringClass}`}
                >
                  {APP_USERS.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex-1 min-w-0">
              <div
                className={`flex justify-between items-center text-[11px] sm:text-xs font-semibold mb-1 tabular-nums ${currentUserObj.textClass}`}
              >
                <span className="truncate">Progresso geral</span>
                <span className="shrink-0 ml-2">
                  {completedPartsCount}/{totalPartsCount} (
                  {overallPercentage.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2 w-full bg-neutral-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ease-out ${currentUserObj.bgClass}`}
                  style={{ width: `${overallPercentage}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content: Netflix-style Carousels (Mobile-Tuned) */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 mt-4">
        {!hydrated ? (
          <div className="py-12 text-center text-sm text-neutral-500">
            Carregando palestras...
          </div>
        ) : (
          <div className="space-y-5 sm:space-y-7">
            {categorizedSeries.map(({ category, items }) => (
              <CategoryCarouselRow
                key={category}
                title={category}
                count={items.length}
              >
                {items.map((series) => {
                  const isMultiPart = series.parts.length > 1;
                  const completedInSeries = series.parts.filter(
                    (p) => userProgress[p.id]?.completed,
                  ).length;
                  const isSeriesCompleted =
                    completedInSeries === series.parts.length;
                  const hasActivePartInSeries = series.parts.some(
                    (p) => p.id === activePartId,
                  );

                  const activePartInSeries = series.parts.find(
                    (p) => p.id === activePartId,
                  );
                  const explicitSelectedId = selectedPartBySeries[series.id];
                  const selectedPart =
                    activePartInSeries ||
                    series.parts.find((p) => p.id === explicitSelectedId) ||
                    series.parts.find((p) => !userProgress[p.id]?.completed) ||
                    series.parts[0];

                  const selectedSaved = userProgress[selectedPart.id];
                  const selectedIsCurrent = activePartId === selectedPart.id;
                  const selectedSavedTime = selectedSaved?.currentTime || 0;
                  const selectedDuration =
                    selectedSaved?.duration ||
                    selectedPart.durationSeconds ||
                    0;
                  const selectedCompleted = selectedSaved?.completed || false;

                  const seriesPct =
                    series.parts.reduce((acc, part) => {
                      const isCurr = activePartId === part.id;
                      const saved = userProgress[part.id];
                      if (saved?.completed) return acc + 100;
                      const t = isCurr ? liveTime : saved?.currentTime || 0;
                      const d = isCurr
                        ? liveDuration || saved?.duration || 0
                        : saved?.duration || 0;
                      if (d > 0) return acc + Math.min(100, (t / d) * 100);
                      return acc;
                    }, 0) / series.parts.length;

                  const hasImageError = brokenImages[series.id];

                  return (
                    <article
                      key={series.id}
                      className={`w-[62vw] max-w-[238px] sm:w-[250px] sm:max-w-[250px] shrink-0 snap-start bg-white rounded-2xl shadow-sm border overflow-hidden flex flex-col justify-between transition-all ${
                        hasActivePartInSeries
                          ? "border-neutral-400 ring-1 ring-neutral-300"
                          : "border-neutral-200"
                      }`}
                    >
                      {/* Cover Photo */}
                      <div className="relative aspect-video w-full bg-neutral-100 overflow-hidden shrink-0">
                        {series.imageUrl && !hasImageError ? (
                          <Image
                            src={series.imageUrl}
                            alt={series.title}
                            fill
                            unoptimized
                            className="object-cover"
                            onError={() =>
                              setBrokenImages((prev) => ({
                                ...prev,
                                [series.id]: true,
                              }))
                            }
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-neutral-800 via-neutral-700 to-neutral-900 flex flex-col items-center justify-center text-neutral-300 gap-1.5 p-3">
                            <Headphones size={28} className="opacity-80" />
                            <span className="text-[11px] font-medium opacity-75 text-center line-clamp-2">
                              {series.title}
                            </span>
                          </div>
                        )}

                        {/* Completion / Parts Badge (Top-Right) */}
                        <div className="absolute top-2 right-2">
                          {isSeriesCompleted ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-600/95 text-white shadow-xs backdrop-blur-xs">
                              <CheckCircle2 size={11} />
                              Concluída
                            </span>
                          ) : isMultiPart ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/90 text-neutral-800 shadow-xs backdrop-blur-xs">
                              <Layers size={11} />
                              {completedInSeries}/{series.parts.length}
                            </span>
                          ) : selectedSavedTime > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-neutral-900/80 text-white shadow-xs backdrop-blur-xs">
                              {Math.round(seriesPct)}%
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                        <h3 className="text-sm font-bold text-neutral-800 leading-snug line-clamp-2 min-h-[2.4rem]">
                          {series.title}
                        </h3>

                        <div className="space-y-2">
                          {/* Full-width Part Selector Combo (when multi-part) OR single-part duration */}
                          {isMultiPart ? (
                            <select
                              aria-label={`Selecionar parte de ${series.title}`}
                              value={selectedPart.id}
                              onChange={(e) => {
                                const newPartId = e.target.value;
                                setSelectedPartBySeries((prev) => ({
                                  ...prev,
                                  [series.id]: newPartId,
                                }));
                                if (
                                  hasActivePartInSeries &&
                                  newPartId !== activePartId
                                ) {
                                  const chosen = series.parts.find(
                                    (p) => p.id === newPartId,
                                  );
                                  if (chosen) {
                                    handlePlayPausePart(series.id, chosen);
                                  }
                                }
                              }}
                              className="w-full h-9 px-2.5 text-xs font-semibold rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-800 focus:outline-none focus:ring-2 focus:ring-neutral-400 cursor-pointer"
                            >
                              {series.parts.map((part) => {
                                const pSaved = userProgress[part.id];
                                const pDur =
                                  pSaved?.duration || part.durationSeconds || 0;
                                const pTime = pSaved?.currentTime || 0;
                                const minLabel = formatMinutesLabel(pDur);
                                const remaining = Math.max(0, pDur - pTime);
                                const remLabel = formatMinutesLabel(remaining);
                                const extraInfo = pSaved?.completed
                                  ? "Concluída"
                                  : pTime > 0 && remLabel
                                    ? `faltam ${remLabel}`
                                    : minLabel;
                                return (
                                  <option key={part.id} value={part.id}>
                                    {part.title}
                                    {extraInfo ? ` (${extraInfo})` : ""}
                                  </option>
                                );
                              })}
                            </select>
                          ) : (
                            <div className="h-9 px-2.5 rounded-lg bg-neutral-50 border border-neutral-100 flex items-center text-xs font-medium text-neutral-500 tabular-nums truncate">
                              {selectedCompleted
                                ? `Concluída (${formatMinutesLabel(selectedDuration)})`
                                : selectedSavedTime > 0 && selectedDuration > 0
                                  ? `Faltam ${formatMinutesLabel(Math.max(0, selectedDuration - selectedSavedTime))} de ${formatMinutesLabel(selectedDuration)}`
                                  : selectedDuration > 0
                                    ? `Duração: ${formatMinutesLabel(selectedDuration)}`
                                    : "Áudio completo"}
                            </div>
                          )}

                          {audioErrorId === selectedPart.id && (
                            <div className="flex items-start gap-1.5 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
                              <AlertCircle
                                size={13}
                                className="shrink-0 mt-0.5"
                              />
                              <span className="truncate">
                                Não encontrado: {selectedPart.audioUrl}
                              </span>
                            </div>
                          )}

                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() =>
                                handlePlayPausePart(series.id, selectedPart)
                              }
                              className={`flex-1 h-10 flex items-center justify-center gap-1.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                                selectedIsCurrent && isPlaying
                                  ? "bg-neutral-900 text-white hover:bg-neutral-800"
                                  : "bg-neutral-100 text-neutral-800 hover:bg-neutral-200"
                              }`}
                            >
                              {selectedIsCurrent && isPlaying ? (
                                <>
                                  <Pause size={15} />
                                  <span>Pausar</span>
                                </>
                              ) : (
                                <>
                                  <Play size={15} />
                                  <span>
                                    {selectedSavedTime > 0 && !selectedCompleted
                                      ? "Continuar"
                                      : "Ouvir"}
                                  </span>
                                </>
                              )}
                            </button>

                            {(selectedSavedTime > 0 || selectedCompleted) &&
                              !selectedIsCurrent && (
                                <button
                                  onClick={() =>
                                    handleResetPart(selectedPart.id)
                                  }
                                  title="Reiniciar progresso"
                                  className="h-10 w-10 flex items-center justify-center rounded-xl bg-neutral-100 text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200 transition-colors cursor-pointer shrink-0"
                                >
                                  <RefreshCw size={15} />
                                </button>
                              )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </CategoryCarouselRow>
            ))}
          </div>
        )}
      </main>

      {/* Mobile-Friendly Highlighted Sticky Bottom Mini-Player */}
      {activeEntry && (
        <div className="fixed bottom-0 inset-x-0 z-30 bg-neutral-900 text-white border-t border-neutral-800 shadow-2xl">
          <div className="max-w-4xl mx-auto px-4 pt-3 pb-3.5 sm:px-6 space-y-2.5">
            {/* Interactive Colored Seek Bar */}
            {miniDuration > 0 && (
              <div className="relative h-6 flex items-center">
                <div className="w-full h-2.5 bg-neutral-700 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-150"
                    style={{
                      width: `${Math.min(100, (liveTime / miniDuration) * 100)}%`,
                      backgroundColor: currentUserObj.hexColor,
                    }}
                  />
                </div>
                <div
                  className="w-4 h-4 rounded-full bg-white shadow-md pointer-events-none absolute -translate-x-1/2"
                  style={{
                    left: `${Math.min(100, (liveTime / miniDuration) * 100)}%`,
                  }}
                />
                <input
                  type="range"
                  min={0}
                  max={miniDuration}
                  value={Math.min(liveTime, miniDuration)}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  aria-label={`Avançar ou recuar ${activeEntry.series.title}`}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white truncate">
                  {activeEntry.series.title}
                  {activeEntry.series.parts.length > 1
                    ? ` • ${activeEntry.part.title}`
                    : ""}
                </p>
                <p className="text-xs text-neutral-300 tabular-nums mt-0.5 flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full inline-block shrink-0 ${currentUserObj.dotClass}`}
                  />
                  <span>
                    {currentUserObj.name} • {formatTime(liveTime)} /{" "}
                    {miniDuration > 0 ? formatTime(miniDuration) : "--:--"}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={cyclePlaybackRate}
                  title="Velocidade de reprodução"
                  className="h-11 min-w-[46px] px-2.5 rounded-full bg-neutral-800 text-neutral-100 hover:bg-neutral-700 text-sm font-bold cursor-pointer transition-colors"
                >
                  {playbackRate}x
                </button>
                <button
                  onClick={() => handleSkip(-15)}
                  title="Voltar 15s"
                  className="w-11 h-11 rounded-full bg-neutral-800 text-neutral-100 hover:bg-neutral-700 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <RotateCcw size={19} />
                </button>
                <button
                  onClick={() =>
                    handlePlayPausePart(activeEntry.series.id, activeEntry.part)
                  }
                  className="w-13 h-13 rounded-full bg-white text-neutral-900 flex items-center justify-center hover:bg-neutral-200 cursor-pointer shadow-lg transition-colors"
                  aria-label={isPlaying ? "Pausar" : "Reproduzir"}
                >
                  {isPlaying ? <Pause size={22} /> : <Play size={22} />}
                </button>
                <button
                  onClick={() => handleSkip(30)}
                  title="Avançar 30s"
                  className="w-11 h-11 rounded-full bg-neutral-800 text-neutral-100 hover:bg-neutral-700 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <RotateCw size={19} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
