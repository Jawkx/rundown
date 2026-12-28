import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { pullRequest, writePage } from "./helpers.ts";

let browser: Browser | undefined;
before(async () => {
  browser = await chromium.launch({
    channel: "chrome",
    // A name for this computer that Chrome doesn't trust the way it trusts localhost.
    // Without the second one, a blank page can't frame a page from this computer.
    args: ["--host-resolver-rules=MAP rundown.test 127.0.0.1", "--disable-features=LocalNetworkAccessChecks"],
  }).catch(() => undefined);
});
after(() => browser?.close());

const RUNDOWN = `# T

It begins in [[a.ts#three]].

## Start

Start at [[a.ts#one]].

## Steps

\`\`\`services
service A
  state n = 0
service B "b" [[a.ts#two]]
step "First"
  A -> B: go [[a.ts#one]]
step "Second"
  B -> A: back [[a.ts#two]]
  A.n = 1
step "Third"
  A.n = 2 [[a.ts#three]]
\`\`\`

## Boxes

\`\`\`mermaid
flowchart LR
  X --> Y
  click Y [[a.ts#three]]
\`\`\`
`;

async function open(
  t: TestContext,
  width: number,
  source = RUNDOWN,
  before = "",
  after = "function one() {}\nfunction two() {}\nfunction three() {}\n",
) {
  if (browser === undefined) return t.skip("Chrome isn't installed");
  const pr = pullRequest(t, { "a.ts": before }, { "a.ts": after });
  const folder = `${pr.dir}/page`;
  const file = await writePage(folder, source, pr.open());
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  // Copying for real would overwrite what the person running the tests last copied.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void document.documentElement.setAttribute("data-copied", text) },
    });
  });
  t.after(() => page.close());
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`file://${file}`);
  return {
    pr,
    folder,
    file,
    page,
    errors,
    /** The cards that are open in the nth chapter. */
    opened: (chapter: number) =>
      page.locator(".chapter").nth(chapter).locator(".card:not(.folded) .title b").allInnerTexts(),
    box: () => page.locator(".box").first().innerText(),
  };
}

/**
 * Serves a folder with the headers and file types of T3 Code, read from its code. Returns the
 * page's address.
 */
