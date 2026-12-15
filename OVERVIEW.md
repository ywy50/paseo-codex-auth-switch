Switch an existing Paseo Codex conversation between the host's ChatGPT login and named OpenAI API keys. Each conversation remembers its choice.

## How it works

Wait for the current turn to finish. Open the picker above the composer and choose a login. Paseo reloads that agent without sending a message. API mode uses a separate Codex home linked to the normal session files. ChatGPT mode returns to the usual launch environment.

## Setup

Use Paseo 0.21.0 or newer on the daemon and clients. The Unix daemon host needs symlinks, the built-in Codex provider, standard local history and an existing ChatGPT login. Verify that the normal Codex configuration points to your intended provider.

## Settings

Open Codex API keys in the sidebar. Each entry needs a unique name and a daemon-local path to a file containing one API key. The default path is `~/.secrets/paseo-codexapi`. Renaming preserves the selection. Removing a selected entry requires choosing another login. Each key can have a monthly USD allowance and reset schedule.

## Data and permissions

The daemon reads the selected key, copies Codex configuration and writes a private plaintext credential file for the agent. Codex sends prompts and tool results to its configured provider. A custom endpoint may receive the selected credential. Check the destination before using a real key. The picker receives key names and IDs. Settings and spending screens also receive file paths and budget data. The plugin reads turn IDs, timestamps and reported usage to track spending. The daemon stores session choices and recorded spending locally. Web clients can keep unsaved settings in session storage. Agent close or switching back normally removes the credential copy. Crashes and backups may retain it.

## Limits

The menu shows the selected mode. It cannot verify account identity or key validity. A custom provider or forced login can interfere. The plugin does not switch between multiple ChatGPT accounts. Unreported USD costs and usage elsewhere are missing from budget estimates. Check OpenAI billing for actual charges.
