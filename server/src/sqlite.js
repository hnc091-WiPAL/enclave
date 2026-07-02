/* Thin better-sqlite3-compatible wrapper over Node's built-in SQLite
 * (node:sqlite, stable in Node 24). Removes the native-module build step
 * entirely — no node-gyp, no prebuilt binaries, no compiler needed.
 * Supports the API surface this project uses: pragma/exec/prepare and
 * statement run/get/all with positional or @named (bare-key) parameters. */
import { DatabaseSync } from "node:sqlite";

class Statement {
  constructor(stmt) {
    this.stmt = stmt;
  }
  #fix(args) {
    // better-sqlite3 accepts bare-keyed objects for @named params and
    // tolerates undefined; node:sqlite wants nulls.
    return args.map((a) =>
      a && typeof a === "object" && !Array.isArray(a)
        ? Object.fromEntries(
            Object.entries(a).map(([k, v]) => [k, v === undefined ? null : v])
          )
        : a
    );
  }
  run(...args) {
    return this.stmt.run(...this.#fix(args));
  }
  get(...args) {
    return this.stmt.get(...this.#fix(args));
  }
  all(...args) {
    return this.stmt.all(...this.#fix(args));
  }
}

export default class Database {
  constructor(file) {
    this.db = new DatabaseSync(file);
  }
  pragma(setting) {
    this.db.exec("PRAGMA " + setting);
  }
  exec(sql) {
    this.db.exec(sql);
  }
  prepare(sql) {
    return new Statement(this.db.prepare(sql));
  }
  close() {
    this.db.close();
  }
}
