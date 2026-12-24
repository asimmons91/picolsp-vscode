#!/usr/bin/env node
// Extension-host smoke test runner. Launches VS Code on an unpacked extension
// against released PicoLSP server binaries downloaded for local testing.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionRoot = path.resolve(here, "..", "..");
const workDir = path.join(extensionRoot, ".vscode-test");
const OLD_SERVER_VERSION = "0.4.0";

function readSettingsConstant(name) {
  const settingsPath = path.join(extensionRoot, "src", "settings.ts");
  const source = fs.readFileSync(settingsPath, "utf8");
  const match = new RegExp(`^export const ${name} = "([^"]+)";$`, "m").exec(source);
  if (!match) {
    throw new Error(`could not read ${name} from src/settings.ts`);
  }
  return match[1];
}

function wrapWithXvfb() {
  if (process.platform !== "linux" || process.env.DISPLAY || process.env.PICOLSP_XVFB_ACTIVE) {
    return false;
  }
  if (spawnSync("which", ["xvfb-run"]).status !== 0) {
    return false;
  }
  const result = spawnSync("xvfb-run", ["-a", process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, PICOLSP_XVFB_ACTIVE: "1" },
  });
  process.exit(result.status ?? 1);
}

function resolveServer(envName, version) {
  const exeName = process.platform === "win32" ? "picolsp.exe" : "picolsp";
  const fallback = path.join(extensionRoot, "test-bin", version, exeName);
  const resolved = process.env[envName] || fallback;
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `missing PicoLSP ${version} test server at ${resolved}; run "npm run download:test-servers" first or set ${envName}`,
    );
  }
  return resolved;
}

async function main() {
  if (wrapWithXvfb()) {
    return;
  }
  const currentVersion = readSettingsConstant("PINNED_SERVER_VERSION");
  const serverPath = resolveServer("PICOLSP_TEST_SERVER", currentVersion);
  const oldServerPath = resolveServer("PICOLSP_TEST_OLD_SERVER", OLD_SERVER_VERSION);

  fs.mkdirSync(workDir, { recursive: true });
  const workspaceDir = path.join(workDir, "workspace");
  fs.rmSync(workspaceDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(workspaceDir, ".vscode"), { recursive: true });
  fs.writeFileSync(
    path.join(workspaceDir, "game.p8"),
    "pico-8 cartridge // http://www.pico-8.com\nversion 43\n__lua__\nx=1\n#include lib.lua\n",
  );
  fs.writeFileSync(
    path.join(workspaceDir, "lib.lua"),
    "function helper()\n  return 1\nend\n",
  );
  fs.writeFileSync(path.join(workspaceDir, "lone.lua"), "q=2\n");
  fs.writeFileSync(
    path.join(workspaceDir, ".vscode", "settings.json"),
    JSON.stringify(
      {
        "picolsp.binaryPath": serverPath,
        "picolsp.budget.warningThreshold": 95,
        "picolsp.trace.server": "off",
        "editor.formatOnSave": true,
      },
      null,
      2,
    ) + "\n",
  );

  console.log("building extension bundle");
  const build = spawnSync(process.execPath, [path.join(extensionRoot, "esbuild.mjs")], {
    cwd: extensionRoot,
    stdio: "inherit",
  });
  if (build.status !== 0) {
    throw new Error(`extension build failed (exit ${build.status})`);
  }

  const systemCode =
    process.platform === "linux" && fs.existsSync("/usr/share/code/code")
      ? "/usr/share/code/code"
      : undefined;
  const options = {
    extensionDevelopmentPath: extensionRoot,
    extensionTestsPath: path.join(here, "suite.js"),
    launchArgs: [
      workspaceDir,
      "--disable-extensions",
      "--disable-workspace-trust",
      "--no-sandbox",
      "--disable-gpu",
      "--skip-welcome",
      "--skip-release-notes",
    ],
    extensionTestsEnv: {
      PICOLSP_TEST_SERVER: serverPath,
      PICOLSP_TEST_OLD_SERVER: oldServerPath,
      PICOLSP_TEST_WORKSPACE: workspaceDir,
      PICOLSP_TEST_RESULT: path.join(workDir, "smoke-result.txt"),
    },
  };
  if (systemCode) {
    options.vscodeExecutablePath = systemCode;
  }
  const resultFile = options.extensionTestsEnv.PICOLSP_TEST_RESULT;
  fs.rmSync(resultFile, { force: true });
  try {
    await runTests(options);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
  if (!fs.existsSync(resultFile) || !fs.readFileSync(resultFile, "utf8").includes("PICO_LSP_SMOKE_OK")) {
    console.error("extension-host smoke test did not record a successful result");
    process.exit(1);
  }
  console.log("extension-host smoke test passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
