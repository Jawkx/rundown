import type { StageData, StageLayout } from "../src/stage-data.ts";

const SVG = "http://www.w3.org/2000/svg";
const still = matchMedia("(prefers-reduced-motion: reduce)");

/** Draws a service diagram and lets the reader step through it. */
export function showServices(
  figure: HTMLElement,
  /** Gets the code links of the current step, and of every step. */
  onStep: (refs: string[], all: string[]) => void,
) {
  const data = JSON.parse(
    figure.querySelector("script[type='application/json']")!.textContent!,
  ) as StageData;
  const stage = figure.querySelector<HTMLElement>(".stage")!;
  const items = [...figure.querySelectorAll<HTMLElement>(".steps > li")];
  const prev = figure.querySelector<HTMLButtonElement>(".prev")!;
  const next = figure.querySelector<HTMLButtonElement>(".next")!;
  const count = figure.querySelector<HTMLElement>(".count")!;
  let layout: StageLayout | undefined;
  let step = 0;

  const draw = (animate: boolean) => {
    if (layout === undefined) return;
    stage.style.width = `${layout.width}px`;
    stage.style.height = `${layout.height}px`;
    stage.replaceChildren(
      wires(data, layout, step, animate && !still.matches),
      ...data.services.map((_, index) => box(data, layout!, step, index)),
      ...messages(data, layout, step),
    );
    // When the diagram is wider than the screen, bring what this step is about into view.
    const active = layout.boxes.filter((_, index) => {
      const { name } = data.services[index]!;
      const { messages, state } = data.steps[step]!;
      return (
        messages.some((m) => m.from === name || m.to === name) ||
        state[name]!.some((s) => s.was !== undefined)
      );
    });
    const left = Math.min(...active.map((b) => b.x));
    const right = Math.max(...active.map((b) => b.x + b.width));
    const view = stage.parentElement!;
    if (active.length > 0)
      view.scrollTo({ left: stage.offsetLeft + (left + right - view.clientWidth) / 2, behavior: animate && !still.matches ? "smooth" : "instant" });
  };
  const go = (to: number) => {
    if (to < 0 || to >= items.length) return;
    step = to;
    items.forEach((item, index) => {
      item.classList.toggle("current", index === step);
      item.querySelector(".step")!.setAttribute("aria-current", index === step ? "step" : "false");
    });
    count.textContent = `${step + 1} of ${items.length}`;
    // Not `disabled`, which would drop the focus of someone clicking through to the end.
    prev.setAttribute("aria-disabled", String(step === 0));
    next.setAttribute("aria-disabled", String(step === items.length - 1));
    draw(true);
  };
  const refs = items.map((item) =>
    [...item.querySelectorAll<HTMLElement>("[data-ref]")].map((link) => link.dataset.ref!),
  );
  const choose = (to: number) => {
    go(to);
    onStep(refs[step]!, refs.flat());
  };

  prev.addEventListener("click", () => choose(step - 1));
  next.addEventListener("click", () => choose(step + 1));
  items.forEach((item, index) =>
    item.querySelector(".step")!.addEventListener("click", () => choose(index)),
  );
  figure.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    choose(step + (event.key === "ArrowRight" ? 1 : -1));
  });

  choose(0);
  new ResizeObserver(([entry]) => {
    const room = entry!.contentRect.width;
    const [across, down] = data.layouts as [StageLayout, StageLayout];
    const best = across.width <= room || across.width <= down.width ? across : down;
    if (best === layout) return;
    layout = best;
    draw(false);
  }).observe(stage.parentElement!);
}

function wires(data: StageData, layout: StageLayout, step: number, animate: boolean) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("width", String(layout.width));
  svg.setAttribute("height", String(layout.height));
  svg.setAttribute("aria-hidden", "true");
  layout.edges.forEach((edge, index) => {
    const line = document.createElementNS(SVG, "path");
    line.setAttribute("d", edge.path);
    svg.append(line);
    const now = data.steps[step]!.messages.filter((m) => m.edge === index);
    if (now.length === 0) return;
    const active = line.cloneNode() as SVGPathElement;
    active.classList.add("active");
    svg.append(active);
    const points = edge.path.slice(1).split("L").map((p) => p.split(",").map(Number) as [number, number]);
    if (now.some((m) => m.from === edge.from)) svg.append(arrow(points.at(-2)!, points.at(-1)!));
    if (now.some((m) => m.to === edge.from)) svg.append(arrow(points[1]!, points[0]!));
    if (!animate) return;
    const length = points.slice(1).reduce(
      (sum, [x, y], i) => sum + Math.abs(x - points[i]![0]) + Math.abs(y - points[i]![1]), 0);
    // Drawn from the sender's end. A reply starts at the far end of the path.
    const start = now[0]!.from === edge.from ? length : -length;
    active.animate(
      [
        { strokeDasharray: `${length} ${length}`, strokeDashoffset: `${start}` },
        { strokeDasharray: `${length} ${length}`, strokeDashoffset: "0" },
      ],
      { duration: 350, easing: "ease-out" },
    );
  });
  return svg;
}

function arrow([fromX, fromY]: [number, number], [x, y]: [number, number]) {
  const angle = (Math.atan2(y - fromY, x - fromX) * 180) / Math.PI;
  const head = document.createElementNS(SVG, "path");
  head.setAttribute("d", "M0,0L-9,-5L-9,5Z");
  head.setAttribute("transform", `translate(${x} ${y}) rotate(${angle})`);
  head.classList.add("arrow");
  return head;
}

function box(data: StageData, layout: StageLayout, step: number, index: number) {
  const service = data.services[index]!;
  const touched = data.steps[step]!.messages.some((m) => m.from === service.name || m.to === service.name);
  const root = place(el("div", "box"), layout.boxes[index]!);
  root.classList.toggle("touched", touched);
  const name = el(service.ref === undefined ? "b" : "button", "name", service.name);
  if (service.ref !== undefined) name.dataset.ref = service.ref;
  root.append(name, el("span", "label", service.label));
  if (service.note !== "") root.append(el("span", "note", service.note));
  data.steps[step]!.state[service.name]!.forEach((state, at) => {
    const row = el("div", "state");
    row.append(el("span", "key", service.keys[at]));
    if (state.was !== undefined) row.append(el("del", "", state.was), el("ins", "", state.value));
    else row.append(el("span", "value", state.value));
    root.append(row);
  });
  return root;
}

function messages(data: StageData, layout: StageLayout, step: number) {
  const all = data.steps[step]!.messages;
  return layout.edges.flatMap((edge, index) => {
    const mine = all.filter((m) => m.edge === index);
    if (mine.length === 0) return [];
    const group = place(el("div", "messages"), edge.label);
    for (const message of mine) {
      const item = el(message.ref === undefined ? "span" : "button", "message");
      if (message.ref !== undefined) item.dataset.ref = message.ref;
      item.setAttribute("aria-label", `${message.from} to ${message.to}: ${message.label}`);
      if (all.length > 1) item.append(el("b", "", String(all.indexOf(message) + 1)));
      item.append(el("span", "", message.label));
      group.append(item);
    }
    return [group];
  });
}

function place(node: HTMLElement, at: { x: number; y: number; width: number; height: number }) {
  node.style.left = `${at.x}px`;
  node.style.top = `${at.y}px`;
  node.style.width = `${at.width}px`;
  node.style.height = `${at.height}px`;
  return node;
}

function el(tag: string, className: string, text = "") {
  const node = document.createElement(tag);
  if (className !== "") node.className = className;
  if (tag === "button") (node as HTMLButtonElement).type = "button";
  node.textContent = text;
  return node;
}
