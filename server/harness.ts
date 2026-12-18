import type { Model } from "../shared/composer";
import { speedPlugin } from "./speed";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

export async function harnessLaunch(
  harness: string,
  path: string,
  value: string,
  dir: string,
  agent: string,
  env: Record<string, string>,
  tier?: unknown,
  models?: readonly Model[] | null
) {
  if (!["pi", "omp", "opencode"].includes(harness))
    throw Error("Missing alternate harness.");
  if (value.startsWith("sk-ant-"))
    throw Error("Use an OpenAI API key for this harness.");
  if (harness === "opencode") {
    if (/[{}\r\n]/.test(path)) throw Error("Unsupported OpenCode key path.");
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT || "{}");
    config.plugin = [
      ...(config.plugin ?? []),
      await speedPlugin(dir, agent, tier),
    ];
    config.provider = {
      ...config.provider,
      openai: {
        models: Object.fromEntries(
          (models ?? [])
            .filter((m) => /^gpt-[a-zA-Z0-9._-]+$/.test(m.id))
            .map((m) => [
              m.id,
              {
                name: m.label,
                variants: Object.fromEntries(
                  (m.thinkingOptions ?? []).map((t) => [
                    t.id,
                    { reasoningEffort: t.id },
                  ])
                ),
              },
            ])
        ),
        options: {
          apiKey: "{file:" + path + "}",
          baseURL: "https://api.openai.com/v1",
        },
      },
    };
    return { env: { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
  }
  const home = join(
    dir,
    "harness",
    harness,
    createHash("sha256").update(agent).digest("hex")
  );
  await mkdir(home, { recursive: true, mode: 0o700 });
  const setup =
    'unset OPENAI_BASE_URL; export PI_CODING_AGENT_DIR="$2" OPENAI_API_KEY="$secret";';
  const script =
    'case "${3##*/}" in ' +
    harness +
    ') ;; *) shift 2; exec "$@" ;; esac; ' +
    'secret=$(/bin/cat < "$1") || exit 1; test -n "$secret" || exit 1; ' +
    setup +
    ' shift 2; exec "$@"';
  return {
    env,
    wrap: ["/bin/sh", "-c", script, "auth-switch", path, home] as [
      string,
      ...string[]
    ],
  };
}
