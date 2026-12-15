#!/usr/bin/env bash
# Exercise the committed Git artifact outside the checkout and its node_modules.
set -euo pipefail
cli=${PASEO_CLI:-paseo}
if ! command -v "$cli" >/dev/null; then
  echo "Set PASEO_CLI to the Paseo CLI executable." >&2
  exit 1
fi
if [[ "$cli" == */* && "$cli" != /* ]]; then cli="$PWD/$cli"; fi
if [[ -n "$(git status --porcelain -- server shared client index.client.tsx index.server.ts paseo-plugin.json)" ]]; then
  echo "Commit plugin source changes first. The archive contains only HEAD." >&2
  exit 1
fi
sha=$(git rev-parse HEAD)
if [[ -n "$(git ls-tree -r --name-only "$sha" | grep -E "(^|/)node_modules/" || true)" ]]; then
  echo "The committed plugin must exclude node_modules." >&2
  exit 1
fi
root=$(mktemp -d "${TMPDIR:-/tmp}/codex-auth.XXXXXXXX")
root=$(cd "$root" && pwd -P)
home="$root/home"
socket="$root/plugin.sock"
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" || true
  fi
  rm -rf -- "$root"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
mkdir -m 700 "$home" "$home/.paseo" "$root/plugin"
printf '%s\n' '{"pluginsEnabled":true}' > "$home/.paseo/config.json"
git archive --format=tar "$sha" | tar -xf - -C "$root/plugin"
test ! -e "$root/plugin/node_modules"
echo "Testing Git archive $sha without node_modules"

# No inherited daemon endpoint, account credentials or relay. Every plugin
# command targets the new socket. The trap owns only this foreground process.
switch_script="$PWD/tools/check-switch.mjs"
if [[ "${PASEO_TEST_SWITCH:-}" == 1 ]]; then
  mkdir -m 700 "$root/project" "$home/.secrets" "$home/.codex"
  printf "%s\n" sk-test-only > "$home/.secrets/paseo-codexapi"
  printf "%s\n" "check_for_update_on_startup = false" > "$home/.codex/config.toml"
fi
cd "$root"
isolated=(env -i "PATH=$PATH" "HOME=$home" "TMPDIR=$root"
  "PASEO_HOME=$home/.paseo" "PASEO_LISTEN=$socket" PASEO_RELAY_ENABLED=false "$cli")
"${isolated[@]}" --version
"${isolated[@]}" daemon run --home "$home/.paseo" >daemon.log 2>&1 &
pid=$!
plugin() {
  "${isolated[@]}" --host "$socket" plugin "$@"
}
for ((i=0; i<60; i++)); do
  if [[ -S "$socket" ]] && plugin ls > /dev/null 2>&1; then
    plugin install "$root/plugin"
    plugin ls codex-auth --json | node -e '
      const entries = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      if (!entries.some(p => p.id === "codex-auth" && p.status === "running" && !p.error))
        throw Error("Expected codex-auth to be running without errors.");
    '
    test -s "$home/.paseo/codex-auth/modes.sqlite"
    echo "codex-auth is running on the isolated daemon."
    if [[ "${PASEO_TEST_SWITCH:-}" == 1 ]]; then
      env -i "PATH=$PATH" "HOME=$home" "PASEO_HOME=$home/.paseo" "PASEO_LISTEN=$socket" node "$switch_script"
    fi
    exit 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
echo "Isolated Paseo did not become ready." >&2
tail -10 daemon.log >&2
exit 1
