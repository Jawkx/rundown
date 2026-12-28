import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPage } from "../src/page.ts";
import { pullRequest } from "./helpers.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
/** Runs the real command, without opening a browser. */
function rundown(cwd: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args, "--no-open", "--base", "main"], { cwd }, (error, out, err) =>
      resolve({ code: error === null ? 0 : Number(error.code), out, err }));
  });
}
/** Every file in a folder and what it holds, by path. */
function contents(dir: string): Record<string, string> {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  return Object.fromEntries(files.map((f) => {
    const file = path.join(f.parentPath, f.name);
    return [path.relative(dir, file).replaceAll(path.sep, "/"), readFileSync(file, "latin1")] as const;
  }).toSorted(([a], [b]) => (a < b ? -1 : 1)));
}
/** The start of a PNG, which is as far as the build reads. */
function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24);
  bytes.write("\x89PNG\r\n\x1a\n", "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg"><path fill="${color}"/></svg>`;
const SOURCE = "# T\n\n![The menu](images/menu.png)\n\n[[a.ts]]\n";

test("builds a folder with the same names every time, which Git doesn't see", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n", ".gitignore": "/draft\n" }, { "a.ts": "2\n" });
  mkdirSync(`${pr.dir}/draft/images`, { recursive: true });
  writeFileSync(`${pr.dir}/draft/notes.md`, SOURCE);
  writeFileSync(`${pr.dir}/draft/images/menu.png`, png(8, 8));

  // Run from inside the project, the folder still goes at its top.
  const first = await rundown(`${pr.dir}/draft`, "preview", "notes.md", "--pr", "42");
  assert.equal(first.code, 0, first.err);
  const dir = `${pr.dir}/.rundown/pr-42`;
  const built = contents(dir);
  assert.deepEqual(Object.keys(built), [
    "assets/geist-mono.woff2", "assets/geist.woff2", "assets/rundown.css", "assets/rundown.js",
    "images/menu.png", "index.html", "rundown.json", "rundown.md",
  ]);
  assert.equal(built["rundown.md"], SOURCE);
  const { files, ...about } = JSON.parse(built["rundown.json"]!);
  assert.deepEqual(about, {
    format: 1, repo: path.basename(pr.dir), pr: 42,
    base: String(pr.git("rev-parse", "main")).trim(), head: String(pr.git("rev-parse", "HEAD")).trim(),
  });
  const { "rundown.json": _, ...rest } = built;
  assert.deepEqual(files, Object.fromEntries(Object.entries(rest).map(([name, text]) => [name, createHash("sha256").update(text, "latin1").digest("hex")])));
  assert.equal(String(pr.git("status", "--porcelain")), "");
  assert.equal(readFileSync(`${pr.dir}/.gitignore`, "utf8"), "/draft\n");

  // The folder holds all it takes to build it again, in place, with the number it was given.
  const again = await rundown(pr.dir, "preview", ".rundown/pr-42/rundown.md");
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(contents(dir), built);
  assert.deepEqual(readdirSync(`${pr.dir}/.rundown`).toSorted(), [".gitignore", "pr-42"]);
});

test("names the folder after the branch, or the commit when there's no branch", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": "2\n" });
  pr.git("checkout", "-qb", "me/new.menu");
  writeFileSync(`${pr.dir}/rundown.md`, "# T\n\n[[a.ts]]\n");
  const head = String(pr.git("rev-parse", "HEAD")).trim();
  const [branch, named, commit, elsewhere, checked] = await Promise.all([
    rundown(pr.dir, "preview", "rundown.md"),
    rundown(pr.dir, "preview", "rundown.md", "--head", "feature"),
    rundown(pr.dir, "preview", "rundown.md", "--head", head),
    rundown(pr.dir, "preview", "rundown.md", "--out", "out/page"),
    rundown(pr.dir, "check", "rundown.md", "--out", "checked"),
  ]);
  assert.match((await rundown(pr.dir, "preview", "rundown.md", "--pr", "../x")).err, /--pr takes a number/);
  for (const { code, err } of [branch, named, commit, elsewhere, checked]) assert.equal(code, 0, err);
  assert.deepEqual(readdirSync(`${pr.dir}/.rundown`).toSorted(), [".gitignore", `commit-${head.slice(0, 7)}`, "feature", "me-new.menu"]);
  assert.ok(existsSync(`${pr.dir}/out/page/index.html`));
  assert.ok(!existsSync(`${pr.dir}/out/.gitignore`));
  assert.ok(!existsSync(`${pr.dir}/checked`));
});

test("never replaces work it didn't write", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": "2\n" });
  writeFileSync(`${pr.dir}/notes.md`, "# T\n\n[[a.ts]]\n");
  mkdirSync(`${pr.dir}/site`);
  writeFileSync(`${pr.dir}/site/index.html`, "mine");
  const [foreign, made] = await Promise.all([
    rundown(pr.dir, "preview", "notes.md", "--out", "site"),
    rundown(pr.dir, "preview", "notes.md", "--out", "made"),
  ]);
  assert.equal(made.code, 0, made.err);
  assert.equal(foreign.code, 1);
  assert.match(foreign.err, /index\.html is already there, and Rundown didn't make it/);
  assert.deepEqual(contents(`${pr.dir}/site`), { "index.html": "mine" });

  // Someone edits the copy in the folder, then the first file is built over it.
  writeFileSync(`${pr.dir}/made/rundown.md`, "# Better\n\n[[a.ts]]\n");
  writeFileSync(`${pr.dir}/notes.md`, "# Worse\n\n[[a.ts]]\n");
  const before = contents(`${pr.dir}/made`);
  const over = await rundown(pr.dir, "preview", "notes.md", "--out", "made");
  assert.equal(over.code, 1);
  assert.match(over.err, /rundown\.md was edited after the last build/);
  assert.deepEqual(contents(`${pr.dir}/made`), before);
  const own = await rundown(pr.dir, "preview", "made/rundown.md");
  assert.equal(own.code, 0, own.err);
  assert.match(readFileSync(`${pr.dir}/made/index.html`, "utf8"), /<title>Better</);

  writeFileSync(`${pr.dir}/made/rundown.json`, '{"format": 2}');
  assert.match((await rundown(pr.dir, "preview", "made/rundown.md")).err, /made by a newer Rundown/);
});

test("removes only its own leftovers, whatever rundown.json claims", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n", "icon.svg": svg("red") }, { "a.ts": "2\n", "icon.svg": svg("blue") });
  writeFileSync(`${pr.dir}/keep.txt`, "keep");
  const dir = `${pr.dir}/.rundown/x`;
  mkdirSync(`${dir}/images`, { recursive: true });
  writeFileSync(`${dir}/images/menu.png`, png(8, 8));
  writeFileSync(`${dir}/rundown.md`, SOURCE);
  assert.equal((await rundown(pr.dir, "preview", ".rundown/x/rundown.md")).code, 0);
  assert.ok(existsSync(`${dir}/assets/before/icon.svg`));

  pr.git("checkout", "main", "--", "icon.svg");
  pr.git("commit", "-qm", "y");
  writeFileSync(`${dir}/rundown.md`, "# T\n\n[[a.ts]]\n");
  const manifest = JSON.parse(readFileSync(`${dir}/rundown.json`, "utf8"));
  manifest.files["assets/../../../keep.txt"] = manifest.files["../../keep.txt"] = "0";
  writeFileSync(`${dir}/rundown.json`, JSON.stringify(manifest));
  const { code, err } = await rundown(pr.dir, "preview", ".rundown/x/rundown.md");
  assert.equal(code, 0, err);
  assert.ok(!existsSync(`${dir}/assets/before/icon.svg`));
  assert.ok(existsSync(`${pr.dir}/keep.txt`));
  // The author's picture stays, but it's no longer part of the rundown.
  assert.ok(existsSync(`${dir}/images/menu.png`));
  assert.ok(!("images/menu.png" in JSON.parse(readFileSync(`${dir}/rundown.json`, "utf8")).files));
});

test("keeps each image as its own file, under a path every server accepts", async (t) => {
  const pr = pullRequest(
    t,
    { "a.ts": "1\n", ".github/logo.svg": svg("red"), "_github/logo.svg": svg("one") },
    { "a.ts": "2\n", ".github/logo.svg": svg("blue"), "_github/logo.svg": svg("two") },
  );
  mkdirSync(`${pr.dir}/images`);
  writeFileSync(`${pr.dir}/images/50% off #1.png`, png(900, 300));
  const files = await buildPage("# T\n\n![Sale](<images/50%25 off #1.png>)\n", pr.open(), { dir: pr.dir });
  const html = files.get("index.html")!.toString();
  assert.match(html, /<img src="images\/50%25%20off%20%231\.png" width="900" height="300" loading="lazy" alt="Sale">/);
  assert.doesNotMatch(html, /data:image/);
  assert.deepEqual([...files.keys()].filter((name) => name.endsWith("g")), [
    "images/50% off #1.png",
    "assets/before/_github/logo.svg", "assets/after/_github/logo.svg",
    "assets/before/_github/logo-2.svg", "assets/after/_github/logo-2.svg",
  ]);
  for (const [, src] of html.matchAll(/<img src="([^"]+)"/g)) assert.ok(files.has(decodeURIComponent(src!)), src);

  writeFileSync(`${pr.dir}/loose.png`, png(8, 8));
  writeFileSync(`${pr.dir}/images/wrong.png`, svg("red"));
  await assert.rejects(
    buildPage("# T\n\n![x](loose.png)\n\n![x](images/../loose.png)\n\n![x](images/wrong.png)\n", pr.open(), { dir: pr.dir }),
    /line 3: move loose\.png into a folder named images[^]*link it as images\/loose\.png[^]*line 5: move[^]*line 7: images\/wrong\.png holds SVG, so its name has to end in \.svg/,
  );
});
