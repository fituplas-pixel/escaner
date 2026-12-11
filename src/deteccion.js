// Deteccion automatica del documento: puerto a JavaScript puro de prototipo/escanear.py
// (detectar_documento). Mismo algoritmo y mismas constantes; las operaciones de OpenCV
// (resize INTER_AREA, Lab, cierre, gaussiano, Canny, componentes conexas, casco convexo,
// approxPolyDP, minAreaRect, fitLine Huber) estan reimplementadas aqui, sin dependencias.
//
// Resumen del detector (detalle en escanear.py):
//  1. Copia reducida (lado mayor LADO_TRABAJO) y "mapa de papel" = L - 1,5*croma, con un cierre
//     pequeno que borra el texto.
//  2. Canny sobre el mapa -> barrera; las zonas sin barrera son regiones candidatas, y tambien la
//     union de pares de regiones grandes (una banda o una sombra puede partir la hoja).
//  3. Por candidato: casco convexo -> cuadrilatero -> cada lado se ajusta al salto oscuro->claro.
//  4. Credibilidad: area, convexidad, angulos, relleno, esquinas afiladas, papel mas claro que fuera.
//  5. Gana el candidato creible con mas apoyo en sus bordes; si no hay ninguno, la imagen entera.
// Esquinas en orden horario empezando por la de menor x+y, en pixeles de la imagen de entrada.

const LADO_TRABAJO = 640;
const K_CIERRE = 0.006;
const UMBRAL_CANNY = [10, 30];
const AREA_MIN = 0.12;
const AREA_REGION_MIN = 0.02;
const MAX_REGIONES = 6;
const RELLENO_MIN = 0.85;
const ANG_MIN = 30, ANG_MAX = 150;
const CONTRASTE_MIN = 8;
const ESQUINA_RADIO = 0.03;
const ESQUINA_MIN = 0.55;
const TOL_MARCO = 0.012;
const MUESTRAS_LADO = 40;
const BUSQUEDA_LADO = 0.06;
const SALTO_MIN = 25;
const FRACCION_LADO = 0.4;
const UNION_PARTE_MIN = 0.25;
const VENTAJA_UNION = 0.15;
const APOYO_MARCO = 0.25;

const marco = (w, h) => [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]];

/** Orden horario (coordenadas de imagen) empezando por la esquina de menor x+y. */
export function ordenarEsquinas(p) {
  const cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4;
  const cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4;
  const q = p.map(([x, y]) => [x, y]).sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0;
  for (let i = 1; i < 4; i++) if (q[i][0] + q[i][1] < q[k][0] + q[k][1]) k = i;
  return [...q.slice(k), ...q.slice(0, k)];
}

// ----------------------------------------------------------------------------- utilidades de imagen

/** Pesos de INTER_AREA en un eje: para cada destino, lista de [origen, peso]. */
function pesosArea(n, m) {
  const s = n / m;
  const tabla = [];
  for (let d = 0; d < m; d++) {
    const a = d * s, b = Math.min(n, (d + 1) * s);
    const lista = [];
    for (let i = Math.floor(a); i < Math.ceil(b - 1e-9); i++) {
      const p = Math.min(b, i + 1) - Math.max(a, i);
      if (p > 1e-9) lista.push(i, p / (b - a));
    }
    tabla.push(lista);
  }
  return tabla;
}

/** Reduce RGBA a (w, h) con promedio por area (cv2.INTER_AREA). Devuelve RGB uint8. */
function reducirArea(rgba, W, H, w, h) {
  const px = pesosArea(W, w), py = pesosArea(H, h);
  const fila = new Float64Array(w * 3);
  const out = new Uint8ClampedArray(w * h * 3);
  const tmp = new Float64Array(W > 0 ? w * 3 * H : 0);
  // Horizontal: cada fila de origen -> w columnas.
  for (let y = 0; y < H; y++) {
    const base = y * W * 4;
    for (let x = 0; x < w; x++) {
      const l = px[x];
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < l.length; k += 2) {
        const o = base + l[k] * 4, p = l[k + 1];
        r += rgba[o] * p; g += rgba[o + 1] * p; b += rgba[o + 2] * p;
      }
      const t = (y * w + x) * 3;
      tmp[t] = r; tmp[t + 1] = g; tmp[t + 2] = b;
    }
  }
  for (let y = 0; y < h; y++) {
    fila.fill(0);
    const l = py[y];
    for (let k = 0; k < l.length; k += 2) {
      const o = l[k] * w * 3, p = l[k + 1];
      for (let i = 0; i < w * 3; i++) fila[i] += tmp[o + i] * p;
    }
    for (let i = 0; i < w * 3; i++) out[y * w * 3 + i] = Math.round(fila[i]);
  }
  return out;
}

