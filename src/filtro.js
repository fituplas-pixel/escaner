// Filtro "Documento": port a JavaScript puro de prototipo/procesar.py (mismos PARAMS).
// Fondo por cierre morfologico en una copia reducida -> division -> niveles y gamma -> gris con
// color selectivo (sellos y tinta de color) -> nitidez. Trabaja sobre RGBA de un canvas; el alfa
// no interviene. Sin dependencias, para usarlo en un Web Worker y probarlo en Node.

export const PARAMS = Object.freeze({
  escala_fondo: 0.125,
  k_cierre: 0.030,
  k_mediana: 0.010,
  negro: 0.50,
  blanco: 0.90,
  gamma: 1.5,
  nitidez: 2.0,
  sigma_nitidez: 2.0,
  color_tinta: 1.0, // 0 = todo gris
  croma_min: 0.06,
  croma_max: 0.14,
  nivelar_blanco: 1.0,
  nivelar_negro: 1.0,
  negro_max_factor: 3.0,
  negro_umbral: 0.90,
  negro_radio: 0.05,
  bloque_blanco: 4,
  afinar: 0.3,
  motas: 1.0,
  motas_area: 0.002,
  motas_radio: 0.006,
  motas_umbral: 200,
  // Fotos e ilustraciones impresas: zonas donde el "papel" estimado sale oscuro (el cierre no puede
  // borrar areas oscuras grandes) y hay mucho detalle. Ahi dividir por el fondo las quema, asi que
  // se dejan con su color natural (solo se aclara el papel). foto = 0 desactiva la deteccion.
  foto: 1.0,
  foto_papel: 0.80,     // fondo / papel por debajo de esto: candidato a foto (las sombras lisas no llegan a sembrar)
  foto_densidad: 0.38,  // densidad media de detalle que siembra una foto
  foto_negro: 0.03,     // niveles de la foto (fraccion del papel): negro
  foto_blanco: 0.93,    // y blanco: el papel junto a la foto sale blanco, sin escalon con el resto
  // Rellenos de color (resaltados, recuadros): el fondo se toma del papel de alrededor.
  relleno: 1.0,
  relleno_croma: [0.18, 0.28], // croma relativa del fondo: hasta aqui papel (sombras incluidas: <= 0,12)
  relleno_negro: 0.05,      // el relleno se pinta con su color natural: niveles suaves
  relleno_blanco: 0.97,
  relleno_saturacion: 1.5,  // realce del color sin llegar al fosforescente
  relleno_fino_croma: [0.25, 0.4], // croma relativa (copia 1/8) de un relleno fino
  relleno_fino_claro: 0.6,         // y su claridad minima (los sellos y firmas son tinta oscura)
  relleno_tinta: [0.45, 0.65], // gris por debajo: tinta encima del relleno (contraste de documento)
});

const impar = (n) => Math.max(3, Math.round(n) | 1);

/** Reduccion por promedio de area (como INTER_AREA): 3 canales float. */
export function reducirArea(rgba, w, h, f) {
  const W = Math.max(1, Math.round(w * f)), H = Math.max(1, Math.round(h * f));
  const out = new Float32Array(W * H * 3);
  const sx = w / W, sy = h / H;
  for (let Y = 0; Y < H; Y++) {
    const y0 = Y * sy, y1 = y0 + sy;
    for (let X = 0; X < W; X++) {
      const x0 = X * sx, x1 = x0 + sx;
      let r = 0, g = 0, b = 0, peso = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          const p = wx * wy, i = (y * w + x) * 4;
          r += rgba[i] * p; g += rgba[i + 1] * p; b += rgba[i + 2] * p; peso += p;
        }
      }
      const o = (Y * W + X) * 3;
      out[o] = r / peso; out[o + 1] = g / peso; out[o + 2] = b / peso;
    }
  }
  return { data: out, w: W, h: H };
}

/** Elemento estructurante eliptico de OpenCV (getStructuringElement MORPH_ELLIPSE). */
function elipse(k) {
  const r = Math.floor(k / 2), offs = [];
  const inv2 = r > 0 ? 1 / (r * r) : 0;
  for (let i = 0; i < k; i++) {
    const dy = i - r;
    let j1 = 0, j2 = 0;
    if (Math.abs(dy) <= r) {
      const dx = Math.round(r * Math.sqrt(Math.max(0, (r * r - dy * dy) * inv2)));
      j1 = Math.max(r - dx, 0);
      j2 = Math.min(r + dx + 1, k);
    }
    for (let j = j1; j < j2; j++) offs.push([j - r, dy]);
  }
  return offs;
}

/**
 * Dilatacion (max) o erosion (min) de un canal con un elemento eliptico, con borde replicado.
 * La elipse es, en cada fila dy, un tramo simetrico [-a, a]. Se precalcula el extremo deslizante
 * S_a de cada fila (S_a = extremo(S_(a-1), x-a, x+a), O(1) por a) y se combinan las filas.
 * Da exactamente lo mismo que recorrer todos los puntos del elemento, pero mucho mas rapido.
 */
function morfo1(data, w, h, offs, esMax) {
  const tramos = new Map();
  for (const [dx, dy] of offs) tramos.set(dy, Math.max(tramos.get(dy) ?? 0, Math.abs(dx)));
  const amax = Math.max(...tramos.values());
  const S = [data];
  for (let a = 1; a <= amax; a++) {
    const prev = S[a - 1], s = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        let v = prev[o + x];
        const l = data[o + (x - a < 0 ? 0 : x - a)], r = data[o + (x + a >= w ? w - 1 : x + a)];
        if (esMax) { if (l > v) v = l; if (r > v) v = r; } else { if (l < v) v = l; if (r < v) v = r; }
        s[o + x] = v;
      }
    }
    S.push(s);
  }
  const lista = [...tramos.entries()];
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    out.fill(esMax ? -Infinity : Infinity, o, o + w);
    for (const [dy, a] of lista) {
      const yy = Math.min(h - 1, Math.max(0, y + dy)), fuente = S[a], f = yy * w;
      if (esMax) { for (let x = 0; x < w; x++) if (fuente[f + x] > out[o + x]) out[o + x] = fuente[f + x]; }
      else { for (let x = 0; x < w; x++) if (fuente[f + x] < out[o + x]) out[o + x] = fuente[f + x]; }
    }
  }
  return out;
}

