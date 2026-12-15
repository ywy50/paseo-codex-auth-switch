import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { SpendingLedger } from "./server/spending.ts";
import { label, options } from "./client/controls.ts";
import { picker } from "./shared/rpc.ts";
import { preferences } from "./shared/settings.ts";
import contribute from "./index.server.ts";

const keys = preferences.schema.parse({
  keyFiles: [
    {
      id: "default",
      name: "API key",
      path: "~/default",
      budget: { billingDay: 31, timeZone: "Asia/Singapore", allowanceUsd: 100 },
    },
    {
      id: "work",
      name: "Work",
      path: "~/work",
      budget: {
        billingDay: 8,
        billingTime: "02:30",
        timeZone: "America/New_York",
      },
    },
    { id: "third", name: "Third", path: "~/other" },
  ],
}).keyFiles;

test("dashboard updates match uncached SQL through mixed turns and clock changes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dashboard-"));
  let now = Date.parse("2026-02-28T15:59:50Z");
  const clock = () => now;
  const ledger = new SpendingLedger(join(root, "new"), clock);
  const Reference = process.env.CODEX_BENCH_REFERENCE
    ? (
        await import(
          pathToFileURL(
            join(process.env.CODEX_BENCH_REFERENCE, "server/spending.ts")
          ).href
        )
      ).SpendingLedger
    : SpendingLedger;
  const reference = new Reference(join(root, "reference"), clock);
  t.after(async () => {
    ledger.close();
    reference.close();
    await rm(root, { recursive: true, force: true });
  });
  const both = async (method, ...args) => {
    await ledger[method](...args);
    await reference[method](...args);
  };
  let revision = 0;
  const files = structuredClone(keys);
  let previous, saved;
  async function compare(i) {
    if (previous)
      assert.deepEqual(previous, saved, "past report mutated at " + i);
    const live = await ledger.summary(files, false, String(revision));
    const cold = await reference.summary(files, false, "fresh-" + i);
    assert.deepEqual(live, cold, "step " + i);
    previous = live;
    saved = structuredClone(live);
  }
  for (let j = 0; j < 3; j++) await both("bind", "a" + j, keys[j].id, true);
  await compare(-1);
  for (let i = 0; i < 600; i++) {
    const j = i % 3,
      key = files[j],
      agent = "a" + j;
    now += 1000;
    if (i === 90) now = Date.parse("2026-03-08T06:59:55Z");
    if (i === 240) now = Date.parse("2026-11-01T05:59:55Z");
    if (i % 67 === 0) now -= 2000;
    if (i % 53 === 1) await both("reset", key.id);
    if (i % 41 === 0) await both("setCycleSpend", key, i / 7);
    if (i % 57 === 0) {
      key.name = "Renamed " + i;
      key.budget.billingDay = (i % 28) + 1;
      revision++;
    }
    const id = String(i);
    await both("observe", agent, id, undefined, now);
    if (i % 4 === 0)
      await both("observe", agent, "future" + i, undefined, now + 3500);
    if (i % 5 === 0)
      await both("observe", agent, "older" + i, undefined, now - 70000);
    if (i % 9 === 0) await both("observe", agent, "same" + i, undefined, now);
    if (i % 7 === 0) await both("observe", agent, id, undefined, now);
    await compare(i + "a");
    if (i % 2 === 0) {
      await both("observe", agent, id, i % 16 === 0 ? 0 : i / 3, now);
      await compare(i + "b");
    }
  }
  assert.deepEqual(await ledger.summary(files), await reference.summary(files));
});

test("bulk import keeps event IDs, latest duplicates and validation past batch boundaries", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "migration-"));
  const ledger = new SpendingLedger(dir, () => Date.UTC(2026, 11, 15));
  t.after(async () => {
    ledger.close();
    await rm(dir, { recursive: true, force: true });
  });
  const samples = Array.from({ length: 2051 }, (_, i) => ({
    eventId: "x:" + i,
    agentId: "x",
    keyId: "default",
    at: Date.UTC(2026, 11, 10),
    costUsd: 1,
    hasCounter: true,
  }));
  samples[2048].eventId = "x:0";
  samples[2048].costUsd = 10;
  const save = () =>
    writeFile(
      join(dir, "spending.json"),
      JSON.stringify({
        version: 1,
        epochs: {},
        bindings: {},
        samples,
        resets: {},
      })
    );
  samples[2049].costUsd = -1;
  await save();
  await assert.rejects(
    ledger.flush(),
    (e) => e.issues[0].path.join(".") === "samples.2049.costUsd"
  );
  samples[2049].costUsd = 1;
  await save();
  assert.equal((await ledger.summary(keys)).keys[0].lifetimeUsd, 2059);
  ledger.close();
  assert.equal((await ledger.summary(keys)).sessions.x, 2059);
});

test("compact caption matches legacy full menu across edits, removals and multiple keys", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "caption-"));
  const old = process.env.PASEO_HOME;
  process.env.PASEO_HOME = dir;
  const handlers = new Map();
  let onSettings, settings;
  const set = (list, revision) =>
    (settings = { status: "ready", revision, values: { keyFiles: list } });
  set(keys, "1");
  const shutdown = contribute({
    registerSettings: () => ({
      read: async () => settings,
      subscribe: (cb) => {
        onSettings = cb;
        return () => {};
      },
    }),
    addHook: () => () => {},
    handle: (c, f) => handlers.set(c, f),
  });
  t.after(async () => {
    await shutdown();
    if (old === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = old;
    await rm(dir, { recursive: true, force: true });
  });
  let compact, menu;
  const subscribe = (input, receive) =>
    handlers.get(picker)(picker.input.parse(input), {
      push: async (e) => receive(picker.event.parse(e)),
    });
  const off = await subscribe(
    { agentId: "a", labelOnly: true },
    (e) => (compact = e)
  );
  const full = await subscribe({ agentId: "a" }, (e) => (menu = e));
  const verify = () => {
    assert.ok(compact.keys.length <= 1);
    assert.equal(label(compact), label(menu));
    assert.deepEqual(
      menu.keys,
      settings.values.keyFiles.map(({ id, name }) => ({ id, name }))
    );
    assert.equal(options(menu, false).length, menu.keys.length + 1);
    assert.ok(!JSON.stringify(compact).includes("~/"));
  };
  verify();
  const { choose } = await import("./shared/rpc.ts");
  const path = join(dir, "key");
  await writeFile(path, "fake-key");
  const single = { ...keys[0], path };
  onSettings(set([single, keys[1]], "2"));
  await handlers.get(choose)(
    { agentId: "a", mode: "api" },
    {
      paseo: {
        agents: {
          ref: () => ({
            refresh: async () => ({
              agent: { provider: "codex", status: "idle" },
            }),
            reload: async () => {},
          }),
        },
      },
    }
  );
  verify();
  assert.equal(label(compact), "Codex: API key · API key");
  onSettings(set([single], "3"));
  verify();
  assert.equal(label(compact), "Codex: API key");
  onSettings(set([{ ...single, name: "New" }], "4"));
  verify();
  onSettings(set([keys[1]], "5"));
  verify();
  assert.equal(label(compact), "Codex: API key unavailable");
  off();
  full();
});
