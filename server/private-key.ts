import { createPrivateKey } from "node:crypto";

/**
 * Reads a GitHub App private key however a secrets panel mangled it and
 * returns it as a PKCS#8 PEM, which every JWT library accepts. Accepted:
 * - the .pem as downloaded (PKCS#1 "BEGIN RSA PRIVATE KEY" or PKCS#8),
 * - newlines written as literal \n (or \r\n), or lost entirely, or turned into spaces,
 * - surrounding quotes,
 * - the whole .pem file base64 encoded on one line,
 * - only the base64 body, without the BEGIN/END lines.
 * Throws a message that never includes the key itself.
 */
export function normalizePrivateKey(raw: string, name = "GITHUB_APP_PRIVATE_KEY"): string {
  if (!raw.trim()) throw new Error(`${name} is empty`);
  let text = raw.trim().replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  text = text.replace(/\\r\\n|\\n|\\r/g, "\n");

  if (!text.includes("-----BEGIN")) {
    const compact = text.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/=_-]+$/.test(compact)) throw new Error(`${name} is not a PEM private key`);
    const decoded = Buffer.from(compact, "base64");
    const asText = decoded.toString("utf8");
    if (asText.includes("-----BEGIN")) {
      text = asText; // the whole .pem, base64 encoded
    } else {
      // Only the key body: DER bytes in PKCS#1 or PKCS#8.
      for (const type of ["pkcs1", "pkcs8"] as const) {
        try {
          return toPkcs8(createPrivateKey({ key: decoded, format: "der", type }));
        } catch {
          // try the next layout
        }
      }
      throw new Error(`${name} looks like base64 but is not a private key`);
    }
  }

  const match = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!match) throw new Error(`${name} has a BEGIN line but no matching END line`);
  const [, label, body] = match;
  const base64 = body.replace(/\s+/g, "");
  const lines = base64.match(/.{1,64}/g) ?? [];
  const pem = `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
  try {
    return toPkcs8(createPrivateKey(pem));
  } catch (err) {
    const why = (err as Error).message.includes("passphrase") ? "it is encrypted with a passphrase" : "OpenSSL cannot decode it";
    throw new Error(`${name} could not be read (${label}, ${why}). Paste the .pem file that GitHub downloaded, unchanged.`);
  }
}

function toPkcs8(key: ReturnType<typeof createPrivateKey>): string {
  return key.export({ format: "pem", type: "pkcs8" }) as string;
}
