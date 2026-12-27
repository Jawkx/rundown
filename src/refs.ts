import type { Problem } from "./problems.ts";

/** A `[[path#symbol]]` code link. `id` is the text between the brackets. */
export type Ref = {
  id: string;
  path: string;
  /** `before` reads the code as it was at the base of the PR. */
  side: "before" | "after";
  target:
    | { kind: "file" }
    | { kind: "symbol"; name: string }
    | { kind: "lines"; from: number; to: number };
  /** The rundown line it was first used on. */
  line: number;
};

export const REF = /\[\[([^\[\]\n]+)\]\]/;

/** The code links in one rundown. Using a link twice gives one entry. */
export class Refs {
  readonly byId = new Map<string, Ref>();
  /** Every use of a link, so a chapter can show the code it mentions. */
  readonly uses: { id: string; line: number }[] = [];
  readonly #problems: Problem[];
  constructor(problems: Problem[]) {
    this.#problems = problems;
  }

  /** Records a link and returns its id. */
  add(text: string, line: number): string {
    const id = text.trim();
    this.uses.push({ id, line });
    if (this.byId.has(id)) return id;
    const side = id.startsWith("before:") ? "before" : "after";
    const [path = "", fragment, extra] = id.replace(/^before:/, "").split("#");
    const lines = /^L(\d+)(?:-L?(\d+))?$/.exec(fragment ?? "");
    if (path === "" || fragment === "" || extra !== undefined) {
      this.#problems.push({
        line,
        message: `[[${id}]] isn't a code link. Write [[path/to/file.ts#name]] or [[path/to/file.ts#L10-L20]]`,
      });
    }
    this.byId.set(id, {
      id,
      path,
      side,
      line,
      target:
        fragment === undefined
          ? { kind: "file" }
          : lines !== null
            ? {
                kind: "lines",
                from: Number(lines[1]),
                to: Number(lines[2] ?? lines[1]),
              }
            : { kind: "symbol", name: fragment },
    });
    return id;
  }
}

/** What a link reads as on the page: `share.ts › signedIn`. */
export function refLabel(ref: Ref): string {
  const file = ref.path.split("/").at(-1) ?? ref.path;
  if (ref.target.kind === "symbol") return `${file} › ${ref.target.name}`;
  if (ref.target.kind === "lines") {
    const { from, to } = ref.target;
    return from === to ? `${file}:${from}` : `${file}:${from}-${to}`;
  }
  return file;
}
