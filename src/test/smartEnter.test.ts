import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import {
  applyEnterEditsToLines,
  indentAfterLine,
  normalizeSmartEnterOptions,
  planSmartEnter,
  splitLines,
  validateEnterResponse,
} from "../smartEnter";

interface FixtureEdit {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
  newText: string;
}

interface FixtureCase {
  name: string;
  tags: string[];
  text: string;
  line: number;
  character: number;
  tabSize: number;
  insertSpaces: boolean;
  isCart: boolean;
  expected: {
    status: "apply" | "pass";
    edits: FixtureEdit[];
    cursor?: { line: number; character: number };
    indentAfter?: string;
  };
}

function loadFixtures(): FixtureCase[] {
  const fixturePath = path.resolve(__dirname, "fixtures/enter_cases.json");
  const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
    schemaVersion: number;
    cases: FixtureCase[];
  };
  expect(raw.schemaVersion).toBe(1);
  expect(raw.cases.length).toBeGreaterThanOrEqual(45);
  return raw.cases;
}

describe("smart enter classifier fixtures", () => {
  it("matches shared decision fixtures", () => {
    const cases = loadFixtures();
    let checked = 0;
    for (const c of cases) {
      const options = { tabSize: c.tabSize, insertSpaces: c.insertSpaces };
      const plan = planSmartEnter(c.text, c.isCart, c.line, c.character, options);
      expect(plan.status, c.name).toBe(c.expected.status);
      if (plan.status === "apply") {
        expect(plan.edits.length, c.name).toBe(c.expected.edits.length);
        for (let i = 0; i < c.expected.edits.length; i += 1) {
          const expected = c.expected.edits[i];
          const actual = plan.edits[i];
          expect(actual.range, c.name).toEqual({
            start: { line: expected.startLine, character: expected.startCharacter },
            end: { line: expected.endLine, character: expected.endCharacter },
          });
          expect(actual.newText, c.name).toBe(expected.newText);
        }
        expect(plan.cursor, c.name).toEqual(c.expected.cursor);
      } else {
        expect("edits" in plan, c.name).toBe(false);
      }
      if (c.expected.indentAfter !== undefined) {
        expect(indentAfterLine(c.text, c.isCart, c.line, options), c.name).toBe(
          c.expected.indentAfter,
        );
      }
      checked += 1;
    }
    expect(checked).toBe(cases.length);
    expect(cases.filter((c) => c.tags.includes("common")).length).toBeGreaterThanOrEqual(45);
  });

  it("handles unicode, CRLF, bare CR, and incomplete inputs safely", () => {
    expect(normalizeSmartEnterOptions({ tabSize: 0, insertSpaces: true })).toEqual({
      tabSize: 2,
      insertSpaces: true,
    });
    expect(normalizeSmartEnterOptions({ tabSize: -3, insertSpaces: false })).toEqual({
      tabSize: 2,
      insertSpaces: false,
    });
    expect(normalizeSmartEnterOptions({ tabSize: 99, insertSpaces: true })).toEqual({
      tabSize: 16,
      insertSpaces: true,
    });
    const crlf = "if x then\r\n  a=1\r\n";
    expect(planSmartEnter(crlf, false, 0, 9, { tabSize: 2, insertSpaces: true })).toEqual({
      status: "apply",
      edits: [
        {
          range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } },
          newText: "\r\n  \r\nend",
        },
      ],
      cursor: { line: 1, character: 2 },
    });
    const bareCr = "if x then\ra=1\r";
    expect(planSmartEnter(bareCr, false, 0, 9, { tabSize: 2, insertSpaces: true })).toEqual({
      status: "apply",
      edits: [
        {
          range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } },
          newText: "\r  \rend",
        },
      ],
      cursor: { line: 1, character: 2 },
    });
    expect(splitLines("a\r\nb\rc\nd").map((l) => [l.content, l.ending])).toEqual([
      ["a", "\r\n"],
      ["b", "\r"],
      ["c", "\n"],
      ["d", ""],
    ]);
    const bomPlan = planSmartEnter("\uFEFFif x then\n", false, 0, 10, {
      tabSize: 2,
      insertSpaces: true,
    });
    expect(bomPlan).toEqual({
      status: "apply",
      edits: [
        {
          range: { start: { line: 0, character: 10 }, end: { line: 0, character: 10 } },
          newText: "\n  \nend",
        },
      ],
      cursor: { line: 1, character: 2 },
    });
    expect(indentAfterLine("\uFEFFif x then\n", false, 0, { tabSize: 2, insertSpaces: true })).toBe(
      "  ",
    );
    for (const text of ["", "if (", "--[[\nif x then", "local s = [[\nif x then]]", "\u00e9if x then\u{1f600}"]) {
      const lines = splitLines(text);
      for (let line = 0; line < lines.length; line += 1) {
        const character = lines[line].content.length;
        expect(() =>
          planSmartEnter(text, false, line, character, { tabSize: 2, insertSpaces: true }),
        ).not.toThrow();
        expect(() =>
          indentAfterLine(text, false, line, { tabSize: 2, insertSpaces: true }),
        ).not.toThrow();
      }
    }
  });
});

describe("smart enter response validation", () => {
  it("validates apply and pass responses", () => {
    const apply = validateEnterResponse(
      {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } },
            newText: "\n  \nend",
          },
        ],
        cursor: { line: 1, character: 2 },
      },
      ["if x then"],
    );
    expect(apply).toEqual({
      status: "apply",
      edits: [
        {
          range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } },
          newText: "\n  \nend",
        },
      ],
      cursor: { line: 1, character: 2 },
    });
    if (apply.status === "apply") {
      expect(applyEnterEditsToLines(["if x then"], apply.edits)).toEqual([
        "if x then",
        "  ",
        "end",
      ]);
    }
    expect(validateEnterResponse({ protocolVersion: 1, status: "pass" }, ["a=1"])).toEqual({
      status: "pass",
    });
  });

  it("rejects malformed and unsafe helper responses", () => {
    const lines = ["if x then"];
    const cases: unknown[] = [
      null,
      "nope",
      {},
      { protocolVersion: 2, status: "pass" },
      { protocolVersion: 1, status: "other" },
      { protocolVersion: 1, status: "apply", edits: [], cursor: { line: 0, character: 0 } },
      {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
            newText: "x",
          },
        ],
        cursor: { line: 0, character: 0 },
      },
      {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: { start: { line: 0, character: 20 }, end: { line: 0, character: 20 } },
            newText: "x",
          },
        ],
        cursor: { line: 0, character: 0 },
      },
      {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: { start: { line: 0, character: 5 }, end: { line: 0, character: 3 } },
            newText: "x",
          },
        ],
        cursor: { line: 0, character: 0 },
      },
      {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
            newText: "x",
          },
        ],
        cursor: { line: 0, character: 99 },
      },
    ];
    for (const response of cases) {
      const result = validateEnterResponse(response, lines);
      expect(result.status).toBe("invalid");
    }
    const overlapping = validateEnterResponse(
      {
        protocolVersion: 1,
        status: "apply",
        edits: [
          {
            range: { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } },
            newText: "x",
          },
          {
            range: { start: { line: 0, character: 3 }, end: { line: 0, character: 5 } },
            newText: "y",
          },
        ],
        cursor: { line: 0, character: 0 },
      },
      ["abcdef"],
    );
    expect(overlapping.status).toBe("invalid");
  });
});
