import React, { useEffect, useRef } from "react";
import {
  useAgent,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { controlId, profile, route } from "../shared/composer";
import { keepKey, picker, selectedKeyId } from "../shared/rpc";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { createPicker } from "./controls";
import { RegularLoginIcon, SelectedRegularLoginIcon } from "./menu-icon";

function RoutedKey({
  agentId,
  provider,
  openScreen,
}: PluginComposerPillItemProps & { provider: string }) {
  const target = profile(provider);
  const prepare = useRpc(keepKey);
  const [migration, setMigration] = React.useState<
    "available" | "ready" | null
  >(null);
  const [name, setName] = React.useState("loading…");
  const sub = useSubscription(
    picker,
    { agentId, labelOnly: !target },
    (data) => {
      if (
        target?.harness === "opencode" &&
        data.keys.some((k) => k.id === target.keyId && k.inline)
      )
        setMigration(
          selectedKeyId(data.selected) === target.keyId ? "ready" : "available"
        );
      else setMigration(null);
      setName(
        data.keys.find(
          (k) => k.id === (target?.keyId ?? selectedKeyId(data.selected))
        )?.name ?? "unavailable"
      );
    }
  );
  const title =
    ((target?.harness ?? provider) === "opencode"
      ? "OpenCode"
      : (target?.harness ?? provider) === "pi"
      ? "Pi"
      : "Oh My Pi") +
    " · API key: " +
    (sub.status === "error" || sub.status === "closed" ? "unavailable" : name);
  return (
    <>
      <ComposerPill
        icon="KeyRound"
        title={title}
        label={
          "API key · " +
          (sub.status === "error" || sub.status === "closed"
            ? "unavailable"
            : name)
        }
        onPress={() => openScreen({ screenId: "usage", params: { agentId } })}
      />
      {migration && (
        <ComposerPill
          icon="ArrowRightLeft"
          title={
            migration === "ready"
              ? "Select Codex once in the model menu. The next message will use this OpenCode key."
              : "Use this same key when returning to Codex"
          }
          label={
            migration === "ready"
              ? "Key ready · Select Codex"
              : "Keep key for Codex"
          }
          onPress={async () => {
            await prepare({ agentId });
          }}
        />
      )}
    </>
  );
}

export function contributePicker(client: PluginClientContext) {
  // Multiple panes can mount the same composer. Share one native registration
  // and one subscription until its last visible copy is gone.
  const visible = new Map<string, ReturnType<typeof createPicker>>();
  function AuthPill(props: PluginComposerPillItemProps) {
    const { agentId, workspaceId } = props;
    const routed = useAgent(agentId, (a) =>
      profile(a.provider) || a.metadata?.[route] ? a.provider : null
    );
    const busy = useAgent(agentId, (a) =>
      a.provider !== "codex"
        ? null
        : !a.status || a.status === "initializing" || a.status === "running"
    );
    const codex = busy !== null;
    const token = useAgent(agentId, (a) => a.metadata?.[controlId]);
    useEffect(() => {
      if (routed && profile(routed)?.harness === "opencode" && !token) {
        void client.paseo.agents
          .ref(agentId)
          .setMetadata({ [controlId]: agentId })
          .catch(() => {});
      }
    }, [routed, agentId, token]);
    const current = useRef<ReturnType<typeof createPicker> | null>(null);
    useEffect(() => {
      if (!codex || !workspaceId) return;
      const id = JSON.stringify([workspaceId, agentId]);
      let pill = visible.get(id);
      if (!pill) {
        pill = createPicker(client, workspaceId, agentId, {
          checked: SelectedRegularLoginIcon,
          unchecked: RegularLoginIcon,
        });
        visible.set(id, pill);
      }
      current.current = pill;
      pill.mounts++;
      return () => {
        current.current = null;
        if (--pill.mounts === 0) {
          visible.delete(id);
          pill.stop();
        }
      };
    }, [codex, workspaceId, agentId]);
    useEffect(
      () => current.current?.setBusy(busy !== false),
      [busy, codex, workspaceId, agentId]
    );
    return routed && !codex ? (
      <RoutedKey key={agentId} {...props} provider={routed} />
    ) : null;
  }
  const stop = client.addComposerPillItem({
    id: "authentication",
    title: "Codex authentication",
    Component: AuthPill,
  });
  return () => {
    stop();
    for (const pill of visible.values()) pill.stop();
    visible.clear();
  };
}
