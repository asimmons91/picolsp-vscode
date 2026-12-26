import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import {
  COMPATIBLE_SERVER_SERIES,
  compareVersions,
  compatibleSeriesValid,
  defaultConfig,
  evaluateServerCompatibility,
  EXTENSION_VERSION,
  highestCommonProtocolVersion,
  mapServerSettings,
  MIN_SERVER_VERSION,
  normalizeConfig,
  parseSemver,
  PINNED_SERVER_VERSION,
  explicitConfigValue,
  readServerSettingsOverrides,
  readSettingsFromGetter,
  serverEditingProtocolVersions,
  serverVersionEligible,
  SUPPORTED_BUDGET_PROTOCOL_VERSIONS,
  SUPPORTED_EDITING_PROTOCOL_VERSIONS,
  supportsEditingProtocol,
  versionAtLeast,
  versionSeries,
} from "../settings";

describe("settings mapping", () => {
  it("declares client lifecycle settings window-scoped and server settings resource-scoped", () => {
    const manifestPath = path.resolve(__dirname, "../../package.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      contributes: {
        configuration: {
          properties: Record<
            string,
            { scope?: string; default?: unknown; enum?: unknown[] }
          >;
        };
      };
    };
    const properties = manifest.contributes.configuration.properties;
    expect(properties["picolsp.binaryPath"].scope).toBe("window");
    expect(properties["picolsp.serverUpdatePolicy"].scope).toBe("window");
    expect(properties["picolsp.serverUpdatePolicy"].default).toBe("patch");
    expect(properties["picolsp.serverUpdatePolicy"].enum).toEqual([
      "patch",
      "bundled",
    ]);
    expect(properties["picolsp.files.attachToLua"].scope).toBe("window");
    expect(properties["picolsp.smartEnter.enabled"].scope).toBe("window");
    expect(properties["picolsp.experimental.budgetNotifications"].scope).toBe("window");
    expect(properties["picolsp.trace.server"].scope).toBe("window");
    expect(properties["picolsp.budget.warningThreshold"].scope).toBe("resource");
    expect(properties["picolsp.formatter.quoteStyle"].scope).toBe("resource");
    expect(properties["picolsp.files.standaloneLuaGlobs"].scope).toBe("resource");
  });

  it("maps flattened picolsp.* settings to server section and omits extension-only keys", () => {
    const flat: Record<string, unknown> = {
      binaryPath: "/opt/picolsp",
      serverUpdatePolicy: "bundled",
      "files.standaloneLuaGlobs": ["*.lua"],
      "files.attachToLua": false,
      "smartEnter.enabled": false,
      "workspace.exclude": ["vendor/**"],
      metaFiles: ["meta/*.lua"],
      "budget.warningThreshold": 80,
      "budget.warnings": false,
      "budget.codeLens": false,
      "diagnostics.severities": { "token-limit": "warning", bogus: "skipped" },
      "inlayHints.types": false,
      "inlayHints.parameterNames": false,
      "formatter.columnWidth": 100,
      "formatter.lineEndings": "unix",
      "formatter.quoteStyle": "forceSingle",
      "formatter.callParentheses": "input",
      "formatter.spaceAfterFunctionNames": "definitions",
      "formatter.blockNewlineGaps": "preserve",
      "formatter.collapseSimpleStatement": "functionOnly",
      "formatter.sortRequires": true,
      "lint.preset": "strict",
      "lint.options": { "empty-if": { "commentsCount": true } },
      "experimental.budgetNotifications": false,
      "trace.server": "verbose",
    };
    const config = readSettingsFromGetter((key, def) =>
      Object.prototype.hasOwnProperty.call(flat, key) ? flat[key] : def,
    );
    expect(config.binaryPath).toBe("/opt/picolsp");
    expect(config.serverUpdatePolicy).toBe("bundled");
    expect(config.attachToLua).toBe(false);
    expect(config.smartEnter).toBe(false);
    expect(config.trace).toBe("verbose");
    expect(config.server).toEqual({
      files: { standaloneLuaGlobs: ["*.lua"] },
      workspace: { exclude: ["vendor/**"] },
      metaFiles: ["meta/*.lua"],
      budget: { warningThreshold: 80, warnings: false, codeLens: false },
      diagnostics: { severities: { "token-limit": "warning" } },
      inlayHints: { types: false, parameterNames: false },
      formatter: {
        columnWidth: 100,
        lineEndings: "unix",
        quoteStyle: "forceSingle",
        callParentheses: "input",
        spaceAfterFunctionNames: "definitions",
        blockNewlineGaps: "preserve",
        collapseSimpleStatement: "functionOnly",
        sortRequires: true,
      },
      lint: { preset: "strict", options: { "empty-if": { commentsCount: true } } },
      experimental: { budgetNotifications: false },
    });
    const mapped = mapServerSettings(config);
    expect(mapped).toEqual(config.server);
    expect("binaryPath" in (mapped as object)).toBe(false);
    expect("serverUpdatePolicy" in (mapped as object)).toBe(false);
    expect("attachToLua" in (mapped.files as object)).toBe(false);
    expect("smartEnter" in (mapped as object)).toBe(false);
    expect("trace" in (mapped as object)).toBe(false);
  });


  it("sends only explicitly configured server overrides to preserve .picolsp.json precedence", () => {
    const values: Record<string, Record<string, unknown>> = {
      "files.standaloneLuaGlobs": {
        defaultValue: [],
        workspaceFolderValue: ["sub/*.lua"],
        workspaceValue: ["other/*.lua"],
        globalValue: ["global/*.lua"],
      },
      "budget.warningThreshold": { defaultValue: 90, workspaceValue: 80 },
      "budget.warnings": { defaultValue: true, workspaceValue: true },
      "diagnostics.severities": {
        defaultValue: {},
        globalValue: { deprecated: "warning", bogus: "nope" },
      },
      "formatter.columnWidth": { defaultValue: 80, workspaceValue: 120 },
      "formatter.quoteStyle": { defaultValue: "autoPreferDouble", workspaceValue: "forceDouble" },
      "formatter.sortRequires": { defaultValue: false, workspaceValue: true },
      "formatter.lineEndings": { defaultValue: "preserve" },
      "lint.preset": { defaultValue: "recommended", workspaceValue: "strict" },
      "lint.options": { defaultValue: {}, workspaceValue: { "unused-local": { ignorePattern: "^unused" } } },
      "experimental.budgetNotifications": { defaultValue: true, workspaceValue: false },
      "binaryPath": { defaultValue: "", workspaceValue: "/opt/picolsp" },
      "files.attachToLua": { defaultValue: true, workspaceValue: false },
      "smartEnter.enabled": { defaultValue: true, workspaceValue: false },
      "trace.server": { defaultValue: "off", workspaceValue: "verbose" },
      "inlayHints.types": { defaultValue: true },
    };
    expect(explicitConfigValue(undefined)).toBeUndefined();
    expect(explicitConfigValue({ defaultValue: 90 })).toBeUndefined();
    expect(
      explicitConfigValue({ defaultValue: 90, globalValue: 70, workspaceValue: 80 }),
    ).toBe(80);
    const overrides = readServerSettingsOverrides((key) => values[key]);
    expect(overrides).toEqual({
      files: { standaloneLuaGlobs: ["sub/*.lua"] },
      budget: { warningThreshold: 80, warnings: true },
      diagnostics: { severities: { deprecated: "warning" } },
      formatter: { columnWidth: 120, quoteStyle: "forceDouble", sortRequires: true },
      lint: { preset: "strict", options: { "unused-local": { ignorePattern: "^unused" } } },
      experimental: { budgetNotifications: false },
    });
    expect(overrides).not.toHaveProperty("binaryPath");
    expect(overrides).not.toHaveProperty("trace");
    expect(overrides.files).not.toHaveProperty("attachToLua");
    expect(overrides).not.toHaveProperty("inlayHints");
    expect(readServerSettingsOverrides(() => ({ defaultValue: 1 }))).toEqual({});
  });

  it("falls back to defaults for missing or invalid values", () => {
    const defaults = defaultConfig();
    expect(defaults.smartEnter).toBe(true);
    expect(defaults.serverUpdatePolicy).toBe("patch");
    expect(defaults.server.budget.warningThreshold).toBe(90);
    expect(defaults.server.formatter).toEqual({
      columnWidth: 80,
      lineEndings: "preserve",
      quoteStyle: "autoPreferDouble",
      callParentheses: "none",
      spaceAfterFunctionNames: "never",
      blockNewlineGaps: "never",
      collapseSimpleStatement: "never",
      sortRequires: false,
    });
    expect(defaults.server.lint).toEqual({ preset: "recommended", options: {} });
    expect(defaults.server.experimental.budgetNotifications).toBe(true);
    const bad = normalizeConfig({
      binaryPath: 42,
      serverUpdatePolicy: "bogus",
      files: { standaloneLuaGlobs: "nope", attachToLua: "yes" },
      smartEnter: { enabled: "no" },
      workspace: { exclude: [1, "ok"] },
      metaFiles: [true, "m.lua"],
      budget: { warningThreshold: 0, warnings: "no", codeLens: 1 },
      diagnostics: { severities: [] },
      inlayHints: { types: null, parameterNames: "no" },
      lint: { preset: "bogus", options: "bad" },
      formatter: {
        columnWidth: 1001,
        lineEndings: "crlf",
        quoteStyle: "double",
        callParentheses: "sometimes",
        spaceAfterFunctionNames: "yes",
        blockNewlineGaps: "keep",
        collapseSimpleStatement: "all",
        sortRequires: "yes",
      },
      experimental: { budgetNotifications: "false" },
      trace: { server: "loud" },
    });
    expect(bad.binaryPath).toBe("");
    expect(bad.serverUpdatePolicy).toBe("patch");
    expect(bad.attachToLua).toBe(true);
    expect(bad.smartEnter).toBe(true);
    expect(bad.trace).toBe("off");
    expect(bad.server.files.standaloneLuaGlobs).toEqual([]);
    expect(bad.server.workspace.exclude).toEqual(["ok"]);
    expect(bad.server.metaFiles).toEqual(["m.lua"]);
    expect(bad.server.budget).toEqual({
      warningThreshold: 90,
      warnings: true,
      codeLens: true,
    });
    expect(bad.server.diagnostics.severities).toEqual({});
    expect(bad.server.inlayHints).toEqual({ types: true, parameterNames: true });
    expect(bad.server.formatter).toEqual(defaultConfig().server.formatter);
    expect(bad.server.lint).toEqual({ preset: "recommended", options: {} });
    expect(bad.server.experimental.budgetNotifications).toBe(true);
    expect(normalizeConfig({ budget: { warningThreshold: 101 } }).server.budget.warningThreshold).toBe(90);
    expect(normalizeConfig({ budget: { warningThreshold: 1 } }).server.budget.warningThreshold).toBe(1);
    expect(normalizeConfig({ budget: { warningThreshold: 100 } }).server.budget.warningThreshold).toBe(100);
    expect(normalizeConfig({ smartEnter: { enabled: false } }).smartEnter).toBe(false);
  });

  it("parses optional editing protocol capabilities independently", () => {
    expect(SUPPORTED_EDITING_PROTOCOL_VERSIONS).toEqual([1]);
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: [1] } } })).toEqual([1]);
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: [2, 1] } } })).toEqual([2, 1]);
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: [1, 1] } } })).toBeUndefined();
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: [0] } } })).toBeUndefined();
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: [] } } })).toBeUndefined();
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: ["1"] } } })).toBeUndefined();
    expect(serverEditingProtocolVersions({ picolsp: { editing: { versions: [1.5] } } })).toBeUndefined();
    expect(serverEditingProtocolVersions(undefined)).toBeUndefined();
    expect(supportsEditingProtocol({ picolsp: { editing: { versions: [1] } } })).toBe(true);
    expect(supportsEditingProtocol({ picolsp: { budget: { versions: [1] } } })).toBe(false);
    expect(supportsEditingProtocol({ picolsp: { editing: { versions: [2] } } })).toBe(false);
  });

  it("contributes the smart enter command, keybinding, and language config fallback", () => {
    const manifestPath = path.resolve(__dirname, "../../package.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      contributes: {
        commands: Array<{ command: string }>;
        keybindings: Array<{ command: string; key: string; when: string }>;
      };
    };
    expect(manifest.contributes.commands.some((c) => c.command === "picolsp.smartEnter")).toBe(true);
    const binding = manifest.contributes.keybindings.find((k) => k.command === "picolsp.smartEnter");
    expect(binding?.key).toBe("enter");
    expect(binding?.when).toContain("editorLangId == pico8");
    expect(binding?.when).toContain("config.picolsp.smartEnter.enabled");
    expect(binding?.when).toContain("!editorHasSelection");
    const langPath = path.resolve(__dirname, "../../language-configuration.json");
    const lang = JSON.parse(fs.readFileSync(langPath, "utf8")) as {
      indentationRules: { increaseIndentPattern: string; decreaseIndentPattern: string };
    };
    const increase = new RegExp(lang.indentationRules.increaseIndentPattern);
    const decrease = new RegExp(lang.indentationRules.decreaseIndentPattern);
    expect(increase.test("if x then")).toBe(true);
    expect(increase.test("if (x) do -- check")).toBe(true);
    expect(increase.test("if (x) print(\"then\")")).toBe(false);
    expect(increase.test("if (x) y = 1 -- then")).toBe(false);
    expect(increase.test("while (x) y = 1")).toBe(false);
    expect(increase.test("while (x) do")).toBe(true);
    expect(decrease.test("end")).toBe(true);
    expect(decrease.test("elseif y then")).toBe(true);
  });

  it("contributes language-scoped quick suggestions and a p8-* word pattern", () => {
    const manifestPath = path.resolve(__dirname, "../../package.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      contributes: {
        configurationDefaults?: Record<
          string,
          { "editor.codeActionsOnSave"?: Record<string, string>; "editor.quickSuggestions"?: Record<string, unknown> }
        >;
        configuration: { properties: Record<string, unknown> };
        commands: Array<{ command: string }>;
        keybindings: Array<{ command: string; key: string }>;
        menus: Record<string, Array<{ command: string }>>;
        snippets?: unknown;
      };
    };
    const defaults = manifest.contributes.configurationDefaults;
    expect(defaults).toBeDefined();
    for (const language of ["[pico8]", "[pico8-lua]"]) {
      const block = defaults?.[language];
      expect(block?.["editor.codeActionsOnSave"]?.["source.fixAll.picolsp"]).toBe("explicit");
      const quick = block?.["editor.quickSuggestions"];
      expect(quick).toBeDefined();
      for (const context of ["other", "comments", "strings"]) {
        expect([true, "on"]).toContain(quick?.[context]);
      }
    }
    expect(manifest.contributes.snippets).toBeUndefined();
    expect(manifest.contributes.commands.map((command) => command.command)).toEqual([
      "picolsp.restartServer",
      "picolsp.updateServer",
      "picolsp.showLogs",
      "picolsp.showBudgetBreakdown",
      "picolsp.showVersionInfo",
      "picolsp.openDocumentation",
      "picolsp.enableForCurrentFile",
      "picolsp.smartEnter",
    ]);
    expect(manifest.contributes.keybindings).toHaveLength(1);
    expect(manifest.contributes.keybindings[0]).toMatchObject({
      command: "picolsp.smartEnter",
      key: "enter",
    });
    expect(manifest.contributes.menus.commandPalette.map((item) => item.command)).toEqual([
      "picolsp.enableForCurrentFile",
      "picolsp.showBudgetBreakdown",
    ]);
    expect(manifest.contributes.menus["editor/context"].map((item) => item.command)).toEqual([
      "picolsp.enableForCurrentFile",
      "picolsp.showBudgetBreakdown",
    ]);
    expect(Object.keys(manifest.contributes.configuration.properties).sort()).toEqual([
      "picolsp.binaryPath",
      "picolsp.budget.codeLens",
      "picolsp.budget.warningThreshold",
      "picolsp.budget.warnings",
      "picolsp.diagnostics.severities",
      "picolsp.experimental.budgetNotifications",
      "picolsp.files.attachToLua",
      "picolsp.files.standaloneLuaGlobs",
      "picolsp.formatter.blockNewlineGaps",
      "picolsp.formatter.callParentheses",
      "picolsp.formatter.collapseSimpleStatement",
      "picolsp.formatter.columnWidth",
      "picolsp.formatter.lineEndings",
      "picolsp.formatter.quoteStyle",
      "picolsp.formatter.sortRequires",
      "picolsp.formatter.spaceAfterFunctionNames",
      "picolsp.inlayHints.parameterNames",
      "picolsp.inlayHints.types",
      "picolsp.lint.options",
      "picolsp.lint.preset",
      "picolsp.metaFiles",
      "picolsp.serverUpdatePolicy",
      "picolsp.smartEnter.enabled",
      "picolsp.trace.server",
      "picolsp.workspace.exclude",
    ]);

    const langPath = path.resolve(__dirname, "../../language-configuration.json");
    const lang = JSON.parse(fs.readFileSync(langPath, "utf8")) as { wordPattern: string };
    const pattern = new RegExp(lang.wordPattern);
    const anchored = new RegExp(`^(?:${lang.wordPattern})$`);
    for (const alias of ["p8-", "p8-up", "p8-left", "p8-o", "p8-star-5p"]) {
      expect(anchored.test(alias)).toBe(true);
    }
    for (const identifier of ["print", "local", "p8foo"]) {
      expect(anchored.test(identifier)).toBe(true);
    }
    expect(anchored.test("a-b")).toBe(false);
    expect(anchored.test("P8-up")).toBe(false);
    const words = (text: string) => [...text.matchAll(new RegExp(pattern.source, "g"))].map((m) => m[0]);
    expect(words("p8-up")).toEqual(["p8-up"]);
    expect(words("a-b")).toEqual(["a", "b"]);
    expect(words("P8-up")).toEqual(["P8", "up"]);
  });
});

