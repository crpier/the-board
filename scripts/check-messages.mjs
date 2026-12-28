import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { bridge, InvalidMessage } from "../board-blood/web/bridge.mjs";

const root = new URL("../board-blood/", import.meta.url);
const modules = new Map();
const checked = new Set();

// A module's host selects its Wasm target; never try other dispatchers until
// one accepts the name. The share receiver uses a separate legacy ABI.
function target(path) {
  if (path === "web/creator.mjs") return "dist/canvas.wasm";

  if (path === "web/uploads.mjs" || path === "web/storage.mjs") return "dist/uploads.wasm";

  return path.startsWith("web/") ? "dist/board.wasm" : "server/worker.wasm";
}

function check(path, node, source) {
  const wasm = target(path);
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
  const location = `${path}:${line + 1}`;
  const [name] = node.arguments;

  if (
    node.arguments.length !== 2 ||
    !ts.isStringLiteral(name) ||
    node.arguments.some(ts.isSpreadElement)
  )
    throw Error(`${location}: expected .message("operation", input)`);

  const key = `${wasm}:${name.text}`;

  if (checked.has(key)) return;

  if (!modules.has(wasm))
    modules.set(wasm, bridge(new WebAssembly.Module(readFileSync(new URL(wasm, root)))));

  // Null cannot supply any native capabilities. A known operation rejects it
  // or returns a domain response. Unknown operations produce no Wasm reply.
  try {
    modules.get(wasm).message(name.text, null);
  } catch (error) {
    if (!(error instanceof InvalidMessage))
      throw Error(`${location}: check ${key}`, { cause: error });
  }

  checked.add(key);
}

for (const path of globSync(["*.mjs", "web/*.mjs"], {
  cwd: fileURLToPath(root),
  exclude: ["verify*.mjs"],
})) {
  const text = readFileSync(new URL(path, root), "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "message"
    )
      check(path, node, source);
    ts.forEachChild(node, visit);
  }

  visit(source);
}

console.log(`Checked ${checked.size} message names across ${modules.size} Wasm targets.`);
