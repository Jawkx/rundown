# Working on Rundown

`npm run check` runs the type checker and the tests. The tests in `viewer.test.ts` use Chrome and are skipped without it.

```text
src/parse.ts      rundown.md → blocks, reporting every problem with its line
src/services.ts   the services block
src/repo.ts       the only file that runs git
src/excerpt.ts    a code link → a card with that code
src/diff.ts       lines up one file before and after, and draws parts of it with @pierre/diffs
src/images.ts     checks image files, and names them in the folder
src/find-symbol.ts  finds a declaration by name, going by keywords and indentation
src/diagram.ts    Mermaid → SVG with Pele, and before/after
src/stage.ts      lays out the step-through diagram
src/page.ts       puts the page together, as a set of files
src/folder.ts     decides where a rundown's folder goes, and writes it with its rundown.json
viewer/           the page's script and styles: steps, code cards, reviewed marks, comments, images
```

`@pierre/diffs` runs while the page is built, never in the page. The page holds each diff twice, stacked and side by side. Its version is pinned because `src/diff.ts` uses its renderer directly and `viewer/diff.ts` knows its markup. Pele is pinned because `src/diagram.ts` edits the SVG it draws.

`index.html` holds all of the page's text, diagrams and code, because a browser won't let a page opened from disk read files like `rundown.json`. For the same reason the script is a plain one, not a module. When the layout of the folder changes in a way that would break a tool reading it, raise `FORMAT` in `src/folder.ts`.

The build reads code from Git at the PR's commit, so uncommitted edits never show up in a page.
