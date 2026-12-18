# Restore the picker and recover a session

Use this when the menu is missing, disabled or shows **Codex: reconnect**. Press that label to retry the subscription.

## Ground rules

Choose the correct Paseo host. Wait for initialization or a running turn to finish. Leave the daemon running.

## Steps

Check that the plugin is running on the selected daemon.

```bash
paseo plugin ls codex-auth
```

If disabled, enable plugins in host settings and enable Codex Auth Switch. If loading failed, inspect its local logs.

```bash
paseo plugin logs codex-auth
```

If the error mentions an unresolved import, follow [Diagnose a clean installation failure](source-install.md). A failed install can leave `codex-auth` configured. If another install says the ID is taken, check **Source** and **Status** in the listing above. A running entry needs no second install. For a failed local installation, restore the corrected source at the same path. If the log mentions the type dependency `@getpaseo/client`, use the corrected release. Avoid removing the plugin just to retry, since removal deletes Paseo settings.

After active turns finish, reload the corrected local plugin and check its status. A change to a launch hook can cause an agent to reopen before its next prompt. The daemon can stay running.

```bash
paseo plugin reload codex-auth
paseo plugin ls codex-auth
```

For a managed Git installation, update through Paseo. Leave the managed directory untouched.

On both client and daemon use Paseo 0.21.0 or newer. Open a saved workspace session using the built-in Codex provider. A draft, a different provider or a custom provider ID will not show the picker.

If the pill shows **Auth: retry**, the switch failed. Review the error and [check the selected key](credentials.md). Retry from the composer. If the previous choice was restored but the agent did not reopen, reload that agent in Paseo.

## Background

### Return from an older OpenCode API profile

If this tab uses the **OpenCode API** provider from an earlier build, confirm the key's saved harness is OpenCode. Press **Keep key for Codex**. When **Key ready · Select Codex** appears, select the built-in Codex provider and model once. Send your next real message in that tab. Paseo performs its normal context handoff and the plugin uses the saved key on that first Codex turn. After that use only the key pill. A chat already on Codex skips this step.

### OpenCode fails to start or stops during a turn

Check `node --version`, `codex --version` and `opencode acp --help` on the daemon host. Confirm the installation includes `server/bridge.mjs`, `server/native.mjs` and `server/opencode.mjs`. Reload the updated plugin with `paseo plugin reload codex-auth`. The bridge revision in the launch environment lets Paseo reopen the session on the next idle prompt. An active turn keeps its current process.

While the chat is idle, OpenCode stays in memory under the same bridge. If it exits, the next prompt starts it again and loads matching history. The bridge never resends a failed prompt on its own. Check the result of any unfinished tool before repeating the request.

In Build, check a new shell action for the command and exit status. Previous tool rows remain in history. If the old “turn already attempted” error returns, reload that idle agent in Paseo and confirm its key selection. A relay reconnect and a Codex stream retry are separate events. Check the timeline before manually resending any command.


If the picker shows an API key but you see a ChatGPT limit, check for a second account plugin. ZeroSub can remove or replace both Codex home variables after the picker runs. API mode now restores those paths with a launch wrapper just before Codex starts. A second incompatible wrapper blocks launch. The key stays in the private file. A check mark records the requested mode and cannot confirm billing.


The picker tracks workspace agents. The server rejects concurrent changes and busy agents. A failed agent reload rolls the saved selection back. It does not send a prompt to test recovery.

## Verify

In an idle conversation, open the key pill above the composer. Look for a check beside the selected login and empty circles beside the alternatives. During a turn all rows are disabled. After a failed switch the previous choice is available for retry. Reopen it and confirm the selection persisted. A second conversation should retain its own choice.
