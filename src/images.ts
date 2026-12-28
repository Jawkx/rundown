import path from "node:path";
import type { Problem } from "./problems.ts";

/** An image this big is worth shrinking before it goes in the page. */
export const HEAVY = 1024 * 1024;
/** Images nobody asked for stop being added once a page has this much. */
const PLENTY = 5 * HEAVY;
/** The tallest an image from the PR's own files is shown in its card, in pixels. */
const CARD_HEIGHT = 420;

const TYPES: Record<string, string[]> = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "image/avif": [".avif"],
  "image/svg+xml": [".svg"],
};

/** The images in one page. `files` holds each one under its path in the rundown's folder. */
export class Images {
  readonly files = new Map<string, Buffer>();
  readonly #warn: (problem: Problem) => void;
  #total = 0;

  constructor(warn: (problem: Problem) => void) {
    this.#warn = warn;
  }

  /** An image the author put beside the rundown: its `<img>` attributes, or what's wrong with it. */
  authored(bytes: Buffer, name: string, line: number): { attributes: string } | { problem: string } {
    const type = typeOf(bytes);
    if (type === undefined) return { problem: `${name} isn't an image a browser can show. Use PNG, JPEG, GIF, WebP, AVIF or SVG` };
    const file = path.posix.normalize(name);
    if (!file.startsWith("images/"))
      return { problem: `move ${name} into a folder named images, next to the rundown, and link it as images/${path.posix.basename(name)}` };
    // Web servers go by the file's ending, and some refuse to guess when it's wrong.
    if (!TYPES[type]!.includes(path.posix.extname(file).toLowerCase()))
      return { problem: `${name} holds ${type.slice("image/".length).replace("+xml", "").toUpperCase()}, so its name has to end in ${TYPES[type]![0]}` };
    if (bytes.length > HEAVY) this.#warn({ line, message: `${name} is ${megabytes(bytes.length)}. Shrink it to keep the page quick to open` });
    return { attributes: this.#place(bytes, type, file) };
  }

  /** An image file from the PR, as it was on one side. Returns its `<img>` attributes. */
  fromRepo(bytes: Buffer, name: string, side: "before" | "after", line: number): string | undefined {
    const type = typeOf(bytes);
    if (type === undefined) return undefined;
    if (bytes.length > HEAVY) this.#warn({ line, message: `${name} is ${megabytes(bytes.length)}, which makes the page slower to open` });
    // Servers often refuse paths like .github/logo.png.
    const plain = name.split("/").map((part) => part.replace(/^\.+/, "_")).join("/");
    const ending = TYPES[type]!.includes(path.posix.extname(plain).toLowerCase()) ? "" : TYPES[type]![0]!;
    return this.#place(bytes, type, `assets/${side}/${plain}${ending}`, CARD_HEIGHT);
  }

  /** Whether an image nobody asked for can be added without making the page heavy. */
  spare(bytes: Buffer): boolean {
    return bytes.length <= HEAVY && this.#total + bytes.length <= PLENTY;
  }

  #place(bytes: Buffer, type: string, file: string, tallest = Infinity): string {
    const size = sizeOf(bytes, type);
    // With its size known, an image holds its place on the page until it loads.
    const scale = size === undefined ? 1 : Math.min(1, tallest / size.height);
    const room = size === undefined ? "" : ` width="${Math.round(size.width * scale)}" height="${Math.round(size.height * scale)}"`;
    let free = file;
    // Two names can meet once they're made plain, or on a disk that ignores upper case.
    for (let n = 2; !(this.#at(free)?.equals(bytes) ?? true); n++) free = file.replace(/(\.\w+)$/, `-${n}$1`);
    if (this.#at(free) === undefined) this.#total += bytes.length;
    this.files.set(free, bytes);
    const url = free.split("/").map(encodeURIComponent).join("/");
    return `src="${url}"${room}${size === undefined ? "" : ` loading="lazy"`}`;
  }

  #at(file: string): Buffer | undefined {
    for (const [name, bytes] of this.files) if (name.toLowerCase() === file.toLowerCase()) return bytes;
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

/** The size of the formats screenshots come in. The browser works out the others once they load. */
function sizeOf(bytes: Buffer, type: string): { width: number; height: number } | undefined {
  if (type === "image/png" && bytes.length >= 24) return known(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  if (type === "image/gif" && bytes.length >= 10) return known(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
  if (type !== "image/jpeg") return undefined;
  // A JPEG is a list of parts. The one that starts the picture holds the size.
  for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const kind = bytes[at + 1]!;
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind))
      return known(bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
  }
  return undefined;
}

function known(width: number, height: number) {
  return width > 0 && height > 0 ? { width, height } : undefined;
}
