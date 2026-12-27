import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import antiSlop from "../tools/oxlint/index.ts";
import config from "../vite.config.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const ruleNames = Object.keys(antiSlop.rules);
const nativeRule = "oxc/no-accumulating-spread";
const rules = Object.fromEntries(ruleNames.map((name) => [`anti-slop/${name}`, "error"]));

assert.equal(ruleNames.length, 18, "Review policy coverage when upstream adds or removes rules");

for (const rule of [...Object.keys(rules), nativeRule]) {
  assert.equal(config.lint.rules[rule], "error", `${rule} must remain enforced`);
}

assert.equal(config.lint.options.typeAware, true);

assert.equal(config.lint.options.typeCheck, true);

const packageSchema = z.object({ version: z.string() });
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const requireFromVitePlus = createRequire(
  realpathSync(join(root, "node_modules/vite-plus/package.json")),
);

const oxlint = packageSchema.parse(
  JSON.parse(readFileSync(requireFromVitePlus.resolve("oxlint/package.json"), "utf8")),
);

assert.equal(manifest.devDependencies["@oxlint/plugins"], oxlint.version);

const resultSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string() })),
});

const temporary = mkdtempSync(join(tmpdir(), "the-board-lint-policy-"));
const lintConfig = join(temporary, "oxlint.json");

function lint(source, filename) {
  const fixture = join(temporary, filename);

  writeFileSync(fixture, source);

  const result = spawnSync(
    "pnpm",
    ["exec", "vp", "lint", "--config", lintConfig, "--format", "json", fixture],
    { cwd: root, encoding: "utf8" },
  );

  if (result.error) throw result.error;

  assert.ok(result.status === 0 || result.status === 1, result.stderr);

  return resultSchema.parse(JSON.parse(result.stdout)).diagnostics;
}

try {
  writeFileSync(
    lintConfig,
    JSON.stringify({
      plugins: ["oxc"],
      categories: { correctness: "off" },
      jsPlugins: [{ name: "anti-slop", specifier: join(root, "tools/oxlint/index.ts") }],
      rules: { ...rules, [nativeRule]: "error" },
    }),
  );

  const invalid = lint(
    `import { vi } from "vitest";

type User = { id: string };
declare const input: unknown;
const user = input as object as User;
function receive(value: unknown) {}
function load(): unknown { return input; }
type ExternalValue = unknown;
function accept(value: object) {}
type Metadata = Record<string, unknown>;
const known = { id: "example" };
const widened: unknown = known;
const asserted = widened as User;
const options = { ...(true ? { enabled: true } : {}) };
Reflect.get(known, "id");
Reflect.apply(() => 1, null, []);
if (typeof input === "string") { console.log(input); }
interface UserShape { id: string; }
const values: number[] = [1, 2];
const filtered = values.filter(Boolean).map(String);
const copied = values.reduce((acc, value) => acc.concat([value]), []);
const spread = values.reduce((acc, value) => [...acc, value], []);
vi.mock("./dependency");
`,
    "invalid.ts",
  );

  const detected = new Set(invalid.map((diagnostic) => diagnostic.code));

  for (const name of ruleNames) {
    assert.ok(detected.has(`anti-slop(${name})`), `${name} did not reject its fixture`);
  }

  assert.ok(detected.has("oxc(no-accumulating-spread)"));

  const vitePlusMocks = lint(
    `import { vi as testing } from "vite-plus/test";

testing.mock("./dependency");

testing["doMock"]("./dependency");

testing.unstable_mockModule("./dependency", () => ({}));
`,
    "vite-plus-mocks.ts",
  );

  assert.equal(
    vitePlusMocks.filter((diagnostic) => diagnostic.code === "anti-slop(no-module-mocking)").length,
    3,
    "Vite+ test imports, aliases, and computed mock calls must remain covered",
  );

  assert.deepEqual(
    lint('const vi = { mock: (_path: string) => {} };\n\nvi.mock("./local");\n', "local-mock.ts"),
    [],
    "Unrelated local methods named mock are not framework module mocks",
  );

  assert.deepEqual(
    lint(
      "export function add(left: number, right: number): number {\n  return left + right;\n}\n",
      "valid.ts",
    ),
    [],
  );

  console.log(
    "Lint policy smoke test passed: all 18 generic rules and the native companion reject violations; valid code passes.",
  );
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
