import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseNotes } from "./tools/release.mjs";
const pkg = { version: "1.1.0" };
const lock = { version: "1.1.0", packages: { "": { version: "1.1.0" } } };
const changelog =
  "# Changelog\n\n## [Unreleased]\n\nFuture work.\n\n## [1.1.0] - 2026-11-13\n\n### Added\n\n- Configurable key file.\n\n## [1.0.0] - 2026-11-09\n\nOlder notes.\n";
test("release notes contain only the tagged version section", () => {
  assert.equal(
    releaseNotes("v1.1.0", pkg, lock, changelog),
    "### Added\n\n- Configurable key file.\n"
  );
});
test("release rejects mismatched versions, non-release tags, and missing or empty notes", () => {
  assert.throws(
    () => releaseNotes("v1.2.0", pkg, lock, changelog),
    /must match/
  );
  assert.throws(
    () =>
      releaseNotes(
        "v1.1.0",
        pkg,
        { ...lock, packages: { "": { version: "1.0.0" } } },
        changelog
      ),
    /must match/
  );
  assert.throws(
    () => releaseNotes("v1.1.0-rc.1", pkg, lock, changelog),
    /stable/
  );
  assert.throws(
    () => releaseNotes("v1.1.0", pkg, lock, "## [Unreleased]\n"),
    /nonempty/
  );
  assert.throws(
    () =>
      releaseNotes(
        "v1.1.0",
        pkg,
        lock,
        "## [1.1.0] - 2026-11-13\n\n## [1.0.0] - earlier\nold"
      ),
    /nonempty/
  );
});
test("a heading alone cannot be published as release notes", () => {
  assert.throws(
    () => releaseNotes("v1.1.0", pkg, lock, "## [1.1.0] - 2026-12-01"),
    /nonempty/
  );
});

test("release sections require a real date and can only appear once", () => {
  for (const date of ["later", "2026-02-29", "2026-01-01 draft", ""]) {
    assert.throws(
      () =>
        releaseNotes(
          "v1.1.0",
          pkg,
          lock,
          changelog.replace("2026-11-13", date)
        ),
      /date/
    );
  }
  assert.throws(
    () => releaseNotes("v1.1.0", pkg, lock, changelog + changelog),
    /Duplicate/
  );
});

test("source installs only import host libraries, including type-only imports", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { preProcessFile } = await import("typescript");
  const shared = new Set(["@getpaseo/plugin", "zod"]);
  const server = new Set([...shared, "@getpaseo/plugin/server"]);
  const client = new Set([
    ...shared,
    "@getpaseo/plugin/client",
    "@getpaseo/plugin/client/ui",
    "@tanstack/react-query",
    "react",
    "react-native",
  ]);
  const files = ["index.server.ts", "index.client.tsx"];
  for (const dir of ["server", "shared", "client"]) {
    for (const name of readdirSync(dir, { recursive: true })) {
      if (/\.tsx?$/.test(name)) files.push(dir + "/" + name);
    }
  }
  for (const file of files) {
    const allowed = file.startsWith("shared/")
      ? shared
      : file.startsWith("server/") || file === "index.server.ts"
        ? server
        : client;
    const source = readFileSync(file, "utf8");
    for (const { fileName } of preProcessFile(source, true, true)
      .importedFiles) {
      if (fileName.startsWith(".")) continue;
      if (allowed === server && fileName.startsWith("node:")) continue;
      assert.ok(allowed.has(fileName), file + " imports " + fileName);
    }
  }
});

test("both workflows install the clean archive before publication", async () => {
  const { readFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const read = (path) => readFileSync(path, "utf8");
  const minimum = JSON.parse(
    read("paseo-plugin.json")
  ).requirements.paseo.slice(2);
  const check = spawnSync("bash", ["-n", "tools/check-install.sh"]);
  assert.equal(check.status, 0, check.stderr?.toString());
  for (const name of ["checks", "release"]) {
    const workflow = read(".github/workflows/" + name + ".yml");
    const [verify, publish] = workflow.split("\n  publish:");
    assert.ok(verify.includes("@getpaseo/cli@" + minimum), name);
    assert.match(
      verify,
      /npm run typecheck[\s\S]*npm test[\s\S]*bash tools\/check-install\.sh/
    );
    if (name === "release") assert.match(publish, /needs: verify/);
  }
});
