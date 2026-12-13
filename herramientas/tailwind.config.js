/* Arma vendor/tailwind.css con las clases que usa la app.
   Volver a correrlo cada vez que se agreguen clases nuevas:
   npx tailwindcss@3.4.17 -c herramientas/tailwind.config.js -i herramientas/tailwind.in.css -o vendor/tailwind.css --minify */
module.exports = {
  content: ["./index.html", "./taller.js", "./lookup.js"],
  theme: { extend: {} },
  plugins: []
};
