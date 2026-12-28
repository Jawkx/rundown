import { createHash } from "node:crypto";
import { FileDiff, type DiffHtml, type DiffLine } from "./diff.ts";
import { findSymbol, type Range } from "./find-symbol.ts";
import { isImage, type Images } from "./images.ts";
import { escapeHtml, shotButton } from "./parse.ts";
import type { Ref } from "./refs.ts";
import type { Repo } from "./repo.ts";

const BUBBLE = `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v8H8l-3 2.5v-2.5H2.5z"/></svg>`;
const CONTEXT = 3;
const WHOLE_FILE = 300;
/** Unchanged code the PR didn't touch opens this far; the rest is a click away. */
const PREVIEW = 14;

/** `touched` is whether the PR changes any of the code in it. `lines` is that code. */
export type Excerpt = { html: string; touched: boolean; lines: DiffLine[] };

/**
 * The code behind one link, as an HTML card, with the lines this PR added and removed marked.
 * Returns a string saying what's wrong when the link doesn't lead anywhere.
 */
export async function excerpt(
  ref: Ref,
  repo: Repo,
  images: Images,
  { folded = false } = {},
): Promise<Excerpt | string> {
  const pictures = ref.target.kind === "file" ? picturesOf(ref, repo, images) : undefined;
  const source = repo.read(ref.path, ref.side);
  if (source === undefined) {
    // A picture that isn't text, such as a PNG.
    if (pictures !== undefined) {
      const changed = pictures.change !== "Not changed";
      return { html: card(ref, repo, { ...NO_CODE, pictures, folded: !changed }), touched: changed, lines: [] };
    }
    if (ref.side === "after" && repo.bytes(ref.path, "before") !== undefined)
      return `[[${ref.id}]]: this PR deletes ${ref.path}. Link the old code with [[before:${ref.id}]]`;
    return `[[${ref.id}]]: there is no text file ${ref.path} at ${(ref.side === "after" ? repo.head : repo.base).slice(0, 7)}`;
  }
  const lines = source.replace(/\n$/, "").split("\n");
  const ranges = rangesFor(ref, lines, repo);
  if (typeof ranges === "string") return ranges;

  const diff = diffOf(ref.path, repo);
  const from = ref.target.kind === "symbol" ? originOf(ref.target.name, ref.path, repo) : undefined;
  const cuts = ranges.map((range) => cut(diff.lines, range, ref, from));
  const parts = cuts.map(({ mine }) => mine);
  const others = cuts.reduce((sum, { others }) => sum + others, 0);
  const html = await (ref.side === "before" ? diff.drawBefore(parts) : diff.draw(parts));
  const shown = parts.flat();
  const place: [number, number] = [ranges[0]!.from, ranges.at(-1)!.to];
  return {
    html: card(ref, repo, { lines: shown, html, place, folded, others, pictures }),
    touched: shown.some((line) => line.sign !== " "),
    lines: shown,
  };
}

/**
 * The changes to a file that aren't among the lines already shown, as a folded card. Undefined
 * when there are none, and a count when there are more than `most`.
 */
export async function leftovers(
  path: string,
  repo: Repo,
  shown: ReadonlySet<DiffLine>,
  most: number,
): Promise<Excerpt | { added: number; removed: number } | undefined> {
  const diff = diffOf(path, repo);
  const left = diff.lines.map((line) => line.sign !== " " && !shown.has(line));
  const count = (sign: string) => diff.lines.filter((line, i) => left[i] && line.sign === sign).length;
  const [added, removed] = [count("+"), count("-")];
  if (added + removed === 0) return undefined;
  if (added + removed > most) return { added, removed };

  const parts: DiffLine[][] = [];
  let last = -2;
  diff.lines.forEach((line, i) => {
    const near = line.sign === " " && left.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).includes(true);
    if (!left[i] && !near) return;
    if (i === last + 1) parts.at(-1)!.push(line);
    else parts.push([line]);
    last = i;
  });
  const side = repo.bytes(path, "after") === undefined ? "before" : "after";
  const ref: Ref = { id: side === "before" ? `before:${path}` : path, path, side, target: { kind: "file" }, line: 0 };
  const html = await (side === "before" ? diff.drawBefore(parts) : diff.draw(parts));
  const lines = parts.flat();
  return { html: card(ref, repo, { lines, html, folded: true, rest: true }), touched: true, lines };
}

