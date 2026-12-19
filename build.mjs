import { build } from "esbuild";
import { writeFileSync } from "node:fs";
await build({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  minify: true,
  outdir: "dist",
  loader: { ".gs": "text", ".woff2": "file", ".woff": "file" },
  target: "es2022",
});
writeFileSync(
  "dist/index.html",
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>beaver</title><link rel="stylesheet" href="./main.css"></head><body><div id="root"></div><script src="./main.js"></script></body></html>',
);
