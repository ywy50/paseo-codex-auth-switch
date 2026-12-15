import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

await mkdir("dist/preview", { recursive: true });
await mkdir("assets", { recursive: true });
await build({
  entryPoints: ["tools/preview/main.tsx"],
  outfile: "dist/preview/main.js",
  bundle: true,
  platform: "browser",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"', __DEV__: "false" },
  alias: {
    "react-native": "react-native-web",
    "@getpaseo/plugin/client/ui": resolve("tools/preview/ui.tsx"),
    "@getpaseo/plugin/client": resolve("tools/preview/settings.ts"),
    "@getpaseo/plugin": resolve("tools/preview/sdk.ts"),
  },
});
const files = new Map([
  [
    "/",
    [
      "text/html",
      Buffer.from(
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/main.js"></script>',
      ),
    ],
  ],
  ["/main.js", ["text/javascript", await readFile("dist/preview/main.js")]],
  ["/style.css", ["text/css", await readFile("tools/preview/style.css")]],
  [
    "/icon",
    [
      "text/html",
      Buffer.from(
        "<style>html,body{margin:0;width:256px;height:256px}</style>" +
          (await readFile("tools/preview/icon.svg", "utf8")),
      ),
    ],
  ],
]);
const server = createServer((req, res) => {
  const f = files.get(new URL(req.url, "http://localhost").pathname);
  if (!f) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": f[0] });
  res.end(f[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1040, height: 1150 },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (error) => {
    throw error;
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  await page.goto(base);
  await page
    .getByRole("button", { name: "Codex authentication", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Use API key: Work" }).click();
  await page
    .getByRole("button", { name: "Codex authentication", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Use ChatGPT login" }).waitFor();
  await page.locator(".frame").screenshot({ path: "assets/picker.png" });
  await page.getByRole("menuitem", { name: "Use ChatGPT login" }).click();
  await page
    .getByRole("button", { name: "Codex authentication", exact: true })
    .filter({ hasText: "Codex: ChatGPT login" })
    .waitFor();
  await page.goto(base + "/?view=settings");
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  await page.getByRole("textbox", { name: "API key file on host" }).waitFor();
  await page.locator(".frame").screenshot({ path: "assets/settings.png" });
  const time=page.getByRole("textbox",{name:"Start time (24-hour HH:MM)"});
  await time.fill("1:");
  if (await page.getByRole("button",{name:"Save changes",exact:true}).isEnabled()) throw Error("Incomplete time accepted");
  await time.fill("00:00");
  await page.getByRole("button", { name: "Add API key", exact: true }).click();
  await page.getByRole("textbox", { name: "Name in session picker", exact: true }).fill("Personal");
  await page
    .getByRole("textbox", { name: "API key file on host" })
    .fill("~/keys/secondary");
  const statusBox = await page.getByText("Unsaved changes", {exact: true}).boundingBox();
  const saveBox = await page.getByRole("button", {name: "Save changes", exact: true}).boundingBox();
  if (!statusBox || !saveBox || Math.abs(statusBox.x + statusBox.width / 2 - saveBox.x - saveBox.width / 2) > 1) throw Error("Unsaved changes must be centered over Save");
  const editedCard = page.locator(".settings-card").filter({has: page.getByRole("textbox", {name: "Monthly budget (USD)"})});
  if (await editedCard.getByRole("button", {name: "Save changes", exact: true}).count() !== 1) throw Error("Save must be inside the edited card");
  await page.reload();
  await page.getByText("Unsaved changes", {exact:true}).waitFor();
  if (await page.getByRole("textbox", {name: "API key file on host"}).inputValue() !== "~/keys/secondary") throw Error("Reload lost the settings draft");
  if (
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .isEnabled()
  )
    throw new Error("Duplicate names must block saving.");
  await page
    .getByRole("textbox", { name: "Name in session picker", exact: true })
    .fill("Secondary");
  await page
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await page
    .getByText(
      "Changes saved",
      { exact: true },
    )
    .waitFor();
  await page.getByRole("button", { name: "Edit key and budget for Work" }).click();
  await page
    .getByRole("button", { name: "Remove key from picker", exact: true })
    .click();
  await page.getByRole("button", {name: "Cancel", exact: true}).click();
  await page.getByRole("button", {name: /UTC ▾/}).click();
  await page.getByRole("textbox", {name: "Find time zone"}).fill("Tokyo");
  await page.getByRole("button", {name: /Asia\/Tokyo/}).click();
  await page.getByRole("button", {name: "Remove key from picker"}).click();
  await page.getByRole("button", {name: "Confirm removal"}).click();
  await page
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await page
    .getByText(
      "Saved",
      { exact: true },
    )
    .waitFor();
  await page.getByRole("button", { name: "Edit key and budget for Secondary" }).waitFor();
  await page.getByRole("button", { name: "Codex API keys", exact: true }).click();
  await page.getByText("≤ $161.50", {exact:true}).waitFor();
  await page.locator(".frame").screenshot({ path: "assets/spending.png" });
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  await page.getByRole("textbox", {name: "Current cycle spend (USD)"}).fill("154");
  await page.getByRole("button", {name: "Save changes", exact: true}).click();
  await page.getByText("Changes saved", {exact:true}).waitFor();
  await page.getByText("$154.00", {exact:true}).waitFor();
  await page.getByRole("textbox", {name: "Current cycle spend (USD)"}).waitFor({state:"hidden"});
  await page.getByText("≤ $46.00", {exact:true}).waitFor();
  await page.getByText("77% used", {exact:true}).waitFor();
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  await page
    .getByRole("button", { name: "Start new cycle for Personal", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm new cycle", exact: true })
    .click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Current cycle spend (USD)"]')?.value === "0");
  await page.getByRole("button", {name:"Tracking details", exact:true}).first().click();
  await page.getByText("All time: $187.50 recorded").waitFor();
  await page
    .getByRole("textbox", { name: "Monthly budget (USD)" })
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/?view=usage&compact=1");
  await page.getByText("≤ $161.50", {exact:true}).waitFor();
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    )
  )
    throw new Error("Compact spending screen overflows horizontally.");
  await page
    .locator(".frame")
    .screenshot({ path: "dist/preview/spending-compact.png" });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 500], [1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto(base + "/?view=usage" + (width < 600 ? "&compact=1" : ""));
    // Give the plugin a bounded host surface so its own scroll view handles short windows.
    await page.addStyleTag({content: ".usage{position:fixed;inset:0;display:flex;flex-direction:column;padding:0;min-height:0;overflow:hidden}"});
    await page.getByRole("button", {name: "Edit key and budget for Work"}).click();
    await page.getByRole("textbox", {name: "Monthly budget (USD)"}).fill("90");
    const save = page.getByRole("button", {name: "Save changes", exact:true});
    await save.scrollIntoViewIfNeeded();
    const inside = el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1;
    };
    if (!await save.evaluate(inside)) throw Error("Save clipped at " + width + "x" + height);
    await save.click();
    const note = page.getByText("Changes saved", {exact:true});
    await note.scrollIntoViewIfNeeded();
    if (!await note.evaluate(inside)) throw Error("Confirmation clipped at " + width + "x" + height);
  }
  await page.evaluate(() => sessionStorage.setItem("codex-auth:draft:demo",
    JSON.stringify({base:"[]", keys:[{}], editing:null})));
  await page.goto(base + "/?view=settings");
  await page.getByRole("button", {name: "Edit key and budget for Personal"}).waitFor();
  const remoteSave = (name) => page.evaluate(name => {
    window.dispatchEvent(new CustomEvent("preview-settings", {detail: {
      keyFiles: [{id:"default", name, path:"~/test-key"}]
    }}));
  }, name);
  await remoteSave("Remote");
  await page.getByRole("button", {name: "Edit key and budget for Remote"}).click();
  const input = page.getByRole("textbox", {name:"Name in session picker"});
  await input.fill("Local");
  await remoteSave("Later");
  await page.getByText("Host settings changed. Discard this draft to reload.").waitFor();
  if (await input.inputValue() !== "Local") throw Error("Remote save discarded a local edit");
  await page.getByRole("button", {name: "Discard changes"}).click();
  await page.getByRole("button", {name: "Edit key and budget for Later"}).waitFor();
  await page.goto(base + "/icon");
  await page.setViewportSize({ width: 256, height: 256 });
  await page.screenshot({ path: "assets/icon.png", omitBackground: true });
  console.log(
    "Captured picker and settings UI previews with demo host data; settings save and both menu paths render.",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
