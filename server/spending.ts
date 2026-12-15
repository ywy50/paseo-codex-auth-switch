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
// Check large imports in place without copying each validated sample.
// Use the full schema on failure to preserve the original error
// paths and the order of validation issues are identical to a small import.
function parseLegacy(raw: unknown): Ledger {
  if (
    raw &&
    typeof raw === "object" &&
    "samples" in raw &&
    Array.isArray(raw.samples) &&
    raw.samples.length > 1024
  ) {
    const samples = raw.samples;
    for (const sample of samples) {
      if (
        !sample ||
        typeof sample.eventId !== "string" ||
        typeof sample.agentId !== "string" ||
        typeof sample.keyId !== "string" ||
        !Number.isFinite(sample.at) ||
        (sample.costUsd !== null &&
          (!Number.isFinite(sample.costUsd) || sample.costUsd < 0)) ||
        typeof sample.hasCounter !== "boolean"
      )
        return ledgerSchema.parse(raw);
    }
    return { ...ledgerSchema.parse({ ...raw, samples: [] }), samples };
  }
  return ledgerSchema.parse(raw);
}
const money = (value: number) => Math.round(value * 1e9) / 1e9;
// Track normalized sample totals separately from corrections and opening
// balances. The order of the final floating-point additions is significant.
type Totals = {
  lifetime: number;
  cycle: number;
  lifetimeDelta: number;
  cycleDelta: number;
  opening: number;
};
// Corrections can arrive just after a settings save, before the next
// dashboard read. Snapshot all inputs that affect the recorded cycle.
function cycleInputs(key: KeyFile) {
  const { timeZone, billingDay, billingTime } = key.budget;
  return JSON.stringify([timeZone, billingDay, billingTime, key.priorSpend]);
}
type Tracked = {
  inputs: string;
  adjustmentId: number;
  index: number;
  start: number;
  first: number;
  last: number;
  priced: boolean;
  firstChanged: boolean;
  missing: number;
  measured: boolean;
  totals?: Totals;
  reload: boolean;
};
type Dashboard = {
  version: number;
  tracked: Map<string, Tracked>;
  dirty: Set<Tracked>;
};
// One unit here is 1e-9 USD. Stay well below the point where rounding
// a compensated SQL sum to that precision could lose a unit. Larger or
// higher-precision histories always use the original SQL aggregation.
const maxTrackedUsd = 100_000;

function amounts(key: KeyFile, totals: Totals) {
  const cycleUsd = money(totals.cycle + totals.opening + totals.cycleDelta);
  const allowance = key.budget.allowanceUsd;
  return {
    lifetimeUsd: money(
      totals.lifetime +
        totals.lifetimeDelta +
        (key.priorSpend?.earlierUsd ?? 0) +
        (key.priorSpend?.cycleUsd ?? 0)
    ),
    cycleUsd,
    remainingUsd:
      allowance === null ? null : money(Math.max(0, allowance - cycleUsd)),
  };
}
type Binding = z.infer<typeof bindingSchema>;
const schema = `
CREATE TABLE epochs(epoch TEXT PRIMARY KEY, keyId TEXT, lastTotal REAL);
CREATE TABLE bindings(agentId TEXT PRIMARY KEY, epoch TEXT REFERENCES epochs);
CREATE TABLE samples(id INTEGER PRIMARY KEY,eventId TEXT UNIQUE, agentId TEXT, keyId TEXT, at INTEGER, cost REAL, counted INTEGER);
CREATE TABLE adjustments(id INTEGER PRIMARY KEY,keyId TEXT, at INTEGER, delta REAL);
CREATE TABLE resets(keyId TEXT PRIMARY KEY, at INTEGER, sampleId INTEGER, adjustmentId INTEGER);
PRAGMA user_version=1;`;
// Build secondary indexes once after bulk import. The unique event index
// remains active throughout to preserve the original upsert semantics.
const indexes = `
CREATE INDEX samples_key ON samples(keyId,at,cost);
CREATE INDEX samples_agent ON samples(agentId,at) WHERE cost IS NOT NULL;
CREATE INDEX samples_time ON samples(at);
CREATE INDEX adjustments_key ON adjustments(keyId,at);`;

