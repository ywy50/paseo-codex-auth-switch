# Cutting a release

## Prepare the version

Use Node.js 24. The first planned version is 0.1.0. For later releases choose patch for fixes, minor for compatible features and major for breaking settings or session changes. To increment the patch and both lockfile versions without tagging, run this from the checkout.

```bash
npm version patch --no-git-tag-version
```

Move the relevant **Unreleased** entries in [CHANGELOG.md](../CHANGELOG.md) into a dated heading such as `## [0.1.0] - 2026-12-15` using the actual release date. Keep **Unreleased**. The dated section becomes the release notes.

Review the Paseo minimum in the manifest, README and overview. Refresh and inspect [the previews](../README.md#recreate-the-previews) after UI changes. Check both the app and daemon before claiming live switching support.

## Verify and tag

Run the CI checks, then exercise the local Codex app server and validate the notes before publishing.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run test:codex
node tools/release.mjs "v$(node -p 'require("./package.json").version')" dist/release-notes.md
```

Review the notes. Commit and push the release changes to main through the normal review process. Wait for Checks to pass. Fetch the published commit and confirm its SHA matches the reviewed checkout before creating an annotated tag.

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

Check the tag-triggered workflow.

```bash
gh run list --workflow release.yml
```

The read-only job checks main ancestry, package and lockfile versions, release notes, typechecking and tests. The publish job archives the tagged source, writes SHA-256 checksums and publishes a GitHub release. Provenance attestation runs only for public repositories. There is no npm publication.

## Verify the archive

Download one release's archive and checksum into an empty directory. Verify the checksum before extracting the source.

```bash
sha256sum -c paseo-codex-auth-switch-v*.tar.gz.sha256 &&
tar -xzf paseo-codex-auth-switch-v*.tar.gz
```

Install the extracted directory on a test daemon. Paseo supplies runtime dependencies.

```bash
paseo plugin install "$PWD"/paseo-codex-auth-switch-v*/
paseo plugin ls codex-auth
```

Retry transient failures. Fix source failures on main with a new patch version. Never move a tag used for a published release or registry review.

## Registry submission

Keep distribution private until the owner decides otherwise. If the repository becomes public, verify the release and use [Paseo's live issue chooser](https://github.com/getpaseo/plugins/issues/new/choose). Follow its current submission or update form. Provide the tag, full commit SHA and change summary. Keep installation commands out of [OVERVIEW.md](../OVERVIEW.md).