/** morfo1 sobre cada uno de los n canales intercalados. */
function morfologia(img, offs, esMax, n = 3) {
  const { data, w, h } = img, N = w * h, out = new Float32Array(data.length), canal = new Float32Array(N);
  for (let c = 0; c < n; c++) {
    for (let i = 0; i < N; i++) canal[i] = data[i * n + c];
    const r = morfo1(canal, w, h, offs, esMax);
    for (let i = 0; i < N; i++) out[i * n + c] = r[i];
  }
  return { data: out, w, h };
}

function mediana(img, k) {
  const { data, w, h } = img, out = new Float32Array(data.length), r = k >> 1;
  const buf = new Float32Array(k * k);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        // Insercion ordenada (para k*k pequeno es mucho mas rapida que sort() en el navegador).
        let m = 0;
        for (let dy = -r; dy <= r; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -r; dx <= r; dx++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            const v = data[(yy * w + xx) * 3 + c];
            let j = m++;
            while (j > 0 && buf[j - 1] > v) { buf[j] = buf[j - 1]; j--; }
            buf[j] = v;
          }
        }
        out[(y * w + x) * 3 + c] = buf[buf.length >> 1];
      }
    }
  }
  return { data: out, w, h };
}

/**
 * Desenfoque gaussiano separable de n canales intercalados con borde BORDER_REFLECT_101 (el de
 * OpenCV). OpenCV usa un radio de 3 sigma para uint8 y de 4 sigma para float32: `radioSigmas`.
 * `filasActivas` (opcional, solo n = 1): filas con algun valor distinto de 0; las demas se saltan
 * (su desenfoque horizontal es 0), lo que acelera mucho los mapas casi vacios.
 */
export function gaussiano(data, w, h, n, sigma, radioSigmas = 3, filasActivas = null, clave = null) {
  if (n > 1) {
    const N = w * h, out = new Float32Array(data.length), canal = new Float32Array(N);
    for (let c = 0; c < n; c++) {
      for (let i = 0; i < N; i++) canal[i] = data[i * n + c];
      const r = gaussiano(canal, w, h, 1, sigma, radioSigmas);
      for (let i = 0; i < N; i++) out[i * n + c] = r[i];
    }
    return out;
  }
  const r = Math.max(1, Math.round(sigma * radioSigmas));
  const nucleo = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += (nucleo[i + r] = Math.exp((-i * i) / (2 * sigma * sigma)));
  for (let i = 0; i < nucleo.length; i++) nucleo[i] /= s;
  const refleja = (i, m) => {
    if (m === 1) return 0;
    while (i < 0 || i >= m) i = i < 0 ? -i : 2 * m - i - 2; // BORDER_REFLECT_101
    return i;
  };
  const ix = new Int32Array(w + 2 * r), iy = new Int32Array(h + 2 * r);
  for (let j = 0; j < ix.length; j++) ix[j] = refleja(j - r, w);
  for (let j = 0; j < iy.length; j++) iy[j] = refleja(j - r, h);
  const K = 2 * r + 1, fila = w * n;
  const tmp = clave ? prestar("g.tmp", data.length) : new Float32Array(data.length);
  const out = clave ? prestar(clave, data.length) : new Float32Array(data.length);
  // Horizontal. Con n = 1 se copia la fila con su borde reflejado (acceso secuencial).
  if (n === 1) {
    const ext = new Float32Array(w + 2 * r);
    for (let y = 0; y < h; y++) {
      if (filasActivas && !filasActivas[y]) continue;
      const o = y * w;
      for (let j = 0; j < ext.length; j++) ext[j] = data[o + ix[j]];
      // Nucleo simetrico: se suman primero los dos pixeles a la misma distancia (la mitad de
      // multiplicaciones).
      for (let x = 0; x < w; x++) {
        let v = nucleo[r] * ext[x + r];
        for (let k = 0; k < r; k++) v += nucleo[k] * (ext[x + k] + ext[x + K - 1 - k]);
        tmp[o + x] = v;
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const o = y * fila;
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < n; c++) {
          let v = 0;
          for (let k = 0; k < K; k++) v += nucleo[k] * data[o + ix[x + k] * n + c];
          tmp[o + x * n + c] = v;
        }
      }
    }
  }
  // Vertical: cada pixel acumula sus K filas en doble precision.
  let cerca = null;
  if (filasActivas) {
    cerca = new Uint8Array(h);
    for (let y = 0; y < h; y++) if (filasActivas[y]) for (let k = 0; k < K; k++) cerca[iy[y + k]] = 1;
  }
  const filas = new Int32Array(K), pesos = new Float64Array(K);
  for (let y = 0; y < h; y++) {
    if (cerca && !cerca[y]) { out.fill(0, y * fila, (y + 1) * fila); continue; }
    const o = y * fila;
    if (!filasActivas) {
      for (let k = 0; k < K; k++) filas[k] = iy[y + k] * fila;
      for (let j = 0; j < fila; j++) {
        let v = nucleo[r] * tmp[filas[r] + j];
        for (let k = 0; k < r; k++) v += nucleo[k] * (tmp[filas[k] + j] + tmp[filas[K - 1 - k] + j]);
        out[o + j] = v;
      }
      continue;
    }
    let m = 0;
    for (let k = 0; k < K; k++) {
      if (!filasActivas[iy[y + k]]) continue; // fila de ceros: no suma
      filas[m] = iy[y + k] * fila;
      pesos[m++] = nucleo[k];
    }
    for (let j = 0; j < fila; j++) {
      let v = 0;
      for (let k = 0; k < m; k++) v += pesos[k] * tmp[filas[k] + j];
      out[o + j] = v;
    }
  }
  return out;
}

