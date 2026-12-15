import { keyMode, selectedKeyId, type PickerState } from "../shared/rpc";

export function label({ selected, keys }: PickerState) {
  if (selected === "regular") return "Codex: ChatGPT login";
  const id = selectedKeyId(selected);
  const key = keys.find((k) => k.id === id);
  if (!key) return "Codex: API key unavailable";
  return keys.length === 1 && key.name === "API key"
    ? "Codex: API key"
    : "Codex: API key · " + key.name;
}

export function options({ selected, keys }: PickerState, busy: boolean) {
  const choices = [
    { mode: "regular" as const, name: "Use ChatGPT login" },
    ...keys.map((key) => ({
      mode: keyMode(key.id),
      name:
        keys.length === 1 && key.name === "API key"
          ? "Use API key"
          : "Use API key: " + key.name,
    })),
  ];
  return choices.map((choice) => ({
    ...choice,
    checked: choice.mode === selected,
    disabled: busy || choice.mode === selected,
  }));
}
