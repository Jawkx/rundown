import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { drawDiagram } from "./diagram.ts";
import { diffCss } from "./diff.ts";
import { excerpt, leftovers, shotsHtml, type Excerpt } from "./excerpt.ts";
import { Highlighter } from "./highlight.ts";
import { Images, isImage } from "./images.ts";
import { escapeHtml, parseRundown, refButton, type Block, type Chapter, type Rundown } from "./parse.ts";
import { RundownError, type Problem } from "./problems.ts";
import type { ChangedFile, Repo } from "./repo.ts";
import type { ServiceDiagram } from "./services.ts";
import { buildStage } from "./stage.ts";
import type { StageData } from "./stage-data.ts";

/** Files with more changed lines than this are listed, not shown, unless the rundown links them. */
const LARGE = 800;

/**
 * Turns a rundown and the PR it describes into a page, as files by their path in the rundown's
 * folder: `index.html`, what Rundown adds in `assets/`, and the author's `images/`.
 * Throws a RundownError listing every broken block, code link and image. `dir` is the folder that
 * image files are looked up from. `warn` hears about parts that work but would leave a reviewer
 * with a gap or a slow page.
 */
export async function buildPage(
  source: string,
  repo: Repo,
  { dir = ".", warn = () => {} }: { dir?: string; warn?: (problem: Problem) => void } = {},
): Promise<Map<string, Buffer>> {
  const rundown = parseRundown(source);
  const problems: Problem[] = [];
  const highlighter = new Highlighter();
  const images = new Images(warn);
  const files = rundown.images.map(({ path: name, line }) => {
    const bytes = readFile(path.resolve(dir, name));
    const result = bytes === undefined
      ? { problem: `there is no file ${name} next to the rundown` }
      : images.authored(bytes, name, line);
    if ("attributes" in result) return result.attributes;
    problems.push({ line, message: result.problem });
    return "";
  });

  const cards = new Map<string, Excerpt>();
  for (const ref of rundown.refs.values()) {
    const result = await excerpt(ref, repo, images);
    if (typeof result === "string") problems.push({ line: ref.line, message: result });
    else cards.set(ref.id, result);
  }
  const report = {
    problem: (problem: Problem) => problems.push(problem),
    warn,
    touched: (ref: string) => cards.get(ref)?.touched ?? true,
  };

  const numbered = rundown.chapters.filter((c) => c.title !== "");
  let overview = "";
  const chapters: string[] = [];
  for (const chapter of rundown.chapters) {
    const blocks: string[] = [];
    let widest = 0;
    for (const block of chapter.blocks) {
      const { html, width } = await blockHtml(block, rundown, files, highlighter, report);
      blocks.push(html);
      widest = Math.max(widest, width);
    }
    if (chapter.title === "") {
      overview = blocks.join("\n");
      continue;
    }
    const number = chapters.length + 1;
    const code = chapter.refs.map((id) => cards.get(id)?.html ?? "").join("\n");
    const shape = code === "" ? " alone" : widest > COLUMN ? " roomy" : "";
    chapters.push(
      `<section class="chapter${shape}" style="--diagram:${widest === 0 ? 0 : widest + 34}px" id="chapter-${number}"><div class="story"><p class="place">${number} of ${numbered.length}</p><h2>${chapter.title}</h2>${blocks.join("\n")}</div>${code === "" ? "" : `<div class="code">${code}</div>`}</section>`,
    );
  }
  if (problems.length > 0) throw new RundownError(problems);

  const rest = await restOfCode(rundown, cards, repo, images);
  const unexplained = unlinked(rundown, repo).map((f) => f.path);
  if (unexplained.length > 0)
    warn({ line: 0, message: `no link explains ${unexplained.join(", ")}. The page shows ${unexplained.length === 1 ? "it" : "them"} at the end` });
  const body = chapters.join("\n") + rest;

  // Only the page's own script may run, and the page can't send anything anywhere.
  const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'";
  const commit = repo.head.slice(0, 7);
  const changed = [...repo.files.values()];
  const total = (key: "added" | "removed") => changed.reduce((sum, f) => sum + f[key], 0);
  const counts = `<span class="added">+${total("added")}</span> <span class="removed">−${total("removed")}</span>`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(rundown.title)}</title>
