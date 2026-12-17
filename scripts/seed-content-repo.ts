// Builds the content repository layout from the Python translator's folders:
//
//   original/{dialog,game,cuts}/...   English files from the game
//   translated/{dialog,game,cuts}/... machine translation to review
//
// Usage: node scripts/seed-content-repo.ts <fallout2_ptbr dir> <new repo dir>
// Then create an empty GitHub repo and push the result.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error("Usage: node scripts/seed-content-repo.ts <fallout2_ptbr dir> <new repo dir>");
  process.exit(1);
}
if (existsSync(target) && readdirSync(target).length) {
  console.error(`${target} is not empty`);
  process.exit(1);
}

// folder in the repo -> [originals, translations, extensions]
const FOLDERS: Record<string, [string, string, string[]]> = {
  dialog: ["resources/en_us/dialog", "traduzido", [".msg"]],
  game: ["resources/en_us/game", "traduzido_game", [".msg"]],
  cuts: ["resources/en_us/cuts", "traduzido_cuts", [".txt"]],
};

for (const [folder, [originals, translations, exts]] of Object.entries(FOLDERS)) {
  const translated = new Map(readdirSync(join(source, translations)).map((n) => [n.toLowerCase(), n]));
  mkdirSync(join(target, "original", folder), { recursive: true });
  mkdirSync(join(target, "translated", folder), { recursive: true });
  let copied = 0;
  let missing = 0;
  for (const name of readdirSync(join(source, originals))) {
    if (!exts.some((e) => name.toLowerCase().endsWith(e))) continue;
    copyFileSync(join(source, originals, name), join(target, "original", folder, name));
    // translations keep the original's file name so both sides line up
    const t = translated.get(name.toLowerCase());
    if (t) {
      copyFileSync(join(source, translations, t), join(target, "translated", folder, name));
      copied++;
    } else {
      missing++;
    }
  }
  console.log(`${folder}: ${copied} translated, ${missing} without translation`);
}

writeFileSync(
  join(target, ".gitattributes"),
  "# Game files are cp1252 with CRLF line endings: git must never convert them.\n*.msg -text\n*.MSG -text\n*.txt -text\n*.TXT -text\n",
);
writeFileSync(
  join(target, "README.md"),
  "# Fallout 2 PT-BR translation\n\n`original/` holds the English game files, `translated/` the Brazilian Portuguese translation with the same names and format (cp1252, CRLF).\nReview happens in Ludovico, which opens one pull request per review session.\n",
);
execFileSync("git", ["init", "-q", "-b", "main"], { cwd: target });
execFileSync("git", ["add", "."], { cwd: target });
execFileSync("git", ["commit", "-qm", "Add original and machine-translated files"], { cwd: target, stdio: "inherit" });
console.log(`Content repo ready in ${target}`);
