import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { SpendingLedger } from "../server/spending.ts";
import contribute from "../index.server.ts";
import { picker } from "../shared/rpc.ts";
import { label } from "../client/controls.ts";

if (!global.gc)
  throw Error("Use node --expose-gc --import tsx tools/bench-active.mjs");
const dir = await mkdtemp(join(tmpdir(), "codex-active-"));
process.env.PASEO_HOME = dir;
const keys = Array.from({ length: 20 }, (_, i) => ({
  id: "key" + i,
  name: "Project " + i,
  path: "~/demo",
  budget: {
    billingDay: 1,
    billingTime: "00:00",
    timeZone: "UTC",
    allowanceUsd: 1000,
  },
}));
let now = Date.UTC(2026, 11, 15);
const ledger = new SpendingLedger(dir, () => now);
async function seed() {
  const bindings = {},
    epochs = {},
    samples = [];
  for (let i = 0; i < 50000; i++) {
    const agentId = "a" + (i % 1000),
      epoch = "e" + (i % 1000),
      keyId = keys[i % 20].id;
    bindings[agentId] = epochs[epoch] = { keyId, epoch, lastTotal: 1 };
    samples.push({
      agentId,
      eventId: epoch + ":" + i,
      keyId,
      at: now - 50000 + i,
      costUsd: 0.01,
      hasCounter: true,
    });
  }
  await writeFile(
    join(dir, "spending.json"),
    JSON.stringify({ version: 1, bindings, epochs, samples, resets: {} })
  );
}
async function dashboard(costs) {
  const report = () => ledger.summary(keys, false, "1");
  await report();
  global.gc();
  const initial = process.memoryUsage().heapUsed;
  let peak = initial;
  const cpu = process.cpuUsage(),
    start = performance.now();
  for (let i = 0; i < 200; i++) {
    const agent = "a" + (i % 20);
    now += 1000;
    await ledger.observe(
      agent,
      (costs ? "cost" : "missing") + i,
      costs ? 2 + Math.floor(i / 20) : undefined
    );
    const row = (await report()).keys[i % 20];
    assert.equal(row.cycleUsd, 25 + (costs ? 1 + Math.floor(i / 20) : 0));
    assert.equal(row.missingSamples, costs ? 10 : 1 + Math.floor(i / 20));
    peak = Math.max(peak, process.memoryUsage().heapUsed);
  }
  const elapsed = process.cpuUsage(cpu);
  console.log(costs ? "priced" : "unpriced", {
    cpuMs: (elapsed.user + elapsed.system) / 1000,
    wallMs: performance.now() - start,
    peakHeapGrowth: peak - initial,
  });
}
async function corrections() {
  const report = () => ledger.summary(keys, false, "1");
  await report();
  global.gc();
  const initial = process.memoryUsage().heapUsed;
  let peak = initial;
  const cpu = process.cpuUsage(),
    start = performance.now();
  for (let i = 0; i < 100; i++) {
    now += 1000;
    const j = i % keys.length;
    await ledger.setCycleSpend(keys[j], i + 0.25);
    const row = (await report()).keys[j];
    assert.equal(row.cycleUsd, i + 0.25);
    assert.equal(row.lifetimeUsd, i + 0.25);
    peak = Math.max(peak, process.memoryUsage().heapUsed);
  }
  const elapsed = process.cpuUsage(cpu);
  console.log("100 corrections", {
    cpuMs: (elapsed.user + elapsed.system) / 1000,
    wallMs: performance.now() - start,
    peakHeapGrowth: peak - initial,
  });
}
function sessions() {
  // a0 has 50 original charges of $0.01 and ten new $1 charges.
  assert.equal(ledger.session("a0"), 10.5);
  global.gc();
  const initial = process.memoryUsage().heapUsed;
  let peak = initial;
  const cpu = process.cpuUsage(),
    start = performance.now();
  for (let i = 0; i < 1000; i++) {
    now += 1000;
    assert.equal(ledger.session("a0"), 10.5);
    if (i % 50 === 49) peak = Math.max(peak, process.memoryUsage().heapUsed);
  }
  const elapsed = process.cpuUsage(cpu);
  console.log("1000 session totals", {
    cpuMs: (elapsed.user + elapsed.system) / 1000,
    wallMs: performance.now() - start,
    peakHeapGrowth: peak - initial,
  });
}
async function pills() {
  const handlers = new Map();
  const modes = Object.fromEntries(
    Array.from({ length: 500 }, (_, i) => ["agent" + 2 * i, "api:key19"])
  );
  await mkdir(join(dir, "codex-auth"));
  await writeFile(join(dir, "codex-auth", "modes.json"), JSON.stringify(modes));
  const settings = {
    revision: "1",
    status: "ready",
    values: { keyFiles: keys },
  };
  const stop = contribute({
    handle: (contract, fn) => handlers.set(contract, fn),
    registerSettings: () => ({
      read: async () => settings,
      subscribe: () => () => {},
    }),
    addHook: () => () => {},
  });
  const events = [],
    subscriptions = [];
  let bytes = 0;
  try {
    for (let i = 0; i < 1000; i++) {
      const input = picker.input.parse({
        agentId: "agent" + i,
        labelOnly: true,
      });
      subscriptions.push(
        await handlers.get(picker)(input, {
          push: async (value) => {
            const wire = JSON.stringify(value);
            bytes += Buffer.byteLength(wire);
            events.push(wire);
          },
        })
      );
    }
    for (const wire of events.slice(0, 20))
      picker.event.parse(JSON.parse(wire));
    global.gc();
    const heap = process.memoryUsage().heapUsed;
    const cpu = process.cpuUsage();
    const states = events.map((wire) => picker.event.parse(JSON.parse(wire)));
    for (let i = 0; i < states.length; i++)
      assert.equal(
        label(states[i]),
        i % 2 ? "Codex: ChatGPT login" : "Codex: API key · Project 19"
      );
    const elapsed = process.cpuUsage(cpu);
    global.gc();
    console.log("1000 pill snapshots", {
      wireBytes: bytes,
      cpuMs: (elapsed.user + elapsed.system) / 1000,
      retainedHeap: process.memoryUsage().heapUsed - heap,
    });
    assert.equal(states.length, 1000);
  } finally {
    for (const off of subscriptions) off();
    await stop();
  }
}
try {
  await seed();
  await ledger.flush();
  await dashboard(false);
  await dashboard(true);
  await pills();
  await corrections();
  sessions();
  console.log("peak RSS KiB", process.resourceUsage().maxRSS);
} finally {
  ledger.close();
  await rm(dir, { recursive: true, force: true });
}
