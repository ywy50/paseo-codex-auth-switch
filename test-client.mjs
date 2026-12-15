import { test } from "node:test";
import assert from "node:assert/strict";
import { label, options } from "./client/controls.ts";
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
