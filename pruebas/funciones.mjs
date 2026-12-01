// Pruebas de funcionamiento: usa formularios y botones como un visitante y revisa el resultado.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';

import { fileURLToPath } from 'node:url';
import os from 'node:os';
// Uso: node pruebas/funciones.mjs   (abre las páginas directo del disco; necesita google-chrome)
// Usa los formularios y botones como un visitante y revisa el resultado. Termina con «N de M pruebas pasaron».
const root = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[3] || os.tmpdir();
const port = 9339;
const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, '--user-data-dir=' + path.join(base, 'yalech-pruebas-menus'), 'about:blank'], { stdio: 'ignore' });
let ws, id = 0; const pending = new Map();
const send = (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

// Próximas fechas por día de la semana (0=dom), en formato yyyy-mm-dd
const plus = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const next = (dow, plusWeeks = 1) => { const d = new Date(); d.setDate(d.getDate() + ((dow - d.getDay() + 7) % 7) + 7 * plusWeeks); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Helpers que se inyectan en la página
const HELP = `
  window.__opened = [];
  window.open = (u) => { window.__opened.push(decodeURIComponent(u)); return null; };
  window.set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
  window.check = (sel) => { const el = document.querySelector(sel); el.checked = true; el.dispatchEvent(new Event('change', {bubbles:true})); };
  window.submit = (sel) => document.querySelector(sel).requestSubmit();
  window.txt = (sel) => document.querySelector(sel)?.textContent.trim();
  window.vis = (sel) => { const el = document.querySelector(sel); return !!el && el.checkVisibility(); };
`;

const tests = [
  ['taqueria/index.html?mesa=7', 'Menú: el QR de la mesa 7 muestra «Mesa 7» y el mesero sabe cuál', `
    ({ ok: txt('[data-mesa]') === 'Mesa 7' && decodeURIComponent(document.querySelector('[data-mesero]').href).includes('en la mesa 7'), info: txt('[data-mesa]') })`],
  ['taqueria/index.html?mesa=abc', 'Menú: mesa alterada (?mesa=abc) no aparece', `
    ({ ok: !vis('[data-mesa]'), info: 'sin mesa' })`],
  ['taqueria/index.html', 'Menú: filtro Vegetariano deja solo platillos vegetarianos', `
    document.querySelector('[data-filter=veg]').click();
    const vis2 = [...document.querySelectorAll('[data-dish]')].filter(li => !li.hidden);
    ({ ok: vis2.length === 5 && vis2.every(li => li.dataset.tags.includes('veg')) && document.querySelector('#bebidas').hidden, info: vis2.length + ' platillos' })`],
  ['taqueria/index.html', 'Menú: buscar «pastor» sin acento encuentra los de pastor', `
    set('[data-search]', 'PASTOR'); const n = [...document.querySelectorAll('[data-dish]')].filter(li => !li.hidden).length;
    set('[data-search]', 'xyz123'); const vacio = vis('[data-empty]');
    ({ ok: n >= 4 && vacio, info: n + ' resultados; vacío con texto raro' })`],
  ['taqueria/index.html', 'Menú: 2 tacos de pastor con queso y harina = $88', `
    sessionStorage.clear(); pedido.length = 0; pintarBarra();
    document.querySelector('[data-dish=pastor] button').click();
    check('[name=o-tortilla][value=harina]'); document.querySelector('[name=o-extras][value=queso]').click(); document.querySelector('[data-step="1"]').click();
    const btn = txt('[data-dish-total]'); document.querySelector('[data-add]').click();
    ({ ok: btn === '$88' && txt('[data-total]') === '$88' && txt('[data-count]') === '2', info: btn + ' · barra ' + txt('[data-total]') })`],
  ['taqueria/index.html?mesa=12', 'Menú: pedido llega por WhatsApp con mesa, opciones, nota y total', `
    sessionStorage.clear(); pedido.length = 0;
    document.querySelector('[data-dish=pastor] button').click(); set('[data-dish-form] [name=nota]', 'sin cebolla'); document.querySelector('[data-step="1"]').click(); document.querySelector('[data-add]').click();
    document.querySelector('[data-dish=fresa] button').click(); check('[name=o-tamano][value=litro]'); document.querySelector('[data-add]').click();
    document.querySelector('[data-open-order]').click(); submit('[data-order-form]'); const m = __opened[0] || '';
    sessionStorage.clear();
    ({ ok: m.includes('Mesa 12') && m.includes('2 × Taco al pastor — $56') && m.includes('Nota: sin cebolla') && m.includes('Agua de fresa con crema (Litro) — $60') && m.includes('Total: $116'), info: m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  ['taqueria/index.html', 'Menú: sin número de mesa avisa y no envía', `
    sessionStorage.clear(); pedido.length = 0;
    document.querySelector('[data-dish=elote] button').click(); document.querySelector('[data-add]').click();
    document.querySelector('[data-open-order]').click(); submit('[data-order-form]');
    const r = { ok: __opened.length === 0 && vis('#order .form-error'), info: txt('#order .form-error') }; sessionStorage.clear(); ({ ...r })`],
  ['taqueria/index.html', 'Menú: (prepara) guarda un pedido alterado', `
    sessionStorage.setItem('lumbre-pedido', JSON.stringify([{ id: 'pastor', qty: 999, opc: { tortilla: 'oro', extras: ['queso', 'diamante'] }, nota: 'x'.repeat(500) }, { id: 'no-existe', qty: 3 }, 'basura']));
    ({ ok: true, info: 'guardado' })`],
  ['taqueria/index.html', 'Menú: pedido alterado se limpia al abrir (sin precios inventados)', `
    const l = pedido[0]; const r = { ok: pedido.length === 1 && l.qty === 50 && l.opc.tortilla === 'maiz' && l.opc.extras.join() === 'queso' && l.nota.length === 80 && txt('[data-total]') === '$2,000', info: JSON.stringify(l.opc) + ' · ' + txt('[data-total]') };
    sessionStorage.clear(); ({ ...r })`],
  ['cafeteria/index.html', 'Café: para llevar pide nombre, no mesa, y avisa sin nombre', `
    sessionStorage.clear(); pedido.length = 0;
    document.querySelector('[data-dish=latte] button').click(); check('[name=o-leche][value=avena]'); check('[name=o-tamano][value=grande]'); document.querySelector('[data-add]').click();
    document.querySelector('[data-open-order]').click(); check('[name=entrega][value=llevar]'); submit('[data-order-form]');
    const sinNombre = __opened.length === 0 && vis('#order .form-error') && !vis('[name=mesa]');
    set('[data-order-form] [name=nombre]', 'Ana'); submit('[data-order-form]'); const m = __opened[0] || ''; sessionStorage.clear();
    ({ ok: sinNombre && m.includes('Pedido Brisa Café · Para llevar') && m.includes('1 × Latte (Grande (12 oz), Avena) — $82') && m.includes('Nombre: Ana'), info: m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  ['cafeteria/index.html', 'Café: filtro Fríos deja solo bebidas frías', `
    document.querySelector('[data-filter=frio]').click(); const v = [...document.querySelectorAll('[data-dish]')].filter(li => !li.hidden);
    ({ ok: v.length === 4 && v.every(li => li.dataset.tags.includes('frio')), info: v.length + ' bebidas' })`],
  ['pizzeria/index.html?mesa=3', 'Pizza: familiar con orilla rellena y pepperoni extra = $409', `
    sessionStorage.clear(); pedido.length = 0;
    document.querySelector('[data-dish=pastor] button').click(); check('[name=o-tamano][value=familiar]'); check('[name=o-orilla][value=rellena]'); document.querySelector('[name=o-extras][value=pepperoni]').click();
    const t = txt('[data-dish-total]'); document.querySelector('[data-add]').click(); document.querySelector('[data-open-order]').click(); submit('[data-order-form]');
    const m = __opened[0] || ''; sessionStorage.clear();
    ({ ok: t === '$409' && m.includes('🍕 Pedido Forno Nove · Mesa 3') && m.includes('Familiar (8 reb.), Rellena de queso, + Pepperoni') && txt('.dish[data-dish=pastor] .dish-meta b') === 'Desde $189', info: t + ' · ' + m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  ['mariscos/index.html?mesa=9', 'Mariscos: solo en mesa (sin «para llevar») y picor en el pedido', `
    sessionStorage.clear(); pedido.length = 0;
    document.querySelector('[data-dish=verde] button').click(); check('[name=o-picor][value=llore]'); document.querySelector('[data-add]').click();
    document.querySelector('[data-open-order]').click(); const sinLlevar = !document.querySelector('[name=entrega]'); submit('[data-order-form]');
    const m = __opened[0] || ''; sessionStorage.clear();
    ({ ok: sinLlevar && m.includes('🦐 Pedido El Muelle · Mesa 9') && m.includes('Aguachile verde (Que llore) — $185'), info: m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  // ---------- Bar ----------
  ['bar/index.html?mesa=7', 'Bar: el aviso de hora feliz dice algo con sentido', `
    const t = txt('[data-happy] span');
    ({ ok: /hora feliz/i.test(t) && /6:00 PM/.test(t) && /8:00 PM/.test(t), info: t })`],
  ['bar/index.html?mesa=7', 'Bar: michelada artesanal con clamato = $120 y llega con la mesa', `
    document.querySelector('[data-dish="michelada"] button').click();
    check('[name="o-chela"][value="artesanal"]'); check('[name="o-estilo"][value="clamato"]');
    const enHoja = txt('[data-dish-total]'); document.querySelector('[data-add]').click();
    document.querySelector('[data-open-order]').click(); submit('[data-order-form]'); const m = __opened[0] || '';
    ({ ok: enHoja === '$120' && m.includes('🍻 Pedido La Cantinita · Mesa 7') && m.includes('Michelada (Artesanal de la casa, Con clamato) — $120'), info: enHoja + ' | ' + m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  ['bar/index.html', 'Bar: filtro «Sin alcohol» deja solo bebidas sin alcohol', `
    document.querySelector('[data-filter="sin"]').click();
    const vis = [...document.querySelectorAll('[data-dish]')].filter(li => !li.hidden).map(li => li.dataset.dish);
    ({ ok: vis.join() === 'agua,virgen,refresco', info: vis.join(', ') })`],
  // ---------- Sushi ----------
  ['sushi/index.html', 'Sushi: arma tu rollo (salmón, mango, empanizado) = $180', `
    document.querySelector('[data-dish="arma-tu-rollo"] button').click();
    check('[name="o-base"][value="salmon"]'); check('[name="o-dentro"][value="mango"]'); check('[name="o-dentro"][value="queso"]'); check('[name="o-fuera"][value="empanizado"]');
    ({ ok: txt('[data-dish-total]') === '$180', info: txt('[data-dish-total]') })`],
  ['sushi/index.html', 'Sushi: para llevar pide nombre y el mensaje lo dice', `
    document.querySelector('[data-dish="philadelphia"] button').click(); document.querySelector('[data-add]').click();
    document.querySelector('[data-open-order]').click(); check('[name=entrega][value=llevar]'); submit('[data-order-form]');
    const sinNombre = __opened.length === 0 && vis('#order .form-error');
    set('[data-order-form] [name=nombre]', 'Andrés'); submit('[data-order-form]'); const m = __opened[0] || '';
    ({ ok: sinNombre && m.includes('🍣 Pedido Kaizen Sushi · Para llevar') && m.includes('Nombre: Andrés') && m.includes('Total: $135'), info: m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  // ---------- Fonda ----------
  ['fonda/index.html?mesa=3', 'Fonda: el pizarrón y la comida corrida muestran el menú de hoy', `
    const dia = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'][new Date().getDay()];
    document.querySelector('[data-dish="corrida"] button').click();
    const opciones = [...document.querySelectorAll('[name="o-guisado"]')].map(i => i.closest('label').textContent.trim());
    const pizarron = [...document.querySelectorAll('[data-hoy-guisado] li')].map(li => li.textContent);
    ({ ok: txt('[data-hoy-dia]') === dia && opciones.length === pizarron.length && opciones.every((o, i) => o.startsWith(pizarron[i])) && txt('[data-tab="corrida"]').includes(dia), info: dia + ': ' + pizarron.join(', ') })`],
  ['fonda/index.html?mesa=3', 'Fonda: corrida con el segundo guisado y postre = $115 en el pedido', `
    document.querySelector('[data-dish="corrida"] button').click();
    document.querySelectorAll('[name="o-guisado"]')[1].click(); check('[name="o-postre"][value="postre"]');
    const g = document.querySelectorAll('[name="o-guisado"]')[1].closest('label').querySelector('span').textContent;
    document.querySelector('[data-add]').click(); document.querySelector('[data-open-order]').click(); submit('[data-order-form]'); const m = __opened[0] || '';
    ({ ok: m.includes('Mesa 3') && m.includes(g) && m.includes('+ Postre del día') && m.includes('Total: $115'), info: m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
  // ---------- QR por mesa ----------
  ['qr.html', 'QR: genera 12 códigos con su número de mesa', `
    submit('[data-form]'); const c = [...document.querySelectorAll('.card')];
    ({ ok: c.length === 12 && c[0].dataset.url.endsWith('taqueria/?mesa=1') && c[11].dataset.url.endsWith('?mesa=12') && !!c[0].querySelector('svg') && txt('.card-mesa') === 'Mesa 1' && vis('[data-print]'), info: c.length + ' QR; ' + c[11].dataset.url.split('/').slice(-2).join('/') })`],
  ['qr.html', 'QR: enlace propio que no es http(s) se rechaza', `
    set('[name=menu]', 'otro'); set('[name=url]', 'javascript:alert(1)'); submit('[data-form]');
    ({ ok: document.querySelectorAll('.card').length === 0 && vis('[data-error]'), info: txt('[data-error]') })`],
  ['qr.html', 'QR: enlace propio https y 61 mesas: avisa; con 3 mesas sí genera', `
    set('[name=menu]', 'otro'); set('[name=url]', 'https://mimenu.com/carta'); set('[name=mesas]', '61'); submit('[data-form]'); const e = vis('[data-error]');
    set('[name=mesas]', '3'); submit('[data-form]'); const c = [...document.querySelectorAll('.card')];
    ({ ok: e && c.length === 3 && c[2].dataset.url === 'https://mimenu.com/carta?mesa=3', info: c.map(x => x.dataset.url).join(' ') })`],
  ['qr.html', 'QR: el nombre del negocio se escribe como texto (no como HTML)', `
    set('[name=nombre]', '<img src=x onerror=alert(1)>Tacos'); set('[name=mesas]', '1'); submit('[data-form]');
    ({ ok: !document.querySelector('.card img') && txt('.card-name').startsWith('<img'), info: txt('.card-name') })`],
  // ---------- Portada ----------
  ['index.html', 'Portada: 7 menús en el carrusel con contador', `
    ({ ok: document.querySelectorAll('.item').length === 7 && txt('.rail-count') === '1 de 7', info: txt('.rail-count') })`],
  ['index.html', 'Portada: «Lo quiero» en Sushi abre el cotizador con el ejemplo', `
    document.querySelector('[data-ejemplo="Sushi"]').click(); document.querySelector('[data-cz-next]').click(); set('.cz [name=nombre]', 'Laura'); submit('.cz form'); const m = __opened[0] || '';
    ({ ok: m.includes('Menú') && m.includes('Sushi') && m.includes('Laura'), info: m.split('text=')[1]?.replace(/\\n/g,' | ') })`],
];

try {
  let info;
  for (let t = 0; t < 40; t++) { try { info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(250); } }
  ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m); pending.delete(m.id); } });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId); await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);

  let pass = 0;
  const lista = process.env.ONLY ? tests.filter(t => t[0].includes(process.env.ONLY)) : tests;
  for (const [page, name, code] of lista) {
    const [file, q] = page.split('?');
    await send('Page.navigate', { url: 'file://' + path.join(root, file) + (q ? '?' + q : '') }, sessionId);
    await sleep(1500);
    await send('Runtime.evaluate', { expression: HELP }, sessionId);
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${code.trim().replace(/;?\s*\(\{/, ';return ({')} })()`, returnByValue: true, awaitPromise: true }, sessionId);
    const v = r.result?.value || { ok: false, info: r.exceptionDetails?.exception?.description || JSON.stringify(r).slice(0, 200) };
    if (v.ok) pass++;
    console.log(`${v.ok ? '✓' : '✗'} ${name}\n    ${v.info}`);
  }
  console.log(`\n${pass} de ${lista.length} pruebas pasaron`);
} finally { ws?.close(); chrome.kill(); }
