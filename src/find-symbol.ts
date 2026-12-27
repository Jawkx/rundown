/** An inclusive range of lines, counted from 1. */
export type Range = { from: number; to: number };

const KEYWORDS =
  "function\\*?|class|interface|type|enum|struct|trait|impl|def|func|fn|fun|module|namespace|const|let|var|val|object|record|protocol|extension|table|view|index";

/**
 * Finds where a file declares `name`, such as `login` or `Store.save`, by how the line looks.
 * It reads indentation instead of parsing, so it works in any language that is conventionally
 * formatted. Returns every place that fits equally well; the caller decides what 0 or 2 mean.
 */
export function findSymbol(lines: string[], name: string): Range[] {
  let scopes: Range[] = [{ from: 1, to: lines.length }];
  const parts = name.split(".");
  parts.forEach((part, depth) => {
    scopes = scopes.flatMap((scope) => {
      const from = depth === 0 ? scope.from : scope.from + 1;
      return declarations(lines, part, from, scope.to).map((at) => ({
        from: depth === parts.length - 1 ? withComments(lines, at) : at,
        to: endOf(lines, at),
      }));
    });
  });
  return scopes;
}

function declarations(lines: string[], name: string, from: number, to: number): number[] {
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    // function name, export const name, func (r *T) name, create table "name"
    new RegExp(`^[^"'\`]*?\\b(?:${KEYWORDS})\\s+(?:if not exists\\s+)?(?:\\([^)]*\\)\\s*)?["\`]?(${n})(?![\\w$-])`, "i"),
    // name(…) { as a method, on one line or opening a longer list of parameters
    new RegExp(`^\\s*(?:(?:public|private|protected|static|async|override|readonly|get|set)\\s+)*#?${n}\\s*(?:<.*>)?\\((?:[^;]*\\)(?:(?!=>)[^;{])*\\{.*)?$`),
    // name: value, name = value
    new RegExp(`^\\s*["']?${n}["']?\\??\\s*[:=](?!=)`),
  ];
  for (const pattern of patterns) {
    const found: number[] = [];
    for (let at = from; at <= to; at++) {
      const line = lines[at - 1]!;
      const match = pattern.exec(line);
      // Keywords match in either case, for SQL, but names never do.
      if (match === null || (match[1] ?? name) !== name) continue;
      if (!/^\s*(\/\/|\*|\/\*|#(?!\w+\()|--)/.test(line)) found.push(at);
    }
    // The outermost declaration is the one a reader means.
    const outer = Math.min(...found.map((at) => indent(lines[at - 1]!)));
    if (found.length > 0) return found.filter((at) => indent(lines[at - 1]!) === outer);
  }
  return [];
}

/** The last line of the declaration that starts at `at`: its deeper lines, plus what closes it. */
function endOf(lines: string[], at: number): number {
  const start = indent(lines[at - 1]!);
  let end = at;
  for (let next = at + 1; next <= lines.length; next++) {
    const line = lines[next - 1]!;
    if (line.trim() === "") continue;
    if (indent(line) > start) {
      end = next;
      continue;
    }
    if (indent(line) < start || !/^\s*([)\]}>{]|end\b)/.test(line)) break;
    end = next;
    // `) {` closes the parameters and opens the body; `}` ends it.
    if (!/([{([:]|=>)\s*$/.test(line)) break;
  }
  return end;
}

function withComments(lines: string[], at: number): number {
  const start = indent(lines[at - 1]!);
  let from = at;
  while (from > 1) {
    const line = lines[from - 2]!;
    const comment = /^\s*(\/\/|\/\*|\*|#(?!include|\[)|@|--)/.test(line);
    if (!comment || Math.abs(indent(line) - start) > 1) break;
    from--;
  }
  return from;
}

function indent(line: string): number {
  return line.length - line.trimStart().length;
}
