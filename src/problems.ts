/** Something the author of a rundown can fix, with the line it's on. */
export type Problem = { line: number; message: string };

/** Every problem found, so an author fixes them in one pass instead of one per run. */
export class RundownError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(
      problems
        .toSorted((a, b) => a.line - b.line)
        .map((p) => (p.line > 0 ? `line ${p.line}: ${p.message}` : p.message))
        .join("\n"),
    );
    this.name = "RundownError";
    this.problems = problems;
  }
}
