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
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/^https?:/, (route) => route.abort());
  await page.addInitScript(() => {
    const docs = [],
      keys = new Set(),
      chats = new Map();
    let paired = false;
    const inventory = { count: 0, versions: [], bytes: 0 };
    const other = {
      id: crypto.randomUUID(),
      md: "# Imported bread",
      progress: {},
    };
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "bridge_status") return paired;
        if (cmd === "bridge_generate")
          return { pairing: "a".repeat(64), signing: "b".repeat(64) };
        if (cmd === "bridge_pair") {
          if (args.pairing !== "a".repeat(64)) throw "auth";
          paired = true;
          return inventory;
        }
        if (cmd === "bridge_list") return inventory;
        if (cmd === "bridge_upload") {
          if (!paired) throw "unpaired";
          const version = {
            created: new Date().toISOString(),
            id: "1".repeat(32),
            bytes: 250,
          };
          inventory.count = 1;
          inventory.versions = [version];
          inventory.bytes = version.bytes;
          return version;
        }
        if (cmd === "bridge_download")
          return [other, { ...docs[0], md: "# Pasta from Drive" }];
        if (cmd === "bridge_import") {
          docs.push(...args.documents);
          return docs.slice();
        }
        if (cmd === "bridge_disconnect") {
          paired = false;
          return;
        }
        if (cmd === "list") return docs.slice();
        if (cmd === "save") {
          docs.push({ id: args.id, md: args.md, progress: {} });
          return;
        }
        if (cmd === "progress") return;
        if (cmd === "load_chat") return chats.get(args.id) ?? [];
        if (cmd === "save_chat") {
          chats.set(args.id, args.turns);
          return;
        }
        if (cmd === "clear_chat") {
          chats.delete(args.id);
          return;
        }
        if (
          cmd === "schedule_timer" ||
          cmd === "cancel_timer" ||
          cmd === "timer_alert"
        )
          return;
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
  await click(/Recipe .*ingredients/i);
  const editor = page.getByRole("textbox", { name: "Markdown" });
  const richDoc = [
    "# pasta night",
    "",
    "## setup & dishes",
    "- [ ] 1 large pot for boiling noodles",
    "- [ ] 1 bowl for fresh basil and cheese",
    "",
    "## steps",
    "- [ ] boil the noodles until tender, then drain.",
    "",
    "```timer",
    '{"label":"boil noodles","seconds":180}',
    "```",
    "",
    "```mermaid",
    "flowchart LR",
    "a[boil water] -->|3 min| b[add noodles]",
    "b --> c[drain and toss]",
    "```",
    "",
    "```beaver-visual",
    '{"kind":"plot2d","title":"cooling curve","spec":{"xRange":[0,10],"yRange":[0,100],"xLabel":"min","yLabel":"C","curves":[{"expr":"20 + 80*exp(-0.2*x)","label":"temp","color":"moss"}]}}',
    "```",
    "",
    "```beaver-visual",
    '{"kind":"plot3d","title":"heat surface","spec":{"expr":"sin(x)*cos(y)","xRange":[-3,3],"yRange":[-3,3]}}',
    "```",
  ].join("\n");
  await editor.fill(richDoc);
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
  assert.match(await editor.inputValue(), /fresh basil/i);
  await page.keyboard.press("Control+s");
  await page.getByText("Saved locally").waitFor();
  await page.locator(".timer-card").waitFor();
  await page.locator(".mermaid-plot").waitFor();
  await page.locator(".interactive-plot").waitFor();
  await page.locator(".plot-3d").waitFor();
  await snapshot("rich-read");
  await click("Start", page.locator(".timer-card"));
  await page.locator(".timer-dock").waitFor();
  await click("Pause", page.locator(".timer-card"));
  await click("Reset", page.locator(".timer-card"));
  await page.locator(".timer-dock").waitFor({ state: "hidden" });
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
  await click("Home");
  await click("Keep working");
  await click("Undo draft");
  await click("Home");
  await page.locator(".recent").getByText("pasta night", { exact: true }).click();
  await click("Ask Beaver");
  await page.getByText("Use tomatoes").waitFor();
  await click("Clear chat");
  await click("Confirm wipe");
  await page.getByText("Talk to Beaver").waitFor();
  await click("Home");
  await snapshot("recent");
  await click("Local library");
  await page.getByText("Set up a new bridge").click();
  await click("Generate private codes");
  await page.keyboard.press("Escape");
  await sheet.getByLabel("I saved the pairing code somewhere safe").waitFor();
  await snapshot("setup");
  await click("View Code.gs");
  assert.match(
    await sheet.getByLabel("Code.gs", { exact: true }).inputValue(),
    /BEAVER_SIGNING_KEY/,
  );
  await click("Hide Code.gs");
  await sheet.getByLabel("I saved the pairing code somewhere safe").check();
  await sheet
    .getByLabel("Web app URL")
    .fill("https://script.google.com/macros/s/fictional_beaver_test/exec");
  await click("Check and connect");
  await sheet.getByText("No backups yet.").waitFor();
  await click("Back up now");
  await click("Review");
  await snapshot("review");
  await sheet.getByLabel("Keep both versions of changed documents").uncheck();
  await button("Import 1 document").waitFor();
  await click("Cancel");
  await click("Review");
  await click("Import 2 documents");
  await sheet.getByText("Imported 2 documents.").waitFor();
  await click("Review");
  await sheet.getByText(/2 already here/).waitFor();
  await click("Cancel");
  await click("Disconnect this device");
  await click("Disconnect");
  await sheet.getByText("Disconnected.").waitFor();
  await click("Close");
  await page.locator(".recent").getByText("Imported bread").waitFor();
  await page
    .locator(".recent")
    .getByText("pasta night", { exact: true })
    .waitFor();
  for (const width of [1101, 800, 700, 390, 340]) {
    await page.setViewportSize({ width, height: 740 });
    await snapshot("home-" + width);
    await click("Settings");
    await snapshot("settings-" + width);
    await click("API keys");
    await fit();
    await click("Backups");
    await page.getByText("Set up a new bridge").click();
    await click("Generate private codes");
    await snapshot("setup-" + width);
    await click("Discard unused codes");
    await click("Close");
    await page.locator("nav").getByRole("button", { name: "Library" }).click();
    await snapshot("library-" + width);
    await click("Home");
  }
  await page.setViewportSize({ width: 390, height: 740 });
  await click("Talk to Beaver");
  await page.locator(".pane-switch").waitFor();
  assert.equal(await page.locator(".paper").isVisible(), false);
  await snapshot("mobile-chat-390");
  await page.getByLabel("Message", { exact: true }).fill("make soup");
  await click("Send");
  await click("View updated draft");
  await page.getByRole("heading", { name: "Soup" }).waitFor();
  assert.equal(await page.locator(".conversation").isVisible(), false);
  await snapshot("mobile-preview-390");
  await click("Chat", page.locator(".pane-switch"));
  assert.equal(await page.locator(".conversation").isVisible(), true);
  await click("Home");
  await click("Leave");
  await click("Paste notes");
  await page.getByLabel("Message", { exact: true }).fill("tomatoes");
  await click("Create draft");
  await page.getByRole("heading", { name: "Soup" }).waitFor();
  await snapshot("draft-mobile");
  assert.deepEqual(errors, []);
  console.log(
    "Passed: backup setup, import review, conflicts, disconnect, sidebar, drawer, theme, model, mock keys, editing, search, checklists, assistant and responsive layouts",
  );
} finally {
  await browser.close();
}
