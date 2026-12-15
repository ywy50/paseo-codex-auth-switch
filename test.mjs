import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import contribute from "./index.server.ts";
import { preferences, DEFAULT_KEY_FILE } from "./shared/settings.ts";
import { choose, state, keyFiles } from "./shared/rpc.ts";

test("sessions choose independent key files, resume legacy state, and preserve selections on errors", async () => {
  const dir = await mkdtemp(join(tmpdir(), "codex-auth-test-"));
  const oldHome = process.env.HOME,
    oldPaseo = process.env.PASEO_HOME;
  process.env.HOME = dir;
  process.env.PASEO_HOME = join(dir, "paseo");
  try {
    await mkdir(join(dir, ".secrets"));
    await writeFile(join(dir, ".secrets/paseo-codexapi"), "fake-default-key\n");
    await writeFile(join(dir, "work-key"), "fake-work-key\n");
    await mkdir(join(dir, "paseo/codex-auth"), { recursive: true });
    await writeFile(
      join(dir, "paseo/codex-auth/modes.json"),
      JSON.stringify({ legacy: "api" })
    );
    let keys = [
      { id: "default", name: "Personal", path: DEFAULT_KEY_FILE },
      { id: "work", name: "Work", path: "~/work-key" },
    ];
    const handlers = new Map();
    let hook;
    let busy = false,
      fail = false;
    const launches = [];
    const hooks = new Map();
    const server = {
      registerSettings: () => ({
        subscribe: () => () => {},
        read: async () => ({
          status: "ready",
          values: preferences.schema.parse({ keyFiles: keys }),
        }),
      }),
      addHook: (name, fn) => {
        hooks.set(name, fn);
        if (name === "agent.open.before") hook = fn;
        return () => {};
      },
      handle: (rpc, fn) => handlers.set(rpc, fn),
    };
    const stop = contribute(server);
    const request = (id) => ({
      agentId: id,
      provider: "codex",
      env: { KEEP: "yes", CODEX_HOME: join(dir, ".codex") },
      purpose: "interactive",
      reason: "refresh",
    });
    const ctx = {
      paseo: {
        agents: {
          ref: (id) => ({
            timeline: {
              subscribe: () =>
                Object.assign(() => {}, { ready: Promise.resolve() }),
            },
            refresh: async () => ({
              agent: { provider: "codex", status: busy ? "running" : "idle" },
            }),
            reload: async () => {
              if (fail) throw Error("failed");
              launches.push(await hook({ request: request(id) }, ctx));
            },
          }),
        },
      },
    };
    const select = (agentId, mode) =>
      handlers.get(choose)({ agentId, mode }, ctx);
    const open = (id) => hook({ request: request(id) }, ctx);
    const apiKey = async (id) =>
      JSON.parse(
        await readFile(
          join((await open(id)).env.CODEX_HOME, "auth.json"),
          "utf8"
        )
      ).OPENAI_API_KEY;
    assert.equal(await apiKey("legacy"), "fake-default-key");
    await select("first", "api");
    await select("second", "api:work");
    assert.equal(await apiKey("first"), "fake-default-key");
    assert.equal(await apiKey("second"), "fake-work-key");
    assert.equal(launches[1].env.KEEP, "yes");
    await select("first", "api:work");
    assert.equal(launches.at(-1).agentId, "first");
    keys[1] = { ...keys[1], name: "Company", path: join(dir, "work-key") };
    assert.deepEqual(await handlers.get(keyFiles)(), [
      { id: "default", name: "Personal" },
      { id: "work", name: "Company" },
    ]);
    await writeFile(join(dir, "work-key"), "rotated-work-key\n");
    assert.equal(await apiKey("second"), "rotated-work-key");
    const before = await handlers.get(state)();
    await assert.rejects(select("first", "api:unknown"), /removed/);
    assert.deepEqual(await handlers.get(state)(), before);
    keys[1].path = "~/missing-key";
    await assert.rejects(select("first", "api:work"), /ENOENT/);
    assert.deepEqual(await handlers.get(state)(), before);
    keys[1].path = "~/work-key";
    await writeFile(join(dir, "work-key"), "two\nlines\n");
    await assert.rejects(open("second"), /one nonempty line/);
    await writeFile(join(dir, "work-key"), "rotated-work-key\n");
    busy = true;
    await assert.rejects(select("first", "regular"), /current turn/);
    busy = false;
    fail = true;
    await assert.rejects(
      select("first", "regular"),
      /Previous selection restored/
    );
    fail = false;
    assert.equal((await handlers.get(state)()).first, "api:work");
    await stop();
    const stopAgain = contribute(server);
    assert.equal((await handlers.get(state)()).second, "api:work");
    assert.equal(await apiKey("second"), "rotated-work-key");
    keys = keys.filter((k) => k.id !== "work");
    await assert.rejects(open("second"), /removed/);
    await select("second", "regular");
    assert.deepEqual(launches.at(-1).env, request("second").env);
    const disk = await readFile(
      join(dir, "paseo/codex-auth/modes.sqlite"),
      "latin1"
    );
    assert.equal((await handlers.get(state)()).first, "api:work");
    assert.equal((await handlers.get(state)()).second, "regular");
    assert.ok(
      !disk.includes("fake-") &&
        !disk.includes("rotated-") &&
        !disk.includes("work-key")
    );
    assert.equal(
      await hook({ request: { ...request("first"), provider: "other" } }, ctx),
      undefined
    );
    assert.equal(await open("unselected"), undefined);
    await stopAgain();
  } finally {
    if (oldHome === undefined) delete process.env.HOME;
    else process.env.HOME = oldHome;
    if (oldPaseo === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = oldPaseo;
    await rm(dir, { recursive: true, force: true });
  }
});

test("version 1 settings migrate without losing the configured file", () => {
  const old = { keyFile: "  ~/custom-key  " };
  const next = preferences.schema.parse(preferences.migrate(old, 1));
  assert.deepEqual(next.keyFiles, [
    {
      id: "default",
      name: "API key",
      path: "~/custom-key",
      budget: {
        allowanceUsd: null,
        billingDay: 1,
        billingTime: "00:00",
        timeZone: "UTC",
      },
    },
  ]);
  assert.equal(preferences.schema.parse({}).keyFiles[0].path, DEFAULT_KEY_FILE);
  assert.throws(() => preferences.migrate({ keyFile: "" }, 1));
  assert.throws(() => preferences.migrate(old, 99), /Unsupported/);
});

test("settings reject duplicate names or IDs and invalid paths", () => {
  const base = { id: "work", name: "Work", path: "~/work" };
  const valid = (value) =>
    preferences.schema.safeParse({ keyFiles: value }).success;
  assert.equal(
    valid([
      base,
      { id: "personal", name: "Personal", path: "/tmp/personal-key" },
    ]),
    true
  );
  for (const entry of [
    { ...base, path: "relative/key" },
    { ...base, path: "" },
    { ...base, name: "" },
    { ...base, id: "invalid:id" },
  ])
    assert.equal(valid([entry]), false);
  assert.equal(valid([base, { ...base, name: "Other" }]), false);
  assert.equal(valid([base, { ...base, id: "other", name: "work" }]), false);
  assert.equal(valid([]), false);
});

test("subscribers get scoped mode changes, never key paths, and stop cleanly", async () => {
  const { picker, spendingChanged } = await import("./shared/rpc.ts");
  const dir = await mkdtemp(join(tmpdir(), "picker-"));
  const old = process.env.PASEO_HOME;
  process.env.PASEO_HOME = dir;
  let stop;
  try {
    const handlers = new Map();
    let changed;
    const path = join(dir, "secret");
    await writeFile(path, "test-key");
    const settings = {
      status: "ready",
      revision: "1",
      values: preferences.schema.parse({
        keyFiles: [{ id: "default", name: "Personal", path }],
      }),
    };
    stop = contribute({
      registerSettings: () => ({
        read: async () => settings,
        subscribe: (cb) => {
          changed = cb;
          return () => {};
        },
      }),
      addHook: () => () => {},
      handle: (c, f) => handlers.set(c, f),
    });
    const events = [],
      others = [];
    const sub = (agentId, out) =>
      handlers.get(picker)(
        { agentId },
        {
          push: async (e) => {
            out.push(e);
          },
        }
      );
    const off = await sub("a", events);
    const offOther = await sub("b", others);
    let invalidations = 0;
    const end = handlers.get(spendingChanged)(
      {},
      {
        push: async () => {
          invalidations++;
        },
      }
    );
    assert.deepEqual(events, [
      {
        selected: "regular",
        keys: [{ id: "default", name: "Personal" }],
        invalid: false,
      },
    ]);
    const ctx = {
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
    };
    await handlers.get(choose)({ agentId: "a", mode: "api" }, ctx);
    assert.equal(events.at(-1).selected, "api");
    assert.equal(others.length, 1);
    offOther();
    settings.values.keyFiles[0].name = "Updated";
    settings.revision = "2";
    changed(settings);
    assert.equal(others.length, 1);
    assert.equal(events.at(-1).keys[0].name, "Updated");
    assert.ok(!JSON.stringify(events).includes(path));
    assert.equal(invalidations, 2);
    off();
    end();
    const count = events.length;
    changed(settings);
    assert.equal(invalidations, 2);
    assert.equal(events.length, count);
  } finally {
    await stop?.();
    if (old === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = old;
    await rm(dir, { recursive: true, force: true });
  }
});