async function serve(t: TestContext, folder: string): Promise<string> {
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".woff2": "font/woff2" };
  const server = createServer((request, response) => {
    // Chrome asks for this by itself.
    if (request.url === "/favicon.ico") return void response.writeHead(204).end();
    const name = decodeURIComponent(request.url!.slice("/token/".length));
    const type = types[path.extname(name)];
    if (type === undefined || name.split("/").some((part) => part.startsWith(".")) || !existsSync(`${folder}/${name}`)) return void response.writeHead(404).end();
    response.writeHead(200, {
      "Content-Type": type, "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*",
      ...(type.startsWith("text/html") && { "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads" }),
    }).end(readFileSync(`${folder}/${name}`));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => (server.closeAllConnections(), server.close()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/token/index.html`;
}

test("stepping moves the state and opens that step's code", async (t) => {
  const view = await open(t, 1400);
  if (view === undefined) return;
  const { page } = view;
  assert.deepEqual(await view.opened(1), ["one"]);
  await page.click(".next");
  assert.match(await view.box(), /0\s+1/);
  assert.deepEqual(await view.opened(1), ["two"]);
  await page.keyboard.press("ArrowRight");
  assert.match(await view.box(), /1\s+2/);
  assert.deepEqual(await view.opened(1), ["three"]);
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator(".count").innerText(), "3 of 3");
  await page.locator(".step").first().click();
  assert.doesNotMatch(await view.box(), /[12]/);
  assert.deepEqual(view.errors, []);
});

for (const width of [1400, 390])
  test(`a diagram box opens its code in the same chapter at ${width}px`, async (t) => {
    const view = await open(t, width);
    if (view === undefined) return;
    const { page } = view;
    const card = page.locator(".chapter").nth(2).locator(".card");
    await card.locator(".toggle").click();
    assert.deepEqual(await view.opened(2), []);
    await page.click('.diagram [data-id="Y"]');
    assert.deepEqual(await view.opened(2), ["three"]);
    assert.equal(await card.evaluate((c) => {
      const { top, bottom } = c.getBoundingClientRect();
      return document.activeElement === c && top >= 48 && bottom <= innerHeight;
    }), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(view.errors, []);
  });

test("reviewed code folds everywhere it appears, and stays reviewed after a reload", async (t) => {
  const view = await open(t, 1400);
  if (view === undefined) return;
  const { page } = view;
  const progress = page.locator(".progress");
  assert.equal(await progress.innerText(), "0 of 3 reviewed");
  await page.locator(".chapter").nth(0).getByLabel("Reviewed").check();
  assert.equal(await progress.innerText(), "1 of 3 reviewed");
  assert.deepEqual(await view.opened(0), []);
  await page.reload();
  assert.equal(await progress.innerText(), "1 of 3 reviewed");
  assert.equal(await page.locator('.chapter >> nth=1 >> [data-card="a.ts#one"]').getByLabel("Reviewed").isChecked(), true);
  await page.locator(".chapter").nth(0).getByLabel("Reviewed").uncheck();
  assert.equal(await progress.innerText(), "0 of 3 reviewed");
  assert.deepEqual(await view.opened(0), ["one"]);
});

test("unchanged lines unfold and stay unfolded when the layout changes", async (t) => {
  if (browser === undefined) return t.skip("Chrome isn't installed");
  const body = (end: string) => `function a() {\n${Array.from({ length: 30 }, (_, i) => `  line${i}();`).join("\n")}\n  ${end}();\n}\n`;
  const pr = pullRequest(t, { "a.ts": body("old") }, { "a.ts": body("new") });
  const file = await writePage(`${pr.dir}/page`, "# T\n\n[[a.ts#a]]\n", pr.open());
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  t.after(() => page.close());
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`file://${file}`);
  const visible = () => page.locator("[data-line]:visible").count();
  const layout = page.getByLabel("Side by side");
  assert.equal(await visible(), 7);
  await layout.check();
  assert.equal(await page.locator("[data-code]").count(), 2);
  assert.equal(await visible(), 12);
  await page.reload();
  assert.equal(await layout.isChecked(), true);
  await page.getByRole("button", { name: "Show 27 unchanged lines" }).click();
  assert.equal(await visible(), 66);
  await layout.uncheck();
  assert.equal(await page.locator("[data-code]").count(), 1);
  assert.equal(await visible(), 34);
  await layout.check();
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForFunction(() => document.querySelector(".diff")!.shadowRoot!.querySelectorAll("[data-code]").length === 1);
  assert.deepEqual(errors, []);
});

test("a link in the overview goes to its code in a chapter, and Back returns", async (t) => {
  const view = await open(t, 1400);
  if (view === undefined) return;
  const { page } = view;
  await page.setViewportSize({ width: 1400, height: 400 });
  await page.click(".overview .ref");
  assert.deepEqual(await view.opened(1), ["one", "three"]);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.card), "a.ts#three");
  assert.equal(await page.evaluate(() => scrollY > 0), true);
  await page.goBack();
  await page.waitForFunction(() => scrollY === 0);
  await page.click(".contents a >> nth=2");
  assert.match(page.url(), /#chapter-3$/);
  assert.deepEqual(view.errors, []);
});

test("an arrow in a diagram opens its code", async (t) => {
  const view = await open(t, 1400, "# T\n\n```mermaid\nflowchart TD\n  X --> Y\n  click X --> Y [[a.ts#two]]\n```\n");
  if (view === undefined) return;
  const { page } = view;
  await page.locator(".card .toggle").first().click();
  const arrow = (await page.locator(".pele-edge").boundingBox())!;
  // Beside the line, not on it.
  await page.mouse.click(arrow.x + arrow.width / 2 + 5, arrow.y + arrow.height / 3);
  assert.equal(await page.locator(".card:not(.folded) .title b").innerText(), "two");
});

const OLD = "function a() {\n  keep();\n  old();\n  same();\n}\n";
const NEW = "function a() {\n  keep();\n  new1();\n  new2();\n  same();\n}\n";
const ONE = "# Title\n\n[[a.ts#a]]\n";

