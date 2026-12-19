import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cloud, CloudUpload, Copy, LockKeyhole, RefreshCw } from "lucide-react";
import type { Doc } from "./Library";
import { title } from "./model";
import { planImport, reviewText } from "./backup";
import "./drive.css";

type Pair = { pairing: string; signing: string };
type Version = { id: string; created: string; bytes: number };
type Inventory = { versions: Version[]; count: number; bytes: number };
import script from "../bridge/Code.gs";
import manifest from "../bridge/appsscript.json";

function CopyField({
  title,
  text,
  secret = false,
  defaultOpen = false,
}: {
  title: string;
  text: string;
  secret?: boolean;
  defaultOpen?: boolean;
}) {
  const [show, reveal] = useState(defaultOpen);
  const [message, note] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      note("Copied");
    } catch {
      reveal(true);
      note("Select and copy the text below.");
      requestAnimationFrame(() => {
        field.current?.focus();
        field.current?.select();
      });
    }
  }
  return (
    <div className="copy-field">
      <div className="row between">
        <button
          type="button"
          className="text-link"
          aria-expanded={show}
          onClick={() => reveal(!show)}
        >
          {show ? "Hide" : "View"} {title}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={copy}
          aria-label={"Copy " + title}
        >
          <Copy /> {message === "Copied" ? "Copied" : "Copy"}
        </button>
      </div>
      {message && message !== "Copied" && (
        <span className="fine" role="status">
          {message}
        </span>
      )}
      {show && (
        <textarea
          readOnly
          ref={field}
          aria-label={title}
          value={text}
          rows={secret ? 3 : 6}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </div>
  );
}

export function PairingSetup({
  codes,
  confirmed,
  guardNotice,
  onConfirm,
  generate,
  dismiss,
}: {
  codes: Pair | null;
  confirmed: boolean;
  guardNotice: string;
  onConfirm: (v: boolean) => void;
  generate: () => void;
  dismiss: () => void;
}) {
  const showNotice = !!guardNotice && !confirmed;
  return (
    <details className="bridge-setup" open={!!codes || undefined}>
      <summary>Set up a new bridge</summary>
      <p>
        Create a separate project for Beaver. Leave your Moose deployment
        unchanged. For another device, use the same address and pairing code.
      </p>
      {!codes ? (
        <button type="button" className="secondary" onClick={generate}>
          <LockKeyhole /> Generate private codes
        </button>
      ) : (
        <>
          <b>1. Save your pairing code</b>
          <p>
            Keep it in a password manager. It unlocks your backups and will not
            be shown again after you dismiss or connect.
          </p>
          <CopyField title="pairing code" text={codes.pairing} secret />
          <label
            className={
              "confirm-save row" + (showNotice ? " needs-attention" : "")
            }
            htmlFor="saved-pairing"
          >
            <input
              id="saved-pairing"
              type="checkbox"
              checked={confirmed}
              aria-describedby={showNotice ? "saved-pairing-notice" : undefined}
              onChange={(e) => onConfirm(e.target.checked)}
            />
            <span>I saved the pairing code somewhere safe</span>
          </label>
          {showNotice && (
            <p
              id="saved-pairing-notice"
              className="pairing-guard-notice"
              role="alert"
            >
              {guardNotice}
            </p>
          )}
          <b>2. Create a project at script.google.com</b>
          <p>
            Paste the first file into Code.gs. In project settings, show the
            manifest, then replace appsscript.json with the second file. Save
            both.
          </p>
          <CopyField title="Code.gs" text={script} />
          <CopyField
            title="appsscript.json"
            text={JSON.stringify(manifest, null, 2)}
          />
          <b>3. Add the script property</b>
          <p>
            In project settings, add <code>BEAVER_SIGNING_KEY</code> with this
            signing key. Keep both codes private.
          </p>
          <CopyField title="signing key" text={codes.signing} secret />
          <b>4. Authorize and deploy</b>
          <p>
            Run <code>setup</code> in the editor. Review Google&apos;s
            permissions for app files and external connections. Choose Deploy →
            New deployment → Web app. Execute as me and select Anyone. The
            address can receive public requests. The script verifies a signature
            before any Drive access.
          </p>
          <p>
            Paste the /exec address below. The pairing code is already filled
            in.
          </p>
          <button
            type="button"
            className="text-link"
            disabled={!confirmed}
            onClick={dismiss}
          >
            Hide generated codes
          </button>
        </>
      )}
    </details>
  );
}

function size(n: number) {
  return n < 1024
    ? n + " B"
    : n < 1048576
      ? (n / 1024).toFixed(1) + " KiB"
      : (n / 1048576).toFixed(1) + " MiB";
}

const errors: Record<string, string> = {
  auth: "Check the pairing code, BEAVER_SIGNING_KEY and your device clock.",
  pairing:
    "Use a Google Apps Script URL ending in /exec and a 64-character Beaver pairing code.",
  deploy:
    "Check the deployment URL and web app access. Use the deployed /exec address.",
  drive:
    "Google Drive could not complete this request. Check the script permissions and quota.",
  network: "Could not reach Drive. Refresh the list before retrying an upload.",
  vault: "Could not access secure storage on this device.",
  empty: "Save a document before backing up.",
  invalid: "This library or backup is not a supported Beaver snapshot.",
  large:
    "This library exceeds the backup limit of 2 MiB compressed or 16 MiB uncompressed.",
  busy: "The bridge is busy. Try again shortly.",
  folder:
    "Check that the Beaver folder and its backups are private, owned by you and outside the trash.",
  budget: "The bridge storage limit has been reached.",
  missing: "This backup is no longer available. Refresh the list.",
  changed: "The library changed. Review the backup again.",
  decrypt:
    "Could not open this backup. Check the pairing code or try another backup.",
  storage:
    "The import stopped. Check local storage, then review again. Already imported files will be skipped.",
  unpaired: "Connect this device first.",
};
export type DriveProps = {
  onLibrary: (docs: Doc[]) => void;
  draft: boolean;
  locked: boolean;
};
export function DrivePanel({
  onLibrary,
  draft,
  locked,
  setBusy,
  guard,
}: DriveProps & {
  setBusy: (active: boolean) => void;
  guard: (active: boolean) => void;
}) {
  const [paired, setPaired] = useState<boolean | null>(null);
  const [codes, setCodes] = useState<Pair | null>(null);
  const [confirmed, confirm] = useState(false);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [review, preview] = useState<
    (ReturnType<typeof planImport> & { version: Version }) | null
  >(null);
  const [includeCopies, include] = useState(true);
  const [error, fail] = useState("");
  const [status, report] = useState("");
  const [busy, working] = useState(false);
  const [forget, disconnect] = useState(false);
  const url = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const scroll = () => panel.current?.closest("dialog")?.scrollTo(0, 0);
  useEffect(() => {
    let active = true;
    invoke<boolean>("bridge_status")
      .then((value) => {
        if (active) setPaired(value);
      })
      .catch(() => {
        if (active) fail(errors.vault);
      });
    return () => {
      active = false;
    };
  }, []);
  async function run(label: string, fn: () => Promise<string>) {
    if (busy) return;
    fail("");
    report(label);
    working(true);
    setBusy(true);
    try {
      report(await fn());
    } catch (e) {
      fail(
        errors[String(e)] ||
          "Could not finish the operation. Check the connection and try again.",
      );
      report("");
    } finally {
      working(false);
      setBusy(false);
      scroll();
    }
  }
  function generate() {
    void run("Creating private codes…", async () => {
      const pair = await invoke<Pair>("bridge_generate");
      setCodes(pair);
      confirm(false);
      guard(true);
      if (code.current) code.current.value = pair.pairing;
      return "";
    });
  }
  function connect() {
    if (codes && !confirmed) return;
    void run("Checking the connection…", async () => {
      const data = await invoke<Inventory>("bridge_pair", {
        url: url.current!.value.trim(),
        pairing: code.current!.value.trim(),
      });
      setInventory(data);
      setPaired(true);
      setCodes(null);
      guard(false);
      return "Connected. No documents were uploaded.";
    });
  }
  function refresh() {
    void run("Checking Drive…", async () => {
      setInventory(await invoke<Inventory>("bridge_list"));
      return "";
    });
  }
  function upload() {
    void run("Encrypting and uploading…", async () => {
      const saved = await invoke<Version>("bridge_upload");
      try {
        setInventory(await invoke<Inventory>("bridge_list"));
      } catch {
        setInventory(null);
        return "Backup saved. Refresh to load the list.";
      }
      return "Backup saved · " + size(saved.bytes);
    });
  }
  function download(version: Version) {
    void run("Opening backup…", async () => {
      const docs = await invoke<Doc[]>("bridge_download", { id: version.id });
      const local = await invoke<Doc[]>("list");
      preview({ ...planImport(local, docs), version });
      include(true);
      return "";
    });
  }
  const imports = review
    ? [...review.additions, ...(includeCopies ? review.conflicts : [])]
    : [];
  function restore() {
    void run("Importing…", async () => {
      try {
        const next = await invoke<Doc[]>("bridge_import", {
          documents: imports,
        });
        onLibrary(next);
        preview(null);
        return imports.length === 1
          ? "Imported one document."
          : "Imported " + imports.length + " documents.";
      } catch (e) {
        preview(null);
        // A full disk can interrupt a multi-file import. Refresh any files already saved.
        try {
          onLibrary(await invoke<Doc[]>("list"));
        } catch {}
        throw e;
      }
    });
  }
  return (
    <div className="drive-panel" ref={panel}>
      <h3 className="row">
        <Cloud />
        Google Drive
      </h3>
      <p>
        Manual backups include saved Markdown and checklist progress. API keys,
        settings and conversations stay on this device.
      </p>
      {draft && (
        <p className="notice">
          This draft has unsaved edits. Backups use the last saved version.
        </p>
      )}
      {locked && (
        <p className="notice">
          Finish the current operation before using Drive.
        </p>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <div className="drive-feedback" role="status">
          {status}
        </div>
      )}
      <fieldset disabled={busy || locked}>
        {paired === null ? (
          !error && <p>Checking this device…</p>
        ) : !paired ? (
          <>
            <PairingSetup
              codes={codes}
              confirmed={confirmed}
              guardNotice="Save the pairing code before continuing. You can also discard unused codes below."
              onConfirm={(value) => {
                confirm(value);
                guard(!value);
              }}
              generate={generate}
              dismiss={() => {
                setCodes(null);
                guard(false);
              }}
            />
            {codes && !confirmed && (
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  setCodes(null);
                  guard(false);
                  if (code.current) code.current.value = "";
                }}
              >
                Discard unused codes
              </button>
            )}
            <form
              autoComplete="off"
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                connect();
              }}
            >
              <label>
                Web app URL
                <input
                  type="url"
                  ref={url}
                  required
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="https://script.google.com/macros/s/…/exec"
                />
              </label>
              <label>
                Pairing code
                <input
                  ref={code}
                  type="password"
                  required
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="From your password manager"
                />
              </label>
              <button className="primary" disabled={!!codes && !confirmed}>
                <LockKeyhole />
                Check and connect
              </button>
            </form>
            <p className="fine">
              Connecting checks the backup list. To use an existing project,
              enter its URL and original pairing code.
            </p>
          </>
        ) : review ? (
          <section className="review">
            <h3>Review backup</h3>
            <p>{new Date(review.version.created).toLocaleString()}</p>
            <p className="notice">
              {review.additions.length} new · {review.conflicts.length} changed
              · {review.unchanged} already here
            </p>
            <p>
              Local files stay in place. Changed text or progress can be
              imported as a separate copy.
            </p>
            {review.conflicts.length > 0 && (
              <label className="confirm-save row">
                <input
                  type="checkbox"
                  checked={includeCopies}
                  onChange={(e) => include(e.target.checked)}
                />
                Keep both versions of changed documents
              </label>
            )}
            <div className="restore-list">
              {imports.map((d) => (
                <details key={d.id}>
                  <summary>
                    {title(d.md)} {review.conflicts.includes(d) && " · Copy"}
                  </summary>
                  <pre>{reviewText(d)}</pre>
                </details>
              ))}
            </div>
            <div className="row between wrap">
              <button className="secondary" onClick={() => preview(null)}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={!imports.length}
                onClick={restore}
              >
                Import {imports.length}{" "}
                {imports.length === 1 ? "document" : "documents"}
              </button>
            </div>
          </section>
        ) : (
          <>
            <div className="row sync-line wrap">
              <button className="primary" onClick={upload}>
                <CloudUpload />
                Back up now
              </button>
              <button className="secondary" onClick={refresh}>
                <RefreshCw />
                {inventory ? "Refresh" : "View backups"}
              </button>
            </div>
            {inventory && (
              <>
                <p className="fine">
                  {inventory.count === 0
                    ? "No backups yet."
                    : inventory.count +
                      " saved · " +
                      size(inventory.bytes) +
                      (inventory.count > 30 ? " · Showing newest 30" : "")}
                </p>
                {inventory.versions.map((version) => (
                  <div key={version.id} className="version-line row between">
                    <span>
                      {new Date(version.created).toLocaleString()}
                      <span className="fine">{size(version.bytes)}</span>
                    </span>
                    <button
                      className="secondary"
                      onClick={() => download(version)}
                    >
                      Review
                    </button>
                  </div>
                ))}
              </>
            )}
            <p className="fine">
              Each upload adds an encrypted copy. To move changes to another
              device, review and import a backup there.
            </p>
            {forget ? (
              <div className="notice">
                <p>
                  Disconnect this device? Your local documents and Drive backups
                  will stay in place. You’ll need the URL and pairing code to
                  reconnect.
                </p>
                <div className="row between">
                  <button
                    className="secondary"
                    onClick={() => disconnect(false)}
                  >
                    Cancel
                  </button>
                  <button
                    className="text-link error"
                    onClick={() =>
                      run("Disconnecting…", async () => {
                        await invoke("bridge_disconnect");
                        setInventory(null);
                        setPaired(false);
                        disconnect(false);
                        return "Disconnected.";
                      })
                    }
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <button className="text-link" onClick={() => disconnect(true)}>
                Disconnect this device
              </button>
            )}
          </>
        )}
      </fieldset>
    </div>
  );
}
