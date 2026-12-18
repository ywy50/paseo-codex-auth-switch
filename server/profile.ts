import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { KeyFile } from "../shared/settings";
import { profilePrefix } from "../shared/composer";
type Api = PluginHandlerContext["paseo"];
const marker = "API key managed by Codex Auth Switch";
export async function owned(paseo: Api, id: string, harness: string) {
  const { config } = await paseo.config.get();
  const entry = (
    config as {
      providers?: Record<
        string,
        {
          description?: string;
          extends?: string;
          command?: string[];
          env?: unknown;
        }
      >;
    }
  ).providers?.[id];
  if (!entry) return false;
  if (
    entry.description !== marker ||
    entry.extends !== harness ||
    entry.command?.length !== 1 ||
    entry.command[0] !== harness ||
    (entry.env && Object.keys(entry.env).length)
  )
    throw Error(
      "Provider already exists or was modified. Check Paseo provider settings."
    );
  return true;
}
export async function enable(paseo: Api, key: KeyFile) {
  const harness =
    key.harness && key.harness !== "codex" ? key.harness : "opencode";
  const provider = profilePrefix + harness + "-" + key.id;
  const label =
    (harness === "opencode"
      ? "OpenCode"
      : harness === "pi"
      ? "Pi"
      : "Oh My Pi") +
    " API · " +
    key.name;
  const exists = await owned(paseo, provider, harness);
  if (
    !exists &&
    (await paseo.providers.listAvailable()).providers.some(
      (p) => p.provider === provider
    )
  )
    throw Error("This provider ID is already registered.");
  const { models } = await paseo.providers.listModels("codex");
  const choices = (models ?? [])
    .filter((m) => /^gpt-[a-zA-Z0-9._-]+$/.test(m.id))
    .map((m) => ({
      id: "openai/" + m.id,
      label: m.label,
      thinkingOptions: m.thinkingOptions,
      defaultThinkingOptionId: m.defaultThinkingOptionId,
      isDefault: m.isDefault,
    }));
  if (!choices.length) throw Error("Paseo has no Codex models to offer.");
  await paseo.config.patch({
    providers: {
      [provider]: {
        extends: harness,
        command: [harness],
        label,
        description: marker,
        models: choices,
      },
    },
  });
  if (!(await owned(paseo, provider, harness)))
    throw Error("Provider was not registered.");
  return { provider, label };
}
