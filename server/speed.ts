import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { serviceTier } from "../shared/composer";

function directory(dir: string, agent: string) {
  return join(
    dir,
    "harness",
    "opencode",
    createHash("sha256").update(agent).digest("hex")
  );
}

// This module runs inside the agent's dedicated OpenCode server. It reads
// only its own tier, so model and reasoning changes stay independent.
const plugin = `import { readFile } from "node:fs/promises";
const state = new URL("./tier", import.meta.url);
export default async () => ({
  "chat.params": async (input, output) => {
    if (input.model.providerID !== "openai") return;
    const tier = await readFile(state, "utf8");
    if (tier === "priority" || tier === "flex") output.options.serviceTier = tier;
    else output.options.serviceTier = "default";
  },
});
`;

async function replace(path: string, content: string) {
  const temp = path + "." + randomUUID();
  try {
    await writeFile(temp, content, { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function setSpeed(dir: string, agent: string, tier: unknown) {
  await replace(join(directory(dir, agent), "tier"), serviceTier(tier));
}

export async function speedPlugin(dir: string, agent: string, tier: unknown) {
  const home = directory(dir, agent);
  await mkdir(home, { recursive: true, mode: 0o700 });
  await setSpeed(dir, agent, tier);
  const file = join(home, "speed.mjs");
  await replace(file, plugin);
  return pathToFileURL(file).href;
}
