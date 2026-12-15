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

On both client and daemon use Paseo 0.21.0 or newer. Open a saved workspace session using the built-in Codex provider. A draft, a different provider or a custom provider ID will not show the picker.

If switching failed, [check the selected key](credentials.md). Retry from the composer. If the previous choice was restored but the agent did not reopen, reload that agent in Paseo.

## Background

The picker tracks workspace agents. The server rejects concurrent changes and busy agents. A failed agent reload rolls the saved selection back. It does not send a prompt to test recovery.

## Verify

The idle conversation should show its selected login above the composer. Reopen it and confirm the selection persisted. A second conversation should retain its own choice.
