/* Service worker de Ananda 3D.
   - La app (index, íconos) se guarda para abrir rápido y funcionar aunque falle la señal.
   - Siempre intenta bajar la versión más nueva primero.
   - Nunca guarda los datos de Drive (eso siempre va directo a Apps Script). */
const CACHE = "ananda3d-v10";
const APP_FILES = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png",
  "vendor/tailwind.css?v=9", "vendor/lucide-0.460.0-iconos.min.js?v=1"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;                       // los guardados (POST) van directo
  const url = new URL(req.url);
  if (url.pathname.includes("/base/e/")) return;             // los ebooks pesan mucho para guardarlos en el teléfono
  if (url.pathname.endsWith(".mp4")) return;                // los videos van directo (se piden por partes)
  if (url.hostname.endsWith("google.com") || url.hostname.endsWith("googleusercontent.com")) return;

  if (url.origin === self.location.origin) {
    // Archivos de la app: primero internet, si no hay, la copia guardada.
    e.respondWith(
      // "no-cache" obliga a preguntarle al servidor si hay algo nuevo, en vez de
      // usar la copia que el navegador guarda por su cuenta hasta diez minutos.
      fetch(req, { cache: "no-cache" })
        .then((resp) => {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return resp;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match("index.html")))
    );
    return;
  }

  // Librerías externas (diseño, íconos, escáner): copia guardada si existe, si no internet.
  e.respondWith(
    caches.match(req).then((cached) =>
      cached ||
      fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return resp;
      })
    )
  );
});