/** Iluminacion del papel en la copia reducida (sin ampliar). */
export function estimarFondo(rgba, w, h, p) {
  return fondoDeReducida(reducirArea(rgba, w, h, p.escala_fondo), p);
}

/** Resto de estimarFondo sobre la copia ya reducida (asi solo viaja la imagen pequena a otro hilo). */
export function fondoDeReducida(peq, p) {
  const lado = Math.max(peq.w, peq.h);
  const el = elipse(impar(lado * p.k_cierre));
  let f = morfologia(morfologia(peq, el, true), el, false); // cierre: borra la tinta oscura
  f = mediana(f, impar(lado * p.k_mediana));
  f.data = gaussiano(f.data, f.w, f.h, 3, lado * 0.01);
  f.foto = null;
  if (p.foto > 0) Object.assign(f, mapaFoto(peq, f, p));
  // Despues de buscar fotos (que necesitan el fondo oscuro de la foto tal cual).
  f.relleno = null;
  if (p.relleno > 0) Object.assign(f, fondoSinRellenos(f, p, peq));
  return f;
}

/**
 * Los rellenos de color grandes (resaltados amarillos, recuadros naranjas) son mas anchos que el
 * cierre, asi que el fondo los toma por papel y la division los deja casi blancos con un borde
 * fosforescente. El papel, aun en sombra, es casi neutro respecto a su propio tinte; donde el fondo
 * tiene color se sustituye por el papel neutro de alrededor (convolucion normalizada). Si ningun
 * punto del fondo tiene color (relleno_croma), el fondo no cambia.
 */
function fondoSinRellenos(fondo, p, peq) {
  const { data: fd, w, h } = fondo, N = w * h, lado = Math.max(w, h);
  const papel = [0, 1, 2].map((c) => Math.max(1, percentil(fd, 3, c, 0.9)));
  const [c0, c1] = p.relleno_croma;
  let m = new Float32Array(N), hay = false;
  for (let i = 0; i < N; i++) {
    const q0 = fd[i * 3] / papel[0], q1 = fd[i * 3 + 1] / papel[1], q2 = fd[i * 3 + 2] / papel[2];
    const g = Math.max((q0 + q1 + q2) / 3, 0.05);
    const cr = (Math.max(q0, q1, q2) - Math.min(q0, q1, q2)) / g;
    const t = Math.min(1, Math.max(0, (cr - c0) / (c1 - c0)));
    m[i] = 1 - t * t * (3 - 2 * t); // 1 = papel, 0 = relleno de color
    if (m[i] < 1) hay = true;
  }
  const finos = rellenosFinos(peq, fd, w, h, papel, p);
  if (!hay) return { data: fd, relleno: finos };
  m = morfo1(m, w, h, elipse(impar(lado * 0.015)), false); // incluye el borde difuso del relleno
  const out = new Float32Array(fd.length);
  // Papel de alrededor, a dos escalas: la cercana y, si no hay papel cerca, la lejana.
  const den1 = gaussiano(m, w, h, 1, lado * 0.04, 3), den2 = gaussiano(m, w, h, 1, lado * 0.15, 3);
  const pm = new Float32Array(N);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < N; i++) pm[i] = fd[i * 3 + c] * m[i];
    const num1 = gaussiano(pm, w, h, 1, lado * 0.04, 3), num2 = gaussiano(pm, w, h, 1, lado * 0.15, 3);
    for (let i = 0; i < N; i++) {
      const k = m[i];
      if (k >= 1) { out[i * 3 + c] = fd[i * 3 + c]; continue; }
      const cerca = den1[i] > 0.05 ? num1[i] / den1[i] : null;
      const lejos = den2[i] > 0.02 ? num2[i] / den2[i] : papel[c];
      const t = Math.min(1, den1[i] / 0.2); // con poco papel cerca, mezcla con el lejano
      const alrededor = cerca === null ? lejos : cerca * t + lejos * (1 - t);
      out[i * 3 + c] = fd[i * 3 + c] * k + alrededor * (1 - k);
    }
  }
  const relleno = new Float32Array(N);
  for (let i = 0; i < N; i++) relleno[i] = Math.max(1 - m[i], finos ? finos[i] : 0);
  return { data: out, relleno };
}

/**
 * Rellenos de color mas finos que el cierre (franjas resaltadas, recuadros pequenos): en la copia
 * reducida (1/8) son pixeles claros con color respecto al fondo, y siguen ahi tras una erosion 3x3.
 * Los trazos finos (sellos, firmas, tinta azul) se mezclan con el papel al reducir y la erosion los
 * quita, asi que no cuentan. Devuelve el peso (0..1) o null si no hay ninguno.
 */
function rellenosFinos(peq, fd, w, h, papel, p) {
  const N = w * h, [c0, c1] = p.relleno_fino_croma;
  let r = new Float32Array(N), hay = false;
  for (let i = 0; i < N; i++) {
    const q = [0, 1, 2].map((c) => peq.data[i * 3 + c] / Math.max(fd[i * 3 + c], 1));
    const g = (q[0] + q[1] + q[2]) / 3;
    if (g < p.relleno_fino_claro) continue;
    const cr = (Math.max(...q) - Math.min(...q)) / g;
    const t = Math.min(1, Math.max(0, (cr - c0) / (c1 - c0)));
    r[i] = t * t * (3 - 2 * t);
  }
  r = morfo1(r, w, h, elipse(3), false);
  for (let i = 0; i < N; i++) if (r[i] > 0) { hay = true; break; }
  if (!hay) return null;
  r = morfo1(r, w, h, elipse(3), true); // devuelve el tamano tras la erosion
  return r;
}

