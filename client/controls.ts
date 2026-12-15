import type {
  PluginClientContext,
  PluginButtonRegistration,
  PluginButtonIcon,
} from "@getpaseo/plugin/client";
import {
  state,
  choose,
  report,
  keyFiles,
  keyMode,
  selectedKeyId,
  type AuthMode,
} from "../shared/rpc";
type Agent = {
  id: string;
  provider: string;
  workspaceId?: string | null;
  status: string;
};
export default function contribute(client: PluginClientContext, regularIcons?: { checked: PluginButtonIcon; unchecked: PluginButtonIcon }) {
  const agents = new Map<string, Agent>();
  const pills = new Map<string, PluginButtonRegistration>();
  let modes: Record<string, AuthMode> = {};
  let keys: { id: string; name: string }[] = [];
  const busy = new Set<string>();
  const errors = new Map<string, string>();
  const lifetime = new AbortController();
  let stopped = false;
  function sync(agent: Agent) {
    if (stopped) return;
    if (agent.provider !== "codex" || !agent.workspaceId) {
      pills.get(agent.id)?.remove();
      pills.delete(agent.id);
      return;
    }
    const selected = modes[agent.id] || "regular";
    const selectedKey = keys.find((key) => key.id === selectedKeyId(selected));
    const apiLabel = selectedKey
      ? keys.length === 1 && selectedKey.name === "API key"
        ? "API key"
        : `API key · ${selectedKey.name}`
      : "API key unavailable";
    const choices = [
      { mode: "regular", name: "Use ChatGPT login", id: "regular" },
      ...keys.map((key) => ({
        mode: keyMode(key.id),
        name:
          keys.length === 1 && key.name === "API key"
            ? "Use API key"
            : `Use API key: ${key.name}`,
        id: key.id === "default" ? "api" : `key-${key.id}`,
      })),
    ];
    const disabled =
      busy.has(agent.id) ||
      agent.status === "running" ||
      agent.status === "initializing";
    const button = {
      title: errors.get(agent.id) || "Codex authentication",
      label: busy.has(agent.id)
        ? "Switching…"
        : errors.has(agent.id)
          ? "Auth: retry"
          : selected !== "regular"
            ? `Codex: ${apiLabel}`
            : "Codex: ChatGPT login",
      icon: "KeyRound" as const,
      behavior: {
        kind: "menu" as const,
        items: [
          ...choices.map(({ mode, name, id }) => ({
            kind: "item" as const,
            id,
            title: name,
            icon:
              id === "regular" && regularIcons
                ? (mode === selected ? regularIcons.checked : regularIcons.unchecked)
                : mode === selected
                ? ("CircleCheck" as const)
                : ("Circle" as const),
            disabled: disabled || (mode === selected && !errors.has(agent.id)),
            behavior: {
              kind: "action" as const,
              onPress: async () => {
                busy.add(agent.id);
                errors.delete(agent.id);
                sync(agent);
                try {
                  await client.rpc(choose, { agentId: agent.id, mode });
                  await refreshModes();
                } catch (error) {
                  errors.set(
                    agent.id,
                    error instanceof Error
                      ? error.message
                      : "Authentication switch failed",
                  );
                  throw error;
                } finally {
                  busy.delete(agent.id);
                  sync(agents.get(agent.id) || agent);
                }
              },
            },
          })),
        ],
      },
    };
    const existing = pills.get(agent.id);
    if (existing) existing.update(button);
    else
      pills.set(
        agent.id,
        client.addComposerPill({
          id: "authentication",
          workspaceId: agent.workspaceId,
          agentId: agent.id,
          button,
        }),
      );
  }
  function track(agent: Agent) {
    agents.set(agent.id, agent);
    sync(agent);
  }
  async function refreshModes() {
    const [nextModes, nextKeys] = await Promise.all([
      client.rpc(state, {}),
      client.rpc(keyFiles, {}),
    ]);
    if (stopped) return;
    modes = nextModes;
    keys = nextKeys;
    for (const a of agents.values()) sync(a);
  }
  async function older(cursor: string | null | undefined) {
    while (cursor && !stopped) {
      const result = await client.paseo.agents.list({
        signal: lifetime.signal,
        page: { limit: 200, cursor },
      });
      for (const { agent } of result.entries) track(agent);
      cursor = result.pageInfo.hasMore ? result.pageInfo.nextCursor : null;
    }
  }
  void refreshModes().catch(() => {});
  const timer = setInterval(() => {
    void refreshModes().catch(() => {});
  }, 5000);
  void client.paseo.agents
    .list({ subscribe: {}, signal: lifetime.signal, page: { limit: 200 } })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries, pageInfo }) => {
          for (const { agent } of entries) track(agent);
          void older(pageInfo.hasMore ? pageInfo.nextCursor : null).catch(
            () => {},
          );
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const u = message.payload;
          if (u.kind === "remove") {
            agents.delete(u.agentId);
            pills.get(u.agentId)?.remove();
            pills.delete(u.agentId);
          } else track(u.agent);
        },
      });
    })
    .catch((error) => {
      void client
        .rpc(report, { registered: pills.size, error: String(error) })
        .catch(() => {});
    });
  const diagnostics = setTimeout(() => {
    void client.rpc(report, { registered: pills.size }).catch(() => {});
  }, 1500);
  return () => {
    clearTimeout(diagnostics);
    stopped = true;
    lifetime.abort();
    clearInterval(timer);
    for (const pill of pills.values()) pill.remove();
  };
}
