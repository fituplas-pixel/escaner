// Ejecutar desde la raiz: node --test web/pruebas/
// La paridad con prototipo/escanear.py se comprobo aparte con las fotos de ejemplo (privadas): ver ESTADO.md.
import test from "node:test";
import assert from "node:assert/strict";
import { detectarDocumento, ordenarEsquinas } from "../src/deteccion.js";

/** Foto sintetica: fondo oscuro con ruido y una hoja clara (cuadrilatero) con renglones de texto. */
function foto(w, h, quad, { fondo = [60, 70, 80], papel = [225, 228, 230] } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  let semilla = 7;
  const azar = () => ((semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5) * 8;
  const dentro = (x, y) => quad && quad.every((a, i) => {
    const b = quad[(i + 1) % 4];
    return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0;
  });
  const cx = quad ? quad.reduce((s, p) => s + p[0], 0) / 4 : 0, cy = quad ? quad.reduce((s, p) => s + p[1], 0) / 4 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = fondo;
      if (dentro(x + 0.5, y + 0.5)) {
        c = papel;
        const fila = Math.floor((y - cy + 200) / 30);
        if (fila >= 0 && fila < 12 && (y - cy + 200) % 30 < 4 && Math.abs(x - cx) < 150) c = [30, 30, 30];
      }
      const n = azar();
      data.set([c[0] + n, c[1] + n, c[2] + n, 255], (y * w + x) * 4);
    }
  }
  return { data, width: w, height: h };
}

function errorMax(a, b, w, h) {
  const d = Math.hypot(w, h);
  return Math.max(...ordenarEsquinas(a).map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]))) / d;
}

test("detecta una hoja girada sobre fondo oscuro", () => {
  const q = [[300, 120], [880, 200], [820, 820], [230, 760]];
  const r = detectarDocumento(foto(1200, 900, q));
  assert.ok(r.detectado);
  assert.ok(errorMax(r.esquinas, q, 1200, 900) < 0.01, JSON.stringify(r.esquinas));
});

test("detecta una hoja en perspectiva", () => {
  const q = [[420, 150], [800, 160], [1000, 820], [200, 800]];
  const r = detectarDocumento(foto(1200, 900, q));
  assert.ok(r.detectado);
  assert.ok(errorMax(r.esquinas, q, 1200, 900) < 0.01, JSON.stringify(r.esquinas));
});

test("una hoja que toca los bordes de la foto llega hasta el borde", () => {
  const q = [[0, 0], [700, 0], [760, 899], [0, 899]];
  const r = detectarDocumento(foto(1200, 900, q));
  assert.ok(r.detectado);
  assert.ok(errorMax(r.esquinas, q, 1200, 900) < 0.01, JSON.stringify(r.esquinas));
});

test("sin hoja: devuelve la imagen entera y lo indica", () => {
  const r = detectarDocumento(foto(800, 600, null, { fondo: [128, 128, 128] }));
  assert.equal(r.detectado, false);
  assert.deepEqual(r.esquinas, [[0, 0], [799, 0], [799, 599], [0, 599]]);
});

test("imagenes diminutas o negras no lanzan excepciones ni dan una hoja", () => {
  for (const [w, h] of [[10, 10], [64, 48], [1, 300]]) {
    const r = detectarDocumento({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
    assert.equal(r.detectado, false, `${w}x${h}`);
    assert.deepEqual(r.esquinas, [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]]);
  }
});

test("las esquinas salen en orden horario empezando por la de menor x+y", () => {
  assert.deepEqual(ordenarEsquinas([[10, 90], [90, 90], [90, 10], [10, 10]]), [[10, 10], [90, 10], [90, 90], [10, 90]]);
});