const diffs = new WeakMap<Repo, Map<string, FileDiff>>();
function diffOf(path: string, repo: Repo): FileDiff {
  const known = diffs.get(repo) ?? new Map<string, FileDiff>();
  diffs.set(repo, known);
  const diff =
    known.get(path) ??
    new FileDiff(path, repo.read(path, "before") ?? "", repo.read(path, "after") ?? "", repo.files.get(path)?.hunks ?? []);
  known.set(path, diff);
  return diff;
}

/** Where a declaration was before the PR. Empty when the file didn't have one by that name. */
function originOf(name: string, path: string, repo: Repo): Range[] {
  return findSymbol((repo.read(path, "before") ?? "").replace(/\n$/, "").split("\n"), name);
}

/**
 * The lines of a file's diff that belong to a range of lines on the link's side. Git puts removed
 * lines wherever the diff comes out shortest, so in a rewritten file they can land in code they
 * have nothing to do with. `origin` is where the linked declaration was before, and `others`
 * counts the removed lines left out because they came from somewhere else.
 */
function cut(all: DiffLine[], range: Range, ref: Ref, origin: Range[] | undefined): { mine: DiffLine[]; others: number } {
  const [other, key] = ref.side === "before" ? (["+", "old"] as const) : (["-", "new"] as const);
  const mine = (line: DiffLine | undefined, number: number) =>
    line !== undefined && line.sign !== other && line[key] === number;
  let from = all.findIndex((line) => mine(line, range.from));
  let to = all.findIndex((line) => mine(line, range.to));
  if (ref.side === "before") return { mine: all.slice(from, to + 1).filter((line) => line.sign !== other), others: 0 };
  if (origin !== undefined) {
    const belongs = removedFrom(origin, all, from, to);
    const replaces = all[from]!.sign === "+";
    let [first, last] = [from, to];
    while (all[first - 1]?.sign === "-") first--;
    while (all[last + 1]?.sign === "-") last++;
    const mine = all.slice(first, last + 1).filter((line) => line.sign !== "-" || belongs(line));
    const near = all.slice(replaces ? first : from, to + 1);
    return { mine, others: near.filter((line) => line.sign === "-" && !belongs(line)).length };
  }
  // Lines the first one replaced belong with it. Lines removed on either side of the range were
  // something else, unless the link is to the whole file.
  const whole = ref.target.kind === "file";
  if (whole || all[from]!.sign === "+") while (all[from - 1]?.sign === "-") from--;
  if (whole) while (all[to + 1]?.sign === "-") to++;
  return { mine: all.slice(from, to + 1), others: 0 };
}

/** Tells which removed lines were part of the declaration now at `from` to `to`. */
function removedFrom(origin: Range[], all: DiffLine[], from: number, to: number): (line: DiffLine) => boolean {
  if (origin.length > 0) return (line) => origin.some((range) => line.old >= range.from && line.old <= range.to);
  // The name is new. When the code under it mostly isn't, this is a rename.
  const now = all.slice(from, to + 1).filter((line) => line.sign !== "-" && /\w/.test(line.text));
  if (now.filter((line) => line.sign === " ").length * 2 < now.length) return () => false;
  const own = new Set(all.slice(from, to + 1));
  // The old name sits right above. A blank line ends it.
  for (let at = from - 1; all[at]?.sign === "-" && all[at]!.text.trim() !== ""; at--) own.add(all[at]!);
  return (line) => own.has(line);
}

type Contents = {
  lines: DiffLine[];
  html: DiffHtml;
  /** The first and last line, for the link to GitHub. */
  place?: [number, number];
  folded?: boolean;
  others?: number;
  /** Whether it's what other cards leave out of the file. */
  rest?: boolean;
  pictures?: Pictures | undefined;
};
const NO_CODE = { lines: [], html: { stacked: "" } };

