import { build, context } from "esbuild";
import { mkdir, cp, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { buildVersion } from "./build-version.js";
const buildLabel = buildVersion(new URL("../", import.meta.url));
const options = {
  entryPoints: ["src/app.js", "src/worker.js"],
  bundle: true,
  format: "esm",
  outdir: "dist",
  target: ["safari17", "chrome120", "firefox120"],
  sourcemap: true,
};
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
const escapeHTML = (value) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
await writeFile(
  "dist/index.html",
  (await readFile("public/index.html", "utf8")).replace(
    "__BUILD_VERSION__",
    escapeHTML(buildLabel),
  ),
);
await cp(
  "node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm",
  "dist/sqlite3.wasm",
);
await build(options);
const assets = [
  "index.html",
  "app.js",
  "worker.js",
  "style.css",
  "sqlite3.wasm",
  "manifest.webmanifest",
  "icon.svg",
];
const hash = createHash("sha256");
const hashes = {};
for (const name of assets) {
  const content = await readFile(`dist/${name}`);
  hash.update(content);
  hashes[name] = createHash("sha256").update(content).digest("hex");
}
const version = hash.digest("hex").slice(0, 16);
const sw = (await readFile("src/sw.js", "utf8"))
  .replace("__VERSION__", version)
  .replace("__ASSETS__", JSON.stringify(assets))
  .replace("__HASHES__", JSON.stringify(hashes));
await writeFile("dist/sw.js", sw);
if (process.argv.includes("--serve")) {
  const ctx = await context(options);
  await ctx.watch();
  const { port } = await ctx.serve({
    servedir: "dist",
    port: Number(process.env.PORT || 8080),
    host: "127.0.0.1",
  });
  console.log(`Sticky: http://127.0.0.1:${port}`);
}
