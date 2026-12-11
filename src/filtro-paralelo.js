// Reparte el filtro entre varios Web Workers para que una foto de 12 MP no tarde varios segundos.
// Cada hilo recibe una franja horizontal (con un margen de filas extra) y la conserva mientras dura
// el filtro. Pasos:
//   1. Este hilo reduce la imagen y el hilo 0 estima el fondo sobre la copia pequena.
//   2. Todos: maximo por bloques de su franja -> el hilo 0 forma el mapa de blanco.
//   3. Todos: minimo por bloques de su franja -> el hilo 0 forma el factor del negro.
//   4. Todos: filtran su franja. 5. El hilo 0 borra las motas en la imagen unida.
// El resultado es identico al de filtrar(): lo comprueba web/pruebas/filtro.test.mjs.
import { PARAMS, margenFranja, bloques, reducirArea } from "./filtro.js";

/**
 * Divide [0, h) en hasta k franjas contiguas cuyos limites son multiplos de `alto` (los bloques
 * del nivelado no se parten) y que no son mas finas que el margen.
 */
export function repartirFranjas(h, k, margen = 0, alto = 1) {
  const n = Math.max(1, Math.min(k, Math.floor(h / Math.max(alto, 2 * margen, 1))));
  const cortes = [0];
  for (let j = 1; j < n; j++) cortes.push(Math.round((j * h) / n / alto) * alto);
  cortes.push(h);
  const franjas = [];
  for (let j = 0; j < n; j++) if (cortes[j + 1] > cortes[j]) franjas.push([cortes[j], cortes[j + 1]]);
  return franjas;
}

let claves = 0;

export class FiltroParalelo {
  /** @param {number} hilos numero de Web Workers (por defecto, los nucleos del equipo, hasta 8). */
  constructor(hilos = Math.min(8, Math.max(1, (globalThis.navigator && navigator.hardwareConcurrency) || 4))) {
    this.pendientes = new Map();
    this.siguiente = 0;
    this.trabajadores = Array.from({ length: hilos }, () => {
      const t = new Worker(new URL("./filtro-worker.js", import.meta.url), { type: "module" });
      t.onmessage = ({ data }) => {
        const p = this.pendientes.get(data.id);
        if (!p) return;
        this.pendientes.delete(data.id);
        if (data.error) p.rechazar(new Error(data.error)); else p.resolver(data.resultado);
      };
      t.onerror = (e) => {
        for (const p of this.pendientes.values()) p.rechazar(new Error(e.message || "error en el hilo del filtro"));
        this.pendientes.clear();
      };
      return t;
    });
  }

  llamar(i, mensaje, transferir = []) {
    const id = ++this.siguiente;
    return new Promise((resolver, rechazar) => {
      this.pendientes.set(id, { resolver, rechazar });
      this.trabajadores[i % this.trabajadores.length].postMessage({ id, ...mensaje }, transferir);
    });
  }

  /** Filtra una imagen RGBA {data, width, height}; no modifica `data`. Devuelve un RGBA nuevo. */
  async filtrar(imagen, params = {}) {
    const { data, width: w, height: h } = imagen;
    const p = { ...PARAMS, ...params };
    const margen = margenFranja(p), { Bb, B, alto } = bloques(p);
    const franjas = repartirFranjas(h, this.trabajadores.length, margen, alto);
    const clave = ++claves;
    const t0 = performance.now(), tiempos = {};
    const marca = (nombre) => { tiempos[nombre] = Math.round(performance.now() - t0); };
    this.tiempos = tiempos; // para medir (ver ESTADO.md); no afecta al resultado
    const pre = { p, w, h, fondo: null, blanco: null, factor: null };
    // 1. Cada hilo recibe su franja.
    franjas.forEach(([y0, y1], j) => {
      const a = Math.max(0, y0 - margen), b = Math.min(h, y1 + margen);
      const src = data.slice(a * w * 4, b * w * 4);
      this.llamar(j, { op: "cargar", clave: `${clave}:${j}`, src, ys: a }, [src.buffer]);
    });
    marca("reparto");
    try {
      // La reduccion se hace aqui (rapida) para no copiar la imagen entera a otro hilo.
      const peq = reducirArea(data, w, h, p.escala_fondo);
      pre.fondo = await this.llamar(0, { op: "fondo", peq, p }, [peq.data.buffer]);
      marca("fondo");
      const unir = (partes, lado, filasBloque) => {
        const total = new Float32Array(Math.ceil(w / lado) * Math.ceil(h / filasBloque));
        partes.forEach((parte, j) => total.set(parte, Math.floor(franjas[j][0] / filasBloque) * Math.ceil(w / lado)));
        return total;
      };
      // 2 y 3. Pasadas por bloques en paralelo; los mapas pequenos, en el hilo 0.
      if (p.nivelar_blanco > 0) {
        const partes = await Promise.all(franjas.map(([y0, y1], j) => this.llamar(j, { op: "pasadaBlanco", clave: `${clave}:${j}`, pre, y0, y1 })));
        marca("pasadaBlanco");
        pre.blanco = await this.llamar(0, { op: "mapaBlanco", bruto: unir(partes, Bb, Bb), pre });
        marca("mapaBlanco");
      }
      if (p.nivelar_negro > 0) {
        const partes = await Promise.all(franjas.map(([y0, y1], j) => this.llamar(j, { op: "pasadaNegro", clave: `${clave}:${j}`, pre, y0, y1 })));
        marca("pasadaNegro");
        pre.factor = await this.llamar(0, { op: "mapaFactor", bruto: unir(partes, B, B), pre });
        marca("mapaFactor");
      }
      // 4. Filtro de cada franja.
      const partes = await Promise.all(franjas.map(([y0, y1], j) => this.llamar(j, { op: "franja", clave: `${clave}:${j}`, pre, y0, y1 })));
      marca("franjas");
      let res = new Uint8ClampedArray(w * h * 4);
      partes.forEach((parte, j) => res.set(parte, franjas[j][0] * w * 4));
      // 5. Motas sobre la imagen unida (una mota puede cruzar dos franjas).
      if (p.motas > 0) res = await this.llamar(0, { op: "motas", data: res, width: w, height: h, p }, [res.buffer]);
      marca("motas");
      return res;
    } finally {
      franjas.forEach((_, j) => this.llamar(j, { op: "liberar", clave: `${clave}:${j}` }));
    }
  }
}
