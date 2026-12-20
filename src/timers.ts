export interface TimerSpec {
  label: string;
  seconds: number;
}

export type TimerStatus = "idle" | "running" | "paused" | "done";

export interface TimerEntry {
  id: string;
  label: string;
  durationSec: number;
  remainingMs: number;
  endAtMs: number | null;
  status: TimerStatus;
}

const MAX_TIMER_SEC = 24 * 60 * 60;

export function parseDurationText(raw: string): number | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;

  // Clock format: HH:MM:SS or MM:SS
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (clock) {
    const a = Number(clock[1]);
    const b = Number(clock[2]);
    const c = clock[3] !== undefined ? Number(clock[3]) : null;
    const total = c !== null ? a * 3600 + b * 60 + c : a * 60 + b;
    return total > 0 && total <= MAX_TIMER_SEC ? total : null;
  }

  // Unit tokens: e.g. "1h 30m", "3 min 30 sec", "45s", "2.5m"
  const unitRe =
    /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g;
  let total = 0;
  let matched = 0;
  let consumed = "";
  let m: RegExpExecArray | null;
  while ((m = unitRe.exec(text)) !== null) {
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val < 0) return null;
    const unit = m[2][0];
    if (unit === "h") total += val * 3600;
    else if (unit === "m") total += val * 60;
    else total += val;
    matched++;
    consumed += m[0];
  }
  if (matched > 0) {
    const leftover = text
      .replace(unitRe, "")
      .replace(/[\s,and+&]+/g, "")
      .trim();
    if (!leftover) {
      const rounded = Math.round(total);
      return rounded > 0 && rounded <= MAX_TIMER_SEC ? rounded : null;
    }
  }
  return null;
}

function cleanLabel(raw: unknown, fallback = "timer"): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw
    .replace(/[<>\p{Cc}\u202e]/gu, "")
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

export function parseTimerFence(source: string): TimerSpec | null {
  const trimmed = source.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed, (key, value) => {
        if (["__proto__", "constructor", "prototype"].includes(key))
          throw "invalid";
        return value;
      }) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return null;
      let sec: number | null = null;
      if (
        typeof parsed.seconds === "number" &&
        Number.isFinite(parsed.seconds)
      ) {
        sec = Math.round(parsed.seconds);
      } else if (
        typeof parsed.durationSec === "number" &&
        Number.isFinite(parsed.durationSec)
      ) {
        sec = Math.round(parsed.durationSec);
      } else if (
        typeof parsed.minutes === "number" &&
        Number.isFinite(parsed.minutes)
      ) {
        sec = Math.round(parsed.minutes * 60);
      } else if (typeof parsed.duration === "string") {
        sec = parseDurationText(parsed.duration);
      }
      if (!sec || sec <= 0 || sec > MAX_TIMER_SEC) return null;
      const label = cleanLabel(parsed.label ?? parsed.title ?? parsed.name);
      return { label, seconds: sec };
    } catch {
      return null;
    }
  }

  // Plain text formats: "3m - boil noodles", "3m | boil noodles", "boil noodles: 3m", "3m"
  const line = trimmed.split(/\r?\n/)[0].trim();
  const sep = line.split(/\s*(?:\||—|–|·| - )\s*/);
  if (sep.length >= 2) {
    const firstDur = parseDurationText(sep[0]);
    if (firstDur) {
      return { label: cleanLabel(sep.slice(1).join(" · ")), seconds: firstDur };
    }
    const lastDur = parseDurationText(sep[sep.length - 1]);
    if (lastDur) {
      return {
        label: cleanLabel(sep.slice(0, -1).join(" · ")),
        seconds: lastDur,
      };
    }
  }
  const colonIdx = line.indexOf(":");
  if (colonIdx > 0 && !/^\d{1,2}:\d{2}/.test(line)) {
    const after = parseDurationText(line.slice(colonIdx + 1));
    if (after) {
      return { label: cleanLabel(line.slice(0, colonIdx)), seconds: after };
    }
  }
  const solo = parseDurationText(line);
  if (solo) return { label: "timer", seconds: solo };
  return null;
}

export function parseInlineTimer(raw: string): TimerSpec | null {
  const m = /^timer\s*:\s*(.+)$/i.exec(raw.trim());
  if (!m) return null;
  const body = m[1].trim();
  const direct = parseTimerFence(body);
  if (direct) return direct;
  // Also allow "3m boil noodles" (leading duration + label)
  const lead =
    /^(\d{1,2}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s))\s+(.+)$/i.exec(
      body,
    );
  if (lead) {
    const sec = parseDurationText(lead[1]);
    if (sec) return { label: cleanLabel(lead[2]), seconds: sec };
  }
  return null;
}

export function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatDurationLabel(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s || !parts.length) parts.push(`${s}s`);
  return parts.join(" ");
}

export function stableTimerId(
  scope: string,
  label: string,
  seconds: number,
  line: number,
): string {
  return `${scope || "draft"}:${line}:${seconds}:${label.toLowerCase().slice(0, 24)}`;
}

// Loud, piercing digital kitchen-timer alarm (offline Web Audio, no assets)
let audioCtx: AudioContext | null = null;
let chimeLoop: ReturnType<typeof setInterval> | null = null;

export function primeTimerAudio(): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") {
      void audioCtx.resume();
    }
  } catch {
    // Web Audio may be unavailable in headless or restricted environments.
  }
}

export function playAlarmBurst(): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") void audioCtx.resume();

    const now = audioCtx.currentTime;
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-10, now);
    comp.knee.setValueAtTime(6, now);
    comp.ratio.setValueAtTime(10, now);
    comp.attack.setValueAtTime(0.002, now);
    comp.release.setValueAtTime(0.08, now);
    comp.connect(audioCtx.destination);

    // Classic piercing 4-pulse digital kitchen timer cadence (C7 + E7 dual harmonic)
    const pulses = [0, 0.16, 0.32, 0.48];
    for (const offset of pulses) {
      const start = now + offset;
      const stop = start + 0.115;

      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc1.type = "square";
      osc1.frequency.setValueAtTime(2093.0, start); // C7 piercing fundamental
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(2637.02, start); // E7 bright overtone

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.85, start + 0.008);
      gain.gain.setValueAtTime(0.85, stop - 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, stop);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(comp);

      osc1.start(start);
      osc2.start(start);
      osc1.stop(stop + 0.01);
      osc2.stop(stop + 0.01);
    }

    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate([320, 120, 320, 120, 480]);
      } catch {
        // Ignore vibration failures.
      }
    }
  } catch {
    // Ignore audio errors.
  }
}

export function startTimerChime(): void {
  stopTimerChime();
  playAlarmBurst();
  let count = 0;
  chimeLoop = setInterval(() => {
    count++;
    if (count >= 80) {
      stopTimerChime();
      return;
    }
    playAlarmBurst();
  }, 1450);
}

export function stopTimerChime(): void {
  if (chimeLoop) {
    clearInterval(chimeLoop);
    chimeLoop = null;
  }
}
