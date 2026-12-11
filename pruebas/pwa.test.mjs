import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";

const web = new URL("../", import.meta.url);
const leer = (r) => readFileSync(new URL(r, web), "utf8");

test("el service worker precachea todos los archivos de la app", () => {
  const sw = leer("sw.js");
  const lista = JSON.parse(sw.match(/const ARCHIVOS = (\[[\s\S]*?\]);/)[1].replace(/,\s*\]/, "]").replace(/'/g, '"'));
  const esperados = ["index.html", "manifest.webmanifest",
    ...readdirSync(new URL("src/", web)).map((f) => `src/${f}`),
    ...readdirSync(new URL("iconos/", web)).map((f) => `iconos/${f}`)];
  for (const f of esperados) assert.ok(lista.includes(f), `falta en sw.js: ${f}`);
  for (const f of lista) if (f !== "./") assert.ok(existsSync(new URL(f, web)), `no existe: ${f}`);
});

test("el manifiesto es instalable", () => {
  const m = JSON.parse(leer("manifest.webmanifest"));
  assert.equal(m.display, "standalone");
  assert.ok(m.name && m.short_name && m.start_url);
  const tam = m.icons.map((i) => i.sizes);
  assert.ok(tam.includes("192x192") && tam.includes("512x512"));
  assert.ok(m.icons.some((i) => i.purpose === "maskable"));
  for (const i of m.icons) assert.ok(existsSync(new URL(i.src, web)), i.src);
  assert.match(leer("index.html"), /rel="manifest"/);
  assert.match(leer("index.html"), /rel="apple-touch-icon"/);
});
