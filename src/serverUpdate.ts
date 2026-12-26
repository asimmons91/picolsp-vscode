// Phase 13 runtime discovery, verification, caching, and activation support
// for compatible PicoLSP server bugfix releases.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { extractArchive as defaultExtractArchive } from "./archive";
import {
  COMPATIBLE_SERVER_SERIES,
  compareVersions,
  highestCommonProtocolVersion,
  MIN_SERVER_VERSION,
  parseSemver,
  PINNED_SERVER_VERSION,
  serverVersionEligible,
  SUPPORTED_BUDGET_PROTOCOL_VERSIONS,
  TARGET_PICO8_VERSION,
  versionAtLeast,
  versionSeries,
} from "./settings";

export const RELEASES_API_URL =
  "https://api.github.com/repos/asimmons91/picolsp/releases?per_page=100";
export const SERVER_RELEASES_BASE =
  "https://github.com/asimmons91/picolsp/releases/download/v";
export const METADATA_TTL_MS = 24 * 60 * 60 * 1000;
const RELEASES_MAX_PAGES = 5;
const FETCH_TIMEOUT_MS = 15000;
const INSTALL_LOCK_TIMEOUT_MS = 60000;
const INSTALL_LOCK_STALE_MS = 15 * 60 * 1000;

export interface HostTarget {
  goos: "linux" | "darwin" | "windows";
  goarch: "amd64" | "arm64";
}

export interface NormalizedRelease {
  tagName: string;
  draft: boolean;
  prerelease: boolean;
  assets: string[];
  assetsPresent: boolean;
}

export interface RuntimeVersionInfo {
  schemaVersion: number;
  serverVersion: string;
  pico8Version: string;
  budgetProtocolVersions: number[];
}

export interface ServerUpdateDeps {
  fetch?: typeof fetch;
  now?: () => number;
  runVersionSync?: (binaryPath: string) => string;
  extractArchive?: (archivePath: string, destination: string, ext: string) => void;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface CachedServer {
  version: string;
  path: string;
  versionInfo?: RuntimeVersionInfo;
  versionError?: string;
}

export interface ReleaseDiscovery {
  releases: NormalizedRelease[];
  warning?: string;
}

export interface InstalledServer {
  path: string;
  version: string;
  warning?: string;
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function platformForTarget(target: HostTarget): NodeJS.Platform {
  return target.goos === "windows" ? "win32" : target.goos === "darwin" ? "darwin" : "linux";
}

export function parseChecksums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})[ \t]+(.+)$/.exec(line);
    if (match) {
      out.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return out;
}

export function hostTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): HostTarget | undefined {
  const goos =
    platform === "linux" ? "linux" : platform === "darwin" ? "darwin" : platform === "win32" ? "windows" : undefined;
  const goarch = arch === "x64" ? "amd64" : arch === "arm64" ? "arm64" : undefined;
  if (!goos || !goarch) {
    return undefined;
  }
  return { goos, goarch };
}

export function serverAssetName(
  version: string,
  goos: string,
  goarch: string,
): string | undefined {
  if (parseSemver(version) === undefined || parseSemver(version)?.prerelease !== undefined) {
    return undefined;
  }
  const validOs = goos === "linux" || goos === "darwin" || goos === "windows";
  const validArch = goarch === "amd64" || goarch === "arm64";
  if (!validOs || !validArch) {
    return undefined;
  }
  const ext = goos === "windows" ? ".zip" : ".tar.gz";
  return `picolsp_${version}_${goos}_${goarch}${ext}`;
}

export function parseReleaseTag(tag: unknown): string | undefined {
  if (typeof tag !== "string") {
    return undefined;
  }
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag);
  if (!match) {
    return undefined;
  }
  return `${match[1]}.${match[2]}.${match[3]}`;
}

export function normalizeReleases(raw: unknown): NormalizedRelease[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: NormalizedRelease[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const release = entry as Record<string, unknown>;
    const tagName =
      typeof release.tag_name === "string"
        ? release.tag_name
        : typeof release.tagName === "string"
          ? release.tagName
          : undefined;
    if (!tagName) {
      continue;
    }
    const assets: string[] = [];
    const assetsFlag =
      typeof release.assets_present === "boolean"
        ? release.assets_present
        : typeof release.assetsPresent === "boolean"
          ? release.assetsPresent
          : undefined;
    const assetsPresent =
      assetsFlag !== undefined
        ? assetsFlag
        : Array.isArray(release.assets);
    if (Array.isArray(release.assets)) {
      for (const asset of release.assets) {
        if (typeof asset === "string") {
          assets.push(asset);
        } else if (asset && typeof asset === "object") {
          const name = (asset as Record<string, unknown>).name;
          if (typeof name === "string") {
            assets.push(name);
          }
        }
      }
    }
    out.push({
      tagName,
      draft: release.draft === true,
      prerelease: release.prerelease === true,
      assets,
      assetsPresent,
    });
  }
  return out;
}

