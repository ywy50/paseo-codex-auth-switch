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
    choices.push(
      choice(
        keyMode(key.id),
        keys.length === 1 && key.name === "API key"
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
    if (data.invalid)
      items.push({
        kind: "item",
        id: "settings",
        title: "Check Codex Auth Switch settings.",
        disabled: true,
        behavior: { kind: "action", onPress() {} },
      });
    button.update({
      title: error || title,
      disabled: false,
      label: pending ? "Switching…" : error ? "Auth: retry" : label(data),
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
