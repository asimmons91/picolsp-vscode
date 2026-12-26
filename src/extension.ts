import * as vscode from "vscode";

import { breakdownMarkdown } from "./breakdown";
import { PicolspClientManager, readWorkspaceConfig } from "./client";
import { EXTENSION_VERSION, NormalizedExtensionConfig } from "./settings";
import {
  EnterPosition,
  EnterTextEdit,
  isSmartEnterLanguage,
  normalizeSmartEnterOptions,
  planSmartEnter,
  SmartEnterOptions,
  validateEnterResponse,
} from "./smartEnter";
import {
  BudgetSnapshot,
  compactStatusText,
  selectActiveContext,
  snapshotLevel,
} from "./status";

const DOCUMENTATION_URL = "https://github.com/asimmons91/picolsp-vscode#readme";
const ENTER_TIMEOUT_MS = 100;

let manager: PicolspClientManager | undefined;

interface SmartEnterCandidate {
  line: number;
  character: number;
  lineText: string;
}

function documentLines(document: vscode.TextDocument): string[] {
  const lines: string[] = [];
  for (let i = 0; i < document.lineCount; i += 1) {
    lines.push(document.lineAt(i).text);
  }
  return lines;
}

function smartEnterCandidate(editor: vscode.TextEditor): SmartEnterCandidate | undefined {
  if (!isSmartEnterLanguage(editor.document.languageId)) {
    return undefined;
  }
  if (editor.selections.length !== 1 || !editor.selection.isEmpty) {
    return undefined;
  }
  const pos = editor.selection.active;
  if (pos.line < 0 || pos.line >= editor.document.lineCount) {
    return undefined;
  }
  const line = editor.document.lineAt(pos.line);
  if (pos.character < 0 || pos.character > line.text.length) {
    return undefined;
  }
  if (!/^[ \t]*$/.test(line.text.slice(pos.character))) {
    return undefined;
  }
  return { line: pos.line, character: pos.character, lineText: line.text };
}

function editorSmartEnterOptions(editor: vscode.TextEditor): SmartEnterOptions {
  const options = editor.options;
  const rawTabSize = typeof options.tabSize === "number" ? options.tabSize : Number(options.tabSize);
  const tabSize = Number.isFinite(rawTabSize) && rawTabSize > 0 ? rawTabSize : 4;
  const insertSpaces = typeof options.insertSpaces === "boolean" ? options.insertSpaces : true;
  return normalizeSmartEnterOptions({ tabSize, insertSpaces });
}

async function runDefaultNewline(): Promise<void> {
  if (!vscode.window.activeTextEditor) {
    return;
  }
  await vscode.commands.executeCommand("default:type", { text: "\n" });
}

async function applyEnterPlan(
  editor: vscode.TextEditor,
  plan: { edits: EnterTextEdit[]; cursor: EnterPosition },
): Promise<boolean> {
  const applied = await editor.edit(
    (builder) => {
      for (const edit of plan.edits) {
        const range = new vscode.Range(
          edit.range.start.line,
          edit.range.start.character,
          edit.range.end.line,
          edit.range.end.character,
        );
        builder.replace(range, edit.newText.replace(/\r\n?/g, "\n"));
      }
    },
    { undoStopBefore: true, undoStopAfter: false },
  );
  if (!applied) {
    return false;
  }
  const cursor = new vscode.Position(plan.cursor.line, plan.cursor.character);
  editor.selection = new vscode.Selection(cursor, cursor);
  return true;
}

function editorUnchanged(
  editor: vscode.TextEditor,
  version: number,
  line: number,
  character: number,
): boolean {
  if (vscode.window.activeTextEditor !== editor || editor.document.version !== version) {
    return false;
  }
  if (editor.selections.length !== 1 || !editor.selection.isEmpty) {
    return false;
  }
  const pos = editor.selection.active;
  return pos.line === line && pos.character === character;
}

async function requestServerEnter(
  clientManager: PicolspClientManager,
  editor: vscode.TextEditor,
  candidate: SmartEnterCandidate,
  options: SmartEnterOptions,
): Promise<{ kind: "ok"; value: unknown } | { kind: "error" } | { kind: "timeout" }> {
  const client = clientManager.client;
  if (!client) {
    return { kind: "error" };
  }
  const params = {
    textDocument: {
      uri: editor.document.uri.toString(),
      version: editor.document.version,
    },
    position: { line: candidate.line, character: candidate.character },
    options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const request = Promise.resolve(client.sendRequest<unknown>("picolsp/enter", params)).then(
    (value) => ({ kind: "ok" as const, value }),
    () => ({ kind: "error" as const }),
  );
  const timeout = new Promise<{ kind: "timeout" }>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "timeout" }), ENTER_TIMEOUT_MS);
  });
  const outcome = await Promise.race([request, timeout]);
  if (timer !== undefined) {
    clearTimeout(timer);
  }
  return outcome;
}

