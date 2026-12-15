# Codex Auth Switch maintainer notes

## Purpose

Keep the built-in Codex agent and its conversation. Switch only the selected agent's launch credentials. Never overwrite the normal Codex login, log secrets or put live credentials in fixtures.

## Workflow

- Run `npm run typecheck` and `npm test` as in Checks. Cover changes to hooks, settings, spending and the picker with tests. Preserve existing settings and stable key IDs. Migrate incompatible schemas explicitly.
- Run `npm run test:codex` after changing home setup or upgrading Codex. Keep it isolated and free of model requests.
- Use React Native and theme colors. Keep browser-specific behavior in `client/web.ts`. After UI changes run `npm run screenshots`, inspect the listing images and compact preview, and include updated assets.
- Typecheck before installing or reloading. Use `paseo plugin reload codex-auth` for a local installation. Leave the daemon running.
- Record user-visible changes under **Unreleased** in [the changelog](CHANGELOG.md). Add new failure modes to the [README](README.md) runbook table and `docs/cookbook/` with Ground rules, Steps, Background and Verify.
- Follow [the release guide](docs/releasing.md). Keep the listing overview free of installation commands. Do not move published tags.

## Clean installation is a release requirement

- Before tagging, run `npm run check:install` on the committed candidate. Record the passing SHA. Both Checks and Release verification must install a clean Git export before publication. The working checkout, a reload and a passing typecheck cannot establish that a new installation works.
- Paseo resolves type-only imports too. Vertex AI before 0.1.1 and Codex Auth Switch before 52da167 both failed on `@getpaseo/client`. Derive types from `PluginHookContext["paseo"]` or `PluginHandlerContext["paseo"]` through the server SDK. Keep shared code independent of server and UI modules.
- When changing the minimum host version, check the SDK import lists in `test-release.mjs` against Paseo's compiler and update the pinned test CLI in both workflows. Follow [the installation runbook](docs/cookbook/source-install.md). Never add a build step just to hide a missing type import.

## Verification boundaries

The app-server test checks synthetic API login detection and shared file paths. Browser previews use simulated host data. Neither establishes live account billing, a complete round trip through a paid conversation or native mobile behavior.
