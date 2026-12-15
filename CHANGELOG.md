# Changelog

## [Unreleased]

### Added

- Switch an idle Codex conversation between the normal ChatGPT login and named OpenAI API keys.
- Keep API credentials in separate agent homes while sharing session paths.
- Configure key files, optional monthly budgets, cycle resets and manual spending corrections.
- Document setup, troubleshooting, removal and release checks with reproducible UI previews.

### Changed

- Mount the login picker only for visible Codex tabs. Push changes to connected views and refresh spending at rollover.
- Import existing selections and spending into indexed SQLite databases on first use. Keep the old JSON files as pre-upgrade snapshots.
- Reuse unchanged home links and configuration, reread keys on launch and stop retaining completed turns.
- Keep the settings screen usable while editing an incomplete billing time.
- Refresh only affected budget rows during active use, send smaller login labels to visible tabs and batch large history imports. Existing settings, menus and databases stay compatible.
