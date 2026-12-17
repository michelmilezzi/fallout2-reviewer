// Runs the parsers over the real Fallout 2 files when they are available:
// LUDOVICO_CORPUS points to a folder with original/ and translated/ (the same
// layout as the content repo). Skipped otherwise.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { decodeCp1252, encodeCp1252 } from "../shared/codec.ts";
import { formatOf, pairEntries, parseEntries, rebuild } from "../shared/formats.ts";

const corpus = process.env.LUDOVICO_CORPUS;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
  );
}

test("every translated file pairs with its original and rebuilds byte for byte", { skip: !corpus || !existsSync(corpus) }, () => {
  const originals = walk(join(corpus!, "original")).filter((p) => formatOf(p));
  const failures: string[] = [];
  let checked = 0;
  for (const path of originals) {
    const rel = relative(join(corpus!, "original"), path);
    const translatedPath = join(corpus!, "translated", rel);
    if (!existsSync(translatedPath)) continue;
    const format = formatOf(path)!;
    const original = decodeCp1252(readFileSync(path));
    const translatedBytes = readFileSync(translatedPath);
    const translated = decodeCp1252(translatedBytes);
    const pair = pairEntries(parseEntries(format, original), parseEntries(format, translated));
    if (pair.error) {
      failures.push(`${rel}: ${pair.error}`);
      continue;
    }
    const rebuilt = encodeCp1252(rebuild(format, original, parseEntries(format, translated).map((e) => e.raw)));
    if (!Buffer.from(rebuilt).equals(translatedBytes)) failures.push(`${rel}: rebuild differs`);
    checked++;
  }
  console.log(`checked ${checked} file pairs, ${failures.length} failures`);
  assert.deepEqual(failures.slice(0, 20), []);
  assert.ok(checked > 0);
});
