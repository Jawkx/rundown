/*
 * The only file that knows how @pierre/diffs marks up a drawing. A drawing is one or two columns
 * of code, each with a gutter and a content part whose rows sit in one shared grid.
 */

/** One line of a diff. A line that's on one side only has no number on the other. */
export type Line = { sign: " " | "+" | "-"; old?: number; new?: number; text: string };

/** Shared by every drawing, so the page holds the diff styles once. */
const styles = new CSSStyleSheet();
styles.replaceSync(document.querySelector<HTMLTemplateElement>("#diff-css")?.content.textContent ?? "");
const ours = new CSSStyleSheet();
ours.replaceSync(`
  [data-column-number] { cursor: pointer; }
  [data-column-number]:hover { color: var(--diffs-selection-number-fg); text-decoration: underline; text-underline-offset: 3px; }
  pre[data-follows] > [data-code] { padding-top: 0; }
  pre:has(+ pre[data-follows]) > [data-code] { padding-bottom: 0; }
`);

/** Fills a card's empty diff from the drawings the page came with. */
export function drawDiff(rows: HTMLElement, split: boolean) {
  const host = rows.querySelector<HTMLElement>(".diff")!;
  const wide = split ? rows.querySelector<HTMLTemplateElement>("template.split") : null;
  const template = wide ?? rows.querySelector<HTMLTemplateElement>("template.stacked")!;
  if (host.dataset.layout === template.className) return;
  host.dataset.layout = template.className;
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [styles, ours];
  root.replaceChildren(template.content.cloneNode(true));
  for (const range of (rows.dataset.folds ?? "").split(" ").filter(Boolean)) {
    const [from, to] = range.split("-").map(Number) as [number, number];
    foldLines(root, from, to, () => {
      // Stays open when the reader switches layout.
      rows.dataset.folds = rows.dataset.folds!.split(" ").filter((r) => r !== range).join(" ");
    });
  }
}

/** Hides unchanged lines, given by their new line numbers, behind a button. */
function foldLines(root: ShadowRoot, from: number, to: number, onOpen: () => void) {
  const undo: (() => void)[] = [];
  root.querySelectorAll("[data-code]").forEach((column) => {
    const lines = [...column.querySelectorAll<HTMLElement>('[data-line][data-line-type="context"]')].filter((line) => {
      const number = read(line).new!;
      return number >= from && number <= to;
    });
    const indexes = new Set(lines.map((line) => line.dataset.lineIndex));
    for (const part of partsOf(column)) {
      const hidden = [...part.children].filter((el) => indexes.has((el as HTMLElement).dataset.lineIndex));
      const cover = document.createElement(part.hasAttribute("data-content") ? "button" : "div");
      cover.part.add("fold");
      if (cover instanceof HTMLButtonElement) {
        cover.type = "button";
        cover.textContent = `Show ${to - from + 1} unchanged lines`;
        // Both halves of a side-by-side diff open together, so only one needs to be read out.
        if (column.previousElementSibling !== null) {
          cover.tabIndex = -1;
          cover.ariaHidden = "true";
        }
        cover.addEventListener("click", () => {
          for (const step of undo) step();
          onOpen();
        });
      }
      hidden[0]?.before(cover);
      for (const el of hidden) (el as HTMLElement).style.display = "none";
      undo.push(() => {
        cover.remove();
        for (const el of hidden) (el as HTMLElement).style.display = "";
      });
    }
  });
}

/** Names a line within its file, whichever column it's drawn in. */
export function keyOf(line: Line): string {
  return line.sign === "-" ? `old${line.old}` : `new${line.new}`;
}

const known = new WeakMap<HTMLElement, Line[]>();
/** Every line of a card, in stacked order, folded ones too. */
export function linesIn(rows: HTMLElement): Line[] {
  let lines = known.get(rows);
  if (lines === undefined) {
    const { content } = rows.querySelector<HTMLTemplateElement>("template.stacked")!;
    lines = [...content.querySelectorAll<HTMLElement>("[data-line]")].map(read);
    known.set(rows, lines);
  }
  return lines;
}

function read(el: HTMLElement): Line {
  const own = Number(el.dataset.line);
  const text = el.textContent.replace(/\n$/, "");
  if (el.dataset.lineType === "change-deletion") return { sign: "-", old: own, text };
  if (el.dataset.lineType === "change-addition") return { sign: "+", new: own, text };
  const other = Number(el.dataset.altLine ?? own);
  return el.closest("[data-deletions]") === null
    ? { sign: " ", old: other, new: own, text }
    : { sign: " ", old: own, new: other, text };
}

/** A line on screen. `side` is the column it's in when the drawing has two. */
export type Spot = { rows: HTMLElement; line: Line; side: "old" | "new" | "both"; gutter: boolean };

/** The line at a point on the screen. */
export function spotAt(x: number, y: number): Spot | undefined {
  const host = document.elementFromPoint(x, y)?.closest<HTMLElement>(".diff");
  const el = host?.shadowRoot?.elementFromPoint(x, y)?.closest<HTMLElement>("[data-line], [data-column-number]");
  if (host == null || el == null) return undefined;
  const column = el.closest("[data-code]")!;
  const gutter = el.hasAttribute("data-column-number");
  const line = gutter
    ? column.querySelector<HTMLElement>(`[data-line][data-line-index="${el.dataset.lineIndex}"]`)!
    : el;
  const alone = column.parentElement!.childElementCount === 1;
  const side = alone ? "both" : column.hasAttribute("data-deletions") ? "old" : "new";
  return { rows: host.closest<HTMLElement>(".rows")!, line: read(line), side, gutter };
}

