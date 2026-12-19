import type { Doc } from "./Library";

// Progress lives outside the Markdown. Map insertion order is not a user edit.
function content(doc: Doc) {
  const entries = Object.entries(doc.progress).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return JSON.stringify([doc.md, entries]);
}

export function planImport(local: Doc[], remote: Doc[]) {
  const ids = new Set(local.map((d) => d.id));
  const seen = new Set(local.map(content));
  const additions: Doc[] = [],
    conflicts: Doc[] = [];
  let unchanged = 0;
  for (const doc of remote) {
    if (seen.has(content(doc))) {
      unchanged++;
      continue;
    }
    if (ids.has(doc.id)) conflicts.push({ ...doc, id: crypto.randomUUID() });
    else additions.push(doc);
  }
  return { additions, conflicts, unchanged };
}

// Show the saved checkbox state while keeping the source Markdown intact.
export function reviewText(doc: Doc) {
  const counts = new Map<string, number>();
  return doc.md
    .split("\n")
    .map((line) => {
      if (!/\[[ xX]\]/.test(line)) return line;
      const count = (counts.get(line) ?? 0) + 1;
      counts.set(line, count);
      const checked = doc.progress[JSON.stringify([line, count])];
      return checked === undefined
        ? line
        : line.replace(/\[[ xX]\]/, checked ? "[x]" : "[ ]");
    })
    .join("\n");
}
