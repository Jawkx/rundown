# Working on Rundown

`npm run check` runs the type checker and the tests. The tests in `viewer.test.ts` use Chrome and are skipped without it.

```text
src/parse.ts      rundown.md → blocks, reporting every problem with its line
src/services.ts   the services block
src/repo.ts       the only file that runs git
src/excerpt.ts    a code link → a card with that code
src/diff.ts       lines up one file before and after, and draws parts of it with @pierre/diffs
src/images.ts     puts image files in the page, and limits how much they add
src/find-symbol.ts  finds a declaration by name, going by keywords and indentation
src/diagram.ts    Mermaid → SVG with Pele, and before/after
src/stage.ts      lays out the step-through diagram
src/page.ts       puts it all in one HTML file
viewer/           the script and styles inside that file: steps, code cards, reviewed marks, comments, images
```

`@pierre/diffs` runs while the page is built, never in the page. The page holds each diff twice, stacked and side by side. Its version is pinned because `src/diff.ts` uses its renderer directly and `viewer/diff.ts` knows its markup. Pele is pinned because `src/diagram.ts` edits the SVG it draws.

The build reads code from Git at the PR's commit, so uncommitted edits never show up in a page.
