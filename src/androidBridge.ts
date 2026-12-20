export interface AndroidTimerPermissions {
  isAndroid: boolean;
  notifications: boolean;
  exactAlarms: boolean;
}

export interface AndroidTimerEvent {
  action: "pause" | "cancel" | "dismiss" | "done";
  id: string;
  atMs: number;
}

export type AndroidVoiceStartResult =
  | { ok: true }
  | { ok: false; error: string };

export type AndroidVoiceStopResult =
  | { ok: true; mime: string; audio: number[] }
  | { ok: false; error: string };

type BeaverAndroidNative = {
  scheduleTimer?: (id: string, label: string, endAtMs: number) => void;
  cancelTimer?: (id: string) => void;
  dismissAlert?: (id: string) => void;
  testTimerSound?: () => void;
  getPermissionStatus?: () => string;
  requestNotificationPermission?: () => void;
  openExactAlarmSettings?: () => void;
  drainTimerEvents?: () => string;
  startVoiceRecording?: () => string;
  stopVoiceRecording?: () => string;
  cancelVoiceRecording?: () => void;
};

function bridge(): BeaverAndroidNative | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { BeaverAndroid?: BeaverAndroidNative })
    .BeaverAndroid;
}

export function isAndroidNative(): boolean {
  return !!bridge();
}

export function hasAndroidVoiceRecorder(): boolean {
  const b = bridge();
  return !!(b?.startVoiceRecording && b?.stopVoiceRecording);
}

export function startAndroidVoiceRecording(): AndroidVoiceStartResult {
  const b = bridge();
  if (!b?.startVoiceRecording) {
    return { ok: false, error: "Android recorder unavailable." };
  }
  try {
    const parsed = JSON.parse(b.startVoiceRecording()) as {
      ok?: boolean;
      error?: string;
    };
    if (parsed.ok) return { ok: true };
    return {
      ok: false,
      error: parsed.error || "Could not open Android microphone.",
    };
  } catch {
    return { ok: false, error: "Could not start Android voice recording." };
  }
}

export function stopAndroidVoiceRecording(): AndroidVoiceStopResult {
  const b = bridge();
  if (!b?.stopVoiceRecording) {
    return { ok: false, error: "Android recorder unavailable." };
  }
  try {
    const parsed = JSON.parse(b.stopVoiceRecording()) as {
      ok?: boolean;
      mime?: string;
      base64?: string;
      error?: string;
    };
    if (!parsed.ok || !parsed.base64) {
      return {
        ok: false,
        error: parsed.error || "No audio captured.",
      };
    }
    const bin = atob(parsed.base64);
    const bytes = new Array<number>(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { ok: true, mime: parsed.mime || "audio/mp4", audio: bytes };
  } catch {
    return { ok: false, error: "Could not read Android audio recording." };
  }
}

export function cancelAndroidVoiceRecording(): void {
  try {
    bridge()?.cancelVoiceRecording?.();
  } catch {
    // Ignore native bridge errors outside Android.
  }
}

export function testAndroidTimerSound(): boolean {
  const b = bridge();
  if (!b?.testTimerSound) return false;
  try {
    b.testTimerSound();
    return true;
  } catch {
    return false;
  }
}

export function getAndroidTimerPermissions(): AndroidTimerPermissions {
  const b = bridge();
  if (!b?.getPermissionStatus) {
    return { isAndroid: false, notifications: true, exactAlarms: true };
  }
  try {
    const parsed = JSON.parse(
      b.getPermissionStatus(),
    ) as Partial<AndroidTimerPermissions>;
    return {
      isAndroid: true,
      notifications: !!parsed.notifications,
      exactAlarms: !!parsed.exactAlarms,
    };
  } catch {
    return { isAndroid: true, notifications: false, exactAlarms: false };
  }
}

export function requestAndroidNotificationPermission(): void {
  try {
    bridge()?.requestNotificationPermission?.();
  } catch {
    // Ignore native bridge errors outside Android.
  }
}

export function openAndroidExactAlarmSettings(): void {
  try {
    bridge()?.openExactAlarmSettings?.();
  } catch {
    // Ignore native bridge errors outside Android.
  }
}

export function scheduleAndroidTimer(
  id: string,
  label: string,
  endAtMs: number,
): void {
  try {
    bridge()?.scheduleTimer?.(id, label || "Timer", Math.round(endAtMs));
  } catch {
    // Ignore native bridge errors outside Android.
  }
}

export function cancelAndroidTimer(id: string): void {
  try {
    bridge()?.cancelTimer?.(id);
  } catch {
    // Ignore native bridge errors outside Android.
  }
}

export function dismissAndroidAlert(id: string): void {
  try {
    bridge()?.dismissAlert?.(id);
  } catch {
    // Ignore native bridge errors outside Android.
  }
}

const VALID_ACTIONS = new Set(["pause", "cancel", "dismiss", "done"]);

export function drainAndroidTimerEvents(): AndroidTimerEvent[] {
  try {
    const raw = bridge()?.drainTimerEvents?.();
    if (!raw || raw === "[]") return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: AndroidTimerEvent[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (typeof row.action !== "string" || !VALID_ACTIONS.has(row.action))
        continue;
      if (typeof row.id !== "string" || !row.id) continue;
      const atMs =
        typeof row.atMs === "number" && Number.isFinite(row.atMs)
          ? row.atMs
          : Date.now();
      out.push({
        action: row.action as AndroidTimerEvent["action"],
        id: row.id,
        atMs,
      });
    }
    return out;
  } catch {
    return [];
  }
}
