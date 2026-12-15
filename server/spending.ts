import { mkdirSync, readFileSync, openSync, closeSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";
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
  corrections: z
    .array(z.object({ keyId: z.string(), at: z.number(), delta: z.number() }))
    .default([]),
  resets: z.record(
    z.string(),
    z.object({
      correctionCount: z.number().optional(),
      at: z.number(),
      after: z.number().int().nonnegative(),
    })
  ),
});
type Ledger = z.infer<typeof ledgerSchema>;
const money = (value: number) => Math.round(value * 1e9) / 1e9;
type Binding = z.infer<typeof bindingSchema>;
const schema = `
CREATE TABLE epochs(epoch TEXT PRIMARY KEY, keyId TEXT, lastTotal REAL);
CREATE TABLE bindings(agentId TEXT PRIMARY KEY, epoch TEXT REFERENCES epochs);
CREATE TABLE samples(id INTEGER PRIMARY KEY,eventId TEXT UNIQUE, agentId TEXT, keyId TEXT, at INTEGER, cost REAL, counted INTEGER);
CREATE INDEX samples_key ON samples(keyId,at,cost);
CREATE INDEX samples_agent ON samples(agentId,at) WHERE cost IS NOT NULL;
CREATE INDEX samples_time ON samples(at);
CREATE TABLE adjustments(id INTEGER PRIMARY KEY,keyId TEXT, at INTEGER, delta REAL);
CREATE INDEX adjustments_key ON adjustments(keyId,at);
CREATE TABLE resets(keyId TEXT PRIMARY KEY, at INTEGER, sampleId INTEGER, adjustmentId INTEGER);
PRAGMA user_version=1;`;

