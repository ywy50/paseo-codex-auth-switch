# Changelog

## [Unreleased]

## [0.1.1] - 2026-12-16

### Changed

- Budget corrections reuse verified dashboard totals when the cycle and database are unchanged.
- A new isolated release check switches an idle Codex agent to a synthetic API key and back, verifies picker events and checks corrections and rollover without sending a prompt.

### Fixed

- Use the same Paseo composer menu as Claude Auth Switch, including the key icon, chevron, selection checks, disabled choices, switching status and retry action. Share one registration across panes showing the same conversation.
- Restore the calendar and clock on one row for monthly resets on web and desktop. Native apps keep the day and time fields.
- Prevent the spend input from overlapping the allowance on narrow screens. Match Save styling to validation and host conflicts.

## [0.1.0] - 2026-12-15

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
- Update priced turns without rescanning normal history, refresh only the corrected or reset key and reuse repeated session totals. The performance review includes CPU and memory measurements.
- Reduce memory use during large imports and reuse monthly schedules across keys.
- Test a clean Git archive on a disposable Paseo daemon before tagging and in both CI workflows. Document recovery for failed source installations.

### Fixed

- Respect the time of manual corrections and resets when the host clock moves backwards.
- Prevent reconnects from replacing a newer key selection's spending baseline.
- Keep spending queries separate across hosts. Refresh clean forms after remote changes, protect unsaved edits and skip malformed stored drafts.
- Reject duplicate release sections and invalid release dates.
- Fix installation from Git or an extracted release on hosts without development dependencies.
