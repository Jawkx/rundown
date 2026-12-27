# Rundown

Turns a pull request into one HTML page that explains it: a before/after diagram, a request you can step through, and the code behind each part. The page is a single file that loads nothing from the network.

An agent writes a short `rundown.md`. The build reads the code from Git at the PR's commit, so nobody copies code by hand and uncommitted edits never show up.

## Run it

Needs Node 22.18 or newer, and Git.

```sh
npm install
node src/cli.ts preview rundown.md --repo ../my-app
```

`check` finds every broken block and code link without writing a page. Run the CLI with `--help` for the other options.

## Write one

Start with a `#` title that says what the PR changes. Everything before the first `##` is the overview: what changes and why, usually with one diagram. It shows no code. The page adds a list of the chapters under it, and links in the overview jump down to the code.

Each `##` heading then starts a chapter: its text goes on the left, and the code it links to goes beside it. So link the code that matters to a point in that point's own chapter. Changed files that no link reaches still show up at the end of the page, and `check` names them.

The rest is Markdown, plus the following.

**Code links.** They work in text, in diagrams and in steps.

| Write | To show |
|---|---|
| `[[src/a.ts#login]]` | A function, type or table by name. Use `Store.save` for a method |
| `[[src/a.ts#L10-L20]]` | Those lines. Prefer names, because line numbers move |
| `[[src/a.ts]]` | What the PR changed in a file |
| `[[before:src/a.ts#login]]` | The code as it was before the PR |

**Before and after.** Start each line with `-` for before, `+` for after, or a space for both. Flowcharts only. `flowchart TD` reads best past four boxes in a row.

````md
```mermaid diff
 flowchart TD
   Client --> API
-  API --> Cache
+  API --> Postgres
   click Postgres [[src/sessions.ts#create]]
```
````

`click Postgres [[…]]` makes a box open its code, and `click API --> Postgres [[…]]` does the same for an arrow. `check` warns when a changed box or arrow leads to no code, or to code the PR didn't change. When a box gets a new name, put its `-` line above its `+` line.

Plain `mermaid` works too, for a diagram that isn't a comparison.

**Step by step.** Declare the services and the state each one holds, then what happens.

````md
```services
start "Alice logs in"
service API "HTTP server" [[src/api.ts]]
service Postgres
  > A line starting with > explains the service or step above it.
  state sessions = 0 rows

step "The API saves the session"
  API -> Postgres: INSERT session [[src/sessions.ts#create]]
  Postgres.sessions = 1 row
```
````

See [examples/share-refusals.md](examples/share-refusals.md) for a full one.

## Comment on one

In the page, click or drag over line numbers to comment on those lines, or select some code and press Comment. The speech bubble on a card comments on all of it. **Comments** in the top bar lists them, and "Copy for an agent" copies all of them as one message, with the file, the line numbers and the code.

Comments stay in the reader's own browser. When the page is rebuilt at the same address, they stay on their lines. If those lines changed, the comment moves to the list with a note.

## Work on it

`npm run check` runs the type checker and the tests. The tests in `viewer.test.ts` use Chrome and are skipped without it.

```text
src/parse.ts      rundown.md → blocks, reporting every problem with its line
src/services.ts   the services block
src/repo.ts       the only file that runs git
src/excerpt.ts    a code link → a card with that code
src/diff.ts       lines up one file before and after, and draws parts of it with @pierre/diffs
src/find-symbol.ts  finds a declaration by name, going by keywords and indentation
src/diagram.ts    Mermaid → SVG with Pele, and before/after
src/stage.ts      lays out the step-through diagram
src/page.ts       puts it all in one HTML file
viewer/           the script and styles inside that file: steps, code cards, reviewed marks, comments
```

`@pierre/diffs` runs while the page is built, never in the page. The page holds each diff twice, stacked and side by side. Its version is pinned because `src/diff.ts` uses its renderer directly and `viewer/diff.ts` knows its markup. Pele is pinned because `src/diagram.ts` edits the SVG it draws.

Not built yet: finding or creating the PR with `gh`, uploading to Cloudflare, `rundown update`, the out-of-date warning, the agent skill, comments shared between people, and images.
