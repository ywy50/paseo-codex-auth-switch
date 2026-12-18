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
  await page.goto(base+"/?provider=opencode&routed");
  await page.getByRole("button",{name:"OpenCode · API key: Work"}).waitFor({timeout:4000});
  await page.getByLabel("Reasoning effort").selectOption("high",{timeout:4000});
  await page.getByLabel("Select speed").selectOption("flex");
  const plan=page.getByRole("button",{name:"Toggle plan mode"});
  await plan.click();
  if(await plan.getAttribute("aria-pressed")!=="true" || await page.getByLabel("Select speed").inputValue()!=="flex" || await page.getByLabel("Reasoning effort").inputValue()!=="high") throw Error("OpenCode controls diverged");
  await page.goto(base);
  await page.evaluate(() => {
    function simulatedMenu(x, y) {
      const overlay = document.createElement("div");
      const holder = document.createElement("div");
      const surface = document.createElement("div");
      const icon = document.createElement("span");
      surface.dataset.menuSurface = "true";
      Object.assign(surface.style, { position: "fixed", left: x + "px", top: y + "px", width: "280px", height: "96px" });
      surface.append(icon);
      holder.append(surface);
      overlay.append(holder);
      document.body.append(overlay);
      return { overlay, icon };
    }
    const stray = simulatedMenu(12, 12);
    const source = simulatedMenu(600, 750);
    const detachStray = window.suppressUnanchoredCopy("demo", stray.icon);
    if (stray.overlay.inert) throw new Error("A single menu must stay visible.");
    const detachSource = window.suppressUnanchoredCopy("demo", source.icon);
    if (!stray.overlay.inert || source.overlay.inert) throw new Error("Only the duplicate overlay should be hidden.");
    detachSource();
    if (stray.overlay.inert) throw new Error("Overlay state must be restored on cleanup.");
    detachStray();
    stray.overlay.remove();
    source.overlay.remove();
  });
  const trigger = page.getByRole("button", {name:"Codex authentication", exact:true});
  const login = page.getByRole("menuitem", { name: "Use ChatGPT login" });
  const work = page.getByRole("menuitem", { name: "Use API key: Work" });
  await page.goto(base + "/?duplicate&status=running");
  await trigger.click();
  await login.waitFor();
  if (await page.locator(".pill").count() !== 1 || await page.locator(".menu button:enabled").count())
    throw Error("Multiple panes must share a single busy menu");
  await page.goto(base + "/?provider=claude");
  if (await page.locator(".pill").count()) throw Error("Unexpected non-Codex pill");
  await page.goto(base);
  const checkSelection = async (active, other) => {
    await active.waitFor();
    if (!await active.isDisabled() || !await other.isEnabled() ||
        !await active.locator('[data-icon=CircleCheck]').count() ||
        !await other.locator('[data-icon=Circle]').count() ||
        !await trigger.locator('[data-icon=KeyRound]').count() ||
        !await trigger.locator('[data-icon=ChevronUp]').count()) throw Error("Incorrect Paseo menu icons or states");
  };
  await page
    .getByRole("button", { name: "Codex authentication", exact: true })
    .click();
  await checkSelection(login, work);
  await page.getByRole("menuitem", { name: "Use API key: Work" }).click();
  await page
    .getByRole("button", { name: "Codex authentication", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Use ChatGPT login" }).waitFor();
  await checkSelection(work, login);
  await page.getByRole("menuitem",{name:"Use API key: Work · OpenCode"}).waitFor();
  if(await page.getByRole('menuitem',{name:/model menu/}).count())throw Error('Unexpected provider setup');
  await page.locator(".frame").screenshot({ path: "assets/picker.png" });
  await page.getByRole("menuitem", { name: "Use ChatGPT login" }).click();
  await page
    .getByRole("button", { name: "Codex authentication", exact: true })
    .filter({ hasText: "Codex: ChatGPT login" })
    .waitFor();
  await page.goto(base + "/?view=settings");
  const personalDefault = page.getByRole("switch",{name:"Default for new chats: Personal"});
  const workDefault = page.getByRole("switch",{name:"Default for new chats: Work"});
  const saveDefault = page.getByRole("button",{name:"Save changes",exact:true});
  await personalDefault.click();
  if (!await personalDefault.isChecked() || await workDefault.isChecked()) throw Error("Old default still active");
  await saveDefault.click();
  await saveDefault.waitFor({state:"hidden"});
  if (!await personalDefault.isChecked()) throw Error("Default did not persist");
  await personalDefault.click();
  if (await personalDefault.isChecked()) throw Error("Cannot clear the default");
  await page.getByRole("button",{name:"Discard changes"}).click();
  if (!await personalDefault.isChecked()) throw Error("Discard lost the default");
  await personalDefault.click();
  await saveDefault.click();
  await saveDefault.waitFor({state:"hidden"});
  if (await personalDefault.isChecked() || await workDefault.isChecked()) throw Error("Default still set after clearing");
  await page.goto(base + "/?view=settings");
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  await page.getByRole("textbox", { name: "API key file on host" }).waitFor();
  await page.locator(".frame").screenshot({ path: "assets/settings.png" });
  const harness = page.getByLabel("Harness",{exact:true});
  if ((await harness.locator("option").allTextContents()).join(",") !== "Codex,OpenCode,Pi,Oh My Pi") throw Error("Unexpected harness options");
  await harness.selectOption("opencode");
  await page.getByRole("button",{name:"Discard changes"}).click();
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  if(await harness.inputValue()!=="codex") throw Error("Discard failed to restore harness");
  await harness.selectOption("opencode");
  await saveDefault.click();
  await harness.waitFor({state:"hidden"});
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  if (await harness.inputValue()!=="opencode") throw Error("Saved harness was lost");
  await page.goto(base + "/?view=settings");
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  const date = page.getByLabel("Next monthly budget reset date", { exact: true });
  const time = page.getByLabel("Billing cycle start time", { exact: true });
  const saveChanges = page.getByRole("button", {name:"Save changes", exact:true});
  const resetLayout = async () => {
    const at = page.getByText("at", {exact:true});
    const [a,b,c] = await Promise.all([date,at,time].map(el => el.boundingBox()));
    if (!a || !b || !c || a.x+a.width>b.x || b.x+b.width>c.x || Math.abs(a.y-c.y)>2 ||
        c.x+c.width>page.viewportSize().width || Math.abs(a.y+a.height/2-b.y-b.height/2)>2)
      throw Error("Reset controls misaligned at " + page.viewportSize().width + "px " + JSON.stringify([a,b,c]));
  };
  await resetLayout();
  if ((await date.getAttribute("type")) !== "date" || (await time.getAttribute("type")) !== "time" ||
      await time.getAttribute("step") !== "60") throw Error("Expected a calendar and minute picker");
  await time.fill("");
  if (await saveChanges.isEnabled()) throw Error("Incomplete time accepted");
  await page.getByText("Enter a valid time in HH:MM format.", {exact:true}).waitFor();
  if (!await date.inputValue()) throw Error("Clearing the time erased the selected date");
  await time.fill("00:00");
  await page.getByRole("button", { name: "Add API key", exact: true }).click();
  const blank = page.locator(".settings-card").filter({hasText:"New key file"});
  await blank.getByText("Give each key file a name.", {exact:true}).waitFor();
  for (const text of ["Choose a file on the daemon host", "Hide settings", "Session authentication",
      "Budget and billing cycle", "Next monthly budget reset", "Billing cycle time zone", "UTC ▾",
      "Unsaved changes", "Discard changes", "Remove key from picker"])
    await blank.getByText(text, {exact:true}).waitFor();
  if (!await saveChanges.isDisabled() || !/-01$/.test(await date.inputValue()) || await time.inputValue() !== "00:00")
    throw Error("Incorrect new-key defaults");
  await resetLayout();
  await blank.screenshot({path:"dist/preview/new-key.png"});
  await date.fill((await date.inputValue()).slice(0,8) + "17");
  await time.fill("14:35");
  const checkSchedule = async () => {
    if (!/-17$/.test(await date.inputValue()) || await time.inputValue() !== "14:35")
      throw Error("Monthly schedule did not survive a draft or save");
  };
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
  await checkSchedule();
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
  await page.getByRole("button", { name: "Edit key and budget for Secondary" }).click();
  await checkSchedule();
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
  await page.locator(".sidebar-row.active [data-icon=Wallet]").waitFor();
  await page.getByText("≤ $161.50", {exact:true}).waitFor();
  await page.locator(".frame").screenshot({ path: "assets/spending.png" });
  const help = page.getByRole("button", { name: "How tracking works" });
  await help.click();
  for (const question of ["What counts as spend?", "How much is left?", "When does the budget reset?", "Which key does a session use?", "What if I remove a key?"])
    await page.getByText(question,{exact:true}).waitFor();
  await help.click();
  await page.getByRole("button", { name: "Edit key and budget for Personal" }).click();
  await page.getByRole("textbox", {name: "Current cycle spend (USD)"}).fill("-1");
  await page.getByText("Enter a nonnegative USD amount.").waitFor();
  if (await saveChanges.isEnabled()) throw Error("Negative correction accepted");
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
    const toggleBox = await workDefault.boundingBox();
    const editBox = await page.getByRole("button", {name:"Edit key and budget for Work"}).boundingBox();
    if (!toggleBox || !editBox || toggleBox.x + toggleBox.width > editBox.x || Math.abs(toggleBox.y + toggleBox.height / 2 - editBox.y - editBox.height / 2) > 1) throw Error("Default and Edit misaligned at " + width);
    // Give the plugin a bounded host surface so its own scroll view handles short windows.
    await page.addStyleTag({content: ".usage{position:fixed;inset:0;display:flex;flex-direction:column;padding:0;min-height:0;overflow:hidden}"});
    await page.getByRole("button", {name: "Edit key and budget for Work"}).click();
    await page.getByRole("textbox", {name: "Monthly budget (USD)"}).fill("90");
    await resetLayout();
    const spend = page.getByLabel("Current cycle spend (USD)");
    if (await spend.evaluate(el => el.getBoundingClientRect().right > el.parentElement.getBoundingClientRect().right + 1)) throw Error("Spend field overlaps allowance");
    if (width === 320) {
      await page.getByRole("button", {name:"Remove key from picker"}).click();
      const removal = page.getByRole("button", {name:"Confirm removal"});
      if (await removal.evaluate(el => el.getBoundingClientRect().right > innerWidth)) throw Error("Removal clipped");
      await page.getByRole("button", {name:"Cancel", exact:true}).click();
    }
    const save = page.getByRole("button", {name: "Save changes", exact:true});
    await save.scrollIntoViewIfNeeded();
    if (width === 320) await page.screenshot({path:"dist/preview/edit-compact.png"});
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
