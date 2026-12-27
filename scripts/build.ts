import { build } from "esbuild";
import { mkdir, writeFile, copyFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await build({ entryPoints: ["src/shell/main.ts"], bundle: true, outfile: "dist/main.js", platform: "browser", target: "es2022", format: "iife", minify: true });
await writeFile("dist/index.html", '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clafer Workbench</title><link rel="stylesheet" href="/assets/main.css"></head><body><div id="app"></div><script defer src="/assets/main.js"></script></body></html>');

await copyFile("THIRD_PARTY_NOTICES.md", "dist/THIRD_PARTY_NOTICES.txt");