const gammaSrgb = new Float64Array(256).map((_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const fLab = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** L (0-255, escala de OpenCV para 8 bits) y croma de Lab para una imagen RGB uint8. */
function labLC(rgb, n) {
  const L = new Float32Array(n), croma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const R = gammaSrgb[rgb[i * 3]], G = gammaSrgb[rgb[i * 3 + 1]], B = gammaSrgb[rgb[i * 3 + 2]];
    const X = (0.412453 * R + 0.35758 * G + 0.180423 * B) / 0.950456;
    const Y = 0.212671 * R + 0.71516 * G + 0.072169 * B;
    const Z = (0.019334 * R + 0.119193 * G + 0.950227 * B) / 1.088754;
    const fy = fLab(Y);
    const l = Y > 0.008856 ? 116 * fy - 16 : 903.3 * Y;
    const a = Math.round(Math.min(255, Math.max(0, 500 * (fLab(X) - fy) + 128))) - 128;
    const b = Math.round(Math.min(255, Math.max(0, 200 * (fy - fLab(Z)) + 128))) - 128;
    L[i] = Math.round(Math.min(255, Math.max(0, (l * 255) / 100)));
    croma[i] = Math.hypot(a, b);
  }
  return { L, croma };
}

/** Desplazamientos del elemento estructurante eliptico de OpenCV (k x k). */
function elipse(k) {
  const r = Math.floor(k / 2), c = Math.floor(k / 2);
  const offs = [];
  for (let i = 0; i < k; i++) {
    const dy = i - r;
    if (Math.abs(dy) > r) continue;
    const dx = r ? Math.round(c * Math.sqrt((r * r - dy * dy) / (r * r))) : 0;
    for (let j = Math.max(c - dx, 0); j < Math.min(c + dx + 1, k); j++) offs.push(j - c, dy);
  }
  return offs;
}

/** Maximo (esMax) o minimo local con el elemento dado; fuera de la imagen no cuenta. */
function morfo(src, w, h, offs, esMax) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = esMax ? -Infinity : Infinity;
      for (let k = 0; k < offs.length; k += 2) {
        const xx = x + offs[k], yy = y + offs[k + 1];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const s = src[yy * w + xx];
        if (esMax ? s > v : s < v) v = s;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Dilatacion binaria (0/255) con el elemento dado. */
function dilatarBinaria(src, w, h, offs) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      for (let k = 0; k < offs.length; k += 2) {
        const xx = x + offs[k], yy = y + offs[k + 1];
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 255;
      }
    }
  }
  return out;
}

const reflejo101 = (i, n) => {
  if (n === 1) return 0;
  while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i;
  return i;
};

/**
 * Gaussiano separable (bordes BORDER_REFLECT_101). El tamano sigue la regla de OpenCV.
 * Con `ocho` (imagen de 8 bits) replica el camino exacto de OpenCV: coeficientes en punto fijo con
 * 8 bits de fraccion (redondeo con difusion del error, el centro completa la suma), pasada
 * horizontal exacta y redondeo final a entero.
 */
function gaussiano(src, w, h, sigma, ocho) {
  const k = Math.round(sigma * (ocho ? 3 : 4) * 2 + 1) | 1;
  const r = (k - 1) / 2;
  const nucleo = new Float64Array(k);
  let suma = 0;
  for (let i = 0; i < k; i++) { nucleo[i] = Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)); suma += nucleo[i]; }
  for (let i = 0; i < k; i++) nucleo[i] /= suma;
  if (ocho) return gaussiano8(src, w, h, nucleo);
  const tmp = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = 0; i < k; i++) v += nucleo[i] * src[y * w + reflejo101(x + i - r, w)];
      tmp[y * w + x] = v;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = 0; i < k; i++) v += nucleo[i] * tmp[reflejo101(y + i - r, h) * w + x];
      out[y * w + x] = ocho ? Math.round(Math.min(255, Math.max(0, v))) : v;
    }
  }
  return out;
}

