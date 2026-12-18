# Cutting a release

## Prepare the version

Use Node.js 24. Use the version in package.json. Choose patch for fixes, minor for compatible features and major for breaking settings or session changes. To increment the patch and both lockfile versions without tagging, run this from the checkout.

```bash
npm version patch --no-git-tag-version
```

Move the relevant **Unreleased** entries in [CHANGELOG.md](../CHANGELOG.md) into a dated heading such as `## [0.1.0] - 2026-12-15` using the actual release date. Keep **Unreleased**. The dated section becomes the release notes.

For the first public release, review the repository history for private information before changing visibility. Update the README quick start with the Git install command pinned to the release tag. Keep the local checkout instructions as an alternative. Update the archive filenames in the README for each release.

Review the Paseo minimum in the manifest, README and overview. Refresh and inspect [the previews](../README.md#recreate-the-previews) after UI changes. Check both the app and daemon before claiming live switching support.

### Compare the interface with Claude Auth Switch

Check both the plugin code and the rendered controls. Compare the native composer button, menu rows, selected and disabled states, switching, retry and duplicate panes. Verify the wallet shortcut and the plugin settings entry open the same cards. Compare a new key and an existing key, including the reset calendar and clock, time zone search, validation, save, discard, removal, tracking details, spending correction and reset confirmation. Keep Codex labels and cost warnings.

Run the preview checks at desktop and narrow widths. Inspect the listing images and `dist/preview/new-key.png` and `dist/preview/edit-compact.png`. The preview simulates Paseo. Check the registered menu in a disposable host or the app browser test harness before publishing UI changes. Keep live conversations untouched.

## Validate the candidate

Run the CI checks, then exercise the local Codex app server and validate the notes before publishing.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run test:codex
node tools/release.mjs "v$(node -p 'require("./package.json").version')" dist/release-notes.md
```

Review the notes and commit the candidate before testing the artifact.

## Clean installation check

**Do not tag or submit a commit that fails this check.** Use Bash, Git, tar, Node.js 24 and the Paseo CLI. Run from the checkout root. The check typechecks the checkout and installs a clean Git archive of `HEAD` into a fresh temporary home. It uses a private Unix socket with relay disabled, verifies the plugin status and local database, then stops only its own test process.

```bash
npm run check:install
```

If the CLI on PATH points to the desktop launcher or a different version, use the same CLI as CI in a separate directory. Its dependencies stay outside the test archive.

```bash
cli_dir=$(mktemp -d) &&
npm install --prefix "$cli_dir" --ignore-scripts --no-save --no-audit --no-fund @getpaseo/cli@0.21.0 &&
PASEO_CLI="$cli_dir/node_modules/.bin/paseo" npm run check:install
```

When Codex is installed, run the extended check before release. It creates one idle agent in the isolated instance, verifies the picker subscription, switches to a synthetic key and back, checks credential cleanup and exercises corrections and rollover. It sends no prompt and cannot verify a real account or billing.

```bash
PASEO_TEST_SWITCH=1 npm run check:install
```

With OpenCode installed and its startup dependencies available, also test the default harness. The disposable agent must remain on Codex with the selected OpenCode key.

```bash
PASEO_TEST_SWITCH=1 PASEO_TEST_OPENCODE=1 npm run check:install
```

Record the SHA printed by the check. Require `codex-auth` to reach `running` without errors. A working development checkout can mask unresolved type imports. If installation fails, follow [the source installation runbook](cookbook/source-install.md), commit the fix and retest. Both Checks and the read-only Release job repeat this installation on the checked-out commit.

## Tag the verified commit

Push the tested release commit to main through the normal review process. Wait for Checks to pass unless the owner has approved the manual procedure below. Fetch the published commit and confirm its SHA matches the reviewed checkout before creating an annotated tag.

```bash
git fetch origin
git log -1 origin/main
```

Tag only when the checkout matches the reviewed main commit. The version comes from the package.

```bash
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" &&
version=$(node -p 'require("./package.json").version') &&
git tag -a "v$version" origin/main -m "Codex Auth Switch $version" &&
git push origin "v$version"
```

For an automated release, check the tag-triggered workflow.

```bash
gh run list --workflow release.yml
```

The read-only job checks main ancestry, package and lockfile versions, release notes, typechecking, tests and a clean installation. The publish job archives the tagged source, writes SHA-256 checksums and publishes a GitHub release. Provenance attestation runs only for public repositories. There is no npm publication.

## Manual release when Actions is unavailable

If the owner approves manual publication, run the same checks locally, including the clean installation check on the exact commit. Verify main and the annotated tag point to that SHA. Keep the repository visibility unchanged. Do not run a competing automated release for the same tag.

Build the source and checksum from the tagged commit using the same archive prefix and gzip options as the release workflow.

```bash
set -o pipefail
tag="v$(node -p 'require("./package.json").version')" &&
commit=$(git rev-parse "$tag^{commit}") &&
test "$commit" = "$(git rev-parse HEAD)" &&
test "$commit" = "$(git rev-parse origin/main)" &&
node tools/release.mjs "$tag" dist/release-notes.md &&
package="paseo-codex-auth-switch-$tag" &&
(git archive --format=tar --prefix="$package/" "$commit" | gzip -n > "dist/$package.tar.gz") &&
(cd dist && sha256sum "$package.tar.gz" > "$package.tar.gz.sha256")
```

Create a draft GitHub release for the existing tag. Use the generated notes, explain that local verification replaced Actions and attach both files. Download the draft assets and verify the checksum, archive contents and clean installation before publishing. A manual release has no Actions provenance attestation.

## Verify the archive

From the reviewed checkout, resolve the annotated tag to its commit and download both release assets into a fresh directory. Keep this shell open for the steps below.

```bash
set -o pipefail
tag="v$(node -p 'require("./package.json").version')" &&
commit=$(git rev-parse "$tag^{commit}") &&
repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner) &&
archive=$(mktemp -d) &&
gh release download "$tag" --repo "$repo" --dir "$archive" --pattern '*.tar.gz*' &&
cd "$archive" &&
printf '%s %s\n' "$tag" "$commit"
```

For a release built by Actions from a public repository, verify the workflow provenance.

```bash
gh attestation verify "paseo-codex-auth-switch-$tag.tar.gz" --repo "$repo" --source-ref "refs/tags/$tag" --source-digest "$commit"
```

Verify the checksum before extracting the source.

```bash
sha256sum -c paseo-codex-auth-switch-v*.tar.gz.sha256 &&
tar -xzf paseo-codex-auth-switch-v*.tar.gz
```

Use a shell targeting an isolated test daemon with plugins enabled. Check the target before installing the extracted directory. Paseo supplies runtime dependencies. Verify that the installed ID is `codex-auth`, its status is `running` and the plugin reports ready.

```bash
paseo plugin install "$PWD"/paseo-codex-auth-switch-v*/
paseo plugin ls codex-auth
paseo plugin logs codex-auth
```

Retry transient failures. Fix source failures on main with a new patch version. Never move a tag used for a published release or registry review.

## Registry submission

Keep distribution private until the owner approves publication. The [Paseo publishing guide](https://paseo.sh/docs/plugins/publishing.md) requires a public source for registry review. This project uses GitHub. It does not publish to npm.

After verifying the public archive, open [Submit a plugin](https://github.com/getpaseo/plugins/issues/new?template=submit-plugin.yml) from the [live issue chooser](https://github.com/getpaseo/plugins/issues/new/choose). Use the current form so GitHub applies the **submission** label.

1. Title the first issue **Codex Auth Switch**. For a later Git update, identify the existing listing and new version.
2. Append `/tree/` and the release tag to the public repository URL. Put that tagged URL in **Source**. Give the full commit SHA in the issue body. Use the commit that the annotated tag resolves to.
3. Select **Providers** first and **Utils** for the budget tools. Include **Sidebar** for the key management screen.
4. Summarize per-session switching, credential storage, provider access and the limits of cost tracking. Link the release and English interface images from the reviewed commit. Report the checks that passed and identify simulated previews.
5. Confirm the bot opens a review PR for the intended commit. Follow [Paseo's review policy](https://github.com/getpaseo/plugins/blob/main/REVIEW.md). Reply on the review PR when asked for changes. Submit each new Git release for review and link any superseded submission.

Keep installation commands out of [OVERVIEW.md](../OVERVIEW.md). After approval, confirm the published listing and its pinned revision before adding the registry install command to the README.

## Standalone bridge integration test

Run `npm run typecheck` then `node tools/check-bridge.mjs` from the working tree on Linux with Paseo, Codex, Node and OpenCode installed. The test copies the OpenCode model cache and installed plugin dependencies from `~/.cache/opencode` and `~/.config/opencode` to a disposable home. It uses synthetic credentials, a private daemon socket and loopback Responses endpoints. It does not replace the clean Git archive check.

The test checks that OpenCode stays alive across prompts, queued messages and steering during a tool call, then exits on a credential switch. It compares shell and edit rows against regular Codex, disconnects and reconnects the client during a turn, verifies steering and checks that a bridge revision takes effect after plugin reload. It exercises native task progress, Auto-review with a synthetic reviewer response, picker switching in both directions, default routing, Plan, effort and speed, permission approval and denial, cost observation, migration of an older profile, streaming and interruption. Its endpoint override rejects real keys. Do not infer account billing or subscription eligibility from the synthetic run.
