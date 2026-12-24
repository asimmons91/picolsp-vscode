#!/usr/bin/env node
// Package six platform-specific PicoLSP VSIXs using checksum-verified server
// release archives from asimmons91/picolsp.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchVerifiedServerRelease } from "./server-release.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionRoot = path.resolve(here, "..");
const packageJson = JSON.parse(fs.readFileSync(path.join(extensionRoot, "package.json"), "utf8"));
const extensionVersion = packageJson.version;

const ALL_TARGETS = [
  { vsce: "win32-x64", goos: "windows", goarch: "amd64" },
  { vsce: "win32-arm64", goos: "windows", goarch: "arm64" },
  { vsce: "linux-x64", goos: "linux", goarch: "amd64" },
  { vsce: "linux-arm64", goos: "linux", goarch: "arm64" },
  { vsce: "darwin-x64", goos: "darwin", goarch: "amd64" },
  { vsce: "darwin-arm64", goos: "darwin", goarch: "arm64" },
];

function usage() {
  console.log(`usage: node scripts/package-targets.mjs [options]

Downloads and checksum-verifies released PicoLSP server archives from
https://github.com/asimmons91/picolsp/releases.

Options:
  --release                Accepted for compatibility; release downloads are always used
  --server-version <ver>   Server release version to bundle (default ${extensionVersion})
  --targets <a,b>          Comma-separated subset of VSIX targets
  --out-dir <dir>          Output directory for VSIX files (default artifacts)
  --skip-extension-build   Do not rebuild dist/extension.js
  --pre-release            Pass --pre-release to vsce
  --help                   Show this help`);
}

function takeValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("-")) {
    throw new Error(`missing value for ${flag}`);
  }
  return value;
}

function validateServerVersion(version) {
  const match = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(version);
  if (!match) {
    throw new Error(`invalid server version: ${version}`);
  }
  for (const part of [match[2], match[3]]) {
    if (part && (part.includes("..") || part.startsWith(".") || part.endsWith("."))) {
      throw new Error(`invalid server version: ${version}`);
    }
  }
}

function parseArgs(argv) {
  const opts = {
    serverVersion: extensionVersion,
    targets: ALL_TARGETS.map((t) => t.vsce),
    outDir: path.join(extensionRoot, "artifacts"),
    skipExtensionBuild: false,
    preRelease: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--release":
        // Release downloads are the only supported mode in the standalone
        // repository; keep accepting the old flag for compatibility.
        break;
      case "--server-version":
        opts.serverVersion = takeValue(argv, i, arg);
        i++;
        break;
      case "--targets": {
        const value = takeValue(argv, i, arg);
        i++;
        opts.targets = value.split(",").filter(Boolean);
        if (opts.targets.length === 0) {
          throw new Error(`missing value for ${arg}`);
        }
        break;
      }
      case "--out-dir":
        opts.outDir = path.resolve(process.cwd(), takeValue(argv, i, arg));
        i++;
        break;
      case "--skip-extension-build":
        opts.skipExtensionBuild = true;
        break;
      case "--pre-release":
        opts.preRelease = true;
        break;
      case "--help":
      case "-h":
        usage();
        process.exit(0);
        break;
      default:
        throw new Error(`unknown option: ${arg}`);
    }
  }
  validateServerVersion(opts.serverVersion);
  for (const target of opts.targets) {
    if (!ALL_TARGETS.some((t) => t.vsce === target)) {
      throw new Error(`unsupported target: ${target}`);
    }
  }
  return opts;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    ...options,
  });
  if (result.status !== 0) {
    const detail = options.capture ? `\n${result.stdout ?? ""}${result.stderr ?? ""}` : "";
    throw new Error(`${command} ${args.join(" ")} failed (exit ${result.status})${detail}`);
  }
  return result;
}

function binaryPathFor(target) {
  return path.join(extensionRoot, "bin", target.vsce, target.goos === "windows" ? "picolsp.exe" : "picolsp");
}

async function downloadServerBinary(target, version, workDir) {
  const { binaryPath } = await fetchVerifiedServerRelease(
    version,
    target.goos,
    target.goarch,
    workDir,
  );
  const out = binaryPathFor(target);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(binaryPath, out);
  if (target.goos !== "windows") {
    fs.chmodSync(out, 0o755);
  }
  return out;
}

function stageExtension(target, outDir) {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), `picolsp-vsix-${target.vsce}-`));
  const copy = (relative) => {
    const src = path.join(extensionRoot, relative);
    const dest = path.join(stageDir, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(src, dest, { recursive: true });
  };
  for (const relative of [
    "dist",
    "syntaxes",
    "language-configuration.json",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
  ]) {
    copy(relative);
  }
  const exeName = target.goos === "windows" ? "picolsp.exe" : "picolsp";
  const binSource = binaryPathFor(target);
  if (!fs.existsSync(binSource)) {
    throw new Error(`missing server binary ${binSource}; download it first`);
  }
  const binDest = path.join(stageDir, "bin", target.vsce, exeName);
  fs.mkdirSync(path.dirname(binDest), { recursive: true });
  fs.copyFileSync(binSource, binDest);
  if (target.goos !== "windows") {
    fs.chmodSync(binDest, 0o755);
  }
  const stagedManifest = structuredClone(packageJson);
  delete stagedManifest.scripts;
  fs.writeFileSync(path.join(stageDir, "package.json"), JSON.stringify(stagedManifest, null, 2) + "\n");
  fs.mkdirSync(outDir, { recursive: true });
  const vsixName = `picolsp-${extensionVersion}-${target.vsce}.vsix`;
  const outPath = path.join(outDir, vsixName);
  const vscePackageRoot = path.join(extensionRoot, "node_modules", "@vscode", "vsce");
  const vsceManifest = JSON.parse(
    fs.readFileSync(path.join(vscePackageRoot, "package.json"), "utf8"),
  );
  const vsceBin =
    typeof vsceManifest.bin === "string"
      ? vsceManifest.bin
      : vsceManifest.bin?.vsce;
  if (!vsceBin) {
    throw new Error("could not locate the @vscode/vsce CLI entrypoint");
  }
  const vsceEntrypoint = path.join(vscePackageRoot, vsceBin);
  const args = [
    "package",
    "--no-dependencies",
    "--allow-missing-repository",
    "--target",
    target.vsce,
    "--out",
    outPath,
  ];
  if (optsPreRelease) {
    args.push("--pre-release");
  }
  run(process.execPath, [vsceEntrypoint, ...args], { cwd: stageDir });
  fs.rmSync(stageDir, { recursive: true, force: true });
  console.log(`packaged ${vsixName}`);
  return outPath;
}

let optsPreRelease = false;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  optsPreRelease = opts.preRelease;
  if (!opts.skipExtensionBuild) {
    console.log("building extension bundle");
    run(process.execPath, [path.join(extensionRoot, "esbuild.mjs")], { cwd: extensionRoot });
  }
  const selected = ALL_TARGETS.filter((t) => opts.targets.includes(t.vsce));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "picolsp-packaging-"));
  try {
    for (const target of selected) {
      await downloadServerBinary(target, opts.serverVersion, workDir);
    }
    const outputs = [];
    for (const target of selected) {
      outputs.push(stageExtension(target, opts.outDir));
    }
    console.log(`\nPackaged ${outputs.length} VSIX file(s):`);
    for (const out of outputs) {
      console.log(`  ${out}`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`packaging failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
