# Changelog

## [Unreleased]

## [0.2.0] - 2026-12-18

### Changed

- Keep one OpenCode process per open Codex session between prompts, including queued messages. Stop it when the provider closes or the login changes.

- Switch between Codex and OpenCode keys from the authentication picker in the same Codex thread. OpenCode streams replies and tool activity, reports estimated costs, and routes permission requests to Paseo. Build routes commands and edits through native Codex tools and supports Codex Auto-review. Older OpenCode API profiles can retain their key during the one-time return to Codex.

### Added

- Added an isolated, synthetic-only Codex → OpenCode → Codex test (`node tools/check-bridge.mjs`). It exercises the key picker without changing the running daemon.

- Choose Codex, OpenCode, Pi or Oh My Pi under Edit. New Codex requests use the default key’s harness.
- Choose one default key in the card header for new Codex chats on this host, including agents created through Paseo by Claude. Existing sessions retain their choices.

### Fixed

- Keep the monthly reset date and time on one row in the 320-pixel web settings view.

- Keep the OpenCode session and its tool history when a follow-up arrives while the model is still responding.

- Preserve tool results when steering mid-command. Show filenames and output on Plan reads. Omit old tool images from transcript text so encoded screenshots no longer inflate requests.

- Count only the increase in OpenCode's cumulative cost when resuming a session.

- Allow follow-ups within a running turn, replay interrupted streams, and refresh the bridge after plugin upgrades. Render task updates in Paseo’s task list.

- Preserve the selected credential home at Codex launch when a later plugin changes the environment. Reject conflicting launch wrappers.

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