type Pictures = { change: "New" | "Changed" | "Deleted" | "Not changed"; html: string; seen: string };

/** The image in a file, before and after the PR. */
function picturesOf(ref: Ref, repo: Repo, images: Images): Pictures | undefined {
  const [before, after] = [repo.bytes(ref.path, "before"), repo.bytes(ref.path, "after")];
  const own = ref.side === "before" ? before : after;
  if (own === undefined || !isImage(own)) return undefined;
  const same = before !== undefined && after !== undefined && before.equals(after);
  const change = same ? "Not changed" : before === undefined ? "New" : after === undefined ? "Deleted" : "Changed";
  const show = (bytes: Buffer | undefined, sign: "-" | "+" | "") => {
    const attributes = bytes === undefined ? undefined : images.fromRepo(bytes, ref.path, bytes === after ? "after" : "before", ref.line);
    return attributes === undefined ? [] : [{ attributes, sign, alt: `${ref.path}${sign === "-" ? " before this PR" : ""}` }];
  };
  const shots = same || ref.side === "before" ? show(own, same ? "" : "-") : [...show(before, "-"), ...show(after, "+")];
  const seen = createHash("sha256").update(before ?? "").update("|").update(after ?? "").digest("hex");
  return { change, html: `<div class="pictures">${shotsHtml(shots, false)}</div>`, seen };
}

export type Shot = { attributes: string; alt: string; sign: "-" | "+" | "" };

/** Images in reading order. One from before the PR shares a row with the one that replaced it. */
export function shotsHtml(shots: Shot[], captions: boolean): string {
  const rows: Shot[][] = [];
  for (const shot of shots) {
    const last = rows.at(-1);
    if (shot.sign === "+" && last?.length === 1 && last[0]!.sign === "-") last.push(shot);
    else rows.push([shot]);
  }
  const one = ({ attributes, alt, sign }: Shot) => {
    const when = sign === "-" ? `<b class="removed">Before</b> ` : sign === "+" ? `<b class="added">After</b> ` : "";
    const label = when + (captions ? escapeHtml(alt) : "");
    return `<div>${label === "" ? "" : `<p>${label}</p>`}${shotButton(attributes, alt)}</div>`;
  };
  return rows.map((row) => `<div class="shots">${row.map(one).join("")}</div>`).join("");
}

