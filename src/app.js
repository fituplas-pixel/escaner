// Prototipo de la PWA: abrir foto -> ajustar recorte -> enderezar -> filtro -> descargar.
// Todo en el navegador. La deteccion automatica llega en la fase C; mientras tanto el recorte
// empieza en toda la imagen.
import { EditorRecorte } from "./editor-recorte.js";
import { enderezar, marcoCompleto } from "./geometria.js";
import { crearPdf } from "./pdf.js";
import { FiltroParalelo } from "./filtro-paralelo.js";
import { componerDni, realceColor } from "./dni.js";

const MAX_PIXELES = 12e6; // limite de canvas y memoria de Safari en iPhone (plan C3)
// Tope de la hoja enderezada: una A4 a ~300 ppp. La referencia entrega 4-6 MP por pagina; por encima
// de esto el filtro tarda mas sin ganar legibilidad.
const MAX_HOJA = 8e6;
const FILTROS = {
  documento: { color_tinta: 1 }, // fondo blanco, texto negro, sellos y tinta de color con su color
  color: "color",                // realce suave (tarjetas, fotos): ver realceColor en dni.js
  gris: { color_tinta: 0 },      // todo en gris, como la referencia
  original: null,                // solo recortado y enderezado
};

const $ = (id) => document.getElementById(id);
const vistas = { vacia: $("vista-vacia"), editor: $("vista-editor"), resultado: $("vista-resultado") };
let foto = null;      // canvas con la foto a resolucion de trabajo
let plano = null;     // documento enderezado (RGBA), base de los filtros
let filtro = "documento";
let urlDescarga = null;
let peticion = 0;
let giro = 0;          // cuartos de vuelta en sentido horario (0-3)
let ultimo = null;    // ultima imagen filtrada (sin girar)
const hojas = [];     // hojas del PDF: {jpeg, ancho, alto, url, margen?}
let modo = "hoja";    // "hoja" o "dni" (anverso y reverso en una misma hoja A4)
let dniAnverso = null; // canvas del anverso ya hecho, a la espera del reverso

const editor = new EditorRecorte($("editor"));
const filtroParalelo = new FiltroParalelo();

function mostrar(nombre) {
  for (const [k, v] of Object.entries(vistas)) v.hidden = k !== nombre;
}

async function abrir(archivo) {
  if (!archivo) return;
  // imageOrientation respeta la rotacion EXIF de las fotos del movil.
  const mapa = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const f = Math.min(1, Math.sqrt(MAX_PIXELES / (mapa.width * mapa.height)));
  foto = document.createElement("canvas");
  foto.width = Math.round(mapa.width * f);
  foto.height = Math.round(mapa.height * f);
  foto.getContext("2d").drawImage(mapa, 0, 0, foto.width, foto.height);
  mapa.close();
  giro = 0;
  mostrar("editor");
  editor.cargar(foto, marcoCompleto(foto.width, foto.height));
}

function pintar(img) {
  ultimo = img;
  const plana = document.createElement("canvas");
  plana.width = img.width;
  plana.height = img.height;
  plana.getContext("2d").putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  const salida = $("resultado");
  const tumbada = giro % 2 === 1;
  salida.width = tumbada ? img.height : img.width;
  salida.height = tumbada ? img.width : img.height;
  const ctx = salida.getContext("2d");
  ctx.save();
  ctx.translate(salida.width / 2, salida.height / 2);
  ctx.rotate((giro * Math.PI) / 2);
  ctx.drawImage(plana, -img.width / 2, -img.height / 2);
  ctx.restore();
  salida.toBlob((blob) => {
    if (ultimo !== img) return; // la foto se descarto (o cambio) mientras se codificaba
    if (urlDescarga) URL.revokeObjectURL(urlDescarga);
    urlDescarga = URL.createObjectURL(blob);
    $("descargar").href = urlDescarga;
    $("descargar").removeAttribute("aria-disabled");
    $("anadir").removeAttribute("aria-disabled");
  }, "image/jpeg", 0.92);
}

function girar(paso) {
  giro = (giro + paso + 4) % 4;
  if (ultimo) pintar(ultimo);
}

