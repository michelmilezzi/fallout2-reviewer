import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileSummary } from "../web/src/api.ts";
import { nextFile, randomFile, randomPool } from "../web/src/pick.ts";

const file = (path: string, extra: Partial<FileSummary> = {}): FileSummary => ({
  path,
  folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
  format: "msg",
  translated: true,
  state: "unreviewed",
  ...extra,
});

const files = [
  file("cuts/intro.txt", { format: "txt" }),
  file("dialog/a.msg", { state: "reviewed" }),
  file("dialog/b.msg", { translated: false }),
  file("dialog/c.msg"),
  file("game/z.msg", { state: "marked" }),
];

test("nextFile follows list order and skips untranslated files", () => {
  assert.equal(nextFile(files, "cuts/intro.txt")?.path, "dialog/a.msg");
  assert.equal(nextFile(files, "dialog/a.msg")?.path, "dialog/c.msg");
  assert.equal(nextFile(files, "game/z.msg"), null);
});

test("nextFile starts at the top for a path not in the list", () => {
  assert.equal(nextFile(files, "nope.msg")?.path, "cuts/intro.txt");
});

test("randomPool keeps translated, unreviewed files, by folder, without the current one", () => {
  assert.deepEqual(randomPool(files).map((f) => f.path), ["cuts/intro.txt", "dialog/c.msg"]);
  assert.deepEqual(randomPool(files, "dialog").map((f) => f.path), ["dialog/c.msg"]);
  assert.deepEqual(randomPool(files, "", "dialog/c.msg").map((f) => f.path), ["cuts/intro.txt"]);
});

test("randomFile picks from the pool and returns null when it is empty", () => {
  assert.equal(randomFile(files, "", undefined, () => 0.99)?.path, "dialog/c.msg");
  assert.equal(randomFile(files, "game"), null);
});