function card(ref: Ref, repo: Repo, { lines, html, place: range, folded: closed = false, others = 0, rest = false, pictures }: Contents): string {
  const added = lines.filter((l) => l.sign === "+").length;
  const removed = lines.filter((l) => l.sign === "-").length;
  const slash = ref.path.lastIndexOf("/") + 1;
  const [folder, file] = [ref.path.slice(0, slash), ref.path.slice(slash)];
  const { target } = ref;
  const place =
    target.kind === "lines" ? `${file}:${target.from}${target.to === target.from ? "" : `-${target.to}`}` : file;
  const name = target.kind === "symbol" ? `<b>${escapeHtml(target.name)}</b> ${escapeHtml(file)}` : `<b>${escapeHtml(place)}</b>${rest ? " other changes" : ""}`;
  // Code the PR left alone is background, so it starts folded.
  const background = added + removed === 0 && (pictures === undefined || pictures.change === "Not changed");
  const folded = background || closed;
  const counts =
    background
      ? `<span class="quiet">Not changed</span>`
      : added + removed === 0
      ? `<span class="quiet">${pictures!.change}</span>`
      : `${added === 0 ? "" : `<span class="added">+${added}</span>`}${removed === 0 ? "" : `<span class="removed">−${removed}</span>`}`;
  const url = repo.url(ref.path, ref.side, range);
  // A reviewed mark lasts until the code it was given to changes.
  const seen = createHash("sha256").update(`${ref.id}\n${lines.map((l) => l.sign + l.text).join("\n")}${pictures?.seen ?? ""}`).digest("hex").slice(0, 16);
  return `<section class="card${folded ? " folded" : ""}" data-card="${escapeHtml(ref.id)}" data-path="${escapeHtml(ref.path)}" data-side="${ref.side}" data-seen="${seen}" tabindex="-1">
<header><button type="button" class="toggle" aria-expanded="${!folded}"><span class="title">${name}</span> <span class="folder">${escapeHtml(folder)}</span></button>${ref.side === "before" ? `<span class="tag">Before</span>` : ""}<span class="counts">${counts}</span>${url === undefined ? "" : `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer" aria-label="Open on GitHub" title="Open on GitHub">↗</a>`}<button type="button" class="talk" aria-label="Comment on this code" title="Comment on this code">${BUBBLE}<span></span></button><label><input type="checkbox"> Reviewed</label></header>
${pictures?.html ?? ""}${others === 0 ? "" : `<p class="others">${others === 1 ? "1 line" : `${others} lines`} removed here came from other code. <a href="#rest">See the end of the page</a></p>`}<div class="rows"${lines.length === 0 ? " hidden" : ""} tabindex="0" data-folds="${folds(lines).map((f) => f.join("-")).join(" ")}"><div class="diff"></div><template class="stacked">${html.stacked}</template>${html.split === undefined ? "" : `<template class="split">${html.split}</template>`}</div></section>`;
}

/** Long unchanged stretches, as the new line numbers of their ends. The page folds them. */
function folds(lines: DiffLine[]): [number, number][] {
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((l) => l.sign !== " "));
  const touched = near.includes(true);
  // Keep the line that names what the reader is looking at, below any comment about it.
  const name = lines.findIndex((l) => !/^\s*(\/\/|\/\*|\*|#|--|@)/.test(l.text));
  const found: [number, number][] = [];
  lines.forEach((line, i) => {
    if (touched ? near[i] || i === name : i < PREVIEW) return;
    const last = found.at(-1);
    // Code left out in between shows as a jump in the old numbers.
    const joined = lines[i - 1]?.old === line.old - 1;
    if (last !== undefined && joined && last[1] === line.new - 1) last[1] = line.new;
    else found.push([line.new, line.new]);
  });
  // Folding a few lines would hide them to save nothing.
  return found.filter(([from, to]) => to - from >= 4);
}

function rangesFor(ref: Ref, lines: string[], repo: Repo): Range[] | string {
  const { target } = ref;
  if (target.kind === "lines") {
    if (target.from < 1 || target.to < target.from || target.to > lines.length)
      return `[[${ref.id}]]: ${ref.path} has ${lines.length} lines`;
    return [{ from: target.from, to: target.to }];
  }
  if (target.kind === "symbol") {
    const found = findSymbol(lines, target.name);
    if (found.length === 1) return found;
    if (found.length === 0) return `[[${ref.id}]]: can't find ${target.name} in ${ref.path}`;
    return `[[${ref.id}]]: ${ref.path} declares ${target.name} on lines ${found.map((r) => r.from).join(", ")}. Link one with #L${found[0]!.from}-L${found[0]!.to}`;
  }
  // A whole file: its changed parts, or all of it when the PR didn't touch it.
  const hunks = repo.files.get(ref.path)?.hunks ?? [];
  const merged: Range[] = [];
  for (const hunk of hunks) {
    const [start, count] =
      ref.side === "after" ? [hunk.newStart, hunk.added] : [hunk.oldStart, hunk.removed.length];
    const range = {
      from: Math.max(1, start - CONTEXT),
      to: Math.min(lines.length, start + Math.max(count, 1) - 1 + CONTEXT),
    };
    const last = merged.at(-1);
    if (last !== undefined && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
    else merged.push(range);
  }
  if (merged.length > 0) return merged;
  if (lines.length > WHOLE_FILE)
    return `[[${ref.id}]]: ${ref.path} is ${lines.length} lines and this PR doesn't change it. Link the part that matters, such as [[${ref.id}#name]]`;
  return [{ from: 1, to: lines.length }];
}