export class SpendingLedger {
  private db?: DatabaseSync;
  private statements = new Map<string, StatementSync>();
  private cache?: {
    signature: string;
    from: number;
    until: number;
    result: SpendingState;
  };
  constructor(
    private dir: string,
    private now: () => number = Date.now,
    private changed = () => {}
  ) {}
  private stmt(sql: string) {
    let s = this.statements.get(sql);
    if (!s) {
      s = this.open().prepare(sql);
      this.statements.set(sql, s);
    }
    return s;
  }
  private open() {
    if (this.db) return this.db;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const path = join(this.dir, "spending.sqlite");
    closeSync(openSync(path, "a", 0o600));
    const db = (this.db = new DatabaseSync(path));
    try {
      db.exec("PRAGMA busy_timeout=2000; PRAGMA cache_size=-1024;");
      const version = db.prepare("PRAGMA user_version").get()?.user_version;
      if (version === 0) {
        let legacy: Ledger | undefined;
        try {
          legacy = ledgerSchema.parse(
            JSON.parse(readFileSync(join(this.dir, "spending.json"), "utf8"))
          );
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        this.transaction(() => {
          db.exec(schema);
          if (legacy) this.import(legacy);
        });
      } else if (version !== 1)
        throw Error("Unsupported spending database version");
      return db;
    } catch (error) {
      this.close();
      throw error;
    }
  }
  private transaction<T>(fn: () => T) {
    const db = this.open();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  private import(data: Ledger) {
    for (const b of Object.values(data.epochs)) this.putEpoch(b);
    for (const [agent, b] of Object.entries(data.bindings))
      this.putBinding(agent, b);
    for (const s of data.samples) this.insert(s);
    for (const c of data.corrections) this.adjust(c.keyId, c.at, c.delta);
    for (const [key, r] of Object.entries(data.resets))
      this.stmt("INSERT INTO resets VALUES(?,?,?,?)").run(
        key,
        r.at,
        r.after,
        r.correctionCount ?? 0
      );
  }
  private putEpoch(b: Binding) {
    this.stmt(
      "INSERT INTO epochs VALUES(?,?,?) ON CONFLICT(epoch) DO UPDATE SET lastTotal=excluded.lastTotal"
    ).run(b.epoch, b.keyId, b.lastTotal);
  }
  private putBinding(agent: string, b: Binding) {
    this.putEpoch(b);
    this.stmt("INSERT OR REPLACE INTO bindings VALUES(?,?)").run(
      agent,
      b.epoch
    );
  }
  private current(agent: string) {
    return this.stmt(
      "SELECT epoch,keyId,lastTotal FROM bindings JOIN epochs USING(epoch) WHERE agentId=?"
    ).get(agent) as Binding | undefined;
  }
  async binding(agent: string) {
    return this.current(agent);
  }
  async bind(
    agent: string,
    keyId: string | null,
    fresh = false,
    baseline?: number,
    resume = false
  ) {
    const epoch = randomUUID();
    this.transaction(() => {
      const prior = resume ? this.current(agent) : undefined;
      const lastTotal = fresh
        ? 0
        : baseline !== undefined && Number.isFinite(baseline) && baseline >= 0
        ? baseline
        : prior?.keyId === keyId
        ? prior.lastTotal
        : null;
      this.putBinding(agent, { epoch, keyId, lastTotal });
    });
    return epoch;
  }
  async restoreBinding(agent: string, b?: Binding) {
    if (b) this.transaction(() => this.putBinding(agent, b));
    else this.stmt("DELETE FROM bindings WHERE agentId=?").run(agent);
  }
  private insert(s: Ledger["samples"][number]) {
    this.stmt(
      `INSERT INTO samples(eventId,agentId,keyId,at,cost,counted) VALUES(?,?,?,?,?,?) ON CONFLICT(eventId)
     DO UPDATE SET at=excluded.at,cost=excluded.cost,counted=excluded.counted`
    ).run(s.eventId, s.agentId, s.keyId, s.at, s.costUsd, Number(s.hasCounter));
  }
  private invalidate() {
    this.cache = undefined;
    this.changed();
  }
  async observe(
    agentId: string,
    turnId: string,
    total: number | undefined,
    at = this.now(),
    expectedEpoch?: string
  ) {
    const binding = expectedEpoch
      ? (this.stmt("SELECT * FROM epochs WHERE epoch=?").get(expectedEpoch) as
          | Binding
          | undefined)
      : this.current(agentId);
    if (!binding?.keyId) return;
    const keyId = binding.keyId;
    const eventId = binding.epoch + ":" + turnId;
    const existing = this.stmt(
      "SELECT counted FROM samples WHERE eventId=?"
    ).get(eventId);
    const hasCounter =
      total !== undefined && Number.isFinite(total) && total >= 0;
    if (existing && (existing.counted || !hasCounter)) return;
    this.transaction(() => {
      let costUsd = null;
      if (hasCounter) {
        if (binding.lastTotal !== null && total >= binding.lastTotal)
          costUsd = money(total - binding.lastTotal);
        if (total > 0 || binding.lastTotal === 0) {
          binding.lastTotal = total;
          this.putEpoch(binding);
        }
      }
      this.insert({ eventId, agentId, keyId, at, costUsd, hasCounter });
    });
    this.invalidate();
  }
  async reset(keyId: string) {
    this.stmt(
      `INSERT OR REPLACE INTO resets VALUES(?,?,(SELECT coalesce(max(rowid),0) FROM samples),
     (SELECT coalesce(max(rowid),0) FROM adjustments))`
    ).run(keyId, this.now());
    this.invalidate();
  }
  private adjust(key: string, at: number, delta: number) {
    this.stmt("INSERT INTO adjustments(keyId,at,delta) VALUES(?,?,?)").run(
      key,
      at,
      delta
    );
  }
  async setCycleSpend(key: KeyFile, amount: number) {
    if (!Number.isFinite(amount) || amount < 0)
      throw Error("Enter a nonnegative USD amount.");
    const now = this.now();
    this.transaction(() =>
      this.adjust(key.id, now, money(amount - this.row(key, now).cycleUsd))
    );
    this.invalidate();
  }
  private row(key: KeyFile, now: number) {
    const reset = this.stmt("SELECT * FROM resets WHERE keyId=?").get(key.id);
    const { start, end } = cycleWindow(
      now,
      key.budget,
      reset?.at as number | undefined
    );
    const after =
      reset && Number(reset.at) >= start ? Number(reset.sampleId) : 0;
    const stats = this.stmt(
      `SELECT min(at) AS first, total(cost) AS lifetime,
     total(cost) FILTER(WHERE at>=? AND rowid>?) AS cycle,
     count(cost) FILTER(WHERE at>=? AND rowid>?) AS measured,
     count(*) FILTER(WHERE at>=? AND rowid>? AND cost IS NULL) AS missing
     FROM samples WHERE keyId=? AND at<=?`
    ).get(start, after, start, after, start, after, key.id, now)!;
    const delta = this.stmt(
      `SELECT total(delta) AS lifetime,
     sum(delta) FILTER(WHERE at>=? AND rowid>?) AS cycle FROM adjustments WHERE keyId=? AND at<=?`
    ).get(start, Number(reset?.adjustmentId ?? 0), key.id, now)!;
    const opening = key.priorSpend;
    const openingThisCycle =
      opening &&
      opening.at >= start &&
      opening.at < end &&
      (!reset || opening.at > Number(reset.at))
        ? opening.cycleUsd
        : 0;
    const cycleUsd = money(
      money(Number(stats.cycle)) + openingThisCycle + Number(delta.cycle)
    );
    const allowance = key.budget.allowanceUsd;
    return {
      id: key.id,
      name: key.name,
      path: key.path,
      measuredCycle:
        delta.cycle !== null || openingThisCycle > 0 || !!stats.measured,
      lifetimeUsd: money(
        money(Number(stats.lifetime)) +
          Number(delta.lifetime) +
          (opening?.earlierUsd ?? 0) +
          (opening?.cycleUsd ?? 0)
      ),
      cycleUsd,
      allowanceUsd: allowance,
      remainingUsd:
        allowance === null ? null : money(Math.max(0, allowance - cycleUsd)),
      cycleStartsAt: new Date(start).toISOString(),
      resetsAt: new Date(end).toISOString(),
      firstTrackedAt:
        stats.first === null
          ? null
          : new Date(Number(stats.first)).toISOString(),
      missingSamples: Number(stats.missing),
    };
  }
  async summary(
    keys: KeyFile[],
    includeSessions = true,
    revision?: string
  ): Promise<SpendingState> {
    // The host changes revision on each settings save. Callers without a
    // revision can still pass mutable keys and get content-based invalidation.
    const now = this.now(),
      signature =
        revision === undefined
          ? JSON.stringify([includeSessions, keys])
          : String(includeSessions) + ":" + revision;
    const cached = this.cache;
    if (
      cached &&
      cached.signature === signature &&
      now >= cached.from &&
      now < cached.until
    )
      return { ...cached.result, updatedAt: new Date(now).toISOString() };
    const sessions: Record<string, number> = {};
    if (includeSessions)
      for (const s of this.stmt(
        "SELECT agentId,total(cost) AS amount FROM samples WHERE at<=? AND cost IS NOT NULL GROUP BY agentId"
      ).iterate(now))
        sessions[String(s.agentId)] = money(Number(s.amount));
    const rows = keys.map((key) => this.row(key, now));
    const result = {
      updatedAt: new Date(now).toISOString(),
      keys: rows,
      sessions,
    };
    const future = this.stmt(
      "SELECT min(at) AS at FROM samples WHERE at>?"
    ).get(now);
    let until = Number(future?.at ?? Infinity);
    for (const row of rows) until = Math.min(until, Date.parse(row.resetsAt));
    this.cache = { signature, from: now, until, result };
    return result;
  }
  session(agent: string) {
    const row = this.stmt(
      "SELECT total(cost) AS amount FROM samples WHERE agentId=? AND at<=? AND cost IS NOT NULL"
    ).get(agent, this.now());
    return money(Number(row?.amount ?? 0));
  }
  async flush() {
    this.open();
  }
  close() {
    this.statements.clear();
    this.cache = undefined;
    this.db?.close();
    this.db = undefined;
  }
}
