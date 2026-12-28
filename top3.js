// Rachas (Olmo 28-dic): página que abre el banner del inicio de Fit by Wix. El top 10 es público ('podio'; la dirección sigue siendo /top3). Con correo y los 4 últimos
// del celular ('rachaEntrar') se ve la lista completa con su renglón marcado ('rachaLista'). Pinta solo con textContent. Lo único
// que guarda es el pase firmado, en su propia llave; ni correo, ni dígitos, ni nombres.
'use strict';
(() => {
  const API_URL = /\.?localhost$/.test(location.hostname) ? '/_functions/checkinApi' : 'https://www.herazenter.com/_functions/checkinApi';
  const LLAVE = 'hera_racha_pase', CADA = 10 * 60000;
  const $ = id => document.getElementById(id);
  const el = (tag, clase, txt) => { const e = document.createElement(tag); if (clase) e.className = clase; if (txt != null) e.textContent = txt; return e; };
  const plural = n => (n === 1 ? 'día' : 'días');
  let pase = null, pedido = 0, enVuelo = false, hay = false, turno = 0, reloj = null;
  try { pase = localStorage.getItem(LLAVE); } catch (_) {}
  function guardar(v) { pase = v; try { if (v) localStorage.setItem(LLAVE, v); else localStorage.removeItem(LLAVE); } catch (_) {} }

  async function pedir(cuerpo) {
    const corte = new AbortController(), t = setTimeout(() => corte.abort(), 25000);
    try {
      const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, cache: 'no-store', credentials: 'omit', signal: corte.signal, body: JSON.stringify(cuerpo) });
      return [r.status, (await r.json()) || {}];
    } catch (_) { return [0, {}]; } finally { clearTimeout(t); }
  }
  const valida = x => x && Number.isInteger(x.lugar) && x.lugar >= 1 && Number.isInteger(x.dias) && x.dias >= 1 && typeof x.nombre === 'string';
  function renglon(x) {
    const li = el('li', 'l' + x.lugar + (x.lugar <= 3 ? ' alto' : '') + (x.yo ? ' yo' : '')), quien = el('span', 'quien', x.nombre), dias = el('span', 'dias', String(x.dias)), pos = el('span', 'pos', String(x.lugar));
    pos.setAttribute('role', 'img'); pos.setAttribute('aria-label', 'Lugar ' + x.lugar);
    if (x.yo) { li.setAttribute('aria-current', 'true'); quien.append(el('small', '', 'tú')); }
    dias.append(el('small', '', plural(x.dias)));
    li.append(pos, quien, dias);
    return li;
  }
  function fecha(t) {
    const d = new Date(t);
    $('fecha').textContent = !t || isNaN(d) ? '' : 'Al ' + new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' }).format(d).replace(',', '');
  }

  // ---------------------------------------------------------------- top 10 (público)
  function avisar(txt, conBoton) { $('avisoTxt').textContent = txt; $('otra').hidden = !conBoton; $('aviso').hidden = false; $('lista').hidden = true; }
  async function cargarTop() {
    if (enVuelo) return;
    enVuelo = true; pedido = Date.now();
    const [s, j] = await pedir({ accion: 'podio' });
    enVuelo = false;
    if (s === 200 && j.ok && Array.isArray(j.top)) {
      const top = j.top.filter(x => valida(x) && x.lugar <= 10);
      hay = top.length > 0;
      if (!hay) return avisar('Hoy no hay top 10 para mostrar. Vuelve a entrar más tarde.', false);
      $('lista').replaceChildren(...top.map(renglon));
      if ($('mia').hidden) fecha(j.t);
      $('aviso').hidden = true; $('lista').hidden = false;
    } else if (!hay) avisar('No pudimos cargar el top 10. Revisa tu internet e inténtalo otra vez.', true);   // si ya había uno, se queda con su fecha
  }

  // ---------------------------------------------------------------- mi racha y la lista completa
  /** Qué se ve: 'acceso' (top 10 + formulario), 'espera' (top 10 + aviso) o 'mia' (la lista completa, que ya trae el top 10). */
  function ver(que) {
    $('acceso').hidden = que !== 'acceso'; $('esperaT').hidden = que !== 'espera'; $('mia').hidden = que !== 'mia';
    $('podioT').hidden = que === 'mia'; $('irAcceso').hidden = que !== 'acceso'; $('salir').hidden = !pase;
  }
  function esperar(txt, conBoton) { $('esperaTxt').textContent = txt; $('reintentar').hidden = !conBoton; ver('espera'); }
  function error(txt, campo) {
    $('error').textContent = txt || ''; $('error').hidden = !txt;
    for (const id of ['correo', 'ult4']) { if (campo === id || campo === 'los dos') { $(id).setAttribute('aria-invalid', 'true'); $(id).setAttribute('aria-describedby', 'error'); } else { $(id).removeAttribute('aria-invalid'); $(id).removeAttribute('aria-describedby'); } }
    if (campo === 'correo' || campo === 'ult4') $(campo).focus();
  }
  /** Espera del servidor (crece con cada error): el botón cuenta los segundos y se vuelve a prender solo. */
  function pausar(seg) {
    clearInterval(reloj);
    const fin = Date.now() + seg * 1000, b = $('ver');
    const paso = () => { const q = Math.ceil((fin - Date.now()) / 1000); b.disabled = q > 0; b.textContent = q > 0 ? 'Espera ' + q + ' s' : 'Ver mi racha'; if (q <= 0) clearInterval(reloj); };
    paso(); reloj = setInterval(paso, 500);
  }
  const AGOTADO = 'Por hoy ya no se puede intentar con estos datos. Prueba mañana o pregunta en recepción.';
  async function entrar(ev) {
    ev.preventDefault();
    if ($('ver').disabled) return;
    const email = $('correo').value.trim(), ult4 = $('ult4').value.replace(/\D/g, '');
    if (!/^\S+@\S+\.\S+$/.test(email)) return error('Escribe tu correo completo.', 'correo');
    if (ult4.length !== 4) return error('Escribe los 4 últimos números de tu celular.', 'ult4');
    error(''); $('ver').disabled = true; $('ver').textContent = 'Buscando…';
    const [s, j] = await pedir({ accion: 'rachaEntrar', email, ult4 });
    $('ver').disabled = false; $('ver').textContent = 'Ver mi racha';
    if (s === 200 && j.ok && typeof j.pase === 'string') {
      guardar(j.pase); $('forma').reset(); document.activeElement && document.activeElement.blur();
      return cargarMia(true);
    }
    if (j.error === 'verificacion') { $('ult4').value = ''; error(j.agotado ? AGOTADO : 'El correo y los 4 números no coinciden con los que tenemos. Revísalos.', 'los dos'); return j.segundos > 0 && pausar(j.segundos); }
    if (j.error === 'agotado') return error(AGOTADO);
    if (j.error === 'espera') { error('Espera un momento antes de volver a intentar.'); return pausar(j.segundos || 5); }
    if (j.error === 'ocupado' || j.error === 'demasiadas') return error('Hay muchos intentos en este momento. Prueba en unos minutos.');
    if (j.error === 'correo') return error('Escribe tu correo completo.', 'correo');
    if (j.error === 'ult4') return error('Escribe los 4 últimos números de tu celular.', 'ult4');
    error('No pudimos entrar. Revisa tu internet e inténtalo otra vez.');
  }
  async function cargarMia(primera) {
    const este = ++turno, conLista = !$('mia').hidden;
    pedido = Date.now();
    if (!conLista) esperar('Buscando tu racha…', false);
    const [s, j] = await pedir({ accion: 'rachaLista', pase });
    if (este !== turno) return;                      // salió o se volvió a pedir mientras tanto
    if (s === 401) { guardar(null); limpiar(); ver('acceso'); if (!hay) cargarTop(); return error('Tu acceso venció. Entra otra vez.'); }
    if (s === 200 && j.ok && Array.isArray(j.lista) && j.yo) return pintarMia(j, primera || !conLista);
    if (!conLista) esperar(s === 429 ? 'Abriste la lista muchas veces. Prueba en unos minutos.' : 'No pudimos cargar tu racha. Revisa tu internet e inténtalo otra vez.', true);
  }
  function pintarMia(j, mover) {
    const lista = j.lista.filter(valida), yo = j.yo, conDias = yo.dias >= 1, conLugar = conDias && yo.lugar >= 1;
    fecha(j.t);
    $('misDias').textContent = yo.dias == null ? '–' : String(yo.dias); $('misDiasU').textContent = plural(yo.dias);
    $('misDias').className = conDias ? 'acento' : '';
    $('tituloMia').textContent = yo.dias === 0 ? 'Hoy no tienes racha activa' : 'Tu racha';
    $('miNota').textContent = yo.dias == null ? 'No pudimos leer tus días. Vuelve a entrar en un rato.' : yo.dias === 0 ? 'Empieza con tu próxima clase: ese día ya cuenta como el 1.'
      : conLugar ? 'sin perderla' : 'Tu racha cuenta, pero no aparece en la lista.';
    $('par').className = conLugar ? 'par' : 'par una'; $('lugarT').hidden = !conLugar;
    if (conLugar) {
      $('miLugar').textContent = String(yo.lugar); $('miDe').textContent = 'de ' + j.de;
      $('miFalta').textContent = yo.faltan >= 1 ? 'A ' + yo.faltan + ' ' + plural(yo.faltan) + ' del lugar de arriba' : 'Nadie lleva más días que tú';
    }
    $('cuantas').textContent = lista.length ? lista.length + (lista.length === 1 ? ' persona' : ' personas') + ', de más a menos días' : 'Hoy no hay rachas para mostrar. Vuelve a entrar más tarde.';
    $('completa').hidden = !lista.length;
    const antes = $('completa').scrollTop;
    $('completa').replaceChildren(...lista.map(renglon));
    ver('mia');
    const mio = $('completa').querySelector('.yo');
    // Su renglón queda a media lista (sin mover la página: su tarjeta sigue arriba). Al refrescar no se le mueve lo que veía.
    $('completa').scrollTop = !mover ? antes : mio ? mio.offsetTop - ($('completa').clientHeight - mio.offsetHeight) / 2 : 0;
    if (mover) { window.scrollTo(0, 0); $('tituloMia').focus({ preventScroll: true }); }
  }
  function limpiar() { for (const id of ['misDias', 'misDiasU', 'miNota', 'miLugar', 'miDe', 'miFalta', 'cuantas']) $(id).textContent = ''; $('completa').replaceChildren(); }

  $('forma').addEventListener('submit', entrar);
  $('ult4').addEventListener('input', () => { const v = $('ult4').value.replace(/\D/g, '').slice(0, 4); if (v !== $('ult4').value) $('ult4').value = v; });
  $('salir').addEventListener('click', () => { turno++; guardar(null); limpiar(); error(''); ver('acceso'); cargarTop(); });
  $('reintentar').addEventListener('click', () => cargarMia(true));
  $('otra').addEventListener('click', () => { avisar('Cargando el top 10…', false); cargarTop(); });
  $('irAcceso').addEventListener('click', () => { $('acceso').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' }); $('correo').focus({ preventScroll: true }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - pedido > CADA) { if (pase) cargarMia(false); else cargarTop(); } });
  if (pase) { cargarTop(); cargarMia(true); } else { ver('acceso'); cargarTop(); }
})();