async function guardarHoja(lienzo, extra = {}) {
  const blob = await new Promise((r) => lienzo.toBlob(r, "image/jpeg", 0.92));
  hojas.push({
    jpeg: new Uint8Array(await blob.arrayBuffer()),
    ancho: lienzo.width,
    alto: lienzo.height,
    url: URL.createObjectURL(blob),
    ...extra,
  });
}

function copiaLienzo(origen) {
  const c = document.createElement("canvas");
  c.width = origen.width;
  c.height = origen.height;
  c.getContext("2d").drawImage(origen, 0, 0);
  return c;
}

async function anadirHoja() {
  const salida = $("resultado");
  if (modo === "dni" && !dniAnverso) {
    dniAnverso = copiaLienzo(salida); // falta el reverso
  } else if (modo === "dni") {
    // Hoja A4 a tamano real: sin margen en el PDF para que la tarjeta mida 85,6 x 54 mm.
    await guardarHoja(componerDni(dniAnverso, salida), { margen: 0 });
    dniAnverso = null;
  } else {
    await guardarHoja(salida);
  }
  pintarHojas();
  mostrar("vacia");
}

/** Textos y botones que dependen del modo (hoja o DNI) y del paso del DNI. */
function pintarModo() {
  const dni = modo === "dni";
  for (const b of document.querySelectorAll("[data-modo]")) b.setAttribute("aria-pressed", String(b.dataset.modo === modo));
  $("dni-estado").hidden = !dni;
  $("dni-cancelar").hidden = !dniAnverso;
  $("dni-texto").textContent = dniAnverso
    ? "Anverso listo. Ahora haz la foto del reverso."
    : "Haz la foto del anverso (la cara con la foto).";
  const paso = dni ? (dniAnverso ? "DNI · Reverso" : "DNI · Anverso") : "";
  for (const p of document.querySelectorAll(".paso-dni")) { p.textContent = paso; p.hidden = !dni; }
  $("anadir").textContent = !dni ? "Añadir al PDF" : dniAnverso ? "Añadir DNI al PDF" : "Siguiente: reverso";
}

function cambiarModo(nuevo) {
  if (nuevo === modo) return;
  if (dniAnverso && !confirm("¿Descartar el anverso del DNI que ya hiciste?")) return;
  dniAnverso = null;
  modo = nuevo;
  filtro = modo === "dni" ? "color" : "documento";
  pintarModo();
}

function boton(texto, etiqueta, accion, desactivado = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = texto;
  b.setAttribute("aria-label", etiqueta);
  b.title = etiqueta;
  b.disabled = desactivado;
  b.addEventListener("click", accion);
  return b;
}

function pintarHojas() {
  pintarModo();
  const n = hojas.length;
  $("sin-hojas").hidden = n > 0;
  $("con-hojas").hidden = n === 0;
  $("acciones-pdf").hidden = n === 0;
  $("titulo-hojas").textContent = `PDF: ${n} ${n === 1 ? "hoja" : "hojas"}`;
  const lista = $("hojas");
  lista.replaceChildren();
  hojas.forEach((hoja, i) => {
    const li = document.createElement("li");
    li.className = "hoja";
    const img = document.createElement("img");
    img.src = hoja.url;
    img.alt = `Hoja ${i + 1}`;
    const pie = document.createElement("div");
    pie.className = "hoja-pie";
    const num = document.createElement("span");
    num.className = "hoja-num";
    num.textContent = String(i + 1);
    const botones = document.createElement("div");
    botones.className = "hoja-botones";
    const mover = (d) => () => {
      [hojas[i], hojas[i + d]] = [hojas[i + d], hojas[i]];
      pintarHojas();
    };
    botones.append(
      boton("←", `Mover la hoja ${i + 1} antes`, mover(-1), i === 0),
      boton("→", `Mover la hoja ${i + 1} después`, mover(1), i === n - 1),
      boton("✕", `Quitar la hoja ${i + 1}`, () => {
        URL.revokeObjectURL(hoja.url);
        hojas.splice(i, 1);
        pintarHojas();
      }),
    );
    pie.append(num, botones);
    li.append(img, pie);
    lista.append(li);
  });
}

