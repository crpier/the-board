// Export only the runtime projection of a freshly converted snapshot, never
// the SQLite archive, source paths, session material or transient job state.
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { bridge } from "./web/bridge.mjs";

const offline = bridge(
  new WebAssembly.Module(readFileSync(new URL("offline/convert.wasm", import.meta.url))),
);

const plan = (...args) => offline("d1", ...args);
const tables = JSON.parse(plan("tables"));

// An equal row count is not enough: an audience or owner change is data loss.
// Compare in primary key order without logging rows or collecting them in JS.
export function compareRuntime(source, target) {
  const counts = {};

  for (const table of tables) {
    const keys = target.prepare(plan("keys", table)).all();

    const query = plan("compare", table, keys.map(({ name }) => name).join(","));
    const incoming = target.prepare(query).iterate();
    let count = 0;

    for (const row of source.prepare(query).iterate()) {
      if (!isDeepStrictEqual(row, incoming.next().value))
        throw Error(`Transfer mismatch in ${table}`);
      count++;
    }

    if (!incoming.next().done) throw Error(`Extra rows in ${table}`);
    counts[table] = count;
  }

  return counts;
}

export function exportD1(db, destination) {
  const schema = readFileSync(new URL("schema.sql", import.meta.url), "utf8");
  const target = new DatabaseSync(":memory:");

  try {
    target.exec(schema);

    for (const [sql, message] of JSON.parse(plan("checks"))) {
      if (db.prepare(sql).get()) throw Error(message);
    }

    const fd = openSync(destination, "wx", 0o600);

    try {
      writeFileSync(fd, schema + "\n");

      for (const table of tables) {
        const columns = target
          .prepare(plan("schema", table))
          .columns()
          .map((column) => column.name)
          .join(",");

        const rows = db.prepare(plan("select", table, columns));
        rows.setReturnArrays(true);

        for (const row of rows.iterate()) {
          // JSON would silently turn nonfinite SQLite numbers into null.
          if (row.includes(Infinity) || row.includes(-Infinity) || row.includes(NaN))
            throw Error("Unsupported D1 value");
          const sql = plan("insert", table, columns, JSON.stringify(row));

          if (!sql.startsWith("INSERT")) throw Error(sql);
          target.exec(sql);
          writeFileSync(fd, sql);
        }
      }

      return compareRuntime(db, target);
    } catch (error) {
      unlinkSync(destination);
      throw error;
    } finally {
      closeSync(fd);
    }
  } finally {
    target.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error("Usage: node d1.mjs SNAPSHOT.sqlite NEW.sql");
  const db = new DatabaseSync(process.argv[2], { readOnly: true });

  try {
    exportD1(db, process.argv[3]);
  } finally {
    db.close();
  }
}