export function selectReleaseCandidates(
  releases: readonly NormalizedRelease[],
  target: HostTarget,
): string[] {
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const release of releases) {
    if (release.draft || release.prerelease) {
      continue;
    }
    const version = parseReleaseTag(release.tagName);
    if (!version || !serverVersionEligible(version) || seen.has(version)) {
      continue;
    }
    if (release.assetsPresent) {
      const asset = serverAssetName(version, target.goos, target.goarch);
      if (
        !asset ||
        !release.assets.includes("checksums.txt") ||
        !release.assets.includes(asset)
      ) {
        continue;
      }
    }
    seen.add(version);
    candidates.push(version);
  }
  candidates.sort((a, b) => (compareVersions(a, b) ?? 0) * -1);
  return candidates;
}

export function parseRuntimeVersionInfo(raw: string): RuntimeVersionInfo {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim());
  } catch (err) {
    throw new Error(
      `server version --json output is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("server version --json output must be a JSON object");
  }
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj.schemaVersion !== "number" ||
    typeof obj.serverVersion !== "string" ||
    typeof obj.pico8Version !== "string" ||
    !Array.isArray(obj.budgetProtocolVersions)
  ) {
    throw new Error(
      "server version --json output is missing schemaVersion/serverVersion/pico8Version/budgetProtocolVersions",
    );
  }
  return {
    schemaVersion: obj.schemaVersion,
    serverVersion: obj.serverVersion,
    pico8Version: obj.pico8Version,
    budgetProtocolVersions: obj.budgetProtocolVersions.filter(
      (value): value is number => typeof value === "number",
    ),
  };
}

function defaultRunVersionSync(binaryPath: string): string {
  const result = spawnSync(binaryPath, ["version", "--json"], {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`could not execute ${binaryPath}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = result.stderr ? `: ${result.stderr.trim()}` : "";
    throw new Error(
      `could not read server version from ${binaryPath} (exit ${String(result.status)})${detail}`,
    );
  }
  return result.stdout ?? "";
}

function validateRuntimeVersion(
  info: RuntimeVersionInfo,
  expectedVersion: string,
): void {
  if (info.schemaVersion !== 1) {
    throw new Error(`unsupported server version schema ${String(info.schemaVersion)}`);
  }
  if (info.serverVersion !== expectedVersion) {
    throw new Error(
      `extracted PicoLSP server version mismatch: expected ${expectedVersion}, got ${info.serverVersion}`,
    );
  }
  if (info.pico8Version !== TARGET_PICO8_VERSION) {
    throw new Error(
      `extracted PicoLSP server targets PICO-8 ${info.pico8Version}, expected ${TARGET_PICO8_VERSION}`,
    );
  }
  if (
    highestCommonProtocolVersion(
      SUPPORTED_BUDGET_PROTOCOL_VERSIONS,
      info.budgetProtocolVersions,
    ) === undefined
  ) {
    throw new Error("extracted PicoLSP server has no compatible budget protocol version");
  }
}

export function serversCacheRoot(storageDir: string): string {
  return path.join(storageDir, "servers");
}

export function cachedServerBinaryPath(
  storageDir: string,
  version: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const exe = platform === "win32" ? "picolsp.exe" : "picolsp";
  return path.join(serversCacheRoot(storageDir), version, exe);
}

export function metadataCachePath(storageDir: string): string {
  return path.join(storageDir, `release-metadata-${COMPATIBLE_SERVER_SERIES}.json`);
}

interface CachedMetadata {
  checkedAt: number;
  series: string;
  releases: NormalizedRelease[];
}

function readMetadataCache(filePath: string): CachedMetadata | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!raw || typeof raw !== "object") {
      return undefined;
    }
    const obj = raw as Record<string, unknown>;
    if (
      typeof obj.checkedAt !== "number" ||
      obj.series !== COMPATIBLE_SERVER_SERIES
    ) {
      return undefined;
    }
    const releases = normalizeReleases(obj.releases);
    if (!releases) {
      return undefined;
    }
    return {
      checkedAt: obj.checkedAt,
      series: COMPATIBLE_SERVER_SERIES,
      releases,
    };
  } catch {
    return undefined;
  }
}

