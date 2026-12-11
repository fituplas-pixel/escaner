// Geometria del recorte: cuadrilateros, homografia y enderezado. Sin dependencias, para poder
// probarla en Node (web/pruebas) y usarla en el navegador. Coordenadas en pixeles de la imagen.
// Un cuadrilatero es [[x,y] x4] en orden horario empezando por la esquina superior izquierda,
// el mismo orden que devuelve prototipo/escanear.py.

/** Producto vectorial z de (b-a) x (c-b). */
function giro(a, b, c) {
  return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
}

/** Area con signo (positiva en orden horario con el eje y hacia abajo). */
export function area(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i];
    const [x2, y2] = q[(i + 1) % 4];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

/** Convexo, sin autointersecciones, con area minima y angulos no degenerados. */
export function esConvexo(q, areaMin = 64) {
  if (!q || q.length !== 4 || q.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
    return false;
  }
  let signo = 0;
  for (let i = 0; i < 4; i++) {
    const g = giro(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (Math.abs(g) < 1e-9) return false;
    const s = Math.sign(g);
    if (signo === 0) signo = s;
    else if (s !== signo) return false;
  }
  return Math.abs(area(q)) >= areaMin;
}

/** Ordena 4 puntos en horario empezando por el de menor x+y. */
export function ordenar(puntos) {
  const c = puntos.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
  const q = [...puntos].sort(
    (p, r) => Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(r[1] - c[1], r[0] - c[0]),
  );
  let k = 0;
  for (let i = 1; i < 4; i++) if (q[i][0] + q[i][1] < q[k][0] + q[k][1]) k = i;
  return q.slice(k).concat(q.slice(0, k)).map((p) => [p[0], p[1]]);
}

export function marcoCompleto(ancho, alto) {
  return [[0, 0], [ancho - 1, 0], [ancho - 1, alto - 1], [0, alto - 1]];
}

/** Interseccion de las rectas p1-p2 y p3-p4 (null si son casi paralelas). */
export function interseccion(p1, p2, p3, p4) {
  const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1];
  const d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
  const det = d1x * d2y - d1y * d2x;
  if (Math.abs(det) < 1e-9 * Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) return null;
  const t = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / det;
  return [p1[0] + t * d1x, p1[1] + t * d1y];
}

const dentroImagen = (q, ancho, alto) =>
  q.every(([x, y]) => x >= 0 && y >= 0 && x <= ancho - 1 && y <= alto - 1);

const limitar = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Mueve la esquina i a (x, y), recortada a la imagen. Devuelve el cuadrilatero nuevo o null si
 * dejaria de ser convexo.
 */
export function moverEsquina(q, i, x, y, ancho, alto) {
  const n = q.map((p) => [...p]);
  n[i] = [limitar(x, 0, ancho - 1), limitar(y, 0, alto - 1)];
  return esConvexo(n) ? n : null;
}

/**
 * Desplaza en paralelo el lado i (de la esquina i a la i+1) segun el vector (dx, dy), proyectado
 * sobre su normal. Sus dos esquinas se deslizan por las rectas de los lados vecinos. Si alguna
 * esquina saldria de la imagen, el desplazamiento se acorta hasta el borde (busqueda binaria).
 * Devuelve el cuadrilatero nuevo o null si no hay movimiento valido.
 */