function gaussiano8(src, w, h, nucleo) {
  const k = nucleo.length, r = (k - 1) / 2;
  const q = new Int32Array(k);
  let err = 0, suma = 0;
  for (let i = 0; i < r; i++) {
    const v = nucleo[i] * 256 + err;
    const v0 = Math.round(v);
    err = v - v0;
    q[i] = q[k - 1 - i] = v0;
    suma += 2 * v0;
  }
  q[r] = 256 - suma;
  const tmp = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = 0; i < k; i++) v += q[i] * src[y * w + reflejo101(x + i - r, w)];
      tmp[y * w + x] = v;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = 0; i < k; i++) v += q[i] * tmp[reflejo101(y + i - r, h) * w + x];
      out[y * w + x] = Math.min(255, (v + 32768) >> 16);
    }
  }
  return out;
}

/** Canny de OpenCV (Sobel 3x3 con borde replicado, norma L1, histeresis 8-conexa). */
function canny(img, w, h, bajo, alto) {
  const at = (x, y) => img[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const gx = new Int32Array(w * h), gy = new Int32Array(w * h), mag = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const dy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      const i = y * w + x;
      gx[i] = dx; gy[i] = dy; mag[i] = Math.abs(dx) + Math.abs(dy);
    }
  }
  const m = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : mag[y * w + x]);
  const mapa = new Uint8Array(w * h); // 0 no, 1 debil, 2 borde
  const pila = [];
  const lo = Math.floor(bajo), hi = Math.floor(alto);
  const TG22 = 0.4142135623730951, TG67 = 2.414213562373095;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, v = mag[i];
      if (v <= lo) continue;
      const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
      let max;
      if (ay < ax * TG22) max = v > m(x - 1, y) && v >= m(x + 1, y);
      else if (ay > ax * TG67) max = v > m(x, y - 1) && v >= m(x, y + 1);
      else {
        const s = (gx[i] ^ gy[i]) < 0 ? -1 : 1;
        max = v > m(x - s, y - 1) && v > m(x + s, y + 1);
      }
      if (!max) continue;
      if (v > hi) { mapa[i] = 2; pila.push(i); } else mapa[i] = 1;
    }
  }
  while (pila.length) {
    const i = pila.pop(), x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (mapa[j] === 1) { mapa[j] = 2; pila.push(j); }
      }
    }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (mapa[i] === 2) out[i] = 255;
  return out;
}

/** Componentes 4-conexas de los pixeles no nulos; etiquetas en orden de barrido. */
function componentes(mask, w, h) {
  const etiquetas = new Int32Array(w * h);
  const areas = [0];
  const cola = new Int32Array(w * h);
  let n = 0;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || etiquetas[s]) continue;
    n++;
    let ini = 0, fin = 0, area = 0;
    cola[fin++] = s; etiquetas[s] = n;
    while (ini < fin) {
      const i = cola[ini++], x = i % w;
      area++;
      const vecinos = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of vecinos) {
        if (j < 0 || j >= w * h || !mask[j] || etiquetas[j]) continue;
        etiquetas[j] = n; cola[fin++] = j;
      }
    }
    areas.push(area);
  }
  return { n: n + 1, etiquetas, areas };
}

