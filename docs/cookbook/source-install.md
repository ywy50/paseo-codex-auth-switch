# Diagnose a clean installation failure

Use this when installation from GitHub, the registry or a release archive fails even though the development checkout loads. One known error is **Could not resolve type dependency "@getpaseo/client"**.

## Ground rules

Keep the working daemon running. Leave its settings, credentials and managed plugin directories alone. Installing npm dependencies inside a failed installation masks the packaging bug. A maintainer must correct the source and test a clean export.

## Steps

### If you are installing the plugin

Read the configured source, status and error before retrying.

```bash
paseo plugin ls codex-auth
```

If the ID is configured, read the build error and the path of the importing file. Remove sensitive information before sharing logs.

```bash
paseo plugin logs codex-auth
```

- **No entry** — retry with a verified, corrected release.
- **Running** — keep the existing installation. Check the [picker](switching.md) if it is missing.
- **Failed, local directory** — restore the corrected files at the listed path. Wait for active turns to finish and follow [local reload and verification](switching.md).
- **Failed, managed Git or registry source** — use Paseo’s update controls when the corrected revision is available. A pinned version may need a new reference or registry approval. Keep the installation and settings until the corrected version is available.

### If you maintain the plugin

1. Identify the import in the failing file, including imports used only for types. Use the plugin SDK on the correct side of the client/server boundary. Derive agent and timeline types from the hook or handler context.
2. Run the checks below in the development checkout. The release tests check imports separately for the client, server and shared modules.

```bash
npm run typecheck
npm test
```

3. Commit the correction, then follow [the clean installation check](../releasing.md#clean-installation-check) for that commit. Keep the passing SHA with the release evidence. If a broken version was already published, cut a new patch version and submit the corrected revision for review.

## Background

Paseo compiles this plugin directly from Git. The archive contains no `node_modules` and the manifest declares no dependency installation step. Paseo checks imports before stripping TypeScript types. A type that resolves on a developer machine can therefore block every fresh installation.

The Vertex AI plugin hit this failure in `server/apply.ts` before its 0.1.1 fix. Codex Auth Switch repeated it in `server/monitor.ts`. The Codex monitor now derives its types from `PluginHookContext["paseo"]` in `@getpaseo/plugin/server`. Adding `@getpaseo/client` to development dependencies alone cannot fix the shipped artifact.

## Verify

A successful clean check prints the tested SHA and reports `codex-auth` running on the isolated daemon. Confirm the SHA matches the release commit. After updating a user installation, confirm **running** on the intended host and open the picker in an idle Codex session. No model request is needed to verify installation.