export function moverLado(q, i, dx, dy, ancho, alto) {
  const a = q[i], b = q[(i + 1) % 4];
  const prev = q[(i + 3) % 4], next = q[(i + 2) % 4];
  const lx = b[0] - a[0], ly = b[1] - a[1];
  const largo = Math.hypot(lx, ly);
  if (largo < 1e-9) return null;
  const nx = -ly / largo, ny = lx / largo;
  const total = dx * nx + dy * ny;
  const probar = (t) => {
    const a2 = [a[0] + nx * t, a[1] + ny * t];
    const b2 = [b[0] + nx * t, b[1] + ny * t];
    const pa = interseccion(prev, a, a2, b2);
    const pb = interseccion(b, next, a2, b2);
    if (!pa || !pb) return null;
    const n = q.map((p) => [...p]);
    n[i] = pa;
    n[(i + 1) % 4] = pb;
    return esConvexo(n) && dentroImagen(n, ancho, alto) ? n : null;
  };
  const completo = probar(total);
  if (completo) return completo;
  let lo = 0, hi = total, mejor = null;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    const r = probar(mid);
    if (r) { mejor = r; lo = mid; } else { hi = mid; }
  }
  return mejor;
}

/** Punto medio del lado i (donde va su asa). */
export function medioLado(q, i) {
  const a = q[i], b = q[(i + 1) % 4];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** Tamano de salida: el lado mas largo de cada par opuesto (+1, como en escanear.py). */
export function tamanoSalida(q) {
  const d = (p, r) => Math.hypot(p[0] - r[0], p[1] - r[1]);
  return {
    ancho: Math.round(Math.max(d(q[0], q[1]), d(q[3], q[2]))) + 1,
    alto: Math.round(Math.max(d(q[0], q[3]), d(q[1], q[2]))) + 1,
  };
}

/**
 * Homografia H (3x3, fila mayor, h33 = 1) que lleva origen[i] a destino[i].
 * Eliminacion gaussiana con pivoteo parcial sobre el sistema 8x8.
 */
export function homografia(origen, destino) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = origen[i], [u, v] = destino[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error("homografia singular");
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < 8; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = new Array(8);
  for (let r = 7; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < 8; k++) s -= A[r][k] * h[k];
    h[r] = s / A[r][r];
  }
  return [...h, 1];
}

export function aplicar(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/**
 * Endereza el cuadrilatero q de una imagen RGBA ({width, height, data}) con muestreo bilineal y
 * borde replicado. Devuelve {width, height, data: Uint8ClampedArray}. Version de referencia en JS;
 * en la fase C se sustituye por warpPerspective de OpenCV.js en un Web Worker.
 */
export function enderezar(imagen, q, maxPixeles = Infinity) {
  if (!esConvexo(q, 1)) throw new Error("recorte no valido");
  let { ancho, alto } = tamanoSalida(q);
  if (ancho * alto > maxPixeles) {
    // Se reduce la hoja manteniendo la proporcion (el filtro tarda en proporcion a los pixeles).
    const f = Math.sqrt(maxPixeles / (ancho * alto));
    ancho = Math.max(1, Math.round(ancho * f));
    alto = Math.max(1, Math.round(alto * f));
  }
  // Mapeo inverso: de cada pixel de salida al punto de la foto.
  const H = homografia(marcoCompleto(ancho, alto), q);
  const { width: W, height: Ht, data: src } = imagen;
  const out = new Uint8ClampedArray(ancho * alto * 4);
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      const w = H[6] * x + H[7] * y + H[8];
      let sx = (H[0] * x + H[1] * y + H[2]) / w;
      let sy = (H[3] * x + H[4] * y + H[5]) / w;
      sx = limitar(sx, 0, W - 1);
      sy = limitar(sy, 0, Ht - 1);
      const x0 = Math.min(Math.floor(sx), W - 2 < 0 ? 0 : W - 2);
      const y0 = Math.min(Math.floor(sy), Ht - 2 < 0 ? 0 : Ht - 2);
      const x1 = Math.min(x0 + 1, W - 1), y1 = Math.min(y0 + 1, Ht - 1);
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * W + x0) * 4, i10 = (y0 * W + x1) * 4;
      const i01 = (y1 * W + x0) * 4, i11 = (y1 * W + x1) * 4;
      const o = (y * ancho + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        out[o + c] = top * (1 - fy) + bot * fy; // Uint8ClampedArray ya redondea
      }
    }
  }
  return { width: ancho, height: alto, data: out };
}
