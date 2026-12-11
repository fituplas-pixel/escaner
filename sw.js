// Service worker: guarda la app en cache para que funcione sin conexion.
// Estrategia: cache primero para los archivos de la app; nada de la app sale a la red salvo para
// actualizarse. Al cambiar cualquier archivo, sube VERSION para que se descargue la nueva version.
const VERSION = "escaner-v15";
const ARCHIVOS = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "src/almacen.js",
  "src/app.js",
  "src/deteccion.js",
  "src/deteccion-worker.js",
  "src/dni.js",
  "src/editor-recorte.js",
  "src/estilos.css",
  "src/filtro-worker.js",
  "src/filtro-paralelo.js",
  "src/filtro.js",
  "src/geometria.js",
  "src/pdf.js",
  "src/visor.js",
  "iconos/icono-192.png",
  "iconos/icono-512.png",
  "iconos/icono-mascara-512.png",
  "iconos/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  // cache: "reload" evita copiar al cache una version vieja guardada por el navegador.
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(ARCHIVOS.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      // Navegacion sin conexion a una ruta desconocida: se sirve la pagina principal.
      return fetch(req).catch(() => (req.mode === "navigate" ? caches.match("./") : Response.error()));
    }),
  );
});
