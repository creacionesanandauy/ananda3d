/* Creaciones Ananda.uy — costos reales, balance con margen, plata inmovilizada,
   clientes, señas, fallas y exportación.
   Se carga desde lookup.js. No toca index.html.
   Todo lo que guarda viaja en state.settings o en campos propios de cada ficha,
   que es lo único que normalizeState conserva. */
(function () {
  "use strict";

  const el = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const aviso = (t, i) => { try { showToast(t, i); } catch (e) { console.log(t); } };
  const n = v => Number(v) || 0;
  const pesos = v => "$" + Math.round(n(v)).toLocaleString("es-UY");
  const sinAc = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const LUZ_POR_HORA = 20;

  /* ======================= costos ======================= */

  const porGramo = f => n(f.price) / (n(f.initialGrams) || 1000);
  const merma = () => 1 + ((n(state.settings.wastePct) + n(state.settings.failPct)) / 100);
  const costoHora = () => LUZ_POR_HORA + n(state.settings.printersMonthlyCost) / (n(state.settings.monthlyHours) || 160);

  function filamentoRef(id) {
    return state.filaments.find(f => f.id === id) || state.filaments[0] || null;
  }

  // gramos y horas por unidad, a partir de las placas del artículo
  function porUnidad(art) {
    let g = 0, h = 0;
    (art.plates || []).forEach(p => {
      const u = Math.max(1, n(p.units) || 1);
      g += n(p.grams) / u;
      h += n(p.hours) / u;
    });
    return { g, h };
  }

  // costo que tendría hoy, con los precios y ajustes de hoy
  function costoHoy(art) {
    const { g, h } = porUnidad(art);
    const fil = filamentoRef(art.costFilamentId);
    return g * merma() * (fil ? porGramo(fil) : 0) + h * costoHora() + n(art.costExtras);
  }

  // costo guardado; si no hay, el de hoy
  const costoUnit = art => n(art.unitCost) || costoHoy(art);

  // completa el costo de los artículos viejos
  function completarCostos() {
    let tocados = 0;
    state.articles.forEach(art => {
      if (n(art.unitCost) > 0) return;
      const c = costoHoy(art);
      if (c > 0) { art.unitCost = Math.round(c * 100) / 100; art.costEstimado = true; tocados++; }
    });
    return tocados;
  }

  /* ======================= números del mes ======================= */

  const mesElegido = () => (el("balanceMonthPicker") || {}).value || new Date().toISOString().slice(0, 7);
  const delMes = (f, m) => String(f || "").startsWith(m);

  function ventasDelMes(m) {
    return state.orders.filter(o => o.status === "Vendido" && delMes(o.soldDate || o.date, m));
  }

  function costoDeVenta(o) {
    if (n(o.unitCost) > 0) return n(o.unitCost) * (n(o.qty) || 1);
    const art = state.articles.find(a => a.id === o.articleId);
    return art ? costoUnit(art) * (n(o.qty) || 1) : 0;
  }

  function resumenMes(m) {
    const vs = ventasDelMes(m);
    const ventas = vs.reduce((a, o) => a + n(o.total), 0);
    const costo = vs.reduce((a, o) => a + costoDeVenta(o), 0);
    const gs = state.expenses.filter(e => delMes(e.date, m));
    const operativos = gs.filter(e => e.tipo !== "material").reduce((a, e) => a + n(e.amount), 0);
    const materiales = gs.filter(e => e.tipo === "material").reduce((a, e) => a + n(e.amount), 0);
    const fallas = (state.settings.fallas || []).filter(f => delMes(f.fecha, m));
    const mermaPesos = fallas.reduce((a, f) => a + n(f.costo), 0);
    return {
      ventas, costo, margen: ventas - costo, operativos, materiales,
      neto: ventas - costo - operativos - mermaPesos, mermaPesos,
      fallas: fallas.length, pedidos: vs.length
    };
  }

  function inventario() {
    const mercaderia = state.articles.reduce((a, x) => a + n(x.stock) * costoUnit(x), 0);
    const filamentos = state.filaments.reduce((a, f) => a + n(f.remainingGrams) * porGramo(f), 0);
    const insumos = state.supplies.reduce((a, s) => a + n(s.qty) * n(s.unitCost), 0);
    const gramos = state.filaments.reduce((a, f) => a + n(f.remainingGrams), 0);
    const unidades = state.articles.reduce((a, x) => a + n(x.stock), 0);
    return { mercaderia, filamentos, insumos, gramos, unidades, total: mercaderia + filamentos + insumos };
  }

  /* ======================= balance ======================= */

  function cajaBalance() {
    let c = el("anandaBalanceExtra");
    if (!c) {
      const cards = el("balanceCards");
      if (!cards) return null;
      c = document.createElement("div");
      c.id = "anandaBalanceExtra";
      c.className = "space-y-3";
      cards.insertAdjacentElement("afterend", c);
    }
    return c;
  }

  const tarjeta = (titulo, valor, color, pie) => `
    <div class="card-dark rounded-2xl p-4">
      <span class="text-xs text-zinc-400">${esc(titulo)}</span>
      <p class="text-xl font-extrabold ${color} mt-1">${valor}</p>
      ${pie ? `<p class="text-[11px] text-zinc-500 mt-0.5">${esc(pie)}</p>` : ""}
    </div>`;

  function pintarBalance() {
    const c = cajaBalance();
    if (!c) return;
    const m = mesElegido();
    const r = resumenMes(m);
    const inv = inventario();
    const sinCosto = state.articles.filter(a => !(n(a.unitCost) > 0)).length;
    const margenPct = r.ventas > 0 ? Math.round((r.margen / r.ventas) * 100) : 0;

    // una sola historia: se reescriben también las tarjetas originales
    const cards = el("balanceCards");
    if (cards) cards.innerHTML = `
      ${tarjeta("Ventas (" + m + ")", "+" + pesos(r.ventas), "text-emerald-400", r.pedidos + " venta(s)")}
      ${tarjeta("Costo de lo vendido", "-" + pesos(r.costo), "text-amber-400", "material, luz y máquina")}
      ${tarjeta("Margen bruto", pesos(r.margen), r.margen >= 0 ? "text-emerald-400" : "text-rose-400", margenPct + "% de las ventas")}`;

    c.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
        ${tarjeta("Gastos fijos", "-" + pesos(r.operativos), "text-rose-400", "sin contar compras de material")}
        ${tarjeta("Merma por fallas", "-" + pesos(r.mermaPesos), "text-rose-400", r.fallas + " impresión(es)")}
        ${tarjeta("Ganancia real", pesos(r.neto), r.neto >= 0 ? "text-white" : "text-rose-400", "margen - gastos - merma")}
      </div>

      <div class="card-dark rounded-2xl p-4 space-y-2">
        <div class="flex items-center justify-between">
          <h4 class="font-bold text-white text-sm">Plata metida en el taller</h4>
          <span class="text-lg font-extrabold text-purple-300">${pesos(inv.total)}</span>
        </div>
        <p class="text-[11px] text-zinc-500">Lo que te costó lo que hoy tenés guardado. No es ganancia ni pérdida: es plata tuya esperando venderse.</p>
        <div class="grid grid-cols-3 gap-2 text-xs">
          <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <p class="text-zinc-400">Mercadería hecha</p>
            <p class="font-bold text-white mt-0.5">${pesos(inv.mercaderia)}</p>
            <p class="text-[11px] text-zinc-500">${inv.unidades} unidades</p>
          </div>
          <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <p class="text-zinc-400">Filamento</p>
            <p class="font-bold text-white mt-0.5">${pesos(inv.filamentos)}</p>
            <p class="text-[11px] text-zinc-500">${Math.round(inv.gramos)} g</p>
          </div>
          <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <p class="text-zinc-400">Insumos</p>
            <p class="font-bold text-white mt-0.5">${pesos(inv.insumos)}</p>
          </div>
        </div>
        ${r.materiales > 0 ? `<p class="text-[11px] text-zinc-400">Este mes compraste ${pesos(r.materiales)} de material: no cuenta como gasto porque está acá adentro, en el stock.</p>` : ""}
        ${r.fallas > 0 ? `<p class="text-[11px] text-amber-400">Merma por ${r.fallas} impresión(es) fallida(s): ${pesos(r.mermaPesos)}.</p>` : ""}
        ${sinCosto > 0 ? `<p class="text-[11px] text-amber-400">${sinCosto} artículo(s) sin costo cargado: su mercadería vale $0 en esta cuenta. Editalos y poneles el costo.</p>` : ""}
      </div>

      ${rankingHTML(m)}

      <div class="flex flex-wrap gap-2">
        <button type="button" onclick="anandaExportar('ventas')" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Bajar ventas (CSV)</button>
        <button type="button" onclick="anandaExportar('gastos')" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Bajar gastos</button>
        <button type="button" onclick="anandaExportar('stock')" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Bajar stock</button>
        <button type="button" onclick="anandaExportar('articulos')" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Bajar artículos</button>
      </div>`;
  }

  function rankingHTML(m) {
    const porArt = {};
    ventasDelMes(m).forEach(o => {
      const k = o.articleId || o.articleName;
      const r = porArt[k] || (porArt[k] = { nombre: o.articleName || "Sin nombre", unid: 0, facturado: 0, costo: 0 });
      r.unid += n(o.qty) || 1;
      r.facturado += n(o.total);
      r.costo += costoDeVenta(o);
    });
    const lista = Object.values(porArt).map(r => ({ ...r, margen: r.facturado - r.costo }))
      .sort((a, b) => b.margen - a.margen);
    if (!lista.length) return "";
    return `
      <div class="card-dark rounded-2xl p-4 space-y-2">
        <h4 class="font-bold text-white text-sm">Qué te dejó más plata en ${esc(m)}</h4>
        <div class="space-y-1.5 text-xs">
          ${lista.map(r => `
            <div class="flex items-center gap-2 p-2 rounded-lg bg-zinc-900 border border-zinc-800">
              <span class="min-w-0 flex-1">
                <span class="block text-white truncate">${esc(r.nombre)}</span>
                <span class="text-zinc-400">${r.unid} unid. · facturado ${pesos(r.facturado)} · costo ${pesos(r.costo)}</span>
              </span>
              <span class="font-bold ${r.margen >= 0 ? "text-emerald-400" : "text-rose-400"} shrink-0">${pesos(r.margen)}</span>
            </div>`).join("")}
        </div>
      </div>`;
  }

  /* ======================= exportar ======================= */

  function bajarCSV(nombre, filas) {
    const csv = filas.map(f => f.map(v => {
      const s = String(v == null ? "" : v);
      return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    aviso("Planilla descargada.", "📄");
  }

  window.anandaExportar = function (que) {
    const m = mesElegido();
    if (que === "ventas") {
      const f = [["Fecha", "Pedido", "Cliente", "Artículo", "Cantidad", "Total", "Costo", "Margen", "Estado"]];
      state.orders.forEach(o => f.push([o.soldDate || o.date, o.id, o.client, o.articleName, o.qty,
        Math.round(n(o.total)), Math.round(costoDeVenta(o)), Math.round(n(o.total) - costoDeVenta(o)), o.status]));
      return bajarCSV(`ventas_${m}.csv`, f);
    }
    if (que === "gastos") {
      const f = [["Fecha", "Concepto", "Monto", "Tipo"]];
      state.expenses.forEach(e => f.push([e.date, e.concept, Math.round(n(e.amount)), e.tipo === "material" ? "Material" : "Gasto fijo"]));
      return bajarCSV(`gastos_${m}.csv`, f);
    }
    if (que === "stock") {
      const f = [["Tipo", "Detalle", "Cantidad", "Unidad", "Valor"]];
      state.filaments.forEach(x => f.push(["Filamento", `${x.brand} ${x.type} ${x.variant} ${x.color}`,
        Math.round(n(x.remainingGrams)), "g", Math.round(n(x.remainingGrams) * porGramo(x))]));
      state.supplies.forEach(x => f.push(["Insumo", x.name, n(x.qty), "u", Math.round(n(x.qty) * n(x.unitCost))]));
      state.articles.forEach(x => f.push(["Mercadería", x.name, n(x.stock), "u", Math.round(n(x.stock) * costoUnit(x))]));
      return bajarCSV(`stock_${m}.csv`, f);
    }
    const f = [["Código", "Categoría", "Artículo", "Stock", "Costo unitario", "Precio público", "Precio mayorista", "Margen %"]];
    state.articles.forEach(a => {
      const c = costoUnit(a);
      f.push([a.code, a.category, a.name, n(a.stock), Math.round(c), Math.round(n(a.retailPrice)),
        Math.round(n(a.wholesalePrice)), c > 0 ? Math.round(((n(a.retailPrice) - c) / c) * 100) : ""]);
    });
    bajarCSV(`articulos_${m}.csv`, f);
  };

  /* ======================= revisar precios ======================= */

  window.anandaRevisarPrecios = function () {
    const lista = state.articles.map(a => {
      const guardado = n(a.unitCost);
      const hoy = costoHoy(a);
      const margenHoy = hoy > 0 ? ((n(a.retailPrice) - hoy) / hoy) * 100 : 0;
      return { a, guardado, hoy, margenHoy, subio: guardado > 0 ? ((hoy - guardado) / guardado) * 100 : 0 };
    }).filter(x => x.hoy > 0 && (x.subio > 5 || x.margenHoy < 25))
      .sort((a, b) => a.margenHoy - b.margenHoy);

    if (!lista.length) return aviso("Todos los precios están al día.", "✅");
    const filas = lista.map(x => `
      <div class="p-2 rounded-lg bg-zinc-900 border border-zinc-800">
        <p class="text-white font-semibold">${esc(x.a.name)}</p>
        <p class="text-zinc-400">Costaba ${pesos(x.guardado)} y hoy cuesta ${pesos(x.hoy)}${x.subio > 5 ? ` (subió ${Math.round(x.subio)}%)` : ""}.
        Lo vendés a ${pesos(x.a.retailPrice)}: te queda ${Math.round(x.margenHoy)}% de margen.</p>
      </div>`).join("");
    abrirModal(`Precios para revisar (${lista.length})`, `
      <p class="text-zinc-400">Subió el costo o quedó poco margen. Si actualizás, cada precio se recalcula manteniendo el margen que tenía cuando lo creaste.</p>
      <div class="space-y-1.5 max-h-[55vh] overflow-y-auto pr-1">${filas}</div>`, `
      <button type="button" onclick="anandaActualizarPrecios()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Actualizar todos</button>
      <button type="button" onclick="anandaCerrarModalT()" class="px-3 py-2.5 rounded-xl bg-zinc-800 text-white font-bold">Dejar como están</button>`);
  };

  window.anandaActualizarPrecios = function () {
    let tocados = 0;
    state.articles.forEach(a => {
      const guardado = n(a.unitCost), hoy = costoHoy(a);
      if (!(hoy > 0) || !(guardado > 0) || Math.abs(hoy - guardado) < 1) return;
      const fR = n(a.retailPrice) / guardado, fM = n(a.wholesalePrice) / guardado;
      if (fR > 0) a.retailPrice = Math.ceil(hoy * fR);
      if (fM > 0) a.wholesalePrice = Math.ceil(hoy * fM);
      a.cardPrice = Math.ceil(n(a.retailPrice) * (1 + n(state.settings.cardFeePct) / 100));
      a.unitCost = Math.round(hoy * 100) / 100;
      a.costEstimado = false;
      tocados++;
    });
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso(`${tocados} artículo(s) actualizados.`, "✅");
  };

  /* ======================= modal propio ======================= */

  function modalT() {
    let m = el("anandaModalT");
    if (!m) {
      m = document.createElement("div");
      m.id = "anandaModalT";
      m.className = "hidden fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-start justify-center p-3 overflow-y-auto";
      m.addEventListener("click", ev => { if (ev.target === m) cerrarModalT(); });
      document.body.appendChild(m);
    }
    return m;
  }
  function cerrarModalT() { const m = el("anandaModalT"); if (m) { m.classList.add("hidden"); m.innerHTML = ""; } }
  window.anandaCerrarModalT = cerrarModalT;

  function abrirModal(titulo, cuerpo, pie) {
    const m = modalT();
    m.innerHTML = `
      <div class="card-dark rounded-2xl w-full max-w-lg my-6 p-4 space-y-3 text-xs border border-zinc-700">
        <div class="flex items-start gap-2">
          <h3 class="font-bold text-white text-sm flex-1">${esc(titulo)}</h3>
          <button type="button" onclick="anandaCerrarModalT()" class="text-zinc-400 hover:text-white px-1 text-base leading-none">✕</button>
        </div>
        ${cuerpo}
        <div class="flex flex-wrap gap-2 pt-1">${pie}</div>
      </div>`;
    m.classList.remove("hidden");
  }

  /* ======================= clientes ======================= */

  function clientes() {
    const fichas = state.settings.clientes || {};
    const map = {};
    state.orders.forEach(o => {
      const nom = String(o.client || "").trim() || "Cliente";
      const k = sinAc(nom);
      const c = map[k] || (map[k] = { nombre: nom, pedidos: 0, gastado: 0, ultimo: "", debe: 0 });
      c.pedidos++;
      if (o.status === "Vendido") c.gastado += n(o.total);
      if (o.status !== "Cancelado") c.debe += Math.max(0, n(o.total) - n(o.deposit));
      const f = o.soldDate || o.date || "";
      if (f > c.ultimo) c.ultimo = f;
    });
    return Object.entries(map).map(([k, c]) => ({ ...c, k, tel: (fichas[k] || {}).tel || "", nota: (fichas[k] || {}).nota || "" }))
      .sort((a, b) => b.gastado - a.gastado);
  }

  window.anandaClientes = function () {
    const lista = clientes();
    const filas = !lista.length
      ? `<p class="text-zinc-500">Todavía no hay pedidos cargados.</p>`
      : lista.map(c => `
        <div class="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 space-y-1">
          <div class="flex items-center gap-2">
            <span class="min-w-0 flex-1">
              <span class="block text-white font-semibold truncate">${esc(c.nombre)}</span>
              <span class="text-zinc-400">${c.pedidos} pedido(s) · compró ${pesos(c.gastado)} · último ${esc(c.ultimo || "-")}</span>
              ${c.debe > 0 ? `<span class="block text-amber-400">Falta cobrarle ${pesos(c.debe)}</span>` : ""}
              ${c.nota ? `<span class="block text-zinc-500">${esc(c.nota)}</span>` : ""}
            </span>
            ${c.tel ? `<a href="https://wa.me/${esc(c.tel)}" target="_blank" rel="noopener" class="px-2 py-1 rounded-lg bg-emerald-800/70 hover:bg-emerald-700 text-emerald-100 shrink-0">WhatsApp</a>` : ""}
            <button type="button" onclick="anandaEditarCliente('${esc(c.k)}')" class="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white shrink-0">Datos</button>
          </div>
        </div>`).join("");
    abrirModal(`Clientes (${lista.length})`, `
      <p class="text-zinc-400">Se arma solo con los pedidos. Agregales el teléfono para escribirles por WhatsApp.</p>
      <div class="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">${filas}</div>`, "");
  };

  window.anandaEditarCliente = function (k) {
    const c = clientes().find(x => x.k === k);
    if (!c) return;
    abrirModal(`Datos de ${c.nombre}`, `
      <label class="block"><span class="text-zinc-400">Teléfono (con 598, sin espacios)</span>
        <input id="cliTel" type="tel" value="${esc(c.tel)}" placeholder="59899123456" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <label class="block"><span class="text-zinc-400">Nota</span>
        <input id="cliNota" type="text" value="${esc(c.nota)}" placeholder="Ej: prefiere retirar los sábados" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>`, `
      <button type="button" onclick="anandaGuardarCliente('${esc(k)}')" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar</button>`);
  };

  window.anandaGuardarCliente = function (k) {
    state.settings.clientes = state.settings.clientes || {};
    state.settings.clientes[k] = {
      tel: String((el("cliTel") || {}).value || "").replace(/\D/g, ""),
      nota: String((el("cliNota") || {}).value || "").trim()
    };
    persistState();
    window.anandaClientes();
    aviso("Datos del cliente guardados.", "✅");
  };

  /* ======================= impresiones fallidas ======================= */

  window.anandaFalla = function () {
    const bobinas = state.filaments.map(f =>
      `<option value="${esc(f.id)}">${esc(f.brand)} ${esc(f.type)} ${esc(f.color)} (${Math.round(n(f.remainingGrams))}g)</option>`).join("");
    if (!bobinas) return aviso("Primero cargá una bobina.", "⚠️");
    abrirModal("Anotar impresión fallida", `
      <p class="text-zinc-400">Descuenta los gramos de la bobina y los suma como pérdida del mes.</p>
      <label class="block"><span class="text-zinc-400">Bobina</span>
        <select id="falBobina" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5">${bobinas}</select></label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="text-zinc-400">Gramos perdidos</span>
          <input id="falGramos" type="number" min="0" placeholder="Ej: 85" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
        <label class="block"><span class="text-zinc-400">Fecha</span>
          <input id="falFecha" type="date" value="${new Date().toISOString().slice(0, 10)}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      </div>
      <label class="block"><span class="text-zinc-400">Qué pasó</span>
        <input id="falMotivo" type="text" placeholder="Ej: se despegó de la cama" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>`, `
      <button type="button" onclick="anandaGuardarFalla()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Anotar</button>`);
  };

  window.anandaGuardarFalla = function () {
    const fil = state.filaments.find(f => f.id === (el("falBobina") || {}).value);
    const g = n((el("falGramos") || {}).value);
    if (!fil || g <= 0) return aviso("Elegí la bobina y poné los gramos.", "⚠️");
    const costo = g * porGramo(fil);
    fil.remainingGrams = Math.max(0, Math.round((n(fil.remainingGrams) - g) * 10) / 10);
    state.settings.fallas = state.settings.fallas || [];
    state.settings.fallas.unshift({
      fecha: (el("falFecha") || {}).value || new Date().toISOString().slice(0, 10),
      bobina: `${fil.brand} ${fil.type} ${fil.color}`, gramos: g,
      costo: Math.round(costo * 100) / 100, motivo: String((el("falMotivo") || {}).value || "").trim()
    });
    if (state.settings.fallas.length > 300) state.settings.fallas.length = 300;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso(`Falla anotada: -${g}g (${pesos(costo)}).`, "📉");
  };

  /* ======================= enganches ======================= */

  // 1) guardar el costo al crear el artículo desde la calculadora
  const guardarOriginal = window.saveArticleFromCalc;
  if (typeof guardarOriginal === "function") {
    window.saveArticleFromCalc = async function () {
      let extras = 0, filId = "";
      try {
        filId = (el("calcFilament") || {}).value || "";
        const unidades = Math.max(1, parseInt((el("calcDesignUnits") || {}).value) || 1);
        extras = n((el("calcDesignCost") || {}).value) / unidades;
        document.querySelectorAll(".calc-supply-row").forEach(row => {
          const sup = state.supplies.find(s => s.id === row.querySelector(".sup-select").value);
          if (sup) extras += n(sup.unitCost) * n(row.querySelector(".sup-qty").value);
        });
      } catch (e) {}
      const antes = state.articles.length;
      let costo = 0;
      try { costo = n(recalculate().totalCost); } catch (e) {}
      await guardarOriginal.apply(this, arguments);
      if (state.articles.length > antes) {
        const nuevo = state.articles[0];
        nuevo.unitCost = Math.round(costo * 100) / 100;
        nuevo.costExtras = Math.round(extras * 100) / 100;
        nuevo.costFilamentId = filId;
        nuevo.costEstimado = false;
        persistState();
      }
    };
  }

  // 2) costo editable en el modal de editar artículo
  const abrirEdicionOriginal = window.openEditArticleModal;
  if (typeof abrirEdicionOriginal === "function") {
    window.openEditArticleModal = function (artId) {
      abrirEdicionOriginal.apply(this, arguments);
      const art = state.articles.find(a => a.id === artId);
      if (!art) return;
      if (!el("editArtCost")) {
        const ref = el("editArtStock");
        if (ref && ref.parentElement) {
          ref.parentElement.insertAdjacentHTML("afterend", `
            <div>
              <label class="text-zinc-400 text-xs">Costo unitario ($)</label>
              <input id="editArtCost" type="number" min="0" step="0.01" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
              <p id="editArtCostHint" class="text-[11px] text-zinc-500 mt-0.5"></p>
            </div>`);
        }
      }
      const campo = el("editArtCost");
      if (campo) {
        campo.value = Math.round(costoUnit(art) * 100) / 100;
        const hoy = costoHoy(art);
        const pista = el("editArtCostHint");
        if (pista) pista.textContent = art.costEstimado
          ? "Estimado desde las placas: revisalo."
          : (hoy > 0 ? `Con los precios de hoy daría ${pesos(hoy)}.` : "");
      }
    };
  }

  const guardarEdicionOriginal = window.saveEditedArticle;
  if (typeof guardarEdicionOriginal === "function") {
    window.saveEditedArticle = function () {
      const id = (el("editArtId") || {}).value;
      const campo = el("editArtCost");
      const valor = campo ? n(campo.value) : null;
      guardarEdicionOriginal.apply(this, arguments);
      if (valor != null && valor >= 0) {
        const art = state.articles.find(a => a.id === id);
        if (art) { art.unitCost = Math.round(valor * 100) / 100; art.costEstimado = false; persistState(); }
      }
    };
  }

  // 3) pedidos: costo congelado, seña y fecha de entrega
  function camposPedido() {
    if (el("ordSenia")) return;
    const ref = el("ordTotal");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", `
      <div>
        <label class="text-zinc-400 text-xs">Seña cobrada ($)</label>
        <input id="ordSenia" type="number" min="0" placeholder="0" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
      </div>
      <div>
        <label class="text-zinc-400 text-xs">Entregar el</label>
        <input id="ordEntrega" type="date" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
      </div>`);
  }

  const pedidoOriginal = window.createOrder;
  if (typeof pedidoOriginal === "function") {
    window.createOrder = function () {
      const antes = state.orders.length;
      const senia = n((el("ordSenia") || {}).value);
      const entrega = (el("ordEntrega") || {}).value || "";
      pedidoOriginal.apply(this, arguments);
      if (state.orders.length > antes) {
        const o = state.orders[0];
        const art = state.articles.find(a => a.id === o.articleId);
        if (art) o.unitCost = Math.round(costoUnit(art) * 100) / 100;
        if (senia > 0) o.deposit = senia;
        if (entrega) o.dueDate = entrega;
        const s = el("ordSenia"); if (s) s.value = "";
        persistState();
        try { renderOrders(); } catch (e) {}
      }
    };
  }

  const ventaRapidaOriginal = window.quickSellArticle;
  if (typeof ventaRapidaOriginal === "function") {
    window.quickSellArticle = function (artId) {
      const antes = state.orders.length;
      ventaRapidaOriginal.apply(this, arguments);
      if (state.orders.length > antes) {
        const art = state.articles.find(a => a.id === artId);
        if (art) { state.orders[0].unitCost = Math.round(costoUnit(art) * 100) / 100; persistState(); }
      }
    };
  }

  // 4) gasto: distinguir compra de material
  function campoTipoGasto() {
    if (el("expTipo")) return;
    const ref = el("expConcept");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", `
      <div>
        <label class="text-zinc-400 text-xs">Tipo</label>
        <select id="expTipo" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1">
          <option value="operativo">Gasto fijo (luz, alquiler, envíos…)</option>
          <option value="material">Compra de material (pasa al stock)</option>
        </select>
      </div>`);
  }

  const gastoOriginal = window.addExpense;
  if (typeof gastoOriginal === "function") {
    window.addExpense = function () {
      const tipo = (el("expTipo") || {}).value || "operativo";
      const antes = state.expenses.length;
      gastoOriginal.apply(this, arguments);
      if (state.expenses.length > antes) { state.expenses[0].tipo = tipo; persistState(); }
    };
  }

  // 5) balance
  const balanceOriginal = window.renderBalance;
  if (typeof balanceOriginal === "function") {
    window.renderBalance = function () {
      balanceOriginal.apply(this, arguments);
      try { pintarBalance(); } catch (e) { console.warn("balance:", e); }
    };
  }

  // 6) pedidos: mostrar seña, entrega y botón de clientes
  const ordenesOriginal = window.renderOrders;
  if (typeof ordenesOriginal === "function") {
    window.renderOrders = function () {
      ordenesOriginal.apply(this, arguments);
      try {
        camposPedido();
        const cajas = document.querySelectorAll("#ordersListContainer > .card-dark");
        state.orders.forEach((o, i) => {
          const caja = cajas[i];
          if (!caja || caja.querySelector(".ped-extra")) return;
          const falta = Math.max(0, n(o.total) - n(o.deposit));
          const partes = [];
          if (n(o.deposit) > 0) partes.push(`seña ${pesos(o.deposit)} · falta ${pesos(falta)}`);
          if (o.dueDate) partes.push(`entregar el ${esc(o.dueDate)}`);
          if (n(o.unitCost) > 0) partes.push(`margen ${pesos(n(o.total) - costoDeVenta(o))}`);
          if (partes.length) {
            const txt = caja.querySelector("div");
            if (txt) txt.insertAdjacentHTML("beforeend",
              `<p class="ped-extra text-[11px] text-zinc-400 mt-0.5">${partes.join(" · ")}</p>`);
          }
        });
        botonesPedidos();
      } catch (e) { console.warn("pedidos:", e); }
    };
  }

  function botonesPedidos() {
    if (el("anandaBtnClientes")) return;
    const cont = el("ordersListContainer");
    if (!cont || !cont.parentElement) return;
    cont.insertAdjacentHTML("beforebegin", `
      <div class="flex flex-wrap gap-2 mb-2">
        <button type="button" id="anandaBtnClientes" onclick="anandaClientes()" class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Clientes</button>
      </div>`);
  }

  // 7) stock: botón de falla
  const stockOriginal = window.renderStockTab;
  if (typeof stockOriginal === "function") {
    window.renderStockTab = function () {
      stockOriginal.apply(this, arguments);
      try {
        if (!el("anandaBtnFalla")) {
          const grid = el("filamentsGrid");
          if (grid) grid.insertAdjacentHTML("beforebegin", `
            <div class="flex flex-wrap gap-2 mb-2">
              <button type="button" id="anandaBtnFalla" onclick="anandaFalla()" class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Anotar impresión fallida</button>
            </div>`);
        }
      } catch (e) {}
    };
  }

  // 8) catálogo: botón de revisar precios + costo y margen en cada ficha
  const catalogoOriginal = window.renderAdminCatalog;
  if (typeof catalogoOriginal === "function") {
    window.renderAdminCatalog = function () {
      catalogoOriginal.apply(this, arguments);
      try {
        if (!el("anandaBtnPrecios")) {
          const grid = el("adminCatalogGrid");
          if (grid) grid.insertAdjacentHTML("beforebegin", `
            <div class="flex flex-wrap gap-2 mb-2">
              <button type="button" id="anandaBtnPrecios" onclick="anandaRevisarPrecios()" class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Revisar precios</button>
            </div>`);
        }
      } catch (e) {}
    };
  }

  /* ======================= arranque ======================= */

  function arrancar() {
    try {
      if (typeof state === "undefined" || !state || !Array.isArray(state.articles)) return;
      const tocados = completarCostos();
      campoTipoGasto();
      camposPedido();
      if (tocados > 0) {
        persistState();
        aviso(`Calculé el costo de ${tocados} artículo(s) desde sus placas. Revisalos al editarlos.`, "ℹ️");
      }
      try { refreshAllUI(); } catch (e) {}
    } catch (e) { console.warn("taller:", e); }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(arrancar, 900));
  else setTimeout(arrancar, 900);

  window.anandaTaller = { costoUnit, costoHoy, inventario, resumenMes, clientes, completarCostos };
})();
