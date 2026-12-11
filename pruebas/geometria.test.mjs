// Ejecutar desde la raiz: node --test web/pruebas/
import test from "node:test";
import assert from "node:assert/strict";
import {
  aplicar, enderezar, esConvexo, homografia, marcoCompleto, moverEsquina, moverLado, ordenar,
  tamanoSalida,
} from "../src/geometria.js";

const cerca = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const Q = [[100, 50], [500, 80], [520, 600], [80, 580]];

test("la homografia lleva cada esquina a su destino", () => {
  const H = homografia(Q, marcoCompleto(401, 521));
  marcoCompleto(401, 521).forEach((d, i) => {
    const [u, v] = aplicar(H, ...Q[i]);
    cerca(u, d[0], 1e-6); cerca(v, d[1], 1e-6);
  });
});

test("puntos colineales: homografia singular", () => {
  assert.throws(() => homografia([[0, 0], [1, 0], [2, 0], [3, 0]], marcoCompleto(10, 10)));
});

test("convexidad", () => {
  assert.ok(esConvexo(Q));
  assert.ok(!esConvexo([[0, 0], [100, 100], [100, 0], [0, 100]]), "lazo");
  assert.ok(!esConvexo([[0, 0], [100, 0], [20, 20], [0, 100]]), "concavo");
  assert.ok(!esConvexo([[0, 0], [10, 0], [20, 0], [30, 0]]), "colineal");
});

test("ordenar devuelve horario desde arriba a la izquierda", () => {
  assert.deepEqual(ordenar([Q[2], Q[0], Q[3], Q[1]]), Q);
});

test("mover esquina: se recorta a la imagen y rechaza lo no convexo", () => {
  const r = moverEsquina(Q, 0, -50, -50, 600, 700);
  assert.deepEqual(r[0], [0, 0]);
  assert.equal(moverEsquina(Q, 0, 510, 590, 600, 700), null);
});

test("mover lado: paralelo, esquinas sobre los lados vecinos y dentro de la imagen", () => {
  const rect = [[100, 100], [400, 100], [400, 300], [100, 300]];
  const r = moverLado(rect, 0, 0, 40, 600, 700); // lado superior 40 px hacia abajo
  assert.deepEqual(r.map((p) => p.map(Math.round)), [[100, 140], [400, 140], [400, 300], [100, 300]]);
  const fuera = moverLado(rect, 0, 0, -500, 600, 700); // pide salir: se queda en el borde
  cerca(fuera[0][1], 0, 1e-3); cerca(fuera[1][1], 0, 1e-3);
  // En un trapecio, las esquinas se deslizan por los lados inclinados.
  const r2 = moverLado(Q, 1, 10, 0, 600, 700);
  assert.ok(esConvexo(r2));
  const enRecta = (p, a, b) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  assert.ok(enRecta(r2[1], Q[0], Q[1]) < 1e-6 * 1e4 && enRecta(r2[2], Q[2], Q[3]) < 1e-2);
});

test("enderezar un rectangulo alineado copia los pixeles", () => {
  const W = 8, H = 6, data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([i, 255 - i, i % 7, 255], i * 4);
  const out = enderezar({ width: W, height: H, data }, marcoCompleto(W, H));
  assert.equal(out.width, W); assert.equal(out.height, H);
  assert.deepEqual(Array.from(out.data), Array.from(data));
});

test("tamano de salida", () => {
  assert.deepEqual(tamanoSalida([[0, 0], [99, 0], [99, 49], [0, 49]]), { ancho: 100, alto: 50 });
});

test("enderezar respeta el tope de pixeles y la proporcion", async () => {
  const { enderezar, marcoCompleto } = await import("../src/geometria.js");
  const W = 400, H = 300, data = new Uint8ClampedArray(W * H * 4).fill(200);
  const sin = enderezar({ width: W, height: H, data }, marcoCompleto(W, H));
  assert.equal(sin.width * sin.height, W * H);
  const con = enderezar({ width: W, height: H, data }, marcoCompleto(W, H), 30000);
  assert.ok(con.width * con.height <= 30000 * 1.01, `${con.width}x${con.height}`);
  assert.ok(Math.abs(con.width / con.height - W / H) < 0.02);
});
