import React, { useState } from "react";
import { Text, Pressable, View } from "react-native";
import {
  useAgent,
  useRpc,
  useSubscription,
  type PluginComposerPillItemProps,
  type PluginPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView } from "@getpaseo/plugin/client/ui";
import { choose, picker, type PickerState } from "../shared/rpc";
import { label, options } from "./controls";

export function AuthPill(props: PluginComposerPillItemProps) {
  const codex = useAgent(props.agentId, (a) => a.provider === "codex");
  const [attempt, retry] = useState(0);
  return codex ? (
    <VisiblePill
      key={props.agentId + ":" + attempt}
      {...props}
      retry={() => retry((n) => n + 1)}
    />
  ) : null;
}
function VisiblePill({
  agentId,
  openPopover,
  retry,
}: PluginComposerPillItemProps & { retry: () => void }) {
  const [caption, setCaption] = useState("Codex: loading…");
  const sub = useSubscription(picker, { agentId, labelOnly: true }, (data) =>
    setCaption(label(data))
  );
  const failed = sub.status === "error" || sub.status === "closed";
  return (
    <ComposerPill
      icon="KeyRound"
      title="Codex authentication"
      label={failed ? "Codex: reconnect" : caption}
      onPress={
        failed
          ? retry
          : () => openPopover((props) => <Menu {...props} agentId={agentId} />)
      }
    />
  );
}

function Menu({
  theme,
  close,
  agentId,
}: PluginPopoverProps & { agentId: string }) {
  const status = useAgent(agentId, (a) => a.status);
  const [data, set] = useState<PickerState>();
  const sub = useSubscription(picker, { agentId }, set);
  const failed = sub.status === "error" || sub.status === "closed";
  const select = useRpc(choose);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy =
    pending || !status || status === "initializing" || status === "running";
  const colors = theme.colors;
  const text = {
    fontSize: theme.fontSize?.base ?? 14,
    color: colors.foreground,
  };
  return (
    <ScrollView
      style={{ maxHeight: 360 }}
      contentContainerStyle={{ padding: 6 }}
    >
      {failed || !data ? (
        <Text style={text}>
          {failed
            ? "Cannot load login choices. Reopen this menu to retry."
            : "Loading…"}
        </Text>
      ) : (
        <View accessibilityRole="menu">
          {data.invalid && (
            <Text style={{ ...text, color: colors.statusDanger }}>
              Check Codex Auth Switch settings.
            </Text>
          )}
          {options(data, busy).map((item) => (
            <Pressable
              key={item.mode}
              accessibilityRole="menuitem"
              accessibilityLabel={item.name}
              accessibilityState={{
                disabled: item.disabled,
                selected: item.checked,
              }}
              disabled={item.disabled}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                padding: 12,
              }}
              onPress={async () => {
                setPending(true);
                setError("");
                try {
                  await select({ agentId, mode: item.mode });
                  close();
                } catch (e) {
                  setError(
                    e instanceof Error
                      ? e.message
                      : "Authentication switch failed"
                  );
                  setPending(false);
                }
              }}
            >
              <Text style={{ ...text, color: colors.foregroundMuted }}>
                {item.checked ? "●" : "○"}
              </Text>
              <Text
                style={{
                  ...text,
                  flexShrink: 1,
                  color: item.disabled
                    ? colors.foregroundMuted
                    : colors.foreground,
                }}
              >
                {item.name}
              </Text>
            </Pressable>
          ))}
          {!!error && (
            <Text style={{ ...text, color: colors.statusDanger }}>{error}</Text>
          )}
        </View>
      )}
    </ScrollView>
  );
}
