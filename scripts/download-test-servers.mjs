#!/usr/bin/env node
// Download released PicoLSP server binaries used by real-server integration
// tests: the extension's pinned current server and the previous server release
// used to exercise compatibility fallback.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchVerifiedServerRelease } from "./server-release.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionRoot = path.resolve(here, "..");
const OLD_SERVER_VERSION = "0.4.0";

function usage() {
  console.log(`usage: node scripts/download-test-servers.mjs [options]

Options:
  --dest-dir <dir>   Output directory (default test-bin)
  --help             Show this help`);
}

function readSettingsConstant(name) {
  const settingsPath = path.join(extensionRoot, "src", "settings.ts");
  const source = fs.readFileSync(settingsPath, "utf8");
  const match = new RegExp(`^export const ${name} = "([^"]+)";$`, "m").exec(source);
  if (!match) {
    throw new Error(`could not read ${name} from src/settings.ts`);
  }
  return match[1];
}

function parseArgs(argv) {
  const opts = { destDir: path.join(extensionRoot, "test-bin") };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--dest-dir") {
      const value = argv[i + 1];
      if (value === undefined || value === "" || value.startsWith("-")) {
        throw new Error("missing value for --dest-dir");
      }
      opts.destDir = path.resolve(process.cwd(), value);
      i++;
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return opts;
}

function hostTarget() {
  const goos =
    process.platform === "win32"
      ? "windows"
      : process.platform === "linux"
        ? "linux"
        : process.platform === "darwin"
          ? "darwin"
          : undefined;
  const goarch =
    process.arch === "x64"
      ? "amd64"
      : process.arch === "arm64"
        ? "arm64"
        : undefined;
  if (!goos || !goarch) {
    throw new Error(
      `unsupported host platform/architecture: ${process.platform}/${process.arch}`,
    );
  }
  return { goos, goarch };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const currentVersion = readSettingsConstant("PINNED_SERVER_VERSION");
  const { goos, goarch } = hostTarget();
  const exeName = goos === "windows" ? "picolsp.exe" : "picolsp";

  for (const version of [currentVersion, OLD_SERVER_VERSION]) {
    const workDir = fs.mkdtempSync(
      path.join(os.tmpdir(), `picolsp-test-server-${version}-`),
    );
    try {
      const { binaryPath } = await fetchVerifiedServerRelease(
        version,
        goos,
        goarch,
        workDir,
      );
      const destDir = path.join(opts.destDir, version);
      fs.rmSync(destDir, { recursive: true, force: true });
      fs.mkdirSync(destDir, { recursive: true });
      const destPath = path.join(destDir, exeName);
      fs.copyFileSync(binaryPath, destPath);
      if (goos !== "windows") {
        fs.chmodSync(destPath, 0o755);
      }
      console.log(`saved PicoLSP ${version} (${goos}/${goarch}) -> ${destPath}`);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(
    `test server download failed: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
