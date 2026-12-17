import { createServer } from "node:http";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import worker from "./dist/server/index.js";
import { makeOllamaAdvisor } from "./backend/advisor.mjs";
import { openStorage } from "./storage.mjs";

// SQLite and receipts must live on persistent storage.
const directory = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.EXPENSE_DATA_DIR;
if (!directory) throw new Error("Mount a persistent data directory before starting.");
const advise = makeOllamaAdvisor({
  model: process.env.EXPENSE_OLLAMA_MODEL,
  origin: process.env.EXPENSE_OLLAMA_URL || undefined,
});
process.umask(0o077);
const { DB, BUCKET, close } = openStorage(directory, process.env.EXPENSE_OWNER_INVITE_SHA256);
const env = { DB, BUCKET, PASSWORD_ONLY: true, advise, DEMO: process.env.EXPENSE_DEMO === "1" };
const railway = process.env.RAILWAY_PUBLIC_DOMAIN;
const port = Number(process.env.PORT || 3000);
const origin = new URL(process.env.EXPENSE_PUBLIC_ORIGIN ||
  (railway ? `https://${railway}` : `http://localhost:${port}`)).origin;

const forwardedHeaders = ["content-type", "content-length", "origin", "cookie", "x-filename"];
const limitedPaths = new Set(["/api/auth/login", "/api/auth/activate"]);
let runningPasswordRequests = 0;

const server = createServer({ requestTimeout: 30000 }, async (incoming, outgoing) => {
  let limited = false;
  try {
    const url = new URL(incoming.url, origin);
    if (!incoming.url.startsWith("/") || url.origin !== origin) {
      outgoing.writeHead(400).end();
      return;
    }
    const headers = new Headers();
    for (const name of forwardedHeaders) {
      const value = incoming.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    // Railway's edge provides X-Real-IP. The worker ignores external identity headers.
    const client = railway ? incoming.headers["x-real-ip"] : incoming.socket.remoteAddress;
    if (typeof client === "string" && isIP(client)) headers.set("CF-Connecting-IP", client);
    if (incoming.method === "POST" && limitedPaths.has(url.pathname)) {
      if (runningPasswordRequests >= 2) {
        outgoing.writeHead(503, { "Cache-Control": "no-store", "Retry-After": 2 })
          .end("登录繁忙，请稍后重试。");
        return;
      }
      runningPasswordRequests++;
      limited = true;
    }
    const body = !["GET", "HEAD"].includes(incoming.method) && Readable.toWeb(incoming);
    const request = new Request(url, {
      method: incoming.method,
      headers,
      ...(body ? { body, duplex: "half" } : {}),
    });
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch (error) {
    if (!outgoing.headersSent) outgoing.writeHead(500, { "Cache-Control": "no-store" }).end();
    else outgoing.destroy();
    if (!incoming.destroyed) incoming.destroy();
    if (error.code !== "ERR_STREAM_PREMATURE_CLOSE")
      console.error("expense_workspace_http_error", error.name);
  } finally {
    if (limited) runningPasswordRequests--;
  }
});

const bind = process.env.IP || "0.0.0.0";
server.listen(port, bind, () => {
  console.info(`报销审核工作台已启动 · ${origin}（监听 ${bind}）`);
  if (advise) console.info("Ollama 复核建议已配置，实际连通性由调用结果确认。");
});
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  server.close(close);
};
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, shutdown);
