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

export default function PalestrasPage() {
  const seriesList = palestrasData as LectureSeries[];

  const [selectedUser, setSelectedUser] = useState<UserId>("blue");
  const [selectedCategory, setSelectedCategory] = useState<string>("Todas");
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
  const lastSavedAtRef = useRef<number>(0);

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

  const categories = useMemo(() => {
    const unique = Array.from(new Set(seriesList.map((s) => s.category)));
    return ["Todas", ...unique];
  }, [seriesList]);

  const filteredSeries = useMemo(() => {
    if (selectedCategory === "Todas") return seriesList;
    return seriesList.filter((s) => s.category === selectedCategory);
  }, [seriesList, selectedCategory]);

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

    const now = Date.now();
    if (now - lastSavedAtRef.current >= 5000) {
      lastSavedAtRef.current = now;
      persistProgress(selectedUser, activePartId, current, dur);
    }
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

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 mt-4">
        {/* Horizontal Scrollable Category Pills (Mobile-First) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-4 -mx-4 px-4 sm:mx-0 sm:px-0">
          {categories.map((cat) => {
            const isSelected = selectedCategory === cat;
            const count =
              cat === "Todas"
                ? seriesList.length
                : seriesList.filter((s) => s.category === cat).length;

            return (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 px-3.5 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  isSelected
                    ? "bg-neutral-900 text-white shadow-xs"
                    : "bg-white text-neutral-600 border border-neutral-200 hover:bg-neutral-100"
                }`}
              >
                <span>{cat}</span>
                <span
                  className={`text-[11px] px-1.5 py-0.2 rounded-full ${
                    isSelected
                      ? "bg-white/20 text-white"
                      : "bg-neutral-100 text-neutral-500"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {!hydrated ? (
          <div className="py-12 text-center text-sm text-neutral-500">
            Carregando palestras...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5 items-start">
            {filteredSeries.map((series) => {
              const isMultiPart = series.parts.length > 1;
              const completedInSeries = series.parts.filter(
                (p) => userProgress[p.id]?.completed,
              ).length;
              const isSeriesCompleted =
                completedInSeries === series.parts.length;
              const hasActivePartInSeries = series.parts.some(
                (p) => p.id === activePartId,
              );

              // Pick selected part: active part -> user combo selection -> first incomplete part -> first part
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
              const selectedTime = selectedIsCurrent
                ? liveTime
                : selectedSaved?.currentTime || 0;
              const selectedDuration = selectedIsCurrent
                ? liveDuration ||
                  selectedSaved?.duration ||
                  selectedPart.durationSeconds ||
                  0
                : selectedSaved?.duration || selectedPart.durationSeconds || 0;
              const selectedCompleted = selectedSaved?.completed || false;
              const selectedPct =
                selectedDuration > 0
                  ? Math.min(100, (selectedTime / selectedDuration) * 100)
                  : selectedCompleted
                    ? 100
                    : 0;

              // Series overall progress percentage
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
                  className={`bg-white rounded-2xl shadow-sm border overflow-hidden flex flex-col transition-all ${
                    hasActivePartInSeries
                      ? "border-neutral-400 ring-1 ring-neutral-300"
                      : "border-neutral-200"
                  }`}
                >
                  {/* Cover Photo */}
                  <div className="relative aspect-video w-full bg-neutral-100 overflow-hidden">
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
                      <div className="w-full h-full bg-gradient-to-br from-neutral-800 via-neutral-700 to-neutral-900 flex flex-col items-center justify-center text-neutral-300 gap-2 p-4">
                        <Headphones size={34} className="opacity-80" />
                        <span className="text-xs font-medium opacity-75 text-center">
                          {series.title}
                        </span>
                      </div>
                    )}

                    {/* Category Badge (Top-Left) */}
                    <div className="absolute top-2.5 left-2.5">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-neutral-900/75 text-white backdrop-blur-xs shadow-xs">
                        {series.category}
                      </span>
                    </div>

                    {/* Completion / Parts Badge (Top-Right) */}
                    <div className="absolute top-2.5 right-2.5">
                      {isSeriesCompleted ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-600/95 text-white shadow-xs backdrop-blur-xs">
                          <CheckCircle2 size={12} />
                          Concluída
                        </span>
                      ) : isMultiPart ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/90 text-neutral-800 shadow-xs backdrop-blur-xs">
                          <Layers size={12} />
                          {completedInSeries}/{series.parts.length} partes
                        </span>
                      ) : selectedTime > 0 ? (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-neutral-900/80 text-white shadow-xs backdrop-blur-xs">
                          {Math.round(seriesPct)}%
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="p-4 flex flex-col gap-3">
                    <h2 className="text-base sm:text-lg font-bold text-neutral-800 leading-snug">
                      {series.title}
                    </h2>

                    {/* Full-width Part Selector Combo (when multi-part) */}
                    {isMultiPart && (
                      <select
                        aria-label={`Selecionar parte de ${series.title}`}
                        value={selectedPart.id}
                        onChange={(e) => {
                          const newPartId = e.target.value;
                          setSelectedPartBySeries((prev) => ({
                            ...prev,
                            [series.id]: newPartId,
                          }));
                          // If this series is currently playing another part, switch playback to the chosen part
                          if (hasActivePartInSeries && newPartId !== activePartId) {
                            const chosen = series.parts.find(
                              (p) => p.id === newPartId,
                            );
                            if (chosen) {
                              handlePlayPausePart(series.id, chosen);
                            }
                          }
                        }}
                        className="w-full min-h-[42px] px-3 py-2 text-sm font-semibold rounded-xl border border-neutral-200 bg-neutral-50 text-neutral-800 focus:outline-none focus:ring-2 focus:ring-neutral-400 cursor-pointer"
                      >
                        {series.parts.map((part) => {
                          const pSaved = userProgress[part.id];
                          const pDur =
                            pSaved?.duration || part.durationSeconds || 0;
                          const minLabel = formatMinutesLabel(pDur);
                          return (
                            <option key={part.id} value={part.id}>
                              {part.title}
                              {minLabel ? ` (${minLabel})` : ""}
                            </option>
                          );
                        })}
                      </select>
                    )}

                    {/* Selected Part Progress & Controls */}
                    <div className="space-y-2.5">
                      {selectedIsCurrent && liveDuration > 0 ? (
                        <input
                          type="range"
                          min={0}
                          max={liveDuration}
                          value={liveTime}
                          onChange={(e) => handleSeek(Number(e.target.value))}
                          aria-label={`Progresso de ${series.title} - ${selectedPart.title}`}
                          className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-neutral-800"
                        />
                      ) : (
                        <div className="h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              selectedCompleted
                                ? "bg-emerald-500"
                                : currentUserObj.bgClass
                            }`}
                            style={{ width: `${selectedPct}%` }}
                          />
                        </div>
                      )}

                      <div className="flex justify-between items-center text-xs font-medium text-neutral-500 tabular-nums">
                        <span>{formatTime(selectedTime)}</span>
                        <span>
                          {selectedDuration > 0
                            ? `${formatTime(selectedDuration)} (${formatMinutesLabel(selectedDuration)})`
                            : "--:--"}
                        </span>
                      </div>

                      {audioErrorId === selectedPart.id && (
                        <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-2.5">
                          <AlertCircle
                            size={15}
                            className="shrink-0 mt-0.5"
                          />
                          <span>
                            Áudio não encontrado:{" "}
                            <code className="font-mono">
                              {selectedPart.audioUrl}
                            </code>
                          </span>
                        </div>
                      )}

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            handlePlayPausePart(series.id, selectedPart)
                          }
                          className={`flex-1 min-h-[44px] flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                            selectedIsCurrent && isPlaying
                              ? "bg-neutral-900 text-white hover:bg-neutral-800"
                              : "bg-neutral-100 text-neutral-800 hover:bg-neutral-200"
                          }`}
                        >
                          {selectedIsCurrent && isPlaying ? (
                            <>
                              <Pause size={16} />
                              <span>Pausar</span>
                            </>
                          ) : (
                            <>
                              <Play size={16} />
                              <span>
                                {selectedTime > 0 && !selectedCompleted
                                  ? "Continuar"
                                  : "Ouvir"}
                              </span>
                            </>
                          )}
                        </button>

                        {(selectedTime > 0 || selectedCompleted) &&
                          !selectedIsCurrent && (
                            <button
                              onClick={() => handleResetPart(selectedPart.id)}
                              title="Reiniciar progresso"
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-neutral-100 text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200 transition-colors cursor-pointer"
                            >
                              <RefreshCw size={16} />
                            </button>
                          )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Mobile-Friendly Sticky Bottom Mini-Player */}
      {activeEntry && (
        <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-neutral-200 shadow-lg">
          <div className="max-w-4xl mx-auto px-4 pt-2 pb-2.5 sm:px-6 space-y-2">
            {/* Interactive Seek Bar */}
            {miniDuration > 0 && (
              <input
                type="range"
                min={0}
                max={miniDuration}
                value={Math.min(liveTime, miniDuration)}
                onChange={(e) => handleSeek(Number(e.target.value))}
                aria-label={`Avançar ou recuar ${activeEntry.series.title}`}
                className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-neutral-900 block"
              />
            )}

            <div className="flex items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-xs sm:text-sm font-bold text-neutral-800 truncate">
                  {activeEntry.series.title}
                  {activeEntry.series.parts.length > 1
                    ? ` • ${activeEntry.part.title}`
                    : ""}
                </p>
                <p className="text-[11px] sm:text-xs text-neutral-500 tabular-nums">
                  {currentUserObj.name} • {formatTime(liveTime)} /{" "}
                  {miniDuration > 0 ? formatTime(miniDuration) : "--:--"}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={cyclePlaybackRate}
                  title="Velocidade de reprodução"
                  className="px-2 py-2 rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 text-xs font-bold cursor-pointer min-w-[38px]"
                >
                  {playbackRate}x
                </button>
                <button
                  onClick={() => handleSkip(-15)}
                  title="Voltar 15s"
                  className="p-2.5 rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 cursor-pointer"
                >
                  <RotateCcw size={16} />
                </button>
                <button
                  onClick={() =>
                    handlePlayPausePart(activeEntry.series.id, activeEntry.part)
                  }
                  className="w-11 h-11 rounded-full bg-neutral-900 text-white flex items-center justify-center hover:bg-neutral-800 cursor-pointer shadow-sm"
                  aria-label={isPlaying ? "Pausar" : "Reproduzir"}
                >
                  {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                </button>
                <button
                  onClick={() => handleSkip(30)}
                  title="Avançar 30s"
                  className="p-2.5 rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 cursor-pointer"
                >
                  <RotateCw size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