test("comments on several lines, and copies every comment as one message", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page, pr } = view;
  const number = (row: number) => page.locator("[data-column-number]").nth(row);
  const center = async (row: number) => {
    const { x, y, width, height } = (await number(row).boundingBox())!;
    return [x + width / 2, y + height / 2] as const;
  };

  // Rows: 1, 2, old 3, new 3, new 4, 5, 6. Drag from the removed line to the second added one.
  await page.mouse.move(...(await center(2)));
  await page.mouse.down();
  await page.mouse.move(...(await center(4)), { steps: 3 });
  await page.mouse.up();
  assert.equal(await page.locator(".composer .where").innerText(), "Lines 3-4");
  await page.keyboard.type("Why two calls?");
  await page.keyboard.press("ControlOrMeta+Enter");
  assert.equal(await page.locator(".composer").count(), 0);

  // One removed line on its own, then the whole function.
  await number(2).click();
  assert.equal(await page.locator(".composer .where").innerText(), "Old line 3");
  await page.keyboard.type("Keep this");
  await page.click(".composer .main");
  await page.click(".talk");
  await page.keyboard.type("Rename it");
  await page.click(".composer .main");

  await page.reload();
  assert.equal(await page.locator(".bar .comments").innerText(), "Comments 3");
  await page.click(".bar .comments");
  assert.match(await page.locator("#comments .local").innerText(), /saved in this browser/);
  await page.getByRole("button", { name: "Copy for an agent" }).click();
  const commit = pr.git("rev-parse", "HEAD").toString().slice(0, 7);
  const repo = pr.dir.split("/").at(-1);
  assert.equal(
    await page.locator("html").getAttribute("data-copied"),
    `Address these review comments on "Title" in ${repo}. Line numbers are from commit ${commit}. "Old" means the code and line numbers from before the PR.

## 1. a.ts, lines 3-4

\`\`\`diff
-  old();
+  new1();
+  new2();
\`\`\`

Why two calls?

## 2. a.ts, old line 3

\`\`\`diff
-  old();
\`\`\`

Keep this

## 3. a.ts, a

Rename it
`,
  );
  assert.deepEqual(view.errors, []);
});

test("edits and deletes comments, and one more click stretches the lines", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page } = view;
  const number = (row: number) => page.locator("[data-column-number]").nth(row);
  await number(0).click();
  await page.keyboard.type("Hi");
  await number(1).click();
  assert.equal(await page.locator(".composer .where").innerText(), "Lines 1-2");
  await page.keyboard.type(" there");
  await page.click(".composer .main");
  assert.equal(await page.locator(".comment .text").innerText(), "Hi there");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.click(".composer .main");
  assert.deepEqual(await page.locator(".comment .text").allInnerTexts(), ["Hi there!"]);
  await number(0).click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".composer").count(), 0);
  await page.locator(".comment").getByRole("button", { name: "Delete" }).click();
  assert.equal(await page.locator(".thread, [data-gap]").count(), 0);
  assert.equal(await page.locator(".bar .comments").innerText(), "Comments");
});

test("comments and deletes them all inside a frame that blocks forms and dialogs", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page, folder } = view;
  await page.goto("about:blank");
  await page.setContent(`<iframe sandbox="allow-scripts" src="${await serve(t, folder)}" style="width: 1300px; height: 800px"></iframe>`);
  const frame = page.frameLocator("iframe");
  for (const row of [0, 1]) {
    await frame.locator("[data-column-number]").nth(row).click();
    await page.keyboard.type("Hi");
    await frame.locator(".composer .main").click();
  }
  await frame.locator(".bar .comments").click();
  await frame.getByRole("button", { name: "Delete all" }).click();
  assert.equal(await frame.locator(".sure p").innerText(), "Delete all 2 comments?");
  await frame.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await frame.locator("#comments li").count(), 2);
  await frame.getByRole("button", { name: "Delete all" }).click();
  await frame.locator(".sure .main").click();
  assert.equal(await frame.locator("#comments li, .thread").count(), 0);
  assert.equal(await frame.locator(".bar .comments").innerText(), "Comments");
  assert.equal(await frame.locator("#comments .actions:visible").count(), 0);
});

