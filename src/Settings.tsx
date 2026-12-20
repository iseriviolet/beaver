import { DrivePanel, type DriveProps } from "./DrivePanel";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Bell,
  Check,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  Volume2,
} from "lucide-react";
import { Sheet } from "./Sheet";
import { THEMES } from "./themes";
import type { ThemeMode } from "./contract";
import {
  openAndroidExactAlarmSettings,
  requestAndroidNotificationPermission,
  testAndroidTimerSound,
} from "./androidBridge";
import { playAlarmBurst, primeTimerAudio } from "./timers";
import { useTimers } from "./TimerWidgets";

const providers = {
  openrouter: {
    name: "OpenRouter",
    detail: "Used for conversation and Markdown drafts.",
  },
  deepgram: { name: "Deepgram", detail: "Used to transcribe voice messages." },
};
type Provider = keyof typeof providers;
const ids = Object.keys(providers) as Provider[];
export const defaultModel = "deepseek/deepseek-v4-flash";

type ModelProps = { model: string; setModel: (id: string) => void };
function ModelSettings({ model, setModel }: ModelProps) {
  const [custom, choose] = useState(model !== defaultModel);
  const [error, fail] = useState("");
  const [message, report] = useState("");
  return (
    <>
      <h3>AI assistant</h3>
      <div className="form">
        <label>
          OpenRouter model
          <select
            value={custom ? "custom" : defaultModel}
            onChange={(e) => {
              const next = e.target.value === "custom";
              choose(next);
              fail("");
              report("");
              if (!next) setModel(defaultModel);
            }}
          >
            <option value={defaultModel}>DeepSeek V4 Flash · Default</option>
            <option value="custom">Custom model ID…</option>
          </select>
        </label>
        {custom && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const id = String(
                new FormData(e.currentTarget).get("model") || "",
              ).trim();
              if (!/^[a-zA-Z0-9._:/-]{2,180}$/.test(id) || /^sk-/i.test(id))
                return fail("Enter a model ID without spaces.");
              setModel(id);
              report("Model saved");
            }}
          >
            <label>
              Custom model ID
              <div className="row">
                <input
                  name="model"
                  required
                  maxLength={180}
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={model === defaultModel ? "" : model}
                  placeholder="provider/model"
                  onInput={() => {
                    fail("");
                    report("");
                  }}
                />
                <button className="secondary" type="submit">
                  Apply
                </button>
              </div>
            </label>
            {error && (
              <span className="error" role="alert">
                {error}
              </span>
            )}
            <span className="fine" role="status">
              {message || "In use · " + model}
            </span>
          </form>
        )}
      </div>
      <p className="fine">
        Send shares your message, current document and recent conversation with
        OpenRouter and the model provider. Provider fees may apply.
      </p>
    </>
  );
}