/** Rellena los huecos interiores (lo que no se alcanza desde fuera, 4-conexo). */
function rellenarHuecos(mask, w, h) {
  const fuera = new Uint8Array(w * h);
  const cola = new Int32Array(w * h);
  let fin = 0;
  const sembrar = (i) => { if (!mask[i] && !fuera[i]) { fuera[i] = 1; cola[fin++] = i; } };
  for (let x = 0; x < w; x++) { sembrar(x); sembrar((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { sembrar(y * w); sembrar(y * w + w - 1); }
  for (let ini = 0; ini < fin; ini++) {
    const i = cola[ini], x = i % w;
    if (x > 0) sembrar(i - 1);
    if (x < w - 1) sembrar(i + 1);
    if (i >= w) sembrar(i - w);
    if (i < w * (h - 1)) sembrar(i + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = fuera[i] ? 0 : 255;
  return out;
}

// ----------------------------------------------------------------------------- mapa y regiones

function mapaPapel(rgb, w, h) {
  const n = w * h;
  const { L, croma } = labLC(rgb, n);
  let p = new Float32Array(n);
  for (let i = 0; i < n; i++) p[i] = L[i] - 1.5 * croma[i];
  const k = Math.max(3, Math.trunc(Math.max(w, h) * K_CIERRE) | 1);
  const offs = elipse(k);
  p = morfo(morfo(p, w, h, offs, true), w, h, offs, false);
  p = gaussiano(p, w, h, 1.0, false);
  const mapa = new Uint8Array(n);
  for (let i = 0; i < n; i++) mapa[i] = Math.trunc(Math.min(255, Math.max(0, p[i])));
  return { mapa, L };
}

function regionesCandidatas(mapa, w, h) {
  const bordes = canny(gaussiano(mapa, w, h, 1.5, true), w, h, UMBRAL_CANNY[0], UMBRAL_CANNY[1]);
  const g = Math.max(1, Math.round(Math.max(h, w) * 0.004));
  const nucleo = elipse(2 * g + 1);
  const dil = dilatarBinaria(bordes, w, h, nucleo);
  const libre = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) libre[i] = dil[i] ? 0 : 255;
  const { n, etiquetas, areas } = componentes(libre, w, h);
  let grandes = [];
  for (let i = 1; i < n; i++) if (areas[i] >= AREA_REGION_MIN * h * w) grandes.push(i);
  grandes = grandes.map((i, orden) => [i, orden]).sort((a, b) => areas[b[0]] - areas[a[0]] || a[1] - b[1])
    .slice(0, MAX_REGIONES).map(([i]) => i);
  const base = new Map();
  for (const i of grandes) {
    const m = new Uint8Array(w * h);
    for (let j = 0; j < w * h; j++) if (etiquetas[j] === i) m[j] = 255;
    base.set(i, dilatarBinaria(m, w, h, nucleo));
  }
  const candidatas = grandes.map((i) => [false, base.get(i)]);
  for (let a = 0; a < grandes.length; a++) {
    for (let b = a + 1; b < grandes.length; b++) {
      const i = grandes[a], j = grandes[b];
      if (Math.min(areas[i], areas[j]) / (areas[i] + areas[j]) >= UNION_PARTE_MIN) {
        const u = new Uint8Array(w * h), mi = base.get(i), mj = base.get(j);
        for (let k = 0; k < w * h; k++) u[k] = mi[k] | mj[k];
        candidatas.push([true, u]);
      }
    }
  }
  return candidatas.map(([esUnion, m]) => [esUnion, rellenarHuecos(m, w, h)]);
}

// ----------------------------------------------------------------------------- geometria

const cruz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Casco convexo de los pixeles de la region (cadena monotona, sin puntos colineales). */
function cascoRegion(region, w, h) {
  const pts = [];
  for (let y = 0; y < h; y++) {
    let x0 = -1, x1 = -1;
    for (let x = 0; x < w; x++) if (region[y * w + x]) { if (x0 < 0) x0 = x; x1 = x; }
    if (x0 >= 0) { pts.push([x0, y]); if (x1 !== x0) pts.push([x1, y]); }
  }
  if (pts.length < 3) return pts;
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const inf = [], sup = [];
  for (const p of pts) {
    while (inf.length >= 2 && cruz(inf[inf.length - 2], inf[inf.length - 1], p) <= 0) inf.pop();
    inf.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (sup.length >= 2 && cruz(sup[sup.length - 2], sup[sup.length - 1], p) <= 0) sup.pop();
    sup.push(p);
  }
  return inf.slice(0, -1).concat(sup.slice(0, -1));
}

function perimetro(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return s;
}

/** approxPolyDP de OpenCV para una curva cerrada. */
function aproximarPoligono(pts, eps) {
  const n = pts.length;
  if (n <= 2) return pts.slice();
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  let ini = 0, a = 0, b = 0, maxD = 0;
  for (let it = 0; it < 3; it++) {
    maxD = 0; let mejor = ini;
    for (let k = 1; k < n; k++) {
      const j = (ini + k) % n, d = d2(pts[ini], pts[j]);
      if (d > maxD) { maxD = d; mejor = j; }
    }
    a = ini; b = mejor; ini = mejor;
  }
  if (maxD <= eps * eps) return [pts[a]];
  const cadena = (s, e) => {
    // Douglas-Peucker sobre los indices s..e (ciclicos); devuelve vertices sin el final.
    const fuera = [];
    const pila = [[s, e]];
    const marcados = new Set([s]);
    while (pila.length) {
      const [i0, i1] = pila.pop();
      const p0 = pts[i0], p1 = pts[i1];
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      let max = -1, im = -1;
      for (let k = (i0 + 1) % n; k !== i1; k = (k + 1) % n) {
        const d = Math.abs((pts[k][1] - p0[1]) * dx - (pts[k][0] - p0[0]) * dy);
        if (d > max) { max = d; im = k; }
      }
      if (im >= 0 && max * max > eps * eps * (dx * dx + dy * dy)) {
        marcados.add(im);
        pila.push([im, i1], [i0, im]);
      }
    }
    for (let k = s; k !== e; k = (k + 1) % n) if (marcados.has(k)) fuera.push(pts[k]);
    return fuera;
  };
  let res = cadena(a, b).concat(cadena(b, a));
  // Quita vertices casi alineados con sus vecinos (ultima pasada de OpenCV).
  let cambio = true;
  while (cambio && res.length > 3) {
    cambio = false;
    for (let i = 0; i < res.length && res.length > 3; i++) {
      const p = res[(i - 1 + res.length) % res.length], q = res[i], r = res[(i + 1) % res.length];
      const dx = r[0] - p[0], dy = r[1] - p[1];
      const d = Math.abs((q[0] - p[0]) * dy - (q[1] - p[1]) * dx);
      const sucesivos = (q[0] - p[0]) * dx + (q[1] - p[1]) * dy >= 0 && (r[0] - q[0]) * dx + (r[1] - q[1]) * dy >= 0;
      if (d * d <= 0.5 * eps * eps * (dx * dx + dy * dy) && sucesivos) { res.splice(i, 1); cambio = true; i--; }
    }
  }
  return res;
}

/** Rectangulo de area minima que contiene el casco (calibres rotatorios). */
function rectanguloMinimo(casco) {
  let mejor = null, area = Infinity;
  for (let i = 0; i < casco.length; i++) {
    const a = casco[i], b = casco[(i + 1) % casco.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const p of casco) {
      const s = p[0] * ux + p[1] * uy, t = -p[0] * uy + p[1] * ux;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    if ((s1 - s0) * (t1 - t0) < area) {
      area = (s1 - s0) * (t1 - t0);
      const P = (s, t) => [s * ux - t * uy, s * uy + t * ux];
      mejor = [P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)];
    }
  }
  return mejor;
}

function cuadrilatero(region, w, h) {
  const casco = cascoRegion(region, w, h);
  if (casco.length < 3) return null;
  const per = perimetro(casco);
  for (let k = 0; k <= 30; k++) {
    const eps = 0.005 + (0.075 * k) / 30;
    const aprox = aproximarPoligono(casco, eps * per);
    if (aprox.length === 4) return aprox.map(([x, y]) => [x, y]);
    if (aprox.length < 4) break;
  }
  return rectanguloMinimo(casco);
}

// ----------------------------------------------------------------------------- lados

function bilineal(img, w, h, x, y) {
  x = Math.min(Math.max(x, 0), w - 1.001);
  y = Math.min(Math.max(y, 0), h - 1.001);
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const i = y0 * w + x0;
  return (img[i] * (1 - fx) + img[i + 1] * fx) * (1 - fy) + (img[i + w] * (1 - fx) + img[i + w + 1] * fx) * fy;
}

function enMarco(a, b, w, h) {
  const t = TOL_MARCO * Math.max(w, h);
  for (const [eje, lim] of [[0, 0], [0, w - 1], [1, 0], [1, h - 1]]) {
    if (Math.abs(a[eje] - lim) <= t && Math.abs(b[eje] - lim) <= t) return true;
  }
  return false;
}

/** Por cada muestra del lado a-b: desplazamiento (normal n, hacia dentro) con el salto
 *  fuera->dentro mas fuerte, y su fuerza. */
function perfilLado(a, b, n, img, w, h, rango) {
  const banda = Math.max(2, 0.008 * Math.min(w, h));
  const offs = [];
  for (let o = -rango; o < rango + 0.5; o += 1) offs.push(o);
  const kks = [0.33, 0.66, 1.0].map((f) => Math.fround(f) * banda);
  const p = [], off = [], fuerza = [];
  for (let s = 0; s < MUESTRAS_LADO; s++) {
    const t = 0.12 + (0.76 * s) / (MUESTRAS_LADO - 1);
    const px = a[0] + t * (b[0] - a[0]), py = a[1] + t * (b[1] - a[1]);
    let mejor = -Infinity, mo = offs[0];
    for (const o of offs) {
      let dentro = 0, fuera = 0, valido = true;
      for (const kk of kks) {
        for (const signo of [1, -1]) {
          const qx = px + n[0] * (o + signo * kk), qy = py + n[1] * (o + signo * kk);
          if (qx < 0 || qx > w - 1 || qy < 0 || qy > h - 1) valido = false;
          const v = bilineal(img, w, h, qx, qy);
          if (signo > 0) dentro += v; else fuera += v;
        }
      }
      const f = valido ? (dentro - fuera) / 3 : -Infinity;
      if (f > mejor) { mejor = f; mo = o; }
    }
    p.push([px, py]); off.push(mo); fuerza.push(mejor);
  }
  return { p, off, fuerza };
}

function normalInterior(a, b, c) {
  const l = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), 1e-6);
  const n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  return (c[0] - (a[0] + b[0]) / 2) * n[0] + (c[1] - (a[1] + b[1]) / 2) * n[1] >= 0 ? n : [-n[0], -n[1]];
}

/** Recta (vx, vy, x0, y0) robusta (Huber, c = 1,345) por minimos cuadrados reponderados. */
function ajustarRecta(pts) {
  const peso = new Float64Array(pts.length).fill(1);
  let linea = null;
  for (let it = 0; it < 30; it++) {
    let sw = 0, sx = 0, sy = 0;
    for (let i = 0; i < pts.length; i++) { sw += peso[i]; sx += peso[i] * pts[i][0]; sy += peso[i] * pts[i][1]; }
    const cx = sx / sw, cy = sy / sw;
    let xx = 0, yy = 0, xy = 0;
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i][0] - cx, dy = pts[i][1] - cy;
      xx += peso[i] * dx * dx; yy += peso[i] * dy * dy; xy += peso[i] * dx * dy;
    }
    const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
    const nueva = [Math.cos(ang), Math.sin(ang), cx, cy];
    const quieta = linea && Math.abs(nueva[0] * linea[1] - nueva[1] * linea[0]) < 0.01 * 0.01 &&
      Math.hypot(nueva[2] - linea[2], nueva[3] - linea[3]) < 0.01;
    linea = nueva;
    if (quieta) break;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs((pts[i][0] - cx) * linea[1] - (pts[i][1] - cy) * linea[0]);
      peso[i] = d < 1.345 ? 1 : 1.345 / d;
    }
  }
  return linea;
}

