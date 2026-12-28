import MarkdownIt from "markdown-it";
import { RundownError, type Problem } from "./problems.ts";
import { REF, Refs, refLabel, type Ref } from "./refs.ts";
import { parseServices, type ServiceDiagram } from "./services.ts";

/** A Mermaid block. With `diff`, each line of `source` starts with +, - or a space. */
export type Diagram = {
  source: string;
  diff: boolean;
  /** Code links on boxes, and on arrows, which have a `to`. */
  links: { node: string; to?: string; ref: string; line: number }[];
  line: number;
};
export type Block =
  | { kind: "prose"; html: string }
  | { kind: "images"; shots: { image: number; alt: string; sign: "-" | "+" | "" }[] }
  | { kind: "code"; lang: string; source: string }
  | { kind: "diagram"; diagram: Diagram }
  | { kind: "services"; services: ServiceDiagram };

/** What sits under one `##` heading. The first chapter has no heading when text comes before one. */
export type Chapter = {
  /** The heading as HTML, or "" for the introduction. */
  title: string;
  blocks: Block[];
  /** The code links used in it, each once, in reading order. */
  refs: string[];
};

export type Rundown = {
  title: string;
  chapters: Chapter[];
  refs: ReadonlyMap<string, Ref>;
  /** The image files it shows. Their address in the HTML is `image:` and their place in this list. */
  images: { path: string; line: number }[];
};

type Env = { refs: Refs; line: number };

const markdown = new MarkdownIt({ html: false, linkify: true });
markdown.inline.ruler.before("link", "ref", (state, silent) => {
  const match = REF.exec(state.src.slice(state.pos));
  if (match?.index !== 0) return false;
  if (!silent) {
    const env = state.env as Env;
    const id = env.refs.add(match[1]!, env.line);
    state.push("ref", "", 0).meta = env.refs.byId.get(id) ?? null;
  }
  state.pos += match[0].length;
  return true;
});
markdown.renderer.rules.ref = (tokens, index) =>
  refButton(tokens[index]!.meta as Ref);
// Inline text is parsed after the blocks, so hand each run its line for error messages.
markdown.core.ruler.at("inline", (state) => {
  for (const token of state.tokens) {
    if (token.type !== "inline") continue;
    (state.env as Env).line = (token.map?.[0] ?? 0) + 1;
    state.md.inline.parse(token.content, state.md, state.env, (token.children = []));
  }
});

markdown.renderer.rules.image = (tokens, index) => shotButton(`src="image:${(tokens[index]!.meta as { image: number } | null)?.image}"`, tokens[index]!.content);

export const escapeHtml = markdown.utils.escapeHtml;

/** An image that opens at full size when clicked. `attributes` says where the image is. */
export function shotButton(attributes: string, alt: string): string {
  return `<button type="button" class="shot" title="See it at full size"><img ${attributes} alt="${escapeHtml(alt)}"></button>`;
}

export function refButton(ref: Ref): string {
  return `<button type="button" class="ref" data-ref="${escapeHtml(ref.id)}">${escapeHtml(refLabel(ref))}</button>`;
}