function writeMetadataCache(filePath: string, metadata: CachedMetadata): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(metadata));
  fs.renameSync(tmp, filePath);
}

async function fetchWithTimeout(
  url: string,
  deps: ServerUpdateDeps,
  binary = false,
): Promise<Response> {
  const fetchFn = deps.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
  if (!fetchFn) {
    throw new Error("global fetch is unavailable");
  }
  const controller = new AbortController();
  const timeoutMs = deps.timeoutMs ?? FETCH_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      redirect: "follow",
      headers: { Accept: binary ? "*/*" : "application/vnd.github+json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(
        `GET ${url} failed: ${String(response.status)} ${response.statusText}`,
      );
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverReleases(
  storageDir: string,
  deps: ServerUpdateDeps = {},
): Promise<ReleaseDiscovery> {
  const cachePath = metadataCachePath(storageDir);
  const cached = readMetadataCache(cachePath);
  const now = deps.now ? deps.now() : Date.now();
  if (
    cached &&
    cached.checkedAt <= now &&
    now - cached.checkedAt <= METADATA_TTL_MS
  ) {
    return { releases: cached.releases };
  }
  try {
    const releases: NormalizedRelease[] = [];
    for (let page = 1; page <= RELEASES_MAX_PAGES; page += 1) {
      const url =
        page === 1 ? RELEASES_API_URL : `${RELEASES_API_URL}&page=${page}`;
      const response = await fetchWithTimeout(url, deps);
      const parsed = JSON.parse(await response.text()) as unknown;
      const pageReleases = normalizeReleases(parsed);
      if (!pageReleases) {
        throw new Error("invalid GitHub Releases API response");
      }
      releases.push(...pageReleases);
      if (pageReleases.length < 100) {
        break;
      }
    }
    writeMetadataCache(cachePath, {
      checkedAt: now,
      series: COMPATIBLE_SERVER_SERIES,
      releases,
    });
    return { releases };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (cached) {
      return { releases: cached.releases, warning: message };
    }
    throw new Error(message);
  }
}

export async function latestServerCandidates(
  storageDir: string,
  target: HostTarget,
  deps: ServerUpdateDeps = {},
): Promise<{ candidates: string[]; warning?: string }> {
  const discovery = await discoverReleases(storageDir, deps);
  return {
    candidates: selectReleaseCandidates(discovery.releases, target),
    warning: discovery.warning,
  };
}

interface InstallLock {
  dir: string;
}

async function acquireInstallLock(
  storageDir: string,
  deps: ServerUpdateDeps,
): Promise<InstallLock> {
  const serversDir = serversCacheRoot(storageDir);
  fs.mkdirSync(serversDir, { recursive: true });
  const lockDir = path.join(serversDir, ".install.lock");
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + INSTALL_LOCK_TIMEOUT_MS;
  while (true) {
    try {
      fs.mkdirSync(lockDir);
      return { dir: lockDir };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw err;
      }
      try {
        const stat = fs.statSync(lockDir);
        if (Date.now() - stat.mtimeMs > INSTALL_LOCK_STALE_MS) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error("timed out waiting for PicoLSP server install lock");
      }
      await sleep(50);
    }
  }
}

function releaseInstallLock(lock: InstallLock): void {
  try {
    fs.rmSync(lock.dir, { recursive: true, force: true });
  } catch {
    // Ignore stale lock cleanup errors.
  }
}

function pruneServerCache(storageDir: string, activeVersion: string): void {
  const root = serversCacheRoot(storageDir);
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return;
  }
  const versions = names.filter((name) => {
    const parsed = parseSemver(name);
    if (!parsed || parsed.prerelease !== undefined) {
      return false;
    }
    try {
      return fs.statSync(path.join(root, name)).isDirectory();
    } catch {
      return false;
    }
  });
  const keep = new Set<string>([activeVersion, PINNED_SERVER_VERSION]);
  let previous: string | undefined;
  for (const name of versions) {
    if (keep.has(name)) {
      continue;
    }
    const cmp = compareVersions(name, activeVersion);
    if (
      cmp !== undefined &&
      cmp < 0 &&
      versionSeries(name) === COMPATIBLE_SERVER_SERIES &&
      versionAtLeast(name, MIN_SERVER_VERSION) === true
    ) {
      if (previous === undefined || (compareVersions(name, previous) ?? 0) > 0) {
        previous = name;
      }
    }
  }
  if (previous) {
    keep.add(previous);
  }
  for (const name of versions) {
    if (!keep.has(name)) {
      try {
        fs.rmSync(path.join(root, name), { recursive: true, force: true });
      } catch {
        // Retention cleanup is best-effort.
      }
    }
  }
}

