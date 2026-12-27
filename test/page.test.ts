import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPage } from "../src/page.ts";
import { GitError } from "../src/repo.ts";
import { pullRequest, text } from "./helpers.ts";

const section = (html: string, ref: string) =>
  html.split(/<section class="card(?: folded)?" /).find((s) => s.startsWith(`data-card="${ref}"`))!.split("</section>")[0]!;
const layout = (html: string, name: "stacked" | "split") =>
  html.split(`<template class="${name}">`)[1]?.split("</template>")[0] ?? "";
/** The lines a card draws, stacked, as `sign number text`. */
const rows = (html: string) => lines(layout(html, "stacked"));
const lines = (html: string) =>
  [...html.matchAll(/<div data-line="(\d+)"[^>]*data-line-type="([\w-]+)"[^>]*>(.*?)<\/div>/gs)].map(
    (m) => `${m[2] === "change-addition" ? "+" : m[2] === "change-deletion" ? "-" : " "}${m[1]} ${text(m[3]!)}`,
  );

test("shows a linked function with the lines the PR added and removed", async (t) => {
  const pr = pullRequest(
    t,
    { "a.ts": "function a() {\n  one();\n  two();\n  three();\n}\n" },
    { "a.ts": "// new\n\nfunction a() {\n  ONE();\n  two();\n}\n" },
  );
  const html = await buildPage("# T\n\n[[a.ts#a]] [[before:a.ts#a]]\n", pr.open());
  assert.deepEqual(rows(section(html, "a.ts#a")), [
    " 3 function a() {", "-2   one();", "+4   ONE();", " 5   two();", "-4   three();", " 6 }",
  ]);
  assert.deepEqual(rows(section(html, "before:a.ts#a")), [
    " 1 function a() {", "-2   one();", " 3   two();", "-4   three();", " 5 }",
  ]);
});

test("puts the old and new code side by side, but only when there are two sides", async (t) => {
  const pr = pullRequest(
    t,
    { "a.ts": "function a() {\n  one();\n  two();\n}\n" },
    { "a.ts": "function a() {\n  ONE();\n  two();\n}\nfunction b() {}\n" },
  );
  const html = await buildPage("# T\n\n[[a.ts#a]] [[a.ts#b]]\n", pr.open());
  const [, old, now] = layout(section(html, "a.ts#a"), "split").split("<code");
  assert.deepEqual(lines(old!), [" 1 function a() {", "-2   one();", " 3   two();", " 4 }"]);
  assert.deepEqual(lines(now!), [" 1 function a() {", "+2   ONE();", " 3   two();", " 4 }"]);
  assert.equal(layout(section(html, "a.ts#b"), "split"), "");
});

test("an earlier change elsewhere in the file doesn't shift a card's lines", async (t) => {
  const pr = pullRequest(
    t,
    { "a.ts": "gone();\ngone();\nfunction a() {\n  one();\n}\nfunction b() {\n  two();\n}\nend();\n" },
    { "a.ts": "function a() {\n  one();\n}\nfunction b() {\n  TWO();\n}\n" },
  );
  const html = await buildPage("# T\n\n[[a.ts#a]] [[before:a.ts#a]] [[a.ts#b]]\n", pr.open());
  assert.deepEqual(rows(section(html, "a.ts#a")), [" 1 function a() {", " 2   one();", " 3 }"]);
  assert.deepEqual(rows(section(html, "before:a.ts#a")), [" 3 function a() {", " 4   one();", " 5 }"]);
  // What the PR removed after the function isn't part of it.
  assert.deepEqual(rows(section(html, "a.ts#b")), [" 4 function b() {", "-7   two();", "+5   TWO();", " 6 }"]);
});

test("colors a function by the whole file around it", async (t) => {
  const vue = (n: number) => `<template><p>hi</p></template>\n<script lang="ts">\nfunction a() {\n  return ${n};\n}\n</script>\n`;
  const pr = pullRequest(t, { "a.vue": vue(1) }, { "a.vue": vue(2) });
  const html = section(await buildPage("# T\n\n[[a.vue#a]]\n", pr.open()), "a.vue#a");
  assert.match(html, /<span style="--diffs-token-light:[^"]*">function<\/span>/);
});

test("marks each word that changed in an edited line", async (t) => {
  const pr = pullRequest(
    t,
    { "a.ts": 'const limit = getLimit(user, "daily");\n' },
    { "a.ts": 'const limit = getLimits(user, "weekly");\n' },
  );
  const html = layout(section(await buildPage("# T\n\n[[a.ts]]\n", pr.open()), "a.ts"), "stacked");
  const marked = [...html.matchAll(/<span data-diff-span="">(.*?<\/span>)<\/span>/g)].map((m) => text(m[1]!));
  assert.deepEqual(marked, ["getLimit", "daily", "getLimits", "weekly"]);
});

