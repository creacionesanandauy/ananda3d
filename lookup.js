/* Ananda 3D — Buscador de filamentos por código de barras (v1)
   Al escanear o escribir un código:
     1) Busca en los códigos de proveedor ya cargados en la app.
     2) Busca en los códigos que ya cargaste antes (la app los recuerda).
     3) Pregunta a tu Apps Script, que busca en CDR Medios, Macrotec y una base mundial.
   Completa marca, material, variante, color + RGB, peso, precio, foto y parámetros de impresión. */
(function () {
  "use strict";

  // Carga el catálogo de códigos (archivo aparte, se guarda en el celular para usar sin señal)
  try {
    const s = document.createElement("script");
    s.src = "catalogo.js";
    document.head.appendChild(s);
  } catch (e) {}

  /* ---------- tablas ---------- */

  // Colores (más largos primero). RGB aproximado: siempre se puede corregir a mano.
  const COLORES = [
    ["gris espacial", "#5B6579"], ["gris plomo", "#6B6E70"], ["gris claro", "#D1D3D5"], ["gris oscuro", "#545454"],
    ["verde oscuro", "#2E6B3A"], ["verde neon", "#39FF14"], ["verde neón", "#39FF14"], ["verde jade", "#00A86B"],
    ["azul marino", "#1F2A44"], ["azul cobalto", "#0047AB"], ["rosa pastel", "#F8C8DC"], ["celeste pastel", "#AEDFF7"],
    ["jade white", "#F4F4F0"], ["light gray", "#D1D3D5"], ["dark gray", "#545454"], ["light blue", "#6EC1E4"],
    ["hot pink", "#F5547C"], ["cocoa brown", "#6F5034"], ["maroon red", "#9D2235"], ["bambu green", "#00AE42"],
    ["blanco", "#F4F4F4"], ["white", "#F4F4F4"], ["negro", "#1A1A1A"], ["black", "#1A1A1A"],
    ["gris", "#8E9089"], ["gray", "#8E9089"], ["grey", "#8E9089"], ["plata", "#A6A9AA"], ["silver", "#A6A9AA"],
    ["rojo", "#C12E1F"], ["red", "#C12E1F"], ["bordo", "#8A1C2B"], ["bordó", "#8A1C2B"], ["maroon", "#8A1C2B"],
    ["naranja", "#FF6A13"], ["orange", "#FF6A13"], ["amarillo", "#F4D02A"], ["yellow", "#F4D02A"],
    ["verde", "#00AE42"], ["green", "#00AE42"], ["azul", "#0A2989"], ["blue", "#0A2989"],
    ["celeste", "#6EC1E4"], ["cyan", "#00A3E0"], ["cian", "#00A3E0"], ["menta", "#98E2C6"], ["oliva", "#708238"], ["lavanda", "#B57EDC"], ["salmon", "#FA8072"], ["salmón", "#FA8072"], ["coral", "#FF7F50"], ["ceniza", "#B2BEB5"], ["grafito", "#3B3B3B"], ["carbon", "#2B2B2B"], ["carbón", "#2B2B2B"], ["nogal", "#5C4033"], ["ebano", "#3B2F2A"], ["ébano", "#3B2F2A"], ["cerezo", "#7B3F36"], ["galaxy", "#2E2A4F"], ["arcoiris", "#C77DFF"], ["vino", "#722F37"], ["turquesa", "#00B1B7"], ["turquoise", "#00B1B7"],
    ["violeta", "#5E43B7"], ["purple", "#5E43B7"], ["morado", "#5E43B7"], ["lila", "#B39DDB"], ["uva", "#6A2C70"],
    ["rosado", "#F55A74"], ["rosa", "#F55A74"], ["pink", "#F55A74"], ["fucsia", "#EC008C"], ["fuschia", "#EC008C"], ["magenta", "#EC008C"],
    ["chocolate", "#5A3A22"], ["marron", "#6F4E37"], ["marrón", "#6F4E37"], ["brown", "#6F4E37"], ["habano", "#8B5A2B"],
    ["beige", "#E8D6B5"], ["arena", "#D8C3A5"], ["crema", "#F3E5C8"], ["piel", "#E8B89A"], ["terracota", "#C1583B"], ["arcilla", "#B66A50"],
    ["dorado", "#E4BD68"], ["gold", "#E4BD68"], ["bronce", "#847D48"], ["bronze", "#847D48"], ["cobre", "#B87333"], ["copper", "#B87333"],
    ["transparente", "#EDEDED"], ["clear", "#EDEDED"], ["natural", "#EFE9DC"], ["madera", "#A0703B"], ["wood", "#A0703B"],
    ["marmol", "#D9D9D6"], ["mármol", "#D9D9D6"], ["marble", "#D9D9D6"]
  ];

  const MARCAS = ["Bambu Lab", "Creality", "Sunlu", "Dowell", "Grilon3", "3NMax", "3N3", "Soleyin", "Flashforge", "eSUN", "Elegoo", "Polymaker", "Mingda", "Printalot", "Hellbot"];

  // Parámetros sugeridos de impresión (punto de partida; ajustalos a tu impresora).
  function parametros(marca, tipo, variante) {
    const b = /bambu/i.test(marca);
    const base = {
      "PLA":  { nozzle: b ? "220 °C" : "210 °C", bed: b ? "55 °C" : "60 °C", flow: "0.98", vol: b ? "21 mm³/s" : "15 mm³/s", speed: b ? "250 mm/s" : "150 mm/s", ret: "0.8 mm" },
      "PLA+": { nozzle: "215 °C", bed: "60 °C", flow: "0.98", vol: "18 mm³/s", speed: "200 mm/s", ret: "0.8 mm" },
      "PETG": { nozzle: b ? "255 °C" : "240 °C", bed: "70 °C", flow: "0.95", vol: b ? "18 mm³/s" : "12 mm³/s", speed: b ? "200 mm/s" : "120 mm/s", ret: "0.8 mm" },
      "TPU":  { nozzle: "230 °C", bed: "35 °C", flow: "1.00", vol: "3.6 mm³/s", speed: "50 mm/s", ret: "0.4 mm" },
      "ABS":  { nozzle: "260 °C", bed: "95 °C", flow: "0.95", vol: "16 mm³/s", speed: "200 mm/s", ret: "0.8 mm" },
      "ASA":  { nozzle: "260 °C", bed: "95 °C", flow: "0.95", vol: "16 mm³/s", speed: "200 mm/s", ret: "0.8 mm" }
    }[tipo] || { nozzle: "210 °C", bed: "60 °C", flow: "0.98", vol: "15 mm³/s", speed: "150 mm/s", ret: "0.8 mm" };
    const p = Object.assign({}, base);
    if (variante === "Silk") { p.nozzle = "225 °C"; p.speed = "120 mm/s"; p.vol = "12 mm³/s"; }
    if (variante === "Matte" && tipo === "PLA") { p.nozzle = "220 °C"; p.vol = b ? "22 mm³/s" : "15 mm³/s"; }
    if (variante === "CF") { p.nozzle = (parseInt(p.nozzle) + 10) + " °C"; p.vol = "12 mm³/s"; }
    return p;
  }

  /* ---------- interpretación del título ---------- */

  function sinAcentos(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }

  function interpretar(r) {
    const t = r.titulo + " " + (r.linea || "") + " " + (r.descripcion || "").slice(0, 120);
    const tn = sinAcentos(t);
    let marca = r.marca || "";
    if (!marca) marca = MARCAS.find(m => tn.includes(sinAcentos(m))) || "";
    if (/^3n3$/i.test(marca) && /3nmax/i.test(t)) marca = "3NMax";

    let tipo = "PLA";
    if (/pla\s*\+|pla\s*plus|pla\+/i.test(t)) tipo = "PLA+";
    else if (/petg|epet/i.test(t)) tipo = "PETG";
    else if (/tpu|flex/i.test(t)) tipo = "TPU";
    else if (/\babs\b/i.test(t)) tipo = "ABS";
    else if (/\basa\b/i.test(t)) tipo = "ASA";

    let variante = "Basic";
    if (/matte|mate\b/i.test(t)) variante = "Matte";
    else if (/silk|seda/i.test(t)) variante = "Silk";
    else if (/\blite\b/i.test(t)) variante = "Lite";
    else if (/translu/i.test(t)) variante = "Translucido";
    else if (/marble|m[aá]rmol/i.test(t)) variante = "Marble";
    else if (/\bcf\b|carbon/i.test(t)) variante = "CF";
    else if (/sin carrete|refill|s\/c\b/i.test(t)) variante = "Refill";

    const refill = /sin carrete|refill|s\/c\b/i.test(t);
    const pesoTxt = (r.peso || "") + " " + r.titulo;
    let gramos = 1000;
    const mp = pesoTxt.match(/(\d+(?:[.,]\d+)?)\s*(kg|g)\b/i);
    if (mp) gramos = Math.round(parseFloat(mp[1].replace(",", ".")) * (/kg/i.test(mp[2]) ? 1000 : 1));

    // color: el título (CDR trae un color por producto) o la lista de Macrotec
    let color = "", hex = "";
    const tituloN = sinAcentos(r.titulo);
    for (const [nombre, h] of COLORES) {
      if (new RegExp("\\b" + sinAcentos(nombre).replace(/\s+/g, "\\s+") + "\\b").test(tituloN)) { color = capital(nombre); hex = h; break; }
    }
    if (!color && r.colores && r.colores.length === 1) { color = r.colores[0]; hex = hexDe(color); }

    let precioUyu = 0;
    const mu = String(r.precioTexto || "").match(/U\$S\s*([\d.,]+)/i);
    if (mu) precioUyu = Math.round(parseFloat(mu[1].replace(/\./g, "").replace(",", ".")) * (parseFloat(state.settings.usdRate) || 42.5));

    return { marca, tipo, variante, refill, gramos, color, hex, precioUyu };
  }

  function capital(s) { return s.replace(/\b\w/g, c => c.toUpperCase()); }
  function hexDe(nombre) {
    const n = sinAcentos(nombre);
    const f = COLORES.find(([c]) => n.includes(sinAcentos(c)));
    return f ? f[1] : "#888888";
  }
  function hexARgb(hex) {
    const c = hex.replace("#", "");
    const n = parseInt(c.length === 3 ? c.split("").map(x => x + x).join("") : c, 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  /* ---------- formulario ---------- */

  function setSelect(id, valor) {
    const sel = document.getElementById(id);
    if (!sel || !valor) return;
    if (![...sel.options].some(o => o.value === valor)) sel.add(new Option(valor, valor));
    sel.value = valor;
  }
  function setVal(id, v) { const el = document.getElementById(id); if (el && v != null && v !== "") el.value = v; }

  function aplicarColor(nombre, hex) {
    setVal("filColor", nombre);
    if (hex) { setVal("filHex", hex); setVal("filRgbText", hexARgb(hex)); }
  }

  function completar(d) {
    setSelect("filBrand", d.marca);
    setSelect("filType", d.tipo);
    setSelect("filVariant", d.variante);
    if (d.color) aplicarColor(d.color, d.hex);
    setVal("filGrams", d.gramos);
    if (d.precioUyu) setVal("filPrice", d.precioUyu);
    const p = d.params || parametros(d.marca, d.tipo, d.variante);
    setVal("filNozzleTemp", p.nozzle); setVal("filBedTemp", p.bed); setVal("filFlow", p.flow);
    setVal("filVolumetric", p.vol); setVal("filSpeed", p.speed); setVal("filRetraction", p.ret);
  }

  /* ---------- tarjeta de vista previa ---------- */

  function tarjeta() {
    let el = document.getElementById("filLookupPreview");
    if (!el) {
      el = document.createElement("div");
      el.id = "filLookupPreview";
      el.className = "hidden p-3 rounded-xl bg-zinc-900 border border-purple-700/60 text-xs flex gap-3 items-start";
      const fila = document.getElementById("filBarcodeScan").closest(".grid");
      fila.insertAdjacentElement("afterend", el);
    }
    return el;
  }

  function mostrar(r, d, origen) {
    const el = tarjeta();
    const foto = r.foto ? `<img src="${esc(r.foto)}" referrerpolicy="no-referrer" class="w-20 h-20 object-cover rounded-lg bg-zinc-800 shrink-0" />` : "";
    const enlace = r.url ? ` · <a href="${esc(r.url.startsWith("http") ? r.url : "")}" target="_blank" rel="noopener" class="text-purple-300 underline">ver en la tienda</a>` : "";
    const chips = (r.colores && r.colores.length > 1) ? `
      <p class="text-amber-300 mt-1.5">Este código incluye varios colores. Tocá el de tu bobina:</p>
      <div class="flex flex-wrap gap-1.5 mt-1">${r.colores.map(c => `<button type="button" data-c="${esc(c)}" onclick="anandaElegirColor(this.dataset.c)" class="px-2 py-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:border-purple-400 flex items-center gap-1"><span class="w-3 h-3 rounded-full" style="background:${hexDe(c)}"></span>${esc(c)}</button>`).join("")}</div>` : "";
    el.innerHTML = `${foto}
      <div class="min-w-0">
        <p class="font-bold text-white">${esc(r.titulo || "Producto encontrado")}</p>
        <p class="text-zinc-400 mt-0.5">${esc(origen)}${r.precioTexto ? " · " + esc(r.precioTexto) : ""}${enlace}</p>
        <p class="text-zinc-300 mt-1">${esc(d.marca || "?")} · ${esc(d.tipo)} ${esc(d.variante)}${d.refill ? " · sin carrete" : ""} · ${d.gramos} g${d.color ? " · " + esc(d.color) : ""}</p>
        ${chips}
        <p class="text-zinc-500 mt-1">Revisá los datos y tocá "+ Ingresar Bobina". El RGB y los parámetros son sugeridos.</p>
      </div>`;
    el.classList.remove("hidden");
  }

  /* ---------- código desconocido: elegir de la lista de productos ---------- */

  function listaProductos() {
    // MVDmakers (sin códigos) + modelos únicos del catálogo con código, para buscar por nombre
    const vistos = new Set(), out = [];
    (window.ANANDA_PRODUCTOS || []).forEach(p => out.push(p));
    Object.values(window.ANANDA_CATALOGO || {}).forEach(p => {
      const k = p.t + "|" + p.c;
      if (!vistos.has(k)) { vistos.add(k); out.push(p); }
    });
    return out;
  }

  function mostrarSelector(code) {
    const el = tarjeta();
    el.innerHTML = `
      <div class="w-full space-y-2">
        <p class="font-bold text-white">Código ${esc(code)} — no está en el catálogo</p>
        <p class="text-zinc-400">Buscá tu bobina por marca, material o color y tocála. La app guardará este código para la próxima.</p>
        <input id="anandaBuscarProd" type="text" placeholder="Ej: sunlu petg negro" class="input-dark w-full px-3 py-2 rounded-xl" oninput="anandaFiltrarProductos()" />
        <div id="anandaListaProd" class="space-y-1.5 max-h-72 overflow-y-auto"></div>
      </div>`;
    el.classList.remove("hidden");
    window.anandaFiltrarProductos();
  }

  window.anandaFiltrarProductos = function () {
    const q = sinAcentos((document.getElementById("anandaBuscarProd") || {}).value || "").split(/\s+/).filter(Boolean);
    const lista = listaProductos().filter(p => { const t = sinAcentos(`${p.m} ${p.t} ${p.c} ${p.s}`); return q.every(w => t.includes(w)); }).slice(0, 12);
    window.__anandaLista = lista;
    document.getElementById("anandaListaProd").innerHTML = lista.length === 0
      ? `<p class="text-zinc-500">Sin coincidencias. Completá los datos a mano.</p>`
      : lista.map((p, i) => `
        <button type="button" onclick="anandaElegirProducto(${i})" class="w-full text-left flex items-center gap-2 p-2 rounded-lg bg-zinc-800/70 hover:bg-zinc-800 border border-zinc-700">
          ${p.f ? `<img src="${esc(p.f)}" referrerpolicy="no-referrer" class="w-10 h-10 rounded object-cover bg-zinc-900 shrink-0" />` : `<span class="w-10 h-10 rounded shrink-0" style="background:${hexDe(p.c || "")}"></span>`}
          <span class="min-w-0"><span class="block text-white truncate">${esc(p.t)}</span><span class="text-zinc-400">${esc(p.c || "")} · ${esc(p.s)}${typeof p.pr === "number" ? " · $" + p.pr : (p.pr ? " · " + esc(p.pr) : "")}</span></span>
        </button>`).join("");
  };

  window.anandaElegirProducto = function (i) {
    const p = (window.__anandaLista || [])[i];
    if (!p) return;
    const code = document.getElementById("filBarcodeScan").value.trim();
    const r = { titulo: p.t, marca: p.m, linea: p.l || "", peso: p.p || "", colores: p.c ? [p.c] : [], foto: p.f || "", precioTexto: typeof p.pr === "string" ? p.pr : "", url: p.u || "", descripcion: "" };
    const d = interpretar(r);
    if (p.c) { d.color = p.c.replace(/^(refill|silk)\s+/i, "").replace(/\s+(matte|1kg|500g)$/i, ""); d.hex = hexDe(p.c); }
    if (typeof p.pr === "number") d.precioUyu = p.pr;
    completar(d);
    ultimo = { codigo: code, foto: r.foto, titulo: r.titulo, fuente: p.s, url: r.url };
    mostrar(r, d, `Elegido de ${p.s} · se guardará con el código ${code}`);
    showToast("Datos completados. Tocá \"+ Ingresar Bobina\" para guardar.", "✅");
  };

  window.anandaElegirColor = function (c) {
    aplicarColor(c, hexDe(c));
    showToast(`Color elegido: ${c}`, "🎨");
  };

  /* ---------- búsqueda ---------- */

  let ultimo = null; // { codigo, foto, titulo, fuente }
  const original = window.lookupBarcode;

  window.lookupBarcode = async function (sku) {
    const code = String(sku || "").trim();
    if (!code) return;
    document.getElementById("filBarcodeScan").value = code;

    // 1) códigos de proveedor que ya trae la app
    if (SUPPLIER_DATABASE.some(s => s.sku.toLowerCase() === code.toLowerCase())) { ultimo = null; return original(code); }

    // 2) códigos que ya cargaste antes
    const cat = (state.settings.barcodeCatalog || {})[code];
    if (cat) {
      completar(cat);
      ultimo = { codigo: code, foto: cat.foto || "", titulo: cat.titulo || "", fuente: "Guardado en tu taller" };
      mostrar({ titulo: cat.titulo || `${cat.marca} ${cat.tipo} ${cat.color}`, foto: cat.foto, url: cat.url, colores: [] }, cat, "Ya lo habías cargado antes");
      return showToast("Bobina reconocida (cargada antes).", "✅");
    }

    // 2b) catálogo de códigos incluido en la app (Macrotec + CDR Medios)
    const cl = (window.ANANDA_CATALOGO || {})[code];
    if (cl) {
      const r = { titulo: cl.t, marca: cl.m || "", linea: cl.l || "", peso: cl.p || "", colores: cl.c ? [cl.c] : [], foto: cl.f || "", precioTexto: cl.pr || "", url: cl.u || "", descripcion: "" };
      const d = interpretar(r);
      if (cl.c) { d.color = cl.c; d.hex = hexDe(cl.c); }
      completar(d);
      ultimo = { codigo: code, foto: r.foto, titulo: r.titulo, fuente: "Catálogo " + cl.s, url: r.url };
      mostrar(r, d, `Catálogo de la app (${cl.s})`);
      return showToast(`Reconocido: ${cl.t}${cl.c ? " · " + cl.c : ""}`, "✅");
    }

    // 3) buscar en internet desde Apps Script
    if (!hasGas()) return showToast(`Código "${code}". Sin conexión para buscar: completá a mano.`, "ℹ️");
    showToast("Buscando el código en CDR Medios, Macrotec y la base mundial…", "🔎");
    let r;
    try { r = await gas("buscarFilamentoPorCodigo", code); }
    catch (e) { return showToast("No se pudo buscar: " + errMsg(e), "❌"); }
    if (!r || !r.ok) {
      ultimo = { codigo: code, foto: "", titulo: "", fuente: "" };
      mostrarSelector(code);
      return showToast(`Código nuevo. Elegí el producto de la lista o completalo a mano: la app lo recordará.`, "ℹ️");
    }
    const d = interpretar(r);
    completar(d);
    ultimo = { codigo: code, foto: r.foto || "", titulo: r.titulo || "", fuente: r.fuente, url: r.url || "" };
    mostrar(r, d, `Encontrado en ${r.fuente}`);
    showToast(`Encontrado en ${r.fuente}: ${r.titulo}`, "✅");
  };

  /* ---------- bobinas abiertas: completar desde la base de datos ---------- */

  const igual = (a, b) => sinAcentos(a).trim() === sinAcentos(b).trim();
  let fotoBase = ""; // foto encontrada en la base para la bobina que se está cargando

  function controlesBobinaAbierta() {
    if (document.getElementById("filAbierta")) return;
    const fila = document.getElementById("filGrams").closest(".grid");
    fila.insertAdjacentHTML("afterend", `
      <div id="filAbiertaBox" class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs items-end bg-zinc-900/60 p-3 rounded-xl border border-zinc-800">
        <label class="col-span-2 flex items-center gap-2 text-zinc-300 font-semibold cursor-pointer">
          <input type="checkbox" id="filAbierta" class="w-4 h-4 accent-purple-500" onchange="document.getElementById('filRestanteBox').classList.toggle('hidden', !this.checked)" />
          Bobina abierta (ya usada)
        </label>
        <div id="filRestanteBox" class="hidden">
          <label class="text-zinc-400">Gramos que quedan</label>
          <input type="number" id="filRestante" placeholder="Ej: 430" min="0" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
        </div>
        <button type="button" onclick="anandaCompletarDesdeBase(true)" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-bold">Completar desde mi base</button>
        <p class="col-span-full text-[11px] text-zinc-500">Sin código: elegí marca, material, variante y color. El resto (RGB, precio, peso de bobina, foto y parámetros) se completa solo desde tu stock, tus códigos guardados y la tabla de proveedores.</p>
      </div>`);
  }

  window.anandaCompletarDesdeBase = function (avisar) {
    const v = id => document.getElementById(id).value;
    const marca = v("filBrand"), tipo = v("filType"), variante = v("filVariant"), color = v("filColor").trim();
    const catalogo = Object.values(state.settings.barcodeCatalog || {});
    const mismoTipo = x => igual(x.marca ?? x.brand, marca) && igual(x.tipo ?? x.type, tipo) && igual(x.variante ?? x.variant, variante);
    const mismoColor = x => color && igual(x.color, color);

    // 1) misma bobina en tu stock  2) en tus códigos guardados  3) proveedores  4) mismo material sin color
    const enStock = state.filaments.find(f => mismoTipo(f) && mismoColor(f));
    const enCatalogo = catalogo.find(c => mismoTipo(c) && mismoColor(c));
    const proveedor = SUPPLIER_DATABASE.find(s => mismoTipo(s) && (!color || igual(s.color, color) || sinAcentos(s.color).includes(sinAcentos(color))));
    const similar = state.filaments.find(mismoTipo) || catalogo.find(mismoTipo);
    let origen = "tabla de parámetros";

    let params = parametros(marca, tipo, variante), hex = "", precio = 0, gramos = 0, foto = "";
    if (enStock) {
      origen = "tu stock";
      params = { nozzle: enStock.nozzleTemp, bed: enStock.bedTemp, flow: enStock.flow, vol: enStock.volumetric, speed: enStock.speed, ret: enStock.retraction };
      hex = enStock.hex; precio = enStock.price; gramos = enStock.initialGrams; foto = enStock.photo;
    } else if (enCatalogo) {
      origen = "tus códigos guardados";
      params = enCatalogo.params || params; hex = enCatalogo.hex; precio = enCatalogo.precioUyu; gramos = enCatalogo.gramos; foto = enCatalogo.foto;
    } else if (proveedor) {
      origen = `proveedor ${proveedor.provider}`;
      params = { nozzle: proveedor.nozzle, bed: proveedor.bed, flow: proveedor.flow, vol: proveedor.vol, speed: proveedor.speed, ret: proveedor.ret };
      if (!color || igual(proveedor.color, color)) hex = proveedor.hex;
      precio = Math.round(proveedor.priceUsd * (parseFloat(state.settings.usdRate) || 42.5)); gramos = proveedor.weight;
    } else if (similar) {
      origen = "una bobina parecida";
      if (similar.nozzleTemp) params = { nozzle: similar.nozzleTemp, bed: similar.bedTemp, flow: similar.flow, vol: similar.volumetric, speed: similar.speed, ret: similar.retraction };
      else if (similar.params) params = similar.params;
      precio = similar.price || similar.precioUyu || 0; gramos = similar.initialGrams || similar.gramos || 0;
    }
    if (!hex && color) hex = hexDe(color);

    if (hex) { setVal("filHex", hex); setVal("filRgbText", hexARgb(hex)); }
    if (precio) setVal("filPrice", precio);
    if (gramos) setVal("filGrams", gramos);
    setVal("filNozzleTemp", params.nozzle); setVal("filBedTemp", params.bed); setVal("filFlow", params.flow);
    setVal("filVolumetric", params.vol); setVal("filSpeed", params.speed); setVal("filRetraction", params.ret);
    fotoBase = foto && !String(foto).startsWith("data:") ? foto : "";
    if (avisar) showToast(`Datos completados desde ${origen}.`, "✅");
    return origen;
  };

  function engancharAutocompletar() {
    let t = null;
    const auto = () => {
      if (document.getElementById("filBarcodeScan").value.trim()) return; // con código manda la búsqueda
      clearTimeout(t); t = setTimeout(() => anandaCompletarDesdeBase(false), 250);
    };
    ["filBrand", "filType", "filVariant"].forEach(id => document.getElementById(id).addEventListener("change", auto));
    document.getElementById("filColor").addEventListener("change", auto);
  }

  try { controlesBobinaAbierta(); engancharAutocompletar(); } catch (e) { console.warn("Bobina abierta:", e); }

  /* ---------- al ingresar la bobina: guardar foto y recordar el código ---------- */

  const addOriginal = window.addFilament;
  window.addFilament = async function () {
    const code = document.getElementById("filBarcodeScan").value.trim();
    const v = id => document.getElementById(id).value;
    const datos = {
      marca: v("filBrand"), tipo: v("filType"), variante: v("filVariant"), color: v("filColor"),
      hex: v("filHex"), gramos: parseFloat(v("filGrams")) || 1000, precioUyu: parseFloat(v("filPrice")) || 0,
      params: { nozzle: v("filNozzleTemp"), bed: v("filBedTemp"), flow: v("filFlow"), vol: v("filVolumetric"), speed: v("filSpeed"), ret: v("filRetraction") }
    };
    const abierta = document.getElementById("filAbierta") && document.getElementById("filAbierta").checked;
    const restante = parseFloat((document.getElementById("filRestante") || {}).value);
    const antes = state.filaments.length;
    await addOriginal();
    if (state.filaments.length === antes) return;
    const nueva = state.filaments[0];
    const info = (ultimo && ultimo.codigo === code) ? ultimo : null;
    if (info && info.foto && !nueva.photo) nueva.photo = info.foto;
    if (!info && fotoBase && !nueva.photo) nueva.photo = fotoBase;
    if (abierta && restante >= 0 && !isNaN(restante)) {
      nueva.remainingGrams = Math.min(restante, nueva.initialGrams || restante);
      nueva.abierta = true;
    }
    if (abierta || (!info && fotoBase)) persistState();
    fotoBase = "";
    const chk = document.getElementById("filAbierta");
    if (chk) { chk.checked = false; document.getElementById("filRestanteBox").classList.add("hidden"); document.getElementById("filRestante").value = ""; }
    if (code && code !== "MANUAL") {
      state.settings.barcodeCatalog = state.settings.barcodeCatalog || {};
      state.settings.barcodeCatalog[code] = Object.assign({}, datos, {
        foto: nueva.photo && !String(nueva.photo).startsWith("data:") ? nueva.photo : (info ? info.foto : ""),
        titulo: info ? info.titulo : "", url: info ? info.url : "", fuente: info ? info.fuente : "manual"
      });
      persistState();
    }
    tarjeta().classList.add("hidden");
    ultimo = null;
    renderStockTab();
  };

  /* ---------- foto en las tarjetas de bobinas ---------- */

  const renderOriginal = window.renderStockTab;
  window.renderStockTab = function () {
    renderOriginal();
    const cards = document.querySelectorAll("#filamentsGrid > .card-dark");
    state.filaments.forEach((f, i) => {
      const card = cards[i];
      const src = f.photo ? safeUrl(f.photo) : "";
      if (card && src && !card.querySelector(".fil-foto")) {
        card.insertAdjacentHTML("afterbegin", `<img src="${src}" referrerpolicy="no-referrer" class="fil-foto w-full h-28 object-cover rounded-xl bg-zinc-900" />`);
      }
    });
  };
  try { if (currentUser) renderStockTab(); } catch (e) {}
})();
