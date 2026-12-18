import { enableProfile } from "../shared/rpc";

import type {
  PluginButtonMenuEntry,
  PluginButtonIcon,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import {
  choose,
  picker,
  keyMode,
  selectedKeyId,
  type PickerState,
} from "../shared/rpc";

export function label({ selected, keys, single }: PickerState) {
  if (selected === "regular") return "Codex: ChatGPT login";
  const id = selectedKeyId(selected);
  const key = keys.find((k) => k.id === id);
  if (!key) return "Codex: API key unavailable";
  if (key.inline) return "API key · " + key.name + " · OpenCode";
  return (single ?? keys.length === 1) && key.name === "API key"
    ? "Codex: API key"
    : "Codex: API key · " + key.name;
}

export function options(
  { selected, keys }: PickerState,
  busy: boolean,
  retry = false
) {
  function choice(mode: PickerState["selected"], name: string) {
    return {
      mode,
      name,
      checked: mode === selected,
      disabled: busy || (mode === selected && !retry),
    };
  }
  const choices = [choice("regular", "Use ChatGPT login")];
  for (const key of keys) {
    if (key.harness && !key.inline && keyMode(key.id) !== selected) continue;
    choices.push(
      choice(
        keyMode(key.id),
        key.inline
          ? "Use API key: " + key.name + " · OpenCode"
          : keys.length === 1 && key.name === "API key"
          ? "Use API key"
          : "Use API key: " + key.name
      )
    );
  }
  return choices;
}

export function createPicker(
  client: PluginClientContext,
  workspaceId: string,
  agentId: string,
  regular: { checked: PluginButtonIcon; unchecked: PluginButtonIcon }
) {
  const title = "Codex authentication";
  const button = client.addComposerPill({
    id: "authentication",
    workspaceId,
    agentId,
    button: {
      icon: "KeyRound",
      title,
      label: "Codex: loading…",
      disabled: true,
      behavior: { kind: "action", onPress: connect },
    },
  });
  let subscription: ReturnType<typeof client.subscribe> | undefined;
  let data: PickerState | undefined;
  let busy = true,
    pending = false,
    stopped = false,
    failed = false;
  let error = "";
  let generation = 0;

  let hint = "";
  async function prepare(key: PickerState["keys"][number]) {
    if (stopped || failed || pending || busy) return;
    pending = true;
    error = "";
    render();
    try {
      const result = await client.rpc(enableProfile, { keyId: key.id });
      hint =
        "Choose " +
        result.label +
        " in the model menu to switch this chat on the next message.";
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Provider setup failed";
      throw cause;
    } finally {
      pending = false;
      render();
    }
  }
  function render() {
    if (stopped) return;
    if (failed || !data) {
      button.update({
        label: failed ? "Codex: reconnect" : "Codex: loading…",
        title,
        disabled: !failed,
        behavior: { kind: "action", onPress: connect },
      });
      return;
    }
    const items: PluginButtonMenuEntry[] = options(
      data,
      busy || pending,
      !!error
    ).map(({ mode, name, checked, disabled }) => ({
      kind: "item",
      id: mode.startsWith("api:") ? "key-" + mode.slice(4) : mode,
      title: name,
      icon:
        mode === "regular"
          ? checked
            ? regular.checked
            : regular.unchecked
          : checked
          ? "CircleCheck"
          : "Circle",
      disabled,
      behavior: {
        kind: "action",
        async onPress() {
          if (busy || pending || stopped || failed || disabled) return;
          pending = true;
          error = "";
          render();
          try {
            hint = "";
            await client.rpc(choose, { agentId, mode });
          } catch (cause) {
            error =
              cause instanceof Error
                ? cause.message
                : "Authentication switch failed";
            throw cause;
          } finally {
            pending = false;
            render();
          }
        },
      },
    }));
    for (const key of data.keys) {
      if (key.harness !== "pi" && key.harness !== "omp") continue;
      const name = key.harness === "pi" ? "Pi" : "Oh My Pi";
      items.push({
        kind: "item",
        id: "profile-" + key.id,
        icon: "Plus",
        title: "Add " + name + " API to model menu · " + key.name,
        disabled: pending || busy,
        behavior: { kind: "action", onPress: () => prepare(key) },
      });
    }
    if (data.invalid)
      items.push({
        kind: "item",
        id: "settings",
        title: "Check Codex Auth Switch settings.",
        disabled: true,
        behavior: { kind: "action", onPress() {} },
      });
    button.update({
      title: error || hint || title,
      disabled: false,
      label: pending
        ? "Switching…"
        : error
        ? "Auth: retry"
        : hint
        ? "Pick model ↓"
        : label(data),
      behavior: { kind: "menu", items },
    });
  }

  function connect() {
    if (stopped) return;
    const attempt = ++generation;
    subscription?.();
    data = undefined;
    failed = false;
    if (attempt > 1) render();
    const onClosed = () => {
      if (attempt !== generation || stopped || failed) return;
      failed = true;
      render();
    };
    try {
      subscription = client.subscribe(
        picker,
        { agentId, menuUpdates: true },
        (event) => {
          if (attempt !== generation || stopped || failed) return;
          // Only compact events carry the "single" flag. A full snapshot
          // always replaces the menu, even when the new list is empty.
          data =
            event.single !== undefined && data
              ? { ...event, keys: data.keys }
              : event;
          if (!pending) render();
        },
        { onClosed }
      );
      void subscription.ready.catch(onClosed);
    } catch {
      onClosed();
    }
  }
  connect();
  return {
    mounts: 0,
    setBusy(value: boolean) {
      if (value === busy) return;
      busy = value;
      if (data && !pending) render();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      subscription?.();
      button.remove();
    },
  };
}
