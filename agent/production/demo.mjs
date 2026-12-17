import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.env.EXPENSE_DEMO_PORT || 3080);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("EXPENSE_DEMO_PORT 应是 1024–65535 之间的整数。");
const origin = `http://127.0.0.1:${port}`;
const directory = await mkdtemp(join(tmpdir(), "expense-demo-"));
const invite = randomBytes(12).toString("hex");
const password = randomBytes(15).toString("base64url");
const env = {
  ...process.env,
  EXPENSE_DATA_DIR: directory,
  EXPENSE_OWNER_INVITE_SHA256: createHash("sha256").update(invite).digest("hex"),
  EXPENSE_PUBLIC_ORIGIN: origin,
  EXPENSE_DEMO: "1",
  PORT: String(port),
  IP: "127.0.0.1",
};
delete env.RAILWAY_VOLUME_MOUNT_PATH;
delete env.RAILWAY_PUBLIC_DOMAIN;

const child = spawn(process.execPath, ["server.mjs"], { env, stdio: ["ignore", "pipe", "inherit"] });
let listening = false;
createInterface({ input: child.stdout }).on("line", (line) => {
  console.log(line);
  if (line.startsWith("报销审核工作台已启动")) listening = true;
});
const closed = once(child, "close");
const stop = () => child.kill("SIGTERM");
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

async function request(path, data, cookie, filename) {
  const headers = { Origin: origin, Cookie: cookie || "" };
  if (data) headers["Content-Type"] = filename ? "application/octet-stream" : "application/json";
  if (filename) headers["X-Filename"] = filename;
  const response = await fetch(`${origin}/api/${path}`, {
    method: data ? "POST" : "GET",
    headers,
    body: filename ? data : data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`演练初始化失败：${path.split("/")[0]} 返回 HTTP ${response.status}`);
  return {
    data: await response.json(),
    cookie: response.headers.get("Set-Cookie")?.split(";")[0],
  };
}

function receipt(number) {
  const stream = `BT /F1 18 Tf 40 140 Td (Synthetic receipt ${number}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, "0"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(pdf +
    `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${offset} 00000 n \n`).join("")}` +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`);
}

try {
  for (let n = 0; !listening && n < 60 && child.exitCode === null; n++) await delay(80);
  if (!listening || child.exitCode !== null) throw new Error(`演练服务未启动，请检查端口 ${port}。`);
  await request("health");
  const { cookie: admin } = await request("auth/activate", { username: "admin", code: invite, password });
  const accounts = {};
  for (const [role, name] of [["employee", "演示员工"], ["reviewer", "演示审核员"], ["auditor", "演示审计员"]]) {
    const username = `demo-${role}`;
    const { data } = await request("members", { username, name, role, department: "演示研发", active: true }, admin);
    accounts[role] = (await request("auth/activate", { username, code: data.code, password })).cookie;
  }
  const { data: category } = await request("categories", {
    group_name: "差旅交通", name: "市内交通", limit: "300.00", receipt_required: true, active: true,
  }, admin);
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", dateStyle: "short" }).format(new Date());
  const employee = accounts.employee;
  const seed = async (title, amount, invoice, file) => {
    const { data } = await request("claims", {
      title, amount, invoice, expense_date: date, category_id: category.id,
      project: "课程合成样例", merchant: "澄岳演示交通", notes: "仅用于本机测试。",
    }, employee);
    if (file) {
      await request(`claims/${data.id}/attachments`, receipt(file), employee, `demo-receipt-${file}.pdf`);
      await request(`claims/${data.id}/submit`, { version: 2 }, employee);
    }
  };
  await seed("标准单据 · 市内交通", "168.00", "DEMO-TR-005018", "01");
  await seed("超限 · 人工说明后复核", "328.00", "DEMO-TR-029158", "02");
  await seed("完全重复 · 核对同份附件", "168.00", "DEMO-TR-109218", "01");
  await seed("近似票据号 · 核对原票", "168.00", "DEMO-TR-005081", "03");
  await seed("缺少票据 · 待补草稿", "128.00", "", null);
  console.log(`\n本机合成演练已准备好  ${origin}\n用户名  admin / demo-employee / demo-reviewer / demo-auditor\n本轮演练密码  ${password}\n演练结束请按 Ctrl+C。`);
  const [exitCode] = await closed;
  if (exitCode) process.exitCode = exitCode;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  if (child.exitCode === null && child.signalCode === null) stop();
  await closed;
  await rm(directory, { recursive: true, force: true });
}
