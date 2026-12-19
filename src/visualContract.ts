import type { ChatVisual } from "./contract";

// Strict visual spec validation. Expressions are data: use mathEval, never eval or Function.
type Row = Record<string, unknown>;
const row = (v: unknown): v is Row =>
  !!v && typeof v === "object" && !Array.isArray(v);
const label = (v: unknown): v is string =>
  typeof v === "string" &&
  !!v.trim() &&
  [...v].length <= 120 &&
  !/[<>\p{Cc}\u202e]/u.test(v);
const number = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e12;
const range = (v: unknown) =>
  Array.isArray(v) && v.length === 2 && v.every(number) && v[0] < v[1];
const list = (
  v: unknown,
  max: number,
  valid: (r: Row) => boolean,
  min = 1,
) =>
  Array.isArray(v) &&
  v.length >= min &&
  v.length <= max &&
  v.every((x) => row(x) && valid(x));
const optionalLabel = (v: unknown) => v === undefined || label(v);
const color = (v: unknown) =>
  v === undefined ||
  v === "moss" ||
  v === "peach" ||
  v === "wheat" ||
  v === "heather";

function rawDiagram(s: string) {
  const lines = s
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2 || lines.length > 65) return false;
  const [head, ...edges] = lines;
  const node =
    /^([a-zA-Z][a-zA-Z0-9_]{0,31})(?:\[[\p{L}\p{N} _.,()\-:/+!?'"&%]{1,120}\])?$/u;
  const reserved = /^(?:end|click|classDef|style|constructor|prototype)$/;
  return (
    /^(graph|flowchart)\s+(TD|LR)$/i.test(head) &&
    edges.every((l) => {
      const m = /^(.*?)\s*-->(?:\|([^|]{1,60})\|)?\s*(.*)$/.exec(l);
      if (!m) return false;
      const left = node.exec(m[1].trim());
      const right = node.exec(m[3].trim());
      return (
        !!left &&
        !!right &&
        !reserved.test(left[1]) &&
        !reserved.test(right[1]) &&
        (m[2] === undefined || label(m[2].trim()))
      );
    })
  );
}

function plot(s: Row, surface: boolean) {
  if (!range(s.xRange) || !range(s.yRange) || !optionalLabel(s.zLabel))
    return false;
  const names = new Set(["x", "pi", "e", ...(surface ? ["y"] : [])]);
  if (
    s.sliders !== undefined &&
    !list(
      s.sliders,
      8,
      (p) => {
        if (
          typeof p.name !== "string" ||
          !/^[a-z]$/.test(p.name) ||
          names.has(p.name)
        )
          return false;
        names.add(p.name);
        return (
          optionalLabel(p.label) &&
          number(p.min) &&
          number(p.max) &&
          number(p.step) &&
          number(p.value) &&
          p.min < p.max &&
          p.value >= p.min &&
          p.value <= p.max &&
          p.step > 0 &&
          p.step <= p.max - p.min &&
          (p.max - p.min) / p.step <= 100000
        );
      },
      0,
    )
  )
    return false;
  const expr = (v: unknown) =>
    typeof v === "string" &&
    !!v.trim() &&
    v.length <= 512 &&
    /^[\sa-z0-9.,()+*/^-]+$/.test(v) &&
    (v.match(/log10|[a-z]+/g) ?? []).every(
      (t) =>
        names.has(t) ||
        /^(sin|cos|tan|asin|acos|atan|exp|ln|log|log10|abs|sqrt|min|max|pow|ceil|floor)$/.test(
          t,
        ),
    );
  if (surface) return expr(s.expr);
  return (
    list(
      s.curves,
      12,
      (c) =>
        expr(c.expr) &&
        optionalLabel(c.label) &&
        color(c.color) &&
        (c.dashed === undefined || typeof c.dashed === "boolean"),
    ) &&
    (s.points === undefined ||
      list(
        s.points,
        128,
        (p) =>
          number(p.x) &&
          number(p.y) &&
          optionalLabel(p.label) &&
          (p.style === undefined ||
            p.style === "open" ||
            p.style === "filled"),
        0,
      )) &&
    (s.asymptotes === undefined ||
      list(
        s.asymptotes,
        16,
        (a) =>
          (a.axis === "x" || a.axis === "y") &&
          number(a.value) &&
          optionalLabel(a.label),
        0,
      ))
  );
}

export function validVisual(v: unknown): v is ChatVisual {
  if (
    !row(v) ||
    !label(v.id) ||
    !label(v.title) ||
    typeof v.spec !== "string" ||
    new TextEncoder().encode(v.spec).length > 16384
  )
    return false;
  if (v.kind === "mermaid" && rawDiagram(v.spec)) return true;
  try {
    const s: unknown = JSON.parse(v.spec, (key, value) => {
      if (
        ["__proto__", "constructor", "prototype"].includes(key) ||
        (typeof value === "number" && !Number.isFinite(value))
      )
        throw "invalid";
      return value;
    });
    if (!row(s) || !optionalLabel(s.xLabel) || !optionalLabel(s.yLabel))
      return false;
    if (v.kind === "plot2d" || v.kind === "plot3d")
      return plot(s, v.kind === "plot3d");
    if (v.kind === "chart")
      return (
        (s.chartType === "bar" ||
          s.chartType === "line" ||
          s.chartType === "scatter") &&
        list(
          s.series,
          12,
          (r) =>
            label(r.label) &&
            color(r.color) &&
            list(
              r.points,
              512,
              (p) => (number(p.x) || label(p.x)) && number(p.y),
            ),
        )
      );
    if (v.kind === "mermaid") {
      const ids = new Set<string>();
      const dir =
        typeof s.direction === "string" ? s.direction.toUpperCase() : "";
      return (
        (dir === "TD" || dir === "LR") &&
        list(s.nodes, 64, (n) => {
          if (
            !label(n.id) ||
            !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(n.id) ||
            ["constructor", "prototype", "end"].includes(n.id) ||
            ids.has(n.id) ||
            !label(n.label)
          )
            return false;
          ids.add(n.id);
          return true;
        }) &&
        list(
          s.edges,
          128,
          (e) =>
            label(e.from) &&
            label(e.to) &&
            ids.has(e.from) &&
            ids.has(e.to) &&
            optionalLabel(e.label),
          0,
        )
      );
    }
  } catch {
    return false;
  }
  return false;
}

export function parseVisualFence(
  lang: string,
  source: string,
  fallbackId = "visual",
): ChatVisual | null {
  const kindHint = lang.trim().toLowerCase();
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (kindHint === "mermaid") {
    const candidate: ChatVisual = {
      id: fallbackId,
      kind: "mermaid",
      title: "Flowchart",
      spec: trimmed,
    };
    return validVisual(candidate) ? candidate : null;
  }
  if (
    kindHint === "beaver-visual" ||
    kindHint === "moose-visual" ||
    kindHint === "visual"
  ) {
    try {
      const parsed = JSON.parse(trimmed, (key, value) => {
        if (["__proto__", "constructor", "prototype"].includes(key))
          throw "invalid";
        return value;
      }) as Record<string, unknown>;
      if (!row(parsed)) return null;
      const spec =
        typeof parsed.spec === "string"
          ? parsed.spec
          : row(parsed.spec)
            ? JSON.stringify(parsed.spec)
            : "";
      const candidate: unknown = {
        id:
          typeof parsed.id === "string" && parsed.id.trim()
            ? parsed.id.trim()
            : fallbackId,
        kind:
          typeof parsed.kind === "string"
            ? parsed.kind.trim().toLowerCase()
            : "",
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim()
            : "Visual",
        spec,
      };
      return validVisual(candidate) ? candidate : null;
    } catch {
      return null;
    }
  }
  return null;
}
