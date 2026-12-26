import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await build({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  loader: { ".png": "dataurl" },
  outfile: "dist/app.js",
  minify: true,
  format: "iife",
  jsx: "automatic",
  target: "safari15",
  legalComments: "eof",
});
await copyFile("src/index.html", "dist/index.html");
await copyFile("src-tauri/icons/icon.png", "dist/icon.png");
