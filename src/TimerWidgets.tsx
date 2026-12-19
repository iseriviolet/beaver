import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Bell,
  BellRing,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  X,
} from "lucide-react";
import {
  cancelAndroidTimer,
  dismissAndroidAlert,
  drainAndroidTimerEvents,
  getAndroidTimerPermissions,
  isAndroidNative,
  requestAndroidNotificationPermission,
  scheduleAndroidTimer,
  type AndroidTimerPermissions,
} from "./androidBridge";
import {
  formatCountdown,
  formatDurationLabel,
  primeTimerAudio,
  startTimerChime,
  stopTimerChime,
  type TimerEntry,
  type TimerSpec,
} from "./timers";

const STORAGE_KEY = "beaver_timers_v1";

function loadSavedTimers(): Record<string, TimerEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, TimerEntry>;
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const out: Record<string, TimerEntry> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (
        !entry ||
        typeof entry.durationSec !== "number" ||
        entry.durationSec <= 0
      )
        continue;
      if (entry.status === "running" && typeof entry.endAtMs === "number") {
        const rem = entry.endAtMs - now;
        if (rem <= 0) {
          out[id] = {
            ...entry,
            remainingMs: 0,
            endAtMs: null,
            status: "done",
          };
        } else {
          out[id] = { ...entry, remainingMs: rem };
        }
      } else if (entry.status === "paused" || entry.status === "done") {
        out[id] = entry;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveTimers(entries: Record<string, TimerEntry>) {
  try {
    const keep: Record<string, TimerEntry> = {};
    for (const [id, entry] of Object.entries(entries)) {
      if (entry.status !== "idle") keep[id] = entry;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keep));
  } catch {
    // Ignore storage quota errors.
  }
}

function scheduleNativeTimer(id: string, label: string, endAtMs: number) {
  if (isAndroidNative()) {
    scheduleAndroidTimer(id, label, endAtMs);
    return;
  }
  const delayMs = Math.max(0, Math.round(endAtMs - Date.now()));
  void invoke("schedule_timer", { id, label, delayMs }).catch(() => {});
}

function cancelNativeTimer(id: string) {
  if (isAndroidNative()) {
    cancelAndroidTimer(id);
    return;
  }
  void invoke("cancel_timer", { id }).catch(() => {});
}

function notifyNativeDone(id: string, label: string) {
  if (isAndroidNative()) return;
  void invoke("timer_alert", { id, label }).catch(() => {});
  if (
    typeof Notification !== "undefined" &&
    Notification.permission === "granted" &&
    document.visibilityState === "hidden"
  ) {
    try {
      new Notification("Beaver timer done", { body: label });
    } catch {
      // Ignore notification errors.
    }
  }
}

export interface TimerController {
  entries: Record<string, TimerEntry>;
  now: number;
  permissions: AndroidTimerPermissions;
  refreshPermissions: () => void;
  start: (id: string, spec: TimerSpec) => void;
  pause: (id: string) => void;
  toggle: (id: string, spec: TimerSpec) => void;
  reset: (id: string, spec: TimerSpec) => void;
  addMinute: (id: string, spec: TimerSpec) => void;
  dismiss: (id: string) => void;
}

const TimerContext = createContext<TimerController | null>(null);

