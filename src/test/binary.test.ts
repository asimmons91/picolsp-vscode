import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { describe, expect, it } from "vitest";

import {
  BinaryResolutionError,
  bundledBinaryPath,
  inspectBinary,
  parseVersionInfo,
  resolveBinary,
} from "../binary";
import { makeExecutable } from "./helpers";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "picolsp-binary-"));
}

describe("binary resolution", () => {
  it("maps platforms to bundled targets", () => {
    const root = "/ext";
    expect(bundledBinaryPath(root, "linux", "x64")).toBe(path.join(root, "bin", "linux-x64", "picolsp"));
    expect(bundledBinaryPath(root, "linux", "arm64")).toBe(path.join(root, "bin", "linux-arm64", "picolsp"));
    expect(bundledBinaryPath(root, "darwin", "arm64")).toBe(path.join(root, "bin", "darwin-arm64", "picolsp"));
    expect(bundledBinaryPath(root, "win32", "x64")).toBe(path.join(root, "bin", "win32-x64", "picolsp.exe"));
    expect(bundledBinaryPath(root, "win32", "arm64")).toBe(path.join(root, "bin", "win32-arm64", "picolsp.exe"));
    expect(bundledBinaryPath(root, "freebsd", "x64")).toBeUndefined();
    expect(bundledBinaryPath(root, "linux", "ia32")).toBeUndefined();
  });

  it("parses and validates version --json output", () => {
    expect(
      parseVersionInfo(
        '{"schemaVersion":1,"serverVersion":"0.6.0","pico8Version":"0.2.7","budgetProtocolVersions":[1]}\n',
      ),
    ).toEqual({
      schemaVersion: 1,
      serverVersion: "0.6.0",
      pico8Version: "0.2.7",
      budgetProtocolVersions: [1],
    });
    expect(() => parseVersionInfo("not json")).toThrow(/not valid JSON/);
    expect(() => parseVersionInfo("{}")).toThrow(/missing serverVersion/);
  });

  it("resolves override before bundled and reports version info", () => {
    const dir = tempDir();
    const override = path.join(dir, "custom-picolsp");
    makeExecutable(override);
    const resolution = resolveBinary(
      { binaryPath: override, extensionPath: dir, platform: "linux", arch: "x64" },
      {
        runVersionSync: () =>
          '{"schemaVersion":1,"serverVersion":"0.6.0","pico8Version":"0.2.7","budgetProtocolVersions":[1]}',
      },
    );
    expect(resolution.source).toBe("override");
    expect(resolution.path).toBe(override);
    expect(resolution.versionInfo?.serverVersion).toBe("0.6.0");
    expect(resolution.versionError).toBeUndefined();
  });

  it("rejects non-executable override and falls back to bundled when empty", () => {
    const dir = tempDir();
    expect(() =>
      resolveBinary({ binaryPath: path.join(dir, "missing"), extensionPath: dir, platform: "linux", arch: "x64" }),
    ).toThrow(BinaryResolutionError);
    const nonExec = path.join(dir, "plain");
    fs.writeFileSync(nonExec, "data");
    fs.chmodSync(nonExec, 0o644);
    expect(() =>
      resolveBinary({ binaryPath: nonExec, extensionPath: dir, platform: "linux", arch: "x64" }),
    ).toThrow(/not executable/);
    // Bundled binary path.
    const bundledDir = path.join(dir, "bin", "linux-x64");
    fs.mkdirSync(bundledDir, { recursive: true });
    const bundled = path.join(bundledDir, "picolsp");
    makeExecutable(bundled);
    const resolution = resolveBinary(
      { binaryPath: "", extensionPath: dir, platform: "linux", arch: "x64" },
      {
        runVersionSync: () =>
          '{"schemaVersion":1,"serverVersion":"0.6.0","pico8Version":"0.2.7","budgetProtocolVersions":[1]}',
      },
    );
    expect(resolution.source).toBe("bundled");
    expect(resolution.path).toBe(bundled);
  });

  it("errors with instructions for missing bundled binary or unsupported platform", () => {
    const dir = tempDir();
    expect(() =>
      resolveBinary({ binaryPath: "", extensionPath: dir, platform: "linux", arch: "x64" }),
    ).toThrow(/bundled PicoLSP server binary does not exist/);
    expect(() =>
      resolveBinary({ binaryPath: "", extensionPath: dir, platform: "freebsd", arch: "x64" }),
    ).toThrow(/Set picolsp.binaryPath/);
  });

  it("keeps startup possible when version inspection fails", () => {
    const dir = tempDir();
    const override = path.join(dir, "old-picolsp");
    makeExecutable(override);
    const resolution = resolveBinary(
      { binaryPath: override, extensionPath: dir, platform: "linux", arch: "x64" },
      {
        runVersionSync: () => {
          throw new Error("unknown flag --json");
        },
      },
    );
    expect(resolution.path).toBe(override);
    expect(resolution.versionInfo).toBeUndefined();
    expect(resolution.versionError).toContain("unknown flag --json");
  });

  it("inspects an executable binary with the real version command", () => {
    const dir = tempDir();
    const script = path.join(dir, "fake-picolsp");
    fs.writeFileSync(
      script,
      '#!/bin/sh\nprintf \'%s\\n\' \'{"schemaVersion":1,"serverVersion":"0.6.0","pico8Version":"0.2.7","budgetProtocolVersions":[1]}\'\n',
    );
    fs.chmodSync(script, 0o755);
    const info = inspectBinary(script);
    expect(info.serverVersion).toBe("0.6.0");
  });
});

