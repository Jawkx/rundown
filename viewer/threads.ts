import type { Cards } from "./cards.ts";
import { Comments, placeOf, type Comment } from "./comments.ts";
import { between, keyOf, linesIn, openGaps, selectLines, spotAt, type Line, type Spot } from "./diff.ts";
import { button, element } from "./element.ts";
import { showPanel } from "./panel.ts";

/** A comment being written or edited, and the card it's in. */
type Draft = { card: HTMLElement; from?: Spot; lines: Line[]; editing?: Comment };

/** Lets a reader pick lines in any card, comment on them, and copy every comment at once. */
export function startComments(cards: Cards) {
  const commit = document.querySelector<HTMLElement>("main")!.dataset.commit!;
  const all = [...document.querySelectorAll<HTMLElement>(".card")];
  if (all.length === 0) return;
  const comments = new Comments(() => render());
  let draft: Draft | undefined;

  const field = element("textarea", "");
  field.rows = 3;
  field.placeholder = "What should change here?";
  const place = element("p", "where");
  const cancel = button("Cancel", () => end());
  const submit = button("Comment", () => save());
  submit.className = "main";
  // Not a <form>: apps that show the page in a frame can block those from submitting.
  const form = element("div", "composer");
  const actions = element("div", "actions");
  actions.append(cancel, submit);
  form.append(place, field, actions);
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
    if (event.key === "Escape") end();
  });

  function begin(next: Draft) {
    // Text already written for other code is kept as a comment there.
    if (draft !== undefined && (draft.card !== next.card || next.editing !== undefined) && field.value.trim() !== "") save();
    if (draft !== undefined && draft.card !== next.card) end();
    const text = next.editing?.text ?? (draft === undefined ? "" : field.value);
    const editing = next.editing ?? draft?.editing;
    draft = { ...next, ...(editing !== undefined && { editing }) };
    field.value = text;
    submit.textContent = editing === undefined ? "Comment" : "Save";
    render();
    field.focus({ preventScroll: true });
    form.scrollIntoView({ block: "nearest" });
  }

  function save() {
    if (draft === undefined || field.value.trim() === "") return field.focus();
    const { card, lines, editing } = draft;
    const { path, card: ref, side } = card.dataset;
    const comment: Comment = {
      // Not randomUUID(), which browsers leave out of pages on plain http.
      id: editing?.id ?? crypto.getRandomValues(new Uint32Array(3)).join("-"),
      path: path!,
      card: ref!,
      before: side === "before",
      lines,
      text: field.value.trim(),
      commit,
    };
    close();
    comments.save(comment);
    field.value = "";
  }

  function close() {
    if (draft !== undefined) selectLines(rowsOf(draft.card), []);
    draft = undefined;
  }

  function end() {
    const card = draft?.card;
    close();
    field.value = "";
    render();
    card?.focus({ preventScroll: true });
  }

  /** Draws a card's comments, and the form when it's open there. */
  function draw(card: HTMLElement, mine: Comment[]) {
    const rows = rowsOf(card);
    const groups = new Map<string, Comment[]>();
    for (const comment of mine) {
      const key = comment.lines.length === 0 ? "" : keyOf(comment.lines.at(-1)!);
      groups.set(key, [...(groups.get(key) ?? []), comment]);
    }
    const open = draft?.card === card ? draft : undefined;
    const formKey = open === undefined ? undefined : open.lines.length === 0 ? "" : keyOf(open.lines.at(-1)!);
    if (formKey !== undefined && !groups.has(formKey)) groups.set(formKey, []);

    const threads = new Map(
      [...card.querySelectorAll<HTMLElement>(".thread")].map((thread) => [thread.dataset.at!, thread]),
    );
    for (const [key, thread] of threads) if (!groups.has(key)) thread.remove();
    for (const [key, list] of groups) {
      let thread = threads.get(key);
      if (thread === undefined) {
        thread = element("div", "thread");
        thread.dataset.at = key;
        if (key === "") rows.before(thread);
        else {
          thread.slot = key;
          rows.querySelector(".diff")!.append(thread);
        }
      }
      const shown = list.filter((c) => c.id !== open?.editing?.id).map((c) => note(c, card));
      thread.replaceChildren(...shown, ...(key === formKey ? [form] : []));
    }
    openGaps(rows, [...groups.keys()].filter((key) => key !== ""));
    if (open !== undefined) {
      selectLines(rows, open.lines);
      const where = placeOf({ lines: open.lines, before: card.dataset.side === "before", card: card.dataset.card! });
      place.textContent = open.lines.length === 0 ? "All of this code" : where[0]!.toUpperCase() + where.slice(1);
    }
    card.querySelector(".talk span")!.textContent = mine.length === 0 ? "" : String(mine.length);
  }

  function note(comment: Comment, card: HTMLElement): HTMLElement {
    const article = element("article", "comment");
    article.dataset.comment = comment.id;
    const actions = element("div", "actions");
    actions.append(
      button("Edit", () => begin({ card, lines: comment.lines, editing: comment })),
      button("Delete", () => comments.remove(comment.id)),
    );
    article.append(element("p", "text", comment.text), actions);
    const light = (on: boolean) => () => {
      if (draft === undefined) selectLines(rowsOf(card), on ? comment.lines : []);
    };
    article.addEventListener("pointerenter", light(true));
    article.addEventListener("pointerleave", light(false));
    return article;
  }

  const panel = showPanel(comments, {
    canOpen: (comment) => all.some((card) => holds(card, comment)),
    open(comment) {
      const card = all.find((c) => c.dataset.card === comment.card && holds(c, comment)) ?? all.find((c) => holds(c, comment));
      if (card === undefined) return;
      cards.reveal(card);
      card.querySelector(`[data-comment="${comment.id}"]`)?.scrollIntoView({ block: "center" });
    },
  });

  function render() {
    const list = comments.all();
    const typing = document.activeElement === field;
    for (const card of all) draw(card, list.filter((comment) => holds(card, comment)));
    // Moving the form to another line drops its focus.
    if (typing && draft !== undefined) field.focus({ preventScroll: true });
    panel.render();
  }

  for (const card of all) {
    // A card is drawn anew when it opens or the layout changes.
    card.addEventListener("drawn", () => draw(card, comments.all().filter((comment) => holds(card, comment))));
    card.querySelector(".talk")!.addEventListener("click", () => {
      if (draft?.card === card && draft.lines.length === 0) return end();
      cards.reveal(card);
      begin({ card, lines: [] });
    });
  }
  pickLines((from, to) => {
    const card = from.rows.closest<HTMLElement>(".card")!;
    // While the form is open, clicking one more line number stretches the choice to it.
    const start = keyOf(from.line) === keyOf(to.line) && draft?.card === card && draft.from ? draft.from : from;
    begin({ card, from: start, lines: between(start, to) });
  });
  render();
}

