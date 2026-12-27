import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const data = { ...JSON.parse(read("mock/fixtures/recorded.json")) };
Object.assign(data.models, JSON.parse(read("mock/fixtures/additional.json")));
const packed = zlib
  .gzipSync(JSON.stringify(data), { level: 9 })
  .toString("base64");
const behavior = read("mock/workbench.js").replace("__ENHANCEMENTS__", () =>
  read("mock/sessions.js"),
);
const fragment = read("mock/template.html")
  .replace("__FIXTURES__", packed)
  .replace("__CORE__", () => read("mock/core.js"))
  .replace("__BEHAVIOR__", () => behavior);
if (Buffer.byteLength(fragment) > 1_000_000)
  throw Error("Inline review exceeds its size budget");
fs.mkdirSync(path.join(root, "dist"), { recursive: true });
fs.writeFileSync(path.join(root, "dist/compact-dock.html"), fragment);
fs.writeFileSync(
  path.join(root, "dist/index.html"),
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clafer Workbench · parity review</title><style>body{margin:0}html{color-scheme:light dark}</style></head><body>' +
    fragment +
    "</body></html>",
);
console.log("Built standalone and inline parity review.");
