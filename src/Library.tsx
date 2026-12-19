import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ChefHat,
  ChevronRight,
  ClipboardPaste,
  FileUp,
  FileText,
  LibraryBig,
  ListChecks,
  MessagesSquare,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sprout,
} from "lucide-react";
import { Frond, Mark, TodayMark, Woodland } from "./woodcut";
import { Sheet, IconButton } from "./Sheet";
import { title } from "./model";
import type { ThemeMode } from "./contract";

export type Doc = { id: string; md: string; progress: Record<string, boolean> };
export type Page = "home" | "library" | "document";
export type Mode = "read" | "edit" | "talk";
export const blank: Doc = { id: "", md: "", progress: {} };
export type OpenDocument = (
  item: Doc,
  mode: Mode,
  content?: string,
  paste?: boolean,
) => void;

const templates = [
  {
    name: "Recipe",
    detail: "Dishes, ingredients, steps and timer",
    icon: ChefHat,
    color: "primary",
    text: '# homemade tomato sauce\n\n## setup & dishes\n- [ ] 1 cutting board and sharp knife\n- [ ] 1 small bowl for chopped garlic\n- [ ] 1 medium bowl for chopped tomatoes\n- [ ] 1 medium saucepan with a wooden spoon\n\n## ingredients\n- [ ] 4 ripe tomatoes, washed\n- [ ] 2 cloves of garlic, peeled\n- [ ] 2 tbsp olive oil\n- [ ] 1 small handful fresh basil leaves\n- [ ] pinch of salt\n\n## steps\n- [ ] chop the garlic finely and place it in the small bowl.\n- [ ] dice the tomatoes into small chunks and place them in the medium bowl.\n- [ ] put the saucepan on medium-low heat and pour in the olive oil.\n- [ ] add the garlic from the small bowl and stir gently for 1 minute until fragrant, without browning.\n- [ ] pour in the tomatoes with their juices, add a pinch of salt, and stir.\n- [ ] lower the heat to a gentle simmer and cook uncovered until thick.\n\n```timer\n{"label":"simmer tomato sauce","seconds":900}\n```\n\n- [ ] turn off the heat, tear in the fresh basil leaves, stir once, and taste for salt.',
  },
  {
    name: "Checklist",
    detail: "Tasks grouped by section",
    icon: ListChecks,
    color: "moss",
    text: "# Weekend packing\n\n## Essentials\n- [ ] Keys\n- [ ] Phone charger\n- [ ] Wallet\n\n## Clothing\n- [ ] Comfortable shoes\n- [ ] Rain jacket",
  },
  {
    name: "Guide",
    detail: "Materials and numbered steps",
    icon: BookOpen,
    color: "sage",
    text: "# New guide\n\n## Materials\n- [ ] First item\n\n## Steps\n1. Prepare your workspace.\n2. ",
  },
];
const accents = ["moss", "primary", "sage", "heather", "wheat", "clay"];
function hue(doc: Doc) {
  return "hue-" + accents[parseInt(doc.id.charAt(0), 16) % accents.length];
}

type ListProps = { docs: Doc[]; open: OpenDocument };
function DocumentList({ docs, open }: ListProps) {
  return (
    <>
      {docs.map((d) => {
        const words = d.md.trim().split(/\s+/).filter(Boolean).length;
        return (
          <button
            key={d.id}
            className="document-row"
            onClick={() => open(d, "read")}
          >
            <FileText className={"cover " + hue(d)} aria-hidden />
            <span className="document-copy">
              <span className="document-title">{title(d.md)}</span>
              <span className="metadata">
                <span className={hue(d)}>Markdown</span>
                <b>·</b>
                {words} {words === 1 ? "word" : "words"}
              </span>
            </span>
            <ChevronRight className="arrow" aria-hidden />
          </button>
        );
      })}
    </>
  );
}
export function SearchSheet({
  docs,
  open,
  close,
}: ListProps & { close: () => void }) {
  const [query, change] = useState("");
  const results = docs.filter((d) =>
    d.md.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Sheet title="Find a document" close={close}>
      <form
        className="row search-field"
        onSubmit={(e) => {
          e.preventDefault();
          if (results.length) open(results[0], "read");
        }}
      >
        <Search />
        <input
          data-initial
          aria-label="Search documents"
          value={query}
          onChange={(e) => change(e.target.value)}
          placeholder="Search titles and text…"
        />
      </form>
      <div className="results">
        <DocumentList docs={results} open={open} />
        {!results.length && (
          <p>
            {docs.length
              ? "No matching documents. Try another word."
              : "Save a document to find it here."}
          </p>
        )}
      </div>
    </Sheet>
  );
}

