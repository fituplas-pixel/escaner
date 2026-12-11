// Prototipo de la PWA: abrir foto -> ajustar recorte -> enderezar -> filtro -> descargar.
// Todo en el navegador. La deteccion automatica llega en la fase C; mientras tanto el recorte
// empieza en toda la imagen.
import { EditorRecorte } from "./editor-recorte.js";
import { enderezar, marcoCompleto } from "./geometria.js";
import { crearPdf } from "./pdf.js";
import { FiltroParalelo } from "./filtro-paralelo.js";
import { componerDni, realceColor } from "./dni.js";
import { Visor } from "./visor.js";
import { cargar, nuevoId, pedirPersistencia, sincronizar } from "./almacen.js";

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
let fuente = null;    // archivo original de la foto en curso (para poder reeditar la hoja luego)
let editando = null;  // indice de la hoja que se esta reeditando, o null si es una hoja nueva

const editor = new EditorRecorte($("editor"));
const filtroParalelo = new FiltroParalelo();

function mostrar(nombre) {
  for (const [k, v] of Object.entries(vistas)) v.hidden = k !== nombre;
}

async function abrir(archivo, esquinas = null) {
  if (!archivo) return;
  fuente = archivo;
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
  editor.cargar(foto, esquinas ?? marcoCompleto(foto.width, foto.height));
  $("estado-recorte").textContent = "";
  $("detectar").removeAttribute("aria-disabled");
  if (!esquinas) detectarEnEditor(); // una foto nueva empieza con la hoja detectada
}

/* ------------------------------------------------------------ deteccion automatica de la hoja */

// Lado mayor de la copia que se manda al worker: la deteccion trabaja a 640 px, asi que basta con
// el doble (reducirla aqui con el canvas es rapido y evita copiar una foto de 12 MP).
const LADO_DETECCION = 1280;
let trabajadorDeteccion = null;
let peticionDeteccion = 0;

