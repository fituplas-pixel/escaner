// DNI (y cualquier tarjeta ID-1): las dos caras en una hoja A4 blanca, a tamano real, una debajo de
// otra. Ademas, el filtro "Color": realce suave para tarjetas y fotos (el filtro "Documento" toma
// la tarjeta entera por papel y la satura).

export const A4_MM = [210, 297];
export const TARJETA_MM = [85.6, 53.98]; // ISO/IEC 7810 ID-1 (DNI, tarjetas bancarias)
// Centro vertical de cada cara en la hoja (fraccion del alto): anverso arriba, reverso abajo.
const CENTROS = [0.27, 0.68];

/**
 * Rectangulos (px de la hoja) donde va cada cara. Cada cara se ajusta sin deformarse a la caja de
 * la tarjeta y se centra en ella.
 * @param {number} anchoHoja @param {number} altoHoja  @param {{w:number,h:number}[]} caras
 * @returns {{x:number,y:number,w:number,h:number}[]}
 */
export function disposicionDni(anchoHoja, altoHoja, caras) {
  const pxmm = anchoHoja / A4_MM[0];
  const cw = TARJETA_MM[0] * pxmm, ch = TARJETA_MM[1] * pxmm;
  return caras.map(({ w, h }, i) => {
    const e = Math.min(cw / w, ch / h);
    const rw = w * e, rh = h * e;
    return { x: (anchoHoja - rw) / 2, y: altoHoja * CENTROS[i] - rh / 2, w: rw, h: rh };
  });
}

/** Si la cara quedo vertical (tarjeta girada), la gira 90 grados para que quede horizontal. */
function horizontal(cara) {
  if (cara.height <= cara.width) return cara;
  const c = document.createElement("canvas");
  c.width = cara.height;
  c.height = cara.width;
  const ctx = c.getContext("2d");
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(cara, -cara.width / 2, -cara.height / 2);
  return c;
}

/**
 * Hoja A4 blanca con el anverso arriba y el reverso abajo, a tamano real.
 * @param {HTMLCanvasElement} anverso @param {HTMLCanvasElement} reverso
 * @param {number} ppp resolucion de la hoja (300 = calidad de impresion)
 */
export function componerDni(anverso, reverso, ppp = 300) {
  const ancho = Math.round((A4_MM[0] / 25.4) * ppp), alto = Math.round((A4_MM[1] / 25.4) * ppp);
  const hoja = document.createElement("canvas");
  hoja.width = ancho;
  hoja.height = alto;
  const ctx = hoja.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, ancho, alto);
  ctx.imageSmoothingQuality = "high";
  const caras = [horizontal(anverso), horizontal(reverso)];
  disposicionDni(ancho, alto, caras.map((c) => ({ w: c.width, h: c.height }))).forEach((r, i) => {
    ctx.drawImage(caras[i], r.x, r.y, r.w, r.h);
  });
  return hoja;
}

/**
 * Filtro "Color": estira los niveles (percentiles 0,5 y 99,5 del brillo, igual en los tres canales
 * para no cambiar el tono) y realza un poco la saturacion. Devuelve un RGBA nuevo.
 * @param {{data:Uint8ClampedArray,width:number,height:number}} img
 */
export function realceColor(img, { saturacion = 1.15, recorte = 0.005 } = {}) {
  const { data } = img, N = data.length / 4;
  const hist = new Uint32Array(256);
  for (let i = 0; i < N; i++) {
    hist[Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2])]++;
  }
  const limite = (q) => {
    let s = 0;
    for (let v = 0; v < 256; v++) if ((s += hist[v]) >= q * N) return v;
    return 255;
  };
  const lo = limite(recorte), hi = Math.max(lo + 1, limite(1 - recorte));
  const esc = 255 / (hi - lo);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const r = (data[o] - lo) * esc, g = (data[o + 1] - lo) * esc, b = (data[o + 2] - lo) * esc;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    out[o] = y + (r - y) * saturacion;
    out[o + 1] = y + (g - y) * saturacion;
    out[o + 2] = y + (b - y) * saturacion;
    out[o + 3] = 255;
  }
  return out;
}
