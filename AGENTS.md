# AGENTS.md

## Repository state
- This is the standalone VS Code extension repository for PicoLSP
  (`asimmons91/picolsp-vscode`). It is a thin TypeScript client over
  `vscode-languageclient` that starts the bundled or user-configured PicoLSP
  server over stdio, contributes PICO-8 language support/configuration, bridges
  `picolsp.*` settings to the server, and shows budget feedback in a status
  bar item and Markdown breakdown.
- Layout: `src/` (`extension.ts` activation/commands/status bar,
  `client.ts` language-client lifecycle/negotiation/settings middleware,
  `settings.ts` defaults/validation/version constants, `smartEnter.ts` local
  PICO-8 Enter classifier/response validation, `binary.ts`
  override/cached/bundled resolution/version checks, `serverUpdate.ts` Phase
  13 GitHub Releases discovery/verified download/cache/retention/background
  update lifecycle, `archive.ts` Node-only archive extraction, `status.ts`
  snapshot store and compact status text, `breakdown.ts` Markdown rendering),
  `src/test/` (vitest unit tests), `tests/integration/` (VS Code extension-host
  smoke test),
  `scripts/` (download/packaging/archive/server-release/verify tooling),
  `syntaxes/pico8.tmLanguage.json`, `language-configuration.json`,
  `package.json`, `esbuild.mjs`, `vitest.config.ts`, `mise.toml`,
  CI/release workflows, Dependabot config, `.opencode/skills/code-review/SKILL.md`,
  and `README.md`/`CHANGELOG.md`.
- Current extension/server compatibility constants live in `src/settings.ts`:
  `EXTENSION_VERSION` (`0.7.0`), `MIN_SERVER_VERSION` (`0.7.0`),
  `PINNED_SERVER_VERSION` (`0.7.0`), `COMPATIBLE_SERVER_SERIES` (`0.7`),
  `SUPPORTED_BUDGET_PROTOCOL_VERSIONS` (`[1]`), and `TARGET_PICO8_VERSION`
  (`0.2.7`). Release tags are `vX.Y.Z` and the release workflow requires the
  tag to match both `package.json` `version` and `EXTENSION_VERSION`; it
  bundles the pinned server baseline.
- `mise.toml` pins Node `24.24.0` and defines tasks `test` (`npm test` =
  typecheck + esbuild + vitest), `download-test-servers`, `integration`
  (`npm run test:integration`), and `package` (`npm run package:targets &&
  npm run package:verify`). CI runs `npm ci`, `npm test`, downloads released
  test-server binaries, runs `npm run test:integration` under
  `xvfb-run -a`, and smoke-packages/verifies the `linux-x64` VSIX. Packaging
  downloads and checksum-verifies PicoLSP server release archives; VSIXs attach
  to GitHub Releases (Marketplace/Open VSX publishing is intentionally not
  configured).
- `origin` is `git@github.com:asimmons91/picolsp-vscode.git`. `node_modules/`,
  `dist/`, `bin/`, `artifacts/`, `out/`, `*.vsix`, `.vscode-test/`, and
  `test-bin/` are ignored and must not be committed. The user-managed
  `.opencode/skills/code-review/SKILL.md` skill is part of this repository.

## Sources of truth (read before editing docs or code)
- `README.md` — user-visible behavior, requirements, language modes/Lua
  opt-in, binary resolution, settings table, lint/format/save workflows,
  commands/status bar/breakdown/logs, version compatibility, packaging, and
  testing.
- `CHANGELOG.md` — Keep a Changelog history and release links; add
  user-visible changes under `[Unreleased]`.
- `package.json` — authoritative contributed languages/grammars/commands/menus,
  `configuration` setting schemas/defaults/scopes, `configurationDefaults`
  (`editor.codeActionsOnSave` and Phase 12 `editor.quickSuggestions` for
  `[pico8]`/`[pico8-lua]`), and npm scripts.
- `src/settings.ts` — authoritative version/compatibility constants, settings
  normalization/validation, explicit-override semantics, and pass-through
  mapping to the server's `picolsp` section.
- `src/client.ts` and `src/extension.ts` — lifecycle, capability negotiation,
  compatibility checks, status/breakdown commands, settings refresh, and
  binary resolution behavior.
- `language-configuration.json`, `syntaxes/pico8.tmLanguage.json`,
  `scripts/`, `.github/workflows/{ci,release}.yml`, and `mise.toml` —
  language metadata, packaging/verification, CI/release/version-pin behavior;
  keep docs and workflows in sync.
