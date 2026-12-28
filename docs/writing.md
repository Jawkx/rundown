# Writing a rundown

A rundown is a Markdown file. You or your coding agent write it, and `preview` turns it into the page. `check` finds every broken block and code link without writing a page. Run both from the Rundown folder:

```sh
node src/cli.ts check rundown.md --repo ../my-app
node src/cli.ts preview rundown.md --repo ../my-app
```

`--help` lists the other options, such as which commits to compare.

## What you get

`preview` writes a folder. Its layout and file names never change:

```text
.rundown/pr-42/
├── index.html     the page
├── rundown.md     a copy of your Markdown file
├── rundown.json   the format version, the PR, its commits, and a hash of every file
├── assets/        what Rundown adds: styles, script, fonts, and image files from the PR
└── images/        your screenshots
```

It goes in the project you pass with `--repo`, and Git ignores it. With `--pr 42` it's named `pr-42`, and without a number it's named after the branch. Use `--out` to put it somewhere else.

To change a page later, edit the `rundown.md` in its folder and run `preview` on that file with the same `--repo`, `--base` and `--head`. It's rebuilt in place. If you build from another file instead, Rundown stops before it replaces a `rundown.md` or an image that someone edited in the folder. Git ignores the folder, so deleting it also deletes those edits.

## Structure

Start with a `#` title that says what the PR changes. Everything before the first `##` is the overview: what changes and why, usually with one diagram. It shows no code. The page adds a list of the chapters under it, and links in the overview jump down to the code.

Each `##` heading then starts a chapter: its text goes on the left, and the code it links to goes beside it. So link the code that matters to a point in that point's own chapter. Changes that no link reaches still show up at the end of the page, and `check` names the files nothing links to.

The rest is Markdown, plus the following.

## Code links

They work in text, in diagrams and in steps.

| Write | To show |
|---|---|
| `[[src/a.ts#login]]` | A function, type or table by name. Use `Store.save` for a method |
| `[[src/a.ts#L10-L20]]` | Those lines. Prefer names, because line numbers move |
| `[[src/a.ts]]` | What the PR changed in a file |
| `[[before:src/a.ts#login]]` | The code as it was before the PR |

Link an image file the PR changed, such as `[[assets/logo.png]]`, to show it before and after. An SVG shows its code as well.

When a file is mostly rewritten, Git can place removed lines inside code they have nothing to do with. A card for a named function leaves those out and says so. They're at the end of the page.

## Images

Save your screenshots in a folder named `images`, next to your Markdown file, and link them the usual way. The text in the brackets says what it shows, and it's required.

```md
![The new share menu](images/share-menu.png)
```

To compare, put one image on each line of an `images` block. Start a line with `-` for before or `+` for after. A `-` line followed by a `+` line makes a pair.

````md
```images
- ![The old share menu](images/menu-before.png)
+ ![The new share menu](images/menu-after.png)
```
````

Readers click an image to see it at full size. The page can hold PNG, JPEG, GIF, WebP, AVIF and SVG files. `check` warns about an image over 1 MB.

## Before and after

Start each line with `-` for before, `+` for after, or a space for both. Flowcharts only. `flowchart TD` reads best past four boxes in a row.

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

## Step by step

Declare the services and the state each one holds, then what happens.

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

See [share-refusals.md](../examples/share-refusals.md) for a full one.
