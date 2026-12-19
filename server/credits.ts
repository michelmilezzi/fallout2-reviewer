// CREDITS.TXT is not reviewed line by line: it is nearly all names, and the
// translation adds its own "@Tradução (pt-br)" block, so it never pairs with
// the original. Instead Ludovico keeps a "@Revisão (pt-br)" section in the
// translated file and adds each reviewer whose pull request was merged.
//
// The file is cp1252 with CRLF, like every game file: callers decode and
// encode it with shared/codec.ts, and these functions only insert whole lines,
// so every other byte stays as it was.

import { publicName } from "./reviews.ts";
import { unencodableChars } from "../shared/codec.ts";

export const REVIEW_HEADER = "@Revisão (pt-br)";
const TRANSLATION_HEADER = "@Tradução (pt-br)";

/** True for credits.txt in any folder, any letter case. */
export function isCreditsFile(path: string): boolean {
  return /(^|\/)credits\.txt$/i.test(path);
}

/** Lowercase without accents, for comparing names and headers. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * A reviewer's name as one credits line: the public display name, written
 * only with characters cp1252 can hold (accents that cp1252 lacks fall back to
 * the plain letter). No "@" survives, so neither an email address nor a
 * section header can get in. Null when nothing printable is left.
 */
export function creditName(name: string): string | null {
  if (!name.trim()) return null;
  const clean = publicName(name);
  if (clean === "Anonymous contributor" && fold(name) !== "anonymous contributor") return null;
  let out = "";
  for (const ch of clean.normalize("NFC")) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x80 && code < 0xa0) continue; // C1 controls
    if (!unencodableChars(ch).length) {
      out += ch;
      continue;
    }
    // e.g. "ő" -> "o", "Ł" has no decomposition and is dropped
    for (const part of ch.normalize("NFD")) {
      if (!/\p{M}/u.test(part) && !unencodableChars(part).length) out += part;
    }
  }
  out = out.replace(/ +/g, " ").trim();
  return out && /[\p{L}\p{N}]/u.test(out) ? out : null;
}

/** Index just past the last line of the block that starts at `header` (a blank line or the next header ends it). */
function blockEnd(lines: string[], header: number): number {
  let i = header + 1;
  while (i < lines.length && lines[i].trim() !== "" && !/^[@#]/.test(lines[i])) i++;
  return i;
}

/**
 * Adds `names` (already cleaned with creditName) to the "@Revisão (pt-br)"
 * section, skipping names already listed there. A missing section is created
 * right after the "@Tradução (pt-br)" block. Returns the new text, or null
 * when nothing had to change.
 */
export function addReviewerCredits(source: string, names: string[]): string | null {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(eol);
  const headerIndex = (title: string) => lines.findIndex((l) => fold(l) === fold(title));

  const review = headerIndex(REVIEW_HEADER);
  const listed = new Set(review >= 0 ? lines.slice(review + 1, blockEnd(lines, review)).map(fold) : []);
  const add: string[] = [];
  for (const name of names) {
    if (!listed.has(fold(name))) {
      listed.add(fold(name));
      add.push(name);
    }
  }
  if (!add.length) return null;

  if (review >= 0) {
    lines.splice(blockEnd(lines, review), 0, ...add);
  } else {
    const translation = headerIndex(TRANSLATION_HEADER);
    if (translation >= 0) {
      const end = blockEnd(lines, translation);
      // A blank line before the new section; the one that ended the
      // translation block (if any) now separates it from the next section.
      lines.splice(end, 0, "", REVIEW_HEADER, ...add);
    } else {
      const firstSection = lines.findIndex((l) => l.startsWith("@"));
      if (firstSection >= 0) lines.splice(firstSection, 0, REVIEW_HEADER, ...add, "");
      else lines.push(...(lines.at(-1) === "" ? [] : [""]), REVIEW_HEADER, ...add);
    }
  }
  return lines.join(eol);
}