async function executeSmartEnter(
  clientManager: PicolspClientManager,
  output: vscode.LogOutputChannel,
): Promise<void> {
  try {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }
    if (!readWorkspaceConfig(editor.document.uri).smartEnter) {
      await runDefaultNewline();
      return;
    }
    const candidate = smartEnterCandidate(editor);
    if (!candidate) {
      await runDefaultNewline();
      return;
    }
    const options = editorSmartEnterOptions(editor);
    if (clientManager.supportsEditing) {
      const version = editor.document.version;
      const outcome = await requestServerEnter(clientManager, editor, candidate, options);
      if (outcome.kind === "ok" && editorUnchanged(editor, version, candidate.line, candidate.character)) {
        const validated = validateEnterResponse(outcome.value, documentLines(editor.document));
        if (validated.status === "pass") {
          await runDefaultNewline();
          return;
        }
        if (validated.status === "apply" && (await applyEnterPlan(editor, validated))) {
          return;
        }
      }
    }
    const active = vscode.window.activeTextEditor;
    if (!active) {
      return;
    }
    if (!readWorkspaceConfig(active.document.uri).smartEnter) {
      await runDefaultNewline();
      return;
    }
    const current = smartEnterCandidate(active);
    if (!current) {
      await runDefaultNewline();
      return;
    }
    const localOptions = editorSmartEnterOptions(active);
    const localPlan = planSmartEnter(
      active.document.getText(),
      active.document.languageId === "pico8",
      current.line,
      current.character,
      localOptions,
    );
    if (localPlan.status === "apply" && (await applyEnterPlan(active, localPlan))) {
      return;
    }
    await runDefaultNewline();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.debug(`smart enter fallback: ${message}`);
    try {
      await runDefaultNewline();
    } catch {
      // Normal Enter failed too; avoid user-facing per-Enter errors.
    }
  }
}

function configsNeedRestart(previous: NormalizedExtensionConfig, next: NormalizedExtensionConfig): boolean {
  return (
    previous.binaryPath !== next.binaryPath ||
    previous.serverUpdatePolicy !== next.serverUpdatePolicy ||
    previous.attachToLua !== next.attachToLua ||
    previous.server.experimental.budgetNotifications !==
      next.server.experimental.budgetNotifications
  );
}

