import { createLeanHostClient } from "@getpaseo/client/node/lean";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

// The check-install harness creates a new home and a private socket under
// its own temporary directory. Never use a saved host or the default daemon.
const root = process.cwd();
const socket = join(root, "plugin.sock");
const home = join(root, "home");
const paseo = join(home, ".paseo");
assert.equal(process.env.PASEO_HOME, paseo);
assert.equal(process.env.HOME, home);
assert.equal(process.env.PASEO_LISTEN, socket);
assert.ok(statSync(socket).isSocket());
assert.equal(
  readFileSync(join(home, ".secrets/paseo-codexapi"), "utf8").trim(),
  "sk-test-only"
);
const client = createLeanHostClient(socket, {
  clientId: "codex-auth-check",
  clientType: "cli",
  appVersion: "0.21.0",
  reconnect: { enabled: false },
  localCredential: () =>
    readFileSync(join(paseo, "local-credential"), "utf8").trim(),
});
const rpc = (name, input = {}) =>
  client.invokePluginRpc("codex-auth", "codex-auth." + name, input);
try {
  await client.connect();
  assert.deepEqual(await rpc("state"), {});
  const agent = await client.createAgent({
    provider: "codex",
    cwd: join(root, "project"),
    title: "Credential check",
  });
  assert.equal(agent.status, "idle");
  const agentId = agent.id;
  console.log("Created disposable Codex agent", agent.status);
  const auth = join(
    paseo,
    "codex-auth/homes",
    createHash("sha256").update(agentId).digest("hex"),
    "auth.json"
  );
  const events = [];
  const picker = client.observePluginRpc("codex-auth", "codex-auth.picker", {
    agentId,
    menuUpdates: true,
  });
  picker.subscribe({
    snapshot() {},
    update(message) {
      if (message.type === "plugin.rpc.event")
        events.push(message.payload.event);
    },
  });
  await picker.ready;
  async function expectSelection(mode) {
    for (let i = 0; i < 100 && events.at(-1)?.selected !== mode; i++)
      await delay(50);
    assert.equal(events.at(-1)?.selected, mode);
    for (const event of events)
      for (const key of event.keys)
        assert.deepEqual(Object.keys(key).sort(), ["id", "name"]);
  }
  await expectSelection("regular");
  assert.deepEqual(events[0].keys, [{ id: "default", name: "API key" }]);
  await rpc("choose", { agentId, mode: "api" });
  await expectSelection("api");
  assert.equal((await rpc("state"))[agentId], "api");
  assert.equal(statSync(auth).mode & 0o777, 0o600);
  assert.equal(
    JSON.parse(readFileSync(auth, "utf8")).OPENAI_API_KEY,
    "sk-test-only"
  );
  console.log("Isolated API launch verified");
  await rpc("choose", { agentId, mode: "regular" });
  assert.equal((await rpc("state"))[agentId], "regular");
  await expectSelection("regular");
  await picker.release();
  assert.ok(!existsSync(auth));
  assert.ok(!existsSync(join(home, ".codex/auth.json")));
  console.log("Default launch restored and isolated credential removed");
  await rpc("set-cycle-spend", { keyId: "default", amount: 5 });
  assert.equal((await rpc("spending")).keys[0].cycleUsd, 5);
  await rpc("set-cycle-spend", { keyId: "default", amount: 2.5 });
  assert.equal((await rpc("spending")).keys[0].cycleUsd, 2.5);
  await rpc("new-cycle", { keyId: "default" });
  const [row] = (await rpc("spending")).keys;
  assert.equal(row.cycleUsd, 0);
  assert.equal(row.lifetimeUsd, 2.5);
  console.log("Budget corrections and manual rollover verified");
} finally {
  await client.close();
}
