// PDF minimo sin dependencias: una pagina A4 por imagen JPEG (filtro DCTDecode, el JPEG va dentro
// tal cual). La orientacion de la pagina (vertical u horizontal) sigue a la de la imagen y la
// imagen se centra con un margen pequeno, sin deformarla.

const A4 = [595.28, 841.89]; // puntos (1/72 de pulgada)
const MARGEN = 18;

const texto = (s) => new TextEncoder().encode(s);

/**
 * @param {{jpeg: Uint8Array, ancho: number, alto: number, margen?: number}[]} paginas  JPEG RGB y su
 *   tamano en px; margen en puntos (0 = la imagen ocupa la hoja entera, p. ej. el DNI a tamano real)
 * @returns {Uint8Array} bytes del PDF
 */
export function crearPdf(paginas) {
  if (!paginas.length) throw new Error("PDF sin paginas");
  const partes = [];
  const desplazamientos = [];
  let largo = 0;
  const poner = (b) => { partes.push(b); largo += b.length; };
  const objeto = (n, cuerpo) => {
    desplazamientos[n] = largo;
    poner(texto(`${n} 0 obj\n`));
    for (const b of cuerpo) poner(typeof b === "string" ? texto(b) : b);
    poner(texto("\nendobj\n"));
  };

  poner(texto("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"));
  // 1 = catalogo, 2 = arbol de paginas, despues 3 objetos por pagina: pagina, imagen, contenido.
  const n = paginas.length;
  const kids = paginas.map((_, i) => `${3 + 3 * i} 0 R`).join(" ");
  objeto(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  objeto(2, [`<< /Type /Pages /Count ${n} /Kids [${kids}] >>`]);
  paginas.forEach(({ jpeg, ancho, alto, margen = MARGEN }, i) => {
    const [pw, ph] = ancho > alto ? [A4[1], A4[0]] : A4;
    const esc = Math.min((pw - 2 * margen) / ancho, (ph - 2 * margen) / alto);
    const w = ancho * esc, h = alto * esc;
    const x = (pw - w) / 2, y = (ph - h) / 2;
    const pag = 3 + 3 * i, img = pag + 1, cont = pag + 2;
    const f = (v) => v.toFixed(2);
    objeto(pag, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] `
      + `/Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${cont} 0 R >>`,
    ]);
    objeto(img, [
      `<< /Type /XObject /Subtype /Image /Width ${ancho} /Height ${alto} /ColorSpace /DeviceRGB `
      + `/BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg,
      "\nendstream",
    ]);
    const flujo = `q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(y)} cm /Im0 Do Q`;
    objeto(cont, [`<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`]);
  });

  const total = 3 + 3 * n;
  const inicioXref = largo;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let k = 1; k < total; k++) xref += `${String(desplazamientos[k]).padStart(10, "0")} 00000 n \n`;
  poner(texto(`${xref}trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`));

  const salida = new Uint8Array(largo);
  let p = 0;
  for (const b of partes) { salida.set(b, p); p += b.length; }
  return salida;
}
