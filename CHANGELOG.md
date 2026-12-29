# Changelog

All notable changes to the PicoLSP VS Code extension are documented here. This
project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions remain in
the `0.x` series until the maintainer explicitly declares the project ready
for `1.0.0`.

## [Unreleased]

## [0.7.0] - 2026-12-29

- Updated compatibility to PicoLSP server series `0.7` with minimum/baseline
  server `0.7.0` for the server table self-binding and LuaCATS annotation
  completion release; budget and editing protocol versions remain `1`.

## [0.6.1] - 2026-12-26

- Added Phase 13 automatic same-series server bugfix updates: declares
  compatible server series `0.6`, adds `picolsp.serverUpdatePolicy` (`patch`
  default / `bundled` opt-out) and **PicoLSP: Update Server**, discovers latest
  stable `0.6.x` patches via GitHub Releases API with 24h metadata cache,
  verifies `checksums.txt` SHA-256 + extracted binary `version --json`, caches
  active/baseline/one previous verified patch under extension global storage
  with atomic lock/install/fallback, schedules a non-blocking background
  activation check for next-start activation, and reports compatible series,
  policy, source, and resolved version in version info/logs. `picolsp.binaryPath`
  remains the exact highest-precedence override.

## [0.6.0] - 2026-12-26

- Bundles PicoLSP server `0.6.0` and requires server `0.6.0` or newer.
- Added Phase 11 smart Enter and PICO-8-aware indentation for `pico8` and
  `pico8-lua`: `picolsp.smartEnter.enabled` (default true), the
  `picolsp.smartEnter` command and guarded Enter keybinding, matching
  `end`/`until` insertion for standard block openers, clause indentation,
  shorthand `if`/`while` same-indent/no-`end` behavior, atomic undo/cursor
  handling, tightened language-configuration fallback rules, and a local
  classifier fallback with plain-Lua exclusion.
- Advertise the optional `picolsp.editing` capability and use the server's
  `picolsp/enter` helper when negotiated, validating responses and silently
  falling back to the local classifier for older servers, errors, timeouts,
  stale versions, malformed responses, or authoritative pass.
- Added Phase 12 language-scoped polish for server-provided P8SCII `p8-*`
  glyph completion and built-in button/Shift glyph constants: quick
  suggestions enabled by default for `[pico8]`/`[pico8-lua]` code, strings,
  and comments (overridable with language-scoped settings), plus a `p8-*`
  single-word `wordPattern` for alias selection/filtering. No runtime
  extension code, new settings/commands/keybindings, or `contributes.snippets`
  changes were added.

## [0.5.0] - 2026-12-24

- Extracted the extension into the standalone `asimmons91/picolsp-vscode`
  repository. Packaging downloads and checksum-verifies PicoLSP server release
  archives from `asimmons91/picolsp`; integration tests use released test
  server binaries.
- Bundles PicoLSP server 0.5.0.
- Added `picolsp.lint.preset`/`picolsp.lint.options` settings, documented
  built-in quick-fix UI, and contributed language-scoped
  `editor.codeActionsOnSave` defaults enabling `source.fixAll.picolsp`
  (`"explicit"`) for `[pico8]`/`[pico8-lua]` (overridable/disableable with
  language-scoped VS Code settings).
- Added `picolsp.formatter.*` settings bridged to the server's `formatter`
  configuration section with client-side validation and explicit override
  semantics. Updated `formatter.callParentheses` default to `none`.
- Documented and tested standard LSP document/range formatting and VS Code's
  built-in `editor.formatOnSave` support for PicoLSP languages.

## [0.4.0]

- Initial VS Code extension release for PicoLSP 0.4.0.
- Requires VS Code 1.150+ (`engines.vscode: ^1.150.0`) and updated extension
  dev dependencies.
- Adds `pico8` language support for `.p8` text cartridges and explicit
  `pico8-lua` opt-in for standalone PICO-8 Lua files.
- Starts the bundled or user-configured PicoLSP server and bridges `picolsp.*`
  settings to the server's `picolsp` configuration section.
- Adds a status bar budget item, Markdown budget breakdown, logs, version
  info, restart, documentation, and Lua opt-in commands.
- Supports optional custom budget protocol snapshots with standard LSP code
  lens/diagnostics/hover fallback.

[Unreleased]: https://github.com/asimmons91/picolsp-vscode/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.7.0
[0.6.1]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.6.1
[0.6.0]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.6.0
[0.5.0]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.5.0
[0.4.0]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.4.0
