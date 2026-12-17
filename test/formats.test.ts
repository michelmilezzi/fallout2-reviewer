import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCp1252, encodeCp1252, unencodableChars } from "../shared/codec.ts";
import { pairEntries, parseMsg, parseTxt, rebuild } from "../shared/formats.ts";
import { checkLine } from "../shared/checks.ts";

test("cp1252 round trips every byte", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.deepEqual(encodeCp1252(decodeCp1252(bytes)), bytes);
  assert.equal(decodeCp1252(Uint8Array.of(0x80, 0xe7, 0xe3)), "€çã");
  assert.deepEqual(unencodableChars("ação 😀 ok"), ["😀"]);
});

const MSG = [
  "# header {not an entry\r\n",
  "{100}{}{You see a brahmin.}\r\n",
  "# comment\r\n",
  "{000}{snd01}{First line\r\n   continued.}\r\n",
  "{000}{}{Same id, other text.}\r\n",
].join("");

test("parses .msg entries with sound fields, line breaks and repeated ids", () => {
  const entries = parseMsg(MSG);
  assert.deepEqual(
    entries.map((e) => [e.id, e.sound, e.text]),
    [
      ["100", "", "You see a brahmin."],
      ["000", "snd01", "First line continued."],
      ["000", "", "Same id, other text."],
    ],
  );
  assert.equal(MSG.slice(entries[1].start, entries[1].end), "First line\r\n   continued.");
});

test("rebuilds .msg from the original template, changing only text spans", () => {
  const out = rebuild("msg", MSG, ["Você vê um brahmin.", "Primeira linha.", "Mesmo id."]);
  assert.equal(
    out,
    [
      "# header {not an entry\r\n",
      "{100}{}{Você vê um brahmin.}\r\n",
      "# comment\r\n",
      "{000}{snd01}{Primeira linha.}\r\n",
      "{000}{}{Mesmo id.}\r\n",
    ].join(""),
  );
  assert.throws(() => rebuild("msg", MSG, ["one"]));
});

test("parses numbered and free-text .txt files", () => {
  const numbered = "1:First.\r\nnot numbered\r\n2:Second.\r\n";
  assert.deepEqual(parseTxt(numbered).map((e) => [e.id, e.text]), [["1", "First."], ["2", "Second."]]);
  assert.equal(rebuild("txt", numbered, ["Primeiro.", "Segundo."]), "1:Primeiro.\r\nnot numbered\r\n2:Segundo.\r\n");

  const free = "Line one\n\nLine three";
  assert.deepEqual(parseTxt(free).map((e) => [e.id, e.text]), [["1", "Line one"], ["3", "Line three"]]);
  assert.equal(rebuild("txt", free, ["Um", "Três"]), "Um\n\nTrês");
});

test("pairs by position and rejects files whose entries differ", () => {
  const original = parseMsg(MSG);
  assert.equal(pairEntries(original, parseMsg(MSG)).lines?.length, 3);
  assert.match(pairEntries(original, original.slice(1)).error!, /3 lines/);
  assert.match(pairEntries(original, parseMsg(MSG.replace("{snd01}", "{}"))).error!, /Line 2/);
});

test("length rule warns past 10% and 5 chars, strongly past 30%", () => {
  const kinds = (o: string, t: string) => checkLine("msg", o, t).map((i) => i.kind);
  assert.deepEqual(kinds("Yes.", "Sim, claro."), ["length-strong"]);
  assert.deepEqual(kinds("Stop", "Parem"), []);
  assert.deepEqual(kinds("a".repeat(50), "b".repeat(56)), ["length"]);
  assert.deepEqual(kinds("a".repeat(50), "b".repeat(54)), []);
  assert.deepEqual(kinds("Hi %s", "Oi"), ["format-codes"]);
  assert.deepEqual(kinds("Hi", "Oi {x}"), ["braces"]);
  assert.deepEqual(kinds("Hi", "Oi 😀"), ["encoding"]);
});
