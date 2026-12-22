import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * git authentication without putting the token anywhere it can leak.
 *
 * The token is handed to git through an askpass helper that reads it from the
 * child process's environment. It never goes into a remote URL, so it never
 * lands in `.git/config`, and it is never written inside the checkout. The
 * helper lives in a temporary directory that is removed when the flow ends.
 */

export interface GitAuth {
  env: NodeJS.ProcessEnv;
  cleanup: () => Promise<void>;
}

const ASKPASS = [
  "#!/bin/sh",
  'case "$1" in',
  '  *sername*) printf "%s\\n" "x-access-token" ;;',
  '  *) printf "%s\\n" "$ACCESS_PATCH_GIT_TOKEN" ;;',
  "esac",
  "",
].join("\n");

export async function createGitAuth(token?: string): Promise<GitAuth> {
  const base: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
  };

  if (!token) {
    return { env: base, cleanup: async () => undefined };
  }

  const dir = await mkdtemp(join(tmpdir(), "accesspatch-git-"));
  const helper = join(dir, "askpass.sh");
  await writeFile(helper, ASKPASS, { mode: 0o700 });
  return {
    env: { ...base, GIT_ASKPASS: helper, ACCESS_PATCH_GIT_TOKEN: token },
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}
