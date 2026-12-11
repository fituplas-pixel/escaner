// Web Worker del filtro: ejecuta las fases que le pide filtro-paralelo.js fuera del hilo principal.
// Guarda la franja de cada filtro en curso (por clave) hasta que se libera.
import {
  fondoDeReducida, pasadaBlanco, mapaBlanco, pasadaNegro, mapaFactor, filtrarFranja, limpiarMotas,
} from "./filtro.js";

const franjas = new Map();
const franja = (clave) => {
  const f = franjas.get(clave);
  if (!f) throw new Error("franja no cargada");
  return f;
};

const operaciones = {
  cargar: (m) => { franjas.set(m.clave, { src: m.src, ys: m.ys }); return true; },
  liberar: (m) => franjas.delete(m.clave),
  fondo: (m) => fondoDeReducida(m.peq, m.p),
  pasadaBlanco: (m) => { const f = franja(m.clave); return pasadaBlanco(f.src, f.ys, m.pre, m.y0, m.y1); },
  mapaBlanco: (m) => mapaBlanco(m.bruto, m.pre),
  pasadaNegro: (m) => { const f = franja(m.clave); return pasadaNegro(f.src, f.ys, m.pre, m.y0, m.y1); },
  mapaFactor: (m) => mapaFactor(m.bruto, m.pre),
  franja: (m) => { const f = franja(m.clave); return filtrarFranja(f.src, f.ys, m.pre, m.y0, m.y1); },
  motas: (m) => { limpiarMotas(m.data, m.width, m.height, m.p); return m.data; },
};

self.onmessage = ({ data: m }) => {
  try {
    const op = operaciones[m.op];
    if (!op) throw new Error(`operacion desconocida: ${m.op}`);
    const resultado = op(m);
    const transferir = ArrayBuffer.isView(resultado) ? [resultado.buffer] : [];
    self.postMessage({ id: m.id, resultado }, transferir);
  } catch (e) {
    self.postMessage({ id: m.id, error: String(e && e.message ? e.message : e) });
  }
};
