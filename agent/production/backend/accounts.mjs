import { HttpError, text } from "./rules.mjs";
import { argon2idAsync } from "@noble/hashes/argon2.js";

const AUTH_COOKIE = "__Host-expense-session";
const SESSION_SECONDS = 8 * 3600;
const INVITE_SECONDS = 72 * 3600;
const clock = () => Math.floor(Date.now() / 1000);
const authSql = (db, query, ...params) => db.prepare(query).bind(...params);
const authOne = (db, query, ...params) => authSql(db, query, ...params).first();
const bytes = (value) => new TextEncoder().encode(value);
const hex = (value) =>
  Array.from(new Uint8Array(value), (octet) =>
    octet.toString(16).padStart(2, "0"),
  ).join("");
const unhex = (value) =>
  Uint8Array.from(value.match(/../g), (n) => parseInt(n, 16));
const random = (length) => hex(crypto.getRandomValues(new Uint8Array(length)));
const digest = async (value) =>
  hex(await crypto.subtle.digest("SHA-256", bytes(value)));

function authCheck(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function usernameInput(value) {
  const name = text(value, "用户名", 32).toLowerCase();
  authCheck(
    /^[a-z][a-z0-9_.-]{2,31}$/.test(name),
    422,
    "用户名须以字母开头，使用 3–32 位字母、数字、点、下划线或短横线。",
  );
  return name;
}

function passwordInput(value, setting) {
  authCheck(
    typeof value === "string" &&
      value.length <= 128 &&
      value.length >= (setting ? 12 : 1),
    422,
    setting ? "请输入 12–128 位密码。" : "请填写用户名和密码。",
  );
  return value;
}

async function passwordDigest(password, salt) {
  return hex(
    await argon2idAsync(bytes(password), unhex(salt), {
      m: 19456,
      t: 2,
      p: 1,
      dkLen: 32,
    }),
  );
}

function equalHash(first, second) {
  let different = 0;
  for (let i = 0; i < 64; i++)
    different |= first.charCodeAt(i) ^ second.charCodeAt(i);
  return different === 0;
}

function cookieValue(req) {
  const match = (req.headers.get("Cookie") || "").match(
    /(?:^|;\s*)__Host-expense-session=([a-f0-9]{64})(?:;|$)/,
  );
  return match?.[1];
}

function cookie(token, maxAge) {
  return `${AUTH_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

async function throttle(req, db, username) {
  const window = Math.floor(clock() / 600);
  await authSql(
    db,
    "DELETE FROM login_throttle WHERE window < ?",
    window - 12,
  ).run();
  const bump = async (key) =>
    authOne(
      db,
      `INSERT INTO login_throttle(key,window,count) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window=excluded.window THEN min(count+1,10000) ELSE 1 END,
    window=excluded.window RETURNING count`,
      key,
      window,
    );
  const ip = req.headers.get("CF-Connecting-IP") || "default";
  const address = await bump("ip:" + (await digest(ip)));
  authCheck(address.count <= 50, 429, "尝试次数过多，请十分钟后重试。");
  const account = await bump("account:" + (await digest(username)));
  authCheck(account.count <= 10, 429, "尝试次数过多，请十分钟后重试。");
}

async function sessionHeader(db, id) {
  const token = random(32);
  const expires = clock() + SESSION_SECONDS;
  await db.batch([
    authSql(db, "DELETE FROM local_sessions WHERE expires <= ?", clock()),
    authSql(
      db,
      "INSERT INTO local_sessions(token_digest,principal_id,expires) VALUES(?,?,?)",
      await digest(token),
      id,
      expires,
    ),
  ]);
  return cookie(token, SESSION_SECONDS);
}

export async function localUser(req, env) {
  const token = cookieValue(req);
  if (!token) return null;
  const person = await authOne(
    env.DB,
    `SELECT m.identity_id AS id,m.name,m.role,m.department,a.username
    FROM local_sessions s JOIN members m ON m.identity_id=s.principal_id JOIN local_accounts a ON a.principal_id=m.identity_id
    WHERE s.token_digest=? AND s.expires>? AND m.active=1`,
    await digest(token),
    clock(),
  );
  return person ? { ...person, auth: "password" } : null;
}

export async function passwordAction(req, env, operation, body) {
  const db = env.DB;
  if (operation === "logout") {
    const token = cookieValue(req);
    if (token)
      await authSql(
        db,
        "DELETE FROM local_sessions WHERE token_digest=?",
        await digest(token),
      ).run();
    return cookie("", 0);
  }
  const name = usernameInput(body.username);
  const pass = passwordInput(body.password, operation === "activate");
  await throttle(req, db, name);
  const account = await authOne(
    db,
    `SELECT a.*,m.active FROM local_accounts a JOIN members m ON m.identity_id=a.principal_id WHERE a.username=?`,
    name,
  );
  if (operation === "activate") {
    const code =
      typeof body.code === "string"
        ? body.code.toLowerCase().replace(/[\s-]/g, "")
        : "";
    authCheck(/^[a-f0-9]{24}$/.test(code), 422, "请输入有效的一次性激活码。");
    const codeDigest = await digest(code);
    authCheck(
      account?.active &&
        account.invite_digest === codeDigest &&
        account.invite_expires > clock(),
      401,
      "用户名或激活码无效，或激活码已失效。",
    );
    const salt = random(16);
    const hashed = await passwordDigest(pass, salt);
    const updated = await authOne(
      db,
      `UPDATE local_accounts SET salt=?,digest=?,invite_digest=NULL,invite_expires=NULL
      WHERE username=? AND invite_digest=? AND invite_expires>? AND EXISTS(SELECT 1 FROM members WHERE identity_id=principal_id AND active=1)
      RETURNING principal_id`,
      salt,
      hashed,
      name,
      codeDigest,
      clock(),
    );
    authCheck(updated, 409, "激活状态已更新，请重新登录。");
    return sessionHeader(db, updated.principal_id);
  }
  const candidate = await passwordDigest(
    pass,
    account?.salt || "ab".repeat(16),
  );
  authCheck(
    equalHash(candidate, account?.digest || "0".repeat(64)) &&
      account?.active &&
      account.digest,
    401,
    "用户名或密码不正确。",
  );
  return sessionHeader(db, account.principal_id);
}

export async function enableOwnerPassword(db, actor, body) {
  authCheck(
    actor.auth === "site" && actor.owner,
    403,
    "请先使用站点所有者账号确认身份。",
  );
  const name = usernameInput(body.username);
  const pass = passwordInput(body.password, true);
  const salt = random(16);
  const hash = await passwordDigest(pass, salt);
  const email = `owner-${await digest(actor.id)}@workspace.invalid`;
  const existing = await authOne(
    db,
    "SELECT username FROM local_accounts WHERE principal_id=?",
    actor.id,
  );
  if (existing) {
    authCheck(
      name === existing.username,
      409,
      "请使用已有的管理员用户名重设密码。",
    );
    await db.batch([
      authSql(
        db,
        "UPDATE local_accounts SET salt=?,digest=? WHERE principal_id=?",
        salt,
        hash,
        actor.id,
      ),
      authSql(db, "DELETE FROM local_sessions WHERE principal_id=?", actor.id),
    ]);
    return name;
  }
  const result = await db.batch([
    authSql(
      db,
      `INSERT INTO members(email,identity_id,name,department,role,active) VALUES(?,?,?,'','admin',1)
      ON CONFLICT(identity_id) DO NOTHING`,
      email,
      actor.id,
      actor.name,
    ),
    authSql(
      db,
      `INSERT OR IGNORE INTO local_accounts(username,principal_id,salt,digest) VALUES(?,?,?,?)`,
      name,
      actor.id,
      salt,
      hash,
    ),
  ]);
  authCheck(
    result[1].meta.changes === 1,
    409,
    "该用户名已存在，或管理员已设置用户名。",
  );
  return name;
}

export async function updateLocalAccount(db, actor, body, record) {
  const name = usernameInput(body.username);
  const personId = record?.identity_id || crypto.randomUUID();
  const invite = !record || body.reset === true ? random(12) : null;
  authCheck(personId !== actor.id, 409, "请由其他管理员调整此账号。");
  let action;
  if (invite) {
    const codeDigest = await digest(invite);
    const expires = clock() + INVITE_SECONDS;
    action = record
      ? authSql(
          db,
          "UPDATE local_accounts SET invite_digest=?,invite_expires=?,salt=NULL,digest=NULL WHERE username=? AND principal_id=?",
          codeDigest,
          expires,
          name,
          personId,
        )
      : authSql(
          db,
          "INSERT INTO local_accounts(username,principal_id,invite_digest,invite_expires) VALUES(?,?,?,?)",
          name,
          personId,
          codeDigest,
          expires,
        );
  }
  const member = record
    ? authSql(
        db,
        "UPDATE members SET name=?,department=?,role=?,active=? WHERE identity_id=?",
        body.name,
        body.department,
        body.role,
        Number(body.active),
        personId,
      )
    : authSql(
        db,
        "INSERT INTO members(email,identity_id,name,department,role,active) VALUES(?,?,?,?,?,?)",
        `${personId}@workspace.invalid`,
        personId,
        body.name,
        body.department,
        body.role,
        Number(body.active),
      );
  await db.batch([
    member,
    ...(action ? [action] : []),
    authSql(db, "DELETE FROM local_sessions WHERE principal_id=?", personId),
    authSql(
      db,
      "INSERT INTO audit(at,actor,action,object_id) VALUES(?,?,?,?)",
      new Date().toISOString(),
      actor.id,
      "member_config",
      personId,
    ),
  ]);
  return { username: name, code: invite?.match(/.{1,6}/g).join("-") || null };
}
