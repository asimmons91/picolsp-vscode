export interface EnterPosition {
  line: number;
  character: number;
}

export interface EnterRange {
  start: EnterPosition;
  end: EnterPosition;
}

export interface EnterTextEdit {
  range: EnterRange;
  newText: string;
}

export interface EnterApplyResponse {
  protocolVersion: 1;
  status: "apply";
  edits: EnterTextEdit[];
  cursor: EnterPosition;
}

export interface EnterPassResponse {
  protocolVersion: 1;
  status: "pass";
}

export type EnterResponse = EnterApplyResponse | EnterPassResponse;

export interface SmartEnterOptions {
  tabSize: number;
  insertSpaces: boolean;
}

export interface LocalEnterEditPlan {
  status: "apply";
  edits: EnterTextEdit[];
  cursor: EnterPosition;
}

export interface LocalEnterPassPlan {
  status: "pass";
}

export type LocalEnterPlan = LocalEnterEditPlan | LocalEnterPassPlan;

export type ValidatedEnterResponse =
  | { status: "apply"; edits: EnterTextEdit[]; cursor: EnterPosition }
  | { status: "pass" }
  | { status: "invalid"; reason: string };

interface LineInfo {
  content: string;
  ending: string;
}

interface Token {
  kind: "keyword" | "ident" | "number" | "string" | "symbol";
  text: string;
}

type ActionKind = "pass" | "block" | "body" | "same";

interface LineClass {
  action: ActionKind;
  closer: string;
  base: string;
  body: string;
}

interface Analyzed {
  code: boolean[];
  directive: boolean[];
  multi: boolean[];
  tokens: Token[][];
}

const KEYWORDS = new Set([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "goto",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
]);

const SECTION_NAMES = [
  "__lua__",
  "__gfx__",
  "__gff__",
  "__label__",
  "__map__",
  "__sfx__",
  "__music__",
  "__change_mask__",
];

const MAX_TAB_SIZE = 16;
const DEFAULT_TAB_SIZE = 2;

export function isSmartEnterLanguage(languageId: string): boolean {
  return languageId === "pico8" || languageId === "pico8-lua";
}

export function normalizeSmartEnterOptions(options: Partial<SmartEnterOptions>): SmartEnterOptions {
  let tabSize = typeof options.tabSize === "number" && Number.isFinite(options.tabSize) ? Math.trunc(options.tabSize) : DEFAULT_TAB_SIZE;
  if (tabSize <= 0) {
    tabSize = DEFAULT_TAB_SIZE;
  }
  if (tabSize > MAX_TAB_SIZE) {
    tabSize = MAX_TAB_SIZE;
  }
  return { tabSize, insertSpaces: options.insertSpaces !== false };
}

function indentUnit(options: SmartEnterOptions): string {
  return options.insertSpaces ? " ".repeat(options.tabSize) : "\t";
}

export function splitLines(text: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 13 || c === 10) {
      const content = text.slice(start, i);
      let ending = "";
      if (c === 13 && text.charCodeAt(i + 1) === 10) {
        ending = "\r\n";
        i += 2;
      } else {
        ending = text[i];
        i += 1;
      }
      lines.push({ content, ending });
      start = i;
    } else {
      i += 1;
    }
  }
  lines.push({ content: text.slice(start), ending: "" });
  return lines;
}

function isSectionDelimiter(line: string): string | undefined {
  for (const name of SECTION_NAMES) {
    if (line.startsWith(name)) {
      return name;
    }
  }
  if (line.startsWith("__meta:")) {
    const idx = line.indexOf("__", 7);
    if (idx >= 0) {
      return line.slice(0, idx + 2);
    }
  }
  return undefined;
}

function isIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code >= 128
  );
}

