import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import {
  cachedServerBinaryPath,
  checkLatestServerPatch,
  discoverReleases,
  findCachedCompatibleServer,
  hostTarget,
  installServerRelease,
  latestServerCandidates,
  metadataCachePath,
  METADATA_TTL_MS,
  normalizeReleases,
  parseReleaseTag,
  parseChecksums,
  selectReleaseCandidates,
  serverAssetName,
  ServerUpdateDeps,
  updateLatestServerRelease,
} from "../serverUpdate";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "picolsp-update-"));
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function bufferResponse(data: Buffer, status = 200): Response {
  return new Response(new Uint8Array(data), { status });
}

function versionJson(version: string): string {
  return JSON.stringify({
    schemaVersion: 1,
    serverVersion: version,
    pico8Version: "0.2.7",
    budgetProtocolVersions: [1],
  });
}

function apiRelease(version: string, overrides: Record<string, unknown> = {}) {
  return {
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    assets: [
      { name: "checksums.txt" },
      { name: `picolsp_${version}_linux_amd64.tar.gz` },
    ],
    ...overrides,
  };
}

const linuxAmd64 = { goos: "linux" as const, goarch: "amd64" as const };

describe("Phase 13 release selection", () => {
  it("maps hosts/assets and selects highest stable same-series patches", () => {
    expect(hostTarget("linux", "x64")).toEqual({ goos: "linux", goarch: "amd64" });
    expect(hostTarget("win32", "arm64")).toEqual({ goos: "windows", goarch: "arm64" });
    expect(hostTarget("darwin", "x64")).toEqual({ goos: "darwin", goarch: "amd64" });
    expect(hostTarget("freebsd", "x64")).toBeUndefined();
    expect(hostTarget("linux", "ia32")).toBeUndefined();
    expect(serverAssetName("0.6.1", "linux", "amd64")).toBe(
      "picolsp_0.6.1_linux_amd64.tar.gz",
    );
    expect(serverAssetName("0.6.1", "windows", "arm64")).toBe(
      "picolsp_0.6.1_windows_arm64.zip",
    );
    expect(serverAssetName("0.6.1-rc.1", "linux", "amd64")).toBeUndefined();
    expect(serverAssetName("0.6.1", "freebsd", "amd64")).toBeUndefined();
    expect(parseReleaseTag("v0.6.10")).toBe("0.6.10");
    expect(parseReleaseTag("v01.6.1")).toBeUndefined();
    expect(parseReleaseTag("0.6.1")).toBeUndefined();
    expect(parseReleaseTag("v0.6.1-rc.1")).toBeUndefined();

    const releases = normalizeReleases([
      apiRelease("0.6.0"),
      apiRelease("0.6.1"),
      apiRelease("0.6.1"),
      apiRelease("0.6.2"),
      apiRelease("0.6.10"),
      apiRelease("0.6.11", { assets: [{ name: "checksums.txt" }] }),
      apiRelease("0.6.3-rc.1", { prerelease: true }),
      apiRelease("0.6.4", { draft: true }),
      apiRelease("0.7.0"),
      apiRelease("1.0.0"),
      apiRelease("0.5.99"),
      { tag_name: "not-semver" },
    ]);
    expect(releases).toBeDefined();
    expect(selectReleaseCandidates(releases ?? [], linuxAmd64)).toEqual([
      "0.6.10",
      "0.6.2",
      "0.6.1",
      "0.6.0",
    ]);
    expect(normalizeReleases({})).toBeUndefined();
  });

  it("parses checksum lines", () => {
    const hash = "a".repeat(64);
    const parsed = parseChecksums(
      `${hash}  picolsp_0.6.1_linux_amd64.tar.gz\r\n${"B".repeat(64)} checksums.txt\nbad\n`,
    );
    expect(parsed.get("picolsp_0.6.1_linux_amd64.tar.gz")).toBe(hash);
    expect(parsed.get("checksums.txt")).toBe("b".repeat(64));
    expect(parsed.get("bad")).toBeUndefined();
  });
});