function detectar(lienzo) {
  trabajadorDeteccion ??= new Worker(new URL("./deteccion-worker.js", import.meta.url), { type: "module" });
  const f = Math.min(1, LADO_DETECCION / Math.max(lienzo.width, lienzo.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(lienzo.width * f));
  c.height = Math.max(1, Math.round(lienzo.height * f));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(lienzo, 0, 0, c.width, c.height);
  const imagen = ctx.getImageData(0, 0, c.width, c.height);
  const id = ++peticionDeteccion;
  return new Promise((resolver, rechazar) => {
    const alRecibir = ({ data }) => {
      if (data.id !== id) return;
      trabajadorDeteccion.removeEventListener("message", alRecibir);
      if (data.error) return rechazar(new Error(data.error));
      // De centros de pixel de la copia a la foto de trabajo.
      const sx = lienzo.width / c.width, sy = lienzo.height / c.height;
      resolver({
        id,
        detectado: data.detectado,
        esquinas: data.esquinas.map(([x, y]) => [(x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5]),
      });
    };
    trabajadorDeteccion.addEventListener("message", alRecibir);
    trabajadorDeteccion.postMessage({ id, imagen: { data: imagen.data, width: c.width, height: c.height } }, [imagen.data.buffer]);
  });
}

/** Busca la hoja en la foto del editor y coloca las esquinas, salvo que el usuario ya las movio. */
async function detectarEnEditor(forzar = false) {
  const lienzo = foto;
  if (!lienzo) return;
  const antes = JSON.stringify(editor.obtener());
  const estado = $("estado-recorte");
  estado.textContent = "Buscando la hoja…";
  $("detectar").setAttribute("aria-disabled", "true");
  try {
    const r = await detectar(lienzo);
    if (r.id !== peticionDeteccion || foto !== lienzo) return; // otra foto u otra deteccion
    if (!forzar && JSON.stringify(editor.obtener()) !== antes) { estado.textContent = ""; return; }
    if (r.detectado) {
      editor.establecer(r.esquinas);
      estado.textContent = "Hoja detectada. Ajusta las esquinas si hace falta.";
    } else {
      estado.textContent = "No encontré la hoja: ajusta las esquinas a mano.";
    }
  } catch (e) {
    if (foto === lienzo) estado.textContent = `No se pudo detectar la hoja: ${e.message}`;
  } finally {
    if (foto === lienzo) $("detectar").removeAttribute("aria-disabled");
  }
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

async function guardarHoja(lienzo, extra = {}, indice = null) {
  const blob = await new Promise((r) => lienzo.toBlob(r, "image/jpeg", 0.92));
  const hoja = {
    ...extra,
    id: nuevoId(),
    jpeg: new Uint8Array(await blob.arrayBuffer()),
    ancho: lienzo.width,
    alto: lienzo.height,
    url: URL.createObjectURL(blob),
  };
  if (indice === null) hojas.push(hoja);
  else {
    URL.revokeObjectURL(hojas[indice].url);
    hojas[indice] = hoja;
  }
}

/** Lo necesario para volver a abrir una hoja en el recorte y el filtro (solo hojas sueltas). */
function datosEdicion() {
  return { fuente, esquinas: editor.obtener(), filtro, giro };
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
  pedirPersistencia();
  if (editando !== null) {
    const i = editando;
    await guardarHoja(salida, { edicion: datosEdicion() }, i);
    editando = null;
    pintarHojas();
    mostrar("vacia");
    visor.abrir(i);
    return;
  }
  if (modo === "dni" && !dniAnverso) {
    dniAnverso = copiaLienzo(salida); // falta el reverso
  } else if (modo === "dni") {
    // Hoja A4 a tamano real: sin margen en el PDF para que la tarjeta mida 85,6 x 54 mm.
    await guardarHoja(componerDni(dniAnverso, salida), { margen: 0 });
    dniAnverso = null;
  } else {
    await guardarHoja(salida, { edicion: datosEdicion() });
  }
  pintarHojas();
  mostrar("vacia");
}

/** Textos y botones que dependen del modo (hoja o DNI) y del paso del DNI. */
function pintarModo() {
  const dni = modo === "dni" && editando === null;
  for (const b of document.querySelectorAll("[data-modo]")) b.setAttribute("aria-pressed", String(b.dataset.modo === modo));
  $("dni-estado").hidden = !dni;
  $("dni-cancelar").hidden = !dniAnverso;
  $("dni-texto").textContent = dniAnverso
    ? "Anverso listo. Ahora haz la foto del reverso."
    : "Haz la foto del anverso (la cara con la foto).";
  const paso = dni ? (dniAnverso ? "DNI · Reverso" : "DNI · Anverso") : "";
  for (const p of document.querySelectorAll(".paso-dni")) { p.textContent = paso; p.hidden = !dni; }
  $("anadir").textContent = editando !== null ? "Guardar cambios" : !dni ? "Añadir al PDF" : dniAnverso ? "Añadir DNI al PDF" : "Siguiente: reverso";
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

// Guardado en el dispositivo: no se escribe nada hasta haber leido lo que ya habia guardado.
let almacenListo = false;
let almacenFalla = false;
function persistir() {
  if (!almacenListo) return;
  sincronizar(hojas).then(
    () => { almacenFalla = false; },
    (e) => { almacenFalla = true; console.warn("No se pudieron guardar las hojas:", e); },
  );
}

function pintarHojas() {
  pintarModo();
  persistir();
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
    const ver = document.createElement("button");
    ver.type = "button";
    ver.className = "hoja-ver";
    ver.setAttribute("aria-label", `Ver la hoja ${i + 1} a pantalla completa`);
    ver.addEventListener("click", () => visor.abrir(i));
    const img = document.createElement("img");
    img.src = hoja.url;
    img.alt = "";
    ver.append(img);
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
      boton("✕", `Quitar la hoja ${i + 1}`, () => quitarHoja(i)),
    );
    pie.append(num, botones);
    li.append(ver, pie);
    lista.append(li);
  });
}

const NOMBRE_PDF = "documento.pdf";
const archivoPdf = () => new File([crearPdf(hojas)], NOMBRE_PDF, { type: "application/pdf" });

// Compartir (WhatsApp, correo, AirDrop, Archivos...) con el menu del sistema, si el navegador
// permite compartir archivos. Si no, el boton no se muestra.
function puedeCompartir() {
  try {
    return Boolean(navigator.canShare?.({ files: [new File([new Uint8Array(1)], NOMBRE_PDF, { type: "application/pdf" })] }));
  } catch { return false; }
}
$("compartir").hidden = !puedeCompartir();
$("compartir").addEventListener("click", async () => {
  try {
    await navigator.share({ files: [archivoPdf()], title: "Documento escaneado" });
  } catch (e) {
    if (e.name !== "AbortError") alert(`No se pudo compartir: ${e.message}`);
  }
});

function guardarPdf() {
  const url = URL.createObjectURL(archivoPdf());
  const a = document.createElement("a");
  a.href = url;
  a.download = NOMBRE_PDF;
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
    if (ev.target.files[0]) { editando = null; pintarModo(); } // una foto nueva no reemplaza la hoja en edicion
    abrir(ev.target.files[0]).catch((e) => alert(`No se pudo abrir la imagen: ${e.message}`));
    ev.target.value = "";
  });
}

