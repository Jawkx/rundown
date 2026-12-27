import { DiffHunksRenderer, processFile, type FileDiffMetadata } from "@pierre/diffs";
import { preloadDiffHTML } from "@pierre/diffs/ssr";
import type { Hunk } from "./repo.ts";

/**
 * One line of a diff, with its line number on each side it's on. `row` is where it sits in a
 * side-by-side drawing, which puts an edited line beside the line it replaced.
 */
export type DiffLine = { sign: " " | "+" | "-"; text: string; old: number; new: number; row: number };

/** A diff as finished HTML. `split` is missing when only one side has anything to show. */
export type DiffHtml = { stacked: string; split?: string };

/** One file, before and after the PR, with every line lined up. */
export class FileDiff {
  readonly lines: DiffLine[];
  readonly #diff: FileDiffMetadata;
  #places: Map<DiffLine, number> | undefined;
  readonly #drawn = new Map<string, Promise<DiffHunksRenderer>>();

  constructor(path: string, before: string, after: string, hunks: Hunk[]) {
    // Always the whole file, so code in the middle of a long string or comment gets the right
    // colors, and every line keeps its real number.
    this.#diff = parse(path, before, after, hunks);
    this.lines = linesOf(this.#diff);
  }

  /** Draws parts of `lines`. A part keeps the order of `lines` and may skip some. */
  async draw(parts: DiffLine[][]): Promise<DiffHtml> {
    const has = (sign: string) => parts.some((part) => part.some((line) => line.sign === sign));
    const twoSided = (has("+") && has("-")) || (has(" ") && (has("+") || has("-")));
    const whole = parts.every((part) => this.#fillsRows(part));
    const stacked: string[] = [];
    for (const part of parts)
      for (const [index, run] of this.#runs(part).entries()) {
        const html = await this.#draw("unified", [run]);
        // Marks a run that carries straight on from the one before it.
        stacked.push(index === 0 ? html : html.replace("<pre", "<pre data-follows"));
      }
    return {
      // The marked words compare a line with the one it replaced, so they need both.
      stacked: whole ? stacked.join("") : stacked.join("").replaceAll(' data-diff-span=""', ""),
      ...(twoSided && whole && { split: await this.#draw("split", parts) }),
    };
  }

  /** Draws only the old side of the lines: the code as it was, with what the PR removed marked. */
  async drawBefore(parts: DiffLine[][]): Promise<DiffHtml> {
    // The left half of a side-by-side drawing, without the blanks across from added lines.
    const html = (await this.#draw("split", parts))
      .replaceAll('data-diff-type="split"', 'data-diff-type="single"')
      .replaceAll('data-overflow="wrap"', 'data-overflow="scroll"')
      .replace(/<code\b[^>]* data-additions=""[\s\S]*?<\/code>/g, "")
      .replace(/<div [^>]*data-buffer-size="[^>]*><\/div>/g, "");
    return { stacked: html };
  }

  /** Cuts a part where it skips lines. */
  #runs(part: DiffLine[]): DiffLine[][] {
    const runs: DiffLine[][] = [];
    let last = -2;
    for (const line of part) {
      const at = this.#at(line);
      if (at === last + 1) runs.at(-1)!.push(line);
      else runs.push([line]);
      last = at;
    }
    return runs;
  }

  /** Whether a side-by-side drawing of a part would show only its own lines, and all of them. */
  #fillsRows(part: DiffLine[]): boolean {
    const own = new Set(part);
    const [first, last] = ends(part.map((line) => line.row));
    return this.lines.every((line) => line.row < first || line.row > last || own.has(line));
  }

  #at(line: DiffLine): number {
    this.#places ??= new Map(this.lines.map((each, index) => [each, index]));
    return this.#places.get(line)!;
  }

  async #draw(diffStyle: "unified" | "split", parts: DiffLine[][]): Promise<string> {
    let drawn = this.#drawn.get(diffStyle);
    if (drawn === undefined) {
      const renderer = new DiffHunksRenderer(options(diffStyle));
      // The first draw loads the file's language. After that the renderer reuses the colors.
      drawn = renderer.asyncRender(this.#diff).then(() => renderer);
      this.#drawn.set(diffStyle, drawn);
    }
    const renderer = await drawn;
    const html: string[] = [];
    for (const part of parts) {
      const at = diffStyle === "split" ? part.map((l) => l.row) : part.map((l) => this.#at(l));
      const [first, last] = ends(at);
      const window = { startingLine: first, totalLines: last - first + 1, bufferBefore: 0, bufferAfter: 0 };
      html.push(renderer.renderFullHTML(renderer.renderDiff(this.#diff, window)!));
    }
    return html.join("");
  }
}

function ends(numbers: number[]): [number, number] {
  return [numbers.reduce((a, b) => Math.min(a, b)), numbers.reduce((a, b) => Math.max(a, b))];
}

/** The styles every drawing needs, once. They only apply inside a shadow root. */
export async function diffCss(): Promise<string> {
  const html = await preloadDiffHTML({ fileDiff: parse("a.txt", "a\n", "a\n", []), options: options("unified") });
  return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
}

function options(diffStyle: "unified" | "split") {
  return {
    theme: { light: "github-light", dark: "github-dark" },
    diffStyle,
    disableFileHeader: true,
    hunkSeparators: "simple" as const,
    overflow: diffStyle === "split" ? ("wrap" as const) : ("scroll" as const),
  };
}

function parse(path: string, before: string, after: string, hunks: Hunk[]): FileDiffMetadata {
  const [olds, news] = [split(before), split(after)];
  const patch = [`@@ -${olds.length === 0 ? 0 : 1},${olds.length} +${news.length === 0 ? 0 : 1},${news.length} @@`];
  let [old, now] = [0, 0];
  const same = (until: number) => {
    for (; now < until; old++, now++) patch.push(` ${news[now]}`);
  };
  for (const hunk of hunks) {
    same(hunk.added === 0 ? hunk.newStart : hunk.newStart - 1);
    for (const _ of hunk.removed) patch.push(`-${olds[old++]}`);
    for (let i = 0; i < hunk.added; i++) patch.push(`+${news[now++]}`);
  }
  same(news.length);
  const ended = (lines: string[]) => lines.map((line) => `${line}\n`).join("");
  const diff = processFile(`--- file\n+++ file\n${ended(patch)}`, {
    oldFile: { name: path, contents: ended(olds) },
    newFile: { name: path, contents: ended(news) },
    throwOnError: true,
  });
  if (diff === undefined) throw new Error(`Can't draw the diff of ${path}`);
  return { ...diff, name: path };
}

function split(text: string): string[] {
  return text === "" ? [] : text.replace(/\n$/, "").split("\n");
}

function linesOf(diff: FileDiffMetadata): DiffLine[] {
  const lines: DiffLine[] = [];
  let row = 0;
  const line = (sign: DiffLine["sign"], old: number, now: number, at: number) => {
    const text = sign === "-" ? diff.deletionLines[old] : diff.additionLines[now];
    lines.push({ sign, text: (text ?? "").replace(/\n$/, ""), old: old + 1, new: now + 1, row: at });
  };
  for (const hunk of diff.hunks)
    for (const run of hunk.hunkContent) {
      const { deletionLineIndex: old, additionLineIndex: now } = run;
      if (run.type === "context") {
        for (let i = 0; i < run.lines; i++) line(" ", old + i, now + i, row++);
        continue;
      }
      for (let i = 0; i < run.deletions; i++) line("-", old + i, now, row + i);
      for (let i = 0; i < run.additions; i++) line("+", old + run.deletions, now + i, row + i);
      row += Math.max(run.deletions, run.additions);
    }
  return lines;
}
