#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildPage } from "./page.ts";
import { RundownError } from "./problems.ts";
import { GitError, openRepo } from "./repo.ts";

const HELP = `rundown: turn a pull request into one interactive HTML page

  rundown preview <file.md>   build the page and open it in your browser
  rundown check <file.md>     check every block and code link, and build nothing

  --repo <dir>      the repository the PR is in   (default: this folder)
  --base <ref>      what the PR merges into       (default: the origin's main branch)
  --head <ref>      the commit to describe        (default: HEAD)
  --out <file>      where to write the page       (default: <file>.rundown.html)
  --no-open         don't open the browser
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      repo: { type: "string", default: "." },
      base: { type: "string" },
      head: { type: "string" },
      out: { type: "string" },
      open: { type: "boolean", default: true },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, file, ...extra] = positionals;
  if (values.help || command === undefined) {
    process.stdout.write(HELP);
    return 0;
  }
  if ((command !== "preview" && command !== "check") || file === undefined || extra.length > 0) {
    process.stderr.write(HELP);
    return 2;
  }

  const source = readFileSync(file, "utf8");
  const repo = openRepo({
    dir: values.repo,
    ...(values.base === undefined ? {} : { base: values.base }),
    ...(values.head === undefined ? {} : { head: values.head }),
  });
  const html = await buildPage(source, repo, {
    dir: path.dirname(file),
    warn: ({ line, message }) => console.error(`${line > 0 ? `line ${line}: ` : ""}${message}`),
  });
  if (command === "check") {
    console.log(`${file} is valid at ${repo.head.slice(0, 7)}`);
    return 0;
  }
  const out = path.resolve(values.out ?? `${file.replace(/\.md$/, "")}.rundown.html`);
  writeFileSync(out, html);
  console.log(`${out} (${Math.round(Buffer.byteLength(html) / 1024)} KB)`);
  if (values.open) openInBrowser(out);
  return 0;
}

function openInBrowser(file: string) {
  const [command, ...args] =
    process.platform === "darwin"
      ? ["open", file]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", file]
        : ["xdg-open", file];
  // The page is already written, so a machine without a browser isn't a failure.
  spawn(command!, args, { stdio: "ignore", detached: true })
    .on("error", () => console.error("Couldn't open a browser. Open the file yourself."))
    .unref();
}

try {
  process.exitCode = await main();
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code ?? "";
  const expected =
    error instanceof RundownError || error instanceof GitError ||
    code === "ENOENT" || code.startsWith("ERR_PARSE_ARGS");
  if (!expected) throw error;
  console.error((error as Error).message);
  process.exitCode = 1;
}
