import { createHash } from "node:crypto";
import { FileDiff, type DiffHtml, type DiffLine } from "./diff.ts";
import { findSymbol, type Range } from "./find-symbol.ts";
import { escapeHtml } from "./parse.ts";
import type { Ref } from "./refs.ts";
import type { Repo } from "./repo.ts";

const BUBBLE = `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v8H8l-3 2.5v-2.5H2.5z"/></svg>`;
const CONTEXT = 3;
const WHOLE_FILE = 300;
/** Unchanged code the PR didn't touch opens this far; the rest is a click away. */
const PREVIEW = 14;

/** `touched` is whether the PR changes any of the code in it. */
export type Excerpt = { html: string; touched: boolean };

/**
 * The code behind one link, as an HTML card, with the lines this PR added and removed marked.
 * Returns a string saying what's wrong when the link doesn't lead anywhere.
 */
export async function excerpt(
  ref: Ref,
  repo: Repo,
  { folded = false } = {},
): Promise<Excerpt | string> {
  const source = repo.read(ref.path, ref.side);
  if (source === undefined) {
    if (ref.side === "after" && repo.read(ref.path, "before") !== undefined)
      return `[[${ref.id}]]: this PR deletes ${ref.path}. Link the old code with [[before:${ref.id}]]`;
    return `[[${ref.id}]]: there is no text file ${ref.path} at ${(ref.side === "after" ? repo.head : repo.base).slice(0, 7)}`;
  }
  const lines = source.replace(/\n$/, "").split("\n");
  const ranges = rangesFor(ref, lines, repo);
  if (typeof ranges === "string") return ranges;

  const diff = diffOf(ref.path, repo);
  const parts = ranges.map((range) => cut(diff.lines, range, ref));
  const html = await (ref.side === "before" ? diff.drawBefore(parts) : diff.draw(parts));
  const shown = parts.flat();
  return { html: card(ref, repo, shown, html, ranges, folded), touched: shown.some((line) => line.sign !== " ") };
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

/** The lines of a file's diff that belong to a range of lines on the link's side. */
function cut(all: DiffLine[], range: Range, ref: Ref): DiffLine[] {
  const [other, key] = ref.side === "before" ? (["+", "old"] as const) : (["-", "new"] as const);
  const mine = (line: DiffLine | undefined, number: number) =>
    line !== undefined && line.sign !== other && line[key] === number;
  let from = all.findIndex((line) => mine(line, range.from));
  let to = all.findIndex((line) => mine(line, range.to));
  if (ref.side === "before") return all.slice(from, to + 1).filter((line) => line.sign !== other);
  // Lines the first one replaced belong with it. Lines removed on either side of the range were
  // something else, unless the link is to the whole file.
  const whole = ref.target.kind === "file";
  if (whole || all[from]!.sign === "+") while (all[from - 1]?.sign === "-") from--;
  if (whole) while (all[to + 1]?.sign === "-") to++;
  return all.slice(from, to + 1);
}

function card(ref: Ref, repo: Repo, lines: DiffLine[], html: DiffHtml, ranges: Range[], closed: boolean): string {
  const added = lines.filter((l) => l.sign === "+").length;
  const removed = lines.filter((l) => l.sign === "-").length;
  const slash = ref.path.lastIndexOf("/") + 1;
  const [folder, file] = [ref.path.slice(0, slash), ref.path.slice(slash)];
  const { target } = ref;
  const place =
    target.kind === "lines" ? `${file}:${target.from}${target.to === target.from ? "" : `-${target.to}`}` : file;
  const name = target.kind === "symbol" ? `<b>${escapeHtml(target.name)}</b> ${escapeHtml(file)}` : `<b>${escapeHtml(place)}</b>`;
  // Code the PR left alone is background, so it starts folded.
  const background = added + removed === 0;
  const folded = background || closed;
  const counts =
    background
      ? `<span class="quiet">Not changed</span>`
      : `${added === 0 ? "" : `<span class="added">+${added}</span>`}${removed === 0 ? "" : `<span class="removed">−${removed}</span>`}`;
  const url = repo.url(ref.path, ref.side, [ranges[0]!.from, ranges.at(-1)!.to]);
  // A reviewed mark lasts until the code it was given to changes.
  const seen = createHash("sha256").update(`${ref.id}\n${lines.map((l) => l.sign + l.text).join("\n")}`).digest("hex").slice(0, 16);
  return `<section class="card${folded ? " folded" : ""}" data-card="${escapeHtml(ref.id)}" data-path="${escapeHtml(ref.path)}" data-side="${ref.side}" data-seen="${seen}" tabindex="-1">
<header><button type="button" class="toggle" aria-expanded="${!folded}"><span class="title">${name}</span> <span class="folder">${escapeHtml(folder)}</span></button>${ref.side === "before" ? `<span class="tag">Before</span>` : ""}<span class="counts">${counts}</span>${url === undefined ? "" : `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer" aria-label="Open on GitHub" title="Open on GitHub">↗</a>`}<button type="button" class="talk" aria-label="Comment on this code" title="Comment on this code">${BUBBLE}<span></span></button><label><input type="checkbox"> Reviewed</label></header>
<div class="rows" tabindex="0" data-folds="${folds(lines).map((f) => f.join("-")).join(" ")}"><div class="diff"></div><template class="stacked">${html.stacked}</template>${html.split === undefined ? "" : `<template class="split">${html.split}</template>`}</div></section>`;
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
    if (last !== undefined && last[1] === line.new - 1) last[1] = line.new;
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
