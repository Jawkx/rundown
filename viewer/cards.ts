import { drawDiff } from "./diff.ts";
import { lasts, recall, remember } from "./memory.ts";

const still = matchMedia("(prefers-reduced-motion: reduce)");

/**
 * The code cards: opening them, folding them, and marking them reviewed. A card gets a `drawn`
 * event each time its code may have been drawn anew.
 */
export class Cards {
  readonly #cards = [...document.querySelectorAll<HTMLElement>(".card")];
  readonly #progress: HTMLElement;

  constructor(progress: HTMLElement) {
    this.#progress = progress;
    for (const card of this.#cards) {
      card.querySelector(".toggle")!.addEventListener("click", () => fold(card, !card.classList.contains("folded")));
      const box = checkbox(card);
      box.addEventListener("change", () => this.#review(card, box.checked));
      if (remembered(card)) {
        box.checked = true;
        fold(card, true);
      }
      draw(card);
    }
    this.#count();
  }

  /** Redraws the open cards in the layout the page is set to. Folded ones wait until they open. */
  redraw() {
    this.#cards.forEach(draw);
  }

  /** Takes the reader to the code a link names: in the link's own chapter, or else the first one. */
  go(link: HTMLElement) {
    const chapter = link.closest(".chapter");
    const near = chapter === null ? undefined : this.#find(chapter, link.dataset.ref!);
    const card = near ?? this.#find(document.body, link.dataset.ref!);
    if (card === undefined) return;
    // The browser's back button then returns to the overview.
    if (near === undefined) history.pushState(null, "");
    this.reveal(card);
  }

  reveal(card: HTMLElement) {
    fold(card, false);
    this.#show(card);
    card.scrollIntoView({ block: "nearest", behavior: still.matches ? "instant" : "smooth" });
    card.focus({ preventScroll: true });
  }

  /** Opens the code for one step, and folds the code for the other steps. */
  focus(chapter: Element, refs: string[], all: string[]) {
    for (const ref of all) {
      const card = this.#find(chapter, ref);
      if (card === undefined) continue;
      if (refs.length > 0) fold(card, !refs.includes(ref));
      card.classList.toggle("shown", refs.includes(ref));
    }
  }

  #find(chapter: Element, ref: string) {
    return this.#cards.find((c) => c.dataset.card === ref && chapter.contains(c));
  }

  #show(card: HTMLElement) {
    for (const other of card.parentElement!.children) other.classList.toggle("shown", other === card);
  }

  #review(card: HTMLElement, done: boolean) {
    // The same code can sit in two chapters; it only needs reading once.
    for (const same of this.#cards.filter((c) => c.dataset.seen === card.dataset.seen)) {
      checkbox(same).checked = done;
      fold(same, done);
    }
    remember(key(card), done);
    this.#count();
  }

  #count() {
    const all = new Set(this.#cards.map((c) => c.dataset.seen));
    const done = new Set(this.#cards.filter((c) => checkbox(c).checked).map((c) => c.dataset.seen));
    this.#progress.textContent = all.size === 0 ? "" : `${done.size} of ${all.size} reviewed${this.#cards.every((c) => lasts(key(c))) ? "" : ", not saved"}`;
    for (const link of document.querySelectorAll<HTMLElement>("button.ref")) {
      const card = this.#cards.find((c) => c.dataset.card === link.dataset.ref);
      link.classList.toggle("done", card !== undefined && checkbox(card).checked);
    }
  }
}

function fold(card: HTMLElement, folded: boolean) {
  card.classList.toggle("folded", folded);
  card.querySelector(".toggle")!.setAttribute("aria-expanded", String(!folded));
  draw(card);
}

function draw(card: HTMLElement) {
  if (card.classList.contains("folded")) return;
  drawDiff(card.querySelector<HTMLElement>(".rows")!, document.body.classList.contains("split"));
  card.dispatchEvent(new Event("drawn"));
}

function checkbox(card: HTMLElement) {
  return card.querySelector<HTMLInputElement>("input")!;
}

function key(card: HTMLElement) {
  return `rundown:reviewed:${card.dataset.seen}`;
}

function remembered(card: HTMLElement) {
  return recall(key(card));
}
