import { test } from "node:test";
import assert from "node:assert/strict";
import { formatNotes, splitReply, title, taskId } from "../src/model.ts";
test("clarification keeps draft", () =>
  assert.equal(splitReply("How many?").document, ""));
test("proposal separates conversation from Markdown", () =>
  assert.deepEqual(splitReply("Done\n<<<DOCUMENT>>>\n# Pasta"), {
    reply: "Done",
    document: "# Pasta",
  }));
test("titles", () => assert.equal(title("intro\n# Pasta"), "Pasta"));
test("identical tasks have independent state", () =>
  assert.notEqual(
    taskId("- [ ] tea\n- [ ] tea", 1),
    taskId("- [ ] tea\n- [ ] tea", 2),
  ));
test("paste keeps exact source", () =>
  assert.ok(formatNotes("1? cups\n2 eggs").endsWith("1? cups\n2 eggs")));
