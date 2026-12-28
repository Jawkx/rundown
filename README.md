# Rundown

Understand a pull request before you read its diff.

A diff lists what changed file by file, in alphabetical order. It won't tell you what the change is for, or which file to open first. Rundown turns a pull request into one web page that does. You start with what changed and why, then read the code in an order that makes sense.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img alt="The top of a rundown: a title, a short summary, and a diagram with the old path in red and the new one in green" src="docs/images/overview-light.png">
</picture>

## What reviewers get

**The whole change on one screen.** A short summary and a diagram come first, with the old behaviour in red and the new in green. Click an underlined box to jump to the code behind it.

**The explanation beside the code.** Each chapter covers one part of the change, with its code next to it. Changes that no chapter shows are at the end, so you can see what the author left out.

**A walk through what happens.** Step through a request and watch what each service does and what it stores. The matching code opens as you go.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/steps-dark.png">
  <img alt="Stepping through a request, with the matching code open beside it" src="docs/images/steps-light.png">
</picture>

**Pictures of what changed.** Authors can add screenshots, side by side as before and after. Image files in the pull request show up the same way.

**Comments you can hand to an agent.** Drag over some lines and write what should change. When you're done, one button copies every comment, with its file, line numbers and code, ready to paste into your coding agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/comments-dark.png">
  <img alt="Writing a comment on four lines of a side-by-side diff" src="docs/images/comments-light.png">
</picture>

You can tick off code as you review it, switch to a side-by-side view, and read it in light or dark mode or on your phone.

## How it works

1. You or your coding agent write a short Markdown file that explains the pull request. It points to code by name, such as `src/login.ts#login`.
2. Rundown takes the real code from Git and builds the page. If the file points to code that doesn't exist, the build stops and tells you which line to fix.
3. You share the page. It's a folder of ordinary files that works offline, and any web host can serve it.

The page is built on your own computer, and Rundown doesn't upload your code. Comments stay in the browser of the person who wrote them.

## Try it

You need [Node](https://nodejs.org) 22.18 or newer, and Git.

```sh
git clone https://github.com/Jawkx/rundown.git
cd rundown
npm install
```

Check out your pull request's branch in your own project. Then write a `rundown.md` in the `rundown` folder with help from [the writing guide](docs/writing.md), or give the guide to your agent. Build the page with:

```sh
node src/cli.ts preview rundown.md --repo ../my-app --pr 42
```

The page opens in your browser. Its folder is `.rundown/pr-42` in your project, and Git ignores it. The [example](examples/share-refusals.md) shows the file behind the screenshots above.

## What's next

Rundown is early. It builds pages today, but you still write the file and share the page yourself. These are next:

- Start from a pull request link, and have your agent write the first draft
- Publish the page and add its link to the pull request
- Update the page when the pull request changes, and warn when it's out of date
- Share comments with other reviewers

To help build it, start with [the development notes](docs/development.md).

## Credits

[Productdoc](https://productdoc.dev) by Tanishq Kancharla gave me the idea. Rundown's code is written from scratch. The example and screenshots explain [a real change to Productdoc](https://github.com/tanishqkancharla/productdoc/commit/edd5fb2), and the code they show is Productdoc's, under its [MIT license](https://github.com/tanishqkancharla/productdoc/blob/main/LICENSE).

## License

[MIT](LICENSE)