/** Percentil q de un canal c de un mapa de n canales intercalados. */
function percentil(data, n, c, q) {
  const v = new Float32Array(data.length / n);
  for (let i = 0; i < v.length; i++) v[i] = data[i * n + c];
  v.sort();
  return v[Math.floor(q * (v.length - 1))];
}

/**
 * Peso de "foto" (0..1) en el tamano del fondo, o foto = null si no hay ninguna. Candidatas: zonas
 * donde el fondo es oscuro respecto al papel. Semillas: candidatas con mucho detalle (tinta densa
 * respecto al fondo). La foto es lo conectado a una semilla dentro de las candidatas, cerrado y
 * suavizado. Una sombra lisa con texto normal no llega a sembrar, asi que no cambia nada.
 */
function mapaFoto(peq, fondo, p) {
  const { w, h } = fondo, N = w * h, lado = Math.max(w, h), fd = fondo.data;
  const papel = [0, 1, 2].map((c) => Math.max(1, percentil(fd, 3, c, 0.9)));
  const gPapel = (papel[0] + papel[1] + papel[2]) / 3;
  const cand = new Uint8Array(N), oscu = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const gf = (fd[i * 3] + fd[i * 3 + 1] + fd[i * 3 + 2]) / 3;
    const gp = (peq.data[i * 3] + peq.data[i * 3 + 1] + peq.data[i * 3 + 2]) / 3;
    cand[i] = gf < p.foto_papel * gPapel ? 1 : 0;
    oscu[i] = Math.max(0, 1 - gp / Math.max(gf, 1));
  }
  const dens = cajaMedia(oscu, w, h, impar(lado * 0.04));
  const region = new Uint8Array(N), pila = [];
  for (let i = 0; i < N; i++) if (cand[i] && dens[i] > p.foto_densidad) { region[i] = 1; pila.push(i); }
  if (!pila.length) return { foto: null, papel };
  while (pila.length) {
    const i = pila.pop(), x = i % w, y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (cand[j] && !region[j]) { region[j] = 1; pila.push(j); }
    }
  }
  let m = Float32Array.from(region);
  const el = elipse(impar(lado * 0.03));
  m = morfo1(morfo1(m, w, h, el, true), w, h, el, false); // cierre: tapa huecos (brillos, cascos)
  // Cubre el borde de la foto (cabezas, cascos) con holgura: fuera de ella el papel sale blanco
  // igual (papel / papel = 1), y el paso al resultado de documento queda en papel liso.
  m = morfo1(m, w, h, elipse(impar(lado * 0.045)), true);
  m = gaussiano(m, w, h, 1, Math.max(1, lado * 0.008), 4);
  return { foto: m, papel };
}

/** Media en una ventana k x k (borde replicado) de un canal. */
function cajaMedia(data, w, h, k) {
  const r = k >> 1, tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let d = -r; d <= r; d++) s += data[y * w + Math.min(w - 1, Math.max(0, x + d))];
    tmp[y * w + x] = s / k;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let d = -r; d <= r; d++) s += tmp[Math.min(h - 1, Math.max(0, y + d)) * w + x];
    out[y * w + x] = s / k;
  }
  return out;
}

/** Tablas de interpolacion bilineal en x (centros de pixel, como cv2.resize INTER_LINEAR). */
function tablasX(PW, w) {
  const f = PW / w, x0 = new Int32Array(w), x1 = new Int32Array(w), tx = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    const sx = Math.min(PW - 1, Math.max(0, (x + 0.5) * f - 0.5));
    x0[x] = Math.floor(sx);
    x1[x] = Math.min(x0[x] + 1, PW - 1);
    tx[x] = sx - x0[x];
  }
  return { x0, x1, tx };
}

/**
 * Filas de un mapa pequeno (1 canal) ampliado bilineal a w x h: fila(y) devuelve un buffer que se
 * reutiliza. Son clases (y no cierres) para que el compilador de JS no desoptimice los bucles.
 */
class FilasMapa {
  constructor(peq, PW, PH, w, h) {
    Object.assign(this, tablasX(PW, w), { peq, PW, PH, w, fy: PH / h, buf: new Float64Array(w) });
  }

  fila(y) {
    const { peq, PW, PH, w, fy, x0, x1, tx, buf } = this;
    const sy = Math.min(PH - 1, Math.max(0, (y + 0.5) * fy - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, PH - 1), ty = sy - y0;
    const r0 = y0 * PW, r1 = y1 * PW;
    for (let x = 0; x < w; x++) {
      const a = peq[r0 + x0[x]] * (1 - tx[x]) + peq[r0 + x1[x]] * tx[x];
      const b = peq[r1 + x0[x]] * (1 - tx[x]) + peq[r1 + x1[x]] * tx[x];
      buf[x] = a * (1 - ty) + b * ty;
    }
    return buf;
  }
}

const filasMapa = (m, w, h) => (m ? new FilasMapa(m.data, m.w, m.h, w, h) : null);

/** Filas de foto / fondo (fondo ampliado y redondeado, como en Python). `src` empieza en la fila ys. */
class FilasNorm {
  constructor(src, fondo, w, h, ys = 0) {
    Object.assign(this, tablasX(fondo.w, w), {
      src, fd: fondo.data, FW: fondo.w, FH: fondo.h, w, ys, fy: fondo.h / h, buf: new Float32Array(w * 3),
    });
  }

