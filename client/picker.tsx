import { useEffect, useRef } from "react";
import {
  useAgent,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { createPicker } from "./controls";
import { RegularLoginIcon, SelectedRegularLoginIcon } from "./menu-icon";

export function contributePicker(client: PluginClientContext) {
  // Multiple panes can mount the same composer. Share one native registration
  // and one subscription until its last visible copy is gone.
  const visible = new Map<string, ReturnType<typeof createPicker>>();
  function AuthPill({ agentId, workspaceId }: PluginComposerPillItemProps) {
    const busy = useAgent(agentId, (a) =>
      a.provider !== "codex"
        ? null
        : !a.status || a.status === "initializing" || a.status === "running"
    );
    const codex = busy !== null;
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
    return null;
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
