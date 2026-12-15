# Paseo Codex Auth Switch

## Quick start

From this checkout on the daemon machine, install the local plugin and open the default key file with private permissions.

```bash
paseo plugin install "$PWD"
mkdir -p ~/.secrets
touch ~/.secrets/paseo-codexapi
chmod 600 ~/.secrets/paseo-codexapi
nano ~/.secrets/paseo-codexapi
```

Save one OpenAI API key on a single line. In an idle Codex conversation, open **Codex: ChatGPT login** above the composer and choose **Use API key**. Pick **Use ChatGPT login** to return to the daemon's normal Codex credentials. This assumes Codex is already signed in with ChatGPT on the host.

## Named keys and budgets

Open **Codex API keys** in the sidebar. Add names and paths on the daemon machine, then save. Renaming a key preserves its selection. Removing a selected key blocks reopening until you choose another login. Switching reloads only that agent and sends no message. A failed reload restores the saved choice. An invalid key may only fail on the next request.

The budget panel records any USD costs Paseo supplies. Codex often reports tokens alone. Enter cycle spend manually when needed and check OpenAI billing for actual charges. Budgets do not enforce limits.

## How sign-in works

Requires Paseo 0.21.0 or newer, plugins enabled, and a Unix host with the standard OpenAI Codex provider and file-based session history. Adapted from Paseo Claude Auth Switch.

The launch hook keeps the default Codex home for ChatGPT. API sessions use a separate directory per agent under `$PASEO_HOME/codex-auth/homes` (default `~/.paseo/codex-auth/homes`). Symlinks share session files, skills, prompts and instructions. The SQLite directory is shared. The plugin copies config.toml at launch and sets the credential store to file. Custom providers, forced ChatGPT login and nonstandard history paths may interfere.

The private home contains a plaintext API credential in mode 0600. The plugin removes it on agent close or return to normal login. Crashes can leave copies, including config files, on disk. Protect that directory and its backups. Use only trusted hosts, projects and clients. Settings contain paths and labels. The picker receives key IDs and labels. Switching never edits the normal auth.json.

## Development

Install dependencies and run the type and unit checks.

```bash
npm ci
npm run typecheck
npm test
```

Run the local app-server smoke test with a synthetic key and temporary home. It sends no prompt.

```bash
npm run test:codex
```