export function TimerProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Record<string, TimerEntry>>(() =>
    loadSavedTimers(),
  );
  const [now, setNow] = useState(() => Date.now());
  const [permissions, setPermissions] = useState<AndroidTimerPermissions>(() =>
    getAndroidTimerPermissions(),
  );
  const prevDoneRef = useRef<Set<string>>(new Set());

  const refreshPermissions = useCallback(() => {
    setPermissions(getAndroidTimerPermissions());
  }, []);

  useEffect(() => {
    saveTimers(entries);
  }, [entries]);

  // Sync running timers on tick and detect completions
  const hasRunning = useMemo(
    () => Object.values(entries).some((e) => e.status === "running"),
    [entries],
  );
  const hasDone = useMemo(
    () => Object.values(entries).some((e) => e.status === "done"),
    [entries],
  );

  useEffect(() => {
    if (!hasDone) {
      stopTimerChime();
    }
  }, [hasDone]);

  const checkExpired = useCallback((ts: number) => {
    setEntries((prev) => {
      let changed = false;
      const next = { ...prev };
      const newlyFinished: TimerEntry[] = [];
      for (const [id, entry] of Object.entries(prev)) {
        if (
          entry.status === "running" &&
          entry.endAtMs !== null &&
          entry.endAtMs <= ts
        ) {
          const doneEntry: TimerEntry = {
            ...entry,
            remainingMs: 0,
            endAtMs: null,
            status: "done",
          };
          next[id] = doneEntry;
          newlyFinished.push(doneEntry);
          changed = true;
        }
      }
      if (newlyFinished.length) {
        for (const item of newlyFinished) {
          if (!prevDoneRef.current.has(item.id)) {
            prevDoneRef.current.add(item.id);
            startTimerChime();
            notifyNativeDone(item.id, item.label);
          }
        }
      }
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(() => {
      const ts = Date.now();
      setNow(ts);
      checkExpired(ts);
    }, 250);
    return () => clearInterval(id);
  }, [hasRunning, checkExpired]);

  const syncAndroidEvents = useCallback(() => {
    refreshPermissions();
    const events = drainAndroidTimerEvents();
    if (!events.length) return;
    setEntries((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const ev of events) {
        const cur = next[ev.id];
        if (!cur) continue;
        if (ev.action === "pause" && cur.status === "running" && cur.endAtMs) {
          next[ev.id] = {
            ...cur,
            remainingMs: Math.max(0, cur.endAtMs - ev.atMs),
            endAtMs: null,
            status: "paused",
          };
          changed = true;
        } else if (ev.action === "cancel" || ev.action === "dismiss") {
          delete next[ev.id];
          prevDoneRef.current.delete(ev.id);
          changed = true;
        } else if (ev.action === "done" && cur.status === "running") {
          next[ev.id] = {
            ...cur,
            remainingMs: 0,
            endAtMs: null,
            status: "done",
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [refreshPermissions]);

  useEffect(() => {
    const onWake = () => {
      const ts = Date.now();
      setNow(ts);
      checkExpired(ts);
      syncAndroidEvents();
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("beaver:android-timer-events", onWake);

    let unlisten: (() => void) | null = null;
    if (
      typeof window !== "undefined" &&
      "__TAURI_INTERNALS__" in window &&
      !isAndroidNative()
    ) {
      void listen<{ id: string; label: string }>("beaver:timer-done", (ev) => {
        const ts = Date.now();
        setNow(ts);
        setEntries((prev) => {
          const cur = prev[ev.payload.id];
          if (!cur || cur.status !== "running") return prev;
          if (!prevDoneRef.current.has(cur.id)) {
            prevDoneRef.current.add(cur.id);
            startTimerChime();
          }
          return {
            ...prev,
            [cur.id]: {
              ...cur,
              remainingMs: 0,
              endAtMs: null,
              status: "done",
            },
          };
        });
      })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("beaver:android-timer-events", onWake);
      unlisten?.();
    };
  }, [checkExpired, syncAndroidEvents]);

  const start = useCallback((id: string, spec: TimerSpec) => {
    primeTimerAudio();
    prevDoneRef.current.delete(id);
    if (isAndroidNative()) {
      const perms = getAndroidTimerPermissions();
      setPermissions(perms);
      if (!perms.notifications) {
        requestAndroidNotificationPermission();
      }
    }
    const ts = Date.now();
    setNow(ts);
    setEntries((prev) => {
      const cur = prev[id];
      const baseMs =
        cur && cur.status === "paused" && cur.remainingMs > 0
          ? cur.remainingMs
          : spec.seconds * 1000;
      const endAtMs = ts + baseMs;
      scheduleNativeTimer(id, spec.label, endAtMs);
      return {
        ...prev,
        [id]: {
          id,
          label: spec.label,
          durationSec: cur?.durationSec ?? spec.seconds,
          remainingMs: baseMs,
          endAtMs,
          status: "running",
        },
      };
    });
  }, []);

  const pause = useCallback((id: string) => {
    const ts = Date.now();
    setNow(ts);
    cancelNativeTimer(id);
    setEntries((prev) => {
      const cur = prev[id];
      if (!cur || cur.status !== "running" || cur.endAtMs === null) return prev;
      return {
        ...prev,
        [id]: {
          ...cur,
          remainingMs: Math.max(0, cur.endAtMs - ts),
          endAtMs: null,
          status: "paused",
        },
      };
    });
  }, []);

  const toggle = useCallback(
    (id: string, spec: TimerSpec) => {
      const cur = entries[id];
      if (cur?.status === "running") {
        pause(id);
      } else {
        start(id, spec);
      }
    },
    [entries, pause, start],
  );

  const reset = useCallback((id: string, spec: TimerSpec) => {
    stopTimerChime();
    cancelNativeTimer(id);
    dismissAndroidAlert(id);
    prevDoneRef.current.delete(id);
    setEntries((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    void spec;
  }, []);

  const addMinute = useCallback((id: string, spec: TimerSpec) => {
    primeTimerAudio();
    stopTimerChime();
    dismissAndroidAlert(id);
    prevDoneRef.current.delete(id);
    const ts = Date.now();
    setNow(ts);
    setEntries((prev) => {
      const cur = prev[id];
      if (!cur) {
        const nextDur = spec.seconds + 60;
        const endAtMs = ts + nextDur * 1000;
        scheduleNativeTimer(id, spec.label, endAtMs);
        return {
          ...prev,
          [id]: {
            id,
            label: spec.label,
            durationSec: nextDur,
            remainingMs: nextDur * 1000,
            endAtMs,
            status: "running",
          },
        };
      }
      if (cur.status === "running" && cur.endAtMs !== null) {
        const nextEnd = cur.endAtMs + 60_000;
        scheduleNativeTimer(id, cur.label, nextEnd);
        return {
          ...prev,
          [id]: {
            ...cur,
            durationSec: cur.durationSec + 60,
            endAtMs: nextEnd,
            remainingMs: Math.max(0, nextEnd - ts),
          },
        };
      }
      if (cur.status === "done") {
        const nextEnd = ts + 60_000;
        scheduleNativeTimer(id, cur.label, nextEnd);
        return {
          ...prev,
          [id]: {
            ...cur,
            durationSec: cur.durationSec + 60,
            remainingMs: 60_000,
            endAtMs: nextEnd,
            status: "running",
          },
        };
      }
      return {
        ...prev,
        [id]: {
          ...cur,
          durationSec: cur.durationSec + 60,
          remainingMs: cur.remainingMs + 60_000,
        },
      };
    });
  }, []);

  const dismiss = useCallback((id: string) => {
    stopTimerChime();
    cancelNativeTimer(id);
    dismissAndroidAlert(id);
    prevDoneRef.current.delete(id);
    setEntries((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const value = useMemo<TimerController>(
    () => ({
      entries,
      now,
      permissions,
      refreshPermissions,
      start,
      pause,
      toggle,
      reset,
      addMinute,
      dismiss,
    }),
    [
      entries,
      now,
      permissions,
      refreshPermissions,
      start,
      pause,
      toggle,
      reset,
      addMinute,
      dismiss,
    ],
  );

  return (
    <TimerContext.Provider value={value}>{children}</TimerContext.Provider>
  );
}

export function useTimers(): TimerController {
  const ctx = useContext(TimerContext);
  if (!ctx) throw new Error("useTimers must be used inside TimerProvider");
  return ctx;
}

function remainingFor(
  entry: TimerEntry | undefined,
  spec: TimerSpec,
  now: number,
): number {
  if (!entry) return spec.seconds * 1000;
  if (entry.status === "running" && entry.endAtMs !== null) {
    return Math.max(0, entry.endAtMs - now);
  }
  return entry.remainingMs;
}

export function TimerCard({
  id,
  spec,
}: {
  id: string;
  spec: TimerSpec;
}) {
  const { entries, now, toggle, reset, addMinute, dismiss } = useTimers();
  const entry = entries[id];
  const status = entry?.status ?? "idle";
  const totalMs = (entry?.durationSec ?? spec.seconds) * 1000;
  const remMs = remainingFor(entry, spec, now);
  const progress =
    status === "idle"
      ? 0
      : status === "done"
        ? 100
        : Math.max(0, Math.min(100, ((totalMs - remMs) / Math.max(1, totalMs)) * 100));

  return (
    <div
      className={"timer-card timer-" + status}
      role="region"
      aria-label={`Timer: ${spec.label}`}
    >
      <div className="timer-card-top row between">
        <div className="timer-card-meta row">
          <span className="timer-badge" aria-hidden="true">
            {status === "done" ? <BellRing /> : <Timer />}
          </span>
          <div className="timer-card-copy">
            <span className="timer-card-label">{spec.label}</span>
            <span className="fine">
              {status === "done"
                ? "time's up"
                : status === "running"
                  ? "running"
                  : status === "paused"
                    ? "paused"
                    : formatDurationLabel(spec.seconds)}
            </span>
          </div>
        </div>
        <time className="timer-clock">{formatCountdown(remMs)}</time>
      </div>
      <div className="timer-progress" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="timer-card-actions row wrap">
        {status === "done" ? (
          <>
            <button
              type="button"
              className="primary timer-btn"
              onClick={() => dismiss(id)}
            >
              <Bell />
              Dismiss
            </button>
            <button
              type="button"
              className="secondary timer-btn"
              onClick={() => addMinute(id, spec)}
            >
              <Plus />
              1 min
            </button>
            <button
              type="button"
              className="secondary timer-btn"
              onClick={() => toggle(id, spec)}
            >
              <RotateCcw />
              Restart
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={status === "running" ? "secondary timer-btn" : "primary timer-btn"}
              onClick={() => toggle(id, spec)}
            >
              {status === "running" ? (
                <>
                  <Pause />
                  Pause
                </>
              ) : (
                <>
                  <Play />
                  {status === "paused" ? "Resume" : "Start"}
                </>
              )}
            </button>
            {status !== "idle" && (
              <>
                <button
                  type="button"
                  className="secondary timer-btn"
                  onClick={() => addMinute(id, spec)}
                >
                  <Plus />
                  1m
                </button>
                <button
                  type="button"
                  className="text-link timer-reset"
                  onClick={() => reset(id, spec)}
                >
                  <RotateCcw />
                  Reset
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function InlineTimerPill({
  id,
  spec,
}: {
  id: string;
  spec: TimerSpec;
}) {
  const { entries, now, toggle, dismiss } = useTimers();
  const entry = entries[id];
  const status = entry?.status ?? "idle";
  const remMs = remainingFor(entry, spec, now);

  return (
    <button
      type="button"
      className={"inline-timer timer-" + status}
      title={
        status === "done"
          ? `Dismiss ${spec.label}`
          : status === "running"
            ? `Pause ${spec.label}`
            : `Start ${spec.label}`
      }
      onClick={() => (status === "done" ? dismiss(id) : toggle(id, spec))}
    >
      {status === "done" ? (
        <BellRing aria-hidden="true" />
      ) : status === "running" ? (
        <Pause aria-hidden="true" />
      ) : (
        <Timer aria-hidden="true" />
      )}
      <span className="inline-timer-label">{spec.label}</span>
      <time className="timer">{formatCountdown(remMs)}</time>
    </button>
  );
}

export function ActiveTimerDock({
  onOpenSettings,
}: {
  onOpenSettings: () => void;
}) {
  const { entries, now, permissions, start, pause, dismiss } = useTimers();
  const active = Object.values(entries).filter((e) => e.status !== "idle");
  if (!active.length) return null;

  // Sort done first, then running by soonest end, then paused
  active.sort((a, b) => {
    const rank = (s: TimerEntry["status"]) =>
      s === "done" ? 0 : s === "running" ? 1 : 2;
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return (a.endAtMs ?? Infinity) - (b.endAtMs ?? Infinity);
  });

  const needsPerms =
    permissions.isAndroid &&
    (!permissions.notifications || !permissions.exactAlarms);

  return (
    <aside className="timer-dock" aria-label="Active timers">
      {active.map((entry) => {
        const remMs =
          entry.status === "running" && entry.endAtMs !== null
            ? Math.max(0, entry.endAtMs - now)
            : entry.remainingMs;
        return (
          <div
            key={entry.id}
            className={"timer-dock-item row between timer-" + entry.status}
          >
            <div className="timer-dock-info row">
              {entry.status === "done" ? (
                <BellRing className="timer-dock-icon" aria-hidden="true" />
              ) : (
                <Timer className="timer-dock-icon" aria-hidden="true" />
              )}
              <span className="timer-dock-label">{entry.label}</span>
              <time className="timer-dock-time">
                {entry.status === "done" ? "done!" : formatCountdown(remMs)}
              </time>
            </div>
            <div className="timer-dock-actions row">
              {entry.status !== "done" && (
                <button
                  type="button"
                  className="icon"
                  aria-label={
                    entry.status === "running"
                      ? `Pause ${entry.label}`
                      : `Resume ${entry.label}`
                  }
                  onClick={() =>
                    entry.status === "running"
                      ? pause(entry.id)
                      : start(entry.id, {
                          label: entry.label,
                          seconds: entry.durationSec,
                        })
                  }
                >
                  {entry.status === "running" ? <Pause /> : <Play />}
                </button>
              )}
              <button
                type="button"
                className="icon"
                aria-label={`Dismiss ${entry.label}`}
                onClick={() => dismiss(entry.id)}
              >
                <X />
              </button>
            </div>
          </div>
        );
      })}
      {needsPerms && (
        <button
          type="button"
          className="timer-dock-perm"
          onClick={onOpenSettings}
        >
          Allow background timer alerts in Settings
        </button>
      )}
    </aside>
  );
}
