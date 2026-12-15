import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { cycleWindow } from "../shared/cycles";
import type { KeyFile } from "../shared/settings";
import type { SpendingState } from "../shared/spending";

const sampleSchema = z.object({
  eventId: z.string(),
  agentId: z.string(),
  keyId: z.string(),
  at: z.number(),
  costUsd: z.number().nonnegative().nullable(),
  hasCounter: z.boolean(),
});
const bindingSchema = z.object({
  keyId: z.string().nullable(),
  epoch: z.string(),
  lastTotal: z.number().nonnegative().nullable(),
});
const ledgerSchema = z.object({
  version: z.literal(1),
  bindings: z.record(z.string(), bindingSchema),
  epochs: z.record(z.string(), bindingSchema).default({}),
  samples: z.array(sampleSchema),
  corrections: z.array(z.object({ keyId: z.string(), at: z.number(), delta: z.number() })).default([]),
  resets: z.record(
    z.string(),
    z.object({ correctionCount: z.number().optional(), at: z.number(), after: z.number().int().nonnegative() }),
  ),
});
type Ledger = z.infer<typeof ledgerSchema>;
const money = (value: number) => Math.round(value * 1e9) / 1e9;
export class SpendingLedger {
  private data: Ledger = {
    version: 1,
    bindings: {},
    epochs: {},
    samples: [],
    resets: {},
    corrections: [],
  };
  private pending = Promise.resolve();
  private readonly ready: Promise<void>;
  constructor(
    private dir: string,
    private now: () => number = Date.now,
  ) {
    this.ready = readFile(join(dir, "spending.json"), "utf8")
      .then((raw) => {
        this.data = ledgerSchema.parse(JSON.parse(raw));
      })
      .catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
  }
  private change(operation: (data: Ledger) => void) {
    const task = this.pending
      .catch(() => {})
      .then(async () => {
        await this.ready;
        const next = structuredClone(this.data);
        operation(next);
        await mkdir(this.dir, { recursive: true, mode: 0o700 });
        await writeFile(
          join(this.dir, "spending.json.tmp"),
          JSON.stringify(next) + "\n",
          { mode: 0o600 },
        );
        await rename(
          join(this.dir, "spending.json.tmp"),
          join(this.dir, "spending.json"),
        );
        this.data = next;
      });
    this.pending = task;
    return task;
  }
  async bind(agentId: string, keyId: string | null, fresh = false, baseline?: number, resume = false) {
    const epoch = randomUUID();
    await this.change((data) => {
      const prior = data.bindings[agentId];
      const lastTotal = fresh ? 0 : baseline !== undefined && Number.isFinite(baseline) && baseline >= 0 ? baseline : resume && prior?.keyId === keyId ? prior.lastTotal : null;
      data.bindings[agentId] = { keyId, epoch, lastTotal };
      data.epochs[epoch] = { ...data.bindings[agentId] };
    });
    return epoch;
  }
  async binding(agentId: string) {
    await this.pending;
    await this.ready;
    return this.data.bindings[agentId]
      ? { ...this.data.bindings[agentId] }
      : undefined;
  }
  async restoreBinding(
    agentId: string,
    previous: z.infer<typeof bindingSchema> | undefined,
  ) {
    await this.change((data) => {
      if (previous) data.bindings[agentId] = previous;
      else delete data.bindings[agentId];
    });
  }
  async observe(
    agentId: string,
    turnId: string,
    total: number | undefined,
    at = this.now(),
    expectedEpoch?: string,
  ) {
    await this.change((data) => {
      const current = data.bindings[agentId];
      const binding = expectedEpoch
        ? data.epochs[expectedEpoch]
        : current
          ? data.epochs[current.epoch]
          : undefined;
      if (!binding?.keyId) return;
      const eventId = `${binding.epoch}:${turnId}`;
      const existing = data.samples.find(
        (sample) => sample.eventId === eventId,
      );
      if (existing?.hasCounter || (existing && total === undefined)) return;
      let costUsd: number | null = null;
      if (typeof total === "number" && Number.isFinite(total) && total >= 0) {
        if (binding.lastTotal !== null && total >= binding.lastTotal)
          costUsd = money(total - binding.lastTotal);
        // A crash can report zero. Keep the last real counter so a later success can recover its delta.
        if (total > 0 || binding.lastTotal === 0) binding.lastTotal = total;
        if (current?.epoch === binding.epoch)
          current.lastTotal = binding.lastTotal;
      }
      const sample = {
        eventId,
        agentId,
        keyId: binding.keyId,
        at: total !== undefined ? at : (existing?.at ?? at),
        costUsd,
        hasCounter:
          typeof total === "number" && Number.isFinite(total) && total >= 0,
      };
      if (existing) Object.assign(existing, sample);
      else data.samples.push(sample);
    });
  }
  async reset(keyId: string) {
    await this.change((data) => {
      data.resets[keyId] = { at: this.now(), after: data.samples.length, correctionCount: data.corrections.length };
    });
  }
  async setCycleSpend(key: KeyFile, amount: number) {
    if (!Number.isFinite(amount) || amount < 0) throw new Error("Enter a nonnegative USD amount.");
    await this.change(data => {
      const now = this.now();
      const current = this.snapshot([key], data, now).keys[0].cycleUsd;
      data.corrections.push({ keyId: key.id, at: now, delta: money(amount - current) });
    });
  }
  async summary(keys: KeyFile[]): Promise<SpendingState> {
    await this.pending;
    await this.ready;
    return this.snapshot(keys, this.data, this.now());
  }
  private snapshot(keys: KeyFile[], data: Ledger, now: number): SpendingState {
    const sessions: Record<string, number> = {};
    for (const sample of data.samples)
      if (sample.costUsd !== null && sample.at <= now)
        sessions[sample.agentId] = money(
          (sessions[sample.agentId] ?? 0) + sample.costUsd,
        );
    return {
      updatedAt: new Date(now).toISOString(),
      sessions,
      keys: keys.map((key) => {
        const { start, end } = cycleWindow(
          now,
          key.budget,
          data.resets[key.id]?.at,
        );
        const samples = data.samples.filter(
          (sample) => sample.keyId === key.id && sample.at <= now,
        );
        const reset = data.resets[key.id];
        const cycle = data.samples.filter(
          (sample, index) =>
            sample.keyId === key.id &&
            sample.at >= start &&
            sample.at <= now &&
            sample.at < end &&
            (!reset || reset.at < start || index >= reset.after),
        );
        const sum = (rows: typeof samples) =>
          money(rows.reduce((total, row) => total + (row.costUsd ?? 0), 0));
        const opening = key.priorSpend;
        const openingThisCycle = opening && opening.at >= start && opening.at < end &&
          (!reset || opening.at > reset.at) ? opening.cycleUsd : 0;
        const corrections = data.corrections.filter(row => row.keyId === key.id && row.at <= now);
        const currentCorrections = data.corrections.slice(reset?.correctionCount ?? 0)
          .filter(row => row.keyId === key.id && row.at >= start && row.at <= now);
        const adjustment = (rows: typeof corrections) => rows.reduce((sum, row) => sum + row.delta, 0);
        const cycleUsd = money(sum(cycle) + openingThisCycle + adjustment(currentCorrections)),
          allowance = key.budget.allowanceUsd;
        return {
          id: key.id,
          name: key.name,
          path: key.path,
          measuredCycle: currentCorrections.length > 0 || openingThisCycle > 0 || cycle.some((s) => s.costUsd !== null),
          lifetimeUsd: money(sum(samples) + adjustment(corrections) + (opening?.earlierUsd ?? 0) + (opening?.cycleUsd ?? 0)),
          cycleUsd,
          allowanceUsd: allowance,
          remainingUsd:
            allowance === null
              ? null
              : money(Math.max(0, allowance - cycleUsd)),
          cycleStartsAt: new Date(start).toISOString(),
          resetsAt: new Date(end).toISOString(),
          firstTrackedAt: samples.length
            ? new Date(
                samples.reduce((min, s) => Math.min(min, s.at), Infinity),
              ).toISOString()
            : null,
          missingSamples: cycle.filter((sample) => sample.costUsd === null)
            .length,
        };
      }),
    };
  }
  async flush() {
    await this.pending;
    await this.ready;
  }
}