function guardarPdf() {
  const pdf = crearPdf(hojas);
  const url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "documento.pdf";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function aplicarFiltro() {
  for (const b of document.querySelectorAll("[data-filtro]")) {
    b.setAttribute("aria-pressed", String(b.dataset.filtro === filtro));
  }
  const params = FILTROS[filtro];
  if (!params || params === "color") {
    peticion++; // un filtro "Documento" en marcha ya no se pinta
    $("estado").textContent = "";
    pintar(params ? { width: plano.width, height: plano.height, data: realceColor(plano) } : plano);
    return;
  }
  const id = ++peticion;
  $("estado").textContent = "Procesando…";
  $("descargar").setAttribute("aria-disabled", "true");
  $("anadir").setAttribute("aria-disabled", "true");
  const t0 = performance.now();
  filtroParalelo.filtrar(plano, params).then(
    (data) => {
      if (id !== peticion) return; // respuesta de un filtro ya sustituido
      $("estado").textContent = "";
      $("estado").dataset.ms = String(Math.round(performance.now() - t0));
      pintar({ width: plano.width, height: plano.height, data });
    },
    (e) => {
      if (id === peticion) $("estado").textContent = `Error del filtro: ${e.message}`;
    },
  );
}

for (const id of ["camara", "archivo"]) {
  $(id).addEventListener("change", (ev) => {
    abrir(ev.target.files[0]).catch((e) => alert(`No se pudo abrir la imagen: ${e.message}`));
    ev.target.value = "";
  });
}

$("toda").addEventListener("click", () => editor.establecer(marcoCompleto(foto.width, foto.height)));

$("aplicar").addEventListener("click", () => {
  const ctx = foto.getContext("2d", { willReadFrequently: true });
  plano = enderezar(ctx.getImageData(0, 0, foto.width, foto.height), editor.obtener(), MAX_HOJA);
  mostrar("resultado");
  aplicarFiltro();
});

for (const b of document.querySelectorAll("[data-filtro]")) {
  b.addEventListener("click", () => {
    filtro = b.dataset.filtro;
    aplicarFiltro();
  });
}

$("volver").addEventListener("click", () => mostrar("editor"));

/** Descarta la foto en curso (antes o despues de recortar) y vuelve a la lista de hojas del PDF. */
function descartar() {
  peticion++; // un filtro que aun este en marcha ya no se pinta
  foto = plano = ultimo = null;
  giro = 0;
  if (urlDescarga) URL.revokeObjectURL(urlDescarga);
  urlDescarga = null;
  $("descargar").removeAttribute("href");
  $("descargar").setAttribute("aria-disabled", "true");
  $("estado").textContent = "";
  pintarHojas();
  mostrar("vacia");
}
$("descartar-recorte").addEventListener("click", descartar);
$("descartar-resultado").addEventListener("click", descartar);
$("girar-izq").addEventListener("click", () => girar(-1));
$("girar-der").addEventListener("click", () => girar(1));
$("anadir").addEventListener("click", () => {
  anadirHoja().catch((e) => { $("estado").textContent = `No se pudo añadir la hoja: ${e.message}`; });
});
$("pdf").addEventListener("click", guardarPdf);
for (const b of document.querySelectorAll("[data-modo]")) b.addEventListener("click", () => cambiarModo(b.dataset.modo));
$("dni-cancelar").addEventListener("click", () => {
  if (!confirm("¿Descartar el anverso del DNI que ya hiciste?")) return;
  dniAnverso = null;
  pintarModo();
});
pintarModo();
$("vaciar").addEventListener("click", () => {
  if (!confirm(`¿Quitar las ${hojas.length} hojas del PDF?`)) return;
  for (const h of hojas) URL.revokeObjectURL(h.url);
  hojas.length = 0;
  pintarHojas();
});
// Las hojas solo viven en memoria: avisar antes de cerrar o recargar la pagina.
window.addEventListener("beforeunload", (e) => {
  if (hojas.length) e.preventDefault();
});

// Modo sin conexion e instalacion (plan D3). Solo en contexto seguro (HTTPS o localhost).
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register(new URL("../sw.js", import.meta.url), { scope: "../" }).catch((e) => {
    console.warn("No se pudo registrar el modo sin conexion:", e);
  });
}
