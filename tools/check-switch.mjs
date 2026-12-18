import { createLeanHostClient } from "@getpaseo/client/node/lean";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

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
const connectClient = () =>
  createLeanHostClient(socket, {
    clientId: "codex-auth-check",
    clientType: "cli",
    appVersion: "0.21.0",
    reconnect: { enabled: false },
    localCredential: () =>
      readFileSync(join(paseo, "local-credential"), "utf8").trim(),
  });
const rpc = (name, input = {}) =>
  client.invokePluginRpc("codex-auth", "codex-auth." + name, input);
let client = connectClient();
try {
  await client.connect();
  assert.deepEqual(await rpc("state"), {});
  const agent = await client.createAgent({
    provider: "codex",
    cwd: join(root, "project"),
    title: "Credential check",
    ...(process.env.PASEO_TEST_URL
      ? {
          model: "gpt-6.3-astra",
          thinkingOptionId: "medium",
          providerOptions: { service_tier: "flex" },
        }
      : {}),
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
  if (process.env.TEST_DAEMON_PID) {
    const { execFileSync } = await import("node:child_process");
    const rows = execFileSync("ps", ["-eo", "pid=,ppid=,comm="], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .map((r) => r.trim().split(/\s+/));
    const children = new Set([process.env.TEST_DAEMON_PID]);
    for (let size = 0; size !== children.size; ) {
      size = children.size;
      for (const [id, parent] of rows)
        if (children.has(parent)) children.add(id);
    }
    let confirmed = false;
    for (const [id, , name] of rows) {
      if (name !== "codex" || !children.has(id)) continue;
      let env;
      try {
        env = readFileSync("/proc/" + id + "/environ", "utf8").split("\0");
      } catch {
        continue;
      }
      if (!env.includes("PASEO_AGENT_ID=" + agentId)) continue;
      assert.ok(env.includes("TEST_CONFLICT=yes"));
      assert.ok(env.includes("CODEX_HOME=" + dirname(auth)));
      assert.ok(env.some((x) => x.startsWith("CODEX_SQLITE_HOME=")));
      confirmed = true;
    }
    assert.ok(confirmed, "Missing disposable Codex process");
    console.log(
      "Actual Codex process retained both home variables despite the later hook"
    );
  }
  await rpc("choose", { agentId, mode: "regular" });
  assert.equal((await rpc("state"))[agentId], "regular");
  await expectSelection("regular");
  await picker.release();
  assert.ok(!existsSync(auth));
  assert.ok(!existsSync(join(home, ".codex/auth.json")));
  console.log("Default launch restored and isolated credential removed");
  const settings = await client.invokePluginRpc(
    "codex-auth",
    "settings.credentials.read",
    {}
  );
  const result = await client.invokePluginRpc(
    "codex-auth",
    "settings.credentials.write",
    {
      revision: settings.revision,
      values: {
        keyFiles: [{ ...settings.values.keyFiles[0], newChatDefault: true }],
      },
    }
  );
  assert.equal(result.status, "saved");
  const child = await client.createAgent({
    provider: "codex",
    cwd: join(root, "project"),
    title: "Default credential check",
  });
  const modes = await rpc("state");
  assert.equal(modes[child.id], "api");
  assert.equal(modes[agentId], "regular");
  console.log(
    "New chat picked the default and the existing chat stayed on normal login"
  );

  await rpc("set-cycle-spend", { keyId: "default", amount: 5 });
  assert.equal((await rpc("spending")).keys[0].cycleUsd, 5);
  await rpc("set-cycle-spend", { keyId: "default", amount: 2.5 });
  assert.equal((await rpc("spending")).keys[0].cycleUsd, 2.5);
  await rpc("new-cycle", { keyId: "default" });
  const [row] = (await rpc("spending")).keys;
  assert.equal(row.cycleUsd, 0);
  assert.equal(row.lifetimeUsd, 2.5);
  console.log("Budget corrections and manual rollover verified");
  if (process.env.TEST_OPENCODE === "1") {
    let regularRows;
    function workerPid() {
      const { execFileSync } = process.getBuiltinModule("node:child_process");
      const processes = execFileSync("ps", ["-eo", "pid=,ppid=,comm=,args="], {
        encoding: "utf8",
      })
        .trim()
        .split("\n")
        .map((line) => line.trim().split(/\s+/));
      const bridge = processes.find(
        (row) =>
          row.includes(join(root, "plugin/server/bridge.mjs")) &&
          row.includes(dirname(auth))
      );
      assert.ok(bridge, "Missing bridge");
      const worker = processes.find(
        (row) => row[1] === bridge[0] && row.includes("acp")
      );
      assert.ok(worker, "OpenCode must stay alive between prompts");
      return Number(worker[0]);
    }
    async function turn(text, expected) {
      const decisions = new Set();
      await client.sendAgentMessage(agentId, text);
      if (text === "steer-tool-start") {
        const marker = join(root, "project/steer-count");
        for (let i = 0; i < 250 && !existsSync(marker); i++) await delay(40);
        assert.ok(existsSync(marker), "Command did not start");
        await client.sendAgentMessage(agentId, "steer-tool-end", {
          activeTurnBehavior: "steer",
        });
      }
      if (text === "queue-start") {
        const entries = ["queue-second", "queue-third"];
        for (const message of entries)
          await client.sendAgentMessage(agentId, message, {
            activeTurnBehavior: "queue",
          });
        assert.deepEqual(
          (await client.listAgentQueue(agentId)).items.map((item) => item.text),
          entries
        );
      }
      if (text === "steer-begin") {
        // A cold launch can take longer than the old fixed delay. Steer
        // only once the mock is actually holding the first request open.
        const ready = await fetch(process.env.PASEO_TEST_URL + "/steer-ready", {
          signal: AbortSignal.timeout(15000),
        });
        assert.equal(ready.status, 204);
        await client.close();
        client = connectClient();
        await client.connect();
        assert.equal(
          (await client.fetchAgent(agentId)).agent.status,
          "running"
        );
        await client.sendAgentMessage(agentId, "steer-end", {
          activeTurnBehavior: "steer",
        });
      }
      for (let i = 0; i < 100; i++) {
        await delay(250);
        const { agent: current } = await client.fetchAgent(agentId);
        assert.equal(current.provider, "codex");
        assert.equal(current.id, agentId);
        for (const p of current.pendingPermissions ?? []) {
          if (decisions.has(p.id)) continue;
          decisions.add(p.id);
          console.log("Approval", p.title);
          await client.respondToPermission(agentId, p.id, {
            behavior: decisions.size === 1 ? "allow" : "deny",
          });
        }
        if (current.status === "running") continue;
        const timeline = await client.fetchAgentTimeline(agentId);
        if (JSON.stringify(timeline).includes(expected)) {
          assert.doesNotMatch(
            JSON.stringify(timeline),
            /turn already attempted|Reconnecting|turn_failed/
          );
          if (text === "seed-test" || text === "tool-test") {
            const file = text === "seed-test" ? "baseline.txt" : "bridged.txt";
            assert.equal(
              readFileSync(join(root, "project", file), "utf8").trim(),
              "parity-413"
            );
            const rows = timeline.entries
              .filter((x) => x.item.type === "tool_call")
              .map(({ provider, item: { name, status, detail } }) => ({
                provider,
                name,
                status,
                detail,
              }));
            if (text === "seed-test") {
              assert.deepEqual(
                rows.map((r) => r.detail.type),
                ["shell", "edit"]
              );
              regularRows = rows;
            } else {
              const edit = rows.findIndex((r) => r.detail.filePath === file);
              assert.ok(edit > 0);
              assert.deepEqual(
                rows.slice(edit - 1, edit + 1),
                JSON.parse(
                  JSON.stringify(regularRows).replaceAll("baseline.txt", file)
                )
              );
              console.log(
                "Native shell command, output, exit status and edit details match regular Codex"
              );
            }
          }
          if (text === "tool-test") {
            assert.equal(decisions.size, 2);
            assert.ok(!existsSync(join(root, "project", "must-stay-absent")));
            assert.doesNotMatch(
              JSON.stringify(timeline),
              /OpenCode\.|"server":"OpenCode"|turn already attempted|Reconnecting/
            );
            assert.equal(current.thinkingOptionId, "low");
            assert.ok(
              timeline.entries.some(
                ({ item }) =>
                  item.type === "todo" &&
                  item.items.some(
                    (t) => t.text === "Check parity" && t.completed
                  )
              ),
              "Missing native task progress"
            );
            assert.ok(JSON.stringify(timeline).includes("tool_call"));
          }
          return;
        }
        if (text === "queue-start") continue;
        if (i > 5) throw Error(JSON.stringify(timeline).slice(-1000));
      }
      throw Error("Turn timeout");
    }
    if (process.env.PASEO_TEST_URL) await turn("seed-test", "seed-907");
    const prefs = await client.invokePluginRpc(
      "codex-auth",
      "settings.credentials.read",
      {}
    );
    const applied = await client.invokePluginRpc(
      "codex-auth",
      "settings.credentials.write",
      {
        revision: prefs.revision,
        values: {
          keyFiles: [{ ...prefs.values.keyFiles[0], harness: "opencode" }],
        },
      }
    );
    assert.equal(applied.status, "saved");
    if (process.env.PASEO_TEST_URL) {
      const { createPicker } = await import("../client/controls.ts");
      const alternate = await client.createAgent({
        provider: "codex",
        cwd: join(root, "project"),
        title: "Inline default",
      });
      assert.equal(alternate.provider, "codex");
      assert.equal((await rpc("state"))[alternate.id], "api");
      assert.equal((await rpc("state"))[agentId], "regular");
      let button;
      const keys = await rpc("key-files");
      assert.equal(keys[0].inline, true);
      const pill = createPicker(
        {
          addComposerPill() {
            return {
              update(value) {
                button = value;
              },
              remove() {},
            };
          },
          subscribe(_, __, receive) {
            receive({ keys, selected: "regular", invalid: false });
            return Object.assign(() => {}, { ready: Promise.resolve() });
          },
          rpc(contract, input) {
            return client.invokePluginRpc("codex-auth", contract.name, input);
          },
        },
        "test",
        agentId,
        {}
      );
      pill.setBusy(false);
      assert.deepEqual(
        button.behavior.items.map((i) => i.id),
        ["regular", "api"]
      );
      const { rename } = await import("node:fs/promises");
      const path = join(home, ".secrets/paseo-codexapi");
      await rename(path, path + ".missing");
      await assert.rejects(button.behavior.items[1].behavior.onPress());
      assert.equal((await rpc("state"))[agentId], "regular");
      await rename(path + ".missing", path);
      await button.behavior.items[1].behavior.onPress();
      pill.stop();
      await client.setAgentOptions(agentId, { plan_mode: true });
      await turn("bridge-test", "from-bridge-482");
      const planTool = (await client.fetchAgentTimeline(agentId)).entries
        .filter(({ item }) => item.type === "tool_call")
        .at(-1).item;
      console.log("Plan tool", planTool.detail);
      assert.match(planTool.detail.command, /probe\.txt/);
      assert.match(planTool.detail.output, /fixture-581/);
      await client.setAgentOptions(agentId, { plan_mode: false });
      await client.setAgentMode(agentId, "auto");
      await client.setAgentThinkingOption(agentId, "low");
      await turn("tool-test", "read-result-89");
      const { DatabaseSync } = await import("node:sqlite");
      const { globSync } = await import("node:fs");
      const [dbPath] = globSync(
        join(dirname(auth), "acp-*", "opencode", "opencode.db")
      );
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const { usd, sessions } = db
        .prepare(
          "SELECT sum(json_extract(data,'$.cost')) AS usd, count(distinct session_id) AS sessions FROM message WHERE json_extract(data,'$.role')='assistant'"
        )
        .get();
      db.close();
      assert.equal(sessions, 1);
      assert.ok(usd > 0);
      const dashboard = (await rpc("spending")).keys[0].cycleUsd;
      assert.ok(
        Math.abs(dashboard - usd) < 1e-8,
        "Resumed cost must count each message once"
      );
      console.log("Dashboard matches two turns of OpenCode message costs");
      const sessionId = () =>
        JSON.parse(
          readFileSync(join(dirname(dbPath), "../continuation.json"), "utf8")
        ).sessionId;
      const beforeSteer = sessionId();
      // Change the installed copy only. The next prompt must use its new
      // launcher without switching credentials or changing the conversation.
      const { appendFile } = await import("node:fs/promises");
      await appendFile(
        join(root, "plugin/server/bridge.mjs"),
        '\nwriteFileSync(join(home,"reloaded"), "yes");\n'
      );
      await client.reloadPlugin("codex-auth");
      assert.equal((await rpc("state"))[agentId], "api");
      await client.setAgentThinkingOption(agentId, "medium");
      await turn("steer-begin", "received-change");
      assert.equal(sessionId(), beforeSteer, "Steering replaced the session");
      assert.equal(
        readFileSync(join(dirname(auth), "reloaded"), "utf8"),
        "yes"
      );
      console.log(
        "New bridge activated on the next prompt in the original session"
      );
      const runningPid = workerPid();
      await client.setAgentMode(agentId, "auto-review");
      await turn("review-test", "review-finished");
      console.log(
        "Steering and native Auto-review returned to the original thread"
      );
      assert.equal(workerPid(), runningPid);
      await client.setAgentThinkingOption(agentId, "low");
      await turn("queue-start", "queue-complete");
      assert.equal(workerPid(), runningPid);
      assert.equal(
        sessionId(),
        beforeSteer,
        "Queued messages replaced the session"
      );
      assert.equal((await client.listAgentQueue(agentId)).items.length, 0);
      const queueRows = (
        await client.fetchAgentTimeline(agentId)
      ).entries.filter((e) => e.item.text?.startsWith("queue-"));
      assert.deepEqual(
        queueRows.map((e) => e.item.text),
        [
          "queue-start",
          "queue-initial",
          "queue-second",
          "queue-third",
          "queue-complete",
        ]
      );
      assert.notEqual(queueRows[1].turnId, queueRows[2].turnId);
      console.log(
        "Same OpenCode PID through native review, effort change and queue drain",
        runningPid
      );
      await turn("steer-tool-start", "steered-tool-answer");
      assert.equal(workerPid(), runningPid);
      assert.equal(sessionId(), beforeSteer);
      assert.equal(
        readFileSync(join(root, "project/steer-count"), "utf8"),
        "once\n"
      );
      console.log(
        "Steering during a command preserved OpenCode PID, session and single execution"
      );
      await rpc("choose", { agentId, mode: "regular" });
      for (let i = 0; i < 40 && existsSync("/proc/" + runningPid); i++)
        await delay(100);
      assert.ok(
        !existsSync("/proc/" + runningPid),
        "OpenCode still running after credential switch"
      );
      await turn("return-test", "back-314");
      console.log("Same Codex agent returned to regular mode");
      const profile = await rpc("enable-profile", { keyId: "default" });
      await delay(2500);
      const legacy = await client.createAgent({
        provider: profile.provider,
        model: "openai/gpt-6.3-astra",
        cwd: join(root, "project"),
        title: "Legacy profile",
      });
      await rpc("keep-key", { agentId: legacy.id });
      assert.equal((await rpc("state"))[legacy.id], "api");
      const changed = await client.switchAgentProvider(legacy.id, {
        provider: "codex",
        model: "gpt-6.3-astra",
        thinkingOptionId: "medium",
        text: "migration-test",
      });
      assert.equal(changed.agent.id, legacy.id);
      for (let i = 0; i < 80; i++) {
        await delay(250);
        if (
          JSON.stringify(await client.fetchAgentTimeline(legacy.id)).includes(
            "from-bridge-482"
          )
        )
          break;
        if (i === 79)
          throw Error("First Codex turn did not retain OpenCode key");
      }
      console.log("Legacy profile kept its key on the first Codex message");
      await client.sendAgentMessage(legacy.id, "cancel-test");
      for (let i = 0; i < 60; i++) {
        await delay(200);
        if (
          JSON.stringify(await client.fetchAgentTimeline(legacy.id)).includes(
            "stream-marker-394"
          )
        )
          break;
        if (i === 59) throw Error("No partial response before completion");
      }
      await client.cancelAgent(legacy.id);
      for (let i = 0; i < 40; i++) {
        await delay(200);
        if ((await client.fetchAgent(legacy.id)).agent.status !== "running")
          break;
        if (i === 39) throw Error("Agent did not stop");
      }
      console.log("Streaming response interrupted from Paseo");
    } else {
      await delay(2500);
      const alternate = await client.createAgent({
        provider: "codex",
        cwd: join(root, "project"),
        title: "Alternate harness check",
        model: "gpt-5.4",
      });
      console.log("Actual provider after default routing", alternate.provider);
      assert.equal(alternate.provider, "codex");
      assert.equal((await rpc("state"))[alternate.id], "api");
      const profile = await rpc("enable-profile", { keyId: "default" });
      console.log("Installed profile", profile.provider);
      assert.equal(profile.provider, "codex-auth-opencode-default");
    }
  }
} finally {
  await client.close();
}
