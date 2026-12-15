import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
  lstat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { apiEnvironment, forget } from "./server/home.ts";

test(
  "Codex app-server sees isolated API login and shared history",
  { timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "switch-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const base = join(dir, "base");
    await mkdir(base);
    await writeFile(
      join(base, "config.toml"),
      'cli_auth_credentials_store = "keyring"\n'
    );
    await writeFile(join(base, "auth.json"), "untouched");
    const env = await apiEnvironment(
      dir,
      "one",
      { CODEX_HOME: base },
      "sk-test-only"
    );
    const auth = join(env.CODEX_HOME, "auth.json");
    assert.equal((await stat(auth)).mode & 0o777, 0o600);
    await writeFile(join(base, "sessions", "demo"), "thread");
    assert.equal(
      await readFile(join(env.CODEX_HOME, "sessions", "demo"), "utf8"),
      "thread"
    );
    const sessions = join(env.CODEX_HOME, "sessions");
    const localConfig = join(env.CODEX_HOME, "config.toml");
    const previous = [
      (await lstat(sessions)).ino,
      (await stat(localConfig)).ino,
    ];
    const again = await apiEnvironment(
      dir,
      "one",
      { CODEX_HOME: base },
      "sk-rotated"
    );
    assert.equal(again.CODEX_HOME, env.CODEX_HOME);
    assert.deepEqual(
      [(await lstat(sessions)).ino, (await stat(localConfig)).ino],
      previous
    );
    assert.equal(
      JSON.parse(await readFile(auth, "utf8")).OPENAI_API_KEY,
      "sk-rotated"
    );
    const child = spawn("codex", ["app-server"], {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: dir, ...env },
    });
    t.after(() => child.kill("SIGKILL"));
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    async function call(id, method, params) {
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
      for (;;) {
        const line = await lines.next();
        assert.ok(!line.done);
        const reply = JSON.parse(line.value);
        if (reply.id === id) {
          assert.ok(!reply.error, JSON.stringify(reply.error));
          return reply.result;
        }
      }
    }
    await call(1, "initialize", {
      clientInfo: { name: "switch_test", version: "1" },
    });
    assert.equal((await call(2, "account/read", {})).account.type, "apiKey");
    await forget(dir, "one");
    await assert.rejects(stat(auth), { code: "ENOENT" });
    assert.equal(await readFile(join(base, "auth.json"), "utf8"), "untouched");
  }
);