  fila(y) {
    const { src, fd, FW, FH, w, ys, fy, x0, x1, tx, buf } = this;
    const sy = Math.min(FH - 1, Math.max(0, (y + 0.5) * fy - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, FH - 1), ty = sy - y0;
    for (let x = 0; x < w; x++) {
      const i = ((y - ys) * w + x) * 4, t = tx[x];
      const p00 = (y0 * FW + x0[x]) * 3, p01 = (y0 * FW + x1[x]) * 3;
      const p10 = (y1 * FW + x0[x]) * 3, p11 = (y1 * FW + x1[x]) * 3;
      for (let c = 0; c < 3; c++) {
        const a = fd[p00 + c] * (1 - t) + fd[p01 + c] * t;
        const b = fd[p10 + c] * (1 - t) + fd[p11 + c] * t;
        buf[x * 3 + c] = Math.min(src[i + c] / Math.max(Math.round(a * (1 - ty) + b * ty), 1), 1.2);
      }
    }
    return buf;
  }
}

/**
 * Aplica el filtro. @param {{data:Uint8ClampedArray,width:number,height:number}} imagen RGBA
 * @returns {Uint8ClampedArray} RGBA nuevo del mismo tamano.
 * Es la composicion de las tres fases que filtro-paralelo.js reparte entre varios hilos.
 */
export function filtrar(imagen, params = {}) {
  const prep = prepararFiltro(imagen, params);
  const res = filtrarFranja(imagen.data, 0, prep, 0, imagen.height);
  if (prep.p.motas > 0) limpiarMotas(res, imagen.width, imagen.height, prep.p);
  return res;
}

/** Filas de margen que necesita una franja para salir igual que si se filtrara la imagen entera. */
export function margenFranja(p) {
  // desenfoque de la croma (4 sigma = 4) + afinar (3) + nitidez (4 sigma) + holgura
  return 4 + 3 + Math.round(4 * p.sigma_nitidez) + 4;
}

/**
 * Fase global: fondo, blanco local y factor del negro, todo en mapas pequenos.
 * @returns {{p, w, h, fondo, blanco, factor}} serializable para pasarlo a otros hilos.
 * filtro-paralelo.js hace lo mismo repartiendo las dos pasadas por filas (pasadaBlanco y
 * pasadaNegro) entre varios hilos; las filas de cada parte deben ser multiplo de alturaBloque(p).
 */
export function prepararFiltro(imagen, params = {}) {
  const p = { ...PARAMS, ...params };
  const { data: src, width: w, height: h } = imagen;
  const fondo = estimarFondo(src, w, h, p);
  const pre = { p, w, h, fondo, blanco: null, factor: null };
  if (p.nivelar_blanco > 0) pre.blanco = mapaBlanco(pasadaBlanco(src, 0, pre, 0, h), pre);
  if (p.nivelar_negro > 0) pre.factor = mapaFactor(pasadaNegro(src, 0, pre, 0, h), pre);
  return pre;
}

/** Bloques del nivelado: lado del bloque del blanco, del negro y alto comun para repartir filas. */
export function bloques(p) {
  const B = Math.max(2, Math.round(1 / p.escala_fondo)), Bb = Math.max(1, Math.round(p.bloque_blanco));
  let a = B, b = Bb;
  while (b) [a, b] = [b, a % b];
  return { B, Bb, alto: (B * Bb) / a };
}

/** Maximo del gris normalizado por bloques Bb x Bb en las filas [y0, y1) (src empieza en ys). */
export function pasadaBlanco(src, ys, pre, y0, y1) {
  const { p, w, h, fondo } = pre, { Bb } = bloques(p), WW = Math.ceil(w / Bb);
  const f0 = Math.floor(y0 / Bb), f1 = Math.ceil(y1 / Bb);
  const blanco = new Float32Array(WW * (f1 - f0)).fill(-Infinity);
  const norm = new FilasNorm(src, fondo, w, h, ys);
  for (let y = y0; y < y1; y++) {
    const v = norm.fila(y), fb = (((y / Bb) | 0) - f0) * WW;
    for (let x = 0; x < w; x++) {
      const g = (v[x * 3] + v[x * 3 + 1] + v[x * 3 + 2]) / 3, k = fb + ((x / Bb) | 0);
      if (g > blanco[k]) blanco[k] = g;
    }
  }
  return blanco;
}

/** Del maximo por bloques (imagen entera) al mapa de blanco local (ver nivelar() en procesar.py). */
export function mapaBlanco(bruto, pre) {
  const { p, w, h } = pre, { Bb } = bloques(p), WW = Math.ceil(w / Bb), WH = Math.ceil(h / Bb);
  const el = elipse(5);
  let blanco = morfo1(morfo1(bruto, WW, WH, el, true), WW, WH, el, false);
  blanco = gaussiano(blanco, WW, WH, 1, 1.0, 4);
  for (let k = 0; k < blanco.length; k++) {
    // Solo aclara (<= 1): ver nivelar() en procesar.py.
    blanco[k] = 1 + (Math.min(1.0, Math.max(0.5, blanco[k])) - 1) * p.nivelar_blanco;
  }
  return { data: blanco, w: WW, h: WH };
}

/** Minimo del gris normalizado y nivelado en blanco por bloques B x B en las filas [y0, y1). */
export function pasadaNegro(src, ys, pre, y0, y1) {
  const { p, w, h, fondo } = pre, { B } = bloques(p), BW = Math.ceil(w / B);
  const f0 = Math.floor(y0 / B), f1 = Math.ceil(y1 / B);
  const negro = new Float32Array(BW * (f1 - f0)).fill(Infinity);
  const norm = new FilasNorm(src, fondo, w, h, ys);
  const blancoEn = filasMapa(pre.blanco, w, h);
  for (let y = y0; y < y1; y++) {
    const v = norm.fila(y), d = blancoEn ? blancoEn.fila(y) : null, fb = (((y / B) | 0) - f0) * BW;
    for (let x = 0; x < w; x++) {
      const g = (v[x * 3] + v[x * 3 + 1] + v[x * 3 + 2]) / 3 / (d ? d[x] : 1), k = fb + ((x / B) | 0);
      if (g < negro[k]) negro[k] = g;
    }
  }
  return negro;
}

/** Del minimo por bloques (imagen entera) al factor que estira la tinta; null si casi no hay tinta. */
export function mapaFactor(bruto, pre) {
  const { p, w, h } = pre, { B } = bloques(p), BW = Math.ceil(w / B), BH = Math.ceil(h / B);
  const negro = morfo1(bruto, BW, BH, elipse(3), false);
  const conTinta = negro.map((v) => (v < p.negro_umbral ? 1 : 0));
  const valores = negro.filter((_, k) => conTinta[k]).sort((a, b) => a - b);
  if (valores.length < 4) return null;
  const m = valores.length;
  const referencia = m % 2 ? valores[m >> 1] : (valores[m / 2 - 1] + valores[m / 2]) / 2;
  const sigma = Math.max(1, p.negro_radio * Math.max(BW, BH));
  const num = gaussiano(negro.map((v, k) => v * conTinta[k]), BW, BH, 1, sigma, 4);
  const den = gaussiano(conTinta, BW, BH, 1, sigma, 4);
  const factor = new Float32Array(BW * BH);
  for (let k = 0; k < factor.length; k++) {
    const local = den[k] > 1e-3 ? num[k] / Math.max(den[k], 1e-3) : referencia;
    let f = Math.min(p.negro_max_factor, Math.max(1, (1 - referencia) / Math.max(1 - local, 1e-3)));
    f = 1 + (f - 1) * Math.min(1, Math.max(0, den[k] * 4)) * p.nivelar_negro;
    factor[k] = f;
  }
  return { data: factor, w: BW, h: BH };
}

/**
 * Fase local: filtra las filas [y0, y1) de la imagen. `src` es el RGBA de las filas [ys, ...) y
 * debe cubrir [y0 - margen, y1 + margen] (recortado a la imagen). Devuelve el RGBA de [y0, y1).
 * Trabaja por bloques de FILAS_BLOQUE filas (cada uno con su margen) sobre buffers reutilizados:
 * asi la memoria de trabajo es pequena y fija, que es lo que limita la velocidad con varios hilos.
 */
export function filtrarFranja(src, ys, prep, y0, y1) {
  const res = new Uint8ClampedArray(prep.w * (y1 - y0) * 4);
  for (let c = y0; c < y1; c += FILAS_BLOQUE) {
    filtrarBloque(src, ys, prep, c, Math.min(y1, c + FILAS_BLOQUE), res, y0);
  }
  return res;
}

const FILAS_BLOQUE = 256;

// Buffers de trabajo reutilizados entre bloques (uno por clave; crecen si hace falta).
const taller = new Map();
function prestar(clave, n, Tipo = Float32Array) {
  let b = taller.get(clave);
  if (!b || b.length < n || !(b instanceof Tipo)) {
    b = new Tipo(n);
    taller.set(clave, b);
  }
  return b.length === n ? b : b.subarray(0, n);
}

/** Filtra las filas [y0, y1) y las escribe en `dest` (RGBA cuyas filas empiezan en dy0). */
function filtrarBloque(src, ys, prep, y0, y1, dest, dy0) {
  const { p, w, h, fondo } = prep;
  const margen = margenFranja(p);
  const a = Math.max(0, y0 - margen), b = Math.min(h, y1 + margen), hl = b - a;
  const N = w * hl;
  const conColor = p.color_tinta > 0;
  const out = prestar("out", N * 3), gris = prestar("gris", N), croma = conColor ? prestar("croma", N) : null;
  const norm = new FilasNorm(src, fondo, w, h, ys);
  niveles(out, gris, croma, norm, filasMapa(prep.blanco, w, h),
    filasMapa(prep.factor, w, h), a, hl, w, p.negro, 1 / Math.max(p.blanco - p.negro, 1e-3), p.gamma);
  // Fotos: mezcla hacia el color natural (solo si el documento tiene alguna; si no, nada cambia).
  const foto = fondo.foto ? prestar("foto", N) : null;
  if (fondo.relleno) mezclarRelleno(out, gris, croma, norm, new FilasMapa(fondo.relleno, fondo.w, fondo.h, w, h), a, hl, w, p);
  if (foto) mezclarFoto(out, gris, croma, foto, norm, new FilasMapa(fondo.foto, fondo.w, fondo.h, w, h), fondo.papel, a, hl, w, p);
  // out: gris, y donde hay croma clara, el color.
  mezclarColor(out, gris, conColor ? gaussiano(croma, w, hl, 1, 1.0, 4, null, "cb") : null, N, p);
  if (p.afinar > 0) afinar(out, w, hl, p.afinar, foto);
  // Solo se escriben las filas propias del bloque (sin el margen).
  const f0 = y0 - a, f1 = y1 - a, o = (y0 - dy0) * w * 4 - f0 * w * 4;
  if (p.nitidez > 0) {
    // El desenfoque es lineal: blur(canal c) = blur(canal 0) + blur(canal c - canal 0). La resta es
    // 0 salvo en la tinta de color, asi que esos desenfoques solo recorren las filas con color.
    const base = prestar("base", N);
    for (let i = 0; i < N; i++) base[i] = out[i * 3];
    const b0 = gaussiano(base, w, hl, 1, p.sigma_nitidez, 4, null, "b0");
    const bc = [b0, b0, b0];
    for (let c = 1; c < 3; c++) {
      const activas = prestar("activas" + c, hl, Uint8Array);
      if (restoCanal(out, base, activas, c, w, hl)) {
        const br = gaussiano(base, w, hl, 1, p.sigma_nitidez, 4, activas, "br" + c);
        sumar(br, b0, N);
        bc[c] = br;
      }
    }
    salidaNitida(dest, o, out, bc[0], bc[1], bc[2], f0 * w, f1 * w, p.nitidez, foto);
  } else {
    salidaNitida(dest, o, out, null, null, null, f0 * w, f1 * w, 0, null);
  }
}

/**
 * En los rellenos de color, los tonos claros toman el color natural (foto / fondo con niveles suaves)
 * con un realce moderado de saturacion, en vez de los niveles fuertes por canal que lo vuelven
 * fosforescente. La tinta oscura encima del relleno conserva el contraste de documento.
 */
function mezclarRelleno(out, gris, croma, norm, rellenoEn, a, hl, w, p) {
  const n0 = p.relleno_negro, esc = 1 / Math.max(p.relleno_blanco - n0, 1e-3), s = p.relleno_saturacion;
  const [t0, t1] = p.relleno_tinta, it = 1 / Math.max(t1 - t0, 1e-3);
  const nat = [0, 0, 0];
  for (let y = 0; y < hl; y++) {
    const rf = rellenoEn.fila(a + y), v = norm.fila(a + y);
    for (let x = 0; x < w; x++) {
      const r = Math.min(1, Math.max(0, rf[x]));
      if (r <= 0) continue;
      const i = y * w + x;
      let g = 0;
      for (let c = 0; c < 3; c++) g += (nat[c] = Math.min(1, Math.max(0, (v[x * 3 + c] - n0) * esc)));
      g /= 3;
      const u = Math.min(1, Math.max(0, (g - t0) * it)), k = r * u * u * (3 - 2 * u);
      if (k <= 0) continue;
      let suma = 0;
      for (let c = 0; c < 3; c++) {
        const col = Math.min(1, Math.max(0, g + (nat[c] - g) * s));
        const val = out[i * 3 + c] * (1 - k) + col * k;
        out[i * 3 + c] = val;
        suma += val;
      }
      gris[i] = suma / 3;
      if (croma) croma[i] = Math.max(croma[i], k);
    }
  }
}

/**
 * En las fotos, out = mezcla del resultado de documento y del color natural (foto / papel, con un
 * negro suave), segun el peso de foto. Guarda el peso por pixel en `foto` y fuerza el color ahi.
 */
function mezclarFoto(out, gris, croma, foto, norm, fotoEn, papel, a, hl, w, p) {
  const { src, ys } = norm, n0 = p.foto_negro, esc = 1 / Math.max(p.foto_blanco - n0, 1e-3);
  const ip = papel.map((v) => 1 / v);
  for (let y = 0; y < hl; y++) {
    const fw = fotoEn.fila(a + y), fila = (a + y - ys) * w;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, k = Math.min(1, Math.max(0, fw[x]));
      foto[i] = k;
      if (k <= 0) continue;
      let suma = 0;
      for (let c = 0; c < 3; c++) {
        const nat = Math.min(1, Math.max(0, (src[(fila + x) * 4 + c] * ip[c] - n0) * esc));
        const v = out[i * 3 + c] * (1 - k) + nat * k;
        out[i * 3 + c] = v;
        suma += v;
      }
      gris[i] = suma / 3;
      if (croma) croma[i] = Math.max(croma[i], k);
    }
  }
}

/** Niveles, gamma, gris y croma de las filas [a, a + hl). `out` recibe el color de cada canal. */
function niveles(out, gris, croma, norm, blancoEn, factorEn, a, hl, w, n, esc, gamma) {
  const g15 = gamma === 1.5, g1 = gamma === 1;
  for (let y = 0; y < hl; y++) {
    const v = norm.fila(a + y), d = blancoEn ? blancoEn.fila(a + y) : null, f = factorEn ? factorEn.fila(a + y) : null;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, dx = d ? d[x] : 1, fx = f ? f[x] : 1;
      let suma = 0, mx = -1, mn = 2;
      for (let c = 0; c < 3; c++) {
        const nv = Math.min(1.2, Math.max(0, 1 - (1 - v[x * 3 + c] / dx) * fx));
        const u = Math.min(1, Math.max(0, (nv - n) * esc));
        const t = g15 ? u * Math.sqrt(u) : g1 ? u : Math.pow(u, gamma);
        suma += t;
        out[i * 3 + c] = t;
        if (t > mx) mx = t;
        if (t < mn) mn = t;
      }
      gris[i] = suma / 3;
      if (croma) croma[i] = mx - mn;
    }
  }
}

