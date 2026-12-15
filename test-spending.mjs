import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SpendingLedger } from "./server/spending.ts";
import { SpendMonitor } from "./server/monitor.ts";
import { cycleWindow } from "./shared/cycles.ts";
import { preferences } from "./shared/settings.ts";
const config = () =>
  preferences.schema.parse({
    keyFiles: [
      {
        id: "personal",
        name: "Personal",
        path: "~/personal",
        budget: {
          allowanceUsd: 200,
          billingDay: 8,
          timeZone: "Asia/Singapore",
        },
      },
      {
        id: "work",
        name: "Work",
        path: "~/work",
        budget: { allowanceUsd: 50, billingDay: 1, timeZone: "UTC" },
      },
    ],
  }).keyFiles;
async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), "codex-spend-test-"));
  let now = Date.parse("2026-12-08T04:00:00Z");
  const clock = {
    get now() {
      return now;
    },
    set now(v) {
      now = Date.parse(v);
    },
  };
  try {
    await run(new SpendingLedger(dir, () => now), clock, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const row = (report, id = "personal") => report.keys.find((k) => k.id === id);
test("cost deltas are deduplicated, grouped across sessions, and retained across restarts and key switches", () =>
  fixture(async (ledger, clock, dir) => {
    const old = await ledger.bind("a", "personal", true);
    await ledger.observe("a", "t1", 5);
    await ledger.observe("a", "t1", 5);
    await ledger.observe("a", "t2", 6);
    await ledger.bind("b", "personal", true);
    await ledger.observe("b", "t1", 2);
    await ledger.bind("a", "work", true);
    await ledger.observe("a", "t3", 1);
    await ledger.observe("a", "late", 6.5, clock.now, old);
    let report = await ledger.summary(config());
    assert.equal(row(report).lifetimeUsd, 8.5);
    assert.equal(row(report, "work").lifetimeUsd, 1);
    assert.equal(report.sessions.a, 7.5);
    assert.equal(report.sessions.b, 2);
    const restarted = new SpendingLedger(dir, () => clock.now);
    await restarted.observe("a", "t3", 1);
    assert.deepEqual(await restarted.summary(config()), report);
    assert.equal(
      (await stat(join(dir, "spending.sqlite"))).mode & 0o777,
      0o600
    );
    const disk = await readFile(join(dir, "spending.sqlite"), "latin1");
    assert.ok(!disk.includes("~/personal") && !disk.includes("API_KEY"));
  }));
test("resumed counters establish a baseline, counter drops and missing results remain explicit, zero crash totals do not inflate spend", () =>
  fixture(async (ledger) => {
    await ledger.bind("a", "personal");
    await ledger.observe("a", "one", 100);
    await ledger.observe("a", "one", 100);
    await ledger.observe("a", "two", 100.4);
    await ledger.observe("a", "crash", 0);
    await ledger.observe("a", "three", 100.7);
    await ledger.observe("a", "reset", 0.01);
    await ledger.observe("a", "four", 0.05);
    let report = await ledger.summary(config());
    assert.equal(row(report).lifetimeUsd, 0.74);
    assert.equal(row(report).missingSamples, 3);
    await ledger.bind("b", "personal", true);
    await ledger.observe("b", "fallback", undefined);
    await ledger.observe("b", "fallback", 2);
    await ledger.observe("b", "fallback", 2);
    assert.equal(row(await ledger.summary(config())).lifetimeUsd, 2.74);
  }));
test("manual cycle reset zeros the cycle in the same millisecond, preserves history, and scheduled rollover still happens", () =>
  fixture(async (ledger, clock) => {
    await ledger.bind("a", "personal", true);
    await ledger.observe("a", "one", 15);
    let report = await ledger.summary(config());
    const rollover = row(report).resetsAt;
    assert.equal(row(report).remainingUsd, 185);
    await ledger.reset("personal");
    report = await ledger.summary(config());
    assert.equal(row(report).cycleUsd, 0);
    assert.equal(row(report).lifetimeUsd, 15);
    assert.equal(report.sessions.a, 15);
    assert.equal(row(report).resetsAt, rollover);
    await ledger.observe("a", "two", 18);
    assert.equal(row(await ledger.summary(config())).cycleUsd, 3);
    clock.now = "2027-01-07T16:00:00Z";
    report = await ledger.summary(config());
    assert.equal(row(report).cycleUsd, 0);
    assert.equal(row(report).remainingUsd, 200);
    assert.equal(row(report).lifetimeUsd, 18);
  }));
test("spend above the allowance clamps remaining to zero, and no allowance has no balance estimate", () =>
  fixture(async (ledger) => {
    await ledger.bind("a", "work", true);
    await ledger.observe("a", "one", 60);
    let report = await ledger.summary(config());
    assert.equal(row(report, "work").remainingUsd, 0);
    const keys = config();
    keys[1].budget.allowanceUsd = null;
    report = await ledger.summary(keys);
    assert.equal(row(report, "work").remainingUsd, null);
  }));
test("monthly boundaries clamp short months and respect local midnight across DST and year boundaries", () => {
  const window = (at, day, timeZone = "UTC") => {
    const r = cycleWindow(Date.parse(at), {
      allowanceUsd: 200,
      billingDay: day,
      timeZone,
    });
    return {
      start: new Date(r.start).toISOString(),
      end: new Date(r.end).toISOString(),
    };
  };
  assert.deepEqual(window("2027-02-28T12:00:00Z", 31), {
    start: "2027-02-28T00:00:00.000Z",
    end: "2027-03-31T00:00:00.000Z",
  });
  assert.equal(
    window("2028-02-29T12:00:00Z", 31).start,
    "2028-02-29T00:00:00.000Z"
  );
  assert.deepEqual(window("2026-03-10T12:00:00Z", 1, "America/New_York"), {
    start: "2026-03-01T05:00:00.000Z",
    end: "2026-04-01T04:00:00.000Z",
  });
  assert.equal(
    window("2027-01-01T00:00:00Z", 8).start,
    "2026-12-08T00:00:00.000Z"
  );
  assert.equal(
    window("2026-12-07T16:00:00Z", 8, "Asia/Singapore").start,
    "2026-12-07T16:00:00.000Z"
  );
});
test("legacy settings migrate with budgets disabled and cycle fields validate", () => {
  for (const version of [1, 2]) {
    const old =
      version === 1
        ? { keyFile: "~/old" }
        : { keyFiles: [{ id: "default", name: "Old", path: "~/old" }] };
    const next = preferences.schema.parse(preferences.migrate(old, version));
    assert.equal(next.keyFiles[0].budget.allowanceUsd, null);
    assert.equal(next.keyFiles[0].path, "~/old");
  }
  for (const bad of [
    { billingDay: 0 },
    { billingDay: 32 },
    { allowanceUsd: -1 },
    { timeZone: "not/a-zone" },
  ])
    assert.equal(
      preferences.schema.safeParse({
        keyFiles: [{ id: "x", name: "X", path: "~/x", budget: bad }],
      }).success,
      false
    );
});
test("the stream observer records terminal costs once, preserves epoch attribution, and unsubscribes", () =>
  fixture(async (ledger, clock) => {
    let listener,
      closed = 0;
    const monitor = new SpendMonitor(ledger);
    const paseo = {
      agents: {
        ref: () => ({
          timeline: {
            subscribe: (fn) => {
              listener = fn;
              return Object.assign(
                () => {
                  closed++;
                },
                { ready: Promise.resolve() }
              );
            },
          },
        }),
      },
    };
    await ledger.bind("a", "personal", true);
    await monitor.watch(paseo, "a");
    await monitor.noteTurn("a", "one");
    await monitor.missing("a", "one");
    listener({
      agentId: "a",
      timestamp: new Date(clock.now).toISOString(),
      event: {
        type: "turn_completed",
        turnId: "one",
        provider: "codex",
        usage: { totalCostUsd: 4 },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    await ledger.flush();
    assert.equal(row(await ledger.summary(config())).cycleUsd, 4);
    listener({
      agentId: "a",
      timestamp: new Date(clock.now).toISOString(),
      event: {
        type: "turn_completed",
        turnId: "one",
        provider: "codex",
        usage: { totalCostUsd: 4 },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    await ledger.flush();
    assert.equal(row(await ledger.summary(config())).cycleUsd, 4);
    await monitor.stop();
    assert.equal(closed, 1);
  }));
test("corrupted spend state is reported rather than silently resetting totals", () =>
  fixture(async (_ledger, clock, dir) => {
    await writeFile(join(dir, "spending.sqlite"), "not json");
    const damaged = new SpendingLedger(dir, () => clock.now);
    await assert.rejects(damaged.summary(config()));
  }));

test("same-key reopen and credential switch measure only the change from a known baseline", () =>
  fixture(async (ledger) => {
    await ledger.bind("a", "personal");
    await ledger.observe("a", "first", 100);
    assert.equal(row(await ledger.summary(config())).measuredCycle, false);
    await ledger.bind("a", "personal", false, undefined, true);
    await ledger.observe("a", "second", 102);
    await ledger.bind("a", "work", false, 102);
    await ledger.observe("a", "third", 103);
    const report = await ledger.summary(config());
    assert.equal(row(report).cycleUsd, 2);
    assert.equal(row(report, "work").cycleUsd, 1);
    assert.equal(row(report).measuredCycle, true);
  }));

test("setting cycle spend replaces the total and subsequent turns add to it", async () => {
  await fixture(async (ledger, clock, dir) => {
    const keys = config();
    await ledger.bind("agent", keys[0].id, true);
    await ledger.observe("agent", "first", 10);
    await ledger.setCycleSpend(keys[0], 80);
    await ledger.observe("agent", "second", 12);
    const result = await new SpendingLedger(dir, () => clock.now).summary(keys);
    assert.equal(result.keys[0].cycleUsd, 82);
    assert.equal(result.keys[0].lifetimeUsd, 82);
    assert.equal(result.sessions.agent, 12);
    await ledger.setCycleSpend(keys[0], 5);
    assert.equal((await ledger.summary(keys)).keys[0].cycleUsd, 5);
    await ledger.reset(keys[0].id);
    assert.equal((await ledger.summary(keys)).keys[0].cycleUsd, 0);
    assert.equal((await ledger.summary(keys)).keys[0].lifetimeUsd, 5);
  });
});

test("legacy JSON import is transactional, preserves resets and is not replayed", () =>
  fixture(async (ledger, clock, dir) => {
    const path = join(dir, "spending.json");
    const entry = { keyId: "personal", epoch: "old", lastTotal: 4 };
    const data = {
      version: 1,
      bindings: { a: entry },
      epochs: { old: entry },
      samples: [
        {
          eventId: "old:a",
          agentId: "a",
          keyId: "personal",
          at: clock.now,
          costUsd: 4,
          hasCounter: true,
        },
        {
          eventId: "old:b",
          agentId: "a",
          keyId: "personal",
          at: clock.now,
          costUsd: null,
          hasCounter: false,
        },
      ],
      corrections: [{ keyId: "personal", at: clock.now, delta: 1 }],
      resets: { personal: { at: clock.now, after: 1, correctionCount: 1 } },
    };
    await writeFile(path, "invalid");
    await assert.rejects(ledger.summary(config()));
    await writeFile(path, JSON.stringify(data));
    const first = row(await ledger.summary(config()));
    assert.equal(first.lifetimeUsd, 5);
    assert.equal(first.missingSamples, 1);
    assert.equal(first.cycleUsd, 0);
    await ledger.observe("a", "b", 6);
    ledger.close();
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), data);
    const next = row(await ledger.summary(config()));
    assert.equal(next.lifetimeUsd, 7);
    assert.equal(next.cycleUsd, 2);
    assert.equal(next.missingSamples, 0);
    ledger.close();
  }));

test("cache invalidates on revision, future events, cost corrections and rollover", () =>
  fixture(async (ledger, clock) => {
    const keys = config();
    await ledger.bind("a", "personal", true);
    await ledger.observe("a", "one", 3, clock.now + 1000);
    const report = (rev) => ledger.summary(keys, false, rev);
    const first = await report("1");
    assert.deepEqual(first.sessions, {});
    assert.equal(row(first).cycleUsd, 0);
    assert.equal((await report("1")).keys, first.keys);
    clock.now = "2026-12-08T04:00:01Z";
    assert.equal(row(await report("1")).cycleUsd, 3);
    keys[0].budget.allowanceUsd = 50;
    assert.equal(row(await report("2")).remainingUsd, 47);
    await ledger.setCycleSpend(keys[0], 12);
    assert.equal(row(await report("2")).remainingUsd, 38);
    clock.now = "2027-01-07T16:00:00Z";
    assert.equal(row(await report("2")).cycleUsd, 0);
  }));

test("duplicate events do not wake spending clients", () =>
  fixture(async (_ledger, clock, dir) => {
    let pushes = 0;
    const ledger = new SpendingLedger(
      dir,
      () => clock.now,
      () => pushes++
    );
    await ledger.bind("a", "personal", true);
    await ledger.observe("a", "x", undefined);
    await ledger.observe("a", "x", undefined);
    await ledger.observe("a", "x", 2);
    await ledger.observe("a", "x", 2);
    assert.equal(pushes, 2);
    ledger.close();
  }));

test("a future correction and reset take effect only as the clock reaches each one", () =>
  fixture(async (ledger, clock) => {
    const keys = config();
    const report = async () => row(await ledger.summary(keys, false, "same"));
    await ledger.bind("a", "personal", true);
    await ledger.observe("a", "one", 2);
    clock.now = "2026-12-08T04:00:02Z";
    await ledger.setCycleSpend(keys[0], 7);
    clock.now = "2026-12-08T04:00:04Z";
    await ledger.reset("personal");
    clock.now = "2026-12-08T04:00:01Z";
    assert.equal((await report()).cycleUsd, 2);
    clock.now = "2026-12-08T04:00:02Z";
    assert.equal((await report()).cycleUsd, 7);
    clock.now = "2026-12-08T04:00:04Z";
    assert.equal((await report()).cycleUsd, 0);
    ledger.close();
  }));

test("session reads expire on future costs, replacement, key changes, clock reversal and close", () =>
  fixture(async (ledger, clock) => {
    await ledger.bind("a", "personal", true);
    await ledger.observe("a", "one", 2);
    await ledger.observe("a", "two", 3, clock.now + 1000);
    assert.equal(ledger.session("a"), 2);
    assert.equal(ledger.session("a"), 2);
    clock.now = "2026-12-08T04:00:01Z";
    assert.equal(ledger.session("a"), 3);
    clock.now = "2026-12-08T04:00:00Z";
    assert.equal(ledger.session("a"), 2);
    await ledger.bind("a", "work", true);
    await ledger.observe("a", "three", undefined);
    assert.equal(ledger.session("a"), 2);
    await ledger.observe("a", "three", 5);
    assert.equal(ledger.session("a"), 7);
    assert.equal(ledger.session("b"), 0);
    ledger.close();
    assert.equal(ledger.session("b"), 0);
    assert.equal(ledger.session("a"), 7);
    ledger.close();
  }));

test("a stream reconnect resets the baseline before events and cannot undo a concurrent key switch", () =>
  fixture(async (ledger, clock) => {
    let send;
    const monitor = new SpendMonitor(ledger);
    await ledger.bind("a", "personal", true);
    await monitor.watch(
      {
        agents: {
          ref: () => ({
            timeline: {
              subscribe(fn) {
                send = (event) =>
                  fn({ event, timestamp: new Date(clock.now).toISOString() });
                return Object.assign(() => {}, { ready: Promise.resolve() });
              },
            },
          }),
        },
      },
      "a"
    );
    send({ type: "subscription_restored" });
    send({ type: "turn_started", turnId: "first" });
    send({
      type: "turn_completed",
      turnId: "first",
      usage: { totalCostUsd: 99 },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ledger.session("a"), 0);
    assert.equal(row(await ledger.summary(config())).missingSamples, 1);
    send({ type: "subscription_restored" });
    await ledger.bind("a", "work", true);
    await monitor.stop();
    assert.equal((await ledger.binding("a")).keyId, "work");
    ledger.close();
  }));

test("schedule cache keeps manual resets separate and handles both DST transitions", () => {
  const budget = {
    billingDay: 8,
    billingTime: "02:30",
    timeZone: "America/New_York",
    allowanceUsd: null,
  };
  const gap = Date.parse("2026-03-08T07:00:00Z");
  assert.equal(cycleWindow(gap - 1, budget).end, gap);
  assert.equal(cycleWindow(gap, budget).start, gap);
  assert.equal(cycleWindow(gap + 10, budget, gap + 5).start, gap + 5);
  assert.equal(cycleWindow(gap + 10, budget).start, gap);
  assert.equal(cycleWindow(gap - 1, budget).end, gap);
  budget.billingDay = 1;
  budget.billingTime = "01:30";
  const fold = Date.parse("2026-11-01T05:30:00Z");
  assert.equal(cycleWindow(fold - 1, budget).end, fold);
  assert.equal(cycleWindow(fold + 3600000, budget).start, fold);
});