- PicoLSP server repository `asimmons91/picolsp`:
  - `docs/specs/PHASE_11.md` — smart Enter / PICO-8 indentation behavior and
    the hybrid plugin-local + optional `picolsp/enter` helper contract.
  - `docs/specs/PHASE_12.md` — P8SCII `p8-*` glyph completion and built-in
    glyph constants; VS Code requirements are language-scoped manifest/
    `language-configuration.json`/test/docs changes with no runtime TypeScript
    source changes (§7.2/§7.3).
  - `docs/specs/PHASE_13.md` — automatic same-series server bugfix updates:
    runtime downloader/cache, `picolsp.serverUpdatePolicy`, update command,
    verification/fallback/retention, and tests (§2 OD-1..OD-10, §7).
  - `docs/PROTOCOL.md` — optional custom budget protocol v1 and capability
    negotiation (`picolsp/budget`, `picolsp.getBudget`).
  - `docs/specs/{formatting,linting,config}.md` and
    `docs/schemas/picolsp.schema.json` — server-owned formatting, lint,
    settings, and schema behavior; the extension only bridges settings and
    standard LSP actions.
  - `docs/specs/quirks.md` and `docs/specs/dialect.md` — PICO-8 0.2.7
    dialect/runtime behavior; do not invent client-side PICO-8 semantics.
- Main PicoLSP `AGENTS.md` in `asimmons91/picolsp` for the same repository,
  commit, branch, and PR review conventions.

## Locked constraints (do not violate without explicit user decision)
- **Thin, standard-LSP-first extension:** keep language intelligence in the
  server. Standard LSP must deliver complete functionality (diagnostics,
  navigation, formatting, quick fixes, code lens, hover); the custom budget
  protocol is optional and capability-negotiated only when
  `picolsp.experimental.budgetNotifications` is enabled. Preserve standard
  diagnostics/code lens/hover budget feedback and clear version-compatibility
  messages when custom features are disabled. Any future custom editing
  helper must be optional with a synchronous local fallback as specified in
  server Phase 11.
- **VS Code/platform support:** target VS Code `1.150+`
  (`engines.vscode: ^1.150.0`) and `vscode-languageclient` 12; bundle with
  esbuild into `dist/extension.js`. Support the six release targets
  (`win32-x64`, `win32-arm64`, `linux-x64`, `linux-arm64`, `darwin-x64`,
  `darwin-arm64`), with one matching bundled server binary per VSIX.
  Marketplace/Open VSX publishing stays intentionally unconfigured; VSIXs and
  SHA-256 checksums attach to GitHub Releases only.
- **PICO-8 and versioning:** target PICO-8 `0.2.7`; versions remain in the
  `0.x` series until the maintainer explicitly declares `1.0.0`. Keep
  `package.json` version, `src/settings.ts` `EXTENSION_VERSION`, README,
  CHANGELOG, and release tag consistent; update `MIN_SERVER_VERSION`,
  `PINNED_SERVER_VERSION`, and `SUPPORTED_BUDGET_PROTOCOL_VERSIONS` only with
  server compatibility/pinning changes. Use Semantic Versioning and Keep a
  Changelog.
- **Binary resolution/packaging contract (Phase 13):** resolution order is
  validated `picolsp.binaryPath` exact override → highest verified cached
  compatible `0.7.x` patch under `globalStorageUri/servers/<version>/` when
  `picolsp.serverUpdatePolicy = "patch"` (default) → bundled
  `bin/<target>/picolsp[.exe]` matching `process.platform`/`process.arch` →
  clear error notification. The plugin declares `COMPATIBLE_SERVER_SERIES`
  (`0.7`, validated against `MIN_SERVER_VERSION`/`PINNED_SERVER_VERSION`);
  latest stable same-series patch `>= MIN_SERVER_VERSION` is discovered from
  the public GitHub Releases API with 24h metadata cache and no stored auth
  token; feature/minor (`0.8.x`) or major releases require a new extension
  release updating the series. Runtime downloads use HTTPS release assets +
  `checksums.txt` SHA-256 + safe Node-only archive extraction + extracted
  binary `version --json` validation, fail closed on missing/mismatched
  entries, skip incomplete candidates/baseline fallback, use atomic
  locks/staging/renames, retain active/baseline/one previous patch, and never
  block activation; one background check per activation downloads newer
  patches for next-start activation and `PicoLSP: Update Server` installs and
  restarts clients immediately. `serverUpdatePolicy = "bundled"` disables
  runtime checks/downloads; `binaryPath` remains exact and refuses update
  command. Packaging still downloads/checksum-verifies released server
  archives for the bundled baseline and fails closed; package verification
  must inspect each VSIX and run `version --json` on the host target. Do not
  weaken checksum/verification or commit generated `bin/`, `dist/`,
  `artifacts/`, or VSIX files.
