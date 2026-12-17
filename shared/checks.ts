// Per-line checks, run live in the browser and again on the server before a
// file is marked as reviewed. "error" blocks marking; "warning" only flags.

import { unencodableChars } from "./codec.ts";
import type { Format } from "./formats.ts";

export interface LengthRule {
  /** Warn when the translation is more than this fraction longer... */
  ratio: number;
  /** ...and at least this many characters longer. */
  minExtraChars: number;
  /** Stronger flag past this fraction. */
  strongRatio: number;
}

export const DEFAULT_LENGTH_RULE: LengthRule = { ratio: 0.1, minExtraChars: 5, strongRatio: 0.3 };

export type IssueKind = "length" | "length-strong" | "format-codes" | "brackets" | "braces" | "encoding" | "line-break" | "empty";

export interface Issue {
  kind: IssueKind;
  severity: "warning" | "error";
  message: string;
}

/** Length as the player sees it: runs of whitespace count as one space. */
export function visibleLength(text: string): number {
  return text.replace(/\s+/g, " ").trim().length;
}

const FORMAT_CODE = /%[-+ 0#]*\d*(?:\.\d+)?[sdiucxXf%]/g;

function formatCodes(text: string): string {
  return (text.match(FORMAT_CODE) ?? []).sort().join(" ");
}

function count(text: string, ch: string): number {
  return text.split(ch).length - 1;
}

export function checkLine(format: Format, original: string, translated: string, rule = DEFAULT_LENGTH_RULE): Issue[] {
  const issues: Issue[] = [];

  const bad = unencodableChars(translated);
  if (bad.length) {
    issues.push({ kind: "encoding", severity: "error", message: `Cannot be saved in the game encoding: ${bad.join(" ")}` });
  }
  if (format === "msg" && /[{}]/.test(translated)) {
    issues.push({ kind: "braces", severity: "error", message: "Braces { } are not allowed in .msg text" });
  }
  if (format === "txt" && /[\r\n]/.test(translated)) {
    issues.push({ kind: "line-break", severity: "error", message: "Line breaks are not allowed in subtitle lines" });
  }
  if (formatCodes(original) !== formatCodes(translated)) {
    issues.push({ kind: "format-codes", severity: "error", message: `Format codes must match the original: ${formatCodes(original) || "none"}` });
  }
  if (count(original, "[") !== count(translated, "[")) {
    issues.push({ kind: "brackets", severity: "warning", message: "Different number of [ ] markers than the original" });
  }
  if (!translated.trim() && original.trim()) {
    issues.push({ kind: "empty", severity: "warning", message: "Translation is empty" });
  }

  const o = visibleLength(original);
  const t = visibleLength(translated);
  if (o > 0 && t - o >= rule.minExtraChars) {
    const pct = Math.round(((t - o) / o) * 100);
    if (t > o * (1 + rule.strongRatio)) {
      issues.push({ kind: "length-strong", severity: "warning", message: `${pct}% longer than the original (${t} vs ${o} chars)` });
    } else if (t > o * (1 + rule.ratio)) {
      issues.push({ kind: "length", severity: "warning", message: `${pct}% longer than the original (${t} vs ${o} chars)` });
    }
  }
  return issues;
}
