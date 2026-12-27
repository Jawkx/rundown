import { Cards } from "./cards.ts";
import { startImages } from "./images.ts";
import { recall, remember } from "./memory.ts";
import { showServices } from "./services.ts";
import { startComments } from "./threads.ts";

// Two columns of code need a wide screen. Narrower ones always get the stacked layout.
const wide = matchMedia("(min-width: 1080px)");
const layout = document.querySelector<HTMLInputElement>(".layout input");
const split = () => document.body.classList.toggle("split", wide.matches && layout?.checked === true);
if (layout !== null) layout.checked = recall("rundown:split");
split();

const cards = new Cards(document.querySelector(".progress")!);
startComments(cards);
startImages();

layout?.addEventListener("change", () => {
  remember("rundown:split", layout.checked);
  split();
  cards.redraw();
});
wide.addEventListener("change", () => {
  split();
  cards.redraw();
});

function refOf(target: EventTarget | null) {
  return (target as Element | null)?.closest<HTMLElement>("[data-ref]") ?? undefined;
}
document.addEventListener("click", (event) => {
  const link = refOf(event.target);
  if (link !== undefined) cards.go(link);
});
document.addEventListener("keydown", (event) => {
  // Diagram nodes are SVG, which has no button that answers these keys by itself.
  if (!(event.target instanceof SVGElement) || (event.key !== "Enter" && event.key !== " ")) return;
  const link = refOf(event.target);
  if (link === undefined) return;
  event.preventDefault();
  cards.go(link);
});

for (const figure of document.querySelectorAll<HTMLElement>(".services"))
  showServices(figure, (refs, all) => cards.focus(figure.closest(".chapter")!, refs, all));

// Each column stays put while the longer one beside it scrolls. A column taller than the
// screen scrolls to its own end first, so none of it is out of reach.
const settle = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const room = innerHeight - (target as HTMLElement).offsetHeight - 24;
    (target as HTMLElement).style.top = `${Math.min(72, room)}px`;
  }
});
const columns = document.querySelectorAll(".story, .code");
const watch = () => columns.forEach((column) => (settle.unobserve(column), settle.observe(column)));
watch();
addEventListener("resize", watch);
