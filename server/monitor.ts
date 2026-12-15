import type { PaseoApi, PaseoAgentTimelineEvent } from "@getpaseo/client";
import type { SpendingLedger } from "./spending";

export class SpendMonitor {
  private watchers = new Map<string, Promise<() => void>>();
  private turns = new Map<string, Promise<string | undefined>>();
  private stopped = false;
  private inFlight = new Set<Promise<void>>();
  constructor(private ledger: SpendingLedger) {}
  async noteTurn(agentId: string, turnId: string | null) {
    if (turnId)
      this.turns.set(
        `${agentId}:${turnId}`,
        this.ledger.binding(agentId).then((binding) => binding?.epoch),
      );
  }
  async watch(paseo: PaseoApi, agentId: string) {
    if (this.stopped) return;
    if (!this.watchers.has(agentId)) {
      const setup = (async () => {
        const stop = paseo.agents.ref(agentId).timeline.subscribe((message) => {
          const task = this.receive(agentId, message);
          this.inFlight.add(task);
          void task
            .catch(() =>
              console.error(
                "Codex spending observation failed; usage coverage may be incomplete.",
              ),
            )
            .finally(() => this.inFlight.delete(task));
        });
        await stop.ready;
        return stop;
      })();
      this.watchers.set(agentId, setup);
      void setup.catch(() => {
        this.watchers.delete(agentId);
        console.error(
          "Codex spending stream unavailable; usage coverage may be incomplete.",
        );
      });
    }
    await this.watchers.get(agentId);
  }
  private async receive(agentId: string, message: PaseoAgentTimelineEvent) {
    if (this.stopped) return;
    const event = message.event;
    if (event.type === "subscription_restored" || event.type === "error") {
      const binding = await this.ledger.binding(agentId);
      if (binding) await this.ledger.bind(agentId, binding.keyId);
      if (event.type === "error") this.watchers.delete(agentId);
      return;
    }
    if (event.type === "turn_started") {
      await this.noteTurn(agentId, event.turnId ?? null);
      return;
    }
    if (
      event.type !== "turn_completed" &&
      event.type !== "turn_failed" &&
      event.type !== "turn_canceled"
    )
      return;
    if (!event.turnId) return;
    const epoch = await this.turns.get(`${agentId}:${event.turnId}`);
    if (!epoch) return;
    const at =
      "timestamp" in message ? Date.parse(message.timestamp) : Date.now();
    await this.ledger.observe(
      agentId,
      event.turnId,
      event.type === "turn_completed" ? event.usage?.totalCostUsd : undefined,
      Number.isFinite(at) ? at : Date.now(),
      epoch,
    );
  }
  async missing(agentId: string, turnId: string | null) {
    if (!turnId) return;
    const epoch = await this.turns.get(`${agentId}:${turnId}`);
    if (epoch)
      await this.ledger.observe(agentId, turnId, undefined, Date.now(), epoch);
  }
  async close(agentId: string) {
    const setup = this.watchers.get(agentId);
    this.watchers.delete(agentId);
    if (setup) (await setup.catch(() => null))?.();
    for (const id of this.turns.keys())
      if (id.startsWith(agentId + ":")) this.turns.delete(id);
  }
  async stop() {
    this.stopped = true;
    for (const id of this.watchers.keys()) await this.close(id);
    await Promise.allSettled([...this.inFlight]);
    await this.ledger.flush();
  }
}
