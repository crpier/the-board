import { globSync, readFileSync, writeFileSync } from "node:fs";

import { minifySync } from "vite-plus";

// Keep module URLs stable for dynamic imports and the installed share worker.
for (const path of globSync("dist/**/*.mjs")) {
  if (path === "dist/blood-dom.mjs") continue;
  const { code, errors } = minifySync(path, readFileSync(path, "utf8"));

  if (errors.length) throw Error(errors[0].message);
  writeFileSync(path, code);
}
