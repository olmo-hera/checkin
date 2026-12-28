// Top 3 de rachas (Olmo 28-dic): página pública que abre el banner del inicio de Fit by Wix. Pide 'podio' al API y pinta solo con
// textContent. Se vuelve a pedir al regresar a la página si ya pasaron 10 min (lo mismo que dura la caché del API).
'use strict';
(() => {
  const API_URL = 'https://www.herazenter.com/_functions/checkinApi', CADA = 10 * 60000;
  const $ = id => document.getElementById(id);
  let pedido = 0, enVuelo = false, hay = false;
  const el = (tag, clase, txt) => { const e = document.createElement(tag); if (clase) e.className = clase; if (txt != null) e.textContent = txt; return e; };
  const valida = x => x && Number.isInteger(x.lugar) && x.lugar >= 1 && x.lugar <= 3 && Number.isInteger(x.dias) && x.dias >= 1 && typeof x.nombre === 'string';

  function avisar(txt, conBoton) { $('avisoTxt').textContent = txt; $('otra').hidden = !conBoton; $('aviso').hidden = false; $('lista').hidden = true; $('fecha').textContent = ''; }
  function pintar(top, t) {
    $('lista').replaceChildren(...top.map(x => {
      const li = el('li', 'l' + x.lugar), dias = el('span', 'dias', String(x.dias)), m = el('span', 'medalla', String(x.lugar));
      m.setAttribute('aria-label', 'Lugar ' + x.lugar); m.setAttribute('role', 'img');
      dias.append(el('small', '', x.dias === 1 ? 'día' : 'días'));
      li.append(m, el('span', 'quien', x.nombre), dias);
      return li;
    }));
    const d = new Date(t);
    $('fecha').textContent = isNaN(d) ? '' : 'Al ' + new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' }).format(d).replace(',', '');
    $('aviso').hidden = true; $('lista').hidden = false; hay = true;
  }
  async function cargar() {
    if (enVuelo) return;
    enVuelo = true; pedido = Date.now();
    const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), 15000);
    try {
      const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, cache: 'no-store', credentials: 'omit', signal: corte.signal, body: JSON.stringify({ accion: 'podio' }) });
      const j = await r.json();
      if (!r.ok || !j || !j.ok || !Array.isArray(j.top)) throw new Error('api');
      const top = j.top.filter(valida);
      if (top.length) pintar(top, j.t); else { hay = false; avisar('Hoy no hay top 3 para mostrar. Vuelve a entrar más tarde.', false); }
    } catch (_) {
      if (!hay) avisar('No pudimos cargar el top 3. Revisa tu internet e inténtalo otra vez.', true);   // si ya había uno, se queda con su fecha
    } finally { clearTimeout(reloj); enVuelo = false; }
  }
  $('otra').addEventListener('click', () => { avisar('Cargando el top 3…', false); cargar(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - pedido > CADA) cargar(); });
  cargar();
})();
