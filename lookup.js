/* Creaciones Ananda.uy — base de filamentos por marca
   Lee catalogo.js (window.ANANDA_DB), armado desde los catálogos oficiales de
   Bambu Lab, Creality, Soleyin, Flashforge, Sunlu, Grilon3, 3N3, 3NMax y Dowell.

   Qué hace:
   · al escanear un código conocido, completa todos los datos de la bobina
   · si el código es nuevo, abre el buscador por marca / material / color
     y guarda el código para la próxima vez
   · con la bobina abierta, completa el resto a partir de marca, material y color
*/
(function () {
  "use strict";

  /* ---------- carga del catálogo ---------- */

  if (!window.ANANDA_DB) {
    const s = document.createElement("script");
    s.src = "catalogo.js?v=2";
    s.onload = () => { try { arrancar(); } catch (e) { console.warn(e); } };
    s.onerror = () => console.warn("No se pudo cargar catalogo.js");
    document.head.appendChild(s);
  }

  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sinAcentos = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const igual = (a, b) => sinAcentos(a).trim() === sinAcentos(b).trim();
  const el = id => document.getElementById(id);
  const aviso = (t, i) => { try { showToast(t, i); } catch (e) { console.log(t); } };

  /* ---------- parámetros de impresión ---------- */

  // material -> [flujo, retracción mm]
  const AJUSTE = {
    PLA: [0.98, 0.8], PETG: [0.95, 1.2], ABS: [0.95, 1.0], ASA: [0.95, 1.0],
    TPU: [1.05, 0.4], PC: [0.95, 1.0], PA6: [0.95, 1.0], PA12: [0.95, 1.0],
    PET: [0.95, 1.0], PVA: [1.0, 1.0], PP: [1.0, 1.0], HIPS: [0.98, 1.0],
    POM: [0.98, 1.0], PPA: [0.95, 1.0], PPS: [0.95, 1.0], PVB: [0.98, 0.8],
    PCL: [1.0, 0.8], PEEK: [0.95, 1.0],
  };
  const medio = r => Array.isArray(r) ? Math.round((Number(r[0]) + Number(r[1])) / 2) : Number(r) || 0;

  function parametrosDe(L) {
    const p = L.p || {};
    const aj = AJUSTE[(L.mat || "PLA").toUpperCase()] || AJUSTE.PLA;
    const vol = Number(p.v) || 12;
    const vel = p.vel && p.vel[1] ? Math.round((p.vel[0] + p.vel[1]) / 2) : Math.min(300, Math.round(vol / 0.08));
    return {
      nozzle: medio(p.n) + " °C",
      bed: medio(p.c) + " °C",
      flow: String(aj[0]),
      vol: vol + " mm³/s",
      speed: vel + " mm/s",
      ret: aj[1] + " mm",
      rangoNozzle: p.n ? p.n[0] + "–" + p.n[1] + " °C" : "",
      rangoCama: p.c ? (p.c[1] ? p.c[0] + "–" + p.c[1] + " °C" : p.c[0] + " °C") : "",
      secado: p.sec && p.sec[0] ? p.sec[0] + " °C / " + p.sec[1] + " h" : "",
      dens: p.d || "",
    };
  }

  /* ---------- índice del catálogo ---------- */

  let INDICE = [];   // { li, ci, marca, mat, linea, color, hex, fmts, buscar }
  const DB = () => window.ANANDA_DB || { lineas: [], fmt: [], ean: {} };

  // los nombres de línea van en inglés en el envase; esto deja buscarlos en español
  const SINON = {
    matte: "mate", silk: "seda brillo", wood: "madera", glow: "fosforescente brilla oscuridad",
    luminous: "luminoso", transparent: "transparente", translucent: "traslucido",
    rainbow: "arcoiris", marble: "marmol", tough: "resistente duro", lite: "economico",
    pure: "puro", basic: "basico", gradient: "degradado", sparkle: "brillante purpurina",
    metal: "metalico", galaxy: "galaxia", "high speed": "alta velocidad rapido",
    hf: "alto flujo", cf: "fibra carbono", gf: "fibra vidrio", "carbon fiber": "fibra de carbono",
    fluorescent: "fluorescente fluo", classic: "clasico", upgrade: "mejorado",
    "dual color": "dos colores", "multi color": "multicolor", twinkling: "centelleante",
    soluble: "soluble", support: "soporte", flexible: "flexible", aero: "liviano espumado",
    "temperature color change": "cambia de color", "real wood fiber": "madera real",
  };
  function alias(txt) {
    const t = sinAcentos(txt);
    let out = "";
    for (const k in SINON) if (t.includes(k)) out += " " + SINON[k];
    return out;
  }

  function armarIndice() {
    INDICE = [];
    DB().lineas.forEach((L, li) => {
      const extra = alias(L.l + " " + L.mat);
      (L.c || []).forEach((C, ci) => {
        INDICE.push({
          li, ci, marca: L.m, mat: L.mat, linea: L.l,
          color: C.n, hex: C.h || "", fmts: C.p || L.f || [],
          buscar: sinAcentos([L.m, L.mat, L.l, C.n, C.en || "", C.cod || ""].join(" ")) + extra,
        });
      });
    });
  }

  const fmtTexto = i => {
    const f = (DB().fmt || [])[i];
    if (!f) return "";
    const g = f[0] >= 1000 ? (f[0] / 1000).toString().replace(".", ",") + " kg" : f[0] + " g";
    const env = { refill: "sin carrete", carton: "carrete de cartón", carrete: "con carrete" }[f[2]] || f[2];
    return g + " · " + f[1] + " mm · " + env;
  };
  const fmtGramos = i => ((DB().fmt || [])[i] || [1000])[0];
  const fmtRefill = i => (((DB().fmt || [])[i] || [])[2] === "refill");

  /* ---------- completar el formulario ---------- */

  function setSelect(id, valor) {
    const sel = el(id);
    if (!sel || !valor) return;
    if (![...sel.options].some(o => o.value === valor)) sel.add(new Option(valor, valor));
    sel.value = valor;
  }
  const setVal = (id, v) => { const e = el(id); if (e && v != null && v !== "") e.value = v; };

  function hexARgb(hex) {
    const c = String(hex || "").replace("#", "");
    if (c.length < 3) return "";
    const n = parseInt(c.length === 3 ? c.split("").map(x => x + x).join("") : c, 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  function completarDesdeIndice(it, fmt) {
    const L = DB().lineas[it.li], C = L.c[it.ci];
    const p = parametrosDe(L);
    setSelect("filBrand", L.m);
    setSelect("filType", L.mat);
    setSelect("filVariant", L.l);
    setVal("filColor", C.n);
    if (C.h) { setVal("filHex", C.h); setVal("filRgbText", hexARgb(C.h)); }
    const f = (fmt != null) ? fmt : elegirFormato(it.fmts);
    setVal("filGrams", fmtGramos(f));
    setVal("filNozzleTemp", p.nozzle); setVal("filBedTemp", p.bed); setVal("filFlow", p.flow);
    setVal("filVolumetric", p.vol); setVal("filSpeed", p.speed); setVal("filRetraction", p.ret);
    if (C.f) fotoBase = C.f;
    return { L, C, p, fmt: f };
  }

  // de las presentaciones de un color, la de 1 kg y 1.75 mm si existe
  function elegirFormato(fmts) {
    const lista = fmts && fmts.length ? fmts : [0];
    const pref = lista.find(i => { const f = DB().fmt[i]; return f && f[0] === 1000 && f[1] === 1.75; });
    return pref != null ? pref : lista[0];
  }

  /* ---------- tarjeta ---------- */

  function tarjeta() {
    let c = el("filLookupPreview");
    if (!c) {
      c = document.createElement("div");
      c.id = "filLookupPreview";
      c.className = "hidden p-3 rounded-xl bg-zinc-900 border border-purple-700/60 text-xs";
      const fila = el("filBarcodeScan").closest(".grid");
      fila.insertAdjacentElement("afterend", c);
    }
    return c;
  }
  const cerrarTarjeta = () => { const c = el("filLookupPreview"); if (c) c.classList.add("hidden"); };
  window.anandaCerrar = cerrarTarjeta;

  function mostrarFicha(it, info, origen) {
    const { L, C, p, fmt } = info;
    const muestra = C.h
      ? `<span class="w-14 h-14 rounded-lg shrink-0 border border-zinc-700" style="background:${esc(C.h)}"></span>` : "";
    const foto = C.f
      ? `<img src="${esc(C.f)}" referrerpolicy="no-referrer" class="w-14 h-14 object-cover rounded-lg bg-zinc-800 shrink-0" />` : muestra;
    const otros = (it.fmts || []).filter(i => i !== fmt);
    const chips = otros.length ? `
      <div class="mt-1.5">
        <span class="text-zinc-500">Otra presentación: </span>
        ${otros.map(i => `<button type="button" onclick="anandaFormato(${i})" class="px-2 py-0.5 rounded-lg border border-zinc-700 bg-zinc-800 hover:border-purple-400 ml-1">${esc(fmtTexto(i))}</button>`).join("")}
      </div>` : "";
    tarjeta().innerHTML = `
      <div class="flex gap-3 items-start">
        ${foto}
        <div class="min-w-0 flex-1">
          <p class="font-bold text-white">${esc(L.m)} · ${esc(L.l)} · ${esc(C.n)}</p>
          <p class="text-zinc-400 mt-0.5">${esc(origen)}</p>
          <p class="text-zinc-300 mt-1">${esc(L.mat)} · ${esc(fmtTexto(fmt))}${C.cod ? " · código de color " + esc(C.cod) : ""}</p>
          <p class="text-zinc-400 mt-1">Boquilla ${esc(p.rangoNozzle || p.nozzle)} · cama ${esc(p.rangoCama || p.bed)}${p.secado ? " · secado " + esc(p.secado) : ""}</p>
          ${chips}
          <p class="text-zinc-500 mt-1.5">Revisá los datos y tocá “+ Ingresar Bobina”. Los parámetros son el punto medio del rango del fabricante.</p>
        </div>
        <button type="button" onclick="anandaCerrar()" class="text-zinc-500 hover:text-white px-1">✕</button>
      </div>`;
    tarjeta().classList.remove("hidden");
  }

  let elegido = null;   // { it, codigo }

  window.anandaFormato = function (i) {
    if (!elegido) return;
    const info = completarDesdeIndice(elegido.it, i);
    mostrarFicha(elegido.it, info, elegido.origen || "");
    aviso("Presentación: " + fmtTexto(i), "📦");
  };

  /* ---------- buscador ---------- */

  function abrirBuscador(code, titulo) {
    const c = tarjeta();
    c.innerHTML = `
      <div class="w-full space-y-2">
        <div class="flex items-start gap-2">
          <p class="font-bold text-white flex-1">${esc(titulo)}</p>
          <button type="button" onclick="anandaCerrar()" class="text-zinc-500 hover:text-white px-1">✕</button>
        </div>
        <p class="text-zinc-400">Escribí marca, material y color. Ej: <span class="text-zinc-300">bambu petg negro</span>, <span class="text-zinc-300">grilon3 silk dorado</span>, <span class="text-zinc-300">sunlu pla+ rojo</span>.</p>
        <input id="anandaBuscar" type="text" placeholder="marca material color" autocomplete="off"
               class="input-dark w-full px-3 py-2 rounded-xl" oninput="anandaFiltrar()" />
        <div class="flex flex-wrap gap-1" id="anandaMarcas"></div>
        <div id="anandaLista" class="space-y-1.5 max-h-80 overflow-y-auto"></div>
      </div>`;
    c.classList.remove("hidden");
    el("anandaMarcas").innerHTML = (DB().marcas || []).map(m =>
      `<button type="button" onclick="anandaMarca('${esc(m)}')" class="px-2 py-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:border-purple-400 text-zinc-300">${esc(m)}</button>`).join("");
    elegido = { it: null, codigo: code || "" };
    window.anandaFiltrar();
    try { el("anandaBuscar").focus(); } catch (e) {}
  }
  window.anandaBuscador = () => abrirBuscador(el("filBarcodeScan").value.trim(), "Buscar bobina en la base");

  window.anandaMarca = function (m) {
    const i = el("anandaBuscar");
    i.value = (m + " " + i.value.replace(new RegExp(sinAcentos(m), "i"), "")).trim();
    window.anandaFiltrar();
  };

  window.anandaFiltrar = function () {
    const q = sinAcentos((el("anandaBuscar") || {}).value || "").split(/\s+/).filter(Boolean);
    const res = (q.length ? INDICE.filter(x => q.every(w => x.buscar.includes(w))) : INDICE).slice(0, 40);
    window.__anandaRes = res;
    const caja = el("anandaLista");
    if (!caja) return;
    caja.innerHTML = !res.length
      ? `<p class="text-zinc-500">Sin coincidencias. Completá los datos a mano y la app igual guardará el código.</p>`
      : res.map((x, i) => `
        <button type="button" onclick="anandaElegir(${i})" class="w-full text-left flex items-center gap-2 p-2 rounded-lg bg-zinc-800/70 hover:bg-zinc-800 border border-zinc-700">
          <span class="w-8 h-8 rounded shrink-0 border border-zinc-600" style="background:${esc(x.hex || "#555")}"></span>
          <span class="min-w-0 flex-1">
            <span class="block text-white truncate">${esc(x.color)}</span>
            <span class="text-zinc-400">${esc(x.marca)} · ${esc(x.linea)}${sinAcentos(x.linea).includes(sinAcentos(x.mat)) ? "" : " · " + esc(x.mat)}</span>
          </span>
        </button>`).join("");
  };

  window.anandaElegir = function (i) {
    const it = (window.__anandaRes || [])[i];
    if (!it) return;
    const code = (elegido && elegido.codigo) || el("filBarcodeScan").value.trim();
    const info = completarDesdeIndice(it);
    elegido = { it, codigo: code, origen: code ? `Elegido de la base · se guardará con el código ${code}` : "Elegido de la base" };
    mostrarFicha(it, info, elegido.origen);
    aviso("Datos completados. Tocá “+ Ingresar Bobina”.", "✅");
  };

  /* ---------- escaneo ---------- */

  const original = window.lookupBarcode;

  window.lookupBarcode = async function (sku) {
    const code = String(sku || "").trim();
    if (!code) return;
    el("filBarcodeScan").value = code;
    if (!INDICE.length) armarIndice();

    // 1) códigos que ya cargaste
    const guard = (state.settings.barcodeCatalog || {})[code];
    if (guard && guard.li != null && DB().lineas[guard.li]) {
      const it = INDICE.find(x => x.li === guard.li && x.ci === guard.ci);
      if (it) {
        const info = completarDesdeIndice(it, guard.fmt);
        elegido = { it, codigo: code, origen: "Ya lo habías cargado antes" };
        mostrarFicha(it, info, "Ya lo habías cargado antes");
        return aviso("Bobina reconocida.", "✅");
      }
    }
    if (guard && guard.marca) {           // guardado a mano con la versión anterior
      setSelect("filBrand", guard.marca); setSelect("filType", guard.tipo);
      setSelect("filVariant", guard.variante); setVal("filColor", guard.color);
      if (guard.hex) { setVal("filHex", guard.hex); setVal("filRgbText", hexARgb(guard.hex)); }
      setVal("filGrams", guard.gramos);
      const p = guard.params || {};
      setVal("filNozzleTemp", p.nozzle); setVal("filBedTemp", p.bed); setVal("filFlow", p.flow);
      setVal("filVolumetric", p.vol); setVal("filSpeed", p.speed); setVal("filRetraction", p.ret);
      return aviso("Bobina reconocida (cargada antes).", "✅");
    }

    // 2) código de barras del fabricante
    const ref = (DB().ean || {})[code];
    if (ref) {
      const it = INDICE.find(x => x.li === ref[0] && x.ci === ref[1]);
      if (it) {
        const info = completarDesdeIndice(it, ref[2]);
        const L = DB().lineas[it.li];
        elegido = { it, codigo: code, origen: `Código oficial de ${L.m}` };
        mostrarFicha(it, info, `Código oficial de ${L.m}`);
        return aviso(`${L.m} ${L.l} · ${it.color}`, "✅");
      }
    }

    // 3) código nuevo: elegirlo de la base y que quede aprendido
    abrirBuscador(code, `Código ${code} — todavía no lo tenés`);
    aviso("Código nuevo: elegí la bobina de la lista y queda guardada.", "ℹ️");
  };

  /* ---------- bobina abierta ---------- */

  let fotoBase = "";

  function controlesBobinaAbierta() {
    if (el("filAbierta")) return;
    const fila = el("filGrams").closest(".grid");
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
        <button type="button" onclick="anandaBuscador()" class="px-3 py-2 rounded-xl bg-purple-700 hover:bg-purple-600 text-white font-bold">Buscar en la base</button>
        <p class="col-span-full text-[11px] text-zinc-500">Sin código: tocá “Buscar en la base” y elegí marca, línea y color. El RGB, el peso y los parámetros se completan solos.</p>
      </div>`);
  }

  window.anandaCompletarDesdeBase = function (avisar) {
    const v = id => (el(id) || {}).value || "";
    const marca = v("filBrand"), mat = v("filType"), linea = v("filVariant"), color = v("filColor").trim();
    if (!INDICE.length) armarIndice();

    // 1) la misma bobina en tu stock
    const enStock = state.filaments.find(f =>
      igual(f.brand, marca) && igual(f.type, mat) && (!color || igual(f.color, color)));
    if (enStock) {
      if (enStock.hex) { setVal("filHex", enStock.hex); setVal("filRgbText", hexARgb(enStock.hex)); }
      if (enStock.price) setVal("filPrice", enStock.price);
      if (enStock.initialGrams) setVal("filGrams", enStock.initialGrams);
      setVal("filNozzleTemp", enStock.nozzleTemp); setVal("filBedTemp", enStock.bedTemp);
      setVal("filFlow", enStock.flow); setVal("filVolumetric", enStock.volumetric);
      setVal("filSpeed", enStock.speed); setVal("filRetraction", enStock.retraction);
      fotoBase = enStock.photo && !String(enStock.photo).startsWith("data:") ? enStock.photo : "";
      if (avisar) aviso("Datos completados desde tu stock.", "✅");
      return "tu stock";
    }

    // 2) la base de marcas: color exacto, si no cualquier color de esa línea
    const dentro = x => igual(x.marca, marca) && (!mat || igual(x.mat, mat)) &&
      (!linea || igual(x.linea, linea) || sinAcentos(x.linea).includes(sinAcentos(linea)));
    // sin línea elegida, la línea base de la marca (la que se llama como el material)
    const basica = x => igual(x.linea, x.mat) || sinAcentos(x.linea) === sinAcentos(x.mat);
    const mejor = lista => lista.find(basica) || lista[0];
    const cand = INDICE.filter(dentro);
    const exacto = color ? mejor(cand.filter(x => igual(x.color, color))) : null;
    const parcial = color ? mejor(cand.filter(x => sinAcentos(x.color).includes(sinAcentos(color)))) : null;
    const it = exacto || parcial || mejor(cand);
    if (!it) {
      if (avisar) aviso("No encontré esa combinación. Tocá “Buscar en la base”.", "ℹ️");
      return "";
    }
    const L = DB().lineas[it.li], p = parametrosDe(L);
    setVal("filNozzleTemp", p.nozzle); setVal("filBedTemp", p.bed); setVal("filFlow", p.flow);
    setVal("filVolumetric", p.vol); setVal("filSpeed", p.speed); setVal("filRetraction", p.ret);
    setSelect("filVariant", L.l);
    if (exacto || parcial) {
      const C = L.c[it.ci];
      if (C.h) { setVal("filHex", C.h); setVal("filRgbText", hexARgb(C.h)); }
      if (C.f) fotoBase = C.f;
      if (!v("filGrams")) setVal("filGrams", fmtGramos(elegirFormato(it.fmts)));
    }
    if (avisar) aviso(`Datos completados desde el catálogo de ${L.m}.`, "✅");
    return "el catálogo de " + L.m;
  };

  function engancharAutocompletar() {
    let t = null;
    const auto = () => {
      if (el("filBarcodeScan").value.trim()) return;
      clearTimeout(t);
      t = setTimeout(() => { try { window.anandaCompletarDesdeBase(false); } catch (e) {} }, 250);
    };
    ["filBrand", "filType", "filVariant", "filColor"].forEach(id => {
      const e = el(id); if (e) e.addEventListener("change", auto);
    });
  }

  /* ---------- al ingresar la bobina ---------- */

  const addOriginal = window.addFilament;
  window.addFilament = async function () {
    const code = el("filBarcodeScan").value.trim();
    const abierta = el("filAbierta") && el("filAbierta").checked;
    const restante = parseFloat((el("filRestante") || {}).value);
    const antes = state.filaments.length;
    await addOriginal();
    if (state.filaments.length === antes) return;
    const nueva = state.filaments[0];
    if (fotoBase && !nueva.photo) nueva.photo = fotoBase;
    if (abierta && !isNaN(restante) && restante >= 0) {
      nueva.remainingGrams = Math.min(restante, nueva.initialGrams || restante);
      nueva.abierta = true;
    }
    if (code && code !== "MANUAL") {
      state.settings.barcodeCatalog = state.settings.barcodeCatalog || {};
      const g = { fecha: new Date().toISOString().slice(0, 10) };
      if (elegido && elegido.it && elegido.codigo === code) {
        g.li = elegido.it.li; g.ci = elegido.it.ci; g.fmt = elegirFormato(elegido.it.fmts);
      } else {
        const v = id => (el(id) || {}).value || "";
        Object.assign(g, {
          marca: v("filBrand"), tipo: v("filType"), variante: v("filVariant"), color: v("filColor"),
          hex: v("filHex"), gramos: parseFloat(v("filGrams")) || 1000,
          params: { nozzle: v("filNozzleTemp"), bed: v("filBedTemp"), flow: v("filFlow"),
                    vol: v("filVolumetric"), speed: v("filSpeed"), ret: v("filRetraction") },
        });
      }
      state.settings.barcodeCatalog[code] = g;
    }
    persistState();
    fotoBase = ""; elegido = null;
    const chk = el("filAbierta");
    if (chk) { chk.checked = false; el("filRestanteBox").classList.add("hidden"); el("filRestante").value = ""; }
    cerrarTarjeta();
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

  /* ---------- arranque ---------- */

  function arrancar() {
    armarIndice();
    try { controlesBobinaAbierta(); engancharAutocompletar(); } catch (e) { console.warn("controles:", e); }
    try { if (typeof currentUser !== "undefined" && currentUser) renderStockTab(); } catch (e) {}
  }
  if (window.ANANDA_DB) arrancar();
  else try { controlesBobinaAbierta(); engancharAutocompletar(); } catch (e) {}
})();
