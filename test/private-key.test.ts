import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { App } from "octokit";
import { normalizePrivateKey } from "../server/private-key.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
// GitHub downloads App keys as PKCS#1 ("BEGIN RSA PRIVATE KEY") with LF line breaks.
const pkcs1 = privateKey.export({ format: "pem", type: "pkcs1" }) as string;
const pkcs8 = privateKey.export({ format: "pem", type: "pkcs8" }) as string;
const body = (pem: string) => pem.split("\n").filter((l) => l && !l.startsWith("-----")).join("");

const variants: Record<string, string> = {
  "PKCS#1 as downloaded": pkcs1,
  "PKCS#8": pkcs8,
  "CRLF line breaks": pkcs1.replace(/\n/g, "\r\n"),
  "literal \\n": pkcs1.replace(/\n/g, "\\n"),
  "literal \\r\\n": pkcs1.replace(/\n/g, "\\r\\n"),
  "line breaks lost": pkcs1.replace(/\n/g, ""),
  "line breaks turned into spaces": pkcs1.replace(/\n/g, " "),
  "wrapped in quotes": `"${pkcs1.replace(/\n/g, "\\n")}"`,
  "whole .pem base64 encoded": Buffer.from(pkcs1).toString("base64"),
  "only the PKCS#1 body": body(pkcs1),
  "only the PKCS#8 body": body(pkcs8),
};

for (const [name, value] of Object.entries(variants)) {
  test(`reads a private key: ${name}`, () => {
    assert.equal(normalizePrivateKey(value), pkcs8);
  });
}

test("the normalized key signs a GitHub App JWT", async () => {
  const app = new App({ appId: 1, privateKey: normalizePrivateKey(pkcs1.replace(/\n/g, " ")) });
  const { token } = (await app.octokit.auth({ type: "app" })) as { token: string };
  assert.equal(token.split(".").length, 3);
  assert.ok(createPrivateKey(pkcs8));
});

test("refuses broken keys without echoing them", () => {
  assert.throws(() => normalizePrivateKey(""), /GITHUB_APP_PRIVATE_KEY is empty/);
  assert.throws(() => normalizePrivateKey("not a key!"), /not a PEM private key/);
  const truncated = pkcs1.slice(0, 400) + "\n-----END RSA PRIVATE KEY-----\n";
  assert.throws(() => normalizePrivateKey(truncated), (err: Error) => /could not be read/.test(err.message) && !err.message.includes(body(pkcs1).slice(0, 40)));
  assert.throws(() => normalizePrivateKey(pkcs1.replace(/-----END RSA PRIVATE KEY-----\n?/, "")), /no matching END/);
});