/** out = gris + (color - gris) * peso, con peso segun la croma suavizada (cb; null = sin color). */
function mezclarColor(out, gris, cb, N, p) {
  const c0 = p.croma_min, ic = 1 / Math.max(p.croma_max - c0, 1e-3), k = p.color_tinta;
  for (let i = 0; i < N; i++) {
    let peso = 0;
    if (cb) {
      const t = Math.min(1, Math.max(0, (cb[i] - c0) * ic));
      peso = t * t * (3 - 2 * t) * k;
    }
    const g = gris[i];
    for (let c = 0; c < 3; c++) out[i * 3 + c] = g + (out[i * 3 + c] - g) * peso;
  }
}

/** resto = canal c - canal 0; marca las filas con algun valor distinto de 0. Devuelve si hay alguno. */
function restoCanal(out, resto, activas, c, w, hl) {
  let hay = false;
  activas.fill(0);
  for (let y = 0; y < hl; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, r = out[i * 3 + c] - out[i * 3];
      resto[i] = r;
      if (r !== 0) activas[y] = 1;
    }
    if (activas[y]) hay = true;
  }
  return hay;
}

function sumar(a, b, N) {
  for (let i = 0; i < N; i++) a[i] += b[i];
}

/** Escribe en dest los pixeles [i0, i1) de out con el realce de nitidez (b* = desenfoques). */
function salidaNitida(dest, o, out, b0, b1, b2, i0, i1, nitidez, foto) {
  for (let i = i0; i < i1; i++) {
    // En las fotos el realce es mucho menor: con 2,0 los rostros y la ropa se ven "dibujados".
    const nit = foto ? nitidez * (1 - 0.8 * foto[i]) : nitidez;
    for (let c = 0; c < 3; c++) {
      let v = out[i * 3 + c];
      if (nitidez > 0) {
        const bl = c === 0 ? b0[i] : c === 1 ? b1[i] : b2[i];
        v = Math.min(1, Math.max(0, v + nit * (v - bl)));
      }
      dest[o + i * 4 + c] = Math.floor(v * 255 + 0.5);
    }
    dest[o + i * 4 + 3] = 255;
  }
}