function interseccionRectas(l1, l2) {
  const [vx1, vy1, x1, y1] = l1, [vx2, vy2, x2, y2] = l2;
  const det = vx1 * -vy2 - vy1 * -vx2;
  if (Math.abs(det) < 1e-6) return null;
  const t = ((x2 - x1) * -vy2 - (y2 - y1) * -vx2) / det;
  return [x1 + t * vx1, y1 + t * vy1];
}

function ajustar(quad, img, w, h) {
  const c = [0, 1].map((e) => (quad[0][e] + quad[1][e] + quad[2][e] + quad[3][e]) / 4);
  const rango = BUSQUEDA_LADO * Math.min(w, h);
  const lineas = [], apoyo = [];
  for (let i = 0; i < 4; i++) {
    const a = quad[i], b = quad[(i + 1) % 4];
    const l = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), 1e-6);
    const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const n = normalInterior(a, b, c);
    const marcoLado = enMarco(a, b, w, h);
    const { p, off, fuerza } = perfilLado(a, b, n, img, w, h, rango);
    const fuertes = fuerza.map((f, k) => f >= SALTO_MIN && (!marcoLado || off[k] > 0));
    const frac = fuertes.filter(Boolean).length / fuertes.length;
    if (frac >= FRACCION_LADO) {
      const pts = [];
      for (let k = 0; k < p.length; k++) if (fuertes[k]) pts.push([p[k][0] + n[0] * off[k], p[k][1] + n[1] * off[k]]);
      lineas.push(ajustarRecta(pts));
      apoyo.push(frac);
    } else {
      lineas.push([u[0], u[1], a[0], a[1]]);
      apoyo.push(marcoLado ? APOYO_MARCO : frac);
    }
  }
  const nuevas = [];
  for (let i = 0; i < 4; i++) {
    const q = interseccionRectas(lineas[(i + 3) % 4], lineas[i]);
    if (!q) return { quad, apoyo };
    nuevas.push(q);
  }
  let mov = 0;
  for (let i = 0; i < 4; i++) mov = Math.max(mov, Math.hypot(nuevas[i][0] - quad[i][0], nuevas[i][1] - quad[i][1]));
  if (mov > 2.5 * rango) return { quad, apoyo };
  return { quad: nuevas.map(([x, y]) => [Math.min(Math.max(x, 0), w - 1), Math.min(Math.max(y, 0), h - 1)]), apoyo };
}

