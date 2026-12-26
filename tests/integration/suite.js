"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vscode = require("vscode");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function quickContextEnabled(value, context) {
  if (value === true || value === "on" || value === "inline") {
    return true;
  }
  if (value && typeof value === "object") {
    const v = value[context];
    return v === true || v === "on" || v === "inline";
  }
  return false;
}

function quickSuggestionsEnabled(value) {
  return ["other", "comments", "strings"].every((context) => quickContextEnabled(value, context));
}

function completionItems(result) {
  if (Array.isArray(result)) {
    return result;
  }
  return result && Array.isArray(result.items) ? result.items : [];
}

function isGlyphCompletion(item) {
  return item && (item.label === "⬆️ Up button" || (item.insertText === "⬆️" && item.filterText === "p8-up"));
}

async function waitFor(description, predicate, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) {
        return value;
      }
    } catch (err) {
      lastError = err;
    }
    await sleep(100);
  }
  throw new Error(
    `timed out waiting for ${description}${lastError ? `: ${lastError.message || lastError}` : ""}`,
  );
}

async function run() {
  const workspace = process.env.PICOLSP_TEST_WORKSPACE;
  const serverPath = process.env.PICOLSP_TEST_SERVER;
  assert(workspace, "PICOLSP_TEST_WORKSPACE is required");
  assert(serverPath, "PICOLSP_TEST_SERVER is required");

  const extension = vscode.extensions.getExtension("asimmons91.picolsp");
  assert(extension, "extension asimmons91.picolsp not found");
  const api = await extension.activate();
  assert(api && api.manager, "extension activation did not return the test API");

  const languages = await vscode.languages.getLanguages();
  assert(languages.includes("pico8"), "pico8 language not contributed");
  assert(languages.includes("pico8-lua"), "pico8-lua language not contributed");

  await waitFor("language client running with snapshots", async () => {
    return api.manager.running && api.compatibility && api.snapshots.length > 0;
  });
  assert.strictEqual(api.compatibility.customEnabled, true, "custom budget protocol should negotiate");
  assert.strictEqual(api.compatibility.protocolVersion, 1);
  assert.strictEqual(api.resolution && api.resolution.source, "override");

  const gamePath = path.join(workspace, "game.p8");
  const gameUri = vscode.Uri.file(gamePath);
  const gameDoc = await vscode.workspace.openTextDocument(gameUri);
  assert.strictEqual(gameDoc.languageId, "pico8");
  const editor = await vscode.window.showTextDocument(gameDoc);
  assert.strictEqual(editor.document.languageId, "pico8");
  assert.strictEqual(
    vscode.workspace
      .getConfiguration("editor", gameDoc)
      .get("codeActionsOnSave")?.["source.fixAll.picolsp"],
    "explicit",
    "source.fixAll.picolsp default missing for pico8",
  );
  assert(
    quickSuggestionsEnabled(vscode.workspace.getConfiguration("editor", gameDoc).get("quickSuggestions")),
    "language-scoped quick suggestions missing for pico8",
  );
  const gameEditorConfig = vscode.workspace.getConfiguration("editor", gameDoc);
  await gameEditorConfig.update(
    "quickSuggestions",
    { other: "on", comments: false, strings: false },
    vscode.ConfigurationTarget.Workspace,
    true,
  );
  await waitFor("language-scoped quickSuggestions override", async () => {
    const value = vscode.workspace.getConfiguration("editor", gameDoc).get("quickSuggestions");
    return !quickContextEnabled(value, "comments") && !quickContextEnabled(value, "strings");
  });
  await gameEditorConfig.update("quickSuggestions", undefined, vscode.ConfigurationTarget.Workspace, true);
  await waitFor("language-scoped quickSuggestions restored", async () => {
    return quickSuggestionsEnabled(vscode.workspace.getConfiguration("editor", gameDoc).get("quickSuggestions"));
  });

  const gameSnapshot = await waitFor("game.p8 budget snapshot", async () => {
    return api.snapshots.find((snap) => snap.unit.uri === gameUri.toString());
  });
  assert.strictEqual(gameSnapshot.unit.name, "game.p8");
  assert.strictEqual(gameSnapshot.unit.kind, "cart");
  assert.strictEqual(gameSnapshot.warningThreshold, 95, "settings were not bridged to the server");
  assert(gameSnapshot.tokens && gameSnapshot.tokens.limit === 8192);
  assert(gameSnapshot.contributors && gameSnapshot.contributors.some((c) => c.kind === "cart-tab"));

  await waitFor("status bar text for cart", async () => {
    return typeof api.activeStatusText === "string" && api.activeStatusText.startsWith("PICO-8 ");
  });
  assert(/^PICO-8 \d+\/8192 tok · \d+\/65535 ch$/.test(api.activeStatusText), `unexpected status text: ${api.activeStatusText}`);
  assert.strictEqual(api.outputChannel.name, "PicoLSP");

  // Budget breakdown command opens an untitled Markdown document.
  await vscode.commands.executeCommand("picolsp.showBudgetBreakdown");
  const mdEditor = await waitFor("budget breakdown editor", async () => {
    const active = vscode.window.activeTextEditor;
    return active && active.document.languageId === "markdown" ? active : undefined;
  });
  const breakdown = mdEditor.document.getText();
  assert(breakdown.includes("# PICO-8 Budget — game.p8"), "breakdown heading missing");
  assert(breakdown.includes("**Warning threshold:** 95%"), "breakdown threshold missing");
  assert(breakdown.includes("| **Total** | |"), "breakdown total missing");
  await vscode.commands.executeCommand("workbench.action.closeActiveEditor");

  // Version info command returns extension/server/PICO-8/protocol versions.
  const versionLines = await vscode.commands.executeCommand("picolsp.showVersionInfo");
  const versionText = Array.isArray(versionLines) ? versionLines.join("\n") : String(versionLines ?? "");
  assert(versionText.includes("PicoLSP extension version: 0.5.0"), "version info missing extension version");
  assert(versionText.includes("Server version: 0.5.0"), "version info missing server version");
  assert(versionText.includes("Target PICO-8 version: 0.2.7"), "version info missing target PICO-8 version");
  assert(versionText.includes("extension [1], server [1]"), "version info missing protocol versions");

  // Logs command reveals the output channel without throwing.
  await vscode.commands.executeCommand("picolsp.showLogs");

  // Included .lua attaches in parent cart context and breakdown includes summary.
  const libPath = path.join(workspace, "lib.lua");
  const libDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(libPath));
  assert.strictEqual(libDoc.languageId, "lua");
  assert(
    !quickContextEnabled(vscode.workspace.getConfiguration("editor", libDoc).get("quickSuggestions"), "strings"),
    "plain lua inherited pico8 quick suggestions",
  );
  await vscode.window.showTextDocument(libDoc);
  await waitFor("included lua status", async () => {
    return typeof api.activeStatusText === "string" && api.activeStatusText.startsWith("PICO-8 ");
  });
  const libUri = vscode.Uri.file(libPath).toString();
  await vscode.commands.executeCommand("picolsp.showBudgetBreakdown");
  const includedEditor = await waitFor("included lua breakdown editor", async () => {
    const active = vscode.window.activeTextEditor;
    return active && active.document.languageId === "markdown" ? active : undefined;
  });
  const includedBreakdown = includedEditor.document.getText();
  assert(includedBreakdown.includes("This file contributes:"), "included breakdown missing contribution summary");
  assert(includedBreakdown.includes("(occurrences: 1)"), "included breakdown missing occurrence count");
  await vscode.commands.executeCommand("workbench.action.closeActiveEditor");

  // Explicit pico8-lua opt-in and standalone snapshot.
  const lonePath = path.join(workspace, "lone.lua");
  const loneDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(lonePath));
  assert.strictEqual(loneDoc.languageId, "lua");
  await vscode.window.showTextDocument(loneDoc);
  await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
  const loneUri = vscode.Uri.file(lonePath).toString();
  await waitFor("pico8-lua language mode", async () => {
    const active = vscode.window.activeTextEditor;
    return active && active.document.languageId === "pico8-lua";
  });
  await waitFor("standalone snapshot", async () => {
    return api.snapshots.find((snap) => snap.unit.uri === loneUri && snap.unit.kind === "standalone");
  });
  await waitFor("standalone status", async () => {
    return typeof api.activeStatusText === "string" && api.activeStatusText.startsWith("PICO-8 (standalone) ");
  });

  // Standard LSP document formatting and built-in editor.formatOnSave.
  const formatPath = path.join(workspace, "format.lua");
  fs.writeFileSync(formatPath, "local a=1\n");
  const formatDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(formatPath));
  const formatEditor = await vscode.window.showTextDocument(formatDoc);
  await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
  await waitFor("format fixture language mode", async () => {
    return formatEditor.document.languageId === "pico8-lua";
  });
  const formatEdits = await waitFor("document formatting provider edits", async () => {
    const edits = await vscode.commands.executeCommand(
      "vscode.executeFormatDocumentProvider",
      formatEditor.document.uri,
      { tabSize: 2, insertSpaces: true },
    );
    return Array.isArray(edits) && edits.length > 0 ? edits : undefined;
  });
  const applyEdits = async (edits) => {
    const we = new vscode.WorkspaceEdit();
    for (const edit of edits) {
      we.replace(formatEditor.document.uri, edit.range, edit.newText);
    }
    const ok = await vscode.workspace.applyEdit(we);
    assert(ok, "failed to apply formatting edits");
  };
  const textAfterEdits = (doc, edits) => {
    const offsets = edits
      .map((edit) => ({
        start: doc.offsetAt(edit.range.start),
        end: doc.offsetAt(edit.range.end),
        newText: edit.newText,
      }))
      .sort((a, b) => b.start - a.start);
    let text = doc.getText();
    for (const edit of offsets) {
      text = text.slice(0, edit.start) + edit.newText + text.slice(edit.end);
    }
    return text;
  };
  await applyEdits(formatEdits);
  assert.strictEqual(formatEditor.document.getText(), "local a = 1\n");
  assert.strictEqual(
    vscode.workspace.getConfiguration("editor", formatEditor.document.uri).get("formatOnSave"),
    true,
  );
  await formatEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      formatEditor.document.positionAt(0),
      formatEditor.document.positionAt(formatEditor.document.getText().length),
    );
    // Double space keeps stale edits for the equal-length original from
    // masquerading as a formatting result for the edited buffer.
    edit.replace(fullRange, "local  b=2\n");
  });
  assert.strictEqual(formatEditor.document.isDirty, true);
  await waitFor("edited format fixture synced to server", async () => {
    const edits = await vscode.commands.executeCommand(
      "vscode.executeFormatDocumentProvider",
      formatDoc.uri,
      { tabSize: 2, insertSpaces: true },
    );
    if (!Array.isArray(edits) || edits.length === 0) {
      return false;
    }
    return textAfterEdits(formatEditor.document, edits) === "local b = 2\n";
  });
  await sleep(500);
  await vscode.commands.executeCommand("workbench.action.files.save");
  await waitFor("format on save output", async () => {
    return fs.readFileSync(formatPath, "utf8") === "local b = 2\n";
  });
  // Formatter settings pass through workspace configuration.
  await vscode.workspace
    .getConfiguration("picolsp")
    .update("formatter.quoteStyle", "forceSingle", vscode.ConfigurationTarget.Workspace);
  assert(
    await formatEditor.edit((edit) => {
      const fullRange = new vscode.Range(
        formatEditor.document.positionAt(0),
        formatEditor.document.positionAt(formatEditor.document.getText().length),
      );
      edit.replace(fullRange, 'local s="hi"\n');
    }),
    "quote-style fixture edit failed",
  );
  assert.strictEqual(formatEditor.document.getText(), 'local s="hi"\n');
  await waitFor("forceSingle formatter setting applied", async () => {
    const edits = await vscode.commands.executeCommand(
      "vscode.executeFormatDocumentProvider",
      formatDoc.uri,
      { tabSize: 2, insertSpaces: true },
    );
    if (!Array.isArray(edits) || edits.length === 0) {
      return false;
    }
    return textAfterEdits(formatEditor.document, edits) === "local s = 'hi'\n";
  });
  await vscode.workspace
    .getConfiguration("picolsp")
    .update("formatter.quoteStyle", undefined, vscode.ConfigurationTarget.Workspace);
  await vscode.workspace
    .getConfiguration("editor")
    .update("formatOnSave", undefined, vscode.ConfigurationTarget.Workspace);

  // Lint diagnostics, quick fixes, suppression, and save-time auto-fix.
  const lintPath = path.join(workspace, "lint.lua");
  fs.writeFileSync(lintPath, "print(1)\n");
  const lintDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(lintPath));
  const lintEditor = await vscode.window.showTextDocument(lintDoc);
  await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
  await waitFor("lint fixture language mode", async () => {
    return lintEditor.document.languageId === "pico8-lua";
  });
  const lintDiag = await waitFor("print-shorthand diagnostic", async () => {
    return vscode.languages.getDiagnostics(lintDoc.uri).find((d) => d.code === "print-shorthand");
  });
  const lintActions = await vscode.commands.executeCommand(
    "vscode.executeCodeActionProvider",
    lintDoc.uri,
    lintDiag.range,
  );
  const lintFix = (lintActions || []).find(
    (a) => a && typeof a.title === "string" && a.title.includes("print shorthand"),
  );
  assert(lintFix && lintFix.edit, "print-shorthand quick fix missing");
  assert(await vscode.workspace.applyEdit(lintFix.edit), "lint quick fix apply failed");
  assert.strictEqual(lintEditor.document.getText(), "?1\n");

  const suppressPath = path.join(workspace, "suppress.lua");
  fs.writeFileSync(suppressPath, "print(3)\n");
  const suppressDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(suppressPath));
  const suppressEditor = await vscode.window.showTextDocument(suppressDoc);
  await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
  await waitFor("suppress fixture language mode", async () => {
    return suppressEditor.document.languageId === "pico8-lua";
  });
  const suppressDiag = await waitFor("suppress print-shorthand diagnostic", async () => {
    return vscode.languages.getDiagnostics(suppressDoc.uri).find((d) => d.code === "print-shorthand");
  });
  const suppressActions = await vscode.commands.executeCommand(
    "vscode.executeCodeActionProvider",
    suppressDoc.uri,
    suppressDiag.range,
  );
  const suppressFix = (suppressActions || []).find(
    (a) => a && typeof a.title === "string" && a.title.startsWith("Suppress print-shorthand"),
  );
  assert(suppressFix && suppressFix.edit, "lint suppress quick fix missing");
  assert(await vscode.workspace.applyEdit(suppressFix.edit), "lint suppress apply failed");
  assert(suppressEditor.document.getText().startsWith("---@diagnostic disable-next-line: print-shorthand\n"));

  const fixSavePath = path.join(workspace, "autofix.lua");
  fs.writeFileSync(fixSavePath, "local x=0\n");
  const fixSaveDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(fixSavePath));
  const fixSaveEditor = await vscode.window.showTextDocument(fixSaveDoc);
  await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
  await waitFor("autofix fixture language mode", async () => {
    return fixSaveEditor.document.languageId === "pico8-lua";
  });
  await fixSaveEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      fixSaveEditor.document.positionAt(0),
      fixSaveEditor.document.positionAt(fixSaveEditor.document.getText().length),
    );
    edit.replace(fullRange, "local  x=1\nprint(2)\n");
  });
  await waitFor("autofix print-shorthand diagnostic", async () => {
    return vscode.languages.getDiagnostics(fixSaveDoc.uri).find((d) => d.code === "print-shorthand");
  });
  assert.strictEqual(
    vscode.workspace
      .getConfiguration("editor", fixSaveDoc)
      .get("codeActionsOnSave")?.["source.fixAll.picolsp"],
    "explicit",
    "source.fixAll.picolsp default missing for pico8-lua",
  );
  await vscode.workspace
    .getConfiguration("editor")
    .update("formatOnSave", true, vscode.ConfigurationTarget.Workspace);
  await waitFor("format on save enabled for autofix fixture", async () => {
    return vscode.workspace.getConfiguration("editor", fixSaveDoc.uri).get("formatOnSave") === true;
  });
  await sleep(300);
  await vscode.commands.executeCommand("workbench.action.files.save");
  await waitFor("combined lint fix and format on save output", async () => {
    return fs.readFileSync(fixSavePath, "utf8") === "local x = 1\n?2\n";
  });

  // Users can still disable the contributed language-scoped default with a
  // language-scoped override.
  await vscode.workspace
    .getConfiguration("editor", fixSaveDoc)
    .update(
      "codeActionsOnSave",
      { "source.fixAll.picolsp": "never" },
      vscode.ConfigurationTarget.Workspace,
      true,
    );
  await waitFor("codeActionsOnSave override visible", async () => {
    return (
      vscode.workspace
        .getConfiguration("editor", fixSaveDoc)
        .get("codeActionsOnSave")?.["source.fixAll.picolsp"] === "never"
    );
  });
  await fixSaveEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      fixSaveEditor.document.positionAt(0),
      fixSaveEditor.document.positionAt(fixSaveEditor.document.getText().length),
    );
    edit.replace(fullRange, "print(44)\n");
  });
  await waitFor("disabled autofix print-shorthand diagnostic", async () => {
    return vscode.languages
      .getDiagnostics(fixSaveDoc.uri)
      .find((d) => d.code === "print-shorthand" && d.range.end.character >= 9);
  });
  await sleep(300);
  await vscode.commands.executeCommand("workbench.action.files.save");
  await sleep(800);
  assert.strictEqual(
    fs.readFileSync(fixSavePath, "utf8"),
    "print(44)\n",
    "disabled source.fixAll.picolsp still applied on save",
  );
  await vscode.workspace
    .getConfiguration("editor", fixSaveDoc)
    .update("codeActionsOnSave", undefined, vscode.ConfigurationTarget.Workspace, true);
  await vscode.workspace
    .getConfiguration("editor")
    .update("formatOnSave", undefined, vscode.ConfigurationTarget.Workspace);

  // Smart Enter command/keybinding local fallback behavior.
  const smartPath = path.join(workspace, "smart.lua");
  fs.writeFileSync(smartPath, "");
  const smartDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(smartPath));
  const smartEditor = await vscode.window.showTextDocument(smartDoc);
  await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
  await waitFor("smart enter fixture language mode", async () => {
    return smartEditor.document.languageId === "pico8-lua";
  });
  await smartEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      smartEditor.document.positionAt(0),
      smartEditor.document.positionAt(smartEditor.document.getText().length),
    );
    edit.replace(fullRange, "function f()\n");
  });
  smartEditor.selection = new vscode.Selection(0, 12, 0, 12);
  await vscode.commands.executeCommand("picolsp.smartEnter");
  assert.strictEqual(smartEditor.document.getText(), "function f()\n    \nend\n");
  assert.strictEqual(smartEditor.selection.active.line, 1);
  assert.strictEqual(smartEditor.selection.active.character, 4);
  await vscode.commands.executeCommand("undo");
  assert.strictEqual(smartEditor.document.getText(), "function f()\n");

  await smartEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      smartEditor.document.positionAt(0),
      smartEditor.document.positionAt(smartEditor.document.getText().length),
    );
    edit.replace(fullRange, "function f()\n  if (x) y = 1\nend\n");
  });
  smartEditor.selection = new vscode.Selection(1, 16, 1, 16);
  await vscode.commands.executeCommand("picolsp.smartEnter");
  assert.strictEqual(smartEditor.document.getText(), "function f()\n  if (x) y = 1\n  \nend\n");
  assert.strictEqual(smartEditor.selection.active.line, 2);
  assert.strictEqual(smartEditor.selection.active.character, 2);

  // Mid-line cursor falls back to normal newline.
  await smartEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      smartEditor.document.positionAt(0),
      smartEditor.document.positionAt(smartEditor.document.getText().length),
    );
    edit.replace(fullRange, "if x then");
  });
  smartEditor.selection = new vscode.Selection(0, 3, 0, 3);
  await vscode.commands.executeCommand("picolsp.smartEnter");
  assert.strictEqual(smartEditor.document.getText(), "if \nx then");

  // Disabling smart enter falls back to normal Enter without inserting end.
  await vscode.workspace
    .getConfiguration("picolsp")
    .update("smartEnter.enabled", false, vscode.ConfigurationTarget.Workspace);
  await waitFor("smart enter setting disabled", async () => {
    return vscode.workspace.getConfiguration("picolsp", smartDoc.uri).get("smartEnter.enabled") === false;
  });
  await smartEditor.edit((edit) => {
    const fullRange = new vscode.Range(
      smartEditor.document.positionAt(0),
      smartEditor.document.positionAt(smartEditor.document.getText().length),
    );
    edit.replace(fullRange, "if x then");
  });
  smartEditor.selection = new vscode.Selection(0, 9, 0, 9);
  await vscode.commands.executeCommand("picolsp.smartEnter");
  assert(!smartEditor.document.getText().includes("end"), "disabled smart enter inserted end");
  assert(smartEditor.document.getText().startsWith("if x then\n"));
  assert.strictEqual(smartEditor.selection.active.line, 1);
  await vscode.workspace
    .getConfiguration("picolsp")
    .update("smartEnter.enabled", undefined, vscode.ConfigurationTarget.Workspace);

  // Server helper responses/fallbacks at the command level using a temporary
  // override of the running client's sendRequest and editing capability.
  const client = api.client;
  assert(client && client.initializeResult, "client initializeResult missing");
  const caps = client.initializeResult.capabilities;
  let experimental = caps.experimental;
  if (typeof experimental === "string") {
    experimental = JSON.parse(experimental);
    caps.experimental = experimental;
  }
  if (!experimental || typeof experimental !== "object") {
    experimental = {};
    caps.experimental = experimental;
  }
  if (!experimental.picolsp || typeof experimental.picolsp !== "object") {
    experimental.picolsp = {};
  }
  const originalEditingCapability = experimental.picolsp.editing;
  experimental.picolsp.editing = { versions: [1] };
  assert.strictEqual(api.manager.supportsEditing, true, "editing capability injection failed");
  const originalSendRequest = client.sendRequest;
  const setSmartText = async (text, line = 0, character = text.length) => {
    await smartEditor.edit((edit) => {
      const fullRange = new vscode.Range(
        smartEditor.document.positionAt(0),
        smartEditor.document.positionAt(smartEditor.document.getText().length),
      );
      edit.replace(fullRange, text);
    });
    smartEditor.selection = new vscode.Selection(line, character, line, character);
  };
  const helperScenarios = [
    { name: "pass", response: { protocolVersion: 1, status: "pass" }, expect: "no-end" },
    { name: "malformed", response: { protocolVersion: 99, status: "apply" }, expect: "local-end" },
    { name: "error", error: new Error("mock helper failure"), expect: "local-end" },
    { name: "timeout", hang: true, expect: "local-end" },
    {
      name: "apply",
      response: {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: {
              start: { line: 0, character: 9 },
              end: { line: 0, character: 9 },
            },
            newText: "\n    \nend",
          },
        ],
        cursor: { line: 1, character: 4 },
      },
      expect: "server-apply",
    },
  ];
  for (const scenario of helperScenarios) {
    client.sendRequest = async (method, ...args) => {
      if (method !== "picolsp/enter") {
        return originalSendRequest.call(client, method, ...args);
      }
      if (scenario.hang) {
        return new Promise(() => {});
      }
      if (scenario.error) {
        throw scenario.error;
      }
      return scenario.response;
    };
    await setSmartText("if x then");
    await vscode.commands.executeCommand("picolsp.smartEnter");
    if (scenario.expect === "no-end") {
      assert(
        !smartEditor.document.getText().includes("end"),
        `helper ${scenario.name}: authoritative pass inserted end`,
      );
      assert(smartEditor.document.getText().startsWith("if x then\n"));
    } else if (scenario.expect === "server-apply") {
      assert.strictEqual(
        smartEditor.document.getText(),
        "if x then\n    \nend",
        `helper ${scenario.name}: server apply result`,
      );
      assert.strictEqual(smartEditor.selection.active.line, 1);
      assert.strictEqual(smartEditor.selection.active.character, 4);
    } else {
      assert(
        smartEditor.document.getText().includes("end"),
        `helper ${scenario.name}: local fallback did not insert end`,
      );
    }
  }
  // Stale response: document changes while the helper request is in flight.
  client.sendRequest = async (method, ...args) => {
    if (method !== "picolsp/enter") {
      return originalSendRequest.call(client, method, ...args);
    }
    await setSmartText("while x do", 0, 10);
    return {
      protocolVersion: 1,
      status: "apply",
      edits: [
        {
          range: {
            start: { line: 0, character: 9 },
            end: { line: 0, character: 9 },
          },
          newText: "\n  \nend",
        },
      ],
      cursor: { line: 1, character: 2 },
    };
  };
  await setSmartText("if x then");
  await vscode.commands.executeCommand("picolsp.smartEnter");
  assert(
    smartEditor.document.getText().includes("while x do\n") &&
      smartEditor.document.getText().includes("end"),
    "stale helper response did not fall back to local classifier",
  );
  client.sendRequest = originalSendRequest;
  if (originalEditingCapability === undefined) {
    delete experimental.picolsp.editing;
  } else {
    experimental.picolsp.editing = originalEditingCapability;
  }

  // Plain Lua buffers are excluded even if the command is invoked directly.
  const plainSmartPath = path.join(workspace, "plain-smart.lua");
  fs.writeFileSync(plainSmartPath, "if (x) y = 1");
  const plainSmartDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(plainSmartPath));
  const plainSmartEditor = await vscode.window.showTextDocument(plainSmartDoc);
  assert.strictEqual(plainSmartEditor.document.languageId, "lua");
  plainSmartEditor.selection = new vscode.Selection(0, 12, 0, 12);
  await vscode.commands.executeCommand("picolsp.smartEnter");
  assert(!plainSmartDoc.getText().includes("end"), "plain lua smart enter inserted end");
  assert(plainSmartDoc.getText().startsWith("if (x) y = 1\n"));

  // Phase 12 P8SCII glyph completion in code, strings, and comments for both
  // PICO-8 language IDs. Glyph assertions are gated until the configured test
  // server includes Phase 12 support.
  const glyphPath = path.join(workspace, "glyph.p8");
  fs.writeFileSync(
    glyphPath,
    "pico-8 cartridge // http://www.pico-8.com\nversion 43\n__lua__\nbtn(p8-u\n-- p8-u\nlocal s = \"p8-u\"\n",
  );
  const glyphDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(glyphPath));
  const glyphEditor = await vscode.window.showTextDocument(glyphDoc);
  assert.strictEqual(glyphDoc.languageId, "pico8");
  await waitFor("glyph cart snapshot", async () => {
    return api.snapshots.find((snap) => snap.unit.uri === glyphDoc.uri.toString());
  });
  const completionAt = async (doc, line, character) => {
    return vscode.commands.executeCommand(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(line, character),
    );
  };
  const glyphItemsAt = async (doc, line, character) => {
    return completionItems(await completionAt(doc, line, character));
  };
  const rangeForItem = (item) => {
    if (item.range && item.range.replacing) {
      return item.range.replacing;
    }
    if (item.range && item.range.start) {
      return item.range;
    }
    if (item.textEdit && item.textEdit.range) {
      return item.textEdit.range;
    }
    return undefined;
  };
  const assertGlyphItem = async (doc, line, character, startCharacter, label) => {
    const items = await glyphItemsAt(doc, line, character);
    const glyph = items.find(isGlyphCompletion);
    assert(glyph, `${label}: glyph completion missing (${items.map((i) => i.label).join(", ")})`);
    assert.strictEqual(glyph.kind, vscode.CompletionItemKind.Snippet, `${label}: kind`);
    assert.strictEqual(glyph.filterText, "p8-up", `${label}: filterText`);
    assert.strictEqual(glyph.sortText, "6:p8-up", `${label}: sortText`);
    assert.strictEqual(glyph.insertText, "⬆️", `${label}: insertText`);
    assert(String(glyph.detail).includes("P8SCII 148"), `${label}: detail`);
    const documentation =
      typeof glyph.documentation === "string" ? glyph.documentation : glyph.documentation?.value;
    assert(documentation && documentation.includes("p8-up") && documentation.includes("chr(148)"), `${label}: docs`);
    const range = rangeForItem(glyph);
    assert(range, `${label}: missing replacement range`);
    assert.strictEqual(range.start.line, line, `${label}: range start line`);
    assert.strictEqual(range.end.line, line, `${label}: range end line`);
    assert.strictEqual(range.start.character, startCharacter, `${label}: range start`);
    assert.strictEqual(range.end.character, character, `${label}: range end`);
    assert.strictEqual(items.length, 1, `${label}: expected glyph-only completion, got ${items.map((i) => i.label).join(", ")}`);
  };
  const initialGlyphItems = await glyphItemsAt(glyphDoc, 3, 8);
  if (!initialGlyphItems.some(isGlyphCompletion)) {
    console.log(
      "Configured PicoLSP test server does not include Phase 12 glyph completion; skipping glyph-specific assertions",
    );
  } else {
    await assertGlyphItem(glyphDoc, 3, 8, 4, "pico8 glyph code");
    await assertGlyphItem(glyphDoc, 4, 7, 3, "pico8 glyph comment");
    await assertGlyphItem(glyphDoc, 5, 15, 11, "pico8 glyph string");

    const glyphLuaPath = path.join(workspace, "glyph.lua");
    fs.writeFileSync(glyphLuaPath, "-- p8-u\nlocal s = \"p8-u\"\nbtn(p8-u\n");
    const glyphLuaDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(glyphLuaPath));
    await vscode.window.showTextDocument(glyphLuaDoc);
    await vscode.commands.executeCommand("picolsp.enableForCurrentFile");
    await waitFor("glyph pico8-lua language mode", async () => {
      return glyphLuaDoc.languageId === "pico8-lua";
    });
    await waitFor("glyph standalone snapshot", async () => {
      return api.snapshots.find((snap) => snap.unit.uri === glyphLuaDoc.uri.toString());
    });
    await assertGlyphItem(glyphLuaDoc, 0, 7, 3, "pico8-lua glyph comment");
    await assertGlyphItem(glyphLuaDoc, 1, 15, 11, "pico8-lua glyph string");
    await assertGlyphItem(glyphLuaDoc, 2, 8, 4, "pico8-lua glyph code");
  }
  void glyphEditor;

  // Restart command recreates the client and snapshots still arrive.
  await vscode.commands.executeCommand("picolsp.restartServer");
  await waitFor("client restarted with snapshots", async () => {
    return api.manager.running && api.snapshots.length > 0;
  });

  // Disabling the custom hook omits custom capability/status but standard LSP
  // code lens remains available as complete budget fallback.
  const configuration = vscode.workspace.getConfiguration("picolsp");
  await configuration.update("experimental.budgetNotifications", false, vscode.ConfigurationTarget.Workspace);
  await waitFor("config-disabled client restart", async () => {
    return (
      api.manager.running &&
      api.compatibility &&
      api.compatibility.customEnabled === false &&
      api.compatibility.reason === "config-disabled"
    );
  });
  const reopenedGame = await vscode.workspace.openTextDocument(gameUri);
  await vscode.window.showTextDocument(reopenedGame);
  await waitFor("custom status hidden when disabled", async () => {
    return api.activeStatusText === undefined;
  });
  const lenses = await vscode.commands.executeCommand(
    "vscode.executeCodeLensProvider",
    gameUri,
  );
  assert(Array.isArray(lenses) && lenses.length > 0, "standard code lens budget feedback missing when custom hook disabled");

  // Older server binary produces a clear compatibility failure while keeping
  // standard LSP features enabled.
  const oldServerPath = process.env.PICOLSP_TEST_OLD_SERVER;
  assert(oldServerPath, "PICOLSP_TEST_OLD_SERVER is required");
  await configuration.update(
    "experimental.budgetNotifications",
    true,
    vscode.ConfigurationTarget.Workspace,
  );
  await waitFor("custom protocol re-enabled", async () => {
    return api.manager.running && api.compatibility && api.compatibility.customEnabled === true;
  });
  await configuration.update("binaryPath", oldServerPath, vscode.ConfigurationTarget.Workspace);
  await waitFor("old-server compatibility check", async () => {
    return (
      api.manager.running &&
      api.compatibility &&
      api.compatibility.reason === "server-too-old" &&
      api.compatibility.customEnabled === false &&
      api.compatibility.serverVersion === "0.4.0"
    );
  });
  const oldGame = await vscode.workspace.openTextDocument(gameUri);
  await vscode.window.showTextDocument(oldGame);
  const oldLenses = await waitFor("standard code lens with old server", async () => {
    const result = await vscode.commands.executeCommand(
      "vscode.executeCodeLensProvider",
      gameUri,
    );
    return Array.isArray(result) && result.length > 0 ? result : undefined;
  });
  assert(oldLenses.length > 0, "standard LSP fallback missing for old server");
  await waitFor("old server custom status hidden", async () => {
    return api.activeStatusText === undefined;
  });

  if (process.env.PICOLSP_TEST_RESULT) {
    fs.writeFileSync(process.env.PICOLSP_TEST_RESULT, "PICO_LSP_SMOKE_OK\n");
  }
  console.log("PicoLSP extension-host smoke test passed");
}

module.exports = { run };