/**
 * Adelgaza los trazos de >= 3 px sin tocar los finos (ver afinar() en procesar.py). En el sitio.
 * Elemento en cruz (la elipse 3x3 de OpenCV): dilatacion en gris por canal, erosion del gris
 * dilatado (nucleo de los trazos que sobreviven) y dilatacion de ese nucleo (zona a afinar).
 */
function afinar(out, w, h, peso, foto = null) {
  const N = w * h;
  const d = prestar("af.d", N * 3), dg = prestar("af.dg", N);
  const nucleo = prestar("af.nucleo", N, Uint8Array), zona = prestar("af.zona", N, Uint8Array);
  for (let y = 0; y < h; y++) {
    const fa = (y > 0 ? y - 1 : 0) * w, fy = y * w, fb = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0, xr = x < w - 1 ? x + 1 : w - 1;
      let s = 0;
      for (let c = 0; c < 3; c++) {
        let v = out[(fy + x) * 3 + c];
        const l = out[(fy + xl) * 3 + c], r = out[(fy + xr) * 3 + c];
        const u = out[(fa + x) * 3 + c], dn = out[(fb + x) * 3 + c];
        if (l > v) v = l; if (r > v) v = r; if (u > v) v = u; if (dn > v) v = dn;
        d[(fy + x) * 3 + c] = v;
        s += v;
      }
      dg[fy + x] = (d[(fy + x) * 3] + d[(fy + x) * 3 + 1] + d[(fy + x) * 3 + 2]) / 3;
    }
  }
  for (let y = 0; y < h; y++) {
    const fa = (y > 0 ? y - 1 : 0) * w, fy = y * w, fb = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0, xr = x < w - 1 ? x + 1 : w - 1;
      let v = dg[fy + x];
      if (dg[fy + xl] < v) v = dg[fy + xl];
      if (dg[fy + xr] < v) v = dg[fy + xr];
      if (dg[fa + x] < v) v = dg[fa + x];
      if (dg[fb + x] < v) v = dg[fb + x];
      nucleo[fy + x] = v < 0.5 ? 1 : 0;
    }
  }
  for (let y = 0; y < h; y++) {
    const fa = (y > 0 ? y - 1 : 0) * w, fy = y * w, fb = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0, xr = x < w - 1 ? x + 1 : w - 1;
      zona[fy + x] = nucleo[fy + x] | nucleo[fy + xl] | nucleo[fy + xr] | nucleo[fa + x] | nucleo[fb + x];
    }
  }
  for (let i = 0; i < N; i++) {
    if (!zona[i]) continue;
    const k = foto ? peso * (1 - foto[i]) : peso; // las fotos no se afinan
    for (let c = 0; c < 3; c++) out[i * 3 + c] = out[i * 3 + c] * (1 - k) + d[i * 3 + c] * k;
  }
}