function isIdentChar(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function longOpen(line: string, pos: number): { level: number; last: number } | undefined {
  if (line.charCodeAt(pos) !== 91) {
    return undefined;
  }
  let j = pos + 1;
  let level = 0;
  while (line.charCodeAt(j) === 61) {
    level += 1;
    j += 1;
  }
  if (line.charCodeAt(j) !== 91) {
    return undefined;
  }
  return { level, last: j };
}

function analyze(lines: string[], isCart: boolean): Analyzed {
  const result: Analyzed = {
    code: [],
    directive: [],
    multi: [],
    tokens: [],
  };
  let inLua = !isCart;
  let longClose: string | undefined;

  for (let li = 0; li < lines.length; li += 1) {
    let line = lines[li];
    if (li === 0 && line.startsWith("\uFEFF")) {
      line = line.slice(1);
    }
    if (isCart) {
      const section = isSectionDelimiter(line);
      if (section) {
        result.code[li] = false;
        inLua = section === "__lua__";
      } else {
        result.code[li] = inLua;
      }
    } else {
      result.code[li] = true;
    }

    const toks: Token[] = [];
    result.tokens[li] = toks;
    if (!result.code[li]) {
      continue;
    }

    let startPos = 0;
    if (longClose) {
      result.multi[li] = true;
      const idx = line.indexOf(longClose);
      if (idx < 0) {
        startPos = line.length;
      } else {
        startPos = idx + longClose.length;
        longClose = undefined;
      }
    } else if (/^[ \t]*#include/.test(line)) {
      result.directive[li] = true;
      startPos = line.length;
    }

    let i = startPos;
    while (i < line.length) {
      const code = line.charCodeAt(i);
      if (code === 32 || code === 9 || code === 11 || code === 12) {
        i += 1;
      } else if (code === 45 && line.charCodeAt(i + 1) === 45) {
        const opening = longOpen(line, i + 2);
        if (opening) {
          const close = `]${"=".repeat(opening.level)}]`;
          const end = line.indexOf(close, opening.last + 1);
          if (end >= 0) {
            i = end + close.length;
          } else {
            longClose = close;
            result.multi[li] = true;
            break;
          }
        } else {
          break;
        }
      } else if (code === 47 && line.charCodeAt(i + 1) === 47) {
        break;
      } else if (code === 34 || code === 39) {
        const quote = code;
        const start = i;
        i += 1;
        while (i < line.length) {
          const c = line.charCodeAt(i);
          if (c === 92) {
            i += 2;
          } else if (c === quote) {
            i += 1;
            break;
          } else {
            i += 1;
          }
        }
        if (i > line.length + 1) {
          i = line.length + 1;
        }
        toks.push({ kind: "string", text: line.slice(start, Math.min(i, line.length)) });
      } else if (code === 91) {
        const opening = longOpen(line, i);
        if (opening) {
          const close = `]${"=".repeat(opening.level)}]`;
          const end = line.indexOf(close, opening.last + 1);
          if (end >= 0) {
            toks.push({ kind: "string", text: line.slice(i, end + close.length) });
            i = end + close.length;
          } else {
            longClose = close;
            result.multi[li] = true;
            break;
          }
        } else {
          toks.push({ kind: "symbol", text: "[" });
          i += 1;
        }
      } else if (isIdentStart(code)) {
        const start = i;
        i += 1;
        while (i < line.length && isIdentChar(line.charCodeAt(i))) {
          i += 1;
        }
        const text = line.slice(start, i);
        toks.push({ kind: KEYWORDS.has(text) ? "keyword" : "ident", text });
      } else if (isDigit(code) || (code === 46 && isDigit(line.charCodeAt(i + 1)))) {
        const start = i;
        i += 1;
        while (i < line.length) {
          const c = line.charCodeAt(i);
          if (isIdentChar(c) || c === 46) {
            i += 1;
          } else {
            break;
          }
        }
        toks.push({ kind: "number", text: line.slice(start, i) });
      } else {
        toks.push({ kind: "symbol", text: String.fromCharCode(code) });
        i += 1;
      }
    }
  }
  return result;
}

function isKw(tok: Token | undefined, text: string): boolean {
  return tok !== undefined && tok.kind === "keyword" && tok.text === text;
}

function findKwAfter(tokens: Token[], startIdx: number, text: string): number | undefined {
  for (let i = startIdx + 1; i < tokens.length; i += 1) {
    if (isKw(tokens[i], text)) {
      return i;
    }
  }
  return undefined;
}

function matchingParen(tokens: Token[], openIdx: number): number | undefined {
  if (tokens[openIdx]?.text !== "(") {
    return undefined;
  }
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const text = tokens[i].text;
    if (text === "(") {
      depth += 1;
    } else if (text === ")") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return undefined;
}

function hasCodeAfter(tokens: Token[], idx: number): boolean {
  for (let i = idx + 1; i < tokens.length; i += 1) {
    if (tokens[i].text !== ";") {
      return true;
    }
  }
  return false;
}

function firstFunctionParamsClose(tokens: Token[]): number | undefined {
  for (let i = 0; i < tokens.length; i += 1) {
    if (isKw(tokens[i], "function")) {
      let openIdx: number | undefined;
      for (let j = i + 1; j < tokens.length; j += 1) {
        if (tokens[j].text === "(") {
          openIdx = j;
          break;
        }
      }
      if (openIdx === undefined) {
        return undefined;
      }
      return matchingParen(tokens, openIdx);
    }
  }
  return undefined;
}

function classifyTokens(tokens: Token[], base: string, options: SmartEnterOptions): LineClass {
  const body = base + indentUnit(options);
  const result = (action: ActionKind, closer = ""): LineClass => ({ action, closer, base, body });
  const n = tokens.length;
  if (n === 0) {
    return result("pass");
  }
  const first = tokens[0];
  const last = tokens[n - 1];

  if (isKw(first, "if") || isKw(first, "while")) {
    let sep: number | undefined;
    let shorthand = false;
    if (tokens[1]?.text === "(") {
      const close = matchingParen(tokens, 1);
      const nextToken = close !== undefined ? tokens[close + 1] : undefined;
      const isSeparator =
        nextToken?.kind === "keyword" &&
        (nextToken.text === "do" || (isKw(first, "if") && nextToken.text === "then"));
      if (isSeparator && close !== undefined) {
        sep = close + 1;
      } else {
        shorthand = true;
      }
    } else {
      sep = findKwAfter(tokens, 0, "then") ?? findKwAfter(tokens, 0, "do");
      if (isKw(first, "while") && sep !== undefined && !isKw(tokens[sep], "do")) {
        sep = findKwAfter(tokens, 0, "do");
      }
    }
    if (shorthand || sep === undefined) {
      return result("same");
    }
    if (isKw(last, "end")) {
      return result("pass");
    }
    return hasCodeAfter(tokens, sep) ? result("body") : result("block", "end");
  }

  if (isKw(first, "for")) {
    if (isKw(last, "end")) {
      return result("pass");
    }
    const sep = findKwAfter(tokens, 0, "do");
    if (sep === undefined) {
      return result("same");
    }
    return hasCodeAfter(tokens, sep) ? result("body") : result("block", "end");
  }

  if (isKw(first, "do")) {
    if (isKw(last, "end")) {
      return result("pass");
    }
    return hasCodeAfter(tokens, 0) ? result("body") : result("block", "end");
  }

  if (isKw(first, "repeat")) {
    if (findKwAfter(tokens, 0, "until") !== undefined) {
      return result("pass");
    }
    return hasCodeAfter(tokens, 0) ? result("body") : result("block", "until");
  }

  if (isKw(first, "elseif")) {
    if (isKw(last, "end")) {
      return result("pass");
    }
    const sep = findKwAfter(tokens, 0, "then") ?? findKwAfter(tokens, 0, "do");
    return sep === undefined ? result("same") : result("body");
  }

  if (isKw(first, "else")) {
    return isKw(last, "end") ? result("pass") : result("body");
  }

  if (isKw(first, "end") || isKw(first, "until")) {
    return result("pass");
  }

  for (const tok of tokens) {
    if (isKw(tok, "function")) {
      if (isKw(last, "end")) {
        return result("pass");
      }
      const close = firstFunctionParamsClose(tokens);
      if (close === undefined) {
        return result("pass");
      }
      return hasCodeAfter(tokens, close) ? result("body") : result("block", "end");
    }
  }

  return result("pass");
}

function baseIndent(line: string): string {
  const stripped = line.startsWith("\uFEFF") ? line.slice(1) : line;
  const match = /^[ \t]*/.exec(stripped);
  return match ? match[0] : "";
}

function analyzeWithLines(lines: LineInfo[], isCart: boolean): Analyzed {
  return analyze(
    lines.map((line) => line.content),
    isCart,
  );
}

function classifyAt(
  lines: LineInfo[],
  isCart: boolean,
  lineIndex: number,
  options: SmartEnterOptions,
  analyzed?: Analyzed,
): LineClass | undefined {
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) {
    return undefined;
  }
  if (!analyzed) {
    analyzed = analyzeWithLines(lines, isCart);
  }
  if (!analyzed.code[lineIndex] || analyzed.directive[lineIndex] || analyzed.multi[lineIndex]) {
    return undefined;
  }
  return classifyTokens(analyzed.tokens[lineIndex] ?? [], baseIndent(lines[lineIndex].content), options);
}

