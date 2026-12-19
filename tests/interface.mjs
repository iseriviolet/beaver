// Local UI smoke tests. No Tauri process or API credentials are needed.
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  channel: process.env.BEAVER_BROWSER || "msedge",
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1260, height: 820 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/^https?:/, (route) => route.abort());
  await page.addInitScript(() => {
    const docs = [],
      keys = new Set();
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "list") return docs.slice();
        if (cmd === "save") {
          docs.push({ id: args.id, md: args.md, progress: {} });
          return;
        }
        if (cmd === "progress") return;
        if (cmd === "key") {
          if (args.update) keys.add(args.provider);
          if (args.update === "") keys.delete(args.provider);
          return keys.has(args.provider);
        }
        if (cmd === "draft")
          return "Ready.\n<<<DOCUMENT>>>\n# Soup\n- [ ] Tomatoes";
        throw Error("Unexpected call: " + cmd);
      },
    };
  });
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: typeof name === "string" });
  const click = async (name, scope) => button(name, scope).click();
  const sheet = page.getByRole("dialog");
  async function fit() {
    const overflow = await page.evaluate(() =>
      ["html", ".sidebar", "dialog[open]", ".paper", ".app"].filter((sel) => {
        const item = document.querySelector(sel);
        return item && item.scrollWidth > item.clientWidth + 2;
      }),
    );
    assert.deepEqual(
      overflow,
      [],
      "Unexpected horizontal scrolling in " +
        overflow.join(", ") +
        " at " +
        page.viewportSize().width,
    );
  }
  async function snapshot(name) {
    await page.evaluate(() => document.fonts.ready);
    await fit();
    if (process.env.BEAVER_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.BEAVER_SCREENSHOTS, name + ".png"),
      });
  }
  await page.goto(pathToFileURL(path.resolve("dist/index.html")).href);
  await button("Talk to Beaver").waitFor();
  await snapshot("home");
  await click("Settings");
  assert.equal(await sheet.locator(".theme-card").count(), 6);
  const bounds = await sheet.boundingBox();
  assert.equal(bounds.x + bounds.width, 1260);
  assert.equal(bounds.width, 460);
  await snapshot("preferences");
  await click(/Pine Mist/);
  await click("API keys");
  await snapshot("keys");
  const key = sheet.locator("#provider-api-key");
  await key.fill("dummy-value");
  await click("Save", sheet);
  await sheet.getByText("Saved on this device").waitFor();
  await click("Deepgram", sheet);
  assert.equal(await key.inputValue(), "");
  assert.equal(await button("Remove", sheet).isEnabled(), false);
  await click(/OpenRouter/, sheet);
  await click("Remove", sheet);
  await click("Confirm removal");
  await sheet.getByText("Key removed").waitFor();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "mist");
  await click("Collapse sidebar");
  await snapshot("compact");
  assert.equal(await page.locator(".brand span").first().isVisible(), false);
  await click("Expand sidebar");
  await click(/Recipe Ingredients/);
  const editor = page.getByRole("textbox", { name: "Markdown" });
  await editor.fill("# Pasta\n\n- [ ] Fresh basil\n- [ ] Cheese");
  await snapshot("editor");
  await page.keyboard.press("Control+,");
  await click(/Woodland Dark/);
  await sheet.getByRole("combobox").selectOption("custom");
  await sheet.getByPlaceholder("provider/model").fill("provider/example");
  await click("Apply");
  await page.mouse.click(40, 100);
  await sheet.waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() => localStorage.model),
    "provider/example",
  );
  assert.match(await editor.inputValue(), /Fresh basil/);
  await page.keyboard.press("Control+s");
  await page.getByText("Saved locally").waitFor();
  const firstTask = page.getByRole("checkbox").first();
  await firstTask.check();
  await click("Reset progress");
  assert.equal(await firstTask.isChecked(), false);
  await click("Home");
  await page.keyboard.press("Control+k");
  await sheet.getByRole("textbox").fill("basil");
  await page.keyboard.press("Enter");
  await page.getByRole("article").waitFor();
  await click("Ask Beaver");
  await page.getByLabel("Message", { exact: true }).fill("Use tomatoes");
  await click("Settings");
  await click("Close");
  assert.equal(
    await page.getByLabel("Message", { exact: true }).inputValue(),
    "Use tomatoes",
  );
  await click("Send");
  await page.getByRole("heading", { name: "Soup" }).waitFor();
  await snapshot("assistant");
  await click("Undo draft");
  await click("Home");
  await click("Keep working");
  await click("Home");
  await click("Leave");
  await snapshot("recent");
  for (const width of [1101, 800, 700, 390, 340]) {
    await page.setViewportSize({ width, height: 740 });
    await snapshot("home-" + width);
    await click("Settings");
    await snapshot("settings-" + width);
    await click("API keys");
    await fit();
    await click("Close");
    await page.locator("nav").getByRole("button", { name: "Library" }).click();
    await snapshot("library-" + width);
    await click("Home");
  }
  await click("Paste notes");
  await page.getByLabel("Message", { exact: true }).fill("tomatoes");
  await click("Create draft");
  await page.getByRole("heading", { name: "Soup" }).waitFor();
  await snapshot("draft-mobile");
  assert.deepEqual(errors, []);
  console.log(
    "Passed: sidebar, drawer, theme, model, mock keys, editing, search, checklists, assistant and responsive layouts",
  );
} finally {
  await browser.close();
}
