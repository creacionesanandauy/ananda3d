/* Arma tienda.js: lo que baja el cliente. Es taller.js sin las partes del taller
   y achicado, así la tienda abre más rápido en el celular.

   Correrlo cada vez que cambia taller.js:
     npm i --no-save terser@5.36.0 acorn@8.14.0 acorn-walk@8.3.4
     node herramientas/armar-tienda.js            (arma tienda.js y pone su ?v= en index.html)
     node herramientas/armar-tienda.js --revisar  (solo avisa si quedó viejo)

   Un módulo nuevo de taller.js va a la tienda salvo que se anote en SOLO_TALLER.
   Si la tienda llega a necesitar algo que quedó afuera, esto corta y dice qué falta. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { minify } = require("terser");
const acorn = require("acorn"), walk = require("acorn-walk");
const RAIZ = path.join(__dirname, "..");
const lee = f => fs.readFileSync(path.join(RAIZ, f), "utf8");

/* módulos que el cliente nunca ve: cómo empieza el título de cada uno en taller.js */
const SOLO_TALLER = [
  "números del mes", "balance", "exportar", "revisar precios", "clientes", "impresiones fallidas", "enganches",
  "vendedores y comisiones", "parámetros de impresión en el stock", "TD (transmission distance)",
  "respaldo y restauración", "inicio: qué hay que hacer hoy", "buscador que encuentra todo", "presupuestos",
  "receta y consumo de material", "venta con varios artículos", "qué imprimir ahora", "etiquetas y lista de precios",
  "la descripción, a la vista en el taller", "el tiempo siempre en horas", "resetear la calculadora",
  "frases en la pestaña", "seguridad: candado", "semáforo del doble factor", "el pedido de WhatsApp, cargado solo",
  "qué deja más plata", "registro de impresiones falladas", "bajar una copia del código", "semáforo de bobinas",
  "calculadora:", "proyectos sin terminar", "pedidos arriba", "modo 100%", "calidad de impresión",
  "reporte de me gusta", "botón \"Actualizar\"", "taller:", "base de conocimiento",
];
/* funciones de index.html que son del taller: ampliarlas no le sirve al cliente */
const DEL_TALLER = new Set(["renderOrders", "createOrder", "quickSellArticle", "openEditArticleModal", "saveEditedArticle",
  "saveArticleFromCalc", "addExpense", "renderBalance", "renderStockTab", "addFilament", "lookupBarcode", "recalculate",
  "setOrderStatus", "updateOrderPricePreview", "populateCalcSelects", "openFabricateModal", "renderWorkshopTab", "ANANDA_TD"]);
/* botones y funciones del taller que están en módulos compartidos: en la tienda quedan vacíos */
const VACIOS = new Set(["anandaPracticas", "anandaVerPracticas", "anandaPracFiltro", "anandaPracticaOn", "anandaPracticaEditar",
  "anandaPracticaGuardar", "anandaPracticaBorrar", "anandaPracticaRestaurar", "anandaGuardarCuerpo", "anandaFraseEditar",
  "anandaFraseLargo", "anandaFraseGuardar", "anandaFraseBorrar", "anandaKriyaSubir", "anandaKriyaVisible", "anandaKriyaBorrar",
  "anandaClaseSubir", "anandaClaseVer", "anandaClaseBorrar", "anandaSerieADrive", "anandaPosteo", "anandaPosteoArt", "anandaCuentaPosteo",
  "anandaBajarPosteo", "anandaCopiarPosteo", "anandaMandarPosteoIG", "anandaColaborador", "anandaColabGenerar", "anandaColabCopiar",
  "anandaBiblioteca", "anandaBibliotecaPintar", "anandaBibliotecaMas", "anandaBibliotecaAbrir", "anandaBibliotecaAccion",
  "anandaRespiracionTodas", "anandaRespiracionFiltro", "anandaKriyasTodos", "anandaClasesTodas", "anandaProducir", "anandaPedidoSaca",
  "anandaPedidoDevuelve", "anandaIgualarStock", "anandaColoresPreview", "anandaCrearPedidoWA", "anandaZonaCampo", "anandaZonaAgregar",
  "anandaZonaBorrar", "anandaEnviosGuardar", "anandaMas", "anandaIrA", "anandaVentasMes", "anandaVentasCliente",
  "anandaQR", "anandaQRLink", "anandaQRBajar", "anandaQRCompartir", "anandaCompartirCatalogo",
  "pintarVentas", "crearPestanaVentas", "pintarInicio", "pintarYoga", "leerMensajeWA", "nuevaVenta", "pintarTallerHoy", "aplicarRol",
  "pintarKriyaPanel", "pintarClasesPanel", "cajaZonasHTML", "ajustarPaneles"]);

