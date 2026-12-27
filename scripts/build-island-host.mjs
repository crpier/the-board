// Run after build.sh verifies the pinned upstream source. Expose one private
// command number to the mounting caller without changing standard commands.
import { readFileSync, writeFileSync } from "node:fs";

import { minifySync } from "vite-plus";

const source = readFileSync(".wrangler/upstream/js/blood-dom.js", "utf8");

const host = source.replace("initialOutCap = 4096", "onCommand, initialOutCap = 4096").replace(
  "switch (kind) {\n      case 1: { // CMD_RAF",
  `switch (kind) {
      case 128: return onCommand?.(JSON.parse(td.decode(payload)), reqId);
      case 1: { // CMD_RAF`,
);

if (!host.includes("onCommand,") || !host.includes("case 128:"))
  throw Error("Unexpected blood-dom host");

const { code, errors } = minifySync("blood-dom.js", host);

if (errors.length) throw Error(errors[0].message);

writeFileSync("../board-blood/dist/blood-dom.mjs", code);