// T3 Code serves linked pages like this, and its address is often plain http on the local network.
test("comments on an insecure page that can't store anything, and says they won't last", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  // A page of its own, because open() stands in for the clipboard this one doesn't have.
  const page = await browser!.newPage({ viewport: { width: 1400, height: 900 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // Records what would be copied, and leaves the real clipboard alone.
    document.execCommand = (command) => {
      document.documentElement.setAttribute("data-copied", `${command}: ${getSelection()}`);
      return true;
    };
  });
  await page.goto((await serve(t, view.folder)).replace("127.0.0.1", "rundown.test"));
  assert.equal(await page.evaluate(() => isSecureContext), false);

  for (const row of [0, 1]) {
    await page.locator("[data-column-number]").nth(row).click();
    await page.keyboard.type(`On row ${row}`);
    await page.click(".composer .main");
  }
  assert.deepEqual(await page.locator(".comment .text").allInnerTexts(), ["On row 0", "On row 1"]);
  await page.click(".bar .comments");
  assert.match(await page.locator("#comments .local").innerText(), /can't save them/);
  assert.equal(await page.locator(".progress").innerText(), "0 of 1 reviewed");
  await page.getByRole("button", { name: "Copy for an agent" }).click();
  await page.getByRole("button", { name: "Copied" }).waitFor();
  assert.match((await page.locator("html").getAttribute("data-copied"))!, /^copy: Address these[^]*On row 0[^]*On row 1/);
  await page.keyboard.press("Escape");
  await page.locator(".card input").check();
  assert.equal(await page.locator(".progress").innerText(), "1 of 1 reviewed, not saved");
  assert.deepEqual(errors, []);
});

for (const place of ["disk", "T3 Code"])
  test(`a folder opened from ${place} loads its own files and nothing else`, async (t) => {
    const view = await open(t, 1400, ONE, OLD, NEW);
    if (view === undefined) return;
    const { page, pr, folder } = view;
    mkdirSync(`${pr.dir}/images`);
    writeFileSync(`${pr.dir}/images/tall one.png`, await page.screenshot({ clip: { x: 0, y: 0, width: 600, height: 900 } }));
    const source = `# T\n\nSee [[a.ts]].\n\n${"![Tall](<images/tall one.png>)\n\n".repeat(4)}## End\n\n[[a.ts]]\n`;
    const file = await writePage(folder, source, pr.open(), { dir: pr.dir });
    const address = place === "T3 Code" ? await serve(t, folder) : `file://${file}`;
    const asked: string[] = [];
    page.on("request", (request) => asked.push(decodeURIComponent(request.url())));
    await page.goto(address);
    // Before the pictures below have loaded, the link still lands on its code.
    await page.click(".overview .ref");
    const card = (await page.locator(".chapter .card").boundingBox())!;
    assert.ok(card.y >= 0 && card.y < 900, `the card is at ${card.y}`);
    await page.locator(".overview .shot").last().scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.images].every((image) => image.naturalWidth === 600));
    assert.deepEqual(
      await page.evaluate(async () => (await document.fonts.ready, [...document.fonts].map((f) => `${f.family.replaceAll('"', "")} ${f.status}`))),
      ["Geist loaded", "Geist Mono loaded"],
    );
    assert.equal(await page.locator(".progress").innerText(), "0 of 1 reviewed");
    assert.deepEqual([...new Set(asked)].map((url) => url.replace(address.replace("index.html", ""), "")).toSorted(), [
      "assets/geist-mono.woff2", "assets/geist.woff2", "assets/rundown.css", "assets/rundown.js", "images/tall one.png", "index.html",
    ]);
    await page.locator("[data-column-number]").first().click();
    await page.keyboard.type("Hi");
    await page.click(".composer .main");
    assert.equal(await page.locator(".comment .text").innerText(), "Hi");
    await page.locator(".shot").first().click();
    assert.equal((await page.locator("dialog img").boundingBox())!.width, 600);
    assert.deepEqual(view.errors, []);
  });

