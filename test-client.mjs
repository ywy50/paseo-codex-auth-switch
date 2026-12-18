import { test } from "node:test";
import assert from "node:assert/strict";
import { createPicker, label, options } from "./client/controls.ts";
const keys = [
  { id: "default", name: "Personal" },
  { id: "work", name: "Work" },
];
test("picker maps names to stable choices and locks active turns", () => {
  const data = { selected: "api:work", keys };
  assert.equal(label(data), "Codex: API key · Work");
  assert.deepEqual(
    options(data, false).map((i) => [i.mode, i.disabled]),
    [
      ["regular", false],
      ["api", false],
      ["api:work", true],
    ]
  );
  assert.ok(options(data, true).every((i) => i.disabled));
  assert.equal(label({ ...data, selected: "regular" }), "Codex: ChatGPT login");
  assert.equal(label({ ...data, keys: [] }), "Codex: API key unavailable");
  assert.equal(
    label({ selected: "api", keys: [{ id: "default", name: "API key" }] }),
    "Codex: API key"
  );
});

function mountPicker(rpc) {
  const subscriptions = [];
  let button,
    removed = 0;
  const client = {
    addComposerPill(input) {
      assert.deepEqual(
        [input.id, input.workspaceId, input.agentId],
        ["authentication", "ws", "agent"]
      );
      button = input.button;
      return {
        update: (patch) => Object.assign(button, patch),
        remove: () => removed++,
      };
    },
    subscribe(contract, input, receive, { onClosed }) {
      assert.equal(contract.name, "codex-auth.picker");
      assert.deepEqual(input, { agentId: "agent", menuUpdates: true });
      const entry = { receive, onClosed, released: false };
      subscriptions.push(entry);
      return Object.assign(
        () => {
          entry.released = true;
        },
        { ready: Promise.resolve() }
      );
    },
    rpc,
  };
  const pill = createPicker(client, "ws", "agent", {
    checked: "CircleCheck",
    unchecked: "Circle",
  });
  pill.setBusy(false);
  return { pill, button, subscriptions, removed: () => removed };
}

test("Paseo menu preserves the reference icons, order, active choice, busy guard and error retry", async () => {
  const calls = [];
  const { pill, button, subscriptions } = mountPicker(
    async (contract, input) => {
      calls.push([contract.name, input]);
      if (calls.length === 1) throw new Error("Could not resume");
    }
  );
  const send = subscriptions[0].receive;
  assert.ok(button.disabled);
  send({ selected: "regular", keys, invalid: false });
  assert.equal(button.icon, "KeyRound");
  assert.equal(button.behavior.kind, "menu");
  assert.deepEqual(
    button.behavior.items.map((i) => [i.id, i.title, i.icon, i.disabled]),
    [
      ["regular", "Use ChatGPT login", "CircleCheck", true],
      ["api", "Use API key: Personal", "Circle", false],
      ["key-work", "Use API key: Work", "Circle", false],
    ]
  );
  const chooseWork = button.behavior.items[2].behavior.onPress;
  pill.setBusy(true);
  assert.ok(button.behavior.items.every((i) => i.disabled));
  await chooseWork();
  assert.equal(calls.length, 0);
  pill.setBusy(false);
  const attempt = button.behavior.items[2].behavior.onPress();
  assert.equal(button.label, "Switching…");
  assert.ok(button.behavior.items.every((i) => i.disabled));
  await assert.rejects(attempt, /Could not resume/);
  assert.equal(button.title, "Could not resume");
  assert.equal(button.label, "Auth: retry");
  assert.ok(button.behavior.items.every((i) => !i.disabled));
  await button.behavior.items[2].behavior.onPress();
  assert.deepEqual(calls[1], [
    "codex-auth.choose",
    { agentId: "agent", mode: "api:work" },
  ]);
  send({
    selected: "api:work",
    keys: [keys[1]],
    single: false,
    invalid: false,
  });
  assert.equal(button.label, "Codex: API key · Work");
  assert.equal(button.behavior.items.length, 3);
  assert.equal(button.behavior.items[2].icon, "CircleCheck");
  send({ selected: "api:work", keys: [], invalid: true });
  assert.equal(button.label, "Codex: API key unavailable");
  assert.deepEqual(
    button.behavior.items.map((i) => i.id),
    ["regular", "settings"]
  );
  assert.equal(button.behavior.items[1].disabled, true);
  pill.stop();
});