// ----------------------------------------------------------------------------- credibilidad

function esConvexoEstricto(q) {
  let signo = 0;
  for (let i = 0; i < 4; i++) {
    const c = cruz(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (c === 0) continue;
    if (signo && Math.sign(c) !== signo) return false;
    signo = Math.sign(c);
  }
  return signo !== 0;
}

function areaPoligono(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}

/** Mascara del cuadrilatero convexo (vertices redondeados; incluye los pixeles del borde). */
function rellenarConvexo(q, w, h) {
  const v = q.map(([x, y]) => [Math.round(x), Math.round(y)]);
  const out = new Uint8Array(w * h);
  const orient = Math.sign(cruz(v[0], v[1], v[2])) || 1;
  const lados = v.map((a, i) => {
    const b = v[(i + 1) % 4];
    return [a, b, Math.hypot(b[0] - a[0], b[1] - a[1]) || 1];
  });
  const y0 = Math.max(0, Math.min(...v.map((p) => p[1]))), y1 = Math.min(h - 1, Math.max(...v.map((p) => p[1])));
  const x0 = Math.max(0, Math.min(...v.map((p) => p[0]))), x1 = Math.min(w - 1, Math.max(...v.map((p) => p[0])));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let dentro = true;
      for (const [a, b, l] of lados) if ((orient * cruz(a, b, [x, y])) / l < -0.5) { dentro = false; break; }
      if (dentro) out[y * w + x] = 255;
    }
  }
  return out;
}

