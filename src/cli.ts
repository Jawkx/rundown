#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { folderFor, writeFolder } from "./folder.ts";
import { buildPage } from "./page.ts";
import { RundownError } from "./problems.ts";
import { GitError, openRepo } from "./repo.ts";

const HELP = `rundown: turn a pull request into one interactive web page

  rundown preview <file.md>   build the page and open it in your browser
  rundown check <file.md>     check every block and code link, and build nothing

  --repo <dir>      the repository the PR is in   (default: this folder)
  --base <ref>      what the PR merges into       (default: the origin's main branch)
  --head <ref>      the commit to describe        (default: HEAD)
  --pr <number>     the pull request's number     (names the folder pr-<number>)
  --out <dir>       the folder to write           (default: .rundown/pr-<number> in the repository,
                                                   or .rundown/<branch> without a number)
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
      pr: { type: "string" },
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
  if (values.pr !== undefined && !/^[1-9]\d*$/.test(values.pr)) {
    console.error("--pr takes a number, such as --pr 42");
    return 2;
  }
  const pr = values.pr === undefined ? undefined : Number(values.pr);

  const source = readFileSync(file);
  const repo = openRepo({
    dir: values.repo,
    ...(values.base === undefined ? {} : { base: values.base }),
    ...(values.head === undefined ? {} : { head: values.head }),
  });
  const page = await buildPage(source.toString(), repo, {
    dir: path.dirname(file),
    warn: ({ line, message }) => console.error(`${line > 0 ? `line ${line}: ` : ""}${message}`),
  });
  if (command === "check") {
    console.log(`${file} is valid at ${repo.head.slice(0, 7)}`);
    return 0;
  }
  const files = page.set("rundown.md", source);
  const dir = path.resolve(values.out ?? folderFor(file, repo, pr));
  writeFolder(dir, files, repo, pr);
  const out = path.join(dir, "index.html");
  const bytes = [...files.values()].reduce((sum, { length }) => sum + length, 0);
  console.log(`${out} (${Math.round(bytes / 1024)} KB in the folder)`);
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
