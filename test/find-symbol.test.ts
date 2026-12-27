import assert from "node:assert/strict";
import { test } from "node:test";
import { findSymbol } from "../src/find-symbol.ts";

function find(source: string, name: string) {
  const lines = source.split("\n");
  return findSymbol(lines, name).map((r) => lines.slice(r.from - 1, r.to).join("\n"));
}

test("TypeScript: functions, methods, types and arrow functions", () => {
  const source = `import { login } from "x";
type Login = string;

/** Signs in. */
export async function login(
  user: string,
): Promise<void> {
  await go({
    user,
  });
}

class Store {
  save(value: string) {
    this.save(value);
  }

  load() {}
}

const run = (a: number) => {
  return a;
};
const after = 1;`;
  assert.deepEqual(find(source, "login"), [source.slice(source.indexOf("/** Signs"), source.indexOf("\n\nclass"))]);
  assert.deepEqual(find(source, "Store.save"), ["  save(value: string) {\n    this.save(value);\n  }"]);
  assert.deepEqual(find(source, "Store.load"), ["  load() {}"]);
  assert.deepEqual(find(source, "Login"), ["type Login = string;"]);
  assert.deepEqual(find(source, "run"), ["const run = (a: number) => {\n  return a;\n};"]);
  assert.deepEqual(find(source, "missing"), []);
});

test("Go, Python, Ruby and SQL", () => {
  assert.deepEqual(find("func (s *Store) Save(v int) error {\n\treturn nil\n}\n\nfunc Load() {}", "Save"),
    ["func (s *Store) Save(v int) error {\n\treturn nil\n}"]);
  assert.deepEqual(find("class A:\n    @cached\n    def save(\n        self,\n    ):\n        pass\n\n    def load(self):\n        pass", "A.save"),
    ["    @cached\n    def save(\n        self,\n    ):\n        pass"]);
  assert.deepEqual(find("def save\n  1\nend\ndef load\nend", "save"), ["def save\n  1\nend"]);
  assert.deepEqual(find('CREATE TABLE "session" (\n  id text\n);\nselect 1;', "session"), ['CREATE TABLE "session" (\n  id text\n);']);
});

test("returns each declaration when a name is declared twice", () => {
  assert.equal(find("function a(x: 1): 1;\nfunction a(x: 2): 2;", "a").length, 2);
});