function lineEndingFor(lines: LineInfo[], lineIndex: number): string {
  const current = lines[lineIndex]?.ending;
  if (current) {
    return current;
  }
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const line of lines) {
    if (!line.ending) {
      continue;
    }
    if (!counts.has(line.ending)) {
      order.push(line.ending);
      counts.set(line.ending, 0);
    }
    counts.set(line.ending, (counts.get(line.ending) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const ending of order) {
    const count = counts.get(ending) ?? 0;
    if (count > bestCount) {
      best = ending;
      bestCount = count;
    }
  }
  return best || "\n";
}

export function planSmartEnter(
  text: string,
  isCart: boolean,
  line: number,
  character: number,
  rawOptions: Partial<SmartEnterOptions>,
): LocalEnterPlan {
  const options = normalizeSmartEnterOptions(rawOptions);
  const lines = splitLines(text);
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) {
    return { status: "pass" };
  }
  const content = lines[line].content;
  if (!Number.isInteger(character) || character < 0 || character > content.length) {
    return { status: "pass" };
  }
  if (!/^[ \t]*$/.test(content.slice(character))) {
    return { status: "pass" };
  }
  const cls = classifyAt(lines, isCart, line, options);
  if (!cls || cls.action === "pass") {
    return { status: "pass" };
  }
  const eol = lineEndingFor(lines, line);
  let newText: string;
  let indent: string;
  if (cls.action === "block") {
    newText = `${eol}${cls.body}${eol}${cls.base}${cls.closer}`;
    indent = cls.body;
  } else if (cls.action === "body") {
    newText = `${eol}${cls.body}`;
    indent = cls.body;
  } else {
    newText = `${eol}${cls.base}`;
    indent = cls.base;
  }
  return {
    status: "apply",
    edits: [
      {
        range: {
          start: { line, character },
          end: { line, character: content.length },
        },
        newText,
      },
    ],
    cursor: { line: line + 1, character: indent.length },
  };
}

