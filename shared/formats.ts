// Parsers for the two translatable file formats, ported from the Python
// translator (msgfile.py, txtfile.py).
//
// Every entry keeps the offsets of its text span in the decoded source, so a
// file can be rebuilt by copying a template byte for byte and swapping only
// those spans. Lines are paired by position, never by id: several game files
// reuse the same id (e.g. "000") for different lines.

export type Format = "msg" | "txt";

export interface Entry {
  /** Line id as written in the file ({id} for .msg, N for numbered .txt, line number for free text). */
  id: string;
  /** Second {} field of a .msg entry (sound/lip-sync id). Always "" for .txt. */
  sound: string;
  /** Text as shown to reviewers. In .msg, internal line breaks are joined with spaces. */
  text: string;
  /** Text exactly as stored in the file. */
  raw: string;
  start: number;
  end: number;
}

export function formatOf(path: string): Format | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".msg")) return "msg";
  if (lower.endsWith(".txt")) return "txt";
  return null;
}

// {id}{sound}{text}. The text is matched lazily up to the next "}", as in
// msgfile.py: braces never appear inside game text.
const MSG_ENTRY = /\{(\d+)\}\{([^}]*)\}\{(.*?)\}/gs;

export function normalizeMsgText(raw: string): string {
  return raw.replace(/\r?\n\s*/g, " ").trim();
}

export function parseMsg(source: string): Entry[] {
  const entries: Entry[] = [];
  for (const m of source.matchAll(MSG_ENTRY)) {
    const start = m.index! + m[0].length - 1 - m[3].length;
    entries.push({
      id: m[1],
      sound: m[2],
      text: normalizeMsgText(m[3]),
      raw: m[3],
      start,
      end: start + m[3].length,
    });
  }
  return entries;
}

const NUMBERED_LINE = /^(\d+):(.*)$/;

/**
 * Cutscene subtitle files come in two shapes: numbered "N:text" lines (most
 * files), or free text where every non-empty line is a unit. A file counts as
 * numbered when any line matches.
 */
export function parseTxt(source: string): Entry[] {
  const lines: { body: string; start: number }[] = [];
  const lineRe = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  for (const m of source.matchAll(lineRe)) {
    if (m[0] === "" && m.index === source.length) break;
    lines.push({ body: m[1], start: m.index! });
  }

  const numbered = lines.some((l) => NUMBERED_LINE.test(l.body));
  const entries: Entry[] = [];
  lines.forEach((line, i) => {
    if (numbered) {
      const m = NUMBERED_LINE.exec(line.body);
      if (!m) return;
      const start = line.start + m[1].length + 1;
      entries.push({ id: m[1], sound: "", text: m[2], raw: m[2], start, end: start + m[2].length });
    } else if (line.body.trim()) {
      entries.push({
        id: String(i + 1),
        sound: "",
        text: line.body,
        raw: line.body,
        start: line.start,
        end: line.start + line.body.length,
      });
    }
  });
  return entries;
}

export function parseEntries(format: Format, source: string): Entry[] {
  return format === "msg" ? parseMsg(source) : parseTxt(source);
}

/**
 * Copies `template` and replaces the text span of each entry, by position,
 * with `texts[i]`. Everything outside the spans (headers, comments, ids,
 * sound fields, blank lines, line endings) stays exactly as in the template.
 */
export function rebuild(format: Format, template: string, texts: string[]): string {
  const entries = parseEntries(format, template);
  if (entries.length !== texts.length) {
    throw new Error(`Expected ${entries.length} texts, got ${texts.length}`);
  }
  let out = "";
  let cursor = 0;
  entries.forEach((entry, i) => {
    out += template.slice(cursor, entry.start) + texts[i];
    cursor = entry.end;
  });
  return out + template.slice(cursor);
}

export interface PairedLine {
  index: number;
  id: string;
  sound: string;
  original: string;
  translated: string;
}

/**
 * Pairs original and translated entries by position. Returns an error when
 * the two files do not have the same entries (count, ids or sound fields),
 * since such a file cannot be reviewed line by line safely.
 */
export function pairEntries(
  original: Entry[],
  translated: Entry[],
): { lines: PairedLine[]; error?: string } {
  if (original.length !== translated.length) {
    return { lines: [], error: `Original has ${original.length} lines, translation has ${translated.length}` };
  }
  for (let i = 0; i < original.length; i++) {
    const o = original[i];
    const t = translated[i];
    if (o.id !== t.id || o.sound !== t.sound) {
      return { lines: [], error: `Line ${i + 1} differs: original {${o.id}}{${o.sound}}, translation {${t.id}}{${t.sound}}` };
    }
  }
  return {
    lines: original.map((o, i) => ({
      index: i,
      id: o.id,
      sound: o.sound,
      original: o.text,
      translated: translated[i].text,
    })),
  };
}