export function findCachedCompatibleServer(
  storageDir: string,
  options: {
    platform?: NodeJS.Platform;
    runVersionSync?: (binaryPath: string) => string;
  } = {},
): CachedServer | undefined {
  const root = serversCacheRoot(storageDir);
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return undefined;
  }
  const versions = names
    .filter((name) => serverVersionEligible(name))
    .sort((a, b) => (compareVersions(a, b) ?? 0) * -1);
  const platform = options.platform ?? process.platform;
  const runVersionSync = options.runVersionSync ?? defaultRunVersionSync;
  for (const version of versions) {
    const binaryPath = cachedServerBinaryPath(storageDir, version, platform);
    try {
      if (!fs.existsSync(binaryPath)) {
        continue;
      }
      if (platform !== "win32") {
        fs.accessSync(binaryPath, fs.constants.X_OK);
      }
    } catch {
      continue;
    }
    try {
      const versionInfo = parseRuntimeVersionInfo(runVersionSync(binaryPath));
      validateRuntimeVersion(versionInfo, version);
      return { version, path: binaryPath, versionInfo };
    } catch {
      // Ignore corrupt/incomplete cached version and try the next lower one.
      continue;
    }
  }
  return undefined;
}

async function downloadResponse(url: string, deps: ServerUpdateDeps): Promise<Buffer> {
  const response = await fetchWithTimeout(url, deps, true);
  return Buffer.from(await response.arrayBuffer());
}

function isSkippableCandidateError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("checksums.txt has no entry for") ||
    message.includes("does not contain picolsp")
  );
}