describe("Phase 13 cached server resolution", () => {
  it("prefers verified compatible cached patch unless policy bundled or override is set", () => {
    const dir = tempDir();
    const storage = path.join(dir, "storage");
    const cachedDir = path.join(storage, "servers", "0.6.1");
    fs.mkdirSync(cachedDir, { recursive: true });
    const cached = path.join(cachedDir, "picolsp");
    makeExecutable(cached);
    const bundledDir = path.join(dir, "bin", "linux-x64");
    fs.mkdirSync(bundledDir, { recursive: true });
    const bundled = path.join(bundledDir, "picolsp");
    makeExecutable(bundled);
    const deps = {
      runVersionSync: (binaryPath: string) =>
        binaryPath === cached
          ? '{"schemaVersion":1,"serverVersion":"0.6.1","pico8Version":"0.2.7","budgetProtocolVersions":[1]}'
          : '{"schemaVersion":1,"serverVersion":"0.6.0","pico8Version":"0.2.7","budgetProtocolVersions":[1]}',
    };
    const patched = resolveBinary(
      {
        binaryPath: "",
        extensionPath: dir,
        platform: "linux",
        arch: "x64",
        cacheRoot: storage,
        serverUpdatePolicy: "patch",
      },
      deps,
    );
    expect(patched.source).toBe("cache");
    expect(patched.path).toBe(cached);
    expect(patched.versionInfo?.serverVersion).toBe("0.6.1");

    const bundledResolution = resolveBinary(
      {
        binaryPath: "",
        extensionPath: dir,
        platform: "linux",
        arch: "x64",
        cacheRoot: storage,
        serverUpdatePolicy: "bundled",
      },
      deps,
    );
    expect(bundledResolution.source).toBe("bundled");
    expect(bundledResolution.path).toBe(bundled);
    expect(bundledResolution.versionInfo?.serverVersion).toBe("0.6.0");

    const override = resolveBinary(
      {
        binaryPath: cached,
        extensionPath: dir,
        platform: "linux",
        arch: "x64",
        cacheRoot: storage,
        serverUpdatePolicy: "bundled",
      },
      deps,
    );
    expect(override.source).toBe("override");
    expect(override.path).toBe(cached);
  });
});