function DeviceKeys({
  busy,
  setBusy,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [provider, select] = useState<Provider>("openrouter");
  const [keys, setKeys] = useState<Partial<Record<Provider, boolean>>>({});
  const [error, fail] = useState("");
  const [message, report] = useState("");
  const [confirming, confirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [attempt, retry] = useState(0);
  const configured = keys[provider];
  useEffect(() => {
    let active = true;
    fail("");
    for (const id of ids) {
      invoke<boolean>("key", { provider: id, update: null })
        .then((value) => {
          if (active) setKeys((old) => ({ ...old, [id]: value }));
        })
        .catch(() => {
          if (active) fail("Could not read all device keys.");
        });
    }
    return () => {
      active = false;
    };
  }, [attempt]);
  function change(id: Provider) {
    select(id);
    confirm(false);
    report("");
    if (input.current) input.current.value = "";
  }
  async function update(value: string) {
    if (busy) return;
    setBusy(true);
    report("");
    confirm(false);
    try {
      const stored = await invoke<boolean>("key", { provider, update: value });
      setKeys((old) => ({ ...old, [provider]: stored }));
      input.current!.value = "";
      report(stored ? "Saved on this device" : "Key removed");
      fail("");
    } catch {
      fail("Could not update this key. Check device storage and try again.");
    } finally {
      setBusy(false);
    }
  }
  const info = providers[provider];
  return (
    <>
      <h3 className="row">
        <LockKeyhole />
        Device keys
      </h3>
      <p>
        {/Windows/i.test(navigator.userAgent)
          ? "Windows Credential Manager keeps your keys on this PC."
          : "Beaver keeps your keys in encrypted storage on this device."}{" "}
        A checkmark means a key is stored. Saving a key makes no provider
        request.
      </p>
      {error && (
        <div className="notice error" role="alert">
          {error}{" "}
          <button
            className="text-link"
            disabled={busy}
            onClick={() => retry(attempt + 1)}
          >
            Check vault again
          </button>
        </div>
      )}
      <div
        className="provider-pills"
        role="group"
        aria-label="Configured providers"
      >
        {ids.map((id) => (
          <button
            key={id}
            disabled={busy}
            className={"provider-pill" + (keys[id] ? " configured" : "")}
            aria-pressed={provider === id}
            onClick={() => change(id)}
          >
            {keys[id] && <Check aria-label="Configured" />}
            {providers[id].name}
          </button>
        ))}
      </div>
      <section className="keyfield" aria-label="Manage provider API key">
        <div className="form">
          <label>
            Provider
            <select
              disabled={busy}
              value={provider}
              onChange={(e) => change(e.target.value as Provider)}
            >
              {ids.map((id) => (
                <option key={id} value={id}>
                  {providers[id].name}
                  {keys[id] ? " · Configured" : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row between">
          <label htmlFor="provider-api-key">{info.name} API key</label>
          <span className={"fine" + (configured ? " green" : "")}>
            {configured === undefined
              ? error
                ? "Unavailable"
                : "Checking…"
              : configured
                ? "Configured"
                : "Not configured"}
          </span>
        </div>
        <div className="fine">{info.detail}</div>
        <form
          className="row"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const value = input.current!.value.trim();
            if (value) void update(value);
          }}
        >
          <input
            id="provider-api-key"
            ref={input}
            type="password"
            autoComplete="new-password"
            autoCapitalize="off"
            spellCheck={false}
            required
            pattern=".*\S.*"
            maxLength={1024}
            disabled={busy || configured === undefined}
            placeholder={
              configured
                ? "Enter a replacement key"
                : "Paste your " + info.name + " key"
            }
          />
          <button
            type="submit"
            className="primary"
            disabled={busy || configured === undefined}
          >
            {configured ? "Replace" : "Save"}
          </button>
        </form>
        <div className="row between wrap">
          <span className="fine green" role="status">
            {busy
              ? "Working…"
              : message && (
                  <span className="row">
                    <Check />
                    {message}
                  </span>
                )}
          </span>
          {confirming ? (
            <div className="row">
              <button className="text-link error" onClick={() => update("")}>
                Confirm removal
              </button>
              <button className="text-link" onClick={() => confirm(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              className="text-link"
              disabled={busy || !configured}
              onClick={() => confirm(true)}
            >
              Remove
            </button>
          )}
        </div>
      </section>
    </>
  );
}

function TimerPermissionsSection() {
  const { permissions, refreshPermissions } = useTimers();
  const [webPerm, setWebPerm] = useState<string>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "unsupported",
  );

  useEffect(() => {
    refreshPermissions();
  }, [refreshPermissions]);

  if (permissions.isAndroid) {
    return (
      <>
        <h3 className="row">
          <Bell />
          Background timers
        </h3>
        <p className="fine">
          Allow notifications and exact alarms so recipe timers keep counting
          down on your lock screen and alert you even when Beaver is minimized.
        </p>
        <div className="perm-card">
          <div className="perm-row row between">
            <span>
              <strong>Notifications</strong>
              <span className="fine">
                {permissions.notifications
                  ? "Allowed · lock-screen countdown and completion alert"
                  : "Needed to show running timers and finish alerts"}
              </span>
            </span>
            {permissions.notifications ? (
              <span className="fine green row">
                <Check /> Ready
              </span>
            ) : (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  requestAndroidNotificationPermission();
                  setTimeout(refreshPermissions, 600);
                }}
              >
                Allow
              </button>
            )}
          </div>
          <div className="perm-row row between">
            <span>
              <strong>Exact alarms</strong>
              <span className="fine">
                {permissions.exactAlarms
                  ? "Allowed · fires on time even in battery saver"
                  : "Optional · prevents Android Doze delays"}
              </span>
            </span>
            {permissions.exactAlarms ? (
              <span className="fine green row">
                <Check /> Ready
              </span>
            ) : (
              <button
                type="button"
                className="secondary"
                onClick={() => openAndroidExactAlarmSettings()}
              >
                Open settings
              </button>
            )}
          </div>
          <div className="row between wrap">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                if (!testAndroidTimerSound()) {
                  primeTimerAudio();
                  playAlarmBurst();
                }
              }}
            >
              <Volume2 />
              Test alarm sound
            </button>
            <button
              type="button"
              className="text-link"
              onClick={refreshPermissions}
            >
              <RefreshCw />
              Refresh status
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <h3 className="row">
        <Bell />
        Background timers
      </h3>
      <p className="fine">
        Active timers continue running in the background when Beaver is
        minimized, ring loudly until dismissed, and highlight the taskbar.
      </p>
      <div className="row wrap">
        <button
          type="button"
          className="secondary"
          onClick={() => {
            primeTimerAudio();
            playAlarmBurst();
          }}
        >
          <Volume2 />
          Test alarm sound
        </button>
        {webPerm === "default" && (
          <button
            type="button"
            className="text-link"
            onClick={() => {
              void Notification.requestPermission()
                .then((res) => setWebPerm(res))
                .catch(() => {});
            }}
          >
            <Bell />
            Enable desktop notifications
          </button>
        )}
      </div>
    </>
  );
}

export function Settings({
  theme,
  setTheme,
  model,
  setModel,
  close,
  initial,
  locked,
  draft,
  onLibrary,
}: ModelProps &
  DriveProps & {
    theme: ThemeMode;
    setTheme: (id: ThemeMode) => void;
    close: () => void;
    initial: "preferences" | "keys" | "backups";
  }) {
  const [tab, select] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [guarded, guard] = useState(false);
  function switchTo(next: typeof tab) {
    if (busy || guarded) return;
    select(next);
    document.querySelector("dialog.drawer")?.scrollTo(0, 0);
  }
  return (
    <Sheet title="Settings" drawer close={close} disabled={busy || guarded}>
      <div className="row tabs settings-tabs">
        <button
          disabled={busy || guarded}
          aria-pressed={tab === "preferences"}
          onClick={() => switchTo("preferences")}
        >
          Preferences
        </button>
        <button
          disabled={busy || guarded}
          aria-pressed={tab === "keys"}
          onClick={() => switchTo("keys")}
        >
          API keys
        </button>
        <button
          disabled={busy || guarded}
          aria-pressed={tab === "backups"}
          onClick={() => switchTo("backups")}
        >
          Backups
        </button>
      </div>
      {tab === "preferences" ? (
        <>
          <h3>Appearance</h3>
          <div className="theme-grid" role="group" aria-label="Color theme">
            {THEMES.map((item) => (
              <button
                key={item.id}
                className="theme-card"
                aria-pressed={theme === item.id}
                onClick={() => setTheme(item.id)}
              >
                <span className="theme-swatches" aria-hidden>
                  {item.swatches.map((hex) => (
                    <span key={hex} style={{ background: hex }} />
                  ))}
                </span>
                <span className="theme-card-copy">
                  <span className="row between">
                    <strong>{item.name}</strong>
                    {theme === item.id && (
                      <Check className="accent" aria-hidden />
                    )}
                  </span>
                  <span className="fine">{item.tagline}</span>
                </span>
              </button>
            ))}
          </div>
          <h3>Transcription</h3>
          <p className="fine">
            Deepgram Nova-3 transcribes up to 60 seconds of audio at a time.
            Stopping a recording sends it to Deepgram. You can edit the
            transcript before sending your message.
          </p>
          <button className="text-link" onClick={() => switchTo("keys")}>
            <KeyRound />
            Manage device keys
          </button>
          <ModelSettings model={model} setModel={setModel} />
          <TimerPermissionsSection />
        </>
      ) : tab === "keys" ? (
        <DeviceKeys busy={busy} setBusy={setBusy} />
      ) : (
        <DrivePanel
          onLibrary={onLibrary}
          draft={draft}
          locked={locked}
          setBusy={setBusy}
          guard={guard}
        />
      )}
    </Sheet>
  );
}
