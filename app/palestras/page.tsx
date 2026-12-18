"use client";

import { useState, useEffect, useRef, useCallback } from "react";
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
  Volume2,
  AlertCircle,
  RefreshCw,
} from "lucide-react";

type LectureItem = {
  id: string;
  title: string;
  speaker?: string;
  description?: string;
  audioUrl: string;
  imageUrl?: string;
  durationEstimate?: string;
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

export default function PalestrasPage() {
  const lectures = palestrasData as LectureItem[];

  const [selectedUser, setSelectedUser] = useState<UserId>("blue");
  const [allProgress, setAllProgress] = useState<AllUsersAudioProgress>({});
  const [hydrated, setHydrated] = useState(false);

  // Audio player states
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeLectureId, setActiveLectureId] = useState<string | null>(null);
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
  const userProgress = allProgress[selectedUser] || {};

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

  // Sync with Firestore (same pattern as Reading Plan)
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
                // ignore storage quota errors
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
      lectureId: string,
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
        forceCompleted !== undefined
          ? forceCompleted
          : isNearEnd || false;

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
            [lectureId]: entry,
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
          new FieldPath("lectures", userId, lectureId),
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
            { lectures: { [userId]: { [lectureId]: entry } } },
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
      if (!audio || !activeLectureId) return;
      persistProgress(
        selectedUser,
        activeLectureId,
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
  }, [activeLectureId, selectedUser, liveDuration, persistProgress]);

  const handleUserChange = (newUser: UserId) => {
    const audio = audioRef.current;
    if (audio && activeLectureId) {
      audio.pause();
      persistProgress(
        selectedUser,
        activeLectureId,
        audio.currentTime,
        audio.duration || liveDuration,
      );
    }
    setIsPlaying(false);
    setActiveLectureId(null);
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

  const handlePlayPause = (lecture: LectureItem) => {
    const audio = audioRef.current;
    if (!audio) return;

    setAudioErrorId(null);

    // Toggle play/pause on the already loaded lecture
    if (activeLectureId === lecture.id) {
      if (isPlaying) {
        audio.pause();
        persistProgress(
          selectedUser,
          lecture.id,
          audio.currentTime,
          audio.duration || liveDuration,
        );
      } else {
        audio.playbackRate = playbackRate;
        audio.play().catch(() => {
          setAudioErrorId(lecture.id);
        });
      }
      return;
    }

    // Save previous lecture before switching
    if (activeLectureId) {
      audio.pause();
      persistProgress(
        selectedUser,
        activeLectureId,
        audio.currentTime,
        audio.duration || liveDuration,
      );
    }

    const saved = userProgress[lecture.id];
    const startAt =
      saved && !saved.completed && saved.currentTime > 0
        ? saved.currentTime
        : 0;

    pendingSeekRef.current = startAt;
    shouldAutoPlayRef.current = true;
    setLiveTime(startAt);
    setLiveDuration(saved?.duration || 0);
    setActiveLectureId(lecture.id);
  };

  // Load new audio src when activeLectureId changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !activeLectureId) return;

    const lecture = lectures.find((l) => l.id === activeLectureId);
    if (!lecture) return;

    audio.src = lecture.audioUrl;
    audio.playbackRate = playbackRate;
    audio.load();
  }, [activeLectureId, lectures]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    if (!audio || !activeLectureId) return;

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
        setAudioErrorId(activeLectureId);
      });
    }
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio || !activeLectureId) return;

    const current = audio.currentTime;
    const dur = audio.duration || liveDuration;
    setLiveTime(current);
    if (dur > 0 && dur !== liveDuration) setLiveDuration(dur);

    const now = Date.now();
    if (now - lastSavedAtRef.current >= 5000) {
      lastSavedAtRef.current = now;
      persistProgress(selectedUser, activeLectureId, current, dur);
    }
  };

  const handleSeek = (newTime: number) => {
    const audio = audioRef.current;
    if (!audio || !activeLectureId) return;
    const clamped = Math.max(
      0,
      liveDuration > 0 ? Math.min(newTime, liveDuration) : newTime,
    );
    audio.currentTime = clamped;
    setLiveTime(clamped);
    persistProgress(
      selectedUser,
      activeLectureId,
      clamped,
      audio.duration || liveDuration,
    );
  };

  const handleSkip = (deltaSeconds: number) => {
    const audio = audioRef.current;
    if (!audio || !activeLectureId) return;
    handleSeek(audio.currentTime + deltaSeconds);
  };

  const cyclePlaybackRate = () => {
    const nextIdx = (PLAYBACK_RATES.indexOf(playbackRate) + 1) % PLAYBACK_RATES.length;
    const nextRate = PLAYBACK_RATES[nextIdx];
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  };

  const handleResetLecture = (lectureId: string) => {
    const audio = audioRef.current;
    if (activeLectureId === lectureId && audio) {
      audio.pause();
      audio.currentTime = 0;
      setIsPlaying(false);
      setLiveTime(0);
    }
    const existingDuration = userProgress[lectureId]?.duration || 0;
    persistProgress(selectedUser, lectureId, 0, existingDuration, false);
  };

  const completedCount = lectures.filter(
    (l) => userProgress[l.id]?.completed,
  ).length;
  const activeLecture = lectures.find((l) => l.id === activeLectureId) || null;

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 pb-32">
      {/* Shared hidden audio element */}
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          if (audioRef.current && activeLectureId) {
            persistProgress(
              selectedUser,
              activeLectureId,
              audioRef.current.currentTime,
              audioRef.current.duration || liveDuration,
            );
          }
        }}
        onEnded={() => {
          setIsPlaying(false);
          if (audioRef.current && activeLectureId) {
            const dur = audioRef.current.duration || liveDuration;
            setLiveTime(dur);
            persistProgress(selectedUser, activeLectureId, dur, dur, true);
          }
        }}
        onError={() => {
          setIsPlaying(false);
          if (activeLectureId) {
            setAudioErrorId(activeLectureId);
          }
        }}
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm shadow-sm border-b border-neutral-200 px-4 py-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <h1 className="text-xl font-bold text-neutral-800 flex gap-3 items-center">
              <Image src="/logo.png" alt="Logo" width={32} height={32} />
              <span>Palestras em Áudio</span>
            </h1>

            <NavTabs />
          </div>

          {/* Simple User Combo Box + User Summary */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="user-select"
                className="text-sm font-medium text-neutral-600 shrink-0"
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
                  className={`pl-8 pr-8 py-2 text-sm font-semibold rounded-xl border bg-white text-neutral-800 shadow-xs focus:outline-none focus:ring-2 transition-all cursor-pointer ${currentUserObj.ringClass}`}
                >
                  {APP_USERS.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs font-medium">
              <span
                className={`px-2.5 py-1 rounded-lg border ${currentUserObj.badgeClass}`}
              >
                {completedCount} de {lectures.length} concluídas
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content: Lecture Cards */}
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 mt-6">
        {!hydrated ? (
          <div className="py-12 text-center text-sm text-neutral-500">
            Carregando palestras...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {lectures.map((lecture) => {
              const isCurrent = activeLectureId === lecture.id;
              const saved = userProgress[lecture.id];
              const displayTime = isCurrent ? liveTime : saved?.currentTime || 0;
              const displayDuration = isCurrent
                ? liveDuration || saved?.duration || 0
                : saved?.duration || 0;
              const isCompleted = saved?.completed || false;
              const percentage =
                displayDuration > 0
                  ? Math.min(100, (displayTime / displayDuration) * 100)
                  : isCompleted
                    ? 100
                    : 0;
              const hasImageError = brokenImages[lecture.id];
              const hasAudioError = audioErrorId === lecture.id;

              return (
                <article
                  key={lecture.id}
                  className={`bg-white rounded-2xl shadow-sm border overflow-hidden flex flex-col transition-all ${
                    isCurrent
                      ? "border-neutral-400 ring-1 ring-neutral-300"
                      : "border-neutral-200 hover:border-neutral-300"
                  }`}
                >
                  {/* Cover Photo */}
                  <div className="relative aspect-video w-full bg-neutral-100 overflow-hidden">
                    {lecture.imageUrl && !hasImageError ? (
                      <Image
                        src={lecture.imageUrl}
                        alt={lecture.title}
                        fill
                        unoptimized
                        className="object-cover"
                        onError={() =>
                          setBrokenImages((prev) => ({
                            ...prev,
                            [lecture.id]: true,
                          }))
                        }
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-neutral-800 via-neutral-700 to-neutral-900 flex flex-col items-center justify-center text-neutral-300 gap-2 p-4">
                        <Headphones size={36} className="opacity-80" />
                        <span className="text-xs font-medium opacity-75 text-center">
                          {lecture.title}
                        </span>
                      </div>
                    )}

                    {/* Status Badge */}
                    <div className="absolute top-3 right-3">
                      {isCompleted ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-600/95 text-white shadow-sm backdrop-blur-xs">
                          <CheckCircle2 size={13} />
                          Concluída
                        </span>
                      ) : displayTime > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-neutral-900/80 text-white shadow-sm backdrop-blur-xs">
                          {percentage > 0
                            ? `${Math.round(percentage)}%`
                            : formatTime(displayTime)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      {lecture.speaker && (
                        <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-1">
                          {lecture.speaker}
                        </p>
                      )}
                      <h2 className="text-lg font-bold text-neutral-800 leading-snug">
                        {lecture.title}
                      </h2>
                      {lecture.description && (
                        <p className="text-sm text-neutral-500 mt-1.5 line-clamp-2">
                          {lecture.description}
                        </p>
                      )}
                    </div>

                    {/* Progress & Controls */}
                    <div className="space-y-3">
                      {/* Progress bar / seek slider */}
                      <div>
                        {isCurrent && displayDuration > 0 ? (
                          <input
                            type="range"
                            min={0}
                            max={displayDuration}
                            value={displayTime}
                            onChange={(e) =>
                              handleSeek(Number(e.target.value))
                            }
                            aria-label={`Progresso de ${lecture.title}`}
                            className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-neutral-800"
                          />
                        ) : (
                          <div className="h-2 w-full bg-neutral-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                isCompleted
                                  ? "bg-emerald-500"
                                  : currentUserObj.bgClass
                              }`}
                              style={{ width: `${percentage}%` }}
                            />
                          </div>
                        )}

                        <div className="flex justify-between items-center text-xs font-medium text-neutral-500 mt-1.5 tabular-nums">
                          <span>{formatTime(displayTime)}</span>
                          <span>
                            {displayDuration > 0
                              ? formatTime(displayDuration)
                              : lecture.durationEstimate || "--:--"}
                          </span>
                        </div>
                      </div>

                      {hasAudioError && (
                        <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-2.5">
                          <AlertCircle size={15} className="shrink-0 mt-0.5" />
                          <span>
                            Áudio não encontrado em{" "}
                            <code className="font-mono">{lecture.audioUrl}</code>
                            .
                          </span>
                        </div>
                      )}

                      {/* Action Buttons */}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          onClick={() => handlePlayPause(lecture)}
                          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                            isCurrent && isPlaying
                              ? "bg-neutral-900 text-white hover:bg-neutral-800"
                              : "bg-neutral-100 text-neutral-800 hover:bg-neutral-200"
                          }`}
                        >
                          {isCurrent && isPlaying ? (
                            <>
                              <Pause size={16} />
                              <span>Pausar</span>
                            </>
                          ) : (
                            <>
                              <Play size={16} />
                              <span>
                                {displayTime > 0 && !isCompleted
                                  ? "Continuar"
                                  : "Ouvir"}
                              </span>
                            </>
                          )}
                        </button>

                        {isCurrent && (
                          <>
                            <button
                              onClick={() => handleSkip(-15)}
                              title="Voltar 15 segundos"
                              className="p-2.5 rounded-xl bg-neutral-100 text-neutral-700 hover:bg-neutral-200 transition-colors cursor-pointer"
                            >
                              <RotateCcw size={16} />
                            </button>
                            <button
                              onClick={() => handleSkip(30)}
                              title="Avançar 30 segundos"
                              className="p-2.5 rounded-xl bg-neutral-100 text-neutral-700 hover:bg-neutral-200 transition-colors cursor-pointer"
                            >
                              <RotateCw size={16} />
                            </button>
                            <button
                              onClick={cyclePlaybackRate}
                              title="Velocidade de reprodução"
                              className="px-2.5 py-2.5 rounded-xl bg-neutral-100 text-neutral-700 hover:bg-neutral-200 text-xs font-bold transition-colors cursor-pointer min-w-[44px]"
                            >
                              {playbackRate}x
                            </button>
                          </>
                        )}

                        {(displayTime > 0 || isCompleted) && !isCurrent && (
                          <button
                            onClick={() => handleResetLecture(lecture.id)}
                            title="Reiniciar progresso desta palestra"
                            className="p-2.5 rounded-xl bg-neutral-100 text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200 transition-colors cursor-pointer"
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

      {/* Sticky Mini-Player when an audio is active */}
      {activeLecture && (
        <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-neutral-200 shadow-lg px-4 py-3 sm:px-6">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-neutral-800 text-white flex items-center justify-center shrink-0">
                <Volume2 size={18} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-neutral-800 truncate">
                  {activeLecture.title}
                </p>
                <p className="text-xs text-neutral-500 tabular-nums">
                  {currentUserObj.name} • {formatTime(liveTime)} /{" "}
                  {liveDuration > 0
                    ? formatTime(liveDuration)
                    : activeLecture.durationEstimate || "--:--"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleSkip(-15)}
                title="Voltar 15s"
                className="p-2 rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 cursor-pointer"
              >
                <RotateCcw size={16} />
              </button>
              <button
                onClick={() => handlePlayPause(activeLecture)}
                className="w-10 h-10 rounded-full bg-neutral-900 text-white flex items-center justify-center hover:bg-neutral-800 cursor-pointer"
                aria-label={isPlaying ? "Pausar" : "Reproduzir"}
              >
                {isPlaying ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button
                onClick={() => handleSkip(30)}
                title="Avançar 30s"
                className="p-2 rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 cursor-pointer"
              >
                <RotateCw size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
