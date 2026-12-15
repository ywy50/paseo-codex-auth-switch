import { apiEnvironment, forget } from "./server/home";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { SpendingLedger } from "./server/spending";
import { SpendMonitor } from "./server/monitor";
import { spending, setCycleSpend, newCycle } from "./shared/spending";
import { preferences } from "./shared/settings";
import {
  state,
  choose,
  modesSchema,
  report,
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
  const file = join(dir, "modes.json");
  const ledger = new SpendingLedger(dir);
  const monitor = new SpendMonitor(ledger);
  const switchBaselines = new Map<string, number>();
  const freshAgents = new Set<string>();
  let modes: Record<string, AuthMode> = {};
  const ready = readFile(file, "utf8")
    .then((raw) => {
      modes = modesSchema.parse(JSON.parse(raw));
    })
    .catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  const locks = new Set<string>();
  let saving = Promise.resolve();
  async function save() {
    const raw = JSON.stringify(modes, null, 2) + "\n";
    saving = saving
      .catch(() => {})
      .then(async () => {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await writeFile(file + ".tmp", raw, { mode: 0o600 });
        await rename(file + ".tmp", file);
      });
    await saving;
  }
  async function configuredKeys() {
    const current = await settings.read();
    if (current.status !== "ready")
      throw new Error(
        "Fix the API key file path in Codex Auth Switch settings first."
      );
    return current.values.keyFiles;
  }
  async function key(selection: AuthMode) {
    const id = selectedKeyId(selection);
    const entry = (await configuredKeys()).find(
      (candidate) => candidate.id === id
    );
    if (!entry)
      throw new Error(
        "The selected API key file was removed. Choose another key file or ChatGPT login."
      );
    const configured = entry.path;
    const filePath =
      configured.startsWith("~/") || configured.startsWith("~\\")
        ? join(homedir(), configured.slice(2))
        : configured;
    const value = (await readFile(filePath, "utf8")).trim();
    if (!value || /[\r\n]/.test(value))
      throw new Error("API key file must contain one nonempty line.");
    return value;
  }
  const removeOpen = server.addHook(
    "agent.open.before",
    async ({ request }, context) => {
      if (request.provider !== "codex") return;
      if (request.purpose === "history") return;
      await ready;
      const selected = modes[request.agentId];
      if (!selected) return;
      const secret = selected !== "regular" ? await key(selected) : "";
      const env = secret
        ? await apiEnvironment(dir, request.agentId, request.env ?? {}, secret)
        : request.env;
      if (!secret) await forget(dir, request.agentId);
      if (request.purpose === "interactive") {
        await ledger.bind(
          request.agentId,
          selectedKeyId(selected),
          request.reason === "create" || freshAgents.has(request.agentId),
          switchBaselines.get(request.agentId),
          true
        );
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
      await ready;
      const selection = modes[agent.id];
      if (!selection || selection === "regular") return;
      if (!(await ledger.binding(agent.id)))
        await ledger.bind(agent.id, selectedKeyId(selection));
      await monitor.noteTurn(agent.id, turnId);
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
    await monitor.close(agent.id);
    if (agent.provider === "codex") await forget(dir, agent.id);
  });
  server.handle(spending, async () => ledger.summary(await configuredKeys()));
  server.handle(setCycleSpend, async ({ keyId, amount }) => {
    const key = (await configuredKeys()).find((key) => key.id === keyId);
    if (!key) throw new Error("Choose an available key file.");
    await ledger.setCycleSpend(key, amount);
    return { ok: true as const };
  });
  server.handle(newCycle, async ({ keyId }) => {
    if (!(await configuredKeys()).some((key) => key.id === keyId))
      throw new Error("Choose an available key file.");
    await ledger.reset(keyId);
    return { ok: true as const };
  });
  server.handle(report, async ({ registered, error }) => {
    console.log("Client picker registrations:", registered, error || "OK");
    return { ok: true as const };
  });
  server.handle(keyFiles, async () =>
    (await configuredKeys()).map(({ id, name }) => ({ id, name }))
  );
  server.handle(state, async () => {
    await ready;
    return { ...modes };
  });
  server.handle(choose, async ({ agentId, mode }, { paseo }) => {
    await ready;
    if (locks.has(agentId))
      throw new Error("Authentication switch already in progress.");
    locks.add(agentId);
    const previous = modes[agentId];
    try {
      const previousBinding = await ledger.binding(agentId);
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
      modes[agentId] = mode;
      try {
        await save();
        await paseo.agents.ref(agentId).reload();
      } catch {
        await ledger.restoreBinding(agentId, previousBinding);
        if (previous) modes[agentId] = previous;
        else delete modes[agentId];
        await save();
        throw new Error(
          "Codex could not resume with the selected authentication. Previous selection restored; reload the agent to retry."
        );
      }
      return { ok: true as const };
    } finally {
      switchBaselines.delete(agentId);
      freshAgents.delete(agentId);
      locks.delete(agentId);
    }
  });
  return async () => {
    removeOpen();
    removeTurn();
    removeEnd();
    removeClose();
    await monitor.stop();
  };
}