const parsear = s => acorn.parse(s, { ecmaVersion: 2022 });
const cuerpo = ast => { const e = ast.body[0].expression; return (e.argument || e).callee.body.body; };

function vaciar(src) {
  const L = cuerpo(parsear(src));
  const asigna = n => n.type === "FunctionDeclaration" ? n.id.name : asignaVentana(n) ||
    (n.type === "ExpressionStatement" && n.expression.type === "AssignmentExpression" && n.expression.left.type === "Identifier" ? n.expression.left.name : "");
  const de = n => n.type === "IfStatement" && !n.alternate ? (n.consequent.body || [n.consequent]).map(asigna) : [asigna(n)];
  const comunes = [...VACIOS].filter(x => !/^ananda/.test(x)), botones = [...VACIOS].filter(x => /^ananda/.test(x));
  let out = src;
  L.filter(n => { const v = de(n); return v.length && v.every(x => VACIOS.has(x)); })
    .reverse().forEach(n => { out = out.slice(0, n.start) + out.slice(n.end); });
  /* al final del bloque: en el arranque ya están todos definidos */
  const fin = out.lastIndexOf("}");
  return out.slice(0, fin) + comunes.map(x => "function " + x + "() {}").join("\n") +
    "\n" + JSON.stringify(botones) + ".forEach(x => { window[x] = () => {}; });\n" + out.slice(fin);
}

function sinModulosDelTaller(src) {
  const partes = src.split(/^(?=  \/\* ={10,} .*? ={10,})/m);
  const titulo = p => (p.match(/^  \/\* ={10,} (.*?) ={10,}/) || [])[1] || "";
  const usados = new Set();
  const quedan = partes.filter(p => {
    const c = SOLO_TALLER.find(x => titulo(p).startsWith(x));
    if (c) usados.add(c);
    return !c;
  });
  const sobran = SOLO_TALLER.filter(x => !usados.has(x));
  if (sobran.length) throw new Error("No encontré en taller.js estos módulos de SOLO_TALLER: " + sobran.join(" · "));
  return quedan.join("");
}

/* if (SOLO_TIENDA) a; else b;  →  a;      if (!SOLO_TIENDA) a;  →  nada */
function soloTienda(src) {
  const cambios = [];
  walk.full(parsear(src), n => {
    if (n.type !== "IfStatement") return;
    const no = n.test.type === "UnaryExpression" && n.test.operator === "!", t = no ? n.test.argument : n.test;
    if (t.type !== "Identifier" || t.name !== "SOLO_TIENDA") return;
    const queda = no ? n.alternate : n.consequent;
    cambios.push([n.start, n.end, queda ? src.slice(queda.start, queda.end) : ";"]);
  });
  cambios.sort((a, b) => b[0] - a[0]).forEach(([a, b, t]) => { src = src.slice(0, a) + t + src.slice(b); });
  return src;
}

/* window.algo = ... → "algo" */
const asignaVentana = n => n.type === "ExpressionStatement" && n.expression.type === "AssignmentExpression" &&
  n.expression.left.type === "MemberExpression" && n.expression.left.object.name === "window" && !n.expression.left.computed
  ? n.expression.left.property.name : "";

/* saca los botones (window.anandaAlgo) que nadie llama y lo que solo amplía el taller */
function sinSueltos(src, html) {
  const L = cuerpo(parsear(src));
  const nombres = n => n.type === "IfStatement" && !n.alternate
    ? (n.consequent.type === "BlockStatement" ? n.consequent.body : [n.consequent]).map(asignaVentana) : [asignaVentana(n)];
  const soloVentana = n => { const v = nombres(n); return v.length && v.every(Boolean) ? v : null; };
  const propios = {};
  L.forEach(n => { const v = soloVentana(n); if (v) v.forEach(x => (propios[x] = propios[x] || []).push([n.start, n.end])); });
  const seUsa = x => {
    const re = new RegExp("(?<![\\w$])" + x.replace(/\$/g, "\\$") + "(?![\\w$])", "g");
    if (re.test(html)) return true;
    re.lastIndex = 0;
    for (let m; (m = re.exec(src));) if (!propios[x].some(([a, b]) => m.index >= a && m.index < b)) return true;
    return false;
  };
  const muere = x => DEL_TALLER.has(x) || (/^(ananda|__)/.test(x) && x !== "anandaTaller" && !seUsa(x));
  const pestanas = n => n.type === "ExpressionStatement" && n.expression.type === "CallExpression" &&
    n.expression.callee.type === "MemberExpression" && /^(PESTANA|CATALOGO_TALLER)$/.test(n.expression.callee.object.name);
  let out = src, saco = 0;
  L.filter(n => { const v = soloVentana(n); return (v && v.every(muere)) || pestanas(n); }).reverse()
    .forEach(n => { out = out.slice(0, n.start) + out.slice(n.end); saco++; });
  return { out, saco };
}

