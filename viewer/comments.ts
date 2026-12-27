import type { Line } from "./diff.ts";
import { keep, kept, lasts } from "./memory.ts";

/** A reader's comment. It keeps the lines it's about, so it still makes sense after they change. */
export type Comment = {
  id: string;
  path: string;
  /** The code link of the card it was written on. */
  card: string;
  /** Whether that card shows the code from before the PR. */
  before: boolean;
  /** Empty when the comment is about the whole card. */
  lines: Line[];
  text: string;
  /** The commit the page described at the time. */
  commit: string;
};

/** The comments on this page. They live in this browser only. */
export class Comments {
  // A PR keeps its address when its page is rebuilt, so its comments carry over.
  readonly #key = `rundown:comments:${location.pathname}`;
  readonly #onChange: () => void;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
    // The same page, open in another tab.
    addEventListener("storage", (event) => {
      if (event.key === this.#key) onChange();
    });
  }

  all(): Comment[] {
    try {
      return JSON.parse(kept(this.#key) ?? "[]") as Comment[];
    } catch {
      return [];
    }
  }

  /** Whether they'll still be here after the page closes. */
  get last(): boolean {
    return lasts(this.#key);
  }

  /** Adds a comment, or replaces the one with its id. */
  save(comment: Comment) {
    const all = this.all();
    const at = all.findIndex((c) => c.id === comment.id);
    if (at === -1) all.push(comment);
    else all[at] = comment;
    this.#write(all);
  }

  remove(id: string) {
    this.#write(this.all().filter((c) => c.id !== id));
  }

  clear() {
    this.#write([]);
  }

  #write(all: Comment[]) {
    keep(this.#key, all.length === 0 ? undefined : JSON.stringify(all));
    this.#onChange();
  }
}

/**
 * "line 12", "lines 12-15", or "old lines 3-5" for code the PR removed. A comment on a whole card
 * gives the name of the function, or "" when the card is a whole file.
 */
export function placeOf({ lines, before, card }: Pick<Comment, "lines" | "before" | "card">): string {
  if (lines.length === 0) return [...(before ? ["old"] : []), ...card.split("#").slice(1)].join(" ");
  const old = before || lines.every((line) => line.sign === "-");
  const numbers = lines.flatMap((line) => (old ? line.old : line.new) ?? []);
  const [from, to] = [numbers[0]!, numbers.at(-1)!];
  return `${old ? "old " : ""}${from === to ? `line ${from}` : `lines ${from}-${to}`}`;
}

/** All the comments as one message for a coding agent. */
export function asPrompt(comments: Comment[], page: { title: string; repo: string; commit: string }): string {
  const parts = comments.map((comment, index) => {
    const place = placeOf(comment);
    const stale = comment.commit === page.commit ? "" : ` (at commit ${comment.commit})`;
    const code = comment.lines.map((line) => line.sign + line.text).join("\n");
    // Code can hold a fence of its own, so this one is always longer.
    const fence = "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return [
      `## ${index + 1}. ${comment.path}${place === "" ? "" : `, ${place}`}${stale}`,
      ...(code === "" ? [] : [`${fence}diff\n${code}\n${fence}`]),
      comment.text,
    ].join("\n\n");
  });
  const old = comments.some((c) => placeOf(c).startsWith("old"))
    ? ' "Old" means the code and line numbers from before the PR.'
    : "";
  return `Address these review comments on "${page.title}" in ${page.repo}. Line numbers are from commit ${page.commit}.${old}\n\n${parts.join("\n\n")}\n`;
}
