# Posteo semanal de yoga (@yoga_ananda.uy)

Esta rama guarda las imágenes de cada semana para que Metricool las pueda
bajar (necesita una dirección pública). No se publica con la app: `main` no cambia.

Cómo se arma una semana:
1. Bajar de Drive el último `Respaldos/estado_AAAA-MM-DD.json`.
2. Desde la raíz del repo: `npx http-server -p 8765 -c-1 .`
3. `node posteo-semanal/armar-placas.js estado.json posteo-semanal/AAAA-MM-DD 2026-12-21:frase 2026-12-25:practica ...`
   (usa la frase y la práctica del día de la app, firmadas por Yoga Ananda).
4. Los kriyas ilustrados son las láminas que ya están en Drive (carrusel).
5. Subir la carpeta a esta rama y cargar cada posteo en Metricool como **borrador**,
   con los colaboradores. Se publican solo cuando el dueño los aprueba.
