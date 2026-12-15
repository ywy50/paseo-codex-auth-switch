import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { SpendingLedger } from "../server/spending.ts";

if (!global.gc)
  throw Error("Use node --expose-gc --import tsx tools/bench.mjs");
const dir = await mkdtemp(join(tmpdir(), "auth-bench-"));
const now = Date.UTC(2026, 11, 15);
const size = 50000;
const keys = Array.from({ length: 20 }, (_, i) => ({
  id: "key" + i,
  name: "Key " + i,
  path: "~/demo",
  budget: {
    timeZone: "UTC",
    billingDay: 1,
    billingTime: "00:00",
    allowanceUsd: null,
  },
}));
async function seed() {
  const bindings = {},
    epochs = {},
    samples = [];
  for (let i = 0; i < size; i++) {
    const agentId = "a" + (i % 1000),
      epoch = "e" + (i % 1000),
      keyId = keys[i % keys.length].id;
    bindings[agentId] = epochs[epoch] = { keyId, epoch, lastTotal: 1 };
    samples.push({
      agentId,
      eventId: epoch + ":" + i,
      keyId,
      at: now - size + i,
      costUsd: 1,
      hasCounter: true,
    });
  }
  await writeFile(
    join(dir, "spending.json"),
    JSON.stringify({ version: 1, bindings, epochs, samples, resets: {} })
  );
}
async function measure(name, count, operation) {
  const start = performance.now(),
    initial = process.cpuUsage();
  for (let i = 0; i < count; i++) await operation(i);
  const cpu = process.cpuUsage(initial);
  console.log(
    name,
    count,
    "wall ms",
    +(performance.now() - start).toFixed(2),
    "CPU ms",
    (cpu.user + cpu.system) / 1000
  );
}
try {
  await seed();
  const workload = process.cpuUsage();
  global.gc();
  const heap = process.memoryUsage().heapUsed;
  let db;
  await measure("open+legacy", 1, async () => {
    db = new SpendingLedger(dir, () => now);
    await db.flush();
  });
  assert.equal(
    (await db.summary(keys, true, "fixture-v1")).keys[0].cycleUsd,
    2500
  );
  global.gc();
  console.log("retained heap bytes", process.memoryUsage().heapUsed - heap);
  await measure("warm summaries", 200, () =>
    db.summary(keys, true, "fixture-v1")
  );
  await measure("duplicate", 20, () => db.observe("a0", "0", 1));
  await measure("append", 20, (i) => db.observe("a0", "new" + i, 2 + i));
  assert.equal(
    (await db.summary(keys, true, "fixture-v1")).keys[0].cycleUsd,
    2520
  );
  console.log("peak RSS KiB", process.resourceUsage().maxRSS);
  await db.close?.();
  const total = process.cpuUsage(workload);
  console.log("Workload CPU ms", (total.user + total.system) / 1000);
} finally {
  await rm(dir, { recursive: true, force: true });
}
