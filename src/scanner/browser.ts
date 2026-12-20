import { chromium, type Browser } from "playwright";

/**
 * Launch order is explicit so the tool works on a machine that has Chrome but
 * no downloaded Playwright build, and on CI that has the Playwright build only.
 */
export async function launchBrowser(): Promise<{ browser: Browser; note: string }> {
  const attempts: { label: string; launch: () => Promise<Browser> }[] = [];
  const explicit = process.env.ACCESS_PATCH_CHROMIUM_PATH;

  if (explicit) {
    attempts.push({
      label: `chromium at ${explicit}`,
      launch: () => chromium.launch({ executablePath: explicit }),
    });
  }
  attempts.push({ label: "playwright chromium", launch: () => chromium.launch() });
  attempts.push({ label: "installed Chrome (channel=chrome)", launch: () => chromium.launch({ channel: "chrome" }) });

  const failures: string[] = [];
  for (const attempt of attempts) {
    try {
      const browser = await attempt.launch();
      return { browser, note: attempt.label };
    } catch (error) {
      failures.push(`${attempt.label}: ${(error as Error).message.split("\n")[0]}`);
    }
  }
  throw new Error(
    "Could not start a browser. AccessPatch needs Chromium.\n" +
      "Fix it with one of:\n" +
      "  pnpm exec playwright install chromium\n" +
      "  export ACCESS_PATCH_CHROMIUM_PATH=/path/to/chrome\n" +
      "Tried:\n  " +
      failures.join("\n  "),
  );
}