export async function installServerRelease(
  storageDir: string,
  version: string,
  target: HostTarget,
  deps: ServerUpdateDeps = {},
): Promise<InstalledServer> {
  const parsed = parseSemver(version);
  if (!parsed || parsed.prerelease !== undefined) {
    throw new Error(`invalid server version: ${version}`);
  }
  const asset = serverAssetName(version, target.goos, target.goarch);
  if (!asset) {
    throw new Error(
      `unsupported server target ${target.goos}/${target.goarch}`,
    );
  }
  const lock = await acquireInstallLock(storageDir, deps);
  try {
    const targetPlatform = platformForTarget(target);
    const targetBinary = cachedServerBinaryPath(
      storageDir,
      version,
      targetPlatform,
    );
    const runVersionSync = deps.runVersionSync ?? defaultRunVersionSync;
    if (fs.existsSync(targetBinary)) {
      try {
        if (targetPlatform !== "win32") {
          fs.accessSync(targetBinary, fs.constants.X_OK);
        }
        const existingInfo = parseRuntimeVersionInfo(
          runVersionSync(targetBinary),
        );
        validateRuntimeVersion(existingInfo, version);
        return { path: targetBinary, version };
      } catch {
        // Reinstall a missing/corrupt/non-executable target below.
      }
    }
    const base = `${SERVER_RELEASES_BASE}${version}/`;
    const checksums = parseChecksums(
      (await downloadResponse(`${base}checksums.txt`, deps)).toString("utf8"),
    );
    const expected = checksums.get(asset);
    if (!expected) {
      throw new Error(
        `checksums.txt has no entry for ${asset}; refusing to install`,
      );
    }
    const archiveData = await downloadResponse(`${base}${asset}`, deps);
    const actual = sha256(archiveData);
    if (actual !== expected) {
      throw new Error(
        `SHA-256 mismatch for ${asset}: expected ${expected}, got ${actual}`,
      );
    }
    const serversDir = serversCacheRoot(storageDir);
    fs.mkdirSync(serversDir, { recursive: true });
    const tmpDir = path.join(
      serversDir,
      `.tmp-${version}-${process.pid}-${randomBytes(4).toString("hex")}`,
    );
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      const archivePath = path.join(tmpDir, asset);
      fs.writeFileSync(archivePath, archiveData);
      const extractDir = path.join(tmpDir, "extract");
      fs.mkdirSync(extractDir, { recursive: true });
      const ext = asset.endsWith(".zip") ? ".zip" : ".tar.gz";
      if (deps.extractArchive) {
        deps.extractArchive(archivePath, extractDir, ext);
      } else {
        defaultExtractArchive(archivePath, extractDir, ext);
      }
      const exeName = target.goos === "windows" ? "picolsp.exe" : "picolsp";
      const extracted = path.join(extractDir, exeName);
      if (!fs.existsSync(extracted)) {
        throw new Error(`archive ${asset} does not contain ${exeName} at its root`);
      }
      if (checksums.has(exeName)) {
        const binaryHash = sha256(fs.readFileSync(extracted));
        if (binaryHash !== checksums.get(exeName)) {
          throw new Error(`SHA-256 mismatch for extracted ${exeName}`);
        }
      }
      if (target.goos !== "windows") {
        fs.chmodSync(extracted, 0o755);
      }
      const versionInfo = parseRuntimeVersionInfo(runVersionSync(extracted));
      validateRuntimeVersion(versionInfo, version);
      const targetDir = path.join(serversDir, version);
      fs.mkdirSync(path.dirname(targetDir), { recursive: true });
      const stagingDir = path.join(tmpDir, "stage");
      fs.mkdirSync(stagingDir, { recursive: true });
      const finalBinary = path.join(stagingDir, exeName);
      fs.copyFileSync(extracted, finalBinary);
      if (target.goos !== "windows") {
        fs.chmodSync(finalBinary, 0o755);
      }
      const backupDir = `${targetDir}.old`;
      if (fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
      let movedOld = false;
      if (fs.existsSync(targetDir)) {
        fs.renameSync(targetDir, backupDir);
        movedOld = true;
      }
      try {
        fs.renameSync(stagingDir, targetDir);
      } catch (err) {
        if (movedOld && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
          fs.renameSync(backupDir, targetDir);
        }
        throw err;
      }
      if (movedOld) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
      pruneServerCache(storageDir, version);
      return {
        path: cachedServerBinaryPath(storageDir, version, targetPlatform),
        version,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    releaseInstallLock(lock);
  }
}

export async function updateLatestServerRelease(
  storageDir: string,
  target: HostTarget,
  deps: ServerUpdateDeps = {},
): Promise<InstalledServer> {
  const discovery = await latestServerCandidates(storageDir, target, deps);
  if (discovery.candidates.length === 0) {
    throw new Error("no eligible compatible PicoLSP server release found");
  }
  const cached = findCachedCompatibleServer(storageDir, {
    platform: platformForTarget(target),
    runVersionSync: deps.runVersionSync,
  });
  if (
    cached &&
    (compareVersions(cached.version, discovery.candidates[0]) ?? 0) >= 0
  ) {
    return {
      path: cached.path,
      version: cached.version,
      warning: discovery.warning,
    };
  }
  let lastError: unknown;
  for (const version of discovery.candidates) {
    try {
      const installed = await installServerRelease(storageDir, version, target, deps);
      return { ...installed, warning: discovery.warning };
    } catch (err) {
      lastError = err;
      if (!isSkippableCandidateError(err)) {
        throw err;
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("no usable compatible PicoLSP server release found");
}

export async function checkLatestServerPatch(
  storageDir: string,
  target: HostTarget,
  deps: ServerUpdateDeps = {},
): Promise<{ installed: boolean; path?: string; version?: string; warning?: string }> {
  const discovery = await latestServerCandidates(storageDir, target, deps);
  if (discovery.candidates.length === 0) {
    throw new Error("no eligible compatible PicoLSP server release found");
  }
  const cached = findCachedCompatibleServer(storageDir, {
    platform: platformForTarget(target),
    runVersionSync: deps.runVersionSync,
  });
  for (const version of discovery.candidates) {
    if (
      cached &&
      (compareVersions(cached.version, version) ?? 0) >= 0
    ) {
      return {
        installed: false,
        path: cached.path,
        version: cached.version,
        warning: discovery.warning,
      };
    }
    try {
      const installed = await installServerRelease(storageDir, version, target, deps);
      return {
        installed: true,
        path: installed.path,
        version: installed.version,
        warning: discovery.warning,
      };
    } catch (err) {
      if (!isSkippableCandidateError(err)) {
        throw err;
      }
    }
  }
  if (cached) {
    return {
      installed: false,
      path: cached.path,
      version: cached.version,
      warning: discovery.warning,
    };
  }
  throw new Error("no usable compatible PicoLSP server release found");
}
