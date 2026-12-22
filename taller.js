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
    // los pagos de comisión no cuentan como gasto fijo: ya se descuentan solos más abajo
    const operativos = gs.filter(e => e.tipo !== "material" && e.tipo !== "comision")
      .reduce((a, e) => a + n(e.amount), 0);
    const materiales = gs.filter(e => e.tipo === "material").reduce((a, e) => a + n(e.amount), 0);
    const comisionesPagadas = gs.filter(e => e.tipo === "comision").reduce((a, e) => a + n(e.amount), 0);
    const fallas = (state.settings.fallas || []).filter(f => delMes(f.fecha, m));
    const mermaPesos = fallas.reduce((a, f) => a + n(f.costo), 0);
    const comisiones = resumenVendedores(vs).reduce((a, v) => a + v.comision, 0);
    const env = resumenEnvios(vs);
    return {
      ventas, costo, margen: ventas - costo, operativos, materiales,
      comisiones, comisionesPagadas, envios: env,
      neto: ventas - costo - operativos - mermaPesos - comisiones + env.neto, mermaPesos,
      fallas: fallas.length, pedidos: vs.length
    };
  }

  function articulosSinCosto() {
    return state.articles.filter(x => n(x.stock) > 0 && costoUnit(x) <= 0);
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
        ${tarjeta("Comisiones de vendedores", "-" + pesos(r.comisiones), "text-amber-400",
          r.comisiones > 0
            ? (r.comisionesPagadas > 0 ? pesos(r.comisionesPagadas) + " ya pagadas" : "todavía sin pagar")
            : "sin comisiones este mes")}
        ${tarjeta("Merma por fallas", "-" + pesos(r.mermaPesos), "text-rose-400", r.fallas + " impresión(es)")}
        ${tarjeta("Envíos", (r.envios.neto >= 0 ? "" : "-") + pesos(Math.abs(r.envios.neto)),
          r.envios.neto >= 0 ? "text-emerald-400" : "text-rose-400",
          r.envios.cantidad
            ? `${r.envios.cantidad} envío(s): cobraste ${pesos(r.envios.cobrado)}, pagaste ${pesos(r.envios.costo)}`
            : `${r.envios.retiros} retiro(s) en el taller`)}
        ${tarjeta("Ganancia real", pesos(r.neto), r.neto >= 0 ? "text-white" : "text-rose-400", "margen - gastos - comisiones - merma + envíos")}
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
        ${(() => {
          const sc = articulosSinCosto();
          if (!sc.length) return "";
          return `<div class="p-2.5 rounded-xl bg-amber-950/40 border border-amber-800/50 space-y-1.5">
            <p class="text-[11px] text-amber-300">${sc.length} artículo(s) con stock no tienen costo ni placas cargadas, así que su mercadería vale $0 acá: ${esc(sc.slice(0, 4).map(a => a.name).join(", "))}${sc.length > 4 ? "…" : ""}</p>
            <button onclick="anandaCargarCostos()" class="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-600 text-white text-[11px] font-bold">Cargarles el costo ahora</button>
          </div>`;
        })()}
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
      const f = [["Fecha", "Pedido", "Cliente", "Artículo", "Cantidad", "Precio de lista", "Descuento", "Descuento %", "Cobrado", "Costo", "Margen", "Estado", "Vendedor", "Entrega", "Costo del envío", "Envío cobrado", "Nota"]];
      state.orders.forEach(o => {
        const cob = n(o.total), lis = n(o.listTotal) || cob + n(o.discount);
        const des = n(o.discount) || Math.max(0, lis - cob);
        f.push([o.soldDate || o.date, o.id, o.client, o.articleName, o.qty,
          Math.round(lis), Math.round(des), lis > 0 ? Math.round(des * 100 / lis) : 0,
          Math.round(cob), Math.round(costoDeVenta(o)), Math.round(cob - costoDeVenta(o)), o.status,
          o.vendedorId ? nombreVendedor(o.vendedorId) : "",
          modoEntrega(o) === "envio" ? "Envío" : "Retira en el taller",
          Math.round(n(o.envioCosto)), Math.round(n(o.envioCobrado)), o.nota || ""]);
      });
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
      if (o.status !== "Cancelado" && o.status !== "Vendido" && o.status !== "Regalo") c.debe += Math.max(0, n(o.total) - n(o.deposit));
      const f = o.soldDate || o.date || "";
      if (f > c.ultimo) c.ultimo = f;
    });
    return Object.entries(map).map(([k, c]) => ({ ...c, k, tel: (fichas[k] || {}).tel || "", nota: (fichas[k] || {}).nota || "",
        entrega: (fichas[k] || {}).entrega || "", direccion: (fichas[k] || {}).direccion || "" }))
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
      <label class="block"><span class="text-zinc-400">Cómo recibe habitualmente</span>
        <select id="cliEntrega" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5">
          <option value="local" ${entregaHabitual(k) !== "envio" ? "selected" : ""}>Retira en el taller</option>
          <option value="envio" ${entregaHabitual(k) === "envio" ? "selected" : ""}>Se lo envío</option>
        </select></label>
      <label class="block"><span class="text-zinc-400">Dirección de envío</span>
        <input id="cliDir" type="text" value="${esc(c.direccion || "")}" placeholder="Calle, número, apto, barrio" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <label class="block"><span class="text-zinc-400">Nota</span>
        <input id="cliNota" type="text" value="${esc(c.nota)}" placeholder="Ej: prefiere retirar los sábados" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>`, `
      <button type="button" onclick="anandaGuardarCliente('${esc(k)}')" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar</button>`);
  };

  window.anandaGuardarCliente = function (k) {
    state.settings.clientes = state.settings.clientes || {};
    state.settings.clientes[k] = {
      tel: String((el("cliTel") || {}).value || "").replace(/\D/g, ""),
      nota: String((el("cliNota") || {}).value || "").trim(),
      entrega: (el("cliEntrega") || {}).value === "envio" ? "envio" : "local",
      direccion: String((el("cliDir") || {}).value || "").trim()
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
      window.__editArtId = artId;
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
      campoMaterial();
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
      const mat = el("editArtMaterial");
      if (mat) {
        const art = state.articles.find(a => a.id === id);
        if (art) { art.material = mat.value.trim() || undefined; persistState(); }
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
        aplicarEntrega(o, leerEntrega("ordEntrega"));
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
          <option value="comision">Pago de comisión a un vendedor</option>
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
        parametrosEnStock();
        cajaParamsFormulario();
        botonPaleta();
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
        botonQRTienda();
        botonCatalogoCompleto();
        botonesCompartir();
      } catch (e) {}
    };
  }

  /* ======================= ventas, descuentos y stock público ======================= */

  const pct = v => Math.min(100, Math.max(0, n(v)));

  function totalConDesc(art, qty, descPct) {
    const lista = getUnitTierPrice(art, qty) * qty;
    const desc = Math.round(lista * pct(descPct)) / 100;
    return { lista, desc, cobrado: Math.round(lista - desc) };
  }

  // --- A) campo de descuento en el formulario de pedido ---
  function campoDescuento() {
    if (el("ordDesc")) return;
    const ref = el("ordTotal");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("beforebegin", `
      <div>
        <label class="text-zinc-400 text-xs">Descuento %</label>
        <input id="ordDesc" type="number" min="0" max="100" value="0" oninput="updateOrderPricePreview()"
          class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
        <p id="ordDescAviso" class="text-[10px] text-zinc-500 mt-1"></p>
      </div>`);
  }

  const previoOriginal = window.updateOrderPricePreview;
  if (typeof previoOriginal === "function") {
    window.updateOrderPricePreview = function () {
      previoOriginal.apply(this, arguments);
      try {
        const art = state.articles.find(a => a.id === (el("ordArticle") || {}).value);
        const avi = el("ordDescAviso");
        if (!art) { if (avi) avi.textContent = ""; return; }
        const qty = Math.max(1, parseInt((el("ordQty") || {}).value) || 1);
        const d = totalConDesc(art, qty, (el("ordDesc") || {}).value);
        if (el("ordTotal")) el("ordTotal").value = d.cobrado;
        if (avi) avi.innerHTML = d.desc > 0
          ? `Lista ${pesos(d.lista)} − ${pesos(d.desc)} de descuento`
          : `Precio de lista ${pesos(d.lista)}`;
      } catch (e) {}
    };
  }

  // --- B) venta rápida con descuento ---
  function abrirVentaRapida(artId) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return;
    abrirModal(`Vender: ${esc(art.name)}`, `
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="text-zinc-400 text-xs">Cantidad</label>
          <input id="vrQty" type="number" min="1" value="1" oninput="anandaVRPreview()"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
          <p class="text-[10px] text-zinc-500 mt-1">En stock: ${n(art.stock)} unid.</p>
        </div>
        <div>
          <label class="text-zinc-400 text-xs">Descuento %</label>
          <input id="vrDesc" type="number" min="0" max="100" value="0" oninput="anandaVRPreview()"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
        <div class="col-span-2">${selectVendedor("vrVendedor")}</div>
        ${selectEntrega("vrEnvio", "local")}
        <div class="col-span-2">
          <label class="text-zinc-400 text-xs">Cliente</label>
          <input id="vrCliente" list="anandaClientesLista" placeholder="Venta Taller"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
          <datalist id="anandaClientesLista">
            ${clientes().map(c => `<option value="${esc(c.nombre)}"></option>`).join("")}
          </datalist>
        </div>
        <div class="col-span-2">
          <label class="text-zinc-400 text-xs">Nota (opcional)</label>
          <input id="vrNota" placeholder="Ej: entregado en mano, pagó por transferencia"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
      </div>
      <div id="vrResumen" class="mt-3 text-xs text-zinc-300 bg-zinc-900/60 rounded-xl p-3"></div>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaConfirmarVenta('${esc(artId)}')" class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Registrar venta</button>`);
    anandaVRPreview();
  }

  window.anandaVRPreview = function () {
    const box = el("vrResumen");
    const a = state.articles.find(x => x.id === (window.__vrArt || ""));
    if (!box || !a) return;
    const qty = Math.max(1, parseInt((el("vrQty") || {}).value) || 1);
    const d = totalConDesc(a, qty, (el("vrDesc") || {}).value);
    const costo = costoUnit(a) * qty;
    const margen = d.cobrado - costo;
    box.innerHTML = `
      <div class="flex justify-between"><span>Precio de lista</span><strong>${pesos(d.lista)}</strong></div>
      <div class="flex justify-between text-amber-300"><span>Descuento</span><strong>− ${pesos(d.desc)}</strong></div>
      <div class="flex justify-between text-emerald-400 text-sm"><span>Cobrás</span><strong>${pesos(d.cobrado)}</strong></div>
      <div class="flex justify-between text-zinc-400 mt-1 pt-1 border-t border-zinc-800"><span>Te cuesta producirlo</span><span>${pesos(costo)}</span></div>
      <div class="flex justify-between ${margen >= 0 ? "text-emerald-300" : "text-rose-400"}"><span>Te queda</span><strong>${pesos(margen)}</strong></div>
      ${qty > n(a.stock) ? `<p class="text-[11px] text-amber-400 mt-2">Ojo: tenés ${n(a.stock)} en stock. Queda en 0 y figura "sin stock momentáneamente".</p>` : ""}`;
  };

  window.anandaConfirmarVenta = function (artId) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return;
    const qty = Math.max(1, parseInt((el("vrQty") || {}).value) || 1);
    const d = totalConDesc(art, qty, (el("vrDesc") || {}).value);
    const cliente = ((el("vrCliente") || {}).value || "").trim() || "Venta Taller";
    const nota = ((el("vrNota") || {}).value || "").trim();
    const hoy = localDateStr();
    art.stock = Math.max(0, n(art.stock) - qty);
    state.orders.unshift({
      id: uid("PED"), date: hoy, soldDate: hoy, client: cliente,
      articleId: art.id, articleName: art.name, qty,
      total: d.cobrado, listTotal: d.lista, discount: d.desc, discountPct: pct((el("vrDesc") || {}).value),
      unitCost: Math.round(costoUnit(art) * 100) / 100,
      nota, status: "Vendido",
      vendedorId: ((el("vrVendedor") || {}).value || "") || undefined
    });
    aplicarEntrega(state.orders[0], leerEntrega("vrEnvio"));
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    pintarVentas();
    aviso(`Venta de ${qty}x ${art.name} por ${pesos(d.cobrado)}${d.desc > 0 ? " (con descuento)" : ""}.`, "💰");
  };

  window.quickSellArticle = function (artId) {
    window.__vrArt = artId;
    abrirVentaRapida(artId);
  };

  // el formulario largo también guarda lista y descuento
  const pedidoConDesc = window.createOrder;
  if (typeof pedidoConDesc === "function") {
    window.createOrder = function () {
      const art = state.articles.find(a => a.id === (el("ordArticle") || {}).value);
      const qty = Math.max(1, parseInt((el("ordQty") || {}).value) || 1);
      const dp = pct((el("ordDesc") || {}).value);
      const antes = state.orders.length;
      pedidoConDesc.apply(this, arguments);
      if (state.orders.length > antes && art) {
        const o = state.orders[0];
        const d = totalConDesc(art, qty, dp);
        o.listTotal = d.lista;
        o.discountPct = dp;
        o.discount = Math.max(0, d.lista - n(o.total));
        const vend = (el("ordVendedor") || {}).value || "";
        if (vend) o.vendedorId = vend;
        const c = el("ordDesc"); if (c) c.value = 0;
        persistState();
        pintarVentas();
      }
    };
  }

  // --- C) pestaña Ventas ---
  function crearPestanaVentas() {
    if (el("tab-ventas")) return;
    const refTab = el("tab-orders");
    if (refTab) refTab.insertAdjacentHTML("afterend", `
      <button onclick="setAdminTab('ventas')" id="tab-ventas"
        class="admin-tab px-3.5 py-2 rounded-lg flex items-center gap-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800/60">
        <i data-lucide="receipt" class="w-3.5 h-3.5"></i> Ventas &amp; Descuentos
      </button>`);
    const refPanel = el("panel-orders");
    if (refPanel) refPanel.insertAdjacentHTML("afterend", `
      <div id="panel-ventas" class="admin-panel hidden space-y-5"></div>`);
    try { safeIcons(); } catch (e) {}
  }

  const tabOriginal = window.setAdminTab;
  if (typeof tabOriginal === "function") {
    window.setAdminTab = function (id) {
      if (id === "ventas") crearPestanaVentas();
      if (id === "inicio") crearPestanaInicio();
      tabOriginal.apply(this, arguments);
      window.__anandaTab = id;
      try { marcarNav(); } catch (e) {}
      if (id === "ventas") pintarVentas();
      if (id === "workshop") { try { cajaRespaldo(); } catch (e) {} }
      if (id === "inicio") { try { pintarInicio(); } catch (e) {} }
      if (id === "orders") { try { cajaPresus(); } catch (e) {} }
    };
  }

  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
  const nombreMes = m => { const p = String(m).split("-"); return `${MESES[(+p[1] || 1) - 1]} ${p[0]}`; };

  let ventasMes = "";
  let ventasCliente = "";
  window.anandaVentasMes = v => { ventasMes = v; pintarVentas(); };
  window.anandaVentasCliente = v => { ventasCliente = v; pintarVentas(); };

  function listaVentas() {
    return state.orders.filter(o => o.status !== "Cancelado");
  }

  function pintarVentas() {
    const caja = el("panel-ventas");
    if (!caja) return;
    const todas = listaVentas();
    const meses = [...new Set(todas.map(o => String(o.soldDate || o.date || "").slice(0, 7)).filter(Boolean))].sort().reverse();
    if (!ventasMes || (meses.length && !meses.includes(ventasMes) && ventasMes !== "todos")) ventasMes = meses[0] || "todos";

    let filas = todas.filter(o => ventasMes === "todos" || String(o.soldDate || o.date || "").startsWith(ventasMes));
    const nombres = [...new Set(filas.map(o => o.client || "Cliente"))].sort((a, b) => a.localeCompare(b, "es"));
    if (ventasCliente && !nombres.includes(ventasCliente)) ventasCliente = "";
    if (ventasCliente) filas = filas.filter(o => (o.client || "Cliente") === ventasCliente);
    filas = filas.slice().sort((a, b) => String(b.soldDate || b.date).localeCompare(String(a.soldDate || a.date)));

    let tCobrado = 0, tDesc = 0, tCosto = 0, tUnid = 0;
    const cuerpo = filas.map(o => {
      const cobrado = n(o.total);
      const lista = n(o.listTotal) || cobrado + n(o.discount);
      const desc = n(o.discount) || Math.max(0, lista - cobrado);
      const costo = n(o.unitCost) * n(o.qty);
      const margen = cobrado - costo;
      tCobrado += cobrado; tDesc += desc; tCosto += costo; tUnid += n(o.qty);
      const dp = n(o.discountPct) || (lista > 0 ? Math.round(desc * 100 / lista) : 0);
      return `
        <tr class="border-b border-zinc-800/70">
          <td class="py-2 pr-2 text-zinc-400 whitespace-nowrap">${esc(o.soldDate || o.date)}</td>
          <td class="py-2 pr-2">
            ${o.ventaNum ? `<span class="inline-block px-1.5 py-0.5 rounded bg-purple-950/70 text-purple-300 text-[10px] font-bold mr-1" title="Parte de una venta con varios artículos">#${n(o.ventaNum)}</span>` : ""}
            <span class="text-white font-semibold">${esc(o.articleName)}</span>
            ${o.color ? `<span class="text-zinc-400"> · ${esc(o.color)}</span>` : ""}
            <span class="text-zinc-500"> ×${n(o.qty)}</span>
            ${o.nota ? `<div class="text-[10px] text-zinc-500">${esc(o.nota)}</div>` : ""}
          </td>
          <td class="py-2 pr-2 text-zinc-200">${esc(o.client || "Cliente")}</td>
          <td class="py-2 pr-2 text-zinc-400">${o.vendedorId ? esc(nombreVendedor(o.vendedorId)) : '<span class="text-zinc-600">&mdash;</span>'}</td>
          <td class="py-2 pr-2">${chipEntrega(o)}</td>
          <td class="py-2 pr-2 text-right text-zinc-400 whitespace-nowrap">${pesos(lista)}</td>
          <td class="py-2 pr-2 text-right whitespace-nowrap">${desc > 0
            ? `<span class="text-amber-300 font-semibold">− ${pesos(desc)}</span> <span class="text-[10px] text-amber-500/80">${dp}%</span>`
            : `<span class="text-zinc-600">—</span>`}</td>
          <td class="py-2 pr-2 text-right text-emerald-400 font-bold whitespace-nowrap">${pesos(cobrado)}</td>
          <td class="py-2 pr-2 text-right ${margen >= 0 ? "text-emerald-300" : "text-rose-400"} whitespace-nowrap">${pesos(margen)}</td>
          <td class="py-2 text-right">
            <span class="px-2 py-0.5 rounded-lg text-[10px] ${o.status === "Vendido" ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}">${esc(o.status)}</span>
          </td>
        </tr>`;
    }).join("");

    caja.innerHTML = `
      <div class="card-dark rounded-2xl p-5 space-y-4">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 class="text-base font-bold text-white flex items-center gap-2">
              <i data-lucide="receipt" class="w-4 h-4 text-emerald-400"></i> Qué se vendió, a quién y con cuánto descuento
            </h2>
            <p class="text-xs text-zinc-400 mt-1">Cada venta descuenta del stock publicado. Si un artículo llega a 0, en la tienda figura "Sin stock momentáneamente".</p>
            <div class="flex flex-wrap gap-2 mt-2">
              <button type="button" id="anandaBtnVentaMulti" onclick="anandaVentaMulti()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">+ Venta con varios artículos</button>
              <button type="button" id="anandaBtnFeria" onclick="anandaFeria()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">Modo feria</button>
            </div>
          </div>
          <div class="flex flex-wrap items-end gap-2">
            <div>
              <label class="block text-[11px] text-zinc-400 mb-1">Mes</label>
              <select onchange="anandaVentasMes(this.value)" class="input-dark px-2.5 py-2 rounded-xl text-xs">
                ${meses.map(m => `<option value="${m}" ${m === ventasMes ? "selected" : ""}>${nombreMes(m)}</option>`).join("")}
                <option value="todos" ${ventasMes === "todos" ? "selected" : ""}>Todo el historial</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] text-zinc-400 mb-1">Cliente</label>
              <select onchange="anandaVentasCliente(this.value)" class="input-dark px-2.5 py-2 rounded-xl text-xs">
                <option value="">Todos</option>
                ${nombres.map(c => `<option value="${esc(c)}" ${c === ventasCliente ? "selected" : ""}>${esc(c)}</option>`).join("")}
              </select>
            </div>
            <button onclick="anandaExportar('ventas')" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-semibold">Bajar CSV</button>
          </div>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          ${tarjeta("Cobrado", pesos(tCobrado), "text-emerald-400", `${filas.length} venta(s) · ${tUnid} unidad(es)`)}
          ${tarjeta("Descuentos dados", pesos(tDesc), "text-amber-400", tCobrado + tDesc > 0 ? `${Math.round(tDesc * 100 / (tCobrado + tDesc))}% sobre lista` : "sin descuentos")}
          ${tarjeta("Costo de producción", pesos(tCosto), "text-zinc-200", "material + luz + máquina")}
          ${tarjeta("Te quedó", pesos(tCobrado - tCosto), tCobrado - tCosto >= 0 ? "text-emerald-400" : "text-rose-400", "antes de gastos fijos")}
        </div>

        ${filas.length === 0
          ? `<p class="text-xs text-zinc-500 text-center py-8">Todavía no hay ventas en este filtro.</p>`
          : `<div class="overflow-x-auto">
              <table class="w-full text-xs">
                <thead>
                  <tr class="text-zinc-500 border-b border-zinc-800">
                    <th class="text-left font-semibold pb-2 pr-2">Fecha</th>
                    <th class="text-left font-semibold pb-2 pr-2">Artículo</th>
                    <th class="text-left font-semibold pb-2 pr-2">Cliente</th>
                    <th class="text-left font-semibold pb-2 pr-2">Vendedor</th>
                    <th class="text-left font-semibold pb-2 pr-2">Entrega</th>
                    <th class="text-right font-semibold pb-2 pr-2">Lista</th>
                    <th class="text-right font-semibold pb-2 pr-2">Descuento</th>
                    <th class="text-right font-semibold pb-2 pr-2">Cobrado</th>
                    <th class="text-right font-semibold pb-2 pr-2">Te queda</th>
                    <th class="text-right font-semibold pb-2">Estado</th>
                  </tr>
                </thead>
                <tbody>${cuerpo}</tbody>
              </table>
            </div>`}
      </div>
      ${panelVendedoresHTML(filas)}`;
    try { safeIcons(); } catch (e) {}
  }

  // --- D) stock a la vista del cliente en la tienda publicada ---
  /* lo que hay para vender: el stock del artículo o, si los colores suman
     más (cargaste unidades por color y no igualaste el total), esa suma.
     Así nunca dice "sin stock" cuando hay piezas hechas en algún color. */
  function stockCliente(art) {
    const cols = (Array.isArray(art && art.colores) ? art.colores : []).filter(c => c && c.color);
    const suma = cols.reduce((t, c) => t + n(c.stock), 0);
    return Math.max(n(art && art.stock), suma);
  }
  window.anandaStockCliente = stockCliente;

  /* el stock en los textos que se comparten, igual que en la tienda */
  function stockTexto(art) {
    const s = stockCliente(art);
    if (s <= 0) return "";
    const base = s === 1 ? "¡Última unidad!" : s <= 3 ? `¡Últimas ${s} unidades!` : `${s} disponibles`;
    return base + " · Consultar stock";
  }

  function etiquetaStock(art) {
    const s = stockCliente(art);
    if (s <= 0) return `<span class="px-2 py-1 rounded-lg text-[11px] font-bold bg-amber-950/50 text-amber-300 border border-amber-700/50">Sin stock momentáneamente</span>`;
    if (s <= 3) return `<span class="px-2 py-1 rounded-lg text-[11px] font-bold bg-orange-950/50 text-orange-300 border border-orange-700/40">${s === 1 ? "¡Última unidad!" : `¡Últimas ${s} unidades!`}</span>`;
    return `<span class="px-2 py-1 rounded-lg text-[11px] font-bold bg-emerald-950/50 text-emerald-300 border border-emerald-700/40">${s} disponibles</span>`;
  }

  const tiendaOriginal = window.renderPublicStore;
  if (typeof tiendaOriginal === "function") {
    window.renderPublicStore = function () {
      tiendaOriginal.apply(this, arguments);
      try {
        if (typeof publicSection !== "undefined" && publicSection !== "stock") return;
        const grid = el("publicGrid");
        if (!grid) return;
        grid.querySelectorAll(":scope > div").forEach(card => {
          if (card.dataset.anandaStock) return;
          const ref = card.querySelector("[data-a]");
          if (!ref) return;
          const art = state.articles.find(a => a.id === ref.dataset.a);
          if (!art || art.priceMode === "quote") return;
          card.dataset.anandaStock = "1";
          const fila = card.querySelector(".flex.items-center.justify-between");
          if (fila) fila.insertAdjacentHTML("beforebegin",
            `<div class="flex justify-end">${etiquetaStock(art)}</div>`);
          if (stockCliente(art) <= 0) {
            const boton = card.querySelector('[onclick^="addToCart"]');
            if (boton && boton.parentElement) {
              boton.parentElement.outerHTML = `
                <button data-a="${esc(art.id)}" onclick="openQuoteModal(this.dataset.a)"
                  class="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center justify-center gap-1.5">
                  <i data-lucide="message-circle" class="w-4 h-4"></i> Encargar por WhatsApp
                </button>`;
            }
          }
        });
        try { safeIcons(); } catch (e) {}
      } catch (e) { console.warn("taller tienda:", e); }
    };
  }

  const carritoOriginal = window.addToCart;
  if (typeof carritoOriginal === "function") {
    window.addToCart = function (artId) {
      const art = state.articles.find(a => a.id === artId);
      if (art && art.priceMode !== "quote") {
        const pedido = Math.max(1, parseInt((el(`pubQty-${artId}`) || {}).value || 1));
        const hay = stockCliente(art);
        if (hay <= 0) { aviso("Ese artículo está sin stock momentáneamente. Encargalo por WhatsApp.", "⚠️"); return; }
        if (pedido > hay) {
          const campo = el(`pubQty-${artId}`);
          if (campo) campo.value = hay;
          aviso(`Solo quedan ${hay} unidad(es) de ${art.name}. Ajusté la cantidad.`, "ℹ️");
        }
      }
      return carritoOriginal.apply(this, arguments);
    };
  }

  /* ======================= vendedores y comisiones ======================= */

  const VEND_N = 5;

  function vendedores() {
    if (!state.settings) state.settings = {};
    let v = state.settings.vendedores;
    if (!Array.isArray(v)) v = [];
    for (let i = v.length; i < VEND_N; i++) v.push({ id: "V" + (i + 1), nombre: "Vendedor " + (i + 1), comisionPct: 0 });
    v = v.slice(0, VEND_N).map((x, i) => ({
      id: x.id || "V" + (i + 1),
      nombre: String(x.nombre || "Vendedor " + (i + 1)),
      comisionPct: Math.min(100, Math.max(0, n(x.comisionPct)))
    }));
    state.settings.vendedores = v;
    return v;
  }

  function nombreVendedor(id) {
    const v = vendedores().find(x => x.id === id);
    return v ? v.nombre : "";
  }

  function selectVendedor(idCampo, elegido) {
    return `
      <label class="text-zinc-400 text-xs">Vendedor</label>
      <select id="${idCampo}" class="input-dark w-full px-3 py-2 rounded-xl mt-1">
        <option value="">Sin asignar</option>
        ${vendedores().map(v => `<option value="${esc(v.id)}" ${v.id === elegido ? "selected" : ""}>${esc(v.nombre)}${v.comisionPct > 0 ? ` (${v.comisionPct}%)` : ""}</option>`).join("")}
      </select>`;
  }

  function campoVendedorPedido() {
    if (el("ordVendedor")) return;
    const ref = el("ordStatus");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", `<div>${selectVendedor("ordVendedor")}</div>`);
  }

  // resumen de cada vendedor sobre un conjunto de ventas
  function resumenVendedores(filas) {
    return vendedores().map(v => {
      const mias = filas.filter(o => o.vendedorId === v.id);
      const monto = mias.reduce((a, o) => a + n(o.total), 0);
      const unidades = mias.reduce((a, o) => a + n(o.qty), 0);
      const costo = mias.reduce((a, o) => a + n(o.unitCost) * n(o.qty), 0);
      return {
        ...v, ventas: mias.length, unidades, monto, costo,
        comision: Math.round(monto * v.comisionPct) / 100
      };
    });
  }

  window.anandaGuardarVendedores = function () {
    const v = vendedores();
    v.forEach((x, i) => {
      const cn = el("vendNom" + i), cp = el("vendPct" + i);
      if (cn && cn.value.trim()) x.nombre = cn.value.trim().slice(0, 40);
      if (cp) x.comisionPct = Math.min(100, Math.max(0, n(cp.value)));
    });
    state.settings.vendedores = v;
    persistState();
    try { refreshAllUI(); } catch (e) {}
    pintarVentas();
    aviso("Vendedores y comisiones guardados.", "✅");
  };

  window.anandaAsignarVendedor = function (pedidoId, vid) {
    const o = state.orders.find(x => x.id === pedidoId);
    if (!o) return;
    o.vendedorId = vid || undefined;
    persistState();
    pintarVentas();
  };

  // estos no tienen placas ni costo guardado, así que no hay de dónde sacarlo:
  // lo único honesto es abrirlos para que les pongas el costo a mano
  window.anandaCargarCostos = function () {
    const sc = articulosSinCosto();
    if (!sc.length) return aviso("Ya están todos valorizados.", "✅");
    const a = sc[0];
    try { setAdminTab("catalog"); } catch (e) {}
    setTimeout(() => {
      try { openEditArticleModal(a.id); } catch (e) {}
      aviso(sc.length > 1
        ? `Te abrí ${a.name}. Poné su costo unitario y guardá; quedan ${sc.length - 1} más.`
        : `Te abrí ${a.name}. Poné su costo unitario y guardá.`, "✏️");
    }, 250);
  };

  window.anandaPagarComisiones = function (mes) {
    const vs = ventasDelMes(mes);
    const r = resumenVendedores(vs).filter(v => v.comision > 0);
    if (!r.length) return aviso("No hay comisiones para pagar en ese mes.", "ℹ️");
    const yaPagado = state.expenses.filter(e => e.tipo === "comision" && delMes(e.date, mes))
      .reduce((a, e) => a + n(e.amount), 0);
    const total = r.reduce((a, v) => a + v.comision, 0);
    if (yaPagado >= total - 0.5)
      return aviso("Las comisiones de ese mes ya están registradas como pagadas.", "✅");
    const hoy = localDateStr();
    r.forEach(v => {
      state.expenses.unshift({
        id: uid("GAS"), date: hoy, concept: "Comisión " + v.nombre + " (" + mes + ")",
        amount: Math.round(v.comision * 100) / 100, tipo: "comision"
      });
    });
    persistState();
    try { refreshAllUI(); } catch (e) {}
    aviso("Registré " + pesos(total) + " en comisiones. No se descuenta dos veces.", "💸");
  };

  function panelVendedoresHTML(filas) {
    const r = resumenVendedores(filas);
    const totalCom = r.reduce((a, x) => a + x.comision, 0);
    const totalMonto = r.reduce((a, x) => a + x.monto, 0);
    const sinAsignar = filas.filter(o => !o.vendedorId);
    const montoSin = sinAsignar.reduce((a, o) => a + n(o.total), 0);
    return `
      <div class="card-dark rounded-2xl p-5 space-y-4">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 class="text-base font-bold text-white flex items-center gap-2">
              <i data-lucide="users" class="w-4 h-4 text-purple-400"></i> Vendido por vendedor
            </h2>
            <p class="text-xs text-zinc-400 mt-1">Cambiá los nombres y el porcentaje que le pagás a cada uno. La comisión se calcula sobre lo cobrado en el período filtrado y ya se descuenta sola de la ganancia real del balance.</p>
          </div>
          <div class="flex gap-2">
            ${totalCom > 0 && ventasMes !== "todos"
              ? `<button onclick="anandaPagarComisiones('${esc(ventasMes)}')" class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold">Registrar pago de comisiones</button>`
              : ""}
            <button onclick="anandaGuardarVendedores()" class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar vendedores</button>
          </div>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead>
              <tr class="text-zinc-500 border-b border-zinc-800">
                <th class="text-left font-semibold pb-2 pr-2">Nombre</th>
                <th class="text-right font-semibold pb-2 pr-2">Ventas</th>
                <th class="text-right font-semibold pb-2 pr-2">Unidades</th>
                <th class="text-right font-semibold pb-2 pr-2">Vendió</th>
                <th class="text-right font-semibold pb-2 pr-2">% que le pagás</th>
                <th class="text-right font-semibold pb-2">A pagarle</th>
              </tr>
            </thead>
            <tbody>
              ${r.map((v, i) => `
                <tr class="border-b border-zinc-800/70">
                  <td class="py-2 pr-2">
                    <input id="vendNom${i}" value="${esc(v.nombre)}" maxlength="40"
                      class="input-dark w-36 px-2 py-1.5 rounded-lg text-xs" />
                  </td>
                  <td class="py-2 pr-2 text-right text-zinc-300">${v.ventas}</td>
                  <td class="py-2 pr-2 text-right text-zinc-300">${v.unidades}</td>
                  <td class="py-2 pr-2 text-right text-emerald-400 font-bold whitespace-nowrap">${pesos(v.monto)}</td>
                  <td class="py-2 pr-2 text-right">
                    <input id="vendPct${i}" type="number" min="0" max="100" step="0.5" value="${v.comisionPct}"
                      class="input-dark w-20 px-2 py-1.5 rounded-lg text-xs text-right" />
                  </td>
                  <td class="py-2 text-right ${v.comision > 0 ? "text-amber-300" : "text-zinc-600"} font-bold whitespace-nowrap">${pesos(v.comision)}</td>
                </tr>`).join("")}
            </tbody>
            <tfoot>
              <tr class="text-white">
                <td class="pt-3 font-bold">Total</td>
                <td></td><td></td>
                <td class="pt-3 text-right font-extrabold text-emerald-400 whitespace-nowrap">${pesos(totalMonto)}</td>
                <td></td>
                <td class="pt-3 text-right font-extrabold text-amber-300 whitespace-nowrap">${pesos(totalCom)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        ${sinAsignar.length > 0 ? `
          <div class="bg-zinc-900/60 rounded-xl p-3 space-y-2">
            <p class="text-[11px] text-amber-300">${sinAsignar.length} venta(s) por ${pesos(montoSin)} sin vendedor asignado. Asignalas acá:</p>
            <div class="space-y-1.5 max-h-56 overflow-y-auto">
              ${sinAsignar.slice(0, 40).map(o => `
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] text-zinc-300 flex-1 truncate">${esc(o.soldDate || o.date)} · ${esc(o.articleName)} · ${esc(o.client || "Cliente")} · ${pesos(n(o.total))}</span>
                  <select data-o="${esc(o.id)}" onchange="anandaAsignarVendedor(this.dataset.o, this.value)"
                    class="input-dark px-2 py-1 rounded-lg text-[11px]">
                    <option value="">Asignar a…</option>
                    ${vendedores().map(v => `<option value="${esc(v.id)}">${esc(v.nombre)}</option>`).join("")}
                  </select>
                </div>`).join("")}
            </div>
          </div>` : ""}
      </div>`;
  }

  /* ======================= compartir artículos ======================= */

  const IG_USER = "creaciones_ananda.uy";

  function enlaceArticulo(art) {
    try {
      return location.origin + location.pathname + "?art=" + encodeURIComponent(String(art.code || art.id));
    } catch (e) { return ""; }
  }

  function coloresDisponibles() {
    try {
      const vistos = new Set();
      return (availableColors() || []).filter(f => {
        const k = sinAc(f.color);
        if (!k || vistos.has(k)) return false;
        vistos.add(k);
        return true;
      });
    } catch (e) { return []; }
  }

  function textoArticulo(art, conPrecio) {
    const cols = coloresDisponibles().map(f => f.color);
    const stock = stockCliente(art);
    const L = [];
    L.push(`🖨️ *${art.name}* — Creaciones Ananda`);
    if (art.descripcion) { L.push(""); L.push(String(art.descripcion).trim()); L.push(""); }
    if (art.category) L.push(`Categoría: ${art.category}`);
    if (art.dimensions) L.push(`Medidas: ${art.dimensions}`);
    const mat = materialDe(art);
    if (mat) L.push(`Material: ${mat}`);
    L.push(conPrecio && art.priceMode !== "quote"
      ? `Precio: $${Math.round(n(art.retailPrice))} UYU`
      : `Precio: te paso presupuesto sin compromiso`);
    L.push(stock > 0
      ? "📦 " + stockTexto(art)
      : `Sin stock momentáneamente — lo imprimo a pedido`);
    const colsArt = textoColores(art);
    if (colsArt) L.push(`Colores: ${colsArt}`);
    else if (cols.length) L.push(`Colores disponibles: ${cols.slice(0, 12).join(", ")}`);
    L.push("");
    L.push(`Mirá la ficha y pedilo acá: ${enlaceArticulo(art)}`);
    L.push(`Instagram: instagram.com/${IG_USER}`);
    return L.join("\n");
  }

  function textoPlano(t) { return String(t).replace(/\*/g, ""); }

  window.anandaCompartir = function (artId) {
    window.__compArt = artId;
    window.__compPrecio = true;
    dibujarCompartir();
  };

  window.anandaCompPrecio = function (v) {
    window.__compPrecio = !!v;
    dibujarCompartir();
  };

  function dibujarCompartir() {
    const art = state.articles.find(a => a.id === window.__compArt);
    if (!art) return;
    const conPrecio = window.__compPrecio;
    const txt = textoArticulo(art, conPrecio);
    prepararFotoComp(art);
    try { prepararFotosIG(art); } catch (e) {}
    abrirModal(`Compartir: ${art.name}`, `
      <div class="flex gap-2">
        <button onclick="anandaCompPrecio(true)" class="flex-1 py-2 rounded-xl text-xs font-bold ${conPrecio ? "ananda-gradient text-white" : "bg-zinc-800 text-zinc-300"}">Con precio</button>
        <button onclick="anandaCompPrecio(false)" class="flex-1 py-2 rounded-xl text-xs font-bold ${conPrecio ? "bg-zinc-800 text-zinc-300" : "ananda-gradient text-white"}">Pedir presupuesto</button>
      </div>
      <textarea id="compTexto" rows="9" class="input-dark w-full px-3 py-2 rounded-xl mt-1 text-[11px] leading-relaxed">${esc(txt)}</textarea>
      <p class="text-[10px] text-zinc-500">Podés corregir el texto antes de mandarlo.</p>
      <div class="grid grid-cols-1 gap-2 pt-1">
        <button onclick="anandaCompWhatsFotos('cliente')" class="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">💬 WhatsApp a un cliente</button>
        <button onclick="anandaCompWhatsFotos('estado')" class="w-full py-3 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white text-sm font-bold">🟢 Mi estado de WhatsApp</button>
        <button onclick="anandaCompInstagram()" class="w-full py-3 rounded-xl text-white text-sm font-bold" style="background:linear-gradient(90deg,#f58529,#dd2a7b,#8134af)">📸 Postear en Instagram @${esc(IG_USER)}</button>
      </div>
      <p class="text-[10px] text-zinc-500">WhatsApp: van todas las fotos con la descripción completa (el texto también queda copiado, por si hay que pegarlo). Para el estado elegís WhatsApp → Mi estado. Instagram: van las fotos y el texto queda copiado; elegís Publicación, en el pie mantenés apretado y Pegar, y en el mismo paso agregás colaboradores (${IG_COLABS.map(u => "@" + esc(u)).join(", ")}) y la ubicación (${esc(IG_UBICACION)}). Fijate que arriba diga @${esc(IG_USER)}.</p>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  }

  const leerTexto = () => ((el("compTexto") || {}).value || "");

  /* foto principal del artículo como archivo, para mandarla junto al texto.
     Se prepara al abrir la ventana: el celular solo deja compartir archivos
     enseguida después del toque, no da tiempo a bajarla en ese momento. */
  function idDeFoto(u) {
    const m = String(u || "").match(/\/d\/([\w\-]+)/) || String(u || "").match(/[?&]id=([\w\-]+)/);
    return m ? m[1] : "";
  }

  async function blobDeUrl(url) {
    try {
      const r = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!r.ok) return null;
      const b = await r.blob();
      return b && b.size > 500 && /^image\//.test(b.type) ? b : null;
    } catch (e) { return null; }
  }

  async function blobPorCanvas(url) {
    const img = await cargarFoto(url);
    if (!img || !img.naturalWidth) return null;
    try {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      return await new Promise(r => c.toBlob(r, "image/jpeg", 0.9));
    } catch (e) { return null; }
  }

  async function fotoPrincipalArchivo(art) {
    const u = String(art.mediaUrl || "");
    if (!u) return null;
    const urls = [];
    if (/^data:image\//i.test(u)) urls.push(u);
    else {
      const id = idDeFoto(u);
      if (id) urls.push("https://lh3.googleusercontent.com/d/" + id + "=w1200", "https://drive.google.com/thumbnail?id=" + id + "&sz=w1200");
      if (/^https:/i.test(u)) urls.push(u);
    }
    let blob = null;
    for (const x of urls) { blob = await blobDeUrl(x); if (blob) break; }
    for (const x of urls) { if (blob) break; blob = await blobPorCanvas(x); }
    if (!blob) return null;
    const ext = /png/.test(blob.type) ? "png" : /webp/.test(blob.type) ? "webp" : "jpg";
    const nombre = `${String(art.code || art.name || "foto").replace(/[^A-Za-z0-9_-]/g, "_")}.${ext}`;
    try { return new File([blob], nombre, { type: blob.type || "image/jpeg" }); } catch (e) { return null; }
  }

  window.anandaFotoArchivo = fotoPrincipalArchivo; // otros módulos: foto principal como File (o null)

  function prepararFotoComp(art) {
    if (window.__compFotoDe === art.id + "|" + (art.mediaUrl || "")) return;
    window.__compFotoDe = art.id + "|" + (art.mediaUrl || "");
    window.__compFoto = null;
    window.__compFotoCargando = true;
    const clave = window.__compFotoDe;
    fotoPrincipalArchivo(art).catch(() => null).then(f => {
      if (window.__compFotoDe !== clave) return;
      window.__compFoto = f;
      window.__compFotoCargando = false;
    });
  }

  /* comparte foto + texto con el menú del celular. true si salió (o lo cancelaste) */
  async function compartirConFoto(texto) {
    const f = window.__compFoto;
    if (!f || !navigator.canShare || !navigator.share) return false;
    let ok = false;
    try { ok = navigator.canShare({ files: [f] }); } catch (e) {}
    if (!ok) return false;
    try { navigator.clipboard && navigator.clipboard.writeText(texto).catch(() => {}); } catch (e) {}
    try {
      await navigator.share({ files: [f], text: texto });
      return true;
    } catch (e) {
      return !!(e && e.name === "AbortError");
    }
  }

  window.anandaCompWhats = async function () {
    const art = state.articles.find(a => a.id === window.__compArt) || {};
    if (art.mediaUrl) {
      if (window.__compFotoCargando) { aviso("Preparando la foto… tocá de nuevo en un segundito.", "⏳"); return; }
      if (await compartirConFoto(leerTexto())) return;
      if (!window.__compFoto) aviso("No pude preparar la foto (o el navegador no deja mandarla): va solo el texto con el link a la ficha.", "ℹ️");
    }
    const tel = String((el("compTel") || {}).value || "").replace(/[^0-9]/g, "");
    const url = "https://wa.me/" + tel + "?text=" + encodeURIComponent(leerTexto());
    window.open(url, "_blank", "noopener");
  };

  window.anandaCompCorreo = function () {
    const art = state.articles.find(a => a.id === window.__compArt) || {};
    const asunto = `${art.name || "Artículo"} — Creaciones Ananda`;
    window.open("mailto:?subject=" + encodeURIComponent(asunto) + "&body=" + encodeURIComponent(textoPlano(leerTexto())), "_blank");
  };

  window.anandaCompCopiar = async function () {
    const t = leerTexto();
    try {
      await navigator.clipboard.writeText(t);
      aviso("Texto copiado.", "📋");
    } catch (e) {
      const c = el("compTexto");
      if (c) { c.focus(); c.select(); }
      aviso("Copialo con Ctrl+C (o mantené apretado y 'Copiar').", "ℹ️");
    }
  };

  window.anandaCompSheet = async function () {
    const art = state.articles.find(a => a.id === window.__compArt) || {};
    const t = leerTexto();
    if (!navigator.share) {
      await window.anandaCompCopiar();
      aviso("Este navegador no abre el menú de compartir. Texto copiado: pegalo en tu estado o en Instagram.", "ℹ️");
      return;
    }
    if (await compartirConFoto(t)) return;
    try {
      await navigator.share({ title: art.name || "Creaciones Ananda.uy", text: t });
    } catch (e) {
      if (e && e.name === "AbortError") return;
      await window.anandaCompCopiar();
    }
  };

  /* --- placa cuadrada 1080x1080 --- */

  function cargarFoto(url) {
    return new Promise(res => {
      if (!url) return res(null);
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = url;
      setTimeout(() => res(null), 6000);
    });
  }

  function recortar(ctx, texto, max, px) {
    ctx.font = `700 ${px}px system-ui, -apple-system, Segoe UI, sans-serif`;
    let t = String(texto);
    while (t.length > 4 && ctx.measureText(t).width > max) t = t.slice(0, -1);
    return t === String(texto) ? t : t.trim() + "…";
  }

  window.anandaCompImagen = async function (compartirla) {
    const art = state.articles.find(a => a.id === window.__compArt);
    if (!art) return;
    const conPrecio = window.__compPrecio;
    aviso("Armando la placa…", "🎨");
    const S = 1080;
    const c = document.createElement("canvas");
    c.width = S; c.height = S;
    const g = c.getContext("2d");

    const fondo = g.createLinearGradient(0, 0, S, S);
    fondo.addColorStop(0, "#1a0b2e");
    fondo.addColorStop(1, "#09090b");
    g.fillStyle = fondo;
    g.fillRect(0, 0, S, S);

    let foto = null;
    try { foto = await cargarFoto(urlLienzo(art.mediaUrl)); } catch (e) {}
    if (foto) {
      const lado = Math.min(foto.width, foto.height);
      g.save();
      g.beginPath();
      g.roundRect ? g.roundRect(60, 60, S - 120, 520, 36) : g.rect(60, 60, S - 120, 520);
      g.clip();
      g.drawImage(foto, (foto.width - lado) / 2, (foto.height - lado) / 2, lado, lado, 60, 60, S - 120, 520);
      g.restore();
    } else {
      g.fillStyle = "rgba(168,85,247,0.12)";
      g.roundRect ? (g.beginPath(), g.roundRect(60, 60, S - 120, 520, 36), g.fill()) : g.fillRect(60, 60, S - 120, 520);
      g.fillStyle = "rgba(216,180,254,0.55)";
      g.textAlign = "center";
      g.font = "600 40px system-ui, sans-serif";
      g.fillText("Creaciones Ananda.uy", S / 2, 330);
      g.textAlign = "left";
    }

    let y = 660;
    g.fillStyle = "#ffffff";
    g.font = "800 62px system-ui, -apple-system, Segoe UI, sans-serif";
    g.fillText(recortar(g, art.name, S - 120, 62), 60, y);

    y += 54;
    g.fillStyle = "#a1a1aa";
    g.font = "500 32px system-ui, sans-serif";
    const sub = [art.category, art.dimensions].filter(Boolean).join(" · ");
    if (sub) g.fillText(recortar(g, sub, S - 120, 32), 60, y);

    y += 76;
    if (conPrecio && art.priceMode !== "quote") {
      g.fillStyle = "#34d399";
      g.font = "800 72px system-ui, sans-serif";
      g.fillText("$" + Math.round(n(art.retailPrice)) + " UYU", 60, y);
    } else {
      g.fillStyle = "#fbbf24";
      g.font = "800 52px system-ui, sans-serif";
      g.fillText("Pedí tu presupuesto", 60, y);
    }

    y += 60;
    const stock = stockCliente(art);
    g.fillStyle = stock > 0 ? "#86efac" : "#fcd34d";
    g.font = "600 34px system-ui, sans-serif";
    g.fillText(stock > 0 ? stockTexto(art) : "Sin stock momentáneamente · lo hago a pedido", 60, y);

    const cols = coloresDisponibles().slice(0, 14);
    if (cols.length) {
      y += 62;
      g.fillStyle = "#a1a1aa";
      g.font = "600 28px system-ui, sans-serif";
      g.fillText("Colores disponibles:", 60, y);
      y += 44;
      let x = 62;
      cols.forEach(f => {
        g.beginPath();
        g.arc(x, y, 20, 0, Math.PI * 2);
        g.fillStyle = f.hex || "#52525b";
        g.fill();
        g.lineWidth = 3;
        g.strokeStyle = "rgba(255,255,255,0.35)";
        g.stroke();
        x += 52;
      });
    }

    g.fillStyle = "#d8b4fe";
    g.font = "700 34px system-ui, sans-serif";
    g.textAlign = "right";
    g.fillText("@" + IG_USER, S - 60, S - 60);
    g.textAlign = "left";

    const nombre = `${String(art.code || art.name).replace(/[^A-Za-z0-9_-]/g, "_")}_instagram.png`;
    const blob = await new Promise(r => c.toBlob(r, "image/png", 0.95));
    if (!blob) return aviso("No pude armar la imagen en este navegador.", "⚠️");

    if (compartirla && navigator.canShare) {
      const archivo = new File([blob], nombre, { type: "image/png" });
      if (navigator.canShare({ files: [archivo] })) {
        try {
          await navigator.share({ files: [archivo], text: leerTexto() });
          return;
        } catch (e) { if (e && e.name === "AbortError") return; }
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    try { await navigator.clipboard.writeText(leerTexto()); } catch (e) {}
    aviso(foto ? "Placa descargada y texto copiado." : "Placa descargada (sin la foto: Drive no permite incrustarla) y texto copiado.", "📸");
  };

  // botón Compartir en cada ficha del catálogo del taller
  function botonesCompartir() {
    const grid = el("adminCatalogGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      if (card.dataset.anandaComp) return;
      const vender = card.querySelector('[onclick^="quickSellArticle"]');
      if (!vender || !vender.parentElement) return;
      const id = vender.dataset.a;
      card.dataset.anandaComp = "1";
      vender.parentElement.insertAdjacentHTML("afterend", `
        <button data-a="${esc(id)}" onclick="anandaCompartir(this.dataset.a)"
          class="w-full py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold flex items-center justify-center gap-1.5">
          <i data-lucide="share-2" class="w-3.5 h-3.5"></i> Compartir por WhatsApp o Instagram
        </button>`);
    });
    try { safeIcons(); } catch (e) {}
  }

  /* ======================= código QR (propio, sin librerías) ======================= */
  // Modo byte, nivel de corrección M, versiones 1 a 6 (hasta 108 bytes).

  const QR_TABLA = {
    1: { ecc: 10, bloques: [[1, 16]] },
    2: { ecc: 16, bloques: [[1, 28]] },
    3: { ecc: 26, bloques: [[1, 44]] },
    4: { ecc: 18, bloques: [[2, 32]] },
    5: { ecc: 24, bloques: [[2, 43]] },
    6: { ecc: 16, bloques: [[4, 27]] }
  };

  let QR_EXP = null, QR_LOG = null;
  function qrGF() {
    if (QR_EXP) return;
    QR_EXP = new Uint8Array(512); QR_LOG = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      QR_EXP[i] = x; QR_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) QR_EXP[i] = QR_EXP[i - 255];
  }
  const qrMul = (a, b) => (a === 0 || b === 0) ? 0 : QR_EXP[QR_LOG[a] + QR_LOG[b]];

  function qrGenPoly(grado) {
    qrGF();
    let p = [1];
    for (let i = 0; i < grado; i++) {
      const q = [1, QR_EXP[i]], r = new Array(p.length + 1).fill(0);
      for (let a = 0; a < p.length; a++)
        for (let b = 0; b < 2; b++) r[a + b] ^= qrMul(p[a], q[b]);
      p = r;
    }
    return p;
  }

  function qrECC(datos, cant) {
    const gen = qrGenPoly(cant);
    const res = new Array(cant).fill(0);
    for (let i = 0; i < datos.length; i++) {
      const factor = datos[i] ^ res[0];
      res.shift(); res.push(0);
      if (factor !== 0) for (let j = 0; j < cant; j++) res[j] ^= qrMul(gen[j + 1], factor);
    }
    return res;
  }

  function qrBytes(texto) {
    const b = [];
    for (const car of String(texto)) {
      const c = car.codePointAt(0);
      if (c < 0x80) b.push(c);
      else if (c < 0x800) b.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) b.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else b.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return b;
  }

  function qrVersion(largo) {
    for (let v = 1; v <= 6; v++) {
      const t = QR_TABLA[v];
      const cap = t.bloques.reduce((a, [cb, cd]) => a + cb * cd, 0);
      const cabecera = 2 + (v < 10 ? 1 : 2);
      if (largo + cabecera <= cap) return v;
    }
    return 0;
  }

  function qrCodewords(texto, v) {
    const bytes = qrBytes(texto);
    const t = QR_TABLA[v];
    const totalDatos = t.bloques.reduce((a, [cb, cd]) => a + cb * cd, 0);
    const bits = [];
    const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    push(0b0100, 4);
    push(bytes.length, v < 10 ? 8 : 16);
    bytes.forEach(x => push(x, 8));
    const maxBits = totalDatos * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const datos = [];
    for (let i = 0; i < bits.length; i += 8) {
      let x = 0;
      for (let j = 0; j < 8; j++) x = (x << 1) | bits[i + j];
      datos.push(x);
    }
    const relleno = [0xec, 0x11];
    let k = 0;
    while (datos.length < totalDatos) datos.push(relleno[k++ % 2]);

    const bloquesDatos = [], bloquesEcc = [];
    let p = 0;
    t.bloques.forEach(([cb, cd]) => {
      for (let i = 0; i < cb; i++) {
        const d = datos.slice(p, p + cd); p += cd;
        bloquesDatos.push(d);
        bloquesEcc.push(qrECC(d, t.ecc));
      }
    });
    const salida = [];
    const maxD = Math.max(...bloquesDatos.map(b => b.length));
    for (let i = 0; i < maxD; i++) bloquesDatos.forEach(b => { if (i < b.length) salida.push(b[i]); });
    for (let i = 0; i < t.ecc; i++) bloquesEcc.forEach(b => salida.push(b[i]));
    return salida;
  }

  const QR_MASCARAS = [
    (i, j) => (i + j) % 2 === 0,
    (i, j) => i % 2 === 0,
    (i, j) => j % 3 === 0,
    (i, j) => (i + j) % 3 === 0,
    (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
    (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
    (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
    (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0
  ];

  function qrBase(v) {
    const n = 17 + 4 * v;
    const m = Array.from({ length: n }, () => new Array(n).fill(null));
    const finder = (fy, fx) => {
      for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
        const py = fy + y, px = fx + x;
        if (py < 0 || px < 0 || py >= n || px >= n) continue;
        const borde = (y === 0 || y === 6) && x >= 0 && x <= 6;
        const lado = (x === 0 || x === 6) && y >= 0 && y <= 6;
        const centro = y >= 2 && y <= 4 && x >= 2 && x <= 4;
        m[py][px] = (borde || lado || centro) ? 1 : 0;
      }
    };
    finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) {
      m[6][i] = i % 2 === 0 ? 1 : 0;
      m[i][6] = i % 2 === 0 ? 1 : 0;
    }
    if (v > 1) {
      const c = 4 * v + 10;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
        const anillo = Math.max(Math.abs(y), Math.abs(x));
        m[c + y][c + x] = (anillo === 1) ? 0 : 1;
      }
    }
    m[n - 8][8] = 1; // módulo oscuro
    for (let i = 0; i < 9; i++) {
      if (m[8][i] === null) m[8][i] = 0;
      if (m[i][8] === null) m[i][8] = 0;
    }
    for (let i = n - 8; i < n; i++) {
      if (m[8][i] === null) m[8][i] = 0;
      if (m[i][8] === null) m[i][8] = 0;
    }
    return m;
  }

  function qrFormato(mascara) {
    let datos = mascara; // nivel M = 00
    let v = datos << 10;
    const g = 0b10100110111;
    for (let i = 4; i >= 0; i--) if (v & (1 << (i + 10))) v ^= g << i;
    return ((datos << 10) | v) ^ 0b101010000010010;
  }

  function qrPonerFormato(m, mascara) {
    const n = m.length, f = qrFormato(mascara);
    const bit = i => (f >> (14 - i)) & 1;
    for (let i = 0; i <= 5; i++) m[8][i] = bit(i);
    m[8][7] = bit(6); m[8][8] = bit(7); m[7][8] = bit(8);
    for (let i = 9; i <= 14; i++) m[14 - i][8] = bit(i);
    for (let i = 0; i <= 6; i++) m[n - 1 - i][8] = bit(i);
    for (let i = 7; i <= 14; i++) m[8][n - 15 + i] = bit(i);
  }

  function qrPenaliza(m) {
    const n = m.length;
    let p = 0;
    const corrida = linea => {
      let total = 0, largo = 1;
      for (let i = 1; i < n; i++) {
        if (linea[i] === linea[i - 1]) largo++;
        else { if (largo >= 5) total += 3 + (largo - 5); largo = 1; }
      }
      if (largo >= 5) total += 3 + (largo - 5);
      return total;
    };
    for (let i = 0; i < n; i++) {
      p += corrida(m[i]);
      p += corrida(m.map(f => f[i]));
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++)
      if (m[i][j] === m[i][j + 1] && m[i][j] === m[i + 1][j] && m[i][j] === m[i + 1][j + 1]) p += 3;
    const patron = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const buscar = linea => {
      let c = 0;
      for (let i = 0; i + 11 <= n; i++) {
        let ok1 = true, ok2 = true;
        for (let k = 0; k < 11; k++) {
          if (linea[i + k] !== patron[k]) ok1 = false;
          if (linea[i + k] !== patron[10 - k]) ok2 = false;
        }
        if (ok1) c++;
        if (ok2) c++;
      }
      return c * 40;
    };
    for (let i = 0; i < n; i++) {
      p += buscar(m[i]);
      p += buscar(m.map(f => f[i]));
    }
    let oscuros = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (m[i][j]) oscuros++;
    const porc = (oscuros * 100) / (n * n);
    p += Math.floor(Math.abs(porc - 50) / 5) * 10;
    return p;
  }

  function qrMatriz(texto) {
    const bytes = qrBytes(texto);
    const v = qrVersion(bytes.length);
    if (!v) return null;
    const cw = qrCodewords(texto, v);
    const base = qrBase(v), n = base.length;
    const bits = [];
    cw.forEach(x => { for (let i = 7; i >= 0; i--) bits.push((x >> i) & 1); });

    let mejor = null, mejorP = Infinity;
    for (let mk = 0; mk < 8; mk++) {
      const m = base.map(f => f.slice());
      let b = 0, arriba = true;
      for (let col = n - 1; col > 0; col -= 2) {
        const c = col <= 6 ? col - 1 : col;
        for (let paso = 0; paso < n; paso++) {
          const fila = arriba ? n - 1 - paso : paso;
          for (const cc of [c, c - 1]) {
            if (m[fila][cc] !== null) continue;
            let bit = b < bits.length ? bits[b++] : 0;
            if (QR_MASCARAS[mk](fila, cc)) bit ^= 1;
            m[fila][cc] = bit;
          }
        }
        arriba = !arriba;
      }
      qrPonerFormato(m, mk);
      const p = qrPenaliza(m);
      if (p < mejorP) { mejorP = p; mejor = m; }
    }
    return mejor;
  }

  function qrSVG(texto, lado) {
    const m = qrMatriz(texto);
    if (!m) return null;
    const n = m.length, borde = 4, total = n + borde * 2;
    let d = "";
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
      if (m[i][j]) d += `M${j + borde} ${i + borde}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">`
      + `<rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#000000"/></svg>`;
  }

  async function qrPNG(texto, px) {
    const m = qrMatriz(texto);
    if (!m) return null;
    const n = m.length, borde = 4, total = n + borde * 2;
    const esc = Math.max(4, Math.floor(px / total));
    const c = document.createElement("canvas");
    c.width = c.height = total * esc;
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#000000";
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
      if (m[i][j]) g.fillRect((j + borde) * esc, (i + borde) * esc, esc, esc);
    return await new Promise(r => c.toBlob(r, "image/png"));
  }

  const urlTienda = () => {
    try { return location.origin + location.pathname; } catch (e) { return ""; }
  };

  window.anandaQR = function (destino, titulo) {
    const url = destino || urlTienda();
    const svg = qrSVG(url, 260);
    window.__qrUrl = url;
    window.__qrTitulo = titulo || "Creaciones Ananda.uy";
    abrirModal(titulo || "QR de la tienda", `
      <div class="flex flex-col items-center gap-3">
        ${svg ? `<div class="bg-white p-2 rounded-xl">${svg}</div>`
              : `<p class="text-rose-400">El link es demasiado largo para este QR.</p>`}
        <p class="text-[11px] text-zinc-400 text-center break-all">${esc(url)}</p>
        <p class="text-[11px] text-zinc-500 text-center">Quien lo escanee entra directo al catálogo público, con los precios, el stock y los colores disponibles.</p>
      </div>
      <div class="grid grid-cols-2 gap-2 pt-2">
        <button onclick="anandaQRBajar('png')" class="py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold">Bajar PNG</button>
        <button onclick="anandaQRBajar('svg')" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Bajar SVG (para imprimir)</button>
        <button onclick="anandaQRCompartir()" class="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">Compartir QR</button>
        <button onclick="anandaQRLink()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Copiar link</button>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  const qrNombre = ext => "QR_" + String(window.__qrTitulo || "ananda").replace(/[^A-Za-z0-9_-]/g, "_") + "." + ext;

  function bajarBlob(blob, nombre) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  window.anandaQRBajar = async function (tipo) {
    if (tipo === "svg") {
      const svg = qrSVG(window.__qrUrl, 1024);
      if (!svg) return aviso("No pude armar el QR.", "⚠️");
      bajarBlob(new Blob([svg], { type: "image/svg+xml" }), qrNombre("svg"));
      return aviso("QR en SVG descargado: se imprime nítido a cualquier tamaño.", "📥");
    }
    const blob = await qrPNG(window.__qrUrl, 1024);
    if (!blob) return aviso("No pude armar el QR.", "⚠️");
    bajarBlob(blob, qrNombre("png"));
    aviso("QR en PNG descargado.", "📥");
  };

  window.anandaQRLink = async function () {
    try {
      await navigator.clipboard.writeText(window.__qrUrl);
      aviso("Link copiado.", "📋");
    } catch (e) { aviso("Copialo del texto que está arriba del QR.", "ℹ️"); }
  };

  window.anandaQRCompartir = async function () {
    const blob = await qrPNG(window.__qrUrl, 1024);
    const texto = `Mirá el catálogo de Creaciones Ananda: ${window.__qrUrl}`;
    if (blob && navigator.canShare) {
      const archivo = new File([blob], qrNombre("png"), { type: "image/png" });
      if (navigator.canShare({ files: [archivo] })) {
        try { return await navigator.share({ files: [archivo], text: texto }); }
        catch (e) { if (e && e.name === "AbortError") return; }
      }
    }
    if (navigator.share) {
      try { return await navigator.share({ text: texto, url: window.__qrUrl }); }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    if (blob) bajarBlob(blob, qrNombre("png"));
    aviso("Te bajé el QR para que lo compartas.", "📥");
  };

  window.anandaQRArticulo = function () {
    const art = state.articles.find(a => a.id === window.__compArt);
    if (!art) return;
    anandaQR(enlaceArticulo(art), "QR de " + art.name);
  };

  function botonQRTienda() {
    const caja = el("anandaBtnPrecios");
    if (!caja || !caja.parentElement || el("anandaBtnQR")) return;
    caja.insertAdjacentHTML("afterend", `
      <button type="button" id="anandaBtnQR" onclick="anandaQR()"
        class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold flex items-center gap-1.5">
        <i data-lucide="qr-code" class="w-3.5 h-3.5"></i> QR de la tienda
      </button>`);
    try { safeIcons(); } catch (e) {}
  }

  /* ======================= parámetros de impresión en el stock ======================= */

  const BD = () => window.ANANDA_DB || { lineas: [] };
  const limpio = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

  function lineaDeBobina(f) {
    const ls = BD().lineas || [];
    if (!ls.length) return null;
    const m = limpio(f.brand), t = limpio(f.type), v = limpio(f.variant);
    return ls.find(L => limpio(L.m) === m && limpio(L.mat) === t && limpio(L.l) === v)
        || ls.find(L => limpio(L.m) === m && limpio(L.mat) === t)
        || ls.find(L => limpio(L.mat) === t)
        || null;
  }

  // lo guardado en la bobina manda; la base completa lo que falte
  function paramsBobina(f) {
    const L = lineaDeBobina(f);
    const p = (L && L.p) || {};
    const rango = (a, u) => Array.isArray(a) ? (a[1] && a[1] !== a[0] ? `${a[0]}–${a[1]} ${u}` : `${a[0]} ${u}`) : "";
    return {
      boquilla: f.nozzleTemp || rango(p.n, "°C"),
      cama: f.bedTemp || rango(p.c, "°C"),
      velocidad: f.speed || (p.vel && p.vel[1] ? `${Math.round((p.vel[0] + p.vel[1]) / 2)} mm/s` : ""),
      flujo: f.flow || "",
      retraccion: f.retraction || "",
      volumetrico: f.volumetric || (p.v ? p.v + " mm³/s" : ""),
      ventilador: p.vent != null ? p.vent + " %" : "",
      secado: (p.sec && p.sec[0]) ? `${p.sec[0]} °C / ${p.sec[1]} h` : "",
      densidad: p.d ? p.d + " g/cm³" : "",
      camara: p.cam ? p.cam + " °C" : "",
      rangoBoquilla: rango(p.n, "°C"),
      rangoCama: rango(p.c, "°C"),
      deBase: !!L
    };
  }

  function chip(etiqueta, valor, color) {
    if (!valor) return "";
    return `<span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900/80 border border-zinc-700/60 text-[11px] whitespace-nowrap">
      <span class="text-zinc-500">${etiqueta}</span><strong class="${color || "text-zinc-100"}">${esc(valor)}</strong></span>`;
  }

  function chipsParametros(f, todos) {
    const p = paramsBobina(f);
    let h = chip("Boquilla", p.boquilla, "text-orange-300")
          + chip("Cama", p.cama, "text-sky-300")
          + chip("Velocidad", p.velocidad, "text-emerald-300");
    if (todos) {
      h += chip("Flujo", p.flujo) + chip("Retracción", p.retraccion) + chip("Volumétrico", p.volumetrico)
         + chip("Ventilador", p.ventilador) + chip("Secado", p.secado, "text-amber-300")
         + chip("Densidad", p.densidad) + chip("Cámara", p.camara);
    }
    return h;
  }

  window.anandaVerParametros = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const p = paramsBobina(f);
    const fila = (k, v, nota) => v
      ? `<div class="flex items-start justify-between gap-3 py-2 border-b border-zinc-800/70">
           <span class="text-zinc-400 text-xs">${k}</span>
           <div class="text-right"><strong class="text-white text-xs">${esc(v)}</strong>
           ${nota ? `<div class="text-[10px] text-zinc-500">${esc(nota)}</div>` : ""}</div>
         </div>` : "";
    abrirModal(`Parámetros: ${f.brand} ${f.type} ${f.variant}`, `
      <div class="flex items-center gap-2 pb-2">
        <span class="w-6 h-6 rounded-full border border-white/30" style="background:${esc(f.hex || "#52525b")}"></span>
        <div><p class="text-white text-xs font-bold">${esc(f.color)}</p>
        <p class="text-[10px] text-zinc-500">${esc(f.code)} · quedan ${n(f.remainingGrams)} g</p></div>
      </div>
      ${fila("Temperatura de boquilla", p.boquilla, p.rangoBoquilla && p.rangoBoquilla !== p.boquilla ? "Rango del fabricante: " + p.rangoBoquilla : "")}
      ${fila("Temperatura de cama", p.cama, p.rangoCama && p.rangoCama !== p.cama ? "Rango del fabricante: " + p.rangoCama : "")}
      ${fila("Velocidad", p.velocidad)}
      ${fila("Caudal volumétrico máximo", p.volumetrico)}
      ${fila("Flujo", p.flujo)}
      ${fila("Retracción", p.retraccion)}
      ${fila("Ventilador", p.ventilador)}
      ${fila("Secado antes de imprimir", p.secado)}
      ${fila("Temperatura de cámara", p.camara)}
      ${fila("Densidad", p.densidad)}
      ${(() => { const t = tdDe(f); return t
        ? fila("TD para HueForge", t.td + " mm", (ETIQUETA_TD[t.origen] || [])[0])
        : ""; })()}
      <p class="text-[10px] text-zinc-500 pt-2">${p.deBase
        ? "Valores del catálogo del fabricante. Son un punto de partida: ajustalos a tu impresora."
        : "Esta marca y línea no están en la base, así que muestro solo lo que cargaste a mano."}</p>`,
      `<button onclick="anandaCopiarParametros('${esc(id)}')" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">Copiar</button>
       <button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Cerrar</button>`);
  };

  window.anandaCopiarParametros = async function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const p = paramsBobina(f);
    const L = [`${f.brand} ${f.type} ${f.variant} — ${f.color}`];
    const add = (k, v) => { if (v) L.push(`${k}: ${v}`); };
    add("Boquilla", p.boquilla); add("Cama", p.cama); add("Velocidad", p.velocidad);
    add("Volumétrico", p.volumetrico); add("Flujo", p.flujo); add("Retracción", p.retraccion);
    add("Ventilador", p.ventilador); add("Secado", p.secado); add("Cámara", p.camara); add("Densidad", p.densidad);
    const td = tdDe(f); if (td) add("TD HueForge", td.td + " mm");
    try { await navigator.clipboard.writeText(L.join("\n")); aviso("Parámetros copiados.", "📋"); }
    catch (e) { aviso("No pude copiar en este navegador.", "⚠️"); }
  };

  // chips en cada ficha del stock
  function parametrosEnStock() {
    const grid = el("filamentsGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      if (card.dataset.anandaParam) return;
      const ref = card.querySelector("[data-id]");
      if (!ref) return;
      const f = state.filaments.find(x => x.id === ref.dataset.id);
      if (!f) return;
      card.dataset.anandaParam = "1";
      const chips = chipsParametros(f, false) + chipTD(f);
      if (!chips) return;
      card.insertAdjacentHTML("beforeend", `
        <div class="pt-2 border-t border-zinc-800/70 space-y-2">
          <div class="flex flex-wrap gap-1.5">${chips}</div>
          <div class="grid grid-cols-2 gap-1.5">
            <button data-id="${esc(f.id)}" onclick="anandaVerParametros(this.dataset.id)"
              class="py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1.5">
              <i data-lucide="thermometer" class="w-3.5 h-3.5"></i> Parámetros
            </button>
            <button data-id="${esc(f.id)}" onclick="anandaEditarTD(this.dataset.id)"
              class="py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1.5">
              <i data-lucide="sun" class="w-3.5 h-3.5"></i> TD / HueForge
            </button>
          </div>
        </div>`);
    });
    try { safeIcons(); } catch (e) {}
  }

  // panel en vivo mientras se carga una bobina nueva
  function cajaParamsFormulario() {
    if (el("anandaParamsNueva")) return;
    const ref = el("filRetraction") || el("filSpeed") || el("filGrams");
    if (!ref) return;
    let caja = ref.closest(".grid") || ref.parentElement;
    if (!caja || !caja.parentElement) return;
    caja.insertAdjacentHTML("afterend", `
      <div id="anandaParamsNueva" class="rounded-xl bg-zinc-900/70 border border-zinc-800 p-3 space-y-2">
        <p class="text-[11px] text-zinc-400 font-semibold flex items-center gap-1.5">
          <i data-lucide="thermometer" class="w-3.5 h-3.5 text-orange-400"></i> Parámetros de impresión de esta bobina
        </p>
        <div id="anandaParamsChips" class="flex flex-wrap gap-1.5"></div>
        <p id="anandaParamsNota" class="text-[10px] text-zinc-500"></p>
        <div class="flex items-center gap-2 pt-2 border-t border-zinc-800/70">
          <label for="filTd" class="text-[11px] text-zinc-300 font-semibold whitespace-nowrap flex items-center gap-1">
            <i data-lucide="sun" class="w-3.5 h-3.5 text-amber-400"></i> TD HueForge
          </label>
          <input id="filTd" type="number" step="0.01" min="0" max="30" placeholder="mm" data-auto="1"
            oninput="this.dataset.auto = this.value.trim() ? '0' : '1'; anandaPintarParams();"
            class="input-dark w-20 px-2 py-1 rounded-lg text-xs text-center" />
          <span id="anandaTdNota" class="text-[10px] text-zinc-500 flex-1"></span>
        </div>
      </div>`);
    ["filBrand", "filType", "filVariant", "filColor", "filNozzleTemp", "filBedTemp", "filSpeed",
     "filFlow", "filRetraction", "filVolumetric"].forEach(k => {
      const e = el(k);
      if (e) { e.addEventListener("change", pintarParamsFormulario); e.addEventListener("input", pintarParamsFormulario); }
    });
    pintarParamsFormulario();
    try { safeIcons(); } catch (e) {}
  }

  function pintarParamsFormulario() {
    const caja = el("anandaParamsChips"), nota = el("anandaParamsNota");
    if (!caja) return;
    const v = k => ((el(k) || {}).value || "").trim();
    const falso = {
      brand: v("filBrand"), type: v("filType"), variant: v("filVariant"), color: v("filColor"),
      nozzleTemp: v("filNozzleTemp"), bedTemp: v("filBedTemp"), speed: v("filSpeed"),
      flow: v("filFlow"), retraction: v("filRetraction"), volumetric: v("filVolumetric"),
      td: n(v("filTd"))
    };
    const p = paramsBobina(falso);
    pintarTDFormulario(falso);
    const h = chipsParametros(falso, true) + chipTD(falso);
    caja.innerHTML = h || `<span class="text-[11px] text-zinc-500">Elegí marca, material y línea y los completo solo.</span>`;
    if (nota) nota.textContent = p.deBase
      ? "Salen del catálogo del fabricante. Podés pisarlos a mano antes de guardar."
      : (falso.type ? "Esa combinación no está en la base: cargalos a mano si los sabés." : "");
  }

  window.anandaPintarParams = function () { try { pintarParamsFormulario(); } catch (e) {} };

  // TD de la bobina que se está cargando: lo trae de la base y te deja pisarlo
  function pintarTDFormulario(falso) {
    const inp = el("filTd"), nota = el("anandaTdNota");
    if (!inp) return;
    const base = tdDeBase(falso);
    if (inp.dataset.auto !== "0") inp.value = base ? base.td : "";
    const propio = n(inp.value) > 0 && (!base || Math.abs(n(inp.value) - base.td) > 0.001);
    // el chip tiene que mostrar lo que de verdad va a quedar guardado
    falso.td = propio ? n(inp.value) : 0;
    falso.tdOrigen = propio ? "taller" : undefined;
    if (!nota) return;
    if (propio) {
      nota.textContent = base
        ? `Lo pusiste vos. La referencia publicada es ${base.td} mm.`
        : "Lo pusiste vos: se guarda con la bobina.";
      nota.className = "text-[10px] flex-1 text-purple-300";
    } else if (base) {
      const [txt, col] = ETIQUETA_TD[base.origen] || ETIQUETA_TD.taller;
      nota.textContent = `${txt}. Si medís el tuyo, pisalo acá.`;
      nota.className = "text-[10px] flex-1 " + col;
    } else if (falso.color) {
      nota.textContent = "Este color no tiene TD publicado: medilo con la regleta de HueForge.";
      nota.className = "text-[10px] flex-1 text-zinc-500";
    } else {
      nota.textContent = "Elegí marca, línea y color y lo busco solo.";
      nota.className = "text-[10px] flex-1 text-zinc-500";
    }
  }

  /* ======================= vista grande y navegación de app ======================= */

  const PESTANAS = [
    { id: "inicio",   icono: "home",         corto: "Inicio" },
    { id: "calc",     icono: "calculator",   corto: "Calcular" },
    { id: "catalog",  icono: "package",      corto: "Catálogo" },
    { id: "stock",    icono: "layers",       corto: "Stock" },
    { id: "ventas",   icono: "receipt",      corto: "Ventas" },
    { id: "orders",   icono: "clipboard-list", corto: "Pedidos" },
    { id: "balance",  icono: "trending-up",  corto: "Balance" },
    { id: "workshop", icono: "wrench",       corto: "Taller" }
  ];
  const ABAJO = ["inicio", "catalog", "stock", "ventas"];

  function estiloGrande() {
    if (el("anandaEstiloGrande")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloGrande";
    s.textContent = `
      /* Tailwind mide en rem, así que subir la raíz agranda todo de forma pareja */
      html { font-size: 17.5px; }
      @media (min-width: 1280px) { html { font-size: 18.5px; } }
      @media (max-width: 640px)  { html { font-size: 19px; } }

      /* zonas de toque cómodas */
      @media (max-width: 768px) {
        button, .admin-tab, select, a[role="button"] { min-height: 2.6rem; }
        input, select, textarea { min-height: 2.6rem; font-size: 1rem !important; }
        input[type="checkbox"], input[type="radio"] { min-height: 0; width: 1.15rem; height: 1.15rem; }
        .text-\\[10px\\] { font-size: 0.72rem !important; }
        .text-\\[11px\\] { font-size: 0.78rem !important; }
      }

      /* que no quede angosto en pantalla grande */
      @media (min-width: 1024px) { .max-w-md, .max-w-lg, .max-w-xl { max-width: 72rem !important; } }

      /* barra de abajo */
      #anandaNavAbajo { display: none; }
      @media (max-width: 768px) {
        #anandaNavAbajo {
          display: grid; position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
          grid-template-columns: repeat(5, 1fr);
          background: rgba(9,9,11,0.97); backdrop-filter: blur(12px);
          border-top: 1px solid rgb(39,39,42);
          padding-bottom: env(safe-area-inset-bottom, 0px);
        }
        #anandaNavAbajo button {
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 0.15rem; padding: 0.55rem 0.2rem; color: rgb(161,161,170);
          font-size: 0.68rem; font-weight: 600; line-height: 1.1; min-height: 3.5rem;
        }
        #anandaNavAbajo button.activo { color: rgb(216,180,254); }
        #anandaNavAbajo button.activo i, #anandaNavAbajo button.activo svg { color: rgb(192,132,252); }
        body.ananda-con-nav main { padding-bottom: 5.5rem !important; }
        body.ananda-con-nav { padding-bottom: 0.5rem; }
        body.ananda-tienda #anandaNavAbajo { display: none !important; }
        body.ananda-tienda main { padding-bottom: 1.5rem !important; }
        body.ananda-con-nav #anandaTabsArriba { display: none !important; }
      }
      @media (display-mode: standalone) {
        body { padding-top: env(safe-area-inset-top, 0px); }
      }
      #anandaMasHoja { z-index: 60; }
      body.ananda-modal #anandaNavAbajo { display: none !important; }

      /* los modales respiran arriba y no quedan tapados por la barra de gestos */
      #anandaModalT { padding-bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px)); }

      /* pantallas completas nuevas: muesca arriba, barra de gestos abajo */
      #anandaFeriaCaja, #anandaEtiqCaja { padding-top: env(safe-area-inset-top, 0px); }
      #anandaFeriaPie { padding-bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px)); }
      #anandaEtiqScroll { padding-bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px)); }

      @media (max-width: 768px) {
        /* los + y − de cantidad quedan cuadrados, no rectángulos altos */
        .btn-cuad { width: 2.6rem !important; min-width: 2.6rem; padding: 0; }
        /* en la feria el precio y el total bien grandes */
        #anandaFeriaCaja .feria-precio { font-size: 1.15rem; }
      }

      /* la vista previa de etiquetas entra de a dos en el celular; lo que se imprime no cambia */
      @media screen and (max-width: 640px) {
        #anandaEtiqHoja div[data-etiq] { grid-template-columns: repeat(2, 1fr) !important; }
      }
    `;
    document.head.appendChild(s);
  }

  function barraAbajo() {
    if (el("anandaNavAbajo")) return;
    const tira = document.querySelector("#tab-calc") && document.querySelector("#tab-calc").parentElement;
    if (tira && !tira.id) tira.id = "anandaTabsArriba";
    const botones = ABAJO.map(id => {
      const p = PESTANAS.find(x => x.id === id);
      return `<button data-t="${p.id}" onclick="anandaIrA(this.dataset.t)">
        <i data-lucide="${p.icono}" class="w-5 h-5"></i><span>${p.corto}</span></button>`;
    }).join("");
    document.body.insertAdjacentHTML("beforeend", `
      <nav id="anandaNavAbajo">
        ${botones}
        <button data-t="__mas" onclick="anandaMas()"><i data-lucide="more-horizontal" class="w-5 h-5"></i><span>Más</span></button>
      </nav>`);
    document.body.classList.add("ananda-con-nav");
    vigilarModales();
    marcarNav();
    try { safeIcons(); } catch (e) {}
  }

  // si hay un modal abierto, la barra se esconde para no tapar sus botones
  function hayModal() {
    return [...document.querySelectorAll('.fixed.inset-0')].some(m => {
      if (m.id === "anandaNavAbajo" || m.id === "anandaMasHoja") return false;
      if (m.classList.contains("hidden")) return false;
      const e = getComputedStyle(m);
      return e.display !== "none" && e.visibility !== "hidden" && m.getBoundingClientRect().height > 0;
    });
  }

  function tiendaVisible() {
    const v = el("publicStoreView");
    return !!v && !v.classList.contains("hidden") && getComputedStyle(v).display !== "none";
  }

  function revisarModales() {
    document.body.classList.toggle("ananda-modal", hayModal());
    document.body.classList.toggle("ananda-tienda", tiendaVisible());
  }
  window.anandaRevisarModales = revisarModales;

  function vigilarModales() {
    revisarModales();
    try {
      new MutationObserver(revisarModales).observe(document.body, {
        subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"]
      });
    } catch (e) {}
  }

  function marcarNav() {
    const nav = el("anandaNavAbajo");
    if (!nav) return;
    const act = (window.__anandaTab || "calc");
    nav.querySelectorAll("button").forEach(b => b.classList.toggle("activo", b.dataset.t === act));
  }

  window.anandaIrA = function (id) {
    cerrarMas();
    window.__anandaTab = id;
    try { setAdminTab(id); } catch (e) {}
    marcarNav();
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) {}
  };

  function cerrarMas() {
    const h = el("anandaMasHoja");
    if (h) h.remove();
  }
  window.anandaCerrarMas = cerrarMas;

  window.anandaMas = function () {
    if (el("anandaMasHoja")) return cerrarMas();
    const resto = PESTANAS.filter(p => !ABAJO.includes(p.id));
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaMasHoja" class="fixed inset-0 bg-black/70 flex items-end" onclick="if(event.target===this)anandaCerrarMas()">
        <div class="w-full rounded-t-3xl bg-zinc-950 border-t border-zinc-800 p-4 space-y-2" style="padding-bottom:calc(1rem + env(safe-area-inset-bottom,0px))">
          <div class="w-10 h-1 rounded-full bg-zinc-700 mx-auto mb-2"></div>
          ${resto.map(p => `
            <button data-t="${p.id}" onclick="anandaIrA(this.dataset.t)"
              class="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-zinc-100 text-sm font-semibold">
              <i data-lucide="${p.icono}" class="w-5 h-5 text-purple-400"></i> ${p.corto}
            </button>`).join("")}
          <button onclick="anandaQR()" class="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-zinc-100 text-sm font-semibold">
            <i data-lucide="qr-code" class="w-5 h-5 text-purple-400"></i> QR de la tienda
          </button>
          <button onclick="anandaCompartirCatalogo()" class="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-zinc-100 text-sm font-semibold">
            <i data-lucide="share-2" class="w-5 h-5 text-purple-400"></i> Compartir el catálogo
          </button>
          <button onclick="anandaCerrarMas()" class="w-full py-3 rounded-2xl bg-zinc-800 text-zinc-400 text-sm font-bold">Cerrar</button>
        </div>
      </div>`);
    try { safeIcons(); } catch (e) {}
  };

  /* ======================= compartir el catálogo completo ======================= */

  function materialDe(art) {
    if (art.material) return String(art.material);
    const f = art.costFilamentId && state.filaments.find(x => x.id === art.costFilamentId);
    if (f) return [f.type, f.variant].filter(Boolean).join(" ").trim();
    const tipos = [...new Set(state.filaments.map(x => x.type).filter(Boolean))];
    return tipos.length ? tipos.join(" / ") : "";
  }

  function campoMaterial() {
    if (el("editArtMaterial")) return;
    const ref = el("editArtDimensions") || el("editArtCost");
    if (!ref || !ref.parentElement) return;
    const art = state.articles.find(a => a.id === window.__editArtId) || {};
    ref.parentElement.insertAdjacentHTML("afterend", `
      <div>
        <label class="text-zinc-400 text-xs">Material (sale en lo que compartís)</label>
        <input id="editArtMaterial" value="${esc(art.material || materialDe(art))}" placeholder="Ej: PLA+ mate"
          class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
      </div>`);
  }

  function publicados() {
    return state.articles.filter(a => a.inStockCatalog || a.inGallery);
  }

  function lineaCatalogo(art, conPrecio) {
    const mat = materialDe(art);
    const st = n(art.stock);
    const trozos = [];
    if (art.dimensions) trozos.push(art.dimensions);
    if (mat) trozos.push(mat);
    trozos.push(conPrecio && art.priceMode !== "quote"
      ? `$${Math.round(n(art.retailPrice))}`
      : "a presupuesto");
    trozos.push(st > 0 ? `${st} en stock` : "a pedido");
    return `• *${art.name}* — ${trozos.join(" · ")}`;
  }

  function textoCatalogo(conPrecio) {
    const arts = publicados();
    const cols = coloresDisponibles().map(f => f.color);
    const mats = [...new Set(state.filaments.map(f => [f.type, f.variant].filter(Boolean).join(" ")).filter(Boolean))];
    const porCat = {};
    arts.forEach(a => { const c = a.category || "Varios"; (porCat[c] = porCat[c] || []).push(a); });
    const L = ["🖨️ *Catálogo de Creaciones Ananda* — impresión 3D en Montevideo", ""];
    Object.keys(porCat).sort((a, b) => a.localeCompare(b, "es")).forEach(c => {
      L.push(`*${c}*`);
      porCat[c].forEach(a => L.push(lineaCatalogo(a, conPrecio)));
      L.push("");
    });
    if (mats.length) L.push(`Materiales: ${mats.slice(0, 10).join(", ")}`);
    if (cols.length) L.push(`Colores disponibles: ${cols.slice(0, 14).join(", ")}`);
    L.push("Hacemos piezas a medida y por encargo.");
    L.push("");
    L.push(`Catálogo completo con fotos: ${urlTienda()}`);
    L.push(`Instagram: instagram.com/${IG_USER}`);
    return L.join("\n");
  }

  window.anandaCompartirCatalogo = function () {
    window.__catPrecio = true;
    dibujarCatalogo();
  };

  window.anandaCatPrecio = function (v) {
    window.__catPrecio = !!v;
    dibujarCatalogo();
  };

  function dibujarCatalogo() {
    const conPrecio = window.__catPrecio;
    const arts = publicados();
    if (!arts.length) return aviso("Todavía no hay artículos publicados en el catálogo.", "ℹ️");
    const txt = textoCatalogo(conPrecio);
    abrirModal("Compartir el catálogo", `
      <div class="flex gap-2">
        <button onclick="anandaCatPrecio(true)" class="flex-1 py-2 rounded-xl text-xs font-bold ${conPrecio ? "ananda-gradient text-white" : "bg-zinc-800 text-zinc-300"}">Con precios</button>
        <button onclick="anandaCatPrecio(false)" class="flex-1 py-2 rounded-xl text-xs font-bold ${conPrecio ? "bg-zinc-800 text-zinc-300" : "ananda-gradient text-white"}">Sin precios</button>
      </div>
      <textarea id="catTexto" rows="13" class="input-dark w-full px-3 py-2 rounded-xl mt-1 text-[11px] leading-relaxed">${esc(txt)}</textarea>
      <p class="text-[10px] text-zinc-500">${arts.length} artículo(s), agrupados por categoría, con medidas, material, precio y stock. Editalo antes de mandarlo si querés.</p>
      <div>
        <label class="text-zinc-400 text-xs">WhatsApp del cliente (opcional, con 598)</label>
        <input id="catTel" placeholder="59899123456" class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
      </div>
      <div class="grid grid-cols-2 gap-2 pt-1">
        <button onclick="anandaCatWhats()" class="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">WhatsApp</button>
        <button onclick="anandaCatSheet()" class="py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold">Estado / redes</button>
        <button onclick="anandaCatCorreo()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Correo</button>
        <button onclick="anandaCatCopiar()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Copiar</button>
        <button onclick="anandaQR()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold col-span-2">QR del catálogo</button>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  }

  const leerCat = () => ((el("catTexto") || {}).value || "");

  window.anandaCatWhats = function () {
    const tel = String((el("catTel") || {}).value || "").replace(/[^0-9]/g, "");
    window.open("https://wa.me/" + tel + "?text=" + encodeURIComponent(leerCat()), "_blank", "noopener");
  };

  window.anandaCatCorreo = function () {
    window.open("mailto:?subject=" + encodeURIComponent("Catálogo de Creaciones Ananda.uy")
      + "&body=" + encodeURIComponent(textoPlano(leerCat())), "_blank");
  };

  window.anandaCatCopiar = async function () {
    try { await navigator.clipboard.writeText(leerCat()); aviso("Catálogo copiado.", "📋"); }
    catch (e) {
      const c = el("catTexto");
      if (c) { c.focus(); c.select(); }
      aviso("Copialo con Ctrl+C.", "ℹ️");
    }
  };

  window.anandaCatSheet = async function () {
    const t = leerCat();
    if (!navigator.share) { await window.anandaCatCopiar(); return; }
    try { await navigator.share({ title: "Catálogo de Creaciones Ananda.uy", text: t, url: urlTienda() }); }
    catch (e) { if (!e || e.name !== "AbortError") await window.anandaCatCopiar(); }
  };

  function botonCatalogoCompleto() {
    const ref = el("anandaBtnQR");
    if (!ref || !ref.parentElement || el("anandaBtnCat")) return;
    ref.insertAdjacentHTML("afterend", `
      <button type="button" id="anandaBtnCat" onclick="anandaCompartirCatalogo()"
        class="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5">
        <i data-lucide="share-2" class="w-3.5 h-3.5"></i> Compartir catálogo
      </button>`);
    try { safeIcons(); } catch (e) {}
  }

  window.ANANDA_TD={"bambulab|petg|petghf|negro":[0.8,1],"bambulab|petg|petghf|azul":[1.95,1],"bambulab|petg|petghf|crema":[3.4,1],"bambulab|petg|petghf|grisoscuro":[0.9,1],"bambulab|petg|petghf|verdebosque":[0.1,1],"bambulab|petg|petghf|gris":[0.5,1],"bambulab|petg|petghf|verde":[2.7,1],"bambulab|petg|petghf|azullake":[3.45,1],"bambulab|petg|petghf|verdelima":[3.1,1],"bambulab|petg|petghf|naranja":[3.5,1],"bambulab|petg|petghf|marronmani":[2,1],"bambulab|petg|petghf|rojo":[4.6,1],"bambulab|petg|petghf|blanco":[2.2,1],"bambulab|petg|petghf|amarillo":[4.5,1],"bambulab|petg|petgbasic|verde":[1.7,1],"bambulab|petg|petgbasic|verdelima":[2.7,1],"bambulab|petg|petgbasic|naranja":[4.5,1],"bambulab|petg|petgbasic|violeta":[2.5,1],"bambulab|petg|petgbasic|rojo":[2.5,1],"bambulab|petg|petgbasic|amarillo":[4.8,1],"bambulab|pla|plaaero|blanco":[3.5,1],"bambulab|pla|plabasic|beige":[8,1],"bambulab|pla|plabasic|negro":[0.6,1],"bambulab|pla|plabasic|azul":[4,1],"bambulab|pla|plabasic|grisazul":[3.08,1],"bambulab|pla|plabasic|verdebrillante":[4.2,1],"bambulab|pla|plabasic|bronce":[1,1],"bambulab|pla|plabasic|marron":[1.1,1],"bambulab|pla|plabasic|azulcobalto":[1.2,1],"bambulab|pla|plabasic|marroncacao":[0.2,1],"bambulab|pla|plabasic|cian":[1.8,1],"bambulab|pla|plabasic|grisoscuro":[0.6,1],"bambulab|pla|plabasic|dorado":[3.1,1],"bambulab|pla|plabasic|gris":[3,1],"bambulab|pla|plabasic|verde":[2,1],"bambulab|pla|plabasic|rosaintenso":[3.9,1],"bambulab|pla|plabasic|violetaindigo":[0.8,1],"bambulab|pla|plabasic|blancojade":[5.6,1],"bambulab|pla|plabasic|grisclaro":[1.7,1],"bambulab|pla|plabasic|magenta":[3,1],"bambulab|pla|plabasic|rojogranate":[1.6,1],"bambulab|pla|plabasic|verdemuerdago":[1,1],"bambulab|pla|plabasic|rosa":[5.3,1],"bambulab|pla|plabasic|naranjacalabaza":[5.5,1],"bambulab|pla|plabasic|violeta":[1.1,0],"bambulab|pla|plabasic|rojo":[4,1],"bambulab|pla|plabasic|plateado":[0.5,1],"bambulab|pla|plabasic|amarillogirasol":[4.4,1],"bambulab|pla|plabasic|turquesa":[1.4,1],"bambulab|pla|plabasic|amarillo":[6,1],"bambulab|pla|plagalaxy|violeta":[2.6,0],"bambulab|pla|plaglow|azul":[3.9,0],"bambulab|pla|plaglow|naranja":[5.9,0],"bambulab|pla|plaglow|rosa":[5.5,0],"bambulab|pla|plamatte|verdemanzana":[1.2,1],"bambulab|pla|plamatte|grisceniza":[1.5,1],"bambulab|pla|plamatte|blancohueso":[1.6,1],"bambulab|pla|plamatte|caramelo":[1.5,1],"bambulab|pla|plamatte|carbon":[0.6,1],"bambulab|pla|plamatte|azuloscuro":[1,1],"bambulab|pla|plamatte|marronoscuro":[2,1],"bambulab|pla|plamatte|chocolateoscuro":[0.1,1],"bambulab|pla|plamatte|rojooscuro":[1.5,1],"bambulab|pla|plamatte|desiertotostado":[1,1],"bambulab|pla|plamatte|verdecesped":[2,1],"bambulab|pla|plamatte|azulhielo":[1.7,1],"bambulab|pla|plamatte|blancomarfil":[3.4,1],"bambulab|pla|plamatte|marroncafeconleche":[2,1],"bambulab|pla|plamatte|amarillolimon":[4,1],"bambulab|pla|plamatte|violetalila":[2,1],"bambulab|pla|plamatte|naranjamandarina":[3,1],"bambulab|pla|plamatte|azulmarino":[0.5,1],"bambulab|pla|plamatte|ciruela":[1.6,1],"bambulab|pla|plamatte|rosasakura":[3,1],"bambulab|pla|plamatte|rojoescarlata":[1.8,1],"bambulab|pla|plamatte|celeste":[0.6,1],"bambulab|pla|plamatte|terracota":[1,1],"bambulab|pla|placf|grislava":[0.6,0],"bambulab|pla|platough|gris":[1.8,1],"bambulab|pla|platough|azullavanda":[2,1],"bambulab|pla|platough|verdepine":[1.25,1],"bambulab|pla|platough|rojovermilion":[3,1],"creality|pla|hyperpla|negro":[0.5,1],"creality|pla|hyperpla|azul":[0.9,1],"creality|pla|hyperpla|rojo":[3.7,1],"creality|pla|hyperpla|blanco":[7,1],"sunlu|petg|petg|azul":[4,1],"sunlu|petg|petg|verde":[4,1],"sunlu|petg|petg|verdeoliva":[0.2,0],"sunlu|petg|petg|rojo":[7.5,1],"sunlu|petg|petg|amarillovivid":[4.3,0],"sunlu|petg|petg|blanco":[10,1],"sunlu|pla|apla|negro":[1,1],"sunlu|pla|apla|gris":[3.5,1],"sunlu|pla|glowpla|rojo":[8.6,0],"sunlu|pla|pla|beige":[6.9,0],"sunlu|pla|pla|negro":[0.6,1],"sunlu|pla|pla|azul":[4,1],"sunlu|pla|pla|grisazul":[3,1],"sunlu|pla|pla|rojocereza":[5.8,0],"sunlu|pla|pla|cafe":[3,1],"sunlu|pla|pla|dorado":[5,1],"sunlu|pla|pla|verdecesped":[3,1],"sunlu|pla|pla|verde":[8.67,1],"sunlu|pla|pla|gris":[2,1],"sunlu|pla|pla|doradoclaro":[3,1],"sunlu|pla|pla|verdementa":[3.8,0],"sunlu|pla|pla|verdeoliva":[0.3,0],"sunlu|pla|pla|naranja":[5,1],"sunlu|pla|pla|rosa":[12,1],"sunlu|pla|pla|violeta":[6,1],"sunlu|pla|pla|rojo":[6.5,1],"sunlu|pla|pla|plateado":[2,1],"sunlu|pla|pla|celeste":[4,1],"sunlu|pla|pla|naranjasunny":[8,1],"sunlu|pla|pla|blanco":[6.5,1],"sunlu|pla|pla|amarillo":[10,1],"sunlu|pla|pla|amarillopuro":[5,1],"sunlu|pla|pla|rosasakura":[5.1,0],"sunlu|pla|plamatte|azul":[3,1],"sunlu|pla|plamatte|verde":[3,1],"sunlu|pla|plamatte|rojo":[3,1],"sunlu|pla|plamatte|blanco":[5,1],"sunlu|pla|plameta|violetataro":[3.5,0],"sunlu|pla|silkpla|cobrerojo":[1.7,0],"sunlu|tpu|tpu|negro":[0.1,0]};

  /* ======================= TD (transmission distance) para HueForge ======================= */
  // Valores reales, no inventados: 109 medidos por HueForge y 17 de la comunidad.
  // Lo que no está acá se mide con la regleta de HueForge y se carga a mano.

  const clv = s => String(s || "").toLowerCase().normalize("NFD")
    .replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "");

  function tdDeBase(f) {
    const T = window.ANANDA_TD;
    if (!T) return null;
    const k = [clv(f.brand), clv(f.type), clv(f.variant), clv(f.color)].join("|");
    let v = T[k];
    if (!v) {
      // misma marca, material y color pero otra línea (p. ej. Basic vs High Speed)
      const pre = clv(f.brand) + "|" + clv(f.type) + "|";
      const suf = "|" + clv(f.color);
      const alt = Object.keys(T).find(x => x.startsWith(pre) && x.endsWith(suf));
      if (alt) v = T[alt];
    }
    return v ? { td: v[0], origen: v[1] === 1 ? "hueforge" : "comunidad" } : null;
  }

  // lo que cargó el taller manda sobre la base
  function tdDe(f) {
    if (f && n(f.td) > 0) return { td: n(f.td), origen: f.tdOrigen || "taller" };
    return tdDeBase(f || {});
  }

  const ETIQUETA_TD = {
    hueforge: ["Medido por HueForge", "text-emerald-300"],
    comunidad: ["Medido por la comunidad", "text-amber-300"],
    taller: ["Medido en el taller", "text-purple-300"]
  };

  function chipTD(f) {
    const t = tdDe(f);
    if (!t) return "";
    const [txt, col] = ETIQUETA_TD[t.origen] || ETIQUETA_TD.taller;
    return `<span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900/80 border border-zinc-700/60 text-[11px] whitespace-nowrap"
      title="${esc(txt)}"><span class="text-zinc-500">TD</span><strong class="${col}">${t.td} mm</strong></span>`;
  }

  window.anandaEditarTD = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const t = tdDe(f);
    const base = tdDeBase(f);
    abrirModal(`TD de ${f.brand} ${f.color}`, `
      <p class="text-[11px] text-zinc-400">El TD (transmission distance) es cuántos milímetros de este filamento deja pasar la luz. HueForge lo necesita para calcular los cambios de color. Cuanto más bajo, más tapa: los negros andan por 0,2–0,8 y los blancos por 5–10.</p>
      <div>
        <label class="text-zinc-400 text-xs">TD en mm</label>
        <input id="tdValor" type="number" step="0.01" min="0" max="30" value="${t ? t.td : ""}"
          placeholder="Ej: 3.5" class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
      </div>
      ${base ? `<p class="text-[11px] ${base.origen === "hueforge" ? "text-emerald-300" : "text-amber-300"}">
        Valor de referencia: ${base.td} mm (${base.origen === "hueforge" ? "medido por HueForge" : "medido por la comunidad, menos confiable"}).
        Si medís el tuyo y da distinto, mandá el tuyo: cada lote cambia un poco.</p>`
        : `<p class="text-[11px] text-zinc-500">Esta marca no tiene TD publicado por nadie. Medilo vos con la regleta de HueForge y cargalo acá.</p>`}
      <details class="text-[11px] text-zinc-400">
        <summary class="cursor-pointer text-zinc-300 font-semibold py-1">Cómo medirlo</summary>
        <ol class="list-decimal ml-4 mt-1 space-y-1">
          <li>En HueForge abrí la herramienta de calibración de TD y mandá a imprimir la regleta de escalones.</li>
          <li>Imprimila con la misma boquilla y la misma altura de capa que usás normalmente.</li>
          <li>Poné la pieza contra una luz pareja y buscá el escalón donde la luz deja de pasar.</li>
          <li>El espesor de ese escalón, en mm, es el TD. Cargalo acá.</li>
        </ol>
        <p class="mt-1">Medilo una vez por color y por marca. Si cambiás de lote, conviene repetirlo.</p>
      </details>`,
      `<button onclick="anandaBorrarTD('${esc(id)}')" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-400 text-xs">Borrar el mío</button>
       <button onclick="anandaGuardarTD('${esc(id)}')" class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar</button>`);
  };

  window.anandaGuardarTD = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const v = n((el("tdValor") || {}).value);
    if (!(v > 0) || v > 30) return aviso("Poné un TD entre 0 y 30 mm.", "⚠️");
    f.td = Math.round(v * 100) / 100;
    f.tdOrigen = "taller";
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) { renderStockTab(); }
    aviso(`TD de ${f.color}: ${f.td} mm.`, "🎨");
  };

  window.anandaBorrarTD = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    delete f.td; delete f.tdOrigen;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) { renderStockTab(); }
    const b = tdDeBase(f);
    aviso(b ? `Vuelve al valor de referencia: ${b.td} mm.` : "Quedó sin TD.", "↩️");
  };

  // el TD escrito en el formulario viaja con la bobina nueva
  const bobinaOriginal = window.addFilament;
  if (typeof bobinaOriginal === "function") {
    window.addFilament = async function () {
      const v = n((el("filTd") || {}).value);
      const antes = state.filaments.length;
      await bobinaOriginal.apply(this, arguments);
      if (state.filaments.length <= antes) return;
      const f = state.filaments[0];
      if (v > 0 && v <= 30) {
        const base = tdDeBase(f);
        if (!base || Math.abs(base.td - v) > 0.001) {
          f.td = Math.round(v * 100) / 100;
          f.tdOrigen = "taller";
          persistState();
        }
      }
      const i = el("filTd");
      if (i) { i.dataset.auto = "1"; i.value = ""; }
      try { pintarParamsFormulario(); } catch (e) {}
    };
  }

  // al leer un código de barras se repintan los parámetros y el TD
  const codigoOriginal = window.lookupBarcode;
  if (typeof codigoOriginal === "function") {
    window.lookupBarcode = function () {
      const r = codigoOriginal.apply(this, arguments);
      try { pintarParamsFormulario(); } catch (e) {}
      return r;
    };
  }

  /* --- exportar la paleta para HueForge --- */

  function paletaHueForge() {
    return state.filaments
      .map(f => ({ f, t: tdDe(f) }))
      .filter(x => x.t && n(x.f.remainingGrams) > 0)
      .map(x => ({
        nombre: `${x.f.brand} ${x.f.type} ${x.f.color}`.trim(),
        hex: (x.f.hex || "").toUpperCase(),
        td: x.t.td, origen: x.t.origen, gramos: n(x.f.remainingGrams)
      }));
  }

  window.anandaPaletaHueForge = function () {
    const p = paletaHueForge();
    const sin = state.filaments.filter(f => n(f.remainingGrams) > 0 && !tdDe(f));
    if (!p.length && !sin.length) return aviso("No tenés bobinas con stock cargadas.", "ℹ️");
    const filas = p.sort((a, b) => a.td - b.td).map(x => `
      <tr class="border-b border-zinc-800/70">
        <td class="py-1.5 pr-2"><span class="inline-block w-3 h-3 rounded-full border border-white/30 align-middle mr-1.5" style="background:${esc(x.hex || "#52525b")}"></span>${esc(x.nombre)}</td>
        <td class="py-1.5 pr-2 text-zinc-400">${esc(x.hex)}</td>
        <td class="py-1.5 pr-2 text-right font-bold text-white">${x.td}</td>
        <td class="py-1.5 text-right text-[10px] ${(ETIQUETA_TD[x.origen] || [])[1] || "text-zinc-400"}">${esc((ETIQUETA_TD[x.origen] || ["?"])[0])}</td>
      </tr>`).join("");
    abrirModal("Paleta para HueForge", `
      <p class="text-[11px] text-zinc-400">Tus bobinas con stock que ya tienen TD, ordenadas de la que más tapa a la que más deja pasar la luz. Así es como las vas a ir apilando en HueForge.</p>
      ${p.length ? `<div class="overflow-x-auto"><table class="w-full text-xs">
        <thead><tr class="text-zinc-500 border-b border-zinc-800">
          <th class="text-left font-semibold pb-2 pr-2">Filamento</th>
          <th class="text-left font-semibold pb-2 pr-2">Hex</th>
          <th class="text-right font-semibold pb-2 pr-2">TD</th>
          <th class="text-right font-semibold pb-2">Origen</th>
        </tr></thead><tbody>${filas}</tbody></table></div>`
        : `<p class="text-xs text-zinc-500 text-center py-4">Todavía ninguna de tus bobinas tiene TD.</p>`}
      ${sin.length ? `<div class="p-2.5 rounded-xl bg-amber-950/40 border border-amber-800/50">
        <p class="text-[11px] text-amber-300">${sin.length} bobina(s) con stock sin TD: ${esc(sin.slice(0, 5).map(f => f.brand + " " + f.color).join(", "))}${sin.length > 5 ? "…" : ""}. Medilas y cargalas desde su ficha en Stock.</p>
      </div>` : ""}`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>
       ${p.length ? `<button onclick="anandaBajarPaleta()" class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Bajar CSV</button>` : ""}`);
  };

  window.anandaBajarPaleta = function () {
    const p = paletaHueForge().sort((a, b) => a.td - b.td);
    const f = [["Filamento", "Hex", "TD (mm)", "Origen del TD", "Gramos"]];
    p.forEach(x => f.push([x.nombre, x.hex, x.td, (ETIQUETA_TD[x.origen] || ["?"])[0], x.gramos]));
    bajarCSV("paleta_hueforge.csv", f);
  };

  function botonPaleta() {
    if (el("anandaBtnPaleta")) return;
    const ref = el("anandaBtnFalla");
    if (!ref || !ref.parentElement) return;
    ref.insertAdjacentHTML("afterend", `
      <button type="button" id="anandaBtnPaleta" onclick="anandaPaletaHueForge()"
        class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Paleta para HueForge</button>`);
  }

  /* ======================= envío o retiro en local ======================= */

  const ENTREGA = { local: "Retira en el taller", envio: "Se lo envío" };
  const modoEntrega = o => (o && o.entrega === "envio") ? "envio" : "local";

  function selectEntrega(idBase, elegido, costo, cobrado) {
    return `
      <div>
        <label class="text-zinc-400 text-xs">Entrega</label>
        <select id="${idBase}Modo" onchange="anandaMostrarEnvio('${idBase}')"
          class="input-dark w-full px-2.5 py-2 rounded-xl mt-1">
          <option value="local" ${elegido !== "envio" ? "selected" : ""}>Retira en el taller</option>
          <option value="envio" ${elegido === "envio" ? "selected" : ""}>Se lo envío</option>
        </select>
      </div>
      <div id="${idBase}Caja" class="${elegido === "envio" ? "" : "hidden"} grid grid-cols-2 gap-2 col-span-2">
        <div>
          <label class="text-zinc-400 text-xs">Me cuesta el envío</label>
          <input id="${idBase}Costo" type="number" min="0" step="1" value="${costo != null ? costo : ""}"
            placeholder="0" oninput="anandaMostrarEnvio('${idBase}')" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
        </div>
        <div>
          <label class="text-zinc-400 text-xs">Se lo cobro al cliente</label>
          <input id="${idBase}Cobro" type="number" min="0" step="1" value="${cobrado != null ? cobrado : ""}"
            placeholder="0" oninput="anandaMostrarEnvio('${idBase}')" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
        </div>
        <p id="${idBase}Aviso" class="col-span-2 text-[10px] text-zinc-500"></p>
      </div>`;
  }

  window.anandaMostrarEnvio = function (idBase) {
    const modo = (el(idBase + "Modo") || {}).value;
    const caja = el(idBase + "Caja");
    if (caja) caja.classList.toggle("hidden", modo !== "envio");
    const avi = el(idBase + "Aviso");
    if (!avi) return;
    const c = n((el(idBase + "Costo") || {}).value), k = n((el(idBase + "Cobro") || {}).value);
    const dif = k - c;
    avi.innerHTML = (!c && !k) ? "Si lo dejás en cero no toca el balance."
      : dif === 0 ? `Lo cobrás igual que lo que te cuesta: el envío no te deja ni te saca nada.`
      : dif > 0 ? `<span class="text-emerald-400">Te quedan ${pesos(dif)} del envío.</span>`
      : `<span class="text-rose-400">Ponés ${pesos(-dif)} de tu bolsillo en el envío.</span>`;
  };

  function leerEntrega(idBase) {
    const modo = (el(idBase + "Modo") || {}).value === "envio" ? "envio" : "local";
    if (modo !== "envio") return { entrega: "local" };
    return {
      entrega: "envio",
      envioCosto: Math.max(0, n((el(idBase + "Costo") || {}).value)),
      envioCobrado: Math.max(0, n((el(idBase + "Cobro") || {}).value))
    };
  }

  function aplicarEntrega(o, datos) {
    o.entrega = datos.entrega;
    if (datos.entrega === "envio") {
      o.envioCosto = datos.envioCosto;
      o.envioCobrado = datos.envioCobrado;
    } else {
      delete o.envioCosto; delete o.envioCobrado;
    }
  }

  // lo que el envío te deja (positivo) o te saca (negativo) en el mes
  function resumenEnvios(vs) {
    const envios = vs.filter(o => modoEntrega(o) === "envio");
    const costo = envios.reduce((a, o) => a + n(o.envioCosto), 0);
    const cobrado = envios.reduce((a, o) => a + n(o.envioCobrado), 0);
    return { cantidad: envios.length, costo, cobrado, neto: cobrado - costo,
             retiros: vs.length - envios.length };
  }

  function campoEntregaPedido() {
    if (el("ordEntregaModo")) return;
    const ref = el("ordEntrega");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", selectEntrega("ordEntrega"));
  }

  function chipEntrega(o) {
    const envio = modoEntrega(o) === "envio";
    const dif = envio ? n(o.envioCobrado) - n(o.envioCosto) : 0;
    return `<span class="px-1.5 py-0.5 rounded text-[10px] ${envio
      ? (dif < 0 ? "bg-rose-500/15 text-rose-300" : "bg-sky-500/15 text-sky-300")
      : "bg-zinc-700/40 text-zinc-300"}">${envio
        ? "Envío" + (n(o.envioCosto) ? " " + pesos(n(o.envioCosto)) : "")
        : "Retira"}</span>`;
  }

  // la ficha del cliente guarda cómo prefiere recibir
  function entregaHabitual(k) {
    const f = (state.settings.clientes || {})[k] || {};
    if (f.entrega) return f.entrega;
    const suyos = state.orders.filter(o => sinAc(String(o.client || "").trim() || "Cliente") === k);
    const env = suyos.filter(o => modoEntrega(o) === "envio").length;
    return env > suyos.length / 2 ? "envio" : "local";
  }

  /* ======================= respaldo y restauración ======================= */

  const VERSION_RESPALDO = 1;

  function armarRespaldo() {
    return {
      ananda: "respaldo", version: VERSION_RESPALDO,
      fecha: new Date().toISOString(),
      resumen: {
        articulos: (state.articles || []).length,
        bobinas: (state.filaments || []).length,
        insumos: (state.supplies || []).length,
        pedidos: (state.orders || []).length,
        gastos: (state.expenses || []).length
      },
      state: state
    };
  }

  window.anandaBajarRespaldo = function () {
    const r = armarRespaldo();
    const hoy = localDateStr();
    const blob = new Blob([JSON.stringify(r)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `respaldo_ananda_${hoy}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    state.settings.ultimoRespaldo = hoy;
    persistState();
    try { pintarRespaldo(); } catch (e) {}
    aviso(`Respaldo bajado: ${r.resumen.articulos} artículos, ${r.resumen.bobinas} bobinas, ${r.resumen.pedidos} pedidos.`, "💾");
  };

  window.anandaElegirRespaldo = function () {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "application/json,.json";
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const lec = new FileReader();
      lec.onload = () => {
        let r;
        try { r = JSON.parse(lec.result); }
        catch (e) { return aviso("Ese archivo no se puede leer: no es un respaldo válido.", "⚠️"); }
        if (!r || r.ananda !== "respaldo" || !r.state || !Array.isArray(r.state.articles))
          return aviso("Ese archivo no es un respaldo de esta app.", "⚠️");
        window.__respaldo = r;
        confirmarRestauracion(r, f.name);
      };
      lec.readAsText(f);
    };
    inp.click();
  };

  function confirmarRestauracion(r, nombre) {
    const hoy = {
      articulos: (state.articles || []).length, bobinas: (state.filaments || []).length,
      insumos: (state.supplies || []).length, pedidos: (state.orders || []).length,
      gastos: (state.expenses || []).length
    };
    const q = r.resumen || {};
    const fila = (k, a, b) => `
      <tr class="border-b border-zinc-800/70">
        <td class="py-1.5 text-zinc-400">${k}</td>
        <td class="py-1.5 text-right text-zinc-300">${a}</td>
        <td class="py-1.5 text-right font-bold ${b === a ? "text-zinc-300" : (b > a ? "text-emerald-400" : "text-rose-400")}">${b}</td>
      </tr>`;
    abrirModal("Restaurar un respaldo", `
      <p class="text-[11px] text-zinc-400">Archivo: <strong class="text-zinc-200">${esc(nombre)}</strong><br>
        Hecho el ${esc(String(r.fecha || "").slice(0, 10))}</p>
      <table class="w-full text-xs">
        <thead><tr class="text-zinc-500 border-b border-zinc-800">
          <th class="text-left font-semibold pb-2">&nbsp;</th>
          <th class="text-right font-semibold pb-2">Ahora</th>
          <th class="text-right font-semibold pb-2">Quedaría</th>
        </tr></thead>
        <tbody>
          ${fila("Artículos", hoy.articulos, q.articulos != null ? q.articulos : "?")}
          ${fila("Bobinas", hoy.bobinas, q.bobinas != null ? q.bobinas : "?")}
          ${fila("Insumos", hoy.insumos, q.insumos != null ? q.insumos : "?")}
          ${fila("Pedidos", hoy.pedidos, q.pedidos != null ? q.pedidos : "?")}
          ${fila("Gastos", hoy.gastos, q.gastos != null ? q.gastos : "?")}
        </tbody>
      </table>
      <div class="p-2.5 rounded-xl bg-rose-950/40 border border-rose-800/50">
        <p class="text-[11px] text-rose-300">Esto reemplaza <strong>todo</strong> lo que tenés cargado ahora por lo que hay en el archivo. Lo de hoy se pierde.</p>
        <p class="text-[11px] text-rose-200 mt-1">Antes de seguir te bajo un respaldo de lo actual, por las dudas.</p>
      </div>
      <label class="flex items-start gap-2 text-[11px] text-zinc-300">
        <input id="respOk" type="checkbox" class="mt-0.5" />
        <span>Entiendo que se reemplazan todos los datos de ahora.</span>
      </label>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaRestaurar()" class="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold">Restaurar</button>`);
  }

  window.anandaRestaurar = function () {
    const ok = el("respOk");
    if (!ok || !ok.checked) return aviso("Marcá la casilla para confirmar.", "⚠️");
    const r = window.__respaldo;
    if (!r || !r.state) return aviso("Se perdió el archivo, volvé a elegirlo.", "⚠️");
    window.anandaBajarRespaldo();           // red de seguridad antes de pisar nada
    setTimeout(() => {
      try {
        const nuevo = r.state;
        Object.keys(state).forEach(k => { delete state[k]; });
        Object.keys(nuevo).forEach(k => { state[k] = nuevo[k]; });
        if (typeof normalizeState === "function") {
          const limpio = normalizeState(JSON.parse(JSON.stringify(state)));
          Object.keys(state).forEach(k => { delete state[k]; });
          Object.keys(limpio).forEach(k => { state[k] = limpio[k]; });
        }
        persistState();
        cerrarModalT();
        try { refreshAllUI(); } catch (e) {}
        aviso(`Restaurado el respaldo del ${String(r.fecha || "").slice(0, 10)}.`, "✅");
      } catch (e) {
        aviso("No pude restaurar: " + e.message, "⚠️");
      }
    }, 1200);
  };

  function diasSinRespaldo() {
    const u = state.settings && state.settings.ultimoRespaldo;
    if (!u) return null;
    const d = Math.floor((Date.now() - new Date(u + "T12:00:00").getTime()) / 86400000);
    return isNaN(d) ? null : d;
  }

  function pintarRespaldo() {
    const caja = el("anandaRespaldo");
    if (!caja) return;
    const d = diasSinRespaldo();
    const u = state.settings && state.settings.ultimoRespaldo;
    const alerta = d == null || d >= 14;
    caja.innerHTML = `
      <div class="card-dark rounded-2xl p-4 space-y-3">
        <div>
          <h3 class="text-sm font-bold text-white flex items-center gap-2">
            <i data-lucide="hard-drive" class="w-4 h-4 text-sky-400"></i> Respaldo de tus datos
          </h3>
          <p class="text-[11px] text-zinc-400 mt-1">Baja un archivo con todo: artículos, bobinas, insumos, pedidos, clientes, gastos, vendedores y los TD que midas. Guardalo en otro lado, no solo en esta computadora.</p>
        </div>
        <p class="text-[11px] ${alerta ? "text-amber-300" : "text-emerald-300"}">
          ${u ? `Último respaldo: ${esc(u)}${d != null ? ` (hace ${d} día(s))` : ""}` : "Todavía no bajaste ningún respaldo."}
          ${alerta ? " — conviene bajar uno ahora." : ""}
        </p>
        <div class="grid grid-cols-2 gap-2">
          <button onclick="anandaBajarRespaldo()" class="py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Bajar respaldo</button>
          <button onclick="anandaElegirRespaldo()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Restaurar</button>
        </div>
      </div>`;
    try { safeIcons(); } catch (e) {}
  }

  function cajaRespaldo() {
    if (el("anandaRespaldo")) return pintarRespaldo();
    const panel = el("panel-workshop");
    if (!panel) return;
    panel.insertAdjacentHTML("afterbegin", `<div id="anandaRespaldo" class="lg:col-span-2"></div>`);
    pintarRespaldo();
  }

  /* ======================= inicio: qué hay que hacer hoy ======================= */

  const BAJO = () => (typeof LOW_STOCK_GRAMS === "number" ? LOW_STOCK_GRAMS : 150);
  const hoyStr = () => localDateStr();
  const diasHasta = f => {
    if (!f) return null;
    const d = Math.round((new Date(f + "T12:00:00") - new Date(hoyStr() + "T12:00:00")) / 86400000);
    return isNaN(d) ? null : d;
  };

  function pendientes() {
    const mes = hoyStr().slice(0, 7);
    const vivos = state.orders.filter(o => o.status === "En Producción" || o.status === "Listo");
    const atrasados = vivos.filter(o => o.dueDate && diasHasta(o.dueDate) < 0);
    const hoyMismo = vivos.filter(o => o.dueDate && diasHasta(o.dueDate) === 0);
    const prontoV = vivos.filter(o => o.dueDate && diasHasta(o.dueDate) > 0 && diasHasta(o.dueDate) <= 3);
    const debe = state.orders.filter(o => o.status !== "Cancelado" && n(o.total) - n(o.deposit) > 0);
    const bajos = state.filaments.filter(f => n(f.remainingGrams) < BAJO());
    const vacios = state.filaments.filter(f => n(f.remainingGrams) <= 0);
    const r = resumenMes(mes);
    const comisionDebe = Math.max(0, r.comisiones - r.comisionesPagadas);
    const sinC = articulosSinCosto();
    const sinTD = state.filaments.filter(f => n(f.remainingGrams) > 0 && !tdDe(f));
    const d = diasSinRespaldo();
    return { vivos, atrasados, hoyMismo, prontoV, debe, bajos, vacios, comisionDebe, sinC, sinTD,
             respaldoDias: d, r, mes };
  }

  function alerta(nivel, icono, titulo, detalle, accion, etiqueta) {
    const col = { alto: "border-rose-700/60 bg-rose-950/30", medio: "border-amber-700/50 bg-amber-950/25",
                  bajo: "border-zinc-700/60 bg-zinc-900/60" }[nivel];
    const txt = { alto: "text-rose-300", medio: "text-amber-300", bajo: "text-zinc-300" }[nivel];
    return `
      <div class="p-3 rounded-xl border ${col} flex items-start gap-3">
        <span class="text-base leading-none mt-0.5">${icono}</span>
        <div class="flex-1 min-w-0">
          <p class="text-xs font-bold ${txt}">${titulo}</p>
          <p class="text-[11px] text-zinc-400 mt-0.5">${detalle}</p>
        </div>
        ${accion ? `<button onclick="${accion}" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">${etiqueta || "Ver"}</button>` : ""}
      </div>`;
  }

  function pintarInicio() {
    const caja = el("panel-inicio");
    if (!caja) return;
    const p = pendientes();
    const A = [];
    if (p.atrasados.length) A.push(alerta("alto", "⏰", `${p.atrasados.length} pedido(s) atrasado(s)`,
      p.atrasados.slice(0, 3).map(o => `${esc(o.articleName)} para ${esc(o.client || "cliente")}`).join(" · "),
      "anandaIrA('orders')", "Pedidos"));
    if (p.hoyMismo.length) A.push(alerta("alto", "📦", `${p.hoyMismo.length} entrega(s) para hoy`,
      p.hoyMismo.slice(0, 3).map(o => esc(o.articleName)).join(" · "), "anandaIrA('orders')", "Pedidos"));
    if (p.prontoV.length) A.push(alerta("medio", "🗓️", `${p.prontoV.length} entrega(s) en los próximos 3 días`,
      p.prontoV.slice(0, 3).map(o => `${esc(o.articleName)} (${esc(o.dueDate)})`).join(" · "),
      "anandaIrA('orders')", "Pedidos"));
    /* los pedidos van primero; después lo de filamentos para comprar */
    const yaDichos = new Set([].concat(p.atrasados, p.hoyMismo, p.prontoV));
    const enCurso = p.vivos.filter(o => !yaDichos.has(o));
    if (enCurso.length) A.push(alerta("medio", "🛠️", `${enCurso.length} pedido(s) en curso`,
      enCurso.slice(0, 3).map(o => `${esc(o.articleName)} para ${esc(o.client || "cliente")}`).join(" · "),
      "anandaIrA('orders')", "Pedidos"));
    if (p.debe.length) {
      const total = p.debe.reduce((a, o) => a + (n(o.total) - n(o.deposit)), 0);
      A.push(alerta("medio", "💵", `${pesos(total)} sin cobrar`,
        `${p.debe.length} pedido(s) con saldo pendiente`, "anandaIrA('orders')", "Pedidos"));
    }
    if (p.vacios.length) A.push(alerta("alto", "🧵", `${p.vacios.length} bobina(s) sin material`,
      p.vacios.slice(0, 3).map(f => `${esc(f.brand)} ${esc(f.color)}`).join(" · "), "anandaIrA('stock')", "Stock"));
    else if (p.bajos.length) A.push(alerta("medio", "🧵", `${p.bajos.length} bobina(s) por debajo de ${BAJO()} g`,
      p.bajos.slice(0, 3).map(f => `${esc(f.brand)} ${esc(f.color)} (${Math.round(n(f.remainingGrams))} g)`).join(" · "),
      "anandaIrA('stock')", "Stock"));
    if (p.comisionDebe > 0) A.push(alerta("medio", "🤝", `${pesos(p.comisionDebe)} de comisiones sin pagar`,
      `Del mes en curso, repartido entre tus vendedores`, "anandaIrA('ventas')", "Ventas"));
    if (p.sinC.length) A.push(alerta("bajo", "🏷️", `${p.sinC.length} artículo(s) sin costo`,
      `Valen $0 en el inventario hasta que les pongas el costo`, "anandaCargarCostos()", "Cargar"));
    if (p.sinTD.length) A.push(alerta("bajo", "🎨", `${p.sinTD.length} bobina(s) sin TD`,
      `Sin TD no las podés usar bien en HueForge`, "anandaIrA('stock')", "Stock"));
    if (p.respaldoDias == null) A.push(alerta("alto", "💾", "Nunca bajaste un respaldo",
      "Si se pierden los datos no hay vuelta atrás", "anandaBajarRespaldo()", "Bajar"));
    else if (p.respaldoDias >= 14) A.push(alerta("medio", "💾", `Hace ${p.respaldoDias} días que no respaldás`,
      "Bajá una copia y guardala en otro lado", "anandaBajarRespaldo()", "Bajar"));

    const r = p.r;
    caja.innerHTML = `
      <div class="card-dark rounded-2xl p-4 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold text-white">Hoy en el taller</h2>
          <span class="text-[11px] text-zinc-500">${esc(hoyStr())}</span>
        </div>
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-2">
          ${tarjeta("Vendido este mes", pesos(r.ventas), "text-emerald-400", `${r.pedidos} venta(s)`)}
          ${tarjeta("Ganancia real", pesos(r.neto), r.neto >= 0 ? "text-white" : "text-rose-400", "después de todo")}
          ${tarjeta("En producción", String(p.vivos.length), "text-sky-300", "pedidos abiertos")}
          ${tarjeta("Plata en el taller", pesos(inventario().total), "text-purple-300", "stock valorizado")}
        </div>
      </div>

      <div class="card-dark rounded-2xl p-4 space-y-2">
        <h3 class="text-sm font-bold text-white">Para resolver</h3>
        ${A.length ? A.join("") : `<p class="text-xs text-emerald-300 py-3 text-center">No hay nada pendiente. Está todo al día.</p>`}
      </div>

      <div class="card-dark rounded-2xl p-4 space-y-2">
        <h3 class="text-sm font-bold text-white">Atajos</h3>
        <div class="grid grid-cols-2 gap-2">
          <button onclick="anandaIrA('calc')" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Calcular una pieza</button>
          <button onclick="anandaIrA('orders')" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Cargar un pedido</button>
          <button onclick="anandaPresupuesto()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Hacer un presupuesto</button>
          <button onclick="anandaVentaMulti()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Venta con varios artículos</button>
          <button onclick="anandaFeria()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Modo feria</button>
          <button onclick="anandaCola()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Qué imprimir ahora</button>
          <button onclick="anandaEtiquetas()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Etiquetas para la feria</button>
          <button onclick="anandaCompras()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Lista de compras</button>
          <button onclick="anandaCompartirCatalogo()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Compartir el catálogo</button>
        </div>
      </div>`;
    try { safeIcons(); } catch (e) {}
  }

  function crearPestanaInicio() {
    if (el("tab-inicio")) return;
    const tira = el("tab-calc") && el("tab-calc").parentElement;
    if (tira) el("tab-calc").insertAdjacentHTML("beforebegin", `
      <button onclick="setAdminTab('inicio')" id="tab-inicio"
        class="admin-tab px-3.5 py-2 rounded-lg flex items-center gap-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800/60">
        <i data-lucide="home" class="w-3.5 h-3.5"></i> Inicio
      </button>`);
    const ref = el("panel-calc");
    if (ref) ref.insertAdjacentHTML("beforebegin", `<div id="panel-inicio" class="admin-panel hidden space-y-4"></div>`);
    try { safeIcons(); } catch (e) {}
  }

  /* ======================= buscador que encuentra todo ======================= */

  function buscarTodo(q) {
    const t = sinAc(String(q || "").trim());
    if (t.length < 2) return [];
    const hay = s => sinAc(String(s || "")).includes(t);
    const r = [];
    state.articles.forEach(a => {
      if (hay(a.name) || hay(a.code) || hay(a.category) || hay(a.material))
        r.push({ tipo: "Artículo", icono: "📦", titulo: a.name,
          detalle: `${a.code || ""} · ${n(a.stock)} en stock · ${pesos(n(a.retailPrice))}`,
          accion: `anandaIrBusqueda('catalog','${esc(a.id)}','art')` });
    });
    state.filaments.forEach(f => {
      if (hay(f.color) || hay(f.brand) || hay(f.code) || hay(f.type) || hay(f.variant))
        r.push({ tipo: "Bobina", icono: "🧵", titulo: `${f.brand} ${f.type} ${f.color}`,
          detalle: `${f.code || ""} · ${Math.round(n(f.remainingGrams))} g`,
          accion: `anandaIrBusqueda('stock','${esc(f.id)}','fil')` });
    });
    state.supplies.forEach(s => {
      if (hay(s.name)) r.push({ tipo: "Insumo", icono: "🔩", titulo: s.name,
        detalle: `${n(s.qty)} en stock`, accion: `anandaIrA('stock')` });
    });
    state.orders.forEach(o => {
      if (hay(o.client) || hay(o.articleName) || hay(o.id))
        r.push({ tipo: "Pedido", icono: "🧾", titulo: `${o.articleName} — ${o.client || "Cliente"}`,
          detalle: `${o.soldDate || o.date} · ${pesos(n(o.total))} · ${o.status}`,
          accion: `anandaIrA('orders')` });
    });
    clientes().forEach(c => {
      if (hay(c.nombre) || hay(c.tel))
        r.push({ tipo: "Cliente", icono: "👤", titulo: c.nombre,
          detalle: `${c.pedidos} pedido(s) · ${pesos(c.gastado)}`,
          accion: `anandaClientes()` });
    });
    const DB = window.ANANDA_DB;
    if (DB && DB.lineas) {
      let n2 = 0;
      for (const L of DB.lineas) {
        for (const c of L.c) {
          if (n2 >= 12) break;
          if (hay(c.n) || hay(c.en)) {
            r.push({ tipo: "Catálogo", icono: "🎨", titulo: `${L.m} ${L.l} — ${c.n}`,
              detalle: `${L.mat} · del catálogo de fábrica`, accion: "" });
            n2++;
          }
        }
        if (n2 >= 12) break;
      }
    }
    return r.slice(0, 40);
  }

  window.anandaIrBusqueda = function (tab, id, clase) {
    cerrarModalT();
    anandaIrA(tab);
    setTimeout(() => {
      try {
        if (clase === "art") openEditArticleModal(id);
        else if (clase === "fil") anandaEditarBobina(id);
      } catch (e) {}
    }, 350);
  };

  window.anandaBuscarTodo = function () {
    abrirModal("Buscar en todo el taller", `
      <input id="busqTodo" type="search" placeholder="Artículo, bobina, color, cliente, pedido…"
        oninput="anandaPintarBusqueda()" autocomplete="off"
        class="input-dark w-full px-3 py-2.5 rounded-xl" />
      <div id="busqRes" class="space-y-1.5 max-h-80 overflow-y-auto"></div>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
    setTimeout(() => { const i = el("busqTodo"); if (i) i.focus(); }, 120);
    anandaPintarBusqueda();
  };

  window.anandaPintarBusqueda = function () {
    const caja = el("busqRes");
    if (!caja) return;
    const q = (el("busqTodo") || {}).value || "";
    if (sinAc(q.trim()).length < 2) {
      caja.innerHTML = `<p class="text-[11px] text-zinc-500 py-2">Escribí al menos dos letras.</p>`;
      return;
    }
    const r = buscarTodo(q);
    if (!r.length) { caja.innerHTML = `<p class="text-[11px] text-zinc-500 py-2">No encontré nada con “${esc(q)}”.</p>`; return; }
    caja.innerHTML = r.map(x => `
      <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center gap-2.5">
        <span>${x.icono}</span>
        <div class="flex-1 min-w-0">
          <p class="text-xs text-white font-semibold truncate">${esc(x.titulo)}</p>
          <p class="text-[10px] text-zinc-500 truncate">${esc(x.tipo)} · ${esc(x.detalle)}</p>
        </div>
        ${x.accion ? `<button onclick="${x.accion}" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Abrir</button>` : ""}
      </div>`).join("");
  };

  function botonBuscar() {
    if (el("anandaBtnBuscar")) return;
    const tira = el("tab-inicio") && el("tab-inicio").parentElement;
    if (!tira || !tira.parentElement) return;
    tira.parentElement.insertAdjacentHTML("afterbegin", `
      <button type="button" id="anandaBtnBuscar" onclick="anandaBuscarTodo()"
        class="w-full mb-2 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 text-xs flex items-center gap-2 hover:border-zinc-700">
        <i data-lucide="search" class="w-3.5 h-3.5"></i> Buscar artículo, bobina, cliente o pedido…
      </button>`);
    try { safeIcons(); } catch (e) {}
  }

  /* ======================= presupuestos ======================= */

  const presus = () => (state.settings.presupuestos = state.settings.presupuestos || []);

  function numeroPresu() {
    const año = hoyStr().slice(0, 4);
    const delAño = presus().filter(p => String(p.numero || "").startsWith(año));
    return `${año}-${String(delAño.length + 1).padStart(3, "0")}`;
  }

  function totalPresu(p) {
    const items = (p.items || []).reduce((a, i) => a + n(i.precio) * n(i.cant), 0);
    const desc = Math.round(items * pct(p.descPct)) / 100;
    const envio = p.entrega === "envio" ? n(p.envioCobrado) : 0;
    return { items, desc, envio, total: Math.round(items - desc + envio) };
  }

  window.anandaPresupuesto = function (id) {
    const p = id ? presus().find(x => x.id === id) : null;
    window.__presu = p ? JSON.parse(JSON.stringify(p)) : {
      id: uid("PRE"), numero: numeroPresu(), fecha: hoyStr(), cliente: "", tel: "",
      items: [], descPct: 0, validezDias: 15, plazoDias: 7,
      entrega: "local", envioCobrado: 0, nota: "", estado: "Borrador"
    };
    dibujarPresu();
  };

  function dibujarPresu() {
    const p = window.__presu;
    const t = totalPresu(p);
    const opciones = state.articles.map(a =>
      `<option value="${esc(a.id)}">${esc(a.name)} — ${pesos(n(a.retailPrice))}</option>`).join("");
    abrirModal(`Presupuesto ${p.numero}`, `
      <div class="grid grid-cols-2 gap-2">
        <div class="col-span-2">
          <label class="text-zinc-400 text-xs">Cliente</label>
          <input id="prCliente" value="${esc(p.cliente)}" list="anandaClientesLista2" placeholder="Nombre"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
          <datalist id="anandaClientesLista2">${clientes().map(c => `<option value="${esc(c.nombre)}"></option>`).join("")}</datalist>
        </div>
        <div class="col-span-2">
          <label class="text-zinc-400 text-xs">WhatsApp (con 598)</label>
          <input id="prTel" value="${esc(p.tel)}" placeholder="59899123456" class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
      </div>

      <div class="space-y-1.5">
        <p class="text-xs text-zinc-300 font-semibold">Artículos</p>
        ${(p.items || []).length ? p.items.map((i, k) => `
          <div class="flex items-center gap-2 p-2 rounded-xl bg-zinc-900 border border-zinc-800">
            <div class="flex-1 min-w-0">
              <p class="text-xs text-white truncate">${esc(i.nombre)}</p>
              <p class="text-[10px] text-zinc-500">${n(i.cant)} × ${pesos(n(i.precio))} = ${pesos(n(i.cant) * n(i.precio))}</p>
            </div>
            <button onclick="anandaPresuQuitar(${k})" class="px-2 py-1 rounded-lg bg-zinc-800 text-rose-400 text-[11px]">Quitar</button>
          </div>`).join("")
          : `<p class="text-[11px] text-zinc-500">Todavía no agregaste nada.</p>`}
        <div class="grid grid-cols-5 gap-1.5 items-end">
          <select id="prArt" class="input-dark col-span-3 px-2 py-2 rounded-xl text-xs">
            <option value="">Elegí un artículo…</option>${opciones}
          </select>
          <input id="prCant" type="number" min="1" value="1" class="input-dark px-2 py-2 rounded-xl text-xs" />
          <button onclick="anandaPresuAgregar()" class="py-2 rounded-xl ananda-gradient text-white text-xs font-bold">+</button>
        </div>
        <div class="grid grid-cols-5 gap-1.5 items-end">
          <input id="prLibreNom" placeholder="O algo a medida…" class="input-dark col-span-3 px-2 py-2 rounded-xl text-xs" />
          <input id="prLibrePre" type="number" min="0" placeholder="$" class="input-dark px-2 py-2 rounded-xl text-xs" />
          <button onclick="anandaPresuLibre()" class="py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">+</button>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="text-zinc-400 text-xs">Descuento %</label>
          <input id="prDesc" type="number" min="0" max="90" value="${n(p.descPct)}" oninput="anandaPresuRecalcular()"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
        <div>
          <label class="text-zinc-400 text-xs">Listo en (días)</label>
          <input id="prPlazo" type="number" min="1" value="${n(p.plazoDias) || 7}" class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
        <div>
          <label class="text-zinc-400 text-xs">Vale por (días)</label>
          <input id="prValidez" type="number" min="1" value="${n(p.validezDias) || 15}" class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
        <div>
          <label class="text-zinc-400 text-xs">Entrega</label>
          <select id="prEntrega" onchange="anandaPresuRecalcular()" class="input-dark w-full px-3 py-2 rounded-xl mt-1">
            <option value="local" ${p.entrega !== "envio" ? "selected" : ""}>Retira en el taller</option>
            <option value="envio" ${p.entrega === "envio" ? "selected" : ""}>Se lo envío</option>
          </select>
        </div>
        <div id="prEnvioCaja" class="col-span-2 ${p.entrega === "envio" ? "" : "hidden"}">
          <label class="text-zinc-400 text-xs">Envío que le cobro</label>
          <input id="prEnvio" type="number" min="0" value="${n(p.envioCobrado)}" oninput="anandaPresuRecalcular()"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
        <div class="col-span-2">
          <label class="text-zinc-400 text-xs">Nota</label>
          <input id="prNota" value="${esc(p.nota)}" placeholder="Ej: colores a elección del cliente"
            class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
        </div>
      </div>

      <div id="prResumen" class="bg-zinc-900/60 rounded-xl p-3 text-xs space-y-1">
        <div class="flex justify-between"><span class="text-zinc-400">Artículos</span><span>${pesos(t.items)}</span></div>
        <div class="flex justify-between text-amber-300"><span>Descuento</span><span>− ${pesos(t.desc)}</span></div>
        <div class="flex justify-between text-sky-300"><span>Envío</span><span>${pesos(t.envio)}</span></div>
        <div class="flex justify-between text-emerald-400 text-sm pt-1 border-t border-zinc-800"><span>Total</span><strong>${pesos(t.total)}</strong></div>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>
       <button onclick="anandaPresuGuardar()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-100 text-xs font-bold">Guardar</button>
       <button onclick="anandaPresuMandar()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar y mandar</button>`);
  }

  function leerPresu() {
    const p = window.__presu;
    p.cliente = String((el("prCliente") || {}).value || "").trim();
    p.tel = String((el("prTel") || {}).value || "").replace(/\D/g, "");
    p.descPct = pct((el("prDesc") || {}).value);
    p.plazoDias = Math.max(1, n((el("prPlazo") || {}).value) || 7);
    p.validezDias = Math.max(1, n((el("prValidez") || {}).value) || 15);
    p.entrega = (el("prEntrega") || {}).value === "envio" ? "envio" : "local";
    p.envioCobrado = p.entrega === "envio" ? Math.max(0, n((el("prEnvio") || {}).value)) : 0;
    p.nota = String((el("prNota") || {}).value || "").trim();
    return p;
  }

  window.anandaPresuRecalcular = function () {
    leerPresu();
    const caja = el("prEnvioCaja");
    if (caja) caja.classList.toggle("hidden", window.__presu.entrega !== "envio");
    const t = totalPresu(window.__presu);
    const r = el("prResumen");
    if (r) r.innerHTML = `
      <div class="flex justify-between"><span class="text-zinc-400">Artículos</span><span>${pesos(t.items)}</span></div>
      <div class="flex justify-between text-amber-300"><span>Descuento</span><span>− ${pesos(t.desc)}</span></div>
      <div class="flex justify-between text-sky-300"><span>Envío</span><span>${pesos(t.envio)}</span></div>
      <div class="flex justify-between text-emerald-400 text-sm pt-1 border-t border-zinc-800"><span>Total</span><strong>${pesos(t.total)}</strong></div>`;
  };

  window.anandaPresuAgregar = function () {
    leerPresu();
    const id = (el("prArt") || {}).value;
    const a = state.articles.find(x => x.id === id);
    if (!a) return aviso("Elegí un artículo de la lista.", "⚠️");
    const cant = Math.max(1, parseInt((el("prCant") || {}).value) || 1);
    window.__presu.items.push({ articleId: a.id, nombre: a.name, cant, precio: getUnitTierPrice(a, cant) });
    dibujarPresu();
  };

  window.anandaPresuLibre = function () {
    leerPresu();
    const nom = String((el("prLibreNom") || {}).value || "").trim();
    const pre = n((el("prLibrePre") || {}).value);
    if (!nom || pre <= 0) return aviso("Poné un nombre y un precio.", "⚠️");
    window.__presu.items.push({ nombre: nom, cant: 1, precio: pre });
    dibujarPresu();
  };

  window.anandaPresuQuitar = function (k) {
    leerPresu();
    window.__presu.items.splice(k, 1);
    dibujarPresu();
  };

  window.anandaPresuGuardar = function (callado) {
    const p = leerPresu();
    if (!p.items.length) { aviso("Agregá al menos un artículo.", "⚠️"); return false; }
    if (!p.cliente) { aviso("Poné el nombre del cliente.", "⚠️"); return false; }
    const L = presus();
    const i = L.findIndex(x => x.id === p.id);
    const guardado = JSON.parse(JSON.stringify(p));
    if (i >= 0) L[i] = guardado; else L.unshift(guardado);
    if (L.length > 200) L.length = 200;
    persistState();
    if (!callado) { cerrarModalT(); aviso(`Presupuesto ${p.numero} guardado.`, "📄"); try { pintarPresus(); } catch (e) {} }
    return true;
  };

  function textoPresu(p) {
    const t = totalPresu(p);
    const vence = new Date(new Date(p.fecha + "T12:00:00").getTime() + n(p.validezDias) * 86400000)
      .toISOString().slice(0, 10);
    const L = [`*Presupuesto ${p.numero}* — Creaciones Ananda`, `Para: ${p.cliente}`, `Fecha: ${p.fecha}`, ""];
    p.items.forEach(i => L.push(`• ${i.nombre} — ${n(i.cant)} × $${Math.round(n(i.precio))} = $${Math.round(n(i.cant) * n(i.precio))}`));
    L.push("");
    if (t.desc > 0) L.push(`Descuento: −$${Math.round(t.desc)}`);
    L.push(p.entrega === "envio" ? `Envío: $${Math.round(t.envio)}` : `Retira en el taller (sin costo de envío)`);
    L.push(`*TOTAL: $${t.total} UYU*`);
    L.push("");
    L.push(`Listo en ${n(p.plazoDias)} día(s) hábiles desde la seña.`);
    L.push(`Este presupuesto vale hasta el ${vence}.`);
    if (p.nota) L.push(p.nota);
    L.push("");
    L.push(`Catálogo: ${urlTienda()}`);
    L.push(`Instagram: instagram.com/${IG_USER}`);
    return L.join("\n");
  }

  window.anandaPresuMandar = function () {
    if (!window.anandaPresuGuardar(true)) return;
    const p = window.__presu;
    const txt = textoPresu(p);
    cerrarModalT();
    setTimeout(() => {
      abrirModal(`Mandar el presupuesto ${p.numero}`, `
        <textarea id="prTexto" rows="14" class="input-dark w-full px-3 py-2 rounded-xl text-[11px] leading-relaxed">${esc(txt)}</textarea>
        <div class="grid grid-cols-2 gap-2">
          <button onclick="anandaPresuWhats('${esc(p.id)}')" class="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">WhatsApp</button>
          <button onclick="anandaPresuCorreo()" class="py-2.5 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">Correo</button>
          <button onclick="anandaPresuCopiar()" class="py-2.5 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">Copiar</button>
          <button onclick="anandaPresuAPedido('${esc(p.id)}')" class="py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold">Me lo aprobó</button>
        </div>
        <p class="text-[10px] text-zinc-500">"Me lo aprobó" lo pasa a pedidos con todo cargado: cliente, cantidades, precio con descuento y la forma de entrega.</p>`,
        `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
    }, 120);
  };

  const leerPT = () => ((el("prTexto") || {}).value || "");

  window.anandaPresuWhats = function (id) {
    const p = presus().find(x => x.id === id) || {};
    window.open("https://wa.me/" + String(p.tel || "").replace(/\D/g, "") + "?text=" + encodeURIComponent(leerPT()), "_blank", "noopener");
  };
  window.anandaPresuCorreo = function () {
    window.open("mailto:?subject=" + encodeURIComponent("Presupuesto — Creaciones Ananda.uy")
      + "&body=" + encodeURIComponent(textoPlano(leerPT())), "_blank");
  };
  window.anandaPresuCopiar = async function () {
    try { await navigator.clipboard.writeText(leerPT()); aviso("Presupuesto copiado.", "📋"); }
    catch (e) { const c = el("prTexto"); if (c) { c.focus(); c.select(); } aviso("Copialo con Ctrl+C.", "ℹ️"); }
  };

  window.anandaPresuAPedido = function (id) {
    const p = presus().find(x => x.id === id);
    if (!p) return;
    if (p.estado === "Aprobado") return aviso("Ese presupuesto ya se pasó a pedidos.", "ℹ️");
    const t = totalPresu(p);
    const factor = t.items > 0 ? (t.items - t.desc) / t.items : 1;
    const hoy = hoyStr();
    const entregaEl = new Date(Date.now() + n(p.plazoDias) * 86400000).toISOString().slice(0, 10);
    p.items.forEach((i, k) => {
      const bruto = n(i.cant) * n(i.precio);
      const cobrado = Math.round(bruto * factor);
      const art = i.articleId ? state.articles.find(a => a.id === i.articleId) : null;
      const o = {
        id: uid("PED"), date: hoy, dueDate: entregaEl, client: p.cliente,
        articleId: i.articleId || "", articleName: i.nombre, qty: n(i.cant),
        total: cobrado + (k === 0 ? t.envio : 0),
        listTotal: bruto + (k === 0 ? t.envio : 0),
        discount: Math.max(0, bruto - cobrado),
        discountPct: n(p.descPct),
        unitCost: art ? Math.round(costoUnit(art) * 100) / 100 : 0,
        status: "En Producción",
        nota: `Del presupuesto ${p.numero}`, presupuestoId: p.id
      };
      aplicarEntrega(o, k === 0
        ? { entrega: p.entrega, envioCobrado: t.envio, envioCosto: 0 }
        : { entrega: p.entrega });
      state.orders.unshift(o);
      if (art) art.stock = Math.max(0, n(art.stock) - n(i.cant));
    });
    p.estado = "Aprobado";
    p.aprobadoEl = hoy;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    try { pintarPresus(); } catch (e) {}
    aviso(`${p.items.length} pedido(s) creados desde el presupuesto ${p.numero}. Revisá el costo del envío.`, "✅");
  };

  window.anandaPresuBorrar = function (id) {
    const L = presus();
    const i = L.findIndex(x => x.id === id);
    if (i < 0) return;
    if (!confirm(`¿Borrar el presupuesto ${L[i].numero}? No se puede deshacer.`)) return;
    L.splice(i, 1);
    persistState();
    pintarPresus();
    aviso("Presupuesto borrado.", "🗑️");
  };

  function pintarPresus() {
    const caja = el("anandaPresus");
    if (!caja) return;
    const L = presus();
    caja.innerHTML = `
      <div class="card-dark rounded-2xl p-4 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-bold text-white flex items-center gap-2">
              <i data-lucide="file-text" class="w-4 h-4 text-emerald-400"></i> Presupuestos
            </h3>
            <p class="text-[11px] text-zinc-400 mt-1">Lo que le pasás al cliente antes de que te diga que sí.</p>
          </div>
          <button onclick="anandaPresupuesto()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Nuevo</button>
        </div>
        ${!L.length ? `<p class="text-[11px] text-zinc-500 py-2">Todavía no hiciste ninguno.</p>`
          : `<div class="space-y-1.5 max-h-80 overflow-y-auto">${L.map(p => {
              const t = totalPresu(p);
              const ap = p.estado === "Aprobado";
              return `
              <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center gap-2">
                <div class="flex-1 min-w-0">
                  <p class="text-xs text-white font-semibold truncate">${esc(p.numero)} · ${esc(p.cliente || "Sin cliente")}</p>
                  <p class="text-[10px] text-zinc-500">${esc(p.fecha)} · ${(p.items || []).length} ítem(s) · ${pesos(t.total)}
                    <span class="ml-1 px-1.5 py-0.5 rounded ${ap ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-700/40 text-zinc-300"}">${esc(p.estado || "Borrador")}</span></p>
                </div>
                <button onclick="anandaPresupuesto('${esc(p.id)}')" class="px-2 py-1 rounded-lg bg-zinc-800 text-zinc-200 text-[11px] font-bold">Abrir</button>
                <button onclick="anandaPresuBorrar('${esc(p.id)}')" class="px-2 py-1 rounded-lg bg-zinc-800 text-rose-400 text-[11px]">×</button>
              </div>`; }).join("")}</div>`}
      </div>`;
    try { safeIcons(); } catch (e) {}
  }

  function cajaPresus() {
    if (el("anandaPresus")) return pintarPresus();
    const ref = el("ordersListContainer");
    const panel = el("panel-orders");
    if (panel) {
      panel.insertAdjacentHTML("afterbegin", `<div id="anandaPresus" class="mb-4"></div>`);
      pintarPresus();
    } else if (ref && ref.parentElement) {
      ref.parentElement.insertAdjacentHTML("beforebegin", `<div id="anandaPresus" class="mb-4"></div>`);
      pintarPresus();
    }
  }

  /* ======================= receta y consumo de material =======================
     art.receta        = [{filId, etiqueta, gramos}]   gramos POR UNIDAD
     art.insumosReceta = [{supId, nombre, cant}]       cantidad POR UNIDAD
     state.settings.consumos = historial de descuentos, con deshacer           */

  const etiBob = f => `${f.brand || ""} ${f.type || ""} ${f.variant || ""} ${f.color || ""}`
    .replace(/\s+/g, " ").trim();

  const bobOpts = sel => state.filaments.map(f =>
    `<option value="${esc(f.id)}"${f.id === sel ? " selected" : ""}>${esc(etiBob(f))} — quedan ${Math.round(n(f.remainingGrams))}g</option>`).join("");

  const supOpts = sel => state.supplies.map(s =>
    `<option value="${esc(s.id)}"${s.id === sel ? " selected" : ""}>${esc(s.name)} — quedan ${n(s.qty)}</option>`).join("");

  const recetaDe = a => (Array.isArray(a.receta) ? a.receta : []).filter(r => n(r.gramos) > 0);
  const insuDe = a => (Array.isArray(a.insumosReceta) ? a.insumosReceta : []).filter(r => n(r.cant) > 0);

  // junta filas repetidas de la misma bobina
  function juntarFil(filas) {
    const m = {};
    filas.forEach(x => {
      m[x.filId] = m[x.filId] || { filId: x.filId, etiqueta: x.etiqueta, gramos: 0 };
      m[x.filId].gramos += n(x.gramos);
    });
    return Object.keys(m).map(k => ({ ...m[k], gramos: Math.round(m[k].gramos * 10) / 10 }));
  }

  function juntarSup(filas) {
    const m = {};
    filas.forEach(x => {
      m[x.supId] = m[x.supId] || { supId: x.supId, nombre: x.nombre, cant: 0 };
      m[x.supId].cant += n(x.cant);
    });
    return Object.keys(m).map(k => ({ ...m[k], cant: Math.round(m[k].cant * 100) / 100 }));
  }

  // si el artículo no tiene receta propia, la deduce de las placas y del filamento del costo
  function recetaEfectiva(art) {
    const r = recetaDe(art);
    if (r.length) return r.map(x => ({ filId: x.filId, etiqueta: x.etiqueta || "", gramos: n(x.gramos) }));
    const { g } = porUnidad(art);
    if (g <= 0) return [];
    const f = filamentoRef(art.costFilamentId);
    return f ? [{ filId: f.id, etiqueta: etiBob(f), gramos: Math.round(g * 10) / 10 }] : [];
  }

  function costoReceta(filas, insumos) {
    let c = 0;
    filas.forEach(x => {
      const f = state.filaments.find(y => y.id === x.filId);
      if (f) c += n(x.gramos) * merma() * porGramo(f);
    });
    insumos.forEach(x => {
      const s = state.supplies.find(y => y.id === x.supId);
      if (s) c += n(x.cant) * n(s.unitCost);
    });
    return c;
  }

  /* ---------- filas de formulario reutilizables ---------- */

  function filaFil(pref, cb, filId, g, unidad) {
    return `<div class="flex items-center gap-1.5 ${pref}-fila">
      <select class="input-dark flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs ${pref}-fil" onchange="${cb}()">${bobOpts(filId)}</select>
      <input type="number" min="0" step="0.1" value="${n(g)}" oninput="${cb}()" class="input-dark w-20 px-2 py-1.5 rounded-lg text-xs text-center ${pref}-g" />
      <span class="text-[11px] text-zinc-500 whitespace-nowrap">${unidad}</span>
      <button type="button" onclick="this.parentElement.remove(); ${cb}();" class="text-rose-400 text-xs px-1">✕</button>
    </div>`;
  }

  function filaSup(pref, cb, supId, c, unidad) {
    return `<div class="flex items-center gap-1.5 ${pref}-ins">
      <select class="input-dark flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs ${pref}-sup" onchange="${cb}()">${supOpts(supId)}</select>
      <input type="number" min="0" step="0.01" value="${n(c)}" oninput="${cb}()" class="input-dark w-20 px-2 py-1.5 rounded-lg text-xs text-center ${pref}-c" />
      <span class="text-[11px] text-zinc-500 whitespace-nowrap">${unidad}</span>
      <button type="button" onclick="this.parentElement.remove(); ${cb}();" class="text-rose-400 text-xs px-1">✕</button>
    </div>`;
  }

  function leerFil(pref) {
    const out = [];
    document.querySelectorAll("." + pref + "-fila").forEach(r => {
      const sel = r.querySelector("." + pref + "-fil"), inp = r.querySelector("." + pref + "-g");
      if (!sel || !inp) return;
      const f = state.filaments.find(x => x.id === sel.value);
      const g = n(inp.value);
      if (f && g > 0) out.push({ filId: f.id, etiqueta: etiBob(f), gramos: Math.round(g * 10) / 10 });
    });
    return juntarFil(out);
  }

  function leerSup(pref) {
    const out = [];
    document.querySelectorAll("." + pref + "-ins").forEach(r => {
      const sel = r.querySelector("." + pref + "-sup"), inp = r.querySelector("." + pref + "-c");
      if (!sel || !inp) return;
      const s = state.supplies.find(x => x.id === sel.value);
      const c = n(inp.value);
      if (s && c > 0) out.push({ supId: s.id, nombre: s.name, cant: Math.round(c * 100) / 100 });
    });
    return juntarSup(out);
  }

  /* ---------- descontar de verdad ---------- */

  function aplicarConsumo(art, unidades, filas, insumos, sumaUnidades) {
    const u = Math.max(1, n(unidades));
    let costo = 0;
    const faltan = [], hechas = [], hechosIns = [];
    filas.forEach(x => {
      const g = Math.round(n(x.gramos) * u * 10) / 10;
      if (g <= 0) return;
      const f = state.filaments.find(y => y.id === x.filId);
      if (!f) { faltan.push(`${x.etiqueta || "una bobina"} ya no está en el stock, no se descontó`); return; }
      const hay = n(f.remainingGrams);
      const usa = Math.round(Math.min(g, hay) * 10) / 10;
      if (usa < g) faltan.push(`${etiBob(f)}: hacían falta ${g}g y había ${Math.round(hay)}g`);
      f.remainingGrams = Math.max(0, Math.round((hay - usa) * 10) / 10);
      costo += usa * porGramo(f);
      if (usa > 0) hechas.push({ filId: f.id, etiqueta: etiBob(f), gramos: usa });
    });
    insumos.forEach(x => {
      const c = Math.round(n(x.cant) * u * 100) / 100;
      if (c <= 0) return;
      const s = state.supplies.find(y => y.id === x.supId);
      if (!s) { faltan.push(`${x.nombre || "un insumo"} ya no está en el stock, no se descontó`); return; }
      const hay = n(s.qty);
      const usa = Math.round(Math.min(c, hay) * 100) / 100;
      if (usa < c) faltan.push(`${s.name}: hacían falta ${c} y había ${hay}`);
      s.qty = Math.max(0, Math.round((hay - usa) * 100) / 100);
      costo += usa * n(s.unitCost);
      if (usa > 0) hechosIns.push({ supId: s.id, nombre: s.name, cant: usa });
    });
    if (sumaUnidades) art.stock = n(art.stock) + u;
    anotarConsumo({
      artId: art.id, art: art.name, unidades: u, filas: hechas, insumos: hechosIns,
      costo: Math.round(costo * 100) / 100, sumoUnidades: !!sumaUnidades
    });
    return { costo, faltan };
  }

  function anotarConsumo(datos) {
    state.settings.consumos = state.settings.consumos || [];
    state.settings.consumos.unshift({ id: uid("CON"), fecha: localDateStr(), ...datos });
    if (state.settings.consumos.length > 300) state.settings.consumos.length = 300;
    persistState();
  }

  const consumos = () => state.settings.consumos || [];

  /* ---------- 1. calculadora: colores extra ---------- */




  function insumosCalc() {
    const out = [];
    document.querySelectorAll(".calc-supply-row").forEach(r => {
      const sel = r.querySelector(".sup-select"), inp = r.querySelector(".sup-qty");
      if (!sel || !inp) return;
      const s = state.supplies.find(x => x.id === sel.value);
      const c = n(inp.value);
      if (s && c > 0) out.push({ supId: s.id, nombre: s.name, cant: Math.round(c * 100) / 100 });
    });
    return juntarSup(out);
  }

  function selectorDescuento() {
    if (el("anandaDescontar")) return;
    const ref = el("artInitialStock");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", `
      <div>
        <label class="block text-xs text-zinc-400 mb-1">¿Descontar el material del stock?</label>
        <select id="anandaDescontar" class="input-dark w-full px-3 py-2 rounded-xl text-sm">
          <option value="no" selected>NO — ya las tenía hechas</option>
          <option value="si">SÍ — las acabo de imprimir</option>
        </select>
        <p class="text-[11px] text-zinc-500 mt-0.5">Con NO no te toca las bobinas ni los insumos.</p>
      </div>`);
  }

  // suma al cálculo el costo de los colores extra

  // guarda la receta en el artículo nuevo y descuenta sólo si lo pediste
  const guardarCalcOriginal = window.saveArticleFromCalc;
  if (typeof guardarCalcOriginal === "function") {
    window.saveArticleFromCalc = async function () {
      let filas = [], insumos = [], quiere = false;
      try {
        filas = recetaCalc();
        insumos = insumosCalc();
        quiere = (el("anandaDescontar") || {}).value === "si";
      } catch (e) {}
      const antes = state.articles.length;
      await guardarCalcOriginal.apply(this, arguments);
      if (state.articles.length <= antes) return;
      const art = state.articles[0];
      if (filas.length) art.receta = filas;
      if (insumos.length) art.insumosReceta = insumos;
      persistState();
      const u = n(art.stock);
      if (!quiere || u <= 0 || (!filas.length && !insumos.length)) {
        if (quiere && u <= 0) aviso("Artículo guardado. No había stock inicial, así que no se descontó nada.", "ℹ️");
        return;
      }
      const r = aplicarConsumo(art, u, filas, insumos, false);
      try { refreshAllUI(); } catch (e) {}
      if (r.faltan.length) aviso("Descontado, pero ojo: " + r.faltan[0], "⚠️");
      else aviso(`Descontado del stock: ${pesos(r.costo)} de material por ${u} unidad(es).`, "📦");
    };
  }

  /* ---------- 2. producir: multicolor, insumos y sin descontar ---------- */

  window.anandaProducir = function (artId) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return;
    const rec = recetaEfectiva(art), ins = insuDe(art);
    if (!rec.length && !ins.length) {
      aviso("Este artículo todavía no tiene receta. Cargale los gramos por color.", "⚠️");
      return window.anandaEditarReceta(artId);
    }
    window.__prodArt = artId;
    const fh = rec.map(r => filaFil("pd", "anandaProdPreview", r.filId, r.gramos, "g/u")).join("");
    const ih = ins.map(x => filaSup("pd", "anandaProdPreview", x.supId, x.cant, "/u")).join("");
    abrirModal(`Producir ${art.name}`, `
      <label class="block"><span class="text-zinc-400">¿Cuántas unidades terminaste?</span>
        <input id="prodUnid" type="number" min="1" value="1" oninput="anandaProdPreview()" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-zinc-300">Filamento por unidad</span>
          <button type="button" onclick="anandaProdColor()" class="text-[11px] text-purple-400 font-semibold">+ Color</button>
        </div>
        <div id="prodFilas" class="space-y-1.5">${fh}</div>
      </div>
      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-zinc-300">Insumos por unidad</span>
          <button type="button" onclick="anandaProdInsumo()" class="text-[11px] text-purple-400 font-semibold">+ Insumo</button>
        </div>
        <div id="prodIns" class="space-y-1.5">${ih}</div>
      </div>
      <label class="flex items-start gap-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-800/60 cursor-pointer">
        <input id="prodNoDesc" type="checkbox" onchange="anandaProdPreview()" class="mt-0.5" />
        <span class="text-[11px] text-amber-200">No descontar el material: estas unidades ya estaban impresas de antes, el filamento se gastó antes de cargarlo acá.</span>
      </label>
      <div id="prodPrev" class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 space-y-0.5"></div>
      <label class="flex items-center gap-2 cursor-pointer"><input id="prodGuardar" type="checkbox" checked />
        <span class="text-[11px] text-zinc-400">Guardar esto como la receta del artículo</span></label>`, `
      <button type="button" onclick="anandaConfirmarProd()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Registrar producción</button>`);
    window.anandaProdPreview();
  };

  window.anandaProdColor = function () {
    if (!state.filaments.length) return aviso("Primero cargá una bobina en Filamentos.", "⚠️");
    const c = el("prodFilas");
    if (c) { c.insertAdjacentHTML("beforeend", filaFil("pd", "anandaProdPreview", "", 0, "g/u")); window.anandaProdPreview(); }
  };

  window.anandaProdInsumo = function () {
    if (!state.supplies.length) return aviso("Primero cargá un insumo en Filamentos e Insumos.", "⚠️");
    const c = el("prodIns");
    if (c) { c.insertAdjacentHTML("beforeend", filaSup("pd", "anandaProdPreview", "", 1, "/u")); window.anandaProdPreview(); }
  };

  window.anandaProdPreview = function () {
    const caja = el("prodPrev");
    if (!caja) return;
    const u = Math.max(1, parseInt((el("prodUnid") || {}).value) || 1);
    const filas = leerFil("pd"), ins = leerSup("pd");
    const noDesc = !!(el("prodNoDesc") || {}).checked;
    const art = state.articles.find(a => a.id === window.__prodArt) || {};
    if (noDesc) {
      caja.innerHTML = `<p class="text-amber-300 font-semibold">Suma ${u} unidad(es) al stock de mercadería y no toca nada más.</p>
        <p class="text-zinc-500">El stock de ${esc(art.name || "")} pasa de ${n(art.stock)} a ${n(art.stock) + u}.</p>`;
      return;
    }
    const lineas = [];
    filas.forEach(x => {
      const f = state.filaments.find(y => y.id === x.filId);
      if (!f) return;
      const g = Math.round(n(x.gramos) * u * 10) / 10;
      const hay = Math.round(n(f.remainingGrams));
      const corto = g > hay;
      lineas.push(`<p class="${corto ? "text-rose-300" : "text-zinc-300"}">− ${g}g de ${esc(etiBob(f))} <span class="text-zinc-500">(quedan ${hay}g${corto ? ", no alcanza" : " → " + Math.round((hay - g) * 10) / 10 + "g"})</span></p>`);
    });
    ins.forEach(x => {
      const s = state.supplies.find(y => y.id === x.supId);
      if (!s) return;
      const c = Math.round(n(x.cant) * u * 100) / 100;
      const corto = c > n(s.qty);
      lineas.push(`<p class="${corto ? "text-rose-300" : "text-zinc-300"}">− ${c} de ${esc(s.name)} <span class="text-zinc-500">(quedan ${n(s.qty)}${corto ? ", no alcanza" : " → " + Math.round((n(s.qty) - c) * 100) / 100})</span></p>`);
    });
    const costo = costoReceta(filas, ins) * u;
    caja.innerHTML = (lineas.join("") || `<p class="text-zinc-500">No hay material cargado para descontar.</p>`) +
      `<p class="pt-1 text-white font-semibold">+${u} unidad(es) al stock · ${pesos(costo)} de material</p>`;
  };

  window.anandaConfirmarProd = function () {
    const art = state.articles.find(a => a.id === window.__prodArt);
    if (!art) return;
    const u = Math.max(1, parseInt((el("prodUnid") || {}).value) || 1);
    const filas = leerFil("pd"), ins = leerSup("pd");
    const noDesc = !!(el("prodNoDesc") || {}).checked;
    if ((el("prodGuardar") || {}).checked) {
      if (filas.length) art.receta = filas; else delete art.receta;
      if (ins.length) art.insumosReceta = ins; else delete art.insumosReceta;
    }
    let r = { costo: 0, faltan: [] };
    if (noDesc) {
      art.stock = n(art.stock) + u;
      anotarConsumo({ artId: art.id, art: art.name, unidades: u, filas: [], insumos: [], costo: 0, sumoUnidades: true, sinDescuento: true });
    } else {
      r = aplicarConsumo(art, u, filas, ins, true);
    }
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    if (r.faltan.length) aviso(`+${u} unid. Ojo: ${r.faltan[0]}`, "⚠️");
    else aviso(noDesc ? `+${u} unid. al stock, sin tocar el material.` : `+${u} unid. y ${pesos(r.costo)} de material descontado.`, "✅");
  };

  // el botón "Fabricar & Descontar" del catálogo pasa al modal nuevo
  window.openFabricateModal = function (artId) { return window.anandaProducir(artId); };

  /* ---------- 3. editar la receta ---------- */

  window.anandaEditarReceta = function (artId) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return;
    if (!state.filaments.length) return aviso("Primero cargá una bobina en Filamentos.", "⚠️");
    window.__recArt = artId;
    const rec = recetaEfectiva(art), ins = insuDe(art);
    const fh = rec.map(r => filaFil("ed", "anandaRecetaPreview", r.filId, r.gramos, "g/u")).join("");
    const ih = ins.map(x => filaSup("ed", "anandaRecetaPreview", x.supId, x.cant, "/u")).join("");
    abrirModal(`Receta de ${art.name}`, `
      <p class="text-zinc-400">Lo que se gasta para hacer UNA unidad. Con esto se descuenta el stock cuando producís.</p>
      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-zinc-300">Filamento por unidad</span>
          <button type="button" onclick="anandaRecetaColor()" class="text-[11px] text-purple-400 font-semibold">+ Color</button>
        </div>
        <div id="recFilas" class="space-y-1.5">${fh}</div>
      </div>
      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-zinc-300">Insumos por unidad</span>
          <button type="button" onclick="anandaRecetaInsumo()" class="text-[11px] text-purple-400 font-semibold">+ Insumo</button>
        </div>
        <div id="recIns" class="space-y-1.5">${ih}</div>
      </div>
      <div id="recPrev" class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300"></div>`, `
      <button type="button" onclick="anandaGuardarReceta()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar receta</button>`);
    window.anandaRecetaPreview();
  };

  window.anandaRecetaColor = function () {
    const c = el("recFilas");
    if (c) { c.insertAdjacentHTML("beforeend", filaFil("ed", "anandaRecetaPreview", "", 0, "g/u")); window.anandaRecetaPreview(); }
  };

  window.anandaRecetaInsumo = function () {
    if (!state.supplies.length) return aviso("Primero cargá un insumo.", "⚠️");
    const c = el("recIns");
    if (c) { c.insertAdjacentHTML("beforeend", filaSup("ed", "anandaRecetaPreview", "", 1, "/u")); window.anandaRecetaPreview(); }
  };

  window.anandaRecetaPreview = function () {
    const caja = el("recPrev");
    if (!caja) return;
    const filas = leerFil("ed"), ins = leerSup("ed");
    const g = filas.reduce((a, x) => a + n(x.gramos), 0);
    caja.innerHTML = `<p>Por unidad: <strong class="text-white">${Math.round(g * 10) / 10}g</strong> en ${filas.length} color(es)${ins.length ? ` y ${ins.length} insumo(s)` : ""}.</p>
      <p class="text-zinc-500">Material: ${pesos(costoReceta(filas, ins))} con la merma de hoy.</p>`;
  };

  window.anandaGuardarReceta = function () {
    const art = state.articles.find(a => a.id === window.__recArt);
    if (!art) return;
    const filas = leerFil("ed"), ins = leerSup("ed");
    if (filas.length) art.receta = filas; else delete art.receta;
    if (ins.length) art.insumosReceta = ins; else delete art.insumosReceta;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso("Receta guardada. No se descontó nada del stock.", "✅");
  };

  function botonReceta() {
    if (el("anandaBtnReceta")) return;
    const ref = el("editArtMaterial") || el("editArtCost");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", `
      <div class="sm:col-span-2">
        <button type="button" id="anandaBtnReceta" onclick="anandaAbrirRecetaDesdeEdicion()"
          class="w-full px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">Receta: gramos por color e insumos</button>
      </div>`);
  }

  window.anandaAbrirRecetaDesdeEdicion = function () {
    const id = (el("editArtId") || {}).value || window.__editArtId;
    try { closeModal("editArticleModal"); } catch (e) {}
    setTimeout(() => window.anandaEditarReceta(id), 120);
  };

  /* ---------- 4. subir el stock a mano: preguntar antes de descontar ---------- */

  function preguntarDescuento(art, dif) {
    const rec = recetaEfectiva(art), ins = insuDe(art);
    const costo = costoReceta(rec, ins) * dif;
    abrirModal("¿Descontamos el material?", `
      <p class="text-zinc-300">Le sumaste <strong class="text-white">${dif} unidad(es)</strong> al stock de ${esc(art.name)}.</p>
      <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-400">
        Si las acabás de imprimir, se descuentan ${rec.length} color(es)${ins.length ? ` y ${ins.length} insumo(s)` : ""} por ${pesos(costo)}.
        Si ya las tenías hechas de antes, no hay que tocar nada: ese filamento se gastó antes de cargarlo acá.
      </div>`, `
      <button type="button" onclick="anandaNoDescontar(${dif})" class="flex-1 px-3 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-bold">Ya las tenía hechas</button>
      <button type="button" onclick="anandaSiDescontar('${esc(art.id)}',${dif})" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Descontar</button>`);
  }

  window.anandaNoDescontar = function (dif) {
    cerrarModalT();
    aviso(`Listo: +${dif} unidad(es) sin tocar el material.`, "👍");
  };

  window.anandaSiDescontar = function (artId, dif) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return cerrarModalT();
    const r = aplicarConsumo(art, dif, recetaEfectiva(art), insuDe(art), false);
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    if (r.faltan.length) aviso("Descontado, pero ojo: " + r.faltan[0], "⚠️");
    else aviso(`Descontado: ${pesos(r.costo)} de material.`, "📦");
  };

  const guardarEdicionReceta = window.saveEditedArticle;
  if (typeof guardarEdicionReceta === "function") {
    window.saveEditedArticle = function () {
      const id = (el("editArtId") || {}).value;
      const prev = state.articles.find(a => a.id === id);
      const antes = prev ? n(prev.stock) : 0;
      guardarEdicionReceta.apply(this, arguments);
      const art = state.articles.find(a => a.id === id);
      if (!art) return;
      const dif = n(art.stock) - antes;
      if (dif > 0 && (recetaEfectiva(art).length || insuDe(art).length)) {
        setTimeout(() => preguntarDescuento(art, dif), 350);
      }
    };
  }

  /* ---------- 5. historial de consumos ---------- */

  window.anandaConsumos = function () {
    const lista = consumos();
    if (!lista.length) return aviso("Todavía no registraste ninguna producción.", "ℹ️");
    const filas = lista.slice(0, 60).map(c => {
      const det = (c.filas || []).map(x => `${x.gramos}g ${esc(x.etiqueta)}`)
        .concat((c.insumos || []).map(x => `${x.cant} ${esc(x.nombre)}`)).join(" · ");
      return `<div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="font-semibold text-white truncate">${esc(c.art || "")} <span class="text-zinc-500 font-normal">· ${esc(c.fecha || "")}</span></p>
            <p class="text-[11px] text-zinc-400">${c.sumoUnidades ? `+${n(c.unidades)} unid.` : `${n(c.unidades)} unid.`} ${c.sinDescuento ? '· <span class="text-amber-300">sin descontar material</span>' : "· " + pesos(c.costo)}</p>
            ${det ? `<p class="text-[11px] text-zinc-500">${det}</p>` : ""}
          </div>
          <button type="button" onclick="anandaDeshacerConsumo('${esc(c.id)}')" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-bold">Deshacer</button>
        </div>
      </div>`;
    }).join("");
    abrirModal(`Producciones y consumos (${lista.length})`, `
      <p class="text-zinc-400">Cada línea es una producción. "Deshacer" devuelve los gramos, los insumos y las unidades al stock.</p>
      <div class="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">${filas}</div>`, "");
  };

  window.anandaDeshacerConsumo = function (id) {
    const lista = consumos();
    const c = lista.find(x => x.id === id);
    if (!c) return;
    try { if (typeof confirmTwice === "function" && !confirmTwice("con-" + id, "deshacer esta producción")) return; } catch (e) {}
    (c.filas || []).forEach(x => {
      const f = state.filaments.find(y => y.id === x.filId);
      if (f) f.remainingGrams = Math.round((n(f.remainingGrams) + n(x.gramos)) * 10) / 10;
    });
    (c.insumos || []).forEach(x => {
      const s = state.supplies.find(y => y.id === x.supId);
      if (s) s.qty = Math.round((n(s.qty) + n(x.cant)) * 100) / 100;
    });
    if (c.sumoUnidades) {
      const a = state.articles.find(y => y.id === c.artId);
      if (a) a.stock = Math.max(0, n(a.stock) - n(c.unidades));
    }
    state.settings.consumos = lista.filter(x => x.id !== id);
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso("Producción deshecha: volvió todo al stock.", "↩️");
  };

  function botonConsumos() {
    if (el("anandaBtnConsumos")) return;
    const ref = el("anandaBtnFalla");
    if (!ref || !ref.parentElement) return;
    ref.insertAdjacentHTML("afterend", `
      <button type="button" id="anandaBtnConsumos" onclick="anandaConsumos()" class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Producciones y consumos</button>`);
  }

  /* ---------- 6. enganches de la receta ---------- */

  // mantiene al día los "quedan Xg" de los selectores ya dibujados
  function refrescarBobOpts() {
    document.querySelectorAll(".rc-fil, .pd-fil, .ed-fil").forEach(s => {
      const v = s.value;
      s.innerHTML = bobOpts(v);
      if (v) s.value = v;
    });
    document.querySelectorAll(".pd-sup, .ed-sup").forEach(s => {
      const v = s.value;
      s.innerHTML = supOpts(v);
      if (v) s.value = v;
    });
  }

  const calcSelectsOriginal = window.populateCalcSelects;
  if (typeof calcSelectsOriginal === "function") {
    window.populateCalcSelects = function () {
      calcSelectsOriginal.apply(this, arguments);
      try { bloqueReceta(); selectorDescuento(); refrescarBobOpts(); } catch (e) {}
    };
  }

  const stockRecetaOriginal = window.renderStockTab;
  if (typeof stockRecetaOriginal === "function") {
    window.renderStockTab = function () {
      stockRecetaOriginal.apply(this, arguments);
      try { botonConsumos(); } catch (e) {}
    };
  }

  const edicionRecetaOriginal = window.openEditArticleModal;
  if (typeof edicionRecetaOriginal === "function") {
    window.openEditArticleModal = function () {
      edicionRecetaOriginal.apply(this, arguments);
      try { botonReceta(); } catch (e) {}
    };
  }

  /* ======================= venta con varios artículos y modo feria =======================
     Una venta = varias líneas de pedido que comparten ventaId y ventaNum.
     Así el balance, las comisiones, los envíos y el CSV siguen funcionando igual,
     pero en la tabla de Ventas se leen como una sola venta.                        */

  const LIM_DESC = v => Math.min(100, Math.max(0, n(v)));

  let BAJO_G = 150;
  try { if (typeof LOW_STOCK_GRAMS === "number") BAJO_G = LOW_STOCK_GRAMS; } catch (e) {}

  function artOpts(sel) {
    return state.articles.map(a =>
      `<option value="${esc(a.id)}"${a.id === sel ? " selected" : ""}>${esc(a.name)} — ${pesos(n(a.retailPrice))} · ${n(a.stock)} en stock</option>`).join("");
  }

  function resumenVenta(lineas, descPct) {
    const p = LIM_DESC(descPct);
    let lista = 0, cobrado = 0, costo = 0, unidades = 0, piezas = 0;
    (lineas || []).forEach(L => {
      const art = state.articles.find(a => a.id === L.artId);
      if (!art) return;
      const q = Math.max(1, Math.round(n(L.qty)));
      const u = n(L.unit) > 0 ? n(L.unit) : getUnitTierPrice(art, q);
      const li = u * q;
      lista += li;
      cobrado += Math.round(li * (100 - p) / 100);
      costo += costoUnit(art) * q;
      unidades += q;
      piezas++;
    });
    return { lista, desc: lista - cobrado, cobrado, costo, margen: cobrado - costo, unidades, piezas, pct: p };
  }

  // crea una venta con varias líneas; devuelve { ventaId, num, lineas }
  function nuevaVenta(d) {
    const lineas = (d.lineas || []).filter(L =>
      state.articles.some(a => a.id === L.artId) && n(L.qty) > 0);
    if (!lineas.length) return null;
    const p = LIM_DESC(d.descPct);
    state.settings.ventaNum = n(state.settings.ventaNum) + 1;
    const num = state.settings.ventaNum;
    const vid = uid("VTA");
    const fecha = d.fecha || localDateStr();
    const estado = d.estado || "Vendido";
    const creadas = [];
    const faltaron = [];
    lineas.forEach((L, i) => {
      const art = state.articles.find(a => a.id === L.artId);
      const q = Math.max(1, Math.round(n(L.qty)));
      const u = n(L.unit) > 0 ? n(L.unit) : getUnitTierPrice(art, q);
      const li = u * q;
      const cobrado = Math.round(li * (100 - p) / 100);
      if (n(art.stock) < q) faltaron.push(`${art.name}: vendiste ${q} y había ${n(art.stock)}`);
      art.stock = Math.max(0, n(art.stock) - q);
      const o = {
        id: uid("PED"), date: fecha, client: String(d.cliente || "").trim() || "Cliente",
        articleId: art.id, articleName: art.name, qty: q,
        total: cobrado, listTotal: li, discount: li - cobrado, discountPct: p,
        unitCost: Math.round(costoUnit(art) * 100) / 100,
        status: estado, ventaId: vid, ventaNum: num
      };
      if (estado === "Vendido") o.soldDate = fecha;
      if (d.vendedorId) o.vendedorId = d.vendedorId;
      if (d.nota) o.nota = String(d.nota).trim();
      if (i === 0 && d.entrega) aplicarEntrega(o, d.entrega); else o.entrega = "local";
      state.orders.unshift(o);
      creadas.push(o);
    });
    persistState();
    return { ventaId: vid, num, lineas: creadas, faltaron };
  }

  const ventaDe = id => state.orders.filter(o => o.ventaId === id);

  /* ---------- A) modal de venta con varios artículos ---------- */

  window.anandaVentaMulti = function () {
    if (!state.articles.length) return aviso("Primero creá un artículo en el catálogo.", "⚠️");
    const nombres = clientes().map(c => `<option value="${esc(c.nombre)}"></option>`).join("");
    abrirModal("Venta con varios artículos", `
      <p class="text-zinc-400">Una sola venta, un cliente, un descuento y un envío. Cada artículo descuenta su stock.</p>
      <div class="grid grid-cols-2 gap-2">
        <label class="block col-span-2"><span class="text-zinc-400 text-xs">Cliente</span>
          <input id="vmCliente" list="vmClientes" placeholder="Nombre" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" />
          <datalist id="vmClientes">${nombres}</datalist></label>
        <label class="block"><span class="text-zinc-400 text-xs">Fecha</span>
          <input id="vmFecha" type="date" value="${localDateStr()}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" /></label>
        <label class="block"><span class="text-zinc-400 text-xs">Estado</span>
          <select id="vmEstado" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1">
            <option value="Vendido" selected>Vendido (ya cobraste)</option>
            <option value="Listo">Listo para entregar</option>
            <option value="En Producción">En Producción</option>
          </select></label>
        <div>${selectVendedor("vmVendedor")}</div>
        <label class="block"><span class="text-zinc-400 text-xs">Descuento %</span>
          <input id="vmDesc" type="number" min="0" max="100" value="0" oninput="anandaVmPreview()" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" /></label>
        ${selectEntrega("vm", "local")}
      </div>
      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-zinc-300">Artículos de esta venta</span>
          <button type="button" onclick="anandaVmArticulo()" class="text-[11px] text-purple-400 font-semibold">+ Artículo</button>
        </div>
        <div id="vmFilas" class="space-y-1.5"></div>
      </div>
      <label class="block"><span class="text-zinc-400 text-xs">Nota (opcional)</span>
        <input id="vmNota" type="text" placeholder="Ej: pasa a buscarlo el sábado" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" /></label>
      <div id="vmResumen" class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] space-y-0.5"></div>`, `
      <button type="button" onclick="anandaVmGuardar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Registrar la venta</button>`);
    // el envío también tiene que mover el resumen
    ["vmModo", "vmCosto", "vmCobro"].forEach(k => {
      const e = el(k);
      if (!e) return;
      e.addEventListener("change", window.anandaVmPreview);
      e.addEventListener("input", window.anandaVmPreview);
    });
    window.anandaVmArticulo();
  };

  window.anandaVmArticulo = function () {
    const c = el("vmFilas");
    if (!c) return;
    const primero = state.articles[0] || {};
    c.insertAdjacentHTML("beforeend", `
      <div class="flex items-center gap-1.5 vm-fila">
        <select class="input-dark flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs vm-art" onchange="anandaVmPrecio(this)">${artOpts(primero.id)}</select>
        <input type="number" min="1" value="1" oninput="anandaVmPreview()" class="input-dark w-12 px-1 py-1.5 rounded-lg text-xs text-center vm-qty" title="Cantidad" />
        <input type="number" min="0" value="${Math.round(n(primero.retailPrice))}" oninput="anandaVmPreview()" class="input-dark w-20 px-2 py-1.5 rounded-lg text-xs text-center vm-unit" title="Precio por unidad" />
        <button type="button" onclick="this.parentElement.remove(); anandaVmPreview();" class="text-rose-400 text-xs px-1">✕</button>
      </div>`);
    window.anandaVmPreview();
  };

  window.anandaVmPrecio = function (sel) {
    const fila = sel.closest(".vm-fila");
    const art = state.articles.find(a => a.id === sel.value);
    if (fila && art) {
      const q = Math.max(1, n(fila.querySelector(".vm-qty").value));
      fila.querySelector(".vm-unit").value = Math.round(getUnitTierPrice(art, q));
    }
    window.anandaVmPreview();
  };

  function lineasVm() {
    const out = [];
    document.querySelectorAll(".vm-fila").forEach(f => {
      const sel = f.querySelector(".vm-art");
      if (!sel) return;
      out.push({ artId: sel.value, qty: n(f.querySelector(".vm-qty").value), unit: n(f.querySelector(".vm-unit").value) });
    });
    return out;
  }

  window.anandaVmPreview = function () {
    const caja = el("vmResumen");
    if (!caja) return;
    const r = resumenVenta(lineasVm(), (el("vmDesc") || {}).value);
    const env = leerEntrega("vm");
    const cobraEnvio = env.entrega === "envio" ? n(env.envioCobrado) : 0;
    const cuestaEnvio = env.entrega === "envio" ? n(env.envioCosto) : 0;
    caja.innerHTML = `
      <div class="flex justify-between"><span class="text-zinc-400">Precio de lista</span><strong class="text-zinc-200">${pesos(r.lista)}</strong></div>
      ${r.desc > 0 ? `<div class="flex justify-between text-amber-300"><span>Descuento ${r.pct}%</span><strong>− ${pesos(r.desc)}</strong></div>` : ""}
      ${cobraEnvio > 0 ? `<div class="flex justify-between text-sky-300"><span>Envío que le cobrás</span><strong>+ ${pesos(cobraEnvio)}</strong></div>` : ""}
      <div class="flex justify-between text-emerald-400 text-sm pt-1 border-t border-zinc-800"><span>Cobrás</span><strong>${pesos(r.cobrado + cobraEnvio)}</strong></div>
      <div class="flex justify-between text-zinc-400"><span>Te cuesta producirlo</span><span>${pesos(r.costo + cuestaEnvio)}</span></div>
      <div class="flex justify-between ${r.margen - cuestaEnvio + cobraEnvio >= 0 ? "text-emerald-300" : "text-rose-400"}"><span>Te queda</span><strong>${pesos(r.margen - cuestaEnvio + cobraEnvio)}</strong></div>
      <p class="text-zinc-500 pt-1">${r.piezas} artículo(s), ${r.unidades} unidad(es).</p>`;
  };

  window.anandaVmGuardar = function () {
    const lineas = lineasVm();
    if (!lineas.length) return aviso("Agregá al menos un artículo.", "⚠️");
    const r = nuevaVenta({
      cliente: (el("vmCliente") || {}).value,
      fecha: (el("vmFecha") || {}).value,
      estado: (el("vmEstado") || {}).value,
      vendedorId: (el("vmVendedor") || {}).value,
      descPct: (el("vmDesc") || {}).value,
      nota: (el("vmNota") || {}).value,
      entrega: leerEntrega("vm"),
      lineas
    });
    if (!r) return aviso("No pude registrar la venta.", "⚠️");
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    const tot = r.lineas.reduce((a, o) => a + n(o.total) + n(o.envioCobrado), 0);
    if (r.faltaron.length) aviso(`Venta #${r.num} cargada. Ojo: ${r.faltaron[0]}`, "⚠️");
    else aviso(`Venta #${r.num}: ${r.lineas.length} artículo(s) por ${pesos(tot)}.`, "💰");
  };

  /* ---------- B) modo feria ---------- */

  const feria = () => {
    if (!state.settings.feria || !Array.isArray(state.settings.feria.lineas)) {
      state.settings.feria = { lineas: [], descPct: 0 };
    }
    return state.settings.feria;
  };

  window.anandaFeria = function () {
    if (!state.articles.length) return aviso("Primero creá un artículo en el catálogo.", "⚠️");
    if (el("anandaFeriaCaja")) return pintarFeria();
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaFeriaCaja" class="fixed inset-0 z-[70] bg-zinc-950 flex flex-col">
        <div class="flex items-center gap-2 p-3 border-b border-zinc-800 shrink-0">
          <div class="flex-1 min-w-0">
            <p class="text-white font-bold text-sm">Modo feria</p>
            <p id="feriaSub" class="text-[11px] text-zinc-500"></p>
          </div>
          <button type="button" onclick="anandaFeriaVaciar()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold">Vaciar</button>
          <button type="button" onclick="anandaFeriaCerrar()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold">Salir</button>
        </div>
        <div id="feriaGrid" class="flex-1 overflow-y-auto p-3 grid grid-cols-2 sm:grid-cols-3 gap-2 content-start"></div>
        <div id="feriaCarro" class="max-h-[32vh] overflow-y-auto px-3 space-y-1.5 shrink-0"></div>
        <div id="anandaFeriaPie" class="p-3 border-t border-zinc-800 space-y-2 shrink-0">
          <div class="flex items-center gap-2">
            <span class="text-[11px] text-zinc-400">Descuento</span>
            ${[0, 10, 15, 20].map(p => `<button type="button" onclick="anandaFeriaDesc(${p})" class="feria-desc px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 text-xs font-bold" data-p="${p}">${p}%</button>`).join("")}
          </div>
          <div id="feriaTotal" class="text-right"></div>
          <button type="button" onclick="anandaFeriaCobrar()" class="w-full py-3.5 rounded-2xl ananda-gradient text-white font-extrabold text-base">Cobrar</button>
        </div>
      </div>`);
    pintarFeria();
    try { anandaRevisarModales(); } catch (e) {}
  };

  window.anandaFeriaCerrar = function () {
    const c = el("anandaFeriaCaja");
    if (c) c.remove();
    try { anandaRevisarModales(); } catch (e) {}
    try { refreshAllUI(); } catch (e) {}
  };

  window.anandaFeriaDesc = function (p) {
    feria().descPct = LIM_DESC(p);
    persistState();
    pintarFeria();
  };

  window.anandaFeriaVaciar = function () {
    feria().lineas = [];
    feria().descPct = 0;
    persistState();
    pintarFeria();
  };

  window.anandaFeriaSumar = function (artId, delta) {
    const f = feria();
    const i = f.lineas.findIndex(L => L.artId === artId);
    if (i < 0) {
      if (delta > 0) {
        const art = state.articles.find(a => a.id === artId);
        f.lineas.push({ artId, qty: 1, unit: Math.round(getUnitTierPrice(art, 1)) });
      }
    } else {
      f.lineas[i].qty = n(f.lineas[i].qty) + delta;
      if (f.lineas[i].qty <= 0) f.lineas.splice(i, 1);
    }
    persistState();
    pintarFeria();
  };

  function pintarFeria() {
    const caja = el("anandaFeriaCaja");
    if (!caja) return;
    const f = feria();
    const orden = state.articles.slice().sort((a, b) => n(b.stock) - n(a.stock));
    el("feriaGrid").innerHTML = orden.map(a => {
      const enCarro = (f.lineas.find(L => L.artId === a.id) || {}).qty || 0;
      const sin = n(a.stock) <= 0;
      return `<button type="button" onclick="anandaFeriaSumar('${esc(a.id)}',1)"
        class="relative p-3 rounded-2xl border text-left ${enCarro ? "border-purple-500 bg-purple-950/40" : "border-zinc-800 bg-zinc-900"} active:scale-95 transition">
        ${enCarro ? `<span class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full ananda-gradient text-white text-xs font-bold flex items-center justify-center">${enCarro}</span>` : ""}
        <p class="text-white font-bold text-sm leading-tight pr-7">${esc(a.name)}</p>
        <p class="feria-precio text-emerald-400 font-extrabold text-base mt-1">${pesos(n(a.retailPrice))}</p>
        <p class="text-[10px] ${sin ? "text-rose-400" : "text-zinc-500"} mt-0.5">${sin ? "sin stock" : n(a.stock) + " en stock"}</p>
      </button>`;
    }).join("") || `<p class="text-zinc-500 text-xs col-span-full">No hay artículos en el catálogo.</p>`;

    el("feriaCarro").innerHTML = f.lineas.map(L => {
      const a = state.articles.find(x => x.id === L.artId);
      if (!a) return "";
      return `<div class="flex items-center gap-2 p-2 rounded-xl bg-zinc-900 border border-zinc-800">
        <span class="flex-1 min-w-0 text-xs text-zinc-200 truncate">${esc(a.name)}</span>
        <button type="button" onclick="anandaFeriaSumar('${esc(a.id)}',-1)" class="btn-cuad w-10 h-10 rounded-lg bg-zinc-800 text-white font-bold text-lg">−</button>
        <span class="w-7 text-center text-white font-bold text-base">${n(L.qty)}</span>
        <button type="button" onclick="anandaFeriaSumar('${esc(a.id)}',1)" class="btn-cuad w-10 h-10 rounded-lg bg-zinc-800 text-white font-bold text-lg">+</button>
        <span class="w-20 text-right text-xs text-emerald-400 font-bold">${pesos(n(L.unit) * n(L.qty))}</span>
      </div>`;
    }).join("");

    const r = resumenVenta(f.lineas, f.descPct);
    el("feriaSub").textContent = r.piezas
      ? `${r.piezas} artículo(s), ${r.unidades} unidad(es)`
      : "Tocá un artículo para empezar la venta";
    el("feriaTotal").innerHTML = r.desc > 0
      ? `<span class="text-[11px] text-zinc-500 line-through mr-2">${pesos(r.lista)}</span>
         <span class="text-2xl font-extrabold text-emerald-400">${pesos(r.cobrado)}</span>
         <div class="text-[11px] text-amber-300">− ${pesos(r.desc)} de descuento</div>`
      : `<span class="text-2xl font-extrabold text-emerald-400">${pesos(r.cobrado)}</span>`;
    caja.querySelectorAll(".feria-desc").forEach(b => {
      const act = n(b.dataset.p) === LIM_DESC(f.descPct);
      b.className = "feria-desc px-2.5 py-1.5 rounded-lg text-xs font-bold " +
        (act ? "ananda-gradient text-white" : "bg-zinc-800 text-zinc-300");
    });
  }

  window.anandaFeriaCobrar = function () {
    const f = feria();
    if (!f.lineas.length) return aviso("Todavía no cargaste nada.", "⚠️");
    const r = resumenVenta(f.lineas, f.descPct);
    abrirModal("Cobrar la venta", `
      <div class="p-3 rounded-xl bg-zinc-900 border border-zinc-800 text-center">
        <p class="text-[11px] text-zinc-400">Total a cobrar</p>
        <p class="text-3xl font-extrabold text-emerald-400 mt-0.5">${pesos(r.cobrado)}</p>
        <p class="text-[11px] text-zinc-500 mt-1">${r.piezas} artículo(s), ${r.unidades} unidad(es)${r.desc > 0 ? ` · ${pesos(r.desc)} de descuento` : ""}</p>
      </div>
      <label class="block"><span class="text-zinc-400 text-xs">Cliente (opcional)</span>
        <input id="feriaCliente" type="text" placeholder="Venta en feria" class="input-dark w-full px-2.5 py-2 rounded-xl mt-1" /></label>
      <div>${selectVendedor("feriaVendedor")}</div>`, `
      <button type="button" onclick="anandaFeriaConfirmar()" class="flex-1 px-3 py-3 rounded-xl ananda-gradient text-white font-bold">Confirmar</button>`);
  };

  window.anandaFeriaConfirmar = function () {
    const f = feria();
    const r = nuevaVenta({
      cliente: ((el("feriaCliente") || {}).value || "").trim() || "Venta en feria",
      vendedorId: (el("feriaVendedor") || {}).value,
      descPct: f.descPct, estado: "Vendido", nota: "Modo feria",
      entrega: { entrega: "local" },
      lineas: f.lineas
    });
    cerrarModalT();
    if (!r) return aviso("No pude registrar la venta.", "⚠️");
    f.lineas = []; f.descPct = 0;
    persistState();
    pintarFeria();
    const tot = r.lineas.reduce((a, o) => a + n(o.total), 0);
    aviso(`Venta #${r.num} cobrada: ${pesos(tot)}.`, "💰");
  };

  /* ---------- C) lista de compras de reposición ---------- */

  // gramos e insumos que te van a pedir los pedidos que todavía no entregaste
  function comprometido() {
    const pend = state.orders.filter(o => o.status === "En Producción" || o.status === "Listo");
    const fil = {}, sup = {};
    pend.forEach(o => {
      const art = state.articles.find(a => a.id === o.articleId);
      if (!art) return;
      const q = Math.max(1, n(o.qty));
      recetaEfectiva(art).forEach(x => { fil[x.filId] = n(fil[x.filId]) + n(x.gramos) * q; });
      insuDe(art).forEach(x => { sup[x.supId] = n(sup[x.supId]) + n(x.cant) * q; });
    });
    return { fil, sup, pedidos: pend.length };
  }

  function listaCompras() {
    const c = comprometido();
    const bobinas = state.filaments.map(f => {
      const hay = n(f.remainingGrams);
      const pide = Math.round(n(c.fil[f.id]) * 10) / 10;
      const bajo = hay < BAJO_G;
      const falta = Math.max(0, Math.round((pide - hay) * 10) / 10);
      const tam = n(f.initialGrams) || 1000;
      // reponer si no alcanza para lo vendido, o si está en stock bajo
      const cuantas = falta > 0 ? Math.ceil(falta / tam) : (bajo ? 1 : 0);
      return {
        id: f.id, nombre: etiBob(f), hex: f.hex || "", hay, pide, falta, bajo,
        tam, cuantas, precio: n(f.price), costo: cuantas * n(f.price),
        motivo: falta > 0 ? "no alcanza para lo vendido" : (bajo ? "stock bajo" : "")
      };
    }).filter(x => x.cuantas > 0).sort((a, b) => (b.falta - a.falta) || (a.hay - b.hay));

    const insumos = state.supplies.map(s => {
      const hay = n(s.qty);
      const pide = Math.round(n(c.sup[s.id]) * 100) / 100;
      const falta = Math.max(0, Math.round((pide - hay) * 100) / 100);
      const bajo = hay <= 5;
      const cuantos = falta > 0 ? Math.ceil(falta) : (bajo ? Math.max(1, 10 - hay) : 0);
      return {
        id: s.id, nombre: s.name, hay, pide, falta, bajo,
        cuantos, precio: n(s.unitCost), costo: cuantos * n(s.unitCost),
        motivo: falta > 0 ? "no alcanza para lo vendido" : (bajo ? "queda poco" : "")
      };
    }).filter(x => x.cuantos > 0).sort((a, b) => (b.falta - a.falta) || (a.hay - b.hay));

    const total = bobinas.reduce((a, x) => a + x.costo, 0) + insumos.reduce((a, x) => a + x.costo, 0);
    return { bobinas, insumos, total, pedidos: c.pedidos };
  }

  function textoCompras() {
    const L = listaCompras();
    const t = ["*Lista de compras — Creaciones Ananda.uy*", ""];
    if (L.bobinas.length) {
      t.push("*Filamento*");
      L.bobinas.forEach(x => t.push(`• ${x.nombre} — ${x.cuantas} bobina(s) de ${x.tam}g${x.falta > 0 ? ` (faltan ${x.falta}g)` : " (stock bajo)"}`));
      t.push("");
    }
    if (L.insumos.length) {
      t.push("*Insumos*");
      L.insumos.forEach(x => t.push(`• ${x.nombre} — ${x.cuantos} unidad(es)${x.falta > 0 ? ` (faltan ${x.falta})` : " (queda poco)"}`));
      t.push("");
    }
    if (!L.bobinas.length && !L.insumos.length) t.push("No hace falta reponer nada por ahora.");
    else t.push(`Costo estimado: ${pesos(L.total)} con los últimos precios que pagaste.`);
    return t.join("\n");
  }

  window.anandaCompras = function () {
    const L = listaCompras();
    const fil = L.bobinas.map(x => `
      <div class="p-2.5 rounded-xl bg-zinc-900 border ${x.falta > 0 ? "border-rose-800/70" : "border-zinc-800"} flex items-start gap-2">
        <span class="w-4 h-4 rounded-full border border-white/30 shrink-0 mt-0.5" style="background:${esc(x.hex || "#52525b")}"></span>
        <div class="min-w-0 flex-1">
          <p class="text-white font-semibold truncate">${esc(x.nombre)}</p>
          <p class="text-[11px] ${x.falta > 0 ? "text-rose-300" : "text-amber-300"}">${esc(x.motivo)}</p>
          <p class="text-[11px] text-zinc-500">Tenés ${Math.round(x.hay)}g${x.pide > 0 ? ` · los pedidos piden ${x.pide}g` : ""}</p>
        </div>
        <div class="text-right shrink-0">
          <p class="text-white font-bold">${x.cuantas} × ${x.tam}g</p>
          <p class="text-[11px] text-zinc-400">${pesos(x.costo)}</p>
        </div>
      </div>`).join("");
    const ins = L.insumos.map(x => `
      <div class="p-2.5 rounded-xl bg-zinc-900 border ${x.falta > 0 ? "border-rose-800/70" : "border-zinc-800"} flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <p class="text-white font-semibold truncate">${esc(x.nombre)}</p>
          <p class="text-[11px] ${x.falta > 0 ? "text-rose-300" : "text-amber-300"}">${esc(x.motivo)}</p>
          <p class="text-[11px] text-zinc-500">Tenés ${x.hay}${x.pide > 0 ? ` · los pedidos piden ${x.pide}` : ""}</p>
        </div>
        <div class="text-right shrink-0">
          <p class="text-white font-bold">${x.cuantos} u.</p>
          <p class="text-[11px] text-zinc-400">${pesos(x.costo)}</p>
        </div>
      </div>`).join("");
    const vacio = !L.bobinas.length && !L.insumos.length;
    abrirModal("Lista de compras", `
      <p class="text-zinc-400">Sale del stock bajo y de lo que te van a pedir los ${L.pedidos} pedido(s) que todavía no entregaste, según la receta de cada artículo.</p>
      ${vacio ? `<p class="p-3 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-emerald-200">No hace falta reponer nada por ahora.</p>` : `
        ${L.bobinas.length ? `<div class="space-y-1.5"><p class="text-[11px] font-semibold text-zinc-300">Filamento</p>${fil}</div>` : ""}
        ${L.insumos.length ? `<div class="space-y-1.5"><p class="text-[11px] font-semibold text-zinc-300">Insumos</p>${ins}</div>` : ""}
        <div class="flex justify-between p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
          <span class="text-zinc-400">Costo estimado</span>
          <strong class="text-white">${pesos(L.total)}</strong>
        </div>
        <p class="text-[10px] text-zinc-500">Con los últimos precios que cargaste en cada bobina e insumo.</p>`}`,
      vacio ? "" : `
      <button type="button" onclick="anandaComprasWhatsApp()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Mandar por WhatsApp</button>
      <button type="button" onclick="anandaComprasCSV()" class="px-3 py-2.5 rounded-xl bg-zinc-800 text-zinc-200 font-bold">CSV</button>`);
  };

  window.anandaComprasWhatsApp = function () {
    window.open("https://wa.me/?text=" + encodeURIComponent(textoCompras()), "_blank");
  };

  window.anandaComprasCSV = function () {
    const L = listaCompras();
    const f = [["Tipo", "Qué", "Tenés", "Piden los pedidos", "Comprar", "Costo estimado", "Motivo"]];
    L.bobinas.forEach(x => f.push(["Filamento", x.nombre, Math.round(x.hay) + " g", x.pide + " g", x.cuantas + " bobina(s) de " + x.tam + "g", Math.round(x.costo), x.motivo]));
    L.insumos.forEach(x => f.push(["Insumo", x.nombre, x.hay, x.pide, x.cuantos + " u.", Math.round(x.costo), x.motivo]));
    f.push([]); f.push(["", "", "", "", "Total", Math.round(L.total), ""]);
    bajarCSV("lista_compras", f);
  };

  /* ---------- D) botones ---------- */

  function botonCompras() {
    if (el("anandaBtnCompras")) return;
    const ref = el("anandaBtnConsumos") || el("anandaBtnFalla");
    if (!ref) return;
    ref.insertAdjacentHTML("afterend", `
      <button type="button" id="anandaBtnCompras" onclick="anandaCompras()" class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Lista de compras</button>`);
  }

  const stockComprasOriginal = window.renderStockTab;
  if (typeof stockComprasOriginal === "function") {
    window.renderStockTab = function () {
      stockComprasOriginal.apply(this, arguments);
      try { botonCompras(); } catch (e) {}
    };
  }

  /* ======================= qué imprimir ahora =======================
     Los pedidos "En Producción" son los que todavía hay que imprimir.
     Al cargarse el pedido ya se descontó la unidad del stock, así que
     cuando lo imprimís se descuenta el material pero NO se suma al stock. */

  const REPO_UMBRAL = 2;

  function colaImpresion() {
    const hoy = localDateStr();
    const porArt = {};
    state.orders.filter(o => o.status === "En Producción").forEach(o => {
      const art = state.articles.find(a => a.id === o.articleId);
      if (!art) return;
      const g = porArt[art.id] || (porArt[art.id] = { art, unidades: 0, pedidos: [], vence: "" });
      g.unidades += Math.max(1, Math.round(n(o.qty)));
      g.pedidos.push(o);
      if (o.dueDate && (!g.vence || o.dueDate < g.vence)) g.vence = o.dueDate;
    });

    const detalle = (art, unidades) => {
      const rec = recetaEfectiva(art), ins = insuDe(art);
      const placa = (art.plates || [])[0] || null;
      const porCama = placa ? Math.max(1, Math.round(n(placa.units))) : 1;
      const tandas = Math.max(1, Math.ceil(unidades / porCama));
      const horas = placa && n(placa.hours) > 0
        ? Math.round(tandas * n(placa.hours) * 100) / 100
        : Math.round(porUnidad(art).h * unidades * 100) / 100;
      const colores = rec.map(x => {
        const f = state.filaments.find(y => y.id === x.filId);
        const necesita = Math.round(n(x.gramos) * unidades * 10) / 10;
        const hay = f ? n(f.remainingGrams) : 0;
        return {
          filId: x.filId, nombre: f ? etiBob(f) : (x.etiqueta || "una bobina que ya no está"),
          hex: f ? (f.hex || "") : "", necesita, hay,
          falta: Math.max(0, Math.round((necesita - hay) * 10) / 10)
        };
      });
      const insumos = ins.map(x => {
        const s = state.supplies.find(y => y.id === x.supId);
        const necesita = Math.round(n(x.cant) * unidades * 100) / 100;
        const hay = s ? n(s.qty) : 0;
        return {
          supId: x.supId, nombre: s ? s.name : (x.nombre || "un insumo que ya no está"),
          necesita, hay, falta: Math.max(0, Math.round((necesita - hay) * 100) / 100)
        };
      });
      return {
        rec, ins, placa, porCama, tandas, horas, colores, insumos,
        alcanza: colores.every(c => c.falta <= 0) && insumos.every(i => i.falta <= 0),
        sinReceta: !rec.length && !ins.length
      };
    };

    const items = Object.keys(porArt).map(k => {
      const g = porArt[k];
      return { ...g, ...detalle(g.art, g.unidades), atrasado: !!(g.vence && g.vence < hoy) };
    });

    // atrasados primero, después por fecha de entrega, y a igual urgencia juntos por color
    items.sort((a, b) => {
      if (a.atrasado !== b.atrasado) return a.atrasado ? -1 : 1;
      const av = a.vence || "9999-12-31", bv = b.vence || "9999-12-31";
      if (av !== bv) return av.localeCompare(bv);
      return String((a.colores[0] || {}).filId || "").localeCompare(String((b.colores[0] || {}).filId || ""));
    });

    // para tener stock en la tienda, sin pedido de nadie
    const enCola = {};
    items.forEach(x => { enCola[x.art.id] = 1; });
    const reponer = state.articles
      .filter(a => (a.inStockCatalog || a.inGallery) && n(a.stock) <= REPO_UMBRAL && !enCola[a.id])
      .map(a => {
        const falta = Math.max(1, REPO_UMBRAL + 1 - n(a.stock));
        return { art: a, unidades: falta, ...detalle(a, falta) };
      })
      .sort((a, b) => n(a.art.stock) - n(b.art.stock));

    const gramos = {};
    items.forEach(x => x.colores.forEach(c => {
      gramos[c.filId] = gramos[c.filId] || { nombre: c.nombre, hex: c.hex, g: 0, hay: c.hay };
      gramos[c.filId].g = Math.round((gramos[c.filId].g + c.necesita) * 10) / 10;
    }));

    return {
      items, reponer,
      horas: Math.round(items.reduce((a, x) => a + x.horas, 0) * 100) / 100,
      tandas: items.reduce((a, x) => a + x.tandas, 0),
      unidades: items.reduce((a, x) => a + x.unidades, 0),
      atrasados: items.filter(x => x.atrasado).length,
      gramos: Object.keys(gramos).map(k => ({ filId: k, ...gramos[k] })),
      sinMaterial: items.filter(x => !x.alcanza).length
    };
  }

  function horasTexto(h) {
    const t = Math.max(0, n(h));
    const hh = Math.floor(t), mm = Math.round((t - hh) * 60);
    if (hh <= 0) return mm + " min";
    return mm > 0 ? `${hh} h ${mm} min` : `${hh} h`;
  }

  function fichaCola(x, i, repo) {
    const cl = [...new Set(x.pedidos ? x.pedidos.map(o => o.client || "Cliente") : [])].join(", ");
    const col = x.colores.map(c => `
      <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg ${c.falta > 0 ? "bg-rose-950/60 border-rose-800/70" : "bg-zinc-950/70 border-zinc-700/60"} border text-[11px] whitespace-nowrap">
        <span class="w-2.5 h-2.5 rounded-full border border-white/30" style="background:${esc(c.hex || "#52525b")}"></span>
        <strong class="${c.falta > 0 ? "text-rose-300" : "text-zinc-100"}">${c.necesita}g</strong>
        <span class="text-zinc-500">${esc(c.nombre)}</span>
        ${c.falta > 0 ? `<span class="text-rose-400">faltan ${c.falta}g</span>` : ""}
      </span>`).join("");
    const ins = x.insumos.map(s => `
      <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg ${s.falta > 0 ? "bg-rose-950/60 border-rose-800/70" : "bg-zinc-950/70 border-zinc-700/60"} border text-[11px] whitespace-nowrap">
        <strong class="${s.falta > 0 ? "text-rose-300" : "text-zinc-100"}">${s.necesita}</strong>
        <span class="text-zinc-500">${esc(s.nombre)}</span>
        ${s.falta > 0 ? `<span class="text-rose-400">faltan ${s.falta}</span>` : ""}
      </span>`).join("");
    return `
      <div class="p-2.5 rounded-xl bg-zinc-900 border ${x.atrasado ? "border-rose-700" : x.alcanza ? "border-zinc-800" : "border-amber-800/70"} space-y-1.5">
        <div class="flex items-start gap-2">
          <span class="shrink-0 w-6 h-6 rounded-lg ${repo ? "bg-zinc-800 text-zinc-400" : "ananda-gradient text-white"} text-[11px] font-bold flex items-center justify-center">${i + 1}</span>
          <div class="min-w-0 flex-1">
            <p class="text-white font-bold truncate">${esc(x.art.name)}</p>
            <p class="text-[11px] text-zinc-400">
              ${x.unidades} unidad(es)${x.placa ? ` · ${x.tandas} tanda(s) de ${x.porCama} por cama` : ""}
              ${x.horas > 0 ? ` · ${horasTexto(x.horas)}` : ""}
            </p>
            ${repo ? `<p class="text-[11px] text-zinc-500">Te quedan ${n(x.art.stock)} en stock</p>`
                   : `<p class="text-[11px] ${x.atrasado ? "text-rose-300 font-semibold" : "text-zinc-500"}">
                        ${cl ? esc(cl) : "Sin cliente"}${x.vence ? ` · entregar el ${esc(x.vence)}${x.atrasado ? " (atrasado)" : ""}` : " · sin fecha"}</p>`}
          </div>
          <button type="button" onclick="anandaColaImprimi('${esc(x.art.id)}',${repo ? 1 : 0})"
            class="shrink-0 px-2.5 py-2 rounded-xl ${repo ? "bg-zinc-800 text-zinc-200" : "ananda-gradient text-white"} text-[11px] font-bold">Ya lo imprimí</button>
        </div>
        ${x.sinReceta
          ? `<p class="text-[11px] text-amber-300">Sin receta cargada: no sé cuánto filamento lleva. <button type="button" onclick="anandaEditarReceta('${esc(x.art.id)}')" class="underline">Cargarla</button></p>`
          : `<div class="flex flex-wrap gap-1.5">${col}${ins}</div>`}
      </div>`;
  }

  window.anandaCola = function () {
    const C = colaImpresion();
    const res = C.gramos.map(g => `
      <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-950/70 border border-zinc-700/60 text-[11px] whitespace-nowrap">
        <span class="w-2.5 h-2.5 rounded-full border border-white/30" style="background:${esc(g.hex || "#52525b")}"></span>
        <strong class="text-zinc-100">${g.g}g</strong><span class="text-zinc-500">${esc(g.nombre)}</span>
      </span>`).join("");
    abrirModal("Qué imprimir ahora", `
      ${C.items.length ? `
        <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1.5">
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            <span class="text-zinc-400">Para imprimir: <strong class="text-white">${C.unidades} unidad(es)</strong></span>
            <span class="text-zinc-400">Camas: <strong class="text-white">${C.tandas}</strong></span>
            <span class="text-zinc-400">Impresora: <strong class="text-white">${horasTexto(C.horas)}</strong></span>
            ${C.atrasados ? `<span class="text-rose-300 font-semibold">${C.atrasados} atrasado(s)</span>` : ""}
            ${C.sinMaterial ? `<span class="text-amber-300 font-semibold">${C.sinMaterial} sin material suficiente</span>` : ""}
          </div>
          ${res ? `<div class="flex flex-wrap gap-1.5 pt-1 border-t border-zinc-800">${res}</div>` : ""}
        </div>
        <p class="text-[11px] text-zinc-500">En este orden: primero lo atrasado, después por fecha de entrega, y a igual urgencia junto los que usan el mismo color para que no cambies de bobina al aire.</p>
        <div class="space-y-1.5 max-h-[45vh] overflow-y-auto pr-1">${C.items.map((x, i) => fichaCola(x, i, false)).join("")}</div>`
      : `<p class="p-3 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-emerald-200">No tenés nada en producción. Los pedidos que marcás "En Producción" aparecen acá con su orden de impresión.</p>`}
      ${C.reponer.length ? `
        <details class="pt-1">
          <summary class="cursor-pointer text-zinc-300 font-semibold text-[11px] py-1">Para reponer la tienda (${C.reponer.length})</summary>
          <p class="text-[11px] text-zinc-500 mb-1.5">Artículos publicados que te quedaron con ${REPO_UMBRAL} o menos y que nadie pidió todavía. Esto sí suma al stock.</p>
          <div class="space-y-1.5 max-h-[30vh] overflow-y-auto pr-1">${C.reponer.map((x, i) => fichaCola(x, i, true)).join("")}</div>
        </details>` : ""}`, `
      ${C.items.length ? `<button type="button" onclick="anandaColaWhatsApp()" class="flex-1 px-3 py-2.5 rounded-xl bg-zinc-800 text-zinc-200 font-bold">Mandármela por WhatsApp</button>` : ""}`);
  };

  function textoCola() {
    const C = colaImpresion();
    const L = ["*Qué imprimir — Creaciones Ananda.uy*", ""];
    C.items.forEach((x, i) => {
      L.push(`${i + 1}. *${x.art.name}* — ${x.unidades} u.${x.placa ? ` (${x.tandas} cama(s))` : ""}${x.horas > 0 ? ` · ${horasTexto(x.horas)}` : ""}`);
      if (x.vence) L.push(`   entregar el ${x.vence}${x.atrasado ? " (ATRASADO)" : ""}`);
      x.colores.forEach(c => L.push(`   ${c.necesita}g ${c.nombre}${c.falta > 0 ? ` — FALTAN ${c.falta}g` : ""}`));
      x.insumos.forEach(s => L.push(`   ${s.necesita} ${s.nombre}${s.falta > 0 ? ` — FALTAN ${s.falta}` : ""}`));
    });
    if (!C.items.length) L.push("No hay nada en producción.");
    else L.push("", `Total: ${C.unidades} unidad(es), ${C.tandas} cama(s), ${horasTexto(C.horas)} de impresora.`);
    return L.join("\n");
  }

  window.anandaColaWhatsApp = function () {
    window.open("https://wa.me/?text=" + encodeURIComponent(textoCola()), "_blank");
  };

  window.anandaColaImprimi = function (artId, repo) {
    const C = colaImpresion();
    const lista = repo ? C.reponer : C.items;
    const x = lista.find(y => y.art.id === artId);
    if (!x) return aviso("Ese artículo ya no está en la cola.", "ℹ️");
    window.__colaArt = artId;
    window.__colaRepo = !!repo;
    const fh = x.rec.map(r => filaFil("cl", "anandaColaPreview", r.filId, r.gramos, "g/u")).join("");
    const ih = x.ins.map(s => filaSup("cl", "anandaColaPreview", s.supId, s.cant, "/u")).join("");
    abrirModal(`Imprimí ${x.art.name}`, `
      <label class="block"><span class="text-zinc-400">¿Cuántas unidades salieron?</span>
        <input id="clUnid" type="number" min="1" value="${x.unidades}" oninput="anandaColaPreview()" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <div class="space-y-1.5">
        <span class="text-[11px] font-semibold text-zinc-300">Filamento por unidad</span>
        <div id="clFilas" class="space-y-1.5">${fh || '<p class="text-[11px] text-amber-300">Sin receta: no se va a descontar filamento.</p>'}</div>
      </div>
      ${ih ? `<div class="space-y-1.5"><span class="text-[11px] font-semibold text-zinc-300">Insumos por unidad</span>
        <div id="clIns" class="space-y-1.5">${ih}</div></div>` : `<div id="clIns" class="hidden"></div>`}
      <label class="flex items-start gap-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-800/60 cursor-pointer">
        <input id="clNoDesc" type="checkbox" onchange="anandaColaPreview()" class="mt-0.5" />
        <span class="text-[11px] text-amber-200">No descontar el material: ya estaba impreso de antes.</span>
      </label>
      ${repo ? "" : `<label class="flex items-start gap-2 cursor-pointer">
        <input id="clListo" type="checkbox" checked class="mt-0.5" />
        <span class="text-[11px] text-zinc-400">Pasar el/los pedido(s) a "Listo"</span></label>`}
      <div id="clPrev" class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 space-y-0.5"></div>`, `
      <button type="button" onclick="anandaColaConfirmar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Confirmar</button>`);
    window.anandaColaPreview();
  };

  window.anandaColaPreview = function () {
    const caja = el("clPrev");
    if (!caja) return;
    const u = Math.max(1, parseInt((el("clUnid") || {}).value) || 1);
    const filas = leerFil("cl"), ins = leerSup("cl");
    const noDesc = !!(el("clNoDesc") || {}).checked;
    const repo = !!window.__colaRepo;
    if (noDesc) {
      caja.innerHTML = `<p class="text-amber-300">No se toca el material.</p>
        <p class="text-zinc-500">${repo ? `Suma ${u} unidad(es) al stock.` : "El stock no cambia: esas unidades ya estaban reservadas para el pedido."}</p>`;
      return;
    }
    const L = [];
    filas.forEach(x => {
      const f = state.filaments.find(y => y.id === x.filId);
      if (!f) return;
      const g = Math.round(n(x.gramos) * u * 10) / 10;
      const hay = Math.round(n(f.remainingGrams));
      L.push(`<p class="${g > hay ? "text-rose-300" : ""}">− ${g}g de ${esc(etiBob(f))} <span class="text-zinc-500">(quedan ${hay}g${g > hay ? ", no alcanza" : ""})</span></p>`);
    });
    ins.forEach(x => {
      const s = state.supplies.find(y => y.id === x.supId);
      if (!s) return;
      const c = Math.round(n(x.cant) * u * 100) / 100;
      L.push(`<p class="${c > n(s.qty) ? "text-rose-300" : ""}">− ${c} de ${esc(s.name)} <span class="text-zinc-500">(quedan ${n(s.qty)}${c > n(s.qty) ? ", no alcanza" : ""})</span></p>`);
    });
    caja.innerHTML = (L.join("") || `<p class="text-zinc-500">No hay material cargado para descontar.</p>`) +
      `<p class="pt-1 text-white font-semibold">${pesos(costoReceta(filas, ins) * u)} de material${repo ? ` · +${u} al stock` : " · el stock no cambia"}</p>`;
  };

  window.anandaColaConfirmar = function () {
    const art = state.articles.find(a => a.id === window.__colaArt);
    if (!art) return cerrarModalT();
    const u = Math.max(1, parseInt((el("clUnid") || {}).value) || 1);
    const filas = leerFil("cl"), ins = leerSup("cl");
    const noDesc = !!(el("clNoDesc") || {}).checked;
    const repo = !!window.__colaRepo;
    let r = { costo: 0, faltan: [] };
    if (noDesc) {
      if (repo) art.stock = n(art.stock) + u;
      anotarConsumo({
        artId: art.id, art: art.name, unidades: u, filas: [], insumos: [],
        costo: 0, sumoUnidades: !!repo, sinDescuento: true
      });
    } else {
      r = aplicarConsumo(art, u, filas, ins, repo);
    }
    // los pedidos que ya quedaron cubiertos pasan a Listo
    let pasados = 0;
    if (!repo && (el("clListo") || {}).checked) {
      let resta = u;
      state.orders
        .filter(o => o.articleId === art.id && o.status === "En Producción")
        .sort((a, b) => String(a.dueDate || a.date || "").localeCompare(String(b.dueDate || b.date || "")))
        .forEach(o => {
          if (n(o.qty) <= resta) { o.status = "Listo"; resta -= n(o.qty); pasados++; }
        });
      persistState();
    }
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    if (r.faltan.length) return aviso("Anotado, pero ojo: " + r.faltan[0], "⚠️");
    aviso(noDesc
      ? `Anotado sin tocar el material.${pasados ? ` ${pasados} pedido(s) a Listo.` : ""}`
      : `${pesos(r.costo)} de material descontado.${pasados ? ` ${pasados} pedido(s) a Listo.` : ""}`, "🖨️");
  };

  /* ======================= etiquetas y lista de precios para la feria ======================= */

  const MEDIDAS = {
    chica: { nom: "Chica (3 por fila)", cols: 3, qr: 46, nombre: 13, precio: 19 },
    media: { nom: "Mediana (2 por fila)", cols: 2, qr: 64, nombre: 16, precio: 26 },
    grande: { nom: "Grande (1 por fila)", cols: 1, qr: 90, nombre: 21, precio: 34 }
  };

  const etiqConf = () => {
    const c = state.settings.etiquetas || {};
    return {
      medida: MEDIDAS[c.medida] ? c.medida : "chica",
      soloStock: c.soloStock !== false,
      conQR: c.conQR !== false,
      conMedidas: c.conMedidas !== false,
      modo: c.modo === "precios" ? "precios" : "etiquetas"
    };
  };

  window.anandaEtiqSet = function (k, v) {
    const c = etiqConf();
    c[k] = (v === "true") ? true : (v === "false") ? false : v;
    state.settings.etiquetas = c;
    persistState();
    pintarEtiquetas();
  };

  function articulosEtiqueta() {
    const c = etiqConf();
    return state.articles
      .filter(a => (a.inStockCatalog || a.inGallery) && (!c.soloStock || n(a.stock) > 0))
      .sort((a, b) => String(a.category || "").localeCompare(String(b.category || ""), "es")
        || String(a.name).localeCompare(String(b.name), "es"));
  }

  window.anandaEtiquetas = function () {
    if (!state.articles.length) return aviso("Primero creá un artículo en el catálogo.", "⚠️");
    if (el("anandaEtiqCaja")) return pintarEtiquetas();
    if (!el("anandaEtiqEstilo")) {
      const s = document.createElement("style");
      s.id = "anandaEtiqEstilo";
      s.textContent = `
        #anandaEtiqCaja { background:#0a0a0a; }
        #anandaEtiqHoja { background:#ffffff; color:#111111; padding:4mm; }
        .etiq { border:1px dashed #9ca3af; border-radius:3mm; padding:3mm; display:flex; flex-direction:column;
                align-items:center; justify-content:space-between; gap:1.5mm; text-align:center; break-inside:avoid; }
        .etiq-nom { font-weight:800; line-height:1.1; }
        .etiq-det { font-size:9px; color:#4b5563; line-height:1.2; }
        .etiq-pre { font-weight:900; letter-spacing:-0.5px; }
        .etiq-pie { font-size:8px; color:#6b7280; }
        .etiq-qr svg { display:block; }
        #anandaEtiqHoja table { width:100%; border-collapse:collapse; }
        #anandaEtiqHoja th, #anandaEtiqHoja td { border-bottom:1px solid #d1d5db; padding:2mm 1.5mm; font-size:11px; text-align:left; }
        #anandaEtiqHoja th { font-weight:800; border-bottom:2px solid #111827; }
        #anandaEtiqHoja td.num { text-align:right; font-weight:800; white-space:nowrap; }
        @media print {
          body > *:not(#anandaEtiqCaja) { display:none !important; }
          #anandaEtiqCaja { position:static !important; inset:auto !important; background:#fff !important; display:block !important; }
          #anandaEtiqCtrl { display:none !important; }
          #anandaEtiqScroll { overflow:visible !important; max-height:none !important; padding:0 !important; }
          #anandaEtiqHoja { padding:0; }
          @page { size:A4; margin:8mm; }
        }`;
      document.head.appendChild(s);
    }
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaEtiqCaja" class="fixed inset-0 z-[70] flex flex-col">
        <div id="anandaEtiqCtrl" class="p-3 border-b border-zinc-800 space-y-2 shrink-0">
          <div class="flex items-center gap-2">
            <p class="flex-1 text-white font-bold text-sm">Etiquetas para la feria</p>
            <button type="button" onclick="window.print()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Imprimir</button>
            <button type="button" onclick="anandaEtiqCerrar()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold">Cerrar</button>
          </div>
          <div id="anandaEtiqOpts" class="flex flex-wrap gap-2 text-[11px]"></div>
          <p id="anandaEtiqNota" class="text-[10px] text-zinc-500"></p>
        </div>
        <div id="anandaEtiqScroll" class="flex-1 overflow-y-auto p-3">
          <div id="anandaEtiqHoja"></div>
        </div>
      </div>`);
    pintarEtiquetas();
    try { anandaRevisarModales(); } catch (e) {}
  };

  window.anandaEtiqCerrar = function () {
    const c = el("anandaEtiqCaja");
    if (c) c.remove();
    try { anandaRevisarModales(); } catch (e) {}
  };

  function pintarEtiquetas() {
    const caja = el("anandaEtiqHoja");
    if (!caja) return;
    const c = etiqConf();
    const m = MEDIDAS[c.medida];
    const arts = articulosEtiqueta();

    const bot = (k, v, txt, act) => `<button type="button" onclick="anandaEtiqSet('${k}','${v}')"
      class="px-2.5 py-1.5 rounded-lg font-bold ${act ? "ananda-gradient text-white" : "bg-zinc-800 text-zinc-300"}">${txt}</button>`;
    el("anandaEtiqOpts").innerHTML = [
      bot("modo", "etiquetas", "Etiquetas", c.modo === "etiquetas"),
      bot("modo", "precios", "Lista de precios", c.modo === "precios"),
      "<span class='w-2'></span>",
      ...(c.modo === "etiquetas" ? Object.keys(MEDIDAS).map(k => bot("medida", k, MEDIDAS[k].nom, c.medida === k)) : []),
      "<span class='w-2'></span>",
      bot("soloStock", c.soloStock ? "false" : "true", c.soloStock ? "Solo con stock" : "Todo el catálogo", true),
      ...(c.modo === "etiquetas" ? [
        bot("conQR", c.conQR ? "false" : "true", c.conQR ? "Con QR" : "Sin QR", c.conQR),
        bot("conMedidas", c.conMedidas ? "false" : "true", c.conMedidas ? "Con medidas" : "Sin medidas", c.conMedidas)
      ] : [])
    ].join("");
    el("anandaEtiqNota").textContent = c.modo === "etiquetas"
      ? `${arts.length} etiqueta(s). El QR lleva directo a la ficha de ese artículo en tu tienda. Imprimí en papel común y recortá por la línea de puntos.`
      : `${arts.length} artículo(s). Para dejar la lista a la vista en el puesto.`;

    if (!arts.length) {
      caja.innerHTML = `<p style="color:#6b7280;font-size:12px">No hay artículos publicados${c.soloStock ? " con stock" : ""}.</p>`;
      return;
    }

    if (c.modo === "precios") {
      caja.innerHTML = `
        <div style="text-align:center;margin-bottom:4mm">
          <div style="font-size:20px;font-weight:900">Creaciones Ananda.uy</div>
          <div style="font-size:10px;color:#4b5563">Impresión 3D · Montevideo · Lista de precios</div>
        </div>
        <table><thead><tr><th>Artículo</th><th>Medidas</th><th style="text-align:right">Precio</th></tr></thead>
        <tbody>${arts.map(a => `<tr>
          <td><strong>${esc(a.name)}</strong>${a.category ? `<div style="font-size:9px;color:#6b7280">${esc(a.category)}</div>` : ""}</td>
          <td style="font-size:10px;color:#4b5563">${esc([a.dimensions, materialDe(a)].filter(Boolean).join(" · "))}</td>
          <td class="num">${a.priceMode === "quote" ? "a pedido" : pesos(n(a.retailPrice))}</td>
        </tr>`).join("")}</tbody></table>`;
      return;
    }

    const base = urlTienda();
    caja.innerHTML = `<div data-etiq="1" style="display:grid;grid-template-columns:repeat(${m.cols},1fr);gap:3mm">
      ${arts.map(a => {
        const qr = c.conQR ? qrSVG(base + "?art=" + encodeURIComponent(a.code || ""), m.qr) : null;
        const det = c.conMedidas ? [a.dimensions, materialDe(a)].filter(Boolean).join(" · ") : "";
        return `<div class="etiq" style="min-height:${m.qr + 46}px">
          <div class="etiq-nom" style="font-size:${m.nombre}px">${esc(a.name)}</div>
          ${det ? `<div class="etiq-det">${esc(det)}</div>` : ""}
          <div class="etiq-pre" style="font-size:${m.precio}px">${a.priceMode === "quote" ? "a pedido" : pesos(n(a.retailPrice))}</div>
          ${qr ? `<div class="etiq-qr">${qr}</div>` : ""}
          <div class="etiq-pie">Creaciones Ananda.uy${c.conQR ? " · escaneá para ver más" : ""}</div>
        </div>`;
      }).join("")}
    </div>`;
  }

  /* ---------- botones ---------- */

  function botonesCola() {
    if (el("anandaBtnCola")) return;
    const ref = el("anandaPresus") || el("panel-orders");
    if (!ref) return;
    const donde = ref.id === "panel-orders" ? "afterbegin" : "beforebegin";
    ref.insertAdjacentHTML(donde, `
      <div id="anandaBtnCola" class="flex flex-wrap gap-2 mb-2">
        <button type="button" onclick="anandaCola()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Qué imprimir ahora</button>
        <button type="button" onclick="anandaEtiquetas()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">Etiquetas para la feria</button>
      </div>`);
  }

  const pedidosColaOriginal = window.renderOrders;
  if (typeof pedidosColaOriginal === "function") {
    window.renderOrders = function () {
      pedidosColaOriginal.apply(this, arguments);
      try { botonesCola(); } catch (e) {}
    };
  }

  /* ======================= ajustes de tienda, calculadora y fichas ======================= */

  const IG_URL = "https://instagram.com/" + IG_USER;

  let TARIFA_LUZ = 0;
  try { if (typeof INTERNAL_ELECTRIC_RATE_PER_HOUR === "number") TARIFA_LUZ = INTERNAL_ELECTRIC_RATE_PER_HOUR; } catch (e) {}

  const esTaller = () => {
    try { return !!(typeof isAdminView !== "undefined" && isAdminView && typeof currentUser !== "undefined" && currentUser); }
    catch (e) { return false; }
  };

  /* ---------- 1. cabecera y pie de la tienda ---------- */

  function botonInstagram() {
    if (el("anandaIG")) return;
    const ref = el("headerWhatsappLink");
    if (!ref) return;
    ref.insertAdjacentHTML("afterend", `
      <a id="anandaIG" href="${IG_URL}" target="_blank" rel="noopener noreferrer"
        title="Seguinos en Instagram"
        class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-pink-950/70 hover:bg-pink-900/70 border border-pink-700/60 text-xs font-bold text-pink-300 transition">
        <i data-lucide="instagram" class="w-3.5 h-3.5 text-pink-400"></i>
        <span>Instagram</span>
      </a>`);
    try { safeIcons(); } catch (e) {}
  }

  function cabeceraTienda() {
    const taller = esTaller();
    botonInstagram();

    const badge = el("cloudStatusBadge");
    if (badge) badge.style.display = taller ? "" : "none";

    const enc = el("headerWhatsappText");
    if (enc && !taller) enc.textContent = "WhatsApp";

    const pie = el("footerWhatsappText");
    if (pie && !taller && pie.parentElement) pie.parentElement.textContent = "Escribinos por WhatsApp";

    const carro = el("cartWaNumber");
    if (carro && !taller) {
      const b = carro.closest("button");
      if (b) b.innerHTML = 'Enviar por WhatsApp<span id="cartWaNumber" class="hidden"></span>';
      else carro.textContent = "";
    }

    const pieLink = el("footerWhatsappLink");
    if (pieLink && !el("anandaIGPie")) {
      pieLink.insertAdjacentHTML("afterend", `
        <a id="anandaIGPie" href="${IG_URL}" target="_blank" rel="noopener noreferrer"
          class="flex items-center gap-1.5 text-pink-400 hover:text-pink-300 font-semibold">
          <i data-lucide="instagram" class="w-4 h-4"></i><span>@${IG_USER}</span></a>`);
      try { safeIcons(); } catch (e) {}
    }
  }

  const waOriginal = window.updateWhatsAppUI;
  if (typeof waOriginal === "function") {
    window.updateWhatsAppUI = function () {
      waOriginal.apply(this, arguments);
      try { cabeceraTienda(); } catch (e) {}
    };
  }

  const modoOriginal = window.updateModeVisibility;
  if (typeof modoOriginal === "function") {
    window.updateModeVisibility = function () {
      modoOriginal.apply(this, arguments);
      try { cabeceraTienda(); aplicarRol(); } catch (e) {}
    };
  }

  const carritoModalOriginal = window.openCartModal;
  if (typeof carritoModalOriginal === "function") {
    window.openCartModal = function () {
      carritoModalOriginal.apply(this, arguments);
      try { cabeceraTienda(); } catch (e) {}
    };
  }

  /* ---------- 2. calculadora con varios filamentos ---------- */

  // marca · tipo · color · código, que es lo que hace falta para reconocer la bobina
  function opcionBobina(f, sel) {
    const partes = [f.brand, f.type, f.variant, f.color].filter(Boolean).join(" · ");
    const cod = f.code ? " · " + f.code : "";
    return `<option value="${esc(f.id)}"${f.id === sel ? " selected" : ""}>${esc(partes + cod)} — quedan ${Math.round(n(f.remainingGrams))}g</option>`;
  }
  const bobOpts2 = sel => state.filaments.map(f => opcionBobina(f, sel)).join("");

  function filaFilamento(filId, g, h) {
    const t = Math.max(0, n(h));
    const hh = Math.floor(t), mm = Math.round((t - hh) * 60);
    return `<div class="rc-fila rounded-xl border border-zinc-800 bg-zinc-900/40 p-2 space-y-1.5">
      <div class="flex items-center gap-1.5">
        <select class="input-dark flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs rc-fil" onchange="recalculate()">${bobOpts2(filId)}</select>
        <button type="button" onclick="this.closest('.rc-fila').remove(); recalculate();" class="shrink-0 text-rose-400 text-xs px-1" title="Quitar este filamento">✕</button>
      </div>
      <div class="flex items-center gap-1">
        <input type="number" min="0" step="0.1" value="${n(g)}" oninput="recalculate()" class="input-dark w-16 px-1 py-1.5 rounded-lg text-xs text-center rc-g" title="Gramos" />
        <span class="text-[11px] text-zinc-500 mr-1">g</span>
        <input type="number" min="0" step="1" value="${hh}" oninput="recalculate()" class="input-dark w-14 px-1 py-1.5 rounded-lg text-xs text-center rc-h" title="Horas" />
        <span class="text-[11px] text-zinc-500 mr-1">h</span>
        <input type="number" min="0" max="59" step="1" value="${mm}" oninput="recalculate()" class="input-dark w-14 px-1 py-1.5 rounded-lg text-xs text-center rc-m" title="Minutos" />
        <span class="text-[11px] text-zinc-500">min</span>
      </div>
    </div>`;
  }

  window.anandaAgregarColor = function () {
    if (!state.filaments.length) return aviso("Primero cargá una bobina en Filamentos.", "⚠️");
    const cont = el("anandaRecetaFilas");
    if (!cont) return;
    cont.insertAdjacentHTML("beforeend", filaFilamento("", 0, 0));
    try { recalculate(); } catch (e) {}
  };

  // todos los filamentos de la pieza: el principal de arriba más los agregados
  function filamentosCalc() {
    const out = [];
    const prin = state.filaments.find(f => f.id === ((el("calcFilament") || {}).value)) || state.filaments[0];
    const gp = n((el("calcGrams") || {}).value);
    const hp = n((el("calcHours") || {}).value) + n((el("calcMinutes") || {}).value) / 60;
    if (prin && gp > 0) out.push({ filId: prin.id, etiqueta: etiBob(prin), gramos: Math.round(gp * 10) / 10, horas: Math.round(hp * 100) / 100, principal: true });
    document.querySelectorAll(".rc-fila").forEach(r => {
      const sel = r.querySelector(".rc-fil");
      const f = state.filaments.find(x => x.id === (sel || {}).value);
      const g = n((r.querySelector(".rc-g") || {}).value);
      const h = n((r.querySelector(".rc-h") || {}).value) + n((r.querySelector(".rc-m") || {}).value) / 60;
      if (f && (g > 0 || h > 0)) out.push({ filId: f.id, etiqueta: etiBob(f), gramos: Math.round(g * 10) / 10, horas: Math.round(h * 100) / 100 });
    });
    return out;
  }

  // suma los repetidos para la receta guardada
  function recetaCalc() {
    const m = {};
    filamentosCalc().forEach(x => {
      m[x.filId] = m[x.filId] || { filId: x.filId, etiqueta: x.etiqueta, gramos: 0, horas: 0 };
      m[x.filId].gramos += n(x.gramos);
      m[x.filId].horas += n(x.horas);
    });
    return Object.keys(m).map(k => ({
      filId: k, etiqueta: m[k].etiqueta,
      gramos: Math.round(m[k].gramos * 10) / 10,
      horas: Math.round(m[k].horas * 100) / 100
    })).filter(x => x.gramos > 0);
  }

  function bloqueReceta() {
    if (el("anandaReceta")) return;
    const ref = el("calcFilamentTechPreview");
    if (!ref) return;
    ref.insertAdjacentHTML("afterend", `
      <div id="anandaReceta" class="mt-2 p-2.5 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-zinc-300">Otros filamentos de esta pieza</span>
          <span class="flex items-center gap-2.5">
            <button type="button" id="anandaBtnCero" onclick="anandaResetCalc()" class="text-[11px] text-zinc-400 hover:text-white font-semibold" title="Dejar en cero gramos, horas, filamentos extra e insumos">Arrancar de cero</button>
            <button type="button" onclick="anandaAgregarColor()" class="text-[11px] text-purple-400 hover:text-purple-300 font-semibold">+ Agregar filamento</button>
          </span>
        </div>
        <div id="anandaRecetaFilas" class="space-y-1.5"></div>
        <p class="text-[11px] text-zinc-500">El de arriba es el principal, con los gramos y las horas de más abajo. Acá sumás cada filamento extra con sus propios gramos y horas.</p>
        <div id="anandaRecetaTotal" class="pt-2 border-t border-zinc-800/80 text-[11px] space-y-1"></div>
        <button type="button" onclick="anandaDescontarCalc()" class="w-full py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">Descontar del stock</button>
      </div>`);
  }

  function pintarTotalesReceta() {
    const caja = el("anandaRecetaTotal");
    if (!caja) return;
    const fs = filamentosCalc();
    const ins = insumosCalc();
    if (!fs.length) {
      caja.innerHTML = `<p class="text-zinc-500">Cargá los gramos de cada filamento para ver los totales.</p>`;
      return;
    }
    const tipos = new Set(fs.map(x => x.filId)).size;
    const g = Math.round(fs.reduce((a, x) => a + n(x.gramos), 0) * 10) / 10;
    const h = Math.round(fs.reduce((a, x) => a + n(x.horas), 0) * 100) / 100;
    const detalle = fs.map(x => {
      const f = state.filaments.find(y => y.id === x.filId) || {};
      return `<div class="flex items-center gap-1.5">
        <span class="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0" style="background:${esc(f.hex || "#52525b")}"></span>
        <span class="flex-1 min-w-0 truncate text-zinc-300">${esc([f.brand, f.type, f.variant, f.color].filter(Boolean).join(" · "))}${f.code ? ` <span class="text-zinc-600">${esc(f.code)}</span>` : ""}${x.principal ? ' <span class="text-purple-400">principal</span>' : ""}</span>
        <span class="text-zinc-400 whitespace-nowrap">${x.gramos}g · ${horasTexto(x.horas)}</span>
      </div>`;
    }).join("");
    caja.innerHTML = detalle + `
      <div class="flex flex-wrap gap-x-3 gap-y-0.5 pt-1.5 mt-1 border-t border-zinc-800/80 font-semibold">
        <span class="text-zinc-400">Filamentos: <strong class="text-white">${tipos}</strong></span>
        <span class="text-zinc-400">Gramos: <strong class="text-white">${g} g</strong></span>
        <span class="text-zinc-400">Horas: <strong class="text-white">${horasTexto(h)}</strong></span>
        ${ins.length ? `<span class="text-zinc-400">Insumos: <strong class="text-white">${ins.length}</strong></span>` : ""}
      </div>`;
  }

  // el cálculo suma material, luz y máquina de cada filamento extra
  const recalcLote = window.recalculate;
  if (typeof recalcLote === "function") {
    window.recalculate = function () {
      const r = recalcLote.apply(this, arguments) || {};
      let xg = 0, xh = 0, xmat = 0;
      try {
        document.querySelectorAll(".rc-fila").forEach(row => {
          const f = state.filaments.find(x => x.id === row.querySelector(".rc-fil").value);
          const g = n(row.querySelector(".rc-g").value);
          const h = n((row.querySelector(".rc-h") || {}).value) + n((row.querySelector(".rc-m") || {}).value) / 60;
          if (!f) return;
          if (g > 0) { xg += g; xmat += g * merma() * porGramo(f); }
          if (h > 0) xh += h;
        });
      } catch (e) { return r; }
      try { pintarTotalesReceta(); } catch (e) {}
      if (xg <= 0 && xh <= 0) return r;

      const st = state.settings;
      const prin = state.filaments.find(f => f.id === ((el("calcFilament") || {}).value)) || state.filaments[0];
      const matPrin = n((el("calcGrams") || {}).value) * merma() * (prin ? porGramo(prin) : 0);
      const hPrin = n((el("calcHours") || {}).value) + n((el("calcMinutes") || {}).value) / 60;
      const tarifaMaq = n(st.printersMonthlyCost) / (n(st.monthlyHours) || 160);
      const horas = hPrin + xh;
      const luz = horas * TARIFA_LUZ;
      const maq = horas * tarifaMaq;
      const total = n(r.totalCost) + xmat + xh * (TARIFA_LUZ + tarifaMaq);
      const pW = Math.ceil(total * (1 + n((el("calcMarginWholesale") || {}).value) / 100));
      const pR = Math.ceil(total * (1 + n((el("calcMarginRetail") || {}).value) / 100));
      const pC = Math.ceil(pR * (1 + n((el("calcCardFee") || {}).value) / 100));
      const set = (id, v) => { const e2 = el(id); if (e2) e2.textContent = v; };
      set("resTotalHours", horas.toFixed(2));
      set("resMatCost", "$" + Math.round(matPrin + xmat));
      set("resElecCost", "$" + Math.round(luz));
      set("resMachineCost", "$" + Math.round(maq));
      set("resTotalCost", "$" + Math.round(total));
      set("priceWholesale", "$" + pW); set("profWholesale", "$" + Math.round(pW - total));
      set("priceRetail", "$" + pR); set("profRetail", "$" + Math.round(pR - total));
      set("priceCard", "$" + pC);
      return { ...r, totalCost: total, pWholesale: pW, pRetail: pR, pCard: pC,
               rawGrams: n(r.rawGrams) + xg, totalHours: horas };
    };
  }

  // descontar desde la calculadora, sin tener que guardar el artículo
  window.anandaDescontarCalc = function () {
    const filas = recetaCalc(), ins = insumosCalc();
    if (!filas.length && !ins.length) return aviso("Cargá al menos un filamento con sus gramos.", "⚠️");
    window.__descCalc = { filas, ins };
    abrirModal("Descontar del stock", `
      <p class="text-zinc-400">Descuenta los filamentos y los insumos que cargaste acá arriba. No guarda el proyecto, no crea ningún artículo y no suma unidades al catálogo. Sirve para piezas por encargo que no van a stock.</p>
      <label class="block"><span class="text-zinc-400">¿Cuántas piezas imprimiste?</span>
        <input id="dcUnid" type="number" min="1" value="1" oninput="anandaDescCalcPreview()" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <div id="dcPrev" class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 space-y-0.5"></div>`, `
      <button type="button" onclick="anandaDescCalcConfirmar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Descontar</button>`);
    window.anandaDescCalcPreview();
  };

  window.anandaDescCalcPreview = function () {
    const caja = el("dcPrev");
    if (!caja || !window.__descCalc) return;
    const u = Math.max(1, parseInt((el("dcUnid") || {}).value) || 1);
    const { filas, ins } = window.__descCalc;
    const L = [];
    filas.forEach(x => {
      const f = state.filaments.find(y => y.id === x.filId);
      if (!f) return;
      const g = Math.round(n(x.gramos) * u * 10) / 10;
      const hay = Math.round(n(f.remainingGrams));
      L.push(`<p class="${g > hay ? "text-rose-300" : ""}">− ${g}g de ${esc(etiBob(f))} <span class="text-zinc-500">(quedan ${hay}g${g > hay ? ", no alcanza" : ""})</span></p>`);
    });
    ins.forEach(x => {
      const s = state.supplies.find(y => y.id === x.supId);
      if (!s) return;
      const c = Math.round(n(x.cant) * u * 100) / 100;
      L.push(`<p class="${c > n(s.qty) ? "text-rose-300" : ""}">− ${c} de ${esc(s.name)} <span class="text-zinc-500">(quedan ${n(s.qty)}${c > n(s.qty) ? ", no alcanza" : ""})</span></p>`);
    });
    caja.innerHTML = (L.join("") || `<p class="text-zinc-500">Nada para descontar.</p>`) +
      `<p class="pt-1 text-white font-semibold">${pesos(costoReceta(filas, ins) * u)} de material</p>`;
  };

  window.anandaDescCalcConfirmar = function () {
    if (!window.__descCalc) return cerrarModalT();
    const u = Math.max(1, parseInt((el("dcUnid") || {}).value) || 1);
    const { filas, ins } = window.__descCalc;
    const nombre = ((el("artName") || {}).value || "").trim() || "Impresión suelta";
    const r = aplicarConsumo({ id: "", name: nombre, stock: 0 }, u, filas, ins, false);
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    if (r.faltan.length) aviso("Descontado, pero ojo: " + r.faltan[0], "⚠️");
    else aviso(`Descontado: ${pesos(r.costo)} de material.`, "📦");
  };

  /* ---------- 3. descripción del artículo ---------- */

  function campoDescripcionCalc() {
    if (el("artDescripcion")) return;
    const ref = el("artName");
    if (!ref || !ref.parentElement) return;
    ref.parentElement.insertAdjacentHTML("afterend", `
      <div class="sm:col-span-2">
        <label class="block text-xs font-semibold text-zinc-300 mb-1">Descripción para la tienda y las redes</label>
        <textarea id="artDescripcion" rows="2" placeholder="Ej: Llavero de la luna en relieve, liviano y resistente. Ideal para regalo."
          class="input-dark w-full px-3 py-2 rounded-xl text-sm"></textarea>
      </div>`);
  }

  function campoCodigoDesc() {
    if (el("editArtCodigo")) return;
    const ref = el("editArtName");
    if (!ref || !ref.parentElement) return;
    const art = state.articles.find(a => a.id === window.__editArtId) || {};
    ref.parentElement.insertAdjacentHTML("beforebegin", `
      <div>
        <label class="text-zinc-400">Número de artículo</label>
        <input type="text" id="editArtCodigo" value="${esc(art.code || "")}" placeholder="Ej: LLA-001"
          class="input-dark w-full px-3 py-2 rounded-xl mt-1" />
      </div>`);
    const fin = el("editArtRetail") || el("editArtName");
    if (fin && fin.parentElement && !el("editArtDescripcion")) {
      fin.parentElement.insertAdjacentHTML("afterend", `
        <div class="sm:col-span-2">
          <label class="text-zinc-400">Descripción para la tienda y las redes</label>
          <textarea id="editArtDescripcion" rows="2" class="input-dark w-full px-3 py-2 rounded-xl mt-1">${esc(art.descripcion || "")}</textarea>
        </div>`);
    }
  }

  function codigoLibre(cod, propio) {
    const c = String(cod || "").trim().toUpperCase();
    if (!c) return "";
    return state.articles.some(a => a.id !== propio && String(a.code || "").toUpperCase() === c) ? null : c;
  }

  /* ---------- 4. fichas del taller con foto ---------- */

  function fotosCatalogo() {
    const grid = el("adminCatalogGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      if (card.dataset.anandaFoto) return;
      const ref = card.querySelector("[data-a]");
      if (!ref) return;
      const art = state.articles.find(a => a.id === ref.dataset.a);
      if (!art) return;
      card.dataset.anandaFoto = "1";
      const url = typeof safeUrl === "function" ? safeUrl(art.mediaUrl) : "";
      card.insertAdjacentHTML("afterbegin", url
        ? `<img src="${url}" loading="lazy" referrerpolicy="no-referrer" alt="${esc(art.name)}"
             class="w-full h-32 object-cover rounded-xl bg-zinc-900 border border-zinc-800" />`
        : `<div class="w-full h-32 rounded-xl bg-gradient-to-br from-zinc-900 to-zinc-950 border border-zinc-800 flex flex-col items-center justify-center gap-1 text-zinc-600">
             <i data-lucide="image" class="w-6 h-6"></i><span class="text-[10px]">Sin foto</span></div>`);
    });
    try { safeIcons(); } catch (e) {}
  }

  /* ---------- 5. ficha del cliente con materiales y descripción ---------- */

  function fichaCliente(art) {
    const mat = materialDe(art);
    const L = [];
    if (mat) L.push(`<p class="text-xs text-zinc-300 flex items-start gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 text-purple-400 mt-0.5 shrink-0"></i><span>Material: <strong class="text-white">${esc(mat)}</strong></span></p>`);
    /* "Incluye" (insumos de la receta) es interno: no se muestra al cliente */
    if (art.descripcion) L.push(`<p class="ananda-desc text-xs text-zinc-400 leading-relaxed whitespace-pre-line" onclick="this.classList.toggle('abierta')">${esc(art.descripcion)}</p>`);
    return L.join("");
  }

  /* ---------- 6. colaborador y rol ---------- */

  const ROL_KEY = "ananda_rol";

  function rolActual() {
    try { return (window.__anandaRol || localStorage.getItem(ROL_KEY) || "").toLowerCase(); } catch (e) { return ""; }
  }

  function aplicarRol() {
    const colab = rolActual() === "colaborador";
    ["tab-balance", "tab-workshop"].forEach(id => {
      const t = el(id);
      if (t) t.style.display = colab ? "none" : "";
    });
    document.querySelectorAll('#anandaNavAbajo button[data-t="balance"], #anandaNavAbajo button[data-t="workshop"]')
      .forEach(b => { b.style.display = colab ? "none" : ""; });
    if (colab) {
      try {
        const act = window.__anandaTab || "";
        if (act === "balance" || act === "workshop") setAdminTab("inicio");
      } catch (e) {}
    }
  }

  const gasOriginal = window.gas;
  if (typeof gasOriginal === "function") {
    window.gas = function (accion) {
      const p = gasOriginal.apply(this, arguments);
      if (accion === "iniciarSesion" && p && typeof p.then === "function") {
        p.then(res => {
          try {
            const r = res && res.rol ? String(res.rol).toLowerCase() : "";
            window.__anandaRol = r;
            localStorage.setItem(ROL_KEY, r);
            setTimeout(aplicarRol, 400);
          } catch (e) {}
        }).catch(() => {});
      }
      return p;
    };
  }

  function bloqueUsuarios() {
    const caja = el("usersListContainer");
    if (!caja || el("anandaBtnColab")) return;
    caja.insertAdjacentHTML("beforeend", `
      <div class="p-3 rounded-xl bg-zinc-900 border border-zinc-800 space-y-2">
        <p class="font-bold text-white">Agregar un colaborador</p>
        <p class="text-zinc-400">Las contraseñas viven en el archivo <strong class="text-zinc-200">Code.gs</strong> de tu Apps Script, no en la app. Acá te armo el código exacto para pegar.</p>
        <button type="button" id="anandaBtnColab" onclick="anandaColaborador()"
          class="w-full py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Generar el código del colaborador</button>
      </div>`);
  }

  window.anandaColaborador = function () {
    abrirModal("Agregar un colaborador", `
      <p class="text-zinc-400">Escribí los datos y te armo el bloque para pegar en Code.gs. La contraseña se queda en tu máquina: no viaja a ningún lado ni se guarda en la app.</p>
      <label class="block"><span class="text-zinc-400">Nombre</span>
        <input id="colNombre" type="text" placeholder="Ej: Sofía" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <label class="block"><span class="text-zinc-400">Correo con el que va a entrar</span>
        <input id="colMail" type="email" placeholder="sofia@gmail.com" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <label class="block"><span class="text-zinc-400">Contraseña que le vas a dar</span>
        <input id="colPass" type="text" placeholder="Elegí una que no uses en otro lado" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <label class="block"><span class="text-zinc-400">Qué va a poder ver</span>
        <select id="colRol" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5">
          <option value="colaborador" selected>Colaborador: sin balance ni configuración</option>
          <option value="admin">Todo, igual que vos</option>
        </select></label>
      <div id="colSalida" class="hidden space-y-2"></div>`, `
      <button type="button" onclick="anandaColabGenerar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Armar el código</button>`);
  };

  window.anandaColabGenerar = function () {
    const nom = ((el("colNombre") || {}).value || "").trim();
    const mail = ((el("colMail") || {}).value || "").trim().toLowerCase();
    const pass = (el("colPass") || {}).value || "";
    const rol = (el("colRol") || {}).value || "colaborador";
    if (!nom || !mail || !pass) return aviso("Completá nombre, correo y contraseña.", "⚠️");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return aviso("Ese correo no parece válido.", "⚠️");
    if (pass.length < 8) return aviso("Poné una contraseña de 8 caracteres o más.", "⚠️");
    const q = s => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const codigo =
      `// --- usuarios de Creaciones Ananda.uy ---\n` +
      `// Pegá este bloque en Code.gs y borrá la línea vieja de ADMIN_PASS.\n` +
      `var USUARIOS = [\n` +
      `  { email: "creacionesananda.uy@gmail.com", pass: ADMIN_PASS, nombre: "Ananda", rol: "admin" },\n` +
      `  { email: "${q(mail)}", pass: "${q(pass)}", nombre: "${q(nom)}", rol: "${q(rol)}" }\n` +
      `];\n\n` +
      `function buscarUsuario(email, pass) {\n` +
      `  var e = String(email || "").trim().toLowerCase();\n` +
      `  for (var i = 0; i < USUARIOS.length; i++) {\n` +
      `    if (USUARIOS[i].email.toLowerCase() === e && USUARIOS[i].pass === pass) return USUARIOS[i];\n` +
      `  }\n` +
      `  return null;\n` +
      `}\n\n` +
      `// Dentro de iniciarSesion, donde hoy comparás la contraseña, usá esto:\n` +
      `//   var u = buscarUsuario(email, pass);\n` +
      `//   if (!u) return { ok: false, error: "Correo o contraseña incorrectos." };\n` +
      `// y en la respuesta agregá:  nombre: u.nombre, rol: u.rol`;
    const caja = el("colSalida");
    if (!caja) return;
    caja.classList.remove("hidden");
    caja.innerHTML = `
      <div class="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800">
        <pre id="colCodigo" class="text-[10px] text-zinc-300 whitespace-pre-wrap break-all font-mono">${esc(codigo)}</pre>
      </div>
      <button type="button" onclick="anandaColabCopiar()" class="w-full py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">Copiar el código</button>
      <ol class="text-[11px] text-zinc-400 list-decimal list-inside space-y-0.5">
        <li>Abrí tu proyecto en script.google.com y entrá a Code.gs.</li>
        <li>Pegá el bloque arriba de todo y ajustá iniciarSesion como dicen los comentarios.</li>
        <li>Implementar → Administrar implementaciones → editar → Nueva versión → Implementar.</li>
        <li>Listo: ${esc(nom)} entra con su correo y su contraseña.</li>
      </ol>
      <p class="text-[11px] text-amber-300">Guardá la contraseña en un lugar seguro: la app no la guarda.</p>`;
  };

  window.anandaColabCopiar = function () {
    const e2 = el("colCodigo");
    if (!e2) return;
    const t = e2.textContent;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(() => aviso("Código copiado.", "📋")).catch(() => aviso("No pude copiar: seleccionalo a mano.", "⚠️"));
    } else aviso("Seleccioná el texto y copialo a mano.", "ℹ️");
  };

  /* ---------- enganches ---------- */

  const tiendaLote = window.renderPublicStore;
  if (typeof tiendaLote === "function") {
    window.renderPublicStore = function () {
      tiendaLote.apply(this, arguments);
      try {
        cabeceraTienda();
        const grid = el("publicGrid");
        if (!grid) return;
        grid.querySelectorAll(":scope > div").forEach(card => {
          if (card.dataset.anandaFicha) return;
          const ref = card.querySelector("[data-a]");
          if (!ref) return;
          const art = state.articles.find(a => a.id === ref.dataset.a);
          if (!art) return;
          card.dataset.anandaFicha = "1";
          const h = fichaCliente(art);
          if (!h) return;
          const med = card.querySelector('[data-lucide="ruler"]');
          const destino = med ? med.closest("p") : null;
          if (destino) destino.insertAdjacentHTML("afterend", h);
          else {
            const t = card.querySelector("h3");
            if (t) t.insertAdjacentHTML("afterend", h);
          }
        });
        try { safeIcons(); } catch (e) {}
      } catch (e) { console.warn("ficha cliente:", e); }
    };
  }

  const catalogoLote = window.renderAdminCatalog;
  if (typeof catalogoLote === "function") {
    window.renderAdminCatalog = function () {
      catalogoLote.apply(this, arguments);
      try { fotosCatalogo(); } catch (e) {}
    };
  }

  const edicionLote = window.openEditArticleModal;
  if (typeof edicionLote === "function") {
    window.openEditArticleModal = function () {
      edicionLote.apply(this, arguments);
      try { campoCodigoDesc(); } catch (e) {}
    };
  }

  const guardarEdLote = window.saveEditedArticle;
  if (typeof guardarEdLote === "function") {
    window.saveEditedArticle = function () {
      const id = (el("editArtId") || {}).value;
      const cod = (el("editArtCodigo") || {}).value;
      const desc = (el("editArtDescripcion") || {}).value;
      if (cod !== undefined && String(cod).trim()) {
        if (codigoLibre(cod, id) === null) return aviso("Ese número de artículo ya lo usa otro. Poné uno distinto.", "⚠️");
      }
      guardarEdLote.apply(this, arguments);
      const art = state.articles.find(a => a.id === id);
      if (!art) return;
      let toco = false;
      if (cod !== undefined && String(cod).trim()) { art.code = String(cod).trim().toUpperCase(); toco = true; }
      if (desc !== undefined) {
        const d = String(desc).trim();
        if (d) { art.descripcion = d; toco = true; } else if (art.descripcion) { delete art.descripcion; toco = true; }
      }
      if (toco) { persistState(); try { refreshAllUI(); } catch (e) {} }
    };
  }

  const guardarCalcLote = window.saveArticleFromCalc;
  if (typeof guardarCalcLote === "function") {
    window.saveArticleFromCalc = async function () {
      const d = ((el("artDescripcion") || {}).value || "").trim();
      const antes = state.articles.length;
      await guardarCalcLote.apply(this, arguments);
      if (state.articles.length <= antes) return;
      const art = state.articles[0];
      const rec = recetaCalc();
      if (rec.length) art.receta = rec;
      if (d) art.descripcion = d;
      if (d || rec.length) persistState();
      const c = el("artDescripcion");
      if (c) c.value = "";
    };
  }

  const calcSelectsLote = window.populateCalcSelects;
  if (typeof calcSelectsLote === "function") {
    window.populateCalcSelects = function () {
      calcSelectsLote.apply(this, arguments);
      try {
        campoDescripcionCalc();
        document.querySelectorAll(".rc-fil").forEach(s => {
          const v = s.value;
          s.innerHTML = bobOpts2(v);
          if (v) s.value = v;
        });
        pintarTotalesReceta();
      } catch (e) {}
    };
  }

  const tallerLote = window.renderWorkshopTab;
  if (typeof tallerLote === "function") {
    window.renderWorkshopTab = function () {
      tallerLote.apply(this, arguments);
      try { bloqueUsuarios(); } catch (e) {}
    };
  }

  /* ======================= colores por artículo =======================
     art.colores = [{ color, hex, filId, stock }]
     Son los colores en los que ofrecés ESE artículo, con cuántas unidades
     terminadas tenés de cada uno. El total sigue siendo art.stock.        */

  const coloresArt = a => (Array.isArray(a && a.colores) ? a.colores : []).filter(c => c && c.color);
  const sumaColores = a => Math.round(coloresArt(a).reduce((s, c) => s + n(c.stock), 0) * 100) / 100;
  const buscaColor = (a, nombre) => coloresArt(a).find(c => sinAc(c.color) === sinAc(nombre));

  function hexDeColor(nombre) {
    const f = state.filaments.find(x => sinAc(x.color) === sinAc(nombre));
    return f ? (f.hex || "#52525b") : "#52525b";
  }

  // los colores que se le muestran al cliente para ese artículo
  function coloresOfrecidos(art) {
    const propios = coloresArt(art);
    if (propios.length) return propios.map(c => ({
      color: c.color, hex: c.hex || hexDeColor(c.color), stock: n(c.stock), propio: true
    }));
    return coloresDisponibles().map(f => ({ color: f.color, hex: f.hex || "#52525b", stock: null, propio: false }));
  }

  function textoColores(art) {
    const cs = coloresArt(art);
    if (!cs.length) return "";
    return cs.map(c => `${c.color}${n(c.stock) > 0 ? ` (${n(c.stock)})` : " (a pedido)"}`).join(", ");
  }

  /* ---------- editor en el taller ---------- */

  function filaColor(c) {
    const col = c || { color: "", hex: "#52525b", filId: "", stock: 0 };
    return `<div class="flex items-center gap-1.5 col-fila">
      <input type="color" value="${esc(col.hex || "#52525b")}" class="col-hex w-9 h-9 rounded-lg bg-transparent border border-zinc-700 shrink-0 p-0.5" title="Color" />
      <input type="text" value="${esc(col.color || "")}" placeholder="Nombre del color"
        oninput="anandaColoresPreview()" class="input-dark flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs col-nom" />
      <input type="number" min="0" step="1" value="${n(col.stock)}" oninput="anandaColoresPreview()"
        class="input-dark w-16 px-1 py-1.5 rounded-lg text-xs text-center col-stock" title="Unidades hechas en este color" />
      <span class="text-[11px] text-zinc-500">u</span>
      <input type="hidden" class="col-fil" value="${esc(col.filId || "")}" />
      <button type="button" onclick="this.parentElement.remove(); anandaColoresPreview();" class="text-rose-400 text-xs px-1">✕</button>
    </div>`;
  }

  window.anandaColoresArt = function (artId) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return;
    window.__colArt = artId;
    const filas = coloresArt(art).map(filaColor).join("");
    const bobinas = coloresDisponibles();
    abrirModal(`Colores de ${art.name}`, `
      <p class="text-zinc-400">Elegí en qué colores ofrecés este artículo y cuántas unidades terminadas tenés de cada uno. El cliente va a poder pedir sólo estos colores.</p>
      ${bobinas.length ? `
        <div class="flex flex-wrap gap-1.5">
          ${bobinas.map(f => `<button type="button" onclick="anandaColorDeBobina('${esc(f.color)}','${esc(f.hex || "#52525b")}','${esc(f.id)}')"
            class="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold">
            <span class="w-3 h-3 rounded-full border border-white/30" style="background:${esc(f.hex || "#52525b")}"></span>${esc(f.color)}</button>`).join("")}
        </div>
        <p class="text-[11px] text-zinc-500">Tocá una bobina para sumarla, o agregá un color a mano.</p>`
        : `<p class="text-[11px] text-amber-300">No tenés bobinas con stock. Podés cargar los colores a mano igual.</p>`}
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-semibold text-zinc-300">Colores de este artículo</span>
        <button type="button" onclick="anandaColorFila()" class="text-[11px] text-purple-400 font-semibold">+ Color a mano</button>
      </div>
      <div id="colFilas" class="space-y-1.5">${filas}</div>
      <div id="colPrev" class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] space-y-1"></div>`, `
      <button type="button" onclick="anandaColoresGuardar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar colores</button>`);
    window.anandaColoresPreview();
  };

  window.anandaColorFila = function () {
    const c = el("colFilas");
    if (c) { c.insertAdjacentHTML("beforeend", filaColor(null)); window.anandaColoresPreview(); }
  };

  window.anandaColorDeBobina = function (color, hex, filId) {
    const c = el("colFilas");
    if (!c) return;
    const ya = [...c.querySelectorAll(".col-nom")].some(i => sinAc(i.value) === sinAc(color));
    if (ya) return aviso("Ese color ya está en la lista.", "ℹ️");
    c.insertAdjacentHTML("beforeend", filaColor({ color, hex, filId, stock: 0 }));
    window.anandaColoresPreview();
  };

  function leerColores() {
    const out = [];
    document.querySelectorAll(".col-fila").forEach(f => {
      const nom = (f.querySelector(".col-nom").value || "").trim();
      if (!nom) return;
      out.push({
        color: nom,
        hex: f.querySelector(".col-hex").value || "#52525b",
        filId: f.querySelector(".col-fil").value || "",
        stock: Math.max(0, Math.round(n(f.querySelector(".col-stock").value)))
      });
    });
    return out;
  }

  window.anandaColoresPreview = function () {
    const caja = el("colPrev");
    const art = state.articles.find(a => a.id === window.__colArt);
    if (!caja || !art) return;
    const cs = leerColores();
    const suma = cs.reduce((s, c) => s + n(c.stock), 0);
    const tot = n(art.stock);
    caja.innerHTML = cs.length
      ? `<div class="flex justify-between"><span class="text-zinc-400">Suma por color</span><strong class="text-white">${suma} unid.</strong></div>
         <div class="flex justify-between"><span class="text-zinc-400">Stock del artículo</span><strong class="text-white">${tot} unid.</strong></div>
         ${suma !== tot ? `<p class="text-amber-300 pt-1">No coinciden. Si los colores son la cuenta buena, igualá el stock.</p>
            <button type="button" onclick="anandaIgualarStock()" class="w-full mt-1 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-bold">Poner el stock del artículo en ${suma}</button>`
          : `<p class="text-emerald-300 pt-1">Coinciden.</p>`}`
      : `<p class="text-zinc-500">Sin colores: el cliente va a ver todos los colores que tengas en stock.</p>`;
  };

  window.anandaIgualarStock = function () {
    const art = state.articles.find(a => a.id === window.__colArt);
    if (!art) return;
    art.stock = leerColores().reduce((s, c) => s + n(c.stock), 0);
    persistState();
    window.anandaColoresPreview();
    aviso(`Stock del artículo en ${n(art.stock)}.`, "✅");
  };

  window.anandaColoresGuardar = function () {
    const art = state.articles.find(a => a.id === window.__colArt);
    if (!art) return;
    const cs = leerColores();
    if (cs.length) art.colores = cs; else delete art.colores;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso(cs.length ? `${cs.length} color(es) guardados.` : "Quedó sin colores propios.", "🎨");
  };

  /* ---------- botones para abrirlo ---------- */

  function botonColores() {
    const grid = el("adminCatalogGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      if (card.dataset.anandaCol) return;
      const ref = card.querySelector("[data-a]");
      if (!ref) return;
      const art = state.articles.find(a => a.id === ref.dataset.a);
      if (!art) return;
      card.dataset.anandaCol = "1";
      const cs = coloresArt(art);
      const chips = cs.length
        ? cs.map(c => `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 text-[10px] text-zinc-300">
             <span class="w-2.5 h-2.5 rounded-full border border-white/30" style="background:${esc(c.hex || "#52525b")}"></span>${esc(c.color)} ${n(c.stock)}</span>`).join(" ")
        : `<span class="text-[10px] text-zinc-500">Sin colores propios: se ofrecen todos los del stock</span>`;
      const pie = card.querySelector(".flex.gap-2.pt-2");
      const html = `<div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs">
            <span class="font-bold text-zinc-300">Colores:</span>
            <button data-a="${esc(art.id)}" onclick="anandaColoresArt(this.dataset.a)" class="text-purple-400 hover:text-purple-300 text-[11px] font-semibold">+ Gestionar Colores</button>
          </div>
          <div class="flex flex-wrap gap-1">${chips}</div>
          ${cs.length && sumaColores(art) !== n(art.stock) ? `<p class="text-[10px] text-amber-400">Los colores suman ${sumaColores(art)} y el stock dice ${n(art.stock)}.</p>` : ""}
        </div>`;
      if (pie) pie.insertAdjacentHTML("beforebegin", html);
      else card.insertAdjacentHTML("beforeend", html);
    });
  }

  /* ---------- la tienda muestra sólo esos colores ---------- */

  function bloqueColoresCliente(art) {
    const cs = coloresOfrecidos(art);
    if (!cs.length) return `<p class="text-[11px] text-amber-400">Sin filamentos disponibles en stock actualmente.</p>`;
    const actual = selectedArticleColors[art.id] || cs[0].color;
    if (!selectedArticleColors[art.id]) selectedArticleColors[art.id] = cs[0].color;
    const chips = cs.map(c => {
      const sel = sinAc(c.color) === sinAc(actual);
      const hay = c.stock === null ? "" : (c.stock > 0
        ? `<span class="text-[10px] text-emerald-400 font-bold">${c.stock}</span>`
        : `<span class="text-[10px] text-amber-400">a pedido</span>`);
      return `<button type="button" data-a="${esc(art.id)}" data-c="${esc(c.color)}"
        onclick="selectArticleColor(this.dataset.a, this.dataset.c)" title="${esc(c.color)}"
        class="flex items-center gap-1.5 px-2 py-1.5 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 transition
          ${sel ? "border-purple-400 bg-purple-950/50 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"}">
        <span class="w-3.5 h-3.5 rounded-full border border-white/30" style="background:${esc(c.hex)}"></span>
        <span>${esc(c.color)}</span>${hay}
      </button>`;
    }).join("");
    const propios = cs.some(c => c.propio);
    return `<div class="space-y-1.5 pt-1">
      <div class="text-[11px] text-zinc-400">Color elegido: <strong class="text-white">${esc(actual)}</strong></div>
      <div class="flex items-center gap-1.5 overflow-x-auto py-1">${chips}</div>
      ${propios ? `<p class="text-[10px] text-zinc-500">El número es cuánto hay hecho de ese color. "A pedido" se imprime para vos.</p>` : ""}
    </div>`;
  }

  function stockPorColor(art) {
    const cs = coloresArt(art).filter(c => n(c.stock) > 0);
    if (!cs.length) return "";
    return `<p class="text-[11px] text-zinc-400 mt-1">Hechos y listos: ${esc(cs.map(c => `${n(c.stock)} ${c.color}`).join(" · "))}</p>`;
  }

  /* ---------- vender y producir eligiendo el color ---------- */

  function selectColor(id, art, etiqueta) {
    const cs = coloresArt(art);
    if (!cs.length) return "";
    return `<div class="col-span-2">
      <label class="text-zinc-400 text-xs">${esc(etiqueta)}</label>
      <select id="${id}" class="input-dark w-full px-3 py-2 rounded-xl mt-1">
        ${cs.map(c => `<option value="${esc(c.color)}">${esc(c.color)} — ${n(c.stock)} hechas</option>`).join("")}
      </select></div>`;
  }

  function moverColor(art, nombre, delta) {
    const c = buscaColor(art, nombre);
    if (!c) return;
    c.stock = Math.max(0, Math.round(n(c.stock) + delta));
  }

  /* ---------- enganches ---------- */

  const catalogoCol = window.renderAdminCatalog;
  if (typeof catalogoCol === "function") {
    window.renderAdminCatalog = function () {
      catalogoCol.apply(this, arguments);
      try { botonColores(); } catch (e) { console.warn("colores:", e); }
    };
  }

  const tiendaCol = window.renderPublicStore;
  if (typeof tiendaCol === "function") {
    window.renderPublicStore = function () {
      tiendaCol.apply(this, arguments);
      try {
        const grid = el("publicGrid");
        if (!grid) return;
        grid.querySelectorAll(":scope > div").forEach(card => {
          if (card.dataset.anandaColores) return;
          const ref = card.querySelector("[data-a]");
          if (!ref) return;
          const art = state.articles.find(a => a.id === ref.dataset.a);
          if (!art) return;
          card.dataset.anandaColores = "1";
          const boton = card.querySelector('[onclick^="selectArticleColor"]');
          let cont = boton ? (boton.closest("div.space-y-1\\.5") || (boton.parentElement && boton.parentElement.parentElement)) : null;
          if (!cont) cont = [...card.querySelectorAll("p")].find(p => /Sin filamentos disponibles/.test(p.textContent)) || null;
          if (cont) cont.outerHTML = bloqueColoresCliente(art);
          const chip = card.querySelector(".flex.justify-end");
          const extra = stockPorColor(art);
          if (chip && extra) chip.insertAdjacentHTML("afterend", extra);
        });
        try { safeIcons(); } catch (e) {}
      } catch (e) { console.warn("colores tienda:", e); }
    };
  }

  // venta rápida: elegir el color que sale
  const vrCol = window.quickSellArticle;
  if (typeof vrCol === "function") {
    window.quickSellArticle = function (artId) {
      vrCol.apply(this, arguments);
      try {
        const art = state.articles.find(a => a.id === artId);
        if (!art || !coloresArt(art).length || el("vrColor")) return;
        const ref = el("vrQty");
        if (ref && ref.parentElement) ref.parentElement.insertAdjacentHTML("afterend", selectColor("vrColor", art, "Color que sale"));
      } catch (e) {}
    };
  }

  const confirmarCol = window.anandaConfirmarVenta;
  if (typeof confirmarCol === "function") {
    window.anandaConfirmarVenta = function (artId) {
      const col = ((el("vrColor") || {}).value || "").trim();
      const qty = Math.max(1, parseInt((el("vrQty") || {}).value) || 1);
      const antes = state.orders.length;
      confirmarCol.apply(this, arguments);
      if (state.orders.length <= antes || !col) return;
      const art = state.articles.find(a => a.id === artId);
      if (art) moverColor(art, col, -qty);
      state.orders[0].color = col;
      persistState();
      try { refreshAllUI(); } catch (e) {}
    };
  }

  // producir: sumar las unidades al color que imprimiste
  const prodCol = window.anandaProducir;
  if (typeof prodCol === "function") {
    window.anandaProducir = function (artId) {
      prodCol.apply(this, arguments);
      try {
        const art = state.articles.find(a => a.id === artId);
        if (!art || !coloresArt(art).length || el("prodColor")) return;
        const ref = el("prodUnid");
        if (ref && ref.parentElement) ref.parentElement.insertAdjacentHTML("afterend",
          selectColor("prodColor", art, "¿En qué color salieron?"));
      } catch (e) {}
    };
  }

  const prodConfCol = window.anandaConfirmarProd;
  if (typeof prodConfCol === "function") {
    window.anandaConfirmarProd = function () {
      const col = ((el("prodColor") || {}).value || "").trim();
      const u = Math.max(1, parseInt((el("prodUnid") || {}).value) || 1);
      const artId = window.__prodArt;
      prodConfCol.apply(this, arguments);
      if (!col) return;
      const art = state.articles.find(a => a.id === artId);
      if (!art) return;
      moverColor(art, col, u);
      persistState();
      try { refreshAllUI(); } catch (e) {}
    };
  }

  /* ======================= frase del día en la tienda ======================= */

  // Redacción propia. Las atribuidas son ideas de los estoicos antiguos
  // puestas en mis palabras, no citas textuales de ninguna traducción.
  const FRASES = [
    ["No elegís lo que te pasa, pero siempre elegís qué hacés con eso.", "Epicteto"],
    ["Lo que se cruza en el camino termina siendo el camino.", "Marco Aurelio"],
    ["No es que tengamos poco tiempo: es que dejamos escapar mucho.", "Séneca"],
    ["Empezá hoy aunque salga torcido. Lo derecho viene después.", ""],
    ["Ninguna tormenta dura más que la paciencia de quien la espera.", ""],
    ["Hacé bien la parte que depende de vos. El resto no es tuyo.", "Epicteto"],
    ["La prisa arruina más piezas que la falta de talento.", ""],
    ["Cada intento fallido te deja una medida más exacta.", ""],
    ["No esperes el día perfecto: usá el que tenés.", ""],
    ["La calma no es que no pase nada; es no romperte cuando pasa.", ""],
    ["Lo que hacés todos los días pesa más que lo que hacés un día.", ""],
    ["Volvé a intentarlo con la cabeza fría y las manos tranquilas.", ""],
    ["Nadie que empezó algo grande lo vio terminado el primer día.", ""],
    ["Mirá cuánto avanzaste, no sólo cuánto falta.", ""],
    ["El trabajo paciente convence más que cualquier discurso.", ""],
    ["Lo que podés controlar es tu esfuerzo. Empezá por ahí.", "Epicteto"],
    ["Una pieza que sale mal también enseña a hacerla bien.", ""],
    ["No hace falta que sea rápido. Hace falta que sea tuyo.", ""],
    ["La constancia es talento repartido en muchos días.", ""],
    ["Hoy alcanza con dar un paso más que ayer.", ""],
    ["La dificultad no vino a frenarte: vino a enseñarte el oficio.", ""],
    ["Guardá fuerzas para lo que depende de vos y soltá lo demás.", ""],
    ["Quien sabe esperar el tiempo de secado sabe terminar bien.", ""],
    ["Lo bueno lleva tiempo, y el tiempo no se apura a pedido.", ""],
    ["Un día malo no borra el camino hecho.", ""],
    ["Si hoy no podés con todo, hacé una sola cosa bien.", ""],
    ["Las manos ocupadas calman la cabeza inquieta.", ""],
    ["No compares tu primer intento con el décimo de otro.", ""],
    ["Fallar barato y temprano es la forma más corta de aprender.", ""],
    ["Hacé lo que haya que hacer, y después descansá sin culpa.", ""],
    ["El que mide dos veces corta una sola.", ""],
    ["Tener miedo y hacerlo igual también se llama coraje.", ""],
    ["La suerte suele aparecer donde alguien ya estaba trabajando.", ""],
    ["Primero terminalo. Después hacelo mejor.", ""],
    ["Lo que te molesta no es lo que pasó, sino lo que te contás.", "Epicteto"],
    ["Cuidá el detalle que nadie va a ver: ese se nota igual.", ""],
    ["No necesitás más herramientas; necesitás una hora tranquila.", ""],
    ["La paciencia también es una forma de fuerza.", ""],
    ["Cada vez que volvés a empezar, empezás más arriba.", ""],
    ["Lo que hoy te cuesta, mañana lo vas a hacer sin pensar.", ""],
    ["No hay viento favorable para el que no sabe a dónde va.", "Séneca"],
    ["Hacé el día de hoy como si fuera el que te va a representar.", "Marco Aurelio"],
    ["La desprolijidad apurada cuesta más cara que el trabajo lento.", ""],
    ["Elegí tus batallas: no todo merece tu energía.", ""],
    ["Terminar algo chico vale más que imaginar algo enorme.", ""],
    ["Las ganas vienen y van. La costumbre te sostiene.", ""],
    ["Acordate por qué empezaste, sobre todo cuando cuesta.", ""],
    ["Lo imperfecto hecho hoy gana a lo perfecto que nunca empieza.", ""],
    ["Agradecé lo que ya funciona: también es parte del resultado.", ""],
    ["El trabajo bien hecho descansa tranquilo a la noche.", ""],
    ["No te pelees con el error: leelo, corregilo y seguí.", ""],
    ["Una buena medida al principio ahorra diez arreglos al final.", ""],
    ["Hoy te toca ser paciente con vos mismo.", ""],
    ["Quien domina su enojo no pierde el día entero.", "Séneca"],
    ["Hacé silencio adentro y vas a escuchar qué falta afuera.", ""],
    ["Lo difícil se vuelve simple cuando lo repetís con cuidado.", ""],
    ["Nadie te debe el resultado; el trabajo sí te lo vas a deber a vos.", ""],
    ["Guardá el orgullo para lo terminado, no para lo prometido.", ""],
    ["Si no sale, cambiá de método, no de meta.", ""],
    ["La prisa es ruido; el ritmo es trabajo.", ""],
    ["Que el cansancio no te haga abandonar lo que casi está.", ""],
    ["Lo que empieza mal todavía puede terminar bien.", ""],
    ["Sé exigente con tu trabajo y amable con vos.", ""],
    ["La confianza se construye con entregas cumplidas.", ""],
    ["Hacé una cosa por vez y hacela entera.", ""],
    ["Lo que resistís sin romperte te vuelve más firme.", "Séneca"],
    ["El problema que entendés ya está medio resuelto.", ""],
    ["Hoy no necesitás ser brillante: necesitás estar presente.", ""],
    ["Las ideas buenas aparecen cuando las manos ya están trabajando.", ""],
    ["Cuidá tu tiempo como cuidás tu material: no sobra.", ""],
    ["La pieza se termina cuando ya no le sobra nada.", ""],
    ["Mejor avanzar despacio que quedarse quieto esperando el impulso.", ""],
    ["No te mide lo que te pasó, sino cómo seguiste después.", ""],
    ["La costumbre de empezar temprano vale más que la inspiración.", ""],
    ["Hacé lo correcto aunque hoy nadie lo note.", ""],
    ["Cada día ordenado te ahorra una semana de desorden.", ""],
    ["Lo que te sale natural también fue difícil alguna vez.", ""],
    ["Pedí ayuda a tiempo: eso también es oficio.", ""],
    ["La calidad es una costumbre, no un golpe de suerte.", "Aristóteles"],
    ["Hoy alcanza con no aflojar.", ""],
    ["El que aprende del error no lo repite: lo aprovecha.", ""],
    ["Trabajá tranquilo: el apuro no acorta el tiempo real.", ""],
    ["Lo que se hace con cuidado dura y se nota.", ""],
    ["Poné atención en lo que estás haciendo ahora. Sólo eso existe.", "Marco Aurelio"],
    ["Lo que te quita el sueño casi nunca pasa como lo imaginaste.", "Séneca"],
    ["Mejor pocas cosas bien terminadas que muchas a medias.", ""],
    ["No hay trabajo chico cuando alguien lo está esperando.", ""],
    ["Volvé al taller: ahí se arregla casi todo.", ""],
    ["Si hoy aprendiste algo, el día ya rindió.", ""],
    ["La disciplina es acordarse de lo que querés cuando no tenés ganas.", ""],
    ["Celebrá lo terminado antes de correr a lo siguiente.", ""],
    ["Cuando dudes, elegí el camino que te deja tranquilo a la noche.", ""],
    ["Hacer bien lo pequeño es la única forma de llegar a lo grande.", ""],
    ["El material perdonará un error, pero no diez apuros.", ""],
    ["Lo que te propusiste sigue siendo posible hoy.", ""],
    ["Ocupate de hoy; mañana vas a tener tus propias fuerzas.", ""],
    ["La mejor publicidad es un trabajo entregado a tiempo.", ""],
    ["Nada se pierde del todo: lo que falló enseñó la medida.", ""],
    ["No te detengas por lo que todavía no sabés hacer.", ""],
    ["Tomar aire también es parte del trabajo.", ""],
    ["Lo que hacés con cariño se reconoce sin explicarlo.", ""],
    ["Elegí mejorar un uno por ciento hoy; mañana ya es otra cosa.", ""],
    ["Quien se enoja con la herramienta pierde dos veces.", ""],
    ["No hay atajo que te ahorre la práctica.", ""],
    ["Poné el ánimo donde están tus manos.", ""],
    ["Hoy empieza otra vez, y eso ya es una ventaja.", ""],
    ["La paciencia con uno mismo es la más difícil y la más útil.", ""],
    ["Terminá el día dejando algo listo para mañana.", ""],
    ["Lo sencillo bien hecho vence a lo complicado a medias.", ""],
    ["Si te cuesta, estás aprendiendo. Si no, estás repitiendo.", ""],
    ["Lo que vale se construye en días comunes.", ""],
    ["Cuidá el ánimo como cuidás la máquina: con mantenimiento.", ""],
    ["Hacelo simple, hacelo firme, hacelo tuyo.", ""]
  ];

  function fraseDelDia(fecha) {
    const N = FRASES.length;
    if (!N) return null;
    const f = fecha || localDateStr();
    const ms = Date.parse(String(f) + "T12:00:00");
    const dia = Math.floor((isNaN(ms) ? Date.now() : ms) / 86400000);
    const mcd = (a, b) => (b ? mcd(b, a % b) : a);
    let k = Math.max(1, Math.round(N * 0.618));
    let v = 0;
    while (mcd(k, N) !== 1 && v < N) { k++; v++; }
    if (mcd(k, N) !== 1) k = 1;
    const i = ((dia * k) % N + N) % N;
    return { texto: FRASES[i][0], autor: FRASES[i][1], i };
  }

  function cajaFrase() {
    const sec = el("publicStoreView");
    if (!sec) return;
    const f = fraseDelDia();
    if (!f) return;
    const html = `
      <div id="anandaFrase" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-purple-950/50 via-zinc-900/80 to-zinc-950 border border-purple-800/40 flex items-start gap-3">
        <i data-lucide="quote" class="w-5 h-5 text-purple-400 shrink-0 mt-0.5"></i>
        <div class="min-w-0">
          <p class="text-sm sm:text-base text-zinc-100 leading-snug font-medium">${esc(f.texto)}</p>
          ${f.autor ? `<p class="text-[11px] text-purple-300/80 mt-1">${esc(f.autor)}</p>` : ""}
        </div>
      </div>`;
    const ya = el("anandaFrase");
    if (ya) { ya.outerHTML = html; try { safeIcons(); } catch (e) {} return; }
    const banner = el("directLinkBanner");
    if (banner) banner.insertAdjacentHTML("beforebegin", html);
    else sec.insertAdjacentHTML("afterbegin", html);
    try { safeIcons(); } catch (e) {}
  }

  /* ---------- los mensajes al cliente no deben parecer una web ---------- */
  /* "Creaciones Ananda.uy" suelto lo toma WhatsApp como dominio y lo manda
     a una página que no es nuestra; por eso va sin .uy y con el Instagram. */

  const MARCA = "Creaciones Ananda";
  const PIE_IG = "Instagram: instagram.com/" + IG_USER;

  const carritoWaOriginal = window.sendCartToWhatsApp;
  if (typeof carritoWaOriginal === "function") {
    window.sendCartToWhatsApp = function () {
      const abrir = window.open;
      window.open = function (url, destino) {
        try {
          const i = String(url).indexOf("?text=");
          if (i >= 0) {
            let t = decodeURIComponent(String(url).slice(i + 6));
            t = t.replace(/Creaciones Ananda\.uy/g, MARCA);
            if (t.indexOf("instagram.com/") < 0) t += "\n\n" + PIE_IG;
            url = String(url).slice(0, i + 6) + encodeURIComponent(t);
          }
        } catch (e) {}
        window.open = abrir;
        return abrir.call(window, url, destino);
      };
      try { carritoWaOriginal.apply(this, arguments); } finally { window.open = abrir; }
    };
  }

  const cotizarWaOriginal = window.sendQuoteWhatsApp;
  if (typeof cotizarWaOriginal === "function") {
    window.sendQuoteWhatsApp = function () {
      const abrir = window.open;
      window.open = function (url, destino) {
        try {
          const i = String(url).indexOf("?text=");
          if (i >= 0) {
            let t = decodeURIComponent(String(url).slice(i + 6));
            t = t.replace(/Creaciones Ananda\.uy/g, MARCA);
            if (t.indexOf("instagram.com/") < 0) t += "\n\n" + PIE_IG;
            url = String(url).slice(0, i + 6) + encodeURIComponent(t);
          }
        } catch (e) {}
        window.open = abrir;
        return abrir.call(window, url, destino);
      };
      try { cotizarWaOriginal.apply(this, arguments); } finally { window.open = abrir; }
    };
  }

  const tiendaFrase = window.renderPublicStore;
  if (typeof tiendaFrase === "function") {
    window.renderPublicStore = function () {
      tiendaFrase.apply(this, arguments);
      try { cajaFrase(); } catch (e) { console.warn("frase:", e); }
    };
  }

  /* ======================= la descripción, a la vista en el taller ======================= */

  function descripcionCatalogo() {
    const grid = el("adminCatalogGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      if (card.dataset.anandaDesc) return;
      const ref = card.querySelector("[data-a]");
      if (!ref) return;
      const art = state.articles.find(a => a.id === ref.dataset.a);
      if (!art) return;
      card.dataset.anandaDesc = "1";
      const d = String(art.descripcion || "").trim();
      const html = `
        <div class="p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-zinc-300">Descripción</span>
            <button data-a="${esc(art.id)}" onclick="anandaEditarDescripcion(this.dataset.a)"
              class="text-purple-400 hover:text-purple-300 text-[11px] font-semibold">${d ? "Editar" : "+ Escribir"}</button>
          </div>
          ${d
            ? `<p class="text-[11px] text-zinc-400 leading-relaxed whitespace-pre-line">${esc(d)}</p>`
            : `<p class="text-[11px] text-zinc-600">Sin descripción. Es lo que lee el cliente en la tienda y lo que sale en el texto para redes.</p>`}
        </div>`;
      const cab = card.querySelector(".flex.items-start.justify-between");
      if (cab) cab.insertAdjacentHTML("afterend", html);
      else card.insertAdjacentHTML("beforeend", html);
    });
  }

  window.anandaEditarDescripcion = function (artId) {
    const art = state.articles.find(a => a.id === artId);
    if (!art) return;
    window.__descArt = artId;
    abrirModal(`Descripción de ${art.name}`, `
      <p class="text-zinc-400">Es lo que ve el cliente en la ficha de la tienda y lo primero que sale en el texto para compartir en redes.</p>
      <textarea id="descTexto" rows="4" placeholder="Ej: Llavero de la luna en relieve, liviano y resistente. Ideal para regalo."
        class="input-dark w-full px-3 py-2 rounded-xl text-sm" oninput="anandaDescLargo()">${esc(art.descripcion || "")}</textarea>
      <p id="descLargo" class="text-[11px] text-zinc-500"></p>`, `
      <button type="button" onclick="anandaGuardarDescripcion()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar</button>`);
    window.anandaDescLargo();
    const t = el("descTexto");
    if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  };

  window.anandaDescLargo = function () {
    const t = el("descTexto"), p = el("descLargo");
    if (!t || !p) return;
    const n2 = t.value.trim().length;
    p.textContent = n2 === 0
      ? "Con dos o tres líneas alcanza."
      : `${n2} caracteres${n2 > 400 ? " — quedó larga para la ficha de la tienda" : ""}`;
    p.className = "text-[11px] " + (n2 > 400 ? "text-amber-400" : "text-zinc-500");
  };

  window.anandaGuardarDescripcion = function () {
    const art = state.articles.find(a => a.id === window.__descArt);
    if (!art) return cerrarModalT();
    const d = ((el("descTexto") || {}).value || "").trim();
    if (d) art.descripcion = d; else delete art.descripcion;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso(d ? "Descripción guardada." : "Descripción borrada.", "📝");
  };

  const catalogoDesc = window.renderAdminCatalog;
  if (typeof catalogoDesc === "function") {
    window.renderAdminCatalog = function () {
      catalogoDesc.apply(this, arguments);
      try { descripcionCatalogo(); } catch (e) { console.warn("descripcion:", e); }
    };
  }


  /* ======================= práctica diaria y frases de yoga ======================= */

  /* Redacción propia. Lo que viene de la tradición (los recordatorios del
     reiki, por ejemplo) está dicho en mis palabras, no es cita textual. */

  FRASES.push(
    ["La respiración es lo único que siempre está esperándote.", ""],
    ["El cuerpo recuerda lo que la cabeza olvida: volvé a él.", ""],
    ["Una postura sostenida con calma enseña más que diez forzadas.", ""],
    ["No se trata de llegar al suelo, sino de llegar a vos.", ""],
    ["Soltá los hombros. Casi nada de lo que cargás es tan urgente.", ""],
    ["El equilibrio no es quedarse quieto: es corregir sin pelearse.", ""],
    ["Donde apoyás los pies ya es terreno sagrado.", ""],
    ["Estirarse es pedirle permiso al cuerpo, no exigirle.", ""],
    ["Respirá largo y vas a ver que el apuro no era tuyo.", ""],
    ["Entre una inhalación y la otra hay un lugar sin problemas.", ""],
    ["El cuerpo pide poco y lo pide muchas veces.", ""],
    ["Cada exhalación es una oportunidad de dejar algo atrás.", ""],
    ["Volver a la respiración no es escapar: es llegar.", ""],
    ["La flexibilidad empieza en la manera de pensar.", ""],
    ["Hay días de postura firme y días de postura amable. Los dos valen.", ""],
    ["Este momento no necesita ser arreglado para ser suficiente.", ""],
    ["Hacé una cosa a la vez y el día se vuelve más grande.", ""],
    ["La atención es el regalo más escaso que podés dar.", ""],
    ["No corras detrás de la calma: dejá de correr y ya está.", ""],
    ["Lo que mirás con atención se vuelve distinto.", ""],
    ["Mirá tus pensamientos pasar; no todos piden que los sigas.", ""],
    ["El presente es chico y entra entero en una respiración.", ""],
    ["Comer despacio también es una forma de agradecer.", ""],
    ["Si no sabés qué hacer, empezá por escuchar.", ""],
    ["Caminar sin apuro ya es una práctica.", ""],
    ["La prisa promete tiempo y siempre cobra en cansancio.", ""],
    ["Guardá un rato del día en el que nadie te necesite.", ""],
    ["El silencio no está vacío: está lleno de lo que no dijiste.", ""],
    ["Dejá que el ruido pase; no todo sonido es un llamado.", ""],
    ["Hacé una pausa antes de contestar. Ahí aparece lo mejor tuyo.", ""],
    ["Las manos que se apoyan con cuidado ya están diciendo algo.", ""],
    ["La energía va donde va la atención. Elegí bien.", ""],
    ["Primero acomodate vos; después podés acompañar a otro.", ""],
    ["Dar no es vaciarse: es dejar pasar lo que no era tuyo.", ""],
    ["Sólo por hoy, no te enojes con vos.", ""],
    ["Sólo por hoy: nada de preocupaciones prestadas.", ""],
    ["Agradecer no cambia lo que pasó, cambia quién lo mira.", ""],
    ["El trabajo honesto también es una forma de meditación.", ""],
    ["Tratá a quien tenés enfrente como si también estuviera cansado.", ""],
    ["Hay manos que calman sin saber cómo. Las tuyas pueden.", ""],
    ["Lo que sanás en vos deja de pesarle a los demás.", ""],
    ["Antes de dar, respirá. Lo que se da apurado llega apurado.", ""],
    ["El cuerpo acepta mejor lo que se le ofrece que lo que se le impone.", ""],
    ["Nadie va por el mismo camino, y ninguno es equivocado.", ""],
    ["Cada uno está haciendo lo que puede con lo que sabe.", ""],
    ["La luz que te cae encima no te pidió ser merecida.", ""],
    ["Lo que agradecés se multiplica sin que hagas cuentas.", ""],
    ["Tu paz no depende de que los demás entiendan.", ""],
    ["Soltar no es perder: es dejar de cargar.", ""],
    ["El perdón es un favor que te hacés a vos.", ""],
    ["Lo que das vuelve en la forma que menos esperás.", ""],
    ["No hace falta ser perfecto para ser útil.", ""],
    ["Hay heridas que se cierran solas cuando dejás de mirarlas enojado.", ""],
    ["Lo que te molesta en otro suele estar pidiendo algo tuyo.", ""],
    ["Confiá en el proceso, incluso cuando no se ve el avance.", ""],
    ["Las semillas trabajan calladas y abajo. Vos también.", ""],
    ["Todo lo que florece pasó un tiempo en la oscuridad.", ""],
    ["Pedir ayuda también es un acto de humildad.", ""],
    ["No hace falta tener fe en todo; alcanza con tener fe en hoy.", ""],
    ["El amor propio se parece bastante a la paciencia.", ""],
    ["Hablate como le hablarías a alguien que querés.", ""],
    ["Descansar no es abandonar: es parte del trabajo.", ""],
    ["Tu valor no se mide en lo que produjiste hoy.", ""],
    ["Dejá que el día te sorprenda sin pedirle permiso.", ""],
    ["Gratitud por lo chico: eso sostiene lo grande.", ""],
    ["Nadie se ilumina de golpe. Se ilumina de a ratos.", ""],
    ["Cuidá tu energía como cuidás tus herramientas.", ""],
    ["Lo que se hace con cariño se nota sin que lo expliques.", ""],
    ["La intención con la que empezás le da la forma a todo.", ""],
    ["Compartir lo que aprendiste es la mejor manera de guardarlo.", ""],
    ["Hay silencios que abrazan más que las palabras.", ""],
    ["Cerrá los ojos un momento: todavía estás acá.", ""]
  );

  /* ---------- la base de prácticas que viene cargada de fábrica ---------- */

  const PRACTICAS_BASE = [
    {"titulo": "Respiración del cuadrado", "min": 3, "tipo": "Respiración", "cuerpo": "🌬️ Cuatro tiempos iguales y la mente encuentra dónde apoyarse.\n\n1. Sentate cómodo, espalda larga y hombros sueltos.\n2. Inhalá contando cuatro y sostené otros cuatro.\n3. Exhalá en cuatro y esperá cuatro antes de volver a inhalar.\n4. Hacé seis vueltas y quedate un momento en silencio.\n\n*✨ Donde la respiración se ordena, atrás va la cabeza.*", "sinGracias": true},
    {"titulo": "Tres respiraciones completas", "min": 2, "tipo": "Respiración", "cuerpo": "🌿 No hacen falta veinte minutos. Alcanza con tres respiraciones hechas de verdad.\n\n1. Apoyá una mano en la panza y la otra en el pecho.\n2. Inhalá hasta sentir que la panza se levanta primero.\n3. Exhalá despacio, el doble de lento que la entrada.\n4. Tres veces alcanza para cambiar el día.\n\n*✨ Tres respiraciones bien dadas valen más que media hora distraída.*", "sinGracias": true},
    {"titulo": "Exhalación larga para bajar el ruido", "min": 4, "tipo": "Respiración", "cuerpo": "😮‍💨 La salida larga es la que avisa al cuerpo que puede aflojar.\n\n1. Inhalá por la nariz contando cuatro.\n2. Exhalá por la boca contando ocho, sin forzar.\n3. Si te marea, acortá los números pero mantené la proporción.\n4. Diez vueltas y soltá la cuenta.\n\n*✨ Soltar el aire despacio también es soltar el día.*", "sinGracias": true},
    {"titulo": "Respirar con el latido", "min": 4, "tipo": "Respiración", "cuerpo": "💓 Hoy el ritmo no lo pone el reloj: lo pone tu corazón.\n\n1. Buscá tu pulso en la muñeca o el cuello.\n2. Inhalá durante cuatro latidos, exhalá durante seis.\n3. Dejá que el cuerpo marque el ritmo, no la cabeza.\n4. Quedate así unos minutos.\n\n*✨ Cuando el cuerpo marca el paso, la cabeza lo sigue.*", "sinGracias": true},
    {"titulo": "Saludo al día", "min": 6, "tipo": "Yoga", "cuerpo": "🌅 Mover el cuerpo apenas te levantás cambia el tono de todo lo que viene.\n\n1. Parado, pies a la cadera, inhalá y subí los brazos.\n2. Exhalá y bajá hacia adelante, rodillas blandas.\n3. Inhalá subiendo a media altura, exhalá y volvé a bajar.\n4. Subí despacio y repetí cuatro rondas.\n\n*✨ El cuerpo se despierta antes que las ganas. Empezá por ahí.*", "sinGracias": true},
    {"titulo": "Gato y vaca para la espalda", "min": 4, "tipo": "Yoga", "cuerpo": "🐈 La columna pide movimiento mucho antes de pedir descanso.\n\n1. En cuatro apoyos, manos bajo los hombros.\n2. Inhalá hundiendo la espalda y mirá un poco arriba.\n3. Exhalá redondeando la espalda y metiendo el mentón.\n4. Diez veces, siguiendo la respiración.\n\n*✨ Una espalda que se mueve es una espalda que no duele.*", "sinGracias": true},
    {"titulo": "Torsión suave sentado", "min": 3, "tipo": "Yoga", "cuerpo": "🌀 Girar despacio es una forma de ordenar por dentro.\n\n1. Sentate con la espalda larga y los pies apoyados.\n2. Inhalá creciendo hacia arriba.\n3. Exhalá girando hacia un lado sin tirar del cuello.\n4. Tres respiraciones de cada lado.\n\n*✨ Lo que se retuerce con calma, después se suelta mejor.*", "sinGracias": true},
    {"titulo": "Piernas en la pared", "min": 7, "tipo": "Yoga", "cuerpo": "🧘 La postura más fácil del mundo y de las que más descansan.\n\n1. Acostate con la cadera cerca de la pared.\n2. Subí las piernas y apoyalas estiradas en la pared.\n3. Brazos al costado, palmas arriba, ojos cerrados.\n4. Quedate cinco minutos respirando tranquilo.\n\n*✨ A veces reposar es la práctica entera.*", "sinGracias": true},
    {"titulo": "Postura del niño", "min": 4, "tipo": "Yoga", "cuerpo": "🤲 Apoyar la frente es dejar de sostener.\n\n1. De rodillas, sentate sobre los talones.\n2. Bajá el pecho hacia adelante y apoyá la frente.\n3. Brazos estirados o al costado del cuerpo.\n4. Respirá hacia la espalda, sin apuro.\n\n*✨ Hay descanso en soltar el peso de la cabeza.*", "sinGracias": true},
    {"titulo": "Equilibrio del árbol", "min": 4, "tipo": "Yoga", "cuerpo": "🌳 Tambalearse es parte: el equilibrio se corrige, no se consigue.\n\n1. Parado, pasá el peso a un pie y buscá un punto fijo.\n2. Apoyá el otro pie en el tobillo, la pantorrilla o el muslo.\n3. Juntá las manos frente al pecho y respirá cinco veces.\n4. Cambiá de lado. Tambalearse es parte.\n\n*✨ El equilibrio no es quedarse quieto, es volver una y otra vez.*", "sinGracias": true},
    {"titulo": "Cuello en tres tiempos", "min": 3, "tipo": "Yoga", "cuerpo": "🙇 El cuello carga lo que el día no dijo.\n\n1. Dejá caer la oreja hacia un hombro y respirá tres veces.\n2. Volvé al centro y repetí del otro lado.\n3. Bajá el mentón al pecho y quedate tres respiraciones.\n4. Movete lento, el cuello no se apura.\n\n*✨ Movete lento: el cuello no se apura.*", "sinGracias": true},
    {"titulo": "Abrir el pecho en una puerta", "min": 2, "tipo": "Yoga", "cuerpo": "🚪 Dos minutos en el marco de una puerta y el pecho vuelve a su lugar.\n\n1. Apoyá los antebrazos en el marco de una puerta.\n2. Dejá que el pecho se abra hacia adelante.\n3. Respirá cinco veces sintiendo la apertura.\n4. Salí despacio y notá la diferencia.\n\n*✨ Abrir el pecho es también abrir la respiración.*", "sinGracias": true},
    {"titulo": "Escaneo del cuerpo", "min": 6, "tipo": "Mindfulness", "cuerpo": "🔦 Recorrerte de los pies a la cabeza, sin arreglar nada.\n\n1. Acostate o sentate cómodo y cerrá los ojos.\n2. Llevá la atención a los pies y subí de a poco.\n3. Donde encuentres tensión, respirá ahí sin pelear.\n4. Terminá sintiendo todo el cuerpo a la vez.\n\n*✨ Lo que se mira con atención deja de apretar.*", "sinGracias": true},
    {"titulo": "Los cinco sentidos", "min": 3, "tipo": "Mindfulness", "cuerpo": "👀 Cinco, cuatro, tres, dos, uno: así vuelve la cabeza al lugar donde está el cuerpo.\n\n1. Nombrá en silencio cinco cosas que ves.\n2. Cuatro que escuchás y tres que podés tocar.\n3. Dos que podés oler y una que podés saborear.\n4. Respirá hondo: ya estás acá.\n\n*✨ Los sentidos siempre están en el presente. Seguilos.*", "sinGracias": true},
    {"titulo": "Un minuto de nada", "min": 1, "tipo": "Mindfulness", "cuerpo": "⏳ Un minuto entero sin hacer nada. Cuesta más de lo que parece.\n\n1. Dejá el teléfono dado vuelta.\n2. Sentate y no hagas nada por un minuto entero.\n3. Si aparecen pensamientos, dejalos pasar como autos.\n4. Al terminar, agradecete el minuto.\n\n*✨ Agradecete el minuto que no le diste a nadie más.*", "sinGracias": true},
    {"titulo": "Caminar atento", "min": 5, "tipo": "Mindfulness", "cuerpo": "👣 Caminar más lento de lo normal ya es una práctica completa.\n\n1. Caminá más lento de lo normal, aunque sea en casa.\n2. Sentí el talón, la planta y los dedos en cada paso.\n3. Contá diez pasos con la inhalación y diez con la salida.\n4. Si te distraés, volvé a los pies.\n\n*✨ Si te distraés, volvé a los pies. Siempre están ahí.*", "sinGracias": true},
    {"titulo": "Comer una fruta con atención", "min": 5, "tipo": "Mindfulness", "cuerpo": "🍎 Comer despacio también es una forma de agradecer.\n\n1. Elegí una fruta y mirala como si fuera la primera vez.\n2. Olela antes del primer mordisco.\n3. Masticá despacio y apoyá los cubiertos o la mano entre bocados.\n4. Notá el gusto cuando ya no queda nada.\n\n*✨ El gusto aparece cuando dejás de apurarte.*", "sinGracias": true},
    {"titulo": "Mirar los pensamientos pasar", "min": 5, "tipo": "Mindfulness", "cuerpo": "💭 No todos los pensamientos piden que los sigas.\n\n1. Sentate y cerrá los ojos.\n2. Cada pensamiento que llegue, nombralo: plan, recuerdo, juicio.\n3. No lo discutas: dejalo seguir de largo.\n4. Volvé a la respiración cada vez que te vayas.\n\n*✨ Mirarlos pasar ya es no estar adentro de ellos.*", "sinGracias": true},
    {"titulo": "Pausa de hombros en el trabajo", "min": 2, "tipo": "Mindfulness", "cuerpo": "💼 Dos minutos en medio del trabajo valen por la tarde entera.\n\n1. Subí los hombros hasta las orejas y apretá tres segundos.\n2. Soltá de golpe con una exhalación por la boca.\n3. Repetí tres veces y girá las muñecas.\n4. Volvé a lo que estabas con una respiración larga.\n\n*✨ Los hombros bajan y la cabeza se acomoda sola.*", "sinGracias": true},
    {"titulo": "Manos en el corazón", "min": 3, "tipo": "Reiki", "cuerpo": "🤍 Las manos tibias en el pecho dicen lo que las palabras no.\n\n1. Frotá las palmas hasta sentirlas tibias.\n2. Apoyá las dos manos en el centro del pecho.\n3. Respirá ahí, sin pedirle nada al cuerpo.\n4. Quedate hasta que las manos se sientan quietas.\n\n*✨ No hay que pedirle nada al cuerpo: alcanza con acompañarlo.*", "sinGracias": true},
    {"titulo": "Manos tibias donde duele", "min": 4, "tipo": "Reiki", "cuerpo": "🔥 Frotá las palmas y apoyalas donde el cuerpo esté pidiendo.\n\n1. Frotá las palmas unos segundos.\n2. Apoyalas con cuidado donde el cuerpo esté pidiendo.\n3. No empujes: sólo acompañá con el calor.\n4. Agradecé a esa parte antes de retirar las manos.\n\n*✨ No empujes: sólo acompañá con el calor.*", "sinGracias": true},
    {"titulo": "Sólo por hoy", "min": 3, "tipo": "Reiki", "cuerpo": "🪷 Cinco recordatorios para hoy. Mañana se vuelve a empezar.\n\n1. Sentate con las manos juntas frente al pecho.\n2. Decite despacio: sólo por hoy, sin enojo y sin preocupación.\n3. Sumá: sólo por hoy, con gratitud y trabajo honesto.\n4. Cerrá con: sólo por hoy, amable con todo lo que vive.\n\n*✨ Sólo por hoy alcanza. Mañana es otro día.*", "sinGracias": true},
    {"titulo": "Autoaplicación de cuatro puntos", "min": 8, "tipo": "Reiki", "cuerpo": "🙌 Ojos, nuca, pecho y panza: cuatro apoyos y ocho minutos.\n\n1. Manos tibias sobre los ojos, dos minutos.\n2. Pasá a la nuca, dos minutos más.\n3. Después al centro del pecho y por último a la panza.\n4. Terminá con las manos sobre las piernas y respirá.\n\n*✨ Darse a uno mismo también es práctica.*", "sinGracias": true},
    {"titulo": "Limpiar la energía del día", "min": 4, "tipo": "Reiki", "cuerpo": "🌊 Lo que no es tuyo no tiene por qué quedarse pegado.\n\n1. Parado, pasá las manos a unos centímetros del cuerpo, de arriba a abajo.\n2. Imaginá que barrés lo que no es tuyo.\n3. Sacudí las manos al final de cada pasada.\n4. Lavate las manos con agua fría y cerrá los ojos un momento.\n\n*✨ Sacudir las manos al final también es soltar.*", "sinGracias": true},
    {"titulo": "Tres gracias", "min": 2, "tipo": "Gratitud", "cuerpo": "🙏 Tres cosas de hoy que estuvieron bien. Que una sea chiquita.\n\n1. Pensá tres cosas de hoy que estuvieron bien.\n2. Que una sea chiquita: un mate, una luz, un mensaje.\n3. Decilas en voz alta o escribilas.\n4. Notá cómo cambia el cuerpo al nombrarlas.\n\n*✨ Lo que se nombra se nota. Lo que se nota, alcanza.*", "sinGracias": true},
    {"titulo": "Carta corta de agradecimiento", "min": 5, "tipo": "Gratitud", "cuerpo": "✉️ Alguien te ayudó y no lo sabe. Son tres líneas.\n\n1. Elegí alguien que te haya ayudado y no lo sepa.\n2. Escribile tres líneas, sin corregir mucho.\n3. Mandáselas o guardalas, las dos cosas sirven.\n4. Respirá hondo cuando termines.\n\n*✨ Mandarlas o guardarlas: las dos cosas sirven.*", "sinGracias": true},
    {"titulo": "Repasar el día sin juzgar", "min": 4, "tipo": "Gratitud", "cuerpo": "🎞️ Mirá tu día como quien mira una película ajena.\n\n1. Recorré el día desde que te levantaste.\n2. Mirá cada momento como quien mira una película ajena.\n3. No te pongas nota: sólo anotá qué te hizo bien.\n4. Dejá el resto donde está.\n\n*✨ No te pongas nota. Anotá sólo lo que te hizo bien.*", "sinGracias": true},
    {"titulo": "Intención del día", "min": 2, "tipo": "Mindfulness", "cuerpo": "🧭 Una palabra para hoy: calma, paciencia, cuidado.\n\n1. Antes de empezar el día, cerrá los ojos un momento.\n2. Elegí una palabra para hoy: calma, paciencia, cuidado.\n3. Repetila tres veces con una respiración cada vez.\n4. Volvé a ella cuando el día se ponga torcido.\n\n*✨ Volvé a ella cuando el día se ponga torcido.*", "sinGracias": true},
    {"titulo": "Despertar sin pantalla", "min": 3, "tipo": "Mindfulness", "cuerpo": "📵 Los primeros tres minutos del día son tuyos, no del teléfono.\n\n1. Al abrir los ojos, no toques el teléfono.\n2. Estirate como lo haría un gato, sin apuro.\n3. Sentate en la cama y hacé tres respiraciones largas.\n4. Recién después empezá el día.\n\n*✨ Lo que mirás primero decide con qué ánimo seguís.*", "sinGracias": true},
    {"titulo": "Soltar antes de dormir", "min": 5, "tipo": "Respiración", "cuerpo": "🌙 Nombrá lo que dejás para mañana y dejalo ahí.\n\n1. Acostado, apoyá las manos en la panza.\n2. Con cada exhalación, nombrá algo que dejás para mañana.\n3. Relajá la mandíbula, la frente y las manos.\n4. Si la cabeza vuelve, volvé a la panza.\n\n*✨ Mañana sigue estando. Hoy ya hiciste bastante.*", "sinGracias": true},
    {"titulo": "Respiración 4-7-8 para dormir", "min": 4, "tipo": "Respiración", "cuerpo": "😴 Cuatro adentro, siete sosteniendo, ocho afuera. Cuatro vueltas.\n\n1. Inhalá por la nariz contando cuatro.\n2. Sostené el aire contando siete, sin tensión.\n3. Exhalá por la boca contando ocho.\n4. Cuatro vueltas y dejá que el cuerpo se hunda.\n\n*✨ Dejá que el cuerpo se hunda en la cama.*", "sinGracias": true},
    {"titulo": "Perdonarse una cosa chica", "min": 4, "tipo": "Gratitud", "cuerpo": "🤍 Elegí algo mínimo que te estés reprochando.\n\n1. Elegí algo mínimo que te estés reprochando.\n2. Apoyá una mano en el pecho y respirá tres veces.\n3. Decite: hice lo que pude con lo que sabía.\n4. Soltá el aire largo y seguí el día.\n\n*✨ Hice lo que pude con lo que sabía. Alcanza.*", "sinGracias": true}
  ];

  const PRACTICAS_WA = [
    {"titulo": "Conocer nuestra respiración es clave!", "min": 1, "tipo": "Respiración", "cuerpo": "🌿 *Conocer nuestra respiración es clave!*🥰\nHagamos una práctica!!! \n\n*1 minuto para volver a vos*\n\n1. Colocá una mano en el pecho y otra en el abdomen.\n2. Inhalá por la nariz y sentí qué mano se mueve primero.\n3. Exhalá lento por nariz, suavizando los hombros.\n4. Repetí 5 veces, solo observando. Sin forzar, sin cambiar nada, solo para sentir, solo para conocer.\n\n*✨ “Tu respiración es el puente más directo para volver a vos*.”"},
    {"titulo": "Volver a sentirnos", "min": 3, "tipo": "Respiración", "cuerpo": "🌞A veces lo que necesitamos no es más esfuerzo, sino volver a sentirnos.\n\nHoy te propongo una pequeña acción:\n\n👉 Mirando un punto fijo, hacé 5 respiraciones lentas por la nariz, sintiendo el aire entrar y salir suavemente.\nPermití que tu mente se acomode y tu cuerpo responda.\n\n🪻Al terminar, soltá un poquito la mandíbula y dejá caer los hombros.\nEse pequeño gesto ayuda a que el cuerpo vuelva a su lugar, a su armonía natural.\n\n🌿*“Cada vez que vuelvo a mí, algo adentro se ordena.”*"},
    {"titulo": "Cuando escuchas", "min": 2, "tipo": "Mindfulness", "cuerpo": "🌸 Buen díaaa!!!🌸\n\n😌Hagamos una pausa ahorita, ahí dónde estés...\n\nCerrá tus ojos si podés.\n\nY entregate a la escucha ...\nEscuchá los sonidos más lejanos.\nLuego los más cercanos.\n\nSin nombrarlos.\nSolo escuchá.\nPermitiendo que tu respiración se profundice y haga más consciente con cada inhalación y exhalación.\n\n*🌿 Cuando escuchás, tu mente descansa y hace vacío por dentro...*"},
    {"titulo": "Práctica para esta Noche", "min": 5, "tipo": "Respiración", "cuerpo": "🌙*Práctica para esta Noche*:\n😌*Darte lugar*.\n\n🎄Esta noche puede despertar muchas emociones.\nA veces alegría, a veces nostalgia, a veces cansancio.\nTodo eso también forma parte de estar viv@s.\n\n🥰Buscá un momento a solas, aunque sea breve.\n\n🧘🏽Sentate cómod@.\nApoyá una mano en el pecho y la otra en el abdomen.\n\n😌Inhalá por la nariz.\nExhalá lento, como si suspiraras.\n\n🌿Repetí mínimo 5 veces, dejando que cada sensación, pensamiento, emoción tenga su lugar.\n\n😌Quedate unos segundos en silencio. Autopercibiéndote.\n\nSentí el peso de tu cuerpo, el contacto con el suelo, el ritmo de tu respiración.\nInternamente podés expresar:\n*✨“Ahora estoy acá. Y así como estoy, está bien.”*\n\n🙏🏼Para cerrar, llevá a la mente algo por lo que hoy puedas agradecer: una persona, un gesto, una fortaleza que te sostuvo, etc\n\n😊Permití que ese agradecimiento se asiente con una respiración más.\n\n*🪷“Dar espacio a lo que sentimos también es una forma de amor y presencia.”*\n\n💫Qué la calma y la serenidad hoy se expresen y expandan desde nuestro corazón."},
    {"titulo": "Caminata consciente", "min": 15, "tipo": "Yoga", "cuerpo": "✨Caminata consciente (15 minutos)\n\n😌Si hoy sentís el cuerpo pesado o con necesidad de volver a equilibrarte, regalate esta caminata suave.\n\n😊No es ejercicio, es presencia.\n\n🚶🏿🚶🏻‍♀️Caminá durante 15 minutos, un poco más lento de lo habitual\n\n• Inhalá por nariz durante 3 pasos\n• Exhalá por nariz durante 4 o 5 pasos\n• Dejá que tus brazos se muevan libres\n\n😌Mientras caminás, observá el entorno: los colores, la luz, las formas.\nPercibí los aromas y sonidos del lugar, el aire en contacto con tu piel, la temperatura...\n\n🍄Sentí el contacto de los pies con el suelo y el balanceo suave de tu cuerpo.\n\n🌵Si aparecen pensamientos o sensaciones, seguí caminando, dejando que cada sensación encuentre su lugar.\n\n🌿 Para cerrar (2–3 minutos)\nDetenete.\nApoyá bien los pies en el suelo.\nInhalá profundo por nariz.\nExhalá lento por boca, solo sintiendo el aire entrar y salir.\n\n✨ Dejá que el cuerpo termine de asentarse.\n\n*“Siempre podemos volver a equilibrarnos con pequeños gestos conscientes.”*"},
    {"titulo": "Dejemos que el alma respire", "min": 3, "tipo": "Respiración", "cuerpo": "🌿Dejemos que el alma respire😊 \n\n🌺Descalzate y apoyá los pies en el suelo con presencia.\n\n🍃Inhalá por la nariz contando 4.\nExhalá por la boca contando 6, como si empañaras un espejo.\nCon cada exhalación imaginá que soltás tensión de:\n– la mandíbula\n– los hombros\n– el abdomen\n– las piernas\nRepetí de 4 a 6 veces.\n\n✨Si exhalo lento...\nel cuerpo entiende... la calma llega y todo se siente mejor ...\n\n😌*Aflojemos un momento el cuerpo, aquietemos nuestra mente y dejemos que el alma respire*"},
    {"titulo": "Cierre y gratitud", "min": 4, "tipo": "Gratitud", "cuerpo": "🌿 *Cierre y gratitud*\n\n🌱Antes de que termine este Dia,\nregalate un momento de quietud.\n\n😌Sentate cómodamente,\ndejá que el cuerpo se apoye\ny permitite estar.\nInhalá profundo llenando tus pulmones.\nExhalá lento generando vacío.\n\n🌺Con cada exhalación, tu sistema nervioso se calma, se relaja.\nNo hay nada que hacer,\nsolo permitir que el cuerpo se aquiete.\n\n🌵Repasá en silencio todo lo vivido hasta hoy, sin profundizar.\nLo luminoso y lo difícil.\n\nY después, hacé un gesto de gratitud:\nllamá, escribí o pensá en alguien\nque estuvo, que sostuvo, que te acompañó.\nNo hace falta decir mucho.\nA veces un “gracias por estar”\nhonro mi pasado y creo mi futuro.\n\n✨Hoy honro\n lo vivido y abrazando a quienes nos sostuvieron✨\n\n✨Bendigo a todos y doy gracias por éste compartir. ✨"},
    {"titulo": "Promover el descanso", "min": 3, "tipo": "Respiración", "cuerpo": "🌿 Promover el descanso.\n\n😊De pie, o sentad@ cómodamente, \ninhalá elevando lento los hombros.\nExhalá dejándolos caer\ncon todo su peso.\nRepetí varias veces,\nsin ritmo,\nsiguiendo tu respiración.\n\n🌸Después, con una inhalación,\nabrí suave el pecho,\nllevando los brazos hacia atrás.\nCon la exhalación,\ncerrá el cuerpo,\ncruzando los brazos\ny redondeando la espalda.\n🌱Dejá que el movimiento\nabrace la respiración.\n\n🐞Terminá quedándote en quietud,\nobservando cómo está tu cuerpo ahora.\n\n🦋*Cuando el cuerpo se suelta, descansa.*\n\n✨Trabaja para habitar tu cuerpo con mayor presencia y bienestar 😌 ✨"},
    {"titulo": "Daleee,... hagamos una pausa", "min": 5, "tipo": "Mindfulness", "cuerpo": "🙃 Daleee,... hagamos una pausa !!!\n\n😎 Práctica (10/15') para reducir la velocidad, ansiedad, inquietud o estrés:\n\n1️⃣ Sentate en el suelo o en una silla, como te resulte más cómodo.\nDejá que el peso se apoye. \nCerrá los ojos si lo sentís.\n\n2️⃣ Inhalá llevando suavemente los hombros hacia arriba.\nExhalá soltándolos, sin esfuerzo.\nRepetilo 6 veces.\n\nLuego mové el cuello lento, con cuidado, como si lo acariciaras desde adentro. Hacia un lado y otro haciendo círculos.\n\n3️⃣Inhalá llevando el pecho un poco hacia adelante.\nExhalá redondeando la espalda, suave, sin forzar.\nDejá que el movimiento siga el ritmo natural de tu respiración. Repetilo 6 veces .\n\n4️⃣Permanecé en quietud en la posición que elijas.\nApoyá las manos donde sientas más calma: pecho, abdomen o piernas.\n\n5️⃣Inhalá por la nariz contando hasta 4.\nExhalá x nariz lento contando hasta 6.\nCon cada exhalación, permití que el cuerpo se relaje un poco más. \nSostené la técnica 3'.\n\n6️⃣Repetí internamente:\n*“Suelto el control y descanso en mi interior.”*\n\nQuedate unos minutos en silencio, integrando la experiencia.\n\nQue éste día te abrace suave\ny te recuerde que descansar también es un acto vital de amor 🤍"},
    {"titulo": "Sostenernos en la pausa.", "min": 5, "tipo": "Mindfulness", "cuerpo": "😌Sostenernos en la pausa.\n\n🌿Cuando bajamos el ritmo, muchas veces no aparece calma.\nEn la pausa aparecen culpas, ansiedad y la sensación de no estar haciendo lo suficiente.\n\n🏖️Si estás descansando y te sentís así, no estás fallando.\nEstás habitando un ritmo distinto.\n\n😌 Practiquemos respiración abdominal!\n\n🦋Buscá un lugar tranquilo, podés sentarte o recostarte.\n\n🌸Llevá tus manos al abdomen.\nPermití que tus hombros caigan suavemente.\n\n🌸Inhalá por nariz lenta y profundamente,\ndirigiendo el aire hacia el abdomen.\nSentí cómo tu panza se expande, se eleva al igual que tus manos.\n\n🌸Exhalá largo y continuo por la boca o la nariz,\ndejando que el abdomen descienda sin esfuerzo,\ncomo si el cuerpo supiera exactamente cómo soltar.\n\n🌿Dejá que la exhalación sea más larga que la inhalación. \n\n😌Mientras, podés acompañar el movimiento con estas frases internamente:\n\n✨Al inhalar:\n“Mi valor es constante.”\n\n✨Al exhalar:\n“La pausa también me sostiene.”\n\nQuedate en esta respiración 3' .\n\n🐞Descansar no es perder tiempo: es un espacio donde el cuerpo se reorganiza , se nutre y vuelve a sentirse a salvo."},
    {"titulo": "Sostener una sonrisa.", "min": 5, "tipo": "Mindfulness", "cuerpo": "Hoy te propongo algo simple, alegre y muy poderoso:\n\n😌Sostener una sonrisa.\n\n🙃Una sonrisa sostenida durante al menos 3'\ncambia la química de nuestro cuerpo.\n\n😎Activa sustancias de bienestar,\nle envía señales de calma al sistema nervioso\ny, además, es contagiosa.\n\n🙂*Santosha Mudra*\n\nSostener la sonrisa\nSantosha no es euforia.\n\n😌Es una sonrisa suave, interna,\naunque todo no esté resuelto.\n\n🧘🏽‍♀️Uní las yemas de los pulgares con los índices,\ndejando las manos relajadas.\nApoyalas sobre los muslos o cerca del corazón.\nCerrá los ojos.\nDejá que la respiración sea natural.\nSin forzar,\npermití que aparezca una sonrisa en el rostro, qué estimule la zona de tus pómulos, generá una actitud de content@.\nSostenela.\nRespirala.\nQuedate ahí al menos 3'.\n\nTodo se sentirá mejor luego🤸‍♀️\n\n😊Sostener la sonrisa\ntambién es una forma de práctica, y la podés realizar en todo momento y lugar, sin dejar de hacer lo que estés haciendo. Hacé la prueba y sonreí xq sí, sonreí para vos... nuestra actitud ante la vida felizmente la podemos elegir.🌿"},
    {"titulo": "La magia de la gratitud!!", "min": 5, "tipo": "Gratitud", "cuerpo": "🙂La magia de la gratitud!!🙂\n\n🦋La gratitud empieza cuando valoro todo lo que sí está:\n*la tecnología perfecta de mi cuerpo…\n*el milagro silenciodo de respirar…\n*un hogar que me cobija…\n*seres queridos…\n*la posibilidad de empezar de nuevo.\n\n🌿Cuando nos damos cuenta de eso, algo cambia.\n\n✨ Ahí ocurre la magia:\nen reconocer… y agradecer.\n\n😌Cerrá los ojos.\nInhalá… exhalá lento.\nLlevá tu atención hacia adentro, como si entraras a tu propia casa.\n\n🌿Sentí el peso del cuerpo apoyado.\nNotá dónde estás sosteniendo tensión… \nEn cada exhalación\n✨ aflojá… sueltá… descansá…\n\n🌸Dejá que tu respiración acaricie todo lo que hoy necesita calma.\n\n💗Ahora llevá tus manos al corazón.\nSentí la respiración entrando y saliendo.\n\n💛Generá una actitud interna de agradecimiento y sostenela.\n\n🐞Quedate unos instantes respirando con esa sensación…\ncomo una luz tibia en el pecho.\nSostenela un poquito más...\n\n🌱 Inhalá gratitud, Exhalá gratitud\n\nY recién ahí, empezá a agradecer:\n🙏 Gracias por este cuerpo.\n🙏 Gracias por este aire.\n🙏 Gracias por este hogar.\n🙏 Gracias por… (lo que aparezca)\n\n✨ *Que hoy mi mirada vea lo sagrado en lo simple*."},
    {"titulo": "Estamos viv@s", "min": 5, "tipo": "Mindfulness", "cuerpo": "*Estamos *viv@s*.😍\n\n🙂Hoy te propongo algo simple y profundo: una caminata para volver al aquí y ahora.\n\n✨15', no importa la hora.\n👉🏽En la vereda, en un parque, alrededor de tu casa… o incluso adentro.\n\n🤸‍♀️Lo importante es esto: pausar y estar.\n\n🙂Porque cuando estamos presentes…\nnos damos cuenta de algo esencial:\nestamos *viv@s*.\n\n🌱1)Soltá hombros.\nSentí tu respiración tal como es.\nDejá que el cuerpo llegue a este momento.\n\n🌱2) Empezá a caminar lento.\nSentí los pies tocando el suelo…\ny el cambio del peso de un lado al otro.\nComo si cada paso dijera:\n“estoy acá.”\n\n🌱3) Mientras caminás, abrí tus sentidos.\nPercibí tu respiración.\nMirá con atención.\nEscuchá sonidos cercanos y lejanos.\nSentí el aire en la piel.\nSentí el pulso de estar viv@, tus movimientos.\n\n🌱4) De a poco, dejá que tu caminar se ordene con la respiración.\nSin forzar nada.\nSolo permitiendo que todo se vuelva ritmo.\nUn ritmo tuyo.\n\n🌱5) Y en los últimos minutos, disfrutando de la experiencia y aventura de sentirte, repetí internamente:\n“Vuelvo a mí.”\n\n🌿 Cierre\nDetenete un instante.\nUna mano al corazón.\nRespirá profundo.\nY agradecé…\npor volver la mirada hacia adentro,\nhacia esa tecnología perfecta que hoy está disponible para vos:\ntu cuerpo, tu respiración, tu sentir.\n\nEsa inteligencia viva que te da, en cada paso, la información necesaria para seguir un camino más elegido, más sentido… un camino de disfrute, de presencia, de verdad.\n\n*Porque lo único real es : hoy, este preciso momento.*"},
    {"titulo": "Volver a tu centro.", "min": 4, "tipo": "Respiración", "cuerpo": "🤩Hoy vamos a practicar una técnica muy poderosa y efectiva, para momentos en que necesitás hacer un reset, volver a tu centro, disminuir la ansiedad.\n\n✨Técnica del Suspiro Fisiológico.\n\n🙂Postura de pie, sentad@ o acostad@. Aflojá hombros, mandíbula suave, lengua suelta.\n\n✅ Cómo se hace (1 ciclo)\n\n🌿Inhalá por nariz (suave y normal)\nSin exhalar, hacé una mini inhalación extra arriba (como “llenar el último espacio”)\n🌿Exhalá largo por boca (como un suspiro de alivio hacé incluso el sonido)\n\n😌 Mentalmente podés repitir una frase positiva \"Yo estoy en calma\", \"Confío en qué todo estará bien\", la que sientas.\n\n🔁 Repetí 5 ciclos en total.\n\n👉 Si querés hacerlo más completo:\n2 rondas de 5 ciclos, con 20 segundos de pausa respirando normal entre rondas.\n\nPracticar es la clave, ésa es la magia, tener 1 técnica que te ayude a volver a tu centro."},
    {"titulo": "Liberar tensiónes.", "min": 4, "tipo": "Respiración", "cuerpo": "✨Hoy te invito a liberar tensión de forma consciente \n\n😌Acomodate como estés, sentado/a o recostado/a. \n\n🌿Dejá que el peso caiga. Aflojá la mandíbula, suavizá los hombros.\n\n🌿Inhalá por la nariz… y exhalá lento.\nOtra vez… inhalá…\nExhalá como si el aire ayudara a soltar.\n\n😌Ahora llevá tu atención al cuerpo, como una luz suave que recorre por dentro. Observá tu frente… los ojos… la mandíbula… la garganta… los hombros… el pecho… el vientre… la pelvis… las piernas… los pies.\n\n✨Donde encuentres tensión, no intentes cambiarla rápido. Solo mirala con amabilidad.\n\n🌸Elegí una zona donde sientas carga, rigidez o presión.\n\n🌿Inhalá como si pudieras llevar aire hacia ese lugar.\nExhalá imaginando que esa zona se afloja, se derrite, se ablanda.\n\n🦋Repetilo unas respiraciones…\nY con cada exhalación soltá un poquito más… aunque sea apenas.\n\n😌Para cerrar, sentí el cuerpo entero.\nNotá si hay más espacio, más calma o más presencia.\n\n😊Ahora más presente y en calma, a disfrutar de tu día!!!"},
    {"titulo": "Día sea simple y luminoso", "min": 2, "tipo": "Mindfulness", "cuerpo": "🌸Un sankalpa es una intención que se vuelve dirección.\n\n🌿Una frase que, al repetirse, va creando un surco interno:\nun hábito mental que nos sostiene cuando el mundo se acelera.\n\n😊Hoy entrenemos nuestra actitud con esta semilla:\n\n🌿*“Que mi día sea simple y luminoso.”*\n\n✨Repetila como un mantra a lo largo del día… y volvé a ella cada vez que necesites regresar a vos."},
    {"titulo": "Calmar la mente .", "min": 3, "tipo": "Respiración", "cuerpo": "😎 Hoy te comparto una técnica simple y muy efectiva para calmar la mente y regular el cuerpo:\n*Respiración Cuadrada*\n\n😌Buscá una postura cómoda…\naflojá hombros… relajá la mandíbula… y llevá tu atención al aire entrando y saliendo.\n\n🌿Empezamos:\nInhalá por nariz\n*contando 4\n*retené 4…\n*exhalá lento contando 4…\n*y ahora mantené vacío 4…\n\n🟫Repetí este cuadrado 4 veces.\n\n😌 Como si dibujaras una forma perfecta adentro tuyo.\n\n✨Y en cada vuelta repetí mentalmente:\n‘Yo me equilibro, yo elijo la calma.’\n\n🌿Al terminar, respirá normal… sentí cómo todo vuelve a su lugar."},
    {"titulo": "Práctica para transitar emociones densas", "min": 3, "tipo": "Respiración", "cuerpo": "🌿Las emociones duran segundos.\n\n⚡Es la mente y el cuerpo quienes sostienen su eco.\n\n🌸Por eso, cuando algo intenso aparece, respirar es esencial.\n\n🌿Inhalá por la nariz contando 4, permitiendote reconocer la emoción.\n\n🌿Exhalá por la boca contando 6, cómo si empañaras un espejo, dejando que el cuerpo libere\nla química que esa emoción generó.\n\n🏋🏽‍♀️Podés incluso elevar los brazos al inhalar, y al exhalar soltarlos flexionándote hacia adelante y hacia abajo, soltando todo tu peso, relajando tu espalda y cabeza .\n\n✨No se trata de negar lo que sentís.\n\n✨Se trata de permitir que pase\nsin que quedes atrapad@ en ésa emoción.\n\n😌La respiración limpia el registro.\n\n😌El cuerpo suelta.\n\n😌La mente descansa, para luego poder procesar con calma.\n\n🌿Repetí 3 minutos o hasta sentir más espacio adentro.\n\nFrase interna:\n“Reconozco lo que siento, lo dejo pasar y me libero.”\n\n🧘🏽‍♀️Podés hacer luego una caminata, una práctica de yoga, escuchar música, para ayudarte a sentirte mejor.\n\n🫂Saber acompañarnos a transitar momentos de crisis, hace la diferencia en el resultado de nuestras experiencias."},
    {"titulo": "Respiración para elevar el ánimo", "min": 3, "tipo": "Respiración", "cuerpo": "🙂Cuando la energía está baja o el ánimo decaído, la respiración puede ser una aliada inmediata.\n\nPequeñas pausas, grandes cambios 💛\n\n✨ Practiquemos:\n\n🌿Inhalá por la nariz en 4 tiempos,\nsentí cómo tus pulmones se expanden.\n🌿Exhalá por la nariz en 2 tiempos,\ncomo si soltaras un suspiro suave.\n\n✨Repetí de 5 a 8 veces o 3'.\n\n🌀 Al inhalar, imaginá que entra luz.\n🌀 Al exhalar, soltá el peso innecesario.\n\n🌱 Frase ancla (opcional):\n*\"Confío en mí y doy el siguiente paso.”*"},
    {"titulo": "Para cuando la ansiedad acelera tu mente:", "min": 2, "tipo": "Mindfulness", "cuerpo": "🌿No intentes pensar menos.\n*Cambiá el ritmo de tu cuerpo*.\n\nExhalá más largo de lo que inhalás durante 1 minuto.\n\nSentí el peso de tus pies.\nAflojá la lengua y la mandíbula.\n\nCuando el cuerpo recibe señales de seguridad,\nla mente tiene más posibilidades de desacelerar.\n\n✨ Regulá primero. Resolvé después."},
    {"titulo": "Despertá tu atención en 3 minutos", "min": 3, "tipo": "Mindfulness", "cuerpo": "🥰 Antes de seguir con este día , regalate este pequeño experimento.\n\n1️⃣ Elegí un objeto frente a vos y observá todos los detalles que normalmente pasarías por alto durante 30 segundos.\n\n2️⃣ Cerrá los ojos e intentá recordarlo con la mayor precisión posible.\n\n3️⃣ Abrí los ojos y descubrí cuántas cosas no habías visto.\n\n✨ La atención es como un músculo: cuanto más la entrenamos, más plenamente vivimos cada momento.\n\n🌿 Que en este momento encuentres tiempo para mirar con más calma, respirar con más presencia y descubrir la belleza que suele pasar desapercibida."},
    {"titulo": "Un minuto para despejar la mente", "min": 1, "tipo": "Mindfulness", "cuerpo": "🌿Práctiquemos!!!\n\n🥰Hay momentos en los que sentimos que pensamos demasiado y nuestras decisiones pueden no ser las más acertadas.\n\nProbemos entonces, éste pequeño reinicio:\n\n✨Mirá un punto fijo durante 20 segundos, sin mover la cabeza.\n\nLuego, cerrá los ojos y hacé una inhalación lenta por la nariz.\n\nExhalá largo por la boca, como si empañaras un vidrio.\n\nRepetí 5 veces toda la secuencia.\n\nAl finalizar, antes de abrir los ojos, preguntate en silencio: \"¿Qué es lo único importante ahora?\"\n\nY tu respuesta emergerá ✨\n\n🌱 En apenas un minuto, la mente suele dejar de correr detrás de todo y vuelve a enfocarse en lo esencial.\n\n*En yoga no buscamos hacer más, buscamos estar lo suficientemente presentes para hacer lo necesario en cada momento*"},
    {"titulo": "Regalémosno 3' para equilibrarnos", "min": 3, "tipo": "Respiración", "cuerpo": "🙂Practiquemos! ,volver a nuestro centro, liberar ansiedad, miedos y estrés.\n\n1️⃣ Primer minuto\n\nApoyá tu mano izq sobre tu pecho y la mano derecha sobre tu abdomen. Respirá x nariz llevando el aire principalmente al pecho. Inhalándo y exhalando profundo. Solo observá cómo se siente.\n\n2️⃣ Segundo minuto\n\nAhora dirigí la respiración hacia tu abdomen. Dejá que se expanda al inhalar y descienda al exhalar. El pecho acompaña lo mínimo posible.\n\n3️⃣ Tercer minuto\n\nRelajá tus manos. Inhalá por nariz durante 4 segundos y exhalá durante 6 segundos.\n\nContinuá así, sin esfuerzo, durante un minuto.\n\nAl finalizar, antes de abrir los ojos, volvé a escanear tu cuerpo y percibir tu bienestar.\n\n✨ A veces no hace falta cambiar lo que pensamos. Basta con cambiar la manera en que respiramos para que nuestra mente y cuerpo encuentre un nuevo equilibrio."},
    {"titulo": "Regalemosle un descanso a nuestros ojos", "min": 4, "tipo": "Mindfulness", "cuerpo": "🤓Nuestros ojos trabajan sin pausa durante todo el día.\n\n🌿En yoga existe una práctica muy sencilla llamada Palming, que ayuda a relajar la vista y también al sistema nervioso.\n\n😌Practiquemos!!!\n\n✨ Frotá las palmas de las manos entre sí hasta sentir calor.\n\n✨ Cerrá los ojos y cubrilos suavemente con las palmas, sin ejercer presión. Dejá que la oscuridad y el calor los envuelvan.\n\n✨ Respirá lenta y profundamente durante 1 o 2 minutos.\n\n✨ Repetí éste procedimiento 3 veces. \n\n✨ Luego de la última vez, antes de abrir tus ojos, bajá las manos y parpadeá varias veces. Luego mirá un objeto cercano y, después, uno lejano.\n\nEsta pequeña pausa puede aliviar la fatiga visual, favorecer la relajación y regalarte un momento de verdadera presencia.\n\nDescansar nuestra mirada es también una forma de descansar nuestra mente. 👁️💚"},
    {"titulo": "Donde hay atención, hay transformación", "min": 4, "tipo": "Mindfulness", "cuerpo": "Relajemos nuestra mandíbula… y sentí cómo ése pequeño ajuste cambia todo tu cuerpo.\n\nÉsta práctica es ideal para hacer cuando...\n\nsentís que el estrés se acumula.\n\npasaste mucho tiempo frente a una pantalla.\n\nestás trabajando o estudiando y necesitás una pausa.\n\nnotás la mandíbula apretada o los dientes en contacto.\n\nantes de una conversación importante.\n\nal terminar el día, para ayudar al cuerpo a soltar tensiones.\n\nPractiquemos!!!\n\n😊 Separá apenas tus dientes, apoyá suavemente la lengua detrás de los dientes superiores y dejá que la mandíbula pese.\n\nQuedate así durante un minuto, respirando con naturalidad.\n\n😌Observá cómo se aflojan tu cuello, tus hombros e incluso la expresión de tu rostro.\n\n🙂A veces sostenemos tensión sin darnos cuenta. Cuando la mandíbula se relaja, el cuerpo recibe el mensaje de que puede dejar de estar en alerta.\n\n🌿 En yoga aprendemos que un pequeño cambio en un punto del cuerpo puede transformar el estado de todo nuestro ser."},
    {"titulo": "Meditación de los 5 sonidos", "min": 3, "tipo": "Meditación", "cuerpo": "Antes de irte a dormir, regalate 3 minutos.\n\n🌙Apagá las pantallas por un momento, sentate o recostate cómodamente y cerrá los ojos.\n\n👂 Escuchá el sonido más lejano que puedas percibir.\n\nDespués, encontrá un sonido de distancia media.\n\nLuego, uno muy cercano.\n\nAhora descubrí un cuarto y un quinto sonido que hasta hace un instante pasaban desapercibidos.\n\nPor último, llevá la atención a tu respiración durante cinco inhalaciones y cinco exhalaciones, sin cambiar nada.\n\nSimplemente respirando.\n\n✨ *Cuando la atención deja de correr detrás de los pensamientos, el cuerpo entiende que ya puede descansar. Que tengas una noche en paz*. 🌙"},
    {"titulo": "Práctica de regulación para liberar el estrés laboral", "min": 4, "tipo": "Respiración", "cuerpo": "🌿El estrés sostenido no solo cansa la mente; también deja una huella en el cuerpo. Esta práctica de 4 minutos invita a interrumpir ese circuito y recuperar claridad.\n\n1. Enraizate (30\")\nSentate con ambos pies apoyados en el suelo. Percibí el contacto con la tierra. Dejá que el peso del cuerpo descanse por completo.\n\n2. Exhalación consciente (1')\nInhalá por la nariz en 4 tiempos.\nExhalá lentamente por la nariz en 8 tiempos, sin esfuerzo.\n\n3. Escaneo y liberación (2')\nLlevá la atención a la frente y suavizala.\nRelajá la mandíbula.\nAflojá la garganta.\nSoltá el peso de los hombros.\nLiberá el pecho.\nDescomprimí el abdomen.\nSentí el apoyo de la pelvis.\nRecorré las piernas hasta los pies.\n\nEn cada exhalación repetí internamente:\n\n*\"Suelto lo que no necesito sostener. Mi energía vuelve a mí.\"*\n\n4. Integración (30\")\nLlevá una mano al corazón y otra al abdomen.\n\nRespirá con naturalidad y repetí:\n\n🫂\"La calma no depende de la ausencia de desafíos. Nace de mi capacidad de volver a mi centro, una respiración a la vez.\"\n\nQue esta pausa no sea una huida del trabajo, sino un regreso a vos.\n\n😊 Desde un sistema nervioso regulado, la mente se vuelve más clara, las decisiones más conscientes y la energía se utiliza con mayor inteligencia. <Se editó este mensaje.>"},
    {"titulo": "Práctica para hoy: Volver al centro", "min": 3, "tipo": "Respiración", "cuerpo": "🙂Hay días en los que no hace falta hacer más. Hace falta dispersarse menos.\n\nPractiquemos!!!\n\n• De pie o sentándote cómodamente, apoyá bien ambos pies en el suelo.\n\n• Colocá una mano sobre el pecho y la otra debajo del ombligo.\n\n• Inhalá por la nariz durante 4\".\n\n• Exhalá x nariz lentamente durante 6 \"\n\n• Repetí 8 veces o 3', sintiendo cómo el cuerpo se vuelve más estable con cada exhalación y más presente en cada inhalación.\n\nAl finalizar, preguntate:\n\n🌿¿Qué es lo único realmente importante para mí en este momento?\n\nElegí esa acción y empezá por ahí.\n\n✨ En yoga, volver al centro no es alejarse del mundo exterior; es habitarlo con mayor presencia."},
    {"titulo": "Técnica de los 3 Puntos", "min": 4, "tipo": "Respiración", "cuerpo": "🫠Cuando sientas que tu mente está dispersa o antes de una tarea importante, probá esto:\n\n1. Elegí un punto fijo y miralo durante 20 segundos, sin desviar la vista.\n2. Sin dejar de mirarlo, hacé 5 respiraciones lentas, alargando un poco la exhalación.\n3. Cerrá los ojos 10 segundos e imaginate realizando esa acción con total presencia y claridad.\n4. Abrí los ojos y empezá de inmediato, sin pensarlo más.\n\n🧠 Esta práctica ayuda a reducir las distracciones, enfocar la atención y preparar el cerebro para entrar en \"modo acción\".\n\n🤓Probala antes de estudiar, trabajar, entrenar o tomar una decisión importante. \n\n🌸A veces, un minuto de verdadera presencia cambia por completo la calidad de lo que hacés."},
    {"titulo": "Una práctica de equilibrio", "min": 5, "tipo": "Mindfulness", "cuerpo": "⚖️ *¿Sentís que hoy te cuesta enfocarte, que estás con muchas cosas en la cabeza o necesitás un pequeño reinicio?*\n\n☺️Regalate 3'\n\nUna práctica de equilibrio no solo fortalece piernas y tobillos. También mejora la coordinación, despierta la conciencia corporal y ayuda a que el sistema nervioso salga del estado de alerta.\n\nProbemos esta secuencia:\n\n🌿 1. Explorá tu equilibrio\nParate con los pies juntos.\n\n• Cerrá los ojos durante 20 segundos y observá cómo responde tu cuerpo.\n\n• Luego abrí los ojos, fijá la mirada en un punto frente a vos y permanecé otros 20 segundos.\n\n¿Notaste la diferencia?\n\n🌿 2. Encontrá tu centro\n\nElevá un pie y sostené el equilibrio entre 20 y 30 segundos, respirando con calma. \nRepetí del otro lado.\n\n😌Si te sentís con confianza, probá unos segundos con los ojos cerrados, manteniendo una pared o una silla cerca para mayor seguridad.\n\n✨ En menos de 3' habrás entrenado mucho más que el equilibrio físico,  la atención, la estabilidad y la capacidad de volver al momento presente.\n\n🤸🏽‍♀️En yoga, el equilibrio no se trata de no moverse. \n\nSe trata de encontrar el centro, incluso cuando todo se mueve. 🌿🙏"},
    {"titulo": "Experimento yóguico", "min": 5, "tipo": "Yoga", "cuerpo": "🧪¿La respiración puede cambiar tu movimiento?\n\nDescubrilo en tu propio cuerpo.\n\n🙂Primero, girá lentamente hacia la derecha.\n \n👀Cuándo llegues a tu punto máximo, quédate ahí. No busques llegar más lejos. Solo observá hasta dónde llegás hoy.\n\nVolvé al centro.\n \n😊Hacé lo mismo hacia la izquierda, registra tu punto máximo.\n\nAhora despertá tu columna.\n\n🌿 Balanceate suavemente hacia adelante y hacia atrás. 1'\n\n🌿 Después llevá el torso de un lado al otro, como un árbol que se mueve con el viento con los brazos extendidos al cielo. 1'\n\n🌿 Dibujá un círculo amplio con el pecho. Sentí cómo la respiración acompaña el movimiento. Cambiá de sentido. 1' x cada lado.\n\n🌿 Ahora imaginá un símbolo de infinito (∞) y dibujalo lentamente con el pecho. Hacia un lado y hacia el otro. 1 '\n\n🙂Luego hacelo con la pelvis, dejando que el movimiento sea fluido y sin esfuerzo. 1'\n\n🌿 Terminá con una torsión suave hacia un lado y hacia el otro, dejando que los brazos cuelguen relajados y acompañen el movimiento.\n\n🌿Volvé al centro.\n\nRespirá profundo, y volvé a girar hacia la derecha y luego a la izquierda cómo al principio.\n\n😌¿Llegaste más lejos... o simplemente el movimiento se siente más liviano y flexible?\n\n😊 En yoga creamos las condiciones para que el cuerpo recupere la libertad del movimiento y la mente encuentre un espacio de calma. 🌿\n\n(Ésta pausa activa la podés hacer en cualquier momento para activar tu columna y recuperar energía)"},
    {"titulo": "¿Hace cuánto no relajás tu mirada?", "min": 3, "tipo": "Mindfulness", "cuerpo": "🙂Pasamos gran parte del día enfocando la vista en pantallas, tareas o preocupaciones. \n\n🌿Y cuando la mirada se tensa, el sistema nervioso también.\n\n🌱Hagamos  una pausa.\n\n👀 Mirá hacia el horizonte, o hacia el punto más lejano que puedas encontrar.\n\nSin fijarte en ningún objeto en particular, dejá que la mirada se vuelva amplia y suave durante 3 minutos.\n\nRespirá con naturalidad.\n\n😌Vas a notar que, cuando la mirada se expande, también lo hace la sensación de espacio interno.\n\n✨ A veces, para sentir más calma, no hace falta cerrar los ojos. Basta con aprender a mirar de otra manera. 🙏"},
    {"titulo": "3' hacia el mejor lugar", "min": 3, "tipo": "Visualización", "cuerpo": "En medio de tantas demandas, nuestra atención suele quedar atrapada en lo que pasó o en lo que todavía falta.\n\n❣️Esta práctica es una invitación a regresar a un lugar simple y seguro: tu propia presencia.\n\n✨ Te propongo regalarte 3 minutos:\n\n• Sentate cómodo/a con la columna erguida. \n• Uní las yemas de los dedos índice y pulgar. \n• Apoyá las manos sobre los muslos con las palmas hacia arriba. \n• Cerrá suavemente tus ojos. \n• Observá el movimiento natural de tu respiración.\n\nNo hace falta cambiar nada.\n\nSolo estar presente y acompañar cada inhalación y cada exhalación.\n\n🌱 Observar la respiración aquieta el ruido mental, ayuda a regular el sistema nervioso y nos permite recuperar claridad, equilibrio y conexión con nosotros mismos.\n\nA veces, lo que necesitamos es detenernos unos instantes y volver a casa, dentro nuestro. 💛✨"},
    {"titulo": "Reconfigurémosno", "min": 4, "tipo": "Respiración", "cuerpo": "No todo requiere una respuesta inmediata.\n\n🌺No todo necesita tu energía ahora mismo.\n\nTomate unos minutos para respirar.\n\n✨ Inhalá en 7 tiempos.\n✨ Exhalá en 11 tiempos.\n\n🌬️Y permití que tu exhalación se vuelva lenta, amplia, generosa.\n\n😌Con cada salida de aire, el cuerpo comprende que puede aflojar.\n\nQue puede dejar de prepararse para lo que todavía no sucede.\n\nQue puede descansar en este instante.\n\n🌿 La práctica de hoy no es hacer más.\n\nEs recordarle al sistema nervioso que, por unos minutos, está a salvo.\n\nInhalá 7\nExhalá 11.\n\n🌿La exhalación larga tiene una sabiduría propia:\nafloja lo que estabas sosteniendo sin darte cuenta.\n\nPracticá ésta técnica 3' y volvé a donde la vida realmente ocurre:\n\n*aquí y ahora* 🥰"},
    {"titulo": "Práctica para conectar con nuestra Valentía", "min": 5, "tipo": "Yoga", "cuerpo": "🌱La valentía florece cuando nos sentimos firmes, sostenid@s y presentes.\n\n🌿 Colócate de pie con los pies separados ancho de tus caderas.\n\n🤌Uní la punta del dedo anular con la punta del pulgar. Deja los demás dedos relajados.\n\n1️⃣ Flexioná suavemente las rodillas y comenzá un movimiento lento de subir y bajar unos centímetros, como si estuvieras absorbiendo la fuerza de la tierra a través de las piernas.\n\n2️⃣ Mientras realizás el movimiento, llevá tu atención a los músculos de tus piernas y sentí su fortaleza.\n\n3️⃣ Inhalá por la nariz imaginando que asciende una energía estable y nutritiva desde la tierra hacia tus piernas llegando a tu corazón.\n\n4️⃣ Exhalá sintiendo que esa energía se asienta dentro tuyo, inundando tu cuerpo de confianza y seguridad.\n\n🌿Sostené el movimiento 3'.\n\n😌 Luego, detené el movimiento, mantené el mudra y permanecé inmóvil unos instantes.\n\n✨ Internamente repetite:\n\n\"Yo tengo la valentía para dar el siguiente paso.\"\n\n🤎 Realizá 3 respiraciones profundas, sintiendo la fuerza de la tierra en tus piernas y la valentía en tu corazón.\n\n🌱 La valentía no siempre es avanzar rápido; muchas veces es mantenerse firme en aquello que el corazón sabe que es verdadero."},
    {"titulo": "Práctica antinervios: torsión consciente", "min": 4, "tipo": "Yoga", "cuerpo": "🌿Los estados de nerviosismo suelen generar rigidez en el cuerpo y una sensación de \"carga\" interna. Las torsiones suaves ayudan a liberar tensión acumulada, mejorar la movilidad de la columna y favorecer una respiración más profunda.\n\n✨ Sentate cómodamente con la espalda erguida.\n\n✨ Inhalá creciendo desde la coronilla.\n\n✨ Exhalá girando suavemente el tronco hacia la derecha, sin forzar.\n\n✨ Permanecé allí durante 3 respiraciones lentas.\n\n✨ Inhalá regresando al centro.\n\n✨ Exhalá girando hacia la izquierda, permanecé ahí durante 3 respiraciones profundas.\n\nRepetí el ciclo 3 veces por lado.\n\nAl finalizar, colocá las manos sobre tus piernas y realizá 10 respiraciones lentas observando cómo se siente ahora tu espalda, tu pecho y tu mente.\n\n🌱 Nuestra columna está hecha para moverse. Cuando recupera su fluidez, muchas tensiones físicas y emocionales comienzan a aflojarse naturalmente.\n\nMové la columna, liberá la respiración y regalale un poco más de espacio a tu calma interior. ✨"},
    {"titulo": "Práctiquemos meditar 3'/5'", "min": 3, "tipo": "Meditación", "cuerpo": "Sentate cómodamente con la columna erguida.\n\n😌Uní suavemente la punta del dedo índice con la punta del pulgar, dejando los otros tres dedos extendidos y relajados. Apoya las manos sobre tus muslos con las palmas hacia arriba.\n\n🌿Cerrá tus ojos y lleva tu atención a tu respiración.\n\n🌺No intentes cambiarla ni controlarla.\n\n✨Simplemente observa cómo el aire entra y sale de tu cuerpo.\n\nSentí el movimiento del abdomen, el pecho y el roce del aire en tus fosas nasales.\n\n😌Si aparecen pensamientos, reconocé que están ahí y volvé amablemente a tu respiración.\n\nPermanece así entre 3 y 5 minutos.\n\n🌿 Este mudra favorece la calma mental, la concentración y la actitud de observación serena, creando un espacio interno ideal para conectar con el momento presente.\n\n*\"Cuando observo mi respiración sin intervenir, descubro que la calma ya estaba dentro de mí.\"*💛"},
    {"titulo": "Técnica para Respirar lo bueno", "min": 4, "tipo": "Respiración", "cuerpo": "🥰Nuestra mente tiene una tendencia natural a quedarse enganchada en los problemas. \n\n😌Esta práctica entrena la capacidad de registrar y amplificar aquello que nos hace bien.\n\n✨ Cómo realizarla:\nCerrá suavemente tus ojos.\n\nRecordá algo agradable que hayas vivido hoy. No tiene que ser algo grande: una sonrisa, un momento de calma, una conversación, un rayo de sol.\n\n🌿Mientras inhalás, conectá con esa sensación agradable.\n\n🌺Mientras exhalás, imagina que esa sensación se expande por todo tu cuerpo.\n\nPermanece así durante 3', respirando y permitiendo que esa experiencia positiva ocupe más espacio en tu interior.\n\n🌸 La clave no es buscar una vida perfecta, sino aprender a darle valor y presencia a aquello que nutre, inspira y fortalece.\n\n💛 \"Lo positivo crece cuando le damos atención consciente. \n\n🥰Hoy le regalo unos instantes de presencia a todo lo bueno que ya habita en mi vida.\""},
    {"titulo": "Técnica yóguica para activar cuerpo, mente y ánimo", "min": 3, "tipo": "Respiración", "cuerpo": "😴Si en algún momento sentís que te falta energía, practiquemos!\n\n✨De pie, comenzá a caminar por el lugar elevando un poco más las rodillas de lo habitual.\n\nMientras caminás, sincronizá la respiración: \n\n🦶🏽 3 pasos inhalando por nariz. \n🦶 3 pasos exhalando por nariz.\n\nContinuá durante 3' mínimo.\n\nParece algo muy simple, pero esta coordinación entre movimiento y respiración aumenta la presencia, activa la circulación y ayuda a salir de la sensación de apatía o estancamiento.\n\nAl inhalar podés sumar elevar brazos, y al exhalar los bajás.\n\n✨ Muchas veces la energía no aparece cuando esperamos que llegue. \n\n😊Aparece cuando empezamos a movernos con intención."},
    {"titulo": "Práctica para alinear corazón y mente", "min": 3, "tipo": "Respiración", "cuerpo": "Buscá una posición cómoda. Cerrá tus ojos.\nLlevá una mano al corazón y la otra a tu frente.\n\n🌿Tomá unas respiraciones lentas por nariz, sin forzar.\n\n😌Ahora imaginá que al inhalar, la respiración asciende desde el corazón hacia la mente, llevando calma, confianza y sensibilidad.\n\n❤️Y al exhalar, imaginá que la respiración desciende desde la mente hacia el corazón, llevando claridad, comprensión y serenidad.\n\nContinuá así durante 3 minutos.\n\n🤍Con cada inhalación, el corazón inspira a la mente.\n\n✨Con cada exhalación, la mente acompaña al corazón.\n\nAl finalizar, uní ambas manos frente al pecho y observá por un instante cómo te sentís.\n\n❤️ Que tus pensamientos estén al servicio de tu corazón, y que tu corazón encuentre en tu mente una aliada para manifestarse en el mundo. ✨"},
    {"titulo": "Para esas noches en las que al cuerpo le cuesta bajar el ritmo…", "min": 4, "tipo": "Respiración", "cuerpo": "🌙Probemos ésta respiración yóguica suave y profundamente relajante.\n\n🥰Acostate cómodamente , podés masajear tus pies con algun aceite o crema. Ubicate boca arriba o sobre el lateral derecho, el cuerpo bien apoyado.\n\n🌿Tapá delicadamente la fosa nasal derecha con tu pulgar derecho. Respirá solo por la narina izquierda, lento y largo.\n\n😌Sostené ésta respiración mínimo 3' .\n\n✨En yoga, esta respiración se asocia a la calma, el descanso y la relajación del sistema nervioso.\n\n🌿De a poco, el cuerpo empieza a sentirse más contenido, más liviano… como si entendiera que ya puede aflojar. Sin exigencia. Sin alertas. Sin intentar “dormirse”.\n\n🌜Sentí el movimiento suave al inhalar… y cómo el cuerpo se acomoda cada vez más con cada exhalación.\n\n✨Quedate unos minutos así. Sin buscar resultados.\nY dejá que tu respiración le recuerde a tu cuerpo algo simple: ya podés descansar."},
    {"titulo": "Técnica respiratoria para cuando sentís que la mente no descansa", "min": 3, "tipo": "Respiración", "cuerpo": "✨Hay días donde seguimos adelante… pero por dentro estamos agotados, preocupados o emocionalmente saturados.\n\nEn esos momentos, una exhalación consciente puede ayudar mucho 🌿\n\n😌 Inhalá suave por nariz.\n\n🌺Y exhalá en pequeños soplos por boca, lento y continuos…\ncomo si empañaras un vidrio fraccionando la exhalación brevemente.\n\nHacelo hasta vaciar tus plumones.\n\nDespués dejá que la inhalación vuelva sola.\n\nRepetí entre 7 y 10 veces ✨\n\n🌿Esta forma de exhalar ayuda a descargar tensión, bajar la sobrecarga mental y darle un pequeño descanso al sistema nervioso.\n\nA veces seguir adelante también implica aprender a aflojar un poco el peso que llevamos x dentro."},
    {"titulo": "Técnica con movimiento para momentos de ansiedad", "min": 5, "tipo": "Yoga", "cuerpo": "🙂‍↕️Cuando la ansiedad aparece, muchas veces la respiración se acelera, el pecho se tensiona y la mente empieza a ir demasiado rápido.\n\nAntes de intentar “controlar” lo que sentís, probá darle al cuerpo una señal de calma 🌿\n\n🌸Sentado/a o de pie.\nInhalá profundo por nariz mientras abrís los brazos hacia los lados y expandís suavemente el pecho.\n\n🌿Exhalá lento mientras te abrazás a vos mismo/a, dejando que la columna se flexione suavemente y la cabeza caiga apenas hacia adelante.\n\n😌Aflojá hombros, mandíbula y abdomen.\n\n🌿Inhalá abriendo espacio, extendiendo nuevamente tus brazos abriendo el pecho, sintiendo el aire entrar x tus narinas.\n\n✨Exhalá soltando tensión mientras volvés a abrazarte y flexionarte suavemente, sintiendo tu cuerpo, tus manos y brazos conteniendote✨\n\nRepetí este movimiento lentamente durante 3 minutos mínimo.\n\n🤍Después apoyá una mano en el pecho y otra en el abdomen.\n\n🌿Respirá lento y observá cómo se siente tu cuerpo ahora.\n\n❤️La ansiedad muchas veces necesita menos exigencia y más contención interna.\n\n😌Volver a la respiración, al movimiento y al cuerpo puede ayudarnos a sentir más seguridad, más presencia y más calma 🌿"},
    {"titulo": "Liberemos exceso de energía mental", "min": 4, "tipo": "Respiración", "cuerpo": "🙂‍↕️Muchas veces el exceso de pensamientos y tensión hace que la energía quede “acumulada” en la cabeza y el cuerpo permanezca en alerta.\n\n🔹Por eso aparecen el agotamiento mental, la tensión y la sensación de saturación.\n\n🌸 Esta  técnica nos ayuda a descargar tensiones y devuelve fluidez y armonía a nuestro cuerpo y respiración.\n\n🌿Sentate con comodidad, con los pies bien apoyados en el suelo.\n\n*Inhalá profundo por nariz.\n\n*Al exhalar, apretá las manos con fuerza… como si enviaras hacia ellas todo el exceso de tensión mental.\n\n*Después relajá completamente los dedos, las manos y los hombros ✨\n\n🌿Repetí lentamente entre 5 y 7 veces.\n\n😌Al terminar, quedate unos segundos sintiendo tu cuerpo.\n\n🌿Calmar o despejar nuestra mente no es pensar más o más estímulo distractivo.\n\n🌱A veces lo que necesita es pausa, respiración y presencia."},
    {"titulo": "Práctica para volver al presente", "min": 2, "tipo": "Mindfulness", "cuerpo": "😌Inhalá profundo por nariz en 4 tiempos\n🌿Sostené 2 tiempos\n🌸Exhalá lento en 6 tiempos \n\nRepetí 5 veces 🌿\n\n✨ Ésta técnica le transmite calma a nuestro sistema nervioso.\n\n🙃A veces no necesitamos resolver todo… sólo volver al cuerpo."},
    {"titulo": "En silencio pasan cosas", "min": 4, "tipo": "Mindfulness", "cuerpo": "😌 Elegí un momento del día para hacer algo sin estímulo de fondo.\n\n✨Sin música.\nSin podcast.\nSin mirar el celular.\n\n😊 Solo vos haciendo eso.\n\n🌴Puede ser cocinar, caminar, ordenar, tomar mate.\n\n🌿Mientras lo hacés, respirá por tu nariz y sentí tu cuerpo en la acción, los sonidos del entorno, experimentá el silencio.\n\n✨ A veces, llenamos todos los espacios\nporque nos cuesta habitar el silencio, ése momento mano a mano con un@ mism@.\n\n🌸Pero cuando bajan los estímulos,\naparece algo muy valioso: *presencia*\n\n🌿Y una sensación de descanso\nque no viene de frenar,\nsino de estar realmente ahí.\n\n🪷Bajar el volumen externo aumenta el volumen interior, a veces es incómodo y difícil, no es necesario forzar, sólo con darnos cuenta podemos trabajar para poder lograrlo.\n\n🥰Y cuando lo logramos, surge la magia de escuchar nuestra voz interior...\n\n🤍Hacer silencio promueve el autoconocimiento y bienestar."},
    {"titulo": "Escucha plena...", "min": 4, "tipo": "Mindfulness", "cuerpo": "🌴 En algún momento del día,\ncuando alguien te hable…\n\n🙂‍↕️no pienses qué vas a responder.\n\n✨Solo escuchá.\n\n🌿Y mientras escuchás, sentí la respiración por nariz\ny el cuerpo quieto.\n\n🌼Si aparece la respuesta en tu cabeza, no la sigas.\n\n🌿Volvé a escuchar.\n\nQuedate ahí hasta que la otra persona termine.\n\n🌿Si tu mente se va a lo que vas a decir,\nvolvé, escuchá hasta el final.\n\n✨ Muchas veces no escuchamos porque sentimos que no hay tiempo.\n\nQue tenemos que responder rápido,\nseguir haciendo, resolver.\n\n🌸Esa urgencia genera ansiedad y nos saca del momento.\n\n😊Cuando frenás eso,\nno solo escuchás mejor, también baja esa sensación de apuro y todo se vuelve más claro.\n\n✨ Esto entrena presencia en la escucha.\n\n🥰Y cambia completamente\nla forma en que te vinculás y la experiencia de encuentro con tu entorno."},
    {"titulo": "Practiquemos meditación en el rol", "min": 3, "tipo": "Meditación", "cuerpo": "🤓Elegí una sola cosa para hacer.\n\n✨Mientras la hacés, mantené la atención en la respiración por nariz\ny en tu cuerpo en movimiento.\n\n🌸Cada vez que te distraigas\n(o quieras cambiar de tarea), volvé el foco a tu respiración y lo que estás haciendo.\n\n😌 Terminá esa acción.\n\n🌿Y recién después, pasá a la siguiente.\n\n✨ Esto entrena sostenerte en una sola cosa.\n\n🤎 A quedarte en lo que sea qué estés haciendo o compartiendo.\n\n😊Y en ese quedarte,\ncuando estás ahí de verdad, aparece más presencia, más disfrute, y la posibilidad de dar lo mejor de vos en ese momento.\n\n☺️Esto es meditar en el rol, estar presente y conciente de lo que estás haciendo, es estar plenamente viv@."},
    {"titulo": "Si hoy estás con dispersión, podés probar esto", "min": 3, "tipo": "Respiración", "cuerpo": "😌Sentate alineá tu columna y apoyá bien los pies en el suelo.\n\n🌿Inhalá por nariz en 5 tiempos y exhalá x nariz en 5 tiempos.\n\n🌸Mantené ese ritmo.\n\n🐞Cuando tengas la dinámica respiratoria incorporada sumá:\n\n🌸En cada inhalación, proyectá un poco más la espalda hacia el cielo, vas a sentir que crecés.\n\n🌸Y en cada exhalación, aflojá los hombros.\n\n✨Inhalá… crecés\n      Exhalá… soltás\n\nSostené 3 minutos.\n\nSi la mente se va, volvé al ritmo y al cuerpo.\n\n✨ El ritmo parejo y el movimiento sutil ordenan la atención y te traen foco nuevamente."},
    {"titulo": "Cuando la ansiedad crece", "min": 3, "tipo": "Mindfulness", "cuerpo": "😳Probá llevar las manos a tu abdomen, abrí bien tus ojos y mirá a tu alrededor.\n\n🌸Nombrá en voz baja (o mentalmente) 5 cosas que ves.\n\n🐞Después 4 cosas que podés tocar.\n\n🦋 Luego reconocé 3 sonidos que podés escuchár en ése momento.\n\nAndá lento.\n\nNo lo hagas en automático.\n\n🙂‍↕️La ansiedad te saca de la experiencia del presente y te encierra en tu cabeza.\n\n✨ Ésta práctica te trae de vuelta al cuerpo, a lo real, a lo que sí está pasando ahora.\n\n🌿Y desde ahí, tu sistema empieza a calmarse."},
    {"titulo": "Quedarte un minuto más", "min": 1, "tipo": "Mindfulness", "cuerpo": "🙂Practiquemos esto:\n\n🌿En algún momento del día, cuando estés por terminar algo\no por pasar a lo siguiente…\n\n*quedate un minuto más.*\n\n🙂Si estabas sentad@,\nno te levantes enseguida.\n\n😊Si estabas por irte,\nesperá un momento.\n\n🌸No hagas nada en ese tiempo.\n\nSolo quedate.\n\n✨ Con esto entrenamos salir del automático y elegir cómo queremos seguir.\n\n🐞Ese minuto parece nada… pero cambia desde dónde seguimos.\n\nNo es perder tiempo,\nes empezar a habitarlo distinto.\n\n🦋Es el momento donde dejás de correr y empezás a estar presente."},
    {"titulo": "Desacelerar es necesario!", "min": 2, "tipo": "Mindfulness", "cuerpo": "🤯Cuándo te sientas en estado de saturación o agobio podés probar éste tips:\n\n🚶🏽‍♀️ Dónde estés, comenzá a caminar más lento, durante 3'.\n\nNada más.\n\n🌿Sentí tus pasos, el peso de tu cuerpo, tu ritmo, tu respiración, percibí todo a tu alrededor, lento sin prisa.\n\n😌Este cambio mínimo, ésta pequeña pausa, ya baja la intensidad, te lo vas agradecer."},
    {"titulo": "Salir del automático, es lo que nos permite disfrutar de la vida", "min": 4, "tipo": "Mindfulness", "cuerpo": "😊Hoy probá esto en algún momento del día:\n\n🌿 Cuando estés por hacer algo en automático(mirar el celular, responder rápido, seguir de largo, etc…)\n\n⛔ detenete.\n\nSolo un instante.\n\nY preguntate:\n\n🤔¿Necesito hacer esto ahora?\n\nNo para frenarte, sino para darte cuenta desde dónde estás actuando.\n\n*¿Es impulso?\n*¿Incomodidad?\n*¿Costumbre?\n*¿Ansiedad?\n*¿Enojo?\n\n😌Sentí tu cuerpo antes de seguir, en él vas a percibir la respuesta, puede ser xq te des cuenta que hay tensión, alerta, etc.\n\n✨Ese segundo de pausa consciente ya es práctica y recalibracion.\n\n🥰 El cuerpo empieza a aflojar, sale del modo alerta y se vuelve más disponible.\n\n✨ Y cuando aparece la conciencia, también aparece la posibilidad de elegir."},
    {"titulo": "Micro práctica para calmarnos y  regularnos en cualquier momento.", "min": 3, "tipo": "Respiración", "cuerpo": "🌿 Si percibis que algo te genera ansiedad, tensión, malestar, no intentes controlarlo.\n\nProbá esto:\n\n🌿Inhalá por nariz,y al exhalar,hacelo más lento y más largo, el doble de tiempo.\n\n✨Dejá que el aire salga como un suspiro suave.\n\n🌿Ahora sumale a la exhalación, el sonido mmm…\n\n🙌🏽Repetilo varias veces, 3' alcanza.\n\n😌 La calma se hará presente en vos y podrás seguir con tu momento desde un mejor lugar."},
    {"titulo": "No cambies nada, sólo observá .", "min": 5, "tipo": "Mindfulness", "cuerpo": "*Cuando el cuello, los hombros y la mandíbula cargan con todo…*\n\n🥰 Practiquemos antes de seguir con el día, una pausa de 5 minutos.\n\n😌Llevá la atención a tu cuello, tus hombros y tu mandíbula.\n\n🤔No cambies nada, sólo observá:\n¿Están subidos? ¿Apretados? ¿Pesados?\nSolo observá.\n\n😌Ahora, con la exhalación soltalos\n\n🌿Inspirá por la nariz.\n\n🌿Al exhalar, dejá caer los hombros conscientemente.\n\n*No los empujes. Solo permitíles bajar.\n\n🌿Repetí 3 veces\n\nMovimiento suave lateral\n\n🙃Llevá una oreja hacia el hombro del mismo lado.\n\n*Quedáte ahí 4 o 5 respiraciones.Sin forzar. Sin apuro.Cambiá de lado.\n\n✨Dibujá círculos lentos con los hombros hacia atrás.\nComo si quisieras que los omóplatos se encuentren.\n\n*3 círculos lentos.Muy lentos.\n\n✨Invertí el sentido. 3 círculos hacia adelante.\n\n🙃 Liberá tu mandíbula.Cerrá los ojos un momento.\n\n*Pasá la lengua suavemente por detrás de los dientes superiores.\n\n*Sentí cómo la mandíbula empieza a aflojarse sola.\n\n*Ahora dejá caer el mentón levemente, como si la boca quisiera entreabrirse.\n\n🙃Quedáte ahí 3 respiraciones.\n\n🙃Ese espacio entre los dientes es la señal de que soltaste.\n\n🌿Volvé al centro.\n🌿Exhalá con la boca abierta, como un suspiro largo.\nY seguí.\n\n✨ La tensión no siempre desaparece. Pero cambia cuando la escuchás.\n\n🌿 En lo simple, también hay transformación."},
    {"titulo": "Estar donde estamos", "min": 3, "tipo": "Mindfulness", "cuerpo": "🙂Hoy no te voy a proponer nada complejo.\n\nSolo esto:\n\n🙃En algún momento del día,date cuenta de dónde estás.\n\n🙃No en la cabeza.En el cuerpo.\n\n😌Sentí el suelo bajo tus pies.\n😌El aire entrando y saliendo.\n😌El momento tal como es a partir de todas tus sensaciones y percepciones.\n\n☺️Sin cambiarlo.Sin apurarlo.\n\n💫Solo estando.\n\n🌿A veces no estamos cansados, estamos ausentes.\n\n✨ Probá hacer de esto un hábito.Volver a sentirte, varias veces en el día.\n\n🪷Ahí empieza a cambiar todo, porque podés darte cuenta de si estás cómodo o no, percibir qué necesitas, que ya no querés más, escucharte, animarte a expresarte.\n\n🥰Volver al presente es volver a la vida."},
    {"titulo": "Nuestro estado", "min": 3, "tipo": "Respiración", "cuerpo": "🙂A veces no podemos cambiar lo que nos pasa, pero \nnecesitamos cambiar cómo estamos.\n\n🙃 Y eso sí podemos hacerlo!!!\n\n✨Probá :\n\n😎De pie o sentado/a, llevá tu atención al cuerpo.\n\n🌿Inhalá profundo por nariz…\ny al exhalar, soltá con un suspiro.\n\n😌Ahora sumá éste gesto:\n\n🌿Inhalando abrí y expandí tu pecho, ahora elevá suavemente tu mentón hasta focalizar tu mirada en la unión del techo con la pared.\n\n😌Respirá así unas 7/8 veces, Inhalando x nariz, exhalando x boca.\n\n🥰 Sentí cómo cambia tu estado interno.\n\n🙃No es lo mismo habitar un cuerpo cerrado, que un cuerpo disponible.\n\n✨ A veces el primer paso no es resolver…\nes cambiar la energía desde donde estás."},
    {"titulo": "Activemos el cuerpo desde la respiración .", "min": 4, "tipo": "Respiración", "cuerpo": "🌿Cuando hay cansancio, pesadez o poca energía,\npodemos activar el cuerpo desde la respiración.\n\n🙂Practiquemos!!!\n\n😌Sentate cómodo/a, con la espalda erguida.\n\n😌Inhalá por nariz en 3 tiempos:\nprimero lleva el aire a la zona de clavículas, luego tórax y x último abdomen.\n😌Exhalá por nariz en un solo tiempo, primero desde el abdomen, luego tórax y por último quitás el aire de la zona de clavículas.\n\n🙂Hacé la respiración un poco más activa,\nmarcando bien la inhalación.\n\n🙃Repetí de 8 a 10 veces. Ideal 3'.\n\n😍 Sentí cómo tu cuerpo se va activando \ny la energía empieza a moverse.\n\n✨ Esta respiración ayuda a salir de estados de inercia\ny volver a la acción con más claridad.\n\n😎El cuerpo responde cuando lo activamos con conciencia. 🌿"},
    {"titulo": "Práctica para  descargar exceso de energía y aliviarnos", "min": 3, "tipo": "Respiración", "cuerpo": "✨A veces no estamos cansados…\nestamos sobrecargados.\n\n🧍🏽‍♂️De pie, con los pies bien apoyados.\n\n😎 Empecemos a mover suavemente el cuerpo:\nbalanceate, soltá brazos, dejá que haya un pequeño rebote en las rodillas.\n\n🙃No busques forma.\n🙃Buscá soltar.\n\n😌Después de unos segundos, sumá la respiración:\n\n🌿Inhalá por nariz\ny al exhalar soltá por boca con sonido\ncomo un suspiro.\n\n😊Hacelo varias veces. 3' ideal\n\n😌Sentí cómo el cuerpo se va descargando.\n\n🍃De a poco, dejá que el movimiento se detenga.\n\n☺️Observá.\n¿Cómo se siente ahora el cuerpo?\n\n🌿A veces no necesitamos entender…\nnecesitamos soltar lo acumulado.\n\n✨ El movimiento y la respiración consciente también es una forma de limpiar lo interno."},
    {"titulo": "Empezá a moverte libremente.", "min": 3, "tipo": "Yoga", "cuerpo": "🌿*A veces no evitamos movernos, evitamos sentir lo que el cuerpo nos muestra*.\n\nProbá esto:\n\n🌿 Empezá a moverte libremente.\n\n😊Sin forma, sin técnica.\nY mientras te movés… observá:\n\n🤔¿dónde se corta el movimiento?\n🧐¿dónde aparece incomodidad?\n🤨¿dónde querés frenar?\n\nAhí.\n\n😌Quedate un poquito más.\n😌Respirá ahí.\n\n🙃Movete apenas dentro de ese límite.\n\n✨Sin forzar.\n✨Pero sin salir corriendo.\n\n🙃Tal vez no se trata de soltar todo, sino de animarte a entrar."},
    {"titulo": "Práctica para ordenarnos internamente", "min": 3, "tipo": "Respiración", "cuerpo": "🥴No todo lo que nos pasa es visible.\n\n🙂‍↕️Muchas veces lo que pesa es energía que no terminamos de procesar.\n\n⭐Hoy, en algún momento del día, probá esto:\n\n*Detenete.\n*Cerrá los ojos.\n*Relajá tu postura.\n\n🌿Inhalá profundo x nariz, en 4 tiempos llenando suavemente tus pulmones\n🌿y al exhalar por la nariz , vas a ir soltando el aire fraccionadamente, de a poquito, en 6 tiempos o más, mientras generás la actitud de sentir que ordenás hacia adentro.\n\n✨Como si cada respiración\nacomodara lo que está disperso.\n\n🌿 Repetí ésta técnica 3'.\n\n😊No hace falta entender.\n😌Solo permitir.\n\n🤍A veces el bienestar aparece\ncuando dejamos de intervenir y resistir tanto."},
    {"titulo": "Solo necesitas una respiración profunda.", "min": 2, "tipo": "Respiración", "cuerpo": "🌿De pie, llevá los pies firmes al suelo, sentí que te enraizás.\n\n😌Inhalá nariz elevando los brazos.\n✨Sentí cómo la energía se eleva\ndesde el abdomen por la espalda\nhasta tus manos.\n\n😌Exhalá bajando lentamente los brazos.\n\n🌿Repetilo 3' acompañando el movimiento con la respiración.\n\n✨A veces lo que nos oprime\nsolo necesita una respiración profunda\npara empezar a aflojar."},
    {"titulo": "Reset respiratorio", "min": 3, "tipo": "Respiración", "cuerpo": "🙂Practiquemos y cambiá tu día en menos de 5'!!!\n\n☺️Detenete un momento.\n\n😌Inhalá por la nariz\nhasta llenar completamente tus pulmones.\n\n😌Luego exhalá lento, soltando todo el aire. Hacé vacío.\n\n🌿Repetí esta respiración 4 veces.\n\n🦋En la quinta respiración, simplemente\nrespirá normal.\n\nEso completa un ciclo.\n\n⭐Repetí 3 ciclos.\n\n☺️ Este pequeño reset ayuda a\nliberar tensión, ordenar la energía y calmar la mente.\n\n 🪷El yoga vive en estos pequeños momentos\nde respiración consciente y vuelta al presente."},
    {"titulo": "Cuidemos nuestra atención", "min": 3, "tipo": "Mindfulness", "cuerpo": "🙂*Qué tú Ser sea generador de calma, transformalo en una práctica diaria*\n\n🥴Si en algún momento del día notás tensión, malhumor, inquietud, rigidez en el cuello o en el abdomen, tal vez haya un pensamiento repetitivo o una emoción ocupando demasiado espacio en tu mente.\n\n😌Hoy te propongo 3 recordatorios para cuidar tu atención:\n\n⏰• Poné una alarma en el celular 2 o 3 veces durante el día.\n\n🙂‍↕️Cuando suene, detenete un momento, respirá profundo y observá qué está ocurriendo en tu mente.\n\n📝• Dejá un pequeño recordatorio visual (un papelito, una palabra, una imagen).\n\n🤔Cada vez que lo veas, preguntate:\n¿Dónde está mi atención ahora?\n\n😉• Si aparece un pensamiento que te genera miedo, preocupación o angustia, probá llevar tu mente hacia un pensamiento *opuesto amable y constructivo*.\n\n🌿 Regalate unos minutos de pausa.\n\n🌞Mirá el cielo, la naturaleza o algo que te haga bien.\n\n😌Durante 3 minutos respirá conscientemente\ny dejá que el cuerpo y la mente se acomoden.\n\n🌿Respirá… y recordá que todo finalmente va a estar bien.\n\n✨Habitar el presente es una práctica que nos conecta con la vida y aquieta la mente.\n\n🪷Nuestra atención también se entrena.\n\n⭐Probalo hoy y observá qué cambia en vos. <Se editó este mensaje.>"},
    {"titulo": "Pausa activa de 10' para resertearnos!", "min": 10, "tipo": "Respiración", "cuerpo": "🌬️ 1. Despertemos* nuestro cuerpo (2 min)\n\n🙂De pie, inhalá y exhalá máxima capacidad.\n\n*Mové hombros hacia atrás\n\n*Balanceá brazos sueltos\n\n*Aflojá mandíbula\n\n*Sacudí manos y piernas\n\n*Respirá naturalmente \n\n🌊 2. Movimiento respirado (2 min)\n\n😌Inhalá x nariz máxima capacidad→ brazos suben por los costados bien alto, estirate al cielo \n\n😌Exhalá completamente x nariz→ flexioná tus piernas y agachandote abrazá tus rodillas x detrás, relajando cabeza y espalda.\n\n☺️ Incorporate lento, vértebra a vértebra.\n\n 6–8 repeticiones.\n\n🌱 3. Movimiento regulador (2 min)\n\n👉Inhalá → abrí tus brazos ampliamente \n\n👉🏽Exhalá → abrazate suave\n\nAlterná el cruce de brazos cada vez.\n\nSentí: como si te recibieras nuevamente, abrazate y desplegate con la mayor presencia y amor posible.\n\nRepetí 6–8 veces.\n\n🌬️ 4. Respiración expansiva (3 min)\n\n🌿Manos en costillas.\n✨Inhalá: abdomen → pecho → clavículas.\n\n✨Exhalá: clavículas → pecho → abdomen.\n\n🌊Como una ola.\n\n🌿 Detené todo movimiento, relajate un instante.\n\n😌Observá cómo está ahora tu respiración, cómo se siente tu cuerpo...\n\n✨ Qué éste reset te acompañe el resto de tu día.\n\n❤️Una pausa pequeña puede cambiar todo.\n\n🪷Practicar yoga es volver a vos."},
    {"titulo": "Cuando el miedo aparece, volvemos a la tierra", "min": 4, "tipo": "Respiración", "cuerpo": "😍Hagamos una pausa para volver a sentir seguridad.\n\n😌Sentate cómodo/a.\nApoyá bien los pies o las piernas sobre el suelo.\n\n🫴🏽Uní la punta del dedo anular con el pulgar.\n\n👉 Este gesto se llama Pritivi Mudra, es mudra de la tierra.\nRepresenta estabilidad, confianza y seguridad.\n\n😌Cerrá tus ojos.\n\n🌿Inhalá lento por la nariz en 4 tiempos.\n🌿Retené el aire 4 tiempos.\n🌿Exhalá en 4 tiempos \n🌿Hacé una pausa sin aire en 4 tiempos.\n\nSostené ésta respiración 3'.\n\nSentí la tierra firme qué está debajo tuyo, esa la tierra que te sostiene.\n\nCon cada exhalación repetí internamente:\n*Yo soy seguridad, yo soy valor*\n\nSi aparece miedo, no lo rechaces.\nSolo dejalo apoyarse también.\n\n✨Soltá tus manos.\n✨Sentí el peso del cuerpo.\n✨Tu respiración calmada.\n\n🌿*La seguridad también se practica.*\n*Y siempre se empieza respirando.*"},
    {"titulo": "Soltemos lo que pesa", "min": 4, "tipo": "Yoga", "cuerpo": "🥴A veces el cuerpo sigue sosteniendo cosas que ya pasaron.\n\n🙂Practiquemos soltar!\n\n😌Parate o sentate cómoda/o.\n\n👐🏽Entrelazá las manos frente a tu pecho.\n\n🌿Inhalá suave.\n\n🌬️Al exhalar, estirá los brazos hacia adelante como si empujaras lejos aquello que hoy pesa.\n\n🌿Sentí tu pecho expandirse y tu espalda relajarse.\n\n🙂 Repetí ésta práctica de 1 a 3 minutos.\n \n😌Al finalizar, inhalá nuevamente estirandote con los brazos hacia el cielo.\n\n🌬️Y al exhalar, soltá los brazos lentamente, dejándolos caer al costado de tu cuerpo.\n\n🥰 Repetilo tres veces, sin apuro.\n\n✨Hacé una pequeña pausa.\n\n💫Observá cómo se siente ahora tu abdomen, tu pecho, tus hombros y espalda…\n\n*A veces empezar o terminar  de soltar algo,  comienza con la intención, através de un gesto pequeño*."},
    {"titulo": "Práctica de observación mental consciente", "min": 3, "tipo": "Mindfulness", "cuerpo": "😌Hacé una pausa.\nRespirá natural, sin cambiar nada.\n\n😌 Observá qué pensamiento está activo ahora.\nSin juzgar.\n\n🚫Si no te ayuda,\nhacé un stop interno.\n\n🌸Elegí uno opuesto, más amable, uno que te aliente o sume.\n\n– de “no puedo” → *“hago lo que puedo ahora”*\n\n– de “todo está mal” → *“hay algo que sí está bien”*\n\n– de “esto me supera” → *“respiro y sigo paso a paso”*\n\n🌿No se trata de negar o juzgar lo que pensamos,\nsino de limpiar lo que no suma.\n\nFrase interna:\n*“Lo que cultivo en el jardín de mi mente, florece en mi realidad.”*"},
    {"titulo": "Respiración para refrescarnos", "min": 3, "tipo": "Respiración", "cuerpo": "🌞En días cuando estamos sofocados, podemos refrescarnos internamente con ésta técnica.\n\n😌Relajá la boca.\nDejá que la lengua forme un pequeño canal , cómo un tubito, una U.\n\n🌿Inhalá suave por la boca, que el aire ingrese x ése canal. \n☺️Cerra tu boca y sintiendo ésa frescura, vas a exhalár lento por nariz.\n\n😌Repetí 3', sin apuro.\n\n💟Al finalizar, quedate reposando un momento, sientiendo cómo el cuerpo se alivia con ésta pausa refrescante🌿"},
    {"titulo": "Técnica de orientación para la ansiedad", "min": 4, "tipo": "Mindfulness", "cuerpo": "🌿Cuando la ansiedad aparece,\nel cuerpo necesita volver al presente.\n\n🥰Practiquemos!\n\n✨Sentad@s o parados con los pies bien apoyados y los ojos cerrados , vamos a comenzar exhalando todo el aire.\n\n🌿Abrimos los ojos y vamos a nombrar mentalmente *5* cosas que veamos a nuestro alrededor.\n\n🌿Luego vamos a registrar *3* sonidos que podamos percibir, cercanos o lejanos.\n\n🌿 Llevamos ahora la atención al cuerpo y reconocemos *2* sensaciones físicas\n(el peso del cuerpo, el apoyo de los pies, la temperatura, etc).\n\n🌿Inhalamos suave por la nariz.\nExhalamos lento por la boca.\n\nPodemos repetir las veces que necesitemos hasta experimentar calma.\n\n🫂De a poco, el cuerpo se irá calmando y la mente ordenando .\n\n🙃\"Aprende a mirar lo que ya miraste, y trata de ver lo que no viste\".."},
    {"titulo": "Activemos nuestra energía", "min": 10, "tipo": "Yoga", "cuerpo": "👉 Práctica de 10 minutos\n\n1️⃣ Sacudí brazos y manos durante 1 minuto.\nSoltá hombros y mandíbula.\n\n2️⃣ Manos en muslos.\nInhalá abriendo pecho.\nExhalá redondeando espalda.\nMové la columna lenta y fluidamente. (Gato contento/gato enojado)\nRepetí durante 2 minutos.\n\n3️⃣ Torsiones suaves de torso, brazos sueltos.\nDejá que el movimiento libere tensión. (2 min)\n\n4️⃣ Paso atrás alternado. (Estocada) Abrí el pecho al inhalar, volvés y cambiás de pié. (2 min)\n\n5️⃣ Balanceo suave adelante y atrás.\nSentí equilibrio y estabilidad en tus pies, podés cerrar tus ojos. (1 min)\n\n🌬 Cierre\n\nDe pie, inhalá elevando los brazos por los costados.\n\n🌬 Exhalá bajándolos lentamente, como si empujaras el aire.\n\nRepetí 5 veces.\n\nEn la última exhalación, quedate unos segundos sintiendo tu cuerpo.\n\n✨ *Donde hay movimiento, se activa la vida*."},
    {"titulo": "Nos preparamos para descansar", "min": 4, "tipo": "Respiración", "cuerpo": "😌Acostate cómodo/a.\n\n✨Sentí el peso del cuerpo sobre la cama.\n\n🌿Primero, regalate un suspiro profundo.\n\n😌Inhalá por nariz.\nSin soltar el aire, tomá un poquito más.\n😌Y exhalá largo por boca, como si empañaras un vidrio.\n\nHacelo tres veces.\n\nEn cada exhalación pensá:\n“Ahora puedo soltar es momento de decansar.”\n\n☺️ Ahora respirá solo por nariz, lento.\n\nInhalá contando 4.\nExhalá contando 6.\n\nSin forzar.\nSolo dejando que la exhalación sea un poco más larga.\n\n🌜Sentí cómo tu cuerpo empieza a entender que ya no tiene que sostener el día.\n\n😌Relajá tu frente.\n😌Soltá el peso de tus parpados.\n😌Aflojá tu mandíbula\n😌Liberá la tensión de tu cuello.\n😌Sentí tus hombros pesados, tu abdomen tibio y blando.\n\n🌿Por último \n🙏🏽Agradecemos cada experiencia de este día.\n🫂Soltamos lo que hicimos y lo que no.\n✨Y nos dejamos sostener por la noche,\nabriéndonos a un descanso reparador."},
    {"titulo": "No todo cansancio es falta de sueño", "min": 3, "tipo": "Respiración", "cuerpo": "🌿A veces es una respiración corta.\n🌿A veces es tensión acumulada en cuello y abdomen\n🌿A veces es no haber pausado en todo el día.\n\n🙂Practiquemos ahorita:\n\n😌Inhalá llevando el aire primero al \nabdomen, después al pecho, y por último hasta las clavículas.\n\n😌Exhalá soltando lento:\nprimero abdomen, luego pecho, y por último clavículas.\n\n🪷Repetilo 5 veces.\n\n✨Sentí cómo cambia la energía en tu cuerpo.\n\n🪷Esto es yoga.\n\n🪷Un entrenamiento para volver a tu eje cuando todo afuera se acelera.\n\n🥰Y cuanto más lo practicás, más disponible estás, desde tu mejor lugar,  para disfrutar tu vida."},
    {"titulo": "Volver a la experiencia .", "min": 5, "tipo": "Mindfulness", "cuerpo": "🌿 Aveces encontramos a nuestra mente adelantándose a mañana, pensando en todo lo que viene.\n\n😌 Hoy practiquemos algo diferente: volver a la experiencia que estamos viviendo ahora, dejando por un momento el multitasking mental.\n\n🙂Conectate con el rol que estés habitando (padre, madre, amig@, pareja, hij@, etc).\n\n👩🏽‍🍳 Si estás cocinando, percibí los aromas, los sabores,los sonidos que aparecen mientras preparás los alimentos.\n\n🏖️ Si estás paseando, impregnate de los colores, de los sonidos, del contacto de tus pasos con el suelo.\n\n🥰 Si estás compartiendo con alguien, mirá sus ojos, sus expresiones, escuchá atentamente, observá sus movimientos y aquello que intenta transmitirte.\n\n😌 Si estás descansando, enviá conscientemente a tu cuerpo la orden de aflojar, de soltar.\n\n🙏🏽Y si atravesás una situación incómoda, predisponete a conectar con tu fortaleza, con la valentía de seguir avanzando, aunque sea un minuto a la vez.\n\n🙂 Sé en tu rol lo mejor que puedas, al conectarcte con el momento podés disfrutar de lo que está pasando y hacer de ése presente tu mejor presente.\n\n🕉️ En Dharma Yoga, la práctica también es darnos cuenta de que la vida es aquí y ahora, habitándonos plenamente en presente éso también es meditar, y nos vuelve más felices.🤍"},
    {"titulo": "Respiración 360°", "min": 4, "tipo": "Respiración", "cuerpo": "🌬️*Una pausa para escucharte y volver a la calma*.\n\n😌Buscá una posición cómoda y si te es posible, cerrá tus ojos.\n\nDurante unos instantes, simplemente respirá como lo hacés habitualmente.\n\nNo cambies nada.\nNo profundices.\nNo intentes respirar mejor.\n\nSolo observá.\n\nAl inhalar, ¿dónde percibís movimiento?\n¿En el abdomen? ¿En el pecho? ¿En los costados?\n¿Podés sentir algo de movimiento en la espalda?\n\nAhora apoyá suavemente las manos sobre las costillas.\n\nSeguí respirando de manera natural y observá cómo se mueve tu cuerpo debajo de tus manos.\n\nQuizás descubrís zonas que participan más.\nQuizás otras que casi no percibís.\n\nNo hace falta modificar nada.\n\nSolo quedate unos instantes sintiendo y observando.\n\n🌿 No vamos a cambiar nuestra respiración.\n*Vamos a descubrir cómo está respirando nuestro cuerpo.*"},
    {"titulo": "🔥 RESPIRACIÓN DEL FUEGO SERENO", "min": 4, "tipo": "Respiración", "cuerpo": "Una práctica para esos momentos en los que necesitás resistencia, concentración y energía, sin entrar en tensión.\n\nBuscá una postura cómoda.\nCerrá los ojos.\n\n🔥 Fase 1 — Encender\nInhalá por nariz en 3 tiempos.\nExhalá por nariz en 3 tiempos.\nRepetí 5 veces.\n\n🔥 Fase 2 — Sostener\nAhora inhalá en 4 tiempos\ny exhalá en 4 tiempos.\n\nPero hay un desafío:\ndurante la respiración, mantené el cuerpo completamente quieto.\n\nNada de mover hombros.\nNada de apurarte.\nNada de corregir la respiración.\n\nSolo sostener.\n\n🔥 Fase 3 — Resistencia consciente\nDurante 1 minuto, respirás naturalmente por nariz y observás:\n\n¿Cuánto puedo permanecer presente cuando' aparece el impulso de cambiar?\n\nNo se trata de resistir el aire.\nSe trata de descubrir cómo respondés frente al esfuerzo.\n\n✨ La resistencia también es una forma de presencia."},
    {"titulo": "🌿 DESENREDAR LA MENTE", "min": 5, "tipo": "Respiración", "cuerpo": "¿Sentís que tenés demasiadas cosas dando vueltas en la cabeza?\n\nTe propongo una práctica de apenas 3 minutos para bajar el ruido mental y volver al presente.\n\nSentate cómodamente y dejá la mirada suave.\n\n👁️ Primero, mové los ojos:\nMirá lentamente hacia la derecha durante 3 segundos.\nVolvés al centro.\nMirás hacia la izquierda durante 3 segundos.\nVolvés al centro.\n\nRepetilo 5 veces, sin llevar la mirada al límite ni forzar.\n\n🌬️ Ahora sumamos la respiración:\n\nInhalá por la nariz contando 4.\nExhalá lentamente también x nariz contando 6.\n\nMientras respirás, llevá la mirada de un lado al otro de manera suave, como si estuvieras recorriendo el espacio frente a vos, sin rotar la cabeza. \n\nHacé 5 ciclos de respiraciones inhalando en 4 tiempos y exhalando en 6 tiempos.\n\nDespués cerrá los ojos unos instantes y preguntate:\n\n«¿Qué necesita mi atención ahora… y qué puede esperar?»\n\nNo hace falta resolverlo todo.\n\nElegí una sola cosa.\n\n✨ A veces, ordenar la mente no significa pensar más.\nSignifica darle espacio para que aparezca lo verdaderamente importante.\n\nPodés hacer esta práctica cuando estés saturada/o, antes de comenzar una tarea o cuando necesites recuperar claridad."},
    {"titulo": "🌿 LA RESPIRACIÓN QUE AFLOJA", "min": 4, "tipo": "Respiración", "cuerpo": "Hoy no vamos a intentar respirar “mejor”.\n\nVamos a darle al cuerpo permiso para soltar.\n\nBuscá una posición cómoda.\n\nCerrá tus ojos.\n\nPrimero, simplemente observá tu respiración.\nSin modificarla.\n\n🌬️ Ahora comenzamos:\n\nInhalá suavemente por nariz…\n\nY exhalá por boca, como si quisieras empañar un vidrio.\n\nOtra vez.\n\nInhalá…\ny al exhalar, dejá caer un poquito los hombros.\n\nUna vez más.\n\nInhalá…\ny al exhalar, aflojá la mandíbula.\n\nAhora sumamos el movimiento:\n\n🌱 Al inhalar, llevá suavemente los hombros hacia arriba.\n\n🌿 Al exhalar, dejalos caer.\n\nInhalá… elevá.\n\nExhalá… soltá.\n\nRepetilo 5 veces, cada vez con menos esfuerzo.\n\nLuego, sentí qué sucede en tu cuello, hombros, pecho y espalda.\n\nY durante unas respiraciones repetí internamente:\n\n“No tengo que sostenerlo todo.”\n\nInhalá…\n\n“Recibo.”\n\nExhalá…\n\n“Suelto.”\n\nQuedate unos segundos en silencio.\n\nY cuando estés list@, abrí los ojos.\n\n✨ Que esta respiración te recuerde que descansar también es una forma de cuidarte."},
    {"titulo": "🌞 3 MINUTOS PARA ENCENDER TU ENERGÍA", "min": 3, "tipo": "Respiración", "cuerpo": "Buscá una posición cómoda.\nSentate con la espalda larga, pero sin rigidez.\n\nCerrá los ojos si te resulta agradable.\n\nAntes de cambiar tu respiración, simplemente observála.\n\nSentí cómo entra el aire.\nCómo sale.\nY cómo está tu cuerpo en este momento.\n\n🌿 Ahora comenzamos.\n\nInhalá por la nariz contando lentamente:\n\n1… 2… 3…\n\nY exhalá por la nariz:\n\n1… 2… 3…\n\nVolvé a hacerlo.\n\nInhalá… 1… 2… 3…\nExhalá… 1… 2… 3…\n\nDejá que el ritmo sea suave, continuo.\nLlenando y vaciando tus pulmones al máximo de manera fluida. \n\nSeguí así durante 3 minutos.\n\nCon cada inhalación, imaginá que despertás.\n\nCon cada exhalación, soltá un poco de aquello que te pesa.\n\nInhalá energía.\nExhalá tensión.\n\nInhalá presencia.\nExhalá apuro.\n\nInhalá…\nExhalá…\n\n🌞 Ahora dejá que la respiración vuelva lentamente a su ritmo natural.\n\nSentí tu pecho.\nTu abdomen.\nTus manos.\nTu rostro.\n\nPercibí si hay un poquito más de espacio dentro tuyo.\n\nQuedate unos instantes simplemente respirando.\n\nY antes de abrir los ojos, preguntate:\n\n¿Dónde quiero poner hoy mi energía?\n\nNo hace falta encontrar una gran respuesta.\n\nSolo recordarlo.\n\nPorque nuestra energía también es una elección:\npodemos decidir dónde poner nuestra atención, nuestra presencia y nuestro corazón.\n\nAbrí los ojos suavemente.\n\nY llevá esa energía con vos.\n\n🤍 Tres minutos. Un regreso a vos."},
    {"titulo": "🌿 MICRO PAUSA ,¿QUÉ NECESITO AHORA?", "min": 4, "tipo": "Mindfulness", "cuerpo": "Pará un momento.\n\nNo para hacer nada.\nSolo para escucharte.\n\nCerrá los ojos, si te resulta cómodo.\n\n🌬️ Inhalá suavemente.\nExhalá x boca despacio cómo si fuera s un globo que se desinfla. \n\nRepetilo 8 veces. \n\nAhora llevá la atención a tu cuerpo.\n\nSin analizar.\nSin buscar explicaciones.\n\nY preguntate:\n\n¿Cómo estoy en este momento?\n\nHacé una pausa para poder observarte... \n\nY luego hacete una segunda pregunta:\n\n¿Qué necesito ahora?\n\nTal vez sea descansar.\nHidratarte. \nHacer actividad física. \nSacar ése turno. \nTal vez respirar profundo. \nTal vez poner un límite.\nTal vez continuar.\nTal vez simplemente bajar la exigencia.\n\nNo necesitás hacer nada con la respuesta.\n\nSolo escucharte.\n\nUna última respiración profunda, con la \"conciencia de saber que podés estar atendiendo tus propias necesidades, incluso en medio de tu día.” 🌱"},
    {"titulo": "🌿Una técnica para inicios", "min": 5, "tipo": "Respiración", "cuerpo": "Antes de empezar algo nuevo, podés regalarte tres minutos para volver a vos.\n\nUna práctica sencilla para entrar en lo que viene con mayor presencia.\n\nMINUTO 1 · DESPERTAR\n\nPonete de pie, con los pies separados al ancho de las caderas.\n\nCon los ojos abiertos, llevá suavemente el peso del cuerpo hacia adelante y hacia atrás.\n\nDespués, de un pie al otro.\n\nSin apuro.\nSin buscar hacerlo perfecto.\n\nSolo sentí tus apoyos y dejá que tu cuerpo despierte.\n\nMINUTO 2 · CENTRAR\n\nQuedate en quietud y cerrá los ojos.\n\nSentí tus pies en contacto con el suelo.\n\nInhalá suavemente por la nariz durante 4 segundos.\nExhalá durante 6 segundos.\n\nRepetí 5 veces.\n\nPermití que cada exhalación afloje un poco el cuerpo.\n\nMINUTO 3 · ELEGIR\n\nAbrí los ojos.\n\nAl inhalar, elevá lentamente los brazos.\nAl exhalar, dejalos descender.\n\nRepetilo 5 veces.\n\nY antes de comenzar, hacete una pregunta:\n\n¿Desde qué lugar quiero entrar en esto que comienza?\n\n🌿 ¿Desde la calma?\n🌿 ¿Desde la presencia?\n🌿 ¿Desde la fortaleza?\n🌿 ¿Desde la confianza?\n🌿 ¿Desde la apertura?\n\nElegí una palabra.\n\nNo necesitás sentirla completamente.\nSolo llevarla con vos.\n\nY ahora sí…\n\ncomenzá.\n\n✨ A veces no podemos elegir lo que trae el día.\nPero podemos elegir cómo queremos habitar su comienzo."},
    {"titulo": "🌿 Liberemos pensamientos intrusivos", "min": 4, "tipo": "Respiración", "cuerpo": "Cuando aparezca un pensamiento que insiste, en lugar de pelearte con él, probá esto:\n\n🫶 1. Nombralo\nDecite suavemente:\n\n“Estoy teniendo el pensamiento de que…”\n\nY después simplemente:\n\n“Estoy pensando.”\n\n🌬️ 2. Respiralo\nInhalá por la nariz.\nExhalá lento, aflojando mandíbula, hombros y manos.\n\n👣 3. Volvé al presente\nMirá a tu alrededor y reconocé:\n\n3 cosas que ves.\n2 cosas que escuchás.\n1 sensación en tu cuerpo.\n\n🍃 4. Dejalo pasar\nImaginá que ese pensamiento es una hoja que cae sobre un río.\n\nLa ves.\nLa reconocés.\nY dejás que siga su camino.\n\nNo necesitás resolverlo ahora.\n\nUn pensamiento puede aparecer\nsin que tengas que creerlo, seguirlo ni convertirlo en una acción.\n\n🤍 Y si hoy tu mente está inquieta, tratate con ternura.\nNo tenés que estar bien todo el tiempo.\nRespirá, volvé a vos y recordá que este momento también va a pasar.\n\nQue hoy puedas habitarte con un poquito más de calma y mucho amor. 🌿"},
    {"titulo": "🌿 VOLVER A HABITARNOS", "min": 3, "tipo": "Mindfulness", "cuerpo": "A veces estamos tan pendientes de todo lo que sucede afuera que dejamos de registrar cómo estamos por dentro.\n\nHoy te invito a hacer una pausa. No para cambiar lo que sentís, sino para encontrarte con vos.\n\n✨ Práctica de 3 minutos\n\nBuscá una posición cómoda, sentada o de pie.\n\n🍀Primer minuto | Sentir\n\nLlevá tu atención a los pies. Sentí el contacto con el suelo. Percibí tus piernas, tu abdomen, tus hombros y tu rostro.\n\nSin corregir nada, preguntate: ¿cómo está mi cuerpo hoy?\n\n🐞Segundo minuto | Escuchar\n\nApoyá una mano sobre el pecho y otra sobre el abdomen.\n\nSentí el movimiento natural de tu respiración. No necesitás respirar de ninguna manera especial. Solo observá.\n\nPreguntate suavemente: ¿qué estoy necesitando en este momento?\n\nQuizás descanso, espacio, movimiento, compañía o simplemente un poco de silencio.\n\n🧚🏼Tercer minuto | Elegir\n\nMantené las manos donde están y regalate unos instantes de presencia.\n\nAhora preguntate:\n\n💛 ¿Desde qué lugar quiero vivir lo que queda de este día?\n\n¿Desde la calma? ¿La confianza? ¿La paciencia? ¿La fortaleza? ¿La amabilidad conmigo?\n\nNo hace falta tener todas las respuestas. Elegí una actitud que hoy quieras cultivar y llevála con vos.\n\n✨ Recordá: no siempre podemos elegir lo que sucede, pero podemos aprender a escucharnos y descubrir cómo queremos estar presentes en nuestra propia vida.\n\nQue hoy también encuentres un momento para vos."},
    {"titulo": "🌿 HAGAMOS UNA PAUSA PARA AMPLIAR NUESTRA MIRADA", "min": 5, "tipo": "Mindfulness", "cuerpo": "¿Sabías que, cuando estamos muy concentrados en una preocupación, nuestra atención puede estrecharse y dejar afuera gran parte de lo que nos rodea?\n\nHoy te propongo explorar otra forma de mirar.\n\n✨ Práctica: visión periférica\n\n1. Encontrá un punto.\nSentate cómodamente y elegí un objeto frente a vos. Miralo sin forzar la vista.\n\n2. Ampliá el campo visual.\nSin dejar de mirar ese punto, empezá a registrar qué aparece a sus costados: formas, colores, movimientos y luz.\n\n3. Incluí todo el espacio.\nDejá que tu atención abarque también lo que está arriba y abajo. No necesitás mirar directamente cada cosa. Permití que esté presente en tu campo visual.\n\n4. Quedate unos instantes.\nObservá qué sucede con tu atención, tu mirada y tu sensación corporal.\n\nNo hay nada que lograr. Solo explorar.\n\n💛 A veces, cambiar el modo en que miramos no resuelve lo que nos preocupa, pero puede ayudarnos a salir por un momento de ese único foco.\n\nRepetí éste ejercicio tantas veces necesites desenfocarte y ampliar tu campo de percepción, hay mucho más de lo que podemos ver, incluso soluciones."},
    {"titulo": "🌿 CUÁNTA FUERZA ESTÁS HACIENDO SIN NECESITARLA?", "min": 5, "tipo": "Yoga", "cuerpo": "Muchas veces tensamos las manos, apretamos la mandíbula o elevamos los hombros sin advertirlo.\n\nHoy vamos a investigar algo pequeño que puede enseñarnos mucho sobre nuestros hábitos corporales.\n\n✨ Práctica: reconocer y soltar\n\n1. Cerrá las manos 20'.\nCerrá suavemente los puños, sin llegar al dolor. Prestá atención a la sensación de tensión.\n\n2. Abrí las manos 20'.\nSepará los dedos y dejá las palmas descansar. Percibí la diferencia entre ambas posiciones.\n\n3. Repetí. \nCerrá y abrí las manos dos o tres veces, lentamente. Observá en qué momento hacés más fuerza, al cerrar o al abrir? Qué acción te resulta más fácil y cuál te exige más? Notá también qué sucede justo después de soltar... aparece alivio, cansancio, calor o ganas de mover los dedos? No busques cambiar nada todavía; simplemente registrá cómo se siente.\n\n4. Explorá el resto del cuerpo, unos segundos.\nSin modificar nada todavía, observá la mandíbula, los hombros y el abdomen. Hay alguna zona haciendo más esfuerzo del necesario?\n\n5. Elegí una pequeña liberación.\nElegí una zona y aflojala suavemente, se va el foco de atención a ese espacio y al exhalar ,que podés realizarlo por boca, visualizar ese lugar liberando toda tención acumulada, relajándose, abriendo espacio. Notá qué cambia.\n\n💛 El autoconocimiento empieza muchas veces así: no cuando nos juzgamos por lo que hacemos, sino cuando aprendemos a observarlo.\n\nUna pregunta para llevarte hoy:\nEn qué momento de mi vida estoy haciendo más fuerza de la que necesito?"},
    {"titulo": "Antes del primer bocado Practiquemos!!!", "min": 3, "tipo": "Mindfulness", "cuerpo": "Una práctica de 3 minutos para conectar con nuestra alimentación. 💛\n\n¿Cuántas veces comemos mientras pensamos en lo que tenemos que hacer después?\n\nHoy te propongo hacer una pausa y regalarte un momento de presencia.\n\n✨ 1. Detenete\nAntes de empezar a comer, apoyá los pies en el suelo. Sentí tu cuerpo y observá cómo llegás a este momento.\n\n✨ 2. Escuchá\nPreguntate con amabilidad:\n¿Qué necesito hoy? ¿Tengo hambre, necesito energía, una pausa o simplemente disfrutar?\n\nNo hace falta encontrar una respuesta correcta. Solo escucharte, sin juzgarte.\n\n✨ 3. Despertá tus sentidos\nObservá los colores de tu comida, percibí sus aromas y elegí el primer bocado con atención. Sentí su textura, su temperatura y su sabor.\n\n✨ 4. Regalate presencia\nComé sin apuro, disfrutando de este momento. No necesitás hacerlo perfecto, solo estar un poquito más presente.\n\n🌱 Para recordar hoy:\n\nAlimentarnos también es una forma de cuidarnos.\n\nNo se trata solamente de lo que ponemos en el plato, sino de cómo nos vinculamos con la comida, con nuestro cuerpo y con nuestras necesidades.\n\n💛 Hoy, regalate al menos una comida sin apuro.\n\nGracias por compartir este espacio."},
    {"titulo": "Pensamientos y emociones positivos", "min": 3, "tipo": "Mindfulness", "cuerpo": "A veces, sin darnos cuenta, nuestra mente se queda dando vueltas sobre lo que nos preocupa, lo que falta o lo que no salió como esperábamos.\n\nHoy te propongo una práctica de 3 minutos para entrenar tu atención y cultivar una mirada más amable hacia vos y hacia la vida.\n\n1. PAUSÁ · 30 segundos\n\nCerrá los ojos, si te resulta cómodo, y llevá la atención a tu respiración.\n\nNo necesitás cambiar nada. Hacé una pausa y observá cómo estás.\n\n2. RECONOCÉ · 1 minuto\n\nPreguntate:\n\nQué pensamiento está ocupando mi mente hoy?\n\nMe ayuda o me quita energía?\n\nNo intentes rechazarlo. Reconocelo y recordá que no todo lo que pensamos es una verdad ni todo lo que sentimos define nuestro día.\n\n3. REORIENTÁ · 1 minuto\n\nAhora, buscá algo real que puedas valorar en este momento.\n\nPuede ser una persona, una oportunidad, algo que hayas superado o simplemente estar acá, respirando.\n\nDejá que ese reconocimiento encuentre un lugar en vos.\n\nPreguntate:\n\nQué pensamiento quiero alimentar hoy?\n\nElegí un estado que querés te acompañe: calma, confianza, gratitud, alegría, esperanza... \n\n4. INTEGRÁ · 30 segundos\n\nInhalá suavemente y, al exhalar, repetí mentalmente tu palabra.\n\nUna vez más.\n\nNo se trata de estar bien todo el tiempo, sino de recordar que podemos aprender a relacionarnos de otra manera con lo que pensamos y sentimos.\n\n✨ Que hoy puedas tratarte con amor, reconocer lo bueno sin negar lo difícil y darle espacio a aquello que te ayuda a crecer."},
    {"titulo": "✨ HOY BUSQUEMOS UN MOMENTO PARA RECONOCERNOS", "min": 5, "tipo": "Respiración", "cuerpo": "Buscamos mejorar, avanzar, llegar a todo… y muchas veces olvidamos reconocer lo que ya somos y todo lo que hemos atravesado.\n\nTe invito a regalarte tres minutos.\n\n🌿 Primer minuto | Habitarte\n\nLlevá tu atención al cuerpo. Sentí el apoyo de tus pies o de tu cuerpo sobre la superficie que te sostiene.\n\nDejá que la respiración suceda naturalmente. No necesitás cambiar nada. Solo estar acá.\n\n🌿 Segundo minuto | Mirarte\n\nLlevá una mano al pecho y preguntate suavemente:\n\nQué hice bien hoy?\nQué pude atravesar, aunque me haya costado?\nQué pequeño gesto mío merece ser reconocido?\n\nNo busques grandes logros. A veces, seguir intentando también es un logro.\n\n🌿 Tercer minuto | Reconocerte\n\nRespirá suavemente y dejá que aparezca esta frase:\n\nHoy elijo reconocerme, en lugar de exigirme un poco más.\n\nNo necesito tener todo resuelto para valorar mi camino.\n\n💛 Para cerrar el día intencionemos poder aprender a mirarnos con la misma ternura con la que abrazamos a quienes amamos.\n\nPorque también merecemos ser nuestro propio lugar de cuidado y reconocimiento, ya te diste cuenta de todo lo que lograste hoy? ☺️"},
    {"titulo": "🌿 Practiquemos estar realmente presente en nuestros vínculos", "min": 1, "tipo": "Mindfulness", "cuerpo": "Hoy vamos a llevar la atención a nuestros vínculos y descubrir cuánto cambia una conexión cuando estamos de verdad ahí.\n\n✨ Práctica de 3 minutos\n\n1. Elegí (30 segundos)\nPensá en alguien con quien compartas un vínculo importante: tu pareja, un hijo, una amistad, un familiar o cualquier persona que forme parte de tu vida.\n\n2. Recordá (1 minuto)\nCerrá los ojos y evocá un momento compartido. Recordá su voz, sus gestos, sus silencios y cómo te sentís cuando están juntos.\n\n3. Cambiá la mirada (1 minuto)\nImaginá ese encuentro desde una presencia plena. Sin mirar el celular, sin pensar en lo siguiente que tenés que hacer, sin anticiparte a responder. Solo mirando a los ojos, escuchando y estando ahí, viviendo ése momento cómo realmente te gustaría. \n\n4. Descubrí (30 segundos)\nObservá qué aparece en vos al imaginar esa forma de estar.\n\n🌱 Ahora pensemos un momento... \nCuando compartimos tiempo con alguien, estamos realmente presentes o simplemente compartimos el mismo espacio?\n\nLlevamos nuestra atención a esa persona? La miramos a los ojos cuando nos habla? Dejamos por un momento lo que estamos haciendo para escuchar de verdad?\n\nA veces, estamos físicamente cerca, pero nuestra atención está en otro lugar y no nos damos cuenta... \n\nLa presencia plena es una forma de amor. No siempre necesitamos dar más tiempo, hacer más cosas o encontrar las palabras perfectas. A veces, el regalo más profundo es estar ahí, de verdad, con todo lo que somos y eso se practica y entrena también. \n\n🙂Probá con un vínculo a la vez, estar ahí, 5 minutos, luego 10, y así hasta  que el estar presente con un otro  se vuelva un gran ábito en tu vida."},
    {"titulo": "🌿 CONFIEMOS MIENTRAS DAMOS UN PASO A LA VEZ", "min": 3, "tipo": "Mindfulness", "cuerpo": "Práctica de 3 minutos para soltar el control.\n\nA veces, la incertidumbre nos lleva a anticiparnos, buscar respuestas y querer controlar cada resultado.\n\nHoy vamos a trabajar la confianza a través del cuerpo, explorando el equilibrio, el apoyo y la presencia. Podés realizar éstos 3 minutos de práctica cada vez qué necesites generar confianza en tu proceso. \n\n1. Enraizamiento | 1 minuto\n\nDe pie, con los pies separados al ancho de las caderas, flexioná suavementeT las rodillas. Sentí el apoyo de las plantas de los pies y distribuí el peso entre ambos.\n\nAdaptación sentada: sentate en una silla, con los pies apoyados en el suelo y la columna erguida, sin rigidez. Percibí el contacto de los pies con el piso y el peso de tu cuerpo sobre el asiento.\n\n2. Movimiento consciente | 1 minuto\n\nDe pie, trasladá lentamente el peso hacia adelante y hacia atrás, manteniendo ambos pies apoyados. Explorá movimientos pequeños y cómodos. Después, volvé al centro.\n\nAdaptación sentada: trasladá suavemente el peso del tronco unos centímetros hacia adelante y hacia atrás, desde las caderas y sin encorvar la espalda. Regresá al centro y percibí la estabilidad que encontrás.\n\n3. Integración | 1 minuto\n\nPermanecé en quietud, sintiendo los apoyos del cuerpo. Observá cómo realizás pequeños ajustes para mantener el equilibrio, sin necesidad de controlar conscientemente cada uno de ellos.\n\nY mientras preguntemosno internamente:\n\nQué puedo dejar de controlar hoy para darle espacio a la confianza?\n\n🌱Confiar no es saber cómo terminará el camino. Es aprender a sostenernos mientras lo recorremos. \n\nUn paso a la vez. Sin apurar lo que necesita crecer."},
    {"titulo": "🌿 YOGA PARA VOS", "min": 3, "tipo": "Yoga", "cuerpo": "*PRACTIQUEMOS APRENDER A RECIBIR*\n\n3' de movimiento y conexión interior.\n\nA veces estamos tan ocupados dando, haciendo y resolviendo que olvidamos detenernos y permitirnos recibir.\n\n1. Movimiento consciente\n\nDe pie, separá los pies al ancho de las caderas. Llevá las manos hacia el pecho.\n\nAl inhalar, abrí los brazos hacia los costados.\nAl exhalar, abrazate suavemente, cruzando los brazos sobre el pecho.\n\nRepetí lentamente.\n\n2. Abrir el espacio\n\nEntrelazá los dedos detrás de la espalda.\n\nAl inhalar, separá suavemente las manos del cuerpo, abriendo el pecho.\nAl exhalar, relajá los brazos.\n\nRepetí 4 o 5 veces, sin forzar.\n\n3. Respiración y apertura\n\nLlevá las manos delante del cuerpo.\nAl inhalar, girá las palmas hacia afuera y extendé los brazos hacia adelante.\nAl exhalar, relajá y volvé al centro.\n\nSentí el espacio que se genera en tu cuerpo.\n\n4. Pausa meditativa\n\nSentate cómodamente.\nApoyá las manos sobre los muslos, con las palmas hacia arriba.\n\nObservá tu respiración.\nNo intentes cambiar nada. Simplemente permitite estar.\n\nImaginá que con cada inhalación recibís aquello que necesitás en este momento.\n\nLlevá las manos al corazón.\n\nPreguntate interiormente:\n\nQué necesito permitirme recibir hoy?\n\nNo busques una respuesta inmediata. Simplemente escuchá.\n\n🌿Aprender a recibir también es aprender a escucharnos, reconocer nuestras necesidades y permitirnos ser sostenidos por la vida."},
    {"titulo": "🌿 PRÁCTICA DE HOY: PRESENCIA", "min": 3, "tipo": "Mindfulness", "cuerpo": "Una meditación para habitar el instante.\n\n🧘 Duración: 3 minutos\n\n1. Llegar al momento\n\nBuscá una posición cómoda. Cerrá suavemente los ojos.\n\nSentí el contacto de tu cuerpo con el suelo o la silla. Permitite estar.\n\n2. Observar\n\nLlevá la atención a tu respiración. Observá cómo el aire entra y sale.\n\nSi aparece un pensamiento, reconocelo y dejalo pasar. Sin seguirlo, volvé suavemente a tu respiración.\n\n3. Habitar el presente\n\nAmpliá tu atención. Percibí tu cuerpo, los sonidos que te rodean y el espacio que habitás.\n\nNo intentes cambiar nada. Simplemente, observá.\n\n4. Integrar\n\nEn silencio, repetí internamente:\n\nNo estoy en lo que pasó.\nNo estoy en lo que vendrá.\nEstoy aquí, habitando este instante.\n\nPermanecé unos segundos en silencio.\n\n✨ Para llevarnos hoy\n\nLa presencia no consiste en detener nuestros pensamientos, sino en aprender a no perdernos dentro de ellos.\n\nLa vida sucede aquí. Este instante también merece ser vivido."},
    {"titulo": "🌿Aceptar quién soy", "min": 5, "tipo": "Mindfulness", "cuerpo": "Volver a nuestra esencia es dejar de luchar contra quienes somos y comenzar a habitarnos con amor.\n\nTe invito a regalarte unos minutos.\n\n1. Volver al cuerpo\n\nSentate cómodamente. Cerrá los ojos y apoyá una mano en el pecho y otra en el abdomen.\n\nInhalá profundamente y, al exhalar, soltá las exigencias.\n\nRepetí internamente:\nEstoy acá. Me permito ser.\n\n2. Un abrazo consciente\n\n- Inhalando, abrí los brazos hacia los costados y expandí el pecho.\n- Exhalando, cruzá los brazos sobre el pecho y abrazate.\n\nRepetí 6 veces, sintiendo cada movimiento.\n\n3. Escucharme\n\nCon las manos sobre el corazón, preguntate:\n\nQué parte de mí todavía me cuesta aceptar?\n\nQué necesito dejar de exigirme?\n\nQué cambiaría si comenzara a reconocer mi propio valor?\n\nNo busques respuestas. Simplemente escuchate.\n\n4. Integrar\n\nPermanecé unos instantes en silencio.\n\nAl inhalar: Me reconozco.\n\nAl exhalar: Me acepto.\n\n✨ Para recordar hoy\n\nAceptar quién soy no significa dejar de crecer. Significa dejar de rechazarme mientras crezco.\n\nCuando estoy en eje con mi esencia, mis pensamientos, mis palabras y mis acciones comienzan a caminar en la misma dirección.\n\nY desde ese lugar puedo crear nuevas posibilidades.\n\n*El primer milagro es dejar de abandonarme para empezar a elegirme*."},
    {"titulo": "Práctica de lo inesperado", "min": 5, "tipo": "Mindfulness", "cuerpo": "Hoy vamos a salir de nuestros movimientos habituales.\n\nMuchas veces hacemos todo de manera automática. Hoy vamos a jugar con el cuerpo, la coordinación y la atención. No buscamos hacerlo perfecto, sino descubrir nuevas posibilidades.\n\n1. El cuerpo que no planea\n\nDe pie, con los pies separados al ancho de las caderas.\n\n- Comenzá levantando una mano y moviéndola suavemente en el aire, como si estuvieras pintando una pared invisible.\n- Dejá que el codo acompañe el movimiento.\n- Sumá el hombro y permití que el torso también se mueva.\n- Ahora cambiá de mano y explorá otros movimientos.\n- Finalmente, dejá que todo el cuerpo participe.\n\nDurante un minuto, movete libremente, sin repetir siempre el mismo gesto.\n\n2. Caminar cambiando las reglas\n\nBuscá un espacio donde puedas caminar con comodidad.\n\n- Al inhalar, avanzá dando dos pasos.\n- Al exhalar, retrocedé dos pasos.\n- Hacé una pausa natural y cambiá de dirección.\n- Repetí la secuencia durante dos minutos.\n\nPrestá atención a tus movimientos. Si te confundís, simplemente volvé a empezar.\n\n3. El desafío de la coordinación\n\nSentate o quedate de pie, con los brazos extendidos hacia adelante.\n\nPrimero practicamos por separado:\n\n- Con la mano derecha, dibujá círculos en el aire, como si estuvieras revolviendo una olla en sentido horario.\n- Con la mano izquierda, dibujá círculos en sentido antihorario, como si estuvieras revolviendo en la dirección contraria.\n\nCuando puedas hacerlo por separado, intentá realizar ambos movimientos al mismo tiempo.\n\nDespués, cambiá las direcciones.\n\nNo importa si al principio las manos quieren hacer lo mismo. Observá, probá y volvé a intentar.\n\n4. Meditación: no saber\n\nSentate cómodamente y cerrá los ojos.\n\nLlevá la atención a tu respiración natural.\n\nNo intentes modificarla ni controlar lo que sentís.\n\nObservá los pensamientos que aparecen y dejalos pasar, sin necesidad de seguirlos.\n\nPermanecé unos minutos en silencio, simplemente estando.\n\nUna reflexión para hoy\n\nA veces, para descubrir algo nuevo, necesitamos dejar de hacer siempre lo mismo.\n\nNo siempre necesitamos saber hacia dónde vamos. A veces alcanza con animarnos a probar un camino diferente."},
    {"titulo": "🌿 PRÁCTICA DE HOY : HABITEMOS LA QUIETUD", "min": 5, "tipo": "Mindfulness", "cuerpo": "La quietud no depende de estar en silencio, de cerrar los ojos o de encontrar un lugar especial. Podemos habitarla en cualquier momento y lugar.\n\nSe trata de aprender a detener, por un instante, el movimiento constante de nuestra mente para conectar con lo que está sucediendo ahora.\n\nPráctiquemos 3' estar en la experiencia. \n\nEn cualquier momento del día, donde estés:\n\n1. Hacé una pausa. No necesitás cambiar de lugar ni dejar lo que estás haciendo. Simplemente detené por unos instantes el impulso de hacer.\n\n2. Volvé a lo que sucede. Escuchá los sonidos que te rodean, sentí el aire, percibí los aromas, observá los movimientos y las personas que están cerca.\n\n3. Soltá la interpretación. No busques explicar, juzgar ni modificar lo que percibís. Tampoco te pierdas en pensamientos sobre lo que pasó o lo que vendrá.\n\n4. Permanecé. Permitite estar unos instantes en contacto directo con la experiencia, tal como es.\n\n5. Volvé cada vez que te distraigas. Sin exigencia, con suavidad, regresá a este momento.\n\n✨ Para integrar\n\nLa quietud no significa que todo se detenga afuera, sino que podemos dejar de correr detrás de nuestros pensamientos para encontrarnos con lo que está sucediendo.\n\nLa vida está pasando ahora. Practiquemos estar presentes para no perdernos de vivirla y para tenet esos momentos de pausa y descanso del hacer mental y físico.\n\n🤍 Hoy, la invitación es simple: menos pensar la vida, más estar presentes en ella."},
    {"titulo": "🌿 PRÁCTICA DE HOY: CAMBIEMOS EL AUTOMÁTICO", "min": 5, "tipo": "Mindfulness", "cuerpo": "Un pequeño experimento para descubrir cuánto de lo que hacemos sucede sin que realmente lo elijamos.\n\nTe propongo un desafío de 5 minutos.\n\n1. Usá tu otra mano.\nDurante un minuto, hacé algo cotidiano con la mano que menos utilizás. Puede ser peinarte, dibujar una forma o escribir tu nombre.\n\n2. Cambiá el ritmo.\nCaminá lentamente durante un minuto. Después caminá más rápido. Finalmente, detenete de golpe. Sentí cómo cambia tu cuerpo y tu percepción.\n\n3. Rompé una costumbre.\nElegí una acción que hagas todos los días y hacela de una manera diferente. Cambiá el recorrido, el orden o la forma.\n\n4. El desafío final.\nDurante un minuto, intentá no anticiparte a lo que viene. Hacé solamente lo que estás haciendo, sin adelantarte al siguiente movimiento.\n\n✨ Para reflexionar\n\n¿Cuántas veces vivimos repitiendo movimientos, pensamientos y respuestas sin siquiera darnos cuenta?\n\nLa presencia también se entrena. Y comienza cuando nos animamos a salir del automático.\n\nEste fin de semana, probá hacer algo de una manera diferente. Quizás descubras una nueva forma de encontrarte. ❤️"},
    {"titulo": "🌿 PRÁCTICA DE HOY : ELEGIR RESPIRAR", "min": 5, "tipo": "Respiración", "cuerpo": "A veces sentimos dolor, miedo, inquietud o preocupación. Y muchas veces intentamos alejarnos de eso que nos pasa, distraernos o resolverlo rápidamente.\n\nHoy te propongo detenerte, respirar y observar.\n\nBuscá un momento de tranquilidad y cerrá suavemente los ojos.\n\nLlevá tu atención hacia alguna emoción o preocupación que esté presente hoy. No necesitás buscar algo profundo, simplemente reconocé aquello que está ocupando tu interior.\n\n1. Identificá qué estás sintiendo. Es miedo, tristeza, enojo, preocupación, incertidumbre?\n2. Sin intentar cambiarlo, observá dónde lo sentís en tu cuerpo. Quizás en el pecho, la garganta, el abdomen, los hombros.\n3. Llevá suavemente tu respiración hacia esa zona. Inhalá con presencia y, al exhalar, permití que el cuerpo afloje las tensiones.\n4. Repetí varias veces, sin forzar. Observá si algo cambia, si la sensación se transforma o simplemente permanece.\n\nNo necesitás que desaparezca. Solo permitite sentir, reconocer y darle espacio.\n\nAl finalizar, llevá una mano al pecho y respirás naturalmente.\n\n*No siempre podemos evitar lo que sentimos, pero podemos elegir cómo relacionarnos con eso.*\n\nRespirar es darnos un espacio para observar sin juzgar, sentir sin resistir y soltar aquello que ya no necesitamos sostener.\n\n✨ Hoy no huyas de lo que sentís. Detenete, respirá y date permiso para estar con vos."},
    {"titulo": "🌿 PRÁCTICA DE HOY: RECUPEREMOS NUESTRA ENERGÍA DISPERSA🤩", "min": 5, "tipo": "Respiración", "cuerpo": "A lo largo del día nuestra atención se dispersa entre las personas, las preocupaciones, las responsabilidades y todo aquello que sucede a nuestro alrededor.\n\n✨ Hoy te invito a hacer una pausa y recuperar tu energía.\n\n🧘‍♀️ 1. VOLVAMOS ADENTRO\n\nCerrá los ojos y comenzá a respirar suavemente.\n\nImaginá que toda esa energía que quedó dispersa comienza a regresar a vos. Desde cada situación, cada pensamiento y cada lugar donde quedó puesta tu atención.\n\nVisualizá cómo vuelve a reunirse en tu interior.\n\n🤍 2. HABITEMOS NUESTRO CENTRO DE PODER\n\nLlevá ahora tu atención a la zona del plexo solar y el abdomen, unos centímetros por encima y por debajo del ombligo.\n\nSentí ese espacio como tu centro. Respiralo. Percibí cómo se expande suavemente con cada inhalación y cómo se relaja con cada exhalación.\n\nRecordá que reunir nuestra energía es volver a disponer de nuestra fuerza vital, recuperar claridad, presencia y vitalidad. Es dejar de dispersarnos para poder elegir dónde queremos poner nuestra energía y qué queremos nutrir en nuestra vida.\n\n🌬️ 3. ACTIVEMOS NUESTRA ENERGÍA\n\nInhalá por la nariz de manera lenta y cómoda, expandiendo suavemente el abdomen y luego el pecho.\n\nExhalá por la nariz sin esfuerzo, dejando que el cuerpo se relaje.\n\nRepetí entre 5 y 7 veces, sin retener el aire ni forzar la respiración.\n\n🌸 4. INTEGREMOS\n\nPermanecé unos instantes en silencio, sintiendo tu energía reunida y tu presencia plena.\n\n*Volvé a vos. Volvé a tu centro. Volvé a habitar tu propia energía*. 🤍"},
    {"titulo": "🌿 PRÁCTICA DE HOY | ABRIR ESPACIO A LO QUE VIENE", "min": 5, "tipo": "Respiración", "cuerpo": "Mañana comienza el último mes del año. Y antes de entrar en diciembre, te propongo hacer algo diferente: no correr hacia lo que falta, sino detenernos a reconocer todo lo que nos trajo hasta acá.\n\nNo necesitamos llegar a diciembre con todo resuelto. Necesitamos llegar presentes.\n\n✨ EL EJERCICIO: HACER ESPACIO\n\nBuscá un momento de tranquilidad. Sentate cómodamente, cerrá los ojos y llevá las manos al abdomen.\n\n1. RECONOCÉ.\nHacé tres respiraciones profundas y preguntate internamente:\n\n¿Qué cosas de este año merecen mi reconocimiento?\n¿Qué pude atravesar, aprender o construir, aunque no haya sido fácil?\n\n2. LIBERÁ.\nCon cada exhalación imaginá que dejás caer una mochila. Elegí mentalmente una preocupación, una exigencia o algo que ya no querés seguir cargando.\n\n3. ELEGÍ.\nApoyá una mano en el corazón y preguntate:\n\n¿Qué quiero regalarme durante este último mes del año?\n¿Cómo quiero sentirme al transitarlo?\n\nNo pienses en objetivos ni en obligaciones. Pensá en estados: tranquilidad, alegría, confianza, libertad, disfrute...\n\n4. INTENCIONÁ.\nInhalá suavemente y, al exhalar, repetí tres veces:\n\nNo quiero simplemente terminar el año. Quiero habitarlo.\n\n🌱 PARA LLEVAR CON VOS:\n\nQue diciembre no se convierta en una carrera por cumplir lo que falta.\n\nQue sea una oportunidad para disfrutar lo que tenemos, honrar lo vivido y elegir conscientemente cómo queremos seguir.\n\n❤️ Todavía queda un mes de vida por vivir. Que no se nos pase intentando llegar a fin de año."},
    {"titulo": "🌿 PRÁCTICA DE HOY : DEJAR DE NEGOCIAR CON LO QUE ME HACE MAL", "min": 2, "tipo": "Respiración", "cuerpo": "A veces no nos agota lo que hacemos, sino todo lo que seguimos permitiendo, postergando o cargando innecesariamente.\n\n✨ 1. RECONOCER\n\nBuscá un lugar tranquilo, sentate cómodamente y cerrá los ojos.\n\nPreguntate internamente:\n\nQué estoy sosteniendo que ya no quiero sostener?\n\nA qué estoy diciendo que sí cuando en realidad quiero decir que no?\n\nQué necesito dejar de alimentar con mi atención?\n\nElegí una sola respuesta. No intentes resolverlo todo.\n\n🌬️ 2. EXHALAR Y SOLTAR\n\n* Inhalá suavemente por la nariz durante 4 segundos.\n\n* Retené 2 segundos\n\n* Exhalá lentamente por la nariz durante 6 segundos.\n\n* En cada exhalación imaginá que aflojás la tensión que te genera aquello que reconociste.\n\n* Repetí durante 2 minutos, sin forzar .\n\n🌱 3. ELEGIR\n\nLlevá las manos al pecho y repetí mentalmente:\n\nHoy dejo de alimentar lo que me apaga.\n\nHoy elijo cuidar mi energía.\n\nHoy doy un paso hacia lo que verdaderamente quiero para mi vida.\n\n❤️ PARA LLEVAR AL DÍA\n\nNo todo merece nuestra energía. No todo necesita nuestra respuesta. Y no todo lo que hemos sostenido hasta hoy tenemos que seguir sosteniéndolo mañana.\n\nA veces, recuperar nuestra fuerza comienza con una decisión: dejar de abandonarnos a nosotros mismos."},
    {"titulo": "🌿 PRÁCTICA DE HOY VOLVER A LOS MOMENTOS BONITOS", "min": 5, "tipo": "Respiración", "cuerpo": "¿Sabías que recordar experiencias agradables también puede ser una forma de ejercitar nuestro cerebro?\n\nEvocar momentos felices activa redes neuronales vinculadas a la memoria y las emociones, y puede favorecer nuestro bienestar.\n\n✨ Hoy vamos a regalarle un momento de bienestar a nuestra materia gris.\n\n1. Buscá un lugar tranquilo. Cerrá los ojos y realizá tres respiraciones suaves y profundas.\n2. Colocá una mano sobre el pecho. Sentí el contacto de tu mano y llevá allí tu atención.\n3. Traé a tu memoria tres momentos bonitos de tu vida: una carcajada, un abrazo, un viaje, una tarde de sol, una persona querida.\n4. Elegí uno y volvé a él. Recordá los detalles, los sonidos, las sensaciones y, sobre todo, cómo te sentías.\n5. Mientras conectás con esa emoción agradable, ejercé una suave presión de tu mano sobre el pecho. Respirá tranquilamente y permitite habitar ese bienestar.\n\n🌱 Este gesto será tu anclaje: cada vez que necesites recuperar un poquito de calma, alegría o gratitud, podrás volver a colocar tu mano en el pecho y evocar esa sensación.\n\n❤️ Cuidar nuestra memoria también es cuidar nuestra historia. Regalarnos momentos agradables es una manera de cultivar bienestar y vitalidad a lo largo de la vida.\n\nHay recuerdos que merecen ser visitados más seguido."}
  ];

  function practicasBase() {
    const L = PRACTICAS_WA.map((p, i) => ({
      id: "wa" + (i + 1), titulo: p.titulo, min: p.min, tipo: p.tipo, pasos: [], cuerpo: p.cuerpo
    }));
    PRACTICAS_BASE.forEach((p, i) => L.push({
      id: "pb" + (i + 1), titulo: p.titulo, min: p.min, tipo: p.tipo, pasos: [],
      cuerpo: p.cuerpo, sinGracias: true
    }));
    return L;
  }

  function _practicasBaseViejo() {
    return PRACTICAS_BASE.map((p, i) => ({
      id: "pb" + (i + 1), titulo: p.titulo, min: p.min, tipo: p.tipo, pasos: p.pasos.slice()
    }));
  }

  function practicas() {
    const g = state.settings.practicas;
    if (Array.isArray(g)) return g;
    return practicasBase();
  }

  function practicasGuardar(lista) {
    state.settings.practicas = lista;
    persistState();
  }

  function practicaOn() {
    return state.settings.practicaOn !== false;
  }

  /* ---------- la del día: siempre la misma para todos, distinta cada día ---------- */

  function practicaDelDia(fecha) {
    const L = practicas().filter(p => p && String(p.titulo || "").trim());
    const N = L.length;
    if (!N) return null;
    const f = fecha || localDateStr();
    const ms = Date.parse(String(f) + "T12:00:00");
    const dia = Math.floor((isNaN(ms) ? Date.now() : ms) / 86400000);
    const mcd = (a, b) => (b ? mcd(b, a % b) : a);
    let k = Math.max(1, Math.round(N * 0.382));
    let v = 0;
    while (mcd(k, N) !== 1 && v < N) { k++; v++; }
    if (mcd(k, N) !== 1) k = 1;
    const i = ((dia * k) % N + N) % N;
    const p = L[i];
    return { titulo: p.titulo, min: n(p.min) || 0, tipo: p.tipo || "",
             pasos: Array.isArray(p.pasos) ? p.pasos.filter(x => String(x || "").trim()) : [], i, total: N };
  }

  function minutosTexto(m) {
    const x = Math.round(n(m));
    if (x <= 0) return "";
    return x === 1 ? "1 minuto" : x + " minutos";
  }

  function textoPractica(p) {
    if (!p) return "";
    const L = [];
    L.push("🧘 Práctica del día — " + p.titulo);
    if (p.min) L.push(minutosTexto(p.min) + (p.tipo ? " · " + p.tipo : ""));
    else if (p.tipo) L.push(p.tipo);
    L.push("");
    p.pasos.forEach((s, i) => L.push((i + 1) + ". " + s));
    L.push("");
    L.push("Un presente de " + MARCA);
    L.push(PIE_IG);
    return L.join("\n");
  }

  window.anandaCompartirPractica = function () {
    const p = practicaDelDia();
    if (!p) return;
    const t = textoPractica(p);
    try {
      if (navigator.share) { navigator.share({ text: t }).catch(() => {}); return; }
    } catch (e) {}
    window.open("https://wa.me/?text=" + encodeURIComponent(t), "_blank");
  };

  /* ---------- la tarjeta en la tienda, abajo de la frase ---------- */

  function cajaPractica() {
    const sec = el("publicStoreView");
    if (!sec) return;
    const ya = el("anandaPractica");
    if (!practicaOn()) { if (ya) ya.remove(); return; }
    const p = practicaDelDia();
    if (!p) { if (ya) ya.remove(); return; }
    const pasos = p.pasos.map(s => `<li class="leading-snug">${esc(s)}</li>`).join("");
    const html = `
      <div id="anandaPractica" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-emerald-950/50 via-zinc-900/80 to-zinc-950 border border-emerald-800/40">
        <div class="flex items-center gap-2 mb-2">
          <i data-lucide="gift" class="w-4 h-4 text-emerald-400 shrink-0"></i>
          <span class="text-[11px] uppercase tracking-wide text-emerald-300/90 font-bold">Un presente para vos</span>
          ${p.min ? `<span class="ml-auto text-[11px] font-bold text-emerald-950 bg-emerald-400 rounded-full px-2 py-0.5">${esc(minutosTexto(p.min))}</span>` : ""}
        </div>
        <p class="text-sm sm:text-base text-zinc-100 font-bold leading-snug">Práctica del día · ${esc(p.titulo)}</p>
        ${p.tipo ? `<p class="text-[11px] text-emerald-300/80 mt-0.5">${esc(p.tipo)}</p>` : ""}
        <ol class="list-decimal ml-5 mt-2 space-y-1 text-xs sm:text-sm text-zinc-300">${pasos}</ol>
        <div class="flex items-center gap-2 mt-3">
          <button onclick="anandaCompartirPractica()" class="px-3 py-1.5 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir la práctica</button>
          <span class="text-[11px] text-zinc-500">Mañana hay otra</span>
        </div>
      </div>`;
    if (ya) { ya.outerHTML = html; try { safeIcons(); } catch (e) {} return; }
    const frase = el("anandaFrase");
    if (frase) frase.insertAdjacentHTML("afterend", html);
    else {
      const banner = el("directLinkBanner");
      if (banner) banner.insertAdjacentHTML("beforebegin", html);
      else sec.insertAdjacentHTML("afterbegin", html);
    }
    try { safeIcons(); } catch (e) {}
  }

  /* ---------- el editor desde el taller ---------- */

  function filaPracticaAdmin(p, i, hoy) {
    const pasos = Array.isArray(p.pasos) ? p.pasos.filter(x => String(x || "").trim()) : [];
    return `
      <div class="rounded-xl border ${i === hoy ? "border-emerald-600/70 bg-emerald-950/20" : "border-zinc-800 bg-zinc-900/40"} p-2.5">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="font-bold text-zinc-100 leading-snug">${esc(p.titulo || "(sin título)")}</p>
            <p class="text-[11px] text-zinc-500 mt-0.5">
              ${p.min ? esc(minutosTexto(p.min)) : "sin duración"}${p.tipo ? " · " + esc(p.tipo) : ""} · ${pasos.length} paso(s)${i === hoy ? " · es la de hoy" : ""}
            </p>
          </div>
          <button onclick="anandaPracticaEditar('${esc(p.id)}')" class="shrink-0 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Editar</button>
          <button onclick="anandaPracticaBorrar('${esc(p.id)}')" class="shrink-0 px-2 py-1 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300 text-[11px] font-bold">Borrar</button>
        </div>
      </div>`;
  }

  window.anandaPracticas = function () {
    const L = practicas();
    const hoyP = practicaDelDia();
    const vivas = L.filter(p => p && String(p.titulo || "").trim());
    let hoy = -1;
    if (hoyP) { const v = vivas[hoyP.i]; if (v) hoy = L.indexOf(v); }
    const lista = L.length
      ? L.map((p, i) => filaPracticaAdmin(p, i, hoy)).join("")
      : `<p class="text-zinc-500">No hay prácticas cargadas. La tienda no va a mostrar la tarjeta.</p>`;
    abrirModal("Prácticas diarias para la tienda", `
      <label class="flex items-center gap-2 rounded-xl bg-zinc-900/60 border border-zinc-800 px-3 py-2.5 cursor-pointer">
        <input type="checkbox" id="pracOn" ${practicaOn() ? "checked" : ""} onchange="anandaPracticaOn()" class="w-4 h-4 accent-emerald-500">
        <span class="text-zinc-200 font-bold">Mostrar la práctica del día en la tienda</span>
      </label>
      <p class="text-[11px] text-zinc-500">Se elige una sola por día y la ven todos tus clientes igual. Cambia sola a la medianoche y recorre toda la lista antes de repetir.</p>
      <div class="space-y-2 max-h-80 overflow-y-auto pr-1">${lista}</div>
      <p class="text-[11px] text-zinc-500">${L.length} práctica(s) cargada(s).</p>`,
      `<button onclick="anandaPracticaEditar('')" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">+ Agregar práctica</button>
       <button onclick="anandaPracticaRestaurar()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Volver a las de ejemplo</button>
       <button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  window.anandaPracticaOn = function () {
    const c = el("pracOn");
    state.settings.practicaOn = c ? !!c.checked : true;
    persistState();
    aviso(state.settings.practicaOn ? "La práctica se muestra en la tienda." : "La práctica queda oculta.", "🧘");
  };

  window.anandaPracticaEditar = function (id) {
    const L = practicas();
    const p = L.find(x => x.id === id) || { id: "", titulo: "", min: 3, tipo: "Respiración", pasos: [] };
    window.__pracId = p.id || "";
    const tipos = ["Respiración", "Yoga", "Mindfulness", "Reiki", "Gratitud", "Otra"];
    const opts = tipos.map(t => `<option value="${esc(t)}" ${t === (p.tipo || "") ? "selected" : ""}>${esc(t)}</option>`).join("");
    abrirModal(p.id ? "Editar la práctica" : "Nueva práctica", `
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Título</label>
        <input id="pracTitulo" type="text" value="${esc(p.titulo || "")}" placeholder="Respiración del cuadrado"
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Minutos</label>
          <input id="pracMin" type="number" min="1" max="60" value="${esc(String(n(p.min) || 3))}"
            class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
        </div>
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Tipo</label>
          <select id="pracTipo" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">${opts}</select>
        </div>
      </div>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Pasos — uno por línea</label>
        <textarea id="pracPasos" rows="6" placeholder="Sentate cómodo y apoyá las manos en las piernas.
Inhalá contando cuatro y sostené cuatro."
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100 leading-snug">${esc((Array.isArray(p.pasos) ? p.pasos : []).join("\n"))}</textarea>
        <p class="text-[11px] text-zinc-500 mt-1">Con tres o cuatro pasos cortos queda cómodo en el celular.</p>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaPracticaGuardar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar</button>`);
    const t = el("pracTitulo"); if (t) t.focus();
  };

  window.anandaPracticaGuardar = function () {
    const titulo = ((el("pracTitulo") || {}).value || "").trim();
    if (!titulo) return aviso("Ponele un título a la práctica.", "✏️");
    const pasos = String((el("pracPasos") || {}).value || "")
      .split("\n").map(s => s.trim()).filter(Boolean);
    if (!pasos.length) return aviso("Escribí al menos un paso.", "✏️");
    const min = Math.max(0, Math.min(60, Math.round(n((el("pracMin") || {}).value))));
    const tipo = ((el("pracTipo") || {}).value || "").trim();
    const L = practicas().slice();
    const id = window.__pracId || "";
    const act = L.find(x => x.id === id);
    if (act) { act.titulo = titulo; act.min = min; act.tipo = tipo; act.pasos = pasos; }
    else {
      let k = 1;
      while (L.some(x => x.id === "pr" + k)) k++;
      L.push({ id: "pr" + k, titulo, min, tipo, pasos });
    }
    practicasGuardar(L);
    aviso(act ? "Práctica actualizada." : "Práctica agregada.", "🧘");
    cerrarModalT();
    try { pintarYoga(); } catch (e) {}
    try { refreshAllUI(); } catch (e) {}
  };

  window.anandaPracticaBorrar = function (id) {
    const L = practicas().filter(x => x.id !== id);
    practicasGuardar(L);
    aviso("Práctica borrada.", "🗑️");
    cerrarModalT();
    try { pintarYoga(); } catch (e) {}
  };

  window.anandaPracticaRestaurar = function () {
    practicasGuardar(practicasBase());
    aviso("Volvieron las prácticas de ejemplo.", "🧘");
    cerrarModalT();
    try { pintarYoga(); } catch (e) {}
  };

  /* ---------- el botón en Inicio ---------- */

  function botonPracticas() {
    const caja = el("panel-inicio");
    if (!caja || el("anandaBtnPrac")) return;
    const b = [...caja.querySelectorAll("button")].find(x => /Compartir el catálogo/.test(x.textContent || ""));
    const html = `<button id="anandaBtnPrac" onclick="anandaPracticas()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Prácticas de yoga</button>`;
    if (b) b.insertAdjacentHTML("afterend", html);
  }

  const inicioPrac = pintarInicio;
  if (typeof inicioPrac === "function") {
    pintarInicio = function () {
      inicioPrac.apply(this, arguments);
      try { botonPracticas(); } catch (e) { console.warn("practicas:", e); }
    };
  }

  const tabPrac = window.setAdminTab;
  if (typeof tabPrac === "function") {
    window.setAdminTab = function (id) {
      tabPrac.apply(this, arguments);
      if (id === "inicio") { try { botonPracticas(); } catch (e) {} }
    };
  }

  const tiendaPrac = window.renderPublicStore;
  if (typeof tiendaPrac === "function") {
    window.renderPublicStore = function () {
      tiendaPrac.apply(this, arguments);
      try { cajaPractica(); } catch (e) { console.warn("practica:", e); }
    };
  }


  /* ======================= el tiempo siempre en horas y minutos ======================= */

  function horasTotalCalc() {
    let t = n((el("calcHours") || {}).value) + n((el("calcMinutes") || {}).value) / 60;
    document.querySelectorAll(".rc-fila").forEach(r => {
      t += n((r.querySelector(".rc-h") || {}).value) + n((r.querySelector(".rc-m") || {}).value) / 60;
    });
    return t;
  }

  function pintarTiempoTotal() {
    const e2 = el("resTotalHours");
    if (!e2) return;
    e2.textContent = horasTexto(horasTotalCalc());
    const caja = e2.parentElement;
    if (!caja) return;
    /* el cartel traía " hs" escrito al lado; con "1 h 30 min" ya sobra */
    [...caja.childNodes].forEach(nd => {
      if (nd !== e2 && nd.nodeType === 3 && /\bhs\b/.test(nd.textContent)) nd.textContent = "";
    });
  }

  const recalcMin = window.recalculate;
  if (typeof recalcMin === "function") {
    window.recalculate = function () {
      const r = recalcMin.apply(this, arguments);
      try { pintarTiempoTotal(); } catch (e) { console.warn("tiempo:", e); }
      return r;
    };
  }


  /* ======================= resetear la calculadora a cero ======================= */

  function vaciarCalc() {
    const poner = (id, v) => { const e2 = el(id); if (e2) e2.value = v; };
    poner("calcGrams", "");
    poner("calcHours", "");
    poner("calcMinutes", "");
    const filas = el("anandaRecetaFilas");
    if (filas) filas.innerHTML = "";
    const ins = el("calcSuppliesList");
    if (ins) ins.innerHTML = "";
    try { recalculate(); } catch (e) {}
    try { pintarTotalesReceta(); } catch (e) {}
  }

  /* al abrir la app la calculadora queda limpia: los 25 g y 1 h 30 que venían
     escritos de fábrica no son datos de ninguna pieza tuya */
  function arrancarEnCero() {
    vaciarCalc();
  }

  window.anandaResetCalc = function () {
    vaciarCalc();
    const g = el("calcGrams");
    if (g) { try { g.focus(); } catch (e) {} }
    aviso("Todo en cero. Cargá los materiales de la pieza.", "🧮");
  };
  window.anandaArrancarCero = window.anandaResetCalc;


  /* ======================= pestaña propia para las prácticas ======================= */

  function crearPestanaYoga() {
    if (el("tab-yoga")) return;
    const ancla = el("tab-inicio") || el("tab-calc");
    const tira = ancla && ancla.parentElement;
    if (tira && ancla) ancla.insertAdjacentHTML("afterend", `
      <button onclick="setAdminTab('yoga')" id="tab-yoga"
        class="admin-tab px-3.5 py-2 rounded-lg flex items-center gap-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800/60">
        <i data-lucide="flower-2" class="w-3.5 h-3.5"></i> Yoga
      </button>`);
    const ref = el("panel-calc") || el("panel-inicio");
    if (ref) ref.insertAdjacentHTML("beforebegin", `<div id="panel-yoga" class="admin-panel hidden space-y-4"></div>`);
    try { safeIcons(); } catch (e) {}
  }

  const TIPOS_PRAC = ["Respiración", "Yoga", "Mindfulness", "Reiki", "Gratitud", "Otra"];

  function fichaPracticaPanel(p, esHoy) {
    const pasos = Array.isArray(p.pasos) ? p.pasos.filter(x => String(x || "").trim()) : [];
    const lista = pasos.map(x => `<li class="leading-snug">${esc(x)}</li>`).join("");
    return `
      <div class="rounded-2xl border ${esHoy ? "border-emerald-600/70 bg-emerald-950/20" : "border-zinc-800 bg-zinc-900/50"} p-3 space-y-2">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="font-bold text-zinc-100 text-sm leading-snug">${esc(p.titulo || "(sin título)")}</p>
            <p class="text-[11px] text-zinc-500 mt-0.5">
              ${p.tipo ? `<span class="text-emerald-300/90">${esc(p.tipo)}</span> · ` : ""}${p.min ? esc(minutosTexto(p.min)) : "sin duración"} · ${pasos.length} paso(s)${esHoy ? ` · <span class="text-emerald-400 font-bold">es la de hoy</span>` : ""}
            </p>
          </div>
          <button onclick="anandaPracticaEditar('${esc(p.id)}')" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Editar</button>
          <button onclick="anandaPracticaBorrar('${esc(p.id)}')" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300 text-[11px] font-bold">Borrar</button>
        </div>
        ${lista ? `<ol class="list-decimal ml-5 space-y-0.5 text-[11px] text-zinc-400">${lista}</ol>` : ""}
      </div>`;
  }

  function pintarYoga() {
    const caja = el("panel-yoga");
    if (!caja) return;
    const L = practicas();
    const vivas = L.filter(p => p && String(p.titulo || "").trim());
    const hoyP = practicaDelDia();
    const idHoy = hoyP && vivas[hoyP.i] ? vivas[hoyP.i].id : "";
    const filtro = window.__pracFiltro || "Todas";
    const porTipo = {};
    L.forEach(p => { const t = p.tipo || "Otra"; porTipo[t] = (porTipo[t] || 0) + 1; });
    const chips = ["Todas"].concat(TIPOS_PRAC.filter(t => porTipo[t]))
      .map(t => `<button onclick="anandaPracFiltro('${esc(t)}')" class="px-2.5 py-1 rounded-full text-[11px] font-bold ${t === filtro ? "bg-emerald-600 text-white" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"}">${esc(t)}${t === "Todas" ? ` ${L.length}` : ` ${porTipo[t]}`}</button>`)
      .join("");
    const mostrar = filtro === "Todas" ? L : L.filter(p => (p.tipo || "Otra") === filtro);
    const fichas = mostrar.length
      ? mostrar.map(p => fichaPracticaPanel(p, p.id === idHoy)).join("")
      : `<p class="text-xs text-zinc-500">No hay prácticas de ese tipo todavía.</p>`;

    caja.innerHTML = `
      <div class="card-dark rounded-2xl p-3.5 space-y-3">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <h2 class="text-sm font-bold text-white">Prácticas de yoga y reiki</h2>
            <p class="text-[11px] text-zinc-400 mt-0.5">Tu base de prácticas. La tienda muestra una por día, igual para todos tus clientes, y recorre toda la lista antes de repetir.</p>
          </div>
          <button onclick="anandaPracticaEditar('')" class="shrink-0 px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">+ Cargar práctica</button>
        </div>
        <label class="flex items-center gap-2 rounded-xl bg-zinc-900/60 border border-zinc-800 px-3 py-2.5 cursor-pointer">
          <input type="checkbox" id="pracOn" ${practicaOn() ? "checked" : ""} onchange="anandaPracticaOn()" class="w-4 h-4 accent-emerald-500">
          <span class="text-xs text-zinc-200 font-bold">Mostrar la práctica del día en la tienda</span>
        </label>
        ${hoyP ? `
        <div class="rounded-2xl border border-emerald-800/50 bg-emerald-950/30 p-3">
          <div class="flex items-center gap-2">
            <i data-lucide="gift" class="w-4 h-4 text-emerald-400 shrink-0"></i>
            <span class="text-[11px] uppercase tracking-wide text-emerald-300/90 font-bold">Hoy tus clientes ven</span>
            ${hoyP.min ? `<span class="ml-auto text-[11px] font-bold text-emerald-950 bg-emerald-400 rounded-full px-2 py-0.5">${esc(minutosTexto(hoyP.min))}</span>` : ""}
          </div>
          <p class="text-sm text-zinc-100 font-bold mt-1.5">${esc(hoyP.titulo)}</p>
          <div class="flex flex-wrap gap-2 mt-2">
            <button onclick="anandaCompartirPractica()" class="px-3 py-1.5 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir esta práctica</button>
            <button onclick="anandaVerPracticas(7)" class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-bold">Ver la semana</button>
          </div>
        </div>` : `
        <p class="text-xs text-amber-400">No tenés prácticas cargadas, así que la tienda no muestra la tarjeta. Cargá la primera con el botón de arriba.</p>`}
        <div class="flex flex-wrap gap-1.5">${chips}</div>
      </div>
      <div class="space-y-2">${fichas}</div>
      <div class="flex flex-wrap gap-2">
        <button onclick="anandaPracticaRestaurar()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold">Volver a las de ejemplo</button>
        <button onclick="anandaIrA('catalog')" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold">Ir al catálogo</button>
      </div>`;
    try { safeIcons(); } catch (e) {}
  }

  window.anandaPracFiltro = function (t) {
    window.__pracFiltro = t;
    pintarYoga();
  };

  /* qué práctica toca cada día de la próxima semana */
  window.anandaVerPracticas = function (dias) {
    const d = Math.max(1, Math.min(31, n(dias) || 7));
    const hoy = localDateStr();
    const base = Date.parse(hoy + "T12:00:00");
    const filas = [];
    for (let k = 0; k < d; k++) {
      const f = new Date(base + k * 86400000);
      const iso = f.toISOString().slice(0, 10);
      const p = practicaDelDia(iso);
      const fr = fraseDelDia(iso);
      if (!p) continue;
      filas.push(`
        <div class="rounded-xl border ${k === 0 ? "border-emerald-700/60 bg-emerald-950/20" : "border-zinc-800 bg-zinc-900/40"} p-2.5">
          <p class="text-[11px] text-zinc-500">${k === 0 ? "Hoy" : (k === 1 ? "Mañana" : iso.split("-").reverse().join("/"))}</p>
          <p class="font-bold text-zinc-100 leading-snug">${esc(p.titulo)}</p>
          <p class="text-[11px] text-zinc-500">${p.tipo ? esc(p.tipo) + " · " : ""}${esc(minutosTexto(p.min))}</p>
          ${fr ? `<p class="text-[11px] text-purple-300/80 mt-1 leading-snug">“${esc(fr.texto)}”</p>` : ""}
        </div>`);
    }
    abrirModal("Lo que van a ver tus clientes",
      `<div class="space-y-2 max-h-96 overflow-y-auto pr-1">${filas.join("")}</div>`,
      `<button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  /* el botón de Inicio y el editor ahora llevan a la pestaña */
  window.anandaPracticas = function () {
    crearPestanaYoga();
    try { window.anandaIrA("yoga"); } catch (e) { try { setAdminTab("yoga"); } catch (e2) {} }
  };

  const tabYoga = window.setAdminTab;
  if (typeof tabYoga === "function") {
    window.setAdminTab = function (id) {
      if (id === "yoga") crearPestanaYoga();
      tabYoga.apply(this, arguments);
      if (id === "yoga") { try { pintarYoga(); } catch (e) { console.warn("yoga:", e); } }
    };
  }


  /* ======================= citas verificables y sorteo al azar ======================= */

  /* Cada cita lleva autor y obra con el libro y el pasaje, para que cualquiera
     pueda ir al texto y comprobarla. El castellano es mi versión del original
     (que es de dominio público), no la copia de ninguna edición moderna.
     Dejé afuera a propósito las frases famosas mal atribuidas, por ejemplo
     "tenés poder sobre tu mente, no sobre los hechos de afuera" (no está en
     Marco Aurelio), "somos lo que hacemos repetidamente" (es de Will Durant
     resumiendo a Aristóteles) y "sé el cambio que querés ver en el mundo"
     (no hay registro de que Gandhi lo haya dicho). */

  const CITAS = [
    ["Tal como sean tus pensamientos de cada día, así será tu mente.", "Marco Aurelio", "Meditaciones V, 16"],
    ["Si algo de afuera te angustia, no es la cosa: es tu juicio sobre ella.", "Marco Aurelio", "Meditaciones VIII, 47"],
    ["Quitá el juicio y queda quitada la queja.", "Marco Aurelio", "Meditaciones IV, 7"],
    ["No hay retiro más tranquilo que el alma de uno mismo.", "Marco Aurelio", "Meditaciones IV, 3"],
    ["Nacimos para colaborar, como los pies, las manos y los párpados.", "Marco Aurelio", "Meditaciones II, 1"],
    ["Hacé cada cosa como si fuera la última de tu vida.", "Marco Aurelio", "Meditaciones II, 5"],
    ["La mejor venganza es no parecerte a quien te hizo daño.", "Marco Aurelio", "Meditaciones VI, 6"],
    ["Mirá adentro: ahí está la fuente del bien, y nunca se agota.", "Marco Aurelio", "Meditaciones VII, 59"],
    ["Pensá menos en lo que te falta y más en lo que tenés.", "Marco Aurelio", "Meditaciones VII, 27"],
    ["Te alcanza con esto: tu juicio, tu acción y tu voluntad de ahora.", "Marco Aurelio", "Meditaciones IX, 6"],
    ["Dejá de discutir cómo debe ser un hombre bueno. Sé uno.", "Marco Aurelio", "Meditaciones X, 16"],
    ["Al amanecer, cuando te cueste levantarte: nací para el trabajo.", "Marco Aurelio", "Meditaciones V, 1"],

    ["Hay cosas que dependen de nosotros y otras que no.", "Epicteto", "Enquiridión 1"],
    ["No nos perturban las cosas, sino las opiniones que tenemos de ellas.", "Epicteto", "Enquiridión 5"],
    ["No quieras que las cosas pasen como querés: querelas como pasan.", "Epicteto", "Enquiridión 8"],
    ["No te lastima quien te insulta, sino lo que creés de ese insulto.", "Epicteto", "Enquiridión 20"],
    ["Nadie puede aprender lo que ya cree saber.", "Epicteto", "Discursos II, 17"],
    ["Mostrá tus avances con hechos, no contando lo que sabés.", "Epicteto", "Enquiridión 46"],

    ["Mientras se posterga, la vida pasa.", "Séneca", "Cartas a Lucilio 1"],
    ["Estar en todas partes es no estar en ninguna.", "Séneca", "Cartas a Lucilio 2"],
    ["Sufrimos más en la imaginación que en la realidad.", "Séneca", "Cartas a Lucilio 13"],
    ["Si no sabés a qué puerto vas, ningún viento te sirve.", "Séneca", "Cartas a Lucilio 71"],
    ["Mientras vivas, seguí aprendiendo a vivir.", "Séneca", "Cartas a Lucilio 76"],
    ["Somos partes de un cuerpo grande: por eso nos debemos ayuda.", "Séneca", "Cartas a Lucilio 95"],
    ["No es que tengamos poco tiempo: es que perdemos mucho.", "Séneca", "Sobre la brevedad de la vida 1"],
    ["Quien recibe un favor con gratitud ya devolvió la primera cuota.", "Séneca", "Sobre los beneficios II, 22"],

    ["Una vida sin examen no vale la pena vivirla.", "Platón", "Apología de Sócrates 38a"],
    ["Educar es dar vuelta los ojos hacia la luz, no meterles vista.", "Platón", "República VII, 518"],

    ["Nos volvemos justos haciendo cosas justas.", "Aristóteles", "Ética a Nicómaco II, 1"],
    ["El amigo es otro uno mismo.", "Aristóteles", "Ética a Nicómaco IX, 9"],

    ["La mente no es un frasco para llenar, sino leña para encender.", "Plutarco", "Sobre cómo escuchar 18"],
    ["Aprendé a escuchar y vas a aprovechar hasta a quien habla mal.", "Plutarco", "Sobre cómo escuchar 6"],

    ["Me busqué a mí mismo.", "Heráclito", "Fragmento 101"],
    ["No se puede entrar dos veces en el mismo río.", "Heráclito", "Fragmento 91"],
    ["El carácter de cada uno es su destino.", "Heráclito", "Fragmento 119"],

    ["Conocer a otros es sabiduría; conocerse a uno mismo es claridad.", "Lao Tsé", "Tao Te King 33"],
    ["El viaje de mil leguas empieza bajo tus pies.", "Lao Tsé", "Tao Te King 64"],
    ["El agua da provecho a todo y con nada compite.", "Lao Tsé", "Tao Te King 8"],
    ["Lo blando y lo vivo vencen a lo duro y lo rígido.", "Lao Tsé", "Tao Te King 76"],

    ["La mente va primero: en lo que pensás, en eso te convertís.", "Buda", "Dhammapada 1"],
    ["El odio no se apaga con odio: se apaga con amor.", "Buda", "Dhammapada 5"],
    ["Vencerse a uno mismo es la mayor de las victorias.", "Buda", "Dhammapada 103"],
    ["Vencé a la ira con la calma y a la mentira con la verdad.", "Buda", "Dhammapada 223"],

    ["Yoga es aquietar los movimientos de la mente.", "Patanjali", "Yoga Sutras I, 2"],
    ["La quietud llega con la práctica sostenida y el desapego.", "Patanjali", "Yoga Sutras I, 12"],
    ["La práctica se afirma cuando se sostiene mucho tiempo y con cuidado.", "Patanjali", "Yoga Sutras I, 14"],
    ["El dolor que todavía no llegó se puede evitar.", "Patanjali", "Yoga Sutras II, 16"],
    ["Cuando vienen pensamientos que estorban, cultivá el contrario.", "Patanjali", "Yoga Sutras II, 33"],
    ["La postura tiene que ser firme y cómoda.", "Patanjali", "Yoga Sutras II, 46"],

    ["Hacé tu trabajo sin apegarte al resultado.", "Bhagavad Gita", "II, 47"],
    ["Mejor el propio deber con fallas que el ajeno hecho perfecto.", "Bhagavad Gita", "III, 35"],
    ["Uno mismo es su mejor amigo y su peor enemigo.", "Bhagavad Gita", "VI, 5"],
    ["El yoga no es para el que come demasiado ni para el que se priva.", "Bhagavad Gita", "VI, 16"],

    ["Eso que buscás afuera, eso sos vos.", "Chandogya Upanishad", "VI, 8, 7"],
    ["De la oscuridad, llevame a la luz.", "Brihadaranyaka Upanishad", "I, 3, 28"],
    ["Levantate, despertá, y no te detengas hasta llegar.", "Katha Upanishad", "I, 3, 14"],

    ["Toda la fuerza que buscás afuera ya estaba adentro.", "Vivekananda", "Raja Yoga, 1896"],
    ["Ayudando a otro es a uno mismo a quien se ayuda.", "Vivekananda", "Karma Yoga, 1896"],

    ["No le hagas a otro lo que no querés para vos.", "Confucio", "Analectas XV, 23"],
    ["Al ver a alguien bueno, pensá en parecerte; al ver lo contrario, mirate.", "Confucio", "Analectas IV, 17"],

    ["La gratitud no es sólo la mayor virtud: es la madre de las demás.", "Cicerón", "Discurso en defensa de Plancio 80"],
    ["La amistad hace más brillante lo bueno y más liviano lo malo.", "Cicerón", "Sobre la amistad VI, 22"],

    ["La amistad baila alrededor del mundo avisándonos que despertemos.", "Epicuro", "Sentencias vaticanas 52"],

    ["Hombre soy; nada de lo humano me resulta ajeno.", "Terencio", "El atormentador de sí mismo, 77"],

    ["Si no soy para mí, ¿quién? Y si sólo soy para mí, ¿qué soy?", "Hillel", "Pirkei Avot I, 14"],

    ["Nada es desgraciado si no lo pensás así.", "Boecio", "Consolación de la filosofía II, 4"],

    ["El hombre libre piensa en la vida, no en la muerte.", "Spinoza", "Ética IV, proposición 67"],

    ["Casi todo el malestar viene de no saber quedarse quieto en un cuarto.", "Pascal", "Pensamientos 139"],

    ["Fui al bosque porque quería vivir a conciencia.", "Thoreau", "Walden, 1854"],

    ["Nada te puede traer paz más que vos mismo.", "Emerson", "Confianza en uno mismo, 1841"],

    ["Lo que no me mata me hace más fuerte.", "Nietzsche", "Crepúsculo de los ídolos, Máximas 8"],
    ["Quien tiene un porqué para vivir soporta casi cualquier cómo.", "Nietzsche", "Crepúsculo de los ídolos, Máximas 12"],

    ["Nada te turbe, nada te espante.", "Teresa de Ávila", "Poesías"],

    ["Caminante, no hay camino: se hace camino al andar.", "Antonio Machado", "Campos de Castilla, 1912"],

    ["El que quiere hacer el bien golpea la puerta; el que ama la encuentra abierta.", "Tagore", "Pájaros perdidos, 1916"],
    ["No puedo elegir lo mejor: lo mejor me elige a mí.", "Tagore", "Pájaros perdidos, 1916"],

    ["El trabajo es amor hecho visible.", "Khalil Gibran", "El profeta, 1923"],
    ["Das poco cuando das de lo que tenés; das de verdad cuando das de vos.", "Khalil Gibran", "El profeta, 1923"]
  ];

  /* "Enseñanzas del Maestro" (21/12/2026): resumidas con palabras propias, no son citas
     textuales. Llevan sólo el tema de donde vienen. Mismo texto que el ebook 1 (E1-E75). */
  const ENSENANZAS = [
    ["El sufrimiento por sí solo no sana. Sana la aceptación. Si aceptás y soltás antes, ni siquiera hace falta sufrir.", "Karma"],
    ["Lo que vivimos con apego vuelve una y otra vez, hasta que lo aceptamos y lo soltamos.", "Karma"],
    ["Lo vivido con aceptación no se repite: queda como sabiduría, claridad y discernimiento.", "Karma"],
    ["Apego y rechazo son dos caras del mismo karma: los dos nos vuelven a unir a lo que queremos evitar.", "Kundalini"],
    ["Muchas veces atraemos justo aquello a lo que le tememos. El rechazo es tan magnético como el deseo.", "Kundalini"],
    ["Quemar karma no es que deje de pasar: es que ya no te pese.", "Kundalini"],
    ["Que vos tengas gustos, y no que los gustos te tengan a vos.", "Karma"],
    ["Si tu felicidad depende de obtener algo y se pierde cuando te falta, ahí hay apego.", "Karma"],
    ["Todo es kármico: el lugar donde estás, el cuerpo que tenés, tus vínculos, cómo pensás y hasta lo espiritual que te convoca. Darse cuenta es decir \"esto es mío\", sin victimizarse.", "Cuerpos sutiles"],
    ["Incluso la oportunidad de hacer un camino espiritual es karma.", "Kundalini"],
    ["Los sufrimientos son directamente proporcionales a los apegos que tenemos.", "Júpiter"],
    ["El karma tiene sus tiempos, como el crecimiento de un hijo: ni muy rápido ni muy lento.", "Kundalini"],
    ["Se suelta primero lo que está más maduro para soltarse. Es orgánico: no se fuerza.", "Kundalini"],
    ["Todo lo que pensamos afecta las emociones, y todo lo emocional llega al cuerpo.", "Anatomía sutil"],
    ["Primero es mental, después emocional, después energético y al final físico.", "Anatomía sutil"],
    ["Todo lo que pasa en el cuerpo físico es sutileza plasmada.", "Chakras"],
    ["No es el estímulo, es la mente: el mismo ruido a uno lo altera y a otro no.", "Dharana, Dhyana y Samadhi"],
    ["El miedo y el valor no caben juntos: la presencia de uno achica al otro. Lo mismo pasa con todas las emociones.", "Chakras"],
    ["Repetir \"estoy en paz\" cuando no lo estás puede traerte todas las razones por las que no hay paz. Por eso el mantra conecta con la vibración, no con la idea.", "Chakras"],
    ["La mente agradecida es una mente satisfecha, y una mente satisfecha no necesita. Más poderoso que cumplir cualquier deseo es no necesitarlo.", "Kundalini"],
    ["Ser sensibles, pero no susceptibles.", "Pranayama"],
    ["Podés sentir la negatividad sin volverte negativo, sentir la rabia sin enojarte, sentir el miedo sin que se te contagie.", "Anatomía sutil"],
    ["No solo hay que protegerse de la energía del entorno: también hay que proteger al entorno de uno mismo. ¿Qué pensás que pasa a tu alrededor cuando estás enojado?", "Anatomía sutil"],
    ["La tarea no es pensar quién debería irse de tu vida, sino qué podés hacer vos con lo que te afecta. A veces nosotros somos el pesado para alguien.", "Anatomía sutil"],
    ["El chakra más importante es el que hace la función que estás necesitando.", "Chakras"],
    ["No sos un estómago: sos un humano con estómago. Trabajá siempre de forma integral.", "Kundalini"],
    ["Hay una sola alma, que está en todas partes y es todo. Lo que hay muchos son egos.", "El viaje del alma"],
    ["No sos tu cuerpo ni tu rol: sos un ser haciendo de.", "Karma"],
    ["El despierto puede tener cualquier oficio: es un ser haciendo de policía, de cocinero, de maestro, sin perderse en el rol.", "Cuerpos sutiles"],
    ["La conciencia es mucho más sutil que la mente: viene del alma y se va filtrando a través de las envolturas.", "Kundalini"],
    ["Los chakras son puertas del alma; los verdaderos ojos del alma, más que los ojos físicos.", "Chakras"],
    ["Cada vez que la conciencia sube, nunca vuelve a bajar exactamente al mismo lugar.", "Kundalini"],
    ["Este camino no es la única verdad: es un conjunto de herramientas para vivir la completitud de lo que ya somos.", "Camino espiritual"],
    ["La verdadera libertad es estar bien adonde te conduce el universo.", "Astral"],
    ["El tema de la muerte no es la muerte: son los miedos.", "Inmortalidad"],
    ["Para ayudar a quien partió, pensá en esa persona desde la paz.", "El viaje del alma"],
    ["Todos fluctuamos, si no no seríamos humanos. Pero no es lo mismo vivir en la fluctuación que fluctuar rara vez.", "Inmortalidad"],
    ["Meditar no es reflexionar: es un estado de conciencia.", "Dharana, Dhyana y Samadhi"],
    ["Samadhi no es otra cosa que un Dharana más largo.", "Dharana, Dhyana y Samadhi"],
    ["No te preguntes cómo llegar a samadhi: preguntate cómo sostener la atención en el presente.", "Dharana, Dhyana y Samadhi"],
    ["Samadhi no es un estado raro ni lejano: todos lo vivimos alguna vez, y muchas veces nos damos cuenta después.", "Dharana, Dhyana y Samadhi"],
    ["La respiración es un anclaje espectacular para venir al presente, pero no es el único.", "Dharana, Dhyana y Samadhi"],
    ["No esperes el silencio ideal: entrenate para meditar en cualquier lugar. No cambies solo lo externo, trabajá tu interno.", "Dharana, Dhyana y Samadhi"],
    ["En la meditación estás más presente, no te perdés nada.", "Dharana, Dhyana y Samadhi"],
    ["Todos los caminos conducen a la meditación en los roles.", "Astral"],
    ["Que la mente sea como un lago en calma, un espejo donde ninguna piedrita hace turbulencia.", "Gurú y discípulo"],
    ["Ante la duda, tomá todo como falso y no lo interpretes. Si era real, se vuelve más nítido. Nunca perdés.", "Sueños lúcidos"],
    ["El yoga de los sueños no busca soñar lo que uno quiere: busca que los sueños se desvanezcan.", "Astral"],
    ["Importa más la calidad de la práctica que la cantidad.", "Kundalini"],
    ["Todos quieren ser maestros, pero nadie quiere ser discípulo.", "Gurú y discípulo"],
    ["Gurú, discípulo, maestro, profesor, alumno: todo es un juego de roles.", "Gurú y discípulo"],
    ["Un discípulo es el que está en la búsqueda y es constante en el despertar de su sabiduría.", "Júpiter"],
    ["Abrí la mente y el corazón, y a veces olvidá lo que creías saber.", "Anatomía sutil"],
    ["Tener la mente abierta de par en par: aceptar lo que está más allá de lo que hoy podés comprender.", "Júpiter"],
    ["Cuando servís parece que hacés algo por un fin mayor, pero en realidad te estás puliendo vos.", "Gurú y discípulo"],
    ["El efecto de la transmisión no depende de quién la da sino de quién la recibe. El mérito siempre es propio.", "Gurú y discípulo"],
    ["Hay un maestro interior, la parte profunda que nos conecta con la intuición, que muchas veces está dormido.", "Gurú y discípulo"],
    ["Mi meta es ser un buen instrumento.", "Astral"],
    ["La enseñanza es siempre la misma: cambian el que la recibe y el contexto.", "Astral"],
    ["El maestro aprende de sus propios alumnos.", "Camino espiritual"],
    ["No hacemos lo que queremos: hacemos lo que podemos.", "Astral"],
    ["Ese que te reclama (un hijo, un socio, tu pareja, un alumno) es el gurú que te da tu medicina. Si la situación está pasando, es porque tenés la energía para atravesarla.", "Astral"],
    ["Quedarse en paz y ecuánime frente a quien te reclama es más poderoso que cualquier experiencia extraordinaria.", "Astral"],
    ["La forma más profunda de ayudar a una persona con discapacidad es simplemente estar en estado de amor.", "Discapacidad"],
    ["El que cae en el egoísmo muchas veces está más limitado que el que tiene una discapacidad.", "Discapacidad"],
    ["Si hay amor y buena intención, aunque las cosas no salgan perfectas, es mejor que toda una planificación del ego.", "Astral"],
    ["Se ayuda porque es el dharma, no por ser buena persona.", "Astral"],
    ["Brindar herramientas saludables es el dharma del docente de yoga.", "Pranayama"],
    ["Que se note que viniste acá.", "Anatomía sutil"],
    ["Captá la energía al inhalar y liberala al exhalar.", "Pranayama"],
    ["Nunca tenés una excusa lo suficientemente buena para dejar lo que decidiste de verdad. Si no lo hacés, no te engañes: es que no es tu prioridad.", "Kundalini"],
    ["Las peores limitaciones son las autoimpuestas.", "Kundalini"],
    ["Lo esencial del yoga no es la ropa, las palabras ni el nombre espiritual: es la técnica y la experiencia que le dejás al otro.", "Yoga aplicado"],
    ["Yoga no es todo paz y amor: también es el lugar donde se pule el ego.", "Gurú y discípulo"],
    ["La felicidad es nuestra y se puede compartir: es contagiosa.", "Práctica"]
  ];

  function frasesEnsenanzas() {
    return ENSENANZAS.map((e, i) => ({ id: "em" + (i + 1), texto: e[0], autor: "Enseñanzas del Maestro", obra: e[1] }));
  }

  function frasesBase() {
    return CITAS.map((c, i) => ({ id: "cb" + (i + 1), texto: c[0], autor: c[1], obra: c[2] })).concat(frasesEnsenanzas());
  }

  /* las que faltan en la lista guardada (sólo se suman una vez, con el botón) */
  function ensenanzasFaltan() {
    const g = state.settings.frases;
    if (!Array.isArray(g) || state.settings.frasesEns) return [];
    const ids = new Set(g.map(f => f && f.id));
    return frasesEnsenanzas().filter(f => !ids.has(f.id));
  }

  window.anandaSumarEnsenanzas = function () {
    const faltan = ensenanzasFaltan();
    state.settings.frasesEns = 1;
    if (faltan.length) state.settings.frases = state.settings.frases.concat(faltan);
    persistState();
    aviso(faltan.length + " Enseñanzas del Maestro sumadas a las frases.", "📜");
    try { pintarYoga(); } catch (e) {}
    try { cajaFrase(); } catch (e) {}
  };

  function frasesLista() {
    const g = state.settings.frases;
    if (Array.isArray(g)) return g;
    return frasesBase();
  }

  function frasesGuardar(lista) {
    state.settings.frases = lista;
    persistState();
  }

  /* ---------- sorteo al azar: orden mezclado, sin repetir hasta dar la vuelta ---------- */

  function azar(semilla) {
    let a = semilla >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* una baraja distinta en cada vuelta, igual para todos los que entren ese día */
  function barajada(total, vuelta, sal) {
    const idx = [];
    for (let i = 0; i < total; i++) idx.push(i);
    const r = azar((Math.imul(vuelta + 1, 2654435761) + Math.imul(sal, 40503) + total) >>> 0);
    for (let i = total - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
    }
    return idx;
  }

  function diaDe(fecha) {
    const ms = Date.parse(String(fecha || localDateStr()) + "T12:00:00");
    return Math.floor((isNaN(ms) ? Date.now() : ms) / 86400000);
  }

  /* al cambiar de vuelta, que la primera no sea la misma que cerró la anterior */
  function barajadaSeguida(total, vuelta, sal) {
    const b = barajada(total, vuelta, sal);
    if (total > 1) {
      const antes = barajada(total, vuelta - 1, sal);
      if (b[0] === antes[total - 1]) { const t = b[0]; b[0] = b[1]; b[1] = t; }
    }
    return b;
  }

  function sorteoDelDia(total, fecha, sal) {
    if (!(total > 0)) return -1;
    const dia = diaDe(fecha);
    const vuelta = Math.floor(dia / total);
    const pos = ((dia % total) + total) % total;
    return barajadaSeguida(total, vuelta, sal)[pos];
  }

  /* el primer día de la vuelta en curso, para saber cuándo arranca de nuevo */
  function arranqueVuelta(total, fecha) {
    if (!(total > 0)) return null;
    const dia = diaDe(fecha);
    return Math.floor(dia / total) * total;
  }

  /* ---------- las dos del día, ahora barajadas ---------- */

  fraseDelDia = function (fecha) {
    const L = frasesLista().filter(f => f && String(f.texto || "").trim());
    const i = sorteoDelDia(L.length, fecha, 7);
    if (i < 0) return null;
    const f = L[i];
    return { texto: f.texto, autor: f.autor || "", obra: f.obra || "", i, total: L.length };
  };

  practicaDelDia = function (fecha) {
    const L = practicas().filter(p => p && String(p.titulo || "").trim());
    const i = sorteoDelDia(L.length, fecha, 23);
    if (i < 0) return null;
    const p = L[i];
    return { titulo: p.titulo, min: n(p.min) || 0, tipo: p.tipo || "",
             pasos: Array.isArray(p.pasos) ? p.pasos.filter(x => String(x || "").trim()) : [],
             i, total: L.length };
  };

  /* ---------- la tarjeta de la tienda muestra autor y obra ---------- */

  cajaFrase = function () {
    const sec = el("publicStoreView");
    if (!sec) return;
    const f = fraseDelDia();
    const ya = el("anandaFrase");
    if (!f) { if (ya) ya.remove(); return; }
    const firma = [f.autor, f.obra].filter(Boolean).join(" · ");
    const html = `
      <div id="anandaFrase" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-purple-950/50 via-zinc-900/80 to-zinc-950 border border-purple-800/40 flex items-start gap-3">
        <i data-lucide="quote" class="w-5 h-5 text-purple-400 shrink-0 mt-0.5"></i>
        <div class="min-w-0">
          <p class="text-sm sm:text-base text-zinc-100 leading-snug font-medium">${esc(f.texto)}</p>
          ${firma ? `<p class="text-[11px] text-purple-300/80 mt-1">${esc(firma)}</p>` : ""}
        </div>
      </div>`;
    if (ya) { ya.outerHTML = html; try { safeIcons(); } catch (e) {} return; }
    const banner = el("directLinkBanner");
    if (banner) banner.insertAdjacentHTML("beforebegin", html);
    else sec.insertAdjacentHTML("afterbegin", html);
    try { safeIcons(); } catch (e) {}
  };

  function textoFrase(f) {
    if (!f) return "";
    const firma = [f.autor, f.obra].filter(Boolean).join(", ");
    return "“" + f.texto + "”" + (firma ? "\n— " + firma : "");
  }

  /* ---------- cargar y editar frases desde el taller ---------- */

  window.anandaFraseEditar = function (id) {
    const L = frasesLista();
    const f = L.find(x => x.id === id) || { id: "", texto: "", autor: "", obra: "" };
    window.__fraseId = f.id || "";
    abrirModal(f.id ? "Editar la frase" : "Nueva frase", `
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Frase</label>
        <textarea id="frTexto" rows="3" placeholder="No nos perturban las cosas, sino las opiniones que tenemos de ellas."
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100 leading-snug">${esc(f.texto || "")}</textarea>
        <p id="frLargo" class="text-[11px] text-zinc-500 mt-1"></p>
      </div>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Autor</label>
        <input id="frAutor" type="text" value="${esc(f.autor || "")}" placeholder="Epicteto"
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
      </div>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Obra y pasaje</label>
        <input id="frObra" type="text" value="${esc(f.obra || "")}" placeholder="Enquiridión 5"
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
        <p class="text-[11px] text-zinc-500 mt-1">Poné el libro y el pasaje para que cualquiera la pueda comprobar.</p>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaFraseGuardar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar</button>`);
    const t = el("frTexto");
    if (t) { t.addEventListener("input", window.anandaFraseLargo); t.focus(); }
    window.anandaFraseLargo();
  };

  window.anandaFraseLargo = function () {
    const t = el("frTexto"), p = el("frLargo");
    if (!t || !p) return;
    const q = t.value.trim().length;
    p.textContent = q === 0 ? "Dos líneas como máximo." : `${q} caracteres${q > 110 ? " — va a ocupar más de dos líneas en el celular" : ""}`;
    p.className = "text-[11px] mt-1 " + (q > 110 ? "text-amber-400" : "text-zinc-500");
  };

  window.anandaFraseGuardar = function () {
    const texto = ((el("frTexto") || {}).value || "").trim();
    if (!texto) return aviso("Escribí la frase.", "✏️");
    const autor = ((el("frAutor") || {}).value || "").trim();
    const obra = ((el("frObra") || {}).value || "").trim();
    const L = frasesLista().slice();
    const act = L.find(x => x.id === window.__fraseId);
    if (act) { act.texto = texto; act.autor = autor; act.obra = obra; }
    else {
      let k = 1;
      while (L.some(x => x.id === "fr" + k)) k++;
      L.push({ id: "fr" + k, texto, autor, obra });
    }
    frasesGuardar(L);
    aviso(act ? "Frase actualizada." : "Frase agregada.", "📜");
    cerrarModalT();
    try { pintarYoga(); } catch (e) {}
    try { cajaFrase(); } catch (e) {}
  };

  window.anandaFraseBorrar = function (id) {
    frasesGuardar(frasesLista().filter(x => x.id !== id));
    aviso("Frase borrada.", "🗑️");
    try { pintarYoga(); } catch (e) {}
  };

  window.anandaFrasesRestaurar = function () {
    frasesGuardar(frasesBase());
    aviso("Volvieron las citas de la base.", "📜");
    try { pintarYoga(); } catch (e) {}
  };

  window.anandaCompartirFrase = function () {
    const f = fraseDelDia();
    if (!f) return;
    const t = textoFrase(f) + "\n\n" + MARCA + "\n" + PIE_IG;
    try {
      if (navigator.share) { navigator.share({ text: t }).catch(() => {}); return; }
    } catch (e) {}
    window.open("https://wa.me/?text=" + encodeURIComponent(t), "_blank");
  };


  /* ======================= frases en la pestaña, y resetear la calculadora ======================= */

  function fichaFrasePanel(f, esHoy) {
    const firma = [f.autor, f.obra].filter(Boolean).join(" · ");
    return `
      <div class="rounded-xl border ${esHoy ? "border-purple-600/70 bg-purple-950/20" : "border-zinc-800 bg-zinc-900/50"} p-2.5">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="text-zinc-100 leading-snug">${esc(f.texto || "")}</p>
            <p class="text-[11px] mt-0.5 ${firma ? "text-purple-300/80" : "text-amber-400"}">${esc(firma || "sin autor ni obra")}${esHoy ? ` · <span class="text-purple-300 font-bold">es la de hoy</span>` : ""}</p>
          </div>
          <button onclick="anandaFraseEditar('${esc(f.id)}')" class="shrink-0 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Editar</button>
          <button onclick="anandaFraseBorrar('${esc(f.id)}')" class="shrink-0 px-2 py-1 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300 text-[11px] font-bold">Borrar</button>
        </div>
      </div>`;
  }

  function seccionFrases() {
    const caja = el("panel-yoga");
    if (!caja || el("anandaFrasesPanel")) return;
    const L = frasesLista();
    const vivas = L.filter(f => f && String(f.texto || "").trim());
    const hoyF = fraseDelDia();
    const idHoy = hoyF && vivas[hoyF.i] ? vivas[hoyF.i].id : "";
    const verTodas = !!window.__frasesTodas;
    const propias = L.filter(f => !/^cb\d+$/.test(String(f.id || "")));
    const orden = propias.concat(L.filter(f => /^cb\d+$/.test(String(f.id || ""))));
    const mostrar = verTodas ? orden : orden.slice(0, 12);
    const sinFuente = L.filter(f => !String(f.autor || "").trim()).length;
    caja.insertAdjacentHTML("beforeend", `
      <div id="anandaFrasesPanel" class="space-y-2">
        <div class="card-dark rounded-2xl p-3.5 space-y-3">
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <h2 class="text-sm font-bold text-white">Frases del día</h2>
              <p class="text-[11px] text-zinc-400 mt-0.5">Citas de filósofos y maestros, cada una con el libro y el pasaje para que se pueda comprobar. Salen barajadas, una por día.</p>
            </div>
            <button onclick="anandaFraseEditar('')" class="shrink-0 px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">+ Cargar frase</button>
          </div>
          ${hoyF ? `
          <div class="rounded-2xl border border-purple-800/50 bg-purple-950/30 p-3">
            <div class="flex items-center gap-2">
              <i data-lucide="quote" class="w-4 h-4 text-purple-400 shrink-0"></i>
              <span class="text-[11px] uppercase tracking-wide text-purple-300/90 font-bold">La frase de hoy</span>
            </div>
            <p class="text-sm text-zinc-100 mt-1.5 leading-snug">${esc(hoyF.texto)}</p>
            <p class="text-[11px] text-purple-300/80 mt-1">${esc([hoyF.autor, hoyF.obra].filter(Boolean).join(" · "))}</p>
            <button onclick="anandaCompartirFrase()" class="mt-2 px-3 py-1.5 rounded-xl bg-purple-900/40 border border-purple-700/60 text-purple-200 text-[11px] font-bold hover:bg-purple-900/70">Compartir la frase</button>
          </div>` : `<p class="text-xs text-amber-400">No hay frases cargadas, así que la tienda no muestra la tarjeta.</p>`}
          <p class="text-[11px] text-zinc-500">${L.length} frase(s) cargada(s)${sinFuente ? ` · ${sinFuente} sin autor` : ""}.</p>
        </div>
        ${ensenanzasFaltan().length ? `<button onclick="anandaSumarEnsenanzas()" class="w-full py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Sumar las ${ensenanzasFaltan().length} Enseñanzas del Maestro</button>` : ""}
        <div class="space-y-2">${mostrar.map(f => fichaFrasePanel(f, f.id === idHoy)).join("")}</div>
        ${L.length > 12 ? `<button onclick="anandaFrasesTodas()" class="w-full py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold">${verTodas ? "Mostrar sólo las primeras 12" : `Ver las ${L.length}`}</button>` : ""}
        <button onclick="anandaFrasesRestaurar()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold">Volver a las citas de la base</button>
      </div>`);
    try { safeIcons(); } catch (e) {}
  }

  window.anandaFrasesTodas = function () {
    window.__frasesTodas = !window.__frasesTodas;
    pintarYoga();
  };

  const yogaPrev = pintarYoga;
  pintarYoga = function () {
    yogaPrev.apply(this, arguments);
    try { seccionFrases(); } catch (e) { console.warn("frases:", e); }
  };

  /* ---------- el botón grande de resetear, arriba en la calculadora ---------- */

  function botonResetCalc() {
    if (el("anandaResetArriba")) return;
    const caja = el("panel-calc");
    if (!caja) return;
    const h = caja.querySelector("h2");
    const fila = h && h.parentElement;
    if (!fila) return;
    fila.insertAdjacentHTML("beforeend", `
      <button type="button" id="anandaResetArriba" onclick="anandaResetCalc()"
        class="shrink-0 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 text-[11px] font-bold flex items-center gap-1.5"
        title="Dejar la calculadora en cero para el próximo producto">
        <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i> Resetear calculadora
      </button>`);
    try { safeIcons(); } catch (e) {}
  }

  const tabReset = window.setAdminTab;
  if (typeof tabReset === "function") {
    window.setAdminTab = function (id) {
      tabReset.apply(this, arguments);
      if (id === "calc") { try { botonResetCalc(); } catch (e) {} }
    };
  }


  /* ======================= seguridad: candado en el backend y doble factor ======================= */

  /* Lo que de verdad protege los datos está en el Code.gs de Apps Script, no acá.
     Esta pantalla hace tres cosas: probar si el backend está abierto, generar el
     Code.gs con el candado puesto, y enrolar el doble factor. */

  const FN_PUBLICAS = ["obtenerDatosPublicos", "iniciarSesion"];
  const FN_PRIVADAS = ["cargarEstadoAdmin", "guardarEstadoEnDrive", "subirImagenADrive",
                       "subirArchivo3MFADrive", "cerrarSesion"];

  function apiUrl() {
    try { if (typeof API_URL === "string") return API_URL; } catch (e) {}
    return "";
  }

  /* ---------- la prueba: ¿deja leer tus datos a cualquiera? ---------- */

  async function probarCandado() {
    const url = apiUrl();
    const r = { url, publica: null, privada: null, detalle: "" };
    if (!url) { r.detalle = "No hay dirección de Apps Script configurada."; return r; }
    const pegar = async (fn, args) => {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ fn, args })
      });
      const t = await resp.text();
      try { return JSON.parse(t); } catch (e) { return { ok: false, error: "respuesta no entendible" }; }
    };
    /* 1. lo público tiene que seguir funcionando: el cliente necesita ver el catálogo */
    try {
      const p = await pegar("obtenerDatosPublicos", []);
      r.publica = !!(p && (p.ok !== false));
    } catch (e) { r.publica = false; r.detalle = "No se pudo conectar: " + (e.message || e); }
    /* 2. lo privado NO tiene que funcionar con un token inventado.
          Pruebo sólo una LECTURA: nunca una escritura contra tus datos reales. */
    try {
      const q = await pegar("cargarEstadoAdmin", ["token-de-prueba-" + Date.now()]);
      const abierto = !!(q && q.ok !== false && (q.state || q.articles || q.data));
      r.privada = abierto ? "abierto" : "cerrado";
    } catch (e) { r.privada = "cerrado"; }
    return r;
  }

  window.anandaProbarCandado = async function () {
    const caja = el("segResultado");
    if (caja) caja.innerHTML = `<p class="text-zinc-400">Probando…</p>`;
    let r;
    try { r = await probarCandado(); }
    catch (e) { if (caja) caja.innerHTML = `<p class="text-red-400">No se pudo probar: ${esc(e.message || String(e))}</p>`; return; }
    if (!caja) return;
    const bloques = [];
    if (r.publica) bloques.push(`<div class="rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-2.5">
      <p class="font-bold text-emerald-300">El catálogo público responde bien</p>
      <p class="text-[11px] text-zinc-400 mt-0.5">Tus clientes pueden ver los productos y hacer el pedido. Eso tiene que quedar así.</p></div>`);
    else bloques.push(`<div class="rounded-xl border border-amber-700/60 bg-amber-950/20 p-2.5">
      <p class="font-bold text-amber-300">El catálogo público no respondió</p>
      <p class="text-[11px] text-zinc-400 mt-0.5">${esc(r.detalle || "Puede ser falta de internet o que el Apps Script no esté publicado.")}</p></div>`);
    if (r.privada === "abierto") bloques.push(`<div class="rounded-xl border border-red-700/70 bg-red-950/30 p-2.5">
      <p class="font-bold text-red-300">Tus datos están abiertos</p>
      <p class="text-[11px] text-zinc-300 mt-0.5">Le pedí tus datos del taller con un token inventado y el backend me los dio. Cualquiera que vea la dirección puede leer todo. Hay que poner el candado: generá el Code.gs de abajo y pegalo en Apps Script.</p></div>`);
    else if (r.privada === "cerrado") bloques.push(`<div class="rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-2.5">
      <p class="font-bold text-emerald-300">Tus datos están cerrados</p>
      <p class="text-[11px] text-zinc-400 mt-0.5">Con un token inventado el backend no me dejó leer nada. El candado de lectura está puesto. Probé sólo la lectura, nunca una escritura contra tus datos.</p></div>`);
    bloques.push(`<p class="text-[11px] text-zinc-500">Probado recién, ${esc(new Date().toLocaleString("es-UY"))}.</p>`);
    caja.innerHTML = bloques.join("");
  };

  /* ---------- doble factor: la clave y el QR para Google Authenticator ---------- */

  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

  function claveTOTP() {
    const b = new Uint8Array(20);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => b[i] = Math.floor(Math.random() * 256));
    let bits = "", s = "";
    for (let i = 0; i < b.length; i++) bits += b[i].toString(2).padStart(8, "0");
    for (let i = 0; i + 5 <= bits.length; i += 5) s += B32[parseInt(bits.slice(i, i + 5), 2)];
    return s;
  }

  function base32aBytes(s) {
    const limpio = String(s || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
    let bits = "";
    for (const c of limpio) {
      const v = B32.indexOf(c);
      if (v < 0) continue;
      bits += v.toString(2).padStart(5, "0");
    }
    const out = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
    return new Uint8Array(out);
  }

  /* el mismo cálculo que hace Google Authenticator (RFC 6238, SHA-1, 6 dígitos, 30 s) */
  async function codigoTOTP(claveB32, instante) {
    const bytes = base32aBytes(claveB32);
    if (!bytes.length) return "";
    const paso = Math.floor((instante == null ? Date.now() : instante) / 1000 / 30);
    const msg = new Uint8Array(8);
    let x = paso;
    for (let i = 7; i >= 0; i--) { msg[i] = x & 0xff; x = Math.floor(x / 256); }
    const k = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg));
    const off = mac[mac.length - 1] & 0x0f;
    const num = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
    return String(num % 1000000).padStart(6, "0");
  }

  window.anandaTotpNuevo = function () {
    state.settings.totpBorrador = claveTOTP();
    persistState();
    pintarSeguridad();
    aviso("Clave nueva generada. Escaneá el QR con Google Authenticator.", "🔐");
  };

  window.anandaTotpProbar = async function () {
    const clave = state.settings.totpBorrador || "";
    const dado = String((el("segCodigo") || {}).value || "").replace(/\D/g, "");
    const caja = el("segProbado");
    if (!caja) return;
    if (!clave) { caja.textContent = "Primero generá la clave."; caja.className = "text-[11px] text-amber-400"; return; }
    if (dado.length !== 6) { caja.textContent = "El código son 6 dígitos."; caja.className = "text-[11px] text-amber-400"; return; }
    /* acepto el código de ahora y el de al lado, por si el reloj va corrido */
    const ahora = Date.now();
    const esperados = [];
    for (const d of [-1, 0, 1]) esperados.push(await codigoTOTP(clave, ahora + d * 30000));
    if (esperados.indexOf(dado) >= 0) {
      caja.textContent = "Coincide. La clave quedó bien enrolada en tu celular.";
      caja.className = "text-[11px] text-emerald-400 font-bold";
      state.settings.totpVerificado = localDateStr();
      persistState();
    } else {
      caja.textContent = "No coincide. Revisá que escaneaste el QR de arriba y que el reloj del celular esté en hora.";
      caja.className = "text-[11px] text-red-400";
    }
  };

  /* ---------- el Code.gs con el candado puesto ---------- */

  function codeGsSeguro() {
    const clave = state.settings.totpBorrador || "PEGA-ACA-TU-CLAVE";
    const correo = (state.settings.adminEmail || "creacionesananda.uy@gmail.com");
    const L = [];
    L.push("/* ===== Candado de Creaciones Ananda =====");
    L.push("   Pegá esto al final de tu Code.gs y BORRÁ el doPost que ya tenías.");
    L.push("   No toca ninguna otra función tuya: iniciarSesion, cargarEstadoAdmin y las");
    L.push("   demás siguen tal cual. Esto sólo agrega el control en la puerta.");
    L.push("   Al terminar: Implementar > Administrar implementaciones > editar (lápiz)");
    L.push("   > Versión: Nueva versión > Implementar. */");
    L.push("");
    L.push("var CLAVE_2FA = " + JSON.stringify(clave) + ";          // la misma del QR del taller");
    L.push("var CORREO_ADMIN = " + JSON.stringify(correo) + ";");
    L.push("var HORAS_SESION = 12;         // después de 12 horas hay que volver a entrar");
    L.push("var INTENTOS_MAX = 5;          // 5 fallas seguidas = 15 minutos de espera");
    L.push("");
    L.push("/* Sin sesión sólo se puede ver el catálogo y pedir entrar. Nada más. */");
    L.push("var FN_PUBLICAS = " + JSON.stringify(FN_PUBLICAS) + ";");
    L.push("var FN_PRIVADAS = " + JSON.stringify(FN_PRIVADAS) + ";");
    L.push("");
    L.push("function _p() { return PropertiesService.getScriptProperties(); }");
    L.push("");
    L.push("/* ---- las sesiones que yo misma repartí ---- */");
    L.push("/* Guardo los tokens que devolvió TU iniciarSesion. No los cambio ni los");
    L.push("   reemplazo: sólo anoto cuáles salieron de un ingreso de verdad. */");
    L.push("function _sesiones() {");
    L.push("  try { return JSON.parse(_p().getProperty('SESIONES') || '{}'); }");
    L.push("  catch (e) { return {}; }");
    L.push("}");
    L.push("");
    L.push("function _guardarSesion(token, correo) {");
    L.push("  if (!token) return;");
    L.push("  var s = _sesiones(), ahora = Date.now(), vivas = {}, claves = Object.keys(s);");
    L.push("  for (var i = 0; i < claves.length; i++)");
    L.push("    if (s[claves[i]] && s[claves[i]].vence > ahora) vivas[claves[i]] = s[claves[i]];");
    L.push("  claves = Object.keys(vivas);");
    L.push("  while (claves.length >= 20) { delete vivas[claves.shift()]; }   // no dejo que crezca sin fin");
    L.push("  vivas[String(token)] = { correo: correo || '', vence: ahora + HORAS_SESION * 3600000 };");
    L.push("  _p().setProperty('SESIONES', JSON.stringify(vivas));");
    L.push("}");
    L.push("");
    L.push("function _quienEs(token) {");
    L.push("  if (!token) return null;");
    L.push("  var s = _sesiones()[String(token)];");
    L.push("  if (!s) return null;");
    L.push("  if (s.vence < Date.now()) return null;");
    L.push("  return s.correo || CORREO_ADMIN;");
    L.push("}");
    L.push("");
    L.push("function cerrarTodasLasSesiones() {   // correla si perdés el celular");
    L.push("  _p().deleteProperty('SESIONES');");
    L.push("  Logger.log('Listo: todas las sesiones quedaron cerradas.');");
    L.push("}");
    L.push("");
    L.push("/* ---- doble factor: el mismo cálculo que Google Authenticator (RFC 6238) ---- */");
    L.push("function _b32(s) {");
    L.push("  var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = '', out = [];");
    L.push("  s = String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');");
    L.push("  for (var i = 0; i < s.length; i++) {");
    L.push("    var v = A.indexOf(s.charAt(i));");
    L.push("    if (v < 0) continue;");
    L.push("    var b = v.toString(2); while (b.length < 5) b = '0' + b;");
    L.push("    bits += b;");
    L.push("  }");
    L.push("  for (var j = 0; j + 8 <= bits.length; j += 8) {");
    L.push("    var n = parseInt(bits.substring(j, j + 8), 2);");
    L.push("    out.push(n > 127 ? n - 256 : n);");
    L.push("  }");
    L.push("  return out;");
    L.push("}");
    L.push("");
    L.push("function _totp(clave, paso) {");
    L.push("  var msg = [], x = paso;");
    L.push("  for (var i = 7; i >= 0; i--) { var b = x % 256; msg[i] = b > 127 ? b - 256 : b; x = Math.floor(x / 256); }");
    L.push("  var mac = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, msg, _b32(clave));");
    L.push("  var off = mac[mac.length - 1] & 0x0f;");
    L.push("  var num = ((mac[off] & 0x7f) << 24) | ((mac[off + 1] & 0xff) << 16) |");
    L.push("            ((mac[off + 2] & 0xff) << 8) | (mac[off + 3] & 0xff);");
    L.push("  var s = String(num % 1000000); while (s.length < 6) s = '0' + s;");
    L.push("  return s;");
    L.push("}");
    L.push("");
    L.push("function _codigoOk(dado) {");
    L.push("  if (!CLAVE_2FA || CLAVE_2FA.indexOf('PEGA') === 0) return true;   // sin clave cargada, no pide doble factor");
    L.push("  dado = String(dado == null ? '' : dado).replace(/[^0-9]/g, '');");
    L.push("  if (dado.length !== 6) return false;");
    L.push("  var paso = Math.floor(Date.now() / 1000 / 30);");
    L.push("  for (var d = -1; d <= 1; d++) if (_totp(CLAVE_2FA, paso + d) === dado) return true;");
    L.push("  return false;   // también frena que te reusen un código viejo");
    L.push("}");
    L.push("");
    L.push("function probarDobleFactor(codigo) {   // para probarlo desde el editor");
    L.push("  Logger.log(_codigoOk(codigo) ? 'El código sirve.' : 'El código NO sirve.');");
    L.push("}");
    L.push("");
    L.push("/* ---- freno a los intentos a lo bruto ---- */");
    L.push("function _frenado() {");
    L.push("  var n = Number(_p().getProperty('FALLAS') || 0);");
    L.push("  var desde = Number(_p().getProperty('FALLAS_DESDE') || 0);");
    L.push("  if (Date.now() - desde > 900000) { _p().setProperty('FALLAS', '0'); return false; }");
    L.push("  return n >= INTENTOS_MAX;");
    L.push("}");
    L.push("function _falla() {");
    L.push("  var n = Number(_p().getProperty('FALLAS') || 0);");
    L.push("  if (n === 0) _p().setProperty('FALLAS_DESDE', String(Date.now()));");
    L.push("  _p().setProperty('FALLAS', String(n + 1));");
    L.push("}");
    L.push("");
    L.push("/* ---- registro: quién entró, qué tocó y cuándo ---- */");
    L.push("function _anotar(fn, quien, resultado) {");
    L.push("  try {");
    L.push("    var id = _p().getProperty('ID_REGISTRO'), ss;");
    L.push("    if (id) ss = SpreadsheetApp.openById(id);");
    L.push("    else {");
    L.push("      ss = SpreadsheetApp.create('Registro de accesos — Creaciones Ananda');");
    L.push("      _p().setProperty('ID_REGISTRO', ss.getId());");
    L.push("      ss.getSheets()[0].appendRow(['Fecha', 'Acción', 'Quién', 'Resultado']);");
    L.push("    }");
    L.push("    ss.getSheets()[0].appendRow([new Date(), fn, quien || '(sin sesión)', resultado]);");
    L.push("  } catch (e) {}   // si el registro falla, la app igual tiene que funcionar");
    L.push("}");
    L.push("");
    L.push("function verRegistro() {   // corré esto y mirá el log para abrir la planilla");
    L.push("  var id = _p().getProperty('ID_REGISTRO');");
    L.push("  Logger.log(id ? 'https://docs.google.com/spreadsheets/d/' + id : 'Todavía no hay registro.');");
    L.push("}");
    L.push("");
    L.push("/* ================= la puerta: todo entra por acá ================= */");
    L.push("function doPost(e) {");
    L.push("  var salida = function (o) {");
    L.push("    return ContentService.createTextOutput(JSON.stringify(o))");
    L.push("      .setMimeType(ContentService.MimeType.JSON);");
    L.push("  };");
    L.push("  var pedido;");
    L.push("  try { pedido = JSON.parse(e.postData.contents); }");
    L.push("  catch (err) { return salida({ ok: false, error: 'pedido ilegible' }); }");
    L.push("  var fn = String(pedido.fn || '');");
    L.push("  var args = pedido.args || [];");
    L.push("");
    L.push("  /* 1. sólo las funciones de la lista. Cualquier otra ni se mira. */");
    L.push("  if (FN_PUBLICAS.indexOf(fn) < 0 && FN_PRIVADAS.indexOf(fn) < 0) {");
    L.push("    _anotar(fn, '', 'RECHAZADO: función fuera de la lista');");
    L.push("    return salida({ ok: false, error: 'no permitido' });");
    L.push("  }");
    L.push("");
    L.push("  /* 2. el ingreso: usuario, clave y los 6 dígitos del celular */");
    L.push("  if (fn === 'iniciarSesion') {");
    L.push("    if (_frenado()) {");
    L.push("      _anotar(fn, args[0], 'RECHAZADO: demasiados intentos');");
    L.push("      return salida({ ok: false, error: 'Demasiados intentos. Esperá 15 minutos.' });");
    L.push("    }");
    L.push("    if (!_codigoOk(args[2])) {");
    L.push("      _falla();");
    L.push("      _anotar(fn, args[0], 'RECHAZADO: código de 6 dígitos');");
    L.push("      return salida({ ok: false, error: 'Falta el código de 6 dígitos o ya venció.' });");
    L.push("    }");
    L.push("    var r;");
    L.push("    try { r = iniciarSesion(args[0], args[1]); }");
    L.push("    catch (err2) {");
    L.push("      _falla(); _anotar(fn, args[0], 'error: ' + String(err2));");
    L.push("      return salida({ ok: false, error: String(err2) });");
    L.push("    }");
    L.push("    if (!r || r.ok === false || !r.token) {");
    L.push("      _falla(); _anotar(fn, args[0], 'RECHAZADO: usuario o contraseña');");
    L.push("      return salida(r || { ok: false, error: 'No se pudo ingresar.' });");
    L.push("    }");
    L.push("    _p().setProperty('FALLAS', '0');");
    L.push("    _guardarSesion(r.token, r.email || args[0]);   // anoto el token que vos generaste");
    L.push("    _anotar(fn, r.email || args[0], 'entró bien');");
    L.push("    return salida(r);");
    L.push("  }");
    L.push("");
    L.push("  /* 3. todo lo privado pide una sesión que yo haya repartido */");
    L.push("  if (FN_PRIVADAS.indexOf(fn) >= 0) {");
    L.push("    var quien = _quienEs(args[0]);");
    L.push("    if (!quien) {");
    L.push("      _anotar(fn, '', 'RECHAZADO: sin sesión válida');");
    L.push("      return salida({ ok: false, error: 'Sesión vencida. Volvé a entrar.' });");
    L.push("    }");
    L.push("    try {");
    L.push("      var res = this[fn].apply(null, args);   // tus args tal cual, sin tocar");
    L.push("      _anotar(fn, quien, 'ok');");
    L.push("      return salida(res);");
    L.push("    } catch (err3) {");
    L.push("      _anotar(fn, quien, 'error: ' + String(err3));");
    L.push("      return salida({ ok: false, error: String(err3) });");
    L.push("    }");
    L.push("  }");
    L.push("");
    L.push("  /* 4. lo público: el catálogo que ven tus clientes */");
    L.push("  try { return salida(this[fn].apply(null, args)); }");
    L.push("  catch (err4) { return salida({ ok: false, error: String(err4) }); }");
    L.push("}");
    return L.join("\n");
  }

  window.anandaCopiarCodeGs = async function () {
    const t = codeGsSeguro();
    try { await navigator.clipboard.writeText(t); aviso("Code.gs copiado. Pegalo en Apps Script.", "📋"); }
    catch (e) {
      const ta = el("segCodeGs");
      if (ta) { ta.focus(); ta.select(); aviso("Seleccionado: copialo con el teclado.", "📋"); }
    }
  };

  /* ---------- la pantalla ---------- */

  function crearPestanaSeguridad() {
    if (el("tab-seg")) return;
    const ancla = el("tab-yoga") || el("tab-inicio") || el("tab-calc");
    if (ancla) ancla.insertAdjacentHTML("afterend", `
      <button onclick="setAdminTab('seg')" id="tab-seg"
        class="admin-tab px-3.5 py-2 rounded-lg flex items-center gap-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800/60">
        <i data-lucide="shield" class="w-3.5 h-3.5"></i> Seguridad
      </button>`);
    const ref = el("panel-calc") || el("panel-yoga");
    if (ref) ref.insertAdjacentHTML("beforebegin", `<div id="panel-seg" class="admin-panel hidden space-y-4"></div>`);
    try { safeIcons(); } catch (e) {}
  }

  function pintarSeguridad() {
    const caja = el("panel-seg");
    if (!caja) return;
    const clave = state.settings.totpBorrador || "";
    const correo = state.settings.adminEmail || "creacionesananda.uy@gmail.com";
    /* el QR tiene cupo limitado, así que pruebo del nombre más lindo al más corto */
    let uri = "", qr = "";
    if (clave) {
      const etiquetas = ["Ananda%203D", "Ananda3D", "A3D"];
      for (const et of etiquetas) {
        const u = "otpauth://totp/" + et + "?secret=" + clave + "&issuer=" + et;
        let m = null;
        try { m = qrSVG(u, 180); } catch (e) { m = null; }
        if (m) { uri = u; qr = m; break; }
        if (!uri) uri = u;
      }
    }
    caja.innerHTML = `
      <div class="card-dark rounded-2xl p-3.5 space-y-2">
        <h2 class="text-sm font-bold text-white">1. ¿Está abierto tu backend?</h2>
        <p class="text-[11px] text-zinc-400">Le pido tus datos del taller con un token inventado, como haría un desconocido que vea la dirección en el código. Pruebo sólo la lectura: nunca una escritura contra tus datos.</p>
        <button onclick="anandaProbarCandado()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Probar la seguridad ahora</button>
        <div id="segResultado" class="space-y-2 text-xs"></div>
      </div>

      <div class="card-dark rounded-2xl p-3.5 space-y-2">
        <h2 class="text-sm font-bold text-white">2. Doble factor con Google Authenticator</h2>
        <p class="text-[11px] text-zinc-400">Generá la clave, escaneá el QR con la app Google Authenticator en tu celular y escribí el código de 6 dígitos para comprobar que quedó bien.</p>
        <button onclick="anandaTotpNuevo()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">${clave ? "Generar una clave nueva" : "Generar la clave"}</button>
        ${clave ? `
        <div class="flex flex-col sm:flex-row gap-3 items-start pt-1">
          <div class="bg-white rounded-xl p-2 shrink-0">${qr || `<p class="text-[11px] text-zinc-600 p-4">No se pudo dibujar el QR. Cargá la clave a mano.</p>`}</div>
          <div class="min-w-0 flex-1 space-y-2">
            <p class="text-[11px] text-zinc-400">Si no podés escanear, cargala a mano en la app:</p>
            <p class="font-mono text-[11px] text-emerald-300 break-all bg-zinc-900 rounded-lg px-2 py-1.5 border border-zinc-800">${esc(clave)}</p>
            <div class="flex gap-2 items-center">
              <input id="segCodigo" type="text" inputmode="numeric" maxlength="6" placeholder="000000"
                class="w-24 bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2 text-center text-zinc-100 tracking-widest">
              <button onclick="anandaTotpProbar()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold">Comprobar</button>
            </div>
            <p id="segProbado" class="text-[11px] text-zinc-500">${state.settings.totpVerificado ? "Comprobado el " + esc(state.settings.totpVerificado) + "." : ""}</p>
          </div>
        </div>
        <p class="text-[11px] text-amber-400">Guardá la clave en un papel. Si perdés el celular y no la tenés, no vas a poder entrar.</p>` : ""}
      </div>

      <div class="card-dark rounded-2xl p-3.5 space-y-2">
        <h2 class="text-sm font-bold text-white">3. El Code.gs con el candado</h2>
        <p class="text-[11px] text-zinc-400">Esto es lo que de verdad protege los datos, porque corre en Google y nadie lo puede saltear. Deja pasar sin sesión sólo el catálogo público y el ingreso; todo lo demás pide una sesión firmada. Suma el doble factor, el freno a los intentos a lo bruto y el registro de accesos.</p>
        <p class="text-[11px] text-zinc-500">Copialo, abrí tu Apps Script, pegalo al principio de Code.gs reemplazando el doPost que ya tenés, y publicá una versión nueva: Implementar → Administrar implementaciones → editar → Nueva versión.</p>
        <div class="flex flex-wrap gap-2">
          <button onclick="anandaCopiarCodeGs()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Copiar el Code.gs</button>
          <button onclick="anandaVerCodeGs()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold">Verlo</button>
        </div>
        <textarea id="segCodeGs" rows="8" readonly class="w-full hidden bg-zinc-950 border border-zinc-800 rounded-xl px-2 py-2 text-[10px] font-mono text-zinc-300"></textarea>
      </div>

      <div class="card-dark rounded-2xl p-3.5 space-y-2">
        <h2 class="text-sm font-bold text-white">4. La dirección del backend</h2>
        <p class="text-[11px] text-zinc-400">Está en el código, que es público, y no hay forma de esconderla de verdad: el navegador de cada cliente tiene que conocerla para pedir el catálogo. Taparla sería maquillaje. Lo que la vuelve inofensiva es el candado de arriba: saber la dirección de una puerta cerrada no sirve de nada.</p>
        <p class="text-[11px] text-zinc-400">Si algún día sospechás de un abuso, podés cambiarla: en Apps Script, Implementar → Nueva implementación. Te da una dirección nueva y la vieja deja de servir. Avisame y actualizo la app.</p>
      </div>

      <div class="card-dark rounded-2xl p-3.5 space-y-2">
        <h2 class="text-sm font-bold text-white">5. Tu cuenta de GitHub</h2>
        <p class="text-[11px] text-zinc-400">Que el repositorio sea público deja leer el código, no cambiarlo: para escribir hace falta tu usuario y tu contraseña. Lo que protege eso de verdad es el doble factor en GitHub: Settings → Password and authentication → Two-factor authentication, con la misma app Google Authenticator.</p>
        <p class="text-[11px] text-zinc-400">Eso lo tenés que hacer vos: yo nunca escribo tus contraseñas.</p>
      </div>`;
    try { safeIcons(); } catch (e) {}
  }

  window.anandaVerCodeGs = function () {
    const ta = el("segCodeGs");
    if (!ta) return;
    ta.value = codeGsSeguro();
    ta.classList.toggle("hidden");
  };

  const tabSeg = window.setAdminTab;
  if (typeof tabSeg === "function") {
    window.setAdminTab = function (id) {
      if (id === "seg") crearPestanaSeguridad();
      tabSeg.apply(this, arguments);
      if (id === "seg") { try { pintarSeguridad(); } catch (e) { console.warn("seg:", e); } }
    };
  }

  window.anandaSeguridad = function () {
    crearPestanaSeguridad();
    try { window.anandaIrA("seg"); } catch (e) { try { setAdminTab("seg"); } catch (e2) {} }
  };

  /* ---------- el campo de los 6 dígitos en el ingreso ---------- */

  function campoCodigo() {
    if (el("login2FA")) return;
    const pass = el("loginPass");
    const cont = pass && pass.parentElement;
    if (!cont) return;
    cont.insertAdjacentHTML("afterend", `
      <div id="login2FAcaja">
        <label class="block text-xs font-semibold text-zinc-300 mb-1">Código de 6 dígitos <span class="text-zinc-500 font-normal">(si tenés doble factor)</span></label>
        <input id="login2FA" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000"
          class="input-dark w-full px-3 py-2 rounded-xl text-sm text-center tracking-widest">
      </div>`);
  }

  /* el código viaja como tercer dato del ingreso; tu iniciarSesion lo ignora si no lo usás */
  const gasSeg = window.gas;
  if (typeof gasSeg === "function") {
    window.gas = function (fn) {
      if (fn === "iniciarSesion") {
        const c = String(((el("login2FA") || {}).value) || "").replace(/\D/g, "");
        const args = Array.prototype.slice.call(arguments, 1);
        while (args.length < 2) args.push("");
        args[2] = c;
        return gasSeg.apply(this, ["iniciarSesion"].concat(args));
      }
      return gasSeg.apply(this, arguments);
    };
  }

  const authSeg = window.handleAuthButton;
  if (typeof authSeg === "function") {
    window.handleAuthButton = function () {
      const r = authSeg.apply(this, arguments);
      try { campoCodigo(); const c = el("login2FA"); if (c) c.value = ""; } catch (e) {}
      return r;
    };
  }


  /* ======================= el logo de verdad en la cabecera ======================= */

  function logoCabecera() {
    const viejo = document.querySelector("svg #gGrad");
    const svg = viejo ? viejo.closest("svg") : null;
    if (!svg) return;
    const aro = svg.parentElement;
    svg.outerHTML = `<img id="anandaLogo" src="logo.png?v=2" alt="Creaciones Ananda"
      class="w-full h-full rounded-full object-cover bg-black">`;
    /* el logo ya trae su propio aro de laureles, así que el borde de afuera sobra */
    if (aro) {
      aro.classList.remove("ananda-gradient", "p-0.5");
      aro.classList.add("ring-1", "ring-purple-800/50");
    }
  }


  /* ======================= semáforo del doble factor ======================= */

  /* El código de 6 dígitos lo verifica el Code.gs, no la app. Así que la única
     forma honesta de saber si está activo es preguntárselo al backend. */

  async function estadoDobleFactor() {
    const url = apiUrl();
    if (!url) return { estado: "sin-conexion", detalle: "No hay dirección de Apps Script configurada." };
    let r;
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        /* a propósito con un correo que no existe y sin código: no es un intento
           de entrar, es preguntarle al backend qué controla primero */
        body: JSON.stringify({ fn: "iniciarSesion", args: ["prueba-candado@ananda.local", "x", ""] })
      });
      r = JSON.parse(await resp.text());
    } catch (e) {
      return { estado: "sin-conexion", detalle: "No se pudo conectar con Apps Script." };
    }
    const err = String((r && r.error) || "");
    if (/6 d[ií]gitos/i.test(err)) return { estado: "activo", detalle: err };
    if (/Demasiados intentos/i.test(err)) return { estado: "activo", detalle: err };
    if (/no permitido/i.test(err)) return { estado: "parcial", detalle: err };
    return { estado: "inactivo", detalle: err || "El backend no pidió el código." };
  }

  window.anandaEstado2FA = async function () {
    const caja = el("seg2FAEstado");
    if (caja) caja.innerHTML = `<p class="text-zinc-400 text-xs">Preguntándole al backend…</p>`;
    const r = await estadoDobleFactor();
    if (!caja) return;
    const clave = state.settings.totpBorrador || "";
    if (r.estado === "activo") {
      caja.innerHTML = `
        <div class="rounded-xl border border-emerald-700/60 bg-emerald-950/25 p-3">
          <p class="font-bold text-emerald-300 text-sm">El doble factor está activo</p>
          <p class="text-[11px] text-zinc-300 mt-1">El backend pidió el código de 6 dígitos antes de mirar siquiera la contraseña. Sin el celular no entra nadie, ni vos.</p>
        </div>`;
      return;
    }
    if (r.estado === "sin-conexion") {
      caja.innerHTML = `
        <div class="rounded-xl border border-amber-700/60 bg-amber-950/25 p-3">
          <p class="font-bold text-amber-300 text-sm">No pude preguntarle al backend</p>
          <p class="text-[11px] text-zinc-300 mt-1">${esc(r.detalle)}</p>
        </div>`;
      return;
    }
    const faltaClave = !clave || /^PEGA/.test(clave);
    caja.innerHTML = `
      <div class="rounded-xl border border-red-700/70 bg-red-950/30 p-3 space-y-2">
        <p class="font-bold text-red-300 text-sm">El doble factor todavía NO está activo</p>
        <p class="text-[11px] text-zinc-300">Por eso entrás sin el código: no hay nada roto, falta instalarlo. El código lo verifica Google en tu Apps Script, no la app, porque si lo controlara la app cualquiera lo saltearía desde el navegador.</p>
        <p class="text-[11px] text-zinc-400 font-bold pt-1">Lo que falta hacer, en este orden:</p>
        <ol class="list-decimal ml-4 space-y-1 text-[11px] text-zinc-300">
          <li>${faltaClave ? `<span class="text-amber-300 font-bold">Generá la clave acá abajo y escaneá el QR</span> con Google Authenticator.` : `Ya generaste la clave y escaneaste el QR. ✔`}</li>
          <li>Tocá <strong>Copiar el Code.gs</strong> más abajo.</li>
          <li>Abrí tu proyecto de Apps Script, borrá el <code class="text-purple-300">doPost</code> que tenés y pegá lo copiado al final.</li>
          <li><strong class="text-amber-300">Implementar → Administrar implementaciones → el lápiz → Versión: Nueva versión → Implementar.</strong> Este paso es el que más se olvida: si no publicás una versión nueva, Google sigue sirviendo la vieja y nada cambia.</li>
          <li>Volvé acá y tocá Comprobar de nuevo.</li>
        </ol>
        ${r.detalle ? `<p class="text-[10px] text-zinc-500 pt-1">El backend contestó: “${esc(r.detalle)}”</p>` : ""}
      </div>`;
  };

  /* el semáforo arriba de todo en la pestaña */
  const pintarSegPrev = pintarSeguridad;
  pintarSeguridad = function () {
    pintarSegPrev.apply(this, arguments);
    const caja = el("panel-seg");
    if (!caja || el("seg2FAcaja")) return;
    caja.insertAdjacentHTML("afterbegin", `
      <div id="seg2FAcaja" class="card-dark rounded-2xl p-3.5 space-y-2">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <h2 class="text-sm font-bold text-white">¿Está pidiendo el código de 6 dígitos?</h2>
            <p class="text-[11px] text-zinc-400 mt-0.5">Le pregunto al backend con un usuario que no existe, para ver qué controla primero. No es un intento de entrar a tu cuenta.</p>
          </div>
          <button onclick="anandaEstado2FA()" class="shrink-0 px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Comprobar</button>
        </div>
        <div id="seg2FAEstado"></div>
      </div>`);
    try { window.anandaEstado2FA(); } catch (e) {}
    try { safeIcons(); } catch (e) {}
  };


  /* ======================= tamaño de la letra del taller ======================= */

  /* Las pantallas del taller usan letra chica para que entre mucha información.
     En el celular eso se lee mal. Esto la agranda y deja elegir cuánto.
     Se guarda sólo en este aparato: no viaja a Drive ni lo ven los clientes. */

  const LETRA_KEY = "ananda_letra";
  const ESCALAS = [
    { v: 1,    nombre: "Normal" },
    { v: 1.15, nombre: "Grande" },
    { v: 1.3,  nombre: "Muy grande" }
  ];

  function escalaLetra() {
    let v = 1.15;   // de fábrica arranca en Grande, que es lo cómodo en el celular
    try {
      const g = parseFloat(localStorage.getItem(LETRA_KEY));
      if (g >= 0.9 && g <= 1.6) v = g;
    } catch (e) {}
    return v;
  }

  function aplicarLetra(v) {
    const e2 = document.documentElement;
    if (!e2) return;
    e2.style.setProperty("--ananda-escala", String(v));
    try { localStorage.setItem(LETRA_KEY, String(v)); } catch (e) {}
  }

  function estiloLetra() {
    if (el("anandaEstiloLetra")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloLetra";
    s.textContent = `
      /* la escala multiplica la raíz, y como Tailwind mide en rem sube todo junto */
      html:root { font-size: calc(17.5px * var(--ananda-escala, 1)); }
      @media (min-width: 1280px) { html:root { font-size: calc(18.5px * var(--ananda-escala, 1)); } }
      @media (max-width: 640px)  { html:root { font-size: calc(19px * var(--ananda-escala, 1)); } }

      /* piso de legibilidad en las pantallas del taller, que son las de letra chica.
         La tienda del cliente no se toca: ahí la letra ya es grande. */
      @media (max-width: 900px) {
        /* un botón sin medida propia hereda la del texto que lo rodea, no la del sistema */
        #adminPanelView button, #anandaModalT button { font-size: inherit; }
        #adminPanelView .text-\\[10px\\], #anandaModalT .text-\\[10px\\] { font-size: 0.84rem !important; }
        #adminPanelView .text-\\[11px\\], #anandaModalT .text-\\[11px\\] { font-size: 0.88rem !important; }
        #adminPanelView .text-xs,        #anandaModalT .text-xs        { font-size: 0.92rem !important; }
        #adminPanelView .text-sm,        #anandaModalT .text-sm        { font-size: 1.05rem !important; }
        #adminPanelView, #anandaModalT { line-height: 1.5; }
        /* con letra más grande, las grillas de dos columnas aprietan */
        #adminPanelView .grid-cols-2 > * { min-width: 0; }
      }`;
    document.head.appendChild(s);
  }

  window.anandaLetra = function (v) {
    aplicarLetra(parseFloat(v) || 1);
    try { pintarLetra(); } catch (e) {}
    try { safeIcons(); } catch (e) {}
    const n2 = ESCALAS.find(x => Math.abs(x.v - escalaLetra()) < 0.01);
    aviso("Letra " + ((n2 && n2.nombre) || "ajustada").toLowerCase() + ".", "🔎");
  };

  function pintarLetra() {
    const caja = el("anandaCajaLetra");
    if (!caja) return;
    const act = escalaLetra();
    caja.innerHTML = ESCALAS.map(x => `
      <button onclick="anandaLetra(${x.v})"
        class="flex-1 py-2.5 rounded-xl text-xs font-bold ${Math.abs(x.v - act) < 0.01
          ? "ananda-gradient text-white" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"}"
        style="font-size:${(0.84 * x.v).toFixed(2)}rem">Aa ${esc(x.nombre)}</button>`).join("");
  }

  function tarjetaLetra() {
    const caja = el("panel-inicio");
    if (!caja || el("anandaCajaLetra")) return;
    caja.insertAdjacentHTML("afterbegin", `
      <div class="card-dark rounded-2xl p-3.5 space-y-2">
        <div>
          <h2 class="text-sm font-bold text-white">Tamaño de la letra</h2>
          <p class="text-[11px] text-zinc-400 mt-0.5">Para el taller, en este aparato. No les cambia nada a tus clientes.</p>
        </div>
        <div id="anandaCajaLetra" class="flex gap-2"></div>
      </div>`);
    pintarLetra();
  }

  const inicioLetra = pintarInicio;
  if (typeof inicioLetra === "function") {
    pintarInicio = function () {
      inicioLetra.apply(this, arguments);
      try { tarjetaLetra(); } catch (e) { console.warn("letra:", e); }
    };
  }

  const tabLetra = window.setAdminTab;
  if (typeof tabLetra === "function") {
    window.setAdminTab = function (id) {
      tabLetra.apply(this, arguments);
      if (id === "inicio") { try { tarjetaLetra(); } catch (e) {} }
    };
  }


  /* ======================= el pedido de WhatsApp, cargado solo ======================= */

  /* El mensaje lo arma esta misma app, así que el formato lo conocemos:
       Hola *Creaciones Ananda*! Soy *Juan*:
       • 2x Llavero Luna (Color: Rojo) = $600
       *Total: $600 UYU*
     También entiende el de cotización. */

  function leerMensajeWA(txt) {
    const t = String(txt || "").replace(/\r/g, "");
    const r = { cliente: "", lineas: [], total: 0, tipo: "", crudo: t };
    const mc = t.match(/Soy\s*\*?([^*\n:]+)\*?/i);
    if (mc) r.cliente = mc[1].trim().replace(/[:.]+$/, "");

    /* carrito: una línea por artículo */
    const re = /^[•\-*]\s*(\d+)\s*x\s*(.+?)\s*\(\s*Color\s*:\s*([^)]*)\)\s*=\s*\$\s*([\d.,]+)/gim;
    let m;
    while ((m = re.exec(t)) !== null) {
      r.lineas.push({
        qty: Math.max(1, parseInt(m[1], 10) || 1),
        nombre: m[2].trim().replace(/\*/g, ""),
        color: m[3].trim(),
        importe: n(String(m[4]).replace(/\./g, "").replace(",", "."))
      });
    }
    /* por las dudas, la misma línea sin color */
    if (!r.lineas.length) {
      const re2 = /^[•\-*]\s*(\d+)\s*x\s*(.+?)\s*=\s*\$\s*([\d.,]+)/gim;
      while ((m = re2.exec(t)) !== null) {
        r.lineas.push({
          qty: Math.max(1, parseInt(m[1], 10) || 1),
          nombre: m[2].trim().replace(/\*/g, ""), color: "",
          importe: n(String(m[3]).replace(/\./g, "").replace(",", "."))
        });
      }
    }
    if (r.lineas.length) r.tipo = "carrito";

    /* cotización */
    if (!r.lineas.length) {
      const mq = t.match(/cotizar\s*:?\s*\n?\s*\*?([^\n*]+)\*?/i);
      const mn = t.match(/Cantidad\s*:\s*(\d+)/i);
      if (mq) {
        r.tipo = "cotizacion";
        r.lineas.push({ qty: Math.max(1, parseInt((mn && mn[1]) || "1", 10)),
                        nombre: mq[1].trim().replace(/\*/g, ""), color: "", importe: 0 });
        const md = t.match(/Detalles\s*:\s*([\s\S]*?)(?:\n\s*\n|$)/i);
        if (md) r.nota = md[1].trim();
      }
    }

    const mt = t.match(/Total\s*:\s*\$\s*([\d.,]+)/i);
    if (mt) r.total = n(String(mt[1]).replace(/\./g, "").replace(",", "."));
    return r;
  }

  /* busca el artículo por nombre: igual, sin acentos, y por último parecido */
  function buscarArt(nombre) {
    const q = sinAc(String(nombre || "").trim());
    if (!q) return null;
    let a = state.articles.find(x => sinAc(x.name) === q);
    if (a) return a;
    a = state.articles.find(x => sinAc(x.name).replace(/\s+/g, "") === q.replace(/\s+/g, ""));
    if (a) return a;
    const cand = state.articles.filter(x => sinAc(x.name).includes(q) || q.includes(sinAc(x.name)));
    return cand.length === 1 ? cand[0] : null;
  }

  window.anandaPegarPedido = function () {
    abrirModal("Cargar el pedido que te llegó por WhatsApp", `
      <p class="text-[11px] text-zinc-400">Copiá el mensaje del cliente en WhatsApp (mantené apretado sobre el mensaje → Copiar) y pegalo acá. Entiende el pedido del carrito y también el de cotización.</p>
      <textarea id="waTexto" rows="7" placeholder="Hola *Creaciones Ananda*! Soy *Juan*:&#10;&#10;• 2x Llavero Luna (Color: Rojo) = $600&#10;&#10;*Total: $600 UYU*"
        class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100 leading-snug"></textarea>
      <div id="waPrevio" class="space-y-2"></div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaLeerPedido()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Leer el mensaje</button>`);
    const t = el("waTexto");
    if (t) t.focus();
  };

  window.anandaLeerPedido = function () {
    const caja = el("waPrevio");
    if (!caja) return;
    const r = leerMensajeWA((el("waTexto") || {}).value);
    window.__waLeido = null;
    if (!r.lineas.length) {
      caja.innerHTML = `<p class="text-amber-400 text-xs">No encontré artículos en ese texto. Fijate de pegar el mensaje entero, con las líneas que empiezan con el puntito.</p>`;
      return;
    }
    const filas = r.lineas.map((L, i) => {
      const art = buscarArt(L.nombre);
      L.artId = art ? art.id : "";
      const opciones = state.articles.map(a =>
        `<option value="${esc(a.id)}"${art && a.id === art.id ? " selected" : ""}>${esc(a.name)}</option>`).join("");
      const col = art ? coloresOfrecidos(art) : [];
      const colOk = !L.color || !col.length || col.some(c => sinAc(c.color) === sinAc(L.color));
      return `
        <div class="rounded-xl border ${art ? "border-zinc-800 bg-zinc-900/40" : "border-amber-700/60 bg-amber-950/20"} p-2.5 space-y-1.5">
          <div class="flex items-center gap-2">
            <span class="text-zinc-300 font-bold">${L.qty}x</span>
            <span class="flex-1 min-w-0 truncate text-zinc-100">${esc(L.nombre)}</span>
            ${L.importe ? `<span class="text-zinc-400">${esc(pesos(L.importe))}</span>` : ""}
          </div>
          ${L.color ? `<p class="text-[11px] ${colOk ? "text-zinc-500" : "text-amber-400"}">Color: ${esc(L.color)}${colOk ? "" : " — ese color no está entre los que ofrecés"}</p>` : ""}
          <select class="wa-art w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-2 text-zinc-100" data-i="${i}">
            <option value="">— elegí el artículo —</option>${opciones}
          </select>
          ${art ? "" : `<p class="text-[11px] text-amber-400">No reconocí este nombre. Elegilo de la lista.</p>`}
        </div>`;
    }).join("");
    const reconocidos = r.lineas.filter(L => L.artId).length;
    window.__waLeido = r;
    caja.innerHTML = `
      <div class="rounded-xl bg-zinc-900/60 border border-zinc-800 p-2.5">
        <p class="text-zinc-200"><strong>${esc(r.cliente || "Cliente")}</strong> — ${r.lineas.length} artículo(s)${r.total ? ` · ${esc(pesos(r.total))}` : ""}</p>
        <p class="text-[11px] text-zinc-500">${reconocidos} de ${r.lineas.length} reconocidos${r.tipo === "cotizacion" ? " · es un pedido de cotización" : ""}</p>
      </div>
      ${filas}
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Estado</label>
          <select id="waEstado" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-2 py-2.5 text-zinc-100">
            <option value="En Producción">En Producción</option>
            <option value="Vendido">Vendido / Cobrado</option>
          </select>
        </div>
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Entrega para</label>
          <input id="waFecha" type="date" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-2 py-2.5 text-zinc-100">
        </div>
      </div>
      <button onclick="anandaCrearPedidoWA()" class="w-full py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Cargar el pedido</button>`;
  };

  window.anandaCrearPedidoWA = function () {
    const r = window.__waLeido;
    if (!r) return;
    document.querySelectorAll(".wa-art").forEach(s => {
      const i = parseInt(s.getAttribute("data-i"), 10);
      if (r.lineas[i]) r.lineas[i].artId = s.value;
    });
    const lineas = r.lineas.filter(L => L.artId).map(L => ({
      artId: L.artId, qty: L.qty,
      unit: L.importe > 0 && L.qty > 0 ? Math.round(L.importe / L.qty) : 0
    }));
    if (!lineas.length) return aviso("Elegí al menos un artículo de la lista.", "⚠️");
    const estado = ((el("waEstado") || {}).value) || "En Producción";
    const notas = [];
    r.lineas.forEach(L => { if (L.color) notas.push(`${L.nombre}: ${L.color}`); });
    if (r.nota) notas.push(r.nota);
    const v = nuevaVenta({
      cliente: r.cliente || "Cliente",
      lineas, estado,
      nota: notas.join(" · ") || undefined
    });
    if (!v) return aviso("No se pudo cargar el pedido.", "⚠️");
    const fecha = ((el("waFecha") || {}).value) || "";
    if (fecha) {
      state.orders.filter(o => o.ventaId === v.ventaId).forEach(o => { o.dueDate = fecha; });
    }
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso(`Pedido de ${r.cliente || "Cliente"} cargado: ${lineas.length} artículo(s).`, "📩");
    try { window.anandaIrA("orders"); } catch (e) {}
  };


  /* ======================= qué deja más plata por hora de impresora ======================= */

  function rendimiento() {
    const out = [];
    state.articles.forEach(a => {
      if (a.priceMode === "quote") return;          // los a medida no tienen precio fijo
      const precio = n(a.retailPrice);
      if (precio <= 0) return;
      const costo = costoUnit(a);
      const h = porUnidad(a).h;
      const ganancia = precio - costo;
      out.push({
        art: a, precio, costo, ganancia,
        margen: precio > 0 ? (ganancia / precio) * 100 : 0,
        horas: h,
        porHora: h > 0 ? ganancia / h : null,
        stock: n(a.stock)
      });
    });
    out.sort((x, y) => {
      if (x.porHora == null && y.porHora == null) return y.ganancia - x.ganancia;
      if (x.porHora == null) return 1;
      if (y.porHora == null) return -1;
      return y.porHora - x.porHora;
    });
    return out;
  }

  function filaRinde(r, i, mejor) {
    const sinHoras = r.porHora == null;
    const prop = (!sinHoras && mejor > 0) ? Math.max(4, Math.round((r.porHora / mejor) * 100)) : 0;
    return `
      <div class="rounded-xl border ${i === 0 && !sinHoras ? "border-emerald-700/60 bg-emerald-950/20" : "border-zinc-800 bg-zinc-900/40"} p-2.5 space-y-1.5">
        <div class="flex items-start gap-2">
          <span class="text-zinc-500 font-bold w-5 shrink-0">${i + 1}</span>
          <div class="min-w-0 flex-1">
            <p class="font-bold text-zinc-100 leading-snug truncate">${esc(r.art.name)}</p>
            <p class="text-[11px] text-zinc-500">${esc(pesos(r.precio))} · cuesta ${esc(pesos(Math.round(r.costo)))} · ${sinHoras ? "sin horas cargadas" : horasTexto(r.horas)}</p>
          </div>
          <div class="text-right shrink-0">
            ${sinHoras
              ? `<p class="text-amber-400 font-bold">—</p><p class="text-[10px] text-zinc-500">falta la placa</p>`
              : `<p class="text-emerald-300 font-bold">${esc(pesos(Math.round(r.porHora)))}</p><p class="text-[10px] text-zinc-500">por hora</p>`}
          </div>
        </div>
        ${sinHoras ? "" : `<div class="h-1.5 rounded-full bg-zinc-800 overflow-hidden"><div class="h-full ananda-gradient" style="width:${prop}%"></div></div>`}
        <p class="text-[11px] text-zinc-500">Deja ${esc(pesos(Math.round(r.ganancia)))} por unidad (${Math.round(r.margen)}% del precio)${r.stock > 0 ? ` · ${r.stock} en stock` : ""}</p>
      </div>`;
  }

  window.anandaRinde = function () {
    const L = rendimiento();
    if (!L.length) return aviso("Todavía no hay artículos con precio cargado.", "📊");
    const conHoras = L.filter(x => x.porHora != null);
    const sinHoras = L.filter(x => x.porHora == null);
    const mejor = conHoras.length ? conHoras[0].porHora : 0;
    const tarifa = Math.round(costoHora());
    abrirModal("Qué deja más plata por hora de impresora", `
      <p class="text-[11px] text-zinc-400">Cuando la impresora queda libre, esto te dice qué conviene poner. El precio solo engaña: una pieza cara que tarda seis horas puede rendirte menos que una barata de cuarenta minutos.</p>
      ${conHoras.length ? `<p class="text-[11px] text-zinc-500">La hora de impresora te cuesta ${esc(pesos(tarifa))} entre luz y máquina. Lo de abajo ya es ganancia limpia por hora, después de descontar material, insumos y esa hora.</p>` : ""}
      <div class="space-y-2 max-h-96 overflow-y-auto pr-1">
        ${conHoras.map((r, i) => filaRinde(r, i, mejor)).join("")}
        ${sinHoras.length ? `<p class="text-[11px] text-amber-400 pt-1">${sinHoras.length} artículo(s) sin horas de impresión cargadas: no puedo calcularles el rinde hasta que les cargues la placa .3MF o las horas a mano.</p>` : ""}
        ${sinHoras.map((r, i) => filaRinde(r, conHoras.length + i, mejor)).join("")}
      </div>`,
      `<button onclick="anandaCopiarRinde()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Copiar la lista</button>
       <button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  function textoRinde() {
    const L = rendimiento().filter(x => x.porHora != null);
    const T = ["Qué deja más plata por hora de impresora", ""];
    L.forEach((r, i) => {
      T.push(`${i + 1}. ${r.art.name} — ${pesos(Math.round(r.porHora))}/hora · deja ${pesos(Math.round(r.ganancia))} en ${horasTexto(r.horas)}`);
    });
    return T.join("\n");
  }

  window.anandaCopiarRinde = async function () {
    const t = textoRinde();
    try { await navigator.clipboard.writeText(t); aviso("Lista copiada.", "📋"); }
    catch (e) { aviso("No se pudo copiar.", "⚠️"); }
  };


  /* ======================= registro de impresiones falladas ======================= */

  function fallas() {
    const f = state.settings.fallas;
    return Array.isArray(f) ? f : [];
  }

  function guardarFallas(L) {
    state.settings.fallas = L;
    persistState();
  }

  const MOTIVOS = ["No pegó a la cama", "Se despegó a mitad", "Warping",
                   "Se tapó el pico", "Se cortó el filamento", "Se quedó sin filamento",
                   "Corte de luz", "Soportes mal puestos", "Error de modelo", "Otro"];

  function costoFalla(f) {
    /* las fallas viejas guardaban el costo ya hecho y el nombre de la bobina */
    if (!f.filId && n(f.costo) > 0) return n(f.costo);
    const fil = state.filaments.find(x => x.id === f.filId);
    const porG = fil ? porGramo(fil) : 0;
    return n(f.gramos) * porG + n(f.horas) * costoHora();
  }

  function bobinaFalla(f) {
    if (f.filId) {
      const x = state.filaments.find(y => y.id === f.filId);
      if (x) return [x.brand, x.type, x.color].filter(Boolean).join(" · ");
    }
    return String(f.bobina || "");
  }

  function resumenFallas(desde) {
    const L = fallas().filter(f => !desde || String(f.fecha || "") >= desde);
    const porArt = {}, porMotivo = {}, porFil = {};
    let g = 0, h = 0, plata = 0;
    L.forEach(f => {
      g += n(f.gramos); h += n(f.horas); plata += costoFalla(f);
      const k = f.nombre || "(sin artículo)";
      porArt[k] = (porArt[k] || 0) + n(f.gramos);
      const m = String(f.motivo || "").trim() || "Otro";
      porMotivo[m] = (porMotivo[m] || 0) + 1;
      const b = bobinaFalla(f);
      if (b) porFil[b] = (porFil[b] || 0) + n(f.gramos);
    });
    const orden = o => Object.keys(o).map(k => [k, o[k]]).sort((a, b) => b[1] - a[1]);
    return { cantidad: L.length, gramos: Math.round(g * 10) / 10, horas: Math.round(h * 100) / 100,
             plata: Math.round(plata), arts: orden(porArt), motivos: orden(porMotivo), fils: orden(porFil) };
  }

  window.anandaFalla = function () {
    const arts = state.articles.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("");
    const fils = state.filaments.map(f =>
      `<option value="${esc(f.id)}">${esc([f.brand, f.type, f.color].filter(Boolean).join(" · "))} — quedan ${Math.round(n(f.remainingGrams))}g</option>`).join("");
    abrirModal("Anotar una impresión fallada", `
      <p class="text-[11px] text-zinc-400">Anotando lo que se pierde, el costo deja de ser una estimación. A los dos meses vas a saber qué pieza y qué bobina te hacen perder más.</p>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">¿Qué estabas imprimiendo?</label>
        <select id="faArt" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
          <option value="">— otra cosa / una prueba —</option>${arts}
        </select>
      </div>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Bobina que se gastó</label>
        <select id="faFil" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
          <option value="">— no sé cuál —</option>${fils}
        </select>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Gramos perdidos</label>
          <input id="faGramos" type="number" min="0" step="0.1" placeholder="25"
            class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
        </div>
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Horas tiradas</label>
          <input id="faHoras" type="number" min="0" step="0.25" placeholder="1.5"
            class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
        </div>
      </div>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Qué pasó</label>
        <select id="faMotivo" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
          ${MOTIVOS.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join("")}
        </select>
      </div>
      <label class="flex items-center gap-2 rounded-xl bg-zinc-900/60 border border-zinc-800 px-3 py-2.5 cursor-pointer">
        <input type="checkbox" id="faDescontar" checked class="w-4 h-4 accent-purple-500">
        <span class="text-zinc-200">Descontar esos gramos de la bobina</span>
      </label>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaGuardarFalla()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Anotar</button>`);
  };

  window.anandaGuardarFalla = function () {
    const g = n((el("faGramos") || {}).value);
    if (!(g > 0)) return aviso("Poné cuántos gramos se perdieron.", "⚠️");
    const artId = ((el("faArt") || {}).value) || "";
    const art = state.articles.find(a => a.id === artId);
    const filId = ((el("faFil") || {}).value) || "";
    const f = {
      id: uid("FAL"), fecha: localDateStr(), artId, nombre: art ? art.name : "",
      filId, gramos: Math.round(g * 10) / 10,
      horas: Math.round(n((el("faHoras") || {}).value) * 100) / 100,
      motivo: ((el("faMotivo") || {}).value) || "Otro"
    };
    const fil = state.filaments.find(x => x.id === filId);
    if (fil) f.bobina = [fil.brand, fil.type, fil.color].filter(Boolean).join(" ");
    f.costo = Math.round(costoFalla(f) * 100) / 100;
    const L = fallas().slice();
    L.unshift(f);
    if (L.length > 300) L.length = 300;
    guardarFallas(L);
    const desc = (el("faDescontar") || {}).checked;
    if (desc && fil) {
      fil.remainingGrams = Math.max(0, Math.round((n(fil.remainingGrams) - f.gramos) * 10) / 10);
      persistState();
    }
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso(`Falla anotada: ${f.gramos} g${fil && desc ? " y descontados de la bobina" : ""}.`, "📉");
  };

  window.anandaVerFallas = function () {
    const R = resumenFallas();
    const L = fallas();
    if (!L.length) {
      return abrirModal("Impresiones falladas", `
        <p class="text-zinc-400">Todavía no anotaste ninguna. Cada vez que se te arruine una impresión, anotala: en dos meses vas a tener el costo real en vez de una estimación.</p>`,
        `<button onclick="anandaFalla()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Anotar una</button>
         <button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
    }
    const mes = localDateStr().slice(0, 8) + "01";
    const M = resumenFallas(mes);
    const nomFil = k => k || "sin bobina";
    const ultimas = L.slice(0, 8).map(f => `
      <div class="rounded-xl border border-zinc-800 bg-zinc-900/40 p-2.5">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="text-zinc-100 font-bold truncate">${esc(f.nombre || "Una prueba")}</p>
            <p class="text-[11px] text-zinc-500">${esc(f.fecha)} · ${esc(f.motivo || "")}${bobinaFalla(f) ? " · " + esc(bobinaFalla(f)) : ""}</p>
          </div>
          <div class="text-right shrink-0">
            <p class="text-rose-300 font-bold">${f.gramos} g</p>
            <p class="text-[10px] text-zinc-500">${esc(pesos(Math.round(costoFalla(f))))}</p>
          </div>
        </div>
        <button onclick="anandaBorrarFalla('${esc(f.id || ("i" + L.indexOf(f)))}')" class="mt-1 text-[11px] text-zinc-500 hover:text-red-300">Borrar</button>
      </div>`).join("");
    abrirModal("Impresiones falladas", `
      <div class="grid grid-cols-2 gap-2">
        <div class="rounded-xl bg-zinc-900/60 border border-zinc-800 p-2.5">
          <p class="text-[11px] text-zinc-500">Este mes</p>
          <p class="text-zinc-100 font-bold">${M.cantidad} falla(s) · ${M.gramos} g</p>
          <p class="text-rose-300 font-bold">${esc(pesos(M.plata))}</p>
        </div>
        <div class="rounded-xl bg-zinc-900/60 border border-zinc-800 p-2.5">
          <p class="text-[11px] text-zinc-500">Desde que anotás</p>
          <p class="text-zinc-100 font-bold">${R.cantidad} falla(s) · ${R.gramos} g</p>
          <p class="text-rose-300 font-bold">${esc(pesos(R.plata))}</p>
        </div>
      </div>
      ${R.arts.length ? `<div><p class="text-[11px] text-zinc-400 font-bold mb-1">Lo que más se arruina</p>
        ${R.arts.slice(0, 4).map(([k, v]) => `<p class="text-[11px] text-zinc-300">${esc(k)} — <strong>${Math.round(v * 10) / 10} g</strong></p>`).join("")}</div>` : ""}
      ${R.motivos.length ? `<div><p class="text-[11px] text-zinc-400 font-bold mb-1">Por qué</p>
        ${R.motivos.slice(0, 4).map(([k, v]) => `<p class="text-[11px] text-zinc-300">${esc(k)} — <strong>${v} vez(ces)</strong></p>`).join("")}</div>` : ""}
      ${R.fils.length ? `<div><p class="text-[11px] text-zinc-400 font-bold mb-1">Con qué bobina</p>
        ${R.fils.slice(0, 3).map(([k, v]) => `<p class="text-[11px] text-zinc-300">${esc(nomFil(k))} — <strong>${Math.round(v * 10) / 10} g</strong></p>`).join("")}</div>` : ""}
      <div><p class="text-[11px] text-zinc-400 font-bold mb-1">Las últimas</p><div class="space-y-2 max-h-56 overflow-y-auto pr-1">${ultimas}</div></div>`,
      `<button onclick="anandaFalla()" class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Anotar otra</button>
       <button onclick="anandaCerrarModalT()" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  window.anandaBorrarFalla = function (id) {
    const L = fallas();
    guardarFallas(L.filter((f, i) => (f.id || "i" + i) !== id));
    aviso("Falla borrada.", "🗑️");
    window.anandaVerFallas();
  };

  /* ---------- los botones nuevos en Inicio ---------- */

  function botonesExtra() {
    const caja = el("panel-inicio");
    if (!caja || el("anandaBtnRinde")) return;
    const b = [...caja.querySelectorAll("button")].find(x => /Prácticas de yoga/.test(x.textContent || ""))
          || [...caja.querySelectorAll("button")].find(x => /Compartir el catálogo/.test(x.textContent || ""));
    if (!b) return;
    b.insertAdjacentHTML("afterend", `
      <button id="anandaBtnRinde" onclick="anandaRinde()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Qué deja más plata</button>
      <button id="anandaBtnWA" onclick="anandaPegarPedido()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Pegar pedido de WhatsApp</button>
      <button id="anandaBtnFallas" onclick="anandaVerFallas()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Impresiones falladas</button>`);
  }

  const inicioExtra = pintarInicio;
  if (typeof inicioExtra === "function") {
    pintarInicio = function () {
      inicioExtra.apply(this, arguments);
      try { botonesExtra(); } catch (e) { console.warn("extra:", e); }
    };
  }

  const tabExtra = window.setAdminTab;
  if (typeof tabExtra === "function") {
    window.setAdminTab = function (id) {
      tabExtra.apply(this, arguments);
      if (id === "inicio") { try { botonesExtra(); } catch (e) {} }
    };
  }


  /* ======================= la imagen para postear en Instagram ======================= */

  /* Instagram no deja publicar desde una página web: no existe forma de hacerlo
     sin su app. Lo que sí puedo es dejarte la imagen cuadrada lista y el texto
     copiado, para que la subas vos en dos toques. */

  function envolver(ctx, txt, ancho) {
    const palabras = String(txt || "").split(/\s+/).filter(Boolean);
    const lineas = [];
    let linea = "";
    palabras.forEach(p => {
      const probar = linea ? linea + " " + p : p;
      if (ctx.measureText(probar).width > ancho && linea) { lineas.push(linea); linea = p; }
      else linea = probar;
    });
    if (linea) lineas.push(linea);
    return lineas;
  }

  function cargarLogo() {
    return new Promise(resolve => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => resolve(null);
      i.src = "logo.png?v=2";
    });
  }

  async function dibujarPosteo(tipo) {
    const L = 1080;
    const c = document.createElement("canvas");
    c.width = L; c.height = L;
    const x = c.getContext("2d");
    const fuente = '"Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';

    /* fondo oscuro con un resplandor, como la app */
    x.fillStyle = "#09090b";
    x.fillRect(0, 0, L, L);
    const g = x.createRadialGradient(L * 0.5, L * 0.3, 40, L * 0.5, L * 0.5, L * 0.82);
    g.addColorStop(0, tipo === "practica" ? "rgba(16,120,90,0.30)" : "rgba(88,28,135,0.38)");
    g.addColorStop(1, "rgba(9,9,11,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, L, L);

    /* el logo recortado en círculo, que si no se le ve el cuadrado negro */
    const logo = await cargarLogo();
    if (logo) {
      const d = 180, cx = L / 2, cy = 152;
      x.save();
      x.beginPath();
      x.arc(cx, cy, d / 2, 0, Math.PI * 2);
      x.closePath();
      x.clip();
      x.drawImage(logo, cx - d / 2, cy - d / 2, d, d);
      x.restore();
      x.beginPath();
      x.arc(cx, cy, d / 2, 0, Math.PI * 2);
      x.strokeStyle = tipo === "practica" ? "rgba(93,202,165,0.35)" : "rgba(175,169,236,0.35)";
      x.lineWidth = 3;
      x.stroke();
    }

    /* armo los renglones primero, los mido, y recién después los dibujo
       centrados entre el logo y el pie: así no queda hueco abajo */
    const bloque = [];
    if (tipo === "practica") {
      const p = practicaDelDia();
      if (!p) return null;
      bloque.push({ t: "UN PRESENTE PARA VOS", f: "600 30px " + fuente, col: "#5DCAA5", alto: 70, al: "center" });
      x.font = "700 56px " + fuente;
      envolver(x, p.titulo, L - 160).forEach(l =>
        bloque.push({ t: l, f: "700 56px " + fuente, col: "#fafafa", alto: 68, al: "center" }));
      const meta = [p.tipo, minutosTexto(p.min)].filter(Boolean).join("  ·  ");
      if (meta) bloque.push({ t: meta, f: "400 30px " + fuente, col: "#9FE1CB", alto: 72, al: "center" });
      x.font = "400 34px " + fuente;
      p.pasos.slice(0, 4).forEach((s2, i) => {
        const partes = envolver(x, s2, L - 240);
        partes.forEach((l, k) => bloque.push({
          t: l, f: "400 34px " + fuente, col: "#d4d4d8", alto: 46, al: "left", x: 165,
          num: k === 0 ? String(i + 1) + "." : "", numCol: "#5DCAA5"
        }));
        bloque[bloque.length - 1].alto += 16;
      });
    } else {
      const f = fraseDelDia();
      if (!f) return null;
      bloque.push({ t: "“", f: "700 120px Georgia, serif", col: "#AFA9EC", alto: 96, al: "center" });
      x.font = "400 52px Georgia, serif";
      envolver(x, f.texto, L - 180).forEach(l =>
        bloque.push({ t: l, f: "400 52px Georgia, serif", col: "#fafafa", alto: 72, al: "center" }));
      if (f.autor) bloque.push({ t: f.autor, f: "600 34px " + fuente, col: "#CECBF6", alto: 48, al: "center", previo: 36 });
      if (f.obra) bloque.push({ t: f.obra, f: "400 27px " + fuente, col: "#8b7fd4", alto: 40, al: "center" });
    }

    const arriba = 285, abajo = 975;
    const alto = bloque.reduce((a, b2) => a + b2.alto + (b2.previo || 0), 0);
    let y = arriba + Math.max(0, (abajo - arriba - alto) / 2);
    bloque.forEach(b2 => {
      y += (b2.previo || 0);
      x.font = b2.f;
      x.textAlign = b2.al;
      if (b2.num) {
        x.fillStyle = b2.numCol;
        const guardaAl = x.textAlign;
        x.textAlign = "left";
        x.fillText(b2.num, 110, y);
        x.textAlign = guardaAl;
      }
      x.fillStyle = b2.col;
      x.fillText(b2.t, b2.al === "left" ? (b2.x || 110) : L / 2, y);
      y += b2.alto;
    });

    x.textAlign = "center";
    x.fillStyle = "#71717a";
    x.font = "400 28px " + fuente;
    x.fillText("instagram.com/" + IG_USER, L / 2, L - 62);
    return c;
  }

  function textoPosteo(tipo) {
    if (tipo === "practica") {
      const p = practicaDelDia();
      if (!p) return "";
      const T = ["🧘 Práctica del día · " + p.titulo];
      if (p.min) T.push(minutosTexto(p.min) + (p.tipo ? " · " + p.tipo : ""));
      T.push("");
      p.pasos.forEach((s, i) => T.push((i + 1) + ". " + s));
      T.push("", "Un presente de " + MARCA + " 🪷", "", "#yoga #mindfulness #reiki #respiración #montevideo #uruguay #impresion3d");
      return T.join("\n");
    }
    const f = fraseDelDia();
    if (!f) return "";
    const firma = [f.autor, f.obra].filter(Boolean).join(", ");
    return "“" + f.texto + "”" + (firma ? "\n— " + firma : "") +
      "\n\n" + MARCA + " 🪷\n\n#estoicismo #filosofía #gratitud #mindfulness #montevideo #uruguay #impresion3d";
  }

  window.anandaPosteo = async function (tipo) {
    const c = await dibujarPosteo(tipo);
    if (!c) return aviso("No hay nada cargado para postear.", "⚠️");
    const prev = el("segPosteo") || el("anandaPosteoCaja");
    const url = c.toDataURL("image/png");
    const txt = textoPosteo(tipo);
    window.__posteoURL = url;
    window.__posteoTxt = txt;
    abrirModal(tipo === "practica" ? "Posteo de la práctica del día" : "Posteo de la frase del día", `
      <img src="${url}" alt="Vista previa" class="w-full rounded-2xl border border-zinc-800">
      <p class="text-[11px] text-zinc-400">Instagram no deja publicar desde una página web, así que te dejo la imagen lista y el texto copiado: la bajás y la subís vos.</p>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Texto para el pie</label>
        <textarea id="posteoTxt" rows="6" readonly class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-300 leading-snug">${esc(txt)}</textarea>
      </div>`,
      `<button onclick="anandaBajarPosteo()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Bajar la imagen</button>
       <button onclick="anandaCopiarPosteo()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Copiar el texto</button>
       <button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  window.anandaBajarPosteo = function () {
    if (!window.__posteoURL) return;
    const a = document.createElement("a");
    a.href = window.__posteoURL;
    a.download = "ananda-" + localDateStr() + ".png";
    document.body.appendChild(a); a.click(); a.remove();
    aviso("Imagen bajada. Subila a Instagram desde la galería.", "📸");
  };

  window.anandaCopiarPosteo = async function () {
    try { await navigator.clipboard.writeText(window.__posteoTxt || ""); aviso("Texto copiado.", "📋"); }
    catch (e) {
      const t = el("posteoTxt");
      if (t) { t.focus(); t.select(); aviso("Seleccionado: copialo con el teclado.", "📋"); }
    }
  };

  /* los botones en la pestaña Yoga */
  const yogaPosteo = pintarYoga;
  pintarYoga = function () {
    yogaPosteo.apply(this, arguments);
    try {
      const caja = el("panel-yoga");
      if (!caja || el("anandaBtnPosteo")) return;
      caja.insertAdjacentHTML("beforeend", `
        <div id="anandaBtnPosteo" class="card-dark rounded-2xl p-3.5 space-y-2">
          <h2 class="text-sm font-bold text-white">Postear en Instagram</h2>
          <p class="text-[11px] text-zinc-400">Te armo la imagen cuadrada con tu logo y el texto del pie. La subís vos: Instagram no permite publicar desde una web.</p>
          <div class="grid grid-cols-2 gap-2">
            <button onclick="anandaPosteo('frase')" class="py-2.5 rounded-xl bg-purple-900/40 border border-purple-700/60 text-purple-200 text-xs font-bold hover:bg-purple-900/70">La frase de hoy</button>
            <button onclick="anandaPosteo('practica')" class="py-2.5 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-xs font-bold hover:bg-emerald-900/70">La práctica de hoy</button>
          </div>
        </div>`);
    } catch (e) { console.warn("posteo:", e); }
  };


  /* ======================= la cuenta de yoga, vinculada ======================= */

  const IG_YOGA = "yoga_ananda.uy";
  const IG_YOGA_URL = "https://instagram.com/" + IG_YOGA;

  /* el segundo botón en la cabecera, al lado del de la tienda */
  function botonYoga() {
    if (el("anandaIGYoga")) return;
    const ref = el("anandaIG");
    if (!ref) return;
    ref.insertAdjacentHTML("afterend", `
      <a id="anandaIGYoga" href="${IG_YOGA_URL}" target="_blank" rel="noopener noreferrer"
        title="Yoga Ananda en Instagram"
        class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-purple-950/70 hover:bg-purple-900/70 border border-purple-700/60 text-xs font-bold text-purple-300 transition">
        <img src="logo-yoga.png?v=1" alt="" class="w-4 h-4 rounded-full object-cover shrink-0">
        <span>Yoga</span>
      </a>`);
    try { safeIcons(); } catch (e) {}
  }

  /* en el pie, las dos cuentas juntas para que se lea como lo que es */
  function pieYoga() {
    if (el("anandaIGYogaPie")) return;
    const ref = el("anandaIGPie");
    if (!ref) return;
    ref.insertAdjacentHTML("afterend", `
      <a id="anandaIGYogaPie" href="${IG_YOGA_URL}" target="_blank" rel="noopener noreferrer"
        class="flex items-center gap-1.5 text-purple-300 hover:text-purple-200 font-semibold">
        <img src="logo-yoga.png?v=1" alt="" class="w-4 h-4 rounded-full object-cover shrink-0">
        <span>@${IG_YOGA}</span></a>`);
    try { safeIcons(); } catch (e) {}
  }

  const cabYoga = cabeceraTienda;
  if (typeof cabYoga === "function") {
    cabeceraTienda = function () {
      cabYoga.apply(this, arguments);
      try { botonYoga(); pieYoga(); } catch (e) { console.warn("yoga ig:", e); }
    };
  }

  /* ---------- la tarjeta de la práctica lleva la firma de yoga ---------- */

  const cajaPracYoga = cajaPractica;
  cajaPractica = function () {
    cajaPracYoga.apply(this, arguments);
    try {
      const caja = el("anandaPractica");
      if (!caja || caja.querySelector("#anandaPracFirma")) return;
      const fila = caja.querySelector("button");
      const cont = fila && fila.parentElement;
      if (!cont) return;
      cont.insertAdjacentHTML("afterend", `
        <a id="anandaPracFirma" href="${IG_YOGA_URL}" target="_blank" rel="noopener noreferrer"
          class="flex items-center gap-2 mt-2.5 pt-2.5 border-t border-emerald-800/40 text-purple-300 hover:text-purple-200">
          <img src="logo-yoga.png?v=1" alt="" class="w-7 h-7 rounded-full object-cover shrink-0">
          <span class="text-[11px] leading-snug">Las prácticas son de <strong>@${IG_YOGA}</strong><br><span class="text-zinc-500">yoga, reiki y meditación en Montevideo</span></span>
        </a>`);
    } catch (e) { console.warn("firma yoga:", e); }
  };

  /* ---------- el texto que se comparte firma con la cuenta de yoga ---------- */

  textoPractica = function (p) {
    if (!p) return "";
    const L = [];
    L.push("🧘 Práctica del día — " + p.titulo);
    if (p.min) L.push(minutosTexto(p.min) + (p.tipo ? " · " + p.tipo : ""));
    else if (p.tipo) L.push(p.tipo);
    L.push("");
    p.pasos.forEach((s, i) => L.push((i + 1) + ". " + s));
    L.push("");
    L.push("Yoga Ananda");
    L.push("Instagram: instagram.com/" + IG_YOGA);
    return L.join("\n");
  };

  /* ---------- para qué cuenta es cada posteo ---------- */

  const CUENTA_KEY = "ananda_cuenta_posteo";

  function cuentaPosteo() {
    try {
      const g = localStorage.getItem(CUENTA_KEY);
      if (g === "tienda" || g === "yoga") return g;
    } catch (e) {}
    return "yoga";   // las frases y las prácticas son contenido de yoga
  }

  window.anandaCuentaPosteo = function (c) {
    try { localStorage.setItem(CUENTA_KEY, c === "tienda" ? "tienda" : "yoga"); } catch (e) {}
    try { pintarYoga(); } catch (e) {}
    aviso("Los posteos van a salir firmados por " + (c === "tienda" ? "Creaciones Ananda" : "Yoga Ananda") + ".", "📸");
  };

  function marcaPosteo() {
    return cuentaPosteo() === "tienda"
      ? { logo: "logo.png?v=2", user: IG_USER, nombre: MARCA,
          tags: "#impresion3d #montevideo #uruguay #hechoamano #regalos" }
      : { logo: "logo-yoga.png?v=1", user: IG_YOGA, nombre: "Yoga Ananda",
          tags: "#yoga #reiki #mindfulness #meditacion #montevideo #uruguay" };
  }

  cargarLogo = function (cual) {
    return new Promise(resolve => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => resolve(null);
      i.src = cual || marcaPosteo().logo;
    });
  };

  textoPosteo = function (tipo) {
    const M = marcaPosteo();
    if (tipo === "practica") {
      const p = practicaDelDia();
      if (!p) return "";
      const T = ["🧘 Práctica del día · " + p.titulo];
      if (p.min) T.push(minutosTexto(p.min) + (p.tipo ? " · " + p.tipo : ""));
      T.push("");
      p.pasos.forEach((s, i) => T.push((i + 1) + ". " + s));
      T.push("", M.nombre + " 🪷", "instagram.com/" + M.user, "", M.tags);
      return T.join("\n");
    }
    const f = fraseDelDia();
    if (!f) return "";
    const firma = [f.autor, f.obra].filter(Boolean).join(", ");
    return "“" + f.texto + "”" + (firma ? "\n— " + firma : "") +
      "\n\n" + M.nombre + " 🪷\ninstagram.com/" + M.user +
      "\n\n#estoicismo #filosofía #gratitud " + M.tags;
  };

  /* el pie de la imagen usa la cuenta elegida */
  const dibujarAntes = dibujarPosteo;
  dibujarPosteo = async function (tipo) {
    const c = await dibujarAntes.apply(this, arguments);
    if (!c) return c;
    const x = c.getContext("2d");
    const L = c.width;
    x.fillStyle = "#09090b";
    x.fillRect(0, L - 100, L, 100);
    x.textAlign = "center";
    x.fillStyle = "#71717a";
    x.font = '400 28px "Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';
    x.fillText("instagram.com/" + marcaPosteo().user, L / 2, L - 62);
    return c;
  };

  /* el selector en la pestaña Yoga */
  const yogaCuenta = pintarYoga;
  pintarYoga = function () {
    yogaCuenta.apply(this, arguments);
    try {
      const caja = el("anandaBtnPosteo");
      if (!caja || el("anandaCuentaCaja")) return;
      const c = cuentaPosteo();
      const bot = (v, nom, logo) => `
        <button onclick="anandaCuentaPosteo('${v}')"
          class="flex-1 flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold ${c === v
            ? "ananda-gradient text-white" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"}">
          <img src="${logo}" alt="" class="w-5 h-5 rounded-full object-cover shrink-0">${esc(nom)}</button>`;
      caja.insertAdjacentHTML("beforeend", `
        <div id="anandaCuentaCaja" class="pt-2 border-t border-zinc-800 space-y-1.5">
          <p class="text-[11px] text-zinc-400">Las imágenes salen firmadas por:</p>
          <div class="flex gap-2">
            ${bot("yoga", "Yoga Ananda", "logo-yoga.png?v=1")}
            ${bot("tienda", "Creaciones", "logo.png?v=2")}
          </div>
        </div>`);
    } catch (e) { console.warn("cuenta:", e); }
  };


  /* ======================= prácticas con texto propio ======================= */

  /* Las prácticas que escribís vos vienen con emojis, negritas y párrafos, no
     con pasos numerados secos. Cuando una práctica trae "cuerpo", se muestra tal
     cual la escribiste; si no, siguen funcionando las de pasos. */

  const GRACIAS_PROFE = "“Siempre agradecido con mi profe Svuahà Devi Dharmanath.”";

  /* el *asterisco* de WhatsApp es negrita; lo demás se escapa */
  function textoWA(t) {
    return esc(String(t || "")).replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>");
  }

  function cuerpoHTML(t) {
    return String(t || "").split("\n").map(l => {
      const v = l.trim();
      if (!v) return '<div class="h-2"></div>';
      return '<p class="leading-snug">' + textoWA(v) + "</p>";
    }).join("");
  }

  function tieneCuerpo(p) {
    return !!(p && String(p.cuerpo || "").trim());
  }

  function cuerpoConGracias(p) {
    const c = String(p.cuerpo || "").trim();
    if (!c) return "";
    if (p.sinGracias) return c;              // ésas no son de tu profe
    return c.indexOf("Svuah") >= 0 ? c : c + "\n\n" + GRACIAS_PROFE;
  }

  /* ---------- la tarjeta de la tienda ---------- */

  const cajaCuerpo = cajaPractica;
  cajaPractica = function () {
    cajaCuerpo.apply(this, arguments);
    try {
      const caja = el("anandaPractica");
      if (!caja) return;
      const p = practicaDelDia();
      if (!tieneCuerpo(p)) return;
      const ol = caja.querySelector("ol");
      if (!ol) return;
      ol.outerHTML = `<div id="anandaPracCuerpo" class="mt-2 space-y-1 text-xs sm:text-sm text-zinc-300">${cuerpoHTML(cuerpoConGracias(p))}</div>`;
    } catch (e) { console.warn("cuerpo:", e); }
  };

  /* ---------- el día entrega también el cuerpo ---------- */

  const delDiaCuerpo = practicaDelDia;
  practicaDelDia = function (fecha) {
    const r = delDiaCuerpo.apply(this, arguments);
    if (!r) return r;
    const L = practicas().filter(p => p && String(p.titulo || "").trim());
    const p = L[r.i];
    if (p && String(p.cuerpo || "").trim()) r.cuerpo = p.cuerpo;
    return r;
  };

  /* ---------- lo que se comparte ---------- */

  const txtCuerpo = textoPractica;
  textoPractica = function (p) {
    if (!tieneCuerpo(p)) return txtCuerpo.apply(this, arguments);
    const L = ["🧘 " + p.titulo];
    if (p.min) L.push(minutosTexto(p.min) + (p.tipo ? " · " + p.tipo : ""));
    L.push("");
    L.push(cuerpoConGracias(p));
    L.push("");
    L.push("Yoga Ananda");
    L.push("Instagram: instagram.com/" + IG_YOGA);
    return L.join("\n");
  };

  const postCuerpo = textoPosteo;
  textoPosteo = function (tipo) {
    if (tipo !== "practica") return postCuerpo.apply(this, arguments);
    const p = practicaDelDia();
    if (!tieneCuerpo(p)) return postCuerpo.apply(this, arguments);
    const M = marcaPosteo();
    const T = [p.titulo, ""];
    if (p.min) T.push(minutosTexto(p.min) + (p.tipo ? " · " + p.tipo : ""), "");
    T.push(cuerpoConGracias(p), "", M.nombre + " 🪷", "instagram.com/" + M.user, "", M.tags);
    return T.join("\n");
  };

  /* ---------- la imagen del posteo, con el texto tuyo ---------- */

  const dibCuerpo = dibujarPosteo;
  dibujarPosteo = async function (tipo) {
    const p = tipo === "practica" ? practicaDelDia() : null;
    if (tipo !== "practica" || !tieneCuerpo(p)) return dibCuerpo.apply(this, arguments);

    const L = 1080;
    const c = document.createElement("canvas");
    c.width = L; c.height = L;
    const x = c.getContext("2d");
    const F = '"Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';

    x.fillStyle = "#09090b"; x.fillRect(0, 0, L, L);
    const g = x.createRadialGradient(L * .5, L * .3, 40, L * .5, L * .5, L * .82);
    g.addColorStop(0, "rgba(16,120,90,0.30)");
    g.addColorStop(1, "rgba(9,9,11,0)");
    x.fillStyle = g; x.fillRect(0, 0, L, L);

    const logo = await cargarLogo();
    if (logo) {
      const d = 150, cx = L / 2, cy = 128;
      x.save(); x.beginPath(); x.arc(cx, cy, d / 2, 0, Math.PI * 2); x.clip();
      x.drawImage(logo, cx - d / 2, cy - d / 2, d, d); x.restore();
      x.beginPath(); x.arc(cx, cy, d / 2, 0, Math.PI * 2);
      x.strokeStyle = "rgba(93,202,165,0.35)"; x.lineWidth = 3; x.stroke();
    }

    /* el texto entra entero: achico la letra hasta que quepa */
    const crudo = cuerpoConGracias(p).split("\n");
    let tam = 36, renglones = [], alto = 0;
    for (let intento = 0; intento < 14; intento++) {
      renglones = []; 
      x.font = "400 " + tam + "px " + F;
      crudo.forEach(l => {
        const v = l.trim();
        if (!v) { renglones.push({ t: "", neg: false }); return; }
        /* la línea va destacada si casi toda ella está entre asteriscos,
           aunque arranque con un emoji */
        const m2 = v.match(/\*([^*]+)\*/);
        const neg = !!m2 && m2[1].length >= v.replace(/\*/g, "").length * 0.6;
        const limpio = v.replace(/\*/g, "");
        x.font = (neg ? "700 " : "400 ") + tam + "px " + F;
        envolver(x, limpio, L - 150).forEach(z => renglones.push({ t: z, neg }));
      });
      alto = renglones.reduce((a, r) => a + (r.t ? tam * 1.38 : tam * 0.6), 0);
      if (alto <= 580) break;
      tam -= 2;
    }

    x.textAlign = "center";
    x.fillStyle = "#fafafa";
    x.font = "700 " + Math.min(54, Math.max(38, tam + 14)) + "px " + F;
    let y = 268;
    envolver(x, p.titulo, L - 140).forEach(l => { x.fillText(l, L / 2, y); y += Math.min(62, tam + 20); });
    if (p.min || p.tipo) {
      x.fillStyle = "#9FE1CB";
      x.font = "400 28px " + F;
      x.fillText([p.tipo, minutosTexto(p.min)].filter(Boolean).join("  ·  "), L / 2, y + 6);
      y += 46;
    }
    y += 24;
    const libre = (L - 164) - y;
    y += Math.max(0, (libre - alto) / 2);
    renglones.forEach(r => {
      if (!r.t) { y += tam * 0.6; return; }
      x.font = (r.neg ? "700 " : "400 ") + tam + "px " + F;
      x.fillStyle = r.neg ? "#9FE1CB" : "#d4d4d8";
      x.fillText(r.t, L / 2, y);
      y += tam * 1.38;
    });

    x.fillStyle = "#09090b"; x.fillRect(0, L - 96, L, 96);
    x.fillStyle = "#71717a";
    x.font = "400 28px " + F;
    x.fillText("instagram.com/" + marcaPosteo().user, L / 2, L - 58);
    return c;
  };

  /* ---------- en el taller: ver y editar el cuerpo ---------- */

  const fichaCuerpo = fichaPracticaPanel;
  fichaPracticaPanel = function (p, esHoy) {
    if (!tieneCuerpo(p)) return fichaCuerpo.apply(this, arguments);
    return `
      <div class="rounded-2xl border ${esHoy ? "border-emerald-600/70 bg-emerald-950/20" : "border-zinc-800 bg-zinc-900/50"} p-3 space-y-2">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="font-bold text-zinc-100 text-sm leading-snug">${esc(p.titulo || "(sin título)")}</p>
            <p class="text-[11px] text-zinc-500 mt-0.5">
              ${p.tipo ? `<span class="text-emerald-300/90">${esc(p.tipo)}</span> · ` : ""}${p.min ? esc(minutosTexto(p.min)) : "sin duración"} · texto propio${esHoy ? ` · <span class="text-emerald-400 font-bold">es la de hoy</span>` : ""}
            </p>
          </div>
          <button onclick="anandaPracticaEditar('${esc(p.id)}')" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Editar</button>
          <button onclick="anandaPracticaBorrar('${esc(p.id)}')" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300 text-[11px] font-bold">Borrar</button>
        </div>
        <div class="space-y-1 text-[11px] text-zinc-400">${cuerpoHTML(cuerpoConGracias(p))}</div>
      </div>`;
  };

  const editarCuerpo = window.anandaPracticaEditar;
  window.anandaPracticaEditar = function (id) {
    const L = practicas();
    const p = L.find(x => x.id === id);
    if (!tieneCuerpo(p)) return editarCuerpo.apply(this, arguments);
    window.__pracId = p.id;
    const tipos = ["Respiración", "Yoga", "Mindfulness", "Reiki", "Gratitud", "Visualización", "Meditación", "Otra"];
    const opts = tipos.map(t => `<option value="${esc(t)}" ${t === (p.tipo || "") ? "selected" : ""}>${esc(t)}</option>`).join("");
    abrirModal("Editar la práctica", `
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Título</label>
        <input id="pracTitulo" type="text" value="${esc(p.titulo || "")}"
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Minutos</label>
          <input id="pracMin" type="number" min="1" max="60" value="${esc(String(n(p.min) || 3))}"
            class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">
        </div>
        <div>
          <label class="block text-[11px] text-zinc-400 mb-1">Tipo</label>
          <select id="pracTipo" class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100">${opts}</select>
        </div>
      </div>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">La práctica, tal como la escribís</label>
        <textarea id="pracCuerpo" rows="12"
          class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100 leading-snug">${esc(p.cuerpo || "")}</textarea>
        <p class="text-[11px] text-zinc-500 mt-1">Se respeta tal cual: emojis, renglones y los *asteriscos* de WhatsApp salen en negrita. La frase de tu profe se agrega sola al final.</p>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaGuardarCuerpo()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar</button>`);
  };

  window.anandaGuardarCuerpo = function () {
    const titulo = ((el("pracTitulo") || {}).value || "").trim();
    if (!titulo) return aviso("Ponele un título.", "✏️");
    const cuerpo = String((el("pracCuerpo") || {}).value || "").trim();
    if (!cuerpo) return aviso("Escribí la práctica.", "✏️");
    const L = practicas().slice();
    const p = L.find(x => x.id === window.__pracId);
    if (!p) return aviso("No encontré la práctica.", "⚠️");
    p.titulo = titulo;
    p.cuerpo = cuerpo;
    p.min = Math.max(0, Math.min(60, Math.round(n((el("pracMin") || {}).value))));
    p.tipo = ((el("pracTipo") || {}).value || "").trim();
    practicasGuardar(L);
    aviso("Práctica actualizada.", "🧘");
    cerrarModalT();
    try { pintarYoga(); } catch (e) {}
    try { refreshAllUI(); } catch (e) {}
  };

  /* ======================= la profe: su cuenta y su logo ======================= */

  const IG_PROFE = "yogaparavos.uy";
  const IG_PROFE_URL = "https://instagram.com/" + IG_PROFE;
  const LOGO_PROFE = "logo-profe.png?v=1";
  const NOMBRE_PROFE = "Svuahà Devi Dharmanath";

  /* son de ella las que llevan la frase de agradecimiento */
  function esDeProfe(p) {
    return !!(p && !p.sinGracias && String(p.cuerpo || "").trim());
  }

  function creditoProfe(chico) {
    const d = chico ? "w-5 h-5" : "w-6 h-6";
    return `
      <a id="anandaProfe${chico ? "Ficha" : ""}" href="${IG_PROFE_URL}" target="_blank" rel="noopener noreferrer"
        class="anandaProfe mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold"
        style="color:#E0A24A" title="${esc(NOMBRE_PROFE)}">
        <img src="${LOGO_PROFE}" alt="" class="${d} rounded-full object-cover shrink-0"
          style="box-shadow:0 0 0 1px rgba(152,71,104,.9)">
        <span>@${IG_PROFE}</span>
      </a>`;
  }

  /* la del día tiene que saber si es de tu profe o tuya */
  const delDiaProfe = practicaDelDia;
  practicaDelDia = function () {
    const r = delDiaProfe.apply(this, arguments);
    if (!r) return r;
    const L = practicas().filter(p => p && String(p.titulo || "").trim());
    const p = L[r.i];
    if (p) r.sinGracias = !!p.sinGracias;
    return r;
  };

  /* ---------- en la tarjeta de la tienda ---------- */

  const cajaProfe = cajaPractica;
  cajaPractica = function () {
    cajaProfe.apply(this, arguments);
    try {
      const caja = el("anandaPractica");
      if (!caja || caja.querySelector(".anandaProfe")) return;
      if (!esDeProfe(practicaDelDia())) return;
      const firma = caja.querySelector("#anandaPracFirma");
      const cuerpo = caja.querySelector("#anandaPracCuerpo");
      if (firma) firma.insertAdjacentHTML("afterend", creditoProfe(false));
      else if (cuerpo) cuerpo.insertAdjacentHTML("afterend", creditoProfe(false));
      else caja.insertAdjacentHTML("beforeend", creditoProfe(false));
    } catch (e) { console.warn("profe:", e); }
  };

  /* ---------- en la ficha del taller ---------- */

  const fichaProfe = fichaPracticaPanel;
  fichaPracticaPanel = function (p) {
    const h = fichaProfe.apply(this, arguments);
    if (!esDeProfe(p)) return h;
    const i = h.lastIndexOf("</div>");
    return i < 0 ? h + creditoProfe(true) : h.slice(0, i) + creditoProfe(true) + h.slice(i);
  };

  /* ---------- en lo que se comparte ---------- */

  function pieProfeTexto(L) {
    L.push("", "Práctica de mi profe " + NOMBRE_PROFE,
      "Instagram: instagram.com/" + IG_PROFE);
    return L;
  }

  const txtProfe = textoPractica;
  textoPractica = function (p) {
    const t = txtProfe.apply(this, arguments);
    if (!esDeProfe(p) || t.indexOf(IG_PROFE) >= 0) return t;
    return pieProfeTexto([t]).join("\n");
  };

  const postProfe = textoPosteo;
  textoPosteo = function (tipo) {
    const t = postProfe.apply(this, arguments);
    if (tipo !== "practica" || t.indexOf(IG_PROFE) >= 0) return t;
    if (!esDeProfe(practicaDelDia())) return t;
    const L = t.split("\n");
    const tags = L[L.length - 1];
    L.splice(L.length - 2, 2);
    pieProfeTexto(L);
    L.push("", tags);
    return L.join("\n");
  };

  /* ---------- en la imagen del posteo ---------- */

  const dibProfe = dibujarPosteo;
  dibujarPosteo = async function (tipo) {
    const c = await dibProfe.apply(this, arguments);
    try {
      if (tipo !== "practica" || !c) return c;
      const p = practicaDelDia();
      const L = c.width;
      const x = c.getContext("2d");
      const F = '"Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';
      const M = marcaPosteo();
      const suya = esDeProfe(p);
      const lm = await cargarLogo();
      const lp = suya ? await cargarLogo(LOGO_PROFE) : null;

      /* una chapita: logo redondo chiquito y el arroba al lado */
      const chapa = (logo, texto, cy, color, borde) => {
        x.font = "600 23px " + F;
        const tw = x.measureText(texto).width;
        const d = 38, hueco = 11;
        const ix = (L - (d + hueco + tw)) / 2;
        if (logo) {
          x.save(); x.beginPath(); x.arc(ix + d / 2, cy, d / 2, 0, Math.PI * 2); x.clip();
          x.drawImage(logo, ix, cy - d / 2, d, d); x.restore();
          x.beginPath(); x.arc(ix + d / 2, cy, d / 2, 0, Math.PI * 2);
          x.strokeStyle = borde; x.lineWidth = 2; x.stroke();
        }
        x.textAlign = "left"; x.textBaseline = "middle";
        x.fillStyle = color; x.fillText(texto, ix + d + hueco, cy + 1);
        x.textAlign = "center"; x.textBaseline = "alphabetic";
      };

      const alto = suya ? 142 : 96;
      x.fillStyle = "#09090b"; x.fillRect(0, L - alto, L, alto);
      x.fillStyle = "rgba(255,255,255,0.07)"; x.fillRect(140, L - alto, L - 280, 1);

      if (suya) {
        chapa(lm, "@" + M.user, L - 92, "#9FE1CB", "rgba(93,202,165,0.55)");
        chapa(lp, "@" + IG_PROFE, L - 42, "#E0A24A", "rgba(152,71,104,0.95)");
      } else {
        chapa(lm, "@" + M.user, L - 50, "#9FE1CB", "rgba(93,202,165,0.55)");
      }
    } catch (e) { console.warn("pie profe:", e); }
    return c;
  };

  /* ---------- traer las prácticas nuevas a una app que ya venía usándose ---------- */

  const VERSION_WA = 1;

  function sumarPracticasWA() {
    try {
      if (!state || !state.settings) return;
      if (n(state.settings.practicasWA) >= VERSION_WA) return;
      const g = state.settings.practicas;
      if (!Array.isArray(g)) { state.settings.practicasWA = VERSION_WA; return; }

      /* las que ya tiene, por título limpio, para no duplicar nada */
      const llave = t => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
      const tiene = new Set(g.map(p => llave(p && p.titulo)));
      const nuevas = practicasBase().filter(p => !tiene.has(llave(p.titulo)));
      if (!nuevas.length) { state.settings.practicasWA = VERSION_WA; persistState(); return; }

      /* las nuevas primero, abajo las que ya estaban: nada se pierde */
      state.settings.practicas = nuevas.concat(g);
      state.settings.practicasWA = VERSION_WA;
      persistState();
      console.log("prácticas nuevas agregadas:", nuevas.length);
    } catch (e) { console.warn("sumar prácticas:", e); }
  }

  /* ======================= ver el posteo al costado (solo vos) ======================= */

  /* acá alcanza con que hayas entrado: la vista de clientes apaga isAdminView */
  const soyYo = () => {
    try { return typeof currentUser !== "undefined" && !!currentUser; }
    catch (e) { return false; }
  };

  let forzarYoga = false;
  let forzarTienda = false;
  const cuentaBase = cuentaPosteo;
  cuentaPosteo = function () {
    if (forzarTienda) return "tienda";
    return forzarYoga ? "yoga" : cuentaBase.apply(this, arguments);
  };

  const MINI = {};            // las imágenes ya armadas, para no rehacerlas
  let miniTipo = "practica";

  function miniClave(tipo) {
    const p = tipo === "practica" ? practicaDelDia() : fraseDelDia();
    if (!p) return null;
    return tipo + "|" + cuentaPosteo() + "|" + (p.titulo || p.texto || "").slice(0, 60);
  }

  async function miniImagen(tipo) {
    const antes = forzarYoga; forzarYoga = true;
    try {
      const k = miniClave(tipo);
      if (!k) return null;
      if (MINI[k]) return MINI[k];
      const c = await dibujarPosteo(tipo);
      if (!c) return null;
      MINI[k] = c.toDataURL("image/png");
      return MINI[k];
    } finally { forzarYoga = antes; }
  }

  function cajaImagenHTML(tipo, admin) {
    const id = "anandaLado" + (tipo === "frase" ? "F" : "P");
    const ancho = "max-w-[420px]";   // las dos del mismo ancho, una debajo de la otra
    return `
      <div id="${id}" class="anandaLado" data-tipo="${tipo}">
        <div class="anandaMiniCaja mx-auto w-full ${ancho} aspect-square rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden flex items-center justify-center">
          <span class="text-[11px] text-zinc-500">armando la imagen…</span>
        </div>
        <div class="anandaOculto">${esc(textoParaBuscadores(tipo))}</div>
        <div class="mx-auto w-full ${ancho} flex gap-2 mt-2.5">
          <button onclick="anandaCompartirImagen('${tipo}')"
            class="flex-1 px-3 py-2 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir</button>
          <button onclick="anandaBajarImagen('${tipo}')"
            class="px-3 py-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[11px] font-bold hover:bg-zinc-700">Bajar</button>
          ${admin ? `<button onclick="anandaPosteo('${tipo}')"
            class="px-3 py-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[11px] font-bold hover:bg-zinc-700" title="Ver grande con el texto del pie">Ver</button>` : ""}
        </div>
      </div>`;
  }

  function pintarMiniTabs() { /* ya no hay solapas */ }

  async function pintarUnLado(aside) {
    if (!aside) return;
    const tipo = aside.getAttribute("data-tipo") === "frase" ? "frase" : "practica";
    if (!aside.querySelector(".anandaMiniCaja")) return;
    try {
      const url = await miniImagen(tipo);
      const c2 = aside.querySelector(".anandaMiniCaja");
      if (!c2 || !document.body.contains(c2)) return;    // se repintó mientras tanto
      if (!url) return volverAlTexto(aside);
      c2.innerHTML = `<img src="${url}" alt="${esc(tituloDe(tipo))}" class="w-full h-full object-cover">`;
    } catch (e) {
      console.warn("imagen del día:", e);
      volverAlTexto(aside);
    }
  }

  function tituloDe(tipo) {
    try {
      if (tipo === "frase") { const f = fraseDelDia(); return f ? f.texto : "Frase del día"; }
      const p = practicaDelDia(); return p ? "Práctica del día · " + p.titulo : "Práctica del día";
    } catch (e) { return "Imagen del día"; }
  }

  /* si la imagen no se puede armar, vuelve el texto de siempre */
  function volverAlTexto(aside) {
    try {
      const caja = aside && aside.closest ? aside.closest("[data-textoananda]") : null;
      if (!caja) return;
      caja.innerHTML = caja.getAttribute("data-textoananda");
      const cl = caja.getAttribute("data-claseananda");
      if (cl) caja.className = cl;
      caja.removeAttribute("data-textoananda");
      caja.removeAttribute("data-claseananda");
      try { safeIcons(); } catch (e) {}
    } catch (e) {}
  }

  async function pintarMini() {
    const todos = [].slice.call(document.querySelectorAll(".anandaLado"));
    for (const a of todos) await pintarUnLado(a);
  }

  window.anandaMiniActual = function () { return miniTipo; };
  window.anandaMiniTipo = function (t) { miniTipo = t === "frase" ? "frase" : "practica"; pintarMini(); };

  /* compartir la imagen: en el celular abre el menú de siempre */
  window.anandaCompartirImagen = async function (tipo) {
    tipo = tipo === "frase" ? "frase" : "practica";
    try {
      const url = await miniImagen(tipo);
      if (!url) return aviso("Todavía no está la imagen.", "⏳");
      const texto = conYoga(() => textoPosteo(tipo));
      const nombre = "ananda-" + tipo + "-" + localDateStr() + ".png";
      try {
        const blob = await (await fetch(url)).blob();
        const archivo = new File([blob], nombre, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
          await navigator.share({ files: [archivo], text: texto });
          return;
        }
      } catch (e) { if (e && e.name === "AbortError") return; }
      /* en la compu: baja la imagen y copia el texto */
      bajarURL(url, nombre);
      try { await navigator.clipboard.writeText(texto); aviso("Imagen bajada y texto copiado", "📋"); }
      catch (e) { aviso("Imagen bajada", "🪷"); }
    } catch (e) { console.warn("compartir imagen:", e); }
  };

  function bajarURL(url, nombre) {
    const a = document.createElement("a");
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
  }

  window.anandaBajarImagen = async function (tipo) {
    try {
      tipo = tipo === "frase" ? "frase" : "practica";
      const url = await miniImagen(tipo);
      if (!url) return aviso("Todavía no está la imagen.", "⏳");
      bajarURL(url, "ananda-" + tipo + "-" + localDateStr() + ".png");
      aviso("Imagen bajada. ¡Compartila!", "🪷");
    } catch (e) { console.warn("bajar imagen:", e); }
  };

  /* la práctica y la frase salen siempre de @yoga_ananda.uy */
  function conYoga(fn) {
    const antes = forzarYoga; forzarYoga = true;
    try { return fn(); } finally { forzarYoga = antes; }
  }

  /* el posteo grande de estos dos también sale de @yoga_ananda.uy */
  const posteoYoga = window.anandaPosteo;
  if (typeof posteoYoga === "function") {
    window.anandaPosteo = function (tipo) {
      if (tipo === "practica" || tipo === "frase") return conYoga(() => posteoYoga.call(this, tipo));
      return posteoYoga.apply(this, arguments);
    };
  }

  /* deja la caja con la pura imagen y el botón de compartir */
  function ponerLado(caja, tipo) {
    if (!caja || caja.querySelector(".anandaLado")) return;
    estiloOculto();
    caja.setAttribute("data-textoananda", caja.innerHTML);
    caja.setAttribute("data-claseananda", caja.className);
    /* la caja de la frase viene en fila: la paso a bloque para centrar la imagen */
    ["flex", "items-start", "items-center", "gap-3", "sm:flex", "sm:gap-5",
     "sm:items-start", "sm:items-center"].forEach(c => caja.classList.remove(c));
    caja.classList.add("anandaSoloImagen", "block");
    caja.innerHTML = cajaImagenHTML(tipo, soyYo());
  }

  const cajaLado = cajaPractica;
  cajaPractica = function () {
    cajaLado.apply(this, arguments);
    try {
      ponerLado(el("anandaPractica"), "practica");
      pintarMini();
      try { safeIcons(); } catch (e) {}
    } catch (e) { console.warn("posteo al costado:", e); }
  };

  /* y lo mismo para la frase del día */
  const cajaFraseLado = typeof cajaFrase === "function" ? cajaFrase : null;
  if (cajaFraseLado) {
    cajaFrase = function () {
      cajaFraseLado.apply(this, arguments);
      try {
        ponerLado(el("anandaFrase"), "frase");
        pintarMini();
      } catch (e) { console.warn("frase al costado:", e); }
    };
  }

  /* ======================= el texto que Google sí lee ======================= */

  function textoParaBuscadores(tipo) {
    try {
      if (tipo === "frase") {
        const f = fraseDelDia();
        if (!f) return "";
        return conYoga(() => textoFrase(f));
      }
      const p = practicaDelDia();
      if (!p) return "";
      return conYoga(() => textoPractica(p));
    } catch (e) { return ""; }
  }

  function estiloOculto() {
    if (el("anandaEstiloOculto")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloOculto";
    s.textContent = ".anandaOculto{position:absolute;width:1px;height:1px;padding:0;margin:-1px;"
      + "overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}";
    document.head.appendChild(s);
  }

  /* ======================= posteo de un producto ======================= */

  const POSTEO_ART = {};

  function plataArt(art) {
    if (!art) return "";
    return String(art.priceMode) === "quote"
      ? "Cotización personalizada"
      : "$" + art.retailPrice + " UYU";
  }

  /* safeUrl escapa el texto para HTML y eso rompe las direcciones con &,
     así que para el lienzo uso la dirección tal cual, chequeando que sea https */
  function urlFoto(u) {
    const s2 = urlLienzo(u);
    return /^(https:|data:image\/)/i.test(s2) ? s2 : "";
  }

  /* la foto del producto; si el servidor no la presta, seguimos sin ella */
  function cargarFoto(url) {
    return new Promise(resolve => {
      if (!url) return resolve(null);
      const i = new Image();
      i.crossOrigin = "anonymous";
      i.onload = () => resolve(i);
      i.onerror = () => resolve(null);
      i.src = url;
    });
  }

  async function dibujarPosteoArt(art) {
    if (!art) return null;
    const L = 1080;
    const c = document.createElement("canvas");
    c.width = L; c.height = L;
    const x = c.getContext("2d");
    const F = '"Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';

    x.fillStyle = "#09090b"; x.fillRect(0, 0, L, L);
    const g = x.createRadialGradient(L * 0.5, L * 0.35, 40, L * 0.5, L * 0.5, L * 0.85);
    g.addColorStop(0, "rgba(126,34,206,0.34)");
    g.addColorStop(1, "rgba(9,9,11,0)");
    x.fillStyle = g; x.fillRect(0, 0, L, L);

    /* la foto arriba, recortada en un cuadrado con las puntas redondeadas */
    const marco = { x: 90, y: 90, w: L - 180, h: 520, r: 36 };
    const foto = await cargarFoto(urlFoto(art.mediaUrl));
    x.save();
    x.beginPath();
    if (x.roundRect) x.roundRect(marco.x, marco.y, marco.w, marco.h, marco.r);
    else x.rect(marco.x, marco.y, marco.w, marco.h);
    x.closePath(); x.clip();
    if (foto) {
      /* lleno el marco sin deformar la foto */
      const ef = foto.width / foto.height, em = marco.w / marco.h;
      let fw, fh;
      if (ef > em) { fh = marco.h; fw = fh * ef; } else { fw = marco.w; fh = fw / ef; }
      x.drawImage(foto, marco.x + (marco.w - fw) / 2, marco.y + (marco.h - fh) / 2, fw, fh);
    } else {
      x.fillStyle = "#18181b"; x.fillRect(marco.x, marco.y, marco.w, marco.h);
      x.fillStyle = "#52525b"; x.font = "600 34px " + F;
      x.textAlign = "center"; x.textBaseline = "middle";
      x.fillText("Creaciones Ananda.uy", L / 2, marco.y + marco.h / 2);
    }
    x.restore();
    x.beginPath();
    if (x.roundRect) x.roundRect(marco.x, marco.y, marco.w, marco.h, marco.r);
    else x.rect(marco.x, marco.y, marco.w, marco.h);
    x.strokeStyle = "rgba(168,85,247,0.30)"; x.lineWidth = 3; x.stroke();

    /* el nombre, el rubro y el precio */
    x.textAlign = "center"; x.textBaseline = "alphabetic";
    let y = marco.y + marco.h + 86;
    x.font = "700 58px " + F;
    const lineas = envolver(x, art.name, L - 170).slice(0, 2);
    lineas.forEach(l => { x.fillStyle = "#fafafa"; x.fillText(l, L / 2, y); y += 70; });
    if (art.category) {
      x.font = "400 30px " + F; x.fillStyle = "#C4B5FD";
      x.fillText(String(art.category), L / 2, y); y += 56;
    }
    x.font = "800 62px " + F;
    x.fillStyle = String(art.priceMode) === "quote" ? "#FBBF24" : "#34D399";
    x.fillText(plataArt(art), L / 2, y + 10);

    /* el pie con tu logo y tu cuenta */
    const antes = forzarTienda; forzarTienda = true;
    let M, logo;
    try { M = marcaPosteo(); logo = await cargarLogo(M.logo); }
    finally { forzarTienda = antes; }

    x.fillStyle = "#09090b"; x.fillRect(0, L - 112, L, 112);
    x.fillStyle = "rgba(255,255,255,0.07)"; x.fillRect(140, L - 112, L - 280, 1);
    const txt = "@" + M.user;
    x.font = "600 25px " + F;
    const tw = x.measureText(txt).width, d = 44, hueco = 13;
    const ix = (L - (d + hueco + tw)) / 2, cy = L - 56;
    if (logo) {
      x.save(); x.beginPath(); x.arc(ix + d / 2, cy, d / 2, 0, Math.PI * 2); x.clip();
      x.drawImage(logo, ix, cy - d / 2, d, d); x.restore();
      x.beginPath(); x.arc(ix + d / 2, cy, d / 2, 0, Math.PI * 2);
      x.strokeStyle = "rgba(168,85,247,0.45)"; x.lineWidth = 2; x.stroke();
    }
    x.textAlign = "left"; x.textBaseline = "middle";
    x.fillStyle = "#D8B4FE"; x.fillText(txt, ix + d + hueco, cy + 1);
    x.textAlign = "center"; x.textBaseline = "alphabetic";

    c.__sinFoto = !foto && !!urlFoto(art.mediaUrl);
    return c;
  }

  function textoPosteoArt(art) {
    const antes = forzarTienda; forzarTienda = true;
    let M; try { M = marcaPosteo(); } finally { forzarTienda = antes; }
    const T = ["✨ " + art.name];
    if (art.category) T.push(art.category);
    T.push("", String(art.priceMode) === "quote"
      ? "Lo cotizamos a tu medida 💬"
      : "💲 " + plataArt(art));
    T.push("", "Pedilo por WhatsApp: " + (typeof WHATSAPP_NUM !== "undefined" ? WHATSAPP_NUM : "+598 98 047 404"));
    T.push("Impresión 3D en Montevideo · @" + M.user);
    T.push("", M.tags);
    return T.join("\n");
  }

  window.anandaPosteoArt = async function (id) {
    const art = (state.articles || []).find(a => String(a.id) === String(id));
    if (!art) return aviso("No encontré ese artículo.", "⚠️");
    const c = await dibujarPosteoArt(art);
    if (!c) return aviso("No pude armar la imagen.", "⚠️");
    let url;
    try { url = c.toDataURL("image/png"); }
    catch (e) {
      /* la foto vino de otro servidor y ensucia el lienzo: la rehago sin foto */
      const copia = Object.assign({}, art, { mediaUrl: "" });
      const c2 = await dibujarPosteoArt(copia);
      url = c2.toDataURL("image/png");
      c.__sinFoto = true;
    }
    const txt = textoPosteoArt(art);
    window.__posteoURL = url;
    window.__posteoTxt = txt;
    POSTEO_ART[art.id] = url;
    abrirModal("Posteo de " + art.name, `
      <img src="${url}" alt="Vista previa" class="w-full rounded-2xl border border-zinc-800">
      ${c.__sinFoto ? `<p class="text-[11px] text-amber-400">La foto de este artículo está en otro servidor que no la presta para armar imágenes, así que la armé sin ella. Si la subís a la carpeta de la app, va a salir con foto.</p>` : ""}
      <p class="text-[11px] text-zinc-400">Instagram no deja publicar desde una página web, así que te dejo la imagen lista y el texto: la bajás y la subís vos.</p>
      <div>
        <label class="block text-[11px] text-zinc-400 mb-1">Texto para el pie</label>
        <textarea id="posteoTxt" rows="7" readonly class="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-300 leading-snug">${esc(txt)}</textarea>
      </div>`,
      `<button onclick="anandaBajarPosteo()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Bajar la imagen</button>
       <button onclick="anandaMandarPosteoIG()" class="px-3 py-2 rounded-xl text-white text-xs font-bold" style="background:linear-gradient(90deg,#dd2a7b,#8134af)">A Instagram</button>
       <button onclick="anandaCopiarPosteo()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Copiar el texto</button>
       <button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  /* el botón en cada producto de la tienda, solo para vos */
  const gridPosteo = typeof renderPublicStore === "function" ? renderPublicStore : null;
  if (gridPosteo) {
    renderPublicStore = function () {
      const r = gridPosteo.apply(this, arguments);
      try { botonesPosteoArt(); } catch (e) { console.warn("posteo producto:", e); }
      return r;
    };
  }

  function botonesPosteoArt() {
    if (!soyYo()) return;
    const grid = el("publicGrid");
    if (!grid) return;
    (state.articles || []).forEach(art => {
      const b = grid.querySelector('[data-a="' + String(art.id).replace(/"/g, '\\"') + '"]');
      const tarjeta = b ? b.closest(".card-dark") : null;
      if (!tarjeta || tarjeta.querySelector(".anandaPosteoArt")) return;
      tarjeta.insertAdjacentHTML("beforeend",
        `<button onclick="anandaPosteoArt('${esc(String(art.id))}')"
          class="anandaPosteoArt w-full mt-2 px-3 py-1.5 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[10px] font-bold hover:bg-zinc-700">📸 Posteo de este producto</button>`);
    });
  }

  /* ======================= entrega y forma de pago (lado cliente) ======================= */

  function cfgEnvios() {
    if (!state.settings) state.settings = {};
    const e = state.settings.envios;
    if (!e || typeof e !== "object") state.settings.envios = { zonas: [], mpLink: "" };
    if (!Array.isArray(state.settings.envios.zonas)) state.settings.envios.zonas = [];
    return state.settings.envios;
  }

  function zonasEnvio() {
    return cfgEnvios().zonas
      .filter(z => z && String(z.nombre || "").trim())
      .map(z => ({ id: z.id || uid("ZON"), nombre: String(z.nombre).trim(), costo: Math.max(0, n(z.costo)) }));
  }

  function linkMP() { return String(cfgEnvios().mpLink || "").trim(); }
  function recargoTarjeta() { return Math.max(0, n(state.settings.cardFeePct)); }

  /* lo que el cliente eligió, guardado entre aperturas del carrito */
  const ELEC = { entrega: "local", zonaId: "", direccion: "", pago: "efectivo" };

  function zonaElegida() {
    const Z = zonasEnvio();
    return Z.find(z => z.id === ELEC.zonaId) || null;
  }

  function cuentasCarrito(subtotal) {
    const z = zonaElegida();
    const envio = ELEC.entrega === "envio" && z ? z.costo : 0;
    const aConsultar = ELEC.entrega === "envio" && !z;
    const base = subtotal + envio;
    const rec = ELEC.pago === "mp" ? Math.round(base * recargoTarjeta() / 100) : 0;
    return { subtotal, envio, aConsultar, recargo: rec, total: base + rec };
  }

  function subtotalCarrito() {
    let t = 0;
    (cart || []).forEach(it => {
      const a = state.articles.find(x => x.id === it.artId);
      if (a) t += getUnitTierPrice(a, it.qty) * it.qty;
    });
    return t;
  }

  function cajaEntregaHTML() {
    const Z = zonasEnvio();
    const c = cuentasCarrito(subtotalCarrito());
    const pill = (on) => on
      ? "flex-1 px-3 py-2 rounded-xl text-[11px] font-bold bg-emerald-900/50 border border-emerald-600/70 text-emerald-200"
      : "flex-1 px-3 py-2 rounded-xl text-[11px] font-bold bg-zinc-900 border border-zinc-700 text-zinc-400 hover:text-zinc-200";
    const rec = recargoTarjeta();
    return `
      <div id="anandaEntrega" class="space-y-2.5 text-xs">
        <div>
          <p class="text-[11px] text-zinc-400 mb-1.5">¿Cómo lo querés recibir?</p>
          <div class="flex gap-2">
            <button type="button" onclick="anandaEntregaModo('local')" class="${pill(ELEC.entrega === "local")}">Lo retiro en el taller<br><span class="font-normal opacity-80">sin costo</span></button>
            <button type="button" onclick="anandaEntregaModo('envio')" class="${pill(ELEC.entrega === "envio")}">Con envío</button>
          </div>
        </div>
        ${ELEC.entrega === "envio" ? `
        <div class="space-y-2">
          <div>
            <label class="block text-[11px] text-zinc-400 mb-1">Zona de entrega</label>
            <select id="anandaZona" onchange="anandaEntregaZona(this.value)"
              class="input-dark w-full px-3 py-2 rounded-xl text-xs">
              ${Z.length ? "" : `<option value="">(todavía no hay zonas cargadas)</option>`}
              ${Z.map(z => `<option value="${esc(z.id)}" ${z.id === ELEC.zonaId ? "selected" : ""}>${esc(z.nombre)} — ${pesos(z.costo)}</option>`).join("")}
              <option value="" ${!zonaElegida() ? "selected" : ""}>Otra zona — a consultar</option>
            </select>
          </div>
          <div>
            <label class="block text-[11px] text-zinc-400 mb-1">Dirección</label>
            <input id="anandaDir" type="text" value="${esc(ELEC.direccion)}" oninput="anandaEntregaDir(this.value)"
              placeholder="Calle, número, apto, barrio" class="input-dark w-full px-3 py-2 rounded-xl text-xs">
          </div>
          ${c.aConsultar ? `<p class="text-[11px] text-amber-400">Esa zona la cotizamos a mano: te paso el costo del envío por WhatsApp antes de cobrarte.</p>` : ""}
        </div>` : ""}
        <div>
          <p class="text-[11px] text-zinc-400 mb-1.5">¿Cómo preferís pagar?</p>
          <div class="flex gap-2">
            <button type="button" onclick="anandaEntregaPago('efectivo')" class="${pill(ELEC.pago === "efectivo")}">Efectivo o transferencia</button>
            <button type="button" onclick="anandaEntregaPago('mp')" class="${pill(ELEC.pago === "mp")}">Mercado Pago${rec ? `<br><span class="font-normal opacity-80">+${rec}% de recargo</span>` : ""}</button>
          </div>
        </div>
        <div class="rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2 space-y-1 text-[11px]">
          <div class="flex justify-between text-zinc-400"><span>Artículos</span><span>${pesos(c.subtotal)}</span></div>
          ${ELEC.entrega === "envio" ? `<div class="flex justify-between text-zinc-400"><span>Envío${zonaElegida() ? " · " + esc(zonaElegida().nombre) : ""}</span><span>${c.aConsultar ? "a consultar" : pesos(c.envio)}</span></div>` : `<div class="flex justify-between text-zinc-400"><span>Retiro en el taller</span><span>sin costo</span></div>`}
          ${c.recargo ? `<div class="flex justify-between text-zinc-400"><span>Recargo Mercado Pago (${rec}%)</span><span>${pesos(c.recargo)}</span></div>` : ""}
        </div>
      </div>`;
  }

  function pintarEntrega() {
    const modal = el("cartModal");
    if (!modal) return;
    const antes = el("anandaEntrega");
    if (antes) antes.outerHTML = cajaEntregaHTML();
    else {
      const tot = el("cartTotalAmount");
      const fila = tot ? tot.closest("div") : null;
      if (fila) fila.insertAdjacentHTML("beforebegin", cajaEntregaHTML());
      else return;
    }
    const c = cuentasCarrito(subtotalCarrito());
    const t = el("cartTotalAmount");
    if (t) t.textContent = c.aConsultar ? pesos(c.total) + " + envío" : pesos(c.total) + " UYU";
    pintarBotonMP(c);
  }

  function pintarBotonMP(c) {
    const viejo = el("anandaBtnMP");
    if (viejo) viejo.remove();
    if (ELEC.pago !== "mp") return;
    const wa = [].slice.call(document.querySelectorAll("#cartModal button"))
      .find(b => /WhatsApp/i.test(b.textContent || ""));
    if (!wa) return;
    const L = linkMP();
    const html = L
      ? `<div id="anandaBtnMP" class="space-y-1.5">
           <a href="${esc(L)}" target="_blank" rel="noopener noreferrer"
             class="block w-full text-center py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs">Pagar ${pesos(c.total)} con Mercado Pago</a>
           <p class="text-[10px] text-zinc-500 text-center">Se abre Mercado Pago: poné <strong class="text-zinc-300">${pesos(c.total)}</strong> y mandanos el comprobante por WhatsApp.</p>
         </div>`
      : `<p id="anandaBtnMP" class="text-[10px] text-zinc-500">Mandá el pedido por WhatsApp y te paso el link de Mercado Pago por ${pesos(c.total)}.</p>`;
    wa.insertAdjacentHTML("afterend", html);
  }

  window.anandaEntregaModo = function (m) {
    ELEC.entrega = m === "envio" ? "envio" : "local";
    if (ELEC.entrega === "envio" && !ELEC.zonaId) {
      const Z = zonasEnvio();
      if (Z.length) ELEC.zonaId = Z[0].id;
    }
    pintarEntrega();
  };
  window.anandaEntregaZona = function (id) { ELEC.zonaId = id || ""; pintarEntrega(); };
  window.anandaEntregaDir = function (v) { ELEC.direccion = String(v || ""); };
  window.anandaEntregaPago = function (p) { ELEC.pago = p === "mp" ? "mp" : "efectivo"; pintarEntrega(); };

  const carritoEnt = typeof openCartModal === "function" ? openCartModal : null;
  if (carritoEnt) {
    openCartModal = function () {
      const r = carritoEnt.apply(this, arguments);
      try { pintarEntrega(); } catch (e) { console.warn("entrega:", e); }
      return r;
    };
  }

  /* el mensaje de WhatsApp, con la entrega y el pago adentro */
  const mandarEnt = typeof sendCartToWhatsApp === "function" ? sendCartToWhatsApp : null;
  if (mandarEnt) {
    sendCartToWhatsApp = function () {
      if (!cart || !cart.length) return;
      const nombre = ((el("cartCustomerName") || {}).value || "").trim() || "Cliente Web";
      const L = [];
      let sub = 0;
      cart.forEach(it => {
        const a = state.articles.find(x => x.id === it.artId);
        if (!a) return;
        const s = getUnitTierPrice(a, it.qty) * it.qty;
        sub += s;
        L.push("• " + it.qty + "x " + a.name + " (Color: " + it.color + ") = $" + s);
      });
      const c = cuentasCarrito(sub);
      const z = zonaElegida();
      /* la marca va sin .uy: suelto WhatsApp lo toma como dominio */
      const T = ["Hola *" + MARCA + "*! Soy *" + nombre + "*:", "", L.join("\n"), ""];
      if (ELEC.entrega === "envio") {
        T.push("Entrega: Envío a " + (z ? z.nombre + " = $" + z.costo : "(zona a consultar)"));
        if (ELEC.direccion.trim()) T.push("Dirección: " + ELEC.direccion.trim());
      } else {
        T.push("Entrega: Retiro en el taller");
      }
      T.push("Pago: " + (ELEC.pago === "mp"
        ? "Mercado Pago (recargo " + recargoTarjeta() + "% = $" + c.recargo + ")"
        : "Efectivo o transferencia"));
      T.push("", "*Total: $" + c.total + " UYU*" + (c.aConsultar ? " + el envío" : ""));
      T.push("", PIE_IG);
      const num = sanitizeWhatsAppNumber(state.settings.whatsapp);
      window.open(WA_BASE + num + "?text=" + encodeURIComponent(T.join("\n")), "_blank");
    };
  }

  /* ---------------- el panel del taller: zonas y Mercado Pago ---------------- */

  function cajaZonasHTML() {
    const Z = cfgEnvios().zonas;
    return `
      <div id="anandaEnviosCaja" class="card-dark rounded-2xl p-5 space-y-4">
        <h2 class="text-base font-bold text-white">Envíos y cobros</h2>
        <p class="text-[11px] text-zinc-400 -mt-2">Cargá tus zonas con el costo que le cobrás al cliente. El que retira en el taller no paga nada.</p>
        <div id="anandaZonasLista" class="space-y-2">
          ${Z.length ? Z.map((z, i) => `
            <div class="flex items-center gap-2">
              <input type="text" value="${esc(z.nombre || "")}" oninput="anandaZonaCampo(${i},'nombre',this.value)"
                placeholder="Zona (ej: Montevideo)" class="input-dark flex-1 px-3 py-2 rounded-xl text-xs">
              <input type="number" min="0" value="${n(z.costo)}" oninput="anandaZonaCampo(${i},'costo',this.value)"
                class="input-dark w-28 px-3 py-2 rounded-xl text-xs" placeholder="$">
              <button onclick="anandaZonaBorrar(${i})" class="px-2.5 py-2 rounded-xl bg-rose-950/60 border border-rose-800/60 text-rose-300 text-xs">✕</button>
            </div>`).join("")
            : `<p class="text-[11px] text-zinc-500">Todavía no cargaste ninguna zona. Hasta que cargues una, el cliente solo puede retirar en el taller o pedir el envío a consultar.</p>`}
        </div>
        <button onclick="anandaZonaAgregar()" class="px-3 py-2 rounded-xl bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-bold">+ Agregar zona</button>
        <div class="pt-2 border-t border-zinc-800">
          <label class="block text-[11px] text-zinc-400 mb-1">Tu link de Mercado Pago</label>
          <input id="anandaMpLink" type="text" value="${esc(linkMP())}" placeholder="https://link.mercadopago.com.uy/tunegocio"
            class="input-dark w-full px-3 py-2 rounded-xl text-xs">
          <p class="text-[10px] text-zinc-500 mt-1">Lo creás una sola vez en la app de Mercado Pago: Cobrar → Tu link. El cliente lo abre y pone el monto que le mostramos.</p>
        </div>
        <button onclick="anandaEnviosGuardar()" class="px-5 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar envíos y cobros</button>
      </div>`;
  }

  window.anandaZonaCampo = function (i, campo, v) {
    const Z = cfgEnvios().zonas;
    if (!Z[i]) return;
    Z[i][campo] = campo === "costo" ? Math.max(0, n(v)) : v;
  };
  window.anandaZonaAgregar = function () {
    cfgEnvios().zonas.push({ id: uid("ZON"), nombre: "", costo: 0 });
    pintarEnviosPanel();
  };
  window.anandaZonaBorrar = function (i) {
    cfgEnvios().zonas.splice(i, 1);
    pintarEnviosPanel();
  };
  window.anandaEnviosGuardar = function () {
    const e = cfgEnvios();
    e.zonas = e.zonas.filter(z => String(z.nombre || "").trim());
    e.zonas.forEach(z => { if (!z.id) z.id = uid("ZON"); });
    const L = ((el("anandaMpLink") || {}).value || "").trim();
    if (L && !/^https:\/\//i.test(L)) return aviso("El link tiene que empezar con https://", "⚠️");
    e.mpLink = L;
    persistState();
    pintarEnviosPanel();
    aviso("Envíos y cobros guardados.", "✅");
  };

  function pintarEnviosPanel() {
    const panel = el("panel-workshop");
    if (!panel) return;
    const ya = el("anandaEnviosCaja");
    if (ya) ya.outerHTML = cajaZonasHTML();
    else panel.insertAdjacentHTML("beforeend", cajaZonasHTML());
  }

  const tabEnvios = typeof setAdminTab === "function" ? setAdminTab : null;
  if (tabEnvios) {
    setAdminTab = function (id) {
      const r = tabEnvios.apply(this, arguments);
      try { if (id === "workshop") pintarEnviosPanel(); } catch (e) { console.warn("envios panel:", e); }
      return r;
    };
  }

  /* ---------------- el pedido de WhatsApp trae la entrega y el pago ---------------- */

  const leerWaEnt = leerMensajeWA;
  leerMensajeWA = function (txt) {
    const r = leerWaEnt.apply(this, arguments);
    try {
      const t = String(txt || "").replace(/\r/g, "");
      r.entrega = "local";
      r.zona = ""; r.envio = 0; r.direccion = ""; r.pago = ""; r.recargo = 0;

      const me = t.match(/^\s*Entrega\s*:\s*(.+)$/im);
      if (me) {
        const v = me[1].trim();
        if (/^env[ií]o/i.test(v)) {
          r.entrega = "envio";
          const mz = v.match(/^env[ií]o\s+a\s+(.+?)(?:\s*=\s*\$\s*([\d.,]+))?\s*$/i);
          if (mz) {
            r.zona = mz[1].replace(/\(|\)/g, "").trim();
            r.envio = mz[2] ? n(String(mz[2]).replace(/\./g, "").replace(",", ".")) : 0;
          }
        }
      }
      const md = t.match(/^\s*Direcci[oó]n\s*:\s*(.+)$/im);
      if (md) r.direccion = md[1].trim();

      const mp = t.match(/^\s*Pago\s*:\s*(.+)$/im);
      if (mp) {
        const v = mp[1].trim();
        r.pago = /mercado\s*pago/i.test(v) ? "mp" : "efectivo";
        const mr = v.match(/=\s*\$\s*([\d.,]+)/);
        if (mr) r.recargo = n(String(mr[1]).replace(/\./g, "").replace(",", "."));
      }
    } catch (e) { console.warn("leer entrega WA:", e); }
    return r;
  };

  /* al crear la venta, le paso el envío para que quede en el pedido */
  const crearWaEnt = window.anandaCrearPedidoWA;
  if (typeof crearWaEnt === "function") {
    window.anandaCrearPedidoWA = function () {
      const r = window.__waLeido;
      const antes = nuevaVenta;
      if (r && r.entrega === "envio") {
        nuevaVenta = function (d) {
          d = Object.assign({}, d, {
            entrega: { entrega: "envio", envioCobrado: n(r.envio), envioCosto: 0 }
          });
          const notas = [d.nota, r.direccion ? "Envío a " + (r.zona || "domicilio") + ": " + r.direccion : "",
            r.pago === "mp" ? "Paga con Mercado Pago" : ""].filter(Boolean);
          d.nota = notas.join(" · ") || undefined;
          return antes.call(this, d);
        };
      } else if (r && r.pago === "mp") {
        nuevaVenta = function (d) {
          d = Object.assign({}, d, {
            nota: [d.nota, "Paga con Mercado Pago"].filter(Boolean).join(" · ")
          });
          return antes.call(this, d);
        };
      }
      try { return crearWaEnt.apply(this, arguments); }
      finally { nuevaVenta = antes; }
    };
  }

  /* ======================= clases para descargar ======================= */

  const CLASE_MAX = 25 * 1048576;   // 25 MB

  function clases() {
    if (!state.settings) state.settings = {};
    if (!Array.isArray(state.settings.clases)) state.settings.clases = [];
    return state.settings.clases;
  }

  function clasesVisibles() {
    return clases().filter(c => c && c.url && c.visible !== false);
  }

  function tipoClase(nombre) {
    const e = String(nombre || "").toLowerCase().split(".").pop();
    if (e === "pdf") return { et: "PDF", ico: "📄" };
    if (["jpg", "jpeg", "png", "webp", "gif", "heic"].indexOf(e) >= 0) return { et: e.toUpperCase(), ico: "🖼️" };
    return { et: (e || "archivo").toUpperCase(), ico: "📎" };
  }

  function pesoLindo(b) {
    const k = n(b);
    if (!k) return "";
    return k < 1048576 ? Math.round(k / 1024) + " KB" : (k / 1048576).toFixed(1) + " MB";
  }

  /* ---------- lo que ve el cliente ---------- */

  function esFoto(c) {
    return /^(jpg|jpeg|png|webp|gif|heic)$/i.test(String(c.nombre || "").split(".").pop());
  }

  function idDrive(c) {
    if (c.idDrive) return c.idDrive;
    const m = String(c.url || "").match(/\/d\/([\w\-]+)/) || String(c.url || "").match(/[?&]id=([\w\-]+)/);
    return m ? m[1] : "";
  }

  /* Drive no sirve la foto en el link de ver; para mostrarla hay que pedir la miniatura */
  function fotoClase(c) {
    const id = idDrive(c);
    return id ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w1200" : "";
  }

  /* una por día, igual que las frases y las prácticas */
  function claseDelDia(fecha) {
    const L = clasesVisibles();
    if (!L.length) return null;
    const i = sorteoDelDia(L.length, fecha, 41);
    if (i < 0 || !L[i]) return null;
    const c = L[i];
    return { i: i, total: L.length, id: c.id, titulo: c.titulo || c.nombre,
      nombre: c.nombre, url: c.url, foto: esFoto(c) ? fotoClase(c) : "", peso: c.peso };
  }

  function cajaClasesHTML() {
    const c = claseDelDia();
    if (!c) return "";
    const t = tipoClase(c.nombre);
    const cuerpo = c.foto
      ? `<img src="${esc(c.foto)}" alt="${esc(c.titulo)}" loading="lazy"
           class="w-full h-full object-cover" onerror="anandaClaseSinFoto(this)">`
      : `<div class="w-full h-full flex flex-col items-center justify-center gap-2 px-5 text-center">
           <span class="text-5xl">${t.ico}</span>
           <span class="text-sm font-bold text-zinc-100 leading-snug">${esc(c.titulo)}</span>
           <span class="text-[11px] text-zinc-500">${esc(t.et)}${c.peso ? " · " + esc(pesoLindo(c.peso)) : ""}</span>
         </div>`;
    const otras = clasesVisibles().length - 1;
    return `
      <div id="anandaClases" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-emerald-950/30 via-zinc-900/80 to-zinc-950 border border-emerald-900/40">
        <div class="flex items-center gap-2 mb-2.5">
          <span class="text-[11px] uppercase tracking-wide text-emerald-300/90 font-bold">Prácticas ilustrativas</span>
          ${otras > 0 ? `<button onclick="anandaClasesTodas()" class="ml-auto text-[11px] text-zinc-400 hover:text-zinc-200 font-bold">Ver las ${otras + 1}</button>` : ""}
        </div>
        <p class="text-sm font-bold text-zinc-100 mb-2.5 leading-snug">${esc(c.titulo)}</p>
        <div class="mx-auto w-full max-w-[420px]">
          <div class="w-full aspect-square rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden flex items-center justify-center">
            ${cuerpo}
          </div>
          <div class="flex gap-2 mt-2.5">
            <button onclick="anandaClaseCompartir('${esc(c.id)}')"
              class="flex-1 px-3 py-2 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir</button>
            <a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer"
              class="px-3 py-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[11px] font-bold hover:bg-zinc-700">Bajar</a>
          </div>
          <a id="anandaClaseFirma" href="${IG_YOGA_URL}" target="_blank" rel="noopener noreferrer"
            class="mt-2.5 flex items-center gap-2 rounded-xl bg-zinc-900/60 border border-zinc-800 px-3 py-2 hover:border-purple-700/60 transition">
            <img src="logo-yoga.png?v=1" alt="" class="w-7 h-7 rounded-full object-cover shrink-0">
            <span class="text-[11px] leading-snug text-zinc-300">Las prácticas ilustrativas son de <strong class="text-purple-300">@${IG_YOGA}</strong><br><span class="text-zinc-500">yoga, reiki y meditación en Montevideo</span></span>
          </a>
        </div>
      </div>`;
  }

  window.anandaClaseSinFoto = function (img) {
    try {
      const caja = img.parentElement;
      caja.innerHTML = `<div class="w-full h-full flex flex-col items-center justify-center gap-2 px-5 text-center">
        <span class="text-5xl">🖼️</span>
        <span class="text-[11px] text-zinc-500">Tocá Bajar para verla</span></div>`;
    } catch (e) {}
  };

  window.anandaClaseCompartir = async function (id) {
    const c = clases().find(x => String(x.id) === String(id));
    if (!c) return;
    const txt = [c.titulo || c.nombre, "", "Práctica ilustrativa de Yoga Ananda · Instagram: " + IG_YOGA_URL, c.url].join("\n");
    try {
      if (navigator.share) { await navigator.share({ title: c.titulo || c.nombre, text: txt, url: c.url }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(txt); aviso("Link copiado para compartir", "📋"); }
    catch (e) { window.open(c.url, "_blank"); }
  };

  window.anandaClasesTodas = function () {
    const L = clasesVisibles();
    if (!L.length) return;
    abrirModal("Prácticas ilustrativas", `
      <div class="space-y-2">
        ${L.map(c => {
          const t = tipoClase(c.nombre);
          return `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer"
            class="flex items-center gap-3 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2.5 hover:border-emerald-700/60 transition">
            <span class="text-xl shrink-0">${t.ico}</span>
            <span class="min-w-0">
              <span class="block text-xs font-bold text-zinc-100 truncate">${esc(c.titulo || c.nombre)}</span>
              <span class="block text-[10px] text-zinc-500">${esc(t.et)}${c.peso ? " · " + esc(pesoLindo(c.peso)) : ""} · descargar</span>
            </span>
          </a>`;
        }).join("")}
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  function pintarClasesTienda() {
    const vieja = el("anandaClases");
    if (vieja) vieja.remove();
    const html = cajaClasesHTML();
    if (!html) return;
    const prac = el("anandaPractica");
    if (prac) prac.insertAdjacentHTML("afterend", html);
    else {
      const sec = el("publicStoreView");
      const grid = el("publicGrid");
      if (grid) grid.insertAdjacentHTML("beforebegin", html);
      else if (sec) sec.insertAdjacentHTML("afterbegin", html);
    }
  }

  const tiendaClases = cajaPractica;
  cajaPractica = function () {
    tiendaClases.apply(this, arguments);
    try { pintarClasesTienda(); } catch (e) { console.warn("clases:", e); }
  };

  /* ---------- el panel del taller ---------- */

  function cajaClasesPanelHTML() {
    const L = clases();
    return `
      <div id="anandaClasesPanel" class="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
        <div>
          <h3 class="text-sm font-bold text-white">Clases para descargar</h3>
          <p class="text-[11px] text-zinc-400 mt-0.5">Subí la clase impresa en PDF o foto. Tus clientes la ven en la tienda y la bajan.</p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
          <input id="claseTitulo" type="text" placeholder="Nombre de la clase (ej: Saludo al sol paso a paso)"
            class="input-dark w-full px-3 py-2 rounded-xl text-xs">
          <button onclick="anandaClaseSubir()" id="btnClaseSubir"
            class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold whitespace-nowrap">Subir la clase</button>
        </div>
        <input id="claseArchivo" type="file" accept=".pdf,application/pdf,image/*"
          class="input-dark w-full px-3 py-2 rounded-xl text-xs">
        <p class="text-[10px] text-zinc-500">PDF, JPG, PNG o WEBP. Hasta 25 MB. Se guarda en tu Drive, no adentro de la app.</p>
        <div class="space-y-2 pt-1">
          ${L.length ? L.map((c, i) => {
            const t = tipoClase(c.nombre);
            return `<div class="flex items-center gap-2 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2">
              <span class="text-lg shrink-0">${t.ico}</span>
              <div class="min-w-0 flex-1">
                <p class="text-xs font-bold text-zinc-100 truncate">${esc(c.titulo || c.nombre)}</p>
                <p class="text-[10px] text-zinc-500 truncate">${esc(t.et)}${c.peso ? " · " + esc(pesoLindo(c.peso)) : ""}${c.fecha ? " · " + esc(c.fecha) : ""}</p>
              </div>
              <a href="${esc(c.url || "#")}" target="_blank" rel="noopener noreferrer"
                class="px-2 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 text-[10px] font-bold">Ver</a>
              <button onclick="anandaClaseVer(${i})"
                class="px-2 py-1.5 rounded-lg text-[10px] font-bold ${c.visible === false ? "bg-zinc-800 text-zinc-500" : "bg-emerald-900/50 text-emerald-200"}">${c.visible === false ? "Oculta" : "En la tienda"}</button>
              <button onclick="anandaClaseBorrar(${i})"
                class="px-2 py-1.5 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-300 text-[10px] font-bold">✕</button>
            </div>`;
          }).join("")
            : `<p class="text-[11px] text-zinc-500">Todavía no subiste ninguna clase.</p>`}
        </div>
      </div>`;
  }

  /* el botón de "elegir archivo" tiene ancho propio y en el celular se sale */
  function estiloClases() {
    if (el("anandaEstiloClases")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloClases";
    s.textContent = "#anandaClasesPanel input[type=file]{width:100%;max-width:100%;"
      + "box-sizing:border-box;overflow:hidden}";
    document.head.appendChild(s);
  }

  function pintarClasesPanel() {
    const panel = el("panel-yoga");
    if (!panel) return;
    estiloClases();
    const ya = el("anandaClasesPanel");
    if (ya) ya.outerHTML = cajaClasesPanelHTML();
    else panel.insertAdjacentHTML("beforeend", cajaClasesPanelHTML());
  }

  /* los botones y la carga arriba: las listas de abajo crecen y molestan */
  function ordenarYoga() {
    const panel = el("panel-yoga");
    if (!panel) return;
    const hijos = [].slice.call(panel.children);
    const fila = hijos.find(d => d.querySelector && d.querySelector('button[onclick*="anandaPracticaRestaurar"]'));
    if (!fila) return;

    if (!fila.querySelector("[data-acc]")) {
      fila.insertAdjacentHTML("afterbegin", `
        <button data-acc="practica" onclick="anandaPracticaEditar('')"
          class="px-3 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">+ Práctica</button>
        <button data-acc="frase" onclick="anandaFraseEditar('')"
          class="px-3 py-2 rounded-xl bg-purple-900/50 border border-purple-700/60 text-purple-100 text-xs font-bold hover:bg-purple-900/80">+ Frase</button>
        <button data-acc="clase" onclick="anandaIrAClases()"
          class="px-3 py-2 rounded-xl bg-emerald-900/50 border border-emerald-700/60 text-emerald-100 text-xs font-bold hover:bg-emerald-900/80">+ Clase en PDF o foto</button>
`);
    }
    fila.className = "flex flex-wrap gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-2.5";

    /* arriba de todo: los botones, después la carga de clases, y last las listas */
    panel.insertBefore(fila, panel.firstChild);
    let ref = fila;
    /* el cuadro de Instagram quedaba al final, detrás de toda la lista */
    const po = el("anandaBtnPosteo");
    if (po) { panel.insertBefore(po, ref.nextSibling); ref = po; }
    const cl = el("anandaClasesPanel");
    if (cl) panel.insertBefore(cl, ref.nextSibling);
  }

  window.anandaIrAClases = function () {
    const c = el("anandaClasesPanel");
    if (!c) return;
    c.scrollIntoView({ behavior: "smooth", block: "center" });
    const f = el("claseArchivo");
    if (f) setTimeout(() => { try { f.focus(); } catch (e) {} }, 350);
  };

  const yogaClases = pintarYoga;
  pintarYoga = function () {
    yogaClases.apply(this, arguments);
    try { pintarClasesPanel(); } catch (e) { console.warn("panel clases:", e); }
    try { ordenarYoga(); } catch (e) { console.warn("orden yoga:", e); }
  };

  function leerArchivo(file) {
    return new Promise(resolve => {
      const r = new FileReader();
      r.onerror = () => resolve("");
      r.onload = e => resolve(String(e.target.result || ""));
      r.readAsDataURL(file);
    });
  }

  window.anandaClaseSubir = async function () {
    const inp = el("claseArchivo");
    const file = inp && inp.files && inp.files[0];
    if (!file) return aviso("Elegí el archivo de la clase.", "⚠️");
    if (file.size > CLASE_MAX) return aviso("El archivo pesa más de 25 MB. Probá con uno más liviano.", "⚠️");
    if (typeof hasGas === "function" && !hasGas())
      return aviso("Necesitás estar conectado para subir la clase.", "⚠️");
    if (!adminToken) return aviso("Entrá al taller para subir la clase.", "⚠️");

    const btn = el("btnClaseSubir");
    const antes = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "Subiendo…"; }
    try {
      const dataUrl = await leerArchivo(file);
      if (!dataUrl) return aviso("No pude leer el archivo.", "⚠️");
      const limpio = String(file.name).replace(/[^\w.\-]+/g, "_");
      const nombre = "clase_" + Date.now() + "_" + limpio;
      const b64 = dataUrl.split(",")[1];
      /* la carpeta propia "Clases_de_Yoga", con el tipo de archivo correcto;
         si el backend todavía no la tiene, cae en la subida de siempre */
      let res = null;
      try {
        res = await gas("subirClaseADrive", adminToken, nombre, b64,
          file.type || "application/octet-stream");
      } catch (e) { res = null; }
      if (!res || !res.ok || !res.url) {
        if (res && res.expired) return aviso("Se venció la sesión. Entrá de nuevo al taller.", "⚠️");
        try { res = await gas("subirArchivo3MFADrive", adminToken, nombre, b64); }
        catch (e) { res = null; }
      }
      if (!res || !res.ok || !res.url)
        return aviso("Drive no aceptó el archivo: " + ((res && res.error) || "error"), "⚠️");
      clases().unshift({
        id: uid("CLA"),
        titulo: ((el("claseTitulo") || {}).value || "").trim() || file.name,
        nombre: file.name, url: res.url, idDrive: res.id || "", peso: file.size,
        fecha: localDateStr(), visible: true
      });
      if (el("claseTitulo")) el("claseTitulo").value = "";
      inp.value = "";
      persistState();
      pintarClasesPanel();
      pintarClasesTienda();
      aviso("Clase subida. Ya la pueden descargar.", "🪷");
    } catch (e) {
      aviso("No se pudo subir: " + (e && e.message ? e.message : e), "⚠️");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = antes || "Subir la clase"; }
    }
  };

  window.anandaClaseVer = function (i) {
    const L = clases();
    if (!L[i]) return;
    L[i].visible = L[i].visible === false;
    persistState();
    pintarClasesPanel();
    pintarClasesTienda();
  };

  window.anandaClaseBorrar = function (i) {
    const L = clases();
    if (!L[i]) return;
    if (typeof confirmTwice === "function" && !confirmTwice("clase-" + (L[i].id || i),
      'sacar la clase "' + (L[i].titulo || L[i].nombre) + '"')) return;
    L.splice(i, 1);
    persistState();
    pintarClasesPanel();
    pintarClasesTienda();
    aviso("Clase sacada de la lista. El archivo sigue en tu Drive.", "🗑️");
  };

  /* ======================= bajar una copia del código ======================= */

  const ARCHIVOS_APP = [
    "index.html", "taller.js", "lookup.js", "catalogo.js",
    "sw.js", "manifest.webmanifest",
    "logo.png", "logo-yoga.png", "logo-profe.png",
    "icon-192.png", "icon-512.png", "icon-maskable-512.png"
  ];

  /* tabla de CRC32, la que pide el formato zip */
  let TABLA_CRC = null;
  function tablaCRC() {
    if (TABLA_CRC) return TABLA_CRC;
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    TABLA_CRC = t;
    return t;
  }

  function crc32(bytes) {
    const t = tablaCRC();
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* arma un .zip sin comprimir: no necesita ninguna librería de afuera */
  function armarZip(entradas) {
    const partes = [], central = [];
    let pos = 0;
    const txt = new TextEncoder();
    const u16 = v => [v & 0xFF, (v >>> 8) & 0xFF];
    const u32 = v => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];

    entradas.forEach(e => {
      const nom = txt.encode(e.nombre);
      const c = crc32(e.datos);
      const cab = [].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(c), u32(e.datos.length), u32(e.datos.length), u16(nom.length), u16(0));
      partes.push(new Uint8Array(cab), nom, e.datos);
      central.push({ nom: nom, crc: c, largo: e.datos.length, pos: pos });
      pos += cab.length + nom.length + e.datos.length;
    });

    const dir = [];
    central.forEach(e => {
      const cab = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(e.crc), u32(e.largo), u32(e.largo),
        u16(e.nom.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(e.pos));
      dir.push(new Uint8Array(cab), e.nom);
    });
    let largoDir = 0;
    dir.forEach(d => { largoDir += d.length; });
    const fin = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0),
      u16(central.length), u16(central.length), u32(largoDir), u32(pos), u16(0)));

    let total = pos + largoDir + fin.length;
    const out = new Uint8Array(total);
    let o = 0;
    partes.concat(dir, [fin]).forEach(p => { out.set(p, o); o += p.length; });
    return out;
  }

  window.anandaBajarCodigo = async function () {
    const btn = el("btnBajarCodigo");
    const antes = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "Juntando los archivos…"; }
    const entradas = [], faltan = [];
    try {
      for (const nombre of ARCHIVOS_APP) {
        try {
          const r = await fetch(nombre + "?copia=" + Date.now(), { cache: "no-store" });
          if (!r.ok) { faltan.push(nombre); continue; }
          const b = new Uint8Array(await r.arrayBuffer());
          if (!b.length) { faltan.push(nombre); continue; }
          entradas.push({ nombre: nombre, datos: b });
        } catch (e) { faltan.push(nombre); }
      }
      if (!entradas.length) return aviso("No pude leer ningún archivo.", "⚠️");

      /* una hoja con lo que no se puede bajar de acá */
      const leeme = [
        "Copia del código de Creaciones Ananda.uy",
        "Bajada el " + localDateStr(),
        "",
        "Archivos incluidos:",
        entradas.map(e => "  - " + e.nombre + " (" + pesoLindo(e.datos.length) + ")").join("\n"),
        "",
        faltan.length ? "No estaban en el servidor: " + faltan.join(", ") : "",
        "",
        "LO QUE NO ESTÁ EN ESTA COPIA",
        "El Código.gs de Google Apps Script no se puede bajar desde acá: vive en tu",
        "cuenta de Google y no es público. Para guardarlo, abrí tu proyecto en",
        "script.google.com, copiá el contenido de Código.gs y pegalo en un archivo",
        "al lado de este.",
        "",
        "Tus datos (artículos, stock, ventas, prácticas) tampoco están acá: se",
        "guardan en tu Drive y la app ya hace respaldos en la carpeta Respaldos.",
        "",
        "CÓMO VOLVER ATRÁS CON ESTA COPIA",
        "Entrá a github.com/creacionesanandauy/ananda3d, tocá Add file, Upload files,",
        "arrastrá los archivos de esta carpeta y confirmá. En unos minutos la página",
        "queda como estaba el día que bajaste esta copia."
      ].join("\n");
      entradas.unshift({ nombre: "LEEME.txt", datos: new TextEncoder().encode(leeme) });

      const zip = armarZip(entradas);
      const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "ananda3d-codigo-" + localDateStr() + ".zip";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      aviso("Copia bajada: " + entradas.length + " archivos.", "💾");
    } catch (e) {
      aviso("No se pudo armar la copia: " + (e && e.message ? e.message : e), "⚠️");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = antes || "Bajar una copia del código"; }
    }
  };

  function cajaCopiaHTML() {
    return `
      <div id="anandaCopiaCodigo" class="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
        <div>
          <h3 class="text-sm font-bold text-white">Copia de seguridad del código</h3>
          <p class="text-[11px] text-zinc-400 mt-0.5">Te baja un .zip con todos los archivos de la app como están publicados ahora. Guardalo cada tanto: si algo se rompe, con eso volvés atrás.</p>
        </div>
        <button id="btnBajarCodigo" onclick="anandaBajarCodigo()"
          class="px-4 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Bajar una copia del código</button>
        <p class="text-[10px] text-zinc-500">No incluye el Código.gs de Apps Script (vive en tu cuenta de Google) ni tus datos (ésos ya se respaldan solos en Drive). Adentro del zip va un LEEME con los pasos para restaurar.</p>
      </div>`;
  }

  function pintarCopiaCodigo() {
    const panel = el("panel-seg");
    if (!panel) return;
    const ya = el("anandaCopiaCodigo");
    if (ya) ya.outerHTML = cajaCopiaHTML();
    else panel.insertAdjacentHTML("beforeend", cajaCopiaHTML());
  }

  const segCopia = pintarSeguridad;
  pintarSeguridad = function () {
    segCopia.apply(this, arguments);
    try { pintarCopiaCodigo(); } catch (e) { console.warn("copia codigo:", e); }
  };

  /* ======================= semáforo de bobinas y fotos ======================= */

  const GR_BOBINA = 1000;          // una bobina = 1 kg
  const PUNTO_BOB = { verde: "🟢", amarillo: "🟡", rojo: "🔴" };

  function bobinasDe(g) { return n(g) / GR_BOBINA; }

  /* verde 2 o más · amarillo menos de 2 · rojo media bobina o menos */
  function nivelBobina(g) {
    const b = bobinasDe(g);
    if (b >= 2) return "verde";
    if (b > 0.5) return "amarillo";
    return "rojo";
  }

  function bobinasTexto(g) {
    const b = bobinasDe(g);
    if (b >= 1) return b.toFixed(b % 1 ? 1 : 0).replace(".", ",") + (b >= 2 ? " bobinas" : " bobina");
    if (b <= 0) return "sin stock";
    return "media bobina o menos";
  }

  const COLOR_BOB = {
    verde: { pastilla: "bg-emerald-900/50 border-emerald-600/70 text-emerald-200", barra: "bg-emerald-500" },
    amarillo: { pastilla: "bg-amber-900/50 border-amber-600/70 text-amber-200", barra: "bg-amber-500" },
    rojo: { pastilla: "bg-rose-900/50 border-rose-600/70 text-rose-200", barra: "bg-rose-500" }
  };

  /* el punto de color viaja con el nombre: aparece en la calculadora y donde se elija */
  const etiqBob = typeof filamentLabel === "function" ? filamentLabel : null;
  if (etiqBob) {
    filamentLabel = function (f) {
      const base = etiqBob.apply(this, arguments);
      if (!f) return base;
      return PUNTO_BOB[nivelBobina(f.remainingGrams)] + " " + base;
    };
  }

  /* ---------- la tarjeta del stock: foto y semáforo ---------- */

  /* lo que ya saliste de cada bobina, separado entre piezas y fallas */
  function gastoBobina(f) {
    const ini = n(f.initialGrams) || 1000;
    const gastado = Math.max(0, ini - n(f.remainingGrams));
    const nombre = [f.brand, f.type, f.color].filter(Boolean).join(" ");
    let enFallas = 0;
    fallas().forEach(x => {
      const mismo = x.filId ? String(x.filId) === String(f.id)
        : (x.bobina && nombre && String(x.bobina).trim() === nombre);
      if (mismo) enFallas += n(x.gramos);
    });
    enFallas = Math.min(enFallas, gastado);
    return { gastado: Math.round(gastado), fallas: Math.round(enFallas),
      piezas: Math.round(gastado - enFallas) };
  }

  const DEGRADE = {
    verde: "linear-gradient(90deg,#065f46 0%,#10b981 55%,#34d399 100%)",
    amarillo: "linear-gradient(90deg,#92400e 0%,#f59e0b 60%,#fbbf24 100%)",
    rojo: "linear-gradient(90deg,#7f1d1d 0%,#ef4444 60%,#f87171 100%)"
  };

  /* la barra mide contra las 2 bobinas: llena y verde en 2, por la mitad y
     amarilla en 1, un cuarto y roja en media */
  function barraBobinaHTML(f) {
    const niv = nivelBobina(f.remainingGrams);
    const b = bobinasDe(f.remainingGrams);
    const ancho = Math.max(b > 0 ? 3 : 0, Math.min(100, (b / 2) * 100));
    const g = gastoBobina(f);
    return `
      <div class="anandaBarraBob space-y-1">
        <div class="relative w-full h-3 rounded-full bg-zinc-800 overflow-hidden">
          <div class="h-full rounded-full transition-all" style="width:${ancho}%;background:${DEGRADE[niv]}"></div>
          <span class="absolute inset-y-0 w-px bg-zinc-950/70" style="left:25%"></span>
          <span class="absolute inset-y-0 w-px bg-zinc-950/70" style="left:50%"></span>
        </div>
        <div class="flex justify-between text-[9px] text-zinc-600">
          <span>0</span><span>½</span><span>1 bobina</span><span>2 ✓</span>
        </div>
        ${g.gastado > 0 ? `<p class="text-[10px] text-zinc-500">Ya usaste <strong class="text-zinc-300">${g.gastado} g</strong>${g.fallas > 0 ? `: ${g.piezas} g en piezas y <span class="text-rose-400">${g.fallas} g en fallas</span>` : " en piezas"}</p>` : ""}
      </div>`;
  }


  function adornarBobinas() {
    const grid = el("filamentsGrid");
    if (!grid) return;
    const L = state.filaments || [];
    [].slice.call(grid.children).forEach((card, i) => {
      const f = L[i];
      if (!f || card.querySelector(".anandaBob")) return;
      const niv = nivelBobina(f.remainingGrams);
      const c = COLOR_BOB[niv];
      const foto = String(f.photo || "").trim();
      /* la tarjeta ya muestra la foto grande: no la repito, solo la hago tocable */
      const grande = card.querySelector("img.fil-foto");
      if (foto && grande) {
        grande.style.cursor = "pointer";
        grande.title = "Tocá para cambiar la foto";
        grande.setAttribute("onclick", "anandaFotoBobina('" + esc(f.id) + "')");
      }
      const cuerpo = foto
        ? `<img src="${esc(foto)}" alt="${esc(f.color || "")}" loading="lazy"
             class="w-full h-full object-cover" onerror="anandaBobSinFoto(this)">`
        : `<span class="text-[10px] text-zinc-600 text-center px-1 leading-tight">sin foto</span>`;
      card.insertAdjacentHTML("afterbegin", `
        <div class="anandaBob flex items-start gap-3">
          ${foto && grande ? "" : `<button onclick="anandaFotoBobina('${esc(f.id)}')" title="Poner o cambiar la foto"
            class="w-16 h-16 shrink-0 rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden flex items-center justify-center hover:border-purple-600/70">
            ${cuerpo}
          </button>`}
          <div class="min-w-0 flex-1">
            <span class="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-bold ${c.pastilla}">
              ${PUNTO_BOB[niv]} ${esc(bobinasTexto(f.remainingGrams))}
            </span>
            <p class="text-[10px] text-zinc-500 mt-1">${niv === "verde" ? "Te alcanza" : niv === "amarillo" ? "Conviene reponer" : "Comprá ya"}</p>
          </div>
        </div>`);

      /* la barra vieja medía contra lo que traía la bobina; ahora mide contra las 2 */
      const vieja = card.querySelector(".bg-zinc-800.h-2");
      if (vieja) vieja.outerHTML = barraBobinaHTML(f);
    });
  }

  window.anandaBobSinFoto = function (img) {
    try {
      img.parentElement.innerHTML = '<span class="text-[10px] text-zinc-600 text-center px-1 leading-tight">sin foto</span>';
    } catch (e) {}
  };

  window.anandaFotoBobina = function (id) {
    const f = (state.filaments || []).find(x => String(x.id) === String(id));
    if (!f) return;
    if (!esTaller()) return;
    let inp = el("anandaFotoBobInput");
    if (!inp) {
      document.body.insertAdjacentHTML("beforeend",
        '<input id="anandaFotoBobInput" type="file" accept="image/*" capture="environment" class="hidden">');
      inp = el("anandaFotoBobInput");
    }
    inp.value = "";
    inp.onchange = async function () {
      const file = inp.files && inp.files[0];
      if (!file) return;
      aviso("Subiendo la foto…", "⏳");
      try {
        const url = await uploadImage(file, "bobina_" + (f.brand || "") + "_" + (f.color || ""));
        if (!url) return aviso("No se pudo subir la foto.", "⚠️");
        f.photo = url;
        persistState();
        renderStockTab();
        aviso("Foto guardada.", "📷");
      } catch (e) {
        aviso("No se pudo subir la foto: " + (e && e.message ? e.message : e), "⚠️");
      }
    };
    inp.click();
  };

  const stockBob = typeof renderStockTab === "function" ? renderStockTab : null;
  if (stockBob) {
    renderStockTab = function () {
      const r = stockBob.apply(this, arguments);
      try { adornarBobinas(); } catch (e) { console.warn("semáforo bobinas:", e); }
      try { pintarSugeridos(); } catch (e) { console.warn("sugeridos:", e); }
      return r;
    };
  }

  /* ---------- lo que conviene comprar ---------- */

  function claveBob(f) {
    return [f.brand || "", f.type || "", f.variant || "", f.color || ""]
      .map(x => String(x).trim()).join(" · ");
  }

  function sugeridos() {
    const M = {};
    (state.filaments || []).forEach(f => {
      const k = claveBob(f);
      if (!M[k]) M[k] = { clave: k, brand: f.brand, type: f.type, variant: f.variant,
        color: f.color, hex: f.hex, gramos: 0, bobinas: 0, precio: 0, foto: "" };
      M[k].gramos += n(f.remainingGrams);
      M[k].bobinas += 1;
      if (n(f.price) > 0) M[k].precio = n(f.price);
      if (!M[k].foto && f.photo) M[k].foto = f.photo;
    });
    return Object.keys(M).map(k => M[k])
      .map(x => {
        const b = bobinasDe(x.gramos);
        const faltan = Math.max(0, Math.ceil(2 - b));
        return Object.assign(x, { enBobinas: b, nivel: nivelBobina(x.gramos), comprar: faltan });
      })
      .filter(x => x.comprar > 0)
      .sort((a, b) => a.enBobinas - b.enBobinas);
  }

  function cajaSugeridosHTML() {
    const L = sugeridos();
    const total = L.reduce((s, x) => s + x.comprar * n(x.precio), 0);
    return `
      <div id="anandaSugeridos" class="card-dark rounded-2xl p-5 space-y-3">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-bold text-white">Para comprar</h2>
            <p class="text-[11px] text-zinc-400 mt-0.5">De los filamentos que ya usás, los que bajaron de 2 bobinas. La idea es no quedarte nunca abajo de dos.</p>
          </div>
          ${L.length ? `<button onclick="anandaCopiarSugeridos()" class="shrink-0 px-3 py-2 rounded-xl bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-bold">Copiar la lista</button>` : ""}
        </div>
        ${L.length ? `
        <div class="space-y-2">
          ${L.map(x => {
            const c = COLOR_BOB[x.nivel];
            return `<div class="flex items-center gap-3 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2.5">
              <span class="w-4 h-4 rounded-full border border-white/30 shrink-0" style="background:${esc(x.hex || "#52525b")}"></span>
              <div class="min-w-0 flex-1">
                <p class="text-xs font-bold text-zinc-100 truncate">${esc(x.clave)}</p>
                <p class="text-[10px] text-zinc-500">Tenés ${esc(bobinasTexto(x.gramos))}${x.precio ? " · última compra $" + x.precio : ""}</p>
              </div>
              <span class="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold ${c.pastilla}">
                ${PUNTO_BOB[x.nivel]} comprar ${x.comprar}
              </span>
            </div>`;
          }).join("")}
        </div>
        ${total > 0 ? `<p class="text-[11px] text-zinc-400">Si comprás todo a los últimos precios que pagaste, son unos <strong class="text-zinc-200">${pesos(Math.round(total))}</strong>. Es una referencia, no un presupuesto.</p>` : ""}
        ` : `<p class="text-xs text-emerald-300">Estás bien de todo: tenés 2 bobinas o más de cada filamento. 🟢</p>`}
      </div>`;
  }

  window.anandaCopiarSugeridos = async function () {
    const L = sugeridos();
    if (!L.length) return;
    const t = ["Compra de filamento — " + localDateStr(), ""]
      .concat(L.map(x => "• " + x.comprar + "x " + x.clave + "  (tengo " + bobinasTexto(x.gramos) + ")"))
      .join("\n");
    try { await navigator.clipboard.writeText(t); aviso("Lista copiada.", "📋"); }
    catch (e) { aviso("No pude copiar la lista.", "⚠️"); }
  };

  function pintarSugeridos() {
    const panel = el("panel-orders");
    if (!panel) return;
    const ya = el("anandaSugeridos");
    if (ya) ya.outerHTML = cajaSugeridosHTML();
    else panel.insertAdjacentHTML("afterbegin", cajaSugeridosHTML());
  }

  const tabBob = typeof setAdminTab === "function" ? setAdminTab : null;
  if (tabBob) {
    setAdminTab = function (id) {
      const r = tabBob.apply(this, arguments);
      try {
        if (id === "orders") pintarSugeridos();
        if (id === "stock") adornarBobinas();
      } catch (e) { console.warn("bobinas:", e); }
      return r;
    };
  }

  /* corre una sola vez, cuando entrás al taller y hay estado de verdad */
  let yendoWA = false;
  const refrescoWA = typeof refreshAllUI === "function" ? refreshAllUI : null;
  if (refrescoWA) {
    refreshAllUI = function () {
      const r = refrescoWA.apply(this, arguments);
      if (!yendoWA && esTaller()) {
        yendoWA = true;
        try { sumarPracticasWA(); } catch (e) { console.warn(e); }
        try { if (typeof pintarYoga === "function") pintarYoga(); } catch (e) {}
        yendoWA = false;
      }
      return r;
    };
  }

  /* ======================= kriyas ilustrados =======================
     La lámina de un kriya: una imagen con todo el detalle del movimiento,
     más su texto. El cliente ve SOLO la imagen; en el taller va la imagen
     con el texto debajo. Una por día, sorteada igual que la frase y la
     práctica, así cuando haya muchas van rotando solas. */

  const KRIYA_MAX = 25 * 1024 * 1024;

  function kriyas() {
    if (!state.settings) state.settings = {};
    if (!Array.isArray(state.settings.kriyas)) state.settings.kriyas = [];
    return state.settings.kriyas;
  }

  function kriyasVisibles() {
    return kriyas().filter(k => k && k.url && k.visible !== false);
  }

  /* Drive sirve la miniatura al ancho que le pidas. La lámina es de 1080 de
     ancho pero muy alta, así que en la tarjeta alcanza con 600: baja en la
     mitad de tiempo. La grande se pide recién al abrirla. */
  function fotoKriya(k, ancho) {
    const id = idDrive(k);
    return id ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + (ancho || 600) : "";
  }

  /* la del día. Sal propia (59) para que no caiga siempre junto a la misma
     frase ni a la misma práctica. */
  function kriyaDelDia(fecha) {
    const L = kriyasVisibles();
    if (!L.length) return null;
    const i = sorteoDelDia(L.length, fecha, 59);
    if (i < 0 || !L[i]) return null;
    const k = L[i];
    return { i: i, total: L.length, id: k.id, titulo: k.titulo || k.nombre,
      nombre: k.nombre, url: k.url, texto: k.texto || "",
      foto: fotoKriya(k), peso: k.peso };
  }

  function textoKriyaWA(k) {
    if (!k) return "";
    const L = [k.titulo];
    if (String(k.texto || "").trim()) L.push("", String(k.texto).trim());
    L.push("", "Kriya de Yoga Ananda · Instagram: " + IG_YOGA_URL, k.url);
    return L.join("\n");
  }

  /* ---------- lo que se ve en la tienda ---------- */

  function cajaKriyaHTML() {
    const k = kriyaDelDia();
    if (!k) return "";
    const soy = typeof soyYo === "function" && soyYo();
    const otras = kriyasVisibles().length - 1;
    /* la lámina es muy alta: en la tarjeta se ve sólo el arranque, para que
       el cliente llegue cómodo al catálogo. El botón la abre entera. */
    const cuerpo = k.foto
      ? `<div class="anandaKriyaCargando absolute inset-0 flex items-center justify-center">
           <span class="text-[11px] text-zinc-500">armando la lámina…</span>
         </div>
         <img src="${esc(k.foto)}" alt="${esc(k.titulo)}" decoding="async" fetchpriority="high"
           class="relative w-full h-full object-cover object-top"
           onload="anandaKriyaLista(this)" onerror="anandaKriyaSinFoto(this)">
         <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-zinc-950/90 to-transparent"></div>`
      : `<div class="w-full h-full flex flex-col items-center justify-center gap-2 px-5 text-center">
           <span class="text-5xl">🪷</span>
           <span class="text-sm font-bold text-zinc-100 leading-snug">${esc(k.titulo)}</span>
         </div>`;
    /* el texto: escondido para el cliente (lo lee Google y el lector de
       pantalla), a la vista cuando soy yo */
    const texto = String(k.texto || "").trim();
    const bloque = texto
      ? (soy
        ? `<div class="mt-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2.5">
             <p class="text-[10px] uppercase tracking-wide text-purple-300/80 font-bold mb-1">El texto (solo lo ves vos)</p>
             <p class="text-[11px] leading-relaxed text-zinc-300 whitespace-pre-line">${esc(texto)}</p>
           </div>`
        : `<div class="anandaOculto">${esc(k.titulo + "\n" + texto)}</div>`)
      : "";
    return `
      <div id="anandaKriya" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-purple-950/30 via-zinc-900/80 to-zinc-950 border border-purple-900/40">
        <div class="flex items-center gap-2 mb-2.5">
          <span class="text-[11px] uppercase tracking-wide text-purple-300/90 font-bold">Kriya del día</span>
          ${otras > 0 ? `<button onclick="anandaKriyasTodos()" class="ml-auto text-[11px] text-zinc-400 hover:text-zinc-200 font-bold">Ver los ${otras + 1}</button>` : ""}
        </div>
        <div class="mx-auto w-full max-w-[420px]">
          <div class="relative w-full aspect-square rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
            ${cuerpo}
          </div>
          ${k.foto ? `<button onclick="anandaKriyaVer('${esc(k.id)}')"
            class="w-full mt-2.5 px-3 py-2 rounded-xl bg-purple-900/60 border border-purple-700/60 text-purple-100 text-[11px] font-bold hover:bg-purple-900">Ver la lámina completa</button>` : ""}
          ${bloque}
          <div class="flex gap-2 mt-2.5">
            <button onclick="anandaKriyaCompartir('${esc(k.id)}')"
              class="flex-1 px-3 py-2 rounded-xl bg-purple-900/40 border border-purple-700/60 text-purple-200 text-[11px] font-bold hover:bg-purple-900/70">Compartir</button>
            ${soy ? `<a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer"
              class="px-3 py-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[11px] font-bold hover:bg-zinc-700" title="Solo lo ves vos">Bajar</a>` : ""}
          </div>
          <a href="${IG_YOGA_URL}" target="_blank" rel="noopener noreferrer"
            class="mt-2.5 flex items-center gap-2 rounded-xl bg-zinc-900/60 border border-zinc-800 px-3 py-2 hover:border-purple-700/60 transition">
            <img src="logo-yoga.png?v=1" alt="" class="w-7 h-7 rounded-full object-cover shrink-0">
            <span class="text-[11px] leading-snug text-zinc-300">Las prácticas son de <strong class="text-purple-300">@${IG_YOGA}</strong><br><span class="text-zinc-500">yoga, reiki y meditación en Montevideo</span></span>
          </a>
        </div>
      </div>`;
  }

  window.anandaKriyaLista = function (img) {
    try {
      const c = img.parentElement.querySelector(".anandaKriyaCargando");
      if (c) c.remove();
    } catch (e) {}
  };

  window.anandaKriyaSinFoto = function (img) {
    try {
      img.parentElement.innerHTML =
        `<div class="w-full aspect-square flex flex-col items-center justify-center gap-2 px-5 text-center">
           <span class="text-5xl">🪷</span>
           <span class="text-[11px] text-zinc-500">Tocá Bajar para verla</span></div>`;
    } catch (e) {}
  };

  window.anandaKriyaVer = function (id) {
    const k = kriyas().find(x => String(x.id) === String(id));
    if (!k) return;
    const f = fotoKriya(k, 1400);
    if (!f) return window.open(k.url, "_blank");
    const soy = typeof soyYo === "function" && soyYo();
    abrirModal(k.titulo || k.nombre,
      `<div class="max-h-[72vh] overflow-y-auto rounded-xl bg-zinc-950">
         <img src="${esc(f)}" alt="${esc(k.titulo || k.nombre)}" class="w-full h-auto block">
       </div>`,
      `<button onclick="anandaKriyaCompartir('${esc(k.id)}')"
         class="px-3 py-2 rounded-xl bg-purple-900/50 border border-purple-700/60 text-purple-100 text-xs font-bold">Compartir</button>
       ${soy ? `<a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer"
         class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold">Bajar</a>` : ""}
       <button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  window.anandaKriyaCompartir = async function (id) {
    const k = kriyas().find(x => String(x.id) === String(id));
    if (!k) return;
    const txt = textoKriyaWA(k);
    try {
      if (navigator.share) { await navigator.share({ title: k.titulo || k.nombre, text: txt, url: k.url }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(txt); aviso("Texto copiado para compartir", "📋"); }
    catch (e) { window.open(k.url, "_blank"); }
  };

  window.anandaKriyasTodos = function () {
    const L = kriyasVisibles();
    if (!L.length) return;
    abrirModal("Kriyas ilustrados", `
      <div class="space-y-2">
        ${L.map(k => `<a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer"
            class="flex items-center gap-3 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2.5 hover:border-purple-700/60 transition">
            <span class="text-xl shrink-0">🪷</span>
            <span class="min-w-0">
              <span class="block text-xs font-bold text-zinc-100 truncate">${esc(k.titulo || k.nombre)}</span>
              <span class="block text-[10px] text-zinc-500">${k.peso ? esc(pesoLindo(k.peso)) + " · " : ""}abrir la lámina</span>
            </span>
          </a>`).join("")}
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  /* va debajo de la práctica; si están las prácticas ilustrativas, abajo de ellas */
  function pintarKriyaTienda() {
    /* sin este estilo el texto "escondido" se ve igual */
    try { estiloOculto(); } catch (e) {}
    const vieja = el("anandaKriya");
    if (vieja) vieja.remove();
    const html = cajaKriyaHTML();
    if (!html) return;
    const ref = el("anandaClases") || el("anandaPractica");
    if (ref) return ref.insertAdjacentHTML("afterend", html);
    const grid = el("publicGrid");
    if (grid) return grid.insertAdjacentHTML("beforebegin", html);
    const sec = el("publicStoreView");
    if (sec) sec.insertAdjacentHTML("afterbegin", html);
  }

  const tiendaKriya = cajaPractica;
  cajaPractica = function () {
    tiendaKriya.apply(this, arguments);
    try { pintarKriyaTienda(); } catch (e) { console.warn("kriya:", e); }
  };

  /* ---------- traer los kriyas y las clases para el cliente ----------
     obtenerDatosPublicos sólo manda el whatsapp, así que el cliente nunca
     recibía ni los kriyas ni las clases. Se piden aparte, una sola vez. */

  let yogaListo = false;    /* ya llegaron */
  let yogaEnCurso = false;  /* se están pidiendo ahora */
  let yogaPub = null;       /* la copia, que el sync de la tienda no pisa */

  /* Apps Script tarda unos 2 segundos en contestar, y recién ahí la app sabe
     qué imagen pedirle a Drive. En el celular eso son 3 ó 4 segundos de
     recuadro vacío, y la gente no espera. Así que la última respuesta queda
     guardada en el teléfono: al volver a entrar, la lámina aparece de una y
     la versión fresca se pide por atrás. */
  const YOGA_CACHE = "ananda_yoga_pub_v1";

  function leerYogaGuardado() {
    try {
      const crudo = localStorage.getItem(YOGA_CACHE);
      if (!crudo) return null;
      const d = JSON.parse(crudo);
      if (!d || typeof d !== "object") return null;
      return { kriyas: Array.isArray(d.kriyas) ? d.kriyas : [],
               clases: Array.isArray(d.clases) ? d.clases : [] };
    } catch (e) { return null; }
  }

  function guardarYoga(d) {
    try { localStorage.setItem(YOGA_CACHE, JSON.stringify(d)); } catch (e) {}
  }

  /* el sync con Drive reemplaza el estado entero cada vez que termina, así
     que lo que trajimos aparte se perdía y la tarjeta desaparecía sola.
     Antes de cada pintada lo volvemos a poner. */
  function aplicarYogaPublico() {
    if (!yogaPub || adminToken) return;
    if (!state.settings) state.settings = {};
    const vacio = v => !Array.isArray(v) || !v.length;
    if (vacio(state.settings.kriyas) && yogaPub.kriyas) state.settings.kriyas = yogaPub.kriyas;
    if (vacio(state.settings.clases) && yogaPub.clases) state.settings.clases = yogaPub.clases;
  }

  async function traerYogaPublico() {
    /* ojo: sólo se da por hecho cuando de verdad llegaron. Si se llama
       demasiado temprano y todavía no hay conexión, tiene que poder
       volver a intentarlo más tarde. */
    if (yogaListo || yogaEnCurso) return;
    if (typeof hasGas === "function" && !hasGas()) return;
    if (adminToken) return;                 /* en el taller ya está todo */
    yogaEnCurso = true;
    try {
      const r = await gas("obtenerYogaPublico");
      if (!r || !r.ok) return;
      yogaListo = true;
      yogaPub = { kriyas: Array.isArray(r.kriyas) ? r.kriyas : [],
                  clases: Array.isArray(r.clases) ? r.clases : [] };
      guardarYoga(yogaPub);
      if (!state.settings) state.settings = {};
      state.settings.kriyas = yogaPub.kriyas;
      state.settings.clases = yogaPub.clases;
      try { pintarClasesTienda(); } catch (e) {}
      try { pintarKriyaTienda(); } catch (e) {}
    } catch (e) {
      console.warn("yoga público:", e);
    } finally {
      yogaEnCurso = false;
    }
  }

  const practicaYogaPub = cajaPractica;
  cajaPractica = function () {
    aplicarYogaPublico();              /* primero reponer, después pintar */
    practicaYogaPub.apply(this, arguments);
    traerYogaPublico();
  };

  /* lo guardado se usa ya mismo, antes de la primera pintada: así la lámina
     está en pantalla desde el arranque y no después de los dos segundos */
  try {
    const guardado = leerYogaGuardado();
    if (guardado && (guardado.kriyas.length || guardado.clases.length)) yogaPub = guardado;
  } catch (e) {}

  /* y la versión fresca se pide igual, sin esperar a que se pinte nada */
  try { setTimeout(traerYogaPublico, 0); } catch (e) {}

  /* ---------- el panel del taller ---------- */

  /* la misma imagen que ve el cliente, para mirarla sin salir del taller */
  function vistaClienteHTML() {
    const k = kriyaDelDia();
    if (!k || !k.foto) return "";
    return `
      <div class="rounded-2xl border border-purple-900/40 bg-purple-950/20 p-3">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-[11px] uppercase tracking-wide text-purple-300/90 font-bold">Así lo ven tus clientes hoy</span>
          <span class="ml-auto text-[10px] text-zinc-500">${k.total > 1 ? k.total + " cargados, va rotando" : "el único cargado"}</span>
        </div>
        <div class="mx-auto w-full max-w-[420px]">
          <div class="relative w-full aspect-square rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
            <img src="${esc(k.foto)}" alt="${esc(k.titulo)}" loading="lazy" class="w-full h-full object-cover object-top">
            <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-zinc-950/90 to-transparent"></div>
          </div>
          <button onclick="anandaKriyaVer('${esc(k.id)}')"
            class="w-full mt-2.5 px-3 py-2 rounded-xl bg-purple-900/60 border border-purple-700/60 text-purple-100 text-[11px] font-bold hover:bg-purple-900">Ver la lámina completa</button>
        </div>
        <p class="text-[10px] text-zinc-500 text-center mt-2">La imagen sola, sin el texto. El texto lo ves solo vos.</p>
      </div>`;
  }

  function cajaKriyaPanelHTML() {
    const L = kriyas();
    return `
      <div id="anandaKriyaPanel" class="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
        ${vistaClienteHTML()}
        <div>
          <h3 class="text-sm font-bold text-white">Kriyas ilustrados</h3>
          <p class="text-[11px] text-zinc-400 mt-0.5">La lámina del kriya y su texto. En la tienda sale una por día, sola. El cliente ve la imagen; el texto lo ves solo vos.</p>
        </div>
        <input id="kriyaTitulo" type="text" placeholder="Nombre del kriya (ej: Kriya articular de cuello)"
          class="input-dark w-full px-3 py-2 rounded-xl text-xs">
        <textarea id="kriyaTexto" rows="4" placeholder="El texto del kriya: qué trabaja, el ciclo de respiración, las contraindicaciones…"
          class="input-dark w-full px-3 py-2 rounded-xl text-xs leading-relaxed"></textarea>
        <input id="kriyaArchivo" type="file" accept="image/*,.pdf,application/pdf"
          class="input-dark w-full px-3 py-2 rounded-xl text-xs">
        <div class="flex justify-end">
          <button onclick="anandaKriyaSubir()" id="btnKriyaSubir"
            class="px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold whitespace-nowrap">Subir el kriya</button>
        </div>
        <p class="text-[10px] text-zinc-500">JPG, PNG, WEBP o PDF. Hasta 25 MB. Se guarda en tu Drive, no adentro de la app.</p>
        <div class="space-y-2 pt-1">
          ${L.length ? L.map((k, i) => `
            <div class="flex items-center gap-2 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2">
              <span class="text-lg shrink-0">🪷</span>
              <div class="min-w-0 flex-1">
                <p class="text-xs font-bold text-zinc-100 truncate">${esc(k.titulo || k.nombre)}</p>
                <p class="text-[10px] text-zinc-500 truncate">${k.peso ? esc(pesoLindo(k.peso)) : ""}${k.fecha ? " · " + esc(k.fecha) : ""}${String(k.texto || "").trim() ? " · con texto" : " · sin texto"}</p>
              </div>
              <a href="${esc(k.url || "#")}" target="_blank" rel="noopener noreferrer"
                class="px-2 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 text-[10px] font-bold">Ver</a>
              <button onclick="anandaKriyaVisible(${i})"
                class="px-2 py-1.5 rounded-lg text-[10px] font-bold ${k.visible === false ? "bg-zinc-800 text-zinc-500" : "bg-purple-900/50 text-purple-200"}">${k.visible === false ? "Oculto" : "En la tienda"}</button>
              <button onclick="anandaKriyaBorrar(${i})"
                class="px-2 py-1.5 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-300 text-[10px] font-bold">✕</button>
            </div>`).join("")
            : `<p class="text-[11px] text-zinc-500">Todavía no subiste ningún kriya.</p>`}
        </div>
      </div>`;
  }

  function estiloKriya() {
    if (el("anandaEstiloKriya")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloKriya";
    s.textContent = "#anandaKriyaPanel input[type=file]{width:100%;max-width:100%;"
      + "box-sizing:border-box;overflow:hidden}";
    document.head.appendChild(s);
  }

  function pintarKriyaPanel() {
    const panel = el("panel-yoga");
    if (!panel) return;
    estiloKriya();
    const ya = el("anandaKriyaPanel");
    if (ya) ya.outerHTML = cajaKriyaPanelHTML();
    else panel.insertAdjacentHTML("beforeend", cajaKriyaPanelHTML());
  }

  window.anandaIrAKriyas = function () {
    const c = el("anandaKriyaPanel");
    if (!c) return;
    c.scrollIntoView({ behavior: "smooth", block: "center" });
    const f = el("kriyaTitulo");
    if (f) setTimeout(() => { try { f.focus(); } catch (e) {} }, 350);
  };

  /* el botón nuevo en la fila de arriba, y el panel justo abajo del de clases */
  const ordenKriya = typeof ordenarYoga === "function" ? ordenarYoga : null;
  ordenarYoga = function () {
    if (ordenKriya) ordenKriya.apply(this, arguments);
    const panel = el("panel-yoga");
    if (!panel) return;
    const hijos = [].slice.call(panel.children);
    const fila = hijos.find(d => d.querySelector && d.querySelector('[data-acc="clase"]'));
    if (fila && !fila.querySelector('[data-acc="kriya"]')) {
      const btn = fila.querySelector('[data-acc="clase"]');
      btn.insertAdjacentHTML("afterend", `
        <button data-acc="kriya" onclick="anandaIrAKriyas()"
          class="px-3 py-2 rounded-xl bg-fuchsia-900/50 border border-fuchsia-700/60 text-fuchsia-100 text-xs font-bold hover:bg-fuchsia-900/80">+ Kriya</button>`);
    }
    const kp = el("anandaKriyaPanel");
    const ref = el("anandaClasesPanel") || el("anandaBtnPosteo") || fila;
    if (kp && ref && ref.parentNode === panel) panel.insertBefore(kp, ref.nextSibling);
  };

  const yogaKriya = pintarYoga;
  pintarYoga = function () {
    yogaKriya.apply(this, arguments);
    try { pintarKriyaPanel(); } catch (e) { console.warn("panel kriyas:", e); }
    try { ordenarYoga(); } catch (e) { console.warn("orden kriyas:", e); }
  };

  window.anandaKriyaSubir = async function () {
    const inp = el("kriyaArchivo");
    const file = inp && inp.files && inp.files[0];
    if (!file) return aviso("Elegí la lámina del kriya.", "⚠️");
    if (file.size > KRIYA_MAX) return aviso("La imagen pesa más de 25 MB. Probá con una más liviana.", "⚠️");
    if (typeof hasGas === "function" && !hasGas())
      return aviso("Necesitás estar conectado para subir el kriya.", "⚠️");
    if (!adminToken) return aviso("Entrá al taller para subir el kriya.", "⚠️");

    const btn = el("btnKriyaSubir");
    const antes = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "Subiendo…"; }
    try {
      const dataUrl = await leerArchivo(file);
      if (!dataUrl) return aviso("No pude leer la imagen.", "⚠️");
      const limpio = String(file.name).replace(/[^\w.\-]+/g, "_");
      const nombre = "kriya_" + Date.now() + "_" + limpio;
      const b64 = dataUrl.split(",")[1];
      let res = null;
      let porRespaldo = false;
      try {
        res = await gas("subirClaseADrive", adminToken, nombre, b64,
          file.type || "application/octet-stream");
      } catch (e) { res = null; }
      if (!res || !res.ok || !res.url) {
        if (res && res.expired) return aviso("Se venció la sesión. Entrá de nuevo al taller.", "⚠️");
        /* la vía de respaldo guarda el archivo pero lo deja PRIVADO: el
           cliente ve el recuadro vacío y no hay forma de saberlo desde acá.
           Si hay que usarla, avisamos en vez de que pase en silencio. */
        porRespaldo = true;
        try { res = await gas("subirArchivo3MFADrive", adminToken, nombre, b64); }
        catch (e) { res = null; }
      }
      if (!res || !res.ok || !res.url)
        return aviso("Drive no aceptó la imagen: " + ((res && res.error) || "error"), "⚠️");
      if (porRespaldo)
        aviso("Ojo: se guardó por la vía de respaldo y puede quedar privada. Avisame para dejarla pública.", "⚠️");
      kriyas().unshift({
        id: uid("KRI"),
        titulo: ((el("kriyaTitulo") || {}).value || "").trim() || file.name,
        texto: ((el("kriyaTexto") || {}).value || "").trim(),
        nombre: file.name, url: res.url, idDrive: res.id || "", peso: file.size,
        fecha: localDateStr(), visible: true
      });
      if (el("kriyaTitulo")) el("kriyaTitulo").value = "";
      if (el("kriyaTexto")) el("kriyaTexto").value = "";
      inp.value = "";
      persistState();
      pintarKriyaPanel();
      pintarKriyaTienda();
      aviso("Kriya subido. Ya sale en la tienda.", "🪷");
    } catch (e) {
      aviso("No se pudo subir: " + (e && e.message ? e.message : e), "⚠️");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = antes || "Subir el kriya"; }
    }
  };

  window.anandaKriyaVisible = function (i) {
    const L = kriyas();
    if (!L[i]) return;
    L[i].visible = L[i].visible === false;
    persistState();
    pintarKriyaPanel();
    pintarKriyaTienda();
  };

  window.anandaKriyaBorrar = function (i) {
    const L = kriyas();
    if (!L[i]) return;
    if (typeof confirmTwice === "function" && !confirmTwice("kriya-" + (L[i].id || i),
      'sacar el kriya "' + (L[i].titulo || L[i].nombre) + '"')) return;
    L.splice(i, 1);
    persistState();
    pintarKriyaPanel();
    pintarKriyaTienda();
    aviso("Kriya sacado de la lista. La imagen sigue en tu Drive.", "🗑️");
  };

  /* ======================= carrusel de kriyas y clases =======================
     Cada kriya o clase puede tener varias imágenes, como un posteo de
     Instagram: se suben juntas y el cliente las desliza con el dedo.
     El cliente ve sólo las imágenes; el texto va escondido para Google y a la
     vista en el taller. Lo que se comparte es el link a la propia página, no el
     archivo: el que lo recibe cae en la tienda. */

  /* las imágenes de una entrada. Las viejas tenían una sola, en url/idDrive */
  function imagenesDe(x, crudo) {
    if (!x) return [];
    /* una kriya de la serie que en Drive todavía tiene la lámina vieja se muestra
       con el carrusel nuevo del sitio, hasta que el botón del taller la actualice */
    if (!crudo && x.serie) {
      try { const loc = serieLocal(x); if (loc) return loc; } catch (e) {}
    }
    if (Array.isArray(x.imagenes) && x.imagenes.length)
      return x.imagenes.filter(im => im && (im.idDrive || im.url));
    if (x.url) return [{ url: x.url, idDrive: x.idDrive || "", nombre: x.nombre || "" }];
    return [];
  }

  function fotoDe(im, ancho) {
    if (im && !im.idDrive && /^kriyas\//.test(String(im.url || ""))) return im.url;
    const id = idDrive(im);
    return id ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + (ancho || 800) : "";
  }

  /* orden natural por nombre: "2" va antes que "10" */
  function ordenNatural(a, b) {
    return String(a.name || a.nombre || "").localeCompare(String(b.name || b.nombre || ""),
      "es", { numeric: true, sensitivity: "base" });
  }

  /* el carrusel anda aunque Tailwind tarde: lo esencial va en CSS propio */
  function estiloCarrusel() {
    if (el("anandaEstiloCarrusel")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloCarrusel";
    s.textContent = [
      ".anandaCarrusel{position:relative;width:100%;aspect-ratio:1/1;overflow:hidden;border-radius:16px;background:#fff}",
      ".anandaPista{display:flex;width:100%;height:100%;overflow-x:auto;overflow-y:hidden;",
      "scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none;-webkit-overflow-scrolling:touch}",
      ".anandaPista::-webkit-scrollbar{display:none}",
      ".anandaHoja{flex:0 0 100%;width:100%;height:100%;scroll-snap-align:center;position:relative}",
      ".anandaHoja img{width:100%;height:100%;display:block}",
      ".anandaHoja .anandaEspera{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;",
      "font-size:11px;color:#8a7fa0}",
      ".anandaFlecha{position:absolute;top:50%;transform:translateY(-50%);width:38px;height:38px;border-radius:50%;",
      "background:rgba(24,16,36,.55);color:#fff;font-size:22px;line-height:36px;text-align:center;border:0;cursor:pointer;z-index:2}",
      ".anandaFlecha.izq{left:8px}.anandaFlecha.der{right:8px}",
      ".anandaFlecha[disabled]{opacity:.25;cursor:default}",
      ".anandaPuntos{position:absolute;left:0;right:0;bottom:10px;display:flex;justify-content:center;gap:6px;z-index:2;pointer-events:none}",
      ".anandaPuntos i{width:7px;height:7px;border-radius:4px;background:rgba(92,29,162,.28);display:block;transition:width .2s}",
      ".anandaPuntos i.on{background:#5c1da2;width:18px}"
    ].join("");
    document.head.appendChild(s);
  }

  /* imgs: lista de imágenes. Una sola imagen alta (las láminas viejas) se
     muestra desde arriba; varias cuadradas se muestran enteras */
  function carruselHTML(imgs, alt) {
    estiloCarrusel();
    if (!imgs.length) return "";
    const una = imgs.length === 1;
    const hojas = imgs.map((im, i) => `
        <div class="anandaHoja">
          <div class="anandaEspera">armando la lámina…</div>
          <img src="${esc(fotoDe(im, 800))}" alt="${esc(alt + (una ? "" : " — " + (i + 1) + " de " + imgs.length))}"
            ${i < 2 ? 'fetchpriority="' + (i ? "low" : "high") + '"' : 'loading="lazy"'} decoding="async"
            style="object-fit:${una ? "cover;object-position:top" : "contain"};position:relative"
            onload="anandaHojaLista(this)" onerror="anandaHojaFalla(this)">
        </div>`).join("");
    const controles = una ? "" : `
        <button type="button" class="anandaFlecha izq" aria-label="Anterior" onclick="anandaCarruselIr(this,-1)" disabled>‹</button>
        <button type="button" class="anandaFlecha der" aria-label="Siguiente" onclick="anandaCarruselIr(this,1)">›</button>
        <div class="anandaPuntos">${imgs.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>`;
    return `
      <div class="anandaCarrusel border border-zinc-800" data-total="${imgs.length}">
        <div class="anandaPista" onscroll="anandaCarruselMovio(this)">${hojas}</div>
        ${controles}
      </div>`;
  }

  window.anandaHojaLista = function (img) {
    try { const e = img.parentElement.querySelector(".anandaEspera"); if (e) e.remove(); } catch (e) {}
  };
  window.anandaHojaFalla = function (img) {
    try {
      const e = img.parentElement.querySelector(".anandaEspera");
      if (e) e.textContent = "no se pudo cargar esta lámina";
      img.style.visibility = "hidden";
    } catch (e) {}
  };

  window.anandaCarruselIr = function (btn, paso) {
    const c = btn.closest(".anandaCarrusel");
    const p = c && c.querySelector(".anandaPista");
    if (!p) return;
    const i = Math.round(p.scrollLeft / Math.max(1, p.clientWidth)) + paso;
    p.scrollTo({ left: Math.max(0, i) * p.clientWidth, behavior: "smooth" });
  };

  window.anandaCarruselMovio = function (p) {
    const c = p.closest(".anandaCarrusel");
    if (!c) return;
    const n = Number(c.getAttribute("data-total")) || 1;
    const i = Math.min(n - 1, Math.max(0, Math.round(p.scrollLeft / Math.max(1, p.clientWidth))));
    c.querySelectorAll(".anandaPuntos i").forEach((d, j) => d.classList.toggle("on", j === i));
    const iz = c.querySelector(".anandaFlecha.izq"), de = c.querySelector(".anandaFlecha.der");
    if (iz) iz.disabled = i <= 0;
    if (de) de.disabled = i >= n - 1;
  };

  /* ---------- el link que se comparte: a la propia página ---------- */

  function linkPropio(tipo, id) {
    return location.origin + location.pathname + "?" + tipo + "=" + encodeURIComponent(id);
  }

  /* si alguien entra por un link compartido, se muestra ese y no el del día */
  const PEDIDO = (() => {
    try {
      const q = new URLSearchParams(location.search);
      return { kriya: q.get("kriya") || "", clase: q.get("clase") || "" };
    } catch (e) { return { kriya: "", clase: "" }; }
  })();
  const yaFui = { kriya: false, clase: false };

  function irAlPedido(tipo, nodo) {
    if (!PEDIDO[tipo] || yaFui[tipo] || !nodo) return;
    yaFui[tipo] = true;
    setTimeout(() => { try { nodo.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 400);
  }

  async function compartirPropio(tipo, x, firma) {
    const url = linkPropio(tipo, x.id);
    const titulo = x.titulo || x.nombre || "Práctica";
    /* sin "@yoga_ananda.uy" suelto: WhatsApp lo toma como la página ananda.uy (otro sitio) */
    const txt = titulo + "\n\n" + firma + " Yoga Ananda (Instagram: " + IG_YOGA_URL + ")\nMirala en la app de Creaciones Ananda:";
    try {
      if (navigator.share) { await navigator.share({ title: titulo, text: txt, url: url }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(txt + "\n" + url); aviso("Link copiado para compartir", "📋"); }
    catch (e) { prompt("Copiá este link:", url); }
  }

  /* ---------- ver todas en grande ---------- */

  function verEnGrande(x) {
    const imgs = imagenesDe(x);
    if (!imgs.length) return;
    const soy = typeof soyYo === "function" && soyYo();
    abrirModal(x.titulo || x.nombre, `
      <div class="max-h-[72vh] overflow-y-auto rounded-xl bg-zinc-950 space-y-2">
        ${imgs.map((im, i) => `<img src="${esc(fotoDe(im, 1080))}" alt="${esc((x.titulo || "") + " " + (i + 1))}"
            loading="${i < 2 ? "eager" : "lazy"}" class="w-full h-auto block rounded-lg">`).join("")}
      </div>`,
      `${soy ? `<a href="${esc(imgs[0].url || "#")}" target="_blank" rel="noopener noreferrer"
         class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold">${/^kriyas\//.test(imgs[0].url || "") ? "Abrir la imagen" : "Abrir en Drive"}</a>` : ""}
       <button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  }

  window.anandaKriyaVer = function (id) {
    const k = kriyas().find(x => String(x.id) === String(id));
    if (k) verEnGrande(k);
  };
  window.anandaClaseVerGrande = function (id) {
    const c = clases().find(x => String(x.id) === String(id));
    if (c) verEnGrande(c);
  };
  window.anandaKriyaCompartir = function (id) {
    const k = kriyas().find(x => String(x.id) === String(id));
    if (k) compartirPropio("kriya", k, "Kriya de");
  };
  window.anandaClaseCompartir = function (id) {
    const c = clases().find(x => String(x.id) === String(id));
    if (c) compartirPropio("clase", c, "Práctica de");
  };

  /* ---------- la tarjeta del kriya ---------- */

  function kriyaAMostrar() {
    if (PEDIDO.kriya) {
      const k = kriyasVisibles().find(x => String(x.id) === PEDIDO.kriya);
      if (k) return k;
    }
    const d = kriyaDelDia();
    return d ? kriyas().find(x => String(x.id) === String(d.id)) || null : null;
  }

  function bloqueTexto(x, soy, tono) {
    const t = String(x.texto || "").trim();
    if (!t) return "";
    return soy
      ? `<div class="mt-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2.5">
           <p class="text-[10px] uppercase tracking-wide ${tono} font-bold mb-1">El texto (solo lo ves vos)</p>
           <p class="text-[11px] leading-relaxed text-zinc-300 whitespace-pre-line">${esc(t)}</p>
         </div>`
      : `<div class="anandaOculto">${esc((x.titulo || "") + "\n" + t)}</div>`;
  }

  function firmaHTML(que, id) {
    return `<a ${id ? 'id="' + id + '" ' : ""}href="${IG_YOGA_URL}" target="_blank" rel="noopener noreferrer"
      class="mt-2.5 flex items-center gap-2 rounded-xl bg-zinc-900/60 border border-zinc-800 px-3 py-2 hover:border-purple-700/60 transition">
      <img src="logo-yoga.png?v=1" alt="" class="w-7 h-7 rounded-full object-cover shrink-0">
      <span class="text-[11px] leading-snug text-zinc-300">${que} <strong class="text-purple-300">@${IG_YOGA}</strong><br><span class="text-zinc-500">yoga, reiki y meditación en Montevideo</span></span>
    </a>`;
  }

  cajaKriyaHTML = function () {
    const k = kriyaAMostrar();
    if (!k) return "";
    try { estiloOculto(); } catch (e) {}
    const imgs = imagenesDe(k);
    const soy = typeof soyYo === "function" && soyYo();
    const otras = kriyasVisibles().length - 1;
    const varias = imgs.length > 1;
    return `
      <div id="anandaKriya" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-purple-950/30 via-zinc-900/80 to-zinc-950 border border-purple-900/40">
        <div class="flex items-center gap-2 mb-2.5">
          <span class="text-[11px] uppercase tracking-wide text-purple-300/90 font-bold">${PEDIDO.kriya === String(k.id) ? "Kriya" : "Kriya del día"}</span>
          ${varias ? `<span class="text-[10px] text-zinc-500">· ${imgs.length} láminas, deslizá</span>` : ""}
          ${otras > 0 ? `<button onclick="anandaKriyasTodos()" class="ml-auto text-[11px] text-zinc-400 hover:text-zinc-200 font-bold">Ver los ${otras + 1}</button>` : ""}
        </div>
        <div class="mx-auto w-full max-w-[420px]">
          ${carruselHTML(imgs, k.titulo || k.nombre || "Kriya")}
          <div class="flex gap-2 mt-2.5">
            <button onclick="anandaKriyaVer('${esc(k.id)}')"
              class="flex-1 px-3 py-2 rounded-xl bg-purple-900/60 border border-purple-700/60 text-purple-100 text-[11px] font-bold hover:bg-purple-900">${varias ? "Verlas en grande" : "Ver la lámina completa"}</button>
            <button onclick="anandaKriyaCompartir('${esc(k.id)}')"
              class="flex-1 px-3 py-2 rounded-xl bg-purple-900/40 border border-purple-700/60 text-purple-200 text-[11px] font-bold hover:bg-purple-900/70">Compartir</button>
          </div>
          ${bloqueTexto(k, soy, "text-purple-300/80")}
          ${firmaHTML("Las prácticas son de")}
        </div>
      </div>`;
  };

  /* la vista previa del taller: el mismo carrusel que ve el cliente */
  vistaClienteHTML = function () {
    const k = kriyaAMostrar();
    if (!k) return "";
    const imgs = imagenesDe(k);
    if (!imgs.length) return "";
    const tot = kriyasVisibles().length;
    return `
      <div class="rounded-2xl border border-purple-900/40 bg-purple-950/20 p-3">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-[11px] uppercase tracking-wide text-purple-300/90 font-bold">Así lo ven tus clientes hoy</span>
          <span class="ml-auto text-[10px] text-zinc-500">${tot > 1 ? tot + " cargados, va rotando" : "el único cargado"}</span>
        </div>
        <div class="mx-auto w-full max-w-[420px]">
          ${carruselHTML(imgs, k.titulo || "Kriya")}
          <button onclick="anandaKriyaVer('${esc(k.id)}')"
            class="w-full mt-2.5 px-3 py-2 rounded-xl bg-purple-900/60 border border-purple-700/60 text-purple-100 text-[11px] font-bold hover:bg-purple-900">${imgs.length > 1 ? "Verlas en grande" : "Ver la lámina completa"}</button>
        </div>
        <p class="text-[10px] text-zinc-500 text-center mt-2">Las imágenes solas, sin el texto. El texto lo ves solo vos.</p>
      </div>`;
  };

  /* ---------- la tarjeta de la clase ---------- */

  function claseAMostrar() {
    if (PEDIDO.clase) {
      const c = clasesVisibles().find(x => String(x.id) === PEDIDO.clase);
      if (c) return c;
    }
    const d = claseDelDia();
    return d ? clases().find(x => String(x.id) === String(d.id)) || null : null;
  }

  cajaClasesHTML = function () {
    const c = claseAMostrar();
    if (!c) return "";
    try { estiloOculto(); } catch (e) {}
    const soy = typeof soyYo === "function" && soyYo();
    const imgs = imagenesDe(c).filter(im => esFoto({ nombre: im.nombre || c.nombre }));
    const otras = clasesVisibles().length - 1;
    const t = tipoClase(c.nombre);
    const varias = imgs.length > 1;
    /* un PDF no se puede mostrar adentro de la tarjeta: va el ícono y "Abrir" */
    const cuerpo = imgs.length
      ? carruselHTML(imgs, c.titulo || c.nombre || "Clase")
      : `<div class="w-full aspect-square rounded-2xl border border-zinc-800 bg-zinc-900/60 flex flex-col items-center justify-center gap-2 px-5 text-center">
           <span class="text-5xl">${t.ico}</span>
           <span class="text-sm font-bold text-zinc-100 leading-snug">${esc(c.titulo || c.nombre)}</span>
           <span class="text-[11px] text-zinc-500">${esc(t.et)}</span>
         </div>`;
    const ver = imgs.length
      ? `<button onclick="anandaClaseVerGrande('${esc(c.id)}')"
           class="flex-1 px-3 py-2 rounded-xl bg-emerald-900/60 border border-emerald-700/60 text-emerald-100 text-[11px] font-bold hover:bg-emerald-900">${varias ? "Verlas en grande" : "Verla en grande"}</button>`
      : `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer"
           class="flex-1 text-center px-3 py-2 rounded-xl bg-emerald-900/60 border border-emerald-700/60 text-emerald-100 text-[11px] font-bold hover:bg-emerald-900">Abrir</a>`;
    return `
      <div id="anandaClases" class="rounded-2xl px-5 py-4 bg-gradient-to-br from-emerald-950/30 via-zinc-900/80 to-zinc-950 border border-emerald-900/40">
        <div class="flex items-center gap-2 mb-2.5">
          <span class="text-[11px] uppercase tracking-wide text-emerald-300/90 font-bold">Prácticas ilustrativas</span>
          ${varias ? `<span class="text-[10px] text-zinc-500">· ${imgs.length} láminas, deslizá</span>` : ""}
          ${otras > 0 ? `<button onclick="anandaClasesTodas()" class="ml-auto text-[11px] text-zinc-400 hover:text-zinc-200 font-bold">Ver las ${otras + 1}</button>` : ""}
        </div>
        <p class="text-sm font-bold text-zinc-100 mb-2.5 leading-snug">${esc(c.titulo || c.nombre)}</p>
        <div class="mx-auto w-full max-w-[420px]">
          ${cuerpo}
          <div class="flex gap-2 mt-2.5">
            ${ver}
            <button onclick="anandaClaseCompartir('${esc(c.id)}')"
              class="flex-1 px-3 py-2 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir</button>
          </div>
          ${bloqueTexto(c, soy, "text-emerald-300/80")}
          ${firmaHTML("Las prácticas ilustrativas son de", "anandaClaseFirma")}
        </div>
      </div>`;
  };

  /* después de pintar, si vinieron por un link, los llevo hasta ahí */
  const pintaCarrusel = cajaPractica;
  cajaPractica = function () {
    pintaCarrusel.apply(this, arguments);
    try { irAlPedido("kriya", el("anandaKriya")); } catch (e) {}
    try { irAlPedido("clase", el("anandaClases")); } catch (e) {}
  };

  /* ---------- subir varias imágenes juntas ---------- */

  async function subirVarias(files, prefijo, btn) {
    const lista = [].slice.call(files).sort(ordenNatural);
    const hechas = [];
    let porRespaldo = false;
    for (let i = 0; i < lista.length; i++) {
      const file = lista[i];
      if (btn) btn.textContent = lista.length > 1 ? "Subiendo " + (i + 1) + " de " + lista.length + "…" : "Subiendo…";
      const dataUrl = await leerArchivo(file);
      if (!dataUrl) throw new Error("no pude leer " + file.name);
      const limpio = String(file.name).replace(/[^\w.\-]+/g, "_");
      const nombre = prefijo + "_" + Date.now() + "_" + limpio;
      const b64 = dataUrl.split(",")[1];
      let res = null;
      try { res = await gas("subirClaseADrive", adminToken, nombre, b64, file.type || "application/octet-stream"); }
      catch (e) { res = null; }
      if (!res || !res.ok || !res.url) {
        if (res && res.expired) throw new Error("se venció la sesión, entrá de nuevo al taller");
        porRespaldo = true;
        try { res = await gas("subirArchivo3MFADrive", adminToken, nombre, b64); } catch (e) { res = null; }
      }
      if (!res || !res.ok || !res.url)
        throw new Error("Drive no aceptó " + file.name + ((res && res.error) ? ": " + res.error : ""));
      hechas.push({ url: res.url, idDrive: res.id || "", nombre: file.name, peso: file.size });
    }
    return { hechas: hechas, porRespaldo: porRespaldo };
  }

  function revisarArchivos(files, max) {
    if (!files || !files.length) return "Elegí al menos una imagen.";
    for (const f of files) if (f.size > max) return f.name + " pesa más de 25 MB.";
    if (typeof hasGas === "function" && !hasGas()) return "Necesitás estar conectado para subir.";
    if (!adminToken) return "Entrá al taller para subir.";
    return "";
  }

  window.anandaKriyaSubir = async function () {
    const inp = el("kriyaArchivo");
    const files = inp && inp.files;
    const mal = revisarArchivos(files, KRIYA_MAX);
    if (mal) return aviso(mal, "⚠️");
    const btn = el("btnKriyaSubir");
    const antes = btn ? btn.textContent : "";
    if (btn) btn.disabled = true;
    try {
      const r = await subirVarias(files, "kriya", btn);
      const p = r.hechas[0];
      kriyas().unshift({
        id: uid("KRI"),
        titulo: ((el("kriyaTitulo") || {}).value || "").trim() || p.nombre,
        texto: ((el("kriyaTexto") || {}).value || "").trim(),
        nombre: p.nombre, url: p.url, idDrive: p.idDrive,
        peso: r.hechas.reduce((a, h) => a + (h.peso || 0), 0),
        imagenes: r.hechas, fecha: localDateStr(), visible: true
      });
      if (el("kriyaTitulo")) el("kriyaTitulo").value = "";
      if (el("kriyaTexto")) el("kriyaTexto").value = "";
      inp.value = "";
      persistState();
      pintarKriyaPanel();
      pintarKriyaTienda();
      aviso(r.hechas.length > 1 ? "Carrusel de " + r.hechas.length + " láminas subido." : "Kriya subido.", "🪷");
      if (r.porRespaldo)
        aviso("Ojo: alguna se guardó por la vía de respaldo y puede quedar privada. Avisame para dejarla pública.", "⚠️");
    } catch (e) {
      aviso("No se pudo subir: " + (e && e.message ? e.message : e), "⚠️");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = antes || "Subir el kriya"; }
    }
  };

  window.anandaClaseSubir = async function () {
    const inp = el("claseArchivo");
    const files = inp && inp.files;
    const mal = revisarArchivos(files, CLASE_MAX);
    if (mal) return aviso(mal, "⚠️");
    const btn = el("btnClaseSubir");
    const antes = btn ? btn.textContent : "";
    if (btn) btn.disabled = true;
    try {
      const r = await subirVarias(files, "clase", btn);
      const p = r.hechas[0];
      clases().unshift({
        id: uid("CLA"),
        titulo: ((el("claseTitulo") || {}).value || "").trim() || p.nombre,
        texto: ((el("claseTexto") || {}).value || "").trim(),
        nombre: p.nombre, url: p.url, idDrive: p.idDrive,
        peso: r.hechas.reduce((a, h) => a + (h.peso || 0), 0),
        imagenes: r.hechas, fecha: localDateStr(), visible: true
      });
      if (el("claseTitulo")) el("claseTitulo").value = "";
      if (el("claseTexto")) el("claseTexto").value = "";
      inp.value = "";
      persistState();
      pintarClasesPanel();
      pintarClasesTienda();
      aviso(r.hechas.length > 1 ? "Carrusel de " + r.hechas.length + " láminas subido." : "Clase subida.", "🪷");
      if (r.porRespaldo)
        aviso("Ojo: alguna se guardó por la vía de respaldo y puede quedar privada. Avisame para dejarla pública.", "⚠️");
    } catch (e) {
      aviso("No se pudo subir: " + (e && e.message ? e.message : e), "⚠️");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = antes || "Subir la clase"; }
    }
  };

  /* ---------- los paneles: elegir varias y escribir el texto ---------- */

  function ajustarPaneles() {
    const ka = el("kriyaArchivo");
    if (ka) { ka.multiple = true; ka.accept = "image/*"; }
    const ca = el("claseArchivo");
    if (ca) ca.multiple = true;
    const kp = el("anandaKriyaPanel");
    if (kp && !kp.querySelector("[data-ayuda-carrusel]") && ka)
      ka.insertAdjacentHTML("afterend", `<p data-ayuda-carrusel class="text-[10px] text-zinc-400">
        Podés elegir varias imágenes juntas: se arma un carrusel en el orden del nombre (1, 2, 3…).</p>`);
    const cp = el("anandaClasesPanel");
    if (cp) {
      const h3 = cp.querySelector("h3");
      if (h3 && h3.textContent.indexOf("descargar") >= 0) h3.textContent = "Prácticas ilustrativas";
      const pe = h3 && h3.parentElement.querySelector("p");
      if (pe) pe.textContent = "Subí una o varias imágenes (o un PDF). En la tienda se ven como carrusel; el texto lo ves solo vos.";
      if (!el("claseTexto") && ca)
        ca.insertAdjacentHTML("beforebegin", `<textarea id="claseTexto" rows="3"
          placeholder="El texto de la práctica: qué trabaja, cómo se hace, contraindicaciones…"
          class="input-dark w-full px-3 py-2 rounded-xl text-xs leading-relaxed"></textarea>`);
      if (!cp.querySelector("[data-ayuda-carrusel]") && ca)
        ca.insertAdjacentHTML("afterend", `<p data-ayuda-carrusel class="text-[10px] text-zinc-400">
          Elegí varias imágenes juntas y se arma un carrusel en el orden del nombre (1, 2, 3…).</p>`);
    }
  }

  const yogaCarrusel = pintarYoga;
  pintarYoga = function () {
    yogaCarrusel.apply(this, arguments);
    try { ajustarPaneles(); } catch (e) { console.warn("paneles carrusel:", e); }
  };

  /* los paneles se vuelven a dibujar después de cada subida o cambio: hay
     que volver a ajustarlos cada vez, no sólo al entrar a Yoga */
  const panelKriyaCar = pintarKriyaPanel;
  pintarKriyaPanel = function () {
    panelKriyaCar.apply(this, arguments);
    try { ajustarPaneles(); } catch (e) {}
  };
  const panelClasesCar = pintarClasesPanel;
  pintarClasesPanel = function () {
    panelClasesCar.apply(this, arguments);
    try { ajustarPaneles(); } catch (e) {}
  };

  /* "Ver los N": abre cada una adentro de la app, no el archivo en Drive */
  function listaTodas(titulo, L, abrir, ico) {
    abrirModal(titulo, `
      <div class="space-y-2">
        ${L.map(x => {
          const n = imagenesDe(x).length;
          return `<button onclick="anandaCerrarModalT();setTimeout(function(){${abrir}('${esc(x.id)}')},150)"
            class="w-full text-left flex items-center gap-3 rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2.5 hover:border-purple-700/60 transition">
            <span class="text-xl shrink-0">${ico}</span>
            <span class="min-w-0">
              <span class="block text-xs font-bold text-zinc-100 truncate">${esc(x.titulo || x.nombre)}</span>
              <span class="block text-[10px] text-zinc-500">${n > 1 ? n + " láminas" : "1 lámina"}</span>
            </span>
          </button>`;
        }).join("")}
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  }
  window.anandaKriyasTodos = function () {
    const L = kriyasVisibles();
    if (L.length) listaTodas("Kriyas ilustrados", L, "anandaKriyaVer", "🪷");
  };
  window.anandaClasesTodas = function () {
    const L = clasesVisibles();
    if (L.length) listaTodas("Prácticas ilustrativas", L, "anandaClaseVerGrande", "🧘");
  };


  /* ======================= calculadora: todos los filamentos iguales =======================
     Ya no hay "filamento principal". Cada filamento de la pieza es una fila con
     su color, gramos y tiempo. Los campos viejos de arriba quedan escondidos:
     si algo los llena (el .3MF, por ejemplo) se pasan solos a una fila nueva.
     Un solo lugar dice si se descuenta del stock de filamentos o no.          */

  function calcEscondida(e2) { if (e2) e2.classList.add("hidden"); }

  function armarCalcSinPrincipal() {
    const caja = el("anandaReceta");
    if (!caja) return;
    if (!caja.dataset.sinPrin) {
      caja.dataset.sinPrin = "1";
      const filtro = el("calcFilterBrand");
      calcEscondida(filtro && filtro.closest(".grid"));
      calcEscondida(el("calcFilament"));
      calcEscondida(el("calcFilamentTechPreview"));
      calcEscondida(el("calcFilamentMatchCount"));
      const g = el("calcGrams");
      calcEscondida(g && g.closest(".grid"));
      const lab = [...document.querySelectorAll("#panel-calc label")].find(l => /Filamento del Inventario/.test(l.textContent));
      if (lab) lab.textContent = "1. Filamentos de la pieza";
      const tit = caja.querySelector("span.text-\\[11px\\].font-semibold");
      if (tit) tit.textContent = "Filamentos y colores";
      const nota = [...caja.querySelectorAll("p")].find(p => /principal/.test(p.textContent));
      if (nota) nota.textContent = "Sumá una fila por cada filamento o color que usa la pieza, con sus gramos y su tiempo. Abajo ves el total.";
      /* el botón suelto de descontar se va: se decide en un solo lugar */
      const btn = [...caja.querySelectorAll("button")].find(b => /Descontar del stock/.test(b.textContent));
      if (btn) btn.remove();
    }
    /* el "¿descontar?" vive acá, al pie de los filamentos */
    const sel = el("anandaDescontar");
    const sitio = el("anandaDescontarSitio");
    if (sel && !sitio) {
      const viejo = sel.parentElement;
      caja.insertAdjacentHTML("beforeend", `<div id="anandaDescontarSitio" class="pt-2 border-t border-zinc-800/80">
          <label class="block text-[11px] font-semibold text-zinc-300 mb-1">¿Descontar estos filamentos e insumos del stock?</label>
        </div>`);
      const nuevo = el("anandaDescontarSitio");
      nuevo.appendChild(sel);
      sel.className = "input-dark w-full px-3 py-2 rounded-xl text-xs";
      nuevo.insertAdjacentHTML("beforeend", `<p class="text-[10px] text-zinc-500 mt-0.5">Se descuenta al guardar. Con NO no se tocan las bobinas ni los insumos.</p>`);
      if (viejo && viejo !== nuevo && !viejo.querySelector("select,input")) viejo.remove();
    }
    /* dos botones para descontar ya, sin guardar el proyecto ni sumar al catálogo:
       piezas por encargo que no van a stock, o una impresión que falló.
       Siempre al final de la caja. */
    let ya = el("anandaBotonesDesc");
    if (!ya) {
      caja.insertAdjacentHTML("beforeend", `<div id="anandaBotonesDesc" class="grid grid-cols-2 gap-2 mt-2">
        <button type="button" id="anandaBtnDescAhora" onclick="anandaDescontarCalc()" class="py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold" title="Resta del stock los gramos de estos filamentos e insumos. No guarda el proyecto ni suma unidades al catálogo.">Descontar filamentos</button>
        <button type="button" id="anandaBtnFallo" onclick="anandaDescontarFallo()" class="py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-rose-300 text-xs font-bold" title="La impresión falló: resta los gramos perdidos de cada bobina y lo anota como falla.">Descontar por fallo</button>
      </div>`);
      ya = el("anandaBotonesDesc");
    }
    if (ya && caja.lastElementChild !== ya) caja.appendChild(ya);
    const filas = el("anandaRecetaFilas");
    if (filas && !filas.querySelector(".rc-fila") && state.filaments.length) {
      filas.insertAdjacentHTML("beforeend", filaFilamento("", 0, 0));
    }
  }

  /* si algo escribió en los campos viejos, lo paso a una fila */
  function principalAFila() {
    const g = el("calcGrams"), hh = el("calcHours"), mm = el("calcMinutes");
    const cont = el("anandaRecetaFilas");
    if (!g || !cont) return;
    const gr = n(g.value), t = n((hh || {}).value) + n((mm || {}).value) / 60;
    if (gr <= 0 && t <= 0) return;
    const fid = (el("calcFilament") || {}).value || "";
    /* si hay una fila vacía, la uso; si no, agrego otra */
    const vacia = [...cont.querySelectorAll(".rc-fila")].find(r =>
      n((r.querySelector(".rc-g") || {}).value) <= 0 &&
      n((r.querySelector(".rc-h") || {}).value) <= 0 && n((r.querySelector(".rc-m") || {}).value) <= 0);
    if (vacia) vacia.remove();
    cont.insertAdjacentHTML("beforeend", filaFilamento(fid, gr, t));
    g.value = ""; if (hh) hh.value = ""; if (mm) mm.value = "";
  }

  /* el artículo guarda como filamento de costo el de la primera fila */
  function sincronizarFilCosto() {
    const sel = el("calcFilament");
    const pri = document.querySelector("#anandaRecetaFilas .rc-fila .rc-fil");
    if (sel && pri && pri.value && [...sel.options].some(o => o.value === pri.value)) sel.value = pri.value;
  }

  const recalcSinPrin = window.recalculate;
  if (typeof recalcSinPrin === "function") {
    window.recalculate = function () {
      try { armarCalcSinPrincipal(); principalAFila(); sincronizarFilCosto(); } catch (e) { console.warn("calc filas:", e); }
      return recalcSinPrin.apply(this, arguments);
    };
  }

  /* al guardar, con SÍ se descuenta lo impreso aunque el stock inicial sea 0 */
  const guardarSinPrin = window.saveArticleFromCalc;
  if (typeof guardarSinPrin === "function") {
    window.saveArticleFromCalc = async function () {
      const quiere = (el("anandaDescontar") || {}).value === "si";
      const st = el("artInitialStock");
      let puse = false;
      if (quiere && st && !(parseInt(st.value) > 0)) { st.value = "1"; puse = true; }
      try { return await guardarSinPrin.apply(this, arguments); }
      finally {
        if (puse && st) st.value = "0";
        try { armarCalcSinPrincipal(); } catch (e) {}
      }
    };
  }

  const vaciarSinPrin = window.anandaResetCalc;
  window.anandaResetCalc = function () {
    if (typeof vaciarSinPrin === "function") vaciarSinPrin.apply(this, arguments);
    try { armarCalcSinPrincipal(); recalculate(); } catch (e) {}
  };
  window.anandaArrancarCero = window.anandaResetCalc;


  /* ======================= proyectos sin terminar en la calculadora =======================
     state.settings.proyectosCalc = [{ id, nombre, foto, fecha, datos }]
     datos guarda TODO lo de la calculadora: filas de filamento, insumos,
     diseño, márgenes y los datos del artículo. Se abre, se cambia lo que haga
     falta y se vuelve a guardar en el mismo proyecto.                        */

  const CAMPOS_PROY = ["calcDesignCost", "calcDesignUnits", "calcMarginWholesale", "calcMarginRetail", "calcCardFee",
    "artCategory", "artName", "artDimensions", "artInitialStock", "artInStockCatalog", "artInGallery", "artPriceMode",
    "artDescripcion", "anandaDescontar"];

  function proyectos() {
    if (!Array.isArray(state.settings.proyectosCalc)) state.settings.proyectosCalc = [];
    return state.settings.proyectosCalc;
  }

  function leerCalc() {
    const campos = {};
    CAMPOS_PROY.forEach(id => { const e2 = el(id); if (e2) campos[id] = e2.value; });
    const filas = [...document.querySelectorAll("#anandaRecetaFilas .rc-fila")].map(r => ({
      filId: (r.querySelector(".rc-fil") || {}).value || "",
      g: n((r.querySelector(".rc-g") || {}).value),
      h: n((r.querySelector(".rc-h") || {}).value) + n((r.querySelector(".rc-m") || {}).value) / 60
    }));
    const insumos = [...document.querySelectorAll(".calc-supply-row")].map(r => ({
      supId: (r.querySelector(".sup-select") || {}).value || "",
      cant: n((r.querySelector(".sup-qty") || {}).value)
    }));
    return { campos, filas, insumos };
  }

  function ponerCalc(d) {
    d = d || {};
    try { if (typeof vaciarCalc === "function") vaciarCalc(); } catch (e) {}
    Object.keys(d.campos || {}).forEach(id => { const e2 = el(id); if (e2 && d.campos[id] != null) e2.value = d.campos[id]; });
    const cont = el("anandaRecetaFilas");
    if (cont) {
      cont.innerHTML = "";
      (d.filas || []).forEach(f => cont.insertAdjacentHTML("beforeend", filaFilamento(f.filId, f.g, f.h)));
      /* la bobina pudo haberse borrado: queda la primera y se avisa */
      const faltan = (d.filas || []).filter(f => f.filId && !state.filaments.some(x => x.id === f.filId)).length;
      if (faltan) aviso(`${faltan} filamento(s) del proyecto ya no están en el stock. Elegí otro en esa fila.`, "⚠️");
    }
    const sup = el("calcSuppliesList");
    if (sup) {
      sup.innerHTML = "";
      (d.insumos || []).forEach(x => {
        if (!state.supplies.some(s => s.id === x.supId)) return;
        try { addCalcSupplyRow(); } catch (e) { return; }
        const filas = sup.querySelectorAll(".calc-supply-row"), r = filas[filas.length - 1];
        if (!r) return;
        r.querySelector(".sup-select").value = x.supId;
        r.querySelector(".sup-qty").value = x.cant;
      });
    }
    try { armarCalcSinPrincipal(); recalculate(); } catch (e) {}
  }

  function cajaProyectos() {
    const ancla = el("anandaReceta");
    if (!ancla) return;
    const panel = ancla.closest(".card-dark");
    if (!panel) return;
    let caja = el("anandaProyectos");
    if (!caja) {
      panel.insertAdjacentHTML("beforebegin", `<div id="anandaProyectos" class="card-dark rounded-2xl p-4 space-y-3"></div>`);
      caja = el("anandaProyectos");
    }
    const L = proyectos().slice().sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")));
    const actual = window.__proyActual && L.find(p => p.id === window.__proyActual);
    caja.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-bold text-white">📁 Proyectos sin terminar</h3>
        <button type="button" onclick="anandaProyGuardar()" class="px-3 py-1.5 rounded-xl ananda-gradient text-white text-xs font-bold">${actual ? "Guardar cambios" : "Guardar proyecto"}</button>
      </div>
      ${actual ? `<p class="text-[11px] text-purple-300">Estás editando: <strong>${esc(actual.nombre)}</strong> · <button type="button" onclick="anandaProyNuevo()" class="underline text-zinc-400">empezar uno nuevo</button></p>`
               : `<p class="text-[11px] text-zinc-500">Si todavía no terminaste la pieza, guardala acá con una foto. Después la abrís y cambiás lo que necesites.</p>`}
      ${L.length ? `<div class="space-y-1.5">${L.map(p => `
        <div class="flex items-center gap-2 p-2 rounded-xl border ${actual && actual.id === p.id ? "border-purple-500 bg-purple-950/30" : "border-zinc-800 bg-zinc-900/60"}">
          ${p.foto ? `<img src="${esc(p.foto)}" referrerpolicy="no-referrer" class="w-11 h-11 rounded-lg object-cover bg-zinc-800 shrink-0" />`
                   : `<div class="w-11 h-11 rounded-lg bg-zinc-800 flex items-center justify-center text-lg shrink-0">🧩</div>`}
          <div class="min-w-0 flex-1">
            <p class="text-xs font-bold text-white truncate">${esc(p.nombre)}</p>
            <p class="text-[10px] text-zinc-500">${esc(String(p.fecha || "").slice(0, 10))} · ${(p.datos && p.datos.filas || []).length} filamento(s)</p>
          </div>
          <button type="button" onclick="anandaProyAbrir('${esc(p.id)}')" class="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Abrir</button>
          <button type="button" onclick="anandaProyBorrar('${esc(p.id)}')" class="px-2 py-1 rounded-lg bg-red-950/60 text-red-300 text-[11px] font-bold">✕</button>
        </div>`).join("")}</div>` : ""}`;
  }

  window.anandaProyGuardar = function () {
    const actual = window.__proyActual && proyectos().find(p => p.id === window.__proyActual);
    const nombreSug = ((el("artName") || {}).value || "").trim() || (actual ? actual.nombre : "");
    abrirModal(actual ? "Guardar cambios del proyecto" : "Guardar proyecto sin terminar", `
      <label class="block"><span class="text-zinc-400">Nombre</span>
        <input id="pyNombre" type="text" value="${esc(nombreSug)}" placeholder="Ej: Ganesha grande" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      <label class="block"><span class="text-zinc-400">Foto (opcional)${actual && actual.foto ? " · ya tiene una, elegí otra para cambiarla" : ""}</span>
        <input id="pyFoto" type="file" accept="image/*" class="input-dark w-full px-2.5 py-1.5 rounded-xl mt-0.5 text-xs" /></label>
      <p class="text-[11px] text-zinc-500">Se guarda todo lo que cargaste en la calculadora. No descuenta nada del stock.</p>`, `
      <button type="button" id="pyBtn" onclick="anandaProyConfirmar()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar</button>`);
  };

  window.anandaProyConfirmar = async function () {
    const nombre = ((el("pyNombre") || {}).value || "").trim();
    if (!nombre) return aviso("Poné un nombre al proyecto.", "⚠️");
    const btn = el("pyBtn"); if (btn) { btn.disabled = true; btn.textContent = "Guardando…"; }
    const archivo = ((el("pyFoto") || {}).files || [])[0];
    let foto = "";
    try { if (archivo) foto = await uploadImage(archivo, "proyecto_" + nombre); } catch (e) {}
    const L = proyectos();
    let p = window.__proyActual && L.find(x => x.id === window.__proyActual);
    if (!p) { p = { id: "PRY-" + Date.now().toString(36).toUpperCase() }; L.push(p); }
    p.nombre = nombre;
    if (foto) p.foto = foto;
    p.fecha = new Date().toISOString();
    p.datos = leerCalc();
    window.__proyActual = p.id;
    persistState();
    cerrarModalT();
    cajaProyectos();
    aviso(`Proyecto "${nombre}" guardado.`, "📁");
  };

  window.anandaProyAbrir = function (id) {
    const p = proyectos().find(x => x.id === id);
    if (!p) return;
    window.__proyActual = p.id;
    ponerCalc(p.datos);
    cajaProyectos();
    aviso(`Abrí "${p.nombre}". Cambiá lo que necesites y tocá Guardar cambios.`, "📂");
  };

  window.anandaProyNuevo = function () {
    window.__proyActual = "";
    ["artName", "artCategory", "artDimensions", "artDescripcion"].forEach(id => { const e2 = el(id); if (e2) e2.value = ""; });
    try { vaciarCalc(); armarCalcSinPrincipal(); recalculate(); } catch (e) {}
    cajaProyectos();
  };

  window.anandaProyBorrar = function (id) {
    const L = proyectos(), i = L.findIndex(x => x.id === id);
    if (i < 0) return;
    if (typeof confirmTwice === "function" && !confirmTwice("proy-" + id, `borrar "${L[i].nombre}"`)) return;
    L.splice(i, 1);
    if (window.__proyActual === id) window.__proyActual = "";
    persistState();
    cajaProyectos();
  };

  /* al guardar el artículo, el proyecto que estaba abierto queda terminado */
  const guardarProy = window.saveArticleFromCalc;
  if (typeof guardarProy === "function") {
    window.saveArticleFromCalc = async function () {
      const antes = state.articles.length;
      const r = await guardarProy.apply(this, arguments);
      if (state.articles.length > antes && window.__proyActual) {
        const L = proyectos(), i = L.findIndex(x => x.id === window.__proyActual);
        const art = state.articles[0];
        if (i >= 0) {
          if (!art.mediaUrl && L[i].foto && !String(L[i].foto).startsWith("data:")) art.mediaUrl = L[i].foto;
          L.splice(i, 1);
        }
        window.__proyActual = "";
        persistState();
        try { cajaProyectos(); } catch (e) {}
      }
      return r;
    };
  }

  const calcProy = window.populateCalcSelects;
  if (typeof calcProy === "function") {
    window.populateCalcSelects = function () {
      calcProy.apply(this, arguments);
      try { cajaProyectos(); } catch (e) {}
    };
  }


  /* ======================= pedidos arriba, editables y con más estados =======================
     Estados guardados (no cambian, para no romper el balance):
       "En Producción" · "Listo" (se ve "Pronto") · "Vendido" (se ve "Pago")
       "Regalo" (nuevo: regalo o gratis, cobra $0) · "Cancelado"               */

  const NOMBRE_ESTADO = { "En Producción": "En producción", "Listo": "Pronto", "Entregado": "Entregado sin cobrar", "Vendido": "Pago", "Regalo": "Regalo / gratis", "Cancelado": "Cancelado" };
  try { if (typeof ORDER_STATUSES !== "undefined" && !ORDER_STATUSES.includes("Regalo")) ORDER_STATUSES.splice(3, 0, "Regalo"); } catch (e) {}
  try { if (typeof ORDER_STATUSES !== "undefined" && !ORDER_STATUSES.includes("Entregado")) ORDER_STATUSES.splice(ORDER_STATUSES.indexOf("Vendido"), 0, "Entregado"); } catch (e) {}

  function opcionesEstado(sel) {
    return Object.keys(NOMBRE_ESTADO).map(k => `<option value="${k}"${k === sel ? " selected" : ""}>${NOMBRE_ESTADO[k]}</option>`).join("");
  }

  /* regalo: el total pasa a 0 y se guarda lo que valía, por si se vuelve atrás */
  const estadoOriginalReg = window.setOrderStatus;
  if (typeof estadoOriginalReg === "function") {
    window.setOrderStatus = function (id, status) {
      const o = state.orders.find(x => x.id === id);
      if (o && status === "Regalo" && o.status !== "Regalo") {
        o.precioAntesRegalo = n(o.total);
        o.total = 0;
        o.soldDate = localDateStr();
      } else if (o && o.status === "Regalo" && status !== "Regalo" && o.precioAntesRegalo != null) {
        o.total = n(o.precioAntesRegalo);
        delete o.precioAntesRegalo;
      }
      return estadoOriginalReg.apply(this, arguments);
    };
  }

  function ordenarPanelPedidos() {
    const panel = el("panel-orders"), lista = el("ordersListContainer");
    if (!panel || !lista) return;
    let tit = el("anandaTituloPedidos");
    if (!tit) {
      lista.insertAdjacentHTML("beforebegin", `<h2 id="anandaTituloPedidos" class="text-base font-bold text-white">Pedidos</h2>`);
      tit = el("anandaTituloPedidos");
    }
    const form = el("ordDate") && el("ordDate").closest(".card-dark");
    const clientes = el("anandaBtnClientes") && el("anandaBtnClientes").parentElement;
    /* orden: cargar pedido arriba de todo, después título, botones y la lista de pedidos,
       luego lo demás, y "Para comprar" (filamentos) bien al final */
    const arriba = [form, tit, clientes, lista].filter(Boolean);
    arriba.slice().reverse().forEach(x => panel.prepend(x));
    const compras = el("anandaSugeridos");
    if (compras) panel.appendChild(compras);
    /* las etiquetas de estado con los nombres nuevos */
    lista.querySelectorAll("select[data-id]").forEach(sel => {
      [...sel.options].forEach(o => { if (NOMBRE_ESTADO[o.value]) o.textContent = NOMBRE_ESTADO[o.value]; });
    });
    const est = el("ordStatus");
    if (est && !est.dataset.nuevo) { est.dataset.nuevo = "1"; est.innerHTML = opcionesEstado("En Producción").replace(/<option value="Cancelado"[^>]*>[^<]*<\/option>/, ""); }
  }

  function adornarPedidos() {
    const cajas = document.querySelectorAll("#ordersListContainer > .card-dark");
    state.orders.forEach((o, i) => {
      const caja = cajas[i];
      if (!caja || caja.querySelector(".ped-editar")) return;
      const txt = caja.querySelector("div");
      if (txt && o.color && !caja.querySelector(".ped-color")) {
        txt.insertAdjacentHTML("beforeend", `<p class="ped-color text-[11px] text-zinc-300 mt-0.5">🎨 ${esc(o.color)}</p>`);
      }
      if (o.status === "Regalo" && txt) txt.insertAdjacentHTML("beforeend", `<p class="text-[11px] text-pink-300 mt-0.5">🎁 Regalo / gratis${o.precioAntesRegalo ? ` (valía ${pesos(o.precioAntesRegalo)})` : ""}</p>`);
      const borrar = caja.querySelector('[onclick^="deleteOrder"]');
      const btn = `<button type="button" data-id="${esc(o.id)}" onclick="anandaEditarPedido(this.dataset.id)" class="ped-editar px-2 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Editar</button>`;
      if (borrar) borrar.insertAdjacentHTML("beforebegin", btn);
      else caja.insertAdjacentHTML("beforeend", btn);
    });
  }

  window.anandaEditarPedido = function (id) {
    const o = state.orders.find(x => x.id === id);
    if (!o) return;
    const art = state.articles.find(a => a.id === o.articleId);
    let cols = [];
    try { cols = art ? coloresOfrecidos(art).map(c => c.color) : []; } catch (e) {}
    if (!cols.length) cols = coloresDisponibles().map(f => f.color);
    window.__pedEdit = id;
    abrirModal(`Editar pedido ${o.id}`, `
      <div class="grid grid-cols-2 gap-2">
        <label class="block col-span-2"><span class="text-zinc-400">Cliente</span>
          <input id="peCliente" type="text" value="${esc(o.client || "")}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
        <label class="block"><span class="text-zinc-400">Día del pedido</span>
          <input id="peFecha" type="date" value="${esc(o.date || "")}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
        <label class="block"><span class="text-zinc-400">Entregar el</span>
          <input id="peEntrega" type="date" value="${esc(o.dueDate || "")}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
        <label class="block col-span-2"><span class="text-zinc-400">Color</span>
          <input id="peColor" type="text" list="peColores" value="${esc(o.color || "")}" placeholder="Elegí o escribí el color" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" />
          <datalist id="peColores">${cols.map(c => `<option value="${esc(c)}"></option>`).join("")}</datalist></label>
        <label class="block"><span class="text-zinc-400">Estado</span>
          <select id="peEstado" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5">${opcionesEstado(o.status)}</select></label>
        <label class="block"><span class="text-zinc-400">Total ($)</span>
          <input id="peTotal" type="number" min="0" value="${n(o.total)}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
        <label class="block col-span-2"><span class="text-zinc-400">Seña cobrada ($)</span>
          <input id="peSenia" type="number" min="0" value="${n(o.deposit)}" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5" /></label>
      </div>
      <p class="text-[11px] text-zinc-500">"Regalo / gratis" deja el total en $0 y no suma a las ventas, pero el material sí se descuenta.</p>`, `
      <button type="button" onclick="anandaGuardarPedido()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Guardar</button>`);
  };

  window.anandaGuardarPedido = function () {
    const o = state.orders.find(x => x.id === window.__pedEdit);
    if (!o) return cerrarModalT();
    const v = id => ((el(id) || {}).value || "").trim();
    o.client = v("peCliente") || o.client;
    if (v("peFecha")) o.date = v("peFecha");
    if (v("peEntrega")) o.dueDate = v("peEntrega"); else delete o.dueDate;
    if (v("peColor")) o.color = v("peColor"); else delete o.color;
    const senia = n(v("peSenia")); if (senia > 0) o.deposit = senia; else delete o.deposit;
    const estado = v("peEstado") || o.status;
    if (estado !== "Regalo") o.total = n(v("peTotal"));
    cerrarModalT();
    if (estado !== o.status) setOrderStatus(o.id, estado);
    else { persistState(); try { refreshAllUI(); } catch (e) {} aviso("Pedido actualizado.", "✅"); }
  };

  const crearRegalo = window.createOrder;
  if (typeof crearRegalo === "function") {
    window.createOrder = function () {
      const regalo = ((el("ordStatus") || {}).value) === "Regalo";
      const antes = state.orders.length;
      const r = crearRegalo.apply(this, arguments);
      if (regalo && state.orders.length > antes) {
        const o = state.orders[0];
        o.precioAntesRegalo = n(o.total); o.total = 0; o.soldDate = o.date || localDateStr();
        persistState(); try { refreshAllUI(); } catch (e) {}
      }
      return r;
    };
  }

  const ordenesArriba = window.renderOrders;
  if (typeof ordenesArriba === "function") {
    window.renderOrders = function () {
      ordenesArriba.apply(this, arguments);
      try { adornarPedidos(); ordenarPanelPedidos(); } catch (e) { console.warn("pedidos arriba:", e); }
      try { const b = el("badgePendingOrders"); if (b) b.textContent = state.orders.filter(o => o.status === "En Producción" || o.status === "Listo").length; } catch (e) {}
    };
  }

  const tabPedidos = typeof setAdminTab === "function" ? setAdminTab : null;
  if (tabPedidos) {
    setAdminTab = function (id) {
      const r = tabPedidos.apply(this, arguments);
      if (id === "orders") { try { ordenarPanelPedidos(); } catch (e) {} }
      return r;
    };
  }


  /* ======================= modo 100% de descuento =======================
     Precio de venta 0, pero el material SÍ se descuenta: los gramos de cada
     filamento y los insumos de la receta del producto, por cada unidad.   */

  function casilla100(id) {
    return `<label class="flex items-start gap-2 p-2.5 rounded-xl border border-pink-800/60 bg-pink-950/20 cursor-pointer col-span-2">
      <input id="${id}" type="checkbox" class="w-4 h-4 mt-0.5 accent-pink-500" onchange="anandaModo100('${id}')" />
      <span class="text-[11px] text-pink-100"><strong>Modo 100% de descuento</strong> — precio $0, pero se descuentan del stock los gramos y los insumos del producto.</span>
    </label>`;
  }

  window.anandaModo100 = function (id) {
    const on = !!(el(id) || {}).checked;
    const campo = { vr100: "vrDesc", ord100: "ordDesc", vm100: "vmDesc" }[id];
    const d = el(campo);
    if (d) { d.value = on ? 100 : 0; d.readOnly = on; d.dispatchEvent(new Event("input")); }
  };

  function consumirProducto(art, qty) {
    const filas = recetaEfectiva(art), ins = insuDe(art);
    if (!filas.length && !ins.length) return { costo: 0, faltan: [`${art.name} no tiene receta: no se descontó material`] };
    return aplicarConsumo(art, qty, filas, ins, false);
  }

  function avisarConsumo(r) {
    if (r.faltan.length) aviso("Regalado a $0. Ojo: " + r.faltan[0], "⚠️");
    else aviso(`Regalado a $0. Se descontaron ${pesos(r.costo)} de material.`, "🎁");
  }

  /* venta rápida */
  const vrAbrir100 = window.quickSellArticle;
  if (typeof vrAbrir100 === "function") {
    window.quickSellArticle = function () {
      const r = vrAbrir100.apply(this, arguments);
      try {
        const d = el("vrDesc");
        if (d && !el("vr100")) d.closest(".grid").insertAdjacentHTML("beforeend", casilla100("vr100"));
      } catch (e) {}
      return r;
    };
  }
  const vrConfirmar100 = window.anandaConfirmarVenta;
  if (typeof vrConfirmar100 === "function") {
    window.anandaConfirmarVenta = function (artId) {
      const on = !!(el("vr100") || {}).checked;
      const qty = Math.max(1, parseInt((el("vrQty") || {}).value) || 1);
      const antes = state.orders.length;
      const r = vrConfirmar100.apply(this, arguments);
      if (on && state.orders.length > antes) {
        const art = state.articles.find(a => a.id === artId);
        if (art) { state.orders[0].modo100 = true; avisarConsumo(consumirProducto(art, qty)); try { refreshAllUI(); } catch (e) {} }
      }
      return r;
    };
  }

  /* formulario de pedido */
  function casillaPedido100() {
    if (el("ord100")) return;
    const d = el("ordDesc");
    const caja = d && d.closest(".grid");
    if (caja) caja.insertAdjacentHTML("beforeend", casilla100("ord100"));
  }
  const crear100 = window.createOrder;
  if (typeof crear100 === "function") {
    window.createOrder = function () {
      const on = !!(el("ord100") || {}).checked;
      const art = state.articles.find(a => a.id === (el("ordArticle") || {}).value);
      const qty = Math.max(1, parseInt((el("ordQty") || {}).value) || 1);
      const antes = state.orders.length;
      const r = crear100.apply(this, arguments);
      if (on && art && state.orders.length > antes) {
        const o = state.orders[0];
        o.total = 0; o.modo100 = true;
        avisarConsumo(consumirProducto(art, qty));
        const c = el("ord100"); if (c) { c.checked = false; window.anandaModo100("ord100"); }
        persistState(); try { refreshAllUI(); } catch (e) {}
      }
      return r;
    };
  }
  /* venta con varios artículos */
  const vmAbrir100 = window.anandaVentaMulti;
  if (typeof vmAbrir100 === "function") {
    window.anandaVentaMulti = function () {
      const r = vmAbrir100.apply(this, arguments);
      try { const d = el("vmDesc"); if (d && !el("vm100")) d.closest(".grid").insertAdjacentHTML("beforeend", casilla100("vm100")); } catch (e) {}
      return r;
    };
  }
  const vmGuardar100 = window.anandaVmGuardar;
  if (typeof vmGuardar100 === "function") {
    window.anandaVmGuardar = function () {
      const on = !!(el("vm100") || {}).checked;
      let lineas = [];
      try { lineas = lineasVm(); } catch (e) {}
      const antes = state.orders.length;
      const r = vmGuardar100.apply(this, arguments);
      if (on && state.orders.length > antes) {
        let costo = 0; const faltan = [];
        lineas.forEach(L => {
          const art = state.articles.find(a => a.id === L.artId);
          if (!art) return;
          const x = consumirProducto(art, Math.max(1, Math.round(n(L.qty))));
          costo += n(x.costo); faltan.push(...x.faltan);
        });
        state.orders.slice(0, state.orders.length - antes).forEach(o => { o.modo100 = true; o.total = 0; });
        persistState(); try { refreshAllUI(); } catch (e) {}
        avisarConsumo({ costo, faltan });
      }
      return r;
    };
  }

  const pedidos100 = window.renderOrders;
  if (typeof pedidos100 === "function") {
    window.renderOrders = function () {
      const r = pedidos100.apply(this, arguments);
      try { casillaPedido100(); } catch (e) {}
      return r;
    };
  }


  /* ======================= vista del cliente más compacta =======================
     En el celular la cabecera ocupaba media pantalla. Para el cliente (sin
     sesión): letra y botones más chicos, la cabecera no queda pegada arriba,
     primero la frase, después la práctica y las láminas resumidas con
     "ver completa", y abajo todo el catálogo.                               */

  const ABIERTAS = {};   /* lo que el cliente desplegó, para que no se cierre al repintar */

  function estiloCliente() {
    if (el("anandaEstiloCliente")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloCliente";
    s.textContent = `
      @media (max-width: 768px) {
        html.ananda-cliente:root { font-size: 15px !important; }
        html.ananda-cliente header { position: static !important; }
        html.ananda-cliente header > div { padding-top: .5rem; padding-bottom: .5rem; gap: .5rem; }
        html.ananda-cliente header a, html.ananda-cliente header button {
          min-height: 0 !important; padding: .3rem .6rem !important; font-size: .75rem !important; border-radius: .7rem !important; }
        html.ananda-cliente header h1 { font-size: 1.05rem !important; }
        html.ananda-cliente header p { font-size: .68rem !important; }
        html.ananda-cliente header img, html.ananda-cliente header svg { max-height: 2.4rem; }
        html.ananda-cliente header .w-11 { width: 2.4rem; height: 2.4rem; }
        html.ananda-cliente #publicStoreView button, html.ananda-cliente #publicStoreView a { min-height: 0 !important; }
      }
      .ananda-plegada { position: relative; overflow: hidden; }
      .ananda-plegada::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 4rem;
        background: linear-gradient(to bottom, rgba(13,13,18,0), rgba(13,13,18,.97)); pointer-events: none; }
      .ananda-desplegar { display: block; width: 100%; margin-top: .4rem; padding: .45rem .8rem; border-radius: .8rem;
        font-size: .78rem; font-weight: 700; color: rgb(233,213,255); background: rgba(88,28,135,.35);
        border: 1px solid rgba(126,34,206,.5); }
      html.ananda-cliente .ananda-desc { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; cursor: pointer; }
      html.ananda-cliente .ananda-desc.abierta { display: block; -webkit-line-clamp: unset; }
    `;
    document.head.appendChild(s);
  }

  function esCliente() {
    try { return !(typeof isAdminView !== "undefined" && isAdminView); } catch (e) { return true; }
  }

  function plegar(caja, clave, alto, textoVer) {
    if (!caja) return;
    const sig = caja.nextElementSibling;
    if (sig && sig.classList && sig.classList.contains("ananda-desplegar")) sig.remove();
    if (ABIERTAS[clave]) { caja.classList.remove("ananda-plegada"); caja.style.maxHeight = ""; }
    else { caja.classList.add("ananda-plegada"); caja.style.maxHeight = alto; }
    caja.insertAdjacentHTML("afterend",
      `<button type="button" class="ananda-desplegar" onclick="anandaDesplegar('${clave}')">${ABIERTAS[clave] ? "Mostrar menos ▲" : textoVer + " ▼"}</button>`);
  }

  window.anandaDesplegar = function (clave) {
    ABIERTAS[clave] = !ABIERTAS[clave];
    try { ordenCliente(); } catch (e) {}
    if (!ABIERTAS[clave]) { const c = el(CAJAS_CLIENTE[clave].id); if (c) c.scrollIntoView({ block: "nearest" }); }
  };

  const CAJAS_CLIENTE = {
    practica: { id: "anandaPractica", alto: "11rem", ver: "Leer la práctica completa" },
    kriya: { id: "anandaKriya", alto: "15rem", ver: "Ver la práctica ilustrada" },
    clases: { id: "anandaClases", alto: "15rem", ver: "Ver la clase ilustrativa" }
  };

  function ordenCliente() {
    const html = document.documentElement;
    if (!esCliente()) { html.classList.remove("ananda-cliente"); return; }
    html.classList.add("ananda-cliente");
    estiloCliente();
    document.querySelectorAll(".ananda-desplegar").forEach(b => b.remove());
    /* la frase, la práctica y las láminas van antes del catálogo */
    const tabs = el("pubSec-stock");
    const catalogo = tabs && tabs.closest(".card-dark, .rounded-2xl");
    const piezas = ["anandaFrase", "anandaJyotish", "anandaRespiracion", "anandaPractica", "anandaKriya", "anandaClases"].map(el).filter(Boolean);
    if (catalogo && catalogo.parentElement) {
      piezas.forEach(p => {
        /* el botón de desplegar viaja con su caja */
        const sig = p.nextElementSibling;
        catalogo.parentElement.insertBefore(p, catalogo);
        if (sig && sig.classList && sig.classList.contains("ananda-desplegar")) catalogo.parentElement.insertBefore(sig, catalogo);
      });
    }
    Object.keys(CAJAS_CLIENTE).forEach(k => {
      const c = CAJAS_CLIENTE[k];
      plegar(el(c.id), k, c.alto, c.ver);
    });
  }

  const practicaCompacta = cajaPractica;
  cajaPractica = function () {
    const r = practicaCompacta.apply(this, arguments);
    try { ordenCliente(); } catch (e) { console.warn("cliente compacto:", e); }
    return r;
  };

  const tiendaCompacta = window.renderPublicStore;
  if (typeof tiendaCompacta === "function") {
    window.renderPublicStore = function () {
      const r = tiendaCompacta.apply(this, arguments);
      try { ordenCliente(); } catch (e) {}
      return r;
    };
  }

  const modoCompacto = window.updateModeVisibility;
  if (typeof modoCompacto === "function") {
    window.updateModeVisibility = function () {
      const r = modoCompacto.apply(this, arguments);
      try { ordenCliente(); } catch (e) {}
      return r;
    };
  }


  /* ======================= me gusta =======================
     Un corazón en la frase, la práctica, la práctica ilustrada, la clase y
     cada artículo. El total vive en el Apps Script (darLike / obtenerLikes);
     lo que marcó cada persona queda en su teléfono, así puede desmarcarlo. */

  const MIOS_KEY = "ananda_likes_mios";
  let LIKES = {};
  let likesPedidos = false;

  function misLikes() {
    try { return JSON.parse(localStorage.getItem(MIOS_KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function guardarMios(m) { try { localStorage.setItem(MIOS_KEY, JSON.stringify(m)); } catch (e) {} }

  /* un código corto y estable a partir del texto (para frases y prácticas) */
  function hashTexto(t) {
    let h = 5381;
    const s = String(t || "");
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function claveLimpia(tipo, id) {
    return tipo + ":" + String(id || "").replace(/[^\w\-.]/g, "").slice(0, 80);
  }

  function claveDe(tipo) {
    try {
      if (tipo === "frase") { const f = fraseDelDia(); return f ? claveLimpia("frase", hashTexto(f.texto)) : ""; }
      if (tipo === "practica") { const p = practicaDelDia(); return p ? claveLimpia("practica", hashTexto(p.titulo)) : ""; }
      if (tipo === "kriya") { const k = kriyaAMostrar(); return k ? claveLimpia("kriya", k.id) : ""; }
      if (tipo === "clase") { const c = claseAMostrar(); return c ? claveLimpia("clase", c.id) : ""; }
      if (tipo === "respiracion") { const l = respDelDia(); return l ? claveLimpia("respiracion", jyClave(l.archivo)) : ""; }
      if (tipo === "jyotish") { const l = jyLaminaDelDia(); return l ? claveLimpia("jyotish", jyClave(l.archivo)) : ""; }
    } catch (e) {}
    return "";
  }

  function botonLike(clave, chico) {
    const mio = !!misLikes()[clave];
    const tot = n(LIKES[clave]);
    return `<button type="button" data-like="${esc(clave)}" onclick="event.stopPropagation(); anandaLike(this.dataset.like)"
      class="ananda-like inline-flex items-center justify-center gap-1.5 rounded-full border-2 font-bold shadow-lg transition active:scale-95
      ${mio ? "bg-pink-600/40 border-pink-500 text-pink-100" : "bg-zinc-900/90 border-zinc-600 text-zinc-200 hover:border-pink-500/70"}"
      title="${mio ? "Ya te gusta · tocá para sacarlo" : "Me gusta"}" aria-label="${mio ? "Quitar me gusta" : "Me gusta"}"><span>${mio ? "♥" : "♡"}</span><span>${tot > 0 ? tot : ""}</span></button>`;
  }

  /* el corazón grande y fácil de tocar (le gana a las reglas compactas de la vista del cliente) */
  (function estiloLike() {
    if (el("anandaEstiloLike")) return;
    const st = document.createElement("style");
    st.id = "anandaEstiloLike";
    st.textContent = `
      .ananda-like, html.ananda-cliente #publicStoreView button.ananda-like { min-height: 46px !important; min-width: 58px; padding: .35rem .95rem !important;
        font-size: 1.05rem !important; line-height: 1 !important; box-shadow: 0 4px 14px rgba(0,0,0,.45); }
      .ananda-like > span:first-child { font-size: 1.6rem; line-height: 1; }`;
    document.head.appendChild(st);
  })();

  function ponerLikes() {
    const cajas = { frase: "anandaFrase", practica: "anandaPractica", kriya: "anandaKriya", clase: "anandaClases", jyotish: "anandaJyotish", respiracion: "anandaRespiracion" };
    Object.keys(cajas).forEach(tipo => {
      const caja = el(cajas[tipo]);
      if (!caja) return;
      const clave = claveDe(tipo);
      const ya = caja.querySelector(":scope > .ananda-like-sitio");
      if (!clave) { if (ya) ya.remove(); return; }
      if (getComputedStyle(caja).position === "static") caja.style.position = "relative";
      const html = `<div class="ananda-like-sitio" style="position:absolute; top:.5rem; right:.5rem; z-index:5">${botonLike(clave, true)}</div>`;
      if (ya) ya.outerHTML = html; else caja.insertAdjacentHTML("afterbegin", html);
    });
    const grid = el("publicGrid");
    if (grid) grid.querySelectorAll(":scope > div").forEach(card => {
      const ref = card.querySelector("[data-a]");
      if (!ref) return;
      const clave = claveLimpia("art", ref.dataset.a);
      const ya = card.querySelector(".ananda-like-sitio");
      const html = `<div class="ananda-like-sitio" style="position:absolute; top:.6rem; right:.6rem; z-index:5">${botonLike(clave, false)}</div>`;
      if (getComputedStyle(card).position === "static") card.style.position = "relative";
      if (ya) ya.outerHTML = html; else card.insertAdjacentHTML("afterbegin", html);
    });
  }

  async function traerLikes() {
    if (likesPedidos) return;
    likesPedidos = true;
    try {
      const r = await gas("obtenerLikes");
      if (r && r.ok && r.likes) { LIKES = r.likes; ponerLikes(); }
    } catch (e) { likesPedidos = false; }
  }

  /* quién da el me gusta: un código al azar de este teléfono y, si quiere, su nombre.
     Solo lo ve el administrador (obtenerReporteLikes pide la sesión del taller). */
  const QUIEN_ID_KEY = "ananda_like_id", QUIEN_NOM_KEY = "ananda_like_nombre", QUIEN_PREG_KEY = "ananda_like_pregunte";
  function miQuien() {
    let id = "";
    try { id = localStorage.getItem(QUIEN_ID_KEY) || ""; } catch (e) {}
    if (!/^[a-z0-9]{8,24}$/.test(id)) {
      id = (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).replace(/[^a-z0-9]/g, "").slice(0, 20);
      try { localStorage.setItem(QUIEN_ID_KEY, id); } catch (e) {}
    }
    let nombre = "";
    try { nombre = localStorage.getItem(QUIEN_NOM_KEY) || ""; } catch (e) {}
    if (!nombre) nombre = ((el("cartCustomerName") || {}).value || "").trim();
    return { id, nombre: nombre.slice(0, 40) };
  }
  function yaPregunte() { try { return !!localStorage.getItem(QUIEN_PREG_KEY); } catch (e) { return true; } }

  function preguntarNombre(listo) {
    if (miQuien().nombre || yaPregunte()) return listo();
    try { localStorage.setItem(QUIEN_PREG_KEY, "1"); } catch (e) {}
    const v = document.createElement("div");
    v.id = "anandaLikeNombre";
    v.className = "fixed inset-x-0 bottom-0 z-[60] p-3";
    v.innerHTML = `<div class="card-dark max-w-md mx-auto rounded-2xl border border-pink-500/50 p-4 space-y-2 shadow-2xl">
        <p class="text-sm font-bold text-white">♥ ¡Gracias por tu me gusta!</p>
        <p class="text-xs text-zinc-400">¿Querés dejar tu nombre? Es opcional y solo lo vemos nosotros.</p>
        <input id="anandaLikeNom" maxlength="40" placeholder="Tu nombre" class="input-dark w-full px-3 py-2 rounded-xl text-sm" />
        <div class="flex gap-2"><button type="button" data-r="0" class="flex-1 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">Ahora no</button>
          <button type="button" data-r="1" class="flex-1 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Listo</button></div></div>`;
    document.body.appendChild(v);
    const fin = (guardar) => {
      const nom = String((el("anandaLikeNom") || {}).value || "").trim().slice(0, 40);
      if (guardar && nom) try { localStorage.setItem(QUIEN_NOM_KEY, nom); } catch (e) {}
      v.remove();
      listo();
    };
    v.querySelectorAll("button[data-r]").forEach(b => b.addEventListener("click", () => fin(b.dataset.r === "1")));
    const inp = el("anandaLikeNom");
    if (inp) inp.addEventListener("keydown", e => { if (e.key === "Enter") fin(true); });
  }

  async function mandarLike(clave, delta) {
    try {
      const r = await gas("darLike", clave, delta, miQuien());
      if (r && r.ok) { LIKES[clave] = n(r.total); ponerLikes(); }
    } catch (e) { /* sin señal: queda marcado en el teléfono igual */ }
  }

  window.anandaLike = function (clave) {
    const m = misLikes();
    const sacar = !!m[clave];
    if (sacar) delete m[clave]; else m[clave] = 1;
    guardarMios(m);
    LIKES[clave] = Math.max(0, n(LIKES[clave]) + (sacar ? -1 : 1));
    ponerLikes();
    if (sacar) mandarLike(clave, -1);
    else preguntarNombre(() => mandarLike(clave, 1));
  };

  const practicaLikes = cajaPractica;
  cajaPractica = function () {
    const r = practicaLikes.apply(this, arguments);
    try { ponerLikes(); traerLikes(); } catch (e) {}
    return r;
  };

  const tiendaLikes = window.renderPublicStore;
  if (typeof tiendaLikes === "function") {
    window.renderPublicStore = function () {
      const r = tiendaLikes.apply(this, arguments);
      try { ponerLikes(); traerLikes(); } catch (e) {}
      return r;
    };
  }


  /* ======================= balance: sin cobrar, descuentos y regalos =======================
     - "Entregado sin cobrar": nuevo estado de pedido; se lista como deuda hasta que pasa a Pago.
     - Descuentos: diferencia entre precio de lista y lo cobrado en las ventas pagas del mes.
     - Regalos / 100%: lo que valían, lo que costó hacerlos (material, luz, máquina).
     - Costo de producción total = costo de lo vendido + costo de lo regalado.
     Los regalos con estado "Regalo" no estaban en el costo: ahora restan de la ganancia real. */

  function valorLista(o) {
    if (n(o.listTotal) > 0) return n(o.listTotal);
    if (n(o.precioAntesRegalo) > 0) return n(o.precioAntesRegalo);
    const art = state.articles.find(a => a.id === o.articleId);
    const q = n(o.qty) || 1;
    try { if (art && typeof getUnitTierPrice === "function") return n(getUnitTierPrice(art, q)) * q; } catch (e) {}
    return n(o.total) + n(o.discount);
  }
  const esRegalo = o => o.status === "Regalo" || (o.modo100 && o.status !== "Cancelado");

  function extrasMes(m) {
    const pagas = ventasDelMes(m).filter(o => !o.modo100);
    let lista = 0, cobrado = 0, desc = 0, conDesc = 0;
    pagas.forEach(o => {
      const li = valorLista(o), co = n(o.total);
      const d = Math.max(0, n(o.discount) || (li - co));
      lista += co + d; cobrado += co; desc += d; if (d > 0) conDesc++;
    });
    const regalos = state.orders.filter(o => esRegalo(o) && delMes(o.soldDate || o.date, m));
    const regValor = regalos.reduce((a, o) => a + valorLista(o), 0);
    const regCosto = regalos.reduce((a, o) => a + costoDeVenta(o), 0);
    const regFuera = regalos.filter(o => o.status === "Regalo").reduce((a, o) => a + costoDeVenta(o), 0);
    const deben = state.orders.filter(o => o.status === "Entregado");
    const debeTotal = deben.reduce((a, o) => a + Math.max(0, n(o.total) - n(o.deposit)), 0);
    const costoVendido = ventasDelMes(m).reduce((a, o) => a + costoDeVenta(o), 0);
    return {
      desc, conDesc, lista, cobrado, descPct: lista > 0 ? Math.round(desc * 1000 / lista) / 10 : 0,
      regalos, regValor, regCosto, regFuera,
      deben, debeTotal,
      costoProd: costoVendido + regFuera,
      regaladoTotal: desc + regValor
    };
  }

  function extrasHTML(m) {
    const x = extrasMes(m);
    const fila = (a, b, c) => `<div class="flex items-center gap-2 p-2 rounded-lg bg-zinc-900 border border-zinc-800">
        <span class="min-w-0 flex-1"><span class="block text-white truncate">${a}</span><span class="text-zinc-400">${b}</span></span>
        <span class="font-bold shrink-0">${c}</span></div>`;
    return `
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
        ${tarjeta("Costo de producción total", "-" + pesos(x.costoProd), "text-amber-400", "lo vendido + lo regalado")}
        ${tarjeta("Descuentos dados", "-" + pesos(x.desc), "text-amber-400", x.conDesc ? `${x.conDesc} venta(s) · ${x.descPct}% de lo que valían` : "sin descuentos este mes")}
        ${tarjeta("Regalos / 100%", x.regalos.length + " artículo(s)", "text-pink-300", x.regalos.length ? `valían ${pesos(x.regValor)} · costaron ${pesos(x.regCosto)}` : "nada regalado este mes")}
        ${tarjeta("Plata que dejaste de cobrar", pesos(x.regaladoTotal), "text-pink-300", "descuentos + valor de lo regalado")}
        ${tarjeta("Entregado sin cobrar", pesos(x.debeTotal), x.debeTotal > 0 ? "text-rose-400" : "text-emerald-400", x.deben.length ? x.deben.length + " pedido(s), de cualquier mes" : "nadie te debe")}
      </div>
      ${x.deben.length ? `<div class="card-dark rounded-2xl p-4 space-y-2">
        <h4 class="font-bold text-white text-sm">Entregado y todavía sin cobrar</h4>
        <div class="space-y-1.5 text-xs">${x.deben.map(o => fila(esc((o.client || "Cliente") + " · " + (o.articleName || "")),
          esc(o.date || "") + (n(o.deposit) > 0 ? " · seña " + pesos(o.deposit) : ""),
          `<span class="text-rose-400">${pesos(Math.max(0, n(o.total) - n(o.deposit)))}</span>`)).join("")}</div>
        <p class="text-[11px] text-zinc-500">Cuando te paguen, cambiá el pedido a "Pago" y pasa a las ventas.</p></div>` : ""}
      ${x.regalos.length ? `<div class="card-dark rounded-2xl p-4 space-y-2">
        <h4 class="font-bold text-white text-sm">Regalado en ${esc(m)}</h4>
        <div class="space-y-1.5 text-xs">${x.regalos.map(o => fila(esc((o.articleName || "") + " · " + (o.client || "")),
          `${n(o.qty) || 1} unid. · valía ${pesos(valorLista(o))}`,
          `<span class="text-amber-400">-${pesos(costoDeVenta(o))}</span>`)).join("")}</div>
        <p class="text-[11px] text-zinc-500">El número de la derecha es lo que te costó hacerlo. Ya está restado de la ganancia real.</p></div>` : ""}`;
  }

  const pintarBalanceBase = pintarBalance;
  pintarBalance = function () {
    pintarBalanceBase();
    const c = el("anandaBalanceExtra");
    if (!c) return;
    const m = mesElegido();
    const x = extrasMes(m);
    /* ganancia real: también resta lo que costaron los regalos que no estaban en las ventas */
    if (x.regFuera > 0) {
      const r = resumenMes(m);
      const neto = r.neto - x.regFuera;
      c.querySelectorAll(".card-dark").forEach(t => {
        const s = t.querySelector("span");
        if (s && s.textContent.trim() === "Ganancia real") {
          const p = t.querySelector("p");
          p.textContent = pesos(neto);
          p.className = "text-xl font-extrabold mt-1 " + (neto >= 0 ? "text-white" : "text-rose-400");
          const pie = t.querySelectorAll("p")[1];
          if (pie) pie.textContent = "margen - gastos - comisiones - merma - regalos + envíos";
        }
      });
    }
    let e = el("anandaBalanceExtra2");
    if (!e) { e = document.createElement("div"); e.id = "anandaBalanceExtra2"; e.className = "space-y-3"; c.prepend(e); }
    e.innerHTML = extrasHTML(m);
  };

  /* ======================= calidad de impresión: perfiles, humedad, calibración y holguras =======================
     Sale de las guías de impresión (temperaturas, calibración y tolerancias).
     Todo lo nuevo se guarda en state.settings (perfilesImp, impresoras, holguras)
     y en dos campos nuevos de cada bobina (abierta, secada). No borra ni cambia
     nada de lo que ya estaba guardado.                                           */

  /* tabla de la guía de temperaturas: solo se usa si la bobina no está en el catálogo */
  const TEMP_GUIA = {
    PLA:  { n: [190, 220], c: [50, 60],   ini: 200, tip: "Repetí la prueba al cambiar marca, color o tipo de PLA." },
    PETG: { n: [225, 250], c: [70, 85],   ini: 235, tip: "Secalo antes de usar: evita burbujas y acabado irregular." },
    ABS:  { n: [235, 260], c: [90, 110],  ini: 245, tip: "Cámara cerrada y sin corrientes de aire." },
    TPU:  { n: [210, 240], c: [40, 60],   ini: 225, tip: "Imprimí lento y con poca retracción." },
    ASA:  { n: [240, 265], c: [90, 110],  ini: 250, tip: "Cámara cerrada y buena ventilación: libera vapores." },
    PA:   { n: [250, 290], c: [70, 100],  ini: 270, tip: "Totalmente seco; boquilla endurecida si tiene fibra." },
    PC:   { n: [260, 310], c: [100, 120], ini: 280, tip: "Cámara cerrada, cama caliente y filamento seco." }
  };

  function matGuia(tipo) {
    const s = limpio(tipo).toUpperCase().replace(/\s+/g, "");
    if (!s) return "";
    if (/^(PA|NYLON)/.test(s)) return "PA";
    if (/^PVA/.test(s)) return "PVA";
    if (/^PETG|^PCTG|^PET/.test(s)) return "PETG";
    if (/^PLA/.test(s)) return "PLA";
    if (/^ABS/.test(s)) return "ABS";
    if (/^ASA/.test(s)) return "ASA";
    if (/^TPU|^TPE/.test(s)) return "TPU";
    if (/^PC/.test(s)) return "PC";
    return "";
  }

  const rangoTxt = (a, u) => a ? `${a[0]}–${a[1]} ${u}` : "";
  const hoyCal = () => localDateStr();
  const diasDesde = f => { const d = diasHasta(f); return d == null ? null : -d; };
  const lista = k => Array.isArray(state.settings[k]) ? state.settings[k] : [];

  /* ---------- perfiles probados (la "ficha final de configuración") ---------- */

  const clavePerfil = f => [f.brand, f.type, f.variant, f.color].map(limpio).join("|");
  const claveLinea = k => String(k || "").split("|").slice(0, 3).join("|");

  /* el más nuevo de ese color; si no hay, uno de la misma línea (otro color) */
  function perfilDe(f) {
    if (!f || !f.brand) return null;
    const k = clavePerfil(f), L = lista("perfilesImp");
    const exacto = L.find(p => p.clave === k);
    if (exacto) return { p: exacto, exacto: true };
    const linea = L.find(p => claveLinea(p.clave) === claveLinea(k));
    return linea ? { p: linea, exacto: false } : null;
  }

  /* el perfil probado manda; si la bobina no está en el catálogo, uso la guía */
  const paramsDeBase = paramsBobina;
  paramsBobina = function (f) {
    const p = paramsDeBase(f);
    try {
      const pr = perfilDe(f);
      if (pr && pr.exacto) {
        const P = pr.p;
        if (P.boquilla) p.boquilla = P.boquilla + " °C";
        if (P.cama) p.cama = P.cama + " °C";
        if (P.velocidad) p.velocidad = P.velocidad + " mm/s";
        if (P.flujo) p.flujo = String(P.flujo);
        if (P.retraccion) p.retraccion = P.retraccion + " mm";
        if (P.ventilacion) p.ventilador = P.ventilacion + " %";
        p.probado = P;
      }
      if (!p.boquilla) {
        const g = TEMP_GUIA[matGuia(f && f.type)];
        if (g) {
          p.boquilla = rangoTxt(g.n, "°C"); p.cama = p.cama || rangoTxt(g.c, "°C");
          p.rangoBoquilla = p.boquilla; p.rangoCama = rangoTxt(g.c, "°C"); p.guia = true;
        }
      }
    } catch (e) { console.warn("perfil:", e); }
    return p;
  };

  function opcionesImpresora(sel) {
    const L = lista("impresoras");
    return `<option value="">— sin indicar —</option>` + L.map(i =>
      `<option value="${esc(i.nombre)}" ${i.nombre === sel ? "selected" : ""}>${esc(i.nombre)}</option>`).join("");
  }

  const CHECK_PRUEBA = [["superficie", "Superficie"], ["puentes", "Puentes"], ["hilos", "Sin hilos"], ["union", "Unión entre capas"]];

  function campo(id, etiqueta, valor, ph, tipo) {
    return `<label class="block"><span class="text-[11px] text-zinc-400">${etiqueta}</span>
      <input id="${id}" type="${tipo || "text"}" value="${esc(valor == null ? "" : valor)}" placeholder="${esc(ph || "")}"
        class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5 text-xs" /></label>`;
  }

  const numDe = s => { const m = String(s || "").match(/-?\d+(?:[.,]\d+)?/); return m ? m[0].replace(",", ".") : ""; };

  window.anandaPerfil = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const pr = perfilDe(f);
    const P = (pr && pr.exacto) ? pr.p : {};
    const base = paramsDeBase(f);
    const g = TEMP_GUIA[matGuia(f.type)];
    const mid = base.rangoBoquilla ? numDe(base.rangoBoquilla) : "";
    const torre = g ? `Torre de temperatura: empezá cerca de ${g.ini} °C y cambiá de a 5 °C por tramo (rango ${rangoTxt(g.n, "°C")}).`
      : (mid ? `Torre de temperatura: empezá en el medio del rango (${esc(base.rangoBoquilla)}) y cambiá de a 5 °C.` : "");
    const res = P.resultado || {};
    abrirModal(`Perfil probado: ${f.brand} ${f.type} ${f.variant || ""} ${f.color}`, `
      <p class="text-[11px] text-zinc-400">Anotá lo que te funcionó. La próxima vez que uses este filamento (aunque sea otra bobina del mismo color) la app te lo muestra en el stock y en la calculadora.</p>
      ${pr && !pr.exacto ? `<p class="text-[11px] text-amber-300">Hay un perfil de la misma línea en otro color (${esc(pr.p.color || "")}): ${esc(pr.p.boquilla || "?")} °C / ${esc(pr.p.cama || "?")} °C. Sirve de punto de partida.</p>` : ""}
      ${torre ? `<p class="text-[11px] text-sky-300">${esc(torre)}</p>` : ""}
      <label class="block"><span class="text-[11px] text-zinc-400">Impresora</span>
        <select id="pfImp" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5 text-xs">${opcionesImpresora(P.impresora)}</select></label>
      <div class="grid grid-cols-2 gap-2">
        ${campo("pfBoq", "Boquilla (°C)", P.boquilla || numDe(base.boquilla), "215", "number")}
        ${campo("pfCama", "Cama (°C)", P.cama || numDe(base.cama), "60", "number")}
        ${campo("pfVent", "Ventilación (%)", P.ventilacion, "100", "number")}
        ${campo("pfRet", "Retracción (mm)", P.retraccion || numDe(base.retraccion), "0.8")}
        ${campo("pfFlujo", "Flujo", P.flujo || base.flujo, "0.98")}
        ${campo("pfVel", "Velocidad (mm/s)", P.velocidad || numDe(base.velocidad), "200")}
        ${campo("pfZ", "Offset Z (mm)", P.offsetZ, "-1.20")}
        ${campo("pfFecha", "Fecha de la prueba", P.fecha || hoyCal(), "", "date")}
      </div>
      <div><p class="text-[11px] text-zinc-400 mb-1">Resultado de la prueba (tildá lo que salió bien)</p>
        <div class="grid grid-cols-2 gap-1.5">${CHECK_PRUEBA.map(([k, t]) => `
          <label class="flex items-center gap-2 rounded-lg bg-zinc-900/60 border border-zinc-800 px-2 py-1.5">
            <input type="checkbox" class="pfRes w-4 h-4 accent-purple-500" data-k="${k}" ${res[k] ? "checked" : ""}>
            <span class="text-zinc-200 text-[11px]">${t}</span></label>`).join("")}</div></div>
      ${campo("pfNotas", "Notas", P.notas, "Ej: con 210 °C salían hilos")}`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaGuardarPerfil('${esc(f.id)}')" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar perfil</button>`);
  };

  window.anandaGuardarPerfil = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const v = k => String((el(k) || {}).value || "").trim();
    if (!v("pfBoq") && !v("pfCama")) return aviso("Poné al menos la temperatura de boquilla o de cama.", "⚠️");
    const resultado = {};
    document.querySelectorAll("#anandaModalT .pfRes").forEach(c => { resultado[c.dataset.k] = !!c.checked; });
    const P = {
      id: uid("PRF"), clave: clavePerfil(f),
      marca: f.brand || "", material: f.type || "", linea: f.variant || "", color: f.color || "",
      impresora: v("pfImp"), boquilla: v("pfBoq"), cama: v("pfCama"), ventilacion: v("pfVent"),
      retraccion: v("pfRet"), flujo: v("pfFlujo"), velocidad: v("pfVel"), offsetZ: v("pfZ"),
      fecha: v("pfFecha") || hoyCal(), resultado, notas: v("pfNotas")
    };
    /* el nuevo va primero; los anteriores quedan como historial */
    const L = lista("perfilesImp").slice();
    L.unshift(P);
    if (L.length > 300) L.length = 300;
    state.settings.perfilesImp = L;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso("Perfil guardado. Ya lo ves en el stock y en la calculadora.", "✅");
  };

  /* en la ventana de Parámetros: el perfil probado y el botón para guardarlo */
  const verParamsBase = window.anandaVerParametros;
  if (typeof verParamsBase === "function") {
    window.anandaVerParametros = function (id) {
      const r = verParamsBase.apply(this, arguments);
      try {
        const f = state.filaments.find(x => x.id === id);
        const card = document.querySelector("#anandaModalT .card-dark");
        if (!f || !card || !card.lastElementChild) return r;
        const pr = perfilDe(f);
        const h = humedadBobina(f);
        const P = pr && pr.p;
        card.lastElementChild.insertAdjacentHTML("beforebegin", `
          <div class="rounded-xl border ${pr && pr.exacto ? "border-emerald-700/60 bg-emerald-950/20" : "border-zinc-800 bg-zinc-900/50"} p-2.5 space-y-1">
            <p class="text-[11px] font-bold ${pr && pr.exacto ? "text-emerald-300" : "text-zinc-300"}">${pr && pr.exacto ? "✓ Perfil probado" : "Sin perfil probado para este color"}</p>
            ${P ? `<p class="text-[11px] text-zinc-400">${esc(P.boquilla || "?")} °C / cama ${esc(P.cama || "?")} °C${P.impresora ? " · " + esc(P.impresora) : ""} · ${esc(P.fecha || "")}${pr.exacto ? "" : " (otro color: " + esc(P.color || "") + ")"}</p>` : ""}
            ${P && P.notas ? `<p class="text-[10px] text-zinc-500">${esc(P.notas)}</p>` : ""}
            ${h ? `<p class="text-[11px] ${h.estado === "secar" ? "text-amber-300" : "text-zinc-400"}">💧 ${esc(textoHumedad(h))}</p>` : ""}
          </div>`);
        const pie = card.lastElementChild;
        pie.insertAdjacentHTML("afterbegin", `
          <button onclick="anandaPerfil('${esc(f.id)}')" class="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold">${pr && pr.exacto ? "Actualizar perfil" : "Guardar perfil probado"}</button>
          <button onclick="anandaHumedad('${esc(f.id)}')" class="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">💧 Humedad</button>`);
      } catch (e) { console.warn("perfil en parámetros:", e); }
      return r;
    };
  }

  /* ---------- filamento húmedo ---------- */

  /* días que aguanta abierto (o desde el último secado) antes de avisar */
  const DIAS_SECO = { PLA: 90, PETG: 30, TPU: 14, PA: 7, PC: 14, ABS: 60, ASA: 60, PVA: 7 };

  function humedadBobina(f) {
    if (!f) return null;
    const lim = DIAS_SECO[matGuia(f.type)];
    if (!lim) return null;
    const ref = f.secada || f.abierta;
    if (!ref) return { estado: "sin", lim };
    const d = diasDesde(ref);
    if (d == null) return { estado: "sin", lim };
    return { estado: d >= lim ? "secar" : (d >= lim * 0.75 ? "pronto" : "ok"), dias: d, lim,
             desde: f.secada ? "secada" : "abierta" };
  }

  function textoHumedad(h) {
    if (!h) return "";
    if (h.estado === "sin") return `Sin fecha de apertura (aguanta unos ${h.lim} días abierta).`;
    const que = h.desde === "secada" ? "secada" : "abierta";
    if (h.estado === "secar") return `${que === "secada" ? "Secada" : "Abierta"} hace ${h.dias} días: conviene secarla antes de imprimir.`;
    if (h.estado === "pronto") return `${que === "secada" ? "Secada" : "Abierta"} hace ${h.dias} días: en ${h.lim - h.dias} días toca secarla.`;
    return `${que === "secada" ? "Secada" : "Abierta"} hace ${h.dias} días: está bien.`;
  }

  window.anandaHumedad = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const h = humedadBobina(f);
    const p = paramsDeBase(f);
    abrirModal(`Humedad: ${f.brand} ${f.type} ${f.color}`, `
      <p class="text-[11px] text-zinc-400">El filamento húmedo hace hilos, burbujas y capas débiles. Anotá cuándo abriste la bobina y cuándo la secaste: la app te avisa cuando toca secarla.</p>
      ${h ? `<p class="text-[11px] ${h.estado === "secar" ? "text-amber-300" : "text-zinc-300"}">${esc(textoHumedad(h))}</p>`
          : `<p class="text-[11px] text-zinc-500">Este material casi no absorbe humedad: no hace falta seguirlo.</p>`}
      ${p.secado ? `<p class="text-[11px] text-sky-300">Secado recomendado por el fabricante: ${esc(p.secado)}</p>` : ""}
      <div class="grid grid-cols-2 gap-2">
        ${campo("huAbierta", "Abierta el", f.abierta || "", "", "date")}
        ${campo("huSecada", "Último secado", f.secada || "", "", "date")}
      </div>
      <div class="grid grid-cols-2 gap-2">
        <button type="button" onclick="document.getElementById('huAbierta').value='${hoyCal()}'" class="py-2 rounded-xl bg-zinc-800 text-zinc-200 text-[11px] font-bold">La abrí hoy</button>
        <button type="button" onclick="document.getElementById('huSecada').value='${hoyCal()}'" class="py-2 rounded-xl bg-zinc-800 text-zinc-200 text-[11px] font-bold">La sequé hoy</button>
      </div>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cancelar</button>
       <button onclick="anandaGuardarHumedad('${esc(f.id)}')" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar</button>`);
  };

  window.anandaGuardarHumedad = function (id) {
    const f = state.filaments.find(x => x.id === id);
    if (!f) return;
    const a = String((el("huAbierta") || {}).value || "").trim();
    const s = String((el("huSecada") || {}).value || "").trim();
    if (a) f.abierta = a; else delete f.abierta;
    if (s) f.secada = s; else delete f.secada;
    persistState();
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    aviso("Fechas de humedad guardadas.", "💧");
  };

  function bobinasParaSecar() {
    return state.filaments.filter(f => n(f.remainingGrams) > 0 && (humedadBobina(f) || {}).estado === "secar");
  }

  /* en cada tarjeta del stock: perfil probado y humedad */
  function calidadEnStock() {
    const grid = el("filamentsGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      const ref = card.querySelector("[data-id]");
      if (!ref) return;
      const f = state.filaments.find(x => x.id === ref.dataset.id);
      if (!f) return;
      const viejo = card.querySelector(".anandaCalidadBob");
      if (viejo) viejo.remove();
      const pr = perfilDe(f), h = humedadBobina(f);
      const chips = [];
      if (pr && pr.exacto) chips.push(`<span class="px-2 py-1 rounded-lg bg-emerald-950/60 border border-emerald-700/60 text-emerald-300 text-[11px] font-bold">✓ Perfil probado ${esc(pr.p.fecha || "")}</span>`);
      if (h && h.estado === "secar") chips.push(`<button data-id="${esc(f.id)}" onclick="anandaHumedad(this.dataset.id)" class="px-2 py-1 rounded-lg bg-amber-950/60 border border-amber-600/70 text-amber-200 text-[11px] font-bold">💧 Secar (${h.dias} días)</button>`);
      else if (h && h.estado === "pronto") chips.push(`<button data-id="${esc(f.id)}" onclick="anandaHumedad(this.dataset.id)" class="px-2 py-1 rounded-lg bg-zinc-900/80 border border-zinc-700/60 text-zinc-300 text-[11px]">💧 Secar en ${h.lim - h.dias} días</button>`);
      else if (h && h.estado === "sin" && n(f.remainingGrams) > 0) chips.push(`<button data-id="${esc(f.id)}" onclick="anandaHumedad(this.dataset.id)" class="px-2 py-1 rounded-lg bg-zinc-900/80 border border-zinc-700/60 text-zinc-500 text-[11px]">💧 ¿Cuándo la abriste?</button>`);
      if (!chips.length) return;
      card.insertAdjacentHTML("beforeend", `<div class="anandaCalidadBob flex flex-wrap gap-1.5 pt-2">${chips.join("")}</div>`);
    });
  }

  const stockCalidad = typeof renderStockTab === "function" ? renderStockTab : null;
  if (stockCalidad) {
    renderStockTab = function () {
      const r = stockCalidad.apply(this, arguments);
      try { calidadEnStock(); } catch (e) { console.warn("calidad stock:", e); }
      return r;
    };
  }

  /* ---------- en la calculadora: con qué temperatura imprimir cada filamento ---------- */

  function paramsEnCalc() {
    document.querySelectorAll("#anandaRecetaFilas .rc-fila").forEach(fila => {
      const sel = fila.querySelector(".rc-fil");
      let caja = fila.querySelector(".rc-param");
      const f = sel && state.filaments.find(x => x.id === sel.value);
      if (!f) { if (caja) caja.remove(); return; }
      const p = paramsBobina(f), h = humedadBobina(f);
      const partes = [];
      if (p.boquilla) partes.push(`🌡 ${esc(p.boquilla)}`);
      if (p.cama) partes.push(`cama ${esc(p.cama)}`);
      let etiqueta = p.probado ? `<span class="text-emerald-300 font-bold">✓ probado</span>`
        : (p.guia ? `<span class="text-zinc-500">guía general</span>` : `<span class="text-zinc-500">del fabricante</span>`);
      let txt = partes.length ? partes.join(" · ") + " · " + etiqueta : "";
      if (h && h.estado === "secar") txt += `${txt ? " · " : ""}<span class="text-amber-300 font-bold">💧 secar antes</span>`;
      if (!txt) { if (caja) caja.remove(); return; }
      if (!caja) {
        fila.insertAdjacentHTML("beforeend", `<p class="rc-param text-[10px] text-zinc-400"></p>`);
        caja = fila.querySelector(".rc-param");
      }
      if (caja.innerHTML !== txt) caja.innerHTML = txt;
    });
  }

  const recalcCalidad = window.recalculate;
  if (typeof recalcCalidad === "function") {
    window.recalculate = function () {
      const r = recalcCalidad.apply(this, arguments);
      try { paramsEnCalc(); } catch (e) { console.warn("calc params:", e); }
      return r;
    };
  }

  /* ---------- fallas: más motivos y cómo evitarlas ---------- */

  ["Hilos (stringing)", "Capas separadas", "Primera capa fea", "Huecos / poco material"].forEach(m => {
    if (MOTIVOS.indexOf(m) < 0) MOTIVOS.splice(Math.max(0, MOTIVOS.indexOf("Otro")), 0, m);
  });

  const COMO_EVITAR = {
    "No pegó a la cama": "Limpiá la cama, revisá nivelación y offset Z, y la temperatura de cama del material.",
    "Se despegó a mitad": "Más temperatura de cama, borde (brim) y sin corrientes de aire.",
    "Warping": "Cámara cerrada o cerrada con tapa, brim, cama más caliente y sin corrientes de aire.",
    "Se tapó el pico": "Filamento seco, temperatura dentro del rango y limpiá la boquilla. Revisá la retracción.",
    "Se cortó el filamento": "Filamento seco (quebradizo = húmedo) y bobina que gire libre.",
    "Se quedó sin filamento": "Antes de imprimir, compará los gramos de la pieza con lo que queda en la bobina.",
    "Hilos (stringing)": "Secá el filamento, bajá 5 °C la boquilla y ajustá la retracción de a poco (torres de retracción).",
    "Capas separadas": "Subí 5 °C la boquilla, menos ventilación y revisá que el filamento esté seco.",
    "Primera capa fea": "Nivelá la cama y ajustá el offset Z con una prueba de primera capa.",
    "Huecos / poco material": "Calibrá la extrusión y el flujo (cubo de pared simple). Revisá que la boquilla no esté tapada.",
    "Soportes mal puestos": "Revisá la orientación de la pieza y los soportes en el laminador antes de mandar.",
    "Error de modelo": "Revisá el modelo en el laminador (vista previa de capas) antes de imprimir."
  };

  function tipFalla() {
    const s = el("faMotivo"), t = el("faTip");
    if (!s || !t) return;
    const c = COMO_EVITAR[s.value];
    t.textContent = c ? "Cómo evitarlo: " + c : "";
    t.classList.toggle("hidden", !c);
  }

  const fallaCalidad = window.anandaFalla;
  if (typeof fallaCalidad === "function") {
    window.anandaFalla = function () {
      const r = fallaCalidad.apply(this, arguments);
      try {
        const s = el("faMotivo");
        if (s && !el("faTip")) {
          s.insertAdjacentHTML("afterend", `<p id="faTip" class="text-[11px] text-sky-300 mt-1 hidden"></p>`);
          s.addEventListener("change", tipFalla);
          tipFalla();
        }
      } catch (e) {}
      return r;
    };
  }

  const verFallasCalidad = window.anandaVerFallas;
  if (typeof verFallasCalidad === "function") {
    window.anandaVerFallas = function () {
      const r = verFallasCalidad.apply(this, arguments);
      try {
        const R = resumenFallas();
        const top = R.motivos[0];
        const card = document.querySelector("#anandaModalT .card-dark");
        if (top && COMO_EVITAR[top[0]] && card && card.lastElementChild) {
          card.lastElementChild.insertAdjacentHTML("beforebegin", `
            <div class="rounded-xl border border-sky-800/60 bg-sky-950/20 p-2.5">
              <p class="text-[11px] font-bold text-sky-300">Tu falla más común: ${esc(top[0])}</p>
              <p class="text-[11px] text-zinc-300">${esc(COMO_EVITAR[top[0]])}</p>
            </div>`);
        }
      } catch (e) {}
      return r;
    };
  }

  /* ---------- impresoras y checklist de calibración ---------- */

  const PASOS_CALIB = [
    "Cama limpia y firme, boquilla sin residuos, correas tensas",
    "Nivelar la cama (en caliente) o correr la malla automática",
    "Ajustar el offset Z con una prueba de primera capa",
    "Revisar el filamento: material, diámetro, seco y que avance libre",
    "Temperaturas de boquilla y cama dentro del rango",
    "Prueba de primera capa: líneas unidas, esquinas sin levantar",
    "Calibrar la extrusión (medir lo que entra realmente)",
    "Ajustar el flujo (cubo de pared simple)",
    "Calibrar la retracción (torres de retracción)",
    "Revisar velocidad y ventilación (puentes y esquinas)",
    "Imprimir una pieza de prueba corta",
    "Guardar el perfil (temperaturas, flujo, retracción, offset Z)"
  ];
  const DIAS_CALIB = 30;

  function impresoras() { return lista("impresoras"); }

  function calibVencidas() {
    return impresoras().filter(i => !i.calibrada || (diasDesde(i.calibrada) || 0) >= DIAS_CALIB);
  }

  window.anandaNuevaImpresora = function () {
    const nom = String((el("caNuevaImp") || {}).value || "").trim();
    if (!nom) return aviso("Escribí el nombre de la impresora.", "⚠️");
    const L = impresoras().slice();
    if (L.some(i => limpio(i.nombre) === limpio(nom))) return aviso("Esa impresora ya está.", "ℹ️");
    L.push({ id: uid("IMP"), nombre: nom, calibrada: "", historial: [] });
    state.settings.impresoras = L;
    persistState();
    window.anandaCalidad();
  };

  window.anandaQuitarImpresora = function (id) {
    const i = impresoras().find(x => x.id === id);
    if (!i || !confirm(`¿Quitar la impresora "${i.nombre}" de la lista? (los perfiles y holguras que la nombran se quedan)`)) return;
    state.settings.impresoras = impresoras().filter(x => x.id !== id);
    persistState();
    window.anandaCalidad();
  };

  window.anandaCalibrar = function (id) {
    const i = impresoras().find(x => x.id === id);
    if (!i) return;
    abrirModal(`Calibrar: ${i.nombre}`, `
      <p class="text-[11px] text-zinc-400">Los 12 pasos de la lista de calibración. Cambiá un solo ajuste por prueba. ${i.calibrada ? "Última vez: " + esc(i.calibrada) + "." : "Nunca se anotó una calibración."}</p>
      <div class="space-y-1.5">${PASOS_CALIB.map((t, k) => `
        <label class="flex items-start gap-2 rounded-lg bg-zinc-900/60 border border-zinc-800 px-2 py-1.5">
          <input type="checkbox" class="caPaso w-4 h-4 mt-0.5 accent-purple-500">
          <span class="text-zinc-200 text-[11px]"><strong>${k + 1}.</strong> ${esc(t)}</span></label>`).join("")}</div>
      ${campo("caNota", "Nota (opcional)", "", "Ej: cambié la boquilla, offset Z -1.20")}`,
      `<button onclick="anandaCalidad()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Volver</button>
       <button onclick="anandaGuardarCalib('${esc(i.id)}')" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar calibración</button>`);
  };

  window.anandaGuardarCalib = function (id) {
    const L = impresoras().slice();
    const i = L.find(x => x.id === id);
    if (!i) return;
    const hechos = document.querySelectorAll("#anandaModalT .caPaso:checked").length;
    if (!hechos) return aviso("Tildá los pasos que hiciste.", "⚠️");
    i.calibrada = hoyCal();
    i.historial = Array.isArray(i.historial) ? i.historial : [];
    i.historial.unshift({ fecha: i.calibrada, hechos, total: PASOS_CALIB.length,
                          nota: String((el("caNota") || {}).value || "").trim() });
    if (i.historial.length > 50) i.historial.length = 50;
    state.settings.impresoras = L;
    persistState();
    aviso(`Calibración anotada (${hechos} de ${PASOS_CALIB.length} pasos).`, "🛠️");
    window.anandaCalidad();
  };

  /* ---------- holguras para piezas con encaje ---------- */

  function holguras() { return lista("holguras"); }

  /* promedio por impresora + material: cuánto sale chico el agujero y la holgura */
  function resumenHolguras() {
    const g = {};
    holguras().forEach(h => {
      const k = (h.impresora || "sin impresora") + " · " + (h.material || "?");
      const o = g[k] || (g[k] = { k, n: 0, achica: 0, holg: 0, conNom: 0 });
      o.n++;
      o.holg += n(h.orificio) - n(h.pasador);
      if (n(h.nominal) > 0) { o.achica += n(h.nominal) - n(h.orificio); o.conNom++; }
    });
    return Object.keys(g).map(k => {
      const o = g[k];
      return { k, n: o.n, holgura: Math.round(o.holg / o.n * 100) / 100,
               achica: o.conNom ? Math.round(o.achica / o.conNom * 100) / 100 : null };
    });
  }

  window.anandaHolgura = function () {
    const mats = [...new Set(state.filaments.map(f => f.type).filter(Boolean))];
    abrirModal("Anotar prueba de holgura", `
      <p class="text-[11px] text-zinc-400">Imprimí una muestra con orificios y pasadores, dejala enfriar y medí con el calibre. Holgura = orificio real − pasador real.</p>
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="text-[11px] text-zinc-400">Impresora</span>
          <select id="hoImp" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5 text-xs">${opcionesImpresora("")}</select></label>
        <label class="block"><span class="text-[11px] text-zinc-400">Material</span>
          <input id="hoMat" list="hoMats" placeholder="PLA" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5 text-xs" />
          <datalist id="hoMats">${mats.map(m => `<option value="${esc(m)}">`).join("")}</datalist></label>
        ${campo("hoNom", "Orificio en el diseño (mm)", "", "10", "number")}
        ${campo("hoOri", "Orificio real (mm)", "", "9.8", "number")}
        ${campo("hoPas", "Pasador real (mm)", "", "9.6", "number")}
        <label class="block"><span class="text-[11px] text-zinc-400">Cómo encajó</span>
          <select id="hoEnc" class="input-dark w-full px-2.5 py-2 rounded-xl mt-0.5 text-xs">
            <option>Justo</option><option>Apretado</option><option>Suelto</option><option>No entra</option></select></label>
      </div>
      ${campo("hoNota", "Nota (opcional)", "", "Ej: orientación vertical")}`,
      `<button onclick="anandaCalidad()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Volver</button>
       <button onclick="anandaGuardarHolgura()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white text-xs font-bold">Guardar</button>`);
  };

  window.anandaGuardarHolgura = function () {
    const v = k => String((el(k) || {}).value || "").trim();
    const ori = n(v("hoOri")), pas = n(v("hoPas"));
    if (!(ori > 0) || !(pas > 0)) return aviso("Poné el orificio real y el pasador real.", "⚠️");
    const L = holguras().slice();
    L.unshift({ id: uid("HOL"), fecha: hoyCal(), impresora: v("hoImp"), material: v("hoMat"),
                nominal: n(v("hoNom")) || "", orificio: ori, pasador: pas, encaje: v("hoEnc"), nota: v("hoNota") });
    if (L.length > 300) L.length = 300;
    state.settings.holguras = L;
    persistState();
    aviso(`Holgura anotada: ${Math.round((ori - pas) * 100) / 100} mm.`, "📏");
    window.anandaCalidad();
  };

  window.anandaBorrarHolgura = function (id) {
    if (!confirm("¿Borrar esta medición?")) return;
    state.settings.holguras = holguras().filter(h => h.id !== id);
    persistState();
    window.anandaCalidad();
  };

  window.anandaBorrarPerfil = function (id) {
    if (!confirm("¿Borrar este perfil probado?")) return;
    state.settings.perfilesImp = lista("perfilesImp").filter(p => p.id !== id);
    persistState();
    window.anandaCalidad();
  };

  /* ---------- la ventana que junta todo ---------- */

  window.anandaCalidad = function () {
    const secar = bobinasParaSecar();
    const imps = impresoras();
    const perf = lista("perfilesImp");
    const hol = holguras();
    const R = resumenHolguras();
    const sec = (t, cuerpo) => `<div class="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-2"><p class="text-xs font-bold text-white">${t}</p>${cuerpo}</div>`;
    const filaImp = i => {
      const d = i.calibrada ? diasDesde(i.calibrada) : null;
      const vence = d == null || d >= DIAS_CALIB;
      return `<div class="flex items-center gap-2">
        <div class="flex-1 min-w-0"><p class="text-zinc-100 font-bold truncate">${esc(i.nombre)}</p>
          <p class="text-[10px] ${vence ? "text-amber-300" : "text-zinc-500"}">${i.calibrada ? `Calibrada hace ${d} día(s)` : "Nunca calibrada"}${vence ? " · toca calibrar" : ""}</p></div>
        <button onclick="anandaCalibrar('${esc(i.id)}')" class="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Calibrar</button>
        <button onclick="anandaQuitarImpresora('${esc(i.id)}')" class="text-zinc-500 hover:text-red-300 text-[11px] px-1" title="Quitar">✕</button></div>`;
    };
    abrirModal("Calidad de impresión", `
      ${sec("💧 Bobinas para secar", secar.length
        ? secar.map(f => { const h = humedadBobina(f); return `<div class="flex items-center gap-2"><p class="flex-1 text-[11px] text-zinc-200">${esc(f.brand)} ${esc(f.type)} ${esc(f.color)} <span class="text-amber-300">(${h.dias} días)</span></p>
            <button onclick="anandaHumedad('${esc(f.id)}')" class="px-2 py-1 rounded-lg bg-zinc-800 text-zinc-100 text-[11px]">Anotar</button></div>`; }).join("")
        : `<p class="text-[11px] text-zinc-500">Ninguna. Anotá cuándo abrís cada bobina (botón 💧 en el stock) y te aviso cuando toque secarla.</p>`)}
      ${sec("🛠️ Impresoras y calibración", `
        ${imps.length ? imps.map(filaImp).join("") : `<p class="text-[11px] text-zinc-500">Cargá tus impresoras para llevar la calibración y usarlas en perfiles y holguras.</p>`}
        <div class="flex gap-2 pt-1"><input id="caNuevaImp" placeholder="Ej: K1 Max" class="input-dark flex-1 px-2.5 py-2 rounded-xl text-xs" />
          <button onclick="anandaNuevaImpresora()" class="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Agregar</button></div>`)}
      ${sec(`✓ Perfiles probados (${perf.length})`, perf.length
        ? `<div class="space-y-1 max-h-48 overflow-y-auto pr-1">${perf.slice(0, 40).map(p => `<div class="flex items-center gap-2">
            <p class="flex-1 min-w-0 text-[11px] text-zinc-200 truncate">${esc(p.marca)} ${esc(p.material)} ${esc(p.linea)} ${esc(p.color)} — <strong>${esc(p.boquilla || "?")}°/${esc(p.cama || "?")}°</strong> <span class="text-zinc-500">${esc(p.impresora || "")} ${esc(p.fecha || "")}</span></p>
            <button onclick="anandaBorrarPerfil('${esc(p.id)}')" class="text-zinc-500 hover:text-red-300 text-[11px] px-1">✕</button></div>`).join("")}</div>`
        : `<p class="text-[11px] text-zinc-500">Todavía ninguno. En el stock, tocá "Parámetros" en una bobina y después "Guardar perfil probado".</p>`)}
      ${sec("📏 Holguras para piezas con encaje", `
        ${R.length ? R.map(r => `<p class="text-[11px] text-zinc-200"><strong>${esc(r.k)}</strong>: holgura ${r.holgura} mm${r.achica != null && r.achica > 0 ? ` · los agujeros salen ${r.achica} mm más chicos: agrandalos eso en el diseño` : ""} <span class="text-zinc-500">(${r.n} prueba/s)</span></p>`).join("")
          : `<p class="text-[11px] text-zinc-500">Sin mediciones. Sirve para vidrios de yerbera, vela LED, argollas y todo lo que encastra.</p>`}
        ${hol.length ? `<details><summary class="text-[11px] text-zinc-400 cursor-pointer">Ver mediciones</summary><div class="space-y-1 pt-1">${hol.slice(0, 30).map(h => `<div class="flex items-center gap-2"><p class="flex-1 text-[11px] text-zinc-300">${esc(h.fecha)} · ${esc(h.impresora || "-")} · ${esc(h.material || "-")} · ${h.nominal ? esc(h.nominal) + " → " : ""}${esc(h.orificio)} / ${esc(h.pasador)} mm · ${esc(h.encaje || "")}</p><button onclick="anandaBorrarHolgura('${esc(h.id)}')" class="text-zinc-500 hover:text-red-300 text-[11px] px-1">✕</button></div>`).join("")}</div></details>` : ""}
        <button onclick="anandaHolgura()" class="w-full py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-bold">Anotar una prueba de holgura</button>`)}
      <details class="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3"><summary class="text-xs font-bold text-white cursor-pointer">🌡 Guía rápida de temperaturas</summary>
        <div class="pt-2 space-y-1">${Object.keys(TEMP_GUIA).map(k => { const g = TEMP_GUIA[k]; return `<p class="text-[11px] text-zinc-300"><strong>${k === "PA" ? "Nylon" : k}</strong>: boquilla ${rangoTxt(g.n, "°C")}, cama ${rangoTxt(g.c, "°C")}, empezar en ${g.ini} °C. <span class="text-zinc-500">${esc(g.tip)}</span></p>`; }).join("")}
        <p class="text-[10px] text-zinc-500 pt-1">Valores generales de partida. Cambiá un solo ajuste por prueba (de a 5 °C). Orden: temperatura → retracción → flujo → velocidad. El perfil de la marca y tu perfil probado mandan.</p></div></details>`,
      `<button onclick="anandaVerFallas()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-bold">Impresiones falladas</button>
       <button onclick="anandaCerrarModalT()" class="flex-1 px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Cerrar</button>`);
  };

  /* ---------- en Inicio: avisos y el botón ---------- */

  function calidadEnInicio() {
    const caja = el("panel-inicio");
    if (!caja) return;
    const cards = caja.querySelectorAll(":scope > .card-dark");
    const resolver = [...cards].find(c => /Para resolver/.test((c.querySelector("h3") || {}).textContent || ""));
    if (resolver && !resolver.querySelector(".anandaAvisoCalidad")) {
      const A = [];
      const secar = bobinasParaSecar();
      if (secar.length) A.push(alerta("medio", "💧", `${secar.length} bobina(s) para secar`,
        secar.slice(0, 3).map(f => `${esc(f.type)} ${esc(f.color)}`).join(" · "), "anandaCalidad()", "Ver"));
      const venc = calibVencidas();
      if (venc.length) A.push(alerta("bajo", "🛠️", `${venc.length} impresora(s) para calibrar`,
        venc.slice(0, 3).map(i => esc(i.nombre)).join(" · "), "anandaCalidad()", "Ver"));
      if (A.length) {
        const nada = [...resolver.querySelectorAll("p")].find(p => /No hay nada pendiente/.test(p.textContent));
        if (nada) nada.remove();
        resolver.insertAdjacentHTML("beforeend", `<div class="anandaAvisoCalidad space-y-2">${A.join("")}</div>`);
      }
    }
    if (!el("anandaBtnCalidad")) {
      const atajos = [...cards].find(c => /Atajos/.test((c.querySelector("h3") || {}).textContent || ""));
      const grid = atajos && atajos.querySelector(".grid");
      if (grid) grid.insertAdjacentHTML("beforeend", `
        <button id="anandaBtnCalidad" onclick="anandaCalidad()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold">Calidad de impresión</button>`);
    }
  }

  const inicioCalidad = pintarInicio;
  pintarInicio = function () {
    const r = inicioCalidad.apply(this, arguments);
    try { calidadEnInicio(); } catch (e) { console.warn("calidad inicio:", e); }
    return r;
  };

  const tabCalidad = typeof setAdminTab === "function" ? setAdminTab : null;
  if (tabCalidad) {
    setAdminTab = function (id) {
      const r = tabCalidad.apply(this, arguments);
      try {
        if (id === "inicio") calidadEnInicio();
        if (id === "stock") calidadEnStock();
      } catch (e) {}
      return r;
    };
  }

  /* ======================= práctica del día: letra grande y scroll =======================
     Los clientes decían que la letra de la práctica era chica: en la imagen
     cuadrada el texto se achica para entrar. La imagen queda (es la que se
     comparte), pero tocándola o con el botón "Leer la práctica con letra
     grande" se abre a pantalla completa, con scroll y A− / A+ (el tamaño
     elegido queda en el teléfono). La caja ya no se corta con "Leer completa". */

  delete CAJAS_CLIENTE.practica;           // ya no se corta con "Leer la práctica completa"

  const LETRA_PRAC_KEY = "ananda_letra_practica";
  function letraLector() {
    const v = n(localStorage.getItem(LETRA_PRAC_KEY));
    return v >= 16 && v <= 34 ? v : 21;
  }

  function estiloLector() {
    if (el("anandaEstiloLector")) return;
    const s = document.createElement("style");
    s.id = "anandaEstiloLector";
    s.textContent = `
      #anandaPractica.ananda-plegada { max-height: none !important; overflow: visible !important; }
      #anandaPractica.ananda-plegada::after { display: none !important; }
      #anandaPractica #anandaPracCuerpo { font-size: 1.15rem !important; line-height: 1.6 !important; color: rgb(228,228,231) !important;
        max-height: 62vh; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain;
        padding: .2rem .6rem .6rem 0; margin-right: -.3rem; }
      #anandaPractica #anandaPracCuerpo p { line-height: 1.6 !important; margin: 0 0 .15rem 0; }
      #anandaPractica #anandaPracCuerpo::-webkit-scrollbar { width: 6px; }
      #anandaPractica #anandaPracCuerpo::-webkit-scrollbar-thumb { background: rgba(52,211,153,.45); border-radius: 6px; }
      #anandaPractica ol { font-size: 1.1rem !important; line-height: 1.6 !important; }
      .ananda-prac-boton { display: block; width: 100%; margin-top: .6rem; padding: .6rem .8rem; border-radius: .8rem;
        font-size: .95rem; font-weight: 700; color: rgb(209,250,229); background: rgba(6,78,59,.55);
        border: 1px solid rgba(16,185,129,.5); }
      .ananda-lector { position: fixed; inset: 0; z-index: 9999; background: #09090b; display: flex; flex-direction: column; }
      .ananda-lector-barra { display: flex; align-items: center; gap: .5rem; padding: .7rem .9rem;
        border-bottom: 1px solid #27272a; background: #0f0f12; }
      .ananda-lector-barra button { min-width: 2.8rem; height: 2.8rem; border-radius: .8rem; font-weight: 800; font-size: 1.05rem;
        color: #fafafa; background: #27272a; border: 1px solid #3f3f46; }
      .ananda-lector-barra .ananda-lector-cerrar { margin-left: auto; padding: 0 1rem; background: #065f46; border-color: #10b981; }
      .ananda-lector-texto { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain;
        padding: 1.2rem 1.2rem 3rem; color: #e4e4e7; line-height: 1.65; }
      .ananda-lector-texto h2 { font-size: 1.35em; font-weight: 800; color: #fafafa; line-height: 1.3; margin: 0 0 .3rem; }
      .ananda-lector-texto .ananda-lector-dato { font-size: .8em; color: #9FE1CB; margin-bottom: 1rem; }
      .ananda-lector-texto p { margin: 0 0 .2rem; }
      .ananda-lector-texto strong { color: #9FE1CB; }
    `;
    document.head.appendChild(s);
  }

  function letraGrande() {
    estiloLector();
    const caja = el("anandaPractica");
    if (!caja) return;
    caja.classList.remove("ananda-plegada");
    caja.style.maxHeight = "";
    const sig = caja.nextElementSibling;
    if (sig && sig.classList && sig.classList.contains("ananda-desplegar")) sig.remove();
    const boton = `<button type="button" class="ananda-prac-boton" onclick="anandaLeerPractica()">📖 Leer la práctica con letra grande</button>`;
    /* la práctica se muestra como imagen (la que se comparte): tocarla abre el lector */
    const lado = caja.querySelector(".anandaLado");
    if (lado) {
      const mini = lado.querySelector(".anandaMiniCaja");
      if (mini && !mini.dataset.lector) {
        mini.dataset.lector = "1";
        mini.style.cursor = "zoom-in";
        mini.addEventListener("click", () => anandaLeerPractica());
      }
      if (!caja.querySelector(".ananda-prac-boton")) {
        if (mini) mini.insertAdjacentHTML("afterend", boton); else lado.insertAdjacentHTML("beforeend", boton);
      }
      return;
    }
    /* si la imagen no se pudo armar, queda el texto: grande y con scroll */
    const cuerpo = caja.querySelector("#anandaPracCuerpo");
    if (!cuerpo) return;
    cuerpo.classList.add("ananda-prac-grande");
    if (!caja.querySelector(".ananda-prac-boton")) cuerpo.insertAdjacentHTML("afterend", boton);
  }

  function pintarLector() {
    const t = el("anandaLectorTexto");
    if (t) t.style.fontSize = letraLector() + "px";
  }

  window.anandaLeerPractica = function () {
    estiloLector();
    const p = practicaDelDia();
    if (!p) return;
    const viejo = el("anandaLector");
    if (viejo) viejo.remove();
    const dato = [p.tipo, p.min ? minutosTexto(p.min) : ""].filter(Boolean).join(" · ");
    const texto = tieneCuerpo(p) ? cuerpoHTML(cuerpoConGracias(p))
      : (p.pasos || []).map((x, i) => "<p>" + (i + 1) + ". " + esc(x) + "</p>").join("");
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaLector" class="ananda-lector" role="dialog" aria-label="Práctica del día">
        <div class="ananda-lector-barra">
          <button type="button" onclick="anandaLetraPractica(-2)" aria-label="Letra más chica">A−</button>
          <button type="button" onclick="anandaLetraPractica(2)" aria-label="Letra más grande">A+</button>
          <button type="button" class="ananda-lector-cerrar" onclick="anandaCerrarLector()">Cerrar ✕</button>
        </div>
        <div id="anandaLectorTexto" class="ananda-lector-texto">
          <h2>${esc(p.titulo || "Práctica del día")}</h2>
          ${dato ? `<div class="ananda-lector-dato">${esc(dato)}</div>` : ""}
          ${texto}
        </div>
      </div>`);
    pintarLector();
    document.documentElement.style.overflow = "hidden";
  };

  window.anandaLetraPractica = function (d) {
    const v = Math.max(16, Math.min(34, letraLector() + d));
    try { localStorage.setItem(LETRA_PRAC_KEY, String(v)); } catch (e) {}
    pintarLector();
  };

  window.anandaCerrarLector = function () {
    const l = el("anandaLector");
    if (l) l.remove();
    document.documentElement.style.overflow = "";
  };

  document.addEventListener("keydown", e => { if (e.key === "Escape" && el("anandaLector")) anandaCerrarLector(); });

  const practicaLetra = cajaPractica;
  cajaPractica = function () {
    const r = practicaLetra.apply(this, arguments);
    try { letraGrande(); } catch (e) { console.warn("letra práctica:", e); }
    return r;
  };


  /* ======================= reporte de me gusta (solo taller) =======================
     Quién dio me gusta a cada artículo, frase, práctica, práctica ilustrada (kriya) y clase.
     Los nombres vienen del Apps Script (obtenerReporteLikes) y piden la sesión del taller:
     ningún cliente puede ver lo que marcó otro. Los me gusta de antes del 13/12/2026 solo
     tienen el total (en ese momento no se guardaba quién). */

  function nombresDeClaves() {
    const N = {};
    const pon = (k, tipo, txt) => { if (k && !N[k]) N[k] = { tipo, txt: String(txt || "").trim() || "(sin título)" }; };
    try { (state.articles || []).forEach(a => pon(claveLimpia("art", a.id), "Mercadería", a.name)); } catch (e) {}
    try { FRASES.forEach(f => pon(claveLimpia("frase", hashTexto(f[0])), "Frase", f[0])); } catch (e) {}
    try { [...practicas(), ...practicasBase()].forEach(p => p && pon(claveLimpia("practica", hashTexto(p.titulo)), "Práctica", p.titulo)); } catch (e) {}
    try { kriyas().forEach(k => pon(claveLimpia("kriya", k.id), "Ilustración", k.titulo || k.nombre)); } catch (e) {}
    try { clases().forEach(c => pon(claveLimpia("clase", c.id), "Clase", c.titulo || c.nombre)); } catch (e) {}
    try { if (!jyLista) jyCargar(); } catch (e) {}
    try { if (!respLista) respCargar(); (respLista || []).forEach(x => pon(claveLimpia("respiracion", jyClave(x[0])), "Respiración", x[1])); } catch (e) {}
    try { (jyLista || []).forEach(x => pon(claveLimpia("jyotish", jyClave(x[0])), "Jyotish", x[1])); } catch (e) {}
    return N;
  }
  const TIPO_DE = { art: "Mercadería", frase: "Frase", practica: "Práctica", kriya: "Ilustración", clase: "Clase", jyotish: "Jyotish", respiracion: "Respiración" };

  function armarReporteLikes(likes, quien) {
    const N = nombresDeClaves();
    /* el último nombre que dejó cada teléfono, para ponérselo a todos sus me gusta */
    const nomDe = {};
    Object.keys(quien || {}).forEach(k => Object.keys(quien[k] || {}).forEach(id => {
      const q = quien[k][id] || {};
      if (q.n && (!nomDe[id] || String(q.t) > nomDe[id].t)) nomDe[id] = { n: q.n, t: String(q.t || "") };
    }));
    const etiqueta = id => nomDe[id] ? nomDe[id].n : "Sin nombre (" + String(id).slice(-4) + ")";
    const claves = [...new Set([...Object.keys(likes || {}), ...Object.keys(quien || {})])];
    const filas = claves.map(k => {
      const tipoK = k.split(":")[0];
      const info = N[k] || { tipo: TIPO_DE[tipoK] || tipoK, txt: "(ya no está en la lista)" };
      const ids = Object.keys((quien || {})[k] || {});
      const gente = ids.map(id => ({ id, nombre: etiqueta(id), t: String(((quien[k] || {})[id] || {}).t || "") }))
        .sort((a, b) => b.t.localeCompare(a.t));
      return { k, tipo: info.tipo, txt: info.txt, total: Math.max(n((likes || {})[k]), gente.length), gente };
    }).filter(f => f.total > 0).sort((a, b) => b.total - a.total);
    const personas = {};
    filas.forEach(f => f.gente.forEach(g => {
      const p = personas[g.id] || (personas[g.id] = { nombre: g.nombre, cosas: [], ult: "" });
      p.cosas.push(f.tipo + ": " + f.txt);
      if (g.t > p.ult) p.ult = g.t;
    }));
    return { filas, personas: Object.values(personas).sort((a, b) => b.cosas.length - a.cosas.length || b.ult.localeCompare(a.ult)) };
  }

  let filtroLikes = "Todos";
  let ultimoReporteLikes = null;

  function pintarReporteLikes() {
    const R = ultimoReporteLikes;
    if (!R) return;
    const tipos = ["Todos", "Mercadería", "Frase", "Práctica", "Ilustración", "Clase", "Jyotish", "Respiración"];
    const filas = R.filas.filter(f => filtroLikes === "Todos" || f.tipo === filtroLikes);
    const fecha = t => t ? String(t).slice(0, 10).split("-").reverse().join("/") : "";
    const chips = tipos.map(t => `<button type="button" onclick="anandaLikesFiltro('${t}')" class="px-2.5 py-1 rounded-full text-[11px] font-bold border ${t === filtroLikes ? "bg-pink-600/40 border-pink-500 text-pink-100" : "bg-zinc-900 border-zinc-700 text-zinc-300"}">${t}</button>`).join("");
    const lista = filas.length ? filas.map(f => `
      <details class="rounded-xl border border-zinc-800 bg-zinc-900/40 p-2.5">
        <summary class="cursor-pointer flex items-center gap-2">
          <span class="text-pink-300 font-bold text-sm shrink-0">♥ ${f.total}</span>
          <span class="flex-1 min-w-0 text-[11px] text-zinc-200 truncate"><span class="text-zinc-500">${esc(f.tipo)} ·</span> ${esc(f.txt)}</span>
        </summary>
        <div class="pt-2 space-y-1">${f.gente.length
          ? f.gente.map(g => `<p class="text-[11px] text-zinc-300">• ${esc(g.nombre)} <span class="text-zinc-500">${fecha(g.t)}</span></p>`).join("")
          : ""}${f.total > f.gente.length ? `<p class="text-[10px] text-zinc-500">${f.total - f.gente.length} me gusta de antes, sin saber de quién.</p>` : ""}</div>
      </details>`).join("") : `<p class="text-[11px] text-zinc-500">Todavía no hay me gusta acá.</p>`;
    const gente = R.personas.length ? R.personas.slice(0, 60).map(p => `
      <details class="rounded-xl border border-zinc-800 bg-zinc-900/40 p-2.5">
        <summary class="cursor-pointer text-[11px] text-zinc-200"><strong>${esc(p.nombre)}</strong> <span class="text-zinc-500">· ${p.cosas.length} me gusta · último ${fecha(p.ult)}</span></summary>
        <div class="pt-1.5 space-y-0.5">${p.cosas.map(c => `<p class="text-[11px] text-zinc-400">♥ ${esc(c)}</p>`).join("")}</div>
      </details>`).join("") : `<p class="text-[11px] text-zinc-500">Nadie todavía. Desde hoy se guarda quién da cada me gusta.</p>`;
    const caja = el("anandaLikesCuerpo");
    if (caja) caja.innerHTML = `
      <div class="flex flex-wrap gap-1.5">${chips}</div>
      <div class="rounded-xl border border-zinc-800 bg-zinc-900/30 p-3 space-y-2"><p class="text-xs font-bold text-white">Lo que más gusta</p>
        <div class="space-y-1.5 max-h-80 overflow-y-auto pr-1">${lista}</div></div>
      <div class="rounded-xl border border-zinc-800 bg-zinc-900/30 p-3 space-y-2"><p class="text-xs font-bold text-white">Quiénes dieron me gusta (${R.personas.length})</p>
        <div class="space-y-1.5 max-h-80 overflow-y-auto pr-1">${gente}</div></div>
      <p class="text-[10px] text-zinc-500">"Sin nombre" es alguien que no quiso dejar su nombre: los 4 caracteres identifican su teléfono. Esto lo ves solo vos en el taller.</p>`;
  }

  window.anandaLikesFiltro = function (t) { filtroLikes = t; pintarReporteLikes(); };

  window.anandaReporteLikes = async function () {
    abrirModal("Reporte de me gusta", `<div id="anandaLikesCuerpo" class="space-y-3"><p class="text-[11px] text-zinc-400">Cargando…</p></div>`,
      `<button onclick="anandaCerrarModalT()" class="flex-1 px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Cerrar</button>`);
    let r = null;
    try {
      if (typeof adminToken !== "undefined" && adminToken) r = await gas("obtenerReporteLikes", adminToken);
    } catch (e) { r = { ok: false, error: errMsg(e) }; }
    if (!r || !r.ok) {
      /* sin sesión o Apps Script viejo: al menos los totales públicos */
      let tot = {};
      try { const t = await gas("obtenerLikes"); if (t && t.ok) tot = t.likes || {}; } catch (e) {}
      ultimoReporteLikes = armarReporteLikes(tot, {});
      pintarReporteLikes();
      const caja = el("anandaLikesCuerpo");
      if (caja) caja.insertAdjacentHTML("afterbegin", `<p class="text-[11px] text-amber-300">No pude traer los nombres${r && r.error ? " (" + esc(r.error) + ")" : ""}. Muestro solo los totales.</p>`);
      return;
    }
    ultimoReporteLikes = armarReporteLikes(r.likes || {}, r.quien || {});
    pintarReporteLikes();
  };

  function likesEnInicio() {
    if (el("anandaBtnLikes")) return;
    const caja = el("panel-inicio");
    if (!caja) return;
    const atajos = [...caja.querySelectorAll(":scope > .card-dark")].find(c => /Atajos/.test((c.querySelector("h3") || {}).textContent || ""));
    const grid = atajos && atajos.querySelector(".grid");
    if (grid) grid.insertAdjacentHTML("beforeend", `
      <button id="anandaBtnLikes" onclick="anandaReporteLikes()" class="py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-pink-200 text-xs font-bold">♥ Me gusta</button>`);
  }

  const inicioLikes = pintarInicio;
  pintarInicio = function () {
    const r = inicioLikes.apply(this, arguments);
    try { likesEnInicio(); } catch (e) {}
    return r;
  };
  const tabLikes = typeof setAdminTab === "function" ? setAdminTab : null;
  if (tabLikes) {
    setAdminTab = function (id) {
      const r = tabLikes.apply(this, arguments);
      try { if (id === "inicio") likesEnInicio(); } catch (e) {}
      return r;
    };
  }


  /* ======================= foto completa en el catálogo =======================
     En la tienda las fotos se ven recortadas (para que las tarjetas queden
     parejas). Al tocar la foto, o el cartel "Ver tamaño completo", se abre
     entera a pantalla completa. Se cierra con la X, tocando afuera,
     con la tecla Esc o con el botón "atrás" del teléfono. */

  const ICONO_AMPLIAR = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>`;

  function marcarFotosTienda() {
    const grid = el("publicGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      const img = card.querySelector(".relative > img");
      if (!img || !img.getAttribute("src")) return;
      const caja = img.parentElement;
      if (caja.querySelector(".ananda-ver-foto")) return;
      const ref = card.querySelector("[data-a]");
      const art = ref ? (state.articles || []).find(a => a.id === ref.dataset.a) : null;
      img.dataset.verFoto = "1";
      if (art && art.name) img.dataset.verTitulo = art.name;
      img.style.cursor = "zoom-in";
      img.setAttribute("alt", art && art.name ? art.name : "Foto del producto");
      caja.insertAdjacentHTML("beforeend",
        `<button type="button" class="ananda-ver-foto" aria-label="Ver tamaño completo"
          style="position:absolute; right:.5rem; bottom:.5rem; z-index:4; display:flex; align-items:center; gap:.35rem;
                 padding:.4rem .7rem; border-radius:9999px; background:rgba(0,0,0,.78); color:#fff;
                 font-size:12px; font-weight:700; border:1px solid rgba(255,255,255,.25); line-height:1;">${ICONO_AMPLIAR} Ver tamaño completo</button>`);
    });
  }

  let fotoAbierta = false;
  function cerrarFotoCompleta(desdeAtras) {
    const v = el("anandaFotoCompleta");
    if (!v) return;
    v.remove();
    document.body.style.overflow = v.dataset.overflow || "";
    fotoAbierta = false;
    if (!desdeAtras && history.state && history.state.anandaFoto) { try { history.back(); } catch (e) {} }
  }

  function abrirFotoCompleta(src, titulo) {
    if (!src) return;
    cerrarFotoCompleta(true);
    const v = document.createElement("div");
    v.id = "anandaFotoCompleta";
    v.setAttribute("role", "dialog");
    v.setAttribute("aria-modal", "true");
    v.setAttribute("aria-label", "Foto en tamaño completo");
    v.dataset.overflow = document.body.style.overflow || "";
    v.style.cssText = "position:fixed; inset:0; z-index:9999; background:rgba(0,0,0,.97); display:flex; flex-direction:column; align-items:center; justify-content:center; padding:3.5rem .5rem 1rem;";
    v.innerHTML = `
      <button type="button" class="ananda-cerrar-foto" aria-label="Cerrar"
        style="position:absolute; top:.6rem; right:.6rem; width:44px; height:44px; border-radius:9999px; background:rgba(255,255,255,.15); color:#fff; font-size:26px; line-height:1; border:1px solid rgba(255,255,255,.3); display:flex; align-items:center; justify-content:center;">×</button>
      <img src="${esc(src)}" referrerpolicy="no-referrer" alt="${esc(titulo || "Foto del producto")}"
        style="max-width:100%; max-height:100%; width:auto; height:auto; object-fit:contain; border-radius:.75rem; flex:0 1 auto; min-height:0;">
      ${titulo ? `<div style="color:#e4e4e7; font-size:14px; font-weight:600; margin-top:.6rem; text-align:center; padding:0 .5rem;">${esc(titulo)}</div>` : ""}
      <div style="color:#a1a1aa; font-size:11px; margin-top:.3rem;">Tocá afuera de la foto o la X para cerrar</div>`;
    v.addEventListener("click", e => {
      if (e.target.tagName === "IMG") return;
      cerrarFotoCompleta(false);
    });
    document.body.appendChild(v);
    document.body.style.overflow = "hidden";
    fotoAbierta = true;
    try { history.pushState({ anandaFoto: 1 }, ""); } catch (e) {}
  }
  window.anandaAbrirFoto = abrirFotoCompleta;

  document.addEventListener("click", e => {
    const t = e.target;
    if (!t || !t.closest) return;
    const grid = t.closest("#publicGrid");
    if (!grid) return;
    let img = null;
    if (t.closest(".ananda-ver-foto")) img = t.closest(".relative") && t.closest(".relative").querySelector("img[data-ver-foto]");
    else if (t.matches("img[data-ver-foto]")) img = t;
    if (!img) return;
    e.preventDefault();
    e.stopPropagation();
    abrirFotoCompleta(img.getAttribute("src"), img.dataset.verTitulo || "");
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && fotoAbierta) cerrarFotoCompleta(false); });
  window.addEventListener("popstate", () => { if (fotoAbierta) cerrarFotoCompleta(true); });

  const tiendaFoto = window.renderPublicStore;
  if (typeof tiendaFoto === "function") {
    window.renderPublicStore = function () {
      const r = tiendaFoto.apply(this, arguments);
      try { marcarFotosTienda(); } catch (e) { console.warn("foto completa:", e); }
      return r;
    };
  }


  /* ======================= varias fotos por producto (carrusel) =======================
     Cada artículo puede tener varias fotos: la principal sigue en art.mediaUrl
     (como siempre) y las demás en art.fotos (lista de direcciones de Drive).
     - Taller: en "Editar artículo" se suman, ordenan y quitan fotos.
       Al crear un artículo se pueden elegir varias de una vez.
     - Taller y tienda: si hay más de una foto se ven en carrusel (deslizar con el dedo
       o flechas). Tocar una foto la abre a pantalla completa, donde también se desliza.
     - Las fotos se achican antes de subir y van a Drive (carpeta "Fotos"):
       nunca se guardan dentro del archivo de datos. Quitar una foto de la ficha
       NO la borra de Drive. */

  const MAX_FOTOS = 10;

  function fotosDe(art) {
    if (!art) return [];
    const L = [art.mediaUrl].concat(Array.isArray(art.fotos) ? art.fotos : []);
    const vistos = new Set(), out = [];
    L.forEach(u => {
      const s = String(u || "").trim();
      if (!s || vistos.has(s) || !/^(https:|data:image\/)/i.test(s)) return;
      vistos.add(s); out.push(s);
    });
    return out;
  }
  window.anandaFotosDe = fotosDe;

  function estilosCarrusel() {
    if (el("anandaEstiloCarrusel")) return;
    const st = document.createElement("style");
    st.id = "anandaEstiloCarrusel";
    st.textContent = `
      .ananda-car{position:relative;}
      .ananda-car-pista{display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scrollbar-width:none;
        -webkit-overflow-scrolling:touch;border-radius:.75rem;background:#18181b;overscroll-behavior-x:contain;}
      .ananda-car-pista::-webkit-scrollbar{display:none;}
      .ananda-car-pista>img{flex:0 0 100%;width:100%;height:100%;object-fit:cover;scroll-snap-align:center;scroll-snap-stop:always;cursor:zoom-in;user-select:none;-webkit-user-drag:none;}
      .ananda-car-puntos{position:absolute;left:.6rem;bottom:.7rem;display:flex;align-items:center;gap:4px;pointer-events:none;z-index:3;
        padding:4px 6px;border-radius:9999px;background:rgba(0,0,0,.45);}
      .ananda-car-punto{width:6px;height:6px;border-radius:9999px;background:rgba(255,255,255,.5);transition:width .2s;}
      .ananda-car-punto.activo{background:#fff;width:14px;}
      .ananda-car-cuenta{margin-left:3px;color:#fff;font-size:11px;font-weight:700;line-height:1;}
      .ananda-car-flecha{position:absolute;top:50%;transform:translateY(-50%);z-index:3;width:34px;height:34px;border-radius:9999px;
        background:rgba(0,0,0,.55);color:#fff;border:1px solid rgba(255,255,255,.3);display:flex;align-items:center;justify-content:center;
        font-size:22px;line-height:1;padding:0 0 2px;}
      .ananda-car-flecha.izq{left:.4rem;} .ananda-car-flecha.der{right:.4rem;}
      .ananda-car-flecha[disabled]{opacity:.25;}
      #anandaGaleria .ananda-gal-pista{display:flex;width:100%;flex:1 1 auto;min-height:0;overflow-x:auto;overflow-y:hidden;
        scroll-snap-type:x mandatory;scrollbar-width:none;overscroll-behavior:contain;}
      #anandaGaleria .ananda-gal-pista::-webkit-scrollbar{display:none;}
      #anandaGaleria .ananda-gal-hoja{flex:0 0 100%;width:100%;height:100%;display:flex;align-items:center;justify-content:center;
        scroll-snap-align:center;scroll-snap-stop:always;padding:0 .5rem;box-sizing:border-box;}
      #anandaGaleria .ananda-gal-hoja img{max-width:100%;max-height:100%;object-fit:contain;border-radius:.75rem;user-select:none;-webkit-user-drag:none;}
      .ananda-fotos-ed-grilla{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem;}
      .ananda-fotos-ed-item{position:relative;display:flex;flex-direction:column;border-radius:.6rem;overflow:hidden;background:#18181b;border:1px solid #3f3f46;}
      .ananda-fotos-ed-item img{display:block;width:100%;aspect-ratio:1/1;object-fit:cover;}
      .ananda-fotos-ed-item .ananda-fotos-ed-bar{display:flex;justify-content:space-between;background:#27272a;border-top:1px solid #3f3f46;}
      .ananda-fotos-ed-item button{flex:1;color:#fff;font-size:16px;font-weight:700;padding:.35rem 0;line-height:1.1;}
      .ananda-fotos-ed-item button[disabled]{opacity:.25;}
      .ananda-fotos-ed-prin{position:absolute;top:3px;left:3px;font-size:9px;font-weight:800;padding:1px 5px;border-radius:9999px;
        background:#9333ea;color:#fff;}
    `;
    document.head.appendChild(st);
  }

  function carruselHtml(art, fotos, alto) {
    const nombre = esc(art.name || "Producto");
    const varias = fotos.length > 1;
    return `<div class="ananda-car" data-car-art="${esc(art.id)}">
      <div class="ananda-car-pista" style="height:${alto};">
        ${fotos.map((u, i) => `<img src="${esc(u)}" ${i ? 'loading="lazy"' : ""} referrerpolicy="no-referrer" draggable="false"
           data-car-i="${i}" alt="${nombre}${varias ? ` — foto ${i + 1} de ${fotos.length}` : ""}">`).join("")}
      </div>
      ${varias ? `
        <button type="button" class="ananda-car-flecha izq" aria-label="Foto anterior" disabled>‹</button>
        <button type="button" class="ananda-car-flecha der" aria-label="Foto siguiente">›</button>
        <div class="ananda-car-puntos" aria-hidden="true">${fotos.map((_, i) => `<span class="ananda-car-punto${i ? "" : " activo"}"></span>`).join("")}<span class="ananda-car-cuenta">1/${fotos.length}</span></div>` : ""}
    </div>`;
  }

  function indiceCarrusel(pista) {
    const w = pista.clientWidth || 1;
    return Math.max(0, Math.min(pista.children.length - 1, Math.round(pista.scrollLeft / w)));
  }

  function marcarCarrusel(car) {
    const pista = car.querySelector(".ananda-car-pista");
    if (!pista) return;
    const i = indiceCarrusel(pista), total = pista.children.length;
    const cuenta = car.querySelector(".ananda-car-cuenta");
    if (cuenta) cuenta.textContent = `${i + 1}/${total}`;
    car.querySelectorAll(".ananda-car-punto").forEach((p, k) => p.classList.toggle("activo", k === i));
    const izq = car.querySelector(".ananda-car-flecha.izq"), der = car.querySelector(".ananda-car-flecha.der");
    if (izq) izq.disabled = i === 0;
    if (der) der.disabled = i >= total - 1;
  }

  function irA(pista, i) {
    const w = pista.clientWidth || 1;
    pista.scrollTo({ left: i * w, behavior: "smooth" });
  }

  /* ---------- en la tienda (cliente) ---------- */

  function carruselTienda() {
    const grid = el("publicGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      const ref = card.querySelector("[data-a]");
      const art = ref ? (state.articles || []).find(a => a.id === ref.dataset.a) : null;
      if (!art) return;
      const fotos = fotosDe(art);
      if (fotos.length < 2) return;                        // con una sola foto queda como siempre
      const img = card.querySelector(".relative > img");
      if (!img || card.querySelector(".ananda-car")) return;
      img.insertAdjacentHTML("afterend", carruselHtml(art, fotos, "12rem"));
      img.remove();
    });
  }

  /* ---------- en el catálogo del taller ---------- */

  function carruselTaller() {
    const grid = el("adminCatalogGrid");
    if (!grid) return;
    grid.querySelectorAll(":scope > div").forEach(card => {
      if (card.querySelector(".ananda-car")) return;
      const ref = card.querySelector("[data-a]");
      const art = ref ? (state.articles || []).find(a => a.id === ref.dataset.a) : null;
      if (!art) return;
      const fotos = fotosDe(art);
      if (!fotos.length) return;
      const primera = card.firstElementChild;
      if (!primera || primera.tagName !== "IMG") return;
      primera.insertAdjacentHTML("afterend", carruselHtml(art, fotos, "9rem"));
      primera.remove();
    });
  }

  /* ---------- pantalla completa con varias fotos ---------- */

  let galeriaAbierta = false;

  function cerrarGaleria(desdeAtras) {
    const v = el("anandaGaleria");
    if (!v) return;
    v.remove();
    document.body.style.overflow = v.dataset.overflow || "";
    galeriaAbierta = false;
    if (!desdeAtras && history.state && history.state.anandaGaleria) { try { history.back(); } catch (e) {} }
  }

  function abrirGaleria(fotos, inicio, titulo) {
    if (!fotos || !fotos.length) return;
    estilosCarrusel();
    cerrarGaleria(true);
    const total = fotos.length;
    const v = document.createElement("div");
    v.id = "anandaGaleria";
    v.setAttribute("role", "dialog");
    v.setAttribute("aria-modal", "true");
    v.setAttribute("aria-label", "Fotos en tamaño completo");
    v.dataset.overflow = document.body.style.overflow || "";
    v.style.cssText = "position:fixed; inset:0; z-index:9999; background:rgba(0,0,0,.97); display:flex; flex-direction:column; align-items:stretch; padding:3.5rem 0 .8rem;";
    const flecha = (lado, txt, etiqueta) => `<button type="button" class="ananda-gal-${lado}" aria-label="${etiqueta}"
        style="position:absolute; top:50%; ${lado === "izq" ? "left" : "right"}:.4rem; transform:translateY(-50%); z-index:2; width:44px; height:44px; border-radius:9999px;
        background:rgba(255,255,255,.15); color:#fff; font-size:28px; line-height:1; border:1px solid rgba(255,255,255,.3); display:flex; align-items:center; justify-content:center; padding:0 0 3px;">${txt}</button>`;
    v.innerHTML = `
      <button type="button" class="ananda-gal-cerrar" aria-label="Cerrar"
        style="position:absolute; top:.6rem; right:.6rem; z-index:2; width:44px; height:44px; border-radius:9999px; background:rgba(255,255,255,.15); color:#fff; font-size:26px; line-height:1; border:1px solid rgba(255,255,255,.3); display:flex; align-items:center; justify-content:center;">×</button>
      ${total > 1 ? `<div class="ananda-gal-cuenta" style="position:absolute; top:1.1rem; left:0; right:0; text-align:center; color:#fff; font-size:14px; font-weight:700; pointer-events:none;"></div>` : ""}
      <div class="ananda-gal-pista">
        ${fotos.map((u, i) => `<div class="ananda-gal-hoja"><img src="${esc(u)}" referrerpolicy="no-referrer" draggable="false" ${Math.abs(i - inicio) > 1 ? 'loading="lazy"' : ""}
           alt="${esc(titulo || "Foto del producto")}${total > 1 ? ` — foto ${i + 1} de ${total}` : ""}"></div>`).join("")}
      </div>
      ${total > 1 ? flecha("izq", "‹", "Foto anterior") + flecha("der", "›", "Foto siguiente") : ""}
      ${titulo ? `<div style="color:#e4e4e7; font-size:14px; font-weight:600; margin-top:.6rem; text-align:center; padding:0 .5rem;">${esc(titulo)}</div>` : ""}
      <div style="color:#a1a1aa; font-size:11px; margin-top:.3rem; text-align:center;">${total > 1 ? "Deslizá para ver las demás · " : ""}Tocá afuera de la foto o la X para cerrar</div>`;
    const pista = v.querySelector(".ananda-gal-pista");
    const actualizar = () => {
      const i = indiceCarrusel(pista);
      const c = v.querySelector(".ananda-gal-cuenta");
      if (c) c.textContent = `${i + 1} / ${total}`;
      const a = v.querySelector(".ananda-gal-izq"), b = v.querySelector(".ananda-gal-der");
      if (a) a.style.visibility = i === 0 ? "hidden" : "visible";
      if (b) b.style.visibility = i >= total - 1 ? "hidden" : "visible";
    };
    pista.addEventListener("scroll", actualizar, { passive: true });
    v.addEventListener("click", e => {
      const t = e.target;
      if (t.closest(".ananda-gal-izq")) { irA(pista, indiceCarrusel(pista) - 1); return; }
      if (t.closest(".ananda-gal-der")) { irA(pista, indiceCarrusel(pista) + 1); return; }
      if (t.tagName === "IMG") return;
      cerrarGaleria(false);
    });
    document.body.appendChild(v);
    document.body.style.overflow = "hidden";
    galeriaAbierta = true;
    pista.scrollLeft = Math.max(0, Math.min(total - 1, inicio || 0)) * (pista.clientWidth || 1);
    actualizar();
    try { history.pushState({ anandaGaleria: 1 }, ""); } catch (e) {}
  }
  window.anandaAbrirGaleria = abrirGaleria;

  document.addEventListener("keydown", e => {
    if (!galeriaAbierta) return;
    const pista = document.querySelector("#anandaGaleria .ananda-gal-pista");
    if (e.key === "Escape") cerrarGaleria(false);
    else if (e.key === "ArrowLeft" && pista) irA(pista, indiceCarrusel(pista) - 1);
    else if (e.key === "ArrowRight" && pista) irA(pista, indiceCarrusel(pista) + 1);
  });
  window.addEventListener("popstate", () => { if (galeriaAbierta) cerrarGaleria(true); });

  /* clics en los carruseles (va antes que el visor de una sola foto) */
  document.addEventListener("click", e => {
    const t = e.target;
    if (!t || !t.closest) return;
    let car = t.closest(".ananda-car");
    if (!car && t.closest(".ananda-ver-foto")) {
      const caja = t.closest(".relative");
      car = caja && caja.querySelector(".ananda-car");
      if (!car) return;                                     // una sola foto: lo maneja el visor de siempre
    }
    if (!car) return;
    const pista = car.querySelector(".ananda-car-pista");
    if (!pista) return;
    e.preventDefault();
    e.stopPropagation();
    if (t.closest(".ananda-car-flecha")) {
      irA(pista, indiceCarrusel(pista) + (t.closest(".ananda-car-flecha.izq") ? -1 : 1));
      return;
    }
    const art = (state.articles || []).find(a => a.id === car.dataset.carArt);
    const fotos = art ? fotosDe(art) : [...pista.querySelectorAll("img")].map(i => i.getAttribute("src"));
    abrirGaleria(fotos, indiceCarrusel(pista), art ? art.name : "");
  }, true);

  document.addEventListener("scroll", e => {
    const t = e.target;
    if (t && t.classList && t.classList.contains("ananda-car-pista")) marcarCarrusel(t.parentElement);
  }, { capture: true, passive: true });

  /* ---------- cargar y ordenar fotos en "Editar artículo" ---------- */

  let edFotos = [], edArtId = "", subiendo = 0;

  async function subirFotoExtra(file, nombre) {
    if (typeof hasGas !== "function" || !hasGas() || !adminToken) throw new Error("tenés que estar conectado al taller");
    const dataUrl = await readFileAsDataURL(file, 1200, 0.8);
    if (!dataUrl || !/^data:image\//.test(dataUrl)) throw new Error("no es una imagen");
    const res = await gas("subirImagenADrive", adminToken,
      `articulo_${nombre}_${Date.now()}.jpg`.replace(/[^\w.\-]+/g, "_"), dataUrl.split(",")[1], "image/jpeg");
    if (!res || !res.ok || !res.url) throw new Error((res && res.error) || "Drive no respondió");
    return res.url;
  }

  async function subirVarias(files, nombre, alAvanzar) {
    const urls = [], fallas = [];
    for (let k = 0; k < files.length; k++) {
      if (alAvanzar) alAvanzar(k + 1, files.length);
      try { urls.push(await subirFotoExtra(files[k], nombre)); }
      catch (err) { fallas.push((files[k] && files[k].name || "foto") + ": " + (err && err.message || err)); }
    }
    return { urls, fallas };
  }

  function pintarFotosEd() {
    const caja = el("anandaFotosEdLista");
    if (!caja) return;
    const n = edFotos.length;
    caja.innerHTML = n ? edFotos.map((u, i) => `
      <div class="ananda-fotos-ed-item">
        <img src="${esc(u)}" referrerpolicy="no-referrer" alt="Foto ${i + 1}" loading="lazy">
        ${i === 0 ? `<span class="ananda-fotos-ed-prin">Principal</span>` : ""}
        <div class="ananda-fotos-ed-bar">
          <button type="button" data-fed="izq" data-i="${i}" aria-label="Mover a la izquierda" ${i === 0 ? "disabled" : ""}>‹</button>
          <button type="button" data-fed="quitar" data-i="${i}" aria-label="Quitar foto" style="color:#fda4af;">✕</button>
          <button type="button" data-fed="der" data-i="${i}" aria-label="Mover a la derecha" ${i === n - 1 ? "disabled" : ""}>›</button>
        </div>
      </div>`).join("")
      : `<div style="grid-column:1/-1; color:#71717a; font-size:11px; padding:.6rem 0;">Todavía no tiene fotos.</div>`;
    const cuenta = el("anandaFotosEdCuenta");
    if (cuenta) cuenta.textContent = `${n} de ${MAX_FOTOS}`;
  }

  function campoFotosEd() {
    estilosCarrusel();
    const modal = el("editArticleModal");
    if (!modal) return;
    if (!el("anandaFotosEd")) {
      const pie = modal.querySelector("[onclick=\"saveEditedArticle()\"]");
      const fila = pie && pie.parentElement;
      if (!fila) return;
      fila.insertAdjacentHTML("beforebegin", `
        <div id="anandaFotosEd" style="border-top:1px solid #27272a; padding-top:.75rem;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:.5rem; margin-bottom:.4rem;">
            <span style="color:#d4d4d8; font-weight:700;">Fotos del producto</span>
            <span id="anandaFotosEdCuenta" style="color:#71717a; font-size:11px;"></span>
          </div>
          <div id="anandaFotosEdLista" class="ananda-fotos-ed-grilla"></div>
          <label style="margin-top:.55rem; display:flex; align-items:center; justify-content:center; gap:.4rem; padding:.6rem; border-radius:.75rem;
                 border:1px dashed #7e22ce; color:#d8b4fe; font-weight:700; cursor:pointer; background:rgba(88,28,135,.15);">
            <span style="font-size:16px; line-height:1;">＋</span> Agregar fotos
            <input type="file" id="anandaFotosEdInput" accept="image/*" multiple style="display:none;">
          </label>
          <p id="anandaFotosEdEstado" style="color:#71717a; font-size:11px; margin-top:.35rem; line-height:1.4;">
            Podés sumar varias, también las que te mandan los clientes. La primera es la que se ve primero.
            Con ‹ › cambiás el orden. Se guardan al tocar "Guardar Cambios".</p>
        </div>`);
      el("anandaFotosEdLista").addEventListener("click", e => {
        const b = e.target.closest("button[data-fed]");
        if (!b) return;
        const i = Number(b.dataset.i), acc = b.dataset.fed;
        if (acc === "quitar") {
          if (typeof confirmTwice === "function" && !confirmTwice("foto-" + edArtId + "-" + i, "quitar esta foto")) return;
          edFotos.splice(i, 1);
        } else {
          const j = acc === "izq" ? i - 1 : i + 1;
          if (j < 0 || j >= edFotos.length) return;
          [edFotos[i], edFotos[j]] = [edFotos[j], edFotos[i]];
        }
        pintarFotosEd();
      });
      el("anandaFotosEdInput").addEventListener("change", async e => {
        const input = e.target;
        let files = [...(input.files || [])].filter(f => !f.type || f.type.startsWith("image/"));
        input.value = "";
        if (!files.length) return;
        const lugar = MAX_FOTOS - edFotos.length;
        const estado = el("anandaFotosEdEstado");
        if (lugar <= 0) return aviso(`Ya tiene ${MAX_FOTOS} fotos, que es el máximo. Quitá alguna para sumar otra.`, "⚠️");
        if (files.length > lugar) { aviso(`Solo entran ${lugar} más (máximo ${MAX_FOTOS}). Subo las primeras ${lugar}.`, "⚠️"); files = files.slice(0, lugar); }
        const art = state.articles.find(a => a.id === edArtId) || {};
        const id = edArtId;
        subiendo++;
        const guardar = el("editArticleModal").querySelector("[onclick=\"saveEditedArticle()\"]");
        if (guardar) guardar.disabled = true;
        const r = await subirVarias(files, art.name || "producto", (k, t) => {
          if (estado) estado.innerHTML = `<span style="color:#d8b4fe; font-weight:700;">Subiendo foto ${k} de ${t} a Drive…</span>`;
        });
        subiendo--;
        if (guardar && !subiendo) guardar.disabled = false;
        if (id !== edArtId) return;                          // cambiaron de artículo mientras subía
        r.urls.forEach(u => { if (edFotos.length < MAX_FOTOS && !edFotos.includes(u)) edFotos.push(u); });
        pintarFotosEd();
        if (estado) estado.innerHTML = r.fallas.length
          ? `<span style="color:#fda4af;">No se pudieron subir ${r.fallas.length}: ${esc(r.fallas.join(" · "))}</span>`
          : `<span style="color:#6ee7b7; font-weight:700;">✓ ${r.urls.length === 1 ? "Foto lista" : r.urls.length + " fotos listas"}. Tocá "Guardar Cambios" para que queden.</span>`;
      });
    }
    pintarFotosEd();
  }

  const edicionFotos = window.openEditArticleModal;
  if (typeof edicionFotos === "function") {
    window.openEditArticleModal = function (artId) {
      edicionFotos.apply(this, arguments);
      const art = state.articles.find(a => a.id === artId);
      edArtId = art ? art.id : "";
      edFotos = fotosDe(art);
      try {
        const viejo = el("anandaFotosEdEstado");
        if (viejo) viejo.innerHTML = `Podés sumar varias, también las que te mandan los clientes. La primera es la que se ve primero.
            Con ‹ › cambiás el orden. Se guardan al tocar "Guardar Cambios".`;
        campoFotosEd();
      } catch (e) { console.warn("fotos del artículo:", e); }
    };
  }

  const guardarFotos = window.saveEditedArticle;
  if (typeof guardarFotos === "function") {
    window.saveEditedArticle = function () {
      if (subiendo) return aviso("Esperá que terminen de subir las fotos.", "⏳");
      const id = (el("editArtId") || {}).value;
      const lista = edFotos.slice();
      guardarFotos.apply(this, arguments);
      const modal = el("editArticleModal");
      if (modal && !modal.classList.contains("hidden")) return; // no se guardó (faltaba algo)
      const art = state.articles.find(a => a.id === id);
      if (!art || id !== edArtId) return;
      const antes = JSON.stringify(fotosDe(art));
      if (JSON.stringify(lista) === antes) return;
      art.mediaUrl = lista[0] || "";
      if (lista.length > 1) art.fotos = lista.slice(1); else delete art.fotos;
      persistState();
      try { refreshAllUI(); } catch (e) {}
    };
  }

  /* ---------- al crear un artículo: elegir varias fotos de una vez ---------- */

  function permitirVariasAlCrear() {
    const input = el("artMediaFile");
    if (!input || input.multiple) return;
    input.multiple = true;
    const lab = input.parentElement && input.parentElement.querySelector("label");
    if (lab) lab.textContent = "Fotos del producto (podés elegir varias; la primera es la principal)";
  }

  const guardarCalcFotos = window.saveArticleFromCalc;
  if (typeof guardarCalcFotos === "function") {
    window.saveArticleFromCalc = async function () {
      const input = el("artMediaFile");
      const extras = input && input.files ? [...input.files].slice(1, MAX_FOTOS) : [];
      const antes = state.articles.length;
      await guardarCalcFotos.apply(this, arguments);
      if (!extras.length || state.articles.length <= antes) return;
      const art = state.articles[0];
      aviso(`Subiendo ${extras.length} foto${extras.length > 1 ? "s" : ""} más…`, "⏳");
      const r = await subirVarias(extras, art.name || "producto");
      if (r.urls.length) {
        art.fotos = (Array.isArray(art.fotos) ? art.fotos : []).concat(r.urls).slice(0, MAX_FOTOS - 1);
        persistState();
        try { refreshAllUI(); } catch (e) {}
      }
      if (r.fallas.length) aviso(`${r.fallas.length} foto(s) no se pudieron subir. Podés sumarlas después en "Editar".`, "⚠️");
      else aviso(`Artículo guardado con ${1 + r.urls.length} fotos.`, "✅");
    };
  }

  const tiendaCarrusel = window.renderPublicStore;
  if (typeof tiendaCarrusel === "function") {
    window.renderPublicStore = function () {
      const r = tiendaCarrusel.apply(this, arguments);
      try { estilosCarrusel(); carruselTienda(); } catch (e) { console.warn("carrusel tienda:", e); }
      return r;
    };
  }

  const tallerCarrusel = window.renderAdminCatalog;
  if (typeof tallerCarrusel === "function") {
    window.renderAdminCatalog = function () {
      const r = tallerCarrusel.apply(this, arguments);
      try { estilosCarrusel(); carruselTaller(); } catch (e) { console.warn("carrusel taller:", e); }
      return r;
    };
  }

  try { permitirVariasAlCrear(); } catch (e) {}


  /* ======================= botón "Actualizar" en el taller =======================
     Trae la versión más nueva de la app y los datos de Drive sin tener que cerrar
     y abrir. Antes espera que termine cualquier guardado pendiente, así no se pierde
     nada. La sesión queda abierta (se guarda en el teléfono). */

  const ICONO_ACTUALIZAR = `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M3 21v-5h5"/></svg>`;

  function botonActualizar() {
    let b = el("btnAnandaActualizar");
    if (!b) {
      const ref = el("btnToggleMode");
      if (!ref) return;
      ref.insertAdjacentHTML("beforebegin", `
        <button id="btnAnandaActualizar" type="button" onclick="anandaActualizarApp()" title="Traer la última versión y los datos"
          class="hidden flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-300 transition">
          <span style="color:#34d399; display:flex;">${ICONO_ACTUALIZAR}</span><span id="lblAnandaActualizar">Actualizar</span>
        </button>`);
      b = el("btnAnandaActualizar");
    }
    let logueado = false;
    try { logueado = !!currentUser; } catch (e) {}
    b.classList.toggle("hidden", !logueado);
  }

  const esperar = ms => new Promise(r => setTimeout(r, ms));

  window.anandaActualizarApp = async function () {
    const b = el("btnAnandaActualizar"), lbl = el("lblAnandaActualizar");
    if (b && b.disabled) return;
    if (b) b.disabled = true;
    try {
      /* 1. que termine de guardar lo que esté pendiente */
      let pendiente = () => { try { return !!(saveInFlight || savePending); } catch (e) { return false; } };
      if (pendiente()) {
        if (lbl) lbl.textContent = "Guardando…";
        for (let k = 0; k < 60 && pendiente(); k++) await esperar(500);
        if (pendiente()) {
          aviso("Todavía se está guardando. Probá de nuevo en unos segundos.", "⏳");
          return;
        }
      }
      if (lbl) lbl.textContent = "Actualizando…";
      /* 2. pedirle al teléfono la versión nueva de la app */
      try {
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) { await Promise.race([reg.update(), esperar(5000)]); }
        }
      } catch (e) {}
      /* 3. recargar: la app vuelve a abrir con la versión nueva y los datos de Drive */
      location.reload();
    } finally {
      setTimeout(() => { if (b) b.disabled = false; if (lbl) lbl.textContent = "Actualizar"; }, 8000);
    }
  };

  const modoActualizar = window.updateModeVisibility;
  if (typeof modoActualizar === "function") {
    window.updateModeVisibility = function () {
      const r = modoActualizar.apply(this, arguments);
      try { botonActualizar(); } catch (e) {}
      return r;
    };
  }
  ["handleAuthButton", "forceLogout"].forEach(nombre => {
    const orig = window[nombre];
    if (typeof orig !== "function") return;
    window[nombre] = function () {
      const r = orig.apply(this, arguments);
      try { botonActualizar(); } catch (e) {}
      Promise.resolve(r).then(() => { try { botonActualizar(); } catch (e) {} });
      return r;
    };
  });
  try { botonActualizar(); } catch (e) {}


  /* ======================= postear productos en Instagram (@creaciones_ananda.uy) =======================
     Las fotos están en Drive. drive.google.com/thumbnail no deja usarlas para
     armar imágenes ni para compartirlas como archivo (no manda permiso CORS),
     pero la misma foto servida desde lh3.googleusercontent.com/d/ID sí.
     Instagram no deja publicar desde una página web: lo más directo que se puede
     es copiar el texto y abrir el menú de compartir del celular con las fotos,
     así se elige Instagram → Publicación y se pega el pie. */

  function urlLienzo(u, ancho) {
    const s2 = String(u || "").trim();
    if (!s2 || /^data:image\//i.test(s2)) return s2;
    const m = s2.match(/^https:\/\/(?:drive|docs)\.google\.com\/.*?(?:\/d\/|[?&]id=)([\w\-]+)/i);
    if (m) return "https://lh3.googleusercontent.com/d/" + m[1] + "=w" + (ancho || 1080);
    return /^https:/i.test(s2) ? s2 : "";
  }
  window.anandaUrlLienzo = urlLienzo;

  async function blobFotoIG(u) {
    const url = urlLienzo(u, 1080);
    if (!url) return null;
    try {
      const r = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!r.ok) return null;
      let b = await r.blob();
      if (!b || b.size < 500 || !/^image\//.test(b.type)) return null;
      /* Instagram se lleva mejor con JPG: si viene en otro formato lo paso */
      if (!/jpe?g/i.test(b.type)) {
        const img = await new Promise(res => {
          const i = new Image(); const o = URL.createObjectURL(b);
          i.onload = () => { URL.revokeObjectURL(o); res(i); };
          i.onerror = () => { URL.revokeObjectURL(o); res(null); };
          i.src = o;
        });
        if (img) {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const g = c.getContext("2d");
          g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0);
          const j = await new Promise(r2 => c.toBlob(r2, "image/jpeg", 0.92));
          if (j) b = j;
        }
      }
      return b;
    } catch (e) { return null; }
  }

  /* se bajan al abrir la ventana de Compartir: el celular solo deja compartir
     archivos enseguida después del toque */
  function prepararFotosIG(art) {
    const lista = fotosDe(art).slice(0, 10);
    const clave = art.id + "|" + lista.join("|");
    if (window.__igFotosDe === clave) return;
    window.__igFotosDe = clave;
    window.__igFotos = null;
    window.__igCargando = lista.length > 0;
    if (!lista.length) { window.__igFotos = []; return; }
    const base = String(art.code || art.name || "producto").replace(/[^A-Za-z0-9_-]/g, "_");
    Promise.all(lista.map(blobFotoIG)).then(blobs => {
      if (window.__igFotosDe !== clave) return;
      const files = [];
      blobs.forEach((b, i) => {
        if (!b) return;
        try { files.push(new File([b], base + "_" + (i + 1) + ".jpg", { type: b.type || "image/jpeg" })); } catch (e) {}
      });
      window.__igFotos = files;
      window.__igCargando = false;
    });
  }

  /* el pie del posteo: nombre, descripción, medidas, material, colores y precio.
     Nada interno (ni "Incluye" ni notas del taller). */
  const IG_UBICACION = "Km 16, Camino Maldonado";
  const IG_COLABS = ["washingtonvieira.uy", "helen_berteis"];

  function textoInstagram(art, conPrecio) {
    const T = ["✨ " + art.name];
    if (art.descripcion) T.push("", String(art.descripcion).trim().slice(0, 1800));
    const det = [];
    if (art.dimensions) det.push("📏 Medidas: " + art.dimensions);
    const mat = materialDe(art);
    if (mat) det.push("🧵 Material: " + mat);
    const cols = textoColores(art).replace(/\s*\((?:\d+|a pedido)\)/g, "");
    if (cols) det.push("🎨 Colores: " + cols);
    if (det.length) T.push("", ...det);
    T.push("", conPrecio && art.priceMode !== "quote"
      ? "💲 $" + Math.round(n(art.retailPrice)) + " UYU"
      : "💬 Te lo cotizamos a tu medida, sin compromiso");
    T.push(stockCliente(art) > 0 ? "📦 " + stockTexto(art) : "🖨️ Lo imprimimos a pedido");
    let wa = "";
    try { wa = String((state.settings && state.settings.whatsapp) || "").replace(/[^0-9]/g, ""); } catch (e) {}
    T.push("", "📲 Pedilo por mensaje directo" + (wa ? " o por WhatsApp: +" + wa : ""));
    T.push("📍 " + IG_UBICACION + " · Impresión 3D · @" + IG_USER);
    T.push("🤝 " + IG_COLABS.map(u => "@" + u).join(" "));
    T.push("", hashtagsIG(art));
    return T.join("\n");
  }

  /* los # del posteo: los del producto (categoría y palabras del nombre) y los de la tienda.
     Instagram acepta hasta 30; dejo unos 20 para que no parezca spam. */
  const IG_TAGS_FIJOS = ["impresion3d", "impresion3duruguay", "3dprinting", "3dprinted", "hechoenuruguay",
    "hechoamano", "montevideo", "uruguay", "regalos", "regalosoriginales", "diseño3d", "pla",
    "emprendimientouruguayo", "creacionesananda"];
  const IG_NO_TAG = new Set(["para", "con", "sin", "por", "del", "las", "los", "una", "uno", "unos", "unas",
    "de", "la", "el", "en", "y", "o", "a", "al", "tu", "mi", "su", "que", "cm", "mm", "pack", "set", "kit"]);

  function hashtagsIG(art) {
    const limpio = t => sinAc(String(t || "")).replace(/[^a-z0-9ñ]/gi, "").toLowerCase();
    const propios = [];
    if (art.category) {
      propios.push(limpio(art.category));
      String(art.category).split(/[\s\/,&-]+/).forEach(w => propios.push(limpio(w)));
    }
    String(art.name || "").split(/[\s\/,&().-]+/).forEach(w => propios.push(limpio(w)));
    const vistos = new Set(), out = [];
    propios.concat(IG_TAGS_FIJOS.map(limpio)).forEach(t => {
      if (!t || t.length < 3 || /^\d+$/.test(t) || IG_NO_TAG.has(t) || vistos.has(t)) return;
      vistos.add(t); out.push("#" + t);
    });
    return out.slice(0, 22).join(" ");
  }

  async function copiarIG(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) { return false; }
  }

  function bajarArchivo(blob, nombre) {
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 5000);
  }

  window.anandaCompInstagram = async function () {
    const art = state.articles.find(a => a.id === window.__compArt);
    if (!art) return;
    if (window.__igCargando) { aviso("Preparando las fotos… tocá de nuevo en un segundito.", "⏳"); return; }
    const txt = textoInstagram(art, window.__compPrecio);
    const copiado = await copiarIG(txt);
    let files = (window.__igFotos || []).slice();
    if (!files.length) {
      aviso(fotosDe(art).length ? "No pude bajar las fotos de Drive. Probá de nuevo en un rato, o usá la Placa." : "Este artículo no tiene foto: cargale una en Editar (Instagram pide foto).", "⚠️");
      return;
    }
    if (navigator.share && navigator.canShare) {
      let ok = false;
      try { ok = navigator.canShare({ files }); } catch (e) {}
      if (!ok && files.length > 1) { files = files.slice(0, 1); try { ok = navigator.canShare({ files }); } catch (e) {} }
      if (ok) {
        aviso((copiado ? "Texto copiado: pegalo en el pie. " : "") +
          "En Instagram tocá Etiquetar personas → Invitar colaboradores (" + IG_COLABS.map(u => "@" + u).join(", ") +
          ") y Agregar ubicación: " + IG_UBICACION + ".", "📸");
        try {
          await navigator.share({ files, title: art.name });
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
    }
    /* computadora (o navegador sin compartir archivos): bajo las fotos y abro Instagram */
    files.forEach((f, i) => setTimeout(() => bajarArchivo(f, f.name), i * 350));
    try { window.open("https://www.instagram.com/", "_blank", "noopener"); } catch (e) {}
    aviso((files.length > 1 ? files.length + " fotos bajadas" : "Foto bajada") +
      (copiado ? " y texto copiado" : "") + ". En Instagram: Crear → elegí las fotos → pegá el texto.", "📸");
  };

  /* WhatsApp con todas las fotos y la descripción completa: a un cliente o a mi estado.
     Usa las mismas fotos que Instagram (se bajan al abrir Compartir). */
  window.anandaCompWhatsFotos = async function (destino) {
    const art = state.articles.find(a => a.id === window.__compArt);
    if (!art) return;
    if (window.__igCargando) { aviso("Preparando las fotos… tocá de nuevo en un segundito.", "⏳"); return; }
    const txt = leerTexto();
    const copiado = await copiarIG(txt);
    let files = (window.__igFotos || []).slice();
    const paso = destino === "estado"
      ? "Elegí WhatsApp → Mi estado (arriba de todo)."
      : "Elegí WhatsApp y el cliente.";
    if (files.length && navigator.share && navigator.canShare) {
      let ok = false;
      try { ok = navigator.canShare({ files, text: txt }); } catch (e) {}
      if (!ok && files.length > 1) { files = files.slice(0, 1); try { ok = navigator.canShare({ files, text: txt }); } catch (e) {} }
      if (ok) {
        aviso(paso + (copiado ? " Si el texto no aparece, mantené apretado y Pegar." : ""), "💬");
        try { await navigator.share({ files, text: txt }); return; }
        catch (e) { if (e && e.name === "AbortError") return; }
      }
    }
    if (destino === "estado") {
      if (files.length) files.forEach((f, i) => setTimeout(() => bajarArchivo(f, f.name), i * 350));
      aviso("Este navegador no deja mandar fotos al estado. " + (files.length ? "Te bajé las fotos" : "No hay fotos") +
        (copiado ? " y copié el texto" : "") + ": subilas desde WhatsApp → Novedades → Mi estado.", "ℹ️");
      return;
    }
    if (!files.length && fotosDe(art).length) aviso("No pude preparar las fotos: va el texto con el link a la ficha.", "ℹ️");
    window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank", "noopener");
  };

  /* el posteo armado de la tienda, directo al menú de compartir */
  window.anandaMandarPosteoIG = async function () {
    const url = window.__posteoURL;
    if (!url) return;
    const copiado = await copiarIG(window.__posteoTxt || "");
    let f = null;
    try {
      const b = await (await fetch(url)).blob();
      f = new File([b], "ananda-" + localDateStr() + ".png", { type: "image/png" });
    } catch (e) {}
    if (f && navigator.canShare && navigator.share) {
      let ok = false;
      try { ok = navigator.canShare({ files: [f] }); } catch (e) {}
      if (ok) {
        aviso(copiado ? "Texto copiado. Elegí Instagram → Publicación y pegalo en el pie." : "Elegí Instagram → Publicación.", "📸");
        try { await navigator.share({ files: [f] }); return; }
        catch (e) { if (e && e.name === "AbortError") return; }
      }
    }
    window.anandaBajarPosteo();
    try { window.open("https://www.instagram.com/", "_blank", "noopener"); } catch (e) {}
    if (copiado) aviso("Imagen bajada y texto copiado. En Instagram: Crear → elegí la imagen → pegá el texto.", "📸");
  };


  /* ======================= las 27 kriyas de la serie =======================
     Las láminas en letra grande (una columna, se leen con scroll en el
     celular) están en la carpeta kriyas/ del sitio, solo como origen. Un
     botón del taller las sube a tu Drive, una por una, igual que si las
     subieras a mano con su texto: quedan en la lista de "Kriyas ilustrados"
     y entran en el sorteo de "Kriya del día". Las que ya subió no las repite. */

  const KRIYAS_SERIE = [
    {"id": "kb01", "titulo": "Kriya articular de ojos", "tipo": "Kriya articular", "img": "kriyas/01-ojos.jpg", "texto": "Netra Shakti Vikasaka · Natha Yoga · 7 repeticiones\n\nPasos:\n• Sentado, cabeza quieta: Sukhasana o en una silla, columna alineada, coronilla arriba. 3 respiraciones quietas. (3 respiraciones)\n• Arriba y abajo: INHALO la mirada sube. EXHALO la mirada baja. Sin mover la cabeza. (7 veces)\n• Derecha e izquierda: INHALO al centro. EXHALO la mirada va a un costado. Después al otro. (7 por lado)\n• Diagonales: Arriba a la derecha y abajo a la izquierda. Después la otra diagonal. Lento. (7 por diagonal)\n• Círculos: Círculos amplios y lentos, sentido horario y después antihorario. (7 por sentido)\n• Palmas sobre los ojos: Frotá las palmas y apoyalas huecas sobre los ojos cerrados, sin presionar. (20 segundos)\n\nBeneficios:\n• Trabaja los músculos que mueven los ojos en todo su recorrido.\n• Afloja la mirada fija que deja la pantalla.\n• Coordina ojos, cuello y equilibrio.\n• Con respiración lenta, calma el sistema nervioso.\n• En el Natha Yoga se relaciona con ajña chakra, el entrecejo.\n\nContraindicaciones:\n• Cirugía ocular reciente (cataratas, láser, retina).\n• Desprendimiento de retina o glaucoma.\n• Si aparece mareo: abrí los ojos, mirá un punto fijo y pará.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Levántate, despierta» (uttiṣṭhata jāgrata). — Katha Upanishad 1.3.14"},
    {"id": "kb02", "titulo": "Kriyas de cara y mandíbula", "tipo": "Kriya articular", "img": "kriyas/02-cara.jpg", "texto": "Natha Yoga · dhouti de cara y kriya articular de mandíbula\n\nPasos:\n• Kapalrandhra Dhouti: Con las yemas, presioná firme toda la frente y el entrecejo, del centro a las sienes. EXHALO al presionar, INHALO al soltar. (7 pasadas)\n• Danta Dhouti: Masaje firme con las yemas entre nariz y labio superior, y entre labio inferior y mentón, hasta llegar a las encías. (7 por arcada)\n• Mandíbula: abrir y cerrar: INHALO abrís la boca despacio, sin desviar el mentón. EXHALO cerrás sin chocar los dientes. Después, deslizá la mandíbula a cada lado. (7 veces · 7 por lado)\n• Cara suelta: Labios juntos, dientes separados, lengua detrás de los dientes de arriba. Observá si la cara se aflojó. (20 segundos)\n\nBeneficios:\n• Kapalrandhra: ayuda a desprender mucosa de los senos frontales; alivio en la cabeza. En el Natha Yoga moviliza el marma de la frente y ajña chakra.\n• Danta: estimula la circulación de las encías.\n• Mandíbula: moviliza la articulación temporomandibular y afloja maseteros y temporales.\n\nContraindicaciones:\n• Sinusitis aguda con fiebre, golpe o fractura en la cara.\n• Infección dental, flemón o cirugía bucal reciente.\n• Dolor, chasquido doloroso o bloqueo de mandíbula, luxación previa.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb03", "titulo": "Kriya articular de cervicales", "tipo": "Kriya articular", "img": "kriyas/03-cuello.jpg", "texto": "Natha Yoga · kriya articular (sodhana kriya) · 7 repeticiones por fase\n\nPasos:\n• Sentado, coronilla arriba: Sukhasana, vajrasana o al borde de una silla. Hombros lejos de las orejas, mentón paralelo al piso. (3 respiraciones)\n• Flexión y extensión: EXHALO el mentón baja al esternón. INHALO la cabeza va atrás acompañada, sin dejarla caer. (7 veces)\n• Lateral asistida: La mano pasa sobre la cabeza hasta la oreja opuesta. EXHALO la oreja baja al hombro con el peso de la mano, sin tirar. INHALO al centro. (7 por lado)\n• Diagonal hacia arriba: INHALO la cara gira hacia el techo en diagonal. EXHALO volvés al centro. (7 por lado)\n• Lateral libre: EXHALO oreja al hombro; el hombro no sube a buscarla. INHALO al centro. (7 por lado)\n• Rotación: EXHALO girás a mirar sobre el hombro; el mentón no cambia de altura. INHALO al centro. (7 por lado)\n\nBeneficios:\n• Recorre las cervicales en sus tres planos: flexo-extensión, lateral y rotación.\n• Suelta trapecios, nuca y base del cráneo.\n• Compensa la cabeza adelantada de pantalla y volante.\n• La exhalación larga favorece la calma.\n• Zona de vishuddhi chakra.\n\nContraindicaciones:\n• Hernia o protrusión cervical, artrosis, estenosis del canal.\n• Vértigo: no lleves la cabeza atrás (fases 1-2 y 4), ojos abiertos.\n• Cirugía, latigazo o lesión reciente: esperá el alta.\n• Pará si hay mareo, hormigueo o pérdida de fuerza en los brazos.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Hemos nacido para colaborar, como los pies, las manos, los párpados.» — Marco Aurelio, Meditaciones II.1"},
    {"id": "kb04", "titulo": "Kriya articular de hombros", "tipo": "Kriya articular", "img": "kriyas/04-hombros.jpg", "texto": "Natha Yoga · kriya articular (sodhana kriya) · 7 repeticiones\n\nPasos:\n• Vajrasana: Sentado sobre los talones, o en una silla. Brazos colgando, columna larga. (3 respiraciones)\n• Subir y soltar: INHALO los hombros suben a las orejas. EXHALO bajan y se sueltan. (7 veces)\n• Atrás y adelante: INHALO hombros atrás, pecho abierto. EXHALO adelante, espalda alta redonda. (7 veces)\n• Círculos de codos: Yemas en los hombros. INHALO los codos suben y se abren. EXHALO bajan y se cierran. (7 atrás · 7 adelante)\n• Codos al frente: EXHALO los codos se juntan delante del pecho. INHALO se abren y suben. (7 veces)\n• Brazos arriba: Brazos cruzados abajo. INHALO suben hasta arriba. EXHALO bajan y se cruzan. (7 veces)\n• Apertura horizontal: INHALO brazos abiertos a la altura de los hombros, palmas arriba. EXHALO volvés. (7 veces)\n• Extensión atrás: Manos al piso detrás, dedos hacia atrás. INHALO el pecho sube. EXHALO volvés. (7 veces)\n\nBeneficios:\n• Moviliza el hombro en todos sus planos y la escápula.\n• Trapecios, deltoides, pectorales, romboides y manguito rotador.\n• El hombro es la articulación más móvil y menos estable: necesita calor antes de cargar peso.\n• Abre el tórax y facilita la respiración costal.\n• Zona de anahata chakra.\n\nContraindicaciones:\n• Luxación previa: no pases a la fase 7 ni lleves los brazos detrás de la nuca.\n• Tendinitis o rotura del manguito rotador, bursitis, hombro congelado.\n• Cirugía reciente.\n• Hipertensión: brazos arriba poco tiempo.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb05", "titulo": "Kriya articular de codos", "tipo": "Kriya articular", "img": "kriyas/05-codos.jpg", "texto": "Kaphoni Shakti Vikasaka · Natha Yoga · 7 repeticiones\n\nPasos:\n• Flexión y extensión: Brazos al frente, palmas arriba. EXHALO las yemas tocan los hombros. INHALO estirás sin trabar el codo. (7 veces)\n• Brazos a los costados: Lo mismo con los brazos abiertos a los lados. (7 veces)\n• Girar el antebrazo: Palmas arriba (INHALO) y abajo (EXHALO), con los codos quietos. (7 veces)\n• Brazos sueltos: Sacudí suave las manos y quedate quieto. (20 segundos)\n\nBeneficios:\n• Flexo-extensión del codo y giro del antebrazo.\n• Bíceps, tríceps, pronadores y supinadores.\n• Prepara el apoyo en brazos y enseña a no trabar el codo.\n\nContraindicaciones:\n• Epicondilitis (codo de tenista) o epitrocleítis aguda.\n• Fractura o cirugía reciente.\n• Si tu codo se pasa de recto, no lo trabes al estirar.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb06", "titulo": "Kriya articular de muñecas y manos", "tipo": "Kriya articular", "img": "kriyas/06-munecas-manos.jpg", "texto": "Manibandha · Natha Yoga · 7 repeticiones\n\nPasos:\n• Flexión y extensión: INHALO la mano sube, dedos al techo. EXHALO la mano baja. (7 veces)\n• De lado a lado: Palmas abajo: la mano va hacia el pulgar y hacia el meñique. (7 veces)\n• Círculos: Puños suaves, círculos hacia afuera y hacia adentro. (7 por sentido)\n• Abrir y cerrar: INHALO dedos bien abiertos. EXHALO puño con el pulgar afuera. (7 veces)\n• Dedo por dedo: Cada dedo toca la yema del pulgar, ida y vuelta. (7 recorridos)\n• Manos quietas: Sacudí las manos y dejalas quietas sobre los muslos. (20 segundos)\n\nBeneficios:\n• Lubrica la muñeca y las articulaciones de los dedos.\n• Flexores y extensores del antebrazo.\n• Compensa teclado y celular; prepara el apoyo en las manos.\n• Las manos tienen una gran representación en el cerebro: moverlas con atención despierta la percepción.\n\nContraindicaciones:\n• Túnel carpiano, tendinitis de De Quervain.\n• Artritis reumatoidea en brote.\n• Fractura reciente. Rango corto y sin peso.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb07", "titulo": "Kriya articular de columna", "tipo": "Kriya articular", "img": "kriyas/07-columna.jpg", "texto": "Natha Yoga · kriya articular (sodhana kriya) · 7 repeticiones\n\nPasos:\n• De pie: Pies al ancho de las caderas, rodillas sin trabar. (3 respiraciones)\n• Flexión de pie: INHALO brazos arriba. EXHALO bajás con rodillas flexionadas. INHALO subís desenrollando. (7 veces)\n• Manos en las rodillas: EXHALO espalda redonda, mentón al pecho. INHALO pecho abierto, la mirada sube. (7 veces)\n• Sentado, adelante y atrás: EXHALO te inclinás hacia los pies sin forzar. INHALO te reclinás con las manos atrás, pecho abierto. (7 veces)\n\nBeneficios:\n• Flexo-extensión de lumbares y dorsales; los discos se nutren con el movimiento.\n• Cadena posterior y abdomen.\n• Prepara las posturas madre de la vinyasa básica.\n• Moviliza el diafragma y masajea las vísceras.\n• Eje de sushumna nadi.\n\nContraindicaciones:\n• Hernia de disco lumbar: bajá solo hasta la mitad.\n• Espondilolistesis u osteoporosis: evitá la flexión profunda.\n• Hipertensión o glaucoma: no dejes la cabeza abajo.\n• Embarazo avanzado.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Sthira sukham āsanam»: la postura es firme y agradable. — Patañjali, Yoga Sutras II.46"},
    {"id": "kb08", "titulo": "Kriya articular de caderas", "tipo": "Kriya articular", "img": "kriyas/08-caderas.jpg", "texto": "Natha Yoga · kriya articular (sodhana kriya) · 7 repeticiones\n\nPasos:\n• Manos en la cintura: De pie, pies al ancho de las caderas, manos en la cintura. (3 respiraciones)\n• Pelvis y círculos: INHALO la pelvis va adelante. EXHALO va atrás. Después círculos amplios. (7 · 7 por sentido)\n• Pierna atrás y adelante: INHALO la pierna va atrás. EXHALO va adelante. Mano en la pared si hace falta. (7 por pierna)\n• Pierna al costado: INHALO la pierna se abre. EXHALO cruza por delante de la otra. (7 por pierna)\n• Rodilla arriba, abrir: La rodilla sube, se abre hacia afuera y vuelve al centro. (7 por pierna)\n• Mariposa: Plantas juntas: las rodillas suben y bajan suave. (7 veces)\n• Sentado, pierna: Una pierna estirada, la otra flexionada; la pierna dibuja círculos. (7 por pierna)\n• Acostado, piernas en V: Piernas arriba. EXHALO se abren. INHALO se cierran. (7 veces)\n\nBeneficios:\n• Flexión, extensión, apertura, cierre y rotaciones de cadera.\n• Psoas, glúteos, aductores e isquiotibiales.\n• Una cadera libre protege la zona lumbar.\n• Entrena el equilibrio sobre una pierna.\n• Zona de svadhisthana chakra.\n\nContraindicaciones:\n• Prótesis de cadera: no cruces la pierna ni hagas rotación interna sin permiso.\n• Artrosis de cadera avanzada, pubalgia.\n• Embarazo: la fase 8 solo en el 1.er trimestre.\n• Poco equilibrio: mano en la pared.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb09", "titulo": "Kriya articular de rodillas", "tipo": "Kriya articular", "img": "kriyas/09-rodillas.jpg", "texto": "Natha Yoga · kriya articular (sodhana kriya) · 7 repeticiones\n\nPasos:\n• Flexión y extensión: Manos en las rodillas. EXHALO flexionás y bajás hasta donde llegues. INHALO subís sin trabar. (7 veces)\n• Círculos de rodillas: Pies juntos, manos en las rodillas: círculos suaves. (7 por sentido)\n• Rodilla arriba: EXHALO la rodilla sube. INHALO la pierna se estira al frente. (7 por pierna)\n• Acostado, bicicleta: Boca arriba, una pierna arriba y la otra doblada; alternás. (7 por pierna)\n• Rodilla al pecho: EXHALO abrazás la rodilla contra el pecho. INHALO estirás. (7 por pierna)\n• Acostado: Piernas largas, quieto. Observá calor y peso. (20 segundos)\n\nBeneficios:\n• Flexo-extensión de rodilla. El cartílago se nutre del líquido sinovial cuando la articulación se carga y descarga.\n• Cuádriceps, isquiotibiales y gemelos.\n• Primero con peso, después sin peso: de lo simple a lo complejo.\n• Bombeo de retorno venoso de las piernas.\n• Zona de muladhara chakra.\n\nContraindicaciones:\n• Lesión de menisco o ligamentos, prótesis de rodilla.\n• Artrosis avanzada: sin cuclillas profundas.\n• Cirugía reciente. Círculos siempre suaves.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Nada grande se produce de repente, ni siquiera la uva o el higo.» — Epicteto, Disertaciones I.15"},
    {"id": "kb10", "titulo": "Kriya articular de tobillos y pies", "tipo": "Kriya articular", "img": "kriyas/10-tobillos-pies.jpg", "texto": "Natha Yoga · kriya articular · 7 repeticiones\n\nPasos:\n• Dedos: INHALO los dedos se abren hacia vos. EXHALO se cierran hacia abajo. (7 veces)\n• Flexión y extensión: INHALO puntas hacia vos. EXHALO puntas lejos. (7 veces)\n• Círculos de tobillo: Círculos lentos hacia afuera y hacia adentro. (7 por sentido)\n• Puntas y talones: INHALO subís en puntas. EXHALO bajás. Mano en la pared si hace falta. (7 veces)\n\nBeneficios:\n• Tobillo y articulaciones de los dedos.\n• Gemelos, sóleo, tibial y músculos de la planta.\n• El pie es la base del equilibrio y de las posturas de pie.\n• La pantorrilla es el «segundo corazón»: empuja la sangre hacia arriba.\n• Contacto con la tierra: muladhara.\n\nContraindicaciones:\n• Esguince reciente.\n• Fascitis plantar aguda, gota en brote.\n• Várices con dolor o trombosis.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Sea joven, viejo o enfermo: con la práctica constante se alcanza el éxito.» — Hatha Yoga Pradipika I.64"},
    {"id": "kb11", "titulo": "Kriya muscular de cuello", "tipo": "Kriya muscular", "img": "kriyas/11-cuello-isometricos.jpg", "texto": "Natha Yoga · tonificación isométrica · 3 rondas\n\nPasos:\n• Frente: Palma en la frente. EXHALO la cabeza empuja y la mano resiste, sin moverse. INHALO soltás. (7 segundos)\n• Nuca: Manos detrás de la cabeza. EXHALO la cabeza empuja atrás. INHALO soltás. (7 segundos)\n• Costados: Palma en la sien. EXHALO empujás. INHALO soltás. Después el otro lado. (7 seg por lado)\n• Elongación: Mentón al pecho y después cada oreja a su hombro. Fuerza siempre al 30-40 %. (3 respiraciones)\n\nBeneficios:\n• Fortalece flexores, extensores y laterales del cuello sin mover las vértebras.\n• Un cuello fuerte sostiene mejor la cabeza y se protege en las invertidas.\n• Calor y riego local sin carga articular.\n\nContraindicaciones:\n• Hernia cervical en fase aguda, cirugía cervical.\n• Hipertensión: no retengas el aire, contá en voz baja.\n• Pará si aparece dolor de cabeza.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Reclama tu derecho sobre ti mismo.» — Séneca, Cartas a Lucilio 1.1"},
    {"id": "kb12", "titulo": "Kriya muscular de brazos y hombros", "tipo": "Kriya muscular", "img": "kriyas/12-brazos-hombros.jpg", "texto": "Natha Yoga · tonificación · 3 rondas\n\nPasos:\n• Palmas que empujan: EXHALO las palmas se empujan con fuerza pareja. INHALO aflojás sin separarlas. (7 seg · 3 rondas)\n• Dedos que tiran: Dedos enganchados delante del pecho. EXHALO tirás hacia afuera. INHALO aflojás. (7 seg · 3 rondas)\n• Brazos en cruz: Brazos a la altura de los hombros, círculos chiquitos con las manos. (7 adelante · 7 atrás)\n• Elongación: Manos tomadas detrás, pecho abierto. Después cada brazo cruza delante del pecho. (3 respiraciones)\n\nBeneficios:\n• Pectorales, deltoides, romboides, bíceps y tríceps.\n• Prepara las posturas de apoyo en brazos.\n• Sube la temperatura de forma progresiva y ayuda al retorno linfático.\n• Zona de anahata chakra.\n\nContraindicaciones:\n• Lesión del manguito rotador o luxación de hombro.\n• Hipertensión: no retengas el aire.\n• Epicondilitis aguda.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb13", "titulo": "Kriya muscular del tronco", "tipo": "Kriya muscular", "img": "kriyas/13-tronco.jpg", "texto": "Natha Yoga · mixto: tonificación y elongación · 7 ciclos\n\nPasos:\n• Recogido: Rodillas flexionadas, tronco adelante, espalda redonda, brazos colgando. EXHALO. ()\n• Espalda larga: INHALO la espalda se estira recta y los brazos van al frente. Sostené: es la tonificación. (3 respiraciones)\n• Cerrar y abrir: EXHALO los puños vienen al pecho. INHALO los brazos se abren atrás y el pecho se abre. (7 ciclos)\n• Elongación: Colgá el tronco adelante con rodillas flexionadas y subí desenrollando. (3 respiraciones)\n\nBeneficios:\n• Erectores de la columna, dorsales, romboides, glúteos y cuádriceps.\n• Enseña a cargar con la espalda larga y las piernas.\n• Mueve grandes grupos musculares: sube rápido la temperatura.\n\nContraindicaciones:\n• Hernia de disco lumbar o lumbalgia aguda.\n• Hipertensión o glaucoma: no sostengas la cabeza abajo.\n• Variante suave: sin sostén en la fase 2, manos en los muslos.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Lo que se interpone en el camino se convierte en el camino.» — Marco Aurelio, Meditaciones V.20"},
    {"id": "kb14", "titulo": "Kriya muscular del abdomen", "tipo": "Kriya muscular", "img": "kriyas/14-abdomen.jpg", "texto": "Natha Yoga · tonificación · 7 ciclos\n\nPasos:\n• Rodillas al pecho: Boca arriba. EXHALO abrazás las rodillas contra el pecho. ()\n• Piernas en el aire: EXHALO estirás las piernas juntas a 30-45° y sostenés. Si la lumbar se despega, subí las piernas. (3 respiraciones · 7 ciclos)\n• Elongación: Brazos estirados atrás de la cabeza, piernas largas. Después rodillas al pecho. (3 respiraciones)\n\nBeneficios:\n• Recto abdominal, transverso, psoas y cuádriceps.\n• Un abdomen firme es la faja natural de la columna lumbar.\n• El Natha Yoga lo usa como base de las kriyas de órganos (sistema digestivo).\n• Zona de manipura chakra.\n\nContraindicaciones:\n• Hernia abdominal o inguinal, diástasis.\n• Posparto reciente, cirugía abdominal o embarazo.\n• Hernia de disco lumbar, hipertensión.\n• Variante suave: una pierna por vez, la otra apoyada.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb15", "titulo": "Kriya muscular de los laterales", "tipo": "Kriya muscular", "img": "kriyas/15-laterales.jpg", "texto": "Natha Yoga · mixto: un costado tonifica, el otro elonga\n\nPasos:\n• Manos en la nuca: INHALO al centro. EXHALO inclinación lateral. La pelvis no se mueve. (7 por lado)\n• Brazos arriba: Brazos arriba, manos tomadas. EXHALO inclinación. INHALO al centro. (7 por lado)\n• Brazo arriba y al costado: Un brazo arriba, el otro al costado. EXHALO te inclinás hacia el brazo de abajo. (7 por lado)\n• Pies juntos: Repetí las tres fases con los pies juntos. El tronco no se adelanta ni gira. (7 por lado)\n\nBeneficios:\n• Oblicuos, cuadrado lumbar, dorsal ancho e intercostales.\n• Lateraliza la columna, un plano poco usado en la vida diaria.\n• Abre un pulmón por vez.\n\nContraindicaciones:\n• Hernia de disco.\n• Escoliosis marcada: practicá con guía.\n• Cirugía abdominal o costal reciente.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Somos miembros de un gran cuerpo.» — Séneca, Cartas a Lucilio 95.52"},
    {"id": "kb16", "titulo": "Kriya muscular de piernas", "tipo": "Kriya muscular", "img": "kriyas/16-piernas.jpg", "texto": "Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• Silla: EXHALO flexionás como para sentarte, brazos al frente, y sostenés. INHALO subís. (3 respiraciones · 7 veces)\n• Pierna al frente: EXHALO la pierna se eleva al frente y se sostiene. INHALO baja. (3 respiraciones · 7 por pierna)\n• Elongación: Tomá el pie detrás de la cola. Después inclinación adelante con rodillas apenas flexionadas. (3 respiraciones)\n\nBeneficios:\n• Cuádriceps, glúteos, isquiotibiales y psoas.\n• Piernas fuertes protegen las rodillas y sostienen la columna.\n• Son los músculos más grandes: acá más sube el pulso y la temperatura.\n• Muladhara, la raíz.\n\nContraindicaciones:\n• Lesión de rodilla o menisco: silla hasta 45°, sin dolor.\n• Prótesis de cadera.\n• Poco equilibrio: mano en la pared.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo."},
    {"id": "kb17", "titulo": "Kriya muscular de pantorrillas", "tipo": "Kriya muscular", "img": "kriyas/17-pantorrillas-pies.jpg", "texto": "Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• En puntas: EXHALO subís en puntas, peso en el dedo gordo, y sostenés. INHALO bajás sin golpear el talón. (3 respiraciones · 7 veces)\n• Rodillas flexionadas: Igual, con las rodillas flexionadas. (7 veces)\n• Elongación en la pared: Manos en la pared, un pie atrás con el talón apoyado y la pierna estirada. (3 respiraciones por lado)\n\nBeneficios:\n• Gemelos, sóleo y músculos de la planta.\n• Tobillos fuertes: menos esguinces y mejor equilibrio.\n• El «segundo corazón»: cada contracción empuja sangre y linfa hacia arriba.\n\nContraindicaciones:\n• Tendinitis de Aquiles.\n• Fascitis plantar aguda, esguince reciente.\n• Trombosis o várices con dolor.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Quien ve a todos los seres en sí mismo ya no siente aversión.» — Isha Upanishad 6"},
    {"id": "kb18", "titulo": "Kriya articular de columna en 4 apoyos", "tipo": "Kriya articular", "img": "kriyas/18-columna-cuadrupedia.jpg", "texto": "Natha Yoga · movilidad articular · 7 ciclos\n\nPasos:\n• Mesa: Manos bajo los hombros, rodillas bajo las caderas. Primero estabilizás: abdomen activo, cuello largo. (3 respiraciones)\n• Gato y vaca: INHALO abrís el pecho y la mirada sube. EXHALO redondeás la espalda desde el coxis hasta la nuca. (7 ciclos)\n• Círculos de costillas: Círculos lentos con el tronco. INHALO cuando el pecho se abre, EXHALO cuando se cierra. (7 por sentido)\n• Omóplatos: Brazos firmes. EXHALO empujás el piso y separás omóplatos. INHALO los juntás. (7 ciclos)\n• Postura del niño: Glúteos a los talones, frente al piso, brazos sueltos. Respirás en la espalda. (3 respiraciones)\n\nBeneficios:\n• Moviliza toda la columna en flexión y extensión sin carga del peso del cuerpo.\n• Lubrica las articulaciones de las vértebras y despierta la musculatura profunda de la espalda.\n• Coordina respiración y movimiento: calma el sistema nervioso.\n• Hombros y escápulas ganan estabilidad.\n\nContraindicaciones:\n• Dolor de muñecas o túnel carpiano: apoyá puños o antebrazos.\n• Lesión de rodillas: poné una manta doblada debajo.\n• Hernia discal aguda: movimientos chicos y sin dolor.\n• Embarazo avanzado: no hundas la panza en la vaca.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«La postura es firme y cómoda.» — Patañjali, Yoga Sutras 2.46"},
    {"id": "kb19", "titulo": "Kriya articular de torsión de columna", "tipo": "Kriya articular", "img": "kriyas/19-torsiones-de-pie.jpg", "texto": "Natha Yoga · movilidad articular de pie · 7 por lado\n\nPasos:\n• Brazos en cruz: Pies firmes, caderas al frente. EXHALO girás el tronco a un lado. INHALO volvés al centro. Alternás. (7 por lado)\n• Brazos que abrazan: Giro más suelto: los brazos abrazan el cuerpo. EXHALO en cada giro, la mirada acompaña. (7 por lado)\n• Palmera con giro: Manos tomadas arriba. INHALO te estirás. EXHALO girás sin perder la altura. INHALO al centro. (7 por lado)\n• Apertura de pecho: Manos en la nuca, codos abiertos. INHALO abrís el pecho suave, sin aplastar la zona lumbar. (3 respiraciones)\n\nBeneficios:\n• Rotación de toda la columna, sobre todo la zona dorsal.\n• Despierta oblicuos y músculos profundos de la espalda.\n• Ayuda a soltar la rigidez de estar mucho tiempo sentado.\n• Coordina giro y respiración: la exhalación ayuda a ganar rango.\n\nContraindicaciones:\n• Hernia discal o cirugía de columna: giros mínimos y lentos.\n• Osteoporosis: sin rebote ni fuerza al final del giro.\n• Embarazo: girá solo desde los hombros.\n• Si sentís mareo, bajá los brazos y frená.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Sabé que el alma es el dueño del carro y el cuerpo es el carro.» — Katha Upanishad 1.3.3"},
    {"id": "kb20", "titulo": "Kriya articular de caderas acostado", "tipo": "Kriya articular", "img": "kriyas/20-caderas-acostado.jpg", "texto": "Natha Yoga · movilidad articular en el piso · 7 ciclos\n\nPasos:\n• Rotación de caderas: Rodillas al pecho, manos en las rodillas. Círculos lentos. EXHALO cuando las rodillas se acercan al pecho. (7 por sentido)\n• Gato y vaca acostado: Pies apoyados. INHALO arqueás suave la zona lumbar. EXHALO la apoyás contra el piso. (7 ciclos)\n• Mecerse: Abrazás las rodillas y rodás sobre la espalda redonda. EXHALO hacia atrás, INHALO volvés. (7 balanceos)\n• Descanso de costado: Te ponés de costado, rodillas recogidas, y te quedás sintiendo las caderas. (3 respiraciones)\n\nBeneficios:\n• Moviliza la articulación de la cadera en todos sus ejes sin peso.\n• Relaja la zona lumbar y el sacro.\n• Masajea la musculatura de la espalda al mecerse.\n• Ideal para empezar la clase o para quien tiene rigidez matinal.\n\nContraindicaciones:\n• Prótesis de cadera: sin cruzar la línea media ni flexionar más de 90°.\n• Osteoporosis o lesión de columna: no te mezas.\n• Embarazo desde el segundo trimestre: evitá estar mucho boca arriba.\n• Lesión cervical: no levantes la cabeza al mecerte.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«En ningún lugar se retira el ser humano con más tranquilidad que en su propia alma.» — Marco Aurelio, Meditaciones 4.3"},
    {"id": "kb21", "titulo": "Kriya articular en silla", "tipo": "Kriya articular", "img": "kriyas/21-en-silla.jpg", "texto": "Natha Yoga · para adultos mayores o quien no baja al piso · 7 ciclos\n\nPasos:\n• Cuello: Espalda despegada del respaldo. Semicírculos lentos de oreja a oreja pasando por el pecho. EXHALO al bajar. (7 ciclos)\n• Hombros: Dedos en los hombros, círculos con los codos. INHALO subiendo, EXHALO bajando. (7 por sentido)\n• Torsión: INHALO crecés. EXHALO girás tomando el respaldo. INHALO al centro. (7 por lado)\n• Inclinación lateral: INHALO subís un brazo. EXHALO inclinás hacia el otro lado. INHALO volvés. (7 por lado)\n• Tobillos: Pierna estirada adelante. EXHALO puntas hacia vos, INHALO puntas lejos. (7 por pie)\n• Gato y vaca en silla: Manos en las rodillas. INHALO abrís el pecho. EXHALO redondeás. (7 ciclos)\n\nBeneficios:\n• Toda la serie articular sin necesidad de bajar al piso.\n• Mantiene el rango de movimiento de cuello, hombros, columna y tobillos.\n• Mejora la circulación de las piernas en quien está mucho tiempo sentado.\n• Segura para adultos mayores y para trabajar en la oficina.\n\nContraindicaciones:\n• Usá una silla firme, sin ruedas, apoyada contra la pared.\n• Mareos o vértigo: cuello en movimientos chicos y ojos abiertos.\n• Artrosis cervical: sin llevar la cabeza atrás.\n• Prótesis de cadera: no cruces las piernas en la torsión.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Un viaje de mil li comienza bajo tus pies.» — Lao Tse, Tao Te Ching 64"},
    {"id": "kb22", "titulo": "Kriya muscular de glúteos y piernas", "tipo": "Kriya muscular", "img": "kriyas/22-gluteos-piernas.jpg", "texto": "Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• Puente a la pared: Pies en la pared, brazos al costado. EXHALO subís la cadera vértebra por vértebra. INHALO bajás. (7 repeticiones)\n• Pierna arriba: Una rodilla flexionada. EXHALO subís la otra pierna estirada. INHALO bajás sin tocar el piso. (7 por pierna)\n• Rodilla a la nariz: En 4 apoyos. INHALO la pierna va atrás y arriba. EXHALO la rodilla viene a la nariz, espalda redonda. (7 por pierna)\n• Elongación: Después de tonificar, elongás: pierna arriba y después la rodilla al pecho. (3 respiraciones)\n\nBeneficios:\n• Glúteos, isquiotibiales, cuádriceps y abdomen.\n• Glúteos fuertes protegen la zona lumbar y las rodillas.\n• Mejora el retorno venoso de las piernas.\n• Prepara las posturas de pie y de equilibrio.\n\nContraindicaciones:\n• Lesión lumbar aguda: puente bajo y sin forzar.\n• Hipertensión: no retengas el aire.\n• Lesión de rodillas: en 4 apoyos, manta debajo.\n• Cirugía abdominal reciente.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«El yoga es destreza en la acción.» — Bhagavad Gita 2.50"},
    {"id": "kb23", "titulo": "Kriya muscular de espalda boca abajo", "tipo": "Kriya muscular", "img": "kriyas/23-espalda-boca-abajo.jpg", "texto": "Natha Yoga · tonificación de la cadena posterior · 7 ciclos\n\nPasos:\n• Esfinge: Antebrazos en el piso, codos bajo los hombros. Primero estabilizás. INHALO subís el pecho y te quedás respirando. (3 rondas · 3 resp.)\n• Cobra con brazos: INHALO elevás el pecho y estirás los brazos adelante. EXHALO llevás los codos atrás y bajás. (7 ciclos)\n• Langosta con brazos: INHALO subís pecho y piernas, los brazos se abren. EXHALO apoyás todo. (7 ciclos)\n• Postura del niño: Después de tonificar, elongás la misma cadena: glúteos a los talones, frente al piso. (3 respiraciones)\n\nBeneficios:\n• Fortalece erectores de la columna, glúteos y la espalda alta.\n• Corrige la postura encorvada y abre el pecho.\n• Prepara las flexiones hacia atrás.\n• Zona de anahata y manipura chakra.\n\nContraindicaciones:\n• Embarazo: no te acuestes boca abajo.\n• Hernia discal o espondilolistesis: solo la esfinge, baja.\n• Cirugía abdominal reciente.\n• Hipertensión: subí poco y no retengas el aire.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«La práctica se afirma cuando se cultiva por largo tiempo, sin interrupción y con devoción.» — Patañjali, Yoga Sutras 1.14"},
    {"id": "kb24", "titulo": "Kriya muscular de laterales (oblicuos)", "tipo": "Kriya muscular", "img": "kriyas/24-core-lateral.jpg", "texto": "Natha Yoga · tonificación y elongación · 7 por lado\n\nPasos:\n• Círculos de tronco: Preparación. Sentado, círculos con el tronco. INHALO hacia adelante, EXHALO hacia atrás. (7 por sentido)\n• Plancha lateral con rodilla: Rodilla de abajo apoyada. Estabilizás. INHALO brazo arriba. EXHALO rodilla de arriba al codo. (7 por lado)\n• Inclinación lateral: Después de tonificar, elongás: un brazo arriba, EXHALO inclinás. Después el otro lado. (3 resp. por lado)\n\nBeneficios:\n• Oblicuos, cuadrado lumbar y serrato.\n• Estabiliza la cintura y protege la zona lumbar en los giros.\n• Fortalece hombros y muñecas de apoyo.\n• Mejora el equilibrio lateral.\n\nContraindicaciones:\n• Lesión de hombro o muñeca: apoyá el antebrazo.\n• Hernia abdominal o diástasis: no hagas el encogimiento.\n• Embarazo.\n• Hipertensión: no retengas el aire.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Ecuanimidad se llama yoga.» — Bhagavad Gita 2.48"},
    {"id": "kb25", "titulo": "Kriya muscular de caderas de costado", "tipo": "Kriya muscular", "img": "kriyas/25-piernas-de-costado.jpg", "texto": "Natha Yoga · tonificación de abductores y aductores · 7 repeticiones\n\nPasos:\n• Círculos de pierna: Acostado de costado, cabeza en la mano. Estabilizás la cadera. EXHALO subís la pierna y hacés círculos chicos. (7 por sentido)\n• Patada adelante: EXHALO llevás la pierna adelante con fuerza. INHALO vuelve atrás. Después el otro lado. (7 por lado)\n• Rodillas de lado a lado: Sentado, pies separados. Dejás caer las rodillas a un lado y al otro, suave. (7 por lado)\n\nBeneficios:\n• Glúteo medio, abductores y aductores.\n• Estabiliza la pelvis al caminar y en las posturas de equilibrio.\n• Protege rodillas y cadera.\n• Mejora el rango de rotación de la cadera.\n\nContraindicaciones:\n• Prótesis de cadera: sin círculos grandes ni cruzar la línea media.\n• Bursitis de cadera: poné una manta debajo.\n• Dolor de hombro: apoyá la cabeza en el brazo estirado.\n• Embarazo avanzado: hacelo con almohadón entre las rodillas.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Nos volvemos constructores construyendo y citaristas tocando la cítara.» — Aristóteles, Ética a Nicómaco II.1"},
    {"id": "kb26", "titulo": "Kriyas cardiorrespiratorias", "tipo": "Kriya cardiorrespiratoria", "img": "kriyas/26-cardiorrespiratorias.jpg", "texto": "Natha Yoga · bastrika con el tórax · 7 ciclos cada una\n\nPasos:\n• Brazos cruzados: Brazos cruzados abajo, suben y se abren. INHALO fuerte al abrir. EXHALO fuerte al cruzar. Sonido por la nariz, sin ujjayi. (7 ciclos)\n• Flexión con exhalación: INHALO abrís el pecho juntando omóplatos. EXHALO fuerte por la boca, te plegás adelante con rodillas flexionadas. (7 ciclos)\n• Laterales: Inclinación lateral INHALANDO con fuerza, volvés al centro exhalando. Alternás los lados. (7 por lado)\n• Observar: Te sentás sobre los talones, quieto. Dejás que el pulso y la respiración vuelvan solos. (1 minuto)\n\nBeneficios:\n• Activa el corazón y la respiración: calienta todo el cuerpo.\n• Moviliza las costillas y el diafragma; amplía la capacidad respiratoria.\n• Oxigena y despierta: buena al comienzo de la clase.\n• En el lenguaje del yoga, estimula la circulación de prana.\n\nContraindicaciones:\n• Hipertensión no controlada o problemas cardíacos.\n• Embarazo: sin respiración forzada.\n• Epilepsia, glaucoma o desprendimiento de retina: no bajes la cabeza con fuerza.\n• Hernia abdominal o de hiato. Si hay mareo, pará y respirá normal.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Cuando la respiración se mueve, la mente se mueve; cuando la respiración está quieta, la mente está quieta.» — Hatha Yoga Pradipika 2.2"},
    {"id": "kb27", "titulo": "Kriya abdominal suave (zona digestiva)", "tipo": "Kriya abdominal", "img": "kriyas/27-abdomen-digestion.jpg", "texto": "Natha Yoga · movilidad y masaje abdominal · 7 ciclos\n\nPasos:\n• Rodillas al pecho: Manos en las rodillas. EXHALO las traés al pecho. INHALO las alejás con los brazos estirados. (7 ciclos)\n• Una pierna por vez: EXHALO abrazás una rodilla al pecho. INHALO estirás esa pierna arriba. Alternás. (7 por pierna)\n• Liberación del aire: Piernas arriba. EXHALO abrazás las dos rodillas y apretás suave el abdomen. INHALO soltás. (7 ciclos)\n• Limpiaparabrisas: Piernas estiradas. Girás los pies hacia adentro y hacia afuera, suelto. (7 ciclos)\n\nBeneficios:\n• Masajea la zona abdominal por la presión de los muslos.\n• Pawanmuktasana significa «postura de liberación del aire».\n• Relaja la zona lumbar y el sacro.\n• En el lenguaje del yoga, trabaja la zona de manipura y apana.\n\nContraindicaciones:\n• Practicá con el estómago vacío.\n• Embarazo, hernia abdominal o cirugía abdominal reciente.\n• Reflujo o hernia de hiato: sin apretar fuerte.\n• Lesión cervical: dejá la cabeza en el piso.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«El yoga no es para quien come demasiado ni para quien no come nada.» — Bhagavad Gita 6.16"},
    {"id": "kb28", "titulo": "Kriya energética de fuelle de pie", "tipo": "Kriya energetica", "img": "kriyas/28-fuelle-de-pie.jpg", "texto": "Udara Shakti Vikasaka · Natha Yoga · 3 rondas\n\nPasos:\n• Fuelle de pie: Pies al ancho de caderas, rodillas sueltas, tórax abierto y quieto. EXHALO fuerte por la nariz metiendo el abdomen. La inhalación entra sola al soltarlo. (21 bombeos)\n• Tronco a 60°: Manos en la cintura, inclinás el tronco con la espalda larga (bisagra de cadera, no de lumbares). Mismo fuelle: la fuerza está en la EXHALACIÓN. (21 bombeos)\n• Tronco a 90°: Tronco paralelo al piso, rodillas apenas flexionadas para cuidar la zona lumbar. Seguís con el fuelle, parejo y sin apurarte. (21 bombeos)\n• Respiración profunda: Subís despacio, vértebra por vértebra. INHALO abriendo los codos, EXHALO cerrándolos. Te quedás sintiendo el abdomen. (3 respiraciones)\n\nBeneficios:\n• Tonifica el transverso y los rectos del abdomen, y entrena el diafragma.\n• Masajea los órganos que están detrás de la pared abdominal.\n• Despierta y calienta: buena para empezar la práctica de la mañana.\n• En el lenguaje del yoga, activa el fuego digestivo (agni) en la zona del ombligo.\n\nContraindicaciones:\n• Hipertensión, problemas cardíacos o epilepsia.\n• Embarazo, menstruación o cirugía abdominal reciente.\n• Hernia abdominal o de hiato, úlcera.\n• Estómago lleno: hacela 3 horas después de comer. Si hay mareo, pará.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Tapas, svadhyaya e ishvara pranidhana constituyen el kriya yoga.» — Patañjali, Yoga Sutras 2.1"},
    {"id": "kb29", "titulo": "Kriya energética del leñador", "tipo": "Kriya energetica", "img": "kriyas/29-lenador.jpg", "texto": "Kashtha Takshanasana · Natha Yoga · 7 repeticiones\n\nPasos:\n• Leñador de pie: Pies más anchos que las caderas, manos tomadas. INHALO subís los brazos. EXHALO por la boca bajando como si partieras un tronco: flexionás rodillas y cadera juntas, la espalda no se dobla sola. (7 repeticiones)\n• Leñador acostado: Rodillas flexionadas, manos tomadas. INHALO llevás los brazos atrás, al piso. EXHALO los traés a las rodillas despegando apenas la cabeza. (7 repeticiones)\n• Postura del niño: Glúteos a los talones, frente al piso. Respirás tranquilo y sentís el calor en el cuerpo. (3 respiraciones)\n\nBeneficios:\n• Activa en cadena piernas, glúteos, espalda, hombros y abdomen.\n• Enseña la bisagra de cadera: la base para levantar peso sin cargar la zona lumbar.\n• Descarga tensión acumulada con la exhalación fuerte.\n• En el lenguaje del yoga, es una kriya que despierta y pone en movimiento el prana.\n\nContraindicaciones:\n• Lesión lumbar o hernia de disco: rango corto y sin golpe.\n• Hipertensión, glaucoma o vértigo: no bajes la cabeza por debajo del corazón.\n• Lesión de hombros: brazos solo hasta la altura de la cara.\n• Embarazo: hacé solo la versión de pie, suave.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«El yoga destruye el dolor de quien es moderado en el comer, el descanso, la acción, el sueño y la vigilia.» — Bhagavad Gita 6.17"},
    {"id": "kb30", "titulo": "Kriya energética de respiraciones solares", "tipo": "Kriya energetica", "img": "kriyas/30-respiraciones-solares.jpg", "texto": "Natha Yoga · movimiento con respiración · 7 ciclos\n\nPasos:\n• Saludo con los brazos: De pie, firmes. Manos juntas al pecho. INHALO abrís los brazos en cruz. EXHALO volvés las manos al pecho. (7 ciclos)\n• Sentado con brazos en cactus: Columna larga. INHALO abrís los codos en cactus o subís los brazos. EXHALO manos al pecho. El pecho se abre al inhalar y se cierra al exhalar. (7 ciclos)\n• Respiraciones dinámicas: EXHALO con las manos al pecho. INHALO estirás los brazos adelante, al costado o arriba, alternando en cada ciclo. (7 ciclos)\n• Quietud de pie: Brazos al costado, ojos cerrados. Sentís el cuerpo entero y la respiración que vuelve sola. (1 minuto)\n\nBeneficios:\n• Coordina movimiento y respiración: ordena y calma la mente.\n• Abre el pecho y moviliza hombros y costillas.\n• Mejora la postura de la parte alta de la espalda.\n• En el lenguaje del yoga, carga de prana al comienzo del día.\n\nContraindicaciones:\n• Lesión de hombro: brazos solo hasta donde no duela.\n• Mareos: hacelo sentado y con los ojos abiertos.\n• Hipertensión: respiración sin forzar ni retener.\n• Si aparece hormigueo en las manos, volvé a respirar normal.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Mientras el aire está en el cuerpo, hay vida.» — Hatha Yoga Pradipika 2.3"},
    {"id": "kb31", "titulo": "Kriya energética de respiración en tres tiempos", "tipo": "Kriya energetica", "img": "kriyas/31-respiracion-tres-tiempos.jpg", "texto": "Natha Yoga · respiración de la alegría · 7 ciclos\n\nPasos:\n• Tres inhalaciones: Rodillas sueltas. INHALO un tercio con los brazos al frente, otro tercio en cruz, el último arriba. EXHALO todo por la boca dejándote caer adelante con rodillas flexionadas. (7 ciclos)\n• Círculo de brazos: EXHALO cerrás las manos al pecho. INHALO subís los brazos. EXHALO los bajás por los costados. Sigue la respiración que marca el dibujo. (7 ciclos)\n• Subir despacio: Desde abajo, rodillas flexionadas, subís muy despacio. La cabeza llega última. (3 respiraciones)\n\nBeneficios:\n• Llena las tres zonas de los pulmones: baja, media y alta.\n• Moviliza hombros y columna con ritmo.\n• Levanta el ánimo y despeja el cansancio.\n• En el lenguaje del yoga, mueve el prana desde el centro hacia arriba.\n\nContraindicaciones:\n• Hipertensión, glaucoma o desprendimiento de retina: no bajes la cabeza.\n• Vértigo o mareos: hacela sin caer adelante.\n• Hernia de disco: rodillas bien flexionadas al bajar.\n• Embarazo: solo los brazos, sin flexión.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Lograda la postura, viene el pranayama: la regulación de la inhalación y la exhalación.» — Patañjali, Yoga Sutras 2.49"},
    {"id": "kb32", "titulo": "Kriya energética de la molienda y la cuerda", "tipo": "Kriya energetica", "img": "kriyas/32-molienda-y-cuerda.jpg", "texto": "Chakki Chalanasana y Rajju Karshanasana · Natha Yoga · 7 por lado\n\nPasos:\n• Molienda: Sentado, piernas abiertas, manos entrelazadas con brazos estirados. Círculos amplios con el tronco: EXHALO cuando vas hacia adelante, INHALO cuando volvés atrás. (7 por sentido)\n• Tirar de la cuerda: Piernas juntas y estiradas. INHALO estirás un brazo bien arriba. EXHALO bajás el puño como tirando de una cuerda. Alternás. (7 por brazo)\n• Elongación adelante: EXHALO y estirás los brazos adelante sin forzar, con la espalda larga. (3 respiraciones)\n\nBeneficios:\n• Masajea los órganos abdominales con el movimiento de la cintura.\n• Moviliza caderas, columna lumbar y hombros.\n• Fortalece el abdomen y la espalda baja.\n• En el lenguaje del yoga, es una kriya de órganos que activa la zona del ombligo.\n\nContraindicaciones:\n• Lesión lumbar o hernia de disco: círculos chicos.\n• Embarazo.\n• Cirugía abdominal reciente.\n• Isquiotibiales muy acortados: sentate sobre una manta y flexioná las rodillas.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Lo duro y rígido es compañero de la muerte; lo blando y flexible, compañero de la vida.» — Lao Tse, Tao Te Ching 76"},
    {"id": "kb33", "titulo": "Agni sara kriya (purificación de fuego)", "tipo": "Kriya energetica", "img": "kriyas/33-agni-sara.jpg", "texto": "Shat Karma · Natha Yoga · 3 ciclos\n\nPasos:\n• Postura del jinete: Piernas al ancho de caderas, rodillas flexionadas, tronco apenas inclinado, manos sobre los muslos. Estómago vacío. (Postura base)\n• Uddiyana Bandha: EXHALO todo el aire, la última parte por la boca. Sin aire, hundís el abdomen hacia adentro y arriba, y expandís el tórax sin inhalar. (1 vez por ciclo)\n• Bombeo de fuego: Sin dejar bajar el diafragma, sacás y metés el abdomen como un bombeo. Cuando necesitás aire, soltás el abdomen y la inhalación entra sola. Después se hace sentado. (5 a 10 bombeos)\n• Observar: Respirás normal unas veces entre ciclo y ciclo. Al final te quedás sentado sintiendo la zona del ombligo. (1 minuto)\n\nBeneficios:\n• Según el Natha Yoga, aumenta el fuego gástrico del estómago y el duodeno.\n• Masajea todos los órganos que están detrás de la pared abdominal y ayuda a eliminar impurezas del intestino.\n• En el lenguaje del yoga, funciona como un dínamo en el manipura chakra y estimula samana vayu.\n• Prepara para Nauli Kriya.\n\nContraindicaciones:\n• Embarazo, menstruación o cirugía abdominal reciente.\n• Hipertensión, problemas cardíacos, úlcera o hernia.\n• Nunca con el estómago lleno.\n• Es normal la sensación de falta de aire al principio: no la fuerces y respirá entre ciclos.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Por la práctica de tapas se destruyen las impurezas y se alcanza la perfección del cuerpo y de los sentidos.» — Patañjali, Yoga Sutras 2.43"},
    {"id": "kb34", "titulo": "Kriya articular de hombros en círculo completo", "tipo": "Kriya articular", "img": "kriyas/34-hombros-completo.jpg", "texto": "Purna Bhuja Shakti Vikasaka · Natha Yoga · 7 por sentido\n\nPasos:\n• Un brazo: Brazo estirado y suelto. Círculos grandes: INHALO cuando el brazo sube, EXHALO cuando baja. El otro brazo descansa. (7 por sentido)\n• Los dos brazos: Los dos a la vez, como aspas. El cuello queda largo: los hombros no suben hacia las orejas. (7 por sentido)\n• Brazos que se alternan: Un brazo sube estirado mientras el otro baja. INHALO al subir, EXHALO al cambiar. (7 por lado)\n• Quietud: Brazos sueltos al costado. Sentís el calor y el espacio en las articulaciones. (3 respiraciones)\n\nBeneficios:\n• Lubrica el hombro en todo su rango: flexión, extensión y circunducción.\n• Coordina el movimiento del omóplato con el del brazo (ritmo escápulo-humeral).\n• Suelta la tensión de trapecios y nuca.\n• Prepara las posturas con apoyo de brazos.\n\nContraindicaciones:\n• Luxación o lesión del manguito rotador: círculos chicos y por debajo del hombro.\n• Hombro congelado: solo el rango sin dolor.\n• Hipertensión: brazos arriba poco tiempo.\n• Si hay chasquido con dolor, achicá el círculo.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Mientras se pospone, la vida pasa.» — Séneca, Cartas a Lucilio 1"},
    {"id": "kb35", "titulo": "Kriya articular de manos y dedos", "tipo": "Kriya articular", "img": "kriyas/35-manos-y-dedos.jpg", "texto": "Kara Tala Shakti Vikasaka · Natha Yoga · 7 repeticiones\n\nPasos:\n• Estirar la palma: Brazo estirado, palma hacia afuera. Con la otra mano llevás los dedos hacia atrás. EXHALO al estirar, INHALO al soltar. (7 por mano)\n• Abrir y cerrar: INHALO abrís bien los dedos. EXHALO cerrás el puño con el pulgar afuera. (7 repeticiones)\n• Dedos que bailan: Movés los dedos uno por uno, rápido y suelto, como tocando un piano en el aire. (7 respiraciones)\n• Manos juntas: Juntás las palmas frente al pecho y sentís el calor. (3 respiraciones)\n\nBeneficios:\n• Lubrica muñecas y las articulaciones pequeñas de la mano.\n• Devuelve movilidad a quien usa mucho el teclado o el celular.\n• Mejora la circulación en las manos frías.\n• Prepara el apoyo de manos en el piso.\n\nContraindicaciones:\n• Artritis o artrosis en brote: movimientos lentos y sin fuerza.\n• Túnel carpiano: estirá suave y sin sostener mucho.\n• Fractura o esguince reciente.\n• Si se duerme la mano, sacudila y descansá.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«La bondad suprema es como el agua.» — Lao Tse, Tao Te Ching 8"},
    {"id": "kb36", "titulo": "Kriya articular de pies y dedos", "tipo": "Kriya articular", "img": "kriyas/36-pies-y-dedos.jpg", "texto": "Padanguli Shakti Vikasaka · Natha Yoga · 7 repeticiones\n\nPasos:\n• Levantar los dedos: De pie, peso repartido. Dejás el dedo gordo apoyado y levantás los otros cuatro. Después al revés. (7 repeticiones)\n• Flexión de dedos: Sentado, piernas estiradas. EXHALO doblás los dedos hacia la planta. INHALO los llevás hacia vos. (7 repeticiones)\n• Dedos apoyados: En cuclillas con las rodillas flexionadas y las manos en el piso, apoyás los dedos flexionados y dejás caer el peso de a poco. (3 respiraciones)\n• Plié en puntas: Talones juntos y elevados, rodillas abiertas, brazos en cruz. Bajás y subís un poco sin perder el equilibrio. Si cuesta, apoyá una mano en la pared. (7 repeticiones)\n\nBeneficios:\n• Despierta los músculos pequeños del pie que sostienen el arco.\n• Mejora el equilibrio y la base de las posturas de pie.\n• Moviliza las articulaciones de los dedos, que con el calzado se endurecen.\n• Ayuda a prevenir dolor de planta y juanetes.\n\nContraindicaciones:\n• Juanete inflamado o fascitis en brote: sin cargar peso en los dedos.\n• Lesión de rodilla: el plié con poco rango o sin él.\n• Gota en brote.\n• Mareos: hacé el plié al lado de una pared.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Joven, viejo, muy viejo, enfermo o débil: todos alcanzan el éxito en el yoga con la práctica constante.» — Hatha Yoga Pradipika 1.64"},
    {"id": "kb37", "titulo": "Kriya articular de columna ondulante", "tipo": "Kriya articular", "img": "kriyas/37-columna-ondulante.jpg", "texto": "Natha Yoga · movilidad vértebra por vértebra · 7 ciclos\n\nPasos:\n• Onda de columna: En 4 apoyos. La onda empieza en la pelvis y termina en la cabeza: INHALO abrís el pecho, EXHALO redondeás. Movés una vértebra por vez. (7 ciclos)\n• Cohete: Desde la postura del niño con brazos largos, INHALO te deslizás adelante abriendo el pecho. EXHALO volvés atrás redondeando. (7 ciclos)\n• Postura del niño: Glúteos a los talones, brazos sueltos. Respirás en la espalda. (3 respiraciones)\n\nBeneficios:\n• Lubrica cada segmento de la columna, no solo las zonas que ya se mueven.\n• Despierta los músculos profundos que estabilizan las vértebras.\n• Mejora la conciencia de la postura.\n• Suelta la rigidez de la mañana.\n\nContraindicaciones:\n• Hernia de disco aguda: rango chico.\n• Dolor de muñecas: apoyá los antebrazos.\n• Lesión de rodillas: manta doblada debajo.\n• Embarazo avanzado: no hundas la panza.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«No es posible bañarse dos veces en el mismo río.» — Heráclito, fragmento 91"},
    {"id": "kb38", "titulo": "Kriya articular en cuclillas", "tipo": "Kriya articular", "img": "kriyas/38-cuclillas.jpg", "texto": "Malasana · Natha Yoga · 7 ciclos\n\nPasos:\n• Saludo en cuclillas: Pies separados, talones al piso (o sobre una manta). Manos juntas, codos abren las rodillas. EXHALO estirás los brazos adelante. INHALO volvés. (7 ciclos)\n• Ola de brazos: En cuclillas, una mano en el piso. El otro brazo dibuja una ola grande en el aire, girando el tronco. Después el otro lado. (7 por lado)\n• Postura del niño: Te arrodillás despacio y descansás. (3 respiraciones)\n\nBeneficios:\n• Moviliza a la vez tobillos, rodillas y caderas en flexión profunda.\n• Elonga la zona lumbar y los aductores.\n• Mejora la postura natural para agacharse.\n• En el lenguaje del yoga, trabaja la zona de apana vayu (pelvis).\n\nContraindicaciones:\n• Lesión de meniscos o prótesis de rodilla: no bajes del todo, sentate sobre un bloque.\n• Prótesis de cadera.\n• Embarazo avanzado: solo con apoyo.\n• Várices marcadas: poco tiempo en la postura.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Todo lo que somos es el resultado de lo que hemos pensado.» — Dhammapada 1"},
    {"id": "kb39", "titulo": "Kriya articular de cadera en estocada", "tipo": "Kriya articular", "img": "kriyas/39-cadera-en-estocada.jpg", "texto": "Ashwa Sanchalanasana · Natha Yoga · 7 por lado\n\nPasos:\n• Estocada con rodilla: Manos al piso, rodilla de adelante sobre el tobillo. EXHALO apoyás la rodilla de atrás. INHALO la levantás estirando la pierna. (7 por lado)\n• Pulsos: Pierna de atrás estirada. Bajás y subís la cadera unos centímetros, sin rebote. EXHALO al bajar. (7 por lado)\n• Apertura de ingle: Rodilla de atrás apoyada, manos en la zona lumbar. INHALO abrís el pecho llevando la pelvis adelante, sin aplastar la zona lumbar. (3 respiraciones)\n• Sentado sobre los talones: Te sentás quieto y comparás los dos lados. (3 respiraciones)\n\nBeneficios:\n• Moviliza la cadera en extensión, el movimiento que más se pierde al estar sentado.\n• Elonga el psoas y el cuádriceps de la pierna de atrás.\n• Fortalece glúteo y cuádriceps de la pierna de adelante.\n• Prepara los saludos al sol.\n\nContraindicaciones:\n• Lesión de rodilla: manta debajo, rodilla de adelante nunca pasa la punta del pie.\n• Prótesis de cadera: rango chico.\n• Lumbalgia: abdomen activo, sin hundir la cintura.\n• Hipertensión: no te quedes mucho con la cabeza baja.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Que uno se eleve por sí mismo; que no se degrade a sí mismo.» — Bhagavad Gita 6.5"},
    {"id": "kb40", "titulo": "Kriya muscular de piernas de pie", "tipo": "Kriya muscular", "img": "kriyas/40-piernas-de-pie.jpg", "texto": "Pindala y Jangha Shakti Vikasaka · Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• Sentadilla con brazos: Brazos adelante con los puños cerrados. EXHALO bajás como sentándote en una silla, peso en los talones. INHALO subís. (7 repeticiones)\n• Saltos abriendo piernas: INHALO saltás abriendo piernas y subiendo los brazos. EXHALO volvés. Caés con las rodillas blandas. Sin saltar: das un paso al costado. (7 repeticiones)\n• Elongar el cuádriceps: Después de tonificar, elongás: tomás el pie y llevás el talón al glúteo, rodillas juntas. (3 resp. por pierna)\n\nBeneficios:\n• Cuádriceps, glúteos y pantorrillas.\n• Los saltos cargan el hueso de forma segura y estimulan la densidad ósea.\n• Calienta el cuerpo rápido y activa la circulación de las piernas.\n• Mejora la fuerza para levantarse y subir escaleras.\n\nContraindicaciones:\n• Lesión de rodilla o tobillo: sentadilla corta y sin saltos.\n• Osteoporosis avanzada o prolapso: sin saltos.\n• Hipertensión o cardiopatía: ritmo lento.\n• Embarazo: solo la sentadilla con apoyo.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Mente sana en cuerpo sano.» — Juvenal, Sátira 10"},
    {"id": "kb41", "titulo": "Kriya muscular de brazos", "tipo": "Kriya muscular", "img": "kriyas/41-brazos.jpg", "texto": "Bhuja Bandha Shakti Vikasaka · Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• Puños que empujan: Codos pegados al cuerpo, puños al frente del pecho. EXHALO estirás los brazos con fuerza hacia adelante. INHALO volvés tensando como si tiraras de algo. (7 repeticiones)\n• Flexiones en la pared: Manos en la pared a la altura del pecho, cuerpo en una línea. INHALO bajás el pecho a la pared, codos cerca del cuerpo. EXHALO empujás. (7 repeticiones)\n• Empujar las palmas: Isometría: EXHALO empujás una palma adelante como contra un muro, despacio y con fuerza. INHALO la traés. Alternás. (7 por brazo)\n• Elongar el hombro: Después de tonificar, elongás: un brazo cruza el pecho y el otro lo abraza. (3 resp. por lado)\n\nBeneficios:\n• Tríceps, bíceps, pectorales y la parte de adelante del hombro.\n• Prepara los apoyos de brazos (plancha, perro boca abajo) con poca carga.\n• Mejora la estabilidad del omóplato.\n• Fuerza útil para la vida diaria: empujar, cargar, levantarse del piso.\n\nContraindicaciones:\n• Epicondilitis (codo de tenista): sin fuerza máxima.\n• Lesión de hombro o muñeca: flexiones con la pared más cerca.\n• Hipertensión: no retengas el aire en la isometría.\n• Si duele la articulación (no el músculo), pará.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Tu derecho es a la acción, nunca a sus frutos.» — Bhagavad Gita 2.47"},
    {"id": "kb42", "titulo": "Kriya muscular de espalda alta y postura", "tipo": "Kriya muscular", "img": "kriyas/42-espalda-alta.jpg", "texto": "Skandha tatha Bahu Mula Shakti Vikasaka · Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• Hombros arriba y abajo: Mentón suave al pecho, puños cerrados. INHALO subís los hombros a las orejas. EXHALO los bajás con fuerza. (7 repeticiones)\n• Cactus en la pared: Espalda y cabeza en la pared, brazos en cactus. EXHALO bajás los codos como tirando hacia abajo, juntando los omóplatos. INHALO subís. (7 repeticiones)\n• Boca abajo: codos y vuelo: INHALO despegás el pecho con los codos atrás. EXHALO estirás los brazos adelante sin bajar. INHALO codos atrás. Apoyás al final. (7 ciclos)\n• Redondear la espalda alta: Después de tonificar, elongás: manos entrelazadas adelante, separás los omóplatos y bajás la mirada. (3 respiraciones)\n\nBeneficios:\n• Romboides, trapecio medio e inferior, y erectores de la espalda alta.\n• Corrige los hombros adelantados y la cabeza hacia adelante del celular.\n• Abre el pecho y facilita la respiración.\n• Descarga el cuello.\n\nContraindicaciones:\n• Embarazo: no te acuestes boca abajo, hacé solo la pared.\n• Hernia cervical: mentón sin presión.\n• Lesión de hombro: cactus más bajo.\n• Lumbalgia: en el piso, subí poco y con glúteos activos.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Mirá hacia adentro: adentro está la fuente del bien.» — Marco Aurelio, Meditaciones 7.59"},
    {"id": "kb43", "titulo": "Kriya muscular de abdomen profundo", "tipo": "Kriya muscular", "img": "kriyas/43-abdomen-profundo.jpg", "texto": "Natha Yoga · tonificación del centro · 7 por lado\n\nPasos:\n• Toques de pie acostado: Rodillas a 90°, zona lumbar pegada al piso. EXHALO bajás un pie a tocar el piso. INHALO vuelve. Alternás. (7 por pierna)\n• Barca con toques: Sentado, inclinado atrás con la espalda larga. EXHALO levantás los pies. INHALO los apoyás. (7 repeticiones)\n• Plancha con rodilla al codo: Plancha en antebrazos (o con rodillas apoyadas). EXHALO llevás una rodilla al codo contrario. INHALO vuelve. (7 por lado)\n• Estiramiento acostado: Después de tonificar, elongás: brazos atrás, una pierna estirada, y respirás llevando el aire a la panza. (3 respiraciones)\n\nBeneficios:\n• Transverso, oblicuos y rectos: el corsé natural de la columna.\n• Mejora la presión interna del abdomen que protege la zona lumbar.\n• Coordina brazos y piernas desde el centro.\n• Base para todas las posturas de equilibrio.\n\nContraindicaciones:\n• Diástasis abdominal o posparto: solo la primera.\n• Hernia abdominal o cirugía reciente.\n• Lumbalgia: si se despega la cintura, achicá el movimiento.\n• Hipertensión: nunca retengas el aire.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Quien conoce a los otros es sabio; quien se conoce a sí mismo es iluminado.» — Lao Tse, Tao Te Ching 33"},
    {"id": "kb44", "titulo": "Kriya muscular de piernas abiertas", "tipo": "Kriya muscular", "img": "kriyas/44-piernas-abiertas.jpg", "texto": "Utkata Konasana · Natha Yoga · tonificación isométrica · 3 rondas\n\nPasos:\n• Postura del jinete: Pies anchos, puntas un poco hacia afuera. Bajás la cadera, rodillas en la dirección de los pies. Sostenés con la espalda recta. (3 rondas · 3 resp.)\n• Diosa con brazos en cactus: Más profundo, brazos en cactus. EXHALO empujás las rodillas hacia afuera sin mover los pies. INHALO sostenés. (3 rondas · 3 resp.)\n• Mariposa: Después de tonificar, elongás: sentado, plantas juntas, movés las rodillas suave como alas. (7 aleteos)\n\nBeneficios:\n• Glúteos, aductores y cuádriceps en sostén.\n• Da estabilidad a la pelvis y a la rodilla.\n• Construye resistencia y calor sin impacto.\n• Base de las posturas de pie anchas.\n\nContraindicaciones:\n• Lesión de rodilla: menos profundidad.\n• Pubalgia: bajá poco.\n• Prótesis de cadera: apertura moderada.\n• Hipertensión: brazos abajo y sin retener aire.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«La práctica es la única causa del éxito.» — Hatha Yoga Pradipika 1.66"},
    {"id": "kb45", "titulo": "Kriya muscular de la zona pélvica", "tipo": "Kriya muscular", "img": "kriyas/45-zona-pelvica.jpg", "texto": "Mula Bandha · Natha Yoga · tonificación · 7 repeticiones\n\nPasos:\n• Contraer y soltar: Sentado con la columna larga. EXHALO contraés el periné hacia adentro y arriba. INHALO soltás del todo. Soltar es tan importante como contraer. (7 repeticiones)\n• Puente mariposa: Acostado, plantas juntas y rodillas abiertas. EXHALO subís un poco la cadera activando el periné. INHALO bajás. (7 repeticiones)\n• Puente con bloque: Un bloque o almohadón entre los muslos. EXHALO apretás el bloque y subís la cadera. INHALO bajás vértebra por vértebra. (7 repeticiones)\n• Rodillas al pecho: Abrazás las rodillas y soltás toda la pelvis. (3 respiraciones)\n\nBeneficios:\n• Fortalece el suelo pélvico, los aductores y los glúteos.\n• Ayuda a la continencia y a sostener los órganos de la pelvis.\n• Mejora la estabilidad de la zona lumbar y del sacro.\n• En el lenguaje del yoga, mula bandha recoge la energía en el muladhara chakra.\n\nContraindicaciones:\n• Embarazo o posparto: consultá antes con tu médico o kinesiólogo.\n• Cirugía pélvica o de próstata reciente.\n• Dolor pélvico: no contraigas fuerte, priorizá soltar.\n• Lesión cervical: no apoyes peso en el cuello en el puente.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«La postura se domina relajando el esfuerzo y meditando en lo infinito.» — Patañjali, Yoga Sutras 2.47"},
    {"id": "kb46", "titulo": "Kriya de garganta (zona de la tiroides)", "tipo": "Kriya endocrina", "img": "kriyas/46-garganta.jpg", "texto": "Vishuda · Natha Yoga · 7 repeticiones\n\nPasos:\n• Semicírculos de cuello: Semicírculos lentos de hombro a hombro pasando por el pecho. EXHALO al bajar, INHALO al subir. No llevás la cabeza atrás con peso. (7 por lado)\n• Jalandhara Bandha: Sentado, manos en las rodillas. INHALO, retenés con aire y bajás el mentón al esternón alargando la nuca. Antes de soltar el aire, levantás la cabeza y EXHALO. (7 retenciones cortas)\n• León: INHALO por la nariz. EXHALO fuerte por la boca sacando la lengua hacia el mentón, ojos bien abiertos. (7 repeticiones)\n• Observar: Cuello largo, respirás normal y sentís la vibración en la garganta. (3 respiraciones)\n\nBeneficios:\n• Moviliza el cuello y relaja la musculatura de la garganta y la mandíbula.\n• El león suelta tensión de la cara y la lengua.\n• Según el Natha Yoga, vishuda chakra está en la zona de la tiroides y regula su funcionamiento.\n• Lo energético y glandular se dice en el lenguaje del Natha Yoga, no como efecto médico comprobado.\n\nContraindicaciones:\n• Problemas de tiroides: hacela solo con el visto bueno de tu médico.\n• Hipertensión o problemas cardíacos: sin retención.\n• Artrosis o hernia cervical: semicírculos chicos.\n• Mareos: ojos abiertos.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Supo que el prana es Brahman.» — Taittiriya Upanishad 3.3"},
    {"id": "kb47", "titulo": "Kriya de puente dinámico", "tipo": "Kriya endocrina", "img": "kriyas/47-puente-dinamico.jpg", "texto": "Setubandha Sarvangasana · Natha Yoga · 7 repeticiones\n\nPasos:\n• Puente con brazos: Pies al ancho de caderas, cerca de los glúteos. INHALO subís la cadera y llevás los brazos atrás, al piso. EXHALO bajás vértebra por vértebra y los brazos vuelven. (7 repeticiones)\n• Puente con una pierna: En el puente, EXHALO estirás una pierna arriba sin que caiga la cadera. INHALO la apoyás. Alternás. (7 por pierna)\n• Rodillas al pecho: Abrazás las rodillas y mecés suave de lado a lado. (3 respiraciones)\n\nBeneficios:\n• Fortalece glúteos, isquiotibiales y la espalda; abre el pecho y las ingles.\n• Según el Natha Yoga, aumenta el riego sanguíneo de los órganos abdominales y los riñones.\n• En el lenguaje del yoga, mueve la energía desde el manipura hasta el vishuda y hasta el muladhara.\n• Lo energético y glandular se dice en el lenguaje del Natha Yoga, no como efecto médico comprobado.\n\nContraindicaciones:\n• Lesión cervical: no gires la cabeza en el puente.\n• Hernia o pinzamiento lumbar, ciática: subí poco.\n• Artrosis de cadera: adaptá la altura.\n• Embarazo avanzado: consultá antes.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«El asana da firmeza, salud y liviandad del cuerpo.» — Hatha Yoga Pradipika 1.17"},
    {"id": "kb48", "titulo": "Kriya del pez (apertura de pecho)", "tipo": "Kriya endocrina", "img": "kriyas/48-pez.jpg", "texto": "Matsyasana · Natha Yoga · 7 ciclos\n\nPasos:\n• Pez dinámico: Acostado, antebrazos apoyados. INHALO abrís el pecho y apoyás suave la coronilla. EXHALO volvés sobre los codos con el mentón al pecho. (7 ciclos)\n• Pez sostenido: Te quedás en el pez con casi todo el peso en los codos, no en la cabeza. Respiración completa. (3 respiraciones)\n• Rodillas al pecho: Contrapostura: bajás, apoyás toda la cabeza y abrazás las rodillas. (3 respiraciones)\n\nBeneficios:\n• Expande el tórax y mejora la capacidad pulmonar.\n• Hace el trabajo opuesto a pasar horas encorvado.\n• Según el Natha Yoga, colabora en regularizar el timo y la tiroides, y favorece el sistema inmunológico.\n• Lo energético y glandular se dice en el lenguaje del Natha Yoga, no como efecto médico comprobado.\n\nContraindicaciones:\n• Lesión o artrosis cervical: no apoyes la cabeza, quedate en los codos.\n• Hipertensión o migraña.\n• Problemas de tiroides: con aprobación médica.\n• Lesión lumbar: subí poco.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Todo esto está habitado por lo divino.» — Isha Upanishad 1"},
    {"id": "kb49", "titulo": "Kriya del camello", "tipo": "Kriya endocrina", "img": "kriyas/49-camello.jpg", "texto": "Ushtrasana · Natha Yoga · 7 por lado\n\nPasos:\n• Brazo al cielo: De rodillas, caderas sobre las rodillas. INHALO subís un brazo y abrís el pecho. EXHALO volvés. Alternás. (7 por lado)\n• Medio camello: INHALO una mano va al talón y el otro brazo sube, cadera adelante. EXHALO volvés al centro. Alternás. (7 por lado)\n• Camello (si llegás): Las dos manos a los talones, cadera adelante, cuello largo. Si no llegás, quedate en el medio camello. (3 respiraciones)\n• Postura del niño: Te sentás sobre los talones y bajás la frente. Desarmás despacio, con el mentón al pecho. (3 respiraciones)\n\nBeneficios:\n• Abre todo el frente del cuerpo: pecho, abdomen, ingles.\n• Fortalece la espalda y mejora la postura de los hombros.\n• Según el Natha Yoga, favorece a las glándulas tiroides, suprarrenales y al páncreas, y estimula el hígado.\n• Lo energético y glandular se dice en el lenguaje del Natha Yoga, no como efecto médico comprobado.\n\nContraindicaciones:\n• Hernia o pinzamiento lumbar: solo el primer paso.\n• Lesión cervical: no dejes caer la cabeza atrás.\n• Hipertensión o migraña.\n• Lesión de rodillas: manta debajo.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Eso eres tú.» — Chandogya Upanishad 6.8.7"},
    {"id": "kb50", "titulo": "Kriya de torsiones (zona del ombligo)", "tipo": "Kriya endocrina", "img": "kriyas/50-torsiones.jpg", "texto": "Kati Shakti Vikasaka · Natha Yoga · 7 por lado\n\nPasos:\n• Torsión de pie: Brazos cruzados a la altura del pecho. EXHALO girás el tronco hacia un lado. INHALO volvés al centro. Alternás. (7 por lado)\n• Torsión sentado: Manos juntas arriba. INHALO crecés. EXHALO girás sin perder altura. INHALO al centro. (7 por lado)\n• Postura del niño: Bajás la frente y sentís el abdomen contra los muslos. (3 respiraciones)\n\nBeneficios:\n• Rotación de la columna dorsal y movilidad de las costillas.\n• Masajea los órganos abdominales al comprimir y soltar.\n• Según el Natha Yoga, las torsiones como Ardha Matsyendrasana estimulan tiroides, suprarrenales y páncreas; esta serie prepara ese trabajo.\n• Lo energético y glandular se dice en el lenguaje del Natha Yoga, no como efecto médico comprobado.\n\nContraindicaciones:\n• Hernia de disco u osteoporosis: giro chico y lento.\n• Embarazo: girá solo desde los hombros.\n• Cirugía abdominal reciente.\n• Prótesis de cadera: no cruces las piernas al sentarte.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Se las calma con la práctica y el desapego.» — Patañjali, Yoga Sutras 1.12"},
    {"id": "kb51", "titulo": "Kriya del timo y el pecho", "tipo": "Kriya endocrina", "img": "kriyas/51-timo-y-pecho.jpg", "texto": "Vakshasthala Shakti Vikasaka · Natha Yoga · 7 ciclos\n\nPasos:\n• Golpecitos en el esternón: Con las yemas de los dedos, golpecitos suaves en la parte alta del esternón mientras respirás tranquilo. (7 respiraciones)\n• Pecho abierto, palmas atrás: INHALO llevás los brazos atrás y abrís el pecho, mirada arriba. EXHALO volvés al centro. (7 ciclos)\n• Pecho abierto, brazos sueltos: INHALO abrís el pecho con los brazos colgando, sin aplastar la zona lumbar. EXHALO volvés. (7 ciclos)\n• Manos al pecho: Palmas juntas frente al pecho. Sentís el latido y la respiración. (3 respiraciones)\n\nBeneficios:\n• Abre el pecho y moviliza la columna dorsal y las costillas.\n• Mejora la respiración y la postura.\n• Según el Natha Yoga, en la zona del pecho se regula la producción de linfocitos T para el sistema inmunológico.\n• Lo energético y glandular se dice en el lenguaje del Natha Yoga, no como efecto médico comprobado.\n\nContraindicaciones:\n• Hipertensión, vértigo o mareos: apertura chica.\n• Lesión cervical o lumbar: sin llevar la cabeza atrás.\n• Marcapasos o cirugía de esternón: sin golpecitos.\n• Osteoporosis: golpecitos muy suaves.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Aunque uno venza mil veces a mil hombres, el mayor vencedor es quien se vence a sí mismo.» — Dhammapada 103"},
    {"id": "kb52", "titulo": "Kriya linfática de golpecitos", "tipo": "Kriya linfatica", "img": "kriyas/52-golpecitos.jpg", "texto": "Natha Yoga · kriya de órganos y sistemas · 7 respiraciones por zona\n\nPasos:\n• Costados y axilas: Un brazo arriba. Con la otra mano, golpecitos suaves desde la cintura hasta la axila. Después el otro lado. (7 resp. por lado)\n• Piernas: Rodillas flexionadas. Golpecitos con las manos sueltas desde los tobillos hacia arriba, por adelante y por atrás. Siempre en dirección al corazón. (7 respiraciones)\n• Zona lumbar: Con los puños flojos, golpecitos suaves en la zona lumbar, a los costados de la columna. (7 respiraciones)\n• Quietud de pie: Te quedás quieto y sentís el hormigueo y el calor en todo el cuerpo. (1 minuto)\n\nBeneficios:\n• Despierta la piel y la circulación superficial.\n• El orden de abajo hacia arriba acompaña el retorno de la linfa al corazón.\n• Según el Natha Yoga, las kriyas de sistemas buscan activar, nutrir y desintoxicar; aquí el sistema linfático.\n• Ideal para empezar el día o después de estar mucho tiempo sentado.\n\nContraindicaciones:\n• Várices, trombosis o flebitis: no golpees las piernas.\n• Linfedema, cáncer o ganglios inflamados: solo con indicación médica.\n• Fiebre o infección aguda.\n• Osteoporosis: golpecitos muy suaves y sin golpear la columna.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Lo blando y débil vence a lo duro y fuerte; nada hay más blando que el agua.» — Lao Tse, Tao Te Ching 78"},
    {"id": "kb53", "titulo": "Kriya linfática de rebote y sacudida", "tipo": "Kriya linfatica", "img": "kriyas/53-rebote-y-sacudida.jpg", "texto": "Pada Mula Shakti Vikasaka · Natha Yoga · 7 respiraciones\n\nPasos:\n• Puntas de pie: INHALO subís a las puntas. EXHALO bajás despacio los talones. La pantorrilla trabaja como una bomba. (7 repeticiones)\n• Rebote de talones: Subís a las puntas y dejás caer los talones con un pequeño rebote, rodillas blandas. Rítmico, sin golpe. (7 respiraciones)\n• Sacudida: Rodillas apenas flexionadas, sacudís el cuerpo entero: manos, brazos, hombros, piernas. La mandíbula floja. (7 respiraciones)\n• Quietud: Parás de golpe y te quedás quieto, sintiendo el cuerpo vibrar. (1 minuto)\n\nBeneficios:\n• La pantorrilla es la bomba que empuja la sangre y la linfa de las piernas hacia arriba.\n• El rebote estimula los huesos y el equilibrio.\n• Suelta tensión acumulada del cuerpo y de la mente.\n• Activa sin cansar: útil en días de poca energía.\n\nContraindicaciones:\n• Lesión de tobillo, rodilla o fascitis: solo puntas de pie, sin rebote.\n• Osteoporosis avanzada o prolapso pélvico: sin rebote.\n• Mareos o vértigo: hacelo con una mano en la pared.\n• Embarazo: sin rebote.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«De las cosas, unas dependen de nosotros y otras no.» — Epicteto, Enquiridión 1"},
    {"id": "kb54", "titulo": "Kriya linfática de piernas arriba", "tipo": "Kriya linfatica", "img": "kriyas/54-piernas-arriba.jpg", "texto": "Pada Sanchalanasana y Viparita Karani · Natha Yoga · 7 ciclos\n\nPasos:\n• Pedaleo: Acostado, una pierna arriba. Dibujás círculos grandes como pedaleando: EXHALO cuando la rodilla viene al pecho, INHALO cuando la pierna se estira. (7 por sentido)\n• Piernas en la pared: Glúteos cerca de la pared, piernas arriba. Flexionás y estirás los tobillos: puntas hacia vos y hacia la pared. (7 repeticiones)\n• Descanso con almohadón: Un almohadón bajo la pelvis, brazos sueltos. Te quedás quieto y respirás lento. (3 a 5 minutos)\n\nBeneficios:\n• La gravedad ayuda a vaciar las piernas de líquido.\n• Alivia piernas cansadas e hinchadas.\n• Moviliza la cadera sin peso y fortalece el abdomen en el pedaleo.\n• Calma el sistema nervioso: buena antes de dormir.\n\nContraindicaciones:\n• Glaucoma o desprendimiento de retina.\n• Hipertensión no controlada o problemas cardíacos.\n• Reflujo o hernia de hiato: almohadón bajo.\n• Embarazo avanzado: no te quedes boca arriba.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Con la práctica y el desapego se aquieta la mente.» — Bhagavad Gita 6.35"},
    {"id": "kb55", "titulo": "Kriya linfática de axilas e ingles", "tipo": "Kriya linfatica", "img": "kriyas/55-axilas-e-ingles.jpg", "texto": "Natha Yoga · kriya de órganos y sistemas · 7 ciclos\n\nPasos:\n• Abrazo y apertura: INHALO abrís los brazos en cruz. EXHALO te das un abrazo, alternando el brazo que queda arriba. Suelto y rítmico. (7 ciclos)\n• Abrir el pecho: Rodillas blandas. INHALO subís los brazos por el frente y los abrís en cruz. EXHALO los bajás. (7 ciclos)\n• Mariposa: Sentado, plantas juntas. Movés las rodillas arriba y abajo como alas, sin forzar. (7 respiraciones)\n• Arco que se mece (si podés): Boca abajo, tomás los tobillos. INHALO subís el pecho, EXHALO te mecés hacia adelante. Si no llegás, quedate en el paso 3. (7 balanceos)\n• Postura del niño: Bajás la frente y soltás. (3 respiraciones)\n\nBeneficios:\n• Moviliza las zonas de las axilas y las ingles, donde hay muchos ganglios.\n• Abre hombros y caderas.\n• Según el Natha Yoga, Dhanurasana favorece los ganglios de las ingles, el abdomen y las axilas.\n• Activa sin cansar.\n\nContraindicaciones:\n• Ganglios inflamados o cirugía de ganglios (por ejemplo, de mama): solo con indicación médica.\n• Embarazo: no hagas el arco.\n• Hernia de disco o lumbalgia: sin el arco.\n• Lesión de hombro: abrazo suave.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«Por la práctica de los miembros del yoga, al destruirse la impureza, brilla la luz del conocimiento.» — Patañjali, Yoga Sutras 2.28"},
    {"id": "kb56", "titulo": "Kriya linfática respiratoria", "tipo": "Kriya linfatica", "img": "kriyas/56-respiracion-diafragma.jpg", "texto": "Natha Yoga · respiración completa · 7 respiraciones\n\nPasos:\n• Cocodrilo: Boca abajo, frente sobre los brazos. INHALO sentís cómo la panza empuja el piso. EXHALO se suelta. El diafragma masajea el abdomen. (7 respiraciones)\n• Respiración completa de pie: Manos en la nuca. INHALO llenás abdomen, costillas y pecho, abriendo los codos. EXHALO vaciás en el orden contrario cerrando los codos. (7 respiraciones)\n• Zumbido de abeja: Sentado, tapás los oídos con los pulgares. EXHALO largo haciendo un zumbido suave con la boca cerrada. (7 respiraciones)\n\nBeneficios:\n• El diafragma es una bomba: al bajar y subir mueve la linfa del abdomen y el tórax.\n• Según el Natha Yoga, la respiración completa masajea los órganos abdominales y beneficia los sistemas nervioso, digestivo, inmunológico y linfático.\n• Calma y baja el ritmo del cuerpo.\n• El zumbido de bhramari relaja la mente.\n\nContraindicaciones:\n• Embarazo: no te acuestes boca abajo.\n• Asma: respiración sin forzar.\n• Infección de oídos: bhramari sin tapar los oídos.\n• Si hay mareo, volvé a respirar normal.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«El yoga es el cese de las fluctuaciones de la mente.» — Patañjali, Yoga Sutras 1.2"},
    {"id": "kb57", "titulo": "Kriya linfática de cara y cuello", "tipo": "Kriya linfatica", "img": "kriyas/57-cara-y-cuello.jpg", "texto": "Natha Yoga · automasaje suave · 7 pasadas\n\nPasos:\n• Masaje de cara: Con las yemas, pasadas muy suaves desde el centro de la cara hacia las orejas, y desde las orejas hacia el cuello. (7 pasadas)\n• Masaje de cabeza: Círculos lentos con las yemas por toda la cabeza, de la frente a la nuca. (7 respiraciones)\n• Costado del cuello: Inclinás la cabeza hacia un lado. Con la otra mano hacés pasadas suaves desde la oreja hacia la clavícula. Después el otro lado. (7 por lado)\n• Palmas sobre los ojos: Frotás las manos y apoyás las palmas tibias sobre los ojos cerrados, mandíbula floja. Sentís la cara liviana. (3 respiraciones)\n\nBeneficios:\n• Ayuda a descongestionar la cara y la hinchazón de la mañana.\n• Suelta la tensión de mandíbula, frente y cuello.\n• Las pasadas van hacia las clavículas, que es por donde la linfa vuelve a la sangre.\n• Momento de cuidado y calma.\n\nContraindicaciones:\n• Ganglios inflamados, infecciones o acné inflamado: no masajees esa zona.\n• Problemas de tiroides o carótidas: sin presión en el cuello.\n• Cirugía reciente en cara o cuello.\n• La presión es siempre muy suave: la linfa está bajo la piel.\n\nEsto no reemplaza una consulta médica. Si tenés alguna de estas patologías, no la realices sin consultar antes con tu médico.\n\nSobre las ilustraciones: Las ilustraciones son para dar una idea corporal del movimiento: muestran hacia dónde va, no una postura exacta que haya que copiar. Adaptá cada kriya a tu cuerpo. Hacé solo hasta donde puedas, sin dolor y respirando tranquilo.\n\n«El yoga es destreza en la acción.» — Bhagavad Gita 2.50"}
  ];

  /* Versión de las láminas y textos de la serie. Si se cambian, se sube este número
     y el botón ofrece reemplazar las que están en Drive (sin repetirlas en la lista).
     Versión 3 (21/12/2026): cada kriya pasa a ser un carrusel de láminas cuadradas
     (portada, qué trabaja, contraindicaciones, opción adaptada, sobre las
     ilustraciones y después un paso por lámina). Están en kriyas/carrusel/<carpeta>/
     01.jpg, 02.jpg… La lámina larga de antes queda en kriyas/ y en Drive no se borra. */
  const SERIE_VER = 3;
  const SERIE_CARRUSEL = {"kb01": ["01-ojos", 13], "kb02": ["02-cara", 10], "kb03": ["03-cuello", 13], "kb04": ["04-hombros", 14], "kb05": ["05-codos", 10], "kb06": ["06-munecas-manos", 12], "kb07": ["07-columna", 11], "kb08": ["08-caderas", 14], "kb09": ["09-rodillas", 13], "kb10": ["10-tobillos-pies", 11], "kb11": ["11-cuello-isometricos", 11], "kb12": ["12-brazos-hombros", 10], "kb13": ["13-tronco", 11], "kb14": ["14-abdomen", 9], "kb15": ["15-laterales", 11], "kb16": ["16-piernas", 9], "kb17": ["17-pantorrillas-pies", 10], "kb18": ["18-columna-cuadrupedia", 12], "kb19": ["19-torsiones-de-pie", 11], "kb20": ["20-caderas-acostado", 11], "kb21": ["21-en-silla", 13], "kb22": ["22-gluteos-piernas", 11], "kb23": ["23-espalda-boca-abajo", 11], "kb24": ["24-core-lateral", 10], "kb25": ["25-piernas-de-costado", 10], "kb26": ["26-cardiorrespiratorias", 11], "kb27": ["27-abdomen-digestion", 11], "kb28": ["28-fuelle-de-pie", 11], "kb29": ["29-lenador", 10], "kb30": ["30-respiraciones-solares", 11], "kb31": ["31-respiracion-tres-tiempos", 10], "kb32": ["32-molienda-y-cuerda", 10], "kb33": ["33-agni-sara", 11], "kb34": ["34-hombros-completo", 11], "kb35": ["35-manos-y-dedos", 11], "kb36": ["36-pies-y-dedos", 11], "kb37": ["37-columna-ondulante", 10], "kb38": ["38-cuclillas", 10], "kb39": ["39-cadera-en-estocada", 11], "kb40": ["40-piernas-de-pie", 10], "kb41": ["41-brazos", 11], "kb42": ["42-espalda-alta", 11], "kb43": ["43-abdomen-profundo", 11], "kb44": ["44-piernas-abiertas", 10], "kb45": ["45-zona-pelvica", 11], "kb46": ["46-garganta", 11], "kb47": ["47-puente-dinamico", 10], "kb48": ["48-pez", 10], "kb49": ["49-camello", 11], "kb50": ["50-torsiones", 10], "kb51": ["51-timo-y-pecho", 11], "kb52": ["52-golpecitos", 11], "kb53": ["53-rebote-y-sacudida", 11], "kb54": ["54-piernas-arriba", 10], "kb55": ["55-axilas-e-ingles", 12], "kb56": ["56-respiracion-diafragma", 10], "kb57": ["57-cara-y-cuello", 11]};

  /* las imágenes de una kriya de la serie, en orden */
  function serieImagenes(k) {
    const c = SERIE_CARRUSEL[k.id];
    if (!c) return [k.img];
    const L = [];
    for (let i = 1; i <= c[1]; i++) L.push("kriyas/carrusel/" + c[0] + "/" + String(i).padStart(2, "0") + ".jpg");
    return L;
  }

  /* el carrusel nuevo desde el sitio, para una kriya de la serie con versión vieja en Drive */
  function serieLocal(x) {
    if (Number(x.serieVer || 1) >= SERIE_VER) return null;
    const k = KRIYAS_SERIE.find(s => s.id === String(x.serie));
    if (!k || !SERIE_CARRUSEL[k.id]) return null;
    return serieImagenes(k).map(u => ({ url: u, idDrive: "", nombre: u.split("/").slice(-2).join("_") }));
  }

  /* las que faltan en Drive, o que están con una versión vieja de la lámina */
  function serieFaltan() {
    const ver = {};
    kriyas().forEach(k => { if (k.serie) ver[String(k.serie)] = Number(k.serieVer || 1); });
    return KRIYAS_SERIE.filter(k => !(k.id in ver) || ver[k.id] < SERIE_VER);
  }

  function leerBlob(blob) {
    return new Promise(resolve => {
      const r = new FileReader();
      r.onerror = () => resolve("");
      r.onload = e => resolve(String(e.target.result || ""));
      r.readAsDataURL(blob);
    });
  }

  let serieSubiendo = false;

  window.anandaSerieADrive = async function () {
    if (serieSubiendo) return;
    const faltan = serieFaltan();
    if (!faltan.length) return aviso("Las " + KRIYAS_SERIE.length + " ya están en tu Drive, al día.", "🪷");
    if (typeof hasGas === "function" && !hasGas()) return aviso("Necesitás estar conectado para subir.", "⚠️");
    if (!adminToken) return aviso("Entrá al taller para subir.", "⚠️");
    serieSubiendo = true;
    const btn = el("btnSerieDrive");
    let hechas = 0;
    try {
      for (let i = 0; i < faltan.length; i++) {
        const k = faltan[i];
        if (btn) { btn.disabled = true; btn.textContent = "Subiendo " + (i + 1) + " de " + faltan.length + "…"; }
        const rutas = serieImagenes(k);
        const ims = [];
        for (let j = 0; j < rutas.length; j++) {
          if (btn) btn.textContent = "Subiendo " + (i + 1) + " de " + faltan.length + " (lámina " + (j + 1) + " de " + rutas.length + ")…";
          const ruta = rutas[j];
          const resp = await fetch(ruta, { cache: "no-cache" });
          if (!resp.ok) throw new Error("no encontré " + ruta);
          const blob = await resp.blob();
          const dataUrl = await leerBlob(blob);
          if (!dataUrl) throw new Error("no pude leer " + ruta);
          const archivo = ruta.split("/").slice(-2).join("_");
          const nombre = "kriya_" + Date.now() + "_" + archivo;
          const b64 = dataUrl.split(",")[1];
          let res = null;
          try { res = await gas("subirClaseADrive", adminToken, nombre, b64, "image/jpeg"); } catch (e) { res = null; }
          if (!res || !res.ok || !res.url) {
            if (res && res.expired) throw new Error("se venció la sesión, entrá de nuevo al taller");
            throw new Error("Drive no aceptó " + archivo + ((res && res.error) ? ": " + res.error : ""));
          }
          ims.push({ url: res.url, idDrive: res.id || "", nombre: archivo, peso: blob.size });
        }
        /* recién con todas las láminas arriba se cambia la kriya: si se corta a mitad,
           queda como estaba y el botón la vuelve a ofrecer */
        const im = ims[0];
        const archivo = im.nombre;
        const peso = ims.reduce((a, x) => a + (x.peso || 0), 0);
        const vieja = kriyas().find(x => String(x.serie || "") === k.id);
        if (vieja) {
          /* reemplaza las láminas y el texto; mantiene su lugar, fecha y si está visible.
             La lámina anterior no se borra de Drive y queda anotada en "antes". */
          const antes = Array.isArray(vieja.antes) ? vieja.antes : [];
          antes.push({ serieVer: Number(vieja.serieVer || 1), url: vieja.url || "", idDrive: vieja.idDrive || "",
            imagenes: imagenesDe(vieja, true) });
          Object.assign(vieja, {
            titulo: k.titulo, texto: k.texto, nombre: archivo, url: im.url,
            idDrive: im.idDrive, peso: peso, imagenes: ims, serieVer: SERIE_VER, antes: antes
          });
        } else {
          kriyas().push({
            id: uid("KRI"), serie: k.id, serieVer: SERIE_VER, titulo: k.titulo, texto: k.texto,
            nombre: archivo, url: im.url, idDrive: im.idDrive, peso: peso,
            imagenes: ims, fecha: localDateStr(), visible: true
          });
        }
        persistState();          /* se guarda una por una: si se corta, no se pierde lo hecho */
        hechas++;
      }
      aviso("Listo: " + hechas + " kriyas subidas o actualizadas en tu Drive. Ya entran en la Kriya del día.", "🪷");
    } catch (e) {
      aviso("Se subieron " + hechas + ". Se cortó: " + (e && e.message ? e.message : e) + ". Tocá el botón de nuevo y sigue con las que faltan.", "⚠️");
    } finally {
      serieSubiendo = false;
      try { pintarKriyaPanel(); } catch (e) {}
      try { pintarKriyaTienda(); } catch (e) {}
    }
  };

  function botonSerieHTML() {
    const n = serieFaltan().length;
    if (!n) return "";
    return `
      <div id="anandaSerieDrive" class="rounded-xl border border-purple-700/50 bg-purple-950/30 p-3 space-y-2">
        <p class="text-xs font-bold text-purple-100">Serie de kriyas de arriba a abajo: ${n} de ${KRIYAS_SERIE.length} para subir o actualizar en tu Drive</p>
        <p class="text-[11px] text-zinc-400">Cada kriya es un carrusel de láminas cuadradas: portada, qué trabaja, contraindicaciones, opción adaptada, sobre las ilustraciones y después un paso por lámina. Se suben a tu Drive y quedan en esta lista, igual que las que subís a mano. Si una ya estaba, se reemplaza por la versión nueva (no se repite y la lámina vieja no se borra de Drive). Son unas 620 láminas: tarda un rato, dejá la app abierta. Si se corta, tocá el botón de nuevo y sigue.</p>
        <button id="btnSerieDrive" onclick="anandaSerieADrive()"
          class="w-full px-4 py-2 rounded-xl ananda-gradient text-white text-xs font-bold">Subir las ${n} a mi Drive</button>
      </div>`;
  }

  function pintarBotonSerie() {
    const kp = el("anandaKriyaPanel");
    if (!kp || serieSubiendo) return;
    const ya = el("anandaSerieDrive");
    if (ya) ya.remove();
    const html = botonSerieHTML();
    if (!html) return;
    const ref = kp.querySelector("h3");
    const caja = ref && ref.parentElement;
    if (caja && caja.parentElement === kp) caja.insertAdjacentHTML("afterend", html);
    else kp.insertAdjacentHTML("afterbegin", html);
  }

  const panelKriyaSerie = pintarKriyaPanel;
  pintarKriyaPanel = function () {
    panelKriyaSerie.apply(this, arguments);
    try { pintarBotonSerie(); } catch (e) { console.warn("serie kriyas:", e); }
  };
  const yogaSerie = pintarYoga;
  pintarYoga = function () {
    yogaSerie.apply(this, arguments);
    try { pintarBotonSerie(); } catch (e) { console.warn("serie kriyas:", e); }
  };

  /* ======================= compartir kriyas con sus láminas (Instagram y WhatsApp) =======================
     "Compartir" en una kriya ya no manda solo el link: abre una ventanita para
     mandar el carrusel entero (las láminas cuadradas del formato nuevo) a
     Instagram o a WhatsApp desde el celular. Las de la serie salen de
     kriyas/carrusel/ del sitio (siempre la versión nueva, aunque Drive todavía
     tenga la vieja); las que subiste a mano, de Drive. En la computadora, que no
     deja compartir archivos, se bajan las láminas y se copia el texto. */

  const KRI_COMP = { id: "", files: null, cargando: false };

  /* las láminas a compartir, en orden: rutas del sitio o de Drive */
  function rutasKriyaCompartir(k) {
    const def = KRIYAS_SERIE.find(s => s.id === String(k.serie || ""));
    if (def) return serieImagenes(def);
    return imagenesDe(k).map(im => im.url || (im.idDrive ? "https://drive.google.com/uc?id=" + im.idDrive : "")).filter(Boolean);
  }

  async function blobKriya(ruta) {
    if (/^kriyas\//.test(ruta)) {
      try {
        const r = await fetch(ruta, { cache: "no-cache" });
        if (!r.ok) return null;
        const b = await r.blob();
        return b && b.size > 500 ? b : null;
      } catch (e) { return null; }
    }
    return blobFotoIG(ruta);
  }

  function prepararKriyaCompartir(k) {
    const clave = String(k.id);
    KRI_COMP.id = clave; KRI_COMP.files = null; KRI_COMP.cargando = true;
    const rutas = rutasKriyaCompartir(k).slice(0, 20);      /* Instagram acepta hasta 20 por carrusel */
    const base = (String(k.serie || "") || "kriya") + "-" + String(k.titulo || "").normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40);
    return Promise.all(rutas.map(blobKriya)).then(blobs => {
      if (KRI_COMP.id !== clave) return;
      KRI_COMP.files = blobs.map((b, i) => b ? new File([b], base + "-" + String(i + 1).padStart(2, "0") + ".jpg",
        { type: b.type && /^image\//.test(b.type) ? b.type : "image/jpeg" }) : null).filter(Boolean);
      KRI_COMP.cargando = false;
      const t = el("kriCompEstado");
      if (t) t.textContent = KRI_COMP.files.length
        ? KRI_COMP.files.length + " láminas listas para compartir."
        : "No pude preparar las láminas: se comparte el link.";
    });
  }

  function textoKriyaIG(k) {
    const t = String(k.texto || "").trim();
    const L = [k.titulo || k.nombre || "Kriya"];
    if (t) L.push("", t.length > 1700 ? t.slice(0, 1700).replace(/\s+\S*$/, "") + "…" : t);
    L.push("", "Las ilustraciones dan una idea corporal del movimiento: cada uno lo adapta a su cuerpo. Si tenés alguna contraindicación, mirá la opción adaptada.",
      "", "Kriya de @" + IG_YOGA + " · yoga, reiki y meditación en Montevideo", "", "#yoga #kriya #yogamontevideo #yogauruguay #bienestar");
    return L.join("\n");
  }

  function textoKriyaWhats(k) {
    /* sin "@yoga_ananda.uy" suelto: WhatsApp lo toma como la página ananda.uy (otro sitio) */
    return (k.titulo || k.nombre || "Kriya") + "\n\nKriya de Yoga Ananda · Instagram: " + IG_YOGA_URL +
      "\n\nMirala en la app de Creaciones Ananda:\n" + linkPropio("kriya", k.id);
  }

  async function mandarArchivos(files, texto) {
    if (!files.length || !navigator.share || !navigator.canShare) return false;
    let ok = false;
    try { ok = navigator.canShare(texto ? { files, text: texto } : { files }); } catch (e) {}
    if (!ok) return false;
    try { await navigator.share(texto ? { files, text: texto } : { files }); }
    catch (e) { if (!(e && e.name === "AbortError")) return false; }
    return true;
  }

  function kriyaComp() { return kriyas().find(x => String(x.id) === KRI_COMP.id) || null; }

  function esperandoLaminas() {
    if (!KRI_COMP.cargando) return false;
    aviso("Preparando las láminas… tocá de nuevo en un segundito.", "⏳");
    return true;
  }

  window.anandaKriyaCompIG = async function () {
    const k = kriyaComp();
    if (!k || esperandoLaminas()) return;
    const files = (KRI_COMP.files || []).slice();
    if (!files.length) return aviso("No pude preparar las láminas. Probá de nuevo en un rato.", "⚠️");
    const copiado = await copiarIG(textoKriyaIG(k));
    aviso((copiado ? "Texto copiado: pegalo en el pie. " : "") + "Elegí Instagram → Publicación: van las " + files.length + " láminas como carrusel.", "📸");
    if (await mandarArchivos(files)) return;
    /* computadora: bajo las láminas y abro Instagram */
    files.forEach((f, i) => setTimeout(() => bajarArchivo(f, f.name), i * 350));
    try { window.open("https://www.instagram.com/", "_blank", "noopener"); } catch (e) {}
    aviso(files.length + " láminas bajadas" + (copiado ? " y texto copiado" : "") + ". En Instagram: Crear → elegí las láminas en orden → pegá el texto.", "📸");
  };

  window.anandaKriyaCompWA = async function () {
    const k = kriyaComp();
    if (!k || esperandoLaminas()) return;
    const files = (KRI_COMP.files || []).slice();
    const txt = textoKriyaWhats(k);
    if (files.length) {
      const copiado = await copiarIG(txt);
      aviso("Elegí WhatsApp y a quién (o Mi estado)." + (copiado ? " Si el texto no aparece, mantené apretado y Pegar." : ""), "💬");
      if (await mandarArchivos(files, txt)) return;
    }
    window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank", "noopener");
  };

  window.anandaKriyaCompLink = async function () {
    const k = kriyaComp();
    if (!k) return;
    const url = linkPropio("kriya", k.id);
    if (await copiarIG(textoKriyaWhats(k))) aviso("Link copiado para compartir", "📋");
    else prompt("Copiá este link:", url);
  };

  window.anandaKriyaCompartir = function (id) {
    const k = kriyas().find(x => String(x.id) === String(id));
    if (!k) return;
    prepararKriyaCompartir(k);
    const n = rutasKriyaCompartir(k).length;
    const boton = "w-full px-4 py-3 rounded-xl text-sm font-bold text-left";
    abrirModal("Compartir: " + (k.titulo || k.nombre || "Kriya"), `
      <p id="kriCompEstado" class="text-[11px] text-zinc-400">Preparando ${n > 1 ? "las " + n + " láminas" : "la lámina"}…</p>
      <div class="space-y-2">
        <button onclick="anandaKriyaCompIG()" class="${boton} ananda-gradient text-white">📸 Instagram: carrusel con ${n > 1 ? "las " + n + " láminas" : "la lámina"}</button>
        <button onclick="anandaKriyaCompWA()" class="${boton} bg-emerald-800/80 hover:bg-emerald-700 text-emerald-50">💬 WhatsApp: las láminas con el link</button>
        <button onclick="anandaKriyaCompLink()" class="${boton} bg-zinc-800 hover:bg-zinc-700 text-zinc-200">🔗 Copiar solo el link</button>
      </div>
      <p class="text-[10px] text-zinc-500">En el celular se abre el menú de compartir. En la computadora se bajan las láminas y se copia el texto.</p>`,
      `<button onclick="anandaCerrarModalT()" class="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs">Cerrar</button>`);
  };

  /* ======================= calculadora: descontar por fallo =======================
     Botón "Descontar por fallo" al pie de los filamentos de la calculadora.
     Toma los filamentos cargados, deja cambiar los gramos (si falló a mitad
     se gastó menos), los resta de cada bobina y anota una falla por bobina en
     state.settings.fallas, así aparece en "Merma por fallas". No guarda el
     proyecto, no crea artículo ni toca insumos.                              */

  window.anandaDescontarFallo = function () {
    const filas = recetaCalc();
    if (!filas.length) return aviso("Cargá al menos un filamento con sus gramos.", "⚠️");
    const horas = Math.round(filamentosCalc().reduce((a, x) => a + n(x.horas), 0) * 100) / 100;
    window.__fallaCalc = filas;
    const L = filas.map((x, i) => {
      const f = state.filaments.find(y => y.id === x.filId) || {};
      return `<div class="flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0" style="background:${esc(f.hex || "#52525b")}"></span>
        <span class="flex-1 min-w-0 text-xs"><span class="block truncate text-zinc-200 font-semibold">${esc([f.color, f.type].filter(Boolean).join(" · ") || etiBob(f))}</span>
          <span class="block truncate text-[11px] text-zinc-500">${esc(f.brand || "")} · quedan ${Math.round(n(f.remainingGrams))}g</span></span>
        <input id="dfG${i}" type="number" min="0" step="0.1" value="${n(x.gramos)}" class="input-dark w-16 px-2 py-1.5 rounded-xl text-xs" />
        <span class="text-zinc-500 text-xs">g</span>
      </div>`;
    }).join("");
    abrirModal("Descontar por fallo", `
      <p class="text-[11px] text-zinc-400">La impresión falló. Resta de cada bobina los gramos perdidos y lo anota en las fallas. No guarda el proyecto ni suma nada al catálogo. Si se cortó a mitad, poné solo lo que se gastó.</p>
      <div class="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1.5">${L}</div>
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="block text-[11px] text-zinc-400 mb-1">Horas perdidas</span>
          <input id="dfHoras" type="number" min="0" step="0.25" value="${horas || ""}" class="input-dark w-full px-2.5 py-2 rounded-xl" /></label>
        <label class="block"><span class="block text-[11px] text-zinc-400 mb-1">Qué pasó</span>
          <select id="dfMotivo" class="input-dark w-full px-2.5 py-2 rounded-xl">${MOTIVOS.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join("")}</select></label>
      </div>`, `
      <button type="button" onclick="anandaDescontarFalloOk()" class="flex-1 px-3 py-2.5 rounded-xl ananda-gradient text-white font-bold">Descontar fallo</button>`);
  };

  window.anandaDescontarFalloOk = function () {
    const filas = window.__fallaCalc;
    if (!filas) return cerrarModalT();
    const motivo = ((el("dfMotivo") || {}).value) || "Otro";
    let horas = Math.round(n((el("dfHoras") || {}).value) * 100) / 100;
    const nombre = ((el("artName") || {}).value || "").trim();
    const nuevas = [], faltan = [];
    let total = 0;
    filas.forEach((x, i) => {
      const g = Math.round(n((el("dfG" + i) || {}).value) * 10) / 10;
      if (!(g > 0)) return;
      const fil = state.filaments.find(y => y.id === x.filId);
      if (!fil) { faltan.push(`${x.etiqueta || "una bobina"} ya no está en el stock`); return; }
      const hay = n(fil.remainingGrams);
      if (g > hay) faltan.push(`${etiBob(fil)}: se perdieron ${g}g y había ${Math.round(hay)}g`);
      fil.remainingGrams = Math.max(0, Math.round((hay - g) * 10) / 10);
      /* las horas van una sola vez, en la primera bobina, para no contarlas doble */
      const f = { id: uid("FAL"), fecha: localDateStr(), artId: "", nombre, filId: fil.id,
                  bobina: [fil.brand, fil.type, fil.color].filter(Boolean).join(" "),
                  gramos: g, horas, motivo };
      horas = 0;
      f.costo = Math.round(costoFalla(f) * 100) / 100;
      nuevas.push(f);
      total += g;
    });
    if (!nuevas.length) return aviso("Poné cuántos gramos se perdieron.", "⚠️");
    const L = nuevas.concat(fallas());
    if (L.length > 300) L.length = 300;
    guardarFallas(L);
    window.__fallaCalc = null;
    cerrarModalT();
    try { refreshAllUI(); } catch (e) {}
    if (faltan.length) aviso("Fallo anotado, pero ojo: " + faltan[0], "⚠️");
    else aviso(`Fallo anotado: ${Math.round(total * 10) / 10} g descontados de ${nuevas.length} bobina(s).`, "📉");
  };


  /* ======================= Jyotish: una lámina por día en la tienda ======================= */
  /* Las 675 láminas de la serie de tips + las 26 del ebook «Preguntas de Jyotish» (jyotish/*.webp, lista en jyotish/laminas.json).
     Cada día sale una al azar, la misma para todos durante ese día, y no se repite
     hasta que salieron todas. */

  let jyLista = null, jyPidiendo = null;

  function jyCargar() {
    if (jyLista) return Promise.resolve(jyLista);
    if (!jyPidiendo) {
      jyPidiendo = fetch("jyotish/laminas.json?v=2")
        .then(r => (r.ok ? r.json() : []))
        .then(L => { jyLista = Array.isArray(L) ? L.filter(x => Array.isArray(x) && x[0]) : []; return jyLista; })
        .catch(() => { jyPidiendo = null; return []; });
    }
    return jyPidiendo;
  }

  /* la clave del me gusta: el nombre del archivo sin carpeta ni extensión (ej. "pc_1sol_casa01") */
  function jyClave(archivo) { return String(archivo || "").split("/").pop().replace(/\.webp$/i, ""); }

  function jyLaminaDelDia(fecha) {
    if (!jyLista || !jyLista.length) return null;
    const i = sorteoDelDia(jyLista.length, fecha, 47);
    if (i < 0) return null;
    return { archivo: "jyotish/" + jyLista[i][0], titulo: String(jyLista[i][1] || ""), i, total: jyLista.length };
  }

  window.anandaJyotishVer = function () {
    const l = jyLaminaDelDia();
    if (!l) return;
    const ya = el("anandaJyotishGrande");
    if (ya) ya.remove();
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaJyotishGrande" onclick="this.remove()" class="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-3 cursor-zoom-out">
        <img src="${esc(l.archivo)}" alt="${esc(l.titulo)}" class="max-w-full max-h-full rounded-xl shadow-2xl">
        <button aria-label="Cerrar" class="absolute top-3 right-3 w-10 h-10 rounded-full bg-zinc-900/80 border border-zinc-700 text-zinc-100 flex items-center justify-center">
          <i data-lucide="x" class="w-5 h-5"></i>
        </button>
      </div>`);
    try { safeIcons(); } catch (e) {}
  };

  /* para compartir: la lámina pasada a PNG (WhatsApp e Instagram no aceptan bien WebP),
     preparada de antemano para que el menú de compartir abra en el mismo toque */
  const jyPng = {};
  function jyPrepararPng(archivo) {
    if (jyPng[archivo]) return jyPng[archivo];
    jyPng[archivo] = new Promise((ok, mal) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          c.getContext("2d").drawImage(img, 0, 0);
          c.toBlob(b => (b ? ok(b) : mal(new Error("sin imagen"))), "image/png");
        } catch (e) { mal(e); }
      };
      img.onerror = () => mal(new Error("no cargó la lámina"));
      img.src = archivo;
    });
    jyPng[archivo].then(b => { jyPng[archivo].listo = b; }, () => { delete jyPng[archivo]; });
    return jyPng[archivo];
  }

  window.anandaJyotishCompartir = async function () {
    const l = jyLaminaDelDia();
    if (!l) return;
    const nombre = "jyotish-" + localDateStr() + ".png";
    const texto = "Jyotish · Astrología Védica — " + l.titulo + "\ninstagram.com/yoga_ananda.uy";
    try {
      const p = jyPrepararPng(l.archivo);
      const blob = p.listo || await p;
      const archivo = new File([blob], nombre, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
        try { await navigator.share({ files: [archivo], text: texto }); }
        catch (e) {
          if (e && e.name === "AbortError") return;
          /* si se perdió el toque mientras se armaba la imagen, pedir otro */
          if (e && e.name === "NotAllowedError") return aviso("Tocá Compartir de nuevo", "👆");
          throw e;
        }
        return;
      }
      /* en la compu: baja la imagen y copia el texto */
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      try { await navigator.clipboard.writeText(texto); aviso("Imagen bajada y texto copiado", "📋"); }
      catch (e) { aviso("Imagen bajada", "🪷"); }
    } catch (e) {
      console.warn("compartir jyotish:", e);
      aviso("No se pudo compartir la lámina", "⚠️");
    }
  };

  function cajaJyotish() {
    const sec = el("publicStoreView");
    if (!sec) return;
    if (!jyLista) { jyCargar().then(L => { if (L.length) cajaJyotish(); }); return; }
    const l = jyLaminaDelDia();
    const ya = el("anandaJyotish");
    if (!l) { if (ya) ya.remove(); return; }
    const html = `
      <div id="anandaJyotish" class="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-indigo-950/60 via-zinc-900/80 to-zinc-950 border border-indigo-800/40">
        <div class="flex items-center justify-center gap-2 mb-3">
          <i data-lucide="sun" class="w-4 h-4 text-amber-300 shrink-0"></i>
          <span class="text-[11px] uppercase tracking-wide text-indigo-200/90 font-bold">Jyotish - Astrología Védica</span>
        </div>
        <button onclick="anandaJyotishVer()" class="block mx-auto w-full max-w-[420px] rounded-2xl overflow-hidden border border-indigo-800/50 cursor-zoom-in" aria-label="Ver la lámina en grande">
          <img src="${esc(l.archivo)}" alt="${esc(l.titulo)}" width="864" height="1080" loading="lazy" decoding="async" class="block w-full h-auto">
        </button>
        <div class="mx-auto w-full max-w-[420px] text-center mt-2.5">
          <p class="text-sm text-zinc-100 font-bold leading-snug">Lámina del día · ${esc(l.titulo)}</p>
          <p class="text-[11px] text-zinc-500 mt-0.5">Tocá la imagen para verla en grande · Mañana hay otra</p>
        </div>
        <div class="mx-auto w-full max-w-[420px] flex gap-2 mt-2.5">
          <button onclick="anandaJyotishCompartir()" class="flex-1 px-3 py-2 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir</button>
          <button onclick="anandaJyotishVer()" class="px-3 py-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[11px] font-bold hover:bg-zinc-700">Ver en grande</button>
        </div>
      </div>`;
    if (ya) {
      if (ya.dataset.i === String(l.i)) { jyAbajoDeLaFrase(); return; }
      ya.outerHTML = html;
    } else {
      const antes = el("anandaFrase") || el("anandaPractica");
      if (antes) antes.insertAdjacentHTML("afterend", html);
      else {
        const banner = el("directLinkBanner");
        if (banner) banner.insertAdjacentHTML("beforebegin", html);
        else sec.insertAdjacentHTML("afterbegin", html);
      }
    }
    const nuevo = el("anandaJyotish");
    if (nuevo) nuevo.dataset.i = String(l.i);
    try { safeIcons(); } catch (e) {}
    try { ordenCliente(); } catch (e) {}
    jyAbajoDeLaFrase();
    try { ponerLikes(); traerLikes(); } catch (e) {}
    setTimeout(() => { jyPrepararPng(l.archivo).catch(() => {}); }, 1500);
  }

  /* siempre justo debajo de la frase del día */
  function jyAbajoDeLaFrase() {
    const j = el("anandaJyotish"), f = el("anandaFrase");
    if (!j || !f || !f.parentElement) return;
    let ancla = f;
    const sig = f.nextElementSibling;   // el botón de desplegar viaja con su caja
    if (sig && sig.classList && sig.classList.contains("ananda-desplegar")) ancla = sig;
    if (ancla.nextElementSibling !== j) ancla.after(j);
  }

  const tiendaJy = window.renderPublicStore;
  if (typeof tiendaJy === "function") {
    window.renderPublicStore = function () {
      tiendaJy.apply(this, arguments);
      try { cajaJyotish(); } catch (e) { console.warn("jyotish:", e); }
    };
  }


  /* ======================= técnica respiratoria del día ======================= */
  /* 40 láminas de Svara Vidya (respiraciones/*.webp, lista en respiraciones/laminas.json:
     [archivo, título, nivel, para qué estado, [estados]]). Sale una por día, en orden desde el 22/12/2026, la misma
     para todos; al terminar las 40 vuelve a empezar. */

  let respLista = null, respPidiendo = null;

  function respCargar() {
    if (respLista) return Promise.resolve(respLista);
    if (!respPidiendo) {
      respPidiendo = fetch("respiraciones/laminas.json?v=3")
        .then(r => (r.ok ? r.json() : []))
        .then(L => { respLista = Array.isArray(L) ? L.filter(x => Array.isArray(x) && x[0]) : []; return respLista; })
        .catch(() => { respPidiendo = null; return []; });
    }
    return respPidiendo;
  }

  function respDelDia(fecha) {
    if (!respLista || !respLista.length) return null;
    const p = String(fecha || localDateStr()).slice(0, 10).split("-").map(Number);
    const dias = Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(2026, 11, 22)) / 86400000);
    if (!isFinite(dias)) return null;
    const total = respLista.length;
    return respUna(((dias % total) + total) % total);
  }

  function respUna(i) {
    const total = (respLista || []).length, x = (respLista || [])[i];
    if (!x) return null;
    return { archivo: "respiraciones/" + x[0], titulo: String(x[1] || ""), nivel: String(x[2] || ""), para: String(x[3] || "Técnica respiratoria del día"), i, total };
  }

  /* sin número: la de hoy; con número: esa lámina de la lista */
  window.anandaRespiracionVer = function (i) {
    const l = typeof i === "number" ? respUna(i) : respDelDia();
    if (!l) return;
    const ya = el("anandaRespiracionGrande");
    if (ya) ya.remove();
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaRespiracionGrande" onclick="this.remove()" class="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-3 cursor-zoom-out" style="flex-direction:column; gap:.75rem">
        <img src="${esc(l.archivo)}" alt="${esc(l.titulo)}" class="max-w-full rounded-xl shadow-2xl" style="max-height:calc(100% - 4rem)">
        <button onclick="event.stopPropagation(); anandaRespiracionCompartir(${l.i})" class="px-3 py-2 rounded-xl border border-emerald-700/60 text-emerald-200 text-sm font-bold" style="background:#064e3b; min-height:44px; min-width:12rem">Compartir</button>
        <button aria-label="Cerrar" class="absolute top-3 right-3 w-10 h-10 rounded-full bg-zinc-900/80 border border-zinc-700 text-zinc-100 flex items-center justify-center">
          <i data-lucide="x" class="w-5 h-5"></i>
        </button>
      </div>`);
    try { safeIcons(); } catch (e) {}
    jyPrepararPng(l.archivo).catch(() => {});
  };

  /* todas las respiraciones, por cómo llega la persona y por nivel */
  let respNivel = "", respEstado = "";
  window.anandaRespiracionFiltro = function (que, valor) {
    if (que === "nivel") respNivel = valor; else respEstado = valor;
    pintarRespiraciones();
  };

  function pintarRespiraciones() {
    const caja = el("anandaRespiracionesLista");
    if (!caja) return;
    document.querySelectorAll("[data-resp-nivel]").forEach(b => {
      const si = b.dataset.respNivel === respNivel;
      b.style.background = si ? "#6a1fa8" : "#18181b";
      b.setAttribute("aria-pressed", si ? "true" : "false");
    });
    const filas = (respLista || []).map((x, i) => ({ x, i }))
      .filter(f => (!respNivel || f.x[2] === respNivel) && (!respEstado || (f.x[4] || []).includes(respEstado)));
    caja.innerHTML = filas.length ? filas.map(f => `
      <button type="button" onclick="anandaRespiracionVer(${f.i})" class="w-full flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-2.5" style="text-align:left; margin-bottom:.5rem; gap:.75rem">
        <img src="respiraciones/${esc(f.x[0])}" alt="" width="64" height="80" loading="lazy" decoding="async" class="shrink-0" style="width:64px; height:80px; border-radius:.5rem">
        <span class="flex-1 min-w-0">
          <span class="block text-sm text-zinc-100 font-bold leading-snug">${esc(f.x[1])}</span>
          <span class="block text-zinc-300" style="font-size:.8rem; line-height:1.3">${esc((f.x[4] || []).join(" · "))}</span>
          <span class="block text-zinc-400" style="font-size:.75rem; margin-top:.15rem">${esc(f.x[2])}</span>
        </span>
      </button>`).join("") : `<p class="text-sm text-zinc-300">No hay láminas con esa combinación.</p>`;
  }

  window.anandaRespiracionTodas = async function () {
    await respCargar();
    if (!respLista || !respLista.length) return aviso("No se pudieron cargar las respiraciones", "⚠️");
    const ya = el("anandaRespiraciones");
    if (ya) ya.remove();
    respNivel = ""; respEstado = "";
    const estados = [...new Set(respLista.flatMap(x => x[4] || []))].sort((a, b) => a.localeCompare(b, "es"));
    const boton = (v, t) => `<button type="button" data-resp-nivel="${v}" onclick="anandaRespiracionFiltro('nivel', '${v}')" class="flex-1 rounded-xl border border-zinc-700 text-zinc-100 font-bold" style="min-height:44px; font-size:.8rem">${t}</button>`;
    document.body.insertAdjacentHTML("beforeend", `
      <div id="anandaRespiraciones" role="dialog" aria-modal="true" aria-label="Todas las respiraciones" class="fixed inset-0 z-50" style="background:#09090b; overflow-y:auto">
        <div class="mx-auto w-full p-4" style="max-width:560px">
          <div class="flex items-center gap-2 mb-3">
            <p class="flex-1 text-zinc-100 font-bold" style="font-size:1.15rem">Respiraciones</p>
            <button type="button" onclick="document.getElementById('anandaRespiraciones').remove()" class="rounded-xl border border-zinc-700 text-zinc-100 font-bold px-3" style="min-height:44px">Cerrar</button>
          </div>
          <label class="block text-sm text-zinc-300 font-bold" for="anandaRespEstado" style="margin-bottom:.35rem">¿Cómo llegás hoy?</label>
          <select id="anandaRespEstado" onchange="anandaRespiracionFiltro('estado', this.value)" class="w-full rounded-xl border border-zinc-700 text-zinc-100 px-3" style="background:#18181b; min-height:48px; font-size:1rem; margin-bottom:.75rem">
            <option value="">Todos los estados</option>${estados.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join("")}
          </select>
          <div class="flex gap-2 mb-3">${boton("", "Todos")}${boton("Básico", "Básico")}${boton("Intermedio", "Intermedio")}${boton("Avanzado", "Avanzado")}</div>
          <p class="text-zinc-400" style="font-size:.8rem; margin-bottom:.75rem">Si recién empezás, elegí Básico. Las avanzadas, con tu profesor. Mirá siempre los cuidados de la lámina.</p>
          <div id="anandaRespiracionesLista"></div>
        </div>
      </div>`);
    pintarRespiraciones();
  };

  window.anandaRespiracionCompartir = async function (i) {
    const l = typeof i === "number" ? respUna(i) : respDelDia();
    if (!l) return;
    const nombre = "respiracion-" + jyClave(l.archivo) + ".png";
    const texto = l.para + " — " + l.titulo + "\nSvara Vidya · Natha Yoga\ninstagram.com/yoga_ananda.uy";
    try {
      const p = jyPrepararPng(l.archivo);
      const blob = p.listo || await p;
      const archivo = new File([blob], nombre, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
        try { await navigator.share({ files: [archivo], text: texto }); }
        catch (e) {
          if (e && e.name === "AbortError") return;
          if (e && e.name === "NotAllowedError") return aviso("Tocá Compartir de nuevo", "👆");
          throw e;
        }
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      try { await navigator.clipboard.writeText(texto); aviso("Imagen bajada y texto copiado", "📋"); }
      catch (e) { aviso("Imagen bajada", "🪷"); }
    } catch (e) {
      console.warn("compartir respiración:", e);
      aviso("No se pudo compartir la lámina", "⚠️");
    }
  };

  function cajaRespiracion() {
    const sec = el("publicStoreView");
    if (!sec) return;
    if (!respLista) { respCargar().then(L => { if (L.length) cajaRespiracion(); }); return; }
    const l = respDelDia();
    const ya = el("anandaRespiracion");
    if (!l) { if (ya) ya.remove(); return; }
    if (ya && ya.dataset.i === String(l.i)) { respEnSuLugar(); return; }
    const html = `
      <div id="anandaRespiracion" data-i="${l.i}" class="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-indigo-950/60 via-zinc-900/80 to-zinc-950 border border-indigo-800/40">
        <div class="flex items-center justify-center gap-2 mb-3">
          <span class="text-[11px] uppercase tracking-wide text-indigo-200/90 font-bold">🌬️ Técnica respiratoria del día</span>
        </div>
        <button onclick="anandaRespiracionVer()" class="block mx-auto w-full max-w-[420px] rounded-2xl overflow-hidden border border-indigo-800/50 cursor-zoom-in" aria-label="Ver la lámina en grande">
          <img src="${esc(l.archivo)}" alt="${esc(l.titulo)}" width="864" height="1080" loading="lazy" decoding="async" class="block w-full h-auto">
        </button>
        <div class="mx-auto w-full max-w-[420px] text-center mt-2.5">
          <p class="text-sm text-zinc-100 font-bold leading-snug">${esc(l.para)}</p>
          <p class="text-[11px] text-zinc-300 mt-0.5">${esc(l.titulo)} · ${esc(l.nivel)}</p>
          <p class="text-[11px] text-zinc-500 mt-0.5">Mirá primero los cuidados · Mañana hay otra</p>
        </div>
        <div class="mx-auto w-full max-w-[420px] flex gap-2 mt-2.5">
          <button onclick="anandaRespiracionCompartir()" class="flex-1 px-3 py-2 rounded-xl bg-emerald-900/40 border border-emerald-700/60 text-emerald-200 text-[11px] font-bold hover:bg-emerald-900/70">Compartir</button>
          <button onclick="anandaRespiracionVer()" class="px-3 py-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 text-[11px] font-bold hover:bg-zinc-700">Ver en grande</button>
        </div>
        <button onclick="anandaRespiracionTodas()" class="block mx-auto w-full max-w-[420px] rounded-xl border border-indigo-800/50 text-zinc-100 font-bold" style="background:#6a1fa8; min-height:48px !important; margin-top:.6rem; font-size:.9rem !important">¿Cómo llegás hoy? Elegí tu respiración</button>
      </div>`;
    if (ya) ya.outerHTML = html;
    else {
      const antes = el("anandaFrase") || el("anandaPractica");
      const banner = el("directLinkBanner");
      if (antes) antes.insertAdjacentHTML("afterend", html);
      else if (banner) banner.insertAdjacentHTML("beforebegin", html);
      else sec.insertAdjacentHTML("afterbegin", html);
    }
    try { ordenCliente(); } catch (e) {}
    respEnSuLugar();
    try { ponerLikes(); traerLikes(); } catch (e) {}
    setTimeout(() => { jyPrepararPng(l.archivo).catch(() => {}); }, 2500);
  }

  /* debajo de la frase y de Jyotish */
  function respEnSuLugar() {
    const r = el("anandaRespiracion");
    let ancla = el("anandaJyotish") || el("anandaFrase");
    if (!r || !ancla) return;
    const sig = ancla.nextElementSibling;
    if (sig && sig.classList && sig.classList.contains("ananda-desplegar")) ancla = sig;
    if (ancla.nextElementSibling !== r) ancla.after(r);
  }

  const tiendaResp = window.renderPublicStore;
  if (typeof tiendaResp === "function") {
    window.renderPublicStore = function () {
      tiendaResp.apply(this, arguments);
      try { cajaRespiracion(); } catch (e) { console.warn("respiración:", e); }
    };
  }


  /* ======================= arranque ======================= */

  function arrancar() {
    try {
      if (typeof state === "undefined" || !state || !Array.isArray(state.articles)) return;
      const tocados = completarCostos();
      campoTipoGasto();
      camposPedido();
      campoDescuento();
      campoEntregaPedido();
      crearPestanaVentas();
      vendedores();
      campoVendedorPedido();
      crearPestanaInicio();
      try { crearPestanaYoga(); } catch (e) {}
      try { botonResetCalc(); } catch (e) {}
      try { crearPestanaSeguridad(); campoCodigo(); } catch (e) {}
      try { logoCabecera(); } catch (e) {}
      try { botonYoga(); pieYoga(); } catch (e) {}
      try { estiloLetra(); aplicarLetra(escalaLetra()); } catch (e) {}
      botonBuscar();
      try { cajaPresus(); } catch (e) {}
      estiloGrande();
      barraAbajo();
      try { cajaRespaldo(); } catch (e) {}
      try { bloqueReceta(); selectorDescuento(); } catch (e) {}
      try { cabeceraTienda(); campoDescripcionCalc(); pintarTotalesReceta(); aplicarRol(); bloqueUsuarios(); } catch (e) {}
      try { cajaFrase(); } catch (e) {}
      try { arrancarEnCero(); } catch (e) {}
      try { armarCalcSinPrincipal(); recalculate(); cajaProyectos(); } catch (e) {}
      if (tocados > 0) {
        persistState();
        aviso(`Calculé el costo de ${tocados} artículo(s) desde sus placas. Revisalos al editarlos.`, "ℹ️");
      }
      try { refreshAllUI(); } catch (e) {}
    } catch (e) { console.warn("taller:", e); }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(arrancar, 900));
  else setTimeout(arrancar, 900);

  window.anandaTaller = { costoUnit, costoHoy, inventario, resumenMes, clientes, completarCostos, articulosSinCosto, totalConDesc, pintarVentas, vendedores, resumenVendedores, qrMatriz, qrSVG, textoArticulo, paramsBobina, resumenEnvios, modoEntrega, entregaHabitual, armarRespaldo, diasSinRespaldo, pendientes, buscarTodo, presus, totalPresu, textoPresu, tdDe, tdDeBase, paletaHueForge, materialDe, textoCatalogo, recetaEfectiva, recetaDe, insuDe, costoReceta, consumos, aplicarConsumo, nuevaVenta, resumenVenta, ventaDe, listaCompras, textoCompras, comprometido, colaImpresion, textoCola, horasTexto, articulosEtiqueta, filamentosCalc, recetaCalc, rolActual, coloresArt, coloresOfrecidos, sumaColores, textoColores, fraseDelDia, FRASES, practicas, practicasBase, practicaDelDia, textoPractica, practicaOn, minutosTexto, pintarYoga, frasesLista, frasesBase, textoFrase, CITAS, sorteoDelDia, barajada, arranqueVuelta, codigoTOTP, claveTOTP, base32aBytes, codeGsSeguro, probarCandado, estadoDobleFactor, escalaLetra, ESCALAS, leerMensajeWA, buscarArt, rendimiento, fallas, resumenFallas, costoFalla, textoPosteo, textoRinde, IG_YOGA, cuentaPosteo, marcaPosteo, tieneCuerpo, cuerpoConGracias, textoWA, PRACTICAS_WA, IG_PROFE, esDeProfe, NOMBRE_PROFE,
    textoParaBuscadores, textoPosteoArt, dibujarPosteoArt, plataArt,
    zonasEnvio, cuentasCarrito, linkMP, recargoTarjeta, ELEC,
    clases, clasesVisibles, tipoClase, pesoLindo, claseDelDia, esFoto, idDrive, fotoClase,
    armarZip, crc32, ARCHIVOS_APP,
    nivelBobina, bobinasDe, bobinasTexto, sugeridos, claveBob, gastoBobina,
    kriyas, kriyasVisibles, kriyaDelDia, fotoKriya, textoKriyaWA, vistaClienteHTML,
    traerYogaPublico, aplicarYogaPublico, leerYogaGuardado, YOGA_CACHE,
    imagenesDe, fotoDe, carruselHTML, ordenNatural };
})();
