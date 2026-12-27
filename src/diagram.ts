import { PeleError, parse, render, type RenderResult } from "pele";
import { escapeHtml, type Diagram } from "./parse.ts";
import type { Problem } from "./problems.ts";

export type Drawing = { svg: string; width: number };

type Report = {
  /** Something that stops the page from being built. */
  problem: (problem: Problem) => void;
  /** Something a reviewer would miss, though the page still works. */
  warn: (problem: Problem) => void;
  /** Whether the PR changes any of the code behind a link. */
  touched: (ref: string) => boolean;
};

/**
 * Draws a Mermaid block as SVG. A diff draws both versions once, in one layout, and marks each
 * box and arrow as added, removed or changed. Returns undefined after reporting a problem.
 */
export function drawDiagram(diagram: Diagram, report: Report): Drawing | undefined {
  const problem = (message: string, line = diagram.line) => report.problem({ line, message });
  const signed = diagram.source.split("\n").map((line) =>
    /^[+-]/.test(line) ? { sign: line[0]!, text: ` ${line.slice(1)}` } : { sign: " ", text: line },
  );
  if (diagram.diff && !/^\s*(flowchart|graph)\b/.test(signed.find((l) => l.text.trim() !== "")?.text ?? "")) {
    problem("mermaid diff works on flowcharts. Start it with flowchart LR or flowchart TD");
    return undefined;
  }
  const attempt = <T>(run: () => T): T | undefined => {
    try {
      return run();
    } catch (error) {
      if (!(error instanceof PeleError)) throw error;
      const detail = error.message.replace(/^Parse error on line \d+:\n/, "").trimEnd();
      problem(`Mermaid can't read this:\n${detail}`, diagram.line + error.line);
      return undefined;
    }
  };

  let source = diagram.source;
  let marks: Marks | undefined;
  if (diagram.diff) {
    // Lines of the other version turn blank, so an error still names the right line.
    const version = (sign: string) =>
      signed.map((l) => (l.sign === " " || l.sign === sign ? l.text : "")).join("\n");
    const before = attempt(() => parts(version("-")));
    const after = before && attempt(() => parts(version("+")));
    if (before === undefined || after === undefined) return undefined;
    source = bothVersions(signed);
    const both = parts(source);
    for (const [id, label] of after.nodes)
      if (both.nodes.get(id) !== label)
        problem(`${id} would show its old name. Put the - line that names it above the + line`);
    marks = compare(both, before, after);
  }
  const drawn = attempt(() => draw(source, `d${diagram.line}-`));
  if (drawn === undefined) return undefined;

  const arrows = drawn.type === "flowchart" ? parts(source).edges : [];
  const boxes = [...new Set([...drawn.svg.matchAll(/<g class="pele-node[^"]*" data-id="([^"]*)"/g)].map((m) => m[1]!))];
  const nodeRefs = new Map<string, string>();
  const edgeRefs = new Map<string, string>();
  for (const { node, to, ref, line } of diagram.links) {
    const missing = [node, ...(to === undefined ? [] : [to])].find((id) => !boxes.includes(escapeHtml(id)));
    if (missing !== undefined) {
      problem(`this diagram has no box ${missing}. It has: ${boxes.join(", ")}`, line);
    } else if (to === undefined) {
      nodeRefs.set(node, ref);
    } else {
      const between = arrows.filter((edge) => edge.start === node && edge.end === to);
      if (between.length === 0) problem(`this diagram has no arrow from ${node} to ${to}`, line);
      for (const edge of between) edgeRefs.set(edge.id, ref);
    }
  }
  if (marks !== undefined) warnAboutLinks(diagram.line, marks, arrows, nodeRefs, edgeRefs, report);

  const attributes = (ref: string | undefined) =>
    ref === undefined ? "" : ` data-ref="${escapeHtml(ref)}" role="button" tabindex="0"`;
  const byEscaped = <T>(map: Map<string, T> | undefined) =>
    new Map([...(map ?? [])].map(([id, value]) => [escapeHtml(id), value]));
  const [nodeMarks, edgeMarks] = [byEscaped(marks?.nodes), byEscaped(marks?.edges)];
  const [nodeLinks, edgeLinks] = [byEscaped(nodeRefs), byEscaped(edgeRefs)];
  const svg = drawn.svg
    .replace(/<g class="(pele-node[^"]*)" data-id="([^"]*)"/g, (_, name: string, id: string) =>
      `<g class="${name}${mark(nodeMarks.get(id))}" data-id="${id}"${attributes(nodeLinks.get(id))}`)
    .replace(/<g class="pele-edge-label" data-id="([^"]*)"/g, (_, id: string) =>
      `<g class="pele-edge-label${mark(edgeMarks.get(id))}" data-id="${id}"${edgeLinks.has(id) ? ` data-ref="${escapeHtml(edgeLinks.get(id)!)}"` : ""}`)
    .replace(/<g class="pele-edge" data-id="([^"]*)">(<path d="([^"]*)")?/g, (_, id: string, path = "", d = "") => {
      const ref = edgeLinks.get(id);
      // An arrow is a thin target, so a linked one gets a wide invisible line under the pointer.
      const reach = ref === undefined || d === "" ? "" : `<path class="reach" d="${d}"/>`;
      return `<g class="pele-edge${mark(edgeMarks.get(id))}" data-id="${id}"${attributes(ref)}${ref === undefined ? "" : ` aria-label="Code for this arrow"`}>${reach}${path}`;
    });
  return { svg, width: drawn.width };
}

