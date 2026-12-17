// Windows-1252 codec. Game files are cp1252; writing them with any other
// encoding breaks accented letters in game. Bytes 0x81, 0x8D, 0x8F, 0x90 and
// 0x9D are undefined in cp1252: they map to the same C1 code point so a
// decode/encode round trip is always lossless.

const HIGH = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
];

const ENCODE = new Map<number, number>();
for (let b = 0; b < 256; b++) {
  ENCODE.set(b >= 0x80 && b < 0xa0 ? HIGH[b - 0x80] : b, b);
}

export function decodeCp1252(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    out += String.fromCharCode(b >= 0x80 && b < 0xa0 ? HIGH[b - 0x80] : b);
  }
  return out;
}

/** Characters of `text` that cp1252 cannot represent, without repeats. */
export function unencodableChars(text: string): string[] {
  const bad = new Set<string>();
  for (const ch of text) {
    if (!ENCODE.has(ch.codePointAt(0)!)) bad.add(ch);
  }
  return [...bad];
}

export function encodeCp1252(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const b = ENCODE.get(text.charCodeAt(i));
    if (b === undefined) {
      throw new Error(`Character "${text[i]}" cannot be written in cp1252`);
    }
    out[i] = b;
  }
  return out;
}