$("toda").addEventListener("click", () => {
  peticionDeteccion++; // una deteccion en curso ya no mueve las esquinas
  $("detectar").removeAttribute("aria-disabled");
  $("estado-recorte").textContent = "";
  editor.establecer(marcoCompleto(foto.width, foto.height));
});
$("detectar").addEventListener("click", () => detectarEnEditor(true));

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
  const reabrir = editando;
  editando = null;
  fuente = null;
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
  if (reabrir !== null) visor.abrir(reabrir); // al editar, descartar solo cancela los cambios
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

/* ------------------------------------------------------------ visor a pantalla completa */

const visor = new Visor($("visor"), {
  hojas: () => hojas,
  alCambiar: (i) => { $("visor-editar").hidden = !hojas[i]?.edicion; },
});

function quitarHoja(i) {
  URL.revokeObjectURL(hojas[i].url);
  hojas.splice(i, 1);
  pintarHojas();
}

/** Gira una hoja ya guardada un cuarto de vuelta (paso = 1 horario, -1 antihorario). */
async function girarHoja(i, paso) {
  const hoja = hojas[i];
  const img = new Image();
  img.src = hoja.url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalHeight;
  c.height = img.naturalWidth;
  const ctx = c.getContext("2d");
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((paso * Math.PI) / 2);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  const extra = { ...hoja };
  if (extra.edicion) extra.edicion = { ...extra.edicion, giro: (extra.edicion.giro + paso + 4) % 4 };
  await guardarHoja(c, extra, i);
  pintarHojas();
  visor.refrescar();
}

let girando = false;
for (const [id, paso] of [["visor-girar-izq", -1], ["visor-girar-der", 1]]) {
  $(id).addEventListener("click", () => {
    if (girando) return;
    girando = true;
    girarHoja(visor.indice, paso)
      .catch((e) => alert(`No se pudo girar la hoja: ${e.message}`))
      .finally(() => { girando = false; });
  });
}

$("visor-quitar").addEventListener("click", () => {
  const i = visor.indice;
  if (!confirm(`¿Quitar la hoja ${i + 1} del PDF?`)) return;
  quitarHoja(i);
  visor.ir(Math.min(i, hojas.length - 1));
});

$("visor-editar").addEventListener("click", async () => {
  const i = visor.indice;
  const e = hojas[i]?.edicion;
  if (!e) return;
  visor.cerrar();
  try {
    await abrir(e.fuente, e.esquinas);
  } catch (err) {
    alert(`No se pudo abrir la hoja: ${err.message}`);
    return;
  }
  editando = i;
  filtro = e.filtro;
  giro = e.giro;
  pintarModo();
});

$("vaciar").addEventListener("click", () => {
  if (!confirm(`¿Quitar las ${hojas.length} hojas del PDF?`)) return;
  for (const h of hojas) URL.revokeObjectURL(h.url);
  hojas.length = 0;
  pintarHojas();
});
// Las hojas solo viven en memoria: avisar antes de cerrar o recargar la pagina.
window.addEventListener("beforeunload", (e) => {
  if (hojas.length && (!almacenListo || almacenFalla)) e.preventDefault();
});

// Recupera las hojas guardadas en el dispositivo la ultima vez.
cargar().then(
  (guardadas) => {
    for (const h of guardadas) h.url = URL.createObjectURL(new Blob([h.jpeg], { type: "image/jpeg" }));
    hojas.unshift(...guardadas);
    almacenListo = true;
    pintarHojas();
    if (hojas.length) pedirPersistencia();
  },
  (e) => {
    almacenFalla = true;
    console.warn("No se pudieron leer las hojas guardadas:", e);
  },
);

// Modo sin conexion e instalacion (plan D3). Solo en contexto seguro (HTTPS o localhost).
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register(new URL("../sw.js", import.meta.url), { scope: "../" }).catch((e) => {
    console.warn("No se pudo registrar el modo sin conexion:", e);
  });
}
