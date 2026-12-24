// Download and checksum-verify released PicoLSP server binaries.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { extractArchive } from "./archive.mjs";

export const SERVER_RELEASE_BASE =
  "https://github.com/asimmons91/picolsp/releases/download";

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function parseChecksums(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})[ \t]+(.+)$/.exec(line);
    if (match) {
      out.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return out;
}

export async function download(url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`GET ${url} failed: ${response.status} ${response.statusText}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export function serverAssetName(version, goos, goarch) {
  const ext = goos === "windows" ? ".zip" : ".tar.gz";
  return `picolsp_${version}_${goos}_${goarch}${ext}`;
}

/**
 * Download checksums.txt and the matching server archive for a release,
 * verify SHA-256 checksums, extract it into workDir, and return the extracted
 * server binary path.
 */
export async function fetchVerifiedServerRelease(version, goos, goarch, workDir) {
  const asset = serverAssetName(version, goos, goarch);
  const base = `${SERVER_RELEASE_BASE}/v${version}/`;
  console.log(`downloading PicoLSP server release asset ${asset}`);
  const checksums = parseChecksums(
    (await download(base + "checksums.txt")).toString("utf8"),
  );
  const expected = checksums.get(asset);
  if (!expected) {
    throw new Error(`checksums.txt has no entry for ${asset}; refusing to use it`);
  }
  const data = await download(base + asset);
  const actual = sha256(data);
  if (actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${asset}: expected ${expected}, got ${actual}`);
  }

  fs.mkdirSync(workDir, { recursive: true });
  const archivePath = path.join(workDir, asset);
  fs.writeFileSync(archivePath, data);
  const extractDir = path.join(workDir, `extract-${goos}-${goarch}`);
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  extractArchive(archivePath, extractDir, goos === "windows" ? ".zip" : ".tar.gz");

  const exeName = goos === "windows" ? "picolsp.exe" : "picolsp";
  const binaryPath = path.join(extractDir, exeName);
  if (!fs.existsSync(binaryPath)) {
    throw new Error(`archive ${asset} does not contain ${exeName} at its root`);
  }
  if (checksums.has(exeName)) {
    const binaryHash = sha256(fs.readFileSync(binaryPath));
    if (binaryHash !== checksums.get(exeName)) {
      throw new Error(`SHA-256 mismatch for extracted ${exeName}`);
    }
  }
  if (goos !== "windows") {
    fs.chmodSync(binaryPath, 0o755);
  }
  return { asset, binaryPath };
}
