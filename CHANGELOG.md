# Changelog

All notable changes to the PicoLSP VS Code extension are documented here. This
project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions remain in
the `0.x` series until the maintainer explicitly declares the project ready
for `1.0.0`.

## [Unreleased]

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

[Unreleased]: https://github.com/asimmons91/picolsp-vscode/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.5.0
[0.4.0]: https://github.com/asimmons91/picolsp-vscode/releases/tag/v0.4.0