function draw(source: string, idPrefix: string): RenderResult {
  // Links and pictures would send the reader, or a request, out of the page.
  return render(source, { idPrefix, links: false, images: false });
}

/**
 * Every line of both versions, as one diagram. The last label a box gets is the one drawn, so
 * within each changed run the removed lines come first and a renamed box shows its new name.
 */
function bothVersions(lines: { sign: string; text: string }[]): string {
  const out: string[] = [];
  let added: string[] = [];
  for (const line of lines) {
    if (line.sign === "+") {
      added.push(line.text);
      continue;
    }
    if (line.sign === " ") out.push(...added.splice(0));
    out.push(line.text);
  }
  return [...out, ...added].join("\n");
}

type Edge = { id: string; start: string; end: string; key: string };
type Parts = { nodes: Map<string, string>; edges: Edge[] };

/** The box names by id, and the arrows, of a flowchart. */
function parts(source: string): Parts {
  const chart = parse(source);
  if (chart.type !== "flowchart") return { nodes: new Map(), edges: [] };
  return {
    nodes: new Map([...chart.nodes].map(([id, node]) => [id, node.text ?? id])),
    edges: chart.edges.map(({ id = "", start, end, text, type, stroke }) => ({
      id,
      start,
      end,
      key: [start, end, text, type, stroke].join("\n"),
    })),
  };
}

type Mark = "added" | "removed" | "changed";
type Marks = { nodes: Map<string, Mark>; edges: Map<string, Mark> };

function mark(kind: Mark | undefined): string {
  return kind === undefined ? "" : ` ${kind}`;
}

function compare(both: Parts, before: Parts, after: Parts): Marks {
  const marks: Marks = { nodes: new Map(), edges: new Map() };
  for (const id of both.nodes.keys()) {
    const [was, is] = [before.nodes.get(id), after.nodes.get(id)];
    if (was === is) continue;
    marks.nodes.set(id, was === undefined ? "added" : is === undefined ? "removed" : "changed");
  }
  const [was, is] = [before, after].map((side) => new Set(side.edges.map((e) => e.key)));
  for (const { id, key } of both.edges)
    if (was!.has(key) !== is!.has(key)) marks.edges.set(id, is!.has(key) ? "added" : "removed");
  return marks;
}

/** A change in the diagram should lead to the change in the code. */
function warnAboutLinks(
  line: number,
  marks: Marks,
  arrows: Edge[],
  nodeRefs: Map<string, string>,
  edgeRefs: Map<string, string>,
  { warn, touched }: Report,
) {
  for (const [id, kind] of marks.nodes) {
    const ref = nodeRefs.get(id);
    if (ref === undefined)
      warn({ line, message: `${id} is ${kind} but opens no code. Add: click ${id} [[path/to/file.ts#name]]` });
    else if (!touched(ref))
      warn({ line, message: `${id} is ${kind}, but this PR doesn't change the code it opens, [[${ref}]]` });
  }
  for (const { id, start, end } of arrows)
    if (marks.edges.has(id) && !edgeRefs.has(id) && !nodeRefs.has(start) && !nodeRefs.has(end))
      warn({
        line,
        message: `the arrow from ${start} to ${end} is ${marks.edges.get(id)} but opens no code. Add: click ${start} --> ${end} [[path/to/file.ts#name]]`,
      });
}
