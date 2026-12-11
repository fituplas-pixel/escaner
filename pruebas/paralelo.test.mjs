// Prueba la orquestacion de filtro-paralelo.js en Node, sin navegador: un Worker falso ejecuta el
// modulo del worker en el mismo hilo, copiando los mensajes como haria el navegador.
import test from "node:test";
import assert from "node:assert/strict";
import { filtrar } from "../src/filtro.js";

globalThis.self = globalThis;
await import("../src/filtro-worker.js"); // deja self.onmessage listo
const alMensaje = self.onmessage;

class WorkerFalso {
  postMessage(m) {
    const copia = structuredClone(m);
    setTimeout(() => {
      self.postMessage = (r) => this.onmessage({ data: structuredClone(r) });
      alMensaje({ data: copia });
    });
  }
}
globalThis.Worker = WorkerFalso;
const { FiltroParalelo, repartirFranjas } = await import("../src/filtro-paralelo.js");

function hojaRuidosa(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = 3; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, luz = 130 + 100 * (x / w) * (1 - y / h / 2) + 10 * rnd();
    const t = (y % 23 < 3 && x % 90 < 70) || (x % 61 < 2);
    const v = t ? 40 + 10 * rnd() : luz;
    data.set([v, v - 3, v - 8, 255], i);
  }
  for (let k = 0; k < 60; k++) { const i = (((rnd() * h) | 0) * w + ((rnd() * w) | 0)) * 4; data.set([40, 70, 200, 255], i); }
  return { data, width: w, height: h };
}

test("repartirFranjas: cubre la imagen, limites multiplos del bloque", () => {
  for (const [h, k, m, alto] of [[1000, 8, 20, 8], [97, 4, 20, 8], [5, 8, 20, 8], [3001, 6, 24, 8]]) {
    const f = repartirFranjas(h, k, m, alto);
    assert.equal(f[0][0], 0);
    assert.equal(f.at(-1)[1], h);
    for (let j = 1; j < f.length; j++) {
      assert.equal(f[j][0], f[j - 1][1]);
      assert.equal(f[j][0] % alto, 0);
    }
    assert.ok(f.length <= k);
  }
});

test("FiltroParalelo da exactamente lo mismo que filtrar()", async () => {
  const img = hojaRuidosa(300, 523);
  for (const params of [{}, { color_tinta: 0 }, { nivelar_blanco: 0 }]) {
    for (const hilos of [1, 3, 6]) {
      const par = await new FiltroParalelo(hilos).filtrar(img, params);
      const uno = filtrar(img, params);
      let dif = 0;
      for (let i = 0; i < uno.length; i++) dif = Math.max(dif, Math.abs(uno[i] - par[i]));
      assert.equal(dif, 0, `params ${JSON.stringify(params)} hilos ${hilos}`);
    }
  }
});