type NavProps = ListProps & {
  compact: boolean;
  collapse: (v: boolean) => void;
  page: Page;
  mode: Mode;
  current: string;
  locked: boolean;
  home: () => void;
  library: () => void;
  talk: () => void;
  search: () => void;
  settings: () => void;
};
function Brand({ home, locked }: Pick<NavProps, "home" | "locked">) {
  return (
    <button
      className="brand row"
      disabled={locked}
      onClick={home}
      aria-label="Beaver home"
    >
      <Mark />
      <span>beaver</span>
    </button>
  );
}
export function MobileHeader({
  home,
  locked,
  search,
  settings,
}: Pick<NavProps, "home" | "locked" | "search" | "settings">) {
  return (
    <div className="mobile-head">
      <Brand home={home} locked={locked} />
      <div className="row">
        <IconButton
          icon={Search}
          label="Search"
          disabled={locked}
          onClick={search}
        />
        <IconButton icon={Settings} label="Settings" onClick={settings} />
      </div>
    </div>
  );
}
export function Navigation({
  compact,
  collapse,
  docs,
  open,
  page,
  mode,
  current,
  locked,
  home,
  library,
  talk,
  search,
  settings,
}: NavProps) {
  const assistant = page === "document" && mode === "talk";
  const links = [
    { name: "Home", icon: TodayMark, action: home, active: page === "home" },
    {
      name: "Library",
      icon: LibraryBig,
      action: library,
      active: page !== "home" && !assistant,
    },
    {
      name: "Assistant",
      icon: MessagesSquare,
      action: talk,
      active: assistant,
    },
  ];
  return (
    <aside className="sidebar">
      <div className="logo-row row between">
        <Brand home={home} locked={locked} />
        <IconButton
          icon={compact ? PanelLeftOpen : PanelLeftClose}
          className="collapse"
          label={compact ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => {
            localStorage.compact = String(!compact);
            collapse(!compact);
          }}
        />
      </div>
      <button
        className="find row"
        disabled={locked}
        aria-label="Search documents"
        title="Search documents"
        onClick={search}
      >
        <Search />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <nav aria-label="Main">
        {links.map(({ name, icon: Icon, action, active }) => (
          <button
            className="nav-link"
            key={name}
            title={name}
            aria-label={name}
            aria-current={active ? "page" : undefined}
            disabled={locked}
            onClick={action}
          >
            <Icon />
            <span>{name}</span>
          </button>
        ))}
      </nav>
      <div className="subject-nav">
        <div className="caps row between">
          Documents{" "}
          {docs.length > 0 && (
            <IconButton
              disabled={locked}
              icon={Plus}
              label="New document"
              onClick={() => open(blank, "edit")}
            />
          )}
        </div>
        {docs.slice(0, 6).map((d) => (
          <button
            className="nav-link"
            key={d.id}
            aria-current={
              page === "document" && current === d.id ? "page" : undefined
            }
            title={title(d.md)}
            aria-label={title(d.md)}
            disabled={locked}
            onClick={() => open(d, "read")}
          >
            <i className={"dot " + hue(d)} />
            <span>{title(d.md)}</span>
          </button>
        ))}
        {!docs.length && (
          <button
            className="nav-link"
            title="Blank page"
            aria-label="Blank page"
            disabled={locked}
            onClick={() => open(blank, "edit")}
          >
            <FileText />
            <span>Blank page</span>
          </button>
        )}
      </div>
      <div className="sidebar-foot">
        <Frond />
        <div className="sidebar-foot-actions">
          <button
            className="nav-link"
            aria-label="Settings"
            title="Settings"
            onClick={settings}
          >
            <Settings />
            <span>Settings</span>
          </button>
        </div>
      </div>
    </aside>
  );
}

export function Library({
  home,
  theme,
  docs,
  open,
  library,
  importFile,
}: ListProps & {
  home: boolean;
  theme: ThemeMode;
  library: () => void;
  importFile: () => void;
}) {
  const [query, filter] = useState("");
  const results = home
    ? docs.slice(0, 5)
    : docs.filter((d) =>
        d.md.toLowerCase().includes(query.trim().toLowerCase()),
      );
  const cards = (
    <div className={"books" + (home ? " single" : "")}>
      {templates.map(({ name, detail, icon: Icon, color, text }) => (
        <button
          className="book"
          key={name}
          onClick={() => open(blank, "edit", text)}
        >
          <Icon className={"cover hue-" + color} />
          <span>
            <span className="book-name">{name}</span>
            <span className="fine">{detail}</span>
          </span>
          <ChevronRight />
        </button>
      ))}
    </div>
  );
  const actions = (
    <div className="row wrap create-actions">
      <button
        className={home ? "secondary" : "primary"}
        onClick={() => open(blank, "edit")}
      >
        <Plus />
        Blank page
      </button>
      <button className="secondary" onClick={importFile}>
        <FileUp />
        Import
      </button>
    </div>
  );
  const documents = (
    <section className="recent">
      <div className="section-head row between">
        <h2>{home ? "Recent documents" : "All documents"}</h2>
        {home ? (
          <button className="text-link" onClick={library}>
            View all <ArrowRight />
          </button>
        ) : (
          <span className="fine">{results.length}</span>
        )}
      </div>
      {results.length ? (
        <DocumentList docs={results} open={open} />
      ) : docs.length ? (
        <p className="fine recent-empty">
          No matches. Try another title or word.
        </p>
      ) : (
        <div className="empty-library">
          <Sprout />
          <p className="fine">Your saved documents will appear here.</p>
        </div>
      )}
      {home && actions}
    </section>
  );
  return home ? (
    <>
      <section className="capture">
        <div className="scene">
          <Woodland theme={theme} scene="bear" />
        </div>
        <div className="capture-copy">
          <div className="status caps">Personal library</div>
          <h2>What are we making?</h2>
          <div className="row wrap record-actions">
            <button className="primary" onClick={() => open(blank, "talk")}>
              <Mic />
              Talk to Beaver
            </button>
            <button
              className="secondary"
              onClick={() => open(blank, "talk", "", true)}
            >
              <ClipboardPaste />
              Paste notes
            </button>
          </div>
        </div>
      </section>
      <div className="home-grid">
        {documents}
        <section>
          <div className="section-head row">
            <h2>Templates</h2>
          </div>
          {cards}
        </section>
      </div>
    </>
  ) : (
    <>
      <div className="row between wrap library-bar">
        {actions}
        <label className="search-field row">
          <Search />
          <input
            type="search"
            placeholder="Search library"
            aria-label="Search library"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
      </div>
      {cards}
      {documents}
    </>
  );
}