describe("version checks", () => {
  it("keeps release and server pin constants in sync", () => {
    const packageJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8"),
    ) as { version: string };
    expect(packageJson.version).toBe(EXTENSION_VERSION);
    expect(EXTENSION_VERSION).toBe("0.6.1");
    expect(MIN_SERVER_VERSION).toBe("0.6.0");
    expect(PINNED_SERVER_VERSION).toBe("0.6.0");
    expect(COMPATIBLE_SERVER_SERIES).toBe("0.6");
    expect(compatibleSeriesValid()).toBe(true);
  });

  it("validates compatible same-series stable patches", () => {
    expect(versionSeries("0.6.1")).toBe("0.6");
    expect(versionSeries("bad")).toBeUndefined();
    expect(serverVersionEligible("0.6.0")).toBe(true);
    expect(serverVersionEligible("0.6.1")).toBe(true);
    expect(serverVersionEligible("0.6.10")).toBe(true);
    expect(serverVersionEligible("0.5.9")).toBe(false);
    expect(serverVersionEligible("0.7.0")).toBe(false);
    expect(serverVersionEligible("1.0.0")).toBe(false);
    expect(serverVersionEligible("0.6.1-rc.1")).toBe(false);
    expect(serverVersionEligible("dev")).toBe(false);
  });

  it("parses and compares SemVer values", () => {
    expect(parseSemver("0.5.0")).toEqual({ major: 0, minor: 5, patch: 0, prerelease: undefined });
    expect(parseSemver("v1.2.3-rc.1+build")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["rc", "1"],
    });
    expect(parseSemver("dev")).toBeUndefined();
    expect(parseSemver("1.2")).toBeUndefined();
    expect(parseSemver("1.2.3.4")).toBeUndefined();
    expect(compareVersions("0.5.0", "0.5.0")).toBe(0);
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("0.5.0-rc.1", "0.5.0")).toBe(-1);
    expect(compareVersions("0.5.0-rc.1", "0.5.0-rc.2")).toBe(-1);
    expect(compareVersions("bad", "1.0.0")).toBeUndefined();
    expect(versionAtLeast("0.5.0", MIN_SERVER_VERSION)).toBe(false);
    expect(versionAtLeast("0.6.0", MIN_SERVER_VERSION)).toBe(true);
    expect(versionAtLeast("0.4.9", MIN_SERVER_VERSION)).toBe(false);
    expect(versionAtLeast("dev", MIN_SERVER_VERSION)).toBeUndefined();
    expect(
      highestCommonProtocolVersion(SUPPORTED_BUDGET_PROTOCOL_VERSIONS, [2, 1]),
    ).toBe(1);
    expect(highestCommonProtocolVersion([1], [2])).toBeUndefined();
  });

  it("evaluates server compatibility with clear notifications", () => {
    const config = defaultConfig();
    const notifications: Array<{ level: string; message: string }> = [];
    const notify = (level: "warning" | "error", message: string) =>
      notifications.push({ level, message });

    let result = evaluateServerCompatibility(
      {
        serverInfo: { name: "picolsp", version: "0.6.0" },
        capabilities: { experimental: { picolsp: { budget: { versions: [1] } } } },
      },
      config,
      notify,
    );
    expect(result).toMatchObject({
      serverVersion: "0.6.0",
      customEnabled: true,
      protocolVersion: 1,
      reason: "negotiated",
    });
    expect(notifications).toHaveLength(0);

    result = evaluateServerCompatibility(
      {
        serverInfo: { version: "0.7.0" },
        capabilities: { experimental: { picolsp: { budget: { versions: [1, 2] } } } },
      },
      config,
      notify,
    );
    expect(result.customEnabled).toBe(true);
    expect(result.protocolVersion).toBe(1);

    notifications.length = 0;
    result = evaluateServerCompatibility(
      {
        serverInfo: { version: "0.4.0" },
        capabilities: { experimental: { picolsp: { budget: { versions: [1] } } } },
      },
      config,
      notify,
    );
    expect(result).toMatchObject({ customEnabled: false, reason: "server-too-old" });
    expect(notifications[0].level).toBe("error");
    expect(notifications[0].message).toContain("0.4.0");
    expect(notifications[0].message).toContain("0.6.0");
    expect(notifications[0].message).toContain("VS Code extension 0.6.1");
    expect(notifications[0].message).toContain("standard LSP features remain available");

    notifications.length = 0;
    result = evaluateServerCompatibility(
      {
        serverInfo: { version: "0.6.0" },
        capabilities: { experimental: { picolsp: { budget: { versions: [2] } } } },
      },
      config,
      notify,
    );
    expect(result).toMatchObject({ customEnabled: false, reason: "no-common-protocol" });
    expect(notifications[0].level).toBe("error");
    expect(notifications[0].message).toContain("no common budget protocol version");
    expect(notifications[0].message).toContain("0.6.0");
    expect(notifications[0].message).toContain("standard LSP features remain available");

    notifications.length = 0;
    result = evaluateServerCompatibility(
      {
        serverInfo: { version: "dev" },
        capabilities: { experimental: { picolsp: { budget: { versions: [1] } } } },
      },
      config,
      notify,
    );
    expect(result).toMatchObject({
      customEnabled: true,
      protocolVersion: 1,
      reason: "unparseable-version-negotiated",
    });
    expect(notifications[0].level).toBe("warning");
    expect(notifications[0].message).toContain("could not determine server version");
    expect(notifications[0].message).toContain("Extension 0.6.1 requires server >= 0.6.0");

    notifications.length = 0;
    result = evaluateServerCompatibility(
      {
        serverInfo: { version: "0.6.0" },
        capabilities: {},
      },
      config,
      notify,
    );
    expect(result).toMatchObject({ customEnabled: false, reason: "not-advertised" });
    expect(notifications).toHaveLength(0);

    notifications.length = 0;
    const disabled = normalizeConfig({
      experimental: { budgetNotifications: false },
    });
    result = evaluateServerCompatibility(
      {
        serverInfo: { version: "0.6.0" },
        capabilities: { experimental: { picolsp: { budget: { versions: [2] } } } },
      },
      disabled,
      notify,
    );
    expect(result).toMatchObject({ customEnabled: false, reason: "config-disabled" });
    expect(notifications).toHaveLength(0);
  });
});