<link rel="stylesheet" href="assets/rundown.css">
<style>${highlighter.css()}</style>
</head>
<body>
<header class="bar"><span class="repo">${escapeHtml(repo.name)}</span><span class="crumb">${escapeHtml(rundown.title)}</span><span class="counts">${counts}</span><span class="progress" aria-live="polite"></span>${body.includes('<template class="split">') ? `<label class="layout"><input type="checkbox"> Side by side</label>` : ""}${body.includes('class="card') ? `<button type="button" class="comments" popovertarget="comments">Comments <span></span></button>` : ""}</header>
<main data-repo="${escapeHtml(repo.name)}" data-commit="${commit}">
<section class="overview"><h1>${escapeHtml(rundown.title)}</h1>
<p class="about">${changed.length} ${changed.length === 1 ? "file" : "files"} <span class="counts">${counts}</span> · describes commit <code>${commit}</code></p>
${overview}
${contents(numbered)}</section>
${body}
</main>
<div id="comments" popover></div>
${!body.includes('class="card') ? "" : `<template id="diff-css"><style>${await diffCss()}</style></template>`}
<script src="assets/rundown.js"></script>
</body>
</html>
`;
  return new Map([
    ...images.files,
    ...FONTS.map(({ name }) => [`assets/${name}.woff2`, fontFile(name)] as const),
    ["assets/rundown.css", Buffer.from(pageCss())],
    ["assets/rundown.js", Buffer.from(await viewerScript())],
    ["index.html", Buffer.from(html)],
  ]);
}

/** How much of a chapter's text column a diagram can use, in pixels, on a common laptop. */
const COLUMN = 540;

/** One block's HTML, and the least width it needs to be readable. */
async function blockHtml(
  block: Block,
  rundown: Rundown,
  images: string[],
  highlighter: Highlighter,
  report: Parameters<typeof drawDiagram>[1],
): Promise<{ html: string; width: number }> {
  if (block.kind === "prose") {
    const html = block.html.replace(/ src="image:(\d+)"/g, (_, index) => ` ${images[Number(index)]}`);
    return { html: `<div class="prose">${html}</div>`, width: 0 };
  }
  if (block.kind === "images") {
    const shots = block.shots.map(({ image, ...shot }) => ({ ...shot, attributes: images[image]! }));
    return { html: `<figure class="images">${shotsHtml(shots, true)}</figure>`, width: 0 };
  }
  if (block.kind === "code") {
    return {
      html: `<pre class="code" tabindex="0"><code>${await highlighter.html(block.source, block.lang)}</code></pre>`,
      width: 0,
    };
  }
  if (block.kind === "services") {
    const stage = await buildStage(block.services);
    return {
      html: servicesHtml(block.services, stage, rundown),
      width: Math.min(...stage.layouts.map((l) => l.width)),
    };
  }
  const drawing = drawDiagram(block.diagram, report);
  if (drawing === undefined) return { html: "", width: 0 };
  const key = block.diagram.diff
    ? `<figcaption><span class="removed">Before</span><span class="added">After</span></figcaption>`
    : "";
  // The text is drawn at 16px and still reads well a fifth smaller.
  const least = Math.ceil(drawing.width * 0.8);
  return {
    html: `<figure class="diagram">${key}<div class="scroll"><div style="max-width:${Math.ceil(drawing.width)}px;min-width:${least}px">${drawing.svg}</div></div></figure>`,
    width: least,
  };
}

function servicesHtml(diagram: ServiceDiagram, stage: StageData, rundown: Rundown): string {
  const steps = diagram.steps
    .map((step) => {
      const ids = [step, ...step.messages, ...step.updates]
        .map((part) => part.ref)
        .filter((id) => id !== undefined);
      const links = [...new Set(ids)].map((id) => refButton(rundown.refs.get(id)!)).join(" ");
      return `<li><button type="button" class="step">${escapeHtml(step.caption)}</button><div class="detail">${step.note === "" ? "" : `<p>${escapeHtml(step.note)}</p>`}${links === "" ? "" : `<p>${links}</p>`}</div></li>`;
    })
    .join("");
  // `<` is the only character that could end the script element early.
  const data = JSON.stringify(stage).replaceAll("<", "\\u003c");
  return `<figure class="services" tabindex="-1">
