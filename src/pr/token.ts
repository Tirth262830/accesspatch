import { createHash } from "node:crypto";
import { MissingTokenError } from "./types.js";

/**
 * The token comes from the environment and nowhere else.
 *
 * It is never written into a repository, never committed, never printed and
 * never included in an error. Everything that might echo it goes through
 * `redact()` first, and `tokenFingerprint()` is the only thing allowed near a
 * log line: eight hex characters that identify which token was used without
 * revealing a byte of it.
 */

export const DEFAULT_TOKEN_ENV = "GITHUB_TOKEN";

export interface TokenOptions {
  env?: Record<string, string | undefined>;
  name?: string;
}

export function resolveToken(options: TokenOptions = {}): string {
  const env = options.env ?? process.env;
  const name = options.name ?? DEFAULT_TOKEN_ENV;
  const raw = env[name];
  const token = typeof raw === "string" ? raw.trim() : "";
  if (!token) {
    throw new MissingTokenError(
      [
        `No GitHub token found in the environment variable ${name}.`,
        "",
        "AccessPatch reads the token from an environment variable only. It never writes it into the repository, never commits it and never prints it.",
        "",
        "Set one with Contents: read and write, and Pull requests: read and write, then run again:",
        "",
        `  export ${name}=<token>`,
        "  accesspatch scan <target> --pr --repo owner/name --base main",
        "",
        `To read a different variable, pass --token-env <NAME>.`,
      ].join("\n"),
    );
  }
  return token;
}

/** Replaces every occurrence of the secret, so a URL or header cannot leak it. */
export function redact(text: string, secret?: string): string {
  if (!secret) return text;
  const trimmed = secret.trim();
  if (!trimmed) return text;
  return text.split(trimmed).join("[redacted]");
}

/** A stable, non-reversible label for a token: safe to print. */
export function tokenFingerprint(secret: string): string {
  return createHash("sha256").update(secret).digest("hex").slice(0, 8);
}