test("images open at full size, and a changed one takes comments", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page, pr, folder } = view;
  const svg = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="50"><path fill="red" d="M0 0h9v9H0z"/></svg>`;
  mkdirSync(`${pr.dir}/images`);
  writeFileSync(`${pr.dir}/images/wide.svg`, svg(1300));
  // Not text, so the card has no code.
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 30, height: 20 } });
  writeFileSync(`${pr.dir}/icon.png`, png);
  pr.git("add", "icon.png");
  pr.git("commit", "-qm", "y");
  await writePage(folder, "# T\n\n## One\n\n![A wide image](images/wide.svg)\n\n[[icon.png]]\n", pr.open(), { dir: pr.dir });
  await page.reload();
  const shown = page.locator(".story .shot img");
  assert.ok((await shown.boundingBox())!.width < 700);
  await shown.click();
  assert.equal((await page.locator("dialog img").boundingBox())!.width, 1300);
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(await page.locator('.card[data-card="icon.png"] img').evaluate((i: HTMLImageElement) => i.naturalWidth), 30);
  await page.locator('.card[data-card="icon.png"] .talk').click();
  await page.keyboard.type("Too small");
  await page.click(".composer .main");
  assert.equal(await page.locator('.card[data-card="icon.png"] .comment .text').innerText(), "Too small");
  assert.deepEqual(view.errors, []);
});

test("selecting code offers to comment on those lines", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page } = view;
  const line = async (row: number) => (await page.locator("[data-line]").nth(row).boundingBox())!;
  const [from, to] = [await line(0), await line(1)];
  await page.mouse.click(from.x + 60, from.y + 8);
  assert.equal(await page.locator(".offer").count(), 0);
  await page.mouse.move(from.x + 40, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + 80, to.y + 8, { steps: 3 });
  await page.mouse.up();
  await page.click(".offer");
  assert.equal(await page.locator(".composer .where").innerText(), "Lines 1-2");
});

test("a comment sits under its line in both layouts, with the two sides still lined up", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page } = view;
  await page.locator("[data-column-number]").nth(3).click();
  await page.keyboard.type("Under the first new line");
  await page.click(".composer .main");
  const top = (selector: string) => page.locator(selector).last().evaluate((el) => el.getBoundingClientRect().top);
  const under = async (scope: string) => {
    const at = await top(".comment");
    assert.ok(at > (await top(`${scope} [data-line="3"][data-line-type="change-addition"]`)));
    assert.ok(at < (await top(`${scope} [data-line="4"][data-line-type="change-addition"]`)));
  };
  await under("[data-unified]");
  await page.getByLabel("Side by side").check();
  await under("[data-additions]");
  // same() is line 4 on the left and line 5 on the right.
  assert.equal(await top('[data-deletions] [data-line="4"]'), await top('[data-additions] [data-line="5"]'));
  assert.equal(await top('[data-deletions] [data-column-number="4"]'), await top('[data-additions] [data-column-number="5"]'));
  assert.deepEqual(view.errors, []);
});

test("a comment outlives the code it was about", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page, pr, folder } = view;
  for (const row of [1, 3]) {
    await page.locator("[data-column-number]").nth(row).click();
    await page.keyboard.type(`On row ${row}`);
    await page.click(".composer .main");
  }
  writeFileSync(`${pr.dir}/a.ts`, NEW.replace("new1", "renamed"));
  pr.git("commit", "-qam", "y");
  await writePage(folder, ONE, pr.open());
  await page.reload();
  assert.deepEqual(await page.locator(".comment .text").allInnerTexts(), ["On row 1"]);
  await page.click(".bar .comments");
  assert.equal(await page.locator("#comments li").count(), 2);
  assert.match(await page.locator("#comments li").nth(1).innerText(), /On row 3\s+This code has changed since/);
  await page.getByRole("button", { name: "Copy for an agent" }).click();
  assert.match((await page.locator("html").getAttribute("data-copied"))!, /a\.ts, line 3 \(at commit \w{7}\)\s+```diff\n\+  new1\(\);/);
});

test("a comment can't become markup", async (t) => {
  const view = await open(t, 1400, ONE, OLD, NEW);
  if (view === undefined) return;
  const { page } = view;
  await page.locator("[data-column-number]").first().click();
  await page.keyboard.type("<img src=x onerror=alert(1)>");
  await page.click(".composer .main");
  await page.click(".bar .comments");
  assert.equal(await page.locator("img").count(), 0);
  assert.equal(await page.locator(".comment .text").innerText(), "<img src=x onerror=alert(1)>");
});

test("the comment form fits a phone, even over long lines of code", async (t) => {
  const long = `function a() { return "${"x".repeat(300)}"; }\n`;
  const view = await open(t, 390, ONE, "1\n", long);
  if (view === undefined) return;
  const { page } = view;
  await page.locator("[data-column-number]").last().click();
  const form = (await page.locator(".composer").boundingBox())!;
  assert.ok(form.x >= 0 && form.x + form.width <= 390, JSON.stringify(form));
});
