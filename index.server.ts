import { constants } from "node:fs";
import { openModes } from "./server/modes";
import { apiEnvironment, forget } from "./server/home";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { SpendingLedger } from "./server/spending";
import { SpendMonitor } from "./server/monitor";
import { spending, setCycleSpend, newCycle } from "./shared/spending";
import { preferences } from "./shared/settings";
import {
  state,
  choose,
  picker,
  spendingChanged,
  type PickerState,
  keyFiles,
  selectedKeyId,
  type AuthMode,
} from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  const dir = join(
    process.env.PASEO_HOME || join(homedir(), ".paseo"),
    "codex-auth"
  );
  const modes = openModes(dir);
  const panels = new Set<() => void>();
  function invalidate() {
    for (const notify of panels) notify();
  }
  server.handle(spendingChanged, (_, { push }) => {
    const notify = () => {
      void push({}).catch(() => panels.delete(notify));
    };
    panels.add(notify);
    notify();
    return () => {
      panels.delete(notify);
    };
  });
  const ledger = new SpendingLedger(dir, Date.now, invalidate);
  const monitor = new SpendMonitor(ledger);
  const switchBaselines = new Map<string, number>();
  const freshAgents = new Set<string>();
  const locks = new Set<string>();
  type Viewer = {
    push: (data: PickerState) => Promise<void>;
    labelOnly?: boolean;
    menuUpdates?: boolean;
    revision?: string | null;
  };
  const viewers = new Map<string, Set<Viewer>>();
  type Settings = Awaited<ReturnType<typeof settings.read>>;
  function catalog(current: Settings) {
    const entries = current.status === "ready" ? current.values.keyFiles : [];
    return {
      revision: current.revision,
      invalid: current.status !== "ready",
      keys: entries,
      byId: new Map(entries.map((key) => [key.id, key])),
      choices: entries.map(({ id, name }) => ({ id, name })),
    };
  }
  let cached: ReturnType<typeof catalog> | undefined;
  function config(current: Settings) {
    if (!current.revision || cached?.revision !== current.revision)
      cached = catalog(current);
    return cached;
  }
  // Native menus need every name on mount and settings changes. Subsequent
  // selections only need the new caption. Older clients keep their wire format.
  function snapshot(
    selected: AuthMode,
    current: Settings,
    labelOnly?: boolean
  ): PickerState {
    const { choices, byId, invalid } = config(current);
    if (!labelOnly) return { selected, keys: choices, invalid };
    const id = selectedKeyId(selected);
    const entry = id ? byId.get(id) : undefined;
    return {
      selected,
      invalid,
      single: choices.length === 1,
      keys: entry ? [{ id: entry.id, name: entry.name }] : [],
    };
  }
  function publish(agentId: string, current: Settings) {
    const listeners = viewers.get(agentId);
    if (!listeners) return;
    const selected = modes.get(agentId) ?? "regular";
    let menu: PickerState | undefined, pill: PickerState | undefined;
    for (const viewer of listeners) {
      const unchanged = viewer.menuUpdates && current.revision && viewer.revision === current.revision;
      viewer.revision = current.revision;
      const event = viewer.labelOnly || unchanged
        ? (pill ??= snapshot(selected, current, true))
        : (menu ??= snapshot(selected, current));
      void viewer.push(event).catch(() => removeViewer(agentId, viewer));
    }
  }
  function removeViewer(id: string, viewer: Viewer) {
    const listeners = viewers.get(id);
    if (listeners?.delete(viewer) && !listeners.size) viewers.delete(id);
  }
  const stopSettings = settings.subscribe((current) => {
    for (const id of viewers.keys()) publish(id, current);
    invalidate();
  });
  server.handle(picker, async ({ agentId, labelOnly, menuUpdates }, { push }) => {
    const current = await settings.read();
    const listeners = viewers.get(agentId) ?? new Set<Viewer>();
    const viewer: Viewer = { push, labelOnly, menuUpdates, revision: current.revision };
    listeners.add(viewer);
    viewers.set(agentId, listeners);
    const remove = () => removeViewer(agentId, viewer);
    try {
      await push(snapshot(modes.get(agentId) ?? "regular", current, labelOnly));
    } catch (error) {
      remove();
      throw error;
    }
    return remove;
  });
  async function configuredKeys() {
    const current = await settings.read();
    if (current.status !== "ready")
      throw new Error(
        "Fix the API key file path in Codex Auth Switch settings first."
      );
    return config(current);
  }
  async function key(selection: AuthMode) {
    const id = selectedKeyId(selection);
    const entry = id ? (await configuredKeys()).byId.get(id) : undefined;
    if (!entry)
      throw new Error(
        "The selected API key file was removed. Choose another key file or ChatGPT login."
      );
    const configured = entry.path;
    const filePath =
      configured.startsWith("~/") || configured.startsWith("~\\")
        ? join(homedir(), configured.slice(2))
        : configured;
    const handle = await open(
      filePath,
      constants.O_RDONLY | constants.O_NONBLOCK
    );
    let value: string;
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw Error("Choose a regular API key file.");
      value = (await handle.readFile("utf8")).trim();
    } finally {
      await handle.close();
    }
    if (!value || /[\r\n]/.test(value))
      throw new Error("API key file must contain one nonempty line.");
    return value;
  }
  const removeOpen = server.addHook(
    "agent.open.before",
    async ({ request }, context) => {
      if (request.provider !== "codex") return;
      if (request.purpose === "history") return;
      const selected = modes.get(request.agentId);
      if (!selected) return;
      const secret = selected !== "regular" ? await key(selected) : "";

      if (!secret) {
        await monitor.close(request.agentId);
        await forget(dir, request.agentId);
        return request;
      }
      const env = await apiEnvironment(
        dir,
        request.agentId,
        request.env ?? {},
        secret
      );
      if (request.purpose === "interactive") {
        try {
          await ledger.bind(
            request.agentId,
            selectedKeyId(selected),
            request.reason === "create" || freshAgents.has(request.agentId),
            switchBaselines.get(request.agentId),
            !locks.has(request.agentId)
          );
        } catch (error) {
          await forget(dir, request.agentId);
          throw error;
        }
        freshAgents.delete(request.agentId);
        void monitor.watch(context.paseo, request.agentId).catch(() => {});
      }
      return {
        ...request,
        env,
      };
    }
  );
  const removeTurn = server.addHook(
    "agent.turn.before",
    async ({ agent, turnId }, context) => {
      if (agent.provider !== "codex") return;
      const selection = modes.get(agent.id);
      if (!selection || selection === "regular") return;
      const id = selectedKeyId(selection);
      const binding = await ledger.binding(agent.id);
      const epoch =
        binding?.keyId === id ? binding.epoch : await ledger.bind(agent.id, id);
      await monitor.noteTurn(agent.id, turnId, epoch);
      await monitor.watch(context.paseo, agent.id);
    }
  );
  const removeEnd = server.addHook(
    "agent.turn.after",
    async ({ agent, turnId }) => {
      if (agent.provider === "codex") await monitor.missing(agent.id, turnId);
    }
  );
  const removeClose = server.addHook("agent.close.after", async ({ agent }) => {
    if (agent.provider !== "codex") return;
    await monitor.close(agent.id);
    if (modes.get(agent.id)) await forget(dir, agent.id);
  });
  server.handle(spending, async ({ agentId }) => {
    const { keys, revision } = await configuredKeys();
    const summary = await ledger.summary(keys, false, revision);
    return agentId
      ? { ...summary, sessions: { [agentId]: ledger.session(agentId) } }
      : summary;
  });
  server.handle(setCycleSpend, async ({ keyId, amount }) => {
    const key = (await configuredKeys()).byId.get(keyId);
    if (!key) throw new Error("Choose an available key file.");
    await ledger.setCycleSpend(key, amount);
    return { ok: true as const };
  });
  server.handle(newCycle, async ({ keyId }) => {
    if (!(await configuredKeys()).byId.has(keyId))
      throw new Error("Choose an available key file.");
    await ledger.reset(keyId);
    return { ok: true as const };
  });
  server.handle(keyFiles, async () => (await configuredKeys()).choices);
  server.handle(state, async () => {
    return modes.all();
  });
  server.handle(choose, async ({ agentId, mode }, { paseo }) => {
    if (locks.has(agentId))
      throw new Error("Authentication switch already in progress.");
    locks.add(agentId);
    try {
      const previous = modes.get(agentId);

      const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
      if (!agent || agent.provider !== "codex")
        throw new Error("Select a Codex session.");
      if (agent.status === "running" || agent.status === "initializing")
        throw new Error(
          "Wait for the current turn to finish before switching authentication."
        );
      if (mode !== "regular") await key(mode);
      if ("lastUserMessageAt" in agent && !agent.lastUserMessageAt)
        freshAgents.add(agentId);
      const priorCost = agent.lastUsage?.totalCostUsd;
      if (priorCost !== undefined && priorCost > 0)
        switchBaselines.set(agentId, priorCost);
      const previousBinding =
        mode === "regular" ? undefined : await ledger.binding(agentId);
      modes.set(agentId, mode);
      try {
        await paseo.agents.ref(agentId).reload();
      } catch {
        modes.set(agentId, previous);
        if (mode !== "regular")
          await Promise.all([
            ledger.restoreBinding(agentId, previousBinding),
            forget(dir, agentId),
            monitor.close(agentId),
          ]);
        throw new Error(
          "Codex could not resume with the selected authentication. Previous selection restored; reload the agent to retry."
        );
      }
      return { ok: true as const };
    } finally {
      switchBaselines.delete(agentId);
      freshAgents.delete(agentId);
      locks.delete(agentId);
      if (viewers.has(agentId))
        void settings
          .read()
          .then((current) => publish(agentId, current))
          .catch(() => {});
    }
  });
  return async () => {
    removeOpen();
    removeTurn();
    removeEnd();
    removeClose();
    stopSettings();
    panels.clear();
    viewers.clear();
    await monitor.stop();
    ledger.close();
    modes.close();
  };
}