- **Settings/config contract:** keep `package.json` `configuration` schemas,
  defaults, and scopes aligned with `README.md` and `src/settings.ts`
  validation. Extension-only keys (`picolsp.binaryPath`,
  `picolsp.serverUpdatePolicy`, `picolsp.files.attachToLua`,
  `picolsp.smartEnter.enabled`, `picolsp.trace.server`) are never sent to the
  server as server settings;
  `workspace/configuration` returns only explicitly
  configured server values so `.picolsp.json` remains the repo-shared config
  and precedence remains built-in defaults < `.picolsp.json` < editor/user
  settings. Include `picolsp.experimental.budgetNotifications` in budget
  capability advertisement gating exactly as tested.
- **Language/save/formatting behavior:** `.p8` is `pico8`; standalone
  PICO-8 Lua is `pico8-lua`; plain `lua` attaches only with
  `picolsp.files.attachToLua` in Pico-8 marker workspaces and the server
  remains inert outside PICO-8 contexts. Keep lint/formatting workflows on
  standard LSP and built-in VS Code commands/settings: no extension-owned
  save listener or lint/format commands. The Phase 11 `picolsp.smartEnter`
  command and guarded `enter` keybinding for `pico8`/`pico8-lua` are the
  explicit default-keybinding exception; keep its local classifier as the
  baseline/fallback for the optional capability-negotiated `picolsp/enter`
  helper, validate helper responses before applying, and never affect plain
  `lua` buffers. Contributed language-scoped `editor.codeActionsOnSave`
  defaults enable `source.fixAll.picolsp` (`"explicit"`) for
  `[pico8]`/`[pico8-lua]`; `editor.formatOnSave` stays opt-in and its failure
  behavior follows VS Code.
- **No non-code edits:** cart headers, section delimiters, non-code sections,
  `-->8` marker text, and `#include` directives are never edited; preserve
  bytes outside Lua code regions and line endings handled by the server.
- **Docs/decision style:** match existing concise Markdown wrapped near 80
  columns with plain bullets/tables and links to related docs. This is a
  hobby side project: never add team-size, effort, or timeline estimates
  (for example "2 developer-weeks") to docs or plans. Record new decisions
  explicitly in the docs rather than only in chat. Update README/CHANGELOG
  for user-visible behavior and keep version pins/commands/settings tables in
  sync with `package.json`, `src/settings.ts`, tests, scripts, and workflows.

## Git conventions
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<optional scope>): <lowercase imperative summary>` (e.g. `feat(parser): add lossless CST support`), with an optional body/footer for rationale and breaking changes (`!` or `BREAKING CHANGE: ...`). Use the standard types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- Branch names use `<type>/<kebab-case-summary>` with the same types, lowercase letters/digits/hyphens only, no personal names or spaces; e.g. `feat/phase-1-frontend`, `fix/shared-lua-rename`, `docs/phase-2-spec`, `ci/release-workflow`. Branch from `main` and keep the type consistent with the branch's primary commits.

## Pull requests and code review
- After opening a new PR, automatically run the `code-review` skill (`@code-review`) in PR mode against that PR's head before reporting the PR as ready; do not wait for the user to ask. The skill is checked in at `.opencode/skills/code-review/SKILL.md`.
- Code review is capped at a maximum of **5 rounds** per PR. Fix every reported finding, commit the fix, and push it to the same PR. Re-run `@code-review` after each push until a round finishes with complete coverage, zero unresolved candidates, and zero findings (`No issues found. Checked for bugs, edge cases, concurrency, and project-convention compliance.`) or the 5-round cap is reached.
- If the 5-round cap is reached with remaining findings, post them as a PR comment with severity `critical`, `high`, `medium`, or `low` for manual review instead of running another automated round.
- A PR is mergeable only after it has passed **at least one** complete, clean `@code-review` round on the current PR head, or, if the 5-round cap is reached with remaining findings, after those findings are posted with severity and manually reviewed/accepted. Any new push resets the clean-round count; incomplete or blocked reviews do not count as passing rounds.
- Make merge readiness visible in the PR summary/comments (e.g., review round count and result). Only post review comments to GitHub when the user explicitly requests it; otherwise run the review and apply/report fixes in the working session. The cap-reached remaining-findings comment above is the only automatic exception.
