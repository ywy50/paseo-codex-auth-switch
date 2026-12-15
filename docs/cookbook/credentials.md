# Check credentials

Use this when a key is unavailable, a request fails after switching or the default mode uses an unexpected login.

## Ground rules

Work on the daemon machine as the daemon user. Keep key contents out of chat, screenshots and logs. Check the host's Codex home and provider before sending a request.

## Steps

Check the normal login from a shell using the daemon's usual Codex environment.

```bash
codex login status
```

If the host is signed out and should use ChatGPT, start the interactive sign-in.

```bash
codex login
```

Changing the normal login can affect other sessions. If the host intentionally uses a different default, the ChatGPT menu label will be misleading.

For API mode, open **Codex API keys → Edit**. Confirm the path is on this host. For the default path, check readability and a single nonempty line without printing the key. A nonzero exit means the check failed.

```bash
test -f "$HOME/.secrets/paseo-codexapi" && test -r "$HOME/.secrets/paseo-codexapi" && awk 'NF {n++} END {exit n != 1}' "$HOME/.secrets/paseo-codexapi"
```

Correct the existing entry and save it. If the entry was deleted, select an available key. To pick up a rotated file, switch away and back while idle.

## Background

The plugin rereads the file at launch. It cannot check billing, model availability or the validity of a key. A custom endpoint can receive the credential. Confirm the intended destination before testing.

## Verify

Check the picker after reopening. Only an actual model request confirms access, and an API request may incur charges. If reload fails, follow [Recover a session](switching.md).
