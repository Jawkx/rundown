import type { Problem } from "./problems.ts";

/** An image this big is worth shrinking before it goes in the page. */
export const HEAVY = 1024 * 1024;
const PAGE_WARN = 5 * HEAVY;
const PAGE_LIMIT = 20 * HEAVY;

/** The images in one page. The page is a single file, so each one is written into it. */
export class Images {
  #total = 0;
  readonly #warn: (problem: Problem) => void;

  constructor(warn: (problem: Problem) => void) {
    this.#warn = warn;
  }

  /** An address that holds the image itself, or undefined when a browser can't show these bytes. */
  embed(bytes: Buffer, name: string, line: number): string | undefined {
    const type = typeOf(bytes);
    if (type === undefined) return undefined;
    this.#total += bytes.length;
    if (bytes.length > HEAVY) this.#warn({ line, message: `${name} is ${megabytes(bytes.length)}. Shrink it to keep the page quick to open` });
    return `data:${type};base64,${bytes.toString("base64")}`;
  }

  /** Whether an image nobody asked for can be added without making the page heavy. */
  spare(bytes: Buffer): boolean {
    return bytes.length <= HEAVY && this.#total + bytes.length <= PAGE_WARN;
  }

  /** What's wrong with the size of all the images together. */
  check(): Problem | undefined {
    if (this.#total > PAGE_LIMIT)
      return { line: 0, message: `the images add up to ${megabytes(this.#total)}, and a page can hold ${megabytes(PAGE_LIMIT)}. Shrink some or leave some out` };
    if (this.#total > PAGE_WARN) this.#warn({ line: 0, message: `the images add up to ${megabytes(this.#total)}, so the page will be slow to open` });
    return undefined;
  }
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function isImage(bytes: Buffer): boolean {
  return typeOf(bytes) !== undefined;
}

/** Goes by the content, because a wrong file ending would show up as a broken image. */
function typeOf(bytes: Buffer): string | undefined {
  const at = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (at(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (at(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (/^GIF8[79]a$/.test(at(0, 6))) return "image/gif";
  if (at(0, 4) === "RIFF" && at(8, 12) === "WEBP") return "image/webp";
  if (/^ftypavi[fs]$/.test(at(4, 12))) return "image/avif";
  const svg = /^\ufeff?\s*(?:(?:<\?[^>]*>|<!--[\s\S]*?-->|<!doctype[^>]*>)\s*)*<svg\b([^>]*)>/i.exec(bytes.toString("utf8", 0, 65536));
  // Browsers only draw an SVG image that names its namespace.
  return svg?.[1]!.includes("http://www.w3.org/2000/svg") ? "image/svg+xml" : undefined;
}
