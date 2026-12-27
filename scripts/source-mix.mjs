// A stable approximation for comparing migrations, not language detection or
// a measure of behavior. Measure the tracked sources, never generated assets.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";

const files = execFileSync("git", ["ls-files", "-z", "--", "board-blood", "board-codec"], {
  encoding: "utf8",
}).split("\0");

const counts = Object.fromEntries(
  ["blood", "mjs", "css", "sql", "html"].map((language) => [language, { lines: 0, bytes: 0 }]),
);

for (const path of files) {
  const language = extname(path).slice(1);

  if (!Object.hasOwn(counts, language)) continue;

  if (["package.blood", "workspace.blood"].includes(basename(path))) continue;

  if (
    /^board-blood\/(?:verify|stage-|smoke-|offline\/|preview\.|conversion\.|corpus\.|projection\.|rehearse\.|upgrade-)/.test(
      path,
    )
  )
    continue;

  // Blood tests and their closing braces start in column zero. Counting
  // indented braces would accidentally include the tails of nested tests.
  let testing = false;

  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (language === "blood" && line.startsWith('test "')) testing = true;

    if (testing) {
      if (line.startsWith("}")) testing = false;
      continue;
    }

    if (!line.trim() || /^\s*(?:\/\/|\/\*|\* |\*\/|<!--|-- )/.test(line)) continue;
    counts[language].lines++;
    counts[language].bytes += Buffer.byteLength(line);
  }

  if (testing) throw Error(`Unrecognized test layout in ${path}`);
}

console.table(counts);

for (const unit of ["lines", "bytes"]) {
  const blood = counts.blood[unit];
  const code = blood + counts.mjs[unit];
  const total = Object.values(counts).reduce((sum, row) => sum + row[unit], 0);
  const share = (size) => `${((100 * blood) / size).toFixed(2)}%`;
  console.log(
    `Blood by ${unit}: ${share(code)} of Blood + JS; ${share(total)} including CSS, SQL and HTML`,
  );
}
