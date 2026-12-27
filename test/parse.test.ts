import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRundown } from "../src/parse.ts";
import { RundownError } from "../src/problems.ts";

function problems(source: string) {
  try {
    parseRundown(source);
  } catch (error) {
    assert.ok(error instanceof RundownError);
    return error.problems.map((p) => `${p.line}: ${p.message}`);
  }
  return [];
}

test("reads the title, prose, links and blocks", () => {
  const rundown = parseRundown(
    "# Hello [[a.ts#b]]\n\nSee [[before:src/a.ts#L3-L5]] and `[[not/a#link]]`.\n\n```mermaid\nflowchart LR\n  A --> B\n  click A [[a.ts]]\n```\n",
  );
  assert.equal(rundown.title, "Hello a.ts › b");
  assert.deepEqual(rundown.chapters[0]!.blocks.map((b) => b.kind), ["prose", "diagram"]);
  assert.deepEqual([...rundown.refs.keys()], ["a.ts#b", "before:src/a.ts#L3-L5", "a.ts"]);
  const ref = rundown.refs.get("before:src/a.ts#L3-L5")!;
  assert.equal(ref.side, "before");
  assert.deepEqual(ref.target, { kind: "lines", from: 3, to: 5 });
});

test("reads services, state, steps and notes", () => {
  const [block] = parseRundown(
    '# T\n\n```services\nstart "S"\nservice API "http" [[api.ts]]\n  > Front door.\n  state n = 0\nservice DB\nstep "One"\n  > Why.\n  API -> DB: save a: b [[db.ts#save]]\n  API.n = 1 [[api.ts#count]]\n```\n',
  ).chapters[0]!.blocks;
  assert.ok(block?.kind === "services");
  assert.deepEqual(block.services, {
    title: "S",
    services: [
      { name: "API", label: "http", note: "Front door.", state: [{ key: "n", value: "0" }], ref: "api.ts" },
      { name: "DB", label: "", note: "", state: [] },
    ],
    steps: [{
      caption: "One", note: "Why.",
      messages: [{ from: "API", to: "DB", label: "save a: b", ref: "db.ts#save" }],
      updates: [{ service: "API", key: "n", value: "1", ref: "api.ts#count" }],
    }],
  });
});

test("reports every problem at once, on its own line", () => {
  assert.deepEqual(
    problems('No title\n\n```services\nservice API\nstep "One"\n  API -> Db: x\n  API.n = 1\n  hmm\n```\n\n```services diff\n```\n'),
    [
      "1: start with a title: # What this PR changes",
      "6: no service is named Db. Declared: API",
      "7: API has no state named n. Declare it under the service first",
      "8: expected From -> To: message or Service.state = value, but found: hmm",
      "11: ```services diff isn't a block. Use mermaid, mermaid diff, services or images",
    ],
  );
});

test("splits chapters at ## headings, each with the code it mentions", () => {
  const { chapters } = parseRundown(
    "# T\n\nHi [[a.ts]]\n\n## One [[b.ts]]\n\n[[c.ts]] and [[a.ts]]\n\n### Not a chapter\n\n```mermaid\nflowchart LR\n A --> B\n click A [[d.ts]]\n```\n\n[[c.ts]]\n\n## Two\n",
  );
  assert.deepEqual(chapters.map((c) => c.refs), [["a.ts"], ["b.ts", "c.ts", "a.ts", "d.ts"], []]);
  assert.deepEqual(chapters.map((c) => c.blocks.length), [1, 3, 0]);
  assert.match(chapters[1]!.title, /^One <button/);
  assert.equal(parseRundown("# T\n\n## Only\n\nx\n").chapters.length, 1);
});

test("a link used on several lines is reported where it's first used", () => {
  const { refs } = parseRundown("# T\n\none\n\ntwo [[a.ts]]\n\nthree [[a.ts]]\n");
  assert.equal(refs.get("a.ts")?.line, 5);
});
