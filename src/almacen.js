// Guarda las hojas del PDF en el propio dispositivo (IndexedDB) para no perderlas si se cierra la
// app o el navegador la descarga de memoria (frecuente en Safari del iPhone). Nada sale del equipo.
// Cada hoja es un registro con su id; el orden va aparte. Solo se escriben las hojas nuevas o
// cambiadas (una hoja girada o reeditada es un objeto nuevo con id nuevo).

const BD = "escaner";
const HOJAS = "hojas";
const META = "meta";

let bd = null;

function abrirBd() {
  if (bd) return bd;
  bd = new Promise((resolver, rechazar) => {
    const p = indexedDB.open(BD, 1);
    p.onupgradeneeded = () => {
      p.result.createObjectStore(HOJAS);
      p.result.createObjectStore(META);
    };
    p.onsuccess = () => resolver(p.result);
    p.onerror = () => rechazar(p.error);
  });
  bd.catch(() => { bd = null; });
  return bd;
}

const fin = (tx) => new Promise((resolver, rechazar) => {
  tx.oncomplete = () => resolver();
  tx.onerror = tx.onabort = () => rechazar(tx.error ?? new Error("transaccion abortada"));
});

const pedir = (req) => new Promise((resolver, rechazar) => {
  req.onsuccess = () => resolver(req.result);
  req.onerror = () => rechazar(req.error);
});

/** Id nuevo para una hoja. */
export function nuevoId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Lo que se guarda de una hoja: todo menos la URL temporal de la miniatura. */
function registro(hoja) {
  const { url, ...resto } = hoja;
  return resto;
}

const guardadas = new Set();
let cola = Promise.resolve();

/**
 * Deja el almacen igual que la lista de hojas. Las llamadas se encadenan, así que el orden final
 * siempre es el de la ultima llamada.
 * @param {Array<{id: string}>} hojas
 */
export function sincronizar(hojas) {
  const copia = hojas.slice();
  cola = cola.catch(() => {}).then(async () => {
    const db = await abrirBd();
    const tx = db.transaction([HOJAS, META], "readwrite");
    const almacen = tx.objectStore(HOJAS);
    const ids = new Set(copia.map((h) => h.id));
    for (const h of copia) if (!guardadas.has(h.id)) almacen.put(registro(h), h.id);
    for (const id of guardadas) if (!ids.has(id)) almacen.delete(id);
    tx.objectStore(META).put(copia.map((h) => h.id), "orden");
    await fin(tx);
    guardadas.clear();
    for (const id of ids) guardadas.add(id);
  });
  return cola;
}

/** Recupera las hojas guardadas, en su orden, sin URL (la pone quien las muestra). */
export async function cargar() {
  const db = await abrirBd();
  const tx = db.transaction([HOJAS, META], "readonly");
  const orden = (await pedir(tx.objectStore(META).get("orden"))) ?? [];
  const hojas = [];
  for (const id of orden) {
    const h = await pedir(tx.objectStore(HOJAS).get(id));
    if (h) hojas.push({ ...h, id });
  }
  // Registros que no estan en el orden (una escritura cortada): se quedan fuera y se borran luego.
  const todas = await pedir(tx.objectStore(HOJAS).getAllKeys());
  for (const id of todas) guardadas.add(id);
  return hojas;
}

/** Pide al navegador que no borre estos datos para liberar espacio (si lo permite). */
export async function pedirPersistencia() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* sin soporte: no pasa nada */ }
}