describe("Phase 13 discovery metadata cache", () => {
  it("caches fresh metadata and falls back to stale metadata on API failure", async () => {
    const storage = tempDir();
    let now = 1000;
    let calls = 0;
    let fail = false;
    let body: unknown = [apiRelease("0.6.1")];
    const deps: ServerUpdateDeps = {
      now: () => now,
      fetch: (async () => {
        calls += 1;
        if (fail) {
          throw new Error("offline");
        }
        return jsonResponse(body);
      }) as typeof fetch,
    };
    const first = await discoverReleases(storage, deps);
    expect(first.releases.map((release) => release.tagName)).toEqual(["v0.6.1"]);
    expect(calls).toBe(1);
    expect(fs.existsSync(metadataCachePath(storage))).toBe(true);
    now = 1000 + METADATA_TTL_MS;
    await discoverReleases(storage, deps);
    expect(calls).toBe(1);
    now += 1;
    fail = true;
    const stale = await discoverReleases(storage, deps);
    expect(calls).toBe(2);
    expect(stale.releases.map((release) => release.tagName)).toEqual(["v0.6.1"]);
    expect(stale.warning).toContain("offline");
    fs.rmSync(metadataCachePath(storage));
    await expect(discoverReleases(storage, deps)).rejects.toThrow("offline");
    fail = false;
    body = { not: "an array" };
    await expect(discoverReleases(storage, deps)).rejects.toThrow(
      "invalid GitHub Releases API response",
    );
  });

  it("returns candidates through latestServerCandidates", async () => {
    const storage = tempDir();
    const deps: ServerUpdateDeps = {
      fetch: (async () =>
        jsonResponse([apiRelease("0.6.0"), apiRelease("0.6.1"), apiRelease("0.7.0")])) as typeof fetch,
    };
    const result = await latestServerCandidates(storage, linuxAmd64, deps);
    expect(result.candidates).toEqual(["0.6.1", "0.6.0"]);
  });
});