/** Parses a rundown, or throws a RundownError listing every problem in it. */
export function parseRundown(source: string): Rundown {
  const problems: Problem[] = [];
  const refs = new Refs(problems);
  const env: Env = { refs, line: 1 };
  const images: Rundown["images"] = [];
  /** Takes note of an image and returns its number. */
  const image = (path: string, alt: string, line: number) => {
    if (/^(?:[a-z][\w+.-]+:|\/\/)/i.test(path))
      problems.push({ line, message: `the page can't load images from the web. Save ${path} next to the rundown and link the file` });
    if (alt.trim() === "") problems.push({ line, message: `say what ${path} shows: ![A description](${path})` });
    return images.push({ path, line }) - 1;
  };
  const tokens = markdown.parse(source.replaceAll("\r\n", "\n"), env);

  let title = "";
  if (tokens[0]?.type === "heading_open" && tokens[0].tag === "h1") {
    title = plainText(tokens[1]?.children ?? []);
    tokens.splice(0, 3);
  } else {
    problems.push({ line: 1, message: "start with a title: # What this PR changes" });
  }

  const chapters: (Chapter & { line: number })[] = [{ title: "", blocks: [], refs: [], line: 1 }];
  let { blocks } = chapters[0]!;
  let prose: typeof tokens = [];
  const flush = () => {
    if (prose.length > 0)
      blocks.push({ kind: "prose", html: markdown.renderer.render(prose, markdown.options, env) });
    prose = [];
  };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type === "heading_open" && token.tag === "h2" && token.level === 0) {
      flush();
      if (tokens[index + 1]!.children?.some((child) => child.type === "image"))
        problems.push({ line: (token.map?.[0] ?? 0) + 1, message: "put the image below the heading, not in it" });
      const title = markdown.renderer.renderInline(tokens[index + 1]!.children ?? [], markdown.options, env);
      chapters.push({ title, blocks: [], refs: [], line: (token.map?.[0] ?? 0) + 1 });
      blocks = chapters.at(-1)!.blocks;
      index += 2;
      continue;
    }
    for (const child of token.children ?? [])
      if (child.type === "image")
        child.meta = { image: image(decodeURI(String(child.attrGet("src"))), child.content, (token.map?.[0] ?? 0) + 1) };
    if (token.type !== "fence" || token.level > 0) {
      prose.push(token);
      continue;
    }
    flush();
    const line = (token.map?.[0] ?? 0) + 1;
    const info = token.info.trim();
    const body = token.content.replace(/\n$/, "");
    if (info === "mermaid" || info === "mermaid diff") {
      blocks.push({
        kind: "diagram",
        diagram: parseDiagram(body, info === "mermaid diff", line, refs, problems),
      });
    } else if (info === "services") {
      blocks.push({
        kind: "services",
        services: parseServices(body, line + 1, refs, problems),
      });
    } else if (info === "images") {
      const shots = body.split("\n").flatMap((text, index) => {
        if (text.trim() === "") return [];
        const match = /^([+-]?)\s*!\[([^\]]*)\]\(\s*<?([^<>]+?)>?\s*\)\s*$/.exec(text.trimStart());
        const at = line + 1 + index;
        if (match !== null) return [{ image: image(match[3]!, match[2]!, at), alt: match[2]!, sign: match[1] as "-" | "+" | "" }];
        problems.push({ line: at, message: "write one image per line: ![A description](file.png), with - in front for before or + for after" });
        return [];
      });
      blocks.push({ kind: "images", shots });
    } else if (/^(mermaid|services|images)\b/.test(info)) {
      problems.push({
        line,
        message: `\`\`\`${info} isn't a block. Use mermaid, mermaid diff, services or images`,
      });
    } else {
      blocks.push({ kind: "code", lang: info.split(/\s/)[0] ?? "", source: body });
    }
  }
  flush();

  if (problems.length > 0) throw new RundownError(problems);
  for (const { id, line } of refs.uses.toSorted((a, b) => a.line - b.line)) {
    const chapter = chapters.findLast((c) => c.line <= line)!;
    if (!chapter.refs.includes(id)) chapter.refs.push(id);
  }
  return {
    title,
    chapters: chapters
      .filter((c) => c.title !== "" || c.blocks.length > 0)
      .map(({ line: _, ...chapter }) => chapter),
    refs: refs.byId,
    images,
  };
}

function parseDiagram(
  body: string,
  diff: boolean,
  line: number,
  refs: Refs,
  problems: Problem[],
): Diagram {
  const links: Diagram["links"] = [];
  // The click lines turn blank, so Mermaid still counts the lines the way the author does.
  const kept = body.split("\n").map((text, index) => {
    const click = /^[+\- ]?\s*click\s+(\S+)(?:\s+-->\s+(\S+))?\s+(.*)$/.exec(text);
    if (click === null) return text;
    const at = line + 1 + index;
    const [, node, to, rest] = click;
    const link = REF.exec(rest!);
    if (link === null)
      problems.push({ line: at, message: "write click Box [[path/to/file.ts#name]] or click Box --> Other [[path/to/file.ts#name]]" });
    else links.push({ node: node!, ...(to !== undefined && { to }), ref: refs.add(link[1]!, at), line: at });
    return "";
  });
  return { source: kept.join("\n"), diff, links, line };
}

function plainText(tokens: { type: string; content: string; meta: unknown }[]): string {
  return tokens
    .map((t) => (t.type === "ref" ? refLabel(t.meta as Ref) : t.type === "softbreak" ? " " : t.content))
    .join("");
}
