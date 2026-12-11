// Modo DNI: las dos caras en una A4 a tamano real, filtro "Color" y pagina del PDF sin margen.
import test from "node:test";
import assert from "node:assert/strict";
import { disposicionDni, realceColor, TARJETA_MM, A4_MM } from "../src/dni.js";
import { crearPdf } from "../src/pdf.js";

const A4_300 = [2480, 3508]; // A4 a 300 ppp

test("cada cara mide 85,6 x 54 mm en la hoja y va centrada; anverso arriba, reverso abajo", () => {
  const [w, h] = A4_300, pxmm = w / A4_MM[0];
  const [a, r] = disposicionDni(w, h, [{ w: 1712, h: 1080 }, { w: 856, h: 540 }]);
  for (const c of [a, r]) {
    assert.ok(Math.abs(c.w / pxmm - TARJETA_MM[0]) < 0.2, `ancho ${c.w / pxmm} mm`);
    assert.ok(Math.abs(c.h / pxmm - TARJETA_MM[1]) < 0.2, `alto ${c.h / pxmm} mm`);
    assert.ok(Math.abs(c.x + c.w / 2 - w / 2) < 1, "centrada");
  }
  assert.ok(a.y + a.h < r.y, "el anverso queda encima del reverso sin solaparse");
  assert.ok(a.y > 0 && r.y + r.h < h, "dentro de la hoja");
});

test("una cara con otra proporcion no se deforma: cabe en la caja de la tarjeta", () => {
  const [w, h] = A4_300, pxmm = w / A4_MM[0];
  const [c] = disposicionDni(w, h, [{ w: 1000, h: 1000 }]);
  assert.ok(Math.abs(c.w - c.h) < 1e-6, "cuadrada sigue cuadrada");
  assert.ok(c.h / pxmm <= TARJETA_MM[1] + 0.01 && c.w / pxmm <= TARJETA_MM[0] + 0.01);
});

test("filtro Color: estira los niveles sin quemar ni cambiar el tono", () => {
  const n = 1000, data = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = 60 + (i % 140); // foto apagada: 60..199
    data.set([v * 0.5, v * 0.9, v, 255], i * 4); // cian
  }
  const out = realceColor({ data, width: n, height: 1 });
  let min = 255, max = 0;
  for (let i = 0; i < n; i++) {
    const y = 0.299 * out[i * 4] + 0.587 * out[i * 4 + 1] + 0.114 * out[i * 4 + 2];
    min = Math.min(min, y); max = Math.max(max, y);
  }
  assert.ok(max - min > 180, `mas contraste (antes 140 niveles): ${min}..${max}`);
  const medio = Array.from(out.slice(500 * 4, 500 * 4 + 3)); // un pixel de tono medio
  assert.ok(medio[2] > medio[1] && medio[1] > medio[0], `sigue siendo cian ${medio}`);
  assert.ok(medio[2] < 255 && medio[0] > 0, `no quemado ${medio}`);
  assert.ok(out.every((v, i) => i % 4 !== 3 || v === 255), "opaco");
});

test("PDF: con margen 0 la imagen ocupa la hoja entera (DNI a tamano real)", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const txt = (b) => new TextDecoder("latin1").decode(b);
  const sin = txt(crearPdf([{ jpeg, ancho: 2480, alto: 3508, margen: 0 }]));
  assert.match(sin, /q 595\.\d\d 0 0 841\.\d\d 0\.\d\d 0\.\d\d cm/);
  const con = txt(crearPdf([{ jpeg, ancho: 2480, alto: 3508 }]));
  assert.doesNotMatch(con, /q 595\.\d\d 0 0 841/);
});
