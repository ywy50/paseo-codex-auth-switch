# Paseo Codex Auth Switch

## Quick start

Use Paseo 0.21.0 or newer, the built-in Codex provider and a Unix daemon host with symlinks. Enable **Settings → Plugins → Enable plugins**. From the checkout or [extracted release directory](README.md#release-archives) on the daemon host, check the normal login, install the plugin and confirm it shows **running**.

```bash
codex login status
paseo plugin install "$PWD"
paseo plugin ls codex-auth
```

Keep that directory in place. Paseo loads the source from it and supplies the runtime libraries. If Codex already uses ChatGPT, create or open the default key file with owner-only access.

```bash
mkdir -p ~/.secrets
touch ~/.secrets/paseo-codexapi
chmod 600 ~/.secrets/paseo-codexapi
nano ~/.secrets/paseo-codexapi
```

Save one OpenAI API key on a single line in a regular file. Check the configured provider and endpoint before using a real key. In an idle **Codex** conversation, open **Codex: ChatGPT login** above the composer and choose **Use API key**. Choose **Use ChatGPT login** to restore that session's normal launch environment.

The picker shows the **selected mode**. It cannot tell which account Codex actually uses. If the normal login is missing or uses an API key, see [Check credentials](docs/cookbook/credentials.md) first.

## Interface previews

The composer menu switches one saved conversation at a time. Paseo can shorten the pill label. Open the key menu to see the full name and the check beside the selected login.

![Codex picker with Work selected and ChatGPT and Personal available](assets/picker.png)

Open **Codex API keys** in the sidebar or **Settings → Plugins → Codex Auth Switch** to edit a key. If the sidebar item is hidden, enable it under **Settings → Sidebar**.

![Editing a key file, monthly budget and rollover schedule](assets/settings.png)

The budget panel shows local estimates for each named key.

![Two named keys with sample spending and budget figures](assets/spending.png)

These previews render the plugin's menu and settings with a simulated Paseo host and fictional amounts. They contain no real credentials or conversation history.

## Runbooks

| Symptom or task | Guide |
| --- | --- |
| Git or archive installation fails, a type dependency is missing, or the plugin ID is taken | [Diagnose a clean installation failure](docs/cookbook/source-install.md) |
| The picker is missing, switching fails, the harness changes or ZeroSub overrides the selected login | [Restore the picker and recover a session](docs/cookbook/switching.md) |
| OpenCode stops, reports a turn was already attempted or uses old tool rows | [Refresh the bridge and verify a new turn](docs/cookbook/switching.md#opencode-fails-to-start-or-stops-during-a-turn) |
| The host uses the wrong login, a key was removed or a request fails | [Check credentials](docs/cookbook/credentials.md) |
| Costs are missing or the remaining allowance looks wrong | [Reconcile spending](docs/cookbook/spending.md) |
| Saved selections or spending fail to load | [Recover local state](docs/cookbook/storage.md) |
| You want to uninstall or clean up leftover credentials | [Remove the plugin cleanly](docs/cookbook/removal.md) |

## How it works

Use Paseo 0.21.0 or newer on the daemon and clients, a Unix daemon host with symlinks, and the built-in `codex` provider with standard local session storage. This plugin adapts Paseo Claude Auth Switch to Codex. It switches between the host's normal login and API keys. It does not manage multiple ChatGPT accounts.

Each agent remembers its own selection. Switching checks the agent is idle, saves its choice and reloads that agent. It sends no prompt. Choose a model separately in Paseo. A failed reload restores the saved choice. A subsequent model request can still fail if the key lacks access.

### Configure API key files

Choose **Edit → Harness → OpenCode** and save. In an idle built-in Codex chat select **Use API key: Work · OpenCode** in the key pill. To return, select **Use ChatGPT login** there. The picker reloads the same Codex thread without sending a message. The model menu stays on Codex. If you already switched to a separate **OpenCode API** provider in an older build, follow the [one-time return steps](docs/cookbook/switching.md#return-from-an-older-opencode-api-profile).

The adapter needs `node` and `opencode acp --pure` on the daemon PATH, plus Codex. Tested with Node 24, OpenCode 1.18.35, Codex 0.178.0 and Paseo 0.21.5 on Linux. Codex keeps the thread and connects to a per-agent loopback endpoint using a random local token. OpenCode reads the selected key and sends the conversation context, current prompt, embedded images and tool results to OpenAI. Supported model names, efforts and service tiers depend on the API account. Fast requests priority processing and may cost more.

OpenCode saves its session and tool history under `acp-*` in the agent home. The first prompt starts OpenCode. It stays alive between turns for as long as Paseo keeps the wrapped Codex process open. There is no separate idle timer or polling loop. Closing the provider or switching credentials stops it. Changes to launch settings such as model, speed, tool catalog or permissions can replace it. The next process resumes the saved session when the Codex history matches. If the history diverges or loading fails, the adapter rebuilds context from the Codex transcript. That fallback uses placeholders for prior images and lacks OpenCode's internal tool state.

In Build, the bridge exposes the functions and custom tools that Codex offers for that request. Codex executes the calls with its own sandbox and approval flow. Paseo receives the usual shell output, patches and task updates. Plan and read-only sessions keep OpenCode’s restricted read tools. OpenCode needs a working loopback MCP connection to use Codex tools.

A follow-up during a turn can trigger another model request. The bridge distinguishes new input from a retry and replays a matching stream without running tools again. Codex sends independent reviewer, delegated thread and compaction requests through the bridge directly to OpenAI with the same selected key. Their costs may be missing from OpenCode’s estimate. Pi and Oh My Pi still use Paseo provider handoff and require their respective CLIs.

Use **Default for new chats** beside **Edit**, then **Save changes**. This applies to new Codex agents on this host, including those Claude creates through Paseo. Selecting a key clears the previous default. Turn the switch off and save to return new chats to host-managed login. Existing conversations keep their selection. A missing default key blocks the new API launch.

Choose **Add API key**, enter a unique name and an absolute or `~/` path on the daemon host, then **Save changes**. Keep at least one entry. Select **Use API key: Work** to use a key named Work. A remote phone or computer only needs access to Paseo.

Renaming or reordering preserves the entry ID. Editing its path or replacing its file takes effect at the next launch. Removing an entry leaves its file in place and blocks affected sessions from reopening in that mode. Select another key or ChatGPT to recover.

### API spending and monthly budgets

Set a USD allowance, reset day, local time and time zone per key. On desktop and web, **Next monthly budget reset** shows the next occurrence. Pick a date to set the recurring day of the month and use the adjacent clock for local time. Native apps show separate day and 24-hour time fields. A short month uses its last day when necessary. **Reset cycle spend now** keeps earlier history and the next scheduled rollover. Unused allowance expires.

Paseo may report tokens without dollar costs. The plugin only adds reported USD amounts and manual corrections. It cannot see other hosts, query OpenAI billing or enforce spending caps. Entries sharing a key or organization have separate ledgers. [Reconcile spending](docs/cookbook/spending.md) before relying on a balance.

### Credentials and state

Untouched sessions keep their original environment. ChatGPT mode restores that environment. API mode uses a separate `CODEX_HOME` per agent. The plugin copies the host's configuration, selects file credentials and shares the session directories, session index, skills, prompts and instructions through symlinks. The SQLite directory is shared. Codex sends prompts and tool results to its configured provider. A custom endpoint may receive the selected credential. Forced logins and nonstandard history paths can change the result. Check the destination before using a real key.

The daemon keeps the following files under `$PASEO_HOME/codex-auth`, normally `~/.paseo/codex-auth`.

| Path | Contents |
| --- | --- |
| `modes.sqlite` | Agent IDs and saved choices |
| `spending.sqlite` | Local usage, budget corrections and cycle history |
| `homes/` | Per-agent directories with copied configuration, links and a temporary plaintext `auth.json` |

On upgrade, each database imports its matching JSON file once, on first use. Original files remain unchanged. Older builds read only the original JSON, so a downgrade will miss newer selections and spending. See [Recover local state](docs/cookbook/storage.md) before restoring a backup.

For direct Codex API access, the credential copy has mode 0600. For the OpenCode bridge, this file contains a random local token and OpenCode reads the selected key from its original file. The plugin tries to remove it on agent close or return to normal login. Crashes can leave copies. Protect these directories and backups. The normal Codex login file stays untouched. Settings hold names, paths and budgets. The picker receives IDs and names. Settings and spending screens also receive file paths and budget data. The plugin never returns the key contents to the picker. Only use trusted hosts, clients and projects.

## Development

Use Node.js 24. Paseo supplies the runtime SDK. To run the checks locally, install the locked development dependencies.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
```

Before tagging, [test the committed source without development dependencies](docs/releasing.md#clean-installation-check). This runs a separate daemon on a private socket and checks the extracted Git archive.

```bash
npm run check:install
```

To exercise both switch directions on an idle disposable Codex agent, use this extended installation check with Codex on PATH. It uses a synthetic key, verifies the picker and budget updates and sends no prompt.

```bash
PASEO_TEST_SWITCH=1 npm run check:install
```

With Codex on PATH, check API login detection, file permissions and shared session paths using a temporary home and a synthetic key. This sends no prompt.

```bash
npm run test:codex
```

After editing an installed checkout, typecheck before reloading it and confirm the status is running.

```bash
npm run typecheck
paseo plugin reload codex-auth
paseo plugin ls codex-auth
```

Measure a synthetic 50,000-turn history without opening your own data. The [performance review](docs/performance.md) includes the baseline comparison and memory measurements.

```bash
npm run bench
npm run bench:active
```

### Recreate the previews

Install the matching Chromium build once for Playwright.

```bash
npx playwright install chromium
```

Render the listing images and exercise menu switching, editing, budget corrections and compact layouts with demo data.

```bash
npm run screenshots
```

Inspect `assets/` and `dist/preview/spending-compact.png`. A preview cannot verify a live model request.

## Release archives

For v0.2.0, download the source archive and its SHA-256 checksum from GitHub Releases. In the download directory, verify the archive and extract it before following the quick start. Keep the extracted folder in a permanent location on the daemon host.

```bash
sha256sum -c paseo-codex-auth-switch-v0.2.0.tar.gz.sha256 &&
tar -xzf paseo-codex-auth-switch-v0.2.0.tar.gz &&
cd paseo-codex-auth-switch-v0.2.0
```

## Releasing

The [release procedure](docs/releasing.md) covers version tags, archive verification and registry submission. See the [changelog](CHANGELOG.md) for changes.

## Layout

| Location | Responsibility |
| --- | --- |
| `index.client.tsx`, `client/` | Session menu, sidebar and settings |
| `index.server.ts`, `server/` | Launch hook, selection rollback, isolated homes and spending |
| `shared/` | RPC contracts, settings validation and billing cycles |
| `tools/`, `test*.mjs` | Browser previews, release checks and tests |
| [Overview](OVERVIEW.md), [maintainer notes](AGENTS.md) | Listing copy and maintenance rules |
