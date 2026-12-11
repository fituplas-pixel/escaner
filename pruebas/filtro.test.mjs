// Ejecutar desde la raiz: node --test web/pruebas/
import test from "node:test";
import assert from "node:assert/strict";
import { filtrar } from "../src/filtro.js";

// Hoja con sombra en degradado, una franja de texto negro y otra de tinta azul.
function hoja(w = 240, h = 320) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const luz = 0.55 + 0.45 * (x / w + y / h) / 2;
      let rgb = [230, 228, 222];
      if (y >= 100 && y < 104 && x > 30 && x < 210) rgb = [30, 30, 30];
      if (y >= 200 && y < 206 && x > 30 && x < 210) rgb = [40, 80, 190];
      data.set([...rgb.map((v) => v * luz), 255], (y * w + x) * 4);
    }
  }
  return { data, width: w, height: h };
}
const px = (img, out, x, y) => Array.from(out.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));

test("quita la sombra: el papel sale blanco en la zona clara y en la oscura", () => {
  const img = hoja(), out = filtrar(img);
  for (const [x, y] of [[10, 10], [230, 310], [120, 150]]) assert.ok(px(img, out, x, y).every((v) => v >= 240), `${x},${y}`);
});

test("texto negro en negro y gris; tinta azul conserva el color", () => {
  const img = hoja(), out = filtrar(img);
  const texto = px(img, out, 120, 102), azul = px(img, out, 120, 203);
  assert.ok(texto.every((v) => v < 80), `texto ${texto}`);
  assert.ok(Math.max(...texto) - Math.min(...texto) < 10, "texto sin color");
  assert.ok(azul[2] - azul[0] > 40, `azul ${azul}`);
});

test("color_tinta=0 deja todo en gris", () => {
  const img = hoja(), out = filtrar(img, { color_tinta: 0 });
  const azul = px(img, out, 120, 203);
  assert.ok(Math.max(...azul) - Math.min(...azul) <= 1, `azul ${azul}`);
});

test("alfa opaco y tamano conservado", () => {
  const img = hoja(50, 40), out = filtrar(img);
  assert.equal(out.length, 50 * 40 * 4);
  assert.ok(out.every((v, i) => i % 4 !== 3 || v === 255));
});

// Hoja blanca uniforme con elementos pintados (RGB) en rectangulos [x0, y0, x1, y1).
function lamina(w, h, elementos) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([228, 226, 220, 255], i * 4);
  for (const [x0, y0, x1, y1, rgb] of elementos) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([...rgb, 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}
const gris = (img, out, x, y) => px(img, out, x, y).reduce((a, b) => a + b) / 3;

test("motas: borra la aislada, conserva el punto junto a la letra y la de color", () => {
  const img = lamina(400, 400, [
    [100, 100, 102, 102, [60, 60, 60]],      // mota aislada de 2x2
    [200, 200, 260, 206, [30, 30, 30]],      // "letra"
    [262, 202, 264, 204, [40, 40, 40]],      // punto a 2 px de la letra (como un punto final)
    [300, 320, 302, 322, [40, 70, 200]],     // mota azul (sello)
  ]);
  const out = filtrar(img);
  assert.ok(gris(img, out, 100, 100) > 240, "la mota aislada se borra");
  assert.ok(gris(img, out, 262, 202) < 150, "el punto junto a la letra se conserva");
  const azul = px(img, out, 300, 320);
  assert.ok(azul[2] - azul[0] > 30, `la mota azul se conserva ${azul}`);
  assert.ok(gris(img, filtrar(img, { motas: 0 }), 100, 100) < 200, "sin limpieza la mota sigue");
});

test("afinar no borra una linea de tabla de 1 px y adelgaza un trazo grueso", () => {
  const img = lamina(300, 300, [[40, 100, 260, 101, [30, 30, 30]], [40, 200, 260, 208, [30, 30, 30]]]);
  const con = filtrar(img), sin = filtrar(img, { afinar: 0 });
  assert.ok(gris(img, con, 150, 100) < 128, "la linea fina sigue negra");
  const oscuros = (out) => { let n = 0; for (let y = 195; y < 213; y++) if (gris(img, out, 150, y) < 128) n++; return n; };
  assert.ok(oscuros(con) <= oscuros(sin), `grueso: ${oscuros(con)} <= ${oscuros(sin)}`);
});

test("filtrar por franjas con margen da lo mismo que la imagen entera", async () => {
  const { prepararFiltro, filtrarFranja, margenFranja, limpiarMotas } = await import("../src/filtro.js");
  const { repartirFranjas } = await import("../src/filtro-paralelo.js");
  const img = hoja(360, 500);
  const entero = filtrar(img);
  const prep = prepararFiltro(img);
  const m = margenFranja(prep.p), w = img.width, h = img.height;
  const unido = new Uint8ClampedArray(w * h * 4);
  for (const [y0, y1] of repartirFranjas(h, 5, m)) {
    const a = Math.max(0, y0 - m), b = Math.min(h, y1 + m);
    unido.set(filtrarFranja(img.data.subarray(a * w * 4, b * w * 4), a, prep, y0, y1), y0 * w * 4);
  }
  limpiarMotas(unido, w, h, prep.p);
  let dif = 0;
  for (let i = 0; i < unido.length; i++) dif = Math.max(dif, Math.abs(unido[i] - entero[i]));
  assert.equal(dif, 0);
});
