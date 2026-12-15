import { keyMode, selectedKeyId, type PickerState } from "../shared/rpc";

export function label({ selected, keys, single }: PickerState) {
  if (selected === "regular") return "Codex: ChatGPT login";
  const id = selectedKeyId(selected);
  const key = keys.find((k) => k.id === id);
  if (!key) return "Codex: API key unavailable";
  return (single ?? keys.length === 1) && key.name === "API key"
    ? "Codex: API key"
    : "Codex: API key · " + key.name;
}

export function options({ selected, keys }: PickerState, busy: boolean) {
  function choice(mode: PickerState["selected"], name: string) {
    return {
      mode,
      name,
      checked: mode === selected,
      disabled: busy || mode === selected,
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