function insertSQL(count: number) {
  return (
    "INSERT INTO samples(eventId,agentId,keyId,at,cost,counted) VALUES" +
    Array(count).fill("(?,?,?,?,?,?)").join(",") +
    " ON CONFLICT(eventId) DO UPDATE SET at=excluded.at,cost=excluded.cost,counted=excluded.counted"
  );
}
const singleInsert = insertSQL(1);
export class SpendingLedger {
  private db?: DatabaseSync;
  private statements = new Map<string, StatementSync>();
  private cache?: {
    signature: string;
    from: number;
    until: number;
    result: SpendingState;
    dashboard?: Dashboard;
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
          legacy = parseLegacy(
            JSON.parse(readFileSync(join(this.dir, "spending.json"), "utf8"))
          );
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        this.transaction(() => {
          db.exec(schema);
          if (legacy) this.import(legacy);
          db.exec(indexes);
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
    this.importSamples(data.samples);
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
  async resetCounter(agent: string) {
    const binding = this.current(agent);
    if (binding?.keyId) await this.bind(agent, binding.keyId);
  }
  async restoreBinding(agent: string, b?: Binding) {
    if (b) this.transaction(() => this.putBinding(agent, b));
    else this.stmt("DELETE FROM bindings WHERE agentId=?").run(agent);
  }
  private insert(s: Ledger["samples"][number]) {
    this.stmt(singleInsert).run(
      s.eventId,
      s.agentId,
      s.keyId,
      s.at,
      s.costUsd,
      Number(s.hasCounter)
    );
  }
  private importSamples(samples: Ledger["samples"]) {
    const batchSize = 128;
    let i = 0;
    if (samples.length >= batchSize) {
      const statement = this.open().prepare(insertSQL(batchSize));
      const values: (string | number | null)[] = new Array(batchSize * 6);
      while (i + batchSize <= samples.length) {
        for (let n = 0; n < values.length;) {
          const s = samples[i++];
          values[n++] = s.eventId;
          values[n++] = s.agentId;
          values[n++] = s.keyId;
          values[n++] = s.at;
          values[n++] = s.costUsd;
          values[n++] = Number(s.hasCounter);
        }
        statement.run(...values);
      }
    }
    for (; i < samples.length; i++) this.insert(samples[i]);
  }
  private changedKey(id: string, at?: number, cost: number | null = null) {
    const dashboard = this.cache?.dashboard;
    if (!dashboard) this.cache = undefined;
    else {
      const item = dashboard.tracked.get(id);
      if (item && !item.reload) {
        dashboard.dirty.add(item);
        const totals = item.totals;
        if (
          at === undefined ||
          !Number.isSafeInteger(at) ||
          at < item.start ||
          at > 8640000000000000 ||
          (cost !== null && (!totals || totals.lifetime + cost > maxTrackedUsd))
        ) {
          item.reload = true;
        } else {
          if (at < item.first) {
            item.first = at;
            item.firstChanged = true;
          }
          item.last = Math.max(item.last, at);
          if (cost === null) item.missing++;
          else if (totals) {
            // Both operands were rounded to nine decimals. Renormalize
            // every addition so errors cannot accumulate over many turns.
            totals.cycle = money(totals.cycle + cost);
            totals.lifetime = money(totals.lifetime + cost);
            item.measured = item.priced = true;
          }
        }
      }
    }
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
          Binding | undefined)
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
    const cost = this.transaction(() => {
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
      return costUsd;
    });
    if (cost !== null && this.lastSession?.agent === agentId)
      this.lastSession = undefined;
    this.changedKey(keyId, existing ? undefined : at, cost);
  }
  async reset(keyId: string) {
    this.stmt(
      `INSERT OR REPLACE INTO resets VALUES(?,?,(SELECT coalesce(max(rowid),0) FROM samples),
     (SELECT coalesce(max(rowid),0) FROM adjustments))`
    ).run(keyId, this.now());
    this.changedKey(keyId);
  }
  private adjust(key: string, at: number, delta: number) {
    this.stmt("INSERT INTO adjustments(keyId,at,delta) VALUES(?,?,?)").run(
      key,
      at,
      delta
    );
  }
  private dataVersion() {
    return Number(this.stmt("PRAGMA data_version").get()!.data_version);
  }
  private adjustments(id: string, start: number, after: number, now: number) {
    return this.stmt(
      `SELECT total(delta) AS lifetime,
     sum(delta) FILTER(WHERE at>=? AND rowid>?) AS cycle FROM adjustments WHERE keyId=? AND at<=?`
    ).get(start, after, id, now)!;
  }
  async setCycleSpend(key: KeyFile, amount: number) {
    if (!Number.isFinite(amount) || amount < 0)
      throw Error("Enter a nonnegative USD amount.");
    const now = this.now();
    const cache = this.cache;
    const dashboard = cache?.dashboard;
    const item = dashboard?.tracked.get(key.id);
    const totals = item?.totals;
    const delta = this.transaction(() => {
      if (cache && dashboard && item && totals && !item.reload &&
          now >= cache.from && now < cache.until && now >= item.last &&
          item.inputs === cycleInputs(key) && dashboard.version === this.dataVersion()) {
        // Reuse exact sample totals. Let SQLite sum corrections in its original
        // order, including the cutoff from a manual reset.
        const current = money(totals.cycle + totals.opening + totals.cycleDelta);
        this.adjust(key.id, now, money(amount - current));
        return this.adjustments(key.id, item.start, item.adjustmentId, now);
      }
      this.adjust(key.id, now, money(amount - this.row(key, now).cycleUsd));
    });
    if (!delta || !dashboard || !item || !totals) {
      this.changedKey(key.id);
      return;
    }
    // Never make an uncommitted adjustment visible to a reader.
    totals.lifetimeDelta = Number(delta.lifetime);
    totals.cycleDelta = Number(delta.cycle);
    item.measured = item.priced = true;
    item.last = now;
    dashboard.dirty.add(item);
    this.changed();
  }
  private row(key: KeyFile, now: number, dashboard?: Dashboard, index = 0) {
    const reset = this.stmt("SELECT * FROM resets WHERE keyId=? AND at<=?").get(
      key.id,
      now
    );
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
     ${dashboard ? ", count(*) FILTER(WHERE cost != CAST(cost*1e9 + 0.5 AS INTEGER)/1e9) AS extraPrecision" : ""}
     FROM samples WHERE keyId=? AND at<=?`
    ).get(start, after, start, after, start, after, key.id, now)!;
    const adjustmentId = Number(reset?.adjustmentId ?? 0);
    const delta = this.adjustments(key.id, start, adjustmentId, now);
    const opening = key.priorSpend;
    const openingThisCycle =
      opening &&
      opening.at >= start &&
      opening.at < end &&
      (!reset || opening.at > Number(reset.at))
        ? opening.cycleUsd
        : 0;
    const totals = {
      lifetime: money(Number(stats.lifetime)),
      cycle: money(Number(stats.cycle)),
      lifetimeDelta: Number(delta.lifetime),
      cycleDelta: Number(delta.cycle),
      opening: openingThisCycle,
    };
    const measuredCycle =
      delta.cycle !== null || openingThisCycle > 0 || !!stats.measured;
    if (dashboard) {
      dashboard.tracked.set(key.id, {
        index,
        inputs: cycleInputs(key),
        adjustmentId,
        start,
        first: stats.first === null ? Infinity : Number(stats.first),
        last: -Infinity,
        missing: Number(stats.missing),
        measured: measuredCycle,
        totals:
          !stats.extraPrecision && totals.lifetime <= maxTrackedUsd
            ? totals
            : undefined,
        reload: false,
        priced: false,
        firstChanged: false,
      });
    }
    return {
      id: key.id,
      name: key.name,
      path: key.path,
      measuredCycle,
      ...amounts(key, totals),
      allowanceUsd: key.budget.allowanceUsd,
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
    ) {
      const dashboard = cached.dashboard;
      if (dashboard?.dirty.size) {
        // Never mutate a result already handed to an RPC. Copy the row
        // references once per batch, leaving unchanged rows shared.
        const rows = cached.result.keys.slice();
        let reloaded = false;
        for (const item of dashboard.dirty) {
          const { index, first, last, totals } = item;
          const prior = rows[index];
          if (item.reload || last > now) {
            rows[index] = this.row(keys[index], now, dashboard, index);
            reloaded = true;
          } else {
            rows[index] = {
              ...prior,
              ...(item.priced && totals
                ? amounts(keys[index], totals)
                : undefined),
              measuredCycle: item.measured,
              missingSamples: item.missing,
              firstTrackedAt: item.firstChanged
                ? new Date(first).toISOString()
                : prior.firstTrackedAt,
            };
            item.firstChanged = item.priced = false;
          }
        }
        if (reloaded)
          cached.until = Math.min(cached.until, this.nextSample(now));
        cached.result = { ...cached.result, keys: rows };
        cached.from = now;
        dashboard.dirty.clear();
      }
      return { ...cached.result, updatedAt: new Date(now).toISOString() };
    }
    const sessions: Record<string, number> = {};
    if (includeSessions)
      for (const s of this.stmt(
        "SELECT agentId,total(cost) AS amount FROM samples WHERE at<=? AND cost IS NOT NULL GROUP BY agentId"
      ).iterate(now))
        sessions[String(s.agentId)] = money(Number(s.amount));
    const dashboard: Dashboard | undefined = includeSessions
      ? undefined
      : { version: this.dataVersion(), tracked: new Map(), dirty: new Set() };
    const rows = keys.map((key, index) => this.row(key, now, dashboard, index));
    const result = {
      updatedAt: new Date(now).toISOString(),
      keys: rows,
      sessions,
    };
    let until = this.nextSample(now);
    for (const row of rows) until = Math.min(until, Date.parse(row.resetsAt));
    this.cache = { signature, from: now, until, result, dashboard };
    return result;
  }
  private nextSample(now: number) {
    // Clock reversal can put a correction or a manual reset in the future.
    const next = this.stmt(
      `SELECT min(at) AS at FROM (
      SELECT min(at) AS at FROM samples WHERE at>?
      UNION ALL SELECT min(at) FROM adjustments WHERE at>?
      UNION ALL SELECT min(at) FROM resets WHERE at>?
    )`
    ).get(now, now, now);
    return Number(next?.at ?? Infinity);
  }
  // Only retain the last requested agent, regardless of history size.
  private lastSession?: {
    agent: string;
    from: number;
    until: number;
    amount: number;
  };
  session(agent: string) {
    const now = this.now();
    const cached = this.lastSession;
    if (cached?.agent === agent && now >= cached.from && now < cached.until)
      return cached.amount;
    const row = this.stmt(
      `SELECT total(cost) AS amount,
       (SELECT min(at) FROM samples WHERE agentId=? AND at>? AND cost IS NOT NULL) AS next
       FROM samples WHERE agentId=? AND at<=? AND cost IS NOT NULL`
    ).get(agent, now, agent, now)!;
    const amount = money(Number(row.amount));
    this.lastSession = {
      agent,
      from: now,
      until: Number(row.next ?? Infinity),
      amount,
    };
    return amount;
  }
  async flush() {
    this.open();
  }
  close() {
    this.lastSession = undefined;
    this.statements.clear();
    this.cache = undefined;
    this.db?.close();
    this.db = undefined;
  }
}
