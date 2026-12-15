# Recover local state

Use this if the plugin fails to start after an upgrade or spending fails to load.

## Ground rules

Keep the original files until you have verified a recovery. Never replace live database files. The separate homes directory may contain plaintext credentials and links to your normal Codex history.

## Steps

1. Check the plugin logs to identify which file failed and whether the problem is permissions, disk space or invalid data.

   ```bash
   paseo plugin logs codex-auth
   ```

2. Finish active turns. Disable Codex Auth Switch in Paseo before restoring files. Avoid sending prompts while it is disabled because the normal host credentials can then apply.
3. Locate the affected files on the daemon. This lists names and permissions without reading key contents.

   ```bash
   ls -la "${PASEO_HOME:-$HOME/.paseo}/codex-auth"
   ```

4. Preserve a private backup of the affected database and any matching journal files. For a failed initial import, repair or restore the corresponding JSON from a known good copy. For a damaged database that already completed migration, restore a consistent database backup. Changing the old JSON alone has no effect after migration.
5. Re-enable the plugin in Paseo. Open the spending screen to trigger its import.

## Background

The mode store opens on plugin startup. The ledger opens on demand. Each imports the earlier format in a transaction. An unsuccessful import can retry on the next open. The earlier files remain snapshots of the pre-upgrade state.

## Verify

Check that the plugin is running and that a known conversation shows its expected selection. Compare the budget panel with a known cycle balance before sending any prompts.
