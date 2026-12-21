import assert from "node:assert/strict";
import { test } from "node:test";
import { STAR_REPOS, StarCounter } from "../server/stars.ts";

const names = STAR_REPOS.map((r) => r.name);

test("serves plain links with no counts when there is no GitHub source", async () => {
  const list = await new StarCounter().get();
  assert.deepEqual(list.map((r) => r.name), names);
  assert.deepEqual(list.map((r) => r.url), names.map((n) => `https://github.com/${n}`));
  assert.ok(list.every((r) => r.stars === null));
});

test("caches counts for the ttl and asks GitHub once per repo per refresh", async () => {
  let clock = 0;
  const calls: string[] = [];
  const counter = new StarCounter(async (name) => (calls.push(name), name.length), 1000, () => clock);
  const [a, b] = await Promise.all([counter.get(), counter.get()]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.map((r) => r.stars), names.map((n) => n.length));
  assert.equal(calls.length, names.length);
  clock = 999;
  await counter.get();
  assert.equal(calls.length, names.length);
  clock = 1000;
  await counter.get();
  assert.equal(calls.length, names.length * 2);
});

test("keeps the last good count of a repo whose refresh fails", async (t) => {
  t.mock.method(console, "error", () => {});
  let clock = 0;
  let fail = false;
  const counter = new StarCounter(
    async (name) => {
      if (fail && name === names[0]) throw new Error("rate limited");
      return clock + 5;
    },
    10,
    () => clock,
  );
  assert.deepEqual((await counter.get()).map((r) => r.stars), names.map(() => 5));
  clock = 20;
  fail = true;
  assert.deepEqual((await counter.get()).map((r) => r.stars), [5, ...names.slice(1).map(() => 25)]);
});

test("a repo that never answered has a null count, the others still show", async (t) => {
  t.mock.method(console, "error", () => {});
  const counter = new StarCounter(async (name) => {
    if (name === names[1]) throw new Error("not found");
    return 3;
  });
  const list = await counter.get();
  assert.equal(list[0].stars, 3);
  assert.equal(list[1].stars, null);
});
