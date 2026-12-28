/* Prueba rápida antes de publicar. Con un servidor local en el puerto 8765
   (npx http-server -p 8765 -c-1 .) correr: node herramientas/prueba-app.js
   Usa datos inventados: nunca toca Drive (bloquea script.google.com).
   Tiene que decir "sin errores de página" y en SIN REGLA solo clases propias
   (lucide-*, ananda*, rc-*, vm-*, etc.), ninguna de Tailwind. */
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pg = await b.newPage({ viewport: { width: 420, height: 900 } });
  const errs = [], ext = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  pg.on('request', r => { const u = r.url(); if (!u.startsWith('http://localhost')) ext.push(u.split('?')[0]); });
  await pg.route(/script\.google\.com/, r => r.abort());
  await pg.goto('http://localhost:8765/index.html?entrar=1');   // con el taller completo
  await pg.waitForTimeout(3000);
  const ingreso = await pg.evaluate(() => {
    const ok = !document.getElementById('loginModal').classList.contains('hidden') && !!document.getElementById('login2FA') && !/entrar/.test(location.search);
    closeModal('loginModal'); return ok;
  });
  const recolectar = () => pg.evaluate(() => { const S = new Set(); document.querySelectorAll('[class]').forEach(e => String(e.getAttribute('class')).split(/\s+/).forEach(c => c && S.add(c))); return [...S]; });
  let todas = new Set(await recolectar());
  const info = await pg.evaluate(() => ({ lucide: typeof lucide, qrAlAbrir: typeof Html5Qrcode, zipAlAbrir: typeof JSZip, icons: document.querySelectorAll('svg.lucide').length }));
  await pg.evaluate(() => {
    state = normalizeState({ settings: {}, articles: [{ id: 'A1', name: 'Yerbera', stock: 1, retailPrice: 500, inStockCatalog: true }], orders: [{ id: 'O1', articleName: 'Yerbera', client: 'Ana', total: 500, status: 'En Producción' }], supplies: [], expenses: [],
      filaments: [{ id: 'F1', brand: 'Bambu Lab', type: 'PLA', variant: 'Basic', color: 'Negro', remainingGrams: 800, price: 900 }] });
    currentUser = { name: 'Prueba', email: 'x' }; isAdminView = true; updateModeVisibility(); refreshAllUI(); });
  for (const t of ['inicio', 'calc', 'stock', 'orders', 'ventas', 'yoga', 'seguridad', 'fallos']) {
    await pg.evaluate(t => { try { setAdminTab(t); } catch (e) {} }, t); await pg.waitForTimeout(300);
    (await recolectar()).forEach(c => todas.add(c));
  }
  for (const f of ['anandaCalidad()', "anandaVerParametros('F1')", 'anandaFalla()', 'anandaVerFallas()', 'anandaPresupuesto()', 'anandaVentaMulti()', 'anandaCola()', 'anandaReporteLikes()']) {
    await pg.evaluate(f => { try { eval(f); } catch (e) {} }, f); await pg.waitForTimeout(200);
    (await recolectar()).forEach(c => todas.add(c));
  }
  /* stock: vender, cancelar y producir mueven el total y el color juntos, y la tienda no ofrece más que el total */
  const stock = await pg.evaluate(() => {
    const previo = state, guardar = persistState;
    persistState = () => {};
    const V = (id, v) => { document.getElementById(id).value = v; };
    const col = (c, s) => ({ color: c, hex: '#111111', filId: '', stock: s });
    const nuevo = () => { state = normalizeState({ settings: {}, orders: [], supplies: [], expenses: [], filaments: [{ id: 'F', brand: 'X', type: 'PLA', color: 'Rojo', remainingGrams: 500, price: 900 }], articles: [
      { id: 'P', code: 'P', name: 'Pesebre', stock: 3, retailPrice: 100, inStockCatalog: true, colores: [col('Hueso', 3)] },
      { id: 'C', code: 'C', name: 'Chirimbolo', stock: 4, retailPrice: 50, inStockCatalog: true, receta: [{ filId: 'F', gramos: 10 }], colores: [col('Rojo', 1), col('Azul', 3)] },
      { id: 'S', code: 'S', name: 'Sin color', stock: 2, retailPrice: 10, inStockCatalog: true }] }); refreshAllUI(); };
    const ve = id => { const a = state.articles.find(x => x.id === id); return [a.stock, ...(a.colores || []).map(c => c.stock)].join(); };
    const R = {};
    const ok = (nombre, id, quiero) => { R[nombre] = ve(id) === quiero || ve(id) + ' y tenía que dar ' + quiero; };
    const rapida = (id, q, c) => { quickSellArticle(id); V('vrQty', q); if (c) V('vrColor', c); anandaConfirmarVenta(id); };
    nuevo(); rapida('P', 2); ok('vender 2 de 3', 'P', '1,1');
    setOrderStatus(state.orders[0].id, 'Cancelado'); ok('cancelar', 'P', '3,3');
    setOrderStatus(state.orders[0].id, 'Vendido'); ok('volver a vender', 'P', '1,1');
    window.confirmTwice = () => true; deleteOrder(state.orders[0].id); ok('borrar', 'P', '3,3');
    rapida('C', 1, 'Rojo'); ok('elegir color', 'C', '3,0,3');
    window.__pedEdit = state.orders[0].id; anandaEditarPedido(state.orders[0].id); V('peColor', 'Azul'); anandaGuardarPedido(); ok('corregir el color', 'C', '3,1,2');
    rapida('S', 1); ok('sin colores', 'S', '1');
    nuevo(); V('ordArticle', 'C'); updateOrderPricePreview(); V('ordQty', 2); V('ordColor', 'Rojo'); V('ordStatus', 'En Producción'); createOrder(); ok('pedido con parte a pedido', 'C', '3,0,3');
    setOrderStatus(state.orders[0].id, 'Cancelado'); ok('cancelar lo no impreso', 'C', '4,1,3');
    nuevo(); anandaVentaMulti(); const f = document.querySelector('.vm-fila');
    f.querySelector('.vm-art').value = 'C'; anandaVmPrecio(f.querySelector('.vm-art')); f.querySelector('.vm-col').value = 'Rojo'; anandaVmGuardar(); ok('venta de varios', 'C', '3,0,3');
    anandaFeria(); anandaFeriaSumar('C', 1); anandaFeriaSumar('P', 1); anandaFeriaCobrar(); anandaFeriaConfirmar(); ok('feria', 'C', '2,0,2'); ok('feria 2', 'P', '2,2'); anandaFeriaCerrar();
    nuevo(); anandaPresupuesto(); V('prArt', 'C'); anandaPresuAgregar(); V('prCliente', 'Ana'); window.__presu.items[0].color = 'Rojo'; anandaPresuGuardar(true); anandaPresuAPedido(window.__presu.id); ok('presupuesto', 'C', '3,0,3');
    nuevo(); anandaProducir('C'); V('prodUnid', 2); V('prodColor', 'Rojo'); anandaConfirmarProd(); ok('producir', 'C', '6,3,3');
    anandaDeshacerConsumo(state.settings.consumos[0].id); ok('deshacer producción', 'C', '4,1,3');
    openEditArticleModal('P'); V('editArtStock', 5); saveEditedArticle(); ok('stock a mano', 'P', '5,5');
    // pedido viejo, sin el dato de qué salió
    nuevo(); state.orders.unshift({ id: 'V1', articleId: 'P', articleName: 'Pesebre', qty: 1, total: 100, status: 'Vendido' }); setOrderStatus('V1', 'Cancelado'); ok('cancelar uno viejo', 'P', '4,4');
    state.articles[0].stock = 0; R['tienda sin stock'] = anandaStockCliente(state.articles[0]) === 0;
    anandaCerrarModalT(); state = previo; persistState = guardar; refreshAllUI();
    return R;
  });
  const stockOk = Object.values(stock).every(x => x === true);
  console.log('STOCK Y COLORES:', stockOk ? 'bien' : 'MAL', JSON.stringify(stock));
  /* tips y fallos: el buscador encuentra, la lámina abre y "Anotar" deja el motivo puesto */
  const fallosOk = await pg.evaluate(() => {
    anandaCerrarModalT(); setAdminTab('fallos');
    const cuantos = () => document.querySelectorAll('.ananda-fa-mini').length;
    const todos = cuantos();
    anandaFalloBuscar('telaraña');
    const uno = cuantos() === 1;
    anandaVerFallo('hilos');
    const lamina = /Cómo arreglarlo/.test(document.getElementById('anandaModalT').textContent);
    anandaFalloAnotar('hilos');
    const motivo = document.getElementById('faMotivo').value === 'Hilos (stringing)';
    anandaCerrarModalT(); anandaFalloBuscar('');
    return todos >= 20 && uno && lamina && motivo;
  });
  console.log('TIPS Y FALLOS:', fallosOk ? 'bien' : 'MAL');
  (await recolectar()).forEach(c => todas.add(c));
  await pg.evaluate(() => { anandaCerrarModalT(); setAdminTab('inicio'); });
  await pg.waitForTimeout(300);
  const iconos = await pg.evaluate(async () => {
    const sinIcono = [...new Set([...document.querySelectorAll('i[data-lucide]')].map(i => i.getAttribute('data-lucide')))];
    const qr = await cargarLib(LIB_QR), zip = await cargarLib(LIB_ZIP);
    return { sinIcono, qr: qr && typeof Html5Qrcode, zip: zip && typeof JSZip };
  });
  /* la tienda del cliente: cada pestaña muestra solo lo suyo y el buscador encuentra */
  const tienda = await pg.evaluate(async () => {
    isAdminView = false; updateModeVisibility();
    const seVe = id => { const e = document.getElementById(id); return !!e && e.getBoundingClientRect().height > 0; };
    anandaPestana('catalogo');
    const cat = seVe('publicGrid') && seVe('anandaInvitacion') && !seVe('anandaRespiracion') && !seVe('anandaReiki');
    document.getElementById('anandaInvitacion').click();   // el aviso lleva a la pestaña de yoga
    const yoga = !seVe('publicGrid') && ['anandaRespiracion', 'anandaMeditacion', 'anandaReiki', 'anandaPractica', 'anandaFrase'].every(seVe);   // lo de hoy, ya desplegado
    /* el cliente ve solo la de hoy: ni botones de "ver todas" ni forma de abrir las listas */
    const verTodas = [...document.querySelectorAll('#publicStoreView [onclick]')].filter(b => /anandaBiblioteca\(|Todas\(|Todos\(/.test(b.getAttribute('onclick')));
    for (const t of ['todo', 'jyotish', 'respiraciones', 'kriyas']) await anandaBiblioteca(t);
    await anandaRespiracionTodas(); anandaKriyasTodos(); anandaClasesTodas();
    const soloHoy = verTodas.length >= 4 && verTodas.every(b => b.getBoundingClientRect().height === 0)
      && !document.getElementById('anandaBiblioteca') && !document.getElementById('anandaRespiraciones');
    /* el buscador con todo es del taller */
    isAdminView = true; updateModeVisibility(); setAdminTab('yoga');
    const enTaller = [...document.querySelectorAll('#tyDelDia [onclick^="anandaRespiracionTodas("]')].some(b => b.getBoundingClientRect().height > 0);
    await anandaBiblioteca('jyotish');
    document.getElementById('bibBuscar').value = 'sol áries'; anandaBibliotecaPintar(true);
    const busca = document.querySelectorAll('#bibLista .bib-fila').length === 1;
    await anandaBiblioteca('reiki');   // láminas de Gendai Reiki y prácticas para leer
    const reiki = document.querySelectorAll('#bibLista .bib-fila img').length >= 49 && /Gendai Reiki/.test(document.getElementById('bibLista').textContent)
      && !!document.getElementById('anandaReiki');
    await anandaBiblioteca('meditaciones');   // las láminas de meditaciones, con su buscador
    const cuantasMed = parseInt(document.getElementById('bibCuenta').textContent, 10);
    document.getElementById('bibBuscar').value = 'sahasrara cono'; anandaBibliotecaPintar(true);
    document.querySelector('#bibLista .bib-fila').click();
    const medGrande = document.querySelector('#anandaMeditacionGrande img');
    const meditaciones = cuantasMed >= 125 && !!medGrande && /Sahasrara/.test(medGrande.alt);
    if (medGrande) document.getElementById('anandaMeditacionGrande').remove();
    return { cat, yoga, soloHoy, enTaller, busca, reiki, meditaciones };
  });
  /* base de conocimiento: solo la cuenta principal; ni el cliente ni otro usuario del taller la ven o la abren, y sin la llave no se abre nada */
  const base = await pg.evaluate(async () => {
    const abierta = () => !!document.getElementById('anandaBase');
    await anandaBase('clases');
    const seVeBase = () => { const e = document.getElementById('tyBase'); return !!e && e.getBoundingClientRect().height > 0; };
    const cliente = !abierta() && !seVeBase();
    isAdminView = true; updateModeVisibility(); setAdminTab('yoga');
    await anandaBase('clases');
    const otro = !abierta() && !seVeBase();
    const antes = currentUser; currentUser = { name: 'Prueba', email: 'creacionesananda.uy@gmail.com' }; setAdminTab('yoga');
    const entrada = seVeBase();
    await anandaBase('clases');
    const pide = !!document.getElementById('bcPegar');
    document.getElementById('bcPegar').value = 'A'.repeat(43);
    await anandaBaseGuardarLlave();
    const falsa = !state.settings.bcLlave && !localStorage.getItem('ananda_base_llave') && !document.getElementById('bcLista');
    anandaBaseCerrar(); currentUser = antes; isAdminView = false; updateModeVisibility();
    return { cliente, otro, entrada, pide, falsa };
  });
  const baseOk = Object.values(base).every(Boolean);
  console.log('BASE DE CONOCIMIENTO:', baseOk ? 'bien' : 'MAL', JSON.stringify(base));
  /* Yoga en el taller: están las herramientas y el buscador trae Editar y Borrar */
  const yogaTaller = await pg.evaluate(async () => {
    const b = document.getElementById('anandaBiblioteca'); if (b) b.remove();
    isAdminView = true; updateModeVisibility(); setAdminTab('yoga');
    const cajas = ['anandaKriyaPanel', 'anandaClasesPanel', 'tyPracticaPanel', 'anandaFrasesPanel', 'anandaBtnPosteo'];
    ['kriya', 'clase', 'practica', 'frase', 'postear'].forEach(c => anandaTallerAbrir(c, true));
    const herramientas = cajas.every(id => { const e = document.getElementById(id); return !!e && e.getBoundingClientRect().height > 0; });
    await anandaBiblioteca('practicas');
    const acciones = /Editar/.test(document.getElementById('bibLista').textContent);
    return { herramientas, acciones };
  });
  console.log('YOGA DEL TALLER:', JSON.stringify(yogaTaller));
  (await recolectar()).forEach(c => todas.add(c));
  await pg.evaluate(() => document.getElementById('anandaBiblioteca').remove());
  console.log('PESTAÑAS DE LA TIENDA:', JSON.stringify(tienda));
  (await recolectar()).forEach(c => todas.add(c));
  console.log('ICONOS SIN DIBUJAR:', iconos.sinIcono.join(' ') || 'ninguno', '| QR al pedirlo:', iconos.qr, '| ZIP al pedirlo:', iconos.zip);
  const faltan = await pg.evaluate(cls => {
    const sels = [];
    for (const sh of document.styleSheets) { try { for (const r of sh.cssRules) collect(r); } catch (e) {} }
    function collect(r) { if (r.selectorText) sels.push(r.selectorText); if (r.cssRules) for (const x of r.cssRules) collect(x); }
    const txt = sels.join('\n');
    const escCss = c => CSS.escape(c);
    return cls.filter(c => !txt.includes('.' + escCss(c)));
  }, [...todas]);
  console.log(JSON.stringify(info), 'clases:', todas.size);
  console.log('SIN REGLA:', faltan.join(' '));
  console.log('EXTERNOS:', [...new Set(ext)].join(' '));
  /* la kriya del día: 57 días, 57 distintas, sin repetir aunque se saque o agregue una; y si la app queda abierta, cambia sola al otro día */
  const pd = await b.newPage({ viewport: { width: 420, height: 900 } });
  pd.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  await pd.route(/script\.google\.com/, r => r.abort());
  await pd.clock.install({ time: new Date(2026, 11, 23, 23, 58) });
  await pd.goto('http://localhost:8765/index.html?kriya=K7');
  await pd.waitForFunction(() => window.anandaTaller);
  await pd.clock.runFor(3000);
  const kriyaEnPantalla = () => pd.evaluate(() => {
    const e = document.querySelector('#anandaKriya img');
    return { ve: e ? e.alt : '', toca: anandaTaller.kriyaDelDia().titulo };
  });
  const reparto = await pd.evaluate(() => {
    const T = anandaTaller, dia = d => new Date(Date.UTC(2026, 11, 24 + d)).toISOString().slice(0, 10);
    const todas = T.KRIYAS_SERIE.map((k, i) => ({ id: 'K' + i, serie: k.id, titulo: k.titulo, nombre: 'a.jpg', visible: true, fecha: '2026-12-14',
      url: 'https://drive.google.com/file/d/prueba-prueba-prueba-prueba-' + i + '/view' }));
    const salen = lista => { state.settings.kriyas = lista; return Array.from({ length: 171 }, (_, d) => T.kriyaDelDia(dia(d)).id); };
    const seguidas = v => v.some((x, i) => v.slice(Math.max(0, i - 7), i).includes(x));
    const a = salen(todas), sin = salen(todas.filter(k => k.serie !== 'kb04'));
    const mas = salen(todas.concat({ id: 'MIA', titulo: 'Mía', nombre: 'm.jpg', url: 'https://x/', visible: true, fecha: dia(10) }));
    const tipo = id => (todas.find(k => k.id === id) || {}).serie && T.KRIYAS_SERIE.find(s => s.id === todas.find(k => k.id === id).serie).tipo;
    const r = { vuelta: new Set(a.slice(0, 57)).size, repite: seguidas(a) || seguidas(sin) || seguidas(mas),
      tipoSeguido: a.some((x, i) => i && tipo(x) === tipo(a[i - 1])), agregarNoMueve: a.slice(0, 11).join() === mas.slice(0, 11).join() };
    state.settings.kriyas = todas; renderPublicStore();
    return r;
  });
  /* la respiración del día: las 40 distintas y nunca dos días seguidos para el mismo estado */
  const respira = await pd.evaluate(async () => {
    const L = await (await fetch('respiraciones/laminas.json')).json();
    const v = Array.from({ length: L.length * 2 }, (_, d) => anandaTaller.respDelDia(new Date(Date.UTC(2026, 11, 24 + d)).toISOString().slice(0, 10)).i);
    return { vuelta: new Set(v.slice(0, L.length)).size === L.length,
      parecidas: v.some((x, i) => i && L[x][4].some(e => L[v[i - 1]][4].includes(e))) };
  });
  /* la meditación del día: todas distintas, nunca dos días seguidos del mismo tema, y cada lámina existe */
  const med = await pd.evaluate(async () => {
    const L = await (await fetch('meditaciones/laminas.json')).json();
    const v = Array.from({ length: L.length }, (_, d) => anandaTaller.medDelDia(new Date(Date.UTC(2026, 11, 24 + d)).toISOString().slice(0, 10)).i);
    const faltan = (await Promise.all(L.map(async x => (await fetch('meditaciones/' + x[0], { method: 'HEAD' })).ok ? '' : x[0]))).filter(Boolean);
    return { vuelta: new Set(v).size === L.length, seguidas: v.some((x, i) => i && L[x][4] === L[v[i - 1]][4]), faltan };
  });
  const medOk = med.vuelta && !med.seguidas && !med.faltan.length;
  console.log('MEDITACIÓN DEL DÍA:', medOk ? 'bien' : 'MAL', JSON.stringify(med));
  /* secciones de láminas en movimiento (Asana Vidya…): igual que la meditación, con sus láminas y su video */
  const secciones = await pd.evaluate(async () => {
    const mal = [];
    for (const s of anandaTaller.SECCIONES) {
      const L = await (await fetch(s.carpeta + '/lista.json')).json();
      const v = Array.from({ length: L.length + 1 }, (_, d) => anandaTaller.secDelDia(s, new Date(Date.parse(s.desde) + d * 86400000).toISOString().slice(0, 10)));
      if (new Set(v.map(x => x.id)).size !== L.length) mal.push(s.clave + ': repite antes de dar la vuelta');
      if (v.some((x, i) => i && x.tema === v[i - 1].tema)) mal.push(s.clave + ': dos días seguidos del mismo tema');
      const rutas = L.flatMap(x => (s.sinVideo || x.video === false ? [] : [s.carpeta + '/video/' + x.id + '.mp4']).concat(Array.from({ length: x.n }, (_, i) => s.carpeta + '/' + x.id + '/' + String(i + 1).padStart(2, '0') + '.webp')));
      for (let i = 0; i < rutas.length; i += 100)   /* de a 100: con cientos a la vez el navegador corta pedidos */
        mal.push(...(await Promise.all(rutas.slice(i, i + 100).map(async r => (await fetch(r, { method: 'HEAD' })).ok ? '' : 'falta ' + r))).filter(Boolean));
      const caja = document.getElementById(s.caja);
      if (!caja || caja.dataset.i !== anandaTaller.secDelDia(s).id || caja.querySelectorAll('.anandaHoja img').length < 2) mal.push(s.clave + ': no se ve la de hoy');
    }
    return mal;
  });
  console.log('SECCIONES EN MOVIMIENTO:', secciones.length ? 'MAL ' + secciones.slice(0, 8).join(' | ') : 'bien');
  /* lo que se comparte a Instagram sale cuadrado: si es más alto que ancho, el celular le corta título y pie */
  const compartidas = await pd.evaluate(async () => {
    const antes = { can: navigator.canShare, share: navigator.share }, medidas = {};
    let archivos = [];
    navigator.canShare = () => true;
    navigator.share = async d => { archivos = d.files || []; };
    for (const f of ['Jyotish', 'Respiracion', 'Meditacion', 'Reiki', 'Cielo']) {
      archivos = [];
      await window['ananda' + f + 'Compartir'](f === 'Cielo' ? undefined : 0);
      const m = archivos[0] && await createImageBitmap(archivos[0]);
      medidas[f] = m ? m.width + 'x' + m.height : 'nada';
    }
    navigator.canShare = antes.can; navigator.share = antes.share;
    return medidas;
  });
  const cuadradasOk = Object.values(compartidas).every(m => /^(\d+)x\1$/.test(m));
  console.log('LÁMINAS PARA INSTAGRAM:', cuadradasOk ? 'bien' : 'MAL', JSON.stringify(compartidas));
  const respAntes = await pd.evaluate(() => document.querySelector('#anandaRespiracion img').alt);
  const link = await kriyaEnPantalla();
  await pd.clock.runFor(4 * 60000);
  const otroDia = await kriyaEnPantalla();
  const respDespues = await pd.evaluate(() => document.querySelector('#anandaRespiracion img').alt);
  const respOk = respira.vuelta && !respira.parecidas && respAntes !== respDespues;
  console.log('RESPIRACIÓN DEL DÍA:', respOk ? 'bien' : 'MAL', JSON.stringify({ respira, respAntes, respDespues }));
  const kriyaOk = reparto.vuelta === 57 && !reparto.repite && !reparto.tipoSeguido && reparto.agregarNoMueve && /caderas/.test(link.ve) && otroDia.ve.startsWith(otroDia.toca) && otroDia.toca !== link.toca && !/kriya=/.test(pd.url());
  console.log('KRIYA DEL DÍA:', kriyaOk ? 'bien' : 'MAL', JSON.stringify({ reparto, link, otroDia, url: pd.url() }));
  console.log('ACCESO AL TALLER:', ingreso ? 'bien' : 'MAL');
  console.log(errs.join('\n') || 'sin errores de página');
  await b.close();
  const propias = /^(lucide|ananda|bib-|rc-|vm-|ped-|fil-|admin-panel$|py-0\.2$)/;
  const twFaltan = faltan.filter(c => !propias.test(c));
  if (errs.length || !ingreso || !stockOk || !fallosOk || !kriyaOk || !respOk || iconos.sinIcono.length || twFaltan.length || !tienda.cat || !tienda.yoga || !tienda.soloHoy || !tienda.enTaller || !tienda.busca || !tienda.reiki || !tienda.meditaciones || !medOk || secciones.length || !baseOk || !cuadradasOk || !yogaTaller.herramientas || !yogaTaller.acciones) {
    console.log('FALLÓ. Clases sin estilo:', twFaltan.join(' ') || '-');
    process.exit(1);
  }
  console.log('TODO BIEN');
})();