/** Percentiles (interpolacion lineal, como numpy) de valores 0-255 mediante histograma. */
function percentilesHist(hist, total, qs) {
  const acum = new Float64Array(256);
  let s = 0;
  for (let i = 0; i < 256; i++) { s += hist[i]; acum[i] = s; }
  const k = (r) => { let i = 0; while (acum[i] <= r) i++; return i; };
  return qs.map((q) => {
    const pos = (q / 100) * (total - 1), lo = Math.floor(pos), f = pos - lo;
    const a = k(lo), b = k(Math.min(total - 1, lo + 1));
    return a + (b - a) * f;
  });
}

function creible(quad, region, mapa, L, w, h) {
  if (!esConvexoEstricto(quad)) return false;
  if (areaPoligono(quad) < AREA_MIN * w * h) return false;
  for (let i = 0; i < 4; i++) {
    const p = quad[i], a = quad[(i + 3) % 4], b = quad[(i + 1) % 4];
    const v1 = [a[0] - p[0], a[1] - p[1]], v2 = [b[0] - p[0], b[1] - p[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) + 1e-9);
    const ang = (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
    if (ang < ANG_MIN || ang > ANG_MAX) return false;
  }
  const dentro = rellenarConvexo(quad, w, h);
  let nDentro = 0, nAmbos = 0;
  const histPapel = new Float64Array(256);
  let sumaLd = 0, sumaLf = 0;
  for (let i = 0; i < w * h; i++) {
    if (dentro[i]) { nDentro++; if (region[i]) nAmbos++; histPapel[mapa[i]]++; sumaLd += L[i]; } else sumaLf += L[i];
  }
  if (nAmbos / Math.max(1, nDentro) < RELLENO_MIN) return false;
  const nivelPapel = percentilesHist(histPapel, nDentro, [50])[0];
  const r = Math.max(3, Math.trunc(ESQUINA_RADIO * Math.min(w, h)));
  let romas = 0;
  for (const [qx, qy] of quad) {
    const cx = Math.round(qx), cy = Math.round(qy);
    const hist = new Float64Array(256);
    let n = 0;
    for (let y = Math.max(0, cy - 2 * r); y <= Math.min(h - 1, cy + 2 * r); y++) {
      for (let x = Math.max(0, cx - 2 * r); x <= Math.min(w - 1, cx + 2 * r); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= 4 * r * r) { hist[mapa[y * w + x]]++; n++; }
      }
    }
    if (!n) continue;
    const [bajo, alto, med] = percentilesHist(hist, n, [10, 90, 50]);
    if (alto - bajo < CONTRASTE_MIN) {
      romas += Math.abs(med - nivelPapel) > 2 * CONTRASTE_MIN ? 1 : 0;
      continue;
    }
    const umbral = 0.5 * (bajo + alto);
    let total = 0, claro = 0;
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) {
        const i = y * w + x;
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r || !dentro[i]) continue;
        total++;
        if (mapa[i] >= umbral) claro++;
      }
    }
    if (total > 0 && claro / total < ESQUINA_MIN) romas++;
  }
  if (romas >= 2) return false;
  const nFuera = w * h - nDentro;
  if (nFuera / (w * h) > 0.03 && sumaLd / nDentro - sumaLf / nFuera < CONTRASTE_MIN) return false;
  return true;
}

