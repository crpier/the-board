// Export only the runtime projection of a freshly converted snapshot, never
// the SQLite archive, source paths, session material or transient job state.
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

// Parents before children. Seed registry before the post insert trigger runs.
const tables = [
  "users",
  "registry",
  "memes",
  "templates",
  "reports",
  "comparisons",
  "similar",
  "retired",
];

function literal(value) {
  if (value === null) return "NULL";

  // Avoid SQL file splitters interpreting punctuation, comments and newlines.
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Preserve SQLite TEXT affinity even for numeric strings.
  if (typeof value === "string") return `CAST(X'${Buffer.from(value).toString("hex")}' AS TEXT)`;

  if (Number.isFinite(value)) return String(value);
  throw Error("Unsupported D1 value");
}

// An equal row count is not enough: an audience or owner change is data loss.
// Compare in primary key order without logging rows or collecting them in JS.
export function compareRuntime(source, target) {
  const counts = {};

  for (const table of tables) {
    const keys = target
      .prepare(`SELECT name FROM pragma_table_info('${table}') WHERE pk>0 ORDER BY pk`)
      .all();

    const query = `SELECT * FROM ${table} ORDER BY ${keys.map(({ name }) => name).join(",")}`;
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

    if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("Orphaned content");

    if (
      db
        .prepare("SELECT 1 FROM users WHERE google_sub IS NULL OR trim(google_sub)='' LIMIT 1")
        .get()
    )
      throw Error("Reconcile unmapped Google identities first");
    const fd = openSync(destination, "wx", 0o600);

    try {
      writeFileSync(fd, schema + "\n");

      for (const table of tables) {
        const columns = target
          .prepare(`SELECT * FROM ${table}`)
          .columns()
          .map((column) => column.name)
          .join(",");

        const rows = db.prepare(`SELECT ${columns} FROM ${table}`);
        rows.setReturnArrays(true);

        for (const row of rows.iterate()) {
          const sql = `INSERT INTO ${table}(${columns}) VALUES(${row.map(literal).join(",")});\n`;

          if (Buffer.byteLength(sql) > 100000)
            throw Error(`Statement exceeds D1 limit in ${table}`);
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
