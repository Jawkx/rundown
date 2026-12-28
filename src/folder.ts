import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RundownError, type Problem } from "./problems.ts";
import type { Repo } from "./repo.ts";

/** Goes up when a tool that reads older folders would get a newer one wrong. */
const FORMAT = 1;
/** Holds a project's rundowns, one folder each. */
const HOME = ".rundown";
const MANIFEST = "rundown.json";

/** What `rundown.json` says about the folder it's in. */
export type Manifest = {
  format: typeof FORMAT;
  repo: string;
  pr?: number;
  base: string;
  head: string;
  /** The SHA-256 of every other file in the rundown, by its path in the folder. */
  files: Record<string, string>;
};

/**
 * Where a rundown's folder goes. One that's already in its folder stays there. Others go in the
 * project, named after the PR when its number is known, so a rebuild lands in the same place.
 */
export function folderFor(source: string, repo: Repo, pr: number | undefined): string {
  const here = path.dirname(path.resolve(source));
  const placed = existsSync(path.join(here, MANIFEST)) || path.basename(path.dirname(here)) === HOME;
  if (path.basename(source) === "rundown.md" && placed) return here;
  const branch = repo.branch?.replace(/[^\w.-]+/g, "-").replace(/^[.-]+/, "");
  const name = pr !== undefined ? `pr-${pr}` : branch ? branch : `commit-${repo.head.slice(0, 7)}`;
  return path.join(repo.root, HOME, name);
}

/**
 * Writes a rundown's folder and its `rundown.json`. Replaces only what an earlier build wrote:
 * when someone has since edited a file it would replace, it throws and changes nothing.
 */
export function writeFolder(dir: string, files: Map<string, Buffer>, repo: Repo, pr: number | undefined): Manifest {
  const old = readManifest(dir);
  const problems: Problem[] = [];
  const changed = [...files].filter(([name, bytes]) => {
    const file = path.join(dir, name);
    if (!existsSync(file)) return true;
    const found = readFileSync(file);
    if (found.equals(bytes)) return false;
    if (old === undefined)
      problems.push({ line: 0, message: `${file} is already there, and Rundown didn't make it. Pass another folder with --out` });
    else if (!generated(name) && old.files[name] !== sha256(found))
      problems.push({ line: 0, message: `${file} was edited after the last build, and this build would replace it. Build from the rundown.md in that folder, or move the file away` });
    return true;
  });
  if (problems.length > 0) throw new RundownError(problems);

  for (const [name, bytes] of changed) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  // Pictures from the PR that it no longer changes. The author's own files are never removed.
  for (const name of Object.keys(old?.files ?? {}))
    if (generated(name) && !files.has(name)) rmSync(path.join(dir, name), { force: true });

  const number = pr ?? old?.pr;
  const manifest: Manifest = {
    format: FORMAT,
    repo: repo.name,
    ...(number === undefined ? {} : { pr: number }),
    base: repo.base,
    head: repo.head,
    files: Object.fromEntries([...files].map(([name, bytes]) => [name, sha256(bytes)] as const).toSorted(([a], [b]) => (a < b ? -1 : 1))),
  };
  writeFileSync(path.join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  hideFromGit(path.dirname(dir));
  return manifest;
}

/** Whether Rundown made this file, going by a path that may come from someone else's folder. */
function generated(name: string): boolean {
  return name === "index.html" || (/^assets\/[^\\]+$/.test(name) && path.posix.normalize(name) === name);
}

function readManifest(dir: string): Manifest | undefined {
  const file = path.join(dir, MANIFEST);
  if (!existsSync(file)) return undefined;
  let manifest: Partial<Manifest> | null;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    manifest = null;
  }
  if (manifest?.format === FORMAT && typeof manifest.files === "object" && manifest.files !== null) return manifest as Manifest;
  const message = typeof manifest?.format === "number" && manifest.format > FORMAT
    ? `${dir} was made by a newer Rundown. Update Rundown, or pass another folder with --out`
    : `${file} isn't one that Rundown wrote. Pass another folder with --out`;
  throw new RundownError([{ line: 0, message }]);
}

/** A folder can ignore itself, so the project's own .gitignore stays as it is. */
function hideFromGit(home: string) {
  if (path.basename(home) !== HOME) return;
  const file = path.join(home, ".gitignore");
  if (!existsSync(file)) writeFileSync(file, "*\n");
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
