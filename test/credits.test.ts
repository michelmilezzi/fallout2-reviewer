import assert from "node:assert/strict";
import { test } from "node:test";
import { addReviewerCredits, creditName, isCreditsFile } from "../server/credits.ts";
import { decodeCp1252, encodeCp1252 } from "../shared/codec.ts";

const CREDITS = [
  "#PROGRAMMING",
  "",
  "@Tradução (pt-br)",
  "Michel Luiz Milezzi",
  "Artur Barichello",
  "",
  "@Lead Programmer",
  "Jesse Reynolds",
  "",
  "@Special Thanks",
  "Thanks for playing, enjoy...",
].join("\r\n");

test("recognizes credits.txt in any folder and letter case", () => {
  assert.ok(isCreditsFile("CREDITS.TXT"));
  assert.ok(isCreditsFile("text/english/credits.txt"));
  assert.ok(isCreditsFile("original/data/Credits.Txt"));
  assert.ok(!isCreditsFile("cuts/credits2.txt"));
  assert.ok(!isCreditsFile("dialog/credits.msg"));
});

test("creates the review section right after the translation block", () => {
  const out = addReviewerCredits(CREDITS, ["Ana Souza", "José Silva"]);
  assert.equal(
    out,
    [
      "#PROGRAMMING",
      "",
      "@Tradução (pt-br)",
      "Michel Luiz Milezzi",
      "Artur Barichello",
      "",
      "@Revisão (pt-br)",
      "Ana Souza",
      "José Silva",
      "",
      "@Lead Programmer",
      "Jesse Reynolds",
      "",
      "@Special Thanks",
      "Thanks for playing, enjoy...",
    ].join("\r\n"),
  );
});

test("appends to an existing section and skips names already there", () => {
  const once = addReviewerCredits(CREDITS, ["Ana Souza"])!;
  assert.equal(addReviewerCredits(once, ["ana souza", "ANA  SOUZA"]), null, "same name, other case or spacing");
  assert.equal(addReviewerCredits(once, ["Ana Sóuza"]), null, "accents are ignored when comparing");
  const twice = addReviewerCredits(once, ["Ana Souza", "Bruno Lima", "Bruno Lima"])!;
  assert.match(twice, /@Revisão \(pt-br\)\r\nAna Souza\r\nBruno Lima\r\n\r\n@Lead Programmer/);
  assert.equal(twice.split("@Revisão").length, 2, "one section only");
});

test("keeps every other byte, cp1252 and CRLF included", () => {
  const bytes = encodeCp1252(CREDITS);
  const out = encodeCp1252(addReviewerCredits(decodeCp1252(bytes), ["Zé Ninguém"])!);
  const inserted = encodeCp1252("\r\n\r\n@Revisão (pt-br)\r\nZé Ninguém");
  const at = Buffer.from(bytes).indexOf(Buffer.from(encodeCp1252("Artur Barichello"))) + "Artur Barichello".length;
  assert.deepEqual(Buffer.from(out), Buffer.concat([Buffer.from(bytes.slice(0, at)), Buffer.from(inserted), Buffer.from(bytes.slice(at))]));
  assert.ok(!/(?<!\r)\n/.test(decodeCp1252(out)), "no bare LF");
  assert.ok(out.includes(0xe3), "ã is the cp1252 byte, not UTF-8");
});

test("without a translation block the section goes before the first section", () => {
  const plain = "@Lead Programmer\r\nJesse Reynolds\r\n";
  assert.equal(addReviewerCredits(plain, ["Ana"]), "@Revisão (pt-br)\r\nAna\r\n\r\n@Lead Programmer\r\nJesse Reynolds\r\n");
  assert.equal(addReviewerCredits("Thanks", ["Ana"]), "Thanks\r\n\r\n@Revisão (pt-br)\r\nAna".replace(/\r\n/g, "\n"), "LF files stay LF");
});

test("credit names are public, one line, cp1252, and never an email or header", () => {
  assert.equal(creditName("Ana Souza"), "Ana Souza");
  assert.equal(creditName("  João\n Ninguém  "), "João Ninguém");
  assert.equal(creditName("ana@example.com"), "anaexample.com", "no @ ever reaches the file");
  assert.equal(creditName("@Lead Programmer"), "Lead Programmer", "cannot start a section");
  assert.equal(creditName("#comment"), "comment");
  assert.equal(creditName("Erdős Pál"), "Erdos Pál", "accents cp1252 lacks fall back to the letter");
  assert.equal(creditName("Łukasz"), "ukasz");
  assert.equal(creditName("李小龍"), null);
  assert.equal(creditName("   "), null);
  assert.equal(creditName("\u0085\u0090"), null);
  for (const name of ["Ana Souza", "João", "Erdős Pál", "x".repeat(200)]) {
    const n = creditName(name)!;
    assert.doesNotThrow(() => encodeCp1252(n));
    assert.ok(n.length <= 60);
  }
});
