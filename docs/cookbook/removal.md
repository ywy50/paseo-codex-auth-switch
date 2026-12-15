# Remove the plugin cleanly

## Ground rules

Finish active turns first. The isolated homes contain links to real session files. Never follow those links when cleaning up. Keep the original Codex home and key files intact.

## Steps

Switch API sessions back to **Use ChatGPT login** and close them. Record any settings you need. Remove the plugin and its Paseo settings from the target daemon.

```bash
paseo plugin remove codex-auth
```

Check the plugin state directory for leftover credential and configuration copies. This lists paths only and does not follow symlinks.

```bash
homes="${PASEO_HOME:-$HOME/.paseo}/codex-auth/homes"
if test -d "$homes"; then find -P "$homes" -type f \( -name 'auth.json*' -o -name 'config.toml*' \) -print; fi
```

Once no agent uses these homes, remove any unwanted copies inside the reviewed directories with a file manager. Keep the ledger if you need the spending history. Review backups separately.

## Background

Paseo removes its settings. The separate `codex-auth` directory can retain selections, spending and configuration. A crash can leave a plaintext API key copy. Removing a local plugin leaves its source checkout in place.

## Verify

Check the installed list for absence of the plugin and verify that the normal login still works. Repeat the file check if you cleaned up copies.

```bash
paseo plugin ls
codex login status
```
