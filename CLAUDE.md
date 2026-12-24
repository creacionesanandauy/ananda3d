# Ananda 3D — reglas para trabajar en este repo

- Responder siempre en español, simple y paso a paso. Nunca perder datos guardados (están en Drive, vía Apps Script).
- La rama `main` es lo que publica GitHub Pages. Los módulos nuevos de `taller.js` van antes de la línea `/* ======================= arranque ======================= */`.
- Para sumar algo a la tienda, a las pestañas o al catálogo del taller NO se envuelven `renderPublicStore`, `setAdminTab` ni `renderAdminCatalog`: se anota el paso con `alPintarTienda(nombre, paso)`, `PESTANA.antes/despues(fn)` o `CATALOGO_TALLER.despues(fn)` (principio de `taller.js`).

## Librerías: todo local, nada de CDN
Desde el 13/12/2026 no se carga nada de cdn.tailwindcss.com, unpkg ni cdnjs. Las copias están en `vendor/` (sacadas de npm, versiones fijas).
**Tailwind está armado**: si agregás clases nuevas en `index.html`, `taller.js` o `lookup.js`, volvé a armar el CSS:

```
npx tailwindcss@3.4.17 -c herramientas/tailwind.config.js -i herramientas/tailwind.in.css -o vendor/tailwind.css --minify
```

y subí el número `?v=` de `vendor/tailwind.css` en `index.html` y en `sw.js`.

## Íconos y librerías pesadas
- Íconos: `vendor/lucide-0.460.0-iconos.min.js` tiene SOLO los íconos que usa la app. Si agregás un `data-lucide="..."` nuevo, corré `sh herramientas/armar-iconos.sh` y subí su `?v=` en `index.html` y `sw.js`.
- El lector QR y el ZIP (.3MF) se bajan recién cuando se usan (`cargarLib` en `index.html`).

## Antes de publicar
1. `node --check taller.js`
2. Rearmar `vendor/tailwind.css` si hubo clases nuevas.
3. `npx http-server -p 8765 -c-1 .` y `node herramientas/prueba-app.js`: tiene que decir "sin errores de página" y en "SIN REGLA" no debe aparecer ninguna clase de Tailwind.
4. Subir a `main`, esperar ~4 min y recargar sin caché.
5. GitHub corre `.github/workflows/prueba-app.yml` en cada subida: si falla, avisa por mail.

## Base de conocimiento (Taller > Yoga)
- El repo y la página son públicos: todo lo de `base/` va cifrado (AES-GCM). Nunca subir ahí un ebook, una clase ni la llave sin cifrar.
- Es solo para la cuenta principal (pedido del dueño): ni clientes ni otros usuarios del taller. La llave queda en el `localStorage` de cada aparato suyo (`ananda_base_llave`), nunca en `state`, porque el servidor manda `state` a cualquier usuario del taller. También está en la carpeta del proyecto, `base-de-conocimiento/llave.txt`. No escribirla en el código, commits ni PR.
- Para actualizar un ebook o una clase: herramientas de `base-de-conocimiento/` del proyecto (ver su LEEME).