/** The lines from one spot to another in the same card, in reading order. */
export function between(from: Spot, to: Spot): Line[] {
  const all = linesIn(from.rows);
  const [a, b] = [from, to]
    .map((spot) => all.findIndex((line) => keyOf(line) === keyOf(spot.line)))
    .toSorted((x, y) => x - y) as [number, number];
  const skip = from.side !== to.side ? undefined : { old: "+", new: "-", both: undefined }[from.side];
  return all.slice(a, b + 1).filter((line) => line.sign !== skip);
}

/** Colors these lines as selected, and no others in the card. */
export function selectLines(rows: HTMLElement, lines: Line[]) {
  const root = rows.querySelector(".diff")!.shadowRoot;
  root?.querySelectorAll("[data-selected-line]").forEach((el) => el.removeAttribute("data-selected-line"));
  const keys = new Set(lines.map(keyOf));
  const has = (sign: string) => lines.some((line) => line.sign === sign);
  root?.querySelectorAll("[data-code]").forEach((column) => {
    // An unchanged line is in both columns. Mark it only where the reader picked lines.
    if (column.nextElementSibling !== null && !has("-")) return;
    if (column.previousElementSibling !== null && has("-") && !has("+")) return;
    const indexes = new Set<string | undefined>();
    for (const line of column.querySelectorAll<HTMLElement>("[data-line]"))
      if (keys.has(keyOf(read(line)))) indexes.add(line.dataset.lineIndex);
    for (const part of partsOf(column))
      for (const el of part.children)
        if (indexes.has((el as HTMLElement).dataset.lineIndex)) el.setAttribute("data-selected-line", "");
  });
}

/**
 * Opens a gap under each of these lines, holding a slot named after the line. An element of the
 * card with that slot name shows up there. Gaps from the last call close.
 */
export function openGaps(rows: HTMLElement, keys: string[]) {
  const root = rows.querySelector(".diff")!.shadowRoot;
  if (root === null) return;
  root.querySelectorAll("[data-gap]").forEach((el) => el.remove());
  root.querySelectorAll<HTMLElement>("[data-rows]").forEach((el) => span(el, Number(el.dataset.rows)));
  for (const key of keys) {
    const line = [...root.querySelectorAll<HTMLElement>("[data-line]")]
      .filter((el) => keyOf(read(el)) === key)
      .at(-1);
    if (line === undefined) continue;
    if (line.style.display === "none") {
      // Folded away. Its cover is the nearest button above it.
      let cover = line.previousElementSibling;
      while (cover !== null && !(cover instanceof HTMLButtonElement)) cover = cover.previousElementSibling;
      cover?.click();
    }
    let below = 0;
    for (let el: Element | null = line; el !== null; el = el.previousElementSibling) below += height(el);
    const mine = line.parentElement!;
    // Every part gets the gap at the same row, so the two sides stay lined up.
    for (const column of line.closest("pre")!.querySelectorAll("[data-code]"))
      for (const part of partsOf(column)) {
        gapAfter(part, below, part === mine ? key : undefined);
        grow(part);
      }
    // What's in the gap stays as wide as the card, however long the lines of code are.
    const gutter = (mine.previousElementSibling as HTMLElement).offsetWidth;
    const { style } = line.closest("pre")!;
    style.setProperty("--diffs-column-number-width", `${gutter}px`);
    style.setProperty("--diffs-column-content-width", `calc(100cqi - ${gutter}px)`);
  }
}

function partsOf(column: Element): HTMLElement[] {
  return [...column.querySelectorAll<HTMLElement>(":scope > [data-gutter], :scope > [data-content]")];
}

/** How many grid rows an element of a part takes. */
function height(el: Element): number {
  const { style, dataset } = el as HTMLElement;
  if (style.display === "none") return 0;
  return Number(/^span (\d+)/.exec(style.gridRow)?.[1] ?? dataset.bufferSize ?? 1);
}

function gapAfter(part: HTMLElement, row: number, key: string | undefined) {
  const gap = document.createElement("div");
  gap.dataset.gap = "";
  if (part.hasAttribute("data-gutter")) gap.dataset.gutterBuffer = "annotation";
  else gap.dataset.lineAnnotation = "";
  if (key !== undefined) {
    const content = document.createElement("div");
    content.dataset.annotationContent = "";
    const slot = document.createElement("slot");
    slot.name = key;
    content.append(slot);
    gap.append(content);
  }
  let used = 0;
  let last: Element | undefined;
  for (const el of part.children) {
    const next = used + height(el);
    // A blank stretch opposite the line reaches past it, so it covers the gap as well.
    if (next > row && used < row) return grow(el as HTMLElement);
    if (used >= row && height(el) > 0) break;
    used = next;
    last = el;
  }
  if (last === undefined) part.prepend(gap);
  else last.after(gap);
}

function grow(el: HTMLElement) {
  el.dataset.rows ??= String(height(el));
  span(el, height(el) + 1);
}

function span(el: HTMLElement, rows: number) {
  el.style.gridRow = `span ${rows}`;
}
