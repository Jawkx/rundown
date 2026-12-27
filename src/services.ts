import type { Problem } from "./problems.ts";
import { REF, type Refs } from "./refs.ts";

export type Service = {
  name: string;
  label: string;
  note: string;
  ref?: string;
  state: { key: string; value: string }[];
};
export type Message = { from: string; to: string; label: string; ref?: string };
export type Update = { service: string; key: string; value: string; ref?: string };
export type Step = {
  caption: string;
  note: string;
  ref?: string;
  messages: Message[];
  updates: Update[];
};
export type ServiceDiagram = {
  title: string;
  services: Service[];
  steps: Step[];
};

/**
 * Parses a `services` block:
 *
 *     start "Alice logs in"
 *     service API "HTTP server" [[src/api.ts]]
 *       > Checks every request.
 *       state attempts = 0
 *     step "The API saves the session"
 *       > Why this step matters.
 *       API -> Postgres: INSERT session [[src/sessions.ts#create]]
 *       API.attempts = 1
 *
 * `firstLine` is the rundown line the block's first line is on.
 */
export function parseServices(
  source: string,
  firstLine: number,
  refs: Refs,
  problems: Problem[],
): ServiceDiagram {
  const diagram: ServiceDiagram = { title: "", services: [], steps: [] };
  let service: Service | undefined;
  let step: Step | undefined;

  source.split("\n").forEach((raw, index) => {
    const line = firstLine + index;
    const problem = (message: string) => problems.push({ line, message });
    let text = raw.trim();
    if (text === "" || text.startsWith("%%")) return;
    const indented = /^\s/.test(raw);

    let ref: string | undefined;
    const link = REF.exec(text);
    if (link !== null) {
      ref = refs.add(link[1]!, line);
      text = text.replace(link[0], "").trim();
      if (REF.test(text)) problem("a line can hold one code link");
    }
    const linked = ref === undefined ? {} : { ref };
    let m: RegExpExecArray | null;

    if (!indented) {
      service = undefined;
      step = undefined;
      if ((m = /^start\s+"(.+)"$/.exec(text))) {
        diagram.title = m[1]!;
      } else if ((m = /^service\s+([\w-]+)(?:\s+"(.*)")?$/.exec(text))) {
        const name = m[1]!;
        if (diagram.steps.length > 0)
          problem("declare every service before the first step");
        if (diagram.services.some((s) => s.name === name))
          problem(`service ${name} is declared twice`);
        service = { name, label: m[2] ?? "", note: "", state: [], ...linked };
        diagram.services.push(service);
      } else if ((m = /^step\s+"(.+)"$/.exec(text))) {
        step = { caption: m[1]!, note: "", messages: [], updates: [], ...linked };
        diagram.steps.push(step);
      } else {
        problem(
          `expected start "…", service Name "…" or step "…", but found: ${text}`,
        );
      }
      return;
    }

    if ((m = /^>\s*(.+)$/.exec(text))) {
      const owner = step ?? service;
      if (owner === undefined) problem("a > note goes under a service or a step");
      else owner.note = `${owner.note} ${m[1]!}`.trim();
      return;
    }
    if (service !== undefined) {
      m = /^state\s+([^=]+?)\s*=\s*(.+)$/.exec(text);
      if (m === null) {
        problem(
          text.startsWith("service ")
            ? "a service can't go inside another service"
            : `expected state name = value, but found: ${text}`,
        );
      } else if (service.state.some((s) => s.key === m![1])) {
        problem(`${service.name} already has a state named ${m[1]}`);
      } else service.state.push({ key: m[1]!, value: m[2]! });
      return;
    }
    if (step === undefined) {
      problem("this line is indented but isn't under a service or a step");
      return;
    }

    const known = (name: string) => {
      const found = diagram.services.find((s) => s.name === name);
      if (found === undefined)
        problem(
          `no service is named ${name}. Declared: ${diagram.services.map((s) => s.name).join(", ") || "none"}`,
        );
      return found;
    };
    if ((m = /^([\w-]+)\s*->\s*([\w-]+)\s*:\s*(.+)$/.exec(text))) {
      const [, from, to, label] = m as unknown as [string, string, string, string];
      const bothKnown = [known(from), known(to)].every(Boolean);
      if (from === to)
        problem("a message goes between two services. Use a state change for work inside one");
      else if (bothKnown) step.messages.push({ from, to, label, ...linked });
    } else if ((m = /^([\w-]+)\.([^=]+?)\s*=\s*(.+)$/.exec(text))) {
      const [, name, key, value] = m as unknown as [string, string, string, string];
      const target = known(name);
      if (target === undefined) return;
      if (!target.state.some((s) => s.key === key))
        problem(`${name} has no state named ${key}. Declare it under the service first`);
      else step.updates.push({ service: name, key, value, ...linked });
    } else {
      problem(
        `expected From -> To: message or Service.state = value, but found: ${text}`,
      );
    }
  });

  if (diagram.services.length === 0)
    problems.push({ line: firstLine, message: "a services block needs a service" });
  if (diagram.steps.length === 0)
    problems.push({ line: firstLine, message: "a services block needs a step" });
  return diagram;
}