// ----------------------------------------------------------------------------- API

/**
 * Esquinas del documento en pixeles de la imagen de entrada; sin documento creible, el marco
 * completo. No lanza excepciones por el contenido de la imagen.
 * @param {{data: Uint8ClampedArray|Uint8Array, width: number, height: number}} imagen RGBA
 * @returns {{esquinas: number[][], detectado: boolean}}
 */
export function detectarDocumento({ data, width: ancho, height: alto }) {
  const respaldo = { esquinas: marco(ancho, alto), detectado: false };
  if (Math.min(ancho, alto) < 16) return respaldo;
  const escala = Math.min(1, LADO_TRABAJO / Math.max(ancho, alto));
  const w = Math.max(16, Math.round(ancho * escala)), h = Math.max(16, Math.round(alto * escala));
  const rgb = reducirArea(data, ancho, alto, w, h);
  const { mapa, L } = mapaPapel(rgb, w, h);
  const img = Float32Array.from(mapa);
  const mejores = { false: [null, -Infinity], true: [null, -Infinity] };
  for (const [esUnion, region] of regionesCandidatas(mapa, w, h)) {
    let quad = cuadrilatero(region, w, h);
    if (!quad) continue;
    const r = ajustar(ordenarEsquinas(quad), img, w, h);
    quad = r.quad;
    let puntos = 0;
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4];
      puntos += r.apoyo[i] * Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    quad = ordenarEsquinas(quad);
    if (!creible(quad, region, mapa, L, w, h)) continue;
    if (puntos > mejores[esUnion][1]) mejores[esUnion] = [quad, puntos];
  }
  let [mejor, pSimple] = mejores.false;
  if (mejores.true[0] && mejores.true[1] > pSimple * (1 + VENTAJA_UNION)) mejor = mejores.true[0];
  if (!mejor) return respaldo;
  const esquinas = mejor.map(([x, y]) => [
    Math.min(ancho - 1, Math.max(0, (x + 0.5) * (ancho / w) - 0.5)),
    Math.min(alto - 1, Math.max(0, (y + 0.5) * (alto / h) - 0.5)),
  ]);
  // Si lo encontrado es practicamente la foto entera, no se ha encontrado una hoja concreta.
  const tol = 0.01 * Math.hypot(ancho, alto);
  const entera = marco(ancho, alto).every((p, i) => Math.hypot(p[0] - esquinas[i][0], p[1] - esquinas[i][1]) <= tol);
  return entera ? respaldo : { esquinas, detectado: true };
}