export function indentAfterLine(
  text: string,
  isCart: boolean,
  line: number,
  rawOptions: Partial<SmartEnterOptions>,
): string | null {
  const options = normalizeSmartEnterOptions(rawOptions);
  const lines = splitLines(text);
  const cls = classifyAt(lines, isCart, line, options);
  if (!cls) {
    return null;
  }
  if (cls.action === "block" || cls.action === "body") {
    return cls.body;
  }
  return cls.base;
}

function isValidPosition(pos: unknown): pos is EnterPosition {
  if (!pos || typeof pos !== "object") {
    return false;
  }
  const p = pos as Record<string, unknown>;
  return (
    typeof p.line === "number" &&
    Number.isInteger(p.line) &&
    p.line >= 0 &&
    typeof p.character === "number" &&
    Number.isInteger(p.character) &&
    p.character >= 0
  );
}

function splitReplacementLines(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      lines.push(text.slice(start, i));
      if (text.charCodeAt(i + 1) === 10) {
        i += 2;
      } else {
        i += 1;
      }
      start = i;
    } else if (c === 10) {
      lines.push(text.slice(start, i));
      i += 1;
      start = i;
    } else {
      i += 1;
    }
  }
  lines.push(text.slice(start));
  return lines;
}

function simulateEdits(lines: string[], edits: EnterTextEdit[]): string[] {
  const simulated = [...lines];
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const edit = edits[i];
    const startLine = edit.range.start.line;
    const endLine = edit.range.end.line;
    const startCol = edit.range.start.character;
    const endCol = edit.range.end.character;
    const prefix = simulated[startLine].slice(0, startCol);
    const suffix = simulated[endLine].slice(endCol);
    const replacement = splitReplacementLines(edit.newText);
    replacement[0] = prefix + replacement[0];
    replacement[replacement.length - 1] = replacement[replacement.length - 1] + suffix;
    simulated.splice(startLine, endLine - startLine + 1, ...replacement);
  }
  return simulated;
}

