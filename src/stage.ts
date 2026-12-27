import ElkModule, { type ElkNode } from "elkjs/lib/elk.bundled.js";
import type { ServiceDiagram } from "./services.ts";
import type { StageData, StageLayout } from "./stage-data.ts";

// These match style.css, where every size below is set for the same text.
const MONO = 7.8; // one 13px Geist Mono character
const LINE = 19;
const VALUE_CHARS = 26;
const LABEL_CHARS = 26;

const Elk = ElkModule as unknown as typeof ElkModule.default;

/** Works out each step's state and lays the diagram out, so the page only has to show it. */
export async function buildStage(diagram: ServiceDiagram): Promise<StageData> {
  const pairs: [string, string][] = [];
  const edgeFor = (a: string, b: string) => {
    const at = pairs.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
    return at === -1 ? pairs.push([a, b]) - 1 : at;
  };
  const current = new Map(
    diagram.services.map((s) => [s.name, new Map(s.state.map((e) => [e.key, e.value]))]),
  );
  const steps = diagram.steps.map((step) => {
    const before = new Map([...current].map(([name, state]) => [name, new Map(state)]));
    for (const update of step.updates) current.get(update.service)!.set(update.key, update.value);
    return {
      messages: step.messages.map((m) => ({ ...m, edge: edgeFor(m.from, m.to) })),
      state: Object.fromEntries(
        diagram.services.map((service) => [
          service.name,
          service.state.map(({ key }) => {
            const value = current.get(service.name)!.get(key)!;
            const was = before.get(service.name)!.get(key)!;
            return was === value ? { value } : { value, was };
          }),
        ]),
      ),
    };
  });

  // Every box and label is sized for its largest step, so nothing moves while a reader steps.
  const sizes = diagram.services.map((service) => {
    const texts = [service.name, service.label];
    let height = 54 + (service.note === "" ? 0 : wrapped(service.note, 32) * LINE);
    service.state.forEach((state, index) => {
      const shown = steps.map((s) => s.state[service.name]![index]!);
      const rows = shown.map(
        (s) => wrapped(s.value, VALUE_CHARS) + (s.was === undefined ? 0 : wrapped(s.was, VALUE_CHARS)),
      );
      height += 27 + Math.max(...rows) * LINE;
      texts.push(state.key, ...shown.flatMap((s) => [s.value, s.was ?? ""]));
    });
    const chars = Math.min(VALUE_CHARS, Math.max(...texts.map(width)));
    const least = service.note === "" ? 132 : 240;
    return { width: Math.max(least, chars * MONO + 44), height };
  });
  const labels = pairs.map((_, edge) => {
    const perStep = steps.map((s) => s.messages.filter((m) => m.edge === edge));
    const all = perStep.flat();
    // The 3 extra characters hold the "1 " that orders several messages in one step.
    const chars = Math.min(LABEL_CHARS, Math.max(...all.map((m) => width(m.label) + 3)));
    return {
      width: chars * MONO + 20,
      height: Math.max(
        ...perStep.map((ms) => ms.reduce((sum, m) => sum + wrapped(m.label, LABEL_CHARS - 3) * LINE + 12, 0)),
      ),
    };
  });

  const layouts: StageLayout[] = [];
  for (const direction of ["RIGHT", "DOWN"]) {
    const graph: ElkNode = {
      id: "root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": direction,
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.spacing.nodeNode": "36",
        "elk.layered.spacing.nodeNodeBetweenLayers": "26",
        "elk.layered.spacing.edgeNodeBetweenLayers": "26",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
        "elk.padding": "[top=2,left=2,bottom=2,right=2]",
      },
      children: diagram.services.map((s, i) => ({ id: s.name, ...sizes[i]! })),
      edges: pairs.map(([from, to], i) => ({
        id: String(i),
        sources: [from],
        targets: [to],
        labels: [{ id: `l${i}`, text: "x", ...labels[i]!, layoutOptions: { "elk.edgeLabels.inline": "true" } }],
      })),
    };
    const laid = await new Elk().layout(graph);
    layouts.push({
      width: laid.width!,
      height: laid.height!,
      boxes: laid.children!.map((c) => ({ x: c.x!, y: c.y!, width: c.width!, height: c.height! })),
      edges: laid.edges!.map((edge, i) => {
        const section = edge.sections![0]!;
        const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
        const label = edge.labels![0]!;
        return {
          from: pairs[i]![0],
          path: `M${points.map((p) => `${p.x},${p.y}`).join("L")}`,
          label: { x: label.x!, y: label.y!, width: label.width!, height: label.height! },
        };
      }),
    });
  }

  return {
    title: diagram.title,
    services: diagram.services.map(({ state, ...service }) => ({ ...service, keys: state.map((s) => s.key) })),
    layouts,
    steps,
  };
}

/** Text width in monospace cells. Characters past Latin, such as CJK, take two. */
function width(text: string): number {
  return [...text].reduce((sum, char) => sum + (char.codePointAt(0)! > 0x2e7f ? 2 : 1), 0);
}

/** How many lines text takes when it wraps at spaces, breaking words longer than a line. */
function wrapped(text: string, max: number): number {
  let lines = 1;
  let used = 0;
  for (const word of text.split(" ")) {
    const size = width(word);
    if (used > 0 && used + 1 + size > max) {
      lines++;
      used = 0;
    }
    used += (used > 0 ? 1 : 0) + size;
    while (used > max) {
      lines++;
      used -= max;
    }
  }
  return lines;
}
