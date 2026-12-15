import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readlink,
  rename,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

function agentHome(dir: string, agentId: string) {
  return join(dir, "homes", createHash("sha256").update(agentId).digest("hex"));
}

async function replace(path: string, contents: string) {
  const tmp = path + "." + randomUUID();
  try {
    await writeFile(tmp, contents, { mode: 0o600, flag: "wx" });
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

export async function forget(dir: string, agentId: string) {
  await unlink(join(agentHome(dir, agentId), "auth.json")).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}

export async function apiEnvironment(
  dir: string,
  agentId: string,
  env: Record<string, string>,
  key: string
) {
  const base = resolve(
    env.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), ".codex")
  );
  const home = agentHome(dir, agentId);
  await mkdir(home, { recursive: true, mode: 0o700 });
  // Share rollouts and their index so either login can resume the same thread.
  for (const name of [
    "sessions",
    "archived_sessions",
    "skills",
    "prompts",
    "AGENTS.md",
    "session_index.jsonl",
  ]) {
    const target = join(base, name);
    if (name.endsWith("sessions"))
      await mkdir(target, { recursive: true, mode: 0o700 });
    const link = join(home, name);
    const previous = await readlink(link).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (previous === target) continue;
    const temp = link + "." + randomUUID();
    await symlink(target, temp);
    try {
      await rename(temp, link);
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
  }
  const config = await readFile(join(base, "config.toml"), "utf8").catch(
    (error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    }
  );
  // Never let the API home fall back to the system keyring.
  const local = config.replace(/^\s*cli_auth_credentials_store\s*=.*$/m, "");
  const path = join(home, "config.toml");
  const desired = 'cli_auth_credentials_store = "file"\n' + local;
  const old = await readFile(path, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (old !== desired) await replace(path, desired);
  await replace(
    join(home, "auth.json"),
    JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: key })
  );
  return {
    ...env,
    CODEX_HOME: home,
    CODEX_SQLITE_HOME:
      env.CODEX_SQLITE_HOME || process.env.CODEX_SQLITE_HOME || base,
  };
}