/**
 * Borra en el sitio las manchas pequenas y aisladas (ver limpiar_motas() en procesar.py): componentes
 * 8-conexos por debajo de motas_umbral, sin otra tinta a menos de motas_radio y sin color; cada una
 * (mas 1 px alrededor) se sustituye por la mediana 5x5 de su entorno.
 */
export function limpiarMotas(rgba, w, h, p) {
  const lado = Math.min(w, h);
  const areaMax = Math.max(6, Math.round((p.motas_area * lado) ** 2));
  const radio = Math.max(3, Math.round(p.motas_radio * lado));
  const N = w * h;
  const oscuro = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    oscuro[i] = (rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3 < p.motas_umbral ? 1 : 0;
  }
  // Imagen integral para contar tinta en una ventana.
  const W1 = w + 1, integral = new Int32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let fila = 0;
    for (let x = 0; x < w; x++) {
      fila += oscuro[y * w + x];
      integral[(y + 1) * W1 + x + 1] = integral[y * W1 + x + 1] + fila;
    }
  }
  const etiqueta = new Int32Array(N);
  const pila = [], borrar = [];
  let n = 0;
  for (let inicio = 0; inicio < N; inicio++) {
    if (!oscuro[inicio] || etiqueta[inicio]) continue;
    n++;
    const pixeles = [];
    let x0 = w, y0 = h, x1 = -1, y1 = -1, color = false, demasiado = false;
    etiqueta[inicio] = n;
    pila.push(inicio);
    while (pila.length) {
      const i = pila.pop(), x = i % w, y = (i / w) | 0;
      if (pixeles.length <= areaMax) pixeles.push(i); else demasiado = true;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 40) color = true;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (oscuro[j] && !etiqueta[j]) { etiqueta[j] = n; pila.push(j); }
        }
      }
    }
    if (demasiado || color || pixeles.length > areaMax) continue;
    const ax = Math.max(0, x0 - radio), ay = Math.max(0, y0 - radio);
    const bx = Math.min(w, x1 + 1 + radio), by = Math.min(h, y1 + 1 + radio);
    const tinta = integral[by * W1 + bx] - integral[ay * W1 + bx] - integral[by * W1 + ax] + integral[ay * W1 + ax];
    if (tinta - pixeles.length === 0) borrar.push(...pixeles);
  }
  if (!borrar.length) return;
  // Zona = motas + 1 px (rect 3x3); se rellena con la mediana 5x5 de la imagen sin tocar.
  const zona = new Uint8Array(N);
  for (const i of borrar) {
    const x = i % w, y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < w && yy >= 0 && yy < h) zona[yy * w + xx] = 1;
    }
  }
  const copia = rgba.slice();
  const buf = new Uint8Array(25);
  for (let i = 0; i < N; i++) {
    if (!zona[i]) continue;
    const x = i % w, y = (i / w) | 0;
    for (let c = 0; c < 3; c++) {
      let k = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          buf[k++] = copia[(yy * w + xx) * 4 + c];
        }
      }
      buf.sort();
      rgba[i * 4 + c] = buf[12];
    }
  }
}
