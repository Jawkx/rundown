import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { buildPage } from "../src/page.ts";
import { openRepo } from "../src/repo.ts";

type Files = Record<string, string | null>;

/** A real Git repository whose `main` holds `before` and whose checked-out branch adds `after`. */
export function pullRequest(t: TestContext, before: Files, after: Files) {
  const dir = mkdtempSync(path.join(tmpdir(), "rundown-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "pipe" });
  const commit = (files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      if (text === null) rmSync(file);
      else writeFileSync(file, text);
    }
    git("add", "-A");
    git("commit", "-qm", "x", "--no-verify");
  };
  git("init", "-qb", "main");
  commit(before);
  git("checkout", "-qb", "feature");
  commit(after);
  return { dir, git, open: () => openRepo({ dir, base: "main" }) };
}

/** Only the page's HTML. */
export async function buildHtml(...args: Parameters<typeof buildPage>): Promise<string> {
  return (await buildPage(...args)).get("index.html")!.toString();
}

/** Builds a page into a folder, and returns the path of its index.html. */
export async function writePage(dir: string, ...args: Parameters<typeof buildPage>): Promise<string> {
  for (const [name, bytes] of await buildPage(...args)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  return path.join(dir, "index.html");
}

const NAMED: Record<string, string> = { lt: "<", gt: ">", quot: '"', amp: "&" };

/** The visible text of an HTML fragment. */
export function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:#x([0-9a-f]+)|(\w+));/gi, (_, hex, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : NAMED[name]!));
}