describe("Phase 13 install/update/check lifecycle", () => {
  function fixtureDeps(
    storage: string,
    options: {
      releases: unknown[];
      checksumsByVersion: Record<string, string>;
      archivesByVersion: Record<string, Buffer>;
      versionByServer?: Record<string, string>;
    },
  ): ServerUpdateDeps {
    return {
      fetch: (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "https://api.github.com/repos/asimmons91/picolsp/releases?per_page=100") {
          return jsonResponse(options.releases);
        }
        const version = /\/releases\/download\/v([^/]+)\//.exec(url)?.[1];
        if (!version) {
          throw new Error(`unexpected URL ${url}`);
        }
        if (url.endsWith("/checksums.txt")) {
          return bufferResponse(Buffer.from(options.checksumsByVersion[version] ?? ""));
        }
        const archive = options.archivesByVersion[version];
        if (!archive) {
          throw new Error(`missing fixture archive for ${version}`);
        }
        return bufferResponse(archive);
      }) as typeof fetch,
      extractArchive: (archivePath, destination) => {
        fs.mkdirSync(destination, { recursive: true });
        const version =
          /\/picolsp_(\d+\.\d+\.\d+)_/.exec(archivePath)?.[1] ?? "0.6.1";
        fs.writeFileSync(path.join(destination, "picolsp"), version);
        fs.chmodSync(path.join(destination, "picolsp"), 0o755);
      },
      runVersionSync: (binaryPath) => {
        let content = "";
        try {
          content = fs.readFileSync(binaryPath, "utf8").trim();
        } catch {
          content = "";
        }
        if (/^\d+\.\d+\.\d+$/.test(content)) {
          return versionJson(options.versionByServer?.[content] ?? content);
        }
        const match = /(?:^|\/)servers\/([^/]+)\//.exec(binaryPath);
        const version = match?.[1] ?? "0.6.1";
        return versionJson(options.versionByServer?.[version] ?? version);
      },
      now: () => 1000,
    };
  }

  it("skips incomplete newest candidates and verifies installed version JSON", async () => {
    const storage = tempDir();
    const archive061 = Buffer.from("archive-0.6.1");
    const archive062 = Buffer.from("archive-0.6.2");
    const deps = fixtureDeps(storage, {
      releases: [apiRelease("0.6.2"), apiRelease("0.6.1")],
      checksumsByVersion: {
        "0.6.1": `${sha256(archive061)}  picolsp_0.6.1_linux_amd64.tar.gz\n`,
        "0.6.2": `${sha256(archive062)}  other.tar.gz\n`,
      },
      archivesByVersion: {
        "0.6.1": archive061,
        "0.6.2": archive062,
      },
      versionByServer: { "0.6.1": "0.6.1", "0.6.2": "0.6.2" },
    });
    deps.runVersionSync = () => versionJson("0.6.1");
    const installed = await updateLatestServerRelease(storage, linuxAmd64, deps);
    expect(installed.version).toBe("0.6.1");
    expect(installed.path).toBe(cachedServerBinaryPath(storage, "0.6.1", "linux"));
    expect(fs.existsSync(cachedServerBinaryPath(storage, "0.6.2", "linux"))).toBe(false);
    expect(fs.readFileSync(installed.path, "utf8")).toBe("0.6.1");
  });

  it("fails closed on checksum mismatch and extracted version mismatch", async () => {
    const storage = tempDir();
    const archive = Buffer.from("archive-0.6.1");
    const goodChecksums = `${sha256(archive)}  picolsp_0.6.1_linux_amd64.tar.gz\n`;
    const badChecksums = `${"0".repeat(64)}  picolsp_0.6.1_linux_amd64.tar.gz\n`;
    const baseDeps = fixtureDeps(storage, {
      releases: [apiRelease("0.6.1")],
      checksumsByVersion: { "0.6.1": goodChecksums },
      archivesByVersion: { "0.6.1": archive },
      versionByServer: { "0.6.1": "0.6.1" },
    });
    const badChecksumDeps = {
      ...baseDeps,
      fetch: (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/checksums.txt")) {
          return bufferResponse(Buffer.from(badChecksums));
        }
        return baseDeps.fetch!(input, {});
      }) as typeof fetch,
    };
    await expect(
      installServerRelease(storage, "0.6.1", linuxAmd64, badChecksumDeps),
    ).rejects.toThrow(/SHA-256 mismatch/);
    expect(fs.existsSync(cachedServerBinaryPath(storage, "0.6.1", "linux"))).toBe(false);

    await expect(
      installServerRelease(storage, "0.6.1", linuxAmd64, {
        ...baseDeps,
        runVersionSync: () => versionJson("0.7.0"),
      }),
    ).rejects.toThrow(/version mismatch/);
    expect(fs.existsSync(cachedServerBinaryPath(storage, "0.6.1", "linux"))).toBe(false);
  });

  it("checks background updates, reuses valid cache, and ignores corrupt cached binaries", async () => {
    const storage = tempDir();
    const archive061 = Buffer.from("archive-0.6.1");
    const archive062 = Buffer.from("archive-0.6.2");
    const deps = fixtureDeps(storage, {
      releases: [apiRelease("0.6.2"), apiRelease("0.6.1")],
      checksumsByVersion: {
        "0.6.1": `${sha256(archive061)}  picolsp_0.6.1_linux_amd64.tar.gz\n`,
        "0.6.2": `${sha256(archive062)}  picolsp_0.6.2_linux_amd64.tar.gz\n`,
      },
      archivesByVersion: { "0.6.1": archive061, "0.6.2": archive062 },
      versionByServer: { "0.6.1": "0.6.1", "0.6.2": "0.6.2" },
    });
    // Pre-seed a previous patch and older series cache to verify retention.
    for (const version of ["0.6.1", "0.6.0", "0.3.0"]) {
      const dir = path.join(storage, "servers", version);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "picolsp"), "binary");
      fs.chmodSync(path.join(dir, "picolsp"), 0o755);
    }
    const first = await checkLatestServerPatch(storage, linuxAmd64, deps);
    expect(first.installed).toBe(true);
    expect(first.version).toBe("0.6.2");
    expect(fs.existsSync(path.join(storage, "servers", "0.6.1", "picolsp"))).toBe(true);
    expect(fs.existsSync(path.join(storage, "servers", "0.6.0", "picolsp"))).toBe(true);
    expect(fs.existsSync(path.join(storage, "servers", "0.3.0", "picolsp"))).toBe(false);
    const second = await checkLatestServerPatch(storage, linuxAmd64, deps);
    expect(second.installed).toBe(false);
    expect(second.version).toBe("0.6.2");

    // Corrupt highest cached version is ignored by sync resolution.
    const corruptDir = path.join(storage, "servers", "0.6.3");
    fs.mkdirSync(corruptDir, { recursive: true });
    fs.writeFileSync(path.join(corruptDir, "picolsp"), "corrupt");
    fs.chmodSync(path.join(corruptDir, "picolsp"), 0o755);
    const cached = findCachedCompatibleServer(storage, {
      platform: "linux",
      runVersionSync: (binaryPath) => {
        if (binaryPath.includes("0.6.3")) {
          throw new Error("bad cached binary");
        }
        const version = /servers\/([^/]+)\//.exec(binaryPath)?.[1] ?? "0.6.0";
        return versionJson(version);
      },
    });
    expect(cached?.version).toBe("0.6.2");
    expect(cached?.path).toBe(cachedServerBinaryPath(storage, "0.6.2", "linux"));
  });
});

describe("Phase 13 pagination", () => {
  it("paginates release listings within the bounded page budget", async () => {
    const storage = tempDir();
    const pages: Record<number, unknown[]> = {
      1: Array.from({ length: 100 }, (_, index) => ({
        tag_name: `malformed-${index}`,
      })),
      2: [apiRelease("0.6.2")],
    };
    const calls: number[] = [];
    const deps: ServerUpdateDeps = {
      fetch: (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const page = Number(/&page=(\d+)$/.exec(url)?.[1] ?? "1");
        calls.push(page);
        return jsonResponse(pages[page] ?? []);
      }) as typeof fetch,
    };
    const result = await latestServerCandidates(storage, linuxAmd64, deps);
    expect(calls).toEqual([1, 2]);
    expect(result.candidates).toEqual(["0.6.2"]);
  });
});
