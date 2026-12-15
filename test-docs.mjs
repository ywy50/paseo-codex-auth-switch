import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { DEFAULT_KEY_FILE } from "./shared/settings.ts";

const read = (path) => readFileSync(path, "utf8");
const manifest = JSON.parse(read("paseo-plugin.json"));
const readme = read("README.md");
const overview = read("OVERVIEW.md");
const guides = readdirSync("docs/cookbook").map(
  (name) => "docs/cookbook/" + name
);

test("setup and listing match the manifest and key file defaults", () => {
  assert.match(readme, /^# .*\n\n## Quick start\n/);
  for (const text of [readme, overview]) {
    assert.ok(text.includes(manifest.requirements.paseo.slice(2)));
    assert.ok(text.includes(DEFAULT_KEY_FILE));
  }
  assert.doesNotMatch(
    overview,
    /paseo plugin (add|install)|npm (i|install)\b/i
  );
  for (const path of [manifest.icon, ...manifest.media]) {
    assert.ok(statSync(path).size > 0);
    if (path !== manifest.icon) assert.ok(readme.includes("(" + path + ")"));
  }
});

test("each cookbook guide has a README entry and recovery steps", () => {
  assert.ok(guides.length);
  for (const guide of guides) {
    assert.ok(readme.includes("(" + guide + ")"), guide);
    assert.match(
      read(guide),
      /^## Ground rules$.*^## Steps$.*^## Background$.*^## Verify$/ms
    );
  }
});

test("local documentation links resolve and shell examples parse", () => {
  const pkg = JSON.parse(read("package.json"));
  for (const file of [
    "AGENTS.md",
    "README.md",
    "OVERVIEW.md",
    "CHANGELOG.md",
    "docs/releasing.md",
    "docs/performance.md",
    ...guides,
  ]) {
    const source = read(file);
    for (const [, href] of source.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(href)) continue;
      const [path, anchor] = href.split("#");
      const target = resolve(dirname(file), path);
      assert.ok(statSync(target).isFile(), href);
      if (anchor)
        assert.ok(
          read(target)
            .toLowerCase()
            .includes("# " + anchor.replaceAll("-", " ")),
          href
        );
    }
    for (const [, code] of source.matchAll(/```bash\n([\s\S]*?)```/g)) {
      assert.doesNotMatch(code, /^\s*#/m);
      const check = spawnSync("bash", ["-n", "-c", code]);
      assert.equal(check.status, 0, file + " " + check.stderr);
      for (const [, script] of code.matchAll(/npm run ([\w:-]+)/g))
        assert.ok(pkg.scripts[script], script);
    }
  }
});
