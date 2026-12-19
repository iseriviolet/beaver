import { useState, useLayoutEffect, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  FileText,
  HardDrive,
  MessageCircle,
  Mic,
  PenLine,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { Mark } from "./woodcut";
import {
  Library,
  Navigation,
  MobileHeader,
  SearchSheet,
  blank,
  type Doc,
  type Page,
  type OpenDocument,
  type Mode,
} from "./Library";
import { Sheet, IconButton } from "./Sheet";
import { Settings, defaultModel } from "./Settings";
import { DocumentPaper } from "./DocumentPaper";
import { ActiveTimerDock, TimerProvider } from "./TimerWidgets";
import type { ThemeMode } from "./contract";
import { formatNotes, splitReply, title } from "./model";
import "@fontsource-variable/dm-sans/standard.css";
import "@fontsource-variable/source-serif-4/standard.css";
import "./base.css";
import "./responsive.css";
import "./themes.css";
import "./visuals.css";
import "./timers.css";
import "./style.css";

type Turn = {
  role: "user" | "assistant";
  content: string;
  updatedDraft?: boolean;
};
type Modal = "search" | "preferences" | "keys" | "backups" | null;
type MobilePane = "primary" | "preview";

function rememberOrder(docs: Doc[]) {
  try {
    localStorage.recent = JSON.stringify(docs.slice(0, 6).map((d) => d.id));
  } catch {
    /* A full preferences store must not interrupt a document save. */
  }
  return docs;
}
function ordered(docs: Doc[]) {
  let recent: string[] = [];
  try {
    const saved = JSON.parse(localStorage.recent || "[]");
    if (Array.isArray(saved)) recent = saved;
  } catch {
    /* Ignore a malformed recent list. */
  }
  const rank = (doc: Doc) =>
    recent.includes(doc.id) ? recent.indexOf(doc.id) : recent.length;
  return docs.sort(
    (a, b) => rank(a) - rank(b) || title(a.md).localeCompare(title(b.md)),
  );
}

function App() {
  const [paste, pasting] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(
    (localStorage.theme || "dark") as ThemeMode,
  );
  const [model, setModel] = useState(localStorage.model || defaultModel);

  const [docs, setDocs] = useState<Doc[]>([]);
  const [compact, collapse] = useState(localStorage.compact === "true");
  const [page, go] = useState<Page>("home");
  const [mode, view] = useState<Mode>("read");
  const [pane, setPane] = useState<MobilePane>("primary");
  const [draftUpdated, setDraftUpdated] = useState(false);
  const [modal, show] = useState<Modal>(null);
  const [pending, ask] = useState<(() => void) | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [doc, select] = useState(blank),
    [md, edit] = useState("");
  const [turns, chat] = useState<Turn[]>([]),
    [input, type] = useState(""),
    [undo, remember] = useState<string | null>(null);
  const [error, warn] = useState(""),
    [busy, wait] = useState(""),
    [recording, record] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const locked = !!busy || recording;

  const dirty = md !== doc.md;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.theme && root.dataset.theme !== theme)
      root.classList.add("theme-switching");
    root.dataset.theme = theme;
    localStorage.theme = theme;
    const timer = setTimeout(
      () => root.classList.remove("theme-switching"),
      260,
    );
    return () => clearTimeout(timer);
  }, [theme]);
  useEffect(() => {
    invoke<Doc[]>("list")
      .then((items) => setDocs(ordered(items)))
      .catch((e) => warn(String(e)));
  }, []);
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [turns, mode, pane]);
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (![",", "k", "s"].includes(key)) return;
      e.preventDefault();
      if (modal || pending || e.repeat) return;
      if (key === ",") show("preferences");
      if (locked) return;
      if (key === "k") show("search");
      if (key === "s" && page === "document" && dirty && md.trim()) save();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  function switchMode(next: Mode) {
    view(next);
    setPane("primary");
    setDraftUpdated(false);
  }
  function navigate(action: () => void) {
    if (locked) return;
    show(null);
    const next = () => {
      warn("");
      window.scrollTo(0, 0);
      action();
    };
    if (page === "document" && (dirty || input || turns.length))
      ask(() => next);
    else next();
  }
  const open: OpenDocument = (item, tab, content = item.md, notes = false) => {
    if (page === "document" && item.id && item.id === doc.id) {
      show(null);
      switchMode(tab);
      return;
    }
    navigate(() => {
      if (item.id)
        setDocs(rememberOrder([item, ...docs.filter((d) => d.id !== item.id)]));
      pasting(notes);
      select(item);
      edit(content);
      switchMode(tab);
      go("document");
      chat([]);
      type("");
      remember(null);
    });
  };
  function leave(next: "home" | "library") {
    navigate(() => {
      select(blank);
      edit("");
      chat([]);
      type("");
      remember(null);
      pasting(false);
      setPane("primary");
      setDraftUpdated(false);
      go(next);
    });
  }
  const home = () => leave("home");
  const library = () => leave("library");
  const talk = () =>
    page === "document" ? switchMode("talk") : open(blank, "talk");
  const close = () => show(null);
  const nav = {
    locked,
    home,
    search: () => show("search"),
    settings: () => show("preferences"),
  };
  async function run(label: string, action: () => Promise<void>) {
    wait(label);
    warn("");
    try {
      await action();
    } catch (e) {
      warn(String(e));
    } finally {
      wait("");
    }
  }
  function save(copy = false) {
    void run("Saving…", async () => {
      const id = copy || !doc.id ? crypto.randomUUID() : doc.id;
      await invoke("save", { id, md, previous: id === doc.id ? doc.md : null });
      const saved = { id, md, progress: id === doc.id ? doc.progress : {} };
      setDocs(rememberOrder([saved, ...docs.filter((d) => d.id !== id)]));
      select(saved);
      switchMode("read");
      remember(null);
    });
  }
  function check(progress: Doc["progress"]) {
    void run("Saving…", async () => {
      await invoke("progress", { id: doc.id, state: progress });
      const updated = { ...doc, progress };
      select(updated);
      setDocs(docs.map((d) => (d.id === doc.id ? updated : d)));
    });
  }
  function send() {
    const wasPaste = paste;
    void run("Drafting…", async () => {
      const result = splitReply(
        await invoke<string>("draft", {
          model,
          md,
          history: turns.slice(-12).map(({ role, content }) => ({ role, content })),
          instruction: wasPaste ? formatNotes(input) : input,
        }),
      );
      pasting(false);
      chat([
        ...turns,
        { role: "user", content: input },
        {
          role: "assistant",
          content: result.reply,
          updatedDraft: !!result.document,
        },
      ]);
      type("");
      if (result.document) {
        remember(md);
        edit(result.document);
        if (wasPaste) {
          setPane("preview");
          setDraftUpdated(false);
        } else {
          setDraftUpdated(true);
        }
      }
    });
  }
  function mic() {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    void run("Opening microphone…", async () => {
      if (!window.MediaRecorder || !navigator.mediaDevices)
        throw Error("Microphone unavailable in this webview.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
      try {
        const r = new MediaRecorder(stream),
          chunks: Blob[] = [];
        recorder.current = r;
        r.ondataavailable = (e) => chunks.push(e.data);
        r.onstop = () => {
          stopTracks();
          record(false);
          void run("Transcribing…", async () => {
            const audio = Array.from(
              new Uint8Array(await new Blob(chunks).arrayBuffer()),
            );
            const text = await invoke<string>("transcribe", {
              audio,
              mime: r.mimeType.split(";")[0],
            });
            type((old) => (old + " " + text).trim());
          });
        };
        r.start();
        record(true);
        setTimeout(() => {
          if (r.state === "recording") r.stop();
        }, 60000);
      } catch (e) {
        stopTracks();
        throw e;
      }
    });
  }

  const heading =
    page === "home"
      ? "Home"
      : page === "library"
        ? "Library"
        : mode === "talk"
          ? "Assistant"
          : doc.id
            ? "Document"
            : "New document";
  const openPreview = () => {
    setPane("preview");
    setDraftUpdated(false);
  };
  return (
    <>
      <div className={compact ? "app compact" : "app"}>
        <Navigation
          {...nav}
          compact={compact}
          collapse={collapse}
          page={page}
          current={doc.id}
          mode={mode}
          docs={docs}
          open={open}
          library={library}
          talk={talk}
        />
        <main>
          <div className={"page" + (page === "document" ? " page-document" : "")}>
            <header>
              <MobileHeader {...nav} />
              <div className="page-heading row between">
                <div className="row title-date">
                  <h1>{heading}</h1>
                  {page === "home" && (
                    <span className="date">
                      {new Date().toLocaleDateString("en-US", {
                        weekday: "long",
                        month: "long",
                        day: "numeric",
                      })}
                    </span>
                  )}
                </div>
                <div className="row tools">
                  <button
                    title="Open Drive backups"
                    onClick={() => show("backups")}
                    className={
                      "sync-pill" +
                      (dirty && page === "document" ? " offline" : "")
                    }
                  >
                    <HardDrive />
                    {page !== "document"
                      ? "Local library"
                      : busy === "Saving…"
                        ? busy
                        : dirty || !doc.id
                          ? "Unsaved draft"
                          : "Saved locally"}
                  </button>
                </div>
              </div>
            </header>
            {error && (
              <div className="notice row between error" role="alert">
                <span>{error}</span>
                {error.includes("key in Settings") && (
                  <button className="text-link" onClick={() => show("keys")}>
                    API keys
                  </button>
                )}
                <IconButton icon={X} label="Dismiss" onClick={() => warn("")} />
              </div>
            )}
            <input
              type="file"
              hidden
              aria-label="Import Markdown"
              accept=".md,.markdown,.txt"
              ref={file}
              onChange={async (e) => {
                const item = e.target.files?.[0];
                e.target.value = "";
                if (!item) return;
                try {
                  open(blank, "read", await item.text());
                } catch {
                  warn("Could not read this file.");
                }
              }}
            />
            {page !== "document" ? (
              <Library
                key={page}
                theme={theme}
                home={page === "home"}
                docs={docs}
                open={open}
                library={library}
                importFile={() => file.current?.click()}
              />
            ) : (
              <>
                <div className="row between wrap workspace-head">
                  <button className="back" onClick={library} disabled={locked}>
                    <ArrowLeft />
                    Library
                  </button>
                  <div className="row wrap save-actions">
                    {undo !== null && (
                      <button
                        className="text-link"
                        disabled={locked}
                        onClick={() => {
                          edit(undo);
                          remember(null);
                        }}
                      >
                        <RotateCcw />
                        Undo draft
                      </button>
                    )}
                    {doc.id && (
                      <button
                        className="secondary"
                        disabled={locked || !md.trim()}
                        onClick={() => save(true)}
                      >
                        Save copy
                      </button>
                    )}
                    <button
                      className="primary"
                      disabled={locked || !dirty || !md.trim()}
                      title="Save (Ctrl S)"
                      onClick={() => save()}
                    >
                      {dirty || !doc.id ? "Save" : "Saved"}
                    </button>
                  </div>
                </div>
                <div className="section-head row between doc-mode-bar">
                  <div
                    className="tabs row"
                    role="group"
                    aria-label="Document mode"
                  >
                    <button
                      aria-pressed={mode === "read"}
                      onClick={() => switchMode("read")}
                      disabled={locked}
                    >
                      <BookOpen />
                      Read
                    </button>
                    <button
                      aria-pressed={mode === "edit"}
                      onClick={() => switchMode("edit")}
                      disabled={locked}
                    >
                      <PenLine />
                      Edit
                    </button>
                    <button
                      aria-pressed={mode === "talk"}
                      onClick={() => switchMode("talk")}
                      disabled={locked}
                    >
                      <MessageCircle />
                      Ask Beaver
                    </button>
                  </div>
                </div>
                {mode !== "read" && (
                  <div
                    className="pane-switch"
                    role="group"
                    aria-label="Workspace view"
                  >
                    <button
                      type="button"
                      aria-pressed={pane === "primary"}
                      onClick={() => setPane("primary")}
                    >
                      {mode === "talk" ? <MessageCircle /> : <PenLine />}
                      {mode === "talk" ? "Chat" : "Markdown"}
                    </button>
                    <button
                      type="button"
                      aria-pressed={pane === "preview"}
                      onClick={openPreview}
                    >
                      <FileText />
                      Preview
                      {draftUpdated && (
                        <span className="pane-dot" aria-label="Draft updated" />
                      )}
                    </button>
                  </div>
                )}
                <div
                  className={mode === "read" ? "reading" : "workspace"}
                  data-pane={pane}
                >
                  {mode === "edit" && (
                    <textarea
                      disabled={locked}
                      className="editor"
                      aria-label="Markdown"
                      placeholder="# title"
                      value={md}
                      onChange={(e) => edit(e.target.value)}
                    />
                  )}
                  {mode === "talk" && (
                    <section className="conversation">
                      <div className="feed" ref={feed}>
                        {!turns.length && (
                          <div className="welcome">
                            <Mark />
                            <h2>{paste ? "Paste notes" : "Talk to Beaver"}</h2>
                            <p>
                              {paste
                                ? "Paste a rough recipe, checklist or manual to turn it into an editable draft."
                                : md
                                  ? "What would you like to change in this document?"
                                  : "Describe a recipe, checklist or guide. You can review the draft before saving it."}
                            </p>
                            <button
                              className="text-link"
                              onClick={() => show("keys")}
                            >
                              Manage API keys
                            </button>
                          </div>
                        )}
                        {turns.map((t, i) =>
                          t.role === "user" ? (
                            <p key={i} className="bubble">
                              {t.content}
                            </p>
                          ) : (
                            <div key={i} className="reply">
                              <div className="row byline">
                                <Mark />
                                beaver
                              </div>
                              <div className="reply-body">
                                <DocumentPaper
                                  md={t.content}
                                  docId={`reply-${i}`}
                                  theme={theme}
                                />
                              </div>
                              {t.updatedDraft && (
                                <button
                                  type="button"
                                  className="draft-jump"
                                  onClick={openPreview}
                                >
                                  <FileText />
                                  View updated draft
                                  <ArrowRight />
                                </button>
                              )}
                            </div>
                          ),
                        )}
                      </div>
                      <div className="question">
                        <textarea
                          aria-label="Message"
                          rows={paste ? 5 : 2}
                          disabled={locked}
                          placeholder={
                            paste ? "Paste your notes here…" : "Ask Beaver…"
                          }
                          value={input}
                          onChange={(e) => type(e.target.value)}
                          onKeyDown={(e) => {
                            if (
                              (e.ctrlKey || e.metaKey) &&
                              e.key === "Enter" &&
                              !locked &&
                              input.trim() &&
                              model.trim()
                            ) {
                              e.preventDefault();
                              send();
                            }
                          }}
                        />
                        <div className="row between wrap">
                          <button
                            className={
                              "mic-pill" + (recording ? " is-recording" : "")
                            }
                            disabled={!!busy}
                            onClick={mic}
                          >
                            {recording ? (
                              <>
                                <Square />
                                Stop
                              </>
                            ) : (
                              <>
                                <Mic />
                                Record
                              </>
                            )}
                          </button>
                          <span role="status" className="fine composer-status">
                            {busy}
                          </span>
                          <button
                            className="primary"
                            disabled={locked || !input.trim() || !model.trim()}
                            onClick={send}
                          >
                            <ArrowUp />
                            {paste ? "Create draft" : "Send"}
                          </button>
                        </div>
                      </div>
                      <p className="fine composer-note">
                        Voice uses Deepgram (up to 60s). Send shares your draft
                        with OpenRouter.
                      </p>
                    </section>
                  )}
                  <article className="paper" aria-label="Document preview">
                    {!md && (
                      <p className="fine">
                        Your document preview will appear here.
                      </p>
                    )}
                    <DocumentPaper
                      md={md}
                      docId={doc.id}
                      theme={theme}
                      progress={doc.progress}
                      interactiveTasks={!locked && !dirty && !!doc.id}
                      onToggleTask={(id, nextChecked) =>
                        check({ ...doc.progress, [id]: nextChecked })
                      }
                    />
                    {doc.id &&
                      !dirty &&
                      Object.keys(doc.progress).length > 0 && (
                        <button
                          className="text-link reset-progress"
                          disabled={locked}
                          onClick={() => check({})}
                        >
                          Reset progress
                        </button>
                      )}
                  </article>
                </div>
              </>
            )}
          </div>
        </main>
      </div>
      <ActiveTimerDock onOpenSettings={() => show("preferences")} />
      {modal === "search" && (
        <SearchSheet docs={docs} open={open} close={close} />
      )}
      {(modal === "preferences" || modal === "keys" || modal === "backups") && (
        <Settings
          initial={modal}
          locked={locked}
          draft={page === "document" && dirty}
          onLibrary={(items) => setDocs(ordered(items))}
          close={close}
          theme={theme}
          setTheme={setTheme}
          model={model}
          setModel={(id) => {
            localStorage.model = id;
            setModel(id);
          }}
        />
      )}
      {pending && (
        <Sheet title="Leave this document?" close={() => ask(null)}>
          <p>Unsaved edits and this conversation will be cleared.</p>
          <div className="row between">
            <button
              className="secondary"
              data-initial
              onClick={() => ask(null)}
            >
              Keep working
            </button>
            <button
              className="primary"
              onClick={() => {
                ask(null);
                pending();
              }}
            >
              Leave
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <TimerProvider>
    <App />
  </TimerProvider>,
);
