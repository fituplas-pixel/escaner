// Ejecutar desde la raiz: node --test web/pruebas/
import test from "node:test";
import assert from "node:assert/strict";
import { crearPdf } from "../src/pdf.js";

// "JPEG" falso: el PDF no lo decodifica, solo lo incrusta.
const jpeg = Uint8Array.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
const latin1 = (b) => Buffer.from(b).toString("latin1");

test("cabecera, final y una pagina por imagen", () => {
  const s = latin1(crearPdf([{ jpeg, ancho: 100, alto: 140 }, { jpeg, ancho: 140, alto: 100 }]));
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(s.trimEnd().endsWith("%%EOF"));
  assert.match(s, /\/Type \/Pages \/Count 2 \/Kids \[3 0 R 6 0 R\]/);
  assert.match(s, /\/MediaBox \[0 0 595\.28 841\.89\]/, "vertical");
  assert.match(s, /\/MediaBox \[0 0 841\.89 595\.28\]/, "horizontal");
});

test("la tabla xref apunta al inicio exacto de cada objeto", () => {
  const s = latin1(crearPdf([{ jpeg, ancho: 10, alto: 10 }]));
  const inicio = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.ok(s.startsWith("xref", inicio));
  const filas = s.slice(inicio).split("\n").slice(3, 3 + 5);
  filas.forEach((fila, k) => {
    const off = Number(fila.slice(0, 10));
    assert.ok(s.startsWith(`${k + 1} 0 obj`, off), `objeto ${k + 1} en ${off}`);
  });
});

test("el JPEG va dentro sin cambios y con su longitud", () => {
  const s = latin1(crearPdf([{ jpeg, ancho: 10, alto: 10 }]));
  assert.ok(s.includes(`/Length ${jpeg.length} >>\nstream\n${latin1(jpeg)}\nendstream`));
});

test("sin paginas: error", () => assert.throws(() => crearPdf([])));
