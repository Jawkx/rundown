import { execFileSync } from "node:child_process";

/** Consecutive lines the PR replaced, in one file. Line numbers count from 1. */
export type Hunk = {
  /** Lines the PR removed, and the old line number of the first one. */
  oldStart: number;
  removed: string[];
  /** The added lines are `added` lines long, from `newStart`. When 0, the removal sits just after `newStart`. */
  newStart: number;
  added: number;
};
export type ChangedFile = {
  path: string;
  /** Its path before the PR, when the PR renamed it. */
  oldPath: string;
  added: number;
  removed: number;
  hunks: Hunk[];
};

/** A PR as Git sees it: the code at both ends and what changed between them. */
export type Repo = {
  name: string;
  /** The folder Git has checked the code out in. */
  root: string;
  /** The branch the PR is on, or undefined when `head` is a bare commit. */
  branch: string | undefined;
  head: string;
  base: string;
  files: ReadonlyMap<string, ChangedFile>;
  /** A file's content on one side, or undefined when it isn't there. */
  bytes(path: string, side: "before" | "after"): Buffer | undefined;
  /** A file's text on one side, or undefined when it isn't there or isn't text. */
  read(path: string, side: "before" | "after"): string | undefined;
  /** Where GitHub shows a file, when the repo is on GitHub. */
  url(path: string, side: "before" | "after", lines?: [number, number]): string | undefined;
};

export class GitError extends Error {}

/**
 * Opens the PR made of the commits on `head` since it left `base`. Reads commits only, so
 * edits that aren't committed never reach a page.
 */
export function openRepo(options: { dir: string; base?: string; head?: string }): Repo {
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
        cwd: options.dir,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      const stderr = String((cause as { stderr?: string }).stderr ?? cause).trim();
      throw new GitError(`git ${args[0]} failed: ${stderr}`, { cause });
    }
  };
  const attempt = (...args: string[]) => {
    try {
      return git(...args).trim();
    } catch {
      return undefined;
    }
  };
  const commit = (ref: string) => {
    const sha = attempt("rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`);
    if (sha === undefined) throw new GitError(`${ref} isn't a commit in this repository`);
    return sha;
  };

  if (attempt("rev-parse", "--git-dir") === undefined)
    throw new GitError(`${options.dir} isn't in a Git repository`);
  const head = commit(options.head ?? "HEAD");
  // `--head` can be a branch here, one on the server, or a commit.
  const branch = attempt("rev-parse", "--symbolic-full-name", "--end-of-options", options.head ?? "HEAD")
    ?.match(/^refs\/(?:heads|remotes\/[^/]+)\/(.+)$/m)?.[1];
  const baseRef =
    options.base ??
    ["origin/HEAD", "origin/main", "origin/master", "main", "master"].find(
      (ref) => attempt("rev-parse", "--verify", "--quiet", ref) !== undefined,
    );
  if (baseRef === undefined)
    throw new GitError("can't tell which branch this PR merges into. Pass --base <branch>");
  const base = attempt("merge-base", commit(baseRef), head);
  if (base === undefined) throw new GitError(`${baseRef} and this commit share no history`);
  if (base === head)
    throw new GitError(`there are no commits since ${baseRef}. Pass --base <branch or commit>`);

  const files = parseDiff(
    git("diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M", "-U0",
      "--src-prefix=a/", "--dst-prefix=b/", base, head),
  );
  const remote = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(
    attempt("remote", "get-url", "origin") ?? "",
  )?.[1];
  const root = git("rev-parse", "--show-toplevel").trim();
  const bytes: Repo["bytes"] = (path, side) => {
    // A renamed file is still found by its new name on the old side.
    const name = side === "before" ? (files.get(path)?.oldPath ?? path) : path;
    try {
      return execFileSync("git", ["cat-file", "blob", `${side === "before" ? base : head}:${name}`], {
        cwd: options.dir,
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return undefined;
    }
  };

  return {
    name: remote ?? root.split("/").at(-1) ?? root,
    root,
    branch,
    head,
    base,
    files,
    bytes,
    read(path, side) {
      const found = bytes(path, side);
      return found === undefined || found.includes(0) ? undefined : found.toString("utf8");
    },
    url(path, side, lines) {
      if (remote === undefined) return undefined;
      const name = side === "before" ? (files.get(path)?.oldPath ?? path) : path;
      const at = lines === undefined ? "" : `#L${lines[0]}-L${lines[1]}`;
      return `https://github.com/${remote}/blob/${side === "before" ? base : head}/${name.split("/").map(encodeURIComponent).join("/")}${at}`;
    },
  };
}

function parseDiff(diff: string): Map<string, ChangedFile> {
  const files = new Map<string, ChangedFile>();
  const lines = diff.split("\n");
  let file: ChangedFile | undefined;
  const unquote = (path: string) => path.replace(/\t$/, "").replace(/^"(.*)"$/, "$1");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("diff --git ")) {
      // Both names are equal unless a rename says otherwise below.
      const names = line.slice("diff --git ".length);
      const path = unquote(names.slice(0, (names.length - 1) / 2)).replace(/^a\//, "");
      file = { path, oldPath: path, added: 0, removed: 0, hunks: [] };
      files.set(path, file);
      continue;
    }
    if (file === undefined) continue;
    if (line.startsWith("rename from ")) {
      files.delete(file.path);
      file.oldPath = unquote(line.slice("rename from ".length));
    } else if (line.startsWith("rename to ")) {
      file.path = unquote(line.slice("rename to ".length));
      files.set(file.path, file);
    }
    const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (at === null) continue;
    const oldCount = Number(at[2] ?? 1);
    const added = Number(at[4] ?? 1);
    // Take lines by count: a removed line can itself look like a diff header.
    const removed: string[] = [];
    for (let seen = 0; seen < oldCount + added; ) {
      const body = lines[++i]!;
      if (body.startsWith("\\")) continue;
      if (seen < oldCount) removed.push(body.slice(1));
      seen++;
    }
    file.hunks.push({ oldStart: Number(at[1]), removed, newStart: Number(at[3]), added });
    file.added += added;
    file.removed += oldCount;
  }
  return files;
}
