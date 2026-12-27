import { asPrompt, placeOf, type Comment, type Comments } from "./comments.ts";
import { button, element } from "./element.ts";

type Places = {
  /** Whether the page still shows the lines a comment is about. */
  canOpen(comment: Comment): boolean;
  open(comment: Comment): void;
};

/** The list of comments behind the button in the top bar, with the button that copies them all. */
export function showPanel(comments: Comments, places: Places): { render(): void } {
  const panel = document.querySelector<HTMLElement>("#comments")!;
  const count = document.querySelector<HTMLElement>(".bar .comments span")!;
  const { repo, commit } = document.querySelector<HTMLElement>("main")!.dataset;
  const title = document.querySelector("h1")!.textContent;

  const list = element("ol", "");
  const empty = element("p", "empty", "Click or drag over line numbers to comment on them. You can also select code. Copy all your comments from here when you're done.");
  const copy = button("Copy for an agent", async () => {
    await toClipboard(asPrompt(comments.all(), { title, repo: repo!, commit: commit! }));
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy for an agent"), 2000);
  });
  copy.className = "main";
  const clear = button("Delete all", () => ask(true));
  const actions = element("div", "actions");
  actions.append(clear, copy);

  // The panel asks by itself, because apps that show the page in a frame often block confirm().
  const question = element("p", "");
  const no = button("Cancel", () => {
    ask(false);
    clear.focus();
  });
  const yes = button("Delete", () => comments.clear());
  yes.className = "main";
  const sure = element("div", "actions sure");
  sure.append(question, no, yes);
  const ask = (on: boolean) => {
    sure.hidden = !on;
    actions.hidden = on || comments.all().length === 0;
    if (on) no.focus();
  };
  panel.addEventListener("toggle", () => ask(false));
  const local = element("p", "local");
  panel.append(empty, list, local, actions, sure);

  return {
    render() {
      const all = comments.all();
      count.textContent = all.length === 0 ? "" : String(all.length);
      empty.hidden = all.length > 0;
      list.hidden = local.hidden = all.length === 0;
      local.classList.toggle("lost", !comments.last);
      local.textContent = comments.last
        ? "Only you can see these. They're saved in this browser."
        : "Only you can see these. The browser can't save them here, so copy them before you reload or close the page.";
      question.textContent = all.length === 1 ? "Delete your comment?" : `Delete all ${all.length} comments?`;
      ask(false);
      list.replaceChildren(
        ...all.map((comment) => {
          const item = element("li", "");
          const file = comment.path.slice(comment.path.lastIndexOf("/") + 1);
          const where = `${file} ${placeOf(comment)}`.trim();
          if (places.canOpen(comment)) {
            const open = button("", () => {
              panel.hidePopover();
              places.open(comment);
            });
            open.className = "open";
            open.append(element("span", "where", where), element("span", "text", comment.text));
            item.append(open);
          } else {
            const gone = element("div", "open");
            gone.append(
              element("span", "where", where),
              element("span", "text", comment.text),
              element("span", "stale", `This code has changed since ${comment.commit}. The copy includes the old lines.`),
            );
            item.append(gone, button("Delete", () => comments.remove(comment.id)));
          }
          return item;
        }),
      );
    },
  };
}

async function toClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Some browsers refuse on a page opened from disk.
    const area = element("textarea", "");
    area.value = text;
    (document.querySelector("#comments") ?? document.body).append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}
