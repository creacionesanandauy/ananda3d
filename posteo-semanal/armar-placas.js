/* Arma las placas de frase y práctica para una lista de días, usando la app
   local (puerto 8765) y el estado de Drive (estado_AAAA-MM-DD.json).
   uso: node semana.js estado.json carpetaSalida 2026-12-21:practica 2026-12-22:frase ... */
const { chromium } = require('playwright');
const fs = require('fs');
const [,, estadoPath, salida, ...dias] = process.argv;
const estado = JSON.parse(fs.readFileSync(estadoPath, 'utf8'));
(async () => {
  const b = await chromium.launch();
  const res = [];
  for (const d of dias) {
    const [fecha, tipo] = d.split(':');
    const ctx = await b.newContext({ viewport: { width: 420, height: 900 } });
    const pg = await ctx.newPage();
    await pg.clock.setFixedTime(new Date(fecha + 'T09:00:00-03:00'));
    await pg.route(/script\.google\.com/, r => r.abort());
    await pg.addInitScript(() => { try { localStorage.setItem('ananda_cuenta_posteo', 'yoga'); } catch (e) {} });
    await pg.goto('http://localhost:8765/index.html');
    await pg.waitForTimeout(2500);
    const r = await pg.evaluate(async ([est, tipo]) => {
      state = normalizeState(est);
      await anandaPosteo(tipo);
      return { url: window.__posteoURL, txt: window.__posteoTxt };
    }, [estado, tipo]);
    if (!r.url) { res.push({ fecha, tipo, error: 'sin imagen' }); await ctx.close(); continue; }
    const archivo = `yoga-${fecha}-${tipo}.png`;
    fs.writeFileSync(`${salida}/${archivo}`, Buffer.from(r.url.split(',')[1], 'base64'));
    res.push({ fecha, tipo, archivo, texto: r.txt });
    await ctx.close();
  }
  fs.writeFileSync(`${salida}/semana.json`, JSON.stringify(res, null, 2));
  console.log(JSON.stringify(res.map(x => [x.fecha, x.tipo, x.archivo || x.error, (x.texto || '').slice(0, 60)])));
  await b.close();
})();