/** Whether a card shows every line a comment is about, unchanged since it was written. */
function holds(card: HTMLElement, comment: Comment): boolean {
  if (comment.lines.length === 0) return card.dataset.card === comment.card;
  if (card.dataset.path !== comment.path) return false;
  const texts = new Map(linesIn(rowsOf(card)).map((line) => [keyOf(line), line.text]));
  return comment.lines.every((line) => texts.get(keyOf(line)) === line.text);
}

/**
 * Two ways to pick lines: click or drag over line numbers, or select code and press the button
 * that shows up beside it.
 */
function pickLines(onPick: (from: Spot, to: Spot) => void) {
  let from: Spot | undefined;
  let to: Spot | undefined;
  let start = { x: 0, y: 0 };
  const offer = button("Comment", () => {
    offer.remove();
    if (from !== undefined && to !== undefined) onPick(from, to);
  });
  offer.className = "offer";
  const show = (at: MouseEvent) => {
    offer.style.left = `${Math.min(at.pageX, innerWidth - 110)}px`;
    offer.style.top = `${at.pageY + 12}px`;
    document.body.append(offer);
  };

  document.addEventListener("pointerdown", (event) => {
    if (event.target === offer) return;
    offer.remove();
    from = to = event.button === 0 && !inThread(event) ? spotAt(event.clientX, event.clientY) : undefined;
    start = { x: event.clientX, y: event.clientY };
    if (from === undefined) return;
    const move = (at: PointerEvent) => {
      const spot = spotAt(at.clientX, at.clientY);
      if (spot === undefined || spot.rows !== from!.rows || spot.side !== from!.side) return;
      to = spot;
      if (from!.gutter) selectLines(from!.rows, between(from!, to));
    };
    const stop = (at: PointerEvent) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
      if (at.type === "pointercancel") return;
      if (from!.gutter) return onPick(from!, to!);
      // A plain click selects nothing.
      if (Math.hypot(at.clientX - start.x, at.clientY - start.y) > 4) show(at);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
  });
  // Dragging over line numbers shouldn't select the text of the code too.
  document.addEventListener("mousedown", (event) => {
    if (from?.gutter && !inThread(event)) event.preventDefault();
  });
  document.addEventListener("dblclick", (event) => {
    if (from !== undefined && !from.gutter && !inThread(event)) show(event);
  });
  document.addEventListener("scroll", () => offer.remove(), { capture: true, passive: true });
  document.addEventListener("keydown", (event) => event.key === "Escape" && offer.remove());
}

function inThread(event: Event) {
  return (event.target as Element).closest?.(".thread") != null;
}

function rowsOf(card: HTMLElement) {
  return card.querySelector<HTMLElement>(".rows")!;
}
