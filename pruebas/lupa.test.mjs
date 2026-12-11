// La lupa del editor junto al borde de la foto: la ventana de origen se recorta a la imagen y la
// parte valida se dibuja en su sitio (Safari en iPhone no lo hace bien solo).
import test from "node:test";
import assert from "node:assert/strict";
import { recorteFuente } from "../src/editor-recorte.js";

test("ventana dentro de la imagen: sin cambios", () => {
  assert.deepEqual(recorteFuente(10, 20, 30, 30, 100, 100), { sx: 10, sy: 20, sw: 30, sh: 30, dx: 0, dy: 0 });
});

test("esquina junto al borde superior izquierdo: la parte valida va desplazada, no estirada", () => {
  // Punto (5, 3) con ventana de 40: el origen cae en (-15, -17).
  const r = recorteFuente(-15, -17, 40, 40, 100, 100);
  assert.deepEqual(r, { sx: 0, sy: 0, sw: 25, sh: 23, dx: 15, dy: 17 });
  // El punto de la imagen (5, 3) queda en el centro de la ventana (20, 20).
  assert.equal(5 - r.sx + r.dx, 20);
  assert.equal(3 - r.sy + r.dy, 20);
});

test("borde inferior derecho y ventana fuera de la imagen", () => {
  assert.deepEqual(recorteFuente(90, 95, 20, 20, 100, 100), { sx: 90, sy: 95, sw: 10, sh: 5, dx: 0, dy: 0 });
  assert.equal(recorteFuente(120, 0, 10, 10, 100, 100), null);
});
