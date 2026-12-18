import { enable, owned } from "./server/profile";
import { enableProfile } from "./shared/rpc";
import { profile } from "./shared/composer";
import { createHash, randomUUID } from "node:crypto";
import { selectSpeed } from "./shared/rpc";
import { controlId } from "./shared/composer";
import { route, speed } from "./shared/composer";
import { setSpeed } from "./server/speed";
import { harnessLaunch } from "./server/harness";
import { constants } from "node:fs";
import { openModes } from "./server/modes";
import { apiEnvironment, forget } from "./server/home";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { access, open, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { SpendingLedger } from "./server/spending";
import { SpendMonitor } from "./server/monitor";
import { spending, setCycleSpend, newCycle } from "./shared/spending";
import { preferences, type KeyFile } from "./shared/settings";
import {
  state,
  choose,
  keepKey,
  picker,
  spendingChanged,
  type PickerState,
  keyFiles,
  keyMode,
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
      defaultKey: entries.find((entry) => entry.newChatDefault),
      byId: new Map(entries.map((key) => [key.id, key])),
      choices: entries.map(({ id, name, harness }) => ({
        id,
        name,
        ...(harness && harness !== "codex" ? { harness } : {}),
        ...(harness === "opencode" ? { inline: true } : {}),
      })),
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
      const unchanged =
        viewer.menuUpdates &&
        current.revision &&
        viewer.revision === current.revision;
      viewer.revision = current.revision;
      const event =
        viewer.labelOnly || unchanged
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
  server.handle(
    picker,
    async ({ agentId, labelOnly, menuUpdates }, { push }) => {
      const current = await settings.read();
      const listeners = viewers.get(agentId) ?? new Set<Viewer>();
      const viewer: Viewer = {
        push,
        labelOnly,
        menuUpdates,
        revision: current.revision,
      };
      listeners.add(viewer);
      viewers.set(agentId, listeners);
      const remove = () => removeViewer(agentId, viewer);
      try {
        await push(
          snapshot(modes.get(agentId) ?? "regular", current, labelOnly)
        );
      } catch (error) {
        remove();
        throw error;
      }
      return remove;
    }
  );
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
    if (
      entry.harness &&
      entry.harness !== "codex" &&
      entry.harness !== "opencode"
    )
      throw Error("Choose a Codex or OpenCode key for this chat.");
    const { value, filePath } = await readKey(entry);
    if (value.startsWith("sk-ant-"))
      throw Error("Codex requires an OpenAI key.");
    if (entry.harness !== "opencode") return { secret: value };
    if (/[{}\r\n]/.test(filePath))
      throw Error("Unsupported OpenCode key path.");
    const host = JSON.parse(
      await readFile(join(dir, "..", "config.json"), "utf8")
    );
    const root = host.plugins?.["codex-auth"]?.path;
    if (!root || !isAbsolute(root))
      throw Error("Cannot locate the Codex Auth Switch installation.");
    const bridge = join(root, "server", "bridge.mjs");
    // Changing the launch environment tells Paseo to reopen the same thread
    // on the next idle prompt after a bridge upgrade.
    const revision = createHash("sha256");
    for (const name of ["bridge.mjs", "opencode.mjs", "native.mjs"])
      revision.update(await readFile(join(root, "server", name)));
    for (const name of ["node", "opencode"]) {
      const paths = (process.env.PATH ?? "")
        .split(delimiter)
        .filter(isAbsolute);
      await Promise.any(
        paths.map((path) => access(join(path, name), constants.X_OK))
      ).catch(() => {
        throw Error(
          `Install ${name} on the Paseo host before selecting OpenCode.`
        );
      });
    }
    return {
      secret: randomUUID(),
      bridge,
      filePath,
      revision: revision.digest("hex"),
    };
  }
  async function readKey(entry: KeyFile) {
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
    return { value, filePath };
  }
  server.handle(selectSpeed, async ({ id, tier }) => {
    await setSpeed(dir, id, tier);
    return { ok: true as const };
  });
  server.handle(enableProfile, async ({ keyId }, { paseo }) => {
    const key = (await configuredKeys()).byId.get(keyId);
    if (!key) throw Error("Choose an available key.");
    await readKey(key);
    return enable(paseo, key);
  });
  const removeCreate = server.addHook(
    "agent.create.before",
    async ({ request }) => {
      if (request.config.provider === "opencode" && request.metadata?.[route])
        return {
          ...request,
          metadata: { ...request.metadata, [controlId]: randomUUID() },
        };
      if (request.config.provider !== "codex") return;
      const entry = (await configuredKeys()).defaultKey;
      const provider = entry?.harness;
      if (provider === "opencode") return;
      if (!entry || !provider || provider === "codex") return;
      const { model, modeId, providerOptions, ...rest } = request.config;
      const target = model?.replace(/^openai\//, "") || "gpt-5.4";
      if (!/^[a-zA-Z0-9._-]+$/.test(target))
        throw Error("Choose an OpenAI model for this harness.");
      return {
        ...request,
        config: { ...rest, provider, model: "openai/" + target },
        metadata: {
          ...request.metadata,
          [route]: entry.id,
          "codex-auth.engine": provider,
        },
      };
    }
  );
  const removeOpen = server.addHook(
    "agent.open.before",
    async ({ request }, context) => {
      if (request.purpose === "history") return;
      if (request.provider !== "codex") {
        const destination = profile(request.provider);
        const harness = destination?.harness ?? request.provider;
        if (
          destination &&
          !(await owned(context.paseo, request.provider, harness))
        )
          throw Error("Missing API provider.");
        const original = request.metadata?.["codex-auth.engine"];
        if (!destination && original && original !== request.provider) return;
        const id = destination?.keyId ?? request.metadata?.[route];
        if (typeof id !== "string") return;
        const entry = (await configuredKeys()).byId.get(id);
        const saved = modes.get(request.agentId);
        if (
          !entry ||
          (!destination &&
            saved !== keyMode(id) &&
            (request.reason !== "create" ||
              (entry.harness !== request.provider &&
                !(
                  request.provider === "opencode" &&
                  (!entry.harness || entry.harness === "codex")
                ))))
        )
          throw Error(
            "The original key or harness is unavailable. Check the default key settings."
          );
        if (request.wrap)
          throw Error("Another plugin already controls this launcher.");
        const { value, filePath } = await readKey(entry);
        const token = request.metadata?.[controlId];
        const catalog =
          harness === "opencode"
            ? await context.paseo.providers
                ?.listModels("codex")
                .catch(() => undefined)
            : undefined;
        const launch = await harnessLaunch(
          harness,
          filePath,
          value,
          dir,
          typeof token === "string" ? token : request.agentId,
          request.env,
          request.metadata?.[speed],
          catalog?.models
        );
        await ledger.bind(
          request.agentId,
          id,
          request.reason === "create",
          undefined,
          true
        );
        if (!destination && !saved) modes.set(request.agentId, keyMode(id));
        void monitor.watch(context.paseo, request.agentId).catch(() => {});
        return { ...request, ...launch };
      }
      let selected = modes.get(request.agentId);
      const creating =
        !selected &&
        !request.metadata?.[controlId] &&
        !request.metadata?.[route] &&
        request.reason === "create" &&
        request.purpose === "interactive";
      if (creating) {
        const entry = (await configuredKeys()).defaultKey;
        if (
          entry?.harness &&
          entry.harness !== "codex" &&
          entry.harness !== "opencode"
        )
          return;
        if (entry) selected = keyMode(entry.id);
      }
      if (!selected) return;
      if (selected !== "regular" && request.wrap)
        throw Error(
          "Another plugin controls the Codex launcher. Cannot guarantee API key authentication."
        );
      const credentials = selected !== "regular" ? await key(selected) : null;

      if (!credentials) {
        await monitor.close(request.agentId);
        await forget(dir, request.agentId);
        return request;
      }
      const env = await apiEnvironment(
        dir,
        request.agentId,
        request.env ?? {},
        credentials.secret
      );
      if (request.purpose === "interactive") {
        try {
          await ledger.bind(
            request.agentId,
            selectedKeyId(selected),
            !!credentials.bridge ||
              request.reason === "create" ||
              freshAgents.has(request.agentId),
            switchBaselines.get(request.agentId),
            !locks.has(request.agentId)
          );
          if (credentials.bridge) {
            const path = join(env.CODEX_HOME, "opencode-cost");
            await rm(path, { force: true });
            monitor.trackOpenCode(request.agentId, path);
          }
          if (creating) {
            modes.set(request.agentId, selected);
            if (viewers.has(request.agentId)) {
              void settings
                .read()
                .then((current) => publish(request.agentId, current))
                .catch(() => {});
            }
          }
        } catch (error) {
          await forget(dir, request.agentId);
          throw error;
        }
        freshAgents.delete(request.agentId);
        void monitor.watch(context.paseo, request.agentId).catch(() => {});
      }
      if (credentials.bridge)
        return {
          ...request,
          env: { ...env, PASEO_CODEX_BRIDGE_REVISION: credentials.revision },
          wrap: [
            "/usr/bin/env",
            "node",
            credentials.bridge,
            env.CODEX_HOME,
            env.CODEX_SQLITE_HOME,
            request.cwd,
            credentials.filePath,
          ] as [string, ...string[]],
        };
      return {
        ...request,
        env,
        // Later session hooks (including ZeroSub) can replace or delete env.
        // Reassert the selected home at exec time. Only paths enter argv.
        wrap: [
          "/bin/sh",
          "-c",
          'export CODEX_HOME="$1" CODEX_SQLITE_HOME="$2"; shift 2; ' +
            "unset CODEX_ACCESS_TOKEN CODEX_API_KEY OPENAI_API_KEY; " +
            'test -s "$CODEX_HOME/auth.json" || { echo "Missing Codex API credentials" >&2; exit 1; }; ' +
            'exec "$@"',
          "codex-auth",
          env.CODEX_HOME,
          env.CODEX_SQLITE_HOME,
        ] as [string, ...string[]],
      };
    }
  );
  const removeTurn = server.addHook(
    "agent.turn.before",
    async ({ agent, turnId }, context) => {
      if (
        agent.provider !== "codex" &&
        !profile(agent.provider) &&
        !agent.metadata?.[route]
      )
        return;
      const current = profile(agent.provider);
      const selection = current ? keyMode(current.keyId) : modes.get(agent.id);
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
      if (
        agent.provider === "codex" ||
        profile(agent.provider) ||
        agent.metadata?.[route]
      )
        await monitor.missing(agent.id, turnId);
    }
  );
  const removeClose = server.addHook("agent.close.after", async ({ agent }) => {
    if (
      agent.provider !== "codex" &&
      !profile(agent.provider) &&
      !agent.metadata?.[route]
    )
      return;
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
  server.handle(keepKey, async ({ agentId }, { paseo }) => {
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    const source = agent && profile(agent.provider);
    if (
      !agent ||
      source?.harness !== "opencode" ||
      !(await owned(paseo, agent.provider, "opencode"))
    )
      throw Error("Select a managed OpenCode profile.");
    const mode = keyMode(source.keyId);
    if (!(await key(mode)).bridge)
      throw Error("Set this key’s harness to OpenCode first.");
    modes.set(agentId, mode);
    publish(agentId, await settings.read());
    return { ok: true as const };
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
    removeCreate();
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