test("reconnect ignores stale events and releases the final subscription once", () => {
  const { pill, button, subscriptions, removed } = mountPicker();
  subscriptions[0].onClosed();
  assert.equal(button.label, "Codex: reconnect");
  button.behavior.onPress();
  assert.ok(subscriptions[0].released);
  subscriptions[1].receive({ selected: "regular", keys, invalid: false });
  subscriptions[0].receive({ selected: "api", keys, invalid: false });
  subscriptions[0].onClosed();
  assert.equal(button.label, "Codex: ChatGPT login");
  pill.stop();
  pill.stop();
  assert.equal(removed(), 1);
  assert.ok(subscriptions[1].released);
});

test("OpenCode keys switch the current Codex agent directly", async () => {
  const { pill, button, subscriptions } = mountPicker(
    async (contract, input) => {
      assert.equal(contract.name, "codex-auth.choose");
      assert.deepEqual(input, { agentId: "agent", mode: "api:work" });
    }
  );
  subscriptions[0].receive({
    selected: "regular",
    keys: [{ id: "work", name: "Work", harness: "opencode", inline: true }],
    invalid: false,
  });
  assert.deepEqual(
    button.behavior.items.map((i) => i.id),
    ["regular", "key-work"]
  );
  await button.behavior.items[1].behavior.onPress();
  subscriptions[0].receive({
    selected: "api:work",
    keys: [],
    single: true,
    invalid: false,
  });
  assert.match(button.label, /API key · Work · OpenCode/);
  pill.stop();
});

test("OpenCode forwards the current image and keeps history separate from the request", async () => {
  const { prompt } = await import("./server/opencode.mjs");
  const image = {
    type: "input_image",
    image_url: "data:image/png;base64,aW1hZ2U=",
  };
  const blocks = prompt([
    {
      type: "message",
      role: "user",
      content: [image, { type: "input_text", text: "before" }],
    },
    {
      type: "custom_tool_call_output",
      call_id: "image-call",
      output: [image, { type: "input_text", text: "tool context" }],
    },
    { type: "reasoning", encrypted_content: "private" },
    {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: "previous reply" }],
    },
    {
      type: "message",
      role: "user",
      content: [image, { type: "input_text", text: "current" }],
    },
  ]);
  assert.match(blocks[0].text, /previous reply/);
  assert.match(blocks[0].text, /tool context/);
  assert.doesNotMatch(blocks[0].text, /private|aW1hZ2U=|current/);
  assert.deepEqual(blocks.slice(1), [
    { type: "image", mimeType: "image/png", data: "aW1hZ2U=" },
    { type: "text", text: "current" },
  ]);
});

test("Plan overrides full access and default never grants unattended command execution", async () => {
  const { permissions } = await import("./server/opencode.mjs");
  assert.equal(
    permissions({ plan: true, sandbox: "dangerFullAccess" })["*"],
    "deny"
  );
  assert.equal(permissions({ sandbox: "readOnly" })["*"], "deny");
  assert.equal(permissions({ sandbox: "workspaceWrite" })["*"], "ask");
  assert.equal(permissions({})["*"], "ask");
});

test("OpenCode maps plan and speed without granting automatic approval for auto-review", async () => {
  const { openCodeControls, serviceTier } = await import(
    "./shared/composer.ts"
  );
  assert.deepEqual(openCodeControls("auto-review", {}), {
    modeId: "build",
    providerOptions: { auto_accept: false },
  });
  assert.equal(
    openCodeControls("full-access", { plan_mode: true }).providerOptions
      .auto_accept,
    false
  );
  assert.equal(openCodeControls("auto", { plan_mode: true }).modeId, "plan");
  assert.equal(serviceTier("fast"), "priority");
  assert.equal(serviceTier("flex"), "flex");
  assert.equal(serviceTier(undefined), "default");
});