export async function activate(context: vscode.ExtensionContext): Promise<Record<string, unknown>> {
  const output = vscode.window.createOutputChannel("PicoLSP", { log: true });
  context.subscriptions.push(output);
  output.info(`Activating PicoLSP extension ${EXTENSION_VERSION} (target PICO-8 0.2.7)`);

  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  );
  statusBarItem.name = "PicoLSP Budget";
  statusBarItem.command = "picolsp.showBudgetBreakdown";
  context.subscriptions.push(statusBarItem);

  let activeStatusText: string | undefined;

  const currentConfig = (resource?: vscode.Uri): NormalizedExtensionConfig =>
    readWorkspaceConfig(resource);

  const updateStatusBar = (): void => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !manager || !manager.customEnabled) {
      statusBarItem.hide();
      activeStatusText = undefined;
      return;
    }
    const uri = editor.document.uri.toString();
    const contextSelection = selectActiveContext(manager.store.all(), uri);
    if (!contextSelection) {
      statusBarItem.hide();
      activeStatusText = undefined;
      return;
    }
    activeStatusText = compactStatusText(
      contextSelection.primary,
      contextSelection.parents,
    );
    statusBarItem.text = activeStatusText;
    statusBarItem.command = "picolsp.showBudgetBreakdown";
    const markdown = breakdownMarkdown(contextSelection.snapshots, uri);
    statusBarItem.tooltip = new vscode.MarkdownString(markdown);
    const level = snapshotLevel(contextSelection.primary);
    if (level === "limit") {
      statusBarItem.backgroundColor = new vscode.ThemeColor(
        "statusBarItem.errorBackground",
      );
    } else if (level === "warning") {
      statusBarItem.backgroundColor = new vscode.ThemeColor(
        "statusBarItem.warningBackground",
      );
    } else {
      statusBarItem.backgroundColor = undefined;
    }
    statusBarItem.show();
  };

  const clientManager = new PicolspClientManager(context, output, updateStatusBar);
  manager = clientManager;

  const register = (command: string, handler: (...args: unknown[]) => unknown): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, async (...args: unknown[]) => {
        try {
          return await handler(...args);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          output.error(`Command ${command} failed: ${message}`);
          void vscode.window.showErrorMessage(`PicoLSP: ${message}`);
          return undefined;
        }
      }),
    );
  };

  register("picolsp.restartServer", async () => {
    output.info("Restarting PicoLSP language server (command)");
    await clientManager.restart();
  });

  register("picolsp.updateServer", async () => {
    return await clientManager.updateServer();
  });

  register("picolsp.showLogs", () => {
    output.show(true);
  });

  register("picolsp.showBudgetBreakdown", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage("PicoLSP: no active editor.");
      return;
    }
    if (!clientManager.running || !clientManager.customEnabled) {
      void vscode.window.showInformationMessage(
        "PicoLSP: the custom budget protocol is not active for the language server.",
      );
      return;
    }
    const uri = editor.document.uri.toString();
    const selection = selectActiveContext(clientManager.store.all(), uri);
    if (!selection) {
      void vscode.window.showInformationMessage(
        "PicoLSP: no PICO-8 budget context for this file.",
      );
      return;
    }
    const markdown = breakdownMarkdown(selection.snapshots, uri);
    const doc = await vscode.workspace.openTextDocument({
      language: "markdown",
      content: markdown,
    });
    await vscode.window.showTextDocument(doc, { preview: false });
  });

  register("picolsp.showVersionInfo", () => {
    const lines = clientManager.versionInfoLines();
    lines.forEach((line) => output.info(line));
    void vscode.window.showInformationMessage(lines.join("\n"));
    return lines;
  });

  register("picolsp.openDocumentation", async () => {
    await vscode.env.openExternal(vscode.Uri.parse(DOCUMENTATION_URL));
  });

  register("picolsp.enableForCurrentFile", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage("PicoLSP: no active editor.");
      return;
    }
    const languageId = editor.document.languageId;
    if (languageId !== "lua") {
      if (languageId === "pico8-lua") {
        void vscode.window.showInformationMessage(
          "PicoLSP: this file is already in PICO-8 Lua mode.",
        );
        return;
      }
      void vscode.window.showWarningMessage(
        "PicoLSP: 'Enable for this Lua File' is only available for Lua files.",
      );
      return;
    }
    await vscode.languages.setTextDocumentLanguage(editor.document, "pico8-lua");
    output.info(`Enabled pico8-lua language mode for ${editor.document.uri.toString()}`);
    await clientManager.pull(editor.document.uri.toString());
  });

  context.subscriptions.push(
    vscode.commands.registerCommand("picolsp.smartEnter", async () => {
      await executeSmartEnter(clientManager, output);
    }),
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => {
      updateStatusBar();
      void clientManager.pullActiveEditor();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(async () => {
      await clientManager.restart();
    }),
  );

  let lastConfig = currentConfig();
  let configQueue: Promise<void> = Promise.resolve();
  const affectsPicolsp = (event: vscode.ConfigurationChangeEvent): boolean => {
    if (event.affectsConfiguration("picolsp")) {
      return true;
    }
    return (vscode.workspace.workspaceFolders ?? []).some((folder) =>
      event.affectsConfiguration("picolsp", folder.uri),
    );
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!affectsPicolsp(event)) {
        return;
      }
      configQueue = configQueue
        .then(async () => {
          const nextConfig = currentConfig();
          if (configsNeedRestart(lastConfig, nextConfig)) {
            lastConfig = nextConfig;
            output.info("PicoLSP configuration change requires server restart");
            await clientManager.restart();
            void clientManager.checkForServerUpdate();
          } else {
            lastConfig = nextConfig;
            await clientManager.notifyConfigurationChanged();
          }
          updateStatusBar();
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          output.error(`PicoLSP configuration update failed: ${message}`);
        });
    }),
  );

  await clientManager.start();
  updateStatusBar();
  void clientManager.checkForServerUpdate();
  if (vscode.window.activeTextEditor) {
    void clientManager.pullActiveEditor();
  }

  const snapshots = (): BudgetSnapshot[] => clientManager.store.all();

  return {
    get client() {
      return clientManager.client;
    },
    get compatibility() {
      return clientManager.compatibility;
    },
    get resolution() {
      return clientManager.resolution;
    },
    get snapshots() {
      return snapshots();
    },
    get activeStatusText() {
      return activeStatusText;
    },
    get statusBarItem() {
      return statusBarItem;
    },
    get outputChannel() {
      return output;
    },
    manager: clientManager,
    updateStatusBar,
  };
}

export async function deactivate(): Promise<void> {
  if (manager) {
    const current = manager;
    manager = undefined;
    await current.stop();
  }
}
