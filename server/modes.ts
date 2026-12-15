import { DatabaseSync } from "node:sqlite";
import { openSync, closeSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mode, modesSchema, type AuthMode } from "../shared/rpc";

export function openModes(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "modes.sqlite");
  closeSync(openSync(file, "a", 0o600));
  const db = new DatabaseSync(file);
  try {
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (version === 0) {
      let entries: Record<string, AuthMode> = {};
      try {
        entries = modesSchema.parse(
          JSON.parse(readFileSync(join(dir, "modes.json"), "utf8"))
        );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      db.exec(
        "BEGIN IMMEDIATE; CREATE TABLE modes(agent TEXT PRIMARY KEY, choice TEXT NOT NULL) WITHOUT ROWID"
      );
      const add = db.prepare("INSERT INTO modes VALUES(?,?)");
      for (const [agent, choice] of Object.entries(entries))
        add.run(agent, choice);
      db.exec("PRAGMA user_version=1; COMMIT");
    } else if (version !== 1) throw Error("Unsupported mode database version");
    const get = db.prepare("SELECT choice FROM modes WHERE agent=?");
    const save = db.prepare("INSERT OR REPLACE INTO modes VALUES(?,?)");
    const drop = db.prepare("DELETE FROM modes WHERE agent=?");
    return {
      get(id: string) {
        const row = get.get(id);
        return row ? mode.parse(row.choice) : undefined;
      },
      set(id: string, value: AuthMode | undefined) {
        if (value) save.run(id, value);
        else drop.run(id);
      },
      all() {
        return Object.fromEntries(
          db
            .prepare("SELECT * FROM modes")
            .all()
            .map((r) => [String(r.agent), mode.parse(r.choice)])
        );
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