export function validateEnterResponse(
  response: unknown,
  documentLines: string[],
): ValidatedEnterResponse {
  if (!response || typeof response !== "object" || Array.isArray(response)) {
    return { status: "invalid", reason: "malformed response" };
  }
  const obj = response as Record<string, unknown>;
  if (obj.protocolVersion !== 1) {
    return { status: "invalid", reason: "unsupported protocol version" };
  }
  if (obj.status === "pass") {
    return { status: "pass" };
  }
  if (obj.status !== "apply") {
    return { status: "invalid", reason: "unknown status" };
  }
  if (!Array.isArray(obj.edits) || obj.edits.length === 0) {
    return { status: "invalid", reason: "missing edits" };
  }
  if (!isValidPosition(obj.cursor)) {
    return { status: "invalid", reason: "missing cursor" };
  }
  const edits: EnterTextEdit[] = [];
  let lastLine = -1;
  let lastCol = -1;
  for (const rawEdit of obj.edits) {
    if (!rawEdit || typeof rawEdit !== "object" || Array.isArray(rawEdit)) {
      return { status: "invalid", reason: "malformed edit" };
    }
    const edit = rawEdit as Record<string, unknown>;
    if (typeof edit.newText !== "string" || !edit.range || typeof edit.range !== "object") {
      return { status: "invalid", reason: "malformed edit" };
    }
    const range = edit.range as Record<string, unknown>;
    if (!isValidPosition(range.start) || !isValidPosition(range.end)) {
      return { status: "invalid", reason: "malformed edit range" };
    }
    const start = range.start;
    const end = range.end;
    if (start.line >= documentLines.length || end.line >= documentLines.length) {
      return { status: "invalid", reason: "edit line out of range" };
    }
    if (
      start.character > documentLines[start.line].length ||
      end.character > documentLines[end.line].length
    ) {
      return { status: "invalid", reason: "edit character out of range" };
    }
    if (
      start.line > end.line ||
      (start.line === end.line && start.character > end.character)
    ) {
      return { status: "invalid", reason: "reversed edit range" };
    }
    if (start.line < lastLine || (start.line === lastLine && start.character < lastCol)) {
      return { status: "invalid", reason: "overlapping or unsorted edits" };
    }
    edits.push({
      range: {
        start: { line: start.line, character: start.character },
        end: { line: end.line, character: end.character },
      },
      newText: edit.newText,
    });
    lastLine = end.line;
    lastCol = end.character;
  }

  const simulated = simulateEdits(documentLines, edits);
  const cursor = obj.cursor as EnterPosition;
  if (cursor.line >= simulated.length || cursor.character > simulated[cursor.line].length) {
    return { status: "invalid", reason: "cursor out of range" };
  }
  return {
    status: "apply",
    edits,
    cursor: { line: cursor.line, character: cursor.character },
  };
}

export function applyEnterEditsToLines(
  lines: string[],
  edits: EnterTextEdit[],
): string[] {
  return simulateEdits(lines, edits);
}