/* nombres que se usan y no existen en ningún lado (ahí la tienda se rompería) */
function faltantes(src, index) {
  const declarados = new Set(), usados = new Map();
  const pat = p => { if (!p) return;
    if (p.type === "Identifier") declarados.add(p.name);
    else if (p.type === "ObjectPattern") p.properties.forEach(x => pat(x.value || x.argument));
    else if (p.type === "ArrayPattern") p.elements.forEach(pat);
    else if (p.type === "AssignmentPattern") pat(p.left);
    else if (p.type === "RestElement") pat(p.argument); };
  walk.full(parsear(src), n => {
    if (/Function/.test(n.type)) { if (n.id) pat(n.id); n.params.forEach(pat); }
    if (n.type === "VariableDeclarator") pat(n.id);
    if (n.type === "CatchClause") pat(n.param);
    if (n.type === "Identifier") usados.set(n.name, (usados.get(n.name) || 0) + 1);
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && n.left.object.name === "window") declarados.add(n.left.property.name);
  });
  const globales = new Set([...index.matchAll(/^    (?:async )?function (\w+)|^    (?:const|let) (\w+)/gm)].map(m => m[1] || m[2]));
  index.replace(/^    (?:const|let) (.*)$/gm, (_, r) => r.replace(/(\w+) *=/g, (_, x) => globales.add(x)));
  const navegador = /^(undefined|arguments|window|document|navigator|location|history|localStorage|sessionStorage|console|fetch|URL|URLSearchParams|Blob|File|FileReader|Image|FontFace|Response|Uint8Array|Uint32Array|DataView|TextEncoder|TextDecoder|Promise|Object|Array|String|Number|Boolean|Math|Date|JSON|Set|Map|RegExp|Error|Intl|Symbol|setTimeout|clearTimeout|setInterval|clearInterval|requestAnimationFrame|getComputedStyle|parseInt|parseFloat|isNaN|isFinite|encodeURIComponent|decodeURIComponent|atob|btoa|crypto|alert|confirm|prompt|open|scrollTo|innerWidth|innerHeight|devicePixelRatio|matchMedia|createImageBitmap|ClipboardItem|MutationObserver|IntersectionObserver|CSS|Event|lucide|google|qrcode|NaN|Infinity|event)$/;
  return [...usados.keys()].filter(x => !declarados.has(x) && !globales.has(x) && !navegador.test(x));
}

async function armar() {
  const index = lee("index.html");
  let s = sinModulosDelTaller(lee("taller.js"));
  if (!s.includes("const SOLO_TIENDA = false;")) throw new Error("Falta SOLO_TIENDA en taller.js");
  s = soloTienda(s.replace("const SOLO_TIENDA = false;", ""));
  s = vaciar(s);
  const achicar = async (codigo, final) => (await minify(codigo, {
    ecma: 2020, mangle: final, format: { comments: false, beautify: !final, ...(final && { max_line_len: 4000 }) },
    compress: { passes: 3, unused: true, dead_code: true, sequences: final, if_return: final, conditionals: final, join_vars: final, hoist_funs: false },
  })).code;
  for (let i = 0; i < 12; i++) {
    s = await achicar(s, false);
    const r = sinSueltos(s, index);
    s = r.out;
    if (!r.saco) break;
  }
  const f = faltantes(s, index);
  if (process.env.VER) fs.writeFileSync(process.env.VER, s);
  if (f.length) throw new Error("La tienda usa cosas que quedaron en el taller: " + f.join(", ") +
    "\nSacá ese módulo de SOLO_TALLER, o poné ese uso adentro de if (!SOLO_TIENDA).");
  return "/* Armado por herramientas/armar-tienda.js a partir de taller.js. No editar a mano. */\n" + await achicar(s, true) + "\n";
}

(async () => {
  const s = await armar();
  const v = crypto.createHash("sha256").update(s).digest("hex").slice(0, 8);
  const index = lee("index.html"), nuevo = index.replace(/tienda\.js\?v=\w+/, "tienda.js?v=" + v);
  if (process.argv.includes("--revisar")) {
    const viejo = !fs.existsSync(path.join(RAIZ, "tienda.js")) || lee("tienda.js") !== s || index !== nuevo;
    if (viejo) { console.error("tienda.js quedó viejo: corré node herramientas/armar-tienda.js"); process.exit(1); }
    return console.log("tienda.js está al día");
  }
  fs.writeFileSync(path.join(RAIZ, "tienda.js"), s);
  fs.writeFileSync(path.join(RAIZ, "index.html"), nuevo);
  console.log("tienda.js?v=" + v, Math.round(s.length / 1024) + " KB (taller.js: " + Math.round(lee("taller.js").length / 1024) + " KB)");
})().catch(e => { console.error(e.message); process.exit(1); });
