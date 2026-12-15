Switch an idle Codex conversation between the host's ChatGPT login and named OpenAI API keys from the composer. Each conversation remembers its choice.

Paseo reopens the selected agent with an isolated Codex home for API access. The normal login stays in place. Both homes share conversation files.

Use Paseo 0.21.0 or newer on a Unix daemon with Codex signed in to ChatGPT. Set key file paths in Codex API keys. The default is ~/.secrets/paseo-codexapi.

The daemon reads local keys and writes private plaintext credentials and configuration under its codex-auth directory. Codex uses the selected credentials for requests. A crash can leave copies on disk. Budget totals exclude unreported costs and may need manual updates.
