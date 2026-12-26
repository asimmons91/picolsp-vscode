# PicoLSP for VS Code

A thin VS Code extension for the PicoLSP language server. It contributes
PICO-8 language support, starts the verified compatible server patch, bundled
baseline, or overridden server over stdio, bridges settings to the server's
`picolsp` configuration section, and shows budget feedback in a status bar
item and Markdown breakdown.

## Requirements

- VS Code **1.150+** (`engines.vscode: ^1.150.0`, pinned
  `vscode-languageclient` 12)
- One of the platform-specific VSIXs, or a custom `picolsp.binaryPath`;
  compatible `0.6.x` patch updates are downloaded/verified at runtime by
  default (network access required for updates; the bundled baseline works
  offline)
- Supported bundled targets: `linux-x64`, `linux-arm64`, `darwin-x64`,
  `darwin-arm64`, `win32-x64`, `win32-arm64`. Unsupported platforms require
  `picolsp.binaryPath`.

## Installation

Install a platform-specific VSIX from the
[GitHub Releases](https://github.com/asimmons91/picolsp-vscode/releases)
(or build one locally; see [Packaging](#packaging-and-verification)), then
reload VS Code. The extension activates on `pico8`/`pico8-lua` language files,
and on workspaces containing any `.p8` file or `.picolsp.json`.

## Language modes and `.lua` opt-in

- `.p8` text cartridges use language ID **`pico8`** and get a minimal
  self-authored TextMate grammar plus PicoLSP semantic tokens.
- Standalone PICO-8 `.lua` uses **`pico8-lua`**. Use `files.associations` in
  settings, or run **Pico-8: Enable for this Lua File** with a `.lua` editor
  active. `pico8-lua` buffers start the client even without workspace markers.
- Plain `lua` buffers attach only when `picolsp.files.attachToLua` is true
  (default) and the window contains Pico-8 markers (`.p8` or
  `.picolsp.json`). The server remains inert for unrelated `.lua` files;
  other Lua tooling is unaffected. Included `.lua` files are analyzed in
  their parent cart context. Use `picolsp.files.standaloneLuaGlobs` for
  configured standalone files.

`language-configuration.json` provides line comments (`--` and `//` are
highlighted by the grammar; comment toggling uses Lua `--` line comments and
`--[[ ... ]]` blocks), brackets, auto-closing pairs, surrounding pairs, and
indentation rules.

## Binary resolution

1. Non-empty `picolsp.binaryPath` (validated executable and version-checked at
   startup; exact user override).
2. When `picolsp.serverUpdatePolicy = "patch"` (default), the highest verified
   cached compatible `0.6.x` server patch under extension global storage
   (`servers/<version>/picolsp[.exe]`).
3. Bundled `bin/<target>/picolsp[.exe]` inside the extension installation
   directory matching `process.platform`/`process.arch`.
4. Otherwise a clear error notification with install instructions.

The extension declares compatible server series `0.6` (minimum `0.6.0`,
baseline `0.6.0`). With the default `"patch"` policy it checks the public
GitHub Releases API once per activation when cached metadata is older than 24
hours, selects the latest stable `0.6.x` patch `>= 0.6.0`, and downloads it
asynchronously in the background without blocking startup; newly downloaded
patches activate on the next extension/LSP start or restart. `0.7.0`/`1.0.0`
feature/major server releases are not selected and require a new extension
release. Set `picolsp.serverUpdatePolicy = "bundled"` to disable runtime
checks/downloads and always use the bundled baseline. **PicoLSP: Update Server**
resolves, verifies, installs, and restarts clients on the latest compatible
patch immediately; it refuses when `picolsp.binaryPath` is set or the policy
is `"bundled"`.

Runtime downloads use HTTPS release assets, verify `checksums.txt` SHA-256,
extract with path-containment checks using Node built-ins (no external
`tar`/`unzip` dependency), validate the extracted binary's `version --json`
(selected version, schema v1, PICO-8 `0.2.7`, compatible budget protocol)
before atomic installation, retain the active/baseline/one previous verified
patch, and fall back to verified cache or bundled baseline on offline/API
failures. No auth token is stored. The extension package itself is not
self-updated.

A bundled or user-provided server that initializes with an old version still
keeps standard LSP features running; custom budget features are disabled with
a clear version message (see [Version compatibility](#version-compatibility)).

## Settings

Server settings are `scope: "resource"` and map to the server's `picolsp`
configuration section; extension-only client settings (`picolsp.binaryPath`,
`picolsp.serverUpdatePolicy`, `picolsp.files.attachToLua`,
`picolsp.smartEnter.enabled`, `picolsp.trace.server`) are `scope: "window"`.
`.picolsp.json` remains the
repo-shared configuration read by the server and is not duplicated in the
settings UI.

| Key | Type | Default | Notes |
|---|---|---|---|
| `picolsp.binaryPath` | string | `""` | Extension-only; exact override path replacing cached/bundled server. |
| `picolsp.serverUpdatePolicy` | patch/bundled | `patch` | Extension-only; verify/download latest compatible `0.6.x` patch in background, or `bundled` to disable runtime checks/downloads. |
| `picolsp.files.standaloneLuaGlobs` | string[] | `[]` | Server setting. |
| `picolsp.files.attachToLua` | boolean | `true` | Extension-only; attach plain Lua in Pico-8 project windows. |
| `picolsp.smartEnter.enabled` | boolean | `true` | Extension-only; enable PICO-8 smart Enter for `pico8`/`pico8-lua`. |
| `picolsp.workspace.exclude` | string[] | `[]` | Server setting. |
| `picolsp.metaFiles` | string[] | `[]` | Server setting. |
| `picolsp.budget.warningThreshold` | integer 1–100 | `90` | Server setting. |
| `picolsp.budget.warnings` | boolean | `true` | Server setting. |
| `picolsp.budget.codeLens` | boolean | `true` | Server setting. |
| `picolsp.diagnostics.severities` | object | `{}` | Server setting. |
| `picolsp.inlayHints.types` | boolean | `true` | Server setting. |
| `picolsp.inlayHints.parameterNames` | boolean | `true` | Server setting. |
| `picolsp.formatter.columnWidth` | integer 0–1000 | `80` | Server setting; `0` disables width-driven wrapping. |
| `picolsp.formatter.lineEndings` | preserve/unix/windows | `preserve` | Server setting. |
| `picolsp.formatter.quoteStyle` | autoPreferDouble/autoPreferSingle/forceDouble/forceSingle | `autoPreferDouble` | Server setting. |
| `picolsp.formatter.callParentheses` | always/noSingleString/noSingleTable/none/input | `none` | Server setting; default token-minimizing. |
| `picolsp.formatter.spaceAfterFunctionNames` | never/definitions/calls/always | `never` | Server setting. |
| `picolsp.formatter.blockNewlineGaps` | never/preserve | `never` | Server setting. |
| `picolsp.formatter.collapseSimpleStatement` | never/input/functionOnly/conditionalOnly/always | `never` | Server setting. |
| `picolsp.formatter.sortRequires` | boolean | `false` | Server setting. |
| `picolsp.lint.preset` | off/recommended/strict | `recommended` | Server setting; lint preset. |
| `picolsp.lint.options` | object | `{}` | Server setting; per-rule lint options keyed by rule code. |
| `picolsp.experimental.budgetNotifications` | boolean | `true` | Custom budget protocol toggle; false omits the client capability and uses standard LSP only. |
| `picolsp.trace.server` | off/messages/verbose | `off` | Standard language-client tracing in the `PicoLSP` output channel. |

`picolsp.binaryPath`, `picolsp.serverUpdatePolicy`,
`picolsp.files.attachToLua`, `picolsp.smartEnter.enabled`, and
`picolsp.trace.server` are extension-only and are never sent to the server.
Settings are pulled by the server through
`workspace/configuration`; the extension returns only explicitly configured
server settings (leaving unset keys to `.picolsp.json` under the server's
defaults < file < editor-settings precedence) and excludes extension-only
keys.

## Linting, quick fixes, and save-time auto-fix

Lint diagnostics use the language client's standard LSP diagnostics and
built-in Quick Fix UI (lightbulb / `Ctrl+.` / **Quick Fix...**). With the
default `picolsp.lint.preset = "recommended"`, suggested fixes and
suppressions for lint diagnostics appear alongside type/syntax quick fixes;
see the
[linting spec](https://github.com/asimmons91/picolsp/blob/main/docs/specs/linting.md)
for the rule catalog and `source.fixAll.picolsp` auto-fix set.

The extension contributes language-scoped `editor.codeActionsOnSave` defaults
enabling `"source.fixAll.picolsp": "explicit"` for `[pico8]` and
`[pico8-lua]`, so safe lint auto-fixes run on explicit save without extra
configuration. `editor.formatOnSave` remains opt-in; enable it alongside the
default to format after fixes:

```json
{
  "[pico8]": { "editor.formatOnSave": true },
  "[pico8-lua]": { "editor.formatOnSave": true }
}
```

Because the contributed default is language-scoped, override or disable it in
a `[pico8]`/`[pico8-lua]` block (language-scoped settings take precedence
over generic `editor.codeActionsOnSave` values for the same key), for
example:

```json
{
  "[pico8]": { "editor.codeActionsOnSave": { "source.fixAll.picolsp": "never" } },
  "[pico8-lua]": { "editor.codeActionsOnSave": { "source.fixAll.picolsp": "never" } }
}
```

The generic `"source.fixAll"` filter is also accepted. No extension-owned
save listener or custom lint command is added; save participant ordering is
handled by VS Code and covered by the extension-host smoke test.

## Formatting and format on save

Formatting uses the language client's standard LSP document/range formatting
providers for `pico8`, `pico8-lua`, and attached `lua` documents; no
extension-owned formatting command or save listener is added. Use VS Code's
built-in **Format Document** / **Format Selection** commands. The default
`picolsp.formatter.callParentheses = "none"` omits single string/table call
parentheses to save tokens; unary sign/numeric-literal adjacency is preserved
for PICO-8 sign folding.

Format on save uses VS Code's built-in `editor.formatOnSave` setting (off by
default in VS Code). Enable it globally, per workspace, or for PicoLSP
languages:

```json
{
  "[pico8]": { "editor.formatOnSave": true },
  "[pico8-lua]": { "editor.formatOnSave": true }
}
```

Formatting errors follow VS Code's standard format-on-save error behavior.
The `picolsp.formatter.*` settings above map to the server's `formatter`
configuration section; only explicitly configured values override
`.picolsp.json` under the server's defaults < file < editor-settings
precedence. Changes apply through normal configuration refresh without
restarting the language server.

## Smart Enter and PICO-8 indentation

With `picolsp.smartEnter.enabled = true` (default), pressing Enter in a
`pico8` or `pico8-lua` editor runs the `picolsp.smartEnter` command via a
contributed keybinding (guarded for editor focus, read-only editors,
selections, suggestions, snippets, rename input, parameter hints, and the
setting). Plain `lua` editors are not affected.

- Standard block openers (`function`, `if ... then`/`if ... do`, `for`,
  `while`, standalone `do`) insert an indented body line plus matching `end`;
  `repeat` inserts an indented body and `until`. `elseif`/`else` clauses indent
  their body without adding a duplicate closer; standard openers with an
  inline body only add the indented line.
- PICO-8 shorthand `if (cond) stmt` / `while (cond) stmt` lines remain
  single-line constructs: Enter keeps the same indentation and never inserts
  `end` or increases indentation. `then`/`do` inside strings/comments is
  ignored, and `if (x)` without a body or `then`/`do` is not converted.
- The edit is one undo step, uses the editor's `tabSize`/`insertSpaces`
  settings, preserves line endings, and places the cursor at the end of the
  body indentation. Completion suggestions, snippets, non-empty selections,
  multi-cursors, mid-line cursors, cart headers/non-code sections, `#include`
  lines, `-->8` markers, and multi-line long strings/comments fall back to
  normal newline behavior.
- The language client advertises the optional `picolsp.editing` capability
  independently of the budget protocol. When the server advertises
  `picolsp/enter`, the command validates the response (protocol version,
  status, edit ordering/ranges, post-edit cursor, document version/cursor
  unchanged), applies it atomically, and uses normal Enter for a valid
  `status: "pass"`. Missing capability, older servers, request errors/timeouts
  (100 ms), stale document versions, or malformed responses silently fall back
  to the local classifier; no per-Enter error notification is shown.
- `picolsp.smartEnter.enabled = false` disables the command keybinding and
  uses normal Enter. Toggling the setting does not restart the language server.
- `language-configuration.json` indentation rules are a best-effort fallback
  only; `onEnterRules`/`appendText` cannot place the cursor before `end`.

## P8SCII glyph completion

Newer PicoLSP servers provide standard LSP completion aliases for P8SCII glyphs:
typing `p8-left`, `p8-up`, `p8-o`, `p8-x-key`, `p8-heart`, `p8-jelpi`, or
another `p8-*` alias offers a completion item that inserts the canonical glyph
(for example `p8-up` → `⬆️`). Accepting the item replaces the full alias.
Aliases work in Lua code and inside strings/comments, and are not offered in
cart headers/non-code sections, member context, numeric literals, `#include`
lines, or `-->8` marker lines.

- Language-scoped VS Code defaults enable quick suggestions for `pico8` and
  `pico8-lua` in code, strings, and comments, so `p8-*` items can appear while
  typing those contexts without manual invocation. **Ctrl+Space** remains
  available if suggestions do not open automatically.
- `p8-*` aliases are treated as single editor words for selection and
  suggestion filtering; ordinary identifiers and `a-b` subtraction remain
  unaffected.
- To override or disable the quick-suggestion default, use a language-scoped
  block, for example:

  ```json
  {
    "[pico8]": {
      "editor.quickSuggestions": {
        "other": "on",
        "comments": false,
        "strings": false
      }
    }
  }
  ```

- No new extension setting, command, keybinding, snippet contribution
  (`contributes.snippets`), or snippet engine is added. Older servers simply
  return no glyph items and cause no errors. Supporting servers also resolve
  PICO-8's built-in button/Shift glyph constants (for example `btn(⬆️)`) without
  `undefined-global`.

## Commands, status bar, breakdown, and logs

The only default keybinding is `enter` → `picolsp.smartEnter` for
`pico8`/`pico8-lua` when `picolsp.smartEnter.enabled` is true.

- `picolsp.smartEnter` — PicoLSP: Smart Enter
- `picolsp.restartServer` — PicoLSP: Restart Language Server
- `picolsp.updateServer` — PicoLSP: Update Server
- `picolsp.showLogs` — PicoLSP: Show Logs
- `picolsp.showBudgetBreakdown` — PicoLSP: Show Budget Breakdown
- `picolsp.showVersionInfo` — PicoLSP: Show Version Info
- `picolsp.openDocumentation` — PicoLSP: Open Documentation
- `picolsp.enableForCurrentFile` — Pico-8: Enable for this Lua File

One status-bar item is created on activation and shown only when the active
editor has a PICO-8 context. Its text uses the shared compact format:

```text
<prefix> <tokenUsed>/<tokenLimit> tok · <charUsed>/<charLimit> ch<flags><parents>
```

`prefix` is `PICO-8` or `PICO-8 (standalone)`; flags use ` !`/` !!` for
warning/limit levels; included `.lua` buffers show parent carts sorted by
`unit.uri` with ` (+N)` when multiple parents exist. Tooltip shows the
Markdown breakdown; clicking opens `picolsp.showBudgetBreakdown`, which renders
the canonical Markdown breakdown in an untitled Markdown document. Warning
and over-limit levels use `statusBarItem.warningBackground` /
`statusBarItem.errorBackground`.

The extension advertises the optional budget protocol capability only when
`picolsp.experimental.budgetNotifications` is enabled. It receives
`picolsp/budget` snapshots and pulls `picolsp.getBudget` on activation and
active-editor changes to seed state. With the hook disabled (or the server
project config `experimental.budgetNotifications=false`), no custom messages
are used; standard LSP code lens, diagnostics, and hover remain complete
budget feedback.

Logs, server stderr, lifecycle, version, and error messages go to the
**`PicoLSP`** output channel; `picolsp.trace.server` controls language-client
tracing there.

For included `.lua` breakdowns the document includes a summary line:

```text
This file contributes: <tokens> tokens, <chars> characters (occurrences: <n>)
```

## Version compatibility

The extension requires server `MIN_SERVER_VERSION` `0.6.0` and supports
budget protocol versions `[1]`. On initialize it inspects
`serverInfo.version` and the server's experimental capability:

- Older server or no common protocol version: clear error naming extension
  version, required minimum server version, and detected version, with
  upgrade instructions. Custom budget features are disabled; standard LSP
  features stay enabled if initialization succeeded. Older servers without
  `picolsp.editing` use the local smart-Enter fallback silently without a
  compatibility warning.
- Newer server: allowed, negotiated by capabilities.
- Missing/unparseable `serverInfo.version`: warn once and proceed cautiously,
  enabling custom features only if capabilities negotiate.

Automatic updates are limited to stable same-series `0.6.x` server patches
(background check, next-restart activation) via the default `"patch"` update
policy described under [Binary resolution](#binary-resolution). The extension
package itself is not self-updated; a server `0.7.0`/`1.0.0` feature or major
release requires a new extension release with an updated compatible series.
`picolsp.binaryPath` remains an exact user-managed override, and
`picolsp.serverUpdatePolicy = "bundled"` disables runtime checks/downloads.
**PicoLSP: Show Version Info** reports the compatible series, update policy,
binary source (`override`/`cache`/`bundled`), and resolved version.

## Packaging and verification

The extension is bundled with esbuild into `dist/extension.js`. Packaging
downloads and checksum-verifies released PicoLSP server archives from
`asimmons91/picolsp` to bundle the `PINNED_SERVER_VERSION` baseline (runtime
patch updates do not change packaging), so no Go toolchain or server checkout
is required:

```sh
npm ci
npm test                          # typecheck + esbuild + vitest unit tests
npm run package:targets           # six targets; downloads pinned server binaries
npm run package:targets -- --server-version 0.6.0
npm run package:verify -- --server-version 0.6.0
```

VSIXs are written to `artifacts/` as
`picolsp-0.6.0-<target>.vsix` for `win32-x64`, `win32-arm64`,
`linux-x64`, `linux-arm64`, `darwin-x64`, and `darwin-arm64`. Each staged
extension contains only its matching `bin/<target>/picolsp[.exe]`. Packaging
downloads `checksums.txt` and `picolsp_0.6.0_<goos>_<goarch>.tar.gz`
(or `.zip` on Windows) from
`https://github.com/asimmons91/picolsp/releases/download/v0.6.0/`,
verifies SHA-256 checksums, and fails closed on missing entries or mismatches.
Generated binaries and VSIXs are ignored and not committed.

Package verification checks every VSIX with `unzip` inspection, confirms
exactly one matching binary is bundled, validates the binary format for each
target, and runs `version --json` on the host target.

Publishing metadata uses publisher `asimmons91` (extension ID
`asimmons91.picolsp`), MIT license, and self-authored grammar (no third-party
attribution). Marketplace/Open VSX publishing is intentionally not configured;
VSIX assets attach to GitHub Releases, and pre-release builds can be produced
with `--pre-release`.

## Testing

Unit tests use `vitest`:

```sh
npm run test:unit
```

The extension-host smoke test uses released PicoLSP server binaries. Download
the pinned current server and the previous `0.4.0` release for your host
platform into the Git-ignored `test-bin/` directory (checksum-verified from
the `asimmons91/picolsp` GitHub Releases):

```sh
npm run download:test-servers
```

The runner uses `PICOLSP_TEST_SERVER` and `PICOLSP_TEST_OLD_SERVER` when set,
otherwise `test-bin/<version>/picolsp[.exe]`. It launches VS Code with the
unpacked extension and `picolsp.binaryPath` pointing at the downloaded
server, opens a `.p8` file, and checks activation, language registration,
client initialization, settings, status bar, commands, log channel, budget
breakdown, document formatting/format-on-save, lint diagnostics/quick
fixes/suppression, the default `source.fixAll.picolsp` save-time auto-fix and
its override/disable path, and formatter/lint settings pass-through. Run it
under a display (for example `xvfb-run` on Linux) with:

```sh
npm run build
npm run test:integration
```

## Manual smoke checklist

1. Install the platform VSIX (or use Extension Development Host) and open a
   `.p8` cart. Confirm `pico8` language mode, diagnostics, budget code lens,
   hover breakdown, and the status bar item appear.
2. Open an included `.lua` file in the same project; confirm the status bar
   follows the active buffer, tooltip shows parent cart breakdown, and
   **Show Budget Breakdown** includes `This file contributes`.
3. Open an unrelated folder with only `.lua` files; confirm no client starts
   and Lua tooling is unaffected. Run **Pico-8: Enable for this Lua File** and
   confirm `pico8-lua` starts a standalone client.
4. Set `picolsp.experimental.budgetNotifications` to `false`; confirm the
   status bar is hidden while code lens/diagnostics/hover still report the
   budget.
5. Set `picolsp.binaryPath` to an invalid path and to an older server binary;
   confirm clear error/version mismatch notifications and standard LSP
   fallback.
6. Check **Show Logs** for lifecycle/version/stderr output and **Show Version
   Info** for extension/server/PICO-8/protocol versions.
7. Enable `editor.formatOnSave` for `[pico8]`/`[pico8-lua]`, edit an
   unformatted buffer, save, and confirm it formats; change a
   `picolsp.formatter.*` setting and confirm subsequent formatting reflects
   it without restarting the server.
8. With the default `source.fixAll.picolsp` save action, save a buffer with
   an auto-fixable lint diagnostic and confirm the safe fix is applied; set
   `"source.fixAll.picolsp": "never"` to confirm it can be disabled.
