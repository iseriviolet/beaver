import { test } from "node:test";
import assert from "node:assert/strict";
import { planImport, reviewText } from "../src/backup.ts";

const base = {
  id: crypto.randomUUID(),
  md: "# Soup",
  progress: { a: true, b: false },
};
test("repeat imports ignore matching Markdown and checklist state", () => {
  const result = planImport(
    [base],
    [{ ...base, progress: { b: false, a: true } }],
  );
  assert.deepEqual(result, { unchanged: 1, additions: [], conflicts: [] });
});
test("different progress or text creates a separate copy once", () => {
  for (const doc of [
    { ...base, progress: { a: false, b: false } },
    { ...base, md: "# Bisque" },
  ]) {
    const result = planImport([base], [doc]);
    assert.equal(result.conflicts.length, 1);
    const copy = result.conflicts[0];
    assert.notEqual(copy.id, doc.id);
    assert.deepEqual(copy, { ...doc, id: copy.id });
    assert.equal(planImport([base, copy], [doc]).unchanged, 1);
  }
});
test("missing documents retain IDs and do not replace local-only documents", () => {
  const other = { ...base, id: crypto.randomUUID(), md: "# Bread" };
  assert.deepEqual(planImport([base], [other]), {
    unchanged: 0,
    additions: [other],
    conflicts: [],
  });
});

test("review applies overrides including repeated items without editing Markdown", () => {
  const md = "- [ ] Egg\n- [ ] Egg\n- [x] Milk";
  const doc = {
    ...base,
    md,
    progress: {
      [JSON.stringify(["- [ ] Egg", 2])]: true,
      [JSON.stringify(["- [x] Milk", 1])]: false,
    },
  };
  assert.equal(reviewText(doc), "- [ ] Egg\n- [x] Egg\n- [ ] Milk");
  assert.equal(doc.md, md);
});
