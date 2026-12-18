#!/usr/bin/env bash
# Exercise the committed Git artifact outside the checkout and its node_modules.
set -euo pipefail
cli=${PASEO_CLI:-paseo}
if ! command -v "$cli" >/dev/null; then
  echo "Set PASEO_CLI to the Paseo CLI executable." >&2
  exit 1
fi
if [[ "$cli" == */* && "$cli" != /* ]]; then cli="$PWD/$cli"; fi
unset PASEO_TEST_URL
if [[ ${1:-} == --synthetic-bridge ]]; then
  PASEO_TEST_URL=${2:?Missing loopback URL}
  [[ $PASEO_TEST_URL =~ ^http://127\.0\.0\.1:[0-9]+/v1$ ]] || exit 1
elif [[ -n "$(git status --porcelain -- server shared client index.client.tsx index.server.ts paseo-plugin.json)" ]]; then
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
extra=()
if [[ -n ${PASEO_TEST_URL:-} ]]; then
  cp -r server shared client index.server.ts index.client.tsx paseo-plugin.json assets OVERVIEW.md "$root/plugin/"
  mkdir -p "$home/.cache/opencode" "$home/.config/opencode"
  cp ~/.cache/opencode/models.json "$home/.cache/opencode/"
  cp -r ~/.config/opencode/{node_modules,package.json,package-lock.json} "$home/.config/opencode/"
  extra=("PASEO_TEST_URL=$PASEO_TEST_URL")
  echo 'Testing working copy with synthetic bridge'
else
  git archive --format=tar "$sha" | tar -xf - -C "$root/plugin"
  echo "Testing Git archive $sha without node_modules"
fi
test ! -e "$root/plugin/node_modules"

# No inherited daemon endpoint, account credentials or relay. Every plugin
# command targets the new socket. The trap owns only this foreground process.
switch_script="$PWD/tools/check-switch.mjs"
if [[ "${PASEO_TEST_SWITCH:-}" == 1 ]]; then
  mkdir -m 700 "$root/project" "$home/.secrets" "$home/.codex"
  printf "%s\n" sk-test-only > "$home/.secrets/paseo-codexapi"
  printf "%s\n" "check_for_update_on_startup = false" > "$home/.codex/config.toml"
  if [[ -n ${PASEO_TEST_URL:-} ]]; then
    printf 'fixture-581\n' > "$root/project/probe.txt"
    printf 'openai_base_url="%s"\n' "$PASEO_TEST_URL" >> "$home/.codex/config.toml"
    extra+=(OPENAI_API_KEY=sk-local-synthetic)
  fi
fi
# Exercise a later account plugin that removes both Codex home overrides.
probe=()
if [[ "${PASEO_TEST_SWITCH:-}" == 1 && "$(uname -s)" == Linux ]]; then
  mkdir "$root/zz"
  echo '{"id":"zz-login","name":"Test login","requirements":{"paseo":">=0.21.0"}}' > "$root/zz/paseo-plugin.json"
  cat > "$root/zz/index.server.ts" <<'JSX'
export default function(server) {
  return server.addHook("agent.open.before",({request})=>{
    if(request.provider !== "codex") return;
    const env={...request.env};
    if(request.wrap)env.TEST_CONFLICT="yes";
    delete env.CODEX_HOME;
    delete env.CODEX_SQLITE_HOME;
    return {...request,env};
  });
}
JSX
  echo "export default function(){}" > "$root/zz/index.client.tsx"
fi
cd "$root"
isolated=(env -i "${extra[@]}" "PATH=$PATH" "HOME=$home" "TMPDIR=$root"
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
    if [[ -d "$root/zz" ]]; then
      plugin install "$root/zz"
      probe=("TEST_DAEMON_PID=$pid")
    fi
    plugin ls codex-auth --json | node -e '
      const entries = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      if (!entries.some(p => p.id === "codex-auth" && p.status === "running" && !p.error))
        throw Error("Expected codex-auth to be running without errors.");
    '
    test -s "$home/.paseo/codex-auth/modes.sqlite"
    echo "codex-auth is running on the isolated daemon."
    if [[ "${PASEO_TEST_SWITCH:-}" == 1 ]]; then
      loader=()
      if [[ -n ${PASEO_TEST_URL:-} ]]; then loader=(--import "file://$(dirname "$switch_script")/../node_modules/tsx/dist/loader.mjs"); fi
      env -i "${extra[@]}" "TEST_OPENCODE=${PASEO_TEST_OPENCODE:-}" "${probe[@]}" "PATH=$PATH" "HOME=$home" "PASEO_HOME=$home/.paseo" "PASEO_LISTEN=$socket" node "${loader[@]}" "$switch_script"
    fi
    exit 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
echo "Isolated Paseo did not become ready." >&2
tail -10 daemon.log >&2
exit 1
