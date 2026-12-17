import { mkdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const migrations = [
  "0000_expense_workspace.sql",
  "0001_password_accounts.sql",
  "0002_review_priority.sql",
];
const ownerId = "local-workspace-owner";
const ownerEmail = "owner@workspace.invalid";

export function openStorage(directory, inviteDigest) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(resolve(directory, "workspace.sqlite"), {
    timeout: 5000,
  });
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");

  function transaction(run) {
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }

  try {
    transaction(() => {
      const { user_version: version } = database.prepare("PRAGMA user_version").get();
      if (version > migrations.length)
        throw new Error("The workspace database was created by a newer release.");
      for (const name of migrations.slice(version)) {
        database.exec(readFileSync(new URL(`./drizzle/${name}`, import.meta.url), "utf8"));
      }
      database.exec(`PRAGMA user_version = ${migrations.length}`);
      const owner = database.prepare(
        "SELECT digest, invite_digest FROM local_accounts WHERE principal_id = ?",
      ).get(ownerId);
      if (owner?.digest || (owner && !inviteDigest)) return;
      if (!/^[a-f0-9]{64}$/.test(inviteDigest ?? ""))
        throw new Error("Set EXPENSE_OWNER_INVITE_SHA256 to initialize the workspace.");
      const expires = Math.floor(Date.now() / 1000) + 72 * 3600;
      if (owner) {
        if (owner.invite_digest !== inviteDigest) {
          database.prepare(
            "UPDATE local_accounts SET invite_digest = ?, invite_expires = ? WHERE principal_id = ?",
          ).run(inviteDigest, expires, ownerId);
        }
        return;
      }
      database.prepare(
        "INSERT INTO members(email,identity_id,name,department,role,active) VALUES (?, ?, '系统管理员', '管理', 'admin', 1)",
      ).run(ownerEmail, ownerId);
      database.prepare(
        "INSERT INTO local_accounts(username,principal_id,invite_digest,invite_expires) VALUES ('admin',?,?,?)",
      ).run(ownerId, inviteDigest, expires);
    });
  } catch (error) {
    database.close();
    throw error;
  }

  return {
    DB: {
      prepare(query) {
        const statement = database.prepare(query);
        return {
          bind(...args) {
            return {
              async first() {
                return statement.get(...args) ?? null;
              },
              async all() {
                return { results: statement.all(...args) };
              },
              run() {
                return { meta: { changes: Number(statement.run(...args).changes) } };
              },
            };
          },
        };
      },
      async batch(statements) {
        return transaction(() => statements.map((statement) => statement.run()));
      },
    },
    BUCKET: attachmentStore(resolve(directory, "attachments")),
    close: () => database.close(),
  };
}

function attachmentStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  function filePath(key) {
    if (!/^[a-f0-9-]{36}\/[a-f0-9-]{36}$/.test(key))
      throw new Error("Invalid attachment key.");
    return resolve(directory, key);
  }
  return {
    async put(key, content) {
      const [claim] = key.split("/");
      const file = filePath(key);
      await mkdir(resolve(directory, claim), { recursive: true, mode: 0o700 });
      await writeFile(file, content, { flag: "wx", mode: 0o600, flush: true });
    },
    async get(key) {
      try {
        return { body: await readFile(filePath(key)) };
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async delete(key) {
      try {
        await unlink(filePath(key));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    },
  };
}