<figcaption><b>${escapeHtml(diagram.title || "Step by step")}</b><span class="controls"><button type="button" class="prev" aria-label="Previous step">←</button><span class="count" aria-live="polite"></span><button type="button" class="next" aria-label="Next step">→</button></span></figcaption>
<div class="scroll"><div class="stage"></div></div>
<ol class="steps">${steps}</ol>
<script type="application/json">${data}</script>
</figure>`;
}

/** What each chapter covers, so a reader can pick where to go from the overview. */
function contents(chapters: Chapter[]): string {
  if (chapters.length === 0) return "";
  const rows = chapters.map(({ title, refs }, index) => {
    const files = [...new Set(refs.map((id) => id.replace(/^before:/, "").replace(/#.*$/, "")))];
    // A heading can hold code links, and a button can't sit inside a link.
    const name = title.replace(/<button[^>]*>(.*?)<\/button>/g, "<code>$1</code>").replace(/<\/?a\b[^>]*>/g, "");
    return `<li><a href="#chapter-${index + 1}">${name}</a><span>${files.map((path) => escapeHtml(path.slice(path.lastIndexOf("/") + 1))).join(", ")}</span></li>`;
  });
  return `<nav class="contents" aria-label="Chapters"><ol>${rows.join("")}</ol></nav>`;
}

/** The changed files no link reaches. */
function unlinked(rundown: Rundown, repo: Repo): ChangedFile[] {
  const linked = new Set([...rundown.refs.values()].map((ref) => ref.path));
  return [...repo.files.values()].filter((f) => !linked.has(f.path) && !linked.has(f.oldPath));
}

/** The code no chapter shows: what only the overview links to, then the changes nothing links to. */
async function restOfCode(rundown: Rundown, cards: Map<string, Excerpt>, repo: Repo, images: Images): Promise<string> {
  const placed = new Set(rundown.chapters.filter((c) => c.title !== "").flatMap((c) => c.refs));
  const shown = [...cards].filter(([id]) => !placed.has(id)).map(([, card]) => card.html);
  const listed: string[] = [];
  const whole = new Set(unlinked(rundown, repo));
  const list = (file: ChangedFile, side: "before" | "after", { added, removed }: { added: number; removed: number }) => {
    const url = repo.url(file.path, side);
    // Its other changes are in the cards above.
    const name = (whole.has(file) ? "" : "The rest of ") + escapeHtml(file.path);
    listed.push(
      `<li>${url === undefined ? `<span>${name}</span>` : `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${name}</a>`}<span class="counts"><span class="added">+${added}</span> <span class="removed">−${removed}</span></span></li>`,
    );
  };
  const seen = new Set([...cards.values()].flatMap((card) => card.lines));
  for (const file of repo.files.values()) {
    const side = repo.bytes(file.path, "after") === undefined ? "before" : "after";
    if (!whole.has(file)) {
      const left = file.hunks.length === 0 ? undefined : await leftovers(file.path, repo, seen, LARGE);
      if (left === undefined) continue;
      if ("html" in left) shown.push(left.html);
      else list(file, side, left);
      continue;
    }
    const id = side === "before" ? `before:${file.path}` : file.path;
    const small = file.hunks.length > 0 ? file.added + file.removed <= LARGE : newPicture(file, repo, images);
    const card = small ? await excerpt({ id, path: file.path, side, target: { kind: "file" }, line: 0 }, repo, images, { folded: true }) : "";
    if (typeof card !== "string") shown.push(card.html);
    else list(file, side, file);
  }
  if (shown.length + listed.length === 0) return "";
  const heading = placed.size === 0 ? "The code" : "The rest of the code";
  return `<section class="rest" id="rest"><h2>${heading}</h2>${shown.length === 0 ? "" : `<div class="code">${shown.join("\n")}</div>`}${listed.length === 0 ? "" : `<p>Also changed, but not shown here: too large, not text, or only renamed.</p><ul>${listed.join("")}</ul>`}</section>`;
}

/** Whether a file that isn't text is a picture the PR changed, small enough to show unasked. */
function newPicture(file: ChangedFile, repo: Repo, images: Images): boolean {
  const [before, after] = [repo.bytes(file.path, "before"), repo.bytes(file.path, "after")];
  if (before !== undefined && after?.equals(before)) return false;
  return [before, after].every((bytes) => bytes === undefined || (isImage(bytes) && images.spare(bytes)));
}

function readFile(file: string): Buffer | undefined {
  try {
    return readFileSync(file);
  } catch {
    return undefined;
  }
}

let viewer: Promise<string> | undefined;
function viewerScript(): Promise<string> {
  viewer ??= build({
    entryPoints: [fileURLToPath(new URL("../viewer/main.ts", import.meta.url))],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    target: "es2022",
    charset: "ascii",
  }).then((result) => result.outputFiles[0]!.text.trim());
  return viewer;
}

const FONTS = [{ family: "Geist", name: "geist" }, { family: "Geist Mono", name: "geist-mono" }];

function fontFile(name: string): Buffer {
  return readFileSync(fileURLToPath(import.meta.resolve(`@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`)));
}

function pageCss(): string {
  const fonts = FONTS.map(({ family, name }) => `@font-face{font-family:"${family}";font-weight:100 900;src:url(${name}.woff2) format("woff2")}\n`);
  return fonts.join("") + readFileSync(new URL("../viewer/style.css", import.meta.url), "utf8");
}
