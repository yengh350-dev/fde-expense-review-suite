import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { build } from "esbuild";

const project = fileURLToPath(new URL("./", import.meta.url));
const output = resolve(process.argv[2] || resolve(project, "dist/server"));
const files = [
  ["/", "./web/index.html", "text/html; charset=utf-8"],
  ["/workspace.css", "./web/workspace.css", "text/css; charset=utf-8"],
  ["/workspace.js", "./web/workspace.js", "text/javascript; charset=utf-8"],
  ["/receipt-review.jpg", "./web/receipt-review.jpg", "image/jpeg"],
];
const assets = await Promise.all(
  files.map(async ([route, file, type]) => {
    const data = await readFile(resolve(project, file));
    const value = type.startsWith("image/")
      ? `Uint8Array.from(atob(${JSON.stringify(data.toString("base64"))}), c => c.charCodeAt(0))`
      : JSON.stringify(data.toString("utf8"));
    return `${JSON.stringify(route)}: { type: ${JSON.stringify(type)}, body: () => ${value} }`;
  }),
);
const entry = `import { makeWorker } from './backend/worker.mjs';\nexport default makeWorker({${assets.join(",\n")}});\n`;
await mkdir(output, { recursive: true });
await build({
  stdin: {
    contents: entry,
    resolveDir: project,
    sourcefile: "worker-entry.mjs",
  },
  outfile: resolve(output, "index.js"),
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "esm",
  legalComments: "inline",
});
