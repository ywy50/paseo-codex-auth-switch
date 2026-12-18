import type { PluginHookContext } from "@getpaseo/plugin/server";
import type { SpendingLedger } from "./spending";
import { readFileSync } from "node:fs";

// Git and archive installs only have the plugin SDK available. Paseo
// resolves even type-only imports while checking plugin boundaries.
type PaseoApi = PluginHookContext["paseo"];
type Agent = ReturnType<PaseoApi["agents"]["ref"]>;
type TimelineHandler = Parameters<Agent["timeline"]["subscribe"]>[0];
type PaseoAgentTimelineEvent = Parameters<TimelineHandler>[0];

type Watch = { stop: () => void; ready: Promise<void> };
export class SpendMonitor {
  private watchers = new Map<string, Watch>();
  private costs = new Map<string, { path: string; last: number }>();
  trackOpenCode(agentId: string, path: string) {
    this.costs.set(agentId, { path, last: 0 });
  }
  private nextCost(agentId: string) {
    const counter = this.costs.get(agentId);
    if (!counter) return;
    try {
      const value = Number(readFileSync(counter.path, "utf8"));
      if (Number.isFinite(value) && value > counter.last)
        return (counter.last = value);
    } catch {
      /* No price reported for this turn. */
    }
  }
  // Paseo runs one turn at a time per agent. Keep the latest fallback until
  // its terminal usage arrives or the next turn starts.
  private turns = new Map<
    string,
    { id: string; epoch: string | Promise<string | undefined> }
  >();
  private stopped = false;
  private inFlight = new Set<Promise<void>>();
  constructor(private ledger: SpendingLedger) {}
  async noteTurn(agentId: string, turnId: string | null, knownEpoch?: string) {
    if (this.stopped || !turnId || this.turns.get(agentId)?.id === turnId)
      return;
    const epoch =
      knownEpoch ?? this.ledger.binding(agentId).then((b) => b?.epoch);
    this.turns.set(agentId, { id: turnId, epoch });
    if (!knownEpoch) await epoch;
  }
  async watch(paseo: PaseoApi, agentId: string) {
    if (this.stopped) return;
    const active = this.watchers.get(agentId);
    if (active) return active.ready;
    const watch: Watch = { stop: () => {}, ready: Promise.resolve() };
    this.watchers.set(agentId, watch);
    try {
      const stop = paseo.agents.ref(agentId).timeline.subscribe((message) => {
        if (this.watchers.get(agentId) !== watch) return;
        const type = message.event.type;
        if (
          type !== "turn_started" &&
          type !== "turn_completed" &&
          type !== "turn_failed" &&
          type !== "turn_canceled" &&
          type !== "error" &&
          type !== "subscription_restored"
        )
          return;
        const task = this.receive(agentId, message);
        this.inFlight.add(task);
        void task
          .catch(() => console.error("Codex spending observation failed."))
          .finally(() => this.inFlight.delete(task));
      });
      watch.stop = stop;
      watch.ready = stop.ready;
      await stop.ready;
    } catch (error) {
      if (this.watchers.get(agentId) === watch) {
        this.watchers.delete(agentId);
        watch.stop();
        console.error("Codex spending stream unavailable.");
      }
      throw error;
    }
  }
  private async receive(agentId: string, message: PaseoAgentTimelineEvent) {
    const event = message.event;
    if (event.type === "subscription_restored" || event.type === "error") {
      // Reset the baseline before the next synchronous timeline event.
      // An intervening key switch must never be overwritten by a stale read.
      const reset = this.ledger.resetCounter(agentId);
      if (event.type === "error") await this.close(agentId);
      await reset;
      return;
    }
    if (event.type === "turn_started")
      return this.noteTurn(agentId, event.turnId ?? null);
    if (
      event.type !== "turn_completed" &&
      event.type !== "turn_failed" &&
      event.type !== "turn_canceled"
    )
      return;
    const turn = this.turns.get(agentId);
    if (!turn || turn.id !== event.turnId) return;
    this.turns.delete(agentId);
    const epoch = await turn.epoch;
    if (!epoch) return;
    const at =
      "timestamp" in message ? Date.parse(message.timestamp) : Date.now();
    await this.ledger.observe(
      agentId,
      turn.id,
      this.nextCost(agentId) ??
        (event.type === "turn_completed"
          ? event.usage?.totalCostUsd
          : undefined),
      Number.isFinite(at) ? at : Date.now(),
      epoch
    );
  }
  async missing(agentId: string, turnId: string | null) {
    const turn = this.turns.get(agentId);
    if (!turn || turn.id !== turnId) return;
    const epoch = await turn.epoch;
    if (epoch)
      await this.ledger.observe(
        agentId,
        turn.id,
        this.nextCost(agentId),
        Date.now(),
        epoch
      );
  }
  async close(agentId: string) {
    this.costs.delete(agentId);
    const watch = this.watchers.get(agentId);
    this.watchers.delete(agentId);
    this.turns.delete(agentId);
    watch?.stop();
  }
  async stop() {
    this.stopped = true;
    for (const id of this.watchers.keys()) await this.close(id);
    this.turns.clear();
    await Promise.allSettled(this.inFlight);
  }
}