test("folds long unchanged stretches, but never the changes or the first line", async (t) => {
  const body = (end: string) => `function a() {\n${Array.from({ length: 30 }, (_, i) => `  line${i}();`).join("\n")}\n  ${end}();\n}\n`;
  const pr = pullRequest(t, { "a.ts": body("old") }, { "a.ts": body("new") });
  const html = section(await buildPage("# T\n\n[[a.ts#a]]\n", pr.open()), "a.ts#a");
  assert.match(html, /data-folds="2-28"/);
  assert.equal(rows(html).length, 34);
});

test("opens code the PR changed and folds code it didn't", async (t) => {
  const pr = pullRequest(t, { "a.ts": "function a() {}\nfunction b() {}\n" }, { "a.ts": "function a() { 1; }\nfunction b() {}\n" });
  const html = await buildPage("# T\n\n[[a.ts#a]] [[a.ts#b]]\n", pr.open());
  assert.match(html, /class="card" data-card="a\.ts#a"/);
  assert.match(html, /class="card folded" data-card="a\.ts#b"/);
});

test("describes the commit, never the uncommitted working copy", async (t) => {
  const pr = pullRequest(t, { "a.ts": "const a = 1;\n" }, { "a.ts": "const a = 2;\n" });
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${pr.dir}/a.ts`, "const a = 'uncommitted';\n");
  const html = await buildPage("# T\n\n[[a.ts#a]]\n", pr.open());
  assert.doesNotMatch(html, /uncommitted'/);
});

test("follows renames and lists the files a rundown leaves out", async (t) => {
  const body = "function a() {\n  1;\n  2;\n  3;\n  4;\n}\n";
  const pr = pullRequest(
    t,
    { "old name.ts": body, "gone.ts": "nothing like the others\n" },
    { "old name.ts": null, "new name.ts": body.replace("  4;", "  5;"), "gone.ts": null, "extra é.ts": "x\ny\n" },
  );
  const html = await buildPage("# T\n\n[[new name.ts#a]] [[before:new name.ts#a]]\n", pr.open());
  assert.ok(rows(section(html, "new name.ts#a")).includes("-5   4;"));
  assert.ok(rows(section(html, "before:new name.ts#a")).includes("-5   4;"));
  assert.deepEqual(rows(section(html, "extra é.ts")), ["+1 x", "+2 y"]);
  assert.deepEqual(rows(section(html, "before:gone.ts")), ["-1 nothing like the others"]);
  assert.equal(html.match(/data-card="[^"]*"/g)?.length, 4);
});

test("reports broken links and tells deleted code from missing code", async (t) => {
  const pr = pullRequest(t, { "a.ts": "function a() {}\n", "gone.ts": "x\n" }, { "a.ts": "function b() {}\n", "gone.ts": null });
  await assert.rejects(
    buildPage("# T\n\n[[a.ts#a]]\n[[gone.ts]]\n[[nope.ts]]\n[[a.ts#L1-L9]]\n", pr.open()),
    (error: Error) => {
      assert.match(error.message, /can't find a in a\.ts/);
      assert.match(error.message, /this PR deletes gone\.ts\. Link the old code with \[\[before:gone\.ts\]\]/);
      assert.match(error.message, /there is no text file nope\.ts/);
      assert.match(error.message, /a\.ts has 1 lines/);
      return true;
    },
  );
});

const diagram = (html: string) => ({
  boxes: Object.fromEntries([...html.matchAll(/<g class="pele-node ([^"]*)" data-id="(\w+)"/g)].map((m) => [m[2], /added|removed|changed/.exec(m[1]!)?.[0] ?? ""])),
  arrows: [...html.matchAll(/<g class="pele-edge( \w+)?" data-id="L_(\w+)_\d+"/g)].map((m) => `${m[2]}${m[1] ?? ""}`).sort(),
});

test("marks what a diagram diff adds, removes and renames", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": "2\n" });
  const html = await buildPage(
    "# T\n\n```mermaid diff\nflowchart LR\n  A --> B\n-  B --> Old\n+  B -->|yes| New\n+  C[Two]\n-  C[One]\n  click New [[a.ts]]\n```\n",
    pr.open(),
  );
  assert.deepEqual(diagram(html), {
    boxes: { A: "", B: "", Old: "removed", New: "added", C: "changed" },
    arrows: ["A_B", "B_New added", "B_Old removed"],
  });
  assert.match(html, /data-id="New" data-ref="a\.ts"/);
  assert.match(html.split('data-id="C"')[1]!.split("</g>")[0]!, />Two</);
});

test("an arrow whose label changes is one removed and one added", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": "2\n" });
  const html = await buildPage(
    "# T\n\n```mermaid diff\nflowchart LR\n-  A -->|GET| B\n+  A -->|POST| B\n  click A --> B [[a.ts]]\n```\n",
    pr.open(),
  );
  assert.deepEqual(diagram(html).arrows, ["A_B added", "A_B removed"]);
  assert.equal(html.match(/<g class="pele-edge \w+" data-id="[^"]*" data-ref="a\.ts"/g)?.length, 2);
});

test("reports a diagram's mistakes on the author's own lines", async (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": "2\n" });
  const fails = async (body: string, expected: RegExp) =>
    assert.rejects(buildPage(`# T\n\n\`\`\`mermaid diff\n${body}\n\`\`\`\n`, pr.open()), expected);
  // The block opens on line 3, so its first line is line 4.
  await fails("flowchart LR\n  click A [[a.ts]]\n-  A --> B\n+  A --> (((\n  C --> D", /line 7: Mermaid can't read this/);
  await fails("flowchart LR\n  A --> B\n  click X [[a.ts]]", /line 6: this diagram has no box X\. It has: A, B/);
  await fails("flowchart LR\n  A --> B\n  click B --> A [[a.ts]]", /line 6: this diagram has no arrow from B to A/);
});

test("warns about changes a reviewer can't follow to the code", async (t) => {
  const pr = pullRequest(t, { "a.ts": "function a() {}\nfunction b() {}\n", "c.ts": "1\n" }, { "a.ts": "function a() {}\nfunction b() { 1 }\n", "c.ts": "2\n" });
  const warnings: string[] = [];
  await buildPage(
    "# T\n\n```mermaid diff\nflowchart LR\n  A --> B\n+  A --> New\n+  A --> Linked\n+  A --> Wrong\n+  A --> B2[B]\n+  B --> A\n  click Linked [[a.ts#b]]\n  click Wrong [[a.ts#a]]\n  click A --> B2 [[a.ts#b]]\n```\n",
    pr.open(),
    (w) => warnings.push(w.message.split(". Add")[0]!),
  );
  assert.deepEqual(warnings, [
    "New is added but opens no code",
    "Wrong is added, but this PR doesn't change the code it opens, [[a.ts#a]]",
    "B2 is added but opens no code",
    "the arrow from A to New is added but opens no code",
    "the arrow from B to A is added but opens no code",
    "no link explains c.ts. The page shows it at the end",
  ]);
});

test("opens with an overview that has no code, and shows every changed file below it", async (t) => {
  const pr = pullRequest(t, { "a.ts": "function a() {}\n", "b.ts": "1\n", "src/c.ts": "1\n", "big.txt": "1\n" }, { "a.ts": "function a() { 1 }\n", "b.ts": "2\n", "src/c.ts": "2\n", "big.txt": "x\n".repeat(900) });
  const html = await buildPage("# T\n\nSee [[a.ts#a]] and [[b.ts]].\n\n## How [[a.ts#a]] works\n\nLike this.\n", pr.open());
  const [overview, chapter, rest] = html.split(/<section class="(?:overview|chapter|rest)/).slice(1) as [string, string, string];
  assert.doesNotMatch(overview, /class="card/);
  assert.match(text(overview), /How a\.ts › a worksa\.ts/);
  const cards = (part: string) => [...part.matchAll(/data-card="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(cards(chapter), ["a.ts#a"]);
  assert.deepEqual(cards(rest), ["b.ts", "src/c.ts"]);
  assert.match(text(rest), /too large.*big\.txt\+900 −1/s);
});

test("text from the PR and the rundown can't become markup or script", async (t) => {
  const evil = `</script><img src=x onerror=alert(1)>`;
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": `// ${evil}\n` });
  const html = await buildPage(
    `# ${evil}\n\n${evil} [x](javascript:alert(1)) [[a.ts]]\n\n\`\`\`services\nservice A "${evil}"\nservice B\nstep "${evil}"\n  A -> B: ${evil}\n\`\`\`\n\n\`\`\`mermaid\nflowchart LR\n  A["${evil}"] --> B\n\`\`\`\n`,
    pr.open(),
  );
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.equal(html.match(/<\/script>/g)?.length, 2);
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)[^\s"']*\.(css|js|woff2)/);
});

test("says what to do when it can't find the PR's commits", (t) => {
  const pr = pullRequest(t, { "a.ts": "1\n" }, { "a.ts": "2\n" });
  pr.git("checkout", "-q", "main");
  assert.throws(pr.open, (e: Error) => e instanceof GitError && /no commits since main/.test(e.message));
});
