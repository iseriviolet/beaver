import { isValidElement, type ReactNode } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { ThemeMode } from "./contract";
import { taskId } from "./model";
import { parseVisualFence } from "./visualContract";
import { VisualCard } from "./visuals";
import { parseInlineTimer, parseTimerFence, stableTimerId } from "./timers";
import { InlineTimerPill, TimerCard } from "./TimerWidgets";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node))
    return textOf(node.props.children);
  return "";
}

export function DocumentPaper({
  md,
  docId,
  theme,
  progress = {},
  interactiveTasks = false,
  onToggleTask,
}: {
  md: string;
  docId: string;
  theme: ThemeMode;
  progress?: Record<string, boolean>;
  interactiveTasks?: boolean;
  onToggleTask?: (id: string, checked: boolean) => void;
}) {
  let blockIndex = 0;
  let inlineIndex = 0;

  return (
    <Markdown
      remarkPlugins={[gfm]}
      skipHtml
      components={{
        a: ({ children }) => <span>{children}</span>,
        img: ({ alt }) => <em>{alt}</em>,
        pre: ({ children }) => {
          const child = Array.isArray(children) ? children[0] : children;
          if (
            isValidElement<{
              className?: string;
              children?: ReactNode;
              node?: { position?: { start?: { line?: number } } };
            }>(child)
          ) {
            const cls = child.props.className || "";
            const langMatch = /language-([^\s]+)/i.exec(cls);
            const lang = langMatch?.[1]?.toLowerCase() ?? "";
            const raw = textOf(child.props.children).replace(/\n$/, "");
            const idx = ++blockIndex;
            const line = child.props.node?.position?.start?.line ?? idx;

            if (lang === "timer") {
              const spec = parseTimerFence(raw);
              if (spec) {
                return (
                  <TimerCard
                    id={stableTimerId(docId, spec.label, spec.seconds, line)}
                    spec={spec}
                  />
                );
              }
            }

            if (
              lang === "beaver-visual" ||
              lang === "moose-visual" ||
              lang === "visual" ||
              lang === "mermaid"
            ) {
              const visual = parseVisualFence(lang, raw, `v-${docId || "draft"}-${idx}`);
              if (visual) {
                return <VisualCard visual={visual} theme={theme} />;
              }
            }
          }
          return <pre>{children}</pre>;
        },
        code: ({ className, children, node, ...props }) => {
          const isBlock = !!className && /language-/i.test(className);
          if (!isBlock) {
            const raw = textOf(children);
            const spec = parseInlineTimer(raw);
            if (spec) {
              const idx = ++inlineIndex;
              const line = node?.position?.start?.line ?? idx;
              return (
                <InlineTimerPill
                  id={stableTimerId(
                    docId,
                    spec.label,
                    spec.seconds,
                    line * 100 + idx,
                  )}
                  spec={spec}
                />
              );
            }
          }
          return (
            <code className={className} {...props}>
              {children}
            </code>
          );
        },
        li: ({ node, children, ...props }) => {
          const line = node?.position?.start.line;
          if (!line || !props.className?.includes("task-list-item"))
            return <li {...props}>{children}</li>;
          const id = taskId(md, line);
          const rawLine = md.split("\n")[line - 1] ?? "";
          const checked = progress[id] ?? /\[x\]/i.test(rawLine);
          const inputId = `task-${docId || "draft"}-${line}`;
          return (
            <li
              {...props}
              className={
                (props.className || "task-list-item") +
                (checked ? " is-checked" : "")
              }
            >
              <input
                id={inputId}
                type="checkbox"
                className="beaver-check"
                aria-label={"Task at line " + line}
                disabled={!interactiveTasks}
                checked={checked}
                onChange={() => onToggleTask?.(id, !checked)}
              />
              <label className="task-copy" htmlFor={inputId}>
                {children}
              </label>
            </li>
          );
        },
        input: () => null,
      }}
    >
      {md}
    </Markdown>
  );
}
